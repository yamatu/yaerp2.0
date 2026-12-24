import api from '@/lib/api'
import type { ErpApiResponse } from '@/types/erpPlatform'
import type {
  ErpBom,
  ErpBomExplosionResult,
  ErpBomInput,
  ErpJobCard,
  ErpJobCardInput,
  ErpMfgDashboard,
  ErpOperation,
  ErpOperationInput,
  ErpProductionPlan,
  ErpProductionPlanInput,
  ErpQcDashboard,
  ErpQcInspection,
  ErpQcInspectionInput,
  ErpQcNcr,
  ErpQcNcrInput,
  ErpQcTemplate,
  ErpQcTemplateInput,
  ErpRouting,
  ErpRoutingInput,
  ErpSubcontractOrder,
  ErpSubcontractOrderInput,
  ErpSubcontractReceipt,
  ErpSubcontractReceiptInput,
  ErpWorkOrder,
  ErpWorkOrderInput,
  ErpWorkstation,
  ErpWorkstationInput,
  JobCardTimerActionRequest,
  LookupItemOption,
  LookupSupplierOption,
  LookupTradeOrderOption,
  LookupUserOption,
  LookupWarehouseOption,
  MrpComputeResponse,
  MrpGenerateRequest,
  MrpGenerateResponse,
  QcNcrCloseRequest,
  QcSubmitInspectionRequest,
  SubcontractIssueMaterialsRequest,
  WorkOrderCompleteRequest,
  WorkOrderIssueMaterialsRequest,
} from '@/types/erpMfgQc'

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const sp = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue
    sp.set(k, String(v))
  }
  const s = sp.toString()
  return s ? `?${s}` : ''
}

