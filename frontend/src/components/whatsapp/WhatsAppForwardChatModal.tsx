'use client'

import { useMemo, useState } from 'react'
import { Loader2, Search, Send, UserRound, Users, X } from 'lucide-react'
import { WhatsAppAvatarImage } from '@/components/whatsapp/WhatsAppAvatarImage'
import { matchesWhatsAppChat } from '@/lib/whatsappSearch'
import type { WhatsAppChat, WhatsAppDirectMessage } from '@/types'

interface WhatsAppForwardChatModalProps {
  open: boolean
  messages: WhatsAppDirectMessage[]
  chats: WhatsAppChat[]
  currentChatId: string
  onClose: () => void
  onForward: (targetChatId: string, messages: WhatsAppDirectMessage[]) => Promise<void>
}

export function WhatsAppForwardChatModal({
  open,
  messages,
  chats,
  currentChatId,
  onClose,
  onForward,
}: WhatsAppForwardChatModalProps) {
  const [query, setQuery] = useState('')
  const [sendingTo, setSendingTo] = useState('')

  const filtered = useMemo(() => {
    return chats
      .filter((c) => c.id !== currentChatId)
      .filter((c) => matchesWhatsAppChat(c, query))
      .slice(0, 100)
  }, [chats, currentChatId, query])

  if (!open || messages.length === 0) return null

  const handlePick = async (chatId: string) => {
    if (sendingTo) return
    setSendingTo(chatId)
    try {
      await onForward(chatId, messages)
      onClose()
    } finally {
      setSendingTo('')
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
      aria-label="转发给 WhatsApp 联系人"
    >
      <div className="flex max-h-[80dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex shrink-0 items-center justify-between bg-[#00A884] px-5 py-3.5 text-white">
          <div className="flex items-center gap-2 text-sm font-bold">
            <Send className="h-4 w-4" />
            <span>转发 {messages.length} 条消息给 WhatsApp 好友</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg hover:bg-white/15"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="shrink-0 border-b border-slate-100 p-3">
          <label className="flex h-9 items-center gap-2 rounded-lg bg-[#F0F2F5] px-3">
            <Search className="h-4 w-4 text-[#54656F]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索目标联系人或群组..."
              className="min-w-0 flex-1 bg-transparent text-xs text-[#111B21] outline-none"
            />
          </label>
        </div>

        <div className="app-scroll min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">没有匹配的 WhatsApp 会话</div>
          ) : (
            filtered.map((chat) => (
              <button
                key={chat.id}
                type="button"
                disabled={Boolean(sendingTo)}
                onClick={() => void handlePick(chat.id)}
                className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition hover:bg-slate-50 disabled:opacity-50"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-slate-100 text-slate-500">
                  <WhatsAppAvatarImage
                    src={chat.profilePicUrl}
                    alt={chat.name}
                    fallback={chat.isGroup ? <Users className="h-5 w-5 text-[#008069]" /> : <UserRound className="h-5 w-5" />}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-[#111B21]">{chat.name}</div>
                  <div className="truncate text-[11px] text-[#667781]">{chat.lastMessage || chat.id.replace(/@(c|g)\.us$|@lid$/i, '')}</div>
                </div>
                {sendingTo === chat.id ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#00A884]" />
                ) : (
                  <Send className="h-3.5 w-3.5 shrink-0 text-[#00A884]" />
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
