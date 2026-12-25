"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Link2,
  Loader2,
  Plus,
  Target,
  X,
} from "lucide-react";
import {
  DocumentStatusBadge,
  resolveDoctypeHref,
  usePlatform,
} from "@/components/platform";
import api from "@/lib/api";
import { isReadOnlyImpersonation } from "@/lib/auth";
import platformApi from "@/lib/erp/platformApi";
import type { ErpDocumentLink } from "@/types/erpPlatform";
import type { TradeAccessProfile, TradeOrder } from "@/types";

export interface TradeErpConnectionsStripProps {
  order: TradeOrder;
  tradeAccess?: TradeAccessProfile | null;
  readOnly?: boolean;
  onNotice?: (message: string) => void;
  onError?: (message: string) => void;
}

type TradeOrderWithBridgeFields = TradeOrder & {
  crm_opportunity_id?: number | null;
};

interface NormalizedTradeLink {
  id: number;
  peerDoctype: string;
  peerId: number;
  peerNo: string;
  peerLabel: string;
  peerHref: string;
  peerStatus?: string;
  direction: "upstream" | "downstream";
}

interface GeneratedARInvoiceLite {
  id: number;
  invoice_no: string;
  status?: string;
}

interface GeneratedAPBillLite {
  id: number;
  bill_no: string;
  supplier_name?: string;
  status?: string;
}

interface SyncAPResultLite {
  bill?: GeneratedAPBillLite;
  bills?: GeneratedAPBillLite[];
}

interface ConnectionPill {
  key: string;
  label: string;
  items: NormalizedTradeLink[];
  canCreate: boolean;
  actionLabel?: string;
  actionHref?: string;
  actionKind?: "link" | "generate_ar" | "generate_ap";
}

function normalizeTradeLink(
  link: ErpDocumentLink,
  orderId: number,
): NormalizedTradeLink {
  const isSource =
    link.source_doctype === "trade_order" && link.source_id === orderId;
  const peerDoctype =
    link.peer_doctype || (isSource ? link.target_doctype : link.source_doctype);
  const peerId = link.peer_id || (isSource ? link.target_id : link.source_id);
  const peerNo =
    link.peer_no ||
    (isSource ? link.target_no : link.source_no) ||
    `#${peerId}`;
  const fallbackDoctype =
    peerDoctype === "qc_inspection" ? "quality_inspection" : peerDoctype;
  const peerHref =
    link.peer_href || resolveDoctypeHref(fallbackDoctype, peerId);
  return {
    id: link.id,
    peerDoctype,
    peerId,
    peerNo,
    peerLabel: link.peer_label || peerDoctype,
    peerHref,
    peerStatus: link.peer_status,
    direction: link.direction || (isSource ? "downstream" : "upstream"),
  };
}

