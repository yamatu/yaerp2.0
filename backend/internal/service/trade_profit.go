package service

import (
	"fmt"
	"math"
	"strings"

	"yaerp/internal/model"
)

func resolveSupplementFreightConfirmed(
	currentConfirmed bool,
	amount float64,
	amountProvided bool,
	explicitConfirmed *bool,
) bool {
	if explicitConfirmed != nil {
		return *explicitConfirmed || amount > 0
	}
	if amount > 0 || amountProvided {
		return true
	}
	return currentConfirmed
}

func tradeOrderActualFreightConfirmed(order *model.TradeOrder) bool {
	if order == nil {
		return false
	}
	if order.ActualFreightAmount > 0 || order.ActualFreightConfirmed {
		return true
	}
	if order.Shipment != nil && (order.Shipment.ActualFreightAmount > 0 || order.Shipment.ActualFreightConfirmed) {
		return true
	}
	notes := order.ActualFreightNotes
	if notes == "" && order.Shipment != nil {
		notes = order.Shipment.ActualFreightNotes
	}
	return strings.Contains(notes, "到付") ||
		strings.Contains(notes, "自提") ||
		strings.Contains(notes, "免运") ||
		strings.Contains(notes, "无运费") ||
		strings.Contains(notes, "无我方运费") ||
		strings.Contains(notes, "客户自有货代")
}

func tradeOrderDomesticFreightWaived(order *model.TradeOrder) bool {
	if order == nil || !order.IsDomestic() {
		return false
	}
	return tradeOrderActualFreightConfirmed(order)
}

func tradeOrderExpectsFreightCost(
	order *model.TradeOrder,
	ordoroBundled bool,
	freightMode string,
	lineFreight float64,
	activeLineCount int,
	cancelledQty float64,
) bool {
	if order == nil || (activeLineCount == 0 && cancelledQty > 0) {
		return false
	}
	if order.IsDomestic() {
		return !tradeOrderDomesticFreightWaived(order)
	}
	return ordoroBundled || freightMode == "quoted" || lineFreight > 0 || len(order.Parcels) > 0
}

func nonNegativeTradeValue(value float64) float64 {
	if value < 0 {
		return 0
	}
	return value
}

// Customer-paid fees are revenue, already included in the Ordoro gross.
// A processor's actual charge, if any, belongs in additional costs.
func tradeShortageValue(order *model.TradeOrder, item *model.TradeOrderItem, qty, refund, totalQty float64) float64 {
	if order.PricingMode == model.TradePricingModeOrdoroBundled && order.OrdoroGrossAmount > 0 && item.QuotedPrice <= 0 && totalQty > 0 {
		// Keep historical credit valuation for unpriced lines. The pre-fee
		// bundle includes shipping, so don't refund that component twice.
		return math.Round(math.Max(0, order.OrdoroGrossAmount-order.PaymentFeeAmount)*qty/totalQty*100) / 100
	}
	return math.Round((qty*nonNegativeTradeValue(item.QuotedPrice)+refund)*100) / 100
}

