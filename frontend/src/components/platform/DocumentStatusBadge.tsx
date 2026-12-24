'use client'

import { Info } from 'lucide-react'
import type { ReactNode } from 'react'
import type { ErpDocStatus, ErpSemanticTone } from '@/types/erpPlatform'

export interface StatusDisplayMeta {
  label: string
  tone: ErpSemanticTone
}

export const DOC_STATUS_MAP: Record<ErpDocStatus, StatusDisplayMeta> = {
  draft: { label: '草稿', tone: 'slate' },
  pending_approval: { label: '审批中', tone: 'amber' },
  submitted: { label: '已提交', tone: 'emerald' },
  cancelled: { label: '已取消', tone: 'rose' },
  amended: { label: '已修订', tone: 'indigo' },
}

export const BUSINESS_STATUS_MAP: Record<string, StatusDisplayMeta> = {
  open: { label: '进行中', tone: 'sky' },
  in_progress: { label: '执行中', tone: 'sky' },
  processing: { label: '处理中', tone: 'sky' },
  to_receive: { label: '待入库', tone: 'amber' },
  to_deliver: { label: '待出库', tone: 'amber' },
  to_bill: { label: '待开票', tone: 'indigo' },
  to_receive_and_bill: { label: '待入库与开票', tone: 'amber' },
  partially_received: { label: '部分入库', tone: 'amber' },
  partially_delivered: { label: '部分出库', tone: 'amber' },
  partially_paid: { label: '部分收付款', tone: 'amber' },
  unpaid: { label: '未结清', tone: 'amber' },
  paid: { label: '已结清', tone: 'emerald' },
  overdue: { label: '已逾期', tone: 'rose' },
  completed: { label: '已完成', tone: 'emerald' },
  closed: { label: '已结案', tone: 'slate' },
  on_hold: { label: '已挂起', tone: 'amber' },
  stopped: { label: '已中止', tone: 'rose' },
  approved: { label: '已通过', tone: 'emerald' },
  rejected: { label: '已驳回', tone: 'rose' },
  passed: { label: '质检合格', tone: 'emerald' },
  failed: { label: '质检不合格', tone: 'rose' },
  qualified: { label: '合格', tone: 'emerald' },
  unqualified: { label: '不合格', tone: 'rose' },
  active: { label: '生效中', tone: 'emerald' },
  inactive: { label: '已停用', tone: 'slate' },
  replied: { label: '已回复', tone: 'sky' },
  resolved: { label: '已解决', tone: 'emerald' },
  won: { label: '赢单成交', tone: 'emerald' },
  lost: { label: '丢单关闭', tone: 'rose' },
  converted: { label: '已转化', tone: 'emerald' },
  draft: { label: '草稿', tone: 'slate' },
  pending: { label: '待处理', tone: 'amber' },
  pending_approval: { label: '审批中', tone: 'amber' },
  submitted: { label: '已提交', tone: 'emerald' },
  cancelled: { label: '已取消', tone: 'rose' },
  reversed: { label: '已红冲', tone: 'rose' },
  depreciating: { label: '折旧中', tone: 'sky' },
  fully_depreciated: { label: '已提足折旧', tone: 'slate' },
  scrapped: { label: '已报废', tone: 'rose' },
  not_started: { label: '未开始', tone: 'slate' },
  material_transferred: { label: '已领料', tone: 'indigo' },
}

const TONE_CLASSES: Record<ErpSemanticTone, { badge: string; dot: string }> = {
  slate: {
    badge: 'border-slate-200/90 bg-slate-100/90 text-slate-600',
    dot: 'bg-slate-400',
  },
  sky: {
    badge: 'border-sky-200/80 bg-sky-50 text-sky-700',
    dot: 'bg-sky-500',
  },
  indigo: {
    badge: 'border-indigo-200/80 bg-indigo-50 text-indigo-700',
    dot: 'bg-indigo-500',
  },
  emerald: {
    badge: 'border-emerald-200/80 bg-emerald-50 text-emerald-700',
    dot: 'bg-emerald-500',
  },
  amber: {
    badge: 'border-amber-200/80 bg-amber-50 text-amber-700',
    dot: 'bg-amber-500',
  },
  rose: {
    badge: 'border-rose-200/80 bg-rose-50 text-rose-700',
    dot: 'bg-rose-500',
  },
  violet: {
    badge: 'border-violet-200/80 bg-violet-50 text-violet-700',
    dot: 'bg-violet-500',
  },
}

