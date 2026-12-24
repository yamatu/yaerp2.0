package service

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"

	"yaerp/internal/model"
	"yaerp/internal/repo"
)

// ErrERPBOMCycle is returned whenever a BOM references itself directly or transitively.
var ErrERPBOMCycle = fmt.Errorf("%w: 检测到循环 BOM 引用，禁止物料清单嵌套成环", ErrERPInvalidInput)

// ERPMfgQCService implements Manufacturing (MES), Subcontracting, and Quality Control (QMS).
type ERPMfgQCService struct {
	repo     *repo.ERPMfgQCRepo
	platform ERPPlatformHooks
	wms      WMSStockPoster
	finance  FinanceGLPoster
}

func NewERPMfgQCService(r *repo.ERPMfgQCRepo, platform ERPPlatformHooks, wms WMSStockPoster) *ERPMfgQCService {
	return &ERPMfgQCService{
		repo:     r,
		platform: platform,
		wms:      wms,
	}
}

func (s *ERPMfgQCService) SetWMSPoster(wms WMSStockPoster) {
	s.wms = wms
}

func (s *ERPMfgQCService) SetFinancePoster(fin FinanceGLPoster) {
	s.finance = fin
}

func mfgRound4(v float64) float64 {
	return math.Round(v*10000) / 10000
}

func mfgRound2(v float64) float64 {
	return math.Round(v*100) / 100
}

func (s *ERPMfgQCService) authorize(userID int64, moduleKey, doctype, action string) (*model.ERPEffectivePermission, error) {
	if s.platform == nil {
		return &model.ERPEffectivePermission{
			ModuleKey:    moduleKey,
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
	return s.platform.Authorize(userID, moduleKey, doctype, action)
}

func (s *ERPMfgQCService) nextDocNo(ctx context.Context, tx *sql.Tx, doctype, fallbackPrefix string) (string, error) {
	if s.platform != nil {
		no, err := s.platform.NextDocNo(ctx, tx, doctype)
		if err == nil && strings.TrimSpace(no) != "" {
			return no, nil
		}
	}
	return fmt.Sprintf("%s-%s-%04d", fallbackPrefix, time.Now().Format("20060102150405"), time.Now().UnixNano()%10000), nil
}

func (s *ERPMfgQCService) recordLink(ctx context.Context, tx *sql.Tx, srcType string, srcID int64, srcNo, tgtType string, tgtID int64, tgtNo string, actorID int64) {
	if s.platform == nil || srcID <= 0 || tgtID <= 0 {
		return
	}
	_ = s.platform.RecordLink(ctx, tx, model.ERPDocumentLinkInput{
		SourceDoctype: srcType,
		SourceID:      srcID,
		SourceNo:      srcNo,
		TargetDoctype: tgtType,
		TargetID:      tgtID,
		TargetNo:      tgtNo,
		LinkType:      "generated_from",
		CreatedBy:     &actorID,
	})
}

func (s *ERPMfgQCService) logActivity(ctx context.Context, tx *sql.Tx, doctype string, docID int64, docNo, actType, content string, actorID, realActorID int64) {
	if s.platform == nil || docID <= 0 {
		return
	}
	if realActorID <= 0 {
		realActorID = actorID
	}
	_ = s.platform.LogActivity(ctx, tx, model.ERPDocumentActivityInput{
		Doctype:         doctype,
		DocID:           docID,
		DocNo:           docNo,
		ActivityType:    actType,
		Content:         content,
		ActorUserID:     actorID,
		RealActorUserID: realActorID,
	})
}

// ============================================================================
// Cost Redaction Helpers (Strict RBAC can_view_cost enforcement)
// ============================================================================

func redactWorkstationCost(ws *model.ERPWorkstation, canViewCost bool) {
	if canViewCost || ws == nil {
		return
	}
	ws.ElectricityRate = 0
	ws.LaborRate = 0
	ws.OverheadRate = 0
	ws.HourlyRate = 0
	ws.CostHidden = true
}

func redactOperationCost(op *model.ERPOperation, canViewCost bool) {
	if canViewCost || op == nil {
		return
	}
	op.DefaultHourlyRate = 0
	op.CostHidden = true
}

func redactRoutingCost(rt *model.ERPRouting, canViewCost bool) {
	if canViewCost || rt == nil {
		return
	}
	for i := range rt.Steps {
		rt.Steps[i].HourlyRate = 0
	}
	rt.CostHidden = true
}

func redactBOMCost(b *model.ERPBOM, canViewCost bool) {
	if canViewCost || b == nil {
		return
	}
	b.ScrapRecoveryValue = 0
	b.RawMaterialCost = 0
	b.OperatingCost = 0
	b.TotalCost = 0
	b.UnitCost = 0
	for i := range b.Items {
		b.Items[i].UnitCost = 0
		b.Items[i].LineCost = 0
	}
	for i := range b.Operations {
		b.Operations[i].HourlyRate = 0
		b.Operations[i].OperatingCost = 0
	}
	b.CostHidden = true
}

func redactBOMExplosionCost(res *model.ERPBOMExplosionResult, canViewCost bool) {
	if canViewCost || res == nil {
		return
	}
	res.TotalMaterialCost = 0
	res.CostHidden = true
	var redactNodes func(nodes []model.ERPBOMExplosionNode)
	redactNodes = func(nodes []model.ERPBOMExplosionNode) {
		for i := range nodes {
			nodes[i].UnitCost = 0
			nodes[i].ExtendedCost = 0
			if len(nodes[i].Children) > 0 {
				redactNodes(nodes[i].Children)
			}
		}
	}
	redactNodes(res.Tree)
	for i := range res.LeafRequirements {
		res.LeafRequirements[i].UnitCost = 0
		res.LeafRequirements[i].ExtendedCost = 0
	}
}

func redactProductionPlanCost(p *model.ERPProductionPlan, canViewCost bool) {
	if canViewCost || p == nil {
		return
	}
	for i := range p.MRPSnapshot {
		p.MRPSnapshot[i].EstimatedCost = 0
	}
	p.CostHidden = true
}

func redactWorkOrderCost(wo *model.ERPWorkOrder, canViewCost bool) {
	if canViewCost || wo == nil {
		return
	}
	wo.PlannedCost = 0
	wo.ActualMaterialCost = 0
	wo.ActualOperatingCost = 0
	wo.TotalActualCost = 0
	for i := range wo.Items {
		wo.Items[i].UnitCost = 0
		wo.Items[i].ActualCost = 0
	}
	for i := range wo.Operations {
		wo.Operations[i].HourlyRate = 0
		wo.Operations[i].PlannedOperatingCost = 0
		wo.Operations[i].ActualOperatingCost = 0
	}
	wo.CostHidden = true
}

func redactJobCardCost(jc *model.ERPJobCard, canViewCost bool) {
	if canViewCost || jc == nil {
		return
	}
	jc.HourlyRate = 0
	jc.ActualCost = 0
	jc.CostHidden = true
}

func redactSubcontractOrderCost(o *model.ERPSubcontractOrder, canViewCost bool) {
	if canViewCost || o == nil {
		return
	}
	o.TotalServiceCost = 0
	o.TotalRMCost = 0
	o.AdditionalCost = 0
	o.TotalCost = 0
	for i := range o.Items {
		o.Items[i].ServiceUnitCost = 0
		o.Items[i].RMUnitCost = 0
		o.Items[i].AdditionalUnitCost = 0
		o.Items[i].TotalUnitCost = 0
	}
	for i := range o.SuppliedItems {
		o.SuppliedItems[i].UnitCost = 0
	}
	o.CostHidden = true
}

func redactSubcontractReceiptCost(rc *model.ERPSubcontractReceipt, canViewCost bool) {
	if canViewCost || rc == nil {
		return
	}
	rc.AdditionalCost = 0
	rc.TotalRMCost = 0
	rc.TotalServiceCost = 0
	rc.TotalFGValue = 0
	for i := range rc.Items {
		rc.Items[i].RMUnitCost = 0
		rc.Items[i].ServiceUnitCost = 0
		rc.Items[i].AdditionalUnitCost = 0
		rc.Items[i].TotalUnitCost = 0
	}
	rc.CostHidden = true
}

// ============================================================================
// Pure Core Algorithms (BOM Explosion / Cycle Guard / Cost Rollup / QC Eval / FPY)
// ============================================================================

// ExplodeBOMGraph recursively expands a multi-level BOM in memory with strict
// cycle detection (rejects both self-loops and multi-hop circular references).
func ExplodeBOMGraph(rootBOMID int64, targetQty float64, bomByID map[int64]*model.ERPBOM) (*model.ERPBOMExplosionResult, error) {
	root, ok := bomByID[rootBOMID]
	if !ok || root == nil {
		return nil, fmt.Errorf("%w: BOM #%d 不存在", ErrERPNotFound, rootBOMID)
	}
	if targetQty <= 0 {
		targetQty = root.OutputQty
		if targetQty <= 0 {
			targetQty = 1
		}
	}

	leafAgg := make(map[string]*model.ERPBOMLeafRequirement)
	leafOrder := make([]string, 0)
	maxDepth := 0

	var walk func(bom *model.ERPBOM, requiredOutput float64, level int, visiting map[int64]bool) ([]model.ERPBOMExplosionNode, error)
	walk = func(bom *model.ERPBOM, requiredOutput float64, level int, visiting map[int64]bool) ([]model.ERPBOMExplosionNode, error) {
		if level > 20 {
			return nil, fmt.Errorf("%w: BOM 嵌套层级超过 20 层上限", ErrERPInvalidInput)
		}
		if level > maxDepth && len(bom.Items) > 0 {
			maxDepth = level
		}
		outQty := bom.OutputQty
		if outQty <= 0 {
			outQty = 1
		}
		scale := requiredOutput / outQty
		nodes := make([]model.ERPBOMExplosionNode, 0, len(bom.Items))

		for _, it := range bom.Items {
			effQty := mfgRound4(it.Qty * (1.0 + it.ScrapPct/100.0) * scale)
			node := model.ERPBOMExplosionNode{
				Level:             level,
				ParentBOMID:       bom.ID,
				BOMItemID:         it.ID,
				ItemID:            it.ItemID,
				ItemSKU:           it.ItemSKU,
				ItemName:          it.ItemName,
				SubBOMID:          it.SubBOMID,
				IsSubAssembly:     it.SubBOMID != nil && *it.SubBOMID > 0,
				RawQty:            it.Qty,
				ScrapPct:          it.ScrapPct,
				EffectiveQty:      effQty,
				UOM:               it.UOM,
				UnitCost:          it.UnitCost,
				ExtendedCost:      mfgRound4(effQty * it.UnitCost),
				SourceWarehouseID: it.SourceWarehouseID,
			}

			if it.SubBOMID != nil && *it.SubBOMID > 0 {
				subID := *it.SubBOMID
				if visiting[subID] {
					return nil, fmt.Errorf("%w (BOM #%d -> BOM #%d)", ErrERPBOMCycle, bom.ID, subID)
				}
				subBOM, exists := bomByID[subID]
				if !exists || subBOM == nil {
					return nil, fmt.Errorf("%w: 引用的子 BOM #%d 不存在", ErrERPInvalidInput, subID)
				}
				nextVisiting := make(map[int64]bool, len(visiting)+1)
				for k, v := range visiting {
					nextVisiting[k] = v
				}
				nextVisiting[subID] = true
				children, err := walk(subBOM, effQty, level+1, nextVisiting)
				if err != nil {
					return nil, err
				}
				node.Children = children
				// Sum children's extended material cost for sub-assembly display if node cost is unset
				if node.UnitCost == 0 && effQty > 0 {
					var subCost float64
					for _, ch := range children {
						subCost += ch.ExtendedCost
					}
					node.ExtendedCost = mfgRound4(subCost)
					node.UnitCost = mfgRound4(subCost / effQty)
				}
			} else {
				aggKey := fmt.Sprintf("%d|%s|%s", it.ItemID, strings.ToUpper(strings.TrimSpace(it.ItemSKU)), it.UOM)
				if existing, found := leafAgg[aggKey]; found {
					existing.RequiredQty = mfgRound4(existing.RequiredQty + effQty)
					existing.ExtendedCost = mfgRound4(existing.ExtendedCost + node.ExtendedCost)
					if existing.RequiredQty > 0 && existing.UnitCost == 0 && it.UnitCost > 0 {
						existing.UnitCost = it.UnitCost
					}
				} else {
					leafOrder = append(leafOrder, aggKey)
					leafAgg[aggKey] = &model.ERPBOMLeafRequirement{
						ItemID:            it.ItemID,
						ItemSKU:           it.ItemSKU,
						ItemName:          it.ItemName,
						UOM:               it.UOM,
						RequiredQty:       effQty,
						UnitCost:          it.UnitCost,
						ExtendedCost:      node.ExtendedCost,
						SourceWarehouseID: it.SourceWarehouseID,
					}
				}
			}
			nodes = append(nodes, node)
		}
		return nodes, nil
	}

	visiting := map[int64]bool{rootBOMID: true}
	tree, err := walk(root, targetQty, 1, visiting)
	if err != nil {
		return nil, err
	}

	leaves := make([]model.ERPBOMLeafRequirement, 0, len(leafOrder))
	var totalMatCost float64
	for _, key := range leafOrder {
		lr := *leafAgg[key]
		totalMatCost += lr.ExtendedCost
		leaves = append(leaves, lr)
	}

	return &model.ERPBOMExplosionResult{
		BOMID:             root.ID,
		BOMNo:             root.BOMNo,
		ItemID:            root.ItemID,
		ItemSKU:           root.ItemSKU,
		ItemName:          root.ItemName,
		TargetQty:         targetQty,
		MaxDepth:          maxDepth,
		Tree:              tree,
		LeafRequirements:  leaves,
		TotalMaterialCost: mfgRound4(totalMatCost),
	}, nil
}

// BuildBOMExplosionFromCTERows transforms PostgreSQL Recursive CTE rows into a
// structured tree + aggregated leaf raw material list, rejecting any detected cycle.
func BuildBOMExplosionFromCTERows(root *model.ERPBOM, targetQty float64, rows []repo.BOMExplosionRow, hasCycle bool) (*model.ERPBOMExplosionResult, error) {
	if hasCycle {
		return nil, ErrERPBOMCycle
	}
	if targetQty <= 0 {
		targetQty = root.OutputQty
		if targetQty <= 0 {
			targetQty = 1
		}
	}

	byParent := make(map[int64][]model.ERPBOMExplosionNode)
	leafAgg := make(map[string]*model.ERPBOMLeafRequirement)
	leafOrder := make([]string, 0)
	maxDepth := 0

	for _, r := range rows {
		if r.IsCycle {
			return nil, ErrERPBOMCycle
		}
		if r.Level > maxDepth {
			maxDepth = r.Level
		}
		effQty := mfgRound4(r.EffectiveQty * targetQty)
		extCost := mfgRound4(effQty * r.UnitCost)
		node := model.ERPBOMExplosionNode{
			Level:             r.Level,
			ParentBOMID:       r.ParentBOMID,
			BOMItemID:         r.BOMItemID,
			ItemID:            r.ItemID,
			ItemSKU:           r.ItemSKU,
			ItemName:          r.ItemName,
			SubBOMID:          r.SubBOMID,
			IsSubAssembly:     r.SubBOMID != nil && *r.SubBOMID > 0,
			RawQty:            r.RawQty,
			ScrapPct:          r.ScrapPct,
			EffectiveQty:      effQty,
			UOM:               r.UOM,
			UnitCost:          r.UnitCost,
			ExtendedCost:      extCost,
			SourceWarehouseID: r.SourceWarehouseID,
		}
		byParent[r.ParentBOMID] = append(byParent[r.ParentBOMID], node)

		if !node.IsSubAssembly {
			aggKey := fmt.Sprintf("%d|%s|%s", r.ItemID, strings.ToUpper(strings.TrimSpace(r.ItemSKU)), r.UOM)
			if existing, ok := leafAgg[aggKey]; ok {
				existing.RequiredQty = mfgRound4(existing.RequiredQty + effQty)
				existing.ExtendedCost = mfgRound4(existing.ExtendedCost + extCost)
			} else {
				leafOrder = append(leafOrder, aggKey)
				leafAgg[aggKey] = &model.ERPBOMLeafRequirement{
					ItemID:            r.ItemID,
					ItemSKU:           r.ItemSKU,
					ItemName:          r.ItemName,
					UOM:               r.UOM,
					RequiredQty:       effQty,
					UnitCost:          r.UnitCost,
					ExtendedCost:      extCost,
					SourceWarehouseID: r.SourceWarehouseID,
				}
			}
		}
	}

	var attach func(parentBOMID int64, seen map[int64]bool) []model.ERPBOMExplosionNode
	attach = func(parentBOMID int64, seen map[int64]bool) []model.ERPBOMExplosionNode {
		children := byParent[parentBOMID]
		out := make([]model.ERPBOMExplosionNode, 0, len(children))
		for _, ch := range children {
			if ch.SubBOMID != nil && *ch.SubBOMID > 0 && !seen[*ch.SubBOMID] {
				nextSeen := make(map[int64]bool, len(seen)+1)
				for k, v := range seen {
					nextSeen[k] = v
				}
				nextSeen[*ch.SubBOMID] = true
				ch.Children = attach(*ch.SubBOMID, nextSeen)
			}
			out = append(out, ch)
		}
		return out
	}

	tree := attach(root.ID, map[int64]bool{root.ID: true})
	leaves := make([]model.ERPBOMLeafRequirement, 0, len(leafOrder))
	var totalMatCost float64
	for _, key := range leafOrder {
		lr := *leafAgg[key]
		totalMatCost += lr.ExtendedCost
		leaves = append(leaves, lr)
	}

	return &model.ERPBOMExplosionResult{
		BOMID:             root.ID,
		BOMNo:             root.BOMNo,
		ItemID:            root.ItemID,
		ItemSKU:           root.ItemSKU,
		ItemName:          root.ItemName,
		TargetQty:         targetQty,
		MaxDepth:          maxDepth,
		Tree:              tree,
		LeafRequirements:  leaves,
		TotalMaterialCost: mfgRound4(totalMatCost),
	}, nil
}

// ComputeBOMCostRollup calculates raw material cost, operation hourly cost,
// net total cost (minus scrap recovery), and unit cost (adjusted for process loss %).
func ComputeBOMCostRollup(bom *model.ERPBOM, subBOMUnitCost map[int64]float64, rateLookup func(itemID int64, whID *int64) float64) {
	if bom == nil {
		return
	}
	var rmTotal float64
	for i := range bom.Items {
		it := &bom.Items[i]
		if it.SubBOMID != nil && *it.SubBOMID > 0 {
			if subCost, ok := subBOMUnitCost[*it.SubBOMID]; ok && subCost > 0 {
				it.UnitCost = mfgRound4(subCost)
			}
		} else if bom.RMCostSource != "manual" && rateLookup != nil && it.ItemID > 0 {
			wh := it.SourceWarehouseID
			if wh == nil {
				wh = bom.SourceWarehouseID
			}
			if rate := rateLookup(it.ItemID, wh); rate > 0 {
				it.UnitCost = mfgRound4(rate)
			}
		}
		effQty := it.Qty * (1.0 + it.ScrapPct/100.0)
		it.LineCost = mfgRound4(effQty * it.UnitCost)
		rmTotal += it.LineCost
	}

	var opTotal float64
	if bom.WithOperations || len(bom.Operations) > 0 {
		for i := range bom.Operations {
			op := &bom.Operations[i]
			op.OperatingCost = mfgRound4((op.TimeMins / 60.0) * op.HourlyRate)
			opTotal += op.OperatingCost
		}
	}

	bom.RawMaterialCost = mfgRound4(rmTotal)
	bom.OperatingCost = mfgRound4(opTotal)
	netTotal := bom.RawMaterialCost + bom.OperatingCost - bom.ScrapRecoveryValue
	if netTotal < 0 {
		netTotal = 0
	}
	bom.TotalCost = mfgRound4(netTotal)

	effOutput := bom.OutputQty
	if effOutput <= 0 {
		effOutput = 1
	}
	if bom.ProcessLossPct > 0 && bom.ProcessLossPct < 100 {
		effOutput = effOutput * (1.0 - bom.ProcessLossPct/100.0)
	}
	if effOutput > 0 {
		bom.UnitCost = mfgRound4(bom.TotalCost / effOutput)
	} else {
		bom.UnitCost = bom.TotalCost
	}
}

// ComputeSubcontractUnitValuation calculates the exact unit cost of subcontracted
// finished goods: RM consumption cost + subcontracting service fee + allocated additional cost.
func ComputeSubcontractUnitValuation(rmTotalCost, serviceUnitCost, allocatedAdditionalCost, acceptedQty float64) (rmUnitCost, additionalUnitCost, totalUnitCost float64) {
	if acceptedQty <= 0 {
		return 0, 0, mfgRound4(serviceUnitCost)
	}
	rmUnitCost = mfgRound4(rmTotalCost / acceptedQty)
	additionalUnitCost = mfgRound4(allocatedAdditionalCost / acceptedQty)
	totalUnitCost = mfgRound4(rmUnitCost + serviceUnitCost + additionalUnitCost)
	return
}

// EvaluateQCReadings evaluates every sample reading across all parameters against
// numeric min/max tolerances or pass/fail criteria and returns the overall result
// ("accepted" or "rejected").
func EvaluateQCReadings(readings []model.ERPQCReading) ([]model.ERPQCReading, string) {
	evaluated := make([]model.ERPQCReading, len(readings))
	overall := "accepted"

	for i, rd := range readings {
		cur := rd
		pType := strings.ToLower(strings.TrimSpace(cur.ParamType))
		if pType == "" {
			pType = "pass_fail"
		}
		cur.ParamType = pType

		switch pType {
		case "numeric":
			if len(cur.Readings) == 0 {
				cur.Status = "rejected"
				overall = "rejected"
			} else {
				var sum, minVal, maxVal float64
				validCount := 0
				allWithinRange := true
				for _, sample := range cur.Readings {
					num, ok := parseSampleFloat(sample)
					if !ok {
						allWithinRange = false
						continue
					}
					if validCount == 0 {
						minVal, maxVal = num, num
					} else {
						if num < minVal {
							minVal = num
						}
						if num > maxVal {
							maxVal = num
						}
					}
					sum += num
					validCount++
					if cur.MinValue != nil && num < *cur.MinValue {
						allWithinRange = false
					}
					if cur.MaxValue != nil && num > *cur.MaxValue {
						allWithinRange = false
					}
				}
				if validCount == 0 {
					cur.Status = "rejected"
					overall = "rejected"
				} else {
					avg := mfgRound4(sum / float64(validCount))
					mn := mfgRound4(minVal)
					mx := mfgRound4(maxVal)
					cur.MeasuredAvg = &avg
					cur.MeasuredMin = &mn
					cur.MeasuredMax = &mx
					if allWithinRange {
						cur.Status = "accepted"
					} else {
						cur.Status = "rejected"
						overall = "rejected"
					}
				}
			}

		case "pass_fail":
			if len(cur.Readings) == 0 {
				if strings.EqualFold(cur.Status, "accepted") {
					cur.Status = "accepted"
				} else {
					cur.Status = "rejected"
					overall = "rejected"
				}
			} else {
				allPass := true
				for _, sample := range cur.Readings {
					pass, ok := parseSamplePassFail(sample)
					if !ok || !pass {
						allPass = false
						break
					}
				}
				if allPass {
					cur.Status = "accepted"
				} else {
					cur.Status = "rejected"
					overall = "rejected"
				}
			}

		default: // text
			if strings.EqualFold(cur.Status, "rejected") {
				cur.Status = "rejected"
				overall = "rejected"
			} else if len(cur.Readings) == 0 && strings.TrimSpace(cur.TargetValue) != "" {
				cur.Status = "rejected"
				overall = "rejected"
			} else {
				cur.Status = "accepted"
			}
		}

		evaluated[i] = cur
	}

	return evaluated, overall
}

func parseSampleFloat(v any) (float64, bool) {
	switch x := v.(type) {
	case float64:
		return x, !math.IsNaN(x) && !math.IsInf(x, 0)
	case float32:
		return float64(x), true
	case int:
		return float64(x), true
	case int64:
		return float64(x), true
	case json.Number:
		f, err := x.Float64()
		return f, err == nil
	case string:
		s := strings.TrimSpace(x)
		if s == "" {
			return 0, false
		}
		f, err := strconv.ParseFloat(s, 64)
		return f, err == nil
	default:
		return 0, false
	}
}

func parseSamplePassFail(v any) (bool, bool) {
	switch x := v.(type) {
	case bool:
		return x, true
	case float64:
		return x > 0, true
	case int:
		return x > 0, true
	case string:
		s := strings.ToLower(strings.TrimSpace(x))
		switch s {
		case "pass", "passed", "accepted", "ok", "true", "yes", "1", "合格", "通过", "是":
			return true, true
		case "fail", "failed", "rejected", "ng", "false", "no", "0", "不合格", "不通过", "否":
			return false, true
		default:
			return false, false
		}
	default:
		return false, false
	}
}

// CalculateQCFPY computes First Pass Yield (FPY %) and IQC/IPQC/OQC pass rates
// from submitted inspections.
func CalculateQCFPY(submitted []model.ERPQCInspection) (fpyPct, inspPassRate, iqcRate, ipqcRate, oqcRate float64, acceptedCount, rejectedCount int) {
	if len(submitted) == 0 {
		return 0, 0, 0, 0, 0, 0, 0
	}
	var sumInspected, sumPassed float64
	var iqcTotal, iqcPass, ipqcTotal, ipqcPass, oqcTotal, oqcPass int

	for _, ins := range submitted {
		isAccepted := ins.Result == "accepted"
		if isAccepted {
			acceptedCount++
		} else if ins.Result == "rejected" {
			rejectedCount++
		}
		switch ins.InspectionType {
		case "iqc":
			iqcTotal++
			if isAccepted {
				iqcPass++
			}
		case "ipqc":
			ipqcTotal++
			if isAccepted {
				ipqcPass++
			}
		case "oqc":
			oqcTotal++
			if isAccepted {
				oqcPass++
			}
		}

		if ins.InspectedQty > 0 {
			sumInspected += ins.InspectedQty
			if ins.PassedQty > 0 || ins.FailedQty > 0 {
				pq := ins.PassedQty
				if pq < 0 {
					pq = 0
				}
				if pq > ins.InspectedQty {
					pq = ins.InspectedQty
				}
				sumPassed += pq
			} else if isAccepted {
				sumPassed += ins.InspectedQty
			}
		}
	}

	inspPassRate = mfgRound2(float64(acceptedCount) / float64(len(submitted)) * 100)
	if sumInspected > 0 {
		fpyPct = mfgRound2(sumPassed / sumInspected * 100)
	} else {
		fpyPct = inspPassRate
	}
	if iqcTotal > 0 {
		iqcRate = mfgRound2(float64(iqcPass) / float64(iqcTotal) * 100)
	}
	if ipqcTotal > 0 {
		ipqcRate = mfgRound2(float64(ipqcPass) / float64(ipqcTotal) * 100)
	}
	if oqcTotal > 0 {
		oqcRate = mfgRound2(float64(oqcPass) / float64(oqcTotal) * 100)
	}
	return
}

// ============================================================================
// 1. Workstations, Operations & Routings CRUD
// ============================================================================

func (s *ERPMfgQCService) ListWorkstations(userID int64, status, search string) ([]model.ERPWorkstation, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "workstation", "read")
	if err != nil {
		return nil, err
	}
	list, err := s.repo.ListWorkstations(status, search)
	if err != nil {
		return nil, err
	}
	for i := range list {
		redactWorkstationCost(&list[i], perm.CanViewCost)
	}
	return list, nil
}

func (s *ERPMfgQCService) CreateWorkstation(userID int64, in *model.ERPWorkstationInput) (*model.ERPWorkstation, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "workstation", "create")
	if err != nil {
		return nil, err
	}
	ws := buildWorkstationModel(in, &userID)
	out, err := s.repo.CreateWorkstation(ws)
	if err != nil {
		return nil, err
	}
	redactWorkstationCost(out, perm.CanViewCost)
	return out, nil
}

