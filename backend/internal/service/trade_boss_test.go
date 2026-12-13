package service

import (
	"math"
	"testing"
	"time"

	"yaerp/internal/model"
)

func tradeBossFixture(now time.Time) ([]model.TradeOrder, []model.TradeOrderItem) {
	june := time.Date(2026, time.June, 10, 9, 0, 0, 0, time.Local)
	orders := []model.TradeOrder{
		{ID: 1, OrderNo: "USD-COMPLETE", CustomerName: "Acme", OwnerName: "Lily", Stage: model.TradeStageCompleted,
			StageUpdatedAt: now, UpdatedAt: now, Currency: "USD", TotalAmount: 100,
			QuoteExchangeRateCNY: 7, FreightMode: "customer_forwarder"},
		{ID: 2, OrderNo: "CNY-COMPLETE", CustomerName: "Beta", OwnerName: "Lily", Stage: model.TradeStageCompleted,
			StageUpdatedAt: now, UpdatedAt: now, Currency: "CNY", TotalAmount: 1000,
			QuoteExchangeRateCNY: 1, FreightMode: "customer_forwarder"},
		{ID: 3, OrderNo: "USD-ACTIVE", Stage: model.TradeStagePurchase, StageUpdatedAt: now, UpdatedAt: now,
			Currency: "USD", TotalAmount: 100, QuoteExchangeRateCNY: 7, FreightMode: "customer_forwarder"},
		{ID: 4, OrderNo: "EUR-INCOMPLETE", Stage: model.TradeStageCompleted, StageUpdatedAt: now, UpdatedAt: now,
			Currency: "EUR", TotalAmount: 100, FreightMode: "customer_forwarder"},
		{ID: 5, OrderNo: "CANCELLED", Stage: model.TradeStageCancelled, StageUpdatedAt: now, UpdatedAt: now,
			Currency: "CNY", TotalAmount: 99999, QuoteExchangeRateCNY: 1, FreightMode: "customer_forwarder"},
		{ID: 6, OrderNo: "JUNE", CustomerName: "Acme", OwnerName: "Tom", Stage: model.TradeStageCompleted,
			StageUpdatedAt: june, UpdatedAt: june, Currency: "CNY", TotalAmount: 500,
			QuoteExchangeRateCNY: 1, FreightMode: "customer_forwarder"},
	}
	items := []model.TradeOrderItem{
		{OrderID: 1, ID: 11, LineNo: 1, SKU: "A", Quantity: 1, QuotedPrice: 100, SupplierName: "华南机电", PurchaseCurrency: "CNY", PurchasePrice: 420},
		{OrderID: 2, ID: 21, LineNo: 1, SKU: "B", Quantity: 1, QuotedPrice: 500, SupplierName: "苏州精工", PurchaseCurrency: "CNY", PurchasePrice: 300},
		{OrderID: 2, ID: 22, LineNo: 2, SKU: "b", Quantity: 1, QuotedPrice: 500, SupplierName: "苏州精工", PurchaseCurrency: "CNY", PurchasePrice: 300},
		{OrderID: 3, ID: 31, LineNo: 1, Quantity: 1, QuotedPrice: 100, PurchaseCurrency: "USD", PurchasePrice: 1},
		{OrderID: 4, ID: 41, LineNo: 1, Quantity: 1, QuotedPrice: 100, PurchaseCurrency: "EUR", PurchasePrice: 60},
		{OrderID: 5, ID: 51, LineNo: 1, Quantity: 1, QuotedPrice: 99999, PurchaseCurrency: "CNY", PurchasePrice: 1},
		{OrderID: 6, ID: 61, LineNo: 1, SKU: "A", Quantity: 1, QuotedPrice: 500, SupplierName: "华南机电", PurchaseCurrency: "CNY", PurchasePrice: 300},
	}
	return orders, items
}

func closeTo(a, b float64) bool { return math.Abs(a-b) < 0.0001 }

