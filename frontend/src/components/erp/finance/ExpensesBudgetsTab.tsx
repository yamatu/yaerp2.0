'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Edit3,
  ExternalLink,
  Gauge,
  Loader2,
  Paperclip,
  Plus,
  Printer,
  Receipt,
  Send,
  Trash2,
  Upload,
} from 'lucide-react'
import {
  DocumentNextActionBanner,
  DocumentStatusBadge,
  DocumentTimeline,
  EnterprisePrintModal,
  type PrintableDocumentData,
} from '@/components/platform'
import api from '@/lib/api'
import financeApi from '@/lib/erp/financeApi'
import type { Department } from '@/types'
import type {
  ErpAccount,
  ErpBankAccount,
  ErpBudget,
  ErpBudgetInput,
  ErpCostCenter,
  ErpExpenseClaim,
  ErpExpenseClaimInput,
  ErpExpenseClaimItemInput,
  ErpFinanceAccessProfile,
} from '@/types/erpFinance'
import { FinanceDrawer, FinanceModal } from './FinanceDrawerModal'
import {
  BUDGET_ACTION_META,
  COMMON_CURRENCIES,
  EXPENSE_CATEGORIES,
  FINANCE_STATUS_LABELS,
  financeStatusBadgeStatus,
  formatDateShort,
  formatMoney,
  formatPercent,
  round2,
  todayISO,
} from './financeFormat'

interface ExpensesBudgetsTabProps {
  access: ErpFinanceAccessProfile
  readOnly: boolean
  accounts: ErpAccount[]
  costCenters: ErpCostCenter[]
  bankAccounts: ErpBankAccount[]
  search: string
  refreshTick: number
  openActionNew?: boolean
  onConsumeActionNew?: () => void
  deepLinkId?: number | null
  onConsumeDeepLink?: () => void
  onChanged: () => void
  onToast: (msg: string, tone?: 'success' | 'error') => void
}

interface EditableExpenseLine {
  key: string
  expense_date: string
  category: string
  account_id: number | null
  description: string
  amount: number
  attachment_id: number | null
  attachment_name?: string
}

const CLAIM_STATUS_FILTERS = [
  { id: '', label: '全部' },
  { id: 'draft', label: '草稿' },
  { id: 'pending_approval', label: '审批中' },
  { id: 'approved', label: '待财务打款' },
  { id: 'paid', label: '已打款入账' },
  { id: 'rejected', label: '已驳回' },
]

