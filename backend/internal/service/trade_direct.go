package service

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"yaerp/internal/model"
	"yaerp/internal/repo"
)

func validateConfirmedTradeOrder(request *model.CreateTradeOrderRequest) error {
	if request.ExchangeRateCNY < 0 {
		return fmt.Errorf("汇率不能小于零")
	}
	if request.PaymentFeeAmount < 0 {
		return fmt.Errorf("手续费不能小于零")
	}
	for index, item := range request.Items {
		if item.SalesPrice < 0 || item.PurchasePrice < 0 || item.FreightAmount < 0 {
			return fmt.Errorf("第 %d 行金额不能小于零", index+1)
		}
		if _, err := normalizeTradePurchaseCurrency(item.PurchaseCurrency); err != nil {
			return fmt.Errorf("第 %d 行%w", index+1, err)
		}
	}
	return nil
}

func normalizeTradeOrderRate(currency string, rate float64) float64 {
	if strings.EqualFold(currency, "CNY") {
		return 1
	}
	return nonNegativeTradeValue(rate)
}

// applyTradeItemPricing writes the selling side of a line and, when withCost
// is set, its purchase cost estimate. Entering a purchase price does NOT
// silently mark the line as 已采购 — buyers must explicitly confirm procurement
// (purchase_status = 已采购 or purchased_qty) before advancing to receiving.
func applyTradeItemPricing(item *model.TradeOrderItem, input model.TradeOrderPricingItem, withCost bool, orderStage string) {
	item.QuotedPrice = nonNegativeTradeValue(input.SalesPrice)
	item.FreightAmount = nonNegativeTradeValue(input.FreightAmount)
	if input.WeightKG != nil && *input.WeightKG >= 0 {
		item.WeightKG = nonNegativeTradeValue(*input.WeightKG)
	}
	if !withCost {
		return
	}
	item.SupplierName = strings.TrimSpace(input.SupplierName)
	if input.SupplierWebsiteName != nil {
		item.SupplierWebsiteName = strings.TrimSpace(*input.SupplierWebsiteName)
	}
	if input.SupplierLink != nil {
		item.SupplierLink = sanitizeSupplierLinkOrEmpty(*input.SupplierLink)
	}
	item.PurchasePrice = nonNegativeTradeValue(input.PurchasePrice)
	// Validated by the callers; a bad value cannot reach this point.
	item.PurchaseCurrency, _ = normalizeTradePurchaseCurrency(input.PurchaseCurrency)
	if item.PurchaseCurrency == "" {
		item.PurchaseCurrency = "CNY"
	}
	if tradeWorkflowString(item, "purchase_status") == "" && !tradeStageAtOrAfter(orderStage, model.TradeStageReceiving) {
		setTradeWorkflowValue(item, "purchase_status", tradePurchasePending)
	}
}