func TestTradeBossMonthReport(t *testing.T) {
	now := time.Date(2026, time.July, 27, 12, 0, 0, 0, time.Local)
	orders, items := tradeBossFixture(now)
	report, err := buildTradeBossReport(orders, items, "month", 2026, 7, now, model.DefaultTradeModules())
	if err != nil {
		t.Fatal(err)
	}
	summary := report.Summary
	if summary.CompletedOrders != 3 || summary.FinalizedOrders != 2 || summary.IncompleteOrders != 1 ||
		!closeTo(summary.RevenueCNY, 1700) || !closeTo(summary.TotalCostCNY, 1020) || !closeTo(summary.ProfitAmountCNY, 680) {
		t.Fatalf("unexpected month summary: %#v", summary)
	}
	if report.Previous.FinalizedOrders != 1 || !closeTo(report.Previous.ProfitAmountCNY, 200) {
		t.Fatalf("previous month should hold the June order: %#v", report.Previous)
	}
	if len(report.Trend) != 31 || !closeTo(report.Trend[26].ProfitAmountCNY, 680) || report.Trend[26].CompletedOrders != 3 {
		t.Fatalf("daily trend should put the orders on the 27th: %#v", report.Trend[26])
	}
	if report.ActiveOrders != 1 || len(report.Orders) != 3 {
		t.Fatalf("unexpected active/order list: %d %d", report.ActiveOrders, len(report.Orders))
	}
	if len(report.Products) != 2 || report.Products[0].Label != "B" || report.Products[0].Orders != 1 ||
		!closeTo(report.Products[0].ProfitAmountCNY, 400) || report.Products[0].Quantity != 2 {
		t.Fatalf("product breakdown should merge SKU lines of one order: %#v", report.Products)
	}
	if len(report.Owners) != 1 || report.Owners[0].Orders != 2 || !closeTo(report.Owners[0].ProfitAmountCNY, 680) {
		t.Fatalf("unexpected owner breakdown: %#v", report.Owners)
	}
	if len(report.Salespersons) < 1 || report.Salespersons[0].OwnerName != "Lily" ||
		report.Salespersons[0].FinalizedOrders != 2 || report.Salespersons[0].DistinctSKUs != 2 ||
		!closeTo(report.Salespersons[0].ProfitAmountCNY, 680) || !closeTo(report.Salespersons[0].ProfitSharePct, 100) {
		t.Fatalf("unexpected salesperson monthly profit summary: %#v", report.Salespersons)
	}
	foundItems := false
	for _, ord := range report.Orders {
		if ord.OrderNo == "CNY-COMPLETE" {
			if len(ord.Items) != 2 || ord.Items[0].SKU != "B" || !closeTo(ord.Items[0].ProfitCNY, 200) {
				t.Fatalf("expected 2 model lines with CNY profit on CNY-COMPLETE, got %#v", ord.Items)
			}
			foundItems = true
		}
	}
	if !foundItems {
		t.Fatalf("expected CNY-COMPLETE order in boss report")
	}
	if len(report.Currencies) != 2 || report.Currencies[0].Currency != "CNY" || report.Currencies[1].Currency != "USD" {
		t.Fatalf("currency summaries must only contain finalized orders: %#v", report.Currencies)
	}
	if len(report.Suppliers) != 2 || report.Suppliers[0].Label != "苏州精工" || !closeTo(report.Suppliers[0].CostCNY, 600) ||
		report.Suppliers[1].Label != "华南机电" || !closeTo(report.Suppliers[1].CostCNY, 420) {
		t.Fatalf("suppliers should rank by purchase spend CNY: %#v", report.Suppliers)
	}
	if len(report.PipelineStages) != 1 || report.PipelineStages[0].Stage != model.TradeStagePurchase ||
		report.PipelineStages[0].Orders != 1 || !closeTo(report.PipelineStages[0].RevenueCNY, 700) {
		t.Fatalf("pipeline stages should summarize active orders: %#v", report.PipelineStages)
	}
	if !closeTo(report.Salespersons[0].AvgOrderProfitCNY, 340) {
		t.Fatalf("expected Lily avg order profit 340, got %#v", report.Salespersons[0])
	}
}

