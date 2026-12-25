package service

import (
	"math"
	"testing"

	"yaerp/internal/model"
)

func TestEnabledTradeStagesSkipSwitchedOffModules(t *testing.T) {
	modules := model.DefaultTradeModules()
	if !modules.Quotation {
		t.Fatal("default trade modules should enable quotation workflow")
	}
	modules.Quotation = false
	cases := map[string]string{
		model.TradeStageInquiry:    model.TradeStagePurchase,
		model.TradeStageQuotation:  model.TradeStagePurchase,
		model.TradeStagePurchase:   model.TradeStageReceiving,
		model.TradeStageShipment:   model.TradeStageCompleted,
		model.TradeStageCompleted:  "",
		model.TradeStageInspection: model.TradeStagePacking,
	}
	for stage, want := range cases {
		if got := nextEnabledTradeStage(stage, modules); got != want {
			t.Fatalf("next(%s) = %q, want %q", stage, got, want)
		}
	}
	if got := prevEnabledTradeStage(model.TradeStagePurchase, modules); got != "" {
		t.Fatalf("purchase must not return to switched-off quoting, got %q", got)
	}
	modules.Packing = false
	modules.Inspection = false
	modules.Forwarder = false
	if got := nextEnabledTradeStage(model.TradeStageReceiving, modules); got != model.TradeStageShipment {
		t.Fatalf("receiving should skip inspection, packing and forwarder, got %q", got)
	}
	if got := prevEnabledTradeStage(model.TradeStageShipment, modules); got != model.TradeStageReceiving {
		t.Fatalf("shipment should return to receiving, got %q", got)
	}
	if got := nextEnabledTradeStage(model.TradeStageQuotation, model.AllTradeModules()); got != model.TradeStagePurchase {
		t.Fatalf("all modules keep the full flow, got %q", got)
	}
}

func TestConfirmedOrderStartStage(t *testing.T) {
	if got := confirmedOrderStartStage(model.AllTradeModules()); got != model.TradeStagePurchase {
		t.Fatalf("start with every module = %q, want purchase", got)
	}
	modules := model.TradeModules{Shipment: true}
	if got := confirmedOrderStartStage(modules); got != model.TradeStageShipment {
		t.Fatalf("start with only shipment = %q", got)
	}
	if got := confirmedOrderStartStage(model.TradeModules{}); got != model.TradeStageCompleted {
		t.Fatalf("start with no modules = %q, want completed", got)
	}
}

func TestBlockersIgnoreSwitchedOffStages(t *testing.T) {
	order := &model.TradeOrder{ID: 1, Stage: model.TradeStageQuotation, Items: []model.TradeOrderItem{
		{ID: 1, LineNo: 1, SKU: "A", Quantity: 2, QuotedPrice: 10},
	}}
	if blockers := tradeOrderAdvanceBlockersWith(order, model.AllTradeModules()); len(blockers) != 1 {
		t.Fatalf("quotation needs an accepted quote when quoting is on, got %#v", blockers)
	}
	noQuote := model.DefaultTradeModules()
	noQuote.Quotation = false
	if blockers := tradeOrderAdvanceBlockersWith(order, noQuote); len(blockers) != 0 {
		t.Fatalf("an old quote must convert freely when quoting is off, got %#v", blockers)
	}

	order.Stage = model.TradeStageShipment
	order.Shipment = &model.TradeShipment{Carrier: "DHL", BookingNo: "B1", ShippingStatus: "已发货"}
	if blockers := tradeOrderAdvanceBlockersWith(order, model.AllTradeModules()); len(blockers) != 0 {
		t.Fatalf("obsolete payment proof blocker must never block shipment completion, got %#v", blockers)
	}
	if blockers := tradeOrderAdvanceBlockersWith(order, noQuote); len(blockers) != 0 {
		t.Fatalf("confirmed orders are already paid, got %#v", blockers)
	}
}

