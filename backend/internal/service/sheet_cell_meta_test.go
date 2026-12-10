package service

import (
	"encoding/json"
	"testing"

	"github.com/xuri/excelize/v2"
	"yaerp/internal/model"
)

func TestExtractSnapshotCellMetaIndexReadsHyperlinksAndFormats(t *testing.T) {
	columns := []sheetColumnPayload{
		{Key: "amount", Name: "金额", Type: "currency"},
		{Key: "link", Name: "链接", Type: "text"},
		{Key: "formula_link", Name: "公式链接", Type: "text"},
	}

	linkDoc := buildUniverHyperlinkDocument("查看官网", "https://example.com/quote", "报价页")
	docJSON, err := json.Marshal(linkDoc)
	if err != nil {
		t.Fatalf("marshal link doc: %v", err)
	}

	config := json.RawMessage(`{
		"univerStyles": {
			"s_cny": {"n": {"pattern": "¥#,##0.00"}, "bl": 1, "bg": {"rgb": "#EEF4FA"}}
		},
		"univerSheetData": {
			"cellData": {
				"0": {"0": {"v": "金额"}, "1": {"v": "链接"}, "2": {"v": "公式链接"}},
				"1": {
					"0": {"v": 1234.56, "t": 2, "s": "s_cny"},
					"1": {"p": ` + string(docJSON) + `, "v": "查看官网", "t": 1},
					"2": {"f": "=HYPERLINK(\"https://erp.example.com/1\",\"打开订单\")", "v": "打开订单"}
				}
			}
		}
	}`)

	idx := extractSnapshotCellMetaIndex(config, columns)

	amtFmt := idx.format(0, "amount")
	if amtFmt == nil || amtFmt.NumberFormat != "¥#,##0.00" || !amtFmt.Bold || amtFmt.BackgroundColor != "#EEF4FA" {
		t.Fatalf("unexpected amount format meta: %#v", amtFmt)
	}

	link := idx.hyperlink(0, "link")
	if link == nil || link.URL != "https://example.com/quote" || link.Text != "查看官网" || link.Tooltip != "报价页" {
		t.Fatalf("unexpected rich-text hyperlink: %#v", link)
	}

	formulaLink := idx.hyperlink(0, "formula_link")
	if formulaLink == nil || formulaLink.URL != "https://erp.example.com/1" || formulaLink.Text != "打开订单" {
		t.Fatalf("unexpected formula hyperlink: %#v", formulaLink)
	}
}

func TestSanitizeAgentCellValueFixesLeadingEqualsNumbersAndKeepsRealFormulas(t *testing.T) {
	cases := []struct {
		name         string
		raw          any
		isFormulaCol bool
		wantVal      any
		wantNF       string
		wantURL      string
	}{
		{
			name:    "currency with leading equals",
			raw:     "=¥1,234.56",
			wantVal: 1234.56,
			wantNF:  "¥#,##0.00;-¥#,##0.00",
		},
		{
			name:    "usd with leading equals",
			raw:     "=$99.50",
			wantVal: 99.5,
			wantNF:  "$#,##0.00;-$#,##0.00",
		},
		{
			name:    "thousands with leading equals",
			raw:     "=12,345.67",
			wantVal: 12345.67,
			wantNF:  "#,##0.00",
		},
		{
			name:    "percentage with leading equals",
			raw:     "=45.60%",
			wantVal: 0.456,
			wantNF:  "0.00%",
		},
		{
			name:    "bare number with leading equals on non-formula column",
			raw:     "=1234.56",
			wantVal: 1234.56,
		},
		{
			name:    "excel csv leading-zero escape",
			raw:     `="00123"`,
			wantVal: "00123",
			wantNF:  "@",
		},
		{
			name:    "real arithmetic formula preserved",
			raw:     "=A2*2",
			wantVal: "=A2*2",
		},
		{
			name:    "real sum formula preserved",
			raw:     "=SUM(B2:B10)",
			wantVal: "=SUM(B2:B10)",
		},
		{
			name:    "real numeric expression preserved",
			raw:     "=100+200",
			wantVal: "=100+200",
		},
		{
			name:    "structured hyperlink object",
			raw:     map[string]any{"text": "报价单", "url": "https://example.com/q"},
			wantVal: "报价单",
			wantURL: "https://example.com/q",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := sanitizeAgentCellValue(tc.raw, tc.isFormulaCol)
			if got.Value != tc.wantVal {
				t.Fatalf("Value = %#v (%T), want %#v (%T)", got.Value, got.Value, tc.wantVal, tc.wantVal)
			}
			if got.NumberFormat != tc.wantNF {
				t.Fatalf("NumberFormat = %q, want %q", got.NumberFormat, tc.wantNF)
			}
			if tc.wantURL != "" {
				if got.Hyperlink == nil || got.Hyperlink.URL != tc.wantURL {
					t.Fatalf("Hyperlink = %#v, want URL %q", got.Hyperlink, tc.wantURL)
				}
			}
		})
	}
}

func TestLooksLikeRealFormulaExpression(t *testing.T) {
	if looksLikeRealFormulaExpression("1234.56") {
		t.Fatal("plain number must not be accepted as a formula expression")
	}
	if looksLikeRealFormulaExpression("=¥1,234.56") {
		t.Fatal("formatted currency with leading = must not be accepted as a formula expression")
	}
	if !looksLikeRealFormulaExpression("={{qty}}*{{price}}") {
		t.Fatal("template arithmetic formula must be accepted")
	}
	if !looksLikeRealFormulaExpression("=SUM(B2:B10)") {
		t.Fatal("Excel SUM formula must be accepted")
	}
}

