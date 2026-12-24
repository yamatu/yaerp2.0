'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Eye,
  GitFork,
  Layers,
  Loader2,
  PencilLine,
  Plus,
  Printer,
  Trash2,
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
import { mfgApi, qcApi } from '@/lib/erp/mfgQcApi'
import type {
  BomRmCostSource,
  ErpBom,
  ErpBomExplosionNode,
  ErpBomExplosionResult,
  ErpBomInput,
  ErpBomItemInput,
  ErpBomOperationInput,
  ErpOperation,
  ErpQcTemplate,
  ErpRouting,
  ErpWorkstation,
  LookupItemOption,
  LookupWarehouseOption,
} from '@/types/erpMfgQc'
import {
  BOM_COST_SOURCE_LABELS,
  BOM_STATUS_LABELS,
  BTN_DANGER,
  BTN_EMERALD,
  BTN_PRIMARY,
  BTN_SECONDARY,
  CostAmount,
  EmptyBox,
  fmtDateTime,
  fmtMins,
  fmtNum,
  FormModal,
  InlineBanner,
  INPUT_CLS,
  LABEL_CLS,
  SELECT_CLS,
  SlideDrawer,
  TEXTAREA_CLS,
} from './mfgShared'

export interface MfgBomTabProps {
  search: string
  statusFilter: string
  items: LookupItemOption[]
  warehouses: LookupWarehouseOption[]
  canCreate: boolean
  canWrite: boolean
  canDelete: boolean
  canSubmit: boolean
  canViewCost: boolean
  readOnly: boolean
  autoCreateSignal?: number
  openDocId?: number | null
  onClearOpenDoc?: () => void
  onChanged?: () => void
}

function ExplosionTreeRow({
  node,
  canViewCost,
  costHidden,
}: {
  node: ErpBomExplosionNode
  canViewCost: boolean
  costHidden?: boolean
}) {
  const [expanded, setExpanded] = useState(true)
  const hasChildren = Array.isArray(node.children) && node.children.length > 0
  const padLeft = Math.min(node.level - 1, 6) * 20

  return (
    <>
      <tr className="border-b border-slate-100 hover:bg-slate-50/70">
        <td className="px-3 py-2">
          <div className="flex items-center gap-1.5" style={{ paddingLeft: `${padLeft}px` }}>
            {hasChildren ? (
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded hover:bg-slate-200/70"
                aria-label={expanded ? '收起子级' : '展开子级'}
              >
                {expanded ? (
                  <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-slate-500" />
                )}
              </button>
            ) : (
              <span className="inline-block h-5 w-5 shrink-0 text-center text-slate-300">·</span>
            )}
            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600">
              L{node.level}
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono text-xs font-semibold text-slate-800">{node.item_sku}</span>
                <span className="text-xs text-slate-700">{node.item_name}</span>
                {node.is_sub_assembly && (
                  <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                    半成品子BOM
                  </span>
                )}
              </div>
            </div>
          </div>
        </td>
        <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600">
          {fmtNum(node.raw_qty, 4)}
        </td>
        <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-500">
          {node.scrap_pct > 0 ? `${fmtNum(node.scrap_pct, 1)}%` : '-'}
        </td>
        <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-slate-900">
          {fmtNum(node.effective_qty, 4)} {node.uom || '件'}
        </td>
        {canViewCost && (
          <>
            <td className="px-3 py-2 text-right">
              <CostAmount value={node.unit_cost} canViewCost={canViewCost} costHidden={costHidden} />
            </td>
            <td className="px-3 py-2 text-right font-semibold">
              <CostAmount value={node.extended_cost} canViewCost={canViewCost} costHidden={costHidden} />
            </td>
          </>
        )}
      </tr>
      {hasChildren &&
        expanded &&
        node.children!.map((child, idx) => (
          <ExplosionTreeRow
            key={`${child.parent_bom_id}-${child.bom_item_id}-${child.item_id}-${idx}`}
            node={child}
            canViewCost={canViewCost}
            costHidden={costHidden}
          />
        ))}
    </>
  )
}