export function ExpensesBudgetsTab({
  access,
  readOnly,
  accounts,
  costCenters,
  bankAccounts,
  search,
  refreshTick,
  openActionNew,
  onConsumeActionNew,
  deepLinkId,
  onConsumeDeepLink,
  onChanged,
  onToast,
}: ExpensesBudgetsTabProps) {
  const [subView, setSubView] = useState<'claims' | 'budgets'>('claims')

  // Expense Claims state
  const [claims, setClaims] = useState<ErpExpenseClaim[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [statusFilter, setStatusFilter] = useState('')
  const [loadingClaims, setLoadingClaims] = useState(true)
  const [departments, setDepartments] = useState<Department[]>([])

  // Claim Detail Drawer
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [detail, setDetail] = useState<ErpExpenseClaim | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [acting, setActing] = useState(false)
  const [printOpen, setPrintOpen] = useState(false)

  // Create / Edit Claim Modal
  const [claimModalOpen, setClaimModalOpen] = useState(false)
  const [editingClaimId, setEditingClaimId] = useState<number | null>(null)
  const [savingClaim, setSavingClaim] = useState(false)
  const [claimTitle, setClaimTitle] = useState('')
  const [claimDate, setClaimDate] = useState(todayISO())
  const [departmentId, setDepartmentId] = useState('')
  const [costCenterId, setCostCenterId] = useState('')
  const [claimCurrency, setClaimCurrency] = useState('CNY')
  const [claimRate, setClaimRate] = useState('1')
  const [claimNotes, setClaimNotes] = useState('')
  const [claimLines, setClaimLines] = useState<EditableExpenseLine[]>([])
  const [uploadingIdx, setUploadingIdx] = useState<number | null>(null)

  // Pay Claim Modal
  const [payClaimTarget, setPayClaimTarget] = useState<ErpExpenseClaim | null>(null)
  const [payBankId, setPayBankId] = useState('')
  const [payDate, setPayDate] = useState(todayISO())
  const [payMethod, setPayMethod] = useState('银行转账')
  const [payRefNo, setPayRefNo] = useState('')
  const [payRemarks, setPayRemarks] = useState('')
  const [paying, setPaying] = useState(false)

  // Budgets state
  const currentYear = new Date().getFullYear()
  const [fiscalYear, setFiscalYear] = useState(currentYear)
  const [budgets, setBudgets] = useState<ErpBudget[]>([])
  const [loadingBudgets, setLoadingBudgets] = useState(false)
  const [budgetModalOpen, setBudgetModalOpen] = useState(false)
  const [editingBudgetId, setEditingBudgetId] = useState<number | null>(null)
  const [budgetName, setBudgetName] = useState('')
  const [budgetTargetId, setBudgetTargetId] = useState('')
  const [budgetAccountId, setBudgetAccountId] = useState('')
  const [budgetAnnual, setBudgetAnnual] = useState('120000')
  const [budgetAction, setBudgetAction] = useState<'warn' | 'stop' | 'ignore'>('warn')
  const [budgetNotes, setBudgetNotes] = useState('')
  const [savingBudget, setSavingBudget] = useState(false)

  const expenseAccounts = useMemo(
    () => accounts.filter((a) => !a.is_group && a.enabled && a.root_type === 'expense'),
    [accounts],
  )
  const defaultExpenseAccountId = useMemo(
    () => expenseAccounts.find((a) => a.code === '660202')?.id ?? expenseAccounts[0]?.id ?? null,
    [expenseAccounts],
  )

  const canManageBudgets = (access.can_manage_gl || access.is_finance || access.is_admin) && !readOnly

  const loadClaims = useCallback(async () => {
    setLoadingClaims(true)
    try {
      const res = await financeApi.listExpenseClaims({
        search: search.trim() || undefined,
        status: statusFilter || undefined,
        page,
        size: 20,
      })
      if (res.code === 0 && res.data) {
        setClaims(Array.isArray(res.data.list) ? res.data.list : [])
        setTotal(res.data.total || 0)
      }
    } finally {
      setLoadingClaims(false)
    }
  }, [page, search, statusFilter])

  const loadBudgets = useCallback(async () => {
    if (!access.can_view_gl && !access.is_finance && !access.is_admin) return
    setLoadingBudgets(true)
    try {
      const res = await financeApi.listBudgets({ fiscal_year: fiscalYear })
      if (res.code === 0 && Array.isArray(res.data)) {
        setBudgets(res.data)
      }
    } finally {
      setLoadingBudgets(false)
    }
  }, [access.can_view_gl, access.is_admin, access.is_finance, fiscalYear])

  useEffect(() => {
    void loadClaims()
  }, [loadClaims, refreshTick])

  useEffect(() => {
    if (subView === 'budgets') void loadBudgets()
  }, [subView, loadBudgets, refreshTick])

  const loadDetail = useCallback(async (id: number) => {
    setDetailLoading(true)
    try {
      const res = await financeApi.getExpenseClaim(id)
      if (res.code === 0 && res.data) setDetail(res.data)
    } finally {
      setDetailLoading(false)
    }
  }, [])

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId)
    else setDetail(null)
  }, [selectedId, loadDetail])

  useEffect(() => {
    if (deepLinkId && deepLinkId > 0) {
      setSubView('claims')
      setSelectedId(deepLinkId)
      onConsumeDeepLink?.()
    }
  }, [deepLinkId, onConsumeDeepLink])

  const ensureDepartments = useCallback(async () => {
    if (departments.length > 0) return
    try {
      const res = await api.get<Department[]>('/departments')
      if (res.code === 0 && Array.isArray(res.data)) {
        setDepartments(res.data)
      }
    } catch {
      // ignore
    }
  }, [departments.length])

  const makeEmptyExpenseLine = useCallback((): EditableExpenseLine => {
    return {
      key: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      expense_date: todayISO(),
      category: EXPENSE_CATEGORIES[0].label,
      account_id: defaultExpenseAccountId,
      description: '',
      amount: 0,
      attachment_id: null,
    }
  }, [defaultExpenseAccountId])

  const openCreateClaimModal = useCallback(() => {
    void ensureDepartments()
    setEditingClaimId(null)
    setClaimTitle('')
    setClaimDate(todayISO())
    setDepartmentId('')
    setCostCenterId(costCenters[0] ? String(costCenters[0].id) : '')
    setClaimCurrency('CNY')
    setClaimRate('1')
    setClaimNotes('')
    setClaimLines([makeEmptyExpenseLine()])
    setClaimModalOpen(true)
  }, [costCenters, ensureDepartments, makeEmptyExpenseLine])

  useEffect(() => {
    if (openActionNew && !readOnly) {
      openCreateClaimModal()
      onConsumeActionNew?.()
    }
  }, [onConsumeActionNew, openActionNew, openCreateClaimModal, readOnly])

  const openEditClaimModal = (claim: ErpExpenseClaim) => {
    void ensureDepartments()
    setEditingClaimId(claim.id)
    setClaimTitle(claim.title)
    setClaimDate(formatDateShort(claim.claim_date))
    setDepartmentId(claim.department_id ? String(claim.department_id) : '')
    setCostCenterId(claim.cost_center_id ? String(claim.cost_center_id) : '')
    setClaimCurrency(claim.currency || 'CNY')
    setClaimRate(String(claim.exchange_rate || 1))
    setClaimNotes(claim.notes || '')
    setClaimLines(
      (claim.items || []).length > 0
        ? (claim.items || []).map((it) => ({
            key: String(it.id),
            expense_date: formatDateShort(it.expense_date),
            category: it.category || EXPENSE_CATEGORIES[0].label,
            account_id: it.account_id ?? defaultExpenseAccountId,
            description: it.description || '',
            amount: it.amount,
            attachment_id: it.attachment_id ?? null,
          }))
        : [makeEmptyExpenseLine()],
    )
    setClaimModalOpen(true)
  }

  const handleUploadReceipt = async (idx: number, file: File) => {
    setUploadingIdx(idx)
    try {
      const res = await api.upload(file)
      if (res.code === 0 && res.data?.id) {
        setClaimLines((prev) =>
          prev.map((l, i) =>
            i === idx ? { ...l, attachment_id: res.data!.id, attachment_name: file.name } : l,
          ),
        )
        onToast('票据附件已上传')
      } else {
        onToast(res.message || '上传附件失败', 'error')
      }
    } finally {
      setUploadingIdx(null)
    }
  }

  const claimTotal = useMemo(
    () => round2(claimLines.reduce((sum, l) => sum + (Number(l.amount) || 0), 0)),
    [claimLines],
  )

  const handleSaveClaim = async (autoSubmit: boolean) => {
    if (readOnly || savingClaim) return
    if (!claimTitle.trim()) {
      onToast('请填写报销事由标题', 'error')
      return
    }
    const items: ErpExpenseClaimItemInput[] = claimLines
      .filter((l) => Number(l.amount) > 0)
      .map((l) => ({
        expense_date: l.expense_date,
        category: l.category,
        account_id: l.account_id || undefined,
        description: l.description.trim(),
        amount: Number(l.amount),
        attachment_id: l.attachment_id || undefined,
      }))
    if (items.length === 0) {
      onToast('请至少填写一条金额大于 0 的费用明细', 'error')
      return
    }

    const payload: ErpExpenseClaimInput = {
      department_id: departmentId ? Number(departmentId) : undefined,
      cost_center_id: costCenterId ? Number(costCenterId) : undefined,
      title: claimTitle.trim(),
      claim_date: claimDate,
      currency: claimCurrency.toUpperCase(),
      exchange_rate: claimCurrency === 'CNY' ? 1 : Number(claimRate) || 1,
      notes: claimNotes.trim(),
      items,
    }

    setSavingClaim(true)
    try {
      const res = editingClaimId
        ? await financeApi.updateExpenseClaim(editingClaimId, payload)
        : await financeApi.createExpenseClaim(payload)
      if (res.code !== 0 || !res.data) {
        onToast(res.message || '保存费用报销单失败', 'error')
        return
      }
      let finalClaim = res.data
      if (autoSubmit) {
        const subRes = await financeApi.submitExpenseClaim(res.data.id)
        if (subRes.code !== 0) {
          onToast(`已保存草稿 ${res.data.claim_no}，但提交失败：${subRes.message}`, 'error')
          setClaimModalOpen(false)
          await loadClaims()
          return
        }
        if (subRes.data) finalClaim = subRes.data
      }
      onToast(
        autoSubmit
          ? finalClaim.status === 'pending_approval'
            ? `报销单 ${finalClaim.claim_no} 已提交，进入「任务与审批」待审批`
            : `报销单 ${finalClaim.claim_no} 已自动审批通过，等待财务打款`
          : `已保存报销草稿 ${finalClaim.claim_no}`,
      )
      setClaimModalOpen(false)
      await loadClaims()
      setSelectedId(finalClaim.id)
      onChanged()
    } finally {
      setSavingClaim(false)
    }
  }

  const handleSubmitClaim = async (id: number) => {
    if (readOnly || acting) return
    setActing(true)
    try {
      const res = await financeApi.submitExpenseClaim(id)
      if (res.code !== 0 || !res.data) {
        onToast(res.message || '提交报销单失败', 'error')
        return
      }
      onToast(
        res.data.status === 'pending_approval'
          ? '已提交报销单并派发至「任务与审批」中心'
          : '报销单已核准，可由财务直接打款入账',
      )
      await loadClaims()
      if (selectedId === id) await loadDetail(id)
      onChanged()
    } finally {
      setActing(false)
    }
  }

  const openPayClaimModal = (claim: ErpExpenseClaim) => {
    setPayClaimTarget(claim)
    const defaultBank =
      bankAccounts.find((b) => b.currency.toUpperCase() === (claim.currency || 'CNY').toUpperCase()) ||
      bankAccounts[0]
    setPayBankId(defaultBank ? String(defaultBank.id) : '')
    setPayDate(todayISO())
    setPayMethod('银行转账')
    setPayRefNo('')
    setPayRemarks(`报销打款 ${claim.claim_no}`)
  }

  const handleConfirmPayClaim = async () => {
    if (!payClaimTarget || !payBankId || paying || !access.can_pay_expense || readOnly) return
    setPaying(true)
    try {
      const res = await financeApi.payExpenseClaim(payClaimTarget.id, {
        bank_account_id: Number(payBankId),
        payment_date: payDate,
        payment_method: payMethod,
        exchange_rate: payClaimTarget.exchange_rate || 1,
        reference_no: payRefNo.trim(),
        remarks: payRemarks.trim(),
      })
      if (res.code !== 0) {
        onToast(res.message || '报销打款失败', 'error')
        return
      }
      onToast(`已完成报销打款 ${payClaimTarget.claim_no}，并自动过账费用凭证与扣减资金余额`)
      setPayClaimTarget(null)
      await loadClaims()
      if (selectedId === payClaimTarget.id) await loadDetail(payClaimTarget.id)
      onChanged()
    } finally {
      setPaying(false)
    }
  }

  // Budget CRUD
  const openCreateBudgetModal = () => {
    setEditingBudgetId(null)
    setBudgetName('')
    setBudgetTargetId(costCenters[0] ? String(costCenters[0].id) : '')
    setBudgetAccountId(expenseAccounts[0] ? String(expenseAccounts[0].id) : '')
    setBudgetAnnual('120000')
    setBudgetAction('warn')
    setBudgetNotes('')
    setBudgetModalOpen(true)
  }

  const openEditBudgetModal = (b: ErpBudget) => {
    setEditingBudgetId(b.id)
    setBudgetName(b.name || '')
    setBudgetTargetId(String(b.target_id))
    setBudgetAccountId(String(b.account_id))
    setBudgetAnnual(String(b.annual_amount))
    setBudgetAction((b.action_on_exceed as 'warn' | 'stop' | 'ignore') || 'warn')
    setBudgetNotes(b.notes || '')
    setBudgetModalOpen(true)
  }

  const handleSaveBudget = async () => {
    if (!canManageBudgets || savingBudget) return
    if (!budgetTargetId || !budgetAccountId) {
      onToast('请选择成本中心与费用科目', 'error')
      return
    }
    const annualNum = Number(budgetAnnual) || 0
    const monthlySplit: Record<string, number> = {}
    const perMonth = round2(annualNum / 12)
    for (let m = 1; m <= 12; m += 1) {
      monthlySplit[String(m).padStart(2, '0')] = perMonth
    }
    const payload: ErpBudgetInput = {
      name: budgetName.trim() || `${fiscalYear}年度费用预算`,
      fiscal_year: fiscalYear,
      budget_against: 'cost_center',
      target_id: Number(budgetTargetId),
      account_id: Number(budgetAccountId),
      annual_amount: annualNum,
      monthly_amounts: monthlySplit,
      action_on_exceed: budgetAction,
      enabled: true,
      notes: budgetNotes.trim(),
    }
    setSavingBudget(true)
    try {
      const res = editingBudgetId
        ? await financeApi.updateBudget(editingBudgetId, payload)
        : await financeApi.createBudget(payload)
      if (res.code !== 0) {
        onToast(res.message || '保存预算失败', 'error')
        return
      }
      onToast(editingBudgetId ? '预算配置已更新' : '预算配置已创建')
      setBudgetModalOpen(false)
      await loadBudgets()
    } finally {
      setSavingBudget(false)
    }
  }

  const handleDeleteBudget = async (id: number) => {
    if (!canManageBudgets) return
    if (!window.confirm('确认删除该费用预算控制规则？')) return
    const res = await financeApi.deleteBudget(id)
    if (res.code === 0) {
      onToast('已删除预算规则')
      await loadBudgets()
    } else {
      onToast(res.message || '删除失败', 'error')
    }
  }

  const printableClaim: PrintableDocumentData | null = detail
    ? {
        doctype: 'expense_claim',
        docTitle: '员工费用报销单',
        docNo: detail.claim_no,
        docDate: formatDateShort(detail.claim_date),
        statusLabel: FINANCE_STATUS_LABELS[detail.status] || detail.status,
        currency: detail.currency,
        partyLabel: '报销人',
        partyName: detail.applicant_name || `员工 #${detail.applicant_id}`,
        metaFields: [
          { label: '报销事由', value: detail.title },
          ...(detail.department_name ? [{ label: '所属部门', value: detail.department_name }] : []),
          ...(detail.cost_center_name ? [{ label: '成本中心', value: detail.cost_center_name }] : []),
        ],
        items: (detail.items || []).map((it) => ({
          code: it.account_code,
          name: `${it.category || '费用'} · ${it.description || it.account_name || ''}`,
          spec: formatDateShort(it.expense_date),
          qty: 1,
          uom: '笔',
          unitPrice: it.amount,
          amount: it.amount,
        })),
        grandTotal: detail.total_amount,
        remark: detail.notes,
        preparedBy: detail.applicant_name,
        approvedBy: detail.approver_name,
      }
    : null

  return (
    <div className="space-y-3.5">
      {/* Sub-navigation bar */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-slate-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSubView('claims')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition ${
              subView === 'claims'
                ? 'bg-[#2F567E] text-white'
                : 'bg-slate-50 text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Receipt className="h-3.5 w-3.5" />
            员工费用报销单
          </button>
          {(access.can_view_gl || access.is_finance || access.is_admin) && (
            <button
              type="button"
              onClick={() => setSubView('budgets')}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition ${
                subView === 'budgets'
                  ? 'bg-[#2F567E] text-white'
                  : 'bg-slate-50 text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Gauge className="h-3.5 w-3.5" />
              部门/成本中心费用预算
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {subView === 'claims' && (
            <>
              <Link
                href="/tasks?tab=erpApprovals"
                className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                前往审批中心
                <ExternalLink className="h-3 w-3 text-slate-400" />
              </Link>
              {!readOnly && (
                <button
                  type="button"
                  onClick={openCreateClaimModal}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white hover:bg-[#254566]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  发起费用报销
                </button>
              )}
            </>
          )}
          {subView === 'budgets' && canManageBudgets && (
            <button
              type="button"
              onClick={openCreateBudgetModal}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white hover:bg-[#254566]"
            >
              <Plus className="h-3.5 w-3.5" />
              新增费用预算
            </button>
          )}
        </div>
      </div>

      {/* Sub-view 1: Expense Claims */}
      {subView === 'claims' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {CLAIM_STATUS_FILTERS.map((st) => (
              <button
                key={st.id || 'all'}
                type="button"
                onClick={() => {
                  setStatusFilter(st.id)
                  setPage(1)
                }}
                className={`h-7 rounded-full border px-3 text-xs font-medium transition ${
                  statusFilter === st.id
                    ? 'border-[#2F567E] bg-[#2F567E]/10 text-[#2F567E]'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            {loadingClaims ? (
              <div className="flex items-center justify-center gap-2 py-16 text-xs text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                正在加载费用报销单...
              </div>
            ) : claims.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-4 py-14 text-center">
                <Receipt className="h-9 w-9 text-slate-300" />
                <p className="mt-2.5 text-sm font-medium text-slate-700">暂无费用报销记录</p>
                <p className="mt-1 text-xs text-slate-400">
                  员工填写多行费用明细并上传票据，提交后自动进入「任务与审批」中心流转，通过后由财务一键打款入账。
                </p>
              </div>
            ) : (
              <>
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                        <th className="px-4 py-2.5">报销单号</th>
                        <th className="px-3 py-2.5">报销事由</th>
                        <th className="px-3 py-2.5">申请人 / 部门</th>
                        <th className="px-3 py-2.5">申请日期</th>
                        <th className="px-3 py-2.5 text-right">报销金额</th>
                        <th className="px-3 py-2.5">状态</th>
                        <th className="px-4 py-2.5 text-right">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {claims.map((claim) => (
                        <tr
                          key={claim.id}
                          onClick={() => setSelectedId(claim.id)}
                          className="cursor-pointer transition hover:bg-slate-50/90"
                        >
                          <td className="px-4 py-3 font-mono font-semibold text-[#2F567E]">
                            {claim.claim_no}
                          </td>
                          <td className="px-3 py-3">
                            <div className="max-w-[240px] truncate font-medium text-slate-900">
                              {claim.title}
                            </div>
                            {claim.cost_center_name && (
                              <div className="text-[11px] text-slate-400">
                                成本中心：{claim.cost_center_name}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3 text-slate-700">
                            <div>{claim.applicant_name || `用户 #${claim.applicant_id}`}</div>
                            {claim.department_name && (
                              <div className="text-[11px] text-slate-400">
                                {claim.department_name}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3 font-mono tabular-nums text-slate-600">
                            {formatDateShort(claim.claim_date)}
                          </td>
                          <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                            {formatMoney(claim.total_amount, claim.currency)}
                          </td>
                          <td className="px-3 py-3">
                            <DocumentStatusBadge
                              docStatus={financeStatusBadgeStatus(claim.status)}
                              customLabel={FINANCE_STATUS_LABELS[claim.status] || claim.status}
                            />
                          </td>
                          <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                            <div className="inline-flex items-center gap-1">
                              {claim.status === 'draft' && !readOnly && (
                                <button
                                  type="button"
                                  onClick={() => void handleSubmitClaim(claim.id)}
                                  className="rounded-md bg-[#2F567E]/10 px-2 py-1 text-[11px] font-semibold text-[#2F567E] hover:bg-[#2F567E]/20"
                                >
                                  提交审批
                                </button>
                              )}
                              {claim.status === 'approved' && access.can_pay_expense && !readOnly && (
                                <button
                                  type="button"
                                  onClick={() => openPayClaimModal(claim)}
                                  className="rounded-md bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100"
                                >
                                  财务打款
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setSelectedId(claim.id)}
                                className="rounded-md border border-slate-200 px-2 py-1 text-[11px] text-slate-600"
                              >
                                详情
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
                  {claims.map((claim) => (
                    <div
                      key={claim.id}
                      onClick={() => setSelectedId(claim.id)}
                      className="space-y-2 p-3.5 active:bg-slate-50"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono text-xs font-bold text-[#2F567E]">
                            {claim.claim_no}
                          </div>
                          <div className="truncate text-sm font-semibold text-slate-900">
                            {claim.title}
                          </div>
                        </div>
                        <DocumentStatusBadge
                          docStatus={financeStatusBadgeStatus(claim.status)}
                          customLabel={FINANCE_STATUS_LABELS[claim.status] || claim.status}
                        />
                      </div>
                      <div className="flex items-center justify-between text-xs text-slate-500">
                        <span>
                          {claim.applicant_name || `#${claim.applicant_id}`} ·{' '}
                          {formatDateShort(claim.claim_date)}
                        </span>
                        <span className="font-mono font-bold tabular-nums text-slate-900">
                          {formatMoney(claim.total_amount, claim.currency)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                {total > 20 && (
                  <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2.5 text-xs text-slate-500">
                    <span className="tabular-nums">共 {total} 条报销单</span>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        disabled={page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        className="h-8 rounded-lg border border-slate-200 px-2.5 disabled:opacity-40"
                      >
                        上一页
                      </button>
                      <button
                        type="button"
                        disabled={page * 20 >= total}
                        onClick={() => setPage((p) => p + 1)}
                        className="h-8 rounded-lg border border-slate-200 px-2.5 disabled:opacity-40"
                      >
                        下一页
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Sub-view 2: Cost Center Expense Budgets */}
      {subView === 'budgets' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-600">财年：</span>
            {[currentYear - 1, currentYear, currentYear + 1].map((yr) => (
              <button
                key={yr}
                type="button"
                onClick={() => setFiscalYear(yr)}
                className={`h-8 rounded-lg border px-3 font-mono text-xs font-semibold ${
                  fiscalYear === yr
                    ? 'border-[#2F567E] bg-[#2F567E] text-white'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {yr} 年
              </button>
            ))}
          </div>

          {loadingBudgets ? (
            <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-14 text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              正在核算预算执行进度...
            </div>
          ) : budgets.length === 0 ? (
            <div className="rounded-xl border border-slate-200/80 bg-white py-14 text-center">
              <Gauge className="mx-auto h-9 w-9 text-slate-300" />
              <p className="mt-2 text-sm font-medium text-slate-700">{fiscalYear} 年度暂未设置费用预算</p>
              <p className="mt-1 text-xs text-slate-400">
                配置成本中心 + 费用科目的年度预算后，提交报销单与应付账单时将自动执行超支预警或强阻断。
              </p>
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {budgets.map((b) => {
                const pct = Math.max(0, b.utilization_pct || 0)
                const barWidth = Math.min(100, pct)
                const actionMeta = BUDGET_ACTION_META[b.action_on_exceed] || BUDGET_ACTION_META.warn
                const barColor = b.is_exceeded
                  ? 'bg-rose-500'
                  : pct >= 80
                    ? 'bg-amber-500'
                    : 'bg-emerald-500'
                return (
                  <div
                    key={b.id}
                    className={`rounded-xl border bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${
                      b.is_exceeded ? 'border-rose-300/90' : 'border-slate-200/80'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-semibold text-slate-900">
                            {b.target_name || `成本中心 #${b.target_id}`}
                          </span>
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${actionMeta.className}`}
                          >
                            {actionMeta.label}
                          </span>
                          {b.is_exceeded && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">
                              <AlertTriangle className="h-3 w-3" />
                              已超支
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 font-mono text-xs text-slate-500">
                          {b.account_code} {b.account_name} · {b.fiscal_year}年
                        </div>
                      </div>
                      {canManageBudgets && (
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditBudgetModal(b)}
                            aria-label="编辑预算"
                            className="rounded-md border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteBudget(b.id)}
                            aria-label="删除预算"
                            className="rounded-md border border-slate-200 p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2.5 text-xs">
                      <div>
                        <div className="text-[10px] text-slate-400">年度预算</div>
                        <div className="font-mono font-bold tabular-nums text-slate-900">
                          {formatMoney(b.annual_amount, 'CNY')}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-400">累计已执行</div>
                        <div className="font-mono font-bold tabular-nums text-[#2F567E]">
                          {formatMoney(b.actual_amount, 'CNY')}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[10px] text-slate-400">剩余可用</div>
                        <div
                          className={`font-mono font-bold tabular-nums ${
                            b.remaining_amount < 0 ? 'text-rose-600' : 'text-emerald-700'
                          }`}
                        >
                          {formatMoney(b.remaining_amount, 'CNY')}
                        </div>
                      </div>
                    </div>

                    <div className="mt-3">
                      <div className="flex items-center justify-between text-[11px] tabular-nums">
                        <span className="text-slate-500">预算执行率</span>
                        <span
                          className={`font-mono font-bold ${
                            b.is_exceeded
                              ? 'text-rose-600'
                              : pct >= 80
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                          }`}
                        >
                          {formatPercent(pct, 1)}
                        </span>
                      </div>
                      <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={`h-full rounded-full transition-all ${barColor}`}
                          style={{ width: `${barWidth}%` }}
                        />
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Expense Claim Detail Drawer */}
      <FinanceDrawer
        open={Boolean(selectedId)}
        onClose={() => setSelectedId(null)}
        title={detail?.claim_no || '加载中...'}
        subtitle={
          detail
            ? `${detail.title} · ${detail.applicant_name || ''} · ${formatDateShort(detail.claim_date)}`
            : ''
        }
        badge={
          detail ? (
            <DocumentStatusBadge
              docStatus={financeStatusBadgeStatus(detail.status)}
              customLabel={FINANCE_STATUS_LABELS[detail.status] || detail.status}
              size="md"
            />
          ) : null
        }
        headerActions={
          detail && (
            <>
              <button
                type="button"
                onClick={() => setPrintOpen(true)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700"
              >
                <Printer className="h-3.5 w-3.5" />
                打印
              </button>
              {(detail.status === 'draft' || detail.status === 'rejected') && !readOnly && (
                <>
                  <button
                    type="button"
                    onClick={() => openEditClaimModal(detail)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    编辑
                  </button>
                  <button
                    type="button"
                    disabled={acting}
                    onClick={() => void handleSubmitClaim(detail.id)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white"
                  >
                    <Send className="h-3.5 w-3.5" />
                    提交审批
                  </button>
                </>
              )}
              {detail.status === 'approved' && access.can_pay_expense && !readOnly && (
                <button
                  type="button"
                  onClick={() => openPayClaimModal(detail)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <Banknote className="h-3.5 w-3.5" />
                  财务打款入账
                </button>
              )}
            </>
          )
        }
      >
        {detailLoading || !detail ? (
          <div className="flex items-center justify-center gap-2 py-20 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在加载报销单详情...
          </div>
        ) : (
          <div className="space-y-4">
            <DocumentNextActionBanner
              docStatus={detail.status}
              message={
                detail.status === 'pending_approval'
                  ? '该报销单正在审批流中，审批人可前往「任务与审批」中心完成通过或驳回。'
                  : detail.status === 'approved'
                    ? '报销单已审批通过，请财务人员核对票据后点击「财务打款入账」，系统将自动扣减资金账户并生成费用总账凭证。'
                    : detail.status === 'rejected'
                      ? `报销单已被驳回（原因：${detail.reject_reason || '未填写'}），可编辑修改后重新提交。`
                      : undefined
              }
              action={
                detail.status === 'pending_approval' ? (
                  <Link
                    href="/tasks?tab=erpApprovals"
                    className="font-semibold text-[#2F567E] hover:underline"
                  >
                    去审批中心 →
                  </Link>
                ) : undefined
              }
            />

            {detail.budget_warnings && detail.budget_warnings.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-4 w-4 text-amber-600" />
                  费用预算预警
                </div>
                <ul className="mt-1 list-disc pl-5">
                  {detail.budget_warnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-800">
                <span>费用明细（{detail.items?.length || 0} 笔）</span>
                <span className="font-mono text-sm font-bold tabular-nums text-[#2F567E]">
                  合计 {formatMoney(detail.total_amount, detail.currency)}
                </span>
              </div>
              <div className="divide-y divide-slate-100">
                {(detail.items || []).map((it) => (
                  <div
                    key={it.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                  >
                    <div>
                      <div className="font-medium text-slate-900">
                        {it.category || '费用'} · {it.description || '无说明'}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-400">
                        <span>{formatDateShort(it.expense_date)}</span>
                        {it.account_code && (
                          <span className="font-mono">
                            {it.account_code} {it.account_name}
                          </span>
                        )}
                        {it.attachment_id && (
                          <span className="inline-flex items-center gap-0.5 text-[#2F567E]">
                            <Paperclip className="h-3 w-3" />
                            已附票据 #{it.attachment_id}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="font-mono font-semibold tabular-nums text-slate-900">
                      {formatMoney(it.amount, detail.currency)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <DocumentTimeline doctype="expense_claim" docId={detail.id} />
          </div>
        )}
      </FinanceDrawer>

      <EnterprisePrintModal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        document={printableClaim}
        moduleKey="finance"
      />

      {/* Create / Edit Expense Claim Modal */}
      <FinanceModal
        open={claimModalOpen}
        onClose={() => setClaimModalOpen(false)}
        title={editingClaimId ? '编辑费用报销单' : '发起员工费用报销单'}
        subtitle="支持多行费用明细与电子票据附件上传，提交后直通 /tasks 审批流"
        maxWidthClass="max-w-4xl"
        footer={
          <>
            <button
              type="button"
              onClick={() => setClaimModalOpen(false)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-xs text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={savingClaim}
              onClick={() => void handleSaveClaim(false)}
              className="h-9 rounded-lg border border-[#2F567E]/30 bg-white px-3.5 text-xs font-semibold text-[#2F567E]"
            >
              保存草稿
            </button>
            <button
              type="button"
              disabled={savingClaim}
              onClick={() => void handleSaveClaim(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white disabled:opacity-50"
            >
              {savingClaim && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存并提交审批
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">报销事由标题 *</label>
              <input
                type="text"
                value={claimTitle}
                onChange={(e) => setClaimTitle(e.target.value)}
                placeholder="例如：12月深圳展会差旅及客户招待费报销"
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs outline-none focus:border-[#2F567E]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">申请日期</label>
              <input
                type="date"
                value={claimDate}
                onChange={(e) => setClaimDate(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">归属部门</label>
              <select
                value={departmentId}
                onChange={(e) => setDepartmentId(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
              >
                <option value="">默认部门</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">归属成本中心</label>
              <select
                value={costCenterId}
                onChange={(e) => setCostCenterId(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
              >
                <option value="">公司总部</option>
                {costCenters.map((cc) => (
                  <option key={cc.id} value={cc.id}>
                    {cc.code} · {cc.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">币种</label>
                <select
                  value={claimCurrency}
                  onChange={(e) => {
                    setClaimCurrency(e.target.value)
                    if (e.target.value === 'CNY') setClaimRate('1')
                  }}
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs"
                >
                  {COMMON_CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">汇率</label>
                <input
                  type="number"
                  step="0.0001"
                  disabled={claimCurrency === 'CNY'}
                  value={claimCurrency === 'CNY' ? '1' : claimRate}
                  onChange={(e) => setClaimRate(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-200 px-2 font-mono text-xs disabled:bg-slate-50"
                />
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">报销费用明细</span>
              <button
                type="button"
                onClick={() => setClaimLines((prev) => [...prev, makeEmptyExpenseLine()])}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-[#2F567E] hover:bg-slate-50"
              >
                <Plus className="h-3.5 w-3.5" />
                增加费用行
              </button>
            </div>

            {claimLines.map((line, idx) => (
              <div
                key={line.key}
                className="grid gap-2 rounded-xl border border-slate-200/80 bg-slate-50/50 p-2.5 sm:grid-cols-12"
              >
                <div className="sm:col-span-2">
                  <label className="mb-0.5 block text-[10px] text-slate-400">发生日期</label>
                  <input
                    type="date"
                    value={line.expense_date}
                    onChange={(e) =>
                      setClaimLines((prev) =>
                        prev.map((l, i) => (i === idx ? { ...l, expense_date: e.target.value } : l)),
                      )
                    }
                    className="h-8 w-full rounded-md border border-slate-200 bg-white px-1.5 text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-0.5 block text-[10px] text-slate-400">费用类别</label>
                  <select
                    value={line.category}
                    onChange={(e) => {
                      const cat = e.target.value
                      const preset = EXPENSE_CATEGORIES.find((c) => c.label === cat)
                      const matchedAcc = preset
                        ? expenseAccounts.find((a) => a.code === preset.accountCode)
                        : null
                      setClaimLines((prev) =>
                        prev.map((l, i) =>
                          i === idx
                            ? { ...l, category: cat, account_id: matchedAcc?.id ?? l.account_id }
                            : l,
                        ),
                      )
                    }}
                    className="h-8 w-full rounded-md border border-slate-200 bg-white px-1.5 text-xs"
                  >
                    {EXPENSE_CATEGORIES.map((c) => (
                      <option key={c.label} value={c.label}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-0.5 block text-[10px] text-slate-400">费用科目</label>
                  <select
                    value={line.account_id ?? ''}
                    onChange={(e) =>
                      setClaimLines((prev) =>
                        prev.map((l, i) =>
                          i === idx
                            ? { ...l, account_id: e.target.value ? Number(e.target.value) : null }
                            : l,
                        ),
                      )
                    }
                    className="h-8 w-full rounded-md border border-slate-200 bg-white px-1.5 text-[11px]"
                  >
                    {expenseAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.code} {acc.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-3">
                  <label className="mb-0.5 block text-[10px] text-slate-400">费用说明</label>
                  <input
                    type="text"
                    value={line.description}
                    onChange={(e) =>
                      setClaimLines((prev) =>
                        prev.map((l, i) => (i === idx ? { ...l, description: e.target.value } : l)),
                      )
                    }
                    placeholder="如：高铁票 / 酒店住宿"
                    className="h-8 w-full rounded-md border border-slate-200 bg-white px-2 text-xs"
                  />
                </div>
                <div className="flex items-end gap-1.5 sm:col-span-3">
                  <div className="flex-1">
                    <label className="mb-0.5 block text-[10px] text-slate-400">金额 *</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={line.amount}
                      onChange={(e) =>
                        setClaimLines((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, amount: Number(e.target.value) } : l)),
                        )
                      }
                      className="h-8 w-full rounded-md border border-slate-200 bg-white px-2 text-right font-mono text-xs tabular-nums"
                    />
                  </div>
                  <label
                    title={line.attachment_id ? `已上传票据 #${line.attachment_id}` : '上传电子发票/票据'}
                    className={`inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border ${
                      line.attachment_id
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                        : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50'
                    }`}
                  >
                    {uploadingIdx === idx ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Upload className="h-3.5 w-3.5" />
                    )}
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0]
                        if (f) void handleUploadReceipt(idx, f)
                      }}
                    />
                  </label>
                  {claimLines.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setClaimLines((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label="删除费用行"
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between rounded-xl border border-[#2F567E]/20 bg-[#2F567E]/[0.04] px-4 py-3 text-xs">
            <span className="text-slate-600">报销明细合计</span>
            <span className="font-mono text-base font-bold tabular-nums text-[#2F567E]">
              {formatMoney(claimTotal, claimCurrency)}
            </span>
          </div>
        </div>
      </FinanceModal>

      {/* Finance Pay Expense Claim Modal */}
      <FinanceModal
        open={Boolean(payClaimTarget)}
        onClose={() => setPayClaimTarget(null)}
        title={`报销财务打款入账 · ${payClaimTarget?.claim_no || ''}`}
        subtitle={`报销人：${payClaimTarget?.applicant_name || ''} · 核准金额 ${formatMoney(
          payClaimTarget?.approved_amount || payClaimTarget?.total_amount,
          payClaimTarget?.currency,
        )}`}
        maxWidthClass="max-w-md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setPayClaimTarget(null)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-xs text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={!payBankId || paying}
              onClick={() => void handleConfirmPayClaim()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {paying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              确认打款并入总账
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-medium text-slate-700">付款资金账户 *</label>
            <select
              value={payBankId}
              onChange={(e) => setPayBankId(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5"
            >
              <option value="">请选择付款账户</option>
              {bankAccounts.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({formatMoney(b.current_balance, b.currency)})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium text-slate-700">打款日期</label>
              <input
                type="date"
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">打款方式</label>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5"
              >
                <option value="银行转账">银行转账</option>
                <option value="支付宝">支付宝</option>
                <option value="微信支付">微信支付</option>
                <option value="现金">现金</option>
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium text-slate-700">银行回单号（选填）</label>
            <input
              type="text"
              value={payRefNo}
              onChange={(e) => setPayRefNo(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5 font-mono"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-slate-700">打款备注</label>
            <input
              type="text"
              value={payRemarks}
              onChange={(e) => setPayRemarks(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5"
            />
          </div>
        </div>
      </FinanceModal>

      {/* Budget Create / Edit Modal */}
      <FinanceModal
        open={budgetModalOpen}
        onClose={() => setBudgetModalOpen(false)}
        title={editingBudgetId ? '编辑费用预算' : '新增部门/成本中心费用预算'}
        subtitle="提交报销单或应付账单时系统将实时校验该预算执行进度"
        maxWidthClass="max-w-lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setBudgetModalOpen(false)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-xs text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={savingBudget}
              onClick={() => void handleSaveBudget()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white disabled:opacity-50"
            >
              {savingBudget && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存预算
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-medium text-slate-700">预算名称</label>
            <input
              type="text"
              value={budgetName}
              onChange={(e) => setBudgetName(e.target.value)}
              placeholder={`${fiscalYear}年度差旅预算`}
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium text-slate-700">成本中心 *</label>
              <select
                value={budgetTargetId}
                onChange={(e) => setBudgetTargetId(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5"
              >
                <option value="">请选择成本中心</option>
                {costCenters.map((cc) => (
                  <option key={cc.id} value={cc.id}>
                    {cc.code} · {cc.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">费用科目 *</label>
              <select
                value={budgetAccountId}
                onChange={(e) => setBudgetAccountId(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5"
              >
                <option value="">请选择费用科目</option>
                {expenseAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.code} {acc.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium text-slate-700">年度预算总额 (CNY)</label>
              <input
                type="number"
                min="0"
                step="1000"
                value={budgetAnnual}
                onChange={(e) => setBudgetAnnual(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">超支控制动作</label>
              <select
                value={budgetAction}
                onChange={(e) => setBudgetAction(e.target.value as 'warn' | 'stop' | 'ignore')}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5"
              >
                <option value="warn">超支预警（允许提交并高亮告警）</option>
                <option value="stop">超支阻断（强拦截禁止提交）</option>
                <option value="ignore">仅记录对比（不拦截）</option>
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium text-slate-700">预算说明</label>
            <input
              type="text"
              value={budgetNotes}
              onChange={(e) => setBudgetNotes(e.target.value)}
              placeholder="选填：预算编制依据"
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5"
            />
          </div>
        </div>
      </FinanceModal>
    </div>
  )
}

export default ExpensesBudgetsTab
