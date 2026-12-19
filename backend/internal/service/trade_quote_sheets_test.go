package service

import (
	"encoding/json"
	"testing"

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

	grid, merges, maxRow, _ := parseQuoteSheetGridFromRaw(src)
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
	indexed := extractQuoteSheetRows(grid, merges, maxRow, headerRow, colMap, meta)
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
