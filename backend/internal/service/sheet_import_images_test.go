package service

import (
	"archive/zip"
	"bytes"
	"image"
	"image/color"
	"image/png"
	"strings"
	"testing"

	"github.com/xuri/excelize/v2"
)

func makeTestPNG(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, color.RGBA{R: 47, G: 86, B: 126, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("encode png: %v", err)
	}
	return buf.Bytes()
}

func TestWorkbookImportExtractsStandardPictureAndStyles(t *testing.T) {
	f := excelize.NewFile()
	defer f.Close()
	sheet := f.GetSheetName(0)

	_ = f.SetCellValue(sheet, "A1", "型号")
	_ = f.SetCellValue(sheet, "B1", "图片")
	_ = f.SetCellValue(sheet, "A2", "SKU-1001")
	_ = f.SetCellValue(sheet, "A4", "隐藏行")
	_ = f.SetRowVisible(sheet, 4, false)
	_ = f.SetCellValue(sheet, "D1", "隐藏列")
	_ = f.SetColVisible(sheet, "D", false)

	styleID, err := f.NewStyle(&excelize.Style{
		Font:      &excelize.Font{Bold: true, Color: "#1E293B", Size: 12},
		Fill:      excelize.Fill{Type: "pattern", Color: []string{"#E2E8F0"}, Pattern: 1},
		Alignment: &excelize.Alignment{Horizontal: "center", Vertical: "center", WrapText: true},
		Border: []excelize.Border{
			{Type: "bottom", Color: "#334155", Style: 2},
		},
	})
	if err != nil {
		t.Fatalf("new style: %v", err)
	}
	_ = f.SetCellStyle(sheet, "A1", "B1", styleID)

	pngBytes := makeTestPNG(t, 120, 80)
	if err := f.AddPictureFromBytes(sheet, "B2", &excelize.Picture{
		Extension: ".png",
		File:      pngBytes,
		Format:    &excelize.GraphicOptions{},
	}); err != nil {
		t.Fatalf("add picture: %v", err)
	}

	var buf bytes.Buffer
	if err := f.Write(&buf); err != nil {
		t.Fatalf("write xlsx: %v", err)
	}
	raw := buf.Bytes()

	reopened, err := excelize.OpenReader(bytes.NewReader(raw))
	if err != nil {
		t.Fatalf("reopen xlsx: %v", err)
	}
	defer reopened.Close()

	snap, err := buildWorkbookImportSheetSnapshotWithOptions(reopened, sheet, 0, workbookImportOptions{
		RawData: raw,
	})
	if err != nil {
		t.Fatalf("build snapshot: %v", err)
	}
	if snap.ImportedImages != 1 {
		t.Fatalf("expected 1 imported image, got %d", snap.ImportedImages)
	}
	cellB2 := snap.Worksheet.CellData["1"]["1"]
	if cellB2.P == nil {
		t.Fatalf("expected cell B2 to contain Univer image document P")
	}
	if cellB2.T == nil || *cellB2.T != 1 {
		t.Fatalf("expected cell B2 type t=1, got %v", cellB2.T)
	}
	doc, ok := cellB2.P.(map[string]any)
	if !ok {
		t.Fatalf("expected cell B2 P to be map, got %T", cellB2.P)
	}
	drawings, _ := doc["drawings"].(map[string]any)
	if len(drawings) != 1 {
		t.Fatalf("expected 1 drawing inside cell B2 P, got %d", len(drawings))
	}
	if snap.Worksheet.RowData["1"].Height < sheetImportMinImageRowHeight {
		t.Fatalf("expected image row height >= %.1f, got %.1f", sheetImportMinImageRowHeight, snap.Worksheet.RowData["1"].Height)
	}
	if snap.Worksheet.RowData["3"].Hidden != 1 {
		t.Fatalf("expected row 4 hidden flag preserved")
	}
}

func TestWorkbookImportExtractsWPSDispImgCellImages(t *testing.T) {
	f := excelize.NewFile()
	defer f.Close()
	sheet := f.GetSheetName(0)
	_ = f.SetCellValue(sheet, "A1", "商品")
	_ = f.SetCellValue(sheet, "B1", "商品图")
	_ = f.SetCellValue(sheet, "A2", "蓝牙耳机")
	_ = f.SetCellFormula(sheet, "B2", `=DISPIMG("ID_WPS_EARBUD",1)`)

	var baseBuf bytes.Buffer
	if err := f.Write(&baseBuf); err != nil {
		t.Fatalf("write base xlsx: %v", err)
	}

	// Inject xl/cellimages.xml, xl/_rels/cellimages.xml.rels, and xl/media/wps_img1.png
	// into the xlsx archive just as WPS Spreadsheets writes them.
	pngBytes := makeTestPNG(t, 100, 100)
	var patched bytes.Buffer
	zr, err := zip.NewReader(bytes.NewReader(baseBuf.Bytes()), int64(baseBuf.Len()))
	if err != nil {
		t.Fatalf("zip open: %v", err)
	}
	zw := zip.NewWriter(&patched)
	for _, entry := range zr.File {
		rc, err := entry.Open()
		if err != nil {
			t.Fatalf("open entry: %v", err)
		}
		w, err := zw.Create(entry.Name)
		if err != nil {
			rc.Close()
			t.Fatalf("create entry: %v", err)
		}
		var tmp bytes.Buffer
		_, _ = tmp.ReadFrom(rc)
		rc.Close()
		_, _ = w.Write(tmp.Bytes())
	}

	addEntry := func(name string, content []byte) {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatalf("create %s: %v", name, err)
		}
		_, _ = w.Write(content)
	}
	addEntry("xl/media/wps_img1.png", pngBytes)
	addEntry("xl/_rels/cellimages.xml.rels", []byte(`<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/wps_img1.png"/>
</Relationships>`))
	addEntry("xl/cellimages.xml", []byte(`<?xml version="1.0" encoding="UTF-8"?>
<etc:cellImages xmlns:etc="http://www.wps.cn/officeDocument/2017/etCustomData" xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <etc:cellImage>
    <xdr:pic>
      <xdr:nvPicPr><xdr:cNvPr id="1" name="ID_WPS_EARBUD"/></xdr:nvPicPr>
      <xdr:blipFill><a:blip r:embed="rId1"/></xdr:blipFill>
    </xdr:pic>
  </etc:cellImage>
</etc:cellImages>`))
	if err := zw.Close(); err != nil {
		t.Fatalf("close zip: %v", err)
	}

	raw := patched.Bytes()
	reopened, err := excelize.OpenReader(bytes.NewReader(raw))
	if err != nil {
		t.Fatalf("reopen patched xlsx: %v", err)
	}
	defer reopened.Close()

	snap, err := buildWorkbookImportSheetSnapshotWithOptions(reopened, sheet, 0, workbookImportOptions{
		RawData: raw,
	})
	if err != nil {
		t.Fatalf("build wps snapshot: %v", err)
	}
	if snap.ImportedImages != 1 {
		t.Fatalf("expected 1 WPS DISPIMG image imported, got %d", snap.ImportedImages)
	}
	cellB2 := snap.Worksheet.CellData["1"]["1"]
	if strings.Contains(strings.ToUpper(cellB2.Formula), "DISPIMG") {
		t.Fatalf("DISPIMG formula must be cleared to prevent #NAME?, got %q", cellB2.Formula)
	}
	if cellB2.P == nil {
		t.Fatalf("expected Univer image document P in cell B2")
	}
}
