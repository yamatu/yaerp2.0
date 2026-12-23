import type { AuthUser, ImpersonationTarget, TokenResponse } from '@/types'
import api from './api'
import { clearSensitiveBrowserStorage } from './storageCleanup'
export { clearSensitiveBrowserStorage } from './storageCleanup'

const CURRENT_USER_KEY = 'current_user'
const ACT_AS_USER_KEY = 'yaerp:act_as_user'
export const ACT_AS_CHANGED_EVENT = 'yaerp:act-as-changed'
export const AUTH_CLEARED_EVENT = 'yaerp:auth-cleared'

export interface ActAsChangedEventDetail {
  target: ImpersonationTarget | null
  reloading?: boolean
}

export interface FetchCurrentUserResult {
  user: AuthUser | null
  code: number
  message?: string
  networkError?: boolean
  aborted?: boolean
}

let actAsNavigationPending = false

export function isActAsNavigationPending(): boolean {
  return actAsNavigationPending
}

export function resetActAsNavigationPendingForTest() {
  actAsNavigationPending = false
}

interface TokenClaims {
  user_id: number
  username: string
  exp: number
  iat?: number
}

export function saveTokens(tokens: TokenResponse) {
  localStorage.setItem('access_token', tokens.access_token)
  localStorage.setItem('refresh_token', tokens.refresh_token)
  // A fresh login always starts in the user's own identity instead of
  // inheriting a stale impersonation target from an earlier session.
  localStorage.removeItem(ACT_AS_USER_KEY)
  localStorage.removeItem(CURRENT_USER_KEY)
}

export function saveCurrentUser(user: AuthUser) {
  localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(user))
}

export function getAccessToken(): string | null {
  if (typeof window === 'undefined') return null
  return localStorage.getItem('access_token')
}

export function getRefreshToken(): string | null {
  if (typeof window === 'undefined') return null
  return localStorage.getItem('refresh_token')
}

export function getStoredUser(): AuthUser | null {
  if (typeof window === 'undefined') return null

  const raw = localStorage.getItem(CURRENT_USER_KEY)
  if (!raw) return null

  try {
    return JSON.parse(raw) as AuthUser
  } catch {
    localStorage.removeItem(CURRENT_USER_KEY)
    return null
  }
}

export function getActAsUser(): ImpersonationTarget | null {
  if (typeof window === 'undefined') return null
  const raw = localStorage.getItem(ACT_AS_USER_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as ImpersonationTarget
    if (parsed && typeof parsed.id === 'number' && parsed.id > 0) {
      return parsed
    }
    return null
  } catch {
    localStorage.removeItem(ACT_AS_USER_KEY)
    return null
  }
}

export function getActAsUserId(): number | null {
  return getActAsUser()?.id ?? null
}

export function isStoredUserConsistentWithActAs(
  user: AuthUser | null,
  actAsId: number | null = getActAsUserId(),
): boolean {
  if (!user) return false
  if (actAsId && actAsId > 0) {
    return user.id === actAsId && user.impersonating === true
  }
  return !user.impersonating
}

export function setActAsUser(
  target: ImpersonationTarget | null,
  options?: { nextUser?: AuthUser | null; reloading?: boolean; silent?: boolean },
) {
  if (typeof window === 'undefined') return
  const prevId = getActAsUserId()
  const nextId = target && target.id > 0 ? target.id : null
  if (prevId !== nextId) {
    clearSensitiveBrowserStorage({ keepMailTemplates: true })
  }
  if (target && target.id > 0) {
    localStorage.setItem(ACT_AS_USER_KEY, JSON.stringify(target))
  } else {
    localStorage.removeItem(ACT_AS_USER_KEY)
  }
  if (options?.nextUser) {
    saveCurrentUser(options.nextUser)
  } else {
    localStorage.removeItem(CURRENT_USER_KEY)
  }
  if (!options?.silent) {
    const detail: ActAsChangedEventDetail = {
      target: target && target.id > 0 ? target : null,
      reloading: Boolean(options?.reloading),
    }
    window.dispatchEvent(new CustomEvent<ActAsChangedEventDetail>(ACT_AS_CHANGED_EVENT, { detail }))
  }
}

export function clearActAsUser(options?: { nextUser?: AuthUser | null; silent?: boolean }) {
  setActAsUser(null, options)
}

export function clearTokens() {
  if (typeof window === 'undefined') return
  localStorage.removeItem('access_token')
  localStorage.removeItem('refresh_token')
  localStorage.removeItem(CURRENT_USER_KEY)
  localStorage.removeItem(ACT_AS_USER_KEY)
  clearSensitiveBrowserStorage()
  window.dispatchEvent(new CustomEvent(AUTH_CLEARED_EVENT))
}

export function parseJWT(token: string): TokenClaims | null {
  try {
    const payload = token.split('.')[1]
    if (!payload) return null
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    const binary = atob(padded)
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0))
    const decoded = typeof TextDecoder !== 'undefined'
      ? new TextDecoder().decode(bytes)
      : binary
    return JSON.parse(decoded) as TokenClaims
  } catch {
    return null
  }
}

