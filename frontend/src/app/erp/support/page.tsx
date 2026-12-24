'use client'

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import {
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Edit3,
  Headphones,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Wrench,
} from 'lucide-react'
import {
  DocumentStatusBadge,
  ErpModuleShell,
  usePlatform,
  type ErpKpiCard,
} from '@/components/platform'
import { isReadOnlyImpersonation } from '@/lib/auth'
import opsApi from '@/lib/erp/opsApi'
import { formatUserDisplayName } from '@/lib/formatUserName'
import type {
  ErpMaintenanceCompleteVisitInput,
  ErpMaintenanceSchedule,
  ErpMaintenanceScheduleInput,
  ErpProject,
  ErpSupportDashboard,
  ErpSupportSLA,
  ErpSupportSLAInput,
  ErpSupportTicket,
  ErpSupportTicketInput,
  ErpWarrantyRMA,
  ErpWarrantyRMAInput,
  OpsCustomerOption,
  OpsOrderOption,
  OpsUserOption,
} from '@/types/erpOps'
import {
  OPS_PRIMARY_BTN,
  OPS_SELECT_CLASS,
  OpsEmptyState,
  OpsLoadingState,
  OpsNoticeBanner,
  OpsReadOnlyBanner,
  formatDateShort,
  formatMoney,
  type OpsBannerMessage,
} from '@/components/erp/projects/OpsSharedUi'
import { PRIORITY_LABEL } from '@/components/erp/projects/ProjectWbsViews'
import { SlaCountdownBadge } from '@/components/erp/support/SlaBadge'
import {
  RmaDetailDrawer,
  TicketDetailDrawer,
} from '@/components/erp/support/SupportDetailDrawers'
import {
  CompleteVisitModal,
  MAINT_FREQ_LABELS,
  MaintenanceScheduleModal,
  RMA_STATUS_LABELS,
  RMA_TYPE_LABELS,
  RmaFormModal,
  SlaPolicyModal,
  TICKET_CATEGORY_LABELS,
  TICKET_STATUS_LABELS,
  TicketFormModal,
  WARRANTY_STATUS_LABELS,
} from '@/components/erp/support/SupportModals'

type SupportTab = 'tickets' | 'rma' | 'slas' | 'maintenance'

