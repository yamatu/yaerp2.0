package service

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"yaerp/internal/model"
)

const ordoroFixture = `[
 {"order_number":"1-1-32597","order_placed_date":"2026-11-26T00:19:28.198543+00:00","status":"awaiting_fulfillment",
  "shipping_address":{"name":"Quintin Long PO#4500186436","company":"Feuer Powertrain - North America, Inc.","street1":"2130 Casino Center Drive Ext","street2":"","city":"Robinsonville","state":"MS","zip":"38664","country":"US","phone":"+1 662-367-3210"},
  "lines":[{"sku":"6SL3120-2TE21-8AA3","product_name":"6SL3120-2TE21-8AA3 Siemens Never Used Surplus","quantity":1,"total_price":0,"cart_order_id":"1-32597"}],
  "notes_from_customer":"","internal_notes":"$1,262.10","sales_channel":{"id":128630},"shipping_info":{"presets":[]}},
 {"order_number":"1-1-32332-1","order_placed_date":"2026-11-25T10:00:00+00:00","status":"shipped",
  "shipping_address":{"name":"","company":"Jett Industries","city":"Austin","state":"TX","zip":"78701","country":"US"},
  "lines":[{"sku":"LTMR08MFM","product_name":"LTMR08MFM","quantity":2,"total_price":0,"cart_order_id":"1-32332-1"}],
  "internal_notes":"$1,062.60","sales_channel":{"id":128630},
  "shipping_info":{"tracking_number":"1Z2R5G010412537702","carrier_name":"ups","ship_date":"2026-11-30T02:27:00.871000+00:00"}},
 {"order_number":"1-1-32332","order_placed_date":"2026-11-12T10:00:00+00:00","status":"awaiting_fulfillment",
  "shipping_address":{"company":"Jett Industries","country":"US"},
  "lines":[{"sku":"LTMR08MFM","product_name":"LTMR08MFM","quantity":3,"total_price":0,"cart_order_id":"1-32332"}],
  "internal_notes":"$1,062.60","sales_channel":{"id":128630},"shipping_info":{}},
 {"order_number":"1-1-32161-2","order_placed_date":"2026-10-30T10:00:00+00:00","status":"shipped",
  "shipping_address":{"company":"State Fair of Texas","country":"US"},
  "lines":[{"sku":"TWDLMDA20DRT-Sealed","quantity":1,"cart_order_id":"1-32161-2"},{"sku":"TWDNOZ485T","quantity":1,"cart_order_id":"1-32161-2"}],
  "internal_notes":"$660.45","sales_channel":{"id":128630},"shipping_info":{}},
 {"order_number":"1-1-32422","order_placed_date":"2026-10-18T10:00:00+00:00","status":"cancelled",
  "shipping_address":{"company":"Lund & Sørensen A/S","country":"DK"},
  "lines":[{"sku":"VW3A3616-Sealed","quantity":20,"cart_order_id":"1-32422"}],
  "internal_notes":"$4,399.60","sales_channel":{"id":128630},"shipping_info":{}},
 {"order_number":"1-1-30061","order_placed_date":"2026-09-21T13:19:19+00:00","status":"shipped",
  "shipping_address":{"company":"CHARLOTTE FC MOTION","country":"US"},
  "lines":[{"sku":"LMC600CAA10000-Sealed","quantity":2,"cart_order_id":"1-30061"}],
  "internal_notes":"","sales_channel":{"id":128630},"shipping_info":{}}
]`

func ordoroFixtureOrders(t *testing.T) []ordoroOrder {
	t.Helper()
	var orders []ordoroOrder
	if err := json.Unmarshal([]byte(ordoroFixture), &orders); err != nil {
		t.Fatal(err)
	}
	return orders
}

