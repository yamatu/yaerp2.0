'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Building2,
  CalendarDays,
  Edit3,
  ExternalLink,
  Loader2,
  Lock,
  Mail,
  Phone,
  Trash2,
  UserCheck,
} from 'lucide-react'
import {
  CustomFieldsSection,
  DocumentStatusBadge,
  DocumentTimeline,
} from '@/components/platform'
import opsApi from '@/lib/erp/opsApi'
import { formatUserDisplayName } from '@/lib/formatUserName'
import type {
  ErpEmployeeGender,
  ErpEmployeeStatus,
  ErpEmploymentType,
  ErpHRDesignation,
  ErpHRDesignationInput,
  ErpHREmployee,
  ErpHREmployeeInput,
  ErpHRLeaveApplicationInput,
  ErpHRLeaveBalance,
  ErpHRLeaveType,
  ErpHRLeaveTypeInput,
  OpsDepartmentOption,
  OpsUserOption,
} from '@/types/erpOps'
import {
  OPS_INPUT_CLASS,
  OPS_PRIMARY_BTN,
  OPS_SECONDARY_BTN,
  OPS_SELECT_CLASS,
  OPS_TEXTAREA_CLASS,
  OpsDrawer,
  OpsField,
  OpsModal,
  formatDateShort,
  formatMoney,
  todayISO,
} from '../projects/OpsSharedUi'

export const EMPLOYEE_STATUS_LABELS: Record<ErpEmployeeStatus, string> = {
  active: '在职',
  probation: '试用期',
  on_leave: '休假中',
  resigned: '已离职',
}

export const EMPLOYMENT_TYPE_LABELS: Record<ErpEmploymentType, string> = {
  full_time: '全职正式',
  part_time: '兼职',
  intern: '实习生',
  contractor: '外聘顾问',
}

export const GENDER_LABELS: Record<ErpEmployeeGender, string> = {
  male: '男',
  female: '女',
  other: '其他',
  unspecified: '未填写',
}

export const LEAVE_STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  pending_approval: '审批中',
  approved: '已批准',
  rejected: '已驳回',
  cancelled: '已撤销',
}

export const ATTENDANCE_STATUS_LABELS: Record<string, string> = {
  present: '正常出勤',
  late: '迟到',
  early_leave: '早退',
  absent: '缺勤',
  leave: '请假',
  remote: '远程 / 外勤',
}

export function maskBankAccount(accountNo?: string): string {
  const clean = (accountNo || '').replace(/\s+/g, '')
  if (!clean) return '-'
  if (clean.length <= 8) return '****' + clean.slice(-4)
  return `${clean.slice(0, 4)} **** **** ${clean.slice(-4)}`
}

/* -------------------------------------------------------------------------- */
/* 1. Employee Detail Drawer (Strict Salary & Bank Privacy)                   */
/* -------------------------------------------------------------------------- */

