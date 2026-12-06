'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Briefcase, Eye, KeyRound, Layers, RefreshCw, Save, ShieldCheck, Wallet } from 'lucide-react'
import api from '@/lib/api'
import type { TradeModules, TradeOwnerVisibility, TradePaymentRecordAccess, TradePosition, TradeSettings, User } from '@/types'
import { OrdoroAccountsPanel } from '@/components/trade/OrdoroAccountsPanel'
import { Button, CheckboxRow, LoadingState, Notice, SearchInput, SectionCard, SelectInput, StatusBadge, SwitchField } from './ui'

interface TradePermissionsTabProps {
  /** All active users including admin so admin can configure their own order & Ordoro settings too. */
  users: User[]
}

const DEFAULT_MODULES: TradeModules = {
  quotation: true,
  purchase: true,
  receiving: true,
  inspection: true,
  packing: true,
  shipment: true,
  show_legacy_stages: false,
  settlement_start_day: 1,
}

const DEFAULT_VISIBILITY: TradeOwnerVisibility = {
  receiving: true,
  inspection: true,
  packing: true,
}

const STAGE_LABEL_MAP: Record<string, string> = {
  lead_quote: '建单 / 报价',
  purchase: '采购下单',
  warehouse: '仓储入库',
  inspection: '质检验货',
  packing: '装箱打单',
  shipping: '物流发货',
  all: '全局协同',
}

