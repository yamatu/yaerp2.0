'use client'

import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Inbox,
  Loader2,
  X,
} from 'lucide-react'
import { acquirePageScrollLock } from '@/lib/scrollLock'

export const OPS_INPUT_CLASS =
  'block h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/12 disabled:bg-slate-50 disabled:text-slate-400 md:h-9 md:text-xs'

export const OPS_SELECT_CLASS =
  'block h-10 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm text-slate-800 outline-none transition focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/12 disabled:bg-slate-50 disabled:text-slate-400 md:h-9 md:text-xs'

export const OPS_TEXTAREA_CLASS =
  'block w-full resize-y rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/12 disabled:bg-slate-50 disabled:text-slate-400 md:text-xs'

export const OPS_PRIMARY_BTN =
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254566] disabled:cursor-not-allowed disabled:opacity-50'

export const OPS_SECONDARY_BTN =
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50'

export const OPS_DANGER_BTN =
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50'

export function formatMoney(amount: number | null | undefined, currency = 'CNY'): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return '-'
  const symbol = currency === 'USD' ? '$' : currency === 'EUR' ? '€' : '¥'
  return `${symbol}${amount.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

export function formatNumber(val: number | null | undefined, decimals = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '-'
  return val.toLocaleString('zh-CN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  })
}

export function formatDateShort(value?: string | null): string {
  if (!value) return '-'
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function formatDateTimeShort(value?: string | null): string {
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

export function todayISO(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function currentMonthISO(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  return `${y}-${m}`
}

export interface OpsBannerMessage {
  tone: 'success' | 'error' | 'info'
  text: string
}

export function OpsNoticeBanner({
  banner,
  onClose,
}: {
  banner: OpsBannerMessage | null
  onClose?: () => void
}) {
  if (!banner) return null
  const toneClass =
    banner.tone === 'success'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
      : banner.tone === 'error'
        ? 'border-rose-200 bg-rose-50 text-rose-800'
        : 'border-sky-200 bg-sky-50 text-[#224264]'
  const Icon = banner.tone === 'success' ? CheckCircle2 : AlertCircle
  return (
    <div
      className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${toneClass}`}
      role="status"
    >
      <span className="flex min-w-0 items-center gap-2">
        <Icon className="h-4 w-4 shrink-0" />
        <span className="break-words">{banner.text}</span>
      </span>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭提示"
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded hover:bg-black/5"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  )
}

export function OpsReadOnlyBanner({ show }: { show: boolean }) {
  if (!show) return null
  return (
    <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2 text-xs text-amber-900">
      <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
      <span>当前处于只读附着视角，仅可浏览数据，所有新建、编辑与状态变更操作已自动禁用。</span>
    </div>
  )
}

export function OpsField({
  label,
  required,
  hint,
  className = '',
  children,
}: {
  label: string
  required?: boolean
  hint?: string
  className?: string
  children: ReactNode
}) {
  return (
    <label className={`block min-w-0 ${className}`}>
      <span className="mb-1 flex items-center justify-between gap-2 text-xs font-medium text-slate-600">
        <span>
          {label}
          {required ? (
            <span className="ml-0.5 text-rose-500">*</span>
          ) : (
            <span className="ml-1 text-[11px] font-normal text-slate-400">选填</span>
          )}
        </span>
        {hint && <span className="truncate text-[11px] font-normal text-slate-400">{hint}</span>}
      </span>
      {children}
    </label>
  )
}

export function OpsProgressBar({
  percent,
  size = 'sm',
  showLabel = true,
  tone,
}: {
  percent: number
  size?: 'xs' | 'sm'
  showLabel?: boolean
  tone?: 'brand' | 'emerald' | 'amber' | 'rose'
}) {
  const safe = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0))
  const barColor =
    tone === 'emerald' || (!tone && safe >= 100)
      ? 'bg-emerald-500'
      : tone === 'amber'
        ? 'bg-amber-500'
        : tone === 'rose'
          ? 'bg-rose-500'
          : 'bg-[#2F567E]'
  return (
    <div className="flex items-center gap-2">
      <div
        className={`flex-1 overflow-hidden rounded-full bg-slate-100 ${
          size === 'xs' ? 'h-1.5 min-w-12' : 'h-2 min-w-16'
        }`}
      >
        <div
          className={`h-full rounded-full transition-all ${barColor}`}
          style={{ width: `${safe}%` }}
        />
      </div>
      {showLabel && (
        <span className="w-10 shrink-0 text-right text-[11px] font-semibold tabular-nums text-slate-600">
          {Math.round(safe)}%
        </span>
      )}
    </div>
  )
}

export function OpsEmptyState({
  title = '暂无数据',
  description,
  action,
}: {
  title?: string
  description?: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-white px-4 py-12 text-center">
      <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 text-slate-400">
        <Inbox className="h-5 w-5" />
      </span>
      <p className="mt-3 text-sm font-semibold text-slate-700">{title}</p>
      {description && <p className="mt-1 max-w-md text-xs text-slate-400">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function OpsLoadingState({ label = '正在加载数据...' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200/80 bg-white py-14 text-xs text-slate-500">
      <Loader2 className="h-4 w-4 animate-spin text-[#2F567E]" />
      <span>{label}</span>
    </div>
  )
}

/**
 * Standard Slide-Over Detail Drawer (z-[80], safe-area aware, zero mobile overflow).
 */
export function OpsDrawer({
  open,
  onClose,
  title,
  subtitle,
  badge,
  headerActions,
  onPrev,
  onNext,
  hasPrev,
  hasNext,
  widthClass = 'max-w-3xl',
  children,
}: {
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
      className="fixed inset-0 z-[80] flex justify-end bg-slate-950/45 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className={`flex h-full w-full flex-col bg-[#F8F9FB] shadow-2xl ${widthClass}`}
      >
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3 md:px-5">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {(onPrev || onNext) && (
              <div className="hidden items-center overflow-hidden rounded-lg border border-slate-200 sm:inline-flex">
                <button
                  type="button"
                  disabled={!hasPrev}
                  onClick={onPrev}
                  aria-label="上一条"
                  className="inline-flex h-7 w-7 items-center justify-center text-slate-500 hover:bg-slate-50 disabled:opacity-35"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={!hasNext}
                  onClick={onNext}
                  aria-label="下一条"
                  className="inline-flex h-7 w-7 items-center justify-center border-l border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-35"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-sm font-semibold text-slate-900 md:text-base">
                  {title}
                </h2>
                {badge}
              </div>
              {subtitle && <p className="truncate text-xs text-slate-500">{subtitle}</p>}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {headerActions}
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭抽屉"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>
        <div className="app-scroll min-h-0 flex-1 overflow-y-auto p-4 md:p-5">{children}</div>
      </div>
    </div>,
    document.body,
  )
}

/**
 * Standard Modal Dialog (z-[95], centered, mobile bottom-sheet friendly).
 */
export function OpsModal({
  open,
  onClose,
  title,
  subtitle,
  widthClass = 'max-w-xl',
  footer,
  children,
}: {
  open: boolean
  onClose: () => void
  title: string
  subtitle?: string
  widthClass?: string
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
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className={`flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-2xl sm:rounded-2xl ${widthClass}`}
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-slate-900">{title}</h3>
            {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭弹窗"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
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
    document.body,
  )
}
