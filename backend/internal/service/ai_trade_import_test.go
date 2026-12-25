package service

import (
	"strings"
	"testing"

	"yaerp/internal/model"
)

func TestHeuristicAITradeOrderDraftDefaultsToPurchaseNotReceiving(t *testing.T) {
	draft := heuristicAITradeOrderDraft("6ES7214-1AG40 $120 卖2个")
	if draft.TargetStage != model.TradeStagePurchase {
		t.Fatalf("AI trade import default stage = %q, want %q (never skip directly to receiving)", draft.TargetStage, model.TradeStagePurchase)
	}
	(&AIService{}).normalizeAITradeOrderDraft(1, draft)
	if draft.TargetStage != model.TradeStagePurchase {
		t.Fatalf("normalized AI trade import stage = %q, want %q", draft.TargetStage, model.TradeStagePurchase)
	}
}

func TestHeuristicAITradeOrderDraftParsesMessySample(t *testing.T) {
	draft := heuristicAITradeOrderDraft(strings.TrimSpace(`A860-0309-T302 $104 卖3个
104*3=$312
Shipping cost:$78
Total:$390
Pay MXN:6942.00
墨西哥Cristain
供应商汤米 A860-0309-T302 原装3500 单价`))
	if len(draft.Items) != 1 {
		t.Fatalf("items = %d, want 1", len(draft.Items))
	}
	item := draft.Items[0]
	if item.SKU != "A860-0309-T302" || item.Quantity != 3 || item.SalesUnitPrice != 104 {
		t.Fatalf("item = %#v", item)
	}
	if item.PurchaseUnitPrice != 3500 || item.SupplierName != "汤米" {
		t.Fatalf("purchase fields = %#v", item)
	}
	if draft.GoodsAmount != 312 || draft.ShippingCost != 78 || draft.TotalAmount != 390 {
		t.Fatalf("amounts = goods %.2f freight %.2f total %.2f", draft.GoodsAmount, draft.ShippingCost, draft.TotalAmount)
	}
	if draft.SettlementCurrency != "MXN" || draft.SettlementAmount != 6942 || draft.CustomerName != "Cristain" {
		t.Fatalf("customer/payment = %#v", draft)
	}
}

func TestNormalizeAITradeOrderDraftPreservesSemanticMissingFields(t *testing.T) {
	draft := &AITradeOrderImportDraft{
		CustomerID:    1,
		Currency:      "USD",
		MissingFields: []string{"报价币种"},
		Items: []AITradeOrderImportItem{{
			SKU: "A860-0309-T302", ProductName: "A860-0309-T302",
			Quantity: 3, Unit: "件", SalesUnitPrice: 104,
			SupplierName: "汤米", PurchaseUnitPrice: 3500,
		}},
	}

	(&AIService{}).normalizeAITradeOrderDraft(1, draft)

	missing := strings.Join(draft.MissingFields, "|")
	for _, expected := range []string{"报价币种", "第1项采购币种"} {
		if !strings.Contains(missing, expected) {
			t.Fatalf("missing fields = %q, want %q", missing, expected)
		}
	}
	if strings.Contains(missing, "产品名称") || strings.Contains(missing, "SKU") {
		t.Fatalf("a SKU without a separate product name is complete now: %q", missing)
	}
}

func TestNormalizeAITradeOrderDraftMergesSKUAndProductName(t *testing.T) {
	draft := &AITradeOrderImportDraft{
		CustomerID: 1,
		Currency:   "USD",
		Items: []AITradeOrderImportItem{
			{SKU: " SKU-1 ", Quantity: 1, SalesUnitPrice: 1, SupplierName: "A", PurchaseUnitPrice: 1, PurchaseCurrency: "CNY"},
			{ProductName: " 名称 ", Quantity: 1, SalesUnitPrice: 1, SupplierName: "A", PurchaseUnitPrice: 1, PurchaseCurrency: "CNY"},
			{Quantity: 1, SalesUnitPrice: 1, SupplierName: "A", PurchaseUnitPrice: 1, PurchaseCurrency: "CNY"},
		},
	}

	(&AIService{}).normalizeAITradeOrderDraft(1, draft)

	if item := draft.Items[0]; item.SKU != "SKU-1" || item.ProductName != "SKU-1" {
		t.Fatalf("SKU-only item = %#v", item)
	}
	if item := draft.Items[1]; item.SKU != "名称" || item.ProductName != "名称" {
		t.Fatalf("name-only item = %#v", item)
	}
	if item := draft.Items[2]; item.SKU == "" || item.ProductName != item.SKU {
		t.Fatalf("empty item should get a placeholder SKU: %#v", item)
	}
	missing := strings.Join(draft.MissingFields, "|")
	if !strings.Contains(missing, "第3项SKU") || strings.Contains(missing, "第1项SKU") || strings.Contains(missing, "第2项SKU") {
		t.Fatalf("missing fields = %q, want only item 3 SKU flagged", missing)
	}
}
