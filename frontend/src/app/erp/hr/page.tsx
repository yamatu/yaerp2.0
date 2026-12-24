'use client'

import Link from 'next/link'
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import {
  Award,
  Building2,
  CalendarCheck2,
  CalendarDays,
  CheckCircle2,
  Clock3,
  Edit3,
  ExternalLink,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Plus,
  Send,
  Settings2,
  Trash2,
  UserCheck,
  UserPlus,
  UsersRound,
  XCircle,
} from 'lucide-react'
import {
  DocumentStatusBadge,
  ErpModuleShell,
  usePlatform,
  type ErpKpiCard,
} from '@/components/platform'
import { getStoredUser, hasRole, isReadOnlyImpersonation } from '@/lib/auth'
import opsApi from '@/lib/erp/opsApi'
import type {
  ErpAttendanceStatus,
  ErpHRAttendance,
  ErpHRAttendanceMonthlySummary,
  ErpHRDashboard,
  ErpHRDesignation,
  ErpHRDesignationInput,
  ErpHREmployee,
  ErpHREmployeeInput,
  ErpHRLeaveApplication,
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
  OpsEmptyState,
  OpsLoadingState,
  OpsNoticeBanner,
  OpsReadOnlyBanner,
  currentMonthISO,
  formatDateShort,
  formatDateTimeShort,
  formatMoney,
  type OpsBannerMessage,
} from '@/components/erp/projects/OpsSharedUi'
import {
  ATTENDANCE_STATUS_LABELS,
  DesignationFormModal,
  EMPLOYEE_STATUS_LABELS,
  EMPLOYMENT_TYPE_LABELS,
  EmployeeDetailDrawer,
  EmployeeFormModal,
  LEAVE_STATUS_LABELS,
  LeaveFormModal,
  LeaveTypeFormModal,
  maskBankAccount,
} from '@/components/erp/hr/HrModalsAndDrawer'

type HrTab = 'employees' | 'leaves' | 'attendance' | 'config'

