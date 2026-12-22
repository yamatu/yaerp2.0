package service

import (
	"bytes"
	"testing"

	"github.com/xuri/excelize/v2"

	"yaerp/internal/model"
	"yaerp/internal/repo"
)

const sampleJuneWorkbookWithHeader = "序号\t客户名称\t合同日期\t型号\t数量\t订单金额\tPaypal费/银行费\t总金额\t运费\t订单金额 人民币\t运费  人民币\t提成3%\t利润\t备注\t物流单号\t运费\t\t\t\n" +
	"1\t美国 Powertrain - North America, Inc\t20261126\t6SL3120-2TE21-8AA3\t1\t1202\t60.1\t1262.1\t250\t\t\t\t\t\"2130 Casino Center Drive Ext\nRobinsonville, MS 38664\nUS\"\t1ZC80H580433982230\t1210\t\t\t\n" +
	"11\t\"美国CORNING\nSAGINAWWHSE\"\t20261204\tR32ENCPU\t5\t7466\t373.3\t7839.3\t276\t\t\t\t\t\"2240 Veterans Memorial Pkwy\nSaginaw, MI 48601\nUS\"\t1ZC80H586639796001\t760\t\t\t\n" +
	"17\t美国james Herman\t20261208\tCIMR-JC2A0004BAA\t1\t253\t12.65\t265.65\t95\t\t\t\t\t\"520 Malcolm Ave SE\nMinneapolis, MN 55414\nUS\"\t1ZJ4540H6627878355\t485\t\t\t\n" +
	"25\t美国Hilcorp\t20261210\tPFXGP4601TAD\t1\t504\t25.2\t529.2\t110\t\t\t\t\t\"#382 CR 3100\nBUILDING B\nAztec, NM 87410\nUS\"\t1ZB87Y470428647552\t1530\t\t\t电池罚款\n" +
	"\t美国Silt\t20261211\t6SN1145-1BA01-0BA2\t1\t1903-06-04 00:00:00\t62.55\t1313.55\t220\t\t\t\t\t\"7200 NW Front Ave\nPortland, OR 97210\nUS\"\t1ZC80H586625257235\t1385\t\t\t\n" +
	"29\t\t\t\t\t\t\t0\t\t\t\t\t\t\t\t\t\t\t\n" +
	"\t\t\t\t美金小计：\t38731\t\t\t5539\t\t\t\t\t\t\t\t\t\t\n" +
	"\t\t\t\t汇率：\t6.6\t\t\t\t\t\t\t\t\t\t\t\t\t\n"

func TestParseFreightPasteFixedWorkbookWithHeader(t *testing.T) {
	rows, format, _, _, err := parseFreightPasteRows(sampleJuneWorkbookWithHeader, "CNY")
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if format != "fixed_workbook" {
		t.Fatalf("expected fixed_workbook, got %q", format)
	}
	if len(rows) != 5 {
		t.Fatalf("expected 5 order rows (totals/placeholders skipped), got %d: %#v", len(rows), rows)
	}
	// Row 1: col P (1210) must be picked, NOT col I (250)
	if rows[0].SKU != "6SL3120-2TE21-8AA3" || rows[0].FreightAmount != 1210 || rows[0].TrackingNo != "1ZC80H580433982230" {
		t.Fatalf("row 0 mismatch: %#v", rows[0])
	}
	// Row 2: multi-line quoted customer name & address preserved in single row
	if rows[1].SKU != "R32ENCPU" || rows[1].Quantity != 5 || rows[1].TotalAmount != 7839.3 || rows[1].FreightAmount != 760 {
		t.Fatalf("row 1 mismatch: %#v", rows[1])
	}
	// Row 4: col S freight note "电池罚款" captured
	if rows[3].SKU != "PFXGP4601TAD" || rows[3].FreightAmount != 1530 || rows[3].FreightNote != "电池罚款" {
		t.Fatalf("row 3 mismatch: %#v", rows[3])
	}
	// Row 5: blank seq col A and Excel date-formatted col F ("1903-06-04") must not break parsing
	if rows[4].SKU != "6SN1145-1BA01-0BA2" || rows[4].DealDate != "2026-12-11" || rows[4].TotalAmount != 1313.55 || rows[4].FreightAmount != 1385 {
		t.Fatalf("row 4 mismatch: %#v", rows[4])
	}
}

