package service

import (
	"testing"

	"yaerp/internal/model"
)

func TestSanitizeCSVFormulaCell(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"=CMD|' /C calc'!A0", "'=CMD|' /C calc'!A0"},
		{"+1+1", "'+1+1"},
		{"-2+3", "'-2+3"},
		{"@SUM(1+1)", "'@SUM(1+1)"},
		{"\t=1", "'\t=1"},
		{"  =HYPERLINK(\"http://evil\")", "'  =HYPERLINK(\"http://evil\")"},
		{"Acme Corp", "Acme Corp"},
		{"FT-20261221-000157", "FT-20261221-000157"},
	}
	for _, tc := range cases {
		if got := sanitizeCSVFormulaCell(tc.in); got != tc.want {
			t.Errorf("sanitizeCSVFormulaCell(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestOrdoroLabelPackingStaffDoesNotReceiveShipToOrTracking(t *testing.T) {
	order := &model.TradeOrder{
		ID:      2,
		OrderNo: "FT-TEST-002",
		Access: &model.TradeOrderAccess{
			CanViewPacking:         true,
			CanViewShipment:        false,
			CanViewCustomer:        false,
			CanViewCustomerPricing: false,
		},
	}
	remote := &ordoroOrder{
		OrderNumber: "1-1-99999",
		ShippingAddress: ordoroAddress{
			Name:    "Secret Buyer",
			Company: "Secret Corp",
			Phone:   "+1-555-0199",
			Street1: "123 Private Ln",
			City:    "Chicago",
			State:   "IL",
			Zip:     "60601",
			Country: "US",
		},
		Lines: []ordoroLine{
			{SKU: "H8PS-8BFP", ProductName: "H8PS-8BFP", Quantity: 2, ItemPrice: 250, TotalPrice: 500},
		},
	}
	remote.ShippingInfo.CarrierName = "UPS"
	remote.ShippingInfo.TrackingNumber = "1Z999AA10123456784"

	doc := buildOrdoroLabelDoc(order, "1-1-99999", remote)
	if doc.ShipToName != "" || doc.ShipToCompany != "" || doc.ShipToPhone != "" || doc.ShippingAddress != "" {
		t.Fatalf("packing-only staff leaked ShipTo PII: name=%q company=%q phone=%q addr=%q",
			doc.ShipToName, doc.ShipToCompany, doc.ShipToPhone, doc.ShippingAddress)
	}
	if doc.TrackingNumber != "" || doc.Carrier != "" {
		t.Fatalf("packing-only staff leaked tracking info: carrier=%q tracking=%q", doc.Carrier, doc.TrackingNumber)
	}
	if len(doc.Lines) != 1 || doc.Lines[0].Price != 0 || doc.Lines[0].LineTotal != 0 {
		t.Fatalf("packing-only staff leaked prices: %+v", doc.Lines)
	}
}
