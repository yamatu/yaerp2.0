'use client'

import dynamic from 'next/dynamic'
import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { MessageSquare } from 'lucide-react'
import api from '@/lib/api'
import { ACT_AS_CHANGED_EVENT, AUTH_CLEARED_EVENT, isAuthenticated } from '@/lib/auth'
import { wsClient } from '@/lib/ws'
import { useFloatingDrag, type FloatingDragPosition } from '@/hooks/useFloatingDrag'

const FloatingChannelWindow = dynamic(() => import('./FloatingChannelWindow'), { ssr: false })

export const OPEN_FLOATING_CHANNEL_EVENT = 'yaerp:open-floating-channel'

export interface OpenFloatingChannelDetail {
  channelId?: number | null
  toggle?: boolean
}

export function openFloatingChannelWindow(detail?: OpenFloatingChannelDetail) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<OpenFloatingChannelDetail>(OPEN_FLOATING_CHANNEL_EVENT, { detail }))
}

const FAB_POS_KEY = 'yaerp:channel-fab-position'

function readFabPosition(): FloatingDragPosition | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(FAB_POS_KEY) || 'null') as Partial<FloatingDragPosition> | null
    if (typeof parsed?.x === 'number' && typeof parsed?.y === 'number') {
      return { x: parsed.x, y: parsed.y }
    }
  } catch {
    // ignore
  }
  return null
}

