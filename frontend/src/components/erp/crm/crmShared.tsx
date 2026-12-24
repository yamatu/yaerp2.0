'use client'

import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Info,
  Lock,
  ShieldAlert,
  X,
} from 'lucide-react'
import { acquirePageScrollLock } from '@/lib/scrollLock'
import type {
  ErpBlanketOrderStatus,
  ErpCrmActivityStatus,
  ErpCrmActivityType,
  ErpCrmLeadStatus,
  ErpCrmOpportunityStatus,
  ErpCrmQualificationStatus,
} from '@/types/erpCrmBuying'

/* ============================================================================
 * Pure Idiomatic Chinese Label Maps & Constants
 * ========================================================================== */

export const LEAD_STATUS_MAP: Record<
  ErpCrmLeadStatus,
  { label: string; cls: string; dot: string }
> = {
  new: { label: '待跟进', cls: 'border-sky-200 bg-sky-50 text-sky-700', dot: 'bg-sky-500' },
  contacted: { label: '跟进中', cls: 'border-cyan-200 bg-cyan-50 text-cyan-700', dot: 'bg-cyan-500' },
  replied: { label: '已回复', cls: 'border-indigo-200 bg-indigo-50 text-indigo-700', dot: 'bg-indigo-500' },
  qualified: { label: '高意向', cls: 'border-amber-200 bg-amber-50 text-amber-700', dot: 'bg-amber-500' },
  opportunity: { label: '已转商机', cls: 'border-violet-200 bg-violet-50 text-violet-700', dot: 'bg-violet-500' },
  converted: { label: '已转客户', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700', dot: 'bg-emerald-500' },
  unqualified: { label: '暂不合格', cls: 'border-slate-200 bg-slate-100 text-slate-600', dot: 'bg-slate-400' },
  do_not_contact: { label: '无效 / 勿扰', cls: 'border-rose-200 bg-rose-50 text-rose-700', dot: 'bg-rose-500' },
}

export const QUALIFICATION_MAP: Record<
  ErpCrmQualificationStatus,
  { label: string; cls: string }
> = {
  unqualified: { label: '待评估', cls: 'bg-slate-100 text-slate-600' },
  in_process: { label: '评估中', cls: 'bg-amber-50 text-amber-700' },
  qualified: { label: '已合格', cls: 'bg-emerald-50 text-emerald-700' },
}

export const LEAD_SOURCE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'manual', label: '手工录入' },
  { value: 'website', label: '官网询盘' },
  { value: 'alibaba', label: '阿里国际站' },
  { value: 'whatsapp', label: 'WhatsApp 咨询' },
  { value: 'email', label: '企业邮箱开发' },
  { value: 'exhibition', label: '行业展会' },
  { value: 'referral', label: '老客户转介绍' },
  { value: 'social_media', label: '社媒 / LinkedIn' },
  { value: 'partner', label: '渠道伙伴引荐' },
  { value: 'other', label: '其他来源' },
]

export function getLeadSourceLabel(source?: string): string {
  if (!source) return '手工录入'
  return LEAD_SOURCE_OPTIONS.find((item) => item.value === source)?.label || source
}

export const OPP_STATUS_MAP: Record<
  ErpCrmOpportunityStatus,
  { label: string; cls: string }
