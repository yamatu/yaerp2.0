package service

import (
	"encoding/json"
	"testing"
	"time"

	"yaerp/internal/model"
	"yaerp/internal/repo"
)

func TestTradeQuoteSheet_ParseDetectAndSearchRealLayout(t *testing.T) {
	// Mirrors the exact production layout of 博睿凯外贸销售统计表2026.8.4 -> 询价表
	rawCellData := json.RawMessage(`{
		"0": {"0": {"v": "外贸工作日志模板（请勿改表头名称）"}},
		"1": {
			"0": {"v": "询价日期"},
			"1": {"v": "客户"},
			"2": {"v": "型号"},
			"3": {"v": "物品数量"},
			"4": {"v": "报价"},
			"6": {"v": "供应商报价"},
			"8": {"v": "单件重量(kg)"},
			"9": {"v": "下单日期"},
			"10": {"v": "下单情况"},
			"11": {"v": "供应商名字"},
			"12": {"v": "备注"},
			"13": {"v": "利润"}
		},
		"2": {
			"0": {"v": 46046},
			"1": {"v": "美国Lorrine"},
			"2": {"v": "MDS-B-V2-2020"},
			"3": {"v": 1},
			"4": {"v": 841.1764705882354},
			"6": {"v": 4400},
			"11": {"v": "宏创机械配件"},
			"12": {"v": "现货成色好"}
		},
		"3": {
			"2": {"v": "PLG SENSOR Tamagawa AU5589"},
			"3": {"v": 1},
			"4": {"v": 1050},
			"6": {"v": 5500},
			"11": {"v": "pdaeig旗舰店"},
			"12": {"v": "一整套含磁头5500"}
		},
		"4": {
			"2": {"v": "PLG SENSOR Tamagawa AU5589"},
			"3": {"v": 1},
			"4": {"v": 720},
			"6": {"v": 3500},
			"11": {"v": "宏发伺服商行"},
			"12": {"v": "单个PLG 3500"}
		},
		"6": {
			"0": {"v": "2026.8.4"},
			"1": {"v": "德国Klaus"},
			"2": {"v": "MDS-B-V2-2020"},
			"3": {"v": 2},
			"4": {"v": 890},
			"6": {"v": "¥4,150"},
			"11": {"v": "鑫达工控"},
			"12": {"v": "8月新报价含税"}
		},
		"8": {
			"2": {"v": "F3SG-4RE1070-30-L"},
			"4": {"v": "812.5"},
			"6": {"v": "2600"},
			"13": {"v": "2762.5"}
		}
	}`)

	src := &repo.QuoteSheetRawSource{
		WorkbookID:   57,
		WorkbookName: "博睿凯外贸销售统计表2026.8.4",
		SheetID:      307,
		SheetName:    "询价表",
		HasUniver:    true,
		CellData:     rawCellData,
	}

	grid, links, merges, maxRow, _ := parseQuoteSheetGridFromRaw(src)
	headerRow, headers, colMap := detectQuoteHeaderAndColumns(grid, maxRow, -1, model.TradeQuoteSheetColumnMap{})

	if headerRow != 1 {
		t.Fatalf("expected headerRow=1 (skipping title banner on row 0), got %d", headerRow)
	}
	if len(headers) != 12 {
		t.Fatalf("expected 12 headers, got %d", len(headers))
	}
	if colMap.SKU == nil || *colMap.SKU != 2 {
		t.Fatalf("expected sku col=2, got %v", colMap.SKU)
	}
	if colMap.SupplierPrice == nil || *colMap.SupplierPrice != 6 {
		t.Fatalf("expected supplier_price col=6, got %v", colMap.SupplierPrice)
	}
	if colMap.SalesPrice == nil || *colMap.SalesPrice != 4 {
		t.Fatalf("expected sales_price col=4, got %v", colMap.SalesPrice)
	}
	if colMap.SupplierName == nil || *colMap.SupplierName != 11 {
		t.Fatalf("expected supplier_name col=11, got %v", colMap.SupplierName)
	}

	meta := quoteSheetSourceMeta{
		bindingID:        1,
		bindingLabel:     "博睿凯外贸销售统计表2026.8.4 · 询价表",
		bindingPriority:  100,
		workbookID:       57,
		workbookName:     "博睿凯外贸销售统计表2026.8.4",
		sheetID:          307,
		sheetName:        "询价表",
		supplierCurrency: "CNY",
		salesCurrency:    "USD",
		defaultYear:      2026,
	}
	indexed := extractQuoteSheetRows(grid, links, merges, maxRow, headerRow, colMap, meta)
	if len(indexed) != 5 {
		t.Fatalf("expected 5 indexed quote rows, got %d", len(indexed))
	}

	// Row 2: Excel serial date 46046 -> 2026-01-24, rounded sales price 841.18
	if indexed[0].match.QuoteDate != "2026-01-24" {
		t.Fatalf("expected Excel serial 46046 -> 2026-01-24, got %q", indexed[0].match.QuoteDate)
	}
	if indexed[0].match.SalesPrice != 841.18 {
		t.Fatalf("expected rounded sales price 841.18, got %v", indexed[0].match.SalesPrice)
	}

	// Row 3: carried forward date & customer from row 2
	if indexed[1].match.QuoteDate != "2026-01-24" || !indexed[1].match.DateInherited {
		t.Fatalf("expected row 3 to inherit date 2026-01-24, got %q inherited=%v", indexed[1].match.QuoteDate, indexed[1].match.DateInherited)
	}
	if indexed[1].match.CustomerName != "美国Lorrine" {
		t.Fatalf("expected row 3 to inherit customer 美国Lorrine, got %q", indexed[1].match.CustomerName)
	}

	// Row 8 (after blank row 7): inherits date 2026-08-04, does NOT inherit customer 德国Klaus
	if indexed[4].match.QuoteDate != "2026-08-04" || !indexed[4].match.DateInherited {
		t.Fatalf("expected row 8 to inherit date 2026-08-04, got %q", indexed[4].match.QuoteDate)
	}
	if indexed[4].match.CustomerName != "" {
		t.Fatalf("expected blank separator row to reset customer carry-forward, got %q", indexed[4].match.CustomerName)
	}

	// Admin search for MDS-B-V2-2020: returns 2 duplicate matches, newest (2026-08-04, ¥4150) first!
	adminScope, err := resolveQuoteSheetAccessScope(model.TradeAccessProfile{
		CanViewAllOrders:       true,
		CanViewSupplierPricing: true,
		CanViewCustomerPricing: true,
	})
	if err != nil {
		t.Fatalf("admin scope error: %v", err)
	}
	matches, suppliers, total := searchQuoteSheetIndexedRows(indexed, "mds b v2 2020", "", 0, "newest", 20, adminScope)
	if total != 2 || len(matches) != 2 {
		t.Fatalf("expected 2 matches for normalized MDS-B-V2-2020, got total=%d len=%d", total, len(matches))
	}
	if matches[0].MatchType != "exact" || matches[0].QuoteDate != "2026-08-04" || matches[0].SupplierPrice != 4150 || matches[0].SupplierName != "鑫达工控" {
		t.Fatalf("expected newest 2026-08-04 鑫达工控 ¥4150 first, got %+v", matches[0])
	}
	if len(suppliers) != 2 {
		t.Fatalf("expected 2 distinct suppliers, got %v", suppliers)
	}

	// Lowest price sort for AU5589: ¥3500 (宏发伺服商行) before ¥5500 (pdaeig旗舰店)
	lowestMatches, _, _ := searchQuoteSheetIndexedRows(indexed, "AU5589", "", 0, "lowest", 20, adminScope)
	if len(lowestMatches) != 2 || lowestMatches[0].SupplierPrice != 3500 || lowestMatches[0].SupplierName != "宏发伺服商行" {
		t.Fatalf("expected lowest price 3500 first, got %+v", lowestMatches)
	}

	// Procurement-only redaction: sees supplier price & notes, NEVER sees sales price / customer / profit
	procScope, err := resolveQuoteSheetAccessScope(model.TradeAccessProfile{
		CanViewSupplierPricing: true,
		CanViewCustomerPricing: false,
	})
	if err != nil {
		t.Fatalf("procurement scope error: %v", err)
	}
	procMatches, _, _ := searchQuoteSheetIndexedRows(indexed, "MDS-B-V2-2020", "", 0, "newest", 20, procScope)
	if len(procMatches) != 2 {
		t.Fatalf("expected 2 procurement matches, got %d", len(procMatches))
	}
	if procMatches[0].SupplierPrice != 4150 || procMatches[0].SupplierName != "鑫达工控" || procMatches[0].Notes == "" {
		t.Fatalf("expected procurement to keep supplier info & notes, got %+v", procMatches[0])
	}
	if procMatches[0].SalesPrice != 0 || procMatches[0].CustomerName != "" || procMatches[0].Profit != "" {
		t.Fatalf("expected procurement to redact sales/customer/profit, leaked %+v", procMatches[0])
	}

	// Pure Sales redaction: NEVER sees supplier name/price/notes/customer/profit, AND cannot probe supplier name!
	salesScope, err := resolveQuoteSheetAccessScope(model.TradeAccessProfile{
		CanViewSupplierPricing: false,
		CanViewCustomerPricing: true,
	})
	if err != nil {
		t.Fatalf("sales scope error: %v", err)
	}
	salesMatches, salesSups, _ := searchQuoteSheetIndexedRows(indexed, "MDS-B-V2-2020", "", 0, "newest", 20, salesScope)
	if len(salesMatches) != 2 || len(salesSups) != 0 {
		t.Fatalf("expected 2 sales matches and 0 suppliers, got len=%d sups=%v", len(salesMatches), salesSups)
	}
	if salesMatches[0].SupplierName != "" || salesMatches[0].SupplierPrice != 0 || salesMatches[0].Notes != "" || salesMatches[0].CustomerName != "" || salesMatches[0].Profit != "" {
		t.Fatalf("sales leaked restricted fields: %+v", salesMatches[0])
	}
	if salesMatches[0].SalesPrice != 890 {
		t.Fatalf("expected sales to see sales price 890, got %v", salesMatches[0].SalesPrice)
	}
	// Probing by supplier name as sales must return 0 matches!
	probeMatches, _, _ := searchQuoteSheetIndexedRows(indexed, "鑫达工控", "", 0, "newest", 20, salesScope)
	if len(probeMatches) != 0 {
		t.Fatalf("sales probing by supplier name must return 0 matches, got %d", len(probeMatches))
	}
}

