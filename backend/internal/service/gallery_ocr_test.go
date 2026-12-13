package service

import (
	"slices"
	"strings"
	"testing"
)

func TestExtractIndustrialSKUsAndCompactIndex(t *testing.T) {
	packingListOCR := `
国家: 墨西哥Cristian
No. Part number QTY
1 A660-2005-T506#L14R03 4
2 A90L-0001-0510 2
3 DSQC679 3HAC028357-001 Teach Pendant Touch Screen 1
Siemens 6SL3120-1TE22-4AC0 24VDC 50Hz
Part # 1062540 Phoenix Contact GW EIP/MODBUS 1E/1DB9
Date: 2026-12-13 1920x1080
`
	skus := ExtractIndustrialSKUs(
		[]string{"A660-2005-T506#L14R03", "1062540"},
		packingListOCR,
		"IMG_20261213_CPV10-GE-MP-8.jpg",
	)

	expected := []string{
		"A660-2005-T506#L14R03",
		"1062540",
		"A90L-0001-0510",
		"3HAC028357-001",
		"6SL3120-1TE22-4AC0",
		"DSQC679",
		"CPV10-GE-MP-8",
	}
	for _, want := range expected {
		if !slices.Contains(skus, want) {
			t.Fatalf("expected SKU %q in extracted list %v", want, skus)
		}
	}

	forbidden := []string{"2026-12-13", "20261213", "1920X1080", "24VDC", "50HZ", "IMG_20261213"}
	for _, bad := range forbidden {
		if slices.Contains(skus, bad) {
			t.Fatalf("noise token %q should NOT be extracted: %v", bad, skus)
		}
	}

	compact := BuildSKUCompactIndex(skus, "IMG_20261213_CPV10-GE-MP-8.jpg")
	for _, needle := range []string{"A6602005T506L14R03", "A6602005T506", "L14R03", "6SL31201TE224AC0", "DSQC679", "3HAC028357001", "1062540"} {
		if !strings.Contains(compact, needle) {
			t.Fatalf("expected compact index %q to contain %q", compact, needle)
		}
	}
}

func TestParseVisionOCRJSONHandlesFencedAndPlainOutput(t *testing.T) {
	fenced := "```json\n{\"skus\": [\"6SL3120-1TE22-4AC0\", \"DSQC679\"], \"brand\": \"SIEMENS\", \"summary\": \"西门子伺服模块\", \"full_text\": \"SIEMENS 6SL3120-1TE22-4AC0\"}\n```"
	out := parseVisionOCRJSON(fenced)
	if out.Brand != "SIEMENS" || out.Summary != "西门子伺服模块" || len(out.SKUs) != 2 {
		t.Fatalf("unexpected parsed fenced OCR output: %+v", out)
	}

	plain := "FANUC A90L-0001-0510 COOLING FAN"
	fallback := parseVisionOCRJSON(plain)
	if fallback.FullText != plain {
		t.Fatalf("expected fallback full_text %q, got %q", plain, fallback.FullText)
	}
}
