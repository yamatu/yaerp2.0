import type { PageData } from '@/types'

export type OpsPageData<T> = PageData<T>

export type ErpPriority = 'low' | 'normal' | 'high' | 'urgent'

// ============================================================================
// 1. Projects, WBS Tasks, Activity Types & Timesheets
// ============================================================================

export type ErpProjectStatus = 'planning' | 'active' | 'on_hold' | 'completed' | 'cancelled'
export type ErpProgressMethod = 'manual' | 'task_count' | 'task_weight'
export type ErpProjectTaskStatus = 'todo' | 'in_progress' | 'review' | 'blocked' | 'done' | 'cancelled'
export type ErpTimesheetStatus = 'draft' | 'submitted' | 'approved' | 'billed' | 'cancelled'

export interface ErpProject {
  id: number
  project_no: string
  name: string
  project_type: string
  status: ErpProjectStatus
  priority: ErpPriority
  customer_id?: number | null
  customer_name?: string
  trade_order_id?: number | null
  trade_order_no?: string
  manager_id?: number | null
  manager_name?: string
  department_id?: number | null
  department_name?: string
  cost_center_id?: number | null
  start_date?: string
  end_date?: string
  actual_start_date?: string
  actual_end_date?: string
  progress_method: ErpProgressMethod
  progress_pct: number
  contract_amount: number
  estimated_cost: number
  billed_amount: number
  currency: string
  member_ids: number[]
  custom_fields: Record<string, unknown>
  notes: string
  task_count?: number
  completed_tasks?: number
  total_hours?: number
  created_by?: number | null
  created_at: string
  updated_at: string
}

export interface ErpProjectInput {
  project_no?: string
  name: string
  project_type?: string
  status?: ErpProjectStatus
  priority?: ErpPriority
  customer_id?: number | null
  trade_order_id?: number | null
  manager_id?: number | null
  department_id?: number | null
  cost_center_id?: number | null
  start_date?: string
  end_date?: string
  actual_start_date?: string
  actual_end_date?: string
  progress_method?: ErpProgressMethod
  progress_pct?: number | null
  contract_amount?: number
  estimated_cost?: number
  currency?: string
  member_ids?: number[]
  custom_fields?: Record<string, unknown>
  notes?: string
}

export interface ErpProjectTask {
  id: number
  project_id: number
  project_no?: string
  project_name?: string
  parent_id?: number | null
  title: string
  task_type: string
  status: ErpProjectTaskStatus
  priority: ErpPriority
  assignee_id?: number | null
  assignee_name?: string
  is_group: boolean
  is_milestone: boolean
  weight: number
  progress_pct: number
  start_date?: string
  due_date?: string
  completed_at?: string | null
  estimated_hours: number
  actual_hours: number
  depends_on_ids: number[]
  sort_order: number
  description: string
  children?: ErpProjectTask[]
  created_by?: number | null
  created_at: string
  updated_at: string
}

export interface ErpProjectTaskInput {
  project_id?: number
  parent_id?: number | null
  title: string
  task_type?: string
  status?: ErpProjectTaskStatus
  priority?: ErpPriority
  assignee_id?: number | null
  is_group?: boolean
  is_milestone?: boolean
  weight?: number | null
  progress_pct?: number
  start_date?: string
  due_date?: string
  estimated_hours?: number
  depends_on_ids?: number[]
  sort_order?: number
  description?: string
}

export interface ErpActivityType {
  id: number
  code: string
  name: string
  default_costing_rate: number
  default_billing_rate: number
  description: string
  enabled: boolean
  created_at: string
  updated_at: string
}

export interface ErpActivityTypeInput {
  code: string
  name: string
  default_costing_rate: number
  default_billing_rate: number
  description?: string
  enabled?: boolean
}

export interface ErpTimesheet {
  id: number
  timesheet_no: string
  employee_user_id: number
  employee_name?: string
  project_id: number
  project_no?: string
  project_name?: string
  task_id?: number | null
  task_title?: string
  activity_type_id?: number | null
  activity_type_name?: string
  work_date: string
  hours: number
  is_billable: boolean
  costing_rate: number
  costing_amount: number
  billing_rate: number
  billing_amount: number
  status: ErpTimesheetStatus
  billed_invoice_id?: number | null
  billed_at?: string | null
  notes: string
  created_by?: number | null
  submitted_at?: string | null
  created_at: string
  updated_at: string
}

