import type {
  ApiResponse,
  TokenResponse,
  TradeCallableQuote,
  TradeCustomer,
  TradeOrder,
  TradeProcurementQuote,
  TradeProcurementQuoteImage,
  TradeSalespersonOption,
} from '@/types'
import { clearSensitiveBrowserStorage } from './storageCleanup'
import { getRealtimeClientId } from './realtimeClient'

const API_BASE = process.env.NEXT_PUBLIC_API_URL || '/api'
const ACT_AS_USER_KEY = 'yaerp:act_as_user'
const ACT_AS_CHANGED_EVENT = 'yaerp:act-as-changed'
const AUTH_CLEARED_EVENT = 'yaerp:auth-cleared'

function readActAsUserId(): string | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(ACT_AS_USER_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { id?: number }
    if (typeof parsed?.id === 'number' && parsed.id > 0) {
      return String(parsed.id)
    }
  } catch {
    // ignore malformed storage
  }
  return null
}

/** Maps a server path such as /api/mail/file?t=… onto the configured API base. */
export function resolveApiPath(path: string) {
  if (!path.startsWith('/api/') || API_BASE === '/api') return path
  return API_BASE.replace(/\/$/, '') + path.slice(4)
}

/** Rewrites signed mail part links inside a message body for the API base. */
export function resolveMailPartLinks(html: string) {
  if (API_BASE === '/api' || !html.includes('/api/mail/file?')) return html
  return html.split('"/api/mail/file?').join('"' + resolveApiPath('/api/mail/file?'))
}

// JSON bodies above this size are sent gzip-compressed. A sheet save carries
// the whole worksheet (hundreds of KB), which compresses about tenfold.
const GZIP_REQUEST_MIN_BYTES = 32 * 1024

let gzipRequestsSupported =
  typeof CompressionStream !== 'undefined' && typeof Blob !== 'undefined' && typeof Response !== 'undefined'

async function gzipText(text: string): Promise<ArrayBuffer | null> {
  try {
    const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))
    return await new Response(stream).arrayBuffer()
  } catch {
    return null
  }
}

// Short client-side micro-cache for idempotent read-only bootstrap endpoints
// so rapid page refreshes, tab switches, or WebView reloads never burst the API.
const MICRO_CACHE_TTL_MS = 2500
const MICRO_CACHE_PREFIXES = [
  '/auth/me',
  '/platform/bootstrap',
  '/tasks/summary',
  '/mail/summary',
  '/channels/unread-summary',
  '/trade/dashboard',
  '/users?page=1&size=1000',
  '/users/shareable',
  '/workbooks',
]

const READ_ONLY_POST_PREFIXES = [
  '/auth/ws-ticket',
  '/trade/quote-sheets/batch-match',
  '/trade/quote-sheets/preview',
  '/trade/tracking/query',
]

function isReadOnlyPostEndpoint(endpoint: string): boolean {
  return READ_ONLY_POST_PREFIXES.some((prefix) => endpoint === prefix || endpoint.startsWith(prefix + '?'))
}

function isMicroCacheableGet(endpoint: string): boolean {
  return MICRO_CACHE_PREFIXES.some((prefix) => endpoint === prefix || endpoint.startsWith(prefix + '?') || endpoint.startsWith(prefix + '&'))
}

class ApiClient {
  private refreshInFlight: Promise<'ok' | 'rate_limited' | 'failed'> | null = null
  private redirectingToLogin = false
  private rateLimitUntil = 0
  private microCache = new Map<string, { expiresAt: number; payload: unknown }>()
  private readCacheEpoch = 0

  private getToken(): string | null {
    if (typeof window === 'undefined') return null
    return localStorage.getItem('access_token')
  }

  private buildHeaders(
    options: RequestInit = {},
    actAsOverride?: number | null,
  ): Record<string, string> {
    const headers: Record<string, string> = {
      ...((options.headers as Record<string, string>) || {}),
    }
    const clientId = getRealtimeClientId()
    if (clientId && !headers['X-Client-Id']) {
      headers['X-Client-Id'] = clientId
    }
    if (actAsOverride === null) {
      delete headers['X-Act-As-User-Id']
    } else if (typeof actAsOverride === 'number' && actAsOverride > 0) {
      headers['X-Act-As-User-Id'] = String(actAsOverride)
    } else {
      const actAsId = readActAsUserId()
      if (actAsId && !headers['X-Act-As-User-Id']) {
        headers['X-Act-As-User-Id'] = actAsId
      }
    }
    if (options.body && !(options.body instanceof FormData) && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json'
    }
    return headers
  }

