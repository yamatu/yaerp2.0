package ws

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log"
	"sort"
	"sync"
	"sync/atomic"
)

const (
	hubBroadcastBuffer = 512
	clientSendBuffer   = 256
	maxBroadcastBytes  = 1 << 20
)

type Message struct {
	Type      string          `json:"type"`
	SheetID   int64           `json:"sheetId,omitempty"`
	ChannelID int64           `json:"channelId,omitempty"`
	MessageID int64           `json:"messageId,omitempty"`
	OrderID   int64           `json:"orderId,omitempty"`
	Row       int             `json:"row,omitempty"`
	Col       string          `json:"col,omitempty"`
	Value     json.RawMessage `json:"value,omitempty"`
	Changes   json.RawMessage `json:"changes,omitempty"`
	AfterRow  int             `json:"afterRow,omitempty"`
	UserID    int64           `json:"userId,omitempty"`
	Username  string          `json:"username,omitempty"`
	ClientID  string          `json:"clientId,omitempty"`
	State     string          `json:"state,omitempty"`
	Presence  []PresenceEntry `json:"presence,omitempty"`
}

type PresenceEntry struct {
	UserID   int64  `json:"userId"`
	Username string `json:"username"`
	ClientID string `json:"clientId"`
	State    string `json:"state"`
	Row      *int   `json:"row,omitempty"`
	Col      string `json:"col,omitempty"`
}

type Client struct {
	Hub           *Hub
	UserID        int64
	RealUserID    int64
	Impersonating bool
	Username      string
	ClientID      string
	ReadOnly      bool
	SheetID       int64
	State         string
	Row           *int
	Col           string
	Send          chan []byte

	closeOnce sync.Once
	closed    bool // guarded by Hub.mu
}

func NewClient(hub *Hub, userID int64, username, clientID string) *Client {
	return &Client{
		Hub:      hub,
		UserID:   userID,
		Username: username,
		ClientID: clientID,
		Send:     make(chan []byte, clientSendBuffer),
	}
}

type Hub struct {
	clients    map[*Client]bool
	byClientID map[string]*Client
	byUserID   map[int64]map[*Client]bool
	sheets     map[int64]map[*Client]bool // sheetID -> clients
	broadcast  chan *BroadcastMsg
	register   chan *Client // retained for compatibility with older callers
	unregister chan *Client // retained for compatibility with older callers
	done       chan struct{}
	stopOnce   sync.Once
	mu         sync.RWMutex

	droppedBroadcasts atomic.Uint64
	slowClients       atomic.Uint64

	presenceMu    sync.Mutex
	presenceCache map[int64][]byte
}

type BroadcastMsg struct {
	SheetID         int64
	Data            []byte
	Sender          *Client
	ExcludeClientID string
}

func NewHub() *Hub {
	return &Hub{
		clients:    make(map[*Client]bool),
		byClientID: make(map[string]*Client),
		byUserID:   make(map[int64]map[*Client]bool),
		sheets:     make(map[int64]map[*Client]bool),
		broadcast:  make(chan *BroadcastMsg, hubBroadcastBuffer),
		register:   make(chan *Client),
		unregister: make(chan *Client),
		done:       make(chan struct{}),

		presenceCache: make(map[int64][]byte),
	}
}