func (s *ERPMfgQCService) UpdateWorkstation(userID, id int64, in *model.ERPWorkstationInput) (*model.ERPWorkstation, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "workstation", "write")
	if err != nil {
		return nil, err
	}
	ws := buildWorkstationModel(in, nil)
	out, err := s.repo.UpdateWorkstation(id, ws)
	if err != nil {
		return nil, err
	}
	redactWorkstationCost(out, perm.CanViewCost)
	return out, nil
}

func (s *ERPMfgQCService) DeleteWorkstation(userID, id int64) error {
	if _, err := s.authorize(userID, model.ERPModuleManufacturing, "workstation", "delete"); err != nil {
		return err
	}
	return s.repo.DeleteWorkstation(id)
}

func buildWorkstationModel(in *model.ERPWorkstationInput, createdBy *int64) *model.ERPWorkstation {
	status := strings.TrimSpace(in.Status)
	if status == "" {
		status = "active"
	}
	capDay := in.CapacityPerDay
	if capDay <= 0 {
		capDay = 8
	}
	hourly := mfgRound4(in.ElectricityRate + in.LaborRate + in.OverheadRate)
	if in.HourlyRate != nil && *in.HourlyRate > 0 {
		hourly = mfgRound4(*in.HourlyRate)
	}
	return &model.ERPWorkstation{
		Code:            strings.ToUpper(strings.TrimSpace(in.Code)),
		Name:            strings.TrimSpace(in.Name),
		WarehouseID:     in.WarehouseID,
		ElectricityRate: mfgRound4(in.ElectricityRate),
		LaborRate:       mfgRound4(in.LaborRate),
		OverheadRate:    mfgRound4(in.OverheadRate),
		HourlyRate:      hourly,
		CapacityPerDay:  capDay,
		Status:          status,
		Notes:           strings.TrimSpace(in.Notes),
		CreatedBy:       createdBy,
	}
}

func (s *ERPMfgQCService) ListOperations(userID int64, search string) ([]model.ERPOperation, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "operation", "read")
	if err != nil {
		return nil, err
	}
	list, err := s.repo.ListOperations(search)
	if err != nil {
		return nil, err
	}
	for i := range list {
		redactOperationCost(&list[i], perm.CanViewCost)
	}
	return list, nil
}

func (s *ERPMfgQCService) CreateOperation(userID int64, in *model.ERPOperationInput) (*model.ERPOperation, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "operation", "create")
	if err != nil {
		return nil, err
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	mins := in.DefaultTimeMins
	if mins < 0 {
		mins = 0
	}
	op := &model.ERPOperation{
		Code:                 strings.ToUpper(strings.TrimSpace(in.Code)),
		Name:                 strings.TrimSpace(in.Name),
		DefaultWorkstationID: in.DefaultWorkstationID,
		DefaultTimeMins:      mins,
		QCTemplateID:         in.QCTemplateID,
		SOPInstructions:      strings.TrimSpace(in.SOPInstructions),
		Enabled:              enabled,
		CreatedBy:            &userID,
	}
	out, err := s.repo.CreateOperation(op)
	if err != nil {
		return nil, err
	}
	redactOperationCost(out, perm.CanViewCost)
	return out, nil
}

func (s *ERPMfgQCService) UpdateOperation(userID, id int64, in *model.ERPOperationInput) (*model.ERPOperation, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "operation", "write")
	if err != nil {
		return nil, err
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	op := &model.ERPOperation{
		Code:                 strings.ToUpper(strings.TrimSpace(in.Code)),
		Name:                 strings.TrimSpace(in.Name),
		DefaultWorkstationID: in.DefaultWorkstationID,
		DefaultTimeMins:      math.Max(0, in.DefaultTimeMins),
		QCTemplateID:         in.QCTemplateID,
		SOPInstructions:      strings.TrimSpace(in.SOPInstructions),
		Enabled:              enabled,
	}
	out, err := s.repo.UpdateOperation(id, op)
	if err != nil {
		return nil, err
	}
	redactOperationCost(out, perm.CanViewCost)
	return out, nil
}

func (s *ERPMfgQCService) DeleteOperation(userID, id int64) error {
	if _, err := s.authorize(userID, model.ERPModuleManufacturing, "operation", "delete"); err != nil {
		return err
	}
	return s.repo.DeleteOperation(id)
}

func (s *ERPMfgQCService) ListRoutings(userID int64, search string) ([]model.ERPRouting, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "routing", "read")
	if err != nil {
		return nil, err
	}
	list, err := s.repo.ListRoutings(search)
	if err != nil {
		return nil, err
	}
	for i := range list {
		redactRoutingCost(&list[i], perm.CanViewCost)
	}
	return list, nil
}

func (s *ERPMfgQCService) CreateRouting(userID int64, in *model.ERPRoutingInput) (*model.ERPRouting, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "routing", "create")
	if err != nil {
		return nil, err
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	rt := &model.ERPRouting{
		Code:        strings.ToUpper(strings.TrimSpace(in.Code)),
		Name:        strings.TrimSpace(in.Name),
		Description: strings.TrimSpace(in.Description),
		Enabled:     enabled,
		CreatedBy:   &userID,
	}
	steps := mapRoutingStepInputs(in.Steps)
	out, err := s.repo.CreateRouting(rt, steps)
	if err != nil {
		return nil, err
	}
	redactRoutingCost(out, perm.CanViewCost)
	return out, nil
}

func (s *ERPMfgQCService) UpdateRouting(userID, id int64, in *model.ERPRoutingInput) (*model.ERPRouting, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "routing", "write")
	if err != nil {
		return nil, err
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	rt := &model.ERPRouting{
		Code:        strings.ToUpper(strings.TrimSpace(in.Code)),
		Name:        strings.TrimSpace(in.Name),
		Description: strings.TrimSpace(in.Description),
		Enabled:     enabled,
	}
	steps := mapRoutingStepInputs(in.Steps)
	out, err := s.repo.UpdateRouting(id, rt, steps)
	if err != nil {
		return nil, err
	}
	redactRoutingCost(out, perm.CanViewCost)
	return out, nil
}

func (s *ERPMfgQCService) DeleteRouting(userID, id int64) error {
	if _, err := s.authorize(userID, model.ERPModuleManufacturing, "routing", "delete"); err != nil {
		return err
	}
	return s.repo.DeleteRouting(id)
}

func mapRoutingStepInputs(in []model.ERPRoutingStepInput) []model.ERPRoutingStep {
	out := make([]model.ERPRoutingStep, 0, len(in))
	for i, st := range in {
		seq := st.Seq
		if seq <= 0 {
			seq = (i + 1) * 10
		}
		out = append(out, model.ERPRoutingStep{
			Seq:           seq,
			OperationID:   st.OperationID,
			WorkstationID: st.WorkstationID,
			TimeMins:      math.Max(0, st.TimeMins),
			Notes:         strings.TrimSpace(st.Notes),
		})
	}
	return out
}

// ============================================================================
// 2. Multi-level BOM CRUD, Submit, Recursive CTE Explosion & Cost Rollup
// ============================================================================

func (s *ERPMfgQCService) ListBOMs(userID int64, filter model.ERPBOMFilter) ([]model.ERPBOM, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "bom", "read")
	if err != nil {
		return nil, err
	}
	list, err := s.repo.ListBOMs(filter)
	if err != nil {
		return nil, err
	}
	for i := range list {
		redactBOMCost(&list[i], perm.CanViewCost)
	}
	return list, nil
}

func (s *ERPMfgQCService) GetBOM(ctx context.Context, userID, id int64) (*model.ERPBOM, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "bom", "read")
	if err != nil {
		return nil, err
	}
	bom, err := s.repo.GetBOM(ctx, nil, id)
	if err != nil {
		return nil, err
	}
	redactBOMCost(bom, perm.CanViewCost)
	return bom, nil
}

func (s *ERPMfgQCService) CreateBOM(ctx context.Context, userID, realUserID int64, in *model.ERPBOMInput) (*model.ERPBOM, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "bom", "create")
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(in.ItemSKU) == "" && strings.TrimSpace(in.ItemName) == "" && in.ItemID <= 0 {
		return nil, fmt.Errorf("%w: 成品物料或 SKU 不能为空", ErrERPInvalidInput)
	}

	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	bomNo, err := s.nextDocNo(ctx, tx, "bom", "BOM")
	if err != nil {
		return nil, err
	}
	bom, err := s.prepareBOMFromInput(ctx, tx, 0, bomNo, in, &userID)
	if err != nil {
		return nil, err
	}
	created, err := s.repo.CreateBOMTx(ctx, tx, bom)
	if err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "bom", created.ID, created.BOMNo, "status_change", fmt.Sprintf("新建物料清单 %s（%s）", created.BOMNo, created.ItemName), userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	redactBOMCost(created, perm.CanViewCost)
	return created, nil
}

func (s *ERPMfgQCService) UpdateBOM(ctx context.Context, userID, realUserID, id int64, in *model.ERPBOMInput) (*model.ERPBOM, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "bom", "write")
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	existing, err := s.repo.GetBOM(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if existing.Status == "submitted" {
		return nil, fmt.Errorf("%w: 已提交的 BOM 不可直接修改，请创建新版本", ErrERPInvalidInput)
	}

	bom, err := s.prepareBOMFromInput(ctx, tx, id, existing.BOMNo, in, nil)
	if err != nil {
		return nil, err
	}
	bom.ID = id
	updated, err := s.repo.UpdateBOMTx(ctx, tx, bom)
	if err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "bom", updated.ID, updated.BOMNo, "field_change", fmt.Sprintf("更新物料清单 %s", updated.BOMNo), userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	redactBOMCost(updated, perm.CanViewCost)
	return updated, nil
}

func (s *ERPMfgQCService) DeleteBOM(userID, id int64) error {
	if _, err := s.authorize(userID, model.ERPModuleManufacturing, "bom", "delete"); err != nil {
		return err
	}
	err := s.repo.DeleteBOM(id)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: 仅草稿状态 BOM 可删除或记录不存在", ErrERPInvalidInput)
	}
	return err
}

func (s *ERPMfgQCService) prepareBOMFromInput(ctx context.Context, tx *sql.Tx, bomID int64, bomNo string, in *model.ERPBOMInput, createdBy *int64) (*model.ERPBOM, error) {
	outQty := in.OutputQty
	if outQty <= 0 {
		outQty = 1
	}
	uom := strings.TrimSpace(in.UOM)
	if uom == "" {
		uom = "PCS"
	}
	version := strings.TrimSpace(in.Version)
	if version == "" {
		version = "V1.0"
	}
	isActive := true
	if in.IsActive != nil {
		isActive = *in.IsActive
	}
	rmCostSrc := strings.TrimSpace(in.RMCostSource)
	if rmCostSrc == "" {
		rmCostSrc = "valuation"
	}
	if in.ProcessLossPct < 0 || in.ProcessLossPct >= 100 {
		return nil, fmt.Errorf("%w: 制程损耗率必须在 [0, 100) 范围内", ErrERPInvalidInput)
	}

	subBOMIDs := make([]int64, 0)
	items := make([]model.ERPBOMItem, 0, len(in.Items))
	for i, it := range in.Items {
		if it.Qty <= 0 {
			return nil, fmt.Errorf("%w: 第 %d 行物料用量必须大于 0", ErrERPInvalidInput, i+1)
		}
		if it.ScrapPct < 0 || it.ScrapPct >= 100 {
			return nil, fmt.Errorf("%w: 第 %d 行物料损耗率无效", ErrERPInvalidInput, i+1)
		}
		if it.SubBOMID != nil && *it.SubBOMID > 0 {
			subBOMIDs = append(subBOMIDs, *it.SubBOMID)
		}
		itemUOM := strings.TrimSpace(it.UOM)
		if itemUOM == "" {
			itemUOM = "PCS"
		}
		lineNo := it.LineNo
		if lineNo <= 0 {
			lineNo = i + 1
		}
		items = append(items, model.ERPBOMItem{
			LineNo:            lineNo,
			ItemID:            it.ItemID,
			ItemSKU:           strings.TrimSpace(it.ItemSKU),
			ItemName:          strings.TrimSpace(it.ItemName),
			SubBOMID:          it.SubBOMID,
			Qty:               it.Qty,
			UOM:               itemUOM,
			ScrapPct:          it.ScrapPct,
			UnitCost:          it.UnitCost,
			SourceWarehouseID: it.SourceWarehouseID,
			OperationID:       it.OperationID,
			Notes:             strings.TrimSpace(it.Notes),
		})
	}

	// Recursive CTE cycle detection before saving
	if bomID > 0 && len(subBOMIDs) > 0 {
		hasCycle, err := s.repo.DetectBOMCycleWithCTE(ctx, tx, bomID, subBOMIDs)
		if err != nil {
			return nil, err
		}
		if hasCycle {
			return nil, ErrERPBOMCycle
		}
	}

	ops := make([]model.ERPBOMOperation, 0, len(in.Operations))
	if len(in.Operations) > 0 {
		for i, op := range in.Operations {
			seq := op.Seq
			if seq <= 0 {
				seq = (i + 1) * 10
			}
			opName := strings.TrimSpace(op.OperationName)
			wsID := op.WorkstationID
			wsName := strings.TrimSpace(op.WorkstationName)
			hourly := op.HourlyRate
			timeMins := math.Max(0, op.TimeMins)
			if op.OperationID != nil && *op.OperationID > 0 {
				if masterOp, err := s.repo.GetOperation(*op.OperationID); err == nil && masterOp != nil {
					if opName == "" {
						opName = masterOp.Name
					}
					if wsID == nil {
						wsID = masterOp.DefaultWorkstationID
					}
					if wsName == "" {
						wsName = masterOp.DefaultWorkstationName
					}
					if hourly == 0 {
						hourly = masterOp.DefaultHourlyRate
					}
					if timeMins == 0 {
						timeMins = masterOp.DefaultTimeMins
					}
				}
			}
			if wsID != nil && *wsID > 0 && (hourly == 0 || wsName == "") {
				if ws, err := s.repo.GetWorkstation(*wsID); err == nil && ws != nil {
					if wsName == "" {
						wsName = ws.Name
					}
					if hourly == 0 {
						hourly = ws.HourlyRate
					}
				}
			}
			ops = append(ops, model.ERPBOMOperation{
				Seq:             seq,
				OperationID:     op.OperationID,
				OperationName:   opName,
				WorkstationID:   wsID,
				WorkstationName: wsName,
				TimeMins:        timeMins,
				HourlyRate:      hourly,
				Notes:           strings.TrimSpace(op.Notes),
			})
		}
	} else if in.WithOperations && in.RoutingID != nil && *in.RoutingID > 0 {
		if steps, err := s.repo.ListRoutingSteps(*in.RoutingID); err == nil {
			for _, st := range steps {
				opID := st.OperationID
				ops = append(ops, model.ERPBOMOperation{
					Seq:             st.Seq,
					OperationID:     &opID,
					OperationName:   st.OperationName,
					WorkstationID:   st.WorkstationID,
					WorkstationName: st.WorkstationName,
					TimeMins:        st.TimeMins,
					HourlyRate:      st.HourlyRate,
					Notes:           st.Notes,
				})
			}
		}
	}

	bom := &model.ERPBOM{
		ID:                 bomID,
		BOMNo:              bomNo,
		ItemID:             in.ItemID,
		ItemSKU:            strings.TrimSpace(in.ItemSKU),
		ItemName:           strings.TrimSpace(in.ItemName),
		OutputQty:          outQty,
		UOM:                uom,
		Version:            version,
		IsActive:           isActive,
		IsDefault:          in.IsDefault,
		WithOperations:     in.WithOperations || len(ops) > 0,
		RoutingID:          in.RoutingID,
		RMCostSource:       rmCostSrc,
		ProcessLossPct:     in.ProcessLossPct,
		ScrapRecoveryValue: math.Max(0, in.ScrapRecoveryValue),
		SourceWarehouseID:  in.SourceWarehouseID,
		FGWarehouseID:      in.FGWarehouseID,
		QCTemplateID:       in.QCTemplateID,
		Status:             "draft",
		Notes:              strings.TrimSpace(in.Notes),
		CustomFields:       in.CustomFields,
		Items:              items,
		Operations:         ops,
		CreatedBy:          createdBy,
	}

	s.computeBOMCostsWithDB(ctx, tx, bom)
	return bom, nil
}

