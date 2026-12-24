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

func TestBuildTradeOrderProfitCheckRBACScoping(t *testing.T) {
	order := &model.TradeOrder{
		Stage:                model.TradeStageCompleted,
		DeliveryScope:        model.TradeDeliveryScopeInternational,
		PricingMode:          model.TradePricingModeOrdoroBundled,
		OrdoroGrossAmount:    500,
		Currency:             "USD",
		QuoteExchangeRateCNY: 0, // missing FX
		ActualFreightAmount:  0, // missing forwarder freight
	}
	items := []model.TradeOrderItem{
		{ID: 1, LineNo: 1, SKU: "A01", Quantity: 2, PurchasePrice: 0}, // missing purchase price
	}

	// 1. Admin/Manager sees all three missing items: purchase_price, actual_freight, exchange_rate.
	adminAccess := &model.TradeOrderAccess{
		CanViewProfit:          true,
		CanViewSupplierPricing: true,
		CanViewCustomerPricing: true,
		CanEditFreightCost:     true,
		CanSupplementProfit:    true,
	}
	adminCheck := buildTradeOrderProfitCheck(order, items, nil, adminAccess, false)
	if adminCheck == nil || adminCheck.Complete || len(adminCheck.MissingFields) != 3 {
		t.Fatalf("expected 3 missing fields for admin, got %#v", adminCheck)
	}

	// 2. Salesperson (owner + logistics, NO supplier/profit access) must NOT see purchase_price.
	salesAccess := &model.TradeOrderAccess{
		CanViewProfit:          false,
		CanViewSupplierPricing: false,
		CanViewCustomerPricing: true,
		CanEditFreightCost:     true,
		CanSupplementProfit:    true,
	}
	salesCheck := buildTradeOrderProfitCheck(order, items, nil, salesAccess, true)
	if salesCheck == nil || salesCheck.Complete || len(salesCheck.MissingFields) != 2 {
		t.Fatalf("expected 2 missing fields (freight + fx) for salesperson, got %#v", salesCheck)
	}
	for _, f := range salesCheck.MissingFields {
		if f.Code == "purchase_price" || f.Code == "cost_rate" {
			t.Fatalf("salesperson must NOT see supplier cost gap: %#v", f)
		}
	}

	// 3. Procurement buyer sees ONLY purchase_price — never customer FX or freight.
	buyerAccess := &model.TradeOrderAccess{
		CanViewProfit:          false,
		CanViewSupplierPricing: true,
		CanViewCustomerPricing: false,
		CanEditFreightCost:     false,
		CanSupplementProfit:    false,
	}
	buyerCheck := buildTradeOrderProfitCheck(order, items, nil, buyerAccess, false)
	if buyerCheck == nil || buyerCheck.Complete || len(buyerCheck.MissingFields) != 1 || buyerCheck.MissingFields[0].Code != "purchase_price" {
		t.Fatalf("expected only purchase_price missing for buyer, got %#v", buyerCheck)
	}

	// 4. Domestic completed order with 0 freight is flagged unless marked 到付/自提/免运.
	domestic := &model.TradeOrder{
		Stage:         model.TradeStageCompleted,
		DeliveryScope: model.TradeDeliveryScopeDomestic,
		Currency:      "CNY",
		PricingMode:   model.TradePricingModeItemized,
	}
	domItems := []model.TradeOrderItem{
		{ID: 2, LineNo: 1, SKU: "B02", Quantity: 1, QuotedPrice: 1500, PurchasePrice: 1100, PurchaseCurrency: "CNY"},
	}
	domCheck := buildTradeOrderProfitCheck(domestic, domItems, nil, adminAccess, false)
	if domCheck == nil || domCheck.Complete || len(domCheck.MissingFields) != 1 || domCheck.MissingFields[0].Code != "actual_freight" {
		t.Fatalf("domestic order with 0 freight and no waiver should flag actual_freight, got %#v", domCheck)
	}
	domestic.ActualFreightNotes = "顺丰到付"
	domWaived := buildTradeOrderProfitCheck(domestic, domItems, nil, adminAccess, false)
	if domWaived == nil || !domWaived.Complete {
		t.Fatalf("domestic order marked 到付 should be complete, got %#v", domWaived)
	}
}

