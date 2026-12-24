'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  Bell,
  BellOff,
  BellRing,
  CheckCheck,
  ClipboardCheck,
  Mail,
  MessageCircle,
  MessageSquare,
  ShieldAlert,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { wsClient } from '@/lib/ws'
import { ACT_AS_CHANGED_EVENT, AUTH_CLEARED_EVENT } from '@/lib/auth'
import { formatUserDisplayName } from '@/lib/formatUserName'
import { URL_QUERY_CHANGED_EVENT } from './appModules'
import { openFloatingChannelWindow } from '@/components/channels/FloatingChannelWrapper'
import {
  NOTIFICATION_DISPATCH_EVENT,
  claimNotificationAcrossTabs,
  getDesktopPermissionState,
  getNotificationPrefs,
  installNotificationAudioUnlock,
  isViewingConversation,
  playNotificationSound,
  requestDesktopPermission,
  saveNotificationPrefs,
  showDesktopNotification,
  subscribeNotificationPrefs,
  syncAppBadge,
  type DesktopPermissionState,
  type IncomingWebNotification,
  type NotificationKind,
  type WebNotificationPrefs,
} from '@/lib/webNotifications'
import type { AuthUser, WSMessage } from '@/types'

const TICKER_AUTO_HIDE_MS = 14000
const MAX_FEED_ITEMS = 30

interface NotificationContextValue {
  prefs: WebNotificationPrefs
  permission: DesktopPermissionState
  activeTicker: IncomingWebNotification | null
  tickerBurstCount: number
  tickerAnimKey: number
  bellRingKey: number
  feed: IncomingWebNotification[]
  unreadFeedCount: number
  updatePrefs: (patch: Partial<WebNotificationPrefs>) => void
  enableDesktopNotifications: () => Promise<DesktopPermissionState>
  triggerTestNotification: () => Promise<void>
  previewSound: (kind?: NotificationKind) => Promise<void>
  dismissTicker: () => void
  setTickerHover: (hovering: boolean) => void
  openNotification: (item: IncomingWebNotification) => void
  markAllFeedRead: () => void
  clearFeed: () => void
}

const NotificationContext = createContext<NotificationContextValue | null>(null)

function formatRelativeTime(ts: number) {
  const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diff < 15) return '刚刚'
  if (diff < 60) return `${diff}秒前`
  if (diff < 3600) return `${Math.floor(diff / 60)}分钟前`
  if (diff < 86400) return `${Math.floor(diff / 3600)}小时前`
  const d = new Date(ts)
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function kindMeta(kind: NotificationKind) {
  switch (kind) {
    case 'whatsapp':
      return {
        label: 'WhatsApp',
        icon: MessageCircle,
        dot: 'bg-[#25D366]',
        ping: 'bg-[#25D366]/60',
        pillBorder: 'border-emerald-300/90 bg-emerald-50/90 hover:bg-emerald-50',
        badgeBg: 'bg-[#25D366] text-white',
        titleTone: 'text-emerald-950',
        bodyTone: 'text-emerald-800/90',
        barColor: 'bg-[#25D366]',
      }
    case 'channel':
      return {
        label: '团队频道',
        icon: MessageSquare,
        dot: 'bg-[#2F567E]',
        ping: 'bg-sky-400/70',
        pillBorder: 'border-sky-200/95 bg-sky-50/90 hover:bg-sky-50',
        badgeBg: 'bg-[#2F567E] text-white',
        titleTone: 'text-slate-900',
        bodyTone: 'text-slate-600',
        barColor: 'bg-[#2F567E]',
      }
    case 'mail':
      return {
        label: '企业邮箱',
        icon: Mail,
        dot: 'bg-blue-600',
        ping: 'bg-blue-400/70',
        pillBorder: 'border-blue-200/95 bg-blue-50/90 hover:bg-blue-50',
        badgeBg: 'bg-blue-600 text-white',
        titleTone: 'text-slate-900',
        bodyTone: 'text-slate-600',
        barColor: 'bg-blue-600',
      }
    case 'task':
      return {
        label: '审批与业务',
        icon: ClipboardCheck,
        dot: 'bg-amber-500',
        ping: 'bg-amber-400/70',
        pillBorder: 'border-amber-200/95 bg-amber-50/90 hover:bg-amber-50',
        badgeBg: 'bg-amber-500 text-white',
        titleTone: 'text-amber-950',
        bodyTone: 'text-amber-900/80',
        barColor: 'bg-amber-500',
      }
    default:
      return {
        label: '系统通知',
        icon: BellRing,
        dot: 'bg-[#2F567E]',
        ping: 'bg-sky-400/70',
        pillBorder: 'border-slate-200 bg-white hover:bg-slate-50',
        badgeBg: 'bg-[#2F567E] text-white',
        titleTone: 'text-slate-900',
        bodyTone: 'text-slate-600',
        barColor: 'bg-[#2F567E]',
      }
  }
}

