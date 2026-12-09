'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { Check, CheckCircle2, ExternalLink, Loader2, MessageSquare, Search, Send, Share2, Users, X } from 'lucide-react'
import api from '@/lib/api'
import type { Channel, WhatsAppDirectMessage } from '@/types'

interface ForwardToChannelModalProps {
  open: boolean
  chatId: string
  chatName: string
  messages: WhatsAppDirectMessage[]
  onClose: () => void
  onForwarded: (channelName: string, channelId: number) => void
}

function formatShortTime(ts: number) {
  if (!ts) return ''
  const d = new Date(ts * 1000)
  return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export default function ForwardToChannelModal({
  open,
  chatId,
  chatName,
  messages,
  onClose,
  onForwarded,
}: ForwardToChannelModalProps) {
  const [channels, setChannels] = useState<Channel[]>([])
  const [loading, setLoading] = useState(false)
  const [search, setSearch] = useState('')
  const [selectedChannelId, setSelectedChannelId] = useState<number | null>(null)
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [doneChannel, setDoneChannel] = useState<{ id: number; name: string } | null>(null)

  useEffect(() => {
    if (!open) return
    let active = true
    setLoading(true)
    setError('')
    setDoneChannel(null)
    setNote('')
    api
      .get<Channel[]>('/channels')
      .then((res) => {
        if (!active) return
        if (res.code === 0 && Array.isArray(res.data)) {
          const groupChannels = res.data.filter((ch) => ch.channel_type !== 'ai_private')
          setChannels(groupChannels)
          if (groupChannels.length > 0) {
            setSelectedChannelId((prev) => (prev && groupChannels.some((c) => c.id === prev) ? prev : groupChannels[0].id))
          }
        } else {
          setError(res.message || '无法加载团队频道列表')
        }
      })
      .catch(() => {
        if (active) setError('加载团队频道列表失败')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [open])

  const filteredChannels = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return channels
    return channels.filter((ch) => [ch.name, ch.description, ch.owner_name].some((v) => v?.toLowerCase().includes(q)))
  }, [channels, search])

  const selectedChannel = channels.find((ch) => ch.id === selectedChannelId) || null

  if (!open) return null

  const handleSubmit = async () => {
    if (!selectedChannelId || messages.length === 0 || submitting) return
    setSubmitting(true)
    setError('')
    try {
      const res = await api.post(`/whatsapp/chats/${encodeURIComponent(chatId)}/forward-to-channel`, {
        channel_id: selectedChannelId,
        chat_name: chatName,
        note: note.trim(),
        messages: messages.map((m) => ({
          id: m.id,
          sender_name: m.fromMe ? '我' : (m.senderName || chatName),
          from_me: m.fromMe,
          body: m.body || (m.mediaFilename ? `[附件] ${m.mediaFilename}` : '[媒体消息]'),
          timestamp: m.timestamp,
        })),
      })
      if (res.code !== 0) {
        setError(res.message || '转发到团队频道失败')
        return
      }
      const targetName = selectedChannel?.name || `频道 #${selectedChannelId}`
      setDoneChannel({ id: selectedChannelId, name: targetName })
      onForwarded(targetName, selectedChannelId)
    } catch (err) {
      setError(err instanceof Error ? err.message : '转发到团队频道失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="转发 WhatsApp 记录到团队频道"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose()
      }}
    >
      <div className="flex max-h-[min(86vh,680px)] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#2B7A69] text-white shadow-2xs">
              <Share2 className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-slate-900">转发聊天记录到团队频道</h2>
              <p className="text-[11px] text-slate-500">
                来自「{chatName}」的 {messages.length} 条记录 · 团队成员将实时收到同步消息
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="app-scroll min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}

          {doneChannel ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50/70 px-6 py-8 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#07C160] text-white shadow-md">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <div className="mt-3 text-base font-bold text-slate-900">已成功转发到「{doneChannel.name}」</div>
              <p className="mt-1 text-xs text-slate-600">
                共 {messages.length} 条 WhatsApp 客户聊天记录已同步到团队群聊，同事可立即查看并协同处理。
              </p>
              <div className="mt-5 flex items-center gap-2.5">
                <Link
                  href={`/channels?channel=${doneChannel.id}`}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#07C160] px-4 text-xs font-bold leading-none text-white shadow-sm transition hover:bg-[#06AD56]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>前往该团队频道查看</span>
                </Link>
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex h-9 items-center justify-center rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold leading-none text-slate-700 hover:bg-slate-50"
                >
                  继续留在 WhatsApp
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Preview of selected WhatsApp records */}
              <div className="rounded-xl border border-slate-200 bg-[#EFEAE2]/60 p-3">
                <div className="mb-2 flex items-center justify-between text-[11px] font-semibold text-slate-600">
                  <span>已选聊天记录预览（{messages.length} 条）</span>
                  <span className="rounded bg-white/80 px-1.5 py-0.5 text-[10px] text-emerald-700">WhatsApp 原文</span>
                </div>
                <div className="app-scroll max-h-36 space-y-1.5 overflow-y-auto pr-1">
                  {messages.map((m) => (
                    <div key={m.id} className="rounded-lg bg-white/95 px-2.5 py-1.5 text-xs shadow-2xs">
                      <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                        <span className={`font-semibold ${m.fromMe ? 'text-[#008069]' : 'text-slate-700'}`}>
                          {m.fromMe ? '我' : (m.senderName || chatName)}
                        </span>
                        <span className="tabular-nums">{formatShortTime(m.timestamp)}</span>
                      </div>
                      <div className="mt-0.5 line-clamp-2 whitespace-pre-wrap break-words text-slate-800">
                        {m.body || m.mediaFilename || '[媒体消息]'}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Target Team Channel Picker */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-800">选择目标团队频道群聊</label>
                  <span className="text-[11px] text-slate-400">{channels.length} 个可用群聊</span>
                </div>
                <div className="relative mb-2">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="搜索群聊名称或描述..."
                    className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs text-slate-800 outline-none focus:border-[#07C160] focus:bg-white focus:ring-2 focus:ring-emerald-100"
                  />
                </div>
                <div className="app-scroll max-h-48 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 bg-white">
                  {loading ? (
                    <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-400">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      加载团队频道中...
                    </div>
                  ) : filteredChannels.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-400">
                      {channels.length === 0 ? '暂无团队频道，请先前往「团队频道」新建群聊' : '没有匹配的团队频道'}
                    </div>
                  ) : (
                    filteredChannels.map((ch) => {
                      const active = selectedChannelId === ch.id
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => setSelectedChannelId(ch.id)}
                          className={`flex w-full items-center gap-3 px-3 py-2.5 text-left transition ${active ? 'bg-emerald-50/90' : 'hover:bg-slate-50'}`}
                        >
                          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] text-xs font-bold ${active ? 'bg-[#07C160] text-white' : 'bg-slate-100 text-slate-600'}`}>
                            <MessageSquare className="h-4 w-4" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-bold text-slate-900">{ch.name}</span>
                            <span className="mt-0.5 flex items-center gap-2 truncate text-[11px] text-slate-500">
                              <span className="inline-flex items-center gap-1"><Users className="h-3 w-3" />{ch.member_count || 1} 人</span>
                              {ch.description && <span className="truncate">· {ch.description}</span>}
                            </span>
                          </span>
                          <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${active ? 'border-[#07C160] bg-[#07C160] text-white' : 'border-slate-300 bg-white'}`}>
                            {active && <Check className="h-3 w-3" />}
                          </span>
                        </button>
                      )
                    })
                  )}
                </div>
              </div>

              {/* Optional follow-up note */}
              <div>
                <label className="mb-1.5 block text-xs font-bold text-slate-800">补充跟进说明（选填）</label>
                <textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  rows={2}
                  placeholder="例如：客户催单，请采购和仓库今天内确认交期并回复..."
                  className="w-full resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs leading-5 text-slate-800 outline-none focus:border-[#07C160] focus:ring-2 focus:ring-emerald-100"
                />
              </div>
            </>
          )}
        </div>

        {!doneChannel && (
          <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/70 px-5 py-3">
            <span className="truncate text-xs text-slate-500">
              {selectedChannel ? `目标群聊：${selectedChannel.name}` : '请选择一个目标频道'}
            </span>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="inline-flex h-9 items-center justify-center rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold leading-none text-slate-700 hover:bg-slate-50"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleSubmit()}
                disabled={!selectedChannelId || submitting || messages.length === 0}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#2F9E66] px-4 text-xs font-semibold leading-none text-white shadow-2xs transition hover:bg-[#278957] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                <span>{submitting ? '正在转发...' : '立即转发到该群聊'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
