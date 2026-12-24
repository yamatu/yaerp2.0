package main

import (
	"database/sql"

	"github.com/gin-gonic/gin"

	"yaerp/internal/handler"
	"yaerp/internal/middleware"
	"yaerp/internal/model"
	"yaerp/internal/repo"
	"yaerp/internal/service"
)

// erpWiringDeps bundles core application dependencies passed once from main.go
// so Wave 3 integration wires all 5 enterprise domains without touching main.go again.
type erpWiringDeps struct {
	db                *sql.DB
	userRepo          *repo.UserRepo
	automationRepo    *repo.AutomationRepo
	tradeRepo         *repo.TradeRepo
	departmentRepo    *repo.DepartmentRepo
	tradeService      *service.TradeService
	sheetService      *service.SheetService
	automationService *service.AutomationService
	aiHandler         *handler.AIHandler
	pushNotifications func([]int64)
	api               *gin.RouterGroup
	admin             *gin.RouterGroup
}

// wireERPModules initializes the Enterprise Platform Core (Wave 1) and wires all
// 5 Wave 2 enterprise ERP domains (WMS, Finance, CRM/Buying, Manufacturing/QC,
// Projects/Support/HR/Assets) with cross-module posters, module-guarded routes,
// Awesomebar SearchProviders, Workspace KPIProviders, and WorkflowCallbacks.
func wireERPModules(deps erpWiringDeps) *service.ERPPlatformService {
	// =========================================================================
	// 1. Wave 1: Enterprise Platform Core
	// =========================================================================
	platformRepo := repo.NewERPPlatformRepo(deps.db)
	platformService := service.NewERPPlatformService(
		platformRepo,
		deps.userRepo,
		deps.automationRepo,
		deps.tradeService,
		deps.sheetService,
	)
	if deps.pushNotifications != nil {
		platformService.SetNotificationHook(deps.pushNotifications)
	}
	if deps.automationService != nil {
		deps.automationService.SetERPApprovalCounter(platformService.CountPendingWorkflowTasks)
	}
	if deps.aiHandler != nil {
		deps.aiHandler.SetERPPlatform(platformService)
	}

	platformHandler := handler.NewERPPlatformHandler(platformService)
	platformHandler.RegisterRoutes(deps.api, deps.admin)

	// =========================================================================
	// 2. Wave 2: Instantiate All 5 Enterprise Domain Repos, Services & Handlers
	// =========================================================================

	// Wave 2A: WMS & Inventory (088)
	wmsRepo := repo.NewERPWMSRepo(deps.db)
	wmsService := service.NewERPWMSService(wmsRepo, platformService)
	wmsHandler := handler.NewERPWMSHandler(wmsService)

	// Wave 2B: Finance & Accounting Center (089)
	financeRepo := repo.NewERPFinanceRepo(deps.db)
	financeService := service.NewERPFinanceService(financeRepo, platformService)
	financeHandler := handler.NewERPFinanceHandler(financeService)

	// Wave 2C: CRM Sales Pipeline & Procurement Governance (090)
	crmBuyingRepo := repo.NewERPCRMBuyingRepo(deps.db)
	crmBuyingService := service.NewERPCRMBuyingService(crmBuyingRepo, platformService)
	crmBuyingHandler := handler.NewERPCRMBuyingHandler(crmBuyingService)

	// Wave 2D: Manufacturing, Subcontracting & Quality Control (091)
	mfgQCRepo := repo.NewERPMfgQCRepo(deps.db)
	mfgQCService := service.NewERPMfgQCService(mfgQCRepo, platformService, wmsService)
	mfgQCHandler := handler.NewERPMfgQCHandler(mfgQCService)

	// Wave 2E: Projects, Support/RMA, HR & Fixed Assets (092)
	opsRepo := repo.NewERPOpsRepo(deps.db)
	opsService := service.NewERPOpsService(opsRepo, deps.userRepo, platformService)
	opsHandler := handler.NewERPOpsHandler(opsService)

	// =========================================================================
	// 3. Cross-Module Narrow Contract Injection (WMSStockPoster / FinanceGLPoster)
	// =========================================================================
	wmsService.SetFinanceGLPoster(financeService)
	crmBuyingService.SetWMSStockPoster(wmsService)
	crmBuyingService.SetFinanceGLPoster(financeService)
	mfgQCService.SetFinancePoster(financeService)
	opsService.SetWMSPoster(wmsService)
	opsService.SetFinancePoster(financeService)

	// =========================================================================
	// 4. Register All 10 Guarded Enterprise Module Route Groups under /api/erp/*
	// =========================================================================
	wmsHandler.RegisterRoutes(
		deps.api,
		middleware.RequireModuleEnabled(platformService, model.ERPModuleWMS),
	)
	financeHandler.RegisterRoutes(
		deps.api,
		middleware.RequireModuleEnabled(platformService, model.ERPModuleFinance),
	)
	crmBuyingHandler.RegisterCRMRoutes(
		deps.api,
		middleware.RequireModuleEnabled(platformService, model.ERPModuleCRM),
	)
	crmBuyingHandler.RegisterBuyingRoutes(
		deps.api,
		middleware.RequireModuleEnabled(platformService, model.ERPModuleProcurement),
	)
	mfgQCHandler.RegisterMfgRoutes(
		deps.api,
		middleware.RequireModuleEnabled(platformService, model.ERPModuleManufacturing),
	)
	mfgQCHandler.RegisterQCRoutes(
		deps.api,
		middleware.RequireModuleEnabled(platformService, model.ERPModuleQuality),
	)
	opsHandler.RegisterProjectRoutes(
		deps.api,
		middleware.RequireModuleEnabled(platformService, model.ERPModuleProjects),
	)
	opsHandler.RegisterSupportRoutes(
		deps.api,
		middleware.RequireModuleEnabled(platformService, model.ERPModuleSupport),
	)
	opsHandler.RegisterHRRoutes(
		deps.api,
		middleware.RequireModuleEnabled(platformService, model.ERPModuleHR),
	)
	opsHandler.RegisterAssetRoutes(
		deps.api,
		middleware.RequireModuleEnabled(platformService, model.ERPModuleAssets),
	)

	// =========================================================================
	// 5. Register Awesomebar SearchProviders (Scoped by Canonical Module Key)
	// =========================================================================
	platformService.RegisterSearchProvider(model.ERPModuleWMS, wmsService.SearchProvider)
	platformService.RegisterSearchProvider(model.ERPModuleFinance, financeService.SearchProvider)
	platformService.RegisterSearchProvider(model.ERPModuleCRM, crmBuyingService.CRMSearchProvider)
	platformService.RegisterSearchProvider(model.ERPModuleProcurement, crmBuyingService.BuyingSearchProvider)
	platformService.RegisterSearchProvider(model.ERPModuleManufacturing, mfgQCService.MfgSearchProvider)
	platformService.RegisterSearchProvider(model.ERPModuleQuality, mfgQCService.QCSearchProvider)
	platformService.RegisterSearchProvider(model.ERPModuleProjects, opsService.ProjectsSearchProvider)
	platformService.RegisterSearchProvider(model.ERPModuleSupport, opsService.SupportSearchProvider)
	platformService.RegisterSearchProvider(model.ERPModuleHR, opsService.HRSearchProvider)
	platformService.RegisterSearchProvider(model.ERPModuleAssets, opsService.AssetsSearchProvider)

	// =========================================================================
	// 6. Register Enterprise Workspace KPIProviders (Scoped by Canonical Module Key)
	// =========================================================================
	platformService.RegisterWorkspaceKPIProvider(model.ERPModuleWMS, wmsService.WorkspaceKPIProvider)
	platformService.RegisterWorkspaceKPIProvider(model.ERPModuleFinance, financeService.WorkspaceKPIProvider)
	platformService.RegisterWorkspaceKPIProvider(model.ERPModuleCRM, crmBuyingService.CRMWorkspaceKPIProvider)
	platformService.RegisterWorkspaceKPIProvider(model.ERPModuleProcurement, crmBuyingService.BuyingWorkspaceKPIProvider)
	platformService.RegisterWorkspaceKPIProvider(model.ERPModuleManufacturing, mfgQCService.MfgWorkspaceKPIProvider)
	platformService.RegisterWorkspaceKPIProvider(model.ERPModuleQuality, mfgQCService.QCWorkspaceKPIProvider)
	platformService.RegisterWorkspaceKPIProvider(model.ERPModuleProjects, opsService.ProjectsKPIProvider)
	platformService.RegisterWorkspaceKPIProvider(model.ERPModuleSupport, opsService.SupportKPIProvider)
	platformService.RegisterWorkspaceKPIProvider(model.ERPModuleHR, opsService.HRKPIProvider)
	platformService.RegisterWorkspaceKPIProvider(model.ERPModuleAssets, opsService.AssetsKPIProvider)

	// =========================================================================
	// 7. Register Transactional Approval Workflow Callbacks (/tasks -> Domain)
	// =========================================================================
	platformService.RegisterWorkflowCallback("expense_claim", financeService.HandleWorkflowDecision)
	platformService.RegisterWorkflowCallback("purchase_order", crmBuyingService.WorkflowCallback)
	platformService.RegisterWorkflowCallback("material_request", crmBuyingService.WorkflowCallback)
	platformService.RegisterWorkflowCallback("leave_application", opsService.HandleWorkflowCallback)
	platformService.RegisterWorkflowCallback("leave_request", opsService.HandleWorkflowCallback)

	return platformService
}
