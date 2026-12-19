'use client'

import dynamic from 'next/dynamic'
import { useEffect, useState } from 'react'
import AIChatFAB from '@/components/ai/AIChatFAB'
import { isAuthenticated, getStoredUser } from '@/lib/auth'
import { isBooleanPreference, useUserPreference } from '@/hooks/useUserPreference'

const AIChatPanel = dynamic(() => import('@/components/ai/AIChatPanel'), { ssr: false })

export default function AIChatWrapper() {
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
      {(hasOpened || chatOpen) && (
        <AIChatPanel open={chatOpen} onClose={() => setChatOpen(false)} />
      )}
    </>
  )
}
