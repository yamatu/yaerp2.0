'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Eye,
  Loader2,
  PencilLine,
  Plus,
  Rocket,
  Trash2,
} from 'lucide-react'
import { DocumentStatusBadge } from '@/components/platform'
import { mfgApi } from '@/lib/erp/mfgQcApi'
import type {
  ErpBom,
  ErpProductionPlan,
  ErpProductionPlanInput,
  ErpProductionPlanItemInput,
  LookupItemOption,
  LookupTradeOrderOption,
  LookupWarehouseOption,
  MrpGenerateResponse,
} from '@/types/erpMfgQc'
import {
  BTN_DANGER,
  BTN_EMERALD,
  BTN_PRIMARY,
  BTN_SECONDARY,
  CostAmount,
  EmptyBox,
  fmtDate,
  fmtNum,
  FormModal,
  InlineBanner,
  INPUT_CLS,
  LABEL_CLS,
  PLAN_STATUS_LABELS,
  SELECT_CLS,
  SlideDrawer,
  TEXTAREA_CLS,
  todayIsoDate,
} from './mfgShared'

export interface MfgMrpTabProps {
  search: string
  statusFilter: string
  items: LookupItemOption[]
  warehouses: LookupWarehouseOption[]
  tradeOrders: LookupTradeOrderOption[]
  canCreate: boolean
  canWrite: boolean
  canDelete: boolean
  canSubmit: boolean
  canViewCost: boolean
  readOnly: boolean
  onChanged?: () => void
  onNavigateWorkOrders?: () => void
}

