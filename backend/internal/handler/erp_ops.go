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

type ERPOpsHandler struct {
	svc *service.ERPOpsService
}

func NewERPOpsHandler(svc *service.ERPOpsService) *ERPOpsHandler {
	return &ERPOpsHandler{svc: svc}
}

// opsReadOnlyImpersonationGuard provides defense-in-depth read-only impersonation
// enforcement (HTTP 403 on all non-GET/HEAD/OPTIONS requests).
func opsReadOnlyImpersonationGuard() gin.HandlerFunc {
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

func opsApplyGuards(g *gin.RouterGroup, moduleGuard gin.HandlerFunc) {
	if moduleGuard != nil {
		g.Use(moduleGuard)
	}
	g.Use(opsReadOnlyImpersonationGuard())
}

// RegisterProjectRoutes mounts Projects, WBS Tasks, Activity Types & Timesheets under /erp/projects.
func (h *ERPOpsHandler) RegisterProjectRoutes(api *gin.RouterGroup, moduleGuard gin.HandlerFunc) {
	g := api.Group("/erp/projects")
	opsApplyGuards(g, moduleGuard)
	{
		g.GET("/dashboard", h.ProjectDashboard)

		g.GET("/projects", h.ListProjects)
		g.POST("/projects", h.CreateProject)
		g.GET("/projects/:id", h.GetProject)
		g.PUT("/projects/:id", h.UpdateProject)
		g.DELETE("/projects/:id", h.DeleteProject)
		g.GET("/projects/:id/profitability", h.GetProjectProfitability)
		g.GET("/projects/:id/tasks", h.ListProjectTasks)
		g.POST("/projects/:id/tasks", h.CreateProjectTask)

		g.PUT("/tasks/:id", h.UpdateProjectTask)
		g.DELETE("/tasks/:id", h.DeleteProjectTask)

		g.GET("/activity-types", h.ListActivityTypes)
		g.POST("/activity-types", h.CreateActivityType)
		g.PUT("/activity-types/:id", h.UpdateActivityType)
		g.DELETE("/activity-types/:id", h.DeleteActivityType)

		g.GET("/timesheets", h.ListTimesheets)
		g.POST("/timesheets", h.CreateTimesheet)
		g.PUT("/timesheets/:id", h.UpdateTimesheet)
		g.DELETE("/timesheets/:id", h.DeleteTimesheet)
		g.POST("/timesheets/:id/submit", h.SubmitTimesheet)
		g.POST("/timesheets/:id/bill", h.BillTimesheet)
	}
}

// RegisterSupportRoutes mounts SLA Policies, Support Tickets, Warranty/RMA & Maintenance under /erp/support.
func (h *ERPOpsHandler) RegisterSupportRoutes(api *gin.RouterGroup, moduleGuard gin.HandlerFunc) {
	g := api.Group("/erp/support")
	opsApplyGuards(g, moduleGuard)
	{
		g.GET("/dashboard", h.SupportDashboard)

		g.GET("/slas", h.ListSupportSLAs)
		g.POST("/slas", h.CreateSupportSLA)
		g.PUT("/slas/:id", h.UpdateSupportSLA)
		g.DELETE("/slas/:id", h.DeleteSupportSLA)

		g.GET("/tickets", h.ListSupportTickets)
		g.POST("/tickets", h.CreateSupportTicket)
		g.GET("/tickets/:id", h.GetSupportTicket)
		g.PUT("/tickets/:id", h.UpdateSupportTicket)
		g.POST("/tickets/:id/status", h.TransitionSupportTicketStatus)
		g.PATCH("/tickets/:id/status", h.TransitionSupportTicketStatus)
		g.DELETE("/tickets/:id", h.DeleteSupportTicket)

		g.GET("/rmas", h.ListWarrantyRMAs)
		g.POST("/rmas", h.CreateWarrantyRMA)
		g.GET("/rmas/:id", h.GetWarrantyRMA)
		g.PUT("/rmas/:id", h.UpdateWarrantyRMA)
		g.POST("/rmas/:id/resolve", h.ResolveWarrantyRMA)
		g.DELETE("/rmas/:id", h.DeleteWarrantyRMA)

		g.GET("/maintenance-schedules", h.ListMaintenanceSchedules)
		g.POST("/maintenance-schedules", h.CreateMaintenanceSchedule)
		g.PUT("/maintenance-schedules/:id", h.UpdateMaintenanceSchedule)
		g.POST("/maintenance-schedules/:id/complete-visit", h.CompleteMaintenanceVisit)
		g.DELETE("/maintenance-schedules/:id", h.DeleteMaintenanceSchedule)
	}
}

// RegisterHRRoutes mounts Designations, Employees, Leave & Attendance under /erp/hr.
func (h *ERPOpsHandler) RegisterHRRoutes(api *gin.RouterGroup, moduleGuard gin.HandlerFunc) {
	g := api.Group("/erp/hr")
	opsApplyGuards(g, moduleGuard)
	{
		g.GET("/dashboard", h.HRDashboard)

		g.GET("/designations", h.ListDesignations)
		g.POST("/designations", h.CreateDesignation)
		g.PUT("/designations/:id", h.UpdateDesignation)
		g.DELETE("/designations/:id", h.DeleteDesignation)

		g.GET("/employees", h.ListEmployees)
		g.POST("/employees", h.CreateEmployee)
		g.POST("/employees/sync-from-users", h.SyncEmployeesFromUsers)
		g.GET("/employees/:id", h.GetEmployee)
		g.PUT("/employees/:id", h.UpdateEmployee)
		g.DELETE("/employees/:id", h.DeleteEmployee)

		g.GET("/leave-types", h.ListLeaveTypes)
		g.POST("/leave-types", h.CreateLeaveType)
		g.PUT("/leave-types/:id", h.UpdateLeaveType)
		g.DELETE("/leave-types/:id", h.DeleteLeaveType)

		g.GET("/leave-balances", h.GetEmployeeLeaveBalances)
		g.GET("/leaves", h.ListLeaveApplications)
		g.POST("/leaves", h.CreateLeaveApplication)
		g.GET("/leaves/:id", h.GetLeaveApplication)
		g.POST("/leaves/:id/submit", h.SubmitLeaveApplication)
		g.POST("/leaves/:id/decide", h.DecideLeaveApplication)
		g.DELETE("/leaves/:id", h.DeleteLeaveApplication)

		g.GET("/attendance", h.ListAttendance)
		g.POST("/attendance/check-in", h.CheckInAttendance)
		g.POST("/attendance/check-out", h.CheckOutAttendance)
		g.GET("/attendance/summary", h.GetAttendanceMonthlySummary)
	}
}

// RegisterAssetRoutes mounts Asset Categories, Assets, Depreciation, Movements & Maintenance under /erp/assets.
func (h *ERPOpsHandler) RegisterAssetRoutes(api *gin.RouterGroup, moduleGuard gin.HandlerFunc) {
	g := api.Group("/erp/assets")
	opsApplyGuards(g, moduleGuard)
	{
		g.GET("/dashboard", h.AssetDashboard)

		g.GET("/categories", h.ListAssetCategories)
		g.POST("/categories", h.CreateAssetCategory)
		g.PUT("/categories/:id", h.UpdateAssetCategory)
		g.DELETE("/categories/:id", h.DeleteAssetCategory)

		g.GET("/assets", h.ListAssets)
		g.POST("/assets", h.CreateAsset)
		g.GET("/assets/:id", h.GetAsset)
		g.PUT("/assets/:id", h.UpdateAsset)
		g.DELETE("/assets/:id", h.DeleteAsset)
		g.POST("/assets/:id/activate", h.ActivateAsset)

		g.GET("/depreciation/schedules", h.ListDepreciationSchedules)
		g.POST("/depreciation/run-monthly", h.RunMonthlyDepreciation)

		g.GET("/movements", h.ListAssetMovements)
		g.POST("/movements", h.CreateAssetMovement)

		g.GET("/maintenance", h.ListAssetMaintenance)
		g.POST("/maintenance", h.CreateAssetMaintenance)
		g.PUT("/maintenance/:id", h.UpdateAssetMaintenance)
		g.DELETE("/maintenance/:id", h.DeleteAssetMaintenance)
	}
}

// ============================================================================
// Shared Handler Helpers
// ============================================================================

func opsActorIDs(c *gin.Context) (int64, int64) {
	uid := c.GetInt64("user_id")
	realUID := c.GetInt64("real_user_id")
	if realUID == 0 {
		realUID = uid
	}
	return uid, realUID
}

func opsParseID(c *gin.Context, param string) (int64, bool) {
	id, err := strconv.ParseInt(c.Param(param), 10, 64)
	if err != nil || id <= 0 {
		response.BadRequest(c, "无效的编号参数")
		return 0, false
	}
	return id, true
}

func opsQueryInt64(c *gin.Context, key string) int64 {
	v, _ := strconv.ParseInt(strings.TrimSpace(c.Query(key)), 10, 64)
	return v
}

func opsQueryInt(c *gin.Context, key string, def int) int {
	v, err := strconv.Atoi(strings.TrimSpace(c.Query(key)))
	if err != nil || v <= 0 {
		return def
	}
	return v
}

func opsQueryBool(c *gin.Context, key string) bool {
	v := strings.ToLower(strings.TrimSpace(c.Query(key)))
	return v == "true" || v == "1"
}

func handleOpsError(c *gin.Context, err error) {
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
			switch pqErr.Code {
			case "23505":
				response.Conflict(c, "记录已存在，请检查编码、单号或唯一字段是否重复")
				return
			case "23503":
				response.BadRequest(c, "关联引用记录不存在或正在被使用")
				return
			case "23514":
				response.BadRequest(c, "字段取值不符合数据约束")
				return
			}
		}
		response.ServerError(c, err.Error())
	}
}

