package service

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"yaerp/internal/model"
	"yaerp/internal/repo"
)

// Compile-time check that *ERPWMSService satisfies WMSStockPoster.
var _ WMSStockPoster = (*ERPWMSService)(nil)

// ERPWMSService implements Wave 2A WMS & Inventory Management:
// Item Master, Trade SKU Sync, Product Bundles, Price Lists, Tree Warehouses,
// Real-Time Stock Bins (8-term projected_qty), Append-Only Stock Ledger with
// Moving Average / FIFO / Standard valuation and sorted pg_advisory_xact_lock,
// Stock Entries (incl. 2-step In-Transit & Repack), Reconciliations,
// Purchase Receipts (accepted+rejected split warehouses + trade_order_items sync),
// Delivery Notes (bundle expansion, returns, print_without_amount),
// Reservations, Pick Lists, Landed Cost Vouchers, and strict RBAC cost/price redaction.
type ERPWMSService struct {
	repo     *repo.ERPWMSRepo
	platform ERPPlatformHooks
	glPoster FinanceGLPoster
}

func NewERPWMSService(wmsRepo *repo.ERPWMSRepo, platform ERPPlatformHooks) *ERPWMSService {
	return &ERPWMSService{
		repo:     wmsRepo,
		platform: platform,
	}
}

// SetFinanceGLPoster optionally wires Wave 2B FinanceGLPoster during Wave 3 integration.
func (s *ERPWMSService) SetFinanceGLPoster(gl FinanceGLPoster) {
	s.glPoster = gl
}

// ============================================================================
// Pure Calculation & Redaction Helpers (Exported for Deterministic Unit Tests)
// ============================================================================

func roundWMS4(v float64) float64 {
	return math.Round(v*10000) / 10000
}

// ComputeWMSProjectedQty implements ERPNext's 8-term projected_qty formula:
// projected_qty = actual_qty + ordered_qty + indented_qty + planned_qty
//               - reserved_qty - reserved_for_production - reserved_for_subcontract - reserved_for_production_plan
func ComputeWMSProjectedQty(actual, ordered, indented, planned, reserved, reservedProd, reservedSub, reservedProdPlan float64) float64 {
	return roundWMS4(actual + ordered + indented + planned - reserved - reservedProd - reservedSub - reservedProdPlan)
}

type WMSValuationCalcInput struct {
	PrevQty           float64
	PrevValuationRate float64
	PrevStockValue    float64
	PrevFIFOQueue     []model.FIFOQueueEntry
	QtyDelta          float64
	IncomingRate      float64
	ValuationMethod   string // moving_average | fifo | standard
	StandardCost      float64
	AllowNegative     bool
}

type WMSValuationCalcOutput struct {
	QtyAfter       float64
	IncomingRate   float64
	OutgoingRate   float64
	ValuationRate  float64
	StockValue     float64
	StockValueDiff float64
	FIFOQueue      []model.FIFOQueueEntry
}

// CalculateWMSValuation computes post-move stock quantity, Moving Average / FIFO / Standard
// valuation rate, stock value diff, updated FIFO queue, and enforces negative-stock protection.
func CalculateWMSValuation(in WMSValuationCalcInput) (WMSValuationCalcOutput, error) {
	if math.Abs(in.QtyDelta) < 1e-9 {
		return WMSValuationCalcOutput{}, fmt.Errorf("%w: 库存变动数量不能为 0", ErrERPInvalidInput)
	}

	newQty := roundWMS4(in.PrevQty + in.QtyDelta)
	if in.QtyDelta < 0 && newQty < -1e-6 && !in.AllowNegative {
		return WMSValuationCalcOutput{}, fmt.Errorf(
			"%w: 物料库存不足（当前结存 %.4f，本次需扣减 %.4f），系统已禁止负库存出库",
			ErrERPInvalidInput, in.PrevQty, -in.QtyDelta,
		)
	}

	queue := make([]model.FIFOQueueEntry, 0, len(in.PrevFIFOQueue)+1)
	for _, entry := range in.PrevFIFOQueue {
		if entry.Qty > 1e-9 {
			queue = append(queue, entry)
		}
	}

	method := strings.ToLower(strings.TrimSpace(in.ValuationMethod))
	if method == "" {
		method = model.WMSValuationMovingAverage
	}

	var out WMSValuationCalcOutput
	out.QtyAfter = newQty

	if in.QtyDelta > 0 {
		// Inbound movement
		inRate := in.IncomingRate
		if inRate <= 0 {
			if in.PrevValuationRate > 0 {
				inRate = in.PrevValuationRate
			} else if in.StandardCost > 0 {
				inRate = in.StandardCost
			}
		}
		inRate = roundWMS4(inRate)
		out.IncomingRate = inRate

		// Maintain FIFO queue (if recovering from negative stock, only positive remainder enters queue)
		if newQty > 1e-6 {
			pushQty := in.QtyDelta
			if in.PrevQty < 0 {
				pushQty = newQty
			}
			if pushQty > 1e-6 {
				queue = append(queue, model.FIFOQueueEntry{Qty: roundWMS4(pushQty), Rate: inRate})
			}
		}

		switch method {
		case model.WMSValuationStandard:
			valRate := in.StandardCost
			if valRate <= 0 {
				valRate = inRate
			}
			out.ValuationRate = roundWMS4(valRate)
			out.StockValue = roundWMS4(newQty * out.ValuationRate)
		case model.WMSValuationFIFO:
			if newQty > 1e-6 {
				var qVal float64
				for _, q := range queue {
					qVal += q.Qty * q.Rate
				}
				out.StockValue = roundWMS4(qVal)
				out.ValuationRate = roundWMS4(out.StockValue / newQty)
			} else {
				out.ValuationRate = inRate
				out.StockValue = roundWMS4(newQty * inRate)
			}
		default: // moving_average
			if in.PrevQty >= -1e-6 {
				out.StockValue = roundWMS4(in.PrevStockValue + in.QtyDelta*inRate)
				if newQty > 1e-6 {
					out.ValuationRate = roundWMS4(out.StockValue / newQty)
				} else {
					out.ValuationRate = inRate
				}
			} else {
				out.ValuationRate = inRate
				out.StockValue = roundWMS4(newQty * inRate)
			}
		}
		out.StockValueDiff = roundWMS4(out.StockValue - in.PrevStockValue)
		out.FIFOQueue = queue
		return out, nil
	}

	// Outbound movement (QtyDelta < 0)
	issueQty := -in.QtyDelta
	remainingToConsume := issueQty
	fifoOutValue := 0.0
	consumedFIFOQty := 0.0
	newQueue := make([]model.FIFOQueueEntry, 0, len(queue))
	for _, q := range queue {
		if remainingToConsume <= 1e-9 {
			newQueue = append(newQueue, q)
			continue
		}
		if q.Qty <= remainingToConsume+1e-9 {
			fifoOutValue += q.Qty * q.Rate
			consumedFIFOQty += q.Qty
			remainingToConsume = roundWMS4(remainingToConsume - q.Qty)
		} else {
			fifoOutValue += remainingToConsume * q.Rate
			consumedFIFOQty += remainingToConsume
			newQueue = append(newQueue, model.FIFOQueueEntry{
				Qty:  roundWMS4(q.Qty - remainingToConsume),
				Rate: q.Rate,
			})
			remainingToConsume = 0
		}
	}
	fallbackRate := in.PrevValuationRate
	if fallbackRate <= 0 {
		fallbackRate = in.StandardCost
	}
	if remainingToConsume > 1e-9 {
		fifoOutValue += remainingToConsume * fallbackRate
	}

	switch method {
	case model.WMSValuationStandard:
		outRate := in.StandardCost
		if outRate <= 0 {
			outRate = fallbackRate
		}
		out.OutgoingRate = roundWMS4(outRate)
		out.ValuationRate = roundWMS4(outRate)
		if math.Abs(newQty) <= 1e-6 {
			out.QtyAfter = 0
			out.StockValue = 0
		} else {
			out.StockValue = roundWMS4(newQty * out.ValuationRate)
		}
	case model.WMSValuationFIFO:
		outRate := fallbackRate
		if issueQty > 1e-9 && consumedFIFOQty > 0 {
			outRate = roundWMS4(fifoOutValue / issueQty)
		}
		out.OutgoingRate = roundWMS4(outRate)
		if math.Abs(newQty) <= 1e-6 {
			out.QtyAfter = 0
			out.StockValue = 0
			out.ValuationRate = out.OutgoingRate
		} else if newQty > 0 {
			var qVal float64
			for _, q := range newQueue {
				qVal += q.Qty * q.Rate
			}
			out.StockValue = roundWMS4(qVal)
			out.ValuationRate = roundWMS4(out.StockValue / newQty)
		} else {
			out.ValuationRate = out.OutgoingRate
			out.StockValue = roundWMS4(newQty * out.ValuationRate)
		}
	default: // moving_average
		outRate := fallbackRate
		out.OutgoingRate = roundWMS4(outRate)
		out.ValuationRate = roundWMS4(outRate)
		if math.Abs(newQty) <= 1e-6 {
			out.QtyAfter = 0
			out.StockValue = 0
		} else {
			out.StockValue = roundWMS4(newQty * out.ValuationRate)
		}
	}

	out.StockValueDiff = roundWMS4(out.StockValue - in.PrevStockValue)
	out.FIFOQueue = newQueue
	return out, nil
}

// AllocateLandedCostCharges distributes total landed cost charges across purchase receipt items
// by 'amount', 'qty', or 'manual' with exact 4-decimal sum conservation.
func AllocateLandedCostCharges(method string, totalChargesCNY float64, items []model.ERPLandedCostItem) ([]model.ERPLandedCostItem, error) {
	if len(items) == 0 {
		return nil, fmt.Errorf("%w: 到岸成本分摊明细不能为空", ErrERPInvalidInput)
	}
	totalChargesCNY = roundWMS4(totalChargesCNY)
	if totalChargesCNY <= 0 {
		return nil, fmt.Errorf("%w: 到岸成本附加费用总额必须大于 0", ErrERPInvalidInput)
	}

	out := make([]model.ERPLandedCostItem, len(items))
	copy(out, items)

	mode := strings.ToLower(strings.TrimSpace(method))
	if mode == "" {
		mode = "amount"
	}

	switch mode {
	case "manual":
		sum := 0.0
		for i := range out {
			if out[i].ApplicableChargesCNY < 0 {
				return nil, fmt.Errorf("%w: 手工分摊金额不能为负数", ErrERPInvalidInput)
			}
			out[i].ApplicableChargesCNY = roundWMS4(out[i].ApplicableChargesCNY)
			sum = roundWMS4(sum + out[i].ApplicableChargesCNY)
		}
		if math.Abs(sum-totalChargesCNY) > 0.01 {
			return nil, fmt.Errorf("%w: 手工分摊金额合计 (%.2f) 必须等于费用总额 (%.2f)", ErrERPInvalidInput, sum, totalChargesCNY)
		}
		return out, nil

	case "qty":
		totalQty := 0.0
		for _, it := range out {
			totalQty += it.Qty
		}
		if totalQty <= 0 {
			return nil, fmt.Errorf("%w: 按数量分摊时明细数量合计必须大于 0", ErrERPInvalidInput)
		}
		allocated := 0.0
		for i := range out {
			if i == len(out)-1 {
				out[i].ApplicableChargesCNY = roundWMS4(totalChargesCNY - allocated)
			} else {
				share := roundWMS4(totalChargesCNY * (out[i].Qty / totalQty))
				out[i].ApplicableChargesCNY = share
				allocated = roundWMS4(allocated + share)
			}
		}
		return out, nil

	case "amount":
		totalAmt := 0.0
		for _, it := range out {
			totalAmt += it.BaseAmountCNY
		}
		if totalAmt <= 0 {
			// Fallback to qty proportion if base amounts are all zero
			return AllocateLandedCostCharges("qty", totalChargesCNY, out)
		}
		allocated := 0.0
		for i := range out {
			if i == len(out)-1 {
				out[i].ApplicableChargesCNY = roundWMS4(totalChargesCNY - allocated)
			} else {
				share := roundWMS4(totalChargesCNY * (out[i].BaseAmountCNY / totalAmt))
				out[i].ApplicableChargesCNY = share
				allocated = roundWMS4(allocated + share)
			}
		}
		return out, nil

	default:
		return nil, fmt.Errorf("%w: 不支持的分摊方式 %q，仅支持 amount / qty / manual", ErrERPInvalidInput, method)
	}
}

// ============================================================================
// RBAC Authorization & Strict Cost / Price Redaction
// ============================================================================

func (s *ERPWMSService) authorize(userID int64, doctype, action string) (*model.ERPEffectivePermission, error) {
	if s.platform == nil {
		return &model.ERPEffectivePermission{
			ModuleKey:    model.ERPModuleWMS,
			Doctype:      doctype,
			CanRead:      true,
			CanCreate:    true,
			CanWrite:     true,
			CanDelete:    true,
			CanSubmit:    true,
			CanCancel:    true,
			CanExport:    true,
			CanPrint:     true,
			CanViewPrice: true,
			CanViewCost:  true,
		}, nil
	}
	return s.platform.Authorize(userID, model.ERPModuleWMS, doctype, action)
}

func (s *ERPWMSService) allowNegativeStock() bool {
	if s.platform == nil {
		return false
	}
	cfg := s.platform.ModuleConfig(model.ERPModuleWMS)
	if cfg == nil {
		return false
	}
	if v, ok := cfg["allow_negative_stock"].(bool); ok {
		return v
	}
	return false
}

func (s *ERPWMSService) nextDocNo(ctx context.Context, tx *sql.Tx, doctype, fallbackPrefix string) (string, error) {
	if s.platform != nil {
		if no, err := s.platform.NextDocNo(ctx, tx, doctype); err == nil && strings.TrimSpace(no) != "" {
			return no, nil
		}
	}
	return fmt.Sprintf("%s-%s", fallbackPrefix, time.Now().Format("20060102150405.000")), nil
}

func RedactItemForPermission(it *model.ERPItem, perm *model.ERPEffectivePermission) {
	if it == nil || perm == nil {
		return
	}
	if !perm.CanViewCost {
		it.StandardCost = 0
		it.ValuationRate = 0
		it.TotalStockValue = 0
		it.DefaultSupplierID = nil
		it.DefaultSupplierName = ""
		it.CostRedacted = true
	}
	if !perm.CanViewPrice {
		it.DefaultSellPrice = 0
		it.PriceRedacted = true
	}
}

func RedactBinForPermission(b *model.ERPStockBin, perm *model.ERPEffectivePermission) {
	if b == nil || perm == nil {
		return
	}
	if !perm.CanViewCost {
		b.ValuationRate = 0
		b.StockValue = 0
		b.FIFOQueue = nil
		b.CostRedacted = true
	}
}

func RedactLedgerForPermission(l *model.ERPStockLedgerEntry, perm *model.ERPEffectivePermission) {
	if l == nil || perm == nil {
		return
	}
	if !perm.CanViewCost {
		l.IncomingRate = 0
		l.OutgoingRate = 0
		l.ValuationRate = 0
		l.StockValue = 0
		l.StockValueDiff = 0
		l.FIFOQueue = nil
		l.CostRedacted = true
	}
}

func RedactStockEntryForPermission(se *model.ERPStockEntry, perm *model.ERPEffectivePermission) {
	if se == nil || perm == nil {
		return
	}
	if !perm.CanViewCost {
		se.TotalIncomingValue = 0
		se.TotalOutgoingValue = 0
		se.AdditionalCost = 0
		se.CostRedacted = true
		for i := range se.Items {
			se.Items[i].BasicRate = 0
			se.Items[i].AdditionalCost = 0
			se.Items[i].ValuationRate = 0
			se.Items[i].Amount = 0
		}
	}
}

func RedactReconciliationForPermission(sr *model.ERPStockReconciliation, perm *model.ERPEffectivePermission) {
	if sr == nil || perm == nil {
		return
	}
	if !perm.CanViewCost {
		sr.TotalValueDiff = 0
		sr.CostRedacted = true
		for i := range sr.Items {
			sr.Items[i].CurrentValuationRate = 0
			sr.Items[i].ValuationRate = 0
			sr.Items[i].ValueDiff = 0
		}
	}
}

func RedactPurchaseReceiptForPermission(pr *model.ERPPurchaseReceipt, perm *model.ERPEffectivePermission) {
	if pr == nil || perm == nil {
		return
	}
	if !perm.CanViewCost {
		pr.TotalAmount = 0
		pr.TotalAmountCNY = 0
		pr.LandedCostTotalCNY = 0
		pr.CostRedacted = true
		// Sales role (price-only, no cost) must never see supplier identity either
		if perm.CanViewPrice {
			pr.SupplierID = nil
			pr.SupplierName = ""
		}
		for i := range pr.Items {
			pr.Items[i].UnitPrice = 0
			pr.Items[i].UnitCostCNY = 0
			pr.Items[i].LandedCostCNY = 0
			pr.Items[i].Amount = 0
			pr.Items[i].AmountCNY = 0
		}
	}
}

func RedactDeliveryNoteForPermission(dn *model.ERPDeliveryNote, perm *model.ERPEffectivePermission) {
	if dn == nil || perm == nil {
		return
	}
	if !perm.CanViewCost {
		dn.TotalCostCNY = 0
		dn.CostRedacted = true
		for i := range dn.Items {
			dn.Items[i].CostRateCNY = 0
			dn.Items[i].CostAmountCNY = 0
		}
	}
	if !perm.CanViewPrice {
		dn.TotalAmount = 0
		dn.PrintWithoutAmount = true
		dn.PriceRedacted = true
		for i := range dn.Items {
			dn.Items[i].UnitPrice = 0
			dn.Items[i].Amount = 0
		}
	}
}

func RedactSerialForPermission(ser *model.ERPStockSerial, perm *model.ERPEffectivePermission) {
	if ser == nil || perm == nil {
		return
	}
	if !perm.CanViewCost {
		ser.PurchaseCostCNY = 0
		ser.SupplierID = nil
		ser.SupplierName = ""
		ser.CostRedacted = true
	}
}

func RedactLCVForPermission(v *model.ERPLandedCostVoucher, perm *model.ERPEffectivePermission) {
	if v == nil || perm == nil {
		return
	}
	if !perm.CanViewCost {
		v.TotalChargesCNY = 0
		v.CostRedacted = true
		for i := range v.Items {
			v.Items[i].BaseAmountCNY = 0
			v.Items[i].ApplicableChargesCNY = 0
			v.Items[i].NewValuationRate = 0
		}
		for i := range v.Charges {
			v.Charges[i].Amount = 0
			v.Charges[i].AmountCNY = 0
		}
	}
}

func RedactReorderAlertForPermission(a *model.WMSReorderAlert, perm *model.ERPEffectivePermission) {
	if a == nil || perm == nil {
		return
	}
	if !perm.CanViewCost {
		a.ValuationRate = 0
		a.EstimatedCostCNY = 0
		a.DefaultSupplierID = nil
		a.DefaultSupplierName = ""
		a.CostRedacted = true
	}
}

// ============================================================================
// Core WMSStockPoster Interface Implementation (Transactional & Lock-Safe)
// ============================================================================