export function MfgBomTab({
  search,
  statusFilter,
  items,
  warehouses,
  canCreate,
  canWrite,
  canDelete,
  canSubmit,
  canViewCost,
  readOnly,
  autoCreateSignal,
  openDocId,
  onClearOpenDoc,
  onChanged,
}: MfgBomTabProps) {
  const [boms, setBoms] = useState<ErpBom[]>([])
  const [routings, setRoutings] = useState<ErpRouting[]>([])
  const [operations, setOperations] = useState<ErpOperation[]>([])
  const [workstations, setWorkstations] = useState<ErpWorkstation[]>([])
  const [qcTemplates, setQcTemplates] = useState<ErpQcTemplate[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // Detail Drawer
  const [selectedBom, setSelectedBom] = useState<ErpBom | null>(null)
  const [detailTab, setDetailTab] = useState<'info' | 'connections' | 'timeline'>('info')
  const [busyAction, setBusyAction] = useState('')
  const [printOpen, setPrintOpen] = useState(false)

  // Explosion Modal
  const [explodeOpen, setExplodeOpen] = useState(false)
  const [explodeTargetQty, setExplodeTargetQty] = useState<number>(1)
  const [explodeLoading, setExplodeLoading] = useState(false)
  const [explodeResult, setExplodeResult] = useState<ErpBomExplosionResult | null>(null)
  const [explodeBomSource, setExplodeBomSource] = useState<ErpBom | null>(null)

  // Create / Edit Modal
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState<ErpBomInput>({
    item_id: 0,
    item_sku: '',
    item_name: '',
    output_qty: 1,
    uom: '件',
    version: 'V1.0',
    is_active: true,
    is_default: true,
    with_operations: false,
    routing_id: null,
    rm_cost_source: 'valuation',
    process_loss_pct: 0,
    scrap_recovery_value: 0,
    source_warehouse_id: null,
    fg_warehouse_id: null,
    qc_template_id: null,
    notes: '',
    custom_fields: {},
    items: [],
    operations: [],
  })

  const canMutateCreate = canCreate && !readOnly
  const canMutateWrite = canWrite && !readOnly
  const canMutateDelete = canDelete && !readOnly
  const canMutateSubmit = canSubmit && !readOnly

  const loadBoms = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [bomRes, rtRes, opRes, wsRes, tplRes] = await Promise.all([
        mfgApi.listBoms({ search: search || undefined, status: statusFilter || undefined }),
        mfgApi.listRoutings(),
        mfgApi.listOperations(),
        mfgApi.listWorkstations(),
        qcApi.listTemplates().catch(() => ({ code: -1, message: '', data: [] as ErpQcTemplate[] })),
      ])
      if (bomRes.code !== 0) {
        setError(bomRes.message || '加载物料清单失败')
        return
      }
      setBoms(Array.isArray(bomRes.data) ? bomRes.data : [])
      if (rtRes.code === 0 && Array.isArray(rtRes.data)) setRoutings(rtRes.data)
      if (opRes.code === 0 && Array.isArray(opRes.data)) setOperations(opRes.data)
      if (wsRes.code === 0 && Array.isArray(wsRes.data)) setWorkstations(wsRes.data)
      if (tplRes.code === 0 && Array.isArray(tplRes.data)) setQcTemplates(tplRes.data)
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载物料清单失败')
    } finally {
      setLoading(false)
    }
  }, [search, statusFilter])

  useEffect(() => {
    void loadBoms()
  }, [loadBoms])

  const openBomDetail = useCallback(async (id: number) => {
    setDetailTab('info')
    const res = await mfgApi.getBom(id)
    if (res.code === 0 && res.data) {
      setSelectedBom(res.data)
    } else {
      setError(res.message || '获取 BOM 详情失败')
    }
  }, [])

  useEffect(() => {
    if (openDocId && openDocId > 0) {
      void openBomDetail(openDocId)
      onClearOpenDoc?.()
    }
  }, [onClearOpenDoc, openBomDetail, openDocId])

  const openEditor = useCallback(
    (bom?: ErpBom) => {
      if (bom) {
        setEditingId(bom.id)
        setForm({
          item_id: bom.item_id,
          item_sku: bom.item_sku,
          item_name: bom.item_name,
          output_qty: bom.output_qty || 1,
          uom: bom.uom || '件',
          version: bom.version || 'V1.0',
          is_active: bom.is_active,
          is_default: bom.is_default,
          with_operations: bom.with_operations,
          routing_id: bom.routing_id ?? null,
          rm_cost_source: bom.rm_cost_source || 'valuation',
          process_loss_pct: bom.process_loss_pct || 0,
          scrap_recovery_value: bom.scrap_recovery_value || 0,
          source_warehouse_id: bom.source_warehouse_id ?? null,
          fg_warehouse_id: bom.fg_warehouse_id ?? null,
          qc_template_id: bom.qc_template_id ?? null,
          notes: bom.notes || '',
          custom_fields: bom.custom_fields || {},
          items: (bom.items || []).map((it, idx) => ({
            line_no: idx + 1,
            item_id: it.item_id,
            item_sku: it.item_sku,
            item_name: it.item_name,
            sub_bom_id: it.sub_bom_id ?? null,
            qty: it.qty,
            uom: it.uom || '件',
            scrap_pct: it.scrap_pct || 0,
            unit_cost: it.unit_cost || 0,
            source_warehouse_id: it.source_warehouse_id ?? null,
            operation_id: it.operation_id ?? null,
            notes: it.notes || '',
          })),
          operations: (bom.operations || []).map((op, idx) => ({
            seq: idx + 1,
            operation_id: op.operation_id ?? null,
            operation_name: op.operation_name,
            workstation_id: op.workstation_id ?? null,
            workstation_name: op.workstation_name,
            time_mins: op.time_mins,
            hourly_rate: op.hourly_rate,
            notes: op.notes || '',
          })),
        })
      } else {
        setEditingId(null)
        setForm({
          item_id: 0,
          item_sku: '',
          item_name: '',
          output_qty: 1,
          uom: '件',
          version: 'V1.0',
          is_active: true,
          is_default: true,
          with_operations: false,
          routing_id: null,
          rm_cost_source: 'valuation',
          process_loss_pct: 0,
          scrap_recovery_value: 0,
          source_warehouse_id: warehouses[0]?.id ?? null,
          fg_warehouse_id: warehouses[0]?.id ?? null,
          qc_template_id: null,
          notes: '',
          custom_fields: {},
          items: [
            {
              line_no: 1,
              item_id: 0,
              item_sku: '',
              item_name: '',
              sub_bom_id: null,
              qty: 1,
              uom: '件',
              scrap_pct: 0,
              unit_cost: 0,
              source_warehouse_id: null,
              operation_id: null,
              notes: '',
            },
          ],
          operations: [],
        })
      }
      setEditorOpen(true)
    },
    [warehouses],
  )

  useEffect(() => {
    if (autoCreateSignal && autoCreateSignal > 0 && canMutateCreate) {
      openEditor()
    }
  }, [autoCreateSignal, canMutateCreate, openEditor])

  const importRoutingSteps = (routingId: number | null) => {
    setForm((prev) => {
      if (!routingId) return { ...prev, routing_id: null }
      const found = routings.find((r) => r.id === routingId)
      if (!found) return { ...prev, routing_id: routingId }
      const importedOps: ErpBomOperationInput[] = (found.steps || []).map((st, idx) => ({
        seq: idx + 1,
        operation_id: st.operation_id,
        operation_name: st.operation_name || '',
        workstation_id: st.workstation_id ?? null,
        workstation_name: st.workstation_name || '',
        time_mins: st.time_mins || 0,
        hourly_rate: st.hourly_rate || 0,
        notes: st.notes || '',
      }))
      return {
        ...prev,
        routing_id: routingId,
        with_operations: true,
        operations: importedOps,
      }
    })
  }

  const updateBomLine = (idx: number, patch: Partial<ErpBomItemInput>) => {
    setForm((prev) => ({
      ...prev,
      items: prev.items.map((row, i) => (i === idx ? { ...row, ...patch } : row)),
    }))
  }

  const updateBomOp = (idx: number, patch: Partial<ErpBomOperationInput>) => {
    setForm((prev) => ({
      ...prev,
      operations: prev.operations.map((row, i) => (i === idx ? { ...row, ...patch } : row)),
    }))
  }

  const saveBom = async () => {
    if (!form.item_sku.trim() || !form.item_name.trim()) {
      setError('请填写或选择成品物料编码与品名')
      return
    }
    const validItems = form.items.filter((it) => it.item_sku.trim() || it.item_name.trim())
    if (validItems.length === 0) {
      setError('请至少维护 1 条子件物料明细行')
      return
    }
    setSaving(true)
    setError('')
    try {
      const payload: ErpBomInput = {
        ...form,
        item_sku: form.item_sku.trim(),
        item_name: form.item_name.trim(),
        output_qty: Number(form.output_qty) > 0 ? Number(form.output_qty) : 1,
        items: validItems.map((it, idx) => ({
          ...it,
          line_no: idx + 1,
          item_sku: it.item_sku.trim(),
          item_name: it.item_name.trim() || it.item_sku.trim(),
          qty: Number(it.qty) > 0 ? Number(it.qty) : 1,
        })),
        operations: form.with_operations
          ? form.operations.map((op, idx) => ({ ...op, seq: idx + 1 }))
          : [],
      }
      const res = editingId ? await mfgApi.updateBom(editingId, payload) : await mfgApi.createBom(payload)
      if (res.code !== 0) {
        setError(res.message || '保存物料清单失败')
        return
      }
      setEditorOpen(false)
      setNotice(editingId ? '物料清单已更新' : '物料清单已创建')
      await loadBoms()
      if (res.data) setSelectedBom(res.data)
      onChanged?.()
    } finally {
      setSaving(false)
    }
  }

  const handleSubmitBom = async (bom: ErpBom) => {
    setBusyAction('submit')
    setError('')
    try {
      const res = await mfgApi.submitBom(bom.id)
      if (res.code !== 0) {
        setError(res.message || '提交物料清单失败')
        return
      }
      setNotice(`物料清单 ${bom.bom_no} 已提交生效`)
      if (res.data) setSelectedBom(res.data)
      await loadBoms()
      onChanged?.()
    } finally {
      setBusyAction('')
    }
  }

  const handleRecalcCost = async (bom: ErpBom) => {
    setBusyAction('recalc')
    setError('')
    try {
      const res = await mfgApi.recalcBomCost(bom.id)
      if (res.code !== 0) {
        setError(res.message || '成本卷积重算失败')
        return
      }
      setNotice(`已完成 ${bom.bom_no} 多级成本卷积重算`)
      if (res.data) setSelectedBom(res.data)
      await loadBoms()
      onChanged?.()
    } finally {
      setBusyAction('')
    }
  }

  const handleDeleteBom = async (bom: ErpBom) => {
    if (!window.confirm(`确认删除物料清单 ${bom.bom_no}？`)) return
    const res = await mfgApi.deleteBom(bom.id)
    if (res.code !== 0) {
      setError(res.message || '删除物料清单失败')
      return
    }
    if (selectedBom?.id === bom.id) setSelectedBom(null)
    setNotice(`已删除物料清单 ${bom.bom_no}`)
    await loadBoms()
    onChanged?.()
  }

  const openExplosionModal = async (bom: ErpBom, qty?: number) => {
    const target = qty && qty > 0 ? qty : bom.output_qty || 1
    setExplodeBomSource(bom)
    setExplodeTargetQty(target)
    setExplodeOpen(true)
    setExplodeLoading(true)
    setExplodeResult(null)
    try {
      const res = await mfgApi.explodeBom(bom.id, target)
      if (res.code === 0 && res.data) {
        setExplodeResult(res.data)
      } else {
        setError(res.message || '多级 BOM 展开失败（可能存在循环引用）')
        setExplodeOpen(false)
      }
    } finally {
      setExplodeLoading(false)
    }
  }

  const selectedIndex = useMemo(
    () => (selectedBom ? boms.findIndex((b) => b.id === selectedBom.id) : -1),
    [boms, selectedBom],
  )

  const printableDoc = useMemo<PrintableDocumentData | null>(() => {
    if (!selectedBom) return null
    return {
      doctype: 'bom',
      docTitle: '物料清单 (BOM)',
      docNo: selectedBom.bom_no,
      docDate: selectedBom.created_at?.slice(0, 10),
      statusLabel: BOM_STATUS_LABELS[selectedBom.status] || selectedBom.status,
      currency: 'CNY',
      metaFields: [
        { label: '成品编码', value: selectedBom.item_sku },
        { label: '成品名称', value: selectedBom.item_name },
        { label: '基准产出', value: `${fmtNum(selectedBom.output_qty)} ${selectedBom.uom}` },
        { label: '版本', value: selectedBom.version },
        { label: '制程损耗', value: `${fmtNum(selectedBom.process_loss_pct, 1)}%` },
      ],
      items: (selectedBom.items || []).map((it) => ({
        code: it.item_sku,
        name: it.item_name,
        spec: it.sub_bom_no ? `子BOM: ${it.sub_bom_no}` : it.scrap_pct > 0 ? `损耗 ${it.scrap_pct}%` : undefined,
        uom: it.uom,
        qty: it.qty,
        unitPrice: canViewCost && !selectedBom.cost_hidden ? it.unit_cost : undefined,
        amount: canViewCost && !selectedBom.cost_hidden ? it.line_cost : undefined,
        remark: it.notes,
      })),
      subtotal: canViewCost && !selectedBom.cost_hidden ? selectedBom.raw_material_cost : undefined,
      grandTotal: canViewCost && !selectedBom.cost_hidden ? selectedBom.total_cost : undefined,
      remark: selectedBom.notes,
    }
  }, [canViewCost, selectedBom])

  const warehouseLabel = (id?: number | null) =>
    id ? warehouses.find((w) => w.id === id)?.name || `仓库 #${id}` : '-'

  return (
    <div className="space-y-3.5">
      {error && <InlineBanner tone="error" message={error} onClose={() => setError('')} />}
      {notice && <InlineBanner tone="success" message={notice} onClose={() => setNotice('')} />}

      {!loading && boms.length === 0 ? (
        <EmptyBox
          title="暂无物料清单 (BOM)"
          description="建立产品配方、多级半成品子件与标准工序，支持防循环多级展开与一键成本卷积。"
          action={
            canMutateCreate && (
              <button type="button" onClick={() => openEditor()} className={BTN_PRIMARY}>
                <Plus className="h-3.5 w-3.5" />
                新建物料清单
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
                  <th className="px-4 py-3">BOM 编号 / 版本</th>
                  <th className="px-3 py-3">成品物料</th>
                  <th className="px-3 py-3 text-right">基准产出</th>
                  <th className="px-3 py-3">状态</th>
                  {canViewCost && <th className="px-3 py-3 text-right">原料成本</th>}
                  {canViewCost && <th className="px-3 py-3 text-right">加工费</th>}
                  {canViewCost && <th className="px-3 py-3 text-right">单位标准成本</th>}
                  <th className="px-4 py-3 text-right">快捷操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {boms.map((bom) => (
                  <tr
                    key={bom.id}
                    className="cursor-pointer transition hover:bg-slate-50/70"
                    onClick={() => void openBomDetail(bom.id)}
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-semibold text-[#2F567E]">{bom.bom_no}</span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                          {bom.version}
                        </span>
                        {bom.is_default && (
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                            默认
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400">
                        {bom.with_operations ? '含工序工艺' : '仅物料配方'}
                        {bom.process_loss_pct > 0 ? ` · 损耗 ${bom.process_loss_pct}%` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="font-medium text-slate-900">{bom.item_name}</div>
                      <div className="font-mono text-[11px] text-slate-400">{bom.item_sku}</div>
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">
                      {fmtNum(bom.output_qty)} {bom.uom}
                    </td>
                    <td className="px-3 py-3">
                      <DocumentStatusBadge
                        docStatus={bom.status === 'obsolete' ? 'cancelled' : bom.status}
                        customLabel={BOM_STATUS_LABELS[bom.status] || bom.status}
                      />
                    </td>
                    {canViewCost && (
                      <td className="px-3 py-3 text-right">
                        <CostAmount value={bom.raw_material_cost} canViewCost={canViewCost} costHidden={bom.cost_hidden} />
                      </td>
                    )}
                    {canViewCost && (
                      <td className="px-3 py-3 text-right">
                        <CostAmount value={bom.operating_cost} canViewCost={canViewCost} costHidden={bom.cost_hidden} />
                      </td>
                    )}
                    {canViewCost && (
                      <td className="px-3 py-3 text-right font-semibold text-slate-900">
                        <CostAmount value={bom.unit_cost} canViewCost={canViewCost} costHidden={bom.cost_hidden} />
                      </td>
                    )}
                    <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void openExplosionModal(bom)}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:border-[#2F567E]/40 hover:text-[#2F567E]"
                          title="多级 BOM 树形展开"
                        >
                          <GitFork className="h-3.5 w-3.5" />
                          展开
                        </button>
                        {canViewCost && canMutateWrite && (
                          <button
                            type="button"
                            onClick={() => void handleRecalcCost(bom)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:border-[#2F567E]/40 hover:text-[#2F567E]"
                            title="一键成本卷积重算"
                          >
                            <Calculator className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void openBomDetail(bom.id)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-[#2F567E]"
                          title="查看详情"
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
            {boms.map((bom) => (
              <div key={bom.id} className="space-y-2.5 p-3.5" onClick={() => void openBomDetail(bom.id)}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-xs font-bold text-[#2F567E]">{bom.bom_no}</span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">{bom.version}</span>
                      {bom.is_default && (
                        <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700">默认</span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-sm font-semibold text-slate-900">{bom.item_name}</div>
                    <div className="font-mono text-[11px] text-slate-400">{bom.item_sku}</div>
                  </div>
                  <DocumentStatusBadge
                    docStatus={bom.status === 'obsolete' ? 'cancelled' : bom.status}
                    customLabel={BOM_STATUS_LABELS[bom.status] || bom.status}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-2.5 text-xs">
                  <div>
                    <span className="text-slate-400">基准产出：</span>
                    <span className="font-mono font-medium text-slate-800">
                      {fmtNum(bom.output_qty)} {bom.uom}
                    </span>
                  </div>
                  {canViewCost && (
                    <div>
                      <span className="text-slate-400">单位成本：</span>
                      <CostAmount
                        value={bom.unit_cost}
                        canViewCost={canViewCost}
                        costHidden={bom.cost_hidden}
                        className="font-semibold text-slate-900"
                      />
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap justify-end gap-2" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    onClick={() => void openExplosionModal(bom)}
                    className={BTN_SECONDARY}
                  >
                    <GitFork className="h-3.5 w-3.5" />
                    多级展开
                  </button>
                  {canViewCost && canMutateWrite && (
                    <button
                      type="button"
                      onClick={() => void handleRecalcCost(bom)}
                      className={BTN_SECONDARY}
                    >
                      <Calculator className="h-3.5 w-3.5" />
                      成本重算
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* BOM Detail Drawer */}
      <SlideDrawer
        open={Boolean(selectedBom)}
        onClose={() => setSelectedBom(null)}
        title={selectedBom ? `${selectedBom.bom_no} · ${selectedBom.item_name}` : '物料清单详情'}
        subtitle={selectedBom ? `成品编码 ${selectedBom.item_sku} · 版本 ${selectedBom.version}` : ''}
        badge={
          selectedBom && (
            <DocumentStatusBadge
              docStatus={selectedBom.status === 'obsolete' ? 'cancelled' : selectedBom.status}
              customLabel={BOM_STATUS_LABELS[selectedBom.status] || selectedBom.status}
            />
          )
        }
        hasPrev={selectedIndex > 0}
        hasNext={selectedIndex >= 0 && selectedIndex < boms.length - 1}
        onPrev={() => selectedIndex > 0 && void openBomDetail(boms[selectedIndex - 1].id)}
        onNext={() => selectedIndex < boms.length - 1 && void openBomDetail(boms[selectedIndex + 1].id)}
        headerActions={
          selectedBom && (
            <>
              <button
                type="button"
                onClick={() => void openExplosionModal(selectedBom)}
                className={BTN_SECONDARY}
              >
                <GitFork className="h-3.5 w-3.5" />
                多级展开
              </button>
              {canViewCost && canMutateWrite && (
                <button
                  type="button"
                  disabled={busyAction === 'recalc'}
                  onClick={() => void handleRecalcCost(selectedBom)}
                  className={BTN_SECONDARY}
                >
                  {busyAction === 'recalc' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Calculator className="h-3.5 w-3.5" />
                  )}
                  一键成本卷积
                </button>
              )}
              <button type="button" onClick={() => setPrintOpen(true)} className={BTN_SECONDARY}>
                <Printer className="h-3.5 w-3.5" />
                打印
              </button>
              {selectedBom.status === 'draft' && canMutateWrite && (
                <button type="button" onClick={() => openEditor(selectedBom)} className={BTN_SECONDARY}>
                  <PencilLine className="h-3.5 w-3.5" />
                  编辑
                </button>
              )}
              {selectedBom.status === 'draft' && canMutateSubmit && (
                <button
                  type="button"
                  disabled={busyAction === 'submit'}
                  onClick={() => void handleSubmitBom(selectedBom)}
                  className={BTN_EMERALD}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  提交生效
                </button>
              )}
              {selectedBom.status === 'draft' && canMutateDelete && (
                <button type="button" onClick={() => void handleDeleteBom(selectedBom)} className={BTN_DANGER}>
                  <Trash2 className="h-3.5 w-3.5" />
                  删除
                </button>
              )}
            </>
          )
        }
      >
        {selectedBom && (
          <div className="space-y-4">
            <DocumentNextActionBanner
              docStatus={selectedBom.status}
              message={
                selectedBom.status === 'draft'
                  ? '当前物料清单为草稿状态，核对子件用量、防环层级与工序成本后，点击「提交生效」可供工单与 MRP 排产引用。'
                  : undefined
              }
            />

            {/* Sub-tabs inside drawer */}
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1 text-xs">
              {(
                [
                  ['info', '配方与工序明细'],
                  ['connections', '关联单据'],
                  ['timeline', '操作记录与评论'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setDetailTab(k)}
                  className={`rounded-md px-3 py-1.5 font-medium transition ${
                    detailTab === k ? 'bg-[#2F567E] text-white' : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {detailTab === 'info' && (
              <div className="space-y-4">
                {/* Summary Grid */}
                <section className="rounded-xl border border-slate-200/80 bg-white p-4">
                  <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                    <div>
                      <div className="text-slate-400">基准产出数量</div>
                      <div className="mt-0.5 font-mono text-sm font-bold text-slate-900">
                        {fmtNum(selectedBom.output_qty)} {selectedBom.uom}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">原料取价口径</div>
                      <div className="mt-0.5 font-medium text-slate-800">
                        {BOM_COST_SOURCE_LABELS[selectedBom.rm_cost_source] || selectedBom.rm_cost_source}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">默认发料仓 / 成品仓</div>
                      <div className="mt-0.5 font-medium text-slate-800">
                        {warehouseLabel(selectedBom.source_warehouse_id)} / {warehouseLabel(selectedBom.fg_warehouse_id)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">制程损耗率</div>
                      <div className="mt-0.5 font-mono font-medium text-slate-800">
                        {fmtNum(selectedBom.process_loss_pct, 2)}%
                      </div>
                    </div>
                  </div>

                  {canViewCost && (
                    <div className="mt-3 grid grid-cols-2 gap-2.5 border-t border-slate-100 pt-3 sm:grid-cols-4">
                      <div className="rounded-lg bg-slate-50 p-2.5">
                        <div className="text-[11px] text-slate-400">原料总成本</div>
                        <div className="mt-0.5 text-sm font-bold text-slate-800">
                          <CostAmount value={selectedBom.raw_material_cost} canViewCost={canViewCost} costHidden={selectedBom.cost_hidden} />
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2.5">
                        <div className="text-[11px] text-slate-400">工序加工费</div>
                        <div className="mt-0.5 text-sm font-bold text-slate-800">
                          <CostAmount value={selectedBom.operating_cost} canViewCost={canViewCost} costHidden={selectedBom.cost_hidden} />
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2.5">
                        <div className="text-[11px] text-slate-400">单批总成本</div>
                        <div className="mt-0.5 text-sm font-bold text-slate-900">
                          <CostAmount value={selectedBom.total_cost} canViewCost={canViewCost} costHidden={selectedBom.cost_hidden} />
                        </div>
                      </div>
                      <div className="rounded-lg border border-[#2F567E]/25 bg-[#2F567E]/[0.06] p-2.5">
                        <div className="text-[11px] text-[#2F567E]">单位标准成本</div>
                        <div className="mt-0.5 text-sm font-bold text-[#2F567E]">
                          <CostAmount value={selectedBom.unit_cost} canViewCost={canViewCost} costHidden={selectedBom.cost_hidden} />
                        </div>
                      </div>
                    </div>
                  )}
                </section>

                {/* BOM Items */}
                <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
                  <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
                    <h3 className="text-xs font-semibold text-slate-900">
                      子件物料明细（{selectedBom.items?.length || 0} 行）
                    </h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                          <th className="px-3 py-2">#</th>
                          <th className="px-3 py-2">子件 SKU / 名称</th>
                          <th className="px-3 py-2">子级 BOM</th>
                          <th className="px-3 py-2 text-right">用量</th>
                          <th className="px-3 py-2 text-right">损耗%</th>
                          {canViewCost && <th className="px-3 py-2 text-right">单价</th>}
                          {canViewCost && <th className="px-3 py-2 text-right">行成本</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(selectedBom.items || []).map((it, idx) => (
                          <tr key={it.id || idx}>
                            <td className="px-3 py-2 tabular-nums text-slate-400">{it.line_no || idx + 1}</td>
                            <td className="px-3 py-2">
                              <div className="font-medium text-slate-900">{it.item_name}</div>
                              <div className="font-mono text-[11px] text-slate-400">{it.item_sku}</div>
                            </td>
                            <td className="px-3 py-2">
                              {it.sub_bom_id ? (
                                <span className="inline-flex items-center gap-1 rounded bg-indigo-50 px-2 py-0.5 font-mono text-[11px] text-indigo-700">
                                  <Layers className="h-3 w-3" />
                                  {it.sub_bom_no || `BOM #${it.sub_bom_id}`}
                                </span>
                              ) : (
                                <span className="text-slate-400">底层原料</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-800">
                              {fmtNum(it.qty, 4)} {it.uom}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-500">
                              {it.scrap_pct > 0 ? `${fmtNum(it.scrap_pct, 1)}%` : '-'}
                            </td>
                            {canViewCost && (
                              <td className="px-3 py-2 text-right">
                                <CostAmount value={it.unit_cost} canViewCost={canViewCost} costHidden={selectedBom.cost_hidden} />
                              </td>
                            )}
                            {canViewCost && (
                              <td className="px-3 py-2 text-right font-semibold">
                                <CostAmount value={it.line_cost} canViewCost={canViewCost} costHidden={selectedBom.cost_hidden} />
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                {/* BOM Operations */}
                {selectedBom.with_operations && (selectedBom.operations?.length || 0) > 0 && (
                  <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
                    <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-900">
                      工艺与工序行（{selectedBom.operations.length} 道）
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                            <th className="px-3 py-2">序号</th>
                            <th className="px-3 py-2">工序名称</th>
                            <th className="px-3 py-2">工作中心</th>
                            <th className="px-3 py-2 text-right">标准耗时</th>
                            {canViewCost && <th className="px-3 py-2 text-right">小时费率</th>}
                            {canViewCost && <th className="px-3 py-2 text-right">工序成本</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {selectedBom.operations.map((op, idx) => (
                            <tr key={op.id || idx}>
                              <td className="px-3 py-2 tabular-nums text-slate-400">{op.seq || idx + 1}</td>
                              <td className="px-3 py-2 font-medium text-slate-800">{op.operation_name}</td>
                              <td className="px-3 py-2 text-slate-600">{op.workstation_name || '-'}</td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums">{fmtMins(op.time_mins)}</td>
                              {canViewCost && (
                                <td className="px-3 py-2 text-right">
                                  <CostAmount value={op.hourly_rate} canViewCost={canViewCost} costHidden={selectedBom.cost_hidden} />
                                </td>
                              )}
                              {canViewCost && (
                                <td className="px-3 py-2 text-right font-semibold">
                                  <CostAmount value={op.operating_cost} canViewCost={canViewCost} costHidden={selectedBom.cost_hidden} />
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                )}

                {selectedBom.notes && (
                  <div className="rounded-xl border border-slate-200/80 bg-white p-4 text-xs text-slate-600">
                    <div className="mb-1 font-semibold text-slate-800">备注说明</div>
                    <p className="whitespace-pre-wrap leading-5">{selectedBom.notes}</p>
                    <div className="mt-2 text-[11px] text-slate-400">
                      最后更新：{fmtDateTime(selectedBom.updated_at)}
                    </div>
                  </div>
                )}

                <CustomFieldsSection doctype="bom" value={selectedBom.custom_fields} readOnly />
              </div>
            )}

            {detailTab === 'connections' && (
              <DocumentConnectionsBar
                doctype="bom"
                docId={selectedBom.id}
                docNo={selectedBom.bom_no}
                targets={[
                  { doctype: 'work_order', label: '生产工单', module_key: 'manufacturing' },
                  { doctype: 'subcontract_order', label: '委外加工单', module_key: 'manufacturing' },
                  { doctype: 'quality_inspection', label: '质检单', module_key: 'quality' },
                ]}
              />
            )}

            {detailTab === 'timeline' && (
              <DocumentTimeline doctype="bom" docId={selectedBom.id} />
            )}
          </div>
        )}
      </SlideDrawer>

      {/* Multi-level BOM Explosion Modal */}
      <FormModal
        open={explodeOpen}
        onClose={() => setExplodeOpen(false)}
        title={`多级 BOM 树形展开 · ${explodeBomSource?.bom_no || ''}`}
        subtitle={
          explodeBomSource
            ? `成品：${explodeBomSource.item_name} (${explodeBomSource.item_sku}) · 自动执行循环引用防呆校验`
            : ''
        }
        size="xl"
        footer={
          <button type="button" onClick={() => setExplodeOpen(false)} className={BTN_PRIMARY}>
            关闭
          </button>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
            <div className="w-44">
              <label className={LABEL_CLS}>模拟排产目标数量</label>
              <input
                type="number"
                min="0.01"
                step="1"
                value={explodeTargetQty}
                onChange={(e) => setExplodeTargetQty(Number(e.target.value) || 1)}
                className={`${INPUT_CLS} tabular-nums`}
              />
            </div>
            <button
              type="button"
              disabled={explodeLoading || !explodeBomSource}
              onClick={() => explodeBomSource && void openExplosionModal(explodeBomSource, explodeTargetQty)}
              className={BTN_PRIMARY}
            >
              {explodeLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <GitFork className="h-3.5 w-3.5" />}
              重新展开核算
            </button>
            {explodeResult && (
              <div className="ml-auto flex flex-wrap items-center gap-3 text-xs">
                <span className="rounded-lg bg-white px-2.5 py-1.5 ring-1 ring-slate-200">
                  最大层级：<strong className="font-mono text-[#2F567E]">{explodeResult.max_depth} 级</strong>
                </span>
                <span className="rounded-lg bg-white px-2.5 py-1.5 ring-1 ring-slate-200">
                  底层原料种数：<strong className="font-mono text-slate-900">{explodeResult.leaf_requirements?.length || 0} 种</strong>
                </span>
                {canViewCost && (
                  <span className="rounded-lg bg-white px-2.5 py-1.5 ring-1 ring-slate-200">
                    合计原料成本：
                    <CostAmount
                      value={explodeResult.total_material_cost}
                      canViewCost={canViewCost}
                      costHidden={explodeResult.cost_hidden}
                      className="ml-1 font-bold text-[#2F567E]"
                    />
                  </span>
                )}
              </div>
            )}
          </div>

          {explodeLoading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin text-[#2F567E]" />
              正在递归展开多级 BOM 结构...
            </div>
          ) : explodeResult ? (
            <div className="space-y-4">
              {/* Tree View */}
              <div className="overflow-hidden rounded-xl border border-slate-200">
                <div className="border-b border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800">
                  多级 BOM 树形结构（点击箭头可折叠/展开子装配件）
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/50 text-[11px] font-semibold text-slate-500">
                        <th className="px-3 py-2">层级 / 物料</th>
                        <th className="px-3 py-2 text-right">净需求</th>
                        <th className="px-3 py-2 text-right">损耗%</th>
                        <th className="px-3 py-2 text-right">含损耗用量</th>
                        {canViewCost && <th className="px-3 py-2 text-right">单价</th>}
                        {canViewCost && <th className="px-3 py-2 text-right">小计成本</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {(explodeResult.tree || []).map((node, idx) => (
                        <ExplosionTreeRow
                          key={`${node.bom_item_id}-${idx}`}
                          node={node}
                          canViewCost={canViewCost}
                          costHidden={explodeResult.cost_hidden}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Aggregated Leaf Requirements */}
              <div className="overflow-hidden rounded-xl border border-slate-200">
                <div className="border-b border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800">
                  底层原材料归集总需求（按 SKU 自动合并去重）
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/50 text-[11px] font-semibold text-slate-500">
                        <th className="px-3 py-2">原料 SKU</th>
                        <th className="px-3 py-2">原料名称</th>
                        <th className="px-3 py-2 text-right">总需求量</th>
                        {canViewCost && <th className="px-3 py-2 text-right">参考单价</th>}
                        {canViewCost && <th className="px-3 py-2 text-right">预估金额</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(explodeResult.leaf_requirements || []).map((leaf) => (
                        <tr key={`${leaf.item_id}-${leaf.item_sku}`}>
                          <td className="px-3 py-2 font-mono font-medium text-slate-800">{leaf.item_sku}</td>
                          <td className="px-3 py-2 text-slate-700">{leaf.item_name}</td>
                          <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-slate-900">
                            {fmtNum(leaf.required_qty, 4)} {leaf.uom || '件'}
                          </td>
                          {canViewCost && (
                            <td className="px-3 py-2 text-right">
                              <CostAmount value={leaf.unit_cost} canViewCost={canViewCost} costHidden={explodeResult.cost_hidden} />
                            </td>
                          )}
                          {canViewCost && (
                            <td className="px-3 py-2 text-right font-semibold">
                              <CostAmount value={leaf.extended_cost} canViewCost={canViewCost} costHidden={explodeResult.cost_hidden} />
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </FormModal>

      {/* Create / Edit BOM Modal */}
      <FormModal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingId ? '编辑物料清单 (BOM)' : '新建物料清单 (BOM)'}
        subtitle="支持多级半成品嵌套（后端自动防循环检测）与工艺路线一键导入"
        size="xl"
        footer={
          <>
            <button type="button" onClick={() => setEditorOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button type="button" disabled={saving} onClick={() => void saveBom()} className={BTN_PRIMARY}>
              {saving ? '保存中...' : '保存物料清单'}
            </button>
          </>
        }
      >
        <div className="space-y-5">
          {/* Header fields */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {items.length > 0 && (
              <div className="sm:col-span-2">
                <label className={LABEL_CLS}>从物料主档快速选择成品（选填）</label>
                <select
                  value={form.item_id || ''}
                  onChange={(e) => {
                    const id = Number(e.target.value)
                    const found = items.find((i) => i.id === id)
                    if (found) {
                      setForm((prev) => ({
                        ...prev,
                        item_id: found.id,
                        item_sku: found.item_code,
                        item_name: found.item_name,
                        uom: found.stock_uom || prev.uom,
                      }))
                    }
                  }}
                  className={SELECT_CLS}
                >
                  <option value="">手工录入或选择物料库 SKU...</option>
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
                成品编码 (SKU) <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={form.item_sku}
                onChange={(e) => setForm((f) => ({ ...f, item_sku: e.target.value }))}
                placeholder="如 FG-LAMP-001"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>
                成品名称 <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={form.item_name}
                onChange={(e) => setForm((f) => ({ ...f, item_name: e.target.value }))}
                placeholder="如 智能台灯成品"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>基准产出数量</label>
              <input
                type="number"
                min="0.0001"
                step="1"
                value={form.output_qty}
                onChange={(e) => setForm((f) => ({ ...f, output_qty: Number(e.target.value) || 1 }))}
                className={`${INPUT_CLS} tabular-nums`}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>计量单位</label>
              <input
                type="text"
                value={form.uom}
                onChange={(e) => setForm((f) => ({ ...f, uom: e.target.value }))}
                placeholder="件/套/台"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>BOM 版本</label>
              <input
                type="text"
                value={form.version}
                onChange={(e) => setForm((f) => ({ ...f, version: e.target.value }))}
                placeholder="V1.0"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>原料取价口径</label>
              <select
                value={form.rm_cost_source}
                onChange={(e) => setForm((f) => ({ ...f, rm_cost_source: e.target.value as BomRmCostSource }))}
                className={SELECT_CLS}
              >
                <option value="valuation">库存移动加权价</option>
                <option value="last_purchase">最近采购价</option>
                <option value="manual">手工指定单价</option>
              </select>
            </div>
            <div>
              <label className={LABEL_CLS}>默认领料仓库</label>
              <select
                value={form.source_warehouse_id ?? ''}
                onChange={(e) =>
                  setForm((f) => ({ ...f, source_warehouse_id: e.target.value ? Number(e.target.value) : null }))
                }
                className={SELECT_CLS}
              >
                <option value="">不指定</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={LABEL_CLS}>默认成品入库仓</label>
              <select
                value={form.fg_warehouse_id ?? ''}
                onChange={(e) =>
                  setForm((f) => ({ ...f, fg_warehouse_id: e.target.value ? Number(e.target.value) : null }))
                }
                className={SELECT_CLS}
              >
                <option value="">不指定</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={LABEL_CLS}>制程损耗率 (%)</label>
              <input
                type="number"
                min="0"
                max="99"
                step="0.1"
                value={form.process_loss_pct}
                onChange={(e) => setForm((f) => ({ ...f, process_loss_pct: Number(e.target.value) || 0 }))}
                className={`${INPUT_CLS} tabular-nums`}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>关联质检模板（选填）</label>
              <select
                value={form.qc_template_id ?? ''}
                onChange={(e) =>
                  setForm((f) => ({ ...f, qc_template_id: e.target.value ? Number(e.target.value) : null }))
                }
                className={SELECT_CLS}
              >
                <option value="">不绑定质检模板</option>
                {qcTemplates.map((t) => (
                  <option key={t.id} value={t.id}>
                    [{t.code}] {t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 rounded-lg border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-xs">
            <label className="inline-flex cursor-pointer items-center gap-2 text-slate-700">
              <input
                type="checkbox"
                checked={form.is_default}
                onChange={(e) => setForm((f) => ({ ...f, is_default: e.target.checked }))}
                className="h-4 w-4 accent-[#2F567E]"
              />
              设为该成品的默认 BOM
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 text-slate-700">
              <input
                type="checkbox"
                checked={form.with_operations}
                onChange={(e) => setForm((f) => ({ ...f, with_operations: e.target.checked }))}
                className="h-4 w-4 accent-[#2F567E]"
              />
              启用工序与加工费核算
            </label>
            {form.with_operations && routings.length > 0 && (
              <div className="flex items-center gap-2">
                <span className="text-slate-500">导入工艺路线：</span>
                <select
                  value={form.routing_id ?? ''}
                  onChange={(e) => importRoutingSteps(e.target.value ? Number(e.target.value) : null)}
                  className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-800 outline-none focus:border-[#2F567E]"
                >
                  <option value="">选择工艺路线一键导入...</option>
                  {routings.map((rt) => (
                    <option key={rt.id} value={rt.id}>
                      [{rt.code}] {rt.name} ({rt.steps?.length || 0}道工序)
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Sub-component Items */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-slate-900">子件物料清单</h4>
              <button
                type="button"
                onClick={() =>
                  setForm((prev) => ({
                    ...prev,
                    items: [
                      ...prev.items,
                      {
                        line_no: prev.items.length + 1,
                        item_id: 0,
                        item_sku: '',
                        item_name: '',
                        sub_bom_id: null,
                        qty: 1,
                        uom: '件',
                        scrap_pct: 0,
                        unit_cost: 0,
                        source_warehouse_id: prev.source_warehouse_id ?? null,
                        operation_id: null,
                        notes: '',
                      },
                    ],
                  }))
                }
                className={BTN_SECONDARY}
              >
                <Plus className="h-3.5 w-3.5" />
                添加子件行
              </button>
            </div>
            <div className="space-y-2">
              {form.items.map((row, idx) => (
                <div
                  key={idx}
                  className="grid gap-2 rounded-lg border border-slate-200/80 bg-slate-50/40 p-2.5 sm:grid-cols-12 sm:items-end"
                >
                  {items.length > 0 && (
                    <div className="sm:col-span-3">
                      <label className={LABEL_CLS}>物料库选料</label>
                      <select
                        value={row.item_id || ''}
                        onChange={(e) => {
                          const id = Number(e.target.value)
                          const found = items.find((i) => i.id === id)
                          if (found) {
                            updateBomLine(idx, {
                              item_id: found.id,
                              item_sku: found.item_code,
                              item_name: found.item_name,
                              uom: found.stock_uom || row.uom,
                              unit_cost: found.valuation_rate || found.standard_cost || row.unit_cost,
                            })
                          }
                        }}
                        className={SELECT_CLS}
                      >
                        <option value="">手工或选择 SKU</option>
                        {items.map((it) => (
                          <option key={it.id} value={it.id}>
                            [{it.item_code}] {it.item_name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div className={items.length > 0 ? 'sm:col-span-2' : 'sm:col-span-3'}>
                    <label className={LABEL_CLS}>子件 SKU *</label>
                    <input
                      type="text"
                      value={row.item_sku}
                      onChange={(e) => updateBomLine(idx, { item_sku: e.target.value })}
                      placeholder="RM-001"
                      className={INPUT_CLS}
                    />
                  </div>
                  <div className={items.length > 0 ? 'sm:col-span-2' : 'sm:col-span-3'}>
                    <label className={LABEL_CLS}>子件品名 *</label>
                    <input
                      type="text"
                      value={row.item_name}
                      onChange={(e) => updateBomLine(idx, { item_name: e.target.value })}
                      placeholder="子件名称"
                      className={INPUT_CLS}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className={LABEL_CLS}>嵌套子 BOM（多级）</label>
                    <select
                      value={row.sub_bom_id ?? ''}
                      onChange={(e) =>
                        updateBomLine(idx, { sub_bom_id: e.target.value ? Number(e.target.value) : null })
                      }
                      className={SELECT_CLS}
                    >
                      <option value="">无（底层原料）</option>
                      {boms
                        .filter((b) => b.id !== editingId)
                        .map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.bom_no} ({b.item_sku})
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="sm:col-span-1">
                    <label className={LABEL_CLS}>用量</label>
                    <input
                      type="number"
                      min="0.0001"
                      step="any"
                      value={row.qty}
                      onChange={(e) => updateBomLine(idx, { qty: Number(e.target.value) || 0 })}
                      className={`${INPUT_CLS} tabular-nums`}
                    />
                  </div>
                  {canViewCost && (
                    <div className="sm:col-span-1">
                      <label className={LABEL_CLS}>单价</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={row.unit_cost}
                        onChange={(e) => updateBomLine(idx, { unit_cost: Number(e.target.value) || 0 })}
                        className={`${INPUT_CLS} tabular-nums`}
                      />
                    </div>
                  )}
                  <div className="flex items-end justify-end sm:col-span-1">
                    <button
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          items: prev.items.filter((_, i) => i !== idx),
                        }))
                      }
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100"
                      aria-label="删除子件行"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Operations */}
          {form.with_operations && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold text-slate-900">工序与加工成本行</h4>
                <button
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      operations: [
                        ...prev.operations,
                        {
                          seq: prev.operations.length + 1,
                          operation_id: operations[0]?.id ?? null,
                          operation_name: operations[0]?.name || '',
                          workstation_id: operations[0]?.default_workstation_id ?? workstations[0]?.id ?? null,
                          workstation_name: operations[0]?.default_workstation_name || workstations[0]?.name || '',
                          time_mins: operations[0]?.default_time_mins || 30,
                          hourly_rate: operations[0]?.default_hourly_rate || 0,
                          notes: '',
                        },
                      ],
                    }))
                  }
                  className={BTN_SECONDARY}
                >
                  <Plus className="h-3.5 w-3.5" />
                  添加工序行
                </button>
              </div>
              <div className="space-y-2">
                {form.operations.map((opRow, idx) => (
                  <div
                    key={idx}
                    className="grid gap-2 rounded-lg border border-slate-200/80 bg-slate-50/40 p-2.5 sm:grid-cols-12 sm:items-end"
                  >
                    <div className="sm:col-span-3">
                      <label className={LABEL_CLS}>工序</label>
                      <select
                        value={opRow.operation_id ?? ''}
                        onChange={(e) => {
                          const opId = e.target.value ? Number(e.target.value) : null
                          const found = operations.find((o) => o.id === opId)
                          updateBomOp(idx, {
                            operation_id: opId,
                            operation_name: found?.name || opRow.operation_name,
                            workstation_id: found?.default_workstation_id ?? opRow.workstation_id,
                            workstation_name: found?.default_workstation_name || opRow.workstation_name,
                            time_mins: found?.default_time_mins ?? opRow.time_mins,
                            hourly_rate: found?.default_hourly_rate ?? opRow.hourly_rate,
                          })
                        }}
                        className={SELECT_CLS}
                      >
                        <option value="">自定义工序</option>
                        {operations.map((o) => (
                          <option key={o.id} value={o.id}>
                            [{o.code}] {o.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className={LABEL_CLS}>工序名</label>
                      <input
                        type="text"
                        value={opRow.operation_name}
                        onChange={(e) => updateBomOp(idx, { operation_name: e.target.value })}
                        className={INPUT_CLS}
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className={LABEL_CLS}>工作中心</label>
                      <select
                        value={opRow.workstation_id ?? ''}
                        onChange={(e) => {
                          const wsId = e.target.value ? Number(e.target.value) : null
                          const ws = workstations.find((w) => w.id === wsId)
                          updateBomOp(idx, {
                            workstation_id: wsId,
                            workstation_name: ws?.name || '',
                            hourly_rate: ws?.hourly_rate ?? opRow.hourly_rate,
                          })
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
                    <div className="sm:col-span-1">
                      <label className={LABEL_CLS}>耗时(分)</label>
                      <input
                        type="number"
                        min="0"
                        value={opRow.time_mins}
                        onChange={(e) => updateBomOp(idx, { time_mins: Number(e.target.value) || 0 })}
                        className={`${INPUT_CLS} tabular-nums`}
                      />
                    </div>
                    {canViewCost && (
                      <div className="sm:col-span-2">
                        <label className={LABEL_CLS}>费率(元/时)</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={opRow.hourly_rate}
                          onChange={(e) => updateBomOp(idx, { hourly_rate: Number(e.target.value) || 0 })}
                          className={`${INPUT_CLS} tabular-nums`}
                        />
                      </div>
                    )}
                    <div className="flex items-end justify-end sm:col-span-1">
                      <button
                        type="button"
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            operations: prev.operations.filter((_, i) => i !== idx),
                          }))
                        }
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100"
                        aria-label="删除工序行"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <label className={LABEL_CLS}>备注说明（选填）</label>
            <textarea
              rows={2}
              value={form.notes || ''}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              placeholder="工程变更说明、包装要求等"
              className={TEXTAREA_CLS}
            />
          </div>

          <CustomFieldsSection
            doctype="bom"
            value={form.custom_fields}
            onChange={(next) => setForm((f) => ({ ...f, custom_fields: next }))}
          />
        </div>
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
