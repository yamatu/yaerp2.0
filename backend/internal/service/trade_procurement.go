package service

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"yaerp/internal/model"
)

var (
	ErrTradeProcurementForbidden = errors.New("当前岗位无权访问或操作采购工作台")
)

func tradeItemEffectiveQty(item *model.TradeOrderItem) float64 {
	if item == nil {
		return 0
	}
	orig := nonNegativeTradeValue(item.Quantity)
	cancelled := math.Min(orig, nonNegativeTradeValue(item.CancelledQuantity))
	return math.Max(0, orig-cancelled)
}

func tradeItemPurchaseStatus(item *model.TradeOrderItem) string {
	if item == nil {
		return tradePurchasePending
	}
	return normalizeTradePurchaseStatus(firstNonEmptyTrade(tradeWorkflowString(item, "purchase_status"), item.Status))
}

func tradeItemShortageAlert(item *model.TradeOrderItem) bool {
	if item == nil || item.WorkflowData == nil {
		return false
	}
	v, _ := item.WorkflowData["shortage_alert"].(bool)
	return v
}

func reconcileTradePurchaseItemStatus(item *model.TradeOrderItem, rawWorkflow map[string]any) {
	if item == nil {
		return
	}
	if item.WorkflowData == nil {
		item.WorkflowData = map[string]any{}
	}
	effQty := tradeItemEffectiveQty(item)
	purchasedQty := nonNegativeTradeValue(tradeWorkflowFloat(item, "purchased_qty"))
	_, qtyProvided := rawWorkflow["purchased_qty"]
	rawStatus, statusProvided := rawWorkflow["purchase_status"]
	statusStr := strings.TrimSpace(tradeString(rawStatus))

	status := normalizeTradePurchaseStatus(firstNonEmptyTrade(tradeWorkflowString(item, "purchase_status"), item.Status))
	if statusProvided && statusStr != "" {
		status = normalizeTradePurchaseStatus(statusStr)
	}

	switch status {
	case tradePurchaseNotBought:
		purchasedQty = 0
		setTradeWorkflowValue(item, "purchased_qty", float64(0))
		setTradeWorkflowValue(item, "purchase_status", tradePurchaseNotBought)
		item.Status = tradePurchaseNotBought
		setTradeItemNotBought(item, true)
		return
	default:
		setTradeItemNotBought(item, false)
	}

	if qtyProvided && (!statusProvided || statusStr == "") {
		switch {
		case effQty > 0 && purchasedQty >= effQty:
			status = tradePurchaseBought
		case purchasedQty > 0 && purchasedQty < effQty:
			status = tradePurchasePartial
		default:
			status = tradePurchasePending
		}
	} else if status == tradePurchaseBought && purchasedQty <= 0 && effQty > 0 {
		purchasedQty = effQty
	} else if status == tradePurchasePartial && effQty > 0 && purchasedQty >= effQty {
		status = tradePurchaseBought
	} else if status == tradePurchasePending && qtyProvided && purchasedQty == 0 {
		purchasedQty = 0
	}

	if purchasedQty > 0 {
		setTradeWorkflowValue(item, "purchased_qty", purchasedQty)
	} else {
		delete(item.WorkflowData, "purchased_qty")
	}
	setTradeWorkflowValue(item, "purchase_status", status)
	item.Status = status
}

func canAccessTradeProcurement(access *tradeUserAccess) bool {
	if access == nil {
		return false
	}
	if access.profile.CanViewAllOrders {
		return true
	}
	if access.positionCodes["sales"] || access.positionCodes["quotation"] {
		return false
	}
	return access.profile.CanViewSupplierPricing && (access.positionCodes["sourcing"] || access.positionCodes["purchasing"])
}

