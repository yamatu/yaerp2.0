package handler

import (
	"errors"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"yaerp/internal/model"
	"yaerp/internal/service"
	"yaerp/pkg/response"
)

func (h *TradeHandler) GetOrderTracking(c *gin.Context) {
	orderID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || orderID <= 0 {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	refresh := c.Query("refresh") == "1" || strings.EqualFold(c.Query("refresh"), "true")
	phoneTail := strings.TrimSpace(c.Query("phone_tail"))
	result, err := h.service.GetOrderTracking(c.Request.Context(), c.GetInt64("user_id"), orderID, refresh, phoneTail)
	if err != nil {
		if strings.Contains(err.Error(), "无权访问") {
			response.Forbidden(c, err.Error())
			return
		}
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, result)
}

func (h *TradeHandler) QueryAdhocTracking(c *gin.Context) {
	var req model.TradeTrackingQueryRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "请填写物流单号")
		return
	}
	result, err := h.service.QueryAdhocTracking(c.Request.Context(), c.GetInt64("user_id"), &req)
	if err != nil {
		if strings.Contains(err.Error(), "无权") {
			response.Forbidden(c, err.Error())
			return
		}
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, result)
}

func (h *TradeHandler) GetTrackingSettings(c *gin.Context) {
	view, err := h.service.GetTrackingSettings(c.GetInt64("user_id"))
	if err != nil {
		if errors.Is(err, service.ErrTradeQuoteSheetDenied) || strings.Contains(err.Error(), "管理员") {
			response.Forbidden(c, "只有管理员可以查看物流追踪接口配置")
			return
		}
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, view)
}

func (h *TradeHandler) UpdateTrackingSettings(c *gin.Context) {
	var req model.UpdateTradeTrackingSettingsRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	view, err := h.service.UpdateTrackingSettings(c.GetInt64("user_id"), &req)
	if err != nil {
		if strings.Contains(err.Error(), "管理员") {
			response.Forbidden(c, err.Error())
			return
		}
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, view)
}
