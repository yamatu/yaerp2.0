package service

import (
	"context"
	"errors"
	"fmt"
	"math"
	"regexp"
	"sort"
	"strings"
	"time"

	"yaerp/internal/model"
	"yaerp/internal/repo"
)

// Ordoro (ordoro.com) holds the orders a reseller forwards for drop-shipping.
// Line prices are empty there; the gross customer PayPal total is written in
// the internal note (e.g. $667.80 = ($360 goods + $276 shipping) * 1.05).
// Operators can confirm receipt for awaiting fulfillment orders.

const (
	ordoroImportPrefix            = "ordoro:"
	ordoroDefaultPayPalFeePercent = 5.0
)

var (
	ordoroAmountPattern = regexp.MustCompile(`\$\s*([0-9][0-9,]*(?:\.[0-9]+)?)`)
	ordoroSplitPattern  = regexp.MustCompile(`^(.+?\d-\d+)-\d+$`)
)

var ordoroCountryNames = map[string]string{
	"US": "美国", "CA": "加拿大", "MX": "墨西哥", "GB": "英国", "UK": "英国",
	"DE": "德国", "FR": "法国", "IT": "意大利", "ES": "西班牙", "NL": "荷兰",
	"DK": "丹麦", "AU": "澳大利亚", "NZ": "新西兰", "EC": "厄瓜多尔",
	"JP": "日本", "KR": "韩国", "SG": "新加坡", "MY": "马来西亚", "TH": "泰国",
	"VN": "越南", "ID": "印度尼西亚", "PH": "菲律宾", "IN": "印度",
	"CN": "中国", "TW": "中国台湾", "HK": "中国香港", "MO": "中国澳门",
	"ZA": "南非", "AE": "阿联酋", "SA": "沙特阿拉伯", "IL": "以色列", "EG": "埃及", "TR": "土耳其",
	"BR": "巴西", "CL": "智利", "CO": "哥伦比亚", "PE": "秘鲁", "AR": "阿根廷",
	"SE": "瑞典", "NO": "挪威", "FI": "芬兰", "CH": "瑞士", "AT": "奥地利",
	"BE": "比利时", "PL": "波兰", "CZ": "捷克", "HU": "匈牙利", "IE": "爱尔兰",
	"PT": "葡萄牙", "GR": "希腊", "RO": "罗马尼亚", "SK": "斯洛伐克", "BG": "保加利亚",
	"HR": "克罗地亚", "SI": "斯洛文尼亚", "RU": "俄罗斯",
}

func ordoroIsDeal(status string) bool {
	return status == "shipped"
}

func isOrdoroQuoteStage(stage string) bool {
	return stage == model.TradeStageInquiry ||
		stage == model.TradeStageSupplierQuote ||
		stage == model.TradeStageQuotation
}

// resolveOrdoroImportStage maps an Ordoro order directly to its ERP stage.
// Ordoro orders are already placed customer orders and never enter the
// customer-quotation pipeline (inquiry / supplier_quote / quotation):
//   - shipped   -> confirmed + completed
//   - cancelled -> cancelled
//   - any other active status (e.g. awaiting_fulfillment, dropshipment_requested)
//               -> confirmed + confirmedOrderStartStage(modules) (purchase / 采购中)
func resolveOrdoroImportStage(status string, modules model.TradeModules) (confirmed bool, importStage string) {
	if ordoroIsDeal(status) {
		return true, model.TradeStageCompleted
	}
	if status == "cancelled" {
		return false, model.TradeStageCancelled
	}
	start := confirmedOrderStartStage(modules)
	// Unshipped Ordoro orders have NOT been procured yet — always enter
	// purchasing (采购中), never skip straight into warehouse receiving (到货).
	if start == model.TradeStageReceiving {
		start = model.TradeStagePurchase
	}
	return true, start
}

func (s *TradeService) fetchOrdoroOrdersWithRows(ctx context.Context, client *ordoroClient, since time.Time) ([]ordoroOrder, []model.TradeOrdoroRow, int, []string, error) {
	orders, total, err := client.ordersSince(ctx, since)
	if err != nil {
		return nil, nil, 0, nil, err
	}
	warnings := []string{}
	channels, err := client.channelNames(ctx)
	if err != nil {
		warnings = append(warnings, "读取 Ordoro 销售渠道名称失败："+err.Error())
	}
	rows := make([]model.TradeOrdoroRow, 0, len(orders))
	for _, order := range orders {
		rows = append(rows, buildOrdoroRow(order, channels))
	}
	flagOrdoroSplitAmounts(rows)
	return orders, rows, total, warnings, nil
}

func (s *TradeService) fetchOrdoroRows(ctx context.Context, client *ordoroClient, since time.Time) ([]model.TradeOrdoroRow, int, []string, error) {
	_, rows, total, warnings, err := s.fetchOrdoroOrdersWithRows(ctx, client, since)
	return rows, total, warnings, err
}

func parseOrdoroSince(value string) (time.Time, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return time.Time{}, nil
	}
	since, err := time.ParseInLocation("2006-01-02", value, time.Local)
	if err != nil {
		return time.Time{}, fmt.Errorf("起始日期格式无效")
	}
	return since, nil
}

func (s *TradeService) ordoroImportAccess(userID int64) (*tradeUserAccess, *ordoroClient, *model.TradeOrdoroAccount, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, nil, nil, err
	}
	if !access.profile.CanCreateOrders {
		return nil, nil, nil, fmt.Errorf("当前岗位没有录入订单的权限")
	}
	client, account, err := s.ordoroClientFor(userID)
	if err != nil {
		return nil, nil, nil, err
	}
	return access, client, account, nil
}

// PreviewOrdoroOrders reads the orders of the user's Ordoro account placed
// since the given day (YYYY-MM-DD, empty for all) without saving anything.
func (s *TradeService) PreviewOrdoroOrders(userID int64, sinceText string) (*model.TradeOrdoroPreview, error) {
	access, client, account, err := s.ordoroImportAccess(userID)
	if err != nil {
		return nil, err
	}
	since, err := parseOrdoroSince(sinceText)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	rows, total, warnings, err := s.fetchOrdoroRows(ctx, client, since)
	if err != nil {
		return nil, err
	}
	if err := s.matchOrdoroRows(userID, access, rows); err != nil {
		return nil, err
	}
	return &model.TradeOrdoroPreview{
		Since: strings.TrimSpace(sinceText), Total: total, CompanyName: account.CompanyName,
		Currency: "USD", Rows: rows, Warnings: warnings,
	}, nil
}

