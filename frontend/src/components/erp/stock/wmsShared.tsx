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
  Loader2,
  PackageOpen,
  X,
} from 'lucide-react'
import { usePlatform } from '@/components/platform'
import { isReadOnlyImpersonation } from '@/lib/auth'
import { acquirePageScrollLock } from '@/lib/scrollLock'
import type {
  ErpItemGroup,
  ErpWarehouse,
  WmsLandedCostBasis,
  WmsLandedCostChargeType,
  WmsReconciliationPurpose,
  WmsStockEntryPurpose,
  WmsValuationMethod,
  WmsWarehouseType,
} from '@/types/erpWms'

/* ============================================================================
 * Pure Idiomatic Chinese Label Dictionaries
 * ============================================================================ */

export const VALUATION_METHOD_LABELS: Record<WmsValuationMethod, string> = {
  moving_average: '移动加权平均',
  fifo: '先进先出 (FIFO)',
  standard: '标准成本法',
}

export const WAREHOUSE_TYPE_META: Record<
  WmsWarehouseType,
  { label: string; badgeClass: string }
> = {
  standard: { label: '标准主仓', badgeClass: 'border-sky-200 bg-sky-50 text-sky-700' },
  transit: { label: '在途仓', badgeClass: 'border-amber-200 bg-amber-50 text-amber-700' },
  rejected: { label: '拒收不良仓', badgeClass: 'border-rose-200 bg-rose-50 text-rose-700' },
  overseas: { label: '海外仓', badgeClass: 'border-indigo-200 bg-indigo-50 text-indigo-700' },
  subcontractor: { label: '委外虚拟仓', badgeClass: 'border-violet-200 bg-violet-50 text-violet-700' },
}

export const STOCK_ENTRY_PURPOSE_META: Record<
  WmsStockEntryPurpose,
  { label: string; short: string; toneClass: string; needsFrom: boolean; needsTo: boolean }
> = {
  material_receipt: {
    label: '其他入库',
    short: '入库',
    toneClass: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    needsFrom: false,
    needsTo: true,
  },
  material_issue: {
    label: '其他出库',
    short: '出库',
    toneClass: 'border-rose-200 bg-rose-50 text-rose-700',
    needsFrom: true,
    needsTo: false,
  },
  material_transfer: {
    label: '仓库调拨',
    short: '调拨',
    toneClass: 'border-sky-200 bg-sky-50 text-sky-700',
    needsFrom: true,
    needsTo: true,
  },
  in_transit_transfer: {
    label: '在途两步调拨',
    short: '在途调拨',
    toneClass: 'border-amber-200 bg-amber-50 text-amber-700',
    needsFrom: true,
    needsTo: true,
  },
  repack: {
    label: '组装 / 拆包',
    short: '组装拆包',
    toneClass: 'border-violet-200 bg-violet-50 text-violet-700',
    needsFrom: true,
    needsTo: true,
  },
  mfg_issue: {
    label: '生产领料',
    short: '生产领料',
    toneClass: 'border-indigo-200 bg-indigo-50 text-indigo-700',
    needsFrom: true,
    needsTo: true,
  },
  mfg_receipt: {
    label: '完工入库',
    short: '完工入库',
    toneClass: 'border-teal-200 bg-teal-50 text-teal-700',
    needsFrom: false,
    needsTo: true,
  },
  send_to_subcontractor: {
    label: '委外发料',
    short: '委外发料',
    toneClass: 'border-cyan-200 bg-cyan-50 text-cyan-700',
    needsFrom: true,
    needsTo: true,
  },
}

export const VOUCHER_TYPE_LABELS: Record<string, string> = {
  stock_entry: '出入库调拨单',
  purchase_receipt: '采购入库单',
  delivery_note: '销售出库单',
  stock_reconciliation: '库存盘点单',
  landed_cost_voucher: '到岸成本分摊单',
  work_order: '生产工单',
  subcontract_receipt: '委外入库单',
  warranty_rma: '售后退换货 (RMA)',
}

