'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Eye,
  Factory,
  Loader2,
  PackageCheck,
  PackageMinus,
  Pause,
  PencilLine,
  Play,
  Plus,
  Printer,
  StopCircle,
  Trash2,
  Zap,
} from 'lucide-react'
import {
  CustomFieldsSection,
  DocumentConnectionsBar,
  DocumentNextActionBanner,
  DocumentStatusBadge,
  DocumentTimeline,
  EnterprisePrintModal,
  type PrintableDocumentData,
} from '@/components/platform'
import { mfgApi } from '@/lib/erp/mfgQcApi'
import type {
  ErpBom,
  ErpJobCard,
  ErpJobCardInput,
  ErpWorkOrder,
  ErpWorkOrderInput,
  ErpWorkstation,
  LookupItemOption,
  LookupTradeOrderOption,
  LookupUserOption,
  LookupWarehouseOption,
  WorkOrderCompleteRequest,
  WorkOrderIssueItemInput,
} from '@/types/erpMfgQc'
import {
  BTN_AMBER,
  BTN_DANGER,
  BTN_EMERALD,
  BTN_PRIMARY,
  BTN_SECONDARY,
  CostAmount,
  EmptyBox,
  fmtMins,
  fmtNum,
  FormModal,
  InlineBanner,
  INPUT_CLS,
  JOB_CARD_STATUS_LABELS,
  LABEL_CLS,
  ProgressBar,
  SELECT_CLS,
  SlideDrawer,
  TEXTAREA_CLS,
  WO_STATUS_LABELS,
} from './mfgShared'

export interface MfgWorkOrdersTabProps {
  search: string
  statusFilter: string
  items: LookupItemOption[]
  warehouses: LookupWarehouseOption[]
  tradeOrders: LookupTradeOrderOption[]
  users: LookupUserOption[]
  canCreate: boolean
  canWrite: boolean
  canDelete: boolean
  canSubmit: boolean
  canViewCost: boolean
  readOnly: boolean
  autoCreateSignal?: number
  prefillTradeOrder?: { id: number; orderNo?: string } | null
  openDocId?: number | null
  onClearOpenDoc?: () => void
  onChanged?: () => void
}

type WoSubView = 'work_orders' | 'job_cards'