func (s *TradeService) matchOrdoroRows(userID int64, access *tradeUserAccess, rows []model.TradeOrdoroRow) error {
	customers, err := s.repo.ListCustomers(userID, access.profile.CanViewAllOrders, "")
	if err != nil {
		return err
	}
	index := tradeSheetCustomerIndex(customers)
	keys := make([]string, 0, len(rows))
	ordoroNumbers := make([]string, 0, len(rows))
	trackings := make([]string, 0, len(rows))
	refTokens := make([]string, 0, len(rows)*2)
	for _, row := range rows {
		keys = append(keys, row.ImportKey)
		if row.OrderNumber != "" {
			ordoroNumbers = append(ordoroNumbers, row.OrderNumber)
			refTokens = append(refTokens, row.OrderNumber)
		}
		if row.CartOrderID != "" {
			refTokens = append(refTokens, row.CartOrderID)
		}
		if row.TrackingNumber != "" {
			trackings = append(trackings, row.TrackingNumber)
		}
	}
	byKey, byOrdoroNo, err := s.repo.ImportedOrdersIncludingTrash(keys, ordoroNumbers)
	if err != nil {
		return err
	}
	byTracking, err := s.repo.FindOrdersByTrackingNumbers(trackings)
	if err != nil {
		return err
	}
	byRefToken, err := s.repo.FindOrdersByRefTokens(refTokens)
	if err != nil {
		return err
	}
	sheetRefs, err := s.sheetImportedRefs(userID, access.profile.CanViewAllOrders)
	if err != nil {
		return err
	}
	canManageOrder := func(order model.TradeImportedOrder) bool {
		return access.profile.CanViewAllOrders || order.OwnerID == userID
	}
	for i := range rows {
		row := &rows[i]
		if customer := index.match(row.ShipToCompany, row.ShipToName); customer != nil {
			row.MatchedCustomerID = customer.ID
			row.MatchedCustomerName = firstNonEmptyTrade(customer.Name, customer.CompanyName)
		}
		if customer := index.match(row.SalesChannel, ""); customer != nil {
			row.ChannelCustomerID = customer.ID
			row.ChannelCustomerName = firstNonEmptyTrade(customer.Name, customer.CompanyName)
		}
		// Always prefer an ACTIVE order over a soft-deleted recycle-bin order so
		// an old trashed import never shadows a live active order linked to the
		// same Ordoro order number.
		var trashedCandidate *model.TradeImportedOrder
		var trashedFromKey bool
		if order, ok := byKey[row.ImportKey]; ok {
			if !order.Deleted {
				if !canManageOrder(order) {
					row.Action, row.Skip, row.CanReimport = "", true, false
					row.MatchType = "other_owner"
					row.MatchReason = "该 Ordoro 订单已由其他业务员导入"
					row.SkipReason = "该 Ordoro 订单已由其他业务员导入，不可重复导入或覆盖"
					row.Problems = []string{}
					continue
				}
				row.ExistingPricingMode = firstNonEmptyTrade(order.PricingMode, model.TradePricingModeItemized)
				row.ExistingGrossAmount = order.OrdoroGrossAmount
				applyOrdoroExisting(row, order)
				row.CanReimport = true
				row.MatchType = "exact"
				row.MatchReason = "已从 Ordoro 导入为 " + order.OrderNo
				continue
			}
			if canManageOrder(order) {
				copied := order
				trashedCandidate = &copied
				trashedFromKey = true
			}
		}
		if order, ok := byOrdoroNo[row.OrderNumber]; ok {
			if !order.Deleted {
				if !canManageOrder(order) {
					row.Action, row.Skip, row.CanReimport = "", true, false
					row.MatchType = "other_owner"
					row.MatchReason = "该 Ordoro 单号已由其他业务员关联"
					row.SkipReason = "该 Ordoro 单号已由其他业务员关联，不可覆盖"
					row.Problems = []string{}
					continue
				}
				row.ExistingPricingMode = firstNonEmptyTrade(order.PricingMode, model.TradePricingModeItemized)
				row.ExistingGrossAmount = order.OrdoroGrossAmount
				applyOrdoroExisting(row, order)
				row.CanReimport = true
				row.MatchType = "ordoro_number"
				row.MatchReason = "已关联 Ordoro 单号：" + order.OrderNo
				continue
			}
			if trashedCandidate == nil && canManageOrder(order) {
				copied := order
				trashedCandidate = &copied
			}
		}
		if normTrack := strings.ToUpper(strings.TrimSpace(row.TrackingNumber)); normTrack != "" {
			if order, ok := byTracking[normTrack]; ok && canManageOrder(order) {
				row.ExistingOrderID, row.ExistingOrderNo, row.ExistingStage = order.ID, order.OrderNo, order.Stage
				row.ExistingPricingMode = firstNonEmptyTrade(order.PricingMode, model.TradePricingModeItemized)
				row.ExistingGrossAmount = order.OrdoroGrossAmount
				row.CanReimport = true
				row.MatchType = "tracking"
				row.MatchReason = fmt.Sprintf("运单号 %s 与订单 %s 一致", row.TrackingNumber, order.OrderNo)
				row.CanLinkExisting = order.OrdoroOrderNumber == ""
				row.Action, row.Skip = "", true
				row.SkipReason = fmt.Sprintf("自动识别已导入为 %s（匹配运单号 %s）", order.OrderNo, row.TrackingNumber)
				row.Problems = []string{}
				continue
			}
		}
		if orderNo := sheetRefs[tradeSheetRefPattern.FindString(row.CartOrderID)]; orderNo != "" {
			row.ExistingOrderNo = orderNo
			if matched, ok := byRefToken[row.CartOrderID]; ok && canManageOrder(matched) {
				row.ExistingOrderID, row.ExistingStage = matched.ID, matched.Stage
				row.ExistingPricingMode = firstNonEmptyTrade(matched.PricingMode, model.TradePricingModeItemized)
				row.ExistingGrossAmount = matched.OrdoroGrossAmount
				row.CanLinkExisting = matched.OrdoroOrderNumber == ""
				row.CanReimport = true
			}
			row.MatchType = "cart_ref"
			row.MatchReason = fmt.Sprintf("月度订单表照片含 %s（%s）", row.CartOrderID, orderNo)
			row.Action, row.Skip = "", true
			row.SkipReason = fmt.Sprintf("自动识别已导入为 %s（照片含 %s）", orderNo, row.CartOrderID)
			row.Problems = []string{}
			continue
		}
		matchedActiveRef := false
		for _, tok := range []string{row.OrderNumber, row.CartOrderID} {
			tok = strings.TrimSpace(tok)
			if tok == "" {
				continue
			}
			if order, ok := byRefToken[tok]; ok && canManageOrder(order) {
				row.ExistingOrderID, row.ExistingOrderNo, row.ExistingStage = order.ID, order.OrderNo, order.Stage
				row.ExistingPricingMode = firstNonEmptyTrade(order.PricingMode, model.TradePricingModeItemized)
				row.ExistingGrossAmount = order.OrdoroGrossAmount
				row.CanReimport = true
				row.MatchType = "note_ref"
				row.MatchReason = fmt.Sprintf("订单 %s 的标题或备注包含 %s", order.OrderNo, tok)
				row.CanLinkExisting = order.OrdoroOrderNumber == ""
				row.Action, row.Skip = "", true
				row.SkipReason = fmt.Sprintf("自动识别已导入为 %s（匹配单号 %s）", order.OrderNo, tok)
				row.Problems = []string{}
				matchedActiveRef = true
				break
			}
		}
		if !matchedActiveRef && trashedCandidate != nil {
			row.ExistingOrderID, row.ExistingOrderNo, row.ExistingStage = trashedCandidate.ID, trashedCandidate.OrderNo, trashedCandidate.Stage
			row.ExistingPricingMode = firstNonEmptyTrade(trashedCandidate.PricingMode, model.TradePricingModeItemized)
			row.ExistingGrossAmount = trashedCandidate.OrdoroGrossAmount
			row.ExistingInTrash = true
			row.CanReimport = true
			row.MatchType = "recycle_bin"
			if trashedFromKey {
				row.MatchReason = fmt.Sprintf("曾在系统中导入为 %s，目前位于回收站（勾选可重新导入）", trashedCandidate.OrderNo)
				row.SkipReason = fmt.Sprintf("已在回收站中（%s），可勾选「重新导入」按总金额模板新建", trashedCandidate.OrderNo)
			} else {
				row.MatchReason = fmt.Sprintf("订单号 %s 曾关联 Ordoro 单号，目前位于回收站（勾选可重新导入）", trashedCandidate.OrderNo)
				row.SkipReason = fmt.Sprintf("已在回收站中（%s），可勾选「重新导入」", trashedCandidate.OrderNo)
			}
			row.Action, row.Skip = "", true
			row.Problems = []string{}
		}
	}
	return nil
}

// ordoroNeedsTrackingSync returns true when Ordoro has a carrier tracking number
// (DHL / UPS / FedEx / etc.) that is missing from the existing ERP order, OR when
// Ordoro is shipped while the ERP order is not yet marked 已发货 / lacks a parcel row.
func ordoroNeedsTrackingSync(row model.TradeOrdoroRow, order model.TradeImportedOrder) bool {
	track := strings.ToUpper(strings.TrimSpace(row.TrackingNumber))
	if track == "" || row.Status == "cancelled" || order.Stage == model.TradeStageCancelled {
		return false
	}
	hasTracking := false
	for _, existing := range order.TrackingNumbers {
		if strings.ToUpper(strings.TrimSpace(existing)) == track {
			hasTracking = true
			break
		}
	}
	if !hasTracking {
		return true
	}
	if order.Stage != model.TradeStageCompleted && ordoroIsDeal(row.Status) {
		if normalizeTradeShippingStatus(order.ShippingStatus) != tradeParcelShipped || order.ParcelCount == 0 {
			return true
		}
	}
	return false
}

// applyOrdoroExisting decides what to do with an order imported before: a
// record still waiting in the system follows Ordoro when the order ships or
// is cancelled; an active order missing Ordoro's DHL/UPS/FedEx tracking number
// or shipped status gets offered a one-click tracking sync.
func applyOrdoroExisting(row *model.TradeOrdoroRow, order model.TradeImportedOrder) {
	row.ExistingOrderID, row.ExistingOrderNo, row.ExistingStage = order.ID, order.OrderNo, order.Stage
	row.ExistingTracking = strings.Join(order.TrackingNumbers, "、")
	row.ExistingShippingStatus = strings.TrimSpace(order.ShippingStatus)
	row.Action, row.Skip = "", false
	waiting := isOrdoroQuoteStage(order.Stage) && !order.Dealt
	canCancel := order.Stage != model.TradeStageCompleted && order.Stage != model.TradeStageCancelled
	switch {
	case waiting && ordoroIsDeal(row.Status):
		row.Action = model.TradeOrdoroActionUpgrade
	case canCancel && row.Status == "cancelled":
		row.Action = model.TradeOrdoroActionCancel
		row.Problems = []string{}
	case order.Stage == model.TradeStageCancelled && row.Status != "cancelled":
		target := "采购中"
		if ordoroIsDeal(row.Status) {
			target = "业务完成"
		}
		row.SkipReason = "ERP 中已取消（" + order.OrderNo + "），但 Ordoro 仍为" + ordoroStatusLabel(row.Status) + "，可点「恢复并重导」进入" + target
		row.Problems = []string{}
	case waiting:
		row.SkipReason = "此前导入在报价环节（" + order.OrderNo + "），可点「重新导入」直接移入采购中"
		row.Problems = []string{}
	case ordoroNeedsTrackingSync(*row, order):
		row.Action = model.TradeOrdoroActionSyncTracking
		row.Problems = []string{}
	default:
		row.SkipReason = "已导入为 " + order.OrderNo
		row.Problems = []string{}
	}
}

// sheetImportedRefs maps the channel order references found in the photo
// names of workbook-imported orders (1-31822) to those orders.
func (s *TradeService) sheetImportedRefs(userID int64, canViewAll bool) (map[string]string, error) {
	names, err := s.repo.SheetImportedImageNames(userID, canViewAll)
	if err != nil {
		return nil, err
	}
	refs := map[string]string{}
	for orderNo, files := range names {
		for _, name := range files {
			for _, ref := range tradeSheetRefPattern.FindAllString(name, -1) {
				refs[ref] = orderNo
			}
		}
	}
	return refs, nil
}

