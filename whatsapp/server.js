'use strict'

const crypto = require('crypto')
const express = require('express')
const fs = require('fs/promises')
const http = require('http')
const https = require('https')
const net = require('net')
const path = require('path')
const tls = require('tls')
const QRCode = require('qrcode')
const proxyChain = require('proxy-chain')
const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js')

process.on('unhandledRejection', (reason) => {
  console.error('[whatsapp] Unhandled promise rejection (contained):', reason)
})
process.on('uncaughtException', (error) => {
  console.error('[whatsapp] Uncaught exception (contained):', error)
})

const PORT = Number(process.env.PORT || 3010)
const INTERNAL_SECRET = process.env.WHATSAPP_INTERNAL_SECRET || ''
const WEBHOOK_URL = process.env.WHATSAPP_WEBHOOK_URL || ''
const DATA_DIR = process.env.WHATSAPP_DATA_DIR || '/data'
const CHROMIUM_PATH = process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/chromium'
const MAX_WEBHOOK_MEDIA_BYTES = Number(process.env.WHATSAPP_MAX_MEDIA_BYTES || 25 * 1024 * 1024)
const CLIENT_SHUTDOWN_TIMEOUT_MS = Number(process.env.WHATSAPP_CLIENT_SHUTDOWN_TIMEOUT_MS || 10000)
const OPERATION_WAIT_TIMEOUT_MS = Number(process.env.WHATSAPP_OPERATION_WAIT_TIMEOUT_MS || 5000)
const OPERATION_TIMEOUT_MS = Number(process.env.WHATSAPP_OPERATION_TIMEOUT_MS || 30000)
const STARTUP_TIMEOUT_MS = Number(process.env.WHATSAPP_STARTUP_TIMEOUT_MS || 120000)
const INITIALIZATION_CANCEL_GRACE_MS = Number(process.env.WHATSAPP_INITIALIZATION_CANCEL_GRACE_MS || 2000)
const CHAT_LIST_CACHE_MS = Number(process.env.WHATSAPP_CHAT_LIST_CACHE_MS || 10000)
const CHAT_METADATA_CACHE_MS = Number(process.env.WHATSAPP_CHAT_METADATA_CACHE_MS || 10 * 60 * 1000)
const CHAT_CONTACT_NAMES_CACHE_MS = Number(process.env.WHATSAPP_CHAT_CONTACT_NAMES_CACHE_MS || 2 * 60 * 1000)
const CHAT_METADATA_LIMIT = Number(process.env.WHATSAPP_CHAT_METADATA_LIMIT || 30)
const CHAT_METADATA_TIMEOUT_MS = Number(process.env.WHATSAPP_CHAT_METADATA_TIMEOUT_MS || 8000)
const AVATAR_MAX_BYTES = Number(process.env.WHATSAPP_AVATAR_MAX_BYTES || 5 * 1024 * 1024)
const MAX_CACHE_ENTRIES = Number(process.env.WHATSAPP_MAX_CACHE_ENTRIES || 1000)
const MAX_MESSAGES_WITH_MEDIA = Number(process.env.WHATSAPP_MAX_MESSAGES_WITH_MEDIA || 20)
const MAX_MEDIA_RESPONSE_BYTES = Number(process.env.WHATSAPP_MAX_MEDIA_RESPONSE_BYTES || 30 * 1024 * 1024)
const PUPPETEER_ACTION_TIMEOUT_MS = Number(process.env.WHATSAPP_ACTION_TIMEOUT_MS || 20000)

function setBoundedMap(map, key, value, maxEntries = MAX_CACHE_ENTRIES) {
  if (!map || !key) return
  if (map.has(key)) map.delete(key)
  map.set(key, value)
  while (map.size > maxEntries) {
    const oldest = map.keys().next().value
    if (oldest === undefined) break
    map.delete(oldest)
  }
}

const ALLOWED_MEDIA_HOST_SUFFIXES = [
  '.whatsapp.net',
  '.whatsapp.com',
  '.fbcdn.net',
  '.fbsbx.com',
  '.cdninstagram.com',
]

function isAllowedWhatsAppMediaUrl(parsedUrl) {
  if (!parsedUrl || parsedUrl.protocol !== 'https:') return false
  const host = String(parsedUrl.hostname || '').trim().toLowerCase().replace(/\.$/, '')
  if (!host || host === 'localhost' || net.isIP(host) !== 0) return false
  return ALLOWED_MEDIA_HOST_SUFFIXES.some((suffix) => host === suffix.slice(1) || host.endsWith(suffix))
}

const app = express()
app.use(express.json({ limit: '40mb' }))

const sessions = new Map()
const CONFIG_FILE = path.join(DATA_DIR, 'config.json')
let configuration = { proxyUrl: '' }

async function loadConfiguration() {
  try {
    const raw = await fs.readFile(CONFIG_FILE, 'utf8')
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed.proxyUrl === 'string') {
      configuration.proxyUrl = parsed.proxyUrl.trim()
    }
  } catch {
    // No persisted config yet.
  }
}

async function saveConfiguration() {
  try {
    await fs.mkdir(DATA_DIR, { recursive: true })
    await fs.writeFile(CONFIG_FILE, JSON.stringify({ proxyUrl: configuration.proxyUrl || '' }, null, 2), 'utf8')
  } catch (error) {
    console.error('Failed to persist WhatsApp configuration:', error.message)
  }
}

// Configuration is awaited inside main() before app.listen().

function createState() {
  return {
    status: 'disconnected',
    qr: '',
    qrDataUrl: '',
    loadingPercent: 0,
    loadingMessage: '',
    account: null,
    lastError: '',
    updatedAt: new Date().toISOString(),
  }
}

function normalizeSessionId(value) {
  const sessionId = String(value || '').trim()
  if (!/^[-_a-zA-Z0-9]+$/.test(sessionId)) throw new Error('invalid session id')
  return sessionId
}

function getSession(value) {
  const id = normalizeSessionId(value)
  if (!sessions.has(id)) {
    sessions.set(id, {
      id,
      client: null,
      initialization: null,
      localProxyUrl: '',
      operation: Promise.resolve(),
      lifecycleBusy: false,
      startupTimer: null,
      chatListPromise: null,
      chatMetadataPromise: null,
      chatContactNamesPromise: null,
      chatCache: { items: [], loadedAt: 0, metadataLoadedAt: 0, contactNamesLoadedAt: 0, metadata: new Map() },
      avatarUrlCache: new Map(),
      state: createState(),
    })
  }
  return sessions.get(id)
}

function updateState(session, patch) {
  Object.assign(session.state, patch, { updatedAt: new Date().toISOString() })
}

function withTimeout(promise, timeoutMs, label) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs)
  })
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => clearTimeout(timer))
}

function queueOperation(session, label, task) {
  if (session.lifecycleBusy) {
    const conflict = new Error('当前账号正在连接或退出，请稍候几秒再试')
    conflict.statusCode = 409
    return Promise.reject(conflict)
  }
  session.lifecycleBusy = true
  const previous = session.operation
  const current = (async () => {
    try {
      await previous.catch(() => undefined)
      return await withTimeout(Promise.resolve().then(task), OPERATION_TIMEOUT_MS, `${label} operation`)
    } finally {
      session.lifecycleBusy = false
    }
  })()
  session.operation = current.catch(() => undefined)
  return current
}

