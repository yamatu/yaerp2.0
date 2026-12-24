'use client'

import { AlertTriangle, Ban, CheckCircle2, ShieldAlert } from 'lucide-react'
import {
  AccessDeniedCard,
  DialogModal,
  INPUT_CLS,
  InlineToast,
  PaginationBar,
  ReadOnlyBanner,
  SlideDrawer,
  TEXTAREA_CLS,
  addDaysISODate,
  currencySymbol,
  formatCompactCny,
  formatDate,
  formatDateTime,
  formatMoney,
  toDateInput,
  todayISODate,
  type ToastNotice,
} from '@/components/erp/crm/crmShared'
import type {
  ErpMaterialRequestPurpose,
  ErpMaterialRequestStatus,
  ErpPurchaseOrderStatus,
  ErpRfqStatus,
  ErpScorecardPeriodType,
  ErpSupplierGrade,
} from '@/types/erpCrmBuying'

export {
  AccessDeniedCard,
  DialogModal,
  INPUT_CLS,
  InlineToast,
  PaginationBar,
  ReadOnlyBanner,
  SlideDrawer,
  TEXTAREA_CLS,
  addDaysISODate,
  currencySymbol,
  formatCompactCny,
  formatDate,
  formatDateTime,
  formatMoney,
  toDateInput,
  todayISODate,
  type ToastNotice,
}

/* ============================================================================
 * Pure Idiomatic Chinese Buying Label Maps
 * ========================================================================== */

export const MR_PURPOSE_MAP: Record<
  ErpMaterialRequestPurpose,
  { label: string; cls: string }
