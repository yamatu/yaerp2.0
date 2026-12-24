'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  ArrowRight,
  GitPullRequestArrow,
  PencilLine,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { AdminShell } from '@/components/admin/AdminShell'
import { useConfirm, useToast } from '@/components/admin/feedback'
import {
  Button,
  EmptyState,
  Field,
  IconButton,
  LoadingState,
  Modal,
  Notice,
  SectionCard,
  SelectInput,
  StatusBadge,
  SwitchField,
  TextArea,
  TextInput,
} from '@/components/admin/ui'
import api from '@/lib/api'
import platformApi from '@/lib/erp/platformApi'
import { formatUserDisplayName } from '@/lib/formatUserName'
import type { PageData, Role, User } from '@/types'
import type {
  ErpWorkflowApproverType,
  ErpWorkflowCondition,
  ErpWorkflowConditionOp,
  ErpWorkflowDefinition,
  ErpWorkflowStep,
} from '@/types/erpPlatform'

const WORKFLOW_DOCTYPES = [
  { value: 'purchase_order', label: '采购订单 (PO)' },
  { value: 'expense_claim', label: '费用报销单' },
  { value: 'ar_invoice', label: '应收发票 / 红字冲销' },
  { value: 'ap_bill', label: '应付账单' },
  { value: 'stock_reconciliation', label: '库存盘点调账' },
  { value: 'credit_override', label: '客户超授信额度特批' },
  { value: 'leave_application', label: '员工请假申请' },
  { value: 'trade_order_discount', label: '外贸特批折扣' },
]

const CONDITION_FIELDS = [
  { value: 'total_amount_cny', label: '单据折合人民币金额 (CNY)' },
  { value: 'total_amount', label: '单据原币金额' },
  { value: 'discount_percent', label: '折扣比例 (%)' },
  { value: 'days', label: '请假天数' },
  { value: 'over_credit_amount', label: '超授信金额' },
  { value: 'department_id', label: '部门编号' },
]

const OP_LABELS: Record<ErpWorkflowConditionOp, string> = {
  gte: '大于等于 (≥)',
  gt: '大于 (>)',
  lte: '小于等于 (≤)',
  lt: '小于 (<)',
  eq: '等于 (=)',
  neq: '不等于 (≠)',
  contains: '包含',
  in: '属于集合',
  is_empty: '为空',
  not_empty: '非空',
}

const APPROVER_TYPE_LABELS: Record<ErpWorkflowApproverType, string> = {
  department_manager: '部门主管',
  role: '指定岗位角色',
  user: '指定审批员工',
  admin: '系统管理员',
}

interface PresetWorkflowTemplate {
  key: string
  name: string
  doctype: string
  description: string
  condition_logic: 'all' | 'any'
  conditions: ErpWorkflowCondition[]
  steps: ErpWorkflowStep[]
}

