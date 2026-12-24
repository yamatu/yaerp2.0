'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BriefcaseBusiness,
  Calendar,
  CheckCircle2,
  Edit3,
  ExternalLink,
  Loader2,
  MessageSquarePlus,
  Plus,
  Sparkles,
  Trash2,
  TrendingUp,
} from 'lucide-react'
import {
  CustomFieldsSection,
  DocumentConnectionsBar,
  DocumentStatusBadge,
  DocumentTimeline,
  type ExtendedViewMode,
} from '@/components/platform'
import { crmApi, type LookupWmsItem } from '@/lib/erp/crmBuyingApi'
import { formatUserDisplayName } from '@/lib/formatUserName'
import type { TradeCustomer } from '@/types'
import type {
  ErpBlanketOrder,
  ErpCrmDashboard,
  ErpCrmOpportunity,
  ErpCrmOpportunityInput,
  ErpCrmOpportunityItemIn,
  ErpCrmSalesStage,
} from '@/types/erpCrmBuying'
import {
  ACTIVITY_TYPE_MAP,
  DialogModal,
  INCOTERM_OPTIONS,
  INPUT_CLS,
  LEAD_SOURCE_OPTIONS,
  LOST_REASON_PRESETS,
  OPP_STATUS_MAP,
  PaginationBar,
  SlideDrawer,
  TEXTAREA_CLS,
  addDaysISODate,
  formatCompactCny,
  formatDate,
  formatDateTime,
  formatDurationSeconds,
  formatMinutesText,
  formatMoney,
  fromDateTimeLocalInput,
  getLeadSourceLabel,
  toDateInput,
  type ToastNotice,
} from './crmShared'

interface CrmOpportunitiesSectionProps {
  viewMode: ExtendedViewMode
  search: string
  stages: ErpCrmSalesStage[]
  customers: TradeCustomer[]
  wmsItems: LookupWmsItem[]
  dashboard: ErpCrmDashboard | null
  canCreate: boolean
  canWrite: boolean
  canDelete: boolean
  readOnly: boolean
  openCreateSignal: number
  openOppId?: number | null
  onClearOpenOppId?: () => void
  onChanged: () => void
  onToast: (toast: ToastNotice) => void
}

interface OppLineDraft {
  item_id?: number | null
  sku: string
  product_name: string
  specification: string
  qty: number
  unit: string
  expected_price: number
  notes: string
}

const DEFAULT_FX: Record<string, number> = {
  CNY: 1,
  USD: 7.2,
  EUR: 7.8,
  GBP: 9.1,
  HKD: 0.92,
}

function emptyLine(): OppLineDraft {
  return {
    item_id: null,
    sku: '',
    product_name: '',
    specification: '',
    qty: 1,
    unit: '件',
    expected_price: 0,
    notes: '',
  }
}

