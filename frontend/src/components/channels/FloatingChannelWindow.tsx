'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  ArrowDown,
  Bot,
  Check,
  CheckCheck,
  Copy,
  FileSpreadsheet,
  FileText,
  GripHorizontal,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  MessageSquare,
  Minus,
  PanelLeftClose,
  PanelLeftOpen,
  Paperclip,
  Pin,
  RefreshCw,
  Reply,
  Search,
  Send,
  Smile,
  X,
} from 'lucide-react'
import api from '@/lib/api'
import { formatUserDisplayName } from '@/lib/formatUserName'
import { getStoredUser, isReadOnlyImpersonation } from '@/lib/auth'
import { pickPhotosOrFallback } from '@/lib/nativePhotoBridge'
import { wsClient } from '@/lib/ws'
import { setActiveConversationContext } from '@/lib/webNotifications'
import {
  computeTopLeftResize,
  useFloatingDrag,
  type FloatingDragPosition,
} from '@/hooks/useFloatingDrag'
import { FilePreviewModal, type FilePreviewItem } from '@/components/ui/FilePreviewModal'
import type { Channel, ChannelMessage, PageData } from '@/types'

const WINDOW_POS_KEY = 'yaerp:floating-channel-pos'
const WINDOW_SIZE_KEY = 'yaerp:floating-channel-size'
const LAST_CHANNEL_KEY = 'yaerp:floating-channel-last-id'
const MIN_WIDTH = 360
const MIN_HEIGHT = 420
const DEFAULT_WIDTH = 720
const DEFAULT_HEIGHT = 540

const QUICK_EMOJIS = [
  '👍', '👌', '✅', '🎉', '🙏', '🤝', '❤️', '🔥',
  '📦', '🚚', '💰', '📊', '📋', '⚡', '👀', '😅',
  '😂', '🤔', '👏', '💯', '📌', '🚀', '💼', '✨',
]

const AVATAR_TONES = [
  'bg-[#2F567E] text-white',
  'bg-emerald-600 text-white',
  'bg-sky-600 text-white',
  'bg-indigo-600 text-white',
  'bg-amber-600 text-white',
  'bg-teal-600 text-white',
]

function avatarTone(seed: number | string) {
  const s = String(seed || '0')
  let hash = 0
  for (let i = 0; i < s.length; i += 1) hash = (hash * 31 + s.charCodeAt(i)) | 0
  return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length]
}

function channelDisplayName(ch: Channel) {
  return (ch.custom_name || ch.name || '未命名频道').trim()
}

function formatShortTime(iso?: string | null) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  if (sameDay) return `${hh}:${mm}`
  return `${date.getMonth() + 1}/${date.getDate()} ${hh}:${mm}`
}

function formatDateHeading(iso: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const diffDays = Math.round((today - target) / 86400000)
  if (diffDays === 0) return '今天'
  if (diffDays === 1) return '昨天'
  return `${date.getFullYear() === now.getFullYear() ? '' : `${date.getFullYear()}年`}${date.getMonth() + 1}月${date.getDate()}日`
}

function sameDay(a?: string, b?: string) {
  if (!a || !b) return false
  const da = new Date(a)
  const db = new Date(b)
  return (
    da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate()
  )
}

function isImageAttachment(msg: ChannelMessage) {
  if (!msg.attachment_url) return false
  if (msg.attachment_mime_type?.startsWith('image/')) return true
  return /\.(png|jpe?g|gif|webp|bmp|svg)(\?|$)/i.test(msg.attachment_filename || msg.attachment_url)
}

function clampWindowSize(size: { width: number; height: number }) {
  if (typeof window === 'undefined') return size
  const maxW = Math.max(MIN_WIDTH, Math.min(980, window.innerWidth - 28))
  const maxH = Math.max(MIN_HEIGHT, Math.min(780, window.innerHeight - 28))
  return {
    width: Math.min(Math.max(size.width, MIN_WIDTH), maxW),
    height: Math.min(Math.max(size.height, MIN_HEIGHT), maxH),
  }
}

function readStoredPosition(): FloatingDragPosition | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(WINDOW_POS_KEY) || 'null') as Partial<FloatingDragPosition> | null
    if (typeof parsed?.x === 'number' && typeof parsed?.y === 'number') {
      return { x: parsed.x, y: parsed.y }
    }
  } catch {
    // ignore
  }
  return null
}

function readStoredSize(): { width: number; height: number } {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(WINDOW_SIZE_KEY) || 'null') as {
      width?: number
      height?: number
    } | null
    if (typeof parsed?.width === 'number' && typeof parsed?.height === 'number') {
      return clampWindowSize({ width: parsed.width, height: parsed.height })
    }
  } catch {
    // ignore
  }
  return clampWindowSize({ width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT })
}

export interface FloatingChannelWindowProps {
  open: boolean
  minimized: boolean
  requestedChannelId: number | null
  onClose: () => void
  onMinimizedChange: (next: boolean) => void
  onTotalUnreadChange?: (count: number) => void
}

