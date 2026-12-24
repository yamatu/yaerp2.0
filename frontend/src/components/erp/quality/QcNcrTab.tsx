'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Camera,
  CheckCircle2,
  Eye,
  Loader2,
  PencilLine,
  Plus,
  Printer,
  Trash2,
  X,
} from 'lucide-react'
import {
  DocumentConnectionsBar,
  DocumentTimeline,
  EnterprisePrintModal,
  type PrintableDocumentData,
} from '@/components/platform'
import { resolveApiPath } from '@/lib/api'
import { qcApi, uploadQcPhoto } from '@/lib/erp/mfgQcApi'
import type {
  ErpQcInspection,
  ErpQcNcr,
  ErpQcNcrInput,
  LookupItemOption,
  LookupSupplierOption,
  LookupUserOption,
  QcNcrCloseRequest,
  QcNcrDisposition,
  QcNcrSeverity,
  QcNcrStatus,
} from '@/types/erpMfgQc'
import {
  BTN_DANGER,
  BTN_EMERALD,
  BTN_PRIMARY,
  BTN_SECONDARY,
  EmptyBox,
  fmtDate,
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
  DEFECT_CATEGORIES,
  NCR_DISPOSITION_META,
  NCR_SEVERITY_META,
  NCR_STATUS_META,
} from './qcShared'

export interface QcNcrTabProps {
  search: string
  statusFilter: string
  items: LookupItemOption[]
  suppliers: LookupSupplierOption[]
  users: LookupUserOption[]
  canCreate: boolean
  canWrite: boolean
  canDelete: boolean
  canSubmit: boolean
  readOnly: boolean
  prefillInspection?: ErpQcInspection | null
  onClearPrefill?: () => void
  onChanged?: () => void
}