func applyTradeProcurementItemPatch(
	order *model.TradeOrder,
	item *model.TradeOrderItem,
	patch *model.TradeProcurementItemUpdate,
	userID int64,
) (bool, error) {
	if order == nil || item == nil || patch == nil {
		return false, fmt.Errorf("采购明细参数不能为空")
	}
	if item.WorkflowData == nil {
		item.WorkflowData = map[string]any{}
	}
	if patch.PurchasePrice != nil && (*patch.PurchasePrice < 0 || math.IsNaN(*patch.PurchasePrice) || math.IsInf(*patch.PurchasePrice, 0)) {
		return false, fmt.Errorf("采购单价不能小于零")
	}
	if patch.PurchasedQty != nil && (*patch.PurchasedQty < 0 || math.IsNaN(*patch.PurchasedQty) || math.IsInf(*patch.PurchasedQty, 0)) {
		return false, fmt.Errorf("已采数量不能小于零")
	}
	if patch.WeightKG != nil && (*patch.WeightKG < 0 || math.IsNaN(*patch.WeightKG) || math.IsInf(*patch.WeightKG, 0)) {
		return false, fmt.Errorf("单件重量不能小于零")
	}
	if patch.CostExchangeRate != nil && (*patch.CostExchangeRate < 0 || math.IsNaN(*patch.CostExchangeRate) || math.IsInf(*patch.CostExchangeRate, 0)) {
		return false, fmt.Errorf("成本换算率不能小于零")
	}

	if patch.SupplierName != nil {
		name := strings.TrimSpace(*patch.SupplierName)
		if len([]rune(name)) > 160 {
			return false, fmt.Errorf("供应商名称不能超过 160 字")
		}
		item.SupplierName = name
	}
	if patch.SupplierWebsiteName != nil {
		site := strings.TrimSpace(*patch.SupplierWebsiteName)
		if len([]rune(site)) > 120 {
			return false, fmt.Errorf("供应商网站名称不能超过 120 字")
		}
		item.SupplierWebsiteName = site
	}
	if patch.SupplierLink != nil {
		cleanLink, err := sanitizeSupplierLink(*patch.SupplierLink)
		if err != nil {
			return false, err
		}
		item.SupplierLink = cleanLink
	}
	if patch.PurchaseCurrency != nil {
		cur, err := normalizeTradePurchaseCurrency(*patch.PurchaseCurrency)
		if err != nil {
			return false, err
		}
		item.PurchaseCurrency = cur
	}
	if patch.WeightKG != nil {
		item.WeightKG = nonNegativeTradeValue(*patch.WeightKG)
	}
	if patch.PurchasePrice != nil {
		item.PurchasePrice = nonNegativeTradeValue(*patch.PurchasePrice)
		if strings.TrimSpace(item.PurchaseCurrency) == "" {
			item.PurchaseCurrency = "CNY"
		}
	}
	if patch.CostExchangeRate != nil {
		if *patch.CostExchangeRate == 0 {
			delete(item.WorkflowData, "cost_exchange_rate")
		} else {
			setTradeWorkflowValue(item, "cost_exchange_rate", *patch.CostExchangeRate)
		}
	}

	setTrimmedWorkflowString := func(key string, ptr *string, maxRunes int) error {
		if ptr == nil {
			return nil
		}
		val := strings.TrimSpace(*ptr)
		if len([]rune(val)) > maxRunes {
			return fmt.Errorf("%s不能超过 %d 个字符", key, maxRunes)
		}
		if val == "" {
			delete(item.WorkflowData, key)
		} else {
			setTradeWorkflowValue(item, key, val)
		}
		return nil
	}
	if err := setTrimmedWorkflowString("supplier_carrier", patch.SupplierCarrier, 80); err != nil {
		return false, err
	}
	if err := setTrimmedWorkflowString("supplier_tracking_no", patch.SupplierTrackingNo, 120); err != nil {
		return false, err
	}
	if err := setTrimmedWorkflowString("purchase_order_no", patch.PurchaseOrderNo, 120); err != nil {
		return false, err
	}
	if err := setTrimmedWorkflowString("purchase_note", patch.PurchaseNote, 500); err != nil {
		return false, err
	}
	if patch.PurchaseDate != nil {
		raw := strings.TrimSpace(*patch.PurchaseDate)
		if raw == "" {
			delete(item.WorkflowData, "purchase_date")
		} else {
			parsed, err := parseTradeDate(raw)
			if err != nil {
				return false, fmt.Errorf("采购日期格式无效，请使用 YYYY-MM-DD")
			}
			setTradeWorkflowValue(item, "purchase_date", parsed.Format("2006-01-02"))
		}
	}
	if patch.ExpectedArrivalDate != nil {
		raw := strings.TrimSpace(*patch.ExpectedArrivalDate)
		if raw == "" {
			delete(item.WorkflowData, "expected_arrival_date")
		} else {
			parsed, err := parseTradeDate(raw)
			if err != nil {
				return false, fmt.Errorf("预计到货日期格式无效，请使用 YYYY-MM-DD")
			}
			setTradeWorkflowValue(item, "expected_arrival_date", parsed.Format("2006-01-02"))
		}
	}

	// Purchase status & partial purchased_qty reconciliation
	effQty := tradeItemEffectiveQty(item)
	prevStatus := tradeItemPurchaseStatus(item)
	nextStatus := prevStatus
	statusExplicit := patch.PurchaseStatus != nil && strings.TrimSpace(*patch.PurchaseStatus) != ""
	if statusExplicit {
		nextStatus = normalizeTradePurchaseStatus(*patch.PurchaseStatus)
	}
	if nextStatus == tradePurchaseNotBought && tradeStageAtOrAfter(order.Stage, model.TradeStagePacking) {
		return false, fmt.Errorf("订单已进入%s阶段，不能直接将产品改为「没买到」，请先发起退回采购或登记缺货退款", tradeStageLabelForOrder(order, order.Stage))
	}

	if patch.PurchasedQty != nil {
		qty := nonNegativeTradeValue(*patch.PurchasedQty)
		if qty > 0 {
			setTradeWorkflowValue(item, "purchased_qty", qty)
		} else {
			delete(item.WorkflowData, "purchased_qty")
		}
		if !statusExplicit {
			switch {
			case effQty > 0 && qty >= effQty:
				nextStatus = tradePurchaseBought
			case qty > 0 && qty < effQty:
				nextStatus = tradePurchasePartial
			default:
				nextStatus = tradePurchasePending
			}
		}
	}

	if nextStatus == tradePurchaseNotBought {
		delete(item.WorkflowData, "purchased_qty")
		setTradeWorkflowValue(item, "purchase_status", tradePurchaseNotBought)
		setTradeItemNotBought(item, true)
		if order.Stage == model.TradeStagePurchase {
			item.Status = tradePurchaseNotBought
		}
	} else {
		setTradeItemNotBought(item, false)
		if nextStatus == tradePurchaseBought && tradeWorkflowFloat(item, "purchased_qty") <= 0 && effQty > 0 {
			setTradeWorkflowValue(item, "purchased_qty", effQty)
		}
		if nextStatus == tradePurchasePartial && effQty > 0 && tradeWorkflowFloat(item, "purchased_qty") >= effQty {
			nextStatus = tradePurchaseBought
		}
		if (nextStatus == tradePurchaseBought || nextStatus == tradePurchasePartial) && tradeWorkflowString(item, "purchase_date") == "" {
			setTradeWorkflowValue(item, "purchase_date", time.Now().Format("2006-01-02"))
		}
		setTradeWorkflowValue(item, "purchase_status", nextStatus)
		if order.Stage == model.TradeStagePurchase {
			item.Status = nextStatus
		}
	}

	// Procurement shortage / stock-out alert (does not modify customer financial settlement)
	shortageTriggered := false
	if patch.ShortageAlert != nil {
		if *patch.ShortageAlert {
			if !tradeItemShortageAlert(item) {
				shortageTriggered = true
			}
			setTradeWorkflowValue(item, "shortage_alert", true)
			note := ""
			if patch.ShortageNote != nil {
				note = strings.TrimSpace(*patch.ShortageNote)
			} else {
				note = tradeWorkflowString(item, "shortage_note")
			}
			if len([]rune(note)) > 300 {
				return false, fmt.Errorf("缺货说明不能超过 300 字")
			}
			if note != "" {
				setTradeWorkflowValue(item, "shortage_note", note)
			}
			setTradeWorkflowValue(item, "shortage_alert_at", time.Now().UTC().Format(time.RFC3339))
			setTradeWorkflowValue(item, "shortage_alert_by", userID)
		} else {
			delete(item.WorkflowData, "shortage_alert")
			delete(item.WorkflowData, "shortage_note")
			delete(item.WorkflowData, "shortage_alert_at")
			delete(item.WorkflowData, "shortage_alert_by")
		}
	} else if patch.ShortageNote != nil && tradeItemShortageAlert(item) {
		note := strings.TrimSpace(*patch.ShortageNote)
		if len([]rune(note)) > 300 {
			return false, fmt.Errorf("缺货说明不能超过 300 字")
		}
		if note == "" {
			delete(item.WorkflowData, "shortage_note")
		} else {
			setTradeWorkflowValue(item, "shortage_note", note)
		}
	}

	return shortageTriggered, nil
}

