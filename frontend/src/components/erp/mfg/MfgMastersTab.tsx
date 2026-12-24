'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Cog,
  Cpu,
  PencilLine,
  Plus,
  Route,
  Trash2,
} from 'lucide-react'
import { mfgApi, qcApi } from '@/lib/erp/mfgQcApi'
import type {
  ErpOperation,
  ErpOperationInput,
  ErpQcTemplate,
  ErpRouting,
  ErpRoutingInput,
  ErpRoutingStepInput,
  ErpWorkstation,
  ErpWorkstationInput,
  LookupWarehouseOption,
  WorkstationStatus,
} from '@/types/erpMfgQc'
import {
  BTN_DANGER,
  BTN_PRIMARY,
  BTN_SECONDARY,
  CostAmount,
  EmptyBox,
  fmtMins,
  fmtNum,
  FormModal,
  InlineBanner,
  INPUT_CLS,
  LABEL_CLS,
  SELECT_CLS,
  TEXTAREA_CLS,
  WORKSTATION_STATUS_LABELS,
} from './mfgShared'

export interface MfgMastersTabProps {
  search: string
  warehouses: LookupWarehouseOption[]
  canCreate: boolean
  canWrite: boolean
  canDelete: boolean
  canViewCost: boolean
  readOnly: boolean
  onChanged?: () => void
}

type MasterSubTab = 'workstations' | 'operations' | 'routings'

