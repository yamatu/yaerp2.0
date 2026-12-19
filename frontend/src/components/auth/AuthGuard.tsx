'use client'

import { ShieldCheck } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  ACT_AS_CHANGED_EVENT,
  clearActAsUser,
  clearTokens,
  fetchCurrentUser,
  getActAsUserId,
  getRefreshToken,
  getStoredUser,
  hasRole,
  isAuthenticated,
  isRealAdmin,
} from '@/lib/auth'
import type { AuthUser } from '@/types'

interface AuthGuardProps {
  children: React.ReactNode
  requireRole?: string
}

export function AuthGuard({ children, requireRole }: AuthGuardProps) {
  const router = useRouter()
  const [checked, setChecked] = useState(false)
  const verifySeqRef = useRef(0)

  useEffect(() => {
    let mounted = true

    async function verify() {
      const seq = ++verifySeqRef.current
      const hasValidAccess = isAuthenticated()
      const hasRefresh = Boolean(getRefreshToken())
      if (!hasValidAccess && !hasRefresh) {
        clearTokens()
        if (mounted) setChecked(false)
        router.replace('/login')
        return
      }

      // If access token expired while refresh token is still present, force
      // fetchCurrentUser() so api.ts silently refreshes the session instead of
      // prematurely destroying tokens and kicking the user to /login.
      let user: AuthUser | null = hasValidAccess ? getStoredUser() : null

      if (!user) {
        try {
          user = await fetchCurrentUser()
        } catch {
          user = null
        }
        if (!mounted || seq !== verifySeqRef.current) return
        // If impersonation failed (403 revoked delegation or disabled target),
        // fall back cleanly to own account instead of logging the user out.
        if (!user && getActAsUserId()) {
          clearActAsUser()
          try {
            user = await fetchCurrentUser()
          } catch {
            user = null
          }
        }
      }

      if (!mounted || seq !== verifySeqRef.current) return

      if (!user) {
        clearTokens()
        setChecked(false)
        router.replace('/login')
        return
      }

      if (requireRole && (requireRole === 'admin' ? !isRealAdmin(user) : !hasRole(user, requireRole))) {
        setChecked(false)
        router.replace('/')
        return
      }

      setChecked(true)
    }

    void verify()
    const handleActAsChange = () => {
      void verify()
    }
    window.addEventListener(ACT_AS_CHANGED_EVENT, handleActAsChange)

    return () => {
      mounted = false
      window.removeEventListener(ACT_AS_CHANGED_EVENT, handleActAsChange)
    }
  }, [requireRole, router])

  if (!checked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8F9FB] px-6">
        <div className="w-full max-w-xs rounded-2xl border border-slate-200/80 bg-white px-7 py-8 text-center shadow-sm">
          <div className="mx-auto mb-3.5 flex h-11 w-11 items-center justify-center rounded-xl bg-slate-900 text-white">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div className="text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-400">
            YaERP Workspace
          </div>
          <div className="mt-1 text-sm font-semibold text-slate-900">正在验证会话安全...</div>
        </div>
      </div>
    )
  }

  return <>{children}</>
}