export function QcNcrTab({
  search,
  statusFilter,
  items,
  suppliers,
  users,
  canCreate,
  canWrite,
  canDelete,
  canSubmit,
  readOnly,
  prefillInspection,
  onClearPrefill,
  onChanged,
}: QcNcrTabProps) {
  const [ncrs, setNcrs] = useState<ErpQcNcr[]>([])
  const [severityFilter, setSeverityFilter] = useState('')
  const [dispositionFilter, setDispositionFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busyAction, setBusyAction] = useState('')

  // Detail Drawer
  const [selected, setSelected] = useState<ErpQcNcr | null>(null)
  const [drawerTab, setDrawerTab] = useState<'capa' | 'connections' | 'timeline'>('capa')
  const [printOpen, setPrintOpen] = useState(false)

  // Close CAPA Modal
  const [closeOpen, setCloseOpen] = useState(false)
  const [closeReq, setCloseReq] = useState<QcNcrCloseRequest>({
    disposition: 'rework',
    root_cause: '',
    corrective_action: '',
    preventive_action: '',
  })

  // Create / Edit Modal
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [photoPreviews, setPhotoPreviews] = useState<Array<{ id: number; url: string }>>([])
  const [form, setForm] = useState<ErpQcNcrInput>({
    qc_inspection_id: null,
    source_type: 'manual',
    source_id: null,
    source_no: '',
    item_id: 0,
    item_sku: '',
    item_name: '',
    supplier_id: null,
    supplier_name: '',
    severity: 'major',
    defect_category: '外观不良',
    defect_description: '',
    defect_qty: 1,
    disposition: 'pending',
    root_cause: '',
    corrective_action: '',
    preventive_action: '',
    owner_id: null,
    due_date: null,
    photo_attachment_ids: [],
    status: 'open',
  })

  const canMutateCreate = canCreate && !readOnly
  const canMutateWrite = canWrite && !readOnly
  const canMutateDelete = canDelete && !readOnly
  const canMutateSubmit = canSubmit && !readOnly

  const loadList = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await qcApi.listNcrs({
        search: search || undefined,
        status: statusFilter || undefined,
        severity: severityFilter || undefined,
        disposition: dispositionFilter || undefined,
      })
      if (res.code !== 0) {
        setError(res.message || '加载不合格品报告失败')
        return
      }
      setNcrs(Array.isArray(res.data) ? res.data : [])
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载不合格品报告失败')
    } finally {
      setLoading(false)
    }
  }, [dispositionFilter, search, severityFilter, statusFilter])

  useEffect(() => {
    void loadList()
  }, [loadList])

  const openEditor = useCallback((ncr?: ErpQcNcr) => {
    if (ncr) {
      setEditingId(ncr.id)
      setForm({
        qc_inspection_id: ncr.qc_inspection_id ?? null,
        source_type: ncr.source_type || 'manual',
        source_id: ncr.source_id ?? null,
        source_no: ncr.source_no || '',
        item_id: ncr.item_id,
        item_sku: ncr.item_sku,
        item_name: ncr.item_name,
        supplier_id: ncr.supplier_id ?? null,
        supplier_name: ncr.supplier_name || '',
        customer_id: ncr.customer_id ?? null,
        severity: ncr.severity,
        defect_category: ncr.defect_category || '外观不良',
        defect_description: ncr.defect_description || '',
        defect_qty: ncr.defect_qty,
        disposition: ncr.disposition,
        root_cause: ncr.root_cause || '',
        corrective_action: ncr.corrective_action || '',
        preventive_action: ncr.preventive_action || '',
        owner_id: ncr.owner_id ?? null,
        due_date: ncr.due_date ? fmtDate(ncr.due_date) : null,
        photo_attachment_ids: ncr.photo_attachment_ids || [],
        status: ncr.status,
      })
      setPhotoPreviews(
        (ncr.photo_attachment_ids || []).map((id, idx) => ({ id, url: ncr.photo_urls?.[idx] || '' })),
      )
    } else {
      setEditingId(null)
      setForm({
        qc_inspection_id: null,
        source_type: 'manual',
        source_id: null,
        source_no: '',
        item_id: 0,
        item_sku: '',
        item_name: '',
        supplier_id: null,
        supplier_name: '',
        severity: 'major',
        defect_category: '外观不良',
        defect_description: '',
        defect_qty: 1,
        disposition: 'rework',
        root_cause: '',
        corrective_action: '',
        preventive_action: '',
        owner_id: null,
        due_date: null,
        photo_attachment_ids: [],
        status: 'open',
      })
      setPhotoPreviews([])
    }
    setEditorOpen(true)
  }, [])

  // Prefill from failed QC inspection
  useEffect(() => {
    if (!prefillInspection || !canMutateCreate) return
    setEditingId(null)
    const failedParams = (prefillInspection.readings || [])
      .filter((r) => r.status === 'rejected')
      .map((r) => r.param_name)
      .join('、')
    setForm({
      qc_inspection_id: prefillInspection.id,
      source_type: prefillInspection.source_type,
      source_id: prefillInspection.source_id ?? null,
      source_no: prefillInspection.source_no || prefillInspection.qc_no,
      item_id: prefillInspection.item_id,
      item_sku: prefillInspection.item_sku,
      item_name: prefillInspection.item_name,
      supplier_id: prefillInspection.supplier_id ?? null,
      supplier_name: prefillInspection.supplier_name || '',
      customer_id: prefillInspection.customer_id ?? null,
      severity: 'major',
      defect_category: failedParams ? '尺寸超差' : '外观不良',
      defect_description: failedParams
        ? `质检单 ${prefillInspection.qc_no} 不合格项：${failedParams}`
        : `关联质检单 ${prefillInspection.qc_no} 判定不合格`,
      defect_qty: prefillInspection.failed_qty > 0 ? prefillInspection.failed_qty : 1,
      disposition: prefillInspection.inspection_type === 'iqc' ? 'return_to_supplier' : 'rework',
      root_cause: '',
      corrective_action: '',
      preventive_action: '',
      owner_id: null,
      due_date: null,
      photo_attachment_ids: prefillInspection.photo_attachment_ids || [],
      status: 'open',
    })
    setPhotoPreviews(
      (prefillInspection.photo_attachment_ids || []).map((id, idx) => ({
        id,
        url: prefillInspection.photo_urls?.[idx] || '',
      })),
    )
    setEditorOpen(true)
    onClearPrefill?.()
  }, [canMutateCreate, onClearPrefill, prefillInspection])

  const openDetail = async (id: number) => {
    setDrawerTab('capa')
    const res = await qcApi.getNcr(id)
    if (res.code === 0 && res.data) {
      setSelected(res.data)
    } else {
      setError(res.message || '获取不合格品报告失败')
    }
  }

  const handlePhotoUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    setUploading(true)
    try {
      for (const file of Array.from(files)) {
        const up = await uploadQcPhoto(file)
        if (up) {
          setPhotoPreviews((prev) => [...prev, up])
          setForm((prev) => ({
            ...prev,
            photo_attachment_ids: [...(prev.photo_attachment_ids || []), up.id],
          }))
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '照片上传失败')
    } finally {
      setUploading(false)
    }
  }

  const saveNcr = async () => {
    if (!form.item_sku.trim() && !form.item_name.trim()) {
      setError('请填写涉及物料编码或名称')
      return
    }
    if (!form.defect_description.trim()) {
      setError('请填写不合格现象描述')
      return
    }
    setSaving(true)
    setError('')
    try {
      const payload: ErpQcNcrInput = {
        ...form,
        item_sku: form.item_sku.trim(),
        item_name: form.item_name.trim() || form.item_sku.trim(),
        defect_description: form.defect_description.trim(),
      }
      const res = editingId ? await qcApi.updateNcr(editingId, payload) : await qcApi.createNcr(payload)
      if (res.code !== 0) {
        setError(res.message || '保存不合格品报告失败')
        return
      }
      setEditorOpen(false)
      setNotice(editingId ? '不合格品报告已更新' : '已登记不合格品报告 (NCR)')
      await loadList()
      if (res.data) setSelected(res.data)
      onChanged?.()
    } finally {
      setSaving(false)
    }
  }

  const openCloseCapaModal = (ncr: ErpQcNcr) => {
    setCloseReq({
      disposition: ncr.disposition === 'pending' ? 'rework' : ncr.disposition,
      root_cause: ncr.root_cause || '',
      corrective_action: ncr.corrective_action || '',
      preventive_action: ncr.preventive_action || '',
    })
    setCloseOpen(true)
  }

  const submitCloseCapa = async () => {
    if (!selected) return
    if (!closeReq.root_cause.trim() || !closeReq.corrective_action.trim()) {
      setError('闭环 NCR 必须填写完整的根因分析与纠正措施')
      return
    }
    setBusyAction('close')
    setError('')
    try {
      const res = await qcApi.closeNcr(selected.id, {
        ...closeReq,
        root_cause: closeReq.root_cause.trim(),
        corrective_action: closeReq.corrective_action.trim(),
        preventive_action: closeReq.preventive_action?.trim() || '',
      })
      if (res.code !== 0) {
        setError(res.message || '闭环整改失败')
        return
      }
      setCloseOpen(false)
      setNotice(`NCR ${selected.ncr_no} 已完成 CAPA 整改闭环`)
      if (res.data) setSelected(res.data)
      await loadList()
      onChanged?.()
    } finally {
      setBusyAction('')
    }
  }

  const handleDelete = async (ncr: ErpQcNcr) => {
    if (!window.confirm(`确认删除不合格品报告 ${ncr.ncr_no}？`)) return
    const res = await qcApi.deleteNcr(ncr.id)
    if (res.code !== 0) {
      setError(res.message || '删除失败')
      return
    }
    if (selected?.id === ncr.id) setSelected(null)
    setNotice(`已删除不合格品报告 ${ncr.ncr_no}`)
    await loadList()
    onChanged?.()
  }

  const printableDoc = useMemo<PrintableDocumentData | null>(() => {
    if (!selected) return null
    return {
      doctype: 'quality_inspection',
      docTitle: '不合格品处理与 CAPA 整改报告 (NCR)',
      docNo: selected.ncr_no,
      docDate: selected.created_at?.slice(0, 10),
      statusLabel: NCR_STATUS_META[selected.status]?.label || selected.status,
      partyLabel: selected.supplier_name ? '责任供应商' : undefined,
      partyName: selected.supplier_name || undefined,
      metaFields: [
        { label: '物料', value: `[${selected.item_sku}] ${selected.item_name}` },
        { label: '缺陷等级', value: NCR_SEVERITY_META[selected.severity]?.label || selected.severity },
        { label: '缺陷分类', value: selected.defect_category },
        { label: '不良数量', value: fmtNum(selected.defect_qty) },
        { label: '处置方案', value: NCR_DISPOSITION_META[selected.disposition]?.label || selected.disposition },
        { label: '整改责任人', value: selected.owner_name || '-' },
      ],
      items: [
        {
          code: selected.item_sku,
          name: selected.item_name,
          spec: selected.defect_description,
          qty: selected.defect_qty,
          uom: '件',
          remark: `处置：${NCR_DISPOSITION_META[selected.disposition]?.label || selected.disposition}`,
        },
      ],
      termsText: [
        `【根本原因分析】\n${selected.root_cause || '待补充'}`,
        `【纠正措施 (CA)】\n${selected.corrective_action || '待补充'}`,
        `【预防措施 (PA)】\n${selected.preventive_action || '待补充'}`,
      ].join('\n\n'),
    }
  }, [selected])

  return (
    <div className="space-y-3.5">
      {error && <InlineBanner tone="error" message={error} onClose={() => setError('')} />}
      {notice && <InlineBanner tone="success" message={notice} onClose={() => setNotice('')} />}

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
            aria-label="缺陷等级筛选"
            className={`${SELECT_CLS} w-32`}
          >
            <option value="">全部等级</option>
            <option value="critical">致命缺陷</option>
            <option value="major">严重缺陷</option>
            <option value="minor">轻微缺陷</option>
          </select>
          <select
            value={dispositionFilter}
            onChange={(e) => setDispositionFilter(e.target.value)}
            aria-label="处置方案筛选"
            className={`${SELECT_CLS} w-36`}
          >
            <option value="">全部处置方案</option>
            <option value="rework">返工返修</option>
            <option value="scrap">报废处理</option>
            <option value="return_to_supplier">退回供应商</option>
            <option value="use_as_is">特采放行</option>
            <option value="pending">待定处置</option>
          </select>
        </div>

        {canMutateCreate && (
          <button type="button" onClick={() => openEditor()} className={BTN_PRIMARY}>
            <Plus className="h-3.5 w-3.5" />
            登记不合格品 (NCR)
          </button>
        )}
      </div>

      {!loading && ncrs.length === 0 ? (
        <EmptyBox
          title="暂无不合格品报告 (NCR/CAPA)"
          description="记录来料、过程或出货发现的不合格品，跟踪返工/报废/退货/特采处置，并沉淀根因分析与纠正预防措施闭环。"
          action={
            canMutateCreate && (
              <button type="button" onClick={() => openEditor()} className={BTN_PRIMARY}>
                <Plus className="h-3.5 w-3.5" />
                登记不合格品报告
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
                  <th className="px-4 py-3">NCR 编号 / 来源</th>
                  <th className="px-3 py-3">涉及物料 / 缺陷</th>
                  <th className="px-3 py-3">严重等级</th>
                  <th className="px-3 py-3">处置方案</th>
                  <th className="px-3 py-3 text-right">不良数</th>
                  <th className="px-3 py-3">责任人 / 期限</th>
                  <th className="px-3 py-3">闭环状态</th>
                  <th className="px-4 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ncrs.map((ncr) => {
                  const sev = NCR_SEVERITY_META[ncr.severity] || NCR_SEVERITY_META.major
                  const disp = NCR_DISPOSITION_META[ncr.disposition] || NCR_DISPOSITION_META.pending
                  const st = NCR_STATUS_META[ncr.status] || NCR_STATUS_META.open
                  return (
                    <tr
                      key={ncr.id}
                      className="cursor-pointer transition hover:bg-slate-50/70"
                      onClick={() => void openDetail(ncr.id)}
                    >
                      <td className="px-4 py-3">
                        <div className="font-mono font-semibold text-[#2F567E]">{ncr.ncr_no}</div>
                        <div className="font-mono text-[11px] text-slate-400">
                          {ncr.qc_no || ncr.source_no || '手工登记'}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-medium text-slate-900">
                          {ncr.item_name}{' '}
                          <span className="font-mono text-[11px] text-slate-400">({ncr.item_sku})</span>
                        </div>
                        <div className="mt-0.5 line-clamp-1 text-[11px] text-slate-500">
                          [{ncr.defect_category}] {ncr.defect_description}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <span className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-medium ${sev.cls}`}>
                          {sev.label}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <span className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-medium ${disp.cls}`}>
                          {disp.label}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-rose-600">
                        {fmtNum(ncr.defect_qty)}
                      </td>
                      <td className="px-3 py-3 text-slate-600">
                        <div>{ncr.owner_name || '未指派'}</div>
                        <div className="font-mono text-[11px] text-slate-400">{fmtDate(ncr.due_date)}</div>
                      </td>
                      <td className="px-3 py-3">
                        <span className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-medium ${st.cls}`}>
                          {st.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1">
                          {canMutateSubmit && ncr.status !== 'closed' && ncr.status !== 'cancelled' && (
                            <button
                              type="button"
                              onClick={async () => {
                                await openDetail(ncr.id)
                                openCloseCapaModal(ncr)
                              }}
                              className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-2 text-[11px] font-semibold text-white hover:bg-emerald-700"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              闭环
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void openDetail(ncr.id)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-[#2F567E]"
                            title="查看详情"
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
            {ncrs.map((ncr) => {
              const sev = NCR_SEVERITY_META[ncr.severity] || NCR_SEVERITY_META.major
              const disp = NCR_DISPOSITION_META[ncr.disposition] || NCR_DISPOSITION_META.pending
              const st = NCR_STATUS_META[ncr.status] || NCR_STATUS_META.open
              return (
                <div key={ncr.id} className="space-y-2 p-3.5" onClick={() => void openDetail(ncr.id)}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-bold text-[#2F567E]">{ncr.ncr_no}</span>
                        <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${sev.cls}`}>
                          {sev.label}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-sm font-semibold text-slate-900">{ncr.item_name}</div>
                      <p className="line-clamp-2 text-xs text-slate-500">
                        [{ncr.defect_category}] {ncr.defect_description}
                      </p>
                    </div>
                    <span className={`inline-flex shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium ${st.cls}`}>
                      {st.label}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs">
                    <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${disp.cls}`}>
                      {disp.label}
                    </span>
                    <span className="font-mono text-rose-600">不良 {fmtNum(ncr.defect_qty)} 件</span>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* NCR Detail Drawer */}
      <SlideDrawer
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? `${selected.ncr_no} · ${selected.item_name}` : '不合格品与 CAPA 详情'}
        subtitle={selected ? `缺陷分类：${selected.defect_category} · 不良数 ${fmtNum(selected.defect_qty)}` : ''}
        badge={
          selected && (
            <div className="flex items-center gap-1.5">
              <span
                className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                  (NCR_SEVERITY_META[selected.severity] || NCR_SEVERITY_META.major).cls
                }`}
              >
                {(NCR_SEVERITY_META[selected.severity] || NCR_SEVERITY_META.major).label}
              </span>
              <span
                className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                  (NCR_STATUS_META[selected.status] || NCR_STATUS_META.open).cls
                }`}
              >
                {(NCR_STATUS_META[selected.status] || NCR_STATUS_META.open).label}
              </span>
            </div>
          )
        }
        headerActions={
          selected && (
            <>
              <button type="button" onClick={() => setPrintOpen(true)} className={BTN_SECONDARY}>
                <Printer className="h-3.5 w-3.5" />
                打印报告
              </button>
              {canMutateWrite && selected.status !== 'closed' && (
                <button type="button" onClick={() => openEditor(selected)} className={BTN_SECONDARY}>
                  <PencilLine className="h-3.5 w-3.5" />
                  编辑
                </button>
              )}
              {canMutateSubmit && selected.status !== 'closed' && selected.status !== 'cancelled' && (
                <button type="button" onClick={() => openCloseCapaModal(selected)} className={BTN_EMERALD}>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  完成 CAPA 闭环
                </button>
              )}
              {canMutateDelete && selected.status !== 'closed' && (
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
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1 text-xs">
              {(
                [
                  ['capa', '不合格处置与 CAPA 整改'],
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

            {drawerTab === 'capa' && (
              <div className="space-y-4">
                <section className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200/80 bg-white p-4 text-xs sm:grid-cols-4">
                  <div>
                    <div className="text-slate-400">处置方案</div>
                    <div className="mt-1">
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                          (NCR_DISPOSITION_META[selected.disposition] || NCR_DISPOSITION_META.pending).cls
                        }`}
                      >
                        {(NCR_DISPOSITION_META[selected.disposition] || NCR_DISPOSITION_META.pending).label}
                      </span>
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">责任供应商</div>
                    <div className="mt-1 font-medium text-slate-800">{selected.supplier_name || '-'}</div>
                  </div>
                  <div>
                    <div className="text-slate-400">整改责任人</div>
                    <div className="mt-1 font-medium text-slate-800">{selected.owner_name || '-'}</div>
                  </div>
                  <div>
                    <div className="text-slate-400">要求闭环期限</div>
                    <div className="mt-1 font-mono text-slate-800">{fmtDate(selected.due_date)}</div>
                  </div>
                </section>

                <section className="space-y-3 rounded-xl border border-slate-200/80 bg-white p-4 text-xs">
                  <div>
                    <div className="font-semibold text-slate-900">不合格现象描述</div>
                    <p className="mt-1 whitespace-pre-wrap leading-5 text-slate-700">{selected.defect_description}</p>
                  </div>
                  <div className="border-t border-slate-100 pt-3">
                    <div className="font-semibold text-slate-900">根本原因分析</div>
                    <p className="mt-1 whitespace-pre-wrap leading-5 text-slate-600">
                      {selected.root_cause || '暂未填写，请责任人排查人机料法环原因'}
                    </p>
                  </div>
                  <div className="border-t border-slate-100 pt-3">
                    <div className="font-semibold text-slate-900">纠正措施 (CA)</div>
                    <p className="mt-1 whitespace-pre-wrap leading-5 text-slate-600">
                      {selected.corrective_action || '暂未填写'}
                    </p>
                  </div>
                  <div className="border-t border-slate-100 pt-3">
                    <div className="font-semibold text-slate-900">预防措施 (PA)</div>
                    <p className="mt-1 whitespace-pre-wrap leading-5 text-slate-600">
                      {selected.preventive_action || '暂未填写'}
                    </p>
                  </div>
                  {selected.closed_at && (
                    <div className="border-t border-slate-100 pt-2 text-[11px] text-emerald-700">
                      已于 {fmtDateTime(selected.closed_at)} 验证闭环
                    </div>
                  )}
                </section>

                {Array.isArray(selected.photo_urls) && selected.photo_urls.length > 0 && (
                  <section className="rounded-xl border border-slate-200/80 bg-white p-4">
                    <div className="mb-2 text-xs font-semibold text-slate-900">不良现象照片</div>
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                      {selected.photo_urls.map((url, idx) => (
                        <a
                          key={idx}
                          href={resolveApiPath(url)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="overflow-hidden rounded-lg border border-slate-200"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={resolveApiPath(url)} alt={`不良图 ${idx + 1}`} className="aspect-square w-full object-cover" />
                        </a>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            )}

            {drawerTab === 'connections' && (
              <DocumentConnectionsBar
                doctype="qc_ncr"
                docId={selected.id}
                docNo={selected.ncr_no}
                targets={[
                  { doctype: 'quality_inspection', label: '来源质检单', module_key: 'quality', disableCreate: true },
                  { doctype: 'trade_order', label: '关联外贸单', module_key: 'trade', disableCreate: true },
                  { doctype: 'work_order', label: '关联工单', module_key: 'manufacturing', disableCreate: true },
                ]}
              />
            )}

            {drawerTab === 'timeline' && <DocumentTimeline doctype="qc_ncr" docId={selected.id} />}
          </div>
        )}
      </SlideDrawer>

      {/* Create / Edit NCR Modal */}
      <FormModal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingId ? '编辑不合格品与整改单 (NCR/CAPA)' : '登记不合格品报告 (NCR/CAPA)'}
        subtitle="记录不良缺陷、选择处置方案，并跟踪根因分析与纠正预防措施"
        size="lg"
        footer={
          <>
            <button type="button" onClick={() => setEditorOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button type="button" disabled={saving} onClick={() => void saveNcr()} className={BTN_PRIMARY}>
              {saving ? '保存中...' : '保存 NCR 报告'}
            </button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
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
                <option value="">手工填写或选择物料...</option>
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
            <label className={LABEL_CLS}>缺陷严重等级</label>
            <select
              value={form.severity}
              onChange={(e) => setForm((f) => ({ ...f, severity: e.target.value as QcNcrSeverity }))}
              className={SELECT_CLS}
            >
              <option value="minor">轻微缺陷</option>
              <option value="major">严重缺陷</option>
              <option value="critical">致命缺陷</option>
            </select>
          </div>
          <div>
            <label className={LABEL_CLS}>缺陷分类</label>
            <select
              value={form.defect_category}
              onChange={(e) => setForm((f) => ({ ...f, defect_category: e.target.value }))}
              className={SELECT_CLS}
            >
              {DEFECT_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={LABEL_CLS}>不合格数量 *</label>
            <input
              type="number"
              min="0.0001"
              step="any"
              value={form.defect_qty}
              onChange={(e) => setForm((f) => ({ ...f, defect_qty: Number(e.target.value) || 0 }))}
              className={`${INPUT_CLS} tabular-nums`}
            />
          </div>
          <div>
            <label className={LABEL_CLS}>不合格品处置方案</label>
            <select
              value={form.disposition}
              onChange={(e) => setForm((f) => ({ ...f, disposition: e.target.value as QcNcrDisposition }))}
              className={SELECT_CLS}
            >
              <option value="pending">待定处置</option>
              <option value="rework">返工返修</option>
              <option value="scrap">报废处理</option>
              <option value="return_to_supplier">退回供应商</option>
              <option value="use_as_is">特采放行</option>
            </select>
          </div>
          <div>
            <label className={LABEL_CLS}>责任供应商（选填）</label>
            <select
              value={form.supplier_id ?? ''}
              onChange={(e) => {
                const id = e.target.value ? Number(e.target.value) : null
                const found = suppliers.find((s) => s.id === id)
                setForm((f) => ({ ...f, supplier_id: id, supplier_name: found?.name || '' }))
              }}
              className={SELECT_CLS}
            >
              <option value="">内部制程 / 无责任供应商</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={LABEL_CLS}>整改责任人</label>
            <select
              value={form.owner_id ?? ''}
              onChange={(e) => setForm((f) => ({ ...f, owner_id: e.target.value ? Number(e.target.value) : null }))}
              className={SELECT_CLS}
            >
              <option value="">请选择整改责任人</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.username}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={LABEL_CLS}>整改期限</label>
            <input
              type="date"
              value={form.due_date || ''}
              onChange={(e) => setForm((f) => ({ ...f, due_date: e.target.value || null }))}
              className={INPUT_CLS}
            />
          </div>
          <div>
            <label className={LABEL_CLS}>整改状态</label>
            <select
              value={form.status || 'open'}
              onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as QcNcrStatus }))}
              className={SELECT_CLS}
            >
              <option value="open">待处理</option>
              <option value="in_progress">整改中</option>
              <option value="verified">待验证</option>
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className={LABEL_CLS}>不合格原因与现象描述 *</label>
            <textarea
              rows={2}
              value={form.defect_description}
              onChange={(e) => setForm((f) => ({ ...f, defect_description: e.target.value }))}
              placeholder="详细描述不合格外观、超差读数或失效模式"
              className={TEXTAREA_CLS}
            />
          </div>
          <div className="sm:col-span-2">
            <label className={LABEL_CLS}>根本原因分析（选填，闭环必填）</label>
            <textarea
              rows={2}
              value={form.root_cause || ''}
              onChange={(e) => setForm((f) => ({ ...f, root_cause: e.target.value }))}
              placeholder="分析工艺、来料、设备或操作根因"
              className={TEXTAREA_CLS}
            />
          </div>
          <div>
            <label className={LABEL_CLS}>纠正措施 (CA)</label>
            <textarea
              rows={2}
              value={form.corrective_action || ''}
              onChange={(e) => setForm((f) => ({ ...f, corrective_action: e.target.value }))}
              placeholder="针对本批不良的立即整改举措"
              className={TEXTAREA_CLS}
            />
          </div>
          <div>
            <label className={LABEL_CLS}>预防措施 (PA)</label>
            <textarea
              rows={2}
              value={form.preventive_action || ''}
              onChange={(e) => setForm((f) => ({ ...f, preventive_action: e.target.value }))}
              placeholder="防止同类不良复发的标准/防呆固化方案"
              className={TEXTAREA_CLS}
            />
          </div>

          <div className="sm:col-span-2">
            <label className={LABEL_CLS}>不良证据照片（选填）</label>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 text-xs font-medium text-slate-600 hover:border-[#2F567E]">
                {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
                <span>上传不良照片</span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => void handlePhotoUpload(e.target.files)}
                />
              </label>
              {photoPreviews.map((ph, idx) => (
                <div key={ph.id} className="relative h-12 w-12 overflow-hidden rounded border border-slate-200">
                  {ph.url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={resolveApiPath(ph.url)} alt="不良图" className="h-full w-full object-cover" />
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      setPhotoPreviews((prev) => prev.filter((_, i) => i !== idx))
                      setForm((prev) => ({
                        ...prev,
                        photo_attachment_ids: (prev.photo_attachment_ids || []).filter((id) => id !== ph.id),
                      }))
                    }}
                    className="absolute right-0 top-0 flex h-4 w-4 items-center justify-center bg-slate-900/70 text-white"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </FormModal>

      {/* Close CAPA Modal */}
      <FormModal
        open={closeOpen}
        onClose={() => setCloseOpen(false)}
        title={`CAPA 整改验证闭环 · ${selected?.ncr_no || ''}`}
        subtitle="请确认最终处置方案、根因分析与纠正预防措施后完成闭环"
        size="md"
        footer={
          <>
            <button type="button" onClick={() => setCloseOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button
              type="button"
              disabled={busyAction === 'close'}
              onClick={() => void submitCloseCapa()}
              className={BTN_EMERALD}
            >
              {busyAction === 'close' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              确认闭环结案
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className={LABEL_CLS}>最终处置方案 *</label>
            <select
              value={closeReq.disposition}
              onChange={(e) => setCloseReq((r) => ({ ...r, disposition: e.target.value as QcNcrDisposition }))}
              className={SELECT_CLS}
            >
              <option value="rework">返工返修</option>
              <option value="scrap">报废处理</option>
              <option value="return_to_supplier">退回供应商</option>
              <option value="use_as_is">特采放行</option>
            </select>
          </div>
          <div>
            <label className={LABEL_CLS}>根本原因分析 *</label>
            <textarea
              rows={2}
              value={closeReq.root_cause}
              onChange={(e) => setCloseReq((r) => ({ ...r, root_cause: e.target.value }))}
              placeholder="明确导致本次质量问题的根本原因"
              className={TEXTAREA_CLS}
            />
          </div>
          <div>
            <label className={LABEL_CLS}>纠正措施 (CA) *</label>
            <textarea
              rows={2}
              value={closeReq.corrective_action}
              onChange={(e) => setCloseReq((r) => ({ ...r, corrective_action: e.target.value }))}
              placeholder="已完成执行的纠正整改结果"
              className={TEXTAREA_CLS}
            />
          </div>
          <div>
            <label className={LABEL_CLS}>预防措施 (PA，选填)</label>
            <textarea
              rows={2}
              value={closeReq.preventive_action || ''}
              onChange={(e) => setCloseReq((r) => ({ ...r, preventive_action: e.target.value }))}
              placeholder="更新 SOP / 检验模板或供应商辅导举措"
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
