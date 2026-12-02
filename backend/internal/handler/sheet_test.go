package handler

import (
	"encoding/json"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

type recordedSheetBroadcast struct {
	sheetID         int64
	excludeClientID string
	payload         []byte
}

type recordingSheetBroadcaster struct {
	broadcasts []recordedSheetBroadcast
}

func (b *recordingSheetBroadcaster) BroadcastToSheetExceptClientID(sheetID int64, payload []byte, excludeClientID string) {
	b.broadcasts = append(b.broadcasts, recordedSheetBroadcast{
		sheetID:         sheetID,
		excludeClientID: excludeClientID,
		payload:         payload,
	})
}

func (b *recordingSheetBroadcaster) BroadcastToSheetByUser(int64, string, func(int64) []byte) {}

func TestBroadcastSheetSyncDeduplicatesSheets(t *testing.T) {
	gin.SetMode(gin.TestMode)
	context, _ := gin.CreateTestContext(httptest.NewRecorder())
	context.Request = httptest.NewRequest("POST", "/", nil)
	context.Request.Header.Set("X-Client-Id", "client-7")
	context.Set("user_id", int64(15))

	broadcaster := &recordingSheetBroadcaster{}
	handler := &SheetHandler{broadcaster: broadcaster}
	handler.broadcastSheetSync(context, 42, 0, 42, -1, 43)

	if len(broadcaster.broadcasts) != 2 {
		t.Fatalf("expected 2 broadcasts, got %d", len(broadcaster.broadcasts))
	}

	for index, expectedSheetID := range []int64{42, 43} {
		broadcast := broadcaster.broadcasts[index]
		if broadcast.sheetID != expectedSheetID {
			t.Fatalf("expected sheet %d, got %d", expectedSheetID, broadcast.sheetID)
		}
		if broadcast.excludeClientID != "client-7" {
			t.Fatalf("expected client exclusion client-7, got %q", broadcast.excludeClientID)
		}

		var payload struct {
			Type    string `json:"type"`
			SheetID int64  `json:"sheetId"`
			UserID  int64  `json:"userId"`
		}
		if err := json.Unmarshal(broadcast.payload, &payload); err != nil {
			t.Fatalf("unmarshal payload: %v", err)
		}
		if payload.Type != "sheet_sync" || payload.SheetID != expectedSheetID || payload.UserID != 15 {
			t.Fatalf("unexpected payload: %+v", payload)
		}
	}
}

func TestJSONRawEqual(t *testing.T) {
	cases := []struct {
		name     string
		left     string
		right    string
		expected bool
	}{
		{
			name:     "exact bytes equal",
			left:     `{"a":1,"b":"x"}`,
			right:    `{"a":1,"b":"x"}`,
			expected: true,
		},
		{
			name:     "whitespace differs",
			left:     "{\n  \"a\": 1,\n  \"b\": \"x\"\n}",
			right:    `{"a":1,"b":"x"}`,
			expected: true,
		},
		{
			name:     "key order differs",
			left:     `{"a":1,"b":[1,2]}`,
			right:    `{"b":[1,2],"a":1}`,
			expected: true,
		},
		{
			name:     "numeric format equivalent",
			left:     `{"v":1.0}`,
			right:    `{"v":1}`,
			expected: true,
		},
		{
			name:     "values differ",
			left:     `{"a":1}`,
			right:    `{"a":2}`,
			expected: false,
		},
		{
			name:     "invalid json",
			left:     `{"a":`,
			right:    `{"a":`,
			expected: true, // exact byte fast path preserved
		},
		{
			name:     "invalid json differing bytes",
			left:     `{"a":`,
			right:    `{"b":`,
			expected: false,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := jsonRawEqual(json.RawMessage(tc.left), json.RawMessage(tc.right)); got != tc.expected {
				t.Fatalf("jsonRawEqual(%s, %s) = %v, want %v", tc.left, tc.right, got, tc.expected)
			}
		})
	}
}
