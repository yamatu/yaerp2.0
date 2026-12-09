package service

import (
	"testing"

	"yaerp/internal/model"
)

func TestAISheetOrderDedupDistinguishesCustomersDatesAndModels(t *testing.T) {
	orders := []erpCompletedOrderDraft{
		{
			CustomerName: "Acme Corp", DealDate: "2026-12-01", Currency: "USD", ExchangeRateCNY: 7.2,
			Items: []erpCompletedOrderItemDraft{{SKU: "SKU-100", ProductName: "耳机", Quantity: 10, SalesUnitPrice: 20, PurchaseCurrency: "CNY", PurchaseUnitPrice: 80}},
		},
		// Same customer, DIFFERENT date -> MUST NOT be deduplicated!
		{
			CustomerName: "Acme Corp", DealDate: "2026-12-05", Currency: "USD", ExchangeRateCNY: 7.2,
			Items: []erpCompletedOrderItemDraft{{SKU: "SKU-100", ProductName: "耳机", Quantity: 10, SalesUnitPrice: 20, PurchaseCurrency: "CNY", PurchaseUnitPrice: 80}},
		},
		// DIFFERENT customer, SAME date -> MUST NOT be deduplicated!
		{
			CustomerName: "Beta LLC", DealDate: "2026-12-01", Currency: "USD", ExchangeRateCNY: 7.2,
			Items: []erpCompletedOrderItemDraft{{SKU: "SKU-100", ProductName: "耳机", Quantity: 10, SalesUnitPrice: 20, PurchaseCurrency: "CNY", PurchaseUnitPrice: 80}},
		},
		// Same customer, SAME date, DIFFERENT model -> MUST NOT be deduplicated!
		{
			CustomerName: "Acme Corp", DealDate: "2026-12-01", Currency: "USD", ExchangeRateCNY: 7.2,
			Items: []erpCompletedOrderItemDraft{{SKU: "SKU-200", ProductName: "音箱", Quantity: 5, SalesUnitPrice: 40, PurchaseCurrency: "CNY", PurchaseUnitPrice: 150}},
		},
		// Exact repeat of order #1 inside the same sheet -> MUST be marked duplicate!
		{
			CustomerName: "Acme Corp", DealDate: "2026-12-01", Currency: "USD", ExchangeRateCNY: 7.2,
			Items: []erpCompletedOrderItemDraft{{SKU: "SKU-100", ProductName: "耳机", Quantity: 10, SalesUnitPrice: 20, PurchaseCurrency: "CNY", PurchaseUnitPrice: 80}},
		},
	}

	for i := range orders {
		computeCompletedOrderProfitMetrics(&orders[i], 7.2)
	}
	markCompletedOrderDuplicates(orders, nil)

	for i := 0; i < 4; i++ {
		if orders[i].Duplicate {
			t.Fatalf("order %d (%s / %s) should NOT be marked duplicate: %s", i, orders[i].CustomerName, orders[i].DealDate, orders[i].DuplicateReason)
		}
	}
	if !orders[4].Duplicate {
		t.Fatalf("order 4 (exact repeat of order 0) MUST be marked duplicate")
	}

	// Now simulate order #0 already imported into ERP (by ImportKey) and order #2 matched by tracking number
	// and order #1 already entered manually (same date + customer + item signature + goods amount).
	orders[2].TrackingNumbers = []string{"1Z999AA10123456784"}
	existing := &existingERPOrderIndex{
		byImportKey: map[string]model.TradeImportedOrder{
			orders[0].ImportKey: {ID: 101, OrderNo: "ORD-202612-001"},
		},
		byTracking: map[string]model.TradeImportedOrder{
			"1Z999AA10123456784": {ID: 102, OrderNo: "ORD-202612-002"},
		},
		byCustDate: map[string][]existingOrderFingerprint{
			"2026-12-05:acmecorp": {
				{OrderID: 103, OrderNo: "ORD-202612-003", GoodsAmount: 200, ItemSig: "sku100:10.00"},
			},
		},
	}
	markCompletedOrderDuplicates(orders, existing)

	if !orders[0].Duplicate || orders[0].DuplicateOrder != "ORD-202612-001" {
		t.Fatalf("expected order 0 matched by ImportKey, got %+v", orders[0])
	}
	if !orders[1].Duplicate || orders[1].DuplicateOrder != "ORD-202612-003" {
		t.Fatalf("expected order 1 matched by existing manual customer+date+items, got %+v", orders[1])
	}
	if !orders[2].Duplicate || orders[2].DuplicateOrder != "ORD-202612-002" {
		t.Fatalf("expected order 2 matched by tracking number, got %+v", orders[2])
	}
	// Order #3 (same customer + same date as #0, DIFFERENT model SKU-200) MUST still be allowed!
	if orders[3].Duplicate {
		t.Fatalf("order 3 (different model SKU-200) should NOT be blocked by SKU-100 order: %+v", orders[3])
	}
}

func TestSummarizeAISheetProfitComputesAccurateCNYProfitAndMargin(t *testing.T) {
	orders := []erpCompletedOrderDraft{
		{
			CustomerName: "Acme", OwnerName: "Alice", DealDate: "2026-12-02",
			Currency: "USD", ExchangeRateCNY: 7.0, ActualFreightCNY: 100,
			Items: []erpCompletedOrderItemDraft{
				{SKU: "M-01", ProductName: "Model 01", Quantity: 10, SalesUnitPrice: 20, PurchaseCurrency: "CNY", PurchaseUnitPrice: 80},
			},
		},
		{
			CustomerName: "Beta", OwnerName: "Bob", DealDate: "2026-12-03",
			Currency: "CNY", ExchangeRateCNY: 1.0,
			Items: []erpCompletedOrderItemDraft{
				{SKU: "M-02", ProductName: "Model 02", Quantity: 5, SalesUnitPrice: 200, PurchaseCurrency: "CNY", PurchaseUnitPrice: 120},
			},
		},
	}
	for i := range orders {
		computeCompletedOrderProfitMetrics(&orders[i], 7.0)
	}
	markCompletedOrderDuplicates(orders, nil)
	res := summarizeAISheetProfit(99, "12月成交表", "USD", 7.0, orders, nil)

	// Order 1: rev = 10*20*7 = 1400 CNY, cost = 10*80 + 100 = 900 CNY, profit = 500 CNY
	// Order 2: rev = 5*200 = 1000 CNY, cost = 5*120 = 600 CNY, profit = 400 CNY
	// Total: rev = 2400, cost = 1500, profit = 900, margin = 37.5%
	if !closeTo(res.TotalRevenueCNY, 2400) || !closeTo(res.TotalCostCNY, 1500) || !closeTo(res.TotalProfitCNY, 900) || !closeTo(res.OverallMarginPct, 37.5) {
		t.Fatalf("unexpected profit summary: %+v", res)
	}
	if len(res.BySalesperson) != 2 || res.BySalesperson[0]["label"] != "Alice" {
		t.Fatalf("expected Alice ranked #1 salesperson, got %+v", res.BySalesperson)
	}
	if len(res.ByModel) != 2 {
		t.Fatalf("expected 2 models in breakdown, got %+v", res.ByModel)
	}
}