function clearStartupTimer(session) {
  if (session.startupTimer) clearTimeout(session.startupTimer)
  session.startupTimer = null
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

async function killProfileProcesses(session) {
  const profileDir = path.join(DATA_DIR, 'auth', `session-${session.id}`)
  let entries = []
  try { entries = await fs.readdir('/proc') } catch { return }
  await Promise.all(entries.filter((entry) => /^\d+$/.test(entry)).map(async (entry) => {
    const pid = Number(entry)
    if (!pid || pid === process.pid) return
    try {
      const commandLine = await fs.readFile(`/proc/${entry}/cmdline`, 'utf8')
      const args = commandLine.split('\0')
      if (!args.includes(`--user-data-dir=${profileDir}`)) return
      process.kill(pid, 'SIGKILL')
    } catch { /* Processes can exit while /proc is being scanned. */ }
  }))
}

function scheduleStartupTimer(session, client) {
  clearStartupTimer(session)
  session.startupTimer = setTimeout(() => {
    if (session.client !== client || !['initializing', 'loading', 'authenticated'].includes(session.state.status)) return
    updateState(session, { status: 'error', lastError: 'WhatsApp Web 启动超时，请重试或清除登录状态' })
    void postWebhook(session, 'status', { ...session.state })
    void destroyClient(session)
  }, STARTUP_TIMEOUT_MS)
}

function resetChatCache(session) {
  session.chatListPromise = null
  session.chatMetadataPromise = null
  session.chatContactNamesPromise = null
  session.chatCache = { items: [], loadedAt: 0, metadataLoadedAt: 0, contactNamesLoadedAt: 0, metadata: new Map() }
  session.avatarUrlCache = new Map()
}

function invalidateChatList(session) {
  session.chatCache.loadedAt = 0
}

function requireInternalSecret(req, res, next) {
  const provided = String(req.header('x-whatsapp-secret') || '')
  if (!INTERNAL_SECRET || !provided) {
    return res.status(401).json({ error: 'unauthorized' })
  }
  const expectedBuf = Buffer.from(INTERNAL_SECRET, 'utf8')
  const providedBuf = Buffer.from(provided, 'utf8')
  if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    return res.status(401).json({ error: 'unauthorized' })
  }
  next()
}

async function postWebhook(session, type, payload = {}) {
  if (!WEBHOOK_URL || !INTERNAL_SECRET) return
  try {
    const response = await fetch(WEBHOOK_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-whatsapp-secret': INTERNAL_SECRET,
      },
      body: JSON.stringify({ sessionId: session.id, type, payload, occurredAt: new Date().toISOString() }),
      signal: AbortSignal.timeout(20000),
    })
    if (!response.ok) console.error(`WhatsApp webhook failed: ${response.status} ${await response.text()}`)
  } catch (error) {
    console.error(`WhatsApp webhook error (${session.id}):`, error.message)
  }
}

function serializeId(value) {
  if (!value) return ''
  if (typeof value === 'string') return value
  return value._serialized || ''
}

async function resolveAlternateContactIds(client, contactId) {
  const candidates = []
  const seen = new Set()
  const push = (id) => {
    const v = String(id || '').trim()
    if (v && !seen.has(v)) {
      seen.add(v)
      candidates.push(v)
    }
  }
  push(contactId)
  if (!client || !contactId) return candidates
  try {
    if (typeof client.getContactLidAndPhone === 'function') {
      const mappings = await withTimeout(client.getContactLidAndPhone([contactId]), 4000, 'lid lookup')
      if (Array.isArray(mappings)) {
        for (const item of mappings) {
          if (item?.pn) push(item.pn)
          if (item?.lid) push(item.lid)
        }
      }
    }
  } catch {
    // ignore mapping lookup failures
  }
  try {
    const contact = await withTimeout(client.getContactById(contactId), 4000, 'contact lookup')
    if (contact) {
      push(serializeId(contact.id))
      if (contact.number) push(`${String(contact.number).replace(/\D/g, '')}@c.us`)
    }
  } catch {
    // ignore contact lookup failures
  }
  return candidates
}

async function safeProfilePic(client, contactId) {
  if (!client || !contactId) return ''
  const candidates = await resolveAlternateContactIds(client, contactId)
  for (const candidate of candidates) {
    try {
      const pic = await withTimeout(client.getProfilePicUrl(candidate), 5000, 'profile pic url')
      if (pic) return pic
    } catch (error) {
      console.warn(`getProfilePicUrl failed (${candidate}):`, readableError(error))
    }
  }
  // Fallback: inspect WhatsApp Web Store.ProfilePicThumb directly
  const page = client?.pupPage
  if (page) {
    try {
      const storePic = await withTimeout(page.evaluate(async (ids) => {
        if (!window.Store?.ProfilePicThumb || !window.Store?.WidFactory) return ''
        for (const rawId of ids) {
          try {
            const wid = window.Store.WidFactory.createWid(rawId)
            const thumb = window.Store.ProfilePicThumb.get(wid) || await window.Store.ProfilePicThumb.find(wid)
            const url = thumb?.eurl || thumb?.imgFull || thumb?.img || ''
            if (url && typeof url === 'string' && url.startsWith('http')) return url
          } catch {
            // continue trying next candidate
          }
        }
        return ''
      }, candidates), 5000, 'store profile pic')
      if (storePic) return storePic
    } catch {
      // ignore store fallback failure
    }
  }
  return ''
}

function downloadBinaryViaHttpProxy(targetUrl, proxyUrl, maxBytes, timeoutMs, redirectsLeft = 3) {
  return new Promise((resolve, reject) => {
    let target
    try {
      target = new URL(targetUrl)
    } catch (error) {
      return reject(error)
    }
    if (!isAllowedWhatsAppMediaUrl(target)) {
      return reject(new Error('blocked disallowed avatar URL'))
    }
    const useHttps = target.protocol === 'https:'
    const targetPort = Number(target.port || (useHttps ? 443 : 80))

    const handleResponse = (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirectsLeft > 0) {
        res.resume()
        let nextUrl
        try {
          nextUrl = new URL(res.headers.location, targetUrl).toString()
        } catch (error) {
          return reject(error)
        }
        downloadBinaryViaHttpProxy(nextUrl, proxyUrl, maxBytes, timeoutMs, redirectsLeft - 1).then(resolve, reject)
        return
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume()
        const err = new Error(`avatar http ${res.statusCode}`)
        err.statusCode = res.statusCode
        return reject(err)
      }
      const chunks = []
      let total = 0
      res.on('data', (chunk) => {
        total += chunk.length
        if (total > maxBytes) {
          res.destroy()
          return reject(new Error('avatar is too large'))
        }
        chunks.push(chunk)
      })
      res.on('end', () => {
        const buffer = Buffer.concat(chunks)
        resolve({
          data: buffer.toString('base64'),
          mimetype: String(res.headers['content-type'] || 'image/jpeg').split(';')[0].trim() || 'image/jpeg',
        })
      })
      res.on('error', reject)
    }

    if (proxyUrl && /^https?:\/\//i.test(proxyUrl)) {
      let proxyParsed
      try {
        proxyParsed = new URL(proxyUrl)
      } catch {
        proxyParsed = null
      }
      if (proxyParsed) {
        const proxyHeaders = { Host: `${target.hostname}:${targetPort}` }
        if (proxyParsed.username || proxyParsed.password) {
          const auth = Buffer.from(`${decodeURIComponent(proxyParsed.username)}:${decodeURIComponent(proxyParsed.password)}`).toString('base64')
          proxyHeaders['Proxy-Authorization'] = `Basic ${auth}`
        }
        const proxyMod = proxyParsed.protocol === 'https:' ? https : http
        const connectReq = proxyMod.request({
          host: proxyParsed.hostname,
          port: Number(proxyParsed.port || (proxyParsed.protocol === 'https:' ? 443 : 80)),
          method: 'CONNECT',
          path: `${target.hostname}:${targetPort}`,
          headers: proxyHeaders,
          timeout: timeoutMs,
        })
        connectReq.on('timeout', () => {
          connectReq.destroy(new Error('proxy connect timeout'))
        })
        connectReq.on('error', reject)
        connectReq.on('connect', (connectRes, socket) => {
          if (connectRes.statusCode !== 200) {
            socket.destroy()
            return reject(new Error(`proxy CONNECT ${connectRes.statusCode}`))
          }
          const reqMod = useHttps ? https : http
          const req = reqMod.request({
            hostname: target.hostname,
            port: targetPort,
            path: `${target.pathname}${target.search}`,
            method: 'GET',
            agent: false,
            createConnection: () => (useHttps ? tls.connect({ socket, servername: target.hostname }) : socket),
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
            },
            timeout: timeoutMs,
          }, handleResponse)
          req.on('timeout', () => {
            socket.destroy()
            req.destroy(new Error('avatar download timeout'))
          })
          req.on('error', (err) => {
            socket.destroy()
            reject(err)
          })
          req.end()
        })
        connectReq.end()
        return
      }
    }

    const reqMod = useHttps ? https : http
    const req = reqMod.request({
      hostname: target.hostname,
      port: targetPort,
      path: `${target.pathname}${target.search}`,
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
      timeout: timeoutMs,
    }, handleResponse)
    req.on('timeout', () => req.destroy(new Error('avatar download timeout')))
    req.on('error', reject)
    req.end()
  })
}

