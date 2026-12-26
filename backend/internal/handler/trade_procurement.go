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

	// Salesperson directory (with real display names) for procurement quote attribution
	api.GET("/trade/salespersons", h.ListTradeSalespersons)

	// Dedicated Procurement Quotes workbench (cost / supplier / website / Taobao link / weight / photos / callable price)
	// Strictly 403 for sales & quotation seats!
	api.GET("/trade/procurement-quotes", h.ListProcurementQuotes)
	api.POST("/trade/procurement-quotes", h.CreateProcurementQuote)
	api.PUT("/trade/procurement-quotes/:id", h.UpdateProcurementQuote)
	api.DELETE("/trade/procurement-quotes/:id", h.DeleteProcurementQuote)
	api.POST("/trade/procurement-quotes/:id/images", h.UploadProcurementQuoteImage)
	api.DELETE("/trade/procurement-quotes/:id/images/:imageId", h.DeleteProcurementQuoteImage)

	// Zero-cost Callable Quotes library for salespersons (strictly zero cost/supplier/website/link fields)
	api.GET("/trade/callable-quotes", h.ListCallableQuotes)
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

func (h *TradeHandler) ListTradeSalespersons(c *gin.Context) {
	res, err := h.service.ListTradeSalespersons(c.GetInt64("user_id"))
	if errors.Is(err, service.ErrTradeCallableQuoteForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *TradeHandler) ListProcurementQuotes(c *gin.Context) {
	var filter model.TradeProcurementQuoteFilter
	filter.Search = c.Query("search")
	filter.WebsiteName = strings.TrimSpace(c.Query("supplier_website_name"))
	if filter.WebsiteName == "" {
		filter.WebsiteName = strings.TrimSpace(c.Query("website_name"))
	}
	if raw := strings.TrimSpace(c.Query("salesperson_id")); raw != "" {
		if id, err := strconv.ParseInt(raw, 10, 64); err == nil && id > 0 {
			filter.SalespersonID = id
		} else {
			response.BadRequest(c, "无效的业务员编号")
			return
		}
	}
	if raw := strings.TrimSpace(c.Query("order_id")); raw != "" {
		if id, err := strconv.ParseInt(raw, 10, 64); err == nil && id > 0 {
			filter.OrderID = id
		} else {
			response.BadRequest(c, "无效的业务单编号")
			return
		}
	}
	if raw := strings.TrimSpace(c.Query("supplier_id")); raw != "" {
		if id, err := strconv.ParseInt(raw, 10, 64); err == nil && id > 0 {
			filter.SupplierID = id
		} else {
			response.BadRequest(c, "无效的供应商编号")
			return
		}
	}
	if raw := strings.TrimSpace(c.Query("limit")); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 {
			filter.Limit = n
		}
	}
	list, err := h.service.ListProcurementQuotes(c.GetInt64("user_id"), filter)
	if errors.Is(err, service.ErrTradeProcurementQuoteForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, list)
}

func (h *TradeHandler) CreateProcurementQuote(c *gin.Context) {
	var request model.SaveTradeProcurementQuoteRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	quote, err := h.service.CreateProcurementQuote(c.GetInt64("user_id"), &request)
	if errors.Is(err, service.ErrTradeProcurementQuoteForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, quote)
}

func (h *TradeHandler) UpdateProcurementQuote(c *gin.Context) {
	quoteID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的核价记录编号")
		return
	}
	var request model.SaveTradeProcurementQuoteRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	quote, err := h.service.UpdateProcurementQuote(c.GetInt64("user_id"), quoteID, &request)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "核价记录不存在")
		return
	}
	if errors.Is(err, service.ErrTradeProcurementQuoteForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, quote)
}

func (h *TradeHandler) DeleteProcurementQuote(c *gin.Context) {
	quoteID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的核价记录编号")
		return
	}
	err = h.service.DeleteProcurementQuote(c.GetInt64("user_id"), quoteID)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "核价记录不存在")
		return
	}
	if errors.Is(err, service.ErrTradeProcurementQuoteForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, gin.H{"deleted": true})
}

func (h *TradeHandler) UploadProcurementQuoteImage(c *gin.Context) {
	quoteID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的核价记录编号")
		return
	}
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		response.BadRequest(c, "请选择要上传的产品图片")
		return
	}
	defer file.Close()
	img, err := h.service.UploadProcurementQuoteImage(
		c.GetInt64("user_id"), quoteID, c.PostForm("caption"), file, header,
	)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "核价记录不存在")
		return
	}
	if errors.Is(err, service.ErrTradeProcurementQuoteForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, img)
}

func (h *TradeHandler) DeleteProcurementQuoteImage(c *gin.Context) {
	quoteID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的核价记录编号")
		return
	}
	imageID, err := parseIDParam(c, "imageId")
	if err != nil {
		response.BadRequest(c, "无效的图片编号")
		return
	}
	quote, err := h.service.DeleteProcurementQuoteImage(c.GetInt64("user_id"), quoteID, imageID)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "核价记录不存在")
		return
	}
	if errors.Is(err, service.ErrTradeProcurementQuoteForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, quote)
}

func (h *TradeHandler) ListCallableQuotes(c *gin.Context) {
	var salespersonID, orderID int64
	if raw := strings.TrimSpace(c.Query("salesperson_id")); raw != "" {
		if id, err := strconv.ParseInt(raw, 10, 64); err == nil && id > 0 {
			salespersonID = id
		} else {
			response.BadRequest(c, "无效的业务员编号")
			return
		}
	}
	if raw := strings.TrimSpace(c.Query("order_id")); raw != "" {
		if id, err := strconv.ParseInt(raw, 10, 64); err == nil && id > 0 {
			orderID = id
		} else {
			response.BadRequest(c, "无效的业务单编号")
			return
		}
	}
	limit := 0
	if raw := strings.TrimSpace(c.Query("limit")); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 {
			limit = n
		}
	}
	list, err := h.service.ListCallableQuotes(
		c.GetInt64("user_id"),
		c.Query("search"),
		salespersonID,
		orderID,
		limit,
	)
	if errors.Is(err, service.ErrTradeCallableQuoteForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, list)
}