// Register is synchronous so a connection cannot disconnect before its
// registration event is processed by the hub loop. When the same client_id
// reconnects before the previous socket's read deadline expires, the stale
// connection is evicted immediately so zombie connections never pile up.
func (h *Hub) Register(client *Client) bool {
	if h == nil || client == nil {
		return false
	}
	if client.Hub == nil {
		client.Hub = h
	}
	if client.Send == nil {
		client.Send = make(chan []byte, clientSendBuffer)
	}
	var evictedSheetID int64
	h.mu.Lock()
	select {
	case <-h.done:
		h.mu.Unlock()
		return false
	default:
	}
	if client.closed {
		h.mu.Unlock()
		return false
	}
	if client.ClientID != "" {
		slotKey := fmt.Sprintf("%d:%s", client.UserID, client.ClientID)
		if h.byClientID == nil {
			h.byClientID = make(map[string]*Client)
		}
		if prev, exists := h.byClientID[slotKey]; exists && prev != nil && prev != client {
			evictedSheetID = prev.SheetID
			delete(h.clients, prev)
			if prev.UserID > 0 {
				if userClients, ok := h.byUserID[prev.UserID]; ok {
					delete(userClients, prev)
					if len(userClients) == 0 {
						delete(h.byUserID, prev.UserID)
					}
				}
			}
			prev.closed = true
			if evictedSheetID > 0 {
				if room, ok := h.sheets[evictedSheetID]; ok {
					delete(room, prev)
					if len(room) == 0 {
						delete(h.sheets, evictedSheetID)
					}
				}
			}
			prev.SheetID = 0
			prev.closeSend()
		}
		h.byClientID[slotKey] = client
	}
	h.clients[client] = true
	if client.UserID > 0 {
		if h.byUserID == nil {
			h.byUserID = make(map[int64]map[*Client]bool)
		}
		if h.byUserID[client.UserID] == nil {
			h.byUserID[client.UserID] = make(map[*Client]bool)
		}
		h.byUserID[client.UserID][client] = true
	}
	h.mu.Unlock()

	if evictedSheetID > 0 {
		h.publishPresence(evictedSheetID)
	}
	return true
}

// Unregister is idempotent and never blocks a read/write pump during shutdown.
func (h *Hub) Unregister(client *Client) {
	if h == nil || client == nil {
		return
	}
	h.removeClient(client)
}

// DisconnectUser immediately closes all active WebSocket sessions belonging to
// userID (either as the effective session user or as the underlying real actor),
// used when an account is disabled, deleted, or has its password/roles reset.
func (h *Hub) DisconnectUser(userID int64) int {
	if h == nil || userID <= 0 {
		return 0
	}
	var targets []*Client
	h.mu.RLock()
	for client := range h.clients {
		if client.UserID == userID || client.RealUserID == userID {
			targets = append(targets, client)
		}
	}
	h.mu.RUnlock()
	for _, client := range targets {
		h.removeClient(client)
	}
	return len(targets)
}

// DisconnectImpersonation immediately closes active impersonating WebSocket
// sessions for operatorID (optionally narrowed to targetUserID when > 0), used
// when a delegation is revoked or downgraded.
func (h *Hub) DisconnectImpersonation(operatorID, targetUserID int64) int {
	if h == nil || operatorID <= 0 {
		return 0
	}
	var targets []*Client
	h.mu.RLock()
	for client := range h.clients {
		if !client.Impersonating || client.RealUserID != operatorID {
			continue
		}
		if targetUserID > 0 && client.UserID != targetUserID {
			continue
		}
		targets = append(targets, client)
	}
	h.mu.RUnlock()
	for _, client := range targets {
		h.removeClient(client)
	}
	return len(targets)
}

func (h *Hub) Run() {
	for {
		select {
		case <-h.done:
			h.closeAll()
			return
		case client := <-h.register:
			h.Register(client)
		case client := <-h.unregister:
			h.removeClient(client)
		case msg := <-h.broadcast:
			h.broadcastMessage(msg)
		}
	}
}

func (h *Hub) removeClient(client *Client) {
	if client == nil {
		return
	}
	h.mu.Lock()
	if _, ok := h.clients[client]; !ok {
		h.mu.Unlock()
		return
	}
	oldSheetID := client.SheetID
	delete(h.clients, client)
	if client.ClientID != "" {
		slotKey := fmt.Sprintf("%d:%s", client.UserID, client.ClientID)
		if h.byClientID[slotKey] == client {
			delete(h.byClientID, slotKey)
		}
	}
	if client.UserID > 0 {
		if userClients, ok := h.byUserID[client.UserID]; ok {
			delete(userClients, client)
			if len(userClients) == 0 {
				delete(h.byUserID, client.UserID)
			}
		}
	}
	client.closed = true
	if oldSheetID > 0 {
		if clients, ok := h.sheets[oldSheetID]; ok {
			delete(clients, client)
			if len(clients) == 0 {
				delete(h.sheets, oldSheetID)
			}
		}
	}
	client.SheetID = 0
	client.closeSend()
	h.mu.Unlock()

	if oldSheetID > 0 {
		h.publishPresence(oldSheetID)
	}
}

