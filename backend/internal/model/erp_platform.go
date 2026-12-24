package model

import (
	"encoding/json"
	"time"
)

// ============================================================================
// Company Modes & Canonical Module Keys
// ============================================================================

const (
	ERPModeForeignTrade   = "foreign_trade"
	ERPModeTrading        = "trading"
	ERPModeManufacturing  = "manufacturing"
	ERPModeProjectService = "project_service"
	ERPModeEnterpriseFull = "enterprise_full"
	ERPModeCustom         = "custom"
)

// Canonical 19 ERP module keys (single source of truth across backend & frontend).
const (
	ERPModuleWorkspace     = "erp_workspace"
	ERPModuleWorkbench     = "workbench"
	ERPModuleTasks         = "tasks"
	ERPModuleChannels      = "channels"
	ERPModuleWhatsApp      = "whatsapp"
	ERPModuleTrade         = "trade"
	ERPModuleCRM           = "crm"
	ERPModuleWMS           = "wms"
	ERPModuleProcurement   = "procurement"
	ERPModuleFinance       = "finance"
	ERPModuleAssets        = "assets"
	ERPModuleManufacturing = "manufacturing"
	ERPModuleQuality       = "quality"
	ERPModuleProjects      = "projects"
	ERPModuleSupport       = "support"
	ERPModuleHR            = "hr"
	ERPModuleMail          = "mail"
	ERPModuleGallery       = "gallery"
	ERPModuleAISummaries   = "ai_summaries"
)

// ============================================================================
// Company Profile & Module Configuration
// ============================================================================

type ERPCompanyBankInfo struct {
	BankName           string `json:"bank_name,omitempty"`
	BankAddress        string `json:"bank_address,omitempty"`
	AccountName        string `json:"account_name,omitempty"`
	AccountNumber      string `json:"account_number,omitempty"`
	SwiftCode          string `json:"swift_code,omitempty"`
	BeneficiaryAddress string `json:"beneficiary_address,omitempty"`
	DefaultNotes       string `json:"default_notes,omitempty"`
}

type ERPCompanyProfile struct {
	ID                  int64              `json:"id"`
	CompanyName         string             `json:"company_name"`
	CompanyNameEN       string             `json:"company_name_en"`
	Abbr                string             `json:"abbr"`
	CompanyMode         string             `json:"company_mode"`
	TaxID               string             `json:"tax_id"`
	LegalRepresentative string             `json:"legal_representative"`
	DefaultCurrency     string             `json:"default_currency"`
	DefaultTaxRate      float64            `json:"default_tax_rate"`
	FiscalYearName      string             `json:"fiscal_year_name"`
	FiscalYearStartMD   string             `json:"fiscal_year_start_md"`
	SettlementStartDay  int                `json:"settlement_start_day"`
	ValuationMethod     string             `json:"valuation_method"`
	CreditLimitPolicy   string             `json:"credit_limit_policy"`
	DefaultWarehouseID  *int64             `json:"default_warehouse_id,omitempty"`
	DefaultIncoterm     string             `json:"default_incoterm"`
	DefaultHomeRoute    string             `json:"default_home_route"`
	LogoAttachmentID    *int64             `json:"logo_attachment_id,omitempty"`
	LogoURL             string             `json:"logo_url,omitempty"`
	Phone               string             `json:"phone"`
	Email               string             `json:"email"`
	Website             string             `json:"website"`
	AddressCN           string             `json:"address_cn"`
	AddressEN           string             `json:"address_en"`
	BankInfo            ERPCompanyBankInfo `json:"bank_info"`
	LetterHeadHTML      string             `json:"letter_head_html"`
	OnboardingState     map[string]any     `json:"onboarding_state"`
	ExtraSettings       map[string]any     `json:"extra_settings"`
	UpdatedBy           *int64             `json:"updated_by,omitempty"`
	CreatedAt           time.Time          `json:"created_at"`
	UpdatedAt           time.Time          `json:"updated_at"`
}

type UpdateERPCompanyProfileRequest struct {
	CompanyName         string              `json:"company_name" binding:"required,max=200"`
	CompanyNameEN       string              `json:"company_name_en"`
	Abbr                string              `json:"abbr"`
	TaxID               string              `json:"tax_id"`
	LegalRepresentative string              `json:"legal_representative"`
	DefaultCurrency     string              `json:"default_currency"`
	DefaultTaxRate      *float64            `json:"default_tax_rate,omitempty"`
	FiscalYearName      string              `json:"fiscal_year_name"`
	FiscalYearStartMD   string              `json:"fiscal_year_start_md"`
	SettlementStartDay  *int                `json:"settlement_start_day,omitempty"`
	ValuationMethod     string              `json:"valuation_method"`
	CreditLimitPolicy   string              `json:"credit_limit_policy"`
	DefaultWarehouseID  *int64              `json:"default_warehouse_id,omitempty"`
	DefaultIncoterm     string              `json:"default_incoterm"`
	DefaultHomeRoute    string              `json:"default_home_route"`
	LogoAttachmentID    *int64              `json:"logo_attachment_id,omitempty"`
	Phone               string              `json:"phone"`
	Email               string              `json:"email"`
	Website             string              `json:"website"`
	AddressCN           string              `json:"address_cn"`
	AddressEN           string              `json:"address_en"`
	BankInfo            *ERPCompanyBankInfo `json:"bank_info,omitempty"`
	LetterHeadHTML      string              `json:"letter_head_html"`
	ExtraSettings       map[string]any      `json:"extra_settings,omitempty"`
}

