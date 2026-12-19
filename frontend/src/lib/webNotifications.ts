'use client'

/**
 * Unified Web Notification Engine for YaERP 2.0:
 * - Synthesized WhatsApp-grade Web Audio chimes (auto-unlocks on first user gesture, zero external asset deps)
 * - Native browser OS-level Notification API (with permission flow, secure-context checks, click-to-focus/navigate)
 * - Cross-tab deduplication so multiple open tabs never double-ring or double-pop OS notifications
 * - Active conversation tracking (channels / WhatsApp) to suppress noisy alerts while staring at the same chat
 * - Tab title flashing & PWA taskbar App Badge synchronization
 */

export type NotificationKind = 'channel' | 'whatsapp' | 'mail' | 'task' | 'system'

export type DesktopPermissionState = NotificationPermission | 'unsupported' | 'insecure'

export interface WebNotificationPrefs {
  soundEnabled: boolean
  desktopEnabled: boolean
  topbarTickerEnabled: boolean
  promptDismissed: boolean
}

export interface IncomingWebNotification {
  id: string
  dedupeKey?: string
  kind: NotificationKind
  title: string
  subtitle?: string
  body: string
  href: string
  avatarUrl?: string
  senderInitial?: string
  timestamp: number
  tag?: string
  read?: boolean
}

export interface ActiveConversationContext {
  kind: 'channel' | 'whatsapp' | null
  id: string | number | null
}

const PREFS_KEY = 'yaerp:web-notifications:prefs:v1'
const DEDUPE_STORAGE_KEY = 'yaerp:web-notifications:dedupe:v1'
export const NOTIFICATION_PREFS_EVENT = 'yaerp:notification-prefs-changed'
export const NOTIFICATION_DISPATCH_EVENT = 'yaerp:notification-dispatch'

const DEFAULT_PREFS: WebNotificationPrefs = {
  soundEnabled: true,
  desktopEnabled: true,
  topbarTickerEnabled: true,
  promptDismissed: false,
}

let sharedAudioContext: AudioContext | null = null
let audioUnlocked = false
let unlockListenersInstalled = false
let lastSoundPlayedAt = 0
let activeConversation: ActiveConversationContext = { kind: null, id: null }
const localDedupeCache = new Map<string, number>()

function channelSoundKey(userId: number | null) {
  return userId ? `yaerp:channels:${userId}:sound-enabled` : null
}

export function getNotificationPrefs(userId?: number | null): WebNotificationPrefs {
  if (typeof window === 'undefined') return { ...DEFAULT_PREFS }
  try {
    const raw = window.localStorage.getItem(PREFS_KEY)
    const parsed = raw ? (JSON.parse(raw) as Partial<WebNotificationPrefs>) : {}
    // Respect legacy per-user channel sound flag when unified prefs haven't overridden it yet.
    let soundEnabled = typeof parsed.soundEnabled === 'boolean' ? parsed.soundEnabled : DEFAULT_PREFS.soundEnabled
    if (typeof parsed.soundEnabled !== 'boolean' && userId) {
      const legacyKey = channelSoundKey(userId)
      if (legacyKey && window.localStorage.getItem(legacyKey) === 'false') {
        soundEnabled = false
      }
    }
    return {
      soundEnabled,
      desktopEnabled: typeof parsed.desktopEnabled === 'boolean' ? parsed.desktopEnabled : DEFAULT_PREFS.desktopEnabled,
      topbarTickerEnabled:
        typeof parsed.topbarTickerEnabled === 'boolean'
          ? parsed.topbarTickerEnabled
          : DEFAULT_PREFS.topbarTickerEnabled,
      promptDismissed: Boolean(parsed.promptDismissed),
    }
  } catch {
    return { ...DEFAULT_PREFS }
  }
}

export function saveNotificationPrefs(
  patch: Partial<WebNotificationPrefs>,
  userId?: number | null,
): WebNotificationPrefs {
  const next: WebNotificationPrefs = { ...getNotificationPrefs(userId), ...patch }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(next))
      if (typeof patch.soundEnabled === 'boolean' && userId) {
        const legacyKey = channelSoundKey(userId)
        if (legacyKey) {
          window.localStorage.setItem(legacyKey, next.soundEnabled ? 'true' : 'false')
        }
      }
    } catch {
      // ignore storage quota errors
    }
    window.dispatchEvent(new CustomEvent<WebNotificationPrefs>(NOTIFICATION_PREFS_EVENT, { detail: next }))
  }
  return next
}

