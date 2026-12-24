import api from '@/lib/api'
import type { PageData, TradeCustomer } from '@/types'
import type {
  ErpApiResponse,
  ErpBlanketOrder,
  ErpBlanketOrderInput,
  ErpBuyingDashboard,
  ErpCrmActivity,
  ErpCrmActivityInput,
  ErpCrmCreditControl,
  ErpCrmCreditControlUpdate,
  ErpCrmDashboard,
  ErpCrmDueFollowupItem,
  ErpCrmLead,
  ErpCrmLeadConvertRequest,
  ErpCrmLeadConvertResult,
  ErpCrmLeadInput,
  ErpCrmLeadReleaseRequest,
  ErpCrmOpportunity,
  ErpCrmOpportunityConvertOrderRequest,
  ErpCrmOpportunityConvertOrderResult,
  ErpCrmOpportunityInput,
  ErpCrmOpportunityStageTransition,
  ErpCrmSalesStage,
  ErpCrmSalesStageInput,
  ErpFromLowStockRequest,
  ErpFromLowStockResult,
  ErpMaterialRequest,
  ErpMaterialRequestInput,
  ErpOrderSalesTeamMember,
  ErpPoConsolidateFromTradeRequest,
  ErpPoReceiveRequest,
  ErpPoReceiveResult,
  ErpPurchaseOrder,
  ErpPurchaseOrderInput,
  ErpRfq,
  ErpRfqAwardRequest,
  ErpRfqAwardResult,
  ErpRfqComparisonMatrix,
  ErpRfqInput,
  ErpRfqQuote,
  ErpRfqQuotesBatchInput,
  ErpSalesPartner,
  ErpSalesPartnerInput,
  ErpSupplierGovernance,
  ErpSupplierScorecard,
  ErpSupplierScorecardInput,
  ErpSupplierScorecardRecalcRequest,
  ErpSupplierScorecardRecalcResult,
} from '@/types/erpCrmBuying'

function buildQuery(params: Record<string, string | number | boolean | null | undefined>): string {
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue
    qs.set(k, String(v))
  }
  const str = qs.toString()
  return str ? `?${str}` : ''
}

export interface LookupWarehouse {
  id: number
  code: string
  name: string
  warehouse_type?: string
  is_rejected_warehouse?: boolean
}

export interface LookupWmsItem {
  id: number
  item_code: string
  item_name: string
  specification?: string
  stock_uom?: string
  default_sell_price?: number
  standard_cost?: number
  valuation_rate?: number
}

export interface LookupUser {
  id: number
  username: string
  email?: string
  avatar?: string
}

/* ============================================================================
 * CRM API (/api/erp/crm/*)
 * ========================================================================== */

