'use client'

import { RefreshCw, ShieldCheck } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  ACT_AS_CHANGED_EVENT,
  type ActAsChangedEventDetail,
  clearActAsUser,
  clearTokens,
  fetchCurrentUserDetailed,
  getActAsUserId,
  getRefreshToken,
  getStoredUser,
  hasRole,
  isActAsNavigationPending,
  isAuthenticated,
  isRealAdmin,
  isStoredUserConsistentWithActAs,
} from '@/lib/auth'
import type { AuthUser } from '@/types'

interface AuthGuardProps {
  children: React.ReactNode
  requireRole?: string
}

export function AuthGuard({ children, requireRole }: AuthGuardProps) {
  const router = useRouter()
  const [checked, setChecked] = useState(false)
  const [transientError, setTransientError] = useState<string | null>(null)
  const [retryNonce, setRetryNonce] = useState(0)
  const verifySeqRef = useRef(0)
  const unloadingRef = useRef(false)

  useEffect(() => {
    let mounted = true
    unloadingRef.current = false

    const markUnloading = () => {
      unloadingRef.current = true
    }
    const clearUnloading = () => {
      unloadingRef.current = false
    }
    window.addEventListener('beforeunload', markUnloading)
    window.addEventListener('pagehide', markUnloading)
    window.addEventListener('pageshow', clearUnloading)

    async function verify() {
      if (unloadingRef.current || isActAsNavigationPending()) return
      const seq = ++verifySeqRef.current
      if (mounted) setTransientError(null)

      const hasValidAccess = isAuthenticated()
      const hasRefresh = Boolean(getRefreshToken())
      if (!hasValidAccess && !hasRefresh) {
        clearTokens()
        if (mounted) setChecked(false)
        router.replace('/login')
        return
      }

      const actAsId = getActAsUserId()
      const storedUser = getStoredUser()

      // If access token expired while refresh token is still present, or if the
      // cached current_user does not match the active act-as identity, force a
      // live /auth/me check instead of trusting stale localStorage data.
      let user: AuthUser | null =
        hasValidAccess && isStoredUserConsistentWithActAs(storedUser, actAsId)
          ? storedUser
          : null

      if (!user) {
        const result = await fetchCurrentUserDetailed()
        if (!mounted || seq !== verifySeqRef.current || unloadingRef.current || isActAsNavigationPending()) {
          return
        }

        if (result.user) {
          user = result.user
        } else if (actAsId && (result.code === 403 || result.code === 400)) {
          // ONLY fall back out of impersonation when the server explicitly
          // rejects the X-Act-As-User-Id header (403 revoked delegation /
          // disabled target, or 400 invalid header). NEVER clear act-as on
          // unload aborts, network hiccups, 429 rate limits, or 5xx errors!
          const fallback = await fetchCurrentUserDetailed({ skipCache: true, actAsUserId: null })
          if (!mounted || seq !== verifySeqRef.current || unloadingRef.current || isActAsNavigationPending()) {
            return
          }
          if (fallback.user) {
            clearActAsUser({ nextUser: fallback.user, silent: false })
            user = fallback.user
          } else if (fallback.code === 401) {
            clearTokens()
            setChecked(false)
            router.replace('/login')
            return
          } else {
            clearActAsUser({ silent: false })
            setTransientError(fallback.message || '网络波动，暂时无法验证登录状态')
            return
          }
        } else if (result.code === 401) {
          clearTokens()
          setChecked(false)
          router.replace('/login')
          return
        } else {
          // Transient error (abort, offline, 429, 5xx): never destroy tokens or
          // impersonation state. Fall back to matching cached user if present,
          // otherwise let the user retry cleanly.
          if (storedUser && isStoredUserConsistentWithActAs(storedUser, actAsId)) {
            user = storedUser
          } else {
            setTransientError(result.message || '网络波动或服务繁忙，请稍候重试')
            return
          }
        }
      }

      if (!mounted || seq !== verifySeqRef.current || unloadingRef.current || isActAsNavigationPending()) {
        return
      }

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
    const handleActAsChange = (event: Event) => {
      const detail = (event as CustomEvent<ActAsChangedEventDetail>).detail
      if (detail?.reloading || unloadingRef.current || isActAsNavigationPending()) {
        return
      }
      void verify()
    }
    window.addEventListener(ACT_AS_CHANGED_EVENT, handleActAsChange)

    return () => {
      mounted = false
      window.removeEventListener('beforeunload', markUnloading)
      window.removeEventListener('pagehide', markUnloading)
      window.removeEventListener('pageshow', clearUnloading)
      window.removeEventListener(ACT_AS_CHANGED_EVENT, handleActAsChange)
    }
  }, [requireRole, router, retryNonce])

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
          {transientError ? (
            <>
              <div className="mt-1.5 text-sm font-semibold text-slate-900">会话校验暂时中断</div>
              <div className="mt-1 text-xs text-slate-500">{transientError}</div>
              <button
                type="button"
                onClick={() => setRetryNonce((n) => n + 1)}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#254566]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                重新连接
              </button>
            </>
          ) : (
            <div className="mt-1 text-sm font-semibold text-slate-900">正在验证会话安全...</div>
          )}
        </div>
      </div>
    )
  }

  return <>{children}</>
}