// PostStockMoveTx atomically updates erp_stock_bins and appends an immutable row
// into erp_stock_ledger inside a caller-owned *sql.Tx under pg_advisory_xact_lock(880001, item_id).
func (s *ERPWMSService) PostStockMoveTx(ctx context.Context, tx *sql.Tx, req model.WMSStockMoveRequest) (*model.WMSStockMoveResult, error) {
	if tx == nil {
		return nil, fmt.Errorf("%w: 库存过账必须在数据库事务中执行", ErrERPInvalidInput)
	}
	if req.ItemID <= 0 || req.WarehouseID <= 0 {
		return nil, fmt.Errorf("%w: 物料编号与仓库编号不能为空", ErrERPInvalidInput)
	}
	if math.Abs(req.QtyDelta) < 1e-9 {
		return nil, fmt.Errorf("%w: 库存变动数量不能为 0", ErrERPInvalidInput)
	}

	// Acquire deterministic advisory transaction lock on item_id
	if err := s.repo.AcquireItemAdvisoryLocksTx(ctx, tx, []int64{req.ItemID}); err != nil {
		return nil, err
	}

	item, err := s.repo.GetItemByID(ctx, tx, req.ItemID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("%w: 物料 #%d 不存在", ErrERPNotFound, req.ItemID)
		}
		return nil, err
	}
	if !item.IsStockItem {
		return nil, fmt.Errorf("%w: 物料「%s」为非库存物料，无法进行库存台账过账", ErrERPInvalidInput, item.ItemCode)
	}

	bin, err := s.repo.GetBinForUpdateTx(ctx, tx, req.ItemID, req.WarehouseID)
	if err != nil {
		return nil, err
	}

	allowNeg := req.AllowNegative || s.allowNegativeStock()
	calc, err := CalculateWMSValuation(WMSValuationCalcInput{
		PrevQty:           bin.ActualQty,
		PrevValuationRate: bin.ValuationRate,
		PrevStockValue:    bin.StockValue,
		PrevFIFOQueue:     bin.FIFOQueue,
		QtyDelta:          req.QtyDelta,
		IncomingRate:      req.IncomingRate,
		ValuationMethod:   item.ValuationMethod,
		StandardCost:      item.StandardCost,
		AllowNegative:     allowNeg,
	})
	if err != nil {
		return nil, err
	}

	bin.ActualQty = calc.QtyAfter
	bin.ValuationRate = calc.ValuationRate
	bin.StockValue = calc.StockValue
	bin.FIFOQueue = calc.FIFOQueue
	bin.ProjectedQty = ComputeWMSProjectedQty(
		bin.ActualQty, bin.OrderedQty, bin.IndentedQty, bin.PlannedQty,
		bin.ReservedQty, bin.ReservedForProduction, bin.ReservedForSubcontract, bin.ReservedForProductionPlan,
	)

	if err := s.repo.UpsertBinTx(ctx, tx, bin); err != nil {
		return nil, err
	}
	if calc.ValuationRate > 0 {
		if err := s.repo.UpdateItemValuationRateTx(ctx, tx, req.ItemID, calc.ValuationRate); err != nil {
			return nil, err
		}
	}

	var batchID *int64
	if strings.TrimSpace(req.BatchNo) != "" {
		batchID, err = s.repo.UpsertBatchQtyTx(ctx, tx, req.BatchNo, req.ItemID, req.QtyDelta, req.ActorID)
		if err != nil {
			return nil, err
		}
	}
	if len(req.SerialNos) > 0 {
		for _, sn := range req.SerialNos {
			if err := s.repo.UpsertSerialOnMoveTx(
				ctx, tx, sn, req.ItemID, req.WarehouseID, batchID,
				req.QtyDelta > 0, calc.ValuationRate, req.VoucherType, req.VoucherID, req.ActorID, nil, item.WarrantyDays,
			); err != nil {
				return nil, err
			}
		}
	}

	postingAt := req.PostingAt
	if postingAt.IsZero() {
		postingAt = time.Now()
	}
	var actorPtr *int64
	if req.ActorID > 0 {
		a := req.ActorID
		actorPtr = &a
	}
	serialSummary := strings.Join(req.SerialNos, ",")
	if len(serialSummary) > 120 {
		serialSummary = serialSummary[:120]
	}

	ledgerEntry := &model.ERPStockLedgerEntry{
		PostingAt:      postingAt,
		VoucherType:    req.VoucherType,
		VoucherID:      req.VoucherID,
		VoucherNo:      req.VoucherNo,
		ItemID:         req.ItemID,
		WarehouseID:    req.WarehouseID,
		BatchID:        batchID,
		BatchNo:        strings.TrimSpace(req.BatchNo),
		SerialNo:       serialSummary,
		QtyDelta:       roundWMS4(req.QtyDelta),
		QtyAfter:       calc.QtyAfter,
		IncomingRate:   calc.IncomingRate,
		OutgoingRate:   calc.OutgoingRate,
		ValuationRate:  calc.ValuationRate,
		StockValue:     calc.StockValue,
		StockValueDiff: calc.StockValueDiff,
		FIFOQueue:      calc.FIFOQueue,
		ProjectID:      req.ProjectID,
		CostCenterID:   req.CostCenterID,
		Notes:          req.Notes,
		CreatedBy:      actorPtr,
	}
	if err := s.repo.InsertStockLedgerTx(ctx, tx, ledgerEntry); err != nil {
		return nil, err
	}

	return &model.WMSStockMoveResult{
		LedgerID:       ledgerEntry.ID,
		ItemID:         req.ItemID,
		WarehouseID:    req.WarehouseID,
		QtyAfter:       calc.QtyAfter,
		ValuationRate:  calc.ValuationRate,
		StockValue:     calc.StockValue,
		StockValueDiff: calc.StockValueDiff,
	}, nil
}

// ReverseStockMoveTx posts immutable reversing stock ledger entries for a cancelled
// voucher inside tx (NEVER deletes historical ledger rows!). Acquires advisory locks
// for all affected item_ids sorted ascending before modifying any bin.
func (s *ERPWMSService) ReverseStockMoveTx(ctx context.Context, tx *sql.Tx, voucherType string, voucherID int64, actorID int64) error {
	if tx == nil {
		return fmt.Errorf("%w: 冲销库存必须在数据库事务中执行", ErrERPInvalidInput)
	}
	origEntries, err := s.repo.ListActiveLedgerByVoucherTx(ctx, tx, voucherType, voucherID)
	if err != nil {
		return err
	}
	if len(origEntries) == 0 {
		return nil
	}

	itemIDs := make([]int64, 0, len(origEntries))
	for _, e := range origEntries {
		itemIDs = append(itemIDs, e.ItemID)
	}
	if err := s.repo.AcquireItemAdvisoryLocksTx(ctx, tx, itemIDs); err != nil {
		return err
	}

	allowNeg := s.allowNegativeStock()
	now := time.Now()
	var actorPtr *int64
	if actorID > 0 {
		a := actorID
		actorPtr = &a
	}

	// Reverse in reverse order so paired transfer moves unwind cleanly
	for i := len(origEntries) - 1; i >= 0; i-- {
		orig := origEntries[i]
		if err := s.repo.MarkLedgerCancelledTx(ctx, tx, orig.ID); err != nil {
			return err
		}

		item, err := s.repo.GetItemByID(ctx, tx, orig.ItemID)
		if err != nil {
			return err
		}
		bin, err := s.repo.GetBinForUpdateTx(ctx, tx, orig.ItemID, orig.WarehouseID)
		if err != nil {
			return err
		}

		reverseDelta := roundWMS4(-orig.QtyDelta)
		inRate := orig.OutgoingRate
		if inRate <= 0 {
			inRate = orig.ValuationRate
		}
		calc, err := CalculateWMSValuation(WMSValuationCalcInput{
			PrevQty:           bin.ActualQty,
			PrevValuationRate: bin.ValuationRate,
			PrevStockValue:    bin.StockValue,
			PrevFIFOQueue:     bin.FIFOQueue,
			QtyDelta:          reverseDelta,
			IncomingRate:      inRate,
			ValuationMethod:   item.ValuationMethod,
			StandardCost:      item.StandardCost,
			AllowNegative:     allowNeg,
		})
		if err != nil {
			return fmt.Errorf("取消单据冲销失败（物料 %s）: %w", item.ItemCode, err)
		}

		bin.ActualQty = calc.QtyAfter
		bin.ValuationRate = calc.ValuationRate
		bin.StockValue = calc.StockValue
		bin.FIFOQueue = calc.FIFOQueue
		bin.ProjectedQty = ComputeWMSProjectedQty(
			bin.ActualQty, bin.OrderedQty, bin.IndentedQty, bin.PlannedQty,
			bin.ReservedQty, bin.ReservedForProduction, bin.ReservedForSubcontract, bin.ReservedForProductionPlan,
		)
		if err := s.repo.UpsertBinTx(ctx, tx, bin); err != nil {
			return err
		}
		if calc.ValuationRate > 0 {
			_ = s.repo.UpdateItemValuationRateTx(ctx, tx, orig.ItemID, calc.ValuationRate)
		}
		if strings.TrimSpace(orig.BatchNo) != "" {
			_, _ = s.repo.UpsertBatchQtyTx(ctx, tx, orig.BatchNo, orig.ItemID, reverseDelta, actorID)
		}

		origID := orig.ID
		revEntry := &model.ERPStockLedgerEntry{
			PostingAt:        now,
			VoucherType:      orig.VoucherType,
			VoucherID:        orig.VoucherID,
			VoucherNo:        orig.VoucherNo,
			VoucherItemID:    orig.VoucherItemID,
			ItemID:           orig.ItemID,
			WarehouseID:      orig.WarehouseID,
			BatchID:          orig.BatchID,
			BatchNo:          orig.BatchNo,
			SerialNo:         orig.SerialNo,
			QtyDelta:         reverseDelta,
			QtyAfter:         calc.QtyAfter,
			IncomingRate:     calc.IncomingRate,
			OutgoingRate:     calc.OutgoingRate,
			ValuationRate:    calc.ValuationRate,
			StockValue:       calc.StockValue,
			StockValueDiff:   calc.StockValueDiff,
			FIFOQueue:        calc.FIFOQueue,
			IsCancelled:      false,
			IsReversal:       true,
			ReversedLedgerID: &origID,
			ProjectID:        orig.ProjectID,
			CostCenterID:     orig.CostCenterID,
			Notes:            fmt.Sprintf("冲销取消单据 %s", orig.VoucherNo),
			CreatedBy:        actorPtr,
		}
		if err := s.repo.InsertStockLedgerTx(ctx, tx, revEntry); err != nil {
			return err
		}
	}
	return nil
}

func (s *ERPWMSService) GetItemValuationRate(ctx context.Context, itemID, warehouseID int64) (float64, error) {
	if itemID <= 0 {
		return 0, fmt.Errorf("%w: 物料编号无效", ErrERPInvalidInput)
	}
	bin, err := s.repo.GetBinSummary(ctx, itemID, warehouseID)
	if err != nil {
		return 0, err
	}
	if bin.ValuationRate > 0 {
		return roundWMS4(bin.ValuationRate), nil
	}
	item, err := s.repo.GetItemByID(ctx, nil, itemID)
	if err != nil {
		return 0, err
	}
	if item.ValuationRate > 0 {
		return item.ValuationRate, nil
	}
	return item.StandardCost, nil
}

func (s *ERPWMSService) GetProjectedQty(ctx context.Context, itemID, warehouseID int64) (model.WMSBinSummary, error) {
	if itemID <= 0 {
		return model.WMSBinSummary{}, fmt.Errorf("%w: 物料编号无效", ErrERPInvalidInput)
	}
	return s.repo.GetBinSummary(ctx, itemID, warehouseID)
}

// ============================================================================
// Overview Summary
// ============================================================================

func (s *ERPWMSService) GetSummary(ctx context.Context, userID int64) (*model.WMSSummary, error) {
	perm, err := s.authorize(userID, "*", "read")
	if err != nil {
		return nil, err
	}
	sum, err := s.repo.GetSummary(ctx)
	if err != nil {
		return nil, err
	}
	sum.CanViewCost = perm.CanViewCost
	sum.CanViewPrice = perm.CanViewPrice
	if !perm.CanViewCost {
		sum.TotalStockValue = 0
	}
	return sum, nil
}

// ============================================================================
// Item Groups (Tree CRUD)
// ============================================================================

func BuildItemGroupTree(flat []model.ERPItemGroup) []model.ERPItemGroup {
	byID := make(map[int64]*model.ERPItemGroup, len(flat))
	order := make([]int64, 0, len(flat))
	for i := range flat {
		cp := flat[i]
		cp.Children = []model.ERPItemGroup{}
		byID[cp.ID] = &cp
		order = append(order, cp.ID)
	}
	var attach func(id int64, visited map[int64]bool) model.ERPItemGroup
	attach = func(id int64, visited map[int64]bool) model.ERPItemGroup {
		node := *byID[id]
		visited[id] = true
		for _, cid := range order {
			c := byID[cid]
			if c.ParentID != nil && *c.ParentID == id && !visited[cid] {
				node.Children = append(node.Children, attach(cid, visited))
			}
		}
		return node
	}
	roots := make([]model.ERPItemGroup, 0)
	for _, id := range order {
		n := byID[id]
		if n.ParentID == nil || byID[*n.ParentID] == nil {
			roots = append(roots, attach(id, map[int64]bool{}))
		}
	}
	return roots
}

func (s *ERPWMSService) ListItemGroups(ctx context.Context, userID int64, asTree bool) ([]model.ERPItemGroup, error) {
	if _, err := s.authorize(userID, "item", "read"); err != nil {
		return nil, err
	}
	flat, err := s.repo.ListItemGroups(ctx)
	if err != nil {
		return nil, err
	}
	if asTree {
		return BuildItemGroupTree(flat), nil
	}
	return flat, nil
}

func (s *ERPWMSService) CreateItemGroup(ctx context.Context, userID int64, in *model.ERPItemGroupInput) (*model.ERPItemGroup, error) {
	if _, err := s.authorize(userID, "item", "create"); err != nil {
		return nil, err
	}
	code := strings.ToUpper(strings.TrimSpace(in.Code))
	name := strings.TrimSpace(in.Name)
	if code == "" || name == "" {
		return nil, fmt.Errorf("%w: 分类编码与名称不能为空", ErrERPInvalidInput)
	}
	sortOrder := in.SortOrder
	if sortOrder == 0 {
		sortOrder = 100
	}
	return s.repo.CreateItemGroup(ctx, &model.ERPItemGroup{
		Code:        code,
		Name:        name,
		ParentID:    in.ParentID,
		IsGroup:     in.IsGroup,
		Description: strings.TrimSpace(in.Description),
		SortOrder:   sortOrder,
	})
}

func (s *ERPWMSService) UpdateItemGroup(ctx context.Context, userID, id int64, in *model.ERPItemGroupInput) (*model.ERPItemGroup, error) {
	if _, err := s.authorize(userID, "item", "write"); err != nil {
		return nil, err
	}
	if in.ParentID != nil && *in.ParentID == id {
		return nil, fmt.Errorf("%w: 上级分类不能设为自身", ErrERPInvalidInput)
	}
	return s.repo.UpdateItemGroup(ctx, id, &model.ERPItemGroup{
		Code:        strings.ToUpper(strings.TrimSpace(in.Code)),
		Name:        strings.TrimSpace(in.Name),
		ParentID:    in.ParentID,
		IsGroup:     in.IsGroup,
		Description: strings.TrimSpace(in.Description),
		SortOrder:   in.SortOrder,
	})
}

func (s *ERPWMSService) DeleteItemGroup(ctx context.Context, userID, id int64) error {
	if _, err := s.authorize(userID, "item", "delete"); err != nil {
		return err
	}
	return s.repo.DeleteItemGroup(ctx, id)
}

// ============================================================================
// Item Master, Party Codes & 1-Click Sync from Trade
// ============================================================================

func (s *ERPWMSService) ListItems(ctx context.Context, userID int64, f model.ERPItemFilter) ([]model.ERPItem, int64, error) {
	perm, err := s.authorize(userID, "item", "read")
	if err != nil {
		return nil, 0, err
	}
	items, total, err := s.repo.ListItems(ctx, f)
	if err != nil {
		return nil, 0, err
	}
	for i := range items {
		RedactItemForPermission(&items[i], perm)
	}
	return items, total, nil
}

func (s *ERPWMSService) GetItemDetail(ctx context.Context, userID, id int64) (*model.ERPItemDetail, error) {
	perm, err := s.authorize(userID, "item", "read")
	if err != nil {
		return nil, err
	}
	item, err := s.repo.GetItemByID(ctx, nil, id)
	if err != nil {
		return nil, err
	}
	RedactItemForPermission(item, perm)

	bins, _, err := s.repo.ListBins(ctx, model.ERPStockBinFilter{ItemID: &id, Page: 1, Size: 200})
	if err != nil {
		return nil, err
	}
	for i := range bins {
		RedactBinForPermission(&bins[i], perm)
	}

	partyCodes, err := s.repo.ListItemPartyCodes(ctx, id)
	if err != nil {
		return nil, err
	}
	filteredPartyCodes := make([]model.ERPItemPartyCode, 0, len(partyCodes))
	for _, pc := range partyCodes {
		if pc.PartyType == "supplier" && !perm.CanViewCost {
			continue
		}
		if pc.PartyType == "customer" && !perm.CanViewPrice && perm.CanViewCost {
			continue
		}
		filteredPartyCodes = append(filteredPartyCodes, pc)
	}

	bundle, err := s.repo.GetProductBundleByParentItemID(ctx, nil, id)
	if err != nil {
		return nil, err
	}

	prices, err := s.repo.ListItemPrices(ctx, nil, &id, "", nil)
	if err != nil {
		return nil, err
	}
	filteredPrices := make([]model.ERPItemPrice, 0, len(prices))
	for _, p := range prices {
		if p.IsBuying && !perm.CanViewCost {
			continue
		}
		if p.IsSelling && !perm.CanViewPrice {
			continue
		}
		filteredPrices = append(filteredPrices, p)
	}

	return &model.ERPItemDetail{
		Item:       *item,
		Bins:       bins,
		PartyCodes: filteredPartyCodes,
		Bundle:     bundle,
		Prices:     filteredPrices,
	}, nil
}

func wmsNormalizeItemInput(in *model.ERPItemInput) (*model.ERPItem, error) {
	if in == nil || strings.TrimSpace(in.ItemName) == "" {
		return nil, fmt.Errorf("%w: 物料名称不能为空", ErrERPInvalidInput)
	}
	isStock := true
	if in.IsStockItem != nil {
		isStock = *in.IsStockItem
	}
	if in.IsBundle {
		isStock = false
	}
	isSales := true
	if in.IsSalesItem != nil {
		isSales = *in.IsSalesItem
	}
	isPurchase := true
	if in.IsPurchaseItem != nil {
		isPurchase = *in.IsPurchaseItem
	}
	stockUOM := strings.ToUpper(strings.TrimSpace(in.StockUOM))
	if stockUOM == "" {
		stockUOM = "PCS"
	}
	purchaseUOM := strings.ToUpper(strings.TrimSpace(in.PurchaseUOM))
	if purchaseUOM == "" {
		purchaseUOM = stockUOM
	}
	salesUOM := strings.ToUpper(strings.TrimSpace(in.SalesUOM))
	if salesUOM == "" {
		salesUOM = stockUOM
	}
	valMethod := strings.ToLower(strings.TrimSpace(in.ValuationMethod))
	if valMethod == "" {
		valMethod = model.WMSValuationMovingAverage
	}
	switch valMethod {
	case model.WMSValuationMovingAverage, model.WMSValuationFIFO, model.WMSValuationStandard:
	default:
		return nil, fmt.Errorf("%w: 计价方式仅支持 moving_average / fifo / standard", ErrERPInvalidInput)
	}
	currency := strings.ToUpper(strings.TrimSpace(in.Currency))
	if currency == "" {
		currency = "CNY"
	}
	status := strings.ToLower(strings.TrimSpace(in.Status))
	if status == "" {
		status = "active"
	}
	valRate := in.ValuationRate
	if valRate <= 0 {
		valRate = in.StandardCost
	}
	cf := in.CustomFields
	if cf == nil {
		cf = map[string]any{}
	}
	return &model.ERPItem{
		ItemCode:           strings.ToUpper(strings.TrimSpace(in.ItemCode)),
		ItemName:           strings.TrimSpace(in.ItemName),
		ItemNameEN:         strings.TrimSpace(in.ItemNameEN),
		ItemGroupID:        in.ItemGroupID,
		Specification:      strings.TrimSpace(in.Specification),
		Description:        strings.TrimSpace(in.Description),
		StockUOM:           stockUOM,
		PurchaseUOM:        purchaseUOM,
		SalesUOM:           salesUOM,
		UOMConversions:     in.UOMConversions,
		IsStockItem:        isStock,
		IsSalesItem:        isSales,
		IsPurchaseItem:     isPurchase,
		IsBundle:           in.IsBundle,
		IsSubcontracted:    in.IsSubcontracted,
		DefaultDropShip:    in.DefaultDropShip,
		ValuationMethod:    valMethod,
		StandardCost:       roundWMS4(in.StandardCost),
		ValuationRate:      roundWMS4(valRate),
		DefaultSellPrice:   roundWMS4(in.DefaultSellPrice),
		Currency:           currency,
		SafetyStock:        roundWMS4(in.SafetyStock),
		ReorderLevel:       roundWMS4(in.ReorderLevel),
		ReorderQty:         roundWMS4(in.ReorderQty),
		LeadTimeDays:       in.LeadTimeDays,
		MinOrderQty:        roundWMS4(in.MinOrderQty),
		HasBatchNo:         in.HasBatchNo,
		HasExpiryDate:      in.HasExpiryDate,
		HasSerialNo:        in.HasSerialNo,
		WarrantyDays:       in.WarrantyDays,
		WeightKG:           roundWMS4(in.WeightKG),
		HSCode:             strings.TrimSpace(in.HSCode),
		Barcode:            strings.TrimSpace(in.Barcode),
		DefaultWarehouseID: in.DefaultWarehouseID,
		DefaultSupplierID:  in.DefaultSupplierID,
		ImageURL:           strings.TrimSpace(in.ImageURL),
		Status:             status,
		Notes:              strings.TrimSpace(in.Notes),
		CustomFields:       cf,
	}, nil
}

