'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  Bell,
  BellOff,
  Copy,
  Image as ImageIcon,
  Loader2,
  Pin,
  PinOff,
  Shield,
  UserRound,
  Users,
  X,
} from 'lucide-react'
import { WhatsAppAvatarImage } from '@/components/whatsapp/WhatsAppAvatarImage'
import api, { resolveApiPath } from '@/lib/api'
import type { WhatsAppChat, WhatsAppChatInfo, WhatsAppDirectMessage } from '@/types'

interface WhatsAppInfoDrawerProps {
  open: boolean
  chat: WhatsAppChat | null
  messages: WhatsAppDirectMessage[]
  onClose: () => void
  onChatAction: (chat: WhatsAppChat, action: 'pin' | 'unpin' | 'mute' | 'unmute' | 'archive' | 'unarchive') => Promise<void>
  onPreviewImage: (url: string) => void
  onCopy: (text: string, label: string) => void
}

export function WhatsAppInfoDrawer({
  open,
  chat,
  messages,
  onClose,
  onChatAction,
  onPreviewImage,
  onCopy,
}: WhatsAppInfoDrawerProps) {
  const [info, setInfo] = useState<WhatsAppChatInfo | null>(null)
  const [loading, setLoading] = useState(false)
  const [acting, setActing] = useState('')

  useEffect(() => {
    if (!open || !chat?.id) return
    let cancelled = false
    setLoading(true)
    api
      .get<WhatsAppChatInfo>(`/whatsapp/chats/${encodeURIComponent(chat.id)}/info`)
      .then((res) => {
        if (!cancelled && res.code === 0 && res.data) {
          setInfo(res.data)
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, chat?.id])

  const sharedImages = useMemo(() => {
    return messages
      .filter((m) => (m.type === 'image' || m.mediaMimetype?.startsWith('image/')) && (m.mediaDataUrl || m.mediaUrl))
      .slice(-12)
      .reverse()
  }, [messages])

  if (!open || !chat) return null

  const displayPhone = info?.phone || (chat.isGroup ? '' : chat.id.replace(/@(c|g)\.us$|@lid$/i, ''))
  const displayAbout = info?.about || chat.about || info?.description || chat.description || ''

  const run = async (action: 'pin' | 'unpin' | 'mute' | 'unmute' | 'archive' | 'unarchive') => {
    if (acting) return
    setActing(action)
    try {
      await onChatAction(chat, action)
    } finally {
      setActing('')
    }
  }

  return (
    <aside className="flex h-full w-full shrink-0 flex-col border-l border-[#E9EDEF] bg-[#F0F2F5] sm:w-[330px] xl:w-[360px]">
      <div className="flex h-[60px] shrink-0 items-center justify-between border-b border-[#E9EDEF] bg-white px-4">
        <div className="flex items-center gap-2.5 text-sm font-semibold text-[#111B21]">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#54656F] transition hover:bg-slate-100"
            title="关闭信息栏"
          >
            <X className="h-4 w-4" />
          </button>
          <span>{chat.isGroup ? '群组信息' : '联系人信息'}</span>
        </div>
        {loading && <Loader2 className="h-4 w-4 animate-spin text-[#00A884]" />}
      </div>

      <div className="app-scroll min-h-0 flex-1 space-y-2.5 overflow-y-auto pb-6">
        {/* Profile Hero */}
        <div className="flex flex-col items-center bg-white px-5 py-6 text-center shadow-[0_1px_2px_rgba(11,20,26,0.06)]">
          <div className={`flex h-24 w-24 items-center justify-center overflow-hidden rounded-full text-2xl font-bold shadow-sm ${chat.isGroup ? 'bg-teal-100 text-[#008069]' : 'bg-slate-200 text-slate-600'}`}>
            <WhatsAppAvatarImage
              src={info?.profilePicUrl || chat.profilePicUrl}
              alt={chat.name}
              fallback={chat.isGroup ? <Users className="h-10 w-10" /> : <UserRound className="h-10 w-10" />}
            />
          </div>
          <h3 className="mt-3 max-w-full truncate text-base font-bold text-[#111B21]">
            {info?.name || chat.name}
          </h3>
          {displayPhone && (
            <button
              type="button"
              onClick={() => onCopy(`+${displayPhone}`, '已复制客户号码')}
              className="mt-1 inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-[#54656F] transition hover:bg-emerald-50 hover:text-[#008069]"
              title="点击复制号码"
            >
              <span>+{displayPhone}</span>
              <Copy className="h-3 w-3" />
            </button>
          )}
          {chat.isGroup && (
            <div className="mt-1 text-xs text-[#667781]">
              群组 · {info?.participantCount || chat.participantCount || info?.participants?.length || 0} 位成员
            </div>
          )}
        </div>

        {/* About / Description */}
        {displayAbout && (
          <div className="bg-white px-5 py-3.5 shadow-[0_1px_2px_rgba(11,20,26,0.06)]">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[#667781]">
              {chat.isGroup ? '群简介' : '个性签名 (About)'}
            </div>
            <div className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-[#111B21]">
              {displayAbout}
            </div>
          </div>
        )}

        {/* Quick Actions */}
        <div className="divide-y divide-slate-100 bg-white shadow-[0_1px_2px_rgba(11,20,26,0.06)]">
          <button
            type="button"
            disabled={Boolean(acting)}
            onClick={() => void run(chat.pinned ? 'unpin' : 'pin')}
            className="flex w-full items-center gap-3 px-5 py-3 text-left text-sm text-[#111B21] transition hover:bg-slate-50 disabled:opacity-50"
          >
            {chat.pinned ? <PinOff className="h-4 w-4 text-[#54656F]" /> : <Pin className="h-4 w-4 text-[#00A884]" />}
            <span className="flex-1">{chat.pinned ? '取消置顶会话' : '置顶会话'}</span>
          </button>
          <button
            type="button"
            disabled={Boolean(acting)}
            onClick={() => void run(chat.isMuted ? 'unmute' : 'mute')}
            className="flex w-full items-center gap-3 px-5 py-3 text-left text-sm text-[#111B21] transition hover:bg-slate-50 disabled:opacity-50"
          >
            {chat.isMuted ? <Bell className="h-4 w-4 text-[#00A884]" /> : <BellOff className="h-4 w-4 text-[#54656F]" />}
            <span className="flex-1">{chat.isMuted ? '取消静音通知' : '静音通知'}</span>
          </button>
          <button
            type="button"
            disabled={Boolean(acting)}
            onClick={() => void run(chat.archived ? 'unarchive' : 'archive')}
            className="flex w-full items-center gap-3 px-5 py-3 text-left text-sm text-[#111B21] transition hover:bg-slate-50 disabled:opacity-50"
          >
            {chat.archived ? <ArchiveRestore className="h-4 w-4 text-[#00A884]" /> : <Archive className="h-4 w-4 text-[#54656F]" />}
            <span className="flex-1">{chat.archived ? '取消归档会话' : '归档会话'}</span>
          </button>
        </div>

        {/* Shared Media */}
        <div className="bg-white px-5 py-3.5 shadow-[0_1px_2px_rgba(11,20,26,0.06)]">
          <div className="mb-2.5 flex items-center justify-between text-xs font-semibold text-[#667781]">
            <span className="inline-flex items-center gap-1.5">
              <ImageIcon className="h-3.5 w-3.5 text-[#00A884]" />
              近期图片 ({sharedImages.length})
            </span>
          </div>
          {sharedImages.length === 0 ? (
            <div className="py-4 text-center text-xs text-slate-400">当前会话暂无已加载的图片</div>
          ) : (
            <div className="grid grid-cols-3 gap-1.5">
              {sharedImages.map((msg) => {
                const src = msg.mediaDataUrl || (msg.mediaUrl ? resolveApiPath(msg.mediaUrl) : '')
                if (!src) return null
                return (
                  <button
                    key={msg.id}
                    type="button"
                    onClick={() => onPreviewImage(src)}
                    className="aspect-square overflow-hidden rounded-md bg-slate-100 transition hover:opacity-90"
                  >
                    <img src={src} alt={msg.mediaFilename || '图片'} loading="lazy" className="h-full w-full object-cover" />
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Group Participants */}
        {chat.isGroup && (info?.participants?.length ?? 0) > 0 && (
          <div className="bg-white px-5 py-3.5 shadow-[0_1px_2px_rgba(11,20,26,0.06)]">
            <div className="mb-2.5 text-xs font-semibold text-[#667781]">
              群成员 ({info?.participants?.length})
            </div>
            <div className="space-y-2">
              {info?.participants?.map((member) => (
                <div key={member.id} className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-emerald-50 text-xs font-semibold text-[#008069]">
                    <WhatsAppAvatarImage
                      src={member.profilePicUrl}
                      alt={member.name}
                      fallback={<span>{(member.name || '?').slice(0, 2).toUpperCase()}</span>}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-[#111B21]">{member.name}</span>
                      {(member.isAdmin || member.isSuperAdmin) && (
                        <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#008069]">
                          <Shield className="h-2.5 w-2.5" />
                          管理员
                        </span>
                      )}
                    </div>
                    {member.number && <div className="truncate text-[11px] text-[#667781]">+{member.number}</div>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  )
}