export function subscribeNotificationPrefs(listener: (prefs: WebNotificationPrefs) => void) {
  if (typeof window === 'undefined') return () => undefined
  const onCustom = (event: Event) => {
    const detail = (event as CustomEvent<WebNotificationPrefs>).detail
    listener(detail || getNotificationPrefs())
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === PREFS_KEY) listener(getNotificationPrefs())
  }
  window.addEventListener(NOTIFICATION_PREFS_EVENT, onCustom)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(NOTIFICATION_PREFS_EVENT, onCustom)
    window.removeEventListener('storage', onStorage)
  }
}

export function setActiveConversationContext(ctx: ActiveConversationContext) {
  activeConversation = ctx
}

export function getActiveConversationContext(): ActiveConversationContext {
  return activeConversation
}

export function isViewingConversation(kind: 'channel' | 'whatsapp', id: string | number | null | undefined): boolean {
  if (typeof document === 'undefined' || document.hidden || !document.hasFocus()) return false
  if (!id || activeConversation.kind !== kind || activeConversation.id === null) return false
  return String(activeConversation.id) === String(id)
}

export function getDesktopPermissionState(): DesktopPermissionState {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported'
  if (window.isSecureContext === false) return 'insecure'
  return window.Notification.permission
}

export async function requestDesktopPermission(): Promise<DesktopPermissionState> {
  const state = getDesktopPermissionState()
  if (state === 'unsupported' || state === 'insecure') return state
  try {
    const result = await window.Notification.requestPermission()
    if (result === 'granted') {
      saveNotificationPrefs({ desktopEnabled: true, promptDismissed: true })
    }
    return result
  } catch {
    return getDesktopPermissionState()
  }
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const AudioContextClass =
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioContextClass) return null
  if (!sharedAudioContext || sharedAudioContext.state === 'closed') {
    sharedAudioContext = new AudioContextClass()
  }
  return sharedAudioContext
}

/**
 * Unlocks Web Audio on the user's first pointer/key interaction so incoming
 * WebSocket messages can play sounds reliably without browser autoplay blocks.
 */
export function installNotificationAudioUnlock() {
  if (typeof window === 'undefined' || unlockListenersInstalled) return
  unlockListenersInstalled = true
  const unlock = () => {
    const ctx = getAudioContext()
    if (!ctx) return
    if (ctx.state === 'suspended') {
      void ctx
        .resume()
        .then(() => {
          audioUnlocked = true
        })
        .catch(() => undefined)
    } else if (ctx.state === 'running') {
      audioUnlocked = true
    }
    if (audioUnlocked) {
      window.removeEventListener('pointerdown', unlock, true)
      window.removeEventListener('keydown', unlock, true)
      window.removeEventListener('touchstart', unlock, true)
    }
  }
  window.addEventListener('pointerdown', unlock, { capture: true, passive: true })
  window.addEventListener('keydown', unlock, { capture: true, passive: true })
  window.addEventListener('touchstart', unlock, { capture: true, passive: true })
}

interface ToneNote {
  freq: number
  start: number
  duration: number
  gain: number
  type: OscillatorType
}

const CHIME_PROFILES: Record<NotificationKind, ToneNote[]> = {
  // WhatsApp-inspired crisp rising pop-chime (B5 -> E6 with warm harmonic)
  whatsapp: [
    { freq: 880, start: 0, duration: 0.11, gain: 0.12, type: 'sine' },
    { freq: 1318.5, start: 0.085, duration: 0.2, gain: 0.14, type: 'sine' },
    { freq: 1760, start: 0.09, duration: 0.16, gain: 0.04, type: 'triangle' },
  ],
  // Team channel crisp dual-tone chime (G5 -> D6)
  channel: [
    { freq: 783.99, start: 0, duration: 0.11, gain: 0.11, type: 'sine' },
    { freq: 1174.66, start: 0.09, duration: 0.22, gain: 0.13, type: 'sine' },
    { freq: 1567.98, start: 0.095, duration: 0.15, gain: 0.035, type: 'triangle' },
  ],
  // Mail warm 3-note marimba triad (E5 -> G#5 -> B5)
  mail: [
    { freq: 659.25, start: 0, duration: 0.13, gain: 0.09, type: 'triangle' },
    { freq: 830.61, start: 0.09, duration: 0.14, gain: 0.1, type: 'triangle' },
    { freq: 987.77, start: 0.18, duration: 0.24, gain: 0.11, type: 'sine' },
  ],
  // Task / Order / Approval soft ascending bell (C6 -> G6)
  task: [
    { freq: 1046.5, start: 0, duration: 0.13, gain: 0.1, type: 'sine' },
    { freq: 1567.98, start: 0.1, duration: 0.25, gain: 0.11, type: 'sine' },
  ],
  system: [
    { freq: 740, start: 0, duration: 0.1, gain: 0.1, type: 'sine' },
    { freq: 1108.73, start: 0.08, duration: 0.2, gain: 0.11, type: 'sine' },
  ],
}