// ============================================================================
// 1. Projects Handlers
// ============================================================================

func (h *ERPOpsHandler) ProjectDashboard(c *gin.Context) {
	data, err := h.svc.GetProjectDashboard(c.Request.Context())
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) ListProjects(c *gin.Context) {
	page := opsQueryInt(c, "page", 1)
	size := opsQueryInt(c, "size", 50)
	list, total, err := h.svc.ListProjects(model.ERPProjectFilter{
		Search:     c.Query("search"),
		Status:     c.Query("status"),
		Priority:   c.Query("priority"),
		ManagerID:  opsQueryInt64(c, "manager_id"),
		CustomerID: opsQueryInt64(c, "customer_id"),
		Page:       page,
		Size:       size,
	})
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPOpsHandler) GetProject(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetProject(c.Request.Context(), id)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) CreateProject(c *gin.Context) {
	uid, realUID := opsActorIDs(c)
	var req model.ERPProjectInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "项目参数格式无效: "+err.Error())
		return
	}
	data, err := h.svc.CreateProject(c.Request.Context(), uid, realUID, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) UpdateProject(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	uid, realUID := opsActorIDs(c)
	var req model.ERPProjectInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "项目参数格式无效: "+err.Error())
		return
	}
	data, err := h.svc.UpdateProject(c.Request.Context(), uid, realUID, id, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) DeleteProject(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteProject(id); err != nil {
		handleOpsError(c, err)
		return
	}
	response.OKMsg(c, "已删除项目")
}

