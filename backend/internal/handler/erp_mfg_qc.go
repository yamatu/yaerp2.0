package handler

import (
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"yaerp/internal/model"
	"yaerp/internal/service"
	"yaerp/pkg/response"
)

type ERPMfgQCHandler struct {
	svc *service.ERPMfgQCService
}

func NewERPMfgQCHandler(svc *service.ERPMfgQCService) *ERPMfgQCHandler {
	return &ERPMfgQCHandler{svc: svc}
}

// mfgQCReadOnlyImpersonationGuard provides defense-in-depth 403 enforcement for
// read-only impersonation on mutating HTTP methods.
func mfgQCReadOnlyImpersonationGuard() gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.GetBool("impersonating") && !c.GetBool("impersonation_can_edit") {
			m := c.Request.Method
			if m != http.MethodGet && m != http.MethodHead && m != http.MethodOptions {
				c.AbortWithStatusJSON(http.StatusForbidden, response.Response{
					Code:    -1,
					Message: "当前附着模式为只读查看权限，不能修改对方账号数据",
				})
				return
			}
		}
		c.Next()
	}
}

// RegisterMfgRoutes registers Manufacturing & Subcontracting routes under `/erp/mfg`.
func (h *ERPMfgQCHandler) RegisterMfgRoutes(api *gin.RouterGroup, moduleGuard gin.HandlerFunc) {
	g := api.Group("/erp/mfg")
	g.Use(mfgQCReadOnlyImpersonationGuard())
	if moduleGuard != nil {
		g.Use(moduleGuard)
	}
	{
		// Dashboard
		g.GET("/dashboard", h.GetMfgDashboard)

		// Workstations
		g.GET("/workstations", h.ListWorkstations)
		g.POST("/workstations", h.CreateWorkstation)
		g.PUT("/workstations/:id", h.UpdateWorkstation)
		g.DELETE("/workstations/:id", h.DeleteWorkstation)

		// Operations
		g.GET("/operations", h.ListOperations)
		g.POST("/operations", h.CreateOperation)
		g.PUT("/operations/:id", h.UpdateOperation)
		g.DELETE("/operations/:id", h.DeleteOperation)

		// Routings
		g.GET("/routings", h.ListRoutings)
		g.POST("/routings", h.CreateRouting)
		g.PUT("/routings/:id", h.UpdateRouting)
		g.DELETE("/routings/:id", h.DeleteRouting)

		// Multi-level BOMs
		g.GET("/boms", h.ListBOMs)
		g.GET("/boms/:id", h.GetBOM)
		g.POST("/boms", h.CreateBOM)
		g.PUT("/boms/:id", h.UpdateBOM)
		g.DELETE("/boms/:id", h.DeleteBOM)
		g.POST("/boms/:id/submit", h.SubmitBOM)
		g.GET("/boms/:id/explode", h.ExplodeBOM)
		g.POST("/boms/:id/explode", h.ExplodeBOM)
		g.POST("/boms/:id/recalc-cost", h.RecalcBOMCost)

		// Production Plans (MRP)
		g.GET("/production-plans", h.ListProductionPlans)
		g.GET("/production-plans/:id", h.GetProductionPlan)
		g.POST("/production-plans", h.CreateProductionPlan)
		g.PUT("/production-plans/:id", h.UpdateProductionPlan)
		g.DELETE("/production-plans/:id", h.DeleteProductionPlan)
		g.POST("/production-plans/:id/compute-mrp", h.ComputeMRP)
		g.POST("/production-plans/:id/generate", h.GenerateFromProductionPlan)

		// Work Orders
		g.GET("/work-orders", h.ListWorkOrders)
		g.GET("/work-orders/:id", h.GetWorkOrder)
		g.POST("/work-orders", h.CreateWorkOrder)
		g.PUT("/work-orders/:id", h.UpdateWorkOrder)
		g.DELETE("/work-orders/:id", h.DeleteWorkOrder)
		g.POST("/work-orders/:id/start", h.StartWorkOrder)
		g.POST("/work-orders/:id/issue-materials", h.IssueWorkOrderMaterials)
		g.POST("/work-orders/:id/complete", h.CompleteWorkOrder)
		g.POST("/work-orders/:id/stop", h.StopWorkOrder)
		g.POST("/work-orders/:id/cancel", h.CancelWorkOrder)

		// Job Cards
		g.GET("/job-cards", h.ListJobCards)
		g.GET("/job-cards/:id", h.GetJobCard)
		g.POST("/job-cards", h.CreateJobCard)
		g.PUT("/job-cards/:id", h.UpdateJobCard)
		g.DELETE("/job-cards/:id", h.DeleteJobCard)
		g.POST("/job-cards/:id/start-timer", h.StartJobCardTimer)
		g.POST("/job-cards/:id/pause-timer", h.PauseJobCardTimer)
		g.POST("/job-cards/:id/complete", h.CompleteJobCard)

		// Subcontracting Orders & Receipts
		g.GET("/subcontract-orders", h.ListSubcontractOrders)
		g.GET("/subcontract-orders/:id", h.GetSubcontractOrder)
		g.POST("/subcontract-orders", h.CreateSubcontractOrder)
		g.PUT("/subcontract-orders/:id", h.UpdateSubcontractOrder)
		g.DELETE("/subcontract-orders/:id", h.DeleteSubcontractOrder)
		g.POST("/subcontract-orders/:id/submit", h.SubmitSubcontractOrder)
		g.POST("/subcontract-orders/:id/issue-materials", h.IssueSubcontractMaterials)

		g.GET("/subcontract-receipts", h.ListSubcontractReceipts)
		g.GET("/subcontract-receipts/:id", h.GetSubcontractReceipt)
		g.POST("/subcontract-receipts", h.CreateSubcontractReceipt)
		g.POST("/subcontract-receipts/:id/submit", h.SubmitSubcontractReceipt)
	}
}

