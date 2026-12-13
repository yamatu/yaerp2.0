'use client'

import { useMemo, useState } from 'react'
import { Bot, Check, Loader2, Search, Share2, X } from 'lucide-react'
import { WhatsAppAvatarImage } from '@/components/whatsapp/WhatsAppAvatarImage'
import { matchesWhatsAppSearch } from '@/lib/whatsappSearch'
import type { Channel } from '@/types'

interface ChannelBatchForwardModalProps {
  open: boolean
  selectedCount: number
  channels: Channel[]
  currentChannelId: number | null
  onClose: () => void
  onForward: (targetChannelIds: number[]) => Promise<void>
}

function displayName(c: Channel) {
  return c.custom_name?.trim() || c.name
}

export function ChannelBatchForwardModal({
  open,
  selectedCount,
  channels,
  currentChannelId,
  onClose,
  onForward,
}: ChannelBatchForwardModalProps) {
  const [query, setQuery] = useState('')
  const [pickedIds, setPickedIds] = useState<number[]>([])
  const [submitting, setSubmitting] = useState(false)

  const candidates = useMemo(() => {
    return channels
      .filter((c) => c.id !== currentChannelId && !c.is_archived)
      .filter((c) => matchesWhatsAppSearch([c.custom_name, c.name, c.remark, c.description], query))
  }, [channels, currentChannelId, query])

  if (!open || selectedCount === 0) return null

  const toggle = (id: number) => {
    setPickedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  const handleConfirm = async () => {
    if (pickedIds.length === 0 || submitting) return
    setSubmitting(true)
    try {
      await onForward(pickedIds)
      setPickedIds([])
      setQuery('')
      onClose()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      role="dialog"
      aria-modal="true"
      aria-label="批量转发消息到频道"
    >
      <div className="flex max-h-[82dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Share2 className="h-4 w-4 text-[#07C160]" />
            <span>批量转发 {selectedCount} 条消息</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="shrink-0 border-b border-slate-100 px-4 py-2.5">
          <label className="flex h-9 items-center gap-2 rounded-lg bg-[#F5F5F5] px-3">
            <Search className="h-4 w-4 text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索目标团队群聊或联系人..."
              className="min-w-0 flex-1 bg-transparent text-xs text-slate-800 outline-none"
            />
          </label>
        </div>

        <div className="app-scroll min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto">
          {candidates.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">没有可转发的目标群聊</div>
          ) : (
            candidates.map((ch) => {
              const checked = pickedIds.includes(ch.id)
              const label = displayName(ch)
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => toggle(ch.id)}
                  className={`flex w-full items-center gap-3 px-4 py-2.5 text-left transition ${checked ? 'bg-emerald-50/70' : 'hover:bg-slate-50'}`}
                >
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border transition ${
                      checked ? 'border-[#07C160] bg-[#07C160] text-white' : 'border-slate-300 bg-white'
                    }`}
                  >
                    {checked && <Check className="h-3.5 w-3.5" />}
                  </span>
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[#4E7A66] text-xs font-semibold text-white">
                    <WhatsAppAvatarImage
                      src={ch.avatar_url}
                      alt={label}
                      fallback={ch.channel_type === 'ai_private' ? <Bot className="h-4 w-4" /> : <span>{label.slice(0, 2).toUpperCase()}</span>}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-slate-900">{label}</div>
                    <div className="truncate text-[11px] text-slate-400">{ch.description || `${ch.member_count || 1} 位成员`}</div>
                  </div>
                </button>
              )
            })
          )}
        </div>

        <div className="flex shrink-0 items-center justify-between border-t border-slate-100 bg-slate-50/70 px-4 py-3">
          <span className="text-xs text-slate-500">已选 {pickedIds.length} 个目标群聊</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              取消
            </button>
            <button
              type="button"
              disabled={pickedIds.length === 0 || submitting}
              onClick={() => void handleConfirm()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#07C160] px-4 text-xs font-semibold text-white hover:bg-[#06AD56] disabled:opacity-45"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              发送转发
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
