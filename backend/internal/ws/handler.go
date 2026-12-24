package ws

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"

	"yaerp/internal/model"
	"yaerp/internal/service"
)

var upgrader = websocket.Upgrader{
	ReadBufferSize:  4096,
	WriteBufferSize: 4096,
	CheckOrigin: func(r *http.Request) bool {
		return true
	},
}

const (
	writeWait              = 10 * time.Second
	pongWait               = 60 * time.Second
	pingPeriod             = (pongWait * 9) / 10
	maxMessageSize         = 256 * 1024
	maxCoalescedWriteCount = 16
	maxCoalescedWriteBytes = 128 * 1024
)

type WSHandler struct {
	Hub            *Hub
	AuthService    *service.AuthService
	PermService    *service.PermissionService
	SheetService   *service.SheetService
	AllowedOrigins []string
}

func NewWSHandler(
	hub *Hub,
	authService *service.AuthService,
	permService *service.PermissionService,
	sheetService *service.SheetService,
	allowedOrigins []string,
) *WSHandler {
	return &WSHandler{
		Hub:            hub,
		AuthService:    authService,
		PermService:    permService,
		SheetService:   sheetService,
		AllowedOrigins: allowedOrigins,
	}
}

func (h *WSHandler) HandleWS(c *gin.Context) {
	if !originAllowed(c.GetHeader("Origin"), h.AllowedOrigins) {
		c.JSON(http.StatusForbidden, gin.H{"error": "websocket origin is not allowed"})
		return
	}

	claims, err := h.AuthService.ConsumeWebSocketTicket(c.Request.Context(), c.Query("ticket"))
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": err.Error()})
		return
	}

	conn, err := upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		log.Printf("WebSocket upgrade error: %v", err)
		return
	}

	client := NewClient(h.Hub, claims.UserID, claims.Username, c.Query("client_id"))
	client.RealUserID = claims.RealUserID
	if client.RealUserID <= 0 {
		client.RealUserID = claims.UserID
	}
	client.Impersonating = claims.Impersonating
	client.ReadOnly = claims.ReadOnly
	if !h.Hub.Register(client) {
		_ = conn.WriteControl(websocket.CloseMessage,
			websocket.FormatCloseMessage(websocket.CloseTryAgainLater, "server shutting down"),
			time.Now().Add(writeWait))
		_ = conn.Close()
		return
	}

	go h.writePump(conn, client)
	go h.readPump(conn, client)
}

func originAllowed(origin string, allowedOrigins []string) bool {
	origin = strings.TrimSuffix(strings.TrimSpace(origin), "/")
	if origin == "" {
		return true
	}
	for _, allowedOrigin := range allowedOrigins {
		allowedOrigin = strings.TrimSuffix(strings.TrimSpace(allowedOrigin), "/")
		if allowedOrigin == "*" || strings.EqualFold(origin, allowedOrigin) {
			return true
		}
	}
	return false
}

