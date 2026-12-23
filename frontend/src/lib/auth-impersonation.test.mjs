import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { beforeEach, describe, it } from 'node:test'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !/\.[a-z0-9]+$/i.test(specifier)
    ) {
      return nextResolve(`${specifier}.ts`, context)
    }
    return nextResolve(specifier, context)
  },
})

function createMemoryStorage() {
  const store = new Map()
  return {
    get length() {
      return store.size
    },
    key(index) {
      return Array.from(store.keys())[index] ?? null
    },
    getItem(key) {
      return store.has(key) ? store.get(key) : null
    },
    setItem(key, value) {
      store.set(String(key), String(value))
    },
    removeItem(key) {
      store.delete(String(key))
    },
    clear() {
      store.clear()
    },
  }
}

class MockWindow extends EventTarget {
  constructor() {
    super()
    this.localStorage = createMemoryStorage()
    this.sessionStorage = createMemoryStorage()
    this.reloadCount = 0
    this.assignedUrls = []
    this.location = {
      pathname: '/trade',
      href: 'https://erp.yamatu.xyz:9321/trade?view=orders',
      reload: () => {
        this.reloadCount += 1
      },
      assign: (url) => {
        this.assignedUrls.push(url)
      },
    }
  }
}

const mockWindow = new MockWindow()
globalThis.window = mockWindow
globalThis.localStorage = mockWindow.localStorage
globalThis.sessionStorage = mockWindow.sessionStorage
globalThis.CustomEvent = class CustomEvent extends Event {
  constructor(type, init = {}) {
    super(type, init)
    this.detail = init.detail
  }
}

let fetchHandler = async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
globalThis.fetch = async (url, init) => fetchHandler(url, init)

const auth = await import('./auth.ts')

const ADMIN_USER = {
  id: 1,
  username: 'admin',
  email: 'admin@yaerp.local',
  status: 1,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  roles: [{ id: 1, name: 'Admin', code: 'admin', created_at: '2026-01-01T00:00:00Z' }],
}

const CALARA_TARGET = {
  id: 7119,
  username: 'calara',
  email: 'calara@vibocnc.com',
  trade_positions: ['业务员'],
  ordoro_configured: true,
  can_edit: true,
}

