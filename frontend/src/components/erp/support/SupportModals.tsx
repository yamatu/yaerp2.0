'use client'

import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { CustomFieldsSection } from '@/components/platform'
import { formatUserDisplayName } from '@/lib/formatUserName'
import type {
  ErpMaintenanceCompleteVisitInput,
  ErpMaintenanceFrequency,
  ErpMaintenanceSchedule,
  ErpMaintenanceScheduleInput,
  ErpMaintenanceScheduleStatus,
  ErpPriority,
  ErpProject,
  ErpRMAStatus,
  ErpRMAType,
  ErpSupportSLA,
  ErpSupportSLAInput,
  ErpSupportTicket,
  ErpSupportTicketCategory,
  ErpSupportTicketInput,
  ErpWarrantyRMA,
  ErpWarrantyRMAInput,
  ErpWarrantyStatus,
  OpsCustomerOption,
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
} from '../projects/OpsSharedUi'

export const TICKET_CATEGORY_LABELS: Record<ErpSupportTicketCategory, string> = {
  quality: '产品质量异常',
  logistics: '物流与清关',
  shortage: '缺货与错漏发',
  technical: '技术使用咨询',
  billing: '账单与费用',
  rma: '退换货 / 保修',
  general: '常规售后',
}

export const TICKET_STATUS_LABELS: Record<string, string> = {
  open: '待受理',
  in_progress: '处理中',
  on_hold: '挂起（暂停 SLA）',
  resolved: '已解决',
  closed: '已关闭',
}

export const RMA_TYPE_LABELS: Record<ErpRMAType, string> = {
  replacement: '补发 / 换货',
  repair: '返厂维修',
  refund: '退款处理',
  credit: '转客户挂账余额',
}

export const RMA_STATUS_LABELS: Record<ErpRMAStatus, string> = {
  requested: '已申请',
  approved: '已审核同意',
  goods_received: '退货已签收',
  inspecting: '检测判定中',
  resolved: '已办结',
  rejected: '已驳回',
}

export const WARRANTY_STATUS_LABELS: Record<ErpWarrantyStatus, string> = {
  under_warranty: '保修期内',
  out_of_warranty: '已过保',
  unknown: '待核实',
}

export const MAINT_FREQ_LABELS: Record<ErpMaintenanceFrequency, string> = {
  monthly: '每月一次 (30天)',
  quarterly: '每季度一次 (90天)',
  semi_annual: '每半年一次 (180天)',
  annual: '每年一次 (365天)',
  custom: '自定义周期',
}

const WEEKDAYS = [
  { val: 1, label: '周一' },
  { val: 2, label: '周二' },
  { val: 3, label: '周三' },
  { val: 4, label: '周四' },
  { val: 5, label: '周五' },
  { val: 6, label: '周六' },
  { val: 0, label: '周日' },
]

/* -------------------------------------------------------------------------- */
/* 1. Support Ticket Form Modal                                               */
/* -------------------------------------------------------------------------- */

