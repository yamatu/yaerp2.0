package ws

import (
	"fmt"
	"testing"
)

func TestBroadcastToSheetByUserReusesSharedPayloadAcross200Clients(t *testing.T) {
	hub := NewHub()
	const numUsers = 100
	const tabsPerUser = 2

	clients := make([]*Client, 0, numUsers*tabsPerUser)
	hub.sheets[773] = make(map[*Client]bool, numUsers*tabsPerUser)
	for u := 1; u <= numUsers; u++ {
		for tab := 1; tab <= tabsPerUser; tab++ {
			c := &Client{
				UserID:   int64(u),
				Username: fmt.Sprintf("user-%d", u),
				ClientID: fmt.Sprintf("c-%d-%d", u, tab),
				SheetID:  773,
				Send:     make(chan []byte, 4),
			}
			hub.sheets[773][c] = true
			clients = append(clients, c)
		}
	}

	shared := []byte(`{"type":"batch_update","sheetId":773,"changes":[{"row":1,"col":"A","value":"ok"}]}`)
	calls := 0
	hub.BroadcastToSheetByUser(773, "c-1-1", func(userID int64) []byte {
		calls++
		return shared
	})

	if calls != numUsers {
		t.Fatalf("payloadForUser called %d times, want %d (once per unique user)", calls, numUsers)
	}
	for _, c := range clients {
		if c.ClientID == "c-1-1" {
			select {
			case msg := <-c.Send:
				t.Fatalf("excluded sender received broadcast: %s", msg)
			default:
			}
			continue
		}
		select {
		case msg := <-c.Send:
			if string(msg) != string(shared) {
				t.Fatalf("client %s got %q, want %q", c.ClientID, msg, shared)
			}
		default:
			t.Fatalf("client %s missed broadcast", c.ClientID)
		}
	}
}

func BenchmarkHubBroadcastTo200Users(b *testing.B) {
	hub := NewHub()
	hub.sheets[773] = make(map[*Client]bool, 200)
	clients := make([]*Client, 0, 200)
	for u := 1; u <= 200; u++ {
		c := &Client{
			UserID:   int64(u),
			Username: fmt.Sprintf("u%d", u),
			ClientID: fmt.Sprintf("cid-%d", u),
			SheetID:  773,
			Send:     make(chan []byte, 256),
		}
		hub.sheets[773][c] = true
		clients = append(clients, c)
	}
	shared := []byte(`{"type":"batch_update","sheetId":773,"changes":[{"sheet_id":773,"row":100,"col":"col_4","value":42}]}`)

	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		hub.BroadcastToSheetByUser(773, "cid-1", func(userID int64) []byte {
			return shared
		})
		for _, c := range clients {
			select {
			case <-c.Send:
			default:
			}
		}
	}
}
