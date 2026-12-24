package handler

import (
	"database/sql"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/lib/pq"

	"yaerp/internal/model"
	"yaerp/internal/service"
	"yaerp/pkg/response"
)

type ERPPlatformHandler struct {
	svc *service.ERPPlatformService
}

func NewERPPlatformHandler(svc *service.ERPPlatformService) *ERPPlatformHandler {
	return &ERPPlatformHandler{svc: svc}
}

func (h *ERPPlatformHandler) RegisterRoutes(api *gin.RouterGroup, admin *gin.RouterGroup) {
	p := api.Group("/platform")
	{
		// Bootstrap, Workspace & Awesomebar Search
		p.GET("/bootstrap", h.Bootstrap)
		p.GET("/workspace/summary", h.WorkspaceSummary)
		p.GET("/search", h.Search)
		p.GET("/company", h.GetCompany)
		p.GET("/modules", h.ListModules)

		// Setup Masters (Read)
		p.GET("/masters/uoms", h.ListUOMs)
		p.GET("/masters/currencies", h.ListCurrencyRates)
		p.GET("/masters/rates", h.ListCurrencyRates)
		p.GET("/masters/territories", h.ListTerritories)
		p.GET("/masters/branches", h.ListBranches)
		p.GET("/masters/terms", h.ListTermsTemplates)
		p.GET("/masters/departments", h.ListDepartments)

		// Naming Series & Custom Fields (Read)
		p.GET("/naming-series", h.ListNamingSeries)
		p.POST("/naming-series/preview", h.PreviewNamingSeries)
		p.GET("/custom-fields", h.ListCustomFields)

		// Document Links & Activity Timeline
		p.GET("/links", h.ListDocumentLinks)
		p.POST("/links", h.CreateDocumentLink)
		p.DELETE("/links/:id", h.DeleteDocumentLink)
		p.GET("/activities", h.ListActivities)
		p.POST("/activities", h.CreateActivity)

		// Workflow Tasks & Instances
		p.GET("/workflow-tasks", h.ListWorkflowTasks)
		p.POST("/workflow-tasks/:id/decide", h.DecideWorkflowTask)
		p.GET("/workflows/tasks", h.ListWorkflowTasks)
		p.POST("/workflows/tasks/:id/decide", h.DecideWorkflowTask)
		p.GET("/workflow-instances", h.ListWorkflowInstances)

		// Print Templates (Read & Render Preview)
		p.GET("/print-templates", h.ListPrintTemplates)
		p.POST("/print-templates/render", h.RenderPrintPreview)

		// Saved Views
		p.GET("/saved-views", h.ListSavedViews)
		p.POST("/saved-views", h.CreateSavedView)
		p.PUT("/saved-views/:id", h.UpdateSavedView)
		p.DELETE("/saved-views/:id", h.DeleteSavedView)
	}

	ap := admin.Group("/platform")
	{
		// Company Profile, Onboarding, Mode Switch & Module Config
		ap.PUT("/company", h.UpdateCompany)
		ap.PUT("/company/onboarding", h.UpdateOnboarding)
		ap.POST("/mode", h.SwitchMode)
		ap.PUT("/mode", h.SwitchMode)
		ap.PUT("/modules/:key", h.UpdateModule)

		// Setup Masters (Admin Write)
		ap.POST("/masters/uoms", h.CreateUOM)
		ap.PUT("/masters/uoms/:id", h.UpdateUOM)
		ap.DELETE("/masters/uoms/:id", h.DeleteUOM)
		ap.POST("/masters/uom-conversions", h.CreateUOMConversion)
		ap.DELETE("/masters/uom-conversions/:id", h.DeleteUOMConversion)

		ap.POST("/masters/currencies", h.CreateCurrencyRate)
		ap.PUT("/masters/currencies/:id", h.UpdateCurrencyRate)
		ap.DELETE("/masters/currencies/:id", h.DeleteCurrencyRate)
		ap.POST("/masters/rates", h.CreateCurrencyRate)
		ap.PUT("/masters/rates/:id", h.UpdateCurrencyRate)
		ap.DELETE("/masters/rates/:id", h.DeleteCurrencyRate)

		ap.POST("/masters/territories", h.CreateTerritory)
		ap.PUT("/masters/territories/:id", h.UpdateTerritory)
		ap.DELETE("/masters/territories/:id", h.DeleteTerritory)

		ap.POST("/masters/branches", h.CreateBranch)
		ap.PUT("/masters/branches/:id", h.UpdateBranch)
		ap.DELETE("/masters/branches/:id", h.DeleteBranch)

		ap.POST("/masters/terms", h.CreateTermsTemplate)
		ap.PUT("/masters/terms/:id", h.UpdateTermsTemplate)
		ap.DELETE("/masters/terms/:id", h.DeleteTermsTemplate)

		ap.POST("/masters/departments", h.CreateDepartment)
		ap.PUT("/masters/departments/:id", h.UpdateDepartment)
		ap.DELETE("/masters/departments/:id", h.DeleteDepartment)

		// Naming Series & Custom Fields (Admin Write)
		ap.PUT("/naming-series", h.UpdateNamingSeries)
		ap.PUT("/naming-series/:doctype", h.UpdateNamingSeries)
		ap.POST("/custom-fields", h.CreateCustomField)
		ap.PUT("/custom-fields/:id", h.UpdateCustomField)
		ap.DELETE("/custom-fields/:id", h.DeleteCustomField)

		// Workflow Definitions (Admin CRUD)
		ap.GET("/workflows", h.ListWorkflowDefinitions)
		ap.POST("/workflows", h.CreateWorkflowDefinition)
		ap.PUT("/workflows/:id", h.UpdateWorkflowDefinition)
		ap.DELETE("/workflows/:id", h.DeleteWorkflowDefinition)
		ap.GET("/workflows/definitions", h.ListWorkflowDefinitions)
		ap.POST("/workflows/definitions", h.CreateWorkflowDefinition)
		ap.PUT("/workflows/definitions/:id", h.UpdateWorkflowDefinition)
		ap.DELETE("/workflows/definitions/:id", h.DeleteWorkflowDefinition)

		// Print Templates (Admin Write)
		ap.POST("/print-templates", h.CreatePrintTemplate)
		ap.PUT("/print-templates/:id", h.UpdatePrintTemplate)
		ap.DELETE("/print-templates/:id", h.DeletePrintTemplate)

		// Role Permissions Matrix (Admin)
		ap.GET("/role-permissions", h.GetRolePermissions)
		ap.PUT("/role-permissions", h.SaveRolePermissions)
	}
}

