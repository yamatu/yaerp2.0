package service

import (
	"database/sql"
	"fmt"
	"math"
	"strings"

	"yaerp/internal/model"
)

func (s *TradeService) hydrateCustomerCreditBalances(customers []model.TradeCustomer) {
	if len(customers) == 0 || s.repo == nil {
		return
	}
	ids := make([]int64, 0, len(customers))
	for _, c := range customers {
		if c.ID > 0 {
			ids = append(ids, c.ID)
		}
	}
	balances, err := s.repo.ListCustomerCreditBalances(ids)
	if err != nil {
		return
	}
	for i := range customers {
		if list := balances[customers[i].ID]; len(list) > 0 {
			customers[i].CreditBalances = list
		}
	}
}

func (s *TradeService) hydrateSingleCustomerCreditBalances(customer *model.TradeCustomer) {
	if customer == nil || customer.ID <= 0 || s.repo == nil {
		return
	}
	balances, err := s.repo.ListCustomerCreditBalances([]int64{customer.ID})
	if err != nil {
		return
	}
	if list := balances[customer.ID]; len(list) > 0 {
		customer.CreditBalances = list
	}
}

// SettleOrderItemShortage marks full or partial out-of-stock cancellation on one
// order line as either:
//   - "refunded": refunded directly to the customer (excluded from order revenue, cost & profit)
//   - "credit": held as customer store credit for future order deduction (excluded from THIS order's
//     revenue, cost & profit, and credited into trade_customer_credit_entries idempotently)
//   - "": restored to normal fulfillment (clears cancellation and removes any prior shortage credit)
func (s *TradeService) SettleOrderItemShortage(
	userID, orderID, itemID int64,
	request *model.SettleTradeItemShortageRequest,
) (*model.TradeOrder, error) {
	if request == nil {
		return nil, fmt.Errorf("缺货处理参数不能为空")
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
	orderAccess, err := s.orderAccessForUser(userID, order, access)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanViewAllOrders && (order.OwnerID != userID || !orderAccess.CanViewCustomerPricing) {
		return nil, fmt.Errorf("只有订单负责人、业务负责人或管理员可以登记缺货退款或客户挂账")
	}
	if order.Stage == model.TradeStageCancelled {
		return nil, fmt.Errorf("已取消的业务单不能调整缺货处理")
	}

	items, err := s.repo.ListOrderItems(orderID)
	if err != nil {
		return nil, err
	}
	var target *model.TradeOrderItem
	for i := range items {
		if items[i].ID == itemID {
			target = &items[i]
			break
		}
	}
	if target == nil {
		return nil, fmt.Errorf("产品行不属于当前业务单")
	}

	settlement := strings.ToLower(strings.TrimSpace(request.Settlement))
	cancelledQty := nonNegativeTradeValue(request.CancelledQuantity)
	freightRefund := nonNegativeTradeValue(request.FreightRefund)
	reason := strings.TrimSpace(request.Reason)

	if cancelledQty == 0 || settlement == model.TradeShortageSettlementNone {
		cancelledQty = 0
		settlement = model.TradeShortageSettlementNone
		freightRefund = 0
		reason = ""
	} else {
		if settlement != model.TradeShortageSettlementRefunded && settlement != model.TradeShortageSettlementCredit {
			return nil, fmt.Errorf("无效的处理方式（仅支持 refunded 原路退款 或 credit 转为客户余额）")
		}
		if settlement == model.TradeShortageSettlementCredit && order.CustomerID <= 0 {
			return nil, fmt.Errorf("该订单未关联客户档案，无法转为客户挂账余额；请先关联客户或选择原路退款")
		}
		if cancelledQty > target.Quantity {
			return nil, fmt.Errorf("缺货取消数量（%g）不能大于原订数量（%g）", cancelledQty, target.Quantity)
		}
		if freightRefund > target.FreightAmount+0.0001 {
			return nil, fmt.Errorf("退还运费不能大于该行客户付运费（%.2f）", target.FreightAmount)
		}
		if freightRefund > target.FreightAmount {
			freightRefund = target.FreightAmount
		}
	}

	if err := s.repo.UpdateOrderItemShortage(orderID, itemID, cancelledQty, settlement, freightRefund, reason); err != nil {
		return nil, err
	}

	// Sync customer store credit ledger idempotently for this order line.
	creditAmount := 0.0
	if settlement == model.TradeShortageSettlementCredit && cancelledQty > 0 {
		if order.PricingMode == model.TradePricingModeOrdoroBundled && target.QuotedPrice <= 0 && order.OrdoroGrossAmount > 0 {
			totalQty := 0.0
			for _, it := range items {
				totalQty += nonNegativeTradeValue(it.Quantity)
			}
			baseNet := math.Max(0, order.OrdoroGrossAmount-nonNegativeTradeValue(order.PaymentFeeAmount))
			if totalQty > 0 {
				creditAmount = math.Round(baseNet*(cancelledQty/totalQty)*100) / 100
			}
		} else {
			creditAmount = math.Round((cancelledQty*nonNegativeTradeValue(target.QuotedPrice)+freightRefund)*100) / 100
		}
	}
	skuLabel := firstNonEmptyTrade(target.SKU, target.ProductName, fmt.Sprintf("第%d行", target.LineNo))
	note := fmt.Sprintf("订单 %s 产品 %s 缺货 %g 件转客户挂账余额", order.OrderNo, skuLabel, cancelledQty)
	if reason != "" {
		note += "：" + reason
	}
	if err := s.repo.SyncOrderItemShortageCredit(
		order.CustomerID, orderID, itemID, order.Currency, creditAmount, note, userID,
	); err != nil {
		return nil, err
	}

	if err := s.repo.RecalculateOrderTotal(orderID); err != nil {
		return nil, err
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

// GetCustomerCreditLedger returns per-currency store credit balances and full
// ledger entries for a customer. Procurement / warehouse / packing roles are denied.
func (s *TradeService) GetCustomerCreditLedger(userID, customerID int64) (*model.TradeCustomerCreditLedger, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanViewCustomers {
		return nil, fmt.Errorf("当前岗位无权查看客户挂账余额与往来账本")
	}
	customer, err := s.repo.GetCustomerIncludingDeleted(customerID, userID, access.profile.CanViewAllOrders)
	if err != nil {
		return nil, err
	}
	balancesMap, err := s.repo.ListCustomerCreditBalances([]int64{customer.ID})
	if err != nil {
		return nil, err
	}
	entries, err := s.repo.ListCustomerCreditEntries(customer.ID, 120)
	if err != nil {
		return nil, err
	}
	balances := balancesMap[customer.ID]
	if balances == nil {
		balances = []model.TradeCustomerCreditBalance{}
	}
	return &model.TradeCustomerCreditLedger{
		CustomerID:   customer.ID,
		CustomerName: firstNonEmptyTrade(customer.Name, customer.CompanyName),
		Balances:     balances,
		Entries:      entries,
	}, nil
}

// CreateCustomerCreditEntry records a manual payout (returning balance cash to
// the customer) or manual adjustment on a customer's credit balance ledger.
func (s *TradeService) CreateCustomerCreditEntry(
	userID, customerID int64,
	request *model.CreateTradeCustomerCreditEntryRequest,
) (*model.TradeCustomerCreditLedger, error) {
	if request == nil {
		return nil, fmt.Errorf("调账参数不能为空")
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanViewCustomers {
		return nil, fmt.Errorf("当前岗位无权操作客户挂账余额")
	}
	customer, err := s.repo.GetCustomerIncludingDeleted(customerID, userID, access.profile.CanViewAllOrders)
	if err != nil {
		return nil, err
	}
	entryType := strings.ToLower(strings.TrimSpace(request.EntryType))
	amount := request.Amount
	switch entryType {
	case model.TradeCreditEntryRefundPayout:
		if amount == 0 {
			return nil, fmt.Errorf("退现金额必须大于零")
		}
		// Payout always reduces the customer's remaining credit balance.
		amount = -math.Abs(amount)
	case model.TradeCreditEntryManualAdjust:
		if amount == 0 {
			return nil, fmt.Errorf("调整金额不能为零")
		}
	default:
		return nil, fmt.Errorf("仅支持 refund_payout（余额退现）或 manual_adjust（手工调账）")
	}
	currency := strings.ToUpper(strings.TrimSpace(request.Currency))
	if currency == "" {
		currency = "USD"
	}
	note := strings.TrimSpace(request.Note)
	if note == "" {
		if entryType == model.TradeCreditEntryRefundPayout {
			note = "已向客户退回挂账余额"
		} else {
			note = "手工调整客户余额"
		}
	}
	if err := s.repo.CreateCustomerCreditEntry(&model.TradeCustomerCreditEntry{
		CustomerID: customer.ID,
		EntryType:  entryType,
		Currency:   currency,
		Amount:     math.Round(amount*100) / 100,
		Note:       note,
		CreatedBy:  userID,
	}); err != nil {
		return nil, err
	}
	return s.GetCustomerCreditLedger(userID, customer.ID)
}
