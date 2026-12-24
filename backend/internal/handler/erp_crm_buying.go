package handler

import (
	"database/sql"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/lib/pq"

	"yaerp/internal/model"
	"yaerp/internal/service"
	"yaerp/pkg/response"
)

type ERPCRMBuyingHandler struct {
	svc *service.ERPCRMBuyingService
}

func NewERPCRMBuyingHandler(svc *service.ERPCRMBuyingService) *ERPCRMBuyingHandler {
	return &ERPCRMBuyingHandler{svc: svc}
}

// RegisterCRMRoutes mounts all CRM Sales Pipeline & Credit Governance routes under `/erp/crm`.
func (h *ERPCRMBuyingHandler) RegisterCRMRoutes(api *gin.RouterGroup, moduleGuard gin.HandlerFunc) {
	crm := api.Group("/erp/crm")
	if moduleGuard != nil {
		crm.Use(moduleGuard)
	}
	{
		// Sales Stages
		crm.GET("/stages", h.ListSalesStages)
		crm.POST("/stages", h.CreateSalesStage)
		crm.PUT("/stages/:id", h.UpdateSalesStage)
		crm.DELETE("/stages/:id", h.DeleteSalesStage)

		// Leads & Public Pool
		crm.GET("/leads", h.ListLeads)
		crm.GET("/leads/pool", h.ListLeadPool)
		crm.GET("/leads/:id", h.GetLead)
		crm.POST("/leads", h.CreateLead)
		crm.PUT("/leads/:id", h.UpdateLead)
		crm.DELETE("/leads/:id", h.DeleteLead)
		crm.POST("/leads/:id/claim", h.ClaimLead)
		crm.POST("/leads/:id/release", h.ReleaseLead)
		crm.POST("/leads/:id/convert", h.ConvertLead)

		// Opportunities & Kanban Stage Transitions
		crm.GET("/opportunities", h.ListOpportunities)
		crm.GET("/opportunities/:id", h.GetOpportunity)
		crm.POST("/opportunities", h.CreateOpportunity)
		crm.PUT("/opportunities/:id", h.UpdateOpportunity)
		crm.PUT("/opportunities/:id/stage", h.TransitionOpportunityStage)
		crm.DELETE("/opportunities/:id", h.DeleteOpportunity)
		crm.POST("/opportunities/:id/convert-to-trade-order", h.ConvertOpportunityToTradeOrder)

		// Unified Follow-Up Activities
		crm.GET("/activities", h.ListActivities)
		crm.GET("/activities/due-today", h.ListDueTodayActivities)
		crm.POST("/activities", h.CreateActivity)
		crm.PUT("/activities/:id", h.UpdateActivity)
		crm.DELETE("/activities/:id", h.DeleteActivity)

		// B2B Customer Credit Controls (Strictly decoupled from trade_customer_credit_entries)
		crm.GET("/credit-controls", h.ListCreditControls)
		crm.GET("/credit-controls/:customer_id", h.GetCreditControl)
		crm.PUT("/credit-controls/:customer_id", h.UpdateCreditControl)

		// Blanket Orders (Selling)
		crm.GET("/blanket-orders", h.ListBlanketOrders)
		crm.GET("/blanket-orders/:id", h.GetBlanketOrder)
		crm.POST("/blanket-orders", h.CreateBlanketOrder)
		crm.PUT("/blanket-orders/:id", h.UpdateBlanketOrder)
		crm.DELETE("/blanket-orders/:id", h.DeleteBlanketOrder)

		// Sales Partners & Order Sales Team
		crm.GET("/sales-partners", h.ListSalesPartners)
		crm.POST("/sales-partners", h.CreateSalesPartner)
		crm.PUT("/sales-partners/:id", h.UpdateSalesPartner)
		crm.DELETE("/sales-partners/:id", h.DeleteSalesPartner)
		crm.GET("/sales-partners/orders/:order_id/team", h.ListOrderSalesTeam)
		crm.PUT("/sales-partners/orders/:order_id/team", h.SaveOrderSalesTeam)

		// CRM Dashboard
		crm.GET("/dashboard", h.GetCRMDashboard)
	}
}