func (s *ERPMfgQCService) computeBOMCostsWithDB(ctx context.Context, tx *sql.Tx, bom *model.ERPBOM) {
	subCosts := make(map[int64]float64)
	for _, it := range bom.Items {
		if it.SubBOMID != nil && *it.SubBOMID > 0 {
			if sub, err := s.repo.GetBOM(ctx, tx, *it.SubBOMID); err == nil && sub != nil {
				subCosts[sub.ID] = sub.UnitCost
			}
		}
	}
	rateLookup := func(itemID int64, whID *int64) float64 {
		var wID int64
		if whID != nil {
			wID = *whID
		}
		if s.wms != nil {
			if rate, err := s.wms.GetItemValuationRate(ctx, itemID, wID); err == nil && rate > 0 {
				return rate
			}
		}
		_, valRate, stdCost := s.repo.LookupItemSafetyStockAndCost(ctx, tx, itemID)
		if valRate > 0 {
			return valRate
		}
		return stdCost
	}
	ComputeBOMCostRollup(bom, subCosts, rateLookup)
}

func (s *ERPMfgQCService) SubmitBOM(ctx context.Context, userID, realUserID, id int64) (*model.ERPBOM, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "bom", "submit")
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	bom, err := s.repo.GetBOM(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if bom.Status == "submitted" {
		redactBOMCost(bom, perm.CanViewCost)
		return bom, nil
	}
	if len(bom.Items) == 0 {
		return nil, fmt.Errorf("%w: BOM 至少需要包含一条物料明细", ErrERPInvalidInput)
	}

	// Mandatory Recursive CTE cycle verification on submit
	_, hasCycle, err := s.repo.ExplodeBOMRecursiveCTE(ctx, tx, bom.ID)
	if err != nil {
		return nil, err
	}
	if hasCycle {
		return nil, ErrERPBOMCycle
	}

	s.computeBOMCostsWithDB(ctx, tx, bom)
	if err := s.repo.UpdateBOMCostsTx(ctx, tx, bom); err != nil {
		return nil, err
	}
	if err := s.repo.UpdateBOMStatusTx(ctx, tx, bom.ID, "submitted"); err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "bom", bom.ID, bom.BOMNo, "status_change", fmt.Sprintf("提交物料清单 %s", bom.BOMNo), userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	out, err := s.repo.GetBOM(ctx, nil, bom.ID)
	if err != nil {
		return nil, err
	}
	redactBOMCost(out, perm.CanViewCost)
	return out, nil
}

func (s *ERPMfgQCService) ExplodeBOM(ctx context.Context, userID, id int64, targetQty float64) (*model.ERPBOMExplosionResult, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "bom", "read")
	if err != nil {
		return nil, err
	}
	root, err := s.repo.GetBOM(ctx, nil, id)
	if err != nil {
		return nil, err
	}
	rows, hasCycle, err := s.repo.ExplodeBOMRecursiveCTE(ctx, nil, id)
	if err != nil {
		return nil, err
	}
	res, err := BuildBOMExplosionFromCTERows(root, targetQty, rows, hasCycle)
	if err != nil {
		return nil, err
	}
	redactBOMExplosionCost(res, perm.CanViewCost)
	return res, nil
}

func (s *ERPMfgQCService) RecalcBOMCost(ctx context.Context, userID, realUserID, id int64) (*model.ERPBOM, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "bom", "write")
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	bom, err := s.repo.GetBOM(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	// Refresh workstation hourly rates for BOM operations
	for i := range bom.Operations {
		if bom.Operations[i].WorkstationID != nil && *bom.Operations[i].WorkstationID > 0 {
			if ws, wErr := s.repo.GetWorkstation(*bom.Operations[i].WorkstationID); wErr == nil && ws != nil && ws.HourlyRate > 0 {
				bom.Operations[i].HourlyRate = ws.HourlyRate
				bom.Operations[i].WorkstationName = ws.Name
			}
		}
	}
	s.computeBOMCostsWithDB(ctx, tx, bom)
	if err := s.repo.UpdateBOMCostsTx(ctx, tx, bom); err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "bom", bom.ID, bom.BOMNo, "field_change", fmt.Sprintf("重新核算 BOM 成本，单位成本 %.4f", bom.UnitCost), userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	out, err := s.repo.GetBOM(ctx, nil, bom.ID)
	if err != nil {
		return nil, err
	}
	redactBOMCost(out, perm.CanViewCost)
	return out, nil
}

// ============================================================================
// 3. MRP Production Plans (CRUD + Compute Net Shortages + Generate WOs & MRs)
// ============================================================================

func (s *ERPMfgQCService) ListProductionPlans(userID int64, status, search string) ([]model.ERPProductionPlan, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "production_plan", "read")
	if err != nil {
		return nil, err
	}
	list, err := s.repo.ListProductionPlans(status, search)
	if err != nil {
		return nil, err
	}
	for i := range list {
		redactProductionPlanCost(&list[i], perm.CanViewCost)
	}
	return list, nil
}

func (s *ERPMfgQCService) GetProductionPlan(ctx context.Context, userID, id int64) (*model.ERPProductionPlan, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "production_plan", "read")
	if err != nil {
		return nil, err
	}
	plan, err := s.repo.GetProductionPlan(ctx, nil, id)
	if err != nil {
		return nil, err
	}
	redactProductionPlanCost(plan, perm.CanViewCost)
	return plan, nil
}

func (s *ERPMfgQCService) CreateProductionPlan(ctx context.Context, userID, realUserID int64, in *model.ERPProductionPlanInput) (*model.ERPProductionPlan, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "production_plan", "create")
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	planNo, err := s.nextDocNo(ctx, tx, "production_plan", "PP")
	if err != nil {
		return nil, err
	}
	p := s.buildProductionPlanModel(ctx, tx, planNo, in, &userID)
	created, err := s.repo.CreateProductionPlanTx(ctx, tx, p)
	if err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "production_plan", created.ID, created.PlanNo, "status_change", fmt.Sprintf("创建主生产计划 %s", created.PlanNo), userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	redactProductionPlanCost(created, perm.CanViewCost)
	return created, nil
}

func (s *ERPMfgQCService) UpdateProductionPlan(ctx context.Context, userID, realUserID, id int64, in *model.ERPProductionPlanInput) (*model.ERPProductionPlan, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "production_plan", "write")
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	existing, err := s.repo.GetProductionPlan(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if existing.Status == "generated" || existing.Status == "completed" {
		return nil, fmt.Errorf("%w: 已下发工单的生产计划不可修改", ErrERPInvalidInput)
	}
	p := s.buildProductionPlanModel(ctx, tx, existing.PlanNo, in, nil)
	p.ID = id
	updated, err := s.repo.UpdateProductionPlanTx(ctx, tx, p)
	if err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "production_plan", updated.ID, updated.PlanNo, "field_change", fmt.Sprintf("更新主生产计划 %s", updated.PlanNo), userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	redactProductionPlanCost(updated, perm.CanViewCost)
	return updated, nil
}

func (s *ERPMfgQCService) DeleteProductionPlan(userID, id int64) error {
	if _, err := s.authorize(userID, model.ERPModuleManufacturing, "production_plan", "delete"); err != nil {
		return err
	}
	return s.repo.DeleteProductionPlan(id)
}

func (s *ERPMfgQCService) buildProductionPlanModel(ctx context.Context, tx *sql.Tx, planNo string, in *model.ERPProductionPlanInput, createdBy *int64) *model.ERPProductionPlan {
	planDate := strings.TrimSpace(in.PlanDate)
	if planDate == "" {
		planDate = time.Now().Format("2006-01-02")
	}
	includeSafety := true
	if in.IncludeSafetyStock != nil {
		includeSafety = *in.IncludeSafetyStock
	}
	title := strings.TrimSpace(in.Title)
	if title == "" {
		title = fmt.Sprintf("主生产计划 %s", planDate)
	}
	items := make([]model.ERPProductionPlanItem, 0, len(in.Items))
	for i, it := range in.Items {
		toNo := strings.TrimSpace(it.TradeOrderNo)
		if toNo == "" && it.TradeOrderID != nil && *it.TradeOrderID > 0 {
			toNo = s.repo.LookupTradeOrderNo(ctx, tx, *it.TradeOrderID)
		}
		bomID := it.BOMID
		itemSKU := strings.TrimSpace(it.ItemSKU)
		itemName := strings.TrimSpace(it.ItemName)
		uom := strings.TrimSpace(it.UOM)
		if bomID == nil || *bomID <= 0 {
			if defBOM, err := s.repo.FindDefaultBOMForItem(ctx, tx, it.ItemID, itemSKU); err == nil && defBOM != nil {
				idCopy := defBOM.ID
				bomID = &idCopy
				if itemSKU == "" {
					itemSKU = defBOM.ItemSKU
				}
				if itemName == "" {
					itemName = defBOM.ItemName
				}
				if uom == "" {
					uom = defBOM.UOM
				}
			}
		}
		if uom == "" {
			uom = "PCS"
		}
		items = append(items, model.ERPProductionPlanItem{
			LineNo:       i + 1,
			TradeOrderID: it.TradeOrderID,
			TradeOrderNo: toNo,
			ItemID:       it.ItemID,
			ItemSKU:      itemSKU,
			ItemName:     itemName,
			BOMID:        bomID,
			PlannedQty:   it.PlannedQty,
			UOM:          uom,
			WarehouseID:  it.WarehouseID,
			PlannedStart: it.PlannedStart,
			PlannedEnd:   it.PlannedEnd,
			Notes:        strings.TrimSpace(it.Notes),
		})
	}
	return &model.ERPProductionPlan{
		PlanNo:             planNo,
		Title:              title,
		PlanDate:           planDate,
		DefaultWarehouseID: in.DefaultWarehouseID,
		WIPWarehouseID:     in.WIPWarehouseID,
		FGWarehouseID:      in.FGWarehouseID,
		IncludeSafetyStock: includeSafety,
		Status:             "draft",
		Notes:              strings.TrimSpace(in.Notes),
		Items:              items,
		CreatedBy:          createdBy,
	}
}

func (s *ERPMfgQCService) ComputeMRP(ctx context.Context, userID, planID int64) (*model.MRPComputeResponse, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "production_plan", "write")
	if err != nil {
		return nil, err
	}
	plan, err := s.repo.GetProductionPlan(ctx, nil, planID)
	if err != nil {
		return nil, err
	}
	if len(plan.Items) == 0 {
		return nil, fmt.Errorf("%w: 生产计划没有成品计划行，无法执行 MRP 运算", ErrERPInvalidInput)
	}

	// Explode every planned FG line via BOM to aggregate raw material gross requirements
	type reqKey struct {
		itemID int64
		sku    string
		uom    string
	}
	agg := make(map[reqKey]*model.MRPMaterialShortage)
	order := make([]reqKey, 0)

	for _, line := range plan.Items {
		var bom *model.ERPBOM
		if line.BOMID != nil && *line.BOMID > 0 {
			bom, err = s.repo.GetBOM(ctx, nil, *line.BOMID)
			if err != nil {
				return nil, fmt.Errorf("加载 BOM #%d 失败: %w", *line.BOMID, err)
			}
		} else {
			bom, _ = s.repo.FindDefaultBOMForItem(ctx, nil, line.ItemID, line.ItemSKU)
		}

		if bom != nil {
			rows, hasCycle, eErr := s.repo.ExplodeBOMRecursiveCTE(ctx, nil, bom.ID)
			if eErr != nil {
				return nil, eErr
			}
			exp, eErr := BuildBOMExplosionFromCTERows(bom, line.PlannedQty, rows, hasCycle)
			if eErr != nil {
				return nil, eErr
			}
			for _, leaf := range exp.LeafRequirements {
				k := reqKey{itemID: leaf.ItemID, sku: strings.ToUpper(strings.TrimSpace(leaf.ItemSKU)), uom: leaf.UOM}
				if existing, ok := agg[k]; ok {
					existing.GrossRequiredQty = mfgRound4(existing.GrossRequiredQty + leaf.RequiredQty)
					existing.EstimatedCost = mfgRound4(existing.EstimatedCost + leaf.ExtendedCost)
				} else {
					wh := leaf.SourceWarehouseID
					if wh == nil {
						wh = plan.DefaultWarehouseID
					}
					order = append(order, k)
					agg[k] = &model.MRPMaterialShortage{
						ItemID:           leaf.ItemID,
						ItemSKU:          leaf.ItemSKU,
						ItemName:         leaf.ItemName,
						UOM:              leaf.UOM,
						WarehouseID:      wh,
						GrossRequiredQty: leaf.RequiredQty,
						EstimatedCost:    leaf.ExtendedCost,
					}
				}
			}
		} else {
			// No BOM: treat line item itself as required material
			k := reqKey{itemID: line.ItemID, sku: strings.ToUpper(strings.TrimSpace(line.ItemSKU)), uom: line.UOM}
			if existing, ok := agg[k]; ok {
				existing.GrossRequiredQty = mfgRound4(existing.GrossRequiredQty + line.PlannedQty)
			} else {
				wh := line.WarehouseID
				if wh == nil {
					wh = plan.DefaultWarehouseID
				}
				order = append(order, k)
				agg[k] = &model.MRPMaterialShortage{
					ItemID:           line.ItemID,
					ItemSKU:          line.ItemSKU,
					ItemName:         line.ItemName,
					UOM:              line.UOM,
					WarehouseID:      wh,
					GrossRequiredQty: line.PlannedQty,
				}
			}
		}
	}

	materials := make([]model.MRPMaterialShortage, 0, len(order))
	var totalShortageItems int
	var totalShortageQty float64

	for _, k := range order {
		m := agg[k]
		var bin model.WMSBinSummary
		if s.wms != nil && m.ItemID > 0 {
			var whID int64
			if m.WarehouseID != nil {
				whID = *m.WarehouseID
			}
			if b, bErr := s.wms.GetProjectedQty(ctx, m.ItemID, whID); bErr == nil {
				bin = b
			}
		} else {
			bin = s.repo.LookupBinAggregate(ctx, nil, m.ItemID, m.WarehouseID)
		}
		safetyStock, valRate, _ := s.repo.LookupItemSafetyStockAndCost(ctx, nil, m.ItemID)
		if !plan.IncludeSafetyStock {
			safetyStock = 0
		}

		m.SafetyStock = mfgRound4(safetyStock)
		m.ActualQty = mfgRound4(bin.ActualQty)
		m.OrderedQty = mfgRound4(bin.OrderedQty)
		m.IndentedQty = mfgRound4(bin.IndentedQty)
		m.ReservedQty = mfgRound4(bin.ReservedQty + bin.ReservedForProduction + bin.ReservedForSubcontract)
		m.ProjectedQty = mfgRound4(bin.ProjectedQty)

		shortage := m.GrossRequiredQty + m.SafetyStock - m.ProjectedQty
		if shortage < 0 {
			shortage = 0
		}
		m.NetShortageQty = mfgRound4(shortage)
		if m.NetShortageQty > 0 {
			totalShortageItems++
			totalShortageQty = mfgRound4(totalShortageQty + m.NetShortageQty)
			unitRate := bin.ValuationRate
			if unitRate <= 0 {
				unitRate = valRate
			}
			if unitRate > 0 {
				m.EstimatedCost = mfgRound4(m.NetShortageQty * unitRate)
			}
		}
		materials = append(materials, *m)
	}

	nextStatus := plan.Status
	if nextStatus == "draft" {
		nextStatus = "computed"
	}
	if err := s.repo.SaveProductionPlanMRPSnapshot(ctx, nil, plan.ID, nextStatus, materials); err != nil {
		return nil, err
	}

	resp := &model.MRPComputeResponse{
		PlanID:             plan.ID,
		PlanNo:             plan.PlanNo,
		TotalShortageItems: totalShortageItems,
		TotalShortageQty:   totalShortageQty,
		Materials:          materials,
	}
	if !perm.CanViewCost {
		resp.CostHidden = true
		for i := range resp.Materials {
			resp.Materials[i].EstimatedCost = 0
		}
	}
	return resp, nil
}

func (s *ERPMfgQCService) GenerateFromProductionPlan(ctx context.Context, userID, realUserID, planID int64, req *model.MRPGenerateRequest) (*model.MRPGenerateResponse, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "production_plan", "submit")
	if err != nil {
		return nil, err
	}
	createWOs := true
	createMR := true
	skipWIP := false
	if req != nil {
		if req.CreateWorkOrders != nil {
			createWOs = *req.CreateWorkOrders
		}
		if req.CreateMaterialRequest != nil {
			createMR = *req.CreateMaterialRequest
		}
		skipWIP = req.SkipWIPTransfer
	}

	// Ensure MRP snapshot is up-to-date
	mrpRes, err := s.ComputeMRP(ctx, userID, planID)
	if err != nil {
		return nil, err
	}

	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	plan, err := s.repo.GetProductionPlan(ctx, tx, planID)
	if err != nil {
		return nil, err
	}

	woIDs := append([]int64(nil), plan.GeneratedWOIDs...)
	mrIDs := append([]int64(nil), plan.GeneratedMRIDs...)
	itemWO := make(map[int64]int64)
	createdWOs := make([]model.ERPWorkOrder, 0)
	createdMRs := make([]model.GeneratedMRSummary, 0)

	if createWOs {
		for _, line := range plan.Items {
			if line.GeneratedWOID != nil && *line.GeneratedWOID > 0 {
				continue
			}
			woIn := &model.ERPWorkOrderInput{
				BOMID:             line.BOMID,
				ItemID:            line.ItemID,
				ItemSKU:           line.ItemSKU,
				ItemName:          line.ItemName,
				PlannedQty:        line.PlannedQty,
				UOM:               line.UOM,
				TradeOrderID:      line.TradeOrderID,
				TradeOrderNo:      line.TradeOrderNo,
				ProductionPlanID:  &plan.ID,
				SourceWarehouseID: plan.DefaultWarehouseID,
				WIPWarehouseID:    plan.WIPWarehouseID,
				FGWarehouseID:     plan.FGWarehouseID,
				SkipWIPTransfer:   skipWIP,
				PlannedStart:      line.PlannedStart,
				PlannedEnd:        line.PlannedEnd,
				OwnerID:           &userID,
				Notes:             fmt.Sprintf("由主生产计划 %s 自动下发", plan.PlanNo),
			}
			if line.WarehouseID != nil {
				woIn.FGWarehouseID = line.WarehouseID
			}
			wo, wErr := s.createWorkOrderInsideTx(ctx, tx, userID, realUserID, woIn)
			if wErr != nil {
				return nil, wErr
			}
			s.recordLink(ctx, tx, "production_plan", plan.ID, plan.PlanNo, "work_order", wo.ID, wo.WONo, userID)
			woIDs = append(woIDs, wo.ID)
			itemWO[line.ID] = wo.ID
			redactWorkOrderCost(wo, perm.CanViewCost)
			createdWOs = append(createdWOs, *wo)
		}
	}

	shortages := make([]model.MRPMaterialShortage, 0)
	for _, m := range mrpRes.Materials {
		if m.NetShortageQty > 0 {
			shortages = append(shortages, m)
		}
	}

	if createMR && len(shortages) > 0 {
		mrNo, err := s.nextDocNo(ctx, tx, "material_request", "MR")
		if err != nil {
			return nil, err
		}
		mrID, persisted, err := s.repo.CreateMaterialRequestForShortagesTx(ctx, tx, mrNo, plan.DefaultWarehouseID, plan.PlanNo, shortages, userID)
		if err != nil {
			return nil, err
		}
		summary := model.GeneratedMRSummary{
			ID:        mrID,
			MRNo:      mrNo,
			ItemCount: len(shortages),
			Persisted: persisted,
		}
		if persisted && mrID > 0 {
			mrIDs = append(mrIDs, mrID)
			s.recordLink(ctx, tx, "production_plan", plan.ID, plan.PlanNo, "material_request", mrID, mrNo, userID)
		} else {
			summary.Note = "采购请购表尚未初始化，已记录缺口清单供采购跟进"
		}
		createdMRs = append(createdMRs, summary)
	}

	if err := s.repo.SaveProductionPlanGeneratedTx(ctx, tx, plan.ID, woIDs, mrIDs, itemWO); err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "production_plan", plan.ID, plan.PlanNo, "status_change",
		fmt.Sprintf("MRP 下发完成：生成 %d 张生产工单，%d 张请购单", len(createdWOs), len(createdMRs)), userID, realUserID)

	if err := tx.Commit(); err != nil {
		return nil, err
	}

	return &model.MRPGenerateResponse{
		PlanID:                  plan.ID,
		PlanNo:                  plan.PlanNo,
		CreatedWorkOrders:       createdWOs,
		CreatedMaterialRequests: createdMRs,
		Shortages:               shortages,
	}, nil
}