func platformActorIDs(c *gin.Context) (int64, int64) {
	userID := c.GetInt64("user_id")
	realUserID := c.GetInt64("real_user_id")
	if realUserID == 0 {
		realUserID = userID
	}
	return userID, realUserID
}

func parsePathID(c *gin.Context, param string) (int64, bool) {
	id, err := strconv.ParseInt(c.Param(param), 10, 64)
	if err != nil || id <= 0 {
		response.BadRequest(c, "无效的编号参数")
		return 0, false
	}
	return id, true
}

func handlePlatformError(c *gin.Context, err error) {
	if err == nil {
		return
	}
	switch {
	case errors.Is(err, service.ErrERPModuleDisabled):
		response.ErrorCode(c, http.StatusForbidden, "MODULE_DISABLED", err.Error())
	case errors.Is(err, service.ErrERPPermissionDenied):
		response.Forbidden(c, err.Error())
	case errors.Is(err, service.ErrERPInvalidInput):
		response.BadRequest(c, err.Error())
	case errors.Is(err, service.ErrERPNotFound), errors.Is(err, sql.ErrNoRows):
		response.NotFound(c, "记录不存在")
	default:
		var pqErr *pq.Error
		if errors.As(err, &pqErr) {
			if pqErr.Code == "23505" {
				response.Conflict(c, "记录已存在，请检查编码或名称是否重复")
				return
			}
			if pqErr.Code == "23503" {
				response.BadRequest(c, "关联引用记录不存在或正在被使用")
				return
			}
		}
		response.ServerError(c, err.Error())
	}
}

// ============================================================================
// Bootstrap, Workspace & Search
// ============================================================================