func (h *ERPOpsHandler) GetProjectProfitability(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetProjectProfitability(c.Request.Context(), id)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) ListProjectTasks(c *gin.Context) {
	projectID, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	asTree := strings.EqualFold(c.Query("format"), "tree")
	data, err := h.svc.ListProjectTasks(c.Request.Context(), projectID, asTree)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) CreateProjectTask(c *gin.Context) {
	projectID, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	uid, realUID := opsActorIDs(c)
	var req model.ERPProjectTaskInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "项目任务参数无效: "+err.Error())
		return
	}
	data, err := h.svc.CreateProjectTask(c.Request.Context(), uid, realUID, projectID, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) UpdateProjectTask(c *gin.Context) {
	taskID, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	uid, realUID := opsActorIDs(c)
	var req model.ERPProjectTaskInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "项目任务参数无效: "+err.Error())
		return
	}
	data, err := h.svc.UpdateProjectTask(c.Request.Context(), uid, realUID, taskID, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) DeleteProjectTask(c *gin.Context) {
	taskID, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	uid, realUID := opsActorIDs(c)
	if err := h.svc.DeleteProjectTask(c.Request.Context(), uid, realUID, taskID); err != nil {
		handleOpsError(c, err)
		return
	}
	response.OKMsg(c, "已删除项目任务")
}

