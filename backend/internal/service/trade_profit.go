package service

import (
	"fmt"
	"math"
	"strings"

	"yaerp/internal/model"
)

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
	hasActualFreight := order.ActualFreightAmount > 0 && (!explicitCustomerForwarder || len(order.Parcels) > 0 || ordoroBundled || lineFreight > 0 || order.IsDomestic())
	domesticFreightWaived := order.IsDomestic() && (strings.Contains(order.ActualFreightNotes, "到付") || strings.Contains(order.ActualFreightNotes, "自提") || strings.Contains(order.ActualFreightNotes, "免运"))
	expectsFreightCost := (ordoroBundled || freightMode == "quoted" || lineFreight > 0) && (activeLineCount > 0 || summary.CancelledQuantity == 0) && !domesticFreightWaived
	if hasActualFreight || expectsFreightCost {
		actualCurrency := strings.ToUpper(firstNonEmptyTrade(order.ActualFreightCurrency, "CNY"))
		actualRate := nonNegativeTradeValue(order.ActualFreightToCNYRate)
		if strings.EqualFold(actualCurrency, "CNY") {
			actualRate = 1
		}
		if !hasActualFreight {
			summary.CostComplete = false
			if order.IsDomestic() {
				addWarning("尚未录入国内快递/物流费（CNY），若客户到付可在国内发货备注填写「到付」")
			} else if tradeStageAtOrAfter(order.Stage, model.TradeStageShipment) {
				addWarning("尚未录入国内货代/实际快递费（CNY）")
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