const PRESET_TEMPLATES: PresetWorkflowTemplate[] = [
  {
    key: 'po_50k',
    name: '采购订单 ≥ ¥50,000 两级审批',
    doctype: 'purchase_order',
    description: '单笔采购金额达到或超过 5 万元时，先由采购主管审核，再由财务主管或管理员终审。',
    condition_logic: 'all',
    conditions: [{ field: 'total_amount_cny', op: 'gte', value: 50000 }],
    steps: [
      { step_no: 1, name: '采购主管审核', approver_type: 'role', role_codes: ['purchase_manager'], mode: 'any', timeout_hours: 24 },
      { step_no: 2, name: '财务 / 总经理终审', approver_type: 'role', role_codes: ['finance_manager', 'admin'], mode: 'any', timeout_hours: 48 },
    ],
  },
  {
    key: 'expense_claim',
    name: '费用报销分级审批',
    doctype: 'expense_claim',
    description: '员工提交费用报销单后，经部门主管审批与财务主管复核后入账打款。',
    condition_logic: 'all',
    conditions: [{ field: 'total_amount_cny', op: 'gt', value: 0 }],
    steps: [
      { step_no: 1, name: '部门主管审批', approver_type: 'department_manager', mode: 'any', timeout_hours: 24 },
      { step_no: 2, name: '财务复核', approver_type: 'role', role_codes: ['finance_manager'], mode: 'any', timeout_hours: 24 },
    ],
  },
  {
    key: 'credit_override',
    name: '客户超授信额度特批',
    doctype: 'credit_override',
    description: '客户未结应收超过授信额度时，由销售经理与财务主管联合放行。',
    condition_logic: 'all',
    conditions: [{ field: 'over_credit_amount', op: 'gt', value: 0 }],
    steps: [
      { step_no: 1, name: '销售经理评估', approver_type: 'role', role_codes: ['sales_manager'], mode: 'any', timeout_hours: 12 },
      { step_no: 2, name: '财务风控终审', approver_type: 'role', role_codes: ['finance_manager', 'admin'], mode: 'any', timeout_hours: 24 },
    ],
  },
  {
    key: 'leave_3d',
    name: '员工请假 ≥ 3 天两级审批',
    doctype: 'leave_application',
    description: '单次请假 3 天及以上时，经部门主管审批后交人事主管备案终审。',
    condition_logic: 'all',
    conditions: [{ field: 'days', op: 'gte', value: 3 }],
    steps: [
      { step_no: 1, name: '部门主管审批', approver_type: 'department_manager', mode: 'any', timeout_hours: 24 },
      { step_no: 2, name: '人事主管审批', approver_type: 'role', role_codes: ['hr_manager'], mode: 'any', timeout_hours: 24 },
    ],
  },
]

interface WorkflowDraft {
  id?: number
  name: string
  doctype: string
  description: string
  priority: number
  condition_logic: 'all' | 'any'
  conditions: ErpWorkflowCondition[]
  steps: ErpWorkflowStep[]
  on_approve_action: 'auto_submit' | 'notify_only'
  on_reject_action: 'return_to_draft' | 'cancel'
  enabled: boolean
}

function doctypeLabel(dt: string) {
  return WORKFLOW_DOCTYPES.find((d) => d.value === dt)?.label || dt
}

