import api from '@/lib/api'
import type { ErpApiResponse } from '@/types/erpPlatform'
import type {
  ErpActivityType,
  ErpActivityTypeInput,
  ErpAsset,
  ErpAssetCategory,
  ErpAssetCategoryInput,
  ErpAssetDashboard,
  ErpAssetDepreciationSchedule,
  ErpAssetInput,
  ErpAssetMaintenance,
  ErpAssetMaintenanceInput,
  ErpAssetMovement,
  ErpAssetMovementInput,
  ErpAssetRunDepreciationInput,
  ErpAssetRunDepreciationResult,
  ErpHRAttendance,
  ErpHRAttendanceCheckInput,
  ErpHRAttendanceMonthlySummary,
  ErpHRDashboard,
  ErpHRDesignation,
  ErpHRDesignationInput,
  ErpHREmployee,
  ErpHREmployeeInput,
  ErpHRLeaveApplication,
  ErpHRLeaveApplicationInput,
  ErpHRLeaveBalance,
  ErpHRLeaveDecisionInput,
  ErpHRLeaveType,
  ErpHRLeaveTypeInput,
  ErpHRSyncUsersResult,
  ErpMaintenanceCompleteVisitInput,
  ErpMaintenanceSchedule,
  ErpMaintenanceScheduleInput,
  ErpProject,
  ErpProjectDashboard,
  ErpProjectInput,
  ErpProjectProfitability,
  ErpProjectTask,
  ErpProjectTaskInput,
  ErpRMAResolveInput,
  ErpSupportDashboard,
  ErpSupportSLA,
  ErpSupportSLAInput,
  ErpSupportTicket,
  ErpSupportTicketInput,
  ErpSupportTicketStatusInput,
  ErpTimesheet,
  ErpTimesheetBillInput,
  ErpTimesheetInput,
  ErpWarrantyRMA,
  ErpWarrantyRMAInput,
  OpsCustomerOption,
  OpsDepartmentOption,
  OpsOrderOption,
  OpsPageData,
  OpsSupplierOption,
  OpsUserOption,
} from '@/types/erpOps'

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const sp = new URLSearchParams()
  for (const [key, val] of Object.entries(params)) {
    if (val === undefined || val === null || val === '') continue
    sp.set(key, String(val))
  }
  const str = sp.toString()
  return str ? `?${str}` : ''
}