func TestApplyTradeItemPricing(t *testing.T) {
	item := &model.TradeOrderItem{Status: "客户确认"}
	applyTradeItemPricing(item, model.TradeOrderPricingItem{SalesPrice: 100, FreightAmount: 12, SupplierName: " 工厂A ", PurchasePrice: 60}, true, model.TradeStageInquiry)
	if item.QuotedPrice != 100 || item.FreightAmount != 12 || item.PurchasePrice != 60 || item.PurchaseCurrency != "CNY" || item.SupplierName != "工厂A" {
		t.Fatalf("pricing not applied: %#v", item)
	}
	// Entering a purchase price estimate must NOT silently auto-mark 已采购;
	// items must stay 待采购 until buyers explicitly confirm procurement.
	if tradeWorkflowString(item, "purchase_status") != tradePurchasePending || item.Status == tradePurchaseBought {
		t.Fatalf("entering cost estimate must keep purchase_status=待采购 (never auto-mark 已采购): %#v", item)
	}

	received := &model.TradeOrderItem{Status: "已到货", WorkflowData: map[string]any{"purchase_status": "已完成"}}
	applyTradeItemPricing(received, model.TradeOrderPricingItem{SalesPrice: 5, SupplierName: "B", PurchaseCurrency: "CNY", PurchasePrice: 3}, true, model.TradeStageReceiving)
	if received.Status != "已到货" || tradeWorkflowString(received, "purchase_status") != "已完成" {
		t.Fatalf("editing prices must not reset later progress: %#v", received)
	}

	noCost := &model.TradeOrderItem{}
	applyTradeItemPricing(noCost, model.TradeOrderPricingItem{SalesPrice: 8, SupplierName: "C", PurchaseCurrency: "CNY", PurchasePrice: 4}, false, model.TradeStageInquiry)
	if noCost.QuotedPrice != 8 || noCost.PurchasePrice != 0 || noCost.SupplierName != "" {
		t.Fatalf("users without cost access must not write cost: %#v", noCost)
	}
}

func TestConfirmedOrderProfitUsesCNYCostAndRate(t *testing.T) {
	order := &model.TradeOrder{Currency: "USD", QuoteExchangeRateCNY: 7, QuotedGoodsAmount: 1000, TotalAmount: 1000}
	items := []model.TradeOrderItem{{ID: 1, LineNo: 1, SKU: "A", Quantity: 10, QuotedPrice: 100, PurchaseCurrency: "CNY", PurchasePrice: 350}}
	summary := buildTradeProfitSummary(order, items)
	if !summary.CostComplete || !summary.CNYComplete {
		t.Fatalf("summary should be complete: %#v", summary)
	}
	if math.Abs(summary.ProfitAmountCNY-3500) > 1e-6 || math.Abs(summary.ProfitAmount-500) > 1e-6 || math.Abs(summary.ProfitMargin-50) > 1e-6 {
		t.Fatalf("profit = %v USD / %v CNY / %v%%, want 500 / 3500 / 50", summary.ProfitAmount, summary.ProfitAmountCNY, summary.ProfitMargin)
	}
}

func TestProfitCountsLineFreightAndPaymentFee(t *testing.T) {
	// Customer pays goods 1000 + freight 80 + PayPal fee 20 = 1100 USD gross.
	// The customer-paid fee is revenue.
	order := &model.TradeOrder{Currency: "USD", QuoteExchangeRateCNY: 7, PaymentFeeAmount: 20, TotalAmount: 1080}
	items := []model.TradeOrderItem{
		{ID: 1, LineNo: 1, SKU: "A", Quantity: 10, QuotedPrice: 80, FreightAmount: 50, PurchaseCurrency: "CNY", PurchasePrice: 300},
		{ID: 2, LineNo: 2, SKU: "B", Quantity: 1, QuotedPrice: 200, FreightAmount: 30, PurchaseCurrency: "CNY", PurchasePrice: 900},
	}
	summary := buildTradeProfitSummary(order, items)
	if !near(summary.FreightRevenue, 80) || !near(summary.FeeRevenue, 20) || !near(summary.Revenue, 1100) || !near(summary.GrossPayment, 1100) {
		t.Fatalf("revenue parts = goods %v freight %v fee %v net %v gross %v", summary.GoodsRevenue, summary.FreightRevenue, summary.FeeRevenue, summary.Revenue, summary.GrossPayment)
	}
	// Freight is charged but domestic forwarder actual cost is not entered yet.
	if !near(summary.ProfitAmountCNY, 1100*7-3900) || summary.CostComplete {
		t.Fatalf("profit CNY = %v (complete %v, %v), want %v", summary.ProfitAmountCNY, summary.CostComplete, summary.Warnings, 1100*7-3900)
	}
}

