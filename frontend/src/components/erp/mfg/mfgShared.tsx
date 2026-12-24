'use client'

import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Lock,
  X,
} from 'lucide-react'
import { acquirePageScrollLock } from '@/lib/scrollLock'

/* -------------------------------------------------------------------------- */
/* Design Tokens (YaERP 2.0 #2F567E / #F8F9FB Business System)                */
/* -------------------------------------------------------------------------- */

export const INPUT_CLS =
  'block h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/12 disabled:bg-slate-50 disabled:text-slate-400 md:h-9 md:text-xs'

export const SELECT_CLS =
  'block h-10 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm text-slate-800 outline-none transition focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/12 disabled:bg-slate-50 disabled:text-slate-400 md:h-9 md:text-xs'

export const TEXTAREA_CLS =
  'block w-full resize-y rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/12 disabled:bg-slate-50 disabled:text-slate-400 md:text-xs'

export const LABEL_CLS = 'mb-1 block text-xs font-medium text-slate-600'

export const BTN_PRIMARY =
  'inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254566] disabled:cursor-not-allowed disabled:opacity-50'

export const BTN_SECONDARY =
  'inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50'

export const BTN_EMERALD =
  'inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50'

export const BTN_AMBER =
  'inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-amber-600 px-3.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50'

export const BTN_DANGER =
  'inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50'

/* -------------------------------------------------------------------------- */
/* Formatters & Labels                                                        */
/* -------------------------------------------------------------------------- */

export function fmtNum(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '-'
  const isInt = Math.abs(val - Math.round(val)) < 1e-6
  return val.toLocaleString('zh-CN', {
    minimumFractionDigits: isInt ? 0 : Math.min(2, digits),
    maximumFractionDigits: digits,
  })
}

export function fmtMoney(val: number | null | undefined, currency = 'CNY'): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '-'
  const sym = currency === 'USD' ? '$' : currency === 'EUR' ? '€' : '¥'
  return `${sym}${val.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

export function fmtPct(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '0.0%'
  return `${val.toFixed(1)}%`
}

export function fmtDate(value?: string | null): string {
  if (!value) return '-'
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value
  return d.toISOString().slice(0, 10)
}

export function fmtDateTime(value?: string | null): string {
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

export function fmtMins(mins?: number | null): string {
  if (!mins || mins <= 0) return '0 分钟'
  if (mins < 60) return `${fmtNum(mins, 1)} 分钟`
  const h = Math.floor(mins / 60)
  const m = Math.round(mins % 60)
  return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`
}

export function todayIsoDate(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export const BOM_STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  submitted: '已提交生效',
  obsolete: '已停用',
}

export const BOM_COST_SOURCE_LABELS: Record<string, string> = {
  valuation: '库存移动加权价',
  last_purchase: '最近采购价',
  manual: '手工指定单价',
}

export const WO_STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  not_started: '待开工',
  in_process: '生产中',
  completed: '已完工',
  stopped: '已暂停',
  cancelled: '已取消',
}

export const JOB_CARD_STATUS_LABELS: Record<string, string> = {
  open: '待开工',
  in_progress: '计时中',
  paused: '已暂停',
  completed: '已完工',
  cancelled: '已取消',
}

export const PLAN_STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  computed: '已核算缺口',
  generated: '已下发单据',
  completed: '已完成',
  cancelled: '已取消',
}

export const WORKSTATION_STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  active: { label: '运行中', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  idle: { label: '空闲待命', cls: 'border-sky-200 bg-sky-50 text-sky-700' },
  maintenance: { label: '检修保养', cls: 'border-amber-200 bg-amber-50 text-amber-700' },
  disabled: { label: '已停用', cls: 'border-slate-200 bg-slate-100 text-slate-500' },
}

export const SUBCONTRACT_STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  open: '待发料',
  submitted: '已下达',
  materials_issued: '已发料委外',
  partially_received: '部分入库',
  completed: '已完工入库',
  cancelled: '已取消',
}

/* -------------------------------------------------------------------------- */
/* Shared Visual Primitives                                                   */
/* -------------------------------------------------------------------------- */

export function CostAmount({
  value,
  canViewCost,
  costHidden,
  currency = 'CNY',
  className = '',
}: {
  value: number | null | undefined
  canViewCost: boolean
  costHidden?: boolean
  currency?: string
  className?: string
}) {
  if (!canViewCost || costHidden) {
    return (
      <span
        title="当前岗位未授权查看成本"
        className={`inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-400 ${className}`}
      >
        <Lock className="h-2.5 w-2.5" />
        已脱敏
      </span>
    )
  }
  return <span className={`font-mono tabular-nums ${className}`}>{fmtMoney(value, currency)}</span>
}

