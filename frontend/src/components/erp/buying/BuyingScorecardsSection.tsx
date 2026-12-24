'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Award,
  Ban,
  Calculator,
  CheckCircle2,
  Edit3,
  History,
  Loader2,
  Plus,
  ShieldAlert,
} from 'lucide-react'
import { buyingApi } from '@/lib/erp/crmBuyingApi'
import type {
  ErpBuyingDashboard,
  ErpScorecardPeriodType,
  ErpSupplierGovernance,
  ErpSupplierGrade,
  ErpSupplierScorecard,
  ErpSupplierScorecardInput,
} from '@/types/erpCrmBuying'
import {
  DialogModal,
  GRADE_META,
  INPUT_CLS,
  PERIOD_TYPE_MAP,
  PaginationBar,
  ScorecardGradeBadge,
  SlideDrawer,
  TEXTAREA_CLS,
  addDaysISODate,
  formatDate,
  formatDateTime,
  todayISODate,
  type ToastNotice,
} from './buyingShared'

interface BuyingScorecardsSectionProps {
  search: string
  suppliers: ErpSupplierGovernance[]
  dashboard: ErpBuyingDashboard | null
  canCreate: boolean
  canWrite: boolean
  readOnly: boolean
  onChanged: () => void
  onToast: (toast: ToastNotice) => void
}

const GRADES: ErpSupplierGrade[] = ['A', 'B', 'C', 'D']