func (s *TradeService) finishConfirmedOrder(userID int64, order *model.TradeOrder, request *model.CreateTradeOrderRequest, withCost bool) (*model.TradeOrder, error) {
	items, err := s.repo.ListOrderItems(order.ID)
	if err != nil {
		return nil, err
	}
	if len(items) != len(request.Items) {
		return nil, fmt.Errorf("产品行数与录入内容不一致，请刷新后检查订单 %s", order.OrderNo)
	}
	for index := range items {
		input := request.Items[index]
		item := &items[index]
		item.Status = "客户确认"
		if item.WorkflowData == nil {
			item.WorkflowData = map[string]any{}
		}
		if request.ImportKey == "" && request.Confirmed {
			item.WorkflowData["paid_contract"] = true
		}
		salesPrice := input.SalesPrice
		if salesPrice <= 0 && item.QuotedPrice > 0 {
			salesPrice = item.QuotedPrice
		}
		applyTradeItemPricing(item, model.TradeOrderPricingItem{
			SalesPrice:          salesPrice,
			FreightAmount:       input.FreightAmount,
			SupplierName:        firstNonEmptyTrade(input.SupplierName, item.SupplierName),
			SupplierWebsiteName: input.SupplierWebsiteName,
			SupplierLink:        input.SupplierLink,
			WeightKG:            input.WeightKG,
			PurchaseCurrency:    firstNonEmptyTrade(input.PurchaseCurrency, item.PurchaseCurrency),
			PurchasePrice:       firstNonZeroTrade(input.PurchasePrice, item.PurchasePrice),
		}, withCost, model.TradeStageInquiry)
		if tradeWorkflowString(item, "purchase_status") == "" {
			setTradeWorkflowValue(item, "purchase_status", tradePurchasePending)
		}
		if err := s.repo.SaveOrderItem(item); err != nil {
			return nil, err
		}
	}
	rate := normalizeTradeOrderRate(order.Currency, request.ExchangeRateCNY)
	if err := s.repo.UpdateOrderPricingHeader(order.ID, order.Currency, rate, nonNegativeTradeValue(request.PaymentFeeAmount), nil); err != nil {
		return nil, err
	}
	if withCost && (request.ActualFreightAmount > 0 || request.ActualFreightConfirmed) {
		if err := s.repo.UpsertOrderActualFreight(order.ID, "CNY", nonNegativeTradeValue(request.ActualFreightAmount), 1, request.ActualFreightNotes, true); err != nil {
			return nil, err
		}
	}
	if withCost && (request.AdditionalCostAmount > 0 || strings.TrimSpace(request.AdditionalCostNotes) != "") {
		addCostOrderCur := nonNegativeTradeValue(request.AdditionalCostAmount)
		if err := s.repo.UpdateOrderProfitSettings(order.ID, addCostOrderCur, request.AdditionalCostNotes); err != nil {
			return nil, err
		}
	}
	if request.CreditAppliedAmount > 0 {
		note := fmt.Sprintf("订单 %s 抵扣客户挂账余额", order.OrderNo)
		if err := s.repo.SyncOrderAppliedCredit(order.CustomerID, order.ID, order.Currency, nonNegativeTradeValue(request.CreditAppliedAmount), note, userID); err != nil {
			return nil, err
		}
	}
	if err := s.repo.RecalculateOrderTotal(order.ID); err != nil {
		return nil, err
	}
	start := confirmedOrderStartStageForOrder(order, s.Modules())
	if start == model.TradeStageReceiving {
		// Unpurchased confirmed orders must enter purchase (采购中), never skip to receiving (仓库到货).
		start = model.TradeStagePurchase
	}
	note := "录入成交订单：客户已确认并付款"
	imported := request.ImportKey != ""
	if imported {
		start = firstNonEmptyTrade(request.ImportStage, start)
		if start == model.TradeStageReceiving {
			start = model.TradeStagePurchase
		}
		note = "从月度订单表导入"
		if strings.HasPrefix(request.ImportKey, ordoroImportPrefix) {
			note = "从 Ordoro 导入"
		} else if strings.HasPrefix(request.ImportKey, aiSheetImportPrefix) {
			note = "AI 自动导入已完成订单"
		}
	}
	if err := s.repo.AdvanceOrder(order.ID, userID, true, model.TradeStageInquiry, start, note); err != nil {
		return nil, err
	}
	if imported {
		s.notifyOrderUpdated(order.ID)
		return s.GetOrder(userID, order.ID)
	}
	if order.ChannelID != nil {
		_, _ = s.channelSvc.CreateMessage(userID, *order.ChannelID, ChannelMessageInput{
			Content:      fmt.Sprintf("已录入成交订单 %s：%s。当前阶段：%s。", order.OrderNo, order.Title, tradeStageLabel(start)),
			InternalOnly: true,
		})
	}
	if start != model.TradeStageCompleted {
		s.notifyStageAssigneesWithContext(order, start, "新的成交订单待处理", tradeStageNotifyOptions{
			ActorID:   userID,
			FromStage: model.TradeStageInquiry,
			Action:    "create",
		})
	}
	s.notifyOrderUpdated(order.ID)
	return s.GetOrder(userID, order.ID)
}