func TestBuildOrdoroRowReadsNoteAmountAndShipping(t *testing.T) {
	orders := ordoroFixtureOrders(t)
	channels := map[int64]string{128630: "PLC Direct LLC"}

	open := buildOrdoroRow(orders[0], channels)
	if open.GrossAmount != 1262.10 || open.GoodsAmount != 1202.00 || open.PaymentFeeAmount != 60.10 || !open.FeeIncluded || open.AmountSource != "notes" {
		t.Fatalf("amount = gross %v net %v fee %v feeInc %v from %q", open.GrossAmount, open.GoodsAmount, open.PaymentFeeAmount, open.FeeIncluded, open.AmountSource)
	}
	if open.ImportKey != "ordoro:1-1-32597" || open.CartOrderID != "1-32597" || open.SalesChannel != "PLC Direct LLC" {
		t.Fatalf("identity = %q %q %q", open.ImportKey, open.CartOrderID, open.SalesChannel)
	}
	if open.Country != "美国" || open.ShipToCompany != "Feuer Powertrain - North America, Inc." || open.Skip {
		t.Fatalf("ship-to = %+v", open)
	}
	if !strings.Contains(open.ShippingAddress, "Robinsonville, MS 38664") || !strings.HasPrefix(open.ShippingAddress, "Quintin Long") {
		t.Fatalf("address = %q", open.ShippingAddress)
	}
	if open.Action != model.TradeOrdoroActionRecord || len(open.Problems) != 0 {
		t.Fatalf("awaiting order should be a record without problems: %q %v", open.Action, open.Problems)
	}

	shipped := buildOrdoroRow(orders[1], channels)
	if shipped.Action != model.TradeOrdoroActionDeal {
		t.Fatalf("shipped action = %q", shipped.Action)
	}
	if shipped.TrackingNumber != "1Z2R5G010412537702" || shipped.Carrier != "UPS" || shipped.ShipDate == "" {
		t.Fatalf("tracking = %q %q %q", shipped.TrackingNumber, shipped.Carrier, shipped.ShipDate)
	}
	if len(shipped.Problems) != 0 {
		t.Fatalf("shipped problems = %v", shipped.Problems)
	}

	multi := buildOrdoroRow(orders[3], channels)
	if len(multi.Lines) != 2 || len(multi.Problems) != 1 || !strings.Contains(multi.Problems[0], "整单核算模板") {
		t.Fatalf("multi-line row = %+v", multi)
	}

	cancelled := buildOrdoroRow(orders[4], channels)
	if cancelled.Skip || cancelled.Action != model.TradeOrdoroActionRecord || cancelled.Country != "丹麦" {
		t.Fatalf("cancelled row = %+v", cancelled)
	}

	noAmount := buildOrdoroRow(orders[5], channels)
	if noAmount.GoodsAmount != 0 || noAmount.Skip || !strings.Contains(strings.Join(noAmount.Problems, ";"), "没有金额") {
		t.Fatalf("row without amount = %+v", noAmount)
	}
}

func TestApplyOrdoroExisting(t *testing.T) {
	orders := ordoroFixtureOrders(t)
	waiting := model.TradeImportedOrder{ID: 7, OrderNo: "T-7", Stage: model.TradeStageInquiry}
	cases := []struct {
		order    int
		existing model.TradeImportedOrder
		action   string
	}{
		{1, waiting, model.TradeOrdoroActionUpgrade},
		{4, waiting, model.TradeOrdoroActionCancel},
		{0, waiting, ""},
		{1, model.TradeImportedOrder{ID: 8, OrderNo: "T-8", Stage: model.TradeStageCompleted, Dealt: true, TrackingNumbers: []string{"1Z2R5G010412537702"}, ShippingStatus: tradeParcelShipped, ParcelCount: 1}, ""},
		{1, model.TradeImportedOrder{ID: 9, OrderNo: "T-9", Stage: model.TradeStagePurchase, TrackingNumbers: []string{"1Z2R5G010412537702"}, ShippingStatus: tradeParcelShipped, ParcelCount: 1}, ""},
		// Existing shipment/purchase order missing Ordoro's tracking number must offer sync_tracking.
		{1, model.TradeImportedOrder{ID: 10, OrderNo: "T-10", Stage: model.TradeStageShipment, Dealt: true, ShippingStatus: "待订舱", ParcelCount: 0}, model.TradeOrdoroActionSyncTracking},
		// Existing shipment order with matching tracking number but still 待订舱 / 0 parcels must offer sync_tracking.
		{1, model.TradeImportedOrder{ID: 11, OrderNo: "T-11", Stage: model.TradeStageShipment, Dealt: true, TrackingNumbers: []string{"1Z2R5G010412537702"}, ShippingStatus: "待订舱", ParcelCount: 0}, model.TradeOrdoroActionSyncTracking},
	}
	for _, item := range cases {
		row := buildOrdoroRow(orders[item.order], nil)
		applyOrdoroExisting(&row, item.existing)
		if row.Action != item.action || row.ExistingOrderNo != item.existing.OrderNo {
			t.Fatalf("%s on %s/%s: action %q, want %q", row.OrderNumber, item.existing.OrderNo, item.existing.Stage, row.Action, item.action)
		}
		if item.action == "" && row.SkipReason == "" {
			t.Fatalf("%s: no reason for leaving it alone", row.OrderNumber)
		}
	}
}

