'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Coins,
  Edit3,
  Eye,
  FileSpreadsheet,
  Loader2,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import {
  DocumentConnectionsBar,
  DocumentNextActionBanner,
  DocumentStatusBadge,
  DocumentTimeline,
} from '@/components/platform'
import wmsApi from '@/lib/erp/wmsApi'
import type {
  ErpItem,
  ErpLandedCostChargeInput,
  ErpLandedCostItemInput,
  ErpLandedCostVoucher,
  ErpLandedCostVoucherInput,
  ErpPurchaseReceipt,
  ErpStockBatch,
  ErpStockBatchInput,
  ErpStockLedgerEntry,
  ErpStockSerial,
  ErpStockSerialInput,
  ErpWarehouse,
  WmsLandedCostBasis,
  WmsLandedCostChargeType,
  WmsPartyOption,
} from '@/types/erpWms'
import {
  BATCH_STATUS_META,
  BTN_PRIMARY,
  BTN_SECONDARY,
  COMMON_CURRENCIES,
  flattenWarehouses,
  formatDate,
  formatDateTime,
  formatMoney,
  formatQty,
  INPUT_CLS,
  LANDED_COST_BASIS_LABELS,
  LANDED_COST_CHARGE_LABELS,
  SELECT_CLS,
  SERIAL_STATUS_META,
  VOUCHER_TYPE_LABELS,
  WmsDrawer,
  WmsEmpty,
  WmsField,
  WmsLoading,
  WmsModal,
  WmsPagination,
  type WmsAccess,
} from './wmsShared'

export type TraceabilitySubView = 'ledger' | 'batches' | 'serials' | 'landed_cost'

export interface WmsTraceabilityTabProps {
  access: WmsAccess
  warehousesTree: ErpWarehouse[]
  allItemsBrief: ErpItem[]
  customers: WmsPartyOption[]
  suppliers: WmsPartyOption[]
  initialSubView?: TraceabilitySubView
  onDataChanged: () => void
  onNotify: (tone: 'success' | 'error' | 'info' | 'warning', text: string) => void
}

