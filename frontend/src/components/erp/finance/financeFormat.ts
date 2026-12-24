import type { ErpAccount, ErpBankTransactionInput } from '@/types/erpFinance'

export const CURRENCY_SYMBOLS: Record<string, string> = {
  CNY: '¥',
  RMB: '¥',
  USD: '$',
  EUR: '€',
  GBP: '£',
  HKD: 'HK$',
  JPY: '¥',
  AUD: 'A$',
  CAD: 'C$',
  SGD: 'S$',
}

export const COMMON_CURRENCIES = ['CNY', 'USD', 'EUR', 'HKD', 'GBP', 'JPY', 'AUD', 'SGD']

export function getCurrencySymbol(currency?: string): string {
  const code = (currency || 'CNY').trim().toUpperCase()
  return CURRENCY_SYMBOLS[code] || `${code} `
}

export function formatMoney(
  amount: number | null | undefined,
  currency = 'CNY',
  options?: { signed?: boolean; compact?: boolean },
): string {
  const value = Number(amount ?? 0)
  if (!Number.isFinite(value)) return `${getCurrencySymbol(currency)}0.00`
  const sign = value < 0 ? '-' : options?.signed && value > 0 ? '+' : ''
  const abs = Math.abs(value)
  const sym = getCurrencySymbol(currency)
  if (options?.compact && abs >= 100000000) {
    return `${sign}${sym}${(abs / 100000000).toFixed(2)}亿`
  }
  if (options?.compact && abs >= 10000) {
    return `${sign}${sym}${(abs / 10000).toFixed(2)}万`
  }
  return `${sign}${sym}${abs.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

export function formatNumber(value: number | null | undefined, digits = 2): string {
  const num = Number(value ?? 0)
  if (!Number.isFinite(num)) return '0.00'
  return num.toLocaleString('zh-CN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

export function formatPercent(value: number | null | undefined, digits = 1): string {
  const num = Number(value ?? 0)
  if (!Number.isFinite(num)) return '0.0%'
  return `${num.toFixed(digits)}%`
}

export function todayISO(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function addDaysISO(baseDate: string, days: number): string {
  const parsed = baseDate ? new Date(`${baseDate}T00:00:00`) : new Date()
  if (Number.isNaN(parsed.getTime())) return todayISO()
  parsed.setDate(parsed.getDate() + days)
  const y = parsed.getFullYear()
  const m = String(parsed.getMonth() + 1).padStart(2, '0')
  const d = String(parsed.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function getPeriodDateRange(preset: 'month' | 'quarter' | 'year' | 'last_month'): {
  startDate: string
  endDate: string
} {
  const now = new Date()
  const y = now.getFullYear()
  const m = now.getMonth() // 0-indexed
  const fmt = (dt: Date) => {
    const yy = dt.getFullYear()
    const mm = String(dt.getMonth() + 1).padStart(2, '0')
    const dd = String(dt.getDate()).padStart(2, '0')
    return `${yy}-${mm}-${dd}`
  }
  if (preset === 'month') {
    return {
      startDate: fmt(new Date(y, m, 1)),
      endDate: fmt(new Date(y, m + 1, 0)),
    }
  }
  if (preset === 'last_month') {
    return {
      startDate: fmt(new Date(y, m - 1, 1)),
      endDate: fmt(new Date(y, m, 0)),
    }
  }
  if (preset === 'quarter') {
    const qStart = Math.floor(m / 3) * 3
    return {
      startDate: fmt(new Date(y, qStart, 1)),
      endDate: fmt(new Date(y, qStart + 3, 0)),
    }
  }
  return {
    startDate: `${y}-01-01`,
    endDate: `${y}-12-31`,
  }
}

export function formatDateShort(value?: string | null): string {
  if (!value) return '-'
  return value.length >= 10 ? value.slice(0, 10) : value
}

export function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100
}

export function round4(n: number): number {
  return Math.round((Number(n) || 0) * 10000) / 10000
}

/**
 * Real-time Realized FX Gain/Loss calculation aligned 100% with Go backend:
 * - Receive (AR): allocated_amount * (payment_rate - invoice_rate)
 *   Positive = FX gain (汇兑收益), Negative = FX loss (汇兑损失)
 * - Pay (AP): allocated_amount * (bill_rate - payment_rate)
 *   Positive = FX gain (汇率下跌少付本位币), Negative = FX loss
 */
export function calcRealizedFxGainLossBase(params: {
  paymentType: 'receive' | 'pay' | string
  allocatedAmount: number
  paymentRate: number
  voucherRate: number
}): number {
  const amt = Number(params.allocatedAmount) || 0
  const payRate = Number(params.paymentRate) || 1
  const vRate = Number(params.voucherRate) || 1
  if (amt <= 0 || Math.abs(payRate - vRate) < 1e-9) return 0
  if (params.paymentType === 'receive') {
    return round4(amt * (payRate - vRate))
  }
  if (params.paymentType === 'pay') {
    return round4(amt * (vRate - payRate))
  }
  return 0
}

export const FINANCE_STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  unpaid: '未结清',
  partial: '部分核销',
  paid: '已结清',
  overdue: '已逾期',
  on_hold: '暂扣付款',
  returned: '已红冲退货',
  cancelled: '已取消',
  submitted: '已过账',
  posted: '已过账',
  reversed: '已红冲',
  pending_approval: '审批中',
  approved: '待打款',
  rejected: '已驳回',
  open: '催款中',
  resolved: '已结清',
  unreconciled: '待对账',
  matched: '已勾稽',
  ignored: '已忽略',
}

export function financeStatusBadgeStatus(status: string): string {
  switch (status) {
    case 'partial':
      return 'partially_paid'
    case 'posted':
      return 'submitted'
    case 'returned':
      return 'reversed'
    case 'matched':
      return 'completed'
    case 'unreconciled':
      return 'pending'
    case 'ignored':
      return 'closed'
    default:
      return status
  }
}

export const ROOT_TYPE_META: Record<
  string,
  { label: string; reportType: 'balance_sheet' | 'profit_loss'; badgeClass: string }
> = {
  asset: { label: '资产类', reportType: 'balance_sheet', badgeClass: 'bg-sky-50 text-sky-700 border-sky-200/80' },
  liability: { label: '负债类', reportType: 'balance_sheet', badgeClass: 'bg-amber-50 text-amber-700 border-amber-200/80' },
  equity: { label: '所有者权益', reportType: 'balance_sheet', badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200/80' },
  income: { label: '收入类', reportType: 'profit_loss', badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/80' },
  expense: { label: '成本与费用', reportType: 'profit_loss', badgeClass: 'bg-rose-50 text-rose-700 border-rose-200/80' },
}

export const BANK_ACCOUNT_TYPE_LABELS: Record<string, string> = {
  bank: '银行对公户',
  cash: '现金账户',
  paypal: 'PayPal 账户',
  alipay: '支付宝',
  wechat: '微信支付',
  other: '其他资金户',
}

export const PAYMENT_TYPE_LABELS: Record<string, string> = {
  receive: '收款核销',
  pay: '付款核销',
  internal_transfer: '内部换汇调拨',
}

export const VOUCHER_TYPE_LABELS: Record<string, string> = {
  manual: '手工凭证',
  ar_invoice: '应收发票自动凭证',
  ap_bill: '应付账单自动凭证',
  payment: '收付款核销凭证',
  expense_claim: '费用报销凭证',
  depreciation: '固定资产折旧凭证',
  fx_revaluation: '期末调汇凭证',
  stock_cogs: '库存成本结转凭证',
  closing: '期末结转凭证',
  reversal: '红字冲销凭证',
}

export const EXPENSE_CATEGORIES = [
  { label: '差旅交通费', accountCode: '660202' },
  { label: '业务招待费', accountCode: '660202' },
  { label: '办公与耗材费', accountCode: '660201' },
  { label: '房租水电物业', accountCode: '660201' },
  { label: '平台推广与营销', accountCode: '660101' },
  { label: '样品与快递费', accountCode: '6402' },
  { label: '银行与平台手续费', accountCode: '660301' },
  { label: '其他经营费用', accountCode: '660201' },
]

export const BUDGET_ACTION_META: Record<string, { label: string; className: string }> = {
  stop: { label: '超支阻断', className: 'bg-rose-50 text-rose-700 border-rose-200/80' },
  warn: { label: '超支预警', className: 'bg-amber-50 text-amber-700 border-amber-200/80' },
  ignore: { label: '仅记录', className: 'bg-slate-100 text-slate-600 border-slate-200/80' },
}

export function flattenAccounts(accounts: ErpAccount[]): ErpAccount[] {
  const out: ErpAccount[] = []
  const seen = new Set<number>()
  const walk = (list: ErpAccount[]) => {
    for (const acc of list) {
      if (!seen.has(acc.id)) {
        seen.add(acc.id)
        out.push(acc)
      }
      if (Array.isArray(acc.children) && acc.children.length > 0) {
        walk(acc.children)
      }
    }
  }
  walk(accounts)
  return out
}

export function buildAccountTree(flat: ErpAccount[]): ErpAccount[] {
  if (!flat.length) return []
  // If already tree-shaped (has children populated), return as-is
  if (flat.some((a) => Array.isArray(a.children) && a.children.length > 0)) {
    return flat
  }
  const map = new Map<number, ErpAccount>()
  for (const a of flat) {
    map.set(a.id, { ...a, children: [] })
  }
  const roots: ErpAccount[] = []
  for (const node of map.values()) {
    if (node.parent_id && map.has(node.parent_id)) {
      map.get(node.parent_id)!.children!.push(node)
    } else {
      roots.push(node)
    }
  }
  return roots
}

/**
 * Parses pasted or uploaded CSV/TSV bank statement lines into ErpBankTransactionInput[].
 * Expected columns: 日期(YYYY-MM-DD), 方向(收入/支出/in/out), 金额, 交易对手, 参考号/流水号, 摘要
 */
export function parseBankStatementCsv(
  rawText: string,
  bankAccountId: number,
  currency: string,
): { rows: ErpBankTransactionInput[]; errors: string[] } {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  const rows: ErpBankTransactionInput[] = []
  const errors: string[] = []

  lines.forEach((line, idx) => {
    // Skip header row
    if (idx === 0 && /日期|date|金额|amount|方向/i.test(line)) {
      return
    }
    const sep = line.includes('\t') ? '\t' : ','
    const parts = line.split(sep).map((s) => s.trim().replace(/^"|"$/g, ''))
    if (parts.length < 3) {
      errors.push(`第 ${idx + 1} 行列数不足（至少需：日期,方向,金额）`)
      return
    }
    const txDate = /^\d{4}-\d{2}-\d{2}$/.test(parts[0]) ? parts[0] : todayISO()
    const rawDir = (parts[1] || '').toLowerCase()
    let direction: 'in' | 'out' = 'in'
    if (['out', '支出', '付款', '借', '转出', '-'].some((k) => rawDir.includes(k))) {
      direction = 'out'
    }
    const amtNum = Number((parts[2] || '').replace(/[,¥$€£\s]/g, ''))
    if (!Number.isFinite(amtNum) || amtNum === 0) {
      errors.push(`第 ${idx + 1} 行金额无效：${parts[2]}`)
      return
    }
    if (amtNum < 0) direction = 'out'
    rows.push({
      bank_account_id: bankAccountId,
      tx_date: txDate,
      direction,
      amount: Math.abs(amtNum),
      currency,
      counterparty: parts[3] || '',
      reference_no: parts[4] || '',
      description: parts[5] || '',
    })
  })

  return { rows, errors }
}

export function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const escapeCell = (v: string | number) => {
    const str = String(v ?? '')
    if (/[",\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`
    return str
  }
  const csv = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n')
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}