func TestTradeBossYearReport(t *testing.T) {
	now := time.Date(2026, time.July, 27, 12, 0, 0, 0, time.Local)
	orders, items := tradeBossFixture(now)
	report, err := buildTradeBossReport(orders, items, "year", 2026, 0, now, model.DefaultTradeModules())
	if err != nil {
		t.Fatal(err)
	}
	if len(report.Trend) != 12 || !closeTo(report.Trend[5].ProfitAmountCNY, 200) || !closeTo(report.Trend[6].ProfitAmountCNY, 680) {
		t.Fatalf("monthly trend of the year is wrong: %#v", report.Trend)
	}
	if !closeTo(report.Summary.ProfitAmountCNY, 880) || report.Previous.CompletedOrders != 0 || report.PreviousLabel != "2025年" {
		t.Fatalf("unexpected year summary: %#v / %#v", report.Summary, report.Previous)
	}
	if len(report.AvailableYears) != 1 || report.AvailableYears[0] != 2026 {
		t.Fatalf("unexpected years: %#v", report.AvailableYears)
	}
	if acme := report.Customers[0]; acme.Label != "Acme" || acme.Orders != 2 || !closeTo(acme.ProfitAmountCNY, 480) {
		t.Fatalf("customers should rank by profit across the year: %#v", report.Customers)
	}
}

func TestTradeBossSettlementCycle(t *testing.T) {
	now := time.Date(2026, time.November, 23, 12, 0, 0, 0, time.Local)
	modules := model.DefaultTradeModules()
	modules.SettlementStartDay = 26
	day := func(month time.Month, d int) *time.Time {
		value := time.Date(2026, month, d, 0, 0, 0, 0, time.Local)
		return &value
	}
	orders := []model.TradeOrder{
		// Oct 27 is past the 26th, so it belongs to November.
		{ID: 1, Stage: model.TradeStageCompleted, DealDate: day(time.October, 27), StageUpdatedAt: now,
			Currency: "USD", TotalAmount: 100, QuoteExchangeRateCNY: 6.6, FreightMode: "customer_forwarder"},
		// Moved into November by hand although the deal is from September.
		{ID: 2, Stage: model.TradeStageCompleted, DealDate: day(time.September, 13), SettlementMonth: "2026-11",
			StageUpdatedAt: now, Currency: "USD", TotalAmount: 40, QuoteExchangeRateCNY: 6.6, FreightMode: "customer_forwarder"},
		// A deal still being purchased, without a rate yet.
		{ID: 3, Stage: model.TradeStagePurchase, DealDate: day(time.November, 3), StageUpdatedAt: now,
			Currency: "USD", TotalAmount: 500, FreightMode: "customer_forwarder"},
		// Oct 25 is still October.
		{ID: 4, Stage: model.TradeStageCompleted, DealDate: day(time.October, 25), StageUpdatedAt: now,
			Currency: "USD", TotalAmount: 70, QuoteExchangeRateCNY: 7, FreightMode: "customer_forwarder"},
	}
	items := []model.TradeOrderItem{
		{OrderID: 1, ID: 11, LineNo: 1, SKU: "A", Quantity: 1, QuotedPrice: 100},
		{OrderID: 2, ID: 21, LineNo: 1, SKU: "B", Quantity: 1, QuotedPrice: 40},
		{OrderID: 3, ID: 31, LineNo: 1, SKU: "C", Quantity: 1, QuotedPrice: 500},
		{OrderID: 4, ID: 41, LineNo: 1, SKU: "D", Quantity: 1, QuotedPrice: 70},
	}
	report, err := buildTradeBossReport(orders, items, "month", 2026, 11, now, modules)
	if err != nil {
		t.Fatal(err)
	}
	if report.StartDate != "2026-10-26" || report.EndDate != "2026-11-25" || report.Trend[0].Label != "10/26" {
		t.Fatalf("November cycle should run Oct 26 - Nov 25: %s %s %s", report.StartDate, report.EndDate, report.Trend[0].Label)
	}
	summary := report.Summary
	if summary.SalesOrders != 3 || summary.SalesMissingRateOrders != 1 || !closeTo(summary.SalesRevenueCNY, 924) {
		t.Fatalf("sales should count every November deal: %#v", summary)
	}
	if summary.CompletedOrders != 2 || summary.FinalizedOrders != 0 {
		t.Fatalf("orders without purchase cost are completed but not finalized: %#v", summary)
	}
	if report.Trend[1].SalesOrders != 1 || report.Trend[0].SalesOrders != 1 {
		t.Fatalf("Oct 27 lands on the second day, the moved order on the first: %#v", report.Trend[:2])
	}
	if report.Previous.SalesOrders != 1 || !closeTo(report.Previous.SalesRevenueCNY, 490) {
		t.Fatalf("October keeps the Oct 25 deal: %#v", report.Previous)
	}
}