func (h *WSHandler) readPump(conn *websocket.Conn, client *Client) {
	defer func() {
		h.Hub.Unregister(client)
		conn.Close()
	}()

	conn.SetReadLimit(maxMessageSize)
	conn.SetReadDeadline(time.Now().Add(pongWait))
	conn.SetPongHandler(func(string) error {
		conn.SetReadDeadline(time.Now().Add(pongWait))
		return nil
	})

	for {
		_, message, err := conn.ReadMessage()
		if err != nil {
			if websocket.IsUnexpectedCloseError(err, websocket.CloseGoingAway, websocket.CloseAbnormalClosure) {
				log.Printf("WebSocket error: %v", err)
			}
			break
		}

		var msg Message
		if err := json.Unmarshal(message, &msg); err != nil {
			log.Printf("Invalid message: %v", err)
			continue
		}

		msg.UserID = client.UserID
		msg.Username = client.Username
		msg.ClientID = client.ClientID

		switch msg.Type {
		case "join_sheet":
			if h.SheetService != nil {
				// Lightweight metadata & permission check — never loads or
				// masks multi-megabyte worksheet cellData on WS join.
				if sErr := h.SheetService.EnsureSheetAccessibleForWS(msg.SheetID, client.UserID); sErr != nil {
					log.Printf("blocked websocket join for user %d on inaccessible/deleted sheet %d: %v", client.UserID, msg.SheetID, sErr)
					continue
				}
			} else {
				matrix, err := h.PermService.GetPermissionMatrix(msg.SheetID, client.UserID)
				if err != nil {
					log.Printf("failed to check sheet permission for user %d: %v", client.UserID, err)
					continue
				}
				if !matrix.Sheet.CanView {
					log.Printf("blocked websocket join for user %d on sheet %d", client.UserID, msg.SheetID)
					continue
				}
			}
			h.Hub.JoinSheet(client, msg.SheetID)

		case "leave_sheet":
			h.Hub.LeaveSheet(client)

		case "cell_presence":
			currentSheetID := h.Hub.CurrentSheetID(client)
			if currentSheetID == 0 || msg.SheetID != currentSheetID {
				continue
			}
			state := msg.State
			if state != "viewing" && state != "selected" && state != "editing" {
				continue
			}
			var row *int
			if state != "viewing" && msg.Row >= 0 && msg.Col != "" {
				value := msg.Row
				row = &value
			} else {
				state = "viewing"
				msg.Col = ""
			}
			if state == "editing" {
				if client.ReadOnly || row == nil || h.validateCellChange(client, *row, msg.Col) != nil {
					continue
				}
			}
			h.Hub.UpdatePresence(client, state, row, msg.Col)

		case "cell_update", "batch_update", "row_insert", "row_delete":
			if client.ReadOnly {
				log.Printf("blocked read-only impersonation websocket mutation for user %d on sheet %d", client.UserID, h.Hub.CurrentSheetID(client))
				continue
			}
			parsedChanges, err := h.validateMutationMessage(client, &msg)
			if err != nil {
				log.Printf("blocked websocket mutation for user %d on sheet %d: %v", client.UserID, h.Hub.CurrentSheetID(client), err)
				continue
			}

			if msg.Type == "cell_update" || msg.Type == "batch_update" {
				h.broadcastCellMutation(client, &msg, parsedChanges)
				continue
			}

			broadcastData, _ := json.Marshal(msg)
			sheetID := h.Hub.CurrentSheetID(client)
			if !h.Hub.BroadcastToSheet(sheetID, broadcastData, client) {
				log.Printf("dropped websocket broadcast for sheet %d", sheetID)
			}
		}
	}
}

func (h *WSHandler) broadcastCellMutation(client *Client, msg *Message, changes []model.CellUpdate) {
	sheetID := h.Hub.CurrentSheetID(client)
	if sheetID <= 0 || len(changes) == 0 {
		return
	}

	filterForUser := h.SheetService.RealtimeCellFilterWithResult(sheetID, nil, changes)
	var sharedPayload []byte
	var sharedReady bool
	h.Hub.BroadcastToSheetByUser(sheetID, client.ClientID, func(recipientUserID int64) []byte {
		filteredChanges, unmodified, err := filterForUser(recipientUserID)
		if err != nil {
			log.Printf("failed to build websocket cell changes for sheet %d user %d: %v", sheetID, recipientUserID, err)
			return nil
		}
		if len(filteredChanges) == 0 {
			return nil
		}
		if unmodified {
			if !sharedReady {
				sharedReady = true
				rawChanges, err := json.Marshal(filteredChanges)
				if err != nil {
					return nil
				}
				payload, err := json.Marshal(Message{
					Type:     "batch_update",
					SheetID:  sheetID,
					Changes:  rawChanges,
					UserID:   client.UserID,
					Username: client.Username,
					ClientID: client.ClientID,
				})
				if err != nil {
					return nil
				}
				sharedPayload = payload
			}
			return sharedPayload
		}
		rawChanges, err := json.Marshal(filteredChanges)
		if err != nil {
			return nil
		}
		payload, err := json.Marshal(Message{
			Type:     "batch_update",
			SheetID:  sheetID,
			Changes:  rawChanges,
			UserID:   client.UserID,
			Username: client.Username,
			ClientID: client.ClientID,
		})
		if err != nil {
			return nil
		}
		return payload
	})
}