export function TicketFormModal({
  open,
  onClose,
  initial,
  prefillOrderId,
  prefillCustomerId,
  slas,
  users,
  customers,
  orders,
  projects,
  onSubmit,
}: {
  open: boolean
  onClose: () => void
  initial?: ErpSupportTicket | null
  prefillOrderId?: number | null
  prefillCustomerId?: number | null
  slas: ErpSupportSLA[]
  users: OpsUserOption[]
  customers: OpsCustomerOption[]
  orders: OpsOrderOption[]
  projects: ErpProject[]
  onSubmit: (payload: ErpSupportTicketInput) => Promise<void>
}) {
  const [subject, setSubject] = useState('')
  const [category, setCategory] = useState<ErpSupportTicketCategory>('general')
  const [priority, setPriority] = useState<ErpPriority>('normal')
  const [slaId, setSlaId] = useState('')
  const [customerId, setCustomerId] = useState('')
  const [tradeOrderId, setTradeOrderId] = useState('')
  const [projectId, setProjectId] = useState('')
  const [assigneeId, setAssigneeId] = useState('')
  const [reporterName, setReporterName] = useState('')
  const [reporterContact, setReporterContact] = useState('')
  const [description, setDescription] = useState('')
  const [customFields, setCustomFields] = useState<Record<string, unknown>>({})
  const [submitting, setSubmitting] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!open) return
    setErr('')
    if (initial) {
      setSubject(initial.subject || '')
      setCategory(initial.category || 'general')
      setPriority(initial.priority || 'normal')
      setSlaId(initial.sla_id ? String(initial.sla_id) : '')
      setCustomerId(initial.customer_id ? String(initial.customer_id) : '')
      setTradeOrderId(initial.trade_order_id ? String(initial.trade_order_id) : '')
      setProjectId(initial.project_id ? String(initial.project_id) : '')
      setAssigneeId(initial.assignee_id ? String(initial.assignee_id) : '')
      setReporterName(initial.reporter_name || '')
      setReporterContact(initial.reporter_contact || '')
      setDescription(initial.description || '')
      setCustomFields(initial.custom_fields || {})
    } else {
      setSubject('')
      setCategory('general')
      setPriority('normal')
      setSlaId('')
      setCustomerId(prefillCustomerId ? String(prefillCustomerId) : '')
      setTradeOrderId(prefillOrderId ? String(prefillOrderId) : '')
      setProjectId('')
      setAssigneeId('')
      setReporterName('')
      setReporterContact('')
      setDescription('')
      setCustomFields({})
    }
  }, [initial, open, prefillCustomerId, prefillOrderId])

  const handleOrderChange = (val: string) => {
    setTradeOrderId(val)
    const found = orders.find((o) => String(o.id) === val)
    if (found?.customer_id && !customerId) {
      setCustomerId(String(found.customer_id))
    }
  }

  const handleSave = async () => {
    if (!subject.trim()) {
      setErr('请填写工单主题')
      return
    }
    setSubmitting(true)
    setErr('')
    try {
      await onSubmit({
        subject: subject.trim(),
        category,
        priority,
        sla_id: slaId ? Number(slaId) : null,
        customer_id: customerId ? Number(customerId) : null,
        trade_order_id: tradeOrderId ? Number(tradeOrderId) : null,
        project_id: projectId ? Number(projectId) : null,
        assignee_id: assigneeId ? Number(assigneeId) : null,
        reporter_name: reporterName.trim(),
        reporter_contact: reporterContact.trim(),
        description: description.trim(),
        custom_fields: customFields,
      })
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : '保存工单失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <OpsModal
      open={open}
      onClose={onClose}
      title={initial ? `编辑售后工单 · ${initial.ticket_no}` : '新建售后客服工单'}
      subtitle="系统将按所选优先级自动匹配默认 SLA 策略并启动响应与解决倒计时"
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
            {initial ? '保存修改' : '创建工单'}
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
          <OpsField label="工单主题" required className="sm:col-span-2">
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="如：客户签收反馈 2 台电源适配器无法启动"
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="问题分类">
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as ErpSupportTicketCategory)}
              className={OPS_SELECT_CLASS}
            >
              {Object.entries(TICKET_CATEGORY_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="紧急程度">
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as ErpPriority)}
              className={OPS_SELECT_CLASS}
            >
              <option value="urgent">紧急 (P1)</option>
              <option value="high">高 (P2)</option>
              <option value="normal">常规 (P3)</option>
              <option value="low">低 (P4)</option>
            </select>
          </OpsField>
          <OpsField label="指定 SLA 协议" hint="留空按优先级自动匹配">
            <select
              value={slaId}
              onChange={(e) => setSlaId(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">自动匹配默认 SLA</option>
              {slas.filter((s) => s.enabled).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="指派处理人">
            <select
              value={assigneeId}
              onChange={(e) => setAssigneeId(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">待分配</option>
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
              <option value="">请选择客户</option>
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
              onChange={(e) => handleOrderChange(e.target.value)}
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
          <OpsField label="关联项目">
            <select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">不关联项目</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.project_no} · {p.name}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="客户联系人">
            <input
              type="text"
              value={reporterName}
              onChange={(e) => setReporterName(e.target.value)}
              placeholder="客户反馈人姓名"
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="联系方式" className="sm:col-span-2">
            <input
              type="text"
              value={reporterContact}
              onChange={(e) => setReporterContact(e.target.value)}
              placeholder="邮箱 / WhatsApp / 电话"
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="问题描述" className="sm:col-span-2">
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="详细描述故障现象、客户诉求及初步排查情况..."
              className={OPS_TEXTAREA_CLASS}
            />
          </OpsField>
        </div>
        <CustomFieldsSection doctype="support_ticket" value={customFields} onChange={setCustomFields} />
      </div>
    </OpsModal>
  )
}

/* -------------------------------------------------------------------------- */
/* 2. Warranty & RMA Form Modal                                               */
/* -------------------------------------------------------------------------- */

export function RmaFormModal({
  open,
  onClose,
  initial,
  prefillTicket,
  customers,
  orders,
  wmsItems,
  wmsWarehouses,
  onSubmit,
}: {
  open: boolean
  onClose: () => void
  initial?: ErpWarrantyRMA | null
  prefillTicket?: ErpSupportTicket | null
  customers: OpsCustomerOption[]
  orders: OpsOrderOption[]
  wmsItems: Array<{ id: number; item_code: string; item_name: string }>
  wmsWarehouses: Array<{ id: number; name: string; code?: string }>
  onSubmit: (payload: ErpWarrantyRMAInput) => Promise<void>
}) {
  const [customerId, setCustomerId] = useState('')
  const [tradeOrderId, setTradeOrderId] = useState('')
  const [itemId, setItemId] = useState('')
  const [warehouseId, setWarehouseId] = useState('')
  const [itemSku, setItemSku] = useState('')
  const [itemName, setItemName] = useState('')
  const [serialNo, setSerialNo] = useState('')
  const [qty, setQty] = useState('1')
  const [warrantyStatus, setWarrantyStatus] = useState<ErpWarrantyStatus>('under_warranty')
  const [warrantyExpiry, setWarrantyExpiry] = useState('')
  const [rmaType, setRmaType] = useState<ErpRMAType>('replacement')
  const [returnTrackingNo, setReturnTrackingNo] = useState('')
  const [status, setStatus] = useState<ErpRMAStatus>('requested')
  const [currency, setCurrency] = useState('USD')
  const [creditAmount, setCreditAmount] = useState('0')
  const [unitCost, setUnitCost] = useState('0')
  const [faultDescription, setFaultDescription] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!open) return
    setErr('')
    if (initial) {
      setCustomerId(initial.customer_id ? String(initial.customer_id) : '')
      setTradeOrderId(initial.trade_order_id ? String(initial.trade_order_id) : '')
      setItemId(initial.item_id ? String(initial.item_id) : '')
      setWarehouseId(initial.warehouse_id ? String(initial.warehouse_id) : '')
      setItemSku(initial.item_sku || '')
      setItemName(initial.item_name || '')
      setSerialNo(initial.serial_or_batch_no || '')
      setQty(String(initial.qty ?? 1))
      setWarrantyStatus(initial.warranty_status || 'unknown')
      setWarrantyExpiry(initial.warranty_expiry || '')
      setRmaType(initial.rma_type || 'replacement')
      setReturnTrackingNo(initial.return_tracking_no || '')
      setStatus(initial.status || 'requested')
      setCurrency(initial.currency || 'USD')
      setCreditAmount(String(initial.credit_amount ?? 0))
      setUnitCost(String(initial.unit_cost ?? 0))
      setFaultDescription(initial.fault_description || '')
    } else {
      setCustomerId(prefillTicket?.customer_id ? String(prefillTicket.customer_id) : '')
      setTradeOrderId(prefillTicket?.trade_order_id ? String(prefillTicket.trade_order_id) : '')
      setItemId('')
      setWarehouseId('')
      setItemSku('')
      setItemName(prefillTicket?.subject || '')
      setSerialNo('')
      setQty('1')
      setWarrantyStatus('under_warranty')
      setWarrantyExpiry('')
      setRmaType('replacement')
      setReturnTrackingNo('')
      setStatus('requested')
      setCurrency('USD')
      setCreditAmount('0')
      setUnitCost('0')
      setFaultDescription(prefillTicket?.description || '')
    }
  }, [initial, open, prefillTicket])

  const handleWmsItemPick = (val: string) => {
    setItemId(val)
    const found = wmsItems.find((i) => String(i.id) === val)
    if (found) {
      setItemSku(found.item_code)
      if (!itemName) setItemName(found.item_name)
    }
  }

  const handleSave = async () => {
    if (!itemName.trim()) {
      setErr('请填写退换货品名')
      return
    }
    setSubmitting(true)
    setErr('')
    try {
      await onSubmit({
        ticket_id: initial?.ticket_id ?? prefillTicket?.id ?? null,
        customer_id: customerId ? Number(customerId) : null,
        trade_order_id: tradeOrderId ? Number(tradeOrderId) : null,
        item_id: itemId ? Number(itemId) : null,
        warehouse_id: warehouseId ? Number(warehouseId) : null,
        item_sku: itemSku.trim(),
        item_name: itemName.trim(),
        serial_or_batch_no: serialNo.trim(),
        qty: Math.max(0.01, Number(qty) || 1),
        warranty_status: warrantyStatus,
        warranty_expiry: warrantyExpiry,
        rma_type: rmaType,
        return_tracking_no: returnTrackingNo.trim(),
        status,
        currency,
        credit_amount: Math.max(0, Number(creditAmount) || 0),
        unit_cost: Math.max(0, Number(unitCost) || 0),
        fault_description: faultDescription.trim(),
      })
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : '保存 RMA 单失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <OpsModal
      open={open}
      onClose={onClose}
      title={initial ? `编辑 RMA · ${initial.rma_no}` : '新建保修与退换货 (RMA) 单'}
      subtitle="关联客户与外贸订单，办结时可一键写入客户挂账余额或触发 WMS 退货入库"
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
            保存 RMA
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
          <OpsField label="关联客户">
            <select
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">请选择客户</option>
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
              onChange={(e) => {
                setTradeOrderId(e.target.value)
                const found = orders.find((o) => String(o.id) === e.target.value)
                if (found?.customer_id && !customerId) setCustomerId(String(found.customer_id))
                if (found?.currency) setCurrency(found.currency)
              }}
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
          {wmsItems.length > 0 && (
            <OpsField label="关联 WMS 物料">
              <select
                value={itemId}
                onChange={(e) => handleWmsItemPick(e.target.value)}
                className={OPS_SELECT_CLASS}
              >
                <option value="">手工填写 SKU / 品名</option>
                {wmsItems.map((it) => (
                  <option key={it.id} value={it.id}>
                    {it.item_code} · {it.item_name}
                  </option>
                ))}
              </select>
            </OpsField>
          )}
          {wmsWarehouses.length > 0 && (
            <OpsField label="退货接收仓库">
              <select
                value={warehouseId}
                onChange={(e) => setWarehouseId(e.target.value)}
                className={OPS_SELECT_CLASS}
              >
                <option value="">暂不指定仓库</option>
                {wmsWarehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </OpsField>
          )}
          <OpsField label="产品名称" required>
            <input
              type="text"
              value={itemName}
              onChange={(e) => setItemName(e.target.value)}
              placeholder="退换或送修商品名称"
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="SKU 型号">
            <input
              type="text"
              value={itemSku}
              onChange={(e) => setItemSku(e.target.value)}
              placeholder="如：PWR-240W-US"
              className={`${OPS_INPUT_CLASS} font-mono`}
            />
          </OpsField>
          <OpsField label="序列号 / 批次号">
            <input
              type="text"
              value={serialNo}
              onChange={(e) => setSerialNo(e.target.value)}
              placeholder="SN / 生产批次号"
              className={`${OPS_INPUT_CLASS} font-mono`}
            />
          </OpsField>
          <OpsField label="退换数量" required>
            <input
              type="number"
              min={1}
              step="1"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              className={`${OPS_INPUT_CLASS} tabular-nums`}
            />
          </OpsField>
          <OpsField label="保修状态">
            <select
              value={warrantyStatus}
              onChange={(e) => setWarrantyStatus(e.target.value as ErpWarrantyStatus)}
              className={OPS_SELECT_CLASS}
            >
              {Object.entries(WARRANTY_STATUS_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="质保到期日">
            <input
              type="date"
              value={warrantyExpiry}
              onChange={(e) => setWarrantyExpiry(e.target.value)}
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="预期处理方式">
            <select
              value={rmaType}
              onChange={(e) => setRmaType(e.target.value as ErpRMAType)}
              className={OPS_SELECT_CLASS}
            >
              {Object.entries(RMA_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="当前状态">
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as ErpRMAStatus)}
              className={OPS_SELECT_CLASS}
            >
              {Object.entries(RMA_STATUS_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="退回物流单号">
            <input
              type="text"
              value={returnTrackingNo}
              onChange={(e) => setReturnTrackingNo(e.target.value)}
              placeholder="UPS / FedEx / 顺丰运单号"
              className={`${OPS_INPUT_CLASS} font-mono`}
            />
          </OpsField>
          <OpsField label="涉及金额 / 挂账额">
            <div className="flex gap-1.5">
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className={`${OPS_SELECT_CLASS} w-24 shrink-0`}
              >
                <option value="USD">USD</option>
                <option value="CNY">CNY</option>
                <option value="EUR">EUR</option>
              </select>
              <input
                type="number"
                min={0}
                step="0.01"
                value={creditAmount}
                onChange={(e) => setCreditAmount(e.target.value)}
                className={`${OPS_INPUT_CLASS} tabular-nums`}
              />
            </div>
          </OpsField>
          <OpsField label="故障现象与退货原因" className="sm:col-span-2">
            <textarea
              rows={3}
              value={faultDescription}
              onChange={(e) => setFaultDescription(e.target.value)}
              placeholder="记录不良表现、验货情况与客户沟通摘要..."
              className={OPS_TEXTAREA_CLASS}
            />
          </OpsField>
        </div>
      </div>
    </OpsModal>
  )
}

/* -------------------------------------------------------------------------- */
/* 3. SLA Policy Modal                                                        */
/* -------------------------------------------------------------------------- */

export function SlaPolicyModal({
  open,
  onClose,
  initial,
  onSubmit,
}: {
  open: boolean
  onClose: () => void
  initial?: ErpSupportSLA | null
  onSubmit: (payload: ErpSupportSLAInput) => Promise<void>
}) {
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [priority, setPriority] = useState<ErpPriority>('normal')
  const [responseMinutes, setResponseMinutes] = useState('240')
  const [resolutionMinutes, setResolutionMinutes] = useState('1440')
  const [workingHoursOnly, setWorkingHoursOnly] = useState(true)
  const [workStartHour, setWorkStartHour] = useState('9')
  const [workEndHour, setWorkEndHour] = useState('18')
  const [workDays, setWorkDays] = useState<number[]>([1, 2, 3, 4, 5])
  const [isDefault, setIsDefault] = useState(false)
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
      setPriority(initial.priority)
      setResponseMinutes(String(initial.response_minutes))
      setResolutionMinutes(String(initial.resolution_minutes))
      setWorkingHoursOnly(initial.working_hours_only)
      setWorkStartHour(String(initial.work_start_hour))
      setWorkEndHour(String(initial.work_end_hour))
      setWorkDays(Array.isArray(initial.work_days) ? initial.work_days : [1, 2, 3, 4, 5])
      setIsDefault(initial.is_default)
      setEnabled(initial.enabled)
      setDescription(initial.description || '')
    } else {
      setCode('')
      setName('')
      setPriority('normal')
      setResponseMinutes('240')
      setResolutionMinutes('1440')
      setWorkingHoursOnly(true)
      setWorkStartHour('9')
      setWorkEndHour('18')
      setWorkDays([1, 2, 3, 4, 5])
      setIsDefault(false)
      setEnabled(true)
      setDescription('')
    }
  }, [initial, open])

  const toggleDay = (d: number) => {
    setWorkDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]))
  }

  const handleSave = async () => {
    if (!code.trim() || !name.trim()) {
      setErr('请填写策略编码与名称')
      return
    }
    setSubmitting(true)
    setErr('')
    try {
      await onSubmit({
        code: code.trim().toUpperCase(),
        name: name.trim(),
        priority,
        response_minutes: Math.max(1, Number(responseMinutes) || 60),
        resolution_minutes: Math.max(1, Number(resolutionMinutes) || 240),
        working_hours_only: workingHoursOnly,
        work_start_hour: Number(workStartHour) || 9,
        work_end_hour: Number(workEndHour) || 18,
        work_days: workDays,
        is_default: isDefault,
        enabled,
        description: description.trim(),
      })
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : '保存 SLA 策略失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <OpsModal
      open={open}
      onClose={onClose}
      title={initial ? '编辑 SLA 服务协议' : '新建 SLA 服务协议策略'}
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
            保存策略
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
          <OpsField label="策略编码" required>
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="如：SLA-VIP"
              className={`${OPS_INPUT_CLASS} font-mono`}
            />
          </OpsField>
          <OpsField label="策略名称" required>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="如：VIP 客户极速响应协议"
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="适用优先级" required>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as ErpPriority)}
              className={OPS_SELECT_CLASS}
            >
              <option value="urgent">紧急 (P1)</option>
              <option value="high">高 (P2)</option>
              <option value="normal">常规 (P3)</option>
              <option value="low">低 (P4)</option>
            </select>
          </OpsField>
          <OpsField label="首次响应时限 (分钟)" required>
            <input
              type="number"
              min={5}
              value={responseMinutes}
              onChange={(e) => setResponseMinutes(e.target.value)}
              className={`${OPS_INPUT_CLASS} tabular-nums`}
            />
          </OpsField>
          <OpsField label="解决时限 (分钟)" required>
            <input
              type="number"
              min={15}
              value={resolutionMinutes}
              onChange={(e) => setResolutionMinutes(e.target.value)}
              className={`${OPS_INPUT_CLASS} tabular-nums`}
            />
          </OpsField>
          <div className="flex flex-col justify-end gap-2 pb-1">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={workingHoursOnly}
                onChange={(e) => setWorkingHoursOnly(e.target.checked)}
                className="h-4 w-4 accent-[#2F567E]"
              />
              仅在工作日与工作时段计时
            </label>
          </div>
          {workingHoursOnly && (
            <>
              <OpsField label="上班时间 (点)">
                <input
                  type="number"
                  min={0}
                  max={23}
                  value={workStartHour}
                  onChange={(e) => setWorkStartHour(e.target.value)}
                  className={`${OPS_INPUT_CLASS} tabular-nums`}
                />
              </OpsField>
              <OpsField label="下班时间 (点)">
                <input
                  type="number"
                  min={1}
                  max={24}
                  value={workEndHour}
                  onChange={(e) => setWorkEndHour(e.target.value)}
                  className={`${OPS_INPUT_CLASS} tabular-nums`}
                />
              </OpsField>
              <div className="sm:col-span-2">
                <div className="mb-1 text-xs font-medium text-slate-600">工作日范围</div>
                <div className="flex flex-wrap gap-1.5">
                  {WEEKDAYS.map((wd) => {
                    const active = workDays.includes(wd.val)
                    return (
                      <button
                        key={wd.val}
                        type="button"
                        onClick={() => toggleDay(wd.val)}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                          active
                            ? 'border-[#2F567E] bg-[#2F567E] text-white'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {wd.label}
                      </button>
                    )
                  })}
                </div>
              </div>
            </>
          )}
          <OpsField label="策略说明" className="sm:col-span-2">
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={OPS_TEXTAREA_CLASS}
            />
          </OpsField>
          <div className="flex flex-wrap items-center gap-4 sm:col-span-2">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={isDefault}
                onChange={(e) => setIsDefault(e.target.checked)}
                className="h-4 w-4 accent-[#2F567E]"
              />
              设为该优先级默认协议
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="h-4 w-4 accent-[#2F567E]"
              />
              启用协议
            </label>
          </div>
        </div>
      </div>
    </OpsModal>
  )
}

