'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  Edit3,
  ExternalLink,
  Loader2,
  PackageCheck,
  PauseCircle,
  PlayCircle,
  Printer,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Wallet,
  XCircle,
} from 'lucide-react'
import {
  CustomFieldsSection,
  DocumentConnectionsBar,
  DocumentNextActionBanner,
  DocumentStatusBadge,
  DocumentTimeline,
  EnterprisePrintModal,
  type PrintableDocumentData,
} from '@/components/platform'
import opsApi from '@/lib/erp/opsApi'
import { formatUserDisplayName } from '@/lib/formatUserName'
import type {
  ErpRMAResolveInput,
  ErpRMAType,
  ErpSupportTicket,
  ErpSupportTicketStatus,
  ErpWarrantyRMA,
} from '@/types/erpOps'
import {
  OPS_INPUT_CLASS,
  OPS_PRIMARY_BTN,
  OPS_SECONDARY_BTN,
  OPS_SELECT_CLASS,
  OPS_TEXTAREA_CLASS,
  OpsDrawer,
  OpsField,
  formatDateShort,
  formatDateTimeShort,
  formatMoney,
} from '../projects/OpsSharedUi'
import { SlaCountdownBadge, formatDurationSeconds } from './SlaBadge'
import {
  RMA_STATUS_LABELS,
  RMA_TYPE_LABELS,
  TICKET_CATEGORY_LABELS,
  TICKET_STATUS_LABELS,
  WARRANTY_STATUS_LABELS,
} from './SupportModals'

/* -------------------------------------------------------------------------- */
/* 1. Support Ticket Detail Drawer                                            */
/* -------------------------------------------------------------------------- */