func (s *ERPWMSService) CreateItem(ctx context.Context, userID, realUserID int64, in *model.ERPItemInput) (*model.ERPItem, error) {
	perm, err := s.authorize(userID, "item", "create")
	if err != nil {
		return nil, err
	}
	it, err := wmsNormalizeItemInput(in)
	if err != nil {
		return nil, err
	}
	if !perm.CanViewCost {
		it.StandardCost = 0
		it.ValuationRate = 0
	}
	if !perm.CanViewPrice {
		it.DefaultSellPrice = 0
	}
	it.CreatedBy = &userID

	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	if it.ItemCode == "" {
		code, err := s.nextDocNo(ctx, tx, "item", "ITM")
		if err != nil {
			return nil, err
		}
		it.ItemCode = code
	}
	if it.DefaultWarehouseID == nil {
		if wh, err := s.repo.GetWarehouseByCode(ctx, tx, "WH-MAIN"); err == nil && wh != nil {
			whID := wh.ID
			it.DefaultWarehouseID = &whID
		}
	}
	created, err := s.repo.CreateItemTx(ctx, tx, it)
	if err != nil {
		return nil, err
	}
	if s.platform != nil {
		_ = s.platform.LogActivity(ctx, tx, model.ERPDocumentActivityInput{
			Doctype:         "item",
			DocID:           created.ID,
			DocNo:           created.ItemCode,
			ActivityType:    "system",
			Content:         fmt.Sprintf("创建物料主档 %s（%s）", created.ItemCode, created.ItemName),
			ActorUserID:     userID,
			RealActorUserID: realUserID,
		})
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	RedactItemForPermission(created, perm)
	return created, nil
}

func (s *ERPWMSService) UpdateItem(ctx context.Context, userID, realUserID, id int64, in *model.ERPItemInput) (*model.ERPItem, error) {
	perm, err := s.authorize(userID, "item", "write")
	if err != nil {
		return nil, err
	}
	existing, err := s.repo.GetItemByID(ctx, nil, id)
	if err != nil {
		return nil, err
	}
	it, err := wmsNormalizeItemInput(in)
	if err != nil {
		return nil, err
	}
	if it.ItemCode == "" {
		it.ItemCode = existing.ItemCode
	}
	// Preserve cost/price fields if editor lacks cost/price visibility
	if !perm.CanViewCost {
		it.StandardCost = existing.StandardCost
		it.ValuationRate = existing.ValuationRate
		it.DefaultSupplierID = existing.DefaultSupplierID
	}
	if !perm.CanViewPrice {
		it.DefaultSellPrice = existing.DefaultSellPrice
	}
	updated, err := s.repo.UpdateItem(ctx, id, it)
	if err != nil {
		return nil, err
	}
	if s.platform != nil {
		_ = s.platform.LogActivity(ctx, nil, model.ERPDocumentActivityInput{
			Doctype:         "item",
			DocID:           updated.ID,
			DocNo:           updated.ItemCode,
			ActivityType:    "field_change",
			Content:         fmt.Sprintf("更新物料主档 %s", updated.ItemCode),
			ActorUserID:     userID,
			RealActorUserID: realUserID,
		})
	}
	RedactItemForPermission(updated, perm)
	return updated, nil
}

func (s *ERPWMSService) DeleteItem(ctx context.Context, userID, id int64) (bool, error) {
	if _, err := s.authorize(userID, "item", "delete"); err != nil {
		return false, err
	}
	return s.repo.DeleteOrArchiveItem(ctx, id)
}

func (s *ERPWMSService) ListItemPartyCodes(ctx context.Context, userID, itemID int64) ([]model.ERPItemPartyCode, error) {
	perm, err := s.authorize(userID, "item", "read")
	if err != nil {
		return nil, err
	}
	rows, err := s.repo.ListItemPartyCodes(ctx, itemID)
	if err != nil {
		return nil, err
	}
	out := make([]model.ERPItemPartyCode, 0, len(rows))
	for _, r := range rows {
		if r.PartyType == "supplier" && !perm.CanViewCost {
			continue
		}
		if r.PartyType == "customer" && !perm.CanViewPrice && perm.CanViewCost {
			continue
		}
		out = append(out, r)
	}
	return out, nil
}

func (s *ERPWMSService) CreateItemPartyCode(ctx context.Context, userID, itemID int64, in *model.ERPItemPartyCodeInput) (*model.ERPItemPartyCode, error) {
	if _, err := s.authorize(userID, "item", "write"); err != nil {
		return nil, err
	}
	return s.repo.CreateItemPartyCode(ctx, &model.ERPItemPartyCode{
		ItemID:        itemID,
		PartyType:     strings.TrimSpace(in.PartyType),
		PartyID:       in.PartyID,
		PartyName:     strings.TrimSpace(in.PartyName),
		PartySKU:      strings.TrimSpace(in.PartySKU),
		PartyItemName: strings.TrimSpace(in.PartyItemName),
		Notes:         strings.TrimSpace(in.Notes),
	})
}

func (s *ERPWMSService) DeleteItemPartyCode(ctx context.Context, userID, itemID, codeID int64) error {
	if _, err := s.authorize(userID, "item", "write"); err != nil {
		return err
	}
	return s.repo.DeleteItemPartyCode(ctx, itemID, codeID)
}

func wmsMapTradeUnitToUOM(unit string) string {
	switch strings.ToLower(strings.TrimSpace(unit)) {
	case "", "件", "个", "只", "pcs", "pc", "ea", "each":
		return "PCS"
	case "套", "组", "set", "sets":
		return "SET"
	case "箱", "盒", "box":
		return "BOX"
	case "纸箱", "ctn", "carton":
		return "CTN"
	case "千克", "公斤", "kg", "kgs":
		return "KG"
	case "克", "g":
		return "G"
	case "米", "m":
		return "M"
	case "升", "l":
		return "L"
	default:
		u := strings.ToUpper(strings.TrimSpace(unit))
		if len(u) > 24 {
			u = u[:24]
		}
		return u
	}
}

// SyncItemsFromTrade scans unique SKUs from trade_order_items & trade_supplier_quotes
// and imports missing SKUs into erp_items in one click, optionally back-linking item_id.
func (s *ERPWMSService) SyncItemsFromTrade(ctx context.Context, userID, realUserID int64, req *model.WMSSyncFromTradeRequest) (*model.WMSSyncFromTradeResult, error) {
	perm, err := s.authorize(userID, "item", "create")
	if err != nil {
		return nil, err
	}
	limit := 500
	linkOrderItems := true
	var defWhID, defGroupID *int64
	if req != nil {
		if req.Limit > 0 {
			limit = req.Limit
		}
		if req.LinkOrderItems != nil {
			linkOrderItems = *req.LinkOrderItems
		}
		defWhID = req.DefaultWarehouseID
		defGroupID = req.DefaultItemGroupID
	}

	candidates, err := s.repo.ListTradeItemCandidates(ctx, limit)
	if err != nil {
		return nil, err
	}

	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	if defWhID == nil {
		if wh, err := s.repo.GetWarehouseByCode(ctx, tx, "WH-MAIN"); err == nil && wh != nil {
			whID := wh.ID
			defWhID = &whID
		}
	}

	res := &model.WMSSyncFromTradeResult{
		Items: make([]model.ERPItem, 0),
	}
	for _, cand := range candidates {
		existing, err := s.repo.GetItemByCode(ctx, tx, cand.SKU)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
		if existing != nil {
			res.SkippedCount++
			if linkOrderItems {
				linked, err := s.repo.LinkTradeOrderItemsBySKUTx(ctx, tx, existing.ID, cand.SKU)
				if err != nil {
					return nil, err
				}
				res.LinkedOrderItems += linked
			}
			continue
		}

		uom := wmsMapTradeUnitToUOM(cand.Unit)
		created, err := s.repo.CreateItemTx(ctx, tx, &model.ERPItem{
			ItemCode:           cand.SKU,
			ItemName:           cand.ProductName,
			ItemGroupID:        defGroupID,
			Specification:      cand.Specification,
			StockUOM:           uom,
			PurchaseUOM:        uom,
			SalesUOM:           uom,
			UOMConversions:     []model.ERPItemUOMConversion{},
			IsStockItem:        true,
			IsSalesItem:        true,
			IsPurchaseItem:     true,
			ValuationMethod:    model.WMSValuationMovingAverage,
			StandardCost:       roundWMS4(cand.PurchasePrice),
			ValuationRate:      roundWMS4(cand.PurchasePrice),
			DefaultSellPrice:   roundWMS4(cand.QuotedPrice),
			Currency:           cand.Currency,
			WeightKG:           roundWMS4(cand.WeightKG),
			HSCode:             cand.HSCode,
			DefaultWarehouseID: defWhID,
			DefaultSupplierID:  cand.SupplierID,
			ImageURL:           cand.ImageURL,
			Status:             "active",
			Notes:              "从外贸历史订单/报价库一键同步导入",
			CustomFields:       map[string]any{},
			CreatedBy:          &userID,
		})
		if err != nil {
			return nil, err
		}
		if linkOrderItems {
			linked, err := s.repo.LinkTradeOrderItemsBySKUTx(ctx, tx, created.ID, cand.SKU)
			if err != nil {
				return nil, err
			}
			res.LinkedOrderItems += linked
		}
		RedactItemForPermission(created, perm)
		res.Items = append(res.Items, *created)
		res.CreatedCount++
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return res, nil
}

// ============================================================================
// Product Bundles
// ============================================================================

func (s *ERPWMSService) ListProductBundles(ctx context.Context, userID int64, q string) ([]model.ERPProductBundle, error) {
	if _, err := s.authorize(userID, "item", "read"); err != nil {
		return nil, err
	}
	return s.repo.ListProductBundles(ctx, q)
}

func (s *ERPWMSService) GetProductBundle(ctx context.Context, userID, id int64) (*model.ERPProductBundle, error) {
	if _, err := s.authorize(userID, "item", "read"); err != nil {
		return nil, err
	}
	return s.repo.GetProductBundleByID(ctx, nil, id)
}

func (s *ERPWMSService) CreateProductBundle(ctx context.Context, userID int64, in *model.ERPProductBundleInput) (*model.ERPProductBundle, error) {
	if _, err := s.authorize(userID, "item", "create"); err != nil {
		return nil, err
	}
	for _, it := range in.Items {
		if it.ChildItemID == in.ParentItemID {
			return nil, fmt.Errorf("%w: 组合套件子件不能包含父物料自身", ErrERPInvalidInput)
		}
	}
	active := true
	if in.IsActive != nil {
		active = *in.IsActive
	}
	b := &model.ERPProductBundle{
		ParentItemID: in.ParentItemID,
		BundleName:   strings.TrimSpace(in.BundleName),
		Description:  strings.TrimSpace(in.Description),
		IsActive:     active,
		CreatedBy:    &userID,
		Items:        make([]model.ERPProductBundleItem, 0, len(in.Items)),
	}
	for _, it := range in.Items {
		b.Items = append(b.Items, model.ERPProductBundleItem{
			ChildItemID: it.ChildItemID,
			Qty:         roundWMS4(it.Qty),
			UOM:         strings.ToUpper(strings.TrimSpace(it.UOM)),
			SortOrder:   it.SortOrder,
		})
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	out, err := s.repo.CreateProductBundleTx(ctx, tx, b)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return out, nil
}

func (s *ERPWMSService) UpdateProductBundle(ctx context.Context, userID, id int64, in *model.ERPProductBundleInput) (*model.ERPProductBundle, error) {
	if _, err := s.authorize(userID, "item", "write"); err != nil {
		return nil, err
	}
	active := true
	if in.IsActive != nil {
		active = *in.IsActive
	}
	b := &model.ERPProductBundle{
		ParentItemID: in.ParentItemID,
		BundleName:   strings.TrimSpace(in.BundleName),
		Description:  strings.TrimSpace(in.Description),
		IsActive:     active,
		Items:        make([]model.ERPProductBundleItem, 0, len(in.Items)),
	}
	for _, it := range in.Items {
		if it.ChildItemID == in.ParentItemID {
			return nil, fmt.Errorf("%w: 组合套件子件不能包含父物料自身", ErrERPInvalidInput)
		}
		b.Items = append(b.Items, model.ERPProductBundleItem{
			ChildItemID: it.ChildItemID,
			Qty:         roundWMS4(it.Qty),
			UOM:         strings.ToUpper(strings.TrimSpace(it.UOM)),
			SortOrder:   it.SortOrder,
		})
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	out, err := s.repo.UpdateProductBundleTx(ctx, tx, id, b)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return out, nil
}

func (s *ERPWMSService) DeleteProductBundle(ctx context.Context, userID, id int64) error {
	if _, err := s.authorize(userID, "item", "delete"); err != nil {
		return err
	}
	return s.repo.DeleteProductBundle(ctx, id)
}

// ============================================================================
// Price Lists & Item Prices (Strictly Filtered by CanViewPrice / CanViewCost)
// ============================================================================

func (s *ERPWMSService) ListPriceLists(ctx context.Context, userID int64, listType string) ([]model.ERPPriceList, error) {
	perm, err := s.authorize(userID, "price_list", "read")
	if err != nil {
		return nil, err
	}
	all, err := s.repo.ListPriceLists(ctx, listType)
	if err != nil {
		return nil, err
	}
	out := make([]model.ERPPriceList, 0, len(all))
	for _, pl := range all {
		if pl.IsBuying && !perm.CanViewCost {
			continue
		}
		if pl.IsSelling && !perm.CanViewPrice {
			continue
		}
		out = append(out, pl)
	}
	return out, nil
}

func (s *ERPWMSService) CreatePriceList(ctx context.Context, userID int64, in *model.ERPPriceListInput) (*model.ERPPriceList, error) {
	perm, err := s.authorize(userID, "price_list", "create")
	if err != nil {
		return nil, err
	}
	if in.IsBuying && !perm.CanViewCost {
		return nil, fmt.Errorf("%w: 当前岗位无权维护采购价目表", ErrERPPermissionDenied)
	}
	if in.IsSelling && !perm.CanViewPrice {
		return nil, fmt.Errorf("%w: 当前岗位无权维护销售价目表", ErrERPPermissionDenied)
	}
	currency := strings.ToUpper(strings.TrimSpace(in.Currency))
	if currency == "" {
		currency = "CNY"
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	return s.repo.CreatePriceList(ctx, &model.ERPPriceList{
		Name:      strings.TrimSpace(in.Name),
		Currency:  currency,
		IsSelling: in.IsSelling,
		IsBuying:  in.IsBuying,
		IsDefault: in.IsDefault,
		Enabled:   enabled,
		Notes:     strings.TrimSpace(in.Notes),
		CreatedBy: &userID,
	})
}

func (s *ERPWMSService) UpdatePriceList(ctx context.Context, userID, id int64, in *model.ERPPriceListInput) (*model.ERPPriceList, error) {
	perm, err := s.authorize(userID, "price_list", "write")
	if err != nil {
		return nil, err
	}
	if in.IsBuying && !perm.CanViewCost {
		return nil, fmt.Errorf("%w: 当前岗位无权维护采购价目表", ErrERPPermissionDenied)
	}
	if in.IsSelling && !perm.CanViewPrice {
		return nil, fmt.Errorf("%w: 当前岗位无权维护销售价目表", ErrERPPermissionDenied)
	}
	currency := strings.ToUpper(strings.TrimSpace(in.Currency))
	if currency == "" {
		currency = "CNY"
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	return s.repo.UpdatePriceList(ctx, id, &model.ERPPriceList{
		Name:      strings.TrimSpace(in.Name),
		Currency:  currency,
		IsSelling: in.IsSelling,
		IsBuying:  in.IsBuying,
		IsDefault: in.IsDefault,
		Enabled:   enabled,
		Notes:     strings.TrimSpace(in.Notes),
	})
}

func (s *ERPWMSService) DeletePriceList(ctx context.Context, userID, id int64) error {
	if _, err := s.authorize(userID, "price_list", "delete"); err != nil {
		return err
	}
	return s.repo.DeletePriceList(ctx, id)
}

func (s *ERPWMSService) ListItemPrices(ctx context.Context, userID int64, priceListID, itemID *int64, partyType string, partyID *int64) ([]model.ERPItemPrice, error) {
	perm, err := s.authorize(userID, "price_list", "read")
	if err != nil {
		return nil, err
	}
	rows, err := s.repo.ListItemPrices(ctx, priceListID, itemID, partyType, partyID)
	if err != nil {
		return nil, err
	}
	out := make([]model.ERPItemPrice, 0, len(rows))
	for _, r := range rows {
		if r.IsBuying && !perm.CanViewCost {
			continue
		}
		if r.IsSelling && !perm.CanViewPrice {
			continue
		}
		out = append(out, r)
	}
	return out, nil
}

func (s *ERPWMSService) CreateItemPrice(ctx context.Context, userID int64, in *model.ERPItemPriceInput) (*model.ERPItemPrice, error) {
	perm, err := s.authorize(userID, "price_list", "create")
	if err != nil {
		return nil, err
	}
	pl, err := s.repo.GetPriceListByID(ctx, in.PriceListID)
	if err != nil {
		return nil, err
	}
	if pl.IsBuying && !perm.CanViewCost {
		return nil, fmt.Errorf("%w: 当前岗位无权维护采购价格", ErrERPPermissionDenied)
	}
	if pl.IsSelling && !perm.CanViewPrice {
		return nil, fmt.Errorf("%w: 当前岗位无权维护销售价格", ErrERPPermissionDenied)
	}
	uom := strings.ToUpper(strings.TrimSpace(in.UOM))
	if uom == "" {
		uom = "PCS"
	}
	curr := strings.ToUpper(strings.TrimSpace(in.Currency))
	if curr == "" {
		curr = pl.Currency
	}
	return s.repo.CreateItemPrice(ctx, &model.ERPItemPrice{
		PriceListID:   in.PriceListID,
		ItemID:        in.ItemID,
		UOM:           uom,
		MinQty:        roundWMS4(in.MinQty),
		PriceListRate: roundWMS4(in.PriceListRate),
		Currency:      curr,
		PartyType:     strings.TrimSpace(in.PartyType),
		PartyID:       in.PartyID,
		ValidFrom:     in.ValidFrom,
		ValidUpto:     in.ValidUpto,
		Notes:         strings.TrimSpace(in.Notes),
		CreatedBy:     &userID,
	})
}

func (s *ERPWMSService) UpdateItemPrice(ctx context.Context, userID, id int64, in *model.ERPItemPriceInput) (*model.ERPItemPrice, error) {
	perm, err := s.authorize(userID, "price_list", "write")
	if err != nil {
		return nil, err
	}
	pl, err := s.repo.GetPriceListByID(ctx, in.PriceListID)
	if err != nil {
		return nil, err
	}
	if pl.IsBuying && !perm.CanViewCost {
		return nil, fmt.Errorf("%w: 当前岗位无权维护采购价格", ErrERPPermissionDenied)
	}
	if pl.IsSelling && !perm.CanViewPrice {
		return nil, fmt.Errorf("%w: 当前岗位无权维护销售价格", ErrERPPermissionDenied)
	}
	uom := strings.ToUpper(strings.TrimSpace(in.UOM))
	if uom == "" {
		uom = "PCS"
	}
	curr := strings.ToUpper(strings.TrimSpace(in.Currency))
	if curr == "" {
		curr = pl.Currency
	}
	return s.repo.UpdateItemPrice(ctx, id, &model.ERPItemPrice{
		PriceListID:   in.PriceListID,
		ItemID:        in.ItemID,
		UOM:           uom,
		MinQty:        roundWMS4(in.MinQty),
		PriceListRate: roundWMS4(in.PriceListRate),
		Currency:      curr,
		PartyType:     strings.TrimSpace(in.PartyType),
		PartyID:       in.PartyID,
		ValidFrom:     in.ValidFrom,
		ValidUpto:     in.ValidUpto,
		Notes:         strings.TrimSpace(in.Notes),
	})
}

func (s *ERPWMSService) DeleteItemPrice(ctx context.Context, userID, id int64) error {
	if _, err := s.authorize(userID, "price_list", "delete"); err != nil {
		return err
	}
	return s.repo.DeleteItemPrice(ctx, id)
}

// ============================================================================
// Warehouses (Tree CRUD)
// ============================================================================

func BuildWarehouseTree(flat []model.ERPWarehouse) []model.ERPWarehouse {
	byID := make(map[int64]*model.ERPWarehouse, len(flat))
	order := make([]int64, 0, len(flat))
	for i := range flat {
		cp := flat[i]
		cp.Children = []model.ERPWarehouse{}
		byID[cp.ID] = &cp
		order = append(order, cp.ID)
	}
	var attach func(id int64, visited map[int64]bool) model.ERPWarehouse
	attach = func(id int64, visited map[int64]bool) model.ERPWarehouse {
		node := *byID[id]
		visited[id] = true
		for _, cid := range order {
			c := byID[cid]
			if c.ParentID != nil && *c.ParentID == id && !visited[cid] {
				node.Children = append(node.Children, attach(cid, visited))
			}
		}
		return node
	}
	roots := make([]model.ERPWarehouse, 0)
	for _, id := range order {
		n := byID[id]
		if n.ParentID == nil || byID[*n.ParentID] == nil {
			roots = append(roots, attach(id, map[int64]bool{}))
		}
	}
	return roots
}

func (s *ERPWMSService) ListWarehouses(ctx context.Context, userID int64, warehouseType string, activeOnly, asTree bool) ([]model.ERPWarehouse, error) {
	perm, err := s.authorize(userID, "warehouse", "read")
	if err != nil {
		return nil, err
	}
	flat, err := s.repo.ListWarehouses(ctx, warehouseType, activeOnly)
	if err != nil {
		return nil, err
	}
	if !perm.CanViewCost {
		for i := range flat {
			flat[i].TotalStockValue = 0
		}
	}
	if asTree {
		return BuildWarehouseTree(flat), nil
	}
	return flat, nil
}

func wmsNormalizeWarehouseInput(in *model.ERPWarehouseInput) (*model.ERPWarehouse, error) {
	code := strings.ToUpper(strings.TrimSpace(in.Code))
	name := strings.TrimSpace(in.Name)
	if code == "" || name == "" {
		return nil, fmt.Errorf("%w: 仓库编码与名称不能为空", ErrERPInvalidInput)
	}
	whType := strings.ToLower(strings.TrimSpace(in.WarehouseType))
	if whType == "" {
		whType = model.WMSWarehouseTypeStandard
	}
	switch whType {
	case model.WMSWarehouseTypeStandard, model.WMSWarehouseTypeTransit, model.WMSWarehouseTypeRejected,
		model.WMSWarehouseTypeOverseas, model.WMSWarehouseTypeSubcontractor:
	default:
		return nil, fmt.Errorf("%w: 无效的仓库类型 %q", ErrERPInvalidInput, in.WarehouseType)
	}
	isRejected := in.IsRejectedWarehouse || whType == model.WMSWarehouseTypeRejected
	active := true
	if in.IsActive != nil {
		active = *in.IsActive
	}
	return &model.ERPWarehouse{
		Code:                      code,
		Name:                      name,
		ParentID:                  in.ParentID,
		IsGroup:                   in.IsGroup,
		WarehouseType:             whType,
		IsRejectedWarehouse:       isRejected,
		DefaultTransitWarehouseID: in.DefaultTransitWarehouseID,
		SupplierID:                in.SupplierID,
		BranchID:                  in.BranchID,
		Address:                   strings.TrimSpace(in.Address),
		ContactName:               strings.TrimSpace(in.ContactName),
		Phone:                     strings.TrimSpace(in.Phone),
		ManagerUserID:             in.ManagerUserID,
		IsActive:                  active,
		Notes:                     strings.TrimSpace(in.Notes),
	}, nil
}

func (s *ERPWMSService) CreateWarehouse(ctx context.Context, userID int64, in *model.ERPWarehouseInput) (*model.ERPWarehouse, error) {
	if _, err := s.authorize(userID, "warehouse", "create"); err != nil {
		return nil, err
	}
	wh, err := wmsNormalizeWarehouseInput(in)
	if err != nil {
		return nil, err
	}
	return s.repo.CreateWarehouse(ctx, wh)
}

func (s *ERPWMSService) UpdateWarehouse(ctx context.Context, userID, id int64, in *model.ERPWarehouseInput) (*model.ERPWarehouse, error) {
	if _, err := s.authorize(userID, "warehouse", "write"); err != nil {
		return nil, err
	}
	if in.ParentID != nil && *in.ParentID == id {
		return nil, fmt.Errorf("%w: 上级仓库不能设为自身", ErrERPInvalidInput)
	}
	wh, err := wmsNormalizeWarehouseInput(in)
	if err != nil {
		return nil, err
	}
	return s.repo.UpdateWarehouse(ctx, id, wh)
}

func (s *ERPWMSService) DeleteWarehouse(ctx context.Context, userID, id int64) error {
	if _, err := s.authorize(userID, "warehouse", "delete"); err != nil {
		return err
	}
	return s.repo.DeleteWarehouse(ctx, id)
}

// ============================================================================
// Bins, Reorder Alerts, Ledger & Hard Reservations
// ============================================================================

func (s *ERPWMSService) ListBins(ctx context.Context, userID int64, f model.ERPStockBinFilter) ([]model.ERPStockBin, int64, error) {
	perm, err := s.authorize(userID, "bin", "read")
	if err != nil {
		return nil, 0, err
	}
	bins, total, err := s.repo.ListBins(ctx, f)
	if err != nil {
		return nil, 0, err
	}
	for i := range bins {
		RedactBinForPermission(&bins[i], perm)
	}
	return bins, total, nil
}

func (s *ERPWMSService) ListReorderAlerts(ctx context.Context, userID int64, warehouseID *int64) ([]model.WMSReorderAlert, error) {
	perm, err := s.authorize(userID, "bin", "read")
	if err != nil {
		return nil, err
	}
	alerts, err := s.repo.ListReorderAlerts(ctx, warehouseID)
	if err != nil {
		return nil, err
	}
	for i := range alerts {
		RedactReorderAlertForPermission(&alerts[i], perm)
	}
	return alerts, nil
}

func (s *ERPWMSService) ListStockLedger(ctx context.Context, userID int64, f model.ERPStockLedgerFilter) ([]model.ERPStockLedgerEntry, int64, error) {
	perm, err := s.authorize(userID, "stock_ledger", "read")
	if err != nil {
		return nil, 0, err
	}
	entries, total, err := s.repo.ListStockLedger(ctx, f)
	if err != nil {
		return nil, 0, err
	}
	for i := range entries {
		RedactLedgerForPermission(&entries[i], perm)
	}
	return entries, total, nil
}

func (s *ERPWMSService) ListReservations(ctx context.Context, userID int64, itemID, warehouseID *int64, status string) ([]model.ERPStockReservation, error) {
	if _, err := s.authorize(userID, "bin", "read"); err != nil {
		return nil, err
	}
	return s.repo.ListReservations(ctx, itemID, warehouseID, status)
}

func (s *ERPWMSService) CreateReservation(ctx context.Context, userID int64, in *model.ERPStockReservationInput) (*model.ERPStockReservation, error) {
	if _, err := s.authorize(userID, "bin", "create"); err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	if err := s.repo.AcquireItemAdvisoryLocksTx(ctx, tx, []int64{in.ItemID}); err != nil {
		return nil, err
	}
	bin, err := s.repo.GetBinForUpdateTx(ctx, tx, in.ItemID, in.WarehouseID)
	if err != nil {
		return nil, err
	}
	freeQty := roundWMS4(bin.ActualQty - bin.ReservedStock)
	if in.ReservedQty > freeQty+1e-6 {
		return nil, fmt.Errorf("%w: 可预留自由库存不足（当前可预留 %.4f，请求预留 %.4f）", ErrERPInvalidInput, freeQty, in.ReservedQty)
	}

	bin.ReservedStock = roundWMS4(bin.ReservedStock + in.ReservedQty)
	bin.ReservedQty = roundWMS4(bin.ReservedQty + in.ReservedQty)
	bin.ProjectedQty = ComputeWMSProjectedQty(
		bin.ActualQty, bin.OrderedQty, bin.IndentedQty, bin.PlannedQty,
		bin.ReservedQty, bin.ReservedForProduction, bin.ReservedForSubcontract, bin.ReservedForProductionPlan,
	)
	if err := s.repo.UpsertBinTx(ctx, tx, bin); err != nil {
		return nil, err
	}
	res, err := s.repo.CreateReservationTx(ctx, tx, &model.ERPStockReservation{
		ItemID:        in.ItemID,
		WarehouseID:   in.WarehouseID,
		VoucherType:   strings.TrimSpace(in.VoucherType),
		VoucherID:     in.VoucherID,
		VoucherItemID: in.VoucherItemID,
		ReservedQty:   roundWMS4(in.ReservedQty),
		Notes:         strings.TrimSpace(in.Notes),
		CreatedBy:     &userID,
	})
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return res, nil
}

func (s *ERPWMSService) ReleaseReservation(ctx context.Context, userID, id int64) (*model.ERPStockReservation, error) {
	if _, err := s.authorize(userID, "bin", "write"); err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	res, err := s.repo.GetReservationByIDTx(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if res.Status == "released" || res.Status == "cancelled" || res.Status == "delivered" {
		return nil, fmt.Errorf("%w: 该预留记录已释放或已完成", ErrERPInvalidInput)
	}
	if err := s.repo.AcquireItemAdvisoryLocksTx(ctx, tx, []int64{res.ItemID}); err != nil {
		return nil, err
	}
	bin, err := s.repo.GetBinForUpdateTx(ctx, tx, res.ItemID, res.WarehouseID)
	if err != nil {
		return nil, err
	}
	releaseQty := math.Max(0, roundWMS4(res.ReservedQty-res.DeliveredQty))
	bin.ReservedStock = math.Max(0, roundWMS4(bin.ReservedStock-releaseQty))
	bin.ReservedQty = math.Max(0, roundWMS4(bin.ReservedQty-releaseQty))
	bin.ProjectedQty = ComputeWMSProjectedQty(
		bin.ActualQty, bin.OrderedQty, bin.IndentedQty, bin.PlannedQty,
		bin.ReservedQty, bin.ReservedForProduction, bin.ReservedForSubcontract, bin.ReservedForProductionPlan,
	)
	if err := s.repo.UpsertBinTx(ctx, tx, bin); err != nil {
		return nil, err
	}
	if err := s.repo.UpdateReservationStatusTx(ctx, tx, id, "released"); err != nil {
		return nil, err
	}
	out, err := s.repo.GetReservationByIDTx(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return out, nil
}

// ============================================================================
// Batches & Serials
// ============================================================================

func (s *ERPWMSService) ListBatches(ctx context.Context, userID int64, itemID *int64, query, status string, expiringDays int) ([]model.ERPStockBatch, error) {
	perm, err := s.authorize(userID, "batch", "read")
	if err != nil {
		return nil, err
	}
	rows, err := s.repo.ListBatches(ctx, itemID, query, status, expiringDays)
	if err != nil {
		return nil, err
	}
	if !perm.CanViewCost {
		for i := range rows {
			rows[i].SupplierID = nil
			rows[i].SupplierName = ""
		}
	}
	return rows, nil
}

func (s *ERPWMSService) CreateBatch(ctx context.Context, userID int64, in *model.ERPStockBatchInput) (*model.ERPStockBatch, error) {
	if _, err := s.authorize(userID, "batch", "create"); err != nil {
		return nil, err
	}
	st := strings.TrimSpace(in.Status)
	if st == "" {
		st = "active"
	}
	return s.repo.CreateBatch(ctx, &model.ERPStockBatch{
		BatchNo:    strings.TrimSpace(in.BatchNo),
		ItemID:     in.ItemID,
		SupplierID: in.SupplierID,
		MfgDate:    in.MfgDate,
		ExpiryDate: in.ExpiryDate,
		BatchQty:   roundWMS4(in.BatchQty),
		Status:     st,
		Notes:      strings.TrimSpace(in.Notes),
		CreatedBy:  &userID,
	})
}

func (s *ERPWMSService) UpdateBatch(ctx context.Context, userID, id int64, in *model.ERPStockBatchInput) (*model.ERPStockBatch, error) {
	if _, err := s.authorize(userID, "batch", "write"); err != nil {
		return nil, err
	}
	st := strings.TrimSpace(in.Status)
	if st == "" {
		st = "active"
	}
	return s.repo.UpdateBatch(ctx, id, &model.ERPStockBatch{
		BatchNo:    strings.TrimSpace(in.BatchNo),
		ItemID:     in.ItemID,
		SupplierID: in.SupplierID,
		MfgDate:    in.MfgDate,
		ExpiryDate: in.ExpiryDate,
		BatchQty:   roundWMS4(in.BatchQty),
		Status:     st,
		Notes:      strings.TrimSpace(in.Notes),
	})
}

func (s *ERPWMSService) ListSerials(ctx context.Context, userID int64, itemID, warehouseID *int64, status, query string) ([]model.ERPStockSerial, error) {
	perm, err := s.authorize(userID, "serial", "read")
	if err != nil {
		return nil, err
	}
	rows, err := s.repo.ListSerials(ctx, itemID, warehouseID, status, query)
	if err != nil {
		return nil, err
	}
	for i := range rows {
		RedactSerialForPermission(&rows[i], perm)
	}
	return rows, nil
}

func (s *ERPWMSService) CreateSerial(ctx context.Context, userID int64, in *model.ERPStockSerialInput) (*model.ERPStockSerial, error) {
	perm, err := s.authorize(userID, "serial", "create")
	if err != nil {
		return nil, err
	}
	st := strings.TrimSpace(in.Status)
	if st == "" {
		st = "active"
	}
	cost := roundWMS4(in.PurchaseCostCNY)
	if !perm.CanViewCost {
		cost = 0
	}
	out, err := s.repo.CreateSerial(ctx, &model.ERPStockSerial{
		SerialNo:           strings.TrimSpace(in.SerialNo),
		ItemID:             in.ItemID,
		WarehouseID:        in.WarehouseID,
		BatchID:            in.BatchID,
		Status:             st,
		CustomerID:         in.CustomerID,
		SupplierID:         in.SupplierID,
		WarrantyExpiryDate: in.WarrantyExpiryDate,
		PurchaseCostCNY:    cost,
		Notes:              strings.TrimSpace(in.Notes),
		CreatedBy:          &userID,
	})
	if err != nil {
		return nil, err
	}
	RedactSerialForPermission(out, perm)
	return out, nil
}

func (s *ERPWMSService) UpdateSerial(ctx context.Context, userID, id int64, in *model.ERPStockSerialInput) (*model.ERPStockSerial, error) {
	perm, err := s.authorize(userID, "serial", "write")
	if err != nil {
		return nil, err
	}
	st := strings.TrimSpace(in.Status)
	if st == "" {
		st = "active"
	}
	out, err := s.repo.UpdateSerial(ctx, id, &model.ERPStockSerial{
		SerialNo:           strings.TrimSpace(in.SerialNo),
		ItemID:             in.ItemID,
		WarehouseID:        in.WarehouseID,
		BatchID:            in.BatchID,
		Status:             st,
		CustomerID:         in.CustomerID,
		SupplierID:         in.SupplierID,
		WarrantyExpiryDate: in.WarrantyExpiryDate,
		PurchaseCostCNY:    roundWMS4(in.PurchaseCostCNY),
		Notes:              strings.TrimSpace(in.Notes),
	})
	if err != nil {
		return nil, err
	}
	RedactSerialForPermission(out, perm)
	return out, nil
}

// ============================================================================
// Stock Entries (Receipt / Issue / Transfer / In-Transit / Repack / Mfg / Subcontract)
// ============================================================================

func wmsValidateStockEntryPurpose(purpose string) error {
	switch purpose {
	case model.WMSStockEntryMaterialReceipt, model.WMSStockEntryMaterialIssue,
		model.WMSStockEntryMaterialTransfer, model.WMSStockEntryInTransitTransfer,
		model.WMSStockEntryRepack, model.WMSStockEntryMfgIssue,
		model.WMSStockEntryMfgReceipt, model.WMSStockEntrySendToSubcontractor:
		return nil
	default:
		return fmt.Errorf("%w: 不支持的库存移动用途 %q", ErrERPInvalidInput, purpose)
	}
}

func wmsBuildStockEntryModel(in *model.ERPStockEntryInput) (*model.ERPStockEntry, error) {
	purpose := strings.ToLower(strings.TrimSpace(in.Purpose))
	if err := wmsValidateStockEntryPurpose(purpose); err != nil {
		return nil, err
	}
	postingAt := time.Now()
	if in.PostingAt != nil && !in.PostingAt.IsZero() {
		postingAt = *in.PostingAt
	}
	addToTransit := in.AddToTransit || purpose == model.WMSStockEntryInTransitTransfer
	cf := in.CustomFields
	if cf == nil {
		cf = map[string]any{}
	}
	se := &model.ERPStockEntry{
		Purpose:         purpose,
		DocStatus:       model.WMSDocStatusDraft,
		FromWarehouseID: in.FromWarehouseID,
		ToWarehouseID:   in.ToWarehouseID,
		AddToTransit:    addToTransit,
		OutgoingEntryID: in.OutgoingEntryID,
		PostingAt:       postingAt,
		AdditionalCost:  roundWMS4(in.AdditionalCost),
		SourceDocType:   strings.TrimSpace(in.SourceDocType),
		SourceDocID:     in.SourceDocID,
		ProjectID:       in.ProjectID,
		CostCenterID:    in.CostCenterID,
		Remarks:         strings.TrimSpace(in.Remarks),
		CustomFields:    cf,
		Items:           make([]model.ERPStockEntryItem, 0, len(in.Items)),
	}
	for i, line := range in.Items {
		cfactor := line.ConversionFactor
		if cfactor <= 0 {
			cfactor = 1
		}
		stockQty := roundWMS4(line.Qty * cfactor)
		uom := strings.ToUpper(strings.TrimSpace(line.UOM))
		if uom == "" {
			uom = "PCS"
		}
		fw := line.FromWarehouseID
		if fw == nil {
			fw = in.FromWarehouseID
		}
		tw := line.ToWarehouseID
		if tw == nil {
			tw = in.ToWarehouseID
		}
		valRate := roundWMS4(line.BasicRate)
		amt := roundWMS4(stockQty*valRate + line.AdditionalCost)
		se.Items = append(se.Items, model.ERPStockEntryItem{
			LineNo:           i + 1,
			ItemID:           line.ItemID,
			FromWarehouseID:  fw,
			ToWarehouseID:    tw,
			Qty:              roundWMS4(line.Qty),
			UOM:              uom,
			ConversionFactor: cfactor,
			StockQty:         stockQty,
			BasicRate:        roundWMS4(line.BasicRate),
			AdditionalCost:   roundWMS4(line.AdditionalCost),
			ValuationRate:    valRate,
			Amount:           amt,
			BatchNo:          strings.TrimSpace(line.BatchNo),
			SerialNos:        line.SerialNos,
			IsFinishedItem:   line.IsFinishedItem,
			Remarks:          strings.TrimSpace(line.Remarks),
		})
	}
	return se, nil
}

func (s *ERPWMSService) ListStockEntries(ctx context.Context, userID int64, f model.ERPStockEntryFilter) ([]model.ERPStockEntry, int64, error) {
	perm, err := s.authorize(userID, "stock_entry", "read")
	if err != nil {
		return nil, 0, err
	}
	rows, total, err := s.repo.ListStockEntries(ctx, f)
	if err != nil {
		return nil, 0, err
	}
	for i := range rows {
		RedactStockEntryForPermission(&rows[i], perm)
	}
	return rows, total, nil
}

func (s *ERPWMSService) GetStockEntry(ctx context.Context, userID, id int64) (*model.ERPStockEntry, error) {
	perm, err := s.authorize(userID, "stock_entry", "read")
	if err != nil {
		return nil, err
	}
	se, err := s.repo.GetStockEntryByID(ctx, nil, id)
	if err != nil {
		return nil, err
	}
	RedactStockEntryForPermission(se, perm)
	return se, nil
}

func (s *ERPWMSService) CreateStockEntry(ctx context.Context, userID, realUserID int64, in *model.ERPStockEntryInput) (*model.ERPStockEntry, error) {
	perm, err := s.authorize(userID, "stock_entry", "create")
	if err != nil {
		return nil, err
	}
	se, err := wmsBuildStockEntryModel(in)
	if err != nil {
		return nil, err
	}
	se.CreatedBy = &userID

	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	// Auto-resolve transit warehouse for in-transit transfers if omitted
	if se.AddToTransit && se.ToWarehouseID == nil {
		if twh, err := s.repo.GetWarehouseByCode(ctx, tx, "WH-TRANSIT"); err == nil && twh != nil {
			twhID := twh.ID
			se.ToWarehouseID = &twhID
			for i := range se.Items {
				if se.Items[i].ToWarehouseID == nil {
					se.Items[i].ToWarehouseID = &twhID
				}
			}
		}
	}

	docNo, err := s.nextDocNo(ctx, tx, "stock_entry", "STK")
	if err != nil {
		return nil, err
	}
	se.EntryNo = docNo
	created, err := s.repo.CreateStockEntryTx(ctx, tx, se)
	if err != nil {
		return nil, err
	}
	if s.platform != nil {
		_ = s.platform.LogActivity(ctx, tx, model.ERPDocumentActivityInput{
			Doctype:         "stock_entry",
			DocID:           created.ID,
			DocNo:           created.EntryNo,
			ActivityType:    "system",
			Content:         fmt.Sprintf("创建出入库调拨单 %s（用途：%s）", created.EntryNo, created.Purpose),
			ActorUserID:     userID,
			RealActorUserID: realUserID,
		})
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	RedactStockEntryForPermission(created, perm)
	return created, nil
}

func (s *ERPWMSService) UpdateStockEntry(ctx context.Context, userID, id int64, in *model.ERPStockEntryInput) (*model.ERPStockEntry, error) {
	perm, err := s.authorize(userID, "stock_entry", "write")
	if err != nil {
		return nil, err
	}
	se, err := wmsBuildStockEntryModel(in)
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	updated, err := s.repo.UpdateStockEntryTx(ctx, tx, id, se)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("%w: 仅草稿状态的出入库单允许编辑", ErrERPInvalidInput)
		}
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	RedactStockEntryForPermission(updated, perm)
	return updated, nil
}

func (s *ERPWMSService) SubmitStockEntry(ctx context.Context, userID, realUserID, id int64) (*model.ERPStockEntry, error) {
	perm, err := s.authorize(userID, "stock_entry", "submit")
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	se, err := s.submitStockEntryInTx(ctx, tx, userID, realUserID, id)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	RedactStockEntryForPermission(se, perm)
	return se, nil
}

func (s *ERPWMSService) submitStockEntryInTx(ctx context.Context, tx *sql.Tx, userID, realUserID, id int64) (*model.ERPStockEntry, error) {
	se, err := s.repo.GetStockEntryByID(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if se.DocStatus != model.WMSDocStatusDraft && se.DocStatus != model.WMSDocStatusPendingApproval {
		return nil, fmt.Errorf("%w: 当前状态（%s）不可提交", ErrERPInvalidInput, se.DocStatus)
	}
	if len(se.Items) == 0 {
		return nil, fmt.Errorf("%w: 出入库单明细不能为空", ErrERPInvalidInput)
	}

	// Lock all affected items ascending up-front to eliminate cross-item deadlocks
	itemIDs := make([]int64, 0, len(se.Items))
	for _, it := range se.Items {
		itemIDs = append(itemIDs, it.ItemID)
	}
	if err := s.repo.AcquireItemAdvisoryLocksTx(ctx, tx, itemIDs); err != nil {
		return nil, err
	}

	var transitWhID *int64
	if se.AddToTransit || se.Purpose == model.WMSStockEntryInTransitTransfer {
		if se.ToWarehouseID != nil {
			transitWhID = se.ToWarehouseID
		} else if twh, err := s.repo.GetWarehouseByCode(ctx, tx, "WH-TRANSIT"); err == nil && twh != nil {
			tid := twh.ID
			transitWhID = &tid
		}
	}

	totalIn := 0.0
	totalOut := 0.0

	switch se.Purpose {
	case model.WMSStockEntryMaterialReceipt, model.WMSStockEntryMfgReceipt:
		for i := range se.Items {
			it := &se.Items[i]
			toWh := wmsCoalesceInt64Ptr(it.ToWarehouseID, se.ToWarehouseID)
			if toWh == nil {
				return nil, fmt.Errorf("%w: 第 %d 行缺少目标入库仓库", ErrERPInvalidInput, it.LineNo)
			}
			qty := it.StockQty
			if qty <= 0 {
				qty = it.Qty
			}
			unitRate := it.BasicRate
			if it.AdditionalCost > 0 && qty > 0 {
				unitRate = roundWMS4(unitRate + it.AdditionalCost/qty)
			}
			mv, err := s.PostStockMoveTx(ctx, tx, model.WMSStockMoveRequest{
				PostingAt:    se.PostingAt,
				VoucherType:  "stock_entry",
				VoucherID:    se.ID,
				VoucherNo:    se.EntryNo,
				ItemID:       it.ItemID,
				WarehouseID:  *toWh,
				QtyDelta:     qty,
				IncomingRate: unitRate,
				BatchNo:      it.BatchNo,
				SerialNos:    it.SerialNos,
				ProjectID:    se.ProjectID,
				CostCenterID: se.CostCenterID,
				ActorID:      userID,
				Notes:        se.Remarks,
			})
			if err != nil {
				return nil, err
			}
			it.ValuationRate = mv.ValuationRate
			it.Amount = roundWMS4(math.Abs(mv.StockValueDiff))
			totalIn = roundWMS4(totalIn + it.Amount)
		}

	case model.WMSStockEntryMaterialIssue, model.WMSStockEntryMfgIssue:
		for i := range se.Items {
			it := &se.Items[i]
			fromWh := wmsCoalesceInt64Ptr(it.FromWarehouseID, se.FromWarehouseID)
			if fromWh == nil {
				return nil, fmt.Errorf("%w: 第 %d 行缺少源出库仓库", ErrERPInvalidInput, it.LineNo)
			}
			qty := it.StockQty
			if qty <= 0 {
				qty = it.Qty
			}
			mv, err := s.PostStockMoveTx(ctx, tx, model.WMSStockMoveRequest{
				PostingAt:    se.PostingAt,
				VoucherType:  "stock_entry",
				VoucherID:    se.ID,
				VoucherNo:    se.EntryNo,
				ItemID:       it.ItemID,
				WarehouseID:  *fromWh,
				QtyDelta:     -qty,
				BatchNo:      it.BatchNo,
				SerialNos:    it.SerialNos,
				ProjectID:    se.ProjectID,
				CostCenterID: se.CostCenterID,
				ActorID:      userID,
				Notes:        se.Remarks,
			})
			if err != nil {
				return nil, err
			}
			it.ValuationRate = mv.ValuationRate
			it.Amount = roundWMS4(math.Abs(mv.StockValueDiff))
			totalOut = roundWMS4(totalOut + it.Amount)
		}

	case model.WMSStockEntryMaterialTransfer, model.WMSStockEntryInTransitTransfer, model.WMSStockEntrySendToSubcontractor:
		for i := range se.Items {
			it := &se.Items[i]
			fromWh := wmsCoalesceInt64Ptr(it.FromWarehouseID, se.FromWarehouseID)
			toWh := wmsCoalesceInt64Ptr(it.ToWarehouseID, se.ToWarehouseID)
			if se.AddToTransit && transitWhID != nil {
				toWh = transitWhID
			}
			if fromWh == nil || toWh == nil {
				return nil, fmt.Errorf("%w: 第 %d 行调拨必须指定调出仓与调入仓", ErrERPInvalidInput, it.LineNo)
			}
			if *fromWh == *toWh {
				return nil, fmt.Errorf("%w: 第 %d 行调出仓与调入仓不能相同", ErrERPInvalidInput, it.LineNo)
			}
			qty := it.StockQty
			if qty <= 0 {
				qty = it.Qty
			}
			outMv, err := s.PostStockMoveTx(ctx, tx, model.WMSStockMoveRequest{
				PostingAt:    se.PostingAt,
				VoucherType:  "stock_entry",
				VoucherID:    se.ID,
				VoucherNo:    se.EntryNo,
				ItemID:       it.ItemID,
				WarehouseID:  *fromWh,
				QtyDelta:     -qty,
				BatchNo:      it.BatchNo,
				SerialNos:    it.SerialNos,
				ProjectID:    se.ProjectID,
				CostCenterID: se.CostCenterID,
				ActorID:      userID,
				Notes:        se.Remarks,
			})
			if err != nil {
				return nil, err
			}
			outCost := math.Abs(outMv.StockValueDiff)
			inRate := outMv.ValuationRate
			if qty > 0 && (outCost+it.AdditionalCost) > 0 {
				inRate = roundWMS4((outCost + it.AdditionalCost) / qty)
			}
			inMv, err := s.PostStockMoveTx(ctx, tx, model.WMSStockMoveRequest{
				PostingAt:    se.PostingAt,
				VoucherType:  "stock_entry",
				VoucherID:    se.ID,
				VoucherNo:    se.EntryNo,
				ItemID:       it.ItemID,
				WarehouseID:  *toWh,
				QtyDelta:     qty,
				IncomingRate: inRate,
				BatchNo:      it.BatchNo,
				SerialNos:    it.SerialNos,
				ProjectID:    se.ProjectID,
				CostCenterID: se.CostCenterID,
				ActorID:      userID,
				Notes:        se.Remarks,
			})
			if err != nil {
				return nil, err
			}
			it.ValuationRate = inMv.ValuationRate
			it.Amount = roundWMS4(math.Abs(inMv.StockValueDiff))
			totalOut = roundWMS4(totalOut + outCost)
			totalIn = roundWMS4(totalIn + it.Amount)
		}

	case model.WMSStockEntryRepack:
		// First pass: consume source items (from_warehouse_id != nil && !is_finished_item)
		consumedValue := 0.0
		finishedIdx := make([]int, 0)
		finishedTotalQty := 0.0
		for i := range se.Items {
			it := &se.Items[i]
			qty := it.StockQty
			if qty <= 0 {
				qty = it.Qty
			}
			if it.FromWarehouseID != nil && !it.IsFinishedItem {
				outMv, err := s.PostStockMoveTx(ctx, tx, model.WMSStockMoveRequest{
					PostingAt:    se.PostingAt,
					VoucherType:  "stock_entry",
					VoucherID:    se.ID,
					VoucherNo:    se.EntryNo,
					ItemID:       it.ItemID,
					WarehouseID:  *it.FromWarehouseID,
					QtyDelta:     -qty,
					BatchNo:      it.BatchNo,
					SerialNos:    it.SerialNos,
					ProjectID:    se.ProjectID,
					CostCenterID: se.CostCenterID,
					ActorID:      userID,
					Notes:        "组装/拆包消耗",
				})
				if err != nil {
					return nil, err
				}
				it.ValuationRate = outMv.ValuationRate
				it.Amount = roundWMS4(math.Abs(outMv.StockValueDiff))
				consumedValue = roundWMS4(consumedValue + it.Amount)
				totalOut = roundWMS4(totalOut + it.Amount)
			} else if it.ToWarehouseID != nil || it.IsFinishedItem {
				finishedIdx = append(finishedIdx, i)
				finishedTotalQty = roundWMS4(finishedTotalQty + qty)
			}
		}
		if len(finishedIdx) == 0 {
			return nil, fmt.Errorf("%w: 组装/拆包单必须至少包含一行目标产出物料", ErrERPInvalidInput)
		}
		// Second pass: produce finished items, carrying forward consumed value + additional cost
		totalPool := roundWMS4(consumedValue + se.AdditionalCost)
		for _, idx := range finishedIdx {
			it := &se.Items[idx]
			toWh := wmsCoalesceInt64Ptr(it.ToWarehouseID, se.ToWarehouseID)
			if toWh == nil {
				return nil, fmt.Errorf("%w: 第 %d 行产出物料缺少目标仓库", ErrERPInvalidInput, it.LineNo)
			}
			qty := it.StockQty
			if qty <= 0 {
				qty = it.Qty
			}
			inRate := it.BasicRate
			if inRate <= 0 && finishedTotalQty > 0 {
				inRate = roundWMS4((totalPool*(qty/finishedTotalQty) + it.AdditionalCost) / qty)
			}
			inMv, err := s.PostStockMoveTx(ctx, tx, model.WMSStockMoveRequest{
				PostingAt:    se.PostingAt,
				VoucherType:  "stock_entry",
				VoucherID:    se.ID,
				VoucherNo:    se.EntryNo,
				ItemID:       it.ItemID,
				WarehouseID:  *toWh,
				QtyDelta:     qty,
				IncomingRate: inRate,
				BatchNo:      it.BatchNo,
				SerialNos:    it.SerialNos,
				ProjectID:    se.ProjectID,
				CostCenterID: se.CostCenterID,
				ActorID:      userID,
				Notes:        "组装/拆包产出",
			})
			if err != nil {
				return nil, err
			}
			it.ValuationRate = inMv.ValuationRate
			it.Amount = roundWMS4(math.Abs(inMv.StockValueDiff))
			totalIn = roundWMS4(totalIn + it.Amount)
		}
	}

	if err := s.repo.UpdateStockEntrySubmittedTx(ctx, tx, se.ID, userID, totalIn, totalOut, se.Items); err != nil {
		return nil, err
	}
	if s.platform != nil {
		_ = s.platform.LogActivity(ctx, tx, model.ERPDocumentActivityInput{
			Doctype:         "stock_entry",
			DocID:           se.ID,
			DocNo:           se.EntryNo,
			ActivityType:    "status_change",
			Content:         fmt.Sprintf("提交出入库调拨单 %s 并完成库存台账过账", se.EntryNo),
			ActorUserID:     userID,
			RealActorUserID: realUserID,
		})
	}
	return s.repo.GetStockEntryByID(ctx, tx, se.ID)
}

func (s *ERPWMSService) CancelStockEntry(ctx context.Context, userID, realUserID, id int64) (*model.ERPStockEntry, error) {
	perm, err := s.authorize(userID, "stock_entry", "cancel")
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	se, err := s.repo.GetStockEntryByID(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if se.DocStatus != model.WMSDocStatusSubmitted {
		return nil, fmt.Errorf("%w: 仅已提交状态的单据可取消冲销", ErrERPInvalidInput)
	}
	if err := s.ReverseStockMoveTx(ctx, tx, "stock_entry", se.ID, userID); err != nil {
		return nil, err
	}
	if err := s.repo.UpdateStockEntryCancelledTx(ctx, tx, se.ID, userID); err != nil {
		return nil, err
	}
	if s.platform != nil {
		_ = s.platform.LogActivity(ctx, tx, model.ERPDocumentActivityInput{
			Doctype:         "stock_entry",
			DocID:           se.ID,
			DocNo:           se.EntryNo,
			ActivityType:    "status_change",
			Content:         fmt.Sprintf("取消出入库调拨单 %s 并写入反向冲销流水", se.EntryNo),
			ActorUserID:     userID,
			RealActorUserID: realUserID,
		})
	}
	out, err := s.repo.GetStockEntryByID(ctx, tx, se.ID)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	RedactStockEntryForPermission(out, perm)
	return out, nil
}

// CompleteTransitTransfer completes step 2 of a two-step in-transit transfer by
// creating and submitting the destination receipt transfer from transit -> target warehouse.
func (s *ERPWMSService) CompleteTransitTransfer(ctx context.Context, userID, realUserID, outgoingEntryID int64, in *model.CompleteTransitTransferInput) (*model.ERPStockEntry, error) {
	perm, err := s.authorize(userID, "stock_entry", "submit")
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	outEntry, err := s.repo.GetStockEntryByID(ctx, tx, outgoingEntryID)
	if err != nil {
		return nil, err
	}
	if outEntry.DocStatus != model.WMSDocStatusSubmitted || (!outEntry.AddToTransit && outEntry.Purpose != model.WMSStockEntryInTransitTransfer) {
		return nil, fmt.Errorf("%w: 该单据不是已提交的在途调拨单", ErrERPInvalidInput)
	}
	if outEntry.TransitCompleted {
		return nil, fmt.Errorf("%w: 该在途调拨单已完成确认收货", ErrERPInvalidInput)
	}
	transitWh := outEntry.ToWarehouseID
	if transitWh == nil {
		if twh, err := s.repo.GetWarehouseByCode(ctx, tx, "WH-TRANSIT"); err == nil && twh != nil {
			tid := twh.ID
			transitWh = &tid
		}
	}
	if transitWh == nil {
		return nil, fmt.Errorf("%w: 无法定位源在途仓库", ErrERPInvalidInput)
	}

	targetWh := in.ToWarehouseID
	docNo, err := s.nextDocNo(ctx, tx, "stock_entry", "STK")
	if err != nil {
		return nil, err
	}
	inItems := make([]model.ERPStockEntryItem, 0, len(outEntry.Items))
	for i, it := range outEntry.Items {
		inItems = append(inItems, model.ERPStockEntryItem{
			LineNo:           i + 1,
			ItemID:           it.ItemID,
			FromWarehouseID:  transitWh,
			ToWarehouseID:    &targetWh,
			Qty:              it.Qty,
			UOM:              it.UOM,
			ConversionFactor: it.ConversionFactor,
			StockQty:         it.StockQty,
			BasicRate:        it.ValuationRate,
			BatchNo:          it.BatchNo,
			SerialNos:        it.SerialNos,
			Remarks:          it.Remarks,
		})
	}
	remarks := strings.TrimSpace(in.Remarks)
	if remarks == "" {
		remarks = fmt.Sprintf("在途调拨确认收货（来源：%s）", outEntry.EntryNo)
	}
	step2, err := s.repo.CreateStockEntryTx(ctx, tx, &model.ERPStockEntry{
		EntryNo:         docNo,
		Purpose:         model.WMSStockEntryMaterialTransfer,
		DocStatus:       model.WMSDocStatusDraft,
		FromWarehouseID: transitWh,
		ToWarehouseID:   &targetWh,
		OutgoingEntryID: &outEntry.ID,
		PostingAt:       time.Now(),
		Remarks:         remarks,
		CustomFields:    map[string]any{},
		Items:           inItems,
		CreatedBy:       &userID,
	})
	if err != nil {
		return nil, err
	}
	submitted, err := s.submitStockEntryInTx(ctx, tx, userID, realUserID, step2.ID)
	if err != nil {
		return nil, err
	}
	if err := s.repo.MarkTransitCompletedTx(ctx, tx, outEntry.ID); err != nil {
		return nil, err
	}
	if s.platform != nil {
		_ = s.platform.RecordLink(ctx, tx, model.ERPDocumentLinkInput{
			SourceDoctype: "stock_entry",
			SourceID:      outEntry.ID,
			SourceNo:      outEntry.EntryNo,
			TargetDoctype: "stock_entry",
			TargetID:      submitted.ID,
			TargetNo:      submitted.EntryNo,
			LinkType:      "transit_receipt",
			CreatedBy:     &userID,
		})
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	RedactStockEntryForPermission(submitted, perm)
	return submitted, nil
}

// ============================================================================
// Stock Reconciliations (Opening Stock & Cycle Count)
// ============================================================================

func (s *ERPWMSService) ListReconciliations(ctx context.Context, userID int64, docStatus string, warehouseID *int64, page, size int) ([]model.ERPStockReconciliation, int64, error) {
	perm, err := s.authorize(userID, "stock_reconciliation", "read")
	if err != nil {
		return nil, 0, err
	}
	rows, total, err := s.repo.ListReconciliations(ctx, docStatus, warehouseID, page, size)
	if err != nil {
		return nil, 0, err
	}
	for i := range rows {
		RedactReconciliationForPermission(&rows[i], perm)
	}
	return rows, total, nil
}

func (s *ERPWMSService) GetReconciliation(ctx context.Context, userID, id int64) (*model.ERPStockReconciliation, error) {
	perm, err := s.authorize(userID, "stock_reconciliation", "read")
	if err != nil {
		return nil, err
	}
	sr, err := s.repo.GetReconciliationByID(ctx, nil, id)
	if err != nil {
		return nil, err
	}
	RedactReconciliationForPermission(sr, perm)
	return sr, nil
}

func wmsBuildReconciliationModel(in *model.ERPStockReconciliationInput) (*model.ERPStockReconciliation, error) {
	purpose := strings.ToLower(strings.TrimSpace(in.Purpose))
	if purpose == "" {
		purpose = "stock_reconciliation"
	}
	if purpose != "opening_stock" && purpose != "stock_reconciliation" {
		return nil, fmt.Errorf("%w: 盘点用途仅支持 opening_stock / stock_reconciliation", ErrERPInvalidInput)
	}
	postingAt := time.Now()
	if in.PostingAt != nil && !in.PostingAt.IsZero() {
		postingAt = *in.PostingAt
	}
	sr := &model.ERPStockReconciliation{
		Purpose:     purpose,
		WarehouseID: in.WarehouseID,
		DocStatus:   model.WMSDocStatusDraft,
		PostingAt:   postingAt,
		Remarks:     strings.TrimSpace(in.Remarks),
		Items:       make([]model.ERPStockReconciliationItem, 0, len(in.Items)),
	}
	for i, it := range in.Items {
		whID := it.WarehouseID
		if whID <= 0 && in.WarehouseID != nil {
			whID = *in.WarehouseID
		}
		if whID <= 0 {
			return nil, fmt.Errorf("%w: 第 %d 行盘点明细缺少仓库", ErrERPInvalidInput, i+1)
		}
		sr.Items = append(sr.Items, model.ERPStockReconciliationItem{
			LineNo:        i + 1,
			ItemID:        it.ItemID,
			WarehouseID:   whID,
			CountedQty:    roundWMS4(it.CountedQty),
			ValuationRate: roundWMS4(it.ValuationRate),
			BatchNo:       strings.TrimSpace(it.BatchNo),
			Remarks:       strings.TrimSpace(it.Remarks),
		})
	}
	return sr, nil
}

func (s *ERPWMSService) CreateReconciliation(ctx context.Context, userID int64, in *model.ERPStockReconciliationInput) (*model.ERPStockReconciliation, error) {
	perm, err := s.authorize(userID, "stock_reconciliation", "create")
	if err != nil {
		return nil, err
	}
	sr, err := wmsBuildReconciliationModel(in)
	if err != nil {
		return nil, err
	}
	sr.CreatedBy = &userID

	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	// Snapshot current bin qty/valuation for preview diffs
	for i := range sr.Items {
		bin, err := s.repo.GetBinSummary(ctx, sr.Items[i].ItemID, sr.Items[i].WarehouseID)
		if err == nil {
			sr.Items[i].CurrentQty = bin.ActualQty
			sr.Items[i].CurrentValuationRate = bin.ValuationRate
			if sr.Items[i].ValuationRate <= 0 {
				sr.Items[i].ValuationRate = bin.ValuationRate
			}
			sr.Items[i].QtyDiff = roundWMS4(sr.Items[i].CountedQty - bin.ActualQty)
			sr.Items[i].ValueDiff = roundWMS4(sr.Items[i].CountedQty*sr.Items[i].ValuationRate - bin.StockValue)
			sr.TotalQtyDiff = roundWMS4(sr.TotalQtyDiff + sr.Items[i].QtyDiff)
			sr.TotalValueDiff = roundWMS4(sr.TotalValueDiff + sr.Items[i].ValueDiff)
		}
	}
	docNo, err := s.nextDocNo(ctx, tx, "stock_reconciliation", "REC")
	if err != nil {
		return nil, err
	}
	sr.RecoNo = docNo
	created, err := s.repo.CreateReconciliationTx(ctx, tx, sr)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	RedactReconciliationForPermission(created, perm)
	return created, nil
}

func (s *ERPWMSService) UpdateReconciliation(ctx context.Context, userID, id int64, in *model.ERPStockReconciliationInput) (*model.ERPStockReconciliation, error) {
	perm, err := s.authorize(userID, "stock_reconciliation", "write")
	if err != nil {
		return nil, err
	}
	sr, err := wmsBuildReconciliationModel(in)
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	updated, err := s.repo.UpdateReconciliationTx(ctx, tx, id, sr)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("%w: 仅草稿状态的盘点单允许修改", ErrERPInvalidInput)
		}
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	RedactReconciliationForPermission(updated, perm)
	return updated, nil
}

func (s *ERPWMSService) SubmitReconciliation(ctx context.Context, userID, realUserID, id int64) (*model.ERPStockReconciliation, error) {
	perm, err := s.authorize(userID, "stock_reconciliation", "submit")
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	sr, err := s.repo.GetReconciliationByID(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if sr.DocStatus != model.WMSDocStatusDraft {
		return nil, fmt.Errorf("%w: 仅草稿状态的盘点单可提交过账", ErrERPInvalidInput)
	}
	itemIDs := make([]int64, 0, len(sr.Items))
	for _, it := range sr.Items {
		itemIDs = append(itemIDs, it.ItemID)
	}
	if err := s.repo.AcquireItemAdvisoryLocksTx(ctx, tx, itemIDs); err != nil {
		return nil, err
	}

	totalQtyDiff := 0.0
	totalValDiff := 0.0
	for i := range sr.Items {
		it := &sr.Items[i]
		item, err := s.repo.GetItemByID(ctx, tx, it.ItemID)
		if err != nil {
			return nil, err
		}
		bin, err := s.repo.GetBinForUpdateTx(ctx, tx, it.ItemID, it.WarehouseID)
		if err != nil {
			return nil, err
		}
		if it.CountedQty < bin.ReservedStock-1e-6 {
			return nil, fmt.Errorf("%w: 物料 %s 实盘数量 (%.4f) 小于已硬预留库存 (%.4f)，请先释放预留", ErrERPInvalidInput, item.ItemCode, it.CountedQty, bin.ReservedStock)
		}
		it.CurrentQty = bin.ActualQty
		it.CurrentValuationRate = bin.ValuationRate
		valRate := it.ValuationRate
		if valRate <= 0 {
			if bin.ValuationRate > 0 {
				valRate = bin.ValuationRate
			} else if item.ValuationRate > 0 {
				valRate = item.ValuationRate
			} else {
				valRate = item.StandardCost
			}
		}
		valRate = roundWMS4(valRate)
		it.ValuationRate = valRate
		it.QtyDiff = roundWMS4(it.CountedQty - bin.ActualQty)
		newStockVal := roundWMS4(it.CountedQty * valRate)
		it.ValueDiff = roundWMS4(newStockVal - bin.StockValue)
		totalQtyDiff = roundWMS4(totalQtyDiff + it.QtyDiff)
		totalValDiff = roundWMS4(totalValDiff + it.ValueDiff)

		if math.Abs(it.QtyDiff) < 1e-9 && math.Abs(it.ValueDiff) < 1e-9 {
			continue
		}

		var fifoQueue []model.FIFOQueueEntry
		if it.CountedQty > 1e-6 {
			fifoQueue = []model.FIFOQueueEntry{{Qty: it.CountedQty, Rate: valRate}}
		} else {
			fifoQueue = []model.FIFOQueueEntry{}
		}
		bin.ActualQty = it.CountedQty
		bin.ValuationRate = valRate
		bin.StockValue = newStockVal
		bin.FIFOQueue = fifoQueue
		bin.ProjectedQty = ComputeWMSProjectedQty(
			bin.ActualQty, bin.OrderedQty, bin.IndentedQty, bin.PlannedQty,
			bin.ReservedQty, bin.ReservedForProduction, bin.ReservedForSubcontract, bin.ReservedForProductionPlan,
		)
		if err := s.repo.UpsertBinTx(ctx, tx, bin); err != nil {
			return nil, err
		}
		if valRate > 0 {
			_ = s.repo.UpdateItemValuationRateTx(ctx, tx, it.ItemID, valRate)
		}

		inRate, outRate := 0.0, 0.0
		if it.QtyDiff >= 0 {
			inRate = valRate
		} else {
			outRate = bin.ValuationRate
		}
		err = s.repo.InsertStockLedgerTx(ctx, tx, &model.ERPStockLedgerEntry{
			PostingAt:      sr.PostingAt,
			VoucherType:    "stock_reconciliation",
			VoucherID:      sr.ID,
			VoucherNo:      sr.RecoNo,
			VoucherItemID:  &it.ID,
			ItemID:         it.ItemID,
			WarehouseID:    it.WarehouseID,
			BatchNo:        it.BatchNo,
			QtyDelta:       it.QtyDiff,
			QtyAfter:       it.CountedQty,
			IncomingRate:   inRate,
			OutgoingRate:   outRate,
			ValuationRate:  valRate,
			StockValue:     newStockVal,
			StockValueDiff: it.ValueDiff,
			FIFOQueue:      fifoQueue,
			Notes:          fmt.Sprintf("盘点调账（%s）", sr.Purpose),
			CreatedBy:      &userID,
		})
		if err != nil {
			return nil, err
		}
	}

	if err := s.repo.UpdateReconciliationSubmittedTx(ctx, tx, sr.ID, userID, totalQtyDiff, totalValDiff, sr.Items); err != nil {
		return nil, err
	}
	if s.platform != nil {
		_ = s.platform.LogActivity(ctx, tx, model.ERPDocumentActivityInput{
			Doctype:         "stock_reconciliation",
			DocID:           sr.ID,
			DocNo:           sr.RecoNo,
			ActivityType:    "status_change",
			Content:         fmt.Sprintf("提交库存盘点调账单 %s（数量差 %.4f）", sr.RecoNo, totalQtyDiff),
			ActorUserID:     userID,
			RealActorUserID: realUserID,
		})
	}
	out, err := s.repo.GetReconciliationByID(ctx, tx, sr.ID)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	RedactReconciliationForPermission(out, perm)
	return out, nil
}

// ============================================================================
// Purchase Receipts (Accepted + Rejected Split Warehouses + Trade Order Sync)
// ============================================================================

func wmsBuildPurchaseReceiptModel(in *model.ERPPurchaseReceiptInput) (*model.ERPPurchaseReceipt, error) {
	postingAt := time.Now()
	if in.PostingAt != nil && !in.PostingAt.IsZero() {
		postingAt = *in.PostingAt
	}
	curr := strings.ToUpper(strings.TrimSpace(in.Currency))
	if curr == "" {
		curr = "CNY"
	}
	fx := in.ExchangeRateCNY
	if fx <= 0 {
		fx = 1
	}
	cf := in.CustomFields
	if cf == nil {
		cf = map[string]any{}
	}
	pr := &model.ERPPurchaseReceipt{
		SupplierID:          in.SupplierID,
		SupplierName:        strings.TrimSpace(in.SupplierName),
		PurchaseOrderID:     in.PurchaseOrderID,
		TradeOrderID:        in.TradeOrderID,
		IsReturn:            in.IsReturn,
		ReturnAgainstID:     in.ReturnAgainstID,
		DocStatus:           model.WMSDocStatusDraft,
		PostingAt:           postingAt,
		AcceptedWarehouseID: in.AcceptedWarehouseID,
		RejectedWarehouseID: in.RejectedWarehouseID,
		Currency:            curr,
		ExchangeRateCNY:     fx,
		Remarks:             strings.TrimSpace(in.Remarks),
		CustomFields:        cf,
		Items:               make([]model.ERPPurchaseReceiptItem, 0, len(in.Items)),
	}
	for i, line := range in.Items {
		accQty := roundWMS4(line.AcceptedQty)
		rejQty := roundWMS4(line.RejectedQty)
		recQty := roundWMS4(line.ReceivedQty)
		if recQty <= 0 {
			recQty = roundWMS4(accQty + rejQty)
		}
		if accQty <= 0 && rejQty <= 0 && recQty > 0 {
			accQty = recQty
		}
		if accQty+rejQty <= 0 {
			return nil, fmt.Errorf("%w: 第 %d 行合格数量与拒收数量不能同时为 0", ErrERPInvalidInput, i+1)
		}
		uom := strings.ToUpper(strings.TrimSpace(line.UOM))
		if uom == "" {
			uom = "PCS"
		}
		unitCostCNY := roundWMS4(line.UnitPrice * fx)
		amt := roundWMS4(accQty * line.UnitPrice)
		amtCNY := roundWMS4(accQty * unitCostCNY)
		pr.TotalQty = roundWMS4(pr.TotalQty + accQty)
		pr.TotalRejectedQty = roundWMS4(pr.TotalRejectedQty + rejQty)
		pr.TotalAmount = roundWMS4(pr.TotalAmount + amt)
		pr.TotalAmountCNY = roundWMS4(pr.TotalAmountCNY + amtCNY)
		pr.Items = append(pr.Items, model.ERPPurchaseReceiptItem{
			LineNo:              i + 1,
			ItemID:              line.ItemID,
			UOM:                 uom,
			ReceivedQty:         recQty,
			AcceptedQty:         accQty,
			RejectedQty:         rejQty,
			AcceptedWarehouseID: wmsCoalesceInt64Ptr(line.AcceptedWarehouseID, in.AcceptedWarehouseID),
			RejectedWarehouseID: wmsCoalesceInt64Ptr(line.RejectedWarehouseID, in.RejectedWarehouseID),
			UnitPrice:           roundWMS4(line.UnitPrice),
			UnitCostCNY:         unitCostCNY,
			Amount:              amt,
			AmountCNY:           amtCNY,
			BatchNo:             strings.TrimSpace(line.BatchNo),
			SerialNos:           line.SerialNos,
			QualityInspectionID: line.QualityInspectionID,
			PurchaseOrderItemID: line.PurchaseOrderItemID,
			TradeOrderItemID:    line.TradeOrderItemID,
			Remarks:             strings.TrimSpace(line.Remarks),
		})
	}
	return pr, nil
}

func (s *ERPWMSService) ListPurchaseReceipts(ctx context.Context, userID int64, f model.ERPPurchaseReceiptFilter) ([]model.ERPPurchaseReceipt, int64, error) {
	perm, err := s.authorize(userID, "purchase_receipt", "read")
	if err != nil {
		return nil, 0, err
	}
	rows, total, err := s.repo.ListPurchaseReceipts(ctx, f)
	if err != nil {
		return nil, 0, err
	}
	for i := range rows {
		RedactPurchaseReceiptForPermission(&rows[i], perm)
	}
	return rows, total, nil
}

func (s *ERPWMSService) GetPurchaseReceipt(ctx context.Context, userID, id int64) (*model.ERPPurchaseReceipt, error) {
	perm, err := s.authorize(userID, "purchase_receipt", "read")
	if err != nil {
		return nil, err
	}
	pr, err := s.repo.GetPurchaseReceiptByID(ctx, nil, id)
	if err != nil {
		return nil, err
	}
	RedactPurchaseReceiptForPermission(pr, perm)
	return pr, nil
}

func (s *ERPWMSService) CreatePurchaseReceipt(ctx context.Context, userID, realUserID int64, in *model.ERPPurchaseReceiptInput) (*model.ERPPurchaseReceipt, error) {
	perm, err := s.authorize(userID, "purchase_receipt", "create")
	if err != nil {
		return nil, err
	}
	pr, err := wmsBuildPurchaseReceiptModel(in)
	if err != nil {
		return nil, err
	}
	pr.CreatedBy = &userID

	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	if pr.AcceptedWarehouseID == nil {
		if wh, err := s.repo.GetWarehouseByCode(ctx, tx, "WH-MAIN"); err == nil && wh != nil {
			id := wh.ID
			pr.AcceptedWarehouseID = &id
		}
	}
	if pr.RejectedWarehouseID == nil {
		if wh, err := s.repo.GetWarehouseByCode(ctx, tx, "WH-REJECT"); err == nil && wh != nil {
			id := wh.ID
			pr.RejectedWarehouseID = &id
		}
	}
	for i := range pr.Items {
		if pr.Items[i].AcceptedWarehouseID == nil {
			pr.Items[i].AcceptedWarehouseID = pr.AcceptedWarehouseID
		}
		if pr.Items[i].RejectedWarehouseID == nil {
			pr.Items[i].RejectedWarehouseID = pr.RejectedWarehouseID
		}
	}

	docNo, err := s.nextDocNo(ctx, tx, "purchase_receipt", "PR")
	if err != nil {
		return nil, err
	}
	pr.ReceiptNo = docNo
	created, err := s.repo.CreatePurchaseReceiptTx(ctx, tx, pr)
	if err != nil {
		return nil, err
	}
	if s.platform != nil {
		_ = s.platform.LogActivity(ctx, tx, model.ERPDocumentActivityInput{
			Doctype:         "purchase_receipt",
			DocID:           created.ID,
			DocNo:           created.ReceiptNo,
			ActivityType:    "system",
			Content:         fmt.Sprintf("创建采购入库单 %s", created.ReceiptNo),
			ActorUserID:     userID,
			RealActorUserID: realUserID,
		})
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	RedactPurchaseReceiptForPermission(created, perm)
	return created, nil
}

func (s *ERPWMSService) UpdatePurchaseReceipt(ctx context.Context, userID, id int64, in *model.ERPPurchaseReceiptInput) (*model.ERPPurchaseReceipt, error) {
	perm, err := s.authorize(userID, "purchase_receipt", "write")
	if err != nil {
		return nil, err
	}
	pr, err := wmsBuildPurchaseReceiptModel(in)
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	updated, err := s.repo.UpdatePurchaseReceiptTx(ctx, tx, id, pr)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("%w: 仅草稿状态的采购入库单允许编辑", ErrERPInvalidInput)
		}
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	RedactPurchaseReceiptForPermission(updated, perm)
	return updated, nil
}

func (s *ERPWMSService) SubmitPurchaseReceipt(ctx context.Context, userID, realUserID, id int64) (*model.ERPPurchaseReceipt, error) {
	perm, err := s.authorize(userID, "purchase_receipt", "submit")
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	pr, err := s.repo.GetPurchaseReceiptByID(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if pr.DocStatus != model.WMSDocStatusDraft && pr.DocStatus != model.WMSDocStatusPendingApproval {
		return nil, fmt.Errorf("%w: 当前状态（%s）不可提交采购入库单", ErrERPInvalidInput, pr.DocStatus)
	}
	itemIDs := make([]int64, 0, len(pr.Items))
	for _, it := range pr.Items {
		itemIDs = append(itemIDs, it.ItemID)
	}
	if err := s.repo.AcquireItemAdvisoryLocksTx(ctx, tx, itemIDs); err != nil {
		return nil, err
	}

	var defaultMainWh, defaultRejWh *int64
	if wh, err := s.repo.GetWarehouseByCode(ctx, tx, "WH-MAIN"); err == nil && wh != nil {
		wid := wh.ID
		defaultMainWh = &wid
	}
	if wh, err := s.repo.GetWarehouseByCode(ctx, tx, "WH-REJECT"); err == nil && wh != nil {
		wid := wh.ID
		defaultRejWh = &wid
	}

	sign := 1.0
	if pr.IsReturn {
		sign = -1.0
	}

	for _, it := range pr.Items {
		accWh := wmsCoalesceInt64Ptr(it.AcceptedWarehouseID, pr.AcceptedWarehouseID, defaultMainWh)
		rejWh := wmsCoalesceInt64Ptr(it.RejectedWarehouseID, pr.RejectedWarehouseID, defaultRejWh)
		if it.AcceptedQty > 0 {
			if accWh == nil {
				return nil, fmt.Errorf("%w: 第 %d 行缺少良品入库仓库", ErrERPInvalidInput, it.LineNo)
			}
			if _, err := s.PostStockMoveTx(ctx, tx, model.WMSStockMoveRequest{
				PostingAt:    pr.PostingAt,
				VoucherType:  "purchase_receipt",
				VoucherID:    pr.ID,
				VoucherNo:    pr.ReceiptNo,
				ItemID:       it.ItemID,
				WarehouseID:  *accWh,
				QtyDelta:     roundWMS4(sign * it.AcceptedQty),
				IncomingRate: it.UnitCostCNY,
				BatchNo:      it.BatchNo,
				SerialNos:    it.SerialNos,
				ActorID:      userID,
				Notes:        "采购验收良品入库",
			}); err != nil {
				return nil, err
			}
		}
		if it.RejectedQty > 0 {
			if rejWh == nil {
				return nil, fmt.Errorf("%w: 第 %d 行存在拒收数量但缺少不良品拒收仓", ErrERPInvalidInput, it.LineNo)
			}
			if _, err := s.PostStockMoveTx(ctx, tx, model.WMSStockMoveRequest{
				PostingAt:    pr.PostingAt,
				VoucherType:  "purchase_receipt",
				VoucherID:    pr.ID,
				VoucherNo:    pr.ReceiptNo,
				ItemID:       it.ItemID,
				WarehouseID:  *rejWh,
				QtyDelta:     roundWMS4(sign * it.RejectedQty),
				IncomingRate: it.UnitCostCNY,
				BatchNo:      it.BatchNo,
				ActorID:      userID,
				Notes:        "采购验收不良品入拒收仓",
			}); err != nil {
				return nil, err
			}
		}
		// Sync trade_order_items.received_quantity & accepted_quantity
		if it.TradeOrderItemID != nil && *it.TradeOrderItemID > 0 {
			if err := s.repo.AdjustTradeOrderItemReceivedTx(ctx, tx, *it.TradeOrderItemID, sign*it.ReceivedQty, sign*it.AcceptedQty); err != nil {
				return nil, err
			}
		}
	}

	if err := s.repo.UpdatePurchaseReceiptStatusTx(ctx, tx, pr.ID, model.WMSDocStatusSubmitted, userID); err != nil {
		return nil, err
	}
	if s.platform != nil {
		if pr.TradeOrderID != nil && *pr.TradeOrderID > 0 {
			_ = s.platform.RecordLink(ctx, tx, model.ERPDocumentLinkInput{
				SourceDoctype: "trade_order",
				SourceID:      *pr.TradeOrderID,
				TargetDoctype: "purchase_receipt",
				TargetID:      pr.ID,
				TargetNo:      pr.ReceiptNo,
				LinkType:      "generated_from",
				CreatedBy:     &userID,
			})
		}
		if pr.PurchaseOrderID != nil && *pr.PurchaseOrderID > 0 {
			_ = s.platform.RecordLink(ctx, tx, model.ERPDocumentLinkInput{
				SourceDoctype: "purchase_order",
				SourceID:      *pr.PurchaseOrderID,
				TargetDoctype: "purchase_receipt",
				TargetID:      pr.ID,
				TargetNo:      pr.ReceiptNo,
				LinkType:      "generated_from",
				CreatedBy:     &userID,
			})
		}
		_ = s.platform.LogActivity(ctx, tx, model.ERPDocumentActivityInput{
			Doctype:         "purchase_receipt",
			DocID:           pr.ID,
			DocNo:           pr.ReceiptNo,
			ActivityType:    "status_change",
			Content:         fmt.Sprintf("提交采购入库单 %s（合格 %.4f / 拒收 %.4f）", pr.ReceiptNo, pr.TotalQty, pr.TotalRejectedQty),
			ActorUserID:     userID,
			RealActorUserID: realUserID,
		})
	}
	out, err := s.repo.GetPurchaseReceiptByID(ctx, tx, pr.ID)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	RedactPurchaseReceiptForPermission(out, perm)
	return out, nil
}

func (s *ERPWMSService) CancelPurchaseReceipt(ctx context.Context, userID, realUserID, id int64) (*model.ERPPurchaseReceipt, error) {
	perm, err := s.authorize(userID, "purchase_receipt", "cancel")
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	pr, err := s.repo.GetPurchaseReceiptByID(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if pr.DocStatus != model.WMSDocStatusSubmitted {
		return nil, fmt.Errorf("%w: 仅已提交状态的采购入库单可取消冲销", ErrERPInvalidInput)
	}
	if err := s.ReverseStockMoveTx(ctx, tx, "purchase_receipt", pr.ID, userID); err != nil {
		return nil, err
	}
	sign := -1.0
	if pr.IsReturn {
		sign = 1.0
	}
	for _, it := range pr.Items {
		if it.TradeOrderItemID != nil && *it.TradeOrderItemID > 0 {
			if err := s.repo.AdjustTradeOrderItemReceivedTx(ctx, tx, *it.TradeOrderItemID, sign*it.ReceivedQty, sign*it.AcceptedQty); err != nil {
				return nil, err
			}
		}
	}
	if err := s.repo.UpdatePurchaseReceiptStatusTx(ctx, tx, pr.ID, model.WMSDocStatusCancelled, userID); err != nil {
		return nil, err
	}
	if s.platform != nil {
		_ = s.platform.LogActivity(ctx, tx, model.ERPDocumentActivityInput{
			Doctype:         "purchase_receipt",
			DocID:           pr.ID,
			DocNo:           pr.ReceiptNo,
			ActivityType:    "status_change",
			Content:         fmt.Sprintf("取消采购入库单 %s 并写入反向冲销台账", pr.ReceiptNo),
			ActorUserID:     userID,
			RealActorUserID: realUserID,
		})
	}
	out, err := s.repo.GetPurchaseReceiptByID(ctx, tx, pr.ID)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	RedactPurchaseReceiptForPermission(out, perm)
	return out, nil
}

// ============================================================================
// Delivery Notes (Sales Dispatch, Bundle Expansion, Returns, Print Without Amount)
// ============================================================================

func wmsBuildDeliveryNoteModel(in *model.ERPDeliveryNoteInput) (*model.ERPDeliveryNote, error) {
	postingAt := time.Now()
	if in.PostingAt != nil && !in.PostingAt.IsZero() {
		postingAt = *in.PostingAt
	}
	curr := strings.ToUpper(strings.TrimSpace(in.Currency))
	if curr == "" {
		curr = "CNY"
	}
	fx := in.ExchangeRateCNY
	if fx <= 0 {
		fx = 1
	}
	cf := in.CustomFields
	if cf == nil {
		cf = map[string]any{}
	}
	dn := &model.ERPDeliveryNote{
		CustomerID:         in.CustomerID,
		CustomerName:       strings.TrimSpace(in.CustomerName),
		TradeOrderID:       in.TradeOrderID,
		IsReturn:           in.IsReturn,
		ReturnAgainstID:    in.ReturnAgainstID,
		DocStatus:          model.WMSDocStatusDraft,
		PostingAt:          postingAt,
		SourceWarehouseID:  in.SourceWarehouseID,
		Currency:           curr,
		ExchangeRateCNY:    fx,
		Carrier:            strings.TrimSpace(in.Carrier),
		TrackingNo:         strings.TrimSpace(in.TrackingNo),
		ShippingAddress:    strings.TrimSpace(in.ShippingAddress),
		PrintWithoutAmount: in.PrintWithoutAmount,
		Remarks:            strings.TrimSpace(in.Remarks),
		CustomFields:       cf,
		Items:              make([]model.ERPDeliveryNoteItem, 0, len(in.Items)),
	}
	for i, line := range in.Items {
		uom := strings.ToUpper(strings.TrimSpace(line.UOM))
		if uom == "" {
			uom = "PCS"
		}
		amt := roundWMS4(line.Qty * line.UnitPrice)
		dn.TotalQty = roundWMS4(dn.TotalQty + line.Qty)
		dn.TotalAmount = roundWMS4(dn.TotalAmount + amt)
		dn.Items = append(dn.Items, model.ERPDeliveryNoteItem{
			LineNo:           i + 1,
			ItemID:           line.ItemID,
			WarehouseID:      wmsCoalesceInt64Ptr(line.WarehouseID, in.SourceWarehouseID),
			UOM:              uom,
			Qty:              roundWMS4(line.Qty),
			UnitPrice:        roundWMS4(line.UnitPrice),
			Amount:           amt,
			BatchNo:          strings.TrimSpace(line.BatchNo),
			SerialNos:        line.SerialNos,
			TradeOrderItemID: line.TradeOrderItemID,
			Remarks:          strings.TrimSpace(line.Remarks),
		})
	}
	return dn, nil
}

func (s *ERPWMSService) ListDeliveryNotes(ctx context.Context, userID int64, f model.ERPDeliveryNoteFilter) ([]model.ERPDeliveryNote, int64, error) {
	perm, err := s.authorize(userID, "delivery_note", "read")
	if err != nil {
		return nil, 0, err
	}
	rows, total, err := s.repo.ListDeliveryNotes(ctx, f)
	if err != nil {
		return nil, 0, err
	}
	for i := range rows {
		RedactDeliveryNoteForPermission(&rows[i], perm)
	}
	return rows, total, nil
}

func (s *ERPWMSService) GetDeliveryNote(ctx context.Context, userID, id int64) (*model.ERPDeliveryNote, error) {
	perm, err := s.authorize(userID, "delivery_note", "read")
	if err != nil {
		return nil, err
	}
	dn, err := s.repo.GetDeliveryNoteByID(ctx, nil, id)
	if err != nil {
		return nil, err
	}
	RedactDeliveryNoteForPermission(dn, perm)
	return dn, nil
}

func (s *ERPWMSService) CreateDeliveryNote(ctx context.Context, userID, realUserID int64, in *model.ERPDeliveryNoteInput) (*model.ERPDeliveryNote, error) {
	perm, err := s.authorize(userID, "delivery_note", "create")
	if err != nil {
		return nil, err
	}
	dn, err := wmsBuildDeliveryNoteModel(in)
	if err != nil {
		return nil, err
	}
	dn.CreatedBy = &userID

	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	if dn.SourceWarehouseID == nil {
		if wh, err := s.repo.GetWarehouseByCode(ctx, tx, "WH-MAIN"); err == nil && wh != nil {
			wid := wh.ID
			dn.SourceWarehouseID = &wid
		}
	}
	for i := range dn.Items {
		if dn.Items[i].WarehouseID == nil {
			dn.Items[i].WarehouseID = dn.SourceWarehouseID
		}
	}
	docNo, err := s.nextDocNo(ctx, tx, "delivery_note", "DN")
	if err != nil {
		return nil, err
	}
	dn.DNNo = docNo
	created, err := s.repo.CreateDeliveryNoteTx(ctx, tx, dn)
	if err != nil {
		return nil, err
	}
	if s.platform != nil {
		_ = s.platform.LogActivity(ctx, tx, model.ERPDocumentActivityInput{
			Doctype:         "delivery_note",
			DocID:           created.ID,
			DocNo:           created.DNNo,
			ActivityType:    "system",
			Content:         fmt.Sprintf("创建销售出库单 %s", created.DNNo),
			ActorUserID:     userID,
			RealActorUserID: realUserID,
		})
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	RedactDeliveryNoteForPermission(created, perm)
	return created, nil
}

func (s *ERPWMSService) UpdateDeliveryNote(ctx context.Context, userID, id int64, in *model.ERPDeliveryNoteInput) (*model.ERPDeliveryNote, error) {
	perm, err := s.authorize(userID, "delivery_note", "write")
	if err != nil {
		return nil, err
	}
	dn, err := wmsBuildDeliveryNoteModel(in)
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	updated, err := s.repo.UpdateDeliveryNoteTx(ctx, tx, id, dn)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("%w: 仅草稿状态的销售出库单允许编辑", ErrERPInvalidInput)
		}
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	RedactDeliveryNoteForPermission(updated, perm)
	return updated, nil
}

func (s *ERPWMSService) SubmitDeliveryNote(ctx context.Context, userID, realUserID, id int64) (*model.ERPDeliveryNote, error) {
	perm, err := s.authorize(userID, "delivery_note", "submit")
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	dn, err := s.repo.GetDeliveryNoteByID(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if dn.DocStatus != model.WMSDocStatusDraft && dn.DocStatus != model.WMSDocStatusPendingApproval {
		return nil, fmt.Errorf("%w: 当前状态（%s）不可提交销售出库单", ErrERPInvalidInput, dn.DocStatus)
	}

	// Pre-collect all affected item IDs (including expanded product bundle child items)
	bundleByParent := make(map[int64]*model.ERPProductBundle)
	itemIDs := make([]int64, 0, len(dn.Items))
	for _, it := range dn.Items {
		itemIDs = append(itemIDs, it.ItemID)
		if b, err := s.repo.GetProductBundleByParentItemID(ctx, tx, it.ItemID); err == nil && b != nil {
			bundleByParent[it.ItemID] = b
			for _, child := range b.Items {
				itemIDs = append(itemIDs, child.ChildItemID)
			}
		}
	}
	if err := s.repo.AcquireItemAdvisoryLocksTx(ctx, tx, itemIDs); err != nil {
		return nil, err
	}

	var defaultMainWh *int64
	if wh, err := s.repo.GetWarehouseByCode(ctx, tx, "WH-MAIN"); err == nil && wh != nil {
		wid := wh.ID
		defaultMainWh = &wid
	}

	sign := -1.0
	note := "销售出库扣减"
	if dn.IsReturn {
		sign = 1.0
		note = "销售退货回仓"
	}

	totalCostCNY := 0.0
	for i := range dn.Items {
		it := &dn.Items[i]
		wh := wmsCoalesceInt64Ptr(it.WarehouseID, dn.SourceWarehouseID, defaultMainWh)
		if wh == nil {
			return nil, fmt.Errorf("%w: 第 %d 行缺少出库仓库", ErrERPInvalidInput, it.LineNo)
		}

		if bundle, isBundle := bundleByParent[it.ItemID]; isBundle && len(bundle.Items) > 0 {
			lineCost := 0.0
			for _, child := range bundle.Items {
				mv, err := s.PostStockMoveTx(ctx, tx, model.WMSStockMoveRequest{
					PostingAt:   dn.PostingAt,
					VoucherType: "delivery_note",
					VoucherID:   dn.ID,
					VoucherNo:   dn.DNNo,
					ItemID:      child.ChildItemID,
					WarehouseID: *wh,
					QtyDelta:    roundWMS4(sign * it.Qty * child.Qty),
					BatchNo:     it.BatchNo,
					ActorID:     userID,
					Notes:       fmt.Sprintf("%s（套件 %s 展开）", note, it.ItemCode),
				})
				if err != nil {
					return nil, err
				}
				lineCost = roundWMS4(lineCost + math.Abs(mv.StockValueDiff))
			}
			it.CostAmountCNY = lineCost
			if it.Qty > 0 {
				it.CostRateCNY = roundWMS4(lineCost / it.Qty)
			}
			totalCostCNY = roundWMS4(totalCostCNY + lineCost)
		} else {
			mv, err := s.PostStockMoveTx(ctx, tx, model.WMSStockMoveRequest{
				PostingAt:   dn.PostingAt,
				VoucherType: "delivery_note",
				VoucherID:   dn.ID,
				VoucherNo:   dn.DNNo,
				ItemID:      it.ItemID,
				WarehouseID: *wh,
				QtyDelta:    roundWMS4(sign * it.Qty),
				BatchNo:     it.BatchNo,
				SerialNos:   it.SerialNos,
				ActorID:     userID,
				Notes:       note,
			})
			if err != nil {
				return nil, err
			}
			it.CostRateCNY = mv.ValuationRate
			it.CostAmountCNY = roundWMS4(math.Abs(mv.StockValueDiff))
			totalCostCNY = roundWMS4(totalCostCNY + it.CostAmountCNY)

			// Stamp customer & warranty expiry on delivered serials
			if !dn.IsReturn && len(it.SerialNos) > 0 && dn.CustomerID != nil {
				itemMeta, _ := s.repo.GetItemByID(ctx, tx, it.ItemID)
				wDays := 0
				if itemMeta != nil {
					wDays = itemMeta.WarrantyDays
				}
				for _, sn := range it.SerialNos {
					_ = s.repo.UpsertSerialOnMoveTx(ctx, tx, sn, it.ItemID, *wh, nil, false, mv.ValuationRate, "delivery_note", dn.ID, userID, dn.CustomerID, wDays)
				}
			}
		}
	}

	if err := s.repo.UpdateDeliveryNoteSubmittedTx(ctx, tx, dn.ID, userID, totalCostCNY, dn.Items); err != nil {
		return nil, err
	}
	if s.platform != nil {
		if dn.TradeOrderID != nil && *dn.TradeOrderID > 0 {
			_ = s.platform.RecordLink(ctx, tx, model.ERPDocumentLinkInput{
				SourceDoctype: "trade_order",
				SourceID:      *dn.TradeOrderID,
				TargetDoctype: "delivery_note",
				TargetID:      dn.ID,
				TargetNo:      dn.DNNo,
				LinkType:      "generated_from",
				CreatedBy:     &userID,
			})
		}
		_ = s.platform.LogActivity(ctx, tx, model.ERPDocumentActivityInput{
			Doctype:         "delivery_note",
			DocID:           dn.ID,
			DocNo:           dn.DNNo,
			ActivityType:    "status_change",
			Content:         fmt.Sprintf("提交销售出库单 %s（数量 %.4f）", dn.DNNo, dn.TotalQty),
			ActorUserID:     userID,
			RealActorUserID: realUserID,
		})
	}
	out, err := s.repo.GetDeliveryNoteByID(ctx, tx, dn.ID)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	RedactDeliveryNoteForPermission(out, perm)
	return out, nil
}

func (s *ERPWMSService) CancelDeliveryNote(ctx context.Context, userID, realUserID, id int64) (*model.ERPDeliveryNote, error) {
	perm, err := s.authorize(userID, "delivery_note", "cancel")
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	dn, err := s.repo.GetDeliveryNoteByID(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if dn.DocStatus != model.WMSDocStatusSubmitted {
		return nil, fmt.Errorf("%w: 仅已提交状态的销售出库单可取消冲销", ErrERPInvalidInput)
	}
	if err := s.ReverseStockMoveTx(ctx, tx, "delivery_note", dn.ID, userID); err != nil {
		return nil, err
	}
	if err := s.repo.UpdateDeliveryNoteCancelledTx(ctx, tx, dn.ID, userID); err != nil {
		return nil, err
	}
	if s.platform != nil {
		_ = s.platform.LogActivity(ctx, tx, model.ERPDocumentActivityInput{
			Doctype:         "delivery_note",
			DocID:           dn.ID,
			DocNo:           dn.DNNo,
			ActivityType:    "status_change",
			Content:         fmt.Sprintf("取消销售出库单 %s 并回冲库存台账", dn.DNNo),
			ActorUserID:     userID,
			RealActorUserID: realUserID,
		})
	}
	out, err := s.repo.GetDeliveryNoteByID(ctx, tx, dn.ID)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	RedactDeliveryNoteForPermission(out, perm)
	return out, nil
}

// ============================================================================
// Pick Lists
// ============================================================================

func (s *ERPWMSService) ListPickLists(ctx context.Context, userID int64, docStatus, purpose string, tradeOrderID *int64, page, size int) ([]model.ERPPickList, int64, error) {
	if _, err := s.authorize(userID, "pick_list", "read"); err != nil {
		return nil, 0, err
	}
	return s.repo.ListPickLists(ctx, docStatus, purpose, tradeOrderID, page, size)
}

func (s *ERPWMSService) GetPickList(ctx context.Context, userID, id int64) (*model.ERPPickList, error) {
	if _, err := s.authorize(userID, "pick_list", "read"); err != nil {
		return nil, err
	}
	return s.repo.GetPickListByID(ctx, nil, id)
}

func wmsBuildPickListModel(in *model.ERPPickListInput) *model.ERPPickList {
	purpose := strings.ToLower(strings.TrimSpace(in.Purpose))
	if purpose == "" {
		purpose = "delivery"
	}
	pl := &model.ERPPickList{
		Purpose:       purpose,
		CustomerID:    in.CustomerID,
		TradeOrderID:  in.TradeOrderID,
		SourceDocType: strings.TrimSpace(in.SourceDocType),
		SourceDocID:   in.SourceDocID,
		DocStatus:     model.WMSDocStatusDraft,
		AssignedTo:    in.AssignedTo,
		Remarks:       strings.TrimSpace(in.Remarks),
		Items:         make([]model.ERPPickListItem, 0, len(in.Items)),
	}
	for i, it := range in.Items {
		uom := strings.ToUpper(strings.TrimSpace(it.UOM))
		if uom == "" {
			uom = "PCS"
		}
		pl.Items = append(pl.Items, model.ERPPickListItem{
			LineNo:           i + 1,
			ItemID:           it.ItemID,
			WarehouseID:      it.WarehouseID,
			UOM:              uom,
			RequiredQty:      roundWMS4(it.RequiredQty),
			PickedQty:        roundWMS4(it.PickedQty),
			BatchNo:          strings.TrimSpace(it.BatchNo),
			SerialNos:        it.SerialNos,
			TradeOrderItemID: it.TradeOrderItemID,
			Remarks:          strings.TrimSpace(it.Remarks),
		})
	}
	return pl
}

func (s *ERPWMSService) CreatePickList(ctx context.Context, userID int64, in *model.ERPPickListInput) (*model.ERPPickList, error) {
	if _, err := s.authorize(userID, "pick_list", "create"); err != nil {
		return nil, err
	}
	pl := wmsBuildPickListModel(in)
	pl.CreatedBy = &userID
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	docNo, err := s.nextDocNo(ctx, tx, "pick_list", "PKL")
	if err != nil {
		return nil, err
	}
	pl.PickNo = docNo
	out, err := s.repo.CreatePickListTx(ctx, tx, pl)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return out, nil
}

func (s *ERPWMSService) UpdatePickList(ctx context.Context, userID, id int64, in *model.ERPPickListInput) (*model.ERPPickList, error) {
	if _, err := s.authorize(userID, "pick_list", "write"); err != nil {
		return nil, err
	}
	pl := wmsBuildPickListModel(in)
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	out, err := s.repo.UpdatePickListTx(ctx, tx, id, pl)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return out, nil
}

func (s *ERPWMSService) CompletePickList(ctx context.Context, userID, id int64) (*model.ERPPickList, error) {
	if _, err := s.authorize(userID, "pick_list", "submit"); err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	if err := s.repo.CompletePickListTx(ctx, tx, id); err != nil {
		return nil, err
	}
	out, err := s.repo.GetPickListByID(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return out, nil
}

func (s *ERPWMSService) ConvertPickListToDeliveryNote(ctx context.Context, userID, realUserID, pickListID int64) (*model.ERPDeliveryNote, error) {
	pl, err := s.repo.GetPickListByID(ctx, nil, pickListID)
	if err != nil {
		return nil, err
	}
	if len(pl.Items) == 0 {
		return nil, fmt.Errorf("%w: 拣货单无明细可生成出库单", ErrERPInvalidInput)
	}
	items := make([]model.ERPDeliveryNoteItemInput, 0, len(pl.Items))
	for _, it := range pl.Items {
		qty := it.PickedQty
		if qty <= 0 {
			qty = it.RequiredQty
		}
		whID := it.WarehouseID
		items = append(items, model.ERPDeliveryNoteItemInput{
			ItemID:           it.ItemID,
			WarehouseID:      &whID,
			UOM:              it.UOM,
			Qty:              qty,
			BatchNo:          it.BatchNo,
			SerialNos:        it.SerialNos,
			TradeOrderItemID: it.TradeOrderItemID,
			Remarks:          it.Remarks,
		})
	}
	return s.CreateDeliveryNote(ctx, userID, realUserID, &model.ERPDeliveryNoteInput{
		CustomerID:   pl.CustomerID,
		CustomerName: pl.CustomerName,
		TradeOrderID: pl.TradeOrderID,
		Remarks:      fmt.Sprintf("由拣货单 %s 转换生成", pl.PickNo),
		Items:        items,
	})
}

// ============================================================================
// Landed Cost Vouchers (Freight / Customs Allocation into Item Valuation)
// ============================================================================

func (s *ERPWMSService) ListLandedCostVouchers(ctx context.Context, userID int64, docStatus string, page, size int) ([]model.ERPLandedCostVoucher, int64, error) {
	perm, err := s.authorize(userID, "landed_cost", "read")
	if err != nil {
		return nil, 0, err
	}
	rows, total, err := s.repo.ListLandedCostVouchers(ctx, docStatus, page, size)
	if err != nil {
		return nil, 0, err
	}
	for i := range rows {
		RedactLCVForPermission(&rows[i], perm)
	}
	return rows, total, nil
}

func (s *ERPWMSService) GetLandedCostVoucher(ctx context.Context, userID, id int64) (*model.ERPLandedCostVoucher, error) {
	perm, err := s.authorize(userID, "landed_cost", "read")
	if err != nil {
		return nil, err
	}
	v, err := s.repo.GetLandedCostVoucherByID(ctx, nil, id)
	if err != nil {
		return nil, err
	}
	RedactLCVForPermission(v, perm)
	return v, nil
}

func (s *ERPWMSService) buildLandedCostVoucherTx(ctx context.Context, tx *sql.Tx, in *model.ERPLandedCostVoucherInput) (*model.ERPLandedCostVoucher, error) {
	postingAt := time.Now()
	if in.PostingAt != nil && !in.PostingAt.IsZero() {
		postingAt = *in.PostingAt
	}
	dist := strings.ToLower(strings.TrimSpace(in.DistributeChargesBasedOn))
	if dist == "" {
		dist = "amount"
	}
	v := &model.ERPLandedCostVoucher{
		DocStatus:                model.WMSDocStatusDraft,
		PostingAt:                postingAt,
		DistributeChargesBasedOn: dist,
		Remarks:                  strings.TrimSpace(in.Remarks),
		Items:                    make([]model.ERPLandedCostItem, 0, len(in.Items)),
		Charges:                  make([]model.ERPLandedCostCharge, 0, len(in.Charges)),
	}
	for _, ch := range in.Charges {
		curr := strings.ToUpper(strings.TrimSpace(ch.Currency))
		if curr == "" {
			curr = "CNY"
		}
		fx := ch.ExchangeRateCNY
		if fx <= 0 {
			fx = 1
		}
		amtCNY := roundWMS4(ch.Amount * fx)
		v.TotalChargesCNY = roundWMS4(v.TotalChargesCNY + amtCNY)
		v.Charges = append(v.Charges, model.ERPLandedCostCharge{
			ChargeType:      strings.ToLower(strings.TrimSpace(ch.ChargeType)),
			Description:     strings.TrimSpace(ch.Description),
			Currency:        curr,
			ExchangeRateCNY: fx,
			Amount:          roundWMS4(ch.Amount),
			AmountCNY:       amtCNY,
		})
	}
	for _, it := range in.Items {
		prID, itemID, whID, qty, baseAmt, err := s.repo.GetPurchaseReceiptItemSnapshotTx(ctx, tx, it.PurchaseReceiptItemID)
		if err != nil {
			return nil, fmt.Errorf("%w: 仅可对已提交的采购入库明细分摊到岸成本（明细 #%d 无效）", ErrERPInvalidInput, it.PurchaseReceiptItemID)
		}
		if whID <= 0 && it.WarehouseID > 0 {
			whID = it.WarehouseID
		}
		if whID <= 0 {
			if wh, err := s.repo.GetWarehouseByCode(ctx, tx, "WH-MAIN"); err == nil && wh != nil {
				whID = wh.ID
			}
		}
		v.Items = append(v.Items, model.ERPLandedCostItem{
			PurchaseReceiptID:     prID,
			PurchaseReceiptItemID: it.PurchaseReceiptItemID,
			ItemID:                itemID,
			WarehouseID:           whID,
			Qty:                   qty,
			BaseAmountCNY:         baseAmt,
			ApplicableChargesCNY:  roundWMS4(it.ApplicableChargesCNY),
		})
	}
	allocated, err := AllocateLandedCostCharges(v.DistributeChargesBasedOn, v.TotalChargesCNY, v.Items)
	if err != nil {
		return nil, err
	}
	v.Items = allocated
	return v, nil
}

func (s *ERPWMSService) CreateLandedCostVoucher(ctx context.Context, userID int64, in *model.ERPLandedCostVoucherInput) (*model.ERPLandedCostVoucher, error) {
	perm, err := s.authorize(userID, "landed_cost", "create")
	if err != nil {
		return nil, err
	}
	if !perm.CanViewCost {
		return nil, fmt.Errorf("%w: 无成本权限不能创建到岸成本分摊单", ErrERPPermissionDenied)
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	v, err := s.buildLandedCostVoucherTx(ctx, tx, in)
	if err != nil {
		return nil, err
	}
	docNo, err := s.nextDocNo(ctx, tx, "landed_cost", "LCV")
	if err != nil {
		return nil, err
	}
	v.LCVNo = docNo
	v.CreatedBy = &userID
	created, err := s.repo.CreateLandedCostVoucherTx(ctx, tx, v)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return created, nil
}

func (s *ERPWMSService) UpdateLandedCostVoucher(ctx context.Context, userID, id int64, in *model.ERPLandedCostVoucherInput) (*model.ERPLandedCostVoucher, error) {
	perm, err := s.authorize(userID, "landed_cost", "write")
	if err != nil {
		return nil, err
	}
	if !perm.CanViewCost {
		return nil, fmt.Errorf("%w: 无成本权限不能编辑到岸成本分摊单", ErrERPPermissionDenied)
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	v, err := s.buildLandedCostVoucherTx(ctx, tx, in)
	if err != nil {
		return nil, err
	}
	updated, err := s.repo.UpdateLandedCostVoucherTx(ctx, tx, id, v)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return updated, nil
}

func (s *ERPWMSService) SubmitLandedCostVoucher(ctx context.Context, userID, realUserID, id int64) (*model.ERPLandedCostVoucher, error) {
	perm, err := s.authorize(userID, "landed_cost", "submit")
	if err != nil {
		return nil, err
	}
	if !perm.CanViewCost {
		return nil, fmt.Errorf("%w: 无成本权限不能提交到岸成本分摊单", ErrERPPermissionDenied)
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	v, err := s.repo.GetLandedCostVoucherByID(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if v.DocStatus != model.WMSDocStatusDraft {
		return nil, fmt.Errorf("%w: 仅草稿状态的到岸成本单可提交分摊", ErrERPInvalidInput)
	}

	allocated, err := AllocateLandedCostCharges(v.DistributeChargesBasedOn, v.TotalChargesCNY, v.Items)
	if err != nil {
		return nil, err
	}
	v.Items = allocated

	itemIDs := make([]int64, 0, len(v.Items))
	for _, it := range v.Items {
		itemIDs = append(itemIDs, it.ItemID)
	}
	if err := s.repo.AcquireItemAdvisoryLocksTx(ctx, tx, itemIDs); err != nil {
		return nil, err
	}

	seenPR := map[int64]bool{}
	for i := range v.Items {
		it := &v.Items[i]
		if err := s.repo.ApplyPurchaseReceiptLandedCostTx(ctx, tx, it.PurchaseReceiptID, it.PurchaseReceiptItemID, it.ApplicableChargesCNY); err != nil {
			return nil, err
		}
		bin, err := s.repo.GetBinForUpdateTx(ctx, tx, it.ItemID, it.WarehouseID)
		if err != nil {
			return nil, err
		}
		newStockValue := roundWMS4(bin.StockValue + it.ApplicableChargesCNY)
		newValRate := bin.ValuationRate
		if bin.ActualQty > 1e-6 {
			newValRate = roundWMS4(newStockValue / bin.ActualQty)
			// Proportionally uplift remaining FIFO lots so FIFO stays consistent
			if len(bin.FIFOQueue) > 0 {
				var qQty float64
				for _, q := range bin.FIFOQueue {
					qQty += q.Qty
				}
				if qQty > 1e-6 {
					perUnitAdd := it.ApplicableChargesCNY / qQty
					for qi := range bin.FIFOQueue {
						bin.FIFOQueue[qi].Rate = roundWMS4(bin.FIFOQueue[qi].Rate + perUnitAdd)
					}
				}
			}
		} else if it.Qty > 0 {
			newValRate = roundWMS4((it.BaseAmountCNY + it.ApplicableChargesCNY) / it.Qty)
		}
		it.NewValuationRate = newValRate
		bin.StockValue = newStockValue
		bin.ValuationRate = newValRate
		if err := s.repo.UpsertBinTx(ctx, tx, bin); err != nil {
			return nil, err
		}
		if newValRate > 0 {
			_ = s.repo.UpdateItemValuationRateTx(ctx, tx, it.ItemID, newValRate)
		}
		// Append immutable valuation adjustment row (qty_delta = 0, stock_value_diff = +charges)
		if err := s.repo.InsertStockLedgerTx(ctx, tx, &model.ERPStockLedgerEntry{
			PostingAt:      v.PostingAt,
			VoucherType:    "landed_cost",
			VoucherID:      v.ID,
			VoucherNo:      v.LCVNo,
			VoucherItemID:  &it.ID,
			ItemID:         it.ItemID,
			WarehouseID:    it.WarehouseID,
			QtyDelta:       0,
			QtyAfter:       bin.ActualQty,
			ValuationRate:  newValRate,
			StockValue:     newStockValue,
			StockValueDiff: it.ApplicableChargesCNY,
			FIFOQueue:      bin.FIFOQueue,
			Notes:          fmt.Sprintf("到岸成本资本化分摊（来源入库单 %s）", it.PurchaseReceiptNo),
			CreatedBy:      &userID,
		}); err != nil {
			return nil, err
		}

		if s.platform != nil && !seenPR[it.PurchaseReceiptID] {
			seenPR[it.PurchaseReceiptID] = true
			_ = s.platform.RecordLink(ctx, tx, model.ERPDocumentLinkInput{
				SourceDoctype: "purchase_receipt",
				SourceID:      it.PurchaseReceiptID,
				SourceNo:      it.PurchaseReceiptNo,
				TargetDoctype: "landed_cost",
				TargetID:      v.ID,
				TargetNo:      v.LCVNo,
				LinkType:      "landed_cost_allocation",
				CreatedBy:     &userID,
			})
		}
	}

	if err := s.repo.UpdateLandedCostVoucherSubmittedTx(ctx, tx, v.ID, userID, v.Items); err != nil {
		return nil, err
	}
	if s.platform != nil {
		_ = s.platform.LogActivity(ctx, tx, model.ERPDocumentActivityInput{
			Doctype:         "landed_cost",
			DocID:           v.ID,
			DocNo:           v.LCVNo,
			ActivityType:    "status_change",
			Content:         fmt.Sprintf("提交到岸成本分摊单 %s（合计资本化 ¥%.2f）", v.LCVNo, v.TotalChargesCNY),
			ActorUserID:     userID,
			RealActorUserID: realUserID,
		})
	}
	out, err := s.repo.GetLandedCostVoucherByID(ctx, tx, v.ID)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return out, nil
}

// ============================================================================
// Wave 3 Platform Providers (Awesomebar SearchProvider & WorkspaceKPIProvider)
// ============================================================================

func (s *ERPWMSService) SearchProvider(ctx context.Context, userID int64, query string, limit int) ([]model.ERPSearchGroup, error) {
	if strings.TrimSpace(query) == "" {
		return nil, nil
	}
	if _, err := s.authorize(userID, "*", "read"); err != nil {
		return nil, nil
	}
	if limit <= 0 || limit > 20 {
		limit = 8
	}
	groups := make([]model.ERPSearchGroup, 0, 2)
	if items, err := s.repo.SearchItems(ctx, query, limit); err == nil && len(items) > 0 {
		groups = append(groups, model.ERPSearchGroup{
			Category:  "wms_items",
			Label:     "物料主档 (SKU)",
			ModuleKey: model.ERPModuleWMS,
			Items:     items,
		})
	}
	if docs, err := s.repo.SearchVouchers(ctx, query, limit); err == nil && len(docs) > 0 {
		groups = append(groups, model.ERPSearchGroup{
			Category:  "wms_vouchers",
			Label:     "仓储单据",
			ModuleKey: model.ERPModuleWMS,
			Items:     docs,
		})
	}
	return groups, nil
}

func (s *ERPWMSService) WorkspaceKPIProvider(ctx context.Context, userID int64) ([]model.ERPWorkspaceNumberCard, []model.ERPWorkspaceQuickItem, error) {
	perm, err := s.authorize(userID, "*", "read")
	if err != nil {
		return nil, nil, nil
	}
	sum, err := s.repo.GetSummary(ctx)
	if err != nil {
		return nil, nil, err
	}
	cards := make([]model.ERPWorkspaceNumberCard, 0, 4)
	cards = append(cards, model.ERPWorkspaceNumberCard{
		ID:             "wms_total_qty",
		Label:          "当前在库总件数",
		ModuleKey:      model.ERPModuleWMS,
		Value:          sum.TotalStockQty,
		FormattedValue: fmt.Sprintf("%.0f", sum.TotalStockQty),
		Unit:           fmt.Sprintf("%d SKU", sum.ActiveItems),
		Tone:           "info",
		Href:           "/erp/stock?tab=bins",
		Icon:           "Boxes",
	})
	if perm.CanViewCost {
		cards = append(cards, model.ERPWorkspaceNumberCard{
			ID:             "wms_stock_value",
			Label:          "实时库存估值 (CNY)",
			ModuleKey:      model.ERPModuleWMS,
			Value:          sum.TotalStockValue,
			FormattedValue: fmt.Sprintf("¥%.2f", sum.TotalStockValue),
			Tone:           "default",
			Href:           "/erp/stock?tab=bins",
			Icon:           "Warehouse",
		})
	}
	lowTone := "success"
	if sum.LowStockCount > 0 {
		lowTone = "warning"
	}
	cards = append(cards, model.ERPWorkspaceNumberCard{
		ID:             "wms_low_stock",
		Label:          "低库存预警 SKU",
		ModuleKey:      model.ERPModuleWMS,
		Value:          float64(sum.LowStockCount),
		FormattedValue: fmt.Sprintf("%d", sum.LowStockCount),
		Tone:           lowTone,
		Href:           "/erp/stock?tab=bins&lowStock=1",
		Icon:           "AlertTriangle",
	})

	quickItems := make([]model.ERPWorkspaceQuickItem, 0, 5)
	if alerts, err := s.repo.ListReorderAlerts(ctx, nil); err == nil {
		sort.Slice(alerts, func(i, j int) bool {
			return alerts[i].ProjectedQty < alerts[j].ProjectedQty
		})
		for i, a := range alerts {
			if i >= 5 {
				break
			}
			tone := "warning"
			badge := "库存偏低"
			if a.Severity == "critical" {
				tone = "danger"
				badge = "紧急缺货"
			}
			quickItems = append(quickItems, model.ERPWorkspaceQuickItem{
				ID:        fmt.Sprintf("wms_alert_%d_%d", a.ItemID, a.WarehouseID),
				ListKey:   "alerts",
				Title:     fmt.Sprintf("%s · %s", a.ItemCode, a.ItemName),
				Subtitle:  fmt.Sprintf("%s · 预计可用 %.0f / 补货点 %.0f", a.WarehouseName, a.ProjectedQty, a.ReorderLevel),
				Badge:     badge,
				BadgeTone: tone,
				ModuleKey: model.ERPModuleWMS,
				Href:      fmt.Sprintf("/erp/stock?tab=items&itemId=%d", a.ItemID),
			})
		}
	}
	return cards, quickItems, nil
}

// ============================================================================
// Small Helpers
// ============================================================================

func wmsCoalesceInt64Ptr(ptrs ...*int64) *int64 {
	for _, p := range ptrs {
		if p != nil && *p > 0 {
			return p
		}
	}
	return nil
}
