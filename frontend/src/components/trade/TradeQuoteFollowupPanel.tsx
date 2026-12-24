"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRightCircle,
  CalendarClock,
  CheckCircle2,
  Loader2,
  Mail,
  MessageCircle,
  Phone,
  Send,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import api from "@/lib/api";
import {
  focusFirstInvalidAfterRender,
  isBlank,
  requiredFieldClass,
  requiredFieldDataAttrs,
} from "@/lib/formValidation";
import { formatUserDisplayName } from "@/lib/formatUserName";
import type {
  TradeDeliveryScope,
  TradeOrder,
  TradeQuoteFollowupChannel,
  TradeQuoteFollowupStatus,
} from "@/types";

export const FOLLOWUP_CHANNEL_META: Record<
  TradeQuoteFollowupChannel,
  { label: string; badge: string }
> = {
  whatsapp: { label: "WhatsApp", badge: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  email: { label: "邮件", badge: "bg-sky-50 text-sky-700 border-sky-200" },
  wechat: { label: "微信", badge: "bg-teal-50 text-teal-700 border-teal-200" },
  phone: { label: "电话", badge: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  other: { label: "其他", badge: "bg-slate-100 text-slate-600 border-slate-200" },
};

export const FOLLOWUP_STATUS_META: Record<
  TradeQuoteFollowupStatus,
  { label: string; badge: string }
> = {
  following: { label: "跟进中", badge: "bg-sky-50 text-sky-700 border-sky-200" },
  sent_quote: { label: "已发报价待回复", badge: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  negotiating: { label: "议价 / 砍价中", badge: "bg-amber-50 text-amber-800 border-amber-200" },
  high_intent: { label: "高意向待付款", badge: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  on_hold: { label: "客户暂缓", badge: "bg-slate-100 text-slate-600 border-slate-200" },
  won: { label: "已成交转单", badge: "bg-emerald-600 text-white border-emerald-600" },
  lost: { label: "客户未成交", badge: "bg-rose-50 text-rose-700 border-rose-200" },
};

export function getFollowupUrgency(order: Pick<TradeOrder, "stage" | "next_followup_at" | "followup_status">) {
  if (!order.next_followup_at || order.stage === "cancelled" || order.stage === "completed" || order.followup_status === "won" || order.followup_status === "lost") {
    return { level: "none" as const, label: "" };
  }
  const target = new Date(order.next_followup_at);
  if (Number.isNaN(target.getTime())) return { level: "none" as const, label: "" };
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const targetDayStart = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
  const diffDays = Math.round((targetDayStart - todayStart) / 86400000);
  if (diffDays < 0) {
    return { level: "overdue" as const, label: `逾期 ${Math.abs(diffDays)} 天` };
  }
  if (diffDays === 0) {
    return { level: "today" as const, label: "今日需跟进" };
  }
  if (diffDays === 1) {
    return { level: "soon" as const, label: "明日跟进" };
  }
  return {
    level: "scheduled" as const,
    label: `${target.getMonth() + 1}/${target.getDate()} 跟进`,
  };
}

function formatDateTime(raw?: string) {
  if (!raw) return "-";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function defaultDateInput(daysFromNow = 0) {
  const d = new Date();
  d.setDate(d.getDate() + daysFromNow);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function ChannelIcon({ channel }: { channel: TradeQuoteFollowupChannel }) {
  switch (channel) {
    case "email":
      return <Mail className="h-3 w-3" />;
    case "phone":
      return <Phone className="h-3 w-3" />;
    default:
      return <MessageCircle className="h-3 w-3" />;
  }
}

interface TradeQuoteFollowupPanelProps {
  order: TradeOrder;
  currentUserID?: number;
  isAdminOrManager?: boolean;
  readOnly?: boolean;
  onUpdated: (order: TradeOrder) => void;
  onOpenConvert: () => void;
  onError?: (message: string) => void;
}

function isItemExcludedFromDeal(item: NonNullable<TradeOrder["items"]>[number]): boolean {
  const wf = item.workflow_data as Record<string, unknown> | undefined;
  if (wf?.supplier_unavailable === true || wf?.customer_declined === true) return true;
  if (
    item.quantity > 0 &&
    (item.cancelled_quantity || 0) >= item.quantity &&
    (item.cancel_settlement === "refunded" || item.cancel_settlement === "credit")
  ) {
    return true;
  }
  return false;
}

export function TradeQuoteFollowupPanel({
  order,
  currentUserID,
  isAdminOrManager = false,
  readOnly = false,
  onUpdated,
  onOpenConvert,
  onError,
}: TradeQuoteFollowupPanelProps) {
  const [channel, setChannel] = useState<TradeQuoteFollowupChannel>("whatsapp");
  const [status, setStatus] = useState<TradeQuoteFollowupStatus>(
    (order.followup_status && order.followup_status !== "won" && order.followup_status !== "lost"
      ? order.followup_status
      : "following") as TradeQuoteFollowupStatus,
  );
  const [nextDate, setNextDate] = useState(() => defaultDateInput(2));
  const [content, setContent] = useState("");
  const [markLost, setMarkLost] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [deletingID, setDeletingID] = useState<number | null>(null);
  const [localError, setLocalError] = useState("");
  const formRef = useRef<HTMLDivElement>(null);

  // Reset form state whenever the displayed order changes so draft text or
  // `markLost = true` from one quote can NEVER carry over to another quote.
  useEffect(() => {
    setChannel("whatsapp");
    setStatus(
      (order.followup_status && order.followup_status !== "won" && order.followup_status !== "lost"
        ? order.followup_status
        : "following") as TradeQuoteFollowupStatus,
    );
    setNextDate(defaultDateInput(2));
    setContent("");
    setMarkLost(false);
    setLocalError("");
  }, [order.id, order.followup_status]);

  const canManage = !readOnly && Boolean(order.access?.can_manage_followups);
  const isOwnerOrManager = Boolean(isAdminOrManager || (currentUserID && order.owner_id === currentUserID));
  const isQuoteStage =
    order.stage === "inquiry" ||
    order.stage === "supplier_quote" ||
    order.stage === "quotation";
  const canConvert =
    !readOnly &&
    isQuoteStage &&
    Boolean(isAdminOrManager || (currentUserID && order.owner_id === currentUserID && order.access?.can_view_customer_pricing));
  const canMarkLost = isQuoteStage && isOwnerOrManager;
  const followups = order.followups || [];
  const urgency = getFollowupUrgency(order);
  const currentStatusMeta =
    order.followup_status && FOLLOWUP_STATUS_META[order.followup_status]
      ? FOLLOWUP_STATUS_META[order.followup_status]
      : null;

  const submitFollowup = async () => {
    setLocalError("");
    if (!content.trim() && !markLost) {
      const msg = "请填写客户跟进内容";
      setLocalError(msg);
      onError?.(msg);
      focusFirstInvalidAfterRender(() => formRef.current);
      return;
    }
    if (markLost && !canMarkLost) {
      const msg = "仅业务单负责人或管理员可将报价标记为丢单";
      setLocalError(msg);
      onError?.(msg);
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.post<TradeOrder>(`/trade/orders/${order.id}/followups`, {
        channel,
        status: markLost ? "lost" : status,
        content: content.trim(),
        next_followup_at: markLost ? "" : nextDate,
        mark_lost: markLost,
        lost_reason: markLost ? content.trim() : "",
      });
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "保存跟进记录失败");
      }
      setContent("");
      setMarkLost(false);
      onUpdated(res.data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "保存跟进记录失败";
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const deleteFollowup = async (followupID: number) => {
    if (!window.confirm("确定要删除这条客户跟进记录吗？删除后无法恢复。")) {
      return;
    }
    setLocalError("");
    setDeletingID(followupID);
    try {
      const res = await api.delete<TradeOrder>(`/trade/orders/${order.id}/followups/${followupID}`);
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "删除跟进记录失败");
      }
      onUpdated(res.data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "删除跟进记录失败";
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setDeletingID(null);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <CalendarClock className="h-4 w-4 text-[#2F567E]" />
          <h3 className="text-sm font-semibold text-slate-900">
            报价后业务员跟进记录
            <span className="ml-1.5 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
              {followups.length} 条
            </span>
          </h3>
          {currentStatusMeta && (
            <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${currentStatusMeta.badge}`}>
              {currentStatusMeta.label}
            </span>
          )}
          {urgency.level === "overdue" && (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
              <AlertTriangle className="h-3 w-3" />
              {urgency.label}
            </span>
          )}
          {urgency.level === "today" && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
              <CalendarClock className="h-3 w-3" />
              {urgency.label}
            </span>
          )}
        </div>
        {canConvert && (
          <button
            type="button"
            onClick={onOpenConvert}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700"
          >
            <ArrowRightCircle className="h-3.5 w-3.5" />
            客户已付款 · 转成交订单
          </button>
        )}
      </div>

      {localError && (
        <div role="alert" className="mt-2.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {localError}
        </div>
      )}

      {canManage && order.stage !== "cancelled" && (
        <div ref={formRef} className="mt-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap gap-1">
              {(Object.keys(FOLLOWUP_CHANNEL_META) as TradeQuoteFollowupChannel[]).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setChannel(ch)}
                  className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs font-medium transition ${
                    channel === ch
                      ? "border-[#2F567E] bg-[#2F567E] text-white"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  <ChannelIcon channel={ch} />
                  {FOLLOWUP_CHANNEL_META[ch].label}
                </button>
              ))}
            </div>
            <select
              value={markLost ? "lost" : status}
              onChange={(e) => {
                const next = e.target.value as TradeQuoteFollowupStatus;
                if (next === "lost") {
                  setMarkLost(true);
                } else {
                  setMarkLost(false);
                  setStatus(next);
                }
              }}
              className="h-7 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 outline-none focus:border-[#2F567E]"
            >
              <option value="following">跟进中</option>
              <option value="sent_quote">已发报价待回复</option>
              <option value="negotiating">议价 / 砍价中</option>
              <option value="high_intent">高意向待付款</option>
              <option value="on_hold">客户暂缓</option>
              {canMarkLost && <option value="lost">客户未成交（丢单关闭）</option>}
            </select>
            {!markLost && (
              <label className="ml-auto inline-flex items-center gap-1.5 text-xs text-slate-600">
                <span>下次跟进</span>
                <input
                  type="date"
                  value={nextDate}
                  onChange={(e) => setNextDate(e.target.value)}
                  className="h-7 rounded-md border border-slate-200 bg-white px-2 text-xs outline-none focus:border-[#2F567E]"
                />
              </label>
            )}
          </div>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <div className="min-w-0 flex-1">
              <textarea
                value={content}
                onChange={(e) => {
                  setContent(e.target.value);
                  if (localError) setLocalError("");
                }}
                rows={2}
                placeholder={
                  markLost
                    ? "必填：填写未成交 / 丢单原因（例如：价格高于竞品、客户取消项目、交期不满足）..."
                    : "必填：记录客户反馈、目标价、货期要求或下一步推进计划..."
                }
                {...requiredFieldDataAttrs(Boolean(localError) && isBlank(content), markLost && isBlank(content))}
                className={`w-full resize-none rounded-lg border px-3 py-2 text-xs text-slate-800 outline-none transition ${requiredFieldClass({
                  missing: markLost && isBlank(content),
                  error: Boolean(localError) && isBlank(content),
                })}`}
              />
              {Boolean(localError) && isBlank(content) && (
                <p className="mt-1 text-[11px] font-medium text-rose-600">{localError}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => void submitFollowup()}
              disabled={submitting}
              className={`inline-flex h-10 shrink-0 items-center justify-center gap-1.5 self-end rounded-lg px-4 text-xs font-semibold text-white disabled:opacity-50 ${
                markLost ? "bg-rose-600 hover:bg-rose-700" : "bg-[#2F567E] hover:bg-[#254566]"
              }`}
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : markLost ? (
                <XCircle className="h-3.5 w-3.5" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              {markLost ? "确认丢单" : "记录跟进"}
            </button>
          </div>
        </div>
      )}

      <div className="mt-3 space-y-2">
        {followups.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 py-5 text-center text-xs text-slate-400">
            暂无客户跟进记录，发出报价后可随时登记客户反馈并设置下次跟进提醒。
          </div>
        ) : (
          followups.map((entry) => {
            const chMeta = FOLLOWUP_CHANNEL_META[entry.channel] || FOLLOWUP_CHANNEL_META.other;
            const stMeta = FOLLOWUP_STATUS_META[entry.status] || FOLLOWUP_STATUS_META.following;
            const canDelete = canManage && (isAdminOrManager || entry.created_by === currentUserID);
            return (
              <div
                key={entry.id}
                className="rounded-lg border border-slate-100 bg-slate-50/50 px-3 py-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${chMeta.badge}`}>
                      <ChannelIcon channel={entry.channel} />
                      {chMeta.label}
                    </span>
                    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${stMeta.badge}`}>
                      {stMeta.label}
                    </span>
                    <span className="font-medium text-slate-700">{formatUserDisplayName(entry.created_by_name) || "业务员"}</span>
                    <span className="tabular-nums text-slate-400">{formatDateTime(entry.created_at)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {entry.next_followup_at && !Number.isNaN(new Date(entry.next_followup_at).getTime()) && (
                      <span className="rounded bg-white px-1.5 py-0.5 text-[10px] text-slate-500 ring-1 ring-slate-200">
                        下次跟进：{new Date(entry.next_followup_at).toLocaleDateString("zh-CN")}
                      </span>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        disabled={deletingID === entry.id}
                        onClick={() => void deleteFollowup(entry.id)}
                        className="text-slate-400 hover:text-rose-600 disabled:opacity-40"
                        title="删除该跟进记录"
                      >
                        {deletingID === entry.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                  </div>
                </div>
                <p className="mt-1.5 whitespace-pre-wrap text-slate-700 leading-relaxed">
                  {entry.content}
                </p>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

interface TradeQuoteFollowupQuickModalProps {
  order: TradeOrder;
  currentUserID?: number;
  isAdminOrManager?: boolean;
  onUpdated: (order: TradeOrder) => void;
  onClose: () => void;
  onError?: (message: string) => void;
}

export function TradeQuoteFollowupQuickModal({
  order,
  currentUserID,
  isAdminOrManager = false,
  onUpdated,
  onClose,
  onError,
}: TradeQuoteFollowupQuickModalProps) {
  const [channel, setChannel] = useState<TradeQuoteFollowupChannel>("whatsapp");
  const [status, setStatus] = useState<TradeQuoteFollowupStatus>(
    (order.followup_status && order.followup_status !== "won" && order.followup_status !== "lost"
      ? order.followup_status
      : "following") as TradeQuoteFollowupStatus,
  );
  const [nextDate, setNextDate] = useState(() => defaultDateInput(2));
  const [content, setContent] = useState("");
  const [markLost, setMarkLost] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);

  const isQuoteStage =
    order.stage === "inquiry" ||
    order.stage === "supplier_quote" ||
    order.stage === "quotation";
  const canMarkLost =
    isQuoteStage &&
    Boolean(isAdminOrManager || !currentUserID || order.owner_id === currentUserID);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, submitting]);

  const submit = async () => {
    setLocalError("");
    setSubmitted(true);
    if (!content.trim() && !markLost) {
      const msg = "请填写跟进内容";
      setLocalError(msg);
      onError?.(msg);
      focusFirstInvalidAfterRender(() => dialogRef.current);
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.post<TradeOrder>(`/trade/orders/${order.id}/followups`, {
        channel,
        status: markLost ? "lost" : status,
        content: content.trim(),
        next_followup_at: markLost ? "" : nextDate,
        mark_lost: markLost,
        lost_reason: markLost ? content.trim() : "",
      });
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "保存跟进失败");
      }
      onUpdated(res.data);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "保存跟进失败";
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-movable-dialog
      className="fixed inset-0 z-[80] flex items-end justify-center bg-slate-950/50 sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div ref={dialogRef} className="w-full max-w-lg overflow-hidden rounded-t-xl bg-white shadow-2xl sm:rounded-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">记录客户跟进</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              {order.order_no} · {order.customer_name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 p-4">
          {localError && (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {localError}
            </div>
          )}
          {order.last_followup_note && (
            <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
              <span className="font-semibold text-slate-700">上次跟进：</span>
              {order.last_followup_note}
            </div>
          )}

          <div>
            <div className="mb-1.5 text-xs font-medium text-slate-600">联系渠道</div>
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(FOLLOWUP_CHANNEL_META) as TradeQuoteFollowupChannel[]).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setChannel(ch)}
                  className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium ${
                    channel === ch
                      ? "border-[#2F567E] bg-[#2F567E] text-white"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  <ChannelIcon channel={ch} />
                  {FOLLOWUP_CHANNEL_META[ch].label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-xs font-medium text-slate-600">
              跟进状态
              <select
                value={markLost ? "lost" : status}
                onChange={(e) => {
                  const next = e.target.value as TradeQuoteFollowupStatus;
                  if (next === "lost") setMarkLost(true);
                  else {
                    setMarkLost(false);
                    setStatus(next);
                  }
                }}
                className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm text-slate-800 outline-none focus:border-[#2F567E]"
              >
                <option value="following">跟进中</option>
                <option value="sent_quote">已发报价待回复</option>
                <option value="negotiating">议价 / 砍价中</option>
                <option value="high_intent">高意向待付款</option>
                <option value="on_hold">客户暂缓</option>
                {canMarkLost && <option value="lost">客户未成交（丢单）</option>}
              </select>
            </label>
            {!markLost && (
              <label className="text-xs font-medium text-slate-600">
                下次跟进提醒日期
                <input
                  type="date"
                  value={nextDate}
                  onChange={(e) => setNextDate(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm text-slate-800 outline-none focus:border-[#2F567E]"
                />
              </label>
            )}
          </div>

          <label className="block text-xs font-medium text-slate-600">
            {markLost ? "丢单原因" : "跟进内容"}
            {!markLost && <span className="ml-0.5 text-rose-500">*</span>}
            <textarea
              value={content}
              onChange={(e) => {
                setContent(e.target.value);
                if (localError) setLocalError("");
              }}
              rows={3}
              autoFocus
              placeholder={
                markLost
                  ? "填写未成交原因，提交后该报价单将自动归档为丢单..."
                  : "例如：已发最新报价单到客户 WhatsApp，客户确认数量后周五回复..."
              }
              {...requiredFieldDataAttrs(submitted && !markLost && isBlank(content), !markLost && isBlank(content))}
              className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm text-slate-800 outline-none transition ${requiredFieldClass({
                missing: !markLost && isBlank(content),
                error: submitted && !markLost && isBlank(content),
              })}`}
            />
            {submitted && !markLost && isBlank(content) && (
              <span className="mt-1 block text-[11px] font-medium text-rose-600">请填写跟进内容</span>
            )}
          </label>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-lg border border-slate-200 px-4 text-sm text-slate-600 hover:bg-slate-50"
          >
            取消
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submit()}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-sm font-semibold text-white disabled:opacity-50 ${
              markLost ? "bg-rose-600 hover:bg-rose-700" : "bg-[#2F567E] hover:bg-[#254566]"
            }`}
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            {markLost ? "确认标记丢单" : "保存跟进"}
          </button>
        </div>
      </div>
    </div>
  );
}

interface ConvertQuoteToOrderModalProps {
  order: TradeOrder;
  paymentMethods: string[];
  onConverted: (order: TradeOrder) => void;
  onClose: () => void;
  onError?: (message: string) => void;
}

export function ConvertQuoteToOrderModal({
  order,
  paymentMethods,
  onConverted,
  onClose,
  onError,
}: ConvertQuoteToOrderModalProps) {
  const [dealDate, setDealDate] = useState(() => defaultDateInput(0));
  const [currency, setCurrency] = useState(order.currency || "USD");
  const [exchangeRate, setExchangeRate] = useState(
    order.quote_exchange_rate_cny > 0 ? String(order.quote_exchange_rate_cny) : currency === "CNY" ? "1" : "",
  );
  const [paymentMethod, setPaymentMethod] = useState(
    order.payment_method || paymentMethods[0] || "PayPal",
  );
  const [paymentFee, setPaymentFee] = useState(
    (order.payment_fee_amount || 0) > 0 ? String(order.payment_fee_amount) : "",
  );
  const [deliveryScope, setDeliveryScope] = useState<TradeDeliveryScope>(
    order.delivery_scope === "domestic" ? "domestic" : "international",
  );
  const [note, setNote] = useState("");
  const activeItems = useMemo(
    () => (order.items || []).filter((it) => !isItemExcludedFromDeal(it)),
    [order.items],
  );
  const [itemPrices, setItemPrices] = useState<Record<number, { sales: string; freight: string }>>(() => {
    const map: Record<number, { sales: string; freight: string }> = {};
    for (const it of order.items || []) {
      map[it.id] = {
        sales: it.quoted_price > 0 ? String(it.quoted_price) : it.target_price > 0 ? String(it.target_price) : "",
        freight: (it.freight_amount || 0) > 0 ? String(it.freight_amount) : "",
      };
    }
    return map;
  });
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, submitting]);

  const submit = async () => {
    setLocalError("");
    setSubmitted(true);
    if (isBlank(dealDate)) {
      const msg = "请选择成交日期";
      setLocalError(msg);
      onError?.(msg);
      focusFirstInvalidAfterRender(() => dialogRef.current);
      return;
    }
    const normalizedCur = currency.trim().toUpperCase();
    if (!normalizedCur) {
      const msg = "请填写收款币种";
      setLocalError(msg);
      onError?.(msg);
      focusFirstInvalidAfterRender(() => dialogRef.current);
      return;
    }
    let parsedRate: number | undefined;
    if (exchangeRate.trim() !== "") {
      const fx = Number(exchangeRate);
      if (!Number.isFinite(fx) || fx <= 0) {
        const msg = "结汇汇率必须为大于 0 的数字";
        setLocalError(msg);
        onError?.(msg);
        focusFirstInvalidAfterRender(() => dialogRef.current);
        return;
      }
      parsedRate = fx;
    }
    let parsedFee: number | undefined;
    if (paymentFee.trim() !== "") {
      const fee = Number(paymentFee);
      if (!Number.isFinite(fee) || fee < 0) {
        const msg = "客户手续费必须为非负数字";
        setLocalError(msg);
        onError?.(msg);
        return;
      }
      parsedFee = fee;
    }
    const itemsPayload: Array<{ order_item_id: number; sales_price?: number; freight_amount?: number }> = [];
    for (const it of activeItems) {
      const salesRaw = (itemPrices[it.id]?.sales ?? "").trim();
      const freightRaw = (itemPrices[it.id]?.freight ?? "").trim();
      const salesVal = salesRaw === "" ? it.quoted_price || 0 : Number(salesRaw);
      const freightVal = freightRaw === "" ? it.freight_amount || 0 : Number(freightRaw);
      if (!Number.isFinite(salesVal) || salesVal < 0 || !Number.isFinite(freightVal) || freightVal < 0) {
        const msg = `产品「${it.sku || it.product_name}」的销售单价或报价运费必须为非负数字`;
        setLocalError(msg);
        onError?.(msg);
        return;
      }
      itemsPayload.push({
        order_item_id: it.id,
        sales_price: salesVal,
        freight_amount: freightVal,
      });
    }
    setSubmitting(true);
    try {
      const res = await api.post<TradeOrder>(`/trade/orders/${order.id}/convert-to-order`, {
        deal_date: dealDate,
        currency: normalizedCur,
        exchange_rate_cny: parsedRate,
        payment_method: paymentMethod.trim(),
        payment_fee_amount: parsedFee,
        delivery_scope: deliveryScope,
        note: note.trim(),
        items: itemsPayload,
      });
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "转成交订单失败");
      }
      onConverted(res.data);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "转成交订单失败";
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-movable-dialog
      className="fixed inset-0 z-[85] flex items-end justify-center bg-slate-950/55 sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div ref={dialogRef} className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-xl bg-white shadow-2xl sm:rounded-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">客户已付款 · 转为正式成交订单</h3>
              <p className="text-xs text-slate-500">
                {order.order_no} · {order.customer_name}（保留全部产品、客户图片与已采纳采购价，直接进入履约流程）
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          {localError && (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {localError}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <label className="text-xs font-medium text-slate-600">
              成交日期<span className="ml-0.5 text-rose-500">*</span>
              <input
                type="date"
                value={dealDate}
                onChange={(e) => {
                  setDealDate(e.target.value);
                  if (localError) setLocalError("");
                }}
                {...requiredFieldDataAttrs(submitted && isBlank(dealDate), isBlank(dealDate))}
                className={`mt-1 h-9 w-full rounded-lg border px-2.5 text-sm outline-none transition ${requiredFieldClass({
                  missing: isBlank(dealDate),
                  error: submitted && isBlank(dealDate),
                })}`}
              />
            </label>
            <label className="text-xs font-medium text-slate-600">
              收款币种<span className="ml-0.5 text-rose-500">*</span>
              <input
                list="trade-currency-options"
                value={currency}
                onChange={(e) => {
                  const next = e.target.value.toUpperCase();
                  setCurrency(next);
                  if (localError) setLocalError("");
                  if (next === "CNY") setExchangeRate("1");
                  else if (exchangeRate.trim() === "1") setExchangeRate("");
                }}
                {...requiredFieldDataAttrs(submitted && isBlank(currency), isBlank(currency))}
                className={`mt-1 h-9 w-full rounded-lg border px-2.5 text-sm uppercase outline-none transition ${requiredFieldClass({
                  missing: isBlank(currency),
                  error: submitted && isBlank(currency),
                })}`}
              />
            </label>
            <label className="text-xs font-medium text-slate-600">
              结汇汇率（兑 CNY）
              <input
                type="number"
                step="any"
                min="0"
                value={exchangeRate}
                onChange={(e) => setExchangeRate(e.target.value)}
                placeholder={currency === "CNY" ? "1" : "如 7.20"}
                className="mt-1 h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm tabular-nums outline-none focus:border-[#2F567E]"
              />
            </label>
            <label className="text-xs font-medium text-slate-600">
              收款方式
              <input
                list="trade-payment-options"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                placeholder="PayPal / T/T / 信用卡"
                className="mt-1 h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm outline-none focus:border-[#2F567E]"
              />
            </label>
            <label className="text-xs font-medium text-slate-600">
              客户手续费（可选）
              <input
                type="number"
                step="any"
                min="0"
                value={paymentFee}
                onChange={(e) => setPaymentFee(e.target.value)}
                placeholder="0"
                className="mt-1 h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm tabular-nums outline-none focus:border-[#2F567E]"
              />
            </label>
            <label className="text-xs font-medium text-slate-600">
              发货范围
              <select
                value={deliveryScope}
                onChange={(e) => setDeliveryScope(e.target.value as TradeDeliveryScope)}
                className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm outline-none focus:border-[#2F567E]"
              >
                <option value="international">发国外（含货代/国际发货）</option>
                <option value="domestic">发国内（仅国内快递直发）</option>
              </select>
            </label>
          </div>

          {activeItems.length > 0 && (
            <div>
              <div className="mb-1.5 text-xs font-semibold text-slate-700">
                核对成交售价（可直接微调，留空则沿用报价单价）
              </div>
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-left text-slate-500">
                    <tr>
                      <th className="px-2.5 py-2">型号 / SKU</th>
                      <th className="w-16 px-2.5 py-2 text-right">数量</th>
                      <th className="w-32 px-2.5 py-2 text-right">销售单价 ({currency})</th>
                      <th className="w-28 px-2.5 py-2 text-right">报价运费 ({currency})</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeItems.map((item) => (
                      <tr key={item.id} className="border-t border-slate-100">
                        <td className="px-2.5 py-2 font-medium text-slate-800">
                          {item.sku || item.product_name}
                        </td>
                        <td className="px-2.5 py-2 text-right tabular-nums text-slate-500">
                          {item.quantity} {item.unit}
                        </td>
                        <td className="px-2.5 py-1.5">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={itemPrices[item.id]?.sales ?? ""}
                            onChange={(e) =>
                              setItemPrices((prev) => ({
                                ...prev,
                                [item.id]: { ...(prev[item.id] || { sales: "", freight: "" }), sales: e.target.value },
                              }))
                            }
                            className="h-8 w-full rounded border border-slate-200 px-2 text-right tabular-nums outline-none focus:border-[#2F567E]"
                          />
                        </td>
                        <td className="px-2.5 py-1.5">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={itemPrices[item.id]?.freight ?? ""}
                            onChange={(e) =>
                              setItemPrices((prev) => ({
                                ...prev,
                                [item.id]: { ...(prev[item.id] || { sales: "", freight: "" }), freight: e.target.value },
                              }))
                            }
                            placeholder="0"
                            className="h-8 w-full rounded border border-slate-200 px-2 text-right tabular-nums outline-none focus:border-[#2F567E]"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <label className="block text-xs font-medium text-slate-600">
            成交备注（选填）
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="如：客户已付全款 PayPal，通知采购立即下单"
              className="mt-1 h-9 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-[#2F567E]"
            />
          </label>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-lg border border-slate-200 px-4 text-sm text-slate-600 hover:bg-slate-50"
          >
            取消
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submit()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            确认转为成交订单
          </button>
        </div>
      </div>
    </div>
  );
}
