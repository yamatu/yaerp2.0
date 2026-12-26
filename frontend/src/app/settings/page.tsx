'use client'

import {
  ArrowLeftRight,
  Building2,
  Camera,
  ChevronDown,
  ChevronRight,
  KeyRound,
  Layers,
  Loader2,
  LogOut,
  ShieldCheck,
  Sparkles,
  UserCheck,
  UserRound,
  X,
  type LucideIcon,
} from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AuthGuard } from '@/components/auth/AuthGuard'
import { ADMIN_MODULES, BUSINESS_MODULES, type AppModule } from '@/components/nav/appModules'
import { getCompanyModePreset, getModuleMeta } from '@/components/platform/erpModuleRegistry'
import { usePlatform } from '@/components/platform/PlatformProvider'
import MyPermissionsCard from '@/components/settings/MyPermissionsCard'
import api from '@/lib/api'
import { formatUserDisplayName } from '@/lib/formatUserName'
import { pickPhotosOrFallback } from '@/lib/nativePhotoBridge'
import {
  focusFirstInvalidAfterRender,
  isBlank,
  requiredFieldClass,
  requiredFieldDataAttrs,
} from '@/lib/formValidation'
import {
  clearTokens,
  fetchCurrentUser,
  getActAsUser,
  getRefreshToken,
  getStoredUser,
  isRealAdmin,
  saveCurrentUser,
  switchActAsUser,
} from '@/lib/auth'
import type { AuthUser, ImpersonationTarget } from '@/types'

/** Modules already reachable from the phone tab bar. */
const TAB_BAR_MODULE_IDS = new Set(['workbench', 'trade', 'mail', 'channels', 'settings'])

/** Preferred order for the "more apps" grid. */
const APP_ORDER = [
  'erp-workspace',
  'tasks',
  'crm',
  'wms',
  'procurement',
  'finance',
  'manufacturing',
  'quality',
  'projects',
  'support',
  'hr',
  'assets',
  'gallery',
  'whatsapp',
  'admin-proxy',
  'recycle-bin',
  'ai-summaries',
]

const APP_TINTS: Record<string, string> = {
  'erp-workspace': 'bg-[#2F567E]/10 text-[#2F567E]',
  tasks: 'bg-emerald-50 text-emerald-700',
  crm: 'bg-sky-50 text-sky-700',
  wms: 'bg-teal-50 text-teal-700',
  procurement: 'bg-cyan-50 text-cyan-700',
  finance: 'bg-emerald-50 text-emerald-700',
  manufacturing: 'bg-amber-50 text-amber-700',
  quality: 'bg-emerald-50 text-emerald-700',
  projects: 'bg-violet-50 text-violet-700',
  support: 'bg-rose-50 text-rose-700',
  hr: 'bg-indigo-50 text-indigo-700',
  assets: 'bg-slate-100 text-slate-700',
  gallery: 'bg-violet-50 text-violet-700',
  whatsapp: 'bg-green-50 text-green-700',
  'admin-proxy': 'bg-indigo-50 text-indigo-700',
  'recycle-bin': 'bg-rose-50 text-rose-700',
  'ai-summaries': 'bg-amber-50 text-amber-700',
}

const APP_SHORT_LABELS: Record<string, string> = {
  'erp-workspace': '企业台',
  tasks: '审批',
  crm: 'CRM',
  wms: '仓储',
  procurement: '采购',
  finance: '财务',
  manufacturing: '生产',
  quality: '质检',
  projects: '项目',
  support: '售后',
  hr: '人事',
  assets: '资产',
  'admin-proxy': '代理',
}