export function TicketDetailDrawer({
  ticket,
  open,
  onClose,
  onPrev,
  onNext,
  hasPrev,
  hasNext,
  canWrite,
  canDelete,
  readOnly,
  onEdit,
  onDelete,
  onCreateLinkedRma,
  onUpdated,
}: {
  ticket: ErpSupportTicket | null
  open: boolean
  onClose: () => void
  onPrev?: () => void
  onNext?: () => void
  hasPrev?: boolean
  hasNext?: boolean
  canWrite: boolean
  canDelete: boolean
  readOnly: boolean
  onEdit: (ticket: ErpSupportTicket) => void
  onDelete: (ticket: ErpSupportTicket) => void
  onCreateLinkedRma: (ticket: ErpSupportTicket) => void
  onUpdated: (updated: ErpSupportTicket) => void
}) {
  const [busy, setBusy] = useState(false)
  const [resolutionNotes, setResolutionNotes] = useState('')
  const [statusComment, setStatusComment] = useState('')
  const [feedback, setFeedback] = useState('')
  const [printOpen, setPrintOpen] = useState(false)

  useEffect(() => {
    if (open && ticket) {
      setResolutionNotes(ticket.resolution_notes || '')
      setStatusComment('')
      setFeedback('')
    }
  }, [open, ticket?.id])

  if (!ticket) return null

  const transition = async (nextStatus: ErpSupportTicketStatus) => {
    setBusy(true)
    setFeedback('')
    try {
      const res = await opsApi.transitionSupportTicketStatus(ticket.id, {
        status: nextStatus,
        resolution_notes: resolutionNotes.trim() || undefined,
        comment: statusComment.trim() || undefined,
      })
      if (res.code !== 0 || !res.data) {
        setFeedback(res.message || '更新工单状态失败')
        return
      }
      setStatusComment('')
      onUpdated(res.data)
    } finally {
      setBusy(false)
    }
  }

  const printableDoc: PrintableDocumentData = {
    doctype: 'support_ticket',
    docTitle: '售后服务工单',
    docNo: ticket.ticket_no,
    docDate: formatDateShort(ticket.created_at),
    statusLabel: TICKET_STATUS_LABELS[ticket.status] || ticket.status,
    partyLabel: '客户单位',
    partyName: ticket.customer_name || ticket.reporter_name || undefined,
    partyContact: ticket.reporter_contact || undefined,
    metaFields: [
      { label: '问题分类', value: TICKET_CATEGORY_LABELS[ticket.category] || ticket.category },
      { label: 'SLA 协议', value: ticket.sla_name || '-' },
      { label: '响应截止', value: formatDateTimeShort(ticket.response_due_at) },
      { label: '解决截止', value: formatDateTimeShort(ticket.resolution_due_at) },
    ],
    items: [
      {
        code: ticket.ticket_no,
        name: ticket.subject,
        spec: ticket.description || '-',
        uom: '单',
        qty: 1,
      },
    ],
    remark: ticket.resolution_notes,
  }

  return (
    <>
      <OpsDrawer
        open={open}
        onClose={onClose}
        title={`${ticket.ticket_no} · ${ticket.subject}`}
        subtitle={`${ticket.customer_name ? `客户：${ticket.customer_name} · ` : ''}分类：${
          TICKET_CATEGORY_LABELS[ticket.category] || ticket.category
        }`}
        badge={
          <div className="flex flex-wrap items-center gap-1.5">
            <DocumentStatusBadge
              businessStatus={ticket.status}
              customLabel={TICKET_STATUS_LABELS[ticket.status] || ticket.status}
            />
            <SlaCountdownBadge
              slaStatus={ticket.sla_status}
              remainingSeconds={ticket.sla_remaining_seconds}
              ticketStatus={ticket.status}
              totalHoldSeconds={ticket.total_hold_seconds}
            />
          </div>
        }
        onPrev={onPrev}
        onNext={onNext}
        hasPrev={hasPrev}
        hasNext={hasNext}
        headerActions={
          <>
            <button
              type="button"
              onClick={() => setPrintOpen(true)}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              <Printer className="h-3.5 w-3.5" />
            </button>
            {canWrite && !readOnly && (
              <button
                type="button"
                onClick={() => onEdit(ticket)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Edit3 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">编辑</span>
              </button>
            )}
            {canDelete && !readOnly && (
              <button
                type="button"
                onClick={() => onDelete(ticket)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </>
        }
      >
        <div className="space-y-4">
          {feedback && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {feedback}
            </div>
          )}

          {ticket.status === 'on_hold' ? (
            <DocumentNextActionBanner
              docStatus="pending_approval"
              message={`工单处于挂起状态，SLA 倒计时已自动暂停（已累计挂起 ${formatDurationSeconds(
                ticket.total_hold_seconds,
              )}）。客户回复后点击「恢复处理」将自动顺延解决截止时间。`}
            />
          ) : ticket.status === 'open' ? (
            <DocumentNextActionBanner
              docStatus="draft"
              message="工单待受理，点击「开始处理」记录首次响应并进入跟进；如需等待客户补充材料，可点击「挂起暂停 SLA」。"
            />
          ) : null}

          {/* SLA Metrics Card */}
          <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-slate-200/80 bg-white p-4 text-xs sm:grid-cols-4">
            <div>
              <div className="text-[11px] text-slate-400">应用 SLA 协议</div>
              <div className="mt-0.5 font-semibold text-slate-800">{ticket.sla_name || '未绑定'}</div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">首次响应截止</div>
              <div className="mt-0.5 font-mono text-[11px] font-semibold tabular-nums text-slate-800">
                {formatDateTimeShort(ticket.response_due_at)}
              </div>
              {ticket.first_responded_at && (
                <div className="text-[10px] text-emerald-700">
                  已响应 {formatDateTimeShort(ticket.first_responded_at)}
                </div>
              )}
            </div>
            <div>
              <div className="text-[11px] text-slate-400">解决截止时间</div>
              <div className="mt-0.5 font-mono text-[11px] font-semibold tabular-nums text-slate-800">
                {formatDateTimeShort(ticket.resolution_due_at)}
              </div>
              {ticket.total_hold_seconds > 0 && (
                <div className="text-[10px] text-amber-700">
                  累计挂起顺延 {formatDurationSeconds(ticket.total_hold_seconds)}
                </div>
              )}
            </div>
            <div>
              <div className="text-[11px] text-slate-400">指派处理人 / 关联单</div>
              <div className="mt-0.5 font-semibold text-slate-800">
                {ticket.assignee_name ? formatUserDisplayName(ticket.assignee_name) : '未分配'}
              </div>
              {ticket.trade_order_id && (
                <Link
                  href={`/trade?view=orders&orderId=${ticket.trade_order_id}`}
                  className="inline-flex items-center gap-0.5 font-mono text-[11px] text-[#2F567E] hover:underline"
                >
                  {ticket.trade_order_no || `订单 #${ticket.trade_order_id}`}
                  <ExternalLink className="h-2.5 w-2.5" />
                </Link>
              )}
            </div>
          </div>

          {/* Status Transition & SLA Control Panel */}
          {canWrite && !readOnly && (
            <section className="space-y-3 rounded-xl border border-slate-200/80 bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-900">状态流转与 SLA 计时控制</h3>
                <button
                  type="button"
                  onClick={() => onCreateLinkedRma(ticket)}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 text-[11px] font-semibold text-[#2F567E] hover:bg-sky-100"
                >
                  <RotateCcw className="h-3 w-3" />
                  发起关联保修 / RMA
                </button>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <OpsField label="处理结论 / 解决方案">
                  <textarea
                    rows={2}
                    value={resolutionNotes}
                    onChange={(e) => setResolutionNotes(e.target.value)}
                    placeholder="填写排查结果、处理方案或客户确认信息..."
                    className={OPS_TEXTAREA_CLASS}
                  />
                </OpsField>
                <OpsField label="本次流转备注">
                  <textarea
                    rows={2}
                    value={statusComment}
                    onChange={(e) => setStatusComment(e.target.value)}
                    placeholder="如：等待客户回传故障视频，暂挂起工单..."
                    className={OPS_TEXTAREA_CLASS}
                  />
                </OpsField>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {ticket.status === 'open' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void transition('in_progress')}
                    className={OPS_PRIMARY_BTN}
                  >
                    {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PlayCircle className="h-3.5 w-3.5" />}
                    开始受理处理
                  </button>
                )}
                {(ticket.status === 'open' || ticket.status === 'in_progress') && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void transition('on_hold')}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                  >
                    <PauseCircle className="h-3.5 w-3.5" />
                    挂起（暂停 SLA 计时）
                  </button>
                )}
                {ticket.status === 'on_hold' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void transition('in_progress')}
                    className={OPS_PRIMARY_BTN}
                  >
                    <PlayCircle className="h-3.5 w-3.5" />
                    恢复处理（继续 SLA 并顺延截止）
                  </button>
                )}
                {ticket.status !== 'resolved' && ticket.status !== 'closed' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void transition('resolved')}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    标记已解决
                  </button>
                )}
                {ticket.status === 'resolved' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void transition('closed')}
                    className={OPS_SECONDARY_BTN}
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    关闭结案
                  </button>
                )}
                {(ticket.status === 'resolved' || ticket.status === 'closed') && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void transition('in_progress')}
                    className={OPS_SECONDARY_BTN}
                  >
                    重新打开
                  </button>
                )}
              </div>
            </section>
          )}

          {/* Description */}
          <div className="rounded-xl border border-slate-200/80 bg-white p-4 text-xs">
            <div className="font-semibold text-slate-900">问题详情</div>
            <p className="mt-1.5 whitespace-pre-wrap leading-5 text-slate-700">
              {ticket.description || '未填写详细描述'}
            </p>
            {(ticket.reporter_name || ticket.reporter_contact) && (
              <div className="mt-3 border-t border-slate-100 pt-2 text-[11px] text-slate-500">
                反馈人：{ticket.reporter_name || '-'} · 联系方式：{ticket.reporter_contact || '-'}
              </div>
            )}
          </div>

          <CustomFieldsSection doctype="support_ticket" value={ticket.custom_fields} readOnly />

          <DocumentConnectionsBar
            doctype="support_ticket"
            docId={ticket.id}
            docNo={ticket.ticket_no}
            targets={[
              {
                doctype: 'warranty_rma',
                label: '保修 / RMA 单',
                onCreate: () => onCreateLinkedRma(ticket),
              },
              { doctype: 'trade_order', label: '外贸订单', disableCreate: true },
              { doctype: 'project', label: '关联项目', disableCreate: true },
            ]}
          />

          <DocumentTimeline doctype="support_ticket" docId={ticket.id} />
        </div>
      </OpsDrawer>

      <EnterprisePrintModal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        document={printableDoc}
        moduleKey="support"
      />
    </>
  )
}