export interface ErpTimesheetInput {
  employee_user_id?: number
  project_id: number
  task_id?: number | null
  activity_type_id?: number | null
  work_date?: string
  hours: number
  is_billable?: boolean
  costing_rate?: number | null
  billing_rate?: number | null
  notes?: string
}

export interface ErpTimesheetBillInput {
  billed_invoice_id?: number | null
  billing_amount?: number | null
  notes?: string
}

export interface ErpProjectActivityBreakdown {
  activity_type_id: number
  activity_type_name: string
  hours: number
  costing_amount: number
  billing_amount: number
}

export interface ErpProjectProfitability {
  project_id: number
  project_no: string
  project_name: string
  currency: string
  contract_amount: number
  estimated_cost: number
  ar_invoiced_amount: number
  ar_paid_amount: number
  timesheet_billed_amount: number
  timesheet_billable_amount: number
  billed_revenue: number
  total_logged_hours: number
  timesheet_cost_amount: number
  ap_cost_amount: number
  expense_cost_amount: number
  material_cost_amount: number
  total_actual_cost: number
  gross_profit: number
  gross_margin_pct: number
  budget_variance: number
  budget_utilization_pct: number
  activity_breakdown: ErpProjectActivityBreakdown[]
}

export interface ErpProjectDashboard {
  total_projects: number
  active_projects: number
  completed_projects: number
  on_hold_projects: number
  overdue_tasks: number
  total_contract_amount: number
  total_billed_amount: number
  month_logged_hours: number
  unbilled_hours: number
  avg_progress_pct: number
}

// ============================================================================
// 2. Support SLA, Tickets, Warranty/RMA & Maintenance Schedules
// ============================================================================

export type ErpSupportTicketCategory =
  | 'quality'
  | 'logistics'
  | 'shortage'
  | 'technical'
  | 'billing'
  | 'rma'
  | 'general'

export type ErpSupportTicketStatus = 'open' | 'in_progress' | 'on_hold' | 'resolved' | 'closed'
export type ErpSLAStatus =
  | 'on_track'
  | 'response_due'
  | 'resolution_due'
  | 'paused'
  | 'fulfilled'
  | 'breached'

export type ErpWarrantyStatus = 'under_warranty' | 'out_of_warranty' | 'unknown'
export type ErpRMAType = 'replacement' | 'repair' | 'refund' | 'credit'
export type ErpRMAStatus =
  | 'requested'
  | 'approved'
  | 'goods_received'
  | 'inspecting'
  | 'resolved'
  | 'rejected'

export type ErpMaintenanceFrequency = 'monthly' | 'quarterly' | 'semi_annual' | 'annual' | 'custom'
export type ErpMaintenanceScheduleStatus = 'active' | 'paused' | 'completed' | 'cancelled'

export interface ErpSupportSLA {
  id: number
  code: string
  name: string
  priority: ErpPriority
  response_minutes: number
  resolution_minutes: number
  working_hours_only: boolean
  work_start_hour: number
  work_end_hour: number
  work_days: number[]
  is_default: boolean
  enabled: boolean
  description: string
  created_at: string
  updated_at: string
}

export interface ErpSupportSLAInput {
  code: string
  name: string
  priority: ErpPriority
  response_minutes: number
  resolution_minutes: number
  working_hours_only?: boolean
  work_start_hour?: number
  work_end_hour?: number
  work_days?: number[]
  is_default?: boolean
  enabled?: boolean
  description?: string
}

