package handler

import (
	"database/sql"
	"errors"

	"github.com/gin-gonic/gin"

	"yaerp/internal/model"
	"yaerp/internal/service"
	"yaerp/pkg/response"
)

// RegisterProcurementRoutes wires the dedicated procurement workbench and
// receiving-handoff endpoints onto the authenticated /api router group.
// All endpoints inherit AuthMiddleware (JWT + X-Act-As-User-Id impersonation +
// read-only impersonation write blocking).
func (h *TradeHandler) RegisterProcurementRoutes(api *gin.RouterGroup) {
	api.GET("/trade/procurement/queue", h.ProcurementQueue)
	api.PUT("/trade/orders/:id/procurement", h.UpdateOrderProcurement)
	api.POST("/trade/orders/batch-procurement", h.BatchUpdateProcurement)
	api.POST("/trade/orders/:id/receiving/receive-all", h.MarkOrderAllReceived)
	api.PUT("/trade/orders/:id/owner", h.UpdateOrderOwner)
	api.PUT("/trade/customers/:id/owner", h.UpdateCustomerOwner)
}

func (h *TradeHandler) ProcurementQueue(c *gin.Context) {
	queue, err := h.service.ProcurementQueue(c.GetInt64("user_id"), c.Query("search"))
	if errors.Is(err, service.ErrTradeProcurementForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, queue)
}

func (h *TradeHandler) UpdateOrderProcurement(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.UpdateTradeProcurementRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.UpdateOrderProcurement(c.GetInt64("user_id"), orderID, &request)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "业务单不存在或无权访问")
		return
	}
	if errors.Is(err, service.ErrTradeProcurementForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) BatchUpdateProcurement(c *gin.Context) {
	var request model.BatchTradeProcurementRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	result, err := h.service.BatchUpdateProcurement(c.GetInt64("user_id"), &request)
	if errors.Is(err, service.ErrTradeProcurementForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, result)
}

func (h *TradeHandler) MarkOrderAllReceived(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.MarkOrderAllReceivedRequest
	if c.Request.ContentLength > 0 {
		if err := c.ShouldBindJSON(&request); err != nil {
			response.BadRequest(c, err.Error())
			return
		}
	}
	order, err := h.service.MarkOrderAllReceived(c.GetInt64("user_id"), orderID, &request)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "业务单不存在或无权访问")
		return
	}
	if errors.Is(err, service.ErrTradeProcurementForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) UpdateOrderOwner(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.UpdateTradeOrderOwnerRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.UpdateOrderOwner(c.GetInt64("user_id"), orderID, request.OwnerID)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "业务单不存在或无权访问")
		return
	}
	if errors.Is(err, service.ErrTradeProcurementForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) UpdateCustomerOwner(c *gin.Context) {
	customerID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的客户编号")
		return
	}
	var request model.UpdateTradeCustomerOwnerRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	customer, err := h.service.UpdateCustomerOwner(c.GetInt64("user_id"), customerID, request.OwnerID)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "客户不存在或无权访问")
		return
	}
	if errors.Is(err, service.ErrTradeProcurementForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, customer)
}
