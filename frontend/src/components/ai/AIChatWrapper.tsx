'use client'

import { useEffect, useState } from 'react'
import AIChatFAB from '@/components/ai/AIChatFAB'
import AIChatPanel from '@/components/ai/AIChatPanel'
import { isAuthenticated, getStoredUser } from '@/lib/auth'
import { isBooleanPreference, useUserPreference } from '@/hooks/useUserPreference'

export default function AIChatWrapper() {
  const userId = getStoredUser()?.id
  const [chatOpen, setChatOpen, chatPreferenceReady] = useUserPreference(
    userId,
    'ai.chat-open',
    false,
    isBooleanPreference
  )
  const [hidden, setHidden] = useState(false)
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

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
    window.addEventListener('yaerp:ai-compose', openComposer)
    return () => window.removeEventListener('yaerp:ai-compose', openComposer)
  }, [setChatOpen])

  // Let page-level floating widgets (e.g. the spreadsheet tool stack) react to
  // the panel so they never fight for the same corner of the screen.
  useEffect(() => {
    document.body.classList.toggle('ai-panel-open', chatOpen)
    return () => document.body.classList.remove('ai-panel-open')
  }, [chatOpen])

  if (!mounted || !chatPreferenceReady) return null
  if (!isAuthenticated()) return null
  if (hidden && !chatOpen) return null

  return (
    <>
      <AIChatFAB
        onClick={() => setChatOpen((v) => !v)}
        onContextDrop={() => setChatOpen(true)}
        isOpen={chatOpen}
      />
      <AIChatPanel open={chatOpen} onClose={() => setChatOpen(false)} />
    </>
  )
}