// ApplyOrdoroOrders imports the chosen Ordoro orders: shipped orders become
// deal orders, others records without prices; records imported before follow
// Ordoro when their order has shipped or been cancelled since.
func (s *TradeService) ApplyOrdoroOrders(userID int64, request *model.TradeOrdoroApplyRequest) (*model.TradeOrdoroImportResult, error) {
	if request == nil || len(request.Orders) == 0 {
		return nil, fmt.Errorf("没有勾选要导入的订单")
	}
	access, client, _, err := s.ordoroImportAccess(userID)
	if err != nil {
		return nil, err
	}
	mode := firstNonEmptyTrade(strings.TrimSpace(request.CustomerMode), model.TradeOrdoroCustomerChannel)
	if mode != model.TradeOrdoroCustomerChannel && mode != model.TradeOrdoroCustomerShipTo {
		return nil, fmt.Errorf("无效的客户归属方式")
	}
	ownerID := userID
	if request.OwnerID > 0 && request.OwnerID != userID {
		if !access.profile.CanViewAllOrders {
			return nil, fmt.Errorf("只有管理员或业务负责人可以把客户分配给其他业务员")
		}
		if _, err := s.userRepo.GetByID(request.OwnerID); err != nil {
			return nil, fmt.Errorf("所选业务员不存在")
		}
		ownerID = request.OwnerID
	}
	if request.ExchangeRate < 0 {
		return nil, fmt.Errorf("汇率不能小于零")
	}
	since, err := parseOrdoroSince(request.Since)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	rows, _, _, err := s.fetchOrdoroRows(ctx, client, since)
	if err != nil {
		return nil, err
	}
	if err := s.matchOrdoroRows(userID, access, rows); err != nil {
		return nil, err
	}
	byNumber := make(map[string]model.TradeOrdoroRow, len(rows))
	for _, row := range rows {
		byNumber[row.OrderNumber] = row
	}

	result := &model.TradeOrdoroImportResult{Months: []string{}, Rows: []model.TradeOrdoroImportRowResult{}}
	months := map[string]bool{}
	createdCustomers := map[string]int64{}
	for _, input := range request.Orders {
		number := strings.TrimSpace(input.OrderNumber)
		row, ok := byNumber[number]
		outcome := model.TradeOrdoroImportRowResult{OrderNumber: number}
		var order *model.TradeOrder
		var err error
		switch {
		case !ok:
			err = fmt.Errorf("Ordoro 中找不到这个订单，请重新预览")
		case input.ForceReimport && row.ExistingInTrash && row.ExistingOrderID > 0:
			if clearErr := s.repo.ClearTrashedImportKey(row.ExistingOrderID, userID, access.profile.CanViewAllOrders); clearErr != nil {
				err = fmt.Errorf("释放回收站旧单导入标记失败：%v", clearErr)
			} else {
				// Re-import trashed order as a fresh clean order using the Ordoro bundled template.
				freshRow := row
				freshRow.Skip = false
				freshRow.ExistingInTrash = false
				if ordoroIsDeal(freshRow.Status) {
					freshRow.Action = model.TradeOrdoroActionDeal
				} else {
					freshRow.Action = model.TradeOrdoroActionRecord
				}
				order, err = s.importOrdoroOrder(userID, ownerID, mode, request.ExchangeRate, request.FeeIncluded, request.FeePercent, freshRow, input, createdCustomers)
				outcome.Status = "created"
				if err == nil {
					outcome.Message = "已按 Ordoro 总金额模板重新导入"
				}
			}
		case input.ForceReimport && row.ExistingOrderID > 0:
			order, err = s.reimportOrdoroOrder(userID, access, request.ExchangeRate, request.FeeIncluded, request.FeePercent, row, input)
			outcome.Status = "updated"
			if err == nil {
				outcome.Message = "已按 Ordoro 总金额重算，保留采购成本与物流"
			}
		case row.Action == model.TradeOrdoroActionDeal || row.Action == model.TradeOrdoroActionRecord:
			order, err = s.importOrdoroOrder(userID, ownerID, mode, request.ExchangeRate, request.FeeIncluded, request.FeePercent, row, input, createdCustomers)
			outcome.Status = "created"
		case row.Action == model.TradeOrdoroActionUpgrade:
			order, err = s.upgradeOrdoroOrder(userID, access, request.ExchangeRate, request.FeeIncluded, request.FeePercent, row, input)
			outcome.Status = "updated"
		case row.Action == model.TradeOrdoroActionCancel:
			order, err = s.cancelOrdoroRecord(userID, access, row)
			outcome.Status = "updated"
		case row.Action == model.TradeOrdoroActionSyncTracking:
			var msg string
			order, msg, err = s.syncOrdoroTrackingOrder(userID, access, row)
			outcome.Status = "updated"
			if err == nil {
				outcome.Message = msg
			}
		default:
			outcome.Status, outcome.OrderID, outcome.OrderNo = "skipped", row.ExistingOrderID, row.ExistingOrderNo
			outcome.Message = firstNonEmptyTrade(row.SkipReason, "无需导入")
		}
		switch {
		case errors.Is(err, repo.ErrTradeOrderAlreadyImported):
			outcome.Status, outcome.Message = "skipped", "之前已导入"
		case err != nil:
			outcome.Status, outcome.Message = "failed", err.Error()
		}
		if order != nil {
			outcome.OrderID, outcome.OrderNo = order.ID, order.OrderNo
			if outcome.Status != "failed" && order.SettlementMonth != "" {
				months[order.SettlementMonth] = true
			}
		}
		switch outcome.Status {
		case "created":
			result.Created++
		case "updated":
			result.Updated++
		case "skipped":
			result.Skipped++
		default:
			result.Failed++
		}
		result.Rows = append(result.Rows, outcome)
	}
	for month := range months {
		result.Months = append(result.Months, month)
	}
	sort.Sort(sort.Reverse(sort.StringSlice(result.Months)))
	if result.Created+result.Updated > 0 {
		_ = s.repo.TouchOrdoroImport(userID)
	}
	return result, nil
}

func ordoroUnitPrice(amount, quantity float64) float64 {
	return math.Round(amount/quantity*10000) / 10000
}

type ordoroDealAmounts struct {
	DealDate      time.Time
	GrossAmount   float64
	GoodsAmount   float64
	FreightAmount float64
	PaymentFee    float64
	FeePercent    float64
}

// splitOrdoroGrossAmount separates Ordoro's gross customer payment
// (e.g. $667.80 = (goods + shipping) * 1.05) into net goods, optional
// customer-paid shipping, and customer-paid PayPal payment fee.
func splitOrdoroGrossAmount(gross, feePercent, freight float64) (goodsTotal, freightOut, paymentFee, netTotal float64, err error) {
	gross = math.Round(nonNegativeTradeValue(gross)*100) / 100
	feePercent = nonNegativeTradeValue(feePercent)
	freight = math.Round(nonNegativeTradeValue(freight)*100) / 100
	if gross <= 0 {
		return 0, 0, 0, 0, fmt.Errorf("已发货订单的金额必须大于零")
	}
	if feePercent > 0 {
		netTotal = math.Round((gross/(1+feePercent/100))*100) / 100
		paymentFee = math.Round((gross-netTotal)*100) / 100
	} else {
		netTotal = gross
		paymentFee = 0
	}
	if freight > netTotal+0.005 {
		return 0, 0, 0, 0, fmt.Errorf("拆分运费（%.2f）不能大于货款与运费小计（%.2f）", freight, netTotal)
	}
	if freight > netTotal {
		freight = netTotal
	}
	goodsTotal = math.Round((netTotal-freight)*100) / 100
	return goodsTotal, freight, paymentFee, netTotal, nil
}

func resolveOrdoroFeePercent(reqIncluded *bool, reqPercent *float64, row model.TradeOrdoroRow, input model.TradeOrdoroApplyOrder) float64 {
	included := row.FeeIncluded
	if reqIncluded != nil {
		included = *reqIncluded
	}
	if input.FeeIncluded != nil {
		included = *input.FeeIncluded
	}
	if !included {
		return 0
	}
	pct := ordoroDefaultPayPalFeePercent
	if reqPercent != nil {
		pct = nonNegativeTradeValue(*reqPercent)
	}
	if input.FeePercent != nil {
		pct = nonNegativeTradeValue(*input.FeePercent)
	}
	return pct
}