type ERPModuleConfig struct {
	ModuleKey  string         `json:"module_key"`
	Label      string         `json:"label"`
	ShortLabel string         `json:"short_label"`
	Icon       string         `json:"icon"`
	GroupID    string         `json:"group_id"`
	Route      string         `json:"route"`
	DependsOn  string         `json:"depends_on,omitempty"`
	Enabled    bool           `json:"enabled"`
	SortOrder  int            `json:"sort_order"`
	ConfigJSON map[string]any `json:"config_json"`
	UpdatedBy  *int64         `json:"updated_by,omitempty"`
	UpdatedAt  time.Time      `json:"updated_at"`
}

type UpdateERPModuleRequest struct {
	Enabled    *bool          `json:"enabled,omitempty"`
	ConfigJSON map[string]any `json:"config_json,omitempty"`
}

type ERPModePreset struct {
	Mode        string   `json:"mode"`
	Name        string   `json:"name"`
	Description string   `json:"description"`
	Badge       string   `json:"badge,omitempty"`
	Modules     []string `json:"modules"`
}

type SwitchERPModeRequest struct {
	CompanyMode string          `json:"company_mode" binding:"required"`
	Modules     map[string]bool `json:"modules,omitempty"`
	Preview     bool            `json:"preview,omitempty"`
}

type SwitchERPModeResult struct {
	CompanyMode    string            `json:"company_mode"`
	Preview        bool              `json:"preview"`
	EnabledAdded   []string          `json:"enabled_added"`
	EnabledRemoved []string          `json:"enabled_removed"`
	EnabledModules []string          `json:"enabled_modules"`
	Modules        []ERPModuleConfig `json:"modules"`
}

// ============================================================================
// Effective Permissions & Bootstrap
// ============================================================================

type ERPEffectivePermission struct {
	ModuleKey    string `json:"module_key"`
	Doctype      string `json:"doctype"`
	CanRead      bool   `json:"can_read"`
	CanCreate    bool   `json:"can_create"`
	CanWrite     bool   `json:"can_write"`
	CanDelete    bool   `json:"can_delete"`
	CanSubmit    bool   `json:"can_submit"`
	CanCancel    bool   `json:"can_cancel"`
	CanExport    bool   `json:"can_export"`
	CanPrint     bool   `json:"can_print"`
	OnlyOwn      bool   `json:"only_own"`
	CanViewPrice bool   `json:"can_view_price"`
	CanViewCost  bool   `json:"can_view_cost"`
}

type ERPOnboardingStep struct {
	Key       string `json:"key"`
	Label     string `json:"label"`
	Completed bool   `json:"completed"`
	Href      string `json:"href"`
}

type ERPOnboardingStatus struct {
	Dismissed  bool                `json:"dismissed"`
	DoneCount  int                 `json:"done_count"`
	TotalCount int                 `json:"total_count"`
	Steps      []ERPOnboardingStep `json:"steps"`
}

type ERPBootstrapResponse struct {
	Company              ERPCompanyProfile                 `json:"company"`
	CompanyMode          string                            `json:"company_mode"`
	ModePresets          []ERPModePreset                   `json:"mode_presets"`
	Modules              []ERPModuleConfig                 `json:"modules"`
	EnabledModules       []string                          `json:"enabled_modules"`
	Permissions          map[string]ERPEffectivePermission `json:"permissions"`
	IsAdmin              bool                              `json:"is_admin"`
	IsRealAdmin          bool                              `json:"is_real_admin"`
	Impersonating        bool                              `json:"impersonating"`
	ImpersonationCanEdit bool                              `json:"impersonation_can_edit"`
	DefaultHomeRoute     string                            `json:"default_home_route"`
	Onboarding           ERPOnboardingStatus               `json:"onboarding"`
}

// ============================================================================
// Workspace Summary & Awesomebar Global Search
// ============================================================================

type ERPWorkspaceShortcut struct {
	ID          string `json:"id"`
	Label       string `json:"label"`
	Description string `json:"description,omitempty"`
	ModuleKey   string `json:"module_key"`
	Icon        string `json:"icon"`
	Href        string `json:"href"`
	ActionType  string `json:"action_type"` // new | list | report
}

type ERPWorkspaceNumberCard struct {
	ID             string  `json:"id"`
	Label          string  `json:"label"`
	ModuleKey      string  `json:"module_key"`
	Value          float64 `json:"value"`
	FormattedValue string  `json:"formatted_value"`
	Unit           string  `json:"unit,omitempty"`
	Tone           string  `json:"tone"` // default | info | success | warning | danger
	Href           string  `json:"href"`
	Icon           string  `json:"icon,omitempty"`
}