export function ProgressBar({
  percent,
  label,
  tone = 'brand',
}: {
  percent: number
  label?: string
  tone?: 'brand' | 'emerald' | 'amber' | 'rose'
}) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0))
  const barCls =
    tone === 'emerald' || clamped >= 100
      ? 'bg-emerald-500'
      : tone === 'amber'
        ? 'bg-amber-500'
        : tone === 'rose'
          ? 'bg-rose-500'
          : 'bg-[#2F567E]'

  return (
    <div className="min-w-[88px]">
      <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
        <span className="truncate text-slate-500">{label || '进度'}</span>
        <span className="font-semibold text-slate-700">{clamped.toFixed(0)}%</span>
      </div>
      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
        <div
          className={`h-full rounded-full transition-all duration-300 ${barCls}`}
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  )
}

export function InlineBanner({
  tone,
  message,
  onClose,
}: {
  tone: 'error' | 'success' | 'info'
  message: string
  onClose?: () => void
}) {
  if (!message) return null
  const cls =
    tone === 'error'
      ? 'border-rose-200 bg-rose-50 text-rose-800'
      : tone === 'success'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
        : 'border-sky-200 bg-sky-50 text-[#224264]'
  const Icon = tone === 'success' ? CheckCircle2 : AlertCircle
  return (
    <div className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${cls}`}>
      <span className="flex min-w-0 items-center gap-2">
        <Icon className="h-4 w-4 shrink-0" />
        <span className="break-words">{message}</span>
      </span>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded hover:bg-black/5"
          aria-label="关闭提示"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  )
}

export function EmptyBox({
  title,
  description,
  action,
}: {
  title: string
  description?: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-white px-4 py-12 text-center">
      <div className="text-sm font-semibold text-slate-800">{title}</div>
      {description && <p className="mt-1 max-w-md text-xs leading-5 text-slate-500">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Slide-Over Detail Drawer (z-[80])                                          */
/* -------------------------------------------------------------------------- */

export interface SlideDrawerProps {
  open: boolean
  onClose: () => void
  title: string
  subtitle?: string
  badge?: ReactNode
  headerActions?: ReactNode
  onPrev?: () => void
  onNext?: () => void
  hasPrev?: boolean
  hasNext?: boolean
  widthClass?: string
  children: ReactNode
}

export function SlideDrawer({
  open,
  onClose,
  title,
  subtitle,
  badge,
  headerActions,
  onPrev,
  onNext,
  hasPrev = false,
  hasNext = false,
  widthClass = 'max-w-4xl',
  children,
}: SlideDrawerProps) {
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
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`flex h-full w-full flex-col bg-[#F8F9FB] shadow-2xl ${widthClass}`}
      >
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2">
            {(onPrev || onNext) && (
              <div className="hidden items-center overflow-hidden rounded-lg border border-slate-200 sm:inline-flex">
                <button
                  type="button"
                  disabled={!hasPrev}
                  onClick={onPrev}
                  aria-label="上一条"
                  className="inline-flex h-8 w-7 items-center justify-center text-slate-600 hover:bg-slate-50 disabled:opacity-35"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={!hasNext}
                  onClick={onNext}
                  aria-label="下一条"
                  className="inline-flex h-8 w-7 items-center justify-center border-l border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-35"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-sm font-bold text-slate-900 sm:text-base">{title}</h2>
                {badge}
              </div>
              {subtitle && <p className="truncate text-xs text-slate-500">{subtitle}</p>}
            </div>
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

        <div className="app-scroll min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">{children}</div>
      </div>
    </div>,
    window.document.body,
  )
}

/* -------------------------------------------------------------------------- */
/* Modal Dialog (z-[95])                                                      */
/* -------------------------------------------------------------------------- */

export interface FormModalProps {
  open: boolean
  onClose: () => void
  title: string
  subtitle?: string
  size?: 'sm' | 'md' | 'lg' | 'xl'
  footer?: ReactNode
  children: ReactNode
}

const MODAL_SIZE: Record<NonNullable<FormModalProps['size']>, string> = {
  sm: 'max-w-md',
  md: 'max-w-xl',
  lg: 'max-w-3xl',
  xl: 'max-w-5xl',
}

export function FormModal({
  open,
  onClose,
  title,
  subtitle,
  size = 'lg',
  footer,
  children,
}: FormModalProps) {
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
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl sm:border sm:border-slate-200 ${MODAL_SIZE[size]}`}
      >
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-bold text-slate-900 sm:text-base">{title}</h3>
            {subtitle && <p className="mt-0.5 truncate text-xs text-slate-500">{subtitle}</p>}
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

        <div className="app-scroll min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">{children}</div>

        {footer && (
          <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50/70 px-4 py-3 sm:px-5">
            {footer}
          </footer>
        )}
      </div>
    </div>,
    window.document.body,
  )
}