func ordoroDealInput(
	row model.TradeOrdoroRow,
	reqIncluded *bool,
	reqPercent *float64,
	input model.TradeOrdoroApplyOrder,
) (ordoroDealAmounts, error) {
	dealDate, err := parseTradeDate(firstNonEmptyTrade(strings.TrimSpace(input.DealDate), row.PlacedDate))
	if err != nil || dealDate == nil {
		return ordoroDealAmounts{}, fmt.Errorf("缺少成交日期")
	}
	freight := nonNegativeTradeValue(input.FreightAmount)
	feePct := resolveOrdoroFeePercent(reqIncluded, reqPercent, row, input)
	if input.GrossAmount > 0 {
		goods, frt, fee, _, err := splitOrdoroGrossAmount(input.GrossAmount, feePct, freight)
		if err != nil {
			return ordoroDealAmounts{}, err
		}
		return ordoroDealAmounts{
			DealDate:      *dealDate,
			GrossAmount:   math.Round(input.GrossAmount*100) / 100,
			GoodsAmount:   goods,
			FreightAmount: frt,
			PaymentFee:    fee,
			FeePercent:    feePct,
		}, nil
	}
	// Backwards-compatible caller sending goods_amount directly.
	// If it matches the raw gross note amount (and fee is included), split off the PayPal fee automatically.
	amount := nonNegativeTradeValue(input.GoodsAmount)
	if amount <= 0 {
		return ordoroDealAmounts{}, fmt.Errorf("已发货订单的货款必须大于零")
	}
	if row.GrossAmount > 0 && feePct > 0 && math.Abs(amount-row.GrossAmount) < 0.015 {
		goods, frt, fee, _, err := splitOrdoroGrossAmount(amount, feePct, freight)
		if err != nil {
			return ordoroDealAmounts{}, err
		}
		return ordoroDealAmounts{
			DealDate:      *dealDate,
			GrossAmount:   math.Round(amount*100) / 100,
			GoodsAmount:   goods,
			FreightAmount: frt,
			PaymentFee:    fee,
			FeePercent:    feePct,
		}, nil
	}
	fee := 0.0
	if feePct > 0 {
		fee = math.Round((amount+freight)*feePct) / 100
	}
	return ordoroDealAmounts{
		DealDate:      *dealDate,
		GrossAmount:   math.Round((amount+freight+fee)*100) / 100,
		GoodsAmount:   math.Round(amount*100) / 100,
		FreightAmount: math.Round(freight*100) / 100,
		PaymentFee:    fee,
		FeePercent:    feePct,
	}, nil
}

func distributeOrdoroFreight(totalFreight float64, quantities []float64, totalQuantity float64) []float64 {
	out := make([]float64, len(quantities))
	if totalFreight <= 0 || totalQuantity <= 0 || len(quantities) == 0 {
		return out
	}
	remaining := math.Round(totalFreight*100) / 100
	for i, qty := range quantities {
		if i == len(quantities)-1 {
			out[i] = math.Max(0, math.Round(remaining*100)/100)
			break
		}
		share := math.Round(totalFreight*(qty/totalQuantity)*100) / 100
		if share > remaining {
			share = remaining
		}
		out[i] = share
		remaining = math.Round((remaining-share)*100) / 100
	}
	return out
}

func (s *TradeService) importOrdoroOrder(
	userID, ownerID int64,
	mode string,
	rate float64,
	reqIncluded *bool,
	reqPercent *float64,
	row model.TradeOrdoroRow,
	input model.TradeOrdoroApplyOrder,
	createdCustomers map[string]int64,
) (*model.TradeOrder, error) {
	deal := row.Action == model.TradeOrdoroActionDeal
	if len(row.Lines) == 0 {
		return nil, fmt.Errorf("Ordoro 订单没有产品")
	}
	var amounts ordoroDealAmounts
	hasRecordAmount := !deal && row.Status != "cancelled" && (input.GrossAmount > 0 || row.GrossAmount > 0)
	if deal {
		var err error
		if amounts, err = ordoroDealInput(row, reqIncluded, reqPercent, input); err != nil {
			return nil, err
		}
	} else if hasRecordAmount {
		// Active unshipped Ordoro orders carry their bundled gross total so profit
		// can be tracked immediately once they enter the purchase stage.
		fallbackInput := input
		if fallbackInput.GrossAmount <= 0 && fallbackInput.GoodsAmount <= 0 {
			fallbackInput.GrossAmount = row.GrossAmount
		}
		parsed, err := ordoroDealInput(row, reqIncluded, reqPercent, fallbackInput)
		if err != nil {
			return nil, err
		}
		amounts = parsed
	}
	shipTo := firstNonEmptyTrade(row.ShipToCompany, row.ShipToName, row.OrderNumber)
	customerID, err := s.ordoroCustomer(ownerID, mode, row, shipTo, createdCustomers)
	if err != nil {
		return nil, err
	}

	totalQuantity := 0.0
	lineQtys := make([]float64, len(row.Lines))
	for i, line := range row.Lines {
		totalQuantity += line.Quantity
		lineQtys[i] = line.Quantity
	}
	if totalQuantity <= 0 {
		return nil, fmt.Errorf("Ordoro 订单的产品数量为零")
	}
	lineFreights := distributeOrdoroFreight(amounts.FreightAmount, lineQtys, totalQuantity)
	items := make([]model.CreateTradeOrderItemRequest, 0, len(row.Lines))
	// In Ordoro bundled mode, NEVER divide the bundled order total into fake
	// per-SKU unit prices — profit is computed directly from OrdoroGrossAmount.
	// Optional freight split is stored only as PI reference (GoodsRevenue is auto-reconciled).
	explicitFreight := (deal || hasRecordAmount) && amounts.FreightAmount > 0
	priced := ordoroLinesPriced(row.Lines, amounts.GoodsAmount)
	for i, line := range row.Lines {
		item := model.CreateTradeOrderItemRequest{SKU: line.SKU, ProductName: line.ProductName, Quantity: line.Quantity}
		if priced {
			item.SalesPrice = line.UnitPrice
		}
		if explicitFreight {
			item.FreightAmount = lineFreights[i]
		}
		items = append(items, item)
	}

	title := row.OrderNumber
	if mode == model.TradeOrdoroCustomerChannel {
		title = shipTo + " · " + row.OrderNumber
	}
	notes := []string{fmt.Sprintf("Ordoro 订单 %s（渠道单号 %s）", row.OrderNumber, firstNonEmptyTrade(row.CartOrderID, "-"))}
	if deal || (hasRecordAmount && amounts.GrossAmount > 0) {
		if amounts.PaymentFee > 0 {
			notes = append(notes, fmt.Sprintf("Ordoro 收入 USD %.2f（含客户支付 PayPal %g%% 手续费 USD %.2f，货款及运费 USD %.2f）",
				amounts.GrossAmount, amounts.FeePercent, amounts.PaymentFee, amounts.GoodsAmount+amounts.FreightAmount))
		} else if amounts.GrossAmount > 0 {
			notes = append(notes, fmt.Sprintf("Ordoro 导入总金额 USD %.2f（整单核算模板）", amounts.GrossAmount))
		}
		if !deal {
			notes = append(notes, "Ordoro 状态："+ordoroStatusLabel(row.Status)+"（已同步总金额，直接进入采购）")
		}
	} else if row.Status == "cancelled" {
		notes = append(notes, "Ordoro 状态：已取消")
	} else {
		notes = append(notes, "Ordoro 状态："+ordoroStatusLabel(row.Status)+"（直接进入采购，待补金额）")
	}
	if row.CustomerNotes != "" {
		notes = append(notes, "客户备注："+row.CustomerNotes)
	}
	request := &model.CreateTradeOrderRequest{
		CustomerID: customerID, OwnerID: ownerID, Title: title, Currency: "USD", DestinationCountry: row.Country,
		ShippingAddress: row.ShippingAddress, Notes: strings.Join(notes, "\n"),
		ImportKey: row.ImportKey, Items: items,
	}
	confirmed, importStage := resolveOrdoroImportStage(row.Status, s.Modules())
	if deal {
		confirmed, importStage = true, model.TradeStageCompleted
	}
	if confirmed {
		request.Confirmed = true
		request.ExchangeRateCNY = rate
		request.PricingMode = model.TradePricingModeOrdoroBundled
		request.ImportStage = importStage
		if deal || (hasRecordAmount && amounts.GrossAmount > 0) {
			request.OrdoroGrossAmount = amounts.GrossAmount
			request.DealDate = amounts.DealDate.Format("2006-01-02")
			request.PaymentFeeAmount = amounts.PaymentFee
			if amounts.PaymentFee > 0 {
				request.PaymentMethod = "PayPal"
			}
		} else {
			request.DealDate = firstNonEmptyTrade(strings.TrimSpace(input.DealDate), row.PlacedDate)
		}
	} else {
		if placed, err := parseTradeDate(row.PlacedDate); err == nil && placed != nil {
			// Cancelled order keeps the month it was placed in, without a deal date.
			request.SettlementMonth = s.Modules().SettlementMonthFor(*placed)
		}
	}
	order, err := s.CreateOrder(userID, request)
	if err != nil {
		return nil, err
	}
	if !deal && row.Status == "cancelled" {
		if err := s.repo.AdvanceOrder(order.ID, userID, true, model.TradeStageInquiry, model.TradeStageCancelled, "Ordoro 中已取消"); err != nil {
			return order, fmt.Errorf("记录已创建，但标记取消失败：%v", err)
		}
		s.notifyOrderUpdated(order.ID)
	}
	if deal {
		if err := s.saveOrdoroParcel(order.ID, row); err != nil {
			return order, err
		}
	}
	return order, nil
}