func TestParseFreightPasteFixedWorkbookWithoutHeader(t *testing.T) {
	// Strip the header line to simulate copying only data rows A3:S30
	idx := bytes.IndexByte([]byte(sampleJuneWorkbookWithHeader), '\n')
	headerless := sampleJuneWorkbookWithHeader[idx+1:]

	rows, format, _, _, err := parseFreightPasteRows(headerless, "CNY")
	if err != nil {
		t.Fatalf("headerless parse failed: %v", err)
	}
	if format != "fixed_workbook" {
		t.Fatalf("expected fixed_workbook, got %q", format)
	}
	if len(rows) != 5 {
		t.Fatalf("expected 5 rows, got %d", len(rows))
	}
	if rows[1].SKU != "R32ENCPU" || rows[1].FreightAmount != 760 || rows[1].TotalAmount != 7839.3 {
		t.Fatalf("headerless row 1 mismatch: %#v", rows[1])
	}
	if rows[3].FreightAmount != 1530 || rows[3].FreightNote != "电池罚款" {
		t.Fatalf("headerless row 3 note mismatch: %#v", rows[3])
	}
}

func TestParseFreightPasteCompactFormats(t *testing.T) {
	text := "" +
		"R32ENCPU\t760\n" +
		"PFXGP4601TAD\t1530\t电池罚款\n" +
		"6024915\t455\n" +
		"1ZC80H580433982230\t1210\n" +
		"FT-20261214-000135\t455\n" +
		"CIMR-VU4A0004FAA\t1Z2R3J230433921159\t740\n" +
		"ACH580-01-027A-4：1630元\n"

	rows, format, _, _, err := parseFreightPasteRows(text, "CNY")
	if err != nil {
		t.Fatalf("compact parse failed: %v", err)
	}
	if format != "compact" {
		t.Fatalf("expected compact, got %q", format)
	}
	if len(rows) != 7 {
		t.Fatalf("expected 7 compact rows, got %d: %#v", len(rows), rows)
	}
	if rows[0].SKU != "R32ENCPU" || rows[0].FreightAmount != 760 {
		t.Fatalf("row 0: %#v", rows[0])
	}
	if rows[1].SKU != "PFXGP4601TAD" || rows[1].FreightAmount != 1530 || rows[1].FreightNote != "电池罚款" {
		t.Fatalf("row 1: %#v", rows[1])
	}
	// Pure numeric SKU "6024915" must remain SKU, not be mistaken for freight
	if rows[2].SKU != "6024915" || rows[2].FreightAmount != 455 {
		t.Fatalf("row 2 numeric SKU: %#v", rows[2])
	}
	if rows[3].TrackingNo != "1ZC80H580433982230" || rows[3].FreightAmount != 1210 {
		t.Fatalf("row 3 tracking: %#v", rows[3])
	}
	if rows[4].OrderNoHint != "FT-20261214-000135" || rows[4].FreightAmount != 455 {
		t.Fatalf("row 4 orderNo: %#v", rows[4])
	}
	if rows[5].SKU != "CIMR-VU4A0004FAA" || rows[5].TrackingNo != "1Z2R3J230433921159" || rows[5].FreightAmount != 740 {
		t.Fatalf("row 5 sku+tracking+freight: %#v", rows[5])
	}
	if rows[6].SKU != "ACH580-01-027A-4" || rows[6].FreightAmount != 1630 {
		t.Fatalf("row 6 colon+yuan: %#v", rows[6])
	}
}

