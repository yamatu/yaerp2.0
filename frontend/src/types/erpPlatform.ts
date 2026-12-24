import type { ApiResponse, PageData, Role } from '@/types'

/**
 * Authoritative Company Modes for YaERP 2.0 Modular Enterprise Platform.
 * Default mode for existing deployments is `foreign_trade`.
 */
export type CompanyMode =
  | 'foreign_trade'
  | 'trading'
  | 'manufacturing'
  | 'project_service'
  | 'enterprise_full'
  | 'custom'

/**
 * Authoritative 19 module keys shared across frontend and backend (Migration 087+).
 */
export type ErpModuleKey =
  | 'erp_workspace'
  | 'workbench'
  | 'tasks'
  | 'channels'
  | 'whatsapp'
  | 'trade'
  | 'crm'
  | 'wms'
  | 'procurement'
  | 'finance'
  | 'assets'
  | 'manufacturing'
  | 'quality'
  | 'projects'
  | 'support'
  | 'hr'
  | 'mail'
  | 'gallery'
  | 'ai_summaries'

export type ErpNavGroupId =
  | 'workspace'
  | 'sales_crm'
  | 'supply_chain'
  | 'production'
  | 'finance_ops'
  | 'service_hr'
  | 'mail_assets'

export type ErpDocStatus =
  | 'draft'
  | 'pending_approval'
  | 'submitted'
  | 'cancelled'
  | 'amended'

export type ErpValuationMethod = 'moving_average' | 'fifo'
export type ErpCreditLimitPolicy = 'warn' | 'approval' | 'block'

export type ErpApiResponse<T = unknown> = ApiResponse<T> & {
  error_code?: string
  module_key?: string
}

export interface ErpCompanyBankInfo {
  bank_name?: string
  bank_address?: string
  account_name?: string
  account_number?: string
  swift_code?: string
  beneficiary_address?: string
  default_notes?: string
  [key: string]: unknown
}

export interface ErpOnboardingStep {
  key: string
  label: string
  completed: boolean
  href: string
}

export interface ErpOnboardingStatus {
  dismissed: boolean
  done_count: number
  total_count: number
  steps: ErpOnboardingStep[]
}

export interface ErpCompanyProfile {
  id: number
  company_name: string
  company_name_en: string
  abbr: string
  company_mode: CompanyMode
  tax_id: string
  legal_representative: string
  default_currency: string
  default_tax_rate: number
  fiscal_year_name: string
  fiscal_year_start_md: string
  settlement_start_day: number
  valuation_method: ErpValuationMethod
  credit_limit_policy: ErpCreditLimitPolicy
  default_warehouse_id?: number | null
  default_incoterm: string
  default_home_route: string
  logo_attachment_id?: number | null
  logo_url?: string
  phone: string
  email: string
  website: string
  address_cn: string
  address_en: string
  bank_info: ErpCompanyBankInfo
  letter_head_html: string
  onboarding_state: Record<string, unknown>
  extra_settings: Record<string, unknown>
  updated_by?: number | null
  created_at?: string
  updated_at?: string
}

export interface ErpModuleConfig {
  module_key: ErpModuleKey | string
  label: string
  short_label?: string
  icon?: string
  group_id: ErpNavGroupId | string
  route?: string
  depends_on?: string
  enabled: boolean
  sort_order: number
  config_json: Record<string, unknown>
  updated_by?: number | null
  updated_at?: string
}

export interface ErpModePresetDTO {
  mode: CompanyMode
  name: string
  description: string
  badge?: string
  modules: string[]
}

export interface SwitchErpModeResult {
  company_mode: CompanyMode
  preview: boolean
  enabled_added: string[]
  enabled_removed: string[]
  enabled_modules: string[]
  modules: ErpModuleConfig[]
}

export interface ErpEffectivePermission {
  module_key: string
  doctype: string
  can_read: boolean
  can_create: boolean
  can_write: boolean
  can_delete: boolean
  can_submit: boolean
  can_cancel: boolean
  can_export: boolean
  can_print: boolean
  only_own: boolean
  can_view_price: boolean
  can_view_cost: boolean
}