export function TradeErpConnectionsStrip({
  order,
  tradeAccess,
  readOnly = false,
  onNotice,
  onError,
}: TradeErpConnectionsStripProps) {
  const { isModuleEnabled, can, canViewPrice, canViewCost, isAdmin } =
    usePlatform();

  const financeEnabled = isModuleEnabled("finance");
  const wmsEnabled = isModuleEnabled("wms");
  const qualityEnabled = isModuleEnabled("quality");
  const supportEnabled = isModuleEnabled("support");
  const mfgEnabled = isModuleEnabled("manufacturing");
  const crmEnabled = isModuleEnabled("crm");
  const procurementEnabled = isModuleEnabled("procurement");

  const anyEnterpriseEnabled =
    financeEnabled ||
    wmsEnabled ||
    qualityEnabled ||
    supportEnabled ||
    mfgEnabled ||
    crmEnabled ||
    procurementEnabled;

  const effectiveReadOnly = Boolean(readOnly || isReadOnlyImpersonation());
  const isOrderCancelled = order.stage === "cancelled";

  const [links, setLinks] = useState<ErpDocumentLink[]>([]);
  const [loading, setLoading] = useState(false);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<"ar" | "ap" | null>(null);
  const [confirmDuplicate, setConfirmDuplicate] = useState<{
    kind: "ar" | "ap";
    label: string;
    count: number;
  } | null>(null);
  const [feedback, setFeedback] = useState<{
    tone: "success" | "error";
    text: string;
    href?: string;
    linkLabel?: string;
  } | null>(null);

  const loadSeqRef = useRef(0);

  const loadLinks = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    if (!anyEnterpriseEnabled || !order.id) {
      setLinks([]);
      return;
    }
    setLoading(true);
    try {
      const res = await platformApi.listLinks("trade_order", order.id);
      if (seq !== loadSeqRef.current) return;
      if (res.code === 0 && res.data) {
        setLinks(Array.isArray(res.data.links) ? res.data.links : []);
      }
    } catch {
      // Gracefully keep strip non-blocking if platform links endpoint is transient
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [anyEnterpriseEnabled, order.id]);

  useEffect(() => {
    if (!anyEnterpriseEnabled || !order.id) return;
    setExpandedKey(null);
    setConfirmDuplicate(null);
    setFeedback(null);
    void loadLinks();
    return () => {
      loadSeqRef.current += 1;
    };
  }, [anyEnterpriseEnabled, loadLinks, order.id]);

  const normalizedLinks = useMemo(
    () => links.map((l) => normalizeTradeLink(l, order.id)),
    [links, order.id],
  );

  // Strict RBAC & price/cost isolation derived from Platform permissions + Trade access profile
  const rbac = useMemo(() => {
    const posCodes = new Set(tradeAccess?.position_codes || []);
    const isManager = Boolean(tradeAccess?.is_manager);
    const hasSalesPosition =
      posCodes.has("sales") ||
      posCodes.has("quotation") ||
      (order.access?.can_view_customer_pricing === true &&
        order.access?.can_view_supplier_pricing === false);
    const hasPurchasePosition =
      Boolean(tradeAccess?.is_procurement_only) ||
      posCodes.has("sourcing") ||
      posCodes.has("purchasing") ||
      (order.access?.can_view_supplier_pricing === true &&
        order.access?.can_view_customer_pricing === false);

    const financeCanRead = can("finance", "read");
    const financeCanCreate = can("finance", "create") || can("finance", "write");
    const financeCanPrice = canViewPrice("finance");
    const financeCanCost = canViewCost("finance");

    const isSalesOnly =
      !isAdmin &&
      !isManager &&
      ((hasSalesPosition && !hasPurchasePosition && !financeCanCost) ||
        (financeCanPrice && !financeCanCost && order.access?.can_view_supplier_pricing === false));

    const isPurchasingOnly =
      !isAdmin &&
      !isManager &&
      ((hasPurchasePosition && !hasSalesPosition && !financeCanPrice) ||
        (financeCanCost && !financeCanPrice && order.access?.can_view_customer_pricing === false));

    const canViewCustomer = order.access?.can_view_customer !== false;
    const canViewCustomerPrice = order.access?.can_view_customer_pricing !== false;
    const canViewSupplier = order.access?.can_view_supplier !== false;
    const canViewSupplierCost = order.access?.can_view_supplier_pricing !== false;

    const canViewAR =
      financeEnabled &&
      !isPurchasingOnly &&
      canViewCustomerPrice &&
      (isAdmin ||
        isManager ||
        financeCanPrice ||
        (financeCanRead && !isPurchasingOnly) ||
        (hasSalesPosition && !hasPurchasePosition));

    const canCreateAR =
      !effectiveReadOnly &&
      !isOrderCancelled &&
      canViewAR &&
      (isAdmin || isManager || financeCanCreate);

    const canViewAP =
      financeEnabled &&
      !isSalesOnly &&
      canViewSupplierCost &&
      (isAdmin ||
        isManager ||
        financeCanCost ||
        (financeCanRead && !isSalesOnly) ||
        (hasPurchasePosition && !hasSalesPosition));

    const canCreateAP =
      !effectiveReadOnly &&
      !isOrderCancelled &&
      canViewAP &&
      (isAdmin || isManager || financeCanCreate || posCodes.has("purchasing"));

    const canViewPO =
      procurementEnabled &&
      !isSalesOnly &&
      canViewSupplier &&
      canViewSupplierCost &&
      (isAdmin ||
        isManager ||
        can("procurement", "read") ||
        (hasPurchasePosition && !hasSalesPosition));

    const canViewWms =
      wmsEnabled && (isAdmin || isManager || can("wms", "read"));
    const canCreateWms =
      !effectiveReadOnly &&
      !isOrderCancelled &&
      canViewWms &&
      (isAdmin || isManager || can("wms", "create"));

    const canViewQuality =
      qualityEnabled && (isAdmin || isManager || can("quality", "read"));
    const canCreateQuality =
      !effectiveReadOnly &&
      !isOrderCancelled &&
      canViewQuality &&
      (isAdmin || isManager || can("quality", "create"));

    const canViewSupport =
      supportEnabled &&
      !isPurchasingOnly &&
      canViewCustomer &&
      (isAdmin || isManager || can("support", "read"));
    const canCreateSupport =
      !effectiveReadOnly &&
      canViewSupport &&
      (isAdmin || isManager || can("support", "create"));

    const canViewMfg =
      mfgEnabled && (isAdmin || isManager || can("manufacturing", "read"));
    const canCreateMfg =
      !effectiveReadOnly &&
      !isOrderCancelled &&
      canViewMfg &&
      (isAdmin || isManager || can("manufacturing", "create"));

    const canViewSubcontract =
      canViewMfg && !isSalesOnly && canViewSupplier && canViewSupplierCost;

    const canViewCrm =
      crmEnabled &&
      !isPurchasingOnly &&
      canViewCustomer &&
      (isAdmin || isManager || can("crm", "read"));

    return {
      canViewAR,
      canCreateAR,
      canViewAP,
      canCreateAP,
      canViewPO,
      canViewWms,
      canCreateWms,
      canViewQuality,
      canCreateQuality,
      canViewSupport,
      canCreateSupport,
      canViewMfg,
      canCreateMfg,
      canViewSubcontract,
      canViewCrm,
    };
  }, [
    can,
    canViewCost,
    canViewPrice,
    crmEnabled,
    effectiveReadOnly,
    financeEnabled,
    isAdmin,
    isOrderCancelled,
    mfgEnabled,
    order.access,
    procurementEnabled,
    qualityEnabled,
    supportEnabled,
    tradeAccess,
    wmsEnabled,
  ]);

  const crmOrigin = useMemo(() => {
    if (!rbac.canViewCrm) return null;
    const crmLinks = normalizedLinks.filter(
      (item) =>
        item.peerDoctype === "crm_opportunity" || item.peerDoctype === "crm_lead",
    );
    const primaryLink =
      crmLinks.find((item) => item.peerDoctype === "crm_opportunity") ||
      crmLinks[0];
    const fieldOppId = Number(
      (order as TradeOrderWithBridgeFields).crm_opportunity_id || 0,
    );
    if (primaryLink) {
      return {
        label: primaryLink.peerNo || `#${primaryLink.peerId}`,
        href:
          primaryLink.peerHref ||
          `/erp/crm?tab=opportunities&id=${primaryLink.peerId}`,
      };
    }
    if (fieldOppId > 0) {
      return {
        label: `商机 #${fieldOppId}`,
        href: `/erp/crm?tab=opportunities&id=${fieldOppId}`,
      };
    }
    return null;
  }, [normalizedLinks, order, rbac.canViewCrm]);

  const pills = useMemo<ConnectionPill[]>(() => {
    const list: ConnectionPill[] = [];

    if (rbac.canViewAR) {
      list.push({
        key: "ar_invoice",
        label: "应收发票",
        items: normalizedLinks.filter(
          (l) =>
            l.peerDoctype === "ar_invoice" || l.peerDoctype === "sales_invoice",
        ),
        canCreate: rbac.canCreateAR,
        actionLabel: "一键生成",
        actionKind: "generate_ar",
      });
    }

    if (rbac.canViewAP) {
      list.push({
        key: "ap_bill",
        label: "应付账单",
        items: normalizedLinks.filter((l) => l.peerDoctype === "ap_bill"),
        canCreate: rbac.canCreateAP,
        actionLabel: "一键生成",
        actionKind: "generate_ap",
      });
    }

    if (rbac.canViewPO) {
      const poItems = normalizedLinks.filter(
        (l) => l.peerDoctype === "purchase_order",
      );
      if (poItems.length > 0) {
        list.push({
          key: "purchase_order",
          label: "采购订单",
          items: poItems,
          canCreate: false,
        });
      }
    }

    if (rbac.canViewWms) {
      list.push({
        key: "delivery_note",
        label: "销售出库单",
        items: normalizedLinks.filter((l) => l.peerDoctype === "delivery_note"),
        canCreate: rbac.canCreateWms,
        actionLabel: "去出库",
        actionHref: `/erp/stock?tab=delivery&trade_order_id=${order.id}`,
        actionKind: "link",
      });
    }

    if (rbac.canViewQuality) {
      list.push({
        key: "qc_inspection",
        label: "出货质检",
        items: normalizedLinks.filter(
          (l) =>
            l.peerDoctype === "qc_inspection" ||
            l.peerDoctype === "quality_inspection",
        ),
        canCreate: rbac.canCreateQuality,
        actionLabel: "发起质检",
        actionHref: `/erp/quality?source_type=trade_order&source_id=${order.id}`,
        actionKind: "link",
      });
    }

    if (rbac.canViewSupport) {
      list.push({
        key: "support",
        label: "售后 / RMA",
        items: normalizedLinks.filter(
          (l) =>
            l.peerDoctype === "support_ticket" ||
            l.peerDoctype === "warranty_rma",
        ),
        canCreate: rbac.canCreateSupport,
        actionLabel: "发起售后",
        actionHref: `/erp/support?trade_order_id=${order.id}`,
        actionKind: "link",
      });
    }

    if (rbac.canViewMfg) {
      list.push({
        key: "work_order",
        label: "生产工单",
        items: normalizedLinks.filter(
          (l) =>
            l.peerDoctype === "work_order" ||
            (rbac.canViewSubcontract && l.peerDoctype === "subcontract_order"),
        ),
        canCreate: rbac.canCreateMfg,
        actionLabel: "下达生产",
        actionHref: `/erp/manufacturing?trade_order_id=${order.id}`,
        actionKind: "link",
      });
    }

    return list;
  }, [normalizedLinks, order.id, rbac]);

  const executeGenerateAR = useCallback(async () => {
    if (busyAction || effectiveReadOnly) return;
    setBusyAction("ar");
    setConfirmDuplicate(null);
    setFeedback(null);
    try {
      const res = await api.post<GeneratedARInvoiceLite>(
        `/erp/finance/ar-invoices/from-trade-order/${order.id}`,
        {},
      );
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "生成应收发票失败");
      }
      const inv = res.data;
      const msg = `已一键生成应收发票 ${inv.invoice_no}`;
      setFeedback({
        tone: "success",
        text: msg,
        href: `/erp/finance?tab=ar&id=${inv.id}`,
        linkLabel: "前往财务查看",
      });
      onNotice?.(msg);
      setExpandedKey("ar_invoice");
      await loadLinks();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "生成应收发票失败";
      setFeedback({ tone: "error", text: msg });
      onError?.(msg);
    } finally {
      setBusyAction(null);
    }
  }, [busyAction, effectiveReadOnly, loadLinks, onError, onNotice, order.id]);

  const executeGenerateAP = useCallback(async () => {
    if (busyAction || effectiveReadOnly) return;
    setBusyAction("ap");
    setConfirmDuplicate(null);
    setFeedback(null);
    try {
      const res = await api.post<SyncAPResultLite>(
        `/erp/finance/ap-bills/from-trade-order/${order.id}`,
        {},
      );
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "生成应付账单失败");
      }
      const bills = Array.isArray(res.data.bills)
        ? res.data.bills
        : res.data.bill
          ? [res.data.bill]
          : [];
      const first = bills[0];
      const nos = bills
        .map((b) => b.bill_no)
        .filter(Boolean)
        .join("、");
      const msg =
        bills.length > 1
          ? `已按供应商一键生成 ${bills.length} 张应付账单（${nos}）`
          : `已一键生成应付账单 ${first?.bill_no || ""}`.trim();
      setFeedback({
        tone: "success",
        text: msg,
        href: first ? `/erp/finance?tab=ap&id=${first.id}` : "/erp/finance?tab=ap",
        linkLabel: "前往财务查看",
      });
      onNotice?.(msg);
      setExpandedKey("ap_bill");
      await loadLinks();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "生成应付账单失败";
      setFeedback({ tone: "error", text: msg });
      onError?.(msg);
    } finally {
      setBusyAction(null);
    }
  }, [busyAction, effectiveReadOnly, loadLinks, onError, onNotice, order.id]);

  const handleGenerateClick = (pill: ConnectionPill) => {
    const kind = pill.actionKind === "generate_ar" ? "ar" : "ap";
    if (pill.items.length > 0) {
      setConfirmDuplicate({
        kind,
        label: pill.label,
        count: pill.items.length,
      });
      return;
    }
    if (kind === "ar") void executeGenerateAR();
    else void executeGenerateAP();
  };

  // ZERO-BREAKAGE INVARIANT: in default foreign_trade mode (or when no permitted pills apply), render nothing!
  if (!anyEnterpriseEnabled) return null;
  if (!loading && pills.length === 0 && !crmOrigin) return null;

  const expandedPill = pills.find((p) => p.key === expandedKey) || null;

  return (
    <div className="border-b border-slate-200/80 bg-slate-50/70 px-3.5 py-2 sm:px-4">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-slate-600">
          <Link2 className="h-3.5 w-3.5 text-[#2F567E]" />
          关联单据
          {loading && <Loader2 className="h-3 w-3 animate-spin text-slate-400" />}
        </span>

        {crmOrigin && (
          <Link
            href={crmOrigin.href}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2 text-[11px] font-semibold text-sky-800 transition hover:border-sky-300 hover:bg-sky-100"
            title="查看来源 CRM 商机"
          >
            <Target className="h-3 w-3 shrink-0" />
            <span>来源商机</span>
            <span className="max-w-[110px] truncate font-mono text-[10.5px] opacity-85">
              {crmOrigin.label}
            </span>
            <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-70" />
          </Link>
        )}

        {pills.map((pill) => {
          const isExpanded = expandedKey === pill.key;
          const count = pill.items.length;
          const isBusy =
            (pill.actionKind === "generate_ar" && busyAction === "ar") ||
            (pill.actionKind === "generate_ap" && busyAction === "ap");

          return (
            <div
              key={pill.key}
              className={`inline-flex max-w-full items-center overflow-hidden rounded-lg border text-[11px] transition ${
                isExpanded
                  ? "border-[#2F567E]/45 bg-[#2F567E]/[0.08] text-[#224264]"
                  : count > 0
                    ? "border-slate-200 bg-white text-slate-700 shadow-[0_1px_1px_rgba(15,23,42,0.03)]"
                    : "border-dashed border-slate-200/90 bg-white/80 text-slate-500"
              }`}
            >
              <button
                type="button"
                onClick={() =>
                  setExpandedKey((prev) => (prev === pill.key ? null : pill.key))
                }
                className="inline-flex h-7 items-center gap-1 px-2 font-medium hover:text-slate-900"
              >
                <span className="whitespace-nowrap">{pill.label}</span>
                <span
                  className={`inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums ${
                    count > 0
                      ? "bg-[#2F567E] text-white"
                      : "bg-slate-100 text-slate-500"
                  }`}
                >
                  {count}
                </span>
                {count > 0 &&
                  (isExpanded ? (
                    <ChevronDown className="h-3 w-3 opacity-60" />
                  ) : (
                    <ChevronRight className="h-3 w-3 opacity-60" />
                  ))}
              </button>

              {pill.canCreate && pill.actionKind === "link" && pill.actionHref && (
                <Link
                  href={pill.actionHref}
                  className="inline-flex h-7 items-center gap-0.5 whitespace-nowrap border-l border-slate-200/80 px-2 font-semibold text-[#2F567E] transition hover:bg-[#2F567E] hover:text-white"
                >
                  <Plus className="h-3 w-3 shrink-0" />
                  <span>{pill.actionLabel}</span>
                </Link>
              )}

              {pill.canCreate &&
                (pill.actionKind === "generate_ar" ||
                  pill.actionKind === "generate_ap") && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handleGenerateClick(pill)}
                    className="inline-flex h-7 items-center gap-0.5 whitespace-nowrap border-l border-slate-200/80 px-2 font-semibold text-[#2F567E] transition hover:bg-[#2F567E] hover:text-white disabled:opacity-45"
                  >
                    {isBusy ? (
                      <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                    ) : (
                      <Plus className="h-3 w-3 shrink-0" />
                    )}
                    <span>{isBusy ? "生成中" : pill.actionLabel}</span>
                  </button>
                )}
            </div>
          );
        })}
      </div>

      {/* Duplicate draft/invoice confirmation strip */}
      {confirmDuplicate && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">
          <div className="flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
            <span>
              本订单已关联 {confirmDuplicate.count} 张「{confirmDuplicate.label}」，确认再次一键生成吗？
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setConfirmDuplicate(null)}
              className="h-6 rounded border border-amber-300 bg-white px-2 text-[11px] font-medium text-amber-800 hover:bg-amber-100"
            >
              取消
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => {
                if (confirmDuplicate.kind === "ar") void executeGenerateAR();
                else void executeGenerateAP();
              }}
              className="h-6 rounded bg-[#2F567E] px-2.5 text-[11px] font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
            >
              确认生成
            </button>
          </div>
        </div>
      )}

      {/* Action feedback strip */}
      {feedback && (
        <div
          className={`mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
            feedback.tone === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            {feedback.tone === "success" ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            ) : (
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-600" />
            )}
            <span className="truncate">{feedback.text}</span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {feedback.href && (
              <Link
                href={feedback.href}
                className="inline-flex items-center gap-0.5 font-semibold text-[#2F567E] hover:underline"
              >
                {feedback.linkLabel || "查看单据"}
                <ExternalLink className="h-3 w-3" />
              </Link>
            )}
            <button
              type="button"
              onClick={() => setFeedback(null)}
              aria-label="关闭提示"
              className="text-slate-400 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Expanded linked documents drawer */}
      {expandedPill && (
        <div className="mt-2 border-t border-slate-200/70 pt-2">
          {expandedPill.items.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-3 py-1.5 text-xs text-slate-500">
              <span>暂无已关联的{expandedPill.label}</span>
              {expandedPill.canCreate && expandedPill.actionKind === "link" && expandedPill.actionHref && (
                <Link
                  href={expandedPill.actionHref}
                  className="inline-flex items-center gap-1 font-semibold text-[#2F567E] hover:underline"
                >
                  <Plus className="h-3 w-3" />
                  {expandedPill.actionLabel}
                </Link>
              )}
              {expandedPill.canCreate &&
                (expandedPill.actionKind === "generate_ar" ||
                  expandedPill.actionKind === "generate_ap") && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handleGenerateClick(expandedPill)}
                    className="inline-flex items-center gap-1 font-semibold text-[#2F567E] hover:underline disabled:opacity-50"
                  >
                    <Plus className="h-3 w-3" />
                    立即{expandedPill.actionLabel}
                  </button>
                )}
            </div>
          ) : (
            <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
              {expandedPill.items.map((item) => (
                <div
                  key={`${item.id}-${item.peerDoctype}-${item.peerId}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-white px-2.5 py-1.5 text-xs transition hover:border-[#2F567E]/35"
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="shrink-0 rounded bg-slate-100 px-1 py-0.5 text-[10px] font-medium text-slate-500">
                      {item.direction === "upstream" ? "上游" : "下游"}
                    </span>
                    <span className="truncate font-mono font-semibold text-slate-800">
                      {item.peerNo}
                    </span>
                    {item.peerStatus && (
                      <DocumentStatusBadge docStatus={item.peerStatus} />
                    )}
                  </div>
                  <Link
                    href={item.peerHref}
                    className="inline-flex shrink-0 items-center gap-0.5 font-semibold text-[#2F567E] hover:underline"
                  >
                    查看
                    <ExternalLink className="h-3 w-3" />
                  </Link>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default TradeErpConnectionsStrip;