func (s *TradeService) ordoroCustomer(ownerID int64, mode string, row model.TradeOrdoroRow, shipTo string, createdCustomers map[string]int64) (int64, error) {
	var customerID int64
	var customer *model.TradeCustomer
	if mode == model.TradeOrdoroCustomerChannel {
		customerID = row.ChannelCustomerID
		name := cleanTradePartyText(firstNonEmptyTrade(row.SalesChannel, "Ordoro"))
		customer = &model.TradeCustomer{
			OwnerID: ownerID, Name: name, CompanyName: "",
			Source: "manual", CustomerLevel: "B", Tags: []string{}, Notes: "由 Ordoro 导入（销售渠道）",
		}
	} else {
		customerID = row.MatchedCustomerID
		cleanShipTo := cleanTradePartyText(shipTo)
		customer = &model.TradeCustomer{
			OwnerID: ownerID, Name: cleanShipTo, CompanyName: normalizeTradeDistinctCompany(cleanShipTo, row.ShipToCompany), ContactName: cleanTradePartyText(row.ShipToName),
			Country: row.Country, Source: "manual", CustomerLevel: "B", Tags: []string{}, Notes: "由 Ordoro 导入（收货方）",
		}
	}
	if customerID > 0 {
		return customerID, nil
	}
	key := tradeSheetNameKey(customer.Country + customer.Name)
	if id := createdCustomers[key]; id > 0 {
		return id, nil
	}
	if candidates, findErr := s.repo.FindCustomersByNormalizedName(ownerID, customer.Name); findErr == nil {
		if existing := matchExistingOwnerCustomerByName(candidates, customer.Name, customer.CompanyName); existing != nil {
			createdCustomers[key] = existing.ID
			return existing.ID, nil
		}
	}
	if err := validateTradeCustomerLengths(customer); err != nil {
		return 0, err
	}
	if err := s.repo.CreateCustomer(customer); err != nil {
		return 0, err
	}
	createdCustomers[key] = customer.ID
	return customer.ID, nil
}

// mergeOrdoroParcel merges an Ordoro tracking number & carrier into an order's
// existing parcels without losing freight costs, forwarder hub, notes, or boxes,
// and assigns unassigned packing groups when no boxes have been placed yet so the
// order can proceed to completion without a missing-box blocker.
func mergeOrdoroParcel(
	existingParcels []model.TradeParcel,
	existingShip *model.TradeShipment,
	groups []model.TradePackingGroup,
	carrier, trackingNo string,
	shipDate *time.Time,
) ([]model.TradeParcel, *model.TradeShipment) {
	track := strings.TrimSpace(trackingNo)
	normTrack := strings.ToUpper(track)
	resolvedCarrier := firstNonEmptyTrade(strings.TrimSpace(carrier), ordoroCarrierName("", track))

	parcels := make([]model.TradeParcel, len(existingParcels))
	for i, p := range existingParcels {
		copied := p
		if p.Boxes != nil {
			copied.Boxes = append([]model.TradeParcelBox(nil), p.Boxes...)
		} else {
			copied.Boxes = []model.TradeParcelBox{}
		}
		parcels[i] = copied
	}

	targetIdx := -1
	for i := range parcels {
		if strings.ToUpper(strings.TrimSpace(parcels[i].TrackingNo)) == normTrack {
			targetIdx = i
			break
		}
	}
	if targetIdx < 0 {
		for i := range parcels {
			if strings.TrimSpace(parcels[i].TrackingNo) == "" {
				targetIdx = i
				break
			}
		}
	}

	defaultHub := ""
	existingNotes := ""
	if existingShip != nil {
		defaultHub = strings.TrimSpace(existingShip.ForwarderHub)
		existingNotes = strings.TrimSpace(existingShip.ActualFreightNotes)
	}

	if targetIdx >= 0 {
		p := &parcels[targetIdx]
		if resolvedCarrier != "" {
			p.Carrier = resolvedCarrier
		}
		p.TrackingNo = track
		p.ShippingStatus = tradeParcelShipped
		if shipDate != nil && p.ShipDate == nil {
			p.ShipDate = shipDate
		}
		if p.ForwarderHub == "" && defaultHub != "" {
			p.ForwarderHub = defaultHub
		}
		if strings.TrimSpace(p.ActualFreightCurrency) == "" {
			p.ActualFreightCurrency = "CNY"
			p.ActualFreightToCNYRate = 1
		}
	} else {
		parcel := model.TradeParcel{
			ParcelNo:               len(parcels) + 1,
			ForwarderHub:           defaultHub,
			Carrier:                resolvedCarrier,
			TrackingNo:             track,
			ShippingStatus:         tradeParcelShipped,
			ShipDate:               shipDate,
			ActualFreightCurrency:  "CNY",
			ActualFreightToCNYRate: 1,
			Boxes:                  []model.TradeParcelBox{},
		}
		// Only copy order-level shipment freight onto Parcel #1 when no parcels existed yet
		// so existing multi-parcel freight sums are never double-counted.
		if len(parcels) == 0 && existingShip != nil && existingShip.ActualFreightAmount > 0 {
			parcel.ActualFreightCurrency = firstNonEmptyTrade(strings.TrimSpace(existingShip.ActualFreightCurrency), "CNY")
			parcel.ActualFreightAmount = existingShip.ActualFreightAmount
			parcel.ActualFreightToCNYRate = existingShip.ActualFreightToCNYRate
			if strings.EqualFold(parcel.ActualFreightCurrency, "CNY") && parcel.ActualFreightToCNYRate <= 0 {
				parcel.ActualFreightToCNYRate = 1
			}
			parcel.Notes = existingNotes
		}
		parcels = append(parcels, parcel)
		targetIdx = len(parcels) - 1
	}

	// Normalize 1-based parcel numbering.
	for i := range parcels {
		parcels[i].ParcelNo = i + 1
	}

	// If the order has packing groups and zero boxes are assigned across all parcels,
	// assign every packing group to the synced parcel so completion isn't blocked.
	if len(groups) > 0 {
		totalAssigned := 0
		for _, p := range parcels {
			for _, b := range p.Boxes {
				totalAssigned += b.Copies
			}
		}
		if totalAssigned == 0 {
			boxes := make([]model.TradeParcelBox, 0, len(groups))
			for _, g := range groups {
				if g.Copies > 0 {
					boxes = append(boxes, model.TradeParcelBox{GroupNo: g.GroupNo, Copies: g.Copies})
				}
			}
			parcels[targetIdx].Boxes = boxes
		}
	}

	summary := tradeParcelSummary(parcels)
	if summary.ForwarderHub == "" && defaultHub != "" {
		summary.ForwarderHub = defaultHub
	}
	if existingNotes != "" && strings.TrimSpace(summary.ActualFreightNotes) == "" {
		summary.ActualFreightNotes = existingNotes
	}
	if summary.ActualFreightAmount <= 0 && existingShip != nil && existingShip.ActualFreightAmount > 0 {
		summary.ActualFreightCurrency = firstNonEmptyTrade(strings.TrimSpace(existingShip.ActualFreightCurrency), "CNY")
		summary.ActualFreightAmount = existingShip.ActualFreightAmount
		summary.ActualFreightToCNYRate = existingShip.ActualFreightToCNYRate
		if strings.EqualFold(summary.ActualFreightCurrency, "CNY") && summary.ActualFreightToCNYRate <= 0 {
			summary.ActualFreightToCNYRate = 1
		}
	}
	if existingShip != nil && existingShip.ActualFreightConfirmed {
		summary.ActualFreightConfirmed = true
	}
	return parcels, summary
}

func (s *TradeService) saveOrdoroParcel(orderID int64, row model.TradeOrdoroRow) error {
	if strings.TrimSpace(row.TrackingNumber) == "" {
		return nil
	}
	existingParcels, _ := s.repo.ListParcels(orderID)
	existingShip, _ := s.repo.GetShipment(orderID)
	groups, _ := s.repo.ListPackingGroups(orderID)
	var shipDate *time.Time
	if parsed, err := parseTradeDate(row.ShipDate); err == nil {
		shipDate = parsed
	}
	parcels, summary := mergeOrdoroParcel(existingParcels, existingShip, groups, row.Carrier, row.TrackingNumber, shipDate)
	if err := s.repo.ReplaceParcels(orderID, parcels, summary); err != nil {
		return fmt.Errorf("订单已保存，但物流信息保存失败：%v", err)
	}
	s.notifyOrderUpdated(orderID)
	return nil
}

// syncOrdoroTrackingOrder syncs DHL/UPS/FedEx tracking number and shipped status
// from Ordoro onto an already-imported ERP order without modifying prices, costs,
// freight amounts, or stage.
func (s *TradeService) syncOrdoroTrackingOrder(userID int64, access *tradeUserAccess, row model.TradeOrdoroRow) (*model.TradeOrder, string, error) {
	if strings.TrimSpace(row.TrackingNumber) == "" {
		return nil, "", fmt.Errorf("Ordoro 订单 %s 尚未填写快递运单号", row.OrderNumber)
	}
	order, err := s.repo.GetOrder(row.ExistingOrderID, userID, true)
	if err != nil || !s.canViewTradeOrder(userID, order, access) {
		return nil, "", fmt.Errorf("订单 %s 不存在或无权同步运单号", row.ExistingOrderNo)
	}
	canSync := access.profile.CanViewAllOrders ||
		order.OwnerID == userID ||
		access.positionCodes["logistics"] ||
		access.positionCodes["forwarder"]
	if !canSync {
		return nil, "", fmt.Errorf("无权同步订单 %s 的快递运单号", order.OrderNo)
	}
	if order.Stage == model.TradeStageCancelled {
		return nil, "", fmt.Errorf("订单 %s 已取消，不能同步运单号", order.OrderNo)
	}
	if order.OrdoroOrderNumber == "" {
		_ = s.repo.AttachOrdoroImportIdentity(order.ID, row.ImportKey, row.OrderNumber, userID)
	}
	if err := s.saveOrdoroParcel(order.ID, row); err != nil {
		return nil, "", err
	}
	updated, err := s.GetOrder(userID, order.ID)
	if err != nil {
		return order, "", nil
	}
	carrierLabel := strings.TrimSpace(firstNonEmptyTrade(row.Carrier, ordoroCarrierName("", row.TrackingNumber)))
	trackLabel := strings.TrimSpace(strings.TrimSpace(carrierLabel+" "+row.TrackingNumber))
	msg := fmt.Sprintf("已同步运单号 %s（已发货），原运费与成本已保留", trackLabel)
	if updated.Stage == model.TradeStageShipment {
		blockers := tradeOrderAdvanceBlockersWith(updated, tradeModulesForOrder(updated, s.Modules()))
		if len(blockers) == 0 {
			msg = fmt.Sprintf("已同步运单号 %s（已发货），已满足完结条件，可直接点击「完成」", trackLabel)
		}
	}
	return updated, msg, nil
}

