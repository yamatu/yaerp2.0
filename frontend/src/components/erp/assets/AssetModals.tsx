'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Calculator, CheckCircle2, ExternalLink, Loader2 } from 'lucide-react'
import { CustomFieldsSection } from '@/components/platform'
import { formatUserDisplayName } from '@/lib/formatUserName'
import type {
  ErpAsset,
  ErpAssetCategory,
  ErpAssetCategoryInput,
  ErpAssetInput,
  ErpAssetMaintenance,
  ErpAssetMaintenanceInput,
  ErpAssetMaintenanceStatus,
  ErpAssetMaintenanceType,
  ErpAssetMovementInput,
  ErpAssetMovementType,
  ErpAssetRunDepreciationResult,
  ErpAssetStatus,
  ErpDepreciationMethod,
  OpsDepartmentOption,
  OpsSupplierOption,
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
  currentMonthISO,
  formatMoney,
  todayISO,
} from '../projects/OpsSharedUi'

export const DEPR_METHOD_LABELS: Record<ErpDepreciationMethod, string> = {
  straight_line: '年限平均法（直线法）',
  double_declining: '双倍余额递减法',
  wdv: '余额递减法（净值法）',
  none: '不计提折旧',
}

export const ASSET_STATUS_LABELS: Record<ErpAssetStatus, string> = {
  draft: '草稿（未激活）',
  active: '在用折旧中',
  in_maintenance: '维修保养中',
  fully_depreciated: '已提足折旧',
  disposed: '已处置出售',
  scrapped: '已报废',
}

export const MOVEMENT_TYPE_LABELS: Record<ErpAssetMovementType, string> = {
  checkout: '资产领用',
  transfer: '跨部门 / 库位调拨',
  return: '归还入库',
}

export const ASSET_MAINT_TYPE_LABELS: Record<ErpAssetMaintenanceType, string> = {
  preventive: '预防性保养',
  repair: '故障维修',
  calibration: '计量校准',
  inspection: '定期巡检',
}

export const ASSET_MAINT_STATUS_LABELS: Record<ErpAssetMaintenanceStatus, string> = {
  scheduled: '已计划',
  in_progress: '维保中',
  completed: '已完成',
  cancelled: '已取消',
}

export const SCHEDULE_STATUS_LABELS: Record<string, string> = {
  scheduled: '待计提',
  posted: '已过账入总账',
  skipped: '已跳过',
}

/* -------------------------------------------------------------------------- */
/* 1. Asset Create / Edit Modal                                               */
/* -------------------------------------------------------------------------- */

