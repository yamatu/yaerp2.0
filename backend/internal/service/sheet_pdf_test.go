package service

import (
	"path/filepath"
	"strings"
	"testing"
)

func TestParsePDFExportOptionsDefaultsToPortrait(t *testing.T) {
	options, err := ParsePDFExportOptions("", "", "")
	if err != nil {
		t.Fatalf("ParsePDFExportOptions returned an error: %v", err)
	}
	if options.PaperSize != "a4" {
		t.Fatalf("expected default paper size a4, got %q", options.PaperSize)
	}
	if options.Orientation != "portrait" {
		t.Fatalf("expected default portrait orientation, got %q", options.Orientation)
	}
	if !options.FitToWidth {
		t.Fatal("expected fit-to-width to be enabled by default")
	}
}

func TestRenderSheetPDFHTMLUsesCachedFontFileAndRepeatingHeader(t *testing.T) {
	grid := &sheetPDFGrid{
		SheetName:       "明细",
		Rows:            []int{0, 1},
		Columns:         []int{0, 1},
		RowHeights:      map[int]float64{0: 8, 1: 8},
		ColumnWidths:    map[int]float64{0: 30, 1: 30},
		MergeStarts:     map[string]univerExportRange{},
		MergeCovered:    map[string]bool{},
		DefaultFontSize: 12,
		ShowGridlines:   true,
		Cells: map[string]sheetPDFCell{
			"0:0": {Text: "产品"},
			"0:1": {Text: "数量"},
			"1:0": {Text: "A"},
			"1:1": {Text: "10"},
		},
	}
	layout := buildSheetPDFLayoutWithOptions(grid, PDFExportOptions{PaperSize: "a4", Orientation: "portrait", FitToWidth: true})
	htmlDoc := renderSheetPDFHTML(grid, layout)

	if strings.Contains(htmlDoc, "data:font/ttf;base64,") {
		t.Fatalf("expected cached temp font URL instead of inline 22MB base64 font in PDF HTML (len=%d)", len(htmlDoc))
	}
	if !strings.Contains(htmlDoc, "yaerp-sheet-pdf-notosanssc.ttf") {
		t.Fatalf("expected temp font path in PDF HTML")
	}
	if !strings.Contains(htmlDoc, "<thead>") || !strings.Contains(htmlDoc, "<tbody>") {
		t.Fatalf("expected repeating <thead> and <tbody> structure in PDF HTML")
	}
}

func TestPathToFileURLPercentEncodesSpecialCharacters(t *testing.T) {
	target := filepath.Join(t.TempDir(), "font file #1.ttf")
	got := pathToFileURL(target)
	if !strings.HasPrefix(got, "file:///") {
		t.Fatalf("expected file:/// prefix, got %q", got)
	}
	if !strings.Contains(got, "font%20file%20%231.ttf") {
		t.Fatalf("expected percent-encoded path in file URL, got %q", got)
	}
}

func TestRenderSheetPDFHTMLSanitizesFontInjectionAndAddsCSP(t *testing.T) {
	maliciousFont := `Arial'; background-image:url(file:///etc/passwd); "x`
	grid := &sheetPDFGrid{
		SheetName:       `"><script>alert(1)</script>`,
		Rows:            []int{0},
		Columns:         []int{0},
		RowHeights:      map[int]float64{0: 8},
		ColumnWidths:    map[int]float64{0: 30},
		MergeStarts:     map[string]univerExportRange{},
		MergeCovered:    map[string]bool{},
		DefaultFontSize: 12,
		ShowGridlines:   true,
		Cells: map[string]sheetPDFCell{
			"0:0": {
				Text: "<img src=x onerror=alert(1)>",
				Style: &univerStyleData{
					FF: &maliciousFont,
				},
			},
		},
	}
	layout := buildSheetPDFLayoutWithOptions(grid, PDFExportOptions{PaperSize: "a4", Orientation: "portrait", FitToWidth: true})
	htmlDoc := renderSheetPDFHTML(grid, layout)

	if strings.Contains(htmlDoc, "file:///") {
		t.Fatalf("expected no file:// URL in rendered PDF HTML")
	}
	if strings.Contains(htmlDoc, "background-image") || strings.Contains(htmlDoc, "<script>") || strings.Contains(htmlDoc, "<img src=x") {
		t.Fatalf("expected injected font/HTML payload to be stripped or escaped")
	}
	if !strings.Contains(htmlDoc, "Content-Security-Policy") || !strings.Contains(htmlDoc, "default-src 'none'") {
		t.Fatalf("expected strict CSP meta tag in rendered PDF HTML")
	}
}