func TestQuoteSheetNegativeProfitAndFullBatchSummary(t *testing.T) {
	if p, _, ok := parseQuoteSheetPrice("-15.50"); ok || p != 0 {
		t.Fatalf("parseQuoteSheetPrice must reject negative price, got p=%v ok=%v", p, ok)
	}
	if p, _, ok := parseQuoteSheetPrice("($120.00)"); ok || p != 0 {
		t.Fatalf("parseQuoteSheetPrice must reject parenthesized negative price, got p=%v ok=%v", p, ok)
	}
	if v, ok := parseQuoteSheetSignedNumber("-$15.50"); !ok || v != -15.5 {
		t.Fatalf("parseQuoteSheetSignedNumber(-$15.50) = (%v, %v), want (-15.5, true)", v, ok)
	}
	if v, ok := parseQuoteSheetSignedNumber("(¥120)"); !ok || v != -120 {
		t.Fatalf("parseQuoteSheetSignedNumber((¥120)) = (%v, %v), want (-120, true)", v, ok)
	}

	// Build 15 exact matches for one SKU where the oldest (15th) has the lowest price (100).
	rows := make([]quoteSheetIndexedRow, 0, 15)
	for i := 0; i < 15; i++ {
		price := float64(500 - i*10)
		if i == 14 {
			price = 100
		}
		rows = append(rows, quoteSheetIndexedRow{
			match: model.TradeQuoteSheetMatch{
				SKU:              "ABC-999",
				RowNumber:        100 - i,
				SupplierPrice:    price,
				SupplierCurrency: "CNY",
				SupplierName:     "供应商A",
				QuoteDate:        "2026-01-01",
			},
			skuLower:    "abc-999",
			skuNorm:     "ABC999",
			dateSortKey: "2026-01-01",
		})
	}
	idx := &cachedQuoteSheetIndex{
		rows:        rows,
		exactByNorm: buildQuoteSheetExactMap(rows),
	}
	adminScope, _ := resolveQuoteSheetAccessScope(model.TradeAccessProfile{CanViewAllOrders: true})
	summary := summarizeBatchSKUForIndexes([]*cachedQuoteSheetIndex{idx}, "abc-999", adminScope)
	if summary.ExactCount != 15 || summary.MatchCount != 15 {
		t.Fatalf("expected all 15 exact matches counted, got exact=%d match=%d", summary.ExactCount, summary.MatchCount)
	}
	if summary.MinSupplierPrice != 100 {
		t.Fatalf("expected MinSupplierPrice=100 across all 15 rows (not just top 12), got %v", summary.MinSupplierPrice)
	}
	if len(summary.TopMatches) != 3 {
		t.Fatalf("expected TopMatches capped at 3, got %d", len(summary.TopMatches))
	}
}