> = {
  purchase: { label: '采购请购', cls: 'bg-sky-50 text-sky-700 border-sky-200/80' },
  material_transfer: { label: '内部调拨', cls: 'bg-cyan-50 text-cyan-700 border-cyan-200/80' },
  material_issue: { label: '生产 / 部门领料', cls: 'bg-amber-50 text-amber-700 border-amber-200/80' },
  manufacture: { label: '生产需求', cls: 'bg-violet-50 text-violet-700 border-violet-200/80' },
  subcontracting: { label: '委外加工需求', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200/80' },
  customer_provided: { label: '客供料需求', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
}

export const MR_STATUS_MAP: Record<
  ErpMaterialRequestStatus,
  { label: string; cls: string }
> = {
  draft: { label: '草稿', cls: 'border-slate-200 bg-slate-100 text-slate-600' },
  pending: { label: '待采购处理', cls: 'border-amber-200 bg-amber-50 text-amber-700' },
  partially_ordered: { label: '部分已下单', cls: 'border-sky-200 bg-sky-50 text-sky-700' },
  ordered: { label: '已全部下单', cls: 'border-indigo-200 bg-indigo-50 text-indigo-700' },
  partially_received: { label: '部分已入库', cls: 'border-teal-200 bg-teal-50 text-teal-700' },
  received: { label: '已全部入库', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  stopped: { label: '已中止', cls: 'border-orange-200 bg-orange-50 text-orange-700' },
  cancelled: { label: '已取消', cls: 'border-rose-200 bg-rose-50 text-rose-700' },
}

export const RFQ_STATUS_MAP: Record<
  ErpRfqStatus,
  { label: string; cls: string }
> = {
  draft: { label: '草稿', cls: 'border-slate-200 bg-slate-100 text-slate-600' },
  open: { label: '询价中', cls: 'border-sky-200 bg-sky-50 text-sky-700' },
  quoted: { label: '已收报价', cls: 'border-indigo-200 bg-indigo-50 text-indigo-700' },
  awarded: { label: '已定标', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  closed: { label: '已关闭', cls: 'border-slate-200 bg-slate-100 text-slate-600' },
  cancelled: { label: '已取消', cls: 'border-rose-200 bg-rose-50 text-rose-700' },
}

export const PO_STATUS_MAP: Record<
  ErpPurchaseOrderStatus,
  { label: string; cls: string }
> = {
  draft: { label: '草稿', cls: 'border-slate-200 bg-slate-100 text-slate-600' },
  pending_approval: { label: '审批中', cls: 'border-amber-200 bg-amber-50 text-amber-700' },
  to_receive_and_bill: { label: '待入库与开票', cls: 'border-sky-200 bg-sky-50 text-sky-700' },
  to_receive: { label: '待入库', cls: 'border-cyan-200 bg-cyan-50 text-cyan-700' },
  to_bill: { label: '待对账开票', cls: 'border-indigo-200 bg-indigo-50 text-indigo-700' },
  completed: { label: '已完成', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  on_hold: { label: '已挂起', cls: 'border-amber-200 bg-amber-50 text-amber-700' },
  closed: { label: '已结案', cls: 'border-slate-200 bg-slate-100 text-slate-600' },
  cancelled: { label: '已取消', cls: 'border-rose-200 bg-rose-50 text-rose-700' },
}

export const PERIOD_TYPE_MAP: Record<ErpScorecardPeriodType, string> = {
  weekly: '按周评估',
  monthly: '按月评估',
  quarterly: '按季评估',
  yearly: '按年评估',
}

export const GRADE_META: Record<
  ErpSupplierGrade,
  { label: string; shortLabel: string; badgeCls: string; cardCls: string; desc: string }
> = {
  A: {
    label: 'A 级 · 优秀供应商',
    shortLabel: 'A 级',
    badgeCls: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    cardCls: 'border-emerald-200/80 bg-emerald-50/40',
    desc: '90–100 分，优先合作',
  },
  B: {
    label: 'B 级 · 良好供应商',
    shortLabel: 'B 级',
    badgeCls: 'border-sky-200 bg-sky-50 text-sky-700',
    cardCls: 'border-sky-200/80 bg-sky-50/40',
    desc: '75–89.9 分，正常合作',
  },
  C: {
    label: 'C 级 · 预警观察',
    shortLabel: 'C 级预警',
    badgeCls: 'border-amber-200 bg-amber-50 text-amber-800',
    cardCls: 'border-amber-200/80 bg-amber-50/40',
    desc: '60–74.9 分，自动触发采购预警',
  },
  D: {
    label: 'D 级 · 冻结禁采',
    shortLabel: 'D 级禁采',
    badgeCls: 'border-rose-200 bg-rose-50 text-rose-700',
    cardCls: 'border-rose-200/80 bg-rose-50/40',
    desc: '< 60 分，自动禁止新建 PO / RFQ',
  },
}

export function ScorecardGradeBadge({
  grade,
  score,
  warnPO,
  preventPO,
  compact = false,
}: {
  grade?: string
  score?: number
  warnPO?: boolean
  preventPO?: boolean
  compact?: boolean
}) {
  const norm = (grade || '').toUpperCase() as ErpSupplierGrade
  const meta = GRADE_META[norm]
  if (!meta && !warnPO && !preventPO) return null

  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {meta && (
        <span
          className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold leading-none tabular-nums ${meta.badgeCls}`}
        >
          {norm === 'A' && <CheckCircle2 className="h-3 w-3 shrink-0" />}
          {norm === 'C' && <AlertTriangle className="h-3 w-3 shrink-0" />}
          {norm === 'D' && <Ban className="h-3 w-3 shrink-0" />}
          <span>{compact ? `${norm}级` : meta.shortLabel}</span>
          {score !== undefined && score > 0 && (
            <span className="opacity-80">({score.toFixed(1)})</span>
          )}
        </span>
      )}
      {preventPO && norm !== 'D' && (
        <span className="inline-flex items-center gap-0.5 rounded-md border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
          <Ban className="h-3 w-3" />
          已禁采
        </span>
      )}
      {warnPO && !preventPO && norm !== 'C' && (
        <span className="inline-flex items-center gap-0.5 rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
          <ShieldAlert className="h-3 w-3" />
          采购预警
        </span>
      )}
    </span>
  )
}

export function InlineProgressBar({
  label,
  percent,
  tone = 'primary',
}: {
  label: string
  percent: number
  tone?: 'primary' | 'emerald' | 'indigo' | 'amber'
}) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0))
  const barColor =
    clamped >= 100
      ? 'bg-emerald-500'
      : tone === 'emerald'
        ? 'bg-emerald-500'
        : tone === 'indigo'
          ? 'bg-indigo-500'
          : tone === 'amber'
            ? 'bg-amber-500'
            : 'bg-[#2F567E]'

  return (
    <div className="min-w-[84px]">
      <div className="mb-0.5 flex items-center justify-between gap-1 text-[10px] text-slate-500">
        <span>{label}</span>
        <span className="font-mono font-semibold tabular-nums text-slate-700">
          {Math.round(clamped)}%
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
        <div
          className={`h-full rounded-full transition-all ${barColor}`}
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  )
}
