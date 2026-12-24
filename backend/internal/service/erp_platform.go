package service

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"yaerp/internal/model"
	"yaerp/internal/repo"
)

var (
	ErrERPModuleDisabled   = errors.New("erp module disabled")
	ErrERPPermissionDenied = errors.New("erp permission denied")
	ErrERPInvalidInput     = errors.New("erp invalid input")
	ErrERPNotFound         = errors.New("erp resource not found")
)

const erpModuleCacheTTL = 30 * time.Second

var (
	customFieldKeyPattern  = regexp.MustCompile(`^[a-z][a-z0-9_]{1,40}$`)
	namingSeqTokenPattern  = regexp.MustCompile(`\{SEQ(?::(\d+))?\}`)
	printTemplateVarRegexp = regexp.MustCompile(`\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}`)
)

// Compile-time check that *ERPPlatformService satisfies ERPPlatformHooks.
var _ ERPPlatformHooks = (*ERPPlatformService)(nil)

type erpModuleCache struct {
	mu        sync.RWMutex
	refreshMu sync.Mutex
	modules   []model.ERPModuleConfig
	byKey     map[string]model.ERPModuleConfig
	loadedAt  time.Time
	version   atomic.Uint64
}

type erpSearchRegistration struct {
	moduleKey string
	provider  ERPSearchProvider
}

type erpKPIRegistration struct {
	moduleKey string
	provider  ERPWorkspaceKPIProvider
}

// ERPPlatformService implements the Enterprise Platform Core:
// Company Profile, 6-Mode Engine, 19-Module Registry with 30s RWMutex cache,
// Setup Masters, Atomic Naming Series, Custom Fields, Document Links,
// Dual-Actor Activity Timeline, Visual Approval Workflow Engine,
// Enterprise Print Renderer, Role Permissions Matrix, Saved Views,
// Enterprise Workspace Summary, and Awesomebar Server Search.
type ERPPlatformService struct {
	repo           *repo.ERPPlatformRepo
	userRepo       *repo.UserRepo
	automationRepo *repo.AutomationRepo
	tradeService   *TradeService
	sheetService   *SheetService

	cache            erpModuleCache
	notificationHook func([]int64)

	providersMu       sync.RWMutex
	searchProviders   []erpSearchRegistration
	kpiProviders      []erpKPIRegistration
	workflowCallbacks map[string]ERPWorkflowCallback
}

func NewERPPlatformService(
	platformRepo *repo.ERPPlatformRepo,
	userRepo *repo.UserRepo,
	automationRepo *repo.AutomationRepo,
	tradeService *TradeService,
	sheetService *SheetService,
) *ERPPlatformService {
	return &ERPPlatformService{
		repo:              platformRepo,
		userRepo:          userRepo,
		automationRepo:    automationRepo,
		tradeService:      tradeService,
		sheetService:      sheetService,
		workflowCallbacks: make(map[string]ERPWorkflowCallback),
	}
}

func (s *ERPPlatformService) SetNotificationHook(hook func([]int64)) {
	s.notificationHook = hook
}

func (s *ERPPlatformService) RegisterSearchProvider(moduleKey string, provider ERPSearchProvider) {
	if provider == nil {
		return
	}
	s.providersMu.Lock()
	s.searchProviders = append(s.searchProviders, erpSearchRegistration{
		moduleKey: strings.TrimSpace(moduleKey),
		provider:  provider,
	})
	s.providersMu.Unlock()
}

func (s *ERPPlatformService) RegisterWorkspaceKPIProvider(moduleKey string, provider ERPWorkspaceKPIProvider) {
	if provider == nil {
		return
	}
	s.providersMu.Lock()
	s.kpiProviders = append(s.kpiProviders, erpKPIRegistration{
		moduleKey: strings.TrimSpace(moduleKey),
		provider:  provider,
	})
	s.providersMu.Unlock()
}

func (s *ERPPlatformService) RegisterWorkflowCallback(doctype string, cb ERPWorkflowCallback) {
	if cb == nil || strings.TrimSpace(doctype) == "" {
		return
	}
	s.providersMu.Lock()
	s.workflowCallbacks[strings.TrimSpace(doctype)] = cb
	s.providersMu.Unlock()
}

// ============================================================================
// Canonical Mode Presets & 19-Module Metadata
// ============================================================================

func DefaultERPModules() []model.ERPModuleConfig {
	return []model.ERPModuleConfig{
		{ModuleKey: model.ERPModuleWorkspace, Label: "企业工作台", ShortLabel: "工作台", Icon: "LayoutDashboard", GroupID: "workspace", Route: "/erp", Enabled: true, SortOrder: 10, ConfigJSON: map[string]any{}},
		{ModuleKey: model.ERPModuleWorkbench, Label: "文档与工作簿", ShortLabel: "工作簿", Icon: "FolderKanban", GroupID: "workspace", Route: "/", Enabled: true, SortOrder: 20, ConfigJSON: map[string]any{}},
		{ModuleKey: model.ERPModuleTasks, Label: "任务与审批", ShortLabel: "审批", Icon: "CheckSquare", GroupID: "workspace", Route: "/tasks", Enabled: true, SortOrder: 30, ConfigJSON: map[string]any{}},
		{ModuleKey: model.ERPModuleChannels, Label: "团队频道", ShortLabel: "频道", Icon: "MessageSquare", GroupID: "workspace", Route: "/channels", Enabled: true, SortOrder: 40, ConfigJSON: map[string]any{}},
		{ModuleKey: model.ERPModuleWhatsApp, Label: "WhatsApp", ShortLabel: "WA", Icon: "MessageCircle", GroupID: "workspace", Route: "/whatsapp", Enabled: true, SortOrder: 50, ConfigJSON: map[string]any{}},
		{ModuleKey: model.ERPModuleTrade, Label: "外贸供应链", ShortLabel: "外贸", Icon: "BriefcaseBusiness", GroupID: "sales_crm", Route: "/trade", Enabled: true, SortOrder: 60, ConfigJSON: map[string]any{}},
		{ModuleKey: model.ERPModuleCRM, Label: "客户关系 CRM", ShortLabel: "CRM", Icon: "Target", GroupID: "sales_crm", Route: "/erp/crm", Enabled: false, SortOrder: 70, ConfigJSON: map[string]any{"enable_lead_pool": true, "enable_blanket_orders": true}},
		{ModuleKey: model.ERPModuleWMS, Label: "物料与仓储 WMS", ShortLabel: "仓储", Icon: "Warehouse", GroupID: "supply_chain", Route: "/erp/stock", Enabled: false, SortOrder: 80, ConfigJSON: map[string]any{"allow_negative_stock": false, "enable_batch_serial": true, "enable_landed_cost": true}},
		{ModuleKey: model.ERPModuleProcurement, Label: "采购供应链", ShortLabel: "采购", Icon: "ShoppingCart", GroupID: "supply_chain", Route: "/erp/buying", Enabled: false, SortOrder: 90, ConfigJSON: map[string]any{"enable_rfq": true, "enable_scorecard": true}},
		{ModuleKey: model.ERPModuleFinance, Label: "财务与会计中心", ShortLabel: "财务", Icon: "Landmark", GroupID: "finance_ops", Route: "/erp/finance", Enabled: false, SortOrder: 100, ConfigJSON: map[string]any{"enable_gl_reports": true, "enable_budgets": true, "enable_bank_reconcile": true, "enable_dunning": true}},
		{ModuleKey: model.ERPModuleAssets, Label: "固定资产", ShortLabel: "资产", Icon: "HardDrive", GroupID: "finance_ops", Route: "/erp/assets", Enabled: false, SortOrder: 110, ConfigJSON: map[string]any{"auto_depreciation_schedule": true}},
		{ModuleKey: model.ERPModuleManufacturing, Label: "生产制造 MES", ShortLabel: "生产", Icon: "Factory", GroupID: "production", Route: "/erp/manufacturing", DependsOn: model.ERPModuleWMS, Enabled: false, SortOrder: 120, ConfigJSON: map[string]any{"enable_subcontracting": true, "enable_shopfloor_job_cards": true, "skip_wip_transfer": false}},
		{ModuleKey: model.ERPModuleQuality, Label: "质量管理 QMS", ShortLabel: "质检", Icon: "ShieldCheck", GroupID: "production", Route: "/erp/quality", Enabled: false, SortOrder: 130, ConfigJSON: map[string]any{"enable_ncr_capa": true}},
		{ModuleKey: model.ERPModuleProjects, Label: "项目管理", ShortLabel: "项目", Icon: "GanttChartSquare", GroupID: "service_hr", Route: "/erp/projects", Enabled: false, SortOrder: 140, ConfigJSON: map[string]any{"enable_timesheets": true}},
		{ModuleKey: model.ERPModuleSupport, Label: "售后工单与 RMA", ShortLabel: "售后", Icon: "Headphones", GroupID: "service_hr", Route: "/erp/support", Enabled: false, SortOrder: 150, ConfigJSON: map[string]any{"enable_sla": true, "enable_rma": true}},
		{ModuleKey: model.ERPModuleHR, Label: "人事与假勤", ShortLabel: "人事", Icon: "UsersRound", GroupID: "service_hr", Route: "/erp/hr", Enabled: false, SortOrder: 160, ConfigJSON: map[string]any{"enable_attendance": true, "enable_leave": true}},
		{ModuleKey: model.ERPModuleMail, Label: "企业邮箱", ShortLabel: "邮箱", Icon: "Mail", GroupID: "mail_assets", Route: "/mail", Enabled: true, SortOrder: 170, ConfigJSON: map[string]any{}},
		{ModuleKey: model.ERPModuleGallery, Label: "图库素材", ShortLabel: "图库", Icon: "Images", GroupID: "mail_assets", Route: "/gallery", Enabled: true, SortOrder: 180, ConfigJSON: map[string]any{}},
		{ModuleKey: model.ERPModuleAISummaries, Label: "AI 数据总结", ShortLabel: "AI总结", Icon: "Bot", GroupID: "mail_assets", Route: "/ai/summaries", Enabled: true, SortOrder: 190, ConfigJSON: map[string]any{}},
	}
}

func ERPModePresets() []model.ERPModePreset {
	allKeys := make([]string, 0, 19)
	for _, m := range DefaultERPModules() {
		allKeys = append(allKeys, m.ModuleKey)
	}
	return []model.ERPModePreset{
		{
			Mode:        model.ERPModeForeignTrade,
			Name:        "外贸一件代发",
			Description: "跨境代发、Ordoro/独立站履约、询报价+代采+质检+货代，零多余菜单干扰",
			Badge:       "默认推荐",
			Modules: []string{
				model.ERPModuleWorkspace, model.ERPModuleWorkbench, model.ERPModuleTasks,
				model.ERPModuleChannels, model.ERPModuleWhatsApp, model.ERPModuleTrade,
				model.ERPModuleMail, model.ERPModuleGallery, model.ERPModuleAISummaries,
			},
		},
		{
			Mode:        model.ERPModeTrading,
			Name:        "标准贸易 / 批发分销",
			Description: "现货仓进销存、B2B 批发、客户授信、规范采销、应收应付对账与售后",
			Badge:       "商贸进阶",
			Modules: []string{
				model.ERPModuleWorkspace, model.ERPModuleWorkbench, model.ERPModuleTasks,
				model.ERPModuleChannels, model.ERPModuleWhatsApp, model.ERPModuleCRM,
				model.ERPModuleTrade, model.ERPModuleWMS, model.ERPModuleProcurement,
				model.ERPModuleFinance, model.ERPModuleSupport, model.ERPModuleMail,
				model.ERPModuleGallery, model.ERPModuleAISummaries,
			},
		},
		{
			Mode:        model.ERPModeManufacturing,
			Name:        "生产制造 / 工贸一体",
			Description: "自有工厂/委外组装、多级 BOM 核算、MRP/生产工单领料完工、质检与固定资产",
			Badge:       "制造专属",
			Modules: []string{
				model.ERPModuleWorkspace, model.ERPModuleWorkbench, model.ERPModuleTasks,
				model.ERPModuleChannels, model.ERPModuleCRM, model.ERPModuleTrade,
				model.ERPModuleWMS, model.ERPModuleProcurement, model.ERPModuleManufacturing,
				model.ERPModuleQuality, model.ERPModuleFinance, model.ERPModuleAssets,
				model.ERPModuleMail, model.ERPModuleGallery,
			},
		},
		{
			Mode:        model.ERPModeProjectService,
			Name:        "工程项目 / 技术服务",
			Description: "系统集成、工程实施、WBS 任务甘特/工时毛利核算、售后 SLA、人事与财务",
			Badge:       "项目服务",
			Modules: []string{
				model.ERPModuleWorkspace, model.ERPModuleWorkbench, model.ERPModuleTasks,
				model.ERPModuleChannels, model.ERPModuleCRM, model.ERPModuleProjects,
				model.ERPModuleSupport, model.ERPModuleFinance, model.ERPModuleHR,
				model.ERPModuleMail, model.ERPModuleGallery,
			},
		},
		{
			Mode:        model.ERPModeEnterpriseFull,
			Name:        "全功能企业集团",
			Description: "多业态综合集团，全链路人财物产供销一体化管理，全部 19 模块开启",
			Badge:       "全量启用",
			Modules:     allKeys,
		},
		{
			Mode:        model.ERPModeCustom,
			Name:        "自由组合（自定义）",
			Description: "按企业当前阶段逐项开关任意模块，随时按需无损扩展",
			Badge:       "灵活定制",
			Modules:     []string{},
		},
	}
}

func presetModuleSet(mode string) (map[string]bool, bool) {
	for _, preset := range ERPModePresets() {
		if preset.Mode == mode {
			if mode == model.ERPModeCustom {
				return nil, true
			}
			set := make(map[string]bool, len(preset.Modules))
			for _, key := range preset.Modules {
				set[key] = true
			}
			return set, true
		}
	}
	return nil, false
}

// ============================================================================
// 30s RWMutex Module Cache & ModuleStateChecker Implementation
// ============================================================================

func (s *ERPPlatformService) InvalidateModuleCache() {
	s.cache.mu.Lock()
	s.cache.loadedAt = time.Time{}
	s.cache.mu.Unlock()
	s.cache.version.Add(1)
}

func (s *ERPPlatformService) ModuleCacheVersion() uint64 {
	return s.cache.version.Load()
}

func (s *ERPPlatformService) cachedModulesSnapshot() ([]model.ERPModuleConfig, map[string]model.ERPModuleConfig) {
	c := &s.cache
	c.mu.RLock()
	if !c.loadedAt.IsZero() && time.Since(c.loadedAt) < erpModuleCacheTTL {
		mods := make([]model.ERPModuleConfig, len(c.modules))
		copy(mods, c.modules)
		byKey := c.byKey
		c.mu.RUnlock()
		return mods, byKey
	}
	c.mu.RUnlock()

	if s.repo == nil {
		defaults := DefaultERPModules()
		byKey := make(map[string]model.ERPModuleConfig, len(defaults))
		for _, m := range defaults {
			byKey[m.ModuleKey] = m
		}
		return defaults, byKey
	}

	c.refreshMu.Lock()
	defer c.refreshMu.Unlock()

	c.mu.RLock()
	if !c.loadedAt.IsZero() && time.Since(c.loadedAt) < erpModuleCacheTTL {
		mods := make([]model.ERPModuleConfig, len(c.modules))
		copy(mods, c.modules)
		byKey := c.byKey
		c.mu.RUnlock()
		return mods, byKey
	}
	c.mu.RUnlock()

	loaded, err := s.repo.ListModules()
	if err != nil || len(loaded) == 0 {
		c.mu.RLock()
		defer c.mu.RUnlock()
		if len(c.modules) > 0 {
			mods := make([]model.ERPModuleConfig, len(c.modules))
			copy(mods, c.modules)
			return mods, c.byKey
		}
		defaults := DefaultERPModules()
		byKey := make(map[string]model.ERPModuleConfig, len(defaults))
		for _, m := range defaults {
			byKey[m.ModuleKey] = m
		}
		return defaults, byKey
	}

	byKey := make(map[string]model.ERPModuleConfig, len(loaded))
	for _, m := range loaded {
		byKey[m.ModuleKey] = m
	}

	c.mu.Lock()
	c.modules = loaded
	c.byKey = byKey
	c.loadedAt = time.Now()
	c.mu.Unlock()

	mods := make([]model.ERPModuleConfig, len(loaded))
	copy(mods, loaded)
	return mods, byKey
}

func (s *ERPPlatformService) IsModuleEnabled(moduleKey string) bool {
	_, byKey := s.cachedModulesSnapshot()
	m, ok := byKey[strings.TrimSpace(moduleKey)]
	return ok && m.Enabled
}

func (s *ERPPlatformService) ModuleLabel(moduleKey string) string {
	_, byKey := s.cachedModulesSnapshot()
	if m, ok := byKey[strings.TrimSpace(moduleKey)]; ok && m.Label != "" {
		return m.Label
	}
	return moduleKey
}

func (s *ERPPlatformService) ModuleConfig(moduleKey string) map[string]any {
	_, byKey := s.cachedModulesSnapshot()
	out := map[string]any{}
	if m, ok := byKey[strings.TrimSpace(moduleKey)]; ok && m.ConfigJSON != nil {
		for k, v := range m.ConfigJSON {
			out[k] = v
		}
	}
	return out
}

func (s *ERPPlatformService) ListModules() ([]model.ERPModuleConfig, error) {
	mods, _ := s.cachedModulesSnapshot()
	return mods, nil
}

// ============================================================================
// Company Profile, Mode Switching & Individual Module Toggling
// ============================================================================

func (s *ERPPlatformService) GetCompanyProfile() (*model.ERPCompanyProfile, error) {
	if s.repo == nil {
		return &model.ERPCompanyProfile{ID: 1, CompanyName: "YaERP 2.0 企业工作台", Abbr: "YA", CompanyMode: model.ERPModeForeignTrade, DefaultCurrency: "CNY", DefaultTaxRate: 13, FiscalYearName: "2026", FiscalYearStartMD: "01-01", SettlementStartDay: 1, ValuationMethod: "moving_average", CreditLimitPolicy: "warn", DefaultIncoterm: "FOB", DefaultHomeRoute: "/"}, nil
	}
	return s.repo.GetCompanyProfile()
}

