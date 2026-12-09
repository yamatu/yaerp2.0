package service

import (
	"strings"
	"testing"
)

func TestSummarizeToolArgs(t *testing.T) {
	got := summarizeToolArgs("batch_update_cells", map[string]any{
		"sheet_id": 12,
		"updates":  []any{map[string]any{"row": 0}, map[string]any{"row": 1}},
	})
	if !strings.Contains(got, "修改 2 个单元格") || !strings.Contains(got, "表 #12") {
		t.Fatalf("unexpected batch_update_cells summary: %q", got)
	}

	gotFormula := summarizeToolArgs("run_sheet_formulas", map[string]any{
		"column_key": "total_price",
		"start_row":  0,
		"end_row":    9,
	})
	if !strings.Contains(gotFormula, "列 total_price") || !strings.Contains(gotFormula, "第 2-11 行") {
		t.Fatalf("unexpected run_sheet_formulas summary: %q", gotFormula)
	}

	gotSearch := summarizeToolArgs("search_sheet_content", map[string]any{
		"query": "SKU-900",
	})
	if !strings.Contains(gotSearch, "SKU-900") {
		t.Fatalf("unexpected search summary: %q", gotSearch)
	}
}

func TestUpsertChatToolTraceTransitionsRunningToSuccess(t *testing.T) {
	traces := upsertChatToolTrace(nil, ChatToolTrace{
		ID:          "call_1",
		Name:        "batch_update_cells",
		Label:       "修改单元格",
		Status:      "running",
		ArgsPreview: "修改 5 个单元格",
	})
	if len(traces) != 1 || traces[0].Status != "running" {
		t.Fatalf("expected 1 running trace, got %+v", traces)
	}

	traces = upsertChatToolTrace(traces, ChatToolTrace{
		ID:          "call_1",
		Name:        "batch_update_cells",
		Label:       "修改单元格",
		Status:      "success",
		ArgsPreview: "修改 5 个单元格",
		DurationMs:  88,
		Summary:     "已写入 5 个单元格",
	})
	if len(traces) != 1 {
		t.Fatalf("expected in-place update without duplicate trace, got %d", len(traces))
	}
	if traces[0].Status != "success" || traces[0].DurationMs != 88 {
		t.Fatalf("expected completed trace with duration 88ms, got %+v", traces[0])
	}
}