func TestQuoteSheetHyperlinkExtractionAndAppendOnlyAutoGrow(t *testing.T) {
	// 1. Verify Univer customRanges hyperlink & =HYPERLINK() extraction + XSS rejection
	hlDoc := buildUniverHyperlinkDocument("CIPR-GA70C4031BBAA-BAAAAA_闲鱼", "https://www.goofish.com/item?id=12345", "闲鱼商品")
	xssDoc := buildUniverHyperlinkDocument("恶意链接", "javascript:alert(1)", "")
	cellDataMap := map[string]any{
		"0": map[string]any{
			"0":  map[string]any{"v": "询价日期"},
			"1":  map[string]any{"v": "客户"},
			"2":  map[string]any{"v": "型号"},
			"3":  map[string]any{"v": "物品数量"},
			"4":  map[string]any{"v": "报价"},
			"6":  map[string]any{"v": "供应商报价"},
			"8":  map[string]any{"v": "单件重量(kg)"},
			"11": map[string]any{"v": "供应商名字"},
			"12": map[string]any{"v": "备注"},
			"13": map[string]any{"v": "利润"},
		},
		"1": map[string]any{
			"0":  map[string]any{"v": "2026-10-29"},
			"2":  map[string]any{"v": "CIPR-GA70C4075BBAA-BAAAAA"},
			"3":  map[string]any{"v": 1},
			"4":  map[string]any{"v": 1197.92},
			"6":  map[string]any{"v": 7500},
			"11": map[string]any{"p": hlDoc, "v": "CIPR-GA70C4031BBAA-BAAAAA_闲鱼", "t": 1},
		},
		"2": map[string]any{
			"2":  map[string]any{"v": "XSS-TEST-001"},
			"6":  map[string]any{"v": 100},
			"11": map[string]any{"p": xssDoc, "v": "恶意链接", "t": 1},
		},
	}
	rawCellData, _ := json.Marshal(cellDataMap)
	src := &repo.QuoteSheetRawSource{
		WorkbookID:   10,
		WorkbookName: "测试报价表",
		SheetID:      20,
		SheetName:    "询价表",
		HasUniver:    true,
		CellData:     rawCellData,
	}
	grid, links, merges, maxRow, _ := parseQuoteSheetGridFromRaw(src)
	headerRow, _, colMap := detectQuoteHeaderAndColumns(grid, maxRow, -1, model.TradeQuoteSheetColumnMap{})
	meta := quoteSheetSourceMeta{
		bindingID: 1, bindingLabel: "测试报价表", workbookID: 10, sheetID: 20,
		supplierCurrency: "CNY", salesCurrency: "USD", defaultYear: 2026,
	}
	indexed := extractQuoteSheetRows(grid, links, merges, maxRow, headerRow, colMap, meta)
	if len(indexed) != 2 {
		t.Fatalf("expected 2 rows, got %d", len(indexed))
	}
	if indexed[0].match.SupplierLink != "https://www.goofish.com/item?id=12345" {
		t.Fatalf("expected extracted Univer hyperlink, got %q", indexed[0].match.SupplierLink)
	}
	if indexed[1].match.SupplierLink != "" {
		t.Fatalf("expected javascript: XSS hyperlink to be stripped, got %q", indexed[1].match.SupplierLink)
	}

	// 2. Verify Append-Only Auto-Grow (existing rowCount=3 -> grows automatically to 200+, row 1 & 2 untouched!)
	worksheet := map[string]any{
		"rowCount":    3,
		"columnCount": 14,
		"cellData":    cellDataMap,
	}
	binding := &model.TradeQuoteSheetBinding{
		ID:               1,
		HeaderRow:        -1,
		SupplierCurrency: "CNY",
		SalesCurrency:    "USD",
	}
	syncedRows, err := appendQuotesToUniverWorksheet(worksheet, binding, []quoteSheetAppendEntry{
		{
			Quote: model.TradeSupplierQuote{
				ID:              501,
				SKU:             "NEW-SKU-888",
				SupplierName:    "淘宝精选工控店",
				SupplierLink:    "https://item.taobao.com/item.htm?id=998877",
				Currency:        "CNY",
				UnitPrice:       6800,
				QuoteCurrency:   "USD",
				ExchangeRate:    7.2,
				MarkupPercent:   26.84,
				QuotedUnitPrice: 1197.92,
				ProfitUnitCNY:   1825.02,
				ProfitTotalCNY:  3650.04,
				WeightKG:        2.5,
				LeadTimeDays:    5,
				RoundNo:         2,
				AdjustMode:      model.TradeQuoteAdjustSupplierBargainKeepPrice,
				Notes:           "砍价成功",
			},
			ItemQuantity: 2,
			OrderNo:      "FT-20261221-000153",
			CustomerName: "Acme Corp",
		},
	}, mustParseTestDate("2026-12-21"))
	if err != nil {
		t.Fatalf("appendQuotesToUniverWorksheet error: %v", err)
	}
	// Existing rows were 0, 1, 2 -> new row must be index 3 (display row 4)
	if syncedRows[501] != 4 {
		t.Fatalf("expected appended display row 4, got %d", syncedRows[501])
	}
	// rowCount must have expanded well beyond 3
	if rc, ok := worksheet["rowCount"].(int); !ok || rc < 200 {
		t.Fatalf("expected rowCount auto-expanded >= 200, got %#v", worksheet["rowCount"])
	}
	// Existing row 1 must be 100% untouched
	afterCD := worksheet["cellData"].(map[string]any)
	row1 := afterCD["1"].(map[string]any)
	if row1["6"].(map[string]any)["v"] != 7500 {
		t.Fatalf("existing historical row 1 was modified: %#v", row1)
	}
	// Newly appended row 3 must have clickable Univer hyperlink + live profit formula + cached value
	row3 := afterCD["3"].(map[string]any)
	supCell := row3["11"].(map[string]any)
	if hl := extractCellHyperlink(supCell); hl == nil || hl.URL != "https://item.taobao.com/item.htm?id=998877" {
		t.Fatalf("expected native Univer hyperlink on appended row, got %#v", supCell)
	}
	profitCell := row3["13"].(map[string]any)
	if profitCell["f"] != "=ROUND((E4*7.2-G4)*D4,2)" {
		t.Fatalf("unexpected live profit formula: %#v", profitCell["f"])
	}
	if profitCell["v"] != 3650.04 {
		t.Fatalf("unexpected cached profit value: %#v", profitCell["v"])
	}
}