func buildTradeProfitSummary(order *model.TradeOrder, items []model.TradeOrderItem) *model.TradeProfitSummary {
	if order == nil {
		return &model.TradeProfitSummary{CostComplete: false, Warnings: []string{"业务单不存在"}}
	}
	currency := strings.ToUpper(firstNonEmptyTrade(order.Currency, "未设置"))
	pricingMode := strings.TrimSpace(order.PricingMode)
	if pricingMode != model.TradePricingModeOrdoroBundled {
		pricingMode = model.TradePricingModeItemized
	}
	ordoroBundled := pricingMode == model.TradePricingModeOrdoroBundled && order.OrdoroGrossAmount > 0
	summary := &model.TradeProfitSummary{
		PricingMode:         pricingMode,
		OrdoroGrossAmount:   nonNegativeTradeValue(order.OrdoroGrossAmount),
		Currency:            currency,
		AdditionalCost:      nonNegativeTradeValue(order.AdditionalCostAmount),
		AdditionalCostNotes: strings.TrimSpace(order.AdditionalCostNotes),
		CostComplete:        true,
		CNYComplete:         true,
		Warnings:            []string{},
		Lines:               make([]model.TradeProfitLine, 0, len(items)),
	}
	warnings := make(map[string]struct{})
	addWarning := func(message string) {
		if _, exists := warnings[message]; exists {
			return
		}
		warnings[message] = struct{}{}
		summary.Warnings = append(summary.Warnings, message)
	}
	quoteRateCNY := nonNegativeTradeValue(order.QuoteExchangeRateCNY)
	if strings.EqualFold(currency, "CNY") {
		quoteRateCNY = 1
	} else if quoteRateCNY <= 0 {
		summary.CNYComplete = false
		addWarning(fmt.Sprintf("缺少 %s 兑人民币的结算汇率（请明确填写汇率后按该汇率折算利润）", currency))
	}
	summary.ExchangeRateCNY = quoteRateCNY
	if len(items) == 0 {
		summary.CostComplete = false
		addWarning("订单没有产品明细")
	}
	lineFreight := 0.0
	activeLineCount := 0
	productCostCNY := 0.0
	originalQty, shortage := 0.0, 0.0
	for _, item := range items {
		if (!tradeItemUnavailable(&item) && !tradeItemDeclined(&item)) || item.CancelledQuantity > 0 {
			originalQty += nonNegativeTradeValue(item.Quantity)
		}
	}
	for _, item := range items {
		if (tradeItemUnavailable(&item) || tradeItemDeclined(&item)) && item.CancelledQuantity <= 0 {
			continue
		}
		origQty := nonNegativeTradeValue(item.Quantity)
		cancelQty := math.Min(origQty, nonNegativeTradeValue(item.CancelledQuantity))
		effQty := origQty - cancelQty
		origFreight := nonNegativeTradeValue(item.FreightAmount)
		refundFreight := math.Min(origFreight, nonNegativeTradeValue(item.CancelFreightRefund))
		effFreight := origFreight - refundFreight

		summary.TotalQuantity += origQty
		summary.EffectiveQuantity += effQty
		summary.CancelledQuantity += cancelQty

		if cancelQty > 0 || refundFreight > 0 {
			shortageAmt := tradeShortageValue(order, &item, cancelQty, refundFreight, originalQty)
			shortage += shortageAmt
			switch item.CancelSettlement {
			case model.TradeShortageSettlementCredit:
				summary.ShortageCredited += shortageAmt
			case model.TradeShortageSettlementRefunded:
				summary.ShortageRefunded += shortageAmt
			}
		}

		// Fully cancelled/refunded/credited line: exclude from active revenue,
		// purchase cost, and cost-completeness warnings.
		if effQty <= 0 && cancelQty > 0 {
			summary.Lines = append(summary.Lines, model.TradeProfitLine{
				OrderItemID: item.ID, LineNo: item.LineNo, SKU: item.SKU, ProductName: item.ProductName,
				OriginalQuantity: origQty, CancelledQuantity: cancelQty, CancelSettlement: item.CancelSettlement,
				Quantity: 0, SalesUnitPrice: item.QuotedPrice, Revenue: 0, FreightAmount: 0,
				PurchaseCurrency: tradePurchaseCurrency(&item), PurchaseUnitPrice: item.PurchasePrice,
				CostExchangeRate: 0, PurchaseCost: 0, ProfitAmount: 0, ProfitMargin: 0, CostComplete: true,
			})
			continue
		}

		activeLineCount++
		lineFreight += effFreight
		lineComplete := true
		quantity := effQty
		revenue := quantity * nonNegativeTradeValue(item.QuotedPrice)
		if quantity <= 0 {
			lineComplete = false
			addWarning(fmt.Sprintf("第 %d 行尚未录入有效数量", item.LineNo))
		}
		if !ordoroBundled && item.QuotedPrice <= 0 {
			lineComplete = false
			addWarning(fmt.Sprintf("第 %d 行尚未录入对客报价", item.LineNo))
		}
		purchaseCurrency := tradePurchaseCurrency(&item)
		if purchaseCurrency == "" {
			purchaseCurrency = "待补"
		}
		rate := tradeProfitExchangeRate(currency, quoteRateCNY, &item)
		if item.PurchasePrice <= 0 {
			lineComplete = false
			addWarning(fmt.Sprintf("第 %d 行尚未录入采购价", item.LineNo))
		}
		lineCostCNY := 0.0
		purchaseCost := 0.0
		if strings.EqualFold(purchaseCurrency, "CNY") {
			lineCostCNY = quantity * nonNegativeTradeValue(item.PurchasePrice)
			if quoteRateCNY > 0 {
				purchaseCost = lineCostCNY / quoteRateCNY
			}
		} else {
			if rate <= 0 {
				lineComplete = false
				addWarning(fmt.Sprintf("第 %d 行缺少 %s 转 %s 的成本换算率", item.LineNo, purchaseCurrency, currency))
			} else {
				purchaseCost = quantity * nonNegativeTradeValue(item.PurchasePrice) * rate
				if quoteRateCNY > 0 {
					lineCostCNY = purchaseCost * quoteRateCNY
				}
			}
		}
		lineProfit := revenue - purchaseCost
		lineMargin := 0.0
		if revenue != 0 {
			lineMargin = lineProfit / revenue * 100
		}
		summary.GoodsRevenue += revenue
		summary.ProductCost += purchaseCost
		productCostCNY += lineCostCNY
		summary.CostComplete = summary.CostComplete && lineComplete
		summary.Lines = append(summary.Lines, model.TradeProfitLine{
			OrderItemID: item.ID, LineNo: item.LineNo, SKU: item.SKU, ProductName: item.ProductName,
			OriginalQuantity: origQty, CancelledQuantity: cancelQty, CancelSettlement: item.CancelSettlement,
			Quantity: quantity, SalesUnitPrice: item.QuotedPrice, Revenue: revenue,
			FreightAmount:    effFreight,
			PurchaseCurrency: purchaseCurrency, PurchaseUnitPrice: item.PurchasePrice,
			CostExchangeRate: rate, PurchaseCost: purchaseCost, ProfitAmount: lineProfit,
			ProfitMargin: lineMargin, CostComplete: lineComplete,
		})
	}
	summary.ProductCostCNY = productCostCNY
	summary.FeeRevenue = nonNegativeTradeValue(order.PaymentFeeAmount)

	allCancelled := activeLineCount == 0 && summary.CancelledQuantity > 0
	if allCancelled {
		summary.FeeRevenue = 0
	} else if ordoroBundled {
		summary.Revenue = math.Max(0, math.Round((summary.OrdoroGrossAmount-shortage)*100)/100)
		summary.FeeRevenue = math.Min(summary.FeeRevenue, summary.Revenue)
		subtotal := math.Round((summary.Revenue-summary.FeeRevenue)*100) / 100
		summary.FreightRevenue = lineFreight
		switch {
		case summary.GoodsRevenue > subtotal+0.005 || lineFreight > subtotal+0.005 || (summary.GoodsRevenue > 0 && lineFreight > 0 && math.Abs(summary.GoodsRevenue+lineFreight-subtotal) > 0.01):
			addWarning("货款、客户运费与手续费合计不符，收入按 Ordoro 实付总额核算，请核对拆分")
		case summary.GoodsRevenue > 0 && lineFreight == 0:
			summary.FreightRevenue = math.Round((subtotal-summary.GoodsRevenue)*100) / 100
		case summary.GoodsRevenue == 0 && lineFreight > 0:
			summary.GoodsRevenue = math.Round((subtotal-lineFreight)*100) / 100
		}
	} else {
		if summary.GoodsRevenue == 0 && activeLineCount == 0 && summary.CancelledQuantity == 0 && order.QuotedGoodsAmount > 0 {
			summary.GoodsRevenue = order.QuotedGoodsAmount
		}
		freightMode := strings.ToLower(firstNonEmptyTrade(order.FreightMode, "customer_forwarder"))
		if freightMode == "quoted" && (activeLineCount > 0 || summary.CancelledQuantity == 0) {
			summary.FreightRevenue = nonNegativeTradeValue(order.QuotedFreightAmount)
			if summary.FreightRevenue <= 0 && lineFreight <= 0 {
				summary.CostComplete = false
				addWarning("已选择我方报价运费，但尚未填写报价运费")
			}
		}
		summary.FreightRevenue += lineFreight
		summary.Revenue = summary.GoodsRevenue + summary.FreightRevenue
		if summary.Revenue == 0 && summary.CancelledQuantity == 0 && order.TotalAmount > 0 {
			summary.Revenue = math.Max(0, order.TotalAmount-summary.FeeRevenue)
		}
		summary.Revenue = math.Round((summary.Revenue+summary.FeeRevenue)*100) / 100
	}
	summary.GrossPayment = summary.Revenue
	summary.CreditApplied = nonNegativeTradeValue(order.CreditAppliedAmount)
	summary.CashDue = math.Max(0, summary.GrossPayment-summary.CreditApplied)

	actualFreightCNY := 0.0
	freightMode := strings.ToLower(firstNonEmptyTrade(order.FreightMode, "customer_forwarder"))
	explicitCustomerForwarder := strings.EqualFold(strings.TrimSpace(order.FreightMode), "customer_forwarder")
	freightConfirmed := tradeOrderActualFreightConfirmed(order)
	hasActualFreight := order.ActualFreightAmount > 0 && (!explicitCustomerForwarder || len(order.Parcels) > 0 || ordoroBundled || lineFreight > 0 || order.IsDomestic())
	expectsFreightCost := tradeOrderExpectsFreightCost(order, ordoroBundled, freightMode, lineFreight, activeLineCount, summary.CancelledQuantity)
	if hasActualFreight || (expectsFreightCost && !freightConfirmed) {
		actualCurrency := strings.ToUpper(firstNonEmptyTrade(order.ActualFreightCurrency, "CNY"))
		actualRate := nonNegativeTradeValue(order.ActualFreightToCNYRate)
		if strings.EqualFold(actualCurrency, "CNY") {
			actualRate = 1
		}
		if !hasActualFreight {
			summary.CostComplete = false
			if order.IsDomestic() {
				addWarning("尚未录入国内快递/物流费（CNY），无运费可填 0 或选择免运费")
			} else if tradeStageAtOrAfter(order.Stage, model.TradeStageShipment) {
				addWarning("尚未录入国内货代/实际快递费（CNY），无运费可填 0")
			} else {
				addWarning("货代实际运费尚未录入，当前利润为暂估")
			}
		} else if actualRate <= 0 {
			summary.CostComplete = false
			summary.CNYComplete = false
			addWarning(fmt.Sprintf("缺少实际运费 %s 兑人民币汇率", actualCurrency))
		} else {
			actualFreightCNY = nonNegativeTradeValue(order.ActualFreightAmount) * actualRate
			if quoteRateCNY > 0 {
				summary.ActualFreightCost = actualFreightCNY / quoteRateCNY
			} else {
				summary.CostComplete = false
			}
		}
	}
	if activeLineCount == 0 && summary.CancelledQuantity > 0 {
		summary.AdditionalCost = 0
		summary.ActualFreightCost = 0
		summary.ProductCostCNY = 0
		actualFreightCNY = 0
	}
	summary.TotalCost = summary.ProductCost + summary.AdditionalCost + summary.ActualFreightCost
	summary.GoodsProfit = summary.GoodsRevenue - summary.ProductCost - summary.AdditionalCost
	summary.FreightProfit = summary.FreightRevenue - summary.ActualFreightCost
	summary.ProfitAmount = summary.Revenue - summary.TotalCost
	if summary.Revenue != 0 {
		summary.ProfitMargin = summary.ProfitAmount / summary.Revenue * 100
	}
	summary.FreightCostCNY = actualFreightCNY
	if quoteRateCNY > 0 {
		summary.RevenueCNY = summary.Revenue * quoteRateCNY
		summary.FreightRevenueCNY = summary.FreightRevenue * quoteRateCNY
		summary.FreightProfitCNY = summary.FreightRevenueCNY - actualFreightCNY
		summary.AdditionalCostCNY = summary.AdditionalCost * quoteRateCNY
		summary.TotalCostCNY = summary.ProductCostCNY + actualFreightCNY + summary.AdditionalCostCNY
		summary.ProfitAmountCNY = summary.RevenueCNY - summary.TotalCostCNY
		if summary.RevenueCNY != 0 {
			summary.ProfitMargin = summary.ProfitAmountCNY / summary.RevenueCNY * 100
		}
	} else {
		summary.TotalCostCNY = summary.ProductCostCNY + actualFreightCNY
	}
	summary.Finalized = order.Stage == model.TradeStageCompleted && summary.CostComplete && summary.CNYComplete && summary.Revenue > 0
	return summary
}