> = {
  open: { label: '推进中', cls: 'border-sky-200 bg-sky-50 text-sky-700' },
  won: { label: '赢单成交', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  lost: { label: '丢单关闭', cls: 'border-rose-200 bg-rose-50 text-rose-700' },
  on_hold: { label: '暂缓跟进', cls: 'border-amber-200 bg-amber-50 text-amber-700' },
}

export const ACTIVITY_TYPE_MAP: Record<
  ErpCrmActivityType,
  { label: string; cls: string }
> = {
  followup: { label: '常规跟进', cls: 'bg-sky-50 text-sky-700' },
  call: { label: '电话沟通', cls: 'bg-indigo-50 text-indigo-700' },
  whatsapp: { label: 'WhatsApp', cls: 'bg-emerald-50 text-emerald-700' },
  email: { label: '邮件往来', cls: 'bg-blue-50 text-blue-700' },
  meeting: { label: '视频 / 现场会议', cls: 'bg-violet-50 text-violet-700' },
  appointment: { label: '看厂 / 拜访预约', cls: 'bg-amber-50 text-amber-700' },
  quote: { label: '报价沟通', cls: 'bg-teal-50 text-teal-700' },
  note: { label: '内部纪要', cls: 'bg-slate-100 text-slate-600' },
}

export const ACTIVITY_STATUS_MAP: Record<
  ErpCrmActivityStatus,
  { label: string; cls: string }
> = {
  planned: { label: '计划中', cls: 'border-amber-200 bg-amber-50 text-amber-700' },
  done: { label: '已完成', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  cancelled: { label: '已取消', cls: 'border-slate-200 bg-slate-100 text-slate-500' },
}

export const BLANKET_STATUS_MAP: Record<
  ErpBlanketOrderStatus,
  { label: string; cls: string }
> = {
  draft: { label: '草稿', cls: 'border-slate-200 bg-slate-100 text-slate-600' },
  active: { label: '执行中', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  completed: { label: '已履约完成', cls: 'border-sky-200 bg-sky-50 text-sky-700' },
  expired: { label: '已到期', cls: 'border-amber-200 bg-amber-50 text-amber-700' },
  cancelled: { label: '已终止', cls: 'border-rose-200 bg-rose-50 text-rose-700' },
}

export const PARTNER_TYPE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'agent', label: '销售代理 / 居间商' },
  { value: 'distributor', label: '区域经销商' },
  { value: 'reseller', label: '渠道分销商' },
  { value: 'affiliate', label: '海外推广伙伴' },
]

export function getPartnerTypeLabel(type?: string): string {
  return PARTNER_TYPE_OPTIONS.find((item) => item.value === type)?.label || type || '渠道伙伴'
}

export const LOST_REASON_PRESETS = [
  '价格竞争力不足',
  '交期无法满足要求',
  '客户预算取消或项目延期',
  '产品规格或认证不匹配',
  '付款条件 / 账期未达成一致',
  '客户选择原合作供应商',
  '响应不及时导致流失',
]

export const INCOTERM_OPTIONS = ['FOB', 'CIF', 'EXW', 'DDP', 'DAP', 'CFR', 'FCA']

/* ============================================================================
 * Formatters
 * ========================================================================== */

export function currencySymbol(currency = 'CNY'): string {
  switch ((currency || 'CNY').toUpperCase()) {
    case 'USD':
      return '$'
    case 'EUR':
      return '€'
    case 'GBP':
      return '£'
    case 'HKD':
      return 'HK$'
    case 'JPY':
      return '¥'
    default:
      return '¥'
  }
}

export function formatMoney(val: number | null | undefined, currency = 'CNY'): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '-'
  return `${currencySymbol(currency)}${Number(val).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

export function formatCompactCny(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '¥0'
  const num = Number(val)
  if (Math.abs(num) >= 10000) {
    return `¥${(num / 10000).toLocaleString('zh-CN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}万`
  }
  return `¥${num.toLocaleString('zh-CN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`
}

export function formatDurationSeconds(seconds?: number | null): string {
  if (seconds === null || seconds === undefined || seconds < 0) return '待首次响应'
  if (seconds < 60) return `${Math.round(seconds)} 秒`
  const mins = Math.floor(seconds / 60)
  if (mins < 60) return `${mins} 分钟`
  const hours = Math.floor(mins / 60)
  const remMins = mins % 60
  if (hours < 24) return remMins > 0 ? `${hours} 小时 ${remMins} 分` : `${hours} 小时`
  const days = Math.floor(hours / 24)
  const remHours = hours % 24
  return remHours > 0 ? `${days} 天 ${remHours} 小时` : `${days} 天`
}

export function formatMinutesText(minutes?: number | null): string {
  if (!minutes || minutes <= 0) return '暂无数据'
  return formatDurationSeconds(Math.round(minutes * 60))
}

export function formatDate(value?: string | null): string {
  if (!value) return '-'
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value
  return d.toLocaleDateString('zh-CN')
}

export function formatDateTime(value?: string | null): string {
  if (!value) return '-'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

export function toDateInput(value?: string | null): string {
  if (!value) return ''
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10)
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  return d.toISOString().slice(0, 10)
}

export function toDateTimeLocalInput(value?: string | null): string {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function fromDateTimeLocalInput(value?: string): string | null {
  if (!value || !value.trim()) return null
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return null
  return d.toISOString()
}

export function todayISODate(): string {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

export function addDaysISODate(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/* ============================================================================
 * Shared Input Classes & Modals / Drawers (z-[80] Drawer, z-[95] Modal)
 * ========================================================================== */

export const INPUT_CLS =
  'block h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/12 disabled:bg-slate-50 disabled:text-slate-400 md:h-9 md:text-xs'

export const TEXTAREA_CLS =
  'block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/12 disabled:bg-slate-50 disabled:text-slate-400 md:text-xs'

export interface ToastNotice {
  tone: 'success' | 'error' | 'warning' | 'info'
  message: string
}

export function InlineToast({
  toast,
  onClose,
}: {
  toast: ToastNotice | null
  onClose: () => void
}) {
  if (!toast) return null
  const styles = {
    success: { box: 'border-emerald-200 bg-emerald-50 text-emerald-900', Icon: CheckCircle2, iconCls: 'text-emerald-600' },
    error: { box: 'border-rose-200 bg-rose-50 text-rose-900', Icon: AlertCircle, iconCls: 'text-rose-600' },
    warning: { box: 'border-amber-200 bg-amber-50 text-amber-900', Icon: AlertTriangle, iconCls: 'text-amber-600' },
    info: { box: 'border-sky-200 bg-sky-50 text-sky-900', Icon: Info, iconCls: 'text-sky-600' },
  }[toast.tone]
  const Icon = styles.Icon
  return (
    <div
      role={toast.tone === 'error' ? 'alert' : 'status'}
      className={`flex items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs shadow-2xs ${styles.box}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Icon className={`h-4 w-4 shrink-0 ${styles.iconCls}`} />
        <span className="leading-5">{toast.message}</span>
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label="关闭提示"
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md opacity-70 hover:bg-black/5 hover:opacity-100"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}

export function ReadOnlyBanner({ visible }: { visible: boolean }) {
  if (!visible) return null
  return (
    <div className="flex items-center gap-2 rounded-xl border border-amber-200/80 bg-amber-50/80 px-3.5 py-2 text-xs text-amber-900">
      <Lock className="h-3.5 w-3.5 shrink-0 text-amber-600" />
      <span>当前处于只读附着视角或仅具备查看权限，所有新建、修改、阶段推进与状态变更操作已自动锁定。</span>
    </div>
  )
}

export function AccessDeniedCard({
  title = '无权访问该业务模块',
  description = '当前账号岗位未开通此模块访问权限（例如纯采购岗不可查看客户关系与销售商机，纯销售岗不可查看采购成本与供应商档案）。如需开通，请联系管理员前往「权限管理 → 企业 ERP 权限」配置。',
}: {
  title?: string
  description?: string
}) {
  return (
    <div className="mx-auto my-8 max-w-lg rounded-2xl border border-slate-200/90 bg-white p-6 text-center shadow-xs">
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
        <ShieldAlert className="h-6 w-6" />
      </span>
      <h2 className="mt-3 text-base font-semibold text-slate-900">{title}</h2>
      <p className="mt-1.5 text-xs leading-6 text-slate-500">{description}</p>
    </div>
  )
}

export function SlideDrawer({
  open,
  onClose,
  title,
  subtitle,
  headerBadge,
  headerActions,
  widthClass = 'max-w-3xl',
  children,
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  subtitle?: ReactNode
  headerBadge?: ReactNode
  headerActions?: ReactNode
  widthClass?: string
  children: ReactNode
}) {
  useEffect(() => {
    if (!open) return
    const release = acquirePageScrollLock()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      release()
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose, open])

  if (!open || typeof window === 'undefined') return null

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex justify-end bg-slate-950/40 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className={`flex h-full w-full flex-col bg-[#F8F9FB] shadow-2xl ${widthClass}`}
      >
        <header className="flex shrink-0 flex-wrap items-start justify-between gap-2.5 border-b border-slate-200 bg-white px-4 py-3.5 md:px-6">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-base font-bold text-slate-900">{title}</h2>
              {headerBadge}
            </div>
            {subtitle && <div className="mt-0.5 text-xs text-slate-500">{subtitle}</div>}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {headerActions}
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭抽屉"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>
        <div className="app-scroll min-h-0 flex-1 space-y-4 overflow-y-auto p-4 md:p-6">
          {children}
        </div>
      </div>
    </div>,
    window.document.body,
  )
}

export function DialogModal({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-2xl',
  footer,
  children,
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  subtitle?: ReactNode
  maxWidthClass?: string
  footer?: ReactNode
  children: ReactNode
}) {
  useEffect(() => {
    if (!open) return
    const release = acquirePageScrollLock()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      release()
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose, open])

  if (!open || typeof window === 'undefined') return null

  return createPortal(
    <div
      className="fixed inset-0 z-[95] flex items-end justify-center bg-slate-950/50 p-0 backdrop-blur-[1px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className={`flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-2xl sm:rounded-2xl ${maxWidthClass}`}
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-slate-900">{title}</h3>
            {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭弹窗"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </header>
        <div className="app-scroll min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && (
          <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-3">
            {footer}
          </footer>
        )}
      </div>
    </div>,
    window.document.body,
  )
}

export function PaginationBar({
  page,
  size,
  total,
  onPageChange,
}: {
  page: number
  size: number
  total: number
  onPageChange: (nextPage: number) => void
}) {
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, size)))
  if (total <= size && page <= 1) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-white px-4 py-2.5 text-xs text-slate-500">
      <span className="tabular-nums">
        共 <strong className="font-semibold text-slate-800">{total}</strong> 条 · 第 {page} / {totalPages} 页
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          上一页
        </button>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
        >
          下一页
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  )
}