func (s *TradeService) ensureSupplierByName(userID int64, name, currency, orderNo string) (*model.TradeSupplier, error) {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" || s.repo == nil {
		return nil, nil
	}
	if existing, err := s.repo.FindSupplierByName(trimmed); err == nil && existing != nil {
		return nil, nil
	} else if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}
	cur := strings.ToUpper(strings.TrimSpace(currency))
	if cur == "" {
		cur = "CNY"
	}
	sup := &model.TradeSupplier{
		OwnerID:         userID,
		Name:            cleanTradePartyText(trimmed),
		CompanyName:     "",
		DefaultCurrency: cur,
		Status:          "active",
		Notes:           fmt.Sprintf("采购执行（%s）时自动建档", orderNo),
	}
	if err := s.repo.CreateSupplier(userID, sup); err != nil {
		return nil, err
	}
	return sup, nil
}

func (s *TradeService) notifyProcurementShortageAlert(actorID int64, order *model.TradeOrder, flaggedItems []string) {
	if order == nil || len(flaggedItems) == 0 || s.automationRepo == nil {
		return
	}
	recipientSet := make(map[int64]struct{})
	if order.OwnerID > 0 && order.OwnerID != actorID {
		recipientSet[order.OwnerID] = struct{}{}
	}
	if s.userRepo != nil {
		if adminIDs, err := s.userRepo.ListAdminIDs(); err == nil {
			for _, id := range adminIDs {
				if id > 0 && id != actorID {
					recipientSet[id] = struct{}{}
				}
			}
		}
	}
	if len(recipientSet) == 0 {
		return
	}
	recipients := make([]int64, 0, len(recipientSet))
	for id := range recipientSet {
		recipients = append(recipients, id)
	}
	actorName := ""
	if names := s.resolveUsernames([]int64{actorID}); len(names) > 0 {
		actorName = names[actorID]
	}
	summary := strings.Join(flaggedItems, "；")
	meta, _ := json.Marshal(map[string]any{
		"order_id":   order.ID,
		"order_no":   order.OrderNo,
		"stage":      order.Stage,
		"action":     "shortage_alert",
		"actor_id":   actorID,
		"actor_name": actorName,
	})
	entityID := order.ID
	createdFor, err := s.automationRepo.CreateNotifications(recipients, model.UserNotification{
		NotificationType: "trade_workflow",
		Title:            fmt.Sprintf("采购缺货预警 · %s", order.OrderNo),
		Content:          fmt.Sprintf("%s 反馈缺货/断货风险：%s，请尽快与客户确认退款、转挂账或替代方案。", firstNonEmptyTrade(actorName, "采购员"), summary),
		LinkURL:          fmt.Sprintf("/trade?view=orders&order=%d", order.ID),
		EntityType:       "trade_order",
		EntityID:         &entityID,
		Metadata:         meta,
	})
	if err == nil && len(createdFor) > 0 && s.notificationHook != nil {
		go s.notificationHook(createdFor)
	}
}

