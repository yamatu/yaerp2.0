'use client'

import { useEffect, useMemo, useState } from 'react'
import { ExternalLink, SlidersHorizontal } from 'lucide-react'
import platformApi from '@/lib/erp/platformApi'
import type { ErpCustomField } from '@/types/erpPlatform'

export interface CustomFieldsSectionProps {
  doctype: string
  value: Record<string, unknown> | null | undefined
  onChange?: (next: Record<string, unknown>) => void
  readOnly?: boolean
  /** Optional pre-fetched field definitions to avoid redundant network requests. */
  fields?: ErpCustomField[]
  title?: string
  className?: string
}

const fieldCache = new Map<string, { ts: number; items: ErpCustomField[] }>()
const CACHE_TTL = 15_000

export function invalidateCustomFieldCache(doctype?: string) {
  if (!doctype) fieldCache.clear()
  else fieldCache.delete(doctype)
}

export function CustomFieldsSection({
  doctype,
  value,
  onChange,
  readOnly = false,
  fields: providedFields,
  title = '自定义扩展字段',
  className = '',
}: CustomFieldsSectionProps) {
  const [loadedFields, setLoadedFields] = useState<ErpCustomField[]>(providedFields || [])

  useEffect(() => {
    if (providedFields) {
      setLoadedFields(providedFields)
      return
    }
    if (!doctype) return
    const cached = fieldCache.get(doctype)
    if (cached && Date.now() - cached.ts < CACHE_TTL) {
      setLoadedFields(cached.items)
      return
    }
    let active = true
    void platformApi.listCustomFields(doctype, true).then((res) => {
      if (!active) return
      if (res.code === 0 && Array.isArray(res.data)) {
        fieldCache.set(doctype, { ts: Date.now(), items: res.data })
        setLoadedFields(res.data)
      }
    }).catch(() => undefined)
    return () => {
      active = false
    }
  }, [doctype, providedFields])

  const fields = useMemo(
    () =>
      (providedFields ?? loadedFields)
        .filter((f) => f.enabled)
        .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id),
    [loadedFields, providedFields],
  )

  if (fields.length === 0) return null

  const currentMap: Record<string, unknown> = value && typeof value === 'object' ? value : {}

  const updateField = (key: string, nextVal: unknown) => {
    if (!onChange || readOnly) return
    onChange({ ...currentMap, [key]: nextVal })
  }

  return (
    <section
      className={`rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${className}`}
    >
      <div className="mb-3 flex items-center gap-2 border-b border-slate-100 pb-2.5">
        <SlidersHorizontal className="h-4 w-4 text-[#2F567E]" />
        <h3 className="text-xs font-semibold text-slate-800">{title}</h3>
        <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-slate-500">
          {fields.length}
        </span>
      </div>

      {readOnly ? (
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {fields.map((field) => {
            const raw = currentMap[field.field_key] ?? field.default_value
            return (
              <div key={field.field_key} className="min-w-0">
                <dt className="text-[11px] font-medium text-slate-400">{field.label}</dt>
                <dd className="mt-0.5 break-words text-sm text-slate-800">
                  {field.field_type === 'checkbox' ? (
                    <span
                      className={`inline-flex rounded-md px-2 py-0.5 text-xs font-medium ${
                        raw ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {raw ? '是' : '否'}
                    </span>
                  ) : field.field_type === 'url' && typeof raw === 'string' && raw.trim() ? (
                    <a
                      href={raw.trim()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[#2F567E] hover:underline"
                    >
                      <span className="truncate">{raw.trim()}</span>
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                  ) : field.field_type === 'currency' && raw !== '' && raw !== null && raw !== undefined ? (
                    <span className="font-mono tabular-nums">
                      {Number(raw).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  ) : raw !== '' && raw !== null && raw !== undefined ? (
                    String(raw)
                  ) : (
                    <span className="text-slate-300">-</span>
                  )}
                </dd>
              </div>
            )
          })}
        </dl>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {fields.map((field) => {
            const raw =
              currentMap[field.field_key] !== undefined
                ? currentMap[field.field_key]
                : field.default_value
            const strVal = raw === null || raw === undefined ? '' : String(raw)
            const placeholder = field.placeholder || (field.is_required ? `请填写${field.label}` : '选填')
            const baseInput =
              'block h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/12 md:h-9'

            if (field.field_type === 'checkbox') {
              const checked = raw === true || raw === 'true' || raw === 1
              return (
                <label
                  key={field.field_key}
                  className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => updateField(field.field_key, e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 accent-[#2F567E]"
                  />
                  <span className="font-medium">{field.label}</span>
                  {field.is_required && <span className="text-rose-500">*</span>}
                </label>
              )
            }

            return (
              <label
                key={field.field_key}
                className={`block min-w-0 ${field.field_type === 'textarea' ? 'sm:col-span-2' : ''}`}
              >
                <span className="mb-1 flex items-center justify-between text-xs font-medium text-slate-600">
                  <span>
                    {field.label}
                    {field.is_required ? (
                      <span className="ml-0.5 text-rose-500">*</span>
                    ) : (
                      <span className="ml-1 text-[11px] font-normal text-slate-400">选填</span>
                    )}
                  </span>
                </span>
                {field.field_type === 'textarea' ? (
                  <textarea
                    rows={2}
                    value={strVal}
                    required={field.is_required}
                    placeholder={placeholder}
                    onChange={(e) => updateField(field.field_key, e.target.value)}
                    className="block w-full resize-y rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/12"
                  />
                ) : field.field_type === 'select' ? (
                  <select
                    value={strVal}
                    required={field.is_required}
                    onChange={(e) => updateField(field.field_key, e.target.value)}
                    className={baseInput}
                  >
                    <option value="">请选择</option>
                    {(Array.isArray(field.options) ? field.options : []).map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ) : field.field_type === 'number' || field.field_type === 'currency' ? (
                  <input
                    type="number"
                    step={field.field_type === 'currency' ? '0.01' : 'any'}
                    value={strVal}
                    required={field.is_required}
                    placeholder={placeholder}
                    onChange={(e) =>
                      updateField(
                        field.field_key,
                        e.target.value === '' ? '' : Number(e.target.value),
                      )
                    }
                    className={`${baseInput} tabular-nums`}
                  />
                ) : field.field_type === 'date' ? (
                  <input
                    type="date"
                    value={strVal}
                    required={field.is_required}
                    onChange={(e) => updateField(field.field_key, e.target.value)}
                    className={baseInput}
                  />
                ) : (
                  <input
                    type={field.field_type === 'url' ? 'url' : 'text'}
                    value={strVal}
                    required={field.is_required}
                    placeholder={placeholder}
                    onChange={(e) => updateField(field.field_key, e.target.value)}
                    className={baseInput}
                  />
                )}
              </label>
            )
          })}
        </div>
      )}
    </section>
  )
}

export default CustomFieldsSection