export function CrmOpportunitiesSection({
  viewMode,
  search,
  stages,
  customers,
  wmsItems,
  dashboard,
  canCreate,
  canWrite,
  canDelete,
  readOnly,
  openCreateSignal,
  openOppId,
  onClearOpenOppId,
  onChanged,
  onToast,
}: CrmOpportunitiesSectionProps) {
  const [opportunities, setOpportunities] = useState<ErpCrmOpportunity[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState('')
  const [stageFilter, setStageFilter] = useState('')
  const [mobileStageId, setMobileStageId] = useState<number | 'all'>('all')

  // Detail Drawer
  const [selectedOpp, setSelectedOpp] = useState<ErpCrmOpportunity | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [drawerTab, setDrawerTab] = useState<'info' | 'items' | 'followups' | 'timeline'>('info')
  const [followupText, setFollowupText] = useState('')
  const [followupNext, setFollowupNext] = useState('')
  const [savingFollowup, setSavingFollowup] = useState(false)

  // Create / Edit Modal
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingOpp, setEditingOpp] = useState<ErpCrmOpportunity | null>(null)
  const [title, setTitle] = useState('')
  const [customerId, setCustomerId] = useState('')
  const [stageId, setStageId] = useState('')
  const [probability, setProbability] = useState('15')
  const [currency, setCurrency] = useState('USD')
  const [fxRate, setFxRate] = useState('7.2')
  const [expectedAmount, setExpectedAmount] = useState('')
  const [expectedCloseDate, setExpectedCloseDate] = useState(addDaysISODate(30))
  const [source, setSource] = useState('manual')
  const [competitorNames, setCompetitorNames] = useState('')
  const [notes, setNotes] = useState('')
  const [customFields, setCustomFields] = useState<Record<string, unknown>>({})
  const [lines, setLines] = useState<OppLineDraft[]>([])
  const [saving, setSaving] = useState(false)

  // Stage Transition Modal (mandatory competitor + lost_reason on lost)
  const [stageTarget, setStageTarget] = useState<ErpCrmOpportunity | null>(null)
  const [nextStageId, setNextStageId] = useState('')
  const [nextProb, setNextProb] = useState('')
  const [lostCompetitor, setLostCompetitor] = useState('')
  const [lostReason, setLostReason] = useState('')
  const [lostDetail, setLostDetail] = useState('')
  const [transitionNote, setTransitionNote] = useState('')
  const [transitioning, setTransitioning] = useState(false)

  // Convert to Trade Quote / Order Modal
  const [convertTarget, setConvertTarget] = useState<ErpCrmOpportunity | null>(null)
  const [convCustomerId, setConvCustomerId] = useState('')
  const [convTitle, setConvTitle] = useState('')
  const [convStage, setConvStage] = useState<'inquiry' | 'quotation'>('quotation')
  const [convIncoterm, setConvIncoterm] = useState('FOB')
  const [convCountry, setConvCountry] = useState('')
  const [convPaymentTerms, setConvPaymentTerms] = useState('30% 定金 + 70% 发货前')
  const [convBlanketId, setConvBlanketId] = useState('')
  const [convNotes, setConvNotes] = useState('')
  const [blanketOptions, setBlanketOptions] = useState<ErpBlanketOrder[]>([])
  const [converting, setConverting] = useState(false)

  const pageSize = viewMode === 'kanban' ? 100 : 20

  const loadOpportunities = useCallback(async () => {
    setLoading(true)
    try {
      const res = await crmApi.listOpportunities({
        search: search.trim() || undefined,
        stage_id: stageFilter ? Number(stageFilter) : undefined,
        status: statusFilter || undefined,
        page: viewMode === 'kanban' ? 1 : page,
        size: pageSize,
      })
      if (res.code === 0 && res.data) {
        setOpportunities(Array.isArray(res.data.list) ? res.data.list : [])
        setTotal(res.data.total || 0)
      } else {
        onToast({ tone: 'error', message: res.message || '加载商机管道失败' })
      }
    } finally {
      setLoading(false)
    }
  }, [onToast, page, pageSize, search, stageFilter, statusFilter, viewMode])

  useEffect(() => {
    setPage(1)
  }, [search, stageFilter, statusFilter, viewMode])

  useEffect(() => {
    void loadOpportunities()
  }, [loadOpportunities])

  const openOppDetail = useCallback(
    async (id: number) => {
      setDetailLoading(true)
      setDrawerTab('info')
      try {
        const res = await crmApi.getOpportunity(id)
        if (res.code === 0 && res.data) {
          setSelectedOpp(res.data)
        } else {
          onToast({ tone: 'error', message: res.message || '加载商机详情失败' })
        }
      } finally {
        setDetailLoading(false)
      }
    },
    [onToast],
  )

  useEffect(() => {
    if (openOppId && openOppId > 0) {
      void openOppDetail(openOppId)
      onClearOpenOppId?.()
    }
  }, [openOppId, openOppDetail, onClearOpenOppId])

  const openCreateModal = useCallback(() => {
    setEditingOpp(null)
    setTitle('')
    setCustomerId('')
    const firstOpen = stages.find((s) => !s.is_closed_won && !s.is_closed_lost)
    setStageId(firstOpen ? String(firstOpen.id) : '')
    setProbability(String(firstOpen?.default_probability ?? 15))
    setCurrency('USD')
    setFxRate('7.2')
    setExpectedAmount('')
    setExpectedCloseDate(addDaysISODate(30))
    setSource('manual')
    setCompetitorNames('')
    setNotes('')
    setCustomFields({})
    setLines([])
    setEditorOpen(true)
  }, [stages])

  useEffect(() => {
    if (openCreateSignal > 0 && canCreate && !readOnly) {
      openCreateModal()
    }
  }, [openCreateSignal, canCreate, readOnly, openCreateModal])

  const openEditModal = (opp: ErpCrmOpportunity) => {
    setEditingOpp(opp)
    setTitle(opp.title)
    setCustomerId(opp.customer_id ? String(opp.customer_id) : '')
    setStageId(String(opp.stage_id))
    setProbability(String(opp.probability))
    setCurrency(opp.currency || 'USD')
    setFxRate(String(opp.exchange_rate_cny || DEFAULT_FX[opp.currency || 'USD'] || 7.2))
    setExpectedAmount(String(opp.expected_amount || 0))
    setExpectedCloseDate(toDateInput(opp.expected_close_date))
    setSource(opp.source || 'manual')
    setCompetitorNames(opp.competitor_names || '')
    setNotes(opp.notes || '')
    setCustomFields(opp.custom_fields || {})
    setLines(
      (opp.items || []).map((it) => ({
        item_id: it.item_id ?? null,
        sku: it.sku || '',
        product_name: it.product_name,
        specification: it.specification || '',
        qty: it.qty || 1,
        unit: it.unit || '件',
        expected_price: it.expected_price || 0,
        notes: it.notes || '',
      })),
    )
    setEditorOpen(true)
  }

  const linesTotal = useMemo(
    () => lines.reduce((sum, l) => sum + (Number(l.qty) || 0) * (Number(l.expected_price) || 0), 0),
    [lines],
  )

  const handleSaveOpp = async () => {
    if (!title.trim()) {
      onToast({ tone: 'warning', message: '请填写商机标题' })
      return
    }
    const validItems: ErpCrmOpportunityItemIn[] = lines
      .filter((l) => l.product_name.trim())
      .map((l) => ({
        item_id: l.item_id ?? null,
        sku: l.sku.trim(),
        product_name: l.product_name.trim(),
        specification: l.specification.trim(),
        qty: Number(l.qty) > 0 ? Number(l.qty) : 1,
        unit: l.unit.trim() || '件',
        expected_price: Number(l.expected_price) || 0,
        notes: l.notes.trim(),
      }))

    const amountVal =
      expectedAmount.trim() !== ''
        ? Number(expectedAmount) || 0
        : linesTotal

    setSaving(true)
    try {
      const payload: ErpCrmOpportunityInput = {
        title: title.trim(),
        customer_id: customerId ? Number(customerId) : null,
        stage_id: stageId ? Number(stageId) : undefined,
        probability: probability.trim() !== '' ? Number(probability) : null,
        currency,
        expected_amount: amountVal,
        exchange_rate_cny: Number(fxRate) || DEFAULT_FX[currency] || 7.2,
        expected_close_date: expectedCloseDate || undefined,
        source,
        competitor_names: competitorNames.trim(),
        notes: notes.trim(),
        custom_fields: customFields,
        items: validItems,
      }
      const res = editingOpp
        ? await crmApi.updateOpportunity(editingOpp.id, payload)
        : await crmApi.createOpportunity(payload)
      if (res.code !== 0) {
        onToast({ tone: 'error', message: res.message || '保存商机失败' })
        return
      }
      setEditorOpen(false)
      onToast({ tone: 'success', message: editingOpp ? '商机已更新' : '新商机已创建' })
      if (selectedOpp && res.data && selectedOpp.id === res.data.id) {
        setSelectedOpp(res.data)
      }
      await loadOpportunities()
      onChanged()
    } finally {
      setSaving(false)
    }
  }

  const openStageModal = (opp: ErpCrmOpportunity, preselectStageId?: number) => {
    setStageTarget(opp)
    const targetStage =
      stages.find((s) => s.id === preselectStageId) ||
      stages.find((s) => s.sort_order > (stages.find((x) => x.id === opp.stage_id)?.sort_order ?? 0)) ||
      stages.find((s) => s.id === opp.stage_id)
    setNextStageId(targetStage ? String(targetStage.id) : String(opp.stage_id))
    setNextProb(
      targetStage ? String(targetStage.default_probability) : String(opp.probability),
    )
    setLostCompetitor(opp.competitor_names || '')
    setLostReason(opp.lost_reason || '')
    setLostDetail(opp.lost_detail || '')
    setTransitionNote('')
  }

  const selectedTargetStage = useMemo(
    () => stages.find((s) => String(s.id) === nextStageId) || null,
    [nextStageId, stages],
  )

  const handleStageTransition = async () => {
    if (!stageTarget || !nextStageId || readOnly || !canWrite) return
    if (selectedTargetStage?.is_closed_lost) {
      if (!lostCompetitor.trim()) {
        onToast({ tone: 'warning', message: '丢单关闭时必须填写竞争对手（无明确竞品可填“内部取消 / 无竞品”）' })
        return
      }
      if (!lostReason.trim()) {
        onToast({ tone: 'warning', message: '丢单关闭时必须填写或选择丢单原因' })
        return
      }
    }
    setTransitioning(true)
    try {
      const res = await crmApi.transitionOpportunityStage(stageTarget.id, {
        stage_id: Number(nextStageId),
        probability: nextProb.trim() !== '' ? Number(nextProb) : null,
        competitor_names: lostCompetitor.trim() || undefined,
        lost_reason: lostReason.trim() || undefined,
        lost_detail: lostDetail.trim() || undefined,
        note: transitionNote.trim() || undefined,
      })
      if (res.code !== 0) {
        onToast({ tone: 'error', message: res.message || '商机阶段推进失败' })
        return
      }
      onToast({
        tone: 'success',
        message: `商机 ${stageTarget.opp_no} 已推进至「${selectedTargetStage?.name || '目标阶段'}」`,
      })
      setStageTarget(null)
      if (selectedOpp?.id === stageTarget.id && res.data) {
        setSelectedOpp(res.data)
      }
      await loadOpportunities()
      onChanged()
    } finally {
      setTransitioning(false)
    }
  }

  const openConvertOrderModal = async (opp: ErpCrmOpportunity) => {
    setConvertTarget(opp)
    setConvCustomerId(opp.customer_id ? String(opp.customer_id) : '')
    setConvTitle(opp.title)
    setConvStage('quotation')
    setConvIncoterm('FOB')
    setConvCountry('')
    setConvPaymentTerms('30% 定金 + 70% 发货前')
    setConvBlanketId('')
    setConvNotes(opp.notes || '')
    try {
      const bRes = await crmApi.listBlanketOrders({ order_type: 'selling', status: 'active' })
      if (bRes.code === 0 && Array.isArray(bRes.data)) {
        setBlanketOptions(bRes.data)
      }
    } catch {
      setBlanketOptions([])
    }
  }

  const handleConvertOrder = async () => {
    if (!convertTarget || readOnly || !canWrite) return
    if (!convCustomerId && !convertTarget.customer_id) {
      onToast({ tone: 'warning', message: '请先选择关联的正式客户后再转为外贸报价 / 订单' })
      return
    }
    setConverting(true)
    try {
      const res = await crmApi.convertOpportunityToTradeOrder(convertTarget.id, {
        customer_id: convCustomerId ? Number(convCustomerId) : convertTarget.customer_id,
        title: convTitle.trim() || convertTarget.title,
        stage: convStage,
        incoterm: convIncoterm,
        destination_country: convCountry.trim() || undefined,
        payment_terms: convPaymentTerms.trim() || undefined,
        blanket_order_id: convBlanketId ? Number(convBlanketId) : null,
        notes: convNotes.trim() || undefined,
      })
      if (res.code !== 0 || !res.data) {
        onToast({ tone: 'error', message: res.message || '转化外贸报价 / 订单失败' })
        return
      }
      const { order_no, credit_warning, opportunity } = res.data
      onToast({
        tone: credit_warning ? 'warning' : 'success',
        message: credit_warning
          ? `已生成外贸单 ${order_no}（风控提醒：${credit_warning}）`
          : `已成功转为外贸报价 / 订单：${order_no}`,
      })
      setConvertTarget(null)
      if (selectedOpp?.id === convertTarget.id && opportunity) {
        setSelectedOpp(opportunity)
      }
      await loadOpportunities()
      onChanged()
    } finally {
      setConverting(false)
    }
  }

  const handleDelete = async (opp: ErpCrmOpportunity) => {
    if (readOnly || !canDelete) return
    if (!window.confirm(`确定删除商机「${opp.title}」吗？`)) return
    const res = await crmApi.deleteOpportunity(opp.id)
    if (res.code !== 0) {
      onToast({ tone: 'error', message: res.message || '删除商机失败' })
      return
    }
    onToast({ tone: 'success', message: '商机已删除' })
    if (selectedOpp?.id === opp.id) setSelectedOpp(null)
    await loadOpportunities()
    onChanged()
  }

  const handleAddOppFollowup = async () => {
    if (!selectedOpp || !followupText.trim() || readOnly || !canWrite) return
    setSavingFollowup(true)
    try {
      const res = await crmApi.createActivity({
        entity_type: 'opportunity',
        entity_id: selectedOpp.id,
        activity_type: 'followup',
        summary: followupText.trim(),
        next_followup_at: fromDateTimeLocalInput(followupNext),
        status: 'done',
      })
      if (res.code !== 0) {
        onToast({ tone: 'error', message: res.message || '记录跟进失败' })
        return
      }
      setFollowupText('')
      setFollowupNext('')
      onToast({ tone: 'success', message: '已记录商机跟进动态' })
      await openOppDetail(selectedOpp.id)
      onChanged()
    } finally {
      setSavingFollowup(false)
    }
  }

  // Group opportunities by stage for Kanban
  const stageBuckets = useMemo(() => {
    const sorted = [...stages].filter((s) => s.enabled !== false).sort((a, b) => a.sort_order - b.sort_order)
    return sorted.map((stage) => {
      const items = opportunities.filter((o) => o.stage_id === stage.id)
      const totalCny = items.reduce((s, o) => s + (o.expected_amount_cny || 0), 0)
      const weightedCny = items.reduce((s, o) => s + (o.weighted_amount_cny || 0), 0)
      return { stage, items, totalCny, weightedCny }
    })
  }, [opportunities, stages])

  const pipelineSummary = useMemo(() => {
    const openOpps = opportunities.filter((o) => !o.is_closed_lost && !o.is_closed_won)
    const rawTotal = openOpps.reduce((s, o) => s + (o.expected_amount_cny || 0), 0)
    const weightedTotal = openOpps.reduce((s, o) => s + (o.weighted_amount_cny || 0), 0)
    return { count: openOpps.length, rawTotal, weightedTotal }
  }, [opportunities])

  /* ---------------- Funnel Report View ---------------- */
  if (viewMode === 'report') {
    const funnel = dashboard?.funnel_stages || []
    const maxStageAmt = Math.max(1, ...funnel.map((f) => f.expected_amount_cny || 0))
    const lostReasons = dashboard?.lost_reasons || []
    return (
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200/80 bg-white p-4">
            <div className="text-xs text-slate-500">商机赢单率</div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-emerald-700">
              {(dashboard?.win_rate ?? 0).toFixed(1)}%
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              本月赢单 {dashboard?.won_count_this_month ?? 0} 笔 / 丢单 {dashboard?.lost_count_this_month ?? 0} 笔
            </div>
          </div>
          <div className="rounded-xl border border-slate-200/80 bg-white p-4">
            <div className="text-xs text-slate-500">线索转化率</div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-[#2F567E]">
              {(dashboard?.lead_conversion_rate ?? 0).toFixed(1)}%
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              已转化 {dashboard?.converted_leads_count ?? 0} / 总线索 {dashboard?.total_leads ?? 0}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200/80 bg-white p-4">
            <div className="text-xs text-slate-500">加权销售预测额 (CNY)</div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-indigo-700">
              {formatCompactCny(dashboard?.weighted_forecast_cny)}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              管道原额 {formatCompactCny(dashboard?.open_pipeline_amount_cny)}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200/80 bg-white p-4">
            <div className="text-xs text-slate-500">平均首次响应时长</div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900">
              {formatMinutesText(dashboard?.avg_first_response_minutes)}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">从线索创建到首次跟进平均耗时</div>
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-12">
          <section className="rounded-xl border border-slate-200/80 bg-white p-4 lg:col-span-7">
            <div className="mb-3 flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-[#2F567E]" />
              <h3 className="text-sm font-semibold text-slate-900">商机阶段漏斗与加权预测分析</h3>
            </div>
            {funnel.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">暂无漏斗统计数据</div>
            ) : (
              <div className="space-y-3">
                {funnel.map((st) => {
                  const widthPct = Math.max(
                    4,
                    Math.round(((st.expected_amount_cny || 0) / maxStageAmt) * 100),
                  )
                  return (
                    <div key={st.stage_id} className="space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="flex items-center gap-2 font-semibold text-slate-800">
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: st.color || '#2F567E' }}
                          />
                          {st.stage_name}
                          <span className="font-normal text-slate-400">({st.probability}%)</span>
                        </span>
                        <span className="tabular-nums text-slate-600">
                          {st.count} 笔 · 原额 {formatCompactCny(st.expected_amount_cny)} ·{' '}
                          <strong className="text-[#2F567E]">
                            加权 {formatCompactCny(st.weighted_amount_cny)}
                          </strong>
                        </span>
                      </div>
                      <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{
                            width: `${widthPct}%`,
                            backgroundColor: st.color || '#2F567E',
                          }}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>

          <section className="rounded-xl border border-slate-200/80 bg-white p-4 lg:col-span-5">
            <h3 className="mb-3 text-sm font-semibold text-slate-900">丢单归因排行</h3>
            {lostReasons.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">
                暂无丢单归因记录，丢单关闭商机时将自动沉淀竞品与原因分析
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {lostReasons.map((item, idx) => (
                  <li key={`${item.reason}-${idx}`} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                    <span className="min-w-0 flex-1 truncate font-medium text-slate-800">
                      {idx + 1}. {item.reason}
                    </span>
                    <span className="shrink-0 tabular-nums text-slate-500">
                      {item.count} 笔 · {formatCompactCny(item.amount_cny)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {/* Weighted Forecast Summary & Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200/80 bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs">
          <div className="flex items-center gap-1.5 text-slate-600">
            <TrendingUp className="h-4 w-4 text-[#2F567E]" />
            <span>推进中商机：</span>
            <strong className="font-bold tabular-nums text-slate-900">
              {pipelineSummary.count} 笔
            </strong>
          </div>
          <div className="text-slate-600">
            管道总预计额：
            <strong className="font-mono font-semibold tabular-nums text-slate-900">
              {formatMoney(pipelineSummary.rawTotal, 'CNY')}
            </strong>
          </div>
          <div className="text-slate-600">
            加权预测成交额：
            <strong className="font-mono font-bold tabular-nums text-[#2F567E]">
              {formatMoney(pipelineSummary.weightedTotal, 'CNY')}
            </strong>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value)}
            className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 outline-none focus:border-[#2F567E]"
          >
            <option value="">全部阶段</option>
            {stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.default_probability}%)
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 outline-none focus:border-[#2F567E]"
          >
            <option value="">全部状态</option>
            <option value="open">推进中</option>
            <option value="won">赢单成交</option>
            <option value="lost">丢单关闭</option>
            <option value="on_hold">暂缓跟进</option>
          </select>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200/80 bg-white py-16 text-xs text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" />
          正在加载商机管道...
        </div>
      ) : viewMode === 'kanban' ? (
        /* ---------------- KANBAN VIEW ---------------- */
        <>
          {/* Mobile Stage Tabs (Zero horizontal page overflow at 390px) */}
          <div className="space-y-3 lg:hidden">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <button
                type="button"
                onClick={() => setMobileStageId('all')}
                className={`h-8 shrink-0 rounded-full border px-3 text-xs font-medium ${
                  mobileStageId === 'all'
                    ? 'border-[#2F567E] bg-[#2F567E] text-white'
                    : 'border-slate-200 bg-white text-slate-600'
                }`}
              >
                全部 ({opportunities.length})
              </button>
              {stageBuckets.map(({ stage, items }) => (
                <button
                  key={stage.id}
                  type="button"
                  onClick={() => setMobileStageId(stage.id)}
                  className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium ${
                    mobileStageId === stage.id
                      ? 'border-[#2F567E] bg-[#2F567E] text-white'
                      : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{
                      backgroundColor:
                        mobileStageId === stage.id ? '#ffffff' : stage.color || '#2F567E',
                    }}
                  />
                  {stage.name} ({items.length})
                </button>
              ))}
            </div>

            <div className="space-y-2.5">
              {opportunities
                .filter((o) => mobileStageId === 'all' || o.stage_id === mobileStageId)
                .map((opp) => (
                  <div
                    key={opp.id}
                    className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => void openOppDetail(opp.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="font-mono text-[11px] font-semibold text-[#2F567E]">
                          {opp.opp_no}
                        </div>
                        <div className="mt-0.5 text-sm font-semibold text-slate-900">
                          {opp.title}
                        </div>
                      </button>
                      <span
                        className="shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold text-white"
                        style={{ backgroundColor: opp.stage_color || '#2F567E' }}
                      >
                        {opp.stage_name} {Math.round(opp.probability)}%
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                      <span className="truncate">{opp.customer_name || opp.lead_no || '未关联客户'}</span>
                      <span className="font-mono font-semibold tabular-nums text-slate-900">
                        {formatMoney(opp.expected_amount, opp.currency)}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                      <span>加权预测：{formatCompactCny(opp.weighted_amount_cny)}</span>
                      <span>预计成交：{formatDate(opp.expected_close_date)}</span>
                    </div>
                    {opp.converted_order_id && (
                      <Link
                        href={`/trade?view=orders&orderId=${opp.converted_order_id}`}
                        className="mt-2 inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-1 text-[11px] font-semibold text-indigo-700"
                      >
                        <BriefcaseBusiness className="h-3 w-3" />
                        外贸单：{opp.converted_order_no || `#${opp.converted_order_id}`}
                        <ExternalLink className="h-3 w-3" />
                      </Link>
                    )}
                    {canWrite && !readOnly && (
                      <div className="mt-2.5 flex flex-wrap gap-2 border-t border-slate-100 pt-2.5">
                        <button
                          type="button"
                          onClick={() => openStageModal(opp)}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700"
                        >
                          推进阶段
                          <ArrowRight className="h-3 w-3" />
                        </button>
                        {!opp.converted_order_id && !opp.is_closed_lost && (
                          <button
                            type="button"
                            onClick={() => void openConvertOrderModal(opp)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2F567E] px-2.5 text-xs font-semibold text-white"
                          >
                            转外贸报价/订单
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
            </div>
          </div>

          {/* Desktop Multi-Column Stage Kanban */}
          <div className="hidden overflow-x-auto pb-2 lg:block">
            <div className="flex min-w-max gap-3">
              {stageBuckets.map(({ stage, items, totalCny, weightedCny }) => (
                <div
                  key={stage.id}
                  className="flex w-[290px] shrink-0 flex-col rounded-xl border border-slate-200/80 bg-slate-100/60"
                >
                  <div className="rounded-t-xl border-b border-slate-200/80 bg-white px-3.5 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: stage.color || '#2F567E' }}
                        />
                        <span className="truncate text-xs font-bold text-slate-900">
                          {stage.name}
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-slate-500">
                          {Math.round(stage.default_probability)}%
                        </span>
                      </div>
                      <span className="rounded-full bg-[#2F567E]/10 px-2 py-0.5 text-[11px] font-bold tabular-nums text-[#2F567E]">
                        {items.length}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-[11px] tabular-nums text-slate-500">
                      <span>总额 {formatCompactCny(totalCny)}</span>
                      <span className="font-semibold text-[#2F567E]">
                        加权 {formatCompactCny(weightedCny)}
                      </span>
                    </div>
                  </div>

                  <div className="flex-1 space-y-2.5 p-2.5">
                    {items.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-slate-200 bg-white/50 py-8 text-center text-[11px] text-slate-400">
                        暂无该阶段商机
                      </div>
                    ) : (
                      items.map((opp) => (
                        <article
                          key={opp.id}
                          className="rounded-xl border border-slate-200/90 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:border-[#2F567E]/40 hover:shadow-sm"
                        >
                          <button
                            type="button"
                            onClick={() => void openOppDetail(opp.id)}
                            className="block w-full text-left"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-[10px] font-semibold text-[#2F567E]">
                                {opp.opp_no}
                              </span>
                              <span className="text-[10px] tabular-nums text-slate-400">
                                {formatUserDisplayName(opp.owner_name)}
                              </span>
                            </div>
                            <h4 className="mt-1 line-clamp-2 text-xs font-semibold leading-5 text-slate-900">
                              {opp.title}
                            </h4>
                            <div className="mt-1 truncate text-[11px] text-slate-500">
                              {opp.customer_name || opp.customer_company || opp.lead_no || '待绑定正式客户'}
                            </div>
                          </button>

                          <div className="mt-2.5 flex items-baseline justify-between gap-1 border-t border-slate-100 pt-2">
                            <span className="font-mono text-xs font-bold tabular-nums text-slate-900">
                              {formatMoney(opp.expected_amount, opp.currency)}
                            </span>
                            <span className="text-[10px] tabular-nums text-[#2F567E]">
                              加权 {formatCompactCny(opp.weighted_amount_cny)}
                            </span>
                          </div>

                          {opp.expected_close_date && (
                            <div className="mt-1 flex items-center gap-1 text-[10px] text-slate-400 tabular-nums">
                              <Calendar className="h-3 w-3" />
                              预计成交：{formatDate(opp.expected_close_date)}
                            </div>
                          )}

                          {opp.is_closed_lost && opp.lost_reason && (
                            <div className="mt-1.5 rounded-md bg-rose-50 px-2 py-1 text-[10px] text-rose-700">
                              丢单：{opp.lost_reason}
                              {opp.competitor_names ? `（竞品：${opp.competitor_names}）` : ''}
                            </div>
                          )}

                          {opp.converted_order_id && (
                            <Link
                              href={`/trade?view=orders&orderId=${opp.converted_order_id}`}
                              className="mt-2 inline-flex w-full items-center justify-between rounded-md border border-indigo-200/80 bg-indigo-50/70 px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100/70"
                            >
                              <span className="truncate">
                                外贸单：{opp.converted_order_no || `#${opp.converted_order_id}`}
                              </span>
                              <ExternalLink className="h-3 w-3 shrink-0" />
                            </Link>
                          )}

                          {canWrite && !readOnly && (
                            <div className="mt-2 flex items-center gap-1.5 pt-1">
                              <button
                                type="button"
                                onClick={() => openStageModal(opp)}
                                className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-md border border-slate-200 bg-slate-50/70 px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                              >
                                推进阶段
                                <ArrowRight className="h-3 w-3" />
                              </button>
                              {!opp.converted_order_id && !opp.is_closed_lost && (
                                <button
                                  type="button"
                                  onClick={() => void openConvertOrderModal(opp)}
                                  className="inline-flex h-7 items-center justify-center rounded-md bg-[#2F567E] px-2 text-[11px] font-semibold text-white hover:bg-[#254566]"
                                >
                                  转报价单
                                </button>
                              )}
                            </div>
                          )}
                        </article>
                      ))
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      ) : (
        /* ---------------- LIST VIEW ---------------- */
        <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          {opportunities.length === 0 ? (
            <div className="px-4 py-14 text-center">
              <Sparkles className="mx-auto mb-2.5 h-8 w-8 text-slate-300" />
              <div className="text-sm font-semibold text-slate-700">暂无销售商机</div>
              <p className="mt-1 text-xs text-slate-400">
                可点击「新建商机」或从「销售线索」一键转化生成商机
              </p>
              {canCreate && !readOnly && (
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white"
                >
                  <Plus className="h-3.5 w-3.5" />
                  新建商机
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="hidden overflow-x-auto lg:block">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                      <th className="px-4 py-3">商机编号 / 标题</th>
                      <th className="px-3 py-3">关联客户</th>
                      <th className="px-3 py-3">当前阶段 / 赢率</th>
                      <th className="px-3 py-3 text-right">预计金额</th>
                      <th className="px-3 py-3 text-right">加权预测 (CNY)</th>
                      <th className="px-3 py-3">关联外贸单</th>
                      <th className="px-4 py-3 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {opportunities.map((opp) => (
                      <tr key={opp.id} className="transition hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => void openOppDetail(opp.id)}
                            className="group text-left"
                          >
                            <div className="font-mono text-[11px] font-semibold text-[#2F567E] group-hover:underline">
                              {opp.opp_no}
                            </div>
                            <div className="mt-0.5 max-w-[240px] truncate text-sm font-semibold text-slate-900">
                              {opp.title}
                            </div>
                          </button>
                        </td>
                        <td className="px-3 py-3">
                          <div className="font-medium text-slate-800">
                            {opp.customer_name || opp.customer_company || '-'}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            负责人：{formatUserDisplayName(opp.owner_name) || '-'}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <span
                            className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold text-white"
                            style={{ backgroundColor: opp.stage_color || '#2F567E' }}
                          >
                            {opp.stage_name || '未知阶段'} · {Math.round(opp.probability)}%
                          </span>
                          {opp.expected_close_date && (
                            <div className="mt-1 text-[11px] text-slate-400 tabular-nums">
                              预计成交：{formatDate(opp.expected_close_date)}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                          <div>{formatMoney(opp.expected_amount, opp.currency)}</div>
                          <div className="text-[10px] font-normal text-slate-400">
                            折合 {formatCompactCny(opp.expected_amount_cny)}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-bold tabular-nums text-[#2F567E]">
                          {formatMoney(opp.weighted_amount_cny, 'CNY')}
                        </td>
                        <td className="px-3 py-3">
                          {opp.converted_order_id ? (
                            <Link
                              href={`/trade?view=orders&orderId=${opp.converted_order_id}`}
                              className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100"
                            >
                              {opp.converted_order_no || `#${opp.converted_order_id}`}
                              <ExternalLink className="h-3 w-3" />
                            </Link>
                          ) : (
                            <span className="text-slate-400">未转外贸单</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            {canWrite && !readOnly && (
                              <button
                                type="button"
                                onClick={() => openStageModal(opp)}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                              >
                                推进阶段
                              </button>
                            )}
                            {canWrite && !readOnly && !opp.converted_order_id && !opp.is_closed_lost && (
                              <button
                                type="button"
                                onClick={() => void openConvertOrderModal(opp)}
                                className="inline-flex h-7 items-center gap-1 rounded-md bg-[#2F567E] px-2.5 text-[11px] font-semibold text-white hover:bg-[#254566]"
                              >
                                转外贸报价/订单
                              </button>
                            )}
                            {canWrite && !readOnly && (
                              <button
                                type="button"
                                onClick={() => openEditModal(opp)}
                                aria-label="编辑商机"
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-slate-500 hover:bg-slate-50"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {canDelete && !readOnly && !opp.converted_order_id && (
                              <button
                                type="button"
                                onClick={() => void handleDelete(opp)}
                                aria-label="删除商机"
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="divide-y divide-slate-100 lg:hidden">
                {opportunities.map((opp) => (
                  <div key={opp.id} className="space-y-2 p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => void openOppDetail(opp.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="font-mono text-[11px] font-semibold text-[#2F567E]">
                          {opp.opp_no}
                        </div>
                        <div className="mt-0.5 truncate text-sm font-semibold text-slate-900">
                          {opp.title}
                        </div>
                      </button>
                      <span
                        className="shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold text-white"
                        style={{ backgroundColor: opp.stage_color || '#2F567E' }}
                      >
                        {opp.stage_name} {Math.round(opp.probability)}%
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs text-slate-600">
                      <span className="truncate">{opp.customer_name || '未绑定客户'}</span>
                      <span className="font-mono font-semibold text-slate-900">
                        {formatMoney(opp.expected_amount, opp.currency)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void openOppDetail(opp.id)}
                        className="inline-flex h-9 items-center rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700"
                      >
                        详情
                      </button>
                      {canWrite && !readOnly && (
                        <button
                          type="button"
                          onClick={() => openStageModal(opp)}
                          className="inline-flex h-9 items-center rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700"
                        >
                          推进阶段
                        </button>
                      )}
                      {canWrite && !readOnly && !opp.converted_order_id && !opp.is_closed_lost && (
                        <button
                          type="button"
                          onClick={() => void openConvertOrderModal(opp)}
                          className="inline-flex h-9 items-center rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white"
                        >
                          转外贸单
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <PaginationBar page={page} size={pageSize} total={total} onPageChange={setPage} />
            </>
          )}
        </div>
      )}

      {/* Opportunity Detail Slide-Over Drawer */}
      <SlideDrawer
        open={Boolean(selectedOpp)}
        onClose={() => setSelectedOpp(null)}
        title={selectedOpp?.title || ''}
        subtitle={
          selectedOpp
            ? `${selectedOpp.opp_no} · 客户：${selectedOpp.customer_name || '未关联'} · 预计成交：${formatDate(selectedOpp.expected_close_date)}`
            : ''
        }
        headerBadge={
          selectedOpp && (
            <div className="flex items-center gap-1.5">
              <span
                className="inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold text-white"
                style={{ backgroundColor: selectedOpp.stage_color || '#2F567E' }}
              >
                {selectedOpp.stage_name} ({Math.round(selectedOpp.probability)}%)
              </span>
              <DocumentStatusBadge businessStatus={selectedOpp.status} />
            </div>
          )
        }
        headerActions={
          selectedOpp &&
          canWrite &&
          !readOnly && (
            <>
              <button
                type="button"
                onClick={() => openStageModal(selectedOpp)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                推进阶段
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
              {!selectedOpp.converted_order_id && !selectedOpp.is_closed_lost && (
                <button
                  type="button"
                  onClick={() => void openConvertOrderModal(selectedOpp)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white hover:bg-[#254566]"
                >
                  <BriefcaseBusiness className="h-3.5 w-3.5" />
                  一键转外贸报价 / 订单
                </button>
              )}
              <button
                type="button"
                onClick={() => openEditModal(selectedOpp)}
                className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Edit3 className="h-3.5 w-3.5" />
                编辑
              </button>
            </>
          )
        }
      >
        {detailLoading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在加载商机详情...
          </div>
        ) : (
          selectedOpp && (
            <>
              {/* Converted Trade Order Deep-Link Banner */}
              {selectedOpp.converted_order_id && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-2.5 text-xs text-indigo-900">
                  <span className="flex items-center gap-2 font-medium">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-indigo-600" />
                    已关联生成外贸报价 / 订单：
                    <strong className="font-mono">
                      {selectedOpp.converted_order_no || `#${selectedOpp.converted_order_id}`}
                    </strong>
                  </span>
                  <Link
                    href={`/trade?view=orders&orderId=${selectedOpp.converted_order_id}`}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    跳转外贸单据查看
                    <ExternalLink className="h-3.5 w-3.5" />
                  </Link>
                </div>
              )}

              {selectedOpp.is_closed_lost && (
                <div className="rounded-xl border border-rose-200 bg-rose-50/70 px-4 py-3 text-xs text-rose-900">
                  <div className="font-semibold">丢单复盘记录</div>
                  <div className="mt-1 space-y-0.5">
                    <div>丢单原因：{selectedOpp.lost_reason || '-'}</div>
                    <div>竞争对手：{selectedOpp.competitor_names || '-'}</div>
                    {selectedOpp.lost_detail && <div>详细说明：{selectedOpp.lost_detail}</div>}
                  </div>
                </div>
              )}

              {/* Connections Bar */}
              <DocumentConnectionsBar
                doctype="crm_opportunity"
                docId={selectedOpp.id}
                docNo={selectedOpp.opp_no}
                targets={[
                  {
                    doctype: 'trade_order',
                    label: '外贸报价 / 订单',
                    module_key: 'trade',
                    onCreate:
                      !selectedOpp.converted_order_id && !selectedOpp.is_closed_lost
                        ? () => void openConvertOrderModal(selectedOpp)
                        : undefined,
                    disableCreate:
                      Boolean(selectedOpp.converted_order_id) || selectedOpp.is_closed_lost,
                  },
                  {
                    doctype: 'crm_lead',
                    label: '来源线索',
                    module_key: 'crm',
                    disableCreate: true,
                  },
                ]}
              />

              {/* Drawer Sub Tabs */}
              <div className="flex items-center gap-1 border-b border-slate-200 pb-2">
                {(
                  [
                    ['info', '商机概况'],
                    ['items', `意向明细 (${selectedOpp.items?.length || 0})`],
                    ['followups', `跟进记录 (${selectedOpp.activities?.length || 0})`],
                    ['timeline', '操作时间线与评论'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setDrawerTab(key)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                      drawerTab === key
                        ? 'bg-[#2F567E] text-white'
                        : 'text-slate-600 hover:bg-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {drawerTab === 'info' && (
                <div className="space-y-4">
                  <section className="rounded-xl border border-slate-200/80 bg-white p-4">
                    <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-3">
                      <div>
                        <dt className="text-slate-400">预计成交金额（原币）</dt>
                        <dd className="mt-0.5 font-mono text-sm font-bold text-slate-900">
                          {formatMoney(selectedOpp.expected_amount, selectedOpp.currency)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">折合人民币 (CNY)</dt>
                        <dd className="mt-0.5 font-mono text-sm font-semibold text-slate-800">
                          {formatMoney(selectedOpp.expected_amount_cny, 'CNY')}
                          <span className="ml-1 text-[10px] font-normal text-slate-400">
                            (汇率 {selectedOpp.exchange_rate_cny})
                          </span>
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">加权预测额 (CNY)</dt>
                        <dd className="mt-0.5 font-mono text-sm font-bold text-[#2F567E]">
                          {formatMoney(selectedOpp.weighted_amount_cny, 'CNY')}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">关联正式客户</dt>
                        <dd className="mt-0.5 font-medium text-slate-800">
                          {selectedOpp.customer_name || '-'}
                          {selectedOpp.customer_code ? ` (${selectedOpp.customer_code})` : ''}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">负责人 / 渠道来源</dt>
                        <dd className="mt-0.5 font-medium text-slate-800">
                          {formatUserDisplayName(selectedOpp.owner_name) || '-'} ·{' '}
                          {getLeadSourceLabel(selectedOpp.source)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">首次响应耗时</dt>
                        <dd className="mt-0.5 font-medium text-slate-800">
                          {formatDurationSeconds(selectedOpp.first_response_seconds)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">主要竞争对手</dt>
                        <dd className="mt-0.5 font-medium text-slate-800">
                          {selectedOpp.competitor_names || '-'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">下次跟进提醒</dt>
                        <dd className="mt-0.5 font-medium text-slate-800">
                          {formatDateTime(selectedOpp.next_followup_at)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">创建时间</dt>
                        <dd className="mt-0.5 font-medium text-slate-800">
                          {formatDateTime(selectedOpp.created_at)}
                        </dd>
                      </div>
                    </dl>
                    {selectedOpp.notes && (
                      <div className="mt-3 rounded-lg bg-slate-50 p-3 text-xs leading-5 text-slate-600">
                        <span className="font-semibold text-slate-700">商机备注：</span>
                        {selectedOpp.notes}
                      </div>
                    )}
                  </section>

                  <CustomFieldsSection
                    doctype="crm_opportunity"
                    value={selectedOpp.custom_fields}
                    readOnly
                  />
                </div>
              )}

              {drawerTab === 'items' && (
                <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
                  {!selectedOpp.items || selectedOpp.items.length === 0 ? (
                    <div className="py-10 text-center text-xs text-slate-400">
                      暂未录入意向商品明细，点击右上角「编辑」可添加商品与参考单价
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                            <th className="px-3 py-2.5">#</th>
                            <th className="px-3 py-2.5">SKU / 品名规格</th>
                            <th className="px-3 py-2.5 text-right">数量</th>
                            <th className="px-3 py-2.5 text-right">预计单价</th>
                            <th className="px-3 py-2.5 text-right">小计金额</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {selectedOpp.items.map((it, idx) => (
                            <tr key={it.id || idx}>
                              <td className="px-3 py-2.5 text-slate-400">{it.line_no || idx + 1}</td>
                              <td className="px-3 py-2.5">
                                <div className="font-medium text-slate-900">
                                  {it.sku ? `[${it.sku}] ` : ''}
                                  {it.product_name}
                                </div>
                                {it.specification && (
                                  <div className="text-[11px] text-slate-500">{it.specification}</div>
                                )}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                                {it.qty} {it.unit}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                                {formatMoney(it.expected_price, selectedOpp.currency)}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums">
                                {formatMoney(it.amount, selectedOpp.currency)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              )}

              {drawerTab === 'followups' && (
                <section className="rounded-xl border border-slate-200/80 bg-white p-4 space-y-3">
                  {canWrite && !readOnly && (
                    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/50 p-3">
                      <textarea
                        rows={2}
                        value={followupText}
                        onChange={(e) => setFollowupText(e.target.value)}
                        placeholder="记录本次商机沟通要点、方案反馈或价格谈判进展..."
                        className={TEXTAREA_CLS}
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="flex items-center gap-2 text-xs text-slate-600">
                          <span>下次跟进提醒：</span>
                          <input
                            type="datetime-local"
                            value={followupNext}
                            onChange={(e) => setFollowupNext(e.target.value)}
                            className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs outline-none focus:border-[#2F567E]"
                          />
                        </label>
                        <button
                          type="button"
                          disabled={!followupText.trim() || savingFollowup}
                          onClick={() => void handleAddOppFollowup()}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
                        >
                          <MessageSquarePlus className="h-3.5 w-3.5" />
                          登记跟进
                        </button>
                      </div>
                    </div>
                  )}

                  {selectedOpp.activities && selectedOpp.activities.length > 0 ? (
                    <ul className="space-y-2">
                      {selectedOpp.activities.map((act) => (
                        <li key={act.id} className="rounded-lg border border-slate-100 bg-slate-50/60 p-3 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                (ACTIVITY_TYPE_MAP[act.activity_type] || ACTIVITY_TYPE_MAP.followup).cls
                              }`}
                            >
                              {(ACTIVITY_TYPE_MAP[act.activity_type] || ACTIVITY_TYPE_MAP.followup).label}
                            </span>
                            <span className="text-[11px] text-slate-400 tabular-nums">
                              {formatUserDisplayName(act.owner_name)} · {formatDateTime(act.created_at)}
                            </span>
                          </div>
                          <p className="mt-1.5 whitespace-pre-wrap text-slate-700">{act.summary}</p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="py-6 text-center text-xs text-slate-400">暂无跟进记录</div>
                  )}
                </section>
              )}

              {drawerTab === 'timeline' && (
                <DocumentTimeline doctype="crm_opportunity" docId={selectedOpp.id} />
              )}
            </>
          )
        )}
      </SlideDrawer>

      {/* Create / Edit Opportunity Modal */}
      <DialogModal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingOpp ? `编辑商机 · ${editingOpp.opp_no}` : '新建销售商机'}
        subtitle="维护预计成交额、赢率、预计成交日与意向产品明细，自动计算加权销售预测额"
        maxWidthClass="max-w-3xl"
        footer={
          <>
            <button
              type="button"
              onClick={() => setEditorOpen(false)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveOpp()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {editingOpp ? '保存修改' : '确认创建'}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block sm:col-span-2">
              <span className="mb-1 block text-xs font-medium text-slate-700">
                商机名称 / 项目标题 <span className="text-rose-500">*</span>
              </span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：北美医疗器械外壳 Q3 批量采购"
                className={INPUT_CLS}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">关联正式客户</span>
              <select
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                className={INPUT_CLS}
              >
                <option value="">暂不绑定 / 后续指定</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.customer_code ? `[${c.customer_code}] ` : ''}
                    {c.name}
                    {c.company_name ? ` (${c.company_name})` : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">商机阶段</span>
              <select
                value={stageId}
                onChange={(e) => {
                  const sid = e.target.value
                  setStageId(sid)
                  const st = stages.find((s) => String(s.id) === sid)
                  if (st) setProbability(String(st.default_probability))
                }}
                className={INPUT_CLS}
              >
                {stages.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.default_probability}%)
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">赢率 (%)</span>
              <input
                type="number"
                min={0}
                max={100}
                value={probability}
                onChange={(e) => setProbability(e.target.value)}
                className={`${INPUT_CLS} tabular-nums`}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">预计成交日期</span>
              <input
                type="date"
                value={expectedCloseDate}
                onChange={(e) => setExpectedCloseDate(e.target.value)}
                className={INPUT_CLS}
              />
            </label>
            <div className="grid grid-cols-3 gap-2">
              <label className="col-span-2 block">
                <span className="mb-1 block text-xs font-medium text-slate-700">
                  预计金额{linesTotal > 0 ? `（明细合计 ${linesTotal.toFixed(2)}）` : ''}
                </span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={expectedAmount}
                  onChange={(e) => setExpectedAmount(e.target.value)}
                  placeholder={linesTotal > 0 ? String(linesTotal) : '0.00'}
                  className={`${INPUT_CLS} tabular-nums`}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-700">币种</span>
                <select
                  value={currency}
                  onChange={(e) => {
                    const nextCur = e.target.value
                    setCurrency(nextCur)
                    setFxRate(String(DEFAULT_FX[nextCur] || 7.2))
                  }}
                  className={INPUT_CLS}
                >
                  <option value="USD">USD</option>
                  <option value="CNY">CNY</option>
                  <option value="EUR">EUR</option>
                  <option value="GBP">GBP</option>
                </select>
              </label>
            </div>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">折合人民币汇率</span>
              <input
                type="number"
                min={0.01}
                step="0.0001"
                value={fxRate}
                onChange={(e) => setFxRate(e.target.value)}
                className={`${INPUT_CLS} tabular-nums`}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">商机来源</span>
              <select
                value={source}
                onChange={(e) => setSource(e.target.value)}
                className={INPUT_CLS}
              >
                {LEAD_SOURCE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">潜在竞争对手（选填）</span>
              <input
                type="text"
                value={competitorNames}
                onChange={(e) => setCompetitorNames(e.target.value)}
                placeholder="例如：XX 电子 / 越南工厂"
                className={INPUT_CLS}
              />
            </label>
          </div>

          {/* Opportunity Items Editor */}
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">意向商品明细（选填，转外贸单时自动带入）</span>
              <button
                type="button"
                onClick={() => setLines((prev) => [...prev, emptyLine()])}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-[#2F567E] hover:bg-slate-50"
              >
                <Plus className="h-3 w-3" />
                添加明细行
              </button>
            </div>
            {lines.length === 0 ? (
              <div className="py-3 text-center text-[11px] text-slate-400">
                可点击「添加明细行」录入意向产品 SKU、数量与目标单价
              </div>
            ) : (
              <div className="space-y-2">
                {lines.map((row, idx) => (
                  <div
                    key={idx}
                    className="grid gap-2 rounded-lg border border-slate-200 bg-white p-2.5 sm:grid-cols-12"
                  >
                    {wmsItems.length > 0 && (
                      <select
                        value={row.item_id ? String(row.item_id) : ''}
                        onChange={(e) => {
                          const found = wmsItems.find((w) => String(w.id) === e.target.value)
                          if (found) {
                            setLines((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? {
                                      ...item,
                                      item_id: found.id,
                                      sku: found.item_code,
                                      product_name: found.item_name,
                                      specification: found.specification || item.specification,
                                      unit: found.stock_uom || item.unit,
                                      expected_price:
                                        found.default_sell_price ?? item.expected_price,
                                    }
                                  : item,
                              ),
                            )
                          }
                        }}
                        className="h-8 rounded-md border border-slate-200 px-2 text-xs sm:col-span-12"
                      >
                        <option value="">从物料库快速带入（选填）...</option>
                        {wmsItems.map((w) => (
                          <option key={w.id} value={w.id}>
                            [{w.item_code}] {w.item_name}
                          </option>
                        ))}
                      </select>
                    )}
                    <input
                      type="text"
                      value={row.sku}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((it, i) => (i === idx ? { ...it, sku: e.target.value } : it)),
                        )
                      }
                      placeholder="SKU / 型号"
                      className="h-8 rounded-md border border-slate-200 px-2 text-xs sm:col-span-3"
                    />
                    <input
                      type="text"
                      value={row.product_name}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((it, i) =>
                            i === idx ? { ...it, product_name: e.target.value } : it,
                          ),
                        )
                      }
                      placeholder="产品名称 *"
                      className="h-8 rounded-md border border-slate-200 px-2 text-xs sm:col-span-4"
                    />
                    <input
                      type="number"
                      min={0.01}
                      value={row.qty}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((it, i) =>
                            i === idx ? { ...it, qty: Number(e.target.value) || 0 } : it,
                          ),
                        )
                      }
                      placeholder="数量"
                      className="h-8 rounded-md border border-slate-200 px-2 text-right text-xs tabular-nums sm:col-span-2"
                    />
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={row.expected_price}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((it, i) =>
                            i === idx ? { ...it, expected_price: Number(e.target.value) || 0 } : it,
                          ),
                        )
                      }
                      placeholder="单价"
                      className="h-8 rounded-md border border-slate-200 px-2 text-right text-xs tabular-nums sm:col-span-2"
                    />
                    <button
                      type="button"
                      onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label="删除明细行"
                      className="inline-flex h-8 items-center justify-center rounded-md text-slate-400 hover:bg-rose-50 hover:text-rose-600 sm:col-span-1"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">商机备注</span>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="选填"
              className={TEXTAREA_CLS}
            />
          </label>

          <CustomFieldsSection
            doctype="crm_opportunity"
            value={customFields}
            onChange={setCustomFields}
          />
        </div>
      </DialogModal>

      {/* Stage Transition Modal (Enforces Mandatory Competitor & Lost Reason on Closed Lost) */}
      <DialogModal
        open={Boolean(stageTarget)}
        onClose={() => setStageTarget(null)}
        title="推进商机阶段"
        subtitle={stageTarget ? `${stageTarget.opp_no} · ${stageTarget.title}` : ''}
        maxWidthClass="max-w-lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setStageTarget(null)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={transitioning}
              onClick={() => void handleStageTransition()}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-semibold text-white disabled:opacity-50 ${
                selectedTargetStage?.is_closed_lost
                  ? 'bg-rose-600 hover:bg-rose-700'
                  : 'bg-[#2F567E] hover:bg-[#254566]'
              }`}
            >
              {transitioning && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              确认推进
            </button>
          </>
        }
      >
        <div className="space-y-3.5">
          <div>
            <span className="mb-1.5 block text-xs font-medium text-slate-700">选择目标阶段</span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {stages.map((st) => {
                const active = String(st.id) === nextStageId
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => {
                      setNextStageId(String(st.id))
                      setNextProb(String(st.default_probability))
                    }}
                    className={`flex flex-col items-start rounded-xl border p-2.5 text-left text-xs transition ${
                      active
                        ? 'border-[#2F567E] bg-[#2F567E]/8 ring-1 ring-[#2F567E]/25'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: st.color || '#2F567E' }}
                      />
                      {st.name}
                    </div>
                    <span className="mt-0.5 text-[11px] tabular-nums text-slate-400">
                      默认赢率 {Math.round(st.default_probability)}%
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">调整赢率 (%)</span>
            <input
              type="number"
              min={0}
              max={100}
              value={nextProb}
              onChange={(e) => setNextProb(e.target.value)}
              className={`${INPUT_CLS} tabular-nums`}
            />
          </label>

          {selectedTargetStage?.is_closed_lost && (
            <div className="space-y-3 rounded-xl border border-rose-200 bg-rose-50/60 p-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-rose-800">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                丢单关闭必须填写竞争对手与丢单原因（用于销售漏斗复盘）
              </div>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-rose-900">
                  主要竞争对手 <span className="text-rose-600">*</span>
                </span>
                <input
                  type="text"
                  value={lostCompetitor}
                  onChange={(e) => setLostCompetitor(e.target.value)}
                  placeholder="例如：深圳XX科技 / 印度工厂 / 客户内部取消"
                  className={INPUT_CLS}
                />
              </label>
              <div>
                <span className="mb-1 block text-xs font-medium text-rose-900">
                  丢单原因 <span className="text-rose-600">*</span>
                </span>
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {LOST_REASON_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setLostReason(preset)}
                      className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                        lostReason === preset
                          ? 'border-rose-500 bg-rose-600 text-white'
                          : 'border-rose-200 bg-white text-rose-800 hover:bg-rose-100'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={lostReason}
                  onChange={(e) => setLostReason(e.target.value)}
                  placeholder="可点选上方标签或手动输入核心丢单原因"
                  className={INPUT_CLS}
                />
              </div>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-rose-900">丢单复盘详情（选填）</span>
                <textarea
                  rows={2}
                  value={lostDetail}
                  onChange={(e) => setLostDetail(e.target.value)}
                  placeholder="补充价格差距、交期要求或后续二次开发时机..."
                  className={TEXTAREA_CLS}
                />
              </label>
            </div>
          )}

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">阶段推进说明（选填）</span>
            <input
              type="text"
              value={transitionNote}
              onChange={(e) => setTransitionNote(e.target.value)}
              placeholder="记录本次阶段变更的关键里程碑..."
              className={INPUT_CLS}
            />
          </label>
        </div>
      </DialogModal>

      {/* One-Click Convert to Trade Quote / Order Modal */}
      <DialogModal
        open={Boolean(convertTarget)}
        onClose={() => setConvertTarget(null)}
        title="一键转为外贸报价 / 订单"
        subtitle={
          convertTarget
            ? `商机 ${convertTarget.opp_no} 将在 /trade 外贸供应链创建正式业务单并双向回写关联单号`
            : ''
        }
        maxWidthClass="max-w-lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setConvertTarget(null)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={converting}
              onClick={() => void handleConvertOrder()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
            >
              {converting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              确认生成外贸单
            </button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block sm:col-span-2">
            <span className="mb-1 block text-xs font-medium text-slate-700">
              关联正式客户 <span className="text-rose-500">*</span>
            </span>
            <select
              value={convCustomerId}
              onChange={(e) => setConvCustomerId(e.target.value)}
              className={INPUT_CLS}
            >
              <option value="">请选择正式客户...</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.customer_code ? `[${c.customer_code}] ` : ''}
                  {c.name}
                  {c.company_name ? ` (${c.company_name})` : ''}
                </option>
              ))}
            </select>
          </label>

          <label className="block sm:col-span-2">
            <span className="mb-1 block text-xs font-medium text-slate-700">外贸业务单标题</span>
            <input
              type="text"
              value={convTitle}
              onChange={(e) => setConvTitle(e.target.value)}
              className={INPUT_CLS}
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">初始进入外贸阶段</span>
            <select
              value={convStage}
              onChange={(e) => setConvStage(e.target.value as 'inquiry' | 'quotation')}
              className={INPUT_CLS}
            >
              <option value="quotation">客户报价阶段 (Quotation)</option>
              <option value="inquiry">询盘接单阶段 (Inquiry)</option>
            </select>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">贸易条款 (Incoterm)</span>
            <select
              value={convIncoterm}
              onChange={(e) => setConvIncoterm(e.target.value)}
              className={INPUT_CLS}
            >
              {INCOTERM_OPTIONS.map((term) => (
                <option key={term} value={term}>
                  {term}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">目的国家 / 地区</span>
            <input
              type="text"
              value={convCountry}
              onChange={(e) => setConvCountry(e.target.value)}
              placeholder="例如：United States"
              className={INPUT_CLS}
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">付款条款</span>
            <input
              type="text"
              value={convPaymentTerms}
              onChange={(e) => setConvPaymentTerms(e.target.value)}
              className={INPUT_CLS}
            />
          </label>

          {blanketOptions.length > 0 && (
            <label className="block sm:col-span-2">
              <span className="mb-1 block text-xs font-medium text-slate-700">
                关联年度框架协议（选填）
              </span>
              <select
                value={convBlanketId}
                onChange={(e) => setConvBlanketId(e.target.value)}
                className={INPUT_CLS}
              >
                <option value="">不关联框架协议</option>
                {blanketOptions.map((b) => (
                  <option key={b.id} value={b.id}>
                    [{b.blanket_no}] {b.title || b.customer_name}（有效期至 {formatDate(b.to_date)}）
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="block sm:col-span-2">
            <span className="mb-1 block text-xs font-medium text-slate-700">转单备注</span>
            <textarea
              rows={2}
              value={convNotes}
              onChange={(e) => setConvNotes(e.target.value)}
              placeholder="选填"
              className={TEXTAREA_CLS}
            />
          </label>
        </div>
      </DialogModal>
    </div>
  )
}