export function AssetFormModal({
  open,
  onClose,
  initial,
  categories,
  users,
  departments,
  suppliers,
  onSubmit,
}: {
  open: boolean
  onClose: () => void
  initial?: ErpAsset | null
  categories: ErpAssetCategory[]
  users: OpsUserOption[]
  departments: OpsDepartmentOption[]
  suppliers: OpsSupplierOption[]
  onSubmit: (payload: ErpAssetInput) => Promise<void>
}) {
  const [name, setName] = useState('')
  const [assetNo, setAssetNo] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [purchaseDate, setPurchaseDate] = useState(todayISO())
  const [availableDate, setAvailableDate] = useState(todayISO())
  const [purchaseAmount, setPurchaseAmount] = useState('')
  const [salvageValue, setSalvageValue] = useState('')
  const [openingAccumDepr, setOpeningAccumDepr] = useState('0')
  const [deprMethod, setDeprMethod] = useState<ErpDepreciationMethod>('straight_line')
  const [usefulLifeMonths, setUsefulLifeMonths] = useState('36')
  const [location, setLocation] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [custodianUserId, setCustodianUserId] = useState('')
  const [supplierId, setSupplierId] = useState('')
  const [serialNo, setSerialNo] = useState('')
  const [notes, setNotes] = useState('')
  const [customFields, setCustomFields] = useState<Record<string, unknown>>({})
  const [submitting, setSubmitting] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!open) return
    setErr('')
    if (initial) {
      setName(initial.name || '')
      setAssetNo(initial.asset_no || '')
      setCategoryId(String(initial.category_id))
      setPurchaseDate(initial.purchase_date || todayISO())
      setAvailableDate(initial.available_date || todayISO())
      setPurchaseAmount(String(initial.purchase_amount ?? ''))
      setSalvageValue(String(initial.salvage_value ?? ''))
      setOpeningAccumDepr(String(initial.opening_accum_depr ?? 0))
      setDeprMethod(initial.depreciation_method || 'straight_line')
      setUsefulLifeMonths(String(initial.useful_life_months ?? 36))
      setLocation(initial.location || '')
      setDepartmentId(initial.department_id ? String(initial.department_id) : '')
      setCustodianUserId(initial.custodian_user_id ? String(initial.custodian_user_id) : '')
      setSupplierId(initial.supplier_id ? String(initial.supplier_id) : '')
      setSerialNo(initial.serial_no || '')
      setNotes(initial.notes || '')
      setCustomFields(initial.custom_fields || {})
    } else {
      const defCat = categories.find((c) => c.enabled) || categories[0]
      setName('')
      setAssetNo('')
      setCategoryId(defCat ? String(defCat.id) : '')
      setPurchaseDate(todayISO())
      setAvailableDate(todayISO())
      setPurchaseAmount('')
      setSalvageValue('')
      setOpeningAccumDepr('0')
      setDeprMethod(defCat?.depreciation_method || 'straight_line')
      setUsefulLifeMonths(String(defCat?.useful_life_months ?? 36))
      setLocation('')
      setDepartmentId('')
      setCustodianUserId('')
      setSupplierId('')
      setSerialNo('')
      setNotes('')
      setCustomFields({})
    }
  }, [categories, initial, open])

  const handleCategoryChange = (val: string) => {
    setCategoryId(val)
    const found = categories.find((c) => String(c.id) === val)
    if (found) {
      setDeprMethod(found.depreciation_method)
      setUsefulLifeMonths(String(found.useful_life_months))
      const amt = Number(purchaseAmount)
      if (Number.isFinite(amt) && amt > 0) {
        setSalvageValue(((amt * found.salvage_rate_pct) / 100).toFixed(2))
      }
    }
  }

  const handleAmountChange = (val: string) => {
    setPurchaseAmount(val)
    const amt = Number(val)
    const found = categories.find((c) => String(c.id) === categoryId)
    if (found && Number.isFinite(amt) && amt > 0 && !initial) {
      setSalvageValue(((amt * found.salvage_rate_pct) / 100).toFixed(2))
    }
  }

  const handleSave = async () => {
    if (!name.trim()) {
      setErr('请填写固定资产名称')
      return
    }
    if (!categoryId) {
      setErr('请选择资产分类')
      return
    }
    const amt = Number(purchaseAmount)
    if (!Number.isFinite(amt) || amt <= 0) {
      setErr('请填写大于 0 的购置原值')
      return
    }
    setSubmitting(true)
    setErr('')
    try {
      await onSubmit({
        asset_no: assetNo.trim() || undefined,
        name: name.trim(),
        category_id: Number(categoryId),
        purchase_date: purchaseDate,
        available_date: availableDate,
        purchase_amount: amt,
        salvage_value: salvageValue !== '' ? Math.max(0, Number(salvageValue) || 0) : null,
        opening_accum_depr: Math.max(0, Number(openingAccumDepr) || 0),
        depreciation_method: deprMethod,
        useful_life_months: Math.max(0, Number(usefulLifeMonths) || 0),
        location: location.trim(),
        department_id: departmentId ? Number(departmentId) : null,
        custodian_user_id: custodianUserId ? Number(custodianUserId) : null,
        supplier_id: supplierId ? Number(supplierId) : null,
        serial_no: serialNo.trim(),
        notes: notes.trim(),
        custom_fields: customFields,
      })
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : '保存固定资产失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <OpsModal
      open={open}
      onClose={onClose}
      title={initial ? `编辑固定资产 · ${initial.asset_no}` : '新建固定资产台账'}
      subtitle="保存为草稿后，点击「激活并生成折旧计划」即可自动演算全周期月度折旧表"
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
            {initial ? '保存修改' : '保存资产草稿'}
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
          <OpsField label="资产名称" required>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="如：MacBook Pro 16 寸研发工作站"
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="资产编号" hint="留空由系统自动生成">
            <input
              type="text"
              value={assetNo}
              onChange={(e) => setAssetNo(e.target.value)}
              placeholder="AST-2026-0001"
              className={`${OPS_INPUT_CLASS} font-mono`}
            />
          </OpsField>
          <OpsField label="资产分类" required>
            <select
              value={categoryId}
              onChange={(e) => handleCategoryChange(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">请选择资产分类</option>
              {categories
                .filter((c) => c.enabled)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.useful_life_months}个月 / 残值{c.salvage_rate_pct}%)
                  </option>
                ))}
            </select>
          </OpsField>
          <OpsField label="设备序列号 / 车牌号">
            <input
              type="text"
              value={serialNo}
              onChange={(e) => setSerialNo(e.target.value)}
              className={`${OPS_INPUT_CLASS} font-mono`}
            />
          </OpsField>
          <OpsField label="购置日期" required>
            <input
              type="date"
              value={purchaseDate}
              onChange={(e) => setPurchaseDate(e.target.value)}
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="启用起算折旧日期" required>
            <input
              type="date"
              value={availableDate}
              onChange={(e) => setAvailableDate(e.target.value)}
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="购置原值 (CNY)" required>
            <input
              type="number"
              min={0.01}
              step="0.01"
              value={purchaseAmount}
              onChange={(e) => handleAmountChange(e.target.value)}
              placeholder="18999.00"
              className={`${OPS_INPUT_CLASS} tabular-nums`}
            />
          </OpsField>
          <OpsField label="预计净残值 (CNY)" hint="默认按分类残值率测算">
            <input
              type="number"
              min={0}
              step="0.01"
              value={salvageValue}
              onChange={(e) => setSalvageValue(e.target.value)}
              className={`${OPS_INPUT_CLASS} tabular-nums`}
            />
          </OpsField>
          <OpsField label="期初已提累计折旧" hint="已有旧资产迁入时填写">
            <input
              type="number"
              min={0}
              step="0.01"
              value={openingAccumDepr}
              onChange={(e) => setOpeningAccumDepr(e.target.value)}
              className={`${OPS_INPUT_CLASS} tabular-nums`}
            />
          </OpsField>
          <OpsField label="折旧方法">
            <select
              value={deprMethod}
              onChange={(e) => setDeprMethod(e.target.value as ErpDepreciationMethod)}
              className={OPS_SELECT_CLASS}
            >
              {Object.entries(DEPR_METHOD_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="折旧总期数 (月)">
            <input
              type="number"
              min={0}
              max={600}
              value={usefulLifeMonths}
              onChange={(e) => setUsefulLifeMonths(e.target.value)}
              className={`${OPS_INPUT_CLASS} tabular-nums`}
            />
          </OpsField>
          <OpsField label="存放地点 / 库位">
            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="如：深圳总部 3F 研发区"
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="使用部门">
            <select
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">暂未指定部门</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="当前保管人">
            <select
              value={custodianUserId}
              onChange={(e) => setCustodianUserId(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">未领用（闲置在库）</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {formatUserDisplayName(u.username)}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="采购供应商" className="sm:col-span-2">
            <select
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">不关联供应商</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="备注" className="sm:col-span-2">
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="购置发票号、配置规格与维保信息..."
              className={OPS_TEXTAREA_CLASS}
            />
          </OpsField>
        </div>
        <CustomFieldsSection doctype="asset" value={customFields} onChange={setCustomFields} />
      </div>
    </OpsModal>
  )
}

/* -------------------------------------------------------------------------- */
/* 2. Run Monthly Depreciation Modal (Single TX -> GL Journal Entry)          */
/* -------------------------------------------------------------------------- */

export function RunMonthlyDepreciationModal({
  open,
  onClose,
  defaultPeriod,
  onRun,
}: {
  open: boolean
  onClose: () => void
  defaultPeriod: string
  onRun: (period: string) => Promise<ErpAssetRunDepreciationResult>
}) {
  const [period, setPeriod] = useState(defaultPeriod || currentMonthISO())
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<ErpAssetRunDepreciationResult | null>(null)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!open) return
    setPeriod(defaultPeriod || currentMonthISO())
    setResult(null)
    setErr('')
  }, [defaultPeriod, open])

  const handleRun = async () => {
    setRunning(true)
    setErr('')
    try {
      const data = await onRun(period)
      setResult(data)
    } catch (e) {
      setErr(e instanceof Error ? e.message : '计提月度折旧失败')
    } finally {
      setRunning(false)
    }
  }

  return (
    <OpsModal
      open={open}
      onClose={onClose}
      title="一键计提本月折旧（生成总账凭证）"
      subtitle="在单个数据库事务内批量过账所有到期折旧计划行（借：折旧费用 / 贷：累计折旧），同步更新资产账面净值"
      footer={
        <>
          <button type="button" onClick={onClose} className={OPS_SECONDARY_BTN}>
            {result ? '完成关闭' : '取消'}
          </button>
          {!result && (
            <button
              type="button"
              disabled={running || !period}
              onClick={() => void handleRun()}
              className={OPS_PRIMARY_BTN}
            >
              {running ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Calculator className="h-3.5 w-3.5" />
              )}
              立即计提并生成总账凭证
            </button>
          )}
        </>
      }
    >
      <div className="space-y-3.5">
        {err && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {err}
          </div>
        )}

        <OpsField label="计提会计期间 (YYYY-MM)" required>
          <input
            type="month"
            value={period}
            disabled={running || Boolean(result)}
            onChange={(e) => setPeriod(e.target.value)}
            className={`${OPS_INPUT_CLASS} font-mono`}
          />
        </OpsField>

        {!result ? (
          <div className="rounded-xl border border-sky-200/80 bg-sky-50/70 p-3 text-xs leading-5 text-[#224264]">
            系统将扫描会计期间 <strong className="font-mono">{period}</strong> 内所有状态为「待计提」的折旧计划行：
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              <li>若已开启财务模块，将自动生成借贷平衡总账记账凭证（借：折旧费科目，贷：1602 累计折旧）</li>
              <li>回写每项固定资产累计折旧与账面净值，提足折旧时自动切换为「已提足折旧」</li>
              <li>幂等防重：已过账的计划行不会被重复计提</li>
            </ul>
          </div>
        ) : (
          <div className="space-y-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs text-emerald-900">
            <div className="flex items-center gap-2 text-sm font-semibold text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              期间 {result.period} 月度折旧计提完成
            </div>
            <div className="grid grid-cols-2 gap-2 rounded-lg bg-white p-3 ring-1 ring-emerald-200/70">
              <div>
                <div className="text-[11px] text-slate-400">本次计提资产项数</div>
                <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-slate-900">
                  {result.processed_count} 项
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">本次折旧总额</div>
                <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-emerald-700">
                  {formatMoney(result.total_depr_amount, 'CNY')}
                </div>
              </div>
            </div>
            {result.journal_entry_id && (
              <div className="flex items-center justify-between rounded-lg bg-white px-3 py-2 ring-1 ring-emerald-200/70">
                <span>已自动生成总账记账凭证 #{result.journal_entry_id}</span>
                <Link
                  href={`/erp/finance?tab=journals&id=${result.journal_entry_id}`}
                  onClick={onClose}
                  className="inline-flex items-center gap-1 font-semibold text-[#2F567E] hover:underline"
                >
                  查看凭证
                  <ExternalLink className="h-3 w-3" />
                </Link>
              </div>
            )}
          </div>
        )}
      </div>
    </OpsModal>
  )
}