func near(a, b float64) bool { return math.Abs(a-b) < 1e-6 }

func TestPurchaseNeedsOnlyCostWithoutQuoting(t *testing.T) {
	item := model.TradeOrderItem{ID: 1, LineNo: 1, SKU: "A", Quantity: 1, QuotedPrice: 10}
	applyTradeItemPricing(&item, model.TradeOrderPricingItem{SalesPrice: 10, PurchasePrice: 6}, true, model.TradeStagePurchase)
	order := &model.TradeOrder{ID: 1, Stage: model.TradeStagePurchase, Items: []model.TradeOrderItem{item}}
	noQuote := model.DefaultTradeModules()
	noQuote.Quotation = false
	// Entering purchase price alone leaves item 待采购 and MUST block advancing to receiving!
	if blockers := tradeOrderAdvanceBlockersWith(order, noQuote); len(blockers) != 1 {
		t.Fatalf("unconfirmed purchase price estimate must still block advancing to receiving, got %#v", blockers)
	}
	// Once explicitly marked 已采购, advancing succeeds without quoting while quoting still requires supplier.
	setTradeWorkflowValue(&order.Items[0], "purchase_status", tradePurchaseBought)
	if blockers := tradeOrderAdvanceBlockersWith(order, noQuote); len(blockers) != 0 {
		t.Fatalf("explicit 已采购 should unblock without quoting, got %#v", blockers)
	}
	if blockers := tradeOrderAdvanceBlockersWith(order, model.AllTradeModules()); len(blockers) != 1 {
		t.Fatalf("with quoting the adopted supplier is still required, got %#v", blockers)
	}
}

func TestPurchaseStatusesAndNotBought(t *testing.T) {
	for status, want := range map[string]string{"": "待采购", "询价中": "待采购", "已下单": "已采购", "生产中": "已采购", "已采购": "已采购", "没买到": "没买到"} {
		if got := normalizeTradePurchaseStatus(status); got != want {
			t.Fatalf("normalize(%q) = %q, want %q", status, got, want)
		}
	}
	items := []model.TradeOrderItem{
		{ID: 1, LineNo: 1, SKU: "A", Quantity: 2, QuotedPrice: 10},
		{ID: 2, LineNo: 2, SKU: "B", Quantity: 1, QuotedPrice: 50, PurchasePrice: 30},
	}
	set := func(index int, status string) {
		if err := applyTradeStageItemUpdate(model.TradeStagePurchase, &items[index], &model.UpdateTradeStageItemRequest{
			PurchasePrice: items[index].PurchasePrice, WorkflowData: map[string]any{"purchase_status": status},
		}); err != nil {
			t.Fatal(err)
		}
	}
	noQuote := model.DefaultTradeModules()
	noQuote.Quotation = false
	order := &model.TradeOrder{ID: 1, Stage: model.TradeStagePurchase, Currency: "CNY", Items: items}
	set(0, "待采购")
	set(1, "已采购")
	if blockers := tradeOrderAdvanceBlockersWith(order, noQuote); len(blockers) != 1 {
		t.Fatalf("a 待采购 line blocks, got %#v", blockers)
	}
	set(0, "没买到")
	if !tradeItemExcluded(&items[0]) {
		t.Fatalf("没买到 must leave the order: %#v", items[0].WorkflowData)
	}
	if blockers := tradeOrderAdvanceBlockersWith(order, noQuote); len(blockers) != 0 {
		t.Fatalf("没买到 and 已采购 may move on, got %#v", blockers)
	}
	if summary := buildTradeProfitSummary(order, items); !near(summary.GoodsRevenue, 50) {
		t.Fatalf("没买到 must not count in revenue, got %v", summary.GoodsRevenue)
	}
	set(0, "已采购")
	if tradeItemExcluded(&items[0]) {
		t.Fatal("changing 没买到 back must bring the line back")
	}
}

