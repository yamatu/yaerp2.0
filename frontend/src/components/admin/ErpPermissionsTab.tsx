'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  CheckSquare,
  Layers,
  Lock,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  ShieldCheck,
} from 'lucide-react'
import {
  Button,
  EmptyState,
  LoadingState,
  Notice,
  SectionCard,
  StatusBadge,
} from '@/components/admin/ui'
import { useToast } from '@/components/admin/feedback'
import { ERP_MODULE_REGISTRY, getModuleMeta } from '@/components/platform/erpModuleRegistry'
import platformApi, { notifyPlatformConfigChanged } from '@/lib/erp/platformApi'
import type { Role } from '@/types'
import type { ErpModuleConfig, ErpRolePermission } from '@/types/erpPlatform'

type PermBoolKey =
  | 'can_read'
  | 'can_create'
  | 'can_write'
  | 'can_delete'
  | 'can_submit'
  | 'can_cancel'
  | 'can_export'
  | 'can_print'
  | 'only_own'
  | 'can_view_price'
  | 'can_view_cost'

const PERM_COLUMNS: Array<{ key: PermBoolKey; label: string; shortLabel: string; hint: string; sensitive?: boolean }> = [
  { key: 'can_read', label: '查看', shortLabel: '查看', hint: '允许查看模块与单据列表' },
  { key: 'can_create', label: '新建', shortLabel: '新建', hint: '允许创建新单据草稿' },
  { key: 'can_write', label: '编辑', shortLabel: '编辑', hint: '允许修改草稿字段' },
  { key: 'can_delete', label: '删除', shortLabel: '删除', hint: '允许删除未提交草稿' },
  { key: 'can_submit', label: '提交', shortLabel: '提交', hint: '允许正式提交生效并过账' },
  { key: 'can_cancel', label: '取消', shortLabel: '取消', hint: '允许取消并红字冲销已提交单据' },
  { key: 'can_export', label: '导出', shortLabel: '导出', hint: '允许导出 Excel / CSV 报表' },
  { key: 'can_print', label: '打印', shortLabel: '打印', hint: '允许预览与打印单据' },
  { key: 'only_own', label: '仅本人', shortLabel: '仅本人', hint: '仅可见本人创建或负责的数据', sensitive: true },
  { key: 'can_view_price', label: '看卖价', shortLabel: '卖价', hint: '允许查看销售价与应收金额', sensitive: true },
  { key: 'can_view_cost', label: '看成本', shortLabel: '成本', hint: '允许查看采购成本、库存估值与利润', sensitive: true },
]

const MATRIX_MODULE_KEYS = [
  'crm',
  'wms',
  'procurement',
  'finance',
  'assets',
  'manufacturing',
  'quality',
  'projects',
  'support',
  'hr',
  'trade',
  'erp_workspace',
]

function emptyPerm(roleId: number, moduleKey: string): ErpRolePermission {
  return {
    role_id: roleId,
    module_key: moduleKey,
    doctype: '*',
    can_read: false,
    can_create: false,
    can_write: false,
    can_delete: false,
    can_submit: false,
    can_cancel: false,
    can_export: false,
    can_print: true,
    only_own: false,
    can_view_price: false,
    can_view_cost: false,
  }
}