func (s *ERPPlatformService) UpdateCompanyProfile(actorID int64, req *model.UpdateERPCompanyProfileRequest) (*model.ERPCompanyProfile, error) {
	if req == nil || strings.TrimSpace(req.CompanyName) == "" {
		return nil, fmt.Errorf("%w: 公司名称不能为空", ErrERPInvalidInput)
	}
	current, err := s.GetCompanyProfile()
	if err != nil {
		return nil, err
	}

	abbr := strings.ToUpper(strings.TrimSpace(req.Abbr))
	if abbr == "" {
		abbr = current.Abbr
		if abbr == "" {
			abbr = "YA"
		}
	}
	if len([]rune(abbr)) > 16 {
		return nil, fmt.Errorf("%w: 公司简称不能超过 16 个字符", ErrERPInvalidInput)
	}

	currency := strings.ToUpper(strings.TrimSpace(req.DefaultCurrency))
	if currency == "" {
		currency = current.DefaultCurrency
		if currency == "" {
			currency = "CNY"
		}
	}
	taxRate := current.DefaultTaxRate
	if req.DefaultTaxRate != nil {
		if *req.DefaultTaxRate < 0 || *req.DefaultTaxRate > 100 {
			return nil, fmt.Errorf("%w: 默认税率必须在 0-100 之间", ErrERPInvalidInput)
		}
		taxRate = *req.DefaultTaxRate
	}
	fyName := strings.TrimSpace(req.FiscalYearName)
	if fyName == "" {
		fyName = current.FiscalYearName
		if fyName == "" {
			fyName = strconv.Itoa(time.Now().Year())
		}
	}
	fyStart := strings.TrimSpace(req.FiscalYearStartMD)
	if fyStart == "" {
		fyStart = current.FiscalYearStartMD
		if fyStart == "" {
			fyStart = "01-01"
		}
	}
	settlementDay := current.SettlementStartDay
	if req.SettlementStartDay != nil {
		if *req.SettlementStartDay < 1 || *req.SettlementStartDay > 28 {
			return nil, fmt.Errorf("%w: 月度结账日必须在 1-28 之间", ErrERPInvalidInput)
		}
		settlementDay = *req.SettlementStartDay
	}
	if settlementDay < 1 || settlementDay > 28 {
		settlementDay = 1
	}

	valuation := strings.TrimSpace(req.ValuationMethod)
	if valuation == "" {
		valuation = current.ValuationMethod
	}
	if valuation != "moving_average" && valuation != "fifo" {
		return nil, fmt.Errorf("%w: 存货计价方式仅支持 moving_average 或 fifo", ErrERPInvalidInput)
	}

	creditPolicy := strings.TrimSpace(req.CreditLimitPolicy)
	if creditPolicy == "" {
		creditPolicy = current.CreditLimitPolicy
	}
	if creditPolicy != "warn" && creditPolicy != "approval" && creditPolicy != "block" {
		return nil, fmt.Errorf("%w: 客户超授信策略仅支持 warn / approval / block", ErrERPInvalidInput)
	}

	homeRoute := strings.TrimSpace(req.DefaultHomeRoute)
	if homeRoute == "" {
		homeRoute = current.DefaultHomeRoute
	}
	if homeRoute != "/" && homeRoute != "/erp" {
		homeRoute = "/"
	}

	incoterm := strings.ToUpper(strings.TrimSpace(req.DefaultIncoterm))
	if incoterm == "" {
		incoterm = "FOB"
	}

	bankInfo := current.BankInfo
	if req.BankInfo != nil {
		bankInfo = *req.BankInfo
	}
	extra := current.ExtraSettings
	if req.ExtraSettings != nil {
		extra = req.ExtraSettings
	}

	next := &model.ERPCompanyProfile{
		ID:                  1,
		CompanyName:         strings.TrimSpace(req.CompanyName),
		CompanyNameEN:       strings.TrimSpace(req.CompanyNameEN),
		Abbr:                abbr,
		CompanyMode:         current.CompanyMode,
		TaxID:               strings.TrimSpace(req.TaxID),
		LegalRepresentative: strings.TrimSpace(req.LegalRepresentative),
		DefaultCurrency:     currency,
		DefaultTaxRate:      taxRate,
		FiscalYearName:      fyName,
		FiscalYearStartMD:   fyStart,
		SettlementStartDay:  settlementDay,
		ValuationMethod:     valuation,
		CreditLimitPolicy:   creditPolicy,
		DefaultWarehouseID:  req.DefaultWarehouseID,
		DefaultIncoterm:     incoterm,
		DefaultHomeRoute:    homeRoute,
		LogoAttachmentID:    req.LogoAttachmentID,
		Phone:               strings.TrimSpace(req.Phone),
		Email:               strings.TrimSpace(req.Email),
		Website:             strings.TrimSpace(req.Website),
		AddressCN:           strings.TrimSpace(req.AddressCN),
		AddressEN:           strings.TrimSpace(req.AddressEN),
		BankInfo:            bankInfo,
		LetterHeadHTML:      req.LetterHeadHTML,
		ExtraSettings:       extra,
	}

	updated, err := s.repo.UpdateCompanyProfile(next, actorID, true)
	if err != nil {
		return nil, err
	}
	if s.tradeService != nil {
		s.tradeService.invalidateSettingsCache()
	}
	return updated, nil
}

func (s *ERPPlatformService) UpdateOnboardingState(actorID int64, patch map[string]any) (*model.ERPOnboardingStatus, error) {
	profile, err := s.GetCompanyProfile()
	if err != nil {
		return nil, err
	}
	state := map[string]any{}
	for k, v := range profile.OnboardingState {
		state[k] = v
	}
	for k, v := range patch {
		state[k] = v
	}
	if err := s.repo.UpdateOnboardingState(state, actorID); err != nil {
		return nil, err
	}
	profile.OnboardingState = state
	status := s.buildOnboardingStatus(profile)
	return &status, nil
}

func (s *ERPPlatformService) SwitchMode(actorID int64, req *model.SwitchERPModeRequest) (*model.SwitchERPModeResult, error) {
	if req == nil {
		return nil, fmt.Errorf("%w: 请求参数不能为空", ErrERPInvalidInput)
	}
	mode := strings.TrimSpace(req.CompanyMode)
	presetSet, valid := presetModuleSet(mode)
	if !valid {
		return nil, fmt.Errorf("%w: 不支持的企业模式 %q", ErrERPInvalidInput, mode)
	}

	currentMods, currentByKey := s.cachedModulesSnapshot()
	nextStates := make(map[string]bool, len(currentMods))

	if mode == model.ERPModeCustom {
		for _, m := range currentMods {
			if req.Modules != nil {
				if val, provided := req.Modules[m.ModuleKey]; provided {
					nextStates[m.ModuleKey] = val
					continue
				}
			}
			nextStates[m.ModuleKey] = m.Enabled
		}
	} else {
		for _, m := range currentMods {
			nextStates[m.ModuleKey] = presetSet[m.ModuleKey]
		}
		// Allow optional per-module overrides on top of a preset if supplied.
		for key, val := range req.Modules {
			if _, exists := currentByKey[key]; exists {
				nextStates[key] = val
			}
		}
	}

	// Always keep core workspace & tasks accessible so admins never lock themselves out.
	nextStates[model.ERPModuleWorkspace] = true
	nextStates[model.ERPModuleTasks] = true

	// Auto-enable prerequisite dependencies (e.g. manufacturing -> wms).
	for _, m := range currentMods {
		if nextStates[m.ModuleKey] && m.DependsOn != "" {
			nextStates[m.DependsOn] = true
		}
	}

	added := make([]string, 0)
	removed := make([]string, 0)
	enabledList := make([]string, 0)
	previewMods := make([]model.ERPModuleConfig, len(currentMods))
	for i, m := range currentMods {
		nextEnabled := nextStates[m.ModuleKey]
		if nextEnabled && !m.Enabled {
			added = append(added, m.ModuleKey)
		}
		if !nextEnabled && m.Enabled {
			removed = append(removed, m.ModuleKey)
		}
		if nextEnabled {
			enabledList = append(enabledList, m.ModuleKey)
		}
		m.Enabled = nextEnabled
		previewMods[i] = m
	}

	if req.Preview {
		return &model.SwitchERPModeResult{
			CompanyMode:    mode,
			Preview:        true,
			EnabledAdded:   added,
			EnabledRemoved: removed,
			EnabledModules: enabledList,
			Modules:        previewMods,
		}, nil
	}

	updatedMods, err := s.repo.ApplyModeAndModules(mode, nextStates, actorID)
	if err != nil {
		return nil, err
	}
	s.InvalidateModuleCache()

	return &model.SwitchERPModeResult{
		CompanyMode:    mode,
		Preview:        false,
		EnabledAdded:   added,
		EnabledRemoved: removed,
		EnabledModules: enabledList,
		Modules:        updatedMods,
	}, nil
}

func (s *ERPPlatformService) UpdateModule(actorID int64, moduleKey string, req *model.UpdateERPModuleRequest) (*model.ERPModuleConfig, error) {
	moduleKey = strings.TrimSpace(moduleKey)
	if req == nil || moduleKey == "" {
		return nil, fmt.Errorf("%w: 模块参数无效", ErrERPInvalidInput)
	}
	mods, byKey := s.cachedModulesSnapshot()
	target, exists := byKey[moduleKey]
	if !exists {
		return nil, fmt.Errorf("%w: 模块 %q 不存在", ErrERPNotFound, moduleKey)
	}

	// If enabling a module with a prerequisite dependency (e.g. manufacturing -> wms),
	// ensure the prerequisite is enabled as well.
	if req.Enabled != nil && *req.Enabled && target.DependsOn != "" {
		if dep, ok := byKey[target.DependsOn]; ok && !dep.Enabled {
			t := true
			if _, err := s.repo.UpdateModule(target.DependsOn, &t, nil, actorID, nil); err != nil {
				return nil, err
			}
		}
	}

	// Determine whether toggling diverges from current preset -> switch mode to custom.
	var newMode *string
	if req.Enabled != nil && *req.Enabled != target.Enabled {
		profile, err := s.GetCompanyProfile()
		if err == nil && profile != nil && profile.CompanyMode != model.ERPModeCustom {
			// Check if resulting enabled set matches any known preset; if not, set custom.
			nextSet := make(map[string]bool, len(mods))
			for _, m := range mods {
				if m.ModuleKey == moduleKey {
					nextSet[m.ModuleKey] = *req.Enabled
				} else if *req.Enabled && target.DependsOn != "" && m.ModuleKey == target.DependsOn {
					nextSet[m.ModuleKey] = true
				} else {
					nextSet[m.ModuleKey] = m.Enabled
				}
			}
			matchedPreset := ""
			for _, p := range ERPModePresets() {
				if p.Mode == model.ERPModeCustom {
					continue
				}
				pset, _ := presetModuleSet(p.Mode)
				same := true
				for _, m := range mods {
					if nextSet[m.ModuleKey] != pset[m.ModuleKey] {
						same = false
						break
					}
				}
				if same {
					matchedPreset = p.Mode
					break
				}
			}
			if matchedPreset == "" {
				custom := model.ERPModeCustom
				newMode = &custom
			} else if matchedPreset != profile.CompanyMode {
				mCopy := matchedPreset
				newMode = &mCopy
			}
		}
	}

	updated, err := s.repo.UpdateModule(moduleKey, req.Enabled, req.ConfigJSON, actorID, newMode)
	if err != nil {
		return nil, err
	}
	s.InvalidateModuleCache()
	return updated, nil
}

// ============================================================================
// Effective Role Permissions & Authorization
// ============================================================================

func (s *ERPPlatformService) isAdmin(userID int64) (bool, error) {
	if userID <= 0 || s.userRepo == nil {
		return false, nil
	}
	roles, err := s.userRepo.GetUserRoles(userID)
	if err != nil {
		return false, err
	}
	for _, r := range roles {
		if r.Code == "admin" {
			return true, nil
		}
	}
	return false, nil
}

func fullERPPermission(moduleKey, doctype string) model.ERPEffectivePermission {
	return model.ERPEffectivePermission{
		ModuleKey:    moduleKey,
		Doctype:      doctype,
		CanRead:      true,
		CanCreate:    true,
		CanWrite:     true,
		CanDelete:    true,
		CanSubmit:    true,
		CanCancel:    true,
		CanExport:    true,
		CanPrint:     true,
		OnlyOwn:      false,
		CanViewPrice: true,
		CanViewCost:  true,
	}
}

func isLegacyCoreModule(moduleKey string) bool {
	switch moduleKey {
	case model.ERPModuleWorkspace, model.ERPModuleWorkbench, model.ERPModuleTasks,
		model.ERPModuleChannels, model.ERPModuleWhatsApp, model.ERPModuleTrade,
		model.ERPModuleMail, model.ERPModuleGallery, model.ERPModuleAISummaries:
		return true
	default:
		return false
	}
}

// ResolveEffectivePermissions merges all role permissions for userID using
// OR semantics for granted actions, least-restrictive semantics for only_own,
// and least-privilege default (false) for price/cost visibility.
func ResolveEffectivePermissions(isAdmin bool, modules []model.ERPModuleConfig, rows []model.ERPRolePermission) map[string]model.ERPEffectivePermission {
	result := make(map[string]model.ERPEffectivePermission, len(modules))
	for _, m := range modules {
		if isAdmin {
			result[m.ModuleKey] = fullERPPermission(m.ModuleKey, "*")
			continue
		}
		base := model.ERPEffectivePermission{
			ModuleKey: m.ModuleKey,
			Doctype:   "*",
			CanPrint:  true,
		}
		if isLegacyCoreModule(m.ModuleKey) {
			// Core collaboration / legacy modules perform their own dedicated ACL checks.
			base.CanRead = true
		}
		result[m.ModuleKey] = base
	}
	if isAdmin {
		return result
	}

	// Group rows by module_key for wildcard ("*") summary.
	grouped := make(map[string][]model.ERPRolePermission)
	for _, row := range rows {
		if row.Doctype == "*" || row.Doctype == "" {
			grouped[row.ModuleKey] = append(grouped[row.ModuleKey], row)
		}
	}
	for modKey, list := range grouped {
		merged := mergeRolePermissionRows(modKey, "*", list)
		if isLegacyCoreModule(modKey) {
			merged.CanRead = true
		}
		result[modKey] = merged
	}
	return result
}

func mergeRolePermissionRows(moduleKey, doctype string, rows []model.ERPRolePermission) model.ERPEffectivePermission {
	eff := model.ERPEffectivePermission{
		ModuleKey: moduleKey,
		Doctype:   doctype,
	}
	hasReadableRow := false
	hasGlobalRead := false

	for _, r := range rows {
		eff.CanRead = eff.CanRead || r.CanRead
		eff.CanCreate = eff.CanCreate || r.CanCreate
		eff.CanWrite = eff.CanWrite || r.CanWrite
		eff.CanDelete = eff.CanDelete || r.CanDelete
		eff.CanSubmit = eff.CanSubmit || r.CanSubmit
		eff.CanCancel = eff.CanCancel || r.CanCancel
		eff.CanExport = eff.CanExport || r.CanExport
		eff.CanPrint = eff.CanPrint || r.CanPrint
		eff.CanViewPrice = eff.CanViewPrice || r.CanViewPrice
		eff.CanViewCost = eff.CanViewCost || r.CanViewCost
		if r.CanRead {
			hasReadableRow = true
			if !r.OnlyOwn {
				hasGlobalRead = true
			}
		}
	}
	if hasReadableRow && !hasGlobalRead {
		eff.OnlyOwn = true
	}
	return eff
}

func (s *ERPPlatformService) GetEffectivePermissions(userID int64) (map[string]model.ERPEffectivePermission, bool, error) {
	isAdmin, err := s.isAdmin(userID)
	if err != nil {
		return nil, false, err
	}
	mods, _ := s.cachedModulesSnapshot()
	if isAdmin || s.repo == nil {
		return ResolveEffectivePermissions(isAdmin, mods, nil), isAdmin, nil
	}
	rows, err := s.repo.ListUserRolePermissions(userID)
	if err != nil {
		return nil, false, err
	}
	return ResolveEffectivePermissions(false, mods, rows), false, nil
}

func (s *ERPPlatformService) GetUserPermissionSummary(userID int64) (string, []string, map[string]model.ERPEffectivePermission, error) {
	profile, err := s.GetCompanyProfile()
	if err != nil {
		return "", nil, nil, err
	}
	mods, _ := s.cachedModulesSnapshot()
	enabled := make([]string, 0, len(mods))
	for _, m := range mods {
		if m.Enabled {
			enabled = append(enabled, m.ModuleKey)
		}
	}
	perms, _, err := s.GetEffectivePermissions(userID)
	if err != nil {
		return "", nil, nil, err
	}
	return profile.CompanyMode, enabled, perms, nil
}

func (s *ERPPlatformService) Authorize(userID int64, moduleKey, doctype, action string) (*model.ERPEffectivePermission, error) {
	moduleKey = strings.TrimSpace(moduleKey)
	doctype = strings.TrimSpace(doctype)
	if doctype == "" {
		doctype = "*"
	}
	if moduleKey != "" && !s.IsModuleEnabled(moduleKey) {
		return nil, fmt.Errorf("%w: 「%s」模块未启用", ErrERPModuleDisabled, s.ModuleLabel(moduleKey))
	}

	isAdmin, err := s.isAdmin(userID)
	if err != nil {
		return nil, err
	}
	if isAdmin {
		perm := fullERPPermission(moduleKey, doctype)
		return &perm, nil
	}

	var matched []model.ERPRolePermission
	if s.repo != nil {
		allRows, err := s.repo.ListUserRolePermissions(userID)
		if err != nil {
			return nil, err
		}
		for _, r := range allRows {
			if r.ModuleKey == moduleKey && (r.Doctype == "*" || r.Doctype == doctype) {
				matched = append(matched, r)
			}
		}
	}
	eff := mergeRolePermissionRows(moduleKey, doctype, matched)
	if isLegacyCoreModule(moduleKey) {
		eff.CanRead = true
	}

	allowed := false
	switch strings.ToLower(strings.TrimSpace(action)) {
	case "", "read", "view":
		allowed = eff.CanRead
	case "create":
		allowed = eff.CanCreate
	case "write", "edit", "update":
		allowed = eff.CanWrite
	case "delete":
		allowed = eff.CanDelete
	case "submit":
		allowed = eff.CanSubmit
	case "cancel":
		allowed = eff.CanCancel
	case "export":
		allowed = eff.CanExport
	case "print":
		allowed = eff.CanPrint && eff.CanRead
	default:
		allowed = false
	}
	if !allowed {
		return &eff, fmt.Errorf("%w: 当前角色没有「%s」模块的 %s 权限", ErrERPPermissionDenied, s.ModuleLabel(moduleKey), action)
	}
	return &eff, nil
}

func (s *ERPPlatformService) GetRolePermissionMatrix() (*model.ERPRolePermissionMatrixResponse, error) {
	roles, err := s.repo.ListAllRoles()
	if err != nil {
		return nil, err
	}
	mods, _ := s.cachedModulesSnapshot()
	perms, err := s.repo.ListAllRolePermissions()
	if err != nil {
		return nil, err
	}
	return &model.ERPRolePermissionMatrixResponse{
		Roles:       roles,
		Modules:     mods,
		Permissions: perms,
	}, nil
}

func (s *ERPPlatformService) SaveRolePermissions(req *model.UpdateERPRolePermissionsRequest) (*model.ERPRolePermissionMatrixResponse, error) {
	if req == nil || len(req.Permissions) == 0 {
		return nil, fmt.Errorf("%w: 权限列表不能为空", ErrERPInvalidInput)
	}
	_, byKey := s.cachedModulesSnapshot()
	for _, p := range req.Permissions {
		if p.RoleID <= 0 {
			return nil, fmt.Errorf("%w: 无效的角色编号", ErrERPInvalidInput)
		}
		if _, ok := byKey[strings.TrimSpace(p.ModuleKey)]; !ok {
			return nil, fmt.Errorf("%w: 未知模块 %q", ErrERPInvalidInput, p.ModuleKey)
		}
	}
	if err := s.repo.UpsertRolePermissions(req.Permissions); err != nil {
		return nil, err
	}
	return s.GetRolePermissionMatrix()
}