export function MfgMastersTab({
  search,
  warehouses,
  canCreate,
  canWrite,
  canDelete,
  canViewCost,
  readOnly,
  onChanged,
}: MfgMastersTabProps) {
  const [subTab, setSubTab] = useState<MasterSubTab>('workstations')
  const [workstations, setWorkstations] = useState<ErpWorkstation[]>([])
  const [operations, setOperations] = useState<ErpOperation[]>([])
  const [routings, setRoutings] = useState<ErpRouting[]>([])
  const [qcTemplates, setQcTemplates] = useState<ErpQcTemplate[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)

  // Workstation modal state
  const [wsModalOpen, setWsModalOpen] = useState(false)
  const [editingWsId, setEditingWsId] = useState<number | null>(null)
  const [wsForm, setWsForm] = useState<ErpWorkstationInput>({
    code: '',
    name: '',
    warehouse_id: null,
    electricity_rate: 0,
    labor_rate: 0,
    overhead_rate: 0,
    capacity_per_day: 8,
    status: 'active',
    notes: '',
  })

  // Operation modal state
  const [opModalOpen, setOpModalOpen] = useState(false)
  const [editingOpId, setEditingOpId] = useState<number | null>(null)
  const [opForm, setOpForm] = useState<ErpOperationInput>({
    code: '',
    name: '',
    default_workstation_id: null,
    default_time_mins: 30,
    qc_template_id: null,
    sop_instructions: '',
    enabled: true,
  })

  // Routing modal state
  const [rtModalOpen, setRtModalOpen] = useState(false)
  const [editingRtId, setEditingRtId] = useState<number | null>(null)
  const [rtForm, setRtForm] = useState<ErpRoutingInput>({
    code: '',
    name: '',
    description: '',
    enabled: true,
    steps: [],
  })

  const loadAll = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [wsRes, opRes, rtRes, tplRes] = await Promise.all([
        mfgApi.listWorkstations({ search: search || undefined }),
        mfgApi.listOperations({ search: search || undefined }),
        mfgApi.listRoutings({ search: search || undefined }),
        qcApi.listTemplates().catch(() => ({ code: -1, message: '', data: [] as ErpQcTemplate[] })),
      ])
      if (wsRes.code === 0 && Array.isArray(wsRes.data)) setWorkstations(wsRes.data)
      if (opRes.code === 0 && Array.isArray(opRes.data)) setOperations(opRes.data)
      if (rtRes.code === 0 && Array.isArray(rtRes.data)) setRoutings(rtRes.data)
      if (tplRes.code === 0 && Array.isArray(tplRes.data)) setQcTemplates(tplRes.data)
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载工站与工艺基础资料失败')
    } finally {
      setLoading(false)
    }
  }, [search])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const warehouseName = (id?: number | null) => {
    if (!id) return '-'
    return warehouses.find((w) => w.id === id)?.name || `仓库 #${id}`
  }

  /* ---------------- Workstation Handlers ---------------- */
  const openWsModal = (ws?: ErpWorkstation) => {
    if (ws) {
      setEditingWsId(ws.id)
      setWsForm({
        code: ws.code,
        name: ws.name,
        warehouse_id: ws.warehouse_id ?? null,
        electricity_rate: ws.electricity_rate,
        labor_rate: ws.labor_rate,
        overhead_rate: ws.overhead_rate,
        capacity_per_day: ws.capacity_per_day,
        status: ws.status,
        notes: ws.notes || '',
      })
    } else {
      setEditingWsId(null)
      setWsForm({
        code: '',
        name: '',
        warehouse_id: null,
        electricity_rate: 15,
        labor_rate: 60,
        overhead_rate: 25,
        capacity_per_day: 8,
        status: 'active',
        notes: '',
      })
    }
    setWsModalOpen(true)
  }

  const saveWorkstation = async () => {
    if (!wsForm.code.trim() || !wsForm.name.trim()) {
      setError('请填写工作中心编码与名称')
      return
    }
    setSaving(true)
    setError('')
    try {
      const payload: ErpWorkstationInput = {
        ...wsForm,
        code: wsForm.code.trim(),
        name: wsForm.name.trim(),
        hourly_rate:
          Number(wsForm.electricity_rate || 0) +
          Number(wsForm.labor_rate || 0) +
          Number(wsForm.overhead_rate || 0),
      }
      const res = editingWsId
        ? await mfgApi.updateWorkstation(editingWsId, payload)
        : await mfgApi.createWorkstation(payload)
      if (res.code !== 0) {
        setError(res.message || '保存工作中心失败')
        return
      }
      setWsModalOpen(false)
      setNotice(editingWsId ? '工作中心已更新' : '工作中心已创建')
      await loadAll()
      onChanged?.()
    } finally {
      setSaving(false)
    }
  }

  const deleteWorkstation = async (ws: ErpWorkstation) => {
    if (!window.confirm(`确认删除工作中心「${ws.name}」？`)) return
    const res = await mfgApi.deleteWorkstation(ws.id)
    if (res.code !== 0) {
      setError(res.message || '删除工作中心失败')
      return
    }
    setNotice(`已删除工作中心「${ws.name}」`)
    await loadAll()
    onChanged?.()
  }

  /* ---------------- Operation Handlers ---------------- */
  const openOpModal = (op?: ErpOperation) => {
    if (op) {
      setEditingOpId(op.id)
      setOpForm({
        code: op.code,
        name: op.name,
        default_workstation_id: op.default_workstation_id ?? null,
        default_time_mins: op.default_time_mins,
        qc_template_id: op.qc_template_id ?? null,
        sop_instructions: op.sop_instructions || '',
        enabled: op.enabled,
      })
    } else {
      setEditingOpId(null)
      setOpForm({
        code: '',
        name: '',
        default_workstation_id: workstations[0]?.id ?? null,
        default_time_mins: 30,
        qc_template_id: null,
        sop_instructions: '',
        enabled: true,
      })
    }
    setOpModalOpen(true)
  }

  const saveOperation = async () => {
    if (!opForm.code.trim() || !opForm.name.trim()) {
      setError('请填写标准工序编码与名称')
      return
    }
    setSaving(true)
    setError('')
    try {
      const payload: ErpOperationInput = {
        ...opForm,
        code: opForm.code.trim(),
        name: opForm.name.trim(),
      }
      const res = editingOpId
        ? await mfgApi.updateOperation(editingOpId, payload)
        : await mfgApi.createOperation(payload)
      if (res.code !== 0) {
        setError(res.message || '保存标准工序失败')
        return
      }
      setOpModalOpen(false)
      setNotice(editingOpId ? '标准工序已更新' : '标准工序已创建')
      await loadAll()
      onChanged?.()
    } finally {
      setSaving(false)
    }
  }

  const deleteOperation = async (op: ErpOperation) => {
    if (!window.confirm(`确认删除标准工序「${op.name}」？`)) return
    const res = await mfgApi.deleteOperation(op.id)
    if (res.code !== 0) {
      setError(res.message || '删除标准工序失败')
      return
    }
    setNotice(`已删除标准工序「${op.name}」`)
    await loadAll()
    onChanged?.()
  }

  /* ---------------- Routing Handlers ---------------- */
  const openRtModal = (rt?: ErpRouting) => {
    if (rt) {
      setEditingRtId(rt.id)
      setRtForm({
        code: rt.code,
        name: rt.name,
        description: rt.description || '',
        enabled: rt.enabled,
        steps: (rt.steps || []).map((s, idx) => ({
          seq: idx + 1,
          operation_id: s.operation_id,
          workstation_id: s.workstation_id ?? null,
          time_mins: s.time_mins,
          notes: s.notes || '',
        })),
      })
    } else {
      setEditingRtId(null)
      const firstOp = operations[0]
      setRtForm({
        code: '',
        name: '',
        description: '',
        enabled: true,
        steps: firstOp
          ? [
              {
                seq: 1,
                operation_id: firstOp.id,
                workstation_id: firstOp.default_workstation_id ?? null,
                time_mins: firstOp.default_time_mins || 30,
                notes: '',
              },
            ]
          : [],
      })
    }
    setRtModalOpen(true)
  }

  const addRoutingStep = () => {
    const defaultOp = operations[0]
    if (!defaultOp) {
      setError('请先创建至少 1 条标准工序，再配置工艺路线步骤')
      return
    }
    setRtForm((prev) => ({
      ...prev,
      steps: [
        ...prev.steps,
        {
          seq: prev.steps.length + 1,
          operation_id: defaultOp.id,
          workstation_id: defaultOp.default_workstation_id ?? null,
          time_mins: defaultOp.default_time_mins || 30,
          notes: '',
        },
      ],
    }))
  }

  const moveRoutingStep = (index: number, delta: -1 | 1) => {
    setRtForm((prev) => {
      const next = [...prev.steps]
      const target = index + delta
      if (target < 0 || target >= next.length) return prev
      const [moved] = next.splice(index, 1)
      next.splice(target, 0, moved)
      return { ...prev, steps: next.map((s, idx) => ({ ...s, seq: idx + 1 })) }
    })
  }

  const updateRoutingStep = (index: number, patch: Partial<ErpRoutingStepInput>) => {
    setRtForm((prev) => ({
      ...prev,
      steps: prev.steps.map((s, idx) => (idx === index ? { ...s, ...patch } : s)),
    }))
  }

  const saveRouting = async () => {
    if (!rtForm.code.trim() || !rtForm.name.trim()) {
      setError('请填写工艺路线编码与名称')
      return
    }
    setSaving(true)
    setError('')
    try {
      const payload: ErpRoutingInput = {
        ...rtForm,
        code: rtForm.code.trim(),
        name: rtForm.name.trim(),
        steps: rtForm.steps.map((s, idx) => ({ ...s, seq: idx + 1 })),
      }
      const res = editingRtId
        ? await mfgApi.updateRouting(editingRtId, payload)
        : await mfgApi.createRouting(payload)
      if (res.code !== 0) {
        setError(res.message || '保存工艺路线失败')
        return
      }
      setRtModalOpen(false)
      setNotice(editingRtId ? '工艺路线已更新' : '工艺路线已创建')
      await loadAll()
      onChanged?.()
    } finally {
      setSaving(false)
    }
  }

  const deleteRouting = async (rt: ErpRouting) => {
    if (!window.confirm(`确认删除工艺路线「${rt.name}」？`)) return
    const res = await mfgApi.deleteRouting(rt.id)
    if (res.code !== 0) {
      setError(res.message || '删除工艺路线失败')
      return
    }
    setNotice(`已删除工艺路线「${rt.name}」`)
    await loadAll()
    onChanged?.()
  }

  const computedHourlyRate =
    Number(wsForm.electricity_rate || 0) +
    Number(wsForm.labor_rate || 0) +
    Number(wsForm.overhead_rate || 0)

  const canMutateCreate = canCreate && !readOnly
  const canMutateWrite = canWrite && !readOnly
  const canMutateDelete = canDelete && !readOnly

  return (
    <div className="space-y-3.5">
      {error && <InlineBanner tone="error" message={error} onClose={() => setError('')} />}
      {notice && <InlineBanner tone="success" message={notice} onClose={() => setNotice('')} />}

      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1">
          {(
            [
              { id: 'workstations', label: `工作中心 (${workstations.length})`, icon: Cpu },
              { id: 'operations', label: `标准工序 (${operations.length})`, icon: Cog },
              { id: 'routings', label: `工艺路线 (${routings.length})`, icon: Route },
            ] as const
          ).map((item) => {
            const Icon = item.icon
            const active = subTab === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSubTab(item.id)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition ${
                  active
                    ? 'bg-[#2F567E] text-white shadow-2xs'
                    : 'text-slate-600 hover:bg-white hover:text-slate-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            )
          })}
        </div>

        {canMutateCreate && (
          <button
            type="button"
            onClick={() => {
              if (subTab === 'workstations') openWsModal()
              else if (subTab === 'operations') openOpModal()
              else openRtModal()
            }}
            className={BTN_PRIMARY}
          >
            <Plus className="h-3.5 w-3.5" />
            {subTab === 'workstations'
              ? '新建工作中心'
              : subTab === 'operations'
                ? '新建标准工序'
                : '新建工艺路线'}
          </button>
        )}
      </div>

      {/* Workstations */}
      {subTab === 'workstations' && (
        <>
          {!loading && workstations.length === 0 ? (
            <EmptyBox
              title="暂无工作中心（工站）"
              description="配置车间机台或班组的小时费率（电费+人工+制造费用）与日产能，BOM 与工序报工将自动归集加工成本。"
              action={
                canMutateCreate && (
                  <button type="button" onClick={() => openWsModal()} className={BTN_PRIMARY}>
                    <Plus className="h-3.5 w-3.5" />
                    新建工作中心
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
                      <th className="px-4 py-3">工站编码 / 名称</th>
                      <th className="px-3 py-3">状态</th>
                      <th className="px-3 py-3">关联仓库</th>
                      <th className="px-3 py-3 text-right">日产能 (小时)</th>
                      {canViewCost && <th className="px-3 py-3 text-right">电费/时</th>}
                      {canViewCost && <th className="px-3 py-3 text-right">人工/时</th>}
                      {canViewCost && <th className="px-3 py-3 text-right">制造费/时</th>}
                      {canViewCost && <th className="px-3 py-3 text-right">综合小时费率</th>}
                      <th className="px-4 py-3 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {workstations.map((ws) => {
                      const st = WORKSTATION_STATUS_LABELS[ws.status] || WORKSTATION_STATUS_LABELS.active
                      return (
                        <tr key={ws.id} className="hover:bg-slate-50/60">
                          <td className="px-4 py-3">
                            <div className="font-semibold text-slate-900">{ws.name}</div>
                            <div className="font-mono text-[11px] text-slate-400">{ws.code}</div>
                          </td>
                          <td className="px-3 py-3">
                            <span className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-medium ${st.cls}`}>
                              {st.label}
                            </span>
                          </td>
                          <td className="px-3 py-3 text-slate-600">{warehouseName(ws.warehouse_id)}</td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">
                            {fmtNum(ws.capacity_per_day, 1)} h/天
                          </td>
                          {canViewCost && (
                            <td className="px-3 py-3 text-right">
                              <CostAmount value={ws.electricity_rate} canViewCost={canViewCost} costHidden={ws.cost_hidden} />
                            </td>
                          )}
                          {canViewCost && (
                            <td className="px-3 py-3 text-right">
                              <CostAmount value={ws.labor_rate} canViewCost={canViewCost} costHidden={ws.cost_hidden} />
                            </td>
                          )}
                          {canViewCost && (
                            <td className="px-3 py-3 text-right">
                              <CostAmount value={ws.overhead_rate} canViewCost={canViewCost} costHidden={ws.cost_hidden} />
                            </td>
                          )}
                          {canViewCost && (
                            <td className="px-3 py-3 text-right font-semibold text-[#2F567E]">
                              <CostAmount value={ws.hourly_rate} canViewCost={canViewCost} costHidden={ws.cost_hidden} />
                            </td>
                          )}
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              {canMutateWrite && (
                                <button
                                  type="button"
                                  onClick={() => openWsModal(ws)}
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-[#2F567E]"
                                  title="编辑"
                                >
                                  <PencilLine className="h-3.5 w-3.5" />
                                </button>
                              )}
                              {canMutateDelete && (
                                <button
                                  type="button"
                                  onClick={() => void deleteWorkstation(ws)}
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                  title="删除"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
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
                {workstations.map((ws) => {
                  const st = WORKSTATION_STATUS_LABELS[ws.status] || WORKSTATION_STATUS_LABELS.active
                  return (
                    <div key={ws.id} className="space-y-2 p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold text-slate-900">{ws.name}</div>
                          <div className="font-mono text-xs text-slate-400">{ws.code}</div>
                        </div>
                        <span className={`inline-flex shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium ${st.cls}`}>
                          {st.label}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-2.5 text-xs">
                        <div>
                          <span className="text-slate-400">日产能：</span>
                          <span className="font-mono font-medium text-slate-700">{fmtNum(ws.capacity_per_day, 1)} h</span>
                        </div>
                        {canViewCost && (
                          <div>
                            <span className="text-slate-400">综合费率：</span>
                            <CostAmount value={ws.hourly_rate} canViewCost={canViewCost} costHidden={ws.cost_hidden} className="font-semibold text-[#2F567E]" />
                          </div>
                        )}
                      </div>
                      {(canMutateWrite || canMutateDelete) && (
                        <div className="flex justify-end gap-2">
                          {canMutateWrite && (
                            <button type="button" onClick={() => openWsModal(ws)} className={BTN_SECONDARY}>
                              编辑
                            </button>
                          )}
                          {canMutateDelete && (
                            <button type="button" onClick={() => void deleteWorkstation(ws)} className={BTN_DANGER}>
                              删除
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </>
      )}

      {/* Operations */}
      {subTab === 'operations' && (
        <>
          {!loading && operations.length === 0 ? (
            <EmptyBox
              title="暂无标准工序"
              description="维护车间标准作业工序、默认工作中心、标准耗时与作业指导书 (SOP)。"
              action={
                canMutateCreate && (
                  <button type="button" onClick={() => openOpModal()} className={BTN_PRIMARY}>
                    <Plus className="h-3.5 w-3.5" />
                    新建标准工序
                  </button>
                )
              }
            />
          ) : (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {operations.map((op) => (
                <div
                  key={op.id}
                  className="flex flex-col justify-between rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-slate-900">{op.name}</div>
                        <div className="font-mono text-xs text-slate-400">{op.code}</div>
                      </div>
                      <span
                        className={`inline-flex shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                          op.enabled
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-slate-200 bg-slate-100 text-slate-500'
                        }`}
                      >
                        {op.enabled ? '启用中' : '已停用'}
                      </span>
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg bg-slate-50/80 p-2.5 text-xs">
                      <div className="min-w-0">
                        <div className="text-[11px] text-slate-400">默认工作中心</div>
                        <div className="truncate font-medium text-slate-700">
                          {op.default_workstation_name || '未指定'}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-400">标准耗时</div>
                        <div className="font-mono font-medium text-slate-700">{fmtMins(op.default_time_mins)}</div>
                      </div>
                      {canViewCost && (
                        <div className="col-span-2 border-t border-slate-200/70 pt-1.5">
                          <span className="text-[11px] text-slate-400">工站参考费率：</span>
                          <CostAmount
                            value={op.default_hourly_rate}
                            canViewCost={canViewCost}
                            costHidden={op.cost_hidden}
                            className="font-semibold text-[#2F567E]"
                          />
                          <span className="text-[11px] text-slate-400"> / 小时</span>
                        </div>
                      )}
                    </div>

                    {op.sop_instructions && (
                      <p className="mt-2.5 line-clamp-2 text-xs leading-5 text-slate-500">
                        作业指引：{op.sop_instructions}
                      </p>
                    )}
                  </div>

                  {(canMutateWrite || canMutateDelete) && (
                    <div className="mt-3 flex justify-end gap-2 border-t border-slate-100 pt-2.5">
                      {canMutateWrite && (
                        <button type="button" onClick={() => openOpModal(op)} className={BTN_SECONDARY}>
                          <PencilLine className="h-3.5 w-3.5" />
                          编辑
                        </button>
                      )}
                      {canMutateDelete && (
                        <button type="button" onClick={() => void deleteOperation(op)} className={BTN_DANGER}>
                          <Trash2 className="h-3.5 w-3.5" />
                          删除
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* Routings */}
      {subTab === 'routings' && (
        <>
          {!loading && routings.length === 0 ? (
            <EmptyBox
              title="暂无工艺路线"
              description="将多道标准工序编排为可复用工艺路线，新建 BOM 时可一键导入全部工序。"
              action={
                canMutateCreate && (
                  <button type="button" onClick={() => openRtModal()} className={BTN_PRIMARY}>
                    <Plus className="h-3.5 w-3.5" />
                    新建工艺路线
                  </button>
                )
              }
            />
          ) : (
            <div className="space-y-3">
              {routings.map((rt) => (
                <div
                  key={rt.id}
                  className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-slate-900">{rt.name}</h3>
                        <span className="font-mono text-xs text-slate-400">{rt.code}</span>
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                            rt.enabled
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-slate-200 bg-slate-100 text-slate-500'
                          }`}
                        >
                          {rt.enabled ? '已启用' : '已停用'}
                        </span>
                      </div>
                      {rt.description && <p className="mt-1 text-xs text-slate-500">{rt.description}</p>}
                    </div>
                    {(canMutateWrite || canMutateDelete) && (
                      <div className="flex items-center gap-2">
                        {canMutateWrite && (
                          <button type="button" onClick={() => openRtModal(rt)} className={BTN_SECONDARY}>
                            <PencilLine className="h-3.5 w-3.5" />
                            编辑路线
                          </button>
                        )}
                        {canMutateDelete && (
                          <button type="button" onClick={() => void deleteRouting(rt)} className={BTN_DANGER}>
                            <Trash2 className="h-3.5 w-3.5" />
                            删除
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Ordered Step Flow */}
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {(rt.steps || []).map((step, idx) => (
                      <div
                        key={step.id || idx}
                        className="flex items-center gap-2 rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs"
                      >
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#2F567E] text-[10px] font-bold text-white">
                          {step.seq || idx + 1}
                        </span>
                        <div>
                          <div className="font-semibold text-slate-800">
                            {step.operation_name || `工序 #${step.operation_id}`}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {step.workstation_name || '默认工站'} · {fmtMins(step.time_mins)}
                            {canViewCost && !rt.cost_hidden && step.hourly_rate ? (
                              <span> · ¥{fmtNum(step.hourly_rate)}/时</span>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* Workstation Modal */}
      <FormModal
        open={wsModalOpen}
        onClose={() => setWsModalOpen(false)}
        title={editingWsId ? '编辑工作中心' : '新建工作中心'}
        subtitle="设置机台/班组产能与小时费率构成（综合费率 = 电费 + 人工 + 制造费用）"
        size="md"
        footer={
          <>
            <button type="button" onClick={() => setWsModalOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button type="button" disabled={saving} onClick={() => void saveWorkstation()} className={BTN_PRIMARY}>
              {saving ? '保存中...' : '保存工作中心'}
            </button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className={LABEL_CLS}>
              工作中心编码 <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={wsForm.code}
              onChange={(e) => setWsForm((f) => ({ ...f, code: e.target.value }))}
              placeholder="如 WS-ASM-01"
              className={INPUT_CLS}
            />
          </div>
          <div>
            <label className={LABEL_CLS}>
              工作中心名称 <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={wsForm.name}
              onChange={(e) => setWsForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="如 总装一线"
              className={INPUT_CLS}
            />
          </div>
          <div>
            <label className={LABEL_CLS}>运行状态</label>
            <select
              value={wsForm.status || 'active'}
              onChange={(e) => setWsForm((f) => ({ ...f, status: e.target.value as WorkstationStatus }))}
              className={SELECT_CLS}
            >
              <option value="active">运行中</option>
              <option value="idle">空闲待命</option>
              <option value="maintenance">检修保养</option>
              <option value="disabled">已停用</option>
            </select>
          </div>
          <div>
            <label className={LABEL_CLS}>日有效产能（小时/天）</label>
            <input
              type="number"
              step="0.5"
              min="0"
              value={wsForm.capacity_per_day}
              onChange={(e) => setWsForm((f) => ({ ...f, capacity_per_day: Number(e.target.value) || 0 }))}
              className={`${INPUT_CLS} tabular-nums`}
            />
          </div>
          <div className="sm:col-span-2">
            <label className={LABEL_CLS}>所属车间仓库（选填）</label>
            <select
              value={wsForm.warehouse_id ?? ''}
              onChange={(e) =>
                setWsForm((f) => ({ ...f, warehouse_id: e.target.value ? Number(e.target.value) : null }))
              }
              className={SELECT_CLS}
            >
              <option value="">不绑定特定仓库</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>

          {canViewCost && (
            <>
              <div>
                <label className={LABEL_CLS}>电费/能耗费率（元/时）</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={wsForm.electricity_rate}
                  onChange={(e) => setWsForm((f) => ({ ...f, electricity_rate: Number(e.target.value) || 0 }))}
                  className={`${INPUT_CLS} tabular-nums`}
                />
              </div>
              <div>
                <label className={LABEL_CLS}>人工费率（元/时）</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={wsForm.labor_rate}
                  onChange={(e) => setWsForm((f) => ({ ...f, labor_rate: Number(e.target.value) || 0 }))}
                  className={`${INPUT_CLS} tabular-nums`}
                />
              </div>
              <div>
                <label className={LABEL_CLS}>折旧与制造费用（元/时）</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={wsForm.overhead_rate}
                  onChange={(e) => setWsForm((f) => ({ ...f, overhead_rate: Number(e.target.value) || 0 }))}
                  className={`${INPUT_CLS} tabular-nums`}
                />
              </div>
              <div className="flex flex-col justify-end">
                <div className="rounded-lg border border-[#2F567E]/25 bg-[#2F567E]/[0.06] px-3 py-2 text-xs">
                  <span className="text-slate-500">自动汇总综合小时费率：</span>
                  <span className="font-mono text-sm font-bold text-[#2F567E]">
                    ¥{fmtNum(computedHourlyRate, 2)} / 时
                  </span>
                </div>
              </div>
            </>
          )}

          <div className="sm:col-span-2">
            <label className={LABEL_CLS}>备注说明（选填）</label>
            <textarea
              rows={2}
              value={wsForm.notes || ''}
              onChange={(e) => setWsForm((f) => ({ ...f, notes: e.target.value }))}
              placeholder="可填写班次、机台规格或保养说明"
              className={TEXTAREA_CLS}
            />
          </div>
        </div>
      </FormModal>

      {/* Operation Modal */}
      <FormModal
        open={opModalOpen}
        onClose={() => setOpModalOpen(false)}
        title={editingOpId ? '编辑标准工序' : '新建标准工序'}
        subtitle="定义标准工艺步骤、默认工站与标准加工耗时"
        size="md"
        footer={
          <>
            <button type="button" onClick={() => setOpModalOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button type="button" disabled={saving} onClick={() => void saveOperation()} className={BTN_PRIMARY}>
              {saving ? '保存中...' : '保存标准工序'}
            </button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className={LABEL_CLS}>
              工序编码 <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={opForm.code}
              onChange={(e) => setOpForm((f) => ({ ...f, code: e.target.value }))}
              placeholder="如 OP-SMT-01"
              className={INPUT_CLS}
            />
          </div>
          <div>
            <label className={LABEL_CLS}>
              工序名称 <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={opForm.name}
              onChange={(e) => setOpForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="如 贴片焊接 / 成品老化测试"
              className={INPUT_CLS}
            />
          </div>
          <div>
            <label className={LABEL_CLS}>默认工作中心</label>
            <select
              value={opForm.default_workstation_id ?? ''}
              onChange={(e) =>
                setOpForm((f) => ({
                  ...f,
                  default_workstation_id: e.target.value ? Number(e.target.value) : null,
                }))
              }
              className={SELECT_CLS}
            >
              <option value="">请选择工作中心</option>
              {workstations.map((w) => (
                <option key={w.id} value={w.id}>
                  [{w.code}] {w.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={LABEL_CLS}>标准耗时（分钟/批）</label>
            <input
              type="number"
              step="1"
              min="0"
              value={opForm.default_time_mins}
              onChange={(e) => setOpForm((f) => ({ ...f, default_time_mins: Number(e.target.value) || 0 }))}
              className={`${INPUT_CLS} tabular-nums`}
            />
          </div>
          <div>
            <label className={LABEL_CLS}>关联过程质检模板（选填）</label>
            <select
              value={opForm.qc_template_id ?? ''}
              onChange={(e) =>
                setOpForm((f) => ({ ...f, qc_template_id: e.target.value ? Number(e.target.value) : null }))
              }
              className={SELECT_CLS}
            >
              <option value="">不关联质检模板</option>
              {qcTemplates.map((t) => (
                <option key={t.id} value={t.id}>
                  [{t.code}] {t.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-end">
            <label className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={opForm.enabled !== false}
                onChange={(e) => setOpForm((f) => ({ ...f, enabled: e.target.checked }))}
                className="h-4 w-4 accent-[#2F567E]"
              />
              启用该标准工序
            </label>
          </div>
          <div className="sm:col-span-2">
            <label className={LABEL_CLS}>作业指导书 (SOP)（选填）</label>
            <textarea
              rows={3}
              value={opForm.sop_instructions || ''}
              onChange={(e) => setOpForm((f) => ({ ...f, sop_instructions: e.target.value }))}
              placeholder="填写关键工艺参数、防呆要点或检验要求"
              className={TEXTAREA_CLS}
            />
          </div>
        </div>
      </FormModal>

      {/* Routing Modal */}
      <FormModal
        open={rtModalOpen}
        onClose={() => setRtModalOpen(false)}
        title={editingRtId ? '编辑工艺路线' : '新建工艺路线'}
        subtitle="按生产先后顺序编排标准工序，供 BOM 与工单直接引用"
        size="lg"
        footer={
          <>
            <button type="button" onClick={() => setRtModalOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button type="button" disabled={saving} onClick={() => void saveRouting()} className={BTN_PRIMARY}>
              {saving ? '保存中...' : '保存工艺路线'}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={LABEL_CLS}>
                工艺路线编码 <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={rtForm.code}
                onChange={(e) => setRtForm((f) => ({ ...f, code: e.target.value }))}
                placeholder="如 RT-STD-01"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>
                工艺路线名称 <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={rtForm.name}
                onChange={(e) => setRtForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="如 标准整机组装包装路线"
                className={INPUT_CLS}
              />
            </div>
            <div className="sm:col-span-2">
              <label className={LABEL_CLS}>路线说明（选填）</label>
              <input
                type="text"
                value={rtForm.description || ''}
                onChange={(e) => setRtForm((f) => ({ ...f, description: e.target.value }))}
                placeholder="适用产品系列与工艺说明"
                className={INPUT_CLS}
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">工序执行顺序</span>
              <button type="button" onClick={addRoutingStep} className={BTN_SECONDARY}>
                <Plus className="h-3.5 w-3.5" />
                添加工序步骤
              </button>
            </div>
            {rtForm.steps.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-400">
                点击「添加工序步骤」编排工艺路线
              </div>
            ) : (
              <div className="space-y-2">
                {rtForm.steps.map((step, idx) => (
                  <div
                    key={idx}
                    className="grid gap-2 rounded-lg border border-slate-200/80 bg-slate-50/50 p-2.5 sm:grid-cols-12 sm:items-end"
                  >
                    <div className="sm:col-span-4">
                      <label className={LABEL_CLS}>第 {idx + 1} 步 · 标准工序</label>
                      <select
                        value={step.operation_id}
                        onChange={(e) => {
                          const opId = Number(e.target.value)
                          const op = operations.find((o) => o.id === opId)
                          updateRoutingStep(idx, {
                            operation_id: opId,
                            workstation_id: op?.default_workstation_id ?? step.workstation_id,
                            time_mins: op?.default_time_mins ?? step.time_mins,
                          })
                        }}
                        className={SELECT_CLS}
                      >
                        {operations.map((op) => (
                          <option key={op.id} value={op.id}>
                            [{op.code}] {op.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-3">
                      <label className={LABEL_CLS}>工作中心</label>
                      <select
                        value={step.workstation_id ?? ''}
                        onChange={(e) =>
                          updateRoutingStep(idx, {
                            workstation_id: e.target.value ? Number(e.target.value) : null,
                          })
                        }
                        className={SELECT_CLS}
                      >
                        <option value="">默认工站</option>
                        {workstations.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className={LABEL_CLS}>耗时(分)</label>
                      <input
                        type="number"
                        min="0"
                        value={step.time_mins}
                        onChange={(e) => updateRoutingStep(idx, { time_mins: Number(e.target.value) || 0 })}
                        className={`${INPUT_CLS} tabular-nums`}
                      />
                    </div>
                    <div className="flex items-center justify-end gap-1 sm:col-span-3">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveRoutingStep(idx, -1)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 disabled:opacity-40"
                        aria-label="上移"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === rtForm.steps.length - 1}
                        onClick={() => moveRoutingStep(idx, 1)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 disabled:opacity-40"
                        aria-label="下移"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setRtForm((prev) => ({
                            ...prev,
                            steps: prev.steps
                              .filter((_, i) => i !== idx)
                              .map((s, i) => ({ ...s, seq: i + 1 })),
                          }))
                        }
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100"
                        aria-label="删除步骤"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </FormModal>
    </div>
  )
}