export interface ErpSupportTicket {
  id: number
  ticket_no: string
  subject: string
  category: ErpSupportTicketCategory
  priority: ErpPriority
  status: ErpSupportTicketStatus
  customer_id?: number | null
  customer_name?: string
  trade_order_id?: number | null
  trade_order_no?: string
  project_id?: number | null
  project_name?: string
  sla_id?: number | null
  sla_name?: string
  assignee_id?: number | null
  assignee_name?: string
  reporter_name: string
  reporter_contact: string
  response_due_at?: string | null
  first_responded_at?: string | null
  resolution_due_at?: string | null
  resolved_at?: string | null
  closed_at?: string | null
  hold_started_at?: string | null
  total_hold_seconds: number
  sla_status: ErpSLAStatus
  sla_remaining_seconds: number
  description: string
  resolution_notes: string
  attachments: number[]
  custom_fields: Record<string, unknown>
  created_by?: number | null
  created_at: string
  updated_at: string
}

export interface ErpSupportTicketInput {
  subject: string
  category?: ErpSupportTicketCategory
  priority?: ErpPriority
  customer_id?: number | null
  trade_order_id?: number | null
  project_id?: number | null
  sla_id?: number | null
  assignee_id?: number | null
  reporter_name?: string
  reporter_contact?: string
  description?: string
  resolution_notes?: string
  attachments?: number[]
  custom_fields?: Record<string, unknown>
}

export interface ErpSupportTicketStatusInput {
  status: ErpSupportTicketStatus
  resolution_notes?: string
  comment?: string
}

export interface ErpWarrantyRMA {
  id: number
  rma_no: string
  ticket_id?: number | null
  ticket_no?: string
  customer_id?: number | null
  customer_name?: string
  trade_order_id?: number | null
  trade_order_no?: string
  item_id?: number | null
  warehouse_id?: number | null
  item_sku: string
  item_name: string
  serial_or_batch_no: string
  qty: number
  warranty_status: ErpWarrantyStatus
  warranty_expiry?: string
  rma_type: ErpRMAType
  return_tracking_no: string
  status: ErpRMAStatus
  currency: string
  credit_amount: number
  unit_cost: number
  linked_credit_entry_id?: number | null
  linked_ar_credit_note_id?: number | null
  linked_stock_entry_id?: number | null
  linked_stock_ledger_id?: number | null
  fault_description: string
  resolution_notes: string
  resolved_by?: number | null
  resolved_by_name?: string
  resolved_at?: string | null
  created_by?: number | null
  created_at: string
  updated_at: string
}

export interface ErpWarrantyRMAInput {
  ticket_id?: number | null
  customer_id?: number | null
  trade_order_id?: number | null
  item_id?: number | null
  warehouse_id?: number | null
  item_sku?: string
  item_name: string
  serial_or_batch_no?: string
  qty?: number
  warranty_status?: ErpWarrantyStatus
  warranty_expiry?: string
  rma_type?: ErpRMAType
  return_tracking_no?: string
  status?: ErpRMAStatus
  currency?: string
  credit_amount?: number
  unit_cost?: number
  fault_description?: string
  resolution_notes?: string
}

export interface ErpRMAResolveInput {
  rma_type: ErpRMAType
  currency?: string
  credit_amount?: number
  create_credit_entry?: boolean
  create_wms_return?: boolean
  item_id?: number | null
  warehouse_id?: number | null
  unit_cost?: number
  resolution_notes?: string
}

export interface ErpMaintenanceVisitLog {
  visit_date: string
  completed_by: number
  actor_name?: string
  result: string
  notes: string
}

export interface ErpMaintenanceSchedule {
  id: number
  schedule_no: string
  title: string
  customer_id?: number | null
  customer_name?: string
  trade_order_id?: number | null
  trade_order_no?: string
  project_id?: number | null
  project_name?: string
  item_sku: string
  item_name: string
  serial_no: string
  frequency: ErpMaintenanceFrequency
  interval_days: number
  start_date: string
  end_date?: string
  next_visit_date?: string
  last_visit_date?: string
  assignee_id?: number | null
  assignee_name?: string
  status: ErpMaintenanceScheduleStatus
  visit_logs: ErpMaintenanceVisitLog[]
  notes: string
  created_by?: number | null
  created_at: string
  updated_at: string
}

export interface ErpMaintenanceScheduleInput {
  title: string
  customer_id?: number | null
  trade_order_id?: number | null
  project_id?: number | null
  item_sku?: string
  item_name?: string
  serial_no?: string
  frequency?: ErpMaintenanceFrequency
  interval_days?: number
  start_date?: string
  end_date?: string
  next_visit_date?: string
  assignee_id?: number | null
  status?: ErpMaintenanceScheduleStatus
  notes?: string
}

