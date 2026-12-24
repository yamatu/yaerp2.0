'use client'

import dynamic from 'next/dynamic'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import AIChatFAB from '@/components/ai/AIChatFAB'
import { isAppTopBarHidden } from '@/components/nav/AppShellNav'
import { isAuthenticated, getStoredUser } from '@/lib/auth'
import { isBooleanPreference, useUserPreference } from '@/hooks/useUserPreference'

const AIChatPanel = dynamic(() => import('@/components/ai/AIChatPanel'), { ssr: false })

export default function AIChatWrapper() {
  const pathname = usePathname() || '/'
  const userId = getStoredUser()?.id
  const [chatOpen, setChatOpen, chatPreferenceReady] = useUserPreference(
    userId,
    'ai.chat-open',
    false,
    isBooleanPreference
  )
  const [hasOpened, setHasOpened] = useState(false)
  const [hidden, setHidden] = useState(false)
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

  useEffect(() => {
    if (chatOpen) setHasOpened(true)
  }, [chatOpen])

  // Listen for panels/modals opening in the editor that should hide the FAB
  useEffect(() => {
    if (!mounted) return
    const syncHidden = () => {
      setHidden(document.body.classList.contains('fab-hidden'))
    }
    syncHidden()
    const observer = new MutationObserver(syncHidden)
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [mounted])

  useEffect(() => {
    const openComposer = () => setChatOpen(true)
    const togglePanel = () => setChatOpen((v) => !v)
    window.addEventListener('yaerp:ai-compose', openComposer)
    window.addEventListener('yaerp:toggle-ai-panel', togglePanel)
    return () => {
      window.removeEventListener('yaerp:ai-compose', openComposer)
      window.removeEventListener('yaerp:toggle-ai-panel', togglePanel)
    }
  }, [setChatOpen])

  // Let page-level floating widgets (e.g. the spreadsheet tool stack) and the
  // topbar AI trigger react to the panel state.
  useEffect(() => {
    document.body.classList.toggle('ai-panel-open', chatOpen)
    return () => document.body.classList.remove('ai-panel-open')
  }, [chatOpen])

  if (!mounted || !chatPreferenceReady) return null
  if (!isAuthenticated() || pathname === '/login') return null

  // On normal AppShell routes, desktop uses the topbar AI button and mobile
  // uses header/menu entry points so a bottom-right FAB never obscures tables,
  // cards or photo grids. Keep the floating FAB only on fullscreen tools
  // (e.g. spreadsheets) where the topbar is hidden.
  const showFloatingFab = isAppTopBarHidden(pathname) && !(hidden && !chatOpen)

  return (
    <>
      {showFloatingFab && (
        <AIChatFAB
          onClick={() => setChatOpen((v) => !v)}
          onContextDrop={() => setChatOpen(true)}
          isOpen={chatOpen}
        />
      )}
      {(hasOpened || chatOpen) && (
        <AIChatPanel open={chatOpen} onClose={() => setChatOpen(false)} />
      )}
    </>
  )
}
