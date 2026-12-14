package service

import (
	"fmt"
	"testing"

	"github.com/xuri/excelize/v2"
)

func TestWorkbookImportSupportsOver5000Rows(t *testing.T) {
	f := excelize.NewFile()
	defer func() { _ = f.Close() }()
	sheet := f.GetSheetName(0)

	const totalRows = 6200
	_ = f.SetCellValue(sheet, "A1", "型号")
	_ = f.SetCellValue(sheet, "B1", "数量")
	_ = f.SetCellValue(sheet, "C1", "价格")
	for r := 2; r <= totalRows; r++ {
		_ = f.SetCellValue(sheet, fmt.Sprintf("A%d", r), fmt.Sprintf("SKU-%05d", r))
		_ = f.SetCellValue(sheet, fmt.Sprintf("B%d", r), r%20+1)
		_ = f.SetCellValue(sheet, fmt.Sprintf("C%d", r), float64(r)*1.25)
	}

	snap, err := buildWorkbookImportSheetSnapshot(f, sheet, 0)
	if err != nil {
		t.Fatalf("expected 6200-row XLSX import to succeed, got error: %v", err)
	}
	if snap.RowCount != totalRows {
		t.Fatalf("RowCount = %d, want %d", snap.RowCount, totalRows)
	}
	lastRow := snap.Worksheet.CellData[fmt.Sprintf("%d", totalRows-1)]
	if lastRow == nil || fmt.Sprint(lastRow["0"].Value) != fmt.Sprintf("SKU-%05d", totalRows) {
		t.Fatalf("missing last row cell data: %+v", lastRow)
	}
}

func TestWorkbookImportTrimsGhostDimensionRows(t *testing.T) {
	f := excelize.NewFile()
	defer func() { _ = f.Close() }()
	sheet := f.GetSheetName(0)

	_ = f.SetCellValue(sheet, "A1", "客户")
	_ = f.SetCellValue(sheet, "B1", "型号")
	_ = f.SetCellValue(sheet, "A2", "墨西哥Cristian")
	_ = f.SetCellValue(sheet, "B2", "A660-2005-T506")
	// Simulate Excel/WPS whole-column formatting writing a 1,048,576-row dimension
	_ = f.SetSheetDimension(sheet, "A1:Z1048576")

	snap, err := buildWorkbookImportSheetSnapshot(f, sheet, 0)
	if err != nil {
		t.Fatalf("expected ghost-dimension XLSX import to succeed, got error: %v", err)
	}
	if snap.RowCount > 10 {
		t.Fatalf("expected ghost trailing rows to be trimmed, got RowCount=%d", snap.RowCount)
	}
}