func (h *ERPOpsHandler) ListActivityTypes(c *gin.Context) {
	data, err := h.svc.ListActivityTypes(opsQueryBool(c, "enabled_only"))
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) CreateActivityType(c *gin.Context) {
	var req model.ERPActivityTypeInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "作业类型参数无效: "+err.Error())
		return
	}
	data, err := h.svc.CreateActivityType(&req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) UpdateActivityType(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	var req model.ERPActivityTypeInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "作业类型参数无效: "+err.Error())
		return
	}
	data, err := h.svc.UpdateActivityType(id, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) DeleteActivityType(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteActivityType(id); err != nil {
		handleOpsError(c, err)
		return
	}
	response.OKMsg(c, "已删除作业类型")
}

func (h *ERPOpsHandler) ListTimesheets(c *gin.Context) {
	page := opsQueryInt(c, "page", 1)
	size := opsQueryInt(c, "size", 50)
	list, total, err := h.svc.ListTimesheets(model.ERPTimesheetFilter{
		ProjectID:      opsQueryInt64(c, "project_id"),
		TaskID:         opsQueryInt64(c, "task_id"),
		EmployeeUserID: opsQueryInt64(c, "employee_user_id"),
		Status:         c.Query("status"),
		DateFrom:       c.Query("date_from"),
		DateTo:         c.Query("date_to"),
		Page:           page,
		Size:           size,
	})
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPOpsHandler) CreateTimesheet(c *gin.Context) {
	uid, realUID := opsActorIDs(c)
	var req model.ERPTimesheetInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "工时参数无效: "+err.Error())
		return
	}
	data, err := h.svc.CreateTimesheet(c.Request.Context(), uid, realUID, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) UpdateTimesheet(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	uid, _ := opsActorIDs(c)
	var req model.ERPTimesheetInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "工时参数无效: "+err.Error())
		return
	}
	data, err := h.svc.UpdateTimesheet(c.Request.Context(), uid, id, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) SubmitTimesheet(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	uid, realUID := opsActorIDs(c)
	data, err := h.svc.SubmitTimesheet(c.Request.Context(), uid, realUID, id)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) BillTimesheet(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	uid, realUID := opsActorIDs(c)
	var req model.ERPTimesheetBillInput
	_ = c.ShouldBindJSON(&req)
	data, err := h.svc.BillTimesheet(c.Request.Context(), uid, realUID, id, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) DeleteTimesheet(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteTimesheet(c.Request.Context(), id); err != nil {
		handleOpsError(c, err)
		return
	}
	response.OKMsg(c, "已删除工时记录")
}

// ============================================================================
// 2. Support / SLA / Warranty RMA / Maintenance Handlers
// ============================================================================

func (h *ERPOpsHandler) SupportDashboard(c *gin.Context) {
	data, err := h.svc.GetSupportDashboard(c.Request.Context())
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) ListSupportSLAs(c *gin.Context) {
	data, err := h.svc.ListSupportSLAs(opsQueryBool(c, "enabled_only"))
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) CreateSupportSLA(c *gin.Context) {
	var req model.ERPSupportSLAInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "SLA 策略参数无效: "+err.Error())
		return
	}
	data, err := h.svc.CreateSupportSLA(&req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) UpdateSupportSLA(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	var req model.ERPSupportSLAInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "SLA 策略参数无效: "+err.Error())
		return
	}
	data, err := h.svc.UpdateSupportSLA(id, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) DeleteSupportSLA(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteSupportSLA(id); err != nil {
		handleOpsError(c, err)
		return
	}
	response.OKMsg(c, "已删除 SLA 策略")
}

