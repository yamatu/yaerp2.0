'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Briefcase,
  CheckCircle2,
  Eye,
  KeyRound,
  Layers,
  Lock,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Wallet,
} from 'lucide-react'
import api from '@/lib/api'
import { formatUserDisplayName } from '@/lib/formatUserName'
import type {
  TradeModules,
  TradeOwnerVisibility,
  TradePaymentRecordAccess,
  TradePosition,
  TradeSettings,
  User,
} from '@/types'
import { OrdoroAccountsPanel } from '@/components/trade/OrdoroAccountsPanel'
import {
  Button,
  CheckboxRow,
  LoadingState,
  Notice,
  SearchInput,
  SectionCard,
  SelectInput,
  StatusBadge,
  SwitchField,
} from './ui'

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
  forwarder: true,
  shipment: true,
  show_legacy_stages: false,
  settlement_start_day: 1,
}

const DEFAULT_VISIBILITY: TradeOwnerVisibility = {
  receiving: true,
  inspection: true,
  packing: true,
  forwarder: true,
}

const STAGE_LABEL_MAP: Record<string, string> = {
  inquiry: '客户询价',
  supplier_quote: '供应商询价',
  quotation: '对客报价',
  purchase: '采购下单',
  receiving: '仓储入库',
  inspection: '质检验货',
  packing: '装箱打单',
  forwarder: '发往货代',
  shipment: '国际发货',
  completed: '完结监管',
  // Legacy aliases kept as fallback
  lead_quote: '建单 / 报价',
  warehouse: '仓储入库',
  shipping: '物流发货',
  all: '全局协同',
}

type AccessTone = 'allow' | 'scoped' | 'deny'

interface PositionVisibilityRule {
  code: string
  name: string
  stageLabel: string
  customer: { text: string; tone: AccessTone }
  sellPrice: { text: string; tone: AccessTone }
  purchaseCost: { text: string; tone: AccessTone }
  profitBoss: { text: string; tone: AccessTone }
  paymentProof: { text: string; tone: AccessTone }
  summary: string
}

