import api from '@/lib/api'
import type {
  CompanyMode,
  ErpApiResponse,
  ErpBootstrapData,
  ErpBranch,
  ErpCompanyProfile,
  ErpCurrencyRate,
  ErpCustomField,
  ErpDepartmentNode,
  ErpDocumentActivity,
  ErpDocumentLink,
  ErpDocumentLinksResponse,
  ErpModuleConfig,
  ErpNamingPreviewResponse,
  ErpNamingSeries,
  ErpOnboardingStatus,
  ErpPrintRenderResponse,
  ErpPrintTemplate,
  ErpRolePermission,
  ErpRolePermissionMatrixResponse,
  ErpSavedView,
  ErpSearchResponse,
  ErpTermsTemplate,
  ErpTerritory,
  ErpUom,
  ErpUomConversion,
  ErpUomListResponse,
  ErpWorkflowDefinition,
  ErpWorkflowTask,
  ErpWorkflowTaskPage,
  ErpWorkspaceSummary,
  SwitchErpModeResult,
} from '@/types/erpPlatform'

export const PLATFORM_CONFIG_CHANGED_EVENT = 'yaerp:platform-config-changed'

export function notifyPlatformConfigChanged() {
  api.invalidateReadCache('/platform/bootstrap')
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PLATFORM_CONFIG_CHANGED_EVENT))
  }
}