// RegisterQCRoutes registers Quality Management routes under `/erp/qc`.
func (h *ERPMfgQCHandler) RegisterQCRoutes(api *gin.RouterGroup, moduleGuard gin.HandlerFunc) {
	g := api.Group("/erp/qc")
	g.Use(mfgQCReadOnlyImpersonationGuard())
	if moduleGuard != nil {
		g.Use(moduleGuard)
	}
	{
		// Dashboard
		g.GET("/dashboard", h.GetQCDashboard)

		// QC Templates
		g.GET("/templates", h.ListQCTemplates)
		g.POST("/templates", h.CreateQCTemplate)
		g.PUT("/templates/:id", h.UpdateQCTemplate)
		g.DELETE("/templates/:id", h.DeleteQCTemplate)

		// QC Inspections
		g.GET("/inspections", h.ListQCInspections)
		g.GET("/inspections/:id", h.GetQCInspection)
		g.POST("/inspections", h.CreateQCInspection)
		g.PUT("/inspections/:id", h.UpdateQCInspection)
		g.DELETE("/inspections/:id", h.DeleteQCInspection)
		g.POST("/inspections/:id/submit", h.SubmitQCInspection)

		// NCR / CAPA
		g.GET("/ncrs", h.ListQCNCRs)
		g.GET("/ncrs/:id", h.GetQCNCR)
		g.POST("/ncrs", h.CreateQCNCR)
		g.PUT("/ncrs/:id", h.UpdateQCNCR)
		g.DELETE("/ncrs/:id", h.DeleteQCNCR)
		g.POST("/ncrs/:id/close", h.CloseQCNCR)
	}
}

func mfgBindOptionalJSON(c *gin.Context, dst any) error {
	err := c.ShouldBindJSON(dst)
	if err == io.EOF {
		return nil
	}
	return err
}

// ============================================================================
// Manufacturing Dashboard
// ============================================================================

