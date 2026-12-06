'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowRight, Loader2, LockKeyhole, Mail, UserRound } from 'lucide-react'
import { api } from '@/lib/api'
import { fetchCurrentUser, saveTokens } from '@/lib/auth'
import type { TokenResponse } from '@/types'

export default function LoginForm() {
  const router = useRouter()
  const [isRegister, setIsRegister] = useState(false)
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)

    try {
      if (isRegister) {
        const res = await api.post('/auth/register', { username, email, password })
        if (res.code !== 0) {
          setError(res.message)
          return
        }
      }

      const res = await api.post<TokenResponse>('/auth/login', { username, password })
      if (res.code === 0 && res.data) {
        saveTokens(res.data)
        await fetchCurrentUser()
        router.push('/')
      } else {
        setError(res.message || '登录失败')
      }
    } catch {
      setError('网络错误，请重试')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F8F9FB] px-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200/80 bg-white p-8 shadow-sm">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-xs font-bold text-white">
            YA
          </div>
          <div>
            <h1 className="text-lg font-semibold text-slate-950">
              {isRegister ? '注册 YaERP' : '登录 YaERP'}
            </h1>
            <p className="text-xs text-slate-400">企业资源协同工作台</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-600">用户名</span>
            <div className="flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 focus-within:border-slate-900 focus-within:bg-white">
              <UserRound className="h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="min-w-0 flex-1 bg-transparent text-sm outline-none"
                required
              />
            </div>
          </label>

          {isRegister && (
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-600">邮箱</span>
              <div className="flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 focus-within:border-slate-900 focus-within:bg-white">
                <Mail className="h-4 w-4 text-slate-400" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="min-w-0 flex-1 bg-transparent text-sm outline-none"
                  required
                />
              </div>
            </label>
          )}

          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-600">密码</span>
            <div className="flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 focus-within:border-slate-900 focus-within:bg-white">
              <LockKeyhole className="h-4 w-4 text-slate-400" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="min-w-0 flex-1 bg-transparent text-sm outline-none"
                required
              />
            </div>
          </label>

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-slate-900 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {loading ? '处理中...' : isRegister ? '注册账号' : '登录工作台'}
            {!loading && <ArrowRight className="h-4 w-4" />}
          </button>
        </form>

        <div className="mt-5 text-center">
          <button
            type="button"
            onClick={() => {
              setIsRegister(!isRegister)
              setError('')
            }}
            className="text-xs font-medium text-slate-500 hover:text-slate-900"
          >
            {isRegister ? '已有账号？去登录' : '没有账号？去注册'}
          </button>
        </div>
      </div>
    </div>
  )
}