func TestOrdoroSecretRoundTrip(t *testing.T) {
	service := &TradeService{}
	service.SetOrdoroSecretKey("jwt-secret")
	sealed, err := service.sealOrdoroSecret("fake/ordoro-secret")
	if err != nil || strings.Contains(sealed, "ordoro-secret") {
		t.Fatalf("sealed = %q, err %v", sealed, err)
	}
	if plain, err := service.openOrdoroSecret(sealed); err != nil || plain != "fake/ordoro-secret" {
		t.Fatalf("opened = %q, err %v", plain, err)
	}
	other := &TradeService{}
	other.SetOrdoroSecretKey("another-secret")
	if _, err := other.openOrdoroSecret(sealed); err == nil {
		t.Fatal("opened with the wrong key")
	}
	if masked := maskOrdoroKey("abcd1234example/KEY/wxyz"); masked != "abcd••••wxyz" {
		t.Fatalf("masked = %q", masked)
	}
}

func TestFlagOrdoroSplitAmounts(t *testing.T) {
	orders := ordoroFixtureOrders(t)
	rows := make([]model.TradeOrdoroRow, 0, len(orders))
	for _, order := range orders {
		rows = append(rows, buildOrdoroRow(order, nil))
	}
	flagOrdoroSplitAmounts(rows)
	// Both parts need review before a repeated amount can be imported.
	if len(rows[0].Problems) != 0 {
		t.Fatalf("%s flagged: %v", rows[0].OrderNumber, rows[0].Problems)
	}
	for _, index := range []int{1, 2} {
		if !strings.Contains(strings.Join(rows[index].Problems, ";"), "1-1-32332-1、1-1-32332") {
			t.Fatalf("%s not flagged: %v", rows[index].OrderNumber, rows[index].Problems)
		}
	}
}

func TestOrdoroNoteAmount(t *testing.T) {
	cases := map[string]float64{"$1,262.10": 1262.10, "$4738": 4738, "paid $ 99.5 by card": 99.5}
	for note, want := range cases {
		if got, ok := ordoroNoteAmount(note); !ok || got != want {
			t.Fatalf("%q = %v %v", note, got, ok)
		}
	}
	if _, ok := ordoroNoteAmount("4200007775-ADC"); ok {
		t.Fatal("PO number read as amount")
	}
}