async function fetchProfilePicData(session, contactId) {
  const proxyUrl = session.localProxyUrl || configuration.proxyUrl || ''
  let usedCached = false
  let sourceUrl = session.avatarUrlCache?.get(contactId) || ''
  if (sourceUrl) {
    usedCached = true
  } else {
    sourceUrl = await safeProfilePic(session.client, contactId)
  }
  if (!sourceUrl) return null
  setBoundedMap(session.avatarUrlCache, contactId, sourceUrl)

  const attemptDownload = async (urlToFetch) => {
    // Primary path: Node download through local proxy-chain / HTTP proxy (bypasses browser CORS/CSP and respects proxy)
    try {
      const downloaded = await downloadBinaryViaHttpProxy(urlToFetch, proxyUrl, AVATAR_MAX_BYTES, CHAT_METADATA_TIMEOUT_MS)
      if (downloaded?.data) return { ...downloaded, sourceUrl: urlToFetch }
    } catch (error) {
      if (error?.statusCode === 403 || error?.statusCode === 404 || error?.statusCode === 410) {
        throw error
      }
      console.warn(`Proxied avatar download failed (${session.id}/${contactId}):`, error.message)
    }
    // Secondary fallback: browser img canvas capture inside web.whatsapp.com (works even when CORS blocks fetch())
    const page = session.client?.pupPage
    if (page) {
      try {
        const result = await withTimeout(page.evaluate(async ({ url, maxBytes }) => {
          const response = await fetch(url)
          if (!response.ok) throw new Error(`avatar request failed: ${response.status}`)
          const buffer = await response.arrayBuffer()
          if (buffer.byteLength > maxBytes) throw new Error('avatar is too large')
          const bytes = new Uint8Array(buffer)
          let binary = ''
          for (let offset = 0; offset < bytes.length; offset += 0x8000) {
            binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
          }
          return {
            data: btoa(binary),
            mimetype: response.headers.get('content-type') || 'image/jpeg',
          }
        }, { url: urlToFetch, maxBytes: AVATAR_MAX_BYTES }), CHAT_METADATA_TIMEOUT_MS, 'avatar download')
        return { ...result, sourceUrl: urlToFetch }
      } catch (error) {
        console.warn(`Browser avatar download failed (${session.id}/${contactId}):`, error.message)
      }
    }
    return null
  }

  try {
    const result = await attemptDownload(sourceUrl)
    if (result) return result
  } catch (error) {
    // Evict expired signed URL (403/404/410) and re-query WhatsApp once
    if (usedCached) {
      session.avatarUrlCache?.delete(contactId)
      const freshUrl = await safeProfilePic(session.client, contactId)
      if (freshUrl && freshUrl !== sourceUrl) {
        session.avatarUrlCache?.set(contactId, freshUrl)
        try {
          return await attemptDownload(freshUrl)
        } catch (retryError) {
          console.warn(`Avatar retry failed (${session.id}/${contactId}):`, retryError.message)
        }
      }
    } else {
      console.warn(`Avatar download failed (${session.id}/${contactId}):`, error.message)
    }
  }
  return null
}

async function serializeMessage(session, message, includeMedia = false, includeContact = true) {
  const payload = {
    id: serializeId(message.id),
    chatId: message.fromMe ? message.to : message.from,
    from: message.from,
    to: message.to,
    author: message.author || '',
    fromMe: Boolean(message.fromMe),
    body: message.body || '',
    type: message.type || 'chat',
    timestamp: message.timestamp || Math.floor(Date.now() / 1000),
    hasMedia: Boolean(message.hasMedia),
    ack: message.ack,
    senderName: message._data?.notifyName || message._data?.sender?.pushname || '',
  }
  if (includeMedia && message.hasMedia) {
    try {
      const media = await withTimeout(message.downloadMedia(), PUPPETEER_ACTION_TIMEOUT_MS, 'download media')
      if (media?.data && Buffer.byteLength(media.data, 'base64') <= MAX_WEBHOOK_MEDIA_BYTES) {
        payload.media = {
          data: media.data,
          mimetype: media.mimetype || 'application/octet-stream',
          filename: media.filename || message._data?.filename || `whatsapp-${payload.timestamp}`,
        }
      } else if (media?.data) {
        payload.mediaSkipped = 'media_too_large'
      }
    } catch (error) {
      payload.mediaSkipped = error.message
    }
  }
  if (includeContact) {
    try {
      const contact = await message.getContact()
      payload.senderName = contact.pushname || contact.name || contact.shortName || contact.number || payload.author || payload.from
      payload.senderNumber = contact.number || ''
      payload.senderProfilePicUrl = await safeProfilePic(session.client, serializeId(contact.id))
    } catch {
      payload.senderName = payload.author || payload.from
    }
  } else if (!payload.senderName) {
    payload.senderName = payload.author || payload.from
  }
  if (message.hasQuotedMsg) {
    try {
      const quoted = await message.getQuotedMessage()
      if (quoted) {
        payload.quotedMessageId = serializeId(quoted.id)
        payload.quotedMessageBody = quoted.body || quoted._data?.caption || ''
        payload.quotedMessageFromMe = Boolean(quoted.fromMe)
        try {
          const quotedContact = await quoted.getContact()
          payload.quotedMessageSenderName = quoted.fromMe
            ? (session.state.account?.pushname || '你')
            : (quotedContact.pushname || quotedContact.name || quotedContact.shortName || quotedContact.number || quoted.author || quoted.from)
        } catch {
          payload.quotedMessageSenderName = quoted.fromMe ? (session.state.account?.pushname || '你') : (quoted.author || quoted.from || '')
        }
      }
    } catch (error) {
      payload.quotedMessageError = error.message
    }
  }
  return payload
}

async function closeLocalProxy(session) {
  if (!session.localProxyUrl) return
  try {
    await withTimeout(proxyChain.closeAnonymizedProxy(session.localProxyUrl, true), CLIENT_SHUTDOWN_TIMEOUT_MS, 'proxy shutdown')
  } catch (error) {
    console.error(`Failed to close proxy (${session.id}):`, error.message)
  } finally {
    session.localProxyUrl = ''
  }
}

async function destroyClient(session) {
  clearStartupTimer(session)
  const active = session.client
  const initialization = session.initialization
  session.client = null
  session.initialization = null
  resetChatCache(session)
  if (active) {
    if (!active.pupBrowser && initialization) {
      await Promise.race([initialization.catch(() => undefined), delay(INITIALIZATION_CANCEL_GRACE_MS)])
    }
    try {
      await withTimeout(active.destroy(), CLIENT_SHUTDOWN_TIMEOUT_MS, 'client destroy')
    } catch (error) {
      console.error(`Destroy failed (${session.id}):`, error.message)
      try {
        const browserProcess = active.pupBrowser?.process?.()
        if (browserProcess && !browserProcess.killed) browserProcess.kill('SIGKILL')
      } catch (killError) {
        console.error(`Force kill failed (${session.id}):`, killError.message)
      }
    }
  }
  await killProfileProcesses(session)
  await closeLocalProxy(session)
}