func TestReceivingAndInspectionStatusFillQuantities(t *testing.T) {
	item := model.TradeOrderItem{ID: 1, LineNo: 1, SKU: "A", Quantity: 5}
	_ = applyTradeStageItemUpdate(model.TradeStageReceiving, &item, &model.UpdateTradeStageItemRequest{WorkflowData: map[string]any{"receipt_status": "全部到货"}})
	if item.ReceivedQuantity != 5 {
		t.Fatalf("全部到货 should fill the received quantity, got %v", item.ReceivedQuantity)
	}
	other := model.TradeOrderItem{ID: 2, LineNo: 2, SKU: "B", Quantity: 4}
	_ = applyTradeStageItemUpdate(model.TradeStageReceiving, &other, &model.UpdateTradeStageItemRequest{ReceivedQuantity: 4, WorkflowData: map[string]any{"receipt_status": "待到货"}})
	if tradeWorkflowString(&other, "receipt_status") != "全部到货" {
		t.Fatalf("a full quantity should mark 全部到货, got %q", tradeWorkflowString(&other, "receipt_status"))
	}
	order := &model.TradeOrder{ID: 1, Stage: model.TradeStageReceiving, Items: []model.TradeOrderItem{item, other}}
	if blockers := tradeOrderAdvanceBlockersWith(order, model.DefaultTradeModules()); len(blockers) != 0 {
		t.Fatalf("all received should move on, got %#v", blockers)
	}
	_ = applyTradeStageItemUpdate(model.TradeStageInspection, &item, &model.UpdateTradeStageItemRequest{WorkflowData: map[string]any{"inspection_result": "合格"}})
	if item.AcceptedQuantity != 5 {
		t.Fatalf("合格 should fill the accepted quantity, got %v", item.AcceptedQuantity)
	}
}

func TestParcelsSplitBoxesAcrossCarriers(t *testing.T) {
	groups := []model.TradePackingGroup{{GroupNo: 1, Copies: 3}, {GroupNo: 2, Copies: 1}}
	parcels, err := buildTradeParcels([]model.TradeParcelInput{
		{Carrier: "DHL", TrackingNo: "D1", ShippingStatus: "已发货", ActualFreightAmount: 300, Boxes: []model.TradeParcelBox{{GroupNo: 1, Copies: 2}}},
		{Carrier: "FedEx", TrackingNo: "F1", ActualFreightCurrency: "USD", ActualFreightAmount: 20, ActualFreightToCNYRate: 7, Boxes: []model.TradeParcelBox{{GroupNo: 1, Copies: 1}, {GroupNo: 2, Copies: 1}}},
	}, groups)
	if err != nil {
		t.Fatal(err)
	}
	summary := tradeParcelSummary(parcels)
	if summary.Carrier != "DHL / FedEx" || summary.BookingNo != "D1、F1" || summary.ShippingStatus != "未发货" || !near(summary.ActualFreightAmount, 440) {
		t.Fatalf("summary = %#v", summary)
	}
	blockers := tradeParcelBlockers(parcels, groups)
	if len(blockers) != 1 || blockers[0] != "包裹 2 还没有标记为已发货" {
		t.Fatalf("blockers = %#v", blockers)
	}
	parcels[1].ShippingStatus = "已发货"
	if blockers := tradeParcelBlockers(parcels, groups); len(blockers) != 0 {
		t.Fatalf("all shipped, all boxes placed: %#v", blockers)
	}
	if blockers := tradeParcelBlockers(parcels[:1], groups); len(blockers) != 1 || blockers[0] != "还有箱子没分到包裹：箱组 1 剩 1 箱、箱组 2 剩 1 箱" {
		t.Fatalf("unplaced boxes = %#v", blockers)
	}
	if _, err := buildTradeParcels([]model.TradeParcelInput{{Boxes: []model.TradeParcelBox{{GroupNo: 1, Copies: 4}}}}, groups); err == nil {
		t.Fatal("more boxes than packed must be refused")
	}
	if _, err := buildTradeParcels([]model.TradeParcelInput{{Boxes: []model.TradeParcelBox{{GroupNo: 9, Copies: 1}}}}, groups); err == nil {
		t.Fatal("unknown box group must be refused")
	}
	if _, err := buildTradeParcels([]model.TradeParcelInput{{ActualFreightCurrency: "USD", ActualFreightAmount: 10}}, groups); err == nil {
		t.Fatal("foreign freight needs a rate")
	}
}