func (h *Hub) JoinSheet(client *Client, sheetID int64) {
	if h == nil || client == nil || sheetID <= 0 {
		return
	}
	h.mu.Lock()
	if _, ok := h.clients[client]; !ok || client.closed {
		h.mu.Unlock()
		return
	}
	oldSheetID := client.SheetID
	if oldSheetID > 0 {
		if clients, ok := h.sheets[oldSheetID]; ok {
			delete(clients, client)
			if len(clients) == 0 {
				delete(h.sheets, oldSheetID)
			}
		}
	}
	client.SheetID = sheetID
	client.State = "viewing"
	client.Row = nil
	client.Col = ""
	if _, ok := h.sheets[sheetID]; !ok {
		h.sheets[sheetID] = make(map[*Client]bool)
	}
	h.sheets[sheetID][client] = true
	h.mu.Unlock()

	log.Printf("User %s joined sheet %d", client.Username, sheetID)
	if oldSheetID > 0 && oldSheetID != sheetID {
		h.publishPresence(oldSheetID)
	}
	h.publishPresence(sheetID)
}

func (h *Hub) LeaveSheet(client *Client) {
	if h == nil || client == nil {
		return
	}
	h.mu.Lock()
	oldSheetID := client.SheetID
	if oldSheetID > 0 {
		if clients, ok := h.sheets[oldSheetID]; ok {
			delete(clients, client)
			if len(clients) == 0 {
				delete(h.sheets, oldSheetID)
			}
		}
	}
	client.SheetID = 0
	client.State = "viewing"
	client.Row = nil
	client.Col = ""
	h.mu.Unlock()
	if oldSheetID > 0 {
		h.publishPresence(oldSheetID)
	}
}

func (h *Hub) UpdatePresence(client *Client, state string, row *int, col string) {
	if h == nil || client == nil {
		return
	}
	h.mu.Lock()
	sheetID := client.SheetID
	rowChanged := (client.Row == nil) != (row == nil) || (client.Row != nil && row != nil && *client.Row != *row)
	changed := client.State != state || rowChanged || client.Col != col
	client.State = state
	client.Row = row
	client.Col = col
	h.mu.Unlock()
	if sheetID > 0 && changed {
		h.publishPresence(sheetID)
	}
}

func (h *Hub) publishPresence(sheetID int64) {
	queue := []int64{sheetID}
	queued := map[int64]bool{sheetID: true}
	for len(queue) > 0 {
		currentSheetID := queue[0]
		queue = queue[1:]
		delete(queued, currentSheetID)

		// Snapshot presence entries under a brief RLock; sort, marshal, and
		// dedupe outside Hub.mu so writers (Join/Leave/Register) are never stalled.
		h.mu.RLock()
		clients := h.sheets[currentSheetID]
		if len(clients) == 0 {
			h.mu.RUnlock()
			h.presenceMu.Lock()
			delete(h.presenceCache, currentSheetID)
			h.presenceMu.Unlock()
			continue
		}
		entries := make([]PresenceEntry, 0, len(clients))
		for client := range clients {
			entry := PresenceEntry{
				UserID:   client.UserID,
				Username: client.Username,
				ClientID: client.ClientID,
				State:    client.State,
				Col:      client.Col,
			}
			if client.Row != nil {
				row := *client.Row
				entry.Row = &row
			}
			entries = append(entries, entry)
		}
		h.mu.RUnlock()

		sort.Slice(entries, func(i, j int) bool { return entries[i].ClientID < entries[j].ClientID })
		data, err := json.Marshal(Message{Type: "sheet_presence", SheetID: currentSheetID, Presence: entries})
		if err != nil {
			continue
		}
		h.presenceMu.Lock()
		if h.presenceCache == nil {
			h.presenceCache = make(map[int64][]byte)
		}
		if bytes.Equal(h.presenceCache[currentSheetID], data) {
			h.presenceMu.Unlock()
			continue
		}
		h.presenceCache[currentSheetID] = data
		h.presenceMu.Unlock()

		h.mu.RLock()
		slow := make([]*Client, 0)
		for client := range h.sheets[currentSheetID] {
			if !trySendLocked(client, data) {
				slow = append(slow, client)
			}
		}
		h.mu.RUnlock()

		// Batch-evict slow clients without recursive publishPresence calls.
		affected := h.removeSlowClientsBatch(slow)
		for _, sid := range affected {
			if sid > 0 && !queued[sid] {
				queued[sid] = true
				queue = append(queue, sid)
			}
		}
	}
}

