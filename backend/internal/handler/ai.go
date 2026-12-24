package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"

	"yaerp/internal/model"
	"yaerp/internal/service"
	"yaerp/internal/ws"
	"yaerp/pkg/response"

	"github.com/gin-gonic/gin"
)

const (
	maxChatMessages     = 100
	maxChatMessageChars = 120000
	maxChatRequestChars = 2 * 1024 * 1024
	maxSpreadsheetOps   = 10000
)

type ERPPlatformPermissionsProvider interface {
	GetUserPermissionSummary(userID int64) (companyMode string, enabledModules []string, erpModules map[string]model.ERPEffectivePermission, err error)
}

type AIHandler struct {
	aiService     *service.AIService
	conversations *service.AIConversationService
	hub           *ws.Hub
	erpPlatform   ERPPlatformPermissionsProvider
}

func NewAIHandler(aiService *service.AIService, hub *ws.Hub) *AIHandler {
	return &AIHandler{aiService: aiService, hub: hub}
}

func (h *AIHandler) SetConversations(conversations *service.AIConversationService) {
	h.conversations = conversations
}

func (h *AIHandler) SetERPPlatform(provider ERPPlatformPermissionsProvider) {
	h.erpPlatform = provider
}

// ChatStream answers a legacy chat turn as a request-bound SSE stream. The web
// panel uses /ai/conversations/:id/turns for durable backend execution.
// ChatStream answers a chat turn as a Server-Sent Events stream.
//
// The response is a sequence of `data: {"type": ...}` lines. The browser reads
// them incrementally so assistants appear to type instead of blocking on a
// single JSON payload, and every tool call is announced before it runs.
func (h *AIHandler) ChatStream(c *gin.Context) {
	userID := c.GetInt64("user_id")

	var req service.ChatRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "invalid request body")
		return
	}
	if err := validateChatRequest(req); err != nil {
		response.BadRequest(c, err.Error())
		return
	}

	assistantID := int64(0)
	if req.AssistantID != nil {
		assistantID = *req.AssistantID
	}

	ctx := c.Request.Context()
	prepared, err := h.aiService.PrepareStream(userID, assistantID, req.Messages, req.Context)
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}

	flusher, ok := c.Writer.(http.Flusher)
	if !ok {
		response.ServerError(c, "当前服务器不支持流式响应")
		return
	}

	c.Header("Content-Type", "text/event-stream; charset=utf-8")
	c.Header("Cache-Control", "no-cache, no-transform")
	c.Header("Connection", "keep-alive")
	c.Header("X-Accel-Buffering", "no")
	c.Status(http.StatusOK)
	flusher.Flush()

	writeEvent := func(event service.AgentEvent) error {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		encoded, err := json.Marshal(event)
		if err != nil {
			return err
		}
		if _, err := fmt.Fprintf(c.Writer, "data: %s\n\n", encoded); err != nil {
			return err
		}
		flusher.Flush()
		return nil
	}

	result, runErr := h.aiService.RunPreparedStream(ctx, prepared, writeEvent)
	if runErr != nil {
		message := runErr.Error()
		if ctx.Err() != nil {
			message = "请求已取消"
		}
		_ = writeEvent(service.AgentEvent{Type: service.AgentEventError, Error: message, Result: result})
	}

	// The plain JSON payload is still delivered on the non-streaming endpoint;
	// the stream only needs to tell the client which sheets to refresh.
	if result != nil && h.hub != nil {
		excludeClientID := c.GetHeader("X-Client-Id")
		if runErr != nil {
			// The caller may have closed its SSE connection before receiving the
			// partial result. Broadcast to its websocket as well so an open sheet
			// still refreshes after a committed write.
			excludeClientID = ""
		}
		for _, sheetID := range result.ChangedSheetIDs {
			payload, _ := json.Marshal(ws.Message{
				Type:    "sheet_sync",
				SheetID: sheetID,
				UserID:  userID,
			})
			h.hub.BroadcastToSheetExceptClientID(sheetID, payload, excludeClientID)
		}
	}
}

// validateChatRequest applies the shared limits of the plain and streaming
// chat endpoints.
func validateChatRequest(req service.ChatRequest) error {
	if len(req.Messages) == 0 {
		return fmt.Errorf("messages cannot be empty")
	}
	if len(req.Messages) > maxChatMessages {
		return fmt.Errorf("messages cannot exceed %d items", maxChatMessages)
	}
	totalChars := 0
	for _, message := range req.Messages {
		if len(message.Content) > maxChatMessageChars {
			return fmt.Errorf("each message cannot exceed %d characters", maxChatMessageChars)
		}
		totalChars += len(message.Content)
	}
	if totalChars > maxChatRequestChars {
		return fmt.Errorf("message content cannot exceed %d characters", maxChatRequestChars)
	}
	return nil
}