// ============================================================================
// Bootstrap & Enterprise Workspace Summary
// ============================================================================

func (s *ERPPlatformService) buildOnboardingStatus(profile *model.ERPCompanyProfile) model.ERPOnboardingStatus {
	dismissed := false
	if profile != nil && profile.OnboardingState != nil {
		if v, ok := profile.OnboardingState["dismissed"].(bool); ok {
			dismissed = v
		}
	}
	companyDone := profile != nil && strings.TrimSpace(profile.CompanyName) != "" &&
		profile.CompanyName != "YaERP 2.0 企业工作台" &&
		(strings.TrimSpace(profile.AddressCN) != "" || strings.TrimSpace(profile.AddressEN) != "" || strings.TrimSpace(profile.Phone) != "")

	modeDone := profile != nil && (profile.CompanyMode != model.ERPModeForeignTrade || onboardingStepMarked(profile, "mode_reviewed"))

	wfCount := int64(0)
	if s.repo != nil {
		wfCount, _ = s.repo.CountWorkflowDefinitions()
	}
	workflowDone := wfCount > 0 || onboardingStepMarked(profile, "workflow_reviewed")
	permsDone := onboardingStepMarked(profile, "permissions_reviewed")

	steps := []model.ERPOnboardingStep{
		{Key: "company_profile", Label: "完善企业主体与抬头信息", Completed: companyDone, Href: "/admin/company?tab=profile"},
		{Key: "company_mode", Label: "确认企业模式与启用模块", Completed: modeDone, Href: "/admin/company?tab=modes"},
		{Key: "workflows", Label: "配置企业审批流规则", Completed: workflowDone, Href: "/admin/workflows"},
		{Key: "permissions", Label: "核对角色与模块权限矩阵", Completed: permsDone, Href: "/admin/permissions?tab=erp"},
	}
	doneCount := 0
	for _, st := range steps {
		if st.Completed {
			doneCount++
		}
	}
	return model.ERPOnboardingStatus{
		Dismissed:  dismissed,
		DoneCount:  doneCount,
		TotalCount: len(steps),
		Steps:      steps,
	}
}

func onboardingStepMarked(profile *model.ERPCompanyProfile, key string) bool {
	if profile == nil || profile.OnboardingState == nil {
		return false
	}
	if raw, ok := profile.OnboardingState[key].(bool); ok && raw {
		return true
	}
	if steps, ok := profile.OnboardingState["steps"].(map[string]any); ok {
		if raw, ok := steps[key].(bool); ok && raw {
			return true
		}
	}
	return false
}

func (s *ERPPlatformService) GetBootstrap(userID, realUserID int64, impersonating, canEdit bool) (*model.ERPBootstrapResponse, error) {
	profile, err := s.GetCompanyProfile()
	if err != nil {
		return nil, err
	}
	mods, _ := s.cachedModulesSnapshot()
	enabled := make([]string, 0, len(mods))
	for _, m := range mods {
		if m.Enabled {
			enabled = append(enabled, m.ModuleKey)
		}
	}
	perms, isAdmin, err := s.GetEffectivePermissions(userID)
	if err != nil {
		return nil, err
	}
	isRealAdmin := isAdmin
	if realUserID > 0 && realUserID != userID {
		isRealAdmin, _ = s.isAdmin(realUserID)
	}
	return &model.ERPBootstrapResponse{
		Company:              *profile,
		CompanyMode:          profile.CompanyMode,
		ModePresets:          ERPModePresets(),
		Modules:              mods,
		EnabledModules:       enabled,
		Permissions:          perms,
		IsAdmin:              isAdmin,
		IsRealAdmin:          isRealAdmin,
		Impersonating:        impersonating,
		ImpersonationCanEdit: canEdit,
		DefaultHomeRoute:     profile.DefaultHomeRoute,
		Onboarding:           s.buildOnboardingStatus(profile),
	}, nil
}

func (s *ERPPlatformService) GetWorkspaceSummary(ctx context.Context, userID int64) (*model.ERPWorkspaceSummaryResponse, error) {
	profile, err := s.GetCompanyProfile()
	if err != nil {
		return nil, err
	}
	mods, byKey := s.cachedModulesSnapshot()
	perms, isAdmin, err := s.GetEffectivePermissions(userID)
	if err != nil {
		return nil, err
	}

	canRead := func(moduleKey string) bool {
		m, ok := byKey[moduleKey]
		if !ok || !m.Enabled {
			return false
		}
		if isAdmin {
			return true
		}
		return perms[moduleKey].CanRead
	}
	canCreate := func(moduleKey string) bool {
		m, ok := byKey[moduleKey]
		if !ok || !m.Enabled {
			return false
		}
		if isAdmin {
			return true
		}
		return perms[moduleKey].CanCreate
	}

	// 1. Dynamic Shortcuts
	shortcuts := make([]model.ERPWorkspaceShortcut, 0, 8)
	if canRead(model.ERPModuleTrade) {
		shortcuts = append(shortcuts, model.ERPWorkspaceShortcut{
			ID: "new-trade-order", Label: "外贸订单工作台", Description: "查看或新建外贸订单",
			ModuleKey: model.ERPModuleTrade, Icon: "BriefcaseBusiness", Href: "/trade?view=orders", ActionType: "list",
		})
	}
	if canCreate(model.ERPModuleCRM) {
		shortcuts = append(shortcuts, model.ERPWorkspaceShortcut{
			ID: "new-crm-opp", Label: "新建销售商机", Description: "跟进商机管道与报价转化",
			ModuleKey: model.ERPModuleCRM, Icon: "Target", Href: "/erp/crm?action=new", ActionType: "new",
		})
	}
	if canCreate(model.ERPModuleProcurement) {
		shortcuts = append(shortcuts, model.ERPWorkspaceShortcut{
			ID: "new-po", Label: "新建采购订单", Description: "请购、询比价与采购下单",
			ModuleKey: model.ERPModuleProcurement, Icon: "ShoppingCart", Href: "/erp/buying?action=new", ActionType: "new",
		})
	}
	if canCreate(model.ERPModuleWMS) {
		shortcuts = append(shortcuts, model.ERPWorkspaceShortcut{
			ID: "new-stock-entry", Label: "新建出入库单", Description: "入库、出库与仓间调拨",
			ModuleKey: model.ERPModuleWMS, Icon: "Warehouse", Href: "/erp/stock?action=new", ActionType: "new",
		})
	}
	if canCreate(model.ERPModuleFinance) {
		shortcuts = append(shortcuts, model.ERPWorkspaceShortcut{
			ID: "new-ar-invoice", Label: "新建应收/收付款", Description: "开票核销与财务对账",
			ModuleKey: model.ERPModuleFinance, Icon: "Landmark", Href: "/erp/finance?action=new", ActionType: "new",
		})
	}
	if canCreate(model.ERPModuleManufacturing) {
		shortcuts = append(shortcuts, model.ERPWorkspaceShortcut{
			ID: "new-work-order", Label: "下达生产工单", Description: "BOM 展开、领料与完工",
			ModuleKey: model.ERPModuleManufacturing, Icon: "Factory", Href: "/erp/manufacturing?action=new", ActionType: "new",
		})
	}
	if canCreate(model.ERPModuleProjects) {
		shortcuts = append(shortcuts, model.ERPWorkspaceShortcut{
			ID: "new-project", Label: "新建项目/工时", Description: "WBS 任务分解与毛利核算",
			ModuleKey: model.ERPModuleProjects, Icon: "GanttChartSquare", Href: "/erp/projects?action=new", ActionType: "new",
		})
	}
	if canCreate(model.ERPModuleSupport) {
		shortcuts = append(shortcuts, model.ERPWorkspaceShortcut{
			ID: "new-ticket", Label: "新建售后工单", Description: "SLA 跟踪与保修 RMA",
			ModuleKey: model.ERPModuleSupport, Icon: "Headphones", Href: "/erp/support?action=new", ActionType: "new",
		})
	}
	if len(shortcuts) < 6 && canRead(model.ERPModuleWorkbench) {
		shortcuts = append(shortcuts, model.ERPWorkspaceShortcut{
			ID: "open-workbench", Label: "文档与工作簿", Description: "协同表格与在线文档",
			ModuleKey: model.ERPModuleWorkbench, Icon: "FolderKanban", Href: "/", ActionType: "list",
		})
	}
	if len(shortcuts) < 6 && canRead(model.ERPModuleTasks) {
		shortcuts = append(shortcuts, model.ERPWorkspaceShortcut{
			ID: "open-tasks", Label: "任务与审批中心", Description: "处理待审批业务单据",
			ModuleKey: model.ERPModuleTasks, Icon: "CheckSquare", Href: "/tasks", ActionType: "list",
		})
	}

	// 2. Number Cards & Quick Lists
	numberCards := make([]model.ERPWorkspaceNumberCard, 0, 8)
	pendingApprovalsList := make([]model.ERPWorkspaceQuickItem, 0, 5)
	alertsList := make([]model.ERPWorkspaceQuickItem, 0, 5)

	var totalPendingApprovals int64
	var unreadNotifications int64
	if s.automationRepo != nil {
		if taskSummary, tErr := s.automationRepo.TaskCenterSummary(userID); tErr == nil && taskSummary != nil {
			totalPendingApprovals += taskSummary.PendingApprovals
			unreadNotifications = taskSummary.UnreadNotifications
		}
	}
	if s.repo != nil {
		if erpPending, cErr := s.repo.CountPendingWorkflowTasks(userID); cErr == nil {
			totalPendingApprovals += erpPending
		}
		if tasks, _, tErr := s.repo.ListWorkflowTasks(userID, "pending", 1, 5); tErr == nil {
			for _, t := range tasks {
				amountText := ""
				if t.DocAmount != nil {
					amountText = fmt.Sprintf("%s %.2f", t.DocCurrency, *t.DocAmount)
				}
				createdAt := t.CreatedAt
				pendingApprovalsList = append(pendingApprovalsList, model.ERPWorkspaceQuickItem{
					ID:         fmt.Sprintf("wf-task-%d", t.ID),
					ListKey:    "approvals",
					Title:      fmt.Sprintf("%s · %s", nonEmptyStr(t.DocNo, fmt.Sprintf("#%d", t.DocID)), nonEmptyStr(t.DocTitle, t.DefinitionName)),
					Subtitle:   fmt.Sprintf("%s · 提交人：%s", t.StepName, nonEmptyStr(t.SubmittedByName, "系统")),
					Badge:      "待审批",
					BadgeTone:  "warning",
					AmountText: amountText,
					ModuleKey:  model.ERPModuleTasks,
					Href:       "/tasks?tab=approvals",
					CreatedAt:  &createdAt,
				})
			}
		}
	}

	approvalTone := "default"
	if totalPendingApprovals > 0 {
		approvalTone = "warning"
	}
	numberCards = append(numberCards, model.ERPWorkspaceNumberCard{
		ID:             "pending-approvals",
		Label:          "待我审批",
		ModuleKey:      model.ERPModuleTasks,
		Value:          float64(totalPendingApprovals),
		FormattedValue: strconv.FormatInt(totalPendingApprovals, 10),
		Unit:           "项",
		Tone:           approvalTone,
		Href:           "/tasks?tab=approvals",
		Icon:           "CheckSquare",
	})

	if unreadNotifications > 0 || !canRead(model.ERPModuleTrade) {
		tone := "info"
		if unreadNotifications == 0 {
			tone = "default"
		}
		numberCards = append(numberCards, model.ERPWorkspaceNumberCard{
			ID:             "unread-notifications",
			Label:          "未读提醒",
			ModuleKey:      model.ERPModuleTasks,
			Value:          float64(unreadNotifications),
			FormattedValue: strconv.FormatInt(unreadNotifications, 10),
			Unit:           "条",
			Tone:           tone,
			Href:           "/tasks?tab=notifications",
			Icon:           "Bell",
		})
	}

	// Core trade dashboard metrics (strictly scoped by trade_access.go)
	if canRead(model.ERPModuleTrade) && s.tradeService != nil {
		if dash, dErr := s.tradeService.Dashboard(userID); dErr == nil && dash != nil {
			numberCards = append(numberCards,
				model.ERPWorkspaceNumberCard{
					ID:             "trade-active-orders",
					Label:          "进行中外贸单",
					ModuleKey:      model.ERPModuleTrade,
					Value:          float64(dash.ActiveOrderCount),
					FormattedValue: strconv.FormatInt(dash.ActiveOrderCount, 10),
					Unit:           "单",
					Tone:           "info",
					Href:           "/trade?view=orders",
					Icon:           "BriefcaseBusiness",
				},
				model.ERPWorkspaceNumberCard{
					ID:             "trade-pending-quotes",
					Label:          "待跟进报价",
					ModuleKey:      model.ERPModuleTrade,
					Value:          float64(dash.PendingQuoteCount),
					FormattedValue: strconv.FormatInt(dash.PendingQuoteCount, 10),
					Unit:           "单",
					Tone:           "default",
					Href:           "/trade?view=quotes",
					Icon:           "FileText",
				},
				model.ERPWorkspaceNumberCard{
					ID:             "trade-completed-month",
					Label:          "本月完成外贸单",
					ModuleKey:      model.ERPModuleTrade,
					Value:          float64(dash.CompletedThisMonth),
					FormattedValue: strconv.FormatInt(dash.CompletedThisMonth, 10),
					Unit:           "单",
					Tone:           "success",
					Href:           "/trade?view=orders",
					Icon:           "CheckCircle2",
				},
			)
			if dash.OverdueQuoteCount > 0 {
				alertsList = append(alertsList, model.ERPWorkspaceQuickItem{
					ID:        "trade-overdue-quotes",
					ListKey:   "alerts",
					Title:     fmt.Sprintf("有 %d 笔外贸报价已逾期未反馈", dash.OverdueQuoteCount),
					Subtitle:  "请及时跟进客户报价进度，避免商机流失",
					Badge:     "报价预警",
					BadgeTone: "danger",
					ModuleKey: model.ERPModuleTrade,
					Href:      "/trade?view=quotes",
				})
			}
		}
	}

	// Wave 2 registered KPI providers (only enabled & authorized modules)
	s.providersMu.RLock()
	kpiRegs := append([]erpKPIRegistration(nil), s.kpiProviders...)
	s.providersMu.RUnlock()

	for _, reg := range kpiRegs {
		if reg.moduleKey != "" && !canRead(reg.moduleKey) {
			continue
		}
		cards, quickItems, pErr := reg.provider(ctx, userID)
		if pErr != nil {
			continue
		}
		numberCards = append(numberCards, cards...)
		for _, item := range quickItems {
			if item.ListKey == "approvals" {
				pendingApprovalsList = append(pendingApprovalsList, item)
			} else {
				alertsList = append(alertsList, item)
			}
		}
	}

	// 3. Enabled Module Cards
	moduleCards := make([]model.ERPWorkspaceModuleCard, 0, len(mods))
	for _, m := range mods {
		if !m.Enabled || m.ModuleKey == model.ERPModuleWorkspace {
			continue
		}
		if !canRead(m.ModuleKey) {
			continue
		}
		desc, links := workspaceModuleCardMeta(m.ModuleKey)
		moduleCards = append(moduleCards, model.ERPWorkspaceModuleCard{
			ModuleKey:   m.ModuleKey,
			Label:       m.Label,
			ShortLabel:  m.ShortLabel,
			GroupID:     m.GroupID,
			Icon:        m.Icon,
			Href:        m.Route,
			Description: desc,
			Links:       links,
		})
	}

	quickAll := make([]model.ERPWorkspaceQuickItem, 0, len(pendingApprovalsList)+len(alertsList))
	quickAll = append(quickAll, pendingApprovalsList...)
	quickAll = append(quickAll, alertsList...)

	return &model.ERPWorkspaceSummaryResponse{
		CompanyMode:          profile.CompanyMode,
		CompanyName:          profile.CompanyName,
		Onboarding:           s.buildOnboardingStatus(profile),
		Shortcuts:            shortcuts,
		NumberCards:          numberCards,
		PendingApprovalsList: pendingApprovalsList,
		AlertsList:           alertsList,
		QuickItems:           quickAll,
		ModuleCards:          moduleCards,
	}, nil
}

func workspaceModuleCardMeta(moduleKey string) (string, []model.ERPWorkspaceModuleLink) {
	switch moduleKey {
	case model.ERPModuleTrade:
		return "外贸询报价、采购履约、装箱单证、物流跟踪与盈利分析", []model.ERPWorkspaceModuleLink{
			{Label: "订单工作台", Href: "/trade?view=orders"},
			{Label: "客户报价", Href: "/trade?view=quotes"},
			{Label: "采购工作台", Href: "/trade?view=procurement"},
		}
	case model.ERPModuleCRM:
		return "销售线索公海池、商机管道看板、授信额度与框架协议", []model.ERPWorkspaceModuleLink{
			{Label: "商机管道", Href: "/erp/crm?tab=opportunities"},
			{Label: "线索池", Href: "/erp/crm?tab=leads"},
			{Label: "框架协议", Href: "/erp/crm?tab=blanket"},
		}
	case model.ERPModuleWMS:
		return "物料 SKU 主档、多仓实时库存、出入库调拨与到岸成本", []model.ERPWorkspaceModuleLink{
			{Label: "物料主档", Href: "/erp/stock?tab=items"},
			{Label: "实时库存", Href: "/erp/stock?tab=balances"},
			{Label: "出入库单", Href: "/erp/stock?tab=entries"},
		}
	case model.ERPModuleProcurement:
		return "请购需求、多供应商 RFQ 询比价、标准 PO 与绩效评分卡", []model.ERPWorkspaceModuleLink{
			{Label: "采购订单", Href: "/erp/buying?tab=orders"},
			{Label: "询比价 RFQ", Href: "/erp/buying?tab=rfqs"},
			{Label: "供应商评分", Href: "/erp/buying?tab=scorecard"},
		}
	case model.ERPModuleFinance:
		return "中国准则科目表、应收应付、收付款汇兑损益、报销与财务报表", []model.ERPWorkspaceModuleLink{
			{Label: "应收发票", Href: "/erp/finance?tab=ar"},
			{Label: "应付账单", Href: "/erp/finance?tab=ap"},
			{Label: "财务报表", Href: "/erp/finance?tab=reports"},
		}
	case model.ERPModuleManufacturing:
		return "多级 BOM 核算、MRP 生产计划、生产工单、工序报工与委外加工", []model.ERPWorkspaceModuleLink{
			{Label: "生产工单", Href: "/erp/manufacturing?tab=work_orders"},
			{Label: "物料清单 BOM", Href: "/erp/manufacturing?tab=boms"},
			{Label: "委外加工", Href: "/erp/manufacturing?tab=subcontract"},
		}
	case model.ERPModuleQuality:
		return "IQC/IPQC/OQC 质检标准模板、检验单判定与 NCR/CAPA 整改", []model.ERPWorkspaceModuleLink{
			{Label: "质量检验单", Href: "/erp/quality?tab=inspections"},
			{Label: "检验模板", Href: "/erp/quality?tab=templates"},
			{Label: "不合格处置", Href: "/erp/quality?tab=ncr"},
		}
	case model.ERPModuleProjects:
		return "立项管理、树形 WBS 任务依赖、工时填报与项目毛利核算", []model.ERPWorkspaceModuleLink{
			{Label: "项目台账", Href: "/erp/projects?tab=projects"},
			{Label: "工时记录", Href: "/erp/projects?tab=timesheets"},
		}
	case model.ERPModuleSupport:
		return "客户售后工单、SLA 时效监控、保修 RMA 退换与定期维保", []model.ERPWorkspaceModuleLink{
			{Label: "售后工单", Href: "/erp/support?tab=tickets"},
			{Label: "保修与 RMA", Href: "/erp/support?tab=rma"},
		}
	case model.ERPModuleHR:
		return "员工档案、组织部门树、请假审批与日常考勤统计", []model.ERPWorkspaceModuleLink{
			{Label: "员工档案", Href: "/erp/hr?tab=employees"},
			{Label: "请假申请", Href: "/erp/hr?tab=leaves"},
			{Label: "考勤记录", Href: "/erp/hr?tab=attendance"},
		}
	case model.ERPModuleAssets:
		return "固定资产台账、自动折旧计划、月度计提总账与领用调拨", []model.ERPWorkspaceModuleLink{
			{Label: "资产台账", Href: "/erp/assets?tab=assets"},
			{Label: "月度折旧", Href: "/erp/assets?tab=depreciation"},
		}
	case model.ERPModuleWorkbench:
		return "在线协同表格、工作簿权限管理与版本历史", []model.ERPWorkspaceModuleLink{
			{Label: "进入工作簿", Href: "/"},
		}
	case model.ERPModuleTasks:
		return "统一审批待办中心与系统业务通知", []model.ERPWorkspaceModuleLink{
			{Label: "待我审批", Href: "/tasks?tab=approvals"},
			{Label: "消息提醒", Href: "/tasks?tab=notifications"},
		}
	default:
		return "企业协同与业务工具模块", nil
	}
}

