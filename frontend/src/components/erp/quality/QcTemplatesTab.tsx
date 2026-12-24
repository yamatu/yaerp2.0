'use client'

import { useCallback, useEffect, useState } from 'react'
import { ClipboardList, PencilLine, Plus, ShieldAlert, Trash2 } from 'lucide-react'
import { qcApi } from '@/lib/erp/mfgQcApi'
import type {
  ErpQcTemplate,
  ErpQcTemplateInput,
  ErpQcTemplateParamInput,
  QcParamType,
  QcTemplateType,
} from '@/types/erpMfgQc'
import {
  BTN_DANGER,
  BTN_PRIMARY,
  BTN_SECONDARY,
  EmptyBox,
  fmtNum,
  FormModal,
  InlineBanner,
  INPUT_CLS,
  LABEL_CLS,
  SELECT_CLS,
} from '@/components/erp/mfg/mfgShared'
import { formatToleranceText, QC_PARAM_TYPE_LABELS, QC_TYPE_META } from './qcShared'

export interface QcTemplatesTabProps {
  search: string
  typeFilter: string
  canCreate: boolean
  canWrite: boolean
  canDelete: boolean
  readOnly: boolean
  onChanged?: () => void
}

export function QcTemplatesTab({
  search,
  typeFilter,
  canCreate,
  canWrite,
  canDelete,
  readOnly,
  onChanged,
}: QcTemplatesTabProps) {
  const [templates, setTemplates] = useState<ErpQcTemplate[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [editorOpen, setEditorOpen] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState<ErpQcTemplateInput>({
    code: '',
    name: '',
    inspection_type: 'iqc',
    default_sample_size: 5,
    description: '',
    enabled: true,
    params: [],
  })

  const canMutateCreate = canCreate && !readOnly
  const canMutateWrite = canWrite && !readOnly
  const canMutateDelete = canDelete && !readOnly

  const loadTemplates = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await qcApi.listTemplates({
        inspection_type: typeFilter || undefined,
        search: search || undefined,
      })
      if (res.code !== 0) {
        setError(res.message || '加载检验模板失败')
        return
      }
      setTemplates(Array.isArray(res.data) ? res.data : [])
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载检验模板失败')
    } finally {
      setLoading(false)
    }
  }, [search, typeFilter])

  useEffect(() => {
    void loadTemplates()
  }, [loadTemplates])

  const openEditor = (tpl?: ErpQcTemplate) => {
    if (tpl) {
      setEditingId(tpl.id)
      setForm({
        code: tpl.code,
        name: tpl.name,
        inspection_type: tpl.inspection_type,
        default_sample_size: tpl.default_sample_size || 5,
        description: tpl.description || '',
        enabled: tpl.enabled,
        params: (tpl.params || []).map((p, idx) => ({
          seq: idx + 1,
          param_name: p.param_name,
          param_type: p.param_type,
          min_value: p.min_value ?? null,
          max_value: p.max_value ?? null,
          target_value: p.target_value || '',
          unit: p.unit || '',
          is_critical: p.is_critical,
          method_notes: p.method_notes || '',
        })),
      })
    } else {
      setEditingId(null)
      setForm({
        code: '',
        name: '',
        inspection_type: 'iqc',
        default_sample_size: 5,
        description: '',
        enabled: true,
        params: [
          {
            seq: 1,
            param_name: '外观与包装完整性',
            param_type: 'pass_fail',
            min_value: null,
            max_value: null,
            target_value: '无划痕破损、印刷清晰',
            unit: '',
            is_critical: true,
            method_notes: '目视全检',
          },
          {
            seq: 2,
            param_name: '关键尺寸测量',
            param_type: 'numeric',
            min_value: 99.5,
            max_value: 100.5,
            target_value: '100.0',
            unit: 'mm',
            is_critical: true,
            method_notes: '游标卡尺抽检',
          },
        ],
      })
    }
    setEditorOpen(true)
  }

  const updateParam = (idx: number, patch: Partial<ErpQcTemplateParamInput>) => {
    setForm((prev) => ({
      ...prev,
      params: prev.params.map((row, i) => (i === idx ? { ...row, ...patch } : row)),
    }))
  }

  const saveTemplate = async () => {
    if (!form.code.trim() || !form.name.trim()) {
      setError('请填写检验模板编码与名称')
      return
    }
    const validParams = form.params.filter((p) => p.param_name.trim())
    if (validParams.length === 0) {
      setError('请至少维护 1 项检验标准参数')
      return
    }
    setSaving(true)
    setError('')
    try {
      const payload: ErpQcTemplateInput = {
        ...form,
        code: form.code.trim(),
        name: form.name.trim(),
        default_sample_size: Number(form.default_sample_size) > 0 ? Number(form.default_sample_size) : 1,
        params: validParams.map((p, idx) => ({
          ...p,
          seq: idx + 1,
          param_name: p.param_name.trim(),
          min_value: p.param_type === 'numeric' ? p.min_value : null,
          max_value: p.param_type === 'numeric' ? p.max_value : null,
        })),
      }
      const res = editingId
        ? await qcApi.updateTemplate(editingId, payload)
        : await qcApi.createTemplate(payload)
      if (res.code !== 0) {
        setError(res.message || '保存检验模板失败')
        return
      }
      setEditorOpen(false)
      setNotice(editingId ? '检验模板已更新' : '检验模板已创建')
      await loadTemplates()
      onChanged?.()
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (tpl: ErpQcTemplate) => {
    if (!window.confirm(`确认删除质检模板「${tpl.name}」？`)) return
    const res = await qcApi.deleteTemplate(tpl.id)
    if (res.code !== 0) {
      setError(res.message || '删除检验模板失败')
      return
    }
    setNotice(`已删除检验模板「${tpl.name}」`)
    await loadTemplates()
    onChanged?.()
  }

  return (
    <div className="space-y-3.5">
      {error && <InlineBanner tone="error" message={error} onClose={() => setError('')} />}
      {notice && <InlineBanner tone="success" message={notice} onClose={() => setNotice('')} />}

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="text-xs text-slate-500">
          维护 IQC 来料检验、IPQC 过程检验、OQC 出货检验的标准参数与定量上下限公差，新建质检单时一键加载。
        </div>
        {canMutateCreate && (
          <button type="button" onClick={() => openEditor()} className={BTN_PRIMARY}>
            <Plus className="h-3.5 w-3.5" />
            新建检验模板
          </button>
        )}
      </div>

      {!loading && templates.length === 0 ? (
        <EmptyBox
          title="暂无质检标准模板"
          description="创建标准化检验参数模板，配置数值上下限公差与关键必检项，质检录入时自动高亮超差并判定结果。"
          action={
            canMutateCreate && (
              <button type="button" onClick={() => openEditor()} className={BTN_PRIMARY}>
                <Plus className="h-3.5 w-3.5" />
                新建检验模板
              </button>
            )
          }
        />
      ) : (
        <div className="grid gap-3.5 lg:grid-cols-2">
          {templates.map((tpl) => {
            const meta = QC_TYPE_META[tpl.inspection_type] || QC_TYPE_META.general
            return (
              <div
                key={tpl.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${meta.cls}`}>
                          {meta.label}
                        </span>
                        <span className="font-mono text-xs text-slate-400">{tpl.code}</span>
                        {!tpl.enabled && (
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">已停用</span>
                        )}
                      </div>
                      <h3 className="mt-1.5 text-sm font-bold text-slate-900">{tpl.name}</h3>
                      {tpl.description && <p className="mt-0.5 text-xs text-slate-500">{tpl.description}</p>}
                    </div>
                    <div className="shrink-0 rounded-lg bg-slate-50 px-2.5 py-1 text-right text-[11px] text-slate-500">
                      默认抽样
                      <div className="font-mono text-sm font-bold text-slate-900">
                        {fmtNum(tpl.default_sample_size, 0)} 件
                      </div>
                    </div>
                  </div>

                  {/* Params Preview */}
                  <div className="mt-3 overflow-x-auto rounded-lg border border-slate-100">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                          <th className="px-2.5 py-1.5">检验项目</th>
                          <th className="px-2.5 py-1.5">类型</th>
                          <th className="px-2.5 py-1.5">标准公差 / 目标</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(tpl.params || []).map((p) => (
                          <tr key={p.id || p.seq}>
                            <td className="px-2.5 py-1.5 font-medium text-slate-800">
                              <span className="inline-flex items-center gap-1">
                                {p.param_name}
                                {p.is_critical && (
                                  <span
                                    title="关键缺陷项（一票否决）"
                                    className="inline-flex items-center gap-0.5 rounded bg-rose-50 px-1 py-0.5 text-[10px] font-semibold text-rose-700"
                                  >
                                    <ShieldAlert className="h-2.5 w-2.5" />
                                    关键
                                  </span>
                                )}
                              </span>
                            </td>
                            <td className="px-2.5 py-1.5 text-[11px] text-slate-500">
                              {QC_PARAM_TYPE_LABELS[p.param_type] || p.param_type}
                            </td>
                            <td className="px-2.5 py-1.5 font-mono text-[11px] text-slate-700">
                              {formatToleranceText(p.param_type, p.min_value, p.max_value, p.target_value, p.unit)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {(canMutateWrite || canMutateDelete) && (
                  <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5">
                    <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                      <ClipboardList className="h-3.5 w-3.5" />
                      共 {tpl.params?.length || 0} 项参数
                    </span>
                    <div className="flex items-center gap-2">
                      {canMutateWrite && (
                        <button type="button" onClick={() => openEditor(tpl)} className={BTN_SECONDARY}>
                          <PencilLine className="h-3.5 w-3.5" />
                          编辑模板
                        </button>
                      )}
                      {canMutateDelete && (
                        <button type="button" onClick={() => void handleDelete(tpl)} className={BTN_DANGER}>
                          <Trash2 className="h-3.5 w-3.5" />
                          删除
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Create / Edit Template Modal */}
      <FormModal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingId ? '编辑质检标准模板' : '新建质检标准模板'}
        subtitle="定义检验项类型（定量公差 / 定性合格判定 / 文本）及上下限公差"
        size="xl"
        footer={
          <>
            <button type="button" onClick={() => setEditorOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button type="button" disabled={saving} onClick={() => void saveTemplate()} className={BTN_PRIMARY}>
              {saving ? '保存中...' : '保存检验模板'}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className={LABEL_CLS}>模板编码 *</label>
              <input
                type="text"
                value={form.code}
                onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))}
                placeholder="如 QCT-OQC-01"
                className={INPUT_CLS}
              />
            </div>
            <div className="sm:col-span-2">
              <label className={LABEL_CLS}>模板名称 *</label>
              <input
                type="text"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="如 电子成品出货全检标准模板"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>适用检验类型</label>
              <select
                value={form.inspection_type}
                onChange={(e) => setForm((f) => ({ ...f, inspection_type: e.target.value as QcTemplateType }))}
                className={SELECT_CLS}
              >
                <option value="iqc">来料检验 (IQC)</option>
                <option value="ipqc">过程检验 (IPQC)</option>
                <option value="oqc">出货检验 (OQC)</option>
                <option value="general">通用检验模板</option>
              </select>
            </div>
            <div>
              <label className={LABEL_CLS}>默认抽样数</label>
              <input
                type="number"
                min="1"
                step="1"
                value={form.default_sample_size}
                onChange={(e) => setForm((f) => ({ ...f, default_sample_size: Number(e.target.value) || 1 }))}
                className={`${INPUT_CLS} tabular-nums`}
              />
            </div>
            <div className="sm:col-span-2">
              <label className={LABEL_CLS}>适用范围说明（选填）</label>
              <input
                type="text"
                value={form.description || ''}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                placeholder="如 适用于所有出口欧美的灯具及小家电产品"
                className={INPUT_CLS}
              />
            </div>
            <div className="flex items-end">
              <label className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={form.enabled !== false}
                  onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))}
                  className="h-4 w-4 accent-[#2F567E]"
                />
                启用该模板
              </label>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900">检验标准参数与公差明细</span>
              <button
                type="button"
                onClick={() =>
                  setForm((prev) => ({
                    ...prev,
                    params: [
                      ...prev.params,
                      {
                        seq: prev.params.length + 1,
                        param_name: '',
                        param_type: 'numeric',
                        min_value: null,
                        max_value: null,
                        target_value: '',
                        unit: '',
                        is_critical: false,
                        method_notes: '',
                      },
                    ],
                  }))
                }
                className={BTN_SECONDARY}
              >
                <Plus className="h-3.5 w-3.5" />
                添加检验参数
              </button>
            </div>

            {form.params.map((p, idx) => (
              <div
                key={idx}
                className="grid gap-2 rounded-lg border border-slate-200/80 bg-slate-50/40 p-2.5 sm:grid-cols-12 sm:items-end"
              >
                <div className="sm:col-span-3">
                  <label className={LABEL_CLS}>参数名称 *</label>
                  <input
                    type="text"
                    value={p.param_name}
                    onChange={(e) => updateParam(idx, { param_name: e.target.value })}
                    placeholder="如 工作电压 / 外壳长度"
                    className={INPUT_CLS}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className={LABEL_CLS}>判定类型</label>
                  <select
                    value={p.param_type}
                    onChange={(e) => updateParam(idx, { param_type: e.target.value as QcParamType })}
                    className={SELECT_CLS}
                  >
                    <option value="numeric">定量公差</option>
                    <option value="pass_fail">定性合格判定</option>
                    <option value="text">文本记录</option>
                  </select>
                </div>
                {p.param_type === 'numeric' ? (
                  <>
                    <div className="sm:col-span-1">
                      <label className={LABEL_CLS}>下限</label>
                      <input
                        type="number"
                        step="any"
                        value={p.min_value ?? ''}
                        onChange={(e) =>
                          updateParam(idx, { min_value: e.target.value === '' ? null : Number(e.target.value) })
                        }
                        placeholder="下限值"
                        className={`${INPUT_CLS} tabular-nums`}
                      />
                    </div>
                    <div className="sm:col-span-1">
                      <label className={LABEL_CLS}>上限</label>
                      <input
                        type="number"
                        step="any"
                        value={p.max_value ?? ''}
                        onChange={(e) =>
                          updateParam(idx, { max_value: e.target.value === '' ? null : Number(e.target.value) })
                        }
                        placeholder="上限值"
                        className={`${INPUT_CLS} tabular-nums`}
                      />
                    </div>
                    <div className="sm:col-span-1">
                      <label className={LABEL_CLS}>单位</label>
                      <input
                        type="text"
                        value={p.unit}
                        onChange={(e) => updateParam(idx, { unit: e.target.value })}
                        placeholder="mm/V/g"
                        className={INPUT_CLS}
                      />
                    </div>
                  </>
                ) : (
                  <div className="sm:col-span-3">
                    <label className={LABEL_CLS}>标准要求 / 目标描述</label>
                    <input
                      type="text"
                      value={p.target_value}
                      onChange={(e) => updateParam(idx, { target_value: e.target.value })}
                      placeholder="如 外观无划痕、条码扫描正常"
                      className={INPUT_CLS}
                    />
                  </div>
                )}
                <div className="sm:col-span-2">
                  <label className={LABEL_CLS}>检验方法（选填）</label>
                  <input
                    type="text"
                    value={p.method_notes || ''}
                    onChange={(e) => updateParam(idx, { method_notes: e.target.value })}
                    placeholder="量具/方法"
                    className={INPUT_CLS}
                  />
                </div>
                <div className="flex items-center justify-between gap-1 sm:col-span-2">
                  <label className="inline-flex cursor-pointer items-center gap-1 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={p.is_critical}
                      onChange={(e) => updateParam(idx, { is_critical: e.target.checked })}
                      className="h-4 w-4 accent-rose-600"
                    />
                    关键项
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        params: prev.params.filter((_, i) => i !== idx),
                      }))
                    }
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100"
                    aria-label="删除参数"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </FormModal>
    </div>
  )
}
