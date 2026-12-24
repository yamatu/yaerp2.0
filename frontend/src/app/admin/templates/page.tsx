'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  Eye,
  Hash,
  PencilLine,
  Plus,
  Printer,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import { AdminShell } from '@/components/admin/AdminShell'
import { useConfirm, useToast } from '@/components/admin/feedback'
import {
  Button,
  EmptyState,
  Field,
  IconButton,
  LoadingState,
  Modal,
  Notice,
  SectionCard,
  SelectInput,
  StatusBadge,
  SwitchField,
  TextArea,
  TextInput,
} from '@/components/admin/ui'
import { invalidateCustomFieldCache } from '@/components/platform/CustomFieldsSection'
import {
  EnterprisePrintModal,
  type PrintableDocumentData,
} from '@/components/platform/EnterprisePrintModal'
import { ERP_DOCTYPE_CATALOG, getDoctypeMeta } from '@/components/platform/erpModuleRegistry'
import platformApi from '@/lib/erp/platformApi'
import type {
  ErpCustomField,
  ErpCustomFieldType,
  ErpNamingSeries,
  ErpPrintLayoutStyle,
  ErpPrintTemplate,
  ErpResetPeriod,
} from '@/types/erpPlatform'

type TemplatesTab = 'naming' | 'custom_fields' | 'print'

const RESET_PERIOD_LABELS: Record<ErpResetPeriod, string> = {
  monthly: '按月归零',
  yearly: '按年归零',
  never: '持续递增',
}

const FIELD_TYPE_LABELS: Record<ErpCustomFieldType, string> = {
  text: '单行文本',
  textarea: '多行文本',
  number: '数值',
  currency: '金额',
  date: '日期',
  select: '下拉选项',
  checkbox: '勾选开关',
  url: '链接地址',
}

const LAYOUT_STYLE_LABELS: Record<ErpPrintLayoutStyle, string> = {
  modern: '现代商务',
  classic: '经典正式',
  with_images: '图文对照',
  compact: '精简紧凑',
}

const NAMING_TOKENS = ['{ABBR}', '{YYYY}', '{YY}', '{MM}', '{DD}', '{FY}', '{SEQ:4}', '{SEQ:5}']