func (h *ERPOpsHandler) ListSupportTickets(c *gin.Context) {
	page := opsQueryInt(c, "page", 1)
	size := opsQueryInt(c, "size", 50)
	list, total, err := h.svc.ListSupportTickets(model.ERPSupportTicketFilter{
		Search:       c.Query("search"),
		Status:       c.Query("status"),
		Priority:     c.Query("priority"),
		Category:     c.Query("category"),
		SLAStatus:    c.Query("sla_status"),
		CustomerID:   opsQueryInt64(c, "customer_id"),
		TradeOrderID: opsQueryInt64(c, "trade_order_id"),
		AssigneeID:   opsQueryInt64(c, "assignee_id"),
		Page:         page,
		Size:         size,
	})
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPOpsHandler) GetSupportTicket(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetSupportTicket(c.Request.Context(), id)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) CreateSupportTicket(c *gin.Context) {
	uid, realUID := opsActorIDs(c)
	var req model.ERPSupportTicketInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "售后工单参数无效: "+err.Error())
		return
	}
	data, err := h.svc.CreateSupportTicket(c.Request.Context(), uid, realUID, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) UpdateSupportTicket(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	uid, realUID := opsActorIDs(c)
	var req model.ERPSupportTicketInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "售后工单参数无效: "+err.Error())
		return
	}
	data, err := h.svc.UpdateSupportTicket(c.Request.Context(), uid, realUID, id, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) TransitionSupportTicketStatus(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	uid, realUID := opsActorIDs(c)
	var req model.ERPSupportTicketStatusInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "工单状态参数无效: "+err.Error())
		return
	}
	data, err := h.svc.TransitionSupportTicketStatus(c.Request.Context(), uid, realUID, id, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) DeleteSupportTicket(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteSupportTicket(id); err != nil {
		handleOpsError(c, err)
		return
	}
	response.OKMsg(c, "已删除售后工单")
}

func (h *ERPOpsHandler) ListWarrantyRMAs(c *gin.Context) {
	page := opsQueryInt(c, "page", 1)
	size := opsQueryInt(c, "size", 50)
	list, total, err := h.svc.ListWarrantyRMAs(model.ERPRMAFilter{
		Search:       c.Query("search"),
		Status:       c.Query("status"),
		RMAType:      c.Query("rma_type"),
		CustomerID:   opsQueryInt64(c, "customer_id"),
		TradeOrderID: opsQueryInt64(c, "trade_order_id"),
		Page:         page,
		Size:         size,
	})
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPOpsHandler) GetWarrantyRMA(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetWarrantyRMA(c.Request.Context(), id)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) CreateWarrantyRMA(c *gin.Context) {
	uid, realUID := opsActorIDs(c)
	var req model.ERPWarrantyRMAInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "保修/RMA 参数无效: "+err.Error())
		return
	}
	data, err := h.svc.CreateWarrantyRMA(c.Request.Context(), uid, realUID, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) UpdateWarrantyRMA(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	uid, realUID := opsActorIDs(c)
	var req model.ERPWarrantyRMAInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "保修/RMA 参数无效: "+err.Error())
		return
	}
	data, err := h.svc.UpdateWarrantyRMA(c.Request.Context(), uid, realUID, id, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) ResolveWarrantyRMA(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	uid, realUID := opsActorIDs(c)
	var req model.ERPRMAResolveInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "RMA 办结参数无效: "+err.Error())
		return
	}
	data, err := h.svc.ResolveWarrantyRMA(c.Request.Context(), uid, realUID, id, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) DeleteWarrantyRMA(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteWarrantyRMA(id); err != nil {
		handleOpsError(c, err)
		return
	}
	response.OKMsg(c, "已删除 RMA 单")
}

