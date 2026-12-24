'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { usePathname } from 'next/navigation'
import {
  ACT_AS_CHANGED_EVENT,
  AUTH_CLEARED_EVENT,
  getStoredUser,
  isActAsNavigationPending,
  isAuthenticated,
  isRealAdmin,
} from '@/lib/auth'
import platformApi, { PLATFORM_CONFIG_CHANGED_EVENT } from '@/lib/erp/platformApi'
import type {
  CompanyMode,
  ErpBootstrapData,
  ErpCompanyProfile,
  ErpEffectivePermission,
  ErpModuleConfig,
  ErpOnboardingStatus,
  ErpPermissionAction,
} from '@/types/erpPlatform'
import { COMPANY_MODE_PRESETS, ERP_MODULE_REGISTRY } from './erpModuleRegistry'

export interface PlatformContextValue {
  loading: boolean
  loaded: boolean
  error: string
  company: ErpCompanyProfile | null
  mode: CompanyMode
  modules: ErpModuleConfig[]
  enabledModules: Set<string>
  permissions: Record<string, ErpEffectivePermission>
  isAdmin: boolean
  defaultHomeRoute: string
  onboarding: ErpOnboardingStatus | null
  isModuleEnabled: (moduleKey: string) => boolean
  can: (moduleKey: string, action?: ErpPermissionAction, doctype?: string) => boolean
  canViewPrice: (moduleKey: string) => boolean
  canViewCost: (moduleKey: string) => boolean
  getModuleConfig: <T extends Record<string, unknown> = Record<string, unknown>>(moduleKey: string) => T
  refresh: (options?: { skipCache?: boolean }) => Promise<void>
}

const DEFAULT_FOREIGN_TRADE_ENABLED = new Set<string>(
  COMPANY_MODE_PRESETS.find((p) => p.mode === 'foreign_trade')?.enabledModules || [
    'erp_workspace',
    'workbench',
    'tasks',
    'channels',
    'whatsapp',
    'trade',
    'mail',
    'gallery',
    'ai_summaries',
  ],
)

const DEFAULT_MODULES: ErpModuleConfig[] = ERP_MODULE_REGISTRY.map((meta, index) => ({
  module_key: meta.module_key,
  label: meta.label,
  group_id: meta.group_id,
  enabled: DEFAULT_FOREIGN_TRADE_ENABLED.has(meta.module_key),
  sort_order: (index + 1) * 10,
  config_json: {},
}))

const PlatformContext = createContext<PlatformContextValue | null>(null)

function actionFlag(perm: ErpEffectivePermission, action: ErpPermissionAction): boolean {
  switch (action) {
    case 'read':
      return Boolean(perm.can_read)
    case 'create':
      return Boolean(perm.can_create)
    case 'write':
      return Boolean(perm.can_write)
    case 'delete':
      return Boolean(perm.can_delete)
    case 'submit':
      return Boolean(perm.can_submit)
    case 'cancel':
      return Boolean(perm.can_cancel)
    case 'export':
      return Boolean(perm.can_export)
    case 'print':
      return Boolean(perm.can_print)
    case 'view_price':
      return Boolean(perm.can_view_price)
    case 'view_cost':
      return Boolean(perm.can_view_cost)
    default:
      return false
  }
}