/* -------------------------------------------------------------------------- */
/* 2. Warranty & RMA Detail Drawer (With 1-Click Credit / WMS Return Resolve) */
/* -------------------------------------------------------------------------- */

export function RmaDetailDrawer({
  rma,
  open,
  onClose,
  canWrite,
  canDelete,
  readOnly,
  wmsEnabled,
  wmsItems,
  wmsWarehouses,
  onEdit,
  onDelete,
  onResolved,
}: {
  rma: ErpWarrantyRMA | null
  open: boolean
  onClose: () => void
  canWrite: boolean
  canDelete: boolean
  readOnly: boolean
  wmsEnabled: boolean
  wmsItems: Array<{ id: number; item_code: string; item_name: string }>
  wmsWarehouses: Array<{ id: number; name: string; code?: string }>
  onEdit: (rma: ErpWarrantyRMA) => void
  onDelete: (rma: ErpWarrantyRMA) => void
  onResolved: (updated: ErpWarrantyRMA) => void
}) {
  const [rmaType, setRmaType] = useState<ErpRMAType>('replacement')
  const [currency, setCurrency] = useState('USD')
  const [creditAmount, setCreditAmount] = useState('0')
  const [createCreditEntry, setCreateCreditEntry] = useState(false)
  const [createWmsReturn, setCreateWmsReturn] = useState(false)
  const [itemId, setItemId] = useState('')
  const [warehouseId, setWarehouseId] = useState('')
  const [unitCost, setUnitCost] = useState('0')
  const [resolutionNotes, setResolutionNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState('')

  useEffect(() => {
    if (!open || !rma) return
    setRmaType(rma.rma_type || 'replacement')
    setCurrency(rma.currency || 'USD')
    setCreditAmount(String(rma.credit_amount ?? 0))
    setCreateCreditEntry(rma.rma_type === 'credit')
    setCreateWmsReturn(false)
    setItemId(rma.item_id ? String(rma.item_id) : '')
    setWarehouseId(rma.warehouse_id ? String(rma.warehouse_id) : '')
    setUnitCost(String(rma.unit_cost ?? 0))
    setResolutionNotes(rma.resolution_notes || '')
    setFeedback('')
  }, [open, rma?.id])

  if (!rma) return null

  const handleResolve = async () => {
    setBusy(true)
    setFeedback('')
    try {
      const payload: ErpRMAResolveInput = {
        rma_type: rmaType,
        currency,
        credit_amount: Number(creditAmount) || 0,
        create_credit_entry: createCreditEntry,
        create_wms_return: createWmsReturn,
        item_id: itemId ? Number(itemId) : null,
        warehouse_id: warehouseId ? Number(warehouseId) : null,
        unit_cost: Number(unitCost) || 0,
        resolution_notes: resolutionNotes.trim(),
      }
      const res = await opsApi.resolveWarrantyRMA(rma.id, payload)
      if (res.code !== 0 || !res.data) {
        setFeedback(res.message || 'RMA 办结失败')
        return
      }
      onResolved(res.data)
    } finally {
      setBusy(false)
    }
  }

  return (
    <OpsDrawer
      open={open}
      onClose={onClose}
      title={`${rma.rma_no} · ${rma.item_name}`}
      subtitle={`${rma.item_sku ? `SKU: ${rma.item_sku} · ` : ''}数量 ${rma.qty}`}
      badge={
        <div className="flex flex-wrap items-center gap-1.5">
          <DocumentStatusBadge
            businessStatus={rma.status}
            customLabel={RMA_STATUS_LABELS[rma.status] || rma.status}
          />
          <span
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
              rma.warranty_status === 'under_warranty'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : rma.warranty_status === 'out_of_warranty'
                  ? 'border-rose-200 bg-rose-50 text-rose-700'
                  : 'border-slate-200 bg-slate-100 text-slate-600'
            }`}
          >
            <ShieldCheck className="h-3 w-3" />
            {WARRANTY_STATUS_LABELS[rma.warranty_status] || rma.warranty_status}
          </span>
        </div>
      }
      headerActions={
        <>
          {canWrite && !readOnly && rma.status !== 'resolved' && (
            <button
              type="button"
              onClick={() => onEdit(rma)}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Edit3 className="h-3.5 w-3.5" />
              编辑
            </button>
          )}
          {canDelete && !readOnly && (
            <button
              type="button"
              onClick={() => onDelete(rma)}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        {feedback && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {feedback}
          </div>
        )}

        {/* Summary Grid */}
        <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200/80 bg-white p-4 text-xs sm:grid-cols-4">
          <div>
            <div className="text-[11px] text-slate-400">客户</div>
            <div className="mt-0.5 font-semibold text-slate-800">{rma.customer_name || '-'}</div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">关联外贸订单</div>
            <div className="mt-0.5 font-mono font-semibold text-slate-800">
              {rma.trade_order_id ? (
                <Link
                  href={`/trade?view=orders&orderId=${rma.trade_order_id}`}
                  className="inline-flex items-center gap-1 text-[#2F567E] hover:underline"
                >
                  {rma.trade_order_no || `#${rma.trade_order_id}`}
                  <ExternalLink className="h-3 w-3" />
                </Link>
              ) : (
                '-'
              )}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">处理方案 / 金额</div>
            <div className="mt-0.5 font-semibold text-slate-800">
              {RMA_TYPE_LABELS[rma.rma_type] || rma.rma_type}
            </div>
            {rma.credit_amount > 0 && (
              <div className="font-mono text-[11px] text-[#2F567E]">
                {formatMoney(rma.credit_amount, rma.currency)}
              </div>
            )}
          </div>
          <div>
            <div className="text-[11px] text-slate-400">退回单号 / 质保期</div>
            <div className="mt-0.5 font-mono text-[11px] font-semibold text-slate-800">
              {rma.return_tracking_no || '-'}
            </div>
            {rma.warranty_expiry && (
              <div className="text-[10px] text-slate-400">至 {formatDateShort(rma.warranty_expiry)}</div>
            )}
          </div>
        </div>

        {/* Linked downstream ledger badges when resolved */}
        {(rma.linked_credit_entry_id || rma.linked_stock_ledger_id || rma.linked_stock_entry_id) && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-4 py-2.5 text-xs text-emerald-800">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span className="font-semibold">已完成下游自动过账：</span>
            {rma.linked_credit_entry_id && (
              <span className="inline-flex items-center gap-1 rounded bg-white px-2 py-0.5 font-mono text-[11px] text-emerald-700 ring-1 ring-emerald-200">
                <Wallet className="h-3 w-3" />
                客户挂账分录 #{rma.linked_credit_entry_id}
              </span>
            )}
            {(rma.linked_stock_ledger_id || rma.linked_stock_entry_id) && (
              <span className="inline-flex items-center gap-1 rounded bg-white px-2 py-0.5 font-mono text-[11px] text-emerald-700 ring-1 ring-emerald-200">
                <PackageCheck className="h-3 w-3" />
                WMS 退货入库台账 #{rma.linked_stock_ledger_id || rma.linked_stock_entry_id}
              </span>
            )}
          </div>
        )}

        {/* Fault description */}
        <div className="rounded-xl border border-slate-200/80 bg-white p-4 text-xs">
          <div className="font-semibold text-slate-900">故障与退换原因</div>
          <p className="mt-1 whitespace-pre-wrap leading-5 text-slate-700">
            {rma.fault_description || '未填写'}
          </p>
          {rma.resolution_notes && (
            <div className="mt-3 border-t border-slate-100 pt-2.5">
              <div className="font-semibold text-emerald-800">办结结果说明</div>
              <p className="mt-1 whitespace-pre-wrap text-slate-700">{rma.resolution_notes}</p>
            </div>
          )}
        </div>

        {/* Resolve RMA Action Panel */}
        {canWrite && !readOnly && rma.status !== 'resolved' && rma.status !== 'rejected' && (
          <section className="space-y-3 rounded-xl border border-[#2F567E]/25 bg-white p-4 shadow-2xs">
            <div className="border-b border-slate-100 pb-2">
              <h3 className="text-xs font-semibold text-slate-900">
                RMA 办结闭环（补发 / 维修 / 退款 / 客户挂账 / WMS 退货入库）
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-500">
                可一键将退款金额写入客户挂账余额账本，或同步生成 WMS 退货入库台账
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <OpsField label="最终处理方案" required>
                <select
                  value={rmaType}
                  onChange={(e) => {
                    const next = e.target.value as ErpRMAType
                    setRmaType(next)
                    if (next === 'credit') setCreateCreditEntry(true)
                  }}
                  className={OPS_SELECT_CLASS}
                >
                  {Object.entries(RMA_TYPE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </OpsField>
              <OpsField label="赔付 / 转挂账金额">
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

              <div className="space-y-2 rounded-lg border border-slate-200/80 bg-slate-50/70 p-3 sm:col-span-2">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-800">
                  <input
                    type="checkbox"
                    checked={createCreditEntry}
                    onChange={(e) => setCreateCreditEntry(e.target.checked)}
                    className="h-4 w-4 accent-[#2F567E]"
                  />
                  一键转入客户挂账余额（自动记入客户挂账账本，可供后续外贸订单抵扣）
                </label>

                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-800">
                  <input
                    type="checkbox"
                    checked={createWmsReturn}
                    onChange={(e) => setCreateWmsReturn(e.target.checked)}
                    className="h-4 w-4 accent-[#2F567E]"
                  />
                  一键触发 WMS 退货入库（同步过账库存余额与不可变库存台账）
                </label>

                {createWmsReturn && (
                  <div className="mt-2 grid gap-2.5 border-t border-slate-200/70 pt-2.5 sm:grid-cols-3">
                    <OpsField label="入库物料" required>
                      {wmsItems.length > 0 ? (
                        <select
                          value={itemId}
                          onChange={(e) => setItemId(e.target.value)}
                          className={OPS_SELECT_CLASS}
                        >
                          <option value="">请选择 WMS 物料</option>
                          {wmsItems.map((it) => (
                            <option key={it.id} value={it.id}>
                              {it.item_code} · {it.item_name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="number"
                          placeholder={wmsEnabled ? '物料 ID' : '需开启 WMS 并填物料 ID'}
                          value={itemId}
                          onChange={(e) => setItemId(e.target.value)}
                          className={OPS_INPUT_CLASS}
                        />
                      )}
                    </OpsField>
                    <OpsField label="退货入库仓库" required>
                      {wmsWarehouses.length > 0 ? (
                        <select
                          value={warehouseId}
                          onChange={(e) => setWarehouseId(e.target.value)}
                          className={OPS_SELECT_CLASS}
                        >
                          <option value="">请选择仓库</option>
                          {wmsWarehouses.map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="number"
                          placeholder="仓库 ID"
                          value={warehouseId}
                          onChange={(e) => setWarehouseId(e.target.value)}
                          className={OPS_INPUT_CLASS}
                        />
                      )}
                    </OpsField>
                    <OpsField label="入库单价 (成本)">
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={unitCost}
                        onChange={(e) => setUnitCost(e.target.value)}
                        className={`${OPS_INPUT_CLASS} tabular-nums`}
                      />
                    </OpsField>
                  </div>
                )}
              </div>

              <OpsField label="办结说明" className="sm:col-span-2">
                <textarea
                  rows={2}
                  value={resolutionNotes}
                  onChange={(e) => setResolutionNotes(e.target.value)}
                  placeholder="记录补发运单号、维修详情或退款/挂账凭证说明..."
                  className={OPS_TEXTAREA_CLASS}
                />
              </OpsField>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleResolve()}
                className={OPS_PRIMARY_BTN}
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
                确认办结 RMA
              </button>
            </div>
          </section>
        )}

        <DocumentConnectionsBar
          doctype="warranty_rma"
          docId={rma.id}
          docNo={rma.rma_no}
          targets={[
            { doctype: 'support_ticket', label: '售后工单', disableCreate: true },
            { doctype: 'trade_order', label: '外贸订单', disableCreate: true },
            { doctype: 'ar_invoice', label: '红字应收单' },
          ]}
        />

        <DocumentTimeline doctype="warranty_rma" docId={rma.id} />
      </div>
    </OpsDrawer>
  )
}