export function TradePermissionsTab({ users }: TradePermissionsTabProps) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [positions, setPositions] = useState<TradePosition[]>([])
  const [assignments, setAssignments] = useState<Record<string, number[]>>({})
  const [savingPositions, setSavingPositions] = useState(false)
  const [positionUserFilter, setPositionUserFilter] = useState('')

  const [settings, setSettings] = useState<TradeSettings | null>(null)
  const [modules, setModules] = useState<TradeModules>(DEFAULT_MODULES)
  const [savingModules, setSavingModules] = useState(false)

  const [ownerVisibility, setOwnerVisibility] = useState<TradeOwnerVisibility>(DEFAULT_VISIBILITY)
  const [savingVisibility, setSavingVisibility] = useState(false)

  const [paymentAccessMap, setPaymentAccessMap] = useState<Record<number, TradePaymentRecordAccess>>({})
  const [paymentSearch, setPaymentSearch] = useState('')
  const [savingPayments, setSavingPayments] = useState(false)

  const loadAll = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [posRes, setRes] = await Promise.all([
        api.get<TradePosition[]>('/trade/positions'),
        api.get<TradeSettings>('/trade/settings'),
      ])
      if (posRes.code !== 0) throw new Error(posRes.message || '加载业务岗位失败')
      if (setRes.code !== 0) throw new Error(setRes.message || '加载业务设置失败')

      const posList = posRes.data || []
      setPositions(posList)
      const nextAssignments: Record<string, number[]> = {}
      posList.forEach((p) => {
        nextAssignments[p.code] = (p.members || []).map((m) => m.user_id)
      })
      setAssignments(nextAssignments)

      const loadedSettings = setRes.data ?? null
      setSettings(loadedSettings)
      setModules({
        ...DEFAULT_MODULES,
        ...(loadedSettings?.modules || {}),
      })
      setOwnerVisibility({
        ...DEFAULT_VISIBILITY,
        ...(loadedSettings?.owner_visibility || {}),
      })
      const nextPayMap: Record<number, TradePaymentRecordAccess> = {}
      ;(loadedSettings?.payment_record_permissions || []).forEach((item) => {
        nextPayMap[item.user_id] = item.access
      })
      setPaymentAccessMap(nextPayMap)
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载订单与权限配置失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const filteredUsersForPositions = useMemo(() => {
    const q = positionUserFilter.trim().toLowerCase()
    if (!q) return users
    return users.filter((u) => `${u.username} ${u.email || ''}`.toLowerCase().includes(q))
  }, [positionUserFilter, users])

  const filteredUsersForPayment = useMemo(() => {
    const q = paymentSearch.trim().toLowerCase()
    if (!q) return users
    return users.filter((u) => `${u.username} ${u.email || ''}`.toLowerCase().includes(q))
  }, [paymentSearch, users])

  const togglePositionMember = (code: string, userId: number) => {
    setAssignments((prev) => {
      const current = prev[code] || []
      const exists = current.includes(userId)
      return {
        ...prev,
        [code]: exists ? current.filter((id) => id !== userId) : [...current, userId],
      }
    })
  }

  const savePositions = async () => {
    setSavingPositions(true)
    setError('')
    setNotice('')
    try {
      const res = await api.put<TradePosition[]>('/trade/positions/assignments', { assignments })
      if (res.code !== 0) throw new Error(res.message || '保存岗位人员失败')
      if (res.data) setPositions(res.data)
      setNotice('订单流转岗位权限已更新（包含管理员及业务人员）。')
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存岗位人员失败')
    } finally {
      setSavingPositions(false)
    }
  }

  const saveModules = async () => {
    setSavingModules(true)
    setError('')
    setNotice('')
    try {
      const res = await api.put<TradeSettings>('/trade/modules', modules)
      if (res.code !== 0) throw new Error(res.message || '保存业务环节开关失败')
      if (res.data) setSettings(res.data)
      setNotice('订单流程环节配置已保存。')
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存业务环节开关失败')
    } finally {
      setSavingModules(false)
    }
  }

  const saveOwnerVisibility = async () => {
    setSavingVisibility(true)
    setError('')
    setNotice('')
    try {
      const res = await api.put<TradeSettings>('/trade/owner-visibility', ownerVisibility)
      if (res.code !== 0) throw new Error(res.message || '保存业务员可见范围失败')
      if (res.data) setSettings(res.data)
      setNotice('订单归属业务员的下游可见范围已更新。')
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存业务员可见范围失败')
    } finally {
      setSavingVisibility(false)
    }
  }

  const savePaymentPermissions = async () => {
    if (!settings) return
    setSavingPayments(true)
    setError('')
    setNotice('')
    try {
      const permissions = users
        .map((u) => ({
          user_id: u.id,
          access: paymentAccessMap[u.id] || 'none',
        }))
        .filter((item) => item.access !== 'none')

      const res = await api.put<TradeSettings>('/trade/settings', {
        payment_methods: settings.payment_methods?.length ? settings.payment_methods : ['T/T', 'L/C'],
        payment_record_permissions: permissions,
        pi_profile: settings.pi_profile,
      })
      if (res.code !== 0) throw new Error(res.message || '保存收付款记录权限失败')
      if (res.data) setSettings(res.data)
      setNotice('订单收款/打款凭证查看权限已保存。')
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存收付款记录权限失败')
    } finally {
      setSavingPayments(false)
    }
  }

  if (loading) {
    return (
      <SectionCard title="订单与 Ordoro 权限配置" icon={Briefcase} iconTone="sky">
        <LoadingState label="正在加载订单岗位、环节与 Ordoro 配置…" />
      </SectionCard>
    )
  }

  return (
    <div className="space-y-4">
      {error && (
        <Notice tone="danger" title="操作提示" onClose={() => setError('')}>
          {error}
        </Notice>
      )}
      {notice && (
        <Notice tone="success" title="已保存" onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}

      {/* 1. 岗位与业务人员分配（包含 admin） */}
      <SectionCard
        title="订单流程岗位分配（支持管理员自身配置）"
        description="以前订单设置仅拉取非管理员账号，现在所有启用账号（含管理员）均可配置各订单环节岗位权限。"
        icon={ShieldCheck}
        iconTone="sky"
        actions={
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" icon={RefreshCw} onClick={() => void loadAll()}>
              刷新
            </Button>
            <Button size="sm" variant="primary" icon={Save} loading={savingPositions} onClick={() => void savePositions()}>
              保存岗位分配
            </Button>
          </div>
        }
      >
        <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <SearchInput
            value={positionUserFilter}
            onChange={setPositionUserFilter}
            placeholder="筛选员工或管理员姓名/邮箱…"
            className="sm:w-72"
          />
          <p className="text-xs text-slate-500">
            当前共 <strong className="font-semibold text-slate-800">{users.length}</strong> 位启用账号（已包含管理员）
          </p>
        </div>

        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {positions.map((pos) => {
            const selectedIds = assignments[pos.code] || []
            return (
              <div key={pos.code} className="flex flex-col rounded-xl border border-slate-200/90 bg-slate-50/40 p-3">
                <div className="mb-2 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">{pos.name}</span>
                      <StatusBadge tone="slate">{STAGE_LABEL_MAP[pos.stage] || pos.stage}</StatusBadge>
                    </div>
                    {pos.description && <p className="mt-0.5 text-xs text-slate-500">{pos.description}</p>}
                  </div>
                  <StatusBadge tone={selectedIds.length > 0 ? 'sky' : 'slate'}>
                    {selectedIds.length} 人
                  </StatusBadge>
                </div>

                <div className="app-scroll max-h-52 space-y-1.5 overflow-y-auto pr-1">
                  {filteredUsersForPositions.map((user) => {
                    const checked = selectedIds.includes(user.id)
                    const isAdminUser = user.roles?.some((r) => r.code === 'admin')
                    return (
                      <CheckboxRow
                        key={user.id}
                        checked={checked}
                        onChange={() => togglePositionMember(pos.code, user.id)}
                        label={
                          <span className="flex items-center gap-1.5">
                            <span className="truncate">{user.username}</span>
                            {isAdminUser && (
                              <span className="rounded bg-slate-900 px-1.5 py-0.5 text-[10px] font-medium text-white">
                                Admin
                              </span>
                            )}
                          </span>
                        }
                        hint={user.email}
                      />
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      </SectionCard>

      {/* 2. 订单模块与业务员下游可见性 */}
      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard
          title="订单流转环节开关"
          description="控制业务单在 ERP 中展示和参与的流程阶段。"
          icon={Layers}
          iconTone="violet"
          actions={
            <Button size="sm" variant="primary" icon={Save} loading={savingModules} onClick={() => void saveModules()}>
              保存环节配置
            </Button>
          }
        >
          <div className="space-y-2">
            <SwitchField
              label="报价阶段（Quotation）"
              hint="包含供应商询价与客户多轮报价"
              checked={modules.quotation}
              onChange={(checked) => setModules((m) => ({ ...m, quotation: checked }))}
            />
            <SwitchField
              label="采购下单（Purchase）"
              hint="供应商下单、采购合同与成本跟踪"
              checked={modules.purchase}
              onChange={(checked) => setModules((m) => ({ ...m, purchase: checked }))}
            />
            <SwitchField
              label="仓储入库（Receiving）"
              hint="仓管收货登记与数量核对"
              checked={modules.receiving}
              onChange={(checked) => setModules((m) => ({ ...m, receiving: checked }))}
            />
            <SwitchField
              label="质检验货（Inspection）"
              hint="验货照片留档与品质判定"
              checked={modules.inspection}
              onChange={(checked) => setModules((m) => ({ ...m, inspection: checked }))}
            />
            <SwitchField
              label="装箱打单（Packing）"
              hint="装箱清单与面单包裹关联"
              checked={modules.packing}
              onChange={(checked) => setModules((m) => ({ ...m, packing: checked }))}
            />
            <SwitchField
              label="物流发货（Shipment）"
              hint="国际/国内物流跟踪单号与发货状态"
              checked={modules.shipment}
              onChange={(checked) => setModules((m) => ({ ...m, shipment: checked }))}
            />
          </div>
        </SectionCard>

        <SectionCard
          title="业务员下游可见与收付款权限"
          description="设置下单业务员查看仓配质检信息的范围，以及每人的财务水单权限。"
          icon={Eye}
          iconTone="emerald"
          actions={
            <Button size="sm" variant="secondary" icon={Save} loading={savingVisibility} onClick={() => void saveOwnerVisibility()}>
              保存可见性
            </Button>
          }
        >
          <div className="space-y-2">
            <SwitchField
              label="业务员可查看入库明细"
              hint="允许订单负责人看到仓库实收数量与差异"
              checked={ownerVisibility.receiving}
              onChange={(checked) => setOwnerVisibility((v) => ({ ...v, receiving: checked }))}
            />
            <SwitchField
              label="业务员可查看质检报告"
              hint="允许订单负责人查看质检照片与质检备注"
              checked={ownerVisibility.inspection}
              onChange={(checked) => setOwnerVisibility((v) => ({ ...v, inspection: checked }))}
            />
            <SwitchField
              label="业务员可查看装箱详情"
              hint="允许订单负责人查看箱数、重量体积与面单号"
              checked={ownerVisibility.packing}
              onChange={(checked) => setOwnerVisibility((v) => ({ ...v, packing: checked }))}
            />
          </div>

          <div className="mt-4 border-t border-slate-100 pt-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Wallet className="h-4 w-4 text-slate-500" />
                <span className="text-xs font-semibold text-slate-800">收付款凭证查看权限</span>
              </div>
              <Button size="sm" variant="primary" icon={Save} loading={savingPayments} onClick={() => void savePaymentPermissions()}>
                保存财务权限
              </Button>
            </div>
            <SearchInput
              value={paymentSearch}
              onChange={setPaymentSearch}
              placeholder="搜索账号设置水单权限…"
              className="mb-2"
            />
            <div className="app-scroll max-h-48 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200/80">
              {filteredUsersForPayment.map((user) => {
                const access = paymentAccessMap[user.id] || 'none'
                return (
                  <div key={user.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                    <div className="min-w-0">
                      <div className="truncate font-medium text-slate-800">{user.username}</div>
                      <div className="truncate text-xs text-slate-400">{user.email}</div>
                    </div>
                    <SelectInput
                      value={access}
                      onChange={(e) =>
                        setPaymentAccessMap((prev) => ({
                          ...prev,
                          [user.id]: e.target.value as TradePaymentRecordAccess,
                        }))
                      }
                      className="w-36! shrink-0"
                    >
                      <option value="none">不可见</option>
                      <option value="own">仅本人订单</option>
                      <option value="all">全部订单</option>
                    </SelectInput>
                  </div>
                )
              })}
            </div>
          </div>
        </SectionCard>
      </div>

      {/* 3. Ordoro API 账号与面单权限 */}
      <SectionCard
        title="Ordoro API 账号与面单打印配置"
        description="为各业务员或管理员配置各自的 Ordoro API Key，启用后即可在订单中心自动识别查重与一键打印对应产品面单。"
        icon={KeyRound}
        iconTone="amber"
      >
        <OrdoroAccountsPanel users={users} />
      </SectionCard>
    </div>
  )
}