// ============================================================================
// 4. Work Orders CRUD + Start / Issue Materials / Complete (Transactional WMS)
// ============================================================================

func (s *ERPMfgQCService) ListWorkOrders(userID int64, filter model.ERPWorkOrderFilter) ([]model.ERPWorkOrder, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "work_order", "read")
	if err != nil {
		return nil, err
	}
	list, err := s.repo.ListWorkOrders(filter)
	if err != nil {
		return nil, err
	}
	for i := range list {
		redactWorkOrderCost(&list[i], perm.CanViewCost)
	}
	return list, nil
}

func (s *ERPMfgQCService) GetWorkOrder(ctx context.Context, userID, id int64) (*model.ERPWorkOrder, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "work_order", "read")
	if err != nil {
		return nil, err
	}
	wo, err := s.repo.GetWorkOrder(ctx, nil, id)
	if err != nil {
		return nil, err
	}
	redactWorkOrderCost(wo, perm.CanViewCost)
	return wo, nil
}

func (s *ERPMfgQCService) CreateWorkOrder(ctx context.Context, userID, realUserID int64, in *model.ERPWorkOrderInput) (*model.ERPWorkOrder, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "work_order", "create")
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	wo, err := s.createWorkOrderInsideTx(ctx, tx, userID, realUserID, in)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	redactWorkOrderCost(wo, perm.CanViewCost)
	return wo, nil
}

func (s *ERPMfgQCService) createWorkOrderInsideTx(ctx context.Context, tx *sql.Tx, userID, realUserID int64, in *model.ERPWorkOrderInput) (*model.ERPWorkOrder, error) {
	if in.PlannedQty <= 0 {
		return nil, fmt.Errorf("%w: 计划生产数量必须大于 0", ErrERPInvalidInput)
	}
	woNo, err := s.nextDocNo(ctx, tx, "work_order", "WO")
	if err != nil {
		return nil, err
	}

	var bom *model.ERPBOM
	if in.BOMID != nil && *in.BOMID > 0 {
		bom, err = s.repo.GetBOM(ctx, tx, *in.BOMID)
		if err != nil {
			return nil, fmt.Errorf("未找到指定 BOM #%d: %w", *in.BOMID, err)
		}
	}

	itemID := in.ItemID
	itemSKU := strings.TrimSpace(in.ItemSKU)
	itemName := strings.TrimSpace(in.ItemName)
	uom := strings.TrimSpace(in.UOM)
	srcWH := in.SourceWarehouseID
	fgWH := in.FGWarehouseID
	qcTplID := in.QCTemplateID
	var plannedCost float64

	if bom != nil {
		if itemID <= 0 {
			itemID = bom.ItemID
		}
		if itemSKU == "" {
			itemSKU = bom.ItemSKU
		}
		if itemName == "" {
			itemName = bom.ItemName
		}
		if uom == "" {
			uom = bom.UOM
		}
		if srcWH == nil {
			srcWH = bom.SourceWarehouseID
		}
		if fgWH == nil {
			fgWH = bom.FGWarehouseID
		}
		if qcTplID == nil {
			qcTplID = bom.QCTemplateID
		}
		plannedCost = mfgRound4(bom.UnitCost * in.PlannedQty)
	}
	if uom == "" {
		uom = "PCS"
	}

	toNo := strings.TrimSpace(in.TradeOrderNo)
	if toNo == "" && in.TradeOrderID != nil && *in.TradeOrderID > 0 {
		toNo = s.repo.LookupTradeOrderNo(ctx, tx, *in.TradeOrderID)
	}

	woItems := make([]model.ERPWorkOrderItem, 0)
	if len(in.Items) > 0 {
		for i, it := range in.Items {
			wh := it.SourceWarehouseID
			if wh == nil {
				wh = srcWH
			}
			u := strings.TrimSpace(it.UOM)
			if u == "" {
				u = "PCS"
			}
			woItems = append(woItems, model.ERPWorkOrderItem{
				LineNo:            i + 1,
				ItemID:            it.ItemID,
				ItemSKU:           strings.TrimSpace(it.ItemSKU),
				ItemName:          strings.TrimSpace(it.ItemName),
				SourceWarehouseID: wh,
				UOM:               u,
				RequiredQty:       mfgRound4(it.RequiredQty),
				UnitCost:          it.UnitCost,
			})
		}
	} else if bom != nil {
		// Explode multi-level BOM leaf items scaled to planned_qty
		rows, hasCycle, eErr := s.repo.ExplodeBOMRecursiveCTE(ctx, tx, bom.ID)
		if eErr == nil && len(rows) > 0 {
			exp, expErr := BuildBOMExplosionFromCTERows(bom, in.PlannedQty, rows, hasCycle)
			if expErr != nil {
				return nil, expErr
			}
			for i, leaf := range exp.LeafRequirements {
				wh := leaf.SourceWarehouseID
				if wh == nil {
					wh = srcWH
				}
				woItems = append(woItems, model.ERPWorkOrderItem{
					LineNo:            i + 1,
					ItemID:            leaf.ItemID,
					ItemSKU:           leaf.ItemSKU,
					ItemName:          leaf.ItemName,
					SourceWarehouseID: wh,
					UOM:               leaf.UOM,
					RequiredQty:       leaf.RequiredQty,
					UnitCost:          leaf.UnitCost,
				})
			}
		} else {
			scale := in.PlannedQty / math.Max(bom.OutputQty, 0.0001)
			for i, bi := range bom.Items {
				wh := bi.SourceWarehouseID
				if wh == nil {
					wh = srcWH
				}
				woItems = append(woItems, model.ERPWorkOrderItem{
					LineNo:            i + 1,
					ItemID:            bi.ItemID,
					ItemSKU:           bi.ItemSKU,
					ItemName:          bi.ItemName,
					SourceWarehouseID: wh,
					UOM:               bi.UOM,
					RequiredQty:       mfgRound4(bi.Qty * (1.0 + bi.ScrapPct/100.0) * scale),
					UnitCost:          bi.UnitCost,
				})
			}
		}
	}

	woOps := make([]model.ERPWorkOrderOperation, 0)
	if bom != nil && len(bom.Operations) > 0 {
		scale := in.PlannedQty / math.Max(bom.OutputQty, 0.0001)
		for _, op := range bom.Operations {
			pMins := mfgRound2(op.TimeMins * scale)
			pCost := mfgRound4((pMins / 60.0) * op.HourlyRate)
			woOps = append(woOps, model.ERPWorkOrderOperation{
				Seq:                  op.Seq,
				OperationID:          op.OperationID,
				OperationName:        op.OperationName,
				WorkstationID:        op.WorkstationID,
				WorkstationName:      op.WorkstationName,
				PlannedTimeMins:      pMins,
				HourlyRate:           op.HourlyRate,
				PlannedOperatingCost: pCost,
				Status:               "pending",
			})
		}
	}

	if plannedCost == 0 {
		for _, it := range woItems {
			plannedCost += it.RequiredQty * it.UnitCost
		}
		for _, op := range woOps {
			plannedCost += op.PlannedOperatingCost
		}
		plannedCost = mfgRound4(plannedCost)
	}

	ownerID := in.OwnerID
	if ownerID == nil {
		ownerID = &userID
	}

	wo := &model.ERPWorkOrder{
		WONo:              woNo,
		BOMID:             in.BOMID,
		ItemID:            itemID,
		ItemSKU:           itemSKU,
		ItemName:          itemName,
		PlannedQty:        in.PlannedQty,
		UOM:               uom,
		TradeOrderID:      in.TradeOrderID,
		TradeOrderNo:      toNo,
		ProductionPlanID:  in.ProductionPlanID,
		ProjectID:         in.ProjectID,
		SourceWarehouseID: srcWH,
		WIPWarehouseID:    in.WIPWarehouseID,
		FGWarehouseID:     fgWH,
		SkipWIPTransfer:   in.SkipWIPTransfer,
		QCTemplateID:      qcTplID,
		PlannedStart:      in.PlannedStart,
		PlannedEnd:        in.PlannedEnd,
		PlannedCost:       plannedCost,
		Status:            "draft",
		OwnerID:           ownerID,
		Notes:             strings.TrimSpace(in.Notes),
		CustomFields:      in.CustomFields,
		Items:             woItems,
		Operations:        woOps,
		CreatedBy:         &userID,
	}

	created, err := s.repo.CreateWorkOrderTx(ctx, tx, wo)
	if err != nil {
		return nil, err
	}
	if created.TradeOrderID != nil && *created.TradeOrderID > 0 {
		s.recordLink(ctx, tx, "trade_order", *created.TradeOrderID, created.TradeOrderNo, "work_order", created.ID, created.WONo, userID)
	}
	if created.BOMID != nil && *created.BOMID > 0 {
		s.recordLink(ctx, tx, "bom", *created.BOMID, created.BOMNo, "work_order", created.ID, created.WONo, userID)
	}
	s.logActivity(ctx, tx, "work_order", created.ID, created.WONo, "status_change", fmt.Sprintf("新建生产工单 %s（计划 %.2f %s）", created.WONo, created.PlannedQty, created.UOM), userID, realUserID)
	return created, nil
}

func (s *ERPMfgQCService) UpdateWorkOrder(ctx context.Context, userID, realUserID, id int64, in *model.ERPWorkOrderInput) (*model.ERPWorkOrder, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "work_order", "write")
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	existing, err := s.repo.GetWorkOrder(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if existing.Status != "draft" && existing.Status != "not_started" {
		return nil, fmt.Errorf("%w: 仅草稿或未开工状态的工单允许修改", ErrERPInvalidInput)
	}
	toNo := strings.TrimSpace(in.TradeOrderNo)
	if toNo == "" && in.TradeOrderID != nil && *in.TradeOrderID > 0 {
		toNo = s.repo.LookupTradeOrderNo(ctx, tx, *in.TradeOrderID)
	}
	existing.BOMID = in.BOMID
	existing.ItemID = in.ItemID
	existing.ItemSKU = strings.TrimSpace(in.ItemSKU)
	existing.ItemName = strings.TrimSpace(in.ItemName)
	existing.PlannedQty = in.PlannedQty
	if strings.TrimSpace(in.UOM) != "" {
		existing.UOM = strings.TrimSpace(in.UOM)
	}
	existing.TradeOrderID = in.TradeOrderID
	existing.TradeOrderNo = toNo
	existing.ProjectID = in.ProjectID
	existing.SourceWarehouseID = in.SourceWarehouseID
	existing.WIPWarehouseID = in.WIPWarehouseID
	existing.FGWarehouseID = in.FGWarehouseID
	existing.SkipWIPTransfer = in.SkipWIPTransfer
	existing.QCTemplateID = in.QCTemplateID
	existing.PlannedStart = in.PlannedStart
	existing.PlannedEnd = in.PlannedEnd
	existing.OwnerID = in.OwnerID
	existing.Notes = strings.TrimSpace(in.Notes)
	if in.CustomFields != nil {
		existing.CustomFields = in.CustomFields
	}
	if len(in.Items) > 0 {
		existing.Items = make([]model.ERPWorkOrderItem, 0, len(in.Items))
		for i, it := range in.Items {
			existing.Items = append(existing.Items, model.ERPWorkOrderItem{
				LineNo:            i + 1,
				ItemID:            it.ItemID,
				ItemSKU:           strings.TrimSpace(it.ItemSKU),
				ItemName:          strings.TrimSpace(it.ItemName),
				SourceWarehouseID: it.SourceWarehouseID,
				UOM:               it.UOM,
				RequiredQty:       it.RequiredQty,
				UnitCost:          it.UnitCost,
			})
		}
	}
	updated, err := s.repo.UpdateWorkOrderTx(ctx, tx, existing)
	if err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "work_order", updated.ID, updated.WONo, "field_change", fmt.Sprintf("更新生产工单 %s", updated.WONo), userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	redactWorkOrderCost(updated, perm.CanViewCost)
	return updated, nil
}

func (s *ERPMfgQCService) DeleteWorkOrder(userID, id int64) error {
	if _, err := s.authorize(userID, model.ERPModuleManufacturing, "work_order", "delete"); err != nil {
		return err
	}
	return s.repo.DeleteWorkOrder(id)
}

func (s *ERPMfgQCService) StartWorkOrder(ctx context.Context, userID, realUserID, id int64) (*model.ERPWorkOrder, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "work_order", "submit")
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	wo, err := s.repo.GetWorkOrder(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if wo.Status == "completed" || wo.Status == "cancelled" {
		return nil, fmt.Errorf("%w: 已完工或已取消的工单不能开工", ErrERPInvalidInput)
	}

	nextStatus := "in_process"
	if err := s.repo.UpdateWorkOrderStateTx(ctx, tx, wo.ID, nextStatus, wo.TransferredQty, wo.ProducedQty, wo.ScrapQty, wo.ActualMaterialCost, true, false); err != nil {
		return nil, err
	}

	// Auto-create shopfloor Job Cards for any Work Order Operations if none exist yet
	if len(wo.Operations) > 0 {
		existingCards, _ := s.repo.ListJobCards(wo.ID, "")
		if len(existingCards) == 0 {
			for _, op := range wo.Operations {
				jcNo, err := s.nextDocNo(ctx, tx, "job_card", "JC")
				if err != nil {
					return nil, err
				}
				opIDCopy := op.ID
				_, err = s.repo.CreateJobCardTx(ctx, tx, &model.ERPJobCard{
					JobCardNo:            jcNo,
					WorkOrderID:          wo.ID,
					WorkOrderOperationID: &opIDCopy,
					OperationID:          op.OperationID,
					OperationName:        op.OperationName,
					WorkstationID:        op.WorkstationID,
					WorkstationName:      op.WorkstationName,
					PlannedQty:           wo.PlannedQty,
					HourlyRate:           op.HourlyRate,
					Status:               "open",
					CreatedBy:            &userID,
				})
				if err != nil {
					return nil, err
				}
			}
		}
	}

	s.logActivity(ctx, tx, "work_order", wo.ID, wo.WONo, "status_change", fmt.Sprintf("生产工单 %s 开工投入生产", wo.WONo), userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	out, err := s.repo.GetWorkOrder(ctx, nil, wo.ID)
	if err != nil {
		return nil, err
	}
	redactWorkOrderCost(out, perm.CanViewCost)
	return out, nil
}

// IssueWorkOrderMaterials executes transactional WMS stock posting (`mfg_issue`)
// moving raw materials from source warehouse -> WIP warehouse.
func (s *ERPMfgQCService) IssueWorkOrderMaterials(ctx context.Context, userID, realUserID, id int64, req *model.WorkOrderIssueMaterialsRequest) (*model.ERPWorkOrder, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "work_order", "submit")
	if err != nil {
		return nil, err
	}
	if req == nil {
		req = &model.WorkOrderIssueMaterialsRequest{}
	}

	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	wo, err := s.repo.GetWorkOrder(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if wo.Status == "completed" || wo.Status == "cancelled" {
		return nil, fmt.Errorf("%w: 已完工或已取消工单不可领料", ErrERPInvalidInput)
	}
	if wo.SkipWIPTransfer {
		return nil, fmt.Errorf("%w: 当前工单已启用一步跳过在制品仓模式，无需单独领料，请直接执行完工入库", ErrERPInvalidInput)
	}

	wipWH := wo.WIPWarehouseID
	if req.WIPWarehouseID != nil && *req.WIPWarehouseID > 0 {
		wipWH = req.WIPWarehouseID
	}
	if s.wms != nil && (wipWH == nil || *wipWH <= 0) {
		return nil, fmt.Errorf("%w: 请先指定工单的车间在制品仓 (wip_warehouse_id)", ErrERPInvalidInput)
	}

	postingAt := time.Now()
	if req.PostingAt != nil {
		postingAt = *req.PostingAt
	}

	// Build issue map by work_order_item_id or item_id
	reqByID := make(map[int64]model.WorkOrderIssueItemInput)
	reqByItemID := make(map[int64]model.WorkOrderIssueItemInput)
	for _, ri := range req.Items {
		if ri.WorkOrderItemID > 0 {
			reqByID[ri.WorkOrderItemID] = ri
		} else if ri.ItemID > 0 {
			reqByItemID[ri.ItemID] = ri
		}
	}

	issuedCount := 0
	minRatio := math.Inf(1)

	for _, it := range wo.Items {
		var issueQty float64
		srcWH := it.SourceWarehouseID
		if srcWH == nil {
			srcWH = wo.SourceWarehouseID
		}
		if req.SourceWarehouseID != nil && *req.SourceWarehouseID > 0 {
			srcWH = req.SourceWarehouseID
		}
		batchNo := ""

		if len(req.Items) > 0 {
			ri, ok := reqByID[it.ID]
			if !ok {
				ri, ok = reqByItemID[it.ItemID]
			}
			if !ok || ri.Qty <= 0 {
				if it.RequiredQty > 0 {
					r := it.TransferredQty / it.RequiredQty
					if r < minRatio {
						minRatio = r
					}
				}
				continue
			}
			issueQty = ri.Qty
			if ri.SourceWarehouseID != nil && *ri.SourceWarehouseID > 0 {
				srcWH = ri.SourceWarehouseID
			}
			batchNo = strings.TrimSpace(ri.BatchNo)
		} else {
			issueQty = mfgRound4(it.RequiredQty - it.TransferredQty)
			if issueQty <= 0 {
				if it.RequiredQty > 0 && 1.0 < minRatio {
					minRatio = 1.0
				}
				continue
			}
		}

		if s.wms != nil && it.ItemID > 0 {
			if srcWH == nil || *srcWH <= 0 {
				return nil, fmt.Errorf("%w: 物料 %s 缺少原料出库仓 (source_warehouse_id)", ErrERPInvalidInput, it.ItemSKU)
			}
			// Step 1: Outbound from source warehouse
			outRes, err := s.wms.PostStockMoveTx(ctx, tx, model.WMSStockMoveRequest{
				PostingAt:     postingAt,
				VoucherType:   "mfg_issue",
				VoucherID:     wo.ID,
				VoucherNo:     wo.WONo,
				ItemID:        it.ItemID,
				WarehouseID:   *srcWH,
				QtyDelta:      -issueQty,
				BatchNo:       batchNo,
				AllowNegative: req.AllowNegative,
				ProjectID:     wo.ProjectID,
				ActorID:       userID,
				Notes:         fmt.Sprintf("生产工单 %s 领料出库", wo.WONo),
			})
			if err != nil {
				return nil, fmt.Errorf("工单领料出库失败 (%s): %w", it.ItemSKU, err)
			}
			inRate := it.UnitCost
			if outRes != nil && outRes.ValuationRate > 0 {
				inRate = outRes.ValuationRate
			}
			// Step 2: Inbound to WIP warehouse
			_, err = s.wms.PostStockMoveTx(ctx, tx, model.WMSStockMoveRequest{
				PostingAt:     postingAt,
				VoucherType:   "mfg_issue",
				VoucherID:     wo.ID,
				VoucherNo:     wo.WONo,
				ItemID:        it.ItemID,
				WarehouseID:   *wipWH,
				QtyDelta:      issueQty,
				IncomingRate:  inRate,
				BatchNo:       batchNo,
				AllowNegative: true,
				ProjectID:     wo.ProjectID,
				ActorID:       userID,
				Notes:         fmt.Sprintf("生产工单 %s 领料入车间仓", wo.WONo),
			})
			if err != nil {
				return nil, fmt.Errorf("工单领料入 WIP 仓失败 (%s): %w", it.ItemSKU, err)
			}
		}

		newTransferred := mfgRound4(it.TransferredQty + issueQty)
		if err := s.repo.UpdateWorkOrderItemProgressTx(ctx, tx, it.ID, newTransferred, it.ConsumedQty, it.ActualCost); err != nil {
			return nil, err
		}
		if it.RequiredQty > 0 {
			r := newTransferred / it.RequiredQty
			if r < minRatio {
				minRatio = r
			}
		}
		issuedCount++
	}

	if issuedCount == 0 {
		return nil, fmt.Errorf("%w: 没有待领料的原料行（均已足额领料）", ErrERPInvalidInput)
	}

	transferredWOQty := wo.TransferredQty
	if !math.IsInf(minRatio, 1) {
		transferredWOQty = mfgRound4(math.Min(wo.PlannedQty, wo.PlannedQty*minRatio))
	}
	if err := s.repo.UpdateWorkOrderStateTx(ctx, tx, wo.ID, "in_process", transferredWOQty, wo.ProducedQty, wo.ScrapQty, wo.ActualMaterialCost, true, false); err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "work_order", wo.ID, wo.WONo, "status_change",
		fmt.Sprintf("生产领料完成（共 %d 项原料已调拨至车间在制品仓）", issuedCount), userID, realUserID)

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	out, err := s.repo.GetWorkOrder(ctx, nil, wo.ID)
	if err != nil {
		return nil, err
	}
	redactWorkOrderCost(out, perm.CanViewCost)
	return out, nil
}

