'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  BookOpen,
  Building2,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Edit3,
  FolderTree,
  Loader2,
  Lock,
  Plus,
  Printer,
  RotateCcw,
  Scale,
  Trash2,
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
  ErpAccountInput,
  ErpCostCenter,
  ErpFinanceAccessProfile,
  ErpJournalEntry,
  ErpJournalEntryInput,
  ErpJournalLineInput,
  ErpPaymentTerm,
  ErpPaymentTermScheduleItem,
} from '@/types/erpFinance'
import { FinanceDrawer, FinanceModal } from './FinanceDrawerModal'
import {
  buildAccountTree,
  COMMON_CURRENCIES,
  FINANCE_STATUS_LABELS,
  financeStatusBadgeStatus,
  formatDateShort,
  formatMoney,
  ROOT_TYPE_META,
  round2,
  todayISO,
  VOUCHER_TYPE_LABELS,
} from './financeFormat'

interface JournalsCoaTabProps {
  access: ErpFinanceAccessProfile
  readOnly: boolean
  accounts: ErpAccount[]
  costCenters: ErpCostCenter[]
  paymentTerms: ErpPaymentTerm[]
  search: string
  refreshTick: number
  openActionNew?: boolean
  onConsumeActionNew?: () => void
  deepLinkId?: number | null
  onConsumeDeepLink?: () => void
  onChanged: () => void
  onReloadMasters: () => void
  onToast: (msg: string, tone?: 'success' | 'error') => void
}

interface EditableJournalLine {
  key: string
  account_id: number | null
  cost_center_id: number | null
  debit: number
  credit: number
  remarks: string
}

function makeEmptyJournalLine(): EditableJournalLine {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    account_id: null,
    cost_center_id: null,
    debit: 0,
    credit: 0,
    remarks: '',
  }
}