func TestMatchFreightPasteRowsDisambiguationAndCancelledGuard(t *testing.T) {
	orders := []repo.TradeFreightMatchOrder{
		{
			ID: 28, OrderNo: "FT-20261201-000028", Stage: model.TradeStageCompleted, DealDate: "2026-11-26",
			Currency: "USD", TotalAmount: 1202, OrdoroGrossAmount: 1262.1, BookingNo: "1ZC80H580433982230",
			Items: []repo.TradeFreightMatchItem{{SKU: "6SL3120-2TE21-8AA3", Quantity: 1}},
		},
		{
			ID: 36, OrderNo: "FT-20261201-000036", Stage: model.TradeStageCompleted, DealDate: "2026-11-20",
			Currency: "USD", TotalAmount: 504, OrdoroGrossAmount: 504, BookingNo: "1ZG3333D0426279687",
			Items: []repo.TradeFreightMatchItem{{SKU: "PFXGP4601TAD-Sealed", Quantity: 1}},
		},
		{
			ID: 112, OrderNo: "FT-20261210-000112", Stage: model.TradeStageShipment, DealDate: "2026-12-14",
			Currency: "USD", TotalAmount: 529.2, OrdoroGrossAmount: 529.2,
			Items: []repo.TradeFreightMatchItem{{SKU: "PFXGP4601TAD-Sealed", Quantity: 1}},
		},
		{
			ID: 116, OrderNo: "FT-20261210-000116", Stage: model.TradeStageShipment, DealDate: "2026-12-12",
			Currency: "USD", TotalAmount: 253, OrdoroGrossAmount: 265.65,
			Items: []repo.TradeFreightMatchItem{{SKU: "CIMRJC2A0004BAA-Used", Quantity: 1}},
		},
		{
			ID: 125, OrderNo: "FT-20261210-000125", Stage: model.TradeStageCompleted, DealDate: "2026-12-03",
			Currency: "USD", TotalAmount: 306.6, OrdoroGrossAmount: 306.6, BookingNo: "1ZG3333D0415760659",
			ActualFreightCurrency: "CNY", ActualFreightAmount: 780,
			Items: []repo.TradeFreightMatchItem{{SKU: "OT400E03", Quantity: 1}},
		},
		{
			ID: 133, OrderNo: "FT-20261210-000133", Stage: model.TradeStageCancelled, DealDate: "",
			Currency: "USD", TotalAmount: 303, OrdoroGrossAmount: 318.15,
			Items: []repo.TradeFreightMatchItem{{SKU: "PI2796-Used", Quantity: 1}},
		},
	}

	parsed := []parsedFreightPasteRow{
		{RowNumber: 1, SKU: "6SL3120-2TE21-8AA3", TrackingNo: "1ZC80H580433982230", FreightAmount: 1210, Currency: "CNY"},
		{RowNumber: 2, SKU: "PFXGP4601TAD", DealDate: "2026-12-10", Quantity: 1, TotalAmount: 529.2, FreightAmount: 1530, Currency: "CNY", FreightNote: "电池罚款"},
		{RowNumber: 3, SKU: "CIMR-JC2A0004BAA", DealDate: "2026-12-08", Quantity: 1, TotalAmount: 265.65, FreightAmount: 485, Currency: "CNY"},
		{RowNumber: 4, SKU: "1SCA022727R7960", TrackingNo: "1ZG3333D0415760659", FreightAmount: 780, Currency: "CNY"},
		{RowNumber: 5, SKU: "PI2796", Quantity: 1, TotalAmount: 318.15, FreightAmount: 380, Currency: "CNY"},
	}

	matched := matchFreightPasteRows(parsed, orders, true)
	if len(matched) != 5 {
		t.Fatalf("expected 5 matched results, got %d", len(matched))
	}
	// 1. Exact tracking match
	if matched[0].MatchedOrderID != 28 || matched[0].MatchType != "tracking" || !matched[0].RecommendedApply {
		t.Fatalf("row 1 should match id=28 by tracking: %#v", matched[0])
	}
	// 2. Multiple PFXGP4601TAD orders disambiguated cleanly to id=112 via gross 529.2 + date
	if matched[1].MatchedOrderID != 112 || matched[1].MatchStatus != "matched" || !matched[1].RecommendedApply {
		t.Fatalf("row 2 should disambiguate to id=112: %#v", matched[1])
	}
	// 3. Hyphen + "-Used" SKU normalization ("CIMR-JC2A0004BAA" == "CIMRJC2A0004BAA-Used")
	if matched[2].MatchedOrderID != 116 || matched[2].MatchStatus != "matched" || !matched[2].RecommendedApply {
		t.Fatalf("row 3 should match id=116 via normalized SKU: %#v", matched[2])
	}
	// 4. Manufacturer alias SKU matched via tracking, detected as already_same (780 == 780)
	if matched[3].MatchedOrderID != 125 || !matched[3].AlreadySame || matched[3].RecommendedApply {
		t.Fatalf("row 4 should match id=125 as already_same: %#v", matched[3])
	}
	// 5. Cancelled order must NEVER be recommended for apply
	if matched[4].MatchStatus != "cancelled_order" || matched[4].MatchedOrderID != 133 || matched[4].RecommendedApply {
		t.Fatalf("row 5 should report cancelled_order for id=133: %#v", matched[4])
	}
}

