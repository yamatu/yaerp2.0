package service

import "testing"

func TestDetectCarrierSpec(t *testing.T) {
	cases := []struct {
		carrier    string
		trackingNo string
		wantCode   string
	}{
		{"顺丰", "SF1412345678901", "shunfeng"},
		{"", "SF1412345678901", "shunfeng"},
		{"DHL", "1234567890", "dhl"},
		{"", "7777777770", "dhl"},
		{"", "1Z999AA10123456784", "ups"},
		{"FedEx", "123456789012", "fedex"},
		{"德邦", "DPK1234567890", "debangwuliu"},
		{"", "JD0123456789012", "jd"},
		{"", "YT7412345678901", "yuantong"},
	}
	for _, tc := range cases {
		spec := DetectCarrierSpec(tc.carrier, tc.trackingNo)
		if spec.Code != tc.wantCode {
			t.Fatalf("DetectCarrierSpec(%q, %q) = %q, want %q", tc.carrier, tc.trackingNo, spec.Code, tc.wantCode)
		}
	}
}

func TestExtractPhoneTail(t *testing.T) {
	if got := extractPhoneTail("", "江苏省昆山市某某路88号 李经理 13812345678"); got != "5678" {
		t.Fatalf("expected 5678, got %q", got)
	}
	if got := extractPhoneTail("9012", "13812345678"); got != "9012" {
		t.Fatalf("explicit tail should win, got %q", got)
	}
}

func TestParseDHLUnifiedResponse(t *testing.T) {
	raw := []byte(`{
		"shipments": [{
			"id": "7777777770",
			"origin": {"address": {"addressLocality": "Shanghai", "countryCode": "CN"}},
			"destination": {"address": {"addressLocality": "London", "countryCode": "GB"}},
			"status": {"statusCode": "delivered", "status": "Delivered", "description": "Delivered"},
			"events": [
				{"timestamp": "2026-12-16T08:30:00Z", "location": {"address": {"addressLocality": "London", "countryCode": "GB"}}, "statusCode": "delivered", "status": "Delivered", "description": "Signed by recipient"},
				{"timestamp": "2026-12-14T10:00:00Z", "location": {"address": {"addressLocality": "Shanghai", "countryCode": "CN"}}, "statusCode": "transit", "status": "Departed", "description": "Departed Shanghai Hub"}
			]
		}]
	}`)
	res, err := parseDHLUnifiedResponse(raw)
	if err != nil {
		t.Fatalf("parseDHLUnifiedResponse error: %v", err)
	}
	if res.StatusCode != "delivered" || res.Provider != "dhl" || len(res.Events) != 2 {
		t.Fatalf("unexpected DHL parse result: %+v", res)
	}
}

func TestParseKuaidi100Response(t *testing.T) {
	raw := []byte(`{
		"message": "ok",
		"state": "3",
		"status": "200",
		"data": [
			{"ftime": "2026-12-16 14:20:00", "context": "快件已签收，感谢使用顺丰速运", "areaName": "上海市"},
			{"ftime": "2026-12-15 19:10:00", "context": "顺丰速运 已收取快件", "areaName": "苏州市"}
		]
	}`)
	res, err := parseKuaidi100Response(raw)
	if err != nil {
		t.Fatalf("parseKuaidi100Response error: %v", err)
	}
	if res.StatusCode != "delivered" || res.StatusLabel != "已签收" || len(res.Events) != 2 {
		t.Fatalf("unexpected kuaidi100 parse result: %+v", res)
	}
}

func TestParse17TrackResponse(t *testing.T) {
	raw := []byte(`{
		"code": 0,
		"data": {
			"accepted": [{
				"number": "SF1412345678901",
				"track_info": {
					"latest_status": {"status": "InTransit"},
					"tracking": {
						"providers": [{
							"events": [
								{"time_iso": "2026-12-16T06:00:00Z", "description": "Arrived at sorting hub", "location": "Ningbo", "stage": "InTransit"}
							]
						}]
					}
				}
			}]
		}
	}`)
	res, needReg, err := parse17TrackResponse(raw)
	if err != nil || needReg {
		t.Fatalf("parse17TrackResponse err=%v needReg=%v", err, needReg)
	}
	if res.StatusCode != "in_transit" || len(res.Events) != 1 {
		t.Fatalf("unexpected 17track result: %+v", res)
	}
}

func TestFormatTrackingTimestampPreservesTimezoneLessLocalStrings(t *testing.T) {
	// Timezone-less station timestamps must NOT be shifted by server UTC offset.
	if got := formatTrackingTimestamp("2026-12-16T14:20:00"); got != "2026-12-16 14:20" {
		t.Fatalf("formatTrackingTimestamp(naive ISO) = %q, want 2026-12-16 14:20", got)
	}
	if got := formatTrackingTimestamp("2026-12-16 14:20:00"); got != "2026-12-16 14:20" {
		t.Fatalf("formatTrackingTimestamp(naive space) = %q, want 2026-12-16 14:20", got)
	}
}