  private clearReadCache() {
    this.readCacheEpoch += 1
    this.microCache.clear()
    this.inflightGets.clear()
  }

  /** Drops cached read-only GET entries (e.g. after a GET with side effects like opening an unread email). */
  invalidateReadCache(prefix?: string) {
    this.readCacheEpoch += 1
    if (!prefix) {
      this.microCache.clear()
      this.inflightGets.clear()
      return
    }
    for (const key of Array.from(this.microCache.keys())) {
      const endpointPart = key.slice(key.indexOf(':') + 1)
      if (endpointPart === prefix || endpointPart.startsWith(prefix + '?') || endpointPart.startsWith(prefix + '&')) {
        this.microCache.delete(key)
      }
    }
    for (const key of Array.from(this.inflightGets.keys())) {
      const endpointPart = key.slice(key.indexOf(':') + 1)
      if (endpointPart === prefix || endpointPart.startsWith(prefix + '?') || endpointPart.startsWith(prefix + '&')) {
        this.inflightGets.delete(key)
      }
    }
  }

  private noteRateLimit(res: Response) {
    const retryHeader = res.headers.get('Retry-After')
    const parsed = retryHeader ? Number.parseInt(retryHeader, 10) : NaN
    const retrySec = Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 30) : 5
    this.rateLimitUntil = Math.max(this.rateLimitUntil, Date.now() + retrySec * 1000)
  }

  private async requestRaw(
    endpoint: string,
    options: RequestInit = {},
    actAsOverride?: number | null,
  ): Promise<Response> {
    const method = (options.method || 'GET').toUpperCase()
    if (method !== 'GET' && method !== 'HEAD' && !(method === 'POST' && isReadOnlyPostEndpoint(endpoint))) {
      this.clearReadCache()
    }

    // If the server explicitly told us to back off (HTTP 429), avoid piling on
    // additional requests during the Retry-After window.
    if (this.rateLimitUntil > Date.now() && !endpoint.startsWith('/auth/login')) {
      const waitSec = Math.max(1, Math.ceil((this.rateLimitUntil - Date.now()) / 1000))
      return new Response(
        JSON.stringify({
          code: 429,
          message: `请求过于频繁，请 ${waitSec} 秒后重试`,
          retry_after: waitSec,
        }),
        {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': String(waitSec) },
        }
      )
    }

    const token = this.getToken()
    const headers = this.buildHeaders(options, actAsOverride)
    if (token) {
      headers['Authorization'] = `Bearer ${token}`
    }

    const res = await fetch(`${API_BASE}${endpoint}`, {
      ...options,
      headers,
    })

    if (res.status === 429) {
      this.noteRateLimit(res)
      return res
    }

    if (res.status === 401) {
      const refreshStatus = await this.refreshToken()
      if (refreshStatus === 'ok') {
        const retryHeaders = this.buildHeaders(options, actAsOverride)
        const nextToken = this.getToken()
        if (nextToken) {
          retryHeaders['Authorization'] = `Bearer ${nextToken}`
        }
        const retried = await fetch(`${API_BASE}${endpoint}`, {
          ...options,
          headers: retryHeaders,
        })
        if (retried.status === 429) {
          this.noteRateLimit(retried)
        }
        return retried
      }
      if (refreshStatus === 'rate_limited') {
        return new Response(
          JSON.stringify({ code: 429, message: '请求过于频繁，请稍候自动恢复' }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        )
      }

      if (typeof window !== 'undefined' && !this.redirectingToLogin) {
        const currentPath = window.location.pathname || ''
        if (!currentPath.startsWith('/login')) {
          this.redirectingToLogin = true
          this.clearReadCache()
          localStorage.removeItem('access_token')
          localStorage.removeItem('refresh_token')
          localStorage.removeItem('current_user')
          localStorage.removeItem(ACT_AS_USER_KEY)
          clearSensitiveBrowserStorage()
          window.dispatchEvent(new CustomEvent(AUTH_CLEARED_EVENT))
          window.location.href = '/login'
        }
      }
    }

    return res
  }

  private async parseResponse<T>(res: Response): Promise<ApiResponse<T>> {
    if (res.status === 429) {
      try {
        const raw = (await res.json()) as { code?: number; message?: string; error?: string }
        return {
          code: raw.code || 429,
          message: raw.message || raw.error || '请求过于频繁，请稍后再试',
        } as ApiResponse<T>
      } catch {
        return { code: 429, message: '请求过于频繁，请稍后再试' } as ApiResponse<T>
      }
    }
    if (res.status === 204) {
      return { code: 0, message: '' } as ApiResponse<T>
    }
    const contentType = (res.headers.get('content-type') || '').toLowerCase()
    if (!contentType.includes('json')) {
      const text = await res.text().catch(() => '')
      try {
        return JSON.parse(text) as ApiResponse<T>
      } catch {
        return {
          code: res.status || -1,
          message: res.status >= 500 ? `服务暂时不可用 (${res.status})，请稍后重试` : `请求失败 (${res.status})`,
        } as ApiResponse<T>
      }
    }
    try {
      const parsed = (await res.json()) as ApiResponse<T> & {
        error?: string
        error_code?: string
        module_key?: string
      }
      if (!res.ok && (typeof parsed.code !== 'number' || parsed.code === 0)) {
        return {
          ...parsed,
          code: res.status || -1,
          message: parsed.message || parsed.error || `请求失败 (${res.status})`,
        } as ApiResponse<T>
      }
      return parsed
    } catch {
      return {
        code: res.status || -1,
        message: `响应解析失败 (${res.status})`,
      } as ApiResponse<T>
    }
  }

  private async request<T>(
    endpoint: string,
    options: RequestInit = {}
  ): Promise<ApiResponse<T>> {
    const res = await this.requestRaw(endpoint, options)
    return this.parseResponse<T>(res)
  }

  /** Sends a JSON body, compressed when it is large and the browser can. */
  private async requestJSON<T>(endpoint: string, method: string, body?: unknown): Promise<ApiResponse<T>> {
    const text = body ? JSON.stringify(body) : undefined
    if (text && text.length >= GZIP_REQUEST_MIN_BYTES && gzipRequestsSupported) {
      const compressed = await gzipText(text)
      if (compressed) {
        const res = await this.requestRaw(endpoint, {
          method,
          body: compressed,
          headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' },
        })
        // A server without gzip support cannot parse the body ("invalid
        // request body"): send it as is, and keep doing so if that works.
        // Other refusals (validation messages) are answers, not retried.
        if (res.status !== 400 && res.status !== 415) return this.parseResponse<T>(res)
        const answer = (await res.clone().json().catch(() => null)) as { message?: string } | null
        if (res.status === 400 && answer && !/invalid|gzip/i.test(answer.message || '')) return answer as ApiResponse<T>
        const plain = await this.requestRaw(endpoint, { method, body: text })
        if (plain.status !== 400 && plain.status !== 415) gzipRequestsSupported = false
        return this.parseResponse<T>(plain)
      }
    }
    return this.request<T>(endpoint, { method, body: text })
  }

  // Single-flight refreshToken: when a page loads with an expired access token,
  // 6+ concurrent 401s share ONE /auth/refresh request instead of racing token
  // rotation and wiping localStorage into an infinite /login reload loop.
  private authGeneration = 0
  private refreshAbort: AbortController | null = null

  private refreshToken(): Promise<'ok' | 'rate_limited' | 'failed'> {
    if (this.refreshInFlight) {
      return this.refreshInFlight
    }
    const gen = this.authGeneration
    const promise = this.doRefreshToken(gen).finally(() => {
      if (this.refreshInFlight === promise) {
        this.refreshInFlight = null
      }
    })
    this.refreshInFlight = promise
    return promise
  }

  private async doRefreshToken(gen: number): Promise<'ok' | 'rate_limited' | 'failed'> {
    const refreshToken = typeof window !== 'undefined'
      ? localStorage.getItem('refresh_token')
      : null
    if (!refreshToken) return 'failed'

    const controller = new AbortController()
    this.refreshAbort = controller
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refreshToken }),
        signal: controller.signal,
      })
      if (gen !== this.authGeneration) return 'failed'
      if (res.status === 429) {
        this.noteRateLimit(res)
        // Transient rate limit is NOT an expired session; do not kick user out.
        return 'rate_limited'
      }
      if (!res.ok) return 'failed'
      const data: ApiResponse<TokenResponse> = await res.json()
      if (
        gen !== this.authGeneration ||
        localStorage.getItem('refresh_token') !== refreshToken
      ) {
        return 'failed'
      }
      if (data.code === 0 && data.data) {
        localStorage.setItem('access_token', data.data.access_token)
        localStorage.setItem('refresh_token', data.data.refresh_token)
        this.redirectingToLogin = false
        return 'ok'
      }
      return 'failed'
    } catch {
      return 'failed'
    } finally {
      if (this.refreshAbort === controller) {
        this.refreshAbort = null
      }
    }
  }

  // Several components often ask for the same resource while a page loads;
  // identical GETs that are in flight share one network request.
  private inflightGets = new Map<string, Promise<Response>>()

  constructor() {
    if (typeof window !== 'undefined') {
      const resetSessionCache = (bumpGeneration: boolean) => {
        if (bumpGeneration) {
          this.authGeneration += 1
          try { this.refreshAbort?.abort() } catch { /* ignore */ }
          this.refreshAbort = null
        }
        this.inflightGets.clear()
        this.clearReadCache()
        this.rateLimitUntil = 0
        this.refreshInFlight = null
      }
      window.addEventListener(AUTH_CLEARED_EVENT, () => resetSessionCache(true))
      window.addEventListener(ACT_AS_CHANGED_EVENT, () => resetSessionCache(false))
    }
  }

  async get<T>(
    endpoint: string,
    options?: { signal?: AbortSignal; skipCache?: boolean; actAsUserId?: number | null },
  ): Promise<ApiResponse<T>> {
    const actAsOverride = options?.actAsUserId
    const effectiveActAs =
      actAsOverride === null
        ? 'self'
        : typeof actAsOverride === 'number' && actAsOverride > 0
          ? String(actAsOverride)
          : readActAsUserId() || 'self'
    const cacheKey = `${effectiveActAs}:${endpoint}`
    const allowCache = !options?.skipCache && actAsOverride === undefined && isMicroCacheableGet(endpoint)
    if (allowCache) {
      const cached = this.microCache.get(cacheKey)
      if (cached && cached.expiresAt > Date.now()) {
        return cached.payload as ApiResponse<T>
      }
    }
    const startEpoch = this.readCacheEpoch
    let res: Response
    if (options?.signal || options?.skipCache || actAsOverride !== undefined) {
      res = await this.requestRaw(
        endpoint,
        {
          signal: options?.signal,
          ...(options?.skipCache ? { cache: 'no-store' as RequestCache } : {}),
        },
        actAsOverride,
      )
    } else {
      let pending = this.inflightGets.get(cacheKey)
      if (!pending) {
        pending = this.requestRaw(endpoint).finally(() => {
          if (this.inflightGets.get(cacheKey) === pending) {
            this.inflightGets.delete(cacheKey)
          }
        })
        this.inflightGets.set(cacheKey, pending)
      }
      res = (await pending).clone()
    }
    const payload = await this.parseResponse<T>(res)
    if (
      res.ok &&
      payload.code === 0 &&
      allowCache &&
      this.readCacheEpoch === startEpoch
    ) {
      if (this.microCache.size > 64) {
        this.microCache.clear()
      }
      this.microCache.set(cacheKey, {
        expiresAt: Date.now() + MICRO_CACHE_TTL_MS,
        payload,
      })
    }
    return payload
  }

  post<T>(endpoint: string, body?: unknown) {
    return this.requestJSON<T>(endpoint, 'POST', body)
  }

  put<T>(endpoint: string, body?: unknown) {
    return this.requestJSON<T>(endpoint, 'PUT', body)
  }

  delete<T>(endpoint: string) {
    return this.request<T>(endpoint, { method: 'DELETE' })
  }

  form<T>(endpoint: string, body: FormData, method: 'POST' | 'PUT' = 'POST') {
    return this.request<T>(endpoint, { method, body })
  }

  download(endpoint: string, options: RequestInit = {}) {
    return this.requestRaw(endpoint, options)
  }

  /**
   * Consume a Server-Sent Events endpoint. Every `data:` payload is JSON decoded
   * and handed to onEvent in arrival order.
   *
   * Returns a promise that resolves when the server closes the stream. Pass a
   * signal to cancel the turn; the reader is released so the backend agent loop
   * sees the closed connection and stops.
   */
  async stream(
    endpoint: string,
    body: unknown,
    onEvent: (event: unknown) => void,
    signal?: AbortSignal
  ): Promise<void> {
    const res = await this.requestRaw(endpoint, {
      method: 'POST',
      body: JSON.stringify(body ?? {}),
      headers: { Accept: 'text/event-stream' },
      signal,
    })

    if (!res.ok || !res.body) {
      // Validation errors are returned as plain JSON before the stream starts.
      let message = `请求失败 (${res.status})`
      try {
        const payload = await res.json()
        if (payload && typeof payload.message === 'string') message = payload.message
      } catch {
        // keep the status based message
      }
      throw new Error(message)
    }

    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let completed = false

    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })

        // SSE frames are separated by a blank line.
        let separator = buffer.indexOf('\n\n')
        while (separator !== -1) {
          const frame = buffer.slice(0, separator)
          buffer = buffer.slice(separator + 2)
          separator = buffer.indexOf('\n\n')

          for (const line of frame.split('\n')) {
            const trimmed = line.trim()
            if (!trimmed.startsWith('data:')) continue
            const payload = trimmed.slice(5).trim()
            if (!payload || payload === '[DONE]') continue
            let event: { type?: string; error?: string }
            try {
              event = JSON.parse(payload)
            } catch {
              throw new Error('智能体返回了损坏的流事件')
            }
            onEvent(event)
            if (event.type === 'agent_end') completed = true
            if (event.type === 'error') throw new Error(event.error || '智能体执行失败')
          }
        }
      }
      if (!completed) throw new Error('智能体连接意外中断，操作可能仅部分完成')
    } finally {
      reader.releaseLock()
    }
  }

  async upload(file: File): Promise<ApiResponse<{ id: number; url: string }>> {
    const formData = new FormData()
    formData.append('file', file)
    return this.form<{ id: number; url: string }>('/upload', formData, 'POST')
  }
}

