'use client'

import { AlertTriangle, CheckCircle2, Clock3, PauseCircle } from 'lucide-react'
import type { ErpSLAStatus, ErpSupportTicketStatus } from '@/types/erpOps'

export function formatDurationSeconds(seconds: number): string {
  const abs = Math.abs(Math.round(seconds))
  if (abs < 60) return `${abs} 秒`
  const days = Math.floor(abs / 86400)
  const hours = Math.floor((abs % 86400) / 3600)
  const mins = Math.floor((abs % 3600) / 60)
  if (days > 0) return `${days}天${hours}时`
  if (hours > 0) return `${hours}时${mins}分`
  return `${mins}分钟`
}

export const SLA_STATUS_LABELS: Record<ErpSLAStatus, string> = {
  on_track: '正常推进',
  response_due: '待首次响应',
  resolution_due: '临近截止',
  paused: '已挂起暂停',
  fulfilled: 'SLA 已达标',
  breached: '已超时违约',
}

export function SlaCountdownBadge({
  slaStatus,
  remainingSeconds,
  ticketStatus,
  totalHoldSeconds = 0,
}: {
  slaStatus: ErpSLAStatus
  remainingSeconds: number
  ticketStatus: ErpSupportTicketStatus
  totalHoldSeconds?: number
}) {
  if (ticketStatus === 'on_hold' || slaStatus === 'paused') {
    return (
      <span
        title={`工单已挂起，SLA 计时已暂停（累计挂起 ${formatDurationSeconds(totalHoldSeconds)}）`}
        className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800"
      >
        <PauseCircle className="h-3 w-3 shrink-0" />
        <span>SLA 暂停中</span>
        {totalHoldSeconds > 0 && (
          <span className="font-mono text-[10px] font-normal opacity-80">
            ({formatDurationSeconds(totalHoldSeconds)})
          </span>
        )}
      </span>
    )
  }

  if (slaStatus === 'fulfilled' || ticketStatus === 'resolved' || ticketStatus === 'closed') {
    if (slaStatus === 'breached') {
      return (
        <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
          <AlertTriangle className="h-3 w-3 shrink-0" />
          超时完结
        </span>
      )
    }
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
        <CheckCircle2 className="h-3 w-3 shrink-0" />
        SLA 达标
      </span>
    )
  }

  if (slaStatus === 'breached' || remainingSeconds < 0) {
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-rose-700">
        <AlertTriangle className="h-3 w-3 shrink-0" />
        <span>已超时 {formatDurationSeconds(remainingSeconds)}</span>
      </span>
    )
  }

  const urgent = remainingSeconds > 0 && remainingSeconds <= 7200
  const toneClass =
    slaStatus === 'response_due' || slaStatus === 'resolution_due' || urgent
      ? 'border-amber-200 bg-amber-50 text-amber-800'
      : 'border-emerald-200 bg-emerald-50 text-emerald-700'

  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${toneClass}`}
    >
      <Clock3 className="h-3 w-3 shrink-0" />
      <span>
        {remainingSeconds > 0
          ? `剩余 ${formatDurationSeconds(remainingSeconds)}`
          : SLA_STATUS_LABELS[slaStatus] || '计时中'}
      </span>
    </span>
  )
}

export default SlaCountdownBadge