export function GlobalNotificationProvider({
  user,
  pathname,
  totalBadgeUnread,
  floatingMode = 'mobile-only',
  onBadgeIncrement,
  onRefreshBadges,
  children,
}: {
  user: AuthUser | null
  pathname: string
  totalBadgeUnread: number
  floatingMode?: 'mobile-only' | 'fullscreen-bottom-left'
  onBadgeIncrement?: (kind: 'channels' | 'tasks' | 'mail') => void
  onRefreshBadges?: () => void
  children: ReactNode
}) {
  const router = useRouter()
  const userId = user?.id ?? null
  const [prefs, setPrefs] = useState<WebNotificationPrefs>(() => getNotificationPrefs(userId))
  const [permission, setPermission] = useState<DesktopPermissionState>(() => getDesktopPermissionState())
  const [activeTicker, setActiveTicker] = useState<IncomingWebNotification | null>(null)
  const [tickerBurstCount, setTickerBurstCount] = useState(0)
  const [tickerAnimKey, setTickerAnimKey] = useState(0)
  const [bellRingKey, setBellRingKey] = useState(0)
  const [feed, setFeed] = useState<IncomingWebNotification[]>([])
  const [hiddenAlertTitle, setHiddenAlertTitle] = useState<string | null>(null)

  const prefsRef = useRef(prefs)
  prefsRef.current = prefs
  const userIdRef = useRef(userId)
  userIdRef.current = userId
  const pathnameRef = useRef(pathname)
  pathnameRef.current = pathname
  const onBadgeIncrementRef = useRef(onBadgeIncrement)
  onBadgeIncrementRef.current = onBadgeIncrement
  const onRefreshBadgesRef = useRef(onRefreshBadges)
  onRefreshBadgesRef.current = onRefreshBadges
  const tickerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const tickerHoverRef = useRef(false)

  useEffect(() => {
    installNotificationAudioUnlock()
    setPrefs(getNotificationPrefs(userId))
    setPermission(getDesktopPermissionState())
    setFeed([])
    setActiveTicker(null)
    setTickerBurstCount(0)
    setHiddenAlertTitle(null)
    if (tickerTimerRef.current) {
      clearTimeout(tickerTimerRef.current)
      tickerTimerRef.current = null
    }
    return subscribeNotificationPrefs((next) => setPrefs(next))
  }, [userId])

  useEffect(() => {
    const clearFeed = () => {
      setFeed([])
      setActiveTicker(null)
      setTickerBurstCount(0)
      setHiddenAlertTitle(null)
      if (tickerTimerRef.current) {
        clearTimeout(tickerTimerRef.current)
        tickerTimerRef.current = null
      }
    }
    window.addEventListener(AUTH_CLEARED_EVENT, clearFeed)
    window.addEventListener(ACT_AS_CHANGED_EVENT, clearFeed)
    return () => {
      window.removeEventListener(AUTH_CLEARED_EVENT, clearFeed)
      window.removeEventListener(ACT_AS_CHANGED_EVENT, clearFeed)
    }
  }, [])

  useEffect(() => {
    const syncPerm = () => {
      setPermission(getDesktopPermissionState())
      if (!document.hidden) {
        setHiddenAlertTitle(null)
      }
    }
    window.addEventListener('focus', syncPerm)
    document.addEventListener('visibilitychange', syncPerm)
    return () => {
      window.removeEventListener('focus', syncPerm)
      document.removeEventListener('visibilitychange', syncPerm)
    }
  }, [])

  const navigateToHref = useCallback(
    (href: string) => {
      if (!href) return
      const [targetPath, targetQuery] = href.split('?')
      if (pathnameRef.current === targetPath) {
        const nextUrl = targetQuery ? `${targetPath}?${targetQuery}` : targetPath
        window.history.replaceState(window.history.state, '', nextUrl)
        window.dispatchEvent(new Event(URL_QUERY_CHANGED_EVENT))
      } else {
        router.push(href)
      }
    },
    [router],
  )

  const scheduleTickerDismiss = useCallback(() => {
    if (tickerTimerRef.current) clearTimeout(tickerTimerRef.current)
    tickerTimerRef.current = setTimeout(() => {
      if (tickerHoverRef.current) {
        scheduleTickerDismiss()
        return
      }
      setActiveTicker(null)
      setTickerBurstCount(0)
    }, TICKER_AUTO_HIDE_MS)
  }, [])

  const pushIncoming = useCallback(
    (item: IncomingWebNotification, options: { force?: boolean; suppressDesktop?: boolean } = {}) => {
      const currentPrefs = prefsRef.current
      const isLeaderTab = options.force || claimNotificationAcrossTabs(item.dedupeKey || `${item.kind}:${item.id}`)

      // Add to live feed (deduped by id)
      setFeed((prev) => {
        if (prev.some((existing) => existing.id === item.id)) return prev
        return [{ ...item, read: false }, ...prev].slice(0, MAX_FEED_ITEMS)
      })

      // Topbar bouncing message ticker (shows in every tab so the user sees it wherever they are)
      if (options.force || currentPrefs.topbarTickerEnabled) {
        setActiveTicker((prev) => {
          setTickerBurstCount((count) => (prev ? count + 1 : 1))
          return item
        })
        setTickerAnimKey((k) => k + 1)
        setBellRingKey((k) => k + 1)
        scheduleTickerDismiss()
      } else {
        setBellRingKey((k) => k + 1)
      }

      // Flash browser tab title when backgrounded (classic WhatsApp Web behavior)
      if (typeof document !== 'undefined' && document.hidden) {
        setHiddenAlertTitle(`${item.title}: ${item.body}`)
      }

      // Play sound + fire OS desktop notification once across tabs
      if (isLeaderTab) {
        void playNotificationSound(item.kind, {
          force: options.force,
          userId: userIdRef.current,
        })
        if (!options.suppressDesktop) {
          showDesktopNotification(item, {
            force: options.force,
            userId: userIdRef.current,
            onClick: () => {
              setActiveTicker(null)
              setTickerBurstCount(0)
              setFeed((prev) => prev.map((it) => (it.id === item.id ? { ...it, read: true } : it)))
              navigateToHref(item.href)
            },
          })
        }
      }
    },
    [navigateToHref, scheduleTickerDismiss],
  )

  // Listen for synthetic / mail / manual notifications dispatched via window event
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ item: IncomingWebNotification; force?: boolean }>).detail
      if (!detail?.item) return
      pushIncoming(detail.item, { force: detail.force })
    }
    window.addEventListener(NOTIFICATION_DISPATCH_EVENT, handler)
    return () => window.removeEventListener(NOTIFICATION_DISPATCH_EVENT, handler)
  }, [pushIncoming])

  // Global WebSocket connection & event ingestion across ALL pages
  useEffect(() => {
    if (!userId) return
    wsClient.connect()

    const unsubChannel = wsClient.on('channel_message', (msg: WSMessage) => {
      const raw = (msg.value || {}) as {
        action?: string
        channelId?: number
        channelName?: string
        messageId?: number
        senderId?: number
        senderName?: string
        senderType?: string
        preview?: string
        message?: {
          id?: number
          channel_id?: number
          sender_id?: number
          sender_name?: string
          sender_avatar?: string
          sender_type?: string
          content?: string
          recalled_at?: string | null
          attachment_filename?: string | null
        }
      }
      // Ignore edits, reactions, deletions, read-syncs, and own messages
      if (raw.action && raw.action !== 'created') return
      const senderId = Number(raw.senderId || raw.message?.sender_id || msg.userId || 0)
      if (senderId > 0 && senderId === userIdRef.current) return
      if (raw.message?.recalled_at) return

      const channelId = Number(raw.channelId || raw.message?.channel_id || msg.channelId || 0)
      const messageId = Number(raw.messageId || raw.message?.id || msg.messageId || 0)
      if (!channelId || !messageId) return

      const senderName = formatUserDisplayName(raw.senderName || raw.message?.sender_name || msg.username) || '同事'
      const channelName = (raw.channelName || '团队频道').trim()
      const preview =
        (raw.preview || raw.message?.content || '').trim() ||
        (raw.message?.attachment_filename ? `[附件] ${raw.message.attachment_filename}` : '发来一条新消息')

      // If actively focused on this exact channel right now, don't inflate badge or pop topbar/OS noise
      if (isViewingConversation('channel', channelId)) return

      onBadgeIncrementRef.current?.('channels')

      pushIncoming({
        id: `ch-${messageId}`,
        dedupeKey: `channel:${messageId}`,
        kind: 'channel',
        title: channelName,
        subtitle: senderName !== channelName ? senderName : undefined,
        body: preview,
        href: `/channels?channel=${channelId}`,
        avatarUrl: raw.message?.sender_avatar || undefined,
        senderInitial: senderName.slice(0, 1).toUpperCase(),
        timestamp: Date.now(),
        tag: `yaerp-channel-${channelId}`,
      })
    })

    const unsubWhatsApp = wsClient.on('whatsapp_event', (msg: WSMessage) => {
      const raw = (msg.value || {}) as {
        eventType?: string
        chatId?: string
        messageId?: string
        senderName?: string
        preview?: string
        fromMe?: boolean
      }
      if (raw.eventType !== 'message' || raw.fromMe) return
      const chatId = (raw.chatId || '').trim()
      if (!chatId) return

      if (isViewingConversation('whatsapp', chatId)) return

      const cleanPhone = chatId.replace(/@c\.us$|@g\.us$|@lid$|@s\.whatsapp\.net$/i, '')
      const senderName = (raw.senderName || cleanPhone || 'WhatsApp 客户').trim()
      const preview = (raw.preview || '发来一条 WhatsApp 新消息').trim()
      const idSuffix = raw.messageId || `${chatId}-${Math.floor(Date.now() / 2000)}`

      pushIncoming({
        id: `wa-${idSuffix}`,
        dedupeKey: `whatsapp:${idSuffix}`,
        kind: 'whatsapp',
        title: senderName,
        subtitle: 'WhatsApp',
        body: preview,
        href: `/whatsapp?chat=${encodeURIComponent(chatId)}`,
        senderInitial: senderName.slice(0, 1).toUpperCase(),
        timestamp: Date.now(),
        tag: `yaerp-wa-${chatId}`,
      })
    })

    let badgeRefreshTimer: number | null = null
    const scheduleBadgeRefresh = () => {
      if (badgeRefreshTimer) window.clearTimeout(badgeRefreshTimer)
      badgeRefreshTimer = window.setTimeout(() => {
        badgeRefreshTimer = null
        onRefreshBadgesRef.current?.()
      }, 800)
    }

    const unsubTask = wsClient.on('task_notification', (msg: WSMessage) => {
      const raw = (msg.value || {}) as {
        id?: number
        title?: string
        body?: string
        message?: string
        link?: string
        notification_type?: string
      }
      onBadgeIncrementRef.current?.('tasks')
      scheduleBadgeRefresh()

      const title = (raw.title || '新业务/审批提醒').trim()
      const body = (raw.body || raw.message || '您有一条新的待处理任务或审批通知').trim()
      const id = raw.id ? `task-${raw.id}` : `task-${Date.now()}`
      const safeHref =
        raw.link && raw.link.startsWith('/') && !raw.link.startsWith('//')
          ? raw.link
          : '/tasks'

      pushIncoming({
        id,
        dedupeKey: raw.id ? `task:${raw.id}` : undefined,
        kind: 'task',
        title,
        subtitle: '任务与审批',
        body,
        href: safeHref,
        senderInitial: '审',
        timestamp: Date.now(),
        tag: `yaerp-task-${raw.id || 'latest'}`,
      })
    })

    const unsubChannelRead = wsClient.on('channel_read', () => {
      scheduleBadgeRefresh()
    })

    return () => {
      if (badgeRefreshTimer) window.clearTimeout(badgeRefreshTimer)
      unsubChannel()
      unsubWhatsApp()
      unsubTask()
      unsubChannelRead()
    }
  }, [pushIncoming, userId])

  // Sync browser tab title (with WhatsApp-style flashing on hidden tab) & PWA App Badge
  useEffect(() => {
    const baseTitle = 'YaERP 2.0'
    // Only add feed items not already counted in totalBadgeUnread (channel/task/mail)
    const extraUnreadFeed = feed.filter(
      (it) => !it.read && it.kind !== 'channel' && it.kind !== 'task' && it.kind !== 'mail',
    ).length
    const total = totalBadgeUnread + extraUnreadFeed
    syncAppBadge(total)

    const normalTitle = total > 0 ? `(${total}) ${baseTitle}` : baseTitle
    document.title = normalTitle

    if (!hiddenAlertTitle) {
      return () => {
        document.title = baseTitle
      }
    }

    let flip = true
    document.title = `💬 ${hiddenAlertTitle}`
    const flashTimer = window.setInterval(() => {
      if (!document.hidden) {
        document.title = normalTitle
        setHiddenAlertTitle(null)
        return
      }
      flip = !flip
      document.title = flip ? `💬 ${hiddenAlertTitle}` : normalTitle
    }, 1500)

    return () => {
      window.clearInterval(flashTimer)
      document.title = normalTitle
    }
  }, [feed, hiddenAlertTitle, totalBadgeUnread])

  useEffect(
    () => () => {
      if (tickerTimerRef.current) clearTimeout(tickerTimerRef.current)
    },
    [],
  )

  const updatePrefs = useCallback((patch: Partial<WebNotificationPrefs>) => {
    setPrefs(saveNotificationPrefs(patch, userIdRef.current))
  }, [])

  const enableDesktopNotifications = useCallback(async () => {
    const result = await requestDesktopPermission()
    setPermission(result)
    if (result === 'granted') {
      const welcome: IncomingWebNotification = {
        id: `welcome-${Date.now()}`,
        kind: 'system',
        title: 'YaERP 系统级桌面通知已开启',
        body: '今后收到团队频道、WhatsApp 客户、邮件或审批消息时，将自动弹出系统通知并伴随提示音。',
        href: pathnameRef.current || '/',
        senderInitial: 'Y',
        timestamp: Date.now(),
        tag: 'yaerp-welcome',
      }
      pushIncoming(welcome, { force: true })
    }
    return result
  }, [pushIncoming])

  const triggerTestNotification = useCallback(async () => {
    const testItem: IncomingWebNotification = {
      id: `test-${Date.now()}`,
      kind: 'whatsapp',
      title: '测试消息 · WhatsApp 样式提醒',
      subtitle: '实时推送',
      body: '顶部导航跳动提示 + 提示音 + 系统级桌面通知已全部就绪！点击可直接跳转查看。',
      href: '/channels',
      senderInitial: '测',
      timestamp: Date.now(),
      tag: 'yaerp-test-notification',
    }
    pushIncoming(testItem, { force: true })
  }, [pushIncoming])

  const previewSound = useCallback(async (kind: NotificationKind = 'whatsapp') => {
    await playNotificationSound(kind, { force: true, userId: userIdRef.current })
  }, [])

  const dismissTicker = useCallback(() => {
    if (tickerTimerRef.current) clearTimeout(tickerTimerRef.current)
    setActiveTicker(null)
    setTickerBurstCount(0)
  }, [])

  const openNotification = useCallback(
    (item: IncomingWebNotification) => {
      setActiveTicker(null)
      setTickerBurstCount(0)
      setFeed((prev) => prev.map((it) => (it.id === item.id ? { ...it, read: true } : it)))
      if (
        item.kind === 'channel' &&
        typeof window !== 'undefined' &&
        window.innerWidth >= 768 &&
        !pathnameRef.current.startsWith('/channels')
      ) {
        const match = /[?&]channel=(\d+)/.exec(item.href || '')
        const channelId = match ? Number(match[1]) : null
        openFloatingChannelWindow({ channelId })
        return
      }
      navigateToHref(item.href)
    },
    [navigateToHref],
  )

  const markAllFeedRead = useCallback(() => {
    setFeed((prev) => prev.map((it) => ({ ...it, read: true })))
    dismissTicker()
  }, [dismissTicker])

  const clearFeed = useCallback(() => {
    setFeed([])
    dismissTicker()
  }, [dismissTicker])

  const unreadFeedCount = useMemo(() => feed.filter((it) => !it.read).length, [feed])

  const value = useMemo<NotificationContextValue>(
    () => ({
      prefs,
      permission,
      activeTicker,
      tickerBurstCount,
      tickerAnimKey,
      bellRingKey,
      feed,
      unreadFeedCount,
      updatePrefs,
      enableDesktopNotifications,
      triggerTestNotification,
      previewSound,
      dismissTicker,
      setTickerHover: (hovering: boolean) => {
        tickerHoverRef.current = hovering
      },
      openNotification,
      markAllFeedRead,
      clearFeed,
    }),
    [
      activeTicker,
      bellRingKey,
      clearFeed,
      dismissTicker,
      enableDesktopNotifications,
      feed,
      markAllFeedRead,
      openNotification,
      permission,
      prefs,
      previewSound,
      tickerAnimKey,
      tickerBurstCount,
      triggerTestNotification,
      unreadFeedCount,
      updatePrefs,
    ],
  )

  return (
    <NotificationContext.Provider value={value}>
      {children}
      {/* Non-blocking floating pill: mobile sits above bottom tabbar; fullscreen pages sit bottom-left; desktop normal pages stay 100% inline in topbar */}
      <FloatingMobileNotificationPill
        mode={floatingMode}
        onHoverChange={(hovering) => {
          tickerHoverRef.current = hovering
        }}
      />
    </NotificationContext.Provider>
  )
}