export function JournalsCoaTab({
  access,
  readOnly,
  accounts,
  costCenters,
  paymentTerms,
  search,
  refreshTick,
  openActionNew,
  onConsumeActionNew,
  deepLinkId,
  onConsumeDeepLink,
  onChanged,
  onReloadMasters,
  onToast,
}: JournalsCoaTabProps) {
  const [subView, setSubView] = useState<'journals' | 'coa' | 'masters'>('journals')

  // Journals list
  const [journals, setJournals] = useState<ErpJournalEntry[]>([])
  const [totalJournals, setTotalJournals] = useState(0)
  const [page, setPage] = useState(1)
  const [statusFilter, setStatusFilter] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [loadingJournals, setLoadingJournals] = useState(true)

  // Journal Detail Drawer
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [detail, setDetail] = useState<ErpJournalEntry | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [acting, setActing] = useState(false)
  const [printOpen, setPrintOpen] = useState(false)

  // Reverse modal
  const [reverseTarget, setReverseTarget] = useState<ErpJournalEntry | null>(null)
  const [reverseReason, setReverseReason] = useState('')
  const [reversing, setReversing] = useState(false)

  // Create / Edit Journal Entry Modal
  const [journalModalOpen, setJournalModalOpen] = useState(false)
  const [editingJournalId, setEditingJournalId] = useState<number | null>(null)
  const [savingJournal, setSavingJournal] = useState(false)
  const [postingDate, setPostingDate] = useState(todayISO())
  const [journalCurrency, setJournalCurrency] = useState('CNY')
  const [journalRate, setJournalRate] = useState('1')
  const [journalRemarks, setJournalRemarks] = useState('')
  const [journalLines, setJournalLines] = useState<EditableJournalLine[]>([])

  // COA Tree state
  const [coaRootFilter, setCoaRootFilter] = useState('')
  const [collapsedIds, setCollapsedIds] = useState<Set<number>>(new Set())
  const [acctModalOpen, setAcctModalOpen] = useState(false)
  const [editingAcctId, setEditingAcctId] = useState<number | null>(null)
  const [acctCode, setAcctCode] = useState('')
  const [acctName, setAcctName] = useState('')
  const [acctParentId, setAcctParentId] = useState('')
  const [acctRootType, setAcctRootType] = useState('expense')
  const [acctIsGroup, setAcctIsGroup] = useState(false)
  const [acctCurrency, setAcctCurrency] = useState('CNY')
  const [acctNotes, setAcctNotes] = useState('')
  const [savingAcct, setSavingAcct] = useState(false)

  // Cost Center & Payment Terms CRUD
  const [departments, setDepartments] = useState<Department[]>([])
  const [ccModalOpen, setCcModalOpen] = useState(false)
  const [editingCcId, setEditingCcId] = useState<number | null>(null)
  const [ccCode, setCcCode] = useState('')
  const [ccName, setCcName] = useState('')
  const [ccDeptId, setCcDeptId] = useState('')
  const [ccNotes, setCcNotes] = useState('')
  const [savingCc, setSavingCc] = useState(false)

  const [ptModalOpen, setPtModalOpen] = useState(false)
  const [editingPtId, setEditingPtId] = useState<number | null>(null)
  const [ptName, setPtName] = useState('')
  const [ptDesc, setPtDesc] = useState('')
  const [ptItems, setPtItems] = useState<ErpPaymentTermScheduleItem[]>([
    { portion_pct: 100, due_days: 30, label: '月结 30 天' },
  ])
  const [savingPt, setSavingPt] = useState(false)

  const canManageGL = access.can_manage_gl && !readOnly

  const postableAccounts = useMemo(
    () => accounts.filter((a) => !a.is_group && a.enabled),
    [accounts],
  )
  const groupAccounts = useMemo(
    () => accounts.filter((a) => a.is_group && a.enabled),
    [accounts],
  )

  const loadJournals = useCallback(async () => {
    if (!access.can_view_gl) return
    setLoadingJournals(true)
    try {
      const res = await financeApi.listJournalEntries({
        search: search.trim() || undefined,
        voucher_type: typeFilter || undefined,
        status: statusFilter || undefined,
        page,
        size: 20,
      })
      if (res.code === 0 && res.data) {
        setJournals(Array.isArray(res.data.list) ? res.data.list : [])
        setTotalJournals(res.data.total || 0)
      }
    } finally {
      setLoadingJournals(false)
    }
  }, [access.can_view_gl, page, search, statusFilter, typeFilter])

  useEffect(() => {
    void loadJournals()
  }, [loadJournals, refreshTick])

  const loadDetail = useCallback(async (id: number) => {
    setDetailLoading(true)
    try {
      const res = await financeApi.getJournalEntry(id)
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
      setSubView('journals')
      setSelectedId(deepLinkId)
      onConsumeDeepLink?.()
    }
  }, [deepLinkId, onConsumeDeepLink])

  const openCreateJournalModal = useCallback(() => {
    setEditingJournalId(null)
    setPostingDate(todayISO())
    setJournalCurrency('CNY')
    setJournalRate('1')
    setJournalRemarks('')
    setJournalLines([makeEmptyJournalLine(), makeEmptyJournalLine()])
    setJournalModalOpen(true)
  }, [])

  useEffect(() => {
    if (openActionNew && canManageGL) {
      setSubView('journals')
      openCreateJournalModal()
      onConsumeActionNew?.()
    }
  }, [canManageGL, onConsumeActionNew, openActionNew, openCreateJournalModal])

  const openEditJournalModal = (je: ErpJournalEntry) => {
    setEditingJournalId(je.id)
    setPostingDate(formatDateShort(je.posting_date))
    setJournalCurrency(je.currency || 'CNY')
    setJournalRate(String(je.lines?.[0]?.exchange_rate || 1))
    setJournalRemarks(je.remarks || '')
    setJournalLines(
      (je.lines || []).length >= 2
        ? (je.lines || []).map((l) => ({
            key: String(l.id),
            account_id: l.account_id,
            cost_center_id: l.cost_center_id ?? null,
            debit: l.debit_orig,
            credit: l.credit_orig,
            remarks: l.remarks || '',
          }))
        : [makeEmptyJournalLine(), makeEmptyJournalLine()],
    )
    setJournalModalOpen(true)
  }

  // Real-time Double-Entry Balance Validator (借方合计 = 贷方合计)
  const balanceCheck = useMemo(() => {
    const rate = journalCurrency === 'CNY' ? 1 : Math.max(0.0001, Number(journalRate) || 1)
    let debitOrig = 0
    let creditOrig = 0
    let validLines = 0
    for (const line of journalLines) {
      const d = Math.max(0, Number(line.debit) || 0)
      const c = Math.max(0, Number(line.credit) || 0)
      debitOrig += d
      creditOrig += c
      if (line.account_id && (d > 0 || c > 0)) validLines += 1
    }
    const debitBase = round2(debitOrig * rate)
    const creditBase = round2(creditOrig * rate)
    const diffBase = round2(Math.abs(debitBase - creditBase))
    const isBalanced = validLines >= 2 && debitBase > 0 && diffBase < 0.005
    return {
      debitOrig: round2(debitOrig),
      creditOrig: round2(creditOrig),
      debitBase,
      creditBase,
      diffBase,
      diffOrig: round2(debitOrig - creditOrig),
      validLines,
      isBalanced,
    }
  }, [journalCurrency, journalLines, journalRate])

  const handleAutoBalanceLine = (idx: number) => {
    const otherDebit = journalLines.reduce(
      (sum, l, i) => sum + (i === idx ? 0 : Math.max(0, Number(l.debit) || 0)),
      0,
    )
    const otherCredit = journalLines.reduce(
      (sum, l, i) => sum + (i === idx ? 0 : Math.max(0, Number(l.credit) || 0)),
      0,
    )
    const diff = round2(otherDebit - otherCredit)
    setJournalLines((prev) =>
      prev.map((l, i) =>
        i === idx
          ? {
              ...l,
              debit: diff < 0 ? Math.abs(diff) : 0,
              credit: diff > 0 ? diff : 0,
            }
          : l,
      ),
    )
  }

  const handleSaveJournal = async (autoSubmit: boolean) => {
    if (!canManageGL || savingJournal) return
    const validLineInputs: ErpJournalLineInput[] = journalLines
      .filter((l) => l.account_id && ((Number(l.debit) || 0) > 0 || (Number(l.credit) || 0) > 0))
      .map((l) => ({
        account_id: l.account_id!,
        cost_center_id: l.cost_center_id || undefined,
        currency: journalCurrency,
        exchange_rate: journalCurrency === 'CNY' ? 1 : Number(journalRate) || 1,
        debit: Math.max(0, Number(l.debit) || 0),
        credit: Math.max(0, Number(l.credit) || 0),
        remarks: l.remarks.trim(),
      }))

    if (validLineInputs.length < 2) {
      onToast('双分录凭证至少需要 2 条有效会计分录', 'error')
      return
    }
    if (autoSubmit && !balanceCheck.isBalanced) {
      onToast('借贷不平衡（借方合计必须等于贷方合计），无法提交过账', 'error')
      return
    }

    const payload: ErpJournalEntryInput = {
      voucher_type: 'manual',
      posting_date: postingDate,
      currency: journalCurrency,
      exchange_rate: journalCurrency === 'CNY' ? 1 : Number(journalRate) || 1,
      remarks: journalRemarks.trim(),
      lines: validLineInputs,
    }

    setSavingJournal(true)
    try {
      const res = editingJournalId
        ? await financeApi.updateJournalEntry(editingJournalId, payload)
        : await financeApi.createJournalEntry(payload)
      if (res.code !== 0 || !res.data) {
        onToast(res.message || '保存记账凭证失败', 'error')
        return
      }
      let finalJe = res.data
      if (autoSubmit) {
        const subRes = await financeApi.submitJournalEntry(res.data.id)
        if (subRes.code !== 0) {
          onToast(`已保存凭证草稿 ${res.data.voucher_no}，但过账失败：${subRes.message}`, 'error')
          setJournalModalOpen(false)
          await loadJournals()
          return
        }
        if (subRes.data) finalJe = subRes.data
      }
      onToast(
        autoSubmit
          ? `记账凭证 ${finalJe.voucher_no} 已正式过账入总账`
          : `已保存凭证草稿 ${finalJe.voucher_no}`,
      )
      setJournalModalOpen(false)
      await loadJournals()
      onReloadMasters()
      onChanged()
      setSelectedId(finalJe.id)
    } finally {
      setSavingJournal(false)
    }
  }

  const handleSubmitJournal = async (id: number) => {
    if (!canManageGL || acting) return
    setActing(true)
    try {
      const res = await financeApi.submitJournalEntry(id)
      if (res.code !== 0) {
        onToast(res.message || '凭证过账失败（请检查借贷平衡）', 'error')
        return
      }
      onToast('记账凭证已过账，过账后不可修改仅支持红字冲销')
      await loadJournals()
      if (selectedId === id) await loadDetail(id)
      onReloadMasters()
      onChanged()
    } finally {
      setActing(false)
    }
  }

  const handleConfirmReverse = async () => {
    if (!reverseTarget || !canManageGL || reversing) return
    setReversing(true)
    try {
      const res = await financeApi.reverseJournalEntry(
        reverseTarget.id,
        reverseReason.trim() || '会计差错红字冲销',
      )
      if (res.code !== 0 || !res.data) {
        onToast(res.message || '红字冲销失败', 'error')
        return
      }
      onToast(`已生成红字冲销凭证 ${res.data.voucher_no}，原凭证状态已标记为已红冲`)
      setReverseTarget(null)
      setReverseReason('')
      await loadJournals()
      onReloadMasters()
      onChanged()
      setSelectedId(res.data.id)
    } finally {
      setReversing(false)
    }
  }

  // COA Tree Logic
  const accountTree = useMemo(() => {
    const q = search.trim().toLowerCase()
    const filtered = accounts.filter((a) => {
      if (coaRootFilter && a.root_type !== coaRootFilter) return false
      if (q) {
        return a.code.toLowerCase().includes(q) || a.name.toLowerCase().includes(q)
      }
      return true
    })
    if (q) {
      return filtered.map((a) => ({ ...a, children: [] }))
    }
    return buildAccountTree(filtered)
  }, [accounts, coaRootFilter, search])

  const toggleCollapse = (id: number) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const openCreateAcctModal = (parent?: ErpAccount) => {
    setEditingAcctId(null)
    setAcctCode(parent ? `${parent.code}01` : '')
    setAcctName('')
    setAcctParentId(parent ? String(parent.id) : '')
    setAcctRootType(parent?.root_type || 'expense')
    setAcctIsGroup(false)
    setAcctCurrency(parent?.currency || 'CNY')
    setAcctNotes('')
    setAcctModalOpen(true)
  }

  const openEditAcctModal = (acc: ErpAccount) => {
    setEditingAcctId(acc.id)
    setAcctCode(acc.code)
    setAcctName(acc.name)
    setAcctParentId(acc.parent_id ? String(acc.parent_id) : '')
    setAcctRootType(acc.root_type)
    setAcctIsGroup(acc.is_group)
    setAcctCurrency(acc.currency || 'CNY')
    setAcctNotes(acc.notes || '')
    setAcctModalOpen(true)
  }

  const handleSaveAccount = async () => {
    if (!canManageGL || savingAcct || !acctCode.trim() || !acctName.trim()) return
    const payload: ErpAccountInput = {
      code: acctCode.trim(),
      name: acctName.trim(),
      parent_id: acctParentId ? Number(acctParentId) : undefined,
      is_group: acctIsGroup,
      root_type: acctRootType,
      report_type: ROOT_TYPE_META[acctRootType]?.reportType || 'balance_sheet',
      currency: acctCurrency,
      enabled: true,
      notes: acctNotes.trim(),
    }
    setSavingAcct(true)
    try {
      const res = editingAcctId
        ? await financeApi.updateAccount(editingAcctId, payload)
        : await financeApi.createAccount(payload)
      if (res.code !== 0) {
        onToast(res.message || '保存会计科目失败', 'error')
        return
      }
      onToast(editingAcctId ? '会计科目已更新' : '会计科目已新增')
      setAcctModalOpen(false)
      onReloadMasters()
    } finally {
      setSavingAcct(false)
    }
  }

  // Cost Centers & Payment Terms
  const ensureDepartments = useCallback(async () => {
    if (departments.length > 0) return
    try {
      const res = await api.get<Department[]>('/departments')
      if (res.code === 0 && Array.isArray(res.data)) setDepartments(res.data)
    } catch {
      // ignore
    }
  }, [departments.length])

  const openCreateCcModal = () => {
    void ensureDepartments()
    setEditingCcId(null)
    setCcCode('')
    setCcName('')
    setCcDeptId('')
    setCcNotes('')
    setCcModalOpen(true)
  }

  const handleSaveCc = async () => {
    if (!canManageGL || savingCc || !ccCode.trim() || !ccName.trim()) return
    setSavingCc(true)
    try {
      const payload = {
        code: ccCode.trim().toUpperCase(),
        name: ccName.trim(),
        department_id: ccDeptId ? Number(ccDeptId) : undefined,
        notes: ccNotes.trim(),
        enabled: true,
      }
      const res = editingCcId
        ? await financeApi.updateCostCenter(editingCcId, payload)
        : await financeApi.createCostCenter(payload)
      if (res.code !== 0) {
        onToast(res.message || '保存成本中心失败', 'error')
        return
      }
      onToast('成本中心已保存')
      setCcModalOpen(false)
      onReloadMasters()
    } finally {
      setSavingCc(false)
    }
  }

  const openCreatePtModal = () => {
    setEditingPtId(null)
    setPtName('')
    setPtDesc('')
    setPtItems([
      { portion_pct: 30, due_days: 0, label: '30% 预付定金' },
      { portion_pct: 70, due_days: 30, label: '70% 发货后30天尾款' },
    ])
    setPtModalOpen(true)
  }

  const ptPctSum = useMemo(
    () => round2(ptItems.reduce((sum, i) => sum + (Number(i.portion_pct) || 0), 0)),
    [ptItems],
  )

  const handleSavePt = async () => {
    if (!canManageGL || savingPt || !ptName.trim()) return
    if (Math.abs(ptPctSum - 100) > 0.01) {
      onToast(`各期回款比例之和必须等于 100%（当前 ${ptPctSum}%）`, 'error')
      return
    }
    setSavingPt(true)
    try {
      const payload = {
        name: ptName.trim(),
        description: ptDesc.trim(),
        terms: ptItems,
        enabled: true,
      }
      const res = editingPtId
        ? await financeApi.updatePaymentTerm(editingPtId, payload)
        : await financeApi.createPaymentTerm(payload)
      if (res.code !== 0) {
        onToast(res.message || '保存付款条件失败', 'error')
        return
      }
      onToast('付款条件模板已保存')
      setPtModalOpen(false)
      onReloadMasters()
    } finally {
      setSavingPt(false)
    }
  }

  if (!access.can_view_gl) {
    return (
      <div className="rounded-xl border border-amber-200/80 bg-amber-50/70 p-6 text-center text-xs text-amber-900">
        当前岗位无权查看总账记账凭证与会计科目表。
      </div>
    )
  }

  const renderAccountNodes = (nodes: ErpAccount[], depth = 0): React.ReactNode => {
    return nodes.map((acc) => {
      const hasChildren = Boolean(acc.children && acc.children.length > 0)
      const collapsed = collapsedIds.has(acc.id)
      const meta = ROOT_TYPE_META[acc.root_type]
      return (
        <div key={acc.id}>
          <div
            className={`flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2.5 text-xs transition hover:bg-slate-50/80 ${
              acc.is_group ? 'bg-slate-50/50 font-semibold' : ''
            }`}
            style={{ paddingLeft: `${12 + depth * 22}px` }}
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {hasChildren ? (
                <button
                  type="button"
                  onClick={() => toggleCollapse(acc.id)}
                  className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-slate-400 hover:bg-slate-200/60"
                >
                  {collapsed ? (
                    <ChevronRight className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              ) : (
                <span className="inline-block h-5 w-5 shrink-0" />
              )}
              <span className="shrink-0 font-mono text-xs font-bold text-[#2F567E]">
                {acc.code}
              </span>
              <span className="truncate text-slate-900">{acc.name}</span>
              {meta && (
                <span
                  className={`hidden shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium sm:inline-block ${meta.badgeClass}`}
                >
                  {meta.label}
                </span>
              )}
              {acc.is_system && (
                <span
                  title="中国企业会计准则预置科目"
                  className="inline-flex shrink-0 items-center gap-0.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500"
                >
                  <Lock className="h-2.5 w-2.5" />
                  准则
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-3">
              <span className="font-mono text-xs font-semibold tabular-nums text-slate-800">
                {formatMoney(acc.balance, 'CNY')}
              </span>
              {canManageGL && (
                <div className="flex items-center gap-1">
                  {acc.is_group && (
                    <button
                      type="button"
                      onClick={() => openCreateAcctModal(acc)}
                      title="新增下级科目"
                      className="rounded border border-slate-200 px-1.5 py-0.5 text-[10px] text-[#2F567E] hover:bg-white"
                    >
                      + 子科目
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openEditAcctModal(acc)}
                    aria-label={`编辑科目 ${acc.code}`}
                    className="rounded border border-slate-200 p-1 text-slate-400 hover:bg-white hover:text-slate-700"
                  >
                    <Edit3 className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>
          </div>
          {hasChildren && !collapsed && renderAccountNodes(acc.children!, depth + 1)}
        </div>
      )
    })
  }

  const printableJournal: PrintableDocumentData | null = detail
    ? {
        doctype: 'journal_entry',
        docTitle: '会计记账凭证',
        docNo: detail.voucher_no,
        docDate: formatDateShort(detail.posting_date),
        statusLabel: FINANCE_STATUS_LABELS[detail.status] || detail.status,
        currency: 'CNY',
        metaFields: [
          { label: '凭证类别', value: VOUCHER_TYPE_LABELS[detail.voucher_type] || detail.voucher_type },
          { label: '会计期间', value: detail.period || '-' },
          ...(detail.source_no ? [{ label: '来源业务单', value: detail.source_no }] : []),
        ],
        items: (detail.lines || []).map((l) => ({
          code: l.account_code,
          name: `${l.account_name || ''} ${l.remarks ? `(${l.remarks})` : ''}`,
          spec: l.debit_base > 0 ? '借方 (Dr)' : '贷方 (Cr)',
          qty: 1,
          uom: l.debit_base > 0 ? '借' : '贷',
          unitPrice: l.debit_base > 0 ? l.debit_base : l.credit_base,
          amount: l.debit_base > 0 ? l.debit_base : l.credit_base,
        })),
        grandTotal: detail.total_debit,
        remark: detail.remarks,
        preparedBy: detail.created_by_name,
        approvedBy: detail.posted_by_name,
      }
    : null

  return (
    <div className="space-y-3.5">
      {/* Sub-navigation */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-slate-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'journals', label: '双分录记账凭证', icon: BookOpen },
              { id: 'coa', label: `中国准则会计科目表 (${accounts.length})`, icon: FolderTree },
              { id: 'masters', label: '成本中心与付款条件', icon: Building2 },
            ] as const
          ).map((item) => {
            const Icon = item.icon
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSubView(item.id)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition ${
                  subView === item.id
                    ? 'bg-[#2F567E] text-white'
                    : 'bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            )
          })}
        </div>

        <div className="flex items-center gap-2">
          {subView === 'journals' && canManageGL && (
            <button
              type="button"
              onClick={openCreateJournalModal}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white hover:bg-[#254566]"
            >
              <Plus className="h-3.5 w-3.5" />
              新建手工凭证
            </button>
          )}
          {subView === 'coa' && canManageGL && (
            <button
              type="button"
              onClick={() => openCreateAcctModal()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white hover:bg-[#254566]"
            >
              <Plus className="h-3.5 w-3.5" />
              新增会计科目
            </button>
          )}
        </div>
      </div>

      {/* Sub-view 1: Double-Entry Journal Entries */}
      {subView === 'journals' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ['', '全部状态'],
                ['draft', '草稿'],
                ['posted', '已过账'],
                ['reversed', '已红冲'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k || 'all'}
                type="button"
                onClick={() => {
                  setStatusFilter(k)
                  setPage(1)
                }}
                className={`h-7 rounded-full border px-3 text-xs font-medium ${
                  statusFilter === k
                    ? 'border-[#2F567E] bg-[#2F567E]/10 text-[#2F567E]'
                    : 'border-slate-200 bg-white text-slate-600'
                }`}
              >
                {label}
              </button>
            ))}
            <select
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value)
                setPage(1)
              }}
              aria-label="凭证类别"
              className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-600"
            >
              <option value="">全部来源类别</option>
              {Object.entries(VOUCHER_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            {loadingJournals ? (
              <div className="flex items-center justify-center gap-2 py-16 text-xs text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                正在加载总账记账凭证...
              </div>
            ) : journals.length === 0 ? (
              <div className="py-14 text-center">
                <Scale className="mx-auto h-9 w-9 text-slate-300" />
                <p className="mt-2 text-sm font-medium text-slate-700">暂无记账凭证</p>
                <p className="mt-1 text-xs text-slate-400">
                  应收发票、应付账单、收付款及报销打款过账时会自动生成双分录凭证，亦可手工录入手工调整凭证。
                </p>
              </div>
            ) : (
              <>
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                        <th className="px-4 py-2.5">凭证字号</th>
                        <th className="px-3 py-2.5">过账日期 / 期间</th>
                        <th className="px-3 py-2.5">凭证类型 / 来源单号</th>
                        <th className="px-3 py-2.5">摘要</th>
                        <th className="px-3 py-2.5 text-right">借方合计 (CNY)</th>
                        <th className="px-3 py-2.5 text-right">贷方合计 (CNY)</th>
                        <th className="px-3 py-2.5">状态</th>
                        <th className="px-4 py-2.5 text-right">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {journals.map((je) => (
                        <tr
                          key={je.id}
                          onClick={() => setSelectedId(je.id)}
                          className="cursor-pointer transition hover:bg-slate-50/90"
                        >
                          <td className="px-4 py-3 font-mono font-semibold text-[#2F567E]">
                            {je.voucher_no}
                          </td>
                          <td className="px-3 py-3 font-mono tabular-nums text-slate-600">
                            <div>{formatDateShort(je.posting_date)}</div>
                            <div className="text-[10px] text-slate-400">{je.period}</div>
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-medium text-slate-800">
                              {VOUCHER_TYPE_LABELS[je.voucher_type] || je.voucher_type}
                            </div>
                            {je.source_no && (
                              <div className="font-mono text-[11px] text-slate-400">
                                {je.source_no}
                              </div>
                            )}
                          </td>
                          <td className="max-w-[200px] truncate px-3 py-3 text-slate-600">
                            {je.remarks || '-'}
                          </td>
                          <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                            {formatMoney(je.total_debit, 'CNY')}
                          </td>
                          <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                            {formatMoney(je.total_credit, 'CNY')}
                          </td>
                          <td className="px-3 py-3">
                            <DocumentStatusBadge
                              docStatus={financeStatusBadgeStatus(je.status)}
                              customLabel={FINANCE_STATUS_LABELS[je.status] || je.status}
                            />
                          </td>
                          <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                            <div className="inline-flex items-center gap-1">
                              {je.status === 'draft' && canManageGL && (
                                <button
                                  type="button"
                                  onClick={() => void handleSubmitJournal(je.id)}
                                  className="rounded-md bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700"
                                >
                                  过账
                                </button>
                              )}
                              {je.status === 'posted' && canManageGL && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReverseTarget(je)
                                    setReverseReason('')
                                  }}
                                  className="rounded-md bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                                >
                                  红冲
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setSelectedId(je.id)}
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
                  {journals.map((je) => (
                    <div
                      key={je.id}
                      onClick={() => setSelectedId(je.id)}
                      className="space-y-1.5 p-3.5 active:bg-slate-50"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-mono text-xs font-bold text-[#2F567E]">
                            {je.voucher_no}
                          </div>
                          <div className="text-xs text-slate-600">
                            {VOUCHER_TYPE_LABELS[je.voucher_type] || je.voucher_type}
                          </div>
                        </div>
                        <DocumentStatusBadge
                          docStatus={financeStatusBadgeStatus(je.status)}
                          customLabel={FINANCE_STATUS_LABELS[je.status] || je.status}
                        />
                      </div>
                      <div className="flex justify-between text-xs tabular-nums">
                        <span className="text-slate-400">{formatDateShort(je.posting_date)}</span>
                        <span className="font-mono font-bold text-slate-900">
                          借/贷 {formatMoney(je.total_debit, 'CNY')}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                {totalJournals > 20 && (
                  <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2.5 text-xs text-slate-500">
                    <span className="tabular-nums">共 {totalJournals} 张凭证</span>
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
                        disabled={page * 20 >= totalJournals}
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

      {/* Sub-view 2: China GAAP 42-Account Tree COA */}
      {subView === 'coa' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCoaRootFilter('')}
              className={`h-7 rounded-full border px-3 text-xs font-medium ${
                coaRootFilter === ''
                  ? 'border-[#2F567E] bg-[#2F567E]/10 text-[#2F567E]'
                  : 'border-slate-200 bg-white text-slate-600'
              }`}
            >
              全部五大类 ({accounts.length})
            </button>
            {Object.entries(ROOT_TYPE_META).map(([key, meta]) => (
              <button
                key={key}
                type="button"
                onClick={() => setCoaRootFilter(key)}
                className={`h-7 rounded-full border px-3 text-xs font-medium ${
                  coaRootFilter === key
                    ? 'border-[#2F567E] bg-[#2F567E]/10 text-[#2F567E]'
                    : 'border-slate-200 bg-white text-slate-600'
                }`}
              >
                {meta.label}
              </button>
            ))}
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <div className="flex items-center justify-between border-b border-slate-200/80 bg-slate-50/80 px-4 py-2.5 text-[11px] font-semibold text-slate-500">
              <span>科目编码 / 会计科目名称（中国《企业会计准则》树形结构）</span>
              <span>当前累计余额 (CNY)</span>
            </div>
            <div>{renderAccountNodes(accountTree)}</div>
          </div>
        </div>
      )}

      {/* Sub-view 3: Cost Centers & Payment Terms */}
      {subView === 'masters' && (
        <div className="grid gap-4 lg:grid-cols-2">
          {/* Cost Centers */}
          <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <Building2 className="h-4 w-4 text-[#2F567E]" />
                成本中心 ({costCenters.length})
              </div>
              {canManageGL && (
                <button
                  type="button"
                  onClick={openCreateCcModal}
                  className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#2F567E] px-2.5 text-[11px] font-semibold text-white"
                >
                  <Plus className="h-3 w-3" />
                  新增成本中心
                </button>
              )}
            </div>
            <div className="divide-y divide-slate-100">
              {costCenters.map((cc) => (
                <div
                  key={cc.id}
                  className="flex items-center justify-between gap-2 px-4 py-3 text-xs"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-[#2F567E]">{cc.code}</span>
                      <span className="font-semibold text-slate-900">{cc.name}</span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-400">
                      {cc.department_name ? `绑定部门：${cc.department_name}` : '未绑定特定部门'}
                      {cc.notes ? ` · ${cc.notes}` : ''}
                    </div>
                  </div>
                  {canManageGL && (
                    <button
                      type="button"
                      onClick={() => {
                        void ensureDepartments()
                        setEditingCcId(cc.id)
                        setCcCode(cc.code)
                        setCcName(cc.name)
                        setCcDeptId(cc.department_id ? String(cc.department_id) : '')
                        setCcNotes(cc.notes || '')
                        setCcModalOpen(true)
                      }}
                      className="rounded-md border border-slate-200 p-1.5 text-slate-400 hover:text-slate-700"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Payment Terms Templates */}
          <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <CalendarClock className="h-4 w-4 text-[#2F567E]" />
                付款条件与分期回款模板 ({paymentTerms.length})
              </div>
              {canManageGL && (
                <button
                  type="button"
                  onClick={openCreatePtModal}
                  className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#2F567E] px-2.5 text-[11px] font-semibold text-white"
                >
                  <Plus className="h-3 w-3" />
                  新增模板
                </button>
              )}
            </div>
            <div className="divide-y divide-slate-100">
              {paymentTerms.map((pt) => (
                <div key={pt.id} className="space-y-1.5 px-4 py-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">{pt.name}</span>
                    {canManageGL && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingPtId(pt.id)
                          setPtName(pt.name)
                          setPtDesc(pt.description || '')
                          setPtItems(
                            pt.terms?.length
                              ? pt.terms
                              : [{ portion_pct: 100, due_days: 0, label: '全款' }],
                          )
                          setPtModalOpen(true)
                        }}
                        className="rounded-md border border-slate-200 p-1.5 text-slate-400 hover:text-slate-700"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  {pt.description && <div className="text-[11px] text-slate-400">{pt.description}</div>}
                  <div className="flex flex-wrap gap-1.5">
                    {(pt.terms || []).map((t, idx) => (
                      <span
                        key={idx}
                        className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-700"
                      >
                        {t.label || `第${idx + 1}期`}：{t.portion_pct}%（+{t.due_days}天）
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Journal Detail Drawer */}
      <FinanceDrawer
        open={Boolean(selectedId)}
        onClose={() => setSelectedId(null)}
        title={detail?.voucher_no || '加载中...'}
        subtitle={
          detail
            ? `${VOUCHER_TYPE_LABELS[detail.voucher_type] || detail.voucher_type} · 过账日 ${formatDateShort(detail.posting_date)}`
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
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
              >
                <Printer className="h-3.5 w-3.5" />
                打印
              </button>
              {detail.status === 'draft' && canManageGL && (
                <>
                  <button
                    type="button"
                    onClick={() => openEditJournalModal(detail)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    编辑
                  </button>
                  <button
                    type="button"
                    disabled={acting}
                    onClick={() => void handleSubmitJournal(detail.id)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    过账生效
                  </button>
                </>
              )}
              {detail.status === 'posted' && canManageGL && (
                <button
                  type="button"
                  onClick={() => {
                    setReverseTarget(detail)
                    setReverseReason('')
                  }}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  红字冲销
                </button>
              )}
            </>
          )
        }
      >
        {detailLoading || !detail ? (
          <div className="flex items-center justify-center gap-2 py-20 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在加载记账凭证...
          </div>
        ) : (
          <div className="space-y-4">
            <DocumentNextActionBanner
              docStatus={detail.status}
              message={
                detail.status === 'posted'
                  ? '凭证已正式过账入总账。遵循会计审计不可篡改准则，已过账凭证严禁修改或删除，如需更正请点击右上角「红字冲销」。'
                  : undefined
              }
            />

            <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
              <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-800">
                会计分录明细（{detail.lines?.length || 0} 行）
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] text-slate-500">
                      <th className="px-3 py-2 text-left">会计科目</th>
                      <th className="px-3 py-2 text-left">摘要 / 成本中心</th>
                      <th className="px-3 py-2 text-right">借方 (CNY)</th>
                      <th className="px-3 py-2 text-right">贷方 (CNY)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(detail.lines || []).map((l) => (
                      <tr key={l.id}>
                        <td className="px-3 py-2.5">
                          <span className="font-mono font-semibold text-[#2F567E]">
                            {l.account_code}
                          </span>{' '}
                          <span className="font-medium text-slate-900">{l.account_name}</span>
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">
                          <div>{l.remarks || '-'}</div>
                          {l.cost_center_name && (
                            <div className="text-[10px] text-slate-400">{l.cost_center_name}</div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {l.debit_base > 0 ? formatMoney(l.debit_base, 'CNY') : '-'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {l.credit_base > 0 ? formatMoney(l.credit_base, 'CNY') : '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-200 bg-slate-50/80 font-bold">
                      <td colSpan={2} className="px-3 py-2.5 text-slate-800">
                        合计（借贷校验：
                        {Math.abs(detail.total_debit - detail.total_credit) < 0.005 ? (
                          <span className="text-emerald-700">平衡 ✓</span>
                        ) : (
                          <span className="text-rose-600">不平</span>
                        )}
                        ）
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#2F567E]">
                        {formatMoney(detail.total_debit, 'CNY')}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#2F567E]">
                        {formatMoney(detail.total_credit, 'CNY')}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            <DocumentTimeline doctype="journal_entry" docId={detail.id} />
          </div>
        )}
      </FinanceDrawer>

      <EnterprisePrintModal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        document={printableJournal}
        moduleKey="finance"
      />

      {/* Double-Entry Journal Create / Edit Modal with Real-Time Balance Validator */}
      <FinanceModal
        open={journalModalOpen}
        onClose={() => setJournalModalOpen(false)}
        title={editingJournalId ? '编辑手工记账凭证' : '新建双分录记账凭证'}
        subtitle="实时校验借贷平衡（借方合计 = 贷方合计），过账后不可修改仅支持红冲"
        maxWidthClass="max-w-4xl"
        footer={
          <>
            <button
              type="button"
              onClick={() => setJournalModalOpen(false)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-xs text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={savingJournal}
              onClick={() => void handleSaveJournal(false)}
              className="h-9 rounded-lg border border-[#2F567E]/30 bg-white px-3.5 text-xs font-semibold text-[#2F567E]"
            >
              存为草稿
            </button>
            <button
              type="button"
              disabled={savingJournal || !balanceCheck.isBalanced}
              onClick={() => void handleSaveJournal(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {savingJournal && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              过账入总账
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">过账日期</label>
              <input
                type="date"
                value={postingDate}
                onChange={(e) => setPostingDate(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">币种</label>
                <select
                  value={journalCurrency}
                  onChange={(e) => {
                    setJournalCurrency(e.target.value)
                    if (e.target.value === 'CNY') setJournalRate('1')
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
                  disabled={journalCurrency === 'CNY'}
                  value={journalCurrency === 'CNY' ? '1' : journalRate}
                  onChange={(e) => setJournalRate(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-200 px-2 font-mono text-xs disabled:bg-slate-50"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">凭证总摘要</label>
              <input
                type="text"
                value={journalRemarks}
                onChange={(e) => setJournalRemarks(e.target.value)}
                placeholder="例如：计提本月工资 / 房租摊销"
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs"
              />
            </div>
          </div>

          {/* Real-time Double-Entry Balance Bar */}
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-xs ${
              balanceCheck.isBalanced
                ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                : 'border-rose-200 bg-rose-50/70 text-rose-900'
            }`}
          >
            <div className="flex items-center gap-2 font-semibold">
              {balanceCheck.isBalanced ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              ) : (
                <AlertTriangle className="h-4 w-4 text-rose-600" />
              )}
              <span>
                {balanceCheck.isBalanced
                  ? '实时借贷平衡校验通过（借方合计 = 贷方合计）'
                  : `借贷尚未平衡（差额 ${formatMoney(balanceCheck.diffBase, 'CNY')}）`}
              </span>
            </div>
            <div className="flex flex-wrap gap-4 font-mono tabular-nums">
              <span>借方合计：{formatMoney(balanceCheck.debitBase, 'CNY')}</span>
              <span>贷方合计：{formatMoney(balanceCheck.creditBase, 'CNY')}</span>
            </div>
          </div>

          {/* Journal Lines */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">会计分录行（至少 2 行）</span>
              <button
                type="button"
                onClick={() => setJournalLines((prev) => [...prev, makeEmptyJournalLine()])}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-[#2F567E]"
              >
                <Plus className="h-3.5 w-3.5" />
                新增分录行
              </button>
            </div>

            {journalLines.map((line, idx) => (
              <div
                key={line.key}
                className="grid gap-2 rounded-xl border border-slate-200/80 bg-slate-50/50 p-2.5 sm:grid-cols-12"
              >
                <div className="sm:col-span-4">
                  <label className="mb-0.5 block text-[10px] text-slate-400">会计科目 *</label>
                  <select
                    value={line.account_id ?? ''}
                    onChange={(e) =>
                      setJournalLines((prev) =>
                        prev.map((l, i) =>
                          i === idx
                            ? { ...l, account_id: e.target.value ? Number(e.target.value) : null }
                            : l,
                        ),
                      )
                    }
                    className="h-8 w-full rounded-md border border-slate-200 bg-white px-2 text-xs"
                  >
                    <option value="">选择末级科目...</option>
                    {postableAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.code} {acc.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-0.5 block text-[10px] text-slate-400">成本中心</label>
                  <select
                    value={line.cost_center_id ?? ''}
                    onChange={(e) =>
                      setJournalLines((prev) =>
                        prev.map((l, i) =>
                          i === idx
                            ? { ...l, cost_center_id: e.target.value ? Number(e.target.value) : null }
                            : l,
                        ),
                      )
                    }
                    className="h-8 w-full rounded-md border border-slate-200 bg-white px-1.5 text-xs"
                  >
                    <option value="">默认</option>
                    {costCenters.map((cc) => (
                      <option key={cc.id} value={cc.id}>
                        {cc.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-1.5 sm:col-span-3">
                  <div>
                    <label className="mb-0.5 block text-[10px] text-slate-400">借方 (Dr)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={line.debit}
                      onChange={(e) => {
                        const v = Number(e.target.value)
                        setJournalLines((prev) =>
                          prev.map((l, i) =>
                            i === idx ? { ...l, debit: v, credit: v > 0 ? 0 : l.credit } : l,
                          ),
                        )
                      }}
                      className="h-8 w-full rounded-md border border-slate-200 bg-white px-2 text-right font-mono text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-0.5 block text-[10px] text-slate-400">贷方 (Cr)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={line.credit}
                      onChange={(e) => {
                        const v = Number(e.target.value)
                        setJournalLines((prev) =>
                          prev.map((l, i) =>
                            i === idx ? { ...l, credit: v, debit: v > 0 ? 0 : l.debit } : l,
                          ),
                        )
                      }}
                      className="h-8 w-full rounded-md border border-slate-200 bg-white px-2 text-right font-mono text-xs tabular-nums"
                    />
                  </div>
                </div>
                <div className="flex items-end gap-1 sm:col-span-3">
                  <div className="flex-1">
                    <label className="mb-0.5 block text-[10px] text-slate-400">行摘要</label>
                    <input
                      type="text"
                      value={line.remarks}
                      onChange={(e) =>
                        setJournalLines((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, remarks: e.target.value } : l)),
                        )
                      }
                      placeholder="选填"
                      className="h-8 w-full rounded-md border border-slate-200 bg-white px-2 text-xs"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => handleAutoBalanceLine(idx)}
                    title="按其余行差额自动配平本行"
                    className="h-8 shrink-0 rounded-md border border-slate-200 bg-white px-2 text-[10px] font-medium text-[#2F567E] hover:bg-slate-50"
                  >
                    配平
                  </button>
                  {journalLines.length > 2 && (
                    <button
                      type="button"
                      onClick={() => setJournalLines((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label="删除分录行"
                      className="inline-flex h-8 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </FinanceModal>

      {/* Reverse Posted Journal Modal */}
      <FinanceModal
        open={Boolean(reverseTarget)}
        onClose={() => setReverseTarget(null)}
        title={`红字冲销已过账凭证 · ${reverseTarget?.voucher_no || ''}`}
        subtitle="已过账凭证不可直接修改，系统将生成一张借贷方向相反的红字冲销凭证"
        maxWidthClass="max-w-md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setReverseTarget(null)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-xs text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={reversing}
              onClick={() => void handleConfirmReverse()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
            >
              {reversing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RotateCcw className="h-3.5 w-3.5" />
              )}
              确认红字冲销
            </button>
          </>
        }
      >
        <div className="space-y-2 text-xs">
          <label className="block font-medium text-slate-700">红冲原因说明</label>
          <textarea
            rows={3}
            value={reverseReason}
            onChange={(e) => setReverseReason(e.target.value)}
            placeholder="例如：科目误记 / 金额录入差错需红冲重记"
            className="w-full rounded-lg border border-slate-200 p-2.5 outline-none focus:border-[#2F567E]"
          />
        </div>
      </FinanceModal>

      {/* Account Create / Edit Modal */}
      <FinanceModal
        open={acctModalOpen}
        onClose={() => setAcctModalOpen(false)}
        title={editingAcctId ? '编辑会计科目' : '新增会计科目'}
        maxWidthClass="max-w-md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setAcctModalOpen(false)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-xs text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={savingAcct || !acctCode.trim() || !acctName.trim()}
              onClick={() => void handleSaveAccount()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white disabled:opacity-50"
            >
              {savingAcct && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存科目
            </button>
          </>
        }
      >
        <div className="grid gap-3 text-xs sm:grid-cols-2">
          <div>
            <label className="mb-1 block font-medium text-slate-700">科目编码 *</label>
            <input
              type="text"
              value={acctCode}
              onChange={(e) => setAcctCode(e.target.value)}
              placeholder="如 660204"
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5 font-mono"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-slate-700">科目大类</label>
            <select
              value={acctRootType}
              onChange={(e) => setAcctRootType(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5"
            >
              {Object.entries(ROOT_TYPE_META).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block font-medium text-slate-700">科目名称 *</label>
            <input
              type="text"
              value={acctName}
              onChange={(e) => setAcctName(e.target.value)}
              placeholder="如 管理费用-软件与云服务费"
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-slate-700">上级汇总科目</label>
            <select
              value={acctParentId}
              onChange={(e) => setAcctParentId(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5"
            >
              <option value="">顶级科目</option>
              {groupAccounts.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.code} {g.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block font-medium text-slate-700">核算币种</label>
            <select
              value={acctCurrency}
              onChange={(e) => setAcctCurrency(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5"
            >
              {COMMON_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <label className="flex items-center gap-2 sm:col-span-2">
            <input
              type="checkbox"
              checked={acctIsGroup}
              onChange={(e) => setAcctIsGroup(e.target.checked)}
              className="h-4 w-4 accent-[#2F567E]"
            />
            设为汇总父级科目（不可直接记账，用于归集子科目）
          </label>
        </div>
      </FinanceModal>

      {/* Cost Center Modal */}
      <FinanceModal
        open={ccModalOpen}
        onClose={() => setCcModalOpen(false)}
        title={editingCcId ? '编辑成本中心' : '新增成本中心'}
        maxWidthClass="max-w-md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setCcModalOpen(false)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-xs text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={savingCc || !ccCode.trim() || !ccName.trim()}
              onClick={() => void handleSaveCc()}
              className="h-9 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white disabled:opacity-50"
            >
              保存
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium text-slate-700">编码 *</label>
              <input
                type="text"
                value={ccCode}
                onChange={(e) => setCcCode(e.target.value)}
                placeholder="如 SALES-01"
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 font-mono"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">绑定部门</label>
              <select
                value={ccDeptId}
                onChange={(e) => setCcDeptId(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5"
              >
                <option value="">不绑定</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium text-slate-700">名称 *</label>
            <input
              type="text"
              value={ccName}
              onChange={(e) => setCcName(e.target.value)}
              placeholder="如 外贸一部"
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-slate-700">备注</label>
            <input
              type="text"
              value={ccNotes}
              onChange={(e) => setCcNotes(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5"
            />
          </div>
        </div>
      </FinanceModal>

      {/* Payment Term Modal */}
      <FinanceModal
        open={ptModalOpen}
        onClose={() => setPtModalOpen(false)}
        title={editingPtId ? '编辑付款条件模板' : '新增付款条件模板'}
        maxWidthClass="max-w-lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setPtModalOpen(false)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-xs text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={savingPt || !ptName.trim() || Math.abs(ptPctSum - 100) > 0.01}
              onClick={() => void handleSavePt()}
              className="h-9 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white disabled:opacity-50"
            >
              保存模板
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-medium text-slate-700">模板名称 *</label>
            <input
              type="text"
              value={ptName}
              onChange={(e) => setPtName(e.target.value)}
              placeholder="如 30% 定金 + 70% 装船后30天"
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-slate-700">说明</label>
            <input
              type="text"
              value={ptDesc}
              onChange={(e) => setPtDesc(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5"
            />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-700">
                分期节点（当前合计{' '}
                <strong className={Math.abs(ptPctSum - 100) < 0.01 ? 'text-emerald-700' : 'text-rose-600'}>
                  {ptPctSum}%
                </strong>
                ）
              </span>
              <button
                type="button"
                onClick={() =>
                  setPtItems((prev) => [...prev, { portion_pct: 0, due_days: 30, label: '尾款' }])
                }
                className="text-[#2F567E] hover:underline"
              >
                + 新增一期
              </button>
            </div>
            {ptItems.map((row, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2">
                <input
                  type="text"
                  value={row.label}
                  onChange={(e) =>
                    setPtItems((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, label: e.target.value } : r)),
                    )
                  }
                  placeholder="阶段名"
                  className="col-span-5 h-8 rounded border border-slate-200 px-2"
                />
                <input
                  type="number"
                  value={row.portion_pct}
                  onChange={(e) =>
                    setPtItems((prev) =>
                      prev.map((r, i) =>
                        i === idx ? { ...r, portion_pct: Number(e.target.value) } : r,
                      ),
                    )
                  }
                  placeholder="比例%"
                  className="col-span-3 h-8 rounded border border-slate-200 px-2 font-mono"
                />
                <input
                  type="number"
                  value={row.due_days}
                  onChange={(e) =>
                    setPtItems((prev) =>
                      prev.map((r, i) =>
                        i === idx ? { ...r, due_days: Number(e.target.value) } : r,
                      ),
                    )
                  }
                  placeholder="账期天数"
                  className="col-span-3 h-8 rounded border border-slate-200 px-2 font-mono"
                />
                {ptItems.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setPtItems((prev) => prev.filter((_, i) => i !== idx))}
                    className="col-span-1 text-slate-400 hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </FinanceModal>
    </div>
  )
}

export default JournalsCoaTab