// buildTradeOrderProfitCheck computes the RBAC-scoped list of missing
// profit-related fields (freight, purchase price, exchange rate, selling price)
// BEFORE redactTradeOrder strips restricted fields. Each missing item is only
// disclosed if the caller has permission to view/supplement that domain so
// salespeople never infer supplier prices and buyers never infer customer prices.
func buildTradeOrderProfitCheck(
	order *model.TradeOrder,
	items []model.TradeOrderItem,
	summary *model.TradeProfitSummary,
	orderAccess *model.TradeOrderAccess,
	isOwner bool,
) *model.TradeOrderProfitCheck {
	if order == nil || orderAccess == nil || order.Stage == model.TradeStageCancelled {
		return nil
	}
	if summary == nil {
		summary = buildTradeProfitSummary(order, items)
	}
	activeLineCount := 0
	missingPurchaseCount := 0
	missingCostRateCount := 0
	missingSalesCount := 0
	lineFreight := 0.0
	currency := strings.ToUpper(firstNonEmptyTrade(order.Currency, "USD"))
	pricingMode := strings.TrimSpace(order.PricingMode)
	ordoroBundled := pricingMode == model.TradePricingModeOrdoroBundled && order.OrdoroGrossAmount > 0
	quoteRateCNY := nonNegativeTradeValue(order.QuoteExchangeRateCNY)
	if strings.EqualFold(currency, "CNY") {
		quoteRateCNY = 1
	}

	for _, item := range items {
		if (tradeItemUnavailable(&item) || tradeItemDeclined(&item)) && item.CancelledQuantity <= 0 {
			continue
		}
		origQty := nonNegativeTradeValue(item.Quantity)
		cancelQty := math.Min(origQty, nonNegativeTradeValue(item.CancelledQuantity))
		effQty := origQty - cancelQty
		if effQty <= 0 && cancelQty > 0 {
			continue
		}
		activeLineCount++
		effFreight := nonNegativeTradeValue(item.FreightAmount) - math.Min(nonNegativeTradeValue(item.FreightAmount), nonNegativeTradeValue(item.CancelFreightRefund))
		if effFreight > 0 {
			lineFreight += effFreight
		}
		if item.PurchasePrice <= 0 {
			missingPurchaseCount++
		}
		purchaseCurrency := tradePurchaseCurrency(&item)
		if purchaseCurrency != "" && !strings.EqualFold(purchaseCurrency, "CNY") && tradeProfitExchangeRate(currency, quoteRateCNY, &item) <= 0 {
			missingCostRateCount++
		}
		if !ordoroBundled && item.QuotedPrice <= 0 {
			missingSalesCount++
		}
	}

	// Fully cancelled orders (all items out-of-stock/cancelled) need no profit supplement.
	if activeLineCount == 0 && summary.CancelledQuantity > 0 {
		return &model.TradeOrderProfitCheck{Complete: true, CanSupplement: false}
	}

	missing := make([]model.TradeOrderMissingField, 0, 5)
	canCheckCost := orderAccess.CanViewProfit || orderAccess.CanViewSupplierPricing
	canCheckFreight := orderAccess.CanViewProfit || orderAccess.CanEditFreightCost
	canCheckCustomer := orderAccess.CanViewProfit || orderAccess.CanViewCustomerPricing

	// 1. Purchase unit price (admin/manager or procurement only — never leaked to sales)
	if canCheckCost && missingPurchaseCount > 0 {
		label := "缺采购价"
		if missingPurchaseCount > 1 {
			label = fmt.Sprintf("缺采购价(%d项)", missingPurchaseCount)
		}
		missing = append(missing, model.TradeOrderMissingField{
			Code:  "purchase_price",
			Label: label,
			Count: missingPurchaseCount,
		})
	}
	if canCheckCost && missingCostRateCount > 0 {
		missing = append(missing, model.TradeOrderMissingField{
			Code:  "cost_rate",
			Label: "缺采购汇率",
			Count: missingCostRateCount,
		})
	}

	// 2. Actual freight cost (forwarder fee or domestic courier fee)
	if canCheckFreight {
		freightMode := strings.ToLower(firstNonEmptyTrade(order.FreightMode, "customer_forwarder"))
		domestic := order.IsDomestic()
		expectsFreight := tradeOrderExpectsFreightCost(order, ordoroBundled, freightMode, lineFreight, activeLineCount, summary.CancelledQuantity)
		if expectsFreight && !tradeOrderActualFreightConfirmed(order) {
			label := "缺货代运费"
			if domestic {
				label = "缺国内快递费"
			}
			missing = append(missing, model.TradeOrderMissingField{
				Code:  "actual_freight",
				Label: label,
			})
		} else if order.ActualFreightAmount > 0 && !strings.EqualFold(firstNonEmptyTrade(order.ActualFreightCurrency, "CNY"), "CNY") && order.ActualFreightToCNYRate <= 0 {
			missing = append(missing, model.TradeOrderMissingField{
				Code:  "actual_freight_rate",
				Label: "缺运费汇率",
			})
		}
	}

	// 3. Settlement FX rate (for foreign currency orders)
	if canCheckCustomer && !strings.EqualFold(currency, "CNY") && quoteRateCNY <= 0 {
		missing = append(missing, model.TradeOrderMissingField{
			Code:  "exchange_rate",
			Label: "缺结汇汇率",
		})
	}

	// 4. Selling price / revenue
	if canCheckCustomer {
		if missingSalesCount > 0 {
			label := "缺对客售价"
			if missingSalesCount > 1 {
				label = fmt.Sprintf("缺对客售价(%d项)", missingSalesCount)
			}
			missing = append(missing, model.TradeOrderMissingField{
				Code:  "sales_price",
				Label: label,
				Count: missingSalesCount,
			})
		} else if summary.Revenue <= 0 {
			missing = append(missing, model.TradeOrderMissingField{
				Code:  "sales_price",
				Label: "缺成交金额",
			})
		}
		freightMode := strings.ToLower(firstNonEmptyTrade(order.FreightMode, "customer_forwarder"))
		if !ordoroBundled && freightMode == "quoted" && nonNegativeTradeValue(order.QuotedFreightAmount) <= 0 && lineFreight <= 0 {
			missing = append(missing, model.TradeOrderMissingField{
				Code:  "quoted_freight",
				Label: "缺对客运费",
			})
		}
	}

	return &model.TradeOrderProfitCheck{
		Complete:      len(missing) == 0,
		MissingFields: missing,
		CanSupplement: orderAccess.CanSupplementProfit || (isOwner && orderAccess.CanViewCustomerPricing),
	}
}