func TestParcelFreightCountsAsCost(t *testing.T) {
	order := &model.TradeOrder{Currency: "USD", QuoteExchangeRateCNY: 7, TotalAmount: 100, FreightMode: "customer_forwarder",
		ActualFreightCurrency: "CNY", ActualFreightAmount: 140, ActualFreightToCNYRate: 1, Parcels: []model.TradeParcel{{ParcelNo: 1}}}
	items := []model.TradeOrderItem{{ID: 1, LineNo: 1, SKU: "A", Quantity: 1, QuotedPrice: 100, PurchaseCurrency: "CNY", PurchasePrice: 300}}
	if summary := buildTradeProfitSummary(order, items); !near(summary.ProfitAmountCNY, 700-300-140) {
		t.Fatalf("parcel freight must reduce profit, got %v", summary.ProfitAmountCNY)
	}
}

func TestDirectForwarderFreightAndShortageRefundProfit(t *testing.T) {
	// Two SKUs: SKU A qty 2 @ 500 + freight 40 (purchase 2000 CNY each); SKU B qty 1 @ 200 + freight 20 (out of stock -> refunded).
	// Forwarder actual freight = 210 CNY entered directly on order without parcels.
	order := &model.TradeOrder{
		Currency: "USD", QuoteExchangeRateCNY: 7,
		ActualFreightCurrency: "CNY", ActualFreightAmount: 210, ActualFreightToCNYRate: 1,
		Stage: model.TradeStagePurchase,
	}
	items := []model.TradeOrderItem{
		{ID: 1, LineNo: 1, SKU: "A", Quantity: 2, QuotedPrice: 500, FreightAmount: 40, PurchaseCurrency: "CNY", PurchasePrice: 2000, Status: "已采购", WorkflowData: map[string]any{"purchase_status": "已采购"}},
		{ID: 2, LineNo: 2, SKU: "B", Quantity: 1, QuotedPrice: 200, FreightAmount: 20, CancelledQuantity: 1, CancelSettlement: model.TradeShortageSettlementRefunded, CancelFreightRefund: 20},
	}
	summary := buildTradeProfitSummary(order, items)
	if !summary.CostComplete || !near(summary.GoodsRevenue, 1000) || !near(summary.FreightRevenue, 40) || !near(summary.Revenue, 1040) {
		t.Fatalf("unexpected shortage refund summary: %#v", summary)
	}
	if !near(summary.ShortageRefunded, 220) || !near(summary.TotalQuantity, 3) || !near(summary.EffectiveQuantity, 2) || !near(summary.CancelledQuantity, 1) {
		t.Fatalf("shortage counters wrong: %#v", summary)
	}
	// Revenue 1040*7 = 7280 CNY; Cost = 2*2000 + 210 = 4210 CNY; Profit = 3070 CNY; FreightProfit = 40 - 30 = 10 USD.
	if !near(summary.ProfitAmountCNY, 3070) || !near(summary.FreightProfit, 10) {
		t.Fatalf("profit=%v freightProfit=%v want 3070 / 10", summary.ProfitAmountCNY, summary.FreightProfit)
	}
	// Fully refunded line must NOT block purchase stage advancement.
	order.Items = items
	noQuote := model.DefaultTradeModules()
	noQuote.Quotation = false
	if blockers := tradeOrderAdvanceBlockersWith(order, noQuote); len(blockers) != 0 {
		t.Fatalf("refunded item must not block stage advance: %#v", blockers)
	}
}