export const platformApi = {
  /* ---------------- Bootstrap & Workspace ---------------- */
  getBootstrap(options?: { skipCache?: boolean }) {
    return api.get<ErpBootstrapData>('/platform/bootstrap', options) as Promise<ErpApiResponse<ErpBootstrapData>>
  },

  getWorkspaceSummary() {
    return api.get<ErpWorkspaceSummary>('/platform/workspace/summary') as Promise<ErpApiResponse<ErpWorkspaceSummary>>
  },

  search(q: string, limit = 20, signal?: AbortSignal) {
    const params = new URLSearchParams({ q, limit: String(limit) })
    return api.get<ErpSearchResponse>(`/platform/search?${params.toString()}`, { signal }) as Promise<
      ErpApiResponse<ErpSearchResponse>
    >
  },

  /* ---------------- Company Profile, Onboarding, Mode & Modules ---------------- */
  getCompany() {
    return api.get<ErpCompanyProfile>('/platform/company') as Promise<ErpApiResponse<ErpCompanyProfile>>
  },

  updateCompany(payload: Partial<ErpCompanyProfile>) {
    return api.put<ErpCompanyProfile>('/platform/company', payload) as Promise<ErpApiResponse<ErpCompanyProfile>>
  },

  updateOnboarding(payload: { dismissed?: boolean; steps?: Record<string, boolean> }) {
    return api.put<ErpOnboardingStatus>('/platform/company/onboarding', payload) as Promise<
      ErpApiResponse<ErpOnboardingStatus>
    >
  },

  switchMode(payload: {
    company_mode: CompanyMode
    modules?: Record<string, boolean>
    preview?: boolean
  }) {
    return api.post<SwitchErpModeResult>('/platform/mode', payload) as Promise<ErpApiResponse<SwitchErpModeResult>>
  },

  listModules() {
    return api.get<ErpModuleConfig[]>('/platform/modules') as Promise<ErpApiResponse<ErpModuleConfig[]>>
  },

  updateModule(moduleKey: string, payload: { enabled?: boolean; config_json?: Record<string, unknown> }) {
    return api.put<ErpModuleConfig>(`/platform/modules/${encodeURIComponent(moduleKey)}`, payload) as Promise<
      ErpApiResponse<ErpModuleConfig>
    >
  },

  /* ---------------- Setup Masters ---------------- */
  listUoms() {
    return api.get<ErpUomListResponse>('/platform/masters/uoms') as Promise<ErpApiResponse<ErpUomListResponse>>
  },
  createUom(payload: {
    code: string
    name: string
    category?: string
    must_be_whole_number?: boolean
    enabled?: boolean
  }) {
    return api.post<ErpUom>('/platform/masters/uoms', payload) as Promise<ErpApiResponse<ErpUom>>
  },
  updateUom(id: number, payload: Partial<ErpUom>) {
    return api.put<ErpUom>(`/platform/masters/uoms/${id}`, payload) as Promise<ErpApiResponse<ErpUom>>
  },
  deleteUom(id: number) {
    return api.delete<unknown>(`/platform/masters/uoms/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  upsertUomConversion(payload: { from_uom: string; to_uom: string; factor: number }) {
    return api.post<ErpUomConversion>('/platform/masters/uom-conversions', payload) as Promise<
      ErpApiResponse<ErpUomConversion>
    >
  },
  deleteUomConversion(id: number) {
    return api.delete<unknown>(`/platform/masters/uom-conversions/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  listCurrencyRates() {
    return api.get<ErpCurrencyRate[]>('/platform/masters/currencies') as Promise<ErpApiResponse<ErpCurrencyRate[]>>
  },
  createCurrencyRate(payload: {
    from_currency: string
    to_currency?: string
    rate: number
    effective_date?: string
    for_buying?: boolean
    for_selling?: boolean
    notes?: string
  }) {
    return api.post<ErpCurrencyRate>('/platform/masters/currencies', payload) as Promise<
      ErpApiResponse<ErpCurrencyRate>
    >
  },
  deleteCurrencyRate(id: number) {
    return api.delete<unknown>(`/platform/masters/currencies/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  listTerritories() {
    return api.get<ErpTerritory[]>('/platform/masters/territories') as Promise<ErpApiResponse<ErpTerritory[]>>
  },
  createTerritory(payload: { name: string; parent_id?: number | null; is_group?: boolean; sort_order?: number }) {
    return api.post<ErpTerritory>('/platform/masters/territories', payload) as Promise<ErpApiResponse<ErpTerritory>>
  },
  updateTerritory(id: number, payload: Partial<ErpTerritory>) {
    return api.put<ErpTerritory>(`/platform/masters/territories/${id}`, payload) as Promise<
      ErpApiResponse<ErpTerritory>
    >
  },
  deleteTerritory(id: number) {
    return api.delete<unknown>(`/platform/masters/territories/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  listBranches() {
    return api.get<ErpBranch[]>('/platform/masters/branches') as Promise<ErpApiResponse<ErpBranch[]>>
  },
  createBranch(payload: {
    code: string
    name: string
    address?: string
    phone?: string
    manager_id?: number | null
    enabled?: boolean
  }) {
    return api.post<ErpBranch>('/platform/masters/branches', payload) as Promise<ErpApiResponse<ErpBranch>>
  },
  updateBranch(id: number, payload: Partial<ErpBranch>) {
    return api.put<ErpBranch>(`/platform/masters/branches/${id}`, payload) as Promise<ErpApiResponse<ErpBranch>>
  },
  deleteBranch(id: number) {
    return api.delete<unknown>(`/platform/masters/branches/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  listTerms(scope?: string) {
    const query = scope ? `?scope=${encodeURIComponent(scope)}` : ''
    return api.get<ErpTermsTemplate[]>(`/platform/masters/terms${query}`) as Promise<
      ErpApiResponse<ErpTermsTemplate[]>
    >
  },
  createTerms(payload: {
    title: string
    scope?: string
    content?: string
    is_default?: boolean
    enabled?: boolean
  }) {
    return api.post<ErpTermsTemplate>('/platform/masters/terms', payload) as Promise<ErpApiResponse<ErpTermsTemplate>>
  },
  updateTerms(id: number, payload: Partial<ErpTermsTemplate>) {
    return api.put<ErpTermsTemplate>(`/platform/masters/terms/${id}`, payload) as Promise<
      ErpApiResponse<ErpTermsTemplate>
    >
  },
  deleteTerms(id: number) {
    return api.delete<unknown>(`/platform/masters/terms/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  listDepartments() {
    return api.get<ErpDepartmentNode[]>('/platform/masters/departments') as Promise<
      ErpApiResponse<ErpDepartmentNode[]>
    >
  },
  updateDepartment(
    id: number,
    payload: {
      name: string
      description?: string
      code?: string
      parent_id?: number | null
      manager_user_id?: number | null
      sort_order?: number
    },
  ) {
    return api.put<ErpDepartmentNode>(`/platform/masters/departments/${id}`, payload) as Promise<
      ErpApiResponse<ErpDepartmentNode>
    >
  },

  /* ---------------- Naming Series ---------------- */
  listNamingSeries() {
    return api.get<ErpNamingSeries[]>('/platform/naming-series') as Promise<ErpApiResponse<ErpNamingSeries[]>>
  },
  updateNamingSeries(
    doctype: string,
    payload: Pick<ErpNamingSeries, 'label' | 'pattern' | 'reset_period' | 'padding'>,
  ) {
    return api.put<ErpNamingSeries>(`/platform/naming-series/${encodeURIComponent(doctype)}`, payload) as Promise<
      ErpApiResponse<ErpNamingSeries>
    >
  },
  previewNamingSeries(payload: { pattern: string; reset_period?: string; padding: number; seq?: number }) {
    return api.post<ErpNamingPreviewResponse>('/platform/naming-series/preview', payload) as Promise<
      ErpApiResponse<ErpNamingPreviewResponse>
    >
  },

  /* ---------------- Custom Fields ---------------- */
  listCustomFields(doctype?: string, enabledOnly = false) {
    const params = new URLSearchParams()
    if (doctype) params.set('doctype', doctype)
    if (enabledOnly) params.set('enabled_only', 'true')
    const query = params.toString() ? `?${params.toString()}` : ''
    return api.get<ErpCustomField[]>(`/platform/custom-fields${query}`) as Promise<ErpApiResponse<ErpCustomField[]>>
  },
  createCustomField(payload: Omit<ErpCustomField, 'id' | 'created_at' | 'updated_at' | 'created_by'>) {
    return api.post<ErpCustomField>('/platform/custom-fields', payload) as Promise<ErpApiResponse<ErpCustomField>>
  },
  updateCustomField(id: number, payload: Partial<ErpCustomField>) {
    return api.put<ErpCustomField>(`/platform/custom-fields/${id}`, payload) as Promise<ErpApiResponse<ErpCustomField>>
  },
  deleteCustomField(id: number) {
    return api.delete<unknown>(`/platform/custom-fields/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  /* ---------------- Document Links ---------------- */
  listLinks(doctype: string, docId: number) {
    const params = new URLSearchParams({ doctype, doc_id: String(docId) })
    return api.get<ErpDocumentLinksResponse>(`/platform/links?${params.toString()}`) as Promise<
      ErpApiResponse<ErpDocumentLinksResponse>
    >
  },
  createLink(payload: {
    source_doctype: string
    source_id: number
    source_no?: string
    target_doctype: string
    target_id: number
    target_no?: string
    link_type?: string
  }) {
    return api.post<ErpDocumentLink>('/platform/links', payload) as Promise<ErpApiResponse<ErpDocumentLink>>
  },
  deleteLink(id: number) {
    return api.delete<unknown>(`/platform/links/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  /* ---------------- Document Activities & Comments ---------------- */
  listActivities(doctype: string, docId: number, limit = 50) {
    const params = new URLSearchParams({ doctype, doc_id: String(docId), limit: String(limit) })
    return api.get<ErpDocumentActivity[]>(`/platform/activities?${params.toString()}`) as Promise<
      ErpApiResponse<ErpDocumentActivity[]>
    >
  },
  postComment(payload: {
    doctype: string
    doc_id: number
    doc_no?: string
    doc_href?: string
    content: string
    mentioned_user_ids?: number[]
    attachment_ids?: number[]
  }) {
    return api.post<ErpDocumentActivity>('/platform/activities', {
      ...payload,
      activity_type: 'comment',
    }) as Promise<ErpApiResponse<ErpDocumentActivity>>
  },

  /* ---------------- Workflows ---------------- */
  listWorkflowDefinitions(doctype?: string) {
    const query = doctype ? `?doctype=${encodeURIComponent(doctype)}` : ''
    return api.get<ErpWorkflowDefinition[]>(`/platform/workflows${query}`) as Promise<
      ErpApiResponse<ErpWorkflowDefinition[]>
    >
  },
  createWorkflowDefinition(payload: Omit<ErpWorkflowDefinition, 'id' | 'created_at' | 'updated_at' | 'created_by'>) {
    return api.post<ErpWorkflowDefinition>('/platform/workflows', payload) as Promise<
      ErpApiResponse<ErpWorkflowDefinition>
    >
  },
  updateWorkflowDefinition(id: number, payload: Partial<ErpWorkflowDefinition>) {
    return api.put<ErpWorkflowDefinition>(`/platform/workflows/${id}`, payload) as Promise<
      ErpApiResponse<ErpWorkflowDefinition>
    >
  },
  deleteWorkflowDefinition(id: number) {
    return api.delete<unknown>(`/platform/workflows/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  listWorkflowTasks(options?: { status?: string; page?: number; size?: number }) {
    const params = new URLSearchParams()
    if (options?.status) params.set('status', options.status)
    params.set('page', String(options?.page ?? 1))
    params.set('size', String(options?.size ?? 20))
    return api.get<ErpWorkflowTaskPage>(`/platform/workflow-tasks?${params.toString()}`) as Promise<
      ErpApiResponse<ErpWorkflowTaskPage>
    >
  },
  decideWorkflowTask(taskId: number, payload: { decision: 'approve' | 'reject'; comment?: string }) {
    return api.post<ErpWorkflowTask>(`/platform/workflow-tasks/${taskId}/decide`, payload) as Promise<
      ErpApiResponse<ErpWorkflowTask>
    >
  },

  /* ---------------- Print Templates ---------------- */
  listPrintTemplates(doctype?: string) {
    const query = doctype ? `?doctype=${encodeURIComponent(doctype)}` : ''
    return api.get<ErpPrintTemplate[]>(`/platform/print-templates${query}`) as Promise<
      ErpApiResponse<ErpPrintTemplate[]>
    >
  },
  createPrintTemplate(payload: Omit<ErpPrintTemplate, 'id' | 'created_at' | 'updated_at' | 'created_by'>) {
    return api.post<ErpPrintTemplate>('/platform/print-templates', payload) as Promise<
      ErpApiResponse<ErpPrintTemplate>
    >
  },
  updatePrintTemplate(id: number, payload: Partial<ErpPrintTemplate>) {
    return api.put<ErpPrintTemplate>(`/platform/print-templates/${id}`, payload) as Promise<
      ErpApiResponse<ErpPrintTemplate>
    >
  },
  deletePrintTemplate(id: number) {
    return api.delete<unknown>(`/platform/print-templates/${id}`) as Promise<ErpApiResponse<unknown>>
  },
  renderPrintTemplate(payload: {
    template_id?: number
    doctype: string
    module_key?: string
    doc_no?: string
    title?: string
    currency?: string
    amount?: number
    terms_id?: number
    variables?: Record<string, unknown>
  }) {
    return api.post<ErpPrintRenderResponse>('/platform/print-templates/render', payload) as Promise<
      ErpApiResponse<ErpPrintRenderResponse>
    >
  },

  /* ---------------- Role Permissions Matrix ---------------- */
  getRolePermissionsMatrix() {
    return api.get<ErpRolePermissionMatrixResponse>('/platform/role-permissions') as Promise<
      ErpApiResponse<ErpRolePermissionMatrixResponse>
    >
  },
  saveRolePermissions(permissions: ErpRolePermission[]) {
    return api.put<unknown>('/platform/role-permissions', { permissions }) as Promise<ErpApiResponse<unknown>>
  },

  /* ---------------- Saved Views ---------------- */
  listSavedViews(doctype: string) {
    return api.get<ErpSavedView[]>(`/platform/saved-views?doctype=${encodeURIComponent(doctype)}`) as Promise<
      ErpApiResponse<ErpSavedView[]>
    >
  },
  createSavedView(payload: {
    doctype: string
    name: string
    view_mode: string
    filters_json: Record<string, unknown>
    columns_json: string[]
    is_shared: boolean
    is_default: boolean
  }) {
    return api.post<ErpSavedView>('/platform/saved-views', payload) as Promise<ErpApiResponse<ErpSavedView>>
  },
  updateSavedView(id: number, payload: Partial<ErpSavedView>) {
    return api.put<ErpSavedView>(`/platform/saved-views/${id}`, payload) as Promise<ErpApiResponse<ErpSavedView>>
  },
  deleteSavedView(id: number) {
    return api.delete<unknown>(`/platform/saved-views/${id}`) as Promise<ErpApiResponse<unknown>>
  },
}

export default platformApi