const POSITION_VISIBILITY_MATRIX: PositionVisibilityRule[] = [
  {
    code: 'sourcing',
    name: '供应商询价',
    stageLabel: '供应商询价',
    customer: { text: '隐藏（受限客户）', tone: 'deny' },
    sellPrice: { text: '严禁可见', tone: 'deny' },
    purchaseCost: { text: '可见并可录价', tone: 'allow' },
    profitBoss: { text: '严禁可见', tone: 'deny' },
    paymentProof: { text: '默认关闭', tone: 'deny' },
    summary: '新招采购员标配之一：专注找厂比价、查历史采购价，完全隔离客户卖价与利润。',
  },
  {
    code: 'purchasing',
    name: '采购员',
    stageLabel: '采购下单',
    customer: { text: '隐藏（受限客户）', tone: 'deny' },
    sellPrice: { text: '严禁可见', tone: 'deny' },
    purchaseCost: { text: '全程可见', tone: 'allow' },
    profitBoss: { text: '严禁可见', tone: 'deny' },
    paymentProof: { text: '默认关闭', tone: 'deny' },
    summary: '新招采购员核心岗位：可管供应商、录采购价、跟进到货入库与质检返工，严禁看利润/客户卖价/水单。',
  },
  {
    code: 'sales',
    name: '业务员',
    stageLabel: '客户询价',
    customer: { text: '仅本人客户', tone: 'scoped' },
    sellPrice: { text: '仅本人订单', tone: 'scoped' },
    purchaseCost: { text: '严禁可见', tone: 'deny' },
    profitBoss: { text: '严禁可见', tone: 'deny' },
    paymentProof: { text: '仅本人上传', tone: 'scoped' },
    summary: '跟进自有客户、建单、对客报价与生成 PI，看不到供应商底价与公司利润。',
  },
  {
    code: 'quotation',
    name: '对客报价',
    stageLabel: '对客报价',
    customer: { text: '报价环节可见', tone: 'scoped' },
    sellPrice: { text: '报价环节可见', tone: 'scoped' },
    purchaseCost: { text: '严禁可见', tone: 'deny' },
    profitBoss: { text: '严禁可见', tone: 'deny' },
    paymentProof: { text: '仅本人上传', tone: 'scoped' },
    summary: '负责编制和核对对客报价单，默认隐藏供应商采购底价与总利润。',
  },
  {
    code: 'warehouse',
    name: '仓管入库',
    stageLabel: '仓储入库',
    customer: { text: '隐藏', tone: 'deny' },
    sellPrice: { text: '严禁可见', tone: 'deny' },
    purchaseCost: { text: '严禁可见', tone: 'deny' },
    profitBoss: { text: '严禁可见', tone: 'deny' },
    paymentProof: { text: '不可见', tone: 'deny' },
    summary: '仅看到 SKU、规格、图片与实收数量，零价格零利润。',
  },
  {
    code: 'quality',
    name: '质检验货',
    stageLabel: '质检验货',
    customer: { text: '隐藏', tone: 'deny' },
    sellPrice: { text: '严禁可见', tone: 'deny' },
    purchaseCost: { text: '严禁可见', tone: 'deny' },
    profitBoss: { text: '严禁可见', tone: 'deny' },
    paymentProof: { text: '不可见', tone: 'deny' },
    summary: '负责到货验货与拍照留档，零价格零利润。',
  },
  {
    code: 'packing',
    name: '装箱打单',
    stageLabel: '装箱打单',
    customer: { text: '仅收货地址', tone: 'scoped' },
    sellPrice: { text: '严禁可见', tone: 'deny' },
    purchaseCost: { text: '严禁可见', tone: 'deny' },
    profitBoss: { text: '严禁可见', tone: 'deny' },
    paymentProof: { text: '不可见', tone: 'deny' },
    summary: '负责分箱、称重、打印 SKU 标签与装箱单，零价格零利润。',
  },
  {
    code: 'forwarder',
    name: '货代发运员',
    stageLabel: '发往货代',
    customer: { text: '仅收货目的地', tone: 'scoped' },
    sellPrice: { text: '严禁可见', tone: 'deny' },
    purchaseCost: { text: '严禁可见', tone: 'deny' },
    profitBoss: { text: '严禁可见', tone: 'deny' },
    paymentProof: { text: '不可见', tone: 'deny' },
    summary: '负责安排发往上海/宁波等货代网点、登记国内快递单号并跟踪货代签收，零价格零利润。',
  },
  {
    code: 'logistics',
    name: '物流发货',
    stageLabel: '国际发货',
    customer: { text: '仅收货目的地', tone: 'scoped' },
    sellPrice: { text: '严禁可见', tone: 'deny' },
    purchaseCost: { text: '严禁可见', tone: 'deny' },
    profitBoss: { text: '严禁可见', tone: 'deny' },
    paymentProof: { text: '不可见', tone: 'deny' },
    summary: '负责 DHL/FedEx/UPS 国际单号与物流状态跟踪，看不到货款卖价、采购价与利润。',
  },
  {
    code: 'manager',
    name: '业务负责人',
    stageLabel: '完结监管',
    customer: { text: '全部可见', tone: 'allow' },
    sellPrice: { text: '全部可见', tone: 'allow' },
    purchaseCost: { text: '全部可见', tone: 'allow' },
    profitBoss: { text: '全部可见', tone: 'allow' },
    paymentProof: { text: '全部可见', tone: 'allow' },
    summary: '等同老板/主管视角：查看全流程、利润核算、业务员业绩与老板面板。',
  },
]

interface RoleTemplatePreset {
  id: string
  name: string
  badge: string
  recommended?: boolean
  codes: string[]
  description: string
  isolationNote: string
}

const ROLE_PRESETS: RoleTemplatePreset[] = [
  {
    id: 'buyer_strict',
    name: '专职采购员（严防看利润）',
    badge: '招采购推荐',
    recommended: true,
    codes: ['sourcing', 'purchasing'],
    description: '授予「供应商询价 + 采购下单」两岗，覆盖找厂比价、采购下单、供应商库、采购价格库与到货质检跟进。',
    isolationNote: '自动屏蔽：客户卖价、利润与毛利率、老板面板、客户联系方式、收款水单、AI 利润核算工具。',
  },
  {
    id: 'sales_standard',
    name: '外贸业务员',
    badge: '销售岗',
    codes: ['sales'],
    description: '授予「业务员」岗，管理本人客户、创建询价/成交单、发送 PI 并跟进履约进度。',
    isolationNote: '自动屏蔽：采购底价、供应商成本、他人客户资料、总利润与老板面板。',
  },
  {
    id: 'warehouse_ops',
    name: '仓库 / 质检 / 打包专员',
    badge: '履约零价格',
    codes: ['warehouse', 'quality', 'packing'],
    description: '授予「仓管 + 质检 + 装箱」三岗，专注收货点验、拍验货图、分箱打面单。',
    isolationNote: '自动屏蔽：所有对客卖价、所有采购底价、利润与收款凭证。',
  },
  {
    id: 'logistics_ops',
    name: '物流单证专员',
    badge: '发货岗',
    codes: ['packing', 'forwarder', 'logistics'],
    description: '授予「装箱打单 + 货代发运 + 国际发货」三岗，处理面单、发往上海/宁波货代与 DHL 国际运单。',
    isolationNote: '自动屏蔽：货款售价、采购成本与利润明细。',
  },
  {
    id: 'boss_manager',
    name: '业务经理 / 合伙人',
    badge: '全流程 + 老板面板',
    codes: ['manager'],
    description: '授予「业务负责人」岗，可监管所有订单并查看老板经营利润面板。',
    isolationNote: '完整权限：可同时查看卖价、采购成本、利润分析与全部业务员报表。',
  },
]