export async function playNotificationSound(
  kind: NotificationKind = 'channel',
  options: { force?: boolean; userId?: number | null } = {},
): Promise<boolean> {
  if (typeof window === 'undefined') return false
  if (!options.force) {
    const prefs = getNotificationPrefs(options.userId)
    if (!prefs.soundEnabled) return false
    const nowMs = Date.now()
    if (nowMs - lastSoundPlayedAt < 650) return false
  }
  const ctx = getAudioContext()
  if (!ctx) return false
  if (ctx.state === 'suspended') {
    try {
      await ctx.resume()
      audioUnlocked = true
    } catch {
      return false
    }
  }
  lastSoundPlayedAt = Date.now()
  const now = ctx.currentTime + 0.01
  const notes = CHIME_PROFILES[kind] || CHIME_PROFILES.channel
  for (const note of notes) {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = note.type
    osc.frequency.setValueAtTime(note.freq, now + note.start)
    gain.gain.setValueAtTime(0.0001, now + note.start)
    gain.gain.exponentialRampToValueAtTime(note.gain, now + note.start + 0.016)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.duration)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(now + note.start)
    osc.stop(now + note.start + note.duration + 0.02)
  }
  return true
}

/**
 * Claims a dedupe key across browser tabs via localStorage so only 1 tab plays
 * audio and triggers an OS notification for the same realtime event.
 */
export function claimNotificationAcrossTabs(dedupeKey?: string, windowMs = 4500): boolean {
  if (!dedupeKey) return true
  const now = Date.now()
  const localTs = localDedupeCache.get(dedupeKey)
  if (localTs && now - localTs < windowMs) return false
  localDedupeCache.set(dedupeKey, now)
  if (localDedupeCache.size > 120) {
    for (const [k, ts] of localDedupeCache.entries()) {
      if (now - ts > 30000) localDedupeCache.delete(k)
    }
  }
  if (typeof window === 'undefined') return true
  try {
    const raw = window.localStorage.getItem(DEDUPE_STORAGE_KEY)
    const map: Record<string, number> = raw ? (JSON.parse(raw) as Record<string, number>) : {}
    if (map[dedupeKey] && now - map[dedupeKey] < windowMs) {
      return false
    }
    const pruned: Record<string, number> = {}
    for (const [k, ts] of Object.entries(map)) {
      if (now - ts < 30000) pruned[k] = ts
    }
    pruned[dedupeKey] = now
    window.localStorage.setItem(DEDUPE_STORAGE_KEY, JSON.stringify(pruned))
  } catch {
    // ignore storage failure
  }
  return true
}

export function showDesktopNotification(
  item: IncomingWebNotification,
  options: { force?: boolean; onClick?: () => void; userId?: number | null } = {},
): boolean {
  if (typeof window === 'undefined') return false
  const perm = getDesktopPermissionState()
  if (perm !== 'granted') return false
  if (!options.force) {
    const prefs = getNotificationPrefs(options.userId)
    if (!prefs.desktopEnabled) return false
  }
  try {
    const displayTitle = item.subtitle ? `${item.title} · ${item.subtitle}` : item.title
    const n = new window.Notification(displayTitle, {
      body: item.body || '您有一条新消息，点击查看详情',
      icon: item.avatarUrl || '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: item.tag || `yaerp-${item.kind}-${item.id}`,
      silent: false,
    })
    n.onclick = () => {
      try {
        window.focus()
      } catch {
        // ignore focus restriction
      }
      n.close()
      if (options.onClick) {
        options.onClick()
      } else if (item.href && item.href.startsWith('/') && !item.href.startsWith('//')) {
        window.location.assign(item.href)
      }
    }
    window.setTimeout(() => {
      try {
        n.close()
      } catch {
        // ignore
      }
    }, 8000)
    return true
  } catch {
    return false
  }
}

export function syncAppBadge(totalUnread: number) {
  if (typeof navigator === 'undefined') return
  const nav = navigator as Navigator & {
    setAppBadge?: (count?: number) => Promise<void>
    clearAppBadge?: () => Promise<void>
  }
  if (totalUnread > 0 && typeof nav.setAppBadge === 'function') {
    void nav.setAppBadge(Math.min(999, totalUnread)).catch(() => undefined)
  } else if (totalUnread <= 0 && typeof nav.clearAppBadge === 'function') {
    void nav.clearAppBadge().catch(() => undefined)
  }
}

/**
 * Helper to dispatch a synthetic/in-app notification directly to the topbar
 * ticker + sound + OS notification (used for test button and mail unread deltas).
 */
export function dispatchWebNotification(item: IncomingWebNotification, options?: { force?: boolean }) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(
    new CustomEvent<{ item: IncomingWebNotification; force?: boolean }>(NOTIFICATION_DISPATCH_EVENT, {
      detail: { item, force: options?.force },
    }),
  )
}