func (h *WSHandler) validateMutationMessage(client *Client, msg *Message) ([]model.CellUpdate, error) {
	sheetID := h.Hub.CurrentSheetID(client)
	if sheetID == 0 || sheetID != msg.SheetID {
		return nil, fmt.Errorf("client is not joined to target sheet")
	}

	matrix, err := h.PermService.GetPermissionMatrix(sheetID, client.UserID)
	if err != nil {
		return nil, err
	}
	if !matrix.Sheet.CanEdit {
		return nil, fmt.Errorf("sheet edit permission denied")
	}

	switch msg.Type {
	case "cell_update":
		if err := h.validateCellChange(client, msg.Row, msg.Col); err != nil {
			return nil, err
		}
		return []model.CellUpdate{{
			SheetID: sheetID,
			Row:     msg.Row,
			Col:     msg.Col,
			Value:   msg.Value,
		}}, nil
	case "batch_update":
		var changes []model.CellUpdate
		if err := json.Unmarshal(msg.Changes, &changes); err != nil {
			return nil, fmt.Errorf("invalid batch payload: %w", err)
		}
		for _, change := range changes {
			if change.SheetID != sheetID {
				return nil, fmt.Errorf("batch contains mismatched sheet id")
			}
		}
		if len(changes) > 0 {
			// Build permission + protection cache once for the entire batch
			// instead of reloading and unmarshaling sheet.Config per cell.
			if err := h.SheetService.ValidateCellChangesForUser(client.UserID, sheetID, changes); err != nil {
				return nil, err
			}
		}
		return changes, nil
	case "row_insert":
		if err := h.validateRowMutation(client, msg.AfterRow); err != nil {
			return nil, err
		}
		return nil, h.SheetService.EnsureRowInsertionAllowed(client.UserID, sheetID, msg.AfterRow)
	case "row_delete":
		if err := h.validateRowMutation(client, msg.Row); err != nil {
			return nil, err
		}
		return nil, h.SheetService.EnsureRowDeletionAllowed(client.UserID, sheetID, msg.Row)
	}

	return nil, nil
}

func (h *WSHandler) validateCellChange(client *Client, row int, col string) error {
	sheetID := h.Hub.CurrentSheetID(client)
	allowed, err := h.PermService.CheckCellPermission(sheetID, client.UserID, col, row, "write")
	if err != nil {
		return err
	}
	if !allowed {
		return fmt.Errorf("cell write permission denied")
	}

	protected, _, err := h.SheetService.CheckProtection(sheetID, row, col, client.UserID)
	if err != nil {
		return err
	}
	if protected {
		return fmt.Errorf("cell is protected")
	}

	return nil
}

func (h *WSHandler) validateRowMutation(client *Client, row int) error {
	sheetID := h.Hub.CurrentSheetID(client)
	allowed, err := h.PermService.CheckCellPermission(sheetID, client.UserID, "", row, "write")
	if err != nil {
		return err
	}
	if !allowed {
		return fmt.Errorf("row write permission denied")
	}

	protected, _, err := h.SheetService.CheckProtection(sheetID, row, "", client.UserID)
	if err != nil {
		return err
	}
	if protected {
		return fmt.Errorf("row is protected")
	}

	return nil
}

func (h *WSHandler) writePump(conn *websocket.Conn, client *Client) {
	ticker := time.NewTicker(pingPeriod)
	defer func() {
		ticker.Stop()
		conn.Close()
	}()

	for {
		select {
		case message, ok := <-client.Send:
			conn.SetWriteDeadline(time.Now().Add(writeWait))
			if !ok {
				conn.WriteMessage(websocket.CloseMessage, []byte{})
				return
			}

			w, err := conn.NextWriter(websocket.TextMessage)
			if err != nil {
				return
			}
			writtenBytes := len(message)
			if _, err := w.Write(message); err != nil {
				_ = w.Close()
				return
			}
			// Coalesce queued messages into newline-delimited frames (parsed by
			// wsClient via split('\n')) so burst updates do not back up the send buffer.
			for coalesced := 1; coalesced < maxCoalescedWriteCount && writtenBytes < maxCoalescedWriteBytes; coalesced++ {
				select {
				case nextMsg, more := <-client.Send:
					if !more {
						_ = w.Close()
						return
					}
					if _, err := w.Write([]byte{'\n'}); err != nil {
						_ = w.Close()
						return
					}
					if _, err := w.Write(nextMsg); err != nil {
						_ = w.Close()
						return
					}
					writtenBytes += len(nextMsg) + 1
				default:
					coalesced = maxCoalescedWriteCount
				}
			}

			if err := w.Close(); err != nil {
				return
			}

		case <-ticker.C:
			conn.SetWriteDeadline(time.Now().Add(writeWait))
			if err := conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		}
	}
}