// BroadcastToSheet never blocks a request goroutine when the hub queue is
// full. The return value lets callers record or log a dropped update.
func (h *Hub) BroadcastToSheet(sheetID int64, data []byte, sender *Client) bool {
	return h.enqueueBroadcast(&BroadcastMsg{SheetID: sheetID, Data: data, Sender: sender})
}

func (h *Hub) BroadcastToSheetExceptClientID(sheetID int64, data []byte, excludeClientID string) {
	_ = h.enqueueBroadcast(&BroadcastMsg{SheetID: sheetID, Data: data, ExcludeClientID: excludeClientID})
}

func (h *Hub) enqueueBroadcast(msg *BroadcastMsg) bool {
	if h == nil || msg == nil || msg.SheetID <= 0 || len(msg.Data) == 0 || len(msg.Data) > maxBroadcastBytes {
		return false
	}
	msg.Data = append([]byte(nil), msg.Data...)
	select {
	case <-h.done:
		return false
	case h.broadcast <- msg:
		return true
	default:
		h.droppedBroadcasts.Add(1)
		return false
	}
}

func (h *Hub) broadcastMessage(msg *BroadcastMsg) {
	if msg == nil || len(msg.Data) == 0 {
		return
	}
	h.mu.RLock()
	slow := make([]*Client, 0)
	if clients, ok := h.sheets[msg.SheetID]; ok {
		for client := range clients {
			if client == msg.Sender || (msg.ExcludeClientID != "" && client.ClientID == msg.ExcludeClientID) {
				continue
			}
			if !trySendLocked(client, msg.Data) {
				slow = append(slow, client)
			}
		}
	}
	h.mu.RUnlock()
	h.removeSlowClients(slow)
}

// BroadcastToSheetByUser builds one permission-aware payload per recipient
// user. Multiple tabs owned by the same user reuse the same payload.
func (h *Hub) BroadcastToSheetByUser(sheetID int64, excludeClientID string, payloadForUser func(userID int64) []byte) {
	if h == nil || payloadForUser == nil {
		return
	}
	h.mu.RLock()
	clients := h.sheets[sheetID]
	if len(clients) == 0 {
		h.mu.RUnlock()
		return
	}
	userIDs := make(map[int64]struct{}, len(clients))
	for client := range clients {
		if excludeClientID == "" || client.ClientID != excludeClientID {
			userIDs[client.UserID] = struct{}{}
		}
	}
	h.mu.RUnlock()
	if len(userIDs) == 0 {
		return
	}

	payloads := make(map[int64][]byte, len(userIDs))
	for userID := range userIDs {
		if payload := payloadForUser(userID); len(payload) > 0 && len(payload) <= maxBroadcastBytes {
			payloads[userID] = payload
		}
	}
	if len(payloads) == 0 {
		return
	}

	h.mu.RLock()
	slow := make([]*Client, 0)
	for client := range h.sheets[sheetID] {
		if excludeClientID != "" && client.ClientID == excludeClientID {
			continue
		}
		if payload := payloads[client.UserID]; len(payload) > 0 && !trySendLocked(client, payload) {
			slow = append(slow, client)
		}
	}
	h.mu.RUnlock()
	h.removeSlowClients(slow)
}

func (h *Hub) BroadcastAll(data []byte) {
	if h == nil || len(data) == 0 || len(data) > maxBroadcastBytes {
		return
	}
	payload := append([]byte(nil), data...)
	h.mu.RLock()
	slow := make([]*Client, 0)
	for client := range h.clients {
		if !trySendLocked(client, payload) {
			slow = append(slow, client)
		}
	}
	h.mu.RUnlock()
	h.removeSlowClients(slow)
}