// CompleteWorkOrder executes transactional WMS backflush + FG receipt (`mfg_receipt`).
// Supports both 2-step WIP mode (deducting from WIP warehouse) and 1-step mode
// (`skip_wip_transfer = true`, deducting raw materials directly from source warehouse).
func (s *ERPMfgQCService) CompleteWorkOrder(ctx context.Context, userID, realUserID, id int64, req *model.WorkOrderCompleteRequest) (*model.ERPWorkOrder, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "work_order", "submit")
	if err != nil {
		return nil, err
	}
	if req == nil {
		req = &model.WorkOrderCompleteRequest{}
	}

	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	wo, err := s.repo.GetWorkOrder(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if wo.Status == "completed" || wo.Status == "cancelled" {
		return nil, fmt.Errorf("%w: 工单已完工或已取消", ErrERPInvalidInput)
	}

	completedQty := req.CompletedQty
	if completedQty <= 0 {
		completedQty = mfgRound4(wo.PlannedQty - wo.ProducedQty)
	}
	if completedQty <= 0 {
		return nil, fmt.Errorf("%w: 完工数量必须大于 0", ErrERPInvalidInput)
	}
	if req.ScrapQty < 0 {
		return nil, fmt.Errorf("%w: 报废数量不能为负数", ErrERPInvalidInput)
	}
	if wo.ProducedQty+completedQty > wo.PlannedQty*1.10+0.0001 {
		return nil, fmt.Errorf("%w: 累计完工数量超过计划数量 10%% 容差上限", ErrERPInvalidInput)
	}

	fgWH := wo.FGWarehouseID
	if req.FGWarehouseID != nil && *req.FGWarehouseID > 0 {
		fgWH = req.FGWarehouseID
	}
	if s.wms != nil && wo.ItemID > 0 && (fgWH == nil || *fgWH <= 0) {
		return nil, fmt.Errorf("%w: 请指定成品入库仓 (fg_warehouse_id)", ErrERPInvalidInput)
	}

	postingAt := time.Now()
	if req.PostingAt != nil {
		postingAt = *req.PostingAt
	}

	ratio := (completedQty + req.ScrapQty) / math.Max(wo.PlannedQty, 0.0001)
	if ratio > 1.1 {
		ratio = 1.1
	}
	isFinalBatch := wo.ProducedQty+completedQty >= wo.PlannedQty-0.0001

	var batchMatCost float64
	for _, it := range wo.Items {
		remainingUnconsumed := mfgRound4(it.RequiredQty - it.ConsumedQty)
		if remainingUnconsumed <= 0 {
			continue
		}
		consumeQty := mfgRound4(it.RequiredQty * ratio)
		if isFinalBatch || consumeQty > remainingUnconsumed {
			consumeQty = remainingUnconsumed
		}
		if consumeQty <= 0 {
			continue
		}

		// Determine deduction warehouse: source warehouse in 1-step skip_wip_transfer mode, WIP warehouse otherwise
		var rmWH *int64
		if wo.SkipWIPTransfer {
			rmWH = it.SourceWarehouseID
			if rmWH == nil {
				rmWH = wo.SourceWarehouseID
			}
			if req.SourceWarehouseID != nil && *req.SourceWarehouseID > 0 {
				rmWH = req.SourceWarehouseID
			}
		} else {
			rmWH = wo.WIPWarehouseID
			if req.WIPWarehouseID != nil && *req.WIPWarehouseID > 0 {
				rmWH = req.WIPWarehouseID
			}
		}

		var itemBatchCost float64
		if s.wms != nil && it.ItemID > 0 {
			if rmWH == nil || *rmWH <= 0 {
				if wo.SkipWIPTransfer {
					return nil, fmt.Errorf("%w: 一步完工模式缺少原料仓 (source_warehouse_id)", ErrERPInvalidInput)
				}
				return nil, fmt.Errorf("%w: 缺少车间在制品仓 (wip_warehouse_id)", ErrERPInvalidInput)
			}
			res, err := s.wms.PostStockMoveTx(ctx, tx, model.WMSStockMoveRequest{
				PostingAt:     postingAt,
				VoucherType:   "mfg_receipt",
				VoucherID:     wo.ID,
				VoucherNo:     wo.WONo,
				ItemID:        it.ItemID,
				WarehouseID:   *rmWH,
				QtyDelta:      -consumeQty,
				AllowNegative: req.AllowNegative,
				ProjectID:     wo.ProjectID,
				ActorID:       userID,
				Notes:         fmt.Sprintf("生产工单 %s 完工倒冲扣料", wo.WONo),
			})
			if err != nil {
				return nil, fmt.Errorf("完工倒冲扣料失败 (%s): %w", it.ItemSKU, err)
			}
			if res != nil && math.Abs(res.StockValueDiff) > 0 {
				itemBatchCost = mfgRound4(math.Abs(res.StockValueDiff))
			} else if res != nil && res.ValuationRate > 0 {
				itemBatchCost = mfgRound4(consumeQty * res.ValuationRate)
			} else {
				itemBatchCost = mfgRound4(consumeQty * it.UnitCost)
			}
		} else {
			itemBatchCost = mfgRound4(consumeQty * it.UnitCost)
		}

		batchMatCost = mfgRound4(batchMatCost + itemBatchCost)
		newTransferred := it.TransferredQty
		if wo.SkipWIPTransfer {
			newTransferred = mfgRound4(math.Max(newTransferred, it.ConsumedQty+consumeQty))
		}
		if err := s.repo.UpdateWorkOrderItemProgressTx(ctx, tx, it.ID, newTransferred, mfgRound4(it.ConsumedQty+consumeQty), mfgRound4(it.ActualCost+itemBatchCost)); err != nil {
			return nil, err
		}
	}

	// Calculate finished good unit cost = (batch material cost + proportional operating cost) / completedQty
	totalOpCost := wo.ActualOperatingCost
	if totalOpCost <= 0 {
		for _, op := range wo.Operations {
			totalOpCost += op.PlannedOperatingCost
		}
	}
	batchOpCost := mfgRound4(totalOpCost * (completedQty / math.Max(wo.PlannedQty, 0.0001)))
	fgUnitCost := mfgRound4((batchMatCost + batchOpCost) / completedQty)

	if s.wms != nil && wo.ItemID > 0 {
		_, err := s.wms.PostStockMoveTx(ctx, tx, model.WMSStockMoveRequest{
			PostingAt:     postingAt,
			VoucherType:   "mfg_receipt",
			VoucherID:     wo.ID,
			VoucherNo:     wo.WONo,
			ItemID:        wo.ItemID,
			WarehouseID:   *fgWH,
			QtyDelta:      completedQty,
			IncomingRate:  fgUnitCost,
			BatchNo:       strings.TrimSpace(req.BatchNo),
			SerialNos:     req.SerialNos,
			AllowNegative: true,
			ProjectID:     wo.ProjectID,
			ActorID:       userID,
			Notes:         fmt.Sprintf("生产工单 %s 成品完工入库", wo.WONo),
		})
		if err != nil {
			return nil, fmt.Errorf("成品完工入库失败: %w", err)
		}
	}

	newProduced := mfgRound4(wo.ProducedQty + completedQty)
	newScrap := mfgRound4(wo.ScrapQty + req.ScrapQty)
	newMatCost := mfgRound4(wo.ActualMaterialCost + batchMatCost)
	newTransferred := wo.TransferredQty
	if wo.SkipWIPTransfer {
		newTransferred = mfgRound4(math.Max(newTransferred, newProduced))
	}

	nextStatus := "in_process"
	setEnd := false
	if newProduced >= wo.PlannedQty-0.0001 {
		nextStatus = "completed"
		setEnd = true
	}

	if err := s.repo.UpdateWorkOrderStateTx(ctx, tx, wo.ID, nextStatus, newTransferred, newProduced, newScrap, newMatCost, true, setEnd); err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "work_order", wo.ID, wo.WONo, "status_change",
		fmt.Sprintf("完工入库 %.2f %s（报废 %.2f），累计完工 %.2f/%.2f", completedQty, wo.UOM, req.ScrapQty, newProduced, wo.PlannedQty), userID, realUserID)

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	out, err := s.repo.GetWorkOrder(ctx, nil, wo.ID)
	if err != nil {
		return nil, err
	}
	redactWorkOrderCost(out, perm.CanViewCost)
	return out, nil
}

func (s *ERPMfgQCService) StopOrCancelWorkOrder(ctx context.Context, userID, realUserID, id int64, targetStatus string) (*model.ERPWorkOrder, error) {
	action := "write"
	if targetStatus == "cancelled" {
		action = "cancel"
	}
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "work_order", action)
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	wo, err := s.repo.GetWorkOrder(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if wo.Status == "completed" {
		return nil, fmt.Errorf("%w: 已完工工单无法取消或暂停", ErrERPInvalidInput)
	}
	if targetStatus == "cancelled" && s.wms != nil && (wo.TransferredQty > 0 || wo.ProducedQty > 0) {
		_ = s.wms.ReverseStockMoveTx(ctx, tx, "mfg_receipt", wo.ID, userID)
		_ = s.wms.ReverseStockMoveTx(ctx, tx, "mfg_issue", wo.ID, userID)
	}
	if err := s.repo.UpdateWorkOrderStateTx(ctx, tx, wo.ID, targetStatus, wo.TransferredQty, wo.ProducedQty, wo.ScrapQty, wo.ActualMaterialCost, false, false); err != nil {
		return nil, err
	}
	label := "已暂停"
	if targetStatus == "cancelled" {
		label = "已取消"
	}
	s.logActivity(ctx, tx, "work_order", wo.ID, wo.WONo, "status_change", fmt.Sprintf("生产工单 %s 状态变更为%s", wo.WONo, label), userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	out, err := s.repo.GetWorkOrder(ctx, nil, wo.ID)
	if err != nil {
		return nil, err
	}
	redactWorkOrderCost(out, perm.CanViewCost)
	return out, nil
}

// ============================================================================
// 5. Job Cards CRUD & Shopfloor Timers (Rolling Actual Cost Back to Work Order)
// ============================================================================

func (s *ERPMfgQCService) ListJobCards(userID, workOrderID int64, status string) ([]model.ERPJobCard, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "job_card", "read")
	if err != nil {
		return nil, err
	}
	list, err := s.repo.ListJobCards(workOrderID, status)
	if err != nil {
		return nil, err
	}
	for i := range list {
		redactJobCardCost(&list[i], perm.CanViewCost)
	}
	return list, nil
}

func (s *ERPMfgQCService) GetJobCard(ctx context.Context, userID, id int64) (*model.ERPJobCard, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "job_card", "read")
	if err != nil {
		return nil, err
	}
	jc, err := s.repo.GetJobCard(ctx, nil, id)
	if err != nil {
		return nil, err
	}
	redactJobCardCost(jc, perm.CanViewCost)
	return jc, nil
}

func (s *ERPMfgQCService) CreateJobCard(ctx context.Context, userID, realUserID int64, in *model.ERPJobCardInput) (*model.ERPJobCard, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "job_card", "create")
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	wo, err := s.repo.GetWorkOrder(ctx, tx, in.WorkOrderID)
	if err != nil {
		return nil, fmt.Errorf("未找到关联生产工单 #%d: %w", in.WorkOrderID, err)
	}
	jcNo, err := s.nextDocNo(ctx, tx, "job_card", "JC")
	if err != nil {
		return nil, err
	}

	opName := strings.TrimSpace(in.OperationName)
	wsID := in.WorkstationID
	wsName := strings.TrimSpace(in.WorkstationName)
	hourly := in.HourlyRate
	if in.OperationID != nil && *in.OperationID > 0 {
		if op, oErr := s.repo.GetOperation(*in.OperationID); oErr == nil && op != nil {
			if opName == "" {
				opName = op.Name
			}
			if wsID == nil {
				wsID = op.DefaultWorkstationID
			}
			if wsName == "" {
				wsName = op.DefaultWorkstationName
			}
			if hourly == 0 {
				hourly = op.DefaultHourlyRate
			}
		}
	}
	if wsID != nil && *wsID > 0 && (wsName == "" || hourly == 0) {
		if ws, wErr := s.repo.GetWorkstation(*wsID); wErr == nil && ws != nil {
			if wsName == "" {
				wsName = ws.Name
			}
			if hourly == 0 {
				hourly = ws.HourlyRate
			}
		}
	}
	plannedQty := in.PlannedQty
	if plannedQty <= 0 {
		plannedQty = wo.PlannedQty
	}

	created, err := s.repo.CreateJobCardTx(ctx, tx, &model.ERPJobCard{
		JobCardNo:            jcNo,
		WorkOrderID:          wo.ID,
		WorkOrderOperationID: in.WorkOrderOperationID,
		OperationID:          in.OperationID,
		OperationName:        opName,
		WorkstationID:        wsID,
		WorkstationName:      wsName,
		OperatorID:           in.OperatorID,
		PlannedQty:           plannedQty,
		HourlyRate:           hourly,
		Status:               "open",
		Notes:                strings.TrimSpace(in.Notes),
		CreatedBy:            &userID,
	})
	if err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "work_order", wo.ID, wo.WONo, "system", fmt.Sprintf("新建工序报工单 %s（%s）", created.JobCardNo, created.OperationName), userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	redactJobCardCost(created, perm.CanViewCost)
	return created, nil
}

func (s *ERPMfgQCService) UpdateJobCard(ctx context.Context, userID, id int64, in *model.ERPJobCardInput) (*model.ERPJobCard, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "job_card", "write")
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	existing, err := s.repo.GetJobCard(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	existing.OperationID = in.OperationID
	if strings.TrimSpace(in.OperationName) != "" {
		existing.OperationName = strings.TrimSpace(in.OperationName)
	}
	existing.WorkstationID = in.WorkstationID
	if strings.TrimSpace(in.WorkstationName) != "" {
		existing.WorkstationName = strings.TrimSpace(in.WorkstationName)
	}
	existing.OperatorID = in.OperatorID
	if in.PlannedQty > 0 {
		existing.PlannedQty = in.PlannedQty
	}
	if in.HourlyRate >= 0 {
		existing.HourlyRate = in.HourlyRate
	}
	existing.Notes = strings.TrimSpace(in.Notes)
	updated, err := s.repo.UpdateJobCardTx(ctx, tx, existing)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	redactJobCardCost(updated, perm.CanViewCost)
	return updated, nil
}

func (s *ERPMfgQCService) DeleteJobCard(userID, id int64) error {
	if _, err := s.authorize(userID, model.ERPModuleManufacturing, "job_card", "delete"); err != nil {
		return err
	}
	return s.repo.DeleteJobCard(id)
}

func (s *ERPMfgQCService) StartJobCardTimer(ctx context.Context, userID, realUserID, id int64, req *model.JobCardTimerActionRequest) (*model.ERPJobCard, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "job_card", "write")
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	jc, err := s.repo.GetJobCard(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if jc.Status == "completed" || jc.Status == "cancelled" {
		return nil, fmt.Errorf("%w: 已完工或已取消的工序单不可启动计时", ErrERPInvalidInput)
	}
	for _, lg := range jc.Logs {
		if lg.ToTime == nil {
			return nil, fmt.Errorf("%w: 当前工序单正在计时中，请先暂停或完工", ErrERPInvalidInput)
		}
	}
	opID := &userID
	notes := ""
	if req != nil {
		if req.OperatorID != nil && *req.OperatorID > 0 {
			opID = req.OperatorID
		}
		notes = strings.TrimSpace(req.Notes)
	}
	if err := s.repo.InsertJobCardLogTx(ctx, tx, &model.ERPJobCardLog{
		JobCardID:  jc.ID,
		OperatorID: opID,
		FromTime:   time.Now(),
		Notes:      notes,
	}); err != nil {
		return nil, err
	}
	out, err := s.repo.RecalcJobCardAndRollupWorkOrderTx(ctx, tx, jc.ID, "in_progress", true, false)
	if err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "work_order", jc.WorkOrderID, jc.WONo, "system", fmt.Sprintf("工序单 %s（%s）开始作业计时", jc.JobCardNo, jc.OperationName), userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	redactJobCardCost(out, perm.CanViewCost)
	return out, nil
}

func (s *ERPMfgQCService) PauseJobCardTimer(ctx context.Context, userID, realUserID, id int64, req *model.JobCardTimerActionRequest) (*model.ERPJobCard, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "job_card", "write")
	if err != nil {
		return nil, err
	}
	if req == nil {
		req = &model.JobCardTimerActionRequest{}
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	jc, err := s.repo.GetJobCard(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	closed, err := s.repo.CloseOpenJobCardLogTx(ctx, tx, jc.ID, time.Now(), req.DurationMins, req.CompletedQty, req.ScrapQty, strings.TrimSpace(req.Notes))
	if err != nil {
		return nil, err
	}
	if !closed {
		return nil, fmt.Errorf("%w: 当前工序单未处于计时中", ErrERPInvalidInput)
	}
	out, err := s.repo.RecalcJobCardAndRollupWorkOrderTx(ctx, tx, jc.ID, "paused", false, false)
	if err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "work_order", jc.WorkOrderID, jc.WONo, "system", fmt.Sprintf("工序单 %s 暂停计时，累计工时 %.1f 分钟", jc.JobCardNo, out.TotalTimeMins), userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	redactJobCardCost(out, perm.CanViewCost)
	return out, nil
}

func (s *ERPMfgQCService) CompleteJobCard(ctx context.Context, userID, realUserID, id int64, req *model.JobCardTimerActionRequest) (*model.ERPJobCard, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "job_card", "submit")
	if err != nil {
		return nil, err
	}
	if req == nil {
		req = &model.JobCardTimerActionRequest{}
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	jc, err := s.repo.GetJobCard(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if jc.Status == "completed" {
		redactJobCardCost(jc, perm.CanViewCost)
		return jc, nil
	}

	now := time.Now()
	closed, err := s.repo.CloseOpenJobCardLogTx(ctx, tx, jc.ID, now, req.DurationMins, req.CompletedQty, req.ScrapQty, strings.TrimSpace(req.Notes))
	if err != nil {
		return nil, err
	}
	// Support manual one-click reporting even when no live timer was started
	if !closed && (req.DurationMins > 0 || req.CompletedQty > 0 || req.ScrapQty > 0) {
		opID := &userID
		if req.OperatorID != nil && *req.OperatorID > 0 {
			opID = req.OperatorID
		}
		from := now.Add(-time.Duration(req.DurationMins * float64(time.Minute)))
		if err := s.repo.InsertJobCardLogTx(ctx, tx, &model.ERPJobCardLog{
			JobCardID:    jc.ID,
			OperatorID:   opID,
			FromTime:     from,
			ToTime:       &now,
			DurationMins: mfgRound2(req.DurationMins),
			CompletedQty: req.CompletedQty,
			ScrapQty:     req.ScrapQty,
			Notes:        strings.TrimSpace(req.Notes),
		}); err != nil {
			return nil, err
		}
	}

	out, err := s.repo.RecalcJobCardAndRollupWorkOrderTx(ctx, tx, jc.ID, "completed", true, true)
	if err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "work_order", jc.WorkOrderID, jc.WONo, "status_change",
		fmt.Sprintf("工序单 %s（%s）完工报工：工时 %.1f 分钟，合格 %.2f，实际加工费 %.2f", out.JobCardNo, out.OperationName, out.TotalTimeMins, out.CompletedQty, out.ActualCost),
		userID, realUserID)

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	redactJobCardCost(out, perm.CanViewCost)
	return out, nil
}

// ============================================================================
// 6. Subcontracting Orders & Receipts
// ============================================================================

func (s *ERPMfgQCService) ListSubcontractOrders(userID int64, status, search string) ([]model.ERPSubcontractOrder, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "subcontract_order", "read")
	if err != nil {
		return nil, err
	}
	list, err := s.repo.ListSubcontractOrders(status, search)
	if err != nil {
		return nil, err
	}
	for i := range list {
		redactSubcontractOrderCost(&list[i], perm.CanViewCost)
	}
	return list, nil
}

func (s *ERPMfgQCService) GetSubcontractOrder(ctx context.Context, userID, id int64) (*model.ERPSubcontractOrder, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "subcontract_order", "read")
	if err != nil {
		return nil, err
	}
	o, err := s.repo.GetSubcontractOrder(ctx, nil, id)
	if err != nil {
		return nil, err
	}
	redactSubcontractOrderCost(o, perm.CanViewCost)
	return o, nil
}

func (s *ERPMfgQCService) CreateSubcontractOrder(ctx context.Context, userID, realUserID int64, in *model.ERPSubcontractOrderInput) (*model.ERPSubcontractOrder, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "subcontract_order", "create")
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	scoNo, err := s.nextDocNo(ctx, tx, "subcontract_order", "SCO")
	if err != nil {
		return nil, err
	}
	order, err := s.buildSubcontractOrderModel(ctx, tx, scoNo, in, &userID)
	if err != nil {
		return nil, err
	}
	created, err := s.repo.CreateSubcontractOrderTx(ctx, tx, order)
	if err != nil {
		return nil, err
	}
	if created.TradeOrderID != nil && *created.TradeOrderID > 0 {
		toNo := s.repo.LookupTradeOrderNo(ctx, tx, *created.TradeOrderID)
		s.recordLink(ctx, tx, "trade_order", *created.TradeOrderID, toNo, "subcontract_order", created.ID, created.SCONo, userID)
	}
	s.logActivity(ctx, tx, "subcontract_order", created.ID, created.SCONo, "status_change", fmt.Sprintf("新建委外加工单 %s（委外商：%s）", created.SCONo, created.SupplierName), userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	redactSubcontractOrderCost(created, perm.CanViewCost)
	return created, nil
}

func (s *ERPMfgQCService) UpdateSubcontractOrder(ctx context.Context, userID, id int64, in *model.ERPSubcontractOrderInput) (*model.ERPSubcontractOrder, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "subcontract_order", "write")
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	existing, err := s.repo.GetSubcontractOrder(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if existing.Status != "draft" {
		return nil, fmt.Errorf("%w: 仅草稿状态委外加工单允许编辑", ErrERPInvalidInput)
	}
	order, err := s.buildSubcontractOrderModel(ctx, tx, existing.SCONo, in, nil)
	if err != nil {
		return nil, err
	}
	order.ID = id
	updated, err := s.repo.UpdateSubcontractOrderTx(ctx, tx, order)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	redactSubcontractOrderCost(updated, perm.CanViewCost)
	return updated, nil
}

