package service

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"yaerp/internal/model"
	"yaerp/internal/repo"
)

var (
	ErrTradeFollowupForbidden        = errors.New("当前岗位无权访问或记录报价跟进")
	ErrTradeSupplierHistoryForbidden = errors.New("当前岗位无权查询历史采购报价")
)

func isTradeQuoteStage(stage string) bool {
	return stage == model.TradeStageInquiry ||
		stage == model.TradeStageSupplierQuote ||
		stage == model.TradeStageQuotation
}

func tradeOrderHasPaidContract(order *model.TradeOrder) bool {
	if order == nil {
		return false
	}
	for _, item := range order.Items {
		if item.WorkflowData != nil && item.WorkflowData["paid_contract"] == true {
			return true
		}
	}
	return false
}

func normalizeQuoteFollowupChannel(channel string) (string, error) {
	c := strings.ToLower(strings.TrimSpace(channel))
	if c == "" {
		return "whatsapp", nil
	}
	switch c {
	case "whatsapp", "email", "wechat", "phone", "other":
		return c, nil
	default:
		return "", fmt.Errorf("无效的跟进渠道：%s", channel)
	}
}

func normalizeQuoteFollowupStatus(status string) (string, error) {
	s := strings.ToLower(strings.TrimSpace(status))
	if s == "" {
		return "following", nil
	}
	switch s {
	case "following", "sent_quote", "negotiating", "high_intent", "on_hold", "won", "lost":
		return s, nil
	default:
		return "", fmt.Errorf("无效的跟进状态：%s", status)
	}
}

func parseQuoteFollowupTime(raw string) (*time.Time, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, nil
	}
	layouts := []string{
		time.RFC3339,
		"2006-01-02T15:04:05",
		"2006-01-02T15:04",
		"2006-01-02 15:04:05",
		"2006-01-02 15:04",
		"2006-01-02",
	}
	for _, layout := range layouts {
		var parsed time.Time
		var err error
		if layout == time.RFC3339 {
			parsed, err = time.Parse(layout, raw)
		} else {
			parsed, err = time.ParseInLocation(layout, raw, time.Local)
		}
		if err == nil {
			if layout == "2006-01-02" {
				// Anchor date-only reminders to 18:00 local time so "due today"
				// stays highlighted throughout the business day without flipping
				// overdue at midnight.
				parsed = time.Date(parsed.Year(), parsed.Month(), parsed.Day(), 18, 0, 0, 0, time.Local)
			}
			return &parsed, nil
		}
	}
	return nil, fmt.Errorf("下次跟进时间格式无效，请使用 YYYY-MM-DD 格式")
}

// ListQuoteFollowups lists all salesperson follow-up entries on a quotation.
// Strictly gated on CanViewCustomer so procurement/warehouse roles get 403.
func (s *TradeService) ListQuoteFollowups(userID, orderID int64) ([]model.TradeQuoteFollowup, error) {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, err
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !s.canViewTradeOrder(userID, order, access) {
		return nil, sql.ErrNoRows
	}
	orderAccess, err := s.orderAccessForUser(userID, order, access)
	if err != nil {
		return nil, err
	}
	if !orderAccess.CanViewCustomer {
		return nil, ErrTradeFollowupForbidden
	}
	return s.repo.ListQuoteFollowups(orderID)
}