func (h *ERPOpsHandler) ListMaintenanceSchedules(c *gin.Context) {
	data, err := h.svc.ListMaintenanceSchedules(c.Query("status"))
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) CreateMaintenanceSchedule(c *gin.Context) {
	uid, _ := opsActorIDs(c)
	var req model.ERPMaintenanceScheduleInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "维保计划参数无效: "+err.Error())
		return
	}
	data, err := h.svc.CreateMaintenanceSchedule(c.Request.Context(), uid, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) UpdateMaintenanceSchedule(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	var req model.ERPMaintenanceScheduleInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "维保计划参数无效: "+err.Error())
		return
	}
	data, err := h.svc.UpdateMaintenanceSchedule(c.Request.Context(), id, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) CompleteMaintenanceVisit(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	uid, _ := opsActorIDs(c)
	var req model.ERPMaintenanceCompleteVisitInput
	_ = c.ShouldBindJSON(&req)
	data, err := h.svc.CompleteMaintenanceVisit(c.Request.Context(), uid, id, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) DeleteMaintenanceSchedule(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteMaintenanceSchedule(id); err != nil {
		handleOpsError(c, err)
		return
	}
	response.OKMsg(c, "已删除维保计划")
}

// ============================================================================
// 3. HR Handlers
// ============================================================================

func (h *ERPOpsHandler) HRDashboard(c *gin.Context) {
	data, err := h.svc.GetHRDashboard(c.Request.Context())
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) ListDesignations(c *gin.Context) {
	data, err := h.svc.ListDesignations(opsQueryBool(c, "enabled_only"))
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) CreateDesignation(c *gin.Context) {
	var req model.ERPHRDesignationInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "岗位参数无效: "+err.Error())
		return
	}
	data, err := h.svc.CreateDesignation(&req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) UpdateDesignation(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	var req model.ERPHRDesignationInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "岗位参数无效: "+err.Error())
		return
	}
	data, err := h.svc.UpdateDesignation(id, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) DeleteDesignation(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteDesignation(id); err != nil {
		handleOpsError(c, err)
		return
	}
	response.OKMsg(c, "已删除岗位")
}

func (h *ERPOpsHandler) ListEmployees(c *gin.Context) {
	uid, _ := opsActorIDs(c)
	page := opsQueryInt(c, "page", 1)
	size := opsQueryInt(c, "size", 50)
	list, total, err := h.svc.ListEmployees(uid, model.ERPHREmployeeFilter{
		Search:        c.Query("search"),
		Status:        c.Query("status"),
		DepartmentID:  opsQueryInt64(c, "department_id"),
		DesignationID: opsQueryInt64(c, "designation_id"),
		Page:          page,
		Size:          size,
	})
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPOpsHandler) GetEmployee(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	uid, _ := opsActorIDs(c)
	data, err := h.svc.GetEmployee(c.Request.Context(), uid, id)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) CreateEmployee(c *gin.Context) {
	uid, realUID := opsActorIDs(c)
	var req model.ERPHREmployeeInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "员工档案参数无效: "+err.Error())
		return
	}
	data, err := h.svc.CreateEmployee(c.Request.Context(), uid, realUID, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) UpdateEmployee(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	uid, realUID := opsActorIDs(c)
	var req model.ERPHREmployeeInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "员工档案参数无效: "+err.Error())
		return
	}
	data, err := h.svc.UpdateEmployee(c.Request.Context(), uid, realUID, id, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) DeleteEmployee(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteEmployee(id); err != nil {
		handleOpsError(c, err)
		return
	}
	response.OKMsg(c, "已删除员工档案")
}

func (h *ERPOpsHandler) SyncEmployeesFromUsers(c *gin.Context) {
	uid, realUID := opsActorIDs(c)
	data, err := h.svc.SyncEmployeesFromUsers(c.Request.Context(), uid, realUID)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) ListLeaveTypes(c *gin.Context) {
	data, err := h.svc.ListLeaveTypes(opsQueryBool(c, "enabled_only"))
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) CreateLeaveType(c *gin.Context) {
	var req model.ERPHRLeaveTypeInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "假期类型参数无效: "+err.Error())
		return
	}
	data, err := h.svc.CreateLeaveType(&req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) UpdateLeaveType(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	var req model.ERPHRLeaveTypeInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "假期类型参数无效: "+err.Error())
		return
	}
	data, err := h.svc.UpdateLeaveType(id, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) DeleteLeaveType(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteLeaveType(id); err != nil {
		handleOpsError(c, err)
		return
	}
	response.OKMsg(c, "已删除假期类型")
}