export function useGlobalNotifications() {
  return useContext(NotificationContext)
}

export function NotificationTickerAware({
  children,
}: {
  children: (hasActiveTicker: boolean) => ReactNode
}) {
  const ctx = useGlobalNotifications()
  return <>{children(Boolean(ctx?.activeTicker))}</>
}

/**
 * Desktop inline top-navigation WhatsApp-style bouncing live message pill (md+, never floats over page buttons).
 */
export function TopbarLiveMessagePill() {
  const ctx = useGlobalNotifications()
  if (!ctx || !ctx.activeTicker) return null

  const item = ctx.activeTicker
  const meta = kindMeta(item.kind)
  const Icon = meta.icon

  return (
    <div
      key={ctx.tickerAnimKey}
      role="status"
      aria-live="polite"
      onMouseEnter={() => ctx.setTickerHover(true)}
      onMouseLeave={() => ctx.setTickerHover(false)}
      className={`group/ticker animate-wa-notify-bounce relative flex h-8 w-full max-w-[390px] min-w-0 items-center gap-2 overflow-hidden rounded-full border pl-1.5 pr-1.5 shadow-sm shadow-slate-900/5 transition ${meta.pillBorder}`}
    >
      <button
        type="button"
        onClick={() => ctx.openNotification(item)}
        className="flex min-w-0 flex-1 items-center gap-2 text-left"
        title={`${item.title}${item.subtitle ? ` · ${item.subtitle}` : ''}: ${item.body}`}
      >
        {/* Pulsing Avatar / Kind Icon */}
        <span className="relative flex h-6 w-6 shrink-0 items-center justify-center">
          <span className={`absolute inset-0 animate-ping rounded-full opacity-55 ${meta.ping}`} />
          {item.avatarUrl ? (
            <img
              src={item.avatarUrl}
              alt={item.title}
              className="relative h-6 w-6 rounded-full object-cover ring-1 ring-white"
            />
          ) : (
            <span
              className={`relative flex h-6 w-6 items-center justify-center rounded-full shadow-2xs ${meta.badgeBg}`}
            >
              <Icon className="h-3.5 w-3.5" />
            </span>
          )}
        </span>

        {/* Sender / Channel + 1-line Message Preview */}
        <span className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-xs">
          <span className={`min-w-0 max-w-[120px] shrink truncate font-semibold ${meta.titleTone}`}>
            {item.title}
          </span>
          {item.subtitle && (
            <span className="hidden shrink-0 text-[10px] font-medium text-slate-400 2xl:inline">
              · {item.subtitle}
            </span>
          )}
          <span className={`hidden min-w-0 flex-1 truncate lg:inline ${meta.bodyTone}`}>{item.body}</span>
        </span>

        {ctx.tickerBurstCount > 1 && (
          <span
            className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums ${meta.badgeBg}`}
          >
            +{ctx.tickerBurstCount - 1}
          </span>
        )}
      </button>

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          ctx.dismissTicker()
        }}
        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-black/5 hover:text-slate-700"
        title="关闭提示"
        aria-label="关闭消息提示"
      >
        <X className="h-3 w-3" />
      </button>

      {/* Subtle countdown bar at bottom of pill */}
      <span
        className={`animate-wa-countdown pointer-events-none absolute bottom-0 left-0 right-0 h-[2px] opacity-65 ${meta.barColor}`}
      />
    </div>
  )
}

/**
 * Non-blocking floating notification capsule:
 * - mobile-only: visible only below md, docked safely above the bottom tabbar so top page buttons are never covered.
 * - fullscreen-bottom-left: used on fullscreen sheets where the topbar is hidden; docked bottom-left away from top toolbar & bottom-right AI FAB.
 */
function FloatingMobileNotificationPill({
  mode = 'mobile-only',
  onHoverChange,
}: {
  mode?: 'mobile-only' | 'fullscreen-bottom-left'
  onHoverChange?: (hovering: boolean) => void
}) {
  const ctx = useGlobalNotifications()
  if (!ctx || !ctx.activeTicker) return null

  const item = ctx.activeTicker
  const meta = kindMeta(item.kind)
  const Icon = meta.icon

  const positionClass =
    mode === 'fullscreen-bottom-left'
      ? 'fixed bottom-4 left-4 right-4 z-[85] sm:right-auto sm:w-[340px]'
      : 'fixed inset-x-3 bottom-[calc(var(--mobile-tabbar-offset,64px)+10px)] z-[85] mx-auto max-w-md md:hidden'

  return (
    <div
      key={`float-${ctx.tickerAnimKey}`}
      role="status"
      aria-live="polite"
      onMouseEnter={() => onHoverChange?.(true)}
      onMouseLeave={() => onHoverChange?.(false)}
      className={`group/ticker animate-wa-notify-bounce print:hidden overflow-hidden rounded-2xl border bg-white/95 shadow-lg shadow-slate-900/15 backdrop-blur-md ${positionClass} ${meta.pillBorder}`}
    >
      <div className="flex items-center gap-2.5 px-3 py-2.5">
        <button
          type="button"
          onClick={() => ctx.openNotification(item)}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
        >
          <span className="relative flex h-9 w-9 shrink-0 items-center justify-center">
            <span className={`absolute inset-0 animate-ping rounded-full opacity-45 ${meta.ping}`} />
            {item.avatarUrl ? (
              <img
                src={item.avatarUrl}
                alt={item.title}
                className="relative h-9 w-9 rounded-full object-cover ring-2 ring-white"
              />
            ) : (
              <span className={`relative flex h-9 w-9 items-center justify-center rounded-full ${meta.badgeBg}`}>
                <Icon className="h-4.5 w-4.5" />
              </span>
            )}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className={`truncate text-xs font-bold ${meta.titleTone}`}>{item.title}</span>
              <span className="shrink-0 rounded bg-black/5 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                {meta.label}
              </span>
              {ctx.tickerBurstCount > 1 && (
                <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${meta.badgeBg}`}>
                  +{ctx.tickerBurstCount - 1}
                </span>
              )}
            </div>
            <p className={`mt-0.5 truncate text-xs ${meta.bodyTone}`}>{item.body}</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => ctx.dismissTicker()}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-black/5 hover:text-slate-700"
          aria-label="关闭通知"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <span
        className={`animate-wa-countdown pointer-events-none absolute bottom-0 left-0 right-0 h-[2.5px] opacity-75 ${meta.barColor}`}
      />
    </div>
  )
}

