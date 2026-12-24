'use client'

import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  Globe2,
  Loader2,
  LockKeyhole,
  Mail,
  ShieldCheck,
  Table2,
  UserRound,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import api from '@/lib/api'
import { fetchCurrentUser, isAuthenticated, saveTokens } from '@/lib/auth'
import {
  focusFirstInvalidAfterRender,
  isBlank,
  requiredFieldClass,
  requiredFieldDataAttrs,
} from '@/lib/formValidation'
import type { TokenResponse } from '@/types'

const REMEMBERED_USERNAME_KEY = 'yaerp:remembered-username'

const CAPABILITIES = [
  {
    icon: Globe2,
    title: '外贸订单与 Ordoro 一体化',
    desc: '自动查重同步、产品报价核算、热敏物流面单与箱唛打印一站完成。',
  },
  {
    icon: Mail,
    title: '商务邮件与客户协同',
    desc: '多账号 IMAP / 阿里邮箱收发、往来邮件聚合与 AI 逐段对照翻译。',
  },
  {
    icon: Table2,
    title: '智能电子表格与精细权限',
    desc: '单元格级访问控制、部门授权、业务员直控附着与全程审计留痕。',
  },
]

export default function LoginPage() {
  const router = useRouter()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [rememberUsername, setRememberUsername] = useState(true)
  const [capsLockOn, setCapsLockOn] = useState(false)
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<{ username?: string; password?: string }>({})
  const [loading, setLoading] = useState(false)
  const formRef = useRef<HTMLFormElement | null>(null)
  const usernameRef = useRef<HTMLInputElement | null>(null)
  const passwordRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (isAuthenticated()) {
      router.replace('/')
      return
    }
    const remembered = localStorage.getItem(REMEMBERED_USERNAME_KEY)
    if (remembered) setUsername(remembered)
    if (window.matchMedia('(min-width: 768px)').matches) {
      window.setTimeout(() => (remembered ? passwordRef.current : usernameRef.current)?.focus(), 0)
    }
  }, [router])

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError('')
    const nextFieldErrors: { username?: string; password?: string } = {}
    if (isBlank(username)) nextFieldErrors.username = '请输入员工账号'
    if (isBlank(password)) nextFieldErrors.password = '请输入登录密码'
    if (nextFieldErrors.username || nextFieldErrors.password) {
      setFieldErrors(nextFieldErrors)
      focusFirstInvalidAfterRender(() => formRef.current)
      return
    }
    setFieldErrors({})
    setLoading(true)

    try {
      const res = await api.post<TokenResponse>('/auth/login', { username: username.trim(), password })
      if (res.code !== 0 || !res.data) {
        setError(res.message || '用户名或密码错误')
        return
      }
      if (rememberUsername) localStorage.setItem(REMEMBERED_USERNAME_KEY, username.trim())
      else localStorage.removeItem(REMEMBERED_USERNAME_KEY)
      saveTokens(res.data)
      await fetchCurrentUser()
      router.push('/')
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : '登录失败，请稍后重试')
    } finally {
      setLoading(false)
    }
  }

  const updateCapsLock = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (typeof event.getModifierState === 'function') {
      setCapsLockOn(event.getModifierState('CapsLock'))
    }
  }

  return (
    <div className="flex min-h-[100dvh] flex-col bg-[#0B1120] lg:grid lg:grid-cols-[46%_54%] lg:bg-white">
      {/* Desktop Left Executive Brand Panel */}
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-[#0B1120] px-12 py-11 text-white lg:flex">
        <div
          className="pointer-events-none absolute inset-0 opacity-20"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(148,163,184,0.14) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.14) 1px, transparent 1px)',
            backgroundSize: '44px 44px',
          }}
        />
        <div className="pointer-events-none absolute -right-28 -top-28 h-96 w-96 rounded-full bg-[#2F567E]/30 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-28 -left-20 h-80 w-80 rounded-full bg-slate-500/15 blur-3xl" />

        <div className="relative flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-sm font-bold tracking-tight text-slate-950 shadow-sm">
            YA
          </div>
          <div>
            <div className="text-base font-semibold tracking-tight">YaERP 2.0</div>
            <div className="text-xs text-slate-400">Enterprise Resource &amp; Trade Platform</div>
          </div>
        </div>

        <div className="relative max-w-lg space-y-8">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[11px] font-medium text-slate-300">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              简约 · 高效 · 可控的企业协同工作台
            </div>
            <h1 className="mt-5 text-[26px] font-semibold leading-snug tracking-tight text-white xl:text-[30px]">
              以清晰秩序驱动每一笔国际贸易交付
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-slate-400">
              将外贸订单管理、多渠道邮箱、团队通讯与电子表格权限集中在一个轻量、高响应的商务工作台之中。
            </p>
          </div>

          <div className="space-y-3.5">
            {CAPABILITIES.map((item) => {
              const Icon = item.icon
              return (
                <div
                  key={item.title}
                  className="flex items-start gap-3.5 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3.5 backdrop-blur-sm"
                >
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/10 text-slate-200">
                    <Icon className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-sm font-medium text-white">{item.title}</div>
                    <div className="mt-0.5 text-xs leading-5 text-slate-400">{item.desc}</div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        <div className="relative flex items-center justify-between border-t border-white/10 pt-5 text-xs text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            端到端企业内网鉴权保护
          </span>
          <span>YaERP Workspace</span>
        </div>
      </aside>

      {/* Mobile Header */}
      <div className="relative overflow-hidden px-6 pb-8 pt-[calc(var(--safe-top)+2.5rem)] text-white lg:hidden">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_90%_10%,rgba(47,86,126,0.42),transparent_55%)]" />
        <div className="relative flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-white text-sm font-bold text-slate-950 shadow-sm">
            YA
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight">YaERP 2.0</h1>
            <p className="text-xs text-slate-400">企业资源与外贸协同工作台</p>
          </div>
        </div>
      </div>

      {/* Right Login Form Canvas */}
      <main className="flex flex-1 flex-col rounded-t-[24px] bg-[#F8F9FB] px-5 py-7 lg:items-center lg:justify-center lg:rounded-none lg:px-12">
        <div className="mx-auto flex w-full max-w-[400px] flex-1 flex-col justify-between lg:flex-none">
          <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm shadow-slate-900/[0.03] sm:p-8">
            <div className="mb-7">
              <div className="hidden items-center gap-2 text-xs font-medium text-slate-400 lg:flex">
                <Building2 className="h-3.5 w-3.5" />
                企业工作台登录
              </div>
              <h2 className="text-2xl font-semibold tracking-tight text-slate-950 lg:mt-2">
                欢迎回来
              </h2>
              <p className="mt-1.5 text-sm text-slate-500">
                请输入您的员工账号与密码以继续工作
              </p>
            </div>

            <form ref={formRef} onSubmit={handleSubmit} noValidate className="space-y-4">
              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700"
                >
                  {error}
                </div>
              )}

              <label className="block">
                <span className="mb-1.5 flex items-center justify-between gap-2 text-xs font-semibold uppercase tracking-wide text-slate-600">
                  <span>
                    员工账号<span className="ml-0.5 text-rose-500" aria-hidden="true">*</span>
                  </span>
                  {isBlank(username) && !fieldErrors.username && (
                    <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium normal-case tracking-normal text-rose-500">
                      必填
                    </span>
                  )}
                </span>
                <div
                  className={`flex h-11 items-center gap-2.5 rounded-xl border px-3.5 transition ${requiredFieldClass({
                    error: Boolean(fieldErrors.username),
                    missing: isBlank(username),
                    normalClass:
                      'border-slate-200 bg-slate-50/70 focus-within:border-[#2F567E] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#2F567E]/15',
                  })}`}
                >
                  <UserRound className="h-4 w-4 shrink-0 text-slate-400" />
                  <input
                    ref={usernameRef}
                    type="text"
                    value={username}
                    onChange={(event) => {
                      const next = event.target.value
                      setUsername(next)
                      if (fieldErrors.username && !isBlank(next)) {
                        setFieldErrors((prev) => ({ ...prev, username: undefined }))
                      }
                      if (error) setError('')
                    }}
                    {...requiredFieldDataAttrs(Boolean(fieldErrors.username), isBlank(username))}
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="next"
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !password) {
                        event.preventDefault()
                        passwordRef.current?.focus()
                      }
                    }}
                    placeholder="请输入用户名"
                    className="min-w-0 flex-1 bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400"
                  />
                </div>
                {fieldErrors.username && (
                  <span role="alert" className="mt-1.5 block text-xs font-medium text-rose-600">
                    {fieldErrors.username}
                  </span>
                )}
              </label>

              <label className="block">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                    登录密码<span className="ml-0.5 text-rose-500" aria-hidden="true">*</span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    {capsLockOn && (
                      <span className="text-[11px] font-medium text-amber-600">
                        大写锁定已开启
                      </span>
                    )}
                    {isBlank(password) && !fieldErrors.password && (
                      <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-500">
                        必填
                      </span>
                    )}
                  </div>
                </div>
                <div
                  className={`flex h-11 items-center gap-2.5 rounded-xl border px-3.5 transition ${requiredFieldClass({
                    error: Boolean(fieldErrors.password),
                    missing: isBlank(password),
                    normalClass:
                      'border-slate-200 bg-slate-50/70 focus-within:border-[#2F567E] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#2F567E]/15',
                  })}`}
                >
                  <LockKeyhole className="h-4 w-4 shrink-0 text-slate-400" />
                  <input
                    ref={passwordRef}
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(event) => {
                      const next = event.target.value
                      setPassword(next)
                      if (fieldErrors.password && !isBlank(next)) {
                        setFieldErrors((prev) => ({ ...prev, password: undefined }))
                      }
                      if (error) setError('')
                    }}
                    onKeyUp={updateCapsLock}
                    onKeyDown={updateCapsLock}
                    {...requiredFieldDataAttrs(Boolean(fieldErrors.password), isBlank(password))}
                    autoComplete="current-password"
                    enterKeyHint="go"
                    placeholder="请输入密码"
                    className="min-w-0 flex-1 bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((current) => !current)}
                    className="-mr-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                    title={showPassword ? '隐藏密码' : '显示密码'}
                    aria-label={showPassword ? '隐藏密码' : '显示密码'}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {fieldErrors.password && (
                  <span role="alert" className="mt-1.5 block text-xs font-medium text-rose-600">
                    {fieldErrors.password}
                  </span>
                )}
              </label>

              <div className="flex items-center justify-between pt-1">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600">
                  <input
                    type="checkbox"
                    checked={rememberUsername}
                    onChange={(event) => setRememberUsername(event.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 accent-[#2F567E]"
                  />
                  记住员工账号
                </label>
                <span className="text-[11px] text-slate-400">安全会话模式</span>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="mt-2 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#2F567E] px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-[#254566] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                <span>{loading ? '正在验证身份...' : '登录工作台'}</span>
                {!loading && <ArrowRight className="h-4 w-4" />}
              </button>
            </form>
          </div>

          <div className="mt-6 pb-[env(safe-area-inset-bottom)] text-center text-xs text-slate-400">
            账号开通、权限配置或密码重置请联系系统管理员
          </div>
        </div>
      </main>
    </div>
  )
}