func (h *ERPOpsHandler) GetEmployeeLeaveBalances(c *gin.Context) {
	uid, _ := opsActorIDs(c)
	empID := opsQueryInt64(c, "employee_id")
	year := opsQueryInt(c, "year", 0)
	data, err := h.svc.GetEmployeeLeaveBalances(c.Request.Context(), uid, empID, year)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) ListLeaveApplications(c *gin.Context) {
	page := opsQueryInt(c, "page", 1)
	size := opsQueryInt(c, "size", 50)
	list, total, err := h.svc.ListLeaveApplications(model.ERPHRLeaveFilter{
		EmployeeID:  opsQueryInt64(c, "employee_id"),
		LeaveTypeID: opsQueryInt64(c, "leave_type_id"),
		Status:      c.Query("status"),
		Year:        opsQueryInt(c, "year", 0),
		Page:        page,
		Size:        size,
	})
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPOpsHandler) GetLeaveApplication(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetLeaveApplication(c.Request.Context(), id)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) CreateLeaveApplication(c *gin.Context) {
	uid, realUID := opsActorIDs(c)
	var req model.ERPHRLeaveApplicationInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "请假申请参数无效: "+err.Error())
		return
	}
	data, err := h.svc.CreateLeaveApplication(c.Request.Context(), uid, realUID, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) SubmitLeaveApplication(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	uid, realUID := opsActorIDs(c)
	data, err := h.svc.SubmitLeaveApplication(c.Request.Context(), uid, realUID, id)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) DecideLeaveApplication(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	uid, realUID := opsActorIDs(c)
	var req model.ERPHRLeaveDecisionInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "请假审批参数无效: "+err.Error())
		return
	}
	data, err := h.svc.DecideLeaveApplication(c.Request.Context(), uid, realUID, id, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) DeleteLeaveApplication(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteLeaveApplication(id); err != nil {
		handleOpsError(c, err)
		return
	}
	response.OKMsg(c, "已删除请假申请")
}

func (h *ERPOpsHandler) ListAttendance(c *gin.Context) {
	page := opsQueryInt(c, "page", 1)
	size := opsQueryInt(c, "size", 100)
	list, total, err := h.svc.ListAttendance(model.ERPHRAttendanceFilter{
		EmployeeID:   opsQueryInt64(c, "employee_id"),
		DepartmentID: opsQueryInt64(c, "department_id"),
		Month:        c.Query("month"),
		Status:       c.Query("status"),
		Page:         page,
		Size:         size,
	})
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPOpsHandler) CheckInAttendance(c *gin.Context) {
	uid, _ := opsActorIDs(c)
	var req model.ERPHRAttendanceCheckInput
	_ = c.ShouldBindJSON(&req)
	data, err := h.svc.CheckInAttendance(c.Request.Context(), uid, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) CheckOutAttendance(c *gin.Context) {
	uid, _ := opsActorIDs(c)
	var req model.ERPHRAttendanceCheckInput
	_ = c.ShouldBindJSON(&req)
	data, err := h.svc.CheckOutAttendance(c.Request.Context(), uid, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) GetAttendanceMonthlySummary(c *gin.Context) {
	data, err := h.svc.GetAttendanceMonthlySummary(c.Query("month"), opsQueryInt64(c, "department_id"))
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// 4. Fixed Assets Handlers
// ============================================================================

func (h *ERPOpsHandler) AssetDashboard(c *gin.Context) {
	data, err := h.svc.GetAssetDashboard(c.Request.Context())
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) ListAssetCategories(c *gin.Context) {
	data, err := h.svc.ListAssetCategories(opsQueryBool(c, "enabled_only"))
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) CreateAssetCategory(c *gin.Context) {
	var req model.ERPAssetCategoryInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "资产分类参数无效: "+err.Error())
		return
	}
	data, err := h.svc.CreateAssetCategory(&req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) UpdateAssetCategory(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	var req model.ERPAssetCategoryInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "资产分类参数无效: "+err.Error())
		return
	}
	data, err := h.svc.UpdateAssetCategory(id, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) DeleteAssetCategory(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteAssetCategory(id); err != nil {
		handleOpsError(c, err)
		return
	}
	response.OKMsg(c, "已删除资产分类")
}

func (h *ERPOpsHandler) ListAssets(c *gin.Context) {
	page := opsQueryInt(c, "page", 1)
	size := opsQueryInt(c, "size", 50)
	list, total, err := h.svc.ListAssets(model.ERPAssetFilter{
		Search:          c.Query("search"),
		Status:          c.Query("status"),
		CategoryID:      opsQueryInt64(c, "category_id"),
		DepartmentID:    opsQueryInt64(c, "department_id"),
		CustodianUserID: opsQueryInt64(c, "custodian_user_id"),
		Page:            page,
		Size:            size,
	})
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPOpsHandler) GetAsset(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetAsset(c.Request.Context(), id)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) CreateAsset(c *gin.Context) {
	uid, realUID := opsActorIDs(c)
	var req model.ERPAssetInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "固定资产参数无效: "+err.Error())
		return
	}
	data, err := h.svc.CreateAsset(c.Request.Context(), uid, realUID, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) UpdateAsset(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	uid, realUID := opsActorIDs(c)
	var req model.ERPAssetInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "固定资产参数无效: "+err.Error())
		return
	}
	data, err := h.svc.UpdateAsset(c.Request.Context(), uid, realUID, id, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) DeleteAsset(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteAsset(id); err != nil {
		handleOpsError(c, err)
		return
	}
	response.OKMsg(c, "已删除固定资产")
}