// SyncOrderOrdoroTracking fetches the latest tracking info directly from Ordoro
// for a single ERP order (triggered from the shipment panel inside order details).
func (s *TradeService) SyncOrderOrdoroTracking(userID, orderID int64, realActorID ...int64) (*model.TradeOrder, string, error) {
	order, err := s.GetOrder(userID, orderID)
	if err != nil {
		return nil, "", fmt.Errorf("业务单不存在或无权访问")
	}
	if order.Stage == model.TradeStageCancelled {
		return nil, "", fmt.Errorf("已取消的业务单不能同步运单号")
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, "", err
	}
	canSync := access.profile.CanViewAllOrders ||
		order.OwnerID == userID ||
		access.positionCodes["logistics"] ||
		access.positionCodes["forwarder"]
	if !canSync && order.Stage == model.TradeStageShipment {
		allowed, _, _ := s.canOperateStageForStage(userID, order, model.TradeStageShipment)
		canSync = allowed
	}
	if !canSync {
		return nil, "", fmt.Errorf("当前岗位无权同步该订单的 Ordoro 运单号")
	}
	ordoroNo := orderOrdoroNumber(order)
	if ordoroNo == "" {
		return nil, "", fmt.Errorf("该订单尚未关联 Ordoro 单号，请先关联后再同步")
	}
	client, _, clientErr := s.ordoroClientForOrder(userID, order, realActorID...)
	if clientErr != nil {
		return nil, "", clientErr
	}
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	liveOrder, err := client.getOrder(ctx, ordoroNo)
	if err != nil {
		return nil, "", fmt.Errorf("读取 Ordoro 订单 %s 失败：%v", ordoroNo, err)
	}
	row := buildOrdoroRow(*liveOrder, nil)
	row.ExistingOrderID = order.ID
	row.ExistingOrderNo = order.OrderNo
	if strings.TrimSpace(row.TrackingNumber) == "" {
		return nil, "", fmt.Errorf("Ordoro 订单 %s 目前尚未填写快递运单号（当前状态：%s）", ordoroNo, ordoroStatusLabel(row.Status))
	}
	return s.syncOrdoroTrackingOrder(userID, access, row)
}

func (s *TradeService) loadOrdoroRecord(userID int64, access *tradeUserAccess, row model.TradeOrdoroRow) (*model.TradeOrder, error) {
	order, err := s.repo.GetOrder(row.ExistingOrderID, userID, true)
	if err != nil || !s.canViewTradeOrder(userID, order, access) || (!access.profile.CanViewAllOrders && order.OwnerID != userID) {
		return nil, fmt.Errorf("记录 %s 不存在或无权修改", row.ExistingOrderNo)
	}
	if !isOrdoroQuoteStage(order.Stage) || order.DealDate != nil {
		return nil, fmt.Errorf("记录 %s 已在系统中推进，请手动处理", order.OrderNo)
	}
	return order, nil
}

// upgradeOrdoroOrder turns a record imported before into a deal order once
// its Ordoro order has shipped: prices, deal date, completion and tracking.
func (s *TradeService) upgradeOrdoroOrder(
	userID int64,
	access *tradeUserAccess,
	rate float64,
	reqIncluded *bool,
	reqPercent *float64,
	row model.TradeOrdoroRow,
	input model.TradeOrdoroApplyOrder,
) (*model.TradeOrder, error) {
	amounts, err := ordoroDealInput(row, reqIncluded, reqPercent, input)
	if err != nil {
		return nil, err
	}
	order, err := s.loadOrdoroRecord(userID, access, row)
	if err != nil {
		return nil, err
	}
	items, err := s.repo.ListOrderItems(order.ID)
	if err != nil {
		return nil, err
	}
	totalQuantity := 0.0
	lineQtys := make([]float64, len(items))
	for i, item := range items {
		effQty := math.Max(0, item.Quantity-item.CancelledQuantity)
		if tradeItemUnavailable(&item) || tradeItemDeclined(&item) {
			effQty = 0
		}
		totalQuantity += effQty
		lineQtys[i] = effQty
	}
	if totalQuantity <= 0 {
		return nil, fmt.Errorf("记录 %s 没有产品数量", order.OrderNo)
	}
	explicitFreight := amounts.FreightAmount > 0
	lineFreights := distributeOrdoroFreight(amounts.FreightAmount, lineQtys, totalQuantity)
	matchedLinePrices := matchOrdoroLinePrices(items, row.Lines, amounts.GoodsAmount)
	confirmedStatus := "客户确认"
	for index := range items {
		item := &items[index]
		// Update ONLY quote/freight/status so purchase_price, supplier_name,
		// warehouse quantities, images, and workflow_data can NEVER be overwritten.
		nextQuoted := item.QuotedPrice
		if order.PricingMode != model.TradePricingModeOrdoroBundled {
			nextQuoted = 0
		}
		if price, ok := matchedLinePrices[index]; ok {
			nextQuoted = price
		}
		nextFreight := item.FreightAmount
		if explicitFreight {
			nextFreight = lineFreights[index]
		} else if order.PricingMode != model.TradePricingModeOrdoroBundled {
			nextFreight = 0
		}
		if err := s.repo.UpdateOrderItemPricing(order.ID, item.ID, nextQuoted, nextFreight, &confirmedStatus); err != nil {
			return nil, err
		}
	}
	var pmPtr *string
	if amounts.PaymentFee > 0 {
		pm := "PayPal"
		pmPtr = &pm
	}
	effectiveCurrency := firstNonEmptyTrade(strings.TrimSpace(order.Currency), "USD")
	effectiveRate := order.QuoteExchangeRateCNY
	if rate > 0 {
		effectiveRate = normalizeTradeOrderRate(effectiveCurrency, rate)
	}
	if err := s.repo.UpdateOrderPricingHeader(order.ID, effectiveCurrency, effectiveRate, amounts.PaymentFee, pmPtr); err != nil {
		return nil, err
	}
	if err := s.repo.UpdateOrderPricingMode(order.ID, model.TradePricingModeOrdoroBundled, amounts.GrossAmount); err != nil {
		return nil, err
	}
	if err := s.repo.RecalculateOrderTotal(order.ID); err != nil {
		return nil, err
	}
	month := s.Modules().SettlementMonthFor(amounts.DealDate)
	if err := s.repo.UpdateOrderDeal(order.ID, &amounts.DealDate, month, nil); err != nil {
		return nil, err
	}
	fromStage := firstNonEmptyTrade(order.Stage, model.TradeStageInquiry)
	if err := s.repo.AdvanceOrder(order.ID, userID, true, fromStage, model.TradeStageCompleted, "Ordoro 已发货，转为成交订单"); err != nil {
		return nil, err
	}
	order.SettlementMonth = month
	if row.TrackingNumber != "" {
		if existingParcels, pErr := s.repo.ListParcels(order.ID); pErr == nil && len(existingParcels) == 0 {
			if err := s.saveOrdoroParcel(order.ID, row); err != nil {
				return order, err
			}
		}
	}
	s.notifyOrderUpdated(order.ID)
	return order, nil
}

func (s *TradeService) cancelOrdoroRecord(userID int64, access *tradeUserAccess, row model.TradeOrdoroRow) (*model.TradeOrder, error) {
	order, err := s.repo.GetOrder(row.ExistingOrderID, userID, true)
	if err != nil || !s.canViewTradeOrder(userID, order, access) || (!access.profile.CanViewAllOrders && order.OwnerID != userID) {
		return nil, fmt.Errorf("记录 %s 不存在或无权修改", row.ExistingOrderNo)
	}
	if order.Stage == model.TradeStageCompleted || order.Stage == model.TradeStageCancelled {
		return nil, fmt.Errorf("记录 %s 当前状态不可自动取消，请手动处理", order.OrderNo)
	}
	fromStage := firstNonEmptyTrade(order.Stage, model.TradeStageInquiry)
	if err := s.repo.AdvanceOrder(order.ID, userID, true, fromStage, model.TradeStageCancelled, "Ordoro 中已取消"); err != nil {
		return nil, err
	}
	s.notifyOrderUpdated(order.ID)
	return order, nil
}