func TestZeroConfirmedFreightClearsMissingAndFinalizesProfit(t *testing.T) {
	adminAccess := &model.TradeOrderAccess{
		CanViewProfit:          true,
		CanViewSupplierPricing: true,
		CanViewCustomerPricing: true,
		CanEditFreightCost:     true,
		CanSupplementProfit:    true,
	}

	// 1. Domestic completed order with 0 freight explicitly confirmed (even when note is "国内快递费 · 中通").
	domestic := &model.TradeOrder{
		Stage:                  model.TradeStageCompleted,
		DeliveryScope:          model.TradeDeliveryScopeDomestic,
		Currency:               "CNY",
		PricingMode:            model.TradePricingModeItemized,
		ActualFreightAmount:    0,
		ActualFreightNotes:     "国内快递费 · 中通",
		ActualFreightConfirmed: true,
	}
	domItems := []model.TradeOrderItem{
		{ID: 1, LineNo: 1, SKU: "SKU-DOM", Quantity: 2, QuotedPrice: 500, PurchasePrice: 300, PurchaseCurrency: "CNY"},
	}
	domSummary := buildTradeProfitSummary(domestic, domItems)
	if !domSummary.CostComplete || !domSummary.Finalized || !almostEqual(domSummary.ProfitAmountCNY, 400) {
		t.Fatalf("expected finalized domestic 0-freight profit=400, got %+v", domSummary)
	}
	domCheck := buildTradeOrderProfitCheck(domestic, domItems, domSummary, adminAccess, false)
	if domCheck == nil || !domCheck.Complete || len(domCheck.MissingFields) != 0 {
		t.Fatalf("expected zero missing fields for confirmed 0 domestic freight, got %#v", domCheck)
	}

	// 2. International Ordoro-bundled order with 0 freight explicitly confirmed and NO waiver note.
	intlOrdoro := &model.TradeOrder{
		Stage:                  model.TradeStageCompleted,
		DeliveryScope:          model.TradeDeliveryScopeInternational,
		PricingMode:            model.TradePricingModeOrdoroBundled,
		OrdoroGrossAmount:      500,
		Currency:               "USD",
		QuoteExchangeRateCNY:   7.0,
		ActualFreightAmount:    0,
		ActualFreightNotes:     "",
		ActualFreightConfirmed: true,
	}
	intlItems := []model.TradeOrderItem{
		{ID: 2, LineNo: 1, SKU: "SKU-INTL", Quantity: 1, PurchasePrice: 2000, PurchaseCurrency: "CNY"},
	}
	intlSummary := buildTradeProfitSummary(intlOrdoro, intlItems)
	if !intlSummary.CostComplete || !intlSummary.Finalized || !almostEqual(intlSummary.ProfitAmountCNY, 1500) {
		t.Fatalf("expected finalized international 0-freight profit=1500, got %+v", intlSummary)
	}
	intlCheck := buildTradeOrderProfitCheck(intlOrdoro, intlItems, intlSummary, adminAccess, false)
	if intlCheck == nil || !intlCheck.Complete || len(intlCheck.MissingFields) != 0 {
		t.Fatalf("expected zero missing fields for confirmed 0 international freight, got %#v", intlCheck)
	}

	// 3. International order with unconfirmed 0 freight still flags 缺货代运费.
	intlOrdoro.ActualFreightConfirmed = false
	unconfirmedCheck := buildTradeOrderProfitCheck(intlOrdoro, intlItems, nil, adminAccess, false)
	if unconfirmedCheck == nil || unconfirmedCheck.Complete || len(unconfirmedCheck.MissingFields) != 1 || unconfirmedCheck.MissingFields[0].Code != "actual_freight" {
		t.Fatalf("expected unconfirmed 0 international freight to flag actual_freight, got %#v", unconfirmedCheck)
	}
}

func TestResolveSupplementFreightConfirmed(t *testing.T) {
	bPtr := func(v bool) *bool { return &v }

	// Note-only edit on unconfirmed order (amount omitted, explicit nil): MUST stay false!
	if got := resolveSupplementFreightConfirmed(false, 0, false, nil); got {
		t.Fatal("note-only edit on unconfirmed order must NOT falsely confirm freight")
	}
	// Note-only edit on already-confirmed 0-freight order: preserves true.
	if got := resolveSupplementFreightConfirmed(true, 0, false, nil); !got {
		t.Fatal("note-only edit on already-confirmed order must preserve confirmed=true")
	}
	// Explicitly submitting 0 freight (amountProvided=true): confirms true.
	if got := resolveSupplementFreightConfirmed(false, 0, true, nil); !got {
		t.Fatal("explicitly submitting actual_freight_amount=0 must confirm freight")
	}
	// Explicitly clearing confirmed 0 freight back to blank (explicitConfirmed=false, amount=0): resets to false!
	if got := resolveSupplementFreightConfirmed(true, 0, true, bPtr(false)); got {
		t.Fatal("explicit actual_freight_confirmed=false with amount=0 must reset confirmed to false")
	}
	// Positive amount always confirms true even if explicitConfirmed=false.
	if got := resolveSupplementFreightConfirmed(false, 120, true, bPtr(false)); !got {
		t.Fatal("positive actual_freight_amount must always be confirmed")
	}
}