function HrPageInner() {
  const searchParams = useSearchParams()
  const { can, isAdmin } = usePlatform()
  const readOnly = isReadOnlyImpersonation()
  const currentUser = getStoredUser()

  // Strict RBAC privacy check: ONLY admin or hr_manager may view salary & bank columns!
  const canViewSensitiveHr = Boolean(isAdmin || hasRole(currentUser, 'hr_manager'))
  const canCreate = !readOnly && (isAdmin || can('hr', 'create'))
  const canWrite = !readOnly && (isAdmin || can('hr', 'write'))
  const canDelete = !readOnly && (isAdmin || can('hr', 'delete'))
  const canApproveLeave = !readOnly && (isAdmin || hasRole(currentUser, 'hr_manager') || can('hr', 'submit'))

  const [activeTab, setActiveTab] = useState<HrTab>('employees')
  const [search, setSearch] = useState('')
  const [empStatusFilter, setEmpStatusFilter] = useState('')
  const [deptFilter, setDeptFilter] = useState('')
  const [leaveStatusFilter, setLeaveStatusFilter] = useState('')
  const [attendanceMonth, setAttendanceMonth] = useState(currentMonthISO())
  const [attendanceDeptFilter, setAttendanceDeptFilter] = useState('')

  const [dashboard, setDashboard] = useState<ErpHRDashboard | null>(null)
  const [employees, setEmployees] = useState<ErpHREmployee[]>([])
  const [designations, setDesignations] = useState<ErpHRDesignation[]>([])
  const [leaveTypes, setLeaveTypes] = useState<ErpHRLeaveType[]>([])
  const [leaves, setLeaves] = useState<ErpHRLeaveApplication[]>([])
  const [myBalances, setMyBalances] = useState<ErpHRLeaveBalance[]>([])
  const [attendanceRows, setAttendanceRows] = useState<ErpHRAttendance[]>([])
  const [monthlySummary, setMonthlySummary] = useState<ErpHRAttendanceMonthlySummary | null>(null)

  const [users, setUsers] = useState<OpsUserOption[]>([])
  const [departments, setDepartments] = useState<OpsDepartmentOption[]>([])

  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [syncingUsers, setSyncingUsers] = useState(false)
  const [checkingAction, setCheckingAction] = useState<'in' | 'out' | null>(null)
  const [checkNote, setCheckNote] = useState('')
  const [checkStatusOverride, setCheckStatusOverride] = useState<'' | 'remote'>('')
  const [busyLeaveId, setBusyLeaveId] = useState<number | null>(null)
  const [banner, setBanner] = useState<OpsBannerMessage | null>(null)

  // Drawer & Modals
  const [selectedEmpId, setSelectedEmpId] = useState<number | null>(null)
  const [empModalOpen, setEmpModalOpen] = useState(false)
  const [editingEmp, setEditingEmp] = useState<ErpHREmployee | null>(null)
  const [leaveModalOpen, setLeaveModalOpen] = useState(false)
  const [desigModalOpen, setDesigModalOpen] = useState(false)
  const [editingDesig, setEditingDesig] = useState<ErpHRDesignation | null>(null)
  const [leaveTypeModalOpen, setLeaveTypeModalOpen] = useState(false)
  const [editingLeaveType, setEditingLeaveType] = useState<ErpHRLeaveType | null>(null)

  const showBanner = useCallback((tone: OpsBannerMessage['tone'], text: string) => {
    setBanner({ tone, text })
  }, [])

  useEffect(() => {
    let active = true
    void Promise.all([opsApi.listShareableUsers(), opsApi.listDepartments()]).then(([u, d]) => {
      if (!active) return
      setUsers(u)
      setDepartments(d)
    })
    return () => {
      active = false
    }
  }, [])

  const loadAll = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true)
      else setLoading(true)
      try {
        const [dashRes, empRes, desigRes, ltRes, lvRes, attRes, sumRes, balRes] = await Promise.all([
          opsApi.getHRDashboard(),
          opsApi.listEmployees({
            search: search.trim() || undefined,
            status: empStatusFilter || undefined,
            department_id: deptFilter ? Number(deptFilter) : undefined,
            page: 1,
            size: 100,
          }),
          opsApi.listDesignations(),
          opsApi.listLeaveTypes(),
          opsApi.listLeaveApplications({
            status: leaveStatusFilter || undefined,
            year: new Date().getFullYear(),
            page: 1,
            size: 100,
          }),
          opsApi.listAttendance({
            month: attendanceMonth,
            department_id: attendanceDeptFilter ? Number(attendanceDeptFilter) : undefined,
            page: 1,
            size: 200,
          }),
          opsApi.getAttendanceMonthlySummary({
            month: attendanceMonth,
            department_id: attendanceDeptFilter ? Number(attendanceDeptFilter) : undefined,
          }),
          opsApi.getLeaveBalances({ year: new Date().getFullYear() }),
        ])
        if (dashRes.code === 0 && dashRes.data) setDashboard(dashRes.data)
        if (empRes.code === 0 && Array.isArray(empRes.data?.list)) setEmployees(empRes.data.list)
        if (desigRes.code === 0 && Array.isArray(desigRes.data)) setDesignations(desigRes.data)
        if (ltRes.code === 0 && Array.isArray(ltRes.data)) setLeaveTypes(ltRes.data)
        if (lvRes.code === 0 && Array.isArray(lvRes.data?.list)) setLeaves(lvRes.data.list)
        if (attRes.code === 0 && Array.isArray(attRes.data?.list)) setAttendanceRows(attRes.data.list)
        if (sumRes.code === 0 && sumRes.data) setMonthlySummary(sumRes.data)
        if (balRes.code === 0 && Array.isArray(balRes.data)) setMyBalances(balRes.data)
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [attendanceDeptFilter, attendanceMonth, deptFilter, empStatusFilter, leaveStatusFilter, search],
  )

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  // Deep link params (?tab=employees|leaves|attendance|config&action=new)
  useEffect(() => {
    const tabParam = searchParams.get('tab')
    const actionParam = searchParams.get('action')
    if (tabParam === 'leaves') setActiveTab('leaves')
    else if (tabParam === 'attendance') setActiveTab('attendance')
    else if (tabParam === 'config') setActiveTab('config')
    else if (tabParam === 'employees') setActiveTab('employees')

    if (actionParam === 'new' && !readOnly) {
      if (tabParam === 'leaves') setLeaveModalOpen(true)
      else if (canCreate) {
        setEditingEmp(null)
        setEmpModalOpen(true)
      }
    }
  }, [canCreate, readOnly, searchParams])

  const myEmployee = useMemo(
    () => employees.find((e) => currentUser?.id && e.user_id === currentUser.id) || null,
    [currentUser?.id, employees],
  )
  const selectedEmp = useMemo(
    () => employees.find((e) => e.id === selectedEmpId) || null,
    [employees, selectedEmpId],
  )

  // Only show salary/bank columns if user has sensitive HR privilege AND backend did not redact all rows
  const showSensitiveColumns = useMemo(() => {
    if (!canViewSensitiveHr) return false
    if (employees.length > 0 && employees.every((e) => e.salary_redacted)) return false
    return true
  }, [canViewSensitiveHr, employees])

  const kpiCards = useMemo<ErpKpiCard[]>(
    () => [
      {
        id: 'emp',
        label: '在职员工总数',
        value: dashboard?.active_employees ?? 0,
        hint: `总档案 ${dashboard?.total_employees ?? employees.length} · 试用期 ${dashboard?.probation_count ?? 0}`,
        tone: 'indigo',
        icon: UsersRound,
        onClick: () => setActiveTab('employees'),
      },
      {
        id: 'pending_leaves',
        label: '待审批请假',
        value: dashboard?.pending_leaves ?? 0,
        hint: '审批直通「任务与审批 (/tasks)」',
        tone: (dashboard?.pending_leaves ?? 0) > 0 ? 'amber' : 'emerald',
        icon: CalendarDays,
        onClick: () => setActiveTab('leaves'),
      },
      {
        id: 'today_checkin',
        label: '今日已打卡',
        value: dashboard?.today_checked_in ?? 0,
        hint: `今日休假 ${dashboard?.today_on_leave ?? 0} 人`,
        tone: 'emerald',
        icon: CalendarCheck2,
        onClick: () => setActiveTab('attendance'),
      },
      {
        id: 'org',
        label: '组织架构与岗位',
        value: `${dashboard?.department_count ?? departments.length} / ${dashboard?.designation_count ?? designations.length}`,
        hint: '部门数 / 岗位职级数',
        tone: 'slate',
        icon: Building2,
        onClick: () => setActiveTab('config'),
      },
    ],
    [dashboard, departments.length, designations.length, employees.length],
  )

  const handleSyncFromUsers = async () => {
    setSyncingUsers(true)
    try {
      const res = await opsApi.syncEmployeesFromUsers()
      if (res.code !== 0 || !res.data) {
        showBanner('error', res.message || '同步系统账号失败')
        return
      }
      showBanner(
        'success',
        `账号同步完成：扫描 ${res.data.total_users} 个系统账号，新建员工档案 ${res.data.created_count} 人，跳过已建档 ${res.data.skipped_count} 人。`,
      )
      await loadAll(true)
    } finally {
      setSyncingUsers(false)
    }
  }

  const handleSaveEmployee = async (payload: ErpHREmployeeInput) => {
    const res = editingEmp
      ? await opsApi.updateEmployee(editingEmp.id, payload)
      : await opsApi.createEmployee(payload)
    if (res.code !== 0) throw new Error(res.message || '保存员工档案失败')
    showBanner('success', editingEmp ? '员工档案已更新' : `员工「${res.data?.full_name}」建档成功`)
    await loadAll(true)
  }

  const handleDeleteEmployee = async (emp: ErpHREmployee) => {
    if (!window.confirm(`确定删除员工「${emp.full_name}」的人事档案吗？`)) return
    const res = await opsApi.deleteEmployee(emp.id)
    if (res.code !== 0) {
      showBanner('error', res.message || '删除员工档案失败')
      return
    }
    if (selectedEmpId === emp.id) setSelectedEmpId(null)
    showBanner('success', `已删除员工档案「${emp.full_name}」`)
    await loadAll(true)
  }

  const handleCreateLeave = async (payload: ErpHRLeaveApplicationInput) => {
    const res = await opsApi.createLeaveApplication(payload)
    if (res.code !== 0) throw new Error(res.message || '提交请假申请失败')
    showBanner(
      'success',
      payload.auto_submit
        ? `请假单 ${res.data?.application_no} 已提交，可在「任务与审批 (/tasks)」跟踪审批进度`
        : `请假草稿 ${res.data?.application_no} 已保存`,
    )
    await loadAll(true)
  }

  const handleSubmitLeave = async (lv: ErpHRLeaveApplication) => {
    setBusyLeaveId(lv.id)
    try {
      const res = await opsApi.submitLeaveApplication(lv.id)
      if (res.code !== 0) {
        showBanner('error', res.message || '提交请假审批失败')
        return
      }
      showBanner('success', `请假单 ${lv.application_no} 已提交至审批流`)
      await loadAll(true)
    } finally {
      setBusyLeaveId(null)
    }
  }

  const handleDecideLeave = async (lv: ErpHRLeaveApplication, decision: 'approve' | 'reject') => {
    const comment =
      decision === 'reject' ? window.prompt('请输入驳回原因（选填）：', '') ?? undefined : ''
    if (decision === 'reject' && comment === undefined) return
    setBusyLeaveId(lv.id)
    try {
      const res = await opsApi.decideLeaveApplication(lv.id, { decision, comment })
      if (res.code !== 0) {
        showBanner('error', res.message || '处理请假审批失败')
        return
      }
      showBanner(
        'success',
        decision === 'approve'
          ? `已批准请假单 ${lv.application_no}，相关日期考勤已自动标记为「请假」`
          : `已驳回请假单 ${lv.application_no}`,
      )
      await loadAll(true)
    } finally {
      setBusyLeaveId(null)
    }
  }

  const handleDeleteLeave = async (lv: ErpHRLeaveApplication) => {
    if (!window.confirm(`确定删除请假单 ${lv.application_no} 吗？`)) return
    const res = await opsApi.deleteLeaveApplication(lv.id)
    if (res.code !== 0) {
      showBanner('error', res.message || '删除请假单失败')
      return
    }
    showBanner('success', '已删除请假申请')
    await loadAll(true)
  }

  const handleCheckInOut = async (dir: 'in' | 'out') => {
    setCheckingAction(dir)
    try {
      const res =
        dir === 'in'
          ? await opsApi.checkInAttendance({
              status: (checkStatusOverride as ErpAttendanceStatus) || '',
              note: checkNote.trim(),
            })
          : await opsApi.checkOutAttendance({ note: checkNote.trim() })
      if (res.code !== 0) {
        showBanner('error', res.message || (dir === 'in' ? '上班打卡失败' : '下班签退失败'))
        return
      }
      setCheckNote('')
      showBanner(
        'success',
        dir === 'in'
          ? `上班打卡成功（${formatDateTimeShort(res.data?.check_in_at)}）`
          : `下班签退成功，今日工时 ${(res.data?.work_hours ?? 0).toFixed(2)} 小时`,
      )
      await loadAll(true)
    } finally {
      setCheckingAction(null)
    }
  }

  const handleSaveDesignation = async (payload: ErpHRDesignationInput) => {
    const res = editingDesig
      ? await opsApi.updateDesignation(editingDesig.id, payload)
      : await opsApi.createDesignation(payload)
    if (res.code !== 0) throw new Error(res.message || '保存岗位失败')
    showBanner('success', editingDesig ? '岗位职级已更新' : '已新增岗位职级')
    await loadAll(true)
  }

  const handleDeleteDesignation = async (d: ErpHRDesignation) => {
    if (!window.confirm(`确定删除岗位「${d.name}」吗？`)) return
    const res = await opsApi.deleteDesignation(d.id)
    if (res.code !== 0) {
      showBanner('error', res.message || '删除岗位失败')
      return
    }
    showBanner('success', `已删除岗位「${d.name}」`)
    await loadAll(true)
  }

  const handleSaveLeaveType = async (payload: ErpHRLeaveTypeInput) => {
    const res = editingLeaveType
      ? await opsApi.updateLeaveType(editingLeaveType.id, payload)
      : await opsApi.createLeaveType(payload)
    if (res.code !== 0) throw new Error(res.message || '保存假期类型失败')
    showBanner('success', editingLeaveType ? '假期类型已更新' : '已新增假期类型')
    await loadAll(true)
  }

  const handleDeleteLeaveType = async (lt: ErpHRLeaveType) => {
    if (!window.confirm(`确定删除假期类型「${lt.name}」吗？`)) return
    const res = await opsApi.deleteLeaveType(lt.id)
    if (res.code !== 0) {
      showBanner('error', res.message || '删除假期类型失败')
      return
    }
    showBanner('success', `已删除假期类型「${lt.name}」`)
    await loadAll(true)
  }

  return (
    <ErpModuleShell
      moduleKey="hr"
      title="人事与假勤"
      description="员工档案一键同步建档、薪酬银行卡严格脱敏隔离、请假额度审批与月度考勤统计矩阵"
      tabs={[
        { id: 'employees', label: '员工档案', count: employees.length, icon: UsersRound },
        { id: 'leaves', label: '请假与审批', count: leaves.length, icon: CalendarDays },
        { id: 'attendance', label: '考勤打卡与月度矩阵', icon: Clock3 },
        { id: 'config', label: '岗位与假期配置', icon: Settings2 },
      ]}
      activeTab={activeTab}
      onTabChange={(t) => setActiveTab(t as HrTab)}
      kpiCards={kpiCards}
      search={activeTab === 'employees' ? search : undefined}
      onSearchChange={activeTab === 'employees' ? setSearch : undefined}
      searchPlaceholder="搜索工号、姓名、手机号或邮箱..."
      filters={
        activeTab === 'employees' ? (
          <>
            <select
              aria-label="按在职状态筛选"
              value={empStatusFilter}
              onChange={(e) => setEmpStatusFilter(e.target.value)}
              className={`${OPS_SELECT_CLASS} w-28`}
            >
              <option value="">全部状态</option>
              {Object.entries(EMPLOYEE_STATUS_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <select
              aria-label="按部门筛选"
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              className={`${OPS_SELECT_CLASS} w-36`}
            >
              <option value="">全部部门</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </>
        ) : activeTab === 'leaves' ? (
          <select
            aria-label="按审批状态筛选"
            value={leaveStatusFilter}
            onChange={(e) => setLeaveStatusFilter(e.target.value)}
            className={`${OPS_SELECT_CLASS} w-32`}
          >
            <option value="">全部状态</option>
            {Object.entries(LEAVE_STATUS_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        ) : activeTab === 'attendance' ? (
          <>
            <input
              type="month"
              aria-label="选择考勤月份"
              value={attendanceMonth}
              onChange={(e) => setAttendanceMonth(e.target.value)}
              className={`${OPS_INPUT_CLASS} w-36 font-mono`}
            />
            <select
              aria-label="按部门筛选考勤"
              value={attendanceDeptFilter}
              onChange={(e) => setAttendanceDeptFilter(e.target.value)}
              className={`${OPS_SELECT_CLASS} w-36`}
            >
              <option value="">全部部门</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </>
        ) : undefined
      }
      onRefresh={() => void loadAll(true)}
      refreshing={refreshing}
      actions={
        !readOnly ? (
          activeTab === 'employees' ? (
            <div className="flex items-center gap-1.5">
              {canCreate && (
                <button
                  type="button"
                  disabled={syncingUsers}
                  onClick={() => void handleSyncFromUsers()}
                  className={OPS_SECONDARY_BTN}
                >
                  {syncingUsers ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <UserPlus className="h-3.5 w-3.5 text-[#2F567E]" />
                  )}
                  <span className="hidden sm:inline">一键从系统账号同步建档</span>
                  <span className="sm:hidden">同步建档</span>
                </button>
              )}
              {canCreate && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingEmp(null)
                    setEmpModalOpen(true)
                  }}
                  className={OPS_PRIMARY_BTN}
                >
                  <Plus className="h-3.5 w-3.5" />
                  新建员工
                </button>
              )}
            </div>
          ) : activeTab === 'leaves' ? (
            <button
              type="button"
              onClick={() => setLeaveModalOpen(true)}
              className={OPS_PRIMARY_BTN}
            >
              <Plus className="h-3.5 w-3.5" />
              发起请假申请
            </button>
          ) : activeTab === 'config' && canCreate ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setEditingDesig(null)
                  setDesigModalOpen(true)
                }}
                className={OPS_SECONDARY_BTN}
              >
                <Plus className="h-3.5 w-3.5" />
                新建岗位
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingLeaveType(null)
                  setLeaveTypeModalOpen(true)
                }}
                className={OPS_PRIMARY_BTN}
              >
                <Plus className="h-3.5 w-3.5" />
                新建假期类型
              </button>
            </div>
          ) : undefined
        ) : undefined
      }
    >
      <div className="space-y-3">
        <OpsReadOnlyBanner show={readOnly} />
        <OpsNoticeBanner banner={banner} onClose={() => setBanner(null)} />

        {loading ? (
          <OpsLoadingState label="正在加载人事与假勤数据..." />
        ) : activeTab === 'employees' ? (
          employees.length === 0 ? (
            <OpsEmptyState
              title="暂无员工人事档案"
              description="点击「一键从系统账号同步建档」可自动导入现有登录成员及部门关系，免去手工重录。"
              action={
                canCreate ? (
                  <button
                    type="button"
                    disabled={syncingUsers}
                    onClick={() => void handleSyncFromUsers()}
                    className={OPS_PRIMARY_BTN}
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    一键从系统账号同步建档
                  </button>
                ) : undefined
              }
            />
          ) : (
            <>
              {!showSensitiveColumns && (
                <div className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-white px-3.5 py-2 text-xs text-slate-500">
                  <Lock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <span>薪酬与工资银行卡号列已按岗位权限自动隐藏，仅管理员与人事主管可见。</span>
                </div>
              )}

              {/* Desktop Table */}
              <div className="hidden overflow-hidden rounded-xl border border-slate-200/80 bg-white md:block">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                        <th className="px-4 py-2.5">工号 / 姓名</th>
                        <th className="px-3 py-2.5">部门 / 岗位</th>
                        <th className="px-3 py-2.5">状态 / 雇佣类型</th>
                        <th className="px-3 py-2.5">联系方式</th>
                        <th className="px-3 py-2.5">入职日期</th>
                        {showSensitiveColumns && (
                          <th className="px-3 py-2.5 text-right">月度基础薪资</th>
                        )}
                        {showSensitiveColumns && <th className="px-3 py-2.5">银行卡号(脱敏)</th>}
                        <th className="px-4 py-2.5 text-right">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {employees.map((emp) => (
                        <tr
                          key={emp.id}
                          onClick={() => setSelectedEmpId(emp.id)}
                          className="cursor-pointer transition hover:bg-slate-50/80"
                        >
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-semibold text-[#2F567E]">
                                {emp.employee_no}
                              </span>
                              {emp.user_id && (
                                <span
                                  title="已绑定系统账号"
                                  className="inline-flex items-center rounded bg-sky-50 px-1 py-0.5 text-[10px] font-medium text-sky-700"
                                >
                                  <UserCheck className="mr-0.5 h-2.5 w-2.5" />
                                  已绑账号
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 font-semibold text-slate-900">
                              {emp.full_name}
                            </div>
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-medium text-slate-800">
                              {emp.department_name || '未分配部门'}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {emp.designation_name || '-'}
                            </div>
                          </td>
                          <td className="px-3 py-3">
                            <DocumentStatusBadge
                              businessStatus={emp.status}
                              customLabel={EMPLOYEE_STATUS_LABELS[emp.status] || emp.status}
                            />
                            <div className="mt-0.5 text-[10px] text-slate-400">
                              {EMPLOYMENT_TYPE_LABELS[emp.employment_type] || emp.employment_type}
                            </div>
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-mono text-slate-700">{emp.phone || '-'}</div>
                            {emp.work_email && (
                              <div className="max-w-[180px] truncate text-[11px] text-slate-400">
                                {emp.work_email}
                              </div>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] tabular-nums text-slate-500">
                            {formatDateShort(emp.join_date)}
                          </td>
                          {showSensitiveColumns && (
                            <td className="whitespace-nowrap px-3 py-3 text-right font-mono font-semibold tabular-nums text-slate-800">
                              {!emp.salary_redacted &&
                              emp.base_salary_monthly !== undefined &&
                              emp.base_salary_monthly !== null
                                ? formatMoney(emp.base_salary_monthly, emp.currency || 'CNY')
                                : '已脱敏'}
                            </td>
                          )}
                          {showSensitiveColumns && (
                            <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-slate-600">
                              {emp.salary_redacted ? '已脱敏' : maskBankAccount(emp.bank_account_no)}
                            </td>
                          )}
                          <td
                            className="whitespace-nowrap px-4 py-3 text-right"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => setSelectedEmpId(emp.id)}
                              className="inline-flex h-7 items-center rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-[#2F567E] hover:bg-slate-50"
                            >
                              档案详情
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Mobile Cards */}
              <div className="space-y-2.5 md:hidden">
                {employees.map((emp) => (
                  <div
                    key={emp.id}
                    onClick={() => setSelectedEmpId(emp.id)}
                    className="rounded-xl border border-slate-200/80 bg-white p-3.5 text-xs shadow-2xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono font-semibold text-[#2F567E]">
                          {emp.employee_no}
                        </div>
                        <div className="mt-0.5 text-sm font-semibold text-slate-900">
                          {emp.full_name}
                        </div>
                      </div>
                      <DocumentStatusBadge
                        businessStatus={emp.status}
                        customLabel={EMPLOYEE_STATUS_LABELS[emp.status] || emp.status}
                      />
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-slate-500">
                      <span>
                        {emp.department_name || '未分配部门'} · {emp.designation_name || '-'}
                      </span>
                      <span className="font-mono">{emp.phone || '-'}</span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )
        ) : activeTab === 'leaves' ? (
          <div className="space-y-3.5">
            {/* Current User Leave Quota Strip */}
            {myBalances.length > 0 && (
              <section className="rounded-xl border border-slate-200/80 bg-white p-4">
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                    <CalendarDays className="h-4 w-4 text-[#2F567E]" />
                    我的 {new Date().getFullYear()} 年度可用假期额度
                  </div>
                  <Link
                    href="/tasks?tab=erpApprovals"
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#2F567E] hover:underline"
                  >
                    前往「任务与审批」处理待办
                    <ExternalLink className="h-3 w-3" />
                  </Link>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                  {myBalances.map((b) => (
                    <div
                      key={b.leave_type_id}
                      className="rounded-lg border border-slate-200/70 bg-slate-50/70 p-2.5 text-xs"
                    >
                      <div className="font-medium text-slate-700">{b.leave_type_name}</div>
                      <div className="mt-1 font-mono text-base font-bold tabular-nums text-[#2F567E]">
                        {b.remaining_days.toFixed(1)} 天
                      </div>
                      <div className="text-[10px] text-slate-400 tabular-nums">
                        总额 {b.annual_quota_days} · 已休 {b.used_days} · 审批中 {b.pending_days}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {leaves.length === 0 ? (
              <OpsEmptyState
                title="暂无请假申请记录"
                description="发起请假时自动校验年度剩余额度与重叠日期，提交后进入 /tasks 统一审批中心。"
                action={
                  !readOnly ? (
                    <button
                      type="button"
                      onClick={() => setLeaveModalOpen(true)}
                      className={OPS_PRIMARY_BTN}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      发起请假申请
                    </button>
                  ) : undefined
                }
              />
            ) : (
              <div className="space-y-2">
                {leaves.map((lv) => (
                  <div
                    key={lv.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-white px-4 py-3 text-xs shadow-2xs"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-[#2F567E]">
                          {lv.application_no}
                        </span>
                        <DocumentStatusBadge
                          businessStatus={lv.status}
                          customLabel={LEAVE_STATUS_LABELS[lv.status] || lv.status}
                        />
                        <span className="font-semibold text-slate-900">
                          {lv.employee_name || `#${lv.employee_id}`}
                        </span>
                        {lv.department_name && (
                          <span className="text-slate-400">({lv.department_name})</span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-slate-600">
                        <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-medium text-indigo-700">
                          {lv.leave_type_name || '请假'}
                        </span>
                        <span className="font-mono tabular-nums">
                          {formatDateShort(lv.start_date)} ~ {formatDateShort(lv.end_date)}
                        </span>
                        <span className="font-mono font-bold tabular-nums text-slate-900">
                          共 {lv.days} 天
                        </span>
                      </div>
                      {lv.reason && <p className="text-slate-500">事由：{lv.reason}</p>}
                      {lv.decision_comment && (
                        <p className="text-[11px] text-slate-400">审批意见：{lv.decision_comment}</p>
                      )}
                    </div>

                    {!readOnly && (
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        {lv.status === 'draft' && (
                          <button
                            type="button"
                            disabled={busyLeaveId === lv.id}
                            onClick={() => void handleSubmitLeave(lv)}
                            className={OPS_PRIMARY_BTN}
                          >
                            <Send className="h-3.5 w-3.5" />
                            提交审批
                          </button>
                        )}
                        {lv.status === 'pending_approval' && canApproveLeave && (
                          <>
                            <button
                              type="button"
                              disabled={busyLeaveId === lv.id}
                              onClick={() => void handleDecideLeave(lv, 'approve')}
                              className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              批准
                            </button>
                            <button
                              type="button"
                              disabled={busyLeaveId === lv.id}
                              onClick={() => void handleDecideLeave(lv, 'reject')}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              驳回
                            </button>
                          </>
                        )}
                        {canDelete && (lv.status === 'draft' || lv.status === 'rejected') && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteLeave(lv)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : activeTab === 'attendance' ? (
          <div className="space-y-4">
            {/* Daily Check-In / Check-Out Action Panel */}
            {!readOnly && (
              <section className="rounded-xl border border-[#2F567E]/20 bg-white p-4 shadow-2xs">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      日常考勤打卡（{formatDateShort(new Date().toISOString())}）
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {myEmployee
                        ? `当前打卡档案：${myEmployee.full_name} (${myEmployee.employee_no}) · 签退自动核算当日工时`
                        : '如尚未建立个人员工档案，管理员可点击「一键从系统账号同步建档」'}
                    </p>
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                    <select
                      aria-label="出勤模式"
                      value={checkStatusOverride}
                      onChange={(e) => setCheckStatusOverride(e.target.value as '' | 'remote')}
                      className={`${OPS_SELECT_CLASS} sm:w-32`}
                    >
                      <option value="">标准现场考勤</option>
                      <option value="remote">远程 / 外勤办公</option>
                    </select>
                    <input
                      type="text"
                      value={checkNote}
                      onChange={(e) => setCheckNote(e.target.value)}
                      placeholder="打卡备注（如：拜访客户 / 居家办公）"
                      className={`${OPS_INPUT_CLASS} sm:w-52`}
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={checkingAction !== null}
                        onClick={() => void handleCheckInOut('in')}
                        className={OPS_PRIMARY_BTN}
                      >
                        {checkingAction === 'in' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <LogIn className="h-3.5 w-3.5" />
                        )}
                        上班打卡
                      </button>
                      <button
                        type="button"
                        disabled={checkingAction !== null}
                        onClick={() => void handleCheckInOut('out')}
                        className={OPS_SECONDARY_BTN}
                      >
                        {checkingAction === 'out' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <LogOut className="h-3.5 w-3.5" />
                        )}
                        下班签退
                      </button>
                    </div>
                  </div>
                </div>
              </section>
            )}

            {/* Monthly Attendance Statistics Matrix */}
            <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                  <CalendarCheck2 className="h-4 w-4 text-[#2F567E]" />
                  <span>{monthlySummary?.month || attendanceMonth} 月度考勤统计矩阵</span>
                </div>
                <span className="text-[11px] text-slate-500">
                  请假审批通过后自动同步为「请假」考勤记录
                </span>
              </div>
              {!monthlySummary || monthlySummary.items.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  所选月份暂无考勤汇总数据
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/40 text-[11px] font-semibold text-slate-500">
                        <th className="px-4 py-2.5">员工</th>
                        <th className="px-3 py-2.5">部门</th>
                        <th className="px-2.5 py-2.5 text-right">正常</th>
                        <th className="px-2.5 py-2.5 text-right">迟到</th>
                        <th className="px-2.5 py-2.5 text-right">早退</th>
                        <th className="px-2.5 py-2.5 text-right">请假</th>
                        <th className="px-2.5 py-2.5 text-right">外勤/远程</th>
                        <th className="px-2.5 py-2.5 text-right">缺勤</th>
                        <th className="px-3 py-2.5 text-right">合计出勤</th>
                        <th className="px-4 py-2.5 text-right">累计工时</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {monthlySummary.items.map((row) => (
                        <tr key={row.employee_id} className="hover:bg-slate-50/60">
                          <td className="px-4 py-2.5">
                            <span className="font-semibold text-slate-900">{row.employee_name}</span>
                            <span className="ml-1.5 font-mono text-[11px] text-slate-400">
                              {row.employee_no}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-slate-600">{row.department_name || '-'}</td>
                          <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                            {row.present_days}
                          </td>
                          <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-amber-700">
                            {row.late_days}
                          </td>
                          <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-amber-700">
                            {row.early_leave_days}
                          </td>
                          <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-indigo-700">
                            {row.leave_days}
                          </td>
                          <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-sky-700">
                            {row.remote_days}
                          </td>
                          <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-rose-700">
                            {row.absent_days}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-bold tabular-nums text-slate-900">
                            {row.attendance_days} 天
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-[#2F567E]">
                            {row.total_work_hours.toFixed(1)}h
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Daily Attendance Logs */}
            <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
              <div className="border-b border-slate-100 bg-slate-50/70 px-4 py-2.5 text-xs font-semibold text-slate-800">
                每日打卡明细 ({attendanceRows.length})
              </div>
              {attendanceRows.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">本月暂无打卡流水</div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {attendanceRows.slice(0, 60).map((att) => (
                    <div
                      key={att.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold tabular-nums text-slate-700">
                          {formatDateShort(att.work_date)}
                        </span>
                        <span className="font-medium text-slate-900">
                          {att.employee_name || `#${att.employee_id}`}
                        </span>
                        <DocumentStatusBadge
                          businessStatus={
                            att.status === 'present' || att.status === 'remote'
                              ? 'completed'
                              : att.status === 'leave'
                                ? 'open'
                                : 'on_hold'
                          }
                          customLabel={ATTENDANCE_STATUS_LABELS[att.status] || att.status}
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] tabular-nums text-slate-500">
                        <span>签到：{formatDateTimeShort(att.check_in_at)}</span>
                        <span>签退：{formatDateTimeShort(att.check_out_at)}</span>
                        <span className="font-semibold text-slate-800">
                          {att.work_hours.toFixed(2)}h
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        ) : (
          /* TAB 4: Designations & Leave Types Configuration */
          <div className="grid gap-4 lg:grid-cols-2">
            {/* Designations */}
            <section className="rounded-xl border border-slate-200/80 bg-white p-4">
              <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                  <Award className="h-4 w-4 text-[#2F567E]" />
                  岗位职级维护 ({designations.length})
                </div>
                {canCreate && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingDesig(null)
                      setDesigModalOpen(true)
                    }}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 px-2 text-xs font-medium text-[#2F567E] hover:bg-slate-50"
                  >
                    <Plus className="h-3 w-3" />
                    新增
                  </button>
                )}
              </div>
              <div className="divide-y divide-slate-100">
                {designations.map((d) => (
                  <div key={d.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600">
                          {d.code}
                        </span>
                        <span className="font-semibold text-slate-900">{d.name}</span>
                        <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                          L{d.level}
                        </span>
                      </div>
                      {d.description && (
                        <p className="mt-0.5 truncate text-[11px] text-slate-400">{d.description}</p>
                      )}
                    </div>
                    {(canWrite || canDelete) && !readOnly && (
                      <div className="flex shrink-0 items-center gap-1">
                        {canWrite && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingDesig(d)
                              setDesigModalOpen(true)
                            }}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-[#2F567E]"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteDesignation(d)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>

            {/* Leave Types */}
            <section className="rounded-xl border border-slate-200/80 bg-white p-4">
              <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                  <CalendarDays className="h-4 w-4 text-[#2F567E]" />
                  假期类型与年度额度 ({leaveTypes.length})
                </div>
                {canCreate && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingLeaveType(null)
                      setLeaveTypeModalOpen(true)
                    }}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 px-2 text-xs font-medium text-[#2F567E] hover:bg-slate-50"
                  >
                    <Plus className="h-3 w-3" />
                    新增
                  </button>
                )}
              </div>
              <div className="divide-y divide-slate-100">
                {leaveTypes.map((lt) => (
                  <div key={lt.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-slate-900">{lt.name}</span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                          {lt.annual_quota_days} 天/年
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            lt.is_paid
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {lt.is_paid ? '带薪' : '无薪'}
                        </span>
                      </div>
                      {lt.description && (
                        <p className="mt-0.5 truncate text-[11px] text-slate-400">
                          {lt.description}
                        </p>
                      )}
                    </div>
                    {(canWrite || canDelete) && !readOnly && (
                      <div className="flex shrink-0 items-center gap-1">
                        {canWrite && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingLeaveType(lt)
                              setLeaveTypeModalOpen(true)
                            }}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-[#2F567E]"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteLeaveType(lt)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </div>

      {/* Drawer & Modals */}
      <EmployeeDetailDrawer
        employee={selectedEmp}
        open={Boolean(selectedEmp)}
        onClose={() => setSelectedEmpId(null)}
        canWrite={canWrite}
        canDelete={canDelete}
        canViewSensitive={canViewSensitiveHr}
        readOnly={readOnly}
        onEdit={(emp) => {
          setEditingEmp(emp)
          setEmpModalOpen(true)
        }}
        onDelete={(emp) => void handleDeleteEmployee(emp)}
      />

      <EmployeeFormModal
        open={empModalOpen}
        onClose={() => setEmpModalOpen(false)}
        initial={editingEmp}
        canViewSensitive={canViewSensitiveHr}
        users={users}
        departments={departments}
        designations={designations}
        employees={employees}
        onSubmit={handleSaveEmployee}
      />

      <LeaveFormModal
        open={leaveModalOpen}
        onClose={() => setLeaveModalOpen(false)}
        employees={employees}
        leaveTypes={leaveTypes}
        defaultEmployeeId={myEmployee?.id}
        canSelectOtherEmployee={canViewSensitiveHr}
        onSubmit={handleCreateLeave}
      />

      <DesignationFormModal
        open={desigModalOpen}
        onClose={() => setDesigModalOpen(false)}
        initial={editingDesig}
        onSubmit={handleSaveDesignation}
      />

      <LeaveTypeFormModal
        open={leaveTypeModalOpen}
        onClose={() => setLeaveTypeModalOpen(false)}
        initial={editingLeaveType}
        onSubmit={handleSaveLeaveType}
      />
    </ErpModuleShell>
  )
}

export default function HrPage() {
  return (
    <Suspense fallback={<OpsLoadingState label="正在初始化人事与假勤模块..." />}>
      <HrPageInner />
    </Suspense>
  )
}