func (h *ERPPlatformHandler) Bootstrap(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	impersonating := c.GetBool("impersonating")
	canEdit := true
	if impersonating {
		canEdit = c.GetBool("impersonation_can_edit")
	}
	data, err := h.svc.GetBootstrap(userID, realUserID, impersonating, canEdit)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) WorkspaceSummary(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	data, err := h.svc.GetWorkspaceSummary(c.Request.Context(), userID)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) Search(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	q := c.Query("q")
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "20"))
	data, err := h.svc.Search(c.Request.Context(), userID, q, limit)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// Company Profile, Mode & Modules
// ============================================================================

func (h *ERPPlatformHandler) GetCompany(c *gin.Context) {
	data, err := h.svc.GetCompanyProfile()
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) UpdateCompany(c *gin.Context) {
	_, realUserID := platformActorIDs(c)
	var req model.UpdateERPCompanyProfileRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "企业配置参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateCompanyProfile(realUserID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) UpdateOnboarding(c *gin.Context) {
	_, realUserID := platformActorIDs(c)
	var patch map[string]any
	if err := c.ShouldBindJSON(&patch); err != nil {
		response.BadRequest(c, "引导状态参数格式有误")
		return
	}
	data, err := h.svc.UpdateOnboardingState(realUserID, patch)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) ListModules(c *gin.Context) {
	modules, err := h.svc.ListModules()
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, modules)
}