func TestShortageCreditAndNextOrderOffsetAccounting(t *testing.T) {
	// Order #1: Customer paid 520 USD (500 goods + 20 shipping), item out of stock -> held as store credit.
	order1 := &model.TradeOrder{Currency: "USD", QuoteExchangeRateCNY: 7, PaymentFeeAmount: 26}
	items1 := []model.TradeOrderItem{
		{ID: 1, LineNo: 1, SKU: "OUT", Quantity: 1, QuotedPrice: 500, FreightAmount: 20, CancelledQuantity: 1, CancelSettlement: model.TradeShortageSettlementCredit, CancelFreightRefund: 20},
	}
	s1 := buildTradeProfitSummary(order1, items1)
	if !near(s1.Revenue, 0) || !near(s1.ProfitAmountCNY, 0) || !near(s1.ShortageCredited, 520) {
		t.Fatalf("full credited shortage must zero out order1 profit: %#v", s1)
	}

	// Order #2: Customer buys 500 goods + 40 shipping + 27 PayPal fee (= 567 gross), deducts 520 credit -> CashDue = 47,
	// while real revenue stays 567 USD including the fee.
	order2 := &model.TradeOrder{
		Currency: "USD", QuoteExchangeRateCNY: 7, PaymentFeeAmount: 27,
		CreditAppliedAmount:   520,
		ActualFreightCurrency: "CNY", ActualFreightAmount: 140, ActualFreightToCNYRate: 1,
	}
	items2 := []model.TradeOrderItem{
		{ID: 2, LineNo: 1, SKU: "NEXT", Quantity: 2, QuotedPrice: 250, FreightAmount: 40, PurchaseCurrency: "CNY", PurchasePrice: 1200},
	}
	s2 := buildTradeProfitSummary(order2, items2)
	if !near(s2.Revenue, 567) || !near(s2.GrossPayment, 567) || !near(s2.CreditApplied, 520) || !near(s2.CashDue, 47) {
		t.Fatalf("order2 reconciliation wrong: rev=%v gross=%v credit=%v cashDue=%v", s2.Revenue, s2.GrossPayment, s2.CreditApplied, s2.CashDue)
	}
	// Real profit = 567*7 - 2*1200 - 140 = 3969 - 2540 = 1429 CNY (unaffected by credit deduction!)
	if !near(s2.ProfitAmountCNY, 1429) {
		t.Fatalf("order2 real profit CNY = %v, want 1429", s2.ProfitAmountCNY)
	}
}

func TestOrdoroBundledTemplateProfitFormula(t *testing.T) {
	// Real order 1-1-32649 (1062540, qty 5):
	// Ordoro imported gross = $667.80, PayPal 5% fee = $31.80 -> subtotal = $636.00.
	// NO fake per-SKU selling price (QuotedPrice = 0)!
	// Purchase = CNY 400 * 5 = CNY 2,000; Forwarder freight = CNY 1,200; Rate = 7.0.
	// Profit = 667.80 * 7.0 - 2000 - 1200 = 4674.6 - 3200 = CNY 1,474.60!
	order := &model.TradeOrder{
		Currency:               "USD",
		PricingMode:            model.TradePricingModeOrdoroBundled,
		OrdoroGrossAmount:      667.80,
		PaymentFeeAmount:       31.80,
		QuoteExchangeRateCNY:   7.0,
		ActualFreightCurrency:  "CNY",
		ActualFreightAmount:    1200,
		ActualFreightToCNYRate: 1,
		Stage:                  model.TradeStageCompleted,
	}
	items := []model.TradeOrderItem{
		{ID: 1, LineNo: 1, SKU: "1062540-Sealed", Quantity: 5, QuotedPrice: 0, PurchaseCurrency: "CNY", PurchasePrice: 400},
	}
	summary := buildTradeProfitSummary(order, items)
	if !summary.CostComplete || !summary.CNYComplete || !summary.Finalized {
		t.Fatalf("ordoro bundled without fake unit quote must be complete & finalized: %#v", summary)
	}
	if !near(summary.Revenue, 667.80) || !near(summary.RevenueCNY, 4674.60) || !near(summary.ProductCostCNY, 2000.00) || !near(summary.FreightCostCNY, 1200.00) || !near(summary.ProfitAmountCNY, 1474.60) {
		t.Fatalf("ordoro bundled math wrong: rev=%v revCNY=%v prodCNY=%v frtCNY=%v profitCNY=%v",
			summary.Revenue, summary.RevenueCNY, summary.ProductCostCNY, summary.FreightCostCNY, summary.ProfitAmountCNY)
	}

	// Optional PI breakdown: if user enters real unit quote $72 (5*$72=$360),
	// system automatically reconciles quoted shipping = $636 - $360 = $276 while keeping exact same profit!
	items[0].QuotedPrice = 72
	summarySplit := buildTradeProfitSummary(order, items)
	if !near(summarySplit.GoodsRevenue, 360.00) || !near(summarySplit.FreightRevenue, 276.00) || !near(summarySplit.Revenue, 667.80) || !near(summarySplit.ProfitAmountCNY, 1474.60) {
		t.Fatalf("optional PI breakdown wrong: goods=%v freight=%v rev=%v profit=%v",
			summarySplit.GoodsRevenue, summarySplit.FreightRevenue, summarySplit.Revenue, summarySplit.ProfitAmountCNY)
	}
}