type ERPWorkspaceQuickItem struct {
	ID         string     `json:"id"`
	ListKey    string     `json:"list_key"` // approvals | alerts | recent
	Title      string     `json:"title"`
	Subtitle   string     `json:"subtitle,omitempty"`
	Badge      string     `json:"badge,omitempty"`
	BadgeTone  string     `json:"badge_tone,omitempty"`
	AmountText string     `json:"amount_text,omitempty"`
	ModuleKey  string     `json:"module_key"`
	Href       string     `json:"href"`
	CreatedAt  *time.Time `json:"created_at,omitempty"`
}

type ERPWorkspaceModuleLink struct {
	Label string `json:"label"`
	Href  string `json:"href"`
}

type ERPWorkspaceModuleCard struct {
	ModuleKey   string                   `json:"module_key"`
	Label       string                   `json:"label"`
	ShortLabel  string                   `json:"short_label"`
	GroupID     string                   `json:"group_id"`
	Icon        string                   `json:"icon"`
	Href        string                   `json:"href"`
	Description string                   `json:"description"`
	Links       []ERPWorkspaceModuleLink `json:"links"`
}

type ERPWorkspaceSummaryResponse struct {
	CompanyMode          string                   `json:"company_mode"`
	CompanyName          string                   `json:"company_name"`
	Onboarding           ERPOnboardingStatus      `json:"onboarding"`
	Shortcuts            []ERPWorkspaceShortcut   `json:"shortcuts"`
	NumberCards          []ERPWorkspaceNumberCard `json:"number_cards"`
	PendingApprovalsList []ERPWorkspaceQuickItem  `json:"pending_approvals_list"`
	AlertsList           []ERPWorkspaceQuickItem  `json:"alerts_list"`
	QuickItems           []ERPWorkspaceQuickItem  `json:"quick_items"`
	ModuleCards          []ERPWorkspaceModuleCard `json:"module_cards"`
}

type ERPSearchItem struct {
	ID        string `json:"id"`
	Doctype   string `json:"doctype"`
	Title     string `json:"title"`
	Subtitle  string `json:"subtitle,omitempty"`
	Badge     string `json:"badge,omitempty"`
	BadgeTone string `json:"badge_tone,omitempty"`
	ModuleKey string `json:"module_key"`
	Href      string `json:"href"`
}

type ERPSearchGroup struct {
	Category  string          `json:"category"`
	Label     string          `json:"label"`
	ModuleKey string          `json:"module_key"`
	Items     []ERPSearchItem `json:"items"`
}

type ERPSearchResponse struct {
	Query  string           `json:"query"`
	Groups []ERPSearchGroup `json:"groups"`
	Total  int              `json:"total"`
}

// ============================================================================
// Setup Masters (UOM, Currency Rate, Territory, Branch, Terms, Departments)
// ============================================================================

type ERPUOM struct {
	ID                int64     `json:"id"`
	Code              string    `json:"code"`
	Name              string    `json:"name"`
	Category          string    `json:"category"`
	MustBeWholeNumber bool      `json:"must_be_whole_number"`
	Enabled           bool      `json:"enabled"`
	CreatedAt         time.Time `json:"created_at"`
}

type ERPUOMInput struct {
	Code              string `json:"code" binding:"required,max=24"`
	Name              string `json:"name" binding:"required,max=64"`
	Category          string `json:"category"`
	MustBeWholeNumber bool   `json:"must_be_whole_number"`
	Enabled           *bool  `json:"enabled,omitempty"`
}

type ERPUOMConversion struct {
	ID      int64   `json:"id"`
	FromUOM string  `json:"from_uom"`
	ToUOM   string  `json:"to_uom"`
	Factor  float64 `json:"factor"`
}

type ERPUOMConversionInput struct {
	FromUOM string  `json:"from_uom" binding:"required,max=24"`
	ToUOM   string  `json:"to_uom" binding:"required,max=24"`
	Factor  float64 `json:"factor" binding:"required,gt=0"`
}

type ERPUOMListResponse struct {
	UOMs        []ERPUOM           `json:"uoms"`
	Conversions []ERPUOMConversion `json:"conversions"`
}

type ERPCurrencyRate struct {
	ID            int64     `json:"id"`
	FromCurrency  string    `json:"from_currency"`
	ToCurrency    string    `json:"to_currency"`
	Rate          float64   `json:"rate"`
	EffectiveDate string    `json:"effective_date"`
	ForBuying     bool      `json:"for_buying"`
	ForSelling    bool      `json:"for_selling"`
	Notes         string    `json:"notes"`
	CreatedBy     *int64    `json:"created_by,omitempty"`
	CreatedAt     time.Time `json:"created_at"`
}

type ERPCurrencyRateInput struct {
	FromCurrency  string  `json:"from_currency" binding:"required,max=12"`
	ToCurrency    string  `json:"to_currency"`
	Rate          float64 `json:"rate" binding:"required,gt=0"`
	EffectiveDate string  `json:"effective_date"`
	ForBuying     *bool   `json:"for_buying,omitempty"`
	ForSelling    *bool   `json:"for_selling,omitempty"`
	Notes         string  `json:"notes"`
}

type ERPTerritory struct {
	ID        int64     `json:"id"`
	Name      string    `json:"name"`
	ParentID  *int64    `json:"parent_id,omitempty"`
	IsGroup   bool      `json:"is_group"`
	SortOrder int       `json:"sort_order"`
	CreatedAt time.Time `json:"created_at"`
}

