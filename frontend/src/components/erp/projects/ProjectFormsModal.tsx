'use client'

import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { CustomFieldsSection } from '@/components/platform'
import { formatUserDisplayName } from '@/lib/formatUserName'
import type {
  ErpActivityType,
  ErpActivityTypeInput,
  ErpPriority,
  ErpProgressMethod,
  ErpProject,
  ErpProjectInput,
  ErpProjectStatus,
  ErpProjectTask,
  ErpProjectTaskInput,
  ErpProjectTaskStatus,
  ErpTimesheet,
  ErpTimesheetInput,
  OpsCustomerOption,
  OpsDepartmentOption,
  OpsOrderOption,
  OpsUserOption,
} from '@/types/erpOps'
import {
  OPS_INPUT_CLASS,
  OPS_PRIMARY_BTN,
  OPS_SECONDARY_BTN,
  OPS_SELECT_CLASS,
  OPS_TEXTAREA_CLASS,
  OpsField,
  OpsModal,
  todayISO,
} from './OpsSharedUi'

/* -------------------------------------------------------------------------- */
/* 1. Project Create / Edit Modal                                             */
/* -------------------------------------------------------------------------- */

export function ProjectFormModal({
  open,
  onClose,
  initial,
  users,
  customers,
  orders,
  departments,
  canViewPrice,
  canViewCost,
  onSubmit,
}: {
  open: boolean
  onClose: () => void
  initial?: ErpProject | null
  users: OpsUserOption[]
  customers: OpsCustomerOption[]
  orders: OpsOrderOption[]
  departments: OpsDepartmentOption[]
  canViewPrice: boolean
  canViewCost: boolean
  onSubmit: (payload: ErpProjectInput) => Promise<void>
}) {
  const [name, setName] = useState('')
  const [projectType, setProjectType] = useState('implementation')
  const [status, setStatus] = useState<ErpProjectStatus>('planning')
  const [priority, setPriority] = useState<ErpPriority>('normal')
  const [customerId, setCustomerId] = useState<string>('')
  const [tradeOrderId, setTradeOrderId] = useState<string>('')
  const [managerId, setManagerId] = useState<string>('')
  const [departmentId, setDepartmentId] = useState<string>('')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [progressMethod, setProgressMethod] = useState<ErpProgressMethod>('task_weight')
  const [progressPct, setProgressPct] = useState('0')
  const [currency, setCurrency] = useState('CNY')
  const [contractAmount, setContractAmount] = useState('0')
  const [estimatedCost, setEstimatedCost] = useState('0')
  const [notes, setNotes] = useState('')
  const [customFields, setCustomFields] = useState<Record<string, unknown>>({})
  const [submitting, setSubmitting] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!open) return
    setErr('')
    if (initial) {
      setName(initial.name || '')
      setProjectType(initial.project_type || 'implementation')
      setStatus(initial.status || 'planning')
      setPriority(initial.priority || 'normal')
      setCustomerId(initial.customer_id ? String(initial.customer_id) : '')
      setTradeOrderId(initial.trade_order_id ? String(initial.trade_order_id) : '')
      setManagerId(initial.manager_id ? String(initial.manager_id) : '')
      setDepartmentId(initial.department_id ? String(initial.department_id) : '')
      setStartDate(initial.start_date || '')
      setEndDate(initial.end_date || '')
      setProgressMethod(initial.progress_method || 'task_weight')
      setProgressPct(String(initial.progress_pct ?? 0))
      setCurrency(initial.currency || 'CNY')
      setContractAmount(String(initial.contract_amount ?? 0))
      setEstimatedCost(String(initial.estimated_cost ?? 0))
      setNotes(initial.notes || '')
      setCustomFields(initial.custom_fields || {})
    } else {
      setName('')
      setProjectType('implementation')
      setStatus('active')
      setPriority('normal')
      setCustomerId('')
      setTradeOrderId('')
      setManagerId('')
      setDepartmentId('')
      setStartDate(todayISO())
      setEndDate('')
      setProgressMethod('task_weight')
      setProgressPct('0')
      setCurrency('CNY')
      setContractAmount('0')
      setEstimatedCost('0')
      setNotes('')
      setCustomFields({})
    }
  }, [initial, open])

  const handleSave = async () => {
    if (!name.trim()) {
      setErr('请填写项目名称')
      return
    }
    setSubmitting(true)
    setErr('')
    try {
      await onSubmit({
        name: name.trim(),
        project_type: projectType,
        status,
        priority,
        customer_id: customerId ? Number(customerId) : null,
        trade_order_id: tradeOrderId ? Number(tradeOrderId) : null,
        manager_id: managerId ? Number(managerId) : null,
        department_id: departmentId ? Number(departmentId) : null,
        start_date: startDate,
        end_date: endDate,
        progress_method: progressMethod,
        progress_pct: progressMethod === 'manual' ? Number(progressPct) || 0 : undefined,
        currency,
        contract_amount: canViewPrice ? Number(contractAmount) || 0 : initial?.contract_amount ?? 0,
        estimated_cost: canViewCost ? Number(estimatedCost) || 0 : initial?.estimated_cost ?? 0,
        notes: notes.trim(),
        custom_fields: customFields,
      })
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : '保存项目失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <OpsModal
      open={open}
      onClose={onClose}
      title={initial ? `编辑项目 · ${initial.project_no}` : '新建项目'}
      subtitle="立项后可拆解 WBS 树形任务、填报工时并实时核算项目毛利"
      widthClass="max-w-2xl"
      footer={
        <>
          <button type="button" onClick={onClose} className={OPS_SECONDARY_BTN}>
            取消
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleSave()}
            className={OPS_PRIMARY_BTN}
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {initial ? '保存修改' : '确认立项'}
          </button>
        </>
      }
    >
      <div className="space-y-3.5">
        {err && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {err}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <OpsField label="项目名称" required className="sm:col-span-2">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="如：北美大客户定制产线交付项目"
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="项目类型">
            <select
              value={projectType}
              onChange={(e) => setProjectType(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="implementation">工程实施与交付</option>
              <option value="rd">研发定制</option>
              <option value="service">技术咨询与运维</option>
              <option value="internal">内部专项改进</option>
            </select>
          </OpsField>
          <OpsField label="项目状态">
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as ErpProjectStatus)}
              className={OPS_SELECT_CLASS}
            >
              <option value="planning">规划中</option>
              <option value="active">进行中</option>
              <option value="on_hold">已挂起</option>
              <option value="completed">已完成</option>
              <option value="cancelled">已取消</option>
            </select>
          </OpsField>
          <OpsField label="优先级">
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as ErpPriority)}
              className={OPS_SELECT_CLASS}
            >
              <option value="urgent">紧急</option>
              <option value="high">高</option>
              <option value="normal">常规</option>
              <option value="low">低</option>
            </select>
          </OpsField>
          <OpsField label="项目经理">
            <select
              value={managerId}
              onChange={(e) => setManagerId(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">请选择负责人</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {formatUserDisplayName(u.username)}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="关联客户">
            <select
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">不关联客户</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.company_name ? ` (${c.company_name})` : ''}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="关联外贸订单">
            <select
              value={tradeOrderId}
              onChange={(e) => setTradeOrderId(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">不关联订单</option>
              {orders.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.order_no}
                  {o.customer_name ? ` · ${o.customer_name}` : ''}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="所属部门">
            <select
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">请选择部门</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="进度计算方式">
            <select
              value={progressMethod}
              onChange={(e) => setProgressMethod(e.target.value as ErpProgressMethod)}
              className={OPS_SELECT_CLASS}
            >
              <option value="task_weight">按 WBS 任务权重自动加权</option>
              <option value="task_count">按完成任务数占比</option>
              <option value="manual">手工维护进度百分比</option>
            </select>
          </OpsField>
          {progressMethod === 'manual' && (
            <OpsField label="当前进度 (%)">
              <input
                type="number"
                min={0}
                max={100}
                step={1}
                value={progressPct}
                onChange={(e) => setProgressPct(e.target.value)}
                className={`${OPS_INPUT_CLASS} tabular-nums`}
              />
            </OpsField>
          )}
          <OpsField label="计划开始日期">
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="计划交付日期">
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="核算币种">
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="CNY">CNY (人民币)</option>
              <option value="USD">USD (美元)</option>
              <option value="EUR">EUR (欧元)</option>
            </select>
          </OpsField>
          {canViewPrice && (
            <OpsField label="项目合同金额">
              <input
                type="number"
                min={0}
                step="0.01"
                value={contractAmount}
                onChange={(e) => setContractAmount(e.target.value)}
                className={`${OPS_INPUT_CLASS} tabular-nums`}
              />
            </OpsField>
          )}
          {canViewCost && (
            <OpsField label="成本预算额度">
              <input
                type="number"
                min={0}
                step="0.01"
                value={estimatedCost}
                onChange={(e) => setEstimatedCost(e.target.value)}
                className={`${OPS_INPUT_CLASS} tabular-nums`}
              />
            </OpsField>
          )}
          <OpsField label="项目说明与交付范围" className="sm:col-span-2">
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="填写关键里程碑、交付验收标准与风险备注..."
              className={OPS_TEXTAREA_CLASS}
            />
          </OpsField>
        </div>
        <CustomFieldsSection doctype="project" value={customFields} onChange={setCustomFields} />
      </div>
    </OpsModal>
  )
}

/* -------------------------------------------------------------------------- */
/* 2. WBS Task Create / Edit Modal (Parent + Predecessor Dependencies)        */
/* -------------------------------------------------------------------------- */

export function ProjectTaskFormModal({
  open,
  onClose,
  initial,
  defaultParentId,
  existingTasks,
  users,
  onSubmit,
}: {
  open: boolean
  onClose: () => void
  initial?: ErpProjectTask | null
  defaultParentId?: number | null
  existingTasks: ErpProjectTask[]
  users: OpsUserOption[]
  onSubmit: (payload: ErpProjectTaskInput) => Promise<void>
}) {
  const [title, setTitle] = useState('')
  const [parentId, setParentId] = useState<string>('')
  const [status, setStatus] = useState<ErpProjectTaskStatus>('todo')
  const [priority, setPriority] = useState<ErpPriority>('normal')
  const [assigneeId, setAssigneeId] = useState<string>('')
  const [isGroup, setIsGroup] = useState(false)
  const [isMilestone, setIsMilestone] = useState(false)
  const [weight, setWeight] = useState('1')
  const [progressPct, setProgressPct] = useState('0')
  const [startDate, setStartDate] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [estimatedHours, setEstimatedHours] = useState('8')
  const [dependsOnIds, setDependsOnIds] = useState<number[]>([])
  const [description, setDescription] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!open) return
    setErr('')
    if (initial) {
      setTitle(initial.title || '')
      setParentId(initial.parent_id ? String(initial.parent_id) : '')
      setStatus(initial.status || 'todo')
      setPriority(initial.priority || 'normal')
      setAssigneeId(initial.assignee_id ? String(initial.assignee_id) : '')
      setIsGroup(Boolean(initial.is_group))
      setIsMilestone(Boolean(initial.is_milestone))
      setWeight(String(initial.weight ?? 1))
      setProgressPct(String(initial.progress_pct ?? 0))
      setStartDate(initial.start_date || '')
      setDueDate(initial.due_date || '')
      setEstimatedHours(String(initial.estimated_hours ?? 0))
      setDependsOnIds(Array.isArray(initial.depends_on_ids) ? initial.depends_on_ids : [])
      setDescription(initial.description || '')
    } else {
      setTitle('')
      setParentId(defaultParentId ? String(defaultParentId) : '')
      setStatus('todo')
      setPriority('normal')
      setAssigneeId('')
      setIsGroup(false)
      setIsMilestone(false)
      setWeight('1')
      setProgressPct('0')
      setStartDate(todayISO())
      setDueDate('')
      setEstimatedHours('8')
      setDependsOnIds([])
      setDescription('')
    }
  }, [defaultParentId, initial, open])

  const candidateTasks = existingTasks.filter((t) => t.id !== initial?.id)

  const toggleDependency = (id: number) => {
    setDependsOnIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const handleSave = async () => {
    if (!title.trim()) {
      setErr('请填写任务名称')
      return
    }
    setSubmitting(true)
    setErr('')
    try {
      await onSubmit({
        parent_id: parentId ? Number(parentId) : null,
        title: title.trim(),
        status,
        priority,
        assignee_id: assigneeId ? Number(assigneeId) : null,
        is_group: isGroup,
        is_milestone: isMilestone,
        weight: Math.max(0, Number(weight) || 0),
        progress_pct: status === 'done' ? 100 : Math.max(0, Math.min(100, Number(progressPct) || 0)),
        start_date: startDate,
        due_date: dueDate,
        estimated_hours: Math.max(0, Number(estimatedHours) || 0),
        depends_on_ids: dependsOnIds,
        description: description.trim(),
      })
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : '保存任务失败（请检查是否存在循环依赖）')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <OpsModal
      open={open}
      onClose={onClose}
      title={initial ? '编辑 WBS 任务' : '新建 WBS 任务 / 里程碑'}
      subtitle="支持树形父子拆解与前置任务依赖（后端自动防循环依赖校验）"
      widthClass="max-w-2xl"
      footer={
        <>
          <button type="button" onClick={onClose} className={OPS_SECONDARY_BTN}>
            取消
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleSave()}
            className={OPS_PRIMARY_BTN}
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            保存任务
          </button>
        </>
      }
    >
      <div className="space-y-3.5">
        {err && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {err}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <OpsField label="任务名称" required className="sm:col-span-2">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="如：需求确认评审 / 首件打样验收"
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="上级父任务 (WBS)">
            <select
              value={parentId}
              onChange={(e) => setParentId(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">顶级任务（无父节点）</option>
              {candidateTasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="负责人">
            <select
              value={assigneeId}
              onChange={(e) => setAssigneeId(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">未指派</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {formatUserDisplayName(u.username)}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="状态">
            <select
              value={status}
              onChange={(e) => {
                const next = e.target.value as ErpProjectTaskStatus
                setStatus(next)
                if (next === 'done') setProgressPct('100')
              }}
              className={OPS_SELECT_CLASS}
            >
              <option value="todo">待开始</option>
              <option value="in_progress">进行中</option>
              <option value="review">待评审</option>
              <option value="blocked">受阻</option>
              <option value="done">已完成</option>
              <option value="cancelled">已取消</option>
            </select>
          </OpsField>
          <OpsField label="优先级">
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as ErpPriority)}
              className={OPS_SELECT_CLASS}
            >
              <option value="urgent">紧急</option>
              <option value="high">高</option>
              <option value="normal">常规</option>
              <option value="low">低</option>
            </select>
          </OpsField>
          <OpsField label="开始日期">
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="截止日期">
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="进度权重" hint="用于项目自动加权进度">
            <input
              type="number"
              min={0}
              step="0.5"
              value={weight}
              onChange={(e) => setWeight(e.target.value)}
              className={`${OPS_INPUT_CLASS} tabular-nums`}
            />
          </OpsField>
          <OpsField label="完成进度 (%)">
            <input
              type="number"
              min={0}
              max={100}
              step={5}
              value={progressPct}
              onChange={(e) => setProgressPct(e.target.value)}
              className={`${OPS_INPUT_CLASS} tabular-nums`}
            />
          </OpsField>
          <OpsField label="预估工时 (小时)">
            <input
              type="number"
              min={0}
              step="0.5"
              value={estimatedHours}
              onChange={(e) => setEstimatedHours(e.target.value)}
              className={`${OPS_INPUT_CLASS} tabular-nums`}
            />
          </OpsField>
          <div className="flex flex-wrap items-center gap-4 pt-5">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={isMilestone}
                onChange={(e) => setIsMilestone(e.target.checked)}
                className="h-4 w-4 accent-[#2F567E]"
              />
              标记为关键里程碑
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={isGroup}
                onChange={(e) => setIsGroup(e.target.checked)}
                className="h-4 w-4 accent-[#2F567E]"
              />
              任务分组节点
            </label>
          </div>

          {candidateTasks.length > 0 && (
            <div className="sm:col-span-2">
              <div className="mb-1.5 text-xs font-medium text-slate-600">
                前置依赖任务 <span className="text-[11px] font-normal text-slate-400">可多选，系统自动防循环依赖</span>
              </div>
              <div className="max-h-32 space-y-1 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50/50 p-2">
                {candidateTasks.map((t) => {
                  const checked = dependsOnIds.includes(t.id)
                  return (
                    <label
                      key={t.id}
                      className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-xs text-slate-700 hover:bg-white"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleDependency(t.id)}
                        className="h-3.5 w-3.5 accent-[#2F567E]"
                      />
                      <span className="truncate">{t.title}</span>
                    </label>
                  )
                })}
              </div>
            </div>
          )}

          <OpsField label="任务说明" className="sm:col-span-2">
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="交付物清单、验收口径或注意事项..."
              className={OPS_TEXTAREA_CLASS}
            />
          </OpsField>
        </div>
      </div>
    </OpsModal>
  )
}

/* -------------------------------------------------------------------------- */
/* 3. Timesheet Form Modal                                                    */
/* -------------------------------------------------------------------------- */

export function TimesheetFormModal({
  open,
  onClose,
  initial,
  projects,
  tasksByProject,
  activityTypes,
  users,
  defaultProjectId,
  onProjectSelect,
  onSubmit,
}: {
  open: boolean
  onClose: () => void
  initial?: ErpTimesheet | null
  projects: ErpProject[]
  tasksByProject: ErpProjectTask[]
  activityTypes: ErpActivityType[]
  users: OpsUserOption[]
  defaultProjectId?: number
  onProjectSelect?: (projectId: number) => void
  onSubmit: (payload: ErpTimesheetInput) => Promise<void>
}) {
  const [projectId, setProjectId] = useState<string>('')
  const [taskId, setTaskId] = useState<string>('')
  const [activityTypeId, setActivityTypeId] = useState<string>('')
  const [employeeUserId, setEmployeeUserId] = useState<string>('')
  const [workDate, setWorkDate] = useState(todayISO())
  const [hours, setHours] = useState('4')
  const [isBillable, setIsBillable] = useState(true)
  const [costingRate, setCostingRate] = useState('')
  const [billingRate, setBillingRate] = useState('')
  const [notes, setNotes] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!open) return
    setErr('')
    if (initial) {
      setProjectId(String(initial.project_id))
      setTaskId(initial.task_id ? String(initial.task_id) : '')
      setActivityTypeId(initial.activity_type_id ? String(initial.activity_type_id) : '')
      setEmployeeUserId(initial.employee_user_id ? String(initial.employee_user_id) : '')
      setWorkDate(initial.work_date || todayISO())
      setHours(String(initial.hours ?? 1))
      setIsBillable(Boolean(initial.is_billable))
      setCostingRate(String(initial.costing_rate ?? ''))
      setBillingRate(String(initial.billing_rate ?? ''))
      setNotes(initial.notes || '')
    } else {
      const defProj = defaultProjectId || projects[0]?.id || 0
      setProjectId(defProj ? String(defProj) : '')
      if (defProj && onProjectSelect) onProjectSelect(defProj)
      setTaskId('')
      const defAct = activityTypes.find((a) => a.enabled) || activityTypes[0]
      setActivityTypeId(defAct ? String(defAct.id) : '')
      setCostingRate(defAct ? String(defAct.default_costing_rate) : '')
      setBillingRate(defAct ? String(defAct.default_billing_rate) : '')
      setEmployeeUserId('')
      setWorkDate(todayISO())
      setHours('4')
      setIsBillable(true)
      setNotes('')
    }
  }, [activityTypes, defaultProjectId, initial, onProjectSelect, open, projects])

  const handleActivityChange = (val: string) => {
    setActivityTypeId(val)
    const found = activityTypes.find((a) => String(a.id) === val)
    if (found) {
      setCostingRate(String(found.default_costing_rate))
      setBillingRate(String(found.default_billing_rate))
    }
  }

  const handleSave = async () => {
    const pid = Number(projectId)
    const hrs = Number(hours)
    if (!pid) {
      setErr('请选择所属项目')
      return
    }
    if (!Number.isFinite(hrs) || hrs <= 0) {
      setErr('请填写大于 0 的工时数')
      return
    }
    setSubmitting(true)
    setErr('')
    try {
      await onSubmit({
        project_id: pid,
        task_id: taskId ? Number(taskId) : null,
        activity_type_id: activityTypeId ? Number(activityTypeId) : null,
        employee_user_id: employeeUserId ? Number(employeeUserId) : undefined,
        work_date: workDate,
        hours: hrs,
        is_billable: isBillable,
        costing_rate: costingRate !== '' ? Number(costingRate) : null,
        billing_rate: billingRate !== '' ? Number(billingRate) : null,
        notes: notes.trim(),
      })
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : '保存工时记录失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <OpsModal
      open={open}
      onClose={onClose}
      title={initial ? `编辑工时 · ${initial.timesheet_no}` : '填报项目工时'}
      subtitle="选择作业类型将自动带出内部成本费率与对外开票费率"
      footer={
        <>
          <button type="button" onClick={onClose} className={OPS_SECONDARY_BTN}>
            取消
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleSave()}
            className={OPS_PRIMARY_BTN}
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            保存工时
          </button>
        </>
      }
    >
      <div className="space-y-3">
        {err && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {err}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <OpsField label="所属项目" required>
            <select
              value={projectId}
              onChange={(e) => {
                setProjectId(e.target.value)
                setTaskId('')
                if (e.target.value && onProjectSelect) onProjectSelect(Number(e.target.value))
              }}
              className={OPS_SELECT_CLASS}
            >
              <option value="">请选择项目</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.project_no} · {p.name}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="关联任务">
            <select
              value={taskId}
              onChange={(e) => setTaskId(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">不指定具体任务</option>
              {tasksByProject.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="作业类型">
            <select
              value={activityTypeId}
              onChange={(e) => handleActivityChange(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">请选择作业类型</option>
              {activityTypes.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} (成本 ¥{a.default_costing_rate}/h · 开票 ¥{a.default_billing_rate}/h)
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="填报人员" hint="留空默认当前登录人">
            <select
              value={employeeUserId}
              onChange={(e) => setEmployeeUserId(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">当前本人</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {formatUserDisplayName(u.username)}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="工作日期" required>
            <input
              type="date"
              value={workDate}
              onChange={(e) => setWorkDate(e.target.value)}
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="投入工时 (小时)" required>
            <input
              type="number"
              min={0.25}
              max={24}
              step="0.25"
              value={hours}
              onChange={(e) => setHours(e.target.value)}
              className={`${OPS_INPUT_CLASS} tabular-nums`}
            />
          </OpsField>
          <OpsField label="内部成本费率 (/小时)">
            <input
              type="number"
              min={0}
              step="0.01"
              value={costingRate}
              onChange={(e) => setCostingRate(e.target.value)}
              className={`${OPS_INPUT_CLASS} tabular-nums`}
            />
          </OpsField>
          <OpsField label="对外开票费率 (/小时)">
            <input
              type="number"
              min={0}
              step="0.01"
              value={billingRate}
              onChange={(e) => setBillingRate(e.target.value)}
              className={`${OPS_INPUT_CLASS} tabular-nums`}
            />
          </OpsField>
          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 sm:col-span-2">
            <input
              type="checkbox"
              checked={isBillable}
              onChange={(e) => setIsBillable(e.target.checked)}
              className="h-4 w-4 accent-[#2F567E]"
            />
            可向客户开票计费工时
          </label>
          <OpsField label="工作内容备注" className="sm:col-span-2">
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="简述当日完成的交付项或问题排查进展..."
              className={OPS_TEXTAREA_CLASS}
            />
          </OpsField>
        </div>
      </div>
    </OpsModal>
  )
}

/* -------------------------------------------------------------------------- */
/* 4. Activity Type Form Modal                                                */
/* -------------------------------------------------------------------------- */

export function ActivityTypeFormModal({
  open,
  onClose,
  initial,
  onSubmit,
}: {
  open: boolean
  onClose: () => void
  initial?: ErpActivityType | null
  onSubmit: (payload: ErpActivityTypeInput) => Promise<void>
}) {
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [costingRate, setCostingRate] = useState('150')
  const [billingRate, setBillingRate] = useState('320')
  const [description, setDescription] = useState('')
  const [enabled, setEnabled] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!open) return
    setErr('')
    if (initial) {
      setCode(initial.code)
      setName(initial.name)
      setCostingRate(String(initial.default_costing_rate))
      setBillingRate(String(initial.default_billing_rate))
      setDescription(initial.description || '')
      setEnabled(initial.enabled)
    } else {
      setCode('')
      setName('')
      setCostingRate('160')
      setBillingRate('360')
      setDescription('')
      setEnabled(true)
    }
  }, [initial, open])

  const handleSave = async () => {
    if (!code.trim() || !name.trim()) {
      setErr('请填写作业编码与作业名称')
      return
    }
    setSubmitting(true)
    setErr('')
    try {
      await onSubmit({
        code: code.trim().toUpperCase(),
        name: name.trim(),
        default_costing_rate: Math.max(0, Number(costingRate) || 0),
        default_billing_rate: Math.max(0, Number(billingRate) || 0),
        description: description.trim(),
        enabled,
      })
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : '保存作业类型失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <OpsModal
      open={open}
      onClose={onClose}
      title={initial ? '编辑作业费率' : '新建作业类型与标准费率'}
      footer={
        <>
          <button type="button" onClick={onClose} className={OPS_SECONDARY_BTN}>
            取消
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleSave()}
            className={OPS_PRIMARY_BTN}
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            保存
          </button>
        </>
      }
    >
      <div className="space-y-3">
        {err && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {err}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <OpsField label="作业编码" required>
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="如：CONSULT"
              className={`${OPS_INPUT_CLASS} font-mono`}
            />
          </OpsField>
          <OpsField label="作业类型名称" required>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="如：驻场顾问咨询"
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="默认成本费率 (¥/小时)" required>
            <input
              type="number"
              min={0}
              step="0.01"
              value={costingRate}
              onChange={(e) => setCostingRate(e.target.value)}
              className={`${OPS_INPUT_CLASS} tabular-nums`}
            />
          </OpsField>
          <OpsField label="默认对外开票费率 (¥/小时)" required>
            <input
              type="number"
              min={0}
              step="0.01"
              value={billingRate}
              onChange={(e) => setBillingRate(e.target.value)}
              className={`${OPS_INPUT_CLASS} tabular-nums`}
            />
          </OpsField>
          <OpsField label="说明" className="sm:col-span-2">
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="适用岗位与计费口径说明..."
              className={OPS_TEXTAREA_CLASS}
            />
          </OpsField>
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-4 w-4 accent-[#2F567E]"
            />
            启用该作业类型
          </label>
        </div>
      </div>
    </OpsModal>
  )
}