func (s *ERPMfgQCService) DeleteSubcontractOrder(userID, id int64) error {
	if _, err := s.authorize(userID, model.ERPModuleManufacturing, "subcontract_order", "delete"); err != nil {
		return err
	}
	return s.repo.DeleteSubcontractOrder(id)
}

func (s *ERPMfgQCService) SubmitSubcontractOrder(ctx context.Context, userID, realUserID, id int64) (*model.ERPSubcontractOrder, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "subcontract_order", "submit")
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	o, err := s.repo.GetSubcontractOrder(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if o.Status != "draft" {
		redactSubcontractOrderCost(o, perm.CanViewCost)
		return o, nil
	}
	if err := s.repo.UpdateSubcontractOrderStatusTx(ctx, tx, o.ID, "open"); err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "subcontract_order", o.ID, o.SCONo, "status_change", fmt.Sprintf("提交委外加工单 %s", o.SCONo), userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	out, err := s.repo.GetSubcontractOrder(ctx, nil, o.ID)
	if err != nil {
		return nil, err
	}
	redactSubcontractOrderCost(out, perm.CanViewCost)
	return out, nil
}

func (s *ERPMfgQCService) buildSubcontractOrderModel(ctx context.Context, tx *sql.Tx, scoNo string, in *model.ERPSubcontractOrderInput, createdBy *int64) (*model.ERPSubcontractOrder, error) {
	supName := strings.TrimSpace(in.SupplierName)
	if supName == "" && in.SupplierID != nil && *in.SupplierID > 0 {
		supName = s.repo.LookupSupplierName(ctx, tx, *in.SupplierID)
	}
	orderDate := strings.TrimSpace(in.OrderDate)
	if orderDate == "" {
		orderDate = time.Now().Format("2006-01-02")
	}

	items := make([]model.ERPSubcontractOrderItem, 0, len(in.Items))
	supplied := make([]model.ERPSubcontractSuppliedItem, 0)
	var totalQty, totalService, totalRM float64
	for _, it := range in.Items {
		totalQty += it.Qty
	}

	for i, it := range in.Items {
		uom := strings.TrimSpace(it.UOM)
		if uom == "" {
			uom = "PCS"
		}
		var bom *model.ERPBOM
		if it.BOMID != nil && *it.BOMID > 0 {
			bom, _ = s.repo.GetBOM(ctx, tx, *it.BOMID)
		} else {
			bom, _ = s.repo.FindDefaultBOMForItem(ctx, tx, it.ItemID, it.ItemSKU)
		}
		var rmUnit float64
		bomID := it.BOMID
		itemSKU := strings.TrimSpace(it.ItemSKU)
		itemName := strings.TrimSpace(it.ItemName)

		if bom != nil {
			bID := bom.ID
			bomID = &bID
			if itemSKU == "" {
				itemSKU = bom.ItemSKU
			}
			if itemName == "" {
				itemName = bom.ItemName
			}
			if len(in.SuppliedItems) == 0 {
				rows, hasCycle, eErr := s.repo.ExplodeBOMRecursiveCTE(ctx, tx, bom.ID)
				if eErr == nil && len(rows) > 0 {
					exp, expErr := BuildBOMExplosionFromCTERows(bom, it.Qty, rows, hasCycle)
					if expErr != nil {
						return nil, expErr
					}
					for _, leaf := range exp.LeafRequirements {
						wh := leaf.SourceWarehouseID
						if wh == nil {
							wh = in.SourceWarehouseID
						}
						supplied = append(supplied, model.ERPSubcontractSuppliedItem{
							FGItemID:          it.ItemID,
							RMItemID:          leaf.ItemID,
							RMItemSKU:         leaf.ItemSKU,
							RMItemName:        leaf.ItemName,
							UOM:               leaf.UOM,
							SourceWarehouseID: wh,
							RequiredQty:       leaf.RequiredQty,
							UnitCost:          leaf.UnitCost,
						})
					}
					if it.Qty > 0 {
						rmUnit = mfgRound4(exp.TotalMaterialCost / it.Qty)
					}
				} else if bom.OutputQty > 0 {
					rmUnit = mfgRound4(bom.RawMaterialCost / bom.OutputQty)
				}
			}
		}

		var addUnit float64
		if totalQty > 0 && in.AdditionalCost > 0 {
			addUnit = mfgRound4(in.AdditionalCost / totalQty)
		}
		totalUnit := mfgRound4(rmUnit + it.ServiceUnitCost + addUnit)
		totalService = mfgRound4(totalService + it.ServiceUnitCost*it.Qty)
		totalRM = mfgRound4(totalRM + rmUnit*it.Qty)

		items = append(items, model.ERPSubcontractOrderItem{
			LineNo:             i + 1,
			ItemID:             it.ItemID,
			ItemSKU:            itemSKU,
			ItemName:           itemName,
			BOMID:              bomID,
			Qty:                it.Qty,
			UOM:                uom,
			ServiceUnitCost:    mfgRound4(it.ServiceUnitCost),
			RMUnitCost:         rmUnit,
			AdditionalUnitCost: addUnit,
			TotalUnitCost:      totalUnit,
		})
	}

	if len(in.SuppliedItems) > 0 {
		totalRM = 0
		for _, sp := range in.SuppliedItems {
			wh := sp.SourceWarehouseID
			if wh == nil {
				wh = in.SourceWarehouseID
			}
			u := strings.TrimSpace(sp.UOM)
			if u == "" {
				u = "PCS"
			}
			supplied = append(supplied, model.ERPSubcontractSuppliedItem{
				FGItemID:          sp.FGItemID,
				RMItemID:          sp.RMItemID,
				RMItemSKU:         strings.TrimSpace(sp.RMItemSKU),
				RMItemName:        strings.TrimSpace(sp.RMItemName),
				UOM:               u,
				SourceWarehouseID: wh,
				RequiredQty:       mfgRound4(sp.RequiredQty),
				UnitCost:          mfgRound4(sp.UnitCost),
			})
			totalRM = mfgRound4(totalRM + sp.RequiredQty*sp.UnitCost)
		}
	}

	return &model.ERPSubcontractOrder{
		SCONo:               scoNo,
		SupplierID:          in.SupplierID,
		SupplierName:        supName,
		PurchaseOrderID:     in.PurchaseOrderID,
		TradeOrderID:        in.TradeOrderID,
		SourceWarehouseID:   in.SourceWarehouseID,
		SupplierWarehouseID: in.SupplierWarehouseID,
		TargetWarehouseID:   in.TargetWarehouseID,
		OrderDate:           orderDate,
		RequiredDate:        in.RequiredDate,
		TotalServiceCost:    totalService,
		TotalRMCost:         totalRM,
		AdditionalCost:      mfgRound4(math.Max(0, in.AdditionalCost)),
		TotalCost:           mfgRound4(totalRM + totalService + math.Max(0, in.AdditionalCost)),
		Status:              "draft",
		Notes:               strings.TrimSpace(in.Notes),
		Items:               items,
		SuppliedItems:       supplied,
		CreatedBy:           createdBy,
	}, nil
}

// IssueSubcontractMaterials transfers raw materials from our warehouse to the
// supplier's subcontractor virtual warehouse via WMSStockPoster.
func (s *ERPMfgQCService) IssueSubcontractMaterials(ctx context.Context, userID, realUserID, id int64, req *model.SubcontractIssueMaterialsRequest) (*model.ERPSubcontractOrder, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "subcontract_order", "submit")
	if err != nil {
		return nil, err
	}
	if req == nil {
		req = &model.SubcontractIssueMaterialsRequest{}
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	sco, err := s.repo.GetSubcontractOrder(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if sco.Status == "completed" || sco.Status == "cancelled" || sco.Status == "closed" {
		return nil, fmt.Errorf("%w: 当前状态的委外加工单不可发料", ErrERPInvalidInput)
	}

	supWH := sco.SupplierWarehouseID
	if req.SupplierWarehouseID != nil && *req.SupplierWarehouseID > 0 {
		supWH = req.SupplierWarehouseID
	}
	if s.wms != nil && (supWH == nil || *supWH <= 0) {
		return nil, fmt.Errorf("%w: 请先指定委外商虚拟仓 (supplier_warehouse_id)", ErrERPInvalidInput)
	}

	postingAt := time.Now()
	if req.PostingAt != nil {
		postingAt = *req.PostingAt
	}

	reqMap := make(map[int64]model.SubcontractIssueItemInput)
	for _, ri := range req.Items {
		if ri.SuppliedItemID > 0 {
			reqMap[ri.SuppliedItemID] = ri
		}
	}

	issuedCount := 0
	allTransferred := true

	for _, sp := range sco.SuppliedItems {
		var issueQty float64
		srcWH := sp.SourceWarehouseID
		if srcWH == nil {
			srcWH = sco.SourceWarehouseID
		}
		if req.SourceWarehouseID != nil && *req.SourceWarehouseID > 0 {
			srcWH = req.SourceWarehouseID
		}

		if len(req.Items) > 0 {
			ri, ok := reqMap[sp.ID]
			if !ok || ri.Qty <= 0 {
				if sp.SuppliedQty < sp.RequiredQty-0.0001 {
					allTransferred = false
				}
				continue
			}
			issueQty = ri.Qty
			if ri.SourceWarehouseID != nil && *ri.SourceWarehouseID > 0 {
				srcWH = ri.SourceWarehouseID
			}
		} else {
			issueQty = mfgRound4(sp.RequiredQty - sp.SuppliedQty)
			if issueQty <= 0 {
				continue
			}
		}

		unitCost := sp.UnitCost
		if s.wms != nil && sp.RMItemID > 0 {
			if srcWH == nil || *srcWH <= 0 {
				return nil, fmt.Errorf("%w: 原料 %s 缺少发料源仓 (source_warehouse_id)", ErrERPInvalidInput, sp.RMItemSKU)
			}
			outRes, err := s.wms.PostStockMoveTx(ctx, tx, model.WMSStockMoveRequest{
				PostingAt:     postingAt,
				VoucherType:   "send_to_subcontractor",
				VoucherID:     sco.ID,
				VoucherNo:     sco.SCONo,
				ItemID:        sp.RMItemID,
				WarehouseID:   *srcWH,
				QtyDelta:      -issueQty,
				AllowNegative: req.AllowNegative,
				ActorID:       userID,
				Notes:         fmt.Sprintf("委外单 %s 发料出库", sco.SCONo),
			})
			if err != nil {
				return nil, fmt.Errorf("委外发料出库失败 (%s): %w", sp.RMItemSKU, err)
			}
			if outRes != nil && outRes.ValuationRate > 0 {
				unitCost = outRes.ValuationRate
			}
			_, err = s.wms.PostStockMoveTx(ctx, tx, model.WMSStockMoveRequest{
				PostingAt:     postingAt,
				VoucherType:   "send_to_subcontractor",
				VoucherID:     sco.ID,
				VoucherNo:     sco.SCONo,
				ItemID:        sp.RMItemID,
				WarehouseID:   *supWH,
				QtyDelta:      issueQty,
				IncomingRate:  unitCost,
				AllowNegative: true,
				ActorID:       userID,
				Notes:         fmt.Sprintf("委外单 %s 发料入委外商仓", sco.SCONo),
			})
			if err != nil {
				return nil, fmt.Errorf("委外发料入委外仓失败 (%s): %w", sp.RMItemSKU, err)
			}
		}

		newSupplied := mfgRound4(sp.SuppliedQty + issueQty)
		if newSupplied < sp.RequiredQty-0.0001 {
			allTransferred = false
		}
		if err := s.repo.UpdateSubcontractSuppliedItemTx(ctx, tx, sp.ID, newSupplied, sp.ConsumedQty, unitCost); err != nil {
			return nil, err
		}
		issuedCount++
	}

	if issuedCount == 0 {
		return nil, fmt.Errorf("%w: 没有待发料的委外原材料", ErrERPInvalidInput)
	}

	nextStatus := "partial_material_transferred"
	if allTransferred {
		nextStatus = "material_transferred"
	}
	if err := s.repo.UpdateSubcontractOrderStatusTx(ctx, tx, sco.ID, nextStatus); err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "subcontract_order", sco.ID, sco.SCONo, "status_change",
		fmt.Sprintf("委外发料完成：共发料 %d 项原料至委外商虚拟仓", issuedCount), userID, realUserID)

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	out, err := s.repo.GetSubcontractOrder(ctx, nil, sco.ID)
	if err != nil {
		return nil, err
	}
	redactSubcontractOrderCost(out, perm.CanViewCost)
	return out, nil
}

func (s *ERPMfgQCService) ListSubcontractReceipts(userID, scoID int64) ([]model.ERPSubcontractReceipt, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "subcontract_receipt", "read")
	if err != nil {
		return nil, err
	}
	list, err := s.repo.ListSubcontractReceipts(scoID)
	if err != nil {
		return nil, err
	}
	for i := range list {
		redactSubcontractReceiptCost(&list[i], perm.CanViewCost)
	}
	return list, nil
}

func (s *ERPMfgQCService) GetSubcontractReceipt(ctx context.Context, userID, id int64) (*model.ERPSubcontractReceipt, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "subcontract_receipt", "read")
	if err != nil {
		return nil, err
	}
	rc, err := s.repo.GetSubcontractReceipt(ctx, nil, id)
	if err != nil {
		return nil, err
	}
	redactSubcontractReceiptCost(rc, perm.CanViewCost)
	return rc, nil
}

func (s *ERPMfgQCService) CreateSubcontractReceipt(ctx context.Context, userID, realUserID int64, in *model.ERPSubcontractReceiptInput) (*model.ERPSubcontractReceipt, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "subcontract_receipt", "create")
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	sco, err := s.repo.GetSubcontractOrder(ctx, tx, in.SubcontractOrderID)
	if err != nil {
		return nil, fmt.Errorf("未找到委外加工单 #%d: %w", in.SubcontractOrderID, err)
	}
	rcNo, err := s.nextDocNo(ctx, tx, "subcontract_receipt", "SCR")
	if err != nil {
		return nil, err
	}
	postingAt := time.Now()
	if in.PostingAt != nil {
		postingAt = *in.PostingAt
	}
	supWH := in.SupplierWarehouseID
	if supWH == nil {
		supWH = sco.SupplierWarehouseID
	}
	tgtWH := in.TargetWarehouseID
	if tgtWH == nil {
		tgtWH = sco.TargetWarehouseID
	}

	scoItemByID := make(map[int64]model.ERPSubcontractOrderItem)
	for _, si := range sco.Items {
		scoItemByID[si.ID] = si
	}

	items := make([]model.ERPSubcontractReceiptItem, 0, len(in.Items))
	for _, it := range in.Items {
		if it.AcceptedQty < 0 || it.RejectedQty < 0 || (it.AcceptedQty+it.RejectedQty) <= 0 {
			return nil, fmt.Errorf("%w: 合格入库数与拒收数之和必须大于 0", ErrERPInvalidInput)
		}
		itemID := it.ItemID
		sku := strings.TrimSpace(it.ItemSKU)
		name := strings.TrimSpace(it.ItemName)
		bomID := it.BOMID
		svcUnit := it.ServiceUnitCost
		if it.SubcontractOrderItemID != nil {
			if si, ok := scoItemByID[*it.SubcontractOrderItemID]; ok {
				if itemID <= 0 {
					itemID = si.ItemID
				}
				if sku == "" {
					sku = si.ItemSKU
				}
				if name == "" {
					name = si.ItemName
				}
				if bomID == nil {
					bomID = si.BOMID
				}
				if svcUnit == 0 {
					svcUnit = si.ServiceUnitCost
				}
			}
		}
		items = append(items, model.ERPSubcontractReceiptItem{
			SubcontractOrderItemID: it.SubcontractOrderItemID,
			ItemID:                 itemID,
			ItemSKU:                sku,
			ItemName:               name,
			BOMID:                  bomID,
			ReceivedQty:            mfgRound4(it.AcceptedQty + it.RejectedQty),
			AcceptedQty:            mfgRound4(it.AcceptedQty),
			RejectedQty:            mfgRound4(it.RejectedQty),
			ProcessLossQty:         mfgRound4(math.Max(0, it.ProcessLossQty)),
			ServiceUnitCost:        mfgRound4(svcUnit),
			QCInspectionID:         it.QCInspectionID,
		})
	}

	rc, err := s.repo.CreateSubcontractReceiptTx(ctx, tx, &model.ERPSubcontractReceipt{
		ReceiptNo:           rcNo,
		SubcontractOrderID:  sco.ID,
		SupplierID:          sco.SupplierID,
		SupplierName:        sco.SupplierName,
		SupplierWarehouseID: supWH,
		TargetWarehouseID:   tgtWH,
		RejectedWarehouseID: in.RejectedWarehouseID,
		PostingAt:           postingAt,
		AdditionalCost:      mfgRound4(math.Max(0, in.AdditionalCost)),
		Status:              "draft",
		Notes:               strings.TrimSpace(in.Notes),
		Items:               items,
		CreatedBy:           &userID,
	})
	if err != nil {
		return nil, err
	}

	if in.AutoSubmit {
		rc, err = s.submitSubcontractReceiptInsideTx(ctx, tx, userID, realUserID, rc, in.AllowNegative)
		if err != nil {
			return nil, err
		}
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	redactSubcontractReceiptCost(rc, perm.CanViewCost)
	return rc, nil
}

func (s *ERPMfgQCService) SubmitSubcontractReceipt(ctx context.Context, userID, realUserID, id int64, allowNegative bool) (*model.ERPSubcontractReceipt, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "subcontract_receipt", "submit")
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	rc, err := s.repo.GetSubcontractReceipt(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if rc.Status == "submitted" {
		redactSubcontractReceiptCost(rc, perm.CanViewCost)
		return rc, nil
	}
	out, err := s.submitSubcontractReceiptInsideTx(ctx, tx, userID, realUserID, rc, allowNegative)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	redactSubcontractReceiptCost(out, perm.CanViewCost)
	return out, nil
}