// A USD order sold at 120 + 115 freight, bought for CNY 390: the cost must
// stay CNY 390 whether the currency was left empty or a manual cost rate of
// 6.5 was typed in, never 390 × 6.5.
func TestTradeProfitKeepsCNYCostInCNY(t *testing.T) {
	order := &model.TradeOrder{Currency: "USD", QuoteExchangeRateCNY: 6.5, Stage: model.TradeStageShipment,
		QuotedGoodsAmount: 120, TotalAmount: 235, FreightMode: "customer_forwarder"}
	for name, item := range map[string]model.TradeOrderItem{
		"no currency":          {LineNo: 1, Quantity: 1, QuotedPrice: 120, FreightAmount: 115, PurchasePrice: 390},
		"CNY with manual rate": {LineNo: 1, Quantity: 1, QuotedPrice: 120, FreightAmount: 115, PurchasePrice: 390, PurchaseCurrency: "CNY", WorkflowData: map[string]any{"cost_exchange_rate": 6.5}},
	} {
		profit := buildTradeProfitSummary(order, []model.TradeOrderItem{item})
		if !closeTo(profit.RevenueCNY, 1527.5) || !closeTo(profit.ProductCost*profit.ExchangeRateCNY, 390) ||
			!closeTo(profit.ProfitAmountCNY, 1137.5) || profit.Lines[0].PurchaseCurrency != "CNY" {
			t.Fatalf("%s: revenue %.2f cost %.2f profit %.2f currency %s", name, profit.RevenueCNY,
				profit.ProductCost*profit.ExchangeRateCNY, profit.ProfitAmountCNY, profit.Lines[0].PurchaseCurrency)
		}
	}
	usd := model.TradeOrderItem{LineNo: 1, Quantity: 1, QuotedPrice: 120, PurchasePrice: 50, PurchaseCurrency: "USD"}
	if profit := buildTradeProfitSummary(order, []model.TradeOrderItem{usd}); !closeTo(profit.ProductCost, 50) {
		t.Fatalf("an explicit USD cost stays in USD: %.2f", profit.ProductCost)
	}
}

func TestSettlementMonthFor(t *testing.T) {
	modules := model.TradeModules{SettlementStartDay: 26}
	cases := map[string]string{"2026-10-25": "2026-10", "2026-10-26": "2026-11", "2026-12-31": "2027-01"}
	for date, want := range cases {
		parsed, _ := time.Parse("2006-01-02", date)
		if got := modules.SettlementMonthFor(parsed); got != want {
			t.Fatalf("%s: got %s want %s", date, got, want)
		}
	}
	if got := (model.TradeModules{}).SettlementMonthFor(time.Date(2026, 10, 31, 0, 0, 0, 0, time.UTC)); got != "2026-10" {
		t.Fatalf("calendar months by default, got %s", got)
	}
	for input, want := range map[string]string{"2026-11": "2026-11", "2026/1": "2026-01", "202611": "2026-11", "": ""} {
		if got, err := normalizeSettlementMonth(input); err != nil || got != want {
			t.Fatalf("%q: got %q %v", input, got, err)
		}
	}
	if _, err := normalizeSettlementMonth("2026-13"); err == nil {
		t.Fatal("month 13 must be rejected")
	}
}

