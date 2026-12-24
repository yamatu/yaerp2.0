'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowRightLeft, RefreshCw, Save, Trash2, UserCheck, Users } from 'lucide-react'
import api from '@/lib/api'
import { switchActAsUser } from '@/lib/auth'
import { formatUserDisplayName } from '@/lib/formatUserName'
import { focusFirstInvalidAfterRender } from '@/lib/formValidation'
import type { ImpersonationTarget, User, UserDelegation } from '@/types'
import {
  Button,
  CheckboxRow,
  EmptyState,
  LoadingState,
  Notice,
  SearchInput,
  SearchSelect,
  SectionCard,
  StatusBadge,
  SwitchField,
  TextInput,
} from './ui'

interface DelegationsTabProps {
  /** All active users so admin can assign delegations between operators and salespersons. */
  users: User[]
}

export function DelegationsTab({ users }: DelegationsTabProps) {
  const router = useRouter()
  const [delegations, setDelegations] = useState<UserDelegation[]>([])
  const [myTargets, setMyTargets] = useState<ImpersonationTarget[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [operatorId, setOperatorId] = useState<number | null>(null)
  const [operatorError, setOperatorError] = useState('')
  const assignFormRef = useRef<HTMLDivElement | null>(null)
  const [selectedTargetIds, setSelectedTargetIds] = useState<number[]>([])
  const [canEdit, setCanEdit] = useState(true)
  const [note, setNote] = useState('')
  const [targetSearch, setTargetSearch] = useState('')
  const [quickAttachSearch, setQuickAttachSearch] = useState('')
  const [attachingId, setAttachingId] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [deletingId, setDeletingId] = useState<number | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [allRes, targetsRes] = await Promise.all([
        api.get<UserDelegation[]>('/admin/delegations'),
        api.get<ImpersonationTarget[]>('/auth/impersonation/targets'),
      ])
      if (allRes.code !== 0) throw new Error(allRes.message || '加载附着授权列表失败')
      setDelegations(allRes.data || [])
      if (targetsRes.code === 0) setMyTargets(targetsRes.data || [])
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载附着授权失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const operatorOptions = useMemo(
    () =>
      users.map((u) => {
        const isAdminUser = u.roles?.some((r) => r.code === 'admin')
        return {
          id: u.id,
          label: `${formatUserDisplayName(u.username)}${isAdminUser ? '（管理员）' : ''}`,
          description: u.email,
        }
      }),
    [users],
  )

  useEffect(() => {
    if (operatorId === null && users.length > 0) {
      const preferred = users.find((u) => !u.roles?.some((r) => r.code === 'admin')) || users[0]
      setOperatorId(preferred.id)
    }
  }, [operatorId, users])

  useEffect(() => {
    const opNum = operatorId ?? 0
    if (!opNum) {
      setSelectedTargetIds([])
      return
    }
    const existing = delegations.filter((d) => d.operator_id === opNum)
    setSelectedTargetIds(existing.map((d) => d.target_user_id))
    setCanEdit(existing.length > 0 ? existing.every((d) => d.can_edit) : true)
    setNote(existing[0]?.note || '')
  }, [delegations, operatorId])

  const selectedOperatorIsAdmin = useMemo(() => {
    const op = users.find((u) => u.id === (operatorId ?? 0))
    return Boolean(op?.roles?.some((r) => r.code === 'admin'))
  }, [operatorId, users])

  const availableTargets = useMemo(() => {
    const opNum = operatorId ?? 0
    const q = targetSearch.trim().toLowerCase()
    return users.filter((u) => {
      if (u.id === opNum) return false
      if (!selectedOperatorIsAdmin && u.roles?.some((r) => r.code === 'admin')) return false
      return !q || `${u.username} ${u.email || ''}`.toLowerCase().includes(q)
    })
  }, [operatorId, selectedOperatorIsAdmin, targetSearch, users])

  const filteredMyTargets = useMemo(() => {
    const q = quickAttachSearch.trim().toLowerCase()
    if (!q) return myTargets
    return myTargets.filter((t) =>
      `${t.username} ${t.email} ${(t.trade_positions || []).join(' ')}`.toLowerCase().includes(q),
    )
  }, [myTargets, quickAttachSearch])

  const toggleTarget = (targetId: number) => {
    setSelectedTargetIds((prev) =>
      prev.includes(targetId) ? prev.filter((id) => id !== targetId) : [...prev, targetId],
    )
  }

  const saveForOperator = async () => {
    const opNum = operatorId ?? 0
    if (!opNum) {
      setOperatorError('请先选择要授权的操作人')
      setError('请先选择要授权的操作人')
      focusFirstInvalidAfterRender(() => assignFormRef.current)
      return
    }
    setOperatorError('')
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const res = await api.put<UserDelegation[]>(`/admin/delegations/operator/${opNum}`, {
        target_user_ids: selectedTargetIds,
        can_edit: canEdit,
        note: note.trim(),
      })
      if (res.code !== 0) throw new Error(res.message || '保存附着授权失败')
      setNotice('已保存该操作人的业务员账号附着权限。')
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存附着授权失败')
    } finally {
      setSaving(false)
    }
  }

  const removeDelegation = async (id: number) => {
    setDeletingId(id)
    setError('')
    setNotice('')
    try {
      const res = await api.delete(`/admin/delegations/${id}`)
      if (res.code !== 0) throw new Error(res.message || '移除授权失败')
      setDelegations((prev) => prev.filter((item) => item.id !== id))
      setNotice('已移除该条附着权限。')
    } catch (e) {
      setError(e instanceof Error ? e.message : '移除授权失败')
    } finally {
      setDeletingId(null)
    }
  }

  const attachAsTarget = async (target: ImpersonationTarget) => {
    setAttachingId(target.id)
    setError('')
    try {
      await switchActAsUser(target, { redirectTo: '/trade' })
    } catch (e) {
      setError(e instanceof Error ? e.message : '附着业务员失败')
      setAttachingId(null)
    }
  }

  if (loading) {
    return (
      <SectionCard title="附着业务员权限" icon={UserCheck} iconTone="amber">
        <LoadingState label="正在加载附着操控权限…" />
      </SectionCard>
    )
  }

  return (
    <div className="space-y-4">
      <Notice tone="info" title="管理员默认拥有全员附着操控权限">
        管理员账号无需额外授权，即可通过顶部导航栏或用户管理列表一键附着到任意启用员工视角，直接代其编辑订单、客户、Ordoro 面单与邮件。下方列表用于给非管理员主管/跟单员配置指定业务员的附着权限。
      </Notice>

      {error && (
        <Notice tone="danger" title="操作提示" onClose={() => setError('')}>
          {error}
        </Notice>
      )}
      {notice && (
        <Notice tone="success" title="操作成功" onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}

      {/* 快捷切换卡：管理员直接一键附着 */}
      {myTargets.length > 0 && (
        <SectionCard
          title="快速附着到业务员视角"
          description="点击下方任意账号即可立即切换为该业务员视角进入订单中心直接操控。"
          icon={ArrowRightLeft}
          iconTone="sky"
          actions={
            <div className="flex items-center gap-2">
              <SearchInput
                value={quickAttachSearch}
                onChange={setQuickAttachSearch}
                placeholder="筛选业务员…"
                className="w-40 sm:w-52"
              />
              <Button size="sm" variant="secondary" icon={RefreshCw} onClick={() => void load()}>
                刷新
              </Button>
            </div>
          }
        >
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {filteredMyTargets.map((target) => (
              <div
                key={target.id}
                className="flex items-center justify-between gap-2.5 rounded-xl border border-slate-200/90 bg-slate-50/50 px-3 py-2.5 transition hover:border-slate-300 hover:bg-white"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-semibold text-slate-900">{formatUserDisplayName(target.username)}</span>
                    {target.ordoro_configured && <StatusBadge tone="emerald">Ordoro</StatusBadge>}
                  </div>
                  <div className="truncate text-xs text-slate-500">
                    {target.trade_positions?.length ? target.trade_positions.join(' · ') : target.email}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="primary"
                  loading={attachingId === target.id}
                  disabled={attachingId !== null}
                  onClick={() => void attachAsTarget(target)}
                >
                  附着操控
                </Button>
              </div>
            ))}
          </div>
        </SectionCard>
      )}

      <div className="grid gap-4 lg:grid-cols-12">
        {/* 左侧：按操作人批量指派 */}
        <SectionCard
          title="分配附着操控权限"
          description="选择操作人，并勾选允许其附着接管的业务员账号。"
          icon={Users}
          iconTone="violet"
          className="lg:col-span-5"
          actions={
            <Button size="sm" variant="primary" icon={Save} loading={saving} onClick={() => void saveForOperator()}>
              保存授权
            </Button>
          }
        >
          <div ref={assignFormRef} className="space-y-3">
            <div>
              <div className="mb-1 flex items-center justify-between gap-2 text-xs font-medium text-slate-600">
                <span>
                  1. 选择操作人（接管方）<span className="ml-0.5 text-rose-500" aria-hidden="true">*</span>
                </span>
                {!operatorId && !operatorError && (
                  <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-500">待填</span>
                )}
              </div>
              <SearchSelect
                value={operatorId}
                onChange={(id) => {
                  setOperatorId(id)
                  if (operatorError) setOperatorError('')
                }}
                invalid={Boolean(operatorError)}
                missing={!operatorId}
                options={operatorOptions}
                placeholder="选择操作人…"
                searchPlaceholder="搜索操作人"
              />
              {operatorError && (
                <span role="alert" className="mt-1 block text-xs font-medium text-rose-600">
                  {operatorError}
                </span>
              )}
            </div>

            <SwitchField
              label="允许直接编辑与操作（否则仅只读）"
              hint="开启后，操作人附着时可建单、编辑报价、修改与打印面单"
              checked={canEdit}
              onChange={setCanEdit}
            />

            <div>
              <div className="mb-1 text-xs font-medium text-slate-600">授权备注（可选）</div>
              <TextInput
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="例如：华南区主管代管、休假交接"
              />
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-xs font-medium text-slate-600">2. 选择可附着操控的业务员账号</span>
                <span className="text-xs text-slate-500">已选 {selectedTargetIds.length} 人</span>
              </div>
              <SearchInput
                value={targetSearch}
                onChange={setTargetSearch}
                placeholder="搜索业务员…"
                className="mb-2"
              />
              <div className="app-scroll max-h-64 space-y-1.5 overflow-y-auto pr-1">
                {availableTargets.map((user) => (
                  <CheckboxRow
                    key={user.id}
                    checked={selectedTargetIds.includes(user.id)}
                    onChange={() => toggleTarget(user.id)}
                    label={formatUserDisplayName(user.username)}
                    hint={user.email}
                  />
                ))}
              </div>
            </div>
          </div>
        </SectionCard>

        {/* 右侧：现有委托关系表 */}
        <SectionCard
          title="已生效的附着权限明细"
          description="查看所有操作人与业务员之间的附着操控授权关系，可随时撤销。"
          icon={UserCheck}
          iconTone="emerald"
          className="lg:col-span-7"
        >
          {delegations.length === 0 ? (
            <EmptyState
              compact
              icon={UserCheck}
              title="暂无非管理员委托授权"
              description="管理员默认可直接附着操控任何业务员；如需让主管或跟单代管其他业务员，可在左侧配置。"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                    <th className="py-2 pr-3">操作人</th>
                    <th className="py-2 pr-3">被附着业务员</th>
                    <th className="py-2 pr-3">权限范围</th>
                    <th className="py-2 pr-3">备注</th>
                    <th className="py-2 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {delegations.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-3 font-medium text-slate-900">{formatUserDisplayName(row.operator_username)}</td>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-slate-800">{formatUserDisplayName(row.target_username)}</div>
                        <div className="text-xs text-slate-400">{row.target_email}</div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <StatusBadge tone={row.can_edit ? 'emerald' : 'slate'}>
                          {row.can_edit ? '完全编辑' : '只读查看'}
                        </StatusBadge>
                      </td>
                      <td className="py-2.5 pr-3 text-xs text-slate-500">{row.note || '—'}</td>
                      <td className="py-2.5 text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={Trash2}
                          loading={deletingId === row.id}
                          onClick={() => void removeDelegation(row.id)}
                        >
                          撤销
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      </div>
    </div>
  )
}