// reimportOrdoroOrder refreshes an already-imported order in-place using the
// Ordoro bundled total-amount profit model: it sets pricing_mode=ordoro_bundled,
// ordoro_gross_amount and 5% PayPal payment_fee_amount, clears legacy fake
// per-SKU selling prices, and preserves existing purchase prices, suppliers,
// forwarder freight, exchange rate (unless newly specified), photos, and parcels.
func (s *TradeService) reimportOrdoroOrder(
	userID int64,
	access *tradeUserAccess,
	rate float64,
	reqIncluded *bool,
	reqPercent *float64,
	row model.TradeOrdoroRow,
	input model.TradeOrdoroApplyOrder,
) (*model.TradeOrder, error) {
	order, err := s.repo.GetOrder(row.ExistingOrderID, userID, true)
	if err != nil || !s.canViewTradeOrder(userID, order, access) {
		return nil, fmt.Errorf("订单 %s 不存在或无权重新导入", row.ExistingOrderNo)
	}
	if !access.profile.CanViewAllOrders && order.OwnerID != userID {
		return nil, fmt.Errorf("只有订单负责人、业务负责人或管理员可以重新导入订单 %s", order.OrderNo)
	}
	if row.Status == "cancelled" {
		return nil, fmt.Errorf("Ordoro 订单 %s 已取消，无法覆盖有效ERP订单", row.OrderNumber)
	}
	wasCancelledOrQuote := order.Stage == model.TradeStageCancelled || isOrdoroQuoteStage(order.Stage)

	effectiveInput := input
	if effectiveInput.GrossAmount <= 0 && effectiveInput.GoodsAmount <= 0 && row.GrossAmount > 0 {
		effectiveInput.GrossAmount = row.GrossAmount
	}
	amounts, err := ordoroDealInput(row, reqIncluded, reqPercent, effectiveInput)
	if err != nil {
		return nil, err
	}

	items, err := s.repo.ListOrderItems(order.ID)
	if err != nil {
		return nil, err
	}
	totalQuantity := 0.0
	originalQty := 0.0
	lineQtys := make([]float64, len(items))
	for i, item := range items {
		if (!tradeItemUnavailable(&item) && !tradeItemDeclined(&item)) || item.CancelledQuantity > 0 {
			originalQty += nonNegativeTradeValue(item.Quantity)
		}
		effQty := math.Max(0, item.Quantity-item.CancelledQuantity)
		if tradeItemUnavailable(&item) || tradeItemDeclined(&item) {
			effQty = 0
		}
		totalQuantity += effQty
		lineQtys[i] = effQty
	}
	lineFreights := distributeOrdoroFreight(amounts.FreightAmount, lineQtys, totalQuantity)
	matchedLinePrices := matchOrdoroLinePrices(items, row.Lines, amounts.GoodsAmount)
	for index := range items {
		item := &items[index]
		// Update ONLY quoted_price & freight_amount in-place via targeted SQL so
		// purchase_price, supplier_name, purchase_currency, received/accepted/packed
		// quantities, photos, packing lists, labels, and workflow_data are 100% preserved!
		nextQuoted := item.QuotedPrice
		if order.PricingMode != model.TradePricingModeOrdoroBundled {
			nextQuoted = 0
		}
		if price, ok := matchedLinePrices[index]; ok {
			nextQuoted = price
		}
		nextFreight := item.FreightAmount
		if amounts.FreightAmount > 0 {
			nextFreight = lineFreights[index]
		} else if order.PricingMode != model.TradePricingModeOrdoroBundled {
			nextFreight = 0
		}
		item.QuotedPrice = nextQuoted
		item.FreightAmount = nextFreight
		if item.CancelFreightRefund > nextFreight {
			item.CancelFreightRefund = nextFreight
		}
		var statusPtr *string
		if wasCancelledOrQuote {
			confirmedStatus := "客户确认"
			statusPtr = &confirmedStatus
		}
		if err := s.repo.UpdateOrderItemPricing(order.ID, item.ID, nextQuoted, nextFreight, statusPtr); err != nil {
			return nil, err
		}
	}

	effectiveCurrency := firstNonEmptyTrade(strings.TrimSpace(order.Currency), "USD")
	effectiveRate := order.QuoteExchangeRateCNY
	if rate > 0 {
		effectiveRate = normalizeTradeOrderRate(effectiveCurrency, rate)
	}
	var pmPtr *string
	if amounts.PaymentFee > 0 {
		pm := "PayPal"
		pmPtr = &pm
	}
	if err := s.repo.UpdateOrderPricingHeader(order.ID, effectiveCurrency, effectiveRate, amounts.PaymentFee, pmPtr); err != nil {
		return nil, err
	}
	if err := s.repo.UpdateOrderPricingMode(order.ID, model.TradePricingModeOrdoroBundled, amounts.GrossAmount); err != nil {
		return nil, err
	}
	if err := s.repo.AttachOrdoroImportIdentity(order.ID, row.ImportKey, row.OrderNumber, userID); err != nil {
		return nil, err
	}

	// Re-sync customer shortage credit ledger if any line had shortage converted to credit.
	order.PricingMode = model.TradePricingModeOrdoroBundled
	order.OrdoroGrossAmount = amounts.GrossAmount
	order.PaymentFeeAmount = amounts.PaymentFee
	order.Currency = effectiveCurrency
	for index := range items {
		item := &items[index]
		if item.CancelledQuantity > 0 && item.CancelSettlement == model.TradeShortageSettlementCredit && order.CustomerID > 0 {
			creditAmount := tradeShortageValue(order, item, item.CancelledQuantity, item.CancelFreightRefund, originalQty)
			skuLabel := firstNonEmptyTrade(item.SKU, item.ProductName, fmt.Sprintf("第%d行", item.LineNo))
			note := fmt.Sprintf("订单 %s 产品 %s 缺货 %g 件转客户挂账余额（Ordoro重导同步）", order.OrderNo, skuLabel, item.CancelledQuantity)
			_ = s.repo.SyncOrderItemShortageCredit(order.CustomerID, order.ID, item.ID, order.Currency, creditAmount, note, userID)
		}
	}

	if err := s.repo.RecalculateOrderTotal(order.ID); err != nil {
		return nil, err
	}

	// Ordoro orders never stay stuck in cancelled (when live Ordoro is still active)
	// or customer-quotation stages: promote/restore straight to completed (when shipped)
	// or purchase (when awaiting fulfillment).
	if ordoroIsDeal(row.Status) {
		if order.DealDate == nil {
			month := s.Modules().SettlementMonthFor(amounts.DealDate)
			if err := s.repo.UpdateOrderDeal(order.ID, &amounts.DealDate, month, nil); err != nil {
				return nil, err
			}
			order.SettlementMonth = month
		}
		if wasCancelledOrQuote {
			note := "Ordoro 重新导入并已发货，转为成交订单"
			if order.Stage == model.TradeStageCancelled {
				note = "Ordoro 重新导入恢复并归档完成"
			}
			if err := s.repo.AdvanceOrder(order.ID, userID, true, order.Stage, model.TradeStageCompleted, note); err != nil {
				return nil, err
			}
		}
	} else if row.Status != "cancelled" && wasCancelledOrQuote {
		if order.DealDate == nil {
			month := s.Modules().SettlementMonthFor(amounts.DealDate)
			if err := s.repo.UpdateOrderDeal(order.ID, &amounts.DealDate, month, nil); err != nil {
				return nil, err
			}
			order.SettlementMonth = month
		}
		note := "Ordoro 订单直接进入采购中"
		if order.Stage == model.TradeStageCancelled {
			note = "Ordoro 重新导入恢复订单，直接进入采购中"
		}
		_, targetStage := resolveOrdoroImportStage(row.Status, s.Modules())
		if err := s.repo.AdvanceOrder(order.ID, userID, true, order.Stage, targetStage, note); err != nil {
			return nil, err
		}
	}
	// Always merge Ordoro tracking number (DHL / UPS / FedEx / etc.) safely without
	// overwriting existing freight costs, boxes, or multi-parcel entries.
	if strings.TrimSpace(row.TrackingNumber) != "" {
		_ = s.saveOrdoroParcel(order.ID, row)
	}
	s.notifyOrderUpdated(order.ID)
	return s.GetOrder(userID, order.ID)
}

func ordoroStatusLabel(status string) string {
	switch status {
	case "shipped":
		return "已发货"
	case "awaiting_fulfillment":
		return "待发货"
	case "cancelled":
		return "已取消"
	default:
		return status
	}
}