// submitSubcontractReceiptInsideTx backflushes raw materials from the supplier's
// subcontractor warehouse and posts finished goods inbound at RM + Service + Additional valuation.
func (s *ERPMfgQCService) submitSubcontractReceiptInsideTx(
	ctx context.Context, tx *sql.Tx, userID, realUserID int64, rc *model.ERPSubcontractReceipt, allowNegative bool,
) (*model.ERPSubcontractReceipt, error) {
	sco, err := s.repo.GetSubcontractOrder(ctx, tx, rc.SubcontractOrderID)
	if err != nil {
		return nil, err
	}
	if s.wms != nil {
		if rc.SupplierWarehouseID == nil || *rc.SupplierWarehouseID <= 0 {
			return nil, fmt.Errorf("%w: 缺少委外商虚拟仓 (supplier_warehouse_id)", ErrERPInvalidInput)
		}
		if rc.TargetWarehouseID == nil || *rc.TargetWarehouseID <= 0 {
			return nil, fmt.Errorf("%w: 缺少成品入库目标仓 (target_warehouse_id)", ErrERPInvalidInput)
		}
	}

	var totalAccepted float64
	for _, it := range rc.Items {
		totalAccepted += it.AcceptedQty
	}

	// Build map of SCO items for proportional backflush ratio
	scoItemByID := make(map[int64]*model.ERPSubcontractOrderItem)
	scoItemByFG := make(map[int64]*model.ERPSubcontractOrderItem)
	for i := range sco.Items {
		scoItemByID[sco.Items[i].ID] = &sco.Items[i]
		scoItemByFG[sco.Items[i].ItemID] = &sco.Items[i]
	}

	var grandRM, grandService, grandFG float64

	for i := range rc.Items {
		it := &rc.Items[i]
		var scoItem *model.ERPSubcontractOrderItem
		if it.SubcontractOrderItemID != nil {
			scoItem = scoItemByID[*it.SubcontractOrderItemID]
		}
		if scoItem == nil {
			scoItem = scoItemByFG[it.ItemID]
		}
		orderQty := it.AcceptedQty + it.RejectedQty
		if scoItem != nil && scoItem.Qty > 0 {
			orderQty = scoItem.Qty
		}
		consumeRatio := (it.AcceptedQty + it.RejectedQty + it.ProcessLossQty) / math.Max(orderQty, 0.0001)

		// Backflush supplied raw materials from supplier_warehouse_id
		var itemRMCost float64
		for j := range sco.SuppliedItems {
			sp := &sco.SuppliedItems[j]
			if sp.FGItemID > 0 && it.ItemID > 0 && sp.FGItemID != it.ItemID {
				continue
			}
			backflushQty := mfgRound4(sp.RequiredQty * consumeRatio)
			if backflushQty <= 0 {
				continue
			}
			var rmCost float64
			if s.wms != nil && sp.RMItemID > 0 {
				res, err := s.wms.PostStockMoveTx(ctx, tx, model.WMSStockMoveRequest{
					PostingAt:     rc.PostingAt,
					VoucherType:   "subcontract_receipt",
					VoucherID:     rc.ID,
					VoucherNo:     rc.ReceiptNo,
					ItemID:        sp.RMItemID,
					WarehouseID:   *rc.SupplierWarehouseID,
					QtyDelta:      -backflushQty,
					AllowNegative: allowNegative,
					ActorID:       userID,
					Notes:         fmt.Sprintf("委外入库 %s 自动倒冲委外仓原料", rc.ReceiptNo),
				})
				if err != nil {
					return nil, fmt.Errorf("委外原料倒冲失败 (%s): %w", sp.RMItemSKU, err)
				}
				if res != nil && math.Abs(res.StockValueDiff) > 0 {
					rmCost = mfgRound4(math.Abs(res.StockValueDiff))
				} else if res != nil && res.ValuationRate > 0 {
					rmCost = mfgRound4(backflushQty * res.ValuationRate)
				} else {
					rmCost = mfgRound4(backflushQty * sp.UnitCost)
				}
			} else {
				rmCost = mfgRound4(backflushQty * sp.UnitCost)
			}
			itemRMCost = mfgRound4(itemRMCost + rmCost)
			sp.ConsumedQty = mfgRound4(sp.ConsumedQty + backflushQty)
			if err := s.repo.UpdateSubcontractSuppliedItemTx(ctx, tx, sp.ID, sp.SuppliedQty, sp.ConsumedQty, sp.UnitCost); err != nil {
				return nil, err
			}
		}

		// Allocate additional cost proportionally across accepted qty
		var allocAddCost float64
		if totalAccepted > 0 && rc.AdditionalCost > 0 {
			allocAddCost = mfgRound4(rc.AdditionalCost * (it.AcceptedQty / totalAccepted))
		}
		rmUnit, addUnit, totalUnit := ComputeSubcontractUnitValuation(itemRMCost, it.ServiceUnitCost, allocAddCost, it.AcceptedQty)
		it.RMUnitCost = rmUnit
		it.AdditionalUnitCost = addUnit
		it.TotalUnitCost = totalUnit

		// Post finished goods inbound into target warehouse
		if s.wms != nil && it.ItemID > 0 && it.AcceptedQty > 0 {
			_, err := s.wms.PostStockMoveTx(ctx, tx, model.WMSStockMoveRequest{
				PostingAt:     rc.PostingAt,
				VoucherType:   "subcontract_receipt",
				VoucherID:     rc.ID,
				VoucherNo:     rc.ReceiptNo,
				ItemID:        it.ItemID,
				WarehouseID:   *rc.TargetWarehouseID,
				QtyDelta:      it.AcceptedQty,
				IncomingRate:  it.TotalUnitCost,
				AllowNegative: true,
				ActorID:       userID,
				Notes:         fmt.Sprintf("委外入库 %s 成品合格入库（原料+加工+附加费）", rc.ReceiptNo),
			})
			if err != nil {
				return nil, fmt.Errorf("委外成品入库失败 (%s): %w", it.ItemSKU, err)
			}
		}
		if s.wms != nil && it.ItemID > 0 && it.RejectedQty > 0 && rc.RejectedWarehouseID != nil && *rc.RejectedWarehouseID > 0 {
			_, err := s.wms.PostStockMoveTx(ctx, tx, model.WMSStockMoveRequest{
				PostingAt:     rc.PostingAt,
				VoucherType:   "subcontract_receipt",
				VoucherID:     rc.ID,
				VoucherNo:     rc.ReceiptNo,
				ItemID:        it.ItemID,
				WarehouseID:   *rc.RejectedWarehouseID,
				QtyDelta:      it.RejectedQty,
				IncomingRate:  it.RMUnitCost,
				AllowNegative: true,
				ActorID:       userID,
				Notes:         fmt.Sprintf("委外入库 %s 不良品入拒收仓", rc.ReceiptNo),
			})
			if err != nil {
				return nil, fmt.Errorf("委外不良品入拒收仓失败 (%s): %w", it.ItemSKU, err)
			}
		}

		grandRM = mfgRound4(grandRM + itemRMCost)
		grandService = mfgRound4(grandService + it.ServiceUnitCost*it.AcceptedQty)
		grandFG = mfgRound4(grandFG + it.TotalUnitCost*it.AcceptedQty)

		if scoItem != nil {
			scoItem.ReceivedQty = mfgRound4(scoItem.ReceivedQty + it.AcceptedQty)
			if err := s.repo.UpdateSubcontractOrderItemReceiptTx(ctx, tx, scoItem.ID, scoItem.ReceivedQty, rmUnit, addUnit, totalUnit); err != nil {
				return nil, err
			}
		}
	}

	rc.TotalRMCost = grandRM
	rc.TotalServiceCost = grandService
	rc.TotalFGValue = grandFG
	if err := s.repo.FinalizeSubcontractReceiptTx(ctx, tx, rc); err != nil {
		return nil, err
	}

	allReceived := true
	for _, si := range sco.Items {
		if si.ReceivedQty < si.Qty-0.0001 {
			allReceived = false
			break
		}
	}
	scoStatus := "partially_received"
	if allReceived {
		scoStatus = "completed"
	}
	if err := s.repo.UpdateSubcontractOrderStatusTx(ctx, tx, sco.ID, scoStatus); err != nil {
		return nil, err
	}
	s.recordLink(ctx, tx, "subcontract_order", sco.ID, sco.SCONo, "subcontract_receipt", rc.ID, rc.ReceiptNo, userID)
	s.logActivity(ctx, tx, "subcontract_order", sco.ID, sco.SCONo, "status_change",
		fmt.Sprintf("委外入库 %s 提交完成（成品入库金额 %.2f）", rc.ReceiptNo, rc.TotalFGValue), userID, realUserID)

	return s.repo.GetSubcontractReceipt(ctx, tx, rc.ID)
}

// ============================================================================
// 7. Manufacturing Dashboard
// ============================================================================

func (s *ERPMfgQCService) GetMfgDashboard(ctx context.Context, userID int64) (*model.ERPMfgDashboard, error) {
	perm, err := s.authorize(userID, model.ERPModuleManufacturing, "*", "read")
	if err != nil {
		return nil, err
	}
	dash, err := s.repo.GetMfgDashboard(ctx)
	if err != nil {
		return nil, err
	}
	dash.CostVisible = perm.CanViewCost
	if !perm.CanViewCost {
		dash.WIPValue = 0
		for i := range dash.RecentWorkOrders {
			redactWorkOrderCost(&dash.RecentWorkOrders[i], false)
		}
	}
	return dash, nil
}

// ============================================================================
// 8. Quality Control: Templates, Inspections (+ Auto-Evaluate Submit), NCR/CAPA, Dashboard
// ============================================================================

func (s *ERPMfgQCService) ListQCTemplates(userID int64, inspectionType, search string) ([]model.ERPQCTemplate, error) {
	if _, err := s.authorize(userID, model.ERPModuleQuality, "qc_template", "read"); err != nil {
		return nil, err
	}
	return s.repo.ListQCTemplates(inspectionType, search)
}

func (s *ERPMfgQCService) CreateQCTemplate(userID int64, in *model.ERPQCTemplateInput) (*model.ERPQCTemplate, error) {
	if _, err := s.authorize(userID, model.ERPModuleQuality, "qc_template", "create"); err != nil {
		return nil, err
	}
	tpl := buildQCTemplateModel(in, &userID)
	return s.repo.CreateQCTemplate(tpl)
}

func (s *ERPMfgQCService) UpdateQCTemplate(userID, id int64, in *model.ERPQCTemplateInput) (*model.ERPQCTemplate, error) {
	if _, err := s.authorize(userID, model.ERPModuleQuality, "qc_template", "write"); err != nil {
		return nil, err
	}
	tpl := buildQCTemplateModel(in, nil)
	return s.repo.UpdateQCTemplate(id, tpl)
}

func (s *ERPMfgQCService) DeleteQCTemplate(userID, id int64) error {
	if _, err := s.authorize(userID, model.ERPModuleQuality, "qc_template", "delete"); err != nil {
		return err
	}
	return s.repo.DeleteQCTemplate(id)
}