export const RECONCILIATION_PURPOSE_LABELS: Record<WmsReconciliationPurpose, string> = {
  stock_reconciliation: '日常盘点调账',
  opening_stock: '期初库存建账',
}

export const LANDED_COST_BASIS_LABELS: Record<WmsLandedCostBasis, string> = {
  amount: '按入库金额比例分摊',
  qty: '按入库数量比例分摊',
  manual: '手工指定分摊金额',
}

export const LANDED_COST_CHARGE_LABELS: Record<WmsLandedCostChargeType, string> = {
  freight: '海运 / 空运 / 陆运费',
  customs: '进口关税与清关费',
  insurance: '货运保险费',
  handling: '港口杂费与装卸费',
  other: '其他附加费用',
}

export const BATCH_STATUS_META: Record<string, { label: string; cls: string }> = {
  active: { label: '有效在库', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  expired: { label: '已过期', cls: 'border-rose-200 bg-rose-50 text-rose-700' },
  depleted: { label: '已耗尽', cls: 'border-slate-200 bg-slate-100 text-slate-500' },
  quarantine: { label: '隔离待检', cls: 'border-amber-200 bg-amber-50 text-amber-700' },
}

export const SERIAL_STATUS_META: Record<string, { label: string; cls: string }> = {
  active: { label: '在库可用', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  delivered: { label: '已交付客户', cls: 'border-sky-200 bg-sky-50 text-sky-700' },
  consumed: { label: '已领用消耗', cls: 'border-indigo-200 bg-indigo-50 text-indigo-700' },
  returned: { label: '已退回仓库', cls: 'border-amber-200 bg-amber-50 text-amber-700' },
  expired: { label: '已报废/失效', cls: 'border-rose-200 bg-rose-50 text-rose-700' },
}

export const ITEM_STATUS_META: Record<string, { label: string; cls: string }> = {
  active: { label: '启用中', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  inactive: { label: '已停用', cls: 'border-slate-200 bg-slate-100 text-slate-500' },
  discontinued: { label: '已淘汰', cls: 'border-rose-200 bg-rose-50 text-rose-700' },
}

export const COMMON_UOMS = ['件', '个', '套', '箱', '盒', '千克', '克', '米', '卷', '升', '台', '把']
export const COMMON_CURRENCIES = ['CNY', 'USD', 'EUR', 'GBP', 'HKD', 'JPY']

/* ============================================================================
 * RBAC & Read-Only Impersonation Access Hook
 * ============================================================================ */

export interface WmsAccess {
  readOnly: boolean
  canRead: boolean
  canCreate: boolean
  canWrite: boolean
  canDelete: boolean
  canSubmit: boolean
  canCancel: boolean
  canPrint: boolean
  canViewCost: boolean
  canViewPrice: boolean
  isAdmin: boolean
  hasProcurement: boolean
}

export function useWmsAccess(summaryHint?: { can_view_cost?: boolean; can_view_price?: boolean } | null): WmsAccess {
  const { can, canViewCost, canViewPrice, isAdmin, isModuleEnabled } = usePlatform()
  const readOnly = isReadOnlyImpersonation()
  const allowCost =
    summaryHint && typeof summaryHint.can_view_cost === 'boolean'
      ? summaryHint.can_view_cost && (isAdmin || canViewCost('wms'))
      : isAdmin || canViewCost('wms')
  const allowPrice =
    summaryHint && typeof summaryHint.can_view_price === 'boolean'
      ? summaryHint.can_view_price && (isAdmin || canViewPrice('wms'))
      : isAdmin || canViewPrice('wms')

  return {
    readOnly,
    canRead: isAdmin || can('wms', 'read'),
    canCreate: !readOnly && (isAdmin || can('wms', 'create')),
    canWrite: !readOnly && (isAdmin || can('wms', 'write')),
    canDelete: !readOnly && (isAdmin || can('wms', 'delete')),
    canSubmit: !readOnly && (isAdmin || can('wms', 'submit')),
    canCancel: !readOnly && (isAdmin || can('wms', 'cancel')),
    canPrint: isAdmin || can('wms', 'print') || can('wms', 'read'),
    canViewCost: allowCost,
    canViewPrice: allowPrice,
    isAdmin,
    hasProcurement: isModuleEnabled('procurement'),
  }
}

/* ============================================================================
 * Formatting & Tree Helpers
 * ============================================================================ */

export function formatQty(val: number | undefined | null): string {
  if (val === undefined || val === null || Number.isNaN(val)) return '0'
  const rounded = Math.round(val * 10000) / 10000
  return rounded.toLocaleString('zh-CN', { maximumFractionDigits: 4 })
}

export function formatMoney(val: number | undefined | null, currency = 'CNY'): string {
  if (val === undefined || val === null || Number.isNaN(val)) return '-'
  const prefix = currency === 'USD' ? '$' : currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : '¥'
  return `${prefix}${val.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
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

export function formatDate(value?: string | null): string {
  if (!value) return '-'
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value
  return d.toISOString().slice(0, 10)
}

export function flattenWarehouses(tree: ErpWarehouse[], depth = 0): Array<ErpWarehouse & { depth: number }> {
  const out: Array<ErpWarehouse & { depth: number }> = []
  for (const node of tree) {
    out.push({ ...node, depth })
    if (Array.isArray(node.children) && node.children.length > 0) {
      out.push(...flattenWarehouses(node.children, depth + 1))
    }
  }
  return out
}

export function flattenItemGroups(tree: ErpItemGroup[], depth = 0): Array<ErpItemGroup & { depth: number }> {
  const out: Array<ErpItemGroup & { depth: number }> = []
  for (const node of tree) {
    out.push({ ...node, depth })
    if (Array.isArray(node.children) && node.children.length > 0) {
      out.push(...flattenItemGroups(node.children, depth + 1))
    }
  }
  return out
}

export function parseSerialInput(raw: string): string[] {
  return raw
    .split(/[\n,，;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

/* ============================================================================
 * Shared Compact UI Primitives (Modal z-[95], Drawer z-[80], Zero Overflow)
 * ============================================================================ */

export const INPUT_CLS =
  'block h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/12 disabled:bg-slate-50 disabled:text-slate-400 md:h-9 md:text-xs'

export const SELECT_CLS =
  'block h-10 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm text-slate-800 outline-none transition focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/12 disabled:bg-slate-50 disabled:text-slate-400 md:h-9 md:text-xs'

export const BTN_PRIMARY =
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254566] disabled:cursor-not-allowed disabled:opacity-50'

export const BTN_SECONDARY =
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50'

export const BTN_DANGER =
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50'

export function WmsField({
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

export function WmsModal({
  open,
  onClose,
  title,
  subtitle,
  size = 'lg',
  footer,
  children,
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  subtitle?: string
  size?: 'sm' | 'md' | 'lg' | 'xl'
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

  const maxWidth =
    size === 'sm'
      ? 'max-w-md'
      : size === 'md'
        ? 'max-w-xl'
        : size === 'xl'
          ? 'max-w-5xl'
          : 'max-w-3xl'

  return createPortal(
    <div
      className="fixed inset-0 z-[95] flex items-end justify-center bg-slate-950/45 p-0 backdrop-blur-[1px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className={`flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-2xl sm:rounded-2xl ${maxWidth}`}
      >
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200/80 px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-slate-900">{title}</h3>
            {subtitle && <p className="mt-0.5 truncate text-xs text-slate-500">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭弹窗"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="app-scroll min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">{children}</div>

        {footer && (
          <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-slate-200/80 bg-slate-50/70 px-4 py-3 sm:px-5">
            {footer}
          </footer>
        )}
      </div>
    </div>,
    window.document.body,
  )
}

export function WmsDrawer({
  open,
  onClose,
  title,
  subtitle,
  badge,
  actions,
  onPrev,
  onNext,
  hasPrev,
  hasNext,
  children,
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  subtitle?: string
  badge?: ReactNode
  actions?: ReactNode
  onPrev?: () => void
  onNext?: () => void
  hasPrev?: boolean
  hasNext?: boolean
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
      className="fixed inset-0 z-[80] flex justify-end bg-slate-950/35 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-3xl flex-col bg-[#F8F9FB] shadow-2xl"
      >
        <header className="shrink-0 border-b border-slate-200 bg-white px-4 py-3.5 sm:px-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="truncate text-sm font-bold text-slate-900 sm:text-base">{title}</h3>
                {badge}
              </div>
              {subtitle && <p className="mt-0.5 truncate text-xs text-slate-500">{subtitle}</p>}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {(onPrev || onNext) && (
                <div className="inline-flex items-center overflow-hidden rounded-lg border border-slate-200 bg-white">
                  <button
                    type="button"
                    disabled={!hasPrev}
                    onClick={onPrev}
                    aria-label="上一条"
                    className="inline-flex h-8 w-8 items-center justify-center text-slate-600 hover:bg-slate-50 disabled:opacity-35"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    disabled={!hasNext}
                    onClick={onNext}
                    aria-label="下一条"
                    className="inline-flex h-8 w-8 items-center justify-center border-l border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-35"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭抽屉"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {actions && <div className="mt-3 flex flex-wrap items-center gap-2">{actions}</div>}
        </header>

        <div className="app-scroll min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">{children}</div>
      </aside>
    </div>,
    window.document.body,
  )
}

export function WmsEmpty({
  title = '暂无数据',
  description,
  action,
}: {
  title?: string
  description?: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-white px-6 py-12 text-center">
      <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 text-slate-400">
        <PackageOpen className="h-5 w-5" />
      </span>
      <p className="mt-3 text-sm font-semibold text-slate-800">{title}</p>
      {description && <p className="mt-1 max-w-md text-xs leading-5 text-slate-500">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function WmsLoading({ label = '正在加载仓储数据...' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200/80 bg-white py-12 text-xs text-slate-500">
      <Loader2 className="h-4 w-4 animate-spin text-[#2F567E]" />
      <span>{label}</span>
    </div>
  )
}

export function WmsPagination({
  page,
  size,
  total,
  onChange,
}: {
  page: number
  size: number
  total: number
  onChange: (nextPage: number) => void
}) {
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, size)))
  if (total <= size && page === 1) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-4 py-2.5 text-xs text-slate-600">
      <span className="tabular-nums">
        共 <strong className="font-semibold text-slate-900">{total}</strong> 条 · 第 {page} / {totalPages} 页
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onChange(page - 1)}
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          上一页
        </button>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onChange(page + 1)}
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
        >
          下一页
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  )
}

export interface WmsToastMessage {
  id: number
  tone: 'success' | 'error' | 'info' | 'warning'
  text: string
}

export function WmsToastBar({
  toasts,
  onDismiss,
}: {
  toasts: WmsToastMessage[]
  onDismiss: (id: number) => void
}) {
  if (toasts.length === 0) return null
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-3 top-[calc(var(--mobile-impersonation-offset)+var(--safe-top)+0.75rem)] z-[98] flex flex-col items-center gap-2 md:inset-x-auto md:right-5 md:top-[calc(var(--app-topbar-height)+16px)] md:items-end"
    >
      {toasts.map((t) => {
        const icon =
          t.tone === 'success' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          ) : t.tone === 'error' ? (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          ) : t.tone === 'warning' ? (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          ) : (
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#2F567E]" />
          )
        const border =
          t.tone === 'success'
            ? 'border-emerald-200'
            : t.tone === 'error'
              ? 'border-rose-200'
              : t.tone === 'warning'
                ? 'border-amber-200'
                : 'border-sky-200'
        return (
          <div
            key={t.id}
            className={`pointer-events-auto flex w-full max-w-sm items-start gap-2.5 rounded-xl border bg-white px-3.5 py-2.5 text-xs text-slate-800 shadow-xl ${border}`}
          >
            {icon}
            <span className="min-w-0 flex-1 leading-5">{t.text}</span>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              aria-label="关闭提示"
              className="text-slate-400 hover:text-slate-600"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )
      })}
    </div>
  )
}
