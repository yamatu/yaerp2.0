package service

import (
	"strings"
	"testing"
)

func TestCleanSKUForFilenameHandlesRealProductionSKUs(t *testing.T) {
	cases := []struct {
		raw  string
		want string
	}{
		{"EFC3600-1K50-3P4-MDA-7P-NNNN", "EFC3600-1K50-3P4-MDA-7P-NNNN"},
		{"CIMR-VU4A0004FAA-Sealed", "CIMR-VU4A0004FAA"},
		{"140NOE77100-Schneider Never Used Surplus", "140NOE77100"},
		{"PFXGP4601TAD- Proface - Sealed Surplus", "PFXGP4601TAD"},
		{"CPV10-GE-MP-8", "CPV10-GE-MP-8"},
		{"A660-2005-T506#L14R03", "A660-2005-T506#L14R03"},
		{"FX5U-32MT/ES", "FX5U-32MT-ES"},
		{"整单货款（表格导入）", ""},
		{"历史成交商品-06", ""},
	}
	for _, tc := range cases {
		if got := cleanSKUForFilename(tc.raw); got != tc.want {
			t.Fatalf("cleanSKUForFilename(%q) = %q, want %q", tc.raw, got, tc.want)
		}
	}
}

func TestBuildOrderSKUFilenameAndIdempotency(t *testing.T) {
	first := buildOrderSKUFilename([]string{"EFC3600-1K50-3P4-MDA-7P-NNNN"}, "1000115207.jpg", "image/jpeg")
	second := buildOrderSKUFilename([]string{"EFC3600-1K50-3P4-MDA-7P-NNNN"}, "1000115208.jpg", "image/jpeg")
	if !strings.HasPrefix(first, "EFC3600-1K50-3P4-MDA-7P-NNNN_") || !strings.HasSuffix(first, ".jpg") {
		t.Fatalf("unexpected generated filename: %q", first)
	}
	if first == second {
		t.Fatalf("expected unique random suffix per photo, got identical %q", first)
	}
	if !filenameAlreadyMatchesOrderSKUs(first, []string{"EFC3600-1K50-3P4-MDA-7P-NNNN"}) {
		t.Fatalf("generated filename %q should be detected as already matching SKU", first)
	}
	if filenameAlreadyMatchesOrderSKUs("1000115207.jpg", []string{"EFC3600-1K50-3P4-MDA-7P-NNNN"}) {
		t.Fatal("raw camera filename must not match SKU prefix")
	}
	if filenameAlreadyMatchesOrderSKUs("微信图片_20261125114802_1342_5.jpg", []string{"140NOE77100-Schneider Never Used Surplus"}) {
		t.Fatal("WeChat filename must not match SKU prefix")
	}

	multi := buildOrderSKUFilename([]string{"FPBA-01", "6DR5020-0NN00-5KA0", "FPBA-01"}, "photo.PNG", "image/png")
	if !strings.HasPrefix(multi, "FPBA-01+6DR5020-0NN00-5KA0_") || !strings.HasSuffix(multi, ".png") {
		t.Fatalf("unexpected multi-SKU filename: %q", multi)
	}
	if !filenameAlreadyMatchesOrderSKUs(multi, []string{"FPBA-01", "6DR5020-0NN00-5KA0"}) {
		t.Fatalf("multi-SKU filename %q should match idempotency check", multi)
	}
}