// ============================================================================
// Awesomebar Global Server Search (Strict Trade Access & Module Isolation)
// ============================================================================

func (s *ERPPlatformService) Search(ctx context.Context, userID int64, query string, limit int) (*model.ERPSearchResponse, error) {
	q := strings.TrimSpace(query)
	if limit <= 0 || limit > 50 {
		limit = 20
	}
	resp := &model.ERPSearchResponse{
		Query:  q,
		Groups: []model.ERPSearchGroup{},
	}
	if q == "" {
		return resp, nil
	}
	perGroupLimit := limit / 2
	if perGroupLimit < 5 {
		perGroupLimit = 5
	}
	if perGroupLimit > 10 {
		perGroupLimit = 10
	}

	perms, isAdmin, _ := s.GetEffectivePermissions(userID)
	canRead := func(moduleKey string) bool {
		if !s.IsModuleEnabled(moduleKey) {
			return false
		}
		if isAdmin {
			return true
		}
		return perms[moduleKey].CanRead
	}

	// 1. Core Trade search (strictly delegated to TradeService for trade_access.go isolation!)
	if s.IsModuleEnabled(model.ERPModuleTrade) && s.tradeService != nil {
		if orders, err := s.tradeService.ListOrders(userID, model.TradeOrderFilter{Search: q}); err == nil && len(orders) > 0 {
			items := make([]model.ERPSearchItem, 0, erpMinInt(len(orders), perGroupLimit))
			for i := 0; i < len(orders) && len(items) < perGroupLimit; i++ {
				ord := orders[i]
				title := ord.OrderNo
				if ord.Title != "" && ord.Title != ord.OrderNo {
					title = fmt.Sprintf("%s · %s", ord.OrderNo, ord.Title)
				}
				subParts := make([]string, 0, 3)
				if ord.Access != nil && ord.Access.CanViewCustomer && ord.CustomerName != "" && ord.CustomerName != "受限客户" {
					subParts = append(subParts, "客户："+ord.CustomerName)
				}
				stageLabel := tradeStageChineseLabel(ord.Stage)
				if stageLabel != "" {
					subParts = append(subParts, stageLabel)
				}
				if ord.Access != nil && ord.Access.CanViewCustomerPricing && ord.TotalAmount > 0 {
					subParts = append(subParts, fmt.Sprintf("%s %.2f", nonEmptyStr(ord.Currency, "USD"), ord.TotalAmount))
				}
				items = append(items, model.ERPSearchItem{
					ID:        strconv.FormatInt(ord.ID, 10),
					Doctype:   "trade_order",
					Title:     title,
					Subtitle:  strings.Join(subParts, " · "),
					Badge:     stageLabel,
					BadgeTone: tradeStageBadgeTone(ord.Stage),
					ModuleKey: model.ERPModuleTrade,
					Href:      fmt.Sprintf("/trade?view=orders&orderId=%d", ord.ID),
				})
			}
			if len(items) > 0 {
				resp.Groups = append(resp.Groups, model.ERPSearchGroup{
					Category:  "trade_orders",
					Label:     "外贸订单",
					ModuleKey: model.ERPModuleTrade,
					Items:     items,
				})
			}
		}

		if customers, err := s.tradeService.ListCustomers(userID, q); err == nil && len(customers) > 0 {
			items := make([]model.ERPSearchItem, 0, erpMinInt(len(customers), perGroupLimit))
			for i := 0; i < len(customers) && len(items) < perGroupLimit; i++ {
				cust := customers[i]
				subParts := make([]string, 0, 3)
				if cust.CompanyName != "" && cust.CompanyName != cust.Name {
					subParts = append(subParts, cust.CompanyName)
				}
				if cust.Country != "" {
					subParts = append(subParts, cust.Country)
				}
				if cust.CustomerCode != "" {
					subParts = append(subParts, cust.CustomerCode)
				}
				items = append(items, model.ERPSearchItem{
					ID:        strconv.FormatInt(cust.ID, 10),
					Doctype:   "trade_customer",
					Title:     cust.Name,
					Subtitle:  strings.Join(subParts, " · "),
					Badge:     "客户",
					BadgeTone: "info",
					ModuleKey: model.ERPModuleTrade,
					Href:      fmt.Sprintf("/trade?view=customers&customerId=%d", cust.ID),
				})
			}
			if len(items) > 0 {
				resp.Groups = append(resp.Groups, model.ERPSearchGroup{
					Category:  "trade_customers",
					Label:     "客户档案",
					ModuleKey: model.ERPModuleTrade,
					Items:     items,
				})
			}
		}

		if suppliers, err := s.tradeService.ListSuppliers(userID, q); err == nil && len(suppliers) > 0 {
			items := make([]model.ERPSearchItem, 0, erpMinInt(len(suppliers), perGroupLimit))
			for i := 0; i < len(suppliers) && len(items) < perGroupLimit; i++ {
				sup := suppliers[i]
				subParts := make([]string, 0, 3)
				if sup.CompanyName != "" && sup.CompanyName != sup.Name {
					subParts = append(subParts, sup.CompanyName)
				}
				if sup.SupplierCode != "" {
					subParts = append(subParts, sup.SupplierCode)
				}
				if sup.DefaultCurrency != "" {
					subParts = append(subParts, sup.DefaultCurrency)
				}
				items = append(items, model.ERPSearchItem{
					ID:        strconv.FormatInt(sup.ID, 10),
					Doctype:   "trade_supplier",
					Title:     sup.Name,
					Subtitle:  strings.Join(subParts, " · "),
					Badge:     "供应商",
					BadgeTone: "default",
					ModuleKey: model.ERPModuleTrade,
					Href:      fmt.Sprintf("/trade?view=suppliers&supplierId=%d", sup.ID),
				})
			}
			if len(items) > 0 {
				resp.Groups = append(resp.Groups, model.ERPSearchGroup{
					Category:  "trade_suppliers",
					Label:     "供应商档案",
					ModuleKey: model.ERPModuleTrade,
					Items:     items,
				})
			}
		}
	}

	// 2. Workbooks search
	if s.IsModuleEnabled(model.ERPModuleWorkbench) && s.sheetService != nil {
		if workbooks, _, err := s.sheetService.ListWorkbooks(userID, 1, 100); err == nil {
			qLower := strings.ToLower(q)
			items := make([]model.ERPSearchItem, 0, perGroupLimit)
			for _, wb := range workbooks {
				wbDesc := ""
				if wb.Description != nil {
					wbDesc = *wb.Description
				}
				if !strings.Contains(strings.ToLower(wb.Name), qLower) && !strings.Contains(strings.ToLower(wbDesc), qLower) {
					continue
				}
				items = append(items, model.ERPSearchItem{
					ID:        strconv.FormatInt(wb.ID, 10),
					Doctype:   "workbook",
					Title:     wb.Name,
					Subtitle:  wbDesc,
					Badge:     "工作簿",
					BadgeTone: "default",
					ModuleKey: model.ERPModuleWorkbench,
					Href:      fmt.Sprintf("/workbooks/%d", wb.ID),
				})
				if len(items) >= perGroupLimit {
					break
				}
			}
			if len(items) > 0 {
				resp.Groups = append(resp.Groups, model.ERPSearchGroup{
					Category:  "workbooks",
					Label:     "文档与工作簿",
					ModuleKey: model.ERPModuleWorkbench,
					Items:     items,
				})
			}
		}
	}

	// 3. Registered Wave 2 domain providers
	s.providersMu.RLock()
	regs := append([]erpSearchRegistration(nil), s.searchProviders...)
	s.providersMu.RUnlock()

	for _, reg := range regs {
		if reg.moduleKey != "" && !canRead(reg.moduleKey) {
			continue
		}
		groups, err := reg.provider(ctx, userID, q, perGroupLimit)
		if err != nil {
			continue
		}
		for _, g := range groups {
			if len(g.Items) > 0 {
				resp.Groups = append(resp.Groups, g)
			}
		}
	}

	total := 0
	for _, g := range resp.Groups {
		total += len(g.Items)
	}
	resp.Total = total
	return resp, nil
}

// ============================================================================
// Setup Masters CRUD (UOM, Currency Rates, Territories, Branches, Terms, Departments)
// ============================================================================

func (s *ERPPlatformService) ListUOMs() (*model.ERPUOMListResponse, error) {
	uoms, convs, err := s.repo.ListUOMs()
	if err != nil {
		return nil, err
	}
	return &model.ERPUOMListResponse{UOMs: uoms, Conversions: convs}, nil
}