export function ErpPermissionsTab() {
  const toast = useToast()
  const [roles, setRoles] = useState<Role[]>([])
  const [modules, setModules] = useState<ErpModuleConfig[]>([])
  const [serverPerms, setServerPerms] = useState<ErpRolePermission[]>([])
  const [draftPerms, setDraftPerms] = useState<Record<string, ErpRolePermission>>({})
  const [selectedRoleId, setSelectedRoleId] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [onlyEnabled, setOnlyEnabled] = useState(false)

  const buildRoleDraft = useCallback(
    (roleId: number, list: ErpRolePermission[]) => {
      const map: Record<string, ErpRolePermission> = {}
      for (const key of MATRIX_MODULE_KEYS) {
        const found = list.find(
          (p) => p.role_id === roleId && p.module_key === key && (p.doctype === '*' || !p.doctype),
        )
        map[key] = found ? { ...found, doctype: '*' } : emptyPerm(roleId, key)
      }
      return map
    },
    [],
  )

  const loadMatrix = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await platformApi.getRolePermissionsMatrix()
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || '加载 ERP 模块权限矩阵失败')
      }
      const nextRoles = Array.isArray(res.data.roles) ? res.data.roles : []
      const nextModules = Array.isArray(res.data.modules) ? res.data.modules : []
      const nextPerms = Array.isArray(res.data.permissions) ? res.data.permissions : []
      setRoles(nextRoles)
      setModules(nextModules)
      setServerPerms(nextPerms)

      const targetRoleId =
        selectedRoleId && nextRoles.some((r) => r.id === selectedRoleId)
          ? selectedRoleId
          : (nextRoles.find((r) => r.code !== 'admin')?.id ?? nextRoles[0]?.id ?? null)
      setSelectedRoleId(targetRoleId)
      if (targetRoleId) {
        setDraftPerms(buildRoleDraft(targetRoleId, nextPerms))
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载 ERP 模块权限矩阵失败')
    } finally {
      setLoading(false)
    }
  }, [buildRoleDraft, selectedRoleId])

  useEffect(() => {
    void loadMatrix()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const selectRole = (roleId: number) => {
    setSelectedRoleId(roleId)
    setDraftPerms(buildRoleDraft(roleId, serverPerms))
  }

  const selectedRole = roles.find((r) => r.id === selectedRoleId) || null
  const isAdminRole = selectedRole?.code === 'admin'

  const enabledMap = useMemo(() => {
    const map = new Map<string, boolean>()
    modules.forEach((m) => map.set(m.module_key, m.enabled))
    return map
  }, [modules])

  const visibleModuleKeys = useMemo(() => {
    return MATRIX_MODULE_KEYS.filter((key) => !onlyEnabled || enabledMap.get(key) === true)
  }, [enabledMap, onlyEnabled])

  const dirty = useMemo(() => {
    if (!selectedRoleId || isAdminRole) return false
    const baseline = buildRoleDraft(selectedRoleId, serverPerms)
    return MATRIX_MODULE_KEYS.some((key) => {
      const a = draftPerms[key]
      const b = baseline[key]
      if (!a || !b) return false
      return PERM_COLUMNS.some((col) => Boolean(a[col.key]) !== Boolean(b[col.key]))
    })
  }, [buildRoleDraft, draftPerms, isAdminRole, selectedRoleId, serverPerms])

  const toggleFlag = (moduleKey: string, flag: PermBoolKey) => {
    if (isAdminRole || !selectedRoleId) return
    setDraftPerms((prev) => {
      const current = prev[moduleKey] || emptyPerm(selectedRoleId, moduleKey)
      const nextVal = !current[flag]
      const updated: ErpRolePermission = { ...current, [flag]: nextVal }
      // Enabling write/create/submit/cancel/export implies read
      if (
        nextVal &&
        flag !== 'only_own' &&
        flag !== 'can_read'
      ) {
        updated.can_read = true
      }
      // Disabling read clears write actions
      if (!nextVal && flag === 'can_read') {
        updated.can_create = false
        updated.can_write = false
        updated.can_delete = false
        updated.can_submit = false
        updated.can_cancel = false
        updated.can_export = false
      }
      return { ...prev, [moduleKey]: updated }
    })
  }

  const applyPresetToRole = (preset: 'full' | 'readonly' | 'clear') => {
    if (isAdminRole || !selectedRoleId) return
    setDraftPerms((prev) => {
      const next = { ...prev }
      for (const key of visibleModuleKeys) {
        if (preset === 'full') {
          next[key] = {
            ...emptyPerm(selectedRoleId, key),
            can_read: true,
            can_create: true,
            can_write: true,
            can_delete: true,
            can_submit: true,
            can_cancel: true,
            can_export: true,
            can_print: true,
            only_own: false,
            can_view_price: true,
            can_view_cost: true,
          }
        } else if (preset === 'readonly') {
          next[key] = {
            ...emptyPerm(selectedRoleId, key),
            can_read: true,
            can_print: true,
          }
        } else {
          next[key] = emptyPerm(selectedRoleId, key)
        }
      }
      return next
    })
  }

  const handleSave = async () => {
    if (!selectedRoleId || isAdminRole || saving) return
    setSaving(true)
    try {
      const payload = MATRIX_MODULE_KEYS.map((key) => ({
        ...(draftPerms[key] || emptyPerm(selectedRoleId, key)),
        role_id: selectedRoleId,
        module_key: key,
        doctype: '*',
      }))
      const res = await platformApi.saveRolePermissions(payload)
      if (res.code !== 0) {
        throw new Error(res.message || '保存权限矩阵失败')
      }
      notifyPlatformConfigChanged()
      toast.success(`角色「${selectedRole?.name}」的 ERP 模块权限已保存并即时生效`)
      await loadMatrix()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存权限矩阵失败')
    } finally {
      setSaving(false)
    }
  }

  if (loading && roles.length === 0) {
    return <LoadingState label="正在加载角色与 ERP 模块权限矩阵..." />
  }

  return (
    <div className="space-y-3">
      {error && (
        <Notice
          tone="danger"
          action={
            <Button size="sm" icon={RefreshCw} onClick={() => void loadMatrix()}>
              重试
            </Button>
          }
        >
          {error}
        </Notice>
      )}

      <div className="grid gap-3 xl:grid-cols-[270px_minmax(0,1fr)]">
        {/* Left: Roles List */}
        <SectionCard
          title="企业角色"
          description="多角色员工取操作并集、最小数据限制；敏感卖价与成本默认最小权限。"
          icon={Shield}
          flush
          className="xl:self-start"
          actions={
            <Button size="sm" icon={RefreshCw} onClick={() => void loadMatrix()} loading={loading}>
              刷新
            </Button>
          }
        >
          {roles.length === 0 ? (
            <EmptyState compact icon={Shield} title="暂无角色" description="请先前往角色管理创建角色。" />
          ) : (
            <ul className="divide-y divide-slate-100">
              {roles.map((role) => {
                const active = role.id === selectedRoleId
                const grantedCount =
                  role.code === 'admin'
                    ? MATRIX_MODULE_KEYS.length
                    : serverPerms.filter(
                        (p) => p.role_id === role.id && p.can_read && MATRIX_MODULE_KEYS.includes(p.module_key),
                      ).length
                return (
                  <li key={role.id}>
                    <button
                      type="button"
                      onClick={() => selectRole(role.id)}
                      className={`flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left transition ${
                        active ? 'bg-[#2F567E]/[0.08] text-[#224264]' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-semibold">{role.name}</span>
                          {role.code === 'admin' && (
                            <StatusBadge tone="amber">系统全权</StatusBadge>
                          )}
                        </div>
                        <div className="truncate text-[11px] text-slate-400">
                          {role.code} · 已授权 {grantedCount} 个模块
                        </div>
                      </div>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </SectionCard>

        {/* Right: Permission Matrix */}
        <SectionCard
          title={selectedRole ? `ERP 模块权限矩阵 · ${selectedRole.name}` : 'ERP 模块权限矩阵'}
          description="严格贯彻岗位隔离：业务员不看采购成本与应付，采购员不看客户卖价与毛利，仓库默认仅见数量。"
          icon={Layers}
          iconTone="sky"
          flush
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={onlyEnabled}
                  onChange={(e) => setOnlyEnabled(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#2F567E]"
                />
                仅显示已启用模块
              </label>
              {!isAdminRole && (
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={RotateCcw}
                    disabled={!dirty || saving}
                    onClick={() => selectedRoleId && selectRole(selectedRoleId)}
                  >
                    还原
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    icon={Save}
                    loading={saving}
                    disabled={!dirty}
                    onClick={() => void handleSave()}
                  >
                    保存权限
                  </Button>
                </>
              )}
            </div>
          }
        >
          {isAdminRole && (
            <div className="border-b border-amber-100 bg-amber-50/70 px-4 py-3 text-xs text-amber-900">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <ShieldCheck className="h-4 w-4 text-amber-600" />
                系统管理员（admin）默认拥有全部已启用模块的完整操作、价格与成本权限，受系统保护不可降权。
              </span>
            </div>
          )}

          {!isAdminRole && selectedRole && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-2 text-xs">
              <span className="text-slate-500">快捷填充当前角色（仅影响下方可见模块）：</span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => applyPresetToRole('readonly')}
                  className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                >
                  全部只读
                </button>
                <button
                  type="button"
                  onClick={() => applyPresetToRole('full')}
                  className="rounded-md border border-[#2F567E]/30 bg-[#2F567E]/[0.06] px-2.5 py-1 font-medium text-[#2F567E] hover:bg-[#2F567E]/10"
                >
                  全部全权
                </button>
                <button
                  type="button"
                  onClick={() => applyPresetToRole('clear')}
                  className="rounded-md border border-rose-200 bg-white px-2.5 py-1 font-medium text-rose-600 hover:bg-rose-50"
                >
                  清空全部
                </button>
              </div>
            </div>
          )}

          {/* Desktop Matrix Table */}
          <div className="hidden overflow-x-auto lg:block">
            <table className="min-w-full text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="sticky left-0 z-10 bg-slate-50 px-4 py-2.5 text-left font-semibold">
                    企业模块
                  </th>
                  {PERM_COLUMNS.map((col) => (
                    <th
                      key={col.key}
                      title={col.hint}
                      className={`whitespace-nowrap px-2 py-2.5 text-center font-semibold ${
                        col.sensitive ? 'text-amber-700' : ''
                      }`}
                    >
                      {col.shortLabel}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleModuleKeys.map((moduleKey) => {
                  const meta = getModuleMeta(moduleKey) || ERP_MODULE_REGISTRY[0]
                  const Icon = meta.icon
                  const isEnabled = enabledMap.get(moduleKey) !== false
                  const perm = draftPerms[moduleKey] || emptyPerm(selectedRoleId || 0, moduleKey)
                  return (
                    <tr key={moduleKey} className="hover:bg-slate-50/70">
                      <td className="sticky left-0 bg-white px-4 py-2.5">
                        <div className="flex items-center gap-2.5">
                          <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${meta.tileClass}`}>
                            <Icon className="h-3.5 w-3.5" />
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                              <span>{meta.label}</span>
                              {!isEnabled && (
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
                                  未启用
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>
                      {PERM_COLUMNS.map((col) => {
                        const checked = isAdminRole
                          ? col.key !== 'only_own'
                          : Boolean(perm[col.key])
                        return (
                          <td key={col.key} className="px-2 py-2.5 text-center">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={isAdminRole}
                              onChange={() => toggleFlag(moduleKey, col.key)}
                              aria-label={`${meta.label} - ${col.label}`}
                              className={`h-4 w-4 cursor-pointer rounded border-slate-300 disabled:cursor-not-allowed ${
                                col.sensitive ? 'accent-amber-600' : 'accent-[#2F567E]'
                              }`}
                            />
                          </td>
                        )
                      })}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile / Tablet Card Matrix */}
          <div className="divide-y divide-slate-100 lg:hidden">
            {visibleModuleKeys.map((moduleKey) => {
              const meta = getModuleMeta(moduleKey) || ERP_MODULE_REGISTRY[0]
              const Icon = meta.icon
              const isEnabled = enabledMap.get(moduleKey) !== false
              const perm = draftPerms[moduleKey] || emptyPerm(selectedRoleId || 0, moduleKey)
              return (
                <div key={moduleKey} className="space-y-2.5 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${meta.tileClass}`}>
                        <Icon className="h-4 w-4" />
                      </span>
                      <div>
                        <div className="text-sm font-semibold text-slate-900">{meta.label}</div>
                        <div className="text-[11px] text-slate-400">
                          {isEnabled ? '模块已启用' : '当前模式未启用（可预先配置权限）'}
                        </div>
                      </div>
                    </div>
                    {isAdminRole && <Lock className="h-4 w-4 text-amber-500" />}
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
                    {PERM_COLUMNS.map((col) => {
                      const checked = isAdminRole
                        ? col.key !== 'only_own'
                        : Boolean(perm[col.key])
                      return (
                        <button
                          key={col.key}
                          type="button"
                          disabled={isAdminRole}
                          onClick={() => toggleFlag(moduleKey, col.key)}
                          className={`flex h-9 items-center justify-center gap-1 rounded-lg border px-2 text-xs font-medium transition ${
                            checked
                              ? col.sensitive
                                ? 'border-amber-300 bg-amber-50 text-amber-800'
                                : 'border-[#2F567E]/40 bg-[#2F567E]/[0.08] text-[#224264]'
                              : 'border-slate-200 bg-white text-slate-500'
                          }`}
                        >
                          {checked && <CheckSquare className="h-3 w-3 shrink-0" />}
                          <span className="truncate">{col.shortLabel}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        </SectionCard>
      </div>
    </div>
  )
}

export default ErpPermissionsTab