/* -------------------------------------------------------------------------- */
/* 4. Maintenance Schedule Form Modal + Complete Visit Modal                  */
/* -------------------------------------------------------------------------- */

export function MaintenanceScheduleModal({
  open,
  onClose,
  initial,
  customers,
  orders,
  users,
  onSubmit,
}: {
  open: boolean
  onClose: () => void
  initial?: ErpMaintenanceSchedule | null
  customers: OpsCustomerOption[]
  orders: OpsOrderOption[]
  users: OpsUserOption[]
  onSubmit: (payload: ErpMaintenanceScheduleInput) => Promise<void>
}) {
  const [title, setTitle] = useState('')
  const [customerId, setCustomerId] = useState('')
  const [tradeOrderId, setTradeOrderId] = useState('')
  const [itemName, setItemName] = useState('')
  const [itemSku, setItemSku] = useState('')
  const [serialNo, setSerialNo] = useState('')
  const [frequency, setFrequency] = useState<ErpMaintenanceFrequency>('quarterly')
  const [intervalDays, setIntervalDays] = useState('90')
  const [startDate, setStartDate] = useState(todayISO())
  const [nextVisitDate, setNextVisitDate] = useState(todayISO())
  const [assigneeId, setAssigneeId] = useState('')
  const [status, setStatus] = useState<ErpMaintenanceScheduleStatus>('active')
  const [notes, setNotes] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!open) return
    setErr('')
    if (initial) {
      setTitle(initial.title || '')
      setCustomerId(initial.customer_id ? String(initial.customer_id) : '')
      setTradeOrderId(initial.trade_order_id ? String(initial.trade_order_id) : '')
      setItemName(initial.item_name || '')
      setItemSku(initial.item_sku || '')
      setSerialNo(initial.serial_no || '')
      setFrequency(initial.frequency || 'quarterly')
      setIntervalDays(String(initial.interval_days || 90))
      setStartDate(initial.start_date || todayISO())
      setNextVisitDate(initial.next_visit_date || todayISO())
      setAssigneeId(initial.assignee_id ? String(initial.assignee_id) : '')
      setStatus(initial.status || 'active')
      setNotes(initial.notes || '')
    } else {
      setTitle('')
      setCustomerId('')
      setTradeOrderId('')
      setItemName('')
      setItemSku('')
      setSerialNo('')
      setFrequency('quarterly')
      setIntervalDays('90')
      setStartDate(todayISO())
      setNextVisitDate(todayISO())
      setAssigneeId('')
      setStatus('active')
      setNotes('')
    }
  }, [initial, open])

  const handleFreqChange = (freq: ErpMaintenanceFrequency) => {
    setFrequency(freq)
    const map: Record<ErpMaintenanceFrequency, number> = {
      monthly: 30,
      quarterly: 90,
      semi_annual: 180,
      annual: 365,
      custom: Number(intervalDays) || 30,
    }
    setIntervalDays(String(map[freq]))
  }

  const handleSave = async () => {
    if (!title.trim()) {
      setErr('请填写维保计划标题')
      return
    }
    setSubmitting(true)
    setErr('')
    try {
      await onSubmit({
        title: title.trim(),
        customer_id: customerId ? Number(customerId) : null,
        trade_order_id: tradeOrderId ? Number(tradeOrderId) : null,
        item_name: itemName.trim(),
        item_sku: itemSku.trim(),
        serial_no: serialNo.trim(),
        frequency,
        interval_days: Math.max(1, Number(intervalDays) || 90),
        start_date: startDate,
        next_visit_date: nextVisitDate,
        assignee_id: assigneeId ? Number(assigneeId) : null,
        status,
        notes: notes.trim(),
      })
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : '保存维保计划失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <OpsModal
      open={open}
      onClose={onClose}
      title={initial ? `编辑维保计划 · ${initial.schedule_no}` : '新建定期维保巡检计划'}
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
            保存计划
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
          <OpsField label="维保计划名称" required className="sm:col-span-2">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="如：激光切割机年度季度巡检保养"
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="客户">
            <select
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="">请选择客户</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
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
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="设备 / 产品名称">
            <input
              type="text"
              value={itemName}
              onChange={(e) => setItemName(e.target.value)}
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="序列号 / 型号">
            <input
              type="text"
              value={serialNo}
              onChange={(e) => setSerialNo(e.target.value)}
              className={`${OPS_INPUT_CLASS} font-mono`}
            />
          </OpsField>
          <OpsField label="巡检周期">
            <select
              value={frequency}
              onChange={(e) => handleFreqChange(e.target.value as ErpMaintenanceFrequency)}
              className={OPS_SELECT_CLASS}
            >
              {Object.entries(MAINT_FREQ_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="间隔天数">
            <input
              type="number"
              min={1}
              value={intervalDays}
              onChange={(e) => setIntervalDays(e.target.value)}
              className={`${OPS_INPUT_CLASS} tabular-nums`}
            />
          </OpsField>
          <OpsField label="下次计划巡检日期">
            <input
              type="date"
              value={nextVisitDate}
              onChange={(e) => setNextVisitDate(e.target.value)}
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="维保工程师">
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
          <OpsField label="状态">
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as ErpMaintenanceScheduleStatus)}
              className={OPS_SELECT_CLASS}
            >
              <option value="active">生效巡检中</option>
              <option value="paused">已暂停</option>
              <option value="completed">已完结</option>
              <option value="cancelled">已取消</option>
            </select>
          </OpsField>
          <OpsField label="巡检项目清单" className="sm:col-span-2">
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="列出需检查的易损件、固件版本与客户验收项..."
              className={OPS_TEXTAREA_CLASS}
            />
          </OpsField>
        </div>
      </div>
    </OpsModal>
  )
}

