package service

import (
	"strings"
	"testing"
	"time"

	"yaerp/internal/model"
)

func TestCleanLabelPartNumber(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"ACH550-UH-08A8-4-Used", "ACH550-UH-08A8-4"},
		{"R32ENCPU-Sealed", "R32ENCPU"},
		{"GT2715-XTBD-Sealed", "GT2715-XTBD"},
		{"1SDA066988R1-Used", "1SDA066988R1"},
		{"PI2796-Used", "PI2796"},
		{"3VA6110-6HN31-0AA0- Siemens Never Used Surplus", "3VA6110-6HN31-0AA0"},
		{"LTMR08MFM-Schneider Electric Never Used Surplus", "LTMR08MFM"},
		{"PFXGP4601TAD- Proface - Sealed Surplus", "PFXGP4601TAD"},
		{"2864011 Phoenix Contact - Digital display - MCR-SL-D-U-I - Sealed Surplus", "2864011"},
		{"ATV71HU30N4 Schneider Electric Altivar 71 Variable speed drive - Sealed Surplus", "ATV71HU30N4"},
		{"MSB15SSSFC Linear Guide Slider - Never Used Surplus", "MSB15SSSFC"},
		{"WL12L-2B530S03 REF. PHOTOELEC. SWITCH Sick - Used", "WL12L-2B530S03"},
		{"1SDA066988R1 ABB - Ekip TT Emax2/XT2-XT4 Used", "1SDA066988R1"},
		{"ACS355-03U-04A1-4 - ABB Never Used Surplus", "ACS355-03U-04A1-4"},
		{"H8PS-8BFP Omron Never Used Surplus", "H8PS-8BFP"},
		{"Omron H8PS-8BFP Never Used Surplus", "H8PS-8BFP"},
		{"Siemens 6ES7 511-1AK02-0AB0 Factory Sealed", "6ES7 511-1AK02-0AB0"},
		{"Sealed CJ1W-NC433", "CJ1W-NC433"},
		{"Euchner MGB-L1-ARA-AA1A1-M-110221 Sealed", "MGB-L1-ARA-AA1A1-M-110221"},
		// Clean SKUs without condition markers must stay untouched
		{"RAFIX22FS+The stop button", "RAFIX22FS+The stop button"},
		{"1.20.126.404/0000", "1.20.126.404/0000"},
		{"CJ1W-NC433", "CJ1W-NC433"},
		{"", ""},
	}
	for _, tc := range cases {
		got := cleanLabelPartNumber(tc.in)
		if got != tc.want {
			t.Errorf("cleanLabelPartNumber(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestCompanyPackingRBACPriceRedactionAndLayouts(t *testing.T) {
	now := time.Date(2026, 12, 21, 10, 0, 0, 0, time.UTC)
	order := &model.TradeOrder{
		ID:                 157,
		OrderNo:            "FT-20261221-000157",
		CustomerName:       "Alice",
		CustomerCompany:    "Acme Industrial LLC",
		OwnerName:          "flora",
		Currency:           "USD",
		DestinationCountry: "US",
		ShippingAddress:    "123 Factory Way\nChicago, IL 60601",
		ShippingCarrier:    "DHL",
		ShippingTrackingNo: "1234567890",
		Notes:              "Handle with care",
		CreatedAt:          now,
		Access: &model.TradeOrderAccess{
			CanViewCustomer:        true,
			CanViewCustomerContact: false,
			CanViewCustomerPricing: false, // Warehouse / packing staff: MUST NOT see prices
			CanViewPacking:         true,
			CanViewShipment:        true,
		},
		Customer: &model.TradeCustomer{
			CompanyName: "Acme Industrial LLC",
			ContactName: "Alice",
			Phone:       "+1-555-0100",
			Email:       "alice@acme.test",
		},
		Items: []model.TradeOrderItem{
			{
				ID:          1,
				LineNo:      1,
				SKU:         "3VA6110-6HN31-0AA0- Siemens Never Used Surplus",
				ProductName: "3VA6110-6HN31-0AA0- Siemens Never Used Surplus",
				Quantity:    3,
				Unit:        "PCS",
				QuotedPrice: 499.50,
			},
		},
		PackingGroups: []model.TradePackingGroup{
			{
				GroupNo:  1,
				Copies:   1,
				LengthCM: 30,
				WidthCM:  20,
				HeightCM: 15,
				WeightKG: 4.5,
				Items: []model.TradePackingGroupItem{
					{SKU: "3VA6110-6HN31-0AA0- Siemens Never Used Surplus", Quantity: 3},
				},
			},
		},
	}

	profiles := defaultCompanyPackingListProfiles(model.TradePIProfile{
		CompanyName: "Vcocncspare Trading Co., Ltd.",
		Address:     "Shenzhen, China",
		Phone:       "+86-755-00000000",
		Email:       "sales@vcocncspare.com",
	})
	wantPrice := true
	profile := applyCompanyPackingOptions(profiles[0], &model.TradeCompanyPackingListRenderOptions{
		ShowPrices: &wantPrice,
	}, order.Access.CanViewCustomerPricing)
	if profile.ShowPrices {
		t.Fatalf("expected ShowPrices to be forced false when caller lacks CanViewCustomerPricing")
	}

	doc := buildCompanyPackingDoc(order, profile, "", 1)
	if len(doc.Lines) != 1 || doc.Lines[0].SKU != "3VA6110-6HN31-0AA0" {
		t.Fatalf("expected cleaned SKU 3VA6110-6HN31-0AA0, got %+v", doc.Lines)
	}
	if doc.ShipToPhone != "" || doc.ShipToEmail != "" {
		t.Fatalf("expected contact info hidden when CanViewCustomerContact is false, got phone=%q email=%q", doc.ShipToPhone, doc.ShipToEmail)
	}

	html2Up := buildCompanyPackingLetter2UpHTML([]*companyPackingDoc{doc})
	if strings.Contains(html2Up, "499.50") || strings.Contains(html2Up, "Never Used") || strings.Contains(html2Up, "Surplus") {
		t.Fatalf("letter_2up HTML leaked price or condition noise: %s", html2Up)
	}
	if !strings.Contains(html2Up, "3VA6110-6HN31-0AA0") || !strings.Contains(html2Up, "Vcocncspare Trading Co., Ltd.") {
		t.Fatalf("letter_2up HTML missing cleaned SKU or company branding")
	}

	// Verify A4 and Thermal layouts also render cleanly without leaking condition noise
	doc.Profile.Layout = model.CompanyPackingLayoutA4Standard
	htmlA4 := buildCompanyPackingA4HTML([]*companyPackingDoc{doc})
	if !strings.Contains(htmlA4, "3VA6110-6HN31-0AA0") || strings.Contains(htmlA4, "499.50") {
		t.Fatalf("a4_standard HTML check failed")
	}
	doc.Profile.Layout = model.CompanyPackingLayoutThermal4x6
	htmlThermal := buildCompanyPackingThermalHTML([]*companyPackingDoc{doc})
	if !strings.Contains(htmlThermal, "3VA6110-6HN31-0AA0") || strings.Contains(htmlThermal, "499.50") {
		t.Fatalf("thermal_4x6 HTML check failed")
	}
}