export const crmApi = {
  getDashboard() {
    return api.get<ErpCrmDashboard>('/erp/crm/dashboard') as Promise<ErpApiResponse<ErpCrmDashboard>>
  },

  /* ---------------- Sales Stages ---------------- */
  listStages() {
    return api.get<ErpCrmSalesStage[]>('/erp/crm/stages') as Promise<ErpApiResponse<ErpCrmSalesStage[]>>
  },
  createStage(payload: ErpCrmSalesStageInput) {
    return api.post<ErpCrmSalesStage>('/erp/crm/stages', payload) as Promise<ErpApiResponse<ErpCrmSalesStage>>
  },
  updateStage(id: number, payload: ErpCrmSalesStageInput) {
    return api.put<ErpCrmSalesStage>(`/erp/crm/stages/${id}`, payload) as Promise<ErpApiResponse<ErpCrmSalesStage>>
  },
  deleteStage(id: number) {
    return api.delete<unknown>(`/erp/crm/stages/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  /* ---------------- Leads & Public Pool ---------------- */
  listLeads(params?: {
    search?: string
    status?: string
    qualification_status?: string
    source?: string
    owner_id?: number
    is_pool?: boolean
    page?: number
    size?: number
  }) {
    return api.get<PageData<ErpCrmLead>>(
      `/erp/crm/leads${buildQuery(params || {})}`,
    ) as Promise<ErpApiResponse<PageData<ErpCrmLead>>>
  },
  listLeadPool(params?: { search?: string; page?: number; size?: number }) {
    return api.get<PageData<ErpCrmLead>>(
      `/erp/crm/leads/pool${buildQuery(params || {})}`,
    ) as Promise<ErpApiResponse<PageData<ErpCrmLead>>>
  },
  getLead(id: number) {
    return api.get<ErpCrmLead>(`/erp/crm/leads/${id}`) as Promise<ErpApiResponse<ErpCrmLead>>
  },
  createLead(payload: ErpCrmLeadInput) {
    return api.post<ErpCrmLead>('/erp/crm/leads', payload) as Promise<ErpApiResponse<ErpCrmLead>>
  },
  updateLead(id: number, payload: ErpCrmLeadInput) {
    return api.put<ErpCrmLead>(`/erp/crm/leads/${id}`, payload) as Promise<ErpApiResponse<ErpCrmLead>>
  },
  deleteLead(id: number) {
    return api.delete<unknown>(`/erp/crm/leads/${id}`) as Promise<ErpApiResponse<unknown>>
  },
  claimLead(id: number) {
    return api.post<ErpCrmLead>(`/erp/crm/leads/${id}/claim`) as Promise<ErpApiResponse<ErpCrmLead>>
  },
  releaseLead(id: number, payload?: ErpCrmLeadReleaseRequest) {
    return api.post<ErpCrmLead>(`/erp/crm/leads/${id}/release`, payload || {}) as Promise<
      ErpApiResponse<ErpCrmLead>
    >
  },
  convertLead(id: number, payload: ErpCrmLeadConvertRequest) {
    return api.post<ErpCrmLeadConvertResult>(`/erp/crm/leads/${id}/convert`, payload) as Promise<
      ErpApiResponse<ErpCrmLeadConvertResult>
    >
  },

  /* ---------------- Opportunities ---------------- */
  listOpportunities(params?: {
    search?: string
    stage_id?: number
    status?: string
    owner_id?: number
    customer_id?: number
    page?: number
    size?: number
  }) {
    return api.get<PageData<ErpCrmOpportunity>>(
      `/erp/crm/opportunities${buildQuery(params || {})}`,
    ) as Promise<ErpApiResponse<PageData<ErpCrmOpportunity>>>
  },
  getOpportunity(id: number) {
    return api.get<ErpCrmOpportunity>(`/erp/crm/opportunities/${id}`) as Promise<
      ErpApiResponse<ErpCrmOpportunity>
    >
  },
  createOpportunity(payload: ErpCrmOpportunityInput) {
    return api.post<ErpCrmOpportunity>('/erp/crm/opportunities', payload) as Promise<
      ErpApiResponse<ErpCrmOpportunity>
    >
  },
  updateOpportunity(id: number, payload: ErpCrmOpportunityInput) {
    return api.put<ErpCrmOpportunity>(`/erp/crm/opportunities/${id}`, payload) as Promise<
      ErpApiResponse<ErpCrmOpportunity>
    >
  },
  transitionOpportunityStage(id: number, payload: ErpCrmOpportunityStageTransition) {
    return api.put<ErpCrmOpportunity>(`/erp/crm/opportunities/${id}/stage`, payload) as Promise<
      ErpApiResponse<ErpCrmOpportunity>
    >
  },
  deleteOpportunity(id: number) {
    return api.delete<unknown>(`/erp/crm/opportunities/${id}`) as Promise<ErpApiResponse<unknown>>
  },
  convertOpportunityToTradeOrder(id: number, payload?: ErpCrmOpportunityConvertOrderRequest) {
    return api.post<ErpCrmOpportunityConvertOrderResult>(
      `/erp/crm/opportunities/${id}/convert-to-trade-order`,
      payload || {},
    ) as Promise<ErpApiResponse<ErpCrmOpportunityConvertOrderResult>>
  },

  /* ---------------- Unified Follow-Up Activities ---------------- */
  listActivities(params?: {
    entity_type?: string
    entity_id?: number
    status?: string
    owner_id?: number
    page?: number
    size?: number
  }) {
    return api.get<PageData<ErpCrmActivity>>(
      `/erp/crm/activities${buildQuery(params || {})}`,
    ) as Promise<ErpApiResponse<PageData<ErpCrmActivity>>>
  },
  listDueToday() {
    return api.get<ErpCrmDueFollowupItem[]>('/erp/crm/activities/due-today') as Promise<
      ErpApiResponse<ErpCrmDueFollowupItem[]>
    >
  },
  createActivity(payload: ErpCrmActivityInput) {
    return api.post<ErpCrmActivity>('/erp/crm/activities', payload) as Promise<
      ErpApiResponse<ErpCrmActivity>
    >
  },
  updateActivity(
    id: number,
    payload: { status?: string; summary?: string; outcome?: string; next_followup_at?: string | null },
  ) {
    return api.put<ErpCrmActivity>(`/erp/crm/activities/${id}`, payload) as Promise<
      ErpApiResponse<ErpCrmActivity>
    >
  },
  deleteActivity(id: number) {
    return api.delete<unknown>(`/erp/crm/activities/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  /* ---------------- B2B Credit Controls ---------------- */
  listCreditControls(params?: { search?: string; only_on_hold?: boolean }) {
    return api.get<ErpCrmCreditControl[]>(
      `/erp/crm/credit-controls${buildQuery(params || {})}`,
    ) as Promise<ErpApiResponse<ErpCrmCreditControl[]>>
  },
  getCreditControl(customerId: number) {
    return api.get<ErpCrmCreditControl>(`/erp/crm/credit-controls/${customerId}`) as Promise<
      ErpApiResponse<ErpCrmCreditControl>
    >
  },
  updateCreditControl(customerId: number, payload: ErpCrmCreditControlUpdate) {
    return api.put<ErpCrmCreditControl>(
      `/erp/crm/credit-controls/${customerId}`,
      payload,
    ) as Promise<ErpApiResponse<ErpCrmCreditControl>>
  },

  /* ---------------- Blanket Orders ---------------- */
  listBlanketOrders(params?: { order_type?: string; status?: string; search?: string }) {
    return api.get<ErpBlanketOrder[]>(
      `/erp/crm/blanket-orders${buildQuery(params || {})}`,
    ) as Promise<ErpApiResponse<ErpBlanketOrder[]>>
  },
  getBlanketOrder(id: number) {
    return api.get<ErpBlanketOrder>(`/erp/crm/blanket-orders/${id}`) as Promise<
      ErpApiResponse<ErpBlanketOrder>
    >
  },
  createBlanketOrder(payload: ErpBlanketOrderInput) {
    return api.post<ErpBlanketOrder>('/erp/crm/blanket-orders', payload) as Promise<
      ErpApiResponse<ErpBlanketOrder>
    >
  },
  updateBlanketOrder(id: number, payload: ErpBlanketOrderInput) {
    return api.put<ErpBlanketOrder>(`/erp/crm/blanket-orders/${id}`, payload) as Promise<
      ErpApiResponse<ErpBlanketOrder>
    >
  },
  deleteBlanketOrder(id: number) {
    return api.delete<unknown>(`/erp/crm/blanket-orders/${id}`) as Promise<ErpApiResponse<unknown>>
  },

  /* ---------------- Sales Partners & Order Sales Team ---------------- */
  listSalesPartners(params?: { search?: string; status?: string }) {
    return api.get<ErpSalesPartner[]>(
      `/erp/crm/sales-partners${buildQuery(params || {})}`,
    ) as Promise<ErpApiResponse<ErpSalesPartner[]>>
  },
  createSalesPartner(payload: ErpSalesPartnerInput) {
    return api.post<ErpSalesPartner>('/erp/crm/sales-partners', payload) as Promise<
      ErpApiResponse<ErpSalesPartner>
    >
  },
  updateSalesPartner(id: number, payload: ErpSalesPartnerInput) {
    return api.put<ErpSalesPartner>(`/erp/crm/sales-partners/${id}`, payload) as Promise<
      ErpApiResponse<ErpSalesPartner>
    >
  },
  deleteSalesPartner(id: number) {
    return api.delete<unknown>(`/erp/crm/sales-partners/${id}`) as Promise<ErpApiResponse<unknown>>
  },
  listOrderSalesTeam(orderId: number) {
    return api.get<ErpOrderSalesTeamMember[]>(
      `/erp/crm/sales-partners/orders/${orderId}/team`,
    ) as Promise<ErpApiResponse<ErpOrderSalesTeamMember[]>>
  },
  saveOrderSalesTeam(orderId: number, members: ErpOrderSalesTeamMember[]) {
    return api.put<ErpOrderSalesTeamMember[]>(
      `/erp/crm/sales-partners/orders/${orderId}/team`,
      { members },
    ) as Promise<ErpApiResponse<ErpOrderSalesTeamMember[]>>
  },
}

/* ============================================================================
 * Buying / Procurement API (/api/erp/buying/*)
 * ========================================================================== */

export const buyingApi = {
  getDashboard() {
    return api.get<ErpBuyingDashboard>('/erp/buying/dashboard') as Promise<
      ErpApiResponse<ErpBuyingDashboard>
    >
  },

  listSuppliers(search?: string) {
    return api.get<ErpSupplierGovernance[]>(
      `/erp/buying/suppliers${buildQuery({ search })}`,
    ) as Promise<ErpApiResponse<ErpSupplierGovernance[]>>
  },

  /* ---------------- Material Requests (MR) ---------------- */
  listMaterialRequests(params?: {
    search?: string
    purpose?: string
    status?: string
    doc_status?: string
    page?: number
    size?: number
  }) {
    return api.get<PageData<ErpMaterialRequest>>(
      `/erp/buying/material-requests${buildQuery(params || {})}`,
    ) as Promise<ErpApiResponse<PageData<ErpMaterialRequest>>>
  },
  getMaterialRequest(id: number) {
    return api.get<ErpMaterialRequest>(`/erp/buying/material-requests/${id}`) as Promise<
      ErpApiResponse<ErpMaterialRequest>
    >
  },
  createMaterialRequest(payload: ErpMaterialRequestInput) {
    return api.post<ErpMaterialRequest>('/erp/buying/material-requests', payload) as Promise<
      ErpApiResponse<ErpMaterialRequest>
    >
  },
  updateMaterialRequest(id: number, payload: ErpMaterialRequestInput) {
    return api.put<ErpMaterialRequest>(`/erp/buying/material-requests/${id}`, payload) as Promise<
      ErpApiResponse<ErpMaterialRequest>
    >
  },
  deleteMaterialRequest(id: number) {
    return api.delete<unknown>(`/erp/buying/material-requests/${id}`) as Promise<
      ErpApiResponse<unknown>
    >
  },
  submitMaterialRequest(id: number) {
    return api.post<ErpMaterialRequest>(`/erp/buying/material-requests/${id}/submit`) as Promise<
      ErpApiResponse<ErpMaterialRequest>
    >
  },
  cancelMaterialRequest(id: number) {
    return api.post<ErpMaterialRequest>(`/erp/buying/material-requests/${id}/cancel`) as Promise<
      ErpApiResponse<ErpMaterialRequest>
    >
  },
  generateMRFromLowStock(payload?: ErpFromLowStockRequest) {
    return api.post<ErpFromLowStockResult>(
      '/erp/buying/material-requests/from-low-stock',
      payload || {},
    ) as Promise<ErpApiResponse<ErpFromLowStockResult>>
  },

  /* ---------------- RFQs & Comparison Matrix ---------------- */
  listRfqs(params?: {
    search?: string
    status?: string
    doc_status?: string
    page?: number
    size?: number
  }) {
    return api.get<PageData<ErpRfq>>(
      `/erp/buying/rfqs${buildQuery(params || {})}`,
    ) as Promise<ErpApiResponse<PageData<ErpRfq>>>
  },
  getRfq(id: number) {
    return api.get<ErpRfq>(`/erp/buying/rfqs/${id}`) as Promise<ErpApiResponse<ErpRfq>>
  },
  createRfq(payload: ErpRfqInput) {
    return api.post<ErpRfq>('/erp/buying/rfqs', payload) as Promise<ErpApiResponse<ErpRfq>>
  },
  updateRfq(id: number, payload: ErpRfqInput) {
    return api.put<ErpRfq>(`/erp/buying/rfqs/${id}`, payload) as Promise<ErpApiResponse<ErpRfq>>
  },
  deleteRfq(id: number) {
    return api.delete<unknown>(`/erp/buying/rfqs/${id}`) as Promise<ErpApiResponse<unknown>>
  },
  submitRfq(id: number) {
    return api.post<ErpRfq>(`/erp/buying/rfqs/${id}/submit`) as Promise<ErpApiResponse<ErpRfq>>
  },
  recordRfqQuotes(id: number, payload: ErpRfqQuotesBatchInput) {
    return api.post<ErpRfqQuote[]>(`/erp/buying/rfqs/${id}/quotes`, payload) as Promise<
      ErpApiResponse<ErpRfqQuote[]>
    >
  },
  getRfqComparison(id: number) {
    return api.get<ErpRfqComparisonMatrix>(`/erp/buying/rfqs/${id}/comparison`) as Promise<
      ErpApiResponse<ErpRfqComparisonMatrix>
    >
  },
  awardRfq(id: number, payload: ErpRfqAwardRequest) {
    return api.post<ErpRfqAwardResult>(`/erp/buying/rfqs/${id}/award`, payload) as Promise<
      ErpApiResponse<ErpRfqAwardResult>
    >
  },

  /* ---------------- Purchase Orders (PO) ---------------- */
  listPurchaseOrders(params?: {
    search?: string
    supplier_id?: number
    status?: string
    doc_status?: string
    page?: number
    size?: number
  }) {
    return api.get<PageData<ErpPurchaseOrder>>(
      `/erp/buying/purchase-orders${buildQuery(params || {})}`,
    ) as Promise<ErpApiResponse<PageData<ErpPurchaseOrder>>>
  },
  getPurchaseOrder(id: number) {
    return api.get<ErpPurchaseOrder>(`/erp/buying/purchase-orders/${id}`) as Promise<
      ErpApiResponse<ErpPurchaseOrder>
    >
  },
  createPurchaseOrder(payload: ErpPurchaseOrderInput) {
    return api.post<ErpPurchaseOrder>('/erp/buying/purchase-orders', payload) as Promise<
      ErpApiResponse<ErpPurchaseOrder>
    >
  },
  updatePurchaseOrder(id: number, payload: ErpPurchaseOrderInput) {
    return api.put<ErpPurchaseOrder>(`/erp/buying/purchase-orders/${id}`, payload) as Promise<
      ErpApiResponse<ErpPurchaseOrder>
    >
  },
  deletePurchaseOrder(id: number) {
    return api.delete<unknown>(`/erp/buying/purchase-orders/${id}`) as Promise<
      ErpApiResponse<unknown>
    >
  },
  submitPurchaseOrder(id: number) {
    return api.post<ErpPurchaseOrder>(`/erp/buying/purchase-orders/${id}/submit`) as Promise<
      ErpApiResponse<ErpPurchaseOrder>
    >
  },
  cancelPurchaseOrder(id: number) {
    return api.post<ErpPurchaseOrder>(`/erp/buying/purchase-orders/${id}/cancel`) as Promise<
      ErpApiResponse<ErpPurchaseOrder>
    >
  },
  consolidatePoFromTrade(payload: ErpPoConsolidateFromTradeRequest) {
    return api.post<ErpPurchaseOrder>(
      '/erp/buying/purchase-orders/consolidate-from-trade',
      payload,
    ) as Promise<ErpApiResponse<ErpPurchaseOrder>>
  },
  receivePurchaseOrder(id: number, payload: ErpPoReceiveRequest) {
    return api.post<ErpPoReceiveResult>(
      `/erp/buying/purchase-orders/${id}/receive`,
      payload,
    ) as Promise<ErpApiResponse<ErpPoReceiveResult>>
  },

  /* ---------------- Supplier Performance Scorecards ---------------- */
  listSupplierScorecards(params?: {
    search?: string
    grade?: string
    page?: number
    size?: number
  }) {
    return api.get<PageData<ErpSupplierScorecard>>(
      `/erp/buying/supplier-scorecards${buildQuery(params || {})}`,
    ) as Promise<ErpApiResponse<PageData<ErpSupplierScorecard>>>
  },
  getSupplierScorecard(supplierId: number) {
    return api.get<ErpSupplierScorecard>(
      `/erp/buying/supplier-scorecards/${supplierId}`,
    ) as Promise<ErpApiResponse<ErpSupplierScorecard>>
  },
  saveSupplierScorecard(payload: ErpSupplierScorecardInput) {
    return api.post<ErpSupplierScorecard>('/erp/buying/supplier-scorecards', payload) as Promise<
      ErpApiResponse<ErpSupplierScorecard>
    >
  },
  updateSupplierScorecard(id: number, payload: ErpSupplierScorecardInput) {
    return api.put<ErpSupplierScorecard>(
      `/erp/buying/supplier-scorecards/${id}`,
      payload,
    ) as Promise<ErpApiResponse<ErpSupplierScorecard>>
  },
  deleteSupplierScorecard(id: number) {
    return api.delete<unknown>(`/erp/buying/supplier-scorecards/${id}`) as Promise<
      ErpApiResponse<unknown>
    >
  },
  recalculateSupplierScorecards(payload?: ErpSupplierScorecardRecalcRequest) {
    return api.post<ErpSupplierScorecardRecalcResult>(
      '/erp/buying/supplier-scorecards/recalculate',
      payload || {},
    ) as Promise<ErpApiResponse<ErpSupplierScorecardRecalcResult>>
  },
}

/* ============================================================================
 * Cross-module Safe Lookup Helpers (Gracefully return [] when disabled)
 * ========================================================================== */

export const crmBuyingLookups = {
  async listCustomers(search?: string): Promise<TradeCustomer[]> {
    try {
      const res = await api.get<TradeCustomer[] | PageData<TradeCustomer>>(
        `/trade/customers${buildQuery({ search, page: 1, size: 200 })}`,
      )
      if (res.code !== 0 || !res.data) return []
      if (Array.isArray(res.data)) return res.data
      if (Array.isArray((res.data as PageData<TradeCustomer>).list)) {
        return (res.data as PageData<TradeCustomer>).list
      }
      return []
    } catch {
      return []
    }
  },

  async listWmsWarehouses(): Promise<LookupWarehouse[]> {
    try {
      const res = await api.get<LookupWarehouse[]>('/erp/wms/warehouses?format=flat&active_only=true')
      if (res.code === 0 && Array.isArray(res.data)) return res.data
      return []
    } catch {
      return []
    }
  },

  async listWmsItems(q?: string): Promise<LookupWmsItem[]> {
    try {
      const res = await api.get<PageData<LookupWmsItem>>(
        `/erp/wms/items${buildQuery({ q, status: 'active', page: 1, size: 100 })}`,
      )
      if (res.code === 0 && res.data && Array.isArray(res.data.list)) return res.data.list
      return []
    } catch {
      return []
    }
  },

  async listShareableUsers(): Promise<LookupUser[]> {
    try {
      const res = await api.get<LookupUser[]>('/users/shareable')
      if (res.code === 0 && Array.isArray(res.data)) return res.data
      return []
    } catch {
      return []
    }
  },
}
