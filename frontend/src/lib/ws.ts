import type { WSMessage } from '@/types'
import api from './api'
import { AUTH_CLEARED_EVENT, getAccessToken, getRefreshToken } from './auth'
import { getRealtimeClientId } from './realtimeClient'

type MessageHandler = (msg: WSMessage) => void

const MAX_PENDING_MESSAGES = 100
const MAX_PENDING_BYTES = 4 * 1024 * 1024
const PRESENCE_DEDUPE_WINDOW_MS = 3000

class WSClient {
  private ws: WebSocket | null = null
  private handlers: Map<string, Set<MessageHandler>> = new Map()
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectAttempts = 0
  private maxReconnectAttempts = 10
  private pendingMessages: string[] = []
  private pendingBytes = 0
  private joinedSheetId: number | null = null
  private connecting = false
  private shouldReconnect = false
  private connectionGeneration = 0
  private lastPresenceKey = ''
  private lastPresenceSentAt = 0
  private lastConnectAttemptAt = 0
  private rateLimitedUntil = 0

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener(AUTH_CLEARED_EVENT, () => {
        this.disconnect()
      })
      window.addEventListener('yaerp:act-as-changed', (event: Event) => {
        const reloading = Boolean((event as CustomEvent<{ reloading?: boolean }>).detail?.reloading)
        if (!this.shouldReconnect) return
        // Do not rejoin the previous user's sheet room after switching identities.
        this.joinedSheetId = null
        this.disconnect()
        // When the page is immediately reloading/redirecting, skip opening a
        // doomed WebSocket ticket request during unload.
        if (!reloading) {
          this.connect()
        }
      })
      const recoverConnection = () => {
        if (!this.shouldReconnect || document.visibilityState === 'hidden') return
        const now = Date.now()
        if (now < this.rateLimitedUntil || now - this.lastConnectAttemptAt < 4000) return
        if (!this.ws || this.ws.readyState === WebSocket.CLOSED || this.ws.readyState === WebSocket.CLOSING) {
          this.reconnectAttempts = Math.min(this.reconnectAttempts, 2)
          this.connect()
        }
      }
      window.addEventListener('online', recoverConnection)
      document.addEventListener('visibilitychange', recoverConnection)
    }
  }

  private getWSUrl() {
    if (typeof window === 'undefined') {
      return process.env.NEXT_PUBLIC_WS_URL || 'ws://localhost/ws'
    }

    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const configuredUrl = process.env.NEXT_PUBLIC_WS_URL

    if (!configuredUrl) {
      return `${wsProtocol}//${window.location.host}/ws`
    }

    if (configuredUrl.startsWith('ws://') || configuredUrl.startsWith('wss://')) {
      return configuredUrl
    }

    return `${wsProtocol}//${window.location.host}${configuredUrl}`
  }

  connect() {
    if (typeof window !== 'undefined' && !getAccessToken() && !getRefreshToken()) {
      this.shouldReconnect = false
      return
    }
    this.shouldReconnect = true
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return
    }
    if (this.connecting || this.reconnectTimer) {
      return
    }
    const now = Date.now()
    if (now < this.rateLimitedUntil) {
      const waitMs = Math.max(1500, this.rateLimitedUntil - now)
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null
        void this.openConnection(this.connectionGeneration)
      }, waitMs)
      return
    }
    void this.openConnection(this.connectionGeneration)
  }

  private async openConnection(generation: number) {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return
    }

    if (this.connecting || !this.shouldReconnect || generation !== this.connectionGeneration) {
      return
    }

    if (typeof window !== 'undefined' && !getAccessToken() && !getRefreshToken()) {
      this.shouldReconnect = false
      return
    }

    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return
    }

    const now = Date.now()
    if (now < this.rateLimitedUntil) {
      this.attemptReconnect(Math.max(2000, this.rateLimitedUntil - now))
      return
    }

    this.connecting = true
    this.lastConnectAttemptAt = now
    try {
      const ticketResponse = await api.post<{ ticket: string; expires_in: number }>('/auth/ws-ticket')
      if (ticketResponse.code === 401 || ticketResponse.code === 403) {
        this.shouldReconnect = false
        return
      }
      if (ticketResponse.code === 429) {
        const cooldownMs = 15000 + Math.floor(Math.random() * 10000)
        this.rateLimitedUntil = Date.now() + cooldownMs
        this.attemptReconnect(cooldownMs)
        return
      }
      const ticket = ticketResponse.code === 0 ? ticketResponse.data?.ticket : null
      if (!ticket) {
        throw new Error(ticketResponse.message || 'Failed to obtain WebSocket ticket')
      }
      if (!this.shouldReconnect || generation !== this.connectionGeneration) {
        return
      }

      const wsUrl = this.getWSUrl()
      const params = new URLSearchParams({ ticket })
      const clientId = getRealtimeClientId()
      if (clientId) {
        params.set('client_id', clientId)
      }

      const socket = new WebSocket(`${wsUrl}?${params.toString()}`)
      this.ws = socket

      socket.onopen = () => {
        if (this.ws !== socket) return
        this.reconnectAttempts = 0
        this.lastPresenceKey = ''
        const pending = this.pendingMessages
        this.pendingMessages = []
        this.pendingBytes = 0
        pending.forEach((message) => socket.send(message))
        const hadPendingJoin = pending.some((message) => this.isJoinMessage(message))
        if (!hadPendingJoin && this.joinedSheetId !== null) {
          socket.send(JSON.stringify({ type: 'join_sheet', sheetId: this.joinedSheetId }))
        }
      }

      socket.onmessage = (event) => {
        String(event.data).split('\n').filter(Boolean).forEach((payload) => {
          let msg: WSMessage
          try {
            msg = JSON.parse(payload)
          } catch (e) {
            console.error('Failed to parse WS message:', e)
            return
          }
          const typeHandlers = this.handlers.get(msg.type)
          if (typeHandlers) {
            Array.from(typeHandlers).forEach((handler) => {
              try {
                handler(msg)
              } catch (err) {
                console.error(`WS handler error for ${msg.type}:`, err)
              }
            })
          }
          const allHandlers = this.handlers.get('*')
          if (allHandlers) {
            Array.from(allHandlers).forEach((handler) => {
              try {
                handler(msg)
              } catch (err) {
                console.error('WS wildcard handler error:', err)
              }
            })
          }
        })
      }

      socket.onclose = () => {
        if (this.ws !== socket) return
        this.ws = null
        if (this.shouldReconnect) this.attemptReconnect()
      }

      socket.onerror = (error) => {
        if (this.ws === socket) console.error('WebSocket error:', error)
      }
    } catch (error) {
      console.error('Failed to connect WebSocket:', error)
      this.attemptReconnect()
    } finally {
      this.connecting = false
      if (this.shouldReconnect && generation !== this.connectionGeneration) {
        void this.openConnection(this.connectionGeneration)
      }
    }
  }

  private attemptReconnect(minDelayMs = 0) {
    if (!this.shouldReconnect || this.reconnectTimer || this.reconnectAttempts >= this.maxReconnectAttempts) return
    this.reconnectAttempts++
    const jitter = Math.floor(Math.random() * 1500)
    const expDelay = Math.min(1500 * Math.pow(2, this.reconnectAttempts), 45000) + jitter
    const delay = Math.max(expDelay, minDelayMs)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      void this.openConnection(this.connectionGeneration)
    }, delay)
  }

  disconnect() {
    this.shouldReconnect = false
    this.connectionGeneration++
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    this.pendingMessages = []
    this.pendingBytes = 0
    this.joinedSheetId = null
    this.lastPresenceKey = ''
    this.lastPresenceSentAt = 0
    const socket = this.ws
    this.ws = null
    if (socket) {
      socket.onopen = null
      socket.onmessage = null
      socket.onclose = null
      socket.onerror = null
      socket.close()
    }
  }

  send(msg: WSMessage) {
    const payload = JSON.stringify(msg)
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(payload)
      return
    }

    this.enqueue(payload)
    if (!this.connecting && !this.reconnectTimer && Date.now() >= this.rateLimitedUntil) {
      this.connect()
    }
  }

  joinSheet(sheetId: number) {
    if (
      this.joinedSheetId === sheetId &&
      (this.ws?.readyState === WebSocket.OPEN || this.ws?.readyState === WebSocket.CONNECTING || this.connecting)
    ) {
      return
    }
    this.joinedSheetId = sheetId
    this.lastPresenceKey = ''
    this.removePendingJoins()
    this.send({ type: 'join_sheet', sheetId })
  }

  leaveSheet(sheetId?: number) {
    if (sheetId !== undefined && this.joinedSheetId !== sheetId) return
    const currentSheetId = this.joinedSheetId
    this.joinedSheetId = null
    this.lastPresenceKey = ''
    this.removePendingJoins()
    if (currentSheetId !== null && this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'leave_sheet', sheetId: currentSheetId }))
    }
  }

  sendCellPresence(sheetId: number, state: 'viewing' | 'selected' | 'editing', row?: number, col?: string) {
    const key = `${sheetId}:${state}:${row ?? ''}:${col ?? ''}`
    const now = Date.now()
    if (key === this.lastPresenceKey && now - this.lastPresenceSentAt < PRESENCE_DEDUPE_WINDOW_MS) {
      return
    }
    this.lastPresenceKey = key
    this.lastPresenceSentAt = now
    this.send({ type: 'cell_presence', sheetId, state, row, col })
  }

  sendCellUpdate(sheetId: number, row: number, col: string, value: unknown) {
    this.send({ type: 'cell_update', sheetId, row, col, value })
  }

  sendBatchUpdate(changes: WSMessage['changes']) {
    this.send({ type: 'batch_update', sheetId: changes?.[0]?.sheet_id, changes })
  }

  on(type: string, handler: MessageHandler) {
    if (!this.handlers.has(type)) {
      this.handlers.set(type, new Set())
    }
    this.handlers.get(type)!.add(handler)
    return () => {
      const handlers = this.handlers.get(type)
      handlers?.delete(handler)
      if (handlers && handlers.size === 0) this.handlers.delete(type)
    }
  }

  off(type: string, handler: MessageHandler) {
    const handlers = this.handlers.get(type)
    handlers?.delete(handler)
    if (handlers && handlers.size === 0) this.handlers.delete(type)
  }

  private isJoinMessage(message: string) {
    return message.includes('"type":"join_sheet"')
  }

  private isPresenceMessage(message: string) {
    return message.includes('"type":"cell_presence"')
  }

  private removePendingJoins() {
    if (this.pendingMessages.length === 0) return
    this.pendingMessages = this.pendingMessages.filter((message) => !this.isJoinMessage(message))
    this.pendingBytes = this.pendingMessages.reduce((total, message) => total + message.length, 0)
  }

  private enqueue(payload: string) {
    if (payload.length > MAX_PENDING_BYTES) return
    // Presence is ephemeral: never let stale cursor positions pile up offline.
    if (this.isPresenceMessage(payload)) {
      this.pendingMessages = this.pendingMessages.filter((message) => !this.isPresenceMessage(message))
      this.pendingBytes = this.pendingMessages.reduce((total, message) => total + message.length, 0)
    }
    this.pendingMessages.push(payload)
    this.pendingBytes += payload.length
    while (this.pendingMessages.length > MAX_PENDING_MESSAGES || this.pendingBytes > MAX_PENDING_BYTES) {
      let index = this.pendingMessages.findIndex((message) => !this.isJoinMessage(message))
      if (index < 0) index = 0
      const [removed] = this.pendingMessages.splice(index, 1)
      this.pendingBytes -= removed.length
    }
  }
}

export const wsClient = new WSClient()