func (h *AIHandler) Chat(c *gin.Context) {
	userID := c.GetInt64("user_id")

	var req service.ChatRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "invalid request body")
		return
	}

	if err := validateChatRequest(req); err != nil {
		response.BadRequest(c, err.Error())
		return
	}

	assistantID := int64(0)
	if req.AssistantID != nil {
		assistantID = *req.AssistantID
	}
	result, err := h.aiService.ChatWithContext(userID, assistantID, req.Messages, req.Context)
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}

	if h.hub != nil {
		for _, sheetID := range result.ChangedSheetIDs {
			payload, _ := json.Marshal(ws.Message{
				Type:    "sheet_sync",
				SheetID: sheetID,
				UserID:  userID,
			})
			h.hub.BroadcastToSheetExceptClientID(sheetID, payload, c.GetHeader("X-Client-Id"))
		}
	}

	response.OK(c, result)
}

// MyPermissions returns the effective permissions of the calling account so the
// web client can show every employee exactly which features and data they may
// use (the agent reads the same snapshot through get_my_permissions).
func (h *AIHandler) MyPermissions(c *gin.Context) {
	userID := c.GetInt64("user_id")
	snapshot, err := h.aiService.BuildUserPermissionSnapshot(userID)
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	if h.erpPlatform != nil {
		if companyMode, enabledModules, erpModules, pErr := h.erpPlatform.GetUserPermissionSummary(userID); pErr == nil {
			snapshot["company_mode"] = companyMode
			snapshot["enabled_erp_modules"] = enabledModules
			snapshot["erp_modules"] = erpModules
		}
	}
	response.OK(c, snapshot)
}

func (h *AIHandler) GetConfig(c *gin.Context) {
	status := h.aiService.GetConfig()
	response.OK(c, status)
}

type UpdateAIConfigRequest struct {
	Endpoint string `json:"endpoint"`
	APIKey   string `json:"api_key"`
	Model    string `json:"model"`
}

func (h *AIHandler) UpdateConfig(c *gin.Context) {
	var req UpdateAIConfigRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "invalid request body")
		return
	}
	if err := h.aiService.UpdateConfig(req.Endpoint, req.APIKey, req.Model); err != nil {
		response.ServerError(c, err.Error())
		return
	}

	response.OKMsg(c, "AI config updated")
}

func (h *AIHandler) GetTranslationEngine(c *gin.Context) {
	response.OK(c, h.aiService.GetTranslationEngine(false))
}

func (h *AIHandler) GetTranslationEngineAdmin(c *gin.Context) {
	response.OK(c, h.aiService.GetTranslationEngine(true))
}

