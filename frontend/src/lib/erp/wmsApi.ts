import api from '@/lib/api'
import type {
  CompleteTransitTransferInput,
  ErpDeliveryNote,
  ErpDeliveryNoteInput,
  ErpItem,
  ErpItemDetail,
  ErpItemGroup,
  ErpItemGroupInput,
  ErpItemInput,
  ErpItemPartyCode,
  ErpItemPartyCodeInput,
  ErpItemPrice,
  ErpItemPriceInput,
  ErpLandedCostVoucher,
  ErpLandedCostVoucherInput,
  ErpPickList,
  ErpPickListInput,
  ErpPriceList,
  ErpPriceListInput,
  ErpProductBundle,
  ErpProductBundleInput,
  ErpPurchaseReceipt,
  ErpPurchaseReceiptInput,
  ErpStockBatch,
  ErpStockBatchInput,
  ErpStockBin,
  ErpStockEntry,
  ErpStockEntryInput,
  ErpStockLedgerEntry,
  ErpStockReconciliation,
  ErpStockReconciliationInput,
  ErpStockReservation,
  ErpStockReservationInput,
  ErpStockSerial,
  ErpStockSerialInput,
  ErpWarehouse,
  ErpWarehouseInput,
  WmsApiResult,
  WmsPageResult,
  WmsPartyOption,
  WmsReorderAlert,
  WmsSummary,
  WmsSyncFromTradeRequest,
  WmsSyncFromTradeResult,
} from '@/types/erpWms'

function toQuery(params: Record<string, string | number | boolean | null | undefined>): string {
  const sp = new URLSearchParams()
  Object.entries(params).forEach(([k, v]) => {
    if (v === undefined || v === null || v === '') return
    sp.set(k, String(v))
  })
  const qs = sp.toString()
  return qs ? `?${qs}` : ''
}

const BASE = '/erp/wms'