export default function FloatingChannelWindow({
  open,
  minimized,
  requestedChannelId,
  onClose,
  onMinimizedChange,
  onTotalUnreadChange,
}: FloatingChannelWindowProps) {
  const router = useRouter()
  const currentUser = getStoredUser()
  const currentUserId = currentUser?.id ?? 0

  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true,
  )
  const [size, setSize] = useState<{ width: number; height: number }>(() => readStoredSize())
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [channels, setChannels] = useState<Channel[]>([])
  const [loadingChannels, setLoadingChannels] = useState(false)
  const [channelSearch, setChannelSearch] = useState('')
  const [activeChannelId, setActiveChannelId] = useState<number | null>(null)
  const [messages, setMessages] = useState<ChannelMessage[]>([])
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [hasOlder, setHasOlder] = useState(false)
  const [showScrollBottom, setShowScrollBottom] = useState(false)

  const [draft, setDraft] = useState('')
  const [pendingFiles, setPendingFiles] = useState<File[]>([])
  const [replyTo, setReplyTo] = useState<ChannelMessage | null>(null)
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [copiedId, setCopiedId] = useState<number | null>(null)
  const [previewState, setPreviewState] = useState<{ items: FilePreviewItem[]; index: number } | null>(null)

  const windowRef = useRef<HTMLDivElement>(null)
  const messagesViewportRef = useRef<HTMLDivElement>(null)
  const messagesContentRef = useRef<HTMLDivElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const emojiRef = useRef<HTMLDivElement>(null)
  const activeChannelIdRef = useRef<number | null>(null)
  const shouldStickBottomRef = useRef(true)
  const pendingBottomSnapRef = useRef(true)
  const loadSeqRef = useRef(0)
  const markReadTimerRef = useRef<number | null>(null)
  const wasDraggingRef = useRef(false)
  const pendingPreviewUrlsRef = useRef<Map<File, string>>(new Map())

  activeChannelIdRef.current = activeChannelId

  const drag = useFloatingDrag({
    elementRef: windowRef,
    enabled: open && isDesktop,
    ignoreInteractive: true,
  })
  const { position, dragging, moveTo, reset } = drag

  // Track viewport breakpoint and clamp size/position
  useEffect(() => {
    const syncViewport = () => {
      const desktop = window.innerWidth >= 768
      setIsDesktop(desktop)
      setSize((cur) => clampWindowSize(cur))
      if (!desktop) {
        reset()
      }
    }
    syncViewport()
    window.addEventListener('resize', syncViewport)
    return () => window.removeEventListener('resize', syncViewport)
  }, [reset])

  // Restore saved floating position when opening on desktop
  useEffect(() => {
    if (!open || !isDesktop) return
    const frame = window.requestAnimationFrame(() => {
      const saved = readStoredPosition()
      if (saved) {
        moveTo(saved.x, saved.y)
      }
    })
    return () => window.cancelAnimationFrame(frame)
  }, [open, minimized, isDesktop, moveTo])

  // Persist dragged position
  useEffect(() => {
    if (dragging) {
      wasDraggingRef.current = true
      return
    }
    if (wasDraggingRef.current && position && isDesktop && !minimized) {
      wasDraggingRef.current = false
      try {
        window.localStorage.setItem(WINDOW_POS_KEY, JSON.stringify(position))
      } catch {
        // ignore
      }
    } else {
      wasDraggingRef.current = false
    }
  }, [dragging, position, isDesktop, minimized])

  // Clean up local object URLs on unmount
  useEffect(() => {
    const urls = pendingPreviewUrlsRef.current
    return () => {
      urls.forEach((u) => URL.revokeObjectURL(u))
      urls.clear()
    }
  }, [])

  // Close emoji popover on outside click
  useEffect(() => {
    if (!emojiOpen) return
    const onDown = (event: MouseEvent) => {
      if (emojiRef.current && !emojiRef.current.contains(event.target as Node)) {
        setEmojiOpen(false)
      }
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [emojiOpen])

  // Tell NotificationHub we are actively reading this channel when expanded
  useEffect(() => {
    if (open && !minimized && activeChannelId) {
      setActiveConversationContext({ kind: 'channel', id: activeChannelId })
      return () => {
        setActiveConversationContext({ kind: null, id: null })
      }
    }
    return undefined
  }, [open, minimized, activeChannelId])

  const teamChannels = useMemo(
    () =>
      channels
        .filter((ch) => !ch.whatsapp_chat_id && !ch.is_archived)
        .sort((a, b) => {
          if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1
          if (a.is_pinned && b.is_pinned && a.pin_sort_order !== b.pin_sort_order) {
            return a.pin_sort_order - b.pin_sort_order
          }
          const ta = new Date(a.last_message_at || a.updated_at || a.created_at).getTime()
          const tb = new Date(b.last_message_at || b.updated_at || b.created_at).getTime()
          return tb - ta
        }),
    [channels],
  )

  const filteredChannels = useMemo(() => {
    const q = channelSearch.trim().toLowerCase()
    if (!q) return teamChannels
    return teamChannels.filter((ch) => {
      const name = channelDisplayName(ch).toLowerCase()
      const preview = (ch.last_message_preview || '').toLowerCase()
      const desc = (ch.description || '').toLowerCase()
      return name.includes(q) || preview.includes(q) || desc.includes(q)
    })
  }, [teamChannels, channelSearch])

  const totalUnread = useMemo(
    () => teamChannels.reduce((sum, ch) => sum + (ch.is_muted ? 0 : ch.unread_count || 0), 0),
    [teamChannels],
  )

  const channelsLoadedRef = useRef(false)

  useEffect(() => {
    if (!channelsLoadedRef.current) return
    onTotalUnreadChange?.(totalUnread)
  }, [totalUnread, onTotalUnreadChange])

  const activeChannel = useMemo(
    () => teamChannels.find((ch) => ch.id === activeChannelId) || null,
    [teamChannels, activeChannelId],
  )

  const markChannelRead = useCallback(async (channelId: number) => {
    if (isReadOnlyImpersonation()) return
    try {
      await api.post(`/channels/${channelId}/read`, {})
      setChannels((prev) =>
        prev.map((ch) => (ch.id === channelId ? { ...ch, unread_count: 0, manual_unread: false } : ch)),
      )
      window.dispatchEvent(new Event('yaerp:refresh-shell-badges'))
    } catch {
      // ignore transient error
    }
  }, [])

  const loadChannels = useCallback(
    async (silent = false) => {
      if (!silent) setLoadingChannels(true)
      try {
        const res = await api.get<Channel[]>('/channels')
        if (res.code !== 0 || !Array.isArray(res.data)) return
        const next = res.data
        channelsLoadedRef.current = true
        setChannels(next)
        const visible = next.filter((ch) => !ch.whatsapp_chat_id && !ch.is_archived)
        setActiveChannelId((current) => {
          if (requestedChannelId && visible.some((c) => c.id === requestedChannelId)) {
            return requestedChannelId
          }
          if (current && visible.some((c) => c.id === current)) return current
          try {
            const savedId = Number(window.localStorage.getItem(LAST_CHANNEL_KEY) || 0)
            if (savedId && visible.some((c) => c.id === savedId)) return savedId
          } catch {
            // ignore
          }
          return visible[0]?.id ?? null
        })
      } finally {
        if (!silent) setLoadingChannels(false)
      }
    },
    [requestedChannelId],
  )

  const loadMessages = useCallback(
    async (channelId: number | null, silent = false) => {
      const seq = ++loadSeqRef.current
      if (!channelId) {
        setMessages([])
        setHasOlder(false)
        return
      }
      if (!silent) setLoadingMessages(true)
      try {
        const res = await api.get<PageData<ChannelMessage>>(
          `/channels/${channelId}/messages?page=1&size=50`,
        )
        if (seq !== loadSeqRef.current || activeChannelIdRef.current !== channelId) return
        const list = res.code === 0 && res.data ? res.data.list : []
        const total = res.code === 0 && res.data ? res.data.total : list.length
        setMessages(list)
        setHasOlder(total > list.length)
        shouldStickBottomRef.current = true
        pendingBottomSnapRef.current = true
      } catch {
        if (seq === loadSeqRef.current && !silent) setMessages([])
      } finally {
        if (seq === loadSeqRef.current && !silent) setLoadingMessages(false)
      }
    },
    [],
  )

  const loadOlderMessages = useCallback(async () => {
    if (!activeChannelId || loadingOlder || !hasOlder || messages.length === 0) return
    const oldestId = messages[0]?.id
    if (!oldestId) return
    const vp = messagesViewportRef.current
    const prevHeight = vp?.scrollHeight ?? 0
    const prevTop = vp?.scrollTop ?? 0
    setLoadingOlder(true)
    try {
      const res = await api.get<PageData<ChannelMessage>>(
        `/channels/${activeChannelId}/messages?before_id=${oldestId}&size=40`,
      )
      if (activeChannelIdRef.current !== activeChannelId) return
      const older = res.code === 0 && res.data ? res.data.list : []
      if (older.length === 0) {
        setHasOlder(false)
        return
      }
      shouldStickBottomRef.current = false
      let mergedCount = messages.length
      setMessages((cur) => {
        const seen = new Set(cur.map((m) => m.id))
        const unique = older.filter((m) => !seen.has(m.id))
        if (unique.length === 0) {
          mergedCount = cur.length
          return cur
        }
        const merged = [...unique, ...cur]
        mergedCount = merged.length
        return merged
      })
      const total = res.data?.total ?? mergedCount
      setHasOlder(mergedCount < total && older.length >= 40)
      window.requestAnimationFrame(() => {
        const el = messagesViewportRef.current
        if (!el) return
        el.scrollTop = prevTop + Math.max(0, el.scrollHeight - prevHeight)
      })
    } finally {
      setLoadingOlder(false)
    }
  }, [activeChannelId, hasOlder, loadingOlder, messages])

  // Load channels whenever opened or requested channel changes
  useEffect(() => {
    if (!open) return
    void loadChannels(channelsLoadedRef.current)
  }, [open, loadChannels])

  useEffect(() => {
    if (!open || !requestedChannelId) return
    setActiveChannelId(requestedChannelId)
  }, [open, requestedChannelId])

  // Load messages + mark read when active channel changes while expanded
  useEffect(() => {
    if (!open || minimized || !activeChannelId) return
    try {
      window.localStorage.setItem(LAST_CHANNEL_KEY, String(activeChannelId))
    } catch {
      // ignore
    }
    setReplyTo(null)
    setError('')
    shouldStickBottomRef.current = true
    pendingBottomSnapRef.current = true
    setShowScrollBottom(false)
    void loadMessages(activeChannelId, false)
    void markChannelRead(activeChannelId)
  }, [open, minimized, activeChannelId, loadMessages, markChannelRead])

  // Position synchronously BEFORE browser paint so opening or switching channels
  // in the floating window always lands directly on the newest bottom messages.
  const lastMsgId = messages[messages.length - 1]?.id ?? 0
  const hasLoadedMessages = messages.length > 0
  useLayoutEffect(() => {
    if (!open || minimized || loadingMessages) return
    const vp = messagesViewportRef.current
    if (!vp) return
    if (shouldStickBottomRef.current || pendingBottomSnapRef.current) {
      vp.scrollTop = vp.scrollHeight
      shouldStickBottomRef.current = true
      pendingBottomSnapRef.current = false
      setShowScrollBottom(false)
      const frame = window.requestAnimationFrame(() => {
        if (shouldStickBottomRef.current && messagesViewportRef.current) {
          messagesViewportRef.current.scrollTop = messagesViewportRef.current.scrollHeight
        }
      })
      return () => window.cancelAnimationFrame(frame)
    } else {
      setShowScrollBottom(true)
    }
  }, [open, minimized, loadingMessages, activeChannelId, lastMsgId, sidebarOpen, isDesktop])

  // Keep pinned to bottom while async images/attachments finish decoding or window resizes.
  useLayoutEffect(() => {
    if (!open || minimized || loadingMessages) return
    const vp = messagesViewportRef.current
    const content = messagesContentRef.current || vp?.firstElementChild
    if (!vp || !content || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (shouldStickBottomRef.current) {
        vp.scrollTop = vp.scrollHeight
        setShowScrollBottom(false)
      }
    })
    observer.observe(content)
    observer.observe(vp)
    return () => observer.disconnect()
  }, [open, minimized, loadingMessages, activeChannelId, hasLoadedMessages, sidebarOpen, isDesktop])

  // Real-time WebSocket subscriptions while open (even when minimized so badge stays live!)
  useEffect(() => {
    if (!open) return
    wsClient.connect()
    const offMsg = wsClient.on('channel_message', (event) => {
      const payload =
        event.value && typeof event.value === 'object'
          ? (event.value as {
              action?: string
              channelId?: number
              senderName?: string
              preview?: string
              message?: ChannelMessage
            })
          : null
      const evChannelId = Number(event.channelId || payload?.channelId || 0)
      const action = payload?.action || 'created'
      const incoming = payload?.message
      if (!incoming?.id || !evChannelId) return

      const isActiveExpanded =
        !minimized && evChannelId === activeChannelIdRef.current && document.visibilityState === 'visible'

      if (evChannelId === activeChannelIdRef.current) {
        const vp = messagesViewportRef.current
        if (vp) {
          shouldStickBottomRef.current =
            shouldStickBottomRef.current || vp.scrollHeight - vp.scrollTop - vp.clientHeight < 120
        }
        setMessages((prev) => {
          const idx = prev.findIndex((m) => m.id === incoming.id)
          if (idx >= 0) {
            const copy = [...prev]
            copy[idx] = { ...copy[idx], ...incoming }
            return copy
          }
          if (action === 'updated') return prev
          return [...prev, incoming]
        })
        if (
          action === 'created' &&
          isActiveExpanded &&
          (incoming.sender_type === 'ai' || incoming.sender_id !== currentUserId)
        ) {
          if (markReadTimerRef.current) window.clearTimeout(markReadTimerRef.current)
          markReadTimerRef.current = window.setTimeout(() => {
            void markChannelRead(evChannelId)
          }, 450)
        }
      }

      setChannels((prev) => {
        if (!prev.some((c) => c.id === evChannelId)) {
          void loadChannels(true)
          return prev
        }
        return prev.map((ch) => {
          if (ch.id !== evChannelId) return ch
          const isOwn = incoming.sender_type === 'user' && incoming.sender_id === currentUserId
          const incUnread = action === 'created' && !isOwn && !isActiveExpanded
          const nextPreview = incoming.recalled_at
            ? '[已撤回一条消息]'
            : payload?.preview || incoming.content || (incoming.attachment_filename ? `[附件] ${incoming.attachment_filename}` : ch.last_message_preview)
          return {
            ...ch,
            last_message_id:
              action === 'created' ? Math.max(ch.last_message_id || 0, incoming.id) : ch.last_message_id,
            last_message_at: action === 'created' ? incoming.created_at : ch.last_message_at,
            last_message_sender_name:
              action === 'created'
                ? payload?.senderName || incoming.sender_name || ch.last_message_sender_name
                : ch.last_message_sender_name,
            last_message_preview:
              action === 'created' || incoming.id === ch.last_message_id
                ? nextPreview
                : ch.last_message_preview,
            unread_count: incUnread ? (ch.unread_count || 0) + 1 : ch.unread_count,
            updated_at: action === 'created' ? incoming.created_at : ch.updated_at,
          }
        })
      })
    })

    const offRead = wsClient.on('channel_read', () => {
      void loadChannels(true)
    })

    return () => {
      offMsg()
      offRead()
      if (markReadTimerRef.current) window.clearTimeout(markReadTimerRef.current)
    }
  }, [open, minimized, currentUserId, loadChannels, markChannelRead])

  // Resize handles (bottom-right and top-left)
  const startBottomRightResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDesktop || event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const startX = event.clientX
    const startY = event.clientY
    const startSize = { ...size }
    const handle = event.currentTarget
    try {
      handle.setPointerCapture(event.pointerId)
    } catch {
      // ignore
    }

    const onMove = (e: PointerEvent) => {
      const next = clampWindowSize({
        width: startSize.width + (e.clientX - startX),
        height: startSize.height + (e.clientY - startY),
      })
      setSize(next)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      setSize((finalSize) => {
        try {
          window.localStorage.setItem(WINDOW_SIZE_KEY, JSON.stringify(finalSize))
        } catch {
          // ignore
        }
        return finalSize
      })
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  const startTopLeftResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDesktop || event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const startX = event.clientX
    const startY = event.clientY
    const startSize = { ...size }
    const startPos = position ? { ...position } : null

    const onMove = (e: PointerEvent) => {
      const res = computeTopLeftResize({
        startSize,
        startPosition: startPos,
        startClientX: startX,
        startClientY: startY,
        clientX: e.clientX,
        clientY: e.clientY,
        clampSize: clampWindowSize,
      })
      setSize(res.size)
      if (res.position) moveTo(res.position.x, res.position.y)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      setSize((finalSize) => {
        try {
          window.localStorage.setItem(WINDOW_SIZE_KEY, JSON.stringify(finalSize))
        } catch {
          // ignore
        }
        return finalSize
      })
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  const addFiles = (files: FileList | File[]) => {
    const incoming = Array.from(files).filter((f) => f.size > 0)
    if (incoming.length === 0) return
    setPendingFiles((prev) => [...prev, ...incoming].slice(0, 8))
  }

  const removePendingFile = (idx: number) => {
    setPendingFiles((prev) => {
      const target = prev[idx]
      if (target) {
        const u = pendingPreviewUrlsRef.current.get(target)
        if (u) {
          URL.revokeObjectURL(u)
          pendingPreviewUrlsRef.current.delete(target)
        }
      }
      return prev.filter((_, i) => i !== idx)
    })
  }

  const getFileThumbUrl = (file: File) => {
    if (!file.type.startsWith('image/')) return ''
    let url = pendingPreviewUrlsRef.current.get(file)
    if (!url) {
      url = URL.createObjectURL(file)
      pendingPreviewUrlsRef.current.set(file, url)
    }
    return url
  }

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = event.clipboardData?.items
    if (!items) return
    const pastedFiles: File[] = []
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]
      if (item.kind === 'file') {
        const file = item.getAsFile()
        if (file) pastedFiles.push(file)
      }
    }
    if (pastedFiles.length > 0) {
      event.preventDefault()
      addFiles(pastedFiles)
    }
  }

  const handleSend = async () => {
    if (!activeChannelId || sending) return
    const text = draft.trim()
    if (!text && pendingFiles.length === 0) return
    setSending(true)
    setError('')
    shouldStickBottomRef.current = true
    const targetChannelId = activeChannelId
    try {
      const batch: Array<File | null> = pendingFiles.length > 0 ? pendingFiles : [null]
      const created: ChannelMessage[] = []
      for (let i = 0; i < batch.length; i += 1) {
        const file = batch[i]
        const formData = new FormData()
        formData.append('content', i === 0 ? text : '')
        if (file) formData.append('file', file)
        if (i === 0 && replyTo) formData.append('reply_to_message_id', String(replyTo.id))
        const res = await api.form<ChannelMessage>(
          `/channels/${targetChannelId}/messages`,
          formData,
          'POST',
        )
        if (res.code !== 0) {
          throw new Error(res.message || '发送失败')
        }
        if (res.data) created.push(res.data)
      }
      setDraft('')
      pendingFiles.forEach((f) => {
        const u = pendingPreviewUrlsRef.current.get(f)
        if (u) {
          URL.revokeObjectURL(u)
          pendingPreviewUrlsRef.current.delete(f)
        }
      })
      setPendingFiles([])
      setReplyTo(null)
      if (imageInputRef.current) imageInputRef.current.value = ''
      if (fileInputRef.current) fileInputRef.current.value = ''
      if (activeChannelIdRef.current === targetChannelId && created.length > 0) {
        setMessages((prev) => {
          const map = new Map(prev.map((m) => [m.id, m]))
          for (const m of created) map.set(m.id, m)
          return Array.from(map.values()).sort((a, b) => a.id - b.id)
        })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '发送消息失败')
    } finally {
      setSending(false)
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void handleSend()
    }
  }

  const openImagePreview = (clickedMsg: ChannelMessage) => {
    const imgMessages = messages.filter((m) => !m.recalled_at && isImageAttachment(m))
    const items: FilePreviewItem[] = imgMessages.map((m) => ({
      key: `msg-${m.id}`,
      name: m.attachment_filename || '频道图片',
      url: m.attachment_url || '',
      mimeType: m.attachment_mime_type || 'image/jpeg',
      meta: `${formatUserDisplayName(m.sender_name) || '成员'} · ${formatShortTime(m.created_at)}`,
    }))
    const idx = Math.max(
      0,
      imgMessages.findIndex((m) => m.id === clickedMsg.id),
    )
    if (items.length > 0) setPreviewState({ items, index: idx })
  }

  const copyText = async (msg: ChannelMessage) => {
    if (!msg.content) return
    try {
      await navigator.clipboard.writeText(msg.content)
      setCopiedId(msg.id)
      window.setTimeout(() => setCopiedId((cur) => (cur === msg.id ? null : cur)), 1400)
    } catch {
      // ignore
    }
  }

  if (!open) return null

  const showChannelSidebar = sidebarOpen && (!isDesktop ? !activeChannelId : size.width >= 540)

  // Minimized sleek draggable mini-bar
  if (minimized) {
    return (
      <div
        ref={windowRef}
        style={isDesktop ? drag.style : undefined}
        className={`fixed bottom-[calc(var(--sheet-tabbar-offset)+4.25rem)] right-5 z-[75] flex h-11 max-w-[290px] items-center gap-2 rounded-full border border-[#2F567E]/30 bg-white/95 pl-2.5 pr-1.5 shadow-xl shadow-slate-900/15 backdrop-blur ${
          dragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
        {...(isDesktop ? drag.handleProps : {})}
      >
        <span className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#2F567E] text-white">
          <MessageSquare className="h-3.5 w-3.5" />
          {totalUnread > 0 && (
            <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white">
              {totalUnread > 99 ? '99+' : totalUnread}
            </span>
          )}
        </span>
        <button
          type="button"
          onClick={() => onMinimizedChange(false)}
          className="min-w-0 flex-1 truncate text-left text-xs font-semibold text-slate-800 hover:text-[#2F567E]"
          title="点击展开团队频道小窗"
        >
          {activeChannel ? channelDisplayName(activeChannel) : '团队频道'}
        </button>
        <button
          type="button"
          onClick={() => onMinimizedChange(false)}
          className="inline-flex h-7 w-7 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          title="展开聊天窗"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-7 w-7 items-center justify-center rounded-full text-slate-400 hover:bg-rose-50 hover:text-rose-600"
          title="关闭聊天窗"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    )
  }

  return (
    <>
      <div
        ref={windowRef}
        style={
          isDesktop
            ? {
                width: `${size.width}px`,
                height: `${size.height}px`,
                ...(drag.style || {}),
              }
            : undefined
        }
        className={`fixed z-[75] flex flex-col overflow-hidden border border-slate-200/95 bg-white shadow-2xl shadow-slate-900/20 ${
          isDesktop
            ? 'bottom-5 right-5 rounded-2xl'
            : 'inset-2 bottom-[calc(var(--mobile-fab-bottom)+0.5rem)] rounded-2xl'
        }`}
        role="dialog"
        aria-label="团队频道悬浮聊天窗口"
      >
        {/* Top-left corner resize grip (desktop) */}
        {isDesktop && (
          <div
            onPointerDown={startTopLeftResize}
            className="absolute left-0 top-0 z-20 h-3.5 w-3.5 cursor-nwse-resize"
            title="拖拽调整窗口大小"
          />
        )}

        {/* Draggable Window Title Bar */}
        <div
          {...(isDesktop ? drag.handleProps : {})}
          onDoubleClick={() => {
            if (!isDesktop) return
            reset()
            try {
              window.localStorage.removeItem(WINDOW_POS_KEY)
            } catch {
              // ignore
            }
          }}
          className={`flex h-11 shrink-0 select-none items-center justify-between gap-2 border-b border-slate-200/90 bg-gradient-to-r from-[#224264] to-[#2F567E] px-3 text-white ${
            isDesktop ? (dragging ? 'cursor-grabbing' : 'cursor-grab') : ''
          }`}
          title={isDesktop ? '按住标题栏可自由拖拽到任意位置，双击恢复默认位置' : undefined}
        >
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-white/80 transition hover:bg-white/15 hover:text-white"
              title={sidebarOpen ? '收起频道列表' : '展开频道列表'}
            >
              {sidebarOpen ? (
                <PanelLeftClose className="h-4 w-4" />
              ) : (
                <PanelLeftOpen className="h-4 w-4" />
              )}
            </button>
            <div className="flex min-w-0 items-center gap-1.5">
              <MessageSquare className="h-4 w-4 shrink-0 text-sky-200" />
              <span className="truncate text-xs font-semibold tracking-wide">
                {activeChannel ? channelDisplayName(activeChannel) : '团队频道'}
              </span>
              {activeChannel && (
                <span className="hidden shrink-0 rounded-full bg-white/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-100 sm:inline">
                  {activeChannel.member_count || 1} 人
                </span>
              )}
              {totalUnread > 0 && (
                <span className="shrink-0 rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-white">
                  {totalUnread > 99 ? '99+' : totalUnread} 未读
                </span>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {isDesktop && (
              <span className="mr-1 hidden items-center gap-1 text-[10px] text-white/60 sm:inline-flex">
                <GripHorizontal className="h-3.5 w-3.5" />
                可拖拽
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                void loadChannels(true)
                if (activeChannelId) void loadMessages(activeChannelId, true)
              }}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-white/80 transition hover:bg-white/15 hover:text-white"
              title="刷新消息"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                const target = activeChannelId ? `/channels?channel=${activeChannelId}` : '/channels'
                onClose()
                router.push(target)
              }}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-white/80 transition hover:bg-white/15 hover:text-white"
              title="在完整团队频道页面打开"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onMinimizedChange(true)}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-white/80 transition hover:bg-white/15 hover:text-white"
              title="最小化为悬浮胶囊"
            >
              <Minus className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-white/80 transition hover:bg-rose-500/80 hover:text-white"
              title="关闭悬浮窗口"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Window Body: Left Channel List + Right Chat Area */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {showChannelSidebar && (
            <aside
              className={`${
                isDesktop ? 'w-56 shrink-0 border-r border-slate-200/80' : 'w-full'
              } flex flex-col bg-slate-50/75`}
            >
              <div className="border-b border-slate-200/70 p-2">
                <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
                  <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <input
                    value={channelSearch}
                    onChange={(e) => setChannelSearch(e.target.value)}
                    placeholder="搜索群聊或频道..."
                    className="min-w-0 flex-1 bg-transparent text-xs text-slate-800 outline-none placeholder:text-slate-400"
                  />
                  {channelSearch && (
                    <button
                      type="button"
                      onClick={() => setChannelSearch('')}
                      className="text-slate-400 hover:text-slate-700"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>

              <div className="app-scroll flex-1 overflow-y-auto p-1.5">
                {loadingChannels && teamChannels.length === 0 ? (
                  <div className="flex h-32 items-center justify-center text-xs text-slate-400">
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    加载频道...
                  </div>
                ) : filteredChannels.length === 0 ? (
                  <div className="px-3 py-8 text-center text-xs text-slate-400">
                    暂无匹配的团队频道
                  </div>
                ) : (
                  filteredChannels.map((ch) => {
                    const selected = ch.id === activeChannelId
                    const title = channelDisplayName(ch)
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => {
                          setActiveChannelId(ch.id)
                          if (!isDesktop) setSidebarOpen(false)
                        }}
                        className={`mb-0.5 flex w-full items-center gap-2 rounded-xl px-2 py-2 text-left transition ${
                          selected
                            ? 'bg-[#2F567E] text-white shadow-2xs'
                            : 'text-slate-700 hover:bg-white hover:shadow-2xs'
                        }`}
                      >
                        <div
                          className={`relative flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg text-xs font-bold ${
                            ch.avatar_url
                              ? 'bg-slate-200'
                              : selected
                                ? 'bg-white/20 text-white'
                                : avatarTone(ch.id)
                          }`}
                        >
                          {ch.avatar_url ? (
                            <img src={ch.avatar_url} alt={title} className="h-full w-full object-cover" />
                          ) : ch.channel_type === 'ai_private' ? (
                            <Bot className="h-4 w-4" />
                          ) : (
                            title.slice(0, 2).toUpperCase()
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="flex min-w-0 items-center gap-1 truncate text-xs font-semibold">
                              {ch.is_pinned && (
                                <Pin
                                  className={`h-2.5 w-2.5 shrink-0 ${
                                    selected ? 'text-sky-200' : 'text-amber-500'
                                  }`}
                                />
                              )}
                              <span className="truncate">{title}</span>
                            </span>
                            <span
                              className={`shrink-0 text-[10px] tabular-nums ${
                                selected ? 'text-white/75' : 'text-slate-400'
                              }`}
                            >
                              {formatShortTime(ch.last_message_at).split(' ')[0]}
                            </span>
                          </div>
                          <div className="mt-0.5 flex items-center justify-between gap-1">
                            <span
                              className={`truncate text-[11px] ${
                                selected ? 'text-white/80' : 'text-slate-400'
                              }`}
                            >
                              {ch.last_message_preview || ch.description || '暂无消息'}
                            </span>
                            {ch.unread_count > 0 && !selected && (
                              <span
                                className={`flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full px-1 text-[9px] font-bold tabular-nums text-white ${
                                  ch.is_muted ? 'bg-slate-400' : 'bg-rose-500'
                                }`}
                              >
                                {ch.unread_count > 99 ? '99+' : ch.unread_count}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    )
                  })
                )}
              </div>
            </aside>
          )}

          {/* Right Chat Stream + Composer */}
          {(!showChannelSidebar || isDesktop) && (
            <div className="flex min-w-0 flex-1 flex-col bg-[#EEF3F8]">
              {!activeChannel ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-slate-400">
                  <MessageSquare className="h-8 w-8 text-slate-300" />
                  <p className="text-xs font-medium text-slate-500">请先在左侧选择一个团队频道</p>
                </div>
              ) : (
                <>
                  {/* Scrollable Messages Viewport */}
                  <div className="relative min-h-0 flex-1">
                    <div
                      ref={messagesViewportRef}
                      onScroll={(e) => {
                        if (loadingMessages || pendingBottomSnapRef.current) return
                        const el = e.currentTarget
                        const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 90
                        shouldStickBottomRef.current = nearBottom
                        setShowScrollBottom(!nearBottom)
                      }}
                      onLoadCapture={() => {
                        const vp = messagesViewportRef.current
                        if (vp && shouldStickBottomRef.current && !loadingMessages) {
                          vp.scrollTop = vp.scrollHeight
                        }
                      }}
                      style={{ overflowAnchor: 'none' }}
                      className="app-scroll h-full overflow-y-auto px-3 py-3"
                    >
                      {hasOlder && (
                        <div className="mb-3 flex justify-center">
                          <button
                            type="button"
                            disabled={loadingOlder}
                            onClick={() => void loadOlderMessages()}
                            className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white/90 px-3 py-1 text-[11px] font-medium text-slate-600 shadow-2xs hover:bg-white disabled:opacity-50"
                          >
                            {loadingOlder && <Loader2 className="h-3 w-3 animate-spin" />}
                            加载更早消息
                          </button>
                        </div>
                      )}

                      {loadingMessages ? (
                        <div className="flex h-40 items-center justify-center text-xs text-slate-400">
                          <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                          加载聊天记录...
                        </div>
                      ) : messages.length === 0 ? (
                        <div className="flex h-40 items-center justify-center text-xs text-slate-400">
                          暂无消息，发一条打个招呼吧
                        </div>
                      ) : (
                        <div ref={messagesContentRef} className="space-y-2.5">
                          {messages.map((msg, idx) => {
                            const prev = idx > 0 ? messages[idx - 1] : null
                            const showDate = !prev || !sameDay(prev.created_at, msg.created_at)
                            const isMine = msg.sender_type === 'user' && msg.sender_id === currentUserId
                            const senderLabel =
                              msg.sender_type === 'ai'
                                ? msg.assistant_name || 'AI 助手'
                                : formatUserDisplayName(msg.sender_name) || '成员'
                            const imgAttach = isImageAttachment(msg)

                            return (
                              <div key={msg.id}>
                                {showDate && (
                                  <div className="my-2.5 flex justify-center">
                                    <span className="rounded-full bg-slate-900/10 px-2.5 py-0.5 text-[10px] font-medium text-slate-600">
                                      {formatDateHeading(msg.created_at)}
                                    </span>
                                  </div>
                                )}

                                {msg.recalled_at ? (
                                  <div className="my-1.5 text-center text-[11px] text-slate-400">
                                    {senderLabel} 撤回了一条消息
                                  </div>
                                ) : (
                                  <div
                                    className={`group flex items-end gap-2 ${
                                      isMine ? 'flex-row-reverse' : 'flex-row'
                                    }`}
                                  >
                                    {/* Avatar */}
                                    <div
                                      className={`flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full text-[11px] font-bold shadow-2xs ${
                                        msg.sender_avatar
                                          ? 'bg-white'
                                          : msg.sender_type === 'ai'
                                            ? 'bg-indigo-600 text-white'
                                            : avatarTone(msg.sender_id || senderLabel)
                                      }`}
                                      title={senderLabel}
                                    >
                                      {msg.sender_avatar ? (
                                        <img
                                          src={msg.sender_avatar}
                                          alt={senderLabel}
                                          className="h-full w-full object-cover"
                                        />
                                      ) : msg.sender_type === 'ai' ? (
                                        <Bot className="h-3.5 w-3.5" />
                                      ) : (
                                        senderLabel.slice(0, 1).toUpperCase()
                                      )}
                                    </div>

                                    {/* Message Bubble */}
                                    <div
                                      className={`relative max-w-[78%] rounded-2xl px-3 py-2 text-xs shadow-2xs ${
                                        isMine
                                          ? 'rounded-br-sm bg-[#D9ECFF] text-slate-900'
                                          : 'rounded-bl-sm bg-white text-slate-800'
                                      }`}
                                    >
                                      {!isMine && (
                                        <div className="mb-0.5 text-[10px] font-semibold text-[#2F567E]">
                                          {senderLabel}
                                        </div>
                                      )}

                                      {/* Quoted Reply */}
                                      {msg.reply_to_message_id && (
                                        <div className="mb-1.5 rounded-lg border-l-2 border-[#2F567E] bg-slate-900/5 px-2 py-1 text-[11px] text-slate-600">
                                          <div className="font-semibold text-[#2F567E]">
                                            {formatUserDisplayName(msg.reply_sender_name) || msg.reply_snapshot_sender || '引用消息'}
                                          </div>
                                          <div className="line-clamp-2 break-words">
                                            {msg.reply_recalled_at
                                              ? '[原消息已撤回]'
                                              : msg.reply_content ||
                                                msg.reply_snapshot_content ||
                                                (msg.reply_attachment_filename
                                                  ? `[附件] ${msg.reply_attachment_filename}`
                                                  : '')}
                                          </div>
                                        </div>
                                      )}

                                      {/* Image Attachment */}
                                      {imgAttach && msg.attachment_url && (
                                        <button
                                          type="button"
                                          onClick={() => openImagePreview(msg)}
                                          className="mb-1.5 block overflow-hidden rounded-lg border border-slate-200/70 bg-slate-100"
                                          title="点击放大查看图片"
                                        >
                                          <img
                                            src={msg.attachment_url}
                                            alt={msg.attachment_filename || '图片'}
                                            loading="lazy"
                                            className="max-h-48 max-w-[240px] object-cover transition hover:opacity-95"
                                          />
                                        </button>
                                      )}

                                      {/* Non-Image File Attachment */}
                                      {!imgAttach && msg.attachment_url && (
                                        <a
                                          href={msg.attachment_url}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="mb-1.5 flex items-center gap-2 rounded-lg border border-slate-200/80 bg-white/80 px-2.5 py-1.5 text-[11px] font-medium text-[#2F567E] hover:bg-white"
                                        >
                                          <FileText className="h-4 w-4 shrink-0" />
                                          <span className="truncate">
                                            {msg.attachment_filename || '下载附件'}
                                          </span>
                                        </a>
                                      )}

                                      {/* Linked Workbook/Sheet Card */}
                                      {msg.linked_workbook_id && (
                                        <Link
                                          href={
                                            msg.linked_sheet_id
                                              ? `/sheets/${msg.linked_workbook_id}/${msg.linked_sheet_id}`
                                              : `/sheets/${msg.linked_workbook_id}`
                                          }
                                          className="mb-1.5 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/80 px-2.5 py-1.5 text-[11px] font-medium text-emerald-800 hover:bg-emerald-50"
                                        >
                                          <FileSpreadsheet className="h-4 w-4 shrink-0 text-emerald-600" />
                                          <span className="truncate">
                                            {msg.linked_workbook_name || '关联表格'}
                                            {msg.linked_sheet_name ? ` · ${msg.linked_sheet_name}` : ''}
                                          </span>
                                        </Link>
                                      )}

                                      {/* Text Content */}
                                      {msg.content && (
                                        <div className="whitespace-pre-wrap break-words leading-relaxed">
                                          {msg.content}
                                        </div>
                                      )}

                                      {/* Meta Footer */}
                                      <div className="mt-1 flex items-center justify-end gap-1.5 text-[10px] text-slate-400">
                                        {msg.edited_at && <span>已编辑</span>}
                                        <span className="tabular-nums">
                                          {formatShortTime(msg.created_at)}
                                        </span>
                                        {isMine && (
                                          <span
                                            className="inline-flex items-center gap-0.5 text-[#2F567E]/80"
                                            title={msg.staff_read_names || undefined}
                                          >
                                            <CheckCheck className="h-3 w-3" />
                                            {msg.staff_read_count > 0 && msg.staff_read_count}
                                          </span>
                                        )}
                                      </div>
                                    </div>

                                    {/* Quick Hover Actions (Reply / Copy) */}
                                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setReplyTo(msg)
                                          textareaRef.current?.focus()
                                        }}
                                        className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-white/85 text-slate-500 shadow-2xs hover:bg-white hover:text-[#2F567E]"
                                        title="回复此消息"
                                      >
                                        <Reply className="h-3 w-3" />
                                      </button>
                                      {msg.content && (
                                        <button
                                          type="button"
                                          onClick={() => void copyText(msg)}
                                          className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-white/85 text-slate-500 shadow-2xs hover:bg-white hover:text-[#2F567E]"
                                          title="复制文字"
                                        >
                                          {copiedId === msg.id ? (
                                            <Check className="h-3 w-3 text-emerald-600" />
                                          ) : (
                                            <Copy className="h-3 w-3" />
                                          )}
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>

                    {showScrollBottom && (
                      <button
                        type="button"
                        onClick={() => {
                          const vp = messagesViewportRef.current
                          if (vp) vp.scrollTop = vp.scrollHeight
                          shouldStickBottomRef.current = true
                          setShowScrollBottom(false)
                        }}
                        className="absolute bottom-3 right-3 inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white/95 px-2.5 py-1 text-[11px] font-semibold text-[#2F567E] shadow-md hover:bg-white"
                      >
                        <ArrowDown className="h-3 w-3" />
                        回到底部
                      </button>
                    )}
                  </div>

                  {/* Composer Area */}
                  <div className="shrink-0 border-t border-slate-200/90 bg-white px-2.5 py-2">
                    {error && (
                      <div className="mb-1.5 flex items-center justify-between rounded-lg bg-rose-50 px-2.5 py-1 text-[11px] text-rose-700">
                        <span className="truncate">{error}</span>
                        <button type="button" onClick={() => setError('')}>
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    )}

                    {replyTo && (
                      <div className="mb-1.5 flex items-center justify-between gap-2 rounded-lg border-l-2 border-[#2F567E] bg-slate-50 px-2.5 py-1 text-[11px]">
                        <div className="min-w-0 truncate text-slate-600">
                          <span className="font-semibold text-[#2F567E]">
                            回复 {formatUserDisplayName(replyTo.sender_name) || '成员'}：
                          </span>
                          {replyTo.content || replyTo.attachment_filename || '附件'}
                        </div>
                        <button
                          type="button"
                          onClick={() => setReplyTo(null)}
                          className="shrink-0 text-slate-400 hover:text-slate-700"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}

                    {pendingFiles.length > 0 && (
                      <div className="mb-1.5 flex flex-wrap gap-1.5">
                        {pendingFiles.map((file, idx) => {
                          const thumb = getFileThumbUrl(file)
                          return (
                            <div
                              key={`${file.name}-${idx}`}
                              className="relative flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-1 pr-6 text-[11px] text-slate-700"
                            >
                              {thumb ? (
                                <img
                                  src={thumb}
                                  alt={file.name}
                                  className="h-9 w-9 rounded object-cover"
                                />
                              ) : (
                                <FileText className="h-4 w-4 text-slate-400" />
                              )}
                              <span className="max-w-[110px] truncate">{file.name}</span>
                              <button
                                type="button"
                                onClick={() => removePendingFile(idx)}
                                className="absolute right-1 top-1 inline-flex h-4 w-4 items-center justify-center rounded-full bg-slate-200/80 text-slate-600 hover:bg-rose-500 hover:text-white"
                              >
                                <X className="h-2.5 w-2.5" />
                              </button>
                            </div>
                          )
                        })}
                      </div>
                    )}

                    {/* Toolbar */}
                    <div className="mb-1 flex items-center justify-between gap-1">
                      <div className="relative flex items-center gap-1" ref={emojiRef}>
                        <button
                          type="button"
                          onClick={() => setEmojiOpen((v) => !v)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                          title="插入表情"
                        >
                          <Smile className="h-4 w-4" />
                        </button>
                        {emojiOpen && (
                          <div className="absolute bottom-full left-0 z-30 mb-1.5 grid w-60 grid-cols-8 gap-1 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
                            {QUICK_EMOJIS.map((em) => (
                              <button
                                key={em}
                                type="button"
                                onClick={() => {
                                  setDraft((cur) => cur + em)
                                  setEmojiOpen(false)
                                  textareaRef.current?.focus()
                                }}
                                className="flex h-7 w-7 items-center justify-center rounded-md text-base hover:bg-slate-100"
                              >
                                {em}
                              </button>
                            ))}
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            void pickPhotosOrFallback(
                              {
                                title: '发送图片到协作频道',
                                subtitle: '拍照或从相册多选图片',
                                category: 'chat',
                                multiple: true,
                                maxCount: 9,
                              },
                              (files) => addFiles(files),
                              () => imageInputRef.current?.click(),
                            )
                          }
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                          title="发送图片（也支持 Ctrl+V 直接粘贴截图）"
                        >
                          <ImageIcon className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                          title="发送文件"
                        >
                          <Paperclip className="h-4 w-4" />
                        </button>
                        <input
                          ref={imageInputRef}
                          type="file"
                          accept="image/*"
                          multiple
                          className="hidden"
                          onChange={(e) => {
                            if (e.target.files) addFiles(e.target.files)
                            e.target.value = ''
                          }}
                        />
                        <input
                          ref={fileInputRef}
                          type="file"
                          multiple
                          className="hidden"
                          onChange={(e) => {
                            if (e.target.files) addFiles(e.target.files)
                            e.target.value = ''
                          }}
                        />
                      </div>
                      <span className="hidden text-[10px] text-slate-400 sm:inline">
                        Enter 发送 · Ctrl+V 粘贴截图
                      </span>
                    </div>

                    <div className="flex items-end gap-2">
                      <textarea
                        ref={textareaRef}
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={handleKeyDown}
                        onPaste={handlePaste}
                        rows={2}
                        placeholder={`发送消息到 ${channelDisplayName(activeChannel)}...`}
                        className="app-scroll max-h-24 min-h-[42px] flex-1 resize-none rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs text-slate-900 outline-none transition focus:border-[#2F567E]/50 focus:bg-white"
                      />
                      <button
                        type="button"
                        disabled={sending || (!draft.trim() && pendingFiles.length === 0)}
                        onClick={() => void handleSend()}
                        className="inline-flex h-9 shrink-0 items-center justify-center gap-1 rounded-xl bg-[#2F567E] px-3.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#234364] disabled:opacity-45"
                      >
                        {sending ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Send className="h-3.5 w-3.5" />
                        )}
                        <span>发送</span>
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Bottom-right corner resize handle (desktop) */}
        {isDesktop && (
          <div
            onPointerDown={startBottomRightResize}
            className="absolute bottom-0 right-0 z-20 flex h-4 w-4 cursor-nwse-resize items-end justify-end p-0.5 text-slate-400/70 hover:text-[#2F567E]"
            title="拖拽右下角调整窗口大小"
          >
            <svg viewBox="0 0 12 12" className="h-3 w-3" aria-hidden="true">
              <path
                d="M11 3L3 11M11 7L7 11"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </div>
        )}
      </div>

      {previewState && (
        <FilePreviewModal
          items={previewState.items}
          index={previewState.index}
          onIndexChange={(next) =>
            setPreviewState((prev) => (prev ? { ...prev, index: next } : null))
          }
          onClose={() => setPreviewState(null)}
          zIndexClass="z-[130]"
        />
      )}
    </>
  )
}