async function clearAuthProfile(session) {
  const profileDir = path.join(DATA_DIR, 'auth', `session-${session.id}`)
  try {
    await fs.rm(profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
  } catch (error) {
    console.error(`Auth profile cleanup failed (${session.id}):`, error.message)
    throw error
  }
}

async function migrateLegacyAdminSession(session) {
  if (session.id !== 'user-1') return
  const legacy = path.join(DATA_DIR, 'auth', 'session-yaerp')
  const target = path.join(DATA_DIR, 'auth', `session-${session.id}`)
  try {
    await fs.access(target)
  } catch {
    try { await fs.rename(legacy, target) } catch { /* No legacy session. */ }
  }
}

async function clearStaleProfileLocks(session) {
  await migrateLegacyAdminSession(session)
  const profileDir = path.join(DATA_DIR, 'auth', `session-${session.id}`)
  await Promise.all(['SingletonLock', 'SingletonCookie', 'SingletonSocket'].map(async (name) => {
    try { await fs.rm(path.join(profileDir, name), { force: true }) } catch { /* Missing locks are expected. */ }
  }))
}

async function prepareProxy(session) {
  await closeLocalProxy(session)
  if (!configuration.proxyUrl) return ''
  session.localProxyUrl = await proxyChain.anonymizeProxy(configuration.proxyUrl)
  return session.localProxyUrl
}

async function accountSnapshot(session, client) {
  const info = client.info
  if (!info) return null
  const wid = serializeId(info.wid)
  let about = ''
  try {
    const contact = await client.getContactById(wid)
    about = await contact.getAbout() || ''
  } catch { /* Privacy settings may hide the about text. */ }
  return {
    wid,
    pushname: info.pushname || '',
    platform: info.platform || '',
    profilePicUrl: await safeProfilePic(client, wid),
    about,
  }
}

function bindClientEvents(session, client) {
  const active = () => session.client === client
  client.on('loading_screen', (percent, message) => {
    if (!active()) return
    updateState(session, { status: 'loading', loadingPercent: Number(percent || 0), loadingMessage: message || '' })
    void postWebhook(session, 'status', { ...session.state, qr: undefined, qrDataUrl: undefined })
  })
  client.on('qr', async (qr) => {
    try {
      if (!active()) return
      const qrDataUrl = await QRCode.toDataURL(qr, { margin: 1, width: 360 })
      if (!active()) return
      clearStartupTimer(session)
      updateState(session, { status: 'qr', qr, qrDataUrl, lastError: '' })
      void postWebhook(session, 'status', { ...session.state, qr: undefined })
    } catch (error) {
      console.error(`QR event failed (${session.id}):`, readableError(error))
    }
  })
  client.on('authenticated', () => {
    if (!active()) return
    updateState(session, { status: 'authenticated', qr: '', qrDataUrl: '', lastError: '' })
    void postWebhook(session, 'status', { ...session.state })
  })
  client.on('auth_failure', (message) => {
    if (!active()) return
    clearStartupTimer(session)
    updateState(session, { status: 'auth_failure', lastError: String(message || 'authentication failed') })
    void postWebhook(session, 'status', { ...session.state })
    void destroyClient(session)
  })
  client.on('ready', async () => {
    try {
      if (!active()) return
      const account = await accountSnapshot(session, client)
      if (!active()) return
      clearStartupTimer(session)
      resetChatCache(session)
      // Defensively guard window.WWebJS.sendSeen against WhatsApp Web markedUnread crashes
      if (client.pupPage) {
        await client.pupPage.evaluate(() => {
          if (window.WWebJS && typeof window.WWebJS.sendSeen === 'function' && !window.WWebJS.__yaerpSendSeenPatched) {
            const originalSendSeen = window.WWebJS.sendSeen
            window.WWebJS.sendSeen = async function patchedSendSeen(chatId) {
              try {
                return await originalSendSeen.call(this, chatId)
              } catch (err) {
                if (/markedUnread|Cannot read properties of undefined/i.test(String(err?.message || err))) {
                  return true
                }
                throw err
              }
            }
            window.WWebJS.__yaerpSendSeenPatched = true
          }
        }).catch(() => undefined)
      }
      updateState(session, {
        status: 'ready', qr: '', qrDataUrl: '', loadingPercent: 100, loadingMessage: '', lastError: '',
        account,
      })
      void postWebhook(session, 'status', { ...session.state })
    } catch (error) {
      console.error(`Ready event failed (${session.id}):`, readableError(error))
    }
  })
  client.on('change_state', (state) => active() && void postWebhook(session, 'session_state', { state }))
  client.on('disconnected', (reason) => {
    if (!active()) return
    clearStartupTimer(session)
    updateState(session, { status: 'disconnected', account: null, lastError: String(reason || '') })
    void postWebhook(session, 'status', { ...session.state })
    void destroyClient(session)
  })
  client.on('message', async (message) => {
    try {
      if (!active()) return
      invalidateChatList(session)
      void postWebhook(session, 'message', await serializeMessage(session, message, true))
    } catch (error) {
      console.error(`Message event failed (${session.id}):`, readableError(error))
    }
  })
  client.on('message_create', async (message) => {
    try {
      if (active() && message.fromMe) {
        invalidateChatList(session)
        void postWebhook(session, 'message_create', await serializeMessage(session, message, false))
      }
    } catch (error) {
      console.error(`Message create event failed (${session.id}):`, readableError(error))
    }
  })
  client.on('message_ack', (message, ack) => active() && void postWebhook(session, 'message_ack', {
    id: serializeId(message.id),
    chatId: message.fromMe ? message.to : message.from,
    ack,
  }))
  client.on('message_edit', (message, newBody, previousBody) => {
    if (!active()) return
    void serializeMessage(session, message, false)
      .then((payload) => postWebhook(session, 'message_edit', {
        ...payload, body: String(newBody || ''), previousBody: String(previousBody || ''),
      }))
      .catch((error) => console.error(`Message edit event failed (${session.id}):`, readableError(error)))
  })
  client.on('message_revoke_everyone', (after, before) => active() && void postWebhook(session, 'message_revoke', {
    id: serializeId(after?.id), beforeId: serializeId(before?.id), chatId: after?.from || before?.from || '',
  }))
}

async function startSession(session) {
  await destroyClient(session)
  await clearStaleProfileLocks(session)
  updateState(session, { status: 'initializing', qr: '', qrDataUrl: '', loadingPercent: 0, loadingMessage: '', lastError: '' })
  const proxyUrl = await prepareProxy(session)
  const args = [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disk-cache-size=52428800',
    '--media-cache-size=52428800',
  ]
  if (proxyUrl) args.push(`--proxy-server=${proxyUrl}`)

  const client = new Client({
    authStrategy: new LocalAuth({ clientId: session.id, dataPath: `${DATA_DIR}/auth` }),
    puppeteer: { headless: true, executablePath: CHROMIUM_PATH, args },
  })
  session.client = client
  bindClientEvents(session, client)
  scheduleStartupTimer(session, client)
  const initialization = client.initialize()
  session.initialization = initialization
  initialization.then(() => {
    if (session.initialization === initialization) session.initialization = null
  }).catch((error) => {
    if (session.client !== client) return
    if (session.initialization === initialization) session.initialization = null
    clearStartupTimer(session)
    updateState(session, { status: 'error', lastError: error.message })
    void postWebhook(session, 'status', { ...session.state })
    void destroyClient(session)
  })
  return session.state
}

function requireSession(req, res, next) {
  try {
    req.whatsappSession = getSession(req.params.sessionId)
    next()
  } catch (error) {
    res.status(400).json({ error: error.message })
  }
}

function requireReady(req, res, next) {
  const session = req.whatsappSession
  if (!session?.client || session.state.status !== 'ready') return res.status(409).json({ error: 'WhatsApp account is not ready' })
  next()
}

function serializeChatBasic(chat) {
  const lastMessage = chat.lastMessage
  return {
    id: serializeId(chat.id),
    name: chat.name || chat.formattedTitle || serializeId(chat.id),
    isGroup: Boolean(chat.isGroup),
    unreadCount: chat.unreadCount || 0,
    timestamp: chat.timestamp || lastMessage?.timestamp || 0,
    pinned: Boolean(chat.pinned),
    archived: Boolean(chat.archived),
    isMuted: Boolean(chat.isMuted),
    lastMessage: lastMessage?.body || '',
  }
}

function readableError(error, fallback = 'WhatsApp Web operation failed') {
  const message = String(error?.message || error || '').trim()
  return message.length > 2 ? message : fallback
}

function comparableChatId(value) {
  const serialized = serializeId(value).trim().toLowerCase()
  const [local = '', server = ''] = serialized.split('@')
  return { serialized, local: local.split(':')[0], server }
}

function chatIdMatches(left, right) {
  const a = comparableChatId(left)
  const b = comparableChatId(right)
  if (!a.serialized || !b.serialized) return false
  if (a.serialized === b.serialized) return true
  return Boolean(a.local && b.local && a.local === b.local && (!a.server || !b.server || a.server === b.server))
}

function serializeContactAsChat(contact) {
  const id = serializeId(contact.id)
  return {
    id,
    name: contact.name || contact.pushname || contact.shortName || contact.number || id,
    isGroup: false,
    unreadCount: 0,
    timestamp: 0,
    pinned: false,
    archived: false,
    isMuted: false,
    lastMessage: '',
    profilePicUrl: '',
    about: '',
    description: '',
    participantCount: 0,
  }
}

async function getContactChatFallback(session, limit) {
  const contacts = await withTimeout(session.client.getContacts(), 20000, 'get contacts')
  return contacts
    .filter((contact) => contact.isWAContact && !contact.isMe && serializeId(contact.id))
    .slice(0, limit)
    .map(serializeContactAsChat)
}

function isGenericChatName(name, chatId) {
  const normalizedName = String(name || '').trim().toLowerCase()
  const comparable = comparableChatId(chatId)
  if (!normalizedName) return true
  if (normalizedName === comparable.serialized || normalizedName === comparable.local) return true
  return normalizedName.replace(/[^a-z0-9]+/g, '') === comparable.local.replace(/[^a-z0-9]+/g, '')
}

function refreshChatContactNames(session, force = false) {
  if (session.chatContactNamesPromise || session.state.status !== 'ready') return session.chatContactNamesPromise
  if (!force && Date.now() - session.chatCache.contactNamesLoadedAt < CHAT_CONTACT_NAMES_CACHE_MS) return null

  const client = session.client
  session.chatContactNamesPromise = withTimeout(client.getContacts(), 20000, 'refresh chat contact names').then((contacts) => {
    if (session.client !== client || session.state.status !== 'ready') return
    const names = new Map()
    contacts.forEach((contact) => {
      if (contact.isMe || !serializeId(contact.id)) return
      const explicitName = String(contact.name || contact.pushname || contact.shortName || '').trim()
      const fallbackName = String(contact.number || '').trim()
      const candidate = explicitName || fallbackName
      if (!candidate) return
      const comparable = comparableChatId(contact.id)
      const keys = [comparable.serialized, comparable.local, fallbackName.toLowerCase()].filter(Boolean)
      keys.forEach((key) => names.set(key, { name: candidate, explicit: Boolean(explicitName) }))
    })

    session.chatCache.items = session.chatCache.items.map((item) => {
      if (item.isGroup) return item
      const comparable = comparableChatId(item.id)
      const match = names.get(comparable.serialized) || names.get(comparable.local)
      if (!match || (!match.explicit && !isGenericChatName(item.name, item.id))) return item
      const nextItem = { ...item, name: match.name }
      session.chatCache.metadata.set(item.id, {
        ...(session.chatCache.metadata.get(item.id) || {}),
        name: match.name,
      })
      return nextItem
    })
    session.chatCache.contactNamesLoadedAt = Date.now()
  }).catch((error) => {
    console.error(`Chat contact name refresh failed (${session.id}):`, error.message)
  }).finally(() => {
    session.chatContactNamesPromise = null
  })
  return session.chatContactNamesPromise
}

async function resolveChat(session, chatId) {
  let directError = null
  try {
    const direct = await session.client.getChatById(chatId)
    if (direct) return direct
  } catch (error) {
    directError = error
  }
  try {
    const chats = await withTimeout(session.client.getChats(), 20000, 'resolve chat list')
    const matched = chats.find((chat) => chatIdMatches(chat.id, chatId))
    if (matched) return matched
  } catch (error) {
    if (!directError) directError = error
  }
  if (directError) console.error(`Chat resolution failed (${session.id}/${chatId}):`, readableError(directError))
  return null
}

async function enrichChat(session, chat) {
  const basic = serializeChatBasic(chat)
  basic.profilePicUrl = await safeProfilePic(session.client, basic.id)
  if (basic.profilePicUrl) setBoundedMap(session.avatarUrlCache, basic.id, basic.profilePicUrl)
  basic.about = ''
  basic.description = ''
  basic.participantCount = 0
  if (chat.isGroup) {
    basic.description = chat.description || ''
    basic.participantCount = Array.isArray(chat.participants) ? chat.participants.length : 0
  } else {
    try {
      const contact = await chat.getContact()
      basic.name = contact.name || contact.pushname || contact.shortName || contact.number || basic.name
      basic.about = await contact.getAbout() || ''
    } catch { /* Contact about may be private. */ }
  }
  return basic
}

function mergeChatMetadata(session, items) {
  return items.map((item) => ({ ...item, ...(session.chatCache.metadata.get(item.id) || {}) }))
}

function refreshChatMetadata(session, chats) {
  if (session.chatMetadataPromise || session.state.status !== 'ready') return session.chatMetadataPromise
  const client = session.client
  const selected = chats.slice(0, Math.max(0, CHAT_METADATA_LIMIT))
  session.chatMetadataPromise = mapWithConcurrency(selected, 2, async (chat) => {
    if (session.client !== client || session.state.status !== 'ready') return
    try {
      const enriched = await withTimeout(enrichChat(session, chat), CHAT_METADATA_TIMEOUT_MS, `chat metadata ${serializeId(chat.id)}`)
      const { id, name, isGroup, unreadCount, timestamp, pinned, archived, isMuted, lastMessage, ...metadata } = enriched
      setBoundedMap(session.chatCache.metadata, id, { ...metadata, name })
    } catch (error) {
      console.error(`Chat metadata refresh failed (${session.id}/${serializeId(chat.id)}):`, error.message)
    }
  }).then(() => {
    if (session.client !== client) return
    session.chatCache.metadataLoadedAt = Date.now()
    session.chatCache.items = mergeChatMetadata(session, session.chatCache.items)
  }).catch((error) => {
    console.error(`Chat metadata batch failed (${session.id}):`, error.message)
  }).finally(() => {
    session.chatMetadataPromise = null
  })
  return session.chatMetadataPromise
}

async function getChatList(session, limit, waitForMetadata = false, forceContactNames = false) {
  const now = Date.now()
  if (session.chatCache.items.length > 0 && now - session.chatCache.loadedAt < CHAT_LIST_CACHE_MS) {
    if (waitForMetadata) {
      const namesRefresh = refreshChatContactNames(session, forceContactNames)
      if (namesRefresh) await namesRefresh
    }
    return mergeChatMetadata(session, session.chatCache.items).slice(0, limit)
  }
  if (!session.chatListPromise) {
    const client = session.client
    session.chatListPromise = withTimeout(client.getChats(), 20000, 'get chats').then(async (chats) => {
      if (session.client !== client) return []
      if (chats.length === 0) {
        const contacts = await getContactChatFallback(session, limit)
        session.chatCache.items = contacts
        session.chatCache.loadedAt = Date.now()
        return contacts
      }
      const selected = chats.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)).slice(0, Math.max(limit, 200))
      session.chatCache.items = mergeChatMetadata(session, selected.map(serializeChatBasic))
      session.chatCache.loadedAt = Date.now()
      const namesRefresh = refreshChatContactNames(session, forceContactNames)
      const pendingMetadata = []
      if (namesRefresh) pendingMetadata.push(namesRefresh)
      if (Date.now() - session.chatCache.metadataLoadedAt >= CHAT_METADATA_CACHE_MS) {
        const refresh = refreshChatMetadata(session, selected)
        if (refresh) pendingMetadata.push(refresh)
      }
      if (waitForMetadata && pendingMetadata.length > 0) await Promise.all(pendingMetadata)
      return session.chatCache.items
    }).catch(async (error) => {
      if (session.chatCache.items.length === 0) {
        try {
          const contacts = await getContactChatFallback(session, limit)
          session.chatCache.items = contacts
          session.chatCache.loadedAt = Date.now()
          return contacts
        } catch (fallbackError) {
          throw new Error(`无法读取 WhatsApp 会话，请重新连接后重试：${readableError(error, readableError(fallbackError))}`)
        }
      }
      console.error(`Chat list refresh failed, serving cache (${session.id}):`, error.message)
      session.chatCache.loadedAt = Date.now()
      return session.chatCache.items
    }).finally(() => {
      session.chatListPromise = null
    })
  }
  const items = await session.chatListPromise
  return mergeChatMetadata(session, items).slice(0, limit)
}