func TestQuoteSheetAntiDumpAndSalesSpecificSKUCostReference(t *testing.T) {
	rows := []quoteSheetIndexedRow{
		{
			match: model.TradeQuoteSheetMatch{
				WorkbookID:       57,
				WorkbookName:     "博睿凯总表",
				SheetID:          307,
				SheetName:        "询价表",
				RowNumber:        15,
				SKU:              "MDS-B-V2-2020",
				SupplierPrice:    4150,
				SupplierCurrency: "CNY",
				SalesPrice:       890,
				SalesCurrency:    "USD",
				SupplierName:     "鑫达工控",
				SupplierLink:     "https://item.taobao.com/item.htm?id=1",
				CustomerName:     "德国Klaus",
				Notes:            "秘密底价备注",
				Profit:           "2258",
				WeightKG:         "3.2",
			},
			skuLower:      "mds-b-v2-2020",
			skuNorm:       "MDSBV22020",
			supplierLower: "鑫达工控",
			notesLower:    "秘密底价备注",
			customerLower: "德国klaus",
			dateSortKey:   "2026-08-04",
		},
	}

	// 1. Procurement cannot browse empty or 2-char queries and NEVER sees master workbook/sheet IDs
	procScope, _ := resolveQuoteSheetAccessScope(model.TradeAccessProfile{CanViewSupplierPricing: true})
	emptyMatches, _, _ := searchQuoteSheetIndexedRows(rows, "", "", 0, "newest", 50, procScope)
	if len(emptyMatches) != 0 {
		t.Fatalf("procurement must not dump full sheet with empty query, got %d", len(emptyMatches))
	}
	shortMatches, _, _ := searchQuoteSheetIndexedRows(rows, "MD", "", 0, "newest", 50, procScope)
	if len(shortMatches) != 0 {
		t.Fatalf("procurement must not dump with <3 char query, got %d", len(shortMatches))
	}
	skuMatches, _, _ := searchQuoteSheetIndexedRows(rows, "MDS-B-V2", "", 0, "newest", 50, procScope)
	if len(skuMatches) != 1 {
		t.Fatalf("procurement targeted SKU lookup failed, got %d", len(skuMatches))
	}
	if skuMatches[0].WorkbookID != 0 || skuMatches[0].SheetID != 0 || skuMatches[0].SheetName != "" {
		t.Fatalf("procurement leaked master sheet identifiers: %+v", skuMatches[0])
	}
	if skuMatches[0].SupplierLink != "https://item.taobao.com/item.htm?id=1" {
		t.Fatalf("procurement should keep clickable supplier link, got %q", skuMatches[0].SupplierLink)
	}

	// 2. Salesperson searching a SPECIFIC SKU sees ONLY callable selling price & weight,
	//    and STRICTLY NEVER sees supplier cost, exchange rate, profit, supplier name/website/link,
	//    master sheet, customer name, or notes — even if allowSalesCostRef is set true on scope!
	salesScope, _ := resolveQuoteSheetAccessScope(model.TradeAccessProfile{CanViewCustomerPricing: true})
	salesScope.allowSalesCostRef = true
	if m, _, _ := searchQuoteSheetIndexedRows(rows, "", "", 0, "newest", 50, salesScope); len(m) != 0 {
		t.Fatalf("salesperson must not dump full sheet with empty query, got %d", len(m))
	}
	if m, _, _ := searchQuoteSheetIndexedRows(rows, "鑫达工控", "", 0, "newest", 50, salesScope); len(m) != 0 {
		t.Fatalf("salesperson must not search by supplier name, got %d", len(m))
	}
	sMatches, sSups, _ := searchQuoteSheetIndexedRows(rows, "MDS-B-V2-2020", "", 0, "newest", 50, salesScope)
	if len(sMatches) != 1 || len(sSups) != 0 {
		t.Fatalf("expected 1 sales specific SKU match and 0 suppliers, got len=%d sups=%v", len(sMatches), sSups)
	}
	got := sMatches[0]
	if got.SalesPrice != 890 || got.WeightKG != "3.2" {
		t.Fatalf("expected sales SKU lookup to see callable sales price + weight, got %+v", got)
	}
	if got.SupplierPrice != 0 || got.SupplierName != "" || got.SupplierWebsiteName != "" || got.SupplierLink != "" || got.ExchangeRate != "" || got.Profit != "" || got.CustomerName != "" || got.Notes != "" || got.WorkbookID != 0 || got.SheetID != 0 {
		t.Fatalf("sales SKU lookup leaked restricted cost/supplier fields: %+v", got)
	}
}