func (h *AIHandler) UpdateTranslationEngine(c *gin.Context) {
	var req struct {
		Endpoint string `json:"endpoint"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "invalid request body")
		return
	}
	result, err := h.aiService.UpdateTranslationEngine(req.Endpoint)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, result)
}

func (h *AIHandler) TestTranslationEngine(c *gin.Context) {
	result, err := h.aiService.TestTranslationEngine()
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, result)
}

func (h *AIHandler) PreviewSpreadsheetPlan(c *gin.Context) {
	var req service.SpreadsheetPlanRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "invalid request body")
		return
	}

	result, err := h.aiService.PreviewSpreadsheetPlan(c.GetInt64("user_id"), 0, &req)
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}

	response.OK(c, result)
}

func (h *AIHandler) ApplySpreadsheetPlan(c *gin.Context) {
	userID := c.GetInt64("user_id")

	var req service.SpreadsheetApplyRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "invalid request body")
		return
	}
	if len(req.Operations) > maxSpreadsheetOps {
		response.BadRequest(c, fmt.Sprintf("operations cannot exceed %d items", maxSpreadsheetOps))
		return
	}

	if err := h.aiService.ApplySpreadsheetPlan(userID, req.Operations); err != nil {
		response.ServerError(c, err.Error())
		return
	}

	if h.hub != nil {
		touchedSheets := make(map[int64]struct{})
		for _, operation := range req.Operations {
			touchedSheets[operation.SheetID] = struct{}{}
		}
		for sheetID := range touchedSheets {
			payload, _ := json.Marshal(ws.Message{
				Type:    "sheet_sync",
				SheetID: sheetID,
				UserID:  userID,
			})
			h.hub.BroadcastToSheetExceptClientID(sheetID, payload, c.GetHeader("X-Client-Id"))
		}
	}

	response.OKMsg(c, "AI plan applied")
}

func (h *AIHandler) ApplyERPPlan(c *gin.Context) {
	var req service.ERPApplyRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "invalid request body")
		return
	}

	result, err := h.aiService.ApplyERPPlan(c.GetInt64("user_id"), req.PlanToken)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}

	response.OK(c, result)
}

func (h *AIHandler) PreviewERPOrderImport(c *gin.Context) {
	var req service.AITradeOrderPreviewRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	result, err := h.aiService.PreviewAITradeOrder(c.GetInt64("user_id"), &req)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, result)
}

func (h *AIHandler) ApplyERPOrderImport(c *gin.Context) {
	var req service.AITradeOrderApplyRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	result, err := h.aiService.ApplyAITradeOrder(c.GetInt64("user_id"), &req)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, result)
}

func (h *AIHandler) ListAvailableAssistants(c *gin.Context) {
	items, err := h.aiService.ListAIAssistants(false)
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, items)
}

func (h *AIHandler) ListAssistants(c *gin.Context) {
	items, err := h.aiService.ListAIAssistants(true)
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, items)
}

func (h *AIHandler) CreateAssistant(c *gin.Context) {
	var req model.AIAssistantInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	item, err := h.aiService.CreateAIAssistant(c.GetInt64("user_id"), &req)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, item)
}

func (h *AIHandler) UpdateAssistant(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		response.BadRequest(c, "invalid assistant id")
		return
	}
	var req model.AIAssistantInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	item, err := h.aiService.UpdateAIAssistant(id, &req)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, item)
}

func (h *AIHandler) DeleteAssistant(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		response.BadRequest(c, "invalid assistant id")
		return
	}
	if err := h.aiService.DeleteAIAssistant(id); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "AI assistant deleted")
}

func (h *AIHandler) SetDefaultAssistant(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		response.BadRequest(c, "invalid assistant id")
		return
	}
	item, err := h.aiService.SetDefaultAIAssistant(id)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, item)
}

func (h *AIHandler) TestAssistant(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		response.BadRequest(c, "invalid assistant id")
		return
	}
	result, err := h.aiService.TestAIAssistant(id)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, result)
}

func (h *AIHandler) ListSummaryPages(c *gin.Context) {
	items, err := h.aiService.ListAISummaryPages(c.GetInt64("user_id"))
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, items)
}

func (h *AIHandler) GenerateSummaryPage(c *gin.Context) {
	var req model.AISummaryGenerateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	item, err := h.aiService.GenerateAISummaryPage(c.GetInt64("user_id"), &req)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, item)
}

// GenerateSummaryPageStream generates a summary page and streams the analysis
// steps (tool_start/tool_end/notice) as server-sent events, ending with an
// "agent_end" event carrying the page or an "error" event.
func (h *AIHandler) GenerateSummaryPageStream(c *gin.Context) {
	var req model.AISummaryGenerateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	flusher, ok := c.Writer.(http.Flusher)
	if !ok {
		response.ServerError(c, "当前服务器不支持流式响应")
		return
	}
	c.Header("Content-Type", "text/event-stream; charset=utf-8")
	c.Header("Cache-Control", "no-cache, no-transform")
	c.Header("Connection", "keep-alive")
	c.Header("X-Accel-Buffering", "no")
	c.Status(http.StatusOK)
	flusher.Flush()

	ctx := c.Request.Context()
	write := func(payload any) error {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		encoded, err := json.Marshal(payload)
		if err != nil {
			return err
		}
		if _, err := fmt.Fprintf(c.Writer, "data: %s\n\n", encoded); err != nil {
			return err
		}
		flusher.Flush()
		return nil
	}
	// Only progress events go to the browser; streamed model text is the JSON
	// report being written and is not useful to show.
	emit := func(event service.AgentEvent) error {
		switch event.Type {
		case service.AgentEventToolStart, service.AgentEventToolEnd, service.AgentEventTurnStart:
			return write(event)
		case service.AgentEventError:
			return write(map[string]any{"type": "notice", "message": event.Error})
		}
		return nil
	}
	page, err := h.aiService.GenerateAISummaryPageWithProgress(ctx, c.GetInt64("user_id"), &req, emit)
	if err != nil {
		_ = write(map[string]any{"type": "error", "error": err.Error()})
		return
	}
	_ = write(map[string]any{"type": "agent_end", "page": page})
}

func (h *AIHandler) GetSummaryPage(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		response.BadRequest(c, "invalid summary id")
		return
	}
	item, err := h.aiService.GetAISummaryPage(c.GetInt64("user_id"), id)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, item)
}

func (h *AIHandler) UpdateSummaryPage(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		response.BadRequest(c, "invalid summary id")
		return
	}
	var req model.AISummaryUpdateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	item, err := h.aiService.UpdateAISummaryPage(c.GetInt64("user_id"), id, &req)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, item)
}

func (h *AIHandler) DeleteSummaryPage(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		response.BadRequest(c, "invalid summary id")
		return
	}
	if err := h.aiService.DeleteAISummaryPage(c.GetInt64("user_id"), id); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "AI summary page deleted")
}
