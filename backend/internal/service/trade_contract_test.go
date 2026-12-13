package service

import (
	"encoding/base64"
	"os"
	"strings"
	"testing"
	"time"
	"yaerp/internal/model"
)

func TestPaidContractReconciliation(t *testing.T) {
	d := parseContractSheet("PI DATE 合同日\t\tPI NO. 合同号\n2026/12/9\t\t1-1-10001\nCompany:\tSeller\tCompany:\tEXAMPLE\nNo.\tProducts\tPart # 零件号\tOrder Quantity\tUNIT PRICE (USD)\tTotal\n1\tFesto - Never Used Surplus\tCPV10-GE-MP-8\t3\t$124.00\t$372.00\n2\n\t\tSubtotal:\t$372\nShipping cost\t208\nTotal:\t580\nPaypal fee 5%:\t29\nTotal:\t609\n收货地址 Ship To:\tExample City")
	if d == nil || d.Title != "PI 1-1-10001" || d.CustomerName != "EXAMPLE" || len(d.Items) != 1 || d.PaymentFeeAmount != 29 || d.ShippingAddress != "Example City" || validatePaidContract(d) != nil {
		t.Fatalf("contract: %+v", d)
	}
	d.TotalAmount = 580
	if validatePaidContract(d) == nil {
		t.Fatal("intermediate total accepted")
	}
	for _, mode := range []string{"itemized", "ordoro_bundled"} {
		o := &model.TradeOrder{Currency: "USD", PricingMode: mode, OrdoroGrossAmount: 609, PaymentFeeAmount: 29, QuoteExchangeRateCNY: 7, ActualFreightAmount: 500, ActualFreightCurrency: "CNY"}
		s := buildTradeProfitSummary(o, []model.TradeOrderItem{{Quantity: 3, QuotedPrice: 124, FreightAmount: 208, PurchaseCurrency: "CNY", PurchasePrice: 600}})
		if s.Revenue != 609 || s.FeeRevenue != 29 || s.ProfitAmountCNY != 1963 || s.CashDue != 609 {
			t.Fatalf("bad fee: %+v", s)
		}
	}
}
func TestOrdoroInvoiceBreakdown(t *testing.T) {
	o := ordoroOrder{InternalNotes: "Subtotal $372 Shipping $208 Total $580 PayPal $29 Total $609", Lines: []ordoroLine{{SKU: "R32ENCPU - **Sealed**", ItemPrice: 124, Quantity: 3}}}
	r := buildOrdoroRow(o, nil)
	if r.GrossAmount != 609 || r.FreightAmount != 208 || r.GoodsAmount != 372 || r.Lines[0].SKU != "R32ENCPU" || importedPartNumber("SEALED-A1") != "SEALED-A1" {
		t.Fatalf("%+v", r)
	}
}
func TestOrdoroLetterRendering(t *testing.T) {
	d := &ordoroLabelDoc{OrdoroOrderNumber: "1-1-10002", Barcode: "123456789012345.6", OrderDate: "2026-12-10", ShipToName: "PO 100001", ShipToCompany: "Example Industries", ShipToPhone: "+12025550123", ShippingAddress: "100 Example Street\nSuite 101\nExample City, IL 60000\nUS", ShippingMethod: "Free Shipping (typically UPS, FedEx, or DHL)", Lines: []ordoroLabelLine{{SKU: "10000000000002", ProductName: "Example Product Model 1024 - Never Used Surplus", Quantity: 1}}, Profile: &ordoroPackingList{Name: "EXAMPLE", CustomText: "200 Example Lane, Example City, IL 60000", Phone: "(202) 555-0199", Email: "support@example.com", Website: "www.example.com", Footer: "Thank you for choosing Example !  For customer service please call (202) 555-0199 or email support@example.com."}}
	h := buildOrdoroConfiguredPackingListHTML([]*ordoroLabelDoc{d, d})
	for _, v := range []string{"letter landscape", "TRAY #2", "Dec 10, 2026", "Subtotal", "$0.00", "Requested Shipping", "column-count:2"} {
		if !strings.Contains(h, v) {
			t.Fatal(v)
		}
	}
	if dir := os.Getenv("YAERP_TEST_PRINT_DIR"); dir != "" {
		if logo, err := os.ReadFile(dir + "/logo.png"); err == nil {
			d.LogoDataURL = "data:image/png;base64," + base64.StdEncoding.EncodeToString(logo)
		}
		for i, docs := range [][]*ordoroLabelDoc{{d}, {d, d, d}} {
			data, err := renderSmartOrdoroLabelsPDF(docs, "ordoro_packing_list")
			if err != nil {
				t.Fatal(err)
			}
			if err = os.WriteFile(dir+[]string{"/one.pdf", "/batch.pdf"}[i], data, 0600); err != nil {
				t.Fatal(err)
			}
		}
	}
}

func TestDirectPaidBranches(t *testing.T) {
	now := time.Now()
	order := &model.TradeOrder{Source: "ai_import", DealDate: &now, Items: []model.TradeOrderItem{{WorkflowData: map[string]any{"ai_import": true}}}}
	if tradeDirectImport(order) {
		t.Fatal("legacy import treated as confirmed paid")
	}
	order.Items[0].WorkflowData["paid_contract"] = true
	if !tradeDirectImport(order) {
		t.Fatal("paid PI requires duplicate quotation")
	}
	order.Source = "ordoro"
	order.PricingMode = model.TradePricingModeOrdoroBundled
	order.DealDate = nil
	if tradeDirectImport(order) {
		t.Fatal("unconfirmed Ordoro sale")
	}
	order.DealDate = &now
	if !tradeDirectImport(order) {
		t.Fatal("confirmed Ordoro sale")
	}
	order.CustomerQuotes = []model.TradeCustomerQuoteRound{{}}
	if tradeDirectImport(order) {
		t.Fatal("existing payment proof checks must still apply")
	}
}

func TestInspectionWithoutReceiptModuleUsesActiveQuantity(t *testing.T) {
	modules := model.AllTradeModules()
	modules.Receiving = false
	item := model.TradeOrderItem{SKU: "A", Quantity: 5, CancelledQuantity: 2}
	if err := applyTradeStageItemUpdate(model.TradeStageInspection, &item, &model.UpdateTradeStageItemRequest{WorkflowData: map[string]any{"inspection_result": "合格"}}); err != nil {
		t.Fatal(err)
	}
	if item.AcceptedQuantity != 3 {
		t.Fatal("cancelled units counted as inspected")
	}
	order := &model.TradeOrder{Stage: model.TradeStageInspection, Items: []model.TradeOrderItem{item}}
	blockers := tradeOrderAdvanceBlockersWith(order, modules)
	if len(blockers) != 1 || !strings.Contains(blockers[0], "照片") {
		t.Fatalf("expected only photo missing: %v", blockers)
	}
}