export type ErpPermissionAction =
  | 'read'
  | 'create'
  | 'write'
  | 'delete'
  | 'submit'
  | 'cancel'
  | 'export'
  | 'print'
  | 'view_price'
  | 'view_cost'

export interface ErpBootstrapData {
  company: ErpCompanyProfile
  company_mode: CompanyMode
  mode_presets?: ErpModePresetDTO[]
  modules: ErpModuleConfig[]
  enabled_modules: string[]
  permissions: Record<string, ErpEffectivePermission>
  is_admin: boolean
  is_real_admin?: boolean
  impersonating?: boolean
  impersonation_can_edit?: boolean
  default_home_route?: string
  onboarding?: ErpOnboardingStatus
}

/* ------------------------------------------------------------------ */
/* Workspace Home (/erp)                                               */
/* ------------------------------------------------------------------ */

export type ErpSemanticTone = 'slate' | 'sky' | 'indigo' | 'emerald' | 'amber' | 'rose' | 'violet'

export interface ErpWorkspaceShortcut {
  id: string
  label: string
  description?: string
  module_key: string
  icon?: string
  href: string
  action_type?: 'new' | 'create' | 'list' | 'report'
}

export interface ErpWorkspaceNumberCard {
  id: string
  label: string
  module_key: string
  value: number
  formatted_value?: string
  unit?: string
  tone?: 'default' | 'info' | 'success' | 'warning' | 'danger' | ErpSemanticTone
  href?: string
  icon?: string
}

export interface ErpWorkspaceQuickItem {
  id: string
  list_key?: 'approvals' | 'alerts' | 'recent'
  title: string
  subtitle?: string
  badge?: string
  badge_tone?: string
  amount_text?: string
  module_key: string
  href: string
  created_at?: string
}

export interface ErpWorkspaceModuleLink {
  label: string
  href: string
}

export interface ErpWorkspaceModuleCard {
  module_key: string
  label: string
  short_label: string
  group_id: string
  icon: string
  href: string
  description: string
  links: ErpWorkspaceModuleLink[]
}

export interface ErpWorkspaceSummary {
  company_mode: CompanyMode
  company_name: string
  onboarding?: ErpOnboardingStatus
  shortcuts: ErpWorkspaceShortcut[]
  number_cards: ErpWorkspaceNumberCard[]
  pending_approvals_list: ErpWorkspaceQuickItem[]
  alerts_list: ErpWorkspaceQuickItem[]
  quick_items?: ErpWorkspaceQuickItem[]
  module_cards: ErpWorkspaceModuleCard[]
}

/* ------------------------------------------------------------------ */
/* Awesomebar Global Search                                            */
/* ------------------------------------------------------------------ */

export interface ErpSearchItem {
  id: string
  doctype: string
  title: string
  subtitle?: string
  badge?: string
  badge_tone?: string
  module_key?: string
  href: string
}

export interface ErpSearchGroup {
  category: string
  label: string
  module_key?: string
  items: ErpSearchItem[]
}

export interface ErpSearchResponse {
  query?: string
  total?: number
  groups: ErpSearchGroup[]
}

/* ------------------------------------------------------------------ */
/* Setup Masters                                                       */
/* ------------------------------------------------------------------ */

export interface ErpUom {
  id: number
  code: string
  name: string
  category: string
  must_be_whole_number: boolean
  enabled: boolean
  created_at?: string
}

export interface ErpUomConversion {
  id: number
  from_uom: string
  to_uom: string
  factor: number
}

export interface ErpUomListResponse {
  uoms: ErpUom[]
  conversions: ErpUomConversion[]
}

export interface ErpCurrencyRate {
  id: number
  from_currency: string
  to_currency: string
  rate: number
  effective_date: string
  for_buying: boolean
  for_selling: boolean
  notes: string
  created_by?: number | null
  created_at?: string
}