func TestComputeSupplierQuotePricing_AllFourBargainScenarios(t *testing.T) {
	cfg := model.TradePricingConfig{
		DefaultUSDCNYRate:    7.20,
		DefaultMarkupPercent: 15,
		MonthlyExchangeRates: map[string]map[string]float64{
			"2026-12": {"USD": 7.20, "EUR": 7.80},
		},
		AllowSalesSKULookup: true,
	}

	// Round 1 (Initial): 7500 CNY / 7.20 * 1.15 = 1197.92 USD
	r1, err := ComputeSupplierQuotePricing(SupplierQuotePricingInput{
		CostCurrency:  "CNY",
		CostUnitPrice: 7500,
		QuoteCurrency: "USD",
		MarkupPercent: 15,
		Quantity:      2,
		AdjustMode:    model.TradeQuoteAdjustInitial,
		PricingConfig: cfg,
		Month:         "2026-12",
	})
	if err != nil {
		t.Fatalf("round 1 error: %v", err)
	}
	if r1.QuotedUnitPrice != 1197.92 || r1.ExchangeRate != 7.2 || r1.ProfitUnitCNY != 1125.02 || r1.ProfitTotalCNY != 2250.04 {
		t.Fatalf("unexpected round 1 result: %+v", r1)
	}
	parentQuote := &model.TradeSupplierQuote{
		Currency:        r1.CostCurrency,
		UnitPrice:       7500,
		QuoteCurrency:   r1.QuoteCurrency,
		ExchangeRate:    r1.ExchangeRate,
		MarkupPercent:   r1.MarkupPercent,
		QuotedUnitPrice: r1.QuotedUnitPrice,
	}

	// Scenario 1: Supplier bargained 7500 -> 6800, KEEP quoted price $1,197.92 -> extra +700 CNY/unit profit!
	s1, err := ComputeSupplierQuotePricing(SupplierQuotePricingInput{
		CostCurrency:  "CNY",
		CostUnitPrice: 6800,
		QuoteCurrency: "USD",
		Quantity:      2,
		AdjustMode:    model.TradeQuoteAdjustSupplierBargainKeepPrice,
		ParentQuote:   parentQuote,
		PricingConfig: cfg,
		Month:         "2026-12",
	})
	if err != nil {
		t.Fatalf("scenario 1 error: %v", err)
	}
	if s1.QuotedUnitPrice != 1197.92 || s1.ProfitUnitCNY != 1825.02 || s1.ProfitTotalCNY != 3650.04 || s1.MarkupPercent != 26.84 {
		t.Fatalf("unexpected scenario 1 result: %+v", s1)
	}

	// Scenario 2: Customer thinks it's expensive; supplier stays 7500, cut margin 15% -> 8% -> $1,125.00
	s2, err := ComputeSupplierQuotePricing(SupplierQuotePricingInput{
		CostCurrency:  "CNY",
		CostUnitPrice: 7500,
		QuoteCurrency: "USD",
		MarkupPercent: 8,
		Quantity:      2,
		AdjustMode:    model.TradeQuoteAdjustCutMarginOnly,
		ParentQuote:   parentQuote,
		PricingConfig: cfg,
		Month:         "2026-12",
	})
	if err != nil {
		t.Fatalf("scenario 2 error: %v", err)
	}
	if s2.QuotedUnitPrice != 1125 || s2.ProfitUnitCNY != 600 || s2.ProfitTotalCNY != 1200 {
		t.Fatalf("unexpected scenario 2 result: %+v", s2)
	}

	// Scenario 3: Customer thinks it's expensive; bargain supplier 7500 -> 6800, KEEP 15% margin -> $1,086.11
	s3, err := ComputeSupplierQuotePricing(SupplierQuotePricingInput{
		CostCurrency:  "CNY",
		CostUnitPrice: 6800,
		QuoteCurrency: "USD",
		Quantity:      2,
		AdjustMode:    model.TradeQuoteAdjustSupplierBargainKeepMargin,
		ParentQuote:   parentQuote,
		PricingConfig: cfg,
		Month:         "2026-12",
	})
	if err != nil {
		t.Fatalf("scenario 3 error: %v", err)
	}
	if s3.QuotedUnitPrice != 1086.11 || s3.MarkupPercent != 15 || s3.ProfitUnitCNY != 1019.99 {
		t.Fatalf("unexpected scenario 3 result: %+v", s3)
	}

	// Scenario 4: Large gap — bargain supplier 7500 -> 6800 AND cut margin 15% -> 10% -> $1,038.89
	s4, err := ComputeSupplierQuotePricing(SupplierQuotePricingInput{
		CostCurrency:  "CNY",
		CostUnitPrice: 6800,
		QuoteCurrency: "USD",
		MarkupPercent: 10,
		Quantity:      2,
		AdjustMode:    model.TradeQuoteAdjustBothCut,
		ParentQuote:   parentQuote,
		PricingConfig: cfg,
		Month:         "2026-12",
	})
	if err != nil {
		t.Fatalf("scenario 4 error: %v", err)
	}
	if s4.QuotedUnitPrice != 1038.89 || s4.MarkupPercent != 10 || s4.ProfitUnitCNY != 680.01 {
		t.Fatalf("unexpected scenario 4 result: %+v", s4)
	}

	// CNY -> CNY direct quote (rate=1, +15%)
	cnyRes, err := ComputeSupplierQuotePricing(SupplierQuotePricingInput{
		CostCurrency:  "CNY",
		CostUnitPrice: 7500,
		QuoteCurrency: "CNY",
		MarkupPercent: 15,
		Quantity:      1,
		AdjustMode:    model.TradeQuoteAdjustInitial,
		PricingConfig: cfg,
		Month:         "2026-12",
	})
	if err != nil {
		t.Fatalf("CNY->CNY error: %v", err)
	}
	if cnyRes.ExchangeRate != 1 || cnyRes.QuotedUnitPrice != 8625 || cnyRes.ProfitUnitCNY != 1125 {
		t.Fatalf("unexpected CNY->CNY result: %+v", cnyRes)
	}
}

func mustParseTestDate(s string) (res time.Time) {
	res, _ = time.Parse("2006-01-02", s)
	return res
}