export function resolveStatusMeta(status: string, customLabel?: string): StatusDisplayMeta {
  const normalized = (status || '').trim().toLowerCase()
  if (normalized in DOC_STATUS_MAP) {
    const base = DOC_STATUS_MAP[normalized as ErpDocStatus]
    return customLabel ? { ...base, label: customLabel } : base
  }
  if (normalized in BUSINESS_STATUS_MAP) {
    const base = BUSINESS_STATUS_MAP[normalized]
    return customLabel ? { ...base, label: customLabel } : base
  }
  return { label: customLabel || status || '未知状态', tone: 'slate' }
}

export interface DocumentStatusBadgeProps {
  docStatus?: ErpDocStatus | string
  businessStatus?: string
  versionNo?: number
  customLabel?: string
  size?: 'sm' | 'md'
  showDot?: boolean
  className?: string
}

export function DocumentStatusBadge({
  docStatus,
  businessStatus,
  versionNo,
  customLabel,
  size = 'sm',
  showDot = true,
  className = '',
}: DocumentStatusBadgeProps) {
  const heightClass = size === 'md' ? 'h-6 px-2.5 text-xs' : 'h-5 px-2 text-[11px]'

  const primaryStatus = docStatus || businessStatus || 'draft'
  const primaryMeta = resolveStatusMeta(primaryStatus, customLabel)
  const primaryStyle = TONE_CLASSES[primaryMeta.tone]

  const showSecondary =
    Boolean(docStatus && businessStatus) &&
    businessStatus!.toLowerCase() !== docStatus!.toLowerCase() &&
    docStatus !== 'draft' &&
    docStatus !== 'cancelled'

  const secondaryMeta = showSecondary ? resolveStatusMeta(businessStatus!) : null
  const secondaryStyle = secondaryMeta ? TONE_CLASSES[secondaryMeta.tone] : null

  return (
    <span className={`inline-flex flex-wrap items-center gap-1.5 ${className}`}>
      <span
        className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border font-medium leading-none ${heightClass} ${primaryStyle.badge}`}
      >
        {showDot && <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${primaryStyle.dot}`} />}
        {primaryMeta.label}
        {versionNo && versionNo > 1 ? ` (Rev.${versionNo})` : ''}
      </span>
      {secondaryMeta && secondaryStyle && (
        <span
          className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border font-medium leading-none ${heightClass} ${secondaryStyle.badge}`}
        >
          {secondaryMeta.label}
        </span>
      )}
    </span>
  )
}

/**
 * ERPNext-style crisp blue next-action guide banner for document drawers.
 */
export function DocumentNextActionBanner({
  docStatus,
  message,
  action,
}: {
  docStatus?: ErpDocStatus | string
  message?: string
  action?: ReactNode
}) {
  const defaultMessages: Record<string, string> = {
    draft: '当前为草稿状态，确认单据明细无误后，请点击「提交」正式生效。',
    pending_approval: '单据已进入审批流程，当前字段已锁定，审批通过后将自动生效。',
    cancelled: '单据已取消并冲销原过账记录；如需修改重发，可点击「修订复制」。',
  }
  const text = message || (docStatus ? defaultMessages[docStatus] : '')
  if (!text) return null

  const toneClass =
    docStatus === 'cancelled'
      ? 'border-rose-200/80 bg-rose-50/70 text-rose-800'
      : docStatus === 'pending_approval'
        ? 'border-amber-200/80 bg-amber-50/70 text-amber-900'
        : 'border-sky-200/80 bg-sky-50/70 text-[#224264]'

  return (
    <div className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${toneClass}`}>
      <span className="flex min-w-0 items-center gap-2 leading-5">
        <Info className="h-3.5 w-3.5 shrink-0 opacity-80" />
        <span>{text}</span>
      </span>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}

/**
 * Inline stock availability dot (inspired by ERPNext Sales Order / BOM item rows).
 */
export function StockAvailabilityDot({
  availableQty,
  requiredQty,
}: {
  availableQty: number
  requiredQty: number
}) {
  const tone =
    availableQty <= 0
      ? { color: 'bg-rose-500', label: `无现货（可用 ${availableQty}）` }
      : availableQty < requiredQty
        ? { color: 'bg-amber-500', label: `库存紧张（可用 ${availableQty} / 需 ${requiredQty}）` }
        : { color: 'bg-emerald-500', label: `现货充足（可用 ${availableQty}）` }

  return (
    <span
      title={tone.label}
      className="inline-flex items-center gap-1.5 text-xs tabular-nums text-slate-600"
    >
      <span className={`h-2 w-2 shrink-0 rounded-full ${tone.color}`} />
      <span className="sr-only">{tone.label}</span>
    </span>
  )
}

export default DocumentStatusBadge