func (h *ERPMfgQCHandler) GetMfgDashboard(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	data, err := h.svc.GetMfgDashboard(c.Request.Context(), userID)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// Workstations, Operations & Routings
// ============================================================================

func (h *ERPMfgQCHandler) ListWorkstations(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	data, err := h.svc.ListWorkstations(userID, c.Query("status"), c.Query("search"))
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) CreateWorkstation(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	var req model.ERPWorkstationInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "工站参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateWorkstation(userID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) UpdateWorkstation(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPWorkstationInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "工站参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateWorkstation(userID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) DeleteWorkstation(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteWorkstation(userID, id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除工站")
}

func (h *ERPMfgQCHandler) ListOperations(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	data, err := h.svc.ListOperations(userID, c.Query("search"))
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) CreateOperation(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	var req model.ERPOperationInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "工序参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateOperation(userID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) UpdateOperation(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPOperationInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "工序参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateOperation(userID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) DeleteOperation(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteOperation(userID, id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除标准工序")
}

func (h *ERPMfgQCHandler) ListRoutings(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	data, err := h.svc.ListRoutings(userID, c.Query("search"))
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) CreateRouting(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	var req model.ERPRoutingInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "工艺路线参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateRouting(userID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) UpdateRouting(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPRoutingInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "工艺路线参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateRouting(userID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) DeleteRouting(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteRouting(userID, id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除工艺路线")
}

// ============================================================================
// Multi-level BOMs
// ============================================================================

func (h *ERPMfgQCHandler) ListBOMs(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	itemID, _ := strconv.ParseInt(c.Query("item_id"), 10, 64)
	var active *bool
	if raw := strings.TrimSpace(c.Query("active")); raw != "" {
		b := raw == "true" || raw == "1"
		active = &b
	}
	data, err := h.svc.ListBOMs(userID, model.ERPBOMFilter{
		Search: c.Query("search"),
		Status: c.Query("status"),
		ItemID: itemID,
		Active: active,
	})
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) GetBOM(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetBOM(c.Request.Context(), userID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) CreateBOM(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	var req model.ERPBOMInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "BOM 参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateBOM(c.Request.Context(), userID, realUserID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) UpdateBOM(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPBOMInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "BOM 参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateBOM(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) DeleteBOM(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteBOM(userID, id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除物料清单")
}

func (h *ERPMfgQCHandler) SubmitBOM(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.SubmitBOM(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) ExplodeBOM(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	qty, _ := strconv.ParseFloat(c.Query("qty"), 64)
	if qty <= 0 && c.Request.Method == http.MethodPost {
		var body struct {
			Qty float64 `json:"qty"`
		}
		_ = mfgBindOptionalJSON(c, &body)
		qty = body.Qty
	}
	data, err := h.svc.ExplodeBOM(c.Request.Context(), userID, id, qty)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) RecalcBOMCost(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.RecalcBOMCost(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// Production Plans (MRP)
// ============================================================================

func (h *ERPMfgQCHandler) ListProductionPlans(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	data, err := h.svc.ListProductionPlans(userID, c.Query("status"), c.Query("search"))
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) GetProductionPlan(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetProductionPlan(c.Request.Context(), userID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) CreateProductionPlan(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	var req model.ERPProductionPlanInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "生产计划参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateProductionPlan(c.Request.Context(), userID, realUserID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) UpdateProductionPlan(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPProductionPlanInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "生产计划参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateProductionPlan(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) DeleteProductionPlan(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteProductionPlan(userID, id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除主生产计划")
}

func (h *ERPMfgQCHandler) ComputeMRP(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.ComputeMRP(c.Request.Context(), userID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) GenerateFromProductionPlan(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.MRPGenerateRequest
	if err := mfgBindOptionalJSON(c, &req); err != nil {
		response.BadRequest(c, "MRP 下发参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.GenerateFromProductionPlan(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// Work Orders
// ============================================================================

func (h *ERPMfgQCHandler) ListWorkOrders(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	toID, _ := strconv.ParseInt(c.Query("trade_order_id"), 10, 64)
	bomID, _ := strconv.ParseInt(c.Query("bom_id"), 10, 64)
	data, err := h.svc.ListWorkOrders(userID, model.ERPWorkOrderFilter{
		Search:       c.Query("search"),
		Status:       c.Query("status"),
		TradeOrderID: toID,
		BOMID:        bomID,
	})
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) GetWorkOrder(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetWorkOrder(c.Request.Context(), userID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) CreateWorkOrder(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	var req model.ERPWorkOrderInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "生产工单参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateWorkOrder(c.Request.Context(), userID, realUserID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) UpdateWorkOrder(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPWorkOrderInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "生产工单参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateWorkOrder(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) DeleteWorkOrder(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteWorkOrder(userID, id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除生产工单")
}

func (h *ERPMfgQCHandler) StartWorkOrder(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.StartWorkOrder(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) IssueWorkOrderMaterials(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.WorkOrderIssueMaterialsRequest
	if err := mfgBindOptionalJSON(c, &req); err != nil {
		response.BadRequest(c, "领料参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.IssueWorkOrderMaterials(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) CompleteWorkOrder(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.WorkOrderCompleteRequest
	if err := mfgBindOptionalJSON(c, &req); err != nil {
		response.BadRequest(c, "完工入库参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.CompleteWorkOrder(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) StopWorkOrder(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.StopOrCancelWorkOrder(c.Request.Context(), userID, realUserID, id, "stopped")
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) CancelWorkOrder(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.StopOrCancelWorkOrder(c.Request.Context(), userID, realUserID, id, "cancelled")
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// Job Cards
// ============================================================================

func (h *ERPMfgQCHandler) ListJobCards(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	woID, _ := strconv.ParseInt(c.Query("work_order_id"), 10, 64)
	data, err := h.svc.ListJobCards(userID, woID, c.Query("status"))
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) GetJobCard(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetJobCard(c.Request.Context(), userID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) CreateJobCard(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	var req model.ERPJobCardInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "工序报工单参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateJobCard(c.Request.Context(), userID, realUserID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) UpdateJobCard(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPJobCardInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "工序报工单参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateJobCard(c.Request.Context(), userID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) DeleteJobCard(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteJobCard(userID, id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除工序报工单")
}

func (h *ERPMfgQCHandler) StartJobCardTimer(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.JobCardTimerActionRequest
	if err := mfgBindOptionalJSON(c, &req); err != nil {
		response.BadRequest(c, "计时参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.StartJobCardTimer(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) PauseJobCardTimer(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.JobCardTimerActionRequest
	if err := mfgBindOptionalJSON(c, &req); err != nil {
		response.BadRequest(c, "暂停计时参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.PauseJobCardTimer(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) CompleteJobCard(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.JobCardTimerActionRequest
	if err := mfgBindOptionalJSON(c, &req); err != nil {
		response.BadRequest(c, "报工完工参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.CompleteJobCard(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// Subcontracting Orders & Receipts
// ============================================================================

func (h *ERPMfgQCHandler) ListSubcontractOrders(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	data, err := h.svc.ListSubcontractOrders(userID, c.Query("status"), c.Query("search"))
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) GetSubcontractOrder(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetSubcontractOrder(c.Request.Context(), userID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) CreateSubcontractOrder(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	var req model.ERPSubcontractOrderInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "委外加工单参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateSubcontractOrder(c.Request.Context(), userID, realUserID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) UpdateSubcontractOrder(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPSubcontractOrderInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "委外加工单参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateSubcontractOrder(c.Request.Context(), userID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) DeleteSubcontractOrder(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteSubcontractOrder(userID, id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除委外加工单")
}

func (h *ERPMfgQCHandler) SubmitSubcontractOrder(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.SubmitSubcontractOrder(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) IssueSubcontractMaterials(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.SubcontractIssueMaterialsRequest
	if err := mfgBindOptionalJSON(c, &req); err != nil {
		response.BadRequest(c, "委外发料参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.IssueSubcontractMaterials(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) ListSubcontractReceipts(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	scoID, _ := strconv.ParseInt(c.Query("subcontract_order_id"), 10, 64)
	data, err := h.svc.ListSubcontractReceipts(userID, scoID)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) GetSubcontractReceipt(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetSubcontractReceipt(c.Request.Context(), userID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) CreateSubcontractReceipt(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	var req model.ERPSubcontractReceiptInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "委外入库单参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateSubcontractReceipt(c.Request.Context(), userID, realUserID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) SubmitSubcontractReceipt(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var body struct {
		AllowNegative bool `json:"allow_negative"`
	}
	_ = mfgBindOptionalJSON(c, &body)
	data, err := h.svc.SubmitSubcontractReceipt(c.Request.Context(), userID, realUserID, id, body.AllowNegative)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// Quality Management: Dashboard, Templates, Inspections, NCR/CAPA
// ============================================================================

func (h *ERPMfgQCHandler) GetQCDashboard(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	data, err := h.svc.GetQCDashboard(c.Request.Context(), userID)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) ListQCTemplates(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	data, err := h.svc.ListQCTemplates(userID, c.Query("inspection_type"), c.Query("search"))
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) CreateQCTemplate(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	var req model.ERPQCTemplateInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "质检模板参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateQCTemplate(userID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) UpdateQCTemplate(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPQCTemplateInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "质检模板参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateQCTemplate(userID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) DeleteQCTemplate(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteQCTemplate(userID, id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除质检模板")
}

func (h *ERPMfgQCHandler) ListQCInspections(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	srcID, _ := strconv.ParseInt(c.Query("source_id"), 10, 64)
	supID, _ := strconv.ParseInt(c.Query("supplier_id"), 10, 64)
	data, err := h.svc.ListQCInspections(userID, model.ERPQCInspectionFilter{
		Search:         c.Query("search"),
		InspectionType: c.Query("inspection_type"),
		SourceType:     c.Query("source_type"),
		SourceID:       srcID,
		DocStatus:      c.Query("doc_status"),
		Result:         c.Query("result"),
		SupplierID:     supID,
	})
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) GetQCInspection(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetQCInspection(c.Request.Context(), userID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) CreateQCInspection(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	var req model.ERPQCInspectionInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "质量检验单参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateQCInspection(c.Request.Context(), userID, realUserID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) UpdateQCInspection(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPQCInspectionInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "质量检验单参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateQCInspection(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) DeleteQCInspection(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteQCInspection(userID, id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除质量检验单")
}

func (h *ERPMfgQCHandler) SubmitQCInspection(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.QCSubmitInspectionRequest
	if err := mfgBindOptionalJSON(c, &req); err != nil {
		response.BadRequest(c, "提交质检参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.SubmitQCInspection(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) ListQCNCRs(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	supID, _ := strconv.ParseInt(c.Query("supplier_id"), 10, 64)
	data, err := h.svc.ListQCNCRs(userID, model.ERPQCNCRFilter{
		Search:      c.Query("search"),
		Status:      c.Query("status"),
		Severity:    c.Query("severity"),
		Disposition: c.Query("disposition"),
		SupplierID:  supID,
	})
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) GetQCNCR(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetQCNCR(c.Request.Context(), userID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) CreateQCNCR(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	var req model.ERPQCNCRInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "不合格品报告参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateQCNCR(c.Request.Context(), userID, realUserID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) UpdateQCNCR(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPQCNCRInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "不合格品报告参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateQCNCR(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) CloseQCNCR(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.QCNCRCloseRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "关闭 NCR 需要完整的处置方案、根因与纠正措施: "+err.Error())
		return
	}
	data, err := h.svc.CloseQCNCR(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPMfgQCHandler) DeleteQCNCR(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteQCNCR(userID, id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除不合格品报告")
}
