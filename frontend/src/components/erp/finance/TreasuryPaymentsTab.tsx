'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  BellRing,
  Building2,
  CheckCircle2,
  Coins,
  CreditCard,
  Edit3,
  FileUp,
  Landmark,
  Link2,
  Loader2,
  Plus,
  Printer,
  RefreshCw,
  Trash2,
  Wallet,
  XCircle,
} from 'lucide-react'
import {
  DocumentConnectionsBar,
  DocumentNextActionBanner,
  DocumentStatusBadge,
  DocumentTimeline,
  EnterprisePrintModal,
  type PrintableDocumentData,
} from '@/components/platform'
import financeApi from '@/lib/erp/financeApi'
import type {
  ErpAccount,
  ErpAPBill,
  ErpARInvoice,
  ErpBankAccount,
  ErpBankAccountInput,
  ErpBankTransaction,
  ErpDunningOverview,
  ErpFinanceAccessProfile,
  ErpFXRevaluation,
  ErpPayment,
  ErpPaymentInput,
  QuickPaymentDraftContext,
} from '@/types/erpFinance'
import { FinanceDrawer, FinanceModal } from './FinanceDrawerModal'
import {
  BANK_ACCOUNT_TYPE_LABELS,
  calcRealizedFxGainLossBase,
  COMMON_CURRENCIES,
  FINANCE_STATUS_LABELS,
  financeStatusBadgeStatus,
  formatDateShort,
  formatMoney,
  parseBankStatementCsv,
  PAYMENT_TYPE_LABELS,
  round2,
  todayISO,
} from './financeFormat'

interface TreasuryPaymentsTabProps {
  access: ErpFinanceAccessProfile
  readOnly: boolean
  accounts: ErpAccount[]
  bankAccounts: ErpBankAccount[]
  search: string
  refreshTick: number
  openActionNew?: boolean
  onConsumeActionNew?: () => void
  deepLinkId?: number | null
  onConsumeDeepLink?: () => void
  quickPaymentDraft?: QuickPaymentDraftContext | null
  onConsumeQuickPayment?: () => void
  onChanged: () => void
  onReloadMasters: () => void
  onToast: (msg: string, tone?: 'success' | 'error') => void
}

interface AllocationDraftRow {
  voucher_type: 'ar_invoice' | 'ap_bill'
  voucher_id: number
  voucher_no: string
  party_name: string
  currency: string
  voucher_exchange_rate: number
  outstanding_amount: number
  allocated_amount: number
}