export interface ErpMaintenanceCompleteVisitInput {
  visit_date?: string
  result?: string
  notes?: string
}

export interface ErpSupportDashboard {
  open_tickets: number
  in_progress_tickets: number
  on_hold_tickets: number
  resolved_tickets: number
  breached_tickets: number
  sla_compliance_pct: number
  active_rmas: number
  resolved_rmas: number
  upcoming_maintenance: number
}

// ============================================================================
// 3. HR: Designations, Employees, Leave & Attendance
// ============================================================================

export type ErpEmployeeGender = 'male' | 'female' | 'other' | 'unspecified'
export type ErpEmploymentType = 'full_time' | 'part_time' | 'intern' | 'contractor'
export type ErpEmployeeStatus = 'active' | 'probation' | 'on_leave' | 'resigned'
export type ErpLeaveStatus = 'draft' | 'pending_approval' | 'approved' | 'rejected' | 'cancelled'
export type ErpAttendanceStatus = 'present' | 'late' | 'early_leave' | 'absent' | 'leave' | 'remote'

export interface ErpHRDesignation {
  id: number
  code: string
  name: string
  level: number
  description: string
  enabled: boolean
  created_at: string
  updated_at: string
}

export interface ErpHRDesignationInput {
  code: string
  name: string
  level?: number
  description?: string
  enabled?: boolean
}

export interface ErpHREmployee {
  id: number
  employee_no: string
  user_id?: number | null
  username?: string
  full_name: string
  gender: ErpEmployeeGender
  phone: string
  work_email: string
  department_id?: number | null
  department_name?: string
  designation_id?: number | null
  designation_name?: string
  reports_to_id?: number | null
  reports_to_name?: string
  employment_type: ErpEmploymentType
  status: ErpEmployeeStatus
  join_date?: string
  confirmation_date?: string
  contract_end_date?: string
  resign_date?: string
  bank_name: string
  bank_account_no: string
  emergency_contact: string
  emergency_phone: string
  base_salary_monthly?: number | null
  salary_redacted: boolean
  currency: string
  custom_fields: Record<string, unknown>
  notes: string
  created_by?: number | null
  created_at: string
  updated_at: string
}

export interface ErpHREmployeeInput {
  employee_no?: string
  user_id?: number | null
  full_name: string
  gender?: ErpEmployeeGender
  phone?: string
  work_email?: string
  department_id?: number | null
  designation_id?: number | null
  reports_to_id?: number | null
  employment_type?: ErpEmploymentType
  status?: ErpEmployeeStatus
  join_date?: string
  confirmation_date?: string
  contract_end_date?: string
  resign_date?: string
  bank_name?: string
  bank_account_no?: string
  emergency_contact?: string
  emergency_phone?: string
  base_salary_monthly?: number | null
  currency?: string
  custom_fields?: Record<string, unknown>
  notes?: string
}

export interface ErpHRSyncUsersResult {
  total_users: number
  created_count: number
  skipped_count: number
  created_employees: ErpHREmployee[]
}

export interface ErpHRLeaveType {
  id: number
  code: string
  name: string
  annual_quota_days: number
  is_paid: boolean
  allow_carry_forward: boolean
  requires_approval: boolean
  enabled: boolean
  description: string
  created_at: string
  updated_at: string
}

export interface ErpHRLeaveTypeInput {
  code: string
  name: string
  annual_quota_days: number
  is_paid?: boolean
  allow_carry_forward?: boolean
  requires_approval?: boolean
  enabled?: boolean
  description?: string
}

export interface ErpHRLeaveApplication {
  id: number
  application_no: string
  employee_id: number
  employee_no?: string
  employee_name?: string
  department_name?: string
  leave_type_id: number
  leave_type_name?: string
  start_date: string
  end_date: string
  days: number
  reason: string
  status: ErpLeaveStatus
  approver_id?: number | null
  approver_name?: string
  workflow_instance_id?: number | null
  decision_comment: string
  decided_at?: string | null
  created_by?: number | null
  created_at: string
  updated_at: string
}