export function WmsTraceabilityTab({
  access,
  warehousesTree,
  allItemsBrief,
  customers,
  suppliers,
  initialSubView = 'ledger',
  onDataChanged,
  onNotify,
}: WmsTraceabilityTabProps) {
  const [subView, setSubView] = useState<TraceabilitySubView>(initialSubView)
  useEffect(() => {
    setSubView(initialSubView)
  }, [initialSubView])

  const leafWarehouses = useMemo(
    () => flattenWarehouses(warehousesTree).filter((w) => !w.is_group),
    [warehousesTree],
  )

  /* ---------------- 1. Immutable Stock Ledger ---------------- */
  const [ledger, setLedger] = useState<ErpStockLedgerEntry[]>([])
  const [ledgerTotal, setLedgerTotal] = useState(0)
  const [ledgerPage, setLedgerPage] = useState(1)
  const [ledgerLoading, setLedgerLoading] = useState(false)
  const [ledgerItemId, setLedgerItemId] = useState('')
  const [ledgerWhId, setLedgerWhId] = useState('')
  const [ledgerVoucherType, setLedgerVoucherType] = useState('')
  const [ledgerVoucherNo, setLedgerVoucherNo] = useState('')
  const [ledgerBatchNo, setLedgerBatchNo] = useState('')
  const [ledgerFromDate, setLedgerFromDate] = useState('')
  const [ledgerToDate, setLedgerToDate] = useState('')

  /* ---------------- 2. Batches & Expiry ---------------- */
  const [batches, setBatches] = useState<ErpStockBatch[]>([])
  const [batchesLoading, setBatchesLoading] = useState(false)
  const [batchQ, setBatchQ] = useState('')
  const [batchStatus, setBatchStatus] = useState('')
  const [expiringDays, setExpiringDays] = useState('')
  const [batchModalOpen, setBatchModalOpen] = useState(false)
  const [editingBatchId, setEditingBatchId] = useState<number | null>(null)
  const [batchForm, setBatchForm] = useState<ErpStockBatchInput>({
    batch_no: '',
    item_id: 0,
    supplier_id: null,
    mfg_date: null,
    expiry_date: null,
    batch_qty: 0,
    status: 'active',
    notes: '',
  })
  const [savingBatch, setSavingBatch] = useState(false)

  /* ---------------- 3. Serials Traceability ---------------- */
  const [serials, setSerials] = useState<ErpStockSerial[]>([])
  const [serialsLoading, setSerialsLoading] = useState(false)
  const [serialQ, setSerialQ] = useState('')
  const [serialStatus, setSerialStatus] = useState('')
  const [serialWhId, setSerialWhId] = useState('')
  const [serialModalOpen, setSerialModalOpen] = useState(false)
  const [editingSerialId, setEditingSerialId] = useState<number | null>(null)
  const [serialForm, setSerialForm] = useState<ErpStockSerialInput>({
    serial_no: '',
    item_id: 0,
    warehouse_id: null,
    batch_id: null,
    status: 'active',
    customer_id: null,
    supplier_id: null,
    warranty_expiry_date: null,
    purchase_cost_cny: 0,
    notes: '',
  })
  const [savingSerial, setSavingSerial] = useState(false)

  /* ---------------- 4. Landed Cost Vouchers ---------------- */
  const [lcvs, setLcvs] = useState<ErpLandedCostVoucher[]>([])
  const [lcvTotal, setLcvTotal] = useState(0)
  const [lcvPage, setLcvPage] = useState(1)
  const [lcvLoading, setLcvLoading] = useState(false)
  const [lcvModalOpen, setLcvModalOpen] = useState(false)
  const [submittedReceipts, setSubmittedReceipts] = useState<ErpPurchaseReceipt[]>([])
  const [selectedPrIdToAdd, setSelectedPrIdToAdd] = useState('')
  const [lcvBasis, setLcvBasis] = useState<WmsLandedCostBasis>('amount')
  const [lcvRemarks, setLcvRemarks] = useState('')
  const [lcvItems, setLcvItems] = useState<
    Array<
      ErpLandedCostItemInput & {
        receipt_no?: string
        item_code?: string
        item_name?: string
        warehouse_name?: string
      }
    >
  >([])
  const [lcvCharges, setLcvCharges] = useState<ErpLandedCostChargeInput[]>([
    { charge_type: 'freight', description: '国际海空运费', currency: 'CNY', exchange_rate_cny: 1, amount: 0 },
  ])
  const [savingLcv, setSavingLcv] = useState(false)
  const [lcvDrawerOpen, setLcvDrawerOpen] = useState(false)
  const [selectedLcv, setSelectedLcv] = useState<ErpLandedCostVoucher | null>(null)
  const [submittingLcv, setSubmittingLcv] = useState(false)

  const loadLedger = useCallback(async () => {
    setLedgerLoading(true)
    try {
      const res = await wmsApi.listLedger({
        item_id: ledgerItemId ? Number(ledgerItemId) : undefined,
        warehouse_id: ledgerWhId ? Number(ledgerWhId) : undefined,
        voucher_type: ledgerVoucherType || undefined,
        voucher_no: ledgerVoucherNo.trim() || undefined,
        batch_no: ledgerBatchNo.trim() || undefined,
        from_date: ledgerFromDate || undefined,
        to_date: ledgerToDate || undefined,
        page: ledgerPage,
        size: 50,
      })
      if (res.code === 0 && res.data) {
        setLedger(res.data.list || [])
        setLedgerTotal(res.data.total || 0)
      }
    } finally {
      setLedgerLoading(false)
    }
  }, [
    ledgerBatchNo,
    ledgerFromDate,
    ledgerItemId,
    ledgerPage,
    ledgerToDate,
    ledgerVoucherNo,
    ledgerVoucherType,
    ledgerWhId,
  ])

  const loadBatches = useCallback(async () => {
    setBatchesLoading(true)
    try {
      const res = await wmsApi.listBatches({
        q: batchQ.trim() || undefined,
        status: batchStatus || undefined,
        expiring_within_days: expiringDays ? Number(expiringDays) : undefined,
      })
      if (res.code === 0 && Array.isArray(res.data)) {
        setBatches(res.data)
      }
    } finally {
      setBatchesLoading(false)
    }
  }, [batchQ, batchStatus, expiringDays])

  const loadSerials = useCallback(async () => {
    setSerialsLoading(true)
    try {
      const res = await wmsApi.listSerials({
        q: serialQ.trim() || undefined,
        status: serialStatus || undefined,
        warehouse_id: serialWhId ? Number(serialWhId) : undefined,
      })
      if (res.code === 0 && Array.isArray(res.data)) {
        setSerials(res.data)
      }
    } finally {
      setSerialsLoading(false)
    }
  }, [serialQ, serialStatus, serialWhId])

  const loadLcvs = useCallback(async () => {
    setLcvLoading(true)
    try {
      const res = await wmsApi.listLandedCostVouchers({ page: lcvPage, size: 20 })
      if (res.code === 0 && res.data) {
        setLcvs(res.data.list || [])
        setLcvTotal(res.data.total || 0)
      }
    } finally {
      setLcvLoading(false)
    }
  }, [lcvPage])

  useEffect(() => {
    if (subView === 'ledger') void loadLedger()
    else if (subView === 'batches') void loadBatches()
    else if (subView === 'serials') void loadSerials()
    else if (subView === 'landed_cost') void loadLcvs()
  }, [loadBatches, loadLcvs, loadLedger, loadSerials, subView])

  /* ---------------- Batch Handlers ---------------- */
  const handleSaveBatch = async () => {
    if (!batchForm.batch_no.trim() || !batchForm.item_id) {
      onNotify('warning', '请填写批次号并选择对应物料 SKU')
      return
    }
    setSavingBatch(true)
    try {
      const res = editingBatchId
        ? await wmsApi.updateBatch(editingBatchId, batchForm)
        : await wmsApi.createBatch(batchForm)
      if (res.code !== 0) {
        onNotify('error', res.message || '保存批次失败')
        return
      }
      onNotify('success', editingBatchId ? '批次档案已更新' : '新批次档案已创建')
      setBatchModalOpen(false)
      void loadBatches()
      onDataChanged()
    } finally {
      setSavingBatch(false)
    }
  }

  /* ---------------- Serial Handlers ---------------- */
  const handleSaveSerial = async () => {
    if (!serialForm.serial_no.trim() || !serialForm.item_id) {
      onNotify('warning', '请填写序列号并选择对应物料 SKU')
      return
    }
    setSavingSerial(true)
    try {
      const res = editingSerialId
        ? await wmsApi.updateSerial(editingSerialId, serialForm)
        : await wmsApi.createSerial(serialForm)
      if (res.code !== 0) {
        onNotify('error', res.message || '保存序列号失败')
        return
      }
      onNotify('success', editingSerialId ? '序列号档案已更新' : '新序列号已登记')
      setSerialModalOpen(false)
      void loadSerials()
    } finally {
      setSavingSerial(false)
    }
  }

  /* ---------------- Landed Cost Handlers ---------------- */
  const openCreateLcv = async () => {
    setLcvBasis('amount')
    setLcvRemarks('')
    setLcvItems([])
    setLcvCharges([
      { charge_type: 'freight', description: '海运 / 空运费', currency: 'CNY', exchange_rate_cny: 1, amount: 0 },
      { charge_type: 'customs', description: '进口关税与清关费', currency: 'CNY', exchange_rate_cny: 1, amount: 0 },
    ])
    setLcvModalOpen(true)
    const res = await wmsApi.listPurchaseReceipts({ doc_status: 'submitted', is_return: false, page: 1, size: 50 })
    if (res.code === 0 && res.data) {
      setSubmittedReceipts(res.data.list || [])
    }
  }

  const handleAddPurchaseReceiptToLcv = async () => {
    if (!selectedPrIdToAdd) return
    const prId = Number(selectedPrIdToAdd)
    if (!prId) return
    const res = await wmsApi.getPurchaseReceipt(prId)
    if (res.code !== 0 || !res.data) {
      onNotify('error', res.message || '加载采购入库单明细失败')
      return
    }
    const pr = res.data
    const newItems = (pr.items || [])
      .filter((it) => it.accepted_qty > 0)
      .filter((it) => !lcvItems.some((existing) => existing.purchase_receipt_item_id === it.id))
      .map((it) => ({
        purchase_receipt_id: pr.id,
        purchase_receipt_item_id: it.id,
        item_id: it.item_id,
        warehouse_id: it.accepted_warehouse_id || pr.accepted_warehouse_id || 0,
        qty: it.accepted_qty,
        base_amount_cny: it.amount_cny || it.accepted_qty * it.unit_cost_cny,
        applicable_charges_cny: 0,
        receipt_no: pr.receipt_no,
        item_code: it.item_code,
        item_name: it.item_name,
        warehouse_name: it.accepted_warehouse_name || pr.accepted_warehouse_name,
      }))
    if (newItems.length === 0) {
      onNotify('info', '该采购入库单明细已全部加入或无合格入库行')
      return
    }
    setLcvItems((prev) => [...prev, ...newItems])
    setSelectedPrIdToAdd('')
  }

  const totalLcvChargesCny = useMemo(
    () => lcvCharges.reduce((sum, c) => sum + (c.amount || 0) * (c.exchange_rate_cny || 1), 0),
    [lcvCharges],
  )

  const handleSaveLcv = async () => {
    const validCharges = lcvCharges.filter((c) => c.amount > 0)
    if (lcvItems.length === 0 || validCharges.length === 0) {
      onNotify('warning', '请至少选择 1 行已提交的采购入库明细，并填写大于 0 的待分摊费用')
      return
    }
    const payload: ErpLandedCostVoucherInput = {
      distribute_charges_based_on: lcvBasis,
      remarks: lcvRemarks.trim(),
      items: lcvItems.map((it) => ({
        purchase_receipt_id: it.purchase_receipt_id,
        purchase_receipt_item_id: it.purchase_receipt_item_id,
        item_id: it.item_id,
        warehouse_id: it.warehouse_id,
        qty: it.qty,
        base_amount_cny: it.base_amount_cny,
        applicable_charges_cny: lcvBasis === 'manual' ? it.applicable_charges_cny : 0,
      })),
      charges: validCharges,
    }
    setSavingLcv(true)
    try {
      const res = await wmsApi.createLandedCostVoucher(payload)
      if (res.code !== 0 || !res.data) {
        onNotify('error', res.message || '创建到岸成本分摊单失败')
        return
      }
      onNotify('success', `到岸成本分摊单 ${res.data.lcv_no} 已创建（草稿）`)
      setLcvModalOpen(false)
      void loadLcvs()
    } finally {
      setSavingLcv(false)
    }
  }

  const openLcvDetail = async (id: number) => {
    setLcvDrawerOpen(true)
    const res = await wmsApi.getLandedCostVoucher(id)
    if (res.code === 0 && res.data) {
      setSelectedLcv(res.data)
    } else {
      onNotify('error', res.message || '加载到岸成本单失败')
      setLcvDrawerOpen(false)
    }
  }

  const handleSubmitLcv = async (doc: ErpLandedCostVoucher) => {
    setSubmittingLcv(true)
    try {
      const res = await wmsApi.submitLandedCostVoucher(doc.id)
      if (res.code !== 0 || !res.data) {
        onNotify('error', res.message || '提交到岸成本分摊失败')
        return
      }
      onNotify('success', `到岸成本单 ${doc.lcv_no} 已提交，运费/关税已资本化分摊回对应 SKU 库存估值成本`)
      setSelectedLcv(res.data)
      void loadLcvs()
      onDataChanged()
    } finally {
      setSubmittingLcv(false)
    }
  }

  return (
    <div className="space-y-3.5">
      {/* Sub-view Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['ledger', '库存流水台账', FileSpreadsheet],
              ['batches', '批次与效期预警', CalendarClock],
              ['serials', '序列号追溯', QrCode],
              ['landed_cost', '到岸成本分摊', Coins],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubView(id)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition ${
                subView === id
                  ? 'bg-[#2F567E]/12 text-[#224264] ring-1 ring-inset ring-[#2F567E]/25'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {subView === 'batches' && access.canCreate && (
            <button
              type="button"
              onClick={() => {
                setEditingBatchId(null)
                setBatchForm({
                  batch_no: '',
                  item_id: allItemsBrief[0]?.id || 0,
                  supplier_id: null,
                  mfg_date: null,
                  expiry_date: null,
                  batch_qty: 0,
                  status: 'active',
                  notes: '',
                })
                setBatchModalOpen(true)
              }}
              className={BTN_PRIMARY}
            >
              <Plus className="h-3.5 w-3.5" />
              登记批次
            </button>
          )}
          {subView === 'serials' && access.canCreate && (
            <button
              type="button"
              onClick={() => {
                setEditingSerialId(null)
                setSerialForm({
                  serial_no: '',
                  item_id: allItemsBrief[0]?.id || 0,
                  warehouse_id: leafWarehouses[0]?.id || null,
                  batch_id: null,
                  status: 'active',
                  customer_id: null,
                  supplier_id: null,
                  warranty_expiry_date: null,
                  purchase_cost_cny: 0,
                  notes: '',
                })
                setSerialModalOpen(true)
              }}
              className={BTN_PRIMARY}
            >
              <Plus className="h-3.5 w-3.5" />
              登记序列号
            </button>
          )}
          {subView === 'landed_cost' && access.canCreate && access.canViewCost && (
            <button type="button" onClick={() => void openCreateLcv()} className={BTN_PRIMARY}>
              <Plus className="h-3.5 w-3.5" />
              新建到岸成本分摊单
            </button>
          )}
        </div>
      </div>

      {/* ========================== 1. STOCK LEDGER ========================== */}
      {subView === 'ledger' && (
        <>
          <div className="grid gap-2 rounded-xl border border-slate-200/80 bg-white p-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
            <select
              value={ledgerItemId}
              onChange={(e) => {
                setLedgerItemId(e.target.value)
                setLedgerPage(1)
              }}
              className={SELECT_CLS}
            >
              <option value="">全部物料 SKU</option>
              {allItemsBrief.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.item_code} - {it.item_name}
                </option>
              ))}
            </select>
            <select
              value={ledgerWhId}
              onChange={(e) => {
                setLedgerWhId(e.target.value)
                setLedgerPage(1)
              }}
              className={SELECT_CLS}
            >
              <option value="">全部仓库</option>
              {leafWarehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
            <select
              value={ledgerVoucherType}
              onChange={(e) => {
                setLedgerVoucherType(e.target.value)
                setLedgerPage(1)
              }}
              className={SELECT_CLS}
            >
              <option value="">全部凭证类型</option>
              {Object.entries(VOUCHER_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={ledgerVoucherNo}
              onChange={(e) => {
                setLedgerVoucherNo(e.target.value)
                setLedgerPage(1)
              }}
              placeholder="凭证单号..."
              className={`${INPUT_CLS} font-mono`}
            />
            <input
              type="text"
              value={ledgerBatchNo}
              onChange={(e) => {
                setLedgerBatchNo(e.target.value)
                setLedgerPage(1)
              }}
              placeholder="批次号..."
              className={`${INPUT_CLS} font-mono`}
            />
            <div className="flex gap-1.5 sm:col-span-2 lg:col-span-2 xl:col-span-1">
              <input
                type="date"
                value={ledgerFromDate}
                onChange={(e) => {
                  setLedgerFromDate(e.target.value)
                  setLedgerPage(1)
                }}
                className={`${INPUT_CLS} min-w-0 flex-1`}
                aria-label="起始日期"
              />
              <input
                type="date"
                value={ledgerToDate}
                onChange={(e) => {
                  setLedgerToDate(e.target.value)
                  setLedgerPage(1)
                }}
                className={`${INPUT_CLS} min-w-0 flex-1`}
                aria-label="截止日期"
              />
              <button
                type="button"
                onClick={() => void loadLedger()}
                aria-label="刷新台账"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {!access.canViewCost && (
            <div className="rounded-xl border border-sky-200/80 bg-sky-50/70 px-3.5 py-2 text-xs text-[#224264]">
              不可变库存台账已按权限自动隐藏入库单价、移动加权估值成本与库存变动金额，仅展示数量收发结存。
            </div>
          )}

          {ledgerLoading ? (
            <WmsLoading label="正在查询不可变库存流水台账..." />
          ) : ledger.length === 0 ? (
            <WmsEmpty
              title="暂无库存流水台账"
              description="每次提交出入库、采购入库、销售出库或盘点单均会在此生成不可篡改的追加流水；取消单据仅追加红字冲销分录。"
            />
          ) : (
            <>
              <div className="hidden overflow-hidden rounded-xl border border-slate-200/80 bg-white lg:block">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                        <th className="px-3 py-2.5">过账时间</th>
                        <th className="px-3 py-2.5">凭证类型 / 单号</th>
                        <th className="px-3 py-2.5">物料 SKU</th>
                        <th className="px-3 py-2.5">仓库 / 批次</th>
                        <th className="px-3 py-2.5 text-right">变动量</th>
                        <th className="px-3 py-2.5 text-right">结存数量</th>
                        {access.canViewCost && (
                          <>
                            <th className="px-3 py-2.5 text-right">入/出库价</th>
                            <th className="px-3 py-2.5 text-right">估值单价</th>
                            <th className="px-3 py-2.5 text-right">金额变动 / 结存额</th>
                          </>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {ledger.map((row) => {
                        const showCost = access.canViewCost && !row.cost_redacted
                        return (
                          <tr
                            key={row.id}
                            className={`hover:bg-slate-50/70 ${row.is_reversal ? 'bg-rose-50/30' : ''}`}
                          >
                            <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-slate-500 tabular-nums">
                              {formatDateTime(row.posting_at)}
                            </td>
                            <td className="px-3 py-2">
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                                  {VOUCHER_TYPE_LABELS[row.voucher_type] || row.voucher_type}
                                </span>
                                {row.is_reversal && (
                                  <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                                    红字冲销
                                  </span>
                                )}
                                {row.is_cancelled && !row.is_reversal && (
                                  <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] text-slate-500">
                                    原单已取消
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 font-mono font-semibold text-[#2F567E]">{row.voucher_no}</div>
                            </td>
                            <td className="px-3 py-2">
                              <div className="font-mono font-semibold text-slate-800">{row.item_code}</div>
                              <div className="max-w-[180px] truncate text-slate-600">{row.item_name}</div>
                            </td>
                            <td className="px-3 py-2">
                              <div className="text-slate-800">{row.warehouse_name}</div>
                              {(row.batch_no || row.serial_no) && (
                                <div className="font-mono text-[10px] text-slate-400">
                                  {[row.batch_no ? `批:${row.batch_no}` : '', row.serial_no ? `SN:${row.serial_no}` : '']
                                    .filter(Boolean)
                                    .join(' ')}
                                </div>
                              )}
                            </td>
                            <td
                              className={`px-3 py-2 text-right font-mono font-bold tabular-nums ${
                                row.qty_delta >= 0 ? 'text-emerald-700' : 'text-rose-600'
                              }`}
                            >
                              {row.qty_delta > 0 ? '+' : ''}
                              {formatQty(row.qty_delta)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-slate-900">
                              {formatQty(row.qty_after)} {row.stock_uom || ''}
                            </td>
                            {access.canViewCost && (
                              <>
                                <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600">
                                  {showCost
                                    ? formatMoney(row.qty_delta >= 0 ? row.incoming_rate : row.outgoing_rate, 'CNY')
                                    : '-'}
                                </td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-800">
                                  {showCost ? formatMoney(row.valuation_rate, 'CNY') : '-'}
                                </td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums">
                                  {showCost ? (
                                    <>
                                      <div
                                        className={
                                          row.stock_value_diff >= 0 ? 'text-emerald-700' : 'text-rose-600'
                                        }
                                      >
                                        {row.stock_value_diff > 0 ? '+' : ''}
                                        {formatMoney(row.stock_value_diff, 'CNY')}
                                      </div>
                                      <div className="text-[10px] text-slate-500">
                                        余额 {formatMoney(row.stock_value, 'CNY')}
                                      </div>
                                    </>
                                  ) : (
                                    '-'
                                  )}
                                </td>
                              </>
                            )}
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="grid gap-2.5 lg:hidden">
                {ledger.map((row) => (
                  <article key={row.id} className="rounded-xl border border-slate-200/80 bg-white p-3.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="font-mono font-semibold text-[#2F567E]">{row.voucher_no}</span>
                        <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                          {VOUCHER_TYPE_LABELS[row.voucher_type] || row.voucher_type}
                        </span>
                      </div>
                      <span
                        className={`font-mono text-sm font-bold ${
                          row.qty_delta >= 0 ? 'text-emerald-700' : 'text-rose-600'
                        }`}
                      >
                        {row.qty_delta > 0 ? '+' : ''}
                        {formatQty(row.qty_delta)}
                      </span>
                    </div>
                    <div className="mt-1 font-medium text-slate-900">
                      {row.item_code} · {row.item_name}
                    </div>
                    <div className="mt-1 flex flex-wrap justify-between gap-2 text-[11px] text-slate-500">
                      <span>
                        {row.warehouse_name} · 结存 {formatQty(row.qty_after)}
                      </span>
                      <span>{formatDateTime(row.posting_at)}</span>
                    </div>
                  </article>
                ))}
              </div>

              <WmsPagination page={ledgerPage} size={50} total={ledgerTotal} onChange={setLedgerPage} />
            </>
          )}
        </>
      )}

      {/* ========================== 2. BATCHES & EXPIRY ========================== */}
      {subView === 'batches' && (
        <>
          <div className="flex flex-col gap-2 rounded-xl border border-slate-200/80 bg-white p-3 md:flex-row md:items-center">
            <div className="relative flex h-9 w-full items-center rounded-lg border border-slate-200 bg-slate-50/70 md:w-64">
              <Search className="ml-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={batchQ}
                onChange={(e) => setBatchQ(e.target.value)}
                placeholder="搜索批次号或 SKU..."
                className="h-full flex-1 bg-transparent px-2 text-xs outline-none"
              />
              {batchQ && (
                <button type="button" onClick={() => setBatchQ('')} className="mr-1.5 text-slate-400">
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <select
              value={batchStatus}
              onChange={(e) => setBatchStatus(e.target.value)}
              className="h-9 rounded-lg border border-slate-200 px-2.5 text-xs"
            >
              <option value="">全部批次状态</option>
              <option value="active">有效在库</option>
              <option value="quarantine">隔离待检</option>
              <option value="expired">已过期</option>
              <option value="depleted">已耗尽</option>
            </select>
            <select
              value={expiringDays}
              onChange={(e) => setExpiringDays(e.target.value)}
              className="h-9 rounded-lg border border-amber-200 bg-amber-50/40 px-2.5 text-xs font-medium text-amber-800"
            >
              <option value="">全部效期范围</option>
              <option value="7">7 天内即将到期</option>
              <option value="30">30 天内即将到期</option>
              <option value="90">90 天内即将到期</option>
            </select>
            <button type="button" onClick={() => void loadBatches()} className={`${BTN_SECONDARY} md:ml-auto`}>
              <RefreshCw className="h-3.5 w-3.5" />
              刷新
            </button>
          </div>

          {batchesLoading ? (
            <WmsLoading />
          ) : batches.length === 0 ? (
            <WmsEmpty title="暂无批次档案" description="可登记生产日期与效期到期日，系统将自动计算剩余效期天数并预警临期批次。" />
          ) : (
            <div className="grid gap-2.5 md:grid-cols-2">
              {batches.map((b) => {
                const st = BATCH_STATUS_META[b.status] || BATCH_STATUS_META.active
                const nearExpiry = typeof b.days_to_expiry === 'number' && b.days_to_expiry <= 30
                const expired = typeof b.days_to_expiry === 'number' && b.days_to_expiry < 0
                return (
                  <article
                    key={b.id}
                    className={`rounded-xl border bg-white p-4 text-xs ${
                      expired ? 'border-rose-200' : nearExpiry ? 'border-amber-200' : 'border-slate-200/80'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-bold text-[#2F567E]">{b.batch_no}</span>
                          <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${st.cls}`}>
                            {st.label}
                          </span>
                          {typeof b.days_to_expiry === 'number' && (
                            <span
                              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                expired
                                  ? 'bg-rose-100 text-rose-700'
                                  : nearExpiry
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-emerald-50 text-emerald-700'
                              }`}
                            >
                              {expired ? (
                                <>
                                  <AlertTriangle className="h-3 w-3" /> 已过期 {Math.abs(b.days_to_expiry)} 天
                                </>
                              ) : (
                                `距到期 ${b.days_to_expiry} 天`
                              )}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 font-medium text-slate-800">
                          {b.item_code} · {b.item_name}
                        </div>
                      </div>
                      {access.canWrite && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingBatchId(b.id)
                            setBatchForm({
                              batch_no: b.batch_no,
                              item_id: b.item_id,
                              supplier_id: b.supplier_id ?? null,
                              mfg_date: b.mfg_date ?? null,
                              expiry_date: b.expiry_date ?? null,
                              batch_qty: b.batch_qty,
                              status: b.status,
                              notes: b.notes || '',
                            })
                            setBatchModalOpen(true)
                          }}
                          className="rounded-md border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50"
                          aria-label="编辑批次"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="mt-2.5 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 px-2.5 py-2 text-[11px]">
                      <div>
                        <div className="text-slate-400">批次结存</div>
                        <div className="font-mono font-semibold text-slate-900">{formatQty(b.batch_qty)}</div>
                      </div>
                      <div>
                        <div className="text-slate-400">生产日期</div>
                        <div className="font-mono text-slate-700">{formatDate(b.mfg_date)}</div>
                      </div>
                      <div>
                        <div className="text-slate-400">有效期至</div>
                        <div className="font-mono font-semibold text-slate-800">{formatDate(b.expiry_date)}</div>
                      </div>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </>
      )}

      {/* ========================== 3. SERIALS TRACEABILITY ========================== */}
      {subView === 'serials' && (
        <>
          <div className="flex flex-col gap-2 rounded-xl border border-slate-200/80 bg-white p-3 md:flex-row md:items-center">
            <div className="relative flex h-9 w-full items-center rounded-lg border border-slate-200 bg-slate-50/70 md:w-64">
              <Search className="ml-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={serialQ}
                onChange={(e) => setSerialQ(e.target.value)}
                placeholder="按序列号 SN / SKU / 客户检索..."
                className="h-full flex-1 bg-transparent px-2 text-xs outline-none"
              />
            </div>
            <select
              value={serialWhId}
              onChange={(e) => setSerialWhId(e.target.value)}
              className="h-9 rounded-lg border border-slate-200 px-2.5 text-xs"
            >
              <option value="">全部所在仓</option>
              {leafWarehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
            <select
              value={serialStatus}
              onChange={(e) => setSerialStatus(e.target.value)}
              className="h-9 rounded-lg border border-slate-200 px-2.5 text-xs"
            >
              <option value="">全部状态</option>
              {Object.entries(SERIAL_STATUS_META).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
            <button type="button" onClick={() => void loadSerials()} className={`${BTN_SECONDARY} md:ml-auto`}>
              <RefreshCw className="h-3.5 w-3.5" />
              刷新
            </button>
          </div>

          {serialsLoading ? (
            <WmsLoading />
          ) : serials.length === 0 ? (
            <WmsEmpty title="暂无序列号记录" description="高价值设备或整机可一物一码追踪当前仓位、交付客户与质保到期日。" />
          ) : (
            <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                      <th className="px-3.5 py-2.5">序列号 (SN)</th>
                      <th className="px-3 py-2.5">物料 SKU</th>
                      <th className="px-3 py-2.5">当前仓 / 交付客户</th>
                      <th className="px-3 py-2.5">质保到期</th>
                      {access.canViewCost && <th className="px-3 py-2.5 text-right">采购成本 (CNY)</th>}
                      <th className="px-3 py-2.5">状态</th>
                      <th className="px-3.5 py-2.5 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {serials.map((sn) => {
                      const st = SERIAL_STATUS_META[sn.status] || SERIAL_STATUS_META.active
                      return (
                        <tr key={sn.id} className="hover:bg-slate-50/70">
                          <td className="px-3.5 py-2.5 font-mono font-semibold text-[#2F567E]">{sn.serial_no}</td>
                          <td className="px-3 py-2.5">
                            <div className="font-mono text-slate-800">{sn.item_code}</div>
                            <div className="text-slate-500">{sn.item_name}</div>
                          </td>
                          <td className="px-3 py-2.5 text-slate-700">
                            <div>仓：{sn.warehouse_name || '—'}</div>
                            {sn.customer_name && <div className="text-[11px] text-sky-700">客：{sn.customer_name}</div>}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-slate-600">{formatDate(sn.warranty_expiry_date)}</td>
                          {access.canViewCost && (
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                              {sn.cost_redacted ? '-' : formatMoney(sn.purchase_cost_cny, 'CNY')}
                            </td>
                          )}
                          <td className="px-3 py-2.5">
                            <span className={`inline-flex rounded border px-2 py-0.5 text-[11px] font-medium ${st.cls}`}>
                              {st.label}
                            </span>
                          </td>
                          <td className="px-3.5 py-2.5 text-right">
                            {access.canWrite && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingSerialId(sn.id)
                                  setSerialForm({
                                    serial_no: sn.serial_no,
                                    item_id: sn.item_id,
                                    warehouse_id: sn.warehouse_id ?? null,
                                    batch_id: sn.batch_id ?? null,
                                    status: sn.status,
                                    customer_id: sn.customer_id ?? null,
                                    supplier_id: sn.supplier_id ?? null,
                                    warranty_expiry_date: sn.warranty_expiry_date ?? null,
                                    purchase_cost_cny: sn.purchase_cost_cny,
                                    notes: sn.notes || '',
                                  })
                                  setSerialModalOpen(true)
                                }}
                                className="rounded border border-slate-200 px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-50"
                              >
                                编辑
                              </button>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* ========================== 4. LANDED COST VOUCHERS ========================== */}
      {subView === 'landed_cost' && (
        <>
          {!access.canViewCost ? (
            <WmsEmpty
              title="到岸成本分摊仅对具备成本权限的岗位开放"
              description="到岸成本分摊涉及采购入库成本与运费/关税资本化核算，当前岗位受价格隔离规则保护。"
            />
          ) : lcvLoading ? (
            <WmsLoading />
          ) : lcvs.length === 0 ? (
            <WmsEmpty
              title="暂无到岸成本分摊单"
              description="可将海空运费、进口关税、清关费、货运保险按金额或数量分摊回已提交的采购入库单，精准重算 SKU 真实库存估值单价。"
              action={
                access.canCreate && (
                  <button type="button" onClick={() => void openCreateLcv()} className={BTN_PRIMARY}>
                    <Plus className="h-3.5 w-3.5" />
                    新建到岸成本分摊单
                  </button>
                )
              }
            />
          ) : (
            <>
              <div className="space-y-2.5">
                {lcvs.map((doc) => (
                  <article
                    key={doc.id}
                    className="flex flex-col gap-3 rounded-xl border border-slate-200/80 bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void openLcvDetail(doc.id)}
                          className="font-mono text-xs font-semibold text-[#2F567E] hover:underline"
                        >
                          {doc.lcv_no}
                        </button>
                        <DocumentStatusBadge docStatus={doc.doc_status} />
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
                          {LANDED_COST_BASIS_LABELS[doc.distribute_charges_based_on as WmsLandedCostBasis] ||
                            doc.distribute_charges_based_on}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-4 text-xs text-slate-600">
                        <span>
                          待分摊费用合计：
                          <strong className="font-mono text-slate-900">
                            {formatMoney(doc.total_charges_cny, 'CNY')}
                          </strong>
                        </span>
                        <span className="text-slate-400">{formatDateTime(doc.posting_at)}</span>
                        {doc.remarks && <span className="truncate text-slate-500">{doc.remarks}</span>}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <button type="button" onClick={() => void openLcvDetail(doc.id)} className={BTN_SECONDARY}>
                        <Eye className="h-3.5 w-3.5" />
                        详情
                      </button>
                      {doc.doc_status === 'draft' && access.canSubmit && (
                        <button
                          type="button"
                          disabled={submittingLcv}
                          onClick={() => void handleSubmitLcv(doc)}
                          className={BTN_PRIMARY}
                        >
                          提交分摊
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </div>
              <WmsPagination page={lcvPage} size={20} total={lcvTotal} onChange={setLcvPage} />
            </>
          )}
        </>
      )}

      {/* Modal: Batch CRUD */}
      <WmsModal
        open={batchModalOpen}
        onClose={() => setBatchModalOpen(false)}
        title={editingBatchId ? '编辑批次档案' : '登记新批次'}
        size="md"
        footer={
          <>
            <button type="button" onClick={() => setBatchModalOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button type="button" disabled={savingBatch} onClick={() => void handleSaveBatch()} className={BTN_PRIMARY}>
              {savingBatch && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存批次
            </button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <WmsField label="批次号" required>
            <input
              type="text"
              value={batchForm.batch_no}
              onChange={(e) => setBatchForm((f) => ({ ...f, batch_no: e.target.value }))}
              placeholder="如 LOT-202604-001"
              className={`${INPUT_CLS} font-mono`}
            />
          </WmsField>
          <WmsField label="物料 SKU" required>
            <select
              value={batchForm.item_id || ''}
              onChange={(e) => setBatchForm((f) => ({ ...f, item_id: Number(e.target.value) || 0 }))}
              className={SELECT_CLS}
            >
              <option value="">请选择物料</option>
              {allItemsBrief.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.item_code} - {it.item_name}
                </option>
              ))}
            </select>
          </WmsField>
          <WmsField label="生产日期">
            <input
              type="date"
              value={batchForm.mfg_date || ''}
              onChange={(e) => setBatchForm((f) => ({ ...f, mfg_date: e.target.value || null }))}
              className={INPUT_CLS}
            />
          </WmsField>
          <WmsField label="有效期至">
            <input
              type="date"
              value={batchForm.expiry_date || ''}
              onChange={(e) => setBatchForm((f) => ({ ...f, expiry_date: e.target.value || null }))}
              className={INPUT_CLS}
            />
          </WmsField>
          <WmsField label="批次状态">
            <select
              value={batchForm.status || 'active'}
              onChange={(e) => setBatchForm((f) => ({ ...f, status: e.target.value }))}
              className={SELECT_CLS}
            >
              <option value="active">有效在库</option>
              <option value="quarantine">隔离待检</option>
              <option value="expired">已过期</option>
              <option value="depleted">已耗尽</option>
            </select>
          </WmsField>
          {access.canViewCost && (
            <WmsField label="来源供应商">
              <select
                value={batchForm.supplier_id ?? ''}
                onChange={(e) =>
                  setBatchForm((f) => ({ ...f, supplier_id: e.target.value ? Number(e.target.value) : null }))
                }
                className={SELECT_CLS}
              >
                <option value="">不指定</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </WmsField>
          )}
          <WmsField label="备注" className="sm:col-span-2">
            <input
              type="text"
              value={batchForm.notes || ''}
              onChange={(e) => setBatchForm((f) => ({ ...f, notes: e.target.value }))}
              className={INPUT_CLS}
            />
          </WmsField>
        </div>
      </WmsModal>

      {/* Modal: Serial CRUD */}
      <WmsModal
        open={serialModalOpen}
        onClose={() => setSerialModalOpen(false)}
        title={editingSerialId ? '编辑序列号档案' : '登记序列号 (SN)'}
        size="md"
        footer={
          <>
            <button type="button" onClick={() => setSerialModalOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button
              type="button"
              disabled={savingSerial}
              onClick={() => void handleSaveSerial()}
              className={BTN_PRIMARY}
            >
              {savingSerial && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存序列号
            </button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <WmsField label="序列号 (SN)" required>
            <input
              type="text"
              value={serialForm.serial_no}
              onChange={(e) => setSerialForm((f) => ({ ...f, serial_no: e.target.value }))}
              placeholder="唯一出厂序列号"
              className={`${INPUT_CLS} font-mono`}
            />
          </WmsField>
          <WmsField label="物料 SKU" required>
            <select
              value={serialForm.item_id || ''}
              onChange={(e) => setSerialForm((f) => ({ ...f, item_id: Number(e.target.value) || 0 }))}
              className={SELECT_CLS}
            >
              <option value="">请选择物料</option>
              {allItemsBrief.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.item_code} - {it.item_name}
                </option>
              ))}
            </select>
          </WmsField>
          <WmsField label="当前所在仓库">
            <select
              value={serialForm.warehouse_id ?? ''}
              onChange={(e) =>
                setSerialForm((f) => ({ ...f, warehouse_id: e.target.value ? Number(e.target.value) : null }))
              }
              className={SELECT_CLS}
            >
              <option value="">不在库 / 已交付</option>
              {leafWarehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </WmsField>
          <WmsField label="状态">
            <select
              value={serialForm.status || 'active'}
              onChange={(e) => setSerialForm((f) => ({ ...f, status: e.target.value }))}
              className={SELECT_CLS}
            >
              {Object.entries(SERIAL_STATUS_META).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
          </WmsField>
          <WmsField label="交付客户">
            <select
              value={serialForm.customer_id ?? ''}
              onChange={(e) =>
                setSerialForm((f) => ({ ...f, customer_id: e.target.value ? Number(e.target.value) : null }))
              }
              className={SELECT_CLS}
            >
              <option value="">未交付客户</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </WmsField>
          <WmsField label="质保到期日">
            <input
              type="date"
              value={serialForm.warranty_expiry_date || ''}
              onChange={(e) => setSerialForm((f) => ({ ...f, warranty_expiry_date: e.target.value || null }))}
              className={INPUT_CLS}
            />
          </WmsField>
          {access.canViewCost && (
            <WmsField label="单件采购成本 (CNY)">
              <input
                type="number"
                min="0"
                step="0.01"
                value={serialForm.purchase_cost_cny ?? 0}
                onChange={(e) => setSerialForm((f) => ({ ...f, purchase_cost_cny: Number(e.target.value) || 0 }))}
                className={`${INPUT_CLS} font-mono`}
              />
            </WmsField>
          )}
          <WmsField label="备注">
            <input
              type="text"
              value={serialForm.notes || ''}
              onChange={(e) => setSerialForm((f) => ({ ...f, notes: e.target.value }))}
              className={INPUT_CLS}
            />
          </WmsField>
        </div>
      </WmsModal>

      {/* Modal: Create Landed Cost Voucher */}
      <WmsModal
        open={lcvModalOpen}
        onClose={() => setLcvModalOpen(false)}
        title="新建到岸成本分摊单"
        subtitle="选择已提交的采购入库单并录入运费、关税与保险费，提交后自动资本化回对应 SKU 成本"
        size="xl"
        footer={
          <>
            <button type="button" onClick={() => setLcvModalOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button type="button" disabled={savingLcv} onClick={() => void handleSaveLcv()} className={BTN_PRIMARY}>
              {savingLcv && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存草稿
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <WmsField label="费用分摊依据" required>
              <select
                value={lcvBasis}
                onChange={(e) => setLcvBasis(e.target.value as WmsLandedCostBasis)}
                className={SELECT_CLS}
              >
                <option value="amount">按入库金额比例分摊</option>
                <option value="qty">按入库数量比例分摊</option>
                <option value="manual">手工指定分摊金额</option>
              </select>
            </WmsField>
            <WmsField label="添加已提交采购入库单">
              <div className="flex gap-1.5">
                <select
                  value={selectedPrIdToAdd}
                  onChange={(e) => setSelectedPrIdToAdd(e.target.value)}
                  className={`${SELECT_CLS} flex-1`}
                >
                  <option value="">选择采购入库单</option>
                  {submittedReceipts.map((pr) => (
                    <option key={pr.id} value={pr.id}>
                      {pr.receipt_no} · {pr.supplier_name || '未指定供应商'}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!selectedPrIdToAdd}
                  onClick={() => void handleAddPurchaseReceiptToLcv()}
                  className={BTN_SECONDARY}
                >
                  加入明细
                </button>
              </div>
            </WmsField>
            <WmsField label="单据备注">
              <input
                type="text"
                value={lcvRemarks}
                onChange={(e) => setLcvRemarks(e.target.value)}
                placeholder="如 海运头程+美国清关关税"
                className={INPUT_CLS}
              />
            </WmsField>
          </div>

          {/* Target Purchase Receipt Items */}
          <div className="rounded-xl border border-slate-200/80 p-3">
            <div className="mb-2 text-xs font-semibold text-slate-800">
              待分摊入库商品行（{lcvItems.length}）
            </div>
            {lcvItems.length === 0 ? (
              <div className="py-4 text-center text-xs text-slate-400">
                请先在上方选择一张已提交的采购入库单并点击「加入明细」
              </div>
            ) : (
              <div className="space-y-1.5">
                {lcvItems.map((it, idx) => (
                  <div
                    key={it.purchase_receipt_item_id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="font-mono font-semibold text-[#2F567E]">{it.receipt_no}</span>
                      <span className="mx-1.5 text-slate-300">|</span>
                      <span className="font-mono text-slate-800">{it.item_code}</span>{' '}
                      <span className="text-slate-600">{it.item_name}</span>
                      <span className="ml-2 text-slate-400">
                        数量 {formatQty(it.qty)} · 原货值 {formatMoney(it.base_amount_cny, 'CNY')}
                      </span>
                    </div>
                    {lcvBasis === 'manual' && (
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={it.applicable_charges_cny || 0}
                        onChange={(e) =>
                          setLcvItems((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, applicable_charges_cny: Number(e.target.value) || 0 } : row,
                            ),
                          )
                        }
                        placeholder="手工分摊(CNY)"
                        className="h-8 w-32 rounded-lg border border-slate-200 bg-white px-2 font-mono text-xs"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => setLcvItems((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Charges List */}
          <div className="rounded-xl border border-slate-200/80 p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">
                运费 / 关税 / 附加费用明细（合计 {formatMoney(totalLcvChargesCny, 'CNY')}）
              </span>
              <button
                type="button"
                onClick={() =>
                  setLcvCharges((prev) => [
                    ...prev,
                    { charge_type: 'other', description: '', currency: 'CNY', exchange_rate_cny: 1, amount: 0 },
                  ])
                }
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#2F567E] hover:underline"
              >
                <Plus className="h-3.5 w-3.5" />
                添加费用项
              </button>
            </div>
            <div className="space-y-2">
              {lcvCharges.map((ch, idx) => (
                <div key={idx} className="grid gap-2 sm:grid-cols-12">
                  <select
                    value={ch.charge_type}
                    onChange={(e) =>
                      setLcvCharges((prev) =>
                        prev.map((r, i) =>
                          i === idx ? { ...r, charge_type: e.target.value as WmsLandedCostChargeType } : r,
                        ),
                      )
                    }
                    className={`${SELECT_CLS} sm:col-span-3`}
                  >
                    {(Object.keys(LANDED_COST_CHARGE_LABELS) as WmsLandedCostChargeType[]).map((k) => (
                      <option key={k} value={k}>
                        {LANDED_COST_CHARGE_LABELS[k]}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={ch.description || ''}
                    onChange={(e) =>
                      setLcvCharges((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, description: e.target.value } : r)),
                      )
                    }
                    placeholder="费用说明"
                    className={`${INPUT_CLS} sm:col-span-3`}
                  />
                  <select
                    value={ch.currency || 'CNY'}
                    onChange={(e) =>
                      setLcvCharges((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, currency: e.target.value } : r)),
                      )
                    }
                    className={`${SELECT_CLS} sm:col-span-2`}
                  >
                    {COMMON_CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="0.0001"
                    step="0.01"
                    value={ch.exchange_rate_cny ?? 1}
                    onChange={(e) =>
                      setLcvCharges((prev) =>
                        prev.map((r, i) =>
                          i === idx ? { ...r, exchange_rate_cny: Number(e.target.value) || 1 } : r,
                        ),
                      )
                    }
                    placeholder="汇率"
                    className={`${INPUT_CLS} font-mono sm:col-span-1`}
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={ch.amount}
                    onChange={(e) =>
                      setLcvCharges((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, amount: Number(e.target.value) || 0 } : r)),
                      )
                    }
                    placeholder="金额"
                    className={`${INPUT_CLS} font-mono sm:col-span-2`}
                  />
                  <button
                    type="button"
                    disabled={lcvCharges.length <= 1}
                    onClick={() => setLcvCharges((prev) => prev.filter((_, i) => i !== idx))}
                    className="inline-flex h-9 items-center justify-center rounded-lg border border-slate-200 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30 sm:col-span-1"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </WmsModal>

      {/* Drawer: Landed Cost Voucher Detail */}
      <WmsDrawer
        open={lcvDrawerOpen}
        onClose={() => setLcvDrawerOpen(false)}
        title={selectedLcv ? selectedLcv.lcv_no : '到岸成本分摊单详情'}
        subtitle={
          selectedLcv
            ? `${
                LANDED_COST_BASIS_LABELS[selectedLcv.distribute_charges_based_on as WmsLandedCostBasis] ||
                selectedLcv.distribute_charges_based_on
              } · 费用合计 ${formatMoney(selectedLcv.total_charges_cny, 'CNY')}`
            : ''
        }
        badge={selectedLcv && <DocumentStatusBadge docStatus={selectedLcv.doc_status} size="md" />}
        actions={
          selectedLcv && selectedLcv.doc_status === 'draft' && access.canSubmit ? (
            <button
              type="button"
              disabled={submittingLcv}
              onClick={() => void handleSubmitLcv(selectedLcv)}
              className={BTN_PRIMARY}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              提交并资本化入库成本
            </button>
          ) : undefined
        }
      >
        {!selectedLcv ? (
          <WmsLoading />
        ) : (
          <div className="space-y-4">
            <DocumentNextActionBanner docStatus={selectedLcv.doc_status} />
            <DocumentConnectionsBar
              doctype="landed_cost_voucher"
              docId={selectedLcv.id}
              docNo={selectedLcv.lcv_no}
              compact
            />

            <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
              <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-800">
                费用明细（{(selectedLcv.charges || []).length} 项）
              </div>
              <div className="divide-y divide-slate-100 text-xs">
                {(selectedLcv.charges || []).map((c) => (
                  <div key={c.id} className="flex items-center justify-between px-4 py-2">
                    <div>
                      <span className="font-medium text-slate-800">
                        {LANDED_COST_CHARGE_LABELS[c.charge_type as WmsLandedCostChargeType] || c.charge_type}
                      </span>
                      {c.description && <span className="ml-2 text-slate-500">{c.description}</span>}
                    </div>
                    <span className="font-mono font-semibold text-slate-900">
                      {formatMoney(c.amount_cny, 'CNY')}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
              <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-800">
                分摊落库商品与新估值成本（{(selectedLcv.items || []).length} 行）
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] text-slate-500">
                      <th className="px-3.5 py-2">入库单 / SKU</th>
                      <th className="px-3 py-2 text-right">数量</th>
                      <th className="px-3 py-2 text-right">原货值 (CNY)</th>
                      <th className="px-3 py-2 text-right">分摊费用</th>
                      <th className="px-3 py-2 text-right">新估值单价</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                    {(selectedLcv.items || []).map((it) => (
                      <tr key={it.id}>
                        <td className="px-3.5 py-2 font-sans">
                          <div className="font-mono font-semibold text-[#2F567E]">
                            {it.purchase_receipt_no} · {it.item_code}
                          </div>
                          <div className="text-slate-600">{it.item_name}</div>
                        </td>
                        <td className="px-3 py-2 text-right">{formatQty(it.qty)}</td>
                        <td className="px-3 py-2 text-right">{formatMoney(it.base_amount_cny, 'CNY')}</td>
                        <td className="px-3 py-2 text-right font-semibold text-amber-700">
                          +{formatMoney(it.applicable_charges_cny, 'CNY')}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-emerald-700">
                          {formatMoney(it.new_valuation_rate, 'CNY')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <DocumentTimeline doctype="landed_cost_voucher" docId={selectedLcv.id} />
          </div>
        )}
      </WmsDrawer>
    </div>
  )
}

export default WmsTraceabilityTab
