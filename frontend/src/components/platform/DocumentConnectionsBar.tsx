'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Link2,
  Loader2,
  Plus,
  X,
} from 'lucide-react'
import { isReadOnlyImpersonation } from '@/lib/auth'
import platformApi from '@/lib/erp/platformApi'
import type { ErpDocumentLink, ErpModuleKey } from '@/types/erpPlatform'
import { DocumentStatusBadge } from './DocumentStatusBadge'
import { getDoctypeMeta, resolveDoctypeHref } from './erpModuleRegistry'
import { usePlatform } from './PlatformProvider'

export interface ConnectionTargetConfig {
  doctype: string
  label?: string
  module_key?: ErpModuleKey
  group?: string
  createHref?: string
  onCreate?: () => void
  /** Hide the inline `+` button even if user can create (e.g. upstream-only link). */
  disableCreate?: boolean
}

export interface DocumentConnectionsBarProps {
  doctype: string
  docId: number
  docNo?: string
  /** Target doctypes shown as pills with inline `+` buttons (strictly filtered by module enabled + RBAC). */
  targets?: ConnectionTargetConfig[]
  /** Optional pre-fetched links; if omitted, fetched from `/api/platform/links`. */
  links?: ErpDocumentLink[]
  onSelectLink?: (link: ErpDocumentLink) => void
  compact?: boolean
  className?: string
}

interface NormalizedLink {
  raw: ErpDocumentLink
  peerDoctype: string
  peerId: number
  peerNo: string
  direction: 'upstream' | 'downstream'
  moduleKey: string
  href: string
  status?: string
}

function normalizeLink(link: ErpDocumentLink, currentDoctype: string, currentDocId: number): NormalizedLink {
  const isSource = link.source_doctype === currentDoctype && link.source_id === currentDocId
  const peerDoctype = link.peer_doctype || (isSource ? link.target_doctype : link.source_doctype)
  const peerId = link.peer_id || (isSource ? link.target_id : link.source_id)
  const peerNo = link.peer_no || (isSource ? link.target_no : link.source_no) || `#${peerId}`
  const meta = getDoctypeMeta(peerDoctype)
  const moduleKey = link.peer_module_key || meta?.module_key || ''
  const href = link.peer_href || resolveDoctypeHref(peerDoctype, peerId)
  return {
    raw: link,
    peerDoctype,
    peerId,
    peerNo,
    direction: link.direction || (isSource ? 'downstream' : 'upstream'),
    moduleKey,
    href,
    status: link.peer_status,
  }
}