func TestSplitOrdoroGrossAmountRealPI1062540(t *testing.T) {
	// Real PI 1-1-32649 (Part # 1062540, qty 5):
	// Goods 5 * $72 = $360, Shipping = $276, Net = $636, PayPal 5% = $31.80, Gross = $667.80.
	goods, freight, fee, net, err := splitOrdoroGrossAmount(667.80, 5, 276.00)
	if err != nil {
		t.Fatal(err)
	}
	if !near(net, 636.00) || !near(fee, 31.80) || !near(freight, 276.00) || !near(goods, 360.00) {
		t.Fatalf("got goods=%v freight=%v fee=%v net=%v, want 360/276/31.80/636", goods, freight, fee, net)
	}
	if unit := ordoroUnitPrice(goods, 5); !near(unit, 72.00) {
		t.Fatalf("unit price = %v, want 72.00", unit)
	}

	// Without splitting shipping: the pre-fee subtotal is $636.00. Revenue still includes $31.80.
	goodsBundled, freightZero, fee2, net2, err := splitOrdoroGrossAmount(667.80, 5, 0)
	if err != nil {
		t.Fatal(err)
	}
	if !near(net2, 636.00) || !near(goodsBundled, 636.00) || !near(freightZero, 0) || !near(fee2, 31.80) {
		t.Fatalf("bundled got goods=%v freight=%v fee=%v net=%v", goodsBundled, freightZero, fee2, net2)
	}

	// Real order 1-1-32505-2 ($1,745.10 gross): net $1,662.00 + PayPal 5% $83.10.
	goods3, _, fee3, net3, err := splitOrdoroGrossAmount(1745.10, 5, 0)
	if err != nil {
		t.Fatal(err)
	}
	if !near(net3, 1662.00) || !near(goods3, 1662.00) || !near(fee3, 83.10) {
		t.Fatalf("1-1-32505-2 got goods=%v fee=%v net=%v, want 1662/83.10/1662", goods3, fee3, net3)
	}

	// Freight exceeding net total must be rejected.
	if _, _, _, _, err := splitOrdoroGrossAmount(667.80, 5, 700); err == nil {
		t.Fatal("freight exceeding net total should error")
	}
}

func TestOrdoroClientPagesUntilSince(t *testing.T) {
	orders := ordoroFixtureOrders(t)
	requests := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		key, secret, ok := r.BasicAuth()
		if !ok || key != "key" || secret != "secret" {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error_message":"Unauthenticated"}`))
			return
		}
		requests++
		if r.URL.Query().Get("sort") != "-order_placed_date" {
			t.Errorf("sort = %q", r.URL.Query().Get("sort"))
		}
		offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
		end := min(offset+2, len(orders))
		_ = json.NewEncoder(w).Encode(map[string]any{"count": len(orders), "order": orders[offset:end]})
	}))
	defer server.Close()

	connect := func(secret string) *ordoroClient {
		client := newOrdoroClient(server.URL, "key", secret)
		client.http = server.Client()
		client.pageSize = 2
		return client
	}
	client := connect("secret")

	all, total, err := client.ordersSince(context.Background(), time.Time{})
	if err != nil || total != len(orders) || len(all) != len(orders) || requests != 3 {
		t.Fatalf("all = %d of %d in %d requests, err %v", len(all), total, requests, err)
	}
	requests = 0
	since := time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)
	recent, _, err := client.ordersSince(context.Background(), since)
	if err != nil || len(recent) != 3 || requests != 2 {
		t.Fatalf("since = %d orders in %d requests, err %v", len(recent), requests, err)
	}

	if _, _, err := connect("wrong").ordersSince(context.Background(), time.Time{}); err == nil || !strings.Contains(err.Error(), "密钥无效") {
		t.Fatalf("bad key error = %v", err)
	}
}

