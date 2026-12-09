package service

import (
	"strings"
	"testing"

	"yaerp/internal/model"
)

func TestFormatWhatsAppForwardContent(t *testing.T) {
	items := []model.WhatsAppForwardRecordItem{
		{
			ID:         "m1",
			SenderName: "Alice (Buyer)",
			FromMe:     false,
			Body:       "Can you ship 500pcs by Friday?",
			Timestamp:  1760000000,
		},
		{
			ID:         "m2",
			SenderName: "",
			FromMe:     true,
			Body:       "Yes, we will confirm packaging today.",
			Timestamp:  1760000300,
		},
		{
			ID:         "m3",
			SenderName: "",
			FromMe:     false,
			Body:       "",
			Timestamp:  0,
		},
	}

	got := FormatWhatsAppForwardContent("Global Trade Co", items, "请仓库优先备货并核对装箱单")

	if !strings.Contains(got, "【转发自 WhatsApp 会话 · Global Trade Co】") {
		t.Fatalf("missing header: %s", got)
	}
	if !strings.Contains(got, "Alice (Buyer)：Can you ship 500pcs by Friday?") {
		t.Fatalf("missing inbound line: %s", got)
	}
	if !strings.Contains(got, "我：Yes, we will confirm packaging today.") {
		t.Fatalf("missing outbound line: %s", got)
	}
	if !strings.Contains(got, "Global Trade Co：[媒体消息]") {
		t.Fatalf("missing fallback media label: %s", got)
	}
	if !strings.Contains(got, "跟进说明：请仓库优先备货并核对装箱单") {
		t.Fatalf("missing follow-up note: %s", got)
	}
}
