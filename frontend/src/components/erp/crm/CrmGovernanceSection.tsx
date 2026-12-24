'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  Edit3,
  FileSignature,
  Handshake,
  Info,
  Loader2,
  Lock,
  Plus,
  ShieldCheck,
  Trash2,
  Unlock,
} from 'lucide-react'
import { crmApi } from '@/lib/erp/crmBuyingApi'
import { formatUserDisplayName } from '@/lib/formatUserName'
import type { TradeCustomer } from '@/types'
import type {
  ErpBlanketOrder,
  ErpBlanketOrderInput,
  ErpBlanketOrderItemIn,
  ErpBlanketOrderStatus,
  ErpCrmCreditControl,
  ErpSalesPartner,
  ErpSalesPartnerInput,
} from '@/types/erpCrmBuying'
import {
  BLANKET_STATUS_MAP,
  DialogModal,
  INPUT_CLS,
  PARTNER_TYPE_OPTIONS,
  TEXTAREA_CLS,
  addDaysISODate,
  formatDate,
  formatMoney,
  getPartnerTypeLabel,
  toDateInput,
  todayISODate,
  type ToastNotice,
} from './crmShared'

interface CrmGovernanceSectionProps {
  search: string
  customers: TradeCustomer[]
  canCreate: boolean
  canWrite: boolean
  canDelete: boolean
  readOnly: boolean
  onChanged: () => void
  onToast: (toast: ToastNotice) => void
}