func TestOrdoroClientLabel(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v3/label" || r.URL.Query().Get("pdf_type") != "single_page" {
			t.Errorf("request = %s", r.URL)
		}
		if r.URL.Query().Get("o") == "1-1-1" {
			w.Header().Set("Content-Type", "application/pdf")
			_, _ = w.Write([]byte("%PDF-1.4 label"))
			return
		}
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"error_message": "No label data for label type: single_page", "param": null}`))
	}))
	defer server.Close()
	client := newOrdoroClient(server.URL, "key", "secret")
	client.http = server.Client()

	data, err := client.label(context.Background(), "1-1-1", "single_page")
	if err != nil || string(data) != "%PDF-1.4 label" {
		t.Fatalf("label = %q, err %v", data, err)
	}
	if _, err := client.label(context.Background(), "1-1-2", "single_page"); err == nil || !strings.Contains(err.Error(), "还没有生成面单") {
		t.Fatalf("missing label error = %v", err)
	}
}

func TestTradeSheetRowRefsMapToOrdoroKeys(t *testing.T) {
	row := model.TradeOrderSheetRow{Images: []model.TradeOrderSheetImage{
		{Name: "20261008-002 1-31822.jpg"}, {Name: "1-31822.jpg"}, {Name: "box.png"},
	}}
	refs := tradeSheetRowRefs(row)
	if len(refs) != 1 || tradeSheetOrdoroKey(refs[0]) != "ordoro:1-1-31822" {
		t.Fatalf("refs = %v", refs)
	}
}

func TestOrdoroClientBatchLabelsAndGetOrder(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v3/label":
			orders := r.URL.Query()["o"]
			if len(orders) != 2 || orders[0] != "1-1-101" || orders[1] != "1-1-102" {
				t.Fatalf("unexpected label query = %v", r.URL.Query())
			}
			w.Header().Set("Content-Type", "application/pdf")
			_, _ = w.Write([]byte("%PDF-1.4 batch"))
		case "/v3/order/1-1-101":
			_ = json.NewEncoder(w).Encode(ordoroOrder{
				OrderNumber: "1-1-101",
				Status:      "shipped",
				Lines: []ordoroLine{
					{SKU: "SKU-A", ProductName: "Product A", Quantity: 2},
				},
			})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()

	client := newOrdoroClient(server.URL, "key", "secret")
	client.http = server.Client()

	pdf, err := client.labelsBatch(context.Background(), []string{"1-1-101", "1-1-102"}, "multi_page")
	if err != nil || string(pdf) != "%PDF-1.4 batch" {
		t.Fatalf("labelsBatch = %q, err = %v", pdf, err)
	}

	order, err := client.getOrder(context.Background(), "1-1-101")
	if err != nil || order.OrderNumber != "1-1-101" || len(order.Lines) != 1 {
		t.Fatalf("getOrder = %+v, err = %v", order, err)
	}
}

func TestOrderOrdoroNumberPriority(t *testing.T) {
	if got := orderOrdoroNumber(&model.TradeOrder{OrdoroOrderNumber: "1-1-999", ImportKey: "ordoro:1-1-888"}); got != "1-1-999" {
		t.Fatalf("expected explicit ordoro_order_number, got %q", got)
	}
	if got := orderOrdoroNumber(&model.TradeOrder{ImportKey: "ordoro:1-1-888"}); got != "1-1-888" {
		t.Fatalf("expected fallback from import_key, got %q", got)
	}
	if got := orderOrdoroNumber(&model.TradeOrder{ImportKey: "sheet:2611:3"}); got != "" {
		t.Fatalf("expected empty for sheet import key, got %q", got)
	}
}

func TestOrdoroPackingListHTMLIncludesProfileAndCJKFont(t *testing.T) {
	doc := &ordoroLabelDoc{
		OrderNo:           "TRD-202612-001",
		OrdoroOrderNumber: "1-1-32443",
		OrderDate:         "2026-12-09",
		Country:           "墨西哥",
		CustomerName:      "Cristian",
		Carrier:           "UPS",
		TrackingNumber:    "1Z999AA10123456784",
		ShipFromName:      "PLC-DIRECT",
		ShipFromAddress:   "2395 Delta Ln\nElk Grove Village, IL 60007\nUS",
		ShipToName:        "Cristian Perez",
		ShippingAddress:   "Av Reforma 123\nCDMX 06500\nMX",
		Lines: []ordoroLabelLine{
			{SKU: "A660-2005-T506#L14R03", ProductName: "Fanuc Cable 电缆组件", Quantity: 4, Unit: "PCS"},
		},
		Profile: &ordoroPackingList{
			ID:         68868,
			Name:       "PLC-DIRECT",
			IsDefault:  true,
			CustomText: "2395 Delta Ln, EIk Grove Village, IL 60007",
			Email:      "support@plc-direct.com",
			Phone:      "(847) 242-1595",
			Website:    "www.plc-direct.com",
			Footer:     "Thank you for choosing PLC Direct！ For customer service please call (847) 242-1595.",
		},
	}

	fullHTML := buildOrdoroConfiguredPackingListHTML([]*ordoroLabelDoc{doc})
	for _, want := range []string{
		"PLC-DIRECT",
		"2395 Delta Ln, EIk Grove Village, IL 60007",
		"(847) 242-1595",
		"support@plc-direct.com",
		"www.plc-direct.com",
		"Thank you for choosing PLC Direct！",
		"A660-2005-T506#L14R03",
		"Fanuc Cable 电缆组件",
		"@font-face",
		sheetPDFBaseFontFamily,
	} {
		if !strings.Contains(fullHTML, want) {
			t.Fatalf("fullpage packing list HTML missing %q", want)
		}
	}

	thermalHTML := buildOrdoroConfiguredThermalPackingListHTML([]*ordoroLabelDoc{doc})
	if !strings.Contains(thermalHTML, "100mm 150mm") || !strings.Contains(thermalHTML, "PLC-DIRECT") || !strings.Contains(thermalHTML, "@font-face") {
		t.Fatalf("thermal packing list HTML missing 100x150 page size, profile name, or embedded CJK font")
	}

	a4HTML := buildA4CombinedOrdoroLabelsHTML([]*ordoroLabelDoc{doc})
	if !strings.Contains(a4HTML, "国家：") || !strings.Contains(a4HTML, "墨西哥Cristian") || !strings.Contains(a4HTML, "@font-face") {
		t.Fatalf("A4 combined packing slip HTML missing Chinese label or embedded CJK font")
	}
}

func TestMatchOrdoroLinePricesReordered(t *testing.T) {
	items := []model.TradeOrderItem{
		{ID: 1, SKU: "EXTRA-LOCAL", Quantity: 1},
		{ID: 2, SKU: "B-200", Quantity: 2},
		{ID: 3, SKU: "A-100", Quantity: 1},
	}
	lines := []model.TradeOrdoroLine{
		{SKU: "A-100", Quantity: 1, UnitPrice: 150},
		{SKU: "B-200", Quantity: 2, UnitPrice: 40},
	}
	matched := matchOrdoroLinePrices(items, lines, 230)
	if _, ok := matched[0]; ok {
		t.Fatalf("expected unmatched local item index 0 to be absent, got %v", matched[0])
	}
	if matched[1] != 40 {
		t.Fatalf("expected reordered SKU B-200 to get unit price 40, got %v", matched[1])
	}
	if matched[2] != 150 {
		t.Fatalf("expected reordered SKU A-100 to get unit price 150, got %v", matched[2])
	}
}

func TestQuotedFreightParcelsBlocker(t *testing.T) {
	order := &model.TradeOrder{
		Stage:       model.TradeStageShipment,
		FreightMode: "quoted",
		Items:       []model.TradeOrderItem{{ID: 1, SKU: "SKU-1", Quantity: 1}},
		Parcels: []model.TradeParcel{
			{
				ID:                    1,
				Carrier:               "DHL",
				TrackingNo:            "1234567890",
				ShippingStatus:        "已发货",
				ActualFreightCurrency: "CNY",
				ActualFreightAmount:   0,
			},
		},
	}
	modules := model.TradeModules{Shipment: true}
	blockers := tradeOrderAdvanceBlockersWith(order, modules)
	found := false
	for _, b := range blockers {
		if strings.Contains(b, "实际运费") {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("expected quoted freight blocker when parcel freight is 0, got blockers=%v", blockers)
	}

	// Filling valid CNY freight clears the freight blocker
	order.Parcels[0].ActualFreightAmount = 320
	blockers = tradeOrderAdvanceBlockersWith(order, modules)
	for _, b := range blockers {
		if strings.Contains(b, "实际运费") {
			t.Fatalf("unexpected freight blocker once parcel freight is set: %v", blockers)
		}
	}
}

func TestResolveOrdoroImportStageBypassesQuotation(t *testing.T) {
	modules := model.TradeModules{
		Quotation:  true,
		Purchase:   true,
		Receiving:  true,
		Inspection: true,
		Packing:    true,
		Forwarder:  true,
		Shipment:   true,
	}

	// Active unshipped Ordoro orders must always enter purchase (采购中), never quotation/inquiry.
	for _, status := range []string{"awaiting_fulfillment", "dropshipment_requested", "pending"} {
		confirmed, stage := resolveOrdoroImportStage(status, modules)
		if !confirmed || stage != model.TradeStagePurchase {
			t.Fatalf("status=%q: got confirmed=%v stage=%q, want true/%q", status, confirmed, stage, model.TradeStagePurchase)
		}
		if isOrdoroQuoteStage(stage) {
			t.Fatalf("status=%q must never land in quotation stage %q", status, stage)
		}
	}

	// Shipped Ordoro orders go straight to completed.
	if confirmed, stage := resolveOrdoroImportStage("shipped", modules); !confirmed || stage != model.TradeStageCompleted {
		t.Fatalf("shipped: got confirmed=%v stage=%q, want true/%q", confirmed, stage, model.TradeStageCompleted)
	}

	// Cancelled Ordoro orders go straight to cancelled (never quotation).
	if confirmed, stage := resolveOrdoroImportStage("cancelled", modules); confirmed || stage != model.TradeStageCancelled {
		t.Fatalf("cancelled: got confirmed=%v stage=%q, want false/%q", confirmed, stage, model.TradeStageCancelled)
	}

	// Guard: Even if Purchase module is switched off while Receiving is on,
	// unshipped Ordoro orders MUST still land in purchase (采购中), NEVER receiving (到货)!
	noPurchaseModules := model.TradeModules{Receiving: true, Shipment: true}
	if confirmed, stage := resolveOrdoroImportStage("awaiting_fulfillment", noPurchaseModules); !confirmed || stage != model.TradeStagePurchase {
		t.Fatalf("awaiting_fulfillment with Purchase=false must still land in purchase (never receiving): got confirmed=%v stage=%q", confirmed, stage)
	}

	// Guard: mergeOrdoroParcel MUST preserve ActualFreightConfirmed=true on 0-freight orders!
	zeroConfirmedShip := &model.TradeShipment{
		ForwarderHub:           "上海货代",
		ActualFreightCurrency:  "CNY",
		ActualFreightAmount:    0,
		ActualFreightConfirmed: true,
		ActualFreightNotes:     "客户到付",
	}
	_, zeroSummary := mergeOrdoroParcel(nil, zeroConfirmedShip, nil, "DHL", "4993640000", nil)
	if !zeroSummary.ActualFreightConfirmed {
		t.Fatalf("mergeOrdoroParcel must preserve ActualFreightConfirmed=true on confirmed 0-freight orders: %+v", zeroSummary)
	}
}

func TestApplyOrdoroExistingCancelledInERPButActiveInOrdoro(t *testing.T) {
	orders := ordoroFixtureOrders(t)
	// orders[0] is awaiting_fulfillment; existing ERP order was mistakenly cancelled.
	row := buildOrdoroRow(orders[0], nil)
	applyOrdoroExisting(&row, model.TradeImportedOrder{
		ID:      159,
		OrderNo: "FT-20261218-000144",
		Stage:   model.TradeStageCancelled,
	})
	if row.ExistingStage != model.TradeStageCancelled {
		t.Fatalf("expected existing_stage=cancelled, got %q", row.ExistingStage)
	}
	if !strings.Contains(row.SkipReason, "恢复并重导") || !strings.Contains(row.SkipReason, "采购中") {
		t.Fatalf("expected restore hint in skip_reason, got %q", row.SkipReason)
	}
	if got := ordoroCountryName("JP"); got != "日本" {
		t.Fatalf("JP country name = %q, want 日本", got)
	}
	if got := ordoroCountryName("ZA"); got != "南非" {
		t.Fatalf("ZA country name = %q, want 南非", got)
	}
}

func TestMergeOrdoroParcelPreservesFreightAndAssignsBoxes(t *testing.T) {
	shipDate := time.Date(2026, 12, 22, 0, 0, 0, 0, time.Local)
	groups := []model.TradePackingGroup{{ID: 1, GroupNo: 1, Copies: 2}}

	// Case 1: No parcels yet, existing shipment holds freight 1060 CNY and hub, order has 2 packed boxes.
	existingShip := &model.TradeShipment{
		ForwarderHub:           "上海货代",
		ActualFreightCurrency:  "CNY",
		ActualFreightAmount:    1060,
		ActualFreightToCNYRate: 1,
		ActualFreightNotes:     "货代报价",
	}
	parcels, summary := mergeOrdoroParcel(nil, existingShip, groups, "DHL", "4993641122", &shipDate)
	if len(parcels) != 1 {
		t.Fatalf("expected 1 parcel, got %d", len(parcels))
	}
	if parcels[0].Carrier != "DHL" || parcels[0].TrackingNo != "4993641122" || parcels[0].ShippingStatus != tradeParcelShipped {
		t.Fatalf("unexpected parcel: %+v", parcels[0])
	}
	if parcels[0].ActualFreightAmount != 1060 || summary.ActualFreightAmount != 1060 {
		t.Fatalf("freight lost: parcel=%v summary=%v", parcels[0].ActualFreightAmount, summary.ActualFreightAmount)
	}
	if len(parcels[0].Boxes) != 1 || parcels[0].Boxes[0].GroupNo != 1 || parcels[0].Boxes[0].Copies != 2 {
		t.Fatalf("expected packing group boxes auto-assigned, got %+v", parcels[0].Boxes)
	}
	if blockers := tradeParcelBlockers(parcels, groups); len(blockers) != 0 {
		t.Fatalf("expected 0 parcel blockers after Ordoro sync, got %v", blockers)
	}

	// Case 2: Existing parcel with empty tracking + freight 500 CNY -> fills tracking in-place without duplicating.
	existingEmpty := []model.TradeParcel{{
		ParcelNo:               1,
		ForwarderHub:           "宁波货代",
		ActualFreightCurrency:  "CNY",
		ActualFreightAmount:    500,
		ActualFreightToCNYRate: 1,
		Boxes:                  []model.TradeParcelBox{{GroupNo: 1, Copies: 2}},
	}}
	parcels2, summary2 := mergeOrdoroParcel(existingEmpty, nil, groups, "UPS", "1Z2R3J230414563699", &shipDate)
	if len(parcels2) != 1 || parcels2[0].TrackingNo != "1Z2R3J230414563699" || parcels2[0].ActualFreightAmount != 500 || parcels2[0].ForwarderHub != "宁波货代" {
		t.Fatalf("case 2 mismatch: %+v summary=%+v", parcels2, summary2)
	}

	// Case 3: Existing parcel already has a different tracking number -> appends Parcel #2 cleanly.
	existingOther := []model.TradeParcel{{
		ParcelNo:               1,
		Carrier:                "UPS",
		TrackingNo:             "1ZOLD123",
		ShippingStatus:         tradeParcelShipped,
		ActualFreightCurrency:  "CNY",
		ActualFreightAmount:    300,
		ActualFreightToCNYRate: 1,
		Boxes:                  []model.TradeParcelBox{{GroupNo: 1, Copies: 2}},
	}}
	parcels3, summary3 := mergeOrdoroParcel(existingOther, nil, groups, "DHL", "4993641122", &shipDate)
	if len(parcels3) != 2 || parcels3[0].TrackingNo != "1ZOLD123" || parcels3[1].TrackingNo != "4993641122" || summary3.ActualFreightAmount != 300 {
		t.Fatalf("case 3 mismatch: %+v summary=%+v", parcels3, summary3)
	}
	if ordoroCarrierName("dhl_express", "") != "DHL" || ordoroCarrierName("fedex_ground", "") != "FedEx" {
		t.Fatalf("carrier normalization failed")
	}
}
