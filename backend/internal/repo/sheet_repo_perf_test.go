package repo

import (
	"encoding/json"
	"fmt"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/lib/pq"
	"yaerp/internal/model"
)

func TestGroupCellUpdatesByRowDeduplicatesAndSorts(t *testing.T) {
	changes := []model.CellUpdate{
		{SheetID: 2, Row: 5, Col: "B", Value: json.RawMessage(`"second"`)},
		{SheetID: 1, Row: 10, Col: "A", Value: json.RawMessage(`1`)},
		{SheetID: 1, Row: 2, Col: "C", Value: nil},
		{SheetID: 1, Row: 10, Col: "B", Value: json.RawMessage(`"hello"`)},
		{SheetID: 1, Row: 10, Col: "A", Value: json.RawMessage(`99`)}, // overwrites earlier A=1
	}

	grouped, err := groupCellUpdatesByRow(changes)
	if err != nil {
		t.Fatalf("groupCellUpdatesByRow failed: %v", err)
	}
	if len(grouped) != 3 {
		t.Fatalf("got %d grouped rows, want 3", len(grouped))
	}

	if grouped[0].SheetID != 1 || grouped[0].RowIndex != 2 {
		t.Fatalf("row 0 out of order: %+v", grouped[0])
	}
	if grouped[0].Patch != `{"C":null}` {
		t.Fatalf("row 0 patch = %s, want {\"C\":null}", grouped[0].Patch)
	}

	if grouped[1].SheetID != 1 || grouped[1].RowIndex != 10 {
		t.Fatalf("row 1 out of order: %+v", grouped[1])
	}
	var merged map[string]any
	if err := json.Unmarshal([]byte(grouped[1].Patch), &merged); err != nil {
		t.Fatalf("unmarshal row 1 patch: %v", err)
	}
	if merged["A"] != float64(99) || merged["B"] != "hello" {
		t.Fatalf("row 1 patch mismatch: %#v", merged)
	}

	if grouped[2].SheetID != 2 || grouped[2].RowIndex != 5 {
		t.Fatalf("row 2 out of order: %+v", grouped[2])
	}
}

func TestBatchUpdateCellsUsesSingleBulkUnnestPerChunk(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	changes := []model.CellUpdate{
		{SheetID: 7, Row: 3, Col: "sku", Value: json.RawMessage(`"SKU-3"`)},
		{SheetID: 7, Row: 3, Col: "qty", Value: json.RawMessage(`12`)},
		{SheetID: 7, Row: 1, Col: "sku", Value: json.RawMessage(`"SKU-1"`)},
	}

	mock.ExpectBegin()
	mock.ExpectExec("INSERT INTO rows .* FROM UNNEST").
		WithArgs(
			pq.Array([]int64{7, 7}),
			pq.Array([]int64{1, 3}),
			pq.Array([]string{`{"sku":"SKU-1"}`, `{"qty":12,"sku":"SKU-3"}`}),
			int64(42),
		).
		WillReturnResult(sqlmock.NewResult(0, 2))
	mock.ExpectCommit()

	if err := NewSheetRepo(db).BatchUpdateCells(changes, 42); err != nil {
		t.Fatalf("BatchUpdateCells failed: %v", err)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet sqlmock expectations: %v", err)
	}
}

func TestRestoreSheetSnapshotUsesBulkUnnest(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	snap := &model.SheetVersionSnapshot{
		SchemaVersion: 1,
		Sheet: model.SheetVersionSheetSnapshot{
			Name:      "S",
			SortOrder: 0,
			Columns:   json.RawMessage(`[]`),
			Frozen:    json.RawMessage(`{"row":0,"col":0}`),
			Config:    json.RawMessage(`{}`),
		},
		Rows: []model.SheetVersionRowSnapshot{
			{RowIndex: 0, Data: json.RawMessage(`{"a":1}`)},
			{RowIndex: 1, Data: json.RawMessage(`{"a":2}`)},
		},
	}

	mock.ExpectBegin()
	mock.ExpectQuery("SELECT id FROM sheets WHERE id = \\$1 FOR UPDATE").
		WithArgs(int64(9)).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(9))
	mock.ExpectExec("UPDATE sheets").WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec("DELETE FROM rows WHERE sheet_id = \\$1").WithArgs(int64(9)).WillReturnResult(sqlmock.NewResult(0, 2))
	mock.ExpectExec("INSERT INTO rows .* FROM UNNEST").
		WithArgs(int64(9), pq.Array([]int64{0, 1}), pq.Array([]string{`{"a":1}`, `{"a":2}`}), int64(5)).
		WillReturnResult(sqlmock.NewResult(0, 2))
	mock.ExpectCommit()

	if err := NewSheetHistoryRepo(db).RestoreSheetSnapshot(9, 5, snap); err != nil {
		t.Fatalf("RestoreSheetSnapshot failed: %v", err)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet sqlmock expectations: %v", err)
	}
}

func BenchmarkGroupCellUpdatesByRow5000Cells(b *testing.B) {
	changes := make([]model.CellUpdate, 0, 5000)
	for r := 0; r < 500; r++ {
		for c := 0; c < 10; c++ {
			changes = append(changes, model.CellUpdate{
				SheetID: 773,
				Row:     r,
				Col:     fmt.Sprintf("col_%d", c+1),
				Value:   json.RawMessage(fmt.Sprintf(`"val-%d-%d"`, r, c)),
			})
		}
	}
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		grouped, err := groupCellUpdatesByRow(changes)
		if err != nil || len(grouped) != 500 {
			b.Fatalf("unexpected result: len=%d err=%v", len(grouped), err)
		}
	}
}