type ERPTerritoryInput struct {
	Name      string `json:"name" binding:"required,max=100"`
	ParentID  *int64 `json:"parent_id,omitempty"`
	IsGroup   bool   `json:"is_group"`
	SortOrder int    `json:"sort_order"`
}

type ERPBranch struct {
	ID          int64     `json:"id"`
	Code        string    `json:"code"`
	Name        string    `json:"name"`
	Address     string    `json:"address"`
	Phone       string    `json:"phone"`
	ManagerID   *int64    `json:"manager_id,omitempty"`
	ManagerName string    `json:"manager_name,omitempty"`
	Enabled     bool      `json:"enabled"`
	CreatedAt   time.Time `json:"created_at"`
}

type ERPBranchInput struct {
	Code      string `json:"code" binding:"required,max=32"`
	Name      string `json:"name" binding:"required,max=120"`
	Address   string `json:"address"`
	Phone     string `json:"phone"`
	ManagerID *int64 `json:"manager_id,omitempty"`
	Enabled   *bool  `json:"enabled,omitempty"`
}

type ERPTermsTemplate struct {
	ID        int64     `json:"id"`
	Title     string    `json:"title"`
	Scope     string    `json:"scope"`
	Content   string    `json:"content"`
	IsDefault bool      `json:"is_default"`
	Enabled   bool      `json:"enabled"`
	CreatedBy *int64    `json:"created_by,omitempty"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

type ERPTermsTemplateInput struct {
	Title     string `json:"title" binding:"required,max=160"`
	Scope     string `json:"scope"`
	Content   string `json:"content"`
	IsDefault bool   `json:"is_default"`
	Enabled   *bool  `json:"enabled,omitempty"`
}

type ERPDepartmentNode struct {
	ID            int64               `json:"id"`
	Code          string              `json:"code"`
	Name          string              `json:"name"`
	Description   string              `json:"description"`
	ParentID      *int64              `json:"parent_id,omitempty"`
	ManagerUserID *int64              `json:"manager_user_id,omitempty"`
	ManagerName   string              `json:"manager_name,omitempty"`
	SortOrder     int                 `json:"sort_order"`
	MemberIDs     []int64             `json:"member_ids"`
	MemberCount   int                 `json:"member_count"`
	Children      []ERPDepartmentNode `json:"children,omitempty"`
	CreatedAt     time.Time           `json:"created_at"`
	UpdatedAt     time.Time           `json:"updated_at"`
}

type ERPDepartmentInput struct {
	Name          string `json:"name" binding:"required,max=120"`
	Description   string `json:"description"`
	Code          string `json:"code"`
	ParentID      *int64 `json:"parent_id,omitempty"`
	ManagerUserID *int64 `json:"manager_user_id,omitempty"`
	SortOrder     int    `json:"sort_order"`
}

// ============================================================================
// Naming Series & Custom Fields
// ============================================================================

type ERPNamingSeries struct {
	Doctype     string    `json:"doctype"`
	Label       string    `json:"label"`
	Pattern     string    `json:"pattern"`
	ResetPeriod string    `json:"reset_period"` // never | yearly | monthly
	Padding     int       `json:"padding"`
	SampleNo    string    `json:"sample_no,omitempty"`
	UpdatedBy   *int64    `json:"updated_by,omitempty"`
	UpdatedAt   time.Time `json:"updated_at"`
}

type UpdateERPNamingSeriesRequest struct {
	Doctype     string `json:"doctype"`
	Label       string `json:"label"`
	Pattern     string `json:"pattern" binding:"required,max=80"`
	ResetPeriod string `json:"reset_period"`
	Padding     int    `json:"padding"`
}

type ERPNamingPreviewRequest struct {
	Pattern     string `json:"pattern" binding:"required,max=80"`
	ResetPeriod string `json:"reset_period"`
	Padding     int    `json:"padding"`
	Seq         int64  `json:"seq"`
}

type ERPNamingPreviewResponse struct {
	SampleNo  string `json:"sample_no"`
	PeriodKey string `json:"period_key"`
}

type ERPCustomField struct {
	ID           int64     `json:"id"`
	Doctype      string    `json:"doctype"`
	FieldKey     string    `json:"field_key"`
	Label        string    `json:"label"`
	FieldType    string    `json:"field_type"`
	Options      []string  `json:"options"`
	DefaultValue string    `json:"default_value"`
	Placeholder  string    `json:"placeholder"`
	IsRequired   bool      `json:"is_required"`
	ShowInList   bool      `json:"show_in_list"`
	ShowInPrint  bool      `json:"show_in_print"`
	SortOrder    int       `json:"sort_order"`
	Enabled      bool      `json:"enabled"`
	CreatedBy    *int64    `json:"created_by,omitempty"`
	CreatedAt    time.Time `json:"created_at"`
	UpdatedAt    time.Time `json:"updated_at"`
}

type ERPCustomFieldInput struct {
	Doctype      string   `json:"doctype" binding:"required,max=48"`
	FieldKey     string   `json:"field_key" binding:"required,max=48"`
	Label        string   `json:"label" binding:"required,max=80"`
	FieldType    string   `json:"field_type" binding:"required"`
	Options      []string `json:"options"`
	DefaultValue string   `json:"default_value"`
	Placeholder  string   `json:"placeholder"`
	IsRequired   bool     `json:"is_required"`
	ShowInList   bool     `json:"show_in_list"`
	ShowInPrint  *bool    `json:"show_in_print,omitempty"`
	SortOrder    int      `json:"sort_order"`
	Enabled      *bool    `json:"enabled,omitempty"`
}

// ============================================================================
// Document Links & Activity Timeline
// ============================================================================

type ERPDocumentLink struct {
	ID            int64     `json:"id"`
	SourceDoctype string    `json:"source_doctype"`
	SourceID      int64     `json:"source_id"`
	SourceNo      string    `json:"source_no"`
	TargetDoctype string    `json:"target_doctype"`
	TargetID      int64     `json:"target_id"`
	TargetNo      string    `json:"target_no"`
	LinkType      string    `json:"link_type"`
	Direction     string    `json:"direction,omitempty"` // upstream | downstream
	PeerDoctype   string    `json:"peer_doctype,omitempty"`
	PeerID        int64     `json:"peer_id,omitempty"`
	PeerNo        string    `json:"peer_no,omitempty"`
	PeerModuleKey string    `json:"peer_module_key,omitempty"`
	PeerLabel     string    `json:"peer_label,omitempty"`
	PeerHref      string    `json:"peer_href,omitempty"`
	CreatedBy     *int64    `json:"created_by,omitempty"`
	CreatedAt     time.Time `json:"created_at"`
}

type ERPDocumentLinkInput struct {
	SourceDoctype string `json:"source_doctype" binding:"required,max=48"`
	SourceID      int64  `json:"source_id" binding:"required,gt=0"`
	SourceNo      string `json:"source_no"`
	TargetDoctype string `json:"target_doctype" binding:"required,max=48"`
	TargetID      int64  `json:"target_id" binding:"required,gt=0"`
	TargetNo      string `json:"target_no"`
	LinkType      string `json:"link_type"`
	CreatedBy     *int64 `json:"created_by,omitempty"`
}

type ERPDocumentLinkGroup struct {
	Doctype   string            `json:"doctype"`
	Label     string            `json:"label"`
	ModuleKey string            `json:"module_key"`
	Direction string            `json:"direction"`
	Count     int               `json:"count"`
	CreateURL string            `json:"create_url,omitempty"`
	Items     []ERPDocumentLink `json:"items"`
}

type ERPDocumentLinksResponse struct {
	Doctype string                 `json:"doctype"`
	DocID   int64                  `json:"doc_id"`
	Groups  []ERPDocumentLinkGroup `json:"groups"`
	Links   []ERPDocumentLink      `json:"links"`
}

type ERPActivityFieldDiff struct {
	Field string `json:"field"`
	Label string `json:"label"`
	Old   any    `json:"old,omitempty"`
	New   any    `json:"new,omitempty"`
}

type ERPDocumentActivity struct {
	ID               int64                  `json:"id"`
	Doctype          string                 `json:"doctype"`
	DocID            int64                  `json:"doc_id"`
	ActivityType     string                 `json:"activity_type"`
	Content          string                 `json:"content"`
	Diff             []ERPActivityFieldDiff `json:"diff"`
	MentionedUserIDs []int64                `json:"mentioned_user_ids"`
	AttachmentIDs    []int64                `json:"attachment_ids"`
	ActorUserID      *int64                 `json:"actor_user_id,omitempty"`
	ActorName        string                 `json:"actor_name,omitempty"`
	RealActorUserID  *int64                 `json:"real_actor_user_id,omitempty"`
	RealActorName    string                 `json:"real_actor_name,omitempty"`
	CreatedAt        time.Time              `json:"created_at"`
}

type ERPDocumentActivityInput struct {
	Doctype          string                 `json:"doctype" binding:"required,max=48"`
	DocID            int64                  `json:"doc_id" binding:"required,gt=0"`
	DocNo            string                 `json:"doc_no,omitempty"`
	DocHref          string                 `json:"doc_href,omitempty"`
	ActivityType     string                 `json:"activity_type"`
	Content          string                 `json:"content"`
	Diff             []ERPActivityFieldDiff `json:"diff,omitempty"`
	MentionedUserIDs []int64                `json:"mentioned_user_ids,omitempty"`
	AttachmentIDs    []int64                `json:"attachment_ids,omitempty"`
	ActorUserID      int64                  `json:"-"`
	RealActorUserID  int64                  `json:"-"`
}

// ============================================================================
// Enterprise Visual Approval Workflow Engine
// ============================================================================

type ERPWorkflowCondition struct {
	Field string `json:"field"`
	Op    string `json:"op"` // eq | neq | gt | gte | lt | lte | contains | in | is_empty | not_empty
	Value any    `json:"value,omitempty"`
}

type ERPWorkflowStep struct {
	StepNo       int      `json:"step_no"`
	Name         string   `json:"name"`
	ApproverType string   `json:"approver_type"` // user | role | department_manager | admin
	ApproverIDs  []int64  `json:"approver_ids,omitempty"`
	RoleCodes    []string `json:"role_codes,omitempty"`
	Mode         string   `json:"mode"` // any | all
	TimeoutHours int      `json:"timeout_hours,omitempty"`
}

type ERPWorkflowDefinition struct {
	ID              int64                  `json:"id"`
	Name            string                 `json:"name"`
	Doctype         string                 `json:"doctype"`
	Description     string                 `json:"description"`
	Priority        int                    `json:"priority"`
	ConditionLogic  string                 `json:"condition_logic"` // all | any
	Conditions      []ERPWorkflowCondition `json:"conditions"`
	Steps           []ERPWorkflowStep      `json:"steps"`
	OnApproveAction string                 `json:"on_approve_action"` // auto_submit | notify_only
	OnRejectAction  string                 `json:"on_reject_action"`  // return_to_draft | cancel
	Enabled         bool                   `json:"enabled"`
	CreatedBy       *int64                 `json:"created_by,omitempty"`
	CreatedAt       time.Time              `json:"created_at"`
	UpdatedAt       time.Time              `json:"updated_at"`
}

type ERPWorkflowDefinitionInput struct {
	Name            string                 `json:"name" binding:"required,max=120"`
	Doctype         string                 `json:"doctype" binding:"required,max=48"`
	Description     string                 `json:"description"`
	Priority        int                    `json:"priority"`
	ConditionLogic  string                 `json:"condition_logic"`
	Conditions      []ERPWorkflowCondition `json:"conditions"`
	Steps           []ERPWorkflowStep      `json:"steps" binding:"required,min=1"`
	OnApproveAction string                 `json:"on_approve_action"`
	OnRejectAction  string                 `json:"on_reject_action"`
	Enabled         *bool                  `json:"enabled,omitempty"`
}

type ERPWorkflowInstance struct {
	ID              int64             `json:"id"`
	DefinitionID    *int64            `json:"definition_id,omitempty"`
	DefinitionName  string            `json:"definition_name"`
	Doctype         string            `json:"doctype"`
	DocID           int64             `json:"doc_id"`
	DocNo           string            `json:"doc_no"`
	DocTitle        string            `json:"doc_title"`
	DocAmount       *float64          `json:"doc_amount,omitempty"`
	DocCurrency     string            `json:"doc_currency"`
	Status          string            `json:"status"` // pending | approved | rejected | cancelled
	CurrentStep     int               `json:"current_step"`
	StepsSnapshot   []ERPWorkflowStep `json:"steps_snapshot"`
	SubmittedBy     *int64            `json:"submitted_by,omitempty"`
	SubmittedByName string            `json:"submitted_by_name,omitempty"`
	StartedAt       time.Time         `json:"started_at"`
	FinishedAt      *time.Time        `json:"finished_at,omitempty"`
	Tasks           []ERPWorkflowTask `json:"tasks,omitempty"`
}

type ERPWorkflowTask struct {
	ID              int64      `json:"id"`
	InstanceID      int64      `json:"instance_id"`
	StepNo          int        `json:"step_no"`
	StepName        string     `json:"step_name"`
	AssigneeUserID  int64      `json:"assignee_user_id"`
	AssigneeName    string     `json:"assignee_name,omitempty"`
	Status          string     `json:"status"` // pending | approved | rejected | skipped
	Comment         string     `json:"comment"`
	DecidedAt       *time.Time `json:"decided_at,omitempty"`
	RealDeciderID   *int64     `json:"real_decider_id,omitempty"`
	CreatedAt       time.Time  `json:"created_at"`
	DefinitionName  string     `json:"definition_name,omitempty"`
	Doctype         string     `json:"doctype,omitempty"`
	DoctypeLabel    string     `json:"doctype_label,omitempty"`
	DocID           int64      `json:"doc_id,omitempty"`
	DocNo           string     `json:"doc_no,omitempty"`
	DocTitle        string     `json:"doc_title,omitempty"`
	DocAmount       *float64   `json:"doc_amount,omitempty"`
	DocCurrency     string     `json:"doc_currency,omitempty"`
	InstanceStatus  string     `json:"instance_status,omitempty"`
	CurrentStep     int        `json:"current_step,omitempty"`
	TotalSteps      int        `json:"total_steps,omitempty"`
	SubmittedBy     *int64     `json:"submitted_by,omitempty"`
	SubmittedByName string     `json:"submitted_by_name,omitempty"`
	Href            string     `json:"href,omitempty"`
}

type ERPWorkflowDecisionInput struct {
	Decision string `json:"decision" binding:"required,oneof=approve reject"`
	Comment  string `json:"comment" binding:"omitempty,max=1000"`
}

type ERPWorkflowEvalInput struct {
	Doctype      string         `json:"doctype"`
	DocID        int64          `json:"doc_id"`
	DocNo        string         `json:"doc_no"`
	DocTitle     string         `json:"doc_title"`
	DocAmount    *float64       `json:"doc_amount,omitempty"`
	DocCurrency  string         `json:"doc_currency,omitempty"`
	DepartmentID *int64         `json:"department_id,omitempty"`
	SubmittedBy  int64          `json:"submitted_by"`
	Snapshot     map[string]any `json:"snapshot"`
}

type ERPWorkflowEvalResult struct {
	RequiresApproval bool   `json:"requires_approval"`
	InstanceID       int64  `json:"instance_id,omitempty"`
	DefinitionName   string `json:"definition_name,omitempty"`
	CurrentStep      int    `json:"current_step,omitempty"`
	AssigneeIDs      []int64 `json:"assignee_ids,omitempty"`
}

// ============================================================================
// Enterprise Print Templates
// ============================================================================

type ERPPrintTemplate struct {
	ID          int64          `json:"id"`
	Doctype     string         `json:"doctype"`
	Name        string         `json:"name"`
	LayoutStyle string         `json:"layout_style"` // modern | classic | with_images | compact
	PaperSize   string         `json:"paper_size"`   // A4 | Letter | A5 | Thermal4x6
	AccentColor string         `json:"accent_color"`
	ConfigJSON  map[string]any `json:"config_json"`
	HeaderHTML  string         `json:"header_html"`
	FooterHTML  string         `json:"footer_html"`
	IsDefault   bool           `json:"is_default"`
	Enabled     bool           `json:"enabled"`
	CreatedBy   *int64         `json:"created_by,omitempty"`
	CreatedAt   time.Time      `json:"created_at"`
	UpdatedAt   time.Time      `json:"updated_at"`
}

type ERPPrintTemplateInput struct {
	Doctype     string         `json:"doctype" binding:"required,max=48"`
	Name        string         `json:"name" binding:"required,max=100"`
	LayoutStyle string         `json:"layout_style"`
	PaperSize   string         `json:"paper_size"`
	AccentColor string         `json:"accent_color"`
	ConfigJSON  map[string]any `json:"config_json"`
	HeaderHTML  string         `json:"header_html"`
	FooterHTML  string         `json:"footer_html"`
	IsDefault   bool           `json:"is_default"`
	Enabled     *bool          `json:"enabled,omitempty"`
}

type ERPPrintRenderRequest struct {
	TemplateID *int64         `json:"template_id,omitempty"`
	Doctype    string         `json:"doctype" binding:"required"`
	ModuleKey  string         `json:"module_key,omitempty"`
	DocNo      string         `json:"doc_no,omitempty"`
	Title      string         `json:"title,omitempty"`
	Currency   string         `json:"currency,omitempty"`
	Amount     float64        `json:"amount,omitempty"`
	TermsID    *int64         `json:"terms_id,omitempty"`
	Variables  map[string]any `json:"variables,omitempty"`
}

type ERPPrintRenderResponse struct {
	Template         ERPPrintTemplate  `json:"template"`
	Company          ERPCompanyProfile `json:"company"`
	TermsRendered    string            `json:"terms_rendered"`
	AmountInWordsCN  string            `json:"amount_in_words_cn"`
	AmountInWordsEN  string            `json:"amount_in_words_en"`
	CanViewPrice     bool              `json:"can_view_price"`
	CanViewCost      bool              `json:"can_view_cost"`
	MissingCompany   []string          `json:"missing_company"`
	RenderedAt       time.Time         `json:"rendered_at"`
}

// ============================================================================
// Role Permissions Matrix & Saved Views
// ============================================================================

type ERPRolePermission struct {
	ID           int64     `json:"id"`
	RoleID       int64     `json:"role_id"`
	RoleCode     string    `json:"role_code,omitempty"`
	RoleName     string    `json:"role_name,omitempty"`
	ModuleKey    string    `json:"module_key"`
	Doctype      string    `json:"doctype"`
	CanRead      bool      `json:"can_read"`
	CanCreate    bool      `json:"can_create"`
	CanWrite     bool      `json:"can_write"`
	CanDelete    bool      `json:"can_delete"`
	CanSubmit    bool      `json:"can_submit"`
	CanCancel    bool      `json:"can_cancel"`
	CanExport    bool      `json:"can_export"`
	CanPrint     bool      `json:"can_print"`
	OnlyOwn      bool      `json:"only_own"`
	CanViewPrice bool      `json:"can_view_price"`
	CanViewCost  bool      `json:"can_view_cost"`
	UpdatedAt    time.Time `json:"updated_at"`
}

type ERPRolePermissionInput struct {
	RoleID       int64  `json:"role_id" binding:"required,gt=0"`
	ModuleKey    string `json:"module_key" binding:"required,max=48"`
	Doctype      string `json:"doctype"`
	CanRead      bool   `json:"can_read"`
	CanCreate    bool   `json:"can_create"`
	CanWrite     bool   `json:"can_write"`
	CanDelete    bool   `json:"can_delete"`
	CanSubmit    bool   `json:"can_submit"`
	CanCancel    bool   `json:"can_cancel"`
	CanExport    bool   `json:"can_export"`
	CanPrint     bool   `json:"can_print"`
	OnlyOwn      bool   `json:"only_own"`
	CanViewPrice bool   `json:"can_view_price"`
	CanViewCost  bool   `json:"can_view_cost"`
}

type UpdateERPRolePermissionsRequest struct {
	Permissions []ERPRolePermissionInput `json:"permissions" binding:"required"`
}

type ERPRolePermissionMatrixResponse struct {
	Roles       []Role              `json:"roles"`
	Modules     []ERPModuleConfig   `json:"modules"`
	Permissions []ERPRolePermission `json:"permissions"`
}

type ERPSavedView struct {
	ID          int64           `json:"id"`
	Doctype     string          `json:"doctype"`
	Name        string          `json:"name"`
	ViewMode    string          `json:"view_mode"`
	FiltersJSON json.RawMessage `json:"filters_json"`
	ColumnsJSON json.RawMessage `json:"columns_json"`
	IsShared    bool            `json:"is_shared"`
	IsDefault   bool            `json:"is_default"`
	OwnerID     int64           `json:"owner_id"`
	OwnerName   string          `json:"owner_name,omitempty"`
	CreatedAt   time.Time       `json:"created_at"`
	UpdatedAt   time.Time       `json:"updated_at"`
}

type ERPSavedViewInput struct {
	Doctype     string          `json:"doctype" binding:"required,max=48"`
	Name        string          `json:"name" binding:"required,max=80"`
	ViewMode    string          `json:"view_mode"`
	FiltersJSON json.RawMessage `json:"filters_json"`
	ColumnsJSON json.RawMessage `json:"columns_json"`
	IsShared    bool            `json:"is_shared"`
	IsDefault   bool            `json:"is_default"`
}

// ============================================================================
// Shared Cross-Module Contract DTOs (Wave 2 WMS / Finance / CRM / Mfg / Ops)
// ============================================================================

type ERPNotificationInput struct {
	NotificationType string         `json:"notification_type"`
	Title            string         `json:"title"`
	Content          string         `json:"content"`
	LinkURL          string         `json:"link_url"`
	EntityType       string         `json:"entity_type"`
	EntityID         *int64         `json:"entity_id,omitempty"`
	Metadata         map[string]any `json:"metadata,omitempty"`
}

type WMSStockMoveRequest struct {
	PostingAt     time.Time `json:"posting_at"`
	VoucherType   string    `json:"voucher_type"`
	VoucherID     int64     `json:"voucher_id"`
	VoucherNo     string    `json:"voucher_no"`
	ItemID        int64     `json:"item_id"`
	WarehouseID   int64     `json:"warehouse_id"`
	QtyDelta      float64   `json:"qty_delta"`
	IncomingRate  float64   `json:"incoming_rate"`
	BatchNo       string    `json:"batch_no,omitempty"`
	SerialNos     []string  `json:"serial_nos,omitempty"`
	AllowNegative bool      `json:"allow_negative,omitempty"`
	ProjectID     *int64    `json:"project_id,omitempty"`
	CostCenterID  *int64    `json:"cost_center_id,omitempty"`
	ActorID       int64     `json:"actor_id"`
	Notes         string    `json:"notes,omitempty"`
}

type WMSStockMoveResult struct {
	LedgerID       int64   `json:"ledger_id"`
	ItemID         int64   `json:"item_id"`
	WarehouseID    int64   `json:"warehouse_id"`
	QtyAfter       float64 `json:"qty_after"`
	ValuationRate  float64 `json:"valuation_rate"`
	StockValue     float64 `json:"stock_value"`
	StockValueDiff float64 `json:"stock_value_diff"`
}

type WMSBinSummary struct {
	ItemID                 int64   `json:"item_id"`
	WarehouseID            int64   `json:"warehouse_id"`
	ActualQty              float64 `json:"actual_qty"`
	OrderedQty             float64 `json:"ordered_qty"`
	IndentedQty            float64 `json:"indented_qty"`
	PlannedQty             float64 `json:"planned_qty"`
	ReservedQty            float64 `json:"reserved_qty"`
	ReservedForProduction  float64 `json:"reserved_for_production"`
	ReservedForSubcontract float64 `json:"reserved_for_subcontract"`
	ProjectedQty           float64 `json:"projected_qty"`
	ValuationRate          float64 `json:"valuation_rate"`
	StockValue             float64 `json:"stock_value"`
}

type ERPJournalLineInput struct {
	AccountID    int64   `json:"account_id"`
	AccountCode  string  `json:"account_code,omitempty"`
	CostCenterID *int64  `json:"cost_center_id,omitempty"`
	ProjectID    *int64  `json:"project_id,omitempty"`
	PartyType    string  `json:"party_type,omitempty"`
	PartyID      *int64  `json:"party_id,omitempty"`
	Currency     string  `json:"currency,omitempty"`
	ExchangeRate float64 `json:"exchange_rate,omitempty"`
	Debit        float64 `json:"debit"`
	Credit       float64 `json:"credit"`
	DebitBase    float64 `json:"debit_base,omitempty"`
	CreditBase   float64 `json:"credit_base,omitempty"`
	Remarks      string  `json:"remarks,omitempty"`
}

type ERPJournalPostRequest struct {
	PostingDate  time.Time             `json:"posting_date"`
	VoucherType  string                `json:"voucher_type"`
	RefDoctype   string                `json:"ref_doctype,omitempty"`
	RefID        *int64                `json:"ref_id,omitempty"`
	RefNo        string                `json:"ref_no,omitempty"`
	Currency     string                `json:"currency,omitempty"`
	ExchangeRate float64               `json:"exchange_rate,omitempty"`
	Remarks      string                `json:"remarks"`
	Lines        []ERPJournalLineInput `json:"lines"`
	ActorID      int64                 `json:"actor_id"`
	AutoSubmit   bool                  `json:"auto_submit"`
}
