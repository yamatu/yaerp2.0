'use client'

import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import QRCode from 'qrcode'
import {
  AlertCircle,
  Check,
  ExternalLink,
  Lock,
  Printer,
  Settings2,
  X,
} from 'lucide-react'
import { acquirePageScrollLock } from '@/lib/scrollLock'
import platformApi from '@/lib/erp/platformApi'
import type {
  ErpPrintLayoutStyle,
  ErpPrintTemplate,
  ErpPrintTemplateConfig,
} from '@/types/erpPlatform'
import { usePlatform } from './PlatformProvider'

export interface PrintableLineItem {
  code?: string
  name: string
  spec?: string
  uom?: string
  qty: number
  unitPrice?: number
  amount?: number
  imageUrl?: string
  remark?: string
}

export interface PrintableDocumentData {
  doctype: string
  docTitle: string
  docNo: string
  docDate?: string
  dueDate?: string
  statusLabel?: string
  currency?: string
  partyLabel?: string
  partyName?: string
  partyContact?: string
  partyAddress?: string
  partyTaxId?: string
  metaFields?: Array<{ label: string; value: string }>
  items: PrintableLineItem[]
  subtotal?: number
  taxAmount?: number
  grandTotal?: number
  termsText?: string
  remark?: string
  preparedBy?: string
  approvedBy?: string
  qrContent?: string
  customFields?: Array<{ label: string; value: string }>
}

export interface EnterprisePrintModalProps {
  open: boolean
  onClose: () => void
  document: PrintableDocumentData | null
  moduleKey?: string
  /** Explicit override for price visibility; additionally checked against platform RBAC when moduleKey is set. */
  allowPrices?: boolean
}

const STYLE_LABELS: Record<ErpPrintLayoutStyle, string> = {
  modern: '现代商务',
  classic: '经典正式',
  with_images: '图文对照',
  compact: '精简紧凑',
}

const PAPER_DIMENSIONS: Record<string, { label: string; widthClass: string; pageRule: string }> = {
  A4: { label: 'A4 (210×297mm)', widthClass: 'max-w-[794px]', pageRule: 'A4 portrait' },
  Letter: { label: 'Letter (美标)', widthClass: 'max-w-[816px]', pageRule: 'letter portrait' },
  A5: { label: 'A5 (半张)', widthClass: 'max-w-[560px]', pageRule: 'A5 portrait' },
  Thermal4x6: { label: '4×6 热敏', widthClass: 'max-w-[384px]', pageRule: '4in 6in' },
}

export function amountToChineseWords(amount: number): string {
  if (!Number.isFinite(amount)) return '零元整'
  const negative = amount < 0
  const abs = Math.abs(amount)
  const digits = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖']
  const radices = ['', '拾', '佰', '仟']
  const bigRadices = ['', '万', '亿', '兆']
  const centsUnits = ['角', '分']

  const fixed = abs.toFixed(2)
  const [intPart, decPart] = fixed.split('.')
  let result = ''

  if (Number(intPart) > 0) {
    let zeroCount = 0
    const len = intPart.length
    for (let i = 0; i < len; i += 1) {
      const n = Number(intPart[i])
      const pos = len - i - 1
      const q = Math.floor(pos / 4)
      const m = pos % 4
      if (n === 0) {
        zeroCount += 1
      } else {
        if (zeroCount > 0) result += digits[0]
        zeroCount = 0
        result += digits[n] + radices[m]
      }
      if (m === 0 && zeroCount < 4) {
        result += bigRadices[q] || ''
      }
    }
    result += '元'
  }

  const jiao = Number(decPart[0])
  const fen = Number(decPart[1])
  if (jiao === 0 && fen === 0) {
    result += result ? '整' : '零元整'
  } else {
    if (jiao > 0) result += digits[jiao] + centsUnits[0]
    else if (result) result += '零'
    if (fen > 0) result += digits[fen] + centsUnits[1]
  }

  return `${negative ? '负' : ''}${result}`
}

