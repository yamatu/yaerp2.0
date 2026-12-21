package service

import (
	"testing"

	"github.com/xuri/excelize/v2"

	"yaerp/internal/model"
)

func TestBuildOrderPackingExcelSheetUsesEffectiveOrderQty(t *testing.T) {
	f := excelize.NewFile()
	defer f.Close()

	order := &model.TradeOrder{
		OrderNo:            "FT-20261217-000142",
		CustomerName:       "泰国Suchanan",
		DestinationCountry: "",
		Items: []model.TradeOrderItem{
			{SKU: "CJ1W-NC433", ProductName: "CJ1W-NC433", Quantity: 4, PackedQuantity: 1, CancelledQuantity: 0},
			{SKU: "R88A-CR1A020CF", ProductName: "R88A-CR1A020CF", Quantity: 5, PackedQuantity: 1, CancelledQuantity: 2},
			{SKU: "CANCELLED-SKU", ProductName: "CANCELLED-SKU", Quantity: 2, PackedQuantity: 0, CancelledQuantity: 2},
		},
	}

	sheets, err := buildOrderPackingExcelSheet(f, order)
	if err != nil {
		t.Fatalf("buildOrderPackingExcelSheet error: %v", err)
	}
	if len(sheets) != 1 || sheets[0] != "装箱单" {
		t.Fatalf("unexpected sheets: %v", sheets)
	}

	qty1, _ := f.GetCellValue("装箱单", "D3")
	qty2, _ := f.GetCellValue("装箱单", "D4")
	totalLabel, _ := f.GetCellValue("装箱单", "A5")
	if qty1 != "4" {
		t.Fatalf("expected row 1 qty=4 (ignoring partial packed_quantity=1), got %q", qty1)
	}
	if qty2 != "3" {
		t.Fatalf("expected row 2 qty=3 (5-2 cancelled), got %q", qty2)
	}
	if totalLabel != "Total" {
		t.Fatalf("expected fully cancelled row to be skipped and Total on row 5, got %q", totalLabel)
	}
}