export function PlatformProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname() || '/'
  const [data, setData] = useState<ErpBootstrapData | null>(null)
  const [loading, setLoading] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const seqRef = useRef(0)

  const refresh = useCallback(async (options?: { skipCache?: boolean }) => {
    if (typeof window === 'undefined') return
    if (!isAuthenticated()) {
      setData(null)
      setLoaded(false)
      setLoading(false)
      return
    }
    const reqId = ++seqRef.current
    setLoading(true)
    setError('')
    try {
      const res = await platformApi.getBootstrap({ skipCache: options?.skipCache })
      if (reqId !== seqRef.current) return
      if (res.code === 0 && res.data) {
        setData(res.data)
        setLoaded(true)
      } else {
        setError(res.message || '')
        setLoaded(true)
      }
    } catch {
      if (reqId === seqRef.current) {
        setLoaded(true)
      }
    } finally {
      if (reqId === seqRef.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    if (pathname === '/login') return
    if (!isAuthenticated()) return
    void refresh()
  }, [pathname === '/login', refresh])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onConfigChanged = () => {
      void refresh({ skipCache: true })
    }
    const onActAsChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ reloading?: boolean }>).detail
      if (detail?.reloading || isActAsNavigationPending()) return
      void refresh({ skipCache: true })
    }
    const onAuthCleared = () => {
      seqRef.current += 1
      setData(null)
      setLoaded(false)
      setLoading(false)
      setError('')
    }
    window.addEventListener(PLATFORM_CONFIG_CHANGED_EVENT, onConfigChanged)
    window.addEventListener(ACT_AS_CHANGED_EVENT, onActAsChanged)
    window.addEventListener(AUTH_CLEARED_EVENT, onAuthCleared)
    return () => {
      window.removeEventListener(PLATFORM_CONFIG_CHANGED_EVENT, onConfigChanged)
      window.removeEventListener(ACT_AS_CHANGED_EVENT, onActAsChanged)
      window.removeEventListener(AUTH_CLEARED_EVENT, onAuthCleared)
    }
  }, [refresh])

  const value = useMemo<PlatformContextValue>(() => {
    const company = data?.company ?? null
    const mode: CompanyMode = data?.company_mode || company?.company_mode || 'foreign_trade'
    const modules: ErpModuleConfig[] =
      Array.isArray(data?.modules) && data.modules.length > 0 ? data.modules : DEFAULT_MODULES

    const enabledModules = new Set<string>()
    if (Array.isArray(data?.enabled_modules) && data.enabled_modules.length > 0) {
      data.enabled_modules.forEach((key) => enabledModules.add(key))
    } else {
      modules.forEach((mod) => {
        if (mod.enabled) enabledModules.add(mod.module_key)
      })
    }

    const permissions = data?.permissions ?? {}
    const isAdmin = Boolean(data?.is_admin || isRealAdmin(getStoredUser()))
    const defaultHomeRoute = data?.default_home_route || company?.default_home_route || '/'

    const isModuleEnabled = (moduleKey: string): boolean => {
      if (!moduleKey) return true
      return enabledModules.has(moduleKey)
    }

    const can = (
      moduleKey: string,
      action: ErpPermissionAction = 'read',
      doctype?: string,
    ): boolean => {
      if (isAdmin) return true
      const exactKey = doctype ? `${moduleKey}:${doctype}` : ''
      const perm =
        (exactKey && permissions[exactKey]) ||
        permissions[moduleKey] ||
        permissions[`${moduleKey}:*`]
      if (perm) {
        return actionFlag(perm, action)
      }
      // Core collaborative modules keep their own fine-grained permission systems.
      if (
        moduleKey === 'erp_workspace' ||
        moduleKey === 'workbench' ||
        moduleKey === 'tasks' ||
        moduleKey === 'channels' ||
        moduleKey === 'whatsapp' ||
        moduleKey === 'trade' ||
        moduleKey === 'mail' ||
        moduleKey === 'gallery' ||
        moduleKey === 'ai_summaries'
      ) {
        return action === 'read' || action === 'print'
      }
      return false
    }

    const canViewPrice = (moduleKey: string): boolean => can(moduleKey, 'view_price')
    const canViewCost = (moduleKey: string): boolean => can(moduleKey, 'view_cost')

    const getModuleConfig = <T extends Record<string, unknown> = Record<string, unknown>>(
      moduleKey: string,
    ): T => {
      const found = modules.find((m) => m.module_key === moduleKey)
      return ((found?.config_json as T | undefined) || ({} as T))
    }

    return {
      loading,
      loaded,
      error,
      company,
      mode,
      modules,
      enabledModules,
      permissions,
      isAdmin,
      defaultHomeRoute,
      onboarding: data?.onboarding ?? null,
      isModuleEnabled,
      can,
      canViewPrice,
      canViewCost,
      getModuleConfig,
      refresh,
    }
  }, [data, error, loaded, loading, refresh])

  return <PlatformContext.Provider value={value}>{children}</PlatformContext.Provider>
}

export function usePlatform(): PlatformContextValue {
  const ctx = useContext(PlatformContext)
  if (!ctx) {
    return {
      loading: false,
      loaded: false,
      error: '',
      company: null,
      mode: 'foreign_trade',
      modules: DEFAULT_MODULES,
      enabledModules: DEFAULT_FOREIGN_TRADE_ENABLED,
      permissions: {},
      isAdmin: false,
      defaultHomeRoute: '/',
      onboarding: null,
      isModuleEnabled: (key: string) => DEFAULT_FOREIGN_TRADE_ENABLED.has(key),
      can: () => false,
      canViewPrice: () => false,
      canViewCost: () => false,
      getModuleConfig: <T extends Record<string, unknown> = Record<string, unknown>>() => ({} as T),
      refresh: async () => undefined,
    }
  }
  return ctx
}

export default PlatformProvider
