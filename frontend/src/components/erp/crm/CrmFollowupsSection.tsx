'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock3,
  Loader2,
  MessageSquarePlus,
  Plus,
  Trash2,
} from 'lucide-react'
import { crmApi } from '@/lib/erp/crmBuyingApi'
import { formatUserDisplayName } from '@/lib/formatUserName'
import type { TradeCustomer } from '@/types'
import type {
  ErpCrmActivity,
  ErpCrmActivityInput,
  ErpCrmActivityStatus,
  ErpCrmActivityType,
  ErpCrmDueFollowupItem,
  ErpCrmEntityType,
  ErpCrmLead,
  ErpCrmOpportunity,
} from '@/types/erpCrmBuying'
import {
  ACTIVITY_STATUS_MAP,
  ACTIVITY_TYPE_MAP,
  DialogModal,
  INPUT_CLS,
  PaginationBar,
  TEXTAREA_CLS,
  formatDateTime,
  fromDateTimeLocalInput,
  type ToastNotice,
} from './crmShared'

interface CrmFollowupsSectionProps {
  customers: TradeCustomer[]
  canWrite: boolean
  canDelete: boolean
  readOnly: boolean
  openCreateSignal: number
  onChanged: () => void
  onToast: (toast: ToastNotice) => void
  onOpenLead?: (leadId: number) => void
  onOpenOpportunity?: (oppId: number) => void
}

const ENTITY_TYPE_LABEL: Record<ErpCrmEntityType, string> = {
  lead: '销售线索',
  opportunity: '销售商机',
  customer: '正式客户',
}