func TestFreightPasteRBACScope(t *testing.T) {
	orders := []repo.TradeFreightMatchOrder{
		{ID: 1, OwnerID: 10, Stage: model.TradeStageShipment},
		{ID: 2, OwnerID: 20, Stage: model.TradeStageShipment},
		{ID: 3, OwnerID: 20, Stage: model.TradeStageInquiry},
	}

	salesAccess := &tradeUserAccess{
		profile:       model.TradeAccessProfile{UserID: 10, CanCreateOrders: true},
		positionCodes: map[string]bool{"sales": true},
	}
	if !canUseFreightPasteSync(salesAccess) {
		t.Fatal("sales should be allowed to sync freight for own orders")
	}
	salesOrders := filterFreightMatchOrdersForUser(10, salesAccess, orders)
	if len(salesOrders) != 1 || salesOrders[0].ID != 1 {
		t.Fatalf("sales must only see own orders, got %#v", salesOrders)
	}

	procurementOnly := &tradeUserAccess{
		profile:       model.TradeAccessProfile{UserID: 30, IsProcurementOnly: true},
		positionCodes: map[string]bool{"purchasing": true},
	}
	if canUseFreightPasteSync(procurementOnly) {
		t.Fatal("procurement-only user must NOT have freight paste sync access")
	}

	forwarderAccess := &tradeUserAccess{
		profile:       model.TradeAccessProfile{UserID: 40},
		positionCodes: map[string]bool{"forwarder": true},
	}
	if !canUseFreightPasteSync(forwarderAccess) {
		t.Fatal("forwarder should be allowed to sync freight")
	}
	fwdOrders := filterFreightMatchOrdersForUser(40, forwarderAccess, orders)
	if len(fwdOrders) != 2 {
		t.Fatalf("forwarder should see 2 non-inquiry orders, got %d", len(fwdOrders))
	}
}

func TestParseTradeOrderSheetReadsSKUAndSecondFreightColumn(t *testing.T) {
	book := excelize.NewFile()
	defer book.Close()
	sheet := "6月份"
	_ = book.SetSheetName("Sheet1", sheet)
	rows := [][]any{
		{"6月份销售额"},
		{"序号", "客户名称", "合同日期", "型号", "数量", "订单金额", "Paypal费/银行费", "总金额", "运费", "订单金额 人民币", "运费  人民币", "提成3%", "利润", "备注", "物流单号", "运费"},
		{11, "美国CORNING\nSAGINAWWHSE", 20261204, "R32ENCPU", 5, 7466, 373.3, 7839.3, 276, nil, nil, nil, nil, "2240 Veterans Memorial Pkwy\nSaginaw, MI 48601\nUS", "1ZC80H586639796001", 760},
		{nil, nil, nil, nil, "汇率：", 6.6},
	}
	for i, r := range rows {
		cell, _ := excelize.CoordinatesToCellName(1, i+1)
		_ = book.SetSheetRow(sheet, cell, &r)
	}
	var buf bytes.Buffer
	_ = book.Write(&buf)

	parsed, err := parseTradeOrderSheet(buf.Bytes(), "副本A外贸工作表2612.xlsx", "6月份", model.DefaultTradeModules())
	if err != nil {
		t.Fatalf("parse sheet failed: %v", err)
	}
	if len(parsed.preview.Rows) != 1 {
		t.Fatalf("expected 1 row, got %d", len(parsed.preview.Rows))
	}
	row := parsed.preview.Rows[0]
	if row.SKU != "R32ENCPU" || row.Quantity != 5 || row.TotalAmount != 7839.3 {
		t.Fatalf("SKU/qty/total not parsed: %#v", row)
	}
	if row.ActualFreightCNY != 760 {
		t.Fatalf("expected col P ActualFreightCNY=760, got %v (notes=%q)", row.ActualFreightCNY, row.Notes)
	}
	if row.Notes != "" {
		t.Fatalf("col P freight must not leak into Notes, got %q", row.Notes)
	}
}