export const wmsApi = {
  /* ---------------- Overview ---------------- */
  getSummary(): WmsApiResult<WmsSummary> {
    return api.get<WmsSummary>(`${BASE}/summary`) as WmsApiResult<WmsSummary>
  },

  /* ---------------- Item Groups ---------------- */
  listItemGroups(format: 'tree' | 'flat' = 'tree'): WmsApiResult<ErpItemGroup[]> {
    return api.get<ErpItemGroup[]>(`${BASE}/item-groups${toQuery({ format })}`) as WmsApiResult<ErpItemGroup[]>
  },
  createItemGroup(payload: ErpItemGroupInput): WmsApiResult<ErpItemGroup> {
    return api.post<ErpItemGroup>(`${BASE}/item-groups`, payload) as WmsApiResult<ErpItemGroup>
  },
  updateItemGroup(id: number, payload: ErpItemGroupInput): WmsApiResult<ErpItemGroup> {
    return api.put<ErpItemGroup>(`${BASE}/item-groups/${id}`, payload) as WmsApiResult<ErpItemGroup>
  },
  deleteItemGroup(id: number): WmsApiResult<unknown> {
    return api.delete<unknown>(`${BASE}/item-groups/${id}`) as WmsApiResult<unknown>
  },

  /* ---------------- Items & Trade Sync & Party Codes ---------------- */
  listItems(params?: {
    q?: string
    item_group_id?: number | null
    status?: string
    is_stock_item?: boolean | null
    is_bundle?: boolean | null
    page?: number
    size?: number
  }): WmsApiResult<WmsPageResult<ErpItem>> {
    return api.get<WmsPageResult<ErpItem>>(
      `${BASE}/items${toQuery({
        q: params?.q,
        item_group_id: params?.item_group_id ?? undefined,
        status: params?.status,
        is_stock_item:
          params?.is_stock_item === null || params?.is_stock_item === undefined
            ? undefined
            : params.is_stock_item,
        is_bundle:
          params?.is_bundle === null || params?.is_bundle === undefined
            ? undefined
            : params.is_bundle,
        page: params?.page ?? 1,
        size: params?.size ?? 20,
      })}`,
    ) as WmsApiResult<WmsPageResult<ErpItem>>
  },
  getItem(id: number): WmsApiResult<ErpItemDetail> {
    return api.get<ErpItemDetail>(`${BASE}/items/${id}`) as WmsApiResult<ErpItemDetail>
  },
  createItem(payload: ErpItemInput): WmsApiResult<ErpItem> {
    return api.post<ErpItem>(`${BASE}/items`, payload) as WmsApiResult<ErpItem>
  },
  updateItem(id: number, payload: ErpItemInput): WmsApiResult<ErpItem> {
    return api.put<ErpItem>(`${BASE}/items/${id}`, payload) as WmsApiResult<ErpItem>
  },
  deleteItem(id: number): WmsApiResult<unknown> {
    return api.delete<unknown>(`${BASE}/items/${id}`) as WmsApiResult<unknown>
  },
  syncItemsFromTrade(payload?: WmsSyncFromTradeRequest): WmsApiResult<WmsSyncFromTradeResult> {
    return api.post<WmsSyncFromTradeResult>(`${BASE}/items/sync-from-trade`, payload || {}) as WmsApiResult<WmsSyncFromTradeResult>
  },

  listItemPartyCodes(itemId: number): WmsApiResult<ErpItemPartyCode[]> {
    return api.get<ErpItemPartyCode[]>(`${BASE}/items/${itemId}/party-codes`) as WmsApiResult<ErpItemPartyCode[]>
  },
  createItemPartyCode(itemId: number, payload: ErpItemPartyCodeInput): WmsApiResult<ErpItemPartyCode> {
    return api.post<ErpItemPartyCode>(`${BASE}/items/${itemId}/party-codes`, payload) as WmsApiResult<ErpItemPartyCode>
  },
  deleteItemPartyCode(itemId: number, codeId: number): WmsApiResult<unknown> {
    return api.delete<unknown>(`${BASE}/items/${itemId}/party-codes/${codeId}`) as WmsApiResult<unknown>
  },

  /* ---------------- Product Bundles ---------------- */
  listBundles(q?: string): WmsApiResult<ErpProductBundle[]> {
    return api.get<ErpProductBundle[]>(`${BASE}/bundles${toQuery({ q })}`) as WmsApiResult<ErpProductBundle[]>
  },
  getBundle(id: number): WmsApiResult<ErpProductBundle> {
    return api.get<ErpProductBundle>(`${BASE}/bundles/${id}`) as WmsApiResult<ErpProductBundle>
  },
  createBundle(payload: ErpProductBundleInput): WmsApiResult<ErpProductBundle> {
    return api.post<ErpProductBundle>(`${BASE}/bundles`, payload) as WmsApiResult<ErpProductBundle>
  },
  updateBundle(id: number, payload: ErpProductBundleInput): WmsApiResult<ErpProductBundle> {
    return api.put<ErpProductBundle>(`${BASE}/bundles/${id}`, payload) as WmsApiResult<ErpProductBundle>
  },
  deleteBundle(id: number): WmsApiResult<unknown> {
    return api.delete<unknown>(`${BASE}/bundles/${id}`) as WmsApiResult<unknown>
  },

  /* ---------------- Price Lists & Item Prices ---------------- */
  listPriceLists(type?: 'selling' | 'buying' | ''): WmsApiResult<ErpPriceList[]> {
    return api.get<ErpPriceList[]>(`${BASE}/price-lists${toQuery({ type })}`) as WmsApiResult<ErpPriceList[]>
  },
  createPriceList(payload: ErpPriceListInput): WmsApiResult<ErpPriceList> {
    return api.post<ErpPriceList>(`${BASE}/price-lists`, payload) as WmsApiResult<ErpPriceList>
  },
  updatePriceList(id: number, payload: ErpPriceListInput): WmsApiResult<ErpPriceList> {
    return api.put<ErpPriceList>(`${BASE}/price-lists/${id}`, payload) as WmsApiResult<ErpPriceList>
  },
  deletePriceList(id: number): WmsApiResult<unknown> {
    return api.delete<unknown>(`${BASE}/price-lists/${id}`) as WmsApiResult<unknown>
  },

  listItemPrices(params?: {
    price_list_id?: number | null
    item_id?: number | null
    party_type?: string
    party_id?: number | null
  }): WmsApiResult<ErpItemPrice[]> {
    return api.get<ErpItemPrice[]>(
      `${BASE}/item-prices${toQuery({
        price_list_id: params?.price_list_id ?? undefined,
        item_id: params?.item_id ?? undefined,
        party_type: params?.party_type,
        party_id: params?.party_id ?? undefined,
      })}`,
    ) as WmsApiResult<ErpItemPrice[]>
  },
  createItemPrice(payload: ErpItemPriceInput): WmsApiResult<ErpItemPrice> {
    return api.post<ErpItemPrice>(`${BASE}/item-prices`, payload) as WmsApiResult<ErpItemPrice>
  },
  updateItemPrice(id: number, payload: ErpItemPriceInput): WmsApiResult<ErpItemPrice> {
    return api.put<ErpItemPrice>(`${BASE}/item-prices/${id}`, payload) as WmsApiResult<ErpItemPrice>
  },
  deleteItemPrice(id: number): WmsApiResult<unknown> {
    return api.delete<unknown>(`${BASE}/item-prices/${id}`) as WmsApiResult<unknown>
  },

  /* ---------------- Warehouses ---------------- */
  listWarehouses(params?: {
    format?: 'tree' | 'flat'
    warehouse_type?: string
    active_only?: boolean
  }): WmsApiResult<ErpWarehouse[]> {
    return api.get<ErpWarehouse[]>(
      `${BASE}/warehouses${toQuery({
        format: params?.format ?? 'tree',
        warehouse_type: params?.warehouse_type,
        active_only: params?.active_only ? 'true' : undefined,
      })}`,
    ) as WmsApiResult<ErpWarehouse[]>
  },
  createWarehouse(payload: ErpWarehouseInput): WmsApiResult<ErpWarehouse> {
    return api.post<ErpWarehouse>(`${BASE}/warehouses`, payload) as WmsApiResult<ErpWarehouse>
  },
  updateWarehouse(id: number, payload: ErpWarehouseInput): WmsApiResult<ErpWarehouse> {
    return api.put<ErpWarehouse>(`${BASE}/warehouses/${id}`, payload) as WmsApiResult<ErpWarehouse>
  },
  deleteWarehouse(id: number): WmsApiResult<unknown> {
    return api.delete<unknown>(`${BASE}/warehouses/${id}`) as WmsApiResult<unknown>
  },

  /* ---------------- Stock Bins, Alerts, Ledger & Reservations ---------------- */
  listBins(params?: {
    item_id?: number | null
    warehouse_id?: number | null
    q?: string
    only_in_stock?: boolean
    low_stock_only?: boolean
    page?: number
    size?: number
  }): WmsApiResult<WmsPageResult<ErpStockBin>> {
    return api.get<WmsPageResult<ErpStockBin>>(
      `${BASE}/bins${toQuery({
        item_id: params?.item_id ?? undefined,
        warehouse_id: params?.warehouse_id ?? undefined,
        q: params?.q,
        only_in_stock: params?.only_in_stock ? 'true' : undefined,
        low_stock_only: params?.low_stock_only ? 'true' : undefined,
        page: params?.page ?? 1,
        size: params?.size ?? 50,
      })}`,
    ) as WmsApiResult<WmsPageResult<ErpStockBin>>
  },
  listReorderAlerts(warehouseId?: number | null): WmsApiResult<WmsReorderAlert[]> {
    return api.get<WmsReorderAlert[]>(
      `${BASE}/reorder-alerts${toQuery({ warehouse_id: warehouseId ?? undefined })}`,
    ) as WmsApiResult<WmsReorderAlert[]>
  },
  listLedger(params?: {
    item_id?: number | null
    warehouse_id?: number | null
    voucher_type?: string
    voucher_no?: string
    batch_no?: string
    from_date?: string
    to_date?: string
    page?: number
    size?: number
  }): WmsApiResult<WmsPageResult<ErpStockLedgerEntry>> {
    return api.get<WmsPageResult<ErpStockLedgerEntry>>(
      `${BASE}/ledger${toQuery({
        item_id: params?.item_id ?? undefined,
        warehouse_id: params?.warehouse_id ?? undefined,
        voucher_type: params?.voucher_type,
        voucher_no: params?.voucher_no,
        batch_no: params?.batch_no,
        from_date: params?.from_date,
        to_date: params?.to_date,
        page: params?.page ?? 1,
        size: params?.size ?? 50,
      })}`,
    ) as WmsApiResult<WmsPageResult<ErpStockLedgerEntry>>
  },

  listReservations(params?: {
    item_id?: number | null
    warehouse_id?: number | null
    status?: string
  }): WmsApiResult<ErpStockReservation[]> {
    return api.get<ErpStockReservation[]>(
      `${BASE}/reservations${toQuery({
        item_id: params?.item_id ?? undefined,
        warehouse_id: params?.warehouse_id ?? undefined,
        status: params?.status,
      })}`,
    ) as WmsApiResult<ErpStockReservation[]>
  },
  createReservation(payload: ErpStockReservationInput): WmsApiResult<ErpStockReservation> {
    return api.post<ErpStockReservation>(`${BASE}/reservations`, payload) as WmsApiResult<ErpStockReservation>
  },
  releaseReservation(id: number): WmsApiResult<ErpStockReservation> {
    return api.post<ErpStockReservation>(`${BASE}/reservations/${id}/release`, {}) as WmsApiResult<ErpStockReservation>
  },

  /* ---------------- Batches & Serials ---------------- */
  listBatches(params?: {
    item_id?: number | null
    q?: string
    status?: string
    expiring_within_days?: number | null
  }): WmsApiResult<ErpStockBatch[]> {
    return api.get<ErpStockBatch[]>(
      `${BASE}/batches${toQuery({
        item_id: params?.item_id ?? undefined,
        q: params?.q,
        status: params?.status,
        expiring_within_days: params?.expiring_within_days ?? undefined,
      })}`,
    ) as WmsApiResult<ErpStockBatch[]>
  },
  createBatch(payload: ErpStockBatchInput): WmsApiResult<ErpStockBatch> {
    return api.post<ErpStockBatch>(`${BASE}/batches`, payload) as WmsApiResult<ErpStockBatch>
  },
  updateBatch(id: number, payload: ErpStockBatchInput): WmsApiResult<ErpStockBatch> {
    return api.put<ErpStockBatch>(`${BASE}/batches/${id}`, payload) as WmsApiResult<ErpStockBatch>
  },

  listSerials(params?: {
    item_id?: number | null
    warehouse_id?: number | null
    status?: string
    q?: string
  }): WmsApiResult<ErpStockSerial[]> {
    return api.get<ErpStockSerial[]>(
      `${BASE}/serials${toQuery({
        item_id: params?.item_id ?? undefined,
        warehouse_id: params?.warehouse_id ?? undefined,
        status: params?.status,
        q: params?.q,
      })}`,
    ) as WmsApiResult<ErpStockSerial[]>
  },
  createSerial(payload: ErpStockSerialInput): WmsApiResult<ErpStockSerial> {
    return api.post<ErpStockSerial>(`${BASE}/serials`, payload) as WmsApiResult<ErpStockSerial>
  },
  updateSerial(id: number, payload: ErpStockSerialInput): WmsApiResult<ErpStockSerial> {
    return api.put<ErpStockSerial>(`${BASE}/serials/${id}`, payload) as WmsApiResult<ErpStockSerial>
  },

  /* ---------------- Stock Entries ---------------- */
  listStockEntries(params?: {
    purpose?: string
    doc_status?: string
    warehouse_id?: number | null
    q?: string
    page?: number
    size?: number
  }): WmsApiResult<WmsPageResult<ErpStockEntry>> {
    return api.get<WmsPageResult<ErpStockEntry>>(
      `${BASE}/stock-entries${toQuery({
        purpose: params?.purpose,
        doc_status: params?.doc_status,
        warehouse_id: params?.warehouse_id ?? undefined,
        q: params?.q,
        page: params?.page ?? 1,
        size: params?.size ?? 20,
      })}`,
    ) as WmsApiResult<WmsPageResult<ErpStockEntry>>
  },
  getStockEntry(id: number): WmsApiResult<ErpStockEntry> {
    return api.get<ErpStockEntry>(`${BASE}/stock-entries/${id}`) as WmsApiResult<ErpStockEntry>
  },
  createStockEntry(payload: ErpStockEntryInput): WmsApiResult<ErpStockEntry> {
    return api.post<ErpStockEntry>(`${BASE}/stock-entries`, payload) as WmsApiResult<ErpStockEntry>
  },
  updateStockEntry(id: number, payload: ErpStockEntryInput): WmsApiResult<ErpStockEntry> {
    return api.put<ErpStockEntry>(`${BASE}/stock-entries/${id}`, payload) as WmsApiResult<ErpStockEntry>
  },
  submitStockEntry(id: number): WmsApiResult<ErpStockEntry> {
    return api.post<ErpStockEntry>(`${BASE}/stock-entries/${id}/submit`, {}) as WmsApiResult<ErpStockEntry>
  },
  cancelStockEntry(id: number): WmsApiResult<ErpStockEntry> {
    return api.post<ErpStockEntry>(`${BASE}/stock-entries/${id}/cancel`, {}) as WmsApiResult<ErpStockEntry>
  },
  completeTransitTransfer(id: number, payload: CompleteTransitTransferInput): WmsApiResult<ErpStockEntry> {
    return api.post<ErpStockEntry>(`${BASE}/stock-entries/${id}/complete-transit`, payload) as WmsApiResult<ErpStockEntry>
  },

  /* ---------------- Stock Reconciliations ---------------- */
  listReconciliations(params?: {
    doc_status?: string
    warehouse_id?: number | null
    page?: number
    size?: number
  }): WmsApiResult<WmsPageResult<ErpStockReconciliation>> {
    return api.get<WmsPageResult<ErpStockReconciliation>>(
      `${BASE}/reconciliations${toQuery({
        doc_status: params?.doc_status,
        warehouse_id: params?.warehouse_id ?? undefined,
        page: params?.page ?? 1,
        size: params?.size ?? 20,
      })}`,
    ) as WmsApiResult<WmsPageResult<ErpStockReconciliation>>
  },
  getReconciliation(id: number): WmsApiResult<ErpStockReconciliation> {
    return api.get<ErpStockReconciliation>(`${BASE}/reconciliations/${id}`) as WmsApiResult<ErpStockReconciliation>
  },
  createReconciliation(payload: ErpStockReconciliationInput): WmsApiResult<ErpStockReconciliation> {
    return api.post<ErpStockReconciliation>(`${BASE}/reconciliations`, payload) as WmsApiResult<ErpStockReconciliation>
  },
  updateReconciliation(id: number, payload: ErpStockReconciliationInput): WmsApiResult<ErpStockReconciliation> {
    return api.put<ErpStockReconciliation>(`${BASE}/reconciliations/${id}`, payload) as WmsApiResult<ErpStockReconciliation>
  },
  submitReconciliation(id: number): WmsApiResult<ErpStockReconciliation> {
    return api.post<ErpStockReconciliation>(`${BASE}/reconciliations/${id}/submit`, {}) as WmsApiResult<ErpStockReconciliation>
  },

  /* ---------------- Purchase Receipts ---------------- */
  listPurchaseReceipts(params?: {
    supplier_id?: number | null
    trade_order_id?: number | null
    doc_status?: string
    is_return?: boolean | null
    q?: string
    page?: number
    size?: number
  }): WmsApiResult<WmsPageResult<ErpPurchaseReceipt>> {
    return api.get<WmsPageResult<ErpPurchaseReceipt>>(
      `${BASE}/purchase-receipts${toQuery({
        supplier_id: params?.supplier_id ?? undefined,
        trade_order_id: params?.trade_order_id ?? undefined,
        doc_status: params?.doc_status,
        is_return:
          params?.is_return === null || params?.is_return === undefined
            ? undefined
            : params.is_return,
        q: params?.q,
        page: params?.page ?? 1,
        size: params?.size ?? 20,
      })}`,
    ) as WmsApiResult<WmsPageResult<ErpPurchaseReceipt>>
  },
  getPurchaseReceipt(id: number): WmsApiResult<ErpPurchaseReceipt> {
    return api.get<ErpPurchaseReceipt>(`${BASE}/purchase-receipts/${id}`) as WmsApiResult<ErpPurchaseReceipt>
  },
  createPurchaseReceipt(payload: ErpPurchaseReceiptInput): WmsApiResult<ErpPurchaseReceipt> {
    return api.post<ErpPurchaseReceipt>(`${BASE}/purchase-receipts`, payload) as WmsApiResult<ErpPurchaseReceipt>
  },
  updatePurchaseReceipt(id: number, payload: ErpPurchaseReceiptInput): WmsApiResult<ErpPurchaseReceipt> {
    return api.put<ErpPurchaseReceipt>(`${BASE}/purchase-receipts/${id}`, payload) as WmsApiResult<ErpPurchaseReceipt>
  },
  submitPurchaseReceipt(id: number): WmsApiResult<ErpPurchaseReceipt> {
    return api.post<ErpPurchaseReceipt>(`${BASE}/purchase-receipts/${id}/submit`, {}) as WmsApiResult<ErpPurchaseReceipt>
  },
  cancelPurchaseReceipt(id: number): WmsApiResult<ErpPurchaseReceipt> {
    return api.post<ErpPurchaseReceipt>(`${BASE}/purchase-receipts/${id}/cancel`, {}) as WmsApiResult<ErpPurchaseReceipt>
  },

  /* ---------------- Delivery Notes ---------------- */
  listDeliveryNotes(params?: {
    customer_id?: number | null
    trade_order_id?: number | null
    doc_status?: string
    is_return?: boolean | null
    q?: string
    page?: number
    size?: number
  }): WmsApiResult<WmsPageResult<ErpDeliveryNote>> {
    return api.get<WmsPageResult<ErpDeliveryNote>>(
      `${BASE}/delivery-notes${toQuery({
        customer_id: params?.customer_id ?? undefined,
        trade_order_id: params?.trade_order_id ?? undefined,
        doc_status: params?.doc_status,
        is_return:
          params?.is_return === null || params?.is_return === undefined
            ? undefined
            : params.is_return,
        q: params?.q,
        page: params?.page ?? 1,
        size: params?.size ?? 20,
      })}`,
    ) as WmsApiResult<WmsPageResult<ErpDeliveryNote>>
  },
  getDeliveryNote(id: number): WmsApiResult<ErpDeliveryNote> {
    return api.get<ErpDeliveryNote>(`${BASE}/delivery-notes/${id}`) as WmsApiResult<ErpDeliveryNote>
  },
  createDeliveryNote(payload: ErpDeliveryNoteInput): WmsApiResult<ErpDeliveryNote> {
    return api.post<ErpDeliveryNote>(`${BASE}/delivery-notes`, payload) as WmsApiResult<ErpDeliveryNote>
  },
  updateDeliveryNote(id: number, payload: ErpDeliveryNoteInput): WmsApiResult<ErpDeliveryNote> {
    return api.put<ErpDeliveryNote>(`${BASE}/delivery-notes/${id}`, payload) as WmsApiResult<ErpDeliveryNote>
  },
  submitDeliveryNote(id: number): WmsApiResult<ErpDeliveryNote> {
    return api.post<ErpDeliveryNote>(`${BASE}/delivery-notes/${id}/submit`, {}) as WmsApiResult<ErpDeliveryNote>
  },
  cancelDeliveryNote(id: number): WmsApiResult<ErpDeliveryNote> {
    return api.post<ErpDeliveryNote>(`${BASE}/delivery-notes/${id}/cancel`, {}) as WmsApiResult<ErpDeliveryNote>
  },

  /* ---------------- Pick Lists ---------------- */
  listPickLists(params?: {
    doc_status?: string
    purpose?: string
    trade_order_id?: number | null
    page?: number
    size?: number
  }): WmsApiResult<WmsPageResult<ErpPickList>> {
    return api.get<WmsPageResult<ErpPickList>>(
      `${BASE}/pick-lists${toQuery({
        doc_status: params?.doc_status,
        purpose: params?.purpose,
        trade_order_id: params?.trade_order_id ?? undefined,
        page: params?.page ?? 1,
        size: params?.size ?? 20,
      })}`,
    ) as WmsApiResult<WmsPageResult<ErpPickList>>
  },
  getPickList(id: number): WmsApiResult<ErpPickList> {
    return api.get<ErpPickList>(`${BASE}/pick-lists/${id}`) as WmsApiResult<ErpPickList>
  },
  createPickList(payload: ErpPickListInput): WmsApiResult<ErpPickList> {
    return api.post<ErpPickList>(`${BASE}/pick-lists`, payload) as WmsApiResult<ErpPickList>
  },
  updatePickList(id: number, payload: ErpPickListInput): WmsApiResult<ErpPickList> {
    return api.put<ErpPickList>(`${BASE}/pick-lists/${id}`, payload) as WmsApiResult<ErpPickList>
  },
  completePickList(id: number): WmsApiResult<ErpPickList> {
    return api.post<ErpPickList>(`${BASE}/pick-lists/${id}/complete`, {}) as WmsApiResult<ErpPickList>
  },
  convertPickListToDeliveryNote(id: number): WmsApiResult<ErpDeliveryNote> {
    return api.post<ErpDeliveryNote>(`${BASE}/pick-lists/${id}/to-delivery-note`, {}) as WmsApiResult<ErpDeliveryNote>
  },

  /* ---------------- Landed Cost Vouchers ---------------- */
  listLandedCostVouchers(params?: {
    doc_status?: string
    page?: number
    size?: number
  }): WmsApiResult<WmsPageResult<ErpLandedCostVoucher>> {
    return api.get<WmsPageResult<ErpLandedCostVoucher>>(
      `${BASE}/landed-cost-vouchers${toQuery({
        doc_status: params?.doc_status,
        page: params?.page ?? 1,
        size: params?.size ?? 20,
      })}`,
    ) as WmsApiResult<WmsPageResult<ErpLandedCostVoucher>>
  },
  getLandedCostVoucher(id: number): WmsApiResult<ErpLandedCostVoucher> {
    return api.get<ErpLandedCostVoucher>(`${BASE}/landed-cost-vouchers/${id}`) as WmsApiResult<ErpLandedCostVoucher>
  },
  createLandedCostVoucher(payload: ErpLandedCostVoucherInput): WmsApiResult<ErpLandedCostVoucher> {
    return api.post<ErpLandedCostVoucher>(`${BASE}/landed-cost-vouchers`, payload) as WmsApiResult<ErpLandedCostVoucher>
  },
  updateLandedCostVoucher(id: number, payload: ErpLandedCostVoucherInput): WmsApiResult<ErpLandedCostVoucher> {
    return api.put<ErpLandedCostVoucher>(`${BASE}/landed-cost-vouchers/${id}`, payload) as WmsApiResult<ErpLandedCostVoucher>
  },
  submitLandedCostVoucher(id: number): WmsApiResult<ErpLandedCostVoucher> {
    return api.post<ErpLandedCostVoucher>(`${BASE}/landed-cost-vouchers/${id}/submit`, {}) as WmsApiResult<ErpLandedCostVoucher>
  },

  /* ---------------- Safe Optional Reference Lookups ---------------- */
  async listCustomersOptional(): Promise<WmsPartyOption[]> {
    try {
      const res = await api.get<unknown>('/trade/customers?page=1&size=200')
      if (res.code !== 0 || !res.data) return []
      const raw = res.data as { list?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>
      const arr = Array.isArray(raw) ? raw : Array.isArray(raw.list) ? raw.list : []
      return arr
        .map((c) => ({
          id: Number(c.id || 0),
          name: String(c.company_name || c.name || c.contact_name || '').trim(),
          code: String(c.customer_code || c.code || '').trim(),
          contact: String(c.contact_name || c.email || '').trim(),
        }))
        .filter((c) => c.id > 0 && c.name)
    } catch {
      return []
    }
  },

  async listSuppliersOptional(): Promise<WmsPartyOption[]> {
    try {
      const res = await api.get<unknown>('/trade/suppliers?page=1&size=200')
      if (res.code !== 0 || !res.data) return []
      const raw = res.data as { list?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>
      const arr = Array.isArray(raw) ? raw : Array.isArray(raw.list) ? raw.list : []
      return arr
        .map((s) => ({
          id: Number(s.id || 0),
          name: String(s.name || s.company_name || '').trim(),
          code: String(s.code || '').trim(),
          contact: String(s.contact_name || s.phone || '').trim(),
        }))
        .filter((s) => s.id > 0 && s.name)
    } catch {
      return []
    }
  },
}

export default wmsApi
