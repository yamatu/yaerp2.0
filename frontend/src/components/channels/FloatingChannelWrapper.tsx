'use client'

import dynamic from 'next/dynamic'
import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { ACT_AS_CHANGED_EVENT, AUTH_CLEARED_EVENT, isAuthenticated } from '@/lib/auth'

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

export default function FloatingChannelWrapper() {
  const pathname = usePathname() || '/'
  const [mounted, setMounted] = useState(false)
  const [open, setOpen] = useState(false)
  const [hasOpened, setHasOpened] = useState(false)
  const [minimized, setMinimized] = useState(false)
  const [requestedChannelId, setRequestedChannelId] = useState<number | null>(null)
  const prevPathnameRef = useRef(pathname)

  useEffect(() => {
    setMounted(true)
  }, [])

  useEffect(() => {
    if (open) setHasOpened(true)
  }, [open])

  useEffect(() => {
    const resetFloatingState = () => {
      setOpen(false)
      setHasOpened(false)
      setMinimized(false)
      setRequestedChannelId(null)
    }
    window.addEventListener(AUTH_CLEARED_EVENT, resetFloatingState)
    window.addEventListener(ACT_AS_CHANGED_EVENT, resetFloatingState)
    return () => {
      window.removeEventListener(AUTH_CLEARED_EVENT, resetFloatingState)
      window.removeEventListener(ACT_AS_CHANGED_EVENT, resetFloatingState)
    }
  }, [])

  // Global custom event listener so the topbar button or live notifications can open/toggle the floating chat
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
  if (!hasOpened && !open) return null

  return (
    <FloatingChannelWindow
      open={open}
      minimized={minimized}
      requestedChannelId={requestedChannelId}
      onClose={() => {
        setOpen(false)
        setMinimized(false)
      }}
      onMinimizedChange={setMinimized}
    />
  )
}
