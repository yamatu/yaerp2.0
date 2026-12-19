package ws

import (
	"fmt"
	"testing"
)

func TestBroadcastToSheetByUserBuildsPermissionPayloadOncePerUser(t *testing.T) {
	hub := NewHub()
	firstTab := &Client{UserID: 1, ClientID: "first", Send: make(chan []byte, 1)}
	secondTab := &Client{UserID: 1, ClientID: "second", Send: make(chan []byte, 1)}
	otherUser := &Client{UserID: 2, ClientID: "other", Send: make(chan []byte, 1)}
	excluded := &Client{UserID: 3, ClientID: "excluded", Send: make(chan []byte, 1)}
	hub.sheets[7] = map[*Client]bool{
		firstTab:  true,
		secondTab: true,
		otherUser: true,
		excluded:  true,
	}

	buildCount := map[int64]int{}
	hub.BroadcastToSheetByUser(7, "excluded", func(userID int64) []byte {
		buildCount[userID]++
		return []byte(fmt.Sprintf("user:%d", userID))
	})

	assertClientPayload(t, firstTab, "user:1")
	assertClientPayload(t, secondTab, "user:1")
	assertClientPayload(t, otherUser, "user:2")
	select {
	case payload := <-excluded.Send:
		t.Fatalf("excluded client received payload %q", payload)
	default:
	}
	if buildCount[1] != 1 || buildCount[2] != 1 || buildCount[3] != 0 {
		t.Fatalf("unexpected payload build counts: %#v", buildCount)
	}
}

func assertClientPayload(t *testing.T, client *Client, expected string) {
	t.Helper()
	select {
	case payload := <-client.Send:
		if string(payload) != expected {
			t.Fatalf("received payload %q, expected %q", payload, expected)
		}
	default:
		t.Fatalf("client %d did not receive a payload", client.UserID)
	}
}

func TestRegisterEvictsDuplicateClientIDAndCleansPresence(t *testing.T) {
	hub := NewHub()
	stale := NewClient(hub, 1, "alice", "tab-1")
	if !hub.Register(stale) {
		t.Fatalf("expected stale client registration to succeed")
	}
	hub.JoinSheet(stale, 42)
	// Drain initial join presence from stale client.
	<-stale.Send

	fresh := NewClient(hub, 1, "alice", "tab-1")
	if !hub.Register(fresh) {
		t.Fatalf("expected fresh client registration to succeed")
	}
	if hub.ClientCount() != 1 {
		t.Fatalf("expected 1 active client after duplicate eviction, got %d", hub.ClientCount())
	}
	if hub.CurrentSheetID(stale) != 0 {
		t.Fatalf("expected evicted client sheet to be cleared, got %d", hub.CurrentSheetID(stale))
	}
	if _, open := <-stale.Send; open {
		t.Fatalf("expected evicted client Send channel to be closed")
	}
	hub.JoinSheet(fresh, 42)
	if hub.CurrentSheetID(fresh) != 42 {
		t.Fatalf("expected fresh client to join sheet 42, got %d", hub.CurrentSheetID(fresh))
	}
}

func TestPublishPresenceEvictsMultipleSlowClientsWithoutRecursionOrDeadlock(t *testing.T) {
	hub := NewHub()
	healthy := &Client{UserID: 1, Username: "healthy", ClientID: "c-healthy", Send: make(chan []byte, 32)}
	hub.Register(healthy)
	hub.JoinSheet(healthy, 99)

	// Add 8 slow clients with zero-buffer Send channels so publishPresence evicts
	// all of them iteratively without cascading recursion or lock re-entry.
	slowClients := make([]*Client, 0, 8)
	for i := 0; i < 8; i++ {
		slow := &Client{
			UserID:   int64(i + 2),
			Username: fmt.Sprintf("slow-%d", i),
			ClientID: fmt.Sprintf("c-slow-%d", i),
			Send:     make(chan []byte), // always full when no reader
		}
		hub.Register(slow)
		hub.JoinSheet(slow, 99)
		slowClients = append(slowClients, slow)
	}

	if hub.ClientCount() != 1 {
		t.Fatalf("expected only healthy client to survive slow-client eviction, got %d", hub.ClientCount())
	}
	for i, slow := range slowClients {
		if _, open := <-slow.Send; open {
			t.Fatalf("expected slow client %d Send channel to be closed", i)
		}
	}
}

func TestHubDisconnectUserAndImpersonation(t *testing.T) {
	hub := NewHub()
	normal := NewClient(hub, 10, "salesA", "c1")
	normal.RealUserID = 10
	imp := NewClient(hub, 10, "salesA", "c2")
	imp.RealUserID = 20
	imp.Impersonating = true
	other := NewClient(hub, 30, "buyer", "c3")
	other.RealUserID = 30

	hub.Register(normal)
	hub.Register(imp)
	hub.Register(other)

	// Revoking operator 20's impersonation of user 10 must close only `imp`.
	if closed := hub.DisconnectImpersonation(20, 10); closed != 1 {
		t.Fatalf("expected 1 impersonation client evicted, got %d", closed)
	}
	if _, open := <-imp.Send; open {
		t.Fatal("expected impersonating client channel to be closed")
	}
	if hub.ClientCount() != 2 {
		t.Fatalf("expected 2 clients remaining, got %d", hub.ClientCount())
	}

	// Disabling user 10 must close `normal` while leaving `other` untouched.
	if closed := hub.DisconnectUser(10); closed != 1 {
		t.Fatalf("expected 1 user client evicted, got %d", closed)
	}
	if _, open := <-normal.Send; open {
		t.Fatal("expected disabled user's client channel to be closed")
	}
	if hub.ClientCount() != 1 {
		t.Fatalf("expected only unrelated user remaining, got %d", hub.ClientCount())
	}
}