// ProcurementQueue returns a cross-month, role-redacted procurement workbench
// payload covering sourcing quotes, active purchase orders, rework orders,
// partial/missing warehouse arrivals, shortage alerts, and missing purchase costs.
func (s *TradeService) ProcurementQueue(userID int64, search string) (*model.TradeProcurementQueueResponse, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !canAccessTradeProcurement(access) {
		return nil, ErrTradeProcurementForbidden
	}
	filter := model.TradeOrderFilter{
		Search:            strings.TrimSpace(search),
		CanSearchSupplier: true,
	}
	orders, err := s.repo.ListOrdersScoped(userID, access.profile.CanViewAllOrders, tradeOrderScopeStages(access), filter)
	if err != nil {
		return nil, err
	}
	// Keep only non-cancelled orders in the procurement queue.
	activeOrders := make([]model.TradeOrder, 0, len(orders))
	for _, o := range orders {
		if o.Stage == model.TradeStageCancelled {
			continue
		}
		activeOrders = append(activeOrders, o)
	}
	if len(activeOrders) == 0 {
		return &model.TradeProcurementQueueResponse{
			Orders: []model.TradeOrder{},
		}, nil
	}

	orderIDs := make([]int64, len(activeOrders))
	for i := range activeOrders {
		orderIDs[i] = activeOrders[i].ID
	}
	itemsByOrder, err := s.repo.ListOrderItemsByOrderIDs(orderIDs)
	if err != nil {
		return nil, err
	}
	allItemIDs := make([]int64, 0, len(activeOrders)*2)
	for _, items := range itemsByOrder {
		for _, item := range items {
			allItemIDs = append(allItemIDs, item.ID)
		}
	}
	var itemImagesByItem map[int64][]model.TradeItemImage
	if len(allItemIDs) > 0 {
		if imagesMap, imgErr := s.itemImagesWithURLs(allItemIDs, false); imgErr == nil {
			itemImagesByItem = imagesMap
		}
	}
	parcelOrderIDs, _ := s.repo.ListParcelOrderIDsByOrderIDs(orderIDs)

	quoteStageOrderIDs := make([]int64, 0)
	for i := range activeOrders {
		if isTradeQuoteStage(activeOrders[i].Stage) {
			quoteStageOrderIDs = append(quoteStageOrderIDs, activeOrders[i].ID)
		}
	}
	var supplierQuotesByOrder map[int64][]model.TradeSupplierQuote
	if len(quoteStageOrderIDs) > 0 {
		if quotesMap, qErr := s.repo.ListSupplierQuotesByOrderIDs(quoteStageOrderIDs); qErr == nil {
			supplierQuotesByOrder = quotesMap
		}
	}

	access.stageLookup = newTradeStageLookupFromAccess(s, userID, access)
	summary := model.TradeProcurementQueueSummary{}
	queueOrders := make([]model.TradeOrder, 0, len(activeOrders))

	for i := range activeOrders {
		order := activeOrders[i]
		if parcelOrderIDs[order.ID] {
			order.Parcels = []model.TradeParcel{{ParcelNo: 1}}
		}
		items := itemsByOrder[order.ID]
		for itemIdx := range items {
			if imgs := itemImagesByItem[items[itemIdx].ID]; len(imgs) > 0 {
				items[itemIdx].Images = imgs
			}
		}
		order.Items = items
		order.ItemCount = int64(len(items))
		order.SKUPreview = buildTradeOrderSKUPreview(items)

		// Classify queue relevance BEFORE redacting commercial fields.
		activeLines := tradeActiveItems(items)
		if len(activeLines) == 0 && !order.ReworkRequired {
			continue
		}
		include := false

		// Count shortage alerts across all open orders.
		orderHasAlert := false
		for idx := range activeLines {
			if tradeItemShortageAlert(&activeLines[idx]) {
				summary.ShortageAlertItems++
				orderHasAlert = true
			}
		}
		if orderHasAlert {
			include = true
		}

		switch {
		case isTradeQuoteStage(order.Stage):
			missingQuoteItems := 0
			for idx := range activeLines {
				if activeLines[idx].PurchasePrice <= 0 {
					missingQuoteItems++
				}
			}
			if order.Stage == model.TradeStageSupplierQuote || order.Stage == model.TradeStageInquiry || missingQuoteItems > 0 {
				include = true
				summary.PendingSourcingOrders++
				summary.PendingSourcingItems += missingQuoteItems
				if quotes := supplierQuotesByOrder[order.ID]; len(quotes) > 0 {
					order.SupplierQuotes = quotes
				}
			}

		case order.Stage == model.TradeStagePurchase:
			include = true
			summary.PendingPurchaseOrders++
			if order.ReworkRequired {
				summary.ReworkOrders++
			}
			for idx := range activeLines {
				st := tradeItemPurchaseStatus(&activeLines[idx])
				if st == tradePurchasePartial {
					summary.PartialPurchaseItems++
					summary.PendingPurchaseItems++
				} else if st != tradePurchaseBought {
					summary.PendingPurchaseItems++
				}
				if activeLines[idx].PurchasePrice <= 0 {
					summary.MissingCostItems++
				}
			}

		case order.Stage == model.TradeStageReceiving:
			shortageItems := 0
			missingCost := 0
			for idx := range activeLines {
				effQty := tradeItemEffectiveQty(&activeLines[idx])
				if effQty > 0 && activeLines[idx].ReceivedQuantity < effQty {
					shortageItems++
				}
				if activeLines[idx].PurchasePrice <= 0 {
					missingCost++
				}
			}
			if shortageItems > 0 {
				include = true
				summary.ArrivalShortageOrders++
				summary.ArrivalShortageItems += shortageItems
			}
			if missingCost > 0 {
				include = true
				summary.MissingCostOrders++
				summary.MissingCostItems += missingCost
			}

		default:
			missingCost := 0
			for idx := range activeLines {
				if activeLines[idx].PurchasePrice <= 0 {
					missingCost++
				}
			}
			if missingCost > 0 {
				include = true
				summary.MissingCostOrders++
				summary.MissingCostItems += missingCost
			}
		}

		if !include {
			continue
		}

		s.enrichOrderPermissionsWith(access.stageLookup, userID, &order)
		if err := s.redactTradeOrder(userID, &order, access); err != nil {
			return nil, err
		}
		order.Parcels = nil
		queueOrders = append(queueOrders, order)
	}

	stageRank := func(o *model.TradeOrder) int {
		if o.ReworkRequired {
			return 0
		}
		switch o.Stage {
		case model.TradeStagePurchase:
			return 1
		case model.TradeStageReceiving:
			return 2
		case model.TradeStageSupplierQuote, model.TradeStageInquiry:
			return 3
		case model.TradeStageQuotation:
			return 4
		default:
			return 5
		}
	}
	priorityRank := func(p string) int {
		switch p {
		case "urgent":
			return 0
		case "high":
			return 1
		case "normal":
			return 2
		default:
			return 3
		}
	}
	sort.SliceStable(queueOrders, func(i, j int) bool {
		ri, rj := stageRank(&queueOrders[i]), stageRank(&queueOrders[j])
		if ri != rj {
			return ri < rj
		}
		pi, pj := priorityRank(queueOrders[i].Priority), priorityRank(queueOrders[j].Priority)
		if pi != pj {
			return pi < pj
		}
		return queueOrders[i].UpdatedAt.After(queueOrders[j].UpdatedAt)
	})

	summary.TotalOrders = len(queueOrders)
	return &model.TradeProcurementQueueResponse{
		Summary: summary,
		Orders:  queueOrders,
	}, nil
}