export default function FloatingChannelWrapper() {
  const pathname = usePathname() || '/'
  const [mounted, setMounted] = useState(false)
  const [open, setOpen] = useState(false)
  const [hasOpened, setHasOpened] = useState(false)
  const [minimized, setMinimized] = useState(false)
  const [requestedChannelId, setRequestedChannelId] = useState<number | null>(null)
  const [unreadCount, setUnreadCount] = useState(0)
  const [fabHidden, setFabHidden] = useState(false)

  const buttonRef = useRef<HTMLButtonElement>(null)
  const wasDraggingRef = useRef(false)
  const prevPathnameRef = useRef(pathname)
  const drag = useFloatingDrag({ elementRef: buttonRef, ignoreInteractive: false })
  const { moveTo, position, reset, dragging } = drag

  useEffect(() => {
    setMounted(true)
  }, [])

  useEffect(() => {
    if (open) setHasOpened(true)
  }, [open])

  // Hide FAB when full-screen modals set body.fab-hidden
  useEffect(() => {
    if (!mounted) return
    const sync = () => setFabHidden(document.body.classList.contains('fab-hidden'))
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [mounted])

  // Restore saved desktop FAB position
  useEffect(() => {
    if (!mounted) return
    const syncBreakpoint = () => {
      if (window.innerWidth < 768) {
        reset()
        return
      }
      const saved = readFabPosition()
      if (
        saved &&
        saved.x >= 0 &&
        saved.x <= window.innerWidth - 40 &&
        saved.y >= 0 &&
        saved.y <= window.innerHeight - 40
      ) {
        moveTo(saved.x, saved.y)
      } else {
        reset()
      }
    }
    syncBreakpoint()
    const mq = window.matchMedia('(min-width: 768px)')
    mq.addEventListener('change', syncBreakpoint)
    return () => mq.removeEventListener('change', syncBreakpoint)
  }, [mounted, moveTo, reset])

  useEffect(() => {
    if (dragging) {
      wasDraggingRef.current = true
      return
    }
    if (wasDraggingRef.current && position && window.innerWidth >= 768) {
      wasDraggingRef.current = false
      try {
        window.localStorage.setItem(FAB_POS_KEY, JSON.stringify(position))
      } catch {
        // ignore
      }
    } else {
      wasDraggingRef.current = false
    }
  }, [dragging, position])

  const loadUnreadSummary = useCallback(async () => {
    if (!isAuthenticated()) return
    try {
      const res = await api.get<{ total_unread?: number }>('/channels/unread-summary')
      if (res.code === 0 && res.data) {
        setUnreadCount(Number(res.data.total_unread || 0))
      }
    } catch {
      // ignore transient error
    }
  }, [])

  useEffect(() => {
    const resetFloatingState = () => {
      setOpen(false)
      setHasOpened(false)
      setMinimized(false)
      setRequestedChannelId(null)
      setUnreadCount(0)
    }
    window.addEventListener(AUTH_CLEARED_EVENT, resetFloatingState)
    window.addEventListener(ACT_AS_CHANGED_EVENT, resetFloatingState)
    return () => {
      window.removeEventListener(AUTH_CLEARED_EVENT, resetFloatingState)
      window.removeEventListener(ACT_AS_CHANGED_EVENT, resetFloatingState)
    }
  }, [])

  useEffect(() => {
    if (!mounted || !isAuthenticated() || pathname === '/login') return
    void loadUnreadSummary()
    const offMsg = wsClient.on('channel_message', () => {
      if (!open) void loadUnreadSummary()
    })
    const offRead = wsClient.on('channel_read', () => {
      if (!open) void loadUnreadSummary()
    })
    const onRefresh = () => void loadUnreadSummary()
    window.addEventListener('yaerp:refresh-shell-badges', onRefresh)
    return () => {
      offMsg()
      offRead()
      window.removeEventListener('yaerp:refresh-shell-badges', onRefresh)
    }
  }, [mounted, pathname, open, loadUnreadSummary])

  // Global custom event listener so any page or topbar button can open/toggle the floating chat
  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<OpenFloatingChannelDetail>).detail
      if (detail?.channelId) {
        setRequestedChannelId(detail.channelId)
        setOpen(true)
        setMinimized(false)
        return
      }
      if (detail?.toggle) {
        setOpen((prevOpen) => {
          if (!prevOpen) {
            setMinimized(false)
            return true
          }
          if (minimized) {
            setMinimized(false)
            return true
          }
          return false
        })
        return
      }
      setOpen(true)
      setMinimized(false)
    }
    window.addEventListener(OPEN_FLOATING_CHANNEL_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_FLOATING_CHANNEL_EVENT, onOpen)
  }, [minimized])

  // Auto-hide the floating window only when navigating INTO the full /channels page
  useEffect(() => {
    const prev = prevPathnameRef.current
    prevPathnameRef.current = pathname
    if (!prev.startsWith('/channels') && pathname.startsWith('/channels') && open) {
      setOpen(false)
      setMinimized(false)
    }
  }, [pathname, open])

  if (!mounted || !isAuthenticated() || pathname === '/login') return null

  const hideFab = fabHidden || open || pathname.startsWith('/channels')

  return (
    <>
      {!hideFab && (
        <button
          ref={buttonRef}
          type="button"
          {...drag.handleProps}
          style={drag.style}
          onClick={() => {
            setOpen(true)
            setMinimized(false)
          }}
          className={`fixed bottom-[calc(var(--sheet-tabbar-offset)+4.25rem)] right-5 z-[60] hidden h-10 touch-none select-none items-center justify-center gap-2 rounded-full border border-slate-200/90 bg-white/95 px-3.5 text-slate-700 shadow-md shadow-slate-900/10 backdrop-blur-xs hover:border-[#2F567E]/40 hover:bg-slate-50 hover:text-[#2F567E] md:flex print:hidden ${
            drag.dragging ? 'cursor-grabbing' : 'cursor-grab transition-all active:scale-95'
          }`}
          aria-label="打开团队频道悬浮窗"
          title="团队频道悬浮聊天窗：点击打开并浮在任意页面上层，按住可拖动位置"
        >
          <span className="relative flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#2F567E]/10 text-[#2F567E]">
            <MessageSquare className="h-3.5 w-3.5" />
            {unreadCount > 0 && (
              <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold leading-none text-white ring-1 ring-white">
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )}
          </span>
          <span className="whitespace-nowrap text-xs font-semibold leading-none text-slate-700">
            团队频道
          </span>
        </button>
      )}

      {(hasOpened || open) && (
        <FloatingChannelWindow
          open={open}
          minimized={minimized}
          requestedChannelId={requestedChannelId}
          onClose={() => {
            setOpen(false)
            setMinimized(false)
          }}
          onMinimizedChange={setMinimized}
          onTotalUnreadChange={setUnreadCount}
        />
      )}
    </>
  )
}