const CALARA_IMPERSONATED_USER = {
  id: 7119,
  username: 'calara',
  email: 'calara@vibocnc.com',
  status: 1,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  roles: [{ id: 2, name: 'Editor', code: 'editor', created_at: '2026-01-01T00:00:00Z' }],
  impersonating: true,
  impersonation_can_edit: true,
  real_user: {
    id: 1,
    username: 'admin',
    email: 'admin@yaerp.local',
    is_admin: true,
  },
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('impersonation persistence & reload-race protection', () => {
  beforeEach(() => {
    mockWindow.localStorage.clear()
    mockWindow.sessionStorage.clear()
    mockWindow.reloadCount = 0
    mockWindow.assignedUrls = []
    auth.resetActAsNavigationPendingForTest()
    mockWindow.localStorage.setItem('access_token', 'header.eyJ1c2VyX2lkIjoxLCJ1c2VybmFtZSI6ImFkbWluIiwiZXhwIjo0MTAyNDQ0ODAwfQ.sig')
    mockWindow.localStorage.setItem('refresh_token', 'refresh-token')
  })

  it('switchActAsUser persists act_as_user and current_user atomically before dispatching reloading event', async () => {
    const seenHeaders = []
    fetchHandler = async (url, init) => {
      seenHeaders.push({ url, headers: init?.headers || {} })
      return jsonResponse({ code: 0, message: 'ok', data: CALARA_IMPERSONATED_USER })
    }

    let eventSnapshot = null
    const onActAsChanged = (event) => {
      eventSnapshot = {
        detail: event.detail,
        actAsId: auth.getActAsUserId(),
        storedUser: auth.getStoredUser(),
        navPending: auth.isActAsNavigationPending(),
      }
    }
    mockWindow.addEventListener(auth.ACT_AS_CHANGED_EVENT, onActAsChanged)
    try {
      const result = await auth.switchActAsUser(CALARA_TARGET, { reload: true })
      assert.equal(result.id, 7119)
      assert.equal(seenHeaders.length, 1)
      assert.equal(seenHeaders[0].headers['X-Act-As-User-Id'], '7119')
      assert.equal(mockWindow.reloadCount, 1)

      // Both localStorage entries MUST already be persisted & consistent when
      // ACT_AS_CHANGED_EVENT fires, and reloading=true must be signaled so
      // AuthGuard / AppShellNav do not launch abortable fetches before reload.
      assert.ok(eventSnapshot, 'expected ACT_AS_CHANGED_EVENT to fire')
      assert.equal(eventSnapshot.detail.reloading, true)
      assert.equal(eventSnapshot.navPending, true)
      assert.equal(eventSnapshot.actAsId, 7119)
      assert.equal(eventSnapshot.storedUser?.id, 7119)
      assert.equal(eventSnapshot.storedUser?.impersonating, true)

      // After switch completes, localStorage still retains impersonation state.
      assert.equal(auth.getActAsUserId(), 7119)
      assert.equal(auth.getStoredUser()?.id, 7119)
    } finally {
      mockWindow.removeEventListener(auth.ACT_AS_CHANGED_EVENT, onActAsChanged)
    }
  })

  it('exiting impersonation omits X-Act-As-User-Id even while old act_as_user is in storage', async () => {
    mockWindow.localStorage.setItem('yaerp:act_as_user', JSON.stringify(CALARA_TARGET))
    mockWindow.localStorage.setItem('current_user', JSON.stringify(CALARA_IMPERSONATED_USER))

    let sentActAsHeader = 'NOT_CHECKED'
    fetchHandler = async (_url, init) => {
      sentActAsHeader = init?.headers?.['X-Act-As-User-Id']
      return jsonResponse({ code: 0, message: 'ok', data: ADMIN_USER })
    }

    const result = await auth.switchActAsUser(null, { reload: true })
    assert.equal(result.id, 1)
    assert.equal(sentActAsHeader, undefined)
    assert.equal(auth.getActAsUserId(), null)
    assert.equal(auth.getStoredUser()?.id, 1)
    assert.equal(mockWindow.reloadCount, 1)
  })

  it('fetchCurrentUserDetailed preserves distinct HTTP codes vs network/abort errors', async () => {
    // 1. Explicit 403 impersonation rejection
    fetchHandler = async () => jsonResponse({ code: 403, message: '没有附着操控该业务员账号的权限' }, 403)
    const forbidden = await auth.fetchCurrentUserDetailed({ skipCache: true })
    assert.equal(forbidden.user, null)
    assert.equal(forbidden.code, 403)

    // 2. Gin 401 {"error":"..."} without code field must normalize to code=401
    fetchHandler = async (url) => {
      if (String(url).includes('/auth/refresh')) {
        return jsonResponse({ error: 'invalid refresh token' }, 401)
      }
      return jsonResponse({ error: 'invalid or expired token' }, 401)
    }
    const unauthorized = await auth.fetchCurrentUserDetailed({ skipCache: true })
    assert.equal(unauthorized.user, null)
    assert.equal(unauthorized.code, 401)

    // 3. Aborted fetch during page reload must NOT look like 403/401
    fetchHandler = async () => {
      const err = new Error('The operation was aborted')
      err.name = 'AbortError'
      throw err
    }
    const aborted = await auth.fetchCurrentUserDetailed({ skipCache: true })
    assert.equal(aborted.user, null)
    assert.equal(aborted.aborted, true)
    assert.equal(aborted.code, -1)

    // 4. Transient network failure must NOT look like 403/401
    fetchHandler = async () => {
      throw new TypeError('Failed to fetch')
    }
    const netErr = await auth.fetchCurrentUserDetailed({ skipCache: true })
    assert.equal(netErr.user, null)
    assert.equal(netErr.networkError, true)
    assert.equal(netErr.code, -1)
  })

  it('isStoredUserConsistentWithActAs detects stale user mismatches', () => {
    assert.equal(auth.isStoredUserConsistentWithActAs(ADMIN_USER, 7119), false)
    assert.equal(auth.isStoredUserConsistentWithActAs(CALARA_IMPERSONATED_USER, 7119), true)
    assert.equal(auth.isStoredUserConsistentWithActAs(CALARA_IMPERSONATED_USER, null), false)
    assert.equal(auth.isStoredUserConsistentWithActAs(ADMIN_USER, null), true)
  })

  it('saveTokens clears stale act_as_user on fresh login', () => {
    mockWindow.localStorage.setItem('yaerp:act_as_user', JSON.stringify(CALARA_TARGET))
    mockWindow.localStorage.setItem('current_user', JSON.stringify(CALARA_IMPERSONATED_USER))
    auth.saveTokens({ access_token: 'a', refresh_token: 'r', expires_in: 3600 })
    assert.equal(auth.getActAsUserId(), null)
    assert.equal(auth.getStoredUser(), null)
  })
})
