package handler

import (
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"yaerp/internal/model"
	"yaerp/internal/service"
	"yaerp/pkg/response"
)

type OrdoroSyncHandler struct {
	scheduler *service.OrdoroScheduler
}

func NewOrdoroSyncHandler(scheduler *service.OrdoroScheduler) *OrdoroSyncHandler {
	return &OrdoroSyncHandler{scheduler: scheduler}
}

func ordoroSyncImpersonationFlags(c *gin.Context) (impersonating bool, canEdit bool) {
	impersonating = c.GetBool("impersonating")
	if !impersonating {
		return false, true
	}
	v, exists := c.Get("impersonation_can_edit")
	if !exists {
		return true, false
	}
	b, _ := v.(bool)
	return true, b
}

func parseOptionalPositiveInt64Query(c *gin.Context, key string) (int64, bool) {
	raw := strings.TrimSpace(c.Query(key))
	if raw == "" {
		return 0, true
	}
	v, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || v <= 0 {
		response.BadRequest(c, "无效的参数："+key)
		return 0, false
	}
	return v, true
}

func writeOrdoroSyncError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, service.ErrOrdoroSyncForbidden):
		response.Forbidden(c, err.Error())
	case errors.Is(err, service.ErrOrdoroSyncAlreadyRunning):
		response.ErrorCode(c, http.StatusConflict, "ORDORO_SYNC_ALREADY_RUNNING", err.Error())
	case errors.Is(err, service.ErrOrdoroSyncNotConfigured), errors.Is(err, service.ErrOrdoroSyncInvalidConfig):
		response.BadRequest(c, err.Error())
	default:
		response.BadRequest(c, err.Error())
	}
}

// GetAutoSync handles GET /api/trade/ordoro/auto-sync.
func (h *OrdoroSyncHandler) GetAutoSync(c *gin.Context) {
	targetID, ok := parseOptionalPositiveInt64Query(c, "user_id")
	if !ok {
		return
	}
	runsLimit, _ := strconv.Atoi(strings.TrimSpace(c.Query("runs_limit")))
	impersonating, canEdit := ordoroSyncImpersonationFlags(c)
	state, err := h.scheduler.GetAutoSyncState(
		c.GetInt64("user_id"), realOperatorID(c), targetID, impersonating, canEdit, runsLimit,
	)
	if err != nil {
		writeOrdoroSyncError(c, err)
		return
	}
	response.OK(c, state)
}

// UpdateAutoSync handles PUT /api/trade/ordoro/auto-sync.
func (h *OrdoroSyncHandler) UpdateAutoSync(c *gin.Context) {
	impersonating, canEdit := ordoroSyncImpersonationFlags(c)
	if impersonating && !canEdit {
		response.Forbidden(c, "当前附着模式为只读权限，不能修改 Ordoro 自动同步配置")
		return
	}
	var req model.UpdateTradeOrdoroAutoSyncRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "自动同步配置格式无效")
		return
	}
	if req.UserID < 0 {
		response.BadRequest(c, "无效的参数：user_id")
		return
	}
	if req.UserID == 0 {
		targetID, ok := parseOptionalPositiveInt64Query(c, "user_id")
		if !ok {
			return
		}
		req.UserID = targetID
	}
	state, err := h.scheduler.UpdateAutoSyncConfig(
		c.GetInt64("user_id"), realOperatorID(c), impersonating, canEdit, &req,
	)
	if err != nil {
		writeOrdoroSyncError(c, err)
		return
	}
	response.OK(c, state)
}

// TriggerManualSync handles POST /api/trade/ordoro/auto-sync/run.
func (h *OrdoroSyncHandler) TriggerManualSync(c *gin.Context) {
	impersonating, canEdit := ordoroSyncImpersonationFlags(c)
	if impersonating && !canEdit {
		response.Forbidden(c, "当前附着模式为只读权限，不能触发 Ordoro 同步")
		return
	}
	var req model.TriggerTradeOrdoroAutoSyncRequest
	if c.Request.Body != nil {
		if err := c.ShouldBindJSON(&req); err != nil && !errors.Is(err, io.EOF) {
			response.BadRequest(c, "触发同步请求参数无效")
			return
		}
	}
	if req.UserID < 0 {
		response.BadRequest(c, "无效的参数：user_id")
		return
	}
	targetID := req.UserID
	if targetID == 0 {
		parsed, ok := parseOptionalPositiveInt64Query(c, "user_id")
		if !ok {
			return
		}
		targetID = parsed
	}
	res, err := h.scheduler.TriggerManualSync(
		c.Request.Context(), c.GetInt64("user_id"), realOperatorID(c), targetID, impersonating, canEdit,
	)
	if err != nil {
		writeOrdoroSyncError(c, err)
		return
	}
	response.OK(c, res)
}

// ListSyncRuns handles GET /api/trade/ordoro/auto-sync/runs.
func (h *OrdoroSyncHandler) ListSyncRuns(c *gin.Context) {
	targetID, ok := parseOptionalPositiveInt64Query(c, "user_id")
	if !ok {
		return
	}
	page, _ := strconv.Atoi(strings.TrimSpace(c.Query("page")))
	if page < 1 {
		page = 1
	}
	size, _ := strconv.Atoi(strings.TrimSpace(c.Query("size")))
	if size <= 0 {
		size = 20
	}
	if size > 100 {
		size = 100
	}
	status := strings.TrimSpace(c.Query("status"))
	triggerType := strings.TrimSpace(c.Query("trigger_type"))
	runs, total, err := h.scheduler.ListSyncRuns(
		c.GetInt64("user_id"), realOperatorID(c), targetID, page, size, status, triggerType,
	)
	if err != nil {
		writeOrdoroSyncError(c, err)
		return
	}
	response.OKPage(c, runs, total, page, size)
}

// GetOverview handles GET /api/trade/ordoro/auto-sync/overview.
func (h *OrdoroSyncHandler) GetOverview(c *gin.Context) {
	overview, err := h.scheduler.GetOverview(c.GetInt64("user_id"), realOperatorID(c))
	if err != nil {
		writeOrdoroSyncError(c, err)
		return
	}
	response.OK(c, overview)
}