func (h *Hub) BroadcastToUsers(userIDs []int64, data []byte) {
	if h == nil || len(userIDs) == 0 || len(data) == 0 || len(data) > maxBroadcastBytes {
		return
	}
	seen := make(map[int64]struct{}, len(userIDs))
	payload := append([]byte(nil), data...)
	h.mu.RLock()
	slow := make([]*Client, 0)
	for _, userID := range userIDs {
		if userID <= 0 {
			continue
		}
		if _, dup := seen[userID]; dup {
			continue
		}
		seen[userID] = struct{}{}
		for client := range h.byUserID[userID] {
			if !trySendLocked(client, payload) {
				slow = append(slow, client)
			}
		}
	}
	h.mu.RUnlock()
	h.removeSlowClients(slow)
}

func trySendLocked(client *Client, data []byte) bool {
	if client == nil || client.closed || client.Send == nil {
		return false
	}
	select {
	case client.Send <- data:
		return true
	default:
		return false
	}
}

func (h *Hub) removeSlowClientsBatch(clients []*Client) []int64 {
	if len(clients) == 0 {
		return nil
	}
	affectedMap := make(map[int64]struct{})
	h.mu.Lock()
	for _, client := range clients {
		if client == nil {
			continue
		}
		if _, ok := h.clients[client]; !ok {
			continue
		}
		h.slowClients.Add(1)
		oldSheetID := client.SheetID
		delete(h.clients, client)
		if client.ClientID != "" {
			slotKey := fmt.Sprintf("%d:%s", client.UserID, client.ClientID)
			if h.byClientID[slotKey] == client {
				delete(h.byClientID, slotKey)
			}
		}
		if client.UserID > 0 {
			if userClients, ok := h.byUserID[client.UserID]; ok {
				delete(userClients, client)
				if len(userClients) == 0 {
					delete(h.byUserID, client.UserID)
				}
			}
		}
		client.closed = true
		if oldSheetID > 0 {
			if room, ok := h.sheets[oldSheetID]; ok {
				delete(room, client)
				if len(room) == 0 {
					delete(h.sheets, oldSheetID)
				}
			}
			affectedMap[oldSheetID] = struct{}{}
		}
		client.SheetID = 0
		client.closeSend()
	}
	h.mu.Unlock()
	if len(affectedMap) == 0 {
		return nil
	}
	affected := make([]int64, 0, len(affectedMap))
	for sid := range affectedMap {
		affected = append(affected, sid)
	}
	return affected
}

func (h *Hub) removeSlowClients(clients []*Client) {
	affected := h.removeSlowClientsBatch(clients)
	for _, sid := range affected {
		h.publishPresence(sid)
	}
}

func (h *Hub) ClientCount() int {
	if h == nil {
		return 0
	}
	h.mu.RLock()
	count := len(h.clients)
	h.mu.RUnlock()
	return count
}

func (h *Hub) CurrentSheetID(client *Client) int64 {
	if h == nil || client == nil {
		return 0
	}
	h.mu.RLock()
	sheetID := client.SheetID
	h.mu.RUnlock()
	return sheetID
}

func (h *Hub) DroppedBroadcastCount() uint64 {
	if h == nil {
		return 0
	}
	return h.droppedBroadcasts.Load()
}

func (h *Hub) SlowClientCount() uint64 {
	if h == nil {
		return 0
	}
	return h.slowClients.Load()
}

func (h *Hub) Close() {
	if h == nil {
		return
	}
	h.stopOnce.Do(func() {
		close(h.done)
		h.closeAll()
	})
}

func (h *Hub) closeAll() {
	h.mu.Lock()
	for client := range h.clients {
		client.closed = true
		client.SheetID = 0
		client.closeSend()
	}
	h.clients = make(map[*Client]bool)
	h.byClientID = make(map[string]*Client)
	h.byUserID = make(map[int64]map[*Client]bool)
	h.sheets = make(map[int64]map[*Client]bool)
	h.mu.Unlock()
	h.presenceMu.Lock()
	h.presenceCache = make(map[int64][]byte)
	h.presenceMu.Unlock()
}

func (c *Client) closeSend() {
	if c == nil || c.Send == nil {
		return
	}
	c.closeOnce.Do(func() { close(c.Send) })
}
