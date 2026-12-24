'use client'

import { useEffect, useState } from 'react'
import {
  Archive,
  BellOff,
  Bot,
  Download,
  FileText,
  Image as ImageIcon,
  Loader2,
  LogOut,
  MessageCircle,
  Pencil,
  Pin,
  Plus,
  Settings,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { WhatsAppAvatarImage } from '@/components/whatsapp/WhatsAppAvatarImage'
import api from '@/lib/api'
import { formatUserDisplayName } from '@/lib/formatUserName'
import { imageThumbnailUrl } from '@/lib/imageTransform'
import type { Channel, ChannelMember, ChannelMessage, WhatsAppChannelLink } from '@/types'

interface ChannelInfoDrawerProps {
  open: boolean
  channel: Channel | null
  currentUserId: number | null
  members: ChannelMember[]
  whatsAppLink: WhatsAppChannelLink | null
  onClose: () => void
  onEditQuick: (channel: Channel) => void
  onOpenManage: () => void
  onTogglePin: (channel: Channel) => Promise<void>
  onUpdatePrefs: (channel: Channel, prefs: { is_muted?: boolean; is_archived?: boolean }, msg: string) => Promise<void>
  onLeaveChannel: (channel: Channel) => Promise<void>
  onDeleteChannel: (channel: Channel) => Promise<void>
  onPreviewImage: (message: ChannelMessage) => void
}

function initials(name: string) {
  return name.trim().slice(0, 2).toUpperCase() || '#'
}

function formatSize(size?: number) {
  if (!size) return ''
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}

export function ChannelInfoDrawer({
  open,
  channel,
  currentUserId,
  members,
  whatsAppLink,
  onClose,
  onEditQuick,
  onOpenManage,
  onTogglePin,
  onUpdatePrefs,
  onLeaveChannel,
  onDeleteChannel,
  onPreviewImage,
}: ChannelInfoDrawerProps) {
  const [mediaTab, setMediaTab] = useState<'image' | 'file'>('image')
  const [mediaItems, setMediaItems] = useState<ChannelMessage[]>([])
  const [loadingMedia, setLoadingMedia] = useState(false)
  const [acting, setActing] = useState(false)

  useEffect(() => {
    if (!open || !channel?.id) return
    let cancelled = false
    setLoadingMedia(true)
    api
      .get<ChannelMessage[]>(`/channels/${channel.id}/media?type=${mediaTab}&limit=48`)
      .then((res) => {
        if (!cancelled && res.code === 0 && Array.isArray(res.data)) {
          setMediaItems(res.data)
        }
      })
      .catch(() => {
        if (!cancelled) setMediaItems([])
      })
      .finally(() => {
        if (!cancelled) setLoadingMedia(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, channel?.id, mediaTab])

  if (!open || !channel) return null

  const displayName = channel.custom_name?.trim() || channel.name
  const isPrivateAI = channel.channel_type === 'ai_private'

  return (
    <aside className="fixed inset-0 z-[80] flex h-full w-full shrink-0 flex-col border-l border-[#E5E5E5] bg-[#F5F5F5] sm:static sm:z-auto sm:w-[310px] xl:w-[330px]">
      <div className="flex h-[58px] shrink-0 items-center justify-between border-b border-[#E5E5E5] bg-[#F5F5F5] px-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <Users className="h-4 w-4 text-[#07C160]" />
          <span>聊天信息</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 transition hover:bg-[#E7E7E7] hover:text-slate-900"
          title="关闭聊天信息"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="app-scroll min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
        {/* Group Header Card */}
        <div className="rounded-xl border border-[#EBEBEB] bg-white p-3.5 shadow-2xs">
          <div className="flex items-center gap-3">
            <div className={`flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg text-sm font-semibold text-white ${isPrivateAI ? 'bg-[#5B6B92]' : channel.whatsapp_chat_id ? 'bg-[#00A884]' : 'bg-[#07C160]'}`}>
              <WhatsAppAvatarImage
                src={channel.avatar_url || whatsAppLink?.whatsapp_chat_avatar_url}
                alt={displayName}
                fallback={isPrivateAI ? <Bot className="h-5 w-5" /> : <span>{initials(displayName)}</span>}
              />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-bold text-slate-900">{displayName}</div>
              {channel.custom_name && channel.custom_name !== channel.name && (
                <div className="truncate text-[11px] text-slate-400">原名：{channel.name}</div>
              )}
              <div className="mt-0.5 truncate text-[11px] text-slate-500">
                {channel.remark || channel.description || (isPrivateAI ? 'AI 专属助手对话' : `${channel.member_count || members.length || 1} 位成员`)}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onEditQuick(channel)}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-slate-200 text-slate-500 transition hover:bg-sky-50 hover:text-[#2481CC]"
              title="编辑名称与备注"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Telegram Circular Member Grid (displays uploaded user avatars) */}
        {!isPrivateAI && (
          <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-2xs">
            <div className="mb-2.5 flex items-center justify-between text-xs font-semibold text-slate-700">
              <span>群成员 ({members.length || channel.member_count || 0})</span>
              {channel.can_manage && (
                <button
                  type="button"
                  onClick={onOpenManage}
                  className="text-[11px] font-semibold text-[#2481CC] hover:underline"
                >
                  管理成员
                </button>
              )}
            </div>
            <div className="grid grid-cols-5 gap-2.5">
              {members.slice(0, 14).map((member) => {
                const memberDisplayName = formatUserDisplayName(member.username) || member.username
                return (
                <div key={member.user_id} className="flex flex-col items-center gap-1" title={`${memberDisplayName}${member.role === 'owner' ? '（群主）' : ''}`}>
                  <div className="relative flex h-10 w-10 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-[#2F6EA5] to-[#1E3A5F] text-xs font-semibold text-white">
                    {member.avatar ? (
                      <img src={member.avatar} alt={memberDisplayName} className="h-full w-full object-cover" />
                    ) : (
                      initials(memberDisplayName)
                    )}
                    {member.role === 'owner' && (
                      <span className="absolute -bottom-0.5 rounded-full bg-amber-500 px-1 text-[8px] font-bold leading-tight text-white">主</span>
                    )}
                  </div>
                  <span className="w-full truncate text-center text-[10px] text-slate-600">{memberDisplayName}</span>
                </div>
                )
              })}
              {channel.can_manage && (
                <button
                  type="button"
                  onClick={onOpenManage}
                  className="flex flex-col items-center gap-1 text-slate-400 transition hover:text-[#2481CC]"
                  title="邀请成员加入群聊"
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-full border border-dashed border-slate-300 bg-slate-50">
                    <Plus className="h-4 w-4" />
                  </div>
                  <span className="text-[10px]">邀请</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Shared Photos & Files Browser */}
        <div className="rounded-xl border border-[#EBEBEB] bg-white p-3.5 shadow-2xs">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-700">聊天文件与图片</span>
            <div className="inline-flex rounded-md bg-[#F0F0F0] p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setMediaTab('image')}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition ${mediaTab === 'image' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'}`}
              >
                <ImageIcon className="h-3 w-3" />
                图片
              </button>
              <button
                type="button"
                onClick={() => setMediaTab('file')}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition ${mediaTab === 'file' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'}`}
              >
                <FileText className="h-3 w-3" />
                文件
              </button>
            </div>
          </div>

          {loadingMedia ? (
            <div className="flex items-center justify-center gap-1.5 py-6 text-xs text-slate-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#07C160]" />
              加载中...
            </div>
          ) : mediaItems.length === 0 ? (
            <div className="rounded-lg bg-slate-50 py-6 text-center text-xs text-slate-400">
              暂无共享{mediaTab === 'image' ? '图片' : '文件'}
            </div>
          ) : mediaTab === 'image' ? (
            <div className="grid max-h-56 grid-cols-3 gap-1.5 overflow-y-auto">
              {mediaItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onPreviewImage(item)}
                  className="aspect-square overflow-hidden rounded-md bg-slate-100 transition hover:opacity-90"
                  title={item.attachment_filename || '点击查看大图'}
                >
                  <img
                    src={imageThumbnailUrl(item.attachment_url, 200)}
                    alt={item.attachment_filename || ''}
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                </button>
              ))}
            </div>
          ) : (
            <div className="max-h-56 divide-y divide-slate-100 overflow-y-auto">
              {mediaItems.map((item) => (
                <a
                  key={item.id}
                  href={item.attachment_url || '#'}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-2.5 py-2 text-left transition hover:bg-slate-50"
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-500">
                    <FileText className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-slate-800">{item.attachment_filename || '附件'}</div>
                    <div className="text-[10px] text-slate-400">
                      {formatUserDisplayName(item.sender_name) || '成员'} · {formatSize(item.attachment_size)}
                    </div>
                  </div>
                  <Download className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                </a>
              ))}
            </div>
          )}
        </div>

        {/* WeChat Switch Toggles */}
        <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-[#EBEBEB] bg-white text-xs shadow-2xs">
          <button
            type="button"
            disabled={acting}
            onClick={async () => {
              setActing(true)
              try { await onTogglePin(channel) } finally { setActing(false) }
            }}
            className="flex w-full items-center justify-between px-3.5 py-3 text-slate-700 transition hover:bg-slate-50"
          >
            <span className="flex items-center gap-2 font-medium">
              <Pin className="h-3.5 w-3.5 text-slate-400" />
              置顶聊天
            </span>
            <span className={`relative inline-flex h-5 w-9 items-center rounded-full transition ${channel.is_pinned ? 'bg-[#07C160]' : 'bg-slate-300'}`}>
              <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition ${channel.is_pinned ? 'translate-x-4' : 'translate-x-0.5'}`} />
            </span>
          </button>
          <button
            type="button"
            disabled={acting}
            onClick={async () => {
              setActing(true)
              try {
                await onUpdatePrefs(channel, { is_muted: !channel.is_muted }, channel.is_muted ? '已恢复消息提醒' : '已设为消息免打扰')
              } finally { setActing(false) }
            }}
            className="flex w-full items-center justify-between px-3.5 py-3 text-slate-700 transition hover:bg-slate-50"
          >
            <span className="flex items-center gap-2 font-medium">
              <BellOff className="h-3.5 w-3.5 text-slate-400" />
              消息免打扰
            </span>
            <span className={`relative inline-flex h-5 w-9 items-center rounded-full transition ${channel.is_muted ? 'bg-[#07C160]' : 'bg-slate-300'}`}>
              <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition ${channel.is_muted ? 'translate-x-4' : 'translate-x-0.5'}`} />
            </span>
          </button>
          <button
            type="button"
            disabled={acting}
            onClick={async () => {
              setActing(true)
              try {
                await onUpdatePrefs(channel, { is_archived: !channel.is_archived }, channel.is_archived ? '已恢复到聊天列表' : '已隐藏该会话')
              } finally { setActing(false) }
            }}
            className="flex w-full items-center justify-between px-3.5 py-3 text-slate-700 transition hover:bg-slate-50"
          >
            <span className="flex items-center gap-2 font-medium">
              <Archive className="h-3.5 w-3.5 text-slate-400" />
              不显示该聊天
            </span>
            <span className={`relative inline-flex h-5 w-9 items-center rounded-full transition ${channel.is_archived ? 'bg-[#07C160]' : 'bg-slate-300'}`}>
              <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition ${channel.is_archived ? 'translate-x-4' : 'translate-x-0.5'}`} />
            </span>
          </button>
        </div>

        {/* Management & Danger Actions */}
        <div className="space-y-1.5">
          {channel.can_manage && !isPrivateAI && (
            <button
              type="button"
              onClick={onOpenManage}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#EBEBEB] bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 shadow-2xs transition hover:bg-slate-50"
            >
              <Settings className="h-3.5 w-3.5 text-slate-500" />
              高级群设置（机器人 / WhatsApp / 备份）
            </button>
          )}
          {channel.owner_id !== currentUserId && !isPrivateAI && (
            <button
              type="button"
              onClick={() => void onLeaveChannel(channel)}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-200 bg-white px-4 py-2.5 text-xs font-semibold text-rose-600 shadow-2xs transition hover:bg-rose-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              退出群聊
            </button>
          )}
          {channel.can_manage && (
            <button
              type="button"
              onClick={() => void onDeleteChannel(channel)}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-200 bg-white px-4 py-2.5 text-xs font-semibold text-rose-600 shadow-2xs transition hover:bg-rose-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              解散并删除会话
            </button>
          )}
        </div>
      </div>
    </aside>
  )
}