// UpdateOrderProcurement updates item-level supplier, purchase price, currency,
// partial purchased qty, domestic supplier tracking, purchase notes, and
// shortage alerts on any non-cancelled order for authorized procurement roles
// or admins/managers without exposing or modifying commercial selling fields.
func (s *TradeService) UpdateOrderProcurement(
	userID, orderID int64,
	request *model.UpdateTradeProcurementRequest,
) (*model.TradeOrder, error) {
	if request == nil || len(request.Items) == 0 {
		return nil, fmt.Errorf("请至少提交一项产品的采购更新")
	}
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, sql.ErrNoRows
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
	if !orderAccess.CanEditProcurement {
		return nil, ErrTradeProcurementForbidden
	}
	if order.Stage == model.TradeStageCancelled {
		return nil, fmt.Errorf("已取消的业务单不能修改采购信息")
	}

	seen := make(map[int64]struct{}, len(request.Items))
	flaggedShortages := make([]string, 0)
	for index := range request.Items {
		patch := &request.Items[index]
		if patch.OrderItemID <= 0 {
			return nil, fmt.Errorf("产品编号无效")
		}
		if _, dup := seen[patch.OrderItemID]; dup {
			return nil, fmt.Errorf("同一产品不能重复提交")
		}
		seen[patch.OrderItemID] = struct{}{}

		item, itemErr := s.repo.GetOrderItem(orderID, patch.OrderItemID)
		if itemErr != nil {
			return nil, fmt.Errorf("产品不存在或不属于当前业务单")
		}
		triggered, patchErr := applyTradeProcurementItemPatch(order, item, patch, userID)
		if patchErr != nil {
			return nil, fmt.Errorf("第 %d 行：%w", item.LineNo, patchErr)
		}
		if patch.AutoCreateSupplier && patch.SupplierName != nil && strings.TrimSpace(*patch.SupplierName) != "" && access.profile.CanManageSuppliers {
			_, _ = s.ensureSupplierByName(userID, *patch.SupplierName, item.PurchaseCurrency, order.OrderNo)
		}
		if err := s.repo.SaveOrderItem(item); err != nil {
			return nil, err
		}
		if triggered {
			skuLabel := firstNonEmptyTrade(item.SKU, item.ProductName, fmt.Sprintf("第%d行", item.LineNo))
			note := tradeWorkflowString(item, "shortage_note")
			if note != "" {
				flaggedShortages = append(flaggedShortages, fmt.Sprintf("%s（%s）", skuLabel, note))
			} else {
				flaggedShortages = append(flaggedShortages, skuLabel)
			}
		}
	}

	if err := s.repo.RecalculateOrderTotal(orderID); err != nil {
		return nil, err
	}
	if len(flaggedShortages) > 0 {
		s.notifyProcurementShortageAlert(userID, order, flaggedShortages)
	}

	if request.AdvanceIfReady && order.Stage == model.TradeStagePurchase {
		freshOrder, fErr := s.repo.GetOrder(orderID, userID, true)
		if fErr == nil && freshOrder != nil && freshOrder.Stage == model.TradeStagePurchase {
			nextStage := nextEnabledTradeStageForOrder(freshOrder, s.Modules())
			if nextStage != "" {
				blockers, bErr := s.loadTradeOrderAdvanceBlockers(freshOrder)
				if bErr == nil && len(blockers) == 0 {
					note := strings.TrimSpace(request.AdvanceNote)
					if note == "" {
						note = "采购已完成，自动推进到下一环节"
					}
					if advanced, advErr := s.AdvanceOrder(userID, orderID, &model.AdvanceTradeOrderRequest{
						ToStage: nextStage,
						Note:    note,
					}); advErr == nil && advanced != nil {
						return advanced, nil
					}
				}
			}
		}
	}

	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

// BatchUpdateProcurement applies shared or per-item procurement updates across
// multiple orders in one call (e.g. assigning one supplier or domestic express
// tracking number across multiple SKUs, batch marking 已采购, and optionally
// advancing ready purchase orders to receiving).
func (s *TradeService) BatchUpdateProcurement(
	userID int64,
	request *model.BatchTradeProcurementRequest,
) (*model.BatchTradeProcurementResult, error) {
	if request == nil || len(request.Items) == 0 {
		return nil, fmt.Errorf("请至少选择一项产品")
	}
	if len(request.Items) > 200 {
		return nil, fmt.Errorf("单次批量采购操作最多支持 200 项产品")
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !canAccessTradeProcurement(access) {
		return nil, ErrTradeProcurementForbidden
	}

	result := &model.BatchTradeProcurementResult{}
	createdSupplierKeys := make(map[string]bool)

	// Group item updates by order ID while preserving order and deduplicating
	// (order_id, order_item_id) pairs so each line is only updated/counted once.
	orderSeq := make([]int64, 0)
	byOrder := make(map[int64][]model.TradeProcurementItemUpdate)
	seenPairs := make(map[[2]int64]struct{}, len(request.Items))
	for _, ref := range request.Items {
		if ref.OrderID <= 0 || ref.OrderItemID <= 0 {
			continue
		}
		pair := [2]int64{ref.OrderID, ref.OrderItemID}
		if _, dup := seenPairs[pair]; dup {
			result.Skipped = append(result.Skipped, fmt.Sprintf("订单 #%d 产品 #%d 重复提交已忽略", ref.OrderID, ref.OrderItemID))
			continue
		}
		seenPairs[pair] = struct{}{}
		if _, exists := byOrder[ref.OrderID]; !exists {
			orderSeq = append(orderSeq, ref.OrderID)
		}
		pickStr := func(itemVal, sharedVal *string) *string {
			if itemVal != nil {
				return itemVal
			}
			return sharedVal
		}
		upd := model.TradeProcurementItemUpdate{
			OrderItemID:         ref.OrderItemID,
			SupplierName:        pickStr(ref.SupplierName, request.SupplierName),
			SupplierWebsiteName: pickStr(ref.SupplierWebsiteName, request.SupplierWebsiteName),
			SupplierLink:        pickStr(ref.SupplierLink, request.SupplierLink),
			PurchaseCurrency:    pickStr(ref.PurchaseCurrency, request.PurchaseCurrency),
			PurchasePrice:       ref.PurchasePrice,
			PurchasedQty:        ref.PurchasedQty,
			PurchaseStatus:      pickStr(ref.PurchaseStatus, request.PurchaseStatus),
			WeightKG:            ref.WeightKG,
			SupplierCarrier:     pickStr(ref.SupplierCarrier, request.SupplierCarrier),
			SupplierTrackingNo:  pickStr(ref.SupplierTrackingNo, request.SupplierTrackingNo),
			PurchaseOrderNo:     pickStr(ref.PurchaseOrderNo, request.PurchaseOrderNo),
			PurchaseDate:        pickStr(ref.PurchaseDate, request.PurchaseDate),
			ExpectedArrivalDate: pickStr(ref.ExpectedArrivalDate, request.ExpectedArrivalDate),
			PurchaseNote:        pickStr(ref.PurchaseNote, request.PurchaseNote),
			AutoCreateSupplier:  request.AutoCreateSupplier,
		}
		byOrder[ref.OrderID] = append(byOrder[ref.OrderID], upd)
	}

	access.stageLookup = newTradeStageLookupFromAccess(s, userID, access)

	for _, orderID := range orderSeq {
		updates := byOrder[orderID]
		order, orderErr := s.repo.GetOrder(orderID, userID, true)
		if orderErr != nil {
			result.Skipped = append(result.Skipped, fmt.Sprintf("订单 #%d 不存在", orderID))
			continue
		}
		if !s.canViewTradeOrder(userID, order, access) {
			result.Skipped = append(result.Skipped, fmt.Sprintf("订单 #%d 无权访问", orderID))
			continue
		}
		orderAccess, oaErr := s.orderAccessForUser(userID, order, access)
		if oaErr != nil || !orderAccess.CanEditProcurement {
			result.Skipped = append(result.Skipped, fmt.Sprintf("%s 无采购编辑权限", order.OrderNo))
			continue
		}
		if order.Stage == model.TradeStageCancelled {
			result.Skipped = append(result.Skipped, fmt.Sprintf("%s 已取消", order.OrderNo))
			continue
		}
		orderUpdated := false
		for idx := range updates {
			upd := &updates[idx]
			item, itemErr := s.repo.GetOrderItem(orderID, upd.OrderItemID)
			if itemErr != nil {
				result.Skipped = append(result.Skipped, fmt.Sprintf("%s 产品 #%d 不存在", order.OrderNo, upd.OrderItemID))
				continue
			}
			if _, patchErr := applyTradeProcurementItemPatch(order, item, upd, userID); patchErr != nil {
				result.Skipped = append(result.Skipped, fmt.Sprintf("%s 第%d行：%s", order.OrderNo, item.LineNo, patchErr.Error()))
				continue
			}
			if upd.AutoCreateSupplier && upd.SupplierName != nil && strings.TrimSpace(*upd.SupplierName) != "" && access.profile.CanManageSuppliers {
				key := strings.ToLower(strings.TrimSpace(*upd.SupplierName))
				if !createdSupplierKeys[key] {
					if sup, supErr := s.ensureSupplierByName(userID, *upd.SupplierName, item.PurchaseCurrency, order.OrderNo); supErr == nil && sup != nil {
						result.CreatedSuppliers = append(result.CreatedSuppliers, *sup)
					}
					createdSupplierKeys[key] = true
				}
			}
			if saveErr := s.repo.SaveOrderItem(item); saveErr != nil {
				result.Skipped = append(result.Skipped, fmt.Sprintf("%s 第%d行保存失败", order.OrderNo, item.LineNo))
				continue
			}
			result.UpdatedItems++
			orderUpdated = true
		}
		if !orderUpdated {
			continue
		}
		result.UpdatedOrders++
		_ = s.repo.RecalculateOrderTotal(orderID)
		s.notifyOrderUpdated(orderID)

		if request.AdvanceReadyOrders && order.Stage == model.TradeStagePurchase {
			nextStage := nextEnabledTradeStageForOrder(order, s.Modules())
			if nextStage != "" {
				freshOrder, fErr := s.repo.GetOrder(orderID, userID, true)
				if fErr == nil && freshOrder != nil && freshOrder.Stage == model.TradeStagePurchase {
					blockers, bErr := s.loadTradeOrderAdvanceBlockers(freshOrder)
					if bErr == nil && len(blockers) == 0 {
						if _, advErr := s.AdvanceOrder(userID, orderID, &model.AdvanceTradeOrderRequest{
							ToStage: nextStage,
							Note:    "批量采购完成，自动推进到下一环节",
						}); advErr == nil {
							result.AdvancedOrders++
						}
					}
				}
			}
		}
	}

	return result, nil
}

// MarkOrderAllReceived marks all active items of a receiving-stage order as
// fully arrived in one click and optionally advances the order to the next stage.
func (s *TradeService) MarkOrderAllReceived(
	userID, orderID int64,
	request *model.MarkOrderAllReceivedRequest,
) (*model.TradeOrder, error) {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, sql.ErrNoRows
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !s.canViewTradeOrder(userID, order, access) {
		return nil, sql.ErrNoRows
	}
	if order.Stage != model.TradeStageReceiving {
		return nil, fmt.Errorf("只有处于「仓库到货」阶段的业务单可以一键登记全部到齐")
	}
	canOperate, position, err := s.canOperateStage(userID, order)
	if err != nil {
		return nil, err
	}
	if !canOperate {
		posName := "仓库到货负责人"
		if position != nil {
			posName = position.Name
		}
		return nil, fmt.Errorf("%w：当前阶段由%s处理，您没有登记到货的权限", ErrTradeProcurementForbidden, posName)
	}
	if request == nil {
		request = &model.MarkOrderAllReceivedRequest{}
	}
	receivedDate := time.Now().Format("2006-01-02")
	if raw := strings.TrimSpace(request.ReceivedDate); raw != "" {
		parsed, pErr := parseTradeDate(raw)
		if pErr != nil {
			return nil, fmt.Errorf("到货日期格式无效，请使用 YYYY-MM-DD")
		}
		receivedDate = parsed.Format("2006-01-02")
	}
	location := strings.TrimSpace(request.WarehouseLocation)
	if utf8.RuneCountInString(location) > 120 {
		return nil, fmt.Errorf("库位/货架位置不能超过 120 字")
	}
	if utf8.RuneCountInString(strings.TrimSpace(request.Note)) > 500 {
		return nil, fmt.Errorf("交接备注不能超过 500 字")
	}

	items, err := s.repo.ListOrderItems(orderID)
	if err != nil {
		return nil, err
	}
	updatedCount := 0
	for index := range items {
		item := &items[index]
		if tradeItemExcluded(item) {
			continue
		}
		effQty := tradeItemEffectiveQty(item)
		if effQty <= 0 {
			continue
		}
		if item.WorkflowData == nil {
			item.WorkflowData = map[string]any{}
		}
		if item.ReceivedQuantity < effQty {
			item.ReceivedQuantity = effQty
		}
		setTradeWorkflowValue(item, "receipt_status", "全部到货")
		if tradeWorkflowString(item, "received_date") == "" || strings.TrimSpace(request.ReceivedDate) != "" {
			setTradeWorkflowValue(item, "received_date", receivedDate)
		}
		if location != "" {
			setTradeWorkflowValue(item, "warehouse_location", location)
		}
		item.Status = "全部到货"
		if err := s.repo.SaveOrderItem(item); err != nil {
			return nil, err
		}
		updatedCount++
	}
	if updatedCount == 0 {
		return nil, fmt.Errorf("当前业务单没有可登记到货的有效产品")
	}
	s.notifyOrderUpdated(orderID)

	if request.AdvanceIfReady {
		nextStage := nextEnabledTradeStageForOrder(order, s.Modules())
		if nextStage != "" {
			note := strings.TrimSpace(request.Note)
			if note == "" {
				note = "仓库一键登记全部到货，交接下一环节"
			}
			if advanced, advErr := s.AdvanceOrder(userID, orderID, &model.AdvanceTradeOrderRequest{
				ToStage: nextStage,
				Note:    note,
			}); advErr == nil && advanced != nil {
				return advanced, nil
			}
		}
	}
	return s.GetOrder(userID, orderID)
}