export function getApiErrorCode(res: unknown): string | undefined {
  if (!res || typeof res !== 'object') return undefined
  const record = res as { error_code?: unknown }
  return typeof record.error_code === 'string' && record.error_code.trim()
    ? record.error_code.trim()
    : undefined
}

export function isModuleDisabledResponse(res: unknown): boolean {
  if (!res || typeof res !== 'object') return false
  const record = res as { code?: unknown; error_code?: unknown }
  return record.error_code === 'MODULE_DISABLED' || record.code === 40301
}

export const api = new ApiClient()

export interface TradeCustomerListParams {
  cooperation_stage?: 'cooperating' | 'unconverted' | 'all'
  owner_id?: number
  search?: string
}

export interface TradeProcurementQuoteListParams {
  salesperson_id?: number
  supplier_id?: number
  supplier_website_name?: string
  search?: string
  limit?: number
}

export interface TradeProcurementQuoteUpsertPayload {
  salesperson_id: number
  order_id?: number | null
  order_item_id?: number | null
  sku: string
  product_name?: string
  specification?: string
  quantity?: number
  unit?: string
  supplier_id?: number | null
  supplier_name?: string
  supplier_website_name?: string
  supplier_link?: string
  cost_currency?: string
  cost_unit_price: number
  exchange_rate?: number
  markup_percent?: number
  callable_currency?: string
  callable_unit_price: number
  weight_kg?: number
  moq?: number
  lead_time_days?: number
  valid_until?: string | null
  internal_notes?: string
  public_notes?: string
  image_attachment_ids?: number[]
}