export interface ErpTerritory {
  id: number
  name: string
  parent_id?: number | null
  is_group: boolean
  sort_order: number
  created_at?: string
}

export interface ErpBranch {
  id: number
  code: string
  name: string
  address: string
  phone: string
  manager_id?: number | null
  manager_name?: string
  enabled: boolean
  created_at?: string
}

export type ErpTermsScope = 'selling' | 'buying' | 'packing' | 'invoice' | 'general'

export interface ErpTermsTemplate {
  id: number
  title: string
  scope: ErpTermsScope
  content: string
  is_default: boolean
  enabled: boolean
  created_by?: number | null
  created_at?: string
  updated_at?: string
}

export interface ErpDepartmentNode {
  id: number
  code: string
  name: string
  description: string
  parent_id?: number | null
  manager_user_id?: number | null
  manager_name?: string
  sort_order: number
  member_ids: number[]
  member_count: number
  children?: ErpDepartmentNode[]
  created_at?: string
  updated_at?: string
}

/* ------------------------------------------------------------------ */
/* Naming Series & Custom Fields & Print Templates                     */
/* ------------------------------------------------------------------ */

export type ErpResetPeriod = 'never' | 'yearly' | 'monthly'

export interface ErpNamingSeries {
  doctype: string
  label: string
  pattern: string
  reset_period: ErpResetPeriod
  padding: number
  sample_no?: string
  updated_by?: number | null
  updated_at?: string
}

export interface ErpNamingPreviewResponse {
  sample_no: string
  period_key: string
}

export type ErpCustomFieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'currency'
  | 'date'
  | 'select'
  | 'checkbox'
  | 'url'

export interface ErpCustomField {
  id: number
  doctype: string
  field_key: string
  label: string
  field_type: ErpCustomFieldType
  options: string[]
  default_value: string
  placeholder: string
  is_required: boolean
  show_in_list: boolean
  show_in_print: boolean
  sort_order: number
  enabled: boolean
  created_by?: number | null
  created_at?: string
  updated_at?: string
}

export type ErpPrintLayoutStyle = 'modern' | 'classic' | 'with_images' | 'compact'

export interface ErpPrintTemplateConfig {
  show_logo?: boolean
  show_letterhead?: boolean
  show_tax_id?: boolean
  show_barcode_qr?: boolean
  show_item_image?: boolean
  show_prices?: boolean
  show_amount_in_words?: boolean
  show_terms?: boolean
  show_signature_block?: boolean
  show_bank_info?: boolean
  [key: string]: unknown
}

export interface ErpPrintTemplate {
  id: number
  doctype: string
  name: string
  layout_style: ErpPrintLayoutStyle
  paper_size: 'A4' | 'Letter' | 'A5' | 'Thermal4x6' | string
  accent_color: string
  config_json: ErpPrintTemplateConfig
  header_html: string
  footer_html: string
  is_default: boolean
  enabled: boolean
  created_by?: number | null
  created_at?: string
  updated_at?: string
}

export interface ErpPrintRenderResponse {
  template: ErpPrintTemplate
  company: ErpCompanyProfile
  terms_rendered: string
  amount_in_words_cn: string
  amount_in_words_en: string
  can_view_price: boolean
  can_view_cost: boolean
  missing_company: string[]
  rendered_at: string
}

/* ------------------------------------------------------------------ */
/* Document Links & Timeline Activities                                */
/* ------------------------------------------------------------------ */

export interface ErpDocumentLink {
  id: number
  source_doctype: string
  source_id: number
  source_no: string
  target_doctype: string
  target_id: number
  target_no: string
  link_type: string
  direction?: 'upstream' | 'downstream'
  peer_doctype?: string
  peer_id?: number
  peer_no?: string
  peer_module_key?: string
  peer_label?: string
  peer_href?: string
  peer_status?: string
  created_by?: number | null
  created_at: string
}

export interface ErpDocumentLinkGroup {
  doctype: string
  label: string
  module_key: string
  direction: string
  count: number
  create_url?: string
  items: ErpDocumentLink[]
}