async function mapWithConcurrency(items, limit, mapper) {
  const result = new Array(items.length)
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++
      result[index] = await mapper(items[index], index)
    }
  })
  await Promise.all(workers)
  return result
}

app.get('/health', (_req, res) => res.json({ ok: true, sessions: sessions.size }))
app.use(requireInternalSecret)

app.post('/configure', async (req, res, next) => {
  try {
    configuration.proxyUrl = String(req.body.proxyUrl || '').trim()
    await saveConfiguration()
    res.json({ ok: true, proxyConfigured: Boolean(configuration.proxyUrl) })
  } catch (error) { next(error) }
})
app.get('/sessions', (_req, res) => res.json(Array.from(sessions.values()).map((session) => ({ sessionId: session.id, ...session.state, qr: undefined }))))
app.get('/sessions/:sessionId/status', (req, res) => {
  let id
  try {
    id = normalizeSessionId(req.params.sessionId)
  } catch (error) {
    return res.status(400).json({ error: error.message })
  }
  const session = sessions.get(id)
  if (!session) {
    return res.json({ ...createState(), qr: undefined })
  }
  if (!session.client && ['initializing', 'loading', 'authenticated', 'ready', 'qr'].includes(session.state.status)) {
    updateState(session, { status: 'disconnected', qr: '', qrDataUrl: '', account: null, lastError: '' })
  }
  res.json({ ...session.state, qr: undefined })
})
app.post('/sessions/:sessionId/start', requireSession, async (req, res, next) => {
  try { res.json(await queueOperation(req.whatsappSession, 'start', () => startSession(req.whatsappSession))) } catch (error) { next(error) }
})
app.post('/sessions/:sessionId/restart', requireSession, async (req, res, next) => {
  try { res.json(await queueOperation(req.whatsappSession, 'restart', () => startSession(req.whatsappSession))) } catch (error) { next(error) }
})
app.post('/sessions/:sessionId/logout', requireSession, async (req, res, next) => {
  const session = req.whatsappSession
  try {
    await queueOperation(session, 'logout', async () => {
      if (session.client?.pupPage && session.client?.pupBrowser) {
        try {
          await withTimeout(session.client.logout(), CLIENT_SHUTDOWN_TIMEOUT_MS, 'client logout')
        } catch (error) {
          console.error(`Logout failed (${session.id}):`, error.message)
        }
      }
      await destroyClient(session)
      await delay(300)
      await killProfileProcesses(session)
      await clearAuthProfile(session)
      await delay(300)
      await killProfileProcesses(session)
      await clearAuthProfile(session)
      updateState(session, { status: 'disconnected', qr: '', qrDataUrl: '', account: null, lastError: '' })
      void postWebhook(session, 'status', { ...session.state })
    })
    res.json(session.state)
  } catch (error) { next(error) }
})
app.get('/sessions/:sessionId/profile', requireSession, requireReady, async (req, res, next) => {
  try {
    const account = await accountSnapshot(req.whatsappSession, req.whatsappSession.client)
    updateState(req.whatsappSession, { account })
    res.json(account)
  } catch (error) { next(error) }
})
app.put('/sessions/:sessionId/profile/about', requireSession, requireReady, async (req, res, next) => {
  try {
    await req.whatsappSession.client.setStatus(String(req.body.about || '').slice(0, 139))
    const account = await accountSnapshot(req.whatsappSession, req.whatsappSession.client)
    updateState(req.whatsappSession, { account })
    res.json(account)
  } catch (error) { next(error) }
})

