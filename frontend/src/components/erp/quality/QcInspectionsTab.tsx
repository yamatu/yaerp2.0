'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Eye,
  FileWarning,
  Loader2,
  PencilLine,
  Plus,
  Printer,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react'
import {
  CustomFieldsSection,
  DocumentConnectionsBar,
  DocumentNextActionBanner,
  DocumentStatusBadge,
  DocumentTimeline,
  EnterprisePrintModal,
  type PrintableDocumentData,
} from '@/components/platform'
import { resolveApiPath } from '@/lib/api'
import { qcApi, uploadQcPhoto } from '@/lib/erp/mfgQcApi'
import type {
  ErpQcInspection,
  ErpQcInspectionInput,
  ErpQcReadingInput,
  ErpQcTemplate,
  ErpWorkOrder,
  LookupItemOption,
  LookupSupplierOption,
  LookupTradeOrderOption,
  LookupUserOption,
  QcInspectionType,
  QcParamType,
  QcSourceType,
} from '@/types/erpMfgQc'
import {
  BTN_AMBER,
  BTN_DANGER,
  BTN_EMERALD,
  BTN_PRIMARY,
  BTN_SECONDARY,
  EmptyBox,
  fmtDateTime,
  fmtNum,
  FormModal,
  InlineBanner,
  INPUT_CLS,
  LABEL_CLS,
  SELECT_CLS,
  SlideDrawer,
  TEXTAREA_CLS,
} from '@/components/erp/mfg/mfgShared'
import {
  evaluateInspectionOverall,
  evaluateReadingRow,
  evaluateSampleValue,
  formatToleranceText,
  QC_RESULT_META,
  QC_SOURCE_LABELS,
  QC_TYPE_META,
} from './qcShared'

export interface QcInspectionsTabProps {
  search: string
  typeFilter: string
  resultFilter: string
  templates: ErpQcTemplate[]
  items: LookupItemOption[]
  suppliers: LookupSupplierOption[]
  tradeOrders: LookupTradeOrderOption[]
  workOrders: ErpWorkOrder[]
  users: LookupUserOption[]
  canCreate: boolean
  canWrite: boolean
  canDelete: boolean
  canSubmit: boolean
  readOnly: boolean
  autoCreateSignal?: number
  prefillSource?: { sourceType: QcSourceType; sourceId?: number | null; sourceNo?: string } | null
  openDocId?: number | null
  onClearOpenDoc?: () => void
  onCreateNcrFromInspection?: (insp: ErpQcInspection) => void
  onChanged?: () => void
}

function buildInitialSamples(paramType: QcParamType, sampleCount: number): Array<string | number> {
  const count = Math.max(1, Math.min(10, Math.round(sampleCount || 3)))
  if (paramType === 'numeric') return Array.from({ length: count }, () => '')
  if (paramType === 'pass_fail') return Array.from({ length: Math.min(count, 5) }, () => '')
  return ['']
}

