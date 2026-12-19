package handler

import (
	"database/sql"
	"errors"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"yaerp/internal/model"
	"yaerp/internal/service"
	"yaerp/pkg/response"
)

func (h *TradeHandler) ListQuoteFollowups(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	followups, err := h.service.ListQuoteFollowups(c.GetInt64("user_id"), orderID)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "业务单不存在或无权访问")
		return
	}
	if errors.Is(err, service.ErrTradeFollowupForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, followups)
}

func (h *TradeHandler) CreateQuoteFollowup(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.CreateTradeQuoteFollowupRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.CreateQuoteFollowup(c.GetInt64("user_id"), orderID, &request)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "业务单不存在或无权访问")
		return
	}
	if errors.Is(err, service.ErrTradeFollowupForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) DeleteQuoteFollowup(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	followupID, err := parseIDParam(c, "followupId")
	if err != nil {
		response.BadRequest(c, "无效的跟进记录编号")
		return
	}
	order, err := h.service.DeleteQuoteFollowup(c.GetInt64("user_id"), orderID, followupID)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "跟进记录不存在或无权访问")
		return
	}
	if errors.Is(err, service.ErrTradeFollowupForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) ConvertQuoteToOrder(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.ConvertTradeQuoteToOrderRequest
	if c.Request.ContentLength > 0 {
		if err := c.ShouldBindJSON(&request); err != nil {
			response.BadRequest(c, err.Error())
			return
		}
	}
	order, err := h.service.ConvertQuoteToOrder(c.GetInt64("user_id"), orderID, &request)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "业务单不存在或无权访问")
		return
	}
	if errors.Is(err, service.ErrTradeFollowupForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) SupplierQuoteHistory(c *gin.Context) {
	var supplierID int64
	if raw := strings.TrimSpace(c.Query("supplier_id")); raw != "" {
		parsed, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || parsed < 0 {
			response.BadRequest(c, "无效的供应商编号")
			return
		}
		supplierID = parsed
	}
	limit, _ := strconv.Atoi(strings.TrimSpace(c.Query("limit")))
	result, err := h.service.ListSupplierQuoteHistory(c.GetInt64("user_id"), c.Query("search"), supplierID, limit)
	if errors.Is(err, service.ErrTradeSupplierHistoryForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, result)
}