// RegisterBuyingRoutes mounts all Procurement & Supplier Governance routes under `/erp/buying`.
func (h *ERPCRMBuyingHandler) RegisterBuyingRoutes(api *gin.RouterGroup, moduleGuard gin.HandlerFunc) {
	buying := api.Group("/erp/buying")
	if moduleGuard != nil {
		buying.Use(moduleGuard)
	}
	{
		// Supplier Governance Lookup
		buying.GET("/suppliers", h.ListSuppliersGovernance)

		// Material Requests
		buying.GET("/material-requests", h.ListMaterialRequests)
		buying.GET("/material-requests/:id", h.GetMaterialRequest)
		buying.POST("/material-requests", h.CreateMaterialRequest)
		buying.PUT("/material-requests/:id", h.UpdateMaterialRequest)
		buying.DELETE("/material-requests/:id", h.DeleteMaterialRequest)
		buying.POST("/material-requests/:id/submit", h.SubmitMaterialRequest)
		buying.POST("/material-requests/:id/cancel", h.CancelMaterialRequest)
		buying.POST("/material-requests/from-low-stock", h.GenerateMRFromLowStock)

		// RFQs & Multi-Supplier Comparison Matrix
		buying.GET("/rfqs", h.ListRFQs)
		buying.GET("/rfqs/:id", h.GetRFQ)
		buying.POST("/rfqs", h.CreateRFQ)
		buying.PUT("/rfqs/:id", h.UpdateRFQ)
		buying.DELETE("/rfqs/:id", h.DeleteRFQ)
		buying.POST("/rfqs/:id/submit", h.SubmitRFQ)
		buying.POST("/rfqs/:id/quotes", h.RecordRFQQuotes)
		buying.GET("/rfqs/:id/comparison", h.GetRFQComparison)
		buying.POST("/rfqs/:id/award", h.AwardRFQ)

		// Purchase Orders, Trade Consolidation & Receiving
		buying.GET("/purchase-orders", h.ListPurchaseOrders)
		buying.GET("/purchase-orders/:id", h.GetPurchaseOrder)
		buying.POST("/purchase-orders", h.CreatePurchaseOrder)
		buying.PUT("/purchase-orders/:id", h.UpdatePurchaseOrder)
		buying.DELETE("/purchase-orders/:id", h.DeletePurchaseOrder)
		buying.POST("/purchase-orders/:id/submit", h.SubmitPurchaseOrder)
		buying.POST("/purchase-orders/:id/cancel", h.CancelPurchaseOrder)
		buying.POST("/purchase-orders/consolidate-from-trade", h.ConsolidatePOFromTrade)
		buying.POST("/purchase-orders/:id/receive", h.ReceivePurchaseOrder)

		// Supplier Performance Scorecards
		buying.GET("/supplier-scorecards", h.ListSupplierScorecards)
		buying.GET("/supplier-scorecards/:supplier_id", h.GetSupplierScorecard)
		buying.POST("/supplier-scorecards", h.SaveSupplierScorecard)
		buying.PUT("/supplier-scorecards/:id", h.UpdateSupplierScorecard)
		buying.DELETE("/supplier-scorecards/:id", h.DeleteSupplierScorecard)
		buying.POST("/supplier-scorecards/recalculate", h.RecalculateSupplierScorecards)

		// Buying Dashboard
		buying.GET("/dashboard", h.GetBuyingDashboard)
	}
}

func handleCRMBuyingError(c *gin.Context, err error) {
	if err == nil {
		return
	}
	switch {
	case errors.Is(err, service.ErrERPModuleDisabled):
		response.ErrorCode(c, http.StatusForbidden, "MODULE_DISABLED", err.Error())
	case errors.Is(err, service.ErrERPPermissionDenied):
		response.Forbidden(c, err.Error())
	case errors.Is(err, service.ErrERPBuyingSupplierBlocked):
		response.ErrorCode(c, http.StatusForbidden, "SUPPLIER_BLOCKED", err.Error())
	case errors.Is(err, service.ErrERPCreditLimitExceeded):
		response.ErrorCode(c, http.StatusForbidden, "CREDIT_LIMIT_EXCEEDED", err.Error())
	case errors.Is(err, service.ErrERPInvalidInput):
		response.BadRequest(c, err.Error())
	case errors.Is(err, service.ErrERPNotFound), errors.Is(err, sql.ErrNoRows):
		response.NotFound(c, "记录不存在")
	default:
		var pqErr *pq.Error
		if errors.As(err, &pqErr) {
			switch pqErr.Code {
			case "23505":
				response.Conflict(c, "单据编号或记录已存在，请检查是否重复")
				return
			case "23503":
				response.BadRequest(c, "关联记录不存在或正在被其他单据引用")
				return
			}
		}
		response.ServerError(c, err.Error())
	}
}