export function CrmFollowupsSection({
  customers,
  canWrite,
  canDelete,
  readOnly,
  openCreateSignal,
  onChanged,
  onToast,
  onOpenLead,
  onOpenOpportunity,
}: CrmFollowupsSectionProps) {
  const [dueItems, setDueItems] = useState<ErpCrmDueFollowupItem[]>([])
  const [activities, setActivities] = useState<ErpCrmActivity[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [entityFilter, setEntityFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')

  // Target options for quick add
  const [leadOptions, setLeadOptions] = useState<ErpCrmLead[]>([])
  const [oppOptions, setOppOptions] = useState<ErpCrmOpportunity[]>([])

  // Quick Add Follow-up Modal
  const [modalOpen, setModalOpen] = useState(false)
  const [entityType, setEntityType] = useState<ErpCrmEntityType>('opportunity')
  const [entityId, setEntityId] = useState('')
  const [activityType, setActivityType] = useState<ErpCrmActivityType>('followup')
  const [channel, setChannel] = useState('')
  const [summary, setSummary] = useState('')
  const [outcome, setOutcome] = useState('')
  const [nextFollowup, setNextFollowup] = useState('')
  const [status, setStatus] = useState<ErpCrmActivityStatus>('done')
  const [saving, setSaving] = useState(false)

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const [dueRes, actRes] = await Promise.all([
        crmApi.listDueToday(),
        crmApi.listActivities({
          entity_type: entityFilter || undefined,
          status: statusFilter || undefined,
          page,
          size: 20,
        }),
      ])
      if (dueRes.code === 0 && Array.isArray(dueRes.data)) {
        setDueItems(dueRes.data)
      }
      if (actRes.code === 0 && actRes.data) {
        setActivities(Array.isArray(actRes.data.list) ? actRes.data.list : [])
        setTotal(actRes.data.total || 0)
      }
    } finally {
      setLoading(false)
    }
  }, [entityFilter, page, statusFilter])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const loadTargetOptions = useCallback(async () => {
    const [leadsRes, oppsRes] = await Promise.all([
      crmApi.listLeads({ page: 1, size: 100 }),
      crmApi.listOpportunities({ page: 1, size: 100 }),
    ])
    if (leadsRes.code === 0 && leadsRes.data?.list) setLeadOptions(leadsRes.data.list)
    if (oppsRes.code === 0 && oppsRes.data?.list) setOppOptions(oppsRes.data.list)
  }, [])

  const openQuickModal = useCallback(
    (preset?: { entityType?: ErpCrmEntityType; entityId?: number }) => {
      setEntityType(preset?.entityType || 'opportunity')
      setEntityId(preset?.entityId ? String(preset.entityId) : '')
      setActivityType('followup')
      setChannel('')
      setSummary('')
      setOutcome('')
      setNextFollowup('')
      setStatus('done')
      setModalOpen(true)
      void loadTargetOptions()
    },
    [loadTargetOptions],
  )

  useEffect(() => {
    if (openCreateSignal > 0 && canWrite && !readOnly) {
      openQuickModal()
    }
  }, [openCreateSignal, canWrite, readOnly, openQuickModal])

  const handleSave = async () => {
    const targetId = Number(entityId)
    if (!targetId || targetId <= 0) {
      onToast({ tone: 'warning', message: '请选择要跟进的对象（线索 / 商机 / 客户）' })
      return
    }
    if (!summary.trim()) {
      onToast({ tone: 'warning', message: '请填写跟进内容纪要' })
      return
    }
    setSaving(true)
    try {
      const payload: ErpCrmActivityInput = {
        entity_type: entityType,
        entity_id: targetId,
        activity_type: activityType,
        channel: channel.trim(),
        summary: summary.trim(),
        outcome: outcome.trim(),
        next_followup_at: fromDateTimeLocalInput(nextFollowup),
        status,
      }
      const res = await crmApi.createActivity(payload)
      if (res.code !== 0) {
        onToast({ tone: 'error', message: res.message || '新增跟进记录失败' })
        return
      }
      setModalOpen(false)
      onToast({ tone: 'success', message: '已登记跟进记录' })
      await loadData()
      onChanged()
    } finally {
      setSaving(false)
    }
  }

  const handleMarkDone = async (act: ErpCrmActivity) => {
    if (readOnly || !canWrite) return
    const res = await crmApi.updateActivity(act.id, { status: 'done' })
    if (res.code !== 0) {
      onToast({ tone: 'error', message: res.message || '更新跟进状态失败' })
      return
    }
    onToast({ tone: 'success', message: '已标记该跟进计划为已完成' })
    await loadData()
    onChanged()
  }

  const handleDelete = async (act: ErpCrmActivity) => {
    if (readOnly || !canDelete) return
    if (!window.confirm('确定删除该条跟进记录吗？')) return
    const res = await crmApi.deleteActivity(act.id)
    if (res.code !== 0) {
      onToast({ tone: 'error', message: res.message || '删除跟进记录失败' })
      return
    }
    onToast({ tone: 'success', message: '跟进记录已删除' })
    await loadData()
    onChanged()
  }

  const overdueCount = dueItems.filter((item) => item.is_overdue).length

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      {/* Left: Today's & Overdue Follow-up Reminders */}
      <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] lg:col-span-5">
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-50 text-amber-700">
              <CalendarClock className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">今日待跟进与逾期提醒</h2>
              <p className="text-[11px] text-slate-400">
                共 {dueItems.length} 项待办{overdueCount > 0 ? `，其中 ${overdueCount} 项已逾期` : ''}
              </p>
            </div>
          </div>
          {canWrite && !readOnly && (
            <button
              type="button"
              onClick={() => openQuickModal()}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2F567E] px-2.5 text-xs font-semibold text-white hover:bg-[#254566]"
            >
              <Plus className="h-3.5 w-3.5" />
              新增跟进
            </button>
          )}
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在拉取待跟进清单...
          </div>
        ) : dueItems.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <CheckCircle2 className="mx-auto mb-2 h-8 w-8 text-emerald-500/70" />
            <div className="text-xs font-semibold text-slate-700">今日待跟进已全部清空</div>
            <p className="mt-0.5 text-[11px] text-slate-400">
              在线索或商机中设置下次跟进时间后，将自动出现在此提醒列表
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {dueItems.map((item) => (
              <li key={`${item.kind}-${item.id}`} className="p-3.5 transition hover:bg-slate-50/70">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${
                          item.is_overdue
                            ? 'border-rose-200 bg-rose-50 text-rose-700'
                            : 'border-amber-200 bg-amber-50 text-amber-800'
                        }`}
                      >
                        {item.is_overdue ? (
                          <AlertTriangle className="h-3 w-3" />
                        ) : (
                          <Clock3 className="h-3 w-3" />
                        )}
                        {item.is_overdue ? '已逾期' : '今日到期'}
                      </span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                        {ENTITY_TYPE_LABEL[item.entity_type] || item.entity_type}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (item.entity_type === 'lead') onOpenLead?.(item.entity_id)
                        if (item.entity_type === 'opportunity') onOpenOpportunity?.(item.entity_id)
                      }}
                      className="mt-1 block truncate text-left text-sm font-semibold text-slate-900 hover:text-[#2F567E] hover:underline"
                    >
                      {item.title}
                    </button>
                    {item.summary && (
                      <p className="mt-0.5 line-clamp-2 text-xs text-slate-500">{item.summary}</p>
                    )}
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-400 tabular-nums">
                      <span>计划时间：{formatDateTime(item.due_at)}</span>
                      {item.owner_name && (
                        <span>· 负责人：{formatUserDisplayName(item.owner_name)}</span>
                      )}
                    </div>
                  </div>
                  {canWrite && !readOnly && (
                    <button
                      type="button"
                      onClick={() =>
                        openQuickModal({
                          entityType: item.entity_type,
                          entityId: item.entity_id,
                        })
                      }
                      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-[#2F567E] hover:border-[#2F567E]/40 hover:bg-[#2F567E]/5"
                    >
                      <MessageSquarePlus className="h-3.5 w-3.5" />
                      立即跟进
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Right: Unified Follow-Up History Log */}
      <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] lg:col-span-7">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-slate-900">全部跟进记录</h2>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-slate-600">
              {total}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={entityFilter}
              onChange={(e) => {
                setEntityFilter(e.target.value)
                setPage(1)
              }}
              className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-[#2F567E]"
            >
              <option value="">全部对象</option>
              <option value="lead">销售线索</option>
              <option value="opportunity">销售商机</option>
              <option value="customer">正式客户</option>
            </select>
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value)
                setPage(1)
              }}
              className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-[#2F567E]"
            >
              <option value="">全部状态</option>
              <option value="planned">计划中</option>
              <option value="done">已完成</option>
              <option value="cancelled">已取消</option>
            </select>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在加载跟进记录...
          </div>
        ) : activities.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-400">暂无跟进日志</div>
        ) : (
          <>
            <ul className="divide-y divide-slate-100">
              {activities.map((act) => {
                const tMeta = ACTIVITY_TYPE_MAP[act.activity_type] || ACTIVITY_TYPE_MAP.followup
                const sMeta = ACTIVITY_STATUS_MAP[act.status] || ACTIVITY_STATUS_MAP.done
                return (
                  <li key={act.id} className="p-4 transition hover:bg-slate-50/50">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${tMeta.cls}`}>
                          {tMeta.label}
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                          {ENTITY_TYPE_LABEL[act.entity_type]}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            if (act.entity_type === 'lead') onOpenLead?.(act.entity_id)
                            if (act.entity_type === 'opportunity') onOpenOpportunity?.(act.entity_id)
                          }}
                          className="text-xs font-semibold text-[#2F567E] hover:underline"
                        >
                          {act.entity_title || `#${act.entity_id}`}
                        </button>
                        <span className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${sMeta.cls}`}>
                          {sMeta.label}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {act.status === 'planned' && canWrite && !readOnly && (
                          <button
                            type="button"
                            onClick={() => void handleMarkDone(act)}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100"
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            标记完成
                          </button>
                        )}
                        {canDelete && !readOnly && (
                          <button
                            type="button"
                            onClick={() => void handleDelete(act)}
                            aria-label="删除跟进记录"
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <p className="mt-2 whitespace-pre-wrap text-xs leading-5 text-slate-700">
                      {act.summary}
                    </p>
                    {act.outcome && (
                      <div className="mt-1 text-[11px] text-slate-500">
                        跟进结论：{act.outcome}
                      </div>
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400 tabular-nums">
                      <span>记录人：{formatUserDisplayName(act.owner_name) || '-'}</span>
                      <span>时间：{formatDateTime(act.created_at)}</span>
                      {act.next_followup_at && (
                        <span className="font-medium text-amber-700">
                          下次跟进：{formatDateTime(act.next_followup_at)}
                        </span>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
            <PaginationBar page={page} size={20} total={total} onPageChange={setPage} />
          </>
        )}
      </section>

      {/* Quick Add Follow-Up Modal */}
      <DialogModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="快速新增跟进记录"
        subtitle="跨线索、商机与正式客户统一记录沟通进展，自动刷新首次响应时长与下次跟进提醒"
        maxWidthClass="max-w-lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存跟进记录
            </button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">关联对象类型</span>
            <select
              value={entityType}
              onChange={(e) => {
                setEntityType(e.target.value as ErpCrmEntityType)
                setEntityId('')
              }}
              className={INPUT_CLS}
            >
              <option value="opportunity">销售商机</option>
              <option value="lead">销售线索</option>
              <option value="customer">正式客户</option>
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">
              选择目标对象 <span className="text-rose-500">*</span>
            </span>
            <select
              value={entityId}
              onChange={(e) => setEntityId(e.target.value)}
              className={INPUT_CLS}
            >
              <option value="">请选择...</option>
              {entityType === 'lead' &&
                leadOptions.map((l) => (
                  <option key={l.id} value={l.id}>
                    [{l.lead_no}] {l.lead_name}
                  </option>
                ))}
              {entityType === 'opportunity' &&
                oppOptions.map((o) => (
                  <option key={o.id} value={o.id}>
                    [{o.opp_no}] {o.title}
                  </option>
                ))}
              {entityType === 'customer' &&
                customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.customer_code ? `[${c.customer_code}] ` : ''}
                    {c.name}
                  </option>
                ))}
            </select>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">跟进方式</span>
            <select
              value={activityType}
              onChange={(e) => setActivityType(e.target.value as ErpCrmActivityType)}
              className={INPUT_CLS}
            >
              {(Object.keys(ACTIVITY_TYPE_MAP) as ErpCrmActivityType[]).map((k) => (
                <option key={k} value={k}>
                  {ACTIVITY_TYPE_MAP[k].label}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">记录状态</span>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as ErpCrmActivityStatus)}
              className={INPUT_CLS}
            >
              <option value="done">已完成跟进</option>
              <option value="planned">计划待执行</option>
            </select>
          </label>

          <label className="block sm:col-span-2">
            <span className="mb-1 block text-xs font-medium text-slate-700">
              跟进内容纪要 <span className="text-rose-500">*</span>
            </span>
            <textarea
              rows={3}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="记录客户反馈、报价接受度、样品进度或待确认事项..."
              className={TEXTAREA_CLS}
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">沟通结论（选填）</span>
            <input
              type="text"
              value={outcome}
              onChange={(e) => setOutcome(e.target.value)}
              placeholder="例如：同意安排寄样"
              className={INPUT_CLS}
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">下次跟进提醒</span>
            <input
              type="datetime-local"
              value={nextFollowup}
              onChange={(e) => setNextFollowup(e.target.value)}
              className={INPUT_CLS}
            />
          </label>

          <label className="block sm:col-span-2">
            <span className="mb-1 block text-xs font-medium text-slate-700">沟通渠道备注（选填）</span>
            <input
              type="text"
              value={channel}
              onChange={(e) => setChannel(e.target.value)}
              placeholder="例如：WhatsApp 主号 / 企业邮箱 / Zoom 会议"
              className={INPUT_CLS}
            />
          </label>
        </div>
      </DialogModal>
    </div>
  )
}
