package handler

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strconv"
	"testing"
	"time"

	"yaerp/internal/model"
	"yaerp/pkg/response"
)

func buildLargeConfigBytes(rows int) json.RawMessage {
	cells := make(map[string]map[string]any, rows)
	for r := 0; r < rows; r++ {
		cells[strconv.Itoa(r)] = map[string]any{
			"0": map[string]any{"v": fmt.Sprintf("SKU-%05d", r), "t": 1},
			"1": map[string]any{"v": fmt.Sprintf("https://item.taobao.com/item.htm?id=%d&spm=a21n57.1&skuId=%d", 900000+r, r*13), "t": 1},
			"2": map[string]any{"v": float64(r) * 1.25, "t": 2},
		}
	}
	raw, _ := json.Marshal(map[string]any{
		"structureRevision": 3,
		"univerSheetData": map[string]any{
			"id":       "s-1",
			"rowCount": rows,
			"cellData": cells,
		},
	})
	return raw
}

func TestMarshalSheetOKFastProducesValidEquivalentJSON(t *testing.T) {
	cfg := buildLargeConfigBytes(200)
	sheet := &model.Sheet{
		ID:         773,
		WorkbookID: 488,
		Name:       "采购明细",
		SortOrder:  0,
		Columns:    json.RawMessage(`[{"key":"col_1","name":"型号"}]`),
		Frozen:     json.RawMessage(`{"row":1,"col":0}`),
		Config:     cfg,
		CreatedAt:  time.Date(2026, 12, 24, 0, 0, 0, 0, time.UTC),
		UpdatedAt:  time.Date(2026, 12, 24, 1, 0, 0, 0, time.UTC),
	}

	fastBytes, ok := marshalSheetOKFast(sheet)
	if !ok {
		t.Fatalf("expected marshalSheetOKFast ok=true")
	}
	if !json.Valid(fastBytes) {
		t.Fatalf("marshalSheetOKFast produced invalid JSON")
	}

	var decoded struct {
		Code    int         `json:"code"`
		Message string      `json:"message"`
		Data    model.Sheet `json:"data"`
	}
	if err := json.Unmarshal(fastBytes, &decoded); err != nil {
		t.Fatalf("unmarshal fast response: %v", err)
	}
	if decoded.Code != 0 || decoded.Message != "success" || decoded.Data.ID != 773 || decoded.Data.Name != "采购明细" {
		t.Fatalf("unexpected decoded envelope: %+v", decoded)
	}
	if !jsonRawEqual(decoded.Data.Config, cfg) {
		t.Fatalf("decoded config mismatch")
	}
}

func BenchmarkSheetHandler_MarshalSheetOK_5000Rows(b *testing.B) {
	cfg := buildLargeConfigBytes(5000)
	sheet := &model.Sheet{
		ID:         773,
		WorkbookID: 488,
		Name:       "采购明细5000行",
		Columns:    json.RawMessage(`[{"key":"col_1","name":"型号"}]`),
		Frozen:     json.RawMessage(`{"row":1,"col":0}`),
		Config:     cfg,
	}

	b.Run("OptimizedFastSplice", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			payload, ok := marshalSheetOKFast(sheet)
			if !ok || len(payload) == 0 {
				b.Fatalf("fast splice failed")
			}
		}
	})
	b.Run("LegacyJSONMarshal", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			payload, err := json.Marshal(response.Response{
				Code:    0,
				Message: "success",
				Data:    sheet,
			})
			if err != nil || len(payload) == 0 {
				b.Fatalf("json.Marshal failed: %v", err)
			}
		}
	})
}

func BenchmarkSheetHandler_JSONRawEqual_5000Rows(b *testing.B) {
	compact := buildLargeConfigBytes(5000)
	// Simulate PostgreSQL jsonb spacing after ':' and ','
	pgSpaced := bytes.ReplaceAll(bytes.ReplaceAll(compact, []byte(`":`), []byte(`": `)), []byte(`,"`), []byte(`, "`))

	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if !jsonRawEqual(compact, pgSpaced) {
			b.Fatalf("expected equal JSON")
		}
	}
}