function formatMoney(val: number | undefined, currency = 'CNY'): string {
  if (val === undefined || val === null || Number.isNaN(val)) return '-'
  const prefix = currency === 'USD' ? '$' : currency === 'EUR' ? '€' : '¥'
  return `${prefix}${val.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function EnterprisePrintModal({
  open,
  onClose,
  document: doc,
  moduleKey,
  allowPrices = true,
}: EnterprisePrintModalProps) {
  const { company, canViewPrice, isAdmin } = usePlatform()
  const [templates, setTemplates] = useState<ErpPrintTemplate[]>([])
  const [selectedTemplateId, setSelectedTemplateId] = useState<number | 'custom'>('custom')
  const [layoutStyle, setLayoutStyle] = useState<ErpPrintLayoutStyle>('modern')
  const [paperSize, setPaperSize] = useState<string>('A4')
  const [accentColor, setAccentColor] = useState<string>('#2F567E')
  const [config, setConfig] = useState<ErpPrintTemplateConfig>({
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
  })
  const [qrDataUrl, setQrDataUrl] = useState('')
  const previewRef = useRef<HTMLDivElement>(null)

  // Strict RBAC price guard: users without price permission can NEVER reveal prices in printouts
  const canPrintPrices = useMemo(() => {
    if (!allowPrices) return false
    if (!moduleKey) return true
    return isAdmin || canViewPrice(moduleKey)
  }, [allowPrices, canViewPrice, isAdmin, moduleKey])

  const effectiveShowPrices = canPrintPrices && Boolean(config.show_prices)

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

  useEffect(() => {
    if (!open || !doc?.doctype) return
    let active = true
    void platformApi.listPrintTemplates(doc.doctype).then((res) => {
      if (!active) return
      if (res.code === 0 && Array.isArray(res.data)) {
        const enabledList = res.data.filter((t) => t.enabled)
        setTemplates(enabledList)
        const def = enabledList.find((t) => t.is_default) || enabledList[0]
        if (def) {
          setSelectedTemplateId(def.id)
          setLayoutStyle(def.layout_style)
          setPaperSize(def.paper_size || 'A4')
          setAccentColor(def.accent_color || '#2F567E')
          setConfig({
            show_logo: true,
            show_letterhead: true,
            show_tax_id: true,
            show_barcode_qr: true,
            show_item_image: def.layout_style === 'with_images',
            show_prices: true,
            show_amount_in_words: true,
            show_terms: true,
            show_signature_block: true,
            show_bank_info: true,
            ...(def.config_json || {}),
          })
        }
      }
    }).catch(() => undefined)
    return () => {
      active = false
    }
  }, [doc?.doctype, open])

  useEffect(() => {
    if (!open || !doc || !config.show_barcode_qr) {
      setQrDataUrl('')
      return
    }
    const text = doc.qrContent || `${doc.doctype}:${doc.docNo}`
    let active = true
    void QRCode.toDataURL(text, { width: 92, margin: 1 })
      .then((url) => {
        if (active) setQrDataUrl(url)
      })
      .catch(() => {
        if (active) setQrDataUrl('')
      })
    return () => {
      active = false
    }
  }, [config.show_barcode_qr, doc, open])

  if (!open || !doc || typeof window === 'undefined') return null

  const applyTemplate = (tpl: ErpPrintTemplate) => {
    setSelectedTemplateId(tpl.id)
    setLayoutStyle(tpl.layout_style)
    setPaperSize(tpl.paper_size || 'A4')
    setAccentColor(tpl.accent_color || '#2F567E')
    setConfig((prev) => ({
      ...prev,
      ...(tpl.config_json || {}),
      show_item_image:
        tpl.config_json?.show_item_image ?? tpl.layout_style === 'with_images',
    }))
  }

  const companyIncomplete = !company?.company_name || !company?.address_cn
  const paper = PAPER_DIMENSIONS[paperSize] || PAPER_DIMENSIONS.A4
  const currency = doc.currency || company?.default_currency || 'CNY'
  const showImages = Boolean(config.show_item_image || layoutStyle === 'with_images')
  const isClassic = layoutStyle === 'classic'
  const isCompact = layoutStyle === 'compact' || paperSize === 'Thermal4x6'

  const grandTotal =
    doc.grandTotal ??
    doc.items.reduce(
      (sum, row) => sum + (row.amount ?? (row.unitPrice ?? 0) * row.qty),
      0,
    )

  const handlePrint = () => {
    const content = previewRef.current
    if (!content) return
    const printWin = window.open('', '_blank', 'width=960,height=800')
    if (!printWin) {
      window.print()
      return
    }
    const printDoc = printWin.document
    printDoc.open()
    printDoc.write('<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8" /></head><body></body></html>')
    printDoc.close()

    // Safe text-only title assignment (prevents HTML/script injection via docTitle/docNo)
    printDoc.title = `${doc.docTitle || '单据'} - ${doc.docNo || ''}`.trim()

    // Clone existing same-origin stylesheets and inline styles from the current app
    // instead of loading third-party CDN scripts.
    const stylesheetPromises: Promise<void>[] = []
    const currentOrigin = window.location.origin
    window.document.head.querySelectorAll('link[rel="stylesheet"], style').forEach((node) => {
      if (node.tagName === 'LINK') {
        const href = (node as HTMLLinkElement).getAttribute('href')
        if (!href) return
        try {
          const resolved = new URL(href, window.location.href)
          if (resolved.origin !== currentOrigin) return
          const linkEl = printDoc.createElement('link')
          linkEl.rel = 'stylesheet'
          linkEl.href = resolved.href
          stylesheetPromises.push(
            new Promise<void>((resolve) => {
              linkEl.onload = () => resolve()
              linkEl.onerror = () => resolve()
            }),
          )
          printDoc.head.appendChild(linkEl)
        } catch {
          // ignore malformed stylesheet URLs
        }
      } else if (node.tagName === 'STYLE') {
        const styleEl = printDoc.createElement('style')
        styleEl.textContent = node.textContent || ''
        printDoc.head.appendChild(styleEl)
      }
    })

    const pageStyle = printDoc.createElement('style')
    pageStyle.textContent = `
      @page { size: ${paper.pageRule}; margin: 12mm; }
      * { box-sizing: border-box; }
      html, body { height: auto !important; margin: 0 !important; padding: 0 !important; background: #ffffff !important; color: #0f172a; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      table { width: 100%; border-collapse: collapse; }
      img { max-width: 100%; }
      .print-sheet { width: 100% !important; max-width: none !important; margin: 0 !important; border: 0 !important; box-shadow: none !important; border-radius: 0 !important; }
    `
    printDoc.head.appendChild(pageStyle)

    const clonedSheet = printDoc.importNode(content, true)
    printDoc.body.appendChild(clonedSheet)

    const triggerPrint = () => {
      try {
        printWin.focus()
        printWin.print()
      } finally {
        window.setTimeout(() => {
          try {
            printWin.close()
          } catch {
            // ignore
          }
        }, 250)
      }
    }

    if (stylesheetPromises.length === 0) {
      window.setTimeout(triggerPrint, 120)
    } else {
      void Promise.race([
        Promise.all(stylesheetPromises),
        new Promise<void>((resolve) => window.setTimeout(resolve, 1200)),
      ]).then(() => window.setTimeout(triggerPrint, 80))
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[95] flex flex-col bg-slate-950/55 backdrop-blur-[1px] md:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="企业单据打印预览"
    >
      <div className="mx-auto flex h-full w-full max-w-6xl flex-col overflow-hidden bg-slate-100 md:rounded-2xl md:border md:border-slate-200 md:shadow-2xl">
        {/* Top Control Bar */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#2F567E]/10 text-[#2F567E]">
              <Printer className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h3 className="truncate text-sm font-semibold text-slate-900">
                打印预览 · {doc.docTitle} ({doc.docNo})
              </h3>
              <p className="text-[11px] text-slate-500">
                支持实时切换版式、纸张规格与打印显示项
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {isAdmin && (
              <Link
                href="/admin/templates?tab=print"
                onClick={onClose}
                className="hidden h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-600 hover:bg-slate-50 sm:inline-flex"
              >
                <Settings2 className="h-3.5 w-3.5" />
                管理打印模板
              </Link>
            )}
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254566]"
            >
              <Printer className="h-3.5 w-3.5" />
              打印 / 另存 PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭打印预览"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Body: Left Config Rail + Right Live Preview */}
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {/* Settings Rail */}
          <aside className="app-scroll shrink-0 space-y-4 overflow-y-auto border-b border-slate-200 bg-white p-4 md:w-72 md:border-b-0 md:border-r">
            {templates.length > 0 && (
              <div>
                <div className="mb-1.5 text-xs font-semibold text-slate-700">已保存打印模板</div>
                <select
                  value={String(selectedTemplateId)}
                  onChange={(e) => {
                    const id = Number(e.target.value)
                    const found = templates.find((t) => t.id === id)
                    if (found) applyTemplate(found)
                  }}
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800 outline-none focus:border-[#2F567E]"
                >
                  {templates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name}
                      {tpl.is_default ? '（默认）' : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <div className="mb-1.5 text-xs font-semibold text-slate-700">商务版式风格</div>
              <div className="grid grid-cols-2 gap-1.5">
                {(Object.keys(STYLE_LABELS) as ErpPrintLayoutStyle[]).map((style) => (
                  <button
                    key={style}
                    type="button"
                    onClick={() => {
                      setLayoutStyle(style)
                      setSelectedTemplateId('custom')
                      if (style === 'with_images') {
                        setConfig((prev) => ({ ...prev, show_item_image: true }))
                      }
                    }}
                    className={`flex h-8 items-center justify-center gap-1 rounded-lg border text-xs font-medium transition ${
                      layoutStyle === style
                        ? 'border-[#2F567E] bg-[#2F567E] text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {layoutStyle === style && <Check className="h-3 w-3" />}
                    {STYLE_LABELS[style]}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-1.5 text-xs font-semibold text-slate-700">纸张规格</div>
              <select
                value={paperSize}
                onChange={(e) => setPaperSize(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800 outline-none focus:border-[#2F567E]"
              >
                {Object.entries(PAPER_DIMENSIONS).map(([key, meta]) => (
                  <option key={key} value={key}>
                    {meta.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="mb-1.5 text-xs font-semibold text-slate-700">打印显示选项</div>
              <div className="space-y-1.5">
                {(
                  [
                    ['show_letterhead', '显示企业抬头与联系方式'],
                    ['show_logo', '显示企业徽标'],
                    ['show_tax_id', '显示统一社会信用代码/税号'],
                    ['show_barcode_qr', '显示单号追溯二维码'],
                    ['show_item_image', '明细表显示产品缩略图'],
                    ['show_prices', '显示单价与金额'],
                    ['show_amount_in_words', '显示中文金额大写'],
                    ['show_bank_info', '显示收款银行账号'],
                    ['show_terms', '显示合同条款与备注'],
                    ['show_signature_block', '显示底部签字确认栏'],
                  ] as Array<[keyof ErpPrintTemplateConfig, string]>
                ).map(([key, label]) => {
                  const locked = key === 'show_prices' && !canPrintPrices
                  const checked = locked ? false : Boolean(config[key])
                  return (
                    <label
                      key={String(key)}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
                        locked
                          ? 'cursor-not-allowed border-slate-100 bg-slate-50 text-slate-400'
                          : 'cursor-pointer border-slate-200/80 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        {locked && <Lock className="h-3 w-3 text-amber-500" />}
                        {label}
                      </span>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={locked}
                        onChange={(e) =>
                          setConfig((prev) => ({ ...prev, [key]: e.target.checked }))
                        }
                        className="h-3.5 w-3.5 accent-[#2F567E]"
                      />
                    </label>
                  )
                })}
                {!canPrintPrices && (
                  <p className="rounded-lg border border-amber-200/80 bg-amber-50/70 px-2.5 py-1.5 text-[11px] leading-4 text-amber-800">
                    当前账号岗位权限未开放金额查看，系统已自动隐藏单价与合计金额。
                  </p>
                )}
              </div>
            </div>
          </aside>

          {/* Live Sheet Preview */}
          <div className="app-scroll min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
            {companyIncomplete && isAdmin && (
              <div className="mx-auto mb-4 flex max-w-[794px] flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs text-sky-900">
                <span className="flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 text-[#2F567E]" />
                  完善企业抬头、地址与税号后，对外打印单据将更专业规范。
                </span>
                <Link
                  href="/admin/company"
                  onClick={onClose}
                  className="inline-flex items-center gap-1 font-semibold text-[#2F567E] hover:underline"
                >
                  去完善企业档案
                  <ExternalLink className="h-3 w-3" />
                </Link>
              </div>
            )}

            <div
              ref={previewRef}
              className={`print-sheet mx-auto w-full rounded-xl border border-slate-200 bg-white shadow-sm ${paper.widthClass} ${
                isCompact ? 'p-4 text-xs' : 'p-6 sm:p-8 text-[13px]'
              }`}
            >
              {/* Letterhead */}
              <div
                className={`flex flex-wrap items-start justify-between gap-4 pb-4 ${
                  isClassic ? 'flex-col items-center text-center border-b-2' : 'border-b-2'
                }`}
                style={{ borderColor: accentColor }}
              >
                <div className={`flex items-start gap-3 ${isClassic ? 'flex-col items-center' : ''}`}>
                  {config.show_logo && company?.logo_url && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={company.logo_url}
                      alt={company.company_name}
                      className="h-12 w-auto max-w-[140px] object-contain"
                    />
                  )}
                  {config.show_letterhead && (
                    <div>
                      <div className="text-base font-bold text-slate-900">
                        {company?.company_name || 'YaERP 企业版'}
                      </div>
                      {company?.company_name_en && (
                        <div className="text-xs text-slate-500">{company.company_name_en}</div>
                      )}
                      <div className="mt-1 space-y-0.5 text-[11px] text-slate-500">
                        {company?.address_cn && <div>地址：{company.address_cn}</div>}
                        <div className="flex flex-wrap gap-x-3 gap-y-0.5">
                          {company?.phone && <span>电话：{company.phone}</span>}
                          {company?.email && <span>邮箱：{company.email}</span>}
                          {config.show_tax_id && company?.tax_id && (
                            <span>税号：{company.tax_id}</span>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div className={`flex items-start gap-3 ${isClassic ? 'w-full justify-between pt-2' : 'text-right'}`}>
                  <div>
                    <div
                      className="text-lg font-bold tracking-wide"
                      style={{ color: accentColor }}
                    >
                      {doc.docTitle}
                    </div>
                    <div className="mt-0.5 font-mono text-xs font-semibold text-slate-700">
                      单号：{doc.docNo}
                    </div>
                    {doc.docDate && (
                      <div className="text-[11px] text-slate-500">日期：{doc.docDate}</div>
                    )}
                    {doc.statusLabel && (
                      <div className="mt-0.5 text-[11px] font-medium text-slate-600">
                        状态：{doc.statusLabel}
                      </div>
                    )}
                  </div>
                  {config.show_barcode_qr && qrDataUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={qrDataUrl}
                      alt={doc.docNo}
                      className="h-16 w-16 shrink-0 rounded border border-slate-200 p-0.5"
                    />
                  )}
                </div>
              </div>

              {/* Party & Meta Block */}
              {(doc.partyName || (doc.metaFields && doc.metaFields.length > 0)) && (
                <div className="mt-4 grid gap-3 rounded-lg border border-slate-200/80 bg-slate-50/50 p-3 sm:grid-cols-2">
                  {doc.partyName && (
                    <div className="space-y-0.5 text-xs">
                      <div className="font-semibold text-slate-900">
                        {doc.partyLabel || '往来单位'}：{doc.partyName}
                      </div>
                      {doc.partyContact && (
                        <div className="text-slate-600">联系人：{doc.partyContact}</div>
                      )}
                      {doc.partyAddress && (
                        <div className="text-slate-600">地址：{doc.partyAddress}</div>
                      )}
                      {config.show_tax_id && doc.partyTaxId && (
                        <div className="text-slate-600">税号：{doc.partyTaxId}</div>
                      )}
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                    {doc.dueDate && (
                      <div>
                        <span className="text-slate-400">到期日：</span>
                        <span className="font-medium text-slate-800">{doc.dueDate}</span>
                      </div>
                    )}
                    {effectiveShowPrices && (
                      <div>
                        <span className="text-slate-400">币种：</span>
                        <span className="font-medium text-slate-800">{currency}</span>
                      </div>
                    )}
                    {(doc.metaFields || []).map((field, idx) => (
                      <div key={idx} className="truncate">
                        <span className="text-slate-400">{field.label}：</span>
                        <span className="font-medium text-slate-800">{field.value}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Line Items Table */}
              <div className="mt-4 overflow-x-auto">
                <table className={`w-full border-collapse text-xs ${isClassic ? 'border border-slate-300' : ''}`}>
                  <thead>
                    <tr
                      className={isClassic ? 'bg-slate-100 text-slate-800' : 'text-white'}
                      style={isClassic ? undefined : { backgroundColor: accentColor }}
                    >
                      <th className={`px-2 py-2 text-center font-semibold ${isClassic ? 'border border-slate-300' : 'rounded-tl-md'}`}>#</th>
                      {showImages && (
                        <th className={`px-2 py-2 text-center font-semibold ${isClassic ? 'border border-slate-300' : ''}`}>图示</th>
                      )}
                      <th className={`px-2 py-2 text-left font-semibold ${isClassic ? 'border border-slate-300' : ''}`}>品名 / 规格</th>
                      <th className={`px-2 py-2 text-right font-semibold ${isClassic ? 'border border-slate-300' : ''}`}>数量</th>
                      <th className={`px-2 py-2 text-center font-semibold ${isClassic ? 'border border-slate-300' : ''}`}>单位</th>
                      {effectiveShowPrices && (
                        <>
                          <th className={`px-2 py-2 text-right font-semibold ${isClassic ? 'border border-slate-300' : ''}`}>单价</th>
                          <th className={`px-2 py-2 text-right font-semibold ${isClassic ? 'border border-slate-300' : 'rounded-tr-md'}`}>金额</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {doc.items.map((row, idx) => {
                      const lineAmount = row.amount ?? (row.unitPrice ?? 0) * row.qty
                      const cellBorder = isClassic
                        ? 'border border-slate-300'
                        : 'border-b border-slate-200/80'
                      return (
                        <tr key={idx} className={idx % 2 === 1 && !isClassic ? 'bg-slate-50/50' : ''}>
                          <td className={`px-2 py-2 text-center tabular-nums text-slate-500 ${cellBorder}`}>
                            {idx + 1}
                          </td>
                          {showImages && (
                            <td className={`px-2 py-1.5 text-center ${cellBorder}`}>
                              {row.imageUrl ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={row.imageUrl}
                                  alt={row.name}
                                  className="mx-auto h-10 w-10 rounded object-cover"
                                />
                              ) : (
                                <span className="inline-block h-10 w-10 rounded bg-slate-100" />
                              )}
                            </td>
                          )}
                          <td className={`px-2 py-2 ${cellBorder}`}>
                            <div className="font-medium text-slate-900">
                              {row.code ? `[${row.code}] ` : ''}
                              {row.name}
                            </div>
                            {row.spec && <div className="text-[11px] text-slate-500">{row.spec}</div>}
                            {row.remark && <div className="text-[11px] text-slate-400">备注：{row.remark}</div>}
                          </td>
                          <td className={`px-2 py-2 text-right font-mono tabular-nums ${cellBorder}`}>
                            {row.qty.toLocaleString('zh-CN')}
                          </td>
                          <td className={`px-2 py-2 text-center text-slate-600 ${cellBorder}`}>
                            {row.uom || '件'}
                          </td>
                          {effectiveShowPrices && (
                            <>
                              <td className={`px-2 py-2 text-right font-mono tabular-nums ${cellBorder}`}>
                                {formatMoney(row.unitPrice, currency)}
                              </td>
                              <td className={`px-2 py-2 text-right font-mono font-semibold tabular-nums ${cellBorder}`}>
                                {formatMoney(lineAmount, currency)}
                              </td>
                            </>
                          )}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              {/* Totals */}
              {effectiveShowPrices && (
                <div className="mt-4 flex flex-col items-end gap-1 border-t border-slate-200 pt-3 text-xs">
                  {doc.subtotal !== undefined && (
                    <div className="flex w-56 justify-between text-slate-600">
                      <span>小计金额</span>
                      <span className="font-mono tabular-nums">{formatMoney(doc.subtotal, currency)}</span>
                    </div>
                  )}
                  {doc.taxAmount !== undefined && doc.taxAmount !== 0 && (
                    <div className="flex w-56 justify-between text-slate-600">
                      <span>税额</span>
                      <span className="font-mono tabular-nums">{formatMoney(doc.taxAmount, currency)}</span>
                    </div>
                  )}
                  <div className="flex w-56 justify-between border-t border-slate-200 pt-1.5 text-sm font-bold text-slate-900">
                    <span>合计金额</span>
                    <span className="font-mono tabular-nums" style={{ color: accentColor }}>
                      {formatMoney(grandTotal, currency)}
                    </span>
                  </div>
                  {config.show_amount_in_words && currency === 'CNY' && (
                    <div className="mt-1 text-xs font-medium text-slate-600">
                      人民币大写：{amountToChineseWords(grandTotal)}
                    </div>
                  )}
                </div>
              )}

              {/* Custom Fields in Print */}
              {doc.customFields && doc.customFields.length > 0 && (
                <div className="mt-4 grid grid-cols-2 gap-2 rounded-lg border border-slate-200/80 p-3 text-xs">
                  {doc.customFields.map((cf, i) => (
                    <div key={i}>
                      <span className="text-slate-400">{cf.label}：</span>
                      <span className="font-medium text-slate-800">{cf.value}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Bank Info & Terms */}
              {config.show_bank_info && company?.bank_info?.account_number && (
                <div className="mt-4 rounded-lg border border-slate-200/80 bg-slate-50/50 p-3 text-[11px] text-slate-600">
                  <div className="font-semibold text-slate-800">收款银行信息</div>
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5">
                    {company.bank_info.account_name && <span>户名：{String(company.bank_info.account_name)}</span>}
                    {company.bank_info.bank_name && <span>开户行：{String(company.bank_info.bank_name)}</span>}
                    <span>账号：{String(company.bank_info.account_number)}</span>
                    {company.bank_info.swift_code && <span>SWIFT：{String(company.bank_info.swift_code)}</span>}
                  </div>
                </div>
              )}

              {config.show_terms && (doc.termsText || doc.remark) && (
                <div className="mt-4 space-y-1 text-[11px] leading-5 text-slate-600">
                  {doc.remark && (
                    <div>
                      <span className="font-semibold text-slate-700">单据备注：</span>
                      {doc.remark}
                    </div>
                  )}
                  {doc.termsText && (
                    <div>
                      <div className="font-semibold text-slate-700">条款与说明：</div>
                      <div className="whitespace-pre-wrap">{doc.termsText}</div>
                    </div>
                  )}
                </div>
              )}

              {/* Signature Block */}
              {config.show_signature_block && (
                <div className="mt-8 grid grid-cols-2 gap-6 border-t border-slate-200 pt-4 text-xs text-slate-600 sm:grid-cols-4">
                  <div>
                    <div className="text-slate-400">制单人</div>
                    <div className="mt-4 border-b border-slate-300 pb-1 font-medium text-slate-800">
                      {doc.preparedBy || '\u00A0'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">审核人</div>
                    <div className="mt-4 border-b border-slate-300 pb-1 font-medium text-slate-800">
                      {doc.approvedBy || '\u00A0'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">财务复核</div>
                    <div className="mt-4 border-b border-slate-300 pb-1">&nbsp;</div>
                  </div>
                  <div>
                    <div className="text-slate-400">签收 / 盖章</div>
                    <div className="mt-4 border-b border-slate-300 pb-1">&nbsp;</div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>,
    window.document.body,
  )
}

export default EnterprisePrintModal