func (h *ERPOpsHandler) ActivateAsset(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	uid, realUID := opsActorIDs(c)
	data, err := h.svc.ActivateAsset(c.Request.Context(), uid, realUID, id)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) ListDepreciationSchedules(c *gin.Context) {
	data, err := h.svc.ListDepreciationSchedules(
		c.Request.Context(),
		opsQueryInt64(c, "asset_id"),
		c.Query("period"),
		c.Query("status"),
	)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) RunMonthlyDepreciation(c *gin.Context) {
	uid, realUID := opsActorIDs(c)
	var req model.ERPAssetRunDepreciationInput
	_ = c.ShouldBindJSON(&req)
	data, err := h.svc.RunMonthlyDepreciation(c.Request.Context(), uid, realUID, req.Period)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) ListAssetMovements(c *gin.Context) {
	data, err := h.svc.ListAssetMovements(opsQueryInt64(c, "asset_id"))
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) CreateAssetMovement(c *gin.Context) {
	uid, realUID := opsActorIDs(c)
	var req model.ERPAssetMovementInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "资产流转参数无效: "+err.Error())
		return
	}
	data, err := h.svc.CreateAssetMovement(c.Request.Context(), uid, realUID, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) ListAssetMaintenance(c *gin.Context) {
	data, err := h.svc.ListAssetMaintenance(opsQueryInt64(c, "asset_id"), c.Query("status"))
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) CreateAssetMaintenance(c *gin.Context) {
	uid, realUID := opsActorIDs(c)
	var req model.ERPAssetMaintenanceInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "资产维保参数无效: "+err.Error())
		return
	}
	data, err := h.svc.CreateAssetMaintenance(c.Request.Context(), uid, realUID, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) UpdateAssetMaintenance(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	uid, realUID := opsActorIDs(c)
	var req model.ERPAssetMaintenanceInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "资产维保参数无效: "+err.Error())
		return
	}
	data, err := h.svc.UpdateAssetMaintenance(c.Request.Context(), uid, realUID, id, &req)
	if err != nil {
		handleOpsError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPOpsHandler) DeleteAssetMaintenance(c *gin.Context) {
	id, ok := opsParseID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteAssetMaintenance(id); err != nil {
		handleOpsError(c, err)
		return
	}
	response.OKMsg(c, "已删除资产维保记录")
}
