'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  CheckCheck,
  CheckCircle2,
  CheckSquare,
  ChevronLeft,
  Clock,
  Copy,
  Download,
  FileText,
  Inbox,
  Link2,
  Loader2,
  LogOut,
  MessageCircle,
  MessageSquare,
  MessageSquarePlus,
  Paperclip,
  Phone,
  Pin,
  QrCode,
  RefreshCw,
  Reply,
  Save,
  Search,
  Send,
  Settings,
  Share2,
  Smile,
  Smartphone,
  Square,
  Trash2,
  UserRound,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react'
import { AuthGuard } from '@/components/auth/AuthGuard'
import { EmojiPickerPopover } from '@/components/chat/EmojiPickerPopover'
import ForwardToChannelModal from '@/components/whatsapp/ForwardToChannelModal'
import { WhatsAppAvatarImage } from '@/components/whatsapp/WhatsAppAvatarImage'
import { useBodyClass, useHistoryLayer, useMediaQuery } from '@/hooks/useMobileGestures'
import api, { resolveApiPath } from '@/lib/api'
import { matchesWhatsAppChat } from '@/lib/whatsappSearch'
import { wsClient } from '@/lib/ws'
import type { WhatsAppAccount, WhatsAppChat, WhatsAppContact, WhatsAppContactSyncResult, WhatsAppDirectMessage, WhatsAppResolvedChat } from '@/types'

function accountStatusLabel(status?: string) {
  switch (status) {
    case 'ready': return '在线已连接'
    case 'qr': return '等待手机扫码'
    case 'authenticated': return '正在同步会话'
    case 'initializing': return '正在启动客户端'
    case 'loading': return '正在加载聊天'
    case 'auth_failure': return '认证失败，请重新扫码'
    case 'error': return '连接异常'
    default: return '未连接'
  }
}