export function MfgWorkOrdersTab({
  search,
  statusFilter,
  items,
  warehouses,
  tradeOrders,
  users,
  canCreate,
  canWrite,
  canDelete,
  canSubmit,
  canViewCost,
  readOnly,
  autoCreateSignal,
  prefillTradeOrder,
  openDocId,
  onClearOpenDoc,
  onChanged,
}: MfgWorkOrdersTabProps) {
  const [subView, setSubView] = useState<WoSubView>('work_orders')
  const [workOrders, setWorkOrders] = useState<ErpWorkOrder[]>([])
  const [jobCards, setJobCards] = useState<ErpJobCard[]>([])
  const [boms, setBoms] = useState<ErpBom[]>([])
  const [workstations, setWorkstations] = useState<ErpWorkstation[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busyAction, setBusyAction] = useState('')

  // Detail Drawer
  const [selectedWo, setSelectedWo] = useState<ErpWorkOrder | null>(null)
  const [woJobCards, setWoJobCards] = useState<ErpJobCard[]>([])
  const [drawerTab, setDrawerTab] = useState<'overview' | 'job_cards' | 'connections' | 'timeline'>('overview')
  const [printOpen, setPrintOpen] = useState(false)

  // Create / Edit WO Modal
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingWoId, setEditingWoId] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [woForm, setWoForm] = useState<ErpWorkOrderInput>({
    bom_id: null,
    item_id: 0,
    item_sku: '',
    item_name: '',
    planned_qty: 10,
    uom: '件',
    trade_order_id: null,
    trade_order_no: '',
    source_warehouse_id: null,
    wip_warehouse_id: null,
    fg_warehouse_id: null,
    skip_wip_transfer: false,
    owner_id: null,
    notes: '',
    custom_fields: {},
  })

  // Issue Materials Modal
  const [issueOpen, setIssueOpen] = useState(false)
  const [issueTargetWo, setIssueTargetWo] = useState<ErpWorkOrder | null>(null)
  const [issueItems, setIssueItems] = useState<WorkOrderIssueItemInput[]>([])
  const [issueSourceWh, setIssueSourceWh] = useState<number | null>(null)
  const [issueWipWh, setIssueWipWh] = useState<number | null>(null)
  const [issueAllowNeg, setIssueAllowNeg] = useState(false)
  const [issueNotes, setIssueNotes] = useState('')

  // Complete WO Modal
  const [completeOpen, setCompleteOpen] = useState(false)
  const [completeTargetWo, setCompleteTargetWo] = useState<ErpWorkOrder | null>(null)
  const [completeReq, setCompleteReq] = useState<WorkOrderCompleteRequest>({
    completed_qty: 0,
    scrap_qty: 0,
    fg_warehouse_id: null,
    source_warehouse_id: null,
    wip_warehouse_id: null,
    batch_no: '',
    allow_negative: false,
    notes: '',
  })

  // Job Card Create Modal & Action Modal
  const [jcCreateOpen, setJcCreateOpen] = useState(false)
  const [jcForm, setJcForm] = useState<ErpJobCardInput>({
    work_order_id: 0,
    operation_name: '',
    workstation_id: null,
    workstation_name: '',
    operator_id: null,
    planned_qty: 10,
    hourly_rate: 0,
    notes: '',
  })

  const [jcActionModal, setJcActionModal] = useState<{
    mode: 'pause' | 'complete'
    card: ErpJobCard
    completedQty: number
    scrapQty: number
    durationMins: string
    notes: string
  } | null>(null)

  const canMutateCreate = canCreate && !readOnly
  const canMutateWrite = canWrite && !readOnly
  const canMutateDelete = canDelete && !readOnly
  const canMutateSubmit = canSubmit && !readOnly

  const loadAll = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [woRes, jcRes, bomRes, wsRes] = await Promise.all([
        mfgApi.listWorkOrders({ search: search || undefined, status: statusFilter || undefined }),
        mfgApi.listJobCards(),
        mfgApi.listBoms({ active: true }),
        mfgApi.listWorkstations(),
      ])
      if (woRes.code !== 0) {
        setError(woRes.message || '加载生产工单失败')
        return
      }
      setWorkOrders(Array.isArray(woRes.data) ? woRes.data : [])
      if (jcRes.code === 0 && Array.isArray(jcRes.data)) setJobCards(jcRes.data)
      if (bomRes.code === 0 && Array.isArray(bomRes.data)) setBoms(bomRes.data)
      if (wsRes.code === 0 && Array.isArray(wsRes.data)) setWorkstations(wsRes.data)
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载生产工单失败')
    } finally {
      setLoading(false)
    }
  }, [search, statusFilter])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const openWoDetail = useCallback(async (id: number) => {
    setDrawerTab('overview')
    const [woRes, jcRes] = await Promise.all([
      mfgApi.getWorkOrder(id),
      mfgApi.listJobCards({ work_order_id: id }),
    ])
    if (woRes.code === 0 && woRes.data) {
      setSelectedWo(woRes.data)
      setWoJobCards(jcRes.code === 0 && Array.isArray(jcRes.data) ? jcRes.data : [])
    } else {
      setError(woRes.message || '获取生产工单详情失败')
    }
  }, [])

  useEffect(() => {
    if (openDocId && openDocId > 0) {
      void openWoDetail(openDocId)
      onClearOpenDoc?.()
    }
  }, [onClearOpenDoc, openDocId, openWoDetail])

  const openEditor = useCallback(
    (wo?: ErpWorkOrder) => {
      if (wo) {
        setEditingWoId(wo.id)
        setWoForm({
          bom_id: wo.bom_id ?? null,
          item_id: wo.item_id,
          item_sku: wo.item_sku,
          item_name: wo.item_name,
          planned_qty: wo.planned_qty,
          uom: wo.uom || '件',
          trade_order_id: wo.trade_order_id ?? null,
          trade_order_no: wo.trade_order_no || '',
          source_warehouse_id: wo.source_warehouse_id ?? null,
          wip_warehouse_id: wo.wip_warehouse_id ?? null,
          fg_warehouse_id: wo.fg_warehouse_id ?? null,
          skip_wip_transfer: wo.skip_wip_transfer,
          qc_template_id: wo.qc_template_id ?? null,
          planned_start: wo.planned_start ? wo.planned_start.slice(0, 10) : null,
          planned_end: wo.planned_end ? wo.planned_end.slice(0, 10) : null,
          owner_id: wo.owner_id ?? null,
          notes: wo.notes || '',
          custom_fields: wo.custom_fields || {},
        })
      } else {
        setEditingWoId(null)
        const defaultWh = warehouses[0]?.id ?? null
        const matchedTo = prefillTradeOrder?.id
          ? tradeOrders.find((t) => t.id === prefillTradeOrder.id)
          : undefined
        setWoForm({
          bom_id: null,
          item_id: 0,
          item_sku: '',
          item_name: '',
          planned_qty: 10,
          uom: '件',
          trade_order_id: prefillTradeOrder?.id ?? null,
          trade_order_no: prefillTradeOrder?.orderNo || matchedTo?.order_no || '',
          source_warehouse_id: defaultWh,
          wip_warehouse_id: defaultWh,
          fg_warehouse_id: defaultWh,
          skip_wip_transfer: false,
          qc_template_id: null,
          planned_start: null,
          planned_end: null,
          owner_id: null,
          notes: '',
          custom_fields: {},
        })
      }
      setEditorOpen(true)
    },
    [prefillTradeOrder, tradeOrders, warehouses],
  )

  useEffect(() => {
    if (autoCreateSignal && autoCreateSignal > 0 && canMutateCreate) {
      openEditor()
    }
  }, [autoCreateSignal, canMutateCreate, openEditor])

  const applyBomSelection = (bomId: number | null) => {
    const found = boms.find((b) => b.id === bomId)
    if (!found) {
      setWoForm((f) => ({ ...f, bom_id: null }))
      return
    }
    setWoForm((f) => ({
      ...f,
      bom_id: found.id,
      item_id: found.item_id,
      item_sku: found.item_sku,
      item_name: found.item_name,
      uom: found.uom || f.uom,
      source_warehouse_id: found.source_warehouse_id ?? f.source_warehouse_id,
      fg_warehouse_id: found.fg_warehouse_id ?? f.fg_warehouse_id,
      qc_template_id: found.qc_template_id ?? f.qc_template_id,
    }))
  }

  const saveWorkOrder = async () => {
    if (!woForm.bom_id && (!woForm.item_sku.trim() || !woForm.item_name.trim())) {
      setError('请选择物料清单 (BOM) 或填写成品编码与品名')
      return
    }
    if (!woForm.planned_qty || woForm.planned_qty <= 0) {
      setError('计划生产数量必须大于 0')
      return
    }
    setSaving(true)
    setError('')
    try {
      const payload: ErpWorkOrderInput = {
        ...woForm,
        item_sku: woForm.item_sku.trim(),
        item_name: woForm.item_name.trim(),
        planned_start: woForm.planned_start ? `${woForm.planned_start.slice(0, 10)}T08:00:00Z` : null,
        planned_end: woForm.planned_end ? `${woForm.planned_end.slice(0, 10)}T18:00:00Z` : null,
      }
      const res = editingWoId
        ? await mfgApi.updateWorkOrder(editingWoId, payload)
        : await mfgApi.createWorkOrder(payload)
      if (res.code !== 0) {
        setError(res.message || '保存生产工单失败')
        return
      }
      setEditorOpen(false)
      setNotice(editingWoId ? '生产工单已更新' : '生产工单已创建')
      await loadAll()
      if (res.data) void openWoDetail(res.data.id)
      onChanged?.()
    } finally {
      setSaving(false)
    }
  }

  const handleStartWo = async (wo: ErpWorkOrder) => {
    setBusyAction('start')
    setError('')
    try {
      const res = await mfgApi.startWorkOrder(wo.id)
      if (res.code !== 0) {
        setError(res.message || '下达开工失败')
        return
      }
      setNotice(`工单 ${wo.wo_no} 已下达开工`)
      await loadAll()
      await openWoDetail(wo.id)
      onChanged?.()
    } finally {
      setBusyAction('')
    }
  }

  const openIssueModal = (wo: ErpWorkOrder) => {
    setIssueTargetWo(wo)
    setIssueSourceWh(wo.source_warehouse_id ?? warehouses[0]?.id ?? null)
    setIssueWipWh(wo.wip_warehouse_id ?? warehouses[0]?.id ?? null)
    setIssueAllowNeg(false)
    setIssueNotes('')
    setIssueItems(
      (wo.items || []).map((it) => ({
        work_order_item_id: it.id,
        item_id: it.item_id,
        qty: Math.max(0, Number((it.required_qty - it.transferred_qty).toFixed(4))),
        source_warehouse_id: it.source_warehouse_id ?? wo.source_warehouse_id ?? null,
        batch_no: '',
      })),
    )
    setIssueOpen(true)
  }

  const submitIssueMaterials = async () => {
    if (!issueTargetWo) return
    setBusyAction('issue')
    setError('')
    try {
      const res = await mfgApi.issueWorkOrderMaterials(issueTargetWo.id, {
        source_warehouse_id: issueSourceWh,
        wip_warehouse_id: issueWipWh,
        allow_negative: issueAllowNeg,
        items: issueItems.filter((it) => it.qty > 0),
        notes: issueNotes.trim() || undefined,
      })
      if (res.code !== 0) {
        setError(res.message || '生产领料出库失败')
        return
      }
      setIssueOpen(false)
      setNotice(`工单 ${issueTargetWo.wo_no} 已完成领料出库`)
      await loadAll()
      await openWoDetail(issueTargetWo.id)
      onChanged?.()
    } finally {
      setBusyAction('')
    }
  }

  const openCompleteModal = (wo: ErpWorkOrder) => {
    const remaining = Math.max(0, Number((wo.planned_qty - wo.produced_qty).toFixed(4)))
    setCompleteTargetWo(wo)
    setCompleteReq({
      completed_qty: remaining > 0 ? remaining : wo.planned_qty,
      scrap_qty: 0,
      fg_warehouse_id: wo.fg_warehouse_id ?? warehouses[0]?.id ?? null,
      source_warehouse_id: wo.source_warehouse_id ?? warehouses[0]?.id ?? null,
      wip_warehouse_id: wo.wip_warehouse_id ?? warehouses[0]?.id ?? null,
      batch_no: '',
      allow_negative: false,
      notes: '',
    })
    setCompleteOpen(true)
  }

  const submitCompleteWo = async () => {
    if (!completeTargetWo) return
    if (!completeReq.completed_qty || completeReq.completed_qty <= 0) {
      setError('本次合格完工数量必须大于 0')
      return
    }
    setBusyAction('complete')
    setError('')
    try {
      const res = await mfgApi.completeWorkOrder(completeTargetWo.id, completeReq)
      if (res.code !== 0) {
        setError(res.message || '生产完工入库失败')
        return
      }
      setCompleteOpen(false)
      setNotice(`工单 ${completeTargetWo.wo_no} 完工入库成功`)
      await loadAll()
      await openWoDetail(completeTargetWo.id)
      onChanged?.()
    } finally {
      setBusyAction('')
    }
  }

  const handleStopOrCancelWo = async (wo: ErpWorkOrder, action: 'stop' | 'cancel') => {
    const label = action === 'stop' ? '暂停' : '取消'
    if (!window.confirm(`确认${label}生产工单 ${wo.wo_no}？`)) return
    setBusyAction(action)
    setError('')
    try {
      const res = action === 'stop' ? await mfgApi.stopWorkOrder(wo.id) : await mfgApi.cancelWorkOrder(wo.id)
      if (res.code !== 0) {
        setError(res.message || `${label}工单失败`)
        return
      }
      setNotice(`工单 ${wo.wo_no} 已${label}`)
      await loadAll()
      await openWoDetail(wo.id)
      onChanged?.()
    } finally {
      setBusyAction('')
    }
  }

  const handleDeleteWo = async (wo: ErpWorkOrder) => {
    if (!window.confirm(`确认删除生产工单 ${wo.wo_no}？`)) return
    const res = await mfgApi.deleteWorkOrder(wo.id)
    if (res.code !== 0) {
      setError(res.message || '删除工单失败')
      return
    }
    if (selectedWo?.id === wo.id) setSelectedWo(null)
    setNotice(`已删除生产工单 ${wo.wo_no}`)
    await loadAll()
    onChanged?.()
  }

  /* ---------------- Job Card Handlers ---------------- */
  const openCreateJc = (wo?: ErpWorkOrder) => {
    const targetWo = wo || workOrders[0]
    setJcForm({
      work_order_id: targetWo?.id || 0,
      operation_name: '',
      workstation_id: workstations[0]?.id ?? null,
      workstation_name: workstations[0]?.name || '',
      operator_id: null,
      planned_qty: targetWo?.planned_qty || 1,
      hourly_rate: workstations[0]?.hourly_rate || 0,
      notes: '',
    })
    setJcCreateOpen(true)
  }

  const saveJobCard = async () => {
    if (!jcForm.work_order_id || !jcForm.operation_name.trim()) {
      setError('请选择关联工单并填写工序名称')
      return
    }
    setSaving(true)
    setError('')
    try {
      const res = await mfgApi.createJobCard({
        ...jcForm,
        operation_name: jcForm.operation_name.trim(),
      })
      if (res.code !== 0) {
        setError(res.message || '创建工序报工单失败')
        return
      }
      setJcCreateOpen(false)
      setNotice('已创建工序报工单')
      await loadAll()
      if (selectedWo) await openWoDetail(selectedWo.id)
      onChanged?.()
    } finally {
      setSaving(false)
    }
  }

  const handleStartJobTimer = async (card: ErpJobCard) => {
    setBusyAction(`jc-${card.id}`)
    setError('')
    try {
      const res = await mfgApi.startJobCardTimer(card.id, {})
      if (res.code !== 0) {
        setError(res.message || '开始计时失败')
        return
      }
      setNotice(`工序报工单 ${card.job_card_no} 已开始计时`)
      await loadAll()
      if (selectedWo) await openWoDetail(selectedWo.id)
      onChanged?.()
    } finally {
      setBusyAction('')
    }
  }

  const submitJcTimerModal = async () => {
    if (!jcActionModal) return
    const { mode, card, completedQty, scrapQty, durationMins, notes } = jcActionModal
    setBusyAction(`jc-${card.id}`)
    setError('')
    try {
      const payload = {
        completed_qty: Number(completedQty) || 0,
        scrap_qty: Number(scrapQty) || 0,
        duration_mins: durationMins.trim() ? Number(durationMins) : undefined,
        notes: notes.trim() || undefined,
      }
      const res =
        mode === 'pause'
          ? await mfgApi.pauseJobCardTimer(card.id, payload)
          : await mfgApi.completeJobCard(card.id, payload)
      if (res.code !== 0) {
        setError(res.message || '报工操作失败')
        return
      }
      setJcActionModal(null)
      setNotice(
        mode === 'pause'
          ? `工序报工单 ${card.job_card_no} 已暂停并记录阶段工时`
          : `工序报工单 ${card.job_card_no} 已完工报工并回写工单加工成本`,
      )
      await loadAll()
      if (selectedWo) await openWoDetail(selectedWo.id)
      onChanged?.()
    } finally {
      setBusyAction('')
    }
  }

  const warehouseName = (id?: number | null) =>
    id ? warehouses.find((w) => w.id === id)?.name || `仓库 #${id}` : '-'

  const selectedIndex = useMemo(
    () => (selectedWo ? workOrders.findIndex((w) => w.id === selectedWo.id) : -1),
    [selectedWo, workOrders],
  )

  const printableDoc = useMemo<PrintableDocumentData | null>(() => {
    if (!selectedWo) return null
    return {
      doctype: 'work_order',
      docTitle: '生产工单',
      docNo: selectedWo.wo_no,
      docDate: selectedWo.created_at?.slice(0, 10),
      statusLabel: WO_STATUS_LABELS[selectedWo.status] || selectedWo.status,
      currency: 'CNY',
      metaFields: [
        { label: '成品编码', value: selectedWo.item_sku },
        { label: '成品名称', value: selectedWo.item_name },
        { label: '计划数量', value: `${fmtNum(selectedWo.planned_qty)} ${selectedWo.uom}` },
        { label: '已完工数', value: `${fmtNum(selectedWo.produced_qty)} ${selectedWo.uom}` },
        { label: '来源 BOM', value: selectedWo.bom_no || '-' },
        { label: '关联外贸单', value: selectedWo.trade_order_no || '-' },
        { label: '领料模式', value: selectedWo.skip_wip_transfer ? '一步跳过在制品直完' : '标准领料至在制品仓' },
      ],
      items: (selectedWo.items || []).map((it) => ({
        code: it.item_sku,
        name: it.item_name,
        spec: `已领 ${fmtNum(it.transferred_qty)} / 已耗 ${fmtNum(it.consumed_qty)}`,
        uom: it.uom,
        qty: it.required_qty,
        unitPrice: canViewCost && !selectedWo.cost_hidden ? it.unit_cost : undefined,
        amount: canViewCost && !selectedWo.cost_hidden ? it.actual_cost || it.required_qty * it.unit_cost : undefined,
      })),
      grandTotal: canViewCost && !selectedWo.cost_hidden ? selectedWo.total_actual_cost || selectedWo.planned_cost : undefined,
      remark: selectedWo.notes,
    }
  }, [canViewCost, selectedWo])

  const renderJobCardRow = (card: ErpJobCard) => {
    const busy = busyAction === `jc-${card.id}`
    const running = card.status === 'in_progress'
    return (
      <div
        key={card.id}
        className="flex flex-col gap-3 rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-bold text-[#2F567E]">{card.job_card_no}</span>
            {card.wo_no && (
              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600">
                {card.wo_no}
              </span>
            )}
            <span className="text-sm font-semibold text-slate-900">{card.operation_name}</span>
            <DocumentStatusBadge
              businessStatus={card.status}
              customLabel={JOB_CARD_STATUS_LABELS[card.status] || card.status}
            />
            {running && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                车间计时中
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
            <span>工站：{card.workstation_name || '-'}</span>
            <span>操作员：{card.operator_name || '未指派'}</span>
            <span className="font-mono tabular-nums">
              产出：{fmtNum(card.completed_qty)} / {fmtNum(card.planned_qty)}
              {card.scrap_qty > 0 ? `（报废 ${fmtNum(card.scrap_qty)}）` : ''}
            </span>
            <span className="inline-flex items-center gap-1 font-mono tabular-nums">
              <Clock className="h-3 w-3 text-slate-400" />
              累计 {fmtMins(card.total_time_mins)}
            </span>
            {canViewCost && (
              <span>
                成本：<CostAmount value={card.actual_cost} canViewCost={canViewCost} costHidden={card.cost_hidden} />
              </span>
            )}
          </div>
        </div>

        {canMutateWrite && card.status !== 'completed' && card.status !== 'cancelled' && (
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {!running && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleStartJobTimer(card)}
                className={BTN_PRIMARY}
              >
                <Play className="h-3.5 w-3.5" />
                开始计时
              </button>
            )}
            {running && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  setJcActionModal({
                    mode: 'pause',
                    card,
                    completedQty: 0,
                    scrapQty: 0,
                    durationMins: '',
                    notes: '',
                  })
                }
                className={BTN_AMBER}
              >
                <Pause className="h-3.5 w-3.5" />
                暂停计时
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                setJcActionModal({
                  mode: 'complete',
                  card,
                  completedQty: Math.max(0, card.planned_qty - card.completed_qty),
                  scrapQty: 0,
                  durationMins: '',
                  notes: '',
                })
              }
              className={BTN_EMERALD}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              报工完工
            </button>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-3.5">
      {error && <InlineBanner tone="error" message={error} onClose={() => setError('')} />}
      {notice && <InlineBanner tone="success" message={notice} onClose={() => setNotice('')} />}

      {/* Sub-view switcher: Work Orders vs Job Cards */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1">
          <button
            type="button"
            onClick={() => setSubView('work_orders')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition ${
              subView === 'work_orders'
                ? 'bg-[#2F567E] text-white shadow-2xs'
                : 'text-slate-600 hover:bg-white hover:text-slate-900'
            }`}
          >
            <Factory className="h-3.5 w-3.5" />
            生产工单 ({workOrders.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('job_cards')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition ${
              subView === 'job_cards'
                ? 'bg-[#2F567E] text-white shadow-2xs'
                : 'text-slate-600 hover:bg-white hover:text-slate-900'
            }`}
          >
            <ClipboardCheck className="h-3.5 w-3.5" />
            车间工序报工 ({jobCards.length})
          </button>
        </div>

        {canMutateCreate && (
          <div className="flex items-center gap-2">
            {subView === 'job_cards' ? (
              <button type="button" onClick={() => openCreateJc()} className={BTN_PRIMARY}>
                <Plus className="h-3.5 w-3.5" />
                新建工序报工单
              </button>
            ) : (
              <button type="button" onClick={() => openEditor()} className={BTN_PRIMARY}>
                <Plus className="h-3.5 w-3.5" />
                新建生产工单
              </button>
            )}
          </div>
        )}
      </div>

      {/* Work Orders List */}
      {subView === 'work_orders' && (
        <>
          {!loading && workOrders.length === 0 ? (
            <EmptyBox
              title="暂无生产工单"
              description="支持从 BOM 自动生成生产用料与工序，关联外贸订单 (MTO) 排产，并支持「一步跳过在制品直接完工」快捷模式。"
              action={
                canMutateCreate && (
                  <button type="button" onClick={() => openEditor()} className={BTN_PRIMARY}>
                    <Plus className="h-3.5 w-3.5" />
                    新建生产工单
                  </button>
                )
              }
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              {/* Desktop Table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                      <th className="px-4 py-3">工单号 / 来源</th>
                      <th className="px-3 py-3">生产成品</th>
                      <th className="px-3 py-3">状态</th>
                      <th className="px-3 py-3">完工进度</th>
                      {canViewCost && <th className="px-3 py-3 text-right">实际成本</th>}
                      <th className="px-4 py-3 text-right">车间作业</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {workOrders.map((wo) => (
                      <tr
                        key={wo.id}
                        className="cursor-pointer transition hover:bg-slate-50/70"
                        onClick={() => void openWoDetail(wo.id)}
                      >
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono font-semibold text-[#2F567E]">{wo.wo_no}</span>
                            {wo.skip_wip_transfer && (
                              <span
                                title="一步跳过在制品直接扣料完工"
                                className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700"
                              >
                                <Zap className="h-2.5 w-2.5" />
                                一步直完
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap gap-2 text-[11px] text-slate-400">
                            {wo.bom_no && <span>BOM: {wo.bom_no}</span>}
                            {wo.trade_order_no && (
                              <span className="text-indigo-600">MTO: {wo.trade_order_no}</span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="font-medium text-slate-900">{wo.item_name}</div>
                          <div className="font-mono text-[11px] text-slate-400">{wo.item_sku}</div>
                        </td>
                        <td className="px-3 py-3">
                          <DocumentStatusBadge
                            businessStatus={wo.status}
                            customLabel={WO_STATUS_LABELS[wo.status] || wo.status}
                          />
                        </td>
                        <td className="px-3 py-3">
                          <ProgressBar
                            percent={wo.progress_pct}
                            label={`${fmtNum(wo.produced_qty)} / ${fmtNum(wo.planned_qty)} ${wo.uom}`}
                          />
                        </td>
                        {canViewCost && (
                          <td className="px-3 py-3 text-right">
                            <CostAmount
                              value={wo.total_actual_cost || wo.planned_cost}
                              canViewCost={canViewCost}
                              costHidden={wo.cost_hidden}
                              className="font-semibold text-slate-900"
                            />
                            <div className="text-[10px] text-slate-400">
                              {wo.total_actual_cost > 0 ? '已归集实际' : '计划预估'}
                            </div>
                          </td>
                        )}
                        <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center gap-1">
                            {canMutateSubmit && wo.status === 'draft' && (
                              <button
                                type="button"
                                onClick={() => void handleStartWo(wo)}
                                className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2F567E] px-2.5 text-[11px] font-semibold text-white hover:bg-[#254566]"
                              >
                                <Play className="h-3 w-3" />
                                开工
                              </button>
                            )}
                            {canMutateWrite &&
                              !wo.skip_wip_transfer &&
                              (wo.status === 'not_started' || wo.status === 'in_process') && (
                                <button
                                  type="button"
                                  onClick={() => openIssueModal(wo)}
                                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:border-[#2F567E]/40 hover:text-[#2F567E]"
                                >
                                  <PackageMinus className="h-3.5 w-3.5" />
                                  领料
                                </button>
                              )}
                            {canMutateWrite &&
                              (wo.status === 'not_started' || wo.status === 'in_process') && (
                                <button
                                  type="button"
                                  onClick={() => openCompleteModal(wo)}
                                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                                >
                                  <PackageCheck className="h-3.5 w-3.5" />
                                  完工入库
                                </button>
                              )}
                            <button
                              type="button"
                              onClick={() => void openWoDetail(wo.id)}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-[#2F567E]"
                              title="工单详情"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className="divide-y divide-slate-100 md:hidden">
                {workOrders.map((wo) => (
                  <div key={wo.id} className="space-y-2.5 p-3.5" onClick={() => void openWoDetail(wo.id)}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs font-bold text-[#2F567E]">{wo.wo_no}</span>
                          {wo.skip_wip_transfer && (
                            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700">一步直完</span>
                          )}
                          {wo.trade_order_no && (
                            <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] text-indigo-700">
                              {wo.trade_order_no}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 truncate text-sm font-semibold text-slate-900">{wo.item_name}</div>
                        <div className="font-mono text-[11px] text-slate-400">{wo.item_sku}</div>
                      </div>
                      <DocumentStatusBadge
                        businessStatus={wo.status}
                        customLabel={WO_STATUS_LABELS[wo.status] || wo.status}
                      />
                    </div>
                    <ProgressBar
                      percent={wo.progress_pct}
                      label={`完工 ${fmtNum(wo.produced_qty)} / ${fmtNum(wo.planned_qty)} ${wo.uom}`}
                    />
                    <div className="flex flex-wrap justify-end gap-2" onClick={(e) => e.stopPropagation()}>
                      {canMutateSubmit && wo.status === 'draft' && (
                        <button type="button" onClick={() => void handleStartWo(wo)} className={BTN_PRIMARY}>
                          下达开工
                        </button>
                      )}
                      {canMutateWrite &&
                        !wo.skip_wip_transfer &&
                        (wo.status === 'not_started' || wo.status === 'in_process') && (
                          <button type="button" onClick={() => openIssueModal(wo)} className={BTN_SECONDARY}>
                            领料出库
                          </button>
                        )}
                      {canMutateWrite && (wo.status === 'not_started' || wo.status === 'in_process') && (
                        <button type="button" onClick={() => openCompleteModal(wo)} className={BTN_EMERALD}>
                          完工入库
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* Job Cards Sub-view */}
      {subView === 'job_cards' && (
        <div className="space-y-2.5">
          {!loading && jobCards.length === 0 ? (
            <EmptyBox
              title="暂无车间工序报工单 (Job Card)"
              description="含工序工艺的生产工单在开工时会自动派发报工单，也可手工创建记录车间开始、暂停与完工工时。"
              action={
                canMutateCreate && (
                  <button type="button" onClick={() => openCreateJc()} className={BTN_PRIMARY}>
                    <Plus className="h-3.5 w-3.5" />
                    新建工序报工单
                  </button>
                )
              }
            />
          ) : (
            jobCards.map(renderJobCardRow)
          )}
        </div>
      )}

      {/* Work Order Detail Drawer */}
      <SlideDrawer
        open={Boolean(selectedWo)}
        onClose={() => setSelectedWo(null)}
        title={selectedWo ? `${selectedWo.wo_no} · ${selectedWo.item_name}` : '生产工单详情'}
        subtitle={
          selectedWo
            ? `SKU: ${selectedWo.item_sku} · 计划 ${fmtNum(selectedWo.planned_qty)} ${selectedWo.uom}${
                selectedWo.trade_order_no ? ` · 关联外贸单 ${selectedWo.trade_order_no}` : ''
              }`
            : ''
        }
        badge={
          selectedWo && (
            <DocumentStatusBadge
              businessStatus={selectedWo.status}
              customLabel={WO_STATUS_LABELS[selectedWo.status] || selectedWo.status}
            />
          )
        }
        hasPrev={selectedIndex > 0}
        hasNext={selectedIndex >= 0 && selectedIndex < workOrders.length - 1}
        onPrev={() => selectedIndex > 0 && void openWoDetail(workOrders[selectedIndex - 1].id)}
        onNext={() => selectedIndex < workOrders.length - 1 && void openWoDetail(workOrders[selectedIndex + 1].id)}
        headerActions={
          selectedWo && (
            <>
              <button type="button" onClick={() => setPrintOpen(true)} className={BTN_SECONDARY}>
                <Printer className="h-3.5 w-3.5" />
                打印
              </button>
              {selectedWo.status === 'draft' && canMutateWrite && (
                <button type="button" onClick={() => openEditor(selectedWo)} className={BTN_SECONDARY}>
                  <PencilLine className="h-3.5 w-3.5" />
                  编辑
                </button>
              )}
              {selectedWo.status === 'draft' && canMutateSubmit && (
                <button
                  type="button"
                  disabled={busyAction === 'start'}
                  onClick={() => void handleStartWo(selectedWo)}
                  className={BTN_PRIMARY}
                >
                  <Play className="h-3.5 w-3.5" />
                  下达开工
                </button>
              )}
              {canMutateWrite &&
                !selectedWo.skip_wip_transfer &&
                (selectedWo.status === 'not_started' || selectedWo.status === 'in_process') && (
                  <button
                    type="button"
                    onClick={() => openIssueModal(selectedWo)}
                    className={BTN_SECONDARY}
                  >
                    <PackageMinus className="h-3.5 w-3.5" />
                    领料出库
                  </button>
                )}
              {canMutateWrite &&
                (selectedWo.status === 'not_started' || selectedWo.status === 'in_process') && (
                  <button
                    type="button"
                    onClick={() => openCompleteModal(selectedWo)}
                    className={BTN_EMERALD}
                  >
                    <PackageCheck className="h-3.5 w-3.5" />
                    完工入库
                  </button>
                )}
              {canMutateWrite &&
                (selectedWo.status === 'not_started' || selectedWo.status === 'in_process') && (
                  <button
                    type="button"
                    onClick={() => void handleStopOrCancelWo(selectedWo, 'stop')}
                    className={BTN_SECONDARY}
                  >
                    <StopCircle className="h-3.5 w-3.5" />
                    暂停
                  </button>
                )}
              {canMutateDelete && selectedWo.status === 'draft' && (
                <button type="button" onClick={() => void handleDeleteWo(selectedWo)} className={BTN_DANGER}>
                  <Trash2 className="h-3.5 w-3.5" />
                  删除
                </button>
              )}
            </>
          )
        }
      >
        {selectedWo && (
          <div className="space-y-4">
            <DocumentNextActionBanner
              docStatus={selectedWo.status}
              message={
                selectedWo.status === 'draft'
                  ? '确认计划产量、仓库与领料模式后，点击「下达开工」锁定生产任务并生成工序报工单。'
                  : selectedWo.status === 'not_started'
                    ? selectedWo.skip_wip_transfer
                      ? '当前工单已开启「一步跳过在制品直完」模式，可直接点击「完工入库」一步扣减原料并入库成品。'
                      : '请先点击「领料出库」将原料调拨至在制品仓，再执行车间报工与完工入库。'
                    : undefined
              }
            />

            <div className="inline-flex flex-wrap rounded-lg border border-slate-200 bg-white p-1 text-xs">
              {(
                [
                  ['overview', '用料与进度'],
                  ['job_cards', `工序报工 (${woJobCards.length})`],
                  ['connections', '关联单据'],
                  ['timeline', '操作记录'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setDrawerTab(k)}
                  className={`rounded-md px-3 py-1.5 font-medium transition ${
                    drawerTab === k ? 'bg-[#2F567E] text-white' : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {drawerTab === 'overview' && (
              <div className="space-y-4">
                <section className="rounded-xl border border-slate-200/80 bg-white p-4 space-y-3">
                  <ProgressBar
                    percent={selectedWo.progress_pct}
                    label={`累计完工 ${fmtNum(selectedWo.produced_qty)} / 计划 ${fmtNum(selectedWo.planned_qty)} ${selectedWo.uom}${
                      selectedWo.scrap_qty > 0 ? `（报废 ${fmtNum(selectedWo.scrap_qty)}）` : ''
                    }`}
                  />
                  <div className="grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 text-xs sm:grid-cols-4">
                    <div>
                      <div className="text-slate-400">发料原料仓</div>
                      <div className="mt-0.5 font-medium text-slate-800">{warehouseName(selectedWo.source_warehouse_id)}</div>
                    </div>
                    <div>
                      <div className="text-slate-400">车间在制品仓 (WIP)</div>
                      <div className="mt-0.5 font-medium text-slate-800">
                        {selectedWo.skip_wip_transfer ? '已跳过 (一步直完)' : warehouseName(selectedWo.wip_warehouse_id)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">成品入库仓</div>
                      <div className="mt-0.5 font-medium text-slate-800">{warehouseName(selectedWo.fg_warehouse_id)}</div>
                    </div>
                    <div>
                      <div className="text-slate-400">关联外贸订单 (MTO)</div>
                      <div className="mt-0.5 font-mono font-medium text-indigo-700">
                        {selectedWo.trade_order_no || '-'}
                      </div>
                    </div>
                  </div>
                  {canViewCost && (
                    <div className="grid grid-cols-2 gap-2.5 border-t border-slate-100 pt-3 sm:grid-cols-4">
                      <div className="rounded-lg bg-slate-50 p-2.5 text-xs">
                        <div className="text-[11px] text-slate-400">计划预估成本</div>
                        <div className="mt-0.5 font-bold text-slate-800">
                          <CostAmount value={selectedWo.planned_cost} canViewCost={canViewCost} costHidden={selectedWo.cost_hidden} />
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2.5 text-xs">
                        <div className="text-[11px] text-slate-400">实际材料成本</div>
                        <div className="mt-0.5 font-bold text-slate-800">
                          <CostAmount value={selectedWo.actual_material_cost} canViewCost={canViewCost} costHidden={selectedWo.cost_hidden} />
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2.5 text-xs">
                        <div className="text-[11px] text-slate-400">实际工序加工费</div>
                        <div className="mt-0.5 font-bold text-slate-800">
                          <CostAmount value={selectedWo.actual_operating_cost} canViewCost={canViewCost} costHidden={selectedWo.cost_hidden} />
                        </div>
                      </div>
                      <div className="rounded-lg border border-[#2F567E]/25 bg-[#2F567E]/[0.06] p-2.5 text-xs">
                        <div className="text-[11px] text-[#2F567E]">归集实际总成本</div>
                        <div className="mt-0.5 font-bold text-[#2F567E]">
                          <CostAmount value={selectedWo.total_actual_cost} canViewCost={canViewCost} costHidden={selectedWo.cost_hidden} />
                        </div>
                      </div>
                    </div>
                  )}
                </section>

                {/* Required Materials */}
                <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
                  <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
                    <h3 className="text-xs font-semibold text-slate-900">
                      工单用料需求与领耗明细（{selectedWo.items?.length || 0} 项）
                    </h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                          <th className="px-3 py-2">物料 SKU / 名称</th>
                          <th className="px-3 py-2 text-right">需求量</th>
                          <th className="px-3 py-2 text-right">已领料</th>
                          <th className="px-3 py-2 text-right">已消耗</th>
                          {canViewCost && <th className="px-3 py-2 text-right">单价</th>}
                          {canViewCost && <th className="px-3 py-2 text-right">实际料费</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(selectedWo.items || []).map((it) => (
                          <tr key={it.id}>
                            <td className="px-3 py-2">
                              <div className="font-medium text-slate-900">{it.item_name}</div>
                              <div className="font-mono text-[11px] text-slate-400">{it.item_sku}</div>
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {fmtNum(it.required_qty, 4)} {it.uom}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-sky-700">
                              {fmtNum(it.transferred_qty, 4)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-700">
                              {fmtNum(it.consumed_qty, 4)}
                            </td>
                            {canViewCost && (
                              <td className="px-3 py-2 text-right">
                                <CostAmount value={it.unit_cost} canViewCost={canViewCost} costHidden={selectedWo.cost_hidden} />
                              </td>
                            )}
                            {canViewCost && (
                              <td className="px-3 py-2 text-right font-semibold">
                                <CostAmount value={it.actual_cost} canViewCost={canViewCost} costHidden={selectedWo.cost_hidden} />
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                {/* Operations Plan */}
                {(selectedWo.operations?.length || 0) > 0 && (
                  <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
                    <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-900">
                      计划工序进度
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                            <th className="px-3 py-2">工序</th>
                            <th className="px-3 py-2">工作中心</th>
                            <th className="px-3 py-2 text-right">计划/实际工时</th>
                            <th className="px-3 py-2 text-right">已报工数</th>
                            <th className="px-3 py-2">状态</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {selectedWo.operations.map((op) => (
                            <tr key={op.id}>
                              <td className="px-3 py-2 font-medium text-slate-800">{op.operation_name}</td>
                              <td className="px-3 py-2 text-slate-600">{op.workstation_name || '-'}</td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums">
                                {fmtMins(op.planned_time_mins)} / <strong className="text-[#2F567E]">{fmtMins(op.actual_time_mins)}</strong>
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums">{fmtNum(op.completed_qty)}</td>
                              <td className="px-3 py-2">
                                <DocumentStatusBadge businessStatus={op.status} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                )}

                <CustomFieldsSection doctype="work_order" value={selectedWo.custom_fields} readOnly />
              </div>
            )}

            {drawerTab === 'job_cards' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800">
                    本工单工序报工记录（开始/暂停/完工自动回写实际工时与加工费）
                  </span>
                  {canMutateCreate && selectedWo.status !== 'completed' && selectedWo.status !== 'cancelled' && (
                    <button type="button" onClick={() => openCreateJc(selectedWo)} className={BTN_PRIMARY}>
                      <Plus className="h-3.5 w-3.5" />
                      新增报工单
                    </button>
                  )}
                </div>
                {woJobCards.length === 0 ? (
                  <EmptyBox title="暂无工序报工单" description="点击「新增报工单」或开启 BOM 工序后下达开工自动派发。" />
                ) : (
                  <div className="space-y-2.5">{woJobCards.map(renderJobCardRow)}</div>
                )}
              </div>
            )}

            {drawerTab === 'connections' && (
              <DocumentConnectionsBar
                doctype="work_order"
                docId={selectedWo.id}
                docNo={selectedWo.wo_no}
                targets={[
                  { doctype: 'bom', label: '物料清单 (BOM)', module_key: 'manufacturing', disableCreate: true },
                  { doctype: 'trade_order', label: '关联外贸订单', module_key: 'trade', disableCreate: true },
                  { doctype: 'stock_entry', label: '生产领料/入库单', module_key: 'wms' },
                  { doctype: 'quality_inspection', label: '过程/出货质检单', module_key: 'quality' },
                ]}
              />
            )}

            {drawerTab === 'timeline' && <DocumentTimeline doctype="work_order" docId={selectedWo.id} />}
          </div>
        )}
      </SlideDrawer>

      {/* Create / Edit Work Order Modal */}
      <FormModal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingWoId ? '编辑生产工单' : '新建生产工单'}
        subtitle="选择 BOM 自动带出子件与工序，可关联外贸订单 (MTO) 按单生产"
        size="lg"
        footer={
          <>
            <button type="button" onClick={() => setEditorOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button type="button" disabled={saving} onClick={() => void saveWorkOrder()} className={BTN_PRIMARY}>
              {saving ? '保存中...' : '保存生产工单'}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className={LABEL_CLS}>
                选择物料清单 (BOM) <span className="text-[11px] font-normal text-slate-400">推荐</span>
              </label>
              <select
                value={woForm.bom_id ?? ''}
                onChange={(e) => applyBomSelection(e.target.value ? Number(e.target.value) : null)}
                className={SELECT_CLS}
              >
                <option value="">请选择生效 BOM 自动带出配方与工序...</option>
                {boms.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.bom_no} · [{b.item_sku}] {b.item_name} ({b.version})
                  </option>
                ))}
              </select>
            </div>

            {items.length > 0 && !woForm.bom_id && (
              <div className="sm:col-span-2">
                <label className={LABEL_CLS}>或从物料主档直接选择成品</label>
                <select
                  value={woForm.item_id || ''}
                  onChange={(e) => {
                    const found = items.find((i) => i.id === Number(e.target.value))
                    if (found) {
                      setWoForm((f) => ({
                        ...f,
                        item_id: found.id,
                        item_sku: found.item_code,
                        item_name: found.item_name,
                        uom: found.stock_uom || f.uom,
                      }))
                    }
                  }}
                  className={SELECT_CLS}
                >
                  <option value="">选择成品物料...</option>
                  {items.map((it) => (
                    <option key={it.id} value={it.id}>
                      [{it.item_code}] {it.item_name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className={LABEL_CLS}>
                成品 SKU <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={woForm.item_sku}
                onChange={(e) => setWoForm((f) => ({ ...f, item_sku: e.target.value }))}
                placeholder="如 FG-001"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>
                成品名称 <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={woForm.item_name}
                onChange={(e) => setWoForm((f) => ({ ...f, item_name: e.target.value }))}
                placeholder="如 成品名称"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>
                计划生产数量 <span className="text-rose-500">*</span>
              </label>
              <input
                type="number"
                min="0.0001"
                step="1"
                value={woForm.planned_qty}
                onChange={(e) => setWoForm((f) => ({ ...f, planned_qty: Number(e.target.value) || 0 }))}
                className={`${INPUT_CLS} tabular-nums`}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>计量单位</label>
              <input
                type="text"
                value={woForm.uom}
                onChange={(e) => setWoForm((f) => ({ ...f, uom: e.target.value }))}
                className={INPUT_CLS}
              />
            </div>

            {/* MTO Trade Order Link */}
            <div className="sm:col-span-2">
              <label className={LABEL_CLS}>关联外贸订单 (MTO 按单生产，选填)</label>
              {tradeOrders.length > 0 ? (
                <select
                  value={woForm.trade_order_id ?? ''}
                  onChange={(e) => {
                    const id = e.target.value ? Number(e.target.value) : null
                    const found = tradeOrders.find((t) => t.id === id)
                    setWoForm((f) => ({
                      ...f,
                      trade_order_id: id,
                      trade_order_no: found?.order_no || '',
                    }))
                  }}
                  className={SELECT_CLS}
                >
                  <option value="">备货生产 (MTS) · 不关联外贸单</option>
                  {tradeOrders.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.order_no}
                      {o.customer_name ? ` · ${o.customer_name}` : ''}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={woForm.trade_order_no || ''}
                  onChange={(e) => setWoForm((f) => ({ ...f, trade_order_no: e.target.value }))}
                  placeholder="可选填外贸单号，如 SO-2026-001"
                  className={INPUT_CLS}
                />
              )}
            </div>

            {/* One-step Skip WIP Switch */}
            <div className="sm:col-span-2">
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-amber-200/90 bg-amber-50/60 p-3">
                <input
                  type="checkbox"
                  checked={woForm.skip_wip_transfer}
                  onChange={(e) => setWoForm((f) => ({ ...f, skip_wip_transfer: e.target.checked }))}
                  className="mt-0.5 h-4 w-4 accent-[#2F567E]"
                />
                <div className="text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-amber-900">
                    <Zap className="h-3.5 w-3.5 text-amber-600" />
                    一步跳过在制品直接完工
                  </div>
                  <p className="mt-0.5 leading-5 text-amber-800/80">
                    开启后无需单独执行「生产领料至在制品仓」，在「完工入库」时直接从原料仓一步扣料并入库成品，适合轻组装与快周转车间。
                  </p>
                </div>
              </label>
            </div>

            <div>
              <label className={LABEL_CLS}>原料发料仓</label>
              <select
                value={woForm.source_warehouse_id ?? ''}
                onChange={(e) =>
                  setWoForm((f) => ({ ...f, source_warehouse_id: e.target.value ? Number(e.target.value) : null }))
                }
                className={SELECT_CLS}
              >
                <option value="">默认主仓</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            {!woForm.skip_wip_transfer && (
              <div>
                <label className={LABEL_CLS}>车间在制品仓 (WIP)</label>
                <select
                  value={woForm.wip_warehouse_id ?? ''}
                  onChange={(e) =>
                    setWoForm((f) => ({ ...f, wip_warehouse_id: e.target.value ? Number(e.target.value) : null }))
                  }
                  className={SELECT_CLS}
                >
                  <option value="">默认在制品仓</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className={LABEL_CLS}>成品入库仓</label>
              <select
                value={woForm.fg_warehouse_id ?? ''}
                onChange={(e) =>
                  setWoForm((f) => ({ ...f, fg_warehouse_id: e.target.value ? Number(e.target.value) : null }))
                }
                className={SELECT_CLS}
              >
                <option value="">默认成品仓</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={LABEL_CLS}>车间负责人（选填）</label>
              <select
                value={woForm.owner_id ?? ''}
                onChange={(e) => setWoForm((f) => ({ ...f, owner_id: e.target.value ? Number(e.target.value) : null }))}
                className={SELECT_CLS}
              >
                <option value="">当前用户</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.username}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={LABEL_CLS}>计划开工日期</label>
              <input
                type="date"
                value={woForm.planned_start || ''}
                onChange={(e) => setWoForm((f) => ({ ...f, planned_start: e.target.value || null }))}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>计划完工日期</label>
              <input
                type="date"
                value={woForm.planned_end || ''}
                onChange={(e) => setWoForm((f) => ({ ...f, planned_end: e.target.value || null }))}
                className={INPUT_CLS}
              />
            </div>
            <div className="sm:col-span-2">
              <label className={LABEL_CLS}>生产备注（选填）</label>
              <textarea
                rows={2}
                value={woForm.notes || ''}
                onChange={(e) => setWoForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="填写特殊工艺、包装或交期要求"
                className={TEXTAREA_CLS}
              />
            </div>
          </div>

          <CustomFieldsSection
            doctype="work_order"
            value={woForm.custom_fields}
            onChange={(next) => setWoForm((f) => ({ ...f, custom_fields: next }))}
          />
        </div>
      </FormModal>

      {/* Issue Materials Modal */}
      <FormModal
        open={issueOpen}
        onClose={() => setIssueOpen(false)}
        title={`生产领料出库 · ${issueTargetWo?.wo_no || ''}`}
        subtitle="将原材料从原料仓调拨至车间在制品仓 (WIP)，事务联动 WMS 库存台账"
        size="lg"
        footer={
          <>
            <button type="button" onClick={() => setIssueOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button
              type="button"
              disabled={busyAction === 'issue'}
              onClick={() => void submitIssueMaterials()}
              className={BTN_PRIMARY}
            >
              {busyAction === 'issue' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PackageMinus className="h-3.5 w-3.5" />}
              确认领料出库
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={LABEL_CLS}>发料原料仓</label>
              <select
                value={issueSourceWh ?? ''}
                onChange={(e) => setIssueSourceWh(e.target.value ? Number(e.target.value) : null)}
                className={SELECT_CLS}
              >
                <option value="">按工单默认</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={LABEL_CLS}>目标在制品仓 (WIP)</label>
              <select
                value={issueWipWh ?? ''}
                onChange={(e) => setIssueWipWh(e.target.value ? Number(e.target.value) : null)}
                className={SELECT_CLS}
              >
                <option value="">按工单默认</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                  <th className="px-3 py-2">物料</th>
                  <th className="px-3 py-2 text-right">剩余待领</th>
                  <th className="px-3 py-2 text-right">本次领料量</th>
                  <th className="px-3 py-2">批次号（选填）</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(issueTargetWo?.items || []).map((it, idx) => {
                  const row = issueItems[idx]
                  const remain = Math.max(0, it.required_qty - it.transferred_qty)
                  return (
                    <tr key={it.id}>
                      <td className="px-3 py-2">
                        <div className="font-medium text-slate-800">{it.item_name}</div>
                        <div className="font-mono text-[11px] text-slate-400">{it.item_sku}</div>
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600">
                        {fmtNum(remain, 4)} {it.uom}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={row?.qty ?? 0}
                          onChange={(e) => {
                            const val = Number(e.target.value) || 0
                            setIssueItems((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, qty: val } : x)),
                            )
                          }}
                          className="h-8 w-28 rounded-lg border border-slate-200 px-2 text-right font-mono text-xs tabular-nums outline-none focus:border-[#2F567E]"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="text"
                          value={row?.batch_no || ''}
                          onChange={(e) => {
                            const val = e.target.value
                            setIssueItems((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, batch_no: val } : x)),
                            )
                          }}
                          placeholder="选填批次"
                          className="h-8 w-32 rounded-lg border border-slate-200 px-2 text-xs outline-none focus:border-[#2F567E]"
                        />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600">
            <input
              type="checkbox"
              checked={issueAllowNeg}
              onChange={(e) => setIssueAllowNeg(e.target.checked)}
              className="h-4 w-4 accent-[#2F567E]"
            />
            库存不足时允许负库存领料
          </label>
        </div>
      </FormModal>

      {/* Complete Work Order Modal */}
      <FormModal
        open={completeOpen}
        onClose={() => setCompleteOpen(false)}
        title={`生产完工入库 · ${completeTargetWo?.wo_no || ''}`}
        subtitle={
          completeTargetWo?.skip_wip_transfer
            ? '一步直完模式：自动从原料仓扣减消耗原料并入库成品至成品仓'
            : '标准模式：自动反冲扣减在制品仓 (WIP) 原料并按实际归集成本入库成品'
        }
        size="md"
        footer={
          <>
            <button type="button" onClick={() => setCompleteOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button
              type="button"
              disabled={busyAction === 'complete'}
              onClick={() => void submitCompleteWo()}
              className={BTN_EMERALD}
            >
              {busyAction === 'complete' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PackageCheck className="h-3.5 w-3.5" />}
              确认完工入库
            </button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className={LABEL_CLS}>
              本次合格完工数量 <span className="text-rose-500">*</span>
            </label>
            <input
              type="number"
              min="0.0001"
              step="any"
              value={completeReq.completed_qty}
              onChange={(e) => setCompleteReq((r) => ({ ...r, completed_qty: Number(e.target.value) || 0 }))}
              className={`${INPUT_CLS} tabular-nums`}
            />
          </div>
          <div>
            <label className={LABEL_CLS}>本次报废/损耗数</label>
            <input
              type="number"
              min="0"
              step="any"
              value={completeReq.scrap_qty || 0}
              onChange={(e) => setCompleteReq((r) => ({ ...r, scrap_qty: Number(e.target.value) || 0 }))}
              className={`${INPUT_CLS} tabular-nums`}
            />
          </div>
          <div>
            <label className={LABEL_CLS}>成品入库仓</label>
            <select
              value={completeReq.fg_warehouse_id ?? ''}
              onChange={(e) =>
                setCompleteReq((r) => ({ ...r, fg_warehouse_id: e.target.value ? Number(e.target.value) : null }))
              }
              className={SELECT_CLS}
            >
              <option value="">按工单默认成品仓</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={LABEL_CLS}>成品批次号（选填）</label>
            <input
              type="text"
              value={completeReq.batch_no || ''}
              onChange={(e) => setCompleteReq((r) => ({ ...r, batch_no: e.target.value }))}
              placeholder="如 LOT-202612-01"
              className={INPUT_CLS}
            />
          </div>
          <div className="sm:col-span-2">
            <label className={LABEL_CLS}>完工备注（选填）</label>
            <textarea
              rows={2}
              value={completeReq.notes || ''}
              onChange={(e) => setCompleteReq((r) => ({ ...r, notes: e.target.value }))}
              className={TEXTAREA_CLS}
            />
          </div>
          <div className="sm:col-span-2">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={Boolean(completeReq.allow_negative)}
                onChange={(e) => setCompleteReq((r) => ({ ...r, allow_negative: e.target.checked }))}
                className="h-4 w-4 accent-[#2F567E]"
              />
              原料账面库存不足时允许负库存倒冲扣料
            </label>
          </div>
        </div>
      </FormModal>

      {/* Create Job Card Modal */}
      <FormModal
        open={jcCreateOpen}
        onClose={() => setJcCreateOpen(false)}
        title="新建车间工序报工单"
        size="md"
        footer={
          <>
            <button type="button" onClick={() => setJcCreateOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button type="button" disabled={saving} onClick={() => void saveJobCard()} className={BTN_PRIMARY}>
              {saving ? '创建中...' : '创建报工单'}
            </button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className={LABEL_CLS}>关联生产工单 *</label>
            <select
              value={jcForm.work_order_id || ''}
              onChange={(e) => {
                const woId = Number(e.target.value)
                const found = workOrders.find((w) => w.id === woId)
                setJcForm((f) => ({
                  ...f,
                  work_order_id: woId,
                  planned_qty: found?.planned_qty || f.planned_qty,
                }))
              }}
              className={SELECT_CLS}
            >
              <option value="">选择工单...</option>
              {workOrders.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.wo_no} · {w.item_name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={LABEL_CLS}>工序名称 *</label>
            <input
              type="text"
              value={jcForm.operation_name}
              onChange={(e) => setJcForm((f) => ({ ...f, operation_name: e.target.value }))}
              placeholder="如 整机组装 / 老化测试"
              className={INPUT_CLS}
            />
          </div>
          <div>
            <label className={LABEL_CLS}>工作中心</label>
            <select
              value={jcForm.workstation_id ?? ''}
              onChange={(e) => {
                const wsId = e.target.value ? Number(e.target.value) : null
                const ws = workstations.find((w) => w.id === wsId)
                setJcForm((f) => ({
                  ...f,
                  workstation_id: wsId,
                  workstation_name: ws?.name || '',
                  hourly_rate: ws?.hourly_rate || f.hourly_rate,
                }))
              }}
              className={SELECT_CLS}
            >
              <option value="">选择工站</option>
              {workstations.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={LABEL_CLS}>计划产量</label>
            <input
              type="number"
              min="1"
              value={jcForm.planned_qty}
              onChange={(e) => setJcForm((f) => ({ ...f, planned_qty: Number(e.target.value) || 0 }))}
              className={`${INPUT_CLS} tabular-nums`}
            />
          </div>
          <div>
            <label className={LABEL_CLS}>操作员工（选填）</label>
            <select
              value={jcForm.operator_id ?? ''}
              onChange={(e) => setJcForm((f) => ({ ...f, operator_id: e.target.value ? Number(e.target.value) : null }))}
              className={SELECT_CLS}
            >
              <option value="">当前登录人</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.username}
                </option>
              ))}
            </select>
          </div>
        </div>
      </FormModal>

      {/* Job Card Pause / Complete Modal */}
      <FormModal
        open={Boolean(jcActionModal)}
        onClose={() => setJcActionModal(null)}
        title={
          jcActionModal
            ? `${jcActionModal.mode === 'pause' ? '暂停工序计时' : '报工完工'} · ${jcActionModal.card.job_card_no}`
            : ''
        }
        subtitle={jcActionModal ? `工序：${jcActionModal.card.operation_name}` : ''}
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setJcActionModal(null)} className={BTN_SECONDARY}>
              取消
            </button>
            <button
              type="button"
              onClick={() => void submitJcTimerModal()}
              className={jcActionModal?.mode === 'pause' ? BTN_AMBER : BTN_EMERALD}
            >
              {jcActionModal?.mode === 'pause' ? '确认暂停并记时' : '确认报工完工'}
            </button>
          </>
        }
      >
        {jcActionModal && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={LABEL_CLS}>本次合格产出数</label>
              <input
                type="number"
                min="0"
                step="any"
                value={jcActionModal.completedQty}
                onChange={(e) =>
                  setJcActionModal((m) => (m ? { ...m, completedQty: Number(e.target.value) || 0 } : m))
                }
                className={`${INPUT_CLS} tabular-nums`}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>本次报废数</label>
              <input
                type="number"
                min="0"
                step="any"
                value={jcActionModal.scrapQty}
                onChange={(e) =>
                  setJcActionModal((m) => (m ? { ...m, scrapQty: Number(e.target.value) || 0 } : m))
                }
                className={`${INPUT_CLS} tabular-nums`}
              />
            </div>
            <div className="sm:col-span-2">
              <label className={LABEL_CLS}>手动覆写本次耗时（分钟，留空则按计时器自动计算）</label>
              <input
                type="number"
                min="0"
                step="1"
                value={jcActionModal.durationMins}
                onChange={(e) => setJcActionModal((m) => (m ? { ...m, durationMins: e.target.value } : m))}
                placeholder="留空自动计算实时计时器时长"
                className={`${INPUT_CLS} tabular-nums`}
              />
            </div>
            <div className="sm:col-span-2">
              <label className={LABEL_CLS}>报工说明（选填）</label>
              <input
                type="text"
                value={jcActionModal.notes}
                onChange={(e) => setJcActionModal((m) => (m ? { ...m, notes: e.target.value } : m))}
                placeholder="如 换班暂停 / 本批测试全数通过"
                className={INPUT_CLS}
              />
            </div>
          </div>
        )}
      </FormModal>

      <EnterprisePrintModal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        document={printableDoc}
        moduleKey="manufacturing"
        allowPrices={canViewCost}
      />
    </div>
  )
}
