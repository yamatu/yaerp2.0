'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  AtSign,
  CheckCircle2,
  Clock3,
  FileText,
  History,
  Link2,
  Loader2,
  MessageSquare,
  Paperclip,
  Printer,
  Send,
  ShieldCheck,
} from 'lucide-react'
import api from '@/lib/api'
import { isReadOnlyImpersonation } from '@/lib/auth'
import platformApi from '@/lib/erp/platformApi'
import { formatUserDisplayName } from '@/lib/formatUserName'
import type { ErpActivityType, ErpDocumentActivity } from '@/types/erpPlatform'

interface ShareableUser {
  id: number
  username: string
  email?: string
  avatar?: string
}

export interface DocumentTimelineProps {
  doctype: string
  docId: number
  title?: string
  allowComment?: boolean
  className?: string
}

const ACTIVITY_META: Record<
  ErpActivityType,
  { label: string; icon: typeof MessageSquare; tone: string }
> = {
  comment: { label: '评论', icon: MessageSquare, tone: 'bg-sky-50 text-[#2F567E] ring-sky-200/70' },
  status_change: { label: '状态流转', icon: CheckCircle2, tone: 'bg-emerald-50 text-emerald-700 ring-emerald-200/70' },
  field_change: { label: '字段变更', icon: History, tone: 'bg-amber-50 text-amber-700 ring-amber-200/70' },
  approval: { label: '审批记录', icon: ShieldCheck, tone: 'bg-indigo-50 text-indigo-700 ring-indigo-200/70' },
  link_created: { label: '关联单据', icon: Link2, tone: 'bg-violet-50 text-violet-700 ring-violet-200/70' },
  attachment: { label: '附件上传', icon: Paperclip, tone: 'bg-teal-50 text-teal-700 ring-teal-200/70' },
  print_export: { label: '打印导出', icon: Printer, tone: 'bg-slate-100 text-slate-600 ring-slate-200/80' },
  system: { label: '系统动态', icon: FileText, tone: 'bg-slate-100 text-slate-600 ring-slate-200/80' },
}

function formatDiffVal(val: unknown): string {
  if (val === null || val === undefined || val === '') return '空'
  if (typeof val === 'boolean') return val ? '是' : '否'
  if (typeof val === 'object') {
    try {
      return JSON.stringify(val)
    } catch {
      return String(val)
    }
  }
  return String(val)
}

function formatDateTime(value?: string): string {
  if (!value) return '-'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value
  return d.toLocaleString('zh-CN', { hour12: false })
}

