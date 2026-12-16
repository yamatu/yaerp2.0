package handler

import (
	"errors"
	"strconv"

	"github.com/gin-gonic/gin"

	"yaerp/internal/model"
	"yaerp/internal/service"
	"yaerp/pkg/response"
)

func (h *TradeHandler) ListQuoteSheetCandidates(c *gin.Context) {
	items, err := h.service.ListQuoteSheetCandidates(c.GetInt64("user_id"), c.Query("search"))
	if err != nil {
		if errors.Is(err, service.ErrTradeQuoteSheetDenied) {
			response.Forbidden(c, err.Error())
			return
		}
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, items)
}

func (h *TradeHandler) ListQuoteSheetBindings(c *gin.Context) {
	items, err := h.service.ListQuoteSheetBindings(c.GetInt64("user_id"))
	if err != nil {
		if errors.Is(err, service.ErrTradeQuoteSheetDenied) {
			response.Forbidden(c, err.Error())
			return
		}
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, items)
}

func (h *TradeHandler) CreateQuoteSheetBinding(c *gin.Context) {
	var req model.SaveTradeQuoteSheetBindingRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	saved, err := h.service.SaveQuoteSheetBinding(c.GetInt64("user_id"), 0, &req)
	if err != nil {
		if errors.Is(err, service.ErrTradeQuoteSheetDenied) {
			response.Forbidden(c, err.Error())
			return
		}
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, saved)
}

func (h *TradeHandler) UpdateQuoteSheetBinding(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		response.BadRequest(c, "无效的报价表关联编号")
		return
	}
	var req model.SaveTradeQuoteSheetBindingRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	saved, err := h.service.SaveQuoteSheetBinding(c.GetInt64("user_id"), id, &req)
	if err != nil {
		if errors.Is(err, service.ErrTradeQuoteSheetDenied) {
			response.Forbidden(c, err.Error())
			return
		}
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, saved)
}

func (h *TradeHandler) DeleteQuoteSheetBinding(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		response.BadRequest(c, "无效的报价表关联编号")
		return
	}
	if err := h.service.DeleteQuoteSheetBinding(c.GetInt64("user_id"), id); err != nil {
		if errors.Is(err, service.ErrTradeQuoteSheetDenied) {
			response.Forbidden(c, err.Error())
			return
		}
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, gin.H{"deleted": true})
}

func (h *TradeHandler) PreviewQuoteSheet(c *gin.Context) {
	var req model.TradeQuoteSheetPreviewRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	preview, err := h.service.PreviewQuoteSheet(c.GetInt64("user_id"), &req)
	if err != nil {
		if errors.Is(err, service.ErrTradeQuoteSheetDenied) {
			response.Forbidden(c, err.Error())
			return
		}
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, preview)
}

func (h *TradeHandler) SearchQuoteSheetMatches(c *gin.Context) {
	limit, _ := strconv.Atoi(c.Query("limit"))
	bindingID, _ := strconv.ParseInt(c.Query("binding_id"), 10, 64)
	result, err := h.service.SearchQuoteSheetMatches(
		c.GetInt64("user_id"),
		c.Query("q"),
		c.Query("supplier"),
		bindingID,
		c.Query("sort"),
		limit,
	)
	if err != nil {
		if errors.Is(err, service.ErrTradeQuoteSheetDenied) {
			response.Forbidden(c, err.Error())
			return
		}
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, result)
}

func (h *TradeHandler) BatchMatchQuoteSheetSKUs(c *gin.Context) {
	var req model.TradeQuoteSheetBatchMatchRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	result, err := h.service.BatchMatchQuoteSheetSKUs(c.GetInt64("user_id"), &req)
	if err != nil {
		if errors.Is(err, service.ErrTradeQuoteSheetDenied) {
			response.Forbidden(c, err.Error())
			return
		}
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, result)
}