export function DocumentConnectionsBar({
  doctype,
  docId,
  docNo,
  targets = [],
  links: providedLinks,
  onSelectLink,
  compact = false,
  className = '',
}: DocumentConnectionsBarProps) {
  const router = useRouter()
  const { isModuleEnabled, can } = usePlatform()
  const [fetchedLinks, setFetchedLinks] = useState<ErpDocumentLink[]>([])
  const [loading, setLoading] = useState(false)
  const [expandedDoctype, setExpandedDoctype] = useState<string | null>(null)
  const [draftGuard, setDraftGuard] = useState<{
    label: string
    drafts: NormalizedLink[]
    proceed: () => void
  } | null>(null)

  const readOnly = isReadOnlyImpersonation()

  const loadLinks = useCallback(async () => {
    if (providedLinks || !doctype || !docId) return
    setLoading(true)
    try {
      const res = await platformApi.listLinks(doctype, docId)
      if (res.code === 0 && res.data) {
        const list = Array.isArray(res.data.links) ? res.data.links : []
        setFetchedLinks(list)
      }
    } catch {
      // ignore transient error
    } finally {
      setLoading(false)
    }
  }, [docId, doctype, providedLinks])

  useEffect(() => {
    void loadLinks()
  }, [loadLinks])

  const normalizedLinks = useMemo(() => {
    const rawList = providedLinks ?? fetchedLinks
    return rawList
      .map((item) => normalizeLink(item, doctype, docId))
      .filter((item) => {
        if (!item.moduleKey) return true
        return isModuleEnabled(item.moduleKey) && can(item.moduleKey, 'read')
      })
  }, [can, docId, doctype, fetchedLinks, isModuleEnabled, providedLinks])

  const pills = useMemo(() => {
    const map = new Map<
      string,
      {
        doctype: string
        label: string
        moduleKey: string
        group: string
        items: NormalizedLink[]
        drafts: NormalizedLink[]
        canCreate: boolean
        createHref?: string
        onCreate?: () => void
      }
    >()

    // Seed from declared targets, strictly respecting module toggles & permissions
    for (const target of targets) {
      const meta = getDoctypeMeta(target.doctype)
      const moduleKey = target.module_key || meta?.module_key || ''
      if (moduleKey && (!isModuleEnabled(moduleKey) || !can(moduleKey, 'read'))) {
        continue
      }
      const allowCreate =
        !target.disableCreate &&
        !readOnly &&
        Boolean(target.onCreate || target.createHref || meta?.createHref) &&
        (!moduleKey || can(moduleKey, 'create'))

      map.set(target.doctype, {
        doctype: target.doctype,
        label: target.label || meta?.label || target.doctype,
        moduleKey,
        group: target.group || '关联单据',
        items: [],
        drafts: [],
        canCreate: allowCreate,
        createHref: target.createHref || meta?.createHref,
        onCreate: target.onCreate,
      })
    }

    // Attach live links (and surface any discovered linked doctype whose module is enabled)
    for (const link of normalizedLinks) {
      let bucket = map.get(link.peerDoctype)
      if (!bucket) {
        const meta = getDoctypeMeta(link.peerDoctype)
        bucket = {
          doctype: link.peerDoctype,
          label: meta?.label || link.peerDoctype,
          moduleKey: link.moduleKey,
          group: link.direction === 'upstream' ? '上游来源' : '下游单据',
          items: [],
          drafts: [],
          canCreate: false,
        }
        map.set(link.peerDoctype, bucket)
      }
      bucket.items.push(link)
      if ((link.status || '').toLowerCase() === 'draft') {
        bucket.drafts.push(link)
      }
    }

    return Array.from(map.values())
  }, [can, isModuleEnabled, normalizedLinks, readOnly, targets])

  // Strict zero-clutter rule: hide completely when no enabled modules apply
  if (!loading && pills.length === 0) return null

  const triggerCreate = (pill: (typeof pills)[number]) => {
    const runCreate = () => {
      if (pill.onCreate) {
        pill.onCreate()
        return
      }
      if (pill.createHref) {
        const sep = pill.createHref.includes('?') ? '&' : '?'
        const contextParams = new URLSearchParams({
          from_doctype: doctype,
          from_id: String(docId),
        })
        if (docNo) contextParams.set('from_no', docNo)
        router.push(`${pill.createHref}${sep}${contextParams.toString()}`)
      }
    }

    // Duplicate draft guard (ERPNext draft_links.py pattern)
    if (pill.drafts.length > 0) {
      setDraftGuard({
        label: pill.label,
        drafts: pill.drafts,
        proceed: runCreate,
      })
      return
    }
    runCreate()
  }

  const expandedPill = pills.find((p) => p.doctype === expandedDoctype) || null

  return (
    <div
      className={`rounded-xl border border-slate-200/80 bg-white ${
        compact ? 'px-3 py-2.5' : 'px-4 py-3'
      } shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${className}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
          <Link2 className="h-3.5 w-3.5 text-[#2F567E]" />
          关联单据
          {loading && <Loader2 className="h-3 w-3 animate-spin text-slate-400" />}
        </span>

        <div className="flex flex-1 flex-wrap items-center gap-1.5">
          {pills.map((pill) => {
            const isExpanded = expandedDoctype === pill.doctype
            const hasItems = pill.items.length > 0
            return (
              <div
                key={pill.doctype}
                className={`inline-flex items-center overflow-hidden rounded-lg border text-xs transition ${
                  isExpanded
                    ? 'border-[#2F567E]/40 bg-[#2F567E]/[0.07] text-[#224264]'
                    : hasItems
                      ? 'border-slate-200/90 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-slate-100/70'
                      : 'border-dashed border-slate-200 bg-white text-slate-500 hover:border-slate-300'
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    setExpandedDoctype((prev) =>
                      prev === pill.doctype ? null : pill.doctype,
                    )
                  }
                  className="inline-flex h-7 items-center gap-1.5 px-2.5 font-medium"
                >
                  <span>{pill.label}</span>
                  <span
                    className={`inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold tabular-nums ${
                      hasItems
                        ? 'bg-[#2F567E] text-white'
                        : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {pill.items.length}
                  </span>
                  {hasItems &&
                    (isExpanded ? (
                      <ChevronDown className="h-3 w-3 opacity-60" />
                    ) : (
                      <ChevronRight className="h-3 w-3 opacity-60" />
                    ))}
                </button>
                {pill.canCreate && (
                  <button
                    type="button"
                    onClick={() => triggerCreate(pill)}
                    title={`新建${pill.label}`}
                    aria-label={`新建${pill.label}`}
                    className="inline-flex h-7 w-7 items-center justify-center border-l border-slate-200/80 text-slate-500 transition hover:bg-[#2F567E] hover:text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {expandedPill && (
        <div className="mt-2.5 border-t border-slate-100 pt-2.5">
          {expandedPill.items.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
              <span>暂无已关联的{expandedPill.label}</span>
              {expandedPill.canCreate && (
                <button
                  type="button"
                  onClick={() => triggerCreate(expandedPill)}
                  className="inline-flex items-center gap-1 font-semibold text-[#2F567E] hover:underline"
                >
                  <Plus className="h-3.5 w-3.5" />
                  立即新建{expandedPill.label}
                </button>
              )}
            </div>
          ) : (
            <div className="grid gap-1.5 sm:grid-cols-2">
              {expandedPill.items.map((item) => (
                <div
                  key={`${item.raw.id}-${item.peerDoctype}-${item.peerId}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/70 bg-slate-50/50 px-3 py-2 text-xs transition hover:border-[#2F567E]/30 hover:bg-white"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                      {item.direction === 'upstream' ? '上游' : '下游'}
                    </span>
                    <span className="truncate font-mono font-semibold text-slate-800">
                      {item.peerNo}
                    </span>
                    {item.status && <DocumentStatusBadge docStatus={item.status} />}
                  </div>
                  {onSelectLink ? (
                    <button
                      type="button"
                      onClick={() => onSelectLink(item.raw)}
                      className="inline-flex shrink-0 items-center gap-1 font-medium text-[#2F567E] hover:underline"
                    >
                      查看
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  ) : (
                    <Link
                      href={item.href}
                      className="inline-flex shrink-0 items-center gap-1 font-medium text-[#2F567E] hover:underline"
                    >
                      查看
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {draftGuard && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-950/40 p-4"
          onClick={() => setDraftGuard(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="已有草稿单据提醒"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl"
          >
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
                <AlertTriangle className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <h4 className="text-sm font-semibold text-slate-900">
                  已存在 {draftGuard.drafts.length} 张「{draftGuard.label}」草稿
                </h4>
                <p className="mt-1 text-xs leading-5 text-slate-500">
                  为避免重复建单，建议先查看或继续编辑已有草稿；如确实需要分批生成，可点击「仍要新建」。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDraftGuard(null)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100"
                aria-label="关闭"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 space-y-1.5">
              {draftGuard.drafts.map((draft) => (
                <Link
                  key={`${draft.peerDoctype}-${draft.peerId}`}
                  href={draft.href}
                  onClick={() => setDraftGuard(null)}
                  className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs hover:bg-slate-50"
                >
                  <span className="font-mono font-semibold text-slate-800">{draft.peerNo}</span>
                  <span className="inline-flex items-center gap-1 font-medium text-[#2F567E]">
                    继续编辑 <ExternalLink className="h-3 w-3" />
                  </span>
                </Link>
              ))}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDraftGuard(null)}
                className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  const fn = draftGuard.proceed
                  setDraftGuard(null)
                  fn()
                }}
                className="h-9 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white hover:bg-[#254566]"
              >
                仍要新建
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default DocumentConnectionsBar