app.get('/sessions/:sessionId/chats', requireSession, requireReady, async (req, res, next) => {
  try {
    const limit = Math.min(500, Math.max(1, Number(req.query.limit || 200)))
    const waitForMetadata = req.query.metadata === '1' || req.query.metadata === 'true'
    const forceContactNames = req.query.refresh_names === '1' || req.query.refresh_names === 'true'
    if (waitForMetadata && req.whatsappSession.chatCache.metadata.size === 0) {
      req.whatsappSession.chatCache.loadedAt = 0
    }
    res.json(await getChatList(req.whatsappSession, limit, waitForMetadata, forceContactNames))
  } catch (error) { next(error) }
})
app.get('/sessions/:sessionId/contacts', requireSession, requireReady, async (req, res, next) => {
  try {
    const basic = req.query.basic === '1' || req.query.basic === 'true'
    const limit = Math.min(2000, Math.max(1, Number(req.query.limit || 1000)))
    const contacts = (await withTimeout(req.whatsappSession.client.getContacts(), PUPPETEER_ACTION_TIMEOUT_MS, 'get contacts'))
      .filter((contact) => contact.isWAContact)
      .slice(0, limit)
    res.json(await mapWithConcurrency(contacts, 8, async (contact) => {
      const id = serializeId(contact.id)
      const profilePicUrl = basic ? '' : await safeProfilePic(req.whatsappSession.client, id)
      if (profilePicUrl) setBoundedMap(req.whatsappSession.avatarUrlCache, id, profilePicUrl)
      return {
        id, number: contact.number || '',
        name: contact.name || contact.pushname || contact.shortName || contact.number || '',
        isBusiness: Boolean(contact.isBusiness), isMyContact: Boolean(contact.isMyContact),
        profilePicUrl,
      }
    }))
  } catch (error) { next(error) }
})
app.get('/sessions/:sessionId/avatars/:contactId', requireSession, requireReady, async (req, res, next) => {
  try {
    const contactId = String(req.params.contactId || '').trim()
    if (!contactId) return res.status(400).json({ error: 'contact id is required' })
    const avatar = await fetchProfilePicData(req.whatsappSession, contactId)
    if (!avatar?.data) return res.status(404).json({ error: 'avatar is not available' })
    res.json(avatar)
  } catch (error) { next(error) }
})
app.get('/sessions/:sessionId/chats/:chatId/messages', requireSession, requireReady, async (req, res, next) => {
  try {
    const chat = await resolveChat(req.whatsappSession, req.params.chatId)
    if (!chat) return res.json([])
    const includeMedia = req.query.includeMedia === '1' || req.query.includeMedia === 'true'
    const maxLimit = includeMedia ? MAX_MESSAGES_WITH_MEDIA : 500
    const limit = Math.min(maxLimit, Math.max(1, Number(req.query.limit || 50)))
    const messages = await withTimeout(chat.fetchMessages({ limit }), PUPPETEER_ACTION_TIMEOUT_MS, 'fetch messages')
    if (!includeMedia) {
      return res.json(await mapWithConcurrency(messages, 6, (message) => serializeMessage(req.whatsappSession, message, false, false)))
    }
    const serialized = []
    let mediaBudgetUsed = 0
    for (const message of messages) {
      const allowMedia = mediaBudgetUsed < MAX_MEDIA_RESPONSE_BYTES
      const item = await serializeMessage(req.whatsappSession, message, allowMedia, false)
      if (item.media?.data) {
        mediaBudgetUsed += Buffer.byteLength(item.media.data, 'base64')
      } else if (!allowMedia && message.hasMedia) {
        item.mediaSkipped = 'response_budget_exceeded'
      }
      serialized.push(item)
    }
    res.json(serialized)
  } catch (error) { next(error) }
})
async function resolveTargetForSend(session, rawChatId) {
  const trimmed = String(rawChatId || '').trim()
  if (!trimmed) return { targets: [], chat: null }
  const targets = []
  const seen = new Set()
  const addTarget = (id) => {
    const v = String(id || '').trim()
    if (v && !seen.has(v)) {
      seen.add(v)
      targets.push(v)
    }
  }
  // If user passed a raw phone number (e.g. "+86 13800138000" or "15551234567"), resolve via getNumberId
  if (!trimmed.includes('@')) {
    const digits = trimmed.replace(/\D/g, '')
    if (digits) {
      try {
        const numberId = await withTimeout(session.client.getNumberId(digits), 10000, 'resolve phone number')
        if (numberId?._serialized) addTarget(numberId._serialized)
      } catch (error) {
        console.warn(`getNumberId failed (${digits}):`, readableError(error))
      }
      addTarget(`${digits}@c.us`)
    }
  } else {
    addTarget(trimmed)
    const alternates = await resolveAlternateContactIds(session.client, trimmed)
    for (const alt of alternates) addTarget(alt)
  }
  const chat = await resolveChat(session, targets[0] || trimmed)
  if (chat) {
    const resolvedId = serializeId(chat.id)
    if (resolvedId) addTarget(resolvedId)
  }
  return { targets, chat }
}