// CreateQuoteFollowup records a post-quote customer follow-up note, updates
// the order's follow-up summary / reminder date, and optionally marks the
// quotation as lost (cancelling the pre-deal quote cleanly).
func (s *TradeService) CreateQuoteFollowup(userID, orderID int64, request *model.CreateTradeQuoteFollowupRequest) (*model.TradeOrder, error) {
	if request == nil {
		return nil, fmt.Errorf("跟进内容不能为空")
	}
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, err
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !s.canViewTradeOrder(userID, order, access) {
		return nil, sql.ErrNoRows
	}
	orderAccess, err := s.orderAccessForUser(userID, order, access)
	if err != nil {
		return nil, err
	}
	if !orderAccess.CanManageFollowups {
		return nil, ErrTradeFollowupForbidden
	}
	channel, err := normalizeQuoteFollowupChannel(request.Channel)
	if err != nil {
		return nil, err
	}
	status, err := normalizeQuoteFollowupStatus(request.Status)
	if err != nil {
		return nil, err
	}
	nextAt, err := parseQuoteFollowupTime(request.NextFollowupAt)
	if err != nil {
		return nil, err
	}
	content := strings.TrimSpace(request.Content)
	lostReason := strings.TrimSpace(request.LostReason)
	markingLost := request.MarkLost || status == "lost"
	if markingLost {
		if !isTradeQuoteStage(order.Stage) {
			return nil, fmt.Errorf("当前业务单已处于「%s」阶段，不能再标记为报价丢单", tradeStageLabelForOrder(order, order.Stage))
		}
		if !access.profile.CanViewAllOrders && order.OwnerID != userID {
			return nil, fmt.Errorf("只有业务单负责人、业务负责人或管理员可以将报价标记为丢单取消")
		}
		status = "lost"
		nextAt = nil
		if lostReason == "" {
			lostReason = content
		}
		if content == "" {
			if lostReason != "" {
				content = "客户未成交：" + lostReason
			} else {
				content = "标记客户未成交（丢单）"
			}
		}
	}
	if content == "" {
		return nil, fmt.Errorf("请填写跟进内容")
	}
	if len([]rune(content)) > 2000 {
		return nil, fmt.Errorf("跟进内容不能超过 2000 字")
	}
	cancelQuote := request.MarkLost && isTradeQuoteStage(order.Stage)
	cancelNote := ""
	if cancelQuote {
		cancelNote = "报价丢单"
		if lostReason != "" {
			cancelNote += "：" + lostReason
		}
	}
	if _, err := s.repo.CreateQuoteFollowupWithCancel(
		orderID, userID, request.QuoteRoundID, channel, status, content, nextAt, lostReason,
		cancelQuote, order.Stage, cancelNote,
	); err != nil {
		return nil, err
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

func (s *TradeService) DeleteQuoteFollowup(userID, orderID, followupID int64) (*model.TradeOrder, error) {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, err
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !s.canViewTradeOrder(userID, order, access) {
		return nil, sql.ErrNoRows
	}
	orderAccess, err := s.orderAccessForUser(userID, order, access)
	if err != nil {
		return nil, err
	}
	if !orderAccess.CanManageFollowups {
		return nil, ErrTradeFollowupForbidden
	}
	existing, err := s.repo.GetQuoteFollowup(orderID, followupID)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanViewAllOrders && existing.CreatedBy != userID {
		return nil, ErrTradeFollowupForbidden
	}
	if err := s.repo.DeleteQuoteFollowup(orderID, followupID); err != nil {
		return nil, err
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

// ConvertQuoteToOrder converts a pre-deal customer quotation (inquiry /
// supplier_quote / quotation) into a confirmed paid fulfillment order,
// preserving all SKUs, customer product photos, adopted supplier prices, and
// selling prices, while cleanly moving the record into the 「成交订单」 ledger.
func (s *TradeService) ConvertQuoteToOrder(userID, orderID int64, request *model.ConvertTradeQuoteToOrderRequest) (*model.TradeOrder, error) {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, err
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !s.canViewTradeOrder(userID, order, access) {
		return nil, sql.ErrNoRows
	}
	orderAccess, err := s.orderAccessForUser(userID, order, access)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanViewAllOrders && !(order.OwnerID == userID && orderAccess.CanViewCustomerPricing) {
		return nil, ErrTradeFollowupForbidden
	}
	if !isTradeQuoteStage(order.Stage) {
		return nil, fmt.Errorf("当前业务单已处于「%s」阶段，只有客户报价阶段的单据可以转为成交订单", tradeStageLabelForOrder(order, order.Stage))
	}
	if order.Source == "ai_import" && order.DataStatus == "importing" {
		return nil, fmt.Errorf("AI 导入仍在处理中，请等待系统完成导入后再转为成交订单")
	}
	if order.Source == "ai_import" && len(order.AIMissingFields) > 0 {
		return nil, fmt.Errorf("AI 导入订单仍有待补字段（%s），请先补全后再转为成交订单", strings.Join(order.AIMissingFields, "、"))
	}
	if request == nil {
		request = &model.ConvertTradeQuoteToOrderRequest{}
	}
	if (request.ExchangeRateCNY != nil && *request.ExchangeRateCNY < 0) ||
		(request.PaymentFeeAmount != nil && *request.PaymentFeeAmount < 0) {
		return nil, fmt.Errorf("汇率或手续费不能小于零")
	}
	dealDate, err := parseTradeDate(request.DealDate)
	if err != nil {
		return nil, fmt.Errorf("成交日期格式无效")
	}
	if dealDate == nil {
		today := time.Now()
		dealDate = &today
	}
	settlementMonth, err := s.resolveSettlementMonth(request.SettlementMonth, dealDate, time.Now())
	if err != nil {
		return nil, err
	}
	currency := strings.ToUpper(strings.TrimSpace(request.Currency))
	if currency == "" {
		currency = strings.ToUpper(firstNonEmptyTrade(order.Currency, "USD"))
	}
	rate := order.QuoteExchangeRateCNY
	if request.ExchangeRateCNY != nil && *request.ExchangeRateCNY > 0 {
		rate = *request.ExchangeRateCNY
	}
	rate = normalizeTradeOrderRate(currency, rate)
	paymentFee := order.PaymentFeeAmount
	if request.PaymentFeeAmount != nil {
		paymentFee = nonNegativeTradeValue(*request.PaymentFeeAmount)
	}
	var paymentMethodPtr *string
	if pm := strings.TrimSpace(request.PaymentMethod); pm != "" {
		paymentMethodPtr = &pm
	}

	items, err := s.repo.ListOrderItems(orderID)
	if err != nil {
		return nil, err
	}
	if len(tradeActiveItems(items)) == 0 {
		return nil, fmt.Errorf("没有有效可采购的产品，无法转为成交订单")
	}
	overrides := make(map[int64]model.ConvertTradeQuoteItemInput, len(request.Items))
	for _, it := range request.Items {
		if (it.SalesPrice != nil && *it.SalesPrice < 0) || (it.FreightAmount != nil && *it.FreightAmount < 0) {
			return nil, fmt.Errorf("产品销售价或运费不能小于零")
		}
		if it.OrderItemID > 0 {
			overrides[it.OrderItemID] = it
		}
	}
	itemUpdates := make([]repo.ConvertQuoteToOrderItemUpdate, 0, len(items))
	for index := range items {
		item := &items[index]
		if tradeItemExcluded(item) {
			continue
		}
		wf := make(map[string]any, len(item.WorkflowData)+1)
		for k, v := range item.WorkflowData {
			wf[k] = v
		}
		wf["paid_contract"] = true
		if strings.TrimSpace(tradeString(wf["purchase_status"])) == "" {
			wf["purchase_status"] = tradePurchasePending
		}
		quotedPrice := item.QuotedPrice
		freightAmount := item.FreightAmount
		if ov, ok := overrides[item.ID]; ok {
			if ov.SalesPrice != nil {
				quotedPrice = *ov.SalesPrice
			}
			if ov.FreightAmount != nil {
				freightAmount = *ov.FreightAmount
			}
		}
		status := item.Status
		if status == "" || status == "pending" || status == "待询价" || status == "待供应商报价" || status == "待报价" || status == "已报价" {
			status = "客户确认"
		}
		itemUpdates = append(itemUpdates, repo.ConvertQuoteToOrderItemUpdate{
			ItemID:        item.ID,
			QuotedPrice:   quotedPrice,
			FreightAmount: freightAmount,
			Status:        status,
			WorkflowData:  wf,
		})
	}

	effectiveOrder := *order
	if scope := strings.TrimSpace(request.DeliveryScope); scope != "" {
		effectiveOrder.DeliveryScope = model.NormalizeTradeDeliveryScope(scope)
	}
	targetStage := confirmedOrderStartStageForOrder(&effectiveOrder, s.Modules())
	if targetStage == model.TradeStageReceiving {
		targetStage = model.TradeStagePurchase
	}
	note := strings.TrimSpace(request.Note)
	if note == "" {
		note = fmt.Sprintf("报价成交转入订单（成交日期 %s）", dealDate.Format("2006-01-02"))
	}
	if err := s.repo.ConvertQuoteToOrderTx(repo.ConvertQuoteToOrderParams{
		OrderID:         orderID,
		UserID:          userID,
		ExpectedStage:   order.Stage,
		TargetStage:     targetStage,
		DeliveryScope:   request.DeliveryScope,
		DealDate:        dealDate,
		SettlementMonth: settlementMonth,
		Currency:        currency,
		ExchangeRateCNY: rate,
		PaymentFee:      paymentFee,
		PaymentMethod:   paymentMethodPtr,
		Note:            note,
		ItemUpdates:     itemUpdates,
	}); err != nil {
		return nil, err
	}
	if order.ChannelID != nil {
		_, _ = s.channelSvc.CreateMessage(userID, *order.ChannelID, ChannelMessageInput{
			Content:      fmt.Sprintf("客户报价 %s 已成交转为正式订单，进入【%s】阶段。", order.OrderNo, tradeStageLabelForOrder(&effectiveOrder, targetStage)),
			InternalOnly: true,
		})
	}
	notifyOrder := &effectiveOrder
	notifyOrder.Stage = targetStage
	notifyOrder.DealDate = dealDate
	notifyOrder.SettlementMonth = settlementMonth
	if fresh, freshErr := s.repo.GetOrder(orderID, userID, true); freshErr == nil && fresh != nil {
		notifyOrder = fresh
	}
	if targetStage != model.TradeStageCompleted {
		s.notifyStageAssigneesWithContext(notifyOrder, targetStage, "报价已成交转订单，请及时处理", tradeStageNotifyOptions{
			ActorID:      userID,
			FromStage:    order.Stage,
			Action:       "convert",
			ChangeDetail: strings.TrimSpace(request.Note),
		})
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

// ListSupplierQuoteHistory returns historical purchase quotes across BOTH
// trade_supplier_quotes and trade_order_items (with purchase_price > 0).
// Strictly gated on CanViewSupplierPricing: salespersons ALWAYS get 403.
func (s *TradeService) ListSupplierQuoteHistory(userID int64, search string, supplierID int64, limit int) (*model.TradeSupplierQuoteHistoryResponse, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanViewSupplierPricing {
		return nil, ErrTradeSupplierHistoryForbidden
	}
	records, err := s.repo.ListSupplierQuoteHistory(search, supplierID, limit)
	if err != nil {
		return nil, err
	}
	if len(records) > 0 {
		itemIDs := make([]int64, 0, len(records))
		seen := make(map[int64]struct{}, len(records))
		for idx := range records {
			// Procurement-only seats must not see confirmed customer deal selling
			// prices on historical order_purchase rows.
			if !access.profile.CanViewProfit && records[idx].Source == "order_purchase" {
				records[idx].QuotedUnitPrice = 0
				records[idx].QuoteCurrency = ""
			}
			if records[idx].OrderItemID > 0 {
				if _, ok := seen[records[idx].OrderItemID]; !ok {
					seen[records[idx].OrderItemID] = struct{}{}
					itemIDs = append(itemIDs, records[idx].OrderItemID)
				}
			}
		}
		if len(itemIDs) > 0 {
			if imagesMap, imgErr := s.itemImagesWithURLs(itemIDs, false); imgErr == nil {
				for idx := range records {
					if imgs := imagesMap[records[idx].OrderItemID]; len(imgs) > 0 {
						records[idx].Images = imgs
					}
				}
			}
		}
	}
	return &model.TradeSupplierQuoteHistoryResponse{
		Records: records,
	}, nil
}

// authorizeSupplierQuoteWrite checks that the user has supplier-pricing write
// permissions (admin/manager or dedicated procurement role — NEVER sales) and
// that the order is in a quotation stage (inquiry, supplier_quote, quotation).
// When autoAdvanceInquiry is true and the order is still in inquiry, it
// advances inquiry -> supplier_quote automatically.
func (s *TradeService) authorizeSupplierQuoteWrite(userID int64, order *model.TradeOrder, autoAdvanceInquiry bool) error {
	if order == nil {
		return fmt.Errorf("业务单不存在")
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return err
	}
	if !s.canViewTradeOrder(userID, order, access) {
		return fmt.Errorf("业务单不存在或无权访问")
	}
	orderAccess, err := s.orderAccessForUser(userID, order, access)
	if err != nil {
		return err
	}
	if !isTradeQuoteStage(order.Stage) {
		return fmt.Errorf("当前业务单已处于「%s」阶段，请在采购明细中维护采购价", tradeStageLabelForOrder(order, order.Stage))
	}
	if !orderAccess.CanEditSupplierQuotes {
		return fmt.Errorf("只有采购岗位、供应商询价岗位或业务负责人可以维护供应商报价")
	}
	if autoAdvanceInquiry && order.Stage == model.TradeStageInquiry {
		if err := s.repo.AdvanceOrder(order.ID, userID, true, model.TradeStageInquiry, model.TradeStageSupplierQuote, "采购录入供应商报价，自动进入供应商询价"); err != nil {
			return err
		}
		order.Stage = model.TradeStageSupplierQuote
	}
	return nil
}

// autoSelectSingleSupplierQuotes adopts a newly added supplier quote for any
// order item that doesn't yet have a selected supplier quote, so procurement
// doesn't have to do an extra click when only one supplier price is entered.
func (s *TradeService) autoSelectMissingSupplierQuotes(orderID, userID int64) {
	quotes, err := s.repo.ListSupplierQuotes(orderID)
	if err != nil || len(quotes) == 0 {
		return
	}
	hasSelected := make(map[int64]bool)
	latestByItem := make(map[int64]int64)
	for _, q := range quotes {
		if q.IsSelected {
			hasSelected[q.OrderItemID] = true
		}
		if q.UnitPrice <= 0 {
			continue
		}
		if _, exists := latestByItem[q.OrderItemID]; !exists {
			latestByItem[q.OrderItemID] = q.ID
		}
	}
	for itemID, quoteID := range latestByItem {
		if !hasSelected[itemID] {
			_ = s.repo.SelectSupplierQuote(orderID, quoteID, userID)
		}
	}
}