function AccessPill({ text, tone }: { text: string; tone: AccessTone }) {
  const cls =
    tone === 'allow'
      ? 'border-emerald-200/90 bg-emerald-50 text-emerald-700'
      : tone === 'scoped'
        ? 'border-sky-200/90 bg-sky-50 text-[#2F567E]'
        : 'border-rose-200/80 bg-rose-50/80 text-rose-700'
  return (
    <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${cls}`}>
      {text}
    </span>
  )
}

export function TradePermissionsTab({ users }: TradePermissionsTabProps) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [positions, setPositions] = useState<TradePosition[]>([])
  const [assignments, setAssignments] = useState<Record<string, number[]>>({})
  const [savingPositions, setSavingPositions] = useState(false)
  const [positionUserFilter, setPositionUserFilter] = useState('')
  const [presetUserId, setPresetUserId] = useState<number>(0)
  const [showMatrix, setShowMatrix] = useState(true)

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

  const nonAdminUsers = useMemo(
    () => users.filter((u) => !u.roles?.some((r) => r.code === 'admin')),
    [users],
  )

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

  /** Detect non-admin/non-manager accounts holding conflicting buy+sell roles or risky buyer payment overrides. */
  const securityAlerts = useMemo(() => {
    const alerts: Array<{ userId: number; username: string; kind: 'mixed' | 'payment'; message: string }> = []
    for (const user of nonAdminUsers) {
      const held = new Set<string>()
      for (const [code, ids] of Object.entries(assignments)) {
        if ((ids || []).includes(user.id)) held.add(code)
      }
      if (held.has('manager')) continue
      const hasBuy = held.has('sourcing') || held.has('purchasing')
      const hasSell = held.has('sales') || held.has('quotation')
      if (hasBuy && hasSell) {
        alerts.push({
          userId: user.id,
          username: formatUserDisplayName(user.username),
          kind: 'mixed',
          message:
            '同时分配了「卖价侧（业务员/对客报价）」与「采购侧（寻源/采购员）」岗位。系统虽已开启互斥保护，仍建议将销售与采购账号分离，避免跨环节比对利润。',
        })
      }
      const payAccess = paymentAccessMap[user.id] || 'none'
      if (hasBuy && !hasSell && payAccess !== 'none') {
        alerts.push({
          userId: user.id,
          username: formatUserDisplayName(user.username),
          kind: 'payment',
          message:
            '该采购账号被额外授予了「收款水单」查看权限，客户打款水单可能暴露销售收款总额，建议将水单权限设为「不可见」。',
        })
      }
    }
    return alerts
  }, [assignments, nonAdminUsers, paymentAccessMap])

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

  const applyPresetToUser = (preset: RoleTemplatePreset) => {
    if (!presetUserId) {
      setError('请先在下方选择要套用岗位模板的员工账号。')
      return
    }
    const target = users.find((u) => u.id === presetUserId)
    const presetSet = new Set(preset.codes)
    setAssignments((prev) => {
      const next: Record<string, number[]> = {}
      const allCodes = new Set([...positions.map((p) => p.code), ...Object.keys(prev)])
      for (const code of allCodes) {
        const list = (prev[code] || []).filter((id) => id !== presetUserId)
        if (presetSet.has(code)) list.push(presetUserId)
        next[code] = list
      }
      return next
    })
    if (preset.id === 'buyer_strict' || preset.id === 'warehouse_ops' || preset.id === 'logistics_ops') {
      setPaymentAccessMap((prev) => ({ ...prev, [presetUserId]: 'none' }))
    }
    setError('')
    setNotice(
      `已为「${formatUserDisplayName(target?.username) || `账号 #${presetUserId}`}」套用【${preset.name}】模板，请点击右上角「保存岗位分配」使其生效。`,
    )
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
        <Notice tone="success" title="已更新" onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}

      {/* 0. 岗位防泄密隔离说明与一键岗位模板 */}
      <SectionCard
        title="外贸岗位数据隔离规则 & 新员工一键模板（防采购看利润）"
        description="系统在后端接口、产品报价库、AI 助手与导出表格四层强制执行卖价/成本隔离：非管理员与非业务负责人绝不同时看到客户卖价与采购成本。"
        icon={Lock}
        iconTone="emerald"
        actions={
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setShowMatrix((v) => !v)}
          >
            {showMatrix ? '收起权限矩阵' : '展开权限矩阵'}
          </Button>
        }
      >
        {/* 一键套用模板栏 */}
        <div className="rounded-xl border border-[#2F567E]/20 bg-[#2F567E]/[0.03] p-3.5">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-[#2F567E]" />
              <span className="text-xs font-semibold text-slate-900">
                快捷入职配置：先选员工账号，再一键套用标准岗位组合
              </span>
            </div>
            <div className="flex items-center gap-2">
              <SelectInput
                value={presetUserId ? String(presetUserId) : ''}
                onChange={(e) => setPresetUserId(Number(e.target.value) || 0)}
                className="w-56!"
              >
                <option value="">选择要配置的员工账号…</option>
                {users.map((u) => {
                  const isAdm = u.roles?.some((r) => r.code === 'admin')
                  return (
                    <option key={u.id} value={String(u.id)}>
                      {formatUserDisplayName(u.username)}
                      {isAdm ? '（管理员）' : ''}
                    </option>
                  )
                })}
              </SelectInput>
            </div>
          </div>

          <div className="mt-3 grid gap-2.5 md:grid-cols-2 xl:grid-cols-5">
            {ROLE_PRESETS.map((preset) => (
              <div
                key={preset.id}
                className={`flex flex-col justify-between rounded-lg border p-3 transition ${
                  preset.recommended
                    ? 'border-[#2F567E]/45 bg-white shadow-2xs ring-1 ring-[#2F567E]/15'
                    : 'border-slate-200/90 bg-white hover:border-slate-300'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-xs font-semibold text-slate-900">{preset.name}</span>
                  </div>
                  <div className="mt-1">
                    <StatusBadge tone={preset.recommended ? 'sky' : 'slate'}>{preset.badge}</StatusBadge>
                  </div>
                  <p className="mt-2 text-[11px] leading-relaxed text-slate-600">{preset.description}</p>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">{preset.isolationNote}</p>
                </div>
                <button
                  type="button"
                  onClick={() => applyPresetToUser(preset)}
                  className={`mt-3 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition ${
                    preset.recommended
                      ? 'bg-[#2F567E] text-white hover:bg-[#244668]'
                      : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  套用到已选员工
                </button>
              </div>
            ))}
          </div>

          <p className="mt-2.5 text-[11px] text-slate-500">
            提示：招新采购时，除配置「供应商询价 + 采购下单」外，请勿将包含利润列的业务工作簿共享给该采购账号（工作簿权限默认仅所有者与管理员可见）。
          </p>
        </div>

        {/* 风险冲突自动巡检 */}
        {securityAlerts.length > 0 && (
          <div className="mt-3 space-y-2">
            {securityAlerts.map((alert) => (
              <div
                key={`${alert.userId}-${alert.kind}`}
                className="flex items-start gap-2.5 rounded-lg border border-amber-200/90 bg-amber-50/70 px-3 py-2.5 text-xs text-amber-900"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <div>
                  <span className="font-semibold">权限隔离提醒 · {alert.username}：</span>
                  <span className="text-amber-800">{alert.message}</span>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 九大岗位可见性矩阵 */}
        {showMatrix && (
          <div className="mt-3 overflow-hidden rounded-xl border border-slate-200/90">
            <div className="app-scroll overflow-x-auto">
              <table className="w-full min-w-[820px] text-xs">
                <thead className="bg-slate-50 text-left text-[11px] font-semibold text-slate-500">
                  <tr>
                    <th className="px-3 py-2.5">外贸岗位</th>
                    <th className="px-3 py-2.5">负责环节</th>
                    <th className="px-3 py-2.5">客户资料</th>
                    <th className="px-3 py-2.5">对客卖价 / 报价库</th>
                    <th className="px-3 py-2.5">供应商 / 采购价</th>
                    <th className="px-3 py-2.5">利润 & 老板面板</th>
                    <th className="px-3 py-2.5">收款水单</th>
                    <th className="px-3 py-2.5">适用说明</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {POSITION_VISIBILITY_MATRIX.map((row) => (
                    <tr
                      key={row.code}
                      className={
                        row.code === 'purchasing' || row.code === 'sourcing'
                          ? 'bg-[#2F567E]/[0.025]'
                          : 'hover:bg-slate-50/60'
                      }
                    >
                      <td className="whitespace-nowrap px-3 py-2 font-semibold text-slate-900">
                        {row.name}
                        {(row.code === 'purchasing' || row.code === 'sourcing') && (
                          <span className="ml-1.5 rounded bg-[#2F567E]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#2F567E]">
                            采购线
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-slate-600">{row.stageLabel}</td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <AccessPill text={row.customer.text} tone={row.customer.tone} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <AccessPill text={row.sellPrice.text} tone={row.sellPrice.tone} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <AccessPill text={row.purchaseCost.text} tone={row.purchaseCost.tone} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <AccessPill text={row.profitBoss.text} tone={row.profitBoss.tone} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <AccessPill text={row.paymentProof.text} tone={row.paymentProof.tone} />
                      </td>
                      <td className="max-w-xs px-3 py-2 text-[11px] leading-relaxed text-slate-500">
                        {row.summary}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </SectionCard>

      {/* 1. 岗位与业务人员分配（包含 admin） */}
      <SectionCard
        title="订单流程岗位分配（支持管理员自身配置）"
        description="按订单履约环节精确分配人员；所有启用账号（含管理员）均可配置，改完后点击「保存岗位分配」即刻生效。"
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
            const isProcurementSeat = pos.code === 'purchasing' || pos.code === 'sourcing'
            const isProfitSeat = pos.code === 'manager'
            return (
              <div
                key={pos.code}
                className={`flex flex-col rounded-xl border p-3 ${
                  isProcurementSeat
                    ? 'border-[#2F567E]/30 bg-[#2F567E]/[0.02]'
                    : isProfitSeat
                      ? 'border-amber-200/90 bg-amber-50/20'
                      : 'border-slate-200/90 bg-slate-50/40'
                }`}
              >
                <div className="mb-2 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-semibold text-slate-900">{pos.name}</span>
                      <StatusBadge tone={isProcurementSeat ? 'sky' : isProfitSeat ? 'amber' : 'slate'}>
                        {STAGE_LABEL_MAP[pos.stage] || pos.stage}
                      </StatusBadge>
                    </div>
                    {pos.description && <p className="mt-0.5 text-xs text-slate-500">{pos.description}</p>}
                    {isProcurementSeat && (
                      <div className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-[#2F567E]">
                        <Lock className="h-3 w-3" />
                        不看客户卖价、利润、水单与老板面板
                      </div>
                    )}
                    {isProfitSeat && (
                      <div className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-amber-700">
                        <ShieldAlert className="h-3 w-3" />
                        含全部利润与老板面板权限，请仅授主管
                      </div>
                    )}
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
                            <span className="truncate">{formatUserDisplayName(user.username)}</span>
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
              label="发往货代（Forwarder）"
              hint="走 DHL 等国际快递前，先发往上海/宁波等货代并跟踪国内单号与签收"
              checked={modules.forwarder !== false}
              onChange={(checked) => setModules((m) => ({ ...m, forwarder: checked }))}
            />
            <SwitchField
              label="国际发货（Shipment）"
              hint="DHL / FedEx / UPS 国际物流跟踪单号与发货状态"
              checked={modules.shipment}
              onChange={(checked) => setModules((m) => ({ ...m, shipment: checked }))}
            />
          </div>
        </SectionCard>

        <SectionCard
          title="业务员下游可见与收付款权限"
          description="设置下单业务员查看仓配质检信息的范围，以及每人的财务水单权限（采购岗位默认不可见水单，防止暴露客户回款金额）。"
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
            <SwitchField
              label="业务员可查看发往货代进度"
              hint="允许订单负责人查看货代网点（上海/宁波等）、国内快递单号与签收状态"
              checked={ownerVisibility.forwarder !== false}
              onChange={(checked) => setOwnerVisibility((v) => ({ ...v, forwarder: checked }))}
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
                      <div className="truncate font-medium text-slate-800">{formatUserDisplayName(user.username)}</div>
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
