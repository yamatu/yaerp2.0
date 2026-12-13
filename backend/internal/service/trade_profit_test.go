package service

import (
	"math"
	"testing"

	"yaerp/internal/model"
)

func almostEqual(a, b float64) bool {
	return math.Abs(a-b) < 0.01
}

func TestBuildTradeProfitSummaryOrdoroBundled(t *testing.T) {
	// Ordoro gross = $667.80 (Goods $360 + Shipping $276 = $636, + 5% PayPal fee $31.80)
	order := &model.TradeOrder{
		PricingMode:           model.TradePricingModeOrdoroBundled,
		OrdoroGrossAmount:     667.80,
		PaymentFeeAmount:      31.80,
		Currency:              "USD",
		QuoteExchangeRateCNY:  7.2,
		ActualFreightAmount:   650,
		ActualFreightCurrency: "CNY",
		Stage:                 model.TradeStageCompleted,
	}
	items := []model.TradeOrderItem{
		{
			ID: 1, LineNo: 1, SKU: "1062540", Quantity: 5,
			PurchasePrice: 300, PurchaseCurrency: "CNY",
		},
	}

	got := buildTradeProfitSummary(order, items)
	if !almostEqual(got.Revenue, 667.8) {
		t.Fatalf("expected net revenue 667.8, got %.2f", got.Revenue)
	}
	if !almostEqual(got.RevenueCNY, 667.8*7.2) {
		t.Fatalf("expected revenue CNY %.2f, got %.2f", 667.8*7.2, got.RevenueCNY)
	}
	// Product cost = 5 * 300 = 1500 CNY, Freight = 650 CNY => Profit = 4808.16 - 2150 = 2658.16
	if !almostEqual(got.ProductCostCNY, 1500.0) {
		t.Fatalf("expected product cost CNY 1500, got %.2f", got.ProductCostCNY)
	}
	if !almostEqual(got.ProfitAmountCNY, 2658.16) {
		t.Fatalf("expected profit CNY 2658.16, got %.2f", got.ProfitAmountCNY)
	}
	if !got.Finalized {
		t.Fatalf("expected finalized=true, warnings=%v", got.Warnings)
	}
}

func TestBuildTradeProfitSummaryCreditOffsetDoesNotReduceProfit(t *testing.T) {
	order := &model.TradeOrder{
		PricingMode:           model.TradePricingModeItemized,
		Currency:              "USD",
		QuoteExchangeRateCNY:  7.0,
		FreightMode:           "quoted",
		QuotedFreightAmount:   100,
		PaymentFeeAmount:      25,
		CreditAppliedAmount:   120,
		ActualFreightAmount:   400,
		ActualFreightCurrency: "CNY",
		Stage:                 model.TradeStageCompleted,
	}
	items := []model.TradeOrderItem{
		{
			ID: 1, LineNo: 1, SKU: "A01", Quantity: 2,
			QuotedPrice: 200, PurchasePrice: 800, PurchaseCurrency: "CNY",
		},
	}
	got := buildTradeProfitSummary(order, items)
	// Net revenue = 400 + 100 + 25 = 525 USD => 3675 CNY; Gross = 525 USD; CashDue = 525 - 120 = 405 USD
	if !almostEqual(got.Revenue, 525.0) {
		t.Fatalf("expected revenue 525, got %.2f", got.Revenue)
	}
	if !almostEqual(got.CashDue, 405.0) {
		t.Fatalf("expected cash due 405, got %.2f", got.CashDue)
	}
	// Profit = 3675 - 1600 - 400 = 1675 CNY (credit applied must NOT lower profit)
	if !almostEqual(got.ProfitAmountCNY, 1675.0) {
		t.Fatalf("expected profit 1675 CNY, got %.2f", got.ProfitAmountCNY)
	}
}

func TestBuildTradeProfitSummaryShortageFullCancelZeroesOrder(t *testing.T) {
	order := &model.TradeOrder{
		PricingMode:           model.TradePricingModeOrdoroBundled,
		OrdoroGrossAmount:     525.0,
		PaymentFeeAmount:      25.0,
		Currency:              "USD",
		QuoteExchangeRateCNY:  7.2,
		ActualFreightAmount:   200,
		ActualFreightCurrency: "CNY",
	}
	items := []model.TradeOrderItem{
		{
			ID: 1, LineNo: 1, SKU: "X1", Quantity: 2,
			CancelledQuantity: 2, CancelSettlement: model.TradeShortageSettlementCredit,
			PurchasePrice: 400, PurchaseCurrency: "CNY",
		},
	}
	got := buildTradeProfitSummary(order, items)
	if got.Revenue != 0 || got.ProductCostCNY != 0 || got.ProfitAmountCNY != 0 || got.GrossPayment != 0 {
		t.Fatalf("expected zeroed cancelled order, got rev=%.2f cost=%.2f profit=%.2f gross=%.2f",
			got.Revenue, got.ProductCostCNY, got.ProfitAmountCNY, got.GrossPayment)
	}
}