function SupportPageInner() {
  const searchParams = useSearchParams()
  const { can, isAdmin, isModuleEnabled } = usePlatform()
  const readOnly = isReadOnlyImpersonation()

  const canCreate = !readOnly && (isAdmin || can('support', 'create'))
  const canWrite = !readOnly && (isAdmin || can('support', 'write'))
  const canDelete = !readOnly && (isAdmin || can('support', 'delete'))
  const wmsEnabled = isModuleEnabled('wms')

  const [activeTab, setActiveTab] = useState<SupportTab>('tickets')
  const [search, setSearch] = useState('')
  const [ticketStatusFilter, setTicketStatusFilter] = useState('')
  const [ticketPriorityFilter, setTicketPriorityFilter] = useState('')
  const [rmaStatusFilter, setRmaStatusFilter] = useState('')
  const [rmaTypeFilter, setRmaTypeFilter] = useState('')

  const [dashboard, setDashboard] = useState<ErpSupportDashboard | null>(null)
  const [tickets, setTickets] = useState<ErpSupportTicket[]>([])
  const [rmas, setRmas] = useState<ErpWarrantyRMA[]>([])
  const [slas, setSlas] = useState<ErpSupportSLA[]>([])
  const [schedules, setSchedules] = useState<ErpMaintenanceSchedule[]>([])

  const [users, setUsers] = useState<OpsUserOption[]>([])
  const [customers, setCustomers] = useState<OpsCustomerOption[]>([])
  const [orders, setOrders] = useState<OpsOrderOption[]>([])
  const [projects, setProjects] = useState<ErpProject[]>([])
  const [wmsItems, setWmsItems] = useState<Array<{ id: number; item_code: string; item_name: string }>>([])
  const [wmsWarehouses, setWmsWarehouses] = useState<Array<{ id: number; name: string; code?: string }>>([])

  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [banner, setBanner] = useState<OpsBannerMessage | null>(null)

  // Drawers
  const [selectedTicketId, setSelectedTicketId] = useState<number | null>(null)
  const [selectedRmaId, setSelectedRmaId] = useState<number | null>(null)

  // Modals
  const [ticketModalOpen, setTicketModalOpen] = useState(false)
  const [editingTicket, setEditingTicket] = useState<ErpSupportTicket | null>(null)
  const [prefillOrderId, setPrefillOrderId] = useState<number | null>(null)

  const [rmaModalOpen, setRmaModalOpen] = useState(false)
  const [editingRma, setEditingRma] = useState<ErpWarrantyRMA | null>(null)
  const [prefillTicketForRma, setPrefillTicketForRma] = useState<ErpSupportTicket | null>(null)

  const [slaModalOpen, setSlaModalOpen] = useState(false)
  const [editingSla, setEditingSla] = useState<ErpSupportSLA | null>(null)

  const [maintModalOpen, setMaintModalOpen] = useState(false)
  const [editingMaint, setEditingMaint] = useState<ErpMaintenanceSchedule | null>(null)
  const [visitSchedule, setVisitSchedule] = useState<ErpMaintenanceSchedule | null>(null)

  const showBanner = useCallback((tone: OpsBannerMessage['tone'], text: string) => {
    setBanner({ tone, text })
  }, [])

  // Load lookup options once
  useEffect(() => {
    let active = true
    void Promise.all([
      opsApi.listShareableUsers(),
      opsApi.listTradeCustomers(),
      opsApi.listTradeOrders(),
      isModuleEnabled('projects')
        ? opsApi.listProjects({ page: 1, size: 100 }).then((r) => (r.code === 0 ? r.data?.list || [] : []))
        : Promise.resolve([]),
      wmsEnabled ? opsApi.listWmsItems() : Promise.resolve([]),
      wmsEnabled ? opsApi.listWmsWarehouses() : Promise.resolve([]),
    ]).then(([u, c, o, p, wi, ww]) => {
      if (!active) return
      setUsers(u)
      setCustomers(c)
      setOrders(o)
      setProjects(p)
      setWmsItems(wi)
      setWmsWarehouses(ww)
    })
    return () => {
      active = false
    }
  }, [isModuleEnabled, wmsEnabled])

  const loadAll = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true)
      else setLoading(true)
      try {
        const [dashRes, tRes, rRes, sRes, mRes] = await Promise.all([
          opsApi.getSupportDashboard(),
          opsApi.listSupportTickets({
            search: activeTab === 'tickets' ? search.trim() || undefined : undefined,
            status: ticketStatusFilter || undefined,
            priority: ticketPriorityFilter || undefined,
            page: 1,
            size: 100,
          }),
          opsApi.listWarrantyRMAs({
            search: activeTab === 'rma' ? search.trim() || undefined : undefined,
            status: rmaStatusFilter || undefined,
            rma_type: rmaTypeFilter || undefined,
            page: 1,
            size: 100,
          }),
          opsApi.listSupportSLAs(),
          opsApi.listMaintenanceSchedules(),
        ])
        if (dashRes.code === 0 && dashRes.data) setDashboard(dashRes.data)
        if (tRes.code === 0 && Array.isArray(tRes.data?.list)) setTickets(tRes.data.list)
        if (rRes.code === 0 && Array.isArray(rRes.data?.list)) setRmas(rRes.data.list)
        if (sRes.code === 0 && Array.isArray(sRes.data)) setSlas(sRes.data)
        if (mRes.code === 0 && Array.isArray(mRes.data)) setSchedules(mRes.data)
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [activeTab, rmaStatusFilter, rmaTypeFilter, search, ticketPriorityFilter, ticketStatusFilter],
  )

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  // URL deep links (supports both ?from_doctype=trade_order&from_id= and ?trade_order_id= from Trade bridge)
  useEffect(() => {
    const tabParam = searchParams.get('tab')
    const idParam = Number(searchParams.get('id') || 0)
    const actionParam = searchParams.get('action')
    const fromDoctype = searchParams.get('from_doctype')
    const fromId = Number(searchParams.get('from_id') || 0)
    const tradeOrderIdParam = Number(searchParams.get('trade_order_id') || 0)

    if (tabParam === 'rma') setActiveTab('rma')
    else if (tabParam === 'slas') setActiveTab('slas')
    else if (tabParam === 'maintenance') setActiveTab('maintenance')
    else if (tabParam === 'tickets') setActiveTab('tickets')

    if (idParam > 0) {
      if (tabParam === 'rma') setSelectedRmaId(idParam)
      else setSelectedTicketId(idParam)
    }

    const linkedOrderId =
      tradeOrderIdParam > 0
        ? tradeOrderIdParam
        : fromDoctype === 'trade_order' && fromId > 0
          ? fromId
          : 0

    if ((actionParam === 'new' || tradeOrderIdParam > 0) && canCreate) {
      if (linkedOrderId > 0) {
        setPrefillOrderId(linkedOrderId)
      }
      if (tabParam === 'rma') {
        setEditingRma(null)
        setPrefillTicketForRma(null)
        setRmaModalOpen(true)
      } else {
        setEditingTicket(null)
        setTicketModalOpen(true)
      }
    }
  }, [canCreate, searchParams])

  const selectedTicketIndex = useMemo(
    () => tickets.findIndex((t) => t.id === selectedTicketId),
    [selectedTicketId, tickets],
  )
  const selectedTicket = selectedTicketIndex >= 0 ? tickets[selectedTicketIndex] : null
  const selectedRma = useMemo(
    () => rmas.find((r) => r.id === selectedRmaId) || null,
    [rmas, selectedRmaId],
  )

  const kpiCards = useMemo<ErpKpiCard[]>(
    () => [
      {
        id: 'open_tickets',
        label: '活跃售后工单',
        value: (dashboard?.open_tickets ?? 0) + (dashboard?.in_progress_tickets ?? 0),
        hint: `待受理 ${dashboard?.open_tickets ?? 0} · 挂起暂停 ${dashboard?.on_hold_tickets ?? 0}`,
        tone: 'sky',
        icon: Headphones,
        onClick: () => setActiveTab('tickets'),
      },
      {
        id: 'sla_rate',
        label: 'SLA 时效达标率',
        value: `${(dashboard?.sla_compliance_pct ?? 100).toFixed(1)}%`,
        hint:
          (dashboard?.breached_tickets ?? 0) > 0
            ? `超时工单 ${dashboard?.breached_tickets} 单`
            : '无超时违约工单',
        tone: (dashboard?.breached_tickets ?? 0) > 0 ? 'rose' : 'emerald',
        icon: (dashboard?.breached_tickets ?? 0) > 0 ? ShieldAlert : CheckCircle2,
      },
      {
        id: 'active_rmas',
        label: '处理中 RMA',
        value: dashboard?.active_rmas ?? 0,
        hint: `累计已办结 ${dashboard?.resolved_rmas ?? 0} 单`,
        tone: 'amber',
        icon: RotateCcw,
        onClick: () => setActiveTab('rma'),
      },
      {
        id: 'maintenance',
        label: '30 天内待巡检',
        value: dashboard?.upcoming_maintenance ?? 0,
        hint: `有效维保计划 ${schedules.filter((s) => s.status === 'active').length} 项`,
        tone: 'indigo',
        icon: CalendarClock,
        onClick: () => setActiveTab('maintenance'),
      },
    ],
    [dashboard, schedules],
  )

  const handleSaveTicket = async (payload: ErpSupportTicketInput) => {
    const res = editingTicket
      ? await opsApi.updateSupportTicket(editingTicket.id, payload)
      : await opsApi.createSupportTicket(payload)
    if (res.code !== 0) throw new Error(res.message || '保存工单失败')
    showBanner('success', editingTicket ? '工单已更新' : `售后工单 ${res.data?.ticket_no} 已创建并启动 SLA 计时`)
    await loadAll(true)
  }

  const handleDeleteTicket = async (t: ErpSupportTicket) => {
    if (!window.confirm(`确定删除售后工单 ${t.ticket_no} 吗？`)) return
    const res = await opsApi.deleteSupportTicket(t.id)
    if (res.code !== 0) {
      showBanner('error', res.message || '删除工单失败')
      return
    }
    if (selectedTicketId === t.id) setSelectedTicketId(null)
    showBanner('success', `已删除工单 ${t.ticket_no}`)
    await loadAll(true)
  }

  const handleSaveRma = async (payload: ErpWarrantyRMAInput) => {
    const res = editingRma
      ? await opsApi.updateWarrantyRMA(editingRma.id, payload)
      : await opsApi.createWarrantyRMA(payload)
    if (res.code !== 0) throw new Error(res.message || '保存 RMA 失败')
    showBanner('success', editingRma ? 'RMA 单已更新' : `RMA 单 ${res.data?.rma_no} 已创建`)
    await loadAll(true)
  }

  const handleDeleteRma = async (r: ErpWarrantyRMA) => {
    if (!window.confirm(`确定删除 RMA 单 ${r.rma_no} 吗？`)) return
    const res = await opsApi.deleteWarrantyRMA(r.id)
    if (res.code !== 0) {
      showBanner('error', res.message || '删除 RMA 失败')
      return
    }
    if (selectedRmaId === r.id) setSelectedRmaId(null)
    showBanner('success', `已删除 RMA 单 ${r.rma_no}`)
    await loadAll(true)
  }

  const handleSaveSla = async (payload: ErpSupportSLAInput) => {
    const res = editingSla
      ? await opsApi.updateSupportSLA(editingSla.id, payload)
      : await opsApi.createSupportSLA(payload)
    if (res.code !== 0) throw new Error(res.message || '保存 SLA 策略失败')
    showBanner('success', editingSla ? 'SLA 服务协议已更新' : '已新增 SLA 服务协议')
    await loadAll(true)
  }

  const handleDeleteSla = async (s: ErpSupportSLA) => {
    if (!window.confirm(`确定删除 SLA 策略「${s.name}」吗？`)) return
    const res = await opsApi.deleteSupportSLA(s.id)
    if (res.code !== 0) {
      showBanner('error', res.message || '删除 SLA 策略失败')
      return
    }
    showBanner('success', '已删除 SLA 策略')
    await loadAll(true)
  }

  const handleSaveMaintenance = async (payload: ErpMaintenanceScheduleInput) => {
    const res = editingMaint
      ? await opsApi.updateMaintenanceSchedule(editingMaint.id, payload)
      : await opsApi.createMaintenanceSchedule(payload)
    if (res.code !== 0) throw new Error(res.message || '保存维保计划失败')
    showBanner('success', editingMaint ? '维保计划已更新' : '已创建定期维保巡检计划')
    await loadAll(true)
  }

  const handleCompleteVisit = async (payload: ErpMaintenanceCompleteVisitInput) => {
    if (!visitSchedule) return
    const res = await opsApi.completeMaintenanceVisit(visitSchedule.id, payload)
    if (res.code !== 0) throw new Error(res.message || '完成巡检失败')
    showBanner('success', `已完成 ${visitSchedule.schedule_no} 本次巡检，下次巡检日期已自动顺延`)
    await loadAll(true)
  }

  const handleDeleteMaintenance = async (m: ErpMaintenanceSchedule) => {
    if (!window.confirm(`确定删除维保计划「${m.title}」吗？`)) return
    const res = await opsApi.deleteMaintenanceSchedule(m.id)
    if (res.code !== 0) {
      showBanner('error', res.message || '删除维保计划失败')
      return
    }
    showBanner('success', '已删除维保计划')
    await loadAll(true)
  }

  return (
    <ErpModuleShell
      moduleKey="support"
      title="售后工单与 RMA"
      description="客服工单 SLA 工作日计时与挂起暂停、保修退换货 (RMA) 及设备定期维保巡检"
      tabs={[
        { id: 'tickets', label: '售后工单', count: tickets.length, icon: Headphones },
        { id: 'rma', label: '保修与 RMA', count: rmas.length, icon: RotateCcw },
        { id: 'slas', label: 'SLA 服务协议', count: slas.length, icon: SlidersHorizontal },
        { id: 'maintenance', label: '定期维保巡检', count: schedules.length, icon: Wrench },
      ]}
      activeTab={activeTab}
      onTabChange={(t) => setActiveTab(t as SupportTab)}
      kpiCards={kpiCards}
      search={activeTab === 'tickets' || activeTab === 'rma' ? search : undefined}
      onSearchChange={activeTab === 'tickets' || activeTab === 'rma' ? setSearch : undefined}
      searchPlaceholder={
        activeTab === 'rma' ? '搜索 RMA 单号、SKU、序列号或客户...' : '搜索工单号、主题、客户或反馈人...'
      }
      filters={
        activeTab === 'tickets' ? (
          <>
            <select
              aria-label="筛选工单状态"
              value={ticketStatusFilter}
              onChange={(e) => setTicketStatusFilter(e.target.value)}
              className={`${OPS_SELECT_CLASS} w-36`}
            >
              <option value="">全部状态</option>
              {Object.entries(TICKET_STATUS_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <select
              aria-label="筛选优先级"
              value={ticketPriorityFilter}
              onChange={(e) => setTicketPriorityFilter(e.target.value)}
              className={`${OPS_SELECT_CLASS} w-28`}
            >
              <option value="">全部优先级</option>
              <option value="urgent">紧急</option>
              <option value="high">高</option>
              <option value="normal">常规</option>
              <option value="low">低</option>
            </select>
          </>
        ) : activeTab === 'rma' ? (
          <>
            <select
              aria-label="筛选 RMA 状态"
              value={rmaStatusFilter}
              onChange={(e) => setRmaStatusFilter(e.target.value)}
              className={`${OPS_SELECT_CLASS} w-32`}
            >
              <option value="">全部状态</option>
              {Object.entries(RMA_STATUS_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <select
              aria-label="筛选处理方案"
              value={rmaTypeFilter}
              onChange={(e) => setRmaTypeFilter(e.target.value)}
              className={`${OPS_SELECT_CLASS} w-36`}
            >
              <option value="">全部处理方案</option>
              {Object.entries(RMA_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </>
        ) : undefined
      }
      savedViewDoctype={activeTab === 'tickets' ? 'support_ticket' : undefined}
      currentFilters={{ search, status: ticketStatusFilter, priority: ticketPriorityFilter }}
      onApplySavedView={(view) => {
        const f = view.filters_json || {}
        setSearch(typeof f.search === 'string' ? f.search : '')
        setTicketStatusFilter(typeof f.status === 'string' ? f.status : '')
        setTicketPriorityFilter(typeof f.priority === 'string' ? f.priority : '')
      }}
      onRefresh={() => void loadAll(true)}
      refreshing={refreshing}
      actions={
        canCreate ? (
          activeTab === 'rma' ? (
            <button
              type="button"
              onClick={() => {
                setEditingRma(null)
                setPrefillTicketForRma(null)
                setRmaModalOpen(true)
              }}
              className={OPS_PRIMARY_BTN}
            >
              <Plus className="h-3.5 w-3.5" />
              新建 RMA 单
            </button>
          ) : activeTab === 'slas' ? (
            <button
              type="button"
              onClick={() => {
                setEditingSla(null)
                setSlaModalOpen(true)
              }}
              className={OPS_PRIMARY_BTN}
            >
              <Plus className="h-3.5 w-3.5" />
              新建 SLA 策略
            </button>
          ) : activeTab === 'maintenance' ? (
            <button
              type="button"
              onClick={() => {
                setEditingMaint(null)
                setMaintModalOpen(true)
              }}
              className={OPS_PRIMARY_BTN}
            >
              <Plus className="h-3.5 w-3.5" />
              新建维保计划
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setEditingTicket(null)
                setPrefillOrderId(null)
                setTicketModalOpen(true)
              }}
              className={OPS_PRIMARY_BTN}
            >
              <Plus className="h-3.5 w-3.5" />
              新建售后工单
            </button>
          )
        ) : undefined
      }
    >
      <div className="space-y-3">
        <OpsReadOnlyBanner show={readOnly} />
        <OpsNoticeBanner banner={banner} onClose={() => setBanner(null)} />

        {loading ? (
          <OpsLoadingState label="正在加载售后与 RMA 数据..." />
        ) : activeTab === 'tickets' ? (
          tickets.length === 0 ? (
            <OpsEmptyState
              title="暂无售后客服工单"
              description="新建工单后自动匹配 SLA 时效策略；挂起等待客户时可自动暂停 SLA 计时。"
              action={
                canCreate ? (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingTicket(null)
                      setTicketModalOpen(true)
                    }}
                    className={OPS_PRIMARY_BTN}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    新建售后工单
                  </button>
                ) : undefined
              }
            />
          ) : (
            <>
              <div className="hidden overflow-hidden rounded-xl border border-slate-200/80 bg-white md:block">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                        <th className="px-4 py-2.5">工单号 / 主题</th>
                        <th className="px-3 py-2.5">客户 / 关联订单</th>
                        <th className="px-3 py-2.5">分类 / 优先级</th>
                        <th className="px-3 py-2.5">状态</th>
                        <th className="px-3 py-2.5">SLA 倒计时</th>
                        <th className="px-3 py-2.5">处理人</th>
                        <th className="px-4 py-2.5 text-right">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {tickets.map((t) => {
                        const prio = PRIORITY_LABEL[t.priority] || PRIORITY_LABEL.normal
                        return (
                          <tr
                            key={t.id}
                            onClick={() => setSelectedTicketId(t.id)}
                            className="cursor-pointer transition hover:bg-slate-50/80"
                          >
                            <td className="px-4 py-3">
                              <div className="font-mono font-semibold text-[#2F567E]">
                                {t.ticket_no}
                              </div>
                              <div className="mt-0.5 line-clamp-1 font-medium text-slate-900">
                                {t.subject}
                              </div>
                            </td>
                            <td className="px-3 py-3">
                              <div className="font-medium text-slate-700">
                                {t.customer_name || t.reporter_name || '-'}
                              </div>
                              {t.trade_order_no && (
                                <div className="font-mono text-[11px] text-slate-400">
                                  {t.trade_order_no}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-3">
                              <div className="text-slate-700">
                                {TICKET_CATEGORY_LABELS[t.category] || t.category}
                              </div>
                              <span
                                className={`mt-0.5 inline-block rounded border px-1.5 py-0.5 text-[10px] font-medium ${prio.cls}`}
                              >
                                {prio.label}
                              </span>
                            </td>
                            <td className="px-3 py-3">
                              <DocumentStatusBadge
                                businessStatus={t.status}
                                customLabel={TICKET_STATUS_LABELS[t.status] || t.status}
                              />
                            </td>
                            <td className="px-3 py-3">
                              <SlaCountdownBadge
                                slaStatus={t.sla_status}
                                remainingSeconds={t.sla_remaining_seconds}
                                ticketStatus={t.status}
                                totalHoldSeconds={t.total_hold_seconds}
                              />
                            </td>
                            <td className="px-3 py-3 text-slate-600">
                              {t.assignee_name ? formatUserDisplayName(t.assignee_name) : '待分配'}
                            </td>
                            <td
                              className="whitespace-nowrap px-4 py-3 text-right"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={() => setSelectedTicketId(t.id)}
                                className="inline-flex h-7 items-center rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-[#2F567E] hover:bg-slate-50"
                              >
                                处理 / 流转
                              </button>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Mobile Cards */}
              <div className="space-y-2.5 md:hidden">
                {tickets.map((t) => (
                  <div
                    key={t.id}
                    onClick={() => setSelectedTicketId(t.id)}
                    className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-2xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono text-xs font-semibold text-[#2F567E]">
                          {t.ticket_no}
                        </div>
                        <div className="mt-0.5 truncate text-sm font-semibold text-slate-900">
                          {t.subject}
                        </div>
                      </div>
                      <DocumentStatusBadge
                        businessStatus={t.status}
                        customLabel={TICKET_STATUS_LABELS[t.status] || t.status}
                      />
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <SlaCountdownBadge
                        slaStatus={t.sla_status}
                        remainingSeconds={t.sla_remaining_seconds}
                        ticketStatus={t.status}
                        totalHoldSeconds={t.total_hold_seconds}
                      />
                      <span className="text-[11px] text-slate-500">
                        {t.customer_name || t.reporter_name || '未关联客户'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )
        ) : activeTab === 'rma' ? (
          rmas.length === 0 ? (
            <OpsEmptyState
              title="暂无保修与退换货 (RMA) 单"
              description="支持关联客户与外贸订单，办结时一键转入客户挂账余额或触发 WMS 退货入库。"
              action={
                canCreate ? (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingRma(null)
                      setPrefillTicketForRma(null)
                      setRmaModalOpen(true)
                    }}
                    className={OPS_PRIMARY_BTN}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    新建 RMA 单
                  </button>
                ) : undefined
              }
            />
          ) : (
            <>
              <div className="hidden overflow-hidden rounded-xl border border-slate-200/80 bg-white md:block">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                        <th className="px-4 py-2.5">RMA 单号 / 产品</th>
                        <th className="px-3 py-2.5">客户 / 订单</th>
                        <th className="px-3 py-2.5">保修状态</th>
                        <th className="px-3 py-2.5">处理方案</th>
                        <th className="px-3 py-2.5 text-right">数量 / 金额</th>
                        <th className="px-3 py-2.5">状态</th>
                        <th className="px-4 py-2.5 text-right">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {rmas.map((r) => (
                        <tr
                          key={r.id}
                          onClick={() => setSelectedRmaId(r.id)}
                          className="cursor-pointer transition hover:bg-slate-50/80"
                        >
                          <td className="px-4 py-3">
                            <div className="font-mono font-semibold text-[#2F567E]">{r.rma_no}</div>
                            <div className="mt-0.5 font-medium text-slate-900">{r.item_name}</div>
                            {r.item_sku && (
                              <div className="font-mono text-[11px] text-slate-400">
                                SKU: {r.item_sku}
                                {r.serial_or_batch_no ? ` · SN: ${r.serial_or_batch_no}` : ''}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-medium text-slate-700">{r.customer_name || '-'}</div>
                            {r.trade_order_no && (
                              <div className="font-mono text-[11px] text-slate-400">
                                {r.trade_order_no}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <span
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                                r.warranty_status === 'under_warranty'
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                  : r.warranty_status === 'out_of_warranty'
                                    ? 'border-rose-200 bg-rose-50 text-rose-700'
                                    : 'border-slate-200 bg-slate-100 text-slate-600'
                              }`}
                            >
                              <ShieldCheck className="h-3 w-3" />
                              {WARRANTY_STATUS_LABELS[r.warranty_status] || r.warranty_status}
                            </span>
                          </td>
                          <td className="px-3 py-3 font-medium text-slate-700">
                            {RMA_TYPE_LABELS[r.rma_type] || r.rma_type}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-right font-mono tabular-nums">
                            <div className="font-semibold text-slate-900">×{r.qty}</div>
                            {r.credit_amount > 0 && (
                              <div className="text-[11px] text-[#2F567E]">
                                {formatMoney(r.credit_amount, r.currency)}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <DocumentStatusBadge
                              businessStatus={r.status}
                              customLabel={RMA_STATUS_LABELS[r.status] || r.status}
                            />
                          </td>
                          <td
                            className="whitespace-nowrap px-4 py-3 text-right"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => setSelectedRmaId(r.id)}
                              className="inline-flex h-7 items-center rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-[#2F567E] hover:bg-slate-50"
                            >
                              {r.status === 'resolved' ? '查看详情' : '办结 / 核销'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="space-y-2.5 md:hidden">
                {rmas.map((r) => (
                  <div
                    key={r.id}
                    onClick={() => setSelectedRmaId(r.id)}
                    className="rounded-xl border border-slate-200/80 bg-white p-3.5 text-xs shadow-2xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono font-semibold text-[#2F567E]">{r.rma_no}</div>
                        <div className="mt-0.5 truncate text-sm font-semibold text-slate-900">
                          {r.item_name}
                        </div>
                      </div>
                      <DocumentStatusBadge
                        businessStatus={r.status}
                        customLabel={RMA_STATUS_LABELS[r.status] || r.status}
                      />
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-slate-500">
                      <span>
                        {RMA_TYPE_LABELS[r.rma_type]} · {WARRANTY_STATUS_LABELS[r.warranty_status]}
                      </span>
                      <span className="font-mono font-semibold text-slate-800">
                        ×{r.qty}
                        {r.credit_amount > 0 ? ` · ${formatMoney(r.credit_amount, r.currency)}` : ''}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )
        ) : activeTab === 'slas' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {slas.map((s) => {
              const prio = PRIORITY_LABEL[s.priority] || PRIORITY_LABEL.normal
              return (
                <div
                  key={s.id}
                  className="flex flex-col justify-between rounded-xl border border-slate-200/80 bg-white p-4 shadow-2xs"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600">
                            {s.code}
                          </span>
                          <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${prio.cls}`}>
                            优先级：{prio.label}
                          </span>
                          {s.is_default && (
                            <span className="rounded bg-[#2F567E]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#2F567E]">
                              默认策略
                            </span>
                          )}
                        </div>
                        <h3 className="mt-1.5 text-sm font-semibold text-slate-900">{s.name}</h3>
                      </div>
                      <DocumentStatusBadge businessStatus={s.enabled ? 'active' : 'inactive'} />
                    </div>
                    {s.description && (
                      <p className="mt-1.5 text-xs leading-5 text-slate-500">{s.description}</p>
                    )}
                    <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-2.5 text-xs">
                      <div>
                        <div className="text-[11px] text-slate-400">首次响应目标</div>
                        <div className="font-mono font-semibold tabular-nums text-slate-800">
                          {(s.response_minutes / 60).toFixed(1)} 小时 ({s.response_minutes} 分钟)
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-400">彻底解决目标</div>
                        <div className="font-mono font-semibold tabular-nums text-slate-800">
                          {(s.resolution_minutes / 60).toFixed(1)} 小时 ({s.resolution_minutes} 分钟)
                        </div>
                      </div>
                    </div>
                    <div className="mt-2 text-[11px] text-slate-500">
                      计时规则：
                      {s.working_hours_only
                        ? `仅工作时段（${String(s.work_start_hour).padStart(2, '0')}:00 - ${String(
                            s.work_end_hour,
                          ).padStart(2, '0')}:00）`
                        : '7×24 小时全天候计时'}
                    </div>
                  </div>
                  {(canWrite || canDelete) && !readOnly && (
                    <div className="mt-3 flex items-center justify-end gap-1.5 border-t border-slate-100 pt-2.5">
                      {canWrite && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSla(s)
                            setSlaModalOpen(true)
                          }}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                        >
                          <Edit3 className="h-3 w-3" />
                          编辑
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteSla(s)}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-rose-200 px-2.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="h-3 w-3" />
                          删除
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        ) : schedules.length === 0 ? (
          <OpsEmptyState
            title="暂无定期维保巡检计划"
            description="为已交付的设备与工程项目制定周期巡检计划，完成打卡后自动推算下一次巡检日期。"
            action={
              canCreate ? (
                <button
                  type="button"
                  onClick={() => {
                    setEditingMaint(null)
                    setMaintModalOpen(true)
                  }}
                  className={OPS_PRIMARY_BTN}
                >
                  <Plus className="h-3.5 w-3.5" />
                  新建维保计划
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {schedules.map((m) => (
              <div
                key={m.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200/80 bg-white p-4 text-xs shadow-2xs"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono font-semibold text-[#2F567E]">{m.schedule_no}</span>
                      <h3 className="mt-0.5 truncate text-sm font-semibold text-slate-900">
                        {m.title}
                      </h3>
                    </div>
                    <DocumentStatusBadge businessStatus={m.status} />
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-2.5">
                    <div>
                      <div className="text-[11px] text-slate-400">客户 / 设备</div>
                      <div className="truncate font-medium text-slate-800">
                        {m.customer_name || '-'} {m.item_name ? `· ${m.item_name}` : ''}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400">巡检周期</div>
                      <div className="font-medium text-slate-800">
                        {MAINT_FREQ_LABELS[m.frequency] || `每 ${m.interval_days} 天`}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400">下次计划巡检</div>
                      <div className="font-mono font-semibold tabular-nums text-[#2F567E]">
                        {formatDateShort(m.next_visit_date)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400">上次完成 / 负责人</div>
                      <div className="truncate text-slate-700">
                        {formatDateShort(m.last_visit_date)} ·{' '}
                        {m.assignee_name ? formatUserDisplayName(m.assignee_name) : '未指定'}
                      </div>
                    </div>
                  </div>
                  {m.visit_logs && m.visit_logs.length > 0 && (
                    <div className="mt-2.5 text-[11px] text-slate-500">
                      最近巡检记录（共 {m.visit_logs.length} 次）：
                      {m.visit_logs[m.visit_logs.length - 1]?.visit_date} ·{' '}
                      {m.visit_logs[m.visit_logs.length - 1]?.notes || '正常通过'}
                    </div>
                  )}
                </div>

                {(canWrite || canDelete) && !readOnly && (
                  <div className="mt-3 flex flex-wrap items-center justify-end gap-1.5 border-t border-slate-100 pt-2.5">
                    {canWrite && m.status === 'active' && (
                      <button
                        type="button"
                        onClick={() => setVisitSchedule(m)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2F567E] px-2.5 text-xs font-semibold text-white hover:bg-[#254566]"
                      >
                        <ClipboardCheck className="h-3.5 w-3.5" />
                        完成本次巡检
                      </button>
                    )}
                    {canWrite && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingMaint(m)
                          setMaintModalOpen(true)
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        编辑
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteMaintenance(m)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 px-2.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Drawers */}
      <TicketDetailDrawer
        ticket={selectedTicket}
        open={Boolean(selectedTicket)}
        onClose={() => setSelectedTicketId(null)}
        onPrev={
          selectedTicketIndex > 0
            ? () => setSelectedTicketId(tickets[selectedTicketIndex - 1].id)
            : undefined
        }
        onNext={
          selectedTicketIndex >= 0 && selectedTicketIndex < tickets.length - 1
            ? () => setSelectedTicketId(tickets[selectedTicketIndex + 1].id)
            : undefined
        }
        hasPrev={selectedTicketIndex > 0}
        hasNext={selectedTicketIndex >= 0 && selectedTicketIndex < tickets.length - 1}
        canWrite={canWrite}
        canDelete={canDelete}
        readOnly={readOnly}
        onEdit={(t) => {
          setEditingTicket(t)
          setTicketModalOpen(true)
        }}
        onDelete={(t) => void handleDeleteTicket(t)}
        onCreateLinkedRma={(t) => {
          setEditingRma(null)
          setPrefillTicketForRma(t)
          setRmaModalOpen(true)
        }}
        onUpdated={() => {
          showBanner('success', '工单状态与 SLA 计时已更新')
          void loadAll(true)
        }}
      />

      <RmaDetailDrawer
        rma={selectedRma}
        open={Boolean(selectedRma)}
        onClose={() => setSelectedRmaId(null)}
        canWrite={canWrite}
        canDelete={canDelete}
        readOnly={readOnly}
        wmsEnabled={wmsEnabled}
        wmsItems={wmsItems}
        wmsWarehouses={wmsWarehouses}
        onEdit={(r) => {
          setEditingRma(r)
          setPrefillTicketForRma(null)
          setRmaModalOpen(true)
        }}
        onDelete={(r) => void handleDeleteRma(r)}
        onResolved={() => {
          showBanner('success', 'RMA 已成功办结并同步下游台账')
          void loadAll(true)
        }}
      />

      {/* Modals */}
      <TicketFormModal
        open={ticketModalOpen}
        onClose={() => setTicketModalOpen(false)}
        initial={editingTicket}
        prefillOrderId={prefillOrderId}
        slas={slas}
        users={users}
        customers={customers}
        orders={orders}
        projects={projects}
        onSubmit={handleSaveTicket}
      />

      <RmaFormModal
        open={rmaModalOpen}
        onClose={() => setRmaModalOpen(false)}
        initial={editingRma}
        prefillTicket={prefillTicketForRma}
        customers={customers}
        orders={orders}
        wmsItems={wmsItems}
        wmsWarehouses={wmsWarehouses}
        onSubmit={handleSaveRma}
      />

      <SlaPolicyModal
        open={slaModalOpen}
        onClose={() => setSlaModalOpen(false)}
        initial={editingSla}
        onSubmit={handleSaveSla}
      />

      <MaintenanceScheduleModal
        open={maintModalOpen}
        onClose={() => setMaintModalOpen(false)}
        initial={editingMaint}
        customers={customers}
        orders={orders}
        users={users}
        onSubmit={handleSaveMaintenance}
      />

      <CompleteVisitModal
        schedule={visitSchedule}
        open={Boolean(visitSchedule)}
        onClose={() => setVisitSchedule(null)}
        onSubmit={handleCompleteVisit}
      />
    </ErpModuleShell>
  )
}

export default function SupportPage() {
  return (
    <Suspense fallback={<OpsLoadingState label="正在初始化售后与 RMA 模块..." />}>
      <SupportPageInner />
    </Suspense>
  )
}