export function CompleteVisitModal({
  schedule,
  open,
  onClose,
  onSubmit,
}: {
  schedule: ErpMaintenanceSchedule | null
  open: boolean
  onClose: () => void
  onSubmit: (payload: ErpMaintenanceCompleteVisitInput) => Promise<void>
}) {
  const [visitDate, setVisitDate] = useState(todayISO())
  const [result, setResult] = useState('passed')
  const [notes, setNotes] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!open) return
    setErr('')
    setVisitDate(todayISO())
    setResult('passed')
    setNotes('')
  }, [open])

  if (!schedule) return null

  const handleSave = async () => {
    setSubmitting(true)
    setErr('')
    try {
      await onSubmit({ visit_date: visitDate, result, notes: notes.trim() })
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : '登记巡检失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <OpsModal
      open={open}
      onClose={onClose}
      title={`完成巡检打卡 · ${schedule.schedule_no}`}
      subtitle={`提交后将自动记录本次巡检日志，并顺延 ${schedule.interval_days} 天更新下次巡检日期`}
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
            确认完成巡检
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
          <OpsField label="实际巡检日期" required>
            <input
              type="date"
              value={visitDate}
              onChange={(e) => setVisitDate(e.target.value)}
              className={OPS_INPUT_CLASS}
            />
          </OpsField>
          <OpsField label="巡检结论">
            <select
              value={result}
              onChange={(e) => setResult(e.target.value)}
              className={OPS_SELECT_CLASS}
            >
              <option value="passed">正常通过</option>
              <option value="needs_followup">发现隐患（需跟进）</option>
              <option value="repaired">现场已修复</option>
            </select>
          </OpsField>
          <OpsField label="巡检详情与客户反馈" className="sm:col-span-2">
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="记录耗材更换情况、测试数据与客户签字确认意见..."
              className={OPS_TEXTAREA_CLASS}
            />
          </OpsField>
        </div>
      </div>
    </OpsModal>
  )
}