export default function AdminTemplatesPage() {
  const toast = useToast()
  const confirm = useConfirm()

  const [activeTab, setActiveTab] = useState<TemplatesTab>('naming')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  // Naming Series
  const [namingList, setNamingList] = useState<ErpNamingSeries[]>([])
  const [namingDraft, setNamingDraft] = useState<ErpNamingSeries | null>(null)
  const [namingPreview, setNamingPreview] = useState('')
  const [savingNaming, setSavingNaming] = useState(false)

  // Custom Fields
  const [cfDoctypeFilter, setCfDoctypeFilter] = useState('')
  const [customFields, setCustomFields] = useState<ErpCustomField[]>([])
  const [cfDraft, setCfDraft] = useState<{
    id?: number
    doctype: string
    field_key: string
    label: string
    field_type: ErpCustomFieldType
    optionsText: string
    default_value: string
    placeholder: string
    is_required: boolean
    show_in_list: boolean
    show_in_print: boolean
    sort_order: number
    enabled: boolean
  } | null>(null)
  const [savingCf, setSavingCf] = useState(false)

  // Print Templates
  const [printDoctypeFilter, setPrintDoctypeFilter] = useState('')
  const [printTemplates, setPrintTemplates] = useState<ErpPrintTemplate[]>([])
  const [printDraft, setPrintDraft] = useState<{
    id?: number
    doctype: string
    name: string
    layout_style: ErpPrintLayoutStyle
    paper_size: string
    accent_color: string
    config_json: Record<string, boolean>
    header_html: string
    footer_html: string
    is_default: boolean
    enabled: boolean
  } | null>(null)
  const [savingPrint, setSavingPrint] = useState(false)
  const [previewDoc, setPreviewDoc] = useState<PrintableDocumentData | null>(null)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const tab = new URLSearchParams(window.location.search).get('tab')
    if (tab === 'custom_fields' || tab === 'print' || tab === 'naming') {
      setActiveTab(tab)
    }
  }, [])

  const loadTabData = useCallback(async (tab: TemplatesTab) => {
    setLoading(true)
    setError('')
    try {
      if (tab === 'naming') {
        const res = await platformApi.listNamingSeries()
        if (res.code !== 0) throw new Error(res.message || '加载单据编号规则失败')
        setNamingList(Array.isArray(res.data) ? res.data : [])
      } else if (tab === 'custom_fields') {
        const res = await platformApi.listCustomFields(cfDoctypeFilter || undefined)
        if (res.code !== 0) throw new Error(res.message || '加载自定义字段失败')
        setCustomFields(Array.isArray(res.data) ? res.data : [])
      } else {
        const res = await platformApi.listPrintTemplates(printDoctypeFilter || undefined)
        if (res.code !== 0) throw new Error(res.message || '加载打印模板失败')
        setPrintTemplates(Array.isArray(res.data) ? res.data : [])
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载配置失败')
    } finally {
      setLoading(false)
    }
  }, [cfDoctypeFilter, printDoctypeFilter])

  useEffect(() => {
    void loadTabData(activeTab)
  }, [activeTab, loadTabData])

  // Live preview naming pattern
  useEffect(() => {
    if (!namingDraft?.pattern.trim()) {
      setNamingPreview('')
      return
    }
    const timer = window.setTimeout(() => {
      void platformApi
        .previewNamingSeries({
          pattern: namingDraft.pattern,
          reset_period: namingDraft.reset_period,
          padding: namingDraft.padding,
          seq: 1,
        })
        .then((res) => {
          if (res.code === 0 && res.data?.sample_no) {
            setNamingPreview(res.data.sample_no)
          }
        })
        .catch(() => undefined)
    }, 200)
    return () => window.clearTimeout(timer)
  }, [namingDraft?.padding, namingDraft?.pattern, namingDraft?.reset_period])

  const handleSaveNaming = async () => {
    if (!namingDraft || savingNaming) return
    if (!namingDraft.pattern.trim()) {
      toast.error('请填写编号格式')
      return
    }
    setSavingNaming(true)
    try {
      const res = await platformApi.updateNamingSeries(namingDraft.doctype, {
        label: namingDraft.label,
        pattern: namingDraft.pattern.trim(),
        reset_period: namingDraft.reset_period,
        padding: Number(namingDraft.padding) || 4,
      })
      if (res.code !== 0) throw new Error(res.message || '保存编号规则失败')
      setNamingDraft(null)
      toast.success('单据编号规则已更新')
      await loadTabData('naming')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存编号规则失败')
    } finally {
      setSavingNaming(false)
    }
  }

  const handleSaveCustomField = async () => {
    if (!cfDraft || savingCf) return
    const key = cfDraft.field_key.trim().toLowerCase()
    if (!/^[a-z][a-z0-9_]{1,40}$/.test(key)) {
      toast.error('字段标识需以小写字母开头，仅含小写字母、数字和下划线（2-41位）')
      return
    }
    if (!cfDraft.label.trim()) {
      toast.error('请填写字段中文名称')
      return
    }
    setSavingCf(true)
    try {
      const options =
        cfDraft.field_type === 'select'
          ? cfDraft.optionsText
              .split(/\n|,|，/)
              .map((s) => s.trim())
              .filter(Boolean)
          : []
      const payload = {
        doctype: cfDraft.doctype,
        field_key: key,
        label: cfDraft.label.trim(),
        field_type: cfDraft.field_type,
        options,
        default_value: cfDraft.default_value,
        placeholder: cfDraft.placeholder,
        is_required: cfDraft.is_required,
        show_in_list: cfDraft.show_in_list,
        show_in_print: cfDraft.show_in_print,
        sort_order: Number(cfDraft.sort_order) || 100,
        enabled: cfDraft.enabled,
      }
      const res = cfDraft.id
        ? await platformApi.updateCustomField(cfDraft.id, payload)
        : await platformApi.createCustomField(payload)
      if (res.code !== 0) throw new Error(res.message || '保存自定义字段失败')
      invalidateCustomFieldCache(cfDraft.doctype)
      setCfDraft(null)
      toast.success('自定义字段已保存')
      await loadTabData('custom_fields')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存自定义字段失败')
    } finally {
      setSavingCf(false)
    }
  }

  const handleSavePrintTemplate = async () => {
    if (!printDraft || savingPrint) return
    if (!printDraft.name.trim()) {
      toast.error('请填写打印模板名称')
      return
    }
    setSavingPrint(true)
    try {
      const payload = {
        doctype: printDraft.doctype,
        name: printDraft.name.trim(),
        layout_style: printDraft.layout_style,
        paper_size: printDraft.paper_size,
        accent_color: printDraft.accent_color || '#2F567E',
        config_json: printDraft.config_json,
        header_html: printDraft.header_html,
        footer_html: printDraft.footer_html,
        is_default: printDraft.is_default,
        enabled: printDraft.enabled,
      }
      const res = printDraft.id
        ? await platformApi.updatePrintTemplate(printDraft.id, payload)
        : await platformApi.createPrintTemplate(payload)
      if (res.code !== 0) throw new Error(res.message || '保存打印模板失败')
      setPrintDraft(null)
      toast.success('企业打印模板已保存')
      await loadTabData('print')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存打印模板失败')
    } finally {
      setSavingPrint(false)
    }
  }

  const openSamplePrintPreview = (tpl: ErpPrintTemplate) => {
    const dtLabel = getDoctypeMeta(tpl.doctype)?.label || tpl.doctype
    setPreviewDoc({
      doctype: tpl.doctype,
      docTitle: dtLabel,
      docNo: `${tpl.doctype.slice(0, 3).toUpperCase()}-202612-0001`,
      docDate: '2026-12-24',
      dueDate: '2027-01-23',
      statusLabel: '已提交',
      currency: 'CNY',
      partyLabel: '往来单位',
      partyName: '华东精密机电设备有限公司',
      partyContact: '王经理 · 138-0000-8888',
      partyAddress: '上海市浦东新区张江高科技园区科苑路 88 号',
      partyTaxId: '91310115MA1K3888XX',
      metaFields: [
        { label: '经办人', value: '张明' },
        { label: '仓库', value: '默认主仓' },
      ],
      items: [
        { code: '6ES7315-2EH14', name: '工业 PLC 控制器模块', spec: '标准版 / 原装正品', uom: '台', qty: 4, unitPrice: 6800, amount: 27200 },
        { code: '6AV2124-0GC01', name: '7 寸工业触控面板', spec: '带通信接口', uom: '台', qty: 6, unitPrice: 3200, amount: 19200 },
      ],
      subtotal: 46400,
      taxAmount: 6032,
      grandTotal: 52432,
      termsText: '1. 质保期 12 个月，签收后 7 日内完成外观及功能验收。\n2. 请按合同约定账期对公结算并开具增值税专用发票。',
      preparedBy: '张明',
      approvedBy: '李总监',
    })
  }

  return (
    <AdminShell
      title="编号规则、自定义字段与打印模板"
      description="统一配置全站单据自动编号格式、零代码业务扩展字段与 4 套企业商务打印模板"
      actions={
        <Button icon={RefreshCw} onClick={() => void loadTabData(activeTab)} loading={loading}>
          刷新
        </Button>
      }
    >
      {/* Top 3 Tabs */}
      <div className="grid grid-cols-3 gap-1 rounded-xl border border-slate-200/80 bg-white p-1.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:inline-flex sm:items-center sm:gap-1.5">
        {(
          [
            { id: 'naming' as const, label: '单据编号规则', short: '编号规则', icon: Hash },
            { id: 'custom_fields' as const, label: '自定义扩展字段', short: '自定义字段', icon: SlidersHorizontal },
            { id: 'print' as const, label: '企业打印模板', short: '打印模板', icon: Printer },
          ]
        ).map((tab) => {
          const Icon = tab.icon
          const active = activeTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex h-9 min-w-0 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium transition sm:px-3.5 sm:text-sm ${
                active
                  ? 'bg-[#2F567E] text-white shadow-2xs'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Icon className={`hidden h-4 w-4 shrink-0 sm:inline-block ${active ? 'text-white' : 'text-slate-400'}`} />
              <span className="truncate sm:hidden">{tab.short}</span>
              <span className="hidden sm:inline">{tab.label}</span>
            </button>
          )
        })}
      </div>

      {error && <Notice tone="danger">{error}</Notice>}

      {/* Tab 1: Naming Series */}
      {activeTab === 'naming' && (
        <SectionCard
          title="单据自动编号规则"
          description="高并发原子计数零重号，支持 {ABBR}、{YYYY}、{MM}、{DD}、{FY}、{SEQ:4} 占位符。"
          icon={Hash}
          iconTone="sky"
          flush
        >
          {loading && namingList.length === 0 ? (
            <LoadingState compact />
          ) : namingList.length === 0 ? (
            <EmptyState compact title="暂无单据编号规则" />
          ) : (
            <div className="divide-y divide-slate-100">
              {namingList.map((item) => (
                <div
                  key={item.doctype}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50/50"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">
                        {item.label || getDoctypeMeta(item.doctype)?.label || item.doctype}
                      </span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-500">
                        {item.doctype}
                      </span>
                      <StatusBadge tone="sky">
                        {RESET_PERIOD_LABELS[item.reset_period] || item.reset_period}
                      </StatusBadge>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                      <span>
                        格式：<code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-slate-800">{item.pattern}</code>
                      </span>
                      {item.sample_no && (
                        <span>
                          样例：<strong className="font-mono text-[#2F567E]">{item.sample_no}</strong>
                        </span>
                      )}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    icon={PencilLine}
                    onClick={() => {
                      setNamingDraft({ ...item })
                      setNamingPreview(item.sample_no || '')
                    }}
                  >
                    调整规则
                  </Button>
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      )}

      {/* Tab 2: Custom Fields */}
      {activeTab === 'custom_fields' && (
        <SectionCard
          title="自定义扩展字段"
          description="零代码为任意 ERP 单据增加扩展属性（存于 JSONB，零锁表），自动呈现在单据详情与打印中。"
          icon={SlidersHorizontal}
          iconTone="violet"
          flush
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <SelectInput
                value={cfDoctypeFilter}
                onChange={(e) => setCfDoctypeFilter(e.target.value)}
                className="w-44!"
              >
                <option value="">全部单据类型</option>
                {ERP_DOCTYPE_CATALOG.map((dt) => (
                  <option key={dt.doctype} value={dt.doctype}>
                    {dt.label}
                  </option>
                ))}
              </SelectInput>
              <Button
                size="sm"
                variant="primary"
                icon={Plus}
                onClick={() =>
                  setCfDraft({
                    doctype: cfDoctypeFilter || 'purchase_order',
                    field_key: '',
                    label: '',
                    field_type: 'text',
                    optionsText: '',
                    default_value: '',
                    placeholder: '',
                    is_required: false,
                    show_in_list: false,
                    show_in_print: true,
                    sort_order: 100,
                    enabled: true,
                  })
                }
              >
                新增字段
              </Button>
            </div>
          }
        >
          {loading && customFields.length === 0 ? (
            <LoadingState compact />
          ) : customFields.length === 0 ? (
            <EmptyState
              compact
              icon={SlidersHorizontal}
              title="暂无自定义字段"
              description="例如可为物料增加「环保认证 RoHS」、为采购单增加「合同归档号」。"
            />
          ) : (
            <div className="divide-y divide-slate-100">
              {customFields.map((field) => (
                <div
                  key={field.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50/50"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">{field.label}</span>
                      <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600">
                        {field.field_key}
                      </code>
                      <StatusBadge tone="sky">
                        {getDoctypeMeta(field.doctype)?.label || field.doctype}
                      </StatusBadge>
                      <StatusBadge tone="slate">
                        {FIELD_TYPE_LABELS[field.field_type] || field.field_type}
                      </StatusBadge>
                      {field.is_required && <StatusBadge tone="rose">必填</StatusBadge>}
                      {!field.enabled && <StatusBadge tone="amber">已停用</StatusBadge>}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-3 text-[11px] text-slate-400">
                      <span>排序：{field.sort_order}</span>
                      {field.show_in_list && <span>显示于列表</span>}
                      {field.show_in_print && <span>显示于打印</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <IconButton
                      icon={PencilLine}
                      label="编辑字段"
                      className="md:h-8 md:w-8"
                      onClick={() =>
                        setCfDraft({
                          id: field.id,
                          doctype: field.doctype,
                          field_key: field.field_key,
                          label: field.label,
                          field_type: field.field_type,
                          optionsText: (field.options || []).join('\n'),
                          default_value: field.default_value || '',
                          placeholder: field.placeholder || '',
                          is_required: field.is_required,
                          show_in_list: field.show_in_list,
                          show_in_print: field.show_in_print,
                          sort_order: field.sort_order,
                          enabled: field.enabled,
                        })
                      }
                    />
                    <IconButton
                      icon={Trash2}
                      label="删除字段"
                      variant="danger-outline"
                      className="md:h-8 md:w-8"
                      onClick={async () => {
                        const ok = await confirm({
                          title: `删除自定义字段「${field.label}」？`,
                          message: '历史单据 JSON 中已填写的数据不会被抹除，仅界面不再渲染此字段。',
                          confirmText: '删除',
                        })
                        if (!ok) return
                        const res = await platformApi.deleteCustomField(field.id)
                        if (res.code === 0) {
                          invalidateCustomFieldCache(field.doctype)
                          toast.success('字段已删除')
                          await loadTabData('custom_fields')
                        }
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      )}

      {/* Tab 3: Print Templates */}
      {activeTab === 'print' && (
        <SectionCard
          title="企业打印模板中心"
          description="支持现代商务、经典正式、图文对照与精简紧凑 4 套版式，自动继承企业档案抬头并执行岗位价格脱敏。"
          icon={Printer}
          iconTone="emerald"
          flush
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <SelectInput
                value={printDoctypeFilter}
                onChange={(e) => setPrintDoctypeFilter(e.target.value)}
                className="w-44!"
              >
                <option value="">全部单据类型</option>
                {ERP_DOCTYPE_CATALOG.map((dt) => (
                  <option key={dt.doctype} value={dt.doctype}>
                    {dt.label}
                  </option>
                ))}
              </SelectInput>
              <Button
                size="sm"
                variant="primary"
                icon={Plus}
                onClick={() =>
                  setPrintDraft({
                    doctype: printDoctypeFilter || 'purchase_order',
                    name: '',
                    layout_style: 'modern',
                    paper_size: 'A4',
                    accent_color: '#2F567E',
                    config_json: {
                      show_logo: true,
                      show_letterhead: true,
                      show_tax_id: true,
                      show_barcode_qr: true,
                      show_item_image: false,
                      show_prices: true,
                      show_amount_in_words: true,
                      show_terms: true,
                      show_signature_block: true,
                      show_bank_info: true,
                    },
                    header_html: '',
                    footer_html: '',
                    is_default: false,
                    enabled: true,
                  })
                }
              >
                新建打印模板
              </Button>
            </div>
          }
        >
          {loading && printTemplates.length === 0 ? (
            <LoadingState compact />
          ) : printTemplates.length === 0 ? (
            <EmptyState compact icon={Printer} title="暂无打印模板" />
          ) : (
            <div className="divide-y divide-slate-100">
              {printTemplates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50/50"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="h-3 w-3 shrink-0 rounded-full ring-1 ring-slate-200"
                        style={{ backgroundColor: tpl.accent_color || '#2F567E' }}
                      />
                      <span className="text-sm font-semibold text-slate-900">{tpl.name}</span>
                      <StatusBadge tone="sky">
                        {getDoctypeMeta(tpl.doctype)?.label || tpl.doctype}
                      </StatusBadge>
                      <StatusBadge tone="slate">
                        {LAYOUT_STYLE_LABELS[tpl.layout_style] || tpl.layout_style} · {tpl.paper_size}
                      </StatusBadge>
                      {tpl.is_default && <StatusBadge tone="emerald">默认模板</StatusBadge>}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button size="sm" icon={Eye} onClick={() => openSamplePrintPreview(tpl)}>
                      效果预览
                    </Button>
                    <IconButton
                      icon={PencilLine}
                      label="编辑打印模板"
                      className="md:h-8 md:w-8"
                      onClick={() =>
                        setPrintDraft({
                          id: tpl.id,
                          doctype: tpl.doctype,
                          name: tpl.name,
                          layout_style: tpl.layout_style,
                          paper_size: tpl.paper_size || 'A4',
                          accent_color: tpl.accent_color || '#2F567E',
                          config_json: {
                            show_logo: true,
                            show_letterhead: true,
                            show_tax_id: true,
                            show_barcode_qr: true,
                            show_item_image: tpl.layout_style === 'with_images',
                            show_prices: true,
                            show_amount_in_words: true,
                            show_terms: true,
                            show_signature_block: true,
                            show_bank_info: true,
                            ...Object.fromEntries(
                              Object.entries(tpl.config_json || {}).map(([k, v]) => [k, Boolean(v)]),
                            ),
                          },
                          header_html: tpl.header_html || '',
                          footer_html: tpl.footer_html || '',
                          is_default: tpl.is_default,
                          enabled: tpl.enabled,
                        })
                      }
                    />
                    <IconButton
                      icon={Trash2}
                      label="删除模板"
                      variant="danger-outline"
                      className="md:h-8 md:w-8"
                      onClick={async () => {
                        const ok = await confirm({ title: `删除打印模板「${tpl.name}」？`, confirmText: '删除' })
                        if (!ok) return
                        const res = await platformApi.deletePrintTemplate(tpl.id)
                        if (res.code === 0) {
                          toast.success('打印模板已删除')
                          await loadTabData('print')
                        }
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      )}

      {/* Naming Series Modal */}
      <Modal
        open={Boolean(namingDraft)}
        onClose={() => setNamingDraft(null)}
        busy={savingNaming}
        title={namingDraft ? `编辑编号规则：${namingDraft.label || namingDraft.doctype}` : ''}
        icon={Hash}
        footer={
          <>
            <Button onClick={() => setNamingDraft(null)}>取消</Button>
            <Button variant="primary" icon={Save} loading={savingNaming} onClick={() => void handleSaveNaming()}>
              保存规则
            </Button>
          </>
        }
      >
        {namingDraft && (
          <div className="space-y-4">
            <Field label="单据编号格式" required hint="点击下方占位符可快捷插入">
              <TextInput
                value={namingDraft.pattern}
                onChange={(e) => setNamingDraft({ ...namingDraft, pattern: e.target.value })}
                placeholder="如：PO-{YYYY}{MM}-{SEQ:4}"
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {NAMING_TOKENS.map((tok) => (
                  <button
                    key={tok}
                    type="button"
                    onClick={() =>
                      setNamingDraft({ ...namingDraft, pattern: `${namingDraft.pattern}${tok}` })
                    }
                    className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-700 hover:border-[#2F567E]/40 hover:text-[#2F567E]"
                  >
                    {tok}
                  </button>
                ))}
              </div>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="流水号重置周期">
                <SelectInput
                  value={namingDraft.reset_period}
                  onChange={(e) =>
                    setNamingDraft({
                      ...namingDraft,
                      reset_period: e.target.value as ErpResetPeriod,
                    })
                  }
                >
                  <option value="monthly">按月归零（推荐）</option>
                  <option value="yearly">按年归零</option>
                  <option value="never">持续递增不归零</option>
                </SelectInput>
              </Field>
              <Field label="流水号补零位数 (3-8)">
                <TextInput
                  type="number"
                  min={3}
                  max={8}
                  value={namingDraft.padding}
                  onChange={(e) =>
                    setNamingDraft({
                      ...namingDraft,
                      padding: Math.min(8, Math.max(3, Number(e.target.value) || 4)),
                    })
                  }
                />
              </Field>
            </div>
            <div className="rounded-xl border border-[#2F567E]/25 bg-[#2F567E]/[0.05] px-4 py-3">
              <div className="text-[11px] font-medium text-slate-500">实时编号样例预览</div>
              <div className="mt-1 font-mono text-base font-bold text-[#2F567E]">
                {namingPreview || '正在计算样例...'}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Custom Field Drawer */}
      <Modal
        open={Boolean(cfDraft)}
        onClose={() => setCfDraft(null)}
        busy={savingCf}
        variant="drawer"
        title={cfDraft?.id ? `编辑自定义字段：${cfDraft.label}` : '新增自定义扩展字段'}
        icon={SlidersHorizontal}
        footer={
          <>
            <Button onClick={() => setCfDraft(null)}>取消</Button>
            <Button variant="primary" icon={Save} loading={savingCf} onClick={() => void handleSaveCustomField()}>
              保存字段
            </Button>
          </>
        }
      >
        {cfDraft && (
          <div className="space-y-3.5">
            <Field label="所属单据类型" required>
              <SelectInput
                value={cfDraft.doctype}
                disabled={Boolean(cfDraft.id)}
                onChange={(e) => setCfDraft({ ...cfDraft, doctype: e.target.value })}
              >
                {ERP_DOCTYPE_CATALOG.map((dt) => (
                  <option key={dt.doctype} value={dt.doctype}>
                    {dt.label}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="字段中文名称" required>
                <TextInput
                  value={cfDraft.label}
                  onChange={(e) => setCfDraft({ ...cfDraft, label: e.target.value })}
                  placeholder="如：合同归档号"
                />
              </Field>
              <Field label="字段标识 (Key)" required hint="小写字母与下划线，创建后不可改">
                <TextInput
                  value={cfDraft.field_key}
                  disabled={Boolean(cfDraft.id)}
                  onChange={(e) => setCfDraft({ ...cfDraft, field_key: e.target.value })}
                  placeholder="如：contract_archive_no"
                />
              </Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="字段类型">
                <SelectInput
                  value={cfDraft.field_type}
                  onChange={(e) =>
                    setCfDraft({ ...cfDraft, field_type: e.target.value as ErpCustomFieldType })
                  }
                >
                  {(Object.entries(FIELD_TYPE_LABELS) as Array<[ErpCustomFieldType, string]>).map(
                    ([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ),
                  )}
                </SelectInput>
              </Field>
              <Field label="显示排序">
                <TextInput
                  type="number"
                  value={cfDraft.sort_order}
                  onChange={(e) => setCfDraft({ ...cfDraft, sort_order: Number(e.target.value) || 100 })}
                />
              </Field>
            </div>
            {cfDraft.field_type === 'select' && (
              <Field label="下拉选项（每行一个选项）">
                <TextArea
                  rows={4}
                  value={cfDraft.optionsText}
                  onChange={(e) => setCfDraft({ ...cfDraft, optionsText: e.target.value })}
                  placeholder={'标准件\n定制件\n样品'}
                />
              </Field>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="默认值">
                <TextInput
                  value={cfDraft.default_value}
                  onChange={(e) => setCfDraft({ ...cfDraft, default_value: e.target.value })}
                  placeholder="选填"
                />
              </Field>
              <Field label="输入提示文案">
                <TextInput
                  value={cfDraft.placeholder}
                  onChange={(e) => setCfDraft({ ...cfDraft, placeholder: e.target.value })}
                  placeholder="选填"
                />
              </Field>
            </div>
            <SwitchField
              label="设为必填字段"
              checked={cfDraft.is_required}
              onChange={(checked) => setCfDraft({ ...cfDraft, is_required: checked })}
            />
            <SwitchField
              label="在单据列表中展示"
              checked={cfDraft.show_in_list}
              onChange={(checked) => setCfDraft({ ...cfDraft, show_in_list: checked })}
            />
            <SwitchField
              label="在企业打印单据中输出"
              checked={cfDraft.show_in_print}
              onChange={(checked) => setCfDraft({ ...cfDraft, show_in_print: checked })}
            />
            <SwitchField
              label="启用此字段"
              checked={cfDraft.enabled}
              onChange={(checked) => setCfDraft({ ...cfDraft, enabled: checked })}
            />
          </div>
        )}
      </Modal>

      {/* Print Template Drawer */}
      <Modal
        open={Boolean(printDraft)}
        onClose={() => setPrintDraft(null)}
        busy={savingPrint}
        variant="drawer"
        title={printDraft?.id ? `编辑打印模板：${printDraft.name}` : '新建企业打印模板'}
        icon={Printer}
        footer={
          <>
            <Button onClick={() => setPrintDraft(null)}>取消</Button>
            <Button variant="primary" icon={Save} loading={savingPrint} onClick={() => void handleSavePrintTemplate()}>
              保存模板
            </Button>
          </>
        }
      >
        {printDraft && (
          <div className="space-y-3.5">
            <Field label="模板名称" required>
              <TextInput
                value={printDraft.name}
                onChange={(e) => setPrintDraft({ ...printDraft, name: e.target.value })}
                placeholder="如：采购订单-经典正式版"
              />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="单据类型">
                <SelectInput
                  value={printDraft.doctype}
                  onChange={(e) => setPrintDraft({ ...printDraft, doctype: e.target.value })}
                >
                  {ERP_DOCTYPE_CATALOG.map((dt) => (
                    <option key={dt.doctype} value={dt.doctype}>
                      {dt.label}
                    </option>
                  ))}
                </SelectInput>
              </Field>
              <Field label="商务版式">
                <SelectInput
                  value={printDraft.layout_style}
                  onChange={(e) =>
                    setPrintDraft({ ...printDraft, layout_style: e.target.value as ErpPrintLayoutStyle })
                  }
                >
                  {(Object.entries(LAYOUT_STYLE_LABELS) as Array<[ErpPrintLayoutStyle, string]>).map(
                    ([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ),
                  )}
                </SelectInput>
              </Field>
              <Field label="纸张规格">
                <SelectInput
                  value={printDraft.paper_size}
                  onChange={(e) => setPrintDraft({ ...printDraft, paper_size: e.target.value })}
                >
                  <option value="A4">A4 (210×297mm)</option>
                  <option value="Letter">Letter (美标)</option>
                  <option value="A5">A5 (半张)</option>
                  <option value="Thermal4x6">4×6 热敏纸</option>
                </SelectInput>
              </Field>
              <Field label="强调主题色">
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={printDraft.accent_color}
                    onChange={(e) => setPrintDraft({ ...printDraft, accent_color: e.target.value })}
                    className="h-9 w-12 cursor-pointer rounded border border-slate-200 p-0.5"
                  />
                  <TextInput
                    value={printDraft.accent_color}
                    onChange={(e) => setPrintDraft({ ...printDraft, accent_color: e.target.value })}
                  />
                </div>
              </Field>
            </div>

            <div className="space-y-1.5 rounded-xl border border-slate-200 p-3">
              <div className="text-xs font-semibold text-slate-700">默认打印内容项</div>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {(
                  [
                    ['show_letterhead', '显示企业抬头'],
                    ['show_logo', '显示企业徽标'],
                    ['show_tax_id', '显示税号'],
                    ['show_barcode_qr', '显示单号二维码'],
                    ['show_item_image', '显示商品缩略图'],
                    ['show_prices', '显示单价与金额'],
                    ['show_amount_in_words', '显示中文金额大写'],
                    ['show_bank_info', '显示银行信息'],
                    ['show_terms', '显示条款备注'],
                    ['show_signature_block', '显示签字栏'],
                  ] as Array<[string, string]>
                ).map(([key, label]) => (
                  <label key={key} className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={Boolean(printDraft.config_json[key])}
                      onChange={(e) =>
                        setPrintDraft({
                          ...printDraft,
                          config_json: { ...printDraft.config_json, [key]: e.target.checked },
                        })
                      }
                      className="accent-[#2F567E]"
                    />
                    {label}
                  </label>
                ))}
              </div>
            </div>

            <SwitchField
              label="设为该单据类型默认打印模板"
              checked={printDraft.is_default}
              onChange={(checked) => setPrintDraft({ ...printDraft, is_default: checked })}
            />
          </div>
        )}
      </Modal>

      {/* Live Sample Print Preview Modal */}
      <EnterprisePrintModal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        document={previewDoc}
      />
    </AdminShell>
  )
}