export default function AdminWorkflowsPage() {
  const toast = useToast()
  const confirm = useConfirm()

  const [definitions, setDefinitions] = useState<ErpWorkflowDefinition[]>([])
  const [roles, setRoles] = useState<Role[]>([])
  const [users, setUsers] = useState<User[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<WorkflowDraft | null>(null)
  const [saving, setSaving] = useState(false)
  const [busyId, setBusyId] = useState<number | string | null>(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [wfRes, roleRes, userRes] = await Promise.all([
        platformApi.listWorkflowDefinitions(),
        api.get<Role[]>('/roles'),
        api.get<PageData<User>>('/users?page=1&size=500'),
      ])
      if (wfRes.code !== 0) throw new Error(wfRes.message || '加载审批流规则失败')
      setDefinitions(Array.isArray(wfRes.data) ? wfRes.data : [])
      if (roleRes.code === 0 && Array.isArray(roleRes.data)) setRoles(roleRes.data)
      if (userRes.code === 0 && userRes.data?.list) {
        setUsers(userRes.data.list.filter((u) => u.status === 1))
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载审批流规则失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const openEditor = (item?: ErpWorkflowDefinition) => {
    if (item) {
      setDraft({
        id: item.id,
        name: item.name,
        doctype: item.doctype,
        description: item.description || '',
        priority: item.priority ?? 100,
        condition_logic: item.condition_logic || 'all',
        conditions: Array.isArray(item.conditions) ? item.conditions.map((c) => ({ ...c })) : [],
        steps:
          Array.isArray(item.steps) && item.steps.length > 0
            ? item.steps.map((s, idx) => ({ ...s, step_no: idx + 1 }))
            : [{ step_no: 1, name: '部门主管审批', approver_type: 'department_manager', mode: 'any', timeout_hours: 24 }],
        on_approve_action: item.on_approve_action || 'auto_submit',
        on_reject_action: item.on_reject_action || 'return_to_draft',
        enabled: item.enabled,
      })
    } else {
      setDraft({
        name: '',
        doctype: 'purchase_order',
        description: '',
        priority: 100,
        condition_logic: 'all',
        conditions: [{ field: 'total_amount_cny', op: 'gte', value: 10000 }],
        steps: [
          {
            step_no: 1,
            name: '部门主管审核',
            approver_type: 'department_manager',
            mode: 'any',
            timeout_hours: 24,
          },
        ],
        on_approve_action: 'auto_submit',
        on_reject_action: 'return_to_draft',
        enabled: true,
      })
    }
  }

  const importPreset = async (preset: PresetWorkflowTemplate) => {
    setBusyId(preset.key)
    try {
      const res = await platformApi.createWorkflowDefinition({
        name: preset.name,
        doctype: preset.doctype,
        description: preset.description,
        priority: 100,
        condition_logic: preset.condition_logic,
        conditions: preset.conditions,
        steps: preset.steps,
        on_approve_action: 'auto_submit',
        on_reject_action: 'return_to_draft',
        enabled: true,
      })
      if (res.code !== 0) throw new Error(res.message || '导入模板失败')
      toast.success(`已导入审批流「${preset.name}」`)
      await loadData()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导入模板失败')
    } finally {
      setBusyId(null)
    }
  }

  const saveDraft = async () => {
    if (!draft || saving) return
    if (!draft.name.trim()) {
      toast.error('请填写审批流名称')
      return
    }
    if (draft.steps.length === 0) {
      toast.error('至少需要配置 1 个审批节点')
      return
    }
    setSaving(true)
    try {
      const normalizedSteps = draft.steps.map((s, idx) => ({
        ...s,
        step_no: idx + 1,
        name: s.name.trim() || `第 ${idx + 1} 级审批`,
      }))
      const payload = {
        name: draft.name.trim(),
        doctype: draft.doctype,
        description: draft.description.trim(),
        priority: Number(draft.priority) || 100,
        condition_logic: draft.condition_logic,
        conditions: draft.conditions,
        steps: normalizedSteps,
        on_approve_action: draft.on_approve_action,
        on_reject_action: draft.on_reject_action,
        enabled: draft.enabled,
      }
      const res = draft.id
        ? await platformApi.updateWorkflowDefinition(draft.id, payload)
        : await platformApi.createWorkflowDefinition(payload)
      if (res.code !== 0) throw new Error(res.message || '保存审批流失败')
      setDraft(null)
      toast.success('审批流规则已保存')
      await loadData()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存审批流失败')
    } finally {
      setSaving(false)
    }
  }

  const toggleEnabled = async (item: ErpWorkflowDefinition) => {
    setBusyId(item.id)
    try {
      const res = await platformApi.updateWorkflowDefinition(item.id, {
        ...item,
        enabled: !item.enabled,
      })
      if (res.code !== 0) throw new Error(res.message || '切换状态失败')
      setDefinitions((prev) =>
        prev.map((d) => (d.id === item.id ? { ...d, enabled: !item.enabled } : d)),
      )
      toast.success(!item.enabled ? `已启用「${item.name}」` : `已停用「${item.name}」`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '切换状态失败')
    } finally {
      setBusyId(null)
    }
  }

  const removeDefinition = async (item: ErpWorkflowDefinition) => {
    const ok = await confirm({
      title: `删除审批流「${item.name}」？`,
      message: '删除后不影响正在进行中的审批实例，后续新提交单据将不再命中此规则。',
      confirmText: '确认删除',
    })
    if (!ok) return
    setBusyId(item.id)
    try {
      const res = await platformApi.deleteWorkflowDefinition(item.id)
      if (res.code !== 0) throw new Error(res.message || '删除失败')
      toast.success('审批流规则已删除')
      await loadData()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除失败')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <AdminShell
      title="可视化企业审批流规则"
      description="按金额、折扣、天数或部门自动拦截 ERP 单据，支持多级或签/会签，待办实时直通「任务与审批中心」"
      actions={
        <div className="flex items-center gap-2">
          <Button icon={RefreshCw} onClick={() => void loadData()} loading={loading}>
            刷新
          </Button>
          <Button variant="primary" icon={Plus} onClick={() => openEditor()}>
            新建审批流
          </Button>
        </div>
      }
    >
      {error && (
        <Notice
          tone="danger"
          action={
            <Button size="sm" icon={RefreshCw} onClick={() => void loadData()}>
              重试
            </Button>
          }
        >
          {error}
        </Notice>
      )}

      {/* Preset Quick-Import Strip */}
      <SectionCard
        title="开箱即用企业审批模板"
        description="点击一键导入常见审批流规则，导入后可继续调整金额阈值或指定审批角色。"
        icon={Sparkles}
        iconTone="amber"
      >
        <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
          {PRESET_TEMPLATES.map((tpl) => (
            <div
              key={tpl.key}
              className="flex flex-col justify-between rounded-xl border border-slate-200/80 bg-slate-50/50 p-3.5"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <StatusBadge tone="sky">{doctypeLabel(tpl.doctype)}</StatusBadge>
                  <span className="text-[11px] text-slate-400">{tpl.steps.length} 级节点</span>
                </div>
                <div className="mt-2 text-sm font-semibold text-slate-900">{tpl.name}</div>
                <p className="mt-1 text-xs leading-5 text-slate-500">{tpl.description}</p>
              </div>
              <div className="mt-3">
                <Button
                  size="sm"
                  block
                  icon={Plus}
                  loading={busyId === tpl.key}
                  onClick={() => void importPreset(tpl)}
                >
                  一键导入
                </Button>
              </div>
            </div>
          ))}
        </div>
      </SectionCard>

      {/* Active Definitions List */}
      <SectionCard
        title={`已配置的审批流规则（${definitions.length}）`}
        description="单据提交时按优先级从小到大匹配；未命中任何启用规则的单据将直接提交生效，零额外阻碍。"
        icon={GitPullRequestArrow}
        iconTone="sky"
        flush
      >
        {loading && definitions.length === 0 ? (
          <LoadingState compact label="正在加载审批流规则..." />
        ) : definitions.length === 0 ? (
          <EmptyState
            icon={GitPullRequestArrow}
            title="暂未配置审批流规则"
            description="可点击上方模板一键导入，或点击右上角「新建审批流」自定义审批节点。"
            action={
              <Button variant="primary" icon={Plus} onClick={() => openEditor()}>
                新建审批流
              </Button>
            }
          />
        ) : (
          <div className="divide-y divide-slate-100">
            {definitions.map((def) => (
              <div key={def.id} className="space-y-3 p-4 hover:bg-slate-50/40">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-slate-900">{def.name}</h3>
                      <StatusBadge tone="sky">{doctypeLabel(def.doctype)}</StatusBadge>
                      <StatusBadge tone={def.enabled ? 'emerald' : 'slate'} dot>
                        {def.enabled ? '已启用' : '已停用'}
                      </StatusBadge>
                      <span className="text-[11px] tabular-nums text-slate-400">
                        优先级 {def.priority}
                      </span>
                    </div>
                    {def.description && (
                      <p className="mt-1 text-xs text-slate-500">{def.description}</p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      size="sm"
                      variant={def.enabled ? 'secondary' : 'success'}
                      loading={busyId === def.id}
                      onClick={() => void toggleEnabled(def)}
                    >
                      {def.enabled ? '停用' : '启用'}
                    </Button>
                    <IconButton
                      icon={PencilLine}
                      label="编辑审批流"
                      className="md:h-8 md:w-8"
                      onClick={() => openEditor(def)}
                    />
                    <IconButton
                      icon={Trash2}
                      label="删除审批流"
                      variant="danger-outline"
                      className="md:h-8 md:w-8"
                      onClick={() => void removeDefinition(def)}
                    />
                  </div>
                </div>

                {/* Visual Condition + Steps Flow Bar */}
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200/70 bg-slate-50/70 px-3 py-2 text-xs">
                  <span className="font-semibold text-slate-500">触发条件：</span>
                  {def.conditions && def.conditions.length > 0 ? (
                    def.conditions.map((c, idx) => (
                      <span
                        key={idx}
                        className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700"
                      >
                        {CONDITION_FIELDS.find((f) => f.value === c.field)?.label || c.field}{' '}
                        {OP_LABELS[c.op] || c.op} {c.value !== undefined ? String(c.value) : ''}
                      </span>
                    ))
                  ) : (
                    <span className="text-slate-400">全部单据均触发</span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {(def.steps || []).map((step, idx) => (
                    <div key={idx} className="flex items-center gap-1.5">
                      {idx > 0 && <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-300" />}
                      <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#2F567E]/25 bg-[#2F567E]/[0.05] px-2.5 py-1 text-[#224264]">
                        <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[#2F567E] text-[10px] font-bold text-white">
                          {idx + 1}
                        </span>
                        <span className="font-semibold">{step.name}</span>
                        <span className="text-[11px] text-slate-500">
                          ({APPROVER_TYPE_LABELS[step.approver_type] || step.approver_type} ·{' '}
                          {step.mode === 'all' ? '会签' : '或签'})
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      {/* Visual Workflow Builder Drawer */}
      <Modal
        open={Boolean(draft)}
        onClose={() => setDraft(null)}
        busy={saving}
        variant="drawer"
        title={draft?.id ? `编辑审批流：${draft.name}` : '新建企业审批流'}
        description="配置触发条件与多级审批节点，保存后立即对新提交单据生效。"
        icon={GitPullRequestArrow}
        iconTone="sky"
        footer={
          <>
            <Button onClick={() => setDraft(null)} disabled={saving}>
              取消
            </Button>
            <Button variant="primary" icon={Save} loading={saving} onClick={() => void saveDraft()}>
              保存审批流
            </Button>
          </>
        }
      >
        {draft && (
          <div className="space-y-4">
            <Field label="审批流名称" required>
              <TextInput
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                placeholder="如：大额采购两级审批"
              />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="适用单据类型" required>
                <SelectInput
                  value={draft.doctype}
                  onChange={(e) => setDraft({ ...draft, doctype: e.target.value })}
                >
                  {WORKFLOW_DOCTYPES.map((dt) => (
                    <option key={dt.value} value={dt.value}>
                      {dt.label}
                    </option>
                  ))}
                </SelectInput>
              </Field>
              <Field label="匹配优先级" hint="数字越小越优先匹配">
                <TextInput
                  type="number"
                  value={draft.priority}
                  onChange={(e) => setDraft({ ...draft, priority: Number(e.target.value) || 100 })}
                />
              </Field>
            </div>
            <Field label="规则说明">
              <TextArea
                rows={2}
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                placeholder="选填，说明适用范围与审批要求"
              />
            </Field>

            {/* Conditions Builder */}
            <div className="space-y-2 rounded-xl border border-slate-200 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-800">触发条件</div>
                <div className="flex items-center gap-2">
                  <SelectInput
                    value={draft.condition_logic}
                    onChange={(e) =>
                      setDraft({ ...draft, condition_logic: e.target.value as 'all' | 'any' })
                    }
                    className="w-28!"
                  >
                    <option value="all">满足全部</option>
                    <option value="any">满足任一</option>
                  </SelectInput>
                  <Button
                    size="sm"
                    icon={Plus}
                    onClick={() =>
                      setDraft({
                        ...draft,
                        conditions: [
                          ...draft.conditions,
                          { field: 'total_amount_cny', op: 'gte', value: 10000 },
                        ],
                      })
                    }
                  >
                    加条件
                  </Button>
                </div>
              </div>
              {draft.conditions.length === 0 ? (
                <div className="text-xs text-slate-400">未设置条件时，该单据类型所有提交均进入审批。</div>
              ) : (
                <div className="space-y-2">
                  {draft.conditions.map((cond, idx) => (
                    <div key={idx} className="grid gap-2 sm:grid-cols-[1fr_120px_100px_auto]">
                      <SelectInput
                        value={cond.field}
                        onChange={(e) => {
                          const next = [...draft.conditions]
                          next[idx] = { ...next[idx], field: e.target.value }
                          setDraft({ ...draft, conditions: next })
                        }}
                      >
                        {CONDITION_FIELDS.map((f) => (
                          <option key={f.value} value={f.value}>
                            {f.label}
                          </option>
                        ))}
                      </SelectInput>
                      <SelectInput
                        value={cond.op}
                        onChange={(e) => {
                          const next = [...draft.conditions]
                          next[idx] = { ...next[idx], op: e.target.value as ErpWorkflowConditionOp }
                          setDraft({ ...draft, conditions: next })
                        }}
                      >
                        {(Object.entries(OP_LABELS) as Array<[ErpWorkflowConditionOp, string]>).map(
                          ([k, label]) => (
                            <option key={k} value={k}>
                              {label}
                            </option>
                          ),
                        )}
                      </SelectInput>
                      <TextInput
                        value={cond.value === undefined ? '' : String(cond.value)}
                        onChange={(e) => {
                          const raw = e.target.value
                          const num = Number(raw)
                          const next = [...draft.conditions]
                          next[idx] = {
                            ...next[idx],
                            value: raw !== '' && Number.isFinite(num) ? num : raw,
                          }
                          setDraft({ ...draft, conditions: next })
                        }}
                        placeholder="阈值"
                      />
                      <IconButton
                        icon={Trash2}
                        label="删除条件"
                        variant="danger-outline"
                        className="md:h-9 md:w-9"
                        onClick={() =>
                          setDraft({
                            ...draft,
                            conditions: draft.conditions.filter((_, i) => i !== idx),
                          })
                        }
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Steps Builder */}
            <div className="space-y-2.5 rounded-xl border border-slate-200 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-800">
                  多级审批节点（共 {draft.steps.length} 级）
                </div>
                <Button
                  size="sm"
                  icon={Plus}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      steps: [
                        ...draft.steps,
                        {
                          step_no: draft.steps.length + 1,
                          name: `第 ${draft.steps.length + 1} 级审批`,
                          approver_type: 'role',
                          role_codes: ['finance_manager'],
                          mode: 'any',
                          timeout_hours: 24,
                        },
                      ],
                    })
                  }
                >
                  添加节点
                </Button>
              </div>
              {draft.steps.map((step, idx) => (
                <div
                  key={idx}
                  className="space-y-2.5 rounded-lg border border-slate-200/90 bg-slate-50/60 p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2F567E]">
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#2F567E] text-[10px] text-white">
                        {idx + 1}
                      </span>
                      节点 {idx + 1}
                    </span>
                    {draft.steps.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setDraft({
                            ...draft,
                            steps: draft.steps.filter((_, i) => i !== idx),
                          })
                        }
                        className="text-xs text-rose-600 hover:underline"
                      >
                        移除节点
                      </button>
                    )}
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Field label="节点名称">
                      <TextInput
                        value={step.name}
                        onChange={(e) => {
                          const next = [...draft.steps]
                          next[idx] = { ...next[idx], name: e.target.value }
                          setDraft({ ...draft, steps: next })
                        }}
                      />
                    </Field>
                    <Field label="审批人来源">
                      <SelectInput
                        value={step.approver_type}
                        onChange={(e) => {
                          const next = [...draft.steps]
                          next[idx] = {
                            ...next[idx],
                            approver_type: e.target.value as ErpWorkflowApproverType,
                          }
                          setDraft({ ...draft, steps: next })
                        }}
                      >
                        {(Object.entries(APPROVER_TYPE_LABELS) as Array<[ErpWorkflowApproverType, string]>).map(
                          ([k, label]) => (
                            <option key={k} value={k}>
                              {label}
                            </option>
                          ),
                        )}
                      </SelectInput>
                    </Field>
                  </div>

                  {step.approver_type === 'role' && (
                    <Field label="选择审批角色（可多选）" group>
                      <div className="flex flex-wrap gap-1.5">
                        {roles.map((role) => {
                          const selected = (step.role_codes || []).includes(role.code)
                          return (
                            <button
                              key={role.id}
                              type="button"
                              onClick={() => {
                                const current = step.role_codes || []
                                const updated = selected
                                  ? current.filter((c) => c !== role.code)
                                  : [...current, role.code]
                                const next = [...draft.steps]
                                next[idx] = { ...next[idx], role_codes: updated }
                                setDraft({ ...draft, steps: next })
                              }}
                              className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                                selected
                                  ? 'border-[#2F567E] bg-[#2F567E] text-white'
                                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                              }`}
                            >
                              {role.name}
                            </button>
                          )
                        })}
                      </div>
                    </Field>
                  )}

                  {step.approver_type === 'user' && (
                    <Field label="选择审批员工（可多选）" group>
                      <div className="max-h-32 space-y-1 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2">
                        {users.map((u) => {
                          const selected = (step.approver_ids || []).includes(u.id)
                          return (
                            <label key={u.id} className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                              <input
                                type="checkbox"
                                checked={selected}
                                onChange={() => {
                                  const current = step.approver_ids || []
                                  const updated = selected
                                    ? current.filter((id) => id !== u.id)
                                    : [...current, u.id]
                                  const next = [...draft.steps]
                                  next[idx] = { ...next[idx], approver_ids: updated }
                                  setDraft({ ...draft, steps: next })
                                }}
                                className="accent-[#2F567E]"
                              />
                              <span>{formatUserDisplayName(u.username)}</span>
                            </label>
                          )
                        })}
                      </div>
                    </Field>
                  )}

                  <div className="grid gap-2 sm:grid-cols-2">
                    <Field label="多人审批方式">
                      <SelectInput
                        value={step.mode}
                        onChange={(e) => {
                          const next = [...draft.steps]
                          next[idx] = { ...next[idx], mode: e.target.value as 'any' | 'all' }
                          setDraft({ ...draft, steps: next })
                        }}
                      >
                        <option value="any">或签（任一人同意即通过）</option>
                        <option value="all">会签（须全部审批人同意）</option>
                      </SelectInput>
                    </Field>
                    <Field label="超时提醒（小时）">
                      <TextInput
                        type="number"
                        min={1}
                        value={step.timeout_hours ?? 24}
                        onChange={(e) => {
                          const next = [...draft.steps]
                          next[idx] = { ...next[idx], timeout_hours: Number(e.target.value) || 24 }
                          setDraft({ ...draft, steps: next })
                        }}
                      />
                    </Field>
                  </div>
                </div>
              ))}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="终审通过后动作">
                <SelectInput
                  value={draft.on_approve_action}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      on_approve_action: e.target.value as 'auto_submit' | 'notify_only',
                    })
                  }
                >
                  <option value="auto_submit">自动提交单据生效</option>
                  <option value="notify_only">仅通知制单人手动提交</option>
                </SelectInput>
              </Field>
              <Field label="驳回后动作">
                <SelectInput
                  value={draft.on_reject_action}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      on_reject_action: e.target.value as 'return_to_draft' | 'cancel',
                    })
                  }
                >
                  <option value="return_to_draft">退回草稿可修改重提</option>
                  <option value="cancel">直接作废取消</option>
                </SelectInput>
              </Field>
            </div>

            <SwitchField
              label="启用此审批流规则"
              checked={draft.enabled}
              onChange={(checked) => setDraft({ ...draft, enabled: checked })}
            />
          </div>
        )}
      </Modal>
    </AdminShell>
  )
}