export interface ErpDocumentLinksResponse {
  doctype: string
  doc_id: number
  groups: ErpDocumentLinkGroup[]
  links: ErpDocumentLink[]
}

export type ErpActivityType =
  | 'comment'
  | 'status_change'
  | 'field_change'
  | 'approval'
  | 'link_created'
  | 'attachment'
  | 'print_export'
  | 'system'

export interface ErpActivityDiffItem {
  field: string
  label: string
  old?: unknown
  new?: unknown
}

export interface ErpDocumentActivity {
  id: number
  doctype: string
  doc_id: number
  activity_type: ErpActivityType
  content: string
  diff: ErpActivityDiffItem[]
  mentioned_user_ids: number[]
  attachment_ids: number[]
  actor_user_id?: number | null
  actor_name?: string
  real_actor_user_id?: number | null
  real_actor_name?: string
  created_at: string
}

/* ------------------------------------------------------------------ */
/* Approval Workflows                                                  */
/* ------------------------------------------------------------------ */

export type ErpWorkflowConditionOp =
  | 'eq'
  | 'neq'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'contains'
  | 'in'
  | 'is_empty'
  | 'not_empty'

export interface ErpWorkflowCondition {
  field: string
  op: ErpWorkflowConditionOp
  value?: string | number | string[]
}

export type ErpWorkflowApproverType = 'user' | 'role' | 'department_manager' | 'admin'

export interface ErpWorkflowStep {
  step_no: number
  name: string
  approver_type: ErpWorkflowApproverType
  approver_ids?: number[]
  role_codes?: string[]
  mode: 'any' | 'all'
  timeout_hours?: number
}

export interface ErpWorkflowDefinition {
  id: number
  name: string
  doctype: string
  description: string
  priority: number
  condition_logic: 'all' | 'any'
  conditions: ErpWorkflowCondition[]
  steps: ErpWorkflowStep[]
  on_approve_action: 'auto_submit' | 'notify_only'
  on_reject_action: 'return_to_draft' | 'cancel'
  enabled: boolean
  created_by?: number | null
  created_at?: string
  updated_at?: string
}

export interface ErpWorkflowTask {
  id: number
  instance_id: number
  step_no: number
  step_name: string
  assignee_user_id: number
  assignee_name?: string
  status: 'pending' | 'approved' | 'rejected' | 'skipped'
  comment: string
  decided_at?: string | null
  real_decider_id?: number | null
  created_at: string
  definition_name?: string
  doctype?: string
  doctype_label?: string
  doc_id?: number
  doc_no?: string
  doc_title?: string
  doc_amount?: number | null
  doc_currency?: string
  instance_status?: string
  current_step?: number
  total_steps?: number
  submitted_by?: number | null
  submitted_by_name?: string
  href?: string
}

export type ErpWorkflowTaskPage = PageData<ErpWorkflowTask>

/* ------------------------------------------------------------------ */
/* Role Permissions & Saved Views                                      */
/* ------------------------------------------------------------------ */

export interface ErpRolePermission {
  id?: number
  role_id: number
  role_code?: string
  role_name?: string
  module_key: string
  doctype: string
  can_read: boolean
  can_create: boolean
  can_write: boolean
  can_delete: boolean
  can_submit: boolean
  can_cancel: boolean
  can_export: boolean
  can_print: boolean
  only_own: boolean
  can_view_price: boolean
  can_view_cost: boolean
  updated_at?: string
}

export interface ErpRolePermissionMatrixResponse {
  roles: Role[]
  modules: ErpModuleConfig[]
  permissions: ErpRolePermission[]
}

export type ErpViewMode = 'list' | 'kanban' | 'tree'

export interface ErpSavedView {
  id: number
  doctype: string
  name: string
  view_mode: ErpViewMode
  filters_json: Record<string, unknown>
  columns_json: string[]
  is_shared: boolean
  is_default: boolean
  owner_id: number
  owner_name?: string
  created_at?: string
  updated_at?: string
}