export function CrmGovernanceSection({
  search,
  customers,
  canCreate,
  canWrite,
  canDelete,
  readOnly,
  onChanged,
  onToast,
}: CrmGovernanceSectionProps) {
  const [subTab, setSubTab] = useState<'credit' | 'blanket' | 'partners'>('credit')

  /* ---------------- Credit Controls ---------------- */
  const [credits, setCredits] = useState<ErpCrmCreditControl[]>([])
  const [onlyOnHold, setOnlyOnHold] = useState(false)
  const [creditLoading, setCreditLoading] = useState(false)
  const [editingCredit, setEditingCredit] = useState<ErpCrmCreditControl | null>(null)
  const [creditLimit, setCreditLimit] = useState('0')
  const [creditCurrency, setCreditCurrency] = useState('USD')
  const [overdueThreshold, setOverdueThreshold] = useState('0')
  const [paymentTermsDays, setPaymentTermsDays] = useState('0')
  const [isOnHold, setIsOnHold] = useState(false)
  const [holdReleaseDate, setHoldReleaseDate] = useState('')
  const [savingCredit, setSavingCredit] = useState(false)

  /* ---------------- Blanket Orders ---------------- */
  const [blankets, setBlankets] = useState<ErpBlanketOrder[]>([])
  const [blanketLoading, setBlanketLoading] = useState(false)
  const [blanketModalOpen, setBlanketModalOpen] = useState(false)
  const [editingBlanket, setEditingBlanket] = useState<ErpBlanketOrder | null>(null)
  const [bCustomerId, setBCustomerId] = useState('')
  const [bTitle, setBTitle] = useState('')
  const [bCurrency, setBCurrency] = useState('USD')
  const [bFromDate, setBFromDate] = useState(todayISODate())
  const [bToDate, setBToDate] = useState(addDaysISODate(365))
  const [bAllowance, setBAllowance] = useState('10')
  const [bStatus, setBStatus] = useState<ErpBlanketOrderStatus>('active')
  const [bTerms, setBTerms] = useState('')
  const [bNotes, setBNotes] = useState('')
  const [bItems, setBItems] = useState<ErpBlanketOrderItemIn[]>([
    { sku: '', product_name: '', unit: '件', qty: 100, rate: 0 },
  ])
  const [savingBlanket, setSavingBlanket] = useState(false)

  /* ---------------- Sales Partners ---------------- */
  const [partners, setPartners] = useState<ErpSalesPartner[]>([])
  const [partnerLoading, setPartnerLoading] = useState(false)
  const [partnerModalOpen, setPartnerModalOpen] = useState(false)
  const [editingPartner, setEditingPartner] = useState<ErpSalesPartner | null>(null)
  const [pCode, setPCode] = useState('')
  const [pName, setPName] = useState('')
  const [pType, setPType] = useState('agent')
  const [pContact, setPContact] = useState('')
  const [pEmail, setPEmail] = useState('')
  const [pPhone, setPPhone] = useState('')
  const [pCommission, setPCommission] = useState('5')
  const [pStatus, setPStatus] = useState<'active' | 'inactive'>('active')
  const [pNotes, setPNotes] = useState('')
  const [savingPartner, setSavingPartner] = useState(false)

  const loadCredits = useCallback(async () => {
    setCreditLoading(true)
    try {
      const res = await crmApi.listCreditControls({
        search: search.trim() || undefined,
        only_on_hold: onlyOnHold || undefined,
      })
      if (res.code === 0 && Array.isArray(res.data)) setCredits(res.data)
    } finally {
      setCreditLoading(false)
    }
  }, [onlyOnHold, search])

  const loadBlankets = useCallback(async () => {
    setBlanketLoading(true)
    try {
      const res = await crmApi.listBlanketOrders({
        order_type: 'selling',
        search: search.trim() || undefined,
      })
      if (res.code === 0 && Array.isArray(res.data)) setBlankets(res.data)
    } finally {
      setBlanketLoading(false)
    }
  }, [search])

  const loadPartners = useCallback(async () => {
    setPartnerLoading(true)
    try {
      const res = await crmApi.listSalesPartners({
        search: search.trim() || undefined,
      })
      if (res.code === 0 && Array.isArray(res.data)) setPartners(res.data)
    } finally {
      setPartnerLoading(false)
    }
  }, [search])

  useEffect(() => {
    if (subTab === 'credit') void loadCredits()
    if (subTab === 'blanket') void loadBlankets()
    if (subTab === 'partners') void loadPartners()
  }, [loadBlankets, loadCredits, loadPartners, subTab])

  const openEditCredit = (row: ErpCrmCreditControl) => {
    setEditingCredit(row)
    setCreditLimit(String(row.credit_limit || 0))
    setCreditCurrency(row.credit_limit_currency || 'USD')
    setOverdueThreshold(String(row.overdue_threshold || 0))
    setPaymentTermsDays(String(row.payment_terms_days || 0))
    setIsOnHold(Boolean(row.is_on_hold))
    setHoldReleaseDate(toDateInput(row.hold_release_date))
  }

  const handleSaveCredit = async () => {
    if (!editingCredit || readOnly || !canWrite) return
    setSavingCredit(true)
    try {
      const res = await crmApi.updateCreditControl(editingCredit.customer_id, {
        credit_limit: Number(creditLimit) || 0,
        credit_limit_currency: creditCurrency,
        overdue_threshold: Number(overdueThreshold) || 0,
        payment_terms_days: Number(paymentTermsDays) || 0,
        is_on_hold: isOnHold,
        hold_release_date: holdReleaseDate || '',
      })
      if (res.code !== 0) {
        onToast({ tone: 'error', message: res.message || '更新授信风控策略失败' })
        return
      }
      setEditingCredit(null)
      onToast({ tone: 'success', message: `已更新客户「${editingCredit.customer_name}」的授信风控设置` })
      await loadCredits()
      onChanged()
    } finally {
      setSavingCredit(false)
    }
  }

  const handleQuickToggleHold = async (row: ErpCrmCreditControl) => {
    if (readOnly || !canWrite) return
    const nextHold = !row.is_on_hold
    const res = await crmApi.updateCreditControl(row.customer_id, { is_on_hold: nextHold })
    if (res.code !== 0) {
      onToast({ tone: 'error', message: res.message || '切换冻结状态失败' })
      return
    }
    onToast({
      tone: nextHold ? 'warning' : 'success',
      message: nextHold
        ? `已冻结客户「${row.customer_name}」赊销下单权限`
        : `已解除客户「${row.customer_name}」下单冻结`,
    })
    await loadCredits()
    onChanged()
  }

  const openBlanketEditor = (row?: ErpBlanketOrder) => {
    if (row) {
      setEditingBlanket(row)
      setBCustomerId(row.customer_id ? String(row.customer_id) : '')
      setBTitle(row.title || '')
      setBCurrency(row.currency || 'USD')
      setBFromDate(toDateInput(row.from_date))
      setBToDate(toDateInput(row.to_date))
      setBAllowance(String(row.allowance_percent || 0))
      setBStatus(row.status)
      setBTerms(row.terms || '')
      setBNotes(row.notes || '')
      setBItems(
        row.items && row.items.length > 0
          ? row.items.map((it) => ({
              item_id: it.item_id ?? null,
              sku: it.sku,
              product_name: it.product_name,
              unit: it.unit,
              qty: it.qty,
              rate: it.rate,
            }))
          : [{ sku: '', product_name: '', unit: '件', qty: 100, rate: 0 }],
      )
    } else {
      setEditingBlanket(null)
      setBCustomerId('')
      setBTitle('')
      setBCurrency('USD')
      setBFromDate(todayISODate())
      setBToDate(addDaysISODate(365))
      setBAllowance('10')
      setBStatus('active')
      setBTerms('')
      setBNotes('')
      setBItems([{ sku: '', product_name: '', unit: '件', qty: 100, rate: 0 }])
    }
    setBlanketModalOpen(true)
  }

  const handleSaveBlanket = async () => {
    const validItems = bItems.filter((it) => it.product_name.trim() && Number(it.qty) > 0)
    if (validItems.length === 0) {
      onToast({ tone: 'warning', message: '请至少填写一行有效的框架协议商品明细' })
      return
    }
    setSavingBlanket(true)
    try {
      const payload: ErpBlanketOrderInput = {
        order_type: 'selling',
        customer_id: bCustomerId ? Number(bCustomerId) : null,
        title: bTitle.trim(),
        currency: bCurrency,
        from_date: bFromDate,
        to_date: bToDate,
        allowance_percent: Number(bAllowance) || 0,
        status: bStatus,
        terms: bTerms.trim(),
        notes: bNotes.trim(),
        items: validItems.map((it) => ({
          ...it,
          product_name: it.product_name.trim(),
          sku: (it.sku || '').trim(),
          unit: (it.unit || '件').trim(),
          qty: Number(it.qty),
          rate: Number(it.rate) || 0,
        })),
      }
      const res = editingBlanket
        ? await crmApi.updateBlanketOrder(editingBlanket.id, payload)
        : await crmApi.createBlanketOrder(payload)
      if (res.code !== 0) {
        onToast({ tone: 'error', message: res.message || '保存年度框架协议失败' })
        return
      }
      setBlanketModalOpen(false)
      onToast({ tone: 'success', message: editingBlanket ? '框架协议已更新' : '年度框架协议已创建' })
      await loadBlankets()
    } finally {
      setSavingBlanket(false)
    }
  }

  const handleDeleteBlanket = async (row: ErpBlanketOrder) => {
    if (readOnly || !canDelete) return
    if (!window.confirm(`确定删除框架协议「${row.blanket_no}」吗？`)) return
    const res = await crmApi.deleteBlanketOrder(row.id)
    if (res.code !== 0) {
      onToast({ tone: 'error', message: res.message || '删除框架协议失败' })
      return
    }
    onToast({ tone: 'success', message: '框架协议已删除' })
    await loadBlankets()
  }

  const openPartnerEditor = (row?: ErpSalesPartner) => {
    if (row) {
      setEditingPartner(row)
      setPCode(row.partner_code)
      setPName(row.name)
      setPType(row.partner_type || 'agent')
      setPContact(row.contact_name || '')
      setPEmail(row.email || '')
      setPPhone(row.phone || '')
      setPCommission(String(row.commission_rate || 0))
      setPStatus(row.status || 'active')
      setPNotes(row.notes || '')
    } else {
      setEditingPartner(null)
      setPCode('')
      setPName('')
      setPType('agent')
      setPContact('')
      setPEmail('')
      setPPhone('')
      setPCommission('5')
      setPStatus('active')
      setPNotes('')
    }
    setPartnerModalOpen(true)
  }

  const handleSavePartner = async () => {
    if (!pName.trim()) {
      onToast({ tone: 'warning', message: '请填写渠道合作伙伴名称' })
      return
    }
    setSavingPartner(true)
    try {
      const payload: ErpSalesPartnerInput = {
        partner_code: pCode.trim() || undefined,
        name: pName.trim(),
        partner_type: pType,
        contact_name: pContact.trim(),
        email: pEmail.trim(),
        phone: pPhone.trim(),
        commission_rate: Number(pCommission) || 0,
        status: pStatus,
        notes: pNotes.trim(),
      }
      const res = editingPartner
        ? await crmApi.updateSalesPartner(editingPartner.id, payload)
        : await crmApi.createSalesPartner(payload)
      if (res.code !== 0) {
        onToast({ tone: 'error', message: res.message || '保存渠道合作伙伴失败' })
        return
      }
      setPartnerModalOpen(false)
      onToast({ tone: 'success', message: editingPartner ? '渠道伙伴已更新' : '渠道伙伴已创建' })
      await loadPartners()
    } finally {
      setSavingPartner(false)
    }
  }

  const handleDeletePartner = async (row: ErpSalesPartner) => {
    if (readOnly || !canDelete) return
    if (!window.confirm(`确定删除渠道伙伴「${row.name}」吗？`)) return
    const res = await crmApi.deleteSalesPartner(row.id)
    if (res.code !== 0) {
      onToast({ tone: 'error', message: res.message || '删除渠道伙伴失败' })
      return
    }
    onToast({ tone: 'success', message: '渠道伙伴已删除' })
    await loadPartners()
  }

  return (
    <div className="space-y-3.5">
      {/* Sub-navigation Pills */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white p-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'credit', label: 'B2B 客户授信风控', icon: ShieldCheck },
              { id: 'blanket', label: '年度框架协议', icon: FileSignature },
              { id: 'partners', label: '渠道合作伙伴', icon: Handshake },
            ] as const
          ).map((item) => {
            const Icon = item.icon
            const active = subTab === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSubTab(item.id)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition ${
                  active
                    ? 'bg-[#2F567E] text-white shadow-2xs'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            )
          })}
        </div>

        {subTab === 'credit' && (
          <label className="flex cursor-pointer items-center gap-2 px-2 text-xs text-slate-600">
            <input
              type="checkbox"
              checked={onlyOnHold}
              onChange={(e) => setOnlyOnHold(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#2F567E]"
            />
            仅显示已冻结客户
          </label>
        )}

        {subTab === 'blanket' && canCreate && !readOnly && (
          <button
            type="button"
            onClick={() => openBlanketEditor()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white hover:bg-[#254566]"
          >
            <Plus className="h-3.5 w-3.5" />
            新建年度框架协议
          </button>
        )}

        {subTab === 'partners' && canCreate && !readOnly && (
          <button
            type="button"
            onClick={() => openPartnerEditor()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white hover:bg-[#254566]"
          >
            <Plus className="h-3.5 w-3.5" />
            新增渠道合作伙伴
          </button>
        )}
      </div>

      {/* ================= 1. B2B Credit Controls ================= */}
      {subTab === 'credit' && (
        <div className="space-y-3">
          {/* Mandatory Clear Conceptual Distinction Notice */}
          <div className="flex items-start gap-2.5 rounded-xl border border-sky-200/80 bg-sky-50/75 px-4 py-3 text-xs text-[#224264]">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#2F567E]" />
            <div className="leading-5">
              <strong className="font-semibold">
                重要口径区分：「B2B 客户授信额度」与外贸既有「客户挂账余额」严格独立核算：
              </strong>
              <span className="ml-1">
                本页管理的是允许 B2B 客户先货后款/赊销的<strong>信用风险上限</strong>（结合应收未结 + 在途订单敞口风控，设为 0 则不限制赊销）；与客户缺货退款留存/预存产生的「客户挂账余额」互不覆盖、互不抵消。
              </span>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            {creditLoading ? (
              <div className="flex items-center justify-center gap-2 py-14 text-xs text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                正在核算客户授信与风险敞口...
              </div>
            ) : credits.length === 0 ? (
              <div className="py-14 text-center text-xs text-slate-400">暂无匹配的客户授信档案</div>
            ) : (
              <>
                <div className="hidden overflow-x-auto lg:block">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                        <th className="px-4 py-3">客户档案</th>
                        <th className="px-3 py-3 text-right">B2B 授信额度</th>
                        <th className="px-3 py-3 text-right">应收未结 / 在途订单</th>
                        <th className="px-3 py-3">信用占用率</th>
                        <th className="px-3 py-3 text-center">默认账期</th>
                        <th className="px-3 py-3 text-center">风控冻结状态</th>
                        <th className="px-4 py-3 text-right">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {credits.map((row) => (
                        <tr key={row.customer_id} className="transition hover:bg-slate-50/60">
                          <td className="px-4 py-3">
                            <div className="font-semibold text-slate-900">{row.customer_name}</div>
                            <div className="text-[11px] text-slate-400">
                              {row.customer_code}
                              {row.company_name ? ` · ${row.company_name}` : ''}
                              {row.owner_name ? ` · 负责人 ${formatUserDisplayName(row.owner_name)}` : ''}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                            {row.credit_limit > 0
                              ? formatMoney(row.credit_limit, row.credit_limit_currency)
                              : '不限额 (现款/默认)'}
                            {row.overdue_threshold > 0 && (
                              <div className="text-[10px] font-normal text-slate-400">
                                逾期阈值 {formatMoney(row.overdue_threshold, row.credit_limit_currency)}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">
                            <div>总敞口 {formatMoney(row.total_exposure, row.credit_limit_currency)}</div>
                            <div className="text-[10px] text-slate-400">
                              应收 {formatMoney(row.ar_outstanding_amount, row.credit_limit_currency)} + 在途{' '}
                              {formatMoney(row.open_orders_amount, row.credit_limit_currency)}
                            </div>
                          </td>
                          <td className="px-3 py-3">
                            {row.credit_limit > 0 ? (
                              <div className="w-36">
                                <div className="mb-1 flex items-center justify-between text-[11px] tabular-nums">
                                  <span
                                    className={
                                      row.is_over_limit
                                        ? 'font-bold text-rose-600'
                                        : 'font-medium text-slate-600'
                                    }
                                  >
                                    {row.utilization_percent.toFixed(1)}%
                                  </span>
                                  {row.is_over_limit && (
                                    <span className="inline-flex items-center gap-0.5 font-semibold text-rose-600">
                                      <AlertTriangle className="h-3 w-3" />
                                      超授信
                                    </span>
                                  )}
                                </div>
                                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                                  <div
                                    className={`h-full rounded-full ${
                                      row.is_over_limit
                                        ? 'bg-rose-500'
                                        : row.utilization_percent >= 80
                                          ? 'bg-amber-500'
                                          : 'bg-emerald-500'
                                    }`}
                                    style={{ width: `${Math.min(100, Math.max(0, row.utilization_percent))}%` }}
                                  />
                                </div>
                              </div>
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>
                          <td className="px-3 py-3 text-center tabular-nums text-slate-700">
                            {row.payment_terms_days > 0 ? `${row.payment_terms_days} 天` : '现款'}
                          </td>
                          <td className="px-3 py-3 text-center">
                            {row.is_on_hold ? (
                              <span className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
                                <Lock className="h-3 w-3" />
                                已冻结停发
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                                <Unlock className="h-3 w-3" />
                                正常放行
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            {canWrite && !readOnly && (
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleQuickToggleHold(row)}
                                  className={`h-7 rounded-md border px-2 text-[11px] font-semibold transition ${
                                    row.is_on_hold
                                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                      : 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                                  }`}
                                >
                                  {row.is_on_hold ? '解除冻结' : '冻结下单'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditCredit(row)}
                                  className="h-7 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  调整额度
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Cards */}
                <div className="divide-y divide-slate-100 lg:hidden">
                  {credits.map((row) => (
                    <div key={row.customer_id} className="space-y-2 p-3.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-semibold text-slate-900">
                            {row.customer_name}
                          </div>
                          <div className="text-[11px] text-slate-400">{row.customer_code}</div>
                        </div>
                        <span
                          className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                            row.is_on_hold
                              ? 'border-rose-200 bg-rose-50 text-rose-700'
                              : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {row.is_on_hold ? '已冻结' : '正常'}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-2.5">
                        <div>
                          <div className="text-[10px] text-slate-400">授信额度</div>
                          <div className="font-mono font-semibold text-slate-900">
                            {row.credit_limit > 0
                              ? formatMoney(row.credit_limit, row.credit_limit_currency)
                              : '不限额'}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] text-slate-400">总信用敞口</div>
                          <div className="font-mono font-semibold text-slate-900">
                            {formatMoney(row.total_exposure, row.credit_limit_currency)}
                          </div>
                        </div>
                      </div>
                      {canWrite && !readOnly && (
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => openEditCredit(row)}
                            className="h-9 flex-1 rounded-lg border border-slate-200 bg-white font-medium text-slate-700"
                          >
                            调整授信额度
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleQuickToggleHold(row)}
                            className={`h-9 flex-1 rounded-lg border font-semibold ${
                              row.is_on_hold
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'border-rose-200 bg-rose-50 text-rose-700'
                            }`}
                          >
                            {row.is_on_hold ? '解除冻结' : '冻结停发'}
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ================= 2. Annual Blanket Orders ================= */}
      {subTab === 'blanket' && (
        <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          {blanketLoading ? (
            <div className="flex items-center justify-center gap-2 py-14 text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              正在加载年度框架协议...
            </div>
          ) : blankets.length === 0 ? (
            <div className="py-14 text-center text-xs text-slate-400">
              暂无销售年度框架协议，点击右上角「新建年度框架协议」约定大客户年度单价与总量
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {blankets.map((b) => {
                const st = BLANKET_STATUS_MAP[b.status] || BLANKET_STATUS_MAP.active
                const pct = Math.min(100, Math.max(0, b.execution_percent || 0))
                return (
                  <div key={b.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#2F567E]">
                          {b.blanket_no}
                        </span>
                        <span className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${st.cls}`}>
                          {st.label}
                        </span>
                        <span className="text-sm font-semibold text-slate-900">
                          {b.title || '年度销售框架协议'}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                        <span>客户：{b.customer_name || '-'}</span>
                        <span className="tabular-nums">
                          有效期：{formatDate(b.from_date)} ~ {formatDate(b.to_date)}
                        </span>
                        <span className="font-mono font-semibold text-slate-800">
                          协议总额：{formatMoney(b.total_amount, b.currency)}
                        </span>
                      </div>
                      <div className="max-w-md pt-1">
                        <div className="mb-1 flex justify-between text-[11px] tabular-nums text-slate-500">
                          <span>
                            已执行 {b.ordered_qty} / 协议总量 {b.total_qty}（允许超额 {b.allowance_percent}%）
                          </span>
                          <span className="font-semibold text-[#2F567E]">{pct.toFixed(1)}%</span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                          <div className="h-full rounded-full bg-[#2F567E]" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    </div>
                    {!readOnly && (
                      <div className="flex shrink-0 items-center gap-1.5">
                        {canWrite && (
                          <button
                            type="button"
                            onClick={() => openBlanketEditor(b)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            编辑
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteBlanket(b)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                            aria-label="删除协议"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* ================= 3. Sales Partners ================= */}
      {subTab === 'partners' && (
        <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          {partnerLoading ? (
            <div className="flex items-center justify-center gap-2 py-14 text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              正在加载渠道合作伙伴...
            </div>
          ) : partners.length === 0 ? (
            <div className="py-14 text-center text-xs text-slate-400">
              暂无渠道合作伙伴档案，点击右上角「新增渠道合作伙伴」维护居间代理与默认佣金率
            </div>
          ) : (
            <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
              {partners.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-col justify-between rounded-xl border border-slate-200/80 bg-slate-50/40 p-4"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="font-mono text-[11px] font-semibold text-[#2F567E]">
                          {p.partner_code}
                        </span>
                        <h4 className="text-sm font-bold text-slate-900">{p.name}</h4>
                      </div>
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                          p.status === 'active'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-slate-200 bg-slate-100 text-slate-500'
                        }`}
                      >
                        {p.status === 'active' ? '合作中' : '已停用'}
                      </span>
                    </div>
                    <div className="mt-2 space-y-1 text-xs text-slate-600">
                      <div>渠道类型：{getPartnerTypeLabel(p.partner_type)}</div>
                      <div>
                        默认佣金比例：
                        <strong className="font-mono font-bold text-[#2F567E]">
                          {p.commission_rate}%
                        </strong>
                      </div>
                      {(p.contact_name || p.phone || p.email) && (
                        <div className="truncate text-[11px] text-slate-400">
                          {[p.contact_name, p.phone, p.email].filter(Boolean).join(' · ')}
                        </div>
                      )}
                    </div>
                  </div>
                  {!readOnly && (
                    <div className="mt-3 flex items-center justify-end gap-1.5 border-t border-slate-200/70 pt-2.5">
                      {canWrite && (
                        <button
                          type="button"
                          onClick={() => openPartnerEditor(p)}
                          className="h-7 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          编辑
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => void handleDeletePartner(p)}
                          className="h-7 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-rose-600 hover:bg-rose-50"
                        >
                          删除
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Credit Control Edit Modal */}
      <DialogModal
        open={Boolean(editingCredit)}
        onClose={() => setEditingCredit(null)}
        title={`调整 B2B 客户授信风控 · ${editingCredit?.customer_name || ''}`}
        subtitle="授信额度仅用于 B2B 赊销敞口拦截，不影响外贸客户挂账余额"
        maxWidthClass="max-w-lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setEditingCredit(null)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={savingCredit}
              onClick={() => void handleSaveCredit()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
            >
              {savingCredit && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存风控策略
            </button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">
              B2B 授信额度（0 表示不限额）
            </span>
            <input
              type="number"
              min={0}
              step="0.01"
              value={creditLimit}
              onChange={(e) => setCreditLimit(e.target.value)}
              className={`${INPUT_CLS} tabular-nums`}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">授信币种</span>
            <select
              value={creditCurrency}
              onChange={(e) => setCreditCurrency(e.target.value)}
              className={INPUT_CLS}
            >
              <option value="USD">USD</option>
              <option value="CNY">CNY</option>
              <option value="EUR">EUR</option>
              <option value="GBP">GBP</option>
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">逾期欠款阈值</span>
            <input
              type="number"
              min={0}
              step="0.01"
              value={overdueThreshold}
              onChange={(e) => setOverdueThreshold(e.target.value)}
              className={`${INPUT_CLS} tabular-nums`}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">默认账期（天）</span>
            <input
              type="number"
              min={0}
              value={paymentTermsDays}
              onChange={(e) => setPaymentTermsDays(e.target.value)}
              className={`${INPUT_CLS} tabular-nums`}
            />
          </label>
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-rose-200 bg-rose-50/50 px-3 py-2.5 text-xs font-medium text-rose-900 sm:col-span-2">
            <input
              type="checkbox"
              checked={isOnHold}
              onChange={(e) => setIsOnHold(e.target.checked)}
              className="h-4 w-4 accent-rose-600"
            />
            <span>冻结客户下单与发货权限（开启后禁止新建赊销订单）</span>
          </label>
          {isOnHold && (
            <label className="block sm:col-span-2">
              <span className="mb-1 block text-xs font-medium text-slate-700">计划自动解冻日期（选填）</span>
              <input
                type="date"
                value={holdReleaseDate}
                onChange={(e) => setHoldReleaseDate(e.target.value)}
                className={INPUT_CLS}
              />
            </label>
          )}
        </div>
      </DialogModal>

      {/* Blanket Order Modal */}
      <DialogModal
        open={blanketModalOpen}
        onClose={() => setBlanketModalOpen(false)}
        title={editingBlanket ? `编辑年度框架协议 · ${editingBlanket.blanket_no}` : '新建年度销售框架协议'}
        maxWidthClass="max-w-2xl"
        footer={
          <>
            <button
              type="button"
              onClick={() => setBlanketModalOpen(false)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={savingBlanket}
              onClick={() => void handleSaveBlanket()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
            >
              {savingBlanket && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存框架协议
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block sm:col-span-2">
              <span className="mb-1 block text-xs font-medium text-slate-700">协议名称</span>
              <input
                type="text"
                value={bTitle}
                onChange={(e) => setBTitle(e.target.value)}
                placeholder="例如：2026 年度战略框架供货协议"
                className={INPUT_CLS}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">签约客户</span>
              <select
                value={bCustomerId}
                onChange={(e) => setBCustomerId(e.target.value)}
                className={INPUT_CLS}
              >
                <option value="">请选择客户...</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.company_name ? `(${c.company_name})` : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">协议状态</span>
              <select
                value={bStatus}
                onChange={(e) => setBStatus(e.target.value as ErpBlanketOrderStatus)}
                className={INPUT_CLS}
              >
                <option value="draft">草稿</option>
                <option value="active">执行中</option>
                <option value="completed">已履约完成</option>
                <option value="cancelled">已终止</option>
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">生效开始日期</span>
              <input
                type="date"
                value={bFromDate}
                onChange={(e) => setBFromDate(e.target.value)}
                className={INPUT_CLS}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">生效截止日期</span>
              <input
                type="date"
                value={bToDate}
                onChange={(e) => setBToDate(e.target.value)}
                className={INPUT_CLS}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">币种</span>
              <select
                value={bCurrency}
                onChange={(e) => setBCurrency(e.target.value)}
                className={INPUT_CLS}
              >
                <option value="USD">USD</option>
                <option value="CNY">CNY</option>
                <option value="EUR">EUR</option>
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">允许超额提货比例 (%)</span>
              <input
                type="number"
                min={0}
                max={100}
                value={bAllowance}
                onChange={(e) => setBAllowance(e.target.value)}
                className={`${INPUT_CLS} tabular-nums`}
              />
            </label>
          </div>

          <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">协议约定产品与协议价</span>
              <button
                type="button"
                onClick={() =>
                  setBItems((prev) => [
                    ...prev,
                    { sku: '', product_name: '', unit: '件', qty: 100, rate: 0 },
                  ])
                }
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-semibold text-[#2F567E]"
              >
                <Plus className="h-3 w-3" />
                新增一行
              </button>
            </div>
            {bItems.map((it, idx) => (
              <div key={idx} className="grid gap-2 rounded-lg border border-slate-200 bg-white p-2 sm:grid-cols-12">
                <input
                  type="text"
                  value={it.sku || ''}
                  onChange={(e) =>
                    setBItems((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, sku: e.target.value } : row)),
                    )
                  }
                  placeholder="SKU"
                  className="h-8 rounded-md border border-slate-200 px-2 text-xs sm:col-span-3"
                />
                <input
                  type="text"
                  value={it.product_name}
                  onChange={(e) =>
                    setBItems((prev) =>
                      prev.map((row, i) =>
                        i === idx ? { ...row, product_name: e.target.value } : row,
                      ),
                    )
                  }
                  placeholder="品名 *"
                  className="h-8 rounded-md border border-slate-200 px-2 text-xs sm:col-span-4"
                />
                <input
                  type="number"
                  min={1}
                  value={it.qty}
                  onChange={(e) =>
                    setBItems((prev) =>
                      prev.map((row, i) =>
                        i === idx ? { ...row, qty: Number(e.target.value) || 0 } : row,
                      ),
                    )
                  }
                  placeholder="总量"
                  className="h-8 rounded-md border border-slate-200 px-2 text-right text-xs tabular-nums sm:col-span-2"
                />
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={it.rate}
                  onChange={(e) =>
                    setBItems((prev) =>
                      prev.map((row, i) =>
                        i === idx ? { ...row, rate: Number(e.target.value) || 0 } : row,
                      ),
                    )
                  }
                  placeholder="协议价"
                  className="h-8 rounded-md border border-slate-200 px-2 text-right text-xs tabular-nums sm:col-span-2"
                />
                <button
                  type="button"
                  disabled={bItems.length <= 1}
                  onClick={() => setBItems((prev) => prev.filter((_, i) => i !== idx))}
                  className="inline-flex h-8 items-center justify-center rounded-md text-slate-400 hover:text-rose-600 disabled:opacity-30 sm:col-span-1"
                  aria-label="删除行"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">核心条款说明（选填）</span>
            <textarea
              rows={2}
              value={bTerms}
              onChange={(e) => setBTerms(e.target.value)}
              className={TEXTAREA_CLS}
            />
          </label>
        </div>
      </DialogModal>

      {/* Sales Partner Modal */}
      <DialogModal
        open={partnerModalOpen}
        onClose={() => setPartnerModalOpen(false)}
        title={editingPartner ? `编辑渠道合作伙伴 · ${editingPartner.partner_code}` : '新增渠道合作伙伴'}
        maxWidthClass="max-w-lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setPartnerModalOpen(false)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={savingPartner}
              onClick={() => void handleSavePartner()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
            >
              {savingPartner && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存渠道伙伴
            </button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">
              伙伴名称 <span className="text-rose-500">*</span>
            </span>
            <input
              type="text"
              value={pName}
              onChange={(e) => setPName(e.target.value)}
              placeholder="例如：欧洲工业品代理商"
              className={INPUT_CLS}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">伙伴编码（不填自动生成）</span>
            <input
              type="text"
              value={pCode}
              onChange={(e) => setPCode(e.target.value)}
              placeholder="例如：SP-EU-01"
              className={INPUT_CLS}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">合作类型</span>
            <select
              value={pType}
              onChange={(e) => setPType(e.target.value)}
              className={INPUT_CLS}
            >
              {PARTNER_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">默认佣金比例 (%)</span>
            <input
              type="number"
              min={0}
              max={100}
              step="0.1"
              value={pCommission}
              onChange={(e) => setPCommission(e.target.value)}
              className={`${INPUT_CLS} tabular-nums`}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">联系人</span>
            <input
              type="text"
              value={pContact}
              onChange={(e) => setPContact(e.target.value)}
              className={INPUT_CLS}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">状态</span>
            <select
              value={pStatus}
              onChange={(e) => setPStatus(e.target.value as 'active' | 'inactive')}
              className={INPUT_CLS}
            >
              <option value="active">合作中</option>
              <option value="inactive">已停用</option>
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">联系电话</span>
            <input
              type="text"
              value={pPhone}
              onChange={(e) => setPPhone(e.target.value)}
              className={INPUT_CLS}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">联系邮箱</span>
            <input
              type="email"
              value={pEmail}
              onChange={(e) => setPEmail(e.target.value)}
              className={INPUT_CLS}
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="mb-1 block text-xs font-medium text-slate-700">合作备注</span>
            <textarea
              rows={2}
              value={pNotes}
              onChange={(e) => setPNotes(e.target.value)}
              className={TEXTAREA_CLS}
            />
          </label>
        </div>
      </DialogModal>
    </div>
  )
}