export interface TradeCallableQuoteListParams {
  salesperson_id?: number
  search?: string
  limit?: number
}

function unwrapList<T>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[]
  if (raw && typeof raw === 'object' && Array.isArray((raw as { items?: unknown }).items)) {
    return (raw as { items: T[] }).items
  }
  return []
}

export const tradeAPI = {
  async listCustomers(params: TradeCustomerListParams = {}): Promise<ApiResponse<TradeCustomer[]>> {
    const query = new URLSearchParams()
    if (params.cooperation_stage) query.set('cooperation_stage', params.cooperation_stage)
    if (params.owner_id && params.owner_id > 0) query.set('owner_id', String(params.owner_id))
    if (params.search && params.search.trim()) query.set('search', params.search.trim())
    const qs = query.toString()
    return api.get<TradeCustomer[]>(`/trade/customers${qs ? `?${qs}` : ''}`)
  },

  async listSalespersons(): Promise<ApiResponse<TradeSalespersonOption[]>> {
    const res = await api.get<TradeSalespersonOption[] | { items?: TradeSalespersonOption[] }>(
      '/trade/salespersons',
    )
    return {
      ...res,
      data: unwrapList<TradeSalespersonOption>(res.data),
    }
  },

  async updateOrderOwner(orderId: number, ownerId: number): Promise<ApiResponse<TradeOrder>> {
    return api.put<TradeOrder>(`/trade/orders/${orderId}/owner`, { owner_id: ownerId })
  },

  async listProcurementQuotes(
    params: TradeProcurementQuoteListParams = {},
  ): Promise<ApiResponse<TradeProcurementQuote[]>> {
    const query = new URLSearchParams()
    if (params.salesperson_id && params.salesperson_id > 0) {
      query.set('salesperson_id', String(params.salesperson_id))
    }
    if (params.supplier_id && params.supplier_id > 0) {
      query.set('supplier_id', String(params.supplier_id))
    }
    if (params.supplier_website_name && params.supplier_website_name.trim()) {
      query.set('supplier_website_name', params.supplier_website_name.trim())
    }
    if (params.search && params.search.trim()) query.set('search', params.search.trim())
    if (params.limit && params.limit > 0) query.set('limit', String(params.limit))
    const qs = query.toString()
    const res = await api.get<TradeProcurementQuote[] | { items?: TradeProcurementQuote[] }>(
      `/trade/procurement-quotes${qs ? `?${qs}` : ''}`,
    )
    return {
      ...res,
      data: unwrapList<TradeProcurementQuote>(res.data),
    }
  },

  async createProcurementQuote(
    payload: TradeProcurementQuoteUpsertPayload,
  ): Promise<ApiResponse<TradeProcurementQuote>> {
    return api.post<TradeProcurementQuote>('/trade/procurement-quotes', payload)
  },

  async updateProcurementQuote(
    id: number,
    payload: TradeProcurementQuoteUpsertPayload,
  ): Promise<ApiResponse<TradeProcurementQuote>> {
    return api.put<TradeProcurementQuote>(`/trade/procurement-quotes/${id}`, payload)
  },

  async deleteProcurementQuote(id: number): Promise<ApiResponse<unknown>> {
    return api.delete<unknown>(`/trade/procurement-quotes/${id}`)
  },

  async uploadProcurementQuoteImage(
    id: number,
    file: File,
  ): Promise<ApiResponse<TradeProcurementQuoteImage>> {
    const formData = new FormData()
    formData.append('file', file)
    return api.form<TradeProcurementQuoteImage>(
      `/trade/procurement-quotes/${id}/images`,
      formData,
      'POST',
    )
  },

  async deleteProcurementQuoteImage(id: number, imageId: number): Promise<ApiResponse<unknown>> {
    return api.delete<unknown>(`/trade/procurement-quotes/${id}/images/${imageId}`)
  },

  async listCallableQuotes(
    params: TradeCallableQuoteListParams = {},
  ): Promise<ApiResponse<TradeCallableQuote[]>> {
    const query = new URLSearchParams()
    if (params.salesperson_id && params.salesperson_id > 0) {
      query.set('salesperson_id', String(params.salesperson_id))
    }
    if (params.search && params.search.trim()) query.set('search', params.search.trim())
    if (params.limit && params.limit > 0) query.set('limit', String(params.limit))
    const qs = query.toString()
    const res = await api.get<TradeCallableQuote[] | { items?: TradeCallableQuote[] }>(
      `/trade/callable-quotes${qs ? `?${qs}` : ''}`,
    )
    return {
      ...res,
      data: unwrapList<TradeCallableQuote>(res.data),
    }
  },
}

export default api