/**
 * Fullscreen variant kept for backwards compatibility; GlobalNotificationProvider with floatingMode="fullscreen-bottom-left" already renders it.
 */
export function FullscreenFloatingNotificationPill() {
  return null
}

/**
 * Interactive Notification Bell + Quick Permission Pill + Rich Popover in the top navigation bar.
 */
export function TopbarNotificationBell({
  badges,
}: {
  badges: { tasks: number; channels: number; mail: number }
}) {
  const ctx = useGlobalNotifications()
  const [open, setOpen] = useState(false)
  const [requesting, setRequesting] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onOutside = (event: PointerEvent) => {
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onOutside)
    document.addEventListener('keydown', onEscape)
    return () => {
      document.removeEventListener('pointerdown', onOutside)
      document.removeEventListener('keydown', onEscape)
    }
  }, [])

  if (!ctx) return null

  const extraFeedUnread = ctx.feed.filter(
    (it) => !it.read && it.kind !== 'channel' && it.kind !== 'task' && it.kind !== 'mail',
  ).length
  const totalUnread = badges.tasks + badges.channels + extraFeedUnread
  const showQuickEnablePill = ctx.permission === 'default' && !ctx.prefs.promptDismissed && !ctx.activeTicker

  const handleRequestPermission = async () => {
    setRequesting(true)
    try {
      await ctx.enableDesktopNotifications()
    } finally {
      setRequesting(false)
    }
  }

  return (
    <div ref={panelRef} className="relative flex items-center gap-1.5">
      {/* WhatsApp-style compact one-click OS notification enable pill (only on 2xl when idle, never crowding ticker) */}
      {showQuickEnablePill && (
        <div className="hidden items-center gap-1 rounded-lg border border-emerald-200/90 bg-emerald-50/80 pl-2 pr-1 text-[11px] font-medium text-emerald-800 2xl:inline-flex">
          <button
            type="button"
            disabled={requesting}
            onClick={() => void handleRequestPermission()}
            className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap hover:text-emerald-950 disabled:opacity-50"
            title="点击授权浏览器系统级桌面通知"
          >
            <BellRing className="h-3.5 w-3.5 text-emerald-600" />
            <span>{requesting ? '请求授权中…' : '开启桌面通知'}</span>
          </button>
          <button
            type="button"
            onClick={() => ctx.updatePrefs({ promptDismissed: true })}
            className="inline-flex h-5 w-5 items-center justify-center rounded text-emerald-600/70 hover:bg-emerald-100 hover:text-emerald-900"
            title="稍后提醒（随时可在通知铃铛内开启）"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Bell Button with live ringing animation */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition ${
          open
            ? 'border-[#2F567E]/40 bg-[#2F567E]/10 text-[#2F567E]'
            : 'border-slate-200/80 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
        }`}
        title="消息与系统通知中心"
        aria-label="消息与系统通知中心"
        aria-expanded={open}
      >
        <span key={ctx.bellRingKey} className={ctx.bellRingKey > 0 ? 'animate-wa-bell-ring inline-flex' : 'inline-flex'}>
          {ctx.prefs.soundEnabled ? <Bell className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5 text-slate-400" />}
        </span>
        {totalUnread > 0 ? (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white shadow-2xs tabular-nums">
            {totalUnread > 99 ? '99+' : totalUnread}
          </span>
        ) : ctx.permission === 'default' ? (
          <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-white" />
        ) : null}
      </button>

      {/* Rich Notification Center & OS Permission Popover */}
      {open && (
        <div className="absolute right-0 top-full z-[85] mt-1.5 w-[356px] max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-xl shadow-slate-900/12">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-slate-100 px-3.5 py-2.5">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-900">消息与系统通知</span>
              {ctx.unreadFeedCount > 0 && (
                <span className="rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-600 tabular-nums">
                  {ctx.unreadFeedCount} 未读
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {ctx.feed.length > 0 && (
                <button
                  type="button"
                  onClick={() => ctx.markAllFeedRead()}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                >
                  <CheckCheck className="h-3 w-3" />
                  全部已读
                </button>
              )}
            </div>
          </div>

          {/* OS Desktop Notification Permission Card */}
          <div className="border-b border-slate-100 bg-slate-50/70 p-3">
            {ctx.permission === 'default' && (
              <div className="rounded-lg border border-emerald-200/90 bg-emerald-50/80 p-2.5">
                <div className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white">
                    <BellRing className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-emerald-950">开启系统级桌面通知</p>
                    <p className="mt-0.5 text-[11px] leading-4 text-emerald-800/90">
                      授权后，即使切到其他标签页或最小化浏览器，收到频道、WhatsApp、邮件与审批也会像微信/WhatsApp 一样弹出系统提示。
                    </p>
                    <button
                      type="button"
                      disabled={requesting}
                      onClick={() => void handleRequestPermission()}
                      className="mt-2 inline-flex h-7 items-center gap-1.5 rounded-md bg-emerald-600 px-3 text-[11px] font-semibold text-white shadow-2xs transition hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <BellRing className="h-3 w-3" />
                      {requesting ? '请在浏览器弹窗中点击「允许」…' : '立即允许桌面通知'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {ctx.permission === 'granted' && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200/80 bg-white px-2.5 py-2">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" />
                  <div>
                    <p className="text-xs font-semibold text-slate-900">系统桌面通知已授权</p>
                    <p className="text-[10px] text-slate-400">后台消息将自动弹出操作系统通知</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => ctx.updatePrefs({ desktopEnabled: !ctx.prefs.desktopEnabled })}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition ${
                    ctx.prefs.desktopEnabled ? 'bg-emerald-600' : 'bg-slate-300'
                  }`}
                  aria-label="开关系统桌面通知"
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition ${
                      ctx.prefs.desktopEnabled ? 'translate-x-4.5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            )}

            {ctx.permission === 'denied' && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/90 p-2.5 text-[11px] text-amber-900">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <div>
                  <p className="font-semibold">浏览器已屏蔽桌面通知权限</p>
                  <p className="mt-0.5 leading-4 text-amber-800/90">
                    请点击浏览器地址栏左侧的锁/设置图标 → 将「通知」改为「允许」，刷新后即可收到系统级弹窗。
                  </p>
                </div>
              </div>
            )}

            {(ctx.permission === 'insecure' || ctx.permission === 'unsupported') && (
              <div className="flex items-start gap-2 rounded-lg border border-slate-200 bg-white p-2.5 text-[11px] text-slate-600">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                <div>
                  <p className="font-semibold text-slate-800">
                    {ctx.permission === 'insecure' ? '系统通知需要 HTTPS 或 localhost' : '当前浏览器不支持系统通知'}
                  </p>
                  <p className="mt-0.5 leading-4 text-slate-500">
                    使用 https://erp.yamatu.xyz:9321 或 localhost 访问即可启用操作系统级通知；站内顶部跳动提示与提示音仍可正常使用。
                  </p>
                </div>
              </div>
            )}

            {/* Quick Controls: Sound + Topbar Ticker + Test */}
            <div className="mt-2.5 grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const next = !ctx.prefs.soundEnabled
                  ctx.updatePrefs({ soundEnabled: next })
                  if (next) void ctx.previewSound('channel')
                }}
                className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border px-2 text-[11px] font-medium transition ${
                  ctx.prefs.soundEnabled
                    ? 'border-[#2F567E]/30 bg-white text-slate-800'
                    : 'border-slate-200 bg-slate-100 text-slate-400'
                }`}
              >
                {ctx.prefs.soundEnabled ? (
                  <Volume2 className="h-3.5 w-3.5 text-[#2F567E]" />
                ) : (
                  <VolumeX className="h-3.5 w-3.5" />
                )}
                提示音：{ctx.prefs.soundEnabled ? '开' : '静音'}
              </button>

              <button
                type="button"
                onClick={() => ctx.updatePrefs({ topbarTickerEnabled: !ctx.prefs.topbarTickerEnabled })}
                className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border px-2 text-[11px] font-medium transition ${
                  ctx.prefs.topbarTickerEnabled
                    ? 'border-[#2F567E]/30 bg-white text-slate-800'
                    : 'border-slate-200 bg-slate-100 text-slate-400'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 text-[#2F567E]" />
                顶部跳动：{ctx.prefs.topbarTickerEnabled ? '开' : '关'}
              </button>
            </div>

            <div className="mt-1.5 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void ctx.triggerTestNotification()}
                className="inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#2F567E]/25 bg-[#2F567E]/[0.06] px-2.5 text-[11px] font-semibold text-[#2F567E] transition hover:bg-[#2F567E]/[0.12]"
              >
                <BellRing className="h-3 w-3" />
                测试顶部跳动 + 提示音 + 系统通知
              </button>
            </div>
          </div>

          {/* Quick Module Unread Counters */}
          <div className="grid grid-cols-3 divide-x divide-slate-100 border-b border-slate-100 bg-white text-center text-[11px]">
            <Link
              href="/channels"
              onClick={() => setOpen(false)}
              className="flex flex-col items-center py-2 transition hover:bg-slate-50"
            >
              <span className="font-bold text-slate-900 tabular-nums">{badges.channels}</span>
              <span className="text-[10px] text-slate-500">频道未读</span>
            </Link>
            <Link
              href="/tasks"
              onClick={() => setOpen(false)}
              className="flex flex-col items-center py-2 transition hover:bg-slate-50"
            >
              <span className="font-bold text-slate-900 tabular-nums">{badges.tasks}</span>
              <span className="text-[10px] text-slate-500">待审批/任务</span>
            </Link>
            <Link
              href="/mail"
              onClick={() => setOpen(false)}
              className="flex flex-col items-center py-2 transition hover:bg-slate-50"
            >
              <span className="font-bold text-slate-900 tabular-nums">{badges.mail}</span>
              <span className="text-[10px] text-slate-500">未读邮件</span>
            </Link>
          </div>

          {/* Live Incoming Feed */}
          <div className="app-scroll max-h-64 overflow-y-auto divide-y divide-slate-100">
            {ctx.feed.length === 0 ? (
              <div className="px-4 py-7 text-center text-xs text-slate-400">
                暂无新到达的实时消息，点击上方按钮可立即测试效果
              </div>
            ) : (
              ctx.feed.map((item) => {
                const meta = kindMeta(item.kind)
                const Icon = meta.icon
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setOpen(false)
                      ctx.openNotification(item)
                    }}
                    className={`flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left transition hover:bg-slate-50 ${
                      !item.read ? 'bg-sky-50/40' : 'bg-white'
                    }`}
                  >
                    <span
                      className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${meta.badgeBg}`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-semibold text-slate-900">
                          {item.title}
                          {item.subtitle && (
                            <span className="ml-1 font-normal text-slate-400">· {item.subtitle}</span>
                          )}
                        </span>
                        <span className="shrink-0 text-[10px] text-slate-400 tabular-nums">
                          {formatRelativeTime(item.timestamp)}
                        </span>
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-slate-600">{item.body}</p>
                    </div>
                    {!item.read && <span className={`mt-2 h-2 w-2 shrink-0 rounded-full ${meta.dot}`} />}
                  </button>
                )
              })
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/60 px-3.5 py-2 text-[11px]">
            <Link
              href="/tasks"
              onClick={() => setOpen(false)}
              className="font-semibold text-[#2F567E] hover:underline"
            >
              进入完整任务与审批中心 →
            </Link>
            {ctx.feed.length > 0 && (
              <button
                type="button"
                onClick={() => ctx.clearFeed()}
                className="text-slate-400 hover:text-slate-700"
              >
                清空列表
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
