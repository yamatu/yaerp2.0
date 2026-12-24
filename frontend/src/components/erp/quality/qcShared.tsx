'use client'

import type {
  ErpQcReading,
  ErpQcReadingInput,
  QcInspectionType,
  QcNcrDisposition,
  QcNcrSeverity,
  QcNcrStatus,
  QcParamType,
  QcReadingStatus,
  QcResult,
  QcSourceType,
  QcTemplateType,
} from '@/types/erpMfgQc'

export const QC_TYPE_META: Record<QcTemplateType, { label: string; short: string; cls: string }> = {
  iqc: { label: '来料检验 (IQC)', short: 'IQC', cls: 'border-sky-200 bg-sky-50 text-sky-700' },
  ipqc: { label: '过程检验 (IPQC)', short: 'IPQC', cls: 'border-amber-200 bg-amber-50 text-amber-700' },
  oqc: { label: '出货检验 (OQC)', short: 'OQC', cls: 'border-indigo-200 bg-indigo-50 text-indigo-700' },
  general: { label: '通用检验模板', short: '通用', cls: 'border-slate-200 bg-slate-100 text-slate-700' },
}

export const QC_SOURCE_LABELS: Record<QcSourceType, string> = {
  trade_order: '外贸订单',
  purchase_receipt: '采购入库单',
  work_order: '生产工单',
  delivery_note: '销售出库单',
  job_card: '工序报工单',
  subcontract_receipt: '委外入库单',
  manual: '手工发起质检',
}