app.post('/sessions/:sessionId/chats/resolve', requireSession, requireReady, async (req, res, next) => {
  try {
    const rawPhone = String(req.body.phone || req.body.number || '').trim()
    const digits = rawPhone.replace(/\D/g, '')
    if (!digits || digits.length < 6) {
      return res.status(400).json({ error: '请输入包含国家区号的有效手机号（例如 8613800138000 或 14155552671）' })
    }
    const numberId = await withTimeout(req.whatsappSession.client.getNumberId(digits), 12000, 'resolve number')
    if (!numberId?._serialized) {
      return res.status(404).json({ error: '该手机号尚未注册 WhatsApp，请检查国家区号是否正确' })
    }
    const chatId = numberId._serialized
    let name = `+${digits}`
    try {
      const contact = await req.whatsappSession.client.getContactById(chatId)
      if (contact) name = contact.name || contact.pushname || contact.shortName || name
    } catch {
      // ignore optional contact name lookup
    }
    const profilePicUrl = await safeProfilePic(req.whatsappSession.client, chatId)
    if (profilePicUrl) req.whatsappSession.avatarUrlCache?.set(chatId, profilePicUrl)
    res.json({ exists: true, chatId, number: digits, name, profilePicUrl })
  } catch (error) { next(error) }
})

app.get('/sessions/:sessionId/messages/:messageId/media', requireSession, requireReady, async (req, res, next) => {
  try {
    const messageId = String(req.params.messageId || '').trim()
    if (!messageId) return res.status(400).json({ error: 'messageId is required' })
    const message = await withTimeout(req.whatsappSession.client.getMessageById(messageId), 15000, 'get message')
    if (!message) return res.status(404).json({ error: 'message not found' })
    if (!message.hasMedia) return res.status(404).json({ error: 'message has no media' })
    const media = await withTimeout(message.downloadMedia(), 30000, 'download media')
    if (!media?.data) return res.status(404).json({ error: 'media could not be downloaded' })
    if (Buffer.byteLength(media.data, 'base64') > MAX_WEBHOOK_MEDIA_BYTES) {
      return res.status(413).json({ error: 'media exceeds size limit' })
    }
    res.json({
      data: media.data,
      mimetype: media.mimetype || 'application/octet-stream',
      filename: media.filename || '',
    })
  } catch (error) { next(error) }
})

app.post('/sessions/:sessionId/messages/send', requireSession, requireReady, async (req, res, next) => {
  try {
    const rawChatId = String(req.body.chatId || '').trim()
    if (!rawChatId) return res.status(400).json({ error: 'chatId is required' })
    const content = String(req.body.content || '')
    const hasMedia = Boolean(req.body.media?.data)
    if (!hasMedia && !content) return res.status(400).json({ error: 'content or media is required' })

    const baseOptions = { sendSeen: false }
    if (req.body.quotedMessageId) baseOptions.quotedMessageId = String(req.body.quotedMessageId)
    const payload = hasMedia
      ? new MessageMedia(req.body.media.mimetype || 'application/octet-stream', req.body.media.data, req.body.media.filename || 'attachment')
      : content
    const sendOptions = hasMedia
      ? { ...baseOptions, caption: content, sendMediaAsDocument: Boolean(req.body.sendMediaAsDocument) }
      : baseOptions

    const { targets, chat } = await resolveTargetForSend(req.whatsappSession, rawChatId)
    let sent = null
    let lastError = null

    for (const targetId of targets) {
      try {
        sent = await withTimeout(req.whatsappSession.client.sendMessage(targetId, payload, sendOptions), 30000, 'send message')
        if (sent) break
      } catch (error) {
        lastError = error
        console.warn(`client.sendMessage failed (${req.whatsappSession.id}/${targetId}):`, readableError(error))
        // Retry once without quotedMessageId if quote lookup failed
        if (sendOptions.quotedMessageId && /quote|message.*not.*found/i.test(String(error?.message || ''))) {
          const fallbackOptions = { ...sendOptions }
          delete fallbackOptions.quotedMessageId
          try {
            sent = await withTimeout(req.whatsappSession.client.sendMessage(targetId, payload, fallbackOptions), 30000, 'send message retry')
            if (sent) break
          } catch (retryErr) {
            lastError = retryErr
          }
        }
      }
    }

    if (!sent && chat) {
      try {
        sent = await withTimeout(chat.sendMessage(payload, sendOptions), 30000, 'chat.sendMessage')
      } catch (chatErr) {
        lastError = chatErr
        console.warn(`chat.sendMessage fallback failed (${req.whatsappSession.id}/${rawChatId}):`, readableError(chatErr))
      }
    }

    if (!sent) {
      throw lastError || new Error('发送 WhatsApp 消息失败')
    }
    invalidateChatList(req.whatsappSession)
    res.json(await serializeMessage(req.whatsappSession, sent, false, false))
  } catch (error) { next(error) }
})