export default function SettingsPage() {
  const router = useRouter()
  const [profile, setProfile] = useState<AuthUser | null>(getStoredUser())
  const [loading, setLoading] = useState(true)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordErrors, setPasswordErrors] = useState<{ current?: string; next?: string; confirm?: string }>({})
  const [submitting, setSubmitting] = useState(false)
  const passwordFormRef = useRef<HTMLFormElement | null>(null)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [permissionsOpen, setPermissionsOpen] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [actAs, setActAs] = useState<ImpersonationTarget | null>(() => getActAsUser())
  const [impersonationTargets, setImpersonationTargets] = useState<ImpersonationTarget[]>([])
  const [switchingTargetId, setSwitchingTargetId] = useState<number | 'self' | null>(null)
  const avatarInputRef = useRef<HTMLInputElement | null>(null)
  const admin = isRealAdmin(profile)
  const { company, mode, enabledModules, isModuleEnabled, can } = usePlatform()
  const activeModePreset = getCompanyModePreset(mode)

  useEffect(() => {
    const fetchProfile = async () => {
      try {
        const [user, targetsRes] = await Promise.all([
          fetchCurrentUser(),
          api.get<ImpersonationTarget[]>('/auth/impersonation/targets').catch(() => null),
        ])
        if (user) {
          setProfile(user)
        }
        if (targetsRes && targetsRes.code === 0 && Array.isArray(targetsRes.data)) {
          setImpersonationTargets(targetsRes.data)
        }
        setActAs(getActAsUser())
      } catch (err) {
        console.error('Failed to fetch profile:', err)
      } finally {
        setLoading(false)
      }
    }
    fetchProfile()
    // Wide screens have room to show everything expanded.
    if (window.matchMedia('(min-width: 1024px)').matches) {
      setPasswordOpen(true)
      setPermissionsOpen(true)
    }
  }, [])

  const handleSwitchActAs = async (target: ImpersonationTarget | null) => {
    setSwitchingTargetId(target ? target.id : 'self')
    setMessage(null)
    try {
      await switchActAsUser(target, { reload: true })
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : '切换附着视角失败' })
      setSwitchingTargetId(null)
    }
  }

  const apps = useMemo(() => {
    const candidates: AppModule[] = [
      ...BUSINESS_MODULES.filter((module) => {
        if (TAB_BAR_MODULE_IDS.has(module.id)) return false
        if (module.moduleKey) {
          if (!isModuleEnabled(module.moduleKey)) return false
          if (!can(module.moduleKey, 'read')) return false
        }
        return true
      }),
      ...(admin ? ADMIN_MODULES.filter((module) => module.id === 'admin-proxy') : []),
    ]
    return candidates.sort((left, right) => {
      const a = APP_ORDER.indexOf(left.id)
      const b = APP_ORDER.indexOf(right.id)
      return (a === -1 ? 99 : a) - (b === -1 ? 99 : b)
    })
  }, [admin, can, isModuleEnabled])

  const adminModules = useMemo(
    () => (admin ? ADMIN_MODULES.filter((module) => module.id !== 'admin-proxy') : []),
    [admin],
  )

  const handleChangePassword = async () => {
    setMessage(null)
    const nextErrors: { current?: string; next?: string; confirm?: string } = {}
    if (!currentPassword) nextErrors.current = '请输入当前密码'
    if (!newPassword) nextErrors.next = '请输入新密码'
    else if (newPassword.length < 6) nextErrors.next = '新密码至少 6 位'
    if (!confirmPassword) nextErrors.confirm = '请再次输入新密码以确认'
    else if (newPassword && newPassword !== confirmPassword) nextErrors.confirm = '两次输入的新密码不一致'

    if (nextErrors.current || nextErrors.next || nextErrors.confirm) {
      setPasswordErrors(nextErrors)
      focusFirstInvalidAfterRender(() => passwordFormRef.current)
      return
    }
    setPasswordErrors({})

    setSubmitting(true)
    try {
      const res = await api.post('/auth/change-password', {
        current_password: currentPassword,
        new_password: newPassword,
      })
      if (res.code !== 0) {
        setMessage({ type: 'error', text: res.message || '修改密码失败。' })
        return
      }
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setPasswordErrors({})
      setMessage({ type: 'success', text: '密码修改成功。' })
    } catch (err) {
      console.error('Failed to change password:', err)
      setMessage({ type: 'error', text: '修改密码失败，请稍后再试。' })
    } finally {
      setSubmitting(false)
    }
  }

  const handleAvatarUpload = async (file: File | null) => {
    if (!file || uploadingAvatar) return
    if (!file.type.startsWith('image/')) {
      setMessage({ type: 'error', text: '头像必须使用图片文件。' })
      return
    }
    setUploadingAvatar(true)
    setMessage(null)
    try {
      const uploadRes = await api.upload(file)
      if (uploadRes.code !== 0 || !uploadRes.data?.id) {
        setMessage({ type: 'error', text: uploadRes.message || '上传头像失败。' })
        return
      }
      const profileRes = await api.put<AuthUser>('/auth/avatar', { attachment_id: uploadRes.data.id })
      if (profileRes.code !== 0 || !profileRes.data) {
        setMessage({ type: 'error', text: profileRes.message || '保存头像失败。' })
        return
      }
      setProfile(profileRes.data)
      saveCurrentUser(profileRes.data)
      setMessage({ type: 'success', text: '个人头像已更新，频道消息与工作台将自动同步展示。' })
    } catch {
      setMessage({ type: 'error', text: '上传头像失败，请稍后再试。' })
    } finally {
      setUploadingAvatar(false)
      if (avatarInputRef.current) avatarInputRef.current.value = ''
    }
  }

  const handleClearAvatar = async () => {
    if (uploadingAvatar || !profile?.avatar) return
    setUploadingAvatar(true)
    setMessage(null)
    try {
      const profileRes = await api.delete<AuthUser>('/auth/avatar')
      if (profileRes.code !== 0 || !profileRes.data) {
        setMessage({ type: 'error', text: profileRes.message || '恢复默认头像失败。' })
        return
      }
      setProfile(profileRes.data)
      saveCurrentUser(profileRes.data)
      setMessage({ type: 'success', text: '已恢复默认字母头像。' })
    } catch {
      setMessage({ type: 'error', text: '恢复默认头像失败，请稍后再试。' })
    } finally {
      setUploadingAvatar(false)
    }
  }

  const handleLogout = async () => {
    if (loggingOut || !window.confirm('确定退出当前账号？')) return
    setLoggingOut(true)
    try {
      await api.post('/auth/logout', { refresh_token: getRefreshToken() })
    } catch {
      // Clear local state even when the server is unreachable.
    } finally {
      clearTokens()
      if (typeof window !== 'undefined') {
        window.location.assign('/login')
      } else {
        router.replace('/login')
      }
    }
  }

  const roleNames = profile?.roles?.map((role) => role.name).filter(Boolean) ?? []

  return (
    <AuthGuard>
      <div className="min-h-[calc(100dvh-var(--mobile-tabbar-offset)-var(--mobile-impersonation-offset))] bg-[#F8F9FB] md:min-h-[calc(100dvh-var(--app-topbar-height))]">
        <header className="sticky top-[var(--mobile-impersonation-offset)] z-20 border-b border-slate-200/80 bg-white/95 pt-[var(--safe-top)] backdrop-blur md:hidden">
          <div className="mx-auto flex h-13 max-w-5xl items-center justify-between gap-3 px-3">
            <div className="min-w-0 flex-1">
              <h1 className="text-base font-semibold text-slate-950">我的</h1>
            </div>
            <button
              type="button"
              onClick={() => window.dispatchEvent(new Event('yaerp:toggle-ai-panel'))}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 active:bg-slate-50"
              aria-label="打开 AI 助手"
            >
              <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
              AI 助手
            </button>
          </div>
        </header>

        <main className="mx-auto max-w-5xl px-3 pb-8 pt-3 md:px-5 md:pt-5 lg:grid lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)] lg:items-start lg:gap-5">
          {loading && !profile ? (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500 lg:col-span-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              加载中...
            </div>
          ) : !profile ? (
            <div className="py-16 text-center text-sm text-rose-500 lg:col-span-2">无法加载用户信息</div>
          ) : (
            <>
              <div className="space-y-3">
                <section className="overflow-hidden rounded-2xl bg-gradient-to-br from-[#243B55] to-[#2F567E] p-4 text-white shadow-sm">
                  <div className="flex items-center gap-4">
                    <button
                      type="button"
                      onClick={() => avatarInputRef.current?.click()}
                      disabled={uploadingAvatar}
                      className="relative h-16 w-16 shrink-0 overflow-hidden rounded-2xl bg-white/10 ring-2 ring-white/20"
                      aria-label="更换头像"
                    >
                      {profile.avatar ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={profile.avatar} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <span className="flex h-full w-full items-center justify-center">
                          <UserRound className="h-7 w-7" />
                        </span>
                      )}
                      <span className="absolute inset-x-0 bottom-0 flex h-5 items-center justify-center bg-slate-950/70">
                        {uploadingAvatar ? <Loader2 className="h-3 w-3 animate-spin" /> : <Camera className="h-3 w-3" />}
                      </span>
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-lg font-semibold">{formatUserDisplayName(profile.username)}</div>
                      <div className="mt-0.5 truncate text-sm text-slate-300">{profile.email || '未设置邮箱'}</div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {admin && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/20 px-2 py-0.5 text-[11px] font-medium text-amber-200">
                            <ShieldCheck className="h-3 w-3" />
                            管理员
                          </span>
                        )}
                        {roleNames.filter((name) => !admin || !/管理员|admin/i.test(name)).map((name) => (
                          <span key={name} className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-slate-200">
                            {name}
                          </span>
                        ))}
                        <span className={`rounded-full px-2 py-0.5 text-[11px] ${profile.status === 1 ? 'bg-emerald-400/20 text-emerald-200' : 'bg-rose-400/20 text-rose-200'}`}>
                          {profile.status === 1 ? '活跃' : '禁用'}
                        </span>
                      </div>
                      {!actAs && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              void pickPhotosOrFallback(
                                {
                                  title: profile.avatar ? '更换个人头像' : '上传自定义头像',
                                  subtitle: '支持拍照或从相册选择正方形头像照片',
                                  category: 'avatar',
                                  multiple: false,
                                  maxCount: 1,
                                },
                                (files) => {
                                  if (files[0]) void handleAvatarUpload(files[0])
                                },
                                () => avatarInputRef.current?.click(),
                              )
                            }
                            disabled={uploadingAvatar}
                            className="inline-flex h-7 items-center gap-1 rounded-lg bg-white/15 px-2.5 text-xs font-medium text-white transition hover:bg-white/25 disabled:opacity-50"
                          >
                            <Camera className="h-3.5 w-3.5" />
                            {profile.avatar ? '更换头像' : '上传自定义头像'}
                          </button>
                          {profile.avatar && (
                            <button
                              type="button"
                              onClick={() => void handleClearAvatar()}
                              disabled={uploadingAvatar}
                              className="inline-flex h-7 items-center gap-1 rounded-lg bg-black/20 px-2.5 text-xs font-medium text-slate-200 transition hover:bg-black/35 disabled:opacity-50"
                            >
                              恢复默认
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(event) => void handleAvatarUpload(event.target.files?.[0] || null)}
                  />
                </section>

                {message && (
                  <div
                    role="status"
                    className={`rounded-xl px-4 py-3 text-sm font-medium ${message.type === 'success' ? 'border border-emerald-200 bg-emerald-50 text-emerald-700' : 'border border-rose-200 bg-rose-50 text-rose-700'}`}
                  >
                    {message.text}
                  </div>
                )}

                {(actAs || impersonationTargets.length > 0) && (
                  <Section title="附着业务员视角（支持手机端随时切换）">
                    <div className="space-y-2.5 p-3">
                      {actAs && (
                        <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-950">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                              <span className="truncate">当前正在附着：{formatUserDisplayName(actAs.username)}</span>
                              <span className="shrink-0 whitespace-nowrap rounded bg-amber-200/70 px-1.5 py-0.5 text-[10px]">
                                {profile.impersonation_can_edit === false ? '只读查看' : '完全编辑'}
                              </span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-amber-800">
                              切回本人账号后恢复 {formatUserDisplayName(profile.real_user?.username) || '本人'} 视角
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={switchingTargetId !== null}
                            onClick={() => void handleSwitchActAs(null)}
                            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-[#2F567E] px-2.5 text-xs font-semibold text-white transition hover:bg-[#254566] disabled:opacity-50"
                          >
                            {switchingTargetId === 'self' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <X className="h-3.5 w-3.5" />}
                            退出附着
                          </button>
                        </div>
                      )}
                      <div className="app-scroll max-h-52 space-y-1.5 overflow-y-auto">
                        {impersonationTargets.map((target) => {
                          const active = actAs?.id === target.id
                          return (
                            <button
                              key={target.id}
                              type="button"
                              disabled={switchingTargetId !== null}
                              onClick={() => void handleSwitchActAs(active ? null : target)}
                              className={`flex w-full items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left text-xs transition ${
                                active
                                  ? 'border-[#2F567E] bg-[#2F567E] text-white'
                                  : 'border-slate-200 bg-slate-50/70 text-slate-800 hover:border-slate-300 hover:bg-white'
                              }`}
                            >
                              <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-1.5 font-semibold">
                                  <ArrowLeftRight className="h-3.5 w-3.5 shrink-0 opacity-70" />
                                  <span className="truncate">{formatUserDisplayName(target.username)}</span>
                                  {!target.can_edit && (
                                    <span className={`rounded px-1.5 py-0.5 text-[10px] ${active ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-600'}`}>
                                      只读
                                    </span>
                                  )}
                                </span>
                                <span className={`mt-0.5 block truncate text-[11px] ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                                  {target.trade_positions?.length ? target.trade_positions.join(' · ') : target.email}
                                </span>
                              </span>
                              <span className="shrink-0">
                                {switchingTargetId === target.id ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : active ? (
                                  <UserCheck className="h-4 w-4 text-emerald-400" />
                                ) : (
                                  <span className="rounded-md bg-white px-2 py-1 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200">
                                    附着
                                  </span>
                                )}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  </Section>
                )}

                {admin && (
                  <Section title="企业模式与模块中心">
                    <div className="p-3.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-start gap-2.5">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#2F567E]/10 text-[#2F567E]">
                            <Building2 className="h-4 w-4" />
                          </span>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-sm font-semibold text-slate-900">
                                {company?.company_name || 'YaERP 企业版'}
                              </span>
                              <span className="inline-flex items-center gap-1 rounded-full bg-[#2F567E]/10 px-2 py-0.5 text-[10px] font-semibold text-[#2F567E]">
                                <Layers className="h-2.5 w-2.5" />
                                {activeModePreset.label}
                              </span>
                            </div>
                            <p className="mt-0.5 text-xs text-slate-500">
                              已开启 {enabledModules.size} 个模块 · 支持一键切换 6 大企业模式，关闭模块不删数据
                            </p>
                          </div>
                        </div>
                      </div>
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <Link
                          href="/admin/company"
                          className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white transition hover:bg-[#254566]"
                        >
                          切换企业模式 / 开关模块
                          <ChevronRight className="h-3.5 w-3.5" />
                        </Link>
                        <Link
                          href="/admin/permissions?tab=erp"
                          className="inline-flex h-9 items-center justify-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          ERP 权限
                        </Link>
                      </div>
                    </div>
                  </Section>
                )}

                <Section title={`更多应用（已启用 ${apps.length} 项）`}>
                  <div className="grid grid-cols-4 gap-1 p-2 sm:grid-cols-6 lg:grid-cols-3">
                    {apps.map((module) => (
                      <AppTile key={module.id} module={module} />
                    ))}
                  </div>
                </Section>

                {adminModules.length > 0 && (
                  <Section title="管理后台">
                    {adminModules
                      .filter((module) => module.id === 'admin')
                      .map((module) => (
                        <LinkRow
                          key={module.id}
                          href={module.href}
                          icon={module.icon}
                          label={module.label}
                          description={module.description}
                          emphasis
                        />
                      ))}
                    <div className="grid grid-cols-4 gap-1 p-2 sm:grid-cols-6 lg:grid-cols-3">
                      {adminModules
                        .filter((module) => module.id !== 'admin')
                        .map((module) => (
                          <AppTile key={module.id} module={module} compact />
                        ))}
                    </div>
                  </Section>
                )}
              </div>

              <div className="mt-3 space-y-3 lg:mt-0">
                <Section title="账号">
                  <InfoRow label="用户名" value={formatUserDisplayName(profile.username)} />
                  <InfoRow label="邮箱" value={profile.email || '未设置'} />
                  <InfoRow label="角色" value={roleNames.join('、') || '无'} />
                </Section>

                {!actAs && (
                  <Section>
                    <button
                      type="button"
                      onClick={() => setPasswordOpen((current) => !current)}
                      aria-expanded={passwordOpen}
                      className="flex min-h-12 w-full items-center gap-3 px-4 text-left text-[15px] text-slate-700 transition hover:bg-slate-50/70 active:bg-slate-50"
                    >
                      <KeyRound className="h-5 w-5 shrink-0 text-[#2F567E]" />
                      <span className="min-w-0 flex-1 font-medium">修改登录密码</span>
                      <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition ${passwordOpen ? 'rotate-180' : ''}`} />
                    </button>
                    {passwordOpen && (
                      <form
                        ref={passwordFormRef}
                        noValidate
                        className="space-y-3 border-t border-slate-100 px-4 pb-4 pt-3"
                        onSubmit={(event) => {
                          event.preventDefault()
                          void handleChangePassword()
                        }}
                      >
                        <input type="text" autoComplete="username" value={profile.username} readOnly hidden />
                        <PasswordField
                          label="当前密码"
                          required
                          value={currentPassword}
                          missing={!currentPassword}
                          error={passwordErrors.current}
                          onChange={(val) => {
                            setCurrentPassword(val)
                            if (passwordErrors.current && val) setPasswordErrors((prev) => ({ ...prev, current: undefined }))
                          }}
                          autoComplete="current-password"
                        />
                        <PasswordField
                          label="新密码"
                          required
                          value={newPassword}
                          missing={!newPassword}
                          error={passwordErrors.next}
                          onChange={(val) => {
                            setNewPassword(val)
                            if (passwordErrors.next && val.length >= 6) setPasswordErrors((prev) => ({ ...prev, next: undefined }))
                            if (passwordErrors.confirm && confirmPassword && val === confirmPassword) {
                              setPasswordErrors((prev) => ({ ...prev, confirm: undefined }))
                            }
                          }}
                          autoComplete="new-password"
                        />
                        <PasswordField
                          label="确认新密码"
                          required
                          value={confirmPassword}
                          missing={!confirmPassword}
                          error={passwordErrors.confirm}
                          onChange={(val) => {
                            setConfirmPassword(val)
                            if (passwordErrors.confirm && val && val === newPassword) {
                              setPasswordErrors((prev) => ({ ...prev, confirm: undefined }))
                            }
                          }}
                          autoComplete="new-password"
                        />
                        <button
                          type="submit"
                          disabled={submitting}
                          className="inline-flex h-11 w-full items-center justify-center rounded-xl bg-[#2F567E] px-5 text-sm font-semibold text-white transition hover:bg-[#254566] disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
                        >
                          {submitting ? '提交中...' : '修改密码'}
                        </button>
                      </form>
                    )}
                  </Section>
                )}

                <Section>
                  <button
                    type="button"
                    onClick={() => setPermissionsOpen((current) => !current)}
                    aria-expanded={permissionsOpen}
                    className="flex min-h-12 w-full items-center gap-3 px-4 text-left text-[15px] text-slate-700 transition hover:bg-slate-50/70 active:bg-slate-50"
                  >
                    <ShieldCheck className="h-5 w-5 shrink-0 text-[#2F567E]" />
                    <span className="min-w-0 flex-1 font-medium">我的权限</span>
                    <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition ${permissionsOpen ? 'rotate-180' : ''}`} />
                  </button>
                  {permissionsOpen && (
                    <div className="border-t border-slate-100">
                      <MyPermissionsCard embedded />
                    </div>
                  )}
                </Section>

                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  disabled={loggingOut}
                  className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white text-[15px] font-semibold text-rose-600 shadow-sm transition hover:bg-rose-50 disabled:opacity-60"
                >
                  {loggingOut ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
                  {loggingOut ? '正在退出…' : '退出登录'}
                </button>
                <p className="pb-2 text-center text-[11px] text-slate-400">YaERP 2.0 · 企业资源协同系统</p>
              </div>
            </>
          )}
        </main>
      </div>
    </AuthGuard>
  )
}

function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section>
      {title && <h2 className="px-1 pb-1.5 text-xs font-semibold text-slate-500">{title}</h2>}
      <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        {children}
      </div>
    </section>
  )
}

function AppTile({ module, compact = false }: { module: AppModule; compact?: boolean }) {
  const Icon = module.icon
  const erpMeta = module.moduleKey ? getModuleMeta(module.moduleKey) : undefined
  return (
    <Link
      href={module.href}
      className="flex min-h-[76px] flex-col items-center justify-start gap-1.5 rounded-xl px-1 py-2 text-center transition hover:bg-slate-50 active:scale-95 active:bg-slate-100"
      title={module.description}
    >
      <span
        className={`flex shrink-0 items-center justify-center ${
          compact
            ? 'h-10 w-10 rounded-xl bg-slate-100 text-slate-600'
            : `h-11 w-11 rounded-2xl ${APP_TINTS[module.id] || erpMeta?.tileClass || 'bg-sky-50 text-sky-700'}`
        }`}
      >
        <Icon className="h-5 w-5" />
      </span>
      <span className={`line-clamp-2 w-full font-medium leading-tight text-slate-700 ${compact ? 'text-[11px]' : 'text-xs'}`}>
        {APP_SHORT_LABELS[module.id] || erpMeta?.shortLabel || module.label}
      </span>
    </Link>
  )
}

function LinkRow({
  href,
  icon: Icon,
  label,
  description,
  emphasis = false,
}: {
  href: string
  icon: LucideIcon
  label: string
  description?: string
  emphasis?: boolean
}) {
  return (
    <Link href={href} className="flex min-h-14 items-center gap-3 px-4 py-2 transition hover:bg-slate-50 active:bg-slate-100">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${emphasis ? 'bg-[#2F567E] text-white' : 'bg-slate-100 text-slate-600'}`}>
        <Icon className="h-[18px] w-[18px]" />
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-[15px] ${emphasis ? 'font-semibold text-slate-900' : 'text-slate-700'}`}>{label}</span>
        {description && <span className="block truncate text-xs text-slate-400">{description}</span>}
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
    </Link>
  )
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-h-12 items-center gap-3 px-4 text-[15px]">
      <span className="w-16 shrink-0 text-slate-500">{label}</span>
      <span className="min-w-0 flex-1 truncate text-right text-slate-900">{value}</span>
    </div>
  )
}

function PasswordField({
  label,
  value,
  onChange,
  autoComplete,
  required = false,
  missing = false,
  error,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  autoComplete: string
  required?: boolean
  missing?: boolean
  error?: string
}) {
  const isMissing = required && (missing || isBlank(value))
  const hasError = Boolean(error)
  return (
    <label className="block">
      <span className="mb-1.5 flex items-center justify-between gap-2 text-sm font-medium text-slate-700">
        <span>
          {label}
          {required && <span className="ml-0.5 text-rose-500" aria-hidden="true">*</span>}
        </span>
        {isMissing && !hasError && (
          <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-500">待填</span>
        )}
      </span>
      <input
        type="password"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoComplete={autoComplete}
        {...requiredFieldDataAttrs(hasError, isMissing)}
        className={`h-11 w-full rounded-xl border px-4 text-sm outline-none transition ${requiredFieldClass({
          error: hasError,
          missing: isMissing,
          normalClass: 'border-slate-200 bg-slate-50 focus:border-[#2F567E] focus:bg-white focus:ring-2 focus:ring-[#2F567E]/12',
        })}`}
      />
      {error && (
        <span role="alert" className="mt-1 block text-xs font-medium text-rose-600">
          {error}
        </span>
      )}
    </label>
  )
}