export const QC_RESULT_META: Record<QcResult, { label: string; cls: string; dot: string }> = {
  pending: { label: '待判定', cls: 'border-slate-200 bg-slate-100 text-slate-600', dot: 'bg-slate-400' },
  accepted: { label: '质检合格', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700', dot: 'bg-emerald-500' },
  rejected: { label: '质检不合格', cls: 'border-rose-200 bg-rose-50 text-rose-700', dot: 'bg-rose-500' },
  conditional: { label: '特采放行', cls: 'border-amber-200 bg-amber-50 text-amber-700', dot: 'bg-amber-500' },
}

export const QC_PARAM_TYPE_LABELS: Record<QcParamType, string> = {
  numeric: '定量数值公差',
  pass_fail: '定性合格/不合格',
  text: '文本检验记录',
}

export const NCR_SEVERITY_META: Record<QcNcrSeverity, { label: string; cls: string }> = {
  minor: { label: '轻微缺陷', cls: 'border-sky-200 bg-sky-50 text-sky-700' },
  major: { label: '严重缺陷', cls: 'border-amber-200 bg-amber-50 text-amber-700' },
  critical: { label: '致命缺陷', cls: 'border-rose-200 bg-rose-50 text-rose-700' },
}

export const NCR_DISPOSITION_META: Record<QcNcrDisposition, { label: string; cls: string }> = {
  pending: { label: '待定处置', cls: 'border-slate-200 bg-slate-100 text-slate-600' },
  rework: { label: '返工返修', cls: 'border-sky-200 bg-sky-50 text-sky-700' },
  scrap: { label: '报废处理', cls: 'border-rose-200 bg-rose-50 text-rose-700' },
  return_to_supplier: { label: '退回供应商', cls: 'border-amber-200 bg-amber-50 text-amber-700' },
  use_as_is: { label: '特采放行', cls: 'border-violet-200 bg-violet-50 text-violet-700' },
}

export const NCR_STATUS_META: Record<QcNcrStatus, { label: string; cls: string }> = {
  open: { label: '待处理', cls: 'border-rose-200 bg-rose-50 text-rose-700' },
  in_progress: { label: '整改中', cls: 'border-amber-200 bg-amber-50 text-amber-700' },
  verified: { label: '待验证', cls: 'border-sky-200 bg-sky-50 text-sky-700' },
  closed: { label: '已闭环', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  cancelled: { label: '已取消', cls: 'border-slate-200 bg-slate-100 text-slate-500' },
}

export const DEFECT_CATEGORIES = [
  '外观不良',
  '尺寸超差',
  '功能失效',
  '性能不达标',
  '包装破损',
  '材质不符',
  '错漏发',
  '标识标签错误',
  '其他缺陷',
]

export const INSPECTION_TYPES: QcInspectionType[] = ['iqc', 'ipqc', 'oqc']

/* -------------------------------------------------------------------------- */
/* Real-time Multi-Sample Tolerance Evaluation (Mirrors Go Backend Logic)     */
/* -------------------------------------------------------------------------- */

export type SampleEvalState = 'empty' | 'ok' | 'fail'

export function parseNumericSample(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
  const trimmed = String(raw).trim()
  if (!trimmed) return null
  const num = Number(trimmed)
  return Number.isFinite(num) ? num : null
}

export function isPassFailOk(raw: unknown): boolean | null {
  if (raw === null || raw === undefined || raw === '') return null
  if (typeof raw === 'boolean') return raw
  const s = String(raw).trim().toLowerCase()
  if (!s) return null
  if (['pass', 'passed', 'ok', 'true', '1', 'yes', 'accepted', '合格', '通过'].includes(s)) return true
  if (['fail', 'failed', 'ng', 'false', '0', 'no', 'rejected', '不合格', '不通过'].includes(s)) return false
  return null
}

export function evaluateSampleValue(
  raw: unknown,
  paramType: QcParamType,
  minValue?: number | null,
  maxValue?: number | null,
): SampleEvalState {
  if (paramType === 'numeric') {
    const num = parseNumericSample(raw)
    if (num === null) return 'empty'
    if (minValue !== null && minValue !== undefined && num < minValue) return 'fail'
    if (maxValue !== null && maxValue !== undefined && num > maxValue) return 'fail'
    return 'ok'
  }
  if (paramType === 'pass_fail') {
    const ok = isPassFailOk(raw)
    if (ok === null) return 'empty'
    return ok ? 'ok' : 'fail'
  }
  const str = raw === null || raw === undefined ? '' : String(raw).trim()
  return str ? 'ok' : 'empty'
}

export interface ReadingEvalSummary {
  status: QcReadingStatus
  avg: number | null
  min: number | null
  max: number | null
  validCount: number
  failCount: number
}

export function evaluateReadingRow(
  row: Pick<ErpQcReadingInput | ErpQcReading, 'param_type' | 'min_value' | 'max_value' | 'readings'>,
): ReadingEvalSummary {
  const samples = Array.isArray(row.readings) ? row.readings : []
  if (row.param_type === 'numeric') {
    const nums: number[] = []
    let failCount = 0
    for (const s of samples) {
      const val = parseNumericSample(s)
      if (val === null) continue
      nums.push(val)
      if (evaluateSampleValue(val, 'numeric', row.min_value, row.max_value) === 'fail') {
        failCount += 1
      }
    }
    if (nums.length === 0) {
      return { status: 'pending', avg: null, min: null, max: null, validCount: 0, failCount: 0 }
    }
    const min = Math.min(...nums)
    const max = Math.max(...nums)
    const avg = nums.reduce((a, b) => a + b, 0) / nums.length
    return {
      status: failCount > 0 ? 'rejected' : 'accepted',
      avg,
      min,
      max,
      validCount: nums.length,
      failCount,
    }
  }

  if (row.param_type === 'pass_fail') {
    let validCount = 0
    let failCount = 0
    for (const s of samples) {
      const ok = isPassFailOk(s)
      if (ok === null) continue
      validCount += 1
      if (!ok) failCount += 1
    }
    if (validCount === 0) {
      return { status: 'pending', avg: null, min: null, max: null, validCount: 0, failCount: 0 }
    }
    return {
      status: failCount > 0 ? 'rejected' : 'accepted',
      avg: null,
      min: null,
      max: null,
      validCount,
      failCount,
    }
  }

  const nonEmpty = samples.filter((s) => String(s ?? '').trim() !== '').length
  return {
    status: nonEmpty > 0 ? 'accepted' : 'pending',
    avg: null,
    min: null,
    max: null,
    validCount: nonEmpty,
    failCount: 0,
  }
}

export function evaluateInspectionOverall(
  readings: Array<Pick<ErpQcReadingInput | ErpQcReading, 'param_type' | 'min_value' | 'max_value' | 'readings' | 'is_critical'>>,
): {
  result: 'pending' | 'accepted' | 'rejected'
  evaluatedCount: number
  failedCount: number
  criticalFailedCount: number
} {
  let evaluatedCount = 0
  let failedCount = 0
  let criticalFailedCount = 0
  for (const r of readings) {
    const ev = evaluateReadingRow(r)
    if (ev.status !== 'pending') evaluatedCount += 1
    if (ev.status === 'rejected') {
      failedCount += 1
      if (r.is_critical) criticalFailedCount += 1
    }
  }
  if (failedCount > 0) {
    return { result: 'rejected', evaluatedCount, failedCount, criticalFailedCount }
  }
  if (evaluatedCount > 0 && evaluatedCount === readings.length) {
    return { result: 'accepted', evaluatedCount, failedCount: 0, criticalFailedCount: 0 }
  }
  return { result: 'pending', evaluatedCount, failedCount: 0, criticalFailedCount: 0 }
}

export function formatToleranceText(
  paramType: QcParamType,
  minValue?: number | null,
  maxValue?: number | null,
  targetValue?: string,
  unit?: string,
): string {
  const u = unit ? ` ${unit}` : ''
  if (paramType === 'numeric') {
    const hasMin = minValue !== null && minValue !== undefined
    const hasMax = maxValue !== null && maxValue !== undefined
    if (hasMin && hasMax) return `${minValue} ~ ${maxValue}${u}`
    if (hasMin) return `≥ ${minValue}${u}`
    if (hasMax) return `≤ ${maxValue}${u}`
    return targetValue ? `${targetValue}${u}` : '不限范围'
  }
  if (paramType === 'pass_fail') return targetValue || '需全部合格'
  return targetValue || '文本记录'
}