func (s *ERPPlatformService) CreateUOM(in *model.ERPUOMInput) (*model.ERPUOM, error) {
	code := strings.ToUpper(strings.TrimSpace(in.Code))
	name := strings.TrimSpace(in.Name)
	if code == "" || name == "" {
		return nil, fmt.Errorf("%w: 单位编码与名称不能为空", ErrERPInvalidInput)
	}
	cat := strings.TrimSpace(in.Category)
	if cat == "" {
		cat = "quantity"
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	return s.repo.CreateUOM(&model.ERPUOM{
		Code: code, Name: name, Category: cat, MustBeWholeNumber: in.MustBeWholeNumber, Enabled: enabled,
	})
}

func (s *ERPPlatformService) UpdateUOM(id int64, in *model.ERPUOMInput) (*model.ERPUOM, error) {
	code := strings.ToUpper(strings.TrimSpace(in.Code))
	name := strings.TrimSpace(in.Name)
	if id <= 0 || code == "" || name == "" {
		return nil, fmt.Errorf("%w: 单位参数无效", ErrERPInvalidInput)
	}
	cat := strings.TrimSpace(in.Category)
	if cat == "" {
		cat = "quantity"
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	return s.repo.UpdateUOM(id, &model.ERPUOM{
		Code: code, Name: name, Category: cat, MustBeWholeNumber: in.MustBeWholeNumber, Enabled: enabled,
	})
}

func (s *ERPPlatformService) DeleteUOM(id int64) error {
	return s.repo.DeleteUOM(id)
}

func (s *ERPPlatformService) CreateUOMConversion(in *model.ERPUOMConversionInput) (*model.ERPUOMConversion, error) {
	from := strings.ToUpper(strings.TrimSpace(in.FromUOM))
	to := strings.ToUpper(strings.TrimSpace(in.ToUOM))
	if from == "" || to == "" || from == to || in.Factor <= 0 {
		return nil, fmt.Errorf("%w: 单位换算参数无效", ErrERPInvalidInput)
	}
	return s.repo.CreateUOMConversion(&model.ERPUOMConversion{FromUOM: from, ToUOM: to, Factor: in.Factor})
}

func (s *ERPPlatformService) DeleteUOMConversion(id int64) error {
	return s.repo.DeleteUOMConversion(id)
}

func (s *ERPPlatformService) ListCurrencyRates() ([]model.ERPCurrencyRate, error) {
	return s.repo.ListCurrencyRates()
}

func (s *ERPPlatformService) CreateCurrencyRate(actorID int64, in *model.ERPCurrencyRateInput) (*model.ERPCurrencyRate, error) {
	from := strings.ToUpper(strings.TrimSpace(in.FromCurrency))
	to := strings.ToUpper(strings.TrimSpace(in.ToCurrency))
	if to == "" {
		to = "CNY"
	}
	if from == "" || in.Rate <= 0 {
		return nil, fmt.Errorf("%w: 币种与汇率必须大于 0", ErrERPInvalidInput)
	}
	effDate := strings.TrimSpace(in.EffectiveDate)
	if effDate == "" {
		effDate = time.Now().Format("2006-01-02")
	}
	forBuy, forSell := true, true
	if in.ForBuying != nil {
		forBuy = *in.ForBuying
	}
	if in.ForSelling != nil {
		forSell = *in.ForSelling
	}
	return s.repo.CreateCurrencyRate(&model.ERPCurrencyRate{
		FromCurrency: from, ToCurrency: to, Rate: in.Rate, EffectiveDate: effDate,
		ForBuying: forBuy, ForSelling: forSell, Notes: strings.TrimSpace(in.Notes), CreatedBy: &actorID,
	})
}

func (s *ERPPlatformService) UpdateCurrencyRate(id int64, in *model.ERPCurrencyRateInput) (*model.ERPCurrencyRate, error) {
	from := strings.ToUpper(strings.TrimSpace(in.FromCurrency))
	to := strings.ToUpper(strings.TrimSpace(in.ToCurrency))
	if to == "" {
		to = "CNY"
	}
	if id <= 0 || from == "" || in.Rate <= 0 {
		return nil, fmt.Errorf("%w: 汇率参数无效", ErrERPInvalidInput)
	}
	effDate := strings.TrimSpace(in.EffectiveDate)
	if effDate == "" {
		effDate = time.Now().Format("2006-01-02")
	}
	forBuy, forSell := true, true
	if in.ForBuying != nil {
		forBuy = *in.ForBuying
	}
	if in.ForSelling != nil {
		forSell = *in.ForSelling
	}
	return s.repo.UpdateCurrencyRate(id, &model.ERPCurrencyRate{
		FromCurrency: from, ToCurrency: to, Rate: in.Rate, EffectiveDate: effDate,
		ForBuying: forBuy, ForSelling: forSell, Notes: strings.TrimSpace(in.Notes),
	})
}

func (s *ERPPlatformService) DeleteCurrencyRate(id int64) error {
	return s.repo.DeleteCurrencyRate(id)
}

func (s *ERPPlatformService) ListTerritories() ([]model.ERPTerritory, error) {
	return s.repo.ListTerritories()
}

func (s *ERPPlatformService) CreateTerritory(in *model.ERPTerritoryInput) (*model.ERPTerritory, error) {
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return nil, fmt.Errorf("%w: 区域名称不能为空", ErrERPInvalidInput)
	}
	return s.repo.CreateTerritory(&model.ERPTerritory{
		Name: name, ParentID: in.ParentID, IsGroup: in.IsGroup, SortOrder: in.SortOrder,
	})
}

func (s *ERPPlatformService) UpdateTerritory(id int64, in *model.ERPTerritoryInput) (*model.ERPTerritory, error) {
	name := strings.TrimSpace(in.Name)
	if id <= 0 || name == "" {
		return nil, fmt.Errorf("%w: 区域参数无效", ErrERPInvalidInput)
	}
	if in.ParentID != nil && *in.ParentID == id {
		return nil, fmt.Errorf("%w: 上级区域不能为自身", ErrERPInvalidInput)
	}
	return s.repo.UpdateTerritory(id, &model.ERPTerritory{
		Name: name, ParentID: in.ParentID, IsGroup: in.IsGroup, SortOrder: in.SortOrder,
	})
}

func (s *ERPPlatformService) DeleteTerritory(id int64) error {
	return s.repo.DeleteTerritory(id)
}

func (s *ERPPlatformService) ListBranches() ([]model.ERPBranch, error) {
	return s.repo.ListBranches()
}

func (s *ERPPlatformService) CreateBranch(in *model.ERPBranchInput) (*model.ERPBranch, error) {
	code := strings.ToUpper(strings.TrimSpace(in.Code))
	name := strings.TrimSpace(in.Name)
	if code == "" || name == "" {
		return nil, fmt.Errorf("%w: 分支编码与名称不能为空", ErrERPInvalidInput)
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	return s.repo.CreateBranch(&model.ERPBranch{
		Code: code, Name: name, Address: strings.TrimSpace(in.Address),
		Phone: strings.TrimSpace(in.Phone), ManagerID: in.ManagerID, Enabled: enabled,
	})
}

func (s *ERPPlatformService) UpdateBranch(id int64, in *model.ERPBranchInput) (*model.ERPBranch, error) {
	code := strings.ToUpper(strings.TrimSpace(in.Code))
	name := strings.TrimSpace(in.Name)
	if id <= 0 || code == "" || name == "" {
		return nil, fmt.Errorf("%w: 分支参数无效", ErrERPInvalidInput)
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	return s.repo.UpdateBranch(id, &model.ERPBranch{
		Code: code, Name: name, Address: strings.TrimSpace(in.Address),
		Phone: strings.TrimSpace(in.Phone), ManagerID: in.ManagerID, Enabled: enabled,
	})
}

func (s *ERPPlatformService) DeleteBranch(id int64) error {
	return s.repo.DeleteBranch(id)
}

func (s *ERPPlatformService) ListTermsTemplates(scope string) ([]model.ERPTermsTemplate, error) {
	return s.repo.ListTermsTemplates(scope)
}

func (s *ERPPlatformService) CreateTermsTemplate(actorID int64, in *model.ERPTermsTemplateInput) (*model.ERPTermsTemplate, error) {
	title := strings.TrimSpace(in.Title)
	if title == "" {
		return nil, fmt.Errorf("%w: 条款标题不能为空", ErrERPInvalidInput)
	}
	scope := strings.TrimSpace(in.Scope)
	if scope == "" {
		scope = "selling"
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	return s.repo.CreateTermsTemplate(&model.ERPTermsTemplate{
		Title: title, Scope: scope, Content: in.Content, IsDefault: in.IsDefault, Enabled: enabled, CreatedBy: &actorID,
	})
}

func (s *ERPPlatformService) UpdateTermsTemplate(id int64, in *model.ERPTermsTemplateInput) (*model.ERPTermsTemplate, error) {
	title := strings.TrimSpace(in.Title)
	if id <= 0 || title == "" {
		return nil, fmt.Errorf("%w: 条款参数无效", ErrERPInvalidInput)
	}
	scope := strings.TrimSpace(in.Scope)
	if scope == "" {
		scope = "selling"
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	return s.repo.UpdateTermsTemplate(id, &model.ERPTermsTemplate{
		Title: title, Scope: scope, Content: in.Content, IsDefault: in.IsDefault, Enabled: enabled,
	})
}

func (s *ERPPlatformService) DeleteTermsTemplate(id int64) error {
	return s.repo.DeleteTermsTemplate(id)
}

func (s *ERPPlatformService) ListERPDepartments() ([]model.ERPDepartmentNode, []model.ERPDepartmentNode, error) {
	flat, err := s.repo.ListERPDepartments()
	if err != nil {
		return nil, nil, err
	}
	tree := BuildDepartmentTree(flat)
	return flat, tree, nil
}

func BuildDepartmentTree(flat []model.ERPDepartmentNode) []model.ERPDepartmentNode {
	byParent := make(map[int64][]model.ERPDepartmentNode)
	roots := make([]model.ERPDepartmentNode, 0)
	exists := make(map[int64]bool, len(flat))
	for _, n := range flat {
		exists[n.ID] = true
	}
	for _, n := range flat {
		if n.ParentID == nil || !exists[*n.ParentID] {
			roots = append(roots, n)
		} else {
			byParent[*n.ParentID] = append(byParent[*n.ParentID], n)
		}
	}
	var attach func(nodes []model.ERPDepartmentNode, visited map[int64]bool) []model.ERPDepartmentNode
	attach = func(nodes []model.ERPDepartmentNode, visited map[int64]bool) []model.ERPDepartmentNode {
		out := make([]model.ERPDepartmentNode, 0, len(nodes))
		for _, n := range nodes {
			if visited[n.ID] {
				continue
			}
			visited[n.ID] = true
			if children := byParent[n.ID]; len(children) > 0 {
				n.Children = attach(children, visited)
			}
			out = append(out, n)
		}
		return out
	}
	return attach(roots, map[int64]bool{})
}

func (s *ERPPlatformService) CreateERPDepartment(actorID int64, in *model.ERPDepartmentInput) (*model.ERPDepartmentNode, error) {
	if in == nil || strings.TrimSpace(in.Name) == "" {
		return nil, fmt.Errorf("%w: 部门名称不能为空", ErrERPInvalidInput)
	}
	in.Name = strings.TrimSpace(in.Name)
	in.Code = strings.ToUpper(strings.TrimSpace(in.Code))
	return s.repo.CreateERPDepartment(in, actorID)
}

func (s *ERPPlatformService) UpdateERPDepartment(id int64, in *model.ERPDepartmentInput) (*model.ERPDepartmentNode, error) {
	if id <= 0 || in == nil || strings.TrimSpace(in.Name) == "" {
		return nil, fmt.Errorf("%w: 部门参数无效", ErrERPInvalidInput)
	}
	if in.ParentID != nil {
		if *in.ParentID == id {
			return nil, fmt.Errorf("%w: 上级部门不能设置为自身", ErrERPInvalidInput)
		}
		flat, err := s.repo.ListERPDepartments()
		if err != nil {
			return nil, err
		}
		parentMap := make(map[int64]*int64, len(flat))
		for _, d := range flat {
			parentMap[d.ID] = d.ParentID
		}
		cur := in.ParentID
		for steps := 0; cur != nil && steps < len(flat)+2; steps++ {
			if *cur == id {
				return nil, fmt.Errorf("%w: 上级部门设置将造成循环层级", ErrERPInvalidInput)
			}
			cur = parentMap[*cur]
		}
	}
	in.Name = strings.TrimSpace(in.Name)
	in.Code = strings.ToUpper(strings.TrimSpace(in.Code))
	return s.repo.UpdateERPDepartment(id, in)
}

func (s *ERPPlatformService) DeleteERPDepartment(id int64) error {
	if id <= 0 {
		return fmt.Errorf("%w: 无效部门编号", ErrERPInvalidInput)
	}
	deptRepo := repo.NewDepartmentRepo(s.repo.DB())
	return deptRepo.Delete(id)
}

// ============================================================================
// Dynamic Naming Series Engine (Atomic Counter)
// ============================================================================

func NamingPeriodKey(resetPeriod string, now time.Time) string {
	switch strings.ToLower(strings.TrimSpace(resetPeriod)) {
	case "yearly":
		return now.Format("2006")
	case "monthly":
		return now.Format("200601")
	default:
		return "ALL"
	}
}

func FormatNamingPattern(pattern, abbr, fiscalYear string, now time.Time, seq int64, defaultPadding int) string {
	if defaultPadding < 3 || defaultPadding > 8 {
		defaultPadding = 4
	}
	if abbr == "" {
		abbr = "YA"
	}
	if fiscalYear == "" {
		fiscalYear = now.Format("2006")
	}
	out := pattern
	out = strings.ReplaceAll(out, "{ABBR}", strings.ToUpper(abbr))
	out = strings.ReplaceAll(out, "{YYYY}", now.Format("2006"))
	out = strings.ReplaceAll(out, "{YY}", now.Format("06"))
	out = strings.ReplaceAll(out, "{MM}", now.Format("01"))
	out = strings.ReplaceAll(out, "{DD}", now.Format("02"))
	out = strings.ReplaceAll(out, "{FY}", fiscalYear)

	if namingSeqTokenPattern.MatchString(out) {
		out = namingSeqTokenPattern.ReplaceAllStringFunc(out, func(token string) string {
			m := namingSeqTokenPattern.FindStringSubmatch(token)
			pad := defaultPadding
			if len(m) == 2 && m[1] != "" {
				if parsed, err := strconv.Atoi(m[1]); err == nil && parsed >= 1 && parsed <= 10 {
					pad = parsed
				}
			}
			return fmt.Sprintf("%0*d", pad, seq)
		})
	} else {
		out = fmt.Sprintf("%s%0*d", out, defaultPadding, seq)
	}
	return out
}

func (s *ERPPlatformService) ListNamingSeries() ([]model.ERPNamingSeries, error) {
	profile, _ := s.GetCompanyProfile()
	abbr, fy := "YA", time.Now().Format("2006")
	if profile != nil {
		abbr = nonEmptyStr(profile.Abbr, "YA")
		fy = nonEmptyStr(profile.FiscalYearName, fy)
	}
	items, err := s.repo.ListNamingSeries()
	if err != nil {
		return nil, err
	}
	now := time.Now()
	for i := range items {
		items[i].SampleNo = FormatNamingPattern(items[i].Pattern, abbr, fy, now, 1, items[i].Padding)
	}
	return items, nil
}

func (s *ERPPlatformService) UpdateNamingSeries(actorID int64, doctype string, req *model.UpdateERPNamingSeriesRequest) (*model.ERPNamingSeries, error) {
	dt := strings.TrimSpace(doctype)
	if dt == "" && req != nil {
		dt = strings.TrimSpace(req.Doctype)
	}
	if req == nil || dt == "" || strings.TrimSpace(req.Pattern) == "" {
		return nil, fmt.Errorf("%w: 单据类型与编号模板不能为空", ErrERPInvalidInput)
	}
	rp := strings.ToLower(strings.TrimSpace(req.ResetPeriod))
	if rp == "" {
		rp = "monthly"
	}
	if rp != "never" && rp != "yearly" && rp != "monthly" {
		return nil, fmt.Errorf("%w: 重置周期仅支持 never / yearly / monthly", ErrERPInvalidInput)
	}
	pad := req.Padding
	if pad == 0 {
		pad = 4
	}
	if pad < 3 || pad > 8 {
		return nil, fmt.Errorf("%w: 流水号位数必须在 3 到 8 位之间", ErrERPInvalidInput)
	}
	updated, err := s.repo.UpsertNamingSeries(&model.ERPNamingSeries{
		Doctype: dt, Label: strings.TrimSpace(req.Label), Pattern: strings.TrimSpace(req.Pattern),
		ResetPeriod: rp, Padding: pad,
	}, actorID)
	if err != nil {
		return nil, err
	}
	profile, _ := s.GetCompanyProfile()
	abbr, fy := "YA", time.Now().Format("2006")
	if profile != nil {
		abbr = nonEmptyStr(profile.Abbr, "YA")
		fy = nonEmptyStr(profile.FiscalYearName, fy)
	}
	updated.SampleNo = FormatNamingPattern(updated.Pattern, abbr, fy, time.Now(), 1, updated.Padding)
	return updated, nil
}

func (s *ERPPlatformService) PreviewNamingSeries(req *model.ERPNamingPreviewRequest) (*model.ERPNamingPreviewResponse, error) {
	if req == nil || strings.TrimSpace(req.Pattern) == "" {
		return nil, fmt.Errorf("%w: 编号模板不能为空", ErrERPInvalidInput)
	}
	seq := req.Seq
	if seq <= 0 {
		seq = 1
	}
	pad := req.Padding
	if pad < 3 || pad > 8 {
		pad = 4
	}
	profile, _ := s.GetCompanyProfile()
	abbr, fy := "YA", time.Now().Format("2006")
	if profile != nil {
		abbr = nonEmptyStr(profile.Abbr, "YA")
		fy = nonEmptyStr(profile.FiscalYearName, fy)
	}
	now := time.Now()
	return &model.ERPNamingPreviewResponse{
		SampleNo:  FormatNamingPattern(strings.TrimSpace(req.Pattern), abbr, fy, now, seq, pad),
		PeriodKey: NamingPeriodKey(req.ResetPeriod, now),
	}, nil
}

func (s *ERPPlatformService) NextDocNo(ctx context.Context, tx *sql.Tx, doctype string) (string, error) {
	dt := strings.TrimSpace(doctype)
	if dt == "" {
		return "", fmt.Errorf("%w: doctype 不能为空", ErrERPInvalidInput)
	}
	series, err := s.repo.GetNamingSeries(ctx, tx, dt)
	if err != nil {
		return "", err
	}
	if series == nil {
		prefix := strings.ToUpper(strings.ReplaceAll(dt, "_", ""))
		if len(prefix) > 4 {
			prefix = prefix[:4]
		}
		series = &model.ERPNamingSeries{
			Doctype:     dt,
			Label:       dt,
			Pattern:     prefix + "-{YYYY}{MM}-{SEQ:4}",
			ResetPeriod: "monthly",
			Padding:     4,
		}
		if _, upsertErr := s.repo.UpsertNamingSeries(series, 0); upsertErr != nil {
			// Fallback gracefully if FK/tx isolation prevents auto-seeding
			return FormatNamingPattern(series.Pattern, "YA", time.Now().Format("2006"), time.Now(), time.Now().Unix()%10000, 4), nil
		}
	}

	now := time.Now()
	periodKey := NamingPeriodKey(series.ResetPeriod, now)
	seq, err := s.repo.NextNamingSeqTx(ctx, tx, dt, periodKey)
	if err != nil {
		return "", err
	}

	abbr, fy := "YA", now.Format("2006")
	if profile, pErr := s.GetCompanyProfile(); pErr == nil && profile != nil {
		abbr = nonEmptyStr(profile.Abbr, "YA")
		fy = nonEmptyStr(profile.FiscalYearName, fy)
	}
	return FormatNamingPattern(series.Pattern, abbr, fy, now, seq, series.Padding), nil
}

// ============================================================================
// Custom Fields
// ============================================================================

func (s *ERPPlatformService) ListCustomFields(doctype string, enabledOnly bool) ([]model.ERPCustomField, error) {
	return s.repo.ListCustomFields(doctype, enabledOnly)
}

func (s *ERPPlatformService) CreateCustomField(actorID int64, in *model.ERPCustomFieldInput) (*model.ERPCustomField, error) {
	if err := validateCustomFieldInput(in); err != nil {
		return nil, err
	}
	showInPrint := true
	if in.ShowInPrint != nil {
		showInPrint = *in.ShowInPrint
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	return s.repo.CreateCustomField(&model.ERPCustomField{
		Doctype:      strings.TrimSpace(in.Doctype),
		FieldKey:     strings.TrimSpace(in.FieldKey),
		Label:        strings.TrimSpace(in.Label),
		FieldType:    strings.TrimSpace(in.FieldType),
		Options:      in.Options,
		DefaultValue: in.DefaultValue,
		Placeholder:  strings.TrimSpace(in.Placeholder),
		IsRequired:   in.IsRequired,
		ShowInList:   in.ShowInList,
		ShowInPrint:  showInPrint,
		SortOrder:    in.SortOrder,
		Enabled:      enabled,
		CreatedBy:    &actorID,
	})
}

func (s *ERPPlatformService) UpdateCustomField(id int64, in *model.ERPCustomFieldInput) (*model.ERPCustomField, error) {
	if id <= 0 {
		return nil, fmt.Errorf("%w: 字段编号无效", ErrERPInvalidInput)
	}
	if err := validateCustomFieldInput(in); err != nil {
		return nil, err
	}
	showInPrint := true
	if in.ShowInPrint != nil {
		showInPrint = *in.ShowInPrint
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	return s.repo.UpdateCustomField(id, &model.ERPCustomField{
		Doctype:      strings.TrimSpace(in.Doctype),
		FieldKey:     strings.TrimSpace(in.FieldKey),
		Label:        strings.TrimSpace(in.Label),
		FieldType:    strings.TrimSpace(in.FieldType),
		Options:      in.Options,
		DefaultValue: in.DefaultValue,
		Placeholder:  strings.TrimSpace(in.Placeholder),
		IsRequired:   in.IsRequired,
		ShowInList:   in.ShowInList,
		ShowInPrint:  showInPrint,
		SortOrder:    in.SortOrder,
		Enabled:      enabled,
	})
}

func (s *ERPPlatformService) DeleteCustomField(id int64) error {
	return s.repo.DeleteCustomField(id)
}

func validateCustomFieldInput(in *model.ERPCustomFieldInput) error {
	if in == nil || strings.TrimSpace(in.Doctype) == "" || strings.TrimSpace(in.Label) == "" {
		return fmt.Errorf("%w: 单据类型与字段显示名称不能为空", ErrERPInvalidInput)
	}
	key := strings.TrimSpace(in.FieldKey)
	if !customFieldKeyPattern.MatchString(key) {
		return fmt.Errorf("%w: 字段键名仅支持小写字母开头，可包含小写字母、数字和下划线（2-41位）", ErrERPInvalidInput)
	}
	switch strings.TrimSpace(in.FieldType) {
	case "text", "textarea", "number", "currency", "date", "select", "checkbox", "url":
	default:
		return fmt.Errorf("%w: 不支持的字段类型 %q", ErrERPInvalidInput, in.FieldType)
	}
	return nil
}

// ============================================================================
// Bidirectional Document Links (Connections Bar)
// ============================================================================

type erpDoctypeMeta struct {
	Label     string
	ModuleKey string
	DetailURL string
	CreateURL string
}

func resolveDoctypeMeta(doctype string) erpDoctypeMeta {
	switch strings.ToLower(strings.TrimSpace(doctype)) {
	case "trade_order", "trade_pi", "trade_packing":
		return erpDoctypeMeta{Label: "外贸订单", ModuleKey: model.ERPModuleTrade, DetailURL: "/trade?view=orders&orderId=%d", CreateURL: "/trade?view=orders"}
	case "trade_customer":
		return erpDoctypeMeta{Label: "外贸客户", ModuleKey: model.ERPModuleTrade, DetailURL: "/trade?view=customers&customerId=%d", CreateURL: "/trade?view=customers"}
	case "trade_supplier":
		return erpDoctypeMeta{Label: "外贸供应商", ModuleKey: model.ERPModuleTrade, DetailURL: "/trade?view=suppliers&supplierId=%d", CreateURL: "/trade?view=suppliers"}
	case "crm_lead":
		return erpDoctypeMeta{Label: "销售线索", ModuleKey: model.ERPModuleCRM, DetailURL: "/erp/crm?tab=leads&id=%d", CreateURL: "/erp/crm?tab=leads&action=new"}
	case "crm_opportunity":
		return erpDoctypeMeta{Label: "销售商机", ModuleKey: model.ERPModuleCRM, DetailURL: "/erp/crm?tab=opportunities&id=%d", CreateURL: "/erp/crm?tab=opportunities&action=new"}
	case "blanket_order":
		return erpDoctypeMeta{Label: "框架协议", ModuleKey: model.ERPModuleCRM, DetailURL: "/erp/crm?tab=blanket&id=%d", CreateURL: "/erp/crm?tab=blanket&action=new"}
	case "material_request":
		return erpDoctypeMeta{Label: "请购单", ModuleKey: model.ERPModuleProcurement, DetailURL: "/erp/buying?tab=requests&id=%d", CreateURL: "/erp/buying?tab=requests&action=new"}
	case "rfq":
		return erpDoctypeMeta{Label: "询比价单", ModuleKey: model.ERPModuleProcurement, DetailURL: "/erp/buying?tab=rfqs&id=%d", CreateURL: "/erp/buying?tab=rfqs&action=new"}
	case "purchase_order":
		return erpDoctypeMeta{Label: "采购订单", ModuleKey: model.ERPModuleProcurement, DetailURL: "/erp/buying?tab=orders&id=%d", CreateURL: "/erp/buying?tab=orders&action=new"}
	case "supplier_scorecard":
		return erpDoctypeMeta{Label: "供应商评分卡", ModuleKey: model.ERPModuleProcurement, DetailURL: "/erp/buying?tab=scorecard&id=%d", CreateURL: "/erp/buying?tab=scorecard"}
	case "item":
		return erpDoctypeMeta{Label: "物料主档", ModuleKey: model.ERPModuleWMS, DetailURL: "/erp/stock?tab=items&id=%d", CreateURL: "/erp/stock?tab=items&action=new"}
	case "purchase_receipt":
		return erpDoctypeMeta{Label: "采购入库单", ModuleKey: model.ERPModuleWMS, DetailURL: "/erp/stock?tab=receipts&id=%d", CreateURL: "/erp/stock?tab=receipts&action=new"}
	case "delivery_note":
		return erpDoctypeMeta{Label: "销售出库单", ModuleKey: model.ERPModuleWMS, DetailURL: "/erp/stock?tab=deliveries&id=%d", CreateURL: "/erp/stock?tab=deliveries&action=new"}
	case "stock_entry":
		return erpDoctypeMeta{Label: "出入库单", ModuleKey: model.ERPModuleWMS, DetailURL: "/erp/stock?tab=entries&id=%d", CreateURL: "/erp/stock?tab=entries&action=new"}
	case "stock_reconciliation":
		return erpDoctypeMeta{Label: "库存盘点单", ModuleKey: model.ERPModuleWMS, DetailURL: "/erp/stock?tab=reconciliations&id=%d", CreateURL: "/erp/stock?tab=reconciliations&action=new"}
	case "landed_cost":
		return erpDoctypeMeta{Label: "到岸成本单", ModuleKey: model.ERPModuleWMS, DetailURL: "/erp/stock?tab=landed_cost&id=%d", CreateURL: "/erp/stock?tab=landed_cost&action=new"}
	case "pick_list":
		return erpDoctypeMeta{Label: "拣货单", ModuleKey: model.ERPModuleWMS, DetailURL: "/erp/stock?tab=pick_lists&id=%d", CreateURL: "/erp/stock?tab=pick_lists&action=new"}
	case "ar_invoice", "sales_invoice":
		return erpDoctypeMeta{Label: "应收发票", ModuleKey: model.ERPModuleFinance, DetailURL: "/erp/finance?tab=ar&id=%d", CreateURL: "/erp/finance?tab=ar&action=new"}
	case "ap_bill":
		return erpDoctypeMeta{Label: "应付账单", ModuleKey: model.ERPModuleFinance, DetailURL: "/erp/finance?tab=ap&id=%d", CreateURL: "/erp/finance?tab=ap&action=new"}
	case "payment":
		return erpDoctypeMeta{Label: "收付款单", ModuleKey: model.ERPModuleFinance, DetailURL: "/erp/finance?tab=payments&id=%d", CreateURL: "/erp/finance?tab=payments&action=new"}
	case "journal_entry":
		return erpDoctypeMeta{Label: "记账凭证", ModuleKey: model.ERPModuleFinance, DetailURL: "/erp/finance?tab=journals&id=%d", CreateURL: "/erp/finance?tab=journals&action=new"}
	case "expense_claim":
		return erpDoctypeMeta{Label: "费用报销单", ModuleKey: model.ERPModuleFinance, DetailURL: "/erp/finance?tab=expenses&id=%d", CreateURL: "/erp/finance?tab=expenses&action=new"}
	case "budget":
		return erpDoctypeMeta{Label: "费用预算", ModuleKey: model.ERPModuleFinance, DetailURL: "/erp/finance?tab=budgets&id=%d", CreateURL: "/erp/finance?tab=budgets"}
	case "dunning_notice":
		return erpDoctypeMeta{Label: "逾期催款单", ModuleKey: model.ERPModuleFinance, DetailURL: "/erp/finance?tab=dunning&id=%d", CreateURL: "/erp/finance?tab=dunning"}
	case "fx_revaluation":
		return erpDoctypeMeta{Label: "期末调汇", ModuleKey: model.ERPModuleFinance, DetailURL: "/erp/finance?tab=fx&id=%d", CreateURL: "/erp/finance?tab=fx"}
	case "bom":
		return erpDoctypeMeta{Label: "物料清单", ModuleKey: model.ERPModuleManufacturing, DetailURL: "/erp/manufacturing?tab=boms&id=%d", CreateURL: "/erp/manufacturing?tab=boms&action=new"}
	case "production_plan":
		return erpDoctypeMeta{Label: "生产计划", ModuleKey: model.ERPModuleManufacturing, DetailURL: "/erp/manufacturing?tab=plans&id=%d", CreateURL: "/erp/manufacturing?tab=plans&action=new"}
	case "work_order":
		return erpDoctypeMeta{Label: "生产工单", ModuleKey: model.ERPModuleManufacturing, DetailURL: "/erp/manufacturing?tab=work_orders&id=%d", CreateURL: "/erp/manufacturing?tab=work_orders&action=new"}
	case "job_card":
		return erpDoctypeMeta{Label: "工序报工单", ModuleKey: model.ERPModuleManufacturing, DetailURL: "/erp/manufacturing?tab=job_cards&id=%d", CreateURL: "/erp/manufacturing?tab=job_cards"}
	case "subcontract_order", "subcontract_receipt":
		return erpDoctypeMeta{Label: "委外加工单", ModuleKey: model.ERPModuleManufacturing, DetailURL: "/erp/manufacturing?tab=subcontract&id=%d", CreateURL: "/erp/manufacturing?tab=subcontract&action=new"}
	case "qc_inspection", "qc_template":
		return erpDoctypeMeta{Label: "质量检验单", ModuleKey: model.ERPModuleQuality, DetailURL: "/erp/quality?tab=inspections&id=%d", CreateURL: "/erp/quality?tab=inspections&action=new"}
	case "qc_ncr":
		return erpDoctypeMeta{Label: "不合格品报告", ModuleKey: model.ERPModuleQuality, DetailURL: "/erp/quality?tab=ncr&id=%d", CreateURL: "/erp/quality?tab=ncr&action=new"}
	case "project", "project_task":
		return erpDoctypeMeta{Label: "项目管理", ModuleKey: model.ERPModuleProjects, DetailURL: "/erp/projects?tab=projects&id=%d", CreateURL: "/erp/projects?tab=projects&action=new"}
	case "timesheet":
		return erpDoctypeMeta{Label: "工时记录", ModuleKey: model.ERPModuleProjects, DetailURL: "/erp/projects?tab=timesheets&id=%d", CreateURL: "/erp/projects?tab=timesheets&action=new"}
	case "support_ticket", "maintenance_schedule":
		return erpDoctypeMeta{Label: "售后工单", ModuleKey: model.ERPModuleSupport, DetailURL: "/erp/support?tab=tickets&id=%d", CreateURL: "/erp/support?tab=tickets&action=new"}
	case "warranty_rma":
		return erpDoctypeMeta{Label: "保修与RMA", ModuleKey: model.ERPModuleSupport, DetailURL: "/erp/support?tab=rma&id=%d", CreateURL: "/erp/support?tab=rma&action=new"}
	case "employee", "hr_employee":
		return erpDoctypeMeta{Label: "员工档案", ModuleKey: model.ERPModuleHR, DetailURL: "/erp/hr?tab=employees&id=%d", CreateURL: "/erp/hr?tab=employees"}
	case "leave_application", "leave_request":
		return erpDoctypeMeta{Label: "请假申请", ModuleKey: model.ERPModuleHR, DetailURL: "/erp/hr?tab=leaves&id=%d", CreateURL: "/erp/hr?tab=leaves&action=new"}
	case "attendance":
		return erpDoctypeMeta{Label: "考勤记录", ModuleKey: model.ERPModuleHR, DetailURL: "/erp/hr?tab=attendance&id=%d", CreateURL: "/erp/hr?tab=attendance"}
	case "asset", "asset_depreciation", "asset_movement", "asset_maintenance":
		return erpDoctypeMeta{Label: "固定资产", ModuleKey: model.ERPModuleAssets, DetailURL: "/erp/assets?tab=assets&id=%d", CreateURL: "/erp/assets?tab=assets&action=new"}
	default:
		return erpDoctypeMeta{Label: doctype, ModuleKey: "", DetailURL: "/erp"}
	}
}

// authorizeDoctype centrally enforces module activation, role action permissions,
// trade_access.go boundaries, and strict sales/purchasing/finance/HR isolation
// for all HTTP-exposed cross-module platform endpoints (links, activities, workflow instances).
func (s *ERPPlatformService) authorizeDoctype(userID int64, doctype, action string, docID int64) (*model.ERPEffectivePermission, error) {
	dt := strings.ToLower(strings.TrimSpace(doctype))
	act := strings.ToLower(strings.TrimSpace(action))
	if act == "" {
		act = "read"
	}
	if userID <= 0 || dt == "" {
		return nil, fmt.Errorf("%w: 无权访问目标单据", ErrERPPermissionDenied)
	}

	meta := resolveDoctypeMeta(dt)
	if meta.ModuleKey != "" && !s.IsModuleEnabled(meta.ModuleKey) {
		return nil, fmt.Errorf("%w: 「%s」模块未启用", ErrERPModuleDisabled, s.ModuleLabel(meta.ModuleKey))
	}

	isAdmin, err := s.isAdmin(userID)
	if err != nil {
		return nil, err
	}
	if isAdmin {
		perm := fullERPPermission(meta.ModuleKey, dt)
		return &perm, nil
	}

	// Fail closed for unregistered/unknown doctypes.
	if meta.ModuleKey == "" {
		return nil, fmt.Errorf("%w: 无权访问未注册的单据类型 %q", ErrERPPermissionDenied, dt)
	}

	// Trade doctypes inherit trade_access.go isolation directly when TradeService is wired.
	if meta.ModuleKey == model.ERPModuleTrade {
		if s.tradeService != nil {
			access, aErr := s.tradeService.AccessProfile(userID)
			if aErr != nil || access == nil {
				return nil, fmt.Errorf("%w: 无权访问外贸模块", ErrERPPermissionDenied)
			}
			switch dt {
			case "trade_supplier":
				if !access.CanViewSuppliers || (act != "read" && !access.CanManageSuppliers) {
					return nil, fmt.Errorf("%w: 当前岗位无权访问供应商档案", ErrERPPermissionDenied)
				}
			case "trade_customer":
				if !access.CanViewCustomers || (act != "read" && !access.CanCreateCustomers) {
					return nil, fmt.Errorf("%w: 当前岗位无权访问客户档案", ErrERPPermissionDenied)
				}
			default: // trade_order, trade_pi, trade_packing
				if docID > 0 {
					if _, oErr := s.tradeService.GetOrder(userID, docID); oErr != nil {
						return nil, fmt.Errorf("%w: 无权访问该外贸订单", ErrERPPermissionDenied)
					}
				} else if !access.CanViewAllOrders && !access.CanViewOrderProgress && !access.CanCreateOrders {
					return nil, fmt.Errorf("%w: 当前岗位无权访问外贸订单", ErrERPPermissionDenied)
				}
			}
			return &model.ERPEffectivePermission{
				ModuleKey:    model.ERPModuleTrade,
				Doctype:      dt,
				CanRead:      true,
				CanWrite:     true,
				CanCreate:    true,
				OnlyOwn:      !access.CanViewAllOrders,
				CanViewPrice: access.CanViewCustomerPricing,
				CanViewCost:  access.CanViewSupplierPricing,
			}, nil
		}
		// Fallback when tradeService is nil (e.g. isolated unit tests).
		return s.Authorize(userID, model.ERPModuleTrade, dt, act)
	}

	eff, err := s.Authorize(userID, meta.ModuleKey, dt, act)
	if err != nil {
		return eff, err
	}

	// Enforce strict domain sensitivity boundaries across roles:
	switch dt {
	case "ap_bill", "purchase_order", "rfq", "material_request", "supplier_scorecard", "subcontract_order", "subcontract_receipt", "landed_cost":
		if !eff.CanViewCost {
			return eff, fmt.Errorf("%w: 当前角色无权查看或操作采购/应付成本类单据", ErrERPPermissionDenied)
		}
	case "ar_invoice", "sales_invoice", "crm_lead", "crm_opportunity", "blanket_order", "dunning_notice":
		if !eff.CanViewPrice {
			return eff, fmt.Errorf("%w: 当前角色无权查看或操作客户/应收销售类单据", ErrERPPermissionDenied)
		}
	case "journal_entry", "fx_revaluation", "budget":
		if !eff.CanViewCost || !eff.CanViewPrice {
			return eff, fmt.Errorf("%w: 当前角色无权查看或操作总账核算类单据", ErrERPPermissionDenied)
		}
	case "employee", "hr_employee":
		if !eff.CanViewCost {
			return eff, fmt.Errorf("%w: 当前角色无权查看或操作员工薪资档案", ErrERPPermissionDenied)
		}
	}

	return eff, nil
}

func (s *ERPPlatformService) RecordLink(ctx context.Context, tx *sql.Tx, link model.ERPDocumentLinkInput) error {
	if strings.TrimSpace(link.SourceDoctype) == "" || link.SourceID <= 0 || strings.TrimSpace(link.TargetDoctype) == "" || link.TargetID <= 0 {
		return fmt.Errorf("%w: 关联单据源和目标信息不能为空", ErrERPInvalidInput)
	}
	_, err := s.repo.CreateDocumentLinkTx(ctx, tx, &link)
	return err
}

func (s *ERPPlatformService) CreateDocumentLink(ctx context.Context, actorID int64, in *model.ERPDocumentLinkInput) (*model.ERPDocumentLink, error) {
	if in == nil || strings.TrimSpace(in.SourceDoctype) == "" || in.SourceID <= 0 || strings.TrimSpace(in.TargetDoctype) == "" || in.TargetID <= 0 {
		return nil, fmt.Errorf("%w: 关联单据源和目标信息不能为空", ErrERPInvalidInput)
	}
	if _, err := s.authorizeDoctype(actorID, in.SourceDoctype, "write", in.SourceID); err != nil {
		return nil, err
	}
	if _, err := s.authorizeDoctype(actorID, in.TargetDoctype, "write", in.TargetID); err != nil {
		return nil, err
	}
	in.CreatedBy = &actorID
	return s.repo.CreateDocumentLinkTx(ctx, nil, in)
}

func (s *ERPPlatformService) GetDocumentLinks(userID int64, doctype string, docID int64) (*model.ERPDocumentLinksResponse, error) {
	dt := strings.TrimSpace(doctype)
	if dt == "" || docID <= 0 {
		return nil, fmt.Errorf("%w: 单据类型与编号无效", ErrERPInvalidInput)
	}
	if _, err := s.authorizeDoctype(userID, dt, "read", docID); err != nil {
		return nil, err
	}
	raw, err := s.repo.ListDocumentLinks(dt, docID)
	if err != nil {
		return nil, err
	}

	visibleLinks := make([]model.ERPDocumentLink, 0, len(raw))
	groupOrder := make([]string, 0)
	groupsByKey := make(map[string]*model.ERPDocumentLinkGroup)

	for _, l := range raw {
		if l.SourceDoctype == dt && l.SourceID == docID {
			l.Direction = "downstream"
			l.PeerDoctype = l.TargetDoctype
			l.PeerID = l.TargetID
			l.PeerNo = l.TargetNo
		} else {
			l.Direction = "upstream"
			l.PeerDoctype = l.SourceDoctype
			l.PeerID = l.SourceID
			l.PeerNo = l.SourceNo
		}
		meta := resolveDoctypeMeta(l.PeerDoctype)
		// Strictly hide links pointing to disabled or unauthorized peer modules/doctypes!
		if _, peerErr := s.authorizeDoctype(userID, l.PeerDoctype, "read", l.PeerID); peerErr != nil {
			continue
		}
		l.PeerModuleKey = meta.ModuleKey
		l.PeerLabel = meta.Label
		if strings.Contains(meta.DetailURL, "%d") {
			l.PeerHref = fmt.Sprintf(meta.DetailURL, l.PeerID)
		} else {
			l.PeerHref = meta.DetailURL
		}
		visibleLinks = append(visibleLinks, l)

		gKey := l.Direction + ":" + l.PeerDoctype
		grp, ok := groupsByKey[gKey]
		if !ok {
			grp = &model.ERPDocumentLinkGroup{
				Doctype:   l.PeerDoctype,
				Label:     meta.Label,
				ModuleKey: meta.ModuleKey,
				Direction: l.Direction,
				CreateURL: meta.CreateURL,
				Items:     []model.ERPDocumentLink{},
			}
			groupsByKey[gKey] = grp
			groupOrder = append(groupOrder, gKey)
		}
		grp.Items = append(grp.Items, l)
		grp.Count = len(grp.Items)
	}

	groups := make([]model.ERPDocumentLinkGroup, 0, len(groupOrder))
	for _, k := range groupOrder {
		groups = append(groups, *groupsByKey[k])
	}
	return &model.ERPDocumentLinksResponse{
		Doctype: dt,
		DocID:   docID,
		Groups:  groups,
		Links:   visibleLinks,
	}, nil
}

func (s *ERPPlatformService) DeleteDocumentLink(userID, id int64) error {
	if id <= 0 {
		return fmt.Errorf("%w: 关联记录编号无效", ErrERPInvalidInput)
	}
	link, err := s.repo.GetDocumentLink(id)
	if err != nil {
		return err
	}
	if _, err := s.authorizeDoctype(userID, link.SourceDoctype, "write", link.SourceID); err != nil {
		return err
	}
	if _, err := s.authorizeDoctype(userID, link.TargetDoctype, "write", link.TargetID); err != nil {
		return err
	}
	return s.repo.DeleteDocumentLink(id)
}

// ============================================================================
// Activity Timeline & Comments (@Mentions + Dual Actor Audit)
// ============================================================================

func (s *ERPPlatformService) LogActivity(ctx context.Context, tx *sql.Tx, act model.ERPDocumentActivityInput) error {
	_, err := s.CreateActivity(ctx, tx, &act)
	return err
}

// CreateUserComment is the HTTP-exposed entry point for POST /api/platform/activities.
// It locks activity_type to "comment", strips forged field diffs, and enforces doctype authorization.
func (s *ERPPlatformService) CreateUserComment(ctx context.Context, userID, realUserID int64, in *model.ERPDocumentActivityInput) (*model.ERPDocumentActivity, error) {
	if in == nil || strings.TrimSpace(in.Doctype) == "" || in.DocID <= 0 {
		return nil, fmt.Errorf("%w: 单据类型与编号不能为空", ErrERPInvalidInput)
	}
	if rawType := strings.ToLower(strings.TrimSpace(in.ActivityType)); rawType != "" && rawType != "comment" {
		return nil, fmt.Errorf("%w: 用户接口仅允许发表 comment 类型评论", ErrERPInvalidInput)
	}
	if _, err := s.authorizeDoctype(userID, in.Doctype, "write", in.DocID); err != nil {
		return nil, err
	}
	sanitized := *in
	sanitized.ActivityType = "comment"
	sanitized.Diff = nil
	sanitized.ActorUserID = userID
	sanitized.RealActorUserID = realUserID
	return s.CreateActivity(ctx, nil, &sanitized)
}

func (s *ERPPlatformService) CreateActivity(ctx context.Context, tx *sql.Tx, in *model.ERPDocumentActivityInput) (*model.ERPDocumentActivity, error) {
	if in == nil || strings.TrimSpace(in.Doctype) == "" || in.DocID <= 0 {
		return nil, fmt.Errorf("%w: 单据类型与编号不能为空", ErrERPInvalidInput)
	}
	actType := strings.TrimSpace(in.ActivityType)
	if actType == "" {
		actType = "comment"
	}
	switch actType {
	case "comment", "status_change", "field_change", "approval", "link_created", "attachment", "print_export", "system":
	default:
		return nil, fmt.Errorf("%w: 不支持的动态类型 %q", ErrERPInvalidInput, actType)
	}
	if actType == "comment" && strings.TrimSpace(in.Content) == "" && len(in.AttachmentIDs) == 0 {
		return nil, fmt.Errorf("%w: 评论内容不能为空", ErrERPInvalidInput)
	}
	in.ActivityType = actType
	in.Doctype = strings.TrimSpace(in.Doctype)
	in.Content = strings.TrimSpace(in.Content)

	created, err := s.repo.CreateDocumentActivityTx(ctx, tx, in)
	if err != nil {
		return nil, err
	}

	// Send @mention notifications outside the critical write failure path
	if len(in.MentionedUserIDs) > 0 {
		recipients := make([]int64, 0, len(in.MentionedUserIDs))
		for _, uid := range in.MentionedUserIDs {
			if uid > 0 && uid != in.ActorUserID {
				recipients = append(recipients, uid)
			}
		}
		if len(recipients) > 0 {
			meta := resolveDoctypeMeta(in.Doctype)
			linkURL := in.DocHref
			if linkURL == "" {
				if strings.Contains(meta.DetailURL, "%d") {
					linkURL = fmt.Sprintf(meta.DetailURL, in.DocID)
				} else {
					linkURL = "/erp"
				}
			}
			docRef := nonEmptyStr(in.DocNo, fmt.Sprintf("#%d", in.DocID))
			_ = s.NotifyUsers(recipients, model.ERPNotificationInput{
				NotificationType: "erp_mention",
				Title:            fmt.Sprintf("有人在 %s %s 中提到了你", meta.Label, docRef),
				Content:          erpTruncateRunes(in.Content, 160),
				LinkURL:          linkURL,
				EntityType:       in.Doctype,
				EntityID:         &in.DocID,
				Metadata:         map[string]any{"activity_id": created.ID, "doctype": in.Doctype, "doc_id": in.DocID},
			})
		}
	}
	return created, nil
}

func (s *ERPPlatformService) ListActivities(userID int64, doctype string, docID int64, limit int) ([]model.ERPDocumentActivity, error) {
	dt := strings.TrimSpace(doctype)
	if dt == "" || docID <= 0 {
		return nil, fmt.Errorf("%w: 单据类型与编号无效", ErrERPInvalidInput)
	}
	if _, err := s.authorizeDoctype(userID, dt, "read", docID); err != nil {
		return nil, err
	}
	return s.repo.ListDocumentActivities(dt, docID, limit)
}

func (s *ERPPlatformService) NotifyUsers(userIDs []int64, notif model.ERPNotificationInput) error {
	if s.automationRepo == nil || len(userIDs) == 0 {
		return nil
	}
	var metaRaw json.RawMessage
	if notif.Metadata != nil {
		metaRaw, _ = json.Marshal(notif.Metadata)
	}
	notifType := strings.TrimSpace(notif.NotificationType)
	if notifType == "" {
		notifType = "erp_workflow"
	}
	createdFor, err := s.automationRepo.CreateNotifications(userIDs, model.UserNotification{
		NotificationType: notifType,
		Title:            erpTruncateRunes(notif.Title, 190),
		Content:          notif.Content,
		LinkURL:          notif.LinkURL,
		EntityType:       notif.EntityType,
		EntityID:         notif.EntityID,
		Metadata:         metaRaw,
	})
	if err != nil {
		return err
	}
	if s.notificationHook != nil && len(createdFor) > 0 {
		s.notificationHook(createdFor)
	}
	return nil
}

// ============================================================================
// Enterprise Visual Approval Workflow Engine
// ============================================================================

func (s *ERPPlatformService) ListWorkflowDefinitions(doctype string) ([]model.ERPWorkflowDefinition, error) {
	return s.repo.ListWorkflowDefinitions(doctype, false)
}

func (s *ERPPlatformService) CreateWorkflowDefinition(actorID int64, in *model.ERPWorkflowDefinitionInput) (*model.ERPWorkflowDefinition, error) {
	def, err := normalizeWorkflowDefinitionInput(in)
	if err != nil {
		return nil, err
	}
	def.CreatedBy = &actorID
	return s.repo.CreateWorkflowDefinition(def)
}

func (s *ERPPlatformService) UpdateWorkflowDefinition(id int64, in *model.ERPWorkflowDefinitionInput) (*model.ERPWorkflowDefinition, error) {
	if id <= 0 {
		return nil, fmt.Errorf("%w: 审批流编号无效", ErrERPInvalidInput)
	}
	def, err := normalizeWorkflowDefinitionInput(in)
	if err != nil {
		return nil, err
	}
	return s.repo.UpdateWorkflowDefinition(id, def)
}

func (s *ERPPlatformService) DeleteWorkflowDefinition(id int64) error {
	return s.repo.DeleteWorkflowDefinition(id)
}

func normalizeWorkflowDefinitionInput(in *model.ERPWorkflowDefinitionInput) (*model.ERPWorkflowDefinition, error) {
	if in == nil || strings.TrimSpace(in.Name) == "" || strings.TrimSpace(in.Doctype) == "" {
		return nil, fmt.Errorf("%w: 审批流名称和单据类型不能为空", ErrERPInvalidInput)
	}
	if len(in.Steps) == 0 {
		return nil, fmt.Errorf("%w: 审批流必须包含至少一个审批节点", ErrERPInvalidInput)
	}
	logic := strings.ToLower(strings.TrimSpace(in.ConditionLogic))
	if logic == "" {
		logic = "all"
	}
	if logic != "all" && logic != "any" {
		return nil, fmt.Errorf("%w: 条件逻辑仅支持 all / any", ErrERPInvalidInput)
	}
	onApprove := strings.TrimSpace(in.OnApproveAction)
	if onApprove == "" {
		onApprove = "auto_submit"
	}
	if onApprove != "auto_submit" && onApprove != "notify_only" {
		return nil, fmt.Errorf("%w: 终审通过动作无效", ErrERPInvalidInput)
	}
	onReject := strings.TrimSpace(in.OnRejectAction)
	if onReject == "" {
		onReject = "return_to_draft"
	}
	if onReject != "return_to_draft" && onReject != "cancel" {
		return nil, fmt.Errorf("%w: 驳回动作无效", ErrERPInvalidInput)
	}

	steps := make([]model.ERPWorkflowStep, len(in.Steps))
	for i, st := range in.Steps {
		st.StepNo = i + 1
		st.Name = strings.TrimSpace(st.Name)
		if st.Name == "" {
			st.Name = fmt.Sprintf("第 %d 级审批", i+1)
		}
		st.ApproverType = strings.ToLower(strings.TrimSpace(st.ApproverType))
		switch st.ApproverType {
		case "user", "role", "department_manager", "admin":
		default:
			return nil, fmt.Errorf("%w: 审批节点 %d 审批人类型无效", ErrERPInvalidInput, i+1)
		}
		if st.ApproverType == "user" && len(st.ApproverIDs) == 0 {
			return nil, fmt.Errorf("%w: 审批节点 %d 未指定审批人", ErrERPInvalidInput, i+1)
		}
		if st.ApproverType == "role" && len(st.RoleCodes) == 0 {
			return nil, fmt.Errorf("%w: 审批节点 %d 未指定审批角色", ErrERPInvalidInput, i+1)
		}
		st.Mode = strings.ToLower(strings.TrimSpace(st.Mode))
		if st.Mode == "" {
			st.Mode = "any"
		}
		if st.Mode != "any" && st.Mode != "all" {
			return nil, fmt.Errorf("%w: 审批节点 %d 会签/或签模式仅支持 any 或 all", ErrERPInvalidInput, i+1)
		}
		steps[i] = st
	}

	conds := in.Conditions
	if conds == nil {
		conds = []model.ERPWorkflowCondition{}
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	priority := in.Priority
	if priority <= 0 {
		priority = 100
	}

	return &model.ERPWorkflowDefinition{
		Name:            strings.TrimSpace(in.Name),
		Doctype:         strings.TrimSpace(in.Doctype),
		Description:     strings.TrimSpace(in.Description),
		Priority:        priority,
		ConditionLogic:  logic,
		Conditions:      conds,
		Steps:           steps,
		OnApproveAction: onApprove,
		OnRejectAction:  onReject,
		Enabled:         enabled,
	}, nil
}

// EvaluateWorkflowConditions evaluates JSONB condition groups against a document snapshot.
func EvaluateWorkflowConditions(conditions []model.ERPWorkflowCondition, logic string, snapshot map[string]any) bool {
	if len(conditions) == 0 {
		return true
	}
	matched := 0
	for _, cond := range conditions {
		actual := snapshot[cond.Field]
		if evaluateAutomationCondition(actual, strings.ToLower(strings.TrimSpace(cond.Op)), cond.Value) {
			matched++
		}
	}
	if strings.EqualFold(logic, "any") {
		return matched > 0
	}
	return matched == len(conditions)
}

func (s *ERPPlatformService) resolveStepAssignees(step model.ERPWorkflowStep, departmentID *int64, submittedBy int64) ([]int64, error) {
	var ids []int64
	switch step.ApproverType {
	case "user":
		ids = append(ids, step.ApproverIDs...)
	case "role":
		roleUsers, err := s.repo.ResolveUsersByRoleCodes(step.RoleCodes)
		if err != nil {
			return nil, err
		}
		ids = append(ids, roleUsers...)
	case "department_manager":
		if departmentID != nil && *departmentID > 0 {
			mgr, err := s.repo.ResolveDepartmentManager(*departmentID)
			if err != nil {
				return nil, err
			}
			if mgr > 0 {
				ids = append(ids, mgr)
			}
		}
		if len(ids) == 0 && submittedBy > 0 {
			mgrs, err := s.repo.ResolveUserDepartmentManagers(submittedBy)
			if err != nil {
				return nil, err
			}
			ids = append(ids, mgrs...)
		}
	case "admin":
		if s.userRepo != nil {
			admins, err := s.userRepo.ListAdminIDs()
			if err != nil {
				return nil, err
			}
			ids = append(ids, admins...)
		}
	}
	ids = normalizeAutomationIDs(ids)
	// Fallback to system admins if department_manager/role resolved empty so a workflow never deadlocks.
	if len(ids) == 0 && s.userRepo != nil {
		if admins, err := s.userRepo.ListAdminIDs(); err == nil {
			ids = normalizeAutomationIDs(admins)
		}
	}
	return ids, nil
}

func (s *ERPPlatformService) EvaluateWorkflow(ctx context.Context, tx *sql.Tx, req model.ERPWorkflowEvalInput) (*model.ERPWorkflowEvalResult, error) {
	if strings.TrimSpace(req.Doctype) == "" || req.DocID <= 0 {
		return &model.ERPWorkflowEvalResult{RequiresApproval: false}, nil
	}
	defs, err := s.repo.ListWorkflowDefinitions(req.Doctype, true)
	if err != nil {
		return nil, err
	}
	if len(defs) == 0 {
		return &model.ERPWorkflowEvalResult{RequiresApproval: false}, nil
	}

	snapshot := map[string]any{}
	for k, v := range req.Snapshot {
		snapshot[k] = v
	}
	if req.DocAmount != nil {
		if _, exists := snapshot["doc_amount"]; !exists {
			snapshot["doc_amount"] = *req.DocAmount
		}
		if _, exists := snapshot["total_amount"]; !exists {
			snapshot["total_amount"] = *req.DocAmount
		}
		if _, exists := snapshot["total_amount_cny"]; !exists {
			snapshot["total_amount_cny"] = *req.DocAmount
		}
	}
	if req.DepartmentID != nil {
		snapshot["department_id"] = *req.DepartmentID
	}

	var matchedDef *model.ERPWorkflowDefinition
	for i := range defs {
		if len(defs[i].Steps) == 0 {
			continue
		}
		if EvaluateWorkflowConditions(defs[i].Conditions, defs[i].ConditionLogic, snapshot) {
			matchedDef = &defs[i]
			break
		}
	}
	if matchedDef == nil {
		return &model.ERPWorkflowEvalResult{RequiresApproval: false}, nil
	}

	firstStep := matchedDef.Steps[0]
	assignees, err := s.resolveStepAssignees(firstStep, req.DepartmentID, req.SubmittedBy)
	if err != nil {
		return nil, err
	}
	if len(assignees) == 0 {
		return nil, fmt.Errorf("%w: 审批流「%s」第 1 级未找到可用审批人", ErrERPInvalidInput, matchedDef.Name)
	}

	defID := matchedDef.ID
	var submittedByPtr *int64
	if req.SubmittedBy > 0 {
		v := req.SubmittedBy
		submittedByPtr = &v
	}
	currency := nonEmptyStr(req.DocCurrency, "CNY")
	inst := &model.ERPWorkflowInstance{
		DefinitionID:   &defID,
		DefinitionName: matchedDef.Name,
		Doctype:        req.Doctype,
		DocID:          req.DocID,
		DocNo:          req.DocNo,
		DocTitle:       req.DocTitle,
		DocAmount:      req.DocAmount,
		DocCurrency:    currency,
		CurrentStep:    1,
		StepsSnapshot:  matchedDef.Steps,
		SubmittedBy:    submittedByPtr,
	}
	instID, err := s.repo.CreateWorkflowInstanceTx(ctx, tx, inst)
	if err != nil {
		return nil, err
	}
	if err := s.repo.CreateWorkflowTasksTx(ctx, tx, instID, 1, firstStep.Name, assignees); err != nil {
		return nil, err
	}

	meta := resolveDoctypeMeta(req.Doctype)
	_ = s.NotifyUsers(assignees, model.ERPNotificationInput{
		NotificationType: "approval",
		Title:            fmt.Sprintf("待审批：%s %s", meta.Label, nonEmptyStr(req.DocNo, fmt.Sprintf("#%d", req.DocID))),
		Content:          fmt.Sprintf("%s · %s", matchedDef.Name, firstStep.Name),
		LinkURL:          "/tasks?tab=approvals",
		EntityType:       req.Doctype,
		EntityID:         &req.DocID,
		Metadata:         map[string]any{"workflow_instance_id": instID, "doctype": req.Doctype, "doc_id": req.DocID},
	})

	return &model.ERPWorkflowEvalResult{
		RequiresApproval: true,
		InstanceID:       instID,
		DefinitionName:   matchedDef.Name,
		CurrentStep:      1,
		AssigneeIDs:      assignees,
	}, nil
}

func (s *ERPPlatformService) CountPendingWorkflowTasks(userID int64) (int64, error) {
	if s.repo == nil {
		return 0, nil
	}
	return s.repo.CountPendingWorkflowTasks(userID)
}

func (s *ERPPlatformService) ListWorkflowTasks(userID int64, status string, page, size int) ([]model.ERPWorkflowTask, int64, error) {
	items, total, err := s.repo.ListWorkflowTasks(userID, strings.TrimSpace(status), page, size)
	if err != nil {
		return nil, 0, err
	}
	for i := range items {
		meta := resolveDoctypeMeta(items[i].Doctype)
		items[i].DoctypeLabel = meta.Label
		if strings.Contains(meta.DetailURL, "%d") {
			items[i].Href = fmt.Sprintf(meta.DetailURL, items[i].DocID)
		} else {
			items[i].Href = meta.DetailURL
		}
	}
	return items, total, nil
}

func isWorkflowInstanceParticipant(inst model.ERPWorkflowInstance, userID int64) bool {
	if inst.SubmittedBy != nil && *inst.SubmittedBy == userID {
		return true
	}
	for _, t := range inst.Tasks {
		if t.AssigneeUserID == userID {
			return true
		}
	}
	return false
}

func (s *ERPPlatformService) ListWorkflowInstances(userID int64, doctype string, docID int64) ([]model.ERPWorkflowInstance, error) {
	if userID <= 0 {
		return nil, fmt.Errorf("%w: 用户未登录", ErrERPPermissionDenied)
	}
	dt := strings.TrimSpace(doctype)
	isAdmin, err := s.isAdmin(userID)
	if err != nil {
		return nil, err
	}

	var doctypePerm *model.ERPEffectivePermission
	if dt != "" {
		eff, aErr := s.authorizeDoctype(userID, dt, "read", docID)
		if aErr != nil {
			return nil, aErr
		}
		doctypePerm = eff
	}

	items, err := s.repo.ListWorkflowInstances(dt, docID)
	if err != nil {
		return nil, err
	}
	if isAdmin {
		return items, nil
	}

	filtered := make([]model.ERPWorkflowInstance, 0, len(items))
	for _, inst := range items {
		meta := resolveDoctypeMeta(inst.Doctype)
		if meta.ModuleKey != "" && !s.IsModuleEnabled(meta.ModuleKey) {
			continue
		}
		if dt != "" {
			if doctypePerm != nil && doctypePerm.OnlyOwn && !isWorkflowInstanceParticipant(inst, userID) {
				continue
			}
			filtered = append(filtered, inst)
			continue
		}
		if isWorkflowInstanceParticipant(inst, userID) {
			filtered = append(filtered, inst)
			continue
		}
		if eff, aErr := s.authorizeDoctype(userID, inst.Doctype, "read", inst.DocID); aErr == nil && (eff == nil || !eff.OnlyOwn) {
			filtered = append(filtered, inst)
		}
	}
	return filtered, nil
}

func (s *ERPPlatformService) DecideWorkflowTask(ctx context.Context, userID, realUserID, taskID int64, input *model.ERPWorkflowDecisionInput) (*model.ERPWorkflowInstance, error) {
	if input == nil || taskID <= 0 {
		return nil, fmt.Errorf("%w: 审批参数无效", ErrERPInvalidInput)
	}
	decision := strings.ToLower(strings.TrimSpace(input.Decision))
	if decision != "approve" && decision != "reject" {
		return nil, fmt.Errorf("%w: 审批决定仅支持 approve 或 reject", ErrERPInvalidInput)
	}
	if realUserID <= 0 {
		realUserID = userID
	}

	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	task, inst, err := s.repo.GetWorkflowTaskForDecisionTx(ctx, tx, taskID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 审批任务不存在", ErrERPNotFound)
	}
	if err != nil {
		return nil, err
	}
	if task.AssigneeUserID != userID {
		return nil, fmt.Errorf("%w: 仅指定审批人可以处理此审批任务", ErrERPPermissionDenied)
	}
	if task.Status != "pending" || inst.Status != "pending" {
		return nil, fmt.Errorf("%w: 该审批任务已处理或已结束", ErrERPInvalidInput)
	}

	taskStatus := "approved"
	if decision == "reject" {
		taskStatus = "rejected"
	}
	comment := strings.TrimSpace(input.Comment)
	if err := s.repo.UpdateWorkflowTaskDecisionTx(ctx, tx, taskID, taskStatus, comment, realUserID); err != nil {
		return nil, err
	}

	// Write dual-actor audit entry into document timeline
	actionLabel := "审批通过"
	if decision == "reject" {
		actionLabel = "审批驳回"
	}
	actContent := fmt.Sprintf("[%s] %s", task.StepName, actionLabel)
	if comment != "" {
		actContent += "：" + comment
	}
	_, _ = s.repo.CreateDocumentActivityTx(ctx, tx, &model.ERPDocumentActivityInput{
		Doctype:         inst.Doctype,
		DocID:           inst.DocID,
		ActivityType:    "approval",
		Content:         actContent,
		ActorUserID:     userID,
		RealActorUserID: realUserID,
	})

	var nextAssignees []int64
	var nextStepName string
	finalStatus := ""

	if decision == "reject" {
		_ = s.repo.SkipOtherPendingTasksInStepTx(ctx, tx, inst.ID, task.StepNo, taskID)
		if err := s.repo.FinishWorkflowInstanceTx(ctx, tx, inst.ID, "rejected"); err != nil {
			return nil, err
		}
		inst.Status = "rejected"
		finalStatus = "rejected"
	} else {
		// Determine current step mode (any vs all)
		stepMode := "any"
		if task.StepNo >= 1 && task.StepNo <= len(inst.StepsSnapshot) {
			if strings.EqualFold(inst.StepsSnapshot[task.StepNo-1].Mode, "all") {
				stepMode = "all"
			}
		}
		stepCompleted := true
		if stepMode == "any" {
			_ = s.repo.SkipOtherPendingTasksInStepTx(ctx, tx, inst.ID, task.StepNo, taskID)
		} else {
			rem, err := s.repo.CountRemainingPendingTasksInStepTx(ctx, tx, inst.ID, task.StepNo)
			if err != nil {
				return nil, err
			}
			if rem > 0 {
				stepCompleted = false
			}
		}

		if stepCompleted {
			nextStepNo := task.StepNo + 1
			if nextStepNo <= len(inst.StepsSnapshot) {
				nextStep := inst.StepsSnapshot[nextStepNo-1]
				var submittedBy int64
				if inst.SubmittedBy != nil {
					submittedBy = *inst.SubmittedBy
				}
				assignees, err := s.resolveStepAssignees(nextStep, nil, submittedBy)
				if err != nil {
					return nil, err
				}
				if len(assignees) == 0 {
					return nil, fmt.Errorf("%w: 下一审批节点「%s」未找到可用审批人", ErrERPInvalidInput, nextStep.Name)
				}
				if err := s.repo.UpdateWorkflowInstanceStepTx(ctx, tx, inst.ID, nextStepNo); err != nil {
					return nil, err
				}
				if err := s.repo.CreateWorkflowTasksTx(ctx, tx, inst.ID, nextStepNo, nextStep.Name, assignees); err != nil {
					return nil, err
				}
				inst.CurrentStep = nextStepNo
				nextAssignees = assignees
				nextStepName = nextStep.Name
			} else {
				if err := s.repo.FinishWorkflowInstanceTx(ctx, tx, inst.ID, "approved"); err != nil {
					return nil, err
				}
				inst.Status = "approved"
				finalStatus = "approved"
			}
		}
	}

	// Execute domain callback inside the same transaction on terminal decision
	if finalStatus != "" {
		s.providersMu.RLock()
		cb := s.workflowCallbacks[inst.Doctype]
		s.providersMu.RUnlock()
		if cb != nil {
			if err := cb(ctx, tx, inst.Doctype, inst.DocID, finalStatus == "approved", userID); err != nil {
				return nil, fmt.Errorf("审批流业务回调执行失败: %w", err)
			}
		}
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}

	meta := resolveDoctypeMeta(inst.Doctype)
	docRef := nonEmptyStr(inst.DocNo, fmt.Sprintf("#%d", inst.DocID))
	if len(nextAssignees) > 0 {
		_ = s.NotifyUsers(nextAssignees, model.ERPNotificationInput{
			NotificationType: "approval",
			Title:            fmt.Sprintf("待审批：%s %s", meta.Label, docRef),
			Content:          fmt.Sprintf("%s · %s", inst.DefinitionName, nextStepName),
			LinkURL:          "/tasks?tab=approvals",
			EntityType:       inst.Doctype,
			EntityID:         &inst.DocID,
		})
	} else if finalStatus != "" && inst.SubmittedBy != nil && *inst.SubmittedBy > 0 {
		titlePrefix := "审批已通过"
		if finalStatus == "rejected" {
			titlePrefix = "审批已驳回"
		}
		_ = s.NotifyUsers([]int64{*inst.SubmittedBy}, model.ERPNotificationInput{
			NotificationType: "approval",
			Title:            fmt.Sprintf("%s：%s %s", titlePrefix, meta.Label, docRef),
			Content:          nonEmptyStr(comment, inst.DefinitionName),
			LinkURL:          "/tasks?tab=notifications",
			EntityType:       inst.Doctype,
			EntityID:         &inst.DocID,
		})
	}

	return inst, nil
}

// ============================================================================
// Enterprise Print Templates & Preview Renderer (with RBAC Price Redaction)
// ============================================================================

func (s *ERPPlatformService) ListPrintTemplates(doctype string) ([]model.ERPPrintTemplate, error) {
	return s.repo.ListPrintTemplates(doctype, false)
}

func (s *ERPPlatformService) CreatePrintTemplate(actorID int64, in *model.ERPPrintTemplateInput) (*model.ERPPrintTemplate, error) {
	tpl, err := normalizePrintTemplateInput(in)
	if err != nil {
		return nil, err
	}
	tpl.CreatedBy = &actorID
	return s.repo.CreatePrintTemplate(tpl)
}

func (s *ERPPlatformService) UpdatePrintTemplate(id int64, in *model.ERPPrintTemplateInput) (*model.ERPPrintTemplate, error) {
	if id <= 0 {
		return nil, fmt.Errorf("%w: 打印模板编号无效", ErrERPInvalidInput)
	}
	tpl, err := normalizePrintTemplateInput(in)
	if err != nil {
		return nil, err
	}
	return s.repo.UpdatePrintTemplate(id, tpl)
}

func (s *ERPPlatformService) DeletePrintTemplate(id int64) error {
	return s.repo.DeletePrintTemplate(id)
}

func normalizePrintTemplateInput(in *model.ERPPrintTemplateInput) (*model.ERPPrintTemplate, error) {
	if in == nil || strings.TrimSpace(in.Doctype) == "" || strings.TrimSpace(in.Name) == "" {
		return nil, fmt.Errorf("%w: 单据类型与模板名称不能为空", ErrERPInvalidInput)
	}
	style := strings.ToLower(strings.TrimSpace(in.LayoutStyle))
	if style == "" {
		style = "modern"
	}
	switch style {
	case "modern", "classic", "with_images", "compact":
	default:
		return nil, fmt.Errorf("%w: 版式仅支持 modern / classic / with_images / compact", ErrERPInvalidInput)
	}
	paper := strings.TrimSpace(in.PaperSize)
	if paper == "" {
		paper = "A4"
	}
	accent := strings.TrimSpace(in.AccentColor)
	if accent == "" {
		accent = "#2F567E"
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	cfg := in.ConfigJSON
	if cfg == nil {
		cfg = map[string]any{}
	}
	return &model.ERPPrintTemplate{
		Doctype:     strings.TrimSpace(in.Doctype),
		Name:        strings.TrimSpace(in.Name),
		LayoutStyle: style,
		PaperSize:   paper,
		AccentColor: accent,
		ConfigJSON:  cfg,
		HeaderHTML:  in.HeaderHTML,
		FooterHTML:  in.FooterHTML,
		IsDefault:   in.IsDefault,
		Enabled:     enabled,
	}, nil
}

func (s *ERPPlatformService) RenderPrintPreview(userID int64, req *model.ERPPrintRenderRequest) (*model.ERPPrintRenderResponse, error) {
	if req == nil || strings.TrimSpace(req.Doctype) == "" {
		return nil, fmt.Errorf("%w: 单据类型不能为空", ErrERPInvalidInput)
	}
	var tpl *model.ERPPrintTemplate
	var err error
	if req.TemplateID != nil && *req.TemplateID > 0 {
		tpl, err = s.repo.GetPrintTemplate(*req.TemplateID)
		if err != nil {
			return nil, err
		}
	} else {
		tpl, err = s.repo.GetDefaultPrintTemplate(req.Doctype)
		if err != nil {
			return nil, err
		}
	}
	if tpl == nil {
		tpl = &model.ERPPrintTemplate{
			Doctype:     req.Doctype,
			Name:        "默认商务模板",
			LayoutStyle: "modern",
			PaperSize:   "A4",
			AccentColor: "#2F567E",
			ConfigJSON: map[string]any{
				"show_logo":            true,
				"show_letterhead":      true,
				"show_tax_id":          true,
				"show_barcode_qr":      true,
				"show_prices":          true,
				"show_amount_in_words": true,
				"show_terms":           true,
				"show_signature_block": true,
			},
			Enabled: true,
		}
	}

	company, err := s.GetCompanyProfile()
	if err != nil {
		return nil, err
	}

	// Detect missing company header fields for gentle non-blocking UX reminder
	missing := make([]string, 0, 4)
	if strings.TrimSpace(company.CompanyName) == "" || company.CompanyName == "YaERP 2.0 企业工作台" {
		missing = append(missing, "企业全称")
	}
	if company.LogoAttachmentID == nil {
		missing = append(missing, "企业 Logo")
	}
	if strings.TrimSpace(company.AddressCN) == "" && strings.TrimSpace(company.AddressEN) == "" {
		missing = append(missing, "企业地址")
	}
	if strings.TrimSpace(company.Phone) == "" && strings.TrimSpace(company.Email) == "" {
		missing = append(missing, "联系电话/邮箱")
	}

	// Enforce RBAC price/cost redaction hard boundary!
	moduleKey := strings.TrimSpace(req.ModuleKey)
	if moduleKey == "" {
		moduleKey = resolveDoctypeMeta(req.Doctype).ModuleKey
	}
	canViewPrice, canViewCost := false, false
	perms, isAdmin, _ := s.GetEffectivePermissions(userID)
	if isAdmin {
		canViewPrice, canViewCost = true, true
	} else if moduleKey != "" {
		if p, ok := perms[moduleKey]; ok {
			canViewPrice = p.CanViewPrice
			canViewCost = p.CanViewCost
		}
	}
	if !canViewPrice && !canViewCost {
		// Copy config map so we don't mutate cached maps
		cfgCopy := make(map[string]any, len(tpl.ConfigJSON)+1)
		for k, v := range tpl.ConfigJSON {
			cfgCopy[k] = v
		}
		cfgCopy["show_prices"] = false
		cfgCopy["show_amount_in_words"] = false
		tpl.ConfigJSON = cfgCopy
	}

	// Render terms template variables
	termsText := ""
	if req.TermsID != nil && *req.TermsID > 0 {
		if t, tErr := s.repo.GetTermsTemplate(*req.TermsID); tErr == nil && t != nil {
			termsText = t.Content
		}
	} else {
		scope := "selling"
		if strings.HasPrefix(req.Doctype, "purchase") || req.Doctype == "ap_bill" || req.Doctype == "rfq" {
			scope = "buying"
		} else if strings.Contains(req.Doctype, "invoice") {
			scope = "invoice"
		}
		if list, lErr := s.repo.ListTermsTemplates(scope); lErr == nil && len(list) > 0 {
			termsText = list[0].Content
		}
	}

	vars := map[string]string{
		"company_name":    company.CompanyName,
		"company_name_en": company.CompanyNameEN,
		"abbr":            company.Abbr,
		"doc_no":          req.DocNo,
		"order_no":        req.DocNo,
		"title":           req.Title,
		"date":            time.Now().Format("2006-01-02"),
	}
	for k, v := range req.Variables {
		vars[k] = fmt.Sprint(v)
	}
	termsRendered := printTemplateVarRegexp.ReplaceAllStringFunc(termsText, func(match string) string {
		m := printTemplateVarRegexp.FindStringSubmatch(match)
		if len(m) == 2 {
			if val, ok := vars[m[1]]; ok && val != "" {
				return val
			}
		}
		return match
	})

	amountCN := ""
	amountEN := ""
	if canViewPrice || canViewCost {
		amountCN = AmountToChineseRMB(req.Amount)
		amountEN = AmountToEnglishWords(nonEmptyStr(req.Currency, company.DefaultCurrency), req.Amount)
	}

	return &model.ERPPrintRenderResponse{
		Template:        *tpl,
		Company:         *company,
		TermsRendered:   termsRendered,
		AmountInWordsCN: amountCN,
		AmountInWordsEN: amountEN,
		CanViewPrice:    canViewPrice,
		CanViewCost:     canViewCost,
		MissingCompany:  missing,
		RenderedAt:      time.Now(),
	}, nil
}

// ============================================================================
// Saved Views
// ============================================================================

func (s *ERPPlatformService) ListSavedViews(doctype string, userID int64) ([]model.ERPSavedView, error) {
	if strings.TrimSpace(doctype) == "" {
		return nil, fmt.Errorf("%w: doctype 不能为空", ErrERPInvalidInput)
	}
	return s.repo.ListSavedViews(strings.TrimSpace(doctype), userID)
}

func (s *ERPPlatformService) CreateSavedView(userID int64, in *model.ERPSavedViewInput) (*model.ERPSavedView, error) {
	if in == nil || strings.TrimSpace(in.Doctype) == "" || strings.TrimSpace(in.Name) == "" {
		return nil, fmt.Errorf("%w: 视图名称和单据类型不能为空", ErrERPInvalidInput)
	}
	mode := normalizeSavedViewMode(in.ViewMode)
	isShared := in.IsShared
	if isShared {
		if admin, _ := s.isAdmin(userID); !admin {
			isShared = false
		}
	}
	return s.repo.CreateSavedView(&model.ERPSavedView{
		Doctype:     strings.TrimSpace(in.Doctype),
		Name:        strings.TrimSpace(in.Name),
		ViewMode:    mode,
		FiltersJSON: in.FiltersJSON,
		ColumnsJSON: in.ColumnsJSON,
		IsShared:    isShared,
		IsDefault:   in.IsDefault,
		OwnerID:     userID,
	})
}

func (s *ERPPlatformService) UpdateSavedView(id, userID int64, in *model.ERPSavedViewInput) (*model.ERPSavedView, error) {
	if id <= 0 || in == nil || strings.TrimSpace(in.Name) == "" {
		return nil, fmt.Errorf("%w: 视图参数无效", ErrERPInvalidInput)
	}
	isAdmin, _ := s.isAdmin(userID)
	isShared := in.IsShared && isAdmin
	return s.repo.UpdateSavedView(id, userID, isAdmin, &model.ERPSavedView{
		Doctype:     strings.TrimSpace(in.Doctype),
		Name:        strings.TrimSpace(in.Name),
		ViewMode:    normalizeSavedViewMode(in.ViewMode),
		FiltersJSON: in.FiltersJSON,
		ColumnsJSON: in.ColumnsJSON,
		IsShared:    isShared,
		IsDefault:   in.IsDefault,
	})
}

func (s *ERPPlatformService) DeleteSavedView(id, userID int64) error {
	isAdmin, _ := s.isAdmin(userID)
	return s.repo.DeleteSavedView(id, userID, isAdmin)
}

func normalizeSavedViewMode(mode string) string {
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case "list", "kanban", "tree", "gantt", "report":
		return strings.ToLower(strings.TrimSpace(mode))
	default:
		return "list"
	}
}

// ============================================================================
// Pure Utility Helpers (Chinese RMB & English Amount-in-Words, Trade Labels)
// ============================================================================

// AmountToChineseRMB formats a monetary amount into standard Chinese financial
// uppercase RMB words (e.g. 12345.67 -> "壹万贰仟叁佰肆拾伍元陆角柒分").
func AmountToChineseRMB(amount float64) string {
	if math.IsNaN(amount) || math.IsInf(amount, 0) {
		return "零元整"
	}
	prefix := ""
	if amount < 0 {
		prefix = "负"
		amount = -amount
	}
	cents := int64(math.Round(amount * 100))
	if cents == 0 {
		return "零元整"
	}
	yuan := cents / 100
	jiao := (cents / 10) % 10
	fen := cents % 10

	digits := []string{"零", "壹", "贰", "叁", "肆", "伍", "陆", "柒", "捌", "玖"}
	units := []string{"", "拾", "佰", "仟"}
	bigUnits := []string{"", "万", "亿", "兆"}

	var intPart string
	if yuan == 0 {
		intPart = "零"
	} else {
		var sections []string
		secIdx := 0
		for yuan > 0 {
			sec := yuan % 10000
			yuan /= 10000
			if sec == 0 {
				if len(sections) > 0 && !strings.HasPrefix(sections[0], "零") {
					sections = append([]string{"零"}, sections...)
				}
			} else {
				var sb strings.Builder
				zeroFlag := false
				d := [4]int64{(sec / 1000) % 10, (sec / 100) % 10, (sec / 10) % 10, sec % 10}
				for i := 0; i < 4; i++ {
					if d[i] == 0 {
						if sb.Len() > 0 {
							zeroFlag = true
						}
					} else {
						if zeroFlag {
							sb.WriteString("零")
							zeroFlag = false
						}
						sb.WriteString(digits[d[i]])
						sb.WriteString(units[3-i])
					}
				}
				if secIdx < len(bigUnits) {
					sb.WriteString(bigUnits[secIdx])
				}
				if sec < 1000 && yuan > 0 {
					sections = append([]string{"零" + sb.String()}, sections...)
				} else {
					sections = append([]string{sb.String()}, sections...)
				}
			}
			secIdx++
		}
		intPart = strings.TrimLeft(strings.Join(sections, ""), "零")
		if intPart == "" {
			intPart = "零"
		}
	}

	var fracPart string
	switch {
	case jiao == 0 && fen == 0:
		fracPart = "整"
	case jiao > 0 && fen == 0:
		fracPart = digits[jiao] + "角整"
	case jiao == 0 && fen > 0:
		fracPart = "零" + digits[fen] + "分"
	default:
		fracPart = digits[jiao] + "角" + digits[fen] + "分"
	}
	return prefix + intPart + "元" + fracPart
}

func AmountToEnglishWords(currency string, amount float64) string {
	cur := strings.ToUpper(strings.TrimSpace(currency))
	if cur == "" {
		cur = "USD"
	}
	if math.IsNaN(amount) || math.IsInf(amount, 0) {
		return cur + " Zero Only"
	}
	neg := ""
	if amount < 0 {
		neg = "Minus "
		amount = -amount
	}
	cents := int64(math.Round(amount * 100))
	whole := cents / 100
	frac := cents % 100
	words := intToEnglishWords(whole)
	if frac > 0 {
		return fmt.Sprintf("%s %s%s and %02d/100 Only", cur, neg, words, frac)
	}
	return fmt.Sprintf("%s %s%s Only", cur, neg, words)
}

func intToEnglishWords(n int64) string {
	if n == 0 {
		return "Zero"
	}
	ones := []string{"", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
		"Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"}
	tens := []string{"", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"}
	scales := []string{"", "Thousand", "Million", "Billion", "Trillion"}

	chunkWords := func(v int64) string {
		parts := make([]string, 0, 3)
		if v >= 100 {
			parts = append(parts, ones[v/100]+" Hundred")
			v %= 100
		}
		if v >= 20 {
			t := tens[v/10]
			if v%10 > 0 {
				t += "-" + ones[v%10]
			}
			parts = append(parts, t)
		} else if v > 0 {
			parts = append(parts, ones[v])
		}
		return strings.Join(parts, " ")
	}

	parts := make([]string, 0, 5)
	scaleIdx := 0
	for n > 0 {
		chunk := n % 1000
		n /= 1000
		if chunk > 0 {
			w := chunkWords(chunk)
			if scaleIdx > 0 && scaleIdx < len(scales) {
				w += " " + scales[scaleIdx]
			}
			parts = append([]string{w}, parts...)
		}
		scaleIdx++
	}
	return strings.Join(parts, " ")
}

func tradeStageChineseLabel(stage string) string {
	switch stage {
	case "inquiry":
		return "客户询盘"
	case "supplier_quote":
		return "供应商询价"
	case "quotation":
		return "对外报价"
	case "purchase":
		return "采购下单"
	case "receiving":
		return "到货入库"
	case "inspection":
		return "质检验货"
	case "packing":
		return "装箱打单"
	case "forwarder":
		return "国内货代"
	case "shipment":
		return "国际物流"
	case "completed":
		return "已完成"
	case "cancelled":
		return "已取消"
	default:
		return stage
	}
}

func tradeStageBadgeTone(stage string) string {
	switch stage {
	case "completed":
		return "success"
	case "cancelled":
		return "danger"
	case "inquiry", "supplier_quote", "quotation":
		return "warning"
	default:
		return "info"
	}
}

func nonEmptyStr(val, fallback string) string {
	if strings.TrimSpace(val) != "" {
		return strings.TrimSpace(val)
	}
	return fallback
}

func erpTruncateRunes(s string, max int) string {
	runes := []rune(strings.TrimSpace(s))
	if len(runes) <= max {
		return string(runes)
	}
	return string(runes[:max]) + "…"
}

func erpMinInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}
