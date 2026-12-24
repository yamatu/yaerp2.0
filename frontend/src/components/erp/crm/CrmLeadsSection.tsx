'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  ArrowRightCircle,
  Building2,
  Clock3,
  Edit3,
  Globe,
  Loader2,
  Mail,
  MessageSquarePlus,
  Phone,
  Plus,
  Trash2,
  Undo2,
  UserCheck,
  Users,
} from 'lucide-react'
import {
  CustomFieldsSection,
  DocumentConnectionsBar,
  DocumentTimeline,
} from '@/components/platform'
import { crmApi } from '@/lib/erp/crmBuyingApi'
import { formatUserDisplayName } from '@/lib/formatUserName'
import type { TradeCustomer } from '@/types'
import type {
  ErpCrmLead,
  ErpCrmLeadInput,
  ErpCrmLeadStatus,
  ErpCrmQualificationStatus,
  ErpCrmSalesStage,
} from '@/types/erpCrmBuying'
import {
  ACTIVITY_TYPE_MAP,
  DialogModal,
  INPUT_CLS,
  LEAD_SOURCE_OPTIONS,
  LEAD_STATUS_MAP,
  PaginationBar,
  QUALIFICATION_MAP,
  SlideDrawer,
  TEXTAREA_CLS,
  addDaysISODate,
  formatDateTime,
  formatDurationSeconds,
  formatMoney,
  fromDateTimeLocalInput,
  getLeadSourceLabel,
  toDateTimeLocalInput,
  type ToastNotice,
} from './crmShared'

interface CrmLeadsSectionProps {
  mode: 'all' | 'pool'
  search: string
  stages: ErpCrmSalesStage[]
  customers: TradeCustomer[]
  canCreate: boolean
  canWrite: boolean
  canDelete: boolean
  readOnly: boolean
  openCreateSignal: number
  openLeadId?: number | null
  onClearOpenLeadId?: () => void
  onChanged: () => void
  onToast: (toast: ToastNotice) => void
  onJumpToOpportunity?: (oppId: number) => void
}

const EMPTY_LEAD_FORM: ErpCrmLeadInput = {
  lead_name: '',
  company_name: '',
  contact_name: '',
  email: '',
  phone: '',
  whatsapp: '',
  website: '',
  country: '',
  region: '',
  source: 'website',
  utm_campaign: '',
  status: 'new',
  qualification_status: 'unqualified',
  is_pool: false,
  estimated_value: 0,
  currency: 'USD',
  tags: [],
  notes: '',
  custom_fields: {},
}