export function MfgMrpTab({
  search,
  statusFilter,
  items,
  warehouses,
  tradeOrders,
  canCreate,
  canWrite,
  canDelete,
  canSubmit,
  canViewCost,
  readOnly,
  onChanged,
  onNavigateWorkOrders,
}: MfgMrpTabProps) {
  const [plans, setPlans] = useState<ErpProductionPlan[]>([])
  const [boms, setBoms] = useState<ErpBom[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busyAction, setBusyAction] = useState('')

  const [selectedPlan, setSelectedPlan] = useState<ErpProductionPlan | null>(null)
  const [generateResult, setGenerateResult] = useState<MrpGenerateResponse | null>(null)

  // Generate Modal
  const [genOpen, setGenOpen] = useState(false)
  const [genCreateWo, setGenCreateWo] = useState(true)
  const [genCreateMr, setGenCreateMr] = useState(true)
  const [genSkipWip, setGenSkipWip] = useState(false)

  // Create / Edit Modal
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState<ErpProductionPlanInput>({
    title: '',
    plan_date: todayIsoDate(),
    default_warehouse_id: null,
    wip_warehouse_id: null,
    fg_warehouse_id: null,
    include_safety_stock: true,
    notes: '',
    items: [],
  })

  const canMutateCreate = canCreate && !readOnly
  const canMutateWrite = canWrite && !readOnly
  const canMutateDelete = canDelete && !readOnly
  const canMutateSubmit = canSubmit && !readOnly

  const loadAll = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [planRes, bomRes] = await Promise.all([
        mfgApi.listProductionPlans({ search: search || undefined, status: statusFilter || undefined }),
        mfgApi.listBoms({ active: true }),
      ])
      if (planRes.code !== 0) {
        setError(planRes.message || '加载主生产计划失败')
        return
      }
      setPlans(Array.isArray(planRes.data) ? planRes.data : [])
      if (bomRes.code === 0 && Array.isArray(bomRes.data)) setBoms(bomRes.data)
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载主生产计划失败')
    } finally {
      setLoading(false)
    }
  }, [search, statusFilter])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const openDetail = async (id: number) => {
    setGenerateResult(null)
    const res = await mfgApi.getProductionPlan(id)
    if (res.code === 0 && res.data) {
      setSelectedPlan(res.data)
    } else {
      setError(res.message || '获取生产计划详情失败')
    }
  }

  const openEditor = (plan?: ErpProductionPlan) => {
    if (plan) {
      setEditingId(plan.id)
      setForm({
        title: plan.title,
        plan_date: fmtDate(plan.plan_date) === '-' ? todayIsoDate() : fmtDate(plan.plan_date),
        default_warehouse_id: plan.default_warehouse_id ?? null,
        wip_warehouse_id: plan.wip_warehouse_id ?? null,
        fg_warehouse_id: plan.fg_warehouse_id ?? null,
        include_safety_stock: plan.include_safety_stock,
        notes: plan.notes || '',
        items: (plan.items || []).map((it, idx) => ({
          line_no: idx + 1,
          trade_order_id: it.trade_order_id ?? null,
          trade_order_no: it.trade_order_no || '',
          item_id: it.item_id,
          item_sku: it.item_sku,
          item_name: it.item_name,
          bom_id: it.bom_id ?? null,
          planned_qty: it.planned_qty,
          uom: it.uom || '件',
          warehouse_id: it.warehouse_id ?? null,
          notes: it.notes || '',
        })),
      })
    } else {
      setEditingId(null)
      const defWh = warehouses[0]?.id ?? null
      setForm({
        title: `${todayIsoDate()} 主生产排产计划`,
        plan_date: todayIsoDate(),
        default_warehouse_id: defWh,
        wip_warehouse_id: defWh,
        fg_warehouse_id: defWh,
        include_safety_stock: true,
        notes: '',
        items: [
          {
            line_no: 1,
            trade_order_id: null,
            trade_order_no: '',
            item_id: 0,
            item_sku: '',
            item_name: '',
            bom_id: boms[0]?.id ?? null,
            planned_qty: 50,
            uom: boms[0]?.uom || '件',
            warehouse_id: defWh,
            notes: '',
          },
        ],
      })
      if (boms[0]) {
        setForm((prev) => ({
          ...prev,
          items: [
            {
              ...prev.items[0],
              item_id: boms[0].item_id,
              item_sku: boms[0].item_sku,
              item_name: boms[0].item_name,
              bom_id: boms[0].id,
              uom: boms[0].uom || '件',
            },
          ],
        }))
      }
    }
    setEditorOpen(true)
  }

  const updateLine = (idx: number, patch: Partial<ErpProductionPlanItemInput>) => {
    setForm((prev) => ({
      ...prev,
      items: prev.items.map((row, i) => (i === idx ? { ...row, ...patch } : row)),
    }))
  }

  const savePlan = async () => {
    if (!form.title.trim()) {
      setError('请填写主生产计划标题')
      return
    }
    const validItems = form.items.filter((it) => it.item_sku.trim() || it.bom_id)
    if (validItems.length === 0) {
      setError('请至少添加 1 条成品排产明细')
      return
    }
    setSaving(true)
    setError('')
    try {
      const payload: ErpProductionPlanInput = {
        ...form,
        title: form.title.trim(),
        items: validItems.map((it, idx) => ({
          ...it,
          line_no: idx + 1,
          planned_qty: Number(it.planned_qty) > 0 ? Number(it.planned_qty) : 1,
        })),
      }
      const res = editingId
        ? await mfgApi.updateProductionPlan(editingId, payload)
        : await mfgApi.createProductionPlan(payload)
      if (res.code !== 0) {
        setError(res.message || '保存生产计划失败')
        return
      }
      setEditorOpen(false)
      setNotice(editingId ? '主生产计划已更新' : '主生产计划已创建')
      await loadAll()
      if (res.data) setSelectedPlan(res.data)
      onChanged?.()
    } finally {
      setSaving(false)
    }
  }

  const handleComputeMrp = async (plan: ErpProductionPlan) => {
    setBusyAction('compute')
    setError('')
    try {
      const res = await mfgApi.computeMrp(plan.id)
      if (res.code !== 0 || !res.data) {
        setError(res.message || 'MRP 物料净缺口核算失败')
        return
      }
      setNotice(
        `MRP 核算完成：发现 ${res.data.total_shortage_items} 种缺料物料，合计净缺口 ${fmtNum(res.data.total_shortage_qty)}`,
      )
      await loadAll()
      await openDetail(plan.id)
      onChanged?.()
    } finally {
      setBusyAction('')
    }
  }

  const handleGenerate = async () => {
    if (!selectedPlan) return
    setBusyAction('generate')
    setError('')
    try {
      const res = await mfgApi.generateFromPlan(selectedPlan.id, {
        create_work_orders: genCreateWo,
        create_material_request: genCreateMr,
        skip_wip_transfer: genSkipWip,
      })
      if (res.code !== 0 || !res.data) {
        setError(res.message || '批量下发生产工单/请购单失败')
        return
      }
      setGenOpen(false)
      setGenerateResult(res.data)
      setNotice(
        `已成功下发 ${res.data.created_work_orders?.length || 0} 张生产工单与 ${
          res.data.created_material_requests?.length || 0
        } 张物料请购单`,
      )
      await loadAll()
      const fresh = await mfgApi.getProductionPlan(selectedPlan.id)
      if (fresh.code === 0 && fresh.data) setSelectedPlan(fresh.data)
      onChanged?.()
    } finally {
      setBusyAction('')
    }
  }

  const handleDelete = async (plan: ErpProductionPlan) => {
    if (!window.confirm(`确认删除主生产计划 ${plan.plan_no}？`)) return
    const res = await mfgApi.deleteProductionPlan(plan.id)
    if (res.code !== 0) {
      setError(res.message || '删除生产计划失败')
      return
    }
    if (selectedPlan?.id === plan.id) setSelectedPlan(null)
    setNotice(`已删除主生产计划 ${plan.plan_no}`)
    await loadAll()
    onChanged?.()
  }

  return (
    <div className="space-y-3.5">
      {error && <InlineBanner tone="error" message={error} onClose={() => setError('')} />}
      {notice && <InlineBanner tone="success" message={notice} onClose={() => setNotice('')} />}

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="text-xs text-slate-500">
          简易主生产计划 (MRP)：结合多级 BOM 展开、WMS 现存/在途/安全库存一键测算物料净缺口，并批量下发生产工单与请购单。
        </div>
        {canMutateCreate && (
          <button type="button" onClick={() => openEditor()} className={BTN_PRIMARY}>
            <Plus className="h-3.5 w-3.5" />
            新建生产计划 (MRP)
          </button>
        )}
      </div>

      {!loading && plans.length === 0 ? (
        <EmptyBox
          title="暂无主生产计划 (MRP)"
          description="创建生产计划并选择成品 BOM，点击「一键核算物料净缺口」实时比对库存与安全库存，一键批量下发工单与请购单。"
          action={
            canMutateCreate && (
              <button type="button" onClick={() => openEditor()} className={BTN_PRIMARY}>
                <Plus className="h-3.5 w-3.5" />
                新建生产计划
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
                  <th className="px-4 py-3">计划编号 / 标题</th>
                  <th className="px-3 py-3">排产日期</th>
                  <th className="px-3 py-3">安全库存策略</th>
                  <th className="px-3 py-3">状态</th>
                  <th className="px-3 py-3">缺口 / 下发结果</th>
                  <th className="px-4 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {plans.map((plan) => {
                  const shortageCount = (plan.mrp_snapshot || []).filter((m) => m.net_shortage_qty > 0).length
                  return (
                    <tr
                      key={plan.id}
                      className="cursor-pointer transition hover:bg-slate-50/70"
                      onClick={() => void openDetail(plan.id)}
                    >
                      <td className="px-4 py-3">
                        <div className="font-mono font-semibold text-[#2F567E]">{plan.plan_no}</div>
                        <div className="mt-0.5 font-medium text-slate-900">{plan.title}</div>
                      </td>
                      <td className="px-3 py-3 font-mono tabular-nums text-slate-600">{fmtDate(plan.plan_date)}</td>
                      <td className="px-3 py-3 text-slate-600">
                        {plan.include_safety_stock ? '计入安全库存' : '仅按订单净需求'}
                      </td>
                      <td className="px-3 py-3">
                        <DocumentStatusBadge
                          businessStatus={plan.status}
                          customLabel={PLAN_STATUS_LABELS[plan.status] || plan.status}
                        />
                      </td>
                      <td className="px-3 py-3 text-xs">
                        {shortageCount > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded bg-rose-50 px-2 py-0.5 font-medium text-rose-700">
                            <AlertTriangle className="h-3 w-3" />
                            缺料 {shortageCount} 项
                          </span>
                        ) : (plan.mrp_snapshot?.length || 0) > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700">
                            <CheckCircle2 className="h-3 w-3" />
                            齐套无缺口
                          </span>
                        ) : (
                          <span className="text-slate-400">待核算</span>
                        )}
                        {(plan.generated_wo_ids?.length || 0) > 0 && (
                          <span className="ml-1.5 rounded bg-sky-50 px-2 py-0.5 text-sky-700">
                            已下发 {plan.generated_wo_ids.length} 单
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1">
                          {canMutateWrite && (
                            <button
                              type="button"
                              onClick={() => void handleComputeMrp(plan)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:border-[#2F567E]/40 hover:text-[#2F567E]"
                            >
                              <Calculator className="h-3.5 w-3.5" />
                              核算缺口
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void openDetail(plan.id)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-[#2F567E]"
                            title="查看详情与下发"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Cards */}
          <div className="divide-y divide-slate-100 md:hidden">
            {plans.map((plan) => (
              <div key={plan.id} className="space-y-2 p-3.5" onClick={() => void openDetail(plan.id)}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono text-xs font-bold text-[#2F567E]">{plan.plan_no}</div>
                    <div className="truncate text-sm font-semibold text-slate-900">{plan.title}</div>
                    <div className="text-[11px] text-slate-400">排产日期：{fmtDate(plan.plan_date)}</div>
                  </div>
                  <DocumentStatusBadge
                    businessStatus={plan.status}
                    customLabel={PLAN_STATUS_LABELS[plan.status] || plan.status}
                  />
                </div>
                <div className="flex justify-end gap-2" onClick={(e) => e.stopPropagation()}>
                  {canMutateWrite && (
                    <button type="button" onClick={() => void handleComputeMrp(plan)} className={BTN_SECONDARY}>
                      <Calculator className="h-3.5 w-3.5" />
                      一键核算缺口
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* MRP Plan Detail Drawer */}
      <SlideDrawer
        open={Boolean(selectedPlan)}
        onClose={() => setSelectedPlan(null)}
        title={selectedPlan ? `${selectedPlan.plan_no} · ${selectedPlan.title}` : '主生产计划详情'}
        subtitle={selectedPlan ? `计划日期 ${fmtDate(selectedPlan.plan_date)}` : ''}
        badge={
          selectedPlan && (
            <DocumentStatusBadge
              businessStatus={selectedPlan.status}
              customLabel={PLAN_STATUS_LABELS[selectedPlan.status] || selectedPlan.status}
            />
          )
        }
        widthClass="max-w-5xl"
        headerActions={
          selectedPlan && (
            <>
              {canMutateWrite && selectedPlan.status !== 'generated' && (
                <button type="button" onClick={() => openEditor(selectedPlan)} className={BTN_SECONDARY}>
                  <PencilLine className="h-3.5 w-3.5" />
                  编辑
                </button>
              )}
              {canMutateWrite && (
                <button
                  type="button"
                  disabled={busyAction === 'compute'}
                  onClick={() => void handleComputeMrp(selectedPlan)}
                  className={BTN_PRIMARY}
                >
                  {busyAction === 'compute' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Calculator className="h-3.5 w-3.5" />
                  )}
                  一键核算物料净缺口
                </button>
              )}
              {canMutateSubmit && (
                <button
                  type="button"
                  onClick={() => setGenOpen(true)}
                  className={BTN_EMERALD}
                >
                  <Rocket className="h-3.5 w-3.5" />
                  批量下发工单与请购单
                </button>
              )}
              {canMutateDelete && selectedPlan.status === 'draft' && (
                <button type="button" onClick={() => void handleDelete(selectedPlan)} className={BTN_DANGER}>
                  <Trash2 className="h-3.5 w-3.5" />
                  删除
                </button>
              )}
            </>
          )
        }
      >
        {selectedPlan && (
          <div className="space-y-4">
            {generateResult && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs text-emerald-900">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold">
                    已成功下发 {generateResult.created_work_orders.length} 张生产工单、
                    {generateResult.created_material_requests.length} 张请购单
                  </div>
                  {onNavigateWorkOrders && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPlan(null)
                        onNavigateWorkOrders()
                      }}
                      className="font-semibold text-[#2F567E] hover:underline"
                    >
                      前往生产工单列表查看 →
                    </button>
                  )}
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {generateResult.created_work_orders.map((wo) => (
                    <span key={wo.id} className="rounded bg-white px-2 py-0.5 font-mono text-[11px] text-slate-800 ring-1 ring-emerald-200">
                      工单 {wo.wo_no} ({wo.item_sku} × {fmtNum(wo.planned_qty)})
                    </span>
                  ))}
                  {generateResult.created_material_requests.map((mr) => (
                    <span key={mr.mr_no} className="rounded bg-white px-2 py-0.5 font-mono text-[11px] text-amber-800 ring-1 ring-amber-200">
                      请购单 {mr.mr_no} ({mr.item_count} 项缺料)
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Plan Finished Items */}
            <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
              <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-900">
                成品排产明细（{selectedPlan.items?.length || 0} 行）
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                      <th className="px-3 py-2">#</th>
                      <th className="px-3 py-2">成品 SKU / 名称</th>
                      <th className="px-3 py-2">BOM</th>
                      <th className="px-3 py-2">关联外贸单</th>
                      <th className="px-3 py-2 text-right">计划排产量</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(selectedPlan.items || []).map((it, idx) => (
                      <tr key={it.id || idx}>
                        <td className="px-3 py-2 tabular-nums text-slate-400">{it.line_no || idx + 1}</td>
                        <td className="px-3 py-2">
                          <div className="font-medium text-slate-900">{it.item_name}</div>
                          <div className="font-mono text-[11px] text-slate-400">{it.item_sku}</div>
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-600">{it.bom_no || (it.bom_id ? `BOM #${it.bom_id}` : '-')}</td>
                        <td className="px-3 py-2 font-mono text-indigo-700">{it.trade_order_no || '-'}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                          {fmtNum(it.planned_qty)} {it.uom}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* MRP Net Shortage Analysis Table */}
            <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5">
                <h3 className="text-xs font-semibold text-slate-900">
                  物料净缺口核算明细（需求量 / 现存量 / 安全库存 / 预计可用 / 净缺口）
                </h3>
                <span className="text-[11px] text-slate-400">
                  公式：净缺口 = max(0, 毛需求 + 安全库存 - 预计可用量)
                </span>
              </div>
              {(!selectedPlan.mrp_snapshot || selectedPlan.mrp_snapshot.length === 0) ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  尚未执行 MRP 物料净缺口演算，请点击上方「一键核算物料净缺口」。
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                        <th className="px-3 py-2">原料 SKU / 名称</th>
                        <th className="px-3 py-2 text-right">毛需求量</th>
                        <th className="px-3 py-2 text-right">现存量</th>
                        <th className="px-3 py-2 text-right">在途/已请购</th>
                        <th className="px-3 py-2 text-right">安全库存</th>
                        <th className="px-3 py-2 text-right">预计可用</th>
                        <th className="px-3 py-2 text-right">净缺口</th>
                        {canViewCost && <th className="px-3 py-2 text-right">预计采购金额</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedPlan.mrp_snapshot.map((m) => {
                        const hasShortage = m.net_shortage_qty > 0
                        return (
                          <tr key={`${m.item_id}-${m.item_sku}`} className={hasShortage ? 'bg-rose-50/35' : ''}>
                            <td className="px-3 py-2">
                              <div className="font-medium text-slate-900">{m.item_name}</div>
                              <div className="font-mono text-[11px] text-slate-400">{m.item_sku}</div>
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-800">
                              {fmtNum(m.gross_required_qty, 3)} {m.uom}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                              {fmtNum(m.actual_qty, 3)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-sky-700">
                              {fmtNum(m.ordered_qty + m.indented_qty, 3)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-500">
                              {fmtNum(m.safety_stock, 3)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                              {fmtNum(m.projected_qty, 3)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-bold tabular-nums">
                              {hasShortage ? (
                                <span className="rounded bg-rose-100 px-2 py-0.5 text-rose-700">
                                  -{fmtNum(m.net_shortage_qty, 3)}
                                </span>
                              ) : (
                                <span className="rounded bg-emerald-50 px-2 py-0.5 text-emerald-700">0（齐套）</span>
                              )}
                            </td>
                            {canViewCost && (
                              <td className="px-3 py-2 text-right">
                                <CostAmount
                                  value={m.estimated_cost}
                                  canViewCost={canViewCost}
                                  costHidden={selectedPlan.cost_hidden}
                                />
                              </td>
                            )}
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}
      </SlideDrawer>

      {/* Create / Edit MRP Plan Modal */}
      <FormModal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingId ? '编辑主生产计划 (MRP)' : '新建主生产计划 (MRP)'}
        subtitle="录入待排产成品清单与目标数量，系统将按 BOM 展开并比对库存缺口"
        size="xl"
        footer={
          <>
            <button type="button" onClick={() => setEditorOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button type="button" disabled={saving} onClick={() => void savePlan()} className={BTN_PRIMARY}>
              {saving ? '保存中...' : '保存生产计划'}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sm:col-span-2">
              <label className={LABEL_CLS}>计划标题 *</label>
              <input
                type="text"
                value={form.title}
                onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                placeholder="如 12月第4周外贸排产计划"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>计划日期</label>
              <input
                type="date"
                value={form.plan_date}
                onChange={(e) => setForm((f) => ({ ...f, plan_date: e.target.value }))}
                className={INPUT_CLS}
              />
            </div>
            <div className="flex items-end">
              <label className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={form.include_safety_stock !== false}
                  onChange={(e) => setForm((f) => ({ ...f, include_safety_stock: e.target.checked }))}
                  className="h-4 w-4 accent-[#2F567E]"
                />
                核算时计入安全库存
              </label>
            </div>
            <div>
              <label className={LABEL_CLS}>默认原料仓</label>
              <select
                value={form.default_warehouse_id ?? ''}
                onChange={(e) =>
                  setForm((f) => ({ ...f, default_warehouse_id: e.target.value ? Number(e.target.value) : null }))
                }
                className={SELECT_CLS}
              >
                <option value="">全部仓库汇总</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={LABEL_CLS}>默认在制品仓</label>
              <select
                value={form.wip_warehouse_id ?? ''}
                onChange={(e) =>
                  setForm((f) => ({ ...f, wip_warehouse_id: e.target.value ? Number(e.target.value) : null }))
                }
                className={SELECT_CLS}
              >
                <option value="">默认</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={LABEL_CLS}>默认成品仓</label>
              <select
                value={form.fg_warehouse_id ?? ''}
                onChange={(e) =>
                  setForm((f) => ({ ...f, fg_warehouse_id: e.target.value ? Number(e.target.value) : null }))
                }
                className={SELECT_CLS}
              >
                <option value="">默认</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900">成品需求排产行</span>
              <button
                type="button"
                onClick={() =>
                  setForm((prev) => ({
                    ...prev,
                    items: [
                      ...prev.items,
                      {
                        line_no: prev.items.length + 1,
                        trade_order_id: null,
                        trade_order_no: '',
                        item_id: 0,
                        item_sku: '',
                        item_name: '',
                        bom_id: null,
                        planned_qty: 10,
                        uom: '件',
                        warehouse_id: prev.fg_warehouse_id ?? null,
                        notes: '',
                      },
                    ],
                  }))
                }
                className={BTN_SECONDARY}
              >
                <Plus className="h-3.5 w-3.5" />
                添加成品行
              </button>
            </div>

            {form.items.map((row, idx) => (
              <div
                key={idx}
                className="grid gap-2 rounded-lg border border-slate-200/80 bg-slate-50/40 p-2.5 sm:grid-cols-12 sm:items-end"
              >
                <div className="sm:col-span-4">
                  <label className={LABEL_CLS}>选择 BOM（自动带出成品）</label>
                  <select
                    value={row.bom_id ?? ''}
                    onChange={(e) => {
                      const bomId = e.target.value ? Number(e.target.value) : null
                      const found = boms.find((b) => b.id === bomId)
                      updateLine(idx, {
                        bom_id: bomId,
                        item_id: found?.item_id ?? row.item_id,
                        item_sku: found?.item_sku || row.item_sku,
                        item_name: found?.item_name || row.item_name,
                        uom: found?.uom || row.uom,
                      })
                    }}
                    className={SELECT_CLS}
                  >
                    <option value="">选择 BOM...</option>
                    {boms.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.bom_no} · [{b.item_sku}] {b.item_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-3">
                  <label className={LABEL_CLS}>关联外贸单（选填）</label>
                  <select
                    value={row.trade_order_id ?? ''}
                    onChange={(e) => {
                      const id = e.target.value ? Number(e.target.value) : null
                      const found = tradeOrders.find((t) => t.id === id)
                      updateLine(idx, { trade_order_id: id, trade_order_no: found?.order_no || '' })
                    }}
                    className={SELECT_CLS}
                  >
                    <option value="">不关联外贸单</option>
                    {tradeOrders.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.order_no}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className={LABEL_CLS}>排产数量 *</label>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={row.planned_qty}
                    onChange={(e) => updateLine(idx, { planned_qty: Number(e.target.value) || 0 })}
                    className={`${INPUT_CLS} tabular-nums`}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className={LABEL_CLS}>成品 SKU</label>
                  <input
                    type="text"
                    value={row.item_sku}
                    onChange={(e) => {
                      const sku = e.target.value
                      const found = items.find((i) => i.item_code === sku)
                      updateLine(idx, {
                        item_sku: sku,
                        item_id: found?.id ?? row.item_id,
                        item_name: found?.item_name || row.item_name,
                      })
                    }}
                    placeholder="SKU"
                    className={INPUT_CLS}
                  />
                </div>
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
                    aria-label="删除行"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div>
            <label className={LABEL_CLS}>计划备注（选填）</label>
            <textarea
              rows={2}
              value={form.notes || ''}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              className={TEXTAREA_CLS}
            />
          </div>
        </div>
      </FormModal>

      {/* Batch Generate Confirmation Modal */}
      <FormModal
        open={genOpen}
        onClose={() => setGenOpen(false)}
        title="批量下发生产工单与请购单"
        subtitle="根据本计划的成品行与 MRP 缺口分析结果，一次性生成下游执行单据"
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setGenOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button
              type="button"
              disabled={busyAction === 'generate' || (!genCreateWo && !genCreateMr)}
              onClick={() => void handleGenerate()}
              className={BTN_EMERALD}
            >
              {busyAction === 'generate' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Rocket className="h-3.5 w-3.5" />
              )}
              立即批量下发
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 p-3">
            <input
              type="checkbox"
              checked={genCreateWo}
              onChange={(e) => setGenCreateWo(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[#2F567E]"
            />
            <div>
              <div className="font-semibold text-slate-900">为成品排产行批量生成生产工单</div>
              <div className="mt-0.5 text-slate-500">按每行成品 BOM 自动生成生产用料与工序</div>
            </div>
          </label>

          {genCreateWo && (
            <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-amber-200 bg-amber-50/50 px-3 py-2 text-amber-900">
              <input
                type="checkbox"
                checked={genSkipWip}
                onChange={(e) => setGenSkipWip(e.target.checked)}
                className="h-4 w-4 accent-[#2F567E]"
              />
              下发的工单默认启用「一步跳过在制品直接完工」
            </label>
          )}

          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 p-3">
            <input
              type="checkbox"
              checked={genCreateMr}
              onChange={(e) => setGenCreateMr(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[#2F567E]"
            />
            <div>
              <div className="font-semibold text-slate-900">为净缺口大于 0 的原料自动生成采购请购单</div>
              <div className="mt-0.5 text-slate-500">自动汇总所有缺料物料并推送至采购供应链</div>
            </div>
          </label>
        </div>
      </FormModal>
    </div>
  )
}