export function TreasuryPaymentsTab({
  access,
  readOnly,
  accounts,
  bankAccounts,
  search,
  refreshTick,
  openActionNew,
  onConsumeActionNew,
  deepLinkId,
  onConsumeDeepLink,
  quickPaymentDraft,
  onConsumeQuickPayment,
  onChanged,
  onReloadMasters,
  onToast,
}: TreasuryPaymentsTabProps) {
  const [subView, setSubView] = useState<'payments' | 'reconcile' | 'dunning'>('payments')

  // Payments List
  const [payments, setPayments] = useState<ErpPayment[]>([])
  const [totalPayments, setTotalPayments] = useState(0)
  const [page, setPage] = useState(1)
  const [loadingPayments, setLoadingPayments] = useState(true)
  const [typeFilter, setTypeFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')

  // Detail Drawer
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [detail, setDetail] = useState<ErpPayment | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [acting, setActing] = useState(false)
  const [printOpen, setPrintOpen] = useState(false)

  // Bank Account Create/Edit Modal
  const [bankModalOpen, setBankModalOpen] = useState(false)
  const [editingBankId, setEditingBankId] = useState<number | null>(null)
  const [bankName, setBankName] = useState('')
  const [bankType, setBankType] = useState('bank')
  const [bankOrg, setBankOrg] = useState('')
  const [bankAccountNo, setBankAccountNo] = useState('')
  const [bankCurrency, setBankCurrency] = useState('CNY')
  const [bankGlAccountId, setBankGlAccountId] = useState('')
  const [bankOpeningBal, setBankOpeningBal] = useState('0')
  const [bankIsDefault, setBankIsDefault] = useState(false)
  const [savingBank, setSavingBank] = useState(false)

  // Payment Create Modal (with multi-invoice allocation & real-time FX Gain/Loss preview)
  const [payModalOpen, setPayModalOpen] = useState(false)
  const [savingPay, setSavingPay] = useState(false)
  const [payType, setPayType] = useState<'receive' | 'pay' | 'internal_transfer'>('receive')
  const [partyType, setPartyType] = useState<'customer' | 'supplier' | 'other'>('customer')
  const [partyId, setPartyId] = useState<number | null>(null)
  const [partyName, setPartyName] = useState('')
  const [paymentDate, setPaymentDate] = useState(todayISO())
  const [fromBankId, setFromBankId] = useState('')
  const [toBankId, setToBankId] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('银行转账')
  const [payCurrency, setPayCurrency] = useState('USD')
  const [payExchangeRate, setPayExchangeRate] = useState('7.2')
  const [payAmount, setPayAmount] = useState('0')
  const [targetCurrency, setTargetCurrency] = useState('CNY')
  const [targetExchangeRate, setTargetExchangeRate] = useState('1')
  const [targetAmount, setTargetAmount] = useState('0')
  const [feeAmount, setFeeAmount] = useState('0')
  const [referenceNo, setReferenceNo] = useState('')
  const [payRemarks, setPayRemarks] = useState('')
  const [allocations, setAllocations] = useState<AllocationDraftRow[]>([])
  const [openARChoices, setOpenARChoices] = useState<ErpARInvoice[]>([])
  const [openAPChoices, setOpenAPChoices] = useState<ErpAPBill[]>([])
  const [loadingChoices, setLoadingChoices] = useState(false)

  // Bank Transactions & Reconciliation
  const [bankTxList, setBankTxList] = useState<ErpBankTransaction[]>([])
  const [txBankFilter, setTxBankFilter] = useState('')
  const [txStatusFilter, setTxStatusFilter] = useState('unreconciled')
  const [loadingTx, setLoadingTx] = useState(false)
  const [importModalOpen, setImportModalOpen] = useState(false)
  const [importBankId, setImportBankId] = useState('')
  const [importCsvText, setImportCsvText] = useState('')
  const [importingTx, setImportingTx] = useState(false)
  const [reconcilingId, setReconcilingId] = useState<number | null>(null)

  // Dunning & FX Revaluation
  const [dunning, setDunning] = useState<ErpDunningOverview>({ notices: [], overdue_invoices: [] })
  const [loadingDunning, setLoadingDunning] = useState(false)
  const [dunningModalInv, setDunningModalInv] = useState<ErpARInvoice | null>(null)
  const [dunningRate, setDunningRate] = useState('6')
  const [dunningFee, setDunningFee] = useState('0')
  const [dunningRemarks, setDunningRemarks] = useState('')
  const [creatingDunning, setCreatingDunning] = useState(false)

  const [fxModalOpen, setFxModalOpen] = useState(false)
  const [fxCurrency, setFxCurrency] = useState('USD')
  const [fxNewRate, setFxNewRate] = useState('7.25')
  const [fxDate, setFxDate] = useState(todayISO())
  const [fxRemarks, setFxRemarks] = useState('')
  const [fxPreview, setFxPreview] = useState<ErpFXRevaluation | null>(null)
  const [runningFx, setRunningFx] = useState(false)

  const canManagePay = access.can_manage_payments && !readOnly

  const cashBankGlAccounts = useMemo(
    () =>
      accounts.filter(
        (a) => !a.is_group && a.enabled && (a.account_type === 'bank' || a.account_type === 'cash'),
      ),
    [accounts],
  )

  const loadPayments = useCallback(async () => {
    setLoadingPayments(true)
    try {
      const res = await financeApi.listPayments({
        search: search.trim() || undefined,
        payment_type: typeFilter || undefined,
        status: statusFilter || undefined,
        page,
        size: 20,
      })
      if (res.code === 0 && res.data) {
        setPayments(Array.isArray(res.data.list) ? res.data.list : [])
        setTotalPayments(res.data.total || 0)
      }
    } finally {
      setLoadingPayments(false)
    }
  }, [page, search, statusFilter, typeFilter])

  const loadBankTx = useCallback(async () => {
    setLoadingTx(true)
    try {
      const res = await financeApi.listBankTransactions({
        bank_account_id: txBankFilter ? Number(txBankFilter) : undefined,
        status: txStatusFilter || undefined,
        page: 1,
        size: 50,
      })
      if (res.code === 0 && res.data) {
        setBankTxList(Array.isArray(res.data.list) ? res.data.list : [])
      }
    } finally {
      setLoadingTx(false)
    }
  }, [txBankFilter, txStatusFilter])

  const loadDunning = useCallback(async () => {
    if (!access.can_view_ar) return
    setLoadingDunning(true)
    try {
      const res = await financeApi.getDunningOverview()
      if (res.code === 0 && res.data) {
        setDunning({
          notices: Array.isArray(res.data.notices) ? res.data.notices : [],
          overdue_invoices: Array.isArray(res.data.overdue_invoices)
            ? res.data.overdue_invoices
            : [],
        })
      }
    } finally {
      setLoadingDunning(false)
    }
  }, [access.can_view_ar])

  useEffect(() => {
    void loadPayments()
  }, [loadPayments, refreshTick])

  useEffect(() => {
    if (subView === 'reconcile') void loadBankTx()
    if (subView === 'dunning') void loadDunning()
  }, [subView, loadBankTx, loadDunning, refreshTick])

  const loadPaymentDetail = useCallback(async (id: number) => {
    setDetailLoading(true)
    try {
      const res = await financeApi.getPayment(id)
      if (res.code === 0 && res.data) setDetail(res.data)
    } finally {
      setDetailLoading(false)
    }
  }, [])

  useEffect(() => {
    if (selectedId) void loadPaymentDetail(selectedId)
    else setDetail(null)
  }, [selectedId, loadPaymentDetail])

  useEffect(() => {
    if (deepLinkId && deepLinkId > 0) {
      setSubView('payments')
      setSelectedId(deepLinkId)
      onConsumeDeepLink?.()
    }
  }, [deepLinkId, onConsumeDeepLink])

  const loadOpenVouchers = useCallback(
    async (mode: 'receive' | 'pay') => {
      setLoadingChoices(true)
      try {
        if (mode === 'receive' && access.can_view_ar) {
          const res = await financeApi.listARInvoices({ page: 1, size: 100 })
          if (res.code === 0 && res.data?.list) {
            setOpenARChoices(
              res.data.list.filter(
                (i) =>
                  i.invoice_type !== 'credit_note' &&
                  i.outstanding_amount > 0 &&
                  ['unpaid', 'partial', 'overdue'].includes(i.status),
              ),
            )
          }
        } else if (mode === 'pay' && access.can_view_ap) {
          const res = await financeApi.listAPBills({ page: 1, size: 100 })
          if (res.code === 0 && res.data?.list) {
            setOpenAPChoices(
              res.data.list.filter(
                (b) =>
                  !b.on_hold &&
                  b.outstanding_amount > 0 &&
                  ['unpaid', 'partial', 'overdue'].includes(b.status),
              ),
            )
          }
        }
      } finally {
        setLoadingChoices(false)
      }
    },
    [access.can_view_ap, access.can_view_ar],
  )

  const openPaymentModal = useCallback(
    (prefill?: QuickPaymentDraftContext | null) => {
      const defaultBank = bankAccounts.find((b) => b.is_default) || bankAccounts[0]
      if (prefill) {
        setPayType(prefill.paymentType)
        setPartyType(prefill.partyType)
        setPartyId(prefill.partyId ?? null)
        setPartyName(prefill.partyName)
        setPayCurrency(prefill.currency || 'USD')
        setPayExchangeRate(String(prefill.exchangeRate || 1))
        setPayAmount(String(round2(prefill.outstandingAmount)))
        const matchedBank =
          bankAccounts.find((b) => b.currency.toUpperCase() === (prefill.currency || '').toUpperCase()) ||
          defaultBank
        setToBankId(prefill.paymentType === 'receive' && matchedBank ? String(matchedBank.id) : '')
        setFromBankId(prefill.paymentType === 'pay' && matchedBank ? String(matchedBank.id) : '')
        setAllocations([
          {
            voucher_type: prefill.voucherType,
            voucher_id: prefill.voucherId,
            voucher_no: prefill.voucherNo,
            party_name: prefill.partyName,
            currency: prefill.currency,
            voucher_exchange_rate: prefill.exchangeRate || 1,
            outstanding_amount: prefill.outstandingAmount,
            allocated_amount: round2(prefill.outstandingAmount),
          },
        ])
        void loadOpenVouchers(prefill.paymentType)
      } else {
        const initType = access.can_view_ar ? 'receive' : 'pay'
        setPayType(initType)
        setPartyType(initType === 'receive' ? 'customer' : 'supplier')
        setPartyId(null)
        setPartyName('')
        setPayCurrency(defaultBank?.currency || 'CNY')
        setPayExchangeRate(defaultBank?.currency === 'USD' ? '7.2' : '1')
        setPayAmount('0')
        setToBankId(initType === 'receive' && defaultBank ? String(defaultBank.id) : '')
        setFromBankId(initType === 'pay' && defaultBank ? String(defaultBank.id) : '')
        setAllocations([])
        void loadOpenVouchers(initType)
      }
      setPaymentDate(todayISO())
      setPaymentMethod('银行转账')
      setTargetCurrency('CNY')
      setTargetExchangeRate('1')
      setTargetAmount('0')
      setFeeAmount('0')
      setReferenceNo('')
      setPayRemarks('')
      setPayModalOpen(true)
    },
    [access.can_view_ar, bankAccounts, loadOpenVouchers],
  )

  useEffect(() => {
    if (quickPaymentDraft && canManagePay) {
      setSubView('payments')
      openPaymentModal(quickPaymentDraft)
      onConsumeQuickPayment?.()
    }
  }, [canManagePay, onConsumeQuickPayment, openPaymentModal, quickPaymentDraft])

  useEffect(() => {
    if (openActionNew && canManagePay) {
      openPaymentModal(null)
      onConsumeActionNew?.()
    }
  }, [canManagePay, onConsumeActionNew, openActionNew, openPaymentModal])

  // Real-time Realized FX Gain/Loss calculation across all allocated invoices
  const liveFxPreview = useMemo(() => {
    const rate = payCurrency.toUpperCase() === 'CNY' ? 1 : Math.max(0.0001, Number(payExchangeRate) || 1)
    let totalAllocated = 0
    let totalFxBase = 0
    const rows = allocations.map((row) => {
      const fx = calcRealizedFxGainLossBase({
        paymentType: payType,
        allocatedAmount: row.allocated_amount,
        paymentRate: rate,
        voucherRate: row.voucher_exchange_rate,
      })
      totalAllocated += Number(row.allocated_amount) || 0
      totalFxBase += fx
      return { ...row, fx_gain_loss_base: fx }
    })
    return {
      rows,
      totalAllocated: round2(totalAllocated),
      totalFxBase: round2(totalFxBase),
      baseAmount: round2((Number(payAmount) || 0) * rate),
    }
  }, [allocations, payAmount, payCurrency, payExchangeRate, payType])

  const handleToggleAllocation = (
    voucherType: 'ar_invoice' | 'ap_bill',
    v: {
      id: number
      no: string
      partyName: string
      partyId?: number | null
      currency: string
      rate: number
      outstanding: number
    },
  ) => {
    setAllocations((prev) => {
      const exists = prev.some((r) => r.voucher_type === voucherType && r.voucher_id === v.id)
      const next = exists
        ? prev.filter((r) => !(r.voucher_type === voucherType && r.voucher_id === v.id))
        : [
            ...prev,
            {
              voucher_type: voucherType,
              voucher_id: v.id,
              voucher_no: v.no,
              party_name: v.partyName,
              currency: v.currency,
              voucher_exchange_rate: v.rate || 1,
              outstanding_amount: v.outstanding,
              allocated_amount: round2(v.outstanding),
            },
          ]
      const sum = round2(next.reduce((acc, row) => acc + (Number(row.allocated_amount) || 0), 0))
      if (sum > 0) setPayAmount(String(sum))
      if (!exists && !partyName) {
        setPartyName(v.partyName)
        if (v.partyId) setPartyId(v.partyId)
        setPayCurrency(v.currency)
        if (v.currency !== 'CNY' && payExchangeRate === '1') {
          setPayExchangeRate(String(v.rate || 7.2))
        }
      }
      return next
    })
  }

  const handleSavePayment = async (autoSubmit: boolean) => {
    if (!canManagePay || savingPay) return
    const amt = Number(payAmount) || 0
    if (amt <= 0) {
      onToast('收付款金额必须大于 0', 'error')
      return
    }
    if (payType === 'receive' && !toBankId) {
      onToast('请选择收款资金账户', 'error')
      return
    }
    if (payType === 'pay' && !fromBankId) {
      onToast('请选择付款资金账户', 'error')
      return
    }
    if (payType === 'internal_transfer' && (!fromBankId || !toBankId || fromBankId === toBankId)) {
      onToast('内部调拨请选择两个不同的转出与转入资金账户', 'error')
      return
    }

    const payload: ErpPaymentInput = {
      payment_type: payType,
      party_type: payType === 'internal_transfer' ? '' : partyType,
      party_id: payType === 'internal_transfer' ? undefined : partyId || undefined,
      party_name: payType === 'internal_transfer' ? '内部账户调拨' : partyName.trim(),
      payment_date: paymentDate,
      from_bank_account_id: fromBankId ? Number(fromBankId) : undefined,
      to_bank_account_id: toBankId ? Number(toBankId) : undefined,
      payment_method: paymentMethod,
      currency: payCurrency.toUpperCase(),
      exchange_rate: payCurrency.toUpperCase() === 'CNY' ? 1 : Number(payExchangeRate) || 1,
      amount: amt,
      target_currency: payType === 'internal_transfer' ? targetCurrency.toUpperCase() : undefined,
      target_exchange_rate:
        payType === 'internal_transfer' ? Number(targetExchangeRate) || 1 : undefined,
      target_amount: payType === 'internal_transfer' ? Number(targetAmount) || amt : undefined,
      fee_amount: Number(feeAmount) || 0,
      reference_no: referenceNo.trim(),
      remarks: payRemarks.trim(),
      allocations:
        payType === 'internal_transfer'
          ? []
          : allocations
              .filter((a) => Number(a.allocated_amount) > 0)
              .map((a) => ({
                voucher_type: a.voucher_type,
                voucher_id: a.voucher_id,
                allocated_amount: Number(a.allocated_amount),
              })),
    }

    setSavingPay(true)
    try {
      const res = await financeApi.createPayment(payload)
      if (res.code !== 0 || !res.data) {
        onToast(res.message || '创建收付款核销单失败', 'error')
        return
      }
      let finalDoc = res.data
      if (autoSubmit) {
        const subRes = await financeApi.submitPayment(res.data.id)
        if (subRes.code !== 0) {
          onToast(`已保存草稿 ${res.data.payment_no}，但自动提交失败：${subRes.message}`, 'error')
          setPayModalOpen(false)
          await loadPayments()
          return
        }
        if (subRes.data) finalDoc = subRes.data
      }
      onToast(
        autoSubmit
          ? `收付款核销单 ${finalDoc.payment_no} 已提交过账${
              Math.abs(finalDoc.fx_gain_loss_base) >= 0.01
                ? `（已实现汇兑损益 ${formatMoney(finalDoc.fx_gain_loss_base, 'CNY', { signed: true })}）`
                : ''
            }`
          : `已保存收付款草稿 ${finalDoc.payment_no}`,
      )
      setPayModalOpen(false)
      await loadPayments()
      onReloadMasters()
      onChanged()
      setSelectedId(finalDoc.id)
    } finally {
      setSavingPay(false)
    }
  }

  const handleSubmitPayment = async (id: number) => {
    if (!canManagePay || acting) return
    setActing(true)
    try {
      const res = await financeApi.submitPayment(id)
      if (res.code !== 0) {
        onToast(res.message || '过账失败', 'error')
        return
      }
      onToast('收付款单已过账，发票余额、账户余额与汇兑损益均已更新')
      await loadPayments()
      if (selectedId === id) await loadPaymentDetail(id)
      onReloadMasters()
      onChanged()
    } finally {
      setActing(false)
    }
  }

  const handleCancelPayment = async (id: number) => {
    if (!access.can_cancel || readOnly || acting) return
    if (!window.confirm('确认取消该收付款核销单？系统将回滚发票核销额、恢复资金余额并红冲原凭证。')) return
    setActing(true)
    try {
      const res = await financeApi.cancelPayment(id)
      if (res.code !== 0) {
        onToast(res.message || '取消失败', 'error')
        return
      }
      onToast('收付款核销单已取消并完成红字冲销')
      await loadPayments()
      if (selectedId === id) await loadPaymentDetail(id)
      onReloadMasters()
      onChanged()
    } finally {
      setActing(false)
    }
  }

  // Bank Account CRUD
  const openCreateBankModal = () => {
    setEditingBankId(null)
    setBankName('')
    setBankType('bank')
    setBankOrg('')
    setBankAccountNo('')
    setBankCurrency('CNY')
    setBankGlAccountId(cashBankGlAccounts[0] ? String(cashBankGlAccounts[0].id) : '')
    setBankOpeningBal('0')
    setBankIsDefault(false)
    setBankModalOpen(true)
  }

  const openEditBankModal = (acct: ErpBankAccount) => {
    setEditingBankId(acct.id)
    setBankName(acct.name)
    setBankType(acct.account_type || 'bank')
    setBankOrg(acct.bank_name || '')
    setBankAccountNo(acct.account_no || '')
    setBankCurrency(acct.currency || 'CNY')
    setBankGlAccountId(acct.gl_account_id ? String(acct.gl_account_id) : '')
    setBankOpeningBal(String(acct.opening_balance || 0))
    setBankIsDefault(Boolean(acct.is_default))
    setBankModalOpen(true)
  }

  const handleSaveBankAccount = async () => {
    if (!canManagePay || savingBank || !bankName.trim()) return
    const payload: ErpBankAccountInput = {
      name: bankName.trim(),
      account_type: bankType,
      bank_name: bankOrg.trim(),
      account_no: bankAccountNo.trim(),
      currency: bankCurrency.toUpperCase(),
      gl_account_id: bankGlAccountId ? Number(bankGlAccountId) : undefined,
      opening_balance: Number(bankOpeningBal) || 0,
      is_default: bankIsDefault,
      enabled: true,
    }
    setSavingBank(true)
    try {
      const res = editingBankId
        ? await financeApi.updateBankAccount(editingBankId, payload)
        : await financeApi.createBankAccount(payload)
      if (res.code !== 0) {
        onToast(res.message || '保存资金账户失败', 'error')
        return
      }
      onToast(editingBankId ? '资金账户已更新' : '资金账户已创建')
      setBankModalOpen(false)
      onReloadMasters()
      onChanged()
    } finally {
      setSavingBank(false)
    }
  }

  // Bank Statement CSV Import & Reconcile
  const parsedCsv = useMemo(() => {
    const bank = bankAccounts.find((b) => String(b.id) === importBankId) || bankAccounts[0]
    if (!importCsvText.trim() || !bank) return { rows: [], errors: [] }
    return parseBankStatementCsv(importCsvText, bank.id, bank.currency)
  }, [bankAccounts, importBankId, importCsvText])

  const handleImportBankTx = async () => {
    const bank = bankAccounts.find((b) => String(b.id) === importBankId) || bankAccounts[0]
    if (!bank || parsedCsv.rows.length === 0 || importingTx || !canManagePay) return
    setImportingTx(true)
    try {
      const res = await financeApi.importBankTransactions({
        bank_account_id: bank.id,
        import_batch: `IMP-${todayISO()}`,
        transactions: parsedCsv.rows,
      })
      if (res.code !== 0) {
        onToast(res.message || '导入银行流水失败', 'error')
        return
      }
      onToast(`成功导入 ${parsedCsv.rows.length} 条银行流水，已自动匹配对账建议`)
      setImportModalOpen(false)
      setImportCsvText('')
      await loadBankTx()
      onChanged()
    } finally {
      setImportingTx(false)
    }
  }

  const handleReconcile = async (
    tx: ErpBankTransaction,
    action: 'match' | 'ignore' | 'create_payment' | 'unmatch',
    paymentId?: number,
  ) => {
    if (!canManagePay || reconcilingId) return
    setReconcilingId(tx.id)
    try {
      const res = await financeApi.reconcileBankTransaction(tx.id, {
        action,
        payment_id: paymentId,
        party_name: tx.counterparty || '银行流水对手方',
        party_type: tx.direction === 'in' ? 'customer' : 'supplier',
        payment_method: '银行转账',
        remarks: tx.description || `银行流水自动核对 ${tx.reference_no}`,
      })
      if (res.code !== 0) {
        onToast(res.message || '对账操作失败', 'error')
        return
      }
      const msgMap = {
        match: '已完成银行流水与收付款单的一键勾稽对账',
        create_payment: '已根据流水自动生成收付款单并完成勾稽',
        ignore: '已将该笔流水标记为忽略',
        unmatch: '已撤销匹配，恢复为待对账状态',
      }
      onToast(msgMap[action])
      await loadBankTx()
      await loadPayments()
      onReloadMasters()
      onChanged()
    } finally {
      setReconcilingId(null)
    }
  }

  // Dunning create & resolve
  const handleCreateDunning = async () => {
    if (!dunningModalInv || creatingDunning || !access.can_manage_ar || readOnly) return
    setCreatingDunning(true)
    try {
      const res = await financeApi.createDunningNotice({
        ar_invoice_id: dunningModalInv.id,
        annual_interest_rate: Number(dunningRate) || 0,
        dunning_fee: Number(dunningFee) || 0,
        dunning_date: todayISO(),
        remarks: dunningRemarks.trim(),
      })
      if (res.code !== 0) {
        onToast(res.message || '创建催款单失败', 'error')
        return
      }
      onToast('已生成逾期应收催款通知单')
      setDunningModalInv(null)
      await loadDunning()
    } finally {
      setCreatingDunning(false)
    }
  }

  const handleResolveDunning = async (id: number) => {
    if (!access.can_manage_ar || readOnly) return
    const res = await financeApi.resolveDunningNotice(id)
    if (res.code === 0) {
      onToast('催款单已标记为已结清')
      await loadDunning()
    } else {
      onToast(res.message || '操作失败', 'error')
    }
  }

  // FX Revaluation Preview / Post
  const handleRunFxReval = async (preview: boolean) => {
    if (runningFx || !access.can_manage_gl || readOnly) return
    const rateNum = Number(fxNewRate)
    if (!Number.isFinite(rateNum) || rateNum <= 0) {
      onToast('请输入有效的期末即期汇率', 'error')
      return
    }
    setRunningFx(true)
    try {
      const res = await financeApi.createFXRevaluation({
        revaluation_date: fxDate,
        currency: fxCurrency.toUpperCase(),
        new_rate: rateNum,
        remarks: fxRemarks.trim(),
        preview,
      })
      if (res.code !== 0 || !res.data) {
        onToast(res.message || '汇兑重估计算失败', 'error')
        return
      }
      setFxPreview(res.data)
      if (!preview) {
        onToast(`已完成 ${fxCurrency} 期末汇兑重估并自动过账总账凭证 ${res.data.reval_no}`)
        setFxModalOpen(false)
        onChanged()
      }
    } finally {
      setRunningFx(false)
    }
  }

  const printablePayment: PrintableDocumentData | null = detail
    ? {
        doctype: 'payment',
        docTitle: PAYMENT_TYPE_LABELS[detail.payment_type] || '收付款核销单',
        docNo: detail.payment_no,
        docDate: formatDateShort(detail.payment_date),
        statusLabel: FINANCE_STATUS_LABELS[detail.status] || detail.status,
        currency: detail.currency,
        partyLabel: '往来单位',
        partyName: detail.party_name || '内部账户调拨',
        metaFields: [
          { label: '结算方式', value: detail.payment_method || '-' },
          { label: '结算汇率', value: String(detail.exchange_rate) },
          {
            label: '已实现汇兑损益',
            value: formatMoney(detail.fx_gain_loss_base, 'CNY', { signed: true }),
          },
          ...(detail.reference_no ? [{ label: '银行回单号', value: detail.reference_no }] : []),
        ],
        items:
          detail.allocations && detail.allocations.length > 0
            ? detail.allocations.map((a) => ({
                code: a.voucher_no,
                name: `${a.voucher_type === 'ar_invoice' ? '核销应收发票' : '核销应付账单'} ${a.voucher_no}`,
                spec: `原汇率 ${a.voucher_exchange_rate} · 汇兑损益 ${formatMoney(a.fx_gain_loss_base, 'CNY', { signed: true })}`,
                qty: 1,
                uom: '笔',
                unitPrice: a.allocated_amount,
                amount: a.allocated_amount,
              }))
            : [
                {
                  name: PAYMENT_TYPE_LABELS[detail.payment_type] || '收付款项',
                  qty: 1,
                  uom: '笔',
                  unitPrice: detail.amount,
                  amount: detail.amount,
                },
              ],
        grandTotal: detail.amount,
        remark: detail.remarks,
      }
    : null

  return (
    <div className="space-y-4">
      {/* Multi-Currency Cash & Bank Account Cards */}
      {access.can_view_cash && (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
              <Wallet className="h-4 w-4 text-[#2F567E]" />
              多币种资金账户实时余额
            </h3>
            <div className="flex items-center gap-2">
              {access.can_manage_gl && !readOnly && (
                <button
                  type="button"
                  onClick={() => {
                    setFxPreview(null)
                    setFxModalOpen(true)
                  }}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Coins className="h-3.5 w-3.5 text-amber-600" />
                  期末外币调汇
                </button>
              )}
              {canManagePay && (
                <button
                  type="button"
                  onClick={openCreateBankModal}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-[#2F567E] hover:bg-slate-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  新增资金账户
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {bankAccounts.map((acct) => (
              <div
                key={acct.id}
                className="group relative flex flex-col justify-between rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:border-[#2F567E]/40"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-slate-900">
                        {acct.name}
                      </span>
                      {acct.is_default && (
                        <span className="shrink-0 rounded bg-[#2F567E]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#2F567E]">
                          默认
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-slate-400">
                      {BANK_ACCOUNT_TYPE_LABELS[acct.account_type] || acct.account_type}
                      {acct.bank_name ? ` · ${acct.bank_name}` : ''}
                    </div>
                  </div>
                  <span className="shrink-0 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700">
                    {acct.currency}
                  </span>
                </div>

                <div className="mt-3 flex items-end justify-between gap-2">
                  <div>
                    <div className="text-[10px] text-slate-400">当前账面余额</div>
                    <div
                      className={`font-mono text-lg font-bold tabular-nums ${
                        acct.current_balance < 0 ? 'text-rose-600' : 'text-slate-900'
                      }`}
                    >
                      {formatMoney(acct.current_balance, acct.currency)}
                    </div>
                  </div>
                  {canManagePay && (
                    <button
                      type="button"
                      onClick={() => openEditBankModal(acct)}
                      aria-label={`编辑 ${acct.name}`}
                      className="rounded-md border border-slate-200 p-1.5 text-slate-400 hover:bg-slate-50 hover:text-slate-700"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                {acct.gl_account_code && (
                  <div className="mt-2 border-t border-slate-100 pt-1.5 font-mono text-[10px] text-slate-400">
                    总账科目：{acct.gl_account_code} {acct.gl_account_name}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Sub-navigation bar */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-slate-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: 'payments', label: '收付款核销单', icon: ArrowLeftRight },
              ...(access.can_view_cash
                ? [{ id: 'reconcile', label: '银行流水与一键对账', icon: Landmark }]
                : []),
              ...(access.can_view_ar
                ? [{ id: 'dunning', label: '逾期应收催款清单', icon: BellRing }]
                : []),
            ] as Array<{ id: 'payments' | 'reconcile' | 'dunning'; label: string; icon: typeof Wallet }>
          ).map((item) => {
            const Icon = item.icon
            const active = subView === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSubView(item.id)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition ${
                  active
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

        <div className="flex flex-wrap items-center gap-2">
          {subView === 'payments' && canManagePay && (
            <button
              type="button"
              onClick={() => openPaymentModal(null)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white hover:bg-[#254566]"
            >
              <Plus className="h-3.5 w-3.5" />
              新建收付款核销单
            </button>
          )}
          {subView === 'reconcile' && canManagePay && (
            <button
              type="button"
              onClick={() => {
                setImportBankId(bankAccounts[0] ? String(bankAccounts[0].id) : '')
                setImportCsvText('')
                setImportModalOpen(true)
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white hover:bg-[#254566]"
            >
              <FileUp className="h-3.5 w-3.5" />
              导入银行流水 (CSV)
            </button>
          )}
        </div>
      </div>

      {/* Sub-view 1: Payments List */}
      {subView === 'payments' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ['', '全部类型'],
                ['receive', '收款核销'],
                ['pay', '付款核销'],
                ['internal_transfer', '内部换汇调拨'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k || 'all'}
                type="button"
                onClick={() => {
                  setTypeFilter(k)
                  setPage(1)
                }}
                className={`h-7 rounded-full border px-3 text-xs font-medium transition ${
                  typeFilter === k
                    ? 'border-[#2F567E] bg-[#2F567E]/10 text-[#2F567E]'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {label}
              </button>
            ))}
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value)
                setPage(1)
              }}
              aria-label="收付款状态"
              className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-600"
            >
              <option value="">全部状态</option>
              <option value="draft">草稿</option>
              <option value="submitted">已过账</option>
              <option value="cancelled">已取消</option>
            </select>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            {loadingPayments ? (
              <div className="flex items-center justify-center gap-2 py-16 text-xs text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                正在加载收付款核销单...
              </div>
            ) : payments.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-4 py-14 text-center">
                <CreditCard className="h-9 w-9 text-slate-300" />
                <p className="mt-2.5 text-sm font-medium text-slate-700">暂无收付款核销记录</p>
                <p className="mt-1 text-xs text-slate-400">
                  支持多币种收款/付款核销多张发票并实时自动计算已实现汇兑损益，过账至 660302 科目。
                </p>
              </div>
            ) : (
              <>
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                        <th className="px-4 py-2.5">核销单号</th>
                        <th className="px-3 py-2.5">类型 / 往来单位</th>
                        <th className="px-3 py-2.5">日期 / 账户</th>
                        <th className="px-3 py-2.5 text-right">原币金额</th>
                        <th className="px-3 py-2.5 text-right">折本位币 (CNY)</th>
                        <th className="px-3 py-2.5 text-right">已实现汇兑损益</th>
                        <th className="px-3 py-2.5">状态</th>
                        <th className="px-4 py-2.5 text-right">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {payments.map((pay) => (
                        <tr
                          key={pay.id}
                          onClick={() => setSelectedId(pay.id)}
                          className="cursor-pointer transition hover:bg-slate-50/90"
                        >
                          <td className="px-4 py-3 font-mono font-semibold text-[#2F567E]">
                            {pay.payment_no}
                          </td>
                          <td className="px-3 py-3">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                  pay.payment_type === 'receive'
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : pay.payment_type === 'pay'
                                      ? 'bg-rose-50 text-rose-700'
                                      : 'bg-sky-50 text-sky-700'
                                }`}
                              >
                                {pay.payment_type === 'receive' ? (
                                  <ArrowDownLeft className="h-3 w-3" />
                                ) : pay.payment_type === 'pay' ? (
                                  <ArrowUpRight className="h-3 w-3" />
                                ) : (
                                  <ArrowLeftRight className="h-3 w-3" />
                                )}
                                {PAYMENT_TYPE_LABELS[pay.payment_type] || pay.payment_type}
                              </span>
                              <span className="max-w-[160px] truncate font-medium text-slate-900">
                                {pay.party_name || '内部账户调拨'}
                              </span>
                            </div>
                          </td>
                          <td className="px-3 py-3 text-slate-600">
                            <div className="font-mono tabular-nums">{formatDateShort(pay.payment_date)}</div>
                            <div className="truncate text-[11px] text-slate-400">
                              {pay.to_bank_account_name || pay.from_bank_account_name || '-'}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                            {formatMoney(pay.amount, pay.currency)}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-600">
                            {formatMoney(pay.base_amount, 'CNY')}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums">
                            {Math.abs(pay.fx_gain_loss_base) < 0.005 ? (
                              <span className="text-slate-400">-</span>
                            ) : (
                              <span
                                className={`rounded px-1.5 py-0.5 font-semibold ${
                                  pay.fx_gain_loss_base > 0
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-rose-50 text-rose-700'
                                }`}
                              >
                                {formatMoney(pay.fx_gain_loss_base, 'CNY', { signed: true })}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <DocumentStatusBadge
                              docStatus={financeStatusBadgeStatus(pay.status)}
                              customLabel={FINANCE_STATUS_LABELS[pay.status] || pay.status}
                            />
                          </td>
                          <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                            <div className="inline-flex items-center gap-1">
                              {pay.status === 'draft' && canManagePay && (
                                <button
                                  type="button"
                                  onClick={() => void handleSubmitPayment(pay.id)}
                                  className="rounded-md bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100"
                                >
                                  过账
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setSelectedId(pay.id)}
                                className="rounded-md border border-slate-200 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-50"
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
                  {payments.map((pay) => (
                    <div
                      key={pay.id}
                      onClick={() => setSelectedId(pay.id)}
                      className="space-y-2 p-3.5 active:bg-slate-50"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono text-xs font-bold text-[#2F567E]">
                            {pay.payment_no}
                          </div>
                          <div className="truncate text-sm font-semibold text-slate-900">
                            {pay.party_name || '内部账户调拨'}
                          </div>
                        </div>
                        <DocumentStatusBadge
                          docStatus={financeStatusBadgeStatus(pay.status)}
                          customLabel={FINANCE_STATUS_LABELS[pay.status] || pay.status}
                        />
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-500">
                          {PAYMENT_TYPE_LABELS[pay.payment_type]} · {formatDateShort(pay.payment_date)}
                        </span>
                        <span className="font-mono font-bold tabular-nums text-slate-900">
                          {formatMoney(pay.amount, pay.currency)}
                        </span>
                      </div>
                      {Math.abs(pay.fx_gain_loss_base) >= 0.01 && (
                        <div className="text-[11px] font-medium tabular-nums">
                          已实现汇兑损益：
                          <span
                            className={
                              pay.fx_gain_loss_base > 0 ? 'text-emerald-700' : 'text-rose-600'
                            }
                          >
                            {formatMoney(pay.fx_gain_loss_base, 'CNY', { signed: true })}
                          </span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {totalPayments > 20 && (
                  <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2.5 text-xs text-slate-500">
                    <span className="tabular-nums">共 {totalPayments} 条记录</span>
                    <div className="flex items-center gap-1.5">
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
                        disabled={page * 20 >= totalPayments}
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

      {/* Sub-view 2: Bank Statement Import & 1-Click Reconcile */}
      {subView === 'reconcile' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={txBankFilter}
              onChange={(e) => setTxBankFilter(e.target.value)}
              className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
            >
              <option value="">全部资金账户</option>
              {bankAccounts.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.currency})
                </option>
              ))}
            </select>
            {(
              [
                ['unreconciled', '待对账'],
                ['matched', '已勾稽'],
                ['ignored', '已忽略'],
                ['', '全部'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k || 'all'}
                type="button"
                onClick={() => setTxStatusFilter(k)}
                className={`h-8 rounded-lg px-2.5 text-xs font-medium ${
                  txStatusFilter === k
                    ? 'bg-[#2F567E] text-white'
                    : 'border border-slate-200 bg-white text-slate-600'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            {loadingTx ? (
              <div className="flex items-center justify-center gap-2 py-14 text-xs text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                正在加载银行流水与智能匹配建议...
              </div>
            ) : bankTxList.length === 0 ? (
              <div className="py-14 text-center text-xs text-slate-400">
                当前筛选下暂无银行流水，可点击右上角「导入银行流水 (CSV)」快速导入并对账。
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {bankTxList.map((tx) => (
                  <div
                    key={tx.id}
                    className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono text-slate-500 tabular-nums">
                          {formatDateShort(tx.tx_date)}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            tx.direction === 'in'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {tx.direction === 'in' ? '收入 (+)' : '支出 (-)'}
                        </span>
                        <span className="font-mono text-sm font-bold tabular-nums text-slate-900">
                          {formatMoney(tx.amount, tx.currency)}
                        </span>
                        <span className="font-medium text-slate-800">
                          {tx.counterparty || '未注明对手方'}
                        </span>
                        <DocumentStatusBadge
                          docStatus={financeStatusBadgeStatus(tx.status)}
                          customLabel={FINANCE_STATUS_LABELS[tx.status] || tx.status}
                        />
                      </div>
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                        <span>账户：{tx.bank_account_name || `#${tx.bank_account_id}`}</span>
                        {tx.reference_no && <span className="font-mono">流水号：{tx.reference_no}</span>}
                        {tx.description && <span>摘要：{tx.description}</span>}
                        {tx.matched_payment_no && (
                          <span className="font-mono font-semibold text-emerald-700">
                            已匹配：{tx.matched_payment_no}
                          </span>
                        )}
                      </div>

                      {/* Smart Suggested Payments */}
                      {tx.status === 'unreconciled' &&
                        tx.suggested_payments &&
                        tx.suggested_payments.length > 0 && (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-medium text-[#2F567E]">
                              智能匹配建议：
                            </span>
                            {tx.suggested_payments.slice(0, 3).map((sug) => (
                              <button
                                key={sug.payment_id}
                                type="button"
                                disabled={!canManagePay || reconcilingId === tx.id}
                                onClick={() => void handleReconcile(tx, 'match', sug.payment_id)}
                                className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-50"
                              >
                                <Link2 className="h-3 w-3" />
                                一键勾稽 {sug.payment_no}（{sug.party_name} ·{' '}
                                {formatMoney(sug.amount, tx.currency)}）
                              </button>
                            ))}
                          </div>
                        )}
                    </div>

                    {canManagePay && (
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        {tx.status === 'unreconciled' && (
                          <>
                            <button
                              type="button"
                              disabled={reconcilingId === tx.id}
                              onClick={() => void handleReconcile(tx, 'create_payment')}
                              className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2F567E] px-2.5 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
                            >
                              一键建单并勾稽
                            </button>
                            <button
                              type="button"
                              disabled={reconcilingId === tx.id}
                              onClick={() => void handleReconcile(tx, 'ignore')}
                              className="h-8 rounded-lg border border-slate-200 px-2.5 text-xs text-slate-600 hover:bg-slate-50"
                            >
                              忽略
                            </button>
                          </>
                        )}
                        {tx.status === 'matched' && (
                          <button
                            type="button"
                            disabled={reconcilingId === tx.id}
                            onClick={() => void handleReconcile(tx, 'unmatch')}
                            className="h-8 rounded-lg border border-slate-200 px-2.5 text-xs text-rose-600 hover:bg-rose-50"
                          >
                            撤销勾稽
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Sub-view 3: Overdue AR Dunning List */}
      {subView === 'dunning' && (
        <div className="space-y-4">
          {loadingDunning ? (
            <div className="flex items-center justify-center gap-2 py-14 text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              正在加载逾期应收催款清单...
            </div>
          ) : (
            <>
              <div className="overflow-hidden rounded-xl border border-rose-200/80 bg-white">
                <div className="flex items-center justify-between border-b border-rose-100 bg-rose-50/50 px-4 py-2.5">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-rose-800">
                    <AlertCircle className="h-4 w-4" />
                    当前逾期未收发票（{dunning.overdue_invoices.length} 笔）
                  </span>
                </div>
                {dunning.overdue_invoices.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-400">
                    太棒了！当前暂无逾期未收客户发票。
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {dunning.overdue_invoices.map((inv) => (
                      <div
                        key={inv.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-[#2F567E]">
                              {inv.invoice_no}
                            </span>
                            <span className="font-semibold text-slate-900">{inv.customer_name}</span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-rose-600">
                            到期日 {formatDateShort(inv.due_date)} · 未收余额{' '}
                            <span className="font-mono font-bold tabular-nums">
                              {formatMoney(inv.outstanding_amount, inv.currency)}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {access.can_manage_payments && !readOnly && (
                            <button
                              type="button"
                              onClick={() =>
                                openPaymentModal({
                                  paymentType: 'receive',
                                  partyType: 'customer',
                                  partyId: inv.customer_id,
                                  partyName: inv.customer_name,
                                  currency: inv.currency,
                                  exchangeRate: inv.exchange_rate,
                                  voucherType: 'ar_invoice',
                                  voucherId: inv.id,
                                  voucherNo: inv.invoice_no,
                                  outstandingAmount: inv.outstanding_amount,
                                })
                              }
                              className="h-8 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                            >
                              登记收款
                            </button>
                          )}
                          {access.can_manage_ar && !readOnly && (
                            <button
                              type="button"
                              onClick={() => {
                                setDunningModalInv(inv)
                                setDunningRate('6')
                                setDunningFee('0')
                                setDunningRemarks('')
                              }}
                              className="h-8 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700"
                            >
                              发起催款单
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
                <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-800">
                  催款通知单台账（{dunning.notices.length}）
                </div>
                {dunning.notices.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-400">暂无历史催款通知单</div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {dunning.notices.map((n) => (
                      <div
                        key={n.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                      >
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold text-[#2F567E]">
                              {n.dunning_no}
                            </span>
                            <span className="font-medium text-slate-900">{n.customer_name}</span>
                            <DocumentStatusBadge
                              docStatus={financeStatusBadgeStatus(n.status)}
                              customLabel={FINANCE_STATUS_LABELS[n.status] || n.status}
                            />
                          </div>
                          <div className="text-[11px] text-slate-500 tabular-nums">
                            发票 {n.invoice_no} · 逾期 {n.overdue_days} 天 · 滞纳利息{' '}
                            {formatMoney(n.interest_amount, n.currency)} · 应催总额{' '}
                            <span className="font-mono font-bold text-rose-700">
                              {formatMoney(n.total_due, n.currency)}
                            </span>
                          </div>
                        </div>
                        {n.status === 'open' && access.can_manage_ar && !readOnly && (
                          <button
                            type="button"
                            onClick={() => void handleResolveDunning(n.id)}
                            className="h-8 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                          >
                            标记已结清
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* Payment Detail Drawer */}
      <FinanceDrawer
        open={Boolean(selectedId)}
        onClose={() => setSelectedId(null)}
        title={detail?.payment_no || '加载中...'}
        subtitle={
          detail
            ? `${PAYMENT_TYPE_LABELS[detail.payment_type]} · ${detail.party_name || '内部调拨'} · ${formatDateShort(detail.payment_date)}`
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
              {detail.status === 'draft' && canManagePay && (
                <button
                  type="button"
                  disabled={acting}
                  onClick={() => void handleSubmitPayment(detail.id)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  提交过账
                </button>
              )}
              {detail.status === 'submitted' && access.can_cancel && !readOnly && (
                <button
                  type="button"
                  disabled={acting}
                  onClick={() => void handleCancelPayment(detail.id)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs text-rose-600 hover:bg-rose-50"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  取消冲销
                </button>
              )}
            </>
          )
        }
      >
        {detailLoading || !detail ? (
          <div className="flex items-center justify-center gap-2 py-20 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在加载核销单详情...
          </div>
        ) : (
          <div className="space-y-4">
            <DocumentNextActionBanner docStatus={detail.status} />

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-xl border border-slate-200/80 bg-white p-3">
                <div className="text-[11px] text-slate-400">结算金额</div>
                <div className="mt-1 font-mono text-base font-bold tabular-nums text-slate-900">
                  {formatMoney(detail.amount, detail.currency)}
                </div>
                <div className="text-[11px] text-slate-400">汇率 {detail.exchange_rate}</div>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-white p-3">
                <div className="text-[11px] text-slate-400">折合本位币</div>
                <div className="mt-1 font-mono text-base font-bold tabular-nums text-[#2F567E]">
                  {formatMoney(detail.base_amount, 'CNY')}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-white p-3">
                <div className="text-[11px] text-slate-400">已实现汇兑损益 (660302)</div>
                <div
                  className={`mt-1 font-mono text-base font-bold tabular-nums ${
                    detail.fx_gain_loss_base > 0
                      ? 'text-emerald-700'
                      : detail.fx_gain_loss_base < 0
                        ? 'text-rose-600'
                        : 'text-slate-600'
                  }`}
                >
                  {formatMoney(detail.fx_gain_loss_base, 'CNY', { signed: true })}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-white p-3">
                <div className="text-[11px] text-slate-400">手续费 / 银行回单</div>
                <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-800">
                  {formatMoney(detail.fee_amount, detail.currency)}
                </div>
                <div className="truncate font-mono text-[11px] text-slate-400">
                  {detail.reference_no || '无回单号'}
                </div>
              </div>
            </div>

            {detail.allocations && detail.allocations.length > 0 && (
              <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
                <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-800">
                  核销明细与逐笔汇兑损益
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] text-slate-500">
                        <th className="px-3 py-2 text-left">源单类型 / 单号</th>
                        <th className="px-3 py-2 text-right">本次核销额</th>
                        <th className="px-3 py-2 text-right">源单原汇率</th>
                        <th className="px-3 py-2 text-right">已实现汇兑损益 (CNY)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {detail.allocations.map((a) => (
                        <tr key={a.id}>
                          <td className="px-3 py-2.5 font-mono font-semibold text-[#2F567E]">
                            {a.voucher_no || `#${a.voucher_id}`}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                            {formatMoney(a.allocated_amount, detail.currency)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-500">
                            {a.voucher_exchange_rate}
                          </td>
                          <td
                            className={`px-3 py-2.5 text-right font-mono font-semibold tabular-nums ${
                              a.fx_gain_loss_base > 0
                                ? 'text-emerald-700'
                                : a.fx_gain_loss_base < 0
                                  ? 'text-rose-600'
                                  : 'text-slate-500'
                            }`}
                          >
                            {formatMoney(a.fx_gain_loss_base, 'CNY', { signed: true })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <DocumentConnectionsBar
              doctype="payment"
              docId={detail.id}
              docNo={detail.payment_no}
              targets={[
                { doctype: 'ar_invoice', label: '应收发票', module_key: 'finance', disableCreate: true },
                { doctype: 'ap_bill', label: '应付账单', module_key: 'finance', disableCreate: true },
                { doctype: 'journal_entry', label: '记账凭证', module_key: 'finance', disableCreate: true },
              ]}
            />
            <DocumentTimeline doctype="payment" docId={detail.id} />
          </div>
        )}
      </FinanceDrawer>

      <EnterprisePrintModal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        document={printablePayment}
        moduleKey="finance"
      />

      {/* New Payment & Multi-Invoice Allocation Modal with Real-Time FX Gain/Loss */}
      <FinanceModal
        open={payModalOpen}
        onClose={() => setPayModalOpen(false)}
        title="新建多币种收付款核销单"
        subtitle="支持勾选多张应收发票/应付账单批量核销，实时试算并自动过账已实现汇兑损益（660302）"
        maxWidthClass="max-w-4xl"
        footer={
          <>
            <button
              type="button"
              onClick={() => setPayModalOpen(false)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={savingPay}
              onClick={() => void handleSavePayment(false)}
              className="h-9 rounded-lg border border-[#2F567E]/30 bg-white px-3.5 text-xs font-semibold text-[#2F567E] hover:bg-slate-50 disabled:opacity-50"
            >
              保存草稿
            </button>
            <button
              type="button"
              disabled={savingPay}
              onClick={() => void handleSavePayment(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
            >
              {savingPay && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存并立即过账核销
            </button>
          </>
        }
      >
        <div className="space-y-4">
          {/* Payment Type Tabs */}
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'receive', label: '客户收款核销', show: access.can_view_ar },
                { id: 'pay', label: '供应商付款核销', show: access.can_view_ap },
                { id: 'internal_transfer', label: '内部换汇调拨', show: access.can_view_cash },
              ] as const
            )
              .filter((x) => x.show)
              .map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setPayType(opt.id)
                    setAllocations([])
                    if (opt.id === 'receive') {
                      setPartyType('customer')
                      void loadOpenVouchers('receive')
                    } else if (opt.id === 'pay') {
                      setPartyType('supplier')
                      void loadOpenVouchers('pay')
                    }
                  }}
                  className={`h-9 rounded-lg border text-xs font-semibold transition ${
                    payType === opt.id
                      ? 'border-[#2F567E] bg-[#2F567E] text-white'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {payType !== 'internal_transfer' && (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  {payType === 'receive' ? '付款客户名称' : '收款供应商名称'}
                </label>
                <input
                  type="text"
                  value={partyName}
                  onChange={(e) => setPartyName(e.target.value)}
                  placeholder="输入往来单位或勾选下方发票自动填充"
                  className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs outline-none focus:border-[#2F567E]"
                />
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">收付款日期</label>
              <input
                type="date"
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs outline-none focus:border-[#2F567E]"
              />
            </div>

            {(payType === 'pay' || payType === 'internal_transfer') && (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  转出资金账户 <span className="text-rose-500">*</span>
                </label>
                <select
                  value={fromBankId}
                  onChange={(e) => {
                    setFromBankId(e.target.value)
                    const b = bankAccounts.find((x) => String(x.id) === e.target.value)
                    if (b && payType === 'pay') {
                      setPayCurrency(b.currency)
                      if (b.currency === 'CNY') setPayExchangeRate('1')
                    }
                  }}
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs outline-none focus:border-[#2F567E]"
                >
                  <option value="">请选择转出账户</option>
                  {bankAccounts.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({formatMoney(b.current_balance, b.currency)})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {(payType === 'receive' || payType === 'internal_transfer') && (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  转入/收款账户 <span className="text-rose-500">*</span>
                </label>
                <select
                  value={toBankId}
                  onChange={(e) => {
                    setToBankId(e.target.value)
                    const b = bankAccounts.find((x) => String(x.id) === e.target.value)
                    if (b && payType === 'receive') {
                      setPayCurrency(b.currency)
                      if (b.currency === 'CNY') setPayExchangeRate('1')
                    } else if (b && payType === 'internal_transfer') {
                      setTargetCurrency(b.currency)
                    }
                  }}
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs outline-none focus:border-[#2F567E]"
                >
                  <option value="">请选择收款账户</option>
                  {bankAccounts.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({formatMoney(b.current_balance, b.currency)})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">结算币种</label>
              <select
                value={payCurrency}
                onChange={(e) => {
                  const next = e.target.value
                  setPayCurrency(next)
                  if (next === 'CNY') setPayExchangeRate('1')
                  else if (payExchangeRate === '1') setPayExchangeRate('7.2')
                }}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs outline-none focus:border-[#2F567E]"
              >
                {COMMON_CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                本次结汇/实付汇率（折 CNY）
              </label>
              <input
                type="number"
                step="0.0001"
                disabled={payCurrency === 'CNY'}
                value={payCurrency === 'CNY' ? '1' : payExchangeRate}
                onChange={(e) => setPayExchangeRate(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 font-mono text-xs tabular-nums outline-none focus:border-[#2F567E] disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                收付款总额 ({payCurrency}) <span className="text-rose-500">*</span>
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 font-mono text-xs font-bold tabular-nums outline-none focus:border-[#2F567E]"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                银行/PayPal 手续费 ({payCurrency})
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={feeAmount}
                onChange={(e) => setFeeAmount(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 font-mono text-xs tabular-nums outline-none focus:border-[#2F567E]"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">银行流水号 / 水单号</label>
              <input
                type="text"
                value={referenceNo}
                onChange={(e) => setReferenceNo(e.target.value)}
                placeholder="选填，便于银行自动对账"
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 font-mono text-xs outline-none focus:border-[#2F567E]"
              />
            </div>

            {payType === 'internal_transfer' && (
              <>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    目标入账币种 / 金额
                  </label>
                  <div className="flex gap-1.5">
                    <select
                      value={targetCurrency}
                      onChange={(e) => setTargetCurrency(e.target.value)}
                      className="h-9 w-24 rounded-lg border border-slate-200 bg-white px-2 text-xs"
                    >
                      {COMMON_CURRENCIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      step="0.01"
                      value={targetAmount}
                      onChange={(e) => setTargetAmount(e.target.value)}
                      placeholder="入账金额"
                      className="h-9 flex-1 rounded-lg border border-slate-200 px-2 font-mono text-xs tabular-nums"
                    />
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Multi-Invoice Allocation Picker */}
          {payType !== 'internal_transfer' && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800">
                  选择待核销{payType === 'receive' ? '应收发票' : '应付账单'}（支持多单合并核销）
                </span>
                {loadingChoices && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />}
              </div>

              <div className="max-h-40 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
                {payType === 'receive' ? (
                  openARChoices.length === 0 ? (
                    <div className="py-5 text-center text-xs text-slate-400">
                      暂无未结清应收发票（可作为预收款直接登记）
                    </div>
                  ) : (
                    openARChoices.map((inv) => {
                      const checked = allocations.some(
                        (a) => a.voucher_type === 'ar_invoice' && a.voucher_id === inv.id,
                      )
                      return (
                        <label
                          key={inv.id}
                          className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-xs ${
                            checked ? 'bg-[#2F567E]/[0.07]' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                handleToggleAllocation('ar_invoice', {
                                  id: inv.id,
                                  no: inv.invoice_no,
                                  partyName: inv.customer_name,
                                  partyId: inv.customer_id,
                                  currency: inv.currency,
                                  rate: inv.exchange_rate,
                                  outstanding: inv.outstanding_amount,
                                })
                              }
                              className="h-3.5 w-3.5 accent-[#2F567E]"
                            />
                            <span className="font-mono font-semibold text-[#2F567E]">
                              {inv.invoice_no}
                            </span>
                            <span className="truncate text-slate-700">{inv.customer_name}</span>
                            <span className="text-[10px] text-slate-400">
                              原汇率 {inv.exchange_rate}
                            </span>
                          </div>
                          <span className="shrink-0 font-mono font-semibold tabular-nums text-slate-800">
                            未收 {formatMoney(inv.outstanding_amount, inv.currency)}
                          </span>
                        </label>
                      )
                    })
                  )
                ) : openAPChoices.length === 0 ? (
                  <div className="py-5 text-center text-xs text-slate-400">
                    暂无未结清且未暂扣的应付账单
                  </div>
                ) : (
                  openAPChoices.map((bill) => {
                    const checked = allocations.some(
                      (a) => a.voucher_type === 'ap_bill' && a.voucher_id === bill.id,
                    )
                    return (
                      <label
                        key={bill.id}
                        className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-xs ${
                          checked ? 'bg-[#2F567E]/[0.07]' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              handleToggleAllocation('ap_bill', {
                                id: bill.id,
                                no: bill.bill_no,
                                partyName: bill.supplier_name,
                                partyId: bill.supplier_id,
                                currency: bill.currency,
                                rate: bill.exchange_rate,
                                outstanding: bill.outstanding_amount,
                              })
                            }
                            className="h-3.5 w-3.5 accent-[#2F567E]"
                          />
                          <span className="font-mono font-semibold text-[#2F567E]">
                            {bill.bill_no}
                          </span>
                          <span className="truncate text-slate-700">{bill.supplier_name}</span>
                          <span className="text-[10px] text-slate-400">
                            原汇率 {bill.exchange_rate}
                          </span>
                        </div>
                        <span className="shrink-0 font-mono font-semibold tabular-nums text-slate-800">
                          未付 {formatMoney(bill.outstanding_amount, bill.currency)}
                        </span>
                      </label>
                    )
                  })
                )}
              </div>

              {/* Selected Allocations & Live FX Gain/Loss Calculator */}
              {liveFxPreview.rows.length > 0 && (
                <div className="overflow-hidden rounded-xl border border-[#2F567E]/25 bg-[#2F567E]/[0.03]">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2F567E]/15 px-3.5 py-2 text-xs">
                    <span className="font-semibold text-[#224264]">
                      本次核销明细 & 实时汇兑损益试算
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {payType === 'receive'
                        ? '公式：核销额 × (本次汇率 - 原开票汇率)'
                        : '公式：核销额 × (原账单汇率 - 本次汇率)'}
                    </span>
                  </div>
                  <div className="divide-y divide-slate-200/70">
                    {liveFxPreview.rows.map((row) => (
                      <div
                        key={`${row.voucher_type}-${row.voucher_id}`}
                        className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-xs"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-[#2F567E]">
                            {row.voucher_no}
                          </span>
                          <span className="text-[11px] text-slate-500">
                            原汇率 {row.voucher_exchange_rate} → 现汇率{' '}
                            {payCurrency === 'CNY' ? '1' : payExchangeRate}
                          </span>
                        </div>
                        <div className="flex items-center gap-3">
                          <div className="flex items-center gap-1">
                            <span className="text-[11px] text-slate-400">核销</span>
                            <input
                              type="number"
                              min="0.01"
                              max={row.outstanding_amount}
                              step="0.01"
                              value={row.allocated_amount}
                              onChange={(e) => {
                                const val = Number(e.target.value)
                                setAllocations((prev) =>
                                  prev.map((a) =>
                                    a.voucher_type === row.voucher_type &&
                                    a.voucher_id === row.voucher_id
                                      ? { ...a, allocated_amount: val }
                                      : a,
                                  ),
                                )
                              }}
                              className="h-7 w-24 rounded border border-slate-200 bg-white px-2 text-right font-mono text-xs tabular-nums"
                            />
                          </div>
                          <div
                            className={`w-28 text-right font-mono font-semibold tabular-nums ${
                              row.fx_gain_loss_base > 0
                                ? 'text-emerald-700'
                                : row.fx_gain_loss_base < 0
                                  ? 'text-rose-600'
                                  : 'text-slate-400'
                            }`}
                          >
                            {Math.abs(row.fx_gain_loss_base) < 0.005
                              ? '无汇兑差'
                              : `${row.fx_gain_loss_base > 0 ? '收益 ' : '损失 '}${formatMoney(
                                  row.fx_gain_loss_base,
                                  'CNY',
                                  { signed: true },
                                )}`}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setAllocations((prev) =>
                                prev.filter(
                                  (a) =>
                                    !(
                                      a.voucher_type === row.voucher_type &&
                                      a.voucher_id === row.voucher_id
                                    ),
                                ),
                              )
                            }
                            aria-label="移除核销项"
                            className="text-slate-400 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#2F567E]/15 bg-white/70 px-3.5 py-2.5 text-xs">
                    <span className="tabular-nums text-slate-600">
                      本次核销合计：{formatMoney(liveFxPreview.totalAllocated, payCurrency)} · 折 CNY{' '}
                      {formatMoney(liveFxPreview.baseAmount, 'CNY')}
                    </span>
                    <span
                      className={`font-mono font-bold tabular-nums ${
                        liveFxPreview.totalFxBase > 0
                          ? 'text-emerald-700'
                          : liveFxPreview.totalFxBase < 0
                            ? 'text-rose-600'
                            : 'text-slate-600'
                      }`}
                    >
                      预计过账 660302 汇兑损益：
                      {formatMoney(liveFxPreview.totalFxBase, 'CNY', { signed: true })}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">备注</label>
            <input
              type="text"
              value={payRemarks}
              onChange={(e) => setPayRemarks(e.target.value)}
              placeholder="选填：付款说明、结汇备注等"
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs outline-none focus:border-[#2F567E]"
            />
          </div>
        </div>
      </FinanceModal>

      {/* Bank Account Create / Edit Modal */}
      <FinanceModal
        open={bankModalOpen}
        onClose={() => setBankModalOpen(false)}
        title={editingBankId ? '编辑资金账户' : '新增多币种资金账户'}
        maxWidthClass="max-w-lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setBankModalOpen(false)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-xs text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={savingBank || !bankName.trim()}
              onClick={() => void handleSaveBankAccount()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white disabled:opacity-50"
            >
              {savingBank && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存账户
            </button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-700">账户名称 *</label>
            <input
              type="text"
              value={bankName}
              onChange={(e) => setBankName(e.target.value)}
              placeholder="例如：招商银行离岸户 (USD)"
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs outline-none focus:border-[#2F567E]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">账户类型</label>
            <select
              value={bankType}
              onChange={(e) => setBankType(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
            >
              {Object.entries(BANK_ACCOUNT_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">币种</label>
            <select
              value={bankCurrency}
              onChange={(e) => setBankCurrency(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
            >
              {COMMON_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">开户行 / 机构</label>
            <input
              type="text"
              value={bankOrg}
              onChange={(e) => setBankOrg(e.target.value)}
              placeholder="如 中国银行 / PayPal"
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">账号 / 邮箱</label>
            <input
              type="text"
              value={bankAccountNo}
              onChange={(e) => setBankAccountNo(e.target.value)}
              placeholder="选填"
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5 font-mono text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">绑定总账科目</label>
            <select
              value={bankGlAccountId}
              onChange={(e) => setBankGlAccountId(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
            >
              <option value="">自动匹配默认科目</option>
              {cashBankGlAccounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.code} {acc.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">期初余额</label>
            <input
              type="number"
              step="0.01"
              value={bankOpeningBal}
              onChange={(e) => setBankOpeningBal(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 px-2.5 font-mono text-xs tabular-nums"
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700 sm:col-span-2">
            <input
              type="checkbox"
              checked={bankIsDefault}
              onChange={(e) => setBankIsDefault(e.target.checked)}
              className="h-4 w-4 accent-[#2F567E]"
            />
            设为默认收付款资金账户
          </label>
        </div>
      </FinanceModal>

      {/* Bank Statement Import Modal */}
      <FinanceModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        title="批量导入银行流水 (CSV / 粘贴)"
        subtitle="格式：日期(YYYY-MM-DD), 方向(收入/支出), 金额, 交易对手, 流水号, 摘要（支持逗号或 Excel 制表符粘贴）"
        maxWidthClass="max-w-2xl"
        footer={
          <>
            <button
              type="button"
              onClick={() => setImportModalOpen(false)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-xs text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={importingTx || parsedCsv.rows.length === 0}
              onClick={() => void handleImportBankTx()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white disabled:opacity-50"
            >
              {importingTx && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              导入 {parsedCsv.rows.length} 条流水
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex-1">
              <label className="mb-1 block text-xs font-medium text-slate-700">目标资金账户</label>
              <select
                value={importBankId}
                onChange={(e) => setImportBankId(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
              >
                {bankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.currency})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">上传 CSV 文件</label>
              <input
                type="file"
                accept=".csv,.txt"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (!f) return
                  void f.text().then((txt) => setImportCsvText(txt))
                }}
                className="block h-9 text-xs text-slate-600 file:mr-2 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-xs file:font-medium"
              />
            </div>
          </div>

          <textarea
            rows={6}
            value={importCsvText}
            onChange={(e) => setImportCsvText(e.target.value)}
            placeholder={`示例：\n2026-12-24,收入,12500.00,ABC Trading LLC,TXN2026122401,客户货款\n2026-12-24,支出,3200.00,深圳顺丰物流,TXN2026122402,国际运费`}
            className="w-full rounded-xl border border-slate-200 p-3 font-mono text-xs outline-none focus:border-[#2F567E]"
          />

          {parsedCsv.errors.length > 0 && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-[11px] text-rose-700">
              {parsedCsv.errors.slice(0, 3).join('；')}
            </div>
          )}

          {parsedCsv.rows.length > 0 && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-800">
              已成功解析 <strong>{parsedCsv.rows.length}</strong> 条有效银行流水，导入后将自动匹配系统收付款单。
            </div>
          )}
        </div>
      </FinanceModal>

      {/* Dunning Create Modal */}
      <FinanceModal
        open={Boolean(dunningModalInv)}
        onClose={() => setDunningModalInv(null)}
        title={`发起逾期催款单 · ${dunningModalInv?.invoice_no || ''}`}
        subtitle={dunningModalInv ? `客户：${dunningModalInv.customer_name}` : ''}
        maxWidthClass="max-w-md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setDunningModalInv(null)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-xs text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={creatingDunning}
              onClick={() => void handleCreateDunning()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-4 text-xs font-semibold text-white disabled:opacity-50"
            >
              {creatingDunning && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              生成催款通知单
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="rounded-lg bg-rose-50 px-3 py-2 text-rose-800">
            未收逾期金额：
            <strong className="font-mono tabular-nums">
              {formatMoney(dunningModalInv?.outstanding_amount, dunningModalInv?.currency)}
            </strong>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium text-slate-700">年化滞纳利率 (%)</label>
              <input
                type="number"
                min="0"
                step="0.5"
                value={dunningRate}
                onChange={(e) => setDunningRate(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 font-mono"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">催款附加费</label>
              <input
                type="number"
                min="0"
                step="1"
                value={dunningFee}
                onChange={(e) => setDunningFee(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 font-mono"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium text-slate-700">催款说明</label>
            <textarea
              rows={2}
              value={dunningRemarks}
              onChange={(e) => setDunningRemarks(e.target.value)}
              placeholder="如：已通过邮件及 WhatsApp 提醒客户安排尾款"
              className="w-full rounded-lg border border-slate-200 p-2"
            />
          </div>
        </div>
      </FinanceModal>

      {/* Period-End FX Revaluation Modal */}
      <FinanceModal
        open={fxModalOpen}
        onClose={() => setFxModalOpen(false)}
        title="期末外币汇兑重估 (FX Revaluation)"
        subtitle="按期末即期汇率重算外币银行户及应收应付余额，差额一键生成总账调汇凭证"
        maxWidthClass="max-w-2xl"
        footer={
          <>
            <button
              type="button"
              onClick={() => setFxModalOpen(false)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-xs text-slate-700"
            >
              关闭
            </button>
            <button
              type="button"
              disabled={runningFx}
              onClick={() => void handleRunFxReval(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#2F567E]/30 bg-white px-3.5 text-xs font-semibold text-[#2F567E]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${runningFx ? 'animate-spin' : ''}`} />
              试算重估差额
            </button>
            <button
              type="button"
              disabled={runningFx}
              onClick={() => void handleRunFxReval(false)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white disabled:opacity-50"
            >
              <Building2 className="h-3.5 w-3.5" />
              确认生成调汇凭证
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">重估外币</label>
              <select
                value={fxCurrency}
                onChange={(e) => setFxCurrency(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
              >
                {COMMON_CURRENCIES.filter((c) => c !== 'CNY').map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">期末即期汇率</label>
              <input
                type="number"
                step="0.0001"
                value={fxNewRate}
                onChange={(e) => setFxNewRate(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 font-mono text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">重估日期</label>
              <input
                type="date"
                value={fxDate}
                onChange={(e) => setFxDate(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs"
              />
            </div>
          </div>

          <input
            type="text"
            value={fxRemarks}
            onChange={(e) => setFxRemarks(e.target.value)}
            placeholder="调汇凭证备注（选填）"
            className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs"
          />

          {fxPreview && (
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs">
              <div className="flex items-center justify-between font-semibold text-slate-800">
                <span>试算明细（{fxPreview.details?.length || 0} 项外币余额）</span>
                <span
                  className={`font-mono tabular-nums ${
                    fxPreview.total_gain_loss_base >= 0 ? 'text-emerald-700' : 'text-rose-600'
                  }`}
                >
                  未实现汇兑损益合计：{formatMoney(fxPreview.total_gain_loss_base, 'CNY', { signed: true })}
                </span>
              </div>
              {fxPreview.details && fxPreview.details.length > 0 && (
                <div className="mt-2 max-h-44 space-y-1 overflow-y-auto">
                  {fxPreview.details.map((d, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between rounded bg-white px-2.5 py-1.5 text-[11px]"
                    >
                      <span>
                        {d.source_no} ({d.account_code} {d.account_name})
                      </span>
                      <span className="font-mono tabular-nums">
                        {formatMoney(d.foreign_balance, fxCurrency)} → 损益{' '}
                        <strong
                          className={d.gain_loss_base >= 0 ? 'text-emerald-700' : 'text-rose-600'}
                        >
                          {formatMoney(d.gain_loss_base, 'CNY', { signed: true })}
                        </strong>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </FinanceModal>
    </div>
  )
}

export default TreasuryPaymentsTab