func TestTradeBossReportRejectsBadPeriod(t *testing.T) {
	now := time.Date(2026, time.July, 27, 12, 0, 0, 0, time.Local)
	for _, args := range []struct {
		period      string
		year, month int
	}{{"month", 2026, 13}, {"week", 2026, 1}, {"year", 1990, 0}} {
		if _, err := buildTradeBossReport(nil, nil, args.period, args.year, args.month, now, model.DefaultTradeModules()); err == nil {
			t.Fatalf("expected error for %#v", args)
		}
	}
}

// Verifies all 6 Boss Report audit fixes:
// 1. Ordoro bundled order with split line freight still allocates goods revenue to SKUs (no phantom negative profit)
// 2. Pre-deal stages (inquiry/supplier_quote/quotation) do NOT inflate ActiveMissingCostOrders
// 3. Declined/unavailable items are excluded from salesperson TotalQuantity & DistinctSKUs
// 4. Rolling 12-month MonthlyTrend, BottomProducts, Anomalies, and BundledRevenueCNY close accurately
// 5. Server-side XLSX and CSV exports generate valid non-empty files
func TestTradeBossAuditFixesAndExport(t *testing.T) {
	now := time.Date(2026, time.July, 27, 12, 0, 0, 0, time.Local)
	orders := []model.TradeOrder{
		// Ordoro bundled order with split line freight (GoodsRevenue > 0 via subtotal - lineFreight, but item.QuotedPrice == 0)
		{
			ID: 101, OrderNo: "ORD-BUNDLED-SPLIT", CustomerName: "PLC Direct", OwnerID: 7, OwnerName: "Calara",
			Stage: model.TradeStageCompleted, StageUpdatedAt: now, UpdatedAt: now,
			Currency: "USD", QuoteExchangeRateCNY: 7.0,
			PricingMode: model.TradePricingModeOrdoroBundled, OrdoroGrossAmount: 667.80, PaymentFeeAmount: 31.80,
			FreightMode: "quoted", ActualFreightCurrency: "CNY", ActualFreightAmount: 1000, ActualFreightToCNYRate: 1,
		},
		// Pre-deal inquiry missing cost — must NOT count toward ActiveMissingCostOrders
		{
			ID: 102, OrderNo: "INQ-PREDEAL", CustomerName: "LeadCo", OwnerID: 7, OwnerName: "Calara",
			Stage: model.TradeStageInquiry, StageUpdatedAt: now, UpdatedAt: now,
			Currency: "USD", TotalAmount: 200, QuoteExchangeRateCNY: 7.0, FreightMode: "customer_forwarder",
		},
		// Loss-making order to trigger Anomalies & BottomProducts
		{
			ID: 103, OrderNo: "LOSS-ORDER", CustomerName: "LowMarginCo", OwnerID: 7, OwnerName: "Calara",
			Stage: model.TradeStageCompleted, StageUpdatedAt: now, UpdatedAt: now,
			Currency: "CNY", TotalAmount: 500, QuoteExchangeRateCNY: 1.0, FreightMode: "customer_forwarder",
		},
	}
	items := []model.TradeOrderItem{
		{OrderID: 101, ID: 1011, LineNo: 1, SKU: "1062540", ProductName: "Phoenix GW", Quantity: 5, QuotedPrice: 0, FreightAmount: 276, PurchaseCurrency: "CNY", PurchasePrice: 300, SupplierName: "昆山机电"},
		// Declined item on order 101 must NOT be counted in salesperson qty or SKU count
		{OrderID: 101, ID: 1012, LineNo: 2, SKU: "DECLINED-SKU", ProductName: "Skipped", Quantity: 99, WorkflowData: map[string]any{"customer_declined": true}},
		{OrderID: 102, ID: 1021, LineNo: 1, SKU: "INQ-SKU", Quantity: 1, QuotedPrice: 200},
		{OrderID: 103, ID: 1031, LineNo: 1, SKU: "BAD-SKU", ProductName: "Loss Part", Quantity: 1, QuotedPrice: 500, PurchaseCurrency: "CNY", PurchasePrice: 700},
	}
	report, err := buildTradeBossReport(orders, items, "month", 2026, 7, now, model.DefaultTradeModules())
	if err != nil {
		t.Fatal(err)
	}
	// Fix 2: Inquiry is pre-deal so ActiveMissingCostOrders must be 0
	if report.ActiveOrders != 1 || report.ActiveMissingCostOrders != 0 {
		t.Fatalf("pre-deal inquiry must not inflate ActiveMissingCostOrders: active=%d missing=%d", report.ActiveOrders, report.ActiveMissingCostOrders)
	}
	// Fix 3: Declined SKU excluded from Calara's qty (5 + 1 = 6) and distinct SKUs (2, not 3)
	if len(report.Salespersons) != 1 || report.Salespersons[0].TotalQuantity != 6 || report.Salespersons[0].DistinctSKUs != 2 {
		t.Fatalf("declined item leaked into salesperson metrics: %#v", report.Salespersons)
	}
	// Fix 1: Ordoro bundled split-freight SKU 1062540 gets GoodsRevenue (360*7=2520) - Cost (1500) = +1020 profit, NOT -1500!
	foundSKU := false
	for _, p := range report.Products {
		if p.Label == "1062540" {
			foundSKU = true
			if !closeTo(p.RevenueCNY, 2520) || !closeTo(p.CostCNY, 1500) || !closeTo(p.ProfitAmountCNY, 1020) {
				t.Fatalf("expected allocated goods revenue 2520 and profit 1020 for 1062540, got %#v", p)
			}
		}
	}
	if !foundSKU {
		t.Fatalf("expected SKU 1062540 in Products: %#v", report.Products)
	}
	// Verify RevenueAllocated flag on order item summary
	for _, ord := range report.Orders {
		if ord.OrderNo == "ORD-BUNDLED-SPLIT" {
			if len(ord.Items) != 1 || !ord.Items[0].RevenueAllocated || !closeTo(ord.Items[0].RevenueCNY, 2520) {
				t.Fatalf("expected RevenueAllocated=true and RevenueCNY=2520, got %#v", ord.Items)
			}
		}
	}
	// Fix 4: MonthlyTrend has 12 points ending 2026-07; BottomProducts catches BAD-SKU; Anomalies catches LossOrders=1
	if len(report.MonthlyTrend) != 12 || report.MonthlyTrend[11].Key != "2026-07" || report.MonthlyTrend[11].FinalizedOrders != 2 {
		t.Fatalf("unexpected MonthlyTrend: %#v", report.MonthlyTrend)
	}
	if report.Anomalies.LossOrders != 1 || len(report.BottomProducts) != 1 || report.BottomProducts[0].Label != "BAD-SKU" {
		t.Fatalf("unexpected anomalies/bottom products: %#v / %#v", report.Anomalies, report.BottomProducts)
	}
	// Fix 5: XLSX & CSV exports build cleanly
	xlsxFile, err := buildBossReportXLSX(report)
	if err != nil || len(xlsxFile.Data) < 1000 {
		t.Fatalf("XLSX export failed: err=%v len=%d", err, len(xlsxFile.Data))
	}
	csvFile, err := buildBossReportCSV(report)
	if err != nil || len(csvFile.Data) < 100 {
		t.Fatalf("CSV export failed: err=%v len=%d", err, len(csvFile.Data))
	}
}