function formatChatTime(timestamp: number) {
  if (!timestamp) return ''
  const date = new Date(timestamp * 1000)
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

function formatBubbleTime(timestamp: number) {
  if (!timestamp) return ''
  return new Date(timestamp * 1000).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

function formatDateBadge(timestamp: number) {
  if (!timestamp) return ''
  const date = new Date(timestamp * 1000)
  const today = new Date()
  if (date.toDateString() === today.toDateString()) return '今天'
  return date.toLocaleDateString('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric' })
}

function formatPhoneFromChatId(chatId: string) {
  return chatId.replace(/@c\.us$|@g\.us$|@lid$/i, '')
}

type ChatFilterTab = 'all' | 'unread' | 'groups'
const COMPACT_LAYOUT_QUERY = '(max-width: 1023px)'

export default function WhatsAppWorkspacePage() {
  const [account, setAccount] = useState<WhatsAppAccount | null>(null)
  const [chats, setChats] = useState<WhatsAppChat[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingChats, setLoadingChats] = useState(false)
  const [acting, setActing] = useState('')
  const [about, setAbout] = useState('')
  const [savingAbout, setSavingAbout] = useState(false)
  const [search, setSearch] = useState('')
  const [filterTab, setFilterTab] = useState<ChatFilterTab>('all')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [markingReadChatId, setMarkingReadChatId] = useState('')
  const [markingAllRead, setMarkingAllRead] = useState(false)
  const [syncingContacts, setSyncingContacts] = useState(false)
  const [settingsModalOpen, setSettingsModalOpen] = useState(false)

  // Live direct chat state
  const [activeChatId, setActiveChatId] = useState('')
  const [messages, setMessages] = useState<WhatsAppDirectMessage[]>([])
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [composerText, setComposerText] = useState('')
  const [sending, setSending] = useState(false)
  const [uploadingFile, setUploadingFile] = useState(false)
  const [pendingAttachment, setPendingAttachment] = useState<{ id: number; name: string; previewUrl?: string; isImage?: boolean } | null>(null)
  const [replyTarget, setReplyTarget] = useState<WhatsAppDirectMessage | null>(null)
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [previewImageUrl, setPreviewImageUrl] = useState('')
  const [dragActive, setDragActive] = useState(false)

  // New Chat modal state (phone lookup + contacts picker)
  const [newChatOpen, setNewChatOpen] = useState(false)
  const [newChatPhone, setNewChatPhone] = useState('')
  const [resolvingPhone, setResolvingPhone] = useState(false)
  const [waContacts, setWaContacts] = useState<WhatsAppContact[]>([])
  const [loadingWaContacts, setLoadingWaContacts] = useState(false)
  const [contactSearch, setContactSearch] = useState('')
  const [deletingMessageId, setDeletingMessageId] = useState('')

  // Forward-to-team-channel state (single or multi-select)
  const [selectMode, setSelectMode] = useState(false)
  const [selectedMessageIds, setSelectedMessageIds] = useState<string[]>([])
  const [forwardMessages, setForwardMessages] = useState<WhatsAppDirectMessage[]>([])
  const [forwardModalOpen, setForwardModalOpen] = useState(false)

  const accountRequestRef = useRef(false)
  const chatsRequestRef = useRef(false)
  const messagesRequestRef = useRef(false)
  const lastChatsLoadAtRef = useRef(0)
  const accountStatusRef = useRef('')
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)

  const compactLayout = useMediaQuery(COMPACT_LAYOUT_QUERY)
  const closeActiveChat = useCallback(() => setActiveChatId(''), [])
  useHistoryLayer(compactLayout && Boolean(activeChatId), closeActiveChat)
  useBodyClass('fab-hidden', true)

  const loadAccount = useCallback(async () => {
    if (accountRequestRef.current) return null
    accountRequestRef.current = true
    try {
      const response = await api.get<WhatsAppAccount>('/whatsapp/account')
      if (response.code === 0 && response.data) {
        const previousStatus = accountStatusRef.current
        accountStatusRef.current = response.data.status
        setAccount(response.data)
        setAbout(response.data.about || '')
        if (response.data.status === 'ready' && previousStatus && previousStatus !== 'ready') {
          setError('')
          setNotice('WhatsApp 已成功登录连接，正在加载客户聊天列表...')
          lastChatsLoadAtRef.current = 0
        }
        return response.data
      }
      setError(response.message || '加载 WhatsApp 账号失败')
    } catch {
      setError('加载 WhatsApp 账号失败')
    } finally {
      accountRequestRef.current = false
    }
    return null
  }, [])

  const loadChats = useCallback(async () => {
    if (chatsRequestRef.current) return
    chatsRequestRef.current = true
    setLoadingChats(true)
    try {
      const response = await api.get<WhatsAppChat[]>('/whatsapp/chats')
      if (response.code !== 0) {
        setChats([])
        setError(response.message || '读取 WhatsApp 会话失败')
        return
      }
      const list = response.data || []
      setChats(list)
      setError('')
      lastChatsLoadAtRef.current = Date.now()
    } catch (requestError) {
      setChats([])
      setError(requestError instanceof Error ? requestError.message : '读取 WhatsApp 会话失败，请检查连接后重试')
    } finally {
      chatsRequestRef.current = false
      setLoadingChats(false)
    }
  }, [])

  const loadMessages = useCallback(async (chatId: string, silent = false) => {
    if (!chatId || messagesRequestRef.current) return
    messagesRequestRef.current = true
    if (!silent) setLoadingMessages(true)
    try {
      const res = await api.get<WhatsAppDirectMessage[]>(`/whatsapp/chats/${encodeURIComponent(chatId)}/messages?limit=80&include_media=0`)
      if (res.code === 0 && Array.isArray(res.data)) {
        setMessages(res.data)
        if (!silent) {
          requestAnimationFrame(() => messagesEndRef.current?.scrollIntoView({ behavior: 'auto' }))
        }
      } else if (!silent) {
        setError(res.message || '读取客户消息记录失败')
      }
    } catch {
      if (!silent) setError('读取客户消息记录失败')
    } finally {
      messagesRequestRef.current = false
      if (!silent) setLoadingMessages(false)
    }
  }, [])

  useEffect(() => {
    void (async () => {
      setLoading(true)
      const current = await loadAccount()
      if (current?.status === 'ready') await loadChats()
      setLoading(false)
    })()
  }, [loadAccount, loadChats])

  // Poll account status & chats while visible
  useEffect(() => {
    const timer = window.setInterval(async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      const current = await loadAccount()
      if (current?.status === 'ready' && Date.now() - lastChatsLoadAtRef.current >= 20000) {
        await loadChats()
      } else if (current && current.status !== 'ready') {
        setChats((existing) => (existing.length === 0 ? existing : []))
        setActiveChatId('')
        setMessages([])
        lastChatsLoadAtRef.current = 0
      }
    }, 3500)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void loadAccount()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [loadAccount, loadChats])

  const connected = account?.status === 'ready'
  const canStart = !account || ['disconnected', 'error', 'auth_failure'].includes(account.status)

  // Auto-select first chat on desktop when connected
  useEffect(() => {
    if (!connected || compactLayout || activeChatId || chats.length === 0) return
    setActiveChatId(chats[0].id)
  }, [connected, compactLayout, activeChatId, chats])

  // Load & auto-poll active customer chat messages (lightweight fallback; WS drives instant updates)
  useEffect(() => {
    if (!connected || !activeChatId) {
      setMessages([])
      return
    }
    setSelectMode(false)
    setSelectedMessageIds([])
    setReplyTarget(null)
    void loadMessages(activeChatId, false)
    const poll = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      void loadMessages(activeChatId, true)
    }, 20000)
    return () => window.clearInterval(poll)
  }, [connected, activeChatId, loadMessages])

  // Real-time WebSocket subscription for incoming/outgoing WhatsApp events
  const activeChatIdRef = useRef(activeChatId)
  activeChatIdRef.current = activeChatId
  useEffect(() => {
    wsClient.connect()
    let refreshTimer: number | null = null
    const off = wsClient.on('whatsapp_event', (msg) => {
      const payload = (msg.value || {}) as { eventType?: string; chatId?: string }
      if (refreshTimer) window.clearTimeout(refreshTimer)
      refreshTimer = window.setTimeout(() => {
        if (payload.eventType === 'status') {
          void loadAccount()
        }
        if (connected) {
          void loadChats()
          if (activeChatIdRef.current && (!payload.chatId || payload.chatId === activeChatIdRef.current)) {
            void loadMessages(activeChatIdRef.current, true)
          }
        }
      }, 220)
    })
    return () => {
      off()
      if (refreshTimer) window.clearTimeout(refreshTimer)
    }
  }, [connected, loadAccount, loadChats, loadMessages])

  const runAction = async (action: 'start' | 'restart' | 'logout') => {
    setActing(action)
    setError('')
    setNotice('')
    try {
      const response = await api.post(`/whatsapp/account/${action}`)
      if (response.code !== 0) {
        setError(response.message || 'WhatsApp 账号操作失败')
        return
      }
      setNotice(action === 'logout' ? '已安全退出 WhatsApp 登录。' : '正在初始化 WhatsApp 会话，请稍候扫码...')
      if (action === 'logout') setSettingsModalOpen(false)
      window.setTimeout(() => void loadAccount(), 700)
    } catch {
      setError('WhatsApp 账号操作失败')
    } finally {
      setActing('')
    }
  }

  const saveAbout = async () => {
    if (!account || account.status !== 'ready') return
    setSavingAbout(true)
    setError('')
    try {
      const response = await api.put<WhatsAppAccount>('/whatsapp/account/about', { about: about.trim() })
      if (response.code !== 0 || !response.data) {
        setError(response.message || '保存个人签名失败')
        return
      }
      setAccount(response.data)
      setNotice('WhatsApp 个人简介已更新')
    } catch {
      setError('保存个人签名失败')
    } finally {
      setSavingAbout(false)
    }
  }

  const syncContactsToChannels = async () => {
    if (!connected || syncingContacts) return
    setSyncingContacts(true)
    setError('')
    setNotice('')
    try {
      const response = await api.post<WhatsAppContactSyncResult>('/whatsapp/contacts/sync-channels', { limit: 1000 })
      if (response.code !== 0 || !response.data) {
        setError(response.message || '同步联系人到团队频道失败')
        return
      }
      const failureText = response.data.failed > 0 ? `，${response.data.failed} 个失败` : ''
      setNotice(`已同步 ${response.data.created} 个 WhatsApp 联系人到团队频道（跳过/更新 ${response.data.skipped} 个${failureText}）`)
    } catch {
      setError('同步联系人到团队频道失败')
    } finally {
      setSyncingContacts(false)
    }
  }

  const markChatRead = async (chat: WhatsAppChat) => {
    if (!connected || markingReadChatId) return
    setMarkingReadChatId(chat.id)
    setError('')
    try {
      const response = await api.post(`/whatsapp/chats/${encodeURIComponent(chat.id)}/read`)
      if (response.code !== 0) {
        setError(response.message || '标记已读失败')
        return
      }
      setChats((current) => current.map((item) => (item.id === chat.id ? { ...item, unreadCount: 0 } : item)))
    } catch {
      setError('标记已读失败')
    } finally {
      setMarkingReadChatId('')
    }
  }

  const markAllChatsRead = async () => {
    const targets = chats.filter((chat) => chat.unreadCount > 0)
    if (targets.length === 0 || markingAllRead || !connected) return
    setMarkingAllRead(true)
    setError('')
    let done = 0
    for (const chat of targets) {
      try {
        const res = await api.post(`/whatsapp/chats/${encodeURIComponent(chat.id)}/read`)
        if (res.code === 0) {
          done += 1
          setChats((cur) => cur.map((item) => (item.id === chat.id ? { ...item, unreadCount: 0 } : item)))
        }
      } catch {
        // continue
      }
    }
    setMarkingAllRead(false)
    setNotice(`已将 ${done} 个未读会话全部标记为已读`)
  }

  const handleSelectChat = (chat: WhatsAppChat) => {
    setActiveChatId(chat.id)
    if (chat.unreadCount > 0) {
      void markChatRead(chat)
    }
  }

  const handleUploadAttachment = async (file?: File) => {
    if (!file || uploadingFile) return
    setUploadingFile(true)
    setError('')
    const isImage = file.type.startsWith('image/')
    const localPreviewUrl = isImage ? URL.createObjectURL(file) : undefined
    try {
      const res = await api.upload(file)
      if (res.code !== 0 || !res.data?.id) {
        if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl)
        setError(res.message || '附件上传失败')
        return
      }
      setPendingAttachment((prev) => {
        if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl)
        return { id: res.data!.id, name: file.name || 'image.png', previewUrl: localPreviewUrl, isImage }
      })
    } catch {
      if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl)
      setError('附件上传失败')
    } finally {
      setUploadingFile(false)
    }
  }

  const clearPendingAttachment = () => {
    setPendingAttachment((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl)
      return null
    })
  }

  const handleComposerPaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(event.clipboardData?.items || [])
    const imageItem = items.find((item) => item.kind === 'file' && item.type.startsWith('image/'))
    if (!imageItem) return
    const blob = imageItem.getAsFile()
    if (!blob) return
    event.preventDefault()
    const ext = (blob.type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '') || 'png'
    const file = new File([blob], `pasted-image-${Date.now()}.${ext}`, { type: blob.type || 'image/png' })
    void handleUploadAttachment(file)
  }

  const insertEmojiAtCursor = (emoji: string) => {
    const el = composerRef.current
    if (!el) {
      setComposerText((prev) => prev + emoji)
      return
    }
    const start = el.selectionStart ?? composerText.length
    const end = el.selectionEnd ?? composerText.length
    const next = composerText.slice(0, start) + emoji + composerText.slice(end)
    setComposerText(next)
    requestAnimationFrame(() => {
      el.focus()
      const pos = start + emoji.length
      el.setSelectionRange(pos, pos)
    })
  }

  const openNewChatModal = async () => {
    setNewChatOpen(true)
    setNewChatPhone('')
    setContactSearch('')
    if (waContacts.length === 0 && connected && !loadingWaContacts) {
      setLoadingWaContacts(true)
      try {
        const res = await api.get<WhatsAppContact[]>('/whatsapp/contacts?limit=500')
        if (res.code === 0 && Array.isArray(res.data)) {
          setWaContacts(res.data)
        }
      } catch {
        // non-fatal; phone lookup still works
      } finally {
        setLoadingWaContacts(false)
      }
    }
  }

  const openOrCreateChatEntry = (chatId: string, name: string, profilePicUrl = '') => {
    setChats((prev) => {
      if (prev.some((c) => c.id === chatId)) return prev
      return [
        {
          id: chatId,
          name: name || formatPhoneFromChatId(chatId),
          isGroup: chatId.endsWith('@g.us'),
          unreadCount: 0,
          timestamp: Math.floor(Date.now() / 1000),
          pinned: false,
          archived: false,
          isMuted: false,
          profilePicUrl,
          about: '',
          description: '',
          participantCount: 0,
          lastMessage: '',
        },
        ...prev,
      ]
    })
    setActiveChatId(chatId)
    setNewChatOpen(false)
    requestAnimationFrame(() => composerRef.current?.focus())
  }

  const handleResolveNewPhone = async () => {
    const cleaned = newChatPhone.trim()
    if (!cleaned || resolvingPhone) return
    setResolvingPhone(true)
    setError('')
    try {
      const res = await api.post<WhatsAppResolvedChat>('/whatsapp/chats/resolve', { phone: cleaned })
      if (res.code !== 0 || !res.data?.chatId) {
        setError(res.message || '无法识别该 WhatsApp 号码，请确认包含国家区号')
        return
      }
      openOrCreateChatEntry(res.data.chatId, res.data.name, res.data.profilePicUrl)
    } catch (err) {
      setError(err instanceof Error ? err.message : '查找 WhatsApp 号码失败')
    } finally {
      setResolvingPhone(false)
    }
  }

  const handleDeleteDirectMessage = async (msg: WhatsAppDirectMessage) => {
    if (!activeChatId || deletingMessageId || !msg.fromMe) return
    if (!window.confirm('确认撤回/删除这条 WhatsApp 消息吗？')) return
    setDeletingMessageId(msg.id)
    setError('')
    try {
      const res = await api.post(`/whatsapp/chats/${encodeURIComponent(activeChatId)}/messages/${encodeURIComponent(msg.id)}/delete`, { everyone: true })
      if (res.code !== 0) {
        setError(res.message || '撤回消息失败')
        return
      }
      setMessages((prev) => prev.filter((item) => item.id !== msg.id))
      setNotice('已撤回该条 WhatsApp 消息')
    } catch {
      setError('撤回消息失败')
    } finally {
      setDeletingMessageId('')
    }
  }

  const handleCopyMessageText = async (text: string) => {
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      setNotice('已复制消息文本')
    } catch {
      setError('复制失败，请手动复制')
    }
  }

  const handleSendDirectMessage = async () => {
    if (!activeChatId || sending) return
    const text = composerText.trim()
    const attachment = pendingAttachment
    if (!text && !attachment) return
    const quote = replyTarget
    const tempId = `optimistic-${Date.now()}`
    const nowTs = Math.floor(Date.now() / 1000)
    const optimisticMsg: WhatsAppDirectMessage = {
      id: tempId,
      chatId: activeChatId,
      fromMe: true,
      body: text || attachment?.name || '[附件]',
      type: attachment?.isImage ? 'image' : attachment ? 'document' : 'chat',
      timestamp: nowTs,
      hasMedia: Boolean(attachment),
      ack: 0,
      senderName: account?.display_name || account?.username || '我',
      quotedMessageId: quote?.id,
      quotedMessageBody: quote?.body,
      quotedMessageSenderName: quote?.fromMe ? '自己' : quote?.senderName,
      mediaDataUrl: attachment?.previewUrl,
      mediaFilename: attachment?.name,
    }
    setSending(true)
    setError('')
    setMessages((prev) => [...prev, optimisticMsg])
    setComposerText('')
    setReplyTarget(null)
    setPendingAttachment(null)
    setEmojiOpen(false)
    requestAnimationFrame(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }))
    try {
      const res = await api.post<WhatsAppDirectMessage>(`/whatsapp/chats/${encodeURIComponent(activeChatId)}/messages`, {
        content: text,
        quoted_message_id: quote?.id || '',
        attachment_id: attachment?.id ?? undefined,
      })
      if (res.code !== 0 || !res.data) {
        setMessages((prev) => prev.filter((m) => m.id !== tempId))
        setComposerText(text)
        if (attachment) setPendingAttachment(attachment)
        if (quote) setReplyTarget(quote)
        setError(res.message || '发送 WhatsApp 消息失败')
        return
      }
      if (attachment?.previewUrl) URL.revokeObjectURL(attachment.previewUrl)
      const sentMsg: WhatsAppDirectMessage = {
        ...res.data,
        quotedMessageBody: res.data.quotedMessageBody || quote?.body,
        quotedMessageSenderName: res.data.quotedMessageSenderName || (quote ? (quote.fromMe ? '自己' : quote.senderName) : undefined),
      }
      setMessages((prev) => prev.map((m) => (m.id === tempId ? sentMsg : m)))
      setChats((prev) =>
        prev.map((c) =>
          c.id === activeChatId
            ? { ...c, lastMessage: sentMsg.body || '[附件]', timestamp: sentMsg.timestamp || nowTs }
            : c,
        ),
      )
      requestAnimationFrame(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }))
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId))
      setComposerText(text)
      if (attachment) setPendingAttachment(attachment)
      if (quote) setReplyTarget(quote)
      setError(err instanceof Error ? err.message : '发送 WhatsApp 消息失败')
    } finally {
      setSending(false)
    }
  }

  const toggleMessageSelection = (id: string) => {
    setSelectedMessageIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  const openSingleForward = (msg: WhatsAppDirectMessage) => {
    setForwardMessages([msg])
    setForwardModalOpen(true)
  }

  const openBatchForward = () => {
    const chosen = messages.filter((m) => selectedMessageIds.includes(m.id))
    if (chosen.length === 0) return
    setForwardMessages(chosen)
    setForwardModalOpen(true)
  }

  const sortedChats = useMemo(() => {
    return chats
      .filter((chat) => {
        if (filterTab === 'unread') return chat.unreadCount > 0
        if (filterTab === 'groups') return chat.isGroup
        return true
      })
      .filter((chat) => matchesWhatsAppChat(chat, search))
      .sort((a, b) => {
        const pinDiff = Number(b.pinned) - Number(a.pinned)
        if (pinDiff !== 0) return pinDiff
        const unreadDiff = Number(b.unreadCount > 0) - Number(a.unreadCount > 0)
        if (unreadDiff !== 0) return unreadDiff
        return b.timestamp - a.timestamp
      })
  }, [chats, filterTab, search])

  const filteredWaContacts = useMemo(() => {
    const kw = contactSearch.trim().toLowerCase()
    if (!kw) return waContacts.slice(0, 80)
    return waContacts
      .filter((c) => [c.name, c.number, c.id].some((v) => v?.toLowerCase().includes(kw)))
      .slice(0, 80)
  }, [waContacts, contactSearch])

  const totalUnread = useMemo(() => chats.reduce((sum, c) => sum + (c.unreadCount > 0 ? c.unreadCount : 0), 0), [chats])
  const activeChat = chats.find((c) => c.id === activeChatId) || null

  return (
    <AuthGuard>
      <div className="flex h-[calc(100dvh-var(--mobile-tabbar-offset)-var(--mobile-impersonation-offset))] flex-col overflow-hidden bg-[#EAE6DF] md:h-[calc(100dvh-var(--app-topbar-height))] md:p-0">
        {/* Authentic Edge-to-Edge WhatsApp Web Frame */}
        <div className="flex h-full w-full flex-col overflow-hidden bg-white">
          {/* Status alerts */}
          {(error || notice) && (
            <div className={`flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2 text-xs font-medium ${error ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>
              <span>{error || notice}</span>
              <button type="button" onClick={() => { setError(''); setNotice('') }} className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-black/5">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {loading ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-[#F0F2F5] text-sm text-slate-500">
              <Loader2 className="h-7 w-7 animate-spin text-[#00A884]" />
              <span>正在连接 WhatsApp Web 会话引擎...</span>
            </div>
          ) : !connected ? (
            /* Authentic WhatsApp Web QR Login Onboarding Experience */
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-[#F0F2F5]">
              <div className="bg-[#2B7A69] px-4 pb-16 pt-5 text-white sm:px-6 sm:pb-20 sm:pt-8">
                <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/20 shadow-xs sm:h-11 sm:w-11">
                      <MessageCircle className="h-5 w-5 sm:h-6 sm:w-6" />
                    </span>
                    <div className="min-w-0">
                      <h1 className="text-base font-bold tracking-tight sm:text-lg">WhatsApp Web 客户工作台</h1>
                      <p className="mt-0.5 text-xs text-emerald-50">手机扫码登录后，即可直接在此与海外客户实时聊天，并一键转发记录到团队频道</p>
                    </div>
                  </div>
                  <span className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-black/15 px-3 text-xs font-semibold leading-none">
                    <WifiOff className="h-3.5 w-3.5" />
                    {accountStatusLabel(account?.status)}
                  </span>
                </div>
              </div>

              <div className="mx-auto -mt-12 mb-8 w-full max-w-4xl px-3 sm:-mt-14 sm:px-4">
                <div className="grid gap-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-xl sm:gap-6 sm:p-6 md:grid-cols-[minmax(0,1fr)_300px] md:p-8">
                  <div className="flex flex-col justify-between gap-5">
                    <div>
                      <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-[#008069]">
                        <QrCode className="h-3.5 w-3.5" />
                        扫码绑定您的业务 WhatsApp 账号
                      </div>
                      <h2 className="mt-3 text-xl font-bold text-slate-900">在 YaERP 中像 WhatsApp 网页版一样直接沟通</h2>
                      <ol className="mt-4 space-y-3 text-sm leading-6 text-slate-600">
                        <li className="flex items-start gap-2.5">
                          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#2B7A69] text-[11px] font-bold text-white">1</span>
                          <span>打开手机上的 <strong>WhatsApp</strong> 应用</span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#2B7A69] text-[11px] font-bold text-white">2</span>
                          <span>点击右上角 <strong>菜单 (⋮)</strong> 或 <strong>设置</strong>，选择 <strong>已关联的设备 (Linked Devices)</strong></span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#2B7A69] text-[11px] font-bold text-white">3</span>
                          <span>点击 <strong>关联新设备</strong>，将手机镜头对准右侧二维码完成登录</span>
                        </li>
                      </ol>

                      {account?.last_error && (
                        <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs leading-5 text-rose-700">
                          {account.last_error}
                        </div>
                      )}
                    </div>

                    <div className="space-y-3 border-t border-slate-100 pt-4">
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <div className="flex items-center gap-2 rounded-lg bg-emerald-50/70 px-3 py-2 text-xs font-medium text-emerald-900">
                          <MessageCircle className="h-4 w-4 shrink-0 text-[#00A884]" />
                          登录后直接收发文字/图片/文件
                        </div>
                        <div className="flex items-center gap-2 rounded-lg bg-blue-50/70 px-3 py-2 text-xs font-medium text-blue-900">
                          <Share2 className="h-4 w-4 shrink-0 text-blue-600" />
                          选中客户聊天记录一键转发到团队群聊
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {canStart && (
                          <button
                            type="button"
                            onClick={() => void runAction('start')}
                            disabled={Boolean(acting)}
                            className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#2B7A69] px-5 text-sm font-semibold leading-none text-white shadow-2xs transition hover:bg-[#236557] disabled:opacity-50"
                          >
                            {acting === 'start' ? <Loader2 className="h-4 w-4 animate-spin" /> : <QrCode className="h-4 w-4" />}
                            <span>生成登录二维码</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void runAction('restart')}
                          disabled={Boolean(acting)}
                          className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold leading-none text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${acting === 'restart' ? 'animate-spin' : ''}`} />
                          <span>重新连接 / 刷新二维码</span>
                        </button>
                        <Link
                          href="/channels"
                          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3.5 text-xs font-semibold leading-none text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
                        >
                          <MessageSquare className="h-3.5 w-3.5 text-[#07C160]" />
                          <span>前往团队频道</span>
                        </Link>
                      </div>
                    </div>
                  </div>

                  {/* Right QR Box */}
                  <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-[#F8FAFB] p-5 text-center">
                    {account?.status === 'qr' && account.qr_data_url ? (
                      <>
                        <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                          <img src={account.qr_data_url} alt="WhatsApp Web 登录二维码" className="h-56 w-56 object-contain" />
                        </div>
                        <p className="mt-3 text-xs font-semibold text-[#008069]">请使用手机 WhatsApp 扫描二维码</p>
                        <p className="mt-1 text-[11px] text-slate-400">二维码每 20 秒自动刷新，请勿关闭页面</p>
                      </>
                    ) : account?.status === 'initializing' || account?.status === 'loading' || account?.status === 'authenticated' || account?.status === 'qr' ? (
                      <div className="flex h-56 flex-col items-center justify-center gap-3 text-slate-500">
                        <Loader2 className="h-9 w-9 animate-spin text-[#00A884]" />
                        <div className="text-xs font-semibold text-slate-700">{accountStatusLabel(account?.status)}</div>
                        <div className="text-[11px] text-slate-400">正在准备安全加密通道，请稍候...</div>
                      </div>
                    ) : (
                      <div className="flex h-56 flex-col items-center justify-center gap-3 text-slate-400">
                        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-50 text-[#00A884]">
                          <Smartphone className="h-8 w-8" />
                        </div>
                        <div className="text-xs font-semibold text-slate-700">尚未启动 WhatsApp 会话</div>
                        <div className="max-w-[200px] text-[11px] leading-5 text-slate-400">点击左侧「生成登录二维码」即可快速扫码上线</div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* Authentic WhatsApp Web Two-Pane Live Chat Workspace */
            <div className="flex min-h-0 flex-1 overflow-hidden">
              {/* Left WhatsApp Chat List Sidebar */}
              <aside className={`${compactLayout && activeChatId ? 'hidden' : 'flex'} min-h-0 w-full shrink-0 flex-col border-r border-[#E9EDEF] bg-white lg:w-[350px] xl:w-[380px]`}>
                {/* WhatsApp Top User Bar (#F0F2F5) */}
                <div className="flex h-[58px] shrink-0 items-center justify-between gap-2 border-b border-[#E9EDEF] bg-[#F0F2F5] px-3.5">
                  <button
                    type="button"
                    onClick={() => setSettingsModalOpen(true)}
                    className="flex min-w-0 items-center gap-2.5 rounded-lg p-1 text-left transition hover:bg-black/5"
                    title="查看 WhatsApp 账号信息与绑定设置"
                  >
                    <div className="relative flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#00A884] text-white">
                      <WhatsAppAvatarImage src={account?.profile_pic_url} alt={account?.display_name || 'WhatsApp'} fallback={<UserRound className="h-4 w-4" />} />
                      <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-[#25D366] ring-2 ring-[#F0F2F5]" />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-bold text-[#111B21]">{account?.display_name || account?.username || 'WhatsApp'}</div>
                      <div className="flex items-center gap-1 text-[11px] text-[#008069]">
                        <Wifi className="h-3 w-3" />
                        <span className="truncate">{account?.phone_number ? `+${account.phone_number}` : '已连接'}</span>
                      </div>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    {totalUnread > 0 && (
                      <button
                        type="button"
                        onClick={() => void markAllChatsRead()}
                        disabled={markingAllRead}
                        className="inline-flex h-8 items-center gap-1 rounded-full bg-[#25D366]/15 px-2 text-[11px] font-bold text-[#008069] transition hover:bg-[#25D366]/25"
                        title="全部标记为已读"
                      >
                        <CheckCheck className="h-3.5 w-3.5" />
                        <span>{totalUnread}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void openNewChatModal()}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#008069] transition hover:bg-[#00A884]/15"
                      title="发起新聊天（输入手机号或选择联系人）"
                      aria-label="发起新聊天"
                    >
                      <MessageSquarePlus className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void syncContactsToChannels()}
                      disabled={syncingContacts}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#54656F] transition hover:bg-black/5 hover:text-[#008069]"
                      title="同步联系人到团队频道"
                      aria-label="同步联系人到团队频道"
                    >
                      <Link2 className={`h-4 w-4 ${syncingContacts ? 'animate-spin' : ''}`} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void loadChats()}
                      disabled={loadingChats}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#54656F] transition hover:bg-black/5 hover:text-[#111B21]"
                      title="刷新会话列表"
                      aria-label="刷新会话列表"
                    >
                      <RefreshCw className={`h-4 w-4 ${loadingChats ? 'animate-spin' : ''}`} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setSettingsModalOpen(true)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#54656F] transition hover:bg-black/5 hover:text-[#111B21]"
                      title="WhatsApp 账号设置与退出"
                      aria-label="WhatsApp 账号设置"
                    >
                      <Settings className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Search & WhatsApp Filter Chips */}
                <div className="shrink-0 space-y-2 border-b border-[#E9EDEF] bg-white px-3 py-2.5">
                  <label className="flex h-9 items-center gap-2.5 rounded-lg bg-[#F0F2F5] px-3 text-xs text-[#54656F] focus-within:bg-white focus-within:ring-1 focus-within:ring-[#00A884]">
                    <Search className="h-4 w-4 shrink-0 text-[#54656F]" />
                    <input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="搜索客户名称、号码或最近消息"
                      className="min-w-0 flex-1 bg-transparent text-[13px] text-[#111B21] outline-none placeholder:text-[#667781]"
                    />
                    {search && (
                      <button type="button" onClick={() => setSearch('')} className="text-[#667781] hover:text-[#111B21]">
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </label>
                  <div className="flex items-center gap-1.5">
                    {([
                      ['all', `全部 (${chats.length})`],
                      ['unread', `未读${totalUnread > 0 ? ` (${chats.filter((c) => c.unreadCount > 0).length})` : ''}`],
                      ['groups', '群组'],
                    ] as const).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setFilterTab(key)}
                        className={`inline-flex h-7 items-center justify-center rounded-full px-3 text-xs font-semibold leading-none transition ${
                          filterTab === key
                            ? 'bg-[#D9FDD3] text-[#008069]'
                            : 'bg-[#F0F2F5] text-[#54656F] hover:bg-[#E5E8EB]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Chat List */}
                <div className="app-scroll min-h-0 flex-1 overflow-y-auto divide-y divide-[#F0F2F5]">
                  {loadingChats && chats.length === 0 ? (
                    <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#667781]">
                      <Loader2 className="h-4 w-4 animate-spin text-[#00A884]" />
                      正在同步客户会话...
                    </div>
                  ) : sortedChats.length === 0 ? (
                    <div className="flex flex-col items-center justify-center gap-2 px-6 py-16 text-center text-xs text-[#667781]">
                      <Inbox className="h-8 w-8 text-slate-300" />
                      <span>{search ? '没有匹配的客户会话' : '暂无会话记录'}</span>
                    </div>
                  ) : (
                    sortedChats.map((chat) => {
                      const active = chat.id === activeChatId
                      return (
                        <button
                          key={chat.id}
                          type="button"
                          onClick={() => handleSelectChat(chat)}
                          className={`flex w-full items-center gap-3 px-3.5 py-3 text-left transition ${
                            active ? 'bg-[#F0F2F5]' : 'bg-white hover:bg-[#F5F6F6]'
                          }`}
                        >
                          <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#DFE5E7] text-[#54656F]">
                            <WhatsAppAvatarImage
                              src={chat.profilePicUrl}
                              alt={chat.name}
                              fallback={chat.isGroup ? <Users className="h-5 w-5" /> : <UserRound className="h-5 w-5" />}
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-[14.5px] font-semibold text-[#111B21]">{chat.name}</span>
                              <span className={`shrink-0 text-[11px] tabular-nums ${chat.unreadCount > 0 ? 'font-semibold text-[#00A884]' : 'text-[#667781]'}`}>
                                {formatChatTime(chat.timestamp)}
                              </span>
                            </div>
                            <div className="mt-0.5 flex items-center justify-between gap-2">
                              <span className="min-w-0 flex-1 truncate text-[12.5px] text-[#667781]">
                                {chat.lastMessage || chat.about || (chat.isGroup ? `${chat.participantCount || 0} 位群成员` : formatPhoneFromChatId(chat.id))}
                              </span>
                              <div className="flex shrink-0 items-center gap-1">
                                {chat.pinned && <Pin className="h-3.5 w-3.5 text-[#8696A0]" />}
                                {chat.unreadCount > 0 && (
                                  <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#25D366] px-1.5 text-[11px] font-bold leading-none text-white">
                                    {chat.unreadCount > 99 ? '99+' : chat.unreadCount}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </button>
                      )
                    })
                  )}
                </div>
              </aside>

              {/* Right Authentic WhatsApp Web Chat Canvas */}
              <section className={`${compactLayout && !activeChatId ? 'hidden' : 'flex'} relative min-h-0 min-w-0 flex-1 flex-col overflow-hidden`}>
                {activeChat ? (
                  <>
                    {/* WhatsApp Chat Header (#F0F2F5) */}
                    <div className="flex h-[58px] shrink-0 items-center justify-between gap-3 border-b border-[#E9EDEF] bg-[#F0F2F5] px-4">
                      <div className="flex min-w-0 items-center gap-3">
                        <button
                          type="button"
                          onClick={() => setActiveChatId('')}
                          className="-ml-2 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#54656F] hover:bg-black/5 lg:hidden"
                          aria-label="返回会话列表"
                        >
                          <ChevronLeft className="h-5 w-5" />
                        </button>
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#DFE5E7] text-[#54656F]">
                          <WhatsAppAvatarImage
                            src={activeChat.profilePicUrl}
                            alt={activeChat.name}
                            fallback={activeChat.isGroup ? <Users className="h-5 w-5" /> : <UserRound className="h-5 w-5" />}
                          />
                        </div>
                        <div className="min-w-0">
                          <h2 className="truncate text-[15px] font-bold text-[#111B21]">{activeChat.name}</h2>
                          <div className="truncate text-[11.5px] text-[#667781]">
                            {activeChat.isGroup
                              ? `WhatsApp 群组 · ${activeChat.participantCount || 0} 位成员`
                              : activeChat.about || `+${formatPhoneFromChatId(activeChat.id)}`}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectMode((cur) => {
                              if (cur) setSelectedMessageIds([])
                              return !cur
                            })
                          }}
                          className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border px-2.5 text-xs font-bold leading-none transition ${
                            selectMode
                              ? 'border-[#07C160] bg-[#07C160] text-white shadow-xs'
                              : 'border-emerald-200 bg-white text-[#008069] hover:bg-emerald-50'
                          }`}
                          title="勾选多条 WhatsApp 聊天记录并转发到团队频道群聊"
                        >
                          <Share2 className="h-3.5 w-3.5" />
                          <span>{selectMode ? '退出多选' : '转发到团队频道'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void loadMessages(activeChat.id, false)}
                          disabled={loadingMessages}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#54656F] transition hover:bg-black/5 hover:text-[#111B21]"
                          title="刷新当前聊天记录"
                        >
                          <RefreshCw className={`h-4 w-4 ${loadingMessages ? 'animate-spin' : ''}`} />
                        </button>
                      </div>
                    </div>

                    {/* Multi-select forward bar */}
                    {selectMode && (
                      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-xs">
                        <span className="font-semibold text-emerald-900">
                          已勾选 <strong>{selectedMessageIds.length}</strong> 条消息（点击消息气泡可勾选或取消）
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedMessageIds(messages.map((m) => m.id))}
                            className="rounded-md px-2 py-1 font-semibold text-emerald-700 hover:bg-emerald-100"
                          >
                            全选本页
                          </button>
                          <button
                            type="button"
                            disabled={selectedMessageIds.length === 0}
                            onClick={openBatchForward}
                            className="inline-flex h-7 items-center justify-center gap-1.5 rounded-md bg-[#07C160] px-3 text-xs font-bold leading-none text-white shadow-xs transition hover:bg-[#06AD56] disabled:opacity-40"
                          >
                            <Share2 className="h-3.5 w-3.5" />
                            <span>转发所选 ({selectedMessageIds.length}) 到群聊</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {/* WhatsApp Message Stream (.wa-chat-canvas) */}
                    <div className="wa-chat-canvas app-scroll min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-6 md:px-10">
                      {loadingMessages && messages.length === 0 ? (
                        <div className="flex h-full items-center justify-center gap-2 text-xs text-[#54656F]">
                          <Loader2 className="h-5 w-5 animate-spin text-[#00A884]" />
                          <span>正在同步与 {activeChat.name} 的聊天记录...</span>
                        </div>
                      ) : messages.length === 0 ? (
                        <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
                          <span className="rounded-lg bg-white/90 px-4 py-2 text-xs font-medium text-[#54656F] shadow-2xs">
                            暂无历史消息，立即在下方发送第一条 WhatsApp 消息吧
                          </span>
                        </div>
                      ) : (
                        <div className="mx-auto max-w-4xl space-y-2">
                          {messages.map((msg, idx) => {
                            const prev = idx > 0 ? messages[idx - 1] : null
                            const curDay = formatDateBadge(msg.timestamp)
                            const prevDay = prev ? formatDateBadge(prev.timestamp) : ''
                            const showDay = curDay && curDay !== prevDay
                            const selected = selectedMessageIds.includes(msg.id)
                            return (
                              <div key={msg.id || `${msg.timestamp}-${idx}`} className="space-y-2">
                                {showDay && (
                                  <div className="my-3 flex justify-center">
                                    <span className="rounded-lg bg-white/90 px-3 py-1 text-[11px] font-semibold text-[#54656F] shadow-2xs">
                                      {curDay}
                                    </span>
                                  </div>
                                )}
                                <div
                                  onClick={() => { if (selectMode) toggleMessageSelection(msg.id) }}
                                  className={`group flex items-center gap-2 ${msg.fromMe ? 'justify-end' : 'justify-start'} ${selectMode ? 'cursor-pointer rounded-lg px-2 py-1 transition hover:bg-black/5' : ''} ${selected ? 'bg-emerald-500/10' : ''}`}
                                >
                                  {selectMode && (
                                    <button
                                      type="button"
                                      onClick={(e) => { e.stopPropagation(); toggleMessageSelection(msg.id) }}
                                      className={`shrink-0 ${selected ? 'text-[#00A884]' : 'text-slate-400'}`}
                                      aria-label={selected ? '取消选中' : '选中此消息'}
                                    >
                                      {selected ? <CheckSquare className="h-5 w-5" /> : <Square className="h-5 w-5" />}
                                    </button>
                                  )}

                                  {/* Hover actions for outgoing (left of bubble) */}
                                  {msg.fromMe && !selectMode && (
                                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
                                      <button
                                        type="button"
                                        onClick={() => setReplyTarget(msg)}
                                        className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-white/90 text-[#54656F] shadow-2xs hover:text-[#008069]"
                                        title="引用回复"
                                      >
                                        <Reply className="h-3.5 w-3.5" />
                                      </button>
                                      {msg.body && (
                                        <button
                                          type="button"
                                          onClick={() => void handleCopyMessageText(msg.body)}
                                          className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-white/90 text-[#54656F] shadow-2xs hover:text-[#008069]"
                                          title="复制文字"
                                        >
                                          <Copy className="h-3.5 w-3.5" />
                                        </button>
                                      )}
                                      {!msg.id.startsWith('optimistic-') && (
                                        <button
                                          type="button"
                                          disabled={deletingMessageId === msg.id}
                                          onClick={() => void handleDeleteDirectMessage(msg)}
                                          className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-white/90 text-[#54656F] shadow-2xs hover:text-rose-600 disabled:opacity-40"
                                          title="撤回/删除消息"
                                        >
                                          <Trash2 className="h-3.5 w-3.5" />
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => openSingleForward(msg)}
                                        className="inline-flex h-7 items-center gap-1 rounded-full bg-white/95 px-2 text-[11px] font-semibold text-[#008069] shadow-2xs hover:bg-emerald-50"
                                        title="转发到团队频道群聊"
                                      >
                                        <Share2 className="h-3 w-3" />
                                        <span>转群聊</span>
                                      </button>
                                    </div>
                                  )}

                                  {/* Authentic WhatsApp Bubble (#D9FDD3 outgoing / #FFFFFF incoming) */}
                                  <div
                                    className={`relative max-w-[82%] rounded-lg px-3 py-2 text-[14px] leading-relaxed shadow-[0_1px_1px_rgba(11,20,26,0.13)] sm:max-w-[70%] ${
                                      msg.fromMe
                                        ? 'rounded-tr-none bg-[#D9FDD3] text-[#111B21]'
                                        : 'rounded-tl-none bg-white text-[#111B21]'
                                    }`}
                                  >
                                    {!msg.fromMe && activeChat.isGroup && msg.senderName && (
                                      <div className="mb-0.5 text-[11.5px] font-bold text-[#008069]">
                                        {msg.senderName}
                                      </div>
                                    )}
                                    {msg.quotedMessageBody && (
                                      <div className="mb-1.5 rounded-md border-l-[3px] border-[#06CF9C] bg-black/5 px-2 py-1 text-xs">
                                        <div className="font-semibold text-[#008069]">{msg.quotedMessageSenderName || '引用消息'}</div>
                                        <div className="line-clamp-2 text-[#54656F]">{msg.quotedMessageBody}</div>
                                      </div>
                                    )}
                                    {(() => {
                                      const resolvedMedia = msg.mediaDataUrl || (msg.mediaUrl ? resolveApiPath(msg.mediaUrl) : '')
                                      const isImg = msg.type === 'image' || msg.type === 'sticker' || msg.mediaMimetype?.startsWith('image/')
                                      const isVideo = msg.type === 'video' || msg.mediaMimetype?.startsWith('video/')
                                      const isAudio = msg.type === 'audio' || msg.type === 'ptt' || msg.mediaMimetype?.startsWith('audio/')
                                      if (!msg.hasMedia && !resolvedMedia) return null
                                      if (resolvedMedia && isImg) {
                                        return (
                                          <button
                                            type="button"
                                            onClick={() => setPreviewImageUrl(resolvedMedia)}
                                            className="mb-1.5 block overflow-hidden rounded-md bg-black/5"
                                            title="点击放大查看图片"
                                          >
                                            <img
                                              src={resolvedMedia}
                                              alt={msg.mediaFilename || 'WhatsApp 图片'}
                                              loading="lazy"
                                              className="max-h-64 max-w-[280px] object-contain transition hover:opacity-95"
                                            />
                                          </button>
                                        )
                                      }
                                      if (resolvedMedia && isVideo) {
                                        return (
                                          <div className="mb-1.5 overflow-hidden rounded-md bg-black">
                                            <video src={resolvedMedia} controls preload="metadata" className="max-h-64 max-w-[300px]" />
                                          </div>
                                        )
                                      }
                                      if (resolvedMedia && isAudio) {
                                        return (
                                          <div className="mb-1.5">
                                            <audio src={resolvedMedia} controls preload="none" className="h-9 max-w-[260px]" />
                                          </div>
                                        )
                                      }
                                      if (resolvedMedia) {
                                        return (
                                          <a
                                            href={`${resolvedMedia}${resolvedMedia.includes('?') ? '&' : '?'}download=1`}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="mb-1.5 inline-flex items-center gap-2 rounded-md bg-black/5 px-2.5 py-2 text-xs font-medium text-[#111B21] transition hover:bg-black/10"
                                          >
                                            <FileText className="h-4 w-4 shrink-0 text-[#00A884]" />
                                            <span className="max-w-[220px] truncate">{msg.mediaFilename || `[${msg.type || '文件'}附件]`}</span>
                                            <Download className="h-3.5 w-3.5 shrink-0 text-[#54656F]" />
                                          </a>
                                        )
                                      }
                                      return (
                                        <div className="mb-1 inline-flex items-center gap-1.5 rounded-md bg-black/5 px-2.5 py-1.5 text-xs font-medium text-[#54656F]">
                                          <FileText className="h-4 w-4 text-[#00A884]" />
                                          <span>{msg.mediaFilename || `[${msg.type || '媒体'}附件]`}</span>
                                        </div>
                                      )
                                    })()}
                                    {msg.body && (
                                      <div className="whitespace-pre-wrap break-words pr-12 text-[14px] leading-6">
                                        {msg.body}
                                      </div>
                                    )}
                                    <div className="mt-0.5 flex items-center justify-end gap-1 text-[10.5px] tabular-nums text-[#667781]">
                                      <span>{formatBubbleTime(msg.timestamp)}</span>
                                      {msg.fromMe && (
                                        msg.ack === 0
                                          ? <Clock className="h-3 w-3 text-[#667781]" />
                                          : (msg.ack ?? 1) >= 3
                                            ? <CheckCheck className="h-3.5 w-3.5 text-[#53BDEB]" />
                                            : (msg.ack ?? 1) >= 2
                                              ? <CheckCheck className="h-3.5 w-3.5 text-[#667781]" />
                                              : <Check className="h-3.5 w-3.5 text-[#667781]" />
                                      )}
                                    </div>
                                  </div>

                                  {/* Hover actions for incoming (right of bubble) */}
                                  {!msg.fromMe && !selectMode && (
                                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
                                      <button
                                        type="button"
                                        onClick={() => setReplyTarget(msg)}
                                        className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-white/90 text-[#54656F] shadow-2xs hover:text-[#008069]"
                                        title="引用回复"
                                      >
                                        <Reply className="h-3.5 w-3.5" />
                                      </button>
                                      {msg.body && (
                                        <button
                                          type="button"
                                          onClick={() => void handleCopyMessageText(msg.body)}
                                          className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-white/90 text-[#54656F] shadow-2xs hover:text-[#008069]"
                                          title="复制文字"
                                        >
                                          <Copy className="h-3.5 w-3.5" />
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => openSingleForward(msg)}
                                        className="inline-flex h-7 items-center gap-1 rounded-full bg-white/95 px-2 text-[11px] font-semibold text-[#008069] shadow-2xs hover:bg-emerald-50"
                                        title="转发到团队频道群聊"
                                      >
                                        <Share2 className="h-3 w-3" />
                                        <span>转群聊</span>
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </div>
                            )
                          })}
                          <div ref={messagesEndRef} />
                        </div>
                      )}
                    </div>

                    {/* Reply / Pending attachment preview */}
                    {(replyTarget || pendingAttachment) && (
                      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-[#E9EDEF] bg-[#F0F2F5] px-4 pt-2">
                        {replyTarget && (
                          <div className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg border-l-4 border-[#00A884] bg-white px-3 py-1.5 text-xs shadow-2xs">
                            <div className="min-w-0">
                              <div className="font-bold text-[#008069]">回复 {replyTarget.fromMe ? '自己' : (replyTarget.senderName || activeChat.name)}</div>
                              <div className="truncate text-[#667781]">{replyTarget.body || '[媒体消息]'}</div>
                            </div>
                            <button type="button" onClick={() => setReplyTarget(null)} className="text-slate-400 hover:text-slate-700">
                              <X className="h-4 w-4" />
                            </button>
                          </div>
                        )}
                        {pendingAttachment && (
                          <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-xs font-medium text-emerald-800 shadow-2xs">
                            {pendingAttachment.previewUrl ? (
                              <img src={pendingAttachment.previewUrl} alt={pendingAttachment.name} className="h-10 w-10 rounded object-cover" />
                            ) : (
                              <Paperclip className="h-3.5 w-3.5 text-[#00A884]" />
                            )}
                            <span className="max-w-[200px] truncate">{pendingAttachment.name}</span>
                            <button type="button" onClick={clearPendingAttachment} className="text-slate-400 hover:text-rose-600">
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Authentic WhatsApp Web Composer (#F0F2F5) */}
                    <div
                      onDragOver={(e) => { e.preventDefault(); setDragActive(true) }}
                      onDragLeave={() => setDragActive(false)}
                      onDrop={(e) => {
                        e.preventDefault()
                        setDragActive(false)
                        const dropped = e.dataTransfer?.files?.[0]
                        if (dropped) void handleUploadAttachment(dropped)
                      }}
                      className={`relative flex shrink-0 items-end gap-2 border-t border-[#E9EDEF] bg-[#F0F2F5] px-3 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] sm:px-4 ${dragActive ? 'ring-2 ring-inset ring-[#00A884]' : ''}`}
                    >
                      <input
                        ref={fileInputRef}
                        type="file"
                        className="hidden"
                        onChange={(e) => {
                          void handleUploadAttachment(e.target.files?.[0])
                          e.target.value = ''
                        }}
                      />
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setEmojiOpen((open) => !open)}
                          className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition hover:bg-black/5 hover:text-[#008069] ${emojiOpen ? 'bg-black/5 text-[#008069]' : 'text-[#54656F]'}`}
                          title="插入 Emoji 表情"
                          aria-label="插入表情"
                        >
                          <Smile className="h-5 w-5" />
                        </button>
                        <EmojiPickerPopover
                          open={emojiOpen}
                          onClose={() => setEmojiOpen(false)}
                          onSelect={insertEmojiAtCursor}
                          align="left"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={uploadingFile || sending}
                        className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#54656F] transition hover:bg-black/5 hover:text-[#008069] disabled:opacity-40"
                        title="发送图片或文件给客户（也可 Ctrl+V 粘贴截图）"
                        aria-label="添加附件"
                      >
                        {uploadingFile ? <Loader2 className="h-5 w-5 animate-spin" /> : <Paperclip className="h-5 w-5" />}
                      </button>
                      <div className="flex min-w-0 flex-1 items-center rounded-xl bg-white px-3.5 py-2 shadow-2xs focus-within:ring-1 focus-within:ring-[#00A884]">
                        <textarea
                          ref={composerRef}
                          rows={1}
                          value={composerText}
                          onChange={(e) => setComposerText(e.target.value)}
                          onPaste={handleComposerPaste}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                              e.preventDefault()
                              void handleSendDirectMessage()
                            }
                          }}
                          placeholder={`发送消息给 ${activeChat.name}...（Enter 发送，Shift+Enter 换行，支持 Ctrl+V 粘贴图片）`}
                          className="max-h-28 min-h-[24px] w-full resize-none bg-transparent text-[14px] leading-6 text-[#111B21] outline-none placeholder:text-[#667781]"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleSendDirectMessage()}
                        disabled={sending || (!composerText.trim() && !pendingAttachment)}
                        className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#00A884] text-white shadow-2xs transition hover:bg-[#008F72] disabled:cursor-not-allowed disabled:bg-slate-300"
                        title="发送消息"
                        aria-label="发送消息"
                      >
                        {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                      </button>
                    </div>
                  </>
                ) : (
                  /* Authentic WhatsApp Web Empty State */
                  <div className="flex h-full flex-col items-center justify-center bg-[#F0F2F5] px-8 text-center">
                    <div className="flex h-20 w-20 items-center justify-center rounded-full bg-[#D9FDD3] text-[#00A884] shadow-sm">
                      <MessageCircle className="h-10 w-10" />
                    </div>
                    <h2 className="mt-5 text-xl font-bold text-[#41525D]">WhatsApp Web 客户工作台</h2>
                    <p className="mt-2 max-w-md text-xs leading-6 text-[#667781]">
                      从左侧选择任意客户会话即可直接收发文字、图片和文件；悬停消息或点击「转发到团队频道」可将重要客户沟通同步至 ERP 内部群聊。
                    </p>
                  </div>
                )}
              </section>
            </div>
          )}
        </div>

        {/* New Chat Modal (start chat by phone number or WhatsApp contact) */}
        {newChatOpen && (
          <div
            className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[1px]"
            role="dialog"
            aria-modal="true"
            aria-label="发起 WhatsApp 新聊天"
            onMouseDown={(e) => { if (e.target === e.currentTarget) setNewChatOpen(false) }}
          >
            <div className="flex max-h-[82dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
              <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-[#00A884] px-5 py-3.5 text-white">
                <div className="flex items-center gap-2 text-sm font-bold">
                  <MessageSquarePlus className="h-4 w-4" />
                  <span>发起新聊天</span>
                </div>
                <button type="button" onClick={() => setNewChatOpen(false)} className="inline-flex h-7 w-7 items-center justify-center rounded-lg hover:bg-white/15">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="shrink-0 space-y-2 border-b border-slate-100 bg-slate-50/80 p-4">
                <div className="text-xs font-semibold text-slate-700">按手机号直接发消息（需含国家区号）</div>
                <div className="flex gap-2">
                  <label className="flex h-9 flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 focus-within:border-[#00A884]">
                    <Phone className="h-3.5 w-3.5 text-slate-400" />
                    <input
                      value={newChatPhone}
                      onChange={(e) => setNewChatPhone(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') void handleResolveNewPhone() }}
                      placeholder="例如：14155552671 或 8613800138000"
                      className="min-w-0 flex-1 bg-transparent text-xs text-slate-800 outline-none"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={resolvingPhone || !newChatPhone.trim()}
                    onClick={() => void handleResolveNewPhone()}
                    className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg bg-[#00A884] px-3 text-xs font-semibold text-white hover:bg-[#008F72] disabled:opacity-50"
                  >
                    {resolvingPhone ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : '开始聊天'}
                  </button>
                </div>
              </div>
              <div className="shrink-0 border-b border-slate-100 px-4 py-2.5">
                <label className="flex h-8 items-center gap-2 rounded-lg bg-slate-100 px-2.5">
                  <Search className="h-3.5 w-3.5 text-slate-400" />
                  <input
                    value={contactSearch}
                    onChange={(e) => setContactSearch(e.target.value)}
                    placeholder="搜索 WhatsApp 通讯录联系人..."
                    className="min-w-0 flex-1 bg-transparent text-xs text-slate-700 outline-none"
                  />
                </label>
              </div>
              <div className="app-scroll min-h-0 flex-1 overflow-y-auto divide-y divide-slate-100">
                {loadingWaContacts ? (
                  <div className="flex items-center justify-center gap-2 py-10 text-xs text-slate-400">
                    <Loader2 className="h-4 w-4 animate-spin text-[#00A884]" />
                    正在读取 WhatsApp 联系人...
                  </div>
                ) : filteredWaContacts.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-400">暂无匹配的联系人，可在上方直接输入手机号发起聊天</div>
                ) : (
                  filteredWaContacts.map((contact) => (
                    <button
                      key={contact.id}
                      type="button"
                      onClick={() => openOrCreateChatEntry(contact.id, contact.name || contact.number, contact.profilePicUrl)}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition hover:bg-slate-50"
                    >
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-emerald-100 text-xs font-semibold text-[#008069]">
                        <WhatsAppAvatarImage
                          src={contact.profilePicUrl}
                          alt={contact.name}
                          fallback={<span>{(contact.name || contact.number || '?').slice(0, 2).toUpperCase()}</span>}
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold text-slate-800">{contact.name || contact.number}</div>
                        <div className="truncate text-[11px] text-slate-400">+{contact.number || formatPhoneFromChatId(contact.id)}</div>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* Fullscreen Image Lightbox */}
        {previewImageUrl && (
          <div
            className="fixed inset-0 z-[95] flex items-center justify-center bg-black/85 p-4"
            onClick={() => setPreviewImageUrl('')}
          >
            <button
              type="button"
              onClick={() => setPreviewImageUrl('')}
              className="absolute right-4 top-4 inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
            >
              <X className="h-5 w-5" />
            </button>
            <img
              src={previewImageUrl}
              alt="图片预览"
              className="max-h-[90dvh] max-w-[92vw] rounded-lg object-contain shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            />
          </div>
        )}

        {/* Account & Binding Settings Modal (when connected) */}
        {settingsModalOpen && (
          <div
            className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[1px]"
            role="dialog"
            aria-modal="true"
            aria-label="WhatsApp 账号设置"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setSettingsModalOpen(false)
            }}
          >
            <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-200 bg-[#00A884] px-5 py-3.5 text-white">
                <div className="flex items-center gap-2 font-bold text-sm">
                  <Smartphone className="h-4 w-4" />
                  <span>WhatsApp 账号管理</span>
                </div>
                <button type="button" onClick={() => setSettingsModalOpen(false)} className="inline-flex h-7 w-7 items-center justify-center rounded-lg hover:bg-white/15">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-4 p-5">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-emerald-100 text-[#008069]">
                    <WhatsAppAvatarImage src={account?.profile_pic_url} fallback={<UserRound className="h-6 w-6" />} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-base font-bold text-slate-900">{account?.display_name || account?.username}</div>
                    <div className="mt-0.5 truncate text-xs text-slate-500">{account?.phone_number ? `+${account.phone_number}` : account?.email}</div>
                    <div className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#008069]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {accountStatusLabel(account?.status)}
                    </div>
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700">WhatsApp 个人简介 (About)</label>
                  <div className="flex gap-2">
                    <input
                      value={about}
                      onChange={(e) => setAbout(e.target.value)}
                      placeholder="输入客户可见的个人简介"
                      className="h-9 min-w-0 flex-1 rounded-lg border border-slate-200 px-3 text-xs text-slate-800 outline-none focus:border-[#00A884]"
                    />
                    <button
                      type="button"
                      onClick={() => void saveAbout()}
                      disabled={savingAbout}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00A884] px-3 text-xs font-bold text-white hover:bg-[#008F72] disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      保存
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-4">
                  <button
                    type="button"
                    onClick={() => void runAction('restart')}
                    disabled={Boolean(acting)}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${acting === 'restart' ? 'animate-spin' : ''}`} />
                    重连会话
                  </button>
                  <button
                    type="button"
                    onClick={() => void runAction('logout')}
                    disabled={Boolean(acting)}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-bold text-rose-700 hover:bg-rose-100"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    退出登录
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Forward Selected WhatsApp Messages to ERP Team Channel Modal */}
        <ForwardToChannelModal
          open={forwardModalOpen}
          chatId={activeChat?.id || ''}
          chatName={activeChat?.name || 'WhatsApp 客户'}
          messages={forwardMessages}
          onClose={() => setForwardModalOpen(false)}
          onForwarded={(channelName) => {
            setSelectMode(false)
            setSelectedMessageIds([])
            setNotice(`已成功转发 ${forwardMessages.length} 条 WhatsApp 记录到团队频道「${channelName}」`)
          }}
        />
      </div>
    </AuthGuard>
  )
}