/* -------------------------------------------------------------------------- */
/* 3. Asset Movement Modal (Checkout / Transfer / Return)                     */
/* -------------------------------------------------------------------------- */

export function AssetMovementModal({
  open,
  onClose,
  assets,
  defaultAssetId,
  users,
  departments,
  onSubmit,
}: {
  open: boolean
  onClose: () => void
  assets: ErpAsset[]
  defaultAssetId?: number
  users: OpsUserOption[]
  departments: OpsDepartmentOption[]
  onSubmit: (payload: ErpAssetMovementInput) => Promise<void>
}) {
  const [assetId, setAssetId] = useState('')
  const [movementType, setMovementType] = useState<ErpAssetMovementType>('checkout')
  const [movementDate, setMovementDate] = useState(todayISO())
  const [toLocation, setToLocation] = useState('')
  const [toDepartmentId, setToDepartmentId] = useState('')
  const [toCustodianId, setToCustodianId] = useState('')
  const [notes, setNotes] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!open) return
    setErr('')
    setAssetId(defaultAssetId ? String(defaultAssetId) : assets[0] ? String(assets[0].id) : '')
    setMovementType('checkout')
    setMovementDate(todayISO())
    setToLocation('')
    setToDepartmentId('')
    setToCustodianId('')
    setNotes('')
  }, [assets, defaultAssetId, open])

  const handleSave = async () => {
    if (!assetId) {
      setErr('请选择流转固定资产')
      return
    }
    setSubmitting(true)
    setErr('')
    try {
      await onSubmit({
        asset_id: Number(assetId),
        movement_type: movementType,
        movement_date: movementDate,
        to_location: toLocation.trim(),
        to_department_id: toDepartmentId ? Number(toDepartmentId) : null,
        to_custodian_id: movementType === 'return' ? null : toCustodianId ? Number(toCustodianId) : null,
        notes: notes.trim(),
      })
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : '登记资产流转失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <OpsModal
      open={open}
      onClose={onClose}
      title="登记资产领用 / 调拨 / 归还"
      subtitle="提交后将自动更新资产的当前保管人、所属部门与存放地点，并留存交接轨迹"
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
            确认登记流转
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
          <OpsField label="固定资产" required className="sm:col-span-2">
            <select
              value={assetId}
              onChange={(e) => setAssetId(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">请选择资产</option>
              {assets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.asset_no} · {a.name}
                  {a.custodian_name ? ` (当前保管: ${formatUserDisplayName(a.custodian_name)})` : ''}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="流转类型" required>
            <select
              value={movementType}
              onChange={(e) => setMovementType(e.target.value as ErpAssetMovementType)}
              className={OPS_SELECT_CLASS}
            >
              {Object.entries(MOVEMENT_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="流转日期" required>
            <input
              type="date"
              value={movementDate}
              onChange={(e) => setMovementDate(e.target.value)}
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          {movementType !== 'return' && (
            <OpsField label="接收保管人">
              <select
                value={toCustodianId}
                onChange={(e) => setToCustodianId(e.target.value)}
                className={OPS_SELECT_CLASS}
              >
                <option value="">请选择新保管人</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {formatUserDisplayName(u.username)}
                  </option>
                ))}
              </select>
            </OpsField>
          )}
          <OpsField label="目标部门">
            <select
              value={toDepartmentId}
              onChange={(e) => setToDepartmentId(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">不变更 / 归还总仓</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="新存放地点 / 库位" className="sm:col-span-2">
            <input
              type="text"
              value={toLocation}
              onChange={(e) => setToLocation(e.target.value)}
              placeholder="如：2F 外贸业务部工位 / 行政资产库"
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="交接说明" className="sm:col-span-2">
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="配件清点、外观完好确认备注..."
              className={OPS_TEXTAREA_CLASS}
            />
          </OpsField>
        </div>
      </div>
    </OpsModal>
  )
}

/* -------------------------------------------------------------------------- */
/* 4. Asset Maintenance Modal                                                 */
/* -------------------------------------------------------------------------- */

export function AssetMaintenanceModal({
  open,
  onClose,
  initial,
  assets,
  defaultAssetId,
  users,
  onSubmit,
}: {
  open: boolean
  onClose: () => void
  initial?: ErpAssetMaintenance | null
  assets: ErpAsset[]
  defaultAssetId?: number
  users: OpsUserOption[]
  onSubmit: (payload: ErpAssetMaintenanceInput) => Promise<void>
}) {
  const [assetId, setAssetId] = useState('')
  const [maintType, setMaintType] = useState<ErpAssetMaintenanceType>('preventive')
  const [title, setTitle] = useState('')
  const [scheduledDate, setScheduledDate] = useState(todayISO())
  const [completedDate, setCompletedDate] = useState('')
  const [costAmount, setCostAmount] = useState('0')
  const [vendorName, setVendorName] = useState('')
  const [assigneeId, setAssigneeId] = useState('')
  const [status, setStatus] = useState<ErpAssetMaintenanceStatus>('scheduled')
  const [notes, setNotes] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!open) return
    setErr('')
    if (initial) {
      setAssetId(String(initial.asset_id))
      setMaintType(initial.maintenance_type)
      setTitle(initial.title)
      setScheduledDate(initial.scheduled_date || '')
      setCompletedDate(initial.completed_date || '')
      setCostAmount(String(initial.cost_amount ?? 0))
      setVendorName(initial.vendor_name || '')
      setAssigneeId(initial.assignee_id ? String(initial.assignee_id) : '')
      setStatus(initial.status)
      setNotes(initial.notes || '')
    } else {
      setAssetId(defaultAssetId ? String(defaultAssetId) : assets[0] ? String(assets[0].id) : '')
      setMaintType('preventive')
      setTitle('')
      setScheduledDate(todayISO())
      setCompletedDate('')
      setCostAmount('0')
      setVendorName('')
      setAssigneeId('')
      setStatus('scheduled')
      setNotes('')
    }
  }, [assets, defaultAssetId, initial, open])

  const handleSave = async () => {
    if (!assetId || !title.trim()) {
      setErr('请选择固定资产并填写维保事项')
      return
    }
    setSubmitting(true)
    setErr('')
    try {
      await onSubmit({
        asset_id: Number(assetId),
        maintenance_type: maintType,
        title: title.trim(),
        scheduled_date: scheduledDate,
        completed_date: completedDate,
        cost_amount: Math.max(0, Number(costAmount) || 0),
        currency: 'CNY',
        vendor_name: vendorName.trim(),
        assignee_id: assigneeId ? Number(assigneeId) : null,
        status,
        notes: notes.trim(),
      })
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : '保存资产维保记录失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <OpsModal
      open={open}
      onClose={onClose}
      title={initial ? '编辑资产维修保养记录' : '登记资产维修与保养'}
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
            保存记录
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
          <OpsField label="关联固定资产" required className="sm:col-span-2">
            <select
              value={assetId}
              onChange={(e) => setAssetId(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">请选择资产</option>
              {assets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.asset_no} · {a.name}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="维保事项" required className="sm:col-span-2">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="如：年度精密仪器校准 / 更换主板电池"
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="维保类型">
            <select
              value={maintType}
              onChange={(e) => setMaintType(e.target.value as ErpAssetMaintenanceType)}
              className={OPS_SELECT_CLASS}
            >
              {Object.entries(ASSET_MAINT_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="当前状态">
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as ErpAssetMaintenanceStatus)}
              className={OPS_SELECT_CLASS}
            >
              {Object.entries(ASSET_MAINT_STATUS_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="计划日期">
            <input
              type="date"
              value={scheduledDate}
              onChange={(e) => setScheduledDate(e.target.value)}
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="完成日期">
            <input
              type="date"
              value={completedDate}
              onChange={(e) => setCompletedDate(e.target.value)}
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="维保费用 (CNY)">
            <input
              type="number"
              min={0}
              step="0.01"
              value={costAmount}
              onChange={(e) => setCostAmount(e.target.value)}
              className={`${OPS_INPUT_CLASS} tabular-nums`}
            />
          </OpsField>
          <OpsField label="服务商 / 维修单位">
            <input
              type="text"
              value={vendorName}
              onChange={(e) => setVendorName(e.target.value)}
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="内部跟进人" className="sm:col-span-2">
            <select
              value={assigneeId}
              onChange={(e) => setAssigneeId(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">待指定</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {formatUserDisplayName(u.username)}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="维保说明" className="sm:col-span-2">
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className={OPS_TEXTAREA_CLASS}
            />
          </OpsField>
        </div>
      </div>
    </OpsModal>
  )
}

/* -------------------------------------------------------------------------- */
/* 5. Asset Category Config Modal                                             */
/* -------------------------------------------------------------------------- */

export function AssetCategoryModal({
  open,
  onClose,
  initial,
  onSubmit,
}: {
  open: boolean
  onClose: () => void
  initial?: ErpAssetCategory | null
  onSubmit: (payload: ErpAssetCategoryInput) => Promise<void>
}) {
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [method, setMethod] = useState<ErpDepreciationMethod>('straight_line')
  const [lifeMonths, setLifeMonths] = useState('36')
  const [salvagePct, setSalvagePct] = useState('5')
  const [assetAcct, setAssetAcct] = useState('1601')
  const [accumAcct, setAccumAcct] = useState('1602')
  const [expAcct, setExpAcct] = useState('6602')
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
      setMethod(initial.depreciation_method)
      setLifeMonths(String(initial.useful_life_months))
      setSalvagePct(String(initial.salvage_rate_pct))
      setAssetAcct(initial.asset_account_code || '1601')
      setAccumAcct(initial.accum_depr_account_code || '1602')
      setExpAcct(initial.depr_expense_account_code || '6602')
      setDescription(initial.description || '')
      setEnabled(initial.enabled)
    } else {
      setCode('')
      setName('')
      setMethod('straight_line')
      setLifeMonths('36')
      setSalvagePct('5')
      setAssetAcct('1601')
      setAccumAcct('1602')
      setExpAcct('6602')
      setDescription('')
      setEnabled(true)
    }
  }, [initial, open])

  const handleSave = async () => {
    if (!code.trim() || !name.trim()) {
      setErr('请填写分类编码与分类名称')
      return
    }
    setSubmitting(true)
    setErr('')
    try {
      await onSubmit({
        code: code.trim().toUpperCase(),
        name: name.trim(),
        depreciation_method: method,
        useful_life_months: Math.max(0, Number(lifeMonths) || 0),
        salvage_rate_pct: Math.max(0, Math.min(100, Number(salvagePct) || 0)),
        asset_account_code: assetAcct.trim() || '1601',
        accum_depr_account_code: accumAcct.trim() || '1602',
        depr_expense_account_code: expAcct.trim() || '6602',
        description: description.trim(),
        enabled,
      })
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : '保存资产分类失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <OpsModal
      open={open}
      onClose={onClose}
      title={initial ? '编辑固定资产分类' : '新建固定资产分类'}
      subtitle="配置默认折旧方法、寿命月数、净残值率及自动过账科目编码"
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
            保存分类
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
          <OpsField label="分类编码" required>
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="如：CAT-LAB"
              className={`${OPS_INPUT_CLASS} font-mono`}
            />
          </OpsField>
          <OpsField label="分类名称" required>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="如：实验室精密检测仪器"
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="默认折旧方法">
            <select
              value={method}
              onChange={(e) => setMethod(e.target.value as ErpDepreciationMethod)}
              className={OPS_SELECT_CLASS}
            >
              {Object.entries(DEPR_METHOD_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="默认折旧期数 (月)">
            <input
              type="number"
              min={0}
              value={lifeMonths}
              onChange={(e) => setLifeMonths(e.target.value)}
              className={`${OPS_INPUT_CLASS} tabular-nums`}
            />
          </OpsField>
          <OpsField label="预计净残值率 (%)">
            <input
              type="number"
              min={0}
              max={100}
              step="0.5"
              value={salvagePct}
              onChange={(e) => setSalvagePct(e.target.value)}
              className={`${OPS_INPUT_CLASS} tabular-nums`}
            />
          </OpsField>
          <OpsField label="固定资产科目编码">
            <input
              type="text"
              value={assetAcct}
              onChange={(e) => setAssetAcct(e.target.value)}
              className={`${OPS_INPUT_CLASS} font-mono`}
            />
          </OpsField>
          <OpsField label="累计折旧科目编码">
            <input
              type="text"
              value={accumAcct}
              onChange={(e) => setAccumAcct(e.target.value)}
              className={`${OPS_INPUT_CLASS} font-mono`}
            />
          </OpsField>
          <OpsField label="折旧费用科目编码">
            <input
              type="text"
              value={expAcct}
              onChange={(e) => setExpAcct(e.target.value)}
              className={`${OPS_INPUT_CLASS} font-mono`}
            />
          </OpsField>
          <OpsField label="分类说明" className="sm:col-span-2">
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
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
            启用该资产分类
          </label>
        </div>
      </div>
    </OpsModal>
  )
}