export const opsApi = {
  // ==========================================================================
  // 1. Projects, WBS Tasks, Activity Types & Timesheets (/erp/projects)
  // ==========================================================================
  getProjectDashboard() {
    return api.get<ErpProjectDashboard>('/erp/projects/dashboard') as Promise<
      ErpApiResponse<ErpProjectDashboard>
    >
  },

  listProjects(params?: {
    search?: string
    status?: string
    priority?: string
    manager_id?: number
    customer_id?: number
    page?: number
    size?: number
  }) {
    const q = buildQuery({
      search: params?.search,
      status: params?.status,
      priority: params?.priority,
      manager_id: params?.manager_id,
      customer_id: params?.customer_id,
      page: params?.page ?? 1,
      size: params?.size ?? 50,
    })
    return api.get<OpsPageData<ErpProject>>(`/erp/projects/projects${q}`) as Promise<
      ErpApiResponse<OpsPageData<ErpProject>>
    >
  },

  getProject(id: number) {
    return api.get<ErpProject>(`/erp/projects/projects/${id}`) as Promise<
      ErpApiResponse<ErpProject>
    >
  },

  createProject(payload: ErpProjectInput) {
    return api.post<ErpProject>('/erp/projects/projects', payload) as Promise<
      ErpApiResponse<ErpProject>
    >
  },

  updateProject(id: number, payload: ErpProjectInput) {
    return api.put<ErpProject>(`/erp/projects/projects/${id}`, payload) as Promise<
      ErpApiResponse<ErpProject>
    >
  },

  deleteProject(id: number) {
    return api.delete<unknown>(`/erp/projects/projects/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  getProjectProfitability(id: number) {
    return api.get<ErpProjectProfitability>(
      `/erp/projects/projects/${id}/profitability`,
    ) as Promise<ErpApiResponse<ErpProjectProfitability>>
  },

  listProjectTasks(projectId: number, format: 'flat' | 'tree' = 'flat') {
    const q = buildQuery({ format })
    return api.get<ErpProjectTask[]>(`/erp/projects/projects/${projectId}/tasks${q}`) as Promise<
      ErpApiResponse<ErpProjectTask[]>
    >
  },

  createProjectTask(projectId: number, payload: ErpProjectTaskInput) {
    return api.post<ErpProjectTask>(`/erp/projects/projects/${projectId}/tasks`, payload) as Promise<
      ErpApiResponse<ErpProjectTask>
    >
  },

  updateProjectTask(taskId: number, payload: ErpProjectTaskInput) {
    return api.put<ErpProjectTask>(`/erp/projects/tasks/${taskId}`, payload) as Promise<
      ErpApiResponse<ErpProjectTask>
    >
  },

  deleteProjectTask(taskId: number) {
    return api.delete<unknown>(`/erp/projects/tasks/${taskId}`) as Promise<ErpApiResponse<unknown>>
  },

  listActivityTypes(enabledOnly = false) {
    const q = buildQuery({ enabled_only: enabledOnly ? 'true' : undefined })
    return api.get<ErpActivityType[]>(`/erp/projects/activity-types${q}`) as Promise<
      ErpApiResponse<ErpActivityType[]>
    >
  },

  createActivityType(payload: ErpActivityTypeInput) {
    return api.post<ErpActivityType>('/erp/projects/activity-types', payload) as Promise<
      ErpApiResponse<ErpActivityType>
    >
  },

  updateActivityType(id: number, payload: ErpActivityTypeInput) {
    return api.put<ErpActivityType>(`/erp/projects/activity-types/${id}`, payload) as Promise<
      ErpApiResponse<ErpActivityType>
    >
  },

  deleteActivityType(id: number) {
    return api.delete<unknown>(`/erp/projects/activity-types/${id}`) as Promise<
      ErpApiResponse<unknown>
    >
  },

  listTimesheets(params?: {
    project_id?: number
    task_id?: number
    employee_user_id?: number
    status?: string
    date_from?: string
    date_to?: string
    page?: number
    size?: number
  }) {
    const q = buildQuery({
      project_id: params?.project_id,
      task_id: params?.task_id,
      employee_user_id: params?.employee_user_id,
      status: params?.status,
      date_from: params?.date_from,
      date_to: params?.date_to,
      page: params?.page ?? 1,
      size: params?.size ?? 50,
    })
    return api.get<OpsPageData<ErpTimesheet>>(`/erp/projects/timesheets${q}`) as Promise<
      ErpApiResponse<OpsPageData<ErpTimesheet>>
    >
  },

  createTimesheet(payload: ErpTimesheetInput) {
    return api.post<ErpTimesheet>('/erp/projects/timesheets', payload) as Promise<
      ErpApiResponse<ErpTimesheet>
    >
  },

  updateTimesheet(id: number, payload: ErpTimesheetInput) {
    return api.put<ErpTimesheet>(`/erp/projects/timesheets/${id}`, payload) as Promise<
      ErpApiResponse<ErpTimesheet>
    >
  },

  deleteTimesheet(id: number) {
    return api.delete<unknown>(`/erp/projects/timesheets/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  submitTimesheet(id: number) {
    return api.post<ErpTimesheet>(`/erp/projects/timesheets/${id}/submit`, {}) as Promise<
      ErpApiResponse<ErpTimesheet>
    >
  },

  billTimesheet(id: number, payload?: ErpTimesheetBillInput) {
    return api.post<ErpTimesheet>(`/erp/projects/timesheets/${id}/bill`, payload ?? {}) as Promise<
      ErpApiResponse<ErpTimesheet>
    >
  },

  // ==========================================================================
  // 2. Support SLA, Tickets, Warranty/RMA & Maintenance (/erp/support)
  // ==========================================================================
  getSupportDashboard() {
    return api.get<ErpSupportDashboard>('/erp/support/dashboard') as Promise<
      ErpApiResponse<ErpSupportDashboard>
    >
  },

  listSupportSLAs(enabledOnly = false) {
    const q = buildQuery({ enabled_only: enabledOnly ? 'true' : undefined })
    return api.get<ErpSupportSLA[]>(`/erp/support/slas${q}`) as Promise<
      ErpApiResponse<ErpSupportSLA[]>
    >
  },

  createSupportSLA(payload: ErpSupportSLAInput) {
    return api.post<ErpSupportSLA>('/erp/support/slas', payload) as Promise<
      ErpApiResponse<ErpSupportSLA>
    >
  },

  updateSupportSLA(id: number, payload: ErpSupportSLAInput) {
    return api.put<ErpSupportSLA>(`/erp/support/slas/${id}`, payload) as Promise<
      ErpApiResponse<ErpSupportSLA>
    >
  },

  deleteSupportSLA(id: number) {
    return api.delete<unknown>(`/erp/support/slas/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  listSupportTickets(params?: {
    search?: string
    status?: string
    priority?: string
    category?: string
    sla_status?: string
    customer_id?: number
    trade_order_id?: number
    assignee_id?: number
    page?: number
    size?: number
  }) {
    const q = buildQuery({
      search: params?.search,
      status: params?.status,
      priority: params?.priority,
      category: params?.category,
      sla_status: params?.sla_status,
      customer_id: params?.customer_id,
      trade_order_id: params?.trade_order_id,
      assignee_id: params?.assignee_id,
      page: params?.page ?? 1,
      size: params?.size ?? 50,
    })
    return api.get<OpsPageData<ErpSupportTicket>>(`/erp/support/tickets${q}`) as Promise<
      ErpApiResponse<OpsPageData<ErpSupportTicket>>
    >
  },

  getSupportTicket(id: number) {
    return api.get<ErpSupportTicket>(`/erp/support/tickets/${id}`) as Promise<
      ErpApiResponse<ErpSupportTicket>
    >
  },

  createSupportTicket(payload: ErpSupportTicketInput) {
    return api.post<ErpSupportTicket>('/erp/support/tickets', payload) as Promise<
      ErpApiResponse<ErpSupportTicket>
    >
  },

  updateSupportTicket(id: number, payload: ErpSupportTicketInput) {
    return api.put<ErpSupportTicket>(`/erp/support/tickets/${id}`, payload) as Promise<
      ErpApiResponse<ErpSupportTicket>
    >
  },

  transitionSupportTicketStatus(id: number, payload: ErpSupportTicketStatusInput) {
    return api.post<ErpSupportTicket>(`/erp/support/tickets/${id}/status`, payload) as Promise<
      ErpApiResponse<ErpSupportTicket>
    >
  },

  deleteSupportTicket(id: number) {
    return api.delete<unknown>(`/erp/support/tickets/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  listWarrantyRMAs(params?: {
    search?: string
    status?: string
    rma_type?: string
    customer_id?: number
    trade_order_id?: number
    page?: number
    size?: number
  }) {
    const q = buildQuery({
      search: params?.search,
      status: params?.status,
      rma_type: params?.rma_type,
      customer_id: params?.customer_id,
      trade_order_id: params?.trade_order_id,
      page: params?.page ?? 1,
      size: params?.size ?? 50,
    })
    return api.get<OpsPageData<ErpWarrantyRMA>>(`/erp/support/rmas${q}`) as Promise<
      ErpApiResponse<OpsPageData<ErpWarrantyRMA>>
    >
  },

  getWarrantyRMA(id: number) {
    return api.get<ErpWarrantyRMA>(`/erp/support/rmas/${id}`) as Promise<
      ErpApiResponse<ErpWarrantyRMA>
    >
  },

  createWarrantyRMA(payload: ErpWarrantyRMAInput) {
    return api.post<ErpWarrantyRMA>('/erp/support/rmas', payload) as Promise<
      ErpApiResponse<ErpWarrantyRMA>
    >
  },

  updateWarrantyRMA(id: number, payload: ErpWarrantyRMAInput) {
    return api.put<ErpWarrantyRMA>(`/erp/support/rmas/${id}`, payload) as Promise<
      ErpApiResponse<ErpWarrantyRMA>
    >
  },

  resolveWarrantyRMA(id: number, payload: ErpRMAResolveInput) {
    return api.post<ErpWarrantyRMA>(`/erp/support/rmas/${id}/resolve`, payload) as Promise<
      ErpApiResponse<ErpWarrantyRMA>
    >
  },

  deleteWarrantyRMA(id: number) {
    return api.delete<unknown>(`/erp/support/rmas/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  listMaintenanceSchedules(status?: string) {
    const q = buildQuery({ status })
    return api.get<ErpMaintenanceSchedule[]>(
      `/erp/support/maintenance-schedules${q}`,
    ) as Promise<ErpApiResponse<ErpMaintenanceSchedule[]>>
  },

  createMaintenanceSchedule(payload: ErpMaintenanceScheduleInput) {
    return api.post<ErpMaintenanceSchedule>(
      '/erp/support/maintenance-schedules',
      payload,
    ) as Promise<ErpApiResponse<ErpMaintenanceSchedule>>
  },

  updateMaintenanceSchedule(id: number, payload: ErpMaintenanceScheduleInput) {
    return api.put<ErpMaintenanceSchedule>(
      `/erp/support/maintenance-schedules/${id}`,
      payload,
    ) as Promise<ErpApiResponse<ErpMaintenanceSchedule>>
  },

  completeMaintenanceVisit(id: number, payload?: ErpMaintenanceCompleteVisitInput) {
    return api.post<ErpMaintenanceSchedule>(
      `/erp/support/maintenance-schedules/${id}/complete-visit`,
      payload ?? {},
    ) as Promise<ErpApiResponse<ErpMaintenanceSchedule>>
  },

  deleteMaintenanceSchedule(id: number) {
    return api.delete<unknown>(`/erp/support/maintenance-schedules/${id}`) as Promise<
      ErpApiResponse<unknown>
    >
  },

  // ==========================================================================
  // 3. HR: Designations, Employees, Leave & Attendance (/erp/hr)
  // ==========================================================================
  getHRDashboard() {
    return api.get<ErpHRDashboard>('/erp/hr/dashboard') as Promise<ErpApiResponse<ErpHRDashboard>>
  },

  listDesignations(enabledOnly = false) {
    const q = buildQuery({ enabled_only: enabledOnly ? 'true' : undefined })
    return api.get<ErpHRDesignation[]>(`/erp/hr/designations${q}`) as Promise<
      ErpApiResponse<ErpHRDesignation[]>
    >
  },

  createDesignation(payload: ErpHRDesignationInput) {
    return api.post<ErpHRDesignation>('/erp/hr/designations', payload) as Promise<
      ErpApiResponse<ErpHRDesignation>
    >
  },

  updateDesignation(id: number, payload: ErpHRDesignationInput) {
    return api.put<ErpHRDesignation>(`/erp/hr/designations/${id}`, payload) as Promise<
      ErpApiResponse<ErpHRDesignation>
    >
  },

  deleteDesignation(id: number) {
    return api.delete<unknown>(`/erp/hr/designations/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  listEmployees(params?: {
    search?: string
    status?: string
    department_id?: number
    designation_id?: number
    page?: number
    size?: number
  }) {
    const q = buildQuery({
      search: params?.search,
      status: params?.status,
      department_id: params?.department_id,
      designation_id: params?.designation_id,
      page: params?.page ?? 1,
      size: params?.size ?? 50,
    })
    return api.get<OpsPageData<ErpHREmployee>>(`/erp/hr/employees${q}`) as Promise<
      ErpApiResponse<OpsPageData<ErpHREmployee>>
    >
  },

  getEmployee(id: number) {
    return api.get<ErpHREmployee>(`/erp/hr/employees/${id}`) as Promise<
      ErpApiResponse<ErpHREmployee>
    >
  },

  createEmployee(payload: ErpHREmployeeInput) {
    return api.post<ErpHREmployee>('/erp/hr/employees', payload) as Promise<
      ErpApiResponse<ErpHREmployee>
    >
  },

  updateEmployee(id: number, payload: ErpHREmployeeInput) {
    return api.put<ErpHREmployee>(`/erp/hr/employees/${id}`, payload) as Promise<
      ErpApiResponse<ErpHREmployee>
    >
  },

  deleteEmployee(id: number) {
    return api.delete<unknown>(`/erp/hr/employees/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  syncEmployeesFromUsers() {
    return api.post<ErpHRSyncUsersResult>('/erp/hr/employees/sync-from-users', {}) as Promise<
      ErpApiResponse<ErpHRSyncUsersResult>
    >
  },

  listLeaveTypes(enabledOnly = false) {
    const q = buildQuery({ enabled_only: enabledOnly ? 'true' : undefined })
    return api.get<ErpHRLeaveType[]>(`/erp/hr/leave-types${q}`) as Promise<
      ErpApiResponse<ErpHRLeaveType[]>
    >
  },

  createLeaveType(payload: ErpHRLeaveTypeInput) {
    return api.post<ErpHRLeaveType>('/erp/hr/leave-types', payload) as Promise<
      ErpApiResponse<ErpHRLeaveType>
    >
  },

  updateLeaveType(id: number, payload: ErpHRLeaveTypeInput) {
    return api.put<ErpHRLeaveType>(`/erp/hr/leave-types/${id}`, payload) as Promise<
      ErpApiResponse<ErpHRLeaveType>
    >
  },

  deleteLeaveType(id: number) {
    return api.delete<unknown>(`/erp/hr/leave-types/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  getLeaveBalances(params?: { employee_id?: number; year?: number }) {
    const q = buildQuery({
      employee_id: params?.employee_id,
      year: params?.year,
    })
    return api.get<ErpHRLeaveBalance[]>(`/erp/hr/leave-balances${q}`) as Promise<
      ErpApiResponse<ErpHRLeaveBalance[]>
    >
  },

  listLeaveApplications(params?: {
    employee_id?: number
    leave_type_id?: number
    status?: string
    year?: number
    page?: number
    size?: number
  }) {
    const q = buildQuery({
      employee_id: params?.employee_id,
      leave_type_id: params?.leave_type_id,
      status: params?.status,
      year: params?.year,
      page: params?.page ?? 1,
      size: params?.size ?? 50,
    })
    return api.get<OpsPageData<ErpHRLeaveApplication>>(`/erp/hr/leaves${q}`) as Promise<
      ErpApiResponse<OpsPageData<ErpHRLeaveApplication>>
    >
  },

  createLeaveApplication(payload: ErpHRLeaveApplicationInput) {
    return api.post<ErpHRLeaveApplication>('/erp/hr/leaves', payload) as Promise<
      ErpApiResponse<ErpHRLeaveApplication>
    >
  },

  submitLeaveApplication(id: number) {
    return api.post<ErpHRLeaveApplication>(`/erp/hr/leaves/${id}/submit`, {}) as Promise<
      ErpApiResponse<ErpHRLeaveApplication>
    >
  },

  decideLeaveApplication(id: number, payload: ErpHRLeaveDecisionInput) {
    return api.post<ErpHRLeaveApplication>(`/erp/hr/leaves/${id}/decide`, payload) as Promise<
      ErpApiResponse<ErpHRLeaveApplication>
    >
  },

  deleteLeaveApplication(id: number) {
    return api.delete<unknown>(`/erp/hr/leaves/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  listAttendance(params?: {
    employee_id?: number
    department_id?: number
    month?: string
    status?: string
    page?: number
    size?: number
  }) {
    const q = buildQuery({
      employee_id: params?.employee_id,
      department_id: params?.department_id,
      month: params?.month,
      status: params?.status,
      page: params?.page ?? 1,
      size: params?.size ?? 100,
    })
    return api.get<OpsPageData<ErpHRAttendance>>(`/erp/hr/attendance${q}`) as Promise<
      ErpApiResponse<OpsPageData<ErpHRAttendance>>
    >
  },

  checkInAttendance(payload?: ErpHRAttendanceCheckInput) {
    return api.post<ErpHRAttendance>('/erp/hr/attendance/check-in', payload ?? {}) as Promise<
      ErpApiResponse<ErpHRAttendance>
    >
  },

  checkOutAttendance(payload?: ErpHRAttendanceCheckInput) {
    return api.post<ErpHRAttendance>('/erp/hr/attendance/check-out', payload ?? {}) as Promise<
      ErpApiResponse<ErpHRAttendance>
    >
  },

  getAttendanceMonthlySummary(params?: { month?: string; department_id?: number }) {
    const q = buildQuery({
      month: params?.month,
      department_id: params?.department_id,
    })
    return api.get<ErpHRAttendanceMonthlySummary>(
      `/erp/hr/attendance/summary${q}`,
    ) as Promise<ErpApiResponse<ErpHRAttendanceMonthlySummary>>
  },

  // ==========================================================================
  // 4. Fixed Assets, Depreciation, Movements & Maintenance (/erp/assets)
  // ==========================================================================
  getAssetDashboard() {
    return api.get<ErpAssetDashboard>('/erp/assets/dashboard') as Promise<
      ErpApiResponse<ErpAssetDashboard>
    >
  },

  listAssetCategories(enabledOnly = false) {
    const q = buildQuery({ enabled_only: enabledOnly ? 'true' : undefined })
    return api.get<ErpAssetCategory[]>(`/erp/assets/categories${q}`) as Promise<
      ErpApiResponse<ErpAssetCategory[]>
    >
  },

  createAssetCategory(payload: ErpAssetCategoryInput) {
    return api.post<ErpAssetCategory>('/erp/assets/categories', payload) as Promise<
      ErpApiResponse<ErpAssetCategory>
    >
  },

  updateAssetCategory(id: number, payload: ErpAssetCategoryInput) {
    return api.put<ErpAssetCategory>(`/erp/assets/categories/${id}`, payload) as Promise<
      ErpApiResponse<ErpAssetCategory>
    >
  },

  deleteAssetCategory(id: number) {
    return api.delete<unknown>(`/erp/assets/categories/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  listAssets(params?: {
    search?: string
    status?: string
    category_id?: number
    department_id?: number
    custodian_user_id?: number
    page?: number
    size?: number
  }) {
    const q = buildQuery({
      search: params?.search,
      status: params?.status,
      category_id: params?.category_id,
      department_id: params?.department_id,
      custodian_user_id: params?.custodian_user_id,
      page: params?.page ?? 1,
      size: params?.size ?? 50,
    })
    return api.get<OpsPageData<ErpAsset>>(`/erp/assets/assets${q}`) as Promise<
      ErpApiResponse<OpsPageData<ErpAsset>>
    >
  },

  getAsset(id: number) {
    return api.get<ErpAsset>(`/erp/assets/assets/${id}`) as Promise<ErpApiResponse<ErpAsset>>
  },

  createAsset(payload: ErpAssetInput) {
    return api.post<ErpAsset>('/erp/assets/assets', payload) as Promise<ErpApiResponse<ErpAsset>>
  },

  updateAsset(id: number, payload: ErpAssetInput) {
    return api.put<ErpAsset>(`/erp/assets/assets/${id}`, payload) as Promise<
      ErpApiResponse<ErpAsset>
    >
  },

  deleteAsset(id: number) {
    return api.delete<unknown>(`/erp/assets/assets/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  activateAsset(id: number) {
    return api.post<ErpAsset>(`/erp/assets/assets/${id}/activate`, {}) as Promise<
      ErpApiResponse<ErpAsset>
    >
  },

  listDepreciationSchedules(params?: { asset_id?: number; period?: string; status?: string }) {
    const q = buildQuery({
      asset_id: params?.asset_id,
      period: params?.period,
      status: params?.status,
    })
    return api.get<ErpAssetDepreciationSchedule[]>(
      `/erp/assets/depreciation/schedules${q}`,
    ) as Promise<ErpApiResponse<ErpAssetDepreciationSchedule[]>>
  },

  runMonthlyDepreciation(payload?: ErpAssetRunDepreciationInput) {
    return api.post<ErpAssetRunDepreciationResult>(
      '/erp/assets/depreciation/run-monthly',
      payload ?? {},
    ) as Promise<ErpApiResponse<ErpAssetRunDepreciationResult>>
  },

  listAssetMovements(assetId?: number) {
    const q = buildQuery({ asset_id: assetId })
    return api.get<ErpAssetMovement[]>(`/erp/assets/movements${q}`) as Promise<
      ErpApiResponse<ErpAssetMovement[]>
    >
  },

  createAssetMovement(payload: ErpAssetMovementInput) {
    return api.post<ErpAssetMovement>('/erp/assets/movements', payload) as Promise<
      ErpApiResponse<ErpAssetMovement>
    >
  },

  listAssetMaintenance(params?: { asset_id?: number; status?: string }) {
    const q = buildQuery({
      asset_id: params?.asset_id,
      status: params?.status,
    })
    return api.get<ErpAssetMaintenance[]>(`/erp/assets/maintenance${q}`) as Promise<
      ErpApiResponse<ErpAssetMaintenance[]>
    >
  },

  createAssetMaintenance(payload: ErpAssetMaintenanceInput) {
    return api.post<ErpAssetMaintenance>('/erp/assets/maintenance', payload) as Promise<
      ErpApiResponse<ErpAssetMaintenance>
    >
  },

  updateAssetMaintenance(id: number, payload: ErpAssetMaintenanceInput) {
    return api.put<ErpAssetMaintenance>(`/erp/assets/maintenance/${id}`, payload) as Promise<
      ErpApiResponse<ErpAssetMaintenance>
    >
  },

  deleteAssetMaintenance(id: number) {
    return api.delete<unknown>(`/erp/assets/maintenance/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  // ==========================================================================
  // 5. Cross-Module Shared Pickers (Graceful Fallback When Optional/Restricted)
  // ==========================================================================
  async listShareableUsers(): Promise<OpsUserOption[]> {
    try {
      const res = await api.get<OpsUserOption[]>('/users/shareable')
      return res.code === 0 && Array.isArray(res.data) ? res.data : []
    } catch {
      return []
    }
  },

  async listDepartments(): Promise<OpsDepartmentOption[]> {
    try {
      const res = await api.get<OpsDepartmentOption[]>('/departments')
      return res.code === 0 && Array.isArray(res.data) ? res.data : []
    } catch {
      return []
    }
  },

  async listTradeCustomers(search = ''): Promise<OpsCustomerOption[]> {
    try {
      const q = buildQuery({ search })
      const res = await api.get<OpsCustomerOption[]>(`/trade/customers${q}`)
      return res.code === 0 && Array.isArray(res.data) ? res.data : []
    } catch {
      return []
    }
  },

  async listTradeOrders(params?: { customer_id?: number; search?: string }): Promise<OpsOrderOption[]> {
    try {
      const q = buildQuery({ customer_id: params?.customer_id, search: params?.search })
      const res = await api.get<OpsOrderOption[]>(`/trade/orders${q}`)
      return res.code === 0 && Array.isArray(res.data) ? res.data : []
    } catch {
      return []
    }
  },

  async listTradeSuppliers(search = ''): Promise<OpsSupplierOption[]> {
    try {
      const q = buildQuery({ search })
      const res = await api.get<OpsSupplierOption[]>(`/trade/suppliers${q}`)
      return res.code === 0 && Array.isArray(res.data) ? res.data : []
    } catch {
      return []
    }
  },

  async listWmsWarehouses(): Promise<Array<{ id: number; name: string; code?: string }>> {
    try {
      const res = await api.get<Array<{ id: number; name: string; code?: string }>>(
        '/erp/wms/warehouses?format=flat&active_only=true',
      )
      return res.code === 0 && Array.isArray(res.data) ? res.data : []
    } catch {
      return []
    }
  },

  async listWmsItems(q = ''): Promise<Array<{ id: number; item_code: string; item_name: string }>> {
    try {
      const qs = buildQuery({ q, page: 1, size: 100 })
      const res = await api.get<OpsPageData<{ id: number; item_code: string; item_name: string }>>(
        `/erp/wms/items${qs}`,
      )
      return res.code === 0 && Array.isArray(res.data?.list) ? res.data.list : []
    } catch {
      return []
    }
  },
}

export default opsApi