// UpdateOrderPricing edits products, selling prices, freight, the payment fee
// and costs of an order. Admins and managers edit everything; the salesperson
// who owns the order edits only the selling side.
func (s *TradeService) UpdateOrderPricing(userID, orderID int64, request *model.UpdateTradeOrderPricingRequest) (*model.TradeOrder, error) {
	if request == nil {
		return nil, fmt.Errorf("售价与成本不能为空")
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, err
	}
	if !s.canViewTradeOrder(userID, order, access) {
		return nil, sql.ErrNoRows
	}
	withCost := access.profile.CanViewAllOrders
	if !withCost {
		access.stageLookup = newTradeStageLookupFromAccess(s, userID, access)
		orderAccess, accessErr := s.orderAccessForUser(userID, order, access)
		if accessErr != nil {
			return nil, accessErr
		}
		if order.OwnerID != userID || !orderAccess.CanViewCustomerPricing {
			return nil, fmt.Errorf("只有订单负责人、业务负责人或管理员可以修改售价")
		}
		// From receiving on the products are fixed for staff; returning the
		// order to purchasing unlocks them again.
		if tradeStageAtOrAfter(order.Stage, model.TradeStageReceiving) {
			return nil, fmt.Errorf("订单已进入%s环节，产品和价格不能再修改；如需修改请先退回采购环节", tradeStageLabel(order.Stage))
		}
	}
	if order.Stage == model.TradeStageCancelled {
		return nil, fmt.Errorf("已取消的业务单不能修改售价与成本")
	}
	if request.ExchangeRateCNY != nil && *request.ExchangeRateCNY < 0 {
		return nil, fmt.Errorf("汇率不能小于零")
	}
	if request.PaymentFeeAmount != nil && *request.PaymentFeeAmount < 0 {
		return nil, fmt.Errorf("手续费不能小于零")
	}
	currency := strings.ToUpper(strings.TrimSpace(request.Currency))
	if currency == "" {
		currency = strings.ToUpper(firstNonEmptyTrade(order.Currency, "USD"))
	}
	rate := order.QuoteExchangeRateCNY
	if request.ExchangeRateCNY != nil {
		rate = *request.ExchangeRateCNY
	}
	fee := order.PaymentFeeAmount
	if request.PaymentFeeAmount != nil {
		fee = *request.PaymentFeeAmount
	}
	var paymentMethod *string
	if request.PaymentMethod != nil {
		trimmed := strings.TrimSpace(*request.PaymentMethod)
		paymentMethod = &trimmed
	}

	items, err := s.repo.ListOrderItems(orderID)
	if err != nil {
		return nil, err
	}
	existing := make(map[int64]*model.TradeOrderItem, len(items))
	for index := range items {
		existing[items[index].ID] = &items[index]
	}
	removed := make(map[int64]bool, len(request.RemovedItemIDs))
	for _, id := range request.RemovedItemIDs {
		item := existing[id]
		if item == nil {
			return nil, fmt.Errorf("要删除的产品不属于当前业务单")
		}
		if item.ReceivedQuantity > 0 || item.PackedQuantity > 0 {
			return nil, fmt.Errorf("第 %d 行已登记到货或装箱，不能删除", item.LineNo)
		}
		removed[id] = true
	}
	updates := make(map[int64]model.TradeOrderPricingItem, len(request.Items))
	newInputs := make([]model.TradeOrderPricingItem, 0)
	newRequests := make([]model.CreateTradeOrderItemRequest, 0)
	existingCallableIDs := make([]int64, 0)
	existingCallableRequests := make([]model.CreateTradeOrderItemRequest, 0)
	for index, input := range request.Items {
		if input.Quantity <= 0 {
			return nil, fmt.Errorf("第 %d 行数量必须大于零", index+1)
		}
		if input.SalesPrice < 0 || input.PurchasePrice < 0 || input.FreightAmount < 0 {
			return nil, fmt.Errorf("第 %d 行金额不能小于零", index+1)
		}
		if _, err := normalizeTradePurchaseCurrency(input.PurchaseCurrency); err != nil {
			return nil, fmt.Errorf("第 %d 行%w", index+1, err)
		}
		hasCallable := input.SourceCallableQuoteID != nil && *input.SourceCallableQuoteID > 0
		if !hasCallable {
			if _, _, err := normalizeTradeItemIdentity(input.SKU, input.ProductName); err != nil {
				return nil, fmt.Errorf("第 %d 行：%w", index+1, err)
			}
		}
		if input.OrderItemID == 0 {
			newInputs = append(newInputs, input)
			newRequests = append(newRequests, model.CreateTradeOrderItemRequest{
				SKU:                   input.SKU,
				ProductName:           input.ProductName,
				Specification:         input.Specification,
				Quantity:              input.Quantity,
				Unit:                  input.Unit,
				SalesPrice:            input.SalesPrice,
				WeightKG:              input.WeightKG,
				SourceCallableQuoteID: input.SourceCallableQuoteID,
			})
			continue
		}
		if existing[input.OrderItemID] == nil || removed[input.OrderItemID] {
			return nil, fmt.Errorf("第 %d 行产品不属于当前业务单", index+1)
		}
		updates[input.OrderItemID] = input
		if hasCallable {
			existingCallableIDs = append(existingCallableIDs, input.OrderItemID)
			existingCallableRequests = append(existingCallableRequests, model.CreateTradeOrderItemRequest{
				SKU:                   firstNonEmptyTrade(input.SKU, existing[input.OrderItemID].SKU),
				ProductName:           firstNonEmptyTrade(input.ProductName, existing[input.OrderItemID].ProductName),
				Specification:         input.Specification,
				Quantity:              input.Quantity,
				Unit:                  firstNonEmptyTrade(input.Unit, existing[input.OrderItemID].Unit),
				SalesPrice:            input.SalesPrice,
				WeightKG:              input.WeightKG,
				SourceCallableQuoteID: input.SourceCallableQuoteID,
			})
		}
	}

	// Validate & expand callable quote references for existing lines before any writes
	// so cross-salesperson invocations fail closed with ErrTradeCallableQuoteForbidden.
	existingCallablePrepared := make(map[int64]model.TradeOrderItem, len(existingCallableIDs))
	existingCallableExtraImages := make(map[int64][]int64, len(existingCallableIDs))
	if len(existingCallableRequests) > 0 {
		preparedExisting, extraExistingImgs, prepErr := s.prepareOrderItemsWithCallableQuotes(userID, access, existingCallableRequests)
		if prepErr != nil {
			return nil, prepErr
		}
		for idx, itemID := range existingCallableIDs {
			existingCallablePrepared[itemID] = preparedExisting[idx]
			if imgs := extraExistingImgs[idx]; len(imgs) > 0 {
				existingCallableExtraImages[itemID] = imgs
			}
		}
	}

	// New lines go in first so removing lines never empties the order.
	callableCarriedItemIDs := make(map[int64]bool)
	if len(newRequests) > 0 {
		added, extraImages, err := s.prepareOrderItemsWithCallableQuotes(userID, access, newRequests)
		if err != nil {
			return nil, err
		}
		if err := s.repo.AddOrderItems(orderID, added); err != nil {
			return nil, err
		}
		if len(extraImages) > 0 {
			if err := s.attachRequestedItemImagesWithExtra(userID, orderID, added, newRequests, extraImages); err != nil {
				return nil, err
			}
		}
		for index := range added {
			updates[added[index].ID] = newInputs[index]
			if newInputs[index].SourceCallableQuoteID != nil && *newInputs[index].SourceCallableQuoteID > 0 {
				callableCarriedItemIDs[added[index].ID] = true
			}
		}
	}
	for id := range removed {
		if err := s.repo.DeleteOrderItem(orderID, id); err != nil {
			if errors.Is(err, repo.ErrLastTradeOrderItem) {
				return nil, fmt.Errorf("订单至少需要保留一个产品")
			}
			return nil, err
		}
	}
	// Deleting renumbers lines, and lines are saved by number: reload first.
	items, err = s.repo.ListOrderItems(orderID)
	if err != nil {
		return nil, err
	}
	for index := range items {
		item := &items[index]
		input, ok := updates[item.ID]
		if !ok {
			continue
		}
		if prepared, hasPrepared := existingCallablePrepared[item.ID]; hasPrepared {
			callableCarriedItemIDs[item.ID] = true
			if item.WeightKG <= 0 && prepared.WeightKG > 0 {
				item.WeightKG = prepared.WeightKG
			}
			if item.QuotedPrice <= 0 && prepared.QuotedPrice > 0 {
				item.QuotedPrice = prepared.QuotedPrice
			}
			if prepared.PurchasePrice > 0 {
				item.PurchasePrice = prepared.PurchasePrice
				item.PurchaseCurrency = firstNonEmptyTrade(prepared.PurchaseCurrency, "CNY")
			}
			if prepared.SupplierName != "" {
				item.SupplierName = prepared.SupplierName
			}
			if prepared.SupplierWebsiteName != "" {
				item.SupplierWebsiteName = prepared.SupplierWebsiteName
			}
			if prepared.SupplierLink != "" {
				item.SupplierLink = prepared.SupplierLink
			}
		}
		if strings.TrimSpace(input.SKU) != "" || strings.TrimSpace(input.ProductName) != "" {
			sku, productName, _ := normalizeTradeItemIdentity(input.SKU, input.ProductName)
			item.SKU, item.ProductName = sku, productName
		}
		if strings.TrimSpace(input.Specification) != "" || !callableCarriedItemIDs[item.ID] {
			item.Specification = strings.TrimSpace(input.Specification)
		}
		item.Quantity = input.Quantity
		item.Unit = firstNonEmptyTrade(strings.TrimSpace(input.Unit), item.Unit, "件")
		if item.Status == "" || item.Status == "pending" {
			item.Status = "客户确认"
		}
		effectiveInput := input
		if callableCarriedItemIDs[item.ID] {
			if effectiveInput.SalesPrice <= 0 && item.QuotedPrice > 0 {
				effectiveInput.SalesPrice = item.QuotedPrice
			}
			if withCost {
				effectiveInput.SupplierName = firstNonEmptyTrade(effectiveInput.SupplierName, item.SupplierName)
				effectiveInput.PurchaseCurrency = firstNonEmptyTrade(effectiveInput.PurchaseCurrency, item.PurchaseCurrency)
				effectiveInput.PurchasePrice = firstNonZeroTrade(effectiveInput.PurchasePrice, item.PurchasePrice)
			}
		}
		applyTradeItemPricing(item, effectiveInput, withCost, order.Stage)
		if err := s.repo.SaveOrderItem(item); err != nil {
			return nil, err
		}
		if imgs := existingCallableExtraImages[item.ID]; len(imgs) > 0 {
			if err := s.attachRequestedItemImagesWithExtra(
				userID, orderID,
				[]model.TradeOrderItem{*item},
				[]model.CreateTradeOrderItemRequest{{}},
				map[int][]int64{0: imgs},
			); err != nil {
				return nil, err
			}
		}
	}
	if err := s.repo.UpdateOrderPricingHeader(orderID, currency, normalizeTradeOrderRate(currency, rate), nonNegativeTradeValue(fee), paymentMethod); err != nil {
		return nil, err
	}
	if request.PricingMode != nil || request.OrdoroGrossAmount != nil {
		nextMode := order.PricingMode
		if request.PricingMode != nil {
			nextMode = strings.TrimSpace(*request.PricingMode)
		}
		if nextMode != model.TradePricingModeOrdoroBundled {
			nextMode = model.TradePricingModeItemized
		}
		nextGross := order.OrdoroGrossAmount
		if request.OrdoroGrossAmount != nil {
			nextGross = nonNegativeTradeValue(*request.OrdoroGrossAmount)
		}
		if err := s.repo.UpdateOrderPricingMode(orderID, nextMode, nextGross); err != nil {
			return nil, err
		}
	}
	if withCost && (request.ActualFreightAmount != nil || request.ActualFreightConfirmed != nil) {
		notes := ""
		if request.ActualFreightNotes != nil {
			notes = *request.ActualFreightNotes
		}
		amt := order.ActualFreightAmount
		if request.ActualFreightAmount != nil {
			amt = nonNegativeTradeValue(*request.ActualFreightAmount)
		}
		confirmed := order.ActualFreightConfirmed
		if request.ActualFreightConfirmed != nil {
			confirmed = *request.ActualFreightConfirmed || amt > 0
		} else if amt > 0 {
			confirmed = true
		}
		if amt > 0 || confirmed || order.ActualFreightAmount > 0 || order.ActualFreightConfirmed || strings.TrimSpace(notes) != "" {
			if err := s.repo.UpsertOrderActualFreight(orderID, "CNY", amt, 1, notes, confirmed); err != nil {
				return nil, err
			}
		}
	}
	if withCost && (request.AdditionalCostAmount != nil || request.AdditionalCostNotes != nil) {
		addAmount := order.AdditionalCostAmount
		if request.AdditionalCostAmount != nil {
			addAmount = nonNegativeTradeValue(*request.AdditionalCostAmount)
		}
		addNotes := order.AdditionalCostNotes
		if request.AdditionalCostNotes != nil {
			addNotes = strings.TrimSpace(*request.AdditionalCostNotes)
		}
		if err := s.repo.UpdateOrderProfitSettings(orderID, addAmount, addNotes); err != nil {
			return nil, err
		}
	}
	if request.CreditAppliedAmount != nil {
		applied := nonNegativeTradeValue(*request.CreditAppliedAmount)
		note := fmt.Sprintf("订单 %s 抵扣客户挂账余额", order.OrderNo)
		if err := s.repo.SyncOrderAppliedCredit(order.CustomerID, orderID, currency, applied, note, userID); err != nil {
			return nil, err
		}
	}
	if err := s.repo.RecalculateOrderTotal(orderID); err != nil {
		return nil, err
	}
	s.bossCache.invalidate()
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

// SupplementOrderProfit allows authorized staff (admin/manager, order owner
// salesperson, or logistics/forwarder) to supplement missing freight costs,
// settlement exchange rates, or quoted freight on shipped/completed orders
// without unlocking supplier costs or margins for unauthorized roles.
func (s *TradeService) SupplementOrderProfit(
	userID, orderID int64,
	request *model.UpdateTradeProfitSupplementRequest,
) (*model.TradeOrder, error) {
	if request == nil {
		return nil, fmt.Errorf("补全内容不能为空")
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, err
	}
	if !s.canViewTradeOrder(userID, order, access) {
		return nil, sql.ErrNoRows
	}
	if order.Stage == model.TradeStageCancelled {
		return nil, fmt.Errorf("已取消的业务单不能补全费用配置")
	}
	orderAccess, err := s.orderAccessForUser(userID, order, access)
	if err != nil {
		return nil, err
	}
	if !orderAccess.CanSupplementProfit && !orderAccess.CanEditFreightCost {
		return nil, fmt.Errorf("您没有权限补全该订单的费用与利润配置")
	}

	wantsFreight := request.ActualFreightAmount != nil ||
		request.ActualFreightNotes != nil ||
		request.ActualFreightToCNYRate != nil ||
		request.ActualFreightConfirmed != nil ||
		strings.TrimSpace(request.ActualFreightCurrency) != ""
	wantsCustomerSide := request.FreightMode != nil || request.QuotedFreightAmount != nil ||
		request.QuoteExchangeRateCNY != nil || request.PaymentFeeAmount != nil
	if !wantsFreight && !wantsCustomerSide {
		return nil, fmt.Errorf("请至少填写一项需要补全的费用或汇率")
	}

	canEditCustomerSide := orderAccess.CanViewProfit || (order.OwnerID == userID && orderAccess.CanViewCustomerPricing)
	if wantsCustomerSide && !canEditCustomerSide {
		return nil, fmt.Errorf("只有订单负责人、业务负责人或管理员可以补全对客运费与结汇汇率")
	}
	if wantsFreight && !orderAccess.CanViewProfit && !orderAccess.CanEditFreightCost {
		return nil, fmt.Errorf("只有货代发运员、物流员、订单负责人或管理员可以补全运费成本")
	}

	if wantsFreight {
		cur := strings.ToUpper(strings.TrimSpace(request.ActualFreightCurrency))
		if cur == "" {
			cur = strings.ToUpper(firstNonEmptyTrade(order.ActualFreightCurrency, "CNY"))
		}
		amt := order.ActualFreightAmount
		if request.ActualFreightAmount != nil {
			if *request.ActualFreightAmount < 0 {
				return nil, fmt.Errorf("实际运费不能小于零")
			}
			amt = *request.ActualFreightAmount
		}
		rate := order.ActualFreightToCNYRate
		if request.ActualFreightToCNYRate != nil {
			rate = *request.ActualFreightToCNYRate
		}
		if cur == "CNY" {
			rate = 1
		} else if amt > 0 && rate <= 0 {
			return nil, fmt.Errorf("实际运费为外币时必须填写兑人民币汇率")
		}
		notes := order.ActualFreightNotes
		if request.ActualFreightNotes != nil {
			notes = strings.TrimSpace(*request.ActualFreightNotes)
		}
		confirmed := resolveSupplementFreightConfirmed(
			order.ActualFreightConfirmed,
			amt,
			request.ActualFreightAmount != nil,
			request.ActualFreightConfirmed,
		)
		if err := s.repo.UpsertOrderActualFreight(orderID, cur, amt, rate, notes, confirmed); err != nil {
			return nil, err
		}
	}

	if request.FreightMode != nil || request.QuotedFreightAmount != nil {
		var modePtr *string
		if request.FreightMode != nil {
			m := strings.ToLower(strings.TrimSpace(*request.FreightMode))
			if m != "quoted" && m != "customer_forwarder" {
				return nil, fmt.Errorf("运费模式仅支持 quoted 或 customer_forwarder")
			}
			modePtr = &m
		}
		var quotedPtr *float64
		if request.QuotedFreightAmount != nil {
			if *request.QuotedFreightAmount < 0 {
				return nil, fmt.Errorf("对客运费不能小于零")
			}
			val := *request.QuotedFreightAmount
			quotedPtr = &val
		}
		if err := s.repo.UpdateOrderFreightBilling(orderID, modePtr, quotedPtr); err != nil {
			return nil, err
		}
	}

	if request.QuoteExchangeRateCNY != nil || request.PaymentFeeAmount != nil {
		rate := order.QuoteExchangeRateCNY
		if request.QuoteExchangeRateCNY != nil {
			if *request.QuoteExchangeRateCNY < 0 {
				return nil, fmt.Errorf("结汇汇率不能小于零")
			}
			rate = *request.QuoteExchangeRateCNY
		}
		fee := order.PaymentFeeAmount
		if request.PaymentFeeAmount != nil {
			if *request.PaymentFeeAmount < 0 {
				return nil, fmt.Errorf("手续费不能小于零")
			}
			fee = *request.PaymentFeeAmount
		}
		cur := strings.ToUpper(firstNonEmptyTrade(order.Currency, "USD"))
		if err := s.repo.UpdateOrderPricingHeader(orderID, cur, normalizeTradeOrderRate(cur, rate), nonNegativeTradeValue(fee), nil); err != nil {
			return nil, err
		}
	}

	if err := s.repo.RecalculateOrderTotal(orderID); err != nil {
		return nil, err
	}
	s.bossCache.invalidate()
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}