export interface ErpHRLeaveApplicationInput {
  employee_id?: number
  leave_type_id: number
  start_date: string
  end_date: string
  days?: number
  reason?: string
  auto_submit?: boolean
}

export interface ErpHRLeaveDecisionInput {
  decision: 'approve' | 'reject'
  comment?: string
}

export interface ErpHRLeaveBalance {
  leave_type_id: number
  leave_type_code: string
  leave_type_name: string
  annual_quota_days: number
  used_days: number
  pending_days: number
  remaining_days: number
}

export interface ErpHRAttendance {
  id: number
  employee_id: number
  employee_no?: string
  employee_name?: string
  department_name?: string
  work_date: string
  check_in_at?: string | null
  check_out_at?: string | null
  work_hours: number
  status: ErpAttendanceStatus
  leave_application_id?: number | null
  note: string
  created_at: string
  updated_at: string
}

export interface ErpHRAttendanceCheckInput {
  employee_id?: number
  work_date?: string
  status?: ErpAttendanceStatus | ''
  note?: string
}

export interface ErpHRAttendanceMonthlySummaryItem {
  employee_id: number
  employee_no: string
  employee_name: string
  department_name: string
  present_days: number
  late_days: number
  early_leave_days: number
  leave_days: number
  remote_days: number
  absent_days: number
  total_work_hours: number
  attendance_days: number
}

export interface ErpHRAttendanceMonthlySummary {
  month: string
  items: ErpHRAttendanceMonthlySummaryItem[]
}

export interface ErpHRDashboard {
  total_employees: number
  active_employees: number
  probation_count: number
  pending_leaves: number
  today_checked_in: number
  today_on_leave: number
  department_count: number
  designation_count: number
}

// ============================================================================
// 4. Fixed Assets, Depreciation Schedules, Movements & Maintenance
// ============================================================================

export type ErpDepreciationMethod = 'straight_line' | 'double_declining' | 'wdv' | 'none'
export type ErpAssetStatus =
  | 'draft'
  | 'active'
  | 'in_maintenance'
  | 'fully_depreciated'
  | 'disposed'
  | 'scrapped'
export type ErpAssetDepreciationScheduleStatus = 'scheduled' | 'posted' | 'skipped'
export type ErpAssetMovementType = 'checkout' | 'transfer' | 'return'
export type ErpAssetMaintenanceType = 'preventive' | 'repair' | 'calibration' | 'inspection'
export type ErpAssetMaintenanceStatus = 'scheduled' | 'in_progress' | 'completed' | 'cancelled'

export interface ErpAssetCategory {
  id: number
  code: string
  name: string
  depreciation_method: ErpDepreciationMethod
  useful_life_months: number
  salvage_rate_pct: number
  asset_account_id?: number | null
  accum_depr_account_id?: number | null
  depr_expense_account_id?: number | null
  asset_account_code: string
  accum_depr_account_code: string
  depr_expense_account_code: string
  enabled: boolean
  description: string
  created_at: string
  updated_at: string
}

export interface ErpAssetCategoryInput {
  code: string
  name: string
  depreciation_method?: ErpDepreciationMethod
  useful_life_months?: number
  salvage_rate_pct?: number
  asset_account_id?: number | null
  accum_depr_account_id?: number | null
  depr_expense_account_id?: number | null
  asset_account_code?: string
  accum_depr_account_code?: string
  depr_expense_account_code?: string
  enabled?: boolean
  description?: string
}

export interface ErpAssetDepreciationSchedule {
  id: number
  asset_id: number
  asset_no?: string
  asset_name?: string
  period_no: number
  schedule_date: string
  period: string
  depr_amount: number
  accum_depr_after: number
  net_value_after: number
  status: ErpAssetDepreciationScheduleStatus
  journal_entry_id?: number | null
  posted_at?: string | null
  created_at: string
}