export const mfgApi = {
  /* ---------------- Dashboard ---------------- */
  getDashboard() {
    return api.get<ErpMfgDashboard>('/erp/mfg/dashboard') as Promise<ErpApiResponse<ErpMfgDashboard>>
  },

  /* ---------------- Workstations ---------------- */
  listWorkstations(params?: { status?: string; search?: string }) {
    return api.get<ErpWorkstation[]>(`/erp/mfg/workstations${buildQuery(params || {})}`) as Promise<
      ErpApiResponse<ErpWorkstation[]>
    >
  },
  createWorkstation(payload: ErpWorkstationInput) {
    return api.post<ErpWorkstation>('/erp/mfg/workstations', payload) as Promise<ErpApiResponse<ErpWorkstation>>
  },
  updateWorkstation(id: number, payload: ErpWorkstationInput) {
    return api.put<ErpWorkstation>(`/erp/mfg/workstations/${id}`, payload) as Promise<ErpApiResponse<ErpWorkstation>>
  },
  deleteWorkstation(id: number) {
    return api.delete<unknown>(`/erp/mfg/workstations/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  /* ---------------- Operations ---------------- */
  listOperations(params?: { search?: string }) {
    return api.get<ErpOperation[]>(`/erp/mfg/operations${buildQuery(params || {})}`) as Promise<
      ErpApiResponse<ErpOperation[]>
    >
  },
  createOperation(payload: ErpOperationInput) {
    return api.post<ErpOperation>('/erp/mfg/operations', payload) as Promise<ErpApiResponse<ErpOperation>>
  },
  updateOperation(id: number, payload: ErpOperationInput) {
    return api.put<ErpOperation>(`/erp/mfg/operations/${id}`, payload) as Promise<ErpApiResponse<ErpOperation>>
  },
  deleteOperation(id: number) {
    return api.delete<unknown>(`/erp/mfg/operations/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  /* ---------------- Routings ---------------- */
  listRoutings(params?: { search?: string }) {
    return api.get<ErpRouting[]>(`/erp/mfg/routings${buildQuery(params || {})}`) as Promise<
      ErpApiResponse<ErpRouting[]>
    >
  },
  createRouting(payload: ErpRoutingInput) {
    return api.post<ErpRouting>('/erp/mfg/routings', payload) as Promise<ErpApiResponse<ErpRouting>>
  },
  updateRouting(id: number, payload: ErpRoutingInput) {
    return api.put<ErpRouting>(`/erp/mfg/routings/${id}`, payload) as Promise<ErpApiResponse<ErpRouting>>
  },
  deleteRouting(id: number) {
    return api.delete<unknown>(`/erp/mfg/routings/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  /* ---------------- Multi-level BOMs ---------------- */
  listBoms(params?: { search?: string; status?: string; item_id?: number; active?: boolean }) {
    return api.get<ErpBom[]>(`/erp/mfg/boms${buildQuery(params || {})}`) as Promise<ErpApiResponse<ErpBom[]>>
  },
  getBom(id: number) {
    return api.get<ErpBom>(`/erp/mfg/boms/${id}`) as Promise<ErpApiResponse<ErpBom>>
  },
  createBom(payload: ErpBomInput) {
    return api.post<ErpBom>('/erp/mfg/boms', payload) as Promise<ErpApiResponse<ErpBom>>
  },
  updateBom(id: number, payload: ErpBomInput) {
    return api.put<ErpBom>(`/erp/mfg/boms/${id}`, payload) as Promise<ErpApiResponse<ErpBom>>
  },
  deleteBom(id: number) {
    return api.delete<unknown>(`/erp/mfg/boms/${id}`) as Promise<ErpApiResponse<unknown>>
  },
  submitBom(id: number) {
    return api.post<ErpBom>(`/erp/mfg/boms/${id}/submit`, {}) as Promise<ErpApiResponse<ErpBom>>
  },
  explodeBom(id: number, qty?: number) {
    const q = qty && qty > 0 ? `?qty=${encodeURIComponent(String(qty))}` : ''
    return api.get<ErpBomExplosionResult>(`/erp/mfg/boms/${id}/explode${q}`) as Promise<
      ErpApiResponse<ErpBomExplosionResult>
    >
  },
  recalcBomCost(id: number) {
    return api.post<ErpBom>(`/erp/mfg/boms/${id}/recalc-cost`, {}) as Promise<ErpApiResponse<ErpBom>>
  },

  /* ---------------- Production Plans (MRP) ---------------- */
  listProductionPlans(params?: { status?: string; search?: string }) {
    return api.get<ErpProductionPlan[]>(`/erp/mfg/production-plans${buildQuery(params || {})}`) as Promise<
      ErpApiResponse<ErpProductionPlan[]>
    >
  },
  getProductionPlan(id: number) {
    return api.get<ErpProductionPlan>(`/erp/mfg/production-plans/${id}`) as Promise<ErpApiResponse<ErpProductionPlan>>
  },
  createProductionPlan(payload: ErpProductionPlanInput) {
    return api.post<ErpProductionPlan>('/erp/mfg/production-plans', payload) as Promise<
      ErpApiResponse<ErpProductionPlan>
    >
  },
  updateProductionPlan(id: number, payload: ErpProductionPlanInput) {
    return api.put<ErpProductionPlan>(`/erp/mfg/production-plans/${id}`, payload) as Promise<
      ErpApiResponse<ErpProductionPlan>
    >
  },
  deleteProductionPlan(id: number) {
    return api.delete<unknown>(`/erp/mfg/production-plans/${id}`) as Promise<ErpApiResponse<unknown>>
  },
  computeMrp(id: number) {
    return api.post<MrpComputeResponse>(`/erp/mfg/production-plans/${id}/compute-mrp`, {}) as Promise<
      ErpApiResponse<MrpComputeResponse>
    >
  },
  generateFromPlan(id: number, payload?: MrpGenerateRequest) {
    return api.post<MrpGenerateResponse>(`/erp/mfg/production-plans/${id}/generate`, payload || {}) as Promise<
      ErpApiResponse<MrpGenerateResponse>
    >
  },

  /* ---------------- Work Orders ---------------- */
  listWorkOrders(params?: { search?: string; status?: string; trade_order_id?: number; bom_id?: number }) {
    return api.get<ErpWorkOrder[]>(`/erp/mfg/work-orders${buildQuery(params || {})}`) as Promise<
      ErpApiResponse<ErpWorkOrder[]>
    >
  },
  getWorkOrder(id: number) {
    return api.get<ErpWorkOrder>(`/erp/mfg/work-orders/${id}`) as Promise<ErpApiResponse<ErpWorkOrder>>
  },
  createWorkOrder(payload: ErpWorkOrderInput) {
    return api.post<ErpWorkOrder>('/erp/mfg/work-orders', payload) as Promise<ErpApiResponse<ErpWorkOrder>>
  },
  updateWorkOrder(id: number, payload: ErpWorkOrderInput) {
    return api.put<ErpWorkOrder>(`/erp/mfg/work-orders/${id}`, payload) as Promise<ErpApiResponse<ErpWorkOrder>>
  },
  deleteWorkOrder(id: number) {
    return api.delete<unknown>(`/erp/mfg/work-orders/${id}`) as Promise<ErpApiResponse<unknown>>
  },
  startWorkOrder(id: number) {
    return api.post<ErpWorkOrder>(`/erp/mfg/work-orders/${id}/start`, {}) as Promise<ErpApiResponse<ErpWorkOrder>>
  },
  issueWorkOrderMaterials(id: number, payload?: WorkOrderIssueMaterialsRequest) {
    return api.post<ErpWorkOrder>(`/erp/mfg/work-orders/${id}/issue-materials`, payload || {}) as Promise<
      ErpApiResponse<ErpWorkOrder>
    >
  },
  completeWorkOrder(id: number, payload: WorkOrderCompleteRequest) {
    return api.post<ErpWorkOrder>(`/erp/mfg/work-orders/${id}/complete`, payload) as Promise<
      ErpApiResponse<ErpWorkOrder>
    >
  },
  stopWorkOrder(id: number) {
    return api.post<ErpWorkOrder>(`/erp/mfg/work-orders/${id}/stop`, {}) as Promise<ErpApiResponse<ErpWorkOrder>>
  },
  cancelWorkOrder(id: number) {
    return api.post<ErpWorkOrder>(`/erp/mfg/work-orders/${id}/cancel`, {}) as Promise<ErpApiResponse<ErpWorkOrder>>
  },

  /* ---------------- Job Cards ---------------- */
  listJobCards(params?: { work_order_id?: number; status?: string }) {
    return api.get<ErpJobCard[]>(`/erp/mfg/job-cards${buildQuery(params || {})}`) as Promise<
      ErpApiResponse<ErpJobCard[]>
    >
  },
  getJobCard(id: number) {
    return api.get<ErpJobCard>(`/erp/mfg/job-cards/${id}`) as Promise<ErpApiResponse<ErpJobCard>>
  },
  createJobCard(payload: ErpJobCardInput) {
    return api.post<ErpJobCard>('/erp/mfg/job-cards', payload) as Promise<ErpApiResponse<ErpJobCard>>
  },
  updateJobCard(id: number, payload: ErpJobCardInput) {
    return api.put<ErpJobCard>(`/erp/mfg/job-cards/${id}`, payload) as Promise<ErpApiResponse<ErpJobCard>>
  },
  deleteJobCard(id: number) {
    return api.delete<unknown>(`/erp/mfg/job-cards/${id}`) as Promise<ErpApiResponse<unknown>>
  },
  startJobCardTimer(id: number, payload?: JobCardTimerActionRequest) {
    return api.post<ErpJobCard>(`/erp/mfg/job-cards/${id}/start-timer`, payload || {}) as Promise<
      ErpApiResponse<ErpJobCard>
    >
  },
  pauseJobCardTimer(id: number, payload?: JobCardTimerActionRequest) {
    return api.post<ErpJobCard>(`/erp/mfg/job-cards/${id}/pause-timer`, payload || {}) as Promise<
      ErpApiResponse<ErpJobCard>
    >
  },
  completeJobCard(id: number, payload?: JobCardTimerActionRequest) {
    return api.post<ErpJobCard>(`/erp/mfg/job-cards/${id}/complete`, payload || {}) as Promise<
      ErpApiResponse<ErpJobCard>
    >
  },

  /* ---------------- Subcontracting Orders & Receipts ---------------- */
  listSubcontractOrders(params?: { status?: string; search?: string }) {
    return api.get<ErpSubcontractOrder[]>(`/erp/mfg/subcontract-orders${buildQuery(params || {})}`) as Promise<
      ErpApiResponse<ErpSubcontractOrder[]>
    >
  },
  getSubcontractOrder(id: number) {
    return api.get<ErpSubcontractOrder>(`/erp/mfg/subcontract-orders/${id}`) as Promise<
      ErpApiResponse<ErpSubcontractOrder>
    >
  },
  createSubcontractOrder(payload: ErpSubcontractOrderInput) {
    return api.post<ErpSubcontractOrder>('/erp/mfg/subcontract-orders', payload) as Promise<
      ErpApiResponse<ErpSubcontractOrder>
    >
  },
  updateSubcontractOrder(id: number, payload: ErpSubcontractOrderInput) {
    return api.put<ErpSubcontractOrder>(`/erp/mfg/subcontract-orders/${id}`, payload) as Promise<
      ErpApiResponse<ErpSubcontractOrder>
    >
  },
  deleteSubcontractOrder(id: number) {
    return api.delete<unknown>(`/erp/mfg/subcontract-orders/${id}`) as Promise<ErpApiResponse<unknown>>
  },
  submitSubcontractOrder(id: number) {
    return api.post<ErpSubcontractOrder>(`/erp/mfg/subcontract-orders/${id}/submit`, {}) as Promise<
      ErpApiResponse<ErpSubcontractOrder>
    >
  },
  issueSubcontractMaterials(id: number, payload?: SubcontractIssueMaterialsRequest) {
    return api.post<ErpSubcontractOrder>(`/erp/mfg/subcontract-orders/${id}/issue-materials`, payload || {}) as Promise<
      ErpApiResponse<ErpSubcontractOrder>
    >
  },

  listSubcontractReceipts(params?: { subcontract_order_id?: number }) {
    return api.get<ErpSubcontractReceipt[]>(`/erp/mfg/subcontract-receipts${buildQuery(params || {})}`) as Promise<
      ErpApiResponse<ErpSubcontractReceipt[]>
    >
  },
  getSubcontractReceipt(id: number) {
    return api.get<ErpSubcontractReceipt>(`/erp/mfg/subcontract-receipts/${id}`) as Promise<
      ErpApiResponse<ErpSubcontractReceipt>
    >
  },
  createSubcontractReceipt(payload: ErpSubcontractReceiptInput) {
    return api.post<ErpSubcontractReceipt>('/erp/mfg/subcontract-receipts', payload) as Promise<
      ErpApiResponse<ErpSubcontractReceipt>
    >
  },
  submitSubcontractReceipt(id: number, payload?: { allow_negative?: boolean }) {
    return api.post<ErpSubcontractReceipt>(`/erp/mfg/subcontract-receipts/${id}/submit`, payload || {}) as Promise<
      ErpApiResponse<ErpSubcontractReceipt>
    >
  },
}

export const qcApi = {
  /* ---------------- Dashboard ---------------- */
  getDashboard() {
    return api.get<ErpQcDashboard>('/erp/qc/dashboard') as Promise<ErpApiResponse<ErpQcDashboard>>
  },

  /* ---------------- QC Templates ---------------- */
  listTemplates(params?: { inspection_type?: string; search?: string }) {
    return api.get<ErpQcTemplate[]>(`/erp/qc/templates${buildQuery(params || {})}`) as Promise<
      ErpApiResponse<ErpQcTemplate[]>
    >
  },
  createTemplate(payload: ErpQcTemplateInput) {
    return api.post<ErpQcTemplate>('/erp/qc/templates', payload) as Promise<ErpApiResponse<ErpQcTemplate>>
  },
  updateTemplate(id: number, payload: ErpQcTemplateInput) {
    return api.put<ErpQcTemplate>(`/erp/qc/templates/${id}`, payload) as Promise<ErpApiResponse<ErpQcTemplate>>
  },
  deleteTemplate(id: number) {
    return api.delete<unknown>(`/erp/qc/templates/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  /* ---------------- QC Inspections ---------------- */
  listInspections(params?: {
    search?: string
    inspection_type?: string
    source_type?: string
    source_id?: number
    doc_status?: string
    result?: string
    supplier_id?: number
  }) {
    return api.get<ErpQcInspection[]>(`/erp/qc/inspections${buildQuery(params || {})}`) as Promise<
      ErpApiResponse<ErpQcInspection[]>
    >
  },
  getInspection(id: number) {
    return api.get<ErpQcInspection>(`/erp/qc/inspections/${id}`) as Promise<ErpApiResponse<ErpQcInspection>>
  },
  createInspection(payload: ErpQcInspectionInput) {
    return api.post<ErpQcInspection>('/erp/qc/inspections', payload) as Promise<ErpApiResponse<ErpQcInspection>>
  },
  updateInspection(id: number, payload: ErpQcInspectionInput) {
    return api.put<ErpQcInspection>(`/erp/qc/inspections/${id}`, payload) as Promise<ErpApiResponse<ErpQcInspection>>
  },
  deleteInspection(id: number) {
    return api.delete<unknown>(`/erp/qc/inspections/${id}`) as Promise<ErpApiResponse<unknown>>
  },
  submitInspection(id: number, payload?: QcSubmitInspectionRequest) {
    return api.post<ErpQcInspection>(`/erp/qc/inspections/${id}/submit`, payload || {}) as Promise<
      ErpApiResponse<ErpQcInspection>
    >
  },

  /* ---------------- NCR / CAPA ---------------- */
  listNcrs(params?: {
    search?: string
    status?: string
    severity?: string
    disposition?: string
    supplier_id?: number
  }) {
    return api.get<ErpQcNcr[]>(`/erp/qc/ncrs${buildQuery(params || {})}`) as Promise<ErpApiResponse<ErpQcNcr[]>>
  },
  getNcr(id: number) {
    return api.get<ErpQcNcr>(`/erp/qc/ncrs/${id}`) as Promise<ErpApiResponse<ErpQcNcr>>
  },
  createNcr(payload: ErpQcNcrInput) {
    return api.post<ErpQcNcr>('/erp/qc/ncrs', payload) as Promise<ErpApiResponse<ErpQcNcr>>
  },
  updateNcr(id: number, payload: ErpQcNcrInput) {
    return api.put<ErpQcNcr>(`/erp/qc/ncrs/${id}`, payload) as Promise<ErpApiResponse<ErpQcNcr>>
  },
  deleteNcr(id: number) {
    return api.delete<unknown>(`/erp/qc/ncrs/${id}`) as Promise<ErpApiResponse<unknown>>
  },
  closeNcr(id: number, payload: QcNcrCloseRequest) {
    return api.post<ErpQcNcr>(`/erp/qc/ncrs/${id}/close`, payload) as Promise<ErpApiResponse<ErpQcNcr>>
  },
}

/* -------------------------------------------------------------------------- */
/* Graceful Cross-Module Lookup Loaders (Never Throw When Module Disabled)    */
/* -------------------------------------------------------------------------- */

export async function fetchLookupItems(): Promise<LookupItemOption[]> {
  try {
    const res = await api.get<{ list?: LookupItemOption[] } | LookupItemOption[]>('/erp/wms/items?page=1&size=200')
    if (res.code !== 0 || !res.data) return []
    if (Array.isArray(res.data)) return res.data
    return Array.isArray(res.data.list) ? res.data.list : []
  } catch {
    return []
  }
}

export async function fetchLookupWarehouses(): Promise<LookupWarehouseOption[]> {
  try {
    const res = await api.get<LookupWarehouseOption[]>('/erp/wms/warehouses?format=flat&active_only=true')
    if (res.code !== 0 || !Array.isArray(res.data)) return []
    return res.data
  } catch {
    return []
  }
}

export async function fetchLookupSuppliers(): Promise<LookupSupplierOption[]> {
  try {
    const res = await api.get<LookupSupplierOption[] | { list?: LookupSupplierOption[] }>('/trade/suppliers')
    if (res.code !== 0 || !res.data) return []
    if (Array.isArray(res.data)) return res.data
    return Array.isArray(res.data.list) ? res.data.list : []
  } catch {
    return []
  }
}

export async function fetchLookupTradeOrders(): Promise<LookupTradeOrderOption[]> {
  try {
    const res = await api.get<
      | { list?: Array<{ id: number; order_no: string; customer_name?: string; status?: string }> }
      | Array<{ id: number; order_no: string; customer_name?: string; status?: string }>
    >('/trade/orders?page=1&size=100')
    if (res.code !== 0 || !res.data) return []
    const rows = Array.isArray(res.data) ? res.data : Array.isArray(res.data.list) ? res.data.list : []
    return rows.map((r) => ({
      id: r.id,
      order_no: r.order_no,
      customer_name: r.customer_name,
      status: r.status,
    }))
  } catch {
    return []
  }
}

export async function fetchLookupUsers(): Promise<LookupUserOption[]> {
  try {
    const res = await api.get<LookupUserOption[]>('/users/shareable')
    if (res.code !== 0 || !Array.isArray(res.data)) return []
    return res.data
  } catch {
    return []
  }
}

export async function uploadQcPhoto(file: File): Promise<{ id: number; url: string } | null> {
  const res = await api.upload(file)
  if (res.code === 0 && res.data) {
    return res.data
  }
  throw new Error(res.message || '图片上传失败')
}