func TestBuildWorkbookImportPreservesHyperlinkAndSubtotalDoesNotHijackColumnType(t *testing.T) {
	file := excelize.NewFile()
	defer func() { _ = file.Close() }()

	sheetName := file.GetSheetName(0)
	cnyPattern := `"¥"#,##0.00`
	cnyStyle, err := file.NewStyle(&excelize.Style{CustomNumFmt: &cnyPattern})
	if err != nil {
		t.Fatalf("new style: %v", err)
	}

	_ = file.SetCellValue(sheetName, "A1", "客户")
	_ = file.SetCellValue(sheetName, "B1", "金额")
	_ = file.SetCellValue(sheetName, "A2", "美国Lean")
	_ = file.SetCellHyperLink(sheetName, "A2", "https://lean.example.com", "External")
	_ = file.SetCellValue(sheetName, "B2", 1200.5)
	_ = file.SetCellStyle(sheetName, "B2", "B2", cnyStyle)
	_ = file.SetCellValue(sheetName, "A3", "德国客户")
	_ = file.SetCellValue(sheetName, "B3", 800.25)
	_ = file.SetCellStyle(sheetName, "B3", "B3", cnyStyle)
	_ = file.SetCellValue(sheetName, "A4", "合计")
	_ = file.SetCellFormula(sheetName, "B4", "SUM(B2:B3)")
	_ = file.SetCellStyle(sheetName, "B4", "B4", cnyStyle)

	snapshot, err := buildWorkbookImportSheetSnapshot(file, sheetName, 0)
	if err != nil {
		t.Fatalf("buildWorkbookImportSheetSnapshot: %v", err)
	}

	if snapshot.Columns[1].Type != "currency" {
		t.Fatalf("column B type = %q, want currency (single bottom SUM must not hijack numeric column as formula)", snapshot.Columns[1].Type)
	}
	linkCell := snapshot.Worksheet.CellData["1"]["0"]
	link := extractRichTextHyperlink(linkCell.P)
	if link == nil || link.URL != "https://lean.example.com" || link.Text != "美国Lean" {
		t.Fatalf("imported hyperlink = %#v, want https://lean.example.com / 美国Lean", link)
	}
}

func TestPatchSnapshotCellsClearsStaleRichTextWhileKeepingStyle(t *testing.T) {
	columns := json.RawMessage(`[{"key":"name","name":"名称","type":"text"}]`)
	linkDoc, _ := json.Marshal(buildUniverHyperlinkDocument("旧链接", "https://old.example.com", ""))
	config := json.RawMessage(`{
		"univerSheetData": {
			"cellData": {
				"1": {
					"0": {"v": "旧链接", "t": 1, "s": "style_1", "p": ` + string(linkDoc) + `}
				}
			}
		}
	}`)

	nextCfg, changed, err := patchSnapshotCells(config, columns, []model.CellUpdate{
		{SheetID: 1, Row: 0, Col: "name", Value: json.RawMessage(`"新纯文本"`)},
	})
	if err != nil || !changed {
		t.Fatalf("patchSnapshotCells err=%v changed=%v", err, changed)
	}

	var parsed map[string]any
	if err := json.Unmarshal(nextCfg, &parsed); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	ws := parsed["univerSheetData"].(map[string]any)
	cell := ws["cellData"].(map[string]any)["1"].(map[string]any)["0"].(map[string]any)
	if cell["v"] != "新纯文本" {
		t.Fatalf("cell v = %#v, want 新纯文本", cell["v"])
	}
	if _, hasP := cell["p"]; hasP {
		t.Fatalf("stale rich-text p should have been cleared on scalar overwrite: %#v", cell["p"])
	}
	if cell["s"] != "style_1" {
		t.Fatalf("cell style s should be preserved, got %#v", cell["s"])
	}
}

func TestValidateFormulaColumnWriteWithSnapshotToleratesLegacySubtotalColumn(t *testing.T) {
	columns := []sheetColumnPayload{{Key: "sales", Name: "销售额", Type: "formula"}}
	// Rows 1..3 hold plain numbers; row 4 is a bottom SUM subtotal.
	config := json.RawMessage(`{
		"univerSheetData": {
			"cellData": {
				"0": {"0": {"v": "销售额"}},
				"1": {"0": {"v": 100, "t": 2}},
				"2": {"0": {"v": 200, "t": 2}},
				"3": {"0": {"v": 300, "t": 2}},
				"4": {"0": {"f": "=SUM(A2:A4)", "v": 600, "t": 2}}
			}
		}
	}`)
	// Writing a plain number to data row 0 (wsRow 1) must be allowed.
	if err := validateFormulaColumnWriteWithSnapshot(columns, config, 1, 0, "sales", json.RawMessage(`150`), false); err != nil {
		t.Fatalf("expected non-formula data row write to succeed, got %v", err)
	}
	// Writing a plain number directly onto the subtotal formula row (data row 3 = wsRow 4) must still be blocked.
	if err := validateFormulaColumnWriteWithSnapshot(columns, config, 1, 3, "sales", json.RawMessage(`600`), false); err == nil {
		t.Fatal("expected literal overwrite of actual formula row to be rejected")
	}
}