export interface ErpAsset {
  id: number
  asset_no: string
  name: string
  category_id: number
  category_name?: string
  purchase_date: string
  available_date: string
  purchase_amount: number
  salvage_value: number
  opening_accum_depr: number
  accum_depr: number
  net_book_value: number
  depreciation_method: ErpDepreciationMethod
  useful_life_months: number
  location: string
  department_id?: number | null
  department_name?: string
  cost_center_id?: number | null
  custodian_user_id?: number | null
  custodian_name?: string
  supplier_id?: number | null
  supplier_name?: string
  ap_bill_id?: number | null
  serial_no: string
  status: ErpAssetStatus
  disposal_date?: string
  disposal_amount?: number | null
  custom_fields: Record<string, unknown>
  notes: string
  schedules?: ErpAssetDepreciationSchedule[]
  created_by?: number | null
  activated_at?: string | null
  created_at: string
  updated_at: string
}

export interface ErpAssetInput {
  asset_no?: string
  name: string
  category_id: number
  purchase_date?: string
  available_date?: string
  purchase_amount: number
  salvage_value?: number | null
  opening_accum_depr?: number
  depreciation_method?: ErpDepreciationMethod
  useful_life_months?: number
  location?: string
  department_id?: number | null
  cost_center_id?: number | null
  custodian_user_id?: number | null
  supplier_id?: number | null
  ap_bill_id?: number | null
  serial_no?: string
  custom_fields?: Record<string, unknown>
  notes?: string
}

export interface ErpAssetRunDepreciationInput {
  period?: string
}

export interface ErpAssetRunDepreciationResult {
  period: string
  processed_count: number
  total_depr_amount: number
  journal_entry_id?: number | null
  schedules: ErpAssetDepreciationSchedule[]
}

export interface ErpAssetMovement {
  id: number
  movement_no: string
  asset_id: number
  asset_no?: string
  asset_name?: string
  movement_type: ErpAssetMovementType
  movement_date: string
  from_location: string
  to_location: string
  from_department_id?: number | null
  from_department_name?: string
  to_department_id?: number | null
  to_department_name?: string
  from_custodian_id?: number | null
  from_custodian_name?: string
  to_custodian_id?: number | null
  to_custodian_name?: string
  notes: string
  created_by?: number | null
  created_at: string
}

export interface ErpAssetMovementInput {
  asset_id: number
  movement_type: ErpAssetMovementType
  movement_date?: string
  to_location?: string
  to_department_id?: number | null
  to_custodian_id?: number | null
  notes?: string
}

export interface ErpAssetMaintenance {
  id: number
  asset_id: number
  asset_no?: string
  asset_name?: string
  maintenance_type: ErpAssetMaintenanceType
  title: string
  scheduled_date?: string
  completed_date?: string
  cost_amount: number
  currency: string
  vendor_name: string
  assignee_id?: number | null
  assignee_name?: string
  status: ErpAssetMaintenanceStatus
  notes: string
  created_by?: number | null
  created_at: string
  updated_at: string
}

export interface ErpAssetMaintenanceInput {
  asset_id: number
  maintenance_type?: ErpAssetMaintenanceType
  title: string
  scheduled_date?: string
  completed_date?: string
  cost_amount?: number
  currency?: string
  vendor_name?: string
  assignee_id?: number | null
  status?: ErpAssetMaintenanceStatus
  notes?: string
}

export interface ErpAssetDashboard {
  total_assets: number
  active_assets: number
  in_maintenance_assets: number
  fully_depreciated_assets: number
  total_original_value: number
  total_accum_depr: number
  total_net_book_value: number
  current_month_due_depr: number
  current_month_due_count: number
}

// ============================================================================
// Shared Lookup Options for Pickers (Users / Customers / Orders / Departments)
// ============================================================================

export interface OpsUserOption {
  id: number
  username: string
  email?: string
}

export interface OpsCustomerOption {
  id: number
  customer_code?: string
  name: string
  company_name?: string
}

export interface OpsOrderOption {
  id: number
  order_no: string
  title?: string
  customer_id?: number
  customer_name?: string
  currency?: string
}

export interface OpsDepartmentOption {
  id: number
  name: string
  code?: string
  parent_id?: number | null
}

export interface OpsSupplierOption {
  id: number
  name: string
  supplier_code?: string
}