export function DocumentTimeline({
  doctype,
  docId,
  title = '操作记录与评论',
  allowComment = true,
  className = '',
}: DocumentTimelineProps) {
  const [activities, setActivities] = useState<ErpDocumentActivity[]>([])
  const [loading, setLoading] = useState(false)
  const [commentText, setCommentText] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<'all' | 'comment' | 'audit'>('all')
  const [users, setUsers] = useState<ShareableUser[]>([])
  const [mentionOpen, setMentionOpen] = useState(false)
  const [mentionQuery, setMentionQuery] = useState('')
  const [mentionedIds, setMentionedIds] = useState<number[]>([])
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const readOnly = isReadOnlyImpersonation()

  const loadActivities = useCallback(async () => {
    if (!doctype || !docId) return
    setLoading(true)
    try {
      const res = await platformApi.listActivities(doctype, docId)
      if (res.code === 0 && Array.isArray(res.data)) {
        setActivities(res.data)
      }
    } catch {
      // ignore transient error
    } finally {
      setLoading(false)
    }
  }, [docId, doctype])

  useEffect(() => {
    void loadActivities()
  }, [loadActivities])

  const loadMentionableUsers = useCallback(async () => {
    if (users.length > 0) return
    try {
      const res = await api.get<ShareableUser[]>('/users/shareable')
      if (res.code === 0 && Array.isArray(res.data)) {
        setUsers(res.data)
      }
    } catch {
      // ignore
    }
  }, [users.length])

  const filteredMentionUsers = useMemo(() => {
    const q = mentionQuery.trim().toLowerCase()
    const list = q
      ? users.filter((u) =>
          `${u.username} ${u.email || ''}`.toLowerCase().includes(q),
        )
      : users
    return list.slice(0, 8)
  }, [mentionQuery, users])

  const handleTextChange = (next: string) => {
    setCommentText(next)
    const match = next.match(/@([^\s@]{0,20})$/)
    if (match) {
      setMentionOpen(true)
      setMentionQuery(match[1] || '')
      void loadMentionableUsers()
    } else {
      setMentionOpen(false)
      setMentionQuery('')
    }
  }

  const insertMention = (user: ShareableUser) => {
    const displayName = formatUserDisplayName(user.username) || user.username
    setCommentText((prev) => prev.replace(/@([^\s@]{0,20})$/, `@${displayName} `))
    setMentionedIds((prev) => (prev.includes(user.id) ? prev : [...prev, user.id]))
    setMentionOpen(false)
    setMentionQuery('')
    textareaRef.current?.focus()
  }

  const handleSubmit = async () => {
    const trimmed = commentText.trim()
    if (!trimmed || submitting || readOnly) return
    setSubmitting(true)
    setError('')
    try {
      const res = await platformApi.postComment({
        doctype,
        doc_id: docId,
        content: trimmed,
        mentioned_user_ids: mentionedIds,
      })
      if (res.code !== 0) {
        setError(res.message || '发表评论失败')
        return
      }
      setCommentText('')
      setMentionedIds([])
      if (res.data) {
        setActivities((prev) => [res.data!, ...prev])
      } else {
        await loadActivities()
      }
    } catch {
      setError('发表评论失败，请稍后重试')
    } finally {
      setSubmitting(false)
    }
  }

  const visibleActivities = useMemo(() => {
    if (filter === 'all') return activities
    if (filter === 'comment') return activities.filter((a) => a.activity_type === 'comment')
    return activities.filter((a) => a.activity_type !== 'comment')
  }, [activities, filter])

  return (
    <section
      className={`rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-[#2F567E]" />
          <h3 className="text-xs font-semibold text-slate-900">{title}</h3>
          <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-slate-500">
            {activities.length}
          </span>
        </div>
        <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
          {(
            [
              ['all', '全部'],
              ['comment', '仅评论'],
              ['audit', '系统记录'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`rounded-md px-2 py-0.5 font-medium transition ${
                filter === key
                  ? 'bg-white text-[#2F567E] shadow-2xs'
                  : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {allowComment && !readOnly && (
        <div className="relative border-b border-slate-100 bg-slate-50/40 p-3.5">
          <textarea
            ref={textareaRef}
            rows={2}
            value={commentText}
            onChange={(e) => handleTextChange(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault()
                void handleSubmit()
              }
            }}
            placeholder="输入沟通备注或进展，输入 @ 可提及同事并发送提醒（Ctrl+Enter 发送）..."
            className="block w-full resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/12"
          />

          {mentionOpen && filteredMentionUsers.length > 0 && (
            <div className="absolute left-3.5 right-3.5 top-full z-20 -mt-1 max-h-48 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-xl">
              <div className="px-2.5 py-1 text-[10px] font-semibold text-slate-400">
                选择要提及的同事
              </div>
              {filteredMentionUsers.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => insertMention(u)}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-50"
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#2F567E]/10 text-[10px] font-semibold text-[#2F567E]">
                    {(formatUserDisplayName(u.username) || u.username).slice(0, 1).toUpperCase()}
                  </span>
                  <span className="font-medium">{formatUserDisplayName(u.username)}</span>
                  {u.email && <span className="truncate text-[11px] text-slate-400">{u.email}</span>}
                </button>
              ))}
            </div>
          )}

          {error && <p className="mt-1.5 text-xs text-rose-600">{error}</p>}

          <div className="mt-2 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setCommentText((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}@`)
                setMentionOpen(true)
                setMentionQuery('')
                void loadMentionableUsers()
                textareaRef.current?.focus()
              }}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-200/60 hover:text-slate-800"
            >
              <AtSign className="h-3.5 w-3.5" />
              提及同事
            </button>
            <button
              type="button"
              disabled={!commentText.trim() || submitting}
              onClick={() => void handleSubmit()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white transition hover:bg-[#254566] disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              发送评论
            </button>
          </div>
        </div>
      )}

      {allowComment && readOnly && (
        <div className="border-b border-amber-100 bg-amber-50/60 px-4 py-2 text-xs text-amber-800">
          当前处于只读附着视角，仅可查看历史记录，无法发表评论。
        </div>
      )}

      <div className="p-4">
        {loading && activities.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-6 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在加载操作记录...
          </div>
        ) : visibleActivities.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400">
            暂无{filter === 'comment' ? '评论' : '操作记录'}
          </div>
        ) : (
          <ol className="relative space-y-4 before:absolute before:bottom-2 before:left-[15px] before:top-2 before:w-px before:bg-slate-200/80">
            {visibleActivities.map((item) => {
              const meta = ACTIVITY_META[item.activity_type] || ACTIVITY_META.system
              const Icon = meta.icon
              const actorName = item.actor_name
                ? formatUserDisplayName(item.actor_name)
                : '系统'
              const realActorName =
                item.real_actor_name &&
                item.real_actor_user_id &&
                item.real_actor_user_id !== item.actor_user_id
                  ? formatUserDisplayName(item.real_actor_name)
                  : ''

              return (
                <li key={item.id} className="relative flex items-start gap-3">
                  <span
                    className={`relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ring-1 ${meta.tone}`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1 pt-0.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span className="font-semibold text-slate-800">{actorName}</span>
                      {realActorName && (
                        <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                          由 {realActorName} 代操作
                        </span>
                      )}
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                        {meta.label}
                      </span>
                      <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-slate-400 tabular-nums">
                        <Clock3 className="h-3 w-3" />
                        {formatDateTime(item.created_at)}
                      </span>
                    </div>

                    {item.content && (
                      <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-slate-700">
                        {item.content}
                      </p>
                    )}

                    {Array.isArray(item.diff) && item.diff.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {item.diff.map((diff, idx) => (
                          <span
                            key={`${diff.field}-${idx}`}
                            className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-md border border-slate-200/80 bg-slate-50 px-2 py-1 text-[11px]"
                          >
                            <span className="font-medium text-slate-600">
                              {diff.label || diff.field}：
                            </span>
                            <span className="text-rose-600 line-through">
                              {formatDiffVal(diff.old)}
                            </span>
                            <ArrowRight className="h-3 w-3 shrink-0 text-slate-400" />
                            <span className="font-semibold text-emerald-700">
                              {formatDiffVal(diff.new)}
                            </span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </li>
              )
            })}
          </ol>
        )}
      </div>
    </section>
  )
}

export default DocumentTimeline
