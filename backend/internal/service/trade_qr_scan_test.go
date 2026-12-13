package service

import (
	"strings"
	"testing"
)

func TestLabelQRTokenEncryptDecryptAndIsolation(t *testing.T) {
	svc := &TradeService{}
	svc.SetOrdoroSecretKey("super-secret-jwt-key-for-test")

	token, err := svc.SealLabelQRToken(labelQRPayload{
		Version: 1,
		OrderID: 120,
		ItemID:  456,
		SKU:     "A660-2005-T506",
	})
	if err != nil {
		t.Fatalf("SealLabelQRToken error: %v", err)
	}
	if !strings.HasPrefix(token, labelQRTokenPrefix) {
		t.Fatalf("expected prefix %q, got %q", labelQRTokenPrefix, token)
	}
	// Third-party scanners must NEVER see plaintext SKU or order IDs
	if strings.Contains(token, "A660") || strings.Contains(token, "120") || strings.Contains(token, "456") {
		t.Fatalf("ciphertext leaked plaintext: %q", token)
	}

	decoded, err := svc.OpenLabelQRToken(token)
	if err != nil {
		t.Fatalf("OpenLabelQRToken error: %v", err)
	}
	if decoded.OrderID != 120 || decoded.ItemID != 456 || decoded.SKU != "A660-2005-T506" {
		t.Fatalf("unexpected decoded payload: %+v", decoded)
	}

	// Tampered token must fail GCM authentication
	tampered := token[:len(token)-2] + "AA"
	if tampered == token {
		tampered = token[:len(token)-2] + "BB"
	}
	if _, err := svc.OpenLabelQRToken(tampered); err == nil {
		t.Fatalf("expected tampered token to fail verification")
	}

	// Different server secret must fail decryption
	other := &TradeService{}
	other.SetOrdoroSecretKey("completely-different-secret")
	if _, err := other.OpenLabelQRToken(token); err == nil {
		t.Fatalf("expected wrong-key decryption to fail")
	}
}

func TestExtractScanCandidate(t *testing.T) {
	cases := []struct {
		raw        string
		want       string
		wantOrdoro bool
	}{
		{"https://app.ordoro.com/orders/1-1-32390", "1-1-32390", true},
		{"ordoro:1062540", "1062540", true},
		{"FT-20261206-000120", "FT-20261206-000120", false},
		{"  A660-2005-T506 \r\n", "A660-2005-T506", false},
	}
	for _, tc := range cases {
		got, isOrdoro := extractScanCandidate(tc.raw)
		if got != tc.want || isOrdoro != tc.wantOrdoro {
			t.Errorf("extractScanCandidate(%q) = (%q, %v), want (%q, %v)", tc.raw, got, isOrdoro, tc.want, tc.wantOrdoro)
		}
	}
}
