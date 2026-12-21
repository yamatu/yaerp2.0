import type { AuthUser, ImpersonationTarget, TokenResponse } from '@/types'
import api from './api'
import { clearSensitiveBrowserStorage } from './storageCleanup'
export { clearSensitiveBrowserStorage } from './storageCleanup'

const CURRENT_USER_KEY = 'current_user'
const ACT_AS_USER_KEY = 'yaerp:act_as_user'
export const ACT_AS_CHANGED_EVENT = 'yaerp:act-as-changed'
export const AUTH_CLEARED_EVENT = 'yaerp:auth-cleared'

interface TokenClaims {
  user_id: number
  username: string
  exp: number
  iat?: number
}

export function saveTokens(tokens: TokenResponse) {
  localStorage.setItem('access_token', tokens.access_token)
  localStorage.setItem('refresh_token', tokens.refresh_token)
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

export function setActAsUser(target: ImpersonationTarget | null) {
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
  localStorage.removeItem(CURRENT_USER_KEY)
  window.dispatchEvent(new CustomEvent(ACT_AS_CHANGED_EVENT, { detail: { target } }))
}

export function clearActAsUser() {
  setActAsUser(null)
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
  // destroys unsaved work.
  const headers: Record<string, string> = {}
  const token = getAccessToken()
  if (token) headers['Authorization'] = `Bearer ${token}`
  if (target && target.id > 0) {
    headers['X-Act-As-User-Id'] = String(target.id)
  }
  const base = process.env.NEXT_PUBLIC_API_URL || '/api'
  const raw = await fetch(`${base}/auth/me`, {
    method: 'GET',
    headers,
    cache: 'no-store',
  })
  let payload: { code?: number; data?: AuthUser; message?: string } | null = null
  try {
    payload = (await raw.json()) as { code?: number; data?: AuthUser; message?: string }
  } catch {
    payload = null
  }
  if (!raw.ok || !payload || payload.code !== 0 || !payload.data) {
    throw new Error(payload?.message || '切换附着业务员视角失败，可能没有权限或账号已停用')
  }
  setActAsUser(target)
  saveCurrentUser(payload.data)
  if (typeof window !== 'undefined') {
    if (options?.redirectTo) {
      window.location.assign(options.redirectTo)
    } else if (options?.reload !== false) {
      window.location.reload()
    }
  }
  return payload.data
}

export async function fetchCurrentUser(): Promise<AuthUser | null> {
  const res = await api.get<AuthUser>('/auth/me')
  if (res.code === 0 && res.data) {
    saveCurrentUser(res.data)
    return res.data
  }

  return null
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