func buildQCTemplateModel(in *model.ERPQCTemplateInput, createdBy *int64) *model.ERPQCTemplate {
	iType := strings.ToLower(strings.TrimSpace(in.InspectionType))
	if iType == "" {
		iType = "iqc"
	}
	sampleSize := in.DefaultSampleSize
	if sampleSize < 1 {
		sampleSize = 5
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	params := make([]model.ERPQCTemplateParam, 0, len(in.Params))
	for i, p := range in.Params {
		seq := p.Seq
		if seq <= 0 {
			seq = (i + 1) * 10
		}
		pt := strings.ToLower(strings.TrimSpace(p.ParamType))
		if pt == "" {
			pt = "pass_fail"
		}
		params = append(params, model.ERPQCTemplateParam{
			Seq:         seq,
			ParamName:   strings.TrimSpace(p.ParamName),
			ParamType:   pt,
			MinValue:    p.MinValue,
			MaxValue:    p.MaxValue,
			TargetValue: strings.TrimSpace(p.TargetValue),
			Unit:        strings.TrimSpace(p.Unit),
			IsCritical:  p.IsCritical,
			MethodNotes: strings.TrimSpace(p.MethodNotes),
		})
	}
	return &model.ERPQCTemplate{
		Code:              strings.ToUpper(strings.TrimSpace(in.Code)),
		Name:              strings.TrimSpace(in.Name),
		InspectionType:    iType,
		DefaultSampleSize: sampleSize,
		Description:       strings.TrimSpace(in.Description),
		Enabled:           enabled,
		Params:            params,
		CreatedBy:         createdBy,
	}
}

func (s *ERPMfgQCService) ListQCInspections(userID int64, filter model.ERPQCInspectionFilter) ([]model.ERPQCInspection, error) {
	if _, err := s.authorize(userID, model.ERPModuleQuality, "qc_inspection", "read"); err != nil {
		return nil, err
	}
	return s.repo.ListQCInspections(filter)
}

func (s *ERPMfgQCService) GetQCInspection(ctx context.Context, userID, id int64) (*model.ERPQCInspection, error) {
	if _, err := s.authorize(userID, model.ERPModuleQuality, "qc_inspection", "read"); err != nil {
		return nil, err
	}
	return s.repo.GetQCInspection(ctx, nil, id)
}

func (s *ERPMfgQCService) CreateQCInspection(ctx context.Context, userID, realUserID int64, in *model.ERPQCInspectionInput) (*model.ERPQCInspection, error) {
	if _, err := s.authorize(userID, model.ERPModuleQuality, "qc_inspection", "create"); err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	qcNo, err := s.nextDocNo(ctx, tx, "qc_inspection", "QC")
	if err != nil {
		return nil, err
	}
	ins := s.buildQCInspectionModel(ctx, tx, qcNo, in, &userID)
	created, err := s.repo.CreateQCInspectionTx(ctx, tx, ins)
	if err != nil {
		return nil, err
	}
	if created.SourceID != nil && *created.SourceID > 0 && created.SourceType != "manual" {
		s.recordLink(ctx, tx, created.SourceType, *created.SourceID, created.SourceNo, "qc_inspection", created.ID, created.QCNo, userID)
	}
	s.logActivity(ctx, tx, "qc_inspection", created.ID, created.QCNo, "status_change",
		fmt.Sprintf("新建 %s 质量检验单 %s（%s）", strings.ToUpper(created.InspectionType), created.QCNo, created.ItemName), userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return created, nil
}

func (s *ERPMfgQCService) UpdateQCInspection(ctx context.Context, userID, realUserID, id int64, in *model.ERPQCInspectionInput) (*model.ERPQCInspection, error) {
	if _, err := s.authorize(userID, model.ERPModuleQuality, "qc_inspection", "write"); err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	existing, err := s.repo.GetQCInspection(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if existing.DocStatus == "submitted" {
		return nil, fmt.Errorf("%w: 已提交的质量检验单不可编辑", ErrERPInvalidInput)
	}
	ins := s.buildQCInspectionModel(ctx, tx, existing.QCNo, in, nil)
	ins.ID = id
	updated, err := s.repo.UpdateQCInspectionTx(ctx, tx, ins)
	if err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "qc_inspection", updated.ID, updated.QCNo, "field_change", fmt.Sprintf("更新质量检验单 %s", updated.QCNo), userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return updated, nil
}

func (s *ERPMfgQCService) DeleteQCInspection(userID, id int64) error {
	if _, err := s.authorize(userID, model.ERPModuleQuality, "qc_inspection", "delete"); err != nil {
		return err
	}
	return s.repo.DeleteQCInspection(id)
}

func (s *ERPMfgQCService) buildQCInspectionModel(ctx context.Context, tx *sql.Tx, qcNo string, in *model.ERPQCInspectionInput, createdBy *int64) *model.ERPQCInspection {
	iType := strings.ToLower(strings.TrimSpace(in.InspectionType))
	if iType == "" {
		iType = "iqc"
	}
	srcType := strings.ToLower(strings.TrimSpace(in.SourceType))
	if srcType == "" {
		srcType = "manual"
	}
	srcNo := strings.TrimSpace(in.SourceNo)
	if srcNo == "" && srcType == "trade_order" && in.SourceID != nil && *in.SourceID > 0 {
		srcNo = s.repo.LookupTradeOrderNo(ctx, tx, *in.SourceID)
	}
	supName := strings.TrimSpace(in.SupplierName)
	if supName == "" && in.SupplierID != nil && *in.SupplierID > 0 {
		supName = s.repo.LookupSupplierName(ctx, tx, *in.SupplierID)
	}
	custName := strings.TrimSpace(in.CustomerName)
	if custName == "" && in.CustomerID != nil && *in.CustomerID > 0 {
		custName = s.repo.LookupCustomerName(ctx, tx, *in.CustomerID)
	}

	sampleSize := in.SampleSize
	readings := mapQCReadingInputs(in.Readings)
	if len(readings) == 0 && in.TemplateID != nil && *in.TemplateID > 0 {
		if tpl, err := s.repo.GetQCTemplate(ctx, tx, *in.TemplateID); err == nil && tpl != nil {
			if sampleSize <= 0 {
				sampleSize = tpl.DefaultSampleSize
			}
			for _, p := range tpl.Params {
				readings = append(readings, model.ERPQCReading{
					Seq:         p.Seq,
					ParamName:   p.ParamName,
					ParamType:   p.ParamType,
					MinValue:    p.MinValue,
					MaxValue:    p.MaxValue,
					TargetValue: p.TargetValue,
					Unit:        p.Unit,
					IsCritical:  p.IsCritical,
					Readings:    []any{},
					Status:      "pending",
				})
			}
		}
	}

	// Live preview evaluation on draft readings if readings contain data
	result := "pending"
	if len(readings) > 0 {
		hasAnySample := false
		for _, r := range readings {
			if len(r.Readings) > 0 {
				hasAnySample = true
				break
			}
		}
		if hasAnySample {
			readings, result = EvaluateQCReadings(readings)
		}
	}
	if in.ManualOverride && strings.TrimSpace(in.Result) != "" {
		result = strings.ToLower(strings.TrimSpace(in.Result))
	}

	inspectorID := in.InspectorID
	if inspectorID == nil && createdBy != nil {
		inspectorID = createdBy
	}

	return &model.ERPQCInspection{
		QCNo:               qcNo,
		InspectionType:     iType,
		SourceType:         srcType,
		SourceID:           in.SourceID,
		SourceNo:           srcNo,
		ItemID:             in.ItemID,
		ItemSKU:            strings.TrimSpace(in.ItemSKU),
		ItemName:           strings.TrimSpace(in.ItemName),
		SupplierID:         in.SupplierID,
		SupplierName:       supName,
		CustomerID:         in.CustomerID,
		CustomerName:       custName,
		BatchNo:            strings.TrimSpace(in.BatchNo),
		InspectedQty:       math.Max(0, in.InspectedQty),
		SampleSize:         math.Max(0, sampleSize),
		PassedQty:          math.Max(0, in.PassedQty),
		FailedQty:          math.Max(0, in.FailedQty),
		TemplateID:         in.TemplateID,
		InspectorID:        inspectorID,
		InspectedAt:        in.InspectedAt,
		DocStatus:          "draft",
		Result:             result,
		ManualOverride:     in.ManualOverride,
		Remarks:            strings.TrimSpace(in.Remarks),
		PhotoAttachmentIDs: in.PhotoAttachmentIDs,
		CustomFields:       in.CustomFields,
		Readings:           readings,
		CreatedBy:          createdBy,
	}
}

func mapQCReadingInputs(in []model.ERPQCReadingInput) []model.ERPQCReading {
	out := make([]model.ERPQCReading, 0, len(in))
	for i, r := range in {
		seq := r.Seq
		if seq <= 0 {
			seq = (i + 1) * 10
		}
		pt := strings.ToLower(strings.TrimSpace(r.ParamType))
		if pt == "" {
			pt = "pass_fail"
		}
		st := strings.ToLower(strings.TrimSpace(r.Status))
		if st == "" {
			st = "pending"
		}
		samples := r.Readings
		if samples == nil {
			samples = []any{}
		}
		out = append(out, model.ERPQCReading{
			Seq:         seq,
			ParamName:   strings.TrimSpace(r.ParamName),
			ParamType:   pt,
			MinValue:    r.MinValue,
			MaxValue:    r.MaxValue,
			TargetValue: strings.TrimSpace(r.TargetValue),
			Unit:        strings.TrimSpace(r.Unit),
			IsCritical:  r.IsCritical,
			Readings:    samples,
			Status:      st,
			Remarks:     strings.TrimSpace(r.Remarks),
		})
	}
	return out
}

// SubmitQCInspection auto-evaluates all sample readings against tolerances/pass-fail
// to compute overall accepted/rejected result and finalizes the inspection record.
func (s *ERPMfgQCService) SubmitQCInspection(ctx context.Context, userID, realUserID, id int64, req *model.QCSubmitInspectionRequest) (*model.ERPQCInspection, error) {
	if _, err := s.authorize(userID, model.ERPModuleQuality, "qc_inspection", "submit"); err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	ins, err := s.repo.GetQCInspection(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if ins.DocStatus == "submitted" {
		return ins, nil
	}

	if req != nil {
		if len(req.Readings) > 0 {
			ins.Readings = mapQCReadingInputs(req.Readings)
		}
		if req.PassedQty != nil {
			ins.PassedQty = math.Max(0, *req.PassedQty)
		}
		if req.FailedQty != nil {
			ins.FailedQty = math.Max(0, *req.FailedQty)
		}
		if strings.TrimSpace(req.Remarks) != "" {
			ins.Remarks = strings.TrimSpace(req.Remarks)
		}
		if req.ManualOverride {
			ins.ManualOverride = true
		}
	}

	overall := "accepted"
	if len(ins.Readings) > 0 {
		ins.Readings, overall = EvaluateQCReadings(ins.Readings)
	} else if ins.FailedQty > 0 {
		overall = "rejected"
	}

	if ins.ManualOverride && req != nil && strings.TrimSpace(req.OverrideResult) != "" {
		ov := strings.ToLower(strings.TrimSpace(req.OverrideResult))
		if ov != "accepted" && ov != "rejected" && ov != "conditional" {
			return nil, fmt.Errorf("%w: 无效的覆核判定结果 %q", ErrERPInvalidInput, ov)
		}
		overall = ov
	}
	ins.Result = overall

	// Auto-fill passed/failed qty if omitted
	if ins.InspectedQty > 0 && ins.PassedQty == 0 && ins.FailedQty == 0 {
		if ins.Result == "accepted" {
			ins.PassedQty = ins.InspectedQty
		} else if ins.Result == "rejected" {
			ins.FailedQty = ins.InspectedQty
		}
	}

	submitted, err := s.repo.SubmitQCInspectionTx(ctx, tx, ins)
	if err != nil {
		return nil, err
	}
	if submitted.SourceID != nil && *submitted.SourceID > 0 && submitted.SourceType != "manual" {
		s.recordLink(ctx, tx, submitted.SourceType, *submitted.SourceID, submitted.SourceNo, "qc_inspection", submitted.ID, submitted.QCNo, userID)
	}
	resCN := "合格"
	if submitted.Result == "rejected" {
		resCN = "不合格"
	} else if submitted.Result == "conditional" {
		resCN = "让步接收"
	}
	s.logActivity(ctx, tx, "qc_inspection", submitted.ID, submitted.QCNo, "status_change",
		fmt.Sprintf("提交质量检验单 %s，自动判定结论：%s", submitted.QCNo, resCN), userID, realUserID)

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return submitted, nil
}

// --- NCR / CAPA ---

func (s *ERPMfgQCService) ListQCNCRs(userID int64, filter model.ERPQCNCRFilter) ([]model.ERPQCNCR, error) {
	if _, err := s.authorize(userID, model.ERPModuleQuality, "qc_ncr", "read"); err != nil {
		return nil, err
	}
	return s.repo.ListQCNCRs(filter)
}

func (s *ERPMfgQCService) GetQCNCR(ctx context.Context, userID, id int64) (*model.ERPQCNCR, error) {
	if _, err := s.authorize(userID, model.ERPModuleQuality, "qc_ncr", "read"); err != nil {
		return nil, err
	}
	return s.repo.GetQCNCR(ctx, nil, id)
}

func (s *ERPMfgQCService) CreateQCNCR(ctx context.Context, userID, realUserID int64, in *model.ERPQCNCRInput) (*model.ERPQCNCR, error) {
	if _, err := s.authorize(userID, model.ERPModuleQuality, "qc_ncr", "create"); err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	ncrNo, err := s.nextDocNo(ctx, tx, "qc_ncr", "NCR")
	if err != nil {
		return nil, err
	}

	srcType := strings.ToLower(strings.TrimSpace(in.SourceType))
	if srcType == "" {
		srcType = "manual"
	}
	srcID := in.SourceID
	srcNo := strings.TrimSpace(in.SourceNo)
	itemID := in.ItemID
	sku := strings.TrimSpace(in.ItemSKU)
	name := strings.TrimSpace(in.ItemName)
	supID := in.SupplierID
	supName := strings.TrimSpace(in.SupplierName)
	custID := in.CustomerID
	defectQty := math.Max(0, in.DefectQty)

	// Inherit context from linked QC inspection when provided
	if in.QCInspectionID != nil && *in.QCInspectionID > 0 {
		if qi, qErr := s.repo.GetQCInspection(ctx, tx, *in.QCInspectionID); qErr == nil && qi != nil {
			if srcType == "manual" {
				srcType = qi.SourceType
				srcID = qi.SourceID
				srcNo = qi.SourceNo
			}
			if itemID <= 0 {
				itemID = qi.ItemID
			}
			if sku == "" {
				sku = qi.ItemSKU
			}
			if name == "" {
				name = qi.ItemName
			}
			if supID == nil {
				supID = qi.SupplierID
			}
			if supName == "" {
				supName = qi.SupplierName
			}
			if custID == nil {
				custID = qi.CustomerID
			}
			if defectQty == 0 {
				defectQty = qi.FailedQty
			}
		}
	}
	if supName == "" && supID != nil && *supID > 0 {
		supName = s.repo.LookupSupplierName(ctx, tx, *supID)
	}

	severity := strings.ToLower(strings.TrimSpace(in.Severity))
	if severity == "" {
		severity = "major"
	}
	disp := strings.ToLower(strings.TrimSpace(in.Disposition))
	if disp == "" {
		disp = "pending"
	}
	if !isValidNCRDisposition(disp) {
		return nil, fmt.Errorf("%w: 无效的处置方案 %q（支持 pending/rework/scrap/return_to_supplier/use_as_is）", ErrERPInvalidInput, disp)
	}
	status := strings.ToLower(strings.TrimSpace(in.Status))
	if status == "" {
		status = "open"
	}
	ownerID := in.OwnerID
	if ownerID == nil {
		ownerID = &userID
	}

	created, err := s.repo.CreateQCNCRTx(ctx, tx, &model.ERPQCNCR{
		NCRNo:              ncrNo,
		QCInspectionID:     in.QCInspectionID,
		SourceType:         srcType,
		SourceID:           srcID,
		SourceNo:           srcNo,
		ItemID:             itemID,
		ItemSKU:            sku,
		ItemName:           name,
		SupplierID:         supID,
		SupplierName:       supName,
		CustomerID:         custID,
		Severity:           severity,
		DefectCategory:     strings.TrimSpace(in.DefectCategory),
		DefectDescription:  strings.TrimSpace(in.DefectDescription),
		DefectQty:          defectQty,
		Disposition:        disp,
		RootCause:          strings.TrimSpace(in.RootCause),
		CorrectiveAction:   strings.TrimSpace(in.CorrectiveAction),
		PreventiveAction:   strings.TrimSpace(in.PreventiveAction),
		OwnerID:            ownerID,
		DueDate:            in.DueDate,
		PhotoAttachmentIDs: in.PhotoAttachmentIDs,
		Status:             status,
		CreatedBy:          &userID,
	})
	if err != nil {
		return nil, err
	}
	if created.QCInspectionID != nil && *created.QCInspectionID > 0 {
		s.recordLink(ctx, tx, "qc_inspection", *created.QCInspectionID, created.QCNo, "qc_ncr", created.ID, created.NCRNo, userID)
	}
	s.logActivity(ctx, tx, "qc_ncr", created.ID, created.NCRNo, "status_change",
		fmt.Sprintf("登记不合格品报告 %s（不良类别：%s，数量：%.2f）", created.NCRNo, created.DefectCategory, created.DefectQty), userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return created, nil
}

func (s *ERPMfgQCService) UpdateQCNCR(ctx context.Context, userID, realUserID, id int64, in *model.ERPQCNCRInput) (*model.ERPQCNCR, error) {
	if _, err := s.authorize(userID, model.ERPModuleQuality, "qc_ncr", "write"); err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	existing, err := s.repo.GetQCNCR(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(in.Severity) != "" {
		existing.Severity = strings.ToLower(strings.TrimSpace(in.Severity))
	}
	existing.DefectCategory = strings.TrimSpace(in.DefectCategory)
	existing.DefectDescription = strings.TrimSpace(in.DefectDescription)
	existing.DefectQty = math.Max(0, in.DefectQty)
	if strings.TrimSpace(in.Disposition) != "" {
		disp := strings.ToLower(strings.TrimSpace(in.Disposition))
		if !isValidNCRDisposition(disp) {
			return nil, fmt.Errorf("%w: 无效的处置方案 %q", ErrERPInvalidInput, disp)
		}
		existing.Disposition = disp
	}
	existing.RootCause = strings.TrimSpace(in.RootCause)
	existing.CorrectiveAction = strings.TrimSpace(in.CorrectiveAction)
	existing.PreventiveAction = strings.TrimSpace(in.PreventiveAction)
	existing.OwnerID = in.OwnerID
	existing.DueDate = in.DueDate
	if in.PhotoAttachmentIDs != nil {
		existing.PhotoAttachmentIDs = in.PhotoAttachmentIDs
	}
	if strings.TrimSpace(in.Status) != "" {
		existing.Status = strings.ToLower(strings.TrimSpace(in.Status))
	}

	updated, err := s.repo.UpdateQCNCRTx(ctx, tx, existing)
	if err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "qc_ncr", updated.ID, updated.NCRNo, "field_change", fmt.Sprintf("更新不合格品报告 %s", updated.NCRNo), userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return updated, nil
}

func (s *ERPMfgQCService) CloseQCNCR(ctx context.Context, userID, realUserID, id int64, req *model.QCNCRCloseRequest) (*model.ERPQCNCR, error) {
	if _, err := s.authorize(userID, model.ERPModuleQuality, "qc_ncr", "submit"); err != nil {
		return nil, err
	}
	disp := strings.ToLower(strings.TrimSpace(req.Disposition))
	if disp == "pending" || !isValidNCRDisposition(disp) {
		return nil, fmt.Errorf("%w: 关闭 NCR 必须选择明确的处置方案（rework/scrap/return_to_supplier/use_as_is）", ErrERPInvalidInput)
	}
	if strings.TrimSpace(req.RootCause) == "" || strings.TrimSpace(req.CorrectiveAction) == "" {
		return nil, fmt.Errorf("%w: 关闭 NCR 必须填写根本原因与纠正措施 (CAPA)", ErrERPInvalidInput)
	}

	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	closed, err := s.repo.CloseQCNCRTx(ctx, tx, id, disp, strings.TrimSpace(req.RootCause), strings.TrimSpace(req.CorrectiveAction), strings.TrimSpace(req.PreventiveAction), userID)
	if err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "qc_ncr", closed.ID, closed.NCRNo, "status_change",
		fmt.Sprintf("CAPA 整改闭环关闭 %s（处置：%s）", closed.NCRNo, ncrDispositionCN(disp)), userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return closed, nil
}

func (s *ERPMfgQCService) DeleteQCNCR(userID, id int64) error {
	if _, err := s.authorize(userID, model.ERPModuleQuality, "qc_ncr", "delete"); err != nil {
		return err
	}
	return s.repo.DeleteQCNCR(id)
}

func isValidNCRDisposition(d string) bool {
	switch d {
	case "pending", "rework", "scrap", "return_to_supplier", "use_as_is":
		return true
	default:
		return false
	}
}

func ncrDispositionCN(d string) string {
	switch d {
	case "rework":
		return "返工"
	case "scrap":
		return "报废"
	case "return_to_supplier":
		return "退回供应商"
	case "use_as_is":
		return "特采放行"
	default:
		return "待定"
	}
}

func (s *ERPMfgQCService) GetQCDashboard(ctx context.Context, userID int64) (*model.ERPQCDashboard, error) {
	if _, err := s.authorize(userID, model.ERPModuleQuality, "*", "read"); err != nil {
		return nil, err
	}
	submitted, openNCRs, closedNCRs, onTimeClosed, topSuppliers, defectCats, recent, err := s.repo.GetQCDashboardData(ctx)
	if err != nil {
		return nil, err
	}
	fpy, passRate, iqcRate, ipqcRate, oqcRate, accCnt, rejCnt := CalculateQCFPY(submitted)
	capaPct := 0.0
	if closedNCRs > 0 {
		capaPct = mfgRound2(float64(onTimeClosed) / float64(closedNCRs) * 100)
	}
	sort.SliceStable(topSuppliers, func(i, j int) bool {
		return (topSuppliers[i].RejectedCount + topSuppliers[i].NCRCount) > (topSuppliers[j].RejectedCount + topSuppliers[j].NCRCount)
	})

	return &model.ERPQCDashboard{
		FPYPct:                fpy,
		InspectionPassRatePct: passRate,
		IQCPassRatePct:        iqcRate,
		IPQCPassRatePct:       ipqcRate,
		OQCPassRatePct:        oqcRate,
		TotalInspections:      len(submitted),
		AcceptedInspections:   accCnt,
		RejectedInspections:   rejCnt,
		OpenNCRs:              openNCRs,
		ClosedNCRs:            closedNCRs,
		CAPAOnTimeClosePct:    capaPct,
		TopDefectSuppliers:    topSuppliers,
		DefectCategories:      defectCats,
		RecentInspections:     recent,
	}, nil
}

// ============================================================================
// 9. Wave 3 Wiring Providers: Awesomebar SearchProvider & WorkspaceKPIProvider
// ============================================================================

// MfgSearchProvider satisfies service.ERPSearchProvider for the manufacturing module.
func (s *ERPMfgQCService) MfgSearchProvider(ctx context.Context, userID int64, query string, limit int) ([]model.ERPSearchGroup, error) {
	if _, err := s.authorize(userID, model.ERPModuleManufacturing, "*", "read"); err != nil {
		return nil, nil
	}
	boms, wos, scos, err := s.repo.SearchManufacturing(ctx, query, limit)
	if err != nil {
		return nil, err
	}
	groups := make([]model.ERPSearchGroup, 0, 3)

	if len(wos) > 0 {
		items := make([]model.ERPSearchItem, 0, len(wos))
		for _, w := range wos {
			items = append(items, model.ERPSearchItem{
				ID:        strconv.FormatInt(w.ID, 10),
				Doctype:   "work_order",
				Title:     fmt.Sprintf("%s · %s", w.WONo, w.ItemName),
				Subtitle:  fmt.Sprintf("SKU %s · 完工 %.0f/%.0f %s", w.ItemSKU, w.ProducedQty, w.PlannedQty, w.UOM),
				Badge:     woStatusCN(w.Status),
				BadgeTone: woStatusTone(w.Status),
				ModuleKey: model.ERPModuleManufacturing,
				Href:      fmt.Sprintf("/erp/manufacturing?tab=work_orders&id=%d", w.ID),
			})
		}
		groups = append(groups, model.ERPSearchGroup{
			Category:  "work_orders",
			Label:     "生产工单",
			ModuleKey: model.ERPModuleManufacturing,
			Items:     items,
		})
	}

	if len(boms) > 0 {
		items := make([]model.ERPSearchItem, 0, len(boms))
		for _, b := range boms {
			items = append(items, model.ERPSearchItem{
				ID:        strconv.FormatInt(b.ID, 10),
				Doctype:   "bom",
				Title:     fmt.Sprintf("%s · %s", b.BOMNo, b.ItemName),
				Subtitle:  fmt.Sprintf("SKU %s · 版本 %s", b.ItemSKU, b.Version),
				Badge:     bomStatusCN(b.Status),
				BadgeTone: "info",
				ModuleKey: model.ERPModuleManufacturing,
				Href:      fmt.Sprintf("/erp/manufacturing?tab=boms&id=%d", b.ID),
			})
		}
		groups = append(groups, model.ERPSearchGroup{
			Category:  "boms",
			Label:     "物料清单 (BOM)",
			ModuleKey: model.ERPModuleManufacturing,
			Items:     items,
		})
	}

	if len(scos) > 0 {
		items := make([]model.ERPSearchItem, 0, len(scos))
		for _, sc := range scos {
			items = append(items, model.ERPSearchItem{
				ID:        strconv.FormatInt(sc.ID, 10),
				Doctype:   "subcontract_order",
				Title:     fmt.Sprintf("%s · %s", sc.SCONo, sc.SupplierName),
				Subtitle:  fmt.Sprintf("日期 %s", sc.OrderDate),
				Badge:     "委外加工",
				BadgeTone: "default",
				ModuleKey: model.ERPModuleManufacturing,
				Href:      fmt.Sprintf("/erp/manufacturing?tab=subcontracting&id=%d", sc.ID),
			})
		}
		groups = append(groups, model.ERPSearchGroup{
			Category:  "subcontract_orders",
			Label:     "委外加工单",
			ModuleKey: model.ERPModuleManufacturing,
			Items:     items,
		})
	}
	return groups, nil
}

// QCSearchProvider satisfies service.ERPSearchProvider for the quality module.
func (s *ERPMfgQCService) QCSearchProvider(ctx context.Context, userID int64, query string, limit int) ([]model.ERPSearchGroup, error) {
	if _, err := s.authorize(userID, model.ERPModuleQuality, "*", "read"); err != nil {
		return nil, nil
	}
	inspections, ncrs, err := s.repo.SearchQuality(ctx, query, limit)
	if err != nil {
		return nil, err
	}
	groups := make([]model.ERPSearchGroup, 0, 2)

	if len(inspections) > 0 {
		items := make([]model.ERPSearchItem, 0, len(inspections))
		for _, ins := range inspections {
			tone := "info"
			badge := "待检"
			if ins.Result == "accepted" {
				tone, badge = "success", "合格"
			} else if ins.Result == "rejected" {
				tone, badge = "danger", "不合格"
			}
			items = append(items, model.ERPSearchItem{
				ID:        strconv.FormatInt(ins.ID, 10),
				Doctype:   "qc_inspection",
				Title:     fmt.Sprintf("%s · %s", ins.QCNo, ins.ItemName),
				Subtitle:  fmt.Sprintf("%s · SKU %s", strings.ToUpper(ins.InspectionType), ins.ItemSKU),
				Badge:     badge,
				BadgeTone: tone,
				ModuleKey: model.ERPModuleQuality,
				Href:      fmt.Sprintf("/erp/quality?tab=inspections&id=%d", ins.ID),
			})
		}
		groups = append(groups, model.ERPSearchGroup{
			Category:  "qc_inspections",
			Label:     "质量检验单",
			ModuleKey: model.ERPModuleQuality,
			Items:     items,
		})
	}

	if len(ncrs) > 0 {
		items := make([]model.ERPSearchItem, 0, len(ncrs))
		for _, n := range ncrs {
			items = append(items, model.ERPSearchItem{
				ID:        strconv.FormatInt(n.ID, 10),
				Doctype:   "qc_ncr",
				Title:     fmt.Sprintf("%s · %s", n.NCRNo, n.ItemName),
				Subtitle:  fmt.Sprintf("%s · 不良数 %.0f", n.DefectCategory, n.DefectQty),
				Badge:     ncrDispositionCN(n.Disposition),
				BadgeTone: "warning",
				ModuleKey: model.ERPModuleQuality,
				Href:      fmt.Sprintf("/erp/quality?tab=ncrs&id=%d", n.ID),
			})
		}
		groups = append(groups, model.ERPSearchGroup{
			Category:  "qc_ncrs",
			Label:     "不合格品报告 (NCR)",
			ModuleKey: model.ERPModuleQuality,
			Items:     items,
		})
	}
	return groups, nil
}

// MfgWorkspaceKPIProvider satisfies service.ERPWorkspaceKPIProvider for manufacturing.
func (s *ERPMfgQCService) MfgWorkspaceKPIProvider(ctx context.Context, userID int64) ([]model.ERPWorkspaceNumberCard, []model.ERPWorkspaceQuickItem, error) {
	dash, err := s.GetMfgDashboard(ctx, userID)
	if err != nil {
		return nil, nil, nil
	}
	cards := []model.ERPWorkspaceNumberCard{
		{
			ID:             "mfg_active_work_orders",
			Label:          "在制生产工单",
			ModuleKey:      model.ERPModuleManufacturing,
			Value:          float64(dash.ActiveWorkOrders),
			FormattedValue: fmt.Sprintf("%d 单", dash.ActiveWorkOrders),
			Unit:           "单",
			Tone:           "info",
			Href:           "/erp/manufacturing?tab=work_orders",
			Icon:           "Factory",
		},
		{
			ID:             "mfg_on_time_pct",
			Label:          "工单准时完工率",
			ModuleKey:      model.ERPModuleManufacturing,
			Value:          dash.OnTimeCompletionPct,
			FormattedValue: fmt.Sprintf("%.1f%%", dash.OnTimeCompletionPct),
			Unit:           "%",
			Tone:           "success",
			Href:           "/erp/manufacturing?tab=work_orders",
			Icon:           "CheckCircle2",
		},
	}
	if dash.CostVisible {
		cards = append(cards, model.ERPWorkspaceNumberCard{
			ID:             "mfg_wip_value",
			Label:          "车间在制品金额",
			ModuleKey:      model.ERPModuleManufacturing,
			Value:          dash.WIPValue,
			FormattedValue: fmt.Sprintf("¥%.2f", dash.WIPValue),
			Unit:           "CNY",
			Tone:           "default",
			Href:           "/erp/manufacturing?tab=work_orders",
			Icon:           "Layers",
		})
	}

	quick := make([]model.ERPWorkspaceQuickItem, 0, len(dash.RecentWorkOrders))
	for i := 0; i < len(dash.RecentWorkOrders) && i < 4; i++ {
		wo := dash.RecentWorkOrders[i]
		ts := wo.UpdatedAt
		quick = append(quick, model.ERPWorkspaceQuickItem{
			ID:        fmt.Sprintf("wo-%d", wo.ID),
			ListKey:   "recent",
			Title:     fmt.Sprintf("%s · %s", wo.WONo, wo.ItemName),
			Subtitle:  fmt.Sprintf("完工进度 %.0f%%（%.0f/%.0f %s）", wo.ProgressPct, wo.ProducedQty, wo.PlannedQty, wo.UOM),
			Badge:     woStatusCN(wo.Status),
			BadgeTone: woStatusTone(wo.Status),
			ModuleKey: model.ERPModuleManufacturing,
			Href:      fmt.Sprintf("/erp/manufacturing?tab=work_orders&id=%d", wo.ID),
			CreatedAt: &ts,
		})
	}
	return cards, quick, nil
}

// QCWorkspaceKPIProvider satisfies service.ERPWorkspaceKPIProvider for quality control.
func (s *ERPMfgQCService) QCWorkspaceKPIProvider(ctx context.Context, userID int64) ([]model.ERPWorkspaceNumberCard, []model.ERPWorkspaceQuickItem, error) {
	dash, err := s.GetQCDashboard(ctx, userID)
	if err != nil {
		return nil, nil, nil
	}
	fpyTone := "success"
	if dash.TotalInspections > 0 && dash.FPYPct < 95 {
		fpyTone = "warning"
	}
	ncrTone := "default"
	if dash.OpenNCRs > 0 {
		ncrTone = "danger"
	}
	cards := []model.ERPWorkspaceNumberCard{
		{
			ID:             "qc_fpy_pct",
			Label:          "一次合格率 (FPY)",
			ModuleKey:      model.ERPModuleQuality,
			Value:          dash.FPYPct,
			FormattedValue: fmt.Sprintf("%.1f%%", dash.FPYPct),
			Unit:           "%",
			Tone:           fpyTone,
			Href:           "/erp/quality",
			Icon:           "ShieldCheck",
		},
		{
			ID:             "qc_open_ncrs",
			Label:          "待闭环 NCR",
			ModuleKey:      model.ERPModuleQuality,
			Value:          float64(dash.OpenNCRs),
			FormattedValue: fmt.Sprintf("%d 项", dash.OpenNCRs),
			Unit:           "项",
			Tone:           ncrTone,
			Href:           "/erp/quality?tab=ncrs",
			Icon:           "AlertTriangle",
		},
	}

	quick := make([]model.ERPWorkspaceQuickItem, 0)
	for _, ins := range dash.RecentInspections {
		if ins.Result != "rejected" {
			continue
		}
		ts := ins.UpdatedAt
		quick = append(quick, model.ERPWorkspaceQuickItem{
			ID:        fmt.Sprintf("qc-%d", ins.ID),
			ListKey:   "alerts",
			Title:     fmt.Sprintf("质检不合格：%s · %s", ins.QCNo, ins.ItemName),
			Subtitle:  fmt.Sprintf("%s · 不良数 %.0f", strings.ToUpper(ins.InspectionType), ins.FailedQty),
			Badge:     "不合格",
			BadgeTone: "danger",
			ModuleKey: model.ERPModuleQuality,
			Href:      fmt.Sprintf("/erp/quality?tab=inspections&id=%d", ins.ID),
			CreatedAt: &ts,
		})
		if len(quick) >= 3 {
			break
		}
	}
	return cards, quick, nil
}

func woStatusCN(st string) string {
	switch st {
	case "draft":
		return "草稿"
	case "not_started":
		return "未开工"
	case "in_process":
		return "生产中"
	case "completed":
		return "已完工"
	case "stopped":
		return "已暂停"
	case "cancelled":
		return "已取消"
	default:
		return st
	}
}

func woStatusTone(st string) string {
	switch st {
	case "completed":
		return "success"
	case "in_process":
		return "info"
	case "stopped":
		return "warning"
	case "cancelled":
		return "danger"
	default:
		return "default"
	}
}

func bomStatusCN(st string) string {
	switch st {
	case "submitted":
		return "已生效"
	case "obsolete":
		return "已停用"
	default:
		return "草稿"
	}
}
