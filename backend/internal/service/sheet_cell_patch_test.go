package service

import (
	"encoding/json"
	"strconv"
	"testing"
)

func TestSheetStructureRevisionFastScanner(t *testing.T) {
	cases := []struct {
		name   string
		config string
		want   int64
	}{
		{name: "empty", config: ``, want: 0},
		{name: "no revision", config: `{"univerSheetData":{"cellData":{"1":{"0":{"v":"hello"}}}}}`, want: 0},
		{name: "top level before sheet data", config: `{"structureRevision":7,"univerSheetData":{"cellData":{"1":{"0":{"v":"x"}}}}}`, want: 7},
		{name: "top level after sheet data", config: `{"univerSheetData":{"cellData":{"1":{"0":{"v":"{\"structureRevision\":999}"}}}},"structureRevision":12}`, want: 12},
		{name: "nested string only must not match", config: `{"univerSheetData":{"cellData":{"1":{"0":{"v":"\"structureRevision\":88"}}}}}`, want: 0},
		{name: "negative clamps to zero", config: `{"structureRevision":-3}`, want: 0},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := SheetStructureRevision(json.RawMessage(tc.config)); got != tc.want {
				t.Fatalf("SheetStructureRevision() = %d, want %d", got, tc.want)
			}
		})
	}
}

func TestApplyRawCellPatchesToConfigPatchesTouchedRowsAndStylesOnly(t *testing.T) {
	// Build a 3000-row snapshot with hyperlinks to confirm untouched rows survive intact.
	cells := make(map[string]map[string]any, 3000)
	for r := 0; r < 3000; r++ {
		cells[strconv.Itoa(r)] = map[string]any{
			"0": map[string]any{"v": r, "t": 2},
			"1": map[string]any{
				"p": map[string]any{
					"id": "d",
					"body": map[string]any{
						"dataStream": "链接\r\n",
						"customRanges": []any{
							map[string]any{"rangeId": "r" + strconv.Itoa(r), "rangeType": 0, "startIndex": 0, "endIndex": 1, "properties": map[string]any{"url": "https://example.com/item/" + strconv.Itoa(r)}},
						},
					},
				},
			},
		}
	}
	baseConfig, err := json.Marshal(map[string]any{
		"structureRevision": 4,
		"univerStyles":      map[string]any{"s1": map[string]any{"bl": 1}},
		"univerSheetData": map[string]any{
			"id":          "sheet-1",
			"rowCount":    3000,
			"columnCount": 5,
			"cellData":    cells,
		},
	})
	if err != nil {
		t.Fatalf("marshal base config: %v", err)
	}

	patched, mutated, err := ApplyRawCellPatchesToConfig(
		baseConfig,
		map[string]map[string]json.RawMessage{
			"1500": {
				"0": json.RawMessage(`{"v":9999,"t":2,"s":"s2"}`),
				"1": json.RawMessage(`null`),
			},
			"3005": {
				"6": json.RawMessage(`{"v":"new-tail","t":1}`),
			},
		},
		map[string]json.RawMessage{
			"s2": json.RawMessage(`{"n":{"pattern":"¥#,##0.00"}}`),
		},
	)
	if err != nil {
		t.Fatalf("ApplyRawCellPatchesToConfig failed: %v", err)
	}
	if !mutated {
		t.Fatalf("expected mutated=true")
	}
	if got := SheetStructureRevision(patched); got != 4 {
		t.Fatalf("structureRevision lost: got %d, want 4", got)
	}

	var parsed struct {
		Styles map[string]map[string]any `json:"univerStyles"`
		Sheet  struct {
			RowCount    int                                  `json:"rowCount"`
			ColumnCount int                                  `json:"columnCount"`
			CellData    map[string]map[string]map[string]any `json:"cellData"`
		} `json:"univerSheetData"`
	}
	if err := json.Unmarshal(patched, &parsed); err != nil {
		t.Fatalf("unmarshal patched config: %v", err)
	}
	if parsed.Sheet.RowCount != 3006 || parsed.Sheet.ColumnCount != 7 {
		t.Fatalf("expected expanded bounds 3006x7, got %dx%d", parsed.Sheet.RowCount, parsed.Sheet.ColumnCount)
	}
	if parsed.Sheet.CellData["1500"]["0"]["v"] != float64(9999) || parsed.Sheet.CellData["1500"]["0"]["s"] != "s2" {
		t.Fatalf("patched cell 1500:0 mismatch: %#v", parsed.Sheet.CellData["1500"]["0"])
	}
	if _, stillExists := parsed.Sheet.CellData["1500"]["1"]; stillExists {
		t.Fatalf("expected 1500:1 to be deleted via null patch")
	}
	if parsed.Sheet.CellData["2999"]["0"]["v"] != float64(2999) {
		t.Fatalf("untouched row 2999 corrupted")
	}
	if parsed.Sheet.CellData["3005"]["6"]["v"] != "new-tail" {
		t.Fatalf("new row 3005:6 missing")
	}
	if parsed.Styles["s1"]["bl"] != float64(1) || parsed.Styles["s2"] == nil {
		t.Fatalf("styles merge failed: %#v", parsed.Styles)
	}

	// Re-applying identical patch must report mutated=false.
	_, mutatedAgain, err := ApplyRawCellPatchesToConfig(
		patched,
		map[string]map[string]json.RawMessage{
			"1500": {"0": json.RawMessage(`{"v":9999,"t":2,"s":"s2"}`)},
		},
		map[string]json.RawMessage{"s2": json.RawMessage(`{"n":{"pattern":"¥#,##0.00"}}`)},
	)
	if err != nil || mutatedAgain {
		t.Fatalf("expected no-op on identical patch, got mutated=%v err=%v", mutatedAgain, err)
	}
}