app.post('/sessions/:sessionId/messages/:messageId/delete', requireSession, requireReady, async (req, res, next) => {
  try {
    const message = await withTimeout(req.whatsappSession.client.getMessageById(req.params.messageId), PUPPETEER_ACTION_TIMEOUT_MS, 'get message')
    if (!message) return res.status(404).json({ error: 'message not found' })
    const everyone = req.body?.everyone !== false
    await withTimeout(message.delete(everyone), PUPPETEER_ACTION_TIMEOUT_MS, 'delete message')
    invalidateChatList(req.whatsappSession)
    res.json({ ok: true })
  } catch (error) { next(error) }
})
app.post('/sessions/:sessionId/messages/:messageId/reaction', requireSession, requireReady, async (req, res, next) => {
  try {
    await withTimeout(req.whatsappSession.client.sendReaction(req.params.messageId, String(req.body.reaction || '')), PUPPETEER_ACTION_TIMEOUT_MS, 'send reaction')
    res.json({ ok: true })
  } catch (error) { next(error) }
})
app.put('/sessions/:sessionId/messages/:messageId', requireSession, requireReady, async (req, res, next) => {
  try {
    const content = String(req.body.content || '').trim()
    if (!content) return res.status(400).json({ error: 'content is required' })
    const message = await withTimeout(req.whatsappSession.client.getMessageById(req.params.messageId), PUPPETEER_ACTION_TIMEOUT_MS, 'get message')
    if (!message) return res.status(404).json({ error: 'message not found' })
    const edited = await withTimeout(message.edit(content), PUPPETEER_ACTION_TIMEOUT_MS, 'edit message')
    if (!edited) return res.status(409).json({ error: 'message can no longer be edited' })
    res.json(await serializeMessage(req.whatsappSession, edited, false))
  } catch (error) { next(error) }
})
app.post('/sessions/:sessionId/chats/:chatId/action', requireSession, requireReady, async (req, res, next) => {
  try {
    const chat = await resolveChat(req.whatsappSession, req.params.chatId)
    if (!chat) return res.status(404).json({ error: 'chat not found' })
    switch (req.body.action) {
      case 'seen':
        try {
          await withTimeout(chat.sendSeen(), PUPPETEER_ACTION_TIMEOUT_MS, 'chat seen')
        } catch (seenError) {
          console.warn(`chat.sendSeen failed (${req.whatsappSession.id}/${req.params.chatId}), using fallback:`, readableError(seenError))
          const page = req.whatsappSession.client?.pupPage
          if (page) {
            await page.evaluate(async (cid) => {
              try {
                const wid = window.Store?.WidFactory?.createWid?.(cid)
                const c = wid ? window.Store?.Chat?.get?.(wid) : null
                if (c && window.Store?.SendSeen?.sendSeen) await window.Store.SendSeen.sendSeen(c)
              } catch {
                // non-fatal seen fallback
              }
            }, serializeId(chat.id) || req.params.chatId).catch(() => undefined)
          }
        }
        invalidateChatList(req.whatsappSession)
        break
      case 'typing': await withTimeout(chat.sendStateTyping(), PUPPETEER_ACTION_TIMEOUT_MS, 'chat typing'); break
      case 'recording': await withTimeout(chat.sendStateRecording(), PUPPETEER_ACTION_TIMEOUT_MS, 'chat recording'); break
      case 'clear_state': await withTimeout(chat.clearState(), PUPPETEER_ACTION_TIMEOUT_MS, 'chat clear_state'); break
      case 'archive': await withTimeout(chat.archive(), PUPPETEER_ACTION_TIMEOUT_MS, 'chat archive'); invalidateChatList(req.whatsappSession); break
      case 'unarchive': await withTimeout(chat.unarchive(), PUPPETEER_ACTION_TIMEOUT_MS, 'chat unarchive'); invalidateChatList(req.whatsappSession); break
      case 'pin': await withTimeout(chat.pin(), PUPPETEER_ACTION_TIMEOUT_MS, 'chat pin'); invalidateChatList(req.whatsappSession); break
      case 'unpin': await withTimeout(chat.unpin(), PUPPETEER_ACTION_TIMEOUT_MS, 'chat unpin'); invalidateChatList(req.whatsappSession); break
      case 'mute': await withTimeout(chat.mute(Number(req.body.until || -1)), PUPPETEER_ACTION_TIMEOUT_MS, 'chat mute'); invalidateChatList(req.whatsappSession); break
      case 'unmute': await withTimeout(chat.unmute(), PUPPETEER_ACTION_TIMEOUT_MS, 'chat unmute'); invalidateChatList(req.whatsappSession); break
      default: return res.status(400).json({ error: 'unsupported chat action' })
    }
    res.json({ ok: true })
  } catch (error) { next(error) }
})
app.get('/sessions/:sessionId/chats/:chatId/info', requireSession, requireReady, async (req, res, next) => {
  try {
    const chat = await resolveChat(req.whatsappSession, req.params.chatId)
    if (!chat) return res.status(404).json({ error: 'chat not found' })
    const info = await enrichChat(req.whatsappSession, chat)
    const phone = info.isGroup ? '' : (info.id || '').replace(/@(c|g)\.us$|@lid$/i, '')
    let participants = []
    if (chat.isGroup && Array.isArray(chat.participants)) {
      participants = await mapWithConcurrency(chat.participants.slice(0, 80), 6, async (p) => {
        const pid = serializeId(p.id)
        let name = pid.replace(/@c\.us$|@lid$/i, '')
        let number = ''
        try {
          const contact = await withTimeout(req.whatsappSession.client.getContactById(pid), 3000, 'participant')
          if (contact) {
            name = contact.name || contact.pushname || contact.shortName || contact.number || name
            number = contact.number || ''
          }
        } catch {
          // keep fallback name
        }
        return {
          id: pid,
          number,
          name,
          isAdmin: Boolean(p.isAdmin),
          isSuperAdmin: Boolean(p.isSuperAdmin),
        }
      })
    }
    res.json({ ...info, phone, participants })
  } catch (error) { next(error) }
})
app.post('/sessions/:sessionId/messages/:messageId/forward', requireSession, requireReady, async (req, res, next) => {
  try {
    const targetChatId = String(req.body.targetChatId || '').trim()
    if (!targetChatId) return res.status(400).json({ error: 'targetChatId is required' })
    const message = await withTimeout(req.whatsappSession.client.getMessageById(req.params.messageId), 15000, 'get message')
    if (!message) return res.status(404).json({ error: 'message not found' })
    const { targets, chat } = await resolveTargetForSend(req.whatsappSession, targetChatId)
    const resolvedTarget = chat || targets[0] || targetChatId
    try {
      await withTimeout(message.forward(resolvedTarget), 25000, 'forward message')
    } catch (forwardErr) {
      // Fallback: re-send text or downloaded media with sendSeen: false
      const targetId = targets[0] || targetChatId
      if (message.hasMedia) {
        const media = await withTimeout(message.downloadMedia(), 25000, 'download media for forward')
        if (!media?.data) throw forwardErr
        const mm = new MessageMedia(media.mimetype || 'application/octet-stream', media.data, media.filename || 'attachment')
        await withTimeout(req.whatsappSession.client.sendMessage(targetId, mm, { caption: message.body || '', sendSeen: false }), 25000, 'resend media')
      } else if (message.body) {
        await withTimeout(req.whatsappSession.client.sendMessage(targetId, message.body, { sendSeen: false }), 25000, 'resend text')
      } else {
        throw forwardErr
      }
    }
    invalidateChatList(req.whatsappSession)
    res.json({ ok: true })
  } catch (error) { next(error) }
})
app.patch('/sessions/:sessionId/groups/:chatId', requireSession, requireReady, async (req, res, next) => {
  try {
    const chat = await withTimeout(req.whatsappSession.client.getChatById(req.params.chatId), PUPPETEER_ACTION_TIMEOUT_MS, 'get group chat')
    if (!chat) return res.status(404).json({ error: 'chat not found' })
    if (!chat.isGroup) return res.status(400).json({ error: 'chat is not a group' })
    if (req.body.subject) await withTimeout(chat.setSubject(String(req.body.subject)), PUPPETEER_ACTION_TIMEOUT_MS, 'set group subject')
    if (req.body.description !== undefined) await withTimeout(chat.setDescription(String(req.body.description)), PUPPETEER_ACTION_TIMEOUT_MS, 'set group description')
    res.json(await enrichChat(req.whatsappSession, chat))
  } catch (error) { next(error) }
})
app.post('/sessions/:sessionId/groups', requireSession, requireReady, async (req, res, next) => {
  try {
    const title = String(req.body.title || '').trim()
    const participants = Array.isArray(req.body.participants) ? req.body.participants.map(String) : []
    if (!title || participants.length === 0) return res.status(400).json({ error: 'title and participants are required' })
    res.json(await withTimeout(req.whatsappSession.client.createGroup(title, participants), PUPPETEER_ACTION_TIMEOUT_MS, 'create group'))
  } catch (error) { next(error) }
})
app.post('/sessions/:sessionId/groups/:chatId/participants', requireSession, requireReady, async (req, res, next) => {
  try {
    const chat = await withTimeout(req.whatsappSession.client.getChatById(req.params.chatId), PUPPETEER_ACTION_TIMEOUT_MS, 'get group chat')
    if (!chat) return res.status(404).json({ error: 'chat not found' })
    if (!chat.isGroup) return res.status(400).json({ error: 'chat is not a group' })
    const participants = Array.isArray(req.body.participants) ? req.body.participants.map(String) : []
    let result
    switch (req.body.action) {
      case 'add': result = await withTimeout(chat.addParticipants(participants), PUPPETEER_ACTION_TIMEOUT_MS, 'add participants'); break
      case 'remove': result = await withTimeout(chat.removeParticipants(participants), PUPPETEER_ACTION_TIMEOUT_MS, 'remove participants'); break
      case 'promote': result = await withTimeout(chat.promoteParticipants(participants), PUPPETEER_ACTION_TIMEOUT_MS, 'promote participants'); break
      case 'demote': result = await withTimeout(chat.demoteParticipants(participants), PUPPETEER_ACTION_TIMEOUT_MS, 'demote participants'); break
      default: return res.status(400).json({ error: 'unsupported participant action' })
    }
    res.json(result)
  } catch (error) { next(error) }
})

app.use((error, _req, res, _next) => {
  console.error(error)
  const status = Number(error?.statusCode) >= 400 && Number(error?.statusCode) < 600 ? Number(error.statusCode) : 500
  res.status(status).json({ error: readableError(error, 'WhatsApp Web 操作失败，请重新连接后重试') })
})

let server = null
let shuttingDown = false

async function gracefulShutdown(signal) {
  if (shuttingDown) return
  shuttingDown = true
  console.log(`Received ${signal}, shutting down WhatsApp service...`)
  if (server) {
    try { server.close() } catch { /* ignore */ }
  }
  const teardown = Promise.allSettled(Array.from(sessions.values()).map((session) => destroyClient(session)))
  await Promise.race([teardown, delay(18000)])
  process.exit(0)
}

process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'))
process.on('SIGINT', () => void gracefulShutdown('SIGINT'))

async function main() {
  await loadConfiguration()
  server = app.listen(PORT, () => console.log(`WhatsApp multi-account service listening on ${PORT}`))
}

main().catch((error) => {
  console.error('Failed to start WhatsApp service:', error)
  process.exit(1)
})
