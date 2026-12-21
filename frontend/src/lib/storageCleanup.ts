const EXACT_SENSITIVE_LOCAL_KEYS = [
  'yaerp:sheet-clipboard-meta',
  'yaerp:trade:workspace-state:v3',
  'yaerp:trade-orders-view-mode',
  'yaerp:command-recent',
  'yaerp:mail:custom-templates:v1',
  'yaerp:visual-label-last-scene:v2',
  'yaerp:visual-label-templates:v2',
  'yaerp:default-sku-label-template-id',
  'yaerp:floating-channel-last-id',
]

const SENSITIVE_LOCAL_PREFIXES = [
  'yaerp-mail-draft:',
  'yaerp_ai_',
  'yaerp:trade:last-rate:',
  'yaerp:channels:',
  'yaerp:mail:',
]

const SENSITIVE_SESSION_PREFIXES = [
  'yaerp:sheet-search:',
  'yaerp:return-target',
  'yaerp:pending-create-',
]

export function clearSensitiveBrowserStorage(options?: { keepMailTemplates?: boolean }) {
  if (typeof window === 'undefined') return
  try {
    for (const key of EXACT_SENSITIVE_LOCAL_KEYS) {
      if (options?.keepMailTemplates && key === 'yaerp:mail:custom-templates:v1') continue
      localStorage.removeItem(key)
    }
    const localKeys: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k) localKeys.push(k)
    }
    for (const key of localKeys) {
      if (options?.keepMailTemplates && key === 'yaerp:mail:custom-templates:v1') continue
      if (SENSITIVE_LOCAL_PREFIXES.some((p) => key.startsWith(p))) {
        localStorage.removeItem(key)
      }
    }
  } catch {
    // ignore storage quota/privacy errors
  }
  try {
    const sessionKeys: string[] = []
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i)
      if (k) sessionKeys.push(k)
    }
    for (const key of sessionKeys) {
      if (SENSITIVE_SESSION_PREFIXES.some((p) => key.startsWith(p))) {
        sessionStorage.removeItem(key)
      }
    }
  } catch {
    // ignore
  }
}

export function isSafeInternalPath(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false
  const trimmed = url.trim()
  return trimmed.startsWith('/') && !trimmed.startsWith('//') && !/^\/\\/.test(trimmed)
}