func (h *ERPPlatformHandler) SwitchMode(c *gin.Context) {
	_, realUserID := platformActorIDs(c)
	var req model.SwitchERPModeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "切换模式参数无效: "+err.Error())
		return
	}
	data, err := h.svc.SwitchMode(realUserID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) UpdateModule(c *gin.Context) {
	_, realUserID := platformActorIDs(c)
	key := strings.TrimSpace(c.Param("key"))
	var req model.UpdateERPModuleRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "模块配置参数无效")
		return
	}
	data, err := h.svc.UpdateModule(realUserID, key, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// Setup Masters
// ============================================================================

func (h *ERPPlatformHandler) ListUOMs(c *gin.Context) {
	data, err := h.svc.ListUOMs()
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) CreateUOM(c *gin.Context) {
	var req model.ERPUOMInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "计量单位参数无效")
		return
	}
	data, err := h.svc.CreateUOM(&req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) UpdateUOM(c *gin.Context) {
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPUOMInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "计量单位参数无效")
		return
	}
	data, err := h.svc.UpdateUOM(id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) DeleteUOM(c *gin.Context) {
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteUOM(id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除计量单位")
}

func (h *ERPPlatformHandler) CreateUOMConversion(c *gin.Context) {
	var req model.ERPUOMConversionInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "单位换算参数无效")
		return
	}
	data, err := h.svc.CreateUOMConversion(&req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) DeleteUOMConversion(c *gin.Context) {
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteUOMConversion(id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除单位换算")
}

func (h *ERPPlatformHandler) ListCurrencyRates(c *gin.Context) {
	data, err := h.svc.ListCurrencyRates()
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) CreateCurrencyRate(c *gin.Context) {
	_, realUserID := platformActorIDs(c)
	var req model.ERPCurrencyRateInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "汇率参数无效")
		return
	}
	data, err := h.svc.CreateCurrencyRate(realUserID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) UpdateCurrencyRate(c *gin.Context) {
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPCurrencyRateInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "汇率参数无效")
		return
	}
	data, err := h.svc.UpdateCurrencyRate(id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) DeleteCurrencyRate(c *gin.Context) {
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteCurrencyRate(id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除汇率记录")
}

func (h *ERPPlatformHandler) ListTerritories(c *gin.Context) {
	data, err := h.svc.ListTerritories()
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) CreateTerritory(c *gin.Context) {
	var req model.ERPTerritoryInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "区域参数无效")
		return
	}
	data, err := h.svc.CreateTerritory(&req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) UpdateTerritory(c *gin.Context) {
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPTerritoryInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "区域参数无效")
		return
	}
	data, err := h.svc.UpdateTerritory(id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) DeleteTerritory(c *gin.Context) {
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteTerritory(id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除区域")
}

func (h *ERPPlatformHandler) ListBranches(c *gin.Context) {
	data, err := h.svc.ListBranches()
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) CreateBranch(c *gin.Context) {
	var req model.ERPBranchInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "分支机构参数无效")
		return
	}
	data, err := h.svc.CreateBranch(&req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) UpdateBranch(c *gin.Context) {
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPBranchInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "分支机构参数无效")
		return
	}
	data, err := h.svc.UpdateBranch(id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) DeleteBranch(c *gin.Context) {
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteBranch(id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除分支机构")
}

func (h *ERPPlatformHandler) ListTermsTemplates(c *gin.Context) {
	data, err := h.svc.ListTermsTemplates(c.Query("scope"))
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) CreateTermsTemplate(c *gin.Context) {
	_, realUserID := platformActorIDs(c)
	var req model.ERPTermsTemplateInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "条款模板参数无效")
		return
	}
	data, err := h.svc.CreateTermsTemplate(realUserID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) UpdateTermsTemplate(c *gin.Context) {
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPTermsTemplateInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "条款模板参数无效")
		return
	}
	data, err := h.svc.UpdateTermsTemplate(id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) DeleteTermsTemplate(c *gin.Context) {
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteTermsTemplate(id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除条款模板")
}

func (h *ERPPlatformHandler) ListDepartments(c *gin.Context) {
	flat, tree, err := h.svc.ListERPDepartments()
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	if strings.EqualFold(c.Query("format"), "tree") {
		response.OK(c, tree)
		return
	}
	response.OK(c, flat)
}

func (h *ERPPlatformHandler) CreateDepartment(c *gin.Context) {
	_, realUserID := platformActorIDs(c)
	var req model.ERPDepartmentInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "部门参数无效")
		return
	}
	data, err := h.svc.CreateERPDepartment(realUserID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) UpdateDepartment(c *gin.Context) {
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPDepartmentInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "部门参数无效")
		return
	}
	data, err := h.svc.UpdateERPDepartment(id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) DeleteDepartment(c *gin.Context) {
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteERPDepartment(id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除部门")
}

// ============================================================================
// Naming Series & Custom Fields
// ============================================================================

func (h *ERPPlatformHandler) ListNamingSeries(c *gin.Context) {
	data, err := h.svc.ListNamingSeries()
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) UpdateNamingSeries(c *gin.Context) {
	_, realUserID := platformActorIDs(c)
	doctype := strings.TrimSpace(c.Param("doctype"))
	var req model.UpdateERPNamingSeriesRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "编号规则参数无效")
		return
	}
	data, err := h.svc.UpdateNamingSeries(realUserID, doctype, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) PreviewNamingSeries(c *gin.Context) {
	var req model.ERPNamingPreviewRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "编号预览参数无效")
		return
	}
	data, err := h.svc.PreviewNamingSeries(&req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) ListCustomFields(c *gin.Context) {
	doctype := c.Query("doctype")
	enabledOnly := strings.EqualFold(c.Query("enabled_only"), "true") || c.Query("enabled_only") == "1"
	data, err := h.svc.ListCustomFields(doctype, enabledOnly)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) CreateCustomField(c *gin.Context) {
	_, realUserID := platformActorIDs(c)
	var req model.ERPCustomFieldInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "自定义字段参数无效: "+err.Error())
		return
	}
	data, err := h.svc.CreateCustomField(realUserID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) UpdateCustomField(c *gin.Context) {
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPCustomFieldInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "自定义字段参数无效: "+err.Error())
		return
	}
	data, err := h.svc.UpdateCustomField(id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) DeleteCustomField(c *gin.Context) {
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteCustomField(id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除自定义字段")
}

// ============================================================================
// Document Links & Activity Timeline
// ============================================================================

func (h *ERPPlatformHandler) ListDocumentLinks(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	doctype := strings.TrimSpace(c.Query("doctype"))
	docID, err := strconv.ParseInt(c.Query("doc_id"), 10, 64)
	if err != nil || docID <= 0 || doctype == "" {
		response.BadRequest(c, "缺少有效的 doctype 或 doc_id 参数")
		return
	}
	data, err := h.svc.GetDocumentLinks(userID, doctype, docID)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) CreateDocumentLink(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	var req model.ERPDocumentLinkInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "关联单据参数无效")
		return
	}
	data, err := h.svc.CreateDocumentLink(c.Request.Context(), userID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) DeleteDocumentLink(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteDocumentLink(userID, id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已解除单据关联")
}

func (h *ERPPlatformHandler) ListActivities(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	doctype := strings.TrimSpace(c.Query("doctype"))
	docID, err := strconv.ParseInt(c.Query("doc_id"), 10, 64)
	if err != nil || docID <= 0 || doctype == "" {
		response.BadRequest(c, "缺少有效的 doctype 或 doc_id 参数")
		return
	}
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "50"))
	data, err := h.svc.ListActivities(userID, doctype, docID, limit)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) CreateActivity(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	var req model.ERPDocumentActivityInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "动态评论参数无效")
		return
	}
	data, err := h.svc.CreateUserComment(c.Request.Context(), userID, realUserID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// Enterprise Visual Approval Workflows
// ============================================================================

func (h *ERPPlatformHandler) ListWorkflowDefinitions(c *gin.Context) {
	data, err := h.svc.ListWorkflowDefinitions(c.Query("doctype"))
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) CreateWorkflowDefinition(c *gin.Context) {
	_, realUserID := platformActorIDs(c)
	var req model.ERPWorkflowDefinitionInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "审批流定义参数无效: "+err.Error())
		return
	}
	data, err := h.svc.CreateWorkflowDefinition(realUserID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) UpdateWorkflowDefinition(c *gin.Context) {
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPWorkflowDefinitionInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "审批流定义参数无效: "+err.Error())
		return
	}
	data, err := h.svc.UpdateWorkflowDefinition(id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) DeleteWorkflowDefinition(c *gin.Context) {
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteWorkflowDefinition(id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除审批流规则")
}

func (h *ERPPlatformHandler) ListWorkflowTasks(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	status := c.DefaultQuery("status", "pending")
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	size, _ := strconv.Atoi(c.DefaultQuery("size", "20"))
	items, total, err := h.svc.ListWorkflowTasks(userID, status, page, size)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKPage(c, items, total, page, size)
}

func (h *ERPPlatformHandler) DecideWorkflowTask(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPWorkflowDecisionInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "审批决定参数无效")
		return
	}
	inst, err := h.svc.DecideWorkflowTask(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, inst)
}