func buildOrdoroRow(order ordoroOrder, channels map[int64]string) model.TradeOrdoroRow {
	address := order.ShippingAddress
	row := model.TradeOrdoroRow{
		OrderNumber: strings.TrimSpace(order.OrderNumber), Status: order.Status,
		ShipToName: strings.TrimSpace(address.Name), ShipToCompany: strings.TrimSpace(address.Company),
		Country:         ordoroCountryName(address.Country),
		ShippingAddress: ordoroAddressText(address),
		CustomerNotes:   strings.TrimSpace(order.NotesFromCustomer),
		Lines:           []model.TradeOrdoroLine{}, Problems: []string{},
	}
	row.ImportKey = ordoroImportPrefix + row.OrderNumber
	if placed, ok := parseOrdoroTime(order.OrderPlacedDate); ok {
		row.PlacedDate = placed.In(time.Local).Format("2006-01-02")
	}
	if order.SalesChannel != nil {
		row.SalesChannel = channels[order.SalesChannel.ID]
	}
	lineTotal := 0.0
	for _, line := range order.Lines {
		if row.CartOrderID == "" {
			row.CartOrderID = strings.TrimSpace(line.CartOrderID)
		}
		if line.Quantity <= 0 {
			continue
		}
		unit := line.ItemPrice
		if line.TotalPrice > 0 {
			unit = line.TotalPrice / line.Quantity
		}
		name := firstNonEmptyTrade(line.OrderLineProductName, line.ProductName, line.SKU)
		row.Lines = append(row.Lines, model.TradeOrdoroLine{SKU: importedPartNumber(firstNonEmptyTrade(line.SKU, name)), ProductName: name, Quantity: line.Quantity, UnitPrice: unit})
		lineTotal += unit * line.Quantity
	}
	if row.CartOrderID == "" {
		if _, rest, ok := strings.Cut(row.OrderNumber, "-"); ok {
			row.CartOrderID = rest
		}
	}
	if amount, ok := ordoroNoteAmount(order.InternalNotes); ok {
		netTotal := math.Round((amount/(1+ordoroDefaultPayPalFeePercent/100))*100) / 100
		row.GrossAmount = math.Round(amount*100) / 100
		row.GoodsAmount = netTotal
		row.PaymentFeeAmount = math.Round((row.GrossAmount-netTotal)*100) / 100
		row.FeeIncluded = true
		row.AmountSource = "notes"
		if lineTotal > 0 && lineTotal <= netTotal && ordoroLinesPriced(row.Lines, lineTotal) {
			row.FreightAmount = math.Round((netTotal-lineTotal)*100) / 100
			row.GoodsAmount = math.Round(lineTotal*100) / 100
		}
	} else if len(ordoroAmountPattern.FindAllString(order.InternalNotes, 2)) > 1 {
		row.Problems = append(row.Problems, "备注含多笔金额，未识别最终实付，请手动核对总额")
	} else if lineTotal > 0 {
		row.FreightAmount = nonNegativeTradeValue(order.ShippingAmount)
		rounded := math.Round((lineTotal+row.FreightAmount+order.TaxAmount-order.DiscountAmount)*100) / 100
		row.GrossAmount = rounded
		row.GoodsAmount = rounded - row.FreightAmount
		row.FeeIncluded = false
		row.AmountSource = "lines"
	}
	if tracking := strings.TrimSpace(order.ShippingInfo.TrackingNumber); tracking != "" {
		row.TrackingNumber = tracking
		row.Carrier = ordoroCarrierName(order.ShippingInfo.CarrierName, tracking)
		if shipped, ok := parseOrdoroTime(order.ShippingInfo.ShipDate); ok {
			row.ShipDate = shipped.In(time.Local).Format("2006-01-02")
		}
	}

	switch {
	case len(row.Lines) == 0:
		row.Skip, row.SkipReason = true, "订单没有产品"
		return row
	case row.PlacedDate == "":
		row.Skip, row.SkipReason = true, "缺少下单日期"
		return row
	}
	if !ordoroIsDeal(row.Status) {
		row.Action = model.TradeOrdoroActionRecord
		return row
	}
	row.Action = model.TradeOrdoroActionDeal
	if row.GoodsAmount <= 0 {
		row.Problems = append(row.Problems, "Ordoro 里没有金额，请填写货款")
	}
	if len(row.Lines) > 1 {
		row.Problems = append(row.Problems, "多个产品，采用 Ordoro 整单核算模板（不强拆假单价），直接填采购单价和货代运费算利润")
	}
	return row
}

// flagOrdoroSplitAmounts warns when shipped parts of a split order
// (1-1-32332 and 1-1-32332-1) carry the same note amount, which usually means
// the amount of the whole order was copied to every part.
func flagOrdoroSplitAmounts(rows []model.TradeOrdoroRow) {
	groups := map[string][]int{}
	for index, row := range rows {
		checkAmount := row.GrossAmount
		if checkAmount <= 0 {
			checkAmount = row.GoodsAmount
		}
		if row.Skip || checkAmount <= 0 {
			continue
		}
		base := row.OrderNumber
		if match := ordoroSplitPattern.FindStringSubmatch(base); match != nil {
			base = match[1]
		}
		key := fmt.Sprintf("%s|%.2f", base, checkAmount)
		groups[key] = append(groups[key], index)
	}
	for _, indexes := range groups {
		if len(indexes) < 2 {
			continue
		}
		numbers := make([]string, 0, len(indexes))
		for _, index := range indexes {
			numbers = append(numbers, rows[index].OrderNumber)
		}
		for _, index := range indexes {
			if rows[index].Action != model.TradeOrdoroActionDeal && rows[index].Status != "awaiting_fulfillment" {
				continue
			}
			rows[index].Problems = append(rows[index].Problems,
				fmt.Sprintf("拆分订单 %s 的金额相同，可能是整单金额被重复记录，请核对货款", strings.Join(numbers, "、")))
		}
	}
}

func ordoroLinesPriced(lines []model.TradeOrdoroLine, goods float64) bool {
	if goods <= 0 || len(lines) == 0 {
		return false
	}
	total := 0.0
	for _, line := range lines {
		if line.UnitPrice <= 0 {
			return false
		}
		total += line.Quantity * line.UnitPrice
	}
	return math.Abs(total-goods) < 0.005
}

var ordoroPaidPattern = regexp.MustCompile(`(?i)(?:\bpaid|\btotal|实付|总计)\s*[:：=]?\s*(?:USD\s*)?\$?\s*([0-9][0-9,]*(?:\.[0-9]+)?)`)

func ordoroNoteAmount(note string) (float64, bool) {
	matches := ordoroPaidPattern.FindAllStringSubmatch(note, -1)
	if len(matches) > 0 {
		return parseTradeSheetAmount(matches[len(matches)-1][1])
	}
	if len(ordoroAmountPattern.FindAllString(note, 2)) > 1 {
		return 0, false
	}
	match := ordoroAmountPattern.FindStringSubmatch(note)
	if match == nil {
		return 0, false
	}
	amount, ok := parseTradeSheetAmount(match[1])
	return amount, ok && amount > 0
}

func parseOrdoroTime(value string) (time.Time, bool) {
	value = strings.TrimSpace(value)
	if value == "" {
		return time.Time{}, false
	}
	parsed, err := time.Parse(time.RFC3339Nano, value)
	return parsed, err == nil
}

func ordoroCountryName(code string) string {
	code = strings.ToUpper(strings.TrimSpace(code))
	if name := ordoroCountryNames[code]; name != "" {
		return name
	}
	return code
}

func ordoroCarrierName(name, tracking string) string {
	lower := strings.ToLower(strings.TrimSpace(name))
	switch {
	case lower == "":
		return tradeSheetCarrier(tracking)
	case lower == "ups" || strings.HasPrefix(lower, "ups_") || strings.HasPrefix(lower, "ups "):
		return "UPS"
	case lower == "fedex" || strings.HasPrefix(lower, "fedex_") || strings.HasPrefix(lower, "fedex "):
		return "FedEx"
	case lower == "dhl" || strings.HasPrefix(lower, "dhl_") || strings.HasPrefix(lower, "dhl "):
		return "DHL"
	case lower == "usps" || strings.HasPrefix(lower, "usps_") || strings.HasPrefix(lower, "usps "):
		return "USPS"
	case lower == "tnt" || strings.HasPrefix(lower, "tnt_") || strings.HasPrefix(lower, "tnt "):
		return "TNT"
	case lower == "ems" || strings.HasPrefix(lower, "ems_"):
		return "EMS"
	case lower == "sf" || lower == "sf_express" || strings.Contains(lower, "sf express"):
		return "顺丰"
	case lower == "aramex":
		return "Aramex"
	case lower == "dpd":
		return "DPD"
	default:
		return strings.ToUpper(strings.TrimSpace(name))
	}
}

func ordoroAddressText(address ordoroAddress) string {
	cityLine := strings.TrimSpace(strings.Join(nonEmptyOrdoroParts(address.City, strings.TrimSpace(address.State+" "+address.Zip)), ", "))
	lines := nonEmptyOrdoroParts(
		address.Name, address.Company, address.Street1, address.Street2, cityLine,
		strings.ToUpper(strings.TrimSpace(address.Country)), address.Phone,
	)
	return strings.Join(lines, "\n")
}

func nonEmptyOrdoroParts(values ...string) []string {
	parts := make([]string, 0, len(values))
	for _, value := range values {
		if value = strings.TrimSpace(value); value != "" {
			parts = append(parts, value)
		}
	}
	return parts
}

// matchOrdoroLinePrices maps ERP order item slice indexes to unit prices from
// Ordoro lines by normalized SKU (exact SKU+quantity match first, then SKU queue)
// so reordered, inserted, or deleted ERP items still receive accurate unit prices.
func matchOrdoroLinePrices(items []model.TradeOrderItem, lines []model.TradeOrdoroLine, goodsAmount float64) map[int]float64 {
	matched := make(map[int]float64)
	if len(items) == 0 || len(lines) == 0 || !ordoroLinesPriced(lines, goodsAmount) {
		return matched
	}
	usedLine := make([]bool, len(lines))
	// Pass 1: exact normalized SKU + quantity match
	for itemIdx, item := range items {
		sku := importedPartNumber(item.SKU)
		if sku == "" {
			continue
		}
		for lineIdx, line := range lines {
			if usedLine[lineIdx] {
				continue
			}
			if importedPartNumber(line.SKU) == sku && item.Quantity == line.Quantity {
				matched[itemIdx] = line.UnitPrice
				usedLine[lineIdx] = true
				break
			}
		}
	}
	// Pass 2: fallback normalized SKU match for items whose quantity was split/edited
	for itemIdx, item := range items {
		if _, ok := matched[itemIdx]; ok {
			continue
		}
		sku := importedPartNumber(item.SKU)
		if sku == "" {
			continue
		}
		for lineIdx, line := range lines {
			if usedLine[lineIdx] {
				continue
			}
			if importedPartNumber(line.SKU) == sku {
				matched[itemIdx] = line.UnitPrice
				usedLine[lineIdx] = true
				break
			}
		}
	}
	return matched
}