export function isTokenExpired(token: string | null = getAccessToken()): boolean {
  if (!token) return true

  const payload = parseJWT(token)
  if (!payload?.exp) return true

  return payload.exp * 1000 <= Date.now()
}

export function isAuthenticated(): boolean {
  const token = getAccessToken()
  return !!token && !isTokenExpired(token)
}

export function getCurrentUserClaims() {
  const token = getAccessToken()
  if (!token) return null
  return parseJWT(token)
}

export function getAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {}
  const token = getAccessToken()
  if (token) headers['Authorization'] = `Bearer ${token}`
  const actAsId = getActAsUserId()
  if (actAsId) headers['X-Act-As-User-Id'] = String(actAsId)
  return headers
}

export async function switchActAsUser(
  target: ImpersonationTarget | null,
  options?: { redirectTo?: string; reload?: boolean },
): Promise<AuthUser> {
  // Validate target impersonation permission against /auth/me BEFORE mutating
  // localStorage or wiping drafts/workspace state so a rejected switch never
  // destroys unsaved work. Using api.get with an explicit actAsUserId override
  // also transparently refreshes an expired access token via /auth/refresh.
  const requestedTargetId = target && target.id > 0 ? target.id : null
  const res = await api.get<AuthUser>('/auth/me', {
    skipCache: true,
    actAsUserId: requestedTargetId,
  })
  if (res.code !== 0 || !res.data) {
    throw new Error(res.message || '切换附着业务员视角失败，可能没有权限或账号已停用')
  }
  const verifiedUser = res.data
  if (requestedTargetId && verifiedUser.id !== requestedTargetId) {
    throw new Error('切换附着业务员视角失败，服务端未返回目标账号信息')
  }

  // If the target turned out to be the operator's own account (impersonating=false),
  // normalize to exiting impersonation cleanly rather than persisting a self act-as record.
  const effectiveTarget: ImpersonationTarget | null =
    requestedTargetId && target && verifiedUser.impersonating
      ? {
          ...target,
          id: verifiedUser.id,
          username: verifiedUser.username || target.username,
          email: verifiedUser.email || target.email,
          avatar: verifiedUser.avatar ?? target.avatar,
          can_edit: verifiedUser.impersonation_can_edit !== false,
        }
      : null

  const willNavigate =
    typeof window !== 'undefined' && (Boolean(options?.redirectTo) || options?.reload !== false)

  if (willNavigate) {
    // Mark reload/navigation pending BEFORE dispatching ACT_AS_CHANGED_EVENT so
    // listeners like AuthGuard, AppShellNav, and wsClient do NOT fire doomed
    // in-flight fetches that browser unload would abort and misinterpret as 403.
    actAsNavigationPending = true
  }

  // Persist act_as_user + verified current_user atomically BEFORE notifying or reloading.
  setActAsUser(effectiveTarget, {
    nextUser: verifiedUser,
    reloading: willNavigate,
  })

  if (typeof window !== 'undefined') {
    if (options?.redirectTo) {
      window.location.assign(options.redirectTo)
    } else if (options?.reload !== false) {
      window.location.reload()
    }
  }
  return verifiedUser
}

export async function fetchCurrentUserDetailed(options?: {
  skipCache?: boolean
  actAsUserId?: number | null
}): Promise<FetchCurrentUserResult> {
  const expectedActAsId =
    options?.actAsUserId !== undefined ? options.actAsUserId : getActAsUserId()
  try {
    const res = await api.get<AuthUser>('/auth/me', {
      skipCache: options?.skipCache,
      actAsUserId: options?.actAsUserId,
    })
    if (res.code === 0 && res.data) {
      // Only persist to current_user when actAs did not change mid-flight.
      if (options?.actAsUserId === undefined && getActAsUserId() === expectedActAsId) {
        saveCurrentUser(res.data)
      }
      return { user: res.data, code: 0 }
    }
    return {
      user: null,
      code: typeof res.code === 'number' ? res.code : -1,
      message: res.message,
    }
  } catch (err) {
    const aborted =
      typeof DOMException !== 'undefined' && err instanceof DOMException
        ? err.name === 'AbortError'
        : err instanceof Error && err.name === 'AbortError'
    return {
      user: null,
      code: -1,
      aborted,
      networkError: !aborted,
      message: err instanceof Error ? err.message : '网络请求失败',
    }
  }
}

export async function fetchCurrentUser(): Promise<AuthUser | null> {
  const result = await fetchCurrentUserDetailed()
  return result.user
}

export function hasRole(user: AuthUser | null, roleCode: string): boolean {
  return !!user?.roles?.some((role) => role.code === roleCode)
}

export function isAdmin(user: AuthUser | null): boolean {
  return hasRole(user, 'admin')
}

export function isRealAdmin(user: AuthUser | null): boolean {
  return Boolean(user?.real_user?.is_admin || isAdmin(user))
}

export function isReadOnlyImpersonation(user?: AuthUser | null): boolean {
  if (user?.impersonating && user.impersonation_can_edit === false) {
    return true
  }
  const actAs = getActAsUser()
  return Boolean(actAs && actAs.can_edit === false)
}