export function EmployeeDetailDrawer({
  employee,
  open,
  onClose,
  canWrite,
  canDelete,
  canViewSensitive,
  readOnly,
  onEdit,
  onDelete,
}: {
  employee: ErpHREmployee | null
  open: boolean
  onClose: () => void
  canWrite: boolean
  canDelete: boolean
  canViewSensitive: boolean
  readOnly: boolean
  onEdit: (emp: ErpHREmployee) => void
  onDelete: (emp: ErpHREmployee) => void
}) {
  const [balances, setBalances] = useState<ErpHRLeaveBalance[]>([])
  const [loadingBal, setLoadingBal] = useState(false)

  useEffect(() => {
    if (!open || !employee?.id) return
    let active = true
    setLoadingBal(true)
    void opsApi
      .getLeaveBalances({ employee_id: employee.id, year: new Date().getFullYear() })
      .then((res) => {
        if (!active) return
        if (res.code === 0 && Array.isArray(res.data)) setBalances(res.data)
      })
      .finally(() => {
        if (active) setLoadingBal(false)
      })
    return () => {
      active = false
    }
  }, [employee?.id, open])

  if (!employee) return null

  const showSalarySection = canViewSensitive && !employee.salary_redacted

  return (
    <OpsDrawer
      open={open}
      onClose={onClose}
      title={`${employee.employee_no} · ${employee.full_name}`}
      subtitle={`${employee.department_name || '未分配部门'} · ${employee.designation_name || '未指定岗位'}`}
      badge={
        <DocumentStatusBadge
          businessStatus={employee.status}
          customLabel={EMPLOYEE_STATUS_LABELS[employee.status] || employee.status}
        />
      }
      headerActions={
        <>
          {canWrite && !readOnly && (
            <button
              type="button"
              onClick={() => onEdit(employee)}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Edit3 className="h-3.5 w-3.5" />
              编辑档案
            </button>
          )}
          {canDelete && !readOnly && (
            <button
              type="button"
              onClick={() => onDelete(employee)}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        {/* Basic Dossier */}
        <section className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200/80 bg-white p-4 text-xs sm:grid-cols-3">
          <div>
            <div className="text-[11px] text-slate-400">关联系统账号</div>
            <div className="mt-0.5 flex items-center gap-1 font-semibold text-slate-800">
              <UserCheck className="h-3.5 w-3.5 text-[#2F567E]" />
              {employee.username ? formatUserDisplayName(employee.username) : '未绑定'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">雇佣性质 / 性别</div>
            <div className="mt-0.5 font-semibold text-slate-800">
              {EMPLOYMENT_TYPE_LABELS[employee.employment_type] || employee.employment_type} ·{' '}
              {GENDER_LABELS[employee.gender] || employee.gender}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">直属上级</div>
            <div className="mt-0.5 font-semibold text-slate-800">
              {employee.reports_to_name || '-'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">联系电话</div>
            <div className="mt-0.5 flex items-center gap-1 font-mono text-slate-700">
              <Phone className="h-3 w-3 text-slate-400" />
              {employee.phone || '-'}
            </div>
          </div>
          <div className="col-span-2">
            <div className="text-[11px] text-slate-400">企业邮箱</div>
            <div className="mt-0.5 flex items-center gap-1 font-mono text-slate-700">
              <Mail className="h-3 w-3 text-slate-400" />
              {employee.work_email || '-'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">入职日期</div>
            <div className="mt-0.5 font-mono tabular-nums text-slate-700">
              {formatDateShort(employee.join_date)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">转正日期</div>
            <div className="mt-0.5 font-mono tabular-nums text-slate-700">
              {formatDateShort(employee.confirmation_date)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">合同到期日</div>
            <div className="mt-0.5 font-mono tabular-nums text-slate-700">
              {formatDateShort(employee.contract_end_date)}
            </div>
          </div>
          <div className="col-span-2 sm:col-span-3">
            <div className="text-[11px] text-slate-400">紧急联系人</div>
            <div className="mt-0.5 text-slate-700">
              {employee.emergency_contact || '-'}
              {employee.emergency_phone ? ` · ${employee.emergency_phone}` : ''}
            </div>
          </div>
        </section>

        {/* Sensitive Payroll & Bank Info (Strictly RBAC Gated) */}
        {showSalarySection ? (
          <section className="rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-4 text-xs">
            <div className="mb-2.5 flex items-center gap-1.5 font-semibold text-indigo-900">
              <Lock className="h-3.5 w-3.5 text-indigo-600" />
              薪酬与发薪银行账户（仅管理员及人事主管可见）
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div className="rounded-lg bg-white p-2.5 ring-1 ring-indigo-100">
                <div className="text-[11px] text-slate-400">月度基础薪资</div>
                <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-slate-900">
                  {employee.base_salary_monthly !== undefined && employee.base_salary_monthly !== null
                    ? formatMoney(employee.base_salary_monthly, employee.currency || 'CNY')
                    : '-'}
                </div>
              </div>
              <div className="rounded-lg bg-white p-2.5 ring-1 ring-indigo-100">
                <div className="text-[11px] text-slate-400">开户银行</div>
                <div className="mt-0.5 font-medium text-slate-800">{employee.bank_name || '-'}</div>
              </div>
              <div className="rounded-lg bg-white p-2.5 ring-1 ring-indigo-100">
                <div className="text-[11px] text-slate-400">工资卡号（脱敏展示）</div>
                <div className="mt-0.5 font-mono font-medium text-slate-800">
                  {maskBankAccount(employee.bank_account_no)}
                </div>
              </div>
            </div>
          </section>
        ) : (
          <div className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-500">
            <Lock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span>薪资与银行卡号属于人事隐私数据，系统已按当前账号角色自动脱敏隐藏。</span>
          </div>
        )}

        {/* Annual Leave Balances */}
        <section className="rounded-xl border border-slate-200/80 bg-white p-4">
          <div className="mb-2.5 flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <CalendarDays className="h-4 w-4 text-[#2F567E]" />
              {new Date().getFullYear()} 年度假期余额
            </div>
            {loadingBal && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />}
          </div>
          {balances.length === 0 ? (
            <p className="text-xs text-slate-400">暂无额度数据</p>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {balances.map((b) => (
                <div
                  key={b.leave_type_id}
                  className="rounded-lg border border-slate-200/70 bg-slate-50/60 p-2.5 text-xs"
                >
                  <div className="font-semibold text-slate-800">{b.leave_type_name}</div>
                  <div className="mt-1 font-mono text-sm font-bold tabular-nums text-[#2F567E]">
                    余 {b.remaining_days.toFixed(1)} 天
                  </div>
                  <div className="mt-0.5 text-[10px] text-slate-400 tabular-nums">
                    总额 {b.annual_quota_days} · 已休 {b.used_days} · 在途 {b.pending_days}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <CustomFieldsSection doctype="employee" value={employee.custom_fields} readOnly />

        <DocumentTimeline doctype="employee" docId={employee.id} />
      </div>
    </OpsDrawer>
  )
}

/* -------------------------------------------------------------------------- */
/* 2. Employee Create / Edit Modal                                            */
/* -------------------------------------------------------------------------- */

export function EmployeeFormModal({
  open,
  onClose,
  initial,
  canViewSensitive,
  users,
  departments,
  designations,
  employees,
  onSubmit,
}: {
  open: boolean
  onClose: () => void
  initial?: ErpHREmployee | null
  canViewSensitive: boolean
  users: OpsUserOption[]
  departments: OpsDepartmentOption[]
  designations: ErpHRDesignation[]
  employees: ErpHREmployee[]
  onSubmit: (payload: ErpHREmployeeInput) => Promise<void>
}) {
  const [fullName, setFullName] = useState('')
  const [employeeNo, setEmployeeNo] = useState('')
  const [userId, setUserId] = useState('')
  const [gender, setGender] = useState<ErpEmployeeGender>('unspecified')
  const [phone, setPhone] = useState('')
  const [workEmail, setWorkEmail] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [designationId, setDesignationId] = useState('')
  const [reportsToId, setReportsToId] = useState('')
  const [employmentType, setEmploymentType] = useState<ErpEmploymentType>('full_time')
  const [status, setStatus] = useState<ErpEmployeeStatus>('active')
  const [joinDate, setJoinDate] = useState('')
  const [confirmationDate, setConfirmationDate] = useState('')
  const [contractEndDate, setContractEndDate] = useState('')
  const [emergencyContact, setEmergencyContact] = useState('')
  const [emergencyPhone, setEmergencyPhone] = useState('')
  const [bankName, setBankName] = useState('')
  const [bankAccountNo, setBankAccountNo] = useState('')
  const [baseSalary, setBaseSalary] = useState('')
  const [currency, setCurrency] = useState('CNY')
  const [notes, setNotes] = useState('')
  const [customFields, setCustomFields] = useState<Record<string, unknown>>({})
  const [submitting, setSubmitting] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!open) return
    setErr('')
    if (initial) {
      setFullName(initial.full_name || '')
      setEmployeeNo(initial.employee_no || '')
      setUserId(initial.user_id ? String(initial.user_id) : '')
      setGender(initial.gender || 'unspecified')
      setPhone(initial.phone || '')
      setWorkEmail(initial.work_email || '')
      setDepartmentId(initial.department_id ? String(initial.department_id) : '')
      setDesignationId(initial.designation_id ? String(initial.designation_id) : '')
      setReportsToId(initial.reports_to_id ? String(initial.reports_to_id) : '')
      setEmploymentType(initial.employment_type || 'full_time')
      setStatus(initial.status || 'active')
      setJoinDate(initial.join_date || '')
      setConfirmationDate(initial.confirmation_date || '')
      setContractEndDate(initial.contract_end_date || '')
      setEmergencyContact(initial.emergency_contact || '')
      setEmergencyPhone(initial.emergency_phone || '')
      setBankName(initial.bank_name || '')
      setBankAccountNo(initial.bank_account_no || '')
      setBaseSalary(
        initial.base_salary_monthly !== undefined && initial.base_salary_monthly !== null
          ? String(initial.base_salary_monthly)
          : '',
      )
      setCurrency(initial.currency || 'CNY')
      setNotes(initial.notes || '')
      setCustomFields(initial.custom_fields || {})
    } else {
      setFullName('')
      setEmployeeNo('')
      setUserId('')
      setGender('unspecified')
      setPhone('')
      setWorkEmail('')
      setDepartmentId('')
      setDesignationId('')
      setReportsToId('')
      setEmploymentType('full_time')
      setStatus('active')
      setJoinDate(todayISO())
      setConfirmationDate('')
      setContractEndDate('')
      setEmergencyContact('')
      setEmergencyPhone('')
      setBankName('')
      setBankAccountNo('')
      setBaseSalary('')
      setCurrency('CNY')
      setNotes('')
      setCustomFields({})
    }
  }, [initial, open])

  const handleSave = async () => {
    if (!fullName.trim()) {
      setErr('请填写员工姓名')
      return
    }
    setSubmitting(true)
    setErr('')
    try {
      const payload: ErpHREmployeeInput = {
        employee_no: employeeNo.trim() || undefined,
        user_id: userId ? Number(userId) : null,
        full_name: fullName.trim(),
        gender,
        phone: phone.trim(),
        work_email: workEmail.trim(),
        department_id: departmentId ? Number(departmentId) : null,
        designation_id: designationId ? Number(designationId) : null,
        reports_to_id: reportsToId ? Number(reportsToId) : null,
        employment_type: employmentType,
        status,
        join_date: joinDate,
        confirmation_date: confirmationDate,
        contract_end_date: contractEndDate,
        emergency_contact: emergencyContact.trim(),
        emergency_phone: emergencyPhone.trim(),
        currency,
        notes: notes.trim(),
        custom_fields: customFields,
      }
      if (canViewSensitive) {
        payload.bank_name = bankName.trim()
        payload.bank_account_no = bankAccountNo.trim()
        if (baseSalary !== '') payload.base_salary_monthly = Number(baseSalary) || 0
      }
      await onSubmit(payload)
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : '保存员工档案失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <OpsModal
      open={open}
      onClose={onClose}
      title={initial ? `编辑员工档案 · ${initial.employee_no}` : '新建员工档案'}
      subtitle="员工档案可绑定系统登录账号，支持假勤打卡与请假审批流"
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
            保存档案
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
          <OpsField label="员工姓名" required>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="真实姓名"
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="员工工号" hint="留空由系统自动编号">
            <input
              type="text"
              value={employeeNo}
              onChange={(e) => setEmployeeNo(e.target.value)}
              placeholder="EMP-0001"
              className={`${OPS_INPUT_CLASS} font-mono`}
            />
          </OpsField>
          <OpsField label="绑定系统登录账号">
            <select
              value={userId}
              onChange={(e) => {
                setUserId(e.target.value)
                const found = users.find((u) => String(u.id) === e.target.value)
                if (found) {
                  if (!fullName) setFullName(formatUserDisplayName(found.username))
                  if (!workEmail && found.email) setWorkEmail(found.email)
                }
              }}
              className={OPS_SELECT_CLASS}
            >
              <option value="">暂不绑定账号</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {formatUserDisplayName(u.username)}
                  {u.email ? ` (${u.email})` : ''}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="在职状态">
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as ErpEmployeeStatus)}
              className={OPS_SELECT_CLASS}
            >
              {Object.entries(EMPLOYEE_STATUS_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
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
          <OpsField label="岗位 / 职级">
            <select
              value={designationId}
              onChange={(e) => setDesignationId(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">请选择岗位</option>
              {designations.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} (L{d.level})
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="直属上级">
            <select
              value={reportsToId}
              onChange={(e) => setReportsToId(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">无直属上级</option>
              {employees
                .filter((e) => e.id !== initial?.id)
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.full_name} ({e.employee_no})
                  </option>
                ))}
            </select>
          </OpsField>
          <OpsField label="雇佣类型">
            <select
              value={employmentType}
              onChange={(e) => setEmploymentType(e.target.value as ErpEmploymentType)}
              className={OPS_SELECT_CLASS}
            >
              {Object.entries(EMPLOYMENT_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="性别">
            <select
              value={gender}
              onChange={(e) => setGender(e.target.value as ErpEmployeeGender)}
              className={OPS_SELECT_CLASS}
            >
              {Object.entries(GENDER_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="手机号码">
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="工作邮箱">
            <input
              type="email"
              value={workEmail}
              onChange={(e) => setWorkEmail(e.target.value)}
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="入职日期">
            <input
              type="date"
              value={joinDate}
              onChange={(e) => setJoinDate(e.target.value)}
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="转正日期">
            <input
              type="date"
              value={confirmationDate}
              onChange={(e) => setConfirmationDate(e.target.value)}
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="合同到期日">
            <input
              type="date"
              value={contractEndDate}
              onChange={(e) => setContractEndDate(e.target.value)}
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="紧急联系人">
            <input
              type="text"
              value={emergencyContact}
              onChange={(e) => setEmergencyContact(e.target.value)}
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="紧急联系电话">
            <input
              type="text"
              value={emergencyPhone}
              onChange={(e) => setEmergencyPhone(e.target.value)}
              className={OPS_INPUT_CLASS}
            />
          </OpsField>

          {canViewSensitive && (
            <div className="grid gap-3 rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3 sm:col-span-2 sm:grid-cols-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-900 sm:col-span-3">
                <Lock className="h-3.5 w-3.5 text-indigo-600" />
                薪酬与发薪银行卡（严格脱敏隔离）
              </div>
              <OpsField label="月度基础薪资">
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={baseSalary}
                  onChange={(e) => setBaseSalary(e.target.value)}
                  className={`${OPS_INPUT_CLASS} tabular-nums`}
                />
              </OpsField>
              <OpsField label="开户银行">
                <input
                  type="text"
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="如：招商银行深圳分行"
                  className={OPS_INPUT_CLASS}
                />
              </OpsField>
              <OpsField label="银行卡号">
                <input
                  type="text"
                  value={bankAccountNo}
                  onChange={(e) => setBankAccountNo(e.target.value)}
                  className={`${OPS_INPUT_CLASS} font-mono`}
                />
              </OpsField>
            </div>
          )}

          <OpsField label="备注" className="sm:col-span-2">
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className={OPS_TEXTAREA_CLASS}
            />
          </OpsField>
        </div>
        <CustomFieldsSection doctype="employee" value={customFields} onChange={setCustomFields} />
      </div>
    </OpsModal>
  )
}

/* -------------------------------------------------------------------------- */
/* 3. Leave Application Modal (Live Quota Check + Direct /tasks Workflow)     */
/* -------------------------------------------------------------------------- */

export function LeaveFormModal({
  open,
  onClose,
  employees,
  leaveTypes,
  defaultEmployeeId,
  canSelectOtherEmployee,
  onSubmit,
}: {
  open: boolean
  onClose: () => void
  employees: ErpHREmployee[]
  leaveTypes: ErpHRLeaveType[]
  defaultEmployeeId?: number
  canSelectOtherEmployee: boolean
  onSubmit: (payload: ErpHRLeaveApplicationInput) => Promise<void>
}) {
  const [employeeId, setEmployeeId] = useState('')
  const [leaveTypeId, setLeaveTypeId] = useState('')
  const [startDate, setStartDate] = useState(todayISO())
  const [endDate, setEndDate] = useState(todayISO())
  const [days, setDays] = useState('1')
  const [reason, setReason] = useState('')
  const [autoSubmit, setAutoSubmit] = useState(true)
  const [balances, setBalances] = useState<ErpHRLeaveBalance[]>([])
  const [loadingBal, setLoadingBal] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [err, setErr] = useState('')

  const loadBalances = useCallback(async (empId?: number) => {
    setLoadingBal(true)
    try {
      const res = await opsApi.getLeaveBalances({
        employee_id: empId || undefined,
        year: new Date().getFullYear(),
      })
      if (res.code === 0 && Array.isArray(res.data)) setBalances(res.data)
    } finally {
      setLoadingBal(false)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    setErr('')
    const defEmp = defaultEmployeeId || employees[0]?.id || 0
    setEmployeeId(defEmp ? String(defEmp) : '')
    const defType = leaveTypes.find((lt) => lt.enabled) || leaveTypes[0]
    setLeaveTypeId(defType ? String(defType.id) : '')
    const today = todayISO()
    setStartDate(today)
    setEndDate(today)
    setDays('1')
    setReason('')
    setAutoSubmit(true)
    void loadBalances(defEmp || undefined)
  }, [defaultEmployeeId, employees, leaveTypes, loadBalances, open])

  // Auto-calculate inclusive days when date range changes
  useEffect(() => {
    if (!startDate || !endDate) return
    const s = Date.parse(startDate)
    const e = Date.parse(endDate)
    if (!Number.isNaN(s) && !Number.isNaN(e) && e >= s) {
      const diff = Math.round((e - s) / (24 * 60 * 60 * 1000)) + 1
      setDays(String(diff))
    }
  }, [endDate, startDate])

  const selectedBalance = useMemo(
    () => balances.find((b) => String(b.leave_type_id) === leaveTypeId) || null,
    [balances, leaveTypeId],
  )
  const requestedDays = Number(days) || 0
  const exceedsQuota =
    Boolean(selectedBalance && selectedBalance.annual_quota_days > 0) &&
    requestedDays > (selectedBalance?.remaining_days ?? 0)

  const handleSave = async () => {
    if (!leaveTypeId) {
      setErr('请选择请假类型')
      return
    }
    if (!startDate || !endDate || endDate < startDate) {
      setErr('请选择有效的请假起止日期')
      return
    }
    if (requestedDays <= 0) {
      setErr('请假天数须大于 0')
      return
    }
    setSubmitting(true)
    setErr('')
    try {
      await onSubmit({
        employee_id: employeeId ? Number(employeeId) : undefined,
        leave_type_id: Number(leaveTypeId),
        start_date: startDate,
        end_date: endDate,
        days: requestedDays,
        reason: reason.trim(),
        auto_submit: autoSubmit,
      })
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : '提交请假申请失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <OpsModal
      open={open}
      onClose={onClose}
      title="发起请假申请"
      subtitle="系统实时校验年度剩余假期额度与重叠日期，提交后自动直通「任务与审批 (/tasks)」"
      footer={
        <>
          <button type="button" onClick={onClose} className={OPS_SECONDARY_BTN}>
            取消
          </button>
          <button
            type="button"
            disabled={submitting || exceedsQuota}
            onClick={() => void handleSave()}
            className={OPS_PRIMARY_BTN}
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {autoSubmit ? '提交并进入审批流' : '存为草稿'}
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
          {canSelectOtherEmployee && (
            <OpsField label="请假员工" className="sm:col-span-2">
              <select
                value={employeeId}
                onChange={(e) => {
                  setEmployeeId(e.target.value)
                  void loadBalances(e.target.value ? Number(e.target.value) : undefined)
                }}
                className={OPS_SELECT_CLASS}
              >
                <option value="">当前本人档案</option>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.full_name} ({e.employee_no})
                  </option>
                ))}
              </select>
            </OpsField>
          )}
          <OpsField label="假期类型" required>
            <select
              value={leaveTypeId}
              onChange={(e) => setLeaveTypeId(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">请选择假期类型</option>
              {leaveTypes
                .filter((lt) => lt.enabled)
                .map((lt) => (
                  <option key={lt.id} value={lt.id}>
                    {lt.name} ({lt.is_paid ? '带薪' : '无薪'} · 年度 {lt.annual_quota_days} 天)
                  </option>
                ))}
            </select>
          </OpsField>
          <OpsField label="申请天数" required hint="支持 0.5 天">
            <input
              type="number"
              min={0.5}
              step={0.5}
              value={days}
              onChange={(e) => setDays(e.target.value)}
              className={`${OPS_INPUT_CLASS} tabular-nums`}
            />
          </OpsField>
          <OpsField label="开始日期" required>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="结束日期" required>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
        </div>

        {/* Live Quota Card */}
        <div
          className={`rounded-xl border p-3 text-xs ${
            exceedsQuota
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-sky-200/80 bg-sky-50/70 text-[#224264]'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold">年度假期额度实时校验</span>
            {loadingBal && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          </div>
          {selectedBalance ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
              <span>年度总额：{selectedBalance.annual_quota_days} 天</span>
              <span>已批准：{selectedBalance.used_days} 天</span>
              <span>审批中：{selectedBalance.pending_days} 天</span>
              <span className="font-bold">剩余可用：{selectedBalance.remaining_days.toFixed(1)} 天</span>
            </div>
          ) : (
            <div className="mt-1 text-[11px] opacity-80">请选择员工档案与假期类型以校验额度</div>
          )}
          {exceedsQuota && (
            <div className="mt-1.5 flex items-center gap-1 font-semibold text-rose-700">
              <AlertTriangle className="h-3.5 w-3.5" />
              本次申请 {requestedDays} 天已超出剩余额度，请调整天数或更换假期类型。
            </div>
          )}
        </div>

        <OpsField label="请假事由">
          <textarea
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="请说明请假原因及休假期间工作交接安排..."
            className={OPS_TEXTAREA_CLASS}
          />
        </OpsField>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
          <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-700">
            <input
              type="checkbox"
              checked={autoSubmit}
              onChange={(e) => setAutoSubmit(e.target.checked)}
              className="h-4 w-4 accent-[#2F567E]"
            />
            创建后立即提交审批（推送至 /tasks 审批中心）
          </label>
          <Link
            href="/tasks?tab=erpApprovals"
            className="inline-flex items-center gap-1 font-medium text-[#2F567E] hover:underline"
          >
            前往审批中心
            <ExternalLink className="h-3 w-3" />
          </Link>
        </div>
      </div>
    </OpsModal>
  )
}

/* -------------------------------------------------------------------------- */
/* 4. Designation & Leave Type Modals                                         */
/* -------------------------------------------------------------------------- */

export function DesignationFormModal({
  open,
  onClose,
  initial,
  onSubmit,
}: {
  open: boolean
  onClose: () => void
  initial?: ErpHRDesignation | null
  onSubmit: (payload: ErpHRDesignationInput) => Promise<void>
}) {
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [level, setLevel] = useState('4')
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
      setLevel(String(initial.level))
      setDescription(initial.description || '')
      setEnabled(initial.enabled)
    } else {
      setCode('')
      setName('')
      setLevel('4')
      setDescription('')
      setEnabled(true)
    }
  }, [initial, open])

  const handleSave = async () => {
    if (!code.trim() || !name.trim()) {
      setErr('请填写岗位编码与岗位名称')
      return
    }
    setSubmitting(true)
    setErr('')
    try {
      await onSubmit({
        code: code.trim().toUpperCase(),
        name: name.trim(),
        level: Number(level) || 1,
        description: description.trim(),
        enabled,
      })
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : '保存岗位失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <OpsModal
      open={open}
      onClose={onClose}
      title={initial ? '编辑岗位职级' : '新建岗位职级'}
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
          <OpsField label="岗位编码" required>
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="如：SR_ENG"
              className={`${OPS_INPUT_CLASS} font-mono`}
            />
          </OpsField>
          <OpsField label="岗位名称" required>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="如：高级技术工程师"
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="职级等级 (1-10)">
            <input
              type="number"
              min={1}
              max={20}
              value={level}
              onChange={(e) => setLevel(e.target.value)}
              className={`${OPS_INPUT_CLASS} tabular-nums`}
            />
          </OpsField>
          <div className="flex items-end pb-1.5">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="h-4 w-4 accent-[#2F567E]"
              />
              启用岗位
            </label>
          </div>
          <OpsField label="职责说明" className="sm:col-span-2">
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={OPS_TEXTAREA_CLASS}
            />
          </OpsField>
        </div>
      </div>
    </OpsModal>
  )
}

export function LeaveTypeFormModal({
  open,
  onClose,
  initial,
  onSubmit,
}: {
  open: boolean
  onClose: () => void
  initial?: ErpHRLeaveType | null
  onSubmit: (payload: ErpHRLeaveTypeInput) => Promise<void>
}) {
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [annualQuota, setAnnualQuota] = useState('10')
  const [isPaid, setIsPaid] = useState(true)
  const [allowCarry, setAllowCarry] = useState(false)
  const [requiresApproval, setRequiresApproval] = useState(true)
  const [enabled, setEnabled] = useState(true)
  const [description, setDescription] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!open) return
    setErr('')
    if (initial) {
      setCode(initial.code)
      setName(initial.name)
      setAnnualQuota(String(initial.annual_quota_days))
      setIsPaid(initial.is_paid)
      setAllowCarry(initial.allow_carry_forward)
      setRequiresApproval(initial.requires_approval)
      setEnabled(initial.enabled)
      setDescription(initial.description || '')
    } else {
      setCode('')
      setName('')
      setAnnualQuota('5')
      setIsPaid(true)
      setAllowCarry(false)
      setRequiresApproval(true)
      setEnabled(true)
      setDescription('')
    }
  }, [initial, open])

  const handleSave = async () => {
    if (!code.trim() || !name.trim()) {
      setErr('请填写假期编码与名称')
      return
    }
    setSubmitting(true)
    setErr('')
    try {
      await onSubmit({
        code: code.trim().toUpperCase(),
        name: name.trim(),
        annual_quota_days: Math.max(0, Number(annualQuota) || 0),
        is_paid: isPaid,
        allow_carry_forward: allowCarry,
        requires_approval: requiresApproval,
        enabled,
        description: description.trim(),
      })
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : '保存假期类型失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <OpsModal
      open={open}
      onClose={onClose}
      title={initial ? '编辑假期类型' : '新建假期类型'}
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
          <OpsField label="假期编码" required>
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="如：PATERNITY"
              className={`${OPS_INPUT_CLASS} font-mono`}
            />
          </OpsField>
          <OpsField label="假期名称" required>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="如：陪产假"
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="年度标准额度 (天)" required>
            <input
              type="number"
              min={0}
              step={0.5}
              value={annualQuota}
              onChange={(e) => setAnnualQuota(e.target.value)}
              className={`${OPS_INPUT_CLASS} tabular-nums`}
            />
          </OpsField>
          <div className="flex flex-wrap items-center gap-3 pt-4 text-xs">
            <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
              <input
                type="checkbox"
                checked={isPaid}
                onChange={(e) => setIsPaid(e.target.checked)}
                className="h-4 w-4 accent-[#2F567E]"
              />
              带薪休假
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
              <input
                type="checkbox"
                checked={allowCarry}
                onChange={(e) => setAllowCarry(e.target.checked)}
                className="h-4 w-4 accent-[#2F567E]"
              />
              允许结转
            </label>
          </div>
          <OpsField label="规则说明" className="sm:col-span-2">
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={OPS_TEXTAREA_CLASS}
            />
          </OpsField>
          <div className="flex items-center gap-4 text-xs sm:col-span-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
              <input
                type="checkbox"
                checked={requiresApproval}
                onChange={(e) => setRequiresApproval(e.target.checked)}
                className="h-4 w-4 accent-[#2F567E]"
              />
              需要审批流程
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="h-4 w-4 accent-[#2F567E]"
              />
              启用
            </label>
          </div>
        </div>
      </div>
    </OpsModal>
  )
}

export { Building2 }