export function QcInspectionsTab({
  search,
  typeFilter,
  resultFilter,
  templates,
  items,
  suppliers,
  tradeOrders,
  workOrders,
  users,
  canCreate,
  canWrite,
  canDelete,
  canSubmit,
  readOnly,
  autoCreateSignal,
  prefillSource,
  openDocId,
  onClearOpenDoc,
  onCreateNcrFromInspection,
  onChanged,
}: QcInspectionsTabProps) {
  const [inspections, setInspections] = useState<ErpQcInspection[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busyAction, setBusyAction] = useState('')

  // Detail Drawer
  const [selected, setSelected] = useState<ErpQcInspection | null>(null)
  const [drawerTab, setDrawerTab] = useState<'readings' | 'connections' | 'timeline'>('readings')
  const [printOpen, setPrintOpen] = useState(false)

  // Submit Confirm Modal
  const [submitModalOpen, setSubmitModalOpen] = useState(false)
  const [submitManualOverride, setSubmitManualOverride] = useState(false)
  const [submitOverrideResult, setSubmitOverrideResult] = useState<'accepted' | 'rejected' | 'conditional'>('conditional')
  const [submitRemarks, setSubmitRemarks] = useState('')

  // Editor Modal
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [uploadingPhoto, setUploadingPhoto] = useState(false)
  const [uploadedPhotoPreview, setUploadedPhotoPreview] = useState<Array<{ id: number; url: string }>>([])
  const [form, setForm] = useState<ErpQcInspectionInput>({
    inspection_type: 'iqc',
    source_type: 'purchase_receipt',
    source_id: null,
    source_no: '',
    item_id: 0,
    item_sku: '',
    item_name: '',
    supplier_id: null,
    supplier_name: '',
    customer_id: null,
    customer_name: '',
    batch_no: '',
    inspected_qty: 100,
    sample_size: 3,
    passed_qty: 100,
    failed_qty: 0,
    template_id: null,
    inspector_id: null,
    manual_override: false,
    remarks: '',
    photo_attachment_ids: [],
    custom_fields: {},
    readings: [],
  })

  const canMutateCreate = canCreate && !readOnly
  const canMutateWrite = canWrite && !readOnly
  const canMutateDelete = canDelete && !readOnly
  const canMutateSubmit = canSubmit && !readOnly

  const loadList = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await qcApi.listInspections({
        search: search || undefined,
        inspection_type: typeFilter || undefined,
        result: resultFilter || undefined,
      })
      if (res.code !== 0) {
        setError(res.message || '加载质量检验单失败')
        return
      }
      setInspections(Array.isArray(res.data) ? res.data : [])
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载质量检验单失败')
    } finally {
      setLoading(false)
    }
  }, [resultFilter, search, typeFilter])

  useEffect(() => {
    void loadList()
  }, [loadList])

  const openDetail = useCallback(async (id: number) => {
    setDrawerTab('readings')
    const res = await qcApi.getInspection(id)
    if (res.code === 0 && res.data) {
      setSelected(res.data)
    } else {
      setError(res.message || '获取质检单详情失败')
    }
  }, [])

  useEffect(() => {
    if (openDocId && openDocId > 0) {
      void openDetail(openDocId)
      onClearOpenDoc?.()
    }
  }, [onClearOpenDoc, openDetail, openDocId])

  const applyTemplateToForm = useCallback(
    (tplId: number | null) => {
      const found = templates.find((t) => t.id === tplId)
      if (!found) {
        setForm((prev) => ({ ...prev, template_id: null }))
        return
      }
      const sampleCount = Math.max(1, Math.min(10, Math.round(found.default_sample_size || 3)))
      const generatedReadings: ErpQcReadingInput[] = (found.params || []).map((p, idx) => ({
        seq: idx + 1,
        param_name: p.param_name,
        param_type: p.param_type,
        min_value: p.min_value ?? null,
        max_value: p.max_value ?? null,
        target_value: p.target_value || '',
        unit: p.unit || '',
        is_critical: p.is_critical,
        readings: buildInitialSamples(p.param_type, sampleCount),
        remarks: p.method_notes || '',
      }))
      setForm((prev) => ({
        ...prev,
        template_id: found.id,
        sample_size: found.default_sample_size || prev.sample_size,
        inspection_type:
          found.inspection_type === 'iqc' || found.inspection_type === 'ipqc' || found.inspection_type === 'oqc'
            ? found.inspection_type
            : prev.inspection_type,
        readings: generatedReadings,
      }))
    },
    [templates],
  )

  const openEditor = useCallback(
    (insp?: ErpQcInspection) => {
      if (insp) {
        setEditingId(insp.id)
        setForm({
          inspection_type: insp.inspection_type,
          source_type: insp.source_type,
          source_id: insp.source_id ?? null,
          source_no: insp.source_no || '',
          item_id: insp.item_id,
          item_sku: insp.item_sku,
          item_name: insp.item_name,
          supplier_id: insp.supplier_id ?? null,
          supplier_name: insp.supplier_name || '',
          customer_id: insp.customer_id ?? null,
          customer_name: insp.customer_name || '',
          batch_no: insp.batch_no || '',
          inspected_qty: insp.inspected_qty,
          sample_size: insp.sample_size,
          passed_qty: insp.passed_qty,
          failed_qty: insp.failed_qty,
          template_id: insp.template_id ?? null,
          inspector_id: insp.inspector_id ?? null,
          manual_override: insp.manual_override,
          result: insp.result,
          remarks: insp.remarks || '',
          photo_attachment_ids: insp.photo_attachment_ids || [],
          custom_fields: insp.custom_fields || {},
          readings: (insp.readings || []).map((r, idx) => ({
            seq: idx + 1,
            param_name: r.param_name,
            param_type: r.param_type,
            min_value: r.min_value ?? null,
            max_value: r.max_value ?? null,
            target_value: r.target_value || '',
            unit: r.unit || '',
            is_critical: r.is_critical,
            readings: Array.isArray(r.readings) && r.readings.length > 0 ? [...r.readings] : [''],
            remarks: r.remarks || '',
          })),
        })
        setUploadedPhotoPreview(
          (insp.photo_attachment_ids || []).map((id, idx) => ({
            id,
            url: insp.photo_urls?.[idx] || '',
          })),
        )
      } else {
        setEditingId(null)
        const defaultTpl = templates.find((t) => t.enabled) || templates[0] || null
        const defaultSamples = Math.max(1, Math.min(10, Math.round(defaultTpl?.default_sample_size || 3)))
        const srcType: QcSourceType = prefillSource?.sourceType || 'trade_order'
        const defaultInspType: QcInspectionType =
          srcType === 'purchase_receipt' || srcType === 'subcontract_receipt'
            ? 'iqc'
            : srcType === 'work_order' || srcType === 'job_card'
              ? 'ipqc'
              : 'oqc'

        setForm({
          inspection_type: defaultInspType,
          source_type: srcType,
          source_id: prefillSource?.sourceId ?? null,
          source_no: prefillSource?.sourceNo || '',
          item_id: 0,
          item_sku: '',
          item_name: '',
          supplier_id: null,
          supplier_name: '',
          customer_id: null,
          customer_name: '',
          batch_no: '',
          inspected_qty: 100,
          sample_size: defaultSamples,
          passed_qty: 100,
          failed_qty: 0,
          template_id: defaultTpl?.id ?? null,
          inspector_id: null,
          manual_override: false,
          remarks: '',
          photo_attachment_ids: [],
          custom_fields: {},
          readings: defaultTpl
            ? (defaultTpl.params || []).map((p, idx) => ({
                seq: idx + 1,
                param_name: p.param_name,
                param_type: p.param_type,
                min_value: p.min_value ?? null,
                max_value: p.max_value ?? null,
                target_value: p.target_value || '',
                unit: p.unit || '',
                is_critical: p.is_critical,
                readings: buildInitialSamples(p.param_type, defaultSamples),
                remarks: p.method_notes || '',
              }))
            : [],
        })
        setUploadedPhotoPreview([])
      }
      setEditorOpen(true)
    },
    [prefillSource, templates],
  )

  useEffect(() => {
    if (autoCreateSignal && autoCreateSignal > 0 && canMutateCreate) {
      openEditor()
    }
  }, [autoCreateSignal, canMutateCreate, openEditor])

  const liveVerdict = useMemo(
    () => evaluateInspectionOverall(form.readings || []),
    [form.readings],
  )

  const updateReading = (idx: number, patch: Partial<ErpQcReadingInput>) => {
    setForm((prev) => ({
      ...prev,
      readings: (prev.readings || []).map((r, i) => (i === idx ? { ...r, ...patch } : r)),
    }))
  }

  const updateSampleCell = (rowIdx: number, sampleIdx: number, val: string | number) => {
    setForm((prev) => ({
      ...prev,
      readings: (prev.readings || []).map((r, i) => {
        if (i !== rowIdx) return r
        const nextSamples = [...(r.readings || [])]
        nextSamples[sampleIdx] = val
        return { ...r, readings: nextSamples }
      }),
    }))
  }

  const addSampleSlot = (rowIdx: number) => {
    setForm((prev) => ({
      ...prev,
      readings: (prev.readings || []).map((r, i) =>
        i === rowIdx && (r.readings?.length || 0) < 10
          ? { ...r, readings: [...(r.readings || []), ''] }
          : r,
      ),
    }))
  }

  const removeSampleSlot = (rowIdx: number, sampleIdx: number) => {
    setForm((prev) => ({
      ...prev,
      readings: (prev.readings || []).map((r, i) => {
        if (i !== rowIdx || (r.readings?.length || 0) <= 1) return r
        return { ...r, readings: r.readings.filter((_, sIdx) => sIdx !== sampleIdx) }
      }),
    }))
  }

  const handlePhotoUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    setUploadingPhoto(true)
    setError('')
    try {
      for (const file of Array.from(files)) {
        const uploaded = await uploadQcPhoto(file)
        if (uploaded) {
          setUploadedPhotoPreview((prev) => [...prev, uploaded])
          setForm((prev) => ({
            ...prev,
            photo_attachment_ids: [...(prev.photo_attachment_ids || []), uploaded.id],
          }))
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '上传检验照片失败')
    } finally {
      setUploadingPhoto(false)
    }
  }

  const saveInspection = async () => {
    if (!form.item_sku.trim() && !form.item_name.trim()) {
      setError('请填写或选择被检物料编码与品名')
      return
    }
    setSaving(true)
    setError('')
    try {
      const normalizedReadings: ErpQcReadingInput[] = (form.readings || [])
        .filter((r) => r.param_name.trim())
        .map((r, idx) => {
          const cleanedSamples = (r.readings || [])
            .map((v) => {
              if (r.param_type === 'numeric') {
                const s = String(v ?? '').trim()
                if (s === '') return null
                const n = Number(s)
                return Number.isFinite(n) ? n : null
              }
              const s = String(v ?? '').trim()
              return s === '' ? null : s
            })
            .filter((v): v is string | number => v !== null)

          return {
            ...r,
            seq: idx + 1,
            param_name: r.param_name.trim(),
            readings: cleanedSamples,
          }
        })

      const payload: ErpQcInspectionInput = {
        ...form,
        item_sku: form.item_sku.trim(),
        item_name: form.item_name.trim() || form.item_sku.trim(),
        readings: normalizedReadings,
      }
      const res = editingId
        ? await qcApi.updateInspection(editingId, payload)
        : await qcApi.createInspection(payload)
      if (res.code !== 0) {
        setError(res.message || '保存质量检验单失败')
        return
      }
      setEditorOpen(false)
      setNotice(editingId ? '质量检验单已更新' : '质量检验单已创建')
      await loadList()
      if (res.data) setSelected(res.data)
      onChanged?.()
    } finally {
      setSaving(false)
    }
  }

  const handleSubmitInspection = async () => {
    if (!selected) return
    setBusyAction('submit')
    setError('')
    try {
      const res = await qcApi.submitInspection(selected.id, {
        manual_override: submitManualOverride,
        override_result: submitManualOverride ? submitOverrideResult : undefined,
        remarks: submitRemarks.trim() || undefined,
      })
      if (res.code !== 0) {
        setError(res.message || '提交质量检验单失败')
        return
      }
      setSubmitModalOpen(false)
      setNotice(`质量检验单 ${selected.qc_no} 已提交并完成结果判定`)
      if (res.data) setSelected(res.data)
      await loadList()
      onChanged?.()
    } finally {
      setBusyAction('')
    }
  }

  const handleDelete = async (insp: ErpQcInspection) => {
    if (!window.confirm(`确认删除质量检验单 ${insp.qc_no}？`)) return
    const res = await qcApi.deleteInspection(insp.id)
    if (res.code !== 0) {
      setError(res.message || '删除质检单失败')
      return
    }
    if (selected?.id === insp.id) setSelected(null)
    setNotice(`已删除质量检验单 ${insp.qc_no}`)
    await loadList()
    onChanged?.()
  }

  const selectedIndex = useMemo(
    () => (selected ? inspections.findIndex((i) => i.id === selected.id) : -1),
    [inspections, selected],
  )

  const printableDoc = useMemo<PrintableDocumentData | null>(() => {
    if (!selected) return null
    const typeMeta = QC_TYPE_META[selected.inspection_type] || QC_TYPE_META.iqc
    const resultMeta = QC_RESULT_META[selected.result] || QC_RESULT_META.pending
    return {
      doctype: 'quality_inspection',
      docTitle: `质量检验报告 · ${typeMeta.label}`,
      docNo: selected.qc_no,
      docDate: (selected.inspected_at || selected.created_at)?.slice(0, 10),
      statusLabel: resultMeta.label,
      partyLabel: selected.supplier_name ? '供应商' : selected.customer_name ? '客户' : undefined,
      partyName: selected.supplier_name || selected.customer_name || undefined,
      metaFields: [
        { label: '被检物料', value: `[${selected.item_sku}] ${selected.item_name}` },
        { label: '关联源单', value: `${QC_SOURCE_LABELS[selected.source_type] || selected.source_type} ${selected.source_no || ''}` },
        { label: '送检 / 抽样数', value: `${fmtNum(selected.inspected_qty)} / ${fmtNum(selected.sample_size)}` },
        { label: '合格 / 不良数', value: `${fmtNum(selected.passed_qty)} / ${fmtNum(selected.failed_qty)}` },
        { label: '批次号', value: selected.batch_no || '-' },
        { label: '检验员', value: selected.inspector_name || '-' },
      ],
      items: (selected.readings || []).map((r) => ({
        name: r.param_name,
        spec: `标准：${formatToleranceText(r.param_type, r.min_value, r.max_value, r.target_value, r.unit)}`,
        uom: r.unit || '-',
        qty: r.readings?.length || 0,
        remark: `读数：${(r.readings || []).join(', ')} · 判定：${
          r.status === 'accepted' ? '合格' : r.status === 'rejected' ? '不合格' : '待判定'
        }`,
      })),
      remark: selected.remarks,
    }
  }, [selected])

  return (
    <div className="space-y-3.5">
      {error && <InlineBanner tone="error" message={error} onClose={() => setError('')} />}
      {notice && <InlineBanner tone="success" message={notice} onClose={() => setNotice('')} />}

      {!loading && inspections.length === 0 ? (
        <EmptyBox
          title="暂无质量检验单"
          description="支持来料检验 (IQC)、过程检验 (IPQC) 与出货检验 (OQC)，自动加载模板公差并在录入抽样读数时实时高亮合格/超差。"
          action={
            canMutateCreate && (
              <button type="button" onClick={() => openEditor()} className={BTN_PRIMARY}>
                <Plus className="h-3.5 w-3.5" />
                新建质检单
              </button>
            )
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          {/* Desktop Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200/80 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="px-4 py-3">质检单号 / 类型</th>
                  <th className="px-3 py-3">被检物料 / 批次</th>
                  <th className="px-3 py-3">关联源单 / 往来方</th>
                  <th className="px-3 py-3 text-right">送检 / 合格 / 不良</th>
                  <th className="px-3 py-3">单据状态 / 判定结论</th>
                  <th className="px-4 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {inspections.map((insp) => {
                  const tMeta = QC_TYPE_META[insp.inspection_type] || QC_TYPE_META.iqc
                  const rMeta = QC_RESULT_META[insp.result] || QC_RESULT_META.pending
                  return (
                    <tr
                      key={insp.id}
                      className="cursor-pointer transition hover:bg-slate-50/70"
                      onClick={() => void openDetail(insp.id)}
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-semibold text-[#2F567E]">{insp.qc_no}</span>
                          <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${tMeta.cls}`}>
                            {tMeta.short}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          {insp.template_name || '自定义检验项'}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-medium text-slate-900">{insp.item_name}</div>
                        <div className="font-mono text-[11px] text-slate-400">
                          {insp.item_sku}
                          {insp.batch_no ? ` · 批次 ${insp.batch_no}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="text-slate-700">
                          {QC_SOURCE_LABELS[insp.source_type] || insp.source_type}
                          {insp.source_no ? <span className="ml-1 font-mono text-[#2F567E]">{insp.source_no}</span> : null}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {insp.supplier_name || insp.customer_name || '-'}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums">
                        <span className="text-slate-700">{fmtNum(insp.inspected_qty)}</span>
                        {' / '}
                        <span className="text-emerald-700">{fmtNum(insp.passed_qty)}</span>
                        {' / '}
                        <span className={insp.failed_qty > 0 ? 'font-bold text-rose-600' : 'text-slate-400'}>
                          {fmtNum(insp.failed_qty)}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <DocumentStatusBadge docStatus={insp.doc_status} />
                          <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${rMeta.cls}`}>
                            <span className={`h-1.5 w-1.5 rounded-full ${rMeta.dot}`} />
                            {rMeta.label}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1">
                          {insp.result === 'rejected' && onCreateNcrFromInspection && !readOnly && (
                            <button
                              type="button"
                              onClick={() => onCreateNcrFromInspection(insp)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                            >
                              <FileWarning className="h-3.5 w-3.5" />
                              转 NCR
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void openDetail(insp.id)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-[#2F567E]"
                            title="查看检验详情"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Cards */}
          <div className="divide-y divide-slate-100 md:hidden">
            {inspections.map((insp) => {
              const tMeta = QC_TYPE_META[insp.inspection_type] || QC_TYPE_META.iqc
              const rMeta = QC_RESULT_META[insp.result] || QC_RESULT_META.pending
              return (
                <div key={insp.id} className="space-y-2 p-3.5" onClick={() => void openDetail(insp.id)}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-bold text-[#2F567E]">{insp.qc_no}</span>
                        <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${tMeta.cls}`}>
                          {tMeta.short}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-sm font-semibold text-slate-900">{insp.item_name}</div>
                      <div className="font-mono text-[11px] text-slate-400">
                        {insp.item_sku}
                        {insp.source_no ? ` · ${insp.source_no}` : ''}
                      </div>
                    </div>
                    <span className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${rMeta.cls}`}>
                      <span className={`h-1.5 w-1.5 rounded-full ${rMeta.dot}`} />
                      {rMeta.label}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs">
                    <DocumentStatusBadge docStatus={insp.doc_status} />
                    <span className="font-mono tabular-nums text-slate-600">
                      合格 {fmtNum(insp.passed_qty)} / 不良{' '}
                      <strong className={insp.failed_qty > 0 ? 'text-rose-600' : 'text-slate-700'}>
                        {fmtNum(insp.failed_qty)}
                      </strong>
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Inspection Detail Drawer */}
      <SlideDrawer
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? `${selected.qc_no} · ${selected.item_name}` : '质量检验单详情'}
        subtitle={
          selected
            ? `${QC_TYPE_META[selected.inspection_type]?.label || selected.inspection_type} · ${
                QC_SOURCE_LABELS[selected.source_type] || selected.source_type
              } ${selected.source_no || ''}`
            : ''
        }
        badge={
          selected && (
            <div className="flex items-center gap-1.5">
              <DocumentStatusBadge docStatus={selected.doc_status} />
              <span
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                  (QC_RESULT_META[selected.result] || QC_RESULT_META.pending).cls
                }`}
              >
                {(QC_RESULT_META[selected.result] || QC_RESULT_META.pending).label}
              </span>
            </div>
          )
        }
        hasPrev={selectedIndex > 0}
        hasNext={selectedIndex >= 0 && selectedIndex < inspections.length - 1}
        onPrev={() => selectedIndex > 0 && void openDetail(inspections[selectedIndex - 1].id)}
        onNext={() => selectedIndex < inspections.length - 1 && void openDetail(inspections[selectedIndex + 1].id)}
        headerActions={
          selected && (
            <>
              <button type="button" onClick={() => setPrintOpen(true)} className={BTN_SECONDARY}>
                <Printer className="h-3.5 w-3.5" />
                打印报告
              </button>
              {(selected.result === 'rejected' || selected.failed_qty > 0) &&
                onCreateNcrFromInspection &&
                !readOnly && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = selected
                      setSelected(null)
                      onCreateNcrFromInspection(target)
                    }}
                    className={BTN_AMBER}
                  >
                    <FileWarning className="h-3.5 w-3.5" />
                    发起 NCR 整改
                  </button>
                )}
              {selected.doc_status === 'draft' && canMutateWrite && (
                <button type="button" onClick={() => openEditor(selected)} className={BTN_SECONDARY}>
                  <PencilLine className="h-3.5 w-3.5" />
                  录入读数
                </button>
              )}
              {selected.doc_status === 'draft' && canMutateSubmit && (
                <button
                  type="button"
                  onClick={() => {
                    setSubmitManualOverride(selected.manual_override)
                    setSubmitOverrideResult('conditional')
                    setSubmitRemarks(selected.remarks || '')
                    setSubmitModalOpen(true)
                  }}
                  className={BTN_EMERALD}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  提交判定
                </button>
              )}
              {selected.doc_status === 'draft' && canMutateDelete && (
                <button type="button" onClick={() => void handleDelete(selected)} className={BTN_DANGER}>
                  <Trash2 className="h-3.5 w-3.5" />
                  删除
                </button>
              )}
            </>
          )
        }
      >
        {selected && (
          <div className="space-y-4">
            <DocumentNextActionBanner
              docStatus={selected.doc_status}
              message={
                selected.doc_status === 'draft'
                  ? '请点击「录入读数」填写各检验项抽样数值，确认公差判定后点击「提交判定」正式生效并计入 FPY 统计。'
                  : undefined
              }
            />

            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1 text-xs">
              {(
                [
                  ['readings', '抽样读数与公差判定'],
                  ['connections', '关联单据'],
                  ['timeline', '操作记录'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setDrawerTab(k)}
                  className={`rounded-md px-3 py-1.5 font-medium transition ${
                    drawerTab === k ? 'bg-[#2F567E] text-white' : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {drawerTab === 'readings' && (
              <div className="space-y-4">
                <section className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200/80 bg-white p-4 text-xs sm:grid-cols-4">
                  <div>
                    <div className="text-slate-400">送检总数</div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-slate-900">
                      {fmtNum(selected.inspected_qty)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">抽样数</div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-slate-800">
                      {fmtNum(selected.sample_size)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">合格数</div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-emerald-700">
                      {fmtNum(selected.passed_qty)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">不良数</div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-rose-600">
                      {fmtNum(selected.failed_qty)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">供应商 / 客户</div>
                    <div className="mt-0.5 font-medium text-slate-800">
                      {selected.supplier_name || selected.customer_name || '-'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">批次号</div>
                    <div className="mt-0.5 font-mono text-slate-800">{selected.batch_no || '-'}</div>
                  </div>
                  <div>
                    <div className="text-slate-400">检验员</div>
                    <div className="mt-0.5 font-medium text-slate-800">{selected.inspector_name || '-'}</div>
                  </div>
                  <div>
                    <div className="text-slate-400">检验时间</div>
                    <div className="mt-0.5 font-mono text-slate-600">
                      {fmtDateTime(selected.inspected_at || selected.created_at)}
                    </div>
                  </div>
                </section>

                {/* Readings Audit Card */}
                <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
                  <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-900">
                    检验参数抽样读数明细（绿=公差内合格 / 红=超差不合格）
                  </div>
                  <div className="divide-y divide-slate-100">
                    {(selected.readings || []).map((r) => (
                      <div key={r.id || r.seq} className="space-y-2 p-3.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-slate-900">{r.param_name}</span>
                            {r.is_critical && (
                              <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                                关键项
                              </span>
                            )}
                            <span className="font-mono text-[11px] text-slate-500">
                              标准：{formatToleranceText(r.param_type, r.min_value, r.max_value, r.target_value, r.unit)}
                            </span>
                          </div>
                          <span
                            className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                              r.status === 'accepted'
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : r.status === 'rejected'
                                  ? 'border-rose-200 bg-rose-50 text-rose-700'
                                  : 'border-slate-200 bg-slate-100 text-slate-600'
                            }`}
                          >
                            {r.status === 'accepted' ? '单项合格' : r.status === 'rejected' ? '超差不合格' : '待录数'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {(r.readings || []).map((val, sIdx) => {
                            const state = evaluateSampleValue(val, r.param_type, r.min_value, r.max_value)
                            const pillCls =
                              state === 'ok'
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                : state === 'fail'
                                  ? 'border-rose-300 bg-rose-50 text-rose-800 font-bold'
                                  : 'border-slate-200 bg-slate-50 text-slate-500'
                            return (
                              <span
                                key={sIdx}
                                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 font-mono text-[11px] ${pillCls}`}
                              >
                                <span className="text-[10px] opacity-65">#{sIdx + 1}</span>
                                <span>
                                  {r.param_type === 'pass_fail'
                                    ? state === 'ok'
                                      ? '合格'
                                      : state === 'fail'
                                        ? '不合格'
                                        : String(val)
                                    : `${val}${r.unit ? ` ${r.unit}` : ''}`}
                                </span>
                              </span>
                            )
                          })}
                          {r.param_type === 'numeric' && r.measured_avg !== null && r.measured_avg !== undefined && (
                            <span className="ml-auto font-mono text-[11px] text-slate-500">
                              均值 {fmtNum(r.measured_avg, 3)}
                              {r.measured_min !== undefined && r.measured_max !== undefined
                                ? `（${fmtNum(r.measured_min, 3)} ~ ${fmtNum(r.measured_max, 3)}）`
                                : ''}
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                {/* Attached Photos */}
                {Array.isArray(selected.photo_urls) && selected.photo_urls.length > 0 && (
                  <section className="rounded-xl border border-slate-200/80 bg-white p-4">
                    <div className="mb-2.5 text-xs font-semibold text-slate-900">
                      现场验货照片（{selected.photo_urls.length} 张）
                    </div>
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                      {selected.photo_urls.map((url, idx) => (
                        <a
                          key={idx}
                          href={resolveApiPath(url)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="group overflow-hidden rounded-lg border border-slate-200 bg-slate-50"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={resolveApiPath(url)}
                            alt={`验货照片 ${idx + 1}`}
                            className="aspect-square w-full object-cover transition group-hover:scale-105"
                          />
                        </a>
                      ))}
                    </div>
                  </section>
                )}

                <CustomFieldsSection doctype="quality_inspection" value={selected.custom_fields} readOnly />
              </div>
            )}

            {drawerTab === 'connections' && (
              <DocumentConnectionsBar
                doctype="quality_inspection"
                docId={selected.id}
                docNo={selected.qc_no}
                targets={[
                  { doctype: 'trade_order', label: '外贸订单', module_key: 'trade', disableCreate: true },
                  { doctype: 'work_order', label: '生产工单', module_key: 'manufacturing', disableCreate: true },
                  { doctype: 'purchase_receipt', label: '采购入库单', module_key: 'wms', disableCreate: true },
                  { doctype: 'delivery_note', label: '销售出库单', module_key: 'wms', disableCreate: true },
                ]}
              />
            )}

            {drawerTab === 'timeline' && (
              <DocumentTimeline doctype="quality_inspection" docId={selected.id} />
            )}
          </div>
        )}
      </SlideDrawer>

      {/* Create / Edit Inspection Modal with Live Multi-Sample Tolerance Matrix */}
      <FormModal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingId ? '编辑质量检验单与抽样读数' : '新建质量检验单 (IQC / IPQC / OQC)'}
        subtitle="选择检验模板自动加载公差参数，录入多抽样数值实时高亮合格（绿）或超差（红）"
        size="xl"
        footer={
          <>
            <button type="button" onClick={() => setEditorOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button type="button" disabled={saving} onClick={() => void saveInspection()} className={BTN_PRIMARY}>
              {saving ? '保存中...' : '保存质检单'}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          {/* Live Auto-Evaluation Status Banner */}
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
              liveVerdict.result === 'accepted'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : liveVerdict.result === 'rejected'
                  ? 'border-rose-200 bg-rose-50 text-rose-900'
                  : 'border-sky-200 bg-sky-50 text-[#224264]'
            }`}
          >
            <div className="flex items-center gap-2 font-semibold">
              {liveVerdict.result === 'accepted' ? (
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
              ) : liveVerdict.result === 'rejected' ? (
                <AlertTriangle className="h-4 w-4 text-rose-600" />
              ) : (
                <ShieldAlert className="h-4 w-4 text-[#2F567E]" />
              )}
              <span>
                {liveVerdict.result === 'accepted'
                  ? '实时自动判定：全部检验参数均在公差范围内（合格）'
                  : liveVerdict.result === 'rejected'
                    ? `实时自动判定：发现 ${liveVerdict.failedCount} 项参数超差/不合格${
                        liveVerdict.criticalFailedCount > 0 ? `（含 ${liveVerdict.criticalFailedCount} 项关键缺陷）` : ''
                      }`
                    : `已录入 ${liveVerdict.evaluatedCount} / ${form.readings?.length || 0} 项参数，录入完整后自动给出综合判定`}
              </span>
            </div>
            <span className="font-mono text-[11px] opacity-80">
              绿色=公差内 · 红色=超差
            </span>
          </div>

          {/* Core Header Form */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className={LABEL_CLS}>检验类型 *</label>
              <select
                value={form.inspection_type}
                onChange={(e) =>
                  setForm((f) => ({ ...f, inspection_type: e.target.value as QcInspectionType }))
                }
                className={SELECT_CLS}
              >
                <option value="iqc">来料检验 (IQC)</option>
                <option value="ipqc">过程检验 (IPQC)</option>
                <option value="oqc">出货检验 (OQC)</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className={LABEL_CLS}>套用检验标准模板（自动加载公差参数）</label>
              <select
                value={form.template_id ?? ''}
                onChange={(e) => applyTemplateToForm(e.target.value ? Number(e.target.value) : null)}
                className={SELECT_CLS}
              >
                <option value="">不套用模板（自定义参数）</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    [{QC_TYPE_META[t.inspection_type]?.short || '通用'}] {t.name} ({t.params?.length || 0}项)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={LABEL_CLS}>来源业务单类型</label>
              <select
                value={form.source_type}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    source_type: e.target.value as QcSourceType,
                    source_id: null,
                    source_no: '',
                  }))
                }
                className={SELECT_CLS}
              >
                {Object.entries(QC_SOURCE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            {/* Source Document Picker / Input */}
            <div className="sm:col-span-2">
              <label className={LABEL_CLS}>关联源单编号（外贸订单 / 工单 / 出入库单）</label>
              {form.source_type === 'trade_order' && tradeOrders.length > 0 ? (
                <select
                  value={form.source_id ?? ''}
                  onChange={(e) => {
                    const id = e.target.value ? Number(e.target.value) : null
                    const found = tradeOrders.find((t) => t.id === id)
                    setForm((f) => ({
                      ...f,
                      source_id: id,
                      source_no: found?.order_no || '',
                      customer_name: found?.customer_name || f.customer_name,
                    }))
                  }}
                  className={SELECT_CLS}
                >
                  <option value="">选择外贸订单...</option>
                  {tradeOrders.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.order_no}
                      {o.customer_name ? ` · ${o.customer_name}` : ''}
                    </option>
                  ))}
                </select>
              ) : form.source_type === 'work_order' && workOrders.length > 0 ? (
                <select
                  value={form.source_id ?? ''}
                  onChange={(e) => {
                    const id = e.target.value ? Number(e.target.value) : null
                    const found = workOrders.find((w) => w.id === id)
                    setForm((f) => ({
                      ...f,
                      source_id: id,
                      source_no: found?.wo_no || '',
                      item_id: found?.item_id || f.item_id,
                      item_sku: found?.item_sku || f.item_sku,
                      item_name: found?.item_name || f.item_name,
                      inspected_qty: found?.planned_qty || f.inspected_qty,
                    }))
                  }}
                  className={SELECT_CLS}
                >
                  <option value="">选择生产工单...</option>
                  {workOrders.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.wo_no} · [{w.item_sku}] {w.item_name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={form.source_no || ''}
                  onChange={(e) => setForm((f) => ({ ...f, source_no: e.target.value }))}
                  placeholder="输入关联单号，如 PR-2026-0001 / DN-2026-0001"
                  className={INPUT_CLS}
                />
              )}
            </div>

            {items.length > 0 && (
              <div className="sm:col-span-2">
                <label className={LABEL_CLS}>从物料主档选料（选填）</label>
                <select
                  value={form.item_id || ''}
                  onChange={(e) => {
                    const found = items.find((i) => i.id === Number(e.target.value))
                    if (found) {
                      setForm((f) => ({
                        ...f,
                        item_id: found.id,
                        item_sku: found.item_code,
                        item_name: found.item_name,
                      }))
                    }
                  }}
                  className={SELECT_CLS}
                >
                  <option value="">手工填写或选择物料库 SKU...</option>
                  {items.map((it) => (
                    <option key={it.id} value={it.id}>
                      [{it.item_code}] {it.item_name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className={LABEL_CLS}>物料 SKU *</label>
              <input
                type="text"
                value={form.item_sku}
                onChange={(e) => setForm((f) => ({ ...f, item_sku: e.target.value }))}
                placeholder="如 SKU-1001"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>物料名称 *</label>
              <input
                type="text"
                value={form.item_name}
                onChange={(e) => setForm((f) => ({ ...f, item_name: e.target.value }))}
                placeholder="如 产品名称"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>供应商（来料检验选填）</label>
              <select
                value={form.supplier_id ?? ''}
                onChange={(e) => {
                  const id = e.target.value ? Number(e.target.value) : null
                  const found = suppliers.find((s) => s.id === id)
                  setForm((f) => ({ ...f, supplier_id: id, supplier_name: found?.name || '' }))
                }}
                className={SELECT_CLS}
              >
                <option value="">不指定供应商</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={LABEL_CLS}>批次号（选填）</label>
              <input
                type="text"
                value={form.batch_no || ''}
                onChange={(e) => setForm((f) => ({ ...f, batch_no: e.target.value }))}
                placeholder="如 BATCH-202612"
                className={INPUT_CLS}
              />
            </div>

            <div>
              <label className={LABEL_CLS}>送检批量</label>
              <input
                type="number"
                min="0"
                value={form.inspected_qty}
                onChange={(e) => {
                  const qty = Number(e.target.value) || 0
                  setForm((f) => ({
                    ...f,
                    inspected_qty: qty,
                    passed_qty: Math.max(0, qty - (f.failed_qty || 0)),
                  }))
                }}
                className={`${INPUT_CLS} tabular-nums`}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>抽样数</label>
              <input
                type="number"
                min="1"
                value={form.sample_size}
                onChange={(e) => setForm((f) => ({ ...f, sample_size: Number(e.target.value) || 1 }))}
                className={`${INPUT_CLS} tabular-nums`}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>合格数量</label>
              <input
                type="number"
                min="0"
                value={form.passed_qty}
                onChange={(e) => setForm((f) => ({ ...f, passed_qty: Number(e.target.value) || 0 }))}
                className={`${INPUT_CLS} tabular-nums`}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>不良数量</label>
              <input
                type="number"
                min="0"
                value={form.failed_qty}
                onChange={(e) => {
                  const failed = Number(e.target.value) || 0
                  setForm((f) => ({
                    ...f,
                    failed_qty: failed,
                    passed_qty: Math.max(0, (f.inspected_qty || 0) - failed),
                  }))
                }}
                className={`${INPUT_CLS} tabular-nums`}
              />
            </div>
          </div>

          {/* Multi-Sample Readings Interactive Matrix */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold text-slate-900">
                检验项目与多抽样实测读数（实时高亮公差内绿 / 超差红）
              </h4>
              <button
                type="button"
                onClick={() =>
                  setForm((prev) => ({
                    ...prev,
                    readings: [
                      ...(prev.readings || []),
                      {
                        seq: (prev.readings?.length || 0) + 1,
                        param_name: '',
                        param_type: 'numeric',
                        min_value: null,
                        max_value: null,
                        target_value: '',
                        unit: '',
                        is_critical: false,
                        readings: ['', '', ''],
                        remarks: '',
                      },
                    ],
                  }))
                }
                className={BTN_SECONDARY}
              >
                <Plus className="h-3.5 w-3.5" />
                添加检验项
              </button>
            </div>

            {(form.readings || []).length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-xs text-slate-400">
                请选择上方检验模板自动带出参数，或点击「添加检验项」手工新增。
              </div>
            ) : (
              <div className="space-y-2.5">
                {(form.readings || []).map((row, rowIdx) => {
                  const ev = evaluateReadingRow(row)
                  const rowBorder =
                    ev.status === 'rejected'
                      ? 'border-rose-200 bg-rose-50/25'
                      : ev.status === 'accepted'
                        ? 'border-emerald-200 bg-emerald-50/20'
                        : 'border-slate-200/80 bg-slate-50/40'

                  return (
                    <div key={rowIdx} className={`space-y-2.5 rounded-xl border p-3 ${rowBorder}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded bg-slate-200/70 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-600">
                            #{rowIdx + 1}
                          </span>
                          <input
                            type="text"
                            value={row.param_name}
                            onChange={(e) => updateReading(rowIdx, { param_name: e.target.value })}
                            placeholder="检验项名称"
                            className="h-8 w-44 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-900 outline-none focus:border-[#2F567E]"
                          />
                          <select
                            value={row.param_type}
                            onChange={(e) =>
                              updateReading(rowIdx, {
                                param_type: e.target.value as QcParamType,
                                readings: buildInitialSamples(e.target.value as QcParamType, 3),
                              })
                            }
                            className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none"
                          >
                            <option value="numeric">定量公差</option>
                            <option value="pass_fail">定性判定</option>
                            <option value="text">文本</option>
                          </select>

                          {row.param_type === 'numeric' && (
                            <div className="inline-flex items-center gap-1 text-xs">
                              <span className="text-[11px] text-slate-400">公差：</span>
                              <input
                                type="number"
                                step="any"
                                value={row.min_value ?? ''}
                                onChange={(e) =>
                                  updateReading(rowIdx, {
                                    min_value: e.target.value === '' ? null : Number(e.target.value),
                                  })
                                }
                                placeholder="下限"
                                className="h-8 w-16 rounded border border-slate-200 bg-white px-1.5 text-center font-mono text-xs tabular-nums"
                              />
                              <span className="text-slate-400">~</span>
                              <input
                                type="number"
                                step="any"
                                value={row.max_value ?? ''}
                                onChange={(e) =>
                                  updateReading(rowIdx, {
                                    max_value: e.target.value === '' ? null : Number(e.target.value),
                                  })
                                }
                                placeholder="上限"
                                className="h-8 w-16 rounded border border-slate-200 bg-white px-1.5 text-center font-mono text-xs tabular-nums"
                              />
                              <span className="text-[11px] text-slate-500">{row.unit}</span>
                            </div>
                          )}

                          {row.is_critical && (
                            <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                              关键必检
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                              ev.status === 'accepted'
                                ? 'border-emerald-300 bg-emerald-100 text-emerald-800'
                                : ev.status === 'rejected'
                                  ? 'border-rose-300 bg-rose-100 text-rose-800'
                                  : 'border-slate-200 bg-white text-slate-500'
                            }`}
                          >
                            {ev.status === 'accepted'
                              ? '合格'
                              : ev.status === 'rejected'
                                ? `超差 (${ev.failCount}处)`
                                : '待录数'}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setForm((prev) => ({
                                ...prev,
                                readings: (prev.readings || []).filter((_, i) => i !== rowIdx),
                              }))
                            }
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            aria-label="删除检验项"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Multi-Sample Inputs */}
                      <div className="flex flex-wrap items-center gap-2">
                        {(row.readings || []).map((sampleVal, sIdx) => {
                          const state = evaluateSampleValue(
                            sampleVal,
                            row.param_type,
                            row.min_value,
                            row.max_value,
                          )

                          if (row.param_type === 'numeric') {
                            const toneCls =
                              state === 'ok'
                                ? 'border-emerald-400 bg-emerald-50 text-emerald-900 ring-1 ring-emerald-200'
                                : state === 'fail'
                                  ? 'border-rose-400 bg-rose-50 text-rose-900 font-bold ring-1 ring-rose-200'
                                  : 'border-slate-200 bg-white text-slate-800'
                            return (
                              <div key={sIdx} className="inline-flex items-center gap-1">
                                <div className="relative">
                                  <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[10px] text-slate-400">
                                    #{sIdx + 1}
                                  </span>
                                  <input
                                    type="number"
                                    step="any"
                                    value={sampleVal === null || sampleVal === undefined ? '' : String(sampleVal)}
                                    onChange={(e) => updateSampleCell(rowIdx, sIdx, e.target.value)}
                                    placeholder="读数"
                                    className={`h-9 w-24 rounded-lg border pl-7 pr-2 font-mono text-xs tabular-nums outline-none transition ${toneCls}`}
                                  />
                                </div>
                                {(row.readings?.length || 0) > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => removeSampleSlot(rowIdx, sIdx)}
                                    className="text-slate-300 hover:text-rose-500"
                                    aria-label="删除抽样"
                                  >
                                    <X className="h-3 w-3" />
                                  </button>
                                )}
                              </div>
                            )
                          }

                          if (row.param_type === 'pass_fail') {
                            return (
                              <div
                                key={sIdx}
                                className="inline-flex items-center overflow-hidden rounded-lg border border-slate-200 bg-white text-xs"
                              >
                                <span className="bg-slate-50 px-1.5 py-1.5 text-[10px] text-slate-400">
                                  #{sIdx + 1}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => updateSampleCell(rowIdx, sIdx, 'pass')}
                                  className={`px-2.5 py-1.5 font-medium transition ${
                                    state === 'ok'
                                      ? 'bg-emerald-600 text-white'
                                      : 'text-slate-600 hover:bg-emerald-50'
                                  }`}
                                >
                                  合格
                                </button>
                                <button
                                  type="button"
                                  onClick={() => updateSampleCell(rowIdx, sIdx, 'fail')}
                                  className={`border-l border-slate-200 px-2.5 py-1.5 font-medium transition ${
                                    state === 'fail'
                                      ? 'bg-rose-600 text-white'
                                      : 'text-slate-600 hover:bg-rose-50'
                                  }`}
                                >
                                  不合格
                                </button>
                              </div>
                            )
                          }

                          return (
                            <input
                              key={sIdx}
                              type="text"
                              value={String(sampleVal ?? '')}
                              onChange={(e) => updateSampleCell(rowIdx, sIdx, e.target.value)}
                              placeholder="填写检验记录..."
                              className="h-9 min-w-[200px] flex-1 rounded-lg border border-slate-200 bg-white px-3 text-xs outline-none focus:border-[#2F567E]"
                            />
                          )
                        })}

                        {row.param_type !== 'text' && (row.readings?.length || 0) < 10 && (
                          <button
                            type="button"
                            onClick={() => addSampleSlot(rowIdx)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-dashed border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-500 hover:border-[#2F567E] hover:text-[#2F567E]"
                          >
                            <Plus className="h-3 w-3" />
                            加抽样
                          </button>
                        )}

                        {row.param_type === 'numeric' && ev.avg !== null && (
                          <span className="ml-auto font-mono text-[11px] text-slate-500">
                            均值 {fmtNum(ev.avg, 3)}
                            {row.unit ? ` ${row.unit}` : ''}
                          </span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* Photo Upload + Inspector + Remarks */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={LABEL_CLS}>检验员（选填）</label>
              <select
                value={form.inspector_id ?? ''}
                onChange={(e) =>
                  setForm((f) => ({ ...f, inspector_id: e.target.value ? Number(e.target.value) : null }))
                }
                className={SELECT_CLS}
              >
                <option value="">当前登录人</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.username}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={LABEL_CLS}>上传验货现场照片（支持多图）</label>
              <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50/70 px-3 text-xs font-medium text-slate-600 hover:border-[#2F567E] hover:text-[#2F567E]">
                {uploadingPhoto ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Camera className="h-3.5 w-3.5" />
                )}
                <span>{uploadingPhoto ? '上传中...' : '选择并上传检验照片'}</span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => void handlePhotoUpload(e.target.files)}
                />
              </label>
            </div>

            {uploadedPhotoPreview.length > 0 && (
              <div className="flex flex-wrap gap-2 sm:col-span-2">
                {uploadedPhotoPreview.map((ph, idx) => (
                  <div key={ph.id} className="relative h-16 w-16 overflow-hidden rounded-lg border border-slate-200">
                    {ph.url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={resolveApiPath(ph.url)} alt="验货图" className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full items-center justify-center bg-slate-100 text-[10px] text-slate-400">
                        #{ph.id}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setUploadedPhotoPreview((prev) => prev.filter((_, i) => i !== idx))
                        setForm((prev) => ({
                          ...prev,
                          photo_attachment_ids: (prev.photo_attachment_ids || []).filter((id) => id !== ph.id),
                        }))
                      }}
                      className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-slate-900/70 text-white"
                      aria-label="移除照片"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="sm:col-span-2">
              <label className={LABEL_CLS}>检验结论备注（选填）</label>
              <textarea
                rows={2}
                value={form.remarks || ''}
                onChange={(e) => setForm((f) => ({ ...f, remarks: e.target.value }))}
                placeholder="填写不良位置描述、包装情况或让步建议"
                className={TEXTAREA_CLS}
              />
            </div>
          </div>

          <CustomFieldsSection
            doctype="quality_inspection"
            value={form.custom_fields}
            onChange={(next) => setForm((f) => ({ ...f, custom_fields: next }))}
          />
        </div>
      </FormModal>

      {/* Submit Inspection Modal */}
      <FormModal
        open={submitModalOpen}
        onClose={() => setSubmitModalOpen(false)}
        title={`提交质量检验单 · ${selected?.qc_no || ''}`}
        subtitle="提交后服务端将自动校验全部抽样公差并计算最终检验结论"
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setSubmitModalOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button
              type="button"
              disabled={busyAction === 'submit'}
              onClick={() => void handleSubmitInspection()}
              className={BTN_EMERALD}
            >
              {busyAction === 'submit' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              确认提交
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 p-2.5">
            <input
              type="checkbox"
              checked={submitManualOverride}
              onChange={(e) => setSubmitManualOverride(e.target.checked)}
              className="h-4 w-4 accent-[#2F567E]"
            />
            <span className="font-medium text-slate-800">开启人工覆核判定（覆盖自动公差判定结果）</span>
          </label>
          {submitManualOverride && (
            <div>
              <label className={LABEL_CLS}>人工覆核结论</label>
              <select
                value={submitOverrideResult}
                onChange={(e) =>
                  setSubmitOverrideResult(e.target.value as 'accepted' | 'rejected' | 'conditional')
                }
                className={SELECT_CLS}
              >
                <option value="accepted">判定合格放行</option>
                <option value="conditional">特采 / 让步接收</option>
                <option value="rejected">判定不合格拒收</option>
              </select>
            </div>
          )}
          <div>
            <label className={LABEL_CLS}>提交备注（选填）</label>
            <textarea
              rows={2}
              value={submitRemarks}
              onChange={(e) => setSubmitRemarks(e.target.value)}
              placeholder="可填写审批或放行说明"
              className={TEXTAREA_CLS}
            />
          </div>
        </div>
      </FormModal>

      <EnterprisePrintModal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        document={printableDoc}
        moduleKey="quality"
        allowPrices={false}
      />
    </div>
  )
}