func (h *ERPPlatformHandler) ListWorkflowInstances(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	doctype := c.Query("doctype")
	docID, _ := strconv.ParseInt(c.Query("doc_id"), 10, 64)
	items, err := h.svc.ListWorkflowInstances(userID, doctype, docID)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, items)
}

// ============================================================================
// Enterprise Print Templates & Preview Render
// ============================================================================

func (h *ERPPlatformHandler) ListPrintTemplates(c *gin.Context) {
	data, err := h.svc.ListPrintTemplates(c.Query("doctype"))
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) CreatePrintTemplate(c *gin.Context) {
	_, realUserID := platformActorIDs(c)
	var req model.ERPPrintTemplateInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "打印模板参数无效")
		return
	}
	data, err := h.svc.CreatePrintTemplate(realUserID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) UpdatePrintTemplate(c *gin.Context) {
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPPrintTemplateInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "打印模板参数无效")
		return
	}
	data, err := h.svc.UpdatePrintTemplate(id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) DeletePrintTemplate(c *gin.Context) {
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeletePrintTemplate(id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除打印模板")
}

func (h *ERPPlatformHandler) RenderPrintPreview(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	var req model.ERPPrintRenderRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "打印预览参数无效")
		return
	}
	data, err := h.svc.RenderPrintPreview(userID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// Role Permissions Matrix & Saved Views
// ============================================================================

func (h *ERPPlatformHandler) GetRolePermissions(c *gin.Context) {
	data, err := h.svc.GetRolePermissionMatrix()
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) SaveRolePermissions(c *gin.Context) {
	var req model.UpdateERPRolePermissionsRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "角色权限参数无效")
		return
	}
	data, err := h.svc.SaveRolePermissions(&req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) ListSavedViews(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	data, err := h.svc.ListSavedViews(c.Query("doctype"), userID)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) CreateSavedView(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	var req model.ERPSavedViewInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "视图保存参数无效")
		return
	}
	data, err := h.svc.CreateSavedView(userID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) UpdateSavedView(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPSavedViewInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "视图更新参数无效")
		return
	}
	data, err := h.svc.UpdateSavedView(id, userID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPPlatformHandler) DeleteSavedView(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteSavedView(id, userID); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除已保存视图")
}