export function BuyingScorecardsSection({
  search,
  suppliers,
  dashboard,
  canCreate,
  canWrite,
  readOnly,
  onChanged,
  onToast,
}: BuyingScorecardsSectionProps) {
  const [list, setList] = useState<ErpSupplierScorecard[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [gradeFilter, setGradeFilter] = useState<string>('')
  const [loading, setLoading] = useState(true)

  // Period Detail Drawer
  const [selectedSc, setSelectedSc] = useState<ErpSupplierScorecard | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  // Recalculate Current Period Modal
  const [recalcOpen, setRecalcOpen] = useState(false)
  const [recalcSupplierId, setRecalcSupplierId] = useState('')
  const [recalcStart, setRecalcStart] = useState(addDaysISODate(-30))
  const [recalcEnd, setRecalcEnd] = useState(todayISODate())
  const [recalculating, setRecalculating] = useState(false)

  // Configure / Add Scorecard Modal
  const [configOpen, setConfigOpen] = useState(false)
  const [editingSc, setEditingSc] = useState<ErpSupplierScorecard | null>(null)
  const [cfgSupplierId, setCfgSupplierId] = useState('')
  const [cfgPeriodType, setCfgPeriodType] = useState<ErpScorecardPeriodType>('monthly')
  const [cfgWOnTime, setCfgWOnTime] = useState('40')
  const [cfgWQuality, setCfgWQuality] = useState('40')
  const [cfgWResponse, setCfgWResponse] = useState('20')
  const [cfgNotes, setCfgNotes] = useState('')
  const [savingCfg, setSavingCfg] = useState(false)

  const loadList = useCallback(async () => {
    setLoading(true)
    try {
      const res = await buyingApi.listSupplierScorecards({
        search: search.trim() || undefined,
        grade: gradeFilter || undefined,
        page,
        size: 20,
      })
      if (res.code === 0 && res.data) {
        setList(Array.isArray(res.data.list) ? res.data.list : [])
        setTotal(res.data.total || 0)
      } else {
        onToast({ tone: 'error', message: res.message || '加载供应商评分卡失败' })
      }
    } finally {
      setLoading(false)
    }
  }, [gradeFilter, onToast, page, search])

  useEffect(() => {
    setPage(1)
  }, [search, gradeFilter])

  useEffect(() => {
    void loadList()
  }, [loadList])

  const openDetail = async (supplierId: number) => {
    setDetailLoading(true)
    try {
      const res = await buyingApi.getSupplierScorecard(supplierId)
      if (res.code === 0 && res.data) {
        setSelectedSc(res.data)
      } else {
        onToast({ tone: 'error', message: res.message || '加载供应商评估周期明细失败' })
      }
    } finally {
      setDetailLoading(false)
    }
  }

  const openConfigModal = (sc?: ErpSupplierScorecard) => {
    if (sc) {
      setEditingSc(sc)
      setCfgSupplierId(String(sc.supplier_id))
      setCfgPeriodType(sc.period_type || 'monthly')
      setCfgWOnTime(String(sc.weight_on_time || 40))
      setCfgWQuality(String(sc.weight_quality || 40))
      setCfgWResponse(String(sc.weight_response || 20))
      setCfgNotes(sc.notes || '')
    } else {
      setEditingSc(null)
      setCfgSupplierId('')
      setCfgPeriodType('monthly')
      setCfgWOnTime('40')
      setCfgWQuality('40')
      setCfgWResponse('20')
      setCfgNotes('')
    }
    setConfigOpen(true)
  }

  const weightSum = useMemo(
    () =>
      (Number(cfgWOnTime) || 0) +
      (Number(cfgWQuality) || 0) +
      (Number(cfgWResponse) || 0),
    [cfgWOnTime, cfgWQuality, cfgWResponse],
  )

  const handleSaveConfig = async () => {
    const supId = Number(cfgSupplierId)
    if (!supId) {
      onToast({ tone: 'warning', message: '请选择供应商' })
      return
    }
    if (Math.abs(weightSum - 100) > 0.01) {
      onToast({ tone: 'warning', message: `三项权重合计必须等于 100%（当前为 ${weightSum}%）` })
      return
    }
    setSavingCfg(true)
    try {
      const payload: ErpSupplierScorecardInput = {
        supplier_id: supId,
        period_type: cfgPeriodType,
        weight_on_time: Number(cfgWOnTime) || 40,
        weight_quality: Number(cfgWQuality) || 40,
        weight_response: Number(cfgWResponse) || 20,
        notes: cfgNotes.trim(),
      }
      const res = editingSc
        ? await buyingApi.updateSupplierScorecard(editingSc.id, payload)
        : await buyingApi.saveSupplierScorecard(payload)
      if (res.code !== 0) {
        onToast({ tone: 'error', message: res.message || '保存评分卡配置失败' })
        return
      }
      setConfigOpen(false)
      onToast({ tone: 'success', message: '供应商评分卡考核规则已保存' })
      await loadList()
      onChanged()
    } finally {
      setSavingCfg(false)
    }
  }

  const handleRecalculate = async () => {
    if (readOnly || !canWrite) return
    setRecalculating(true)
    try {
      const res = await buyingApi.recalculateSupplierScorecards({
        supplier_id: recalcSupplierId ? Number(recalcSupplierId) : null,
        period_start: recalcStart || undefined,
        period_end: recalcEnd || undefined,
      })
      if (res.code !== 0 || !res.data) {
        onToast({ tone: 'error', message: res.message || '重新计算本期评分失败' })
        return
      }
      const count = res.data.recalculated_count
      const blocked = (res.data.scorecards || []).filter((s) => s.prevent_po).length
      const warned = (res.data.scorecards || []).filter((s) => s.warn_po && !s.prevent_po).length
      setRecalcOpen(false)
      onToast({
        tone: blocked > 0 || warned > 0 ? 'warning' : 'success',
        message: `已完成 ${count} 家供应商本期绩效评分重算（联动 C 级预警 ${warned} 家，D 级禁采 ${blocked} 家）`,
      })
      if (selectedSc) {
        await openDetail(selectedSc.supplier_id)
      }
      await loadList()
      onChanged()
    } finally {
      setRecalculating(false)
    }
  }

  const gradeCounts = useMemo(() => {
    const map: Record<string, number> = { A: 0, B: 0, C: 0, D: 0 }
    for (const item of dashboard?.grade_distribution || []) {
      map[item.grade] = item.count
    }
    return map
  }, [dashboard])

  return (
    <div className="space-y-3.5">
      {/* A/B/C/D Grade Distribution Cards + Recalculate CTA */}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {GRADES.map((g) => {
          const meta = GRADE_META[g]
          const active = gradeFilter === g
          return (
            <button
              key={g}
              type="button"
              onClick={() => setGradeFilter((prev) => (prev === g ? '' : g))}
              className={`rounded-xl border p-3.5 text-left transition ${
                active
                  ? 'border-[#2F567E] bg-white ring-2 ring-[#2F567E]/20'
                  : `${meta.cardCls} hover:border-slate-300`
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`rounded-md border px-2 py-0.5 text-xs font-bold ${meta.badgeCls}`}>
                  {meta.shortLabel}
                </span>
                <span className="font-mono text-xl font-bold tabular-nums text-slate-900">
                  {gradeCounts[g] ?? 0}
                </span>
              </div>
              <div className="mt-1.5 text-[11px] text-slate-600">{meta.desc}</div>
            </button>
          )
        })}
      </div>

      {/* Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200/80 bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
          <span className="flex items-center gap-1.5">
            <Award className="h-4 w-4 text-[#2F567E]" />
            全司供应商平均准时率：
            <strong className="font-mono font-bold text-slate-900 tabular-nums">
              {(dashboard?.avg_on_time_rate ?? 0).toFixed(1)}%
            </strong>
          </span>
          {(dashboard?.warned_supplier_count || 0) > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
              <AlertTriangle className="h-3 w-3" />
              C 级预警 {dashboard?.warned_supplier_count} 家
            </span>
          )}
          {(dashboard?.blocked_supplier_count || 0) > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700">
              <Ban className="h-3 w-3" />
              D 级禁采 {dashboard?.blocked_supplier_count} 家
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canCreate && !readOnly && (
            <button
              type="button"
              onClick={() => openConfigModal()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Plus className="h-3.5 w-3.5" />
              配置评分权重
            </button>
          )}
          {canWrite && !readOnly && (
            <button
              type="button"
              onClick={() => {
                setRecalcSupplierId('')
                setRecalcOpen(true)
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white shadow-2xs hover:bg-[#254566]"
            >
              <Calculator className="h-3.5 w-3.5" />
              重新计算本期评分
            </button>
          )}
        </div>
      </div>

      {/* Scorecard List */}
      <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在加载供应商绩效评分卡...
          </div>
        ) : list.length === 0 ? (
          <div className="px-4 py-14 text-center">
            <Award className="mx-auto mb-2.5 h-8 w-8 text-slate-300" />
            <div className="text-sm font-semibold text-slate-700">暂无供应商绩效评分记录</div>
            <p className="mt-1 text-xs text-slate-400">
              点击「重新计算本期评分」将自动基于 PO 交期准时率、来料合格率与询价响应度生成全量评分卡
            </p>
            {canWrite && !readOnly && (
              <button
                type="button"
                onClick={() => setRecalcOpen(true)}
                className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white"
              >
                <Calculator className="h-3.5 w-3.5" />
                立即计算本期评分
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                    <th className="px-4 py-3">供应商名称</th>
                    <th className="px-3 py-3">评级与综合分</th>
                    <th className="px-3 py-3">交期准时率</th>
                    <th className="px-3 py-3">来料合格率</th>
                    <th className="px-3 py-3">询价响应度</th>
                    <th className="px-3 py-3">风控联动状态</th>
                    <th className="px-4 py-3 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {list.map((sc) => {
                    const latestPeriod = sc.periods?.[0]
                    return (
                      <tr key={sc.id} className="transition hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => void openDetail(sc.supplier_id)}
                            className="group text-left"
                          >
                            <div className="font-semibold text-slate-900 group-hover:text-[#2F567E] group-hover:underline">
                              {sc.supplier_name || `供应商 #${sc.supplier_id}`}
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-400">
                              {sc.supplier_code} · {PERIOD_TYPE_MAP[sc.period_type] || '按月评估'} ·
                              权重 {sc.weight_on_time}/{sc.weight_quality}/{sc.weight_response}
                            </div>
                          </button>
                        </td>
                        <td className="px-3 py-3">
                          <ScorecardGradeBadge
                            grade={sc.standing_grade}
                            score={sc.current_score}
                            warnPO={sc.warn_po}
                            preventPO={sc.prevent_po}
                          />
                          <div className="mt-1 text-[10px] tabular-nums text-slate-400">
                            上次评估：{formatDateTime(sc.last_calculated_at)}
                          </div>
                        </td>
                        <td className="px-3 py-3 font-mono font-semibold tabular-nums text-slate-800">
                          {latestPeriod ? `${latestPeriod.on_time_rate.toFixed(1)}%` : '-'}
                          {latestPeriod && latestPeriod.total_po_lines > 0 && (
                            <div className="text-[10px] font-normal text-slate-400">
                              准时 {latestPeriod.on_time_po_lines}/{latestPeriod.total_po_lines} 行
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 font-mono font-semibold tabular-nums text-slate-800">
                          {latestPeriod ? `${latestPeriod.quality_pass_rate.toFixed(1)}%` : '-'}
                          {latestPeriod && latestPeriod.total_inspected_qty > 0 && (
                            <div className="text-[10px] font-normal text-slate-400">
                              合格 {latestPeriod.accepted_qty}/{latestPeriod.total_inspected_qty}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 font-mono font-semibold tabular-nums text-slate-800">
                          {latestPeriod ? `${latestPeriod.rfq_response_rate.toFixed(1)}%` : '-'}
                          {latestPeriod && latestPeriod.total_rfqs > 0 && (
                            <div className="text-[10px] font-normal text-slate-400">
                              已复 {latestPeriod.responded_rfqs}/{latestPeriod.total_rfqs} 份
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          {sc.prevent_po || sc.prevent_rfq ? (
                            <span className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
                              <Ban className="h-3 w-3" />
                              D 级自动禁采
                            </span>
                          ) : sc.warn_po || sc.warn_rfq ? (
                            <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                              <ShieldAlert className="h-3 w-3" />
                              C 级下单预警
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                              <CheckCircle2 className="h-3 w-3" />
                              正常合作
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => void openDetail(sc.supplier_id)}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <History className="h-3 w-3" />
                              周期明细
                            </button>
                            {canWrite && !readOnly && (
                              <button
                                type="button"
                                onClick={() => openConfigModal(sc)}
                                aria-label="编辑权重"
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-slate-500 hover:bg-slate-50"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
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
            <div className="divide-y divide-slate-100 lg:hidden">
              {list.map((sc) => {
                const latestPeriod = sc.periods?.[0]
                return (
                  <div key={sc.id} className="space-y-2.5 p-3.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => void openDetail(sc.supplier_id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="truncate text-sm font-semibold text-slate-900">
                          {sc.supplier_name || `供应商 #${sc.supplier_id}`}
                        </div>
                        <div className="text-[11px] text-slate-400">{sc.supplier_code}</div>
                      </button>
                      <ScorecardGradeBadge
                        grade={sc.standing_grade}
                        score={sc.current_score}
                        warnPO={sc.warn_po}
                        preventPO={sc.prevent_po}
                      />
                    </div>
                    <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2.5 text-center tabular-nums">
                      <div>
                        <div className="text-[10px] text-slate-400">准时率</div>
                        <div className="font-mono font-bold text-slate-900">
                          {latestPeriod ? `${latestPeriod.on_time_rate.toFixed(0)}%` : '-'}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-400">合格率</div>
                        <div className="font-mono font-bold text-slate-900">
                          {latestPeriod ? `${latestPeriod.quality_pass_rate.toFixed(0)}%` : '-'}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-400">响应度</div>
                        <div className="font-mono font-bold text-slate-900">
                          {latestPeriod ? `${latestPeriod.rfq_response_rate.toFixed(0)}%` : '-'}
                        </div>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => void openDetail(sc.supplier_id)}
                        className="h-9 flex-1 rounded-lg border border-slate-200 font-medium text-slate-700"
                      >
                        查看周期明细
                      </button>
                      {canWrite && !readOnly && (
                        <button
                          type="button"
                          onClick={() => {
                            setRecalcSupplierId(String(sc.supplier_id))
                            setRecalcOpen(true)
                          }}
                          className="h-9 flex-1 rounded-lg bg-[#2F567E] font-semibold text-white"
                        >
                          重算该供应商
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
            <PaginationBar page={page} size={20} total={total} onPageChange={setPage} />
          </>
        )}
      </div>

      {/* Period History Detail Drawer */}
      <SlideDrawer
        open={Boolean(selectedSc)}
        onClose={() => setSelectedSc(null)}
        title={selectedSc?.supplier_name || '供应商绩效评分卡'}
        subtitle={
          selectedSc
            ? `${selectedSc.supplier_code || ''} · 考核周期：${PERIOD_TYPE_MAP[selectedSc.period_type]} · 权重：交期 ${selectedSc.weight_on_time}% / 质量 ${selectedSc.weight_quality}% / 响应 ${selectedSc.weight_response}%`
            : ''
        }
        headerBadge={
          selectedSc && (
            <ScorecardGradeBadge
              grade={selectedSc.standing_grade}
              score={selectedSc.current_score}
              warnPO={selectedSc.warn_po}
              preventPO={selectedSc.prevent_po}
            />
          )
        }
        headerActions={
          selectedSc &&
          canWrite &&
          !readOnly && (
            <button
              type="button"
              onClick={() => {
                setRecalcSupplierId(String(selectedSc.supplier_id))
                setRecalcOpen(true)
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white"
            >
              <Calculator className="h-3.5 w-3.5" />
              重算该供应商评分
            </button>
          )
        }
      >
        {detailLoading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在加载历史评估周期...
          </div>
        ) : (
          selectedSc && (
            <div className="space-y-4">
              {selectedSc.prevent_po && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-800">
                  <Ban className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <span>
                    当前供应商为 <strong>D 级禁采状态</strong>（{selectedSc.current_score.toFixed(1)} 分），系统已自动拦截针对该供应商的新建采购订单 (PO) 与询比价邀请 (RFQ)。
                  </span>
                </div>
              )}
              {!selectedSc.prevent_po && selectedSc.warn_po && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    当前供应商为 <strong>C 级观察预警状态</strong>（{selectedSc.current_score.toFixed(1)} 分），创建 PO / RFQ 时将持续弹出风险警示。
                  </span>
                </div>
              )}

              <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
                <div className="border-b border-slate-100 px-4 py-3 text-xs font-semibold text-slate-800">
                  历次周期评分明细（{selectedSc.periods?.length || 0} 期）
                </div>
                {!selectedSc.periods || selectedSc.periods.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-400">
                    暂无已计算的评估周期，点击右上角「重算该供应商评分」立即生成
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                          <th className="px-3 py-2.5">评估周期</th>
                          <th className="px-3 py-2.5 text-right">交期准时率</th>
                          <th className="px-3 py-2.5 text-right">来料合格率</th>
                          <th className="px-3 py-2.5 text-right">询价响应度</th>
                          <th className="px-3 py-2.5 text-right">综合得分</th>
                          <th className="px-3 py-2.5 text-center">评级</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 tabular-nums">
                        {selectedSc.periods.map((p) => (
                          <tr key={p.id}>
                            <td className="px-3 py-2.5 font-mono text-slate-700">
                              {formatDate(p.period_start)} ~ {formatDate(p.period_end)}
                            </td>
                            <td className="px-3 py-2.5 text-right">
                              <div className="font-mono font-semibold text-slate-900">
                                {p.on_time_rate.toFixed(1)}%
                              </div>
                              <div className="text-[10px] text-slate-400">
                                {p.on_time_po_lines}/{p.total_po_lines} 行
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-right">
                              <div className="font-mono font-semibold text-slate-900">
                                {p.quality_pass_rate.toFixed(1)}%
                              </div>
                              <div className="text-[10px] text-slate-400">
                                {p.accepted_qty}/{p.total_inspected_qty}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-right">
                              <div className="font-mono font-semibold text-slate-900">
                                {p.rfq_response_rate.toFixed(1)}%
                              </div>
                              <div className="text-[10px] text-slate-400">
                                {p.responded_rfqs}/{p.total_rfqs} 份
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono font-bold text-[#2F567E]">
                              {p.total_score.toFixed(1)}
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              <ScorecardGradeBadge grade={p.standing_grade} compact />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )
        )}
      </SlideDrawer>

      {/* Recalculate Period Scores Modal */}
      <DialogModal
        open={recalcOpen}
        onClose={() => setRecalcOpen(false)}
        title="重新计算本期供应商绩效评分"
        subtitle="基于指定时间区间内的 PO 实际到货交期、入库/质检合格数及 RFQ 响应记录计算 0–100 分，并自动同步 C 级预警与 D 级禁采状态"
        maxWidthClass="max-w-md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setRecalcOpen(false)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={recalculating}
              onClick={() => void handleRecalculate()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
            >
              {recalculating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Calculator className="h-3.5 w-3.5" />
              )}
              立即重算
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">评估范围</span>
            <select
              value={recalcSupplierId}
              onChange={(e) => setRecalcSupplierId(e.target.value)}
              className={INPUT_CLS}
            >
              <option value="">全部活跃供应商（全量重算）</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">考核开始日期</span>
              <input
                type="date"
                value={recalcStart}
                onChange={(e) => setRecalcStart(e.target.value)}
                className={INPUT_CLS}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">考核截止日期</span>
              <input
                type="date"
                value={recalcEnd}
                onChange={(e) => setRecalcEnd(e.target.value)}
                className={INPUT_CLS}
              />
            </label>
          </div>
          <div className="rounded-lg bg-slate-50 p-3 text-[11px] leading-5 text-slate-500">
            评级联动规则：<strong>A 级 (≥90)</strong> 优先合作 · <strong>B 级 (75–89.9)</strong> 正常合作 ·{' '}
            <strong className="text-amber-700">C 级 (60–74.9) 自动触发 PO/RFQ 预警</strong> ·{' '}
            <strong className="text-rose-700">D 级 (&lt;60) 自动触发禁采拦截</strong>。
          </div>
        </div>
      </DialogModal>

      {/* Configure Scorecard Weights Modal */}
      <DialogModal
        open={configOpen}
        onClose={() => setConfigOpen(false)}
        title={editingSc ? `配置考核权重 · ${editingSc.supplier_name}` : '新建供应商绩效考核规则'}
        maxWidthClass="max-w-md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setConfigOpen(false)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={savingCfg}
              onClick={() => void handleSaveConfig()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
            >
              {savingCfg && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存配置
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">
              目标供应商 <span className="text-rose-500">*</span>
            </span>
            <select
              disabled={Boolean(editingSc)}
              value={cfgSupplierId}
              onChange={(e) => setCfgSupplierId(e.target.value)}
              className={INPUT_CLS}
            >
              <option value="">请选择供应商...</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">考核周期频率</span>
            <select
              value={cfgPeriodType}
              onChange={(e) => setCfgPeriodType(e.target.value as ErpScorecardPeriodType)}
              className={INPUT_CLS}
            >
              <option value="weekly">按周评估</option>
              <option value="monthly">按月评估</option>
              <option value="quarterly">按季评估</option>
              <option value="yearly">按年评估</option>
            </select>
          </label>
          <div className="grid grid-cols-3 gap-2">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">交期权重 (%)</span>
              <input
                type="number"
                min={0}
                max={100}
                value={cfgWOnTime}
                onChange={(e) => setCfgWOnTime(e.target.value)}
                className={`${INPUT_CLS} tabular-nums`}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">质量权重 (%)</span>
              <input
                type="number"
                min={0}
                max={100}
                value={cfgWQuality}
                onChange={(e) => setCfgWQuality(e.target.value)}
                className={`${INPUT_CLS} tabular-nums`}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">响应权重 (%)</span>
              <input
                type="number"
                min={0}
                max={100}
                value={cfgWResponse}
                onChange={(e) => setCfgWResponse(e.target.value)}
                className={`${INPUT_CLS} tabular-nums`}
              />
            </label>
          </div>
          <div
            className={`text-right text-xs font-semibold tabular-nums ${
              Math.abs(weightSum - 100) <= 0.01 ? 'text-emerald-700' : 'text-rose-600'
            }`}
          >
            当前权重合计：{weightSum}%（需等于 100%）
          </div>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">考核备注</span>
            <textarea
              rows={2}
              value={cfgNotes}
              onChange={(e) => setCfgNotes(e.target.value)}
              className={TEXTAREA_CLS}
            />
          </label>
        </div>
      </DialogModal>
    </div>
  )
}