func crmBuyingParseOptionalInt64Query(c *gin.Context, key string) *int64 {
	raw := strings.TrimSpace(c.Query(key))
	if raw == "" {
		return nil
	}
	v, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || v <= 0 {
		return nil
	}
	return &v
}

func crmBuyingParsePageSizeQuery(c *gin.Context) (int, int) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	size, _ := strconv.Atoi(c.DefaultQuery("size", "20"))
	if page <= 0 {
		page = 1
	}
	if size <= 0 || size > 200 {
		size = 20
	}
	return page, size
}

// ============================================================================
// CRM: Sales Stages
// ============================================================================

func (h *ERPCRMBuyingHandler) ListSalesStages(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	data, err := h.svc.ListSalesStages(userID)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) CreateSalesStage(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	var req model.ERPCRMSalesStageInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "销售阶段参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateSalesStage(userID, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) UpdateSalesStage(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPCRMSalesStageInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "销售阶段参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateSalesStage(userID, id, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) DeleteSalesStage(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteSalesStage(userID, id); err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OKMsg(c, "已删除销售阶段")
}

// ============================================================================
// CRM: Leads & Public Pool
// ============================================================================

func (h *ERPCRMBuyingHandler) ListLeads(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	page, size := crmBuyingParsePageSizeQuery(c)
	var isPool *bool
	if raw := strings.TrimSpace(c.Query("is_pool")); raw != "" {
		b := strings.EqualFold(raw, "true") || raw == "1"
		isPool = &b
	}
	list, total, err := h.svc.ListLeads(userID, model.ERPCRMLeadFilter{
		Search:              c.Query("search"),
		Status:              c.Query("status"),
		QualificationStatus: c.Query("qualification_status"),
		Source:              c.Query("source"),
		OwnerID:             crmBuyingParseOptionalInt64Query(c, "owner_id"),
		IsPool:              isPool,
		Page:                page,
		Size:                size,
	})
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPCRMBuyingHandler) ListLeadPool(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	page, size := crmBuyingParsePageSizeQuery(c)
	list, total, err := h.svc.ListLeadPool(userID, c.Query("search"), page, size)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPCRMBuyingHandler) GetLead(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetLead(userID, id)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) CreateLead(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	var req model.ERPCRMLeadInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "线索参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateLead(c.Request.Context(), userID, realUserID, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) UpdateLead(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPCRMLeadInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "线索参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateLead(userID, id, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) DeleteLead(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteLead(userID, id); err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OKMsg(c, "已删除销售线索")
}

func (h *ERPCRMBuyingHandler) ClaimLead(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.ClaimLead(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) ReleaseLead(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPCRMLeadReleaseRequest
	_ = c.ShouldBindJSON(&req)
	data, err := h.svc.ReleaseLead(c.Request.Context(), userID, realUserID, id, req.Reason)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) ConvertLead(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPCRMLeadConvertRequest
	if c.Request.ContentLength > 0 {
		if err := c.ShouldBindJSON(&req); err != nil {
			response.BadRequest(c, "线索转化参数有误: "+err.Error())
			return
		}
	}
	data, err := h.svc.ConvertLead(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// CRM: Opportunities
// ============================================================================

func (h *ERPCRMBuyingHandler) ListOpportunities(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	page, size := crmBuyingParsePageSizeQuery(c)
	list, total, err := h.svc.ListOpportunities(userID, model.ERPCRMOpportunityFilter{
		Search:     c.Query("search"),
		StageID:    crmBuyingParseOptionalInt64Query(c, "stage_id"),
		Status:     c.Query("status"),
		OwnerID:    crmBuyingParseOptionalInt64Query(c, "owner_id"),
		CustomerID: crmBuyingParseOptionalInt64Query(c, "customer_id"),
		Page:       page,
		Size:       size,
	})
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPCRMBuyingHandler) GetOpportunity(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetOpportunity(userID, id)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) CreateOpportunity(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	var req model.ERPCRMOpportunityInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "商机参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateOpportunity(c.Request.Context(), userID, realUserID, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) UpdateOpportunity(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPCRMOpportunityInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "商机参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateOpportunity(c.Request.Context(), userID, id, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) TransitionOpportunityStage(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPCRMOpportunityStageTransition
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "阶段变更参数有误: "+err.Error())
		return
	}
	data, err := h.svc.TransitionOpportunityStage(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) DeleteOpportunity(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteOpportunity(userID, id); err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OKMsg(c, "已删除销售商机")
}

func (h *ERPCRMBuyingHandler) ConvertOpportunityToTradeOrder(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPCRMOpportunityConvertOrderRequest
	if c.Request.ContentLength > 0 {
		if err := c.ShouldBindJSON(&req); err != nil {
			response.BadRequest(c, "转化外贸订单参数有误: "+err.Error())
			return
		}
	}
	data, err := h.svc.ConvertOpportunityToTradeOrder(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// CRM: Activities, Credit Controls, Blanket Orders, Sales Partners, Dashboard
// ============================================================================

func (h *ERPCRMBuyingHandler) ListActivities(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	page, size := crmBuyingParsePageSizeQuery(c)
	list, total, err := h.svc.ListActivities(userID, model.ERPCRMActivityFilter{
		EntityType: c.Query("entity_type"),
		EntityID:   crmBuyingParseOptionalInt64Query(c, "entity_id"),
		Status:     c.Query("status"),
		OwnerID:    crmBuyingParseOptionalInt64Query(c, "owner_id"),
		Page:       page,
		Size:       size,
	})
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPCRMBuyingHandler) ListDueTodayActivities(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	data, err := h.svc.ListDueTodayActivities(userID)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) CreateActivity(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	var req model.ERPCRMActivityInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "跟进记录参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateActivity(c.Request.Context(), userID, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) UpdateActivity(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req struct {
		Status         string     `json:"status"`
		Summary        string     `json:"summary"`
		Outcome        string     `json:"outcome"`
		NextFollowupAt *time.Time `json:"next_followup_at,omitempty"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "跟进记录参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateActivity(userID, id, req.Status, req.Summary, req.Outcome, req.NextFollowupAt)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) DeleteActivity(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteActivity(userID, id); err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OKMsg(c, "已删除跟进记录")
}

func (h *ERPCRMBuyingHandler) ListCreditControls(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	onlyOnHold := strings.EqualFold(c.Query("only_on_hold"), "true") || c.Query("only_on_hold") == "1"
	data, err := h.svc.ListCreditControls(userID, c.Query("search"), onlyOnHold)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) GetCreditControl(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	customerID, ok := parsePathID(c, "customer_id")
	if !ok {
		return
	}
	data, err := h.svc.GetCreditControl(userID, customerID)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) UpdateCreditControl(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	customerID, ok := parsePathID(c, "customer_id")
	if !ok {
		return
	}
	var req model.ERPCRMCreditControlUpdate
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "授信风控参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateCreditControl(userID, customerID, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) ListBlanketOrders(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	data, err := h.svc.ListBlanketOrders(userID, c.Query("order_type"), c.Query("status"), c.Query("search"))
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) GetBlanketOrder(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetBlanketOrder(userID, id)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) CreateBlanketOrder(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	var req model.ERPBlanketOrderInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "框架协议参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateBlanketOrder(c.Request.Context(), userID, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) UpdateBlanketOrder(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPBlanketOrderInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "框架协议参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateBlanketOrder(c.Request.Context(), userID, id, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) DeleteBlanketOrder(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteBlanketOrder(userID, id); err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OKMsg(c, "已删除框架协议")
}

func (h *ERPCRMBuyingHandler) ListSalesPartners(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	data, err := h.svc.ListSalesPartners(userID, c.Query("search"), c.Query("status"))
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) CreateSalesPartner(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	var req model.ERPSalesPartnerInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "渠道伙伴参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateSalesPartner(userID, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) UpdateSalesPartner(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPSalesPartnerInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "渠道伙伴参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateSalesPartner(userID, id, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) DeleteSalesPartner(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteSalesPartner(userID, id); err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OKMsg(c, "已删除渠道合作伙伴")
}

func (h *ERPCRMBuyingHandler) ListOrderSalesTeam(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	orderID, ok := parsePathID(c, "order_id")
	if !ok {
		return
	}
	data, err := h.svc.ListOrderSalesTeam(userID, orderID)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) SaveOrderSalesTeam(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	orderID, ok := parsePathID(c, "order_id")
	if !ok {
		return
	}
	var req model.ERPOrderSalesTeamSaveRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "业绩分摊参数有误: "+err.Error())
		return
	}
	data, err := h.svc.SaveOrderSalesTeam(userID, orderID, req.Members)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) GetCRMDashboard(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	data, err := h.svc.GetCRMDashboard(userID)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// Buying: Suppliers, Material Requests, RFQs, Purchase Orders, Scorecards
// ============================================================================

func (h *ERPCRMBuyingHandler) ListSuppliersGovernance(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	data, err := h.svc.ListSuppliersGovernance(userID, c.Query("search"))
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) ListMaterialRequests(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	page, size := crmBuyingParsePageSizeQuery(c)
	list, total, err := h.svc.ListMaterialRequests(userID, model.ERPMaterialRequestFilter{
		Search:    c.Query("search"),
		Purpose:   c.Query("purpose"),
		Status:    c.Query("status"),
		DocStatus: c.Query("doc_status"),
		Page:      page,
		Size:      size,
	})
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPCRMBuyingHandler) GetMaterialRequest(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetMaterialRequest(userID, id)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) CreateMaterialRequest(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	var req model.ERPMaterialRequestInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "请购单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateMaterialRequest(c.Request.Context(), userID, realUserID, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) UpdateMaterialRequest(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPMaterialRequestInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "请购单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateMaterialRequest(c.Request.Context(), userID, id, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) DeleteMaterialRequest(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteMaterialRequest(userID, id); err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OKMsg(c, "已删除请购单")
}

func (h *ERPCRMBuyingHandler) SubmitMaterialRequest(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.SubmitMaterialRequest(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) CancelMaterialRequest(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.CancelMaterialRequest(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) GenerateMRFromLowStock(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	var req model.ERPFromLowStockRequest
	if c.Request.ContentLength > 0 {
		if err := c.ShouldBindJSON(&req); err != nil {
			response.BadRequest(c, "低库存补货参数有误: "+err.Error())
			return
		}
	}
	data, err := h.svc.GenerateMaterialRequestFromLowStock(c.Request.Context(), userID, realUserID, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) ListRFQs(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	page, size := crmBuyingParsePageSizeQuery(c)
	list, total, err := h.svc.ListRFQs(userID, model.ERPRFQFilter{
		Search:    c.Query("search"),
		Status:    c.Query("status"),
		DocStatus: c.Query("doc_status"),
		Page:      page,
		Size:      size,
	})
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPCRMBuyingHandler) GetRFQ(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetRFQ(userID, id)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) CreateRFQ(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	var req model.ERPRFQInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "询比价单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateRFQ(c.Request.Context(), userID, realUserID, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) UpdateRFQ(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPRFQInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "询比价单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateRFQ(c.Request.Context(), userID, id, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) DeleteRFQ(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteRFQ(userID, id); err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OKMsg(c, "已删除询比价单")
}

func (h *ERPCRMBuyingHandler) SubmitRFQ(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.SubmitRFQ(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) RecordRFQQuotes(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPRFQQuotesBatchInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "供应商报价参数有误: "+err.Error())
		return
	}
	data, err := h.svc.RecordRFQQuotes(c.Request.Context(), userID, id, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) GetRFQComparison(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetRFQComparison(userID, id)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) AwardRFQ(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPRFQAwardRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "定标参数有误: "+err.Error())
		return
	}
	data, err := h.svc.AwardRFQ(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) ListPurchaseOrders(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	page, size := crmBuyingParsePageSizeQuery(c)
	list, total, err := h.svc.ListPurchaseOrders(userID, model.ERPPurchaseOrderFilter{
		Search:     c.Query("search"),
		SupplierID: crmBuyingParseOptionalInt64Query(c, "supplier_id"),
		Status:     c.Query("status"),
		DocStatus:  c.Query("doc_status"),
		Page:       page,
		Size:       size,
	})
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPCRMBuyingHandler) GetPurchaseOrder(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetPurchaseOrder(userID, id)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) CreatePurchaseOrder(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	var req model.ERPPurchaseOrderInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "采购订单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreatePurchaseOrder(c.Request.Context(), userID, realUserID, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) UpdatePurchaseOrder(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPPurchaseOrderInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "采购订单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdatePurchaseOrder(c.Request.Context(), userID, id, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) DeletePurchaseOrder(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeletePurchaseOrder(userID, id); err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OKMsg(c, "已删除采购订单")
}

func (h *ERPCRMBuyingHandler) SubmitPurchaseOrder(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.SubmitPurchaseOrder(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) CancelPurchaseOrder(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.CancelPurchaseOrder(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) ConsolidatePOFromTrade(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	var req model.ERPPOConsolidateFromTradeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "合并生成采购订单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.ConsolidatePOFromTrade(c.Request.Context(), userID, realUserID, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) ReceivePurchaseOrder(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPPOReceiveRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "采购收货参数有误: "+err.Error())
		return
	}
	data, err := h.svc.ReceivePurchaseOrder(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) ListSupplierScorecards(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	page, size := crmBuyingParsePageSizeQuery(c)
	list, total, err := h.svc.ListSupplierScorecards(userID, c.Query("search"), c.Query("grade"), page, size)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPCRMBuyingHandler) GetSupplierScorecard(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	supplierID, ok := parsePathID(c, "supplier_id")
	if !ok {
		return
	}
	data, err := h.svc.GetSupplierScorecard(userID, supplierID)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) SaveSupplierScorecard(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	var req model.ERPSupplierScorecardInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "供应商评分卡参数有误: "+err.Error())
		return
	}
	data, err := h.svc.SaveSupplierScorecard(userID, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) UpdateSupplierScorecard(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req struct {
		SupplierID     int64   `json:"supplier_id"`
		PeriodType     string  `json:"period_type"`
		WeightOnTime   float64 `json:"weight_on_time"`
		WeightQuality  float64 `json:"weight_quality"`
		WeightResponse float64 `json:"weight_response"`
		Notes          string  `json:"notes"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "供应商评分卡参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateSupplierScorecardByID(userID, id, &model.ERPSupplierScorecardInput{
		SupplierID:     req.SupplierID,
		PeriodType:     req.PeriodType,
		WeightOnTime:   req.WeightOnTime,
		WeightQuality:  req.WeightQuality,
		WeightResponse: req.WeightResponse,
		Notes:          req.Notes,
	})
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) DeleteSupplierScorecard(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteSupplierScorecard(userID, id); err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OKMsg(c, "已删除供应商评分卡")
}

func (h *ERPCRMBuyingHandler) RecalculateSupplierScorecards(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	var req model.ERPSupplierScorecardRecalcRequest
	if c.Request.ContentLength > 0 {
		if err := c.ShouldBindJSON(&req); err != nil {
			response.BadRequest(c, "重算评分卡参数有误: "+err.Error())
			return
		}
	}
	data, err := h.svc.RecalculateSupplierScorecards(c.Request.Context(), userID, &req)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPCRMBuyingHandler) GetBuyingDashboard(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	data, err := h.svc.GetBuyingDashboard(userID)
	if err != nil {
		handleCRMBuyingError(c, err)
		return
	}
	response.OK(c, data)
}