export function CrmLeadsSection({
  mode,
  search,
  stages,
  customers,
  canCreate,
  canWrite,
  canDelete,
  readOnly,
  openCreateSignal,
  openLeadId,
  onClearOpenLeadId,
  onChanged,
  onToast,
  onJumpToOpportunity,
}: CrmLeadsSectionProps) {
  const [leads, setLeads] = useState<ErpCrmLead[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState('')
  const [qualFilter, setQualFilter] = useState('')
  const [sourceFilter, setSourceFilter] = useState('')

  // Detail Drawer
  const [selectedLead, setSelectedLead] = useState<ErpCrmLead | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [quickFollowupText, setQuickFollowupText] = useState('')
  const [quickFollowupNext, setQuickFollowupNext] = useState('')
  const [savingFollowup, setSavingFollowup] = useState(false)

  // Create / Edit Modal
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingLead, setEditingLead] = useState<ErpCrmLead | null>(null)
  const [form, setForm] = useState<ErpCrmLeadInput>(EMPTY_LEAD_FORM)
  const [tagsInput, setTagsInput] = useState('')
  const [nextFollowupInput, setNextFollowupInput] = useState('')
  const [saving, setSaving] = useState(false)

  // Release to Pool Modal
  const [releaseTarget, setReleaseTarget] = useState<ErpCrmLead | null>(null)
  const [releaseReason, setReleaseReason] = useState('')
  const [releasing, setReleasing] = useState(false)

  // Convert to Customer & Opportunity Modal
  const [convertTarget, setConvertTarget] = useState<ErpCrmLead | null>(null)
  const [convertCustomerId, setConvertCustomerId] = useState<string>('')
  const [convertCreateOpp, setConvertCreateOpp] = useState(true)
  const [convertOppTitle, setConvertOppTitle] = useState('')
  const [convertStageId, setConvertStageId] = useState<string>('')
  const [convertAmount, setConvertAmount] = useState<string>('')
  const [convertCurrency, setConvertCurrency] = useState('USD')
  const [convertCloseDate, setConvertCloseDate] = useState(addDaysISODate(30))
  const [convertNotes, setConvertNotes] = useState('')
  const [converting, setConverting] = useState(false)

  const [busyId, setBusyId] = useState<number | null>(null)

  const loadLeads = useCallback(async () => {
    setLoading(true)
    try {
      const res =
        mode === 'pool'
          ? await crmApi.listLeadPool({ search: search.trim() || undefined, page, size: 20 })
          : await crmApi.listLeads({
              search: search.trim() || undefined,
              status: statusFilter || undefined,
              qualification_status: qualFilter || undefined,
              source: sourceFilter || undefined,
              page,
              size: 20,
            })
      if (res.code === 0 && res.data) {
        setLeads(Array.isArray(res.data.list) ? res.data.list : [])
        setTotal(res.data.total || 0)
      } else {
        onToast({ tone: 'error', message: res.message || '加载线索列表失败' })
      }
    } finally {
      setLoading(false)
    }
  }, [mode, onToast, page, qualFilter, search, sourceFilter, statusFilter])

  useEffect(() => {
    setPage(1)
  }, [mode, search, statusFilter, qualFilter, sourceFilter])

  useEffect(() => {
    void loadLeads()
  }, [loadLeads])

  const openLeadDetail = useCallback(
    async (id: number) => {
      setDetailLoading(true)
      try {
        const res = await crmApi.getLead(id)
        if (res.code === 0 && res.data) {
          setSelectedLead(res.data)
        } else {
          onToast({ tone: 'error', message: res.message || '加载线索详情失败' })
        }
      } finally {
        setDetailLoading(false)
      }
    },
    [onToast],
  )

  useEffect(() => {
    if (openLeadId && openLeadId > 0) {
      void openLeadDetail(openLeadId)
      onClearOpenLeadId?.()
    }
  }, [openLeadId, openLeadDetail, onClearOpenLeadId])

  const openCreateModal = useCallback(() => {
    setEditingLead(null)
    setForm({
      ...EMPTY_LEAD_FORM,
      is_pool: mode === 'pool',
    })
    setTagsInput('')
    setNextFollowupInput('')
    setEditorOpen(true)
  }, [mode])

  useEffect(() => {
    if (openCreateSignal > 0 && canCreate && !readOnly) {
      openCreateModal()
    }
  }, [openCreateSignal, canCreate, readOnly, openCreateModal])

  const openEditModal = (lead: ErpCrmLead) => {
    setEditingLead(lead)
    setForm({
      lead_name: lead.lead_name,
      company_name: lead.company_name,
      contact_name: lead.contact_name,
      email: lead.email,
      phone: lead.phone,
      whatsapp: lead.whatsapp,
      website: lead.website,
      country: lead.country,
      region: lead.region,
      source: lead.source,
      utm_campaign: lead.utm_campaign,
      status: lead.status,
      qualification_status: lead.qualification_status,
      is_pool: lead.is_pool,
      estimated_value: lead.estimated_value,
      currency: lead.currency || 'USD',
      tags: lead.tags || [],
      notes: lead.notes,
      custom_fields: lead.custom_fields || {},
    })
    setTagsInput((lead.tags || []).join('，'))
    setNextFollowupInput(toDateTimeLocalInput(lead.next_followup_at))
    setEditorOpen(true)
  }

  const handleSaveLead = async () => {
    if (!form.lead_name.trim()) {
      onToast({ tone: 'warning', message: '请填写线索标题 / 名称' })
      return
    }
    setSaving(true)
    try {
      const tags = tagsInput
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean)
      const payload: ErpCrmLeadInput = {
        ...form,
        lead_name: form.lead_name.trim(),
        tags,
        next_followup_at: fromDateTimeLocalInput(nextFollowupInput),
      }
      const res = editingLead
        ? await crmApi.updateLead(editingLead.id, payload)
        : await crmApi.createLead(payload)
      if (res.code !== 0) {
        onToast({ tone: 'error', message: res.message || '保存线索失败' })
        return
      }
      setEditorOpen(false)
      onToast({ tone: 'success', message: editingLead ? '线索信息已更新' : '销售线索已创建' })
      if (selectedLead && res.data && selectedLead.id === res.data.id) {
        setSelectedLead(res.data)
      }
      await loadLeads()
      onChanged()
    } finally {
      setSaving(false)
    }
  }

  const handleClaim = async (lead: ErpCrmLead) => {
    if (readOnly || !canWrite) return
    setBusyId(lead.id)
    try {
      const res = await crmApi.claimLead(lead.id)
      if (res.code !== 0) {
        onToast({ tone: 'error', message: res.message || '领取公海线索失败' })
        return
      }
      onToast({ tone: 'success', message: `已成功领取线索「${lead.lead_name}」至名下` })
      if (selectedLead?.id === lead.id && res.data) setSelectedLead(res.data)
      await loadLeads()
      onChanged()
    } finally {
      setBusyId(null)
    }
  }

  const handleRelease = async () => {
    if (!releaseTarget || readOnly || !canWrite) return
    setReleasing(true)
    try {
      const res = await crmApi.releaseLead(releaseTarget.id, { reason: releaseReason.trim() })
      if (res.code !== 0) {
        onToast({ tone: 'error', message: res.message || '退回公海失败' })
        return
      }
      onToast({ tone: 'success', message: `线索「${releaseTarget.lead_name}」已退回公海线索池` })
      if (selectedLead?.id === releaseTarget.id && res.data) setSelectedLead(res.data)
      setReleaseTarget(null)
      setReleaseReason('')
      await loadLeads()
      onChanged()
    } finally {
      setReleasing(false)
    }
  }

  const openConvertModal = (lead: ErpCrmLead) => {
    setConvertTarget(lead)
    setConvertCustomerId(lead.converted_customer_id ? String(lead.converted_customer_id) : '')
    setConvertCreateOpp(true)
    setConvertOppTitle(
      lead.company_name ? `${lead.company_name} - 意向合作商机` : `${lead.lead_name} 合作商机`,
    )
    const firstOpenStage = stages.find((s) => !s.is_closed_won && !s.is_closed_lost)
    setConvertStageId(firstOpenStage ? String(firstOpenStage.id) : '')
    setConvertAmount(lead.estimated_value > 0 ? String(lead.estimated_value) : '')
    setConvertCurrency(lead.currency || 'USD')
    setConvertCloseDate(addDaysISODate(30))
    setConvertNotes(lead.notes || '')
  }

  const handleConvert = async () => {
    if (!convertTarget || readOnly || !canWrite) return
    setConverting(true)
    try {
      const res = await crmApi.convertLead(convertTarget.id, {
        existing_customer_id: convertCustomerId ? Number(convertCustomerId) : null,
        create_opportunity: convertCreateOpp,
        opportunity_title: convertOppTitle.trim() || undefined,
        stage_id: convertStageId ? Number(convertStageId) : null,
        expected_amount: convertAmount ? Number(convertAmount) : null,
        currency: convertCurrency || 'USD',
        expected_close_date: convertCloseDate || undefined,
        notes: convertNotes.trim() || undefined,
      })
      if (res.code !== 0 || !res.data) {
        onToast({ tone: 'error', message: res.message || '线索转化失败' })
        return
      }
      const { customer, opportunity } = res.data
      onToast({
        tone: 'success',
        message: opportunity
          ? `已转为正式客户「${customer.name}」并生成商机 ${opportunity.opp_no}`
          : `已转为正式客户「${customer.name}」`,
      })
      setConvertTarget(null)
      if (selectedLead?.id === convertTarget.id && res.data.lead) {
        setSelectedLead(res.data.lead)
      }
      await loadLeads()
      onChanged()
      if (opportunity && onJumpToOpportunity) {
        onJumpToOpportunity(opportunity.id)
      }
    } finally {
      setConverting(false)
    }
  }

  const handleDelete = async (lead: ErpCrmLead) => {
    if (readOnly || !canDelete) return
    if (!window.confirm(`确定删除线索「${lead.lead_name}」吗？此操作不可恢复。`)) return
    setBusyId(lead.id)
    try {
      const res = await crmApi.deleteLead(lead.id)
      if (res.code !== 0) {
        onToast({ tone: 'error', message: res.message || '删除线索失败' })
        return
      }
      onToast({ tone: 'success', message: '线索已删除' })
      if (selectedLead?.id === lead.id) setSelectedLead(null)
      await loadLeads()
      onChanged()
    } finally {
      setBusyId(null)
    }
  }

  const handleQuickFollowup = async () => {
    if (!selectedLead || !quickFollowupText.trim() || readOnly || !canWrite) return
    setSavingFollowup(true)
    try {
      const res = await crmApi.createActivity({
        entity_type: 'lead',
        entity_id: selectedLead.id,
        activity_type: 'followup',
        summary: quickFollowupText.trim(),
        next_followup_at: fromDateTimeLocalInput(quickFollowupNext),
        status: 'done',
      })
      if (res.code !== 0) {
        onToast({ tone: 'error', message: res.message || '记录跟进失败' })
        return
      }
      setQuickFollowupText('')
      setQuickFollowupNext('')
      onToast({ tone: 'success', message: '已新增跟进记录并自动刷新首次响应耗时' })
      await openLeadDetail(selectedLead.id)
      await loadLeads()
      onChanged()
    } finally {
      setSavingFollowup(false)
    }
  }

  return (
    <div className="space-y-3">
      {/* Filter Bar */}
      {mode === 'all' && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200/80 bg-white p-3">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 outline-none focus:border-[#2F567E]"
          >
            <option value="">全部线索状态</option>
            {(Object.keys(LEAD_STATUS_MAP) as ErpCrmLeadStatus[]).map((k) => (
              <option key={k} value={k}>
                {LEAD_STATUS_MAP[k].label}
              </option>
            ))}
          </select>

          <select
            value={qualFilter}
            onChange={(e) => setQualFilter(e.target.value)}
            className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 outline-none focus:border-[#2F567E]"
          >
            <option value="">全部意向评级</option>
            {(Object.keys(QUALIFICATION_MAP) as ErpCrmQualificationStatus[]).map((k) => (
              <option key={k} value={k}>
                {QUALIFICATION_MAP[k].label}
              </option>
            ))}
          </select>

          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 outline-none focus:border-[#2F567E]"
          >
            <option value="">全部线索来源</option>
            {LEAD_SOURCE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          {(statusFilter || qualFilter || sourceFilter) && (
            <button
              type="button"
              onClick={() => {
                setStatusFilter('')
                setQualFilter('')
                setSourceFilter('')
              }}
              className="h-9 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-500 hover:bg-slate-50"
            >
              清空筛选
            </button>
          )}
        </div>
      )}

      {mode === 'pool' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-200/80 bg-sky-50/70 px-4 py-2.5 text-xs text-[#224264]">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 shrink-0 text-[#2F567E]" />
            <span>
              公海线索池存放未分配或已退回的潜在商机线索，业务员可一键领取至本人名下并记录首次响应时效。
            </span>
          </div>
        </div>
      )}

      {/* Content Container */}
      <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在加载销售线索...
          </div>
        ) : leads.length === 0 ? (
          <div className="px-4 py-14 text-center">
            <Users className="mx-auto mb-2.5 h-8 w-8 text-slate-300" />
            <div className="text-sm font-semibold text-slate-700">
              {mode === 'pool' ? '公海线索池暂无待领取线索' : '暂无符合条件的销售线索'}
            </div>
            <p className="mt-1 text-xs text-slate-400">
              {mode === 'pool'
                ? '新建线索时勾选「放入公海线索池」或将暂不跟进的线索退回公海即可展示在此。'
                : '录入来自官网、展会、WhatsApp 或阿里国际站的潜在客户，追踪首次响应并一键转化。'}
            </p>
            {canCreate && !readOnly && (
              <button
                type="button"
                onClick={openCreateModal}
                className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566]"
              >
                <Plus className="h-3.5 w-3.5" />
                新建销售线索
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                    <th className="px-4 py-3">线索编号 / 名称</th>
                    <th className="px-3 py-3">公司与联系人</th>
                    <th className="px-3 py-3">来源与状态</th>
                    <th className="px-3 py-3">归属 / 公海</th>
                    <th className="px-3 py-3">首次响应耗时</th>
                    <th className="px-3 py-3 text-right">预估金额</th>
                    <th className="px-4 py-3 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {leads.map((lead) => {
                    const st = LEAD_STATUS_MAP[lead.status] || LEAD_STATUS_MAP.new
                    const qual = QUALIFICATION_MAP[lead.qualification_status] || QUALIFICATION_MAP.unqualified
                    const isConverted = Boolean(lead.converted_customer_id)
                    return (
                      <tr key={lead.id} className="transition hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => void openLeadDetail(lead.id)}
                            className="group text-left"
                          >
                            <div className="font-mono text-[11px] font-semibold text-[#2F567E] group-hover:underline">
                              {lead.lead_no}
                            </div>
                            <div className="mt-0.5 max-w-[220px] truncate text-sm font-semibold text-slate-900">
                              {lead.lead_name}
                            </div>
                          </button>
                          {lead.tags && lead.tags.length > 0 && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {lead.tags.slice(0, 3).map((tag) => (
                                <span
                                  key={tag}
                                  className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500"
                                >
                                  {tag}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <div className="font-medium text-slate-800">
                            {lead.company_name || '-'}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {lead.contact_name || '-'}
                            {lead.country ? ` · ${lead.country}` : ''}
                          </div>
                          {(lead.email || lead.whatsapp || lead.phone) && (
                            <div className="mt-0.5 truncate max-w-[200px] text-[11px] text-slate-400">
                              {lead.email || lead.whatsapp || lead.phone}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${st.cls}`}
                            >
                              <span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />
                              {st.label}
                            </span>
                            <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${qual.cls}`}>
                              {qual.label}
                            </span>
                          </div>
                          <div className="mt-1 text-[11px] text-slate-400">
                            来源：{getLeadSourceLabel(lead.source)}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          {lead.is_pool ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700">
                              公海线索池
                            </span>
                          ) : (
                            <span className="font-medium text-slate-700">
                              {formatUserDisplayName(lead.owner_name) || '未分配'}
                            </span>
                          )}
                          {lead.next_followup_at && (
                            <div className="mt-1 text-[11px] text-slate-400 tabular-nums">
                              下次跟进：{formatDateTime(lead.next_followup_at)}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <span
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium tabular-nums ${
                              lead.first_response_seconds !== null &&
                              lead.first_response_seconds !== undefined
                                ? lead.first_response_seconds <= 3600
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : lead.first_response_seconds <= 86400
                                    ? 'bg-sky-50 text-sky-700'
                                    : 'bg-amber-50 text-amber-700'
                                : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            <Clock3 className="h-3 w-3 shrink-0" />
                            {formatDurationSeconds(lead.first_response_seconds)}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-slate-800">
                          {lead.estimated_value > 0
                            ? formatMoney(lead.estimated_value, lead.currency)
                            : '-'}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            {lead.is_pool && canWrite && !readOnly && (
                              <button
                                type="button"
                                disabled={busyId === lead.id}
                                onClick={() => void handleClaim(lead)}
                                className="inline-flex h-7 items-center gap-1 rounded-md bg-[#2F567E] px-2.5 text-[11px] font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
                              >
                                <UserCheck className="h-3 w-3" />
                                领取线索
                              </button>
                            )}
                            {!lead.is_pool && !isConverted && canWrite && !readOnly && (
                              <button
                                type="button"
                                onClick={() => openConvertModal(lead)}
                                className="inline-flex h-7 items-center gap-1 rounded-md bg-emerald-600 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                              >
                                <ArrowRightCircle className="h-3 w-3" />
                                转为客户与商机
                              </button>
                            )}
                            {!lead.is_pool && !isConverted && canWrite && !readOnly && (
                              <button
                                type="button"
                                onClick={() => {
                                  setReleaseTarget(lead)
                                  setReleaseReason('')
                                }}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                              >
                                <Undo2 className="h-3 w-3" />
                                退回公海
                              </button>
                            )}
                            {canWrite && !readOnly && (
                              <button
                                type="button"
                                onClick={() => openEditModal(lead)}
                                aria-label="编辑线索"
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-slate-500 hover:bg-slate-50"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {canDelete && !readOnly && !isConverted && (
                              <button
                                type="button"
                                disabled={busyId === lead.id}
                                onClick={() => void handleDelete(lead)}
                                aria-label="删除线索"
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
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

            {/* Mobile Cards (Zero Horizontal Overflow at 390px) */}
            <div className="divide-y divide-slate-100 lg:hidden">
              {leads.map((lead) => {
                const st = LEAD_STATUS_MAP[lead.status] || LEAD_STATUS_MAP.new
                const isConverted = Boolean(lead.converted_customer_id)
                return (
                  <div key={lead.id} className="space-y-2.5 p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => void openLeadDetail(lead.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[11px] font-semibold text-[#2F567E]">
                            {lead.lead_no}
                          </span>
                          {lead.is_pool && (
                            <span className="rounded-full bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700">
                              公海池
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 truncate text-sm font-semibold text-slate-900">
                          {lead.lead_name}
                        </div>
                      </button>
                      <span
                        className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${st.cls}`}
                      >
                        {st.label}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-slate-600">
                      <div className="truncate">公司：{lead.company_name || '-'}</div>
                      <div className="truncate">联系人：{lead.contact_name || '-'}</div>
                      <div className="truncate">
                        首响：{formatDurationSeconds(lead.first_response_seconds)}
                      </div>
                      <div className="truncate text-right font-mono font-semibold text-slate-800">
                        {lead.estimated_value > 0
                          ? formatMoney(lead.estimated_value, lead.currency)
                          : '-'}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void openLeadDetail(lead.id)}
                        className="inline-flex h-9 items-center rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700"
                      >
                        查看详情
                      </button>
                      {lead.is_pool && canWrite && !readOnly && (
                        <button
                          type="button"
                          disabled={busyId === lead.id}
                          onClick={() => void handleClaim(lead)}
                          className="inline-flex h-9 items-center gap-1 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white"
                        >
                          <UserCheck className="h-3.5 w-3.5" />
                          领取线索
                        </button>
                      )}
                      {!lead.is_pool && !isConverted && canWrite && !readOnly && (
                        <button
                          type="button"
                          onClick={() => openConvertModal(lead)}
                          className="inline-flex h-9 items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white"
                        >
                          <ArrowRightCircle className="h-3.5 w-3.5" />
                          一键转化
                        </button>
                      )}
                      {!lead.is_pool && !isConverted && canWrite && !readOnly && (
                        <button
                          type="button"
                          onClick={() => {
                            setReleaseTarget(lead)
                            setReleaseReason('')
                          }}
                          className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-600"
                        >
                          退回公海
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

      {/* Lead Detail Slide-Over Drawer */}
      <SlideDrawer
        open={Boolean(selectedLead)}
        onClose={() => setSelectedLead(null)}
        title={selectedLead?.lead_name || ''}
        subtitle={
          selectedLead
            ? `${selectedLead.lead_no} · 来源：${getLeadSourceLabel(selectedLead.source)} · 首响：${formatDurationSeconds(selectedLead.first_response_seconds)}`
            : ''
        }
        headerBadge={
          selectedLead && (
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium ${
                (LEAD_STATUS_MAP[selectedLead.status] || LEAD_STATUS_MAP.new).cls
              }`}
            >
              {(LEAD_STATUS_MAP[selectedLead.status] || LEAD_STATUS_MAP.new).label}
            </span>
          )
        }
        headerActions={
          selectedLead &&
          canWrite &&
          !readOnly && (
            <>
              {selectedLead.is_pool ? (
                <button
                  type="button"
                  onClick={() => void handleClaim(selectedLead)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white hover:bg-[#254566]"
                >
                  <UserCheck className="h-3.5 w-3.5" />
                  领取至名下
                </button>
              ) : (
                <>
                  {!selectedLead.converted_customer_id && (
                    <button
                      type="button"
                      onClick={() => openConvertModal(selectedLead)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      <ArrowRightCircle className="h-3.5 w-3.5" />
                      一键转为客户与商机
                    </button>
                  )}
                  {!selectedLead.converted_customer_id && (
                    <button
                      type="button"
                      onClick={() => {
                        setReleaseTarget(selectedLead)
                        setReleaseReason('')
                      }}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Undo2 className="h-3.5 w-3.5" />
                      退回公海
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                onClick={() => openEditModal(selectedLead)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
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
            正在加载线索详情...
          </div>
        ) : (
          selectedLead && (
            <>
              {selectedLead.converted_customer_id && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-2.5 text-xs text-emerald-900">
                  <span>
                    该线索已转化为正式客户{' '}
                    <strong className="font-mono">
                      {selectedLead.converted_customer_code || `#${selectedLead.converted_customer_id}`}
                    </strong>
                    {selectedLead.converted_opportunity_id ? ' 并同步生成跟进商机。' : '。'}
                  </span>
                  {selectedLead.converted_opportunity_id && onJumpToOpportunity && (
                    <button
                      type="button"
                      onClick={() => {
                        const oppId = selectedLead.converted_opportunity_id!
                        setSelectedLead(null)
                        onJumpToOpportunity(oppId)
                      }}
                      className="font-semibold text-emerald-800 underline"
                    >
                      查看关联商机
                    </button>
                  )}
                </div>
              )}

              <DocumentConnectionsBar
                doctype="crm_lead"
                docId={selectedLead.id}
                docNo={selectedLead.lead_no}
                targets={[
                  {
                    doctype: 'crm_opportunity',
                    label: '关联商机',
                    module_key: 'crm',
                    onCreate:
                      !selectedLead.is_pool && !selectedLead.converted_customer_id
                        ? () => openConvertModal(selectedLead)
                        : undefined,
                    disableCreate:
                      selectedLead.is_pool || Boolean(selectedLead.converted_customer_id),
                  },
                ]}
              />

              {/* Lead Profile Card */}
              <section className="rounded-xl border border-slate-200/80 bg-white p-4">
                <h3 className="mb-3 text-xs font-semibold text-slate-800">线索档案信息</h3>
                <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-3">
                  <div>
                    <dt className="text-slate-400">公司名称</dt>
                    <dd className="mt-0.5 flex items-center gap-1 font-medium text-slate-800">
                      <Building2 className="h-3.5 w-3.5 text-slate-400" />
                      {selectedLead.company_name || '-'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">联系人</dt>
                    <dd className="mt-0.5 font-medium text-slate-800">
                      {selectedLead.contact_name || '-'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">国家 / 地区</dt>
                    <dd className="mt-0.5 flex items-center gap-1 font-medium text-slate-800">
                      <Globe className="h-3.5 w-3.5 text-slate-400" />
                      {[selectedLead.country, selectedLead.region].filter(Boolean).join(' / ') || '-'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">电子邮箱</dt>
                    <dd className="mt-0.5 flex items-center gap-1 font-medium text-slate-800 break-all">
                      <Mail className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      {selectedLead.email || '-'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">联系电话 / WhatsApp</dt>
                    <dd className="mt-0.5 flex items-center gap-1 font-medium text-slate-800">
                      <Phone className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      {[selectedLead.phone, selectedLead.whatsapp].filter(Boolean).join(' / ') || '-'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">预估成交额</dt>
                    <dd className="mt-0.5 font-mono font-semibold text-slate-900">
                      {selectedLead.estimated_value > 0
                        ? formatMoney(selectedLead.estimated_value, selectedLead.currency)
                        : '-'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">归属负责人</dt>
                    <dd className="mt-0.5 font-medium text-slate-800">
                      {selectedLead.is_pool
                        ? '公海线索池（待领取）'
                        : formatUserDisplayName(selectedLead.owner_name) || '-'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">首次响应耗时</dt>
                    <dd className="mt-0.5 font-medium text-slate-800 tabular-nums">
                      {formatDurationSeconds(selectedLead.first_response_seconds)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">下次计划跟进</dt>
                    <dd className="mt-0.5 font-medium text-slate-800 tabular-nums">
                      {formatDateTime(selectedLead.next_followup_at)}
                    </dd>
                  </div>
                </dl>
                {selectedLead.notes && (
                  <div className="mt-3 rounded-lg bg-slate-50 p-3 text-xs leading-5 text-slate-600">
                    <span className="font-semibold text-slate-700">线索备注：</span>
                    {selectedLead.notes}
                  </div>
                )}
              </section>

              <CustomFieldsSection
                doctype="crm_lead"
                value={selectedLead.custom_fields}
                readOnly
              />

              {/* Quick Follow-Up Box */}
              <section className="rounded-xl border border-slate-200/80 bg-white p-4">
                <div className="mb-3 flex items-center gap-2">
                  <MessageSquarePlus className="h-4 w-4 text-[#2F567E]" />
                  <h3 className="text-xs font-semibold text-slate-800">跟进记录与快速登记</h3>
                </div>
                {canWrite && !readOnly && (
                  <div className="mb-3 space-y-2 rounded-lg border border-slate-200/80 bg-slate-50/50 p-3">
                    <textarea
                      rows={2}
                      value={quickFollowupText}
                      onChange={(e) => setQuickFollowupText(e.target.value)}
                      placeholder="输入本次电话、WhatsApp 或邮件跟进纪要（首次登记将自动记录首次响应耗时）..."
                      className={TEXTAREA_CLS}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="flex items-center gap-2 text-xs text-slate-600">
                        <span>下次跟进提醒：</span>
                        <input
                          type="datetime-local"
                          value={quickFollowupNext}
                          onChange={(e) => setQuickFollowupNext(e.target.value)}
                          className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs outline-none focus:border-[#2F567E]"
                        />
                      </label>
                      <button
                        type="button"
                        disabled={!quickFollowupText.trim() || savingFollowup}
                        onClick={() => void handleQuickFollowup()}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
                      >
                        {savingFollowup && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        记录跟进
                      </button>
                    </div>
                  </div>
                )}

                {selectedLead.activities && selectedLead.activities.length > 0 ? (
                  <ul className="space-y-2">
                    {selectedLead.activities.map((act) => (
                      <li
                        key={act.id}
                        className="rounded-lg border border-slate-100 bg-slate-50/60 p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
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
                        {act.next_followup_at && (
                          <div className="mt-1 text-[11px] text-amber-700">
                            计划下次跟进：{formatDateTime(act.next_followup_at)}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="py-4 text-center text-xs text-slate-400">暂无线索跟进记录</div>
                )}
              </section>

              <DocumentTimeline doctype="crm_lead" docId={selectedLead.id} />
            </>
          )
        )}
      </SlideDrawer>

      {/* Create / Edit Lead Modal */}
      <DialogModal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingLead ? `编辑线索 · ${editingLead.lead_no}` : '新建销售线索'}
        subtitle="录入潜在客户基本信息，支持直接归入本人跟进或放入公海线索池"
        footer={
          <>
            <button
              type="button"
              onClick={() => setEditorOpen(false)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveLead()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {editingLead ? '保存修改' : '确认创建'}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block sm:col-span-2">
              <span className="mb-1 block text-xs font-medium text-slate-700">
                线索名称 / 询盘主题 <span className="text-rose-500">*</span>
              </span>
              <input
                type="text"
                value={form.lead_name}
                onChange={(e) => setForm((p) => ({ ...p, lead_name: e.target.value }))}
                placeholder="例如：德国工业电源代理商询盘"
                className={INPUT_CLS}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">客户公司名称</span>
              <input
                type="text"
                value={form.company_name || ''}
                onChange={(e) => setForm((p) => ({ ...p, company_name: e.target.value }))}
                placeholder="选填"
                className={INPUT_CLS}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">联系人姓名</span>
              <input
                type="text"
                value={form.contact_name || ''}
                onChange={(e) => setForm((p) => ({ ...p, contact_name: e.target.value }))}
                placeholder="选填"
                className={INPUT_CLS}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">电子邮箱</span>
              <input
                type="email"
                value={form.email || ''}
                onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
                placeholder="选填"
                className={INPUT_CLS}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">电话 / WhatsApp</span>
              <input
                type="text"
                value={form.whatsapp || ''}
                onChange={(e) => setForm((p) => ({ ...p, whatsapp: e.target.value, phone: e.target.value }))}
                placeholder="例如：+1 415 555 0199"
                className={INPUT_CLS}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">国家 / 市场区域</span>
              <input
                type="text"
                value={form.country || ''}
                onChange={(e) => setForm((p) => ({ ...p, country: e.target.value }))}
                placeholder="例如：美国 / 德国 / 阿联酋"
                className={INPUT_CLS}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">线索来源</span>
              <select
                value={form.source || 'manual'}
                onChange={(e) => setForm((p) => ({ ...p, source: e.target.value }))}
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
              <span className="mb-1 block text-xs font-medium text-slate-700">线索状态</span>
              <select
                value={form.status || 'new'}
                onChange={(e) => setForm((p) => ({ ...p, status: e.target.value as ErpCrmLeadStatus }))}
                className={INPUT_CLS}
              >
                {(Object.keys(LEAD_STATUS_MAP) as ErpCrmLeadStatus[]).map((k) => (
                  <option key={k} value={k}>
                    {LEAD_STATUS_MAP[k].label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">意向评级</span>
              <select
                value={form.qualification_status || 'unqualified'}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    qualification_status: e.target.value as ErpCrmQualificationStatus,
                  }))
                }
                className={INPUT_CLS}
              >
                {(Object.keys(QUALIFICATION_MAP) as ErpCrmQualificationStatus[]).map((k) => (
                  <option key={k} value={k}>
                    {QUALIFICATION_MAP[k].label}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-3 gap-2">
              <label className="col-span-2 block">
                <span className="mb-1 block text-xs font-medium text-slate-700">预估金额</span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={form.estimated_value ?? 0}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, estimated_value: Number(e.target.value) || 0 }))
                  }
                  className={`${INPUT_CLS} tabular-nums`}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-700">币种</span>
                <select
                  value={form.currency || 'USD'}
                  onChange={(e) => setForm((p) => ({ ...p, currency: e.target.value }))}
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
              <span className="mb-1 block text-xs font-medium text-slate-700">下次跟进提醒</span>
              <input
                type="datetime-local"
                value={nextFollowupInput}
                onChange={(e) => setNextFollowupInput(e.target.value)}
                className={INPUT_CLS}
              />
            </label>
            <label className="block sm:col-span-2">
              <span className="mb-1 block text-xs font-medium text-slate-700">
                线索标签（逗号或空格分隔）
              </span>
              <input
                type="text"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                placeholder="例如：大客户，OEM定制，高毛利"
                className={INPUT_CLS}
              />
            </label>
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 sm:col-span-2">
              <input
                type="checkbox"
                checked={Boolean(form.is_pool)}
                onChange={(e) => setForm((p) => ({ ...p, is_pool: e.target.checked }))}
                className="h-4 w-4 accent-[#2F567E]"
              />
              <span>放入「公海线索池」（不指定个人归属，供销售团队自主领取跟进）</span>
            </label>
            <label className="block sm:col-span-2">
              <span className="mb-1 block text-xs font-medium text-slate-700">备注说明</span>
              <textarea
                rows={3}
                value={form.notes || ''}
                onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
                placeholder="记录客户背景、需求品项或沟通要点..."
                className={TEXTAREA_CLS}
              />
            </label>
          </div>

          <CustomFieldsSection
            doctype="crm_lead"
            value={form.custom_fields}
            onChange={(next) => setForm((p) => ({ ...p, custom_fields: next }))}
          />
        </div>
      </DialogModal>

      {/* Release to Pool Modal */}
      <DialogModal
        open={Boolean(releaseTarget)}
        onClose={() => setReleaseTarget(null)}
        title="退回公海线索池"
        subtitle={releaseTarget ? `将线索「${releaseTarget.lead_name}」退回公海供其他同事领取` : ''}
        maxWidthClass="max-w-md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setReleaseTarget(null)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={releasing}
              onClick={() => void handleRelease()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
            >
              {releasing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              确认退回公海
            </button>
          </>
        }
      >
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-700">退回原因（选填）</span>
          <textarea
            rows={3}
            value={releaseReason}
            onChange={(e) => setReleaseReason(e.target.value)}
            placeholder="例如：暂未联系上 / 区域不匹配，释放给同事继续跟进"
            className={TEXTAREA_CLS}
          />
        </label>
      </DialogModal>

      {/* One-Click Convert to Official Customer & Opportunity Modal */}
      <DialogModal
        open={Boolean(convertTarget)}
        onClose={() => setConvertTarget(null)}
        title="一键转为正式客户与商机"
        subtitle={
          convertTarget
            ? `线索 ${convertTarget.lead_no}（${convertTarget.company_name || convertTarget.lead_name}）将直接同步至正式客户档案（trade_customers）`
            : ''
        }
        maxWidthClass="max-w-xl"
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
              onClick={() => void handleConvert()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {converting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              确认一键转化
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">
              目标客户归属（不选则自动新建正式客户）
            </span>
            <select
              value={convertCustomerId}
              onChange={(e) => setConvertCustomerId(e.target.value)}
              className={INPUT_CLS}
            >
              <option value="">自动新建正式客户档案</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.customer_code ? `[${c.customer_code}] ` : ''}
                  {c.name}
                  {c.company_name ? ` (${c.company_name})` : ''}
                </option>
              ))}
            </select>
          </label>

          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/50 px-3 py-2.5 text-xs font-medium text-emerald-900">
            <input
              type="checkbox"
              checked={convertCreateOpp}
              onChange={(e) => setConvertCreateOpp(e.target.checked)}
              className="h-4 w-4 accent-emerald-600"
            />
            <span>同步创建销售商机并纳入商机管道看板</span>
          </label>

          {convertCreateOpp && (
            <div className="grid gap-3 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3.5 sm:grid-cols-2">
              <label className="block sm:col-span-2">
                <span className="mb-1 block text-xs font-medium text-slate-700">商机标题</span>
                <input
                  type="text"
                  value={convertOppTitle}
                  onChange={(e) => setConvertOppTitle(e.target.value)}
                  className={INPUT_CLS}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-700">初始商机阶段</span>
                <select
                  value={convertStageId}
                  onChange={(e) => setConvertStageId(e.target.value)}
                  className={INPUT_CLS}
                >
                  {stages
                    .filter((s) => !s.is_closed_lost)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.default_probability}%)
                      </option>
                    ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-700">预计成交日期</span>
                <input
                  type="date"
                  value={convertCloseDate}
                  onChange={(e) => setConvertCloseDate(e.target.value)}
                  className={INPUT_CLS}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-700">预计成交金额</span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={convertAmount}
                  onChange={(e) => setConvertAmount(e.target.value)}
                  placeholder="0.00"
                  className={`${INPUT_CLS} tabular-nums`}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-700">商机币种</span>
                <select
                  value={convertCurrency}
                  onChange={(e) => setConvertCurrency(e.target.value)}
                  className={INPUT_CLS}
                >
                  <option value="USD">USD</option>
                  <option value="CNY">CNY</option>
                  <option value="EUR">EUR</option>
                  <option value="GBP">GBP</option>
                </select>
              </label>
            </div>
          )}

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">转化备注</span>
            <textarea
              rows={2}
              value={convertNotes}
              onChange={(e) => setConvertNotes(e.target.value)}
              placeholder="选填"
              className={TEXTAREA_CLS}
            />
          </label>
        </div>
      </DialogModal>
    </div>
  )
}
