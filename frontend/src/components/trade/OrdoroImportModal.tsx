"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Calculator, CheckCircle2, Clock, CloudDownload, KeyRound, Link2, Loader2, RefreshCw, RotateCcw, Search, Truck, X } from "lucide-react";
import api from "@/lib/api";
import { formatUserDisplayName } from "@/lib/formatUserName";
import { amountValue, sanitizeTypedNumber } from "@/lib/tradeNumbers";
import { OrdoroKeyForm } from "@/components/trade/OrdoroAccountsPanel";
import type { TradeOrdoroImportResult, TradeOrdoroPreview, TradeOrdoroRow, User } from "@/types";

const inputClass =
  "h-8 w-full rounded-md border border-slate-200 bg-white px-2 text-sm tabular-nums outline-none focus:border-[#2F567E]";

const statusLabels: Record<string, string> = {
  shipped: "已发货",
  awaiting_fulfillment: "待发货",
  cancelled: "已取消",
  dropshipment_requested: "已转代发",
};

type RowEdit = {
  import: boolean;
  deal_date: string;
  gross_amount: string;
  freight_amount: string;
};

type CustomerMode = "channel" | "ship_to";

function isReimportCandidate(row: TradeOrdoroRow) {
  return row.action === "" && Boolean(row.can_reimport);
}

function isCancelledButActiveInOrdoro(row: TradeOrdoroRow) {
  return isReimportCandidate(row) && !row.existing_in_trash && row.existing_stage === "cancelled" && row.status !== "cancelled";
}

function isLegacyPricingOrder(row: TradeOrdoroRow) {
  return isReimportCandidate(row) && !row.existing_in_trash && row.existing_stage !== "cancelled" && row.existing_pricing_mode !== "ordoro_bundled";
}

function isLocked(row: TradeOrdoroRow) {
  return row.action === "" && !row.can_reimport;
}

// Shipped orders, upgrades, re-imports, and paid awaiting_fulfillment orders carry an editable total gross amount.
function needsAmount(row: TradeOrdoroRow) {
  if (row.action === "deal" || row.action === "upgrade") return true;
  if (isReimportCandidate(row) && row.status !== "cancelled") return true;
  if (row.action === "record" && row.status !== "cancelled") {
    return true;
  }
  return false;
}

function requiresPositiveAmount(row: TradeOrdoroRow) {
  if (row.action === "deal" || row.action === "upgrade") return true;
  if (isReimportCandidate(row) && row.status !== "cancelled") return true;
  return false;
}

function splitGross(gross: number, feeIncluded: boolean, feePercent: number, freight: number) {
  const g = Math.max(0, Math.round(gross * 100) / 100);
  const pct = feeIncluded ? Math.max(0, feePercent) : 0;
  const net = pct > 0 ? Math.round((g / (1 + pct / 100)) * 100) / 100 : g;
  const fee = Math.max(0, Math.round((g - net) * 100) / 100);
  const frt = Math.max(0, Math.round(freight * 100) / 100);
  const invalidFreight = frt > net + 0.005;
  const goods = Math.max(0, Math.round((net - Math.min(frt, net)) * 100) / 100);
  return { gross: g, net, fee, freight: frt, goods, invalidFreight };
}

function editFor(row: TradeOrdoroRow): RowEdit {
  const rawGross = row.gross_amount && row.gross_amount > 0 ? row.gross_amount : row.goods_amount;
  // NEVER auto-check unshipped awaiting_fulfillment orders ("record") because Ordoro
  // does not distinguish whether PayPal payment has arrived yet; operators must
  // explicitly tick paid orders after checking PayPal/PI so unpaid orders don't enter purchase.
  // DO auto-check sync_tracking (syncing DHL/UPS/FedEx tracking onto already-imported orders).
  const autoCheck =
    (row.action === "deal" || row.action === "upgrade" || row.action === "cancel" || row.action === "sync_tracking") &&
    !row.skip &&
    !row.problems?.some((p) => p.includes("重复") || p.includes("多笔")) &&
    (!requiresPositiveAmount(row) || rawGross > 0);
  return {
    import: autoCheck,
    deal_date: row.placed_date,
    gross_amount: rawGross ? String(rawGross) : "",
    freight_amount: row.freight_amount ? String(row.freight_amount) : "",
  };
}

function money(value: number) {
  return `USD ${value.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function ActionLabel({ row }: { row: TradeOrdoroRow }) {
  switch (row.action) {
    case "deal":
      return <span className="font-medium text-emerald-700">已发货 → 直接归档完成</span>;
    case "record":
      if (row.status === "cancelled") {
        return <span className="font-medium text-slate-400">Ordoro 已取消（默认不导入）</span>;
      }
      return (
        <span className="font-semibold text-amber-700">
          待发货 · 请核实 PayPal 已收款后勾选 → 进采购中
        </span>
      );
    case "upgrade":
      return <span className="font-medium text-emerald-700">已发货：{row.existing_order_no} 转为成交</span>;
    case "cancel":
      return <span className="font-medium text-rose-700">Ordoro 已取消：{row.existing_order_no} 同步标记取消</span>;
    case "sync_tracking": {
      const carrierTrack = [row.carrier, row.tracking_number].filter(Boolean).join(" ");
      return (
        <span className="font-semibold text-[#2F567E]">
          {row.existing_tracking
            ? `更新已发货状态：${carrierTrack}（原：${row.existing_shipping_status || "待同步"}）`
            : `同步运单号：${carrierTrack} → 标记已发货`}
        </span>
      );
    }
    default:
      if (row.can_reimport) {
        if (row.existing_in_trash) {
          return <span className="font-medium text-amber-700">回收站旧单 · 可重新导入</span>;
        }
        if (isCancelledButActiveInOrdoro(row)) {
          return (
            <span className="font-semibold text-rose-700">
              ERP 已取消（{row.existing_order_no}）· Ordoro 仍{statusLabels[row.status] || row.status}
            </span>
          );
        }
        if (row.existing_pricing_mode === "ordoro_bundled" && (row.existing_gross_amount || 0) > 0) {
          return (
            <span className="font-medium text-emerald-700">
              已按总金额模板（${(row.existing_gross_amount || 0).toFixed(2)}）
            </span>
          );
        }
        return <span className="font-semibold text-amber-700">旧版单价模式 · 建议重新导入重算</span>;
      }
      return <span className="text-slate-500">{row.skip_reason || "无需导入"}</span>;
  }
}

export function OrdoroImportModal({
  users,
  canAssignOwner,
  currentUserId,
  onClose,
  onImported,
  onOpenAutoSync,
}: {
  users: User[];
  canAssignOwner: boolean;
  currentUserId?: number;
  onClose: () => void;
  onImported: () => void | Promise<void>;
  onOpenAutoSync?: () => void;
}) {
  const [since, setSince] = useState("");
  const [preview, setPreview] = useState<TradeOrdoroPreview | null>(null);
  const [edits, setEdits] = useState<Record<string, RowEdit>>({});
  const [customerMode, setCustomerMode] = useState<CustomerMode>("channel");
  const [rate, setRate] = useState("");
  const [feeIncluded, setFeeIncluded] = useState(true);
  const [feePercent, setFeePercent] = useState("5");
  const [ownerId, setOwnerId] = useState(0);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [reimportingOrder, setReimportingOrder] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<TradeOrdoroImportResult | null>(null);
  const [keyFormOpen, setKeyFormOpen] = useState(false);
  const [rowFilter, setRowFilter] = useState<"all" | "sync_tracking" | "awaiting" | "pending" | "imported">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [linkingOrder, setLinkingOrder] = useState<string | null>(null);
  const busy = loading || applying || Boolean(reimportingOrder);

  const loadPreview = useCallback(async (from: string) => {
    setLoading(true);
    setError("");
    setResult(null);
    try {
      const query = from ? `?since=${encodeURIComponent(from)}` : "";
      const response = await api.get<TradeOrdoroPreview>(`/trade/ordoro/import/preview${query}`);
      if (response.code !== 0 || !response.data) throw new Error(response.message || "读取 Ordoro 订单失败");
      const data = response.data;
      setPreview(data);
      setEdits(Object.fromEntries(data.rows.map((row) => [row.order_number, editFor(row)])));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "读取 Ordoro 订单失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPreview("");
  }, [loadPreview]);

  const updateRow = (number: string, patch: Partial<RowEdit>) =>
    setEdits((current) => ({ ...current, [number]: { ...current[number], ...patch } }));

  const rows = useMemo(() => preview?.rows || [], [preview]);
  const feePctVal = amountValue(feePercent);

  const summaryStats = useMemo(() => {
    let pendingNew = 0;
    let awaitingVerify = 0;
    let syncTrackingCount = 0;
    let pendingUpdate = 0;
    let cancelledRecoverable = 0;
    let recognizedImported = 0;
    let legacyReimportCount = 0;
    let reimportableCount = 0;
    for (const row of rows) {
      if (row.action === "deal") pendingNew += 1;
      else if (row.action === "record" && row.status !== "cancelled") {
        pendingNew += 1;
        awaitingVerify += 1;
      } else if (row.action === "sync_tracking") {
        syncTrackingCount += 1;
        pendingUpdate += 1;
      } else if (row.action === "upgrade" || row.action === "cancel") pendingUpdate += 1;
      else if (row.existing_order_no || row.match_type) recognizedImported += 1;
      if (isCancelledButActiveInOrdoro(row)) cancelledRecoverable += 1;
      if (isReimportCandidate(row)) {
        reimportableCount += 1;
        if (isLegacyPricingOrder(row) || row.existing_in_trash) legacyReimportCount += 1;
      }
    }
    return { pendingNew, awaitingVerify, syncTrackingCount, pendingUpdate, cancelledRecoverable, recognizedImported, legacyReimportCount, reimportableCount };
  }, [rows]);

  const visibleRows = useMemo(() => {
    let list = rows;
    if (rowFilter === "sync_tracking") {
      list = rows.filter((row) => row.action === "sync_tracking" && !row.skip);
    } else if (rowFilter === "awaiting") {
      list = rows.filter(
        (row) =>
          (row.action === "record" && row.status !== "cancelled" && !row.skip) ||
          isCancelledButActiveInOrdoro(row),
      );
    } else if (rowFilter === "pending") {
      list = rows.filter(
        (row) =>
          (row.action !== "" && !(row.action === "record" && row.status === "cancelled") && !row.skip) ||
          isCancelledButActiveInOrdoro(row),
      );
    } else if (rowFilter === "imported") {
      list = rows.filter((row) => Boolean(row.existing_order_no || row.match_type));
    }
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter((row) =>
      [
        row.order_number,
        row.cart_order_id,
        row.existing_order_no,
        row.ship_to_company,
        row.ship_to_name,
        row.tracking_number,
        ...(row.lines || []).flatMap((l) => [l.sku, l.product_name]),
      ]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q)),
    );
  }, [rowFilter, rows, searchQuery]);

  const linkExistingOrder = async (row: TradeOrdoroRow) => {
    if (!row.existing_order_id) return;
    setLinkingOrder(row.order_number);
    setError("");
    try {
      const res = await api.put(`/trade/orders/${row.existing_order_id}/ordoro-link`, {
        ordoro_order_number: row.order_number,
      });
      if (res.code !== 0) throw new Error(res.message || "关联失败");
      await loadPreview(since);
      await onImported();
    } catch (linkErr) {
      setError(linkErr instanceof Error ? linkErr.message : "关联失败");
    } finally {
      setLinkingOrder(null);
    }
  };

  const selectedRows = useMemo(
    () => rows.filter((row) => !isLocked(row) && edits[row.order_number]?.import),
    [edits, rows],
  );
  const visibleSelectableRows = useMemo(
    () =>
      visibleRows.filter(
        (row) => !isLocked(row) && (!requiresPositiveAmount(row) || amountValue(edits[row.order_number]?.gross_amount || "") > 0),
      ),
    [edits, visibleRows],
  );
  const selectedSyncTrackingCount = useMemo(
    () => selectedRows.filter((row) => row.action === "sync_tracking").length,
    [selectedRows],
  );
  const selectedNewCount = useMemo(
    () => selectedRows.filter((row) => !isReimportCandidate(row) && row.action !== "sync_tracking").length,
    [selectedRows],
  );
  const selectedReimportCount = useMemo(
    () => selectedRows.filter(isReimportCandidate).length,
    [selectedRows],
  );
  const selectedAmountRows = useMemo(() => selectedRows.filter(needsAmount), [selectedRows]);

  const totals = useMemo(() => {
    let gross = 0;
    let net = 0;
    let fee = 0;
    for (const row of selectedAmountRows) {
      const edit = edits[row.order_number];
      const useFee = feeIncluded && row.amount_source !== "lines";
      const calc = splitGross(amountValue(edit?.gross_amount || ""), useFee, feePctVal, amountValue(edit?.freight_amount || ""));
      gross += calc.gross;
      net += calc.net;
      fee += calc.fee;
    }
    return { gross, net, fee };
  }, [selectedAmountRows, edits, feeIncluded, feePctVal]);

  const rateValue = amountValue(rate);
  const channels = Array.from(new Set(rows.map((row) => row.sales_channel).filter(Boolean)));

  const buildOrderPayload = (row: TradeOrdoroRow, forceReimport: boolean) => {
    const edit = edits[row.order_number] || editFor(row);
    const useFee = feeIncluded && row.amount_source !== "lines";
    const calc = splitGross(amountValue(edit.gross_amount), useFee, feePctVal, amountValue(edit.freight_amount));
    const includeMoney = needsAmount(row) || forceReimport;
    return {
      order_number: row.order_number,
      deal_date: edit.deal_date || row.placed_date,
      gross_amount: includeMoney ? calc.gross : 0,
      goods_amount: includeMoney ? calc.goods : 0,
      freight_amount: includeMoney ? calc.freight : 0,
      fee_included: useFee,
      fee_percent: feePctVal,
      paid: row.status !== "cancelled",
      force_reimport: forceReimport,
    };
  };

  const syncSingleTrackingOrder = async (row: TradeOrdoroRow) => {
    if (!preview) return;
    setReimportingOrder(row.order_number);
    setError("");
    try {
      const response = await api.post<TradeOrdoroImportResult>("/trade/ordoro/import/apply", {
        since: preview.since,
        customer_mode: customerMode,
        exchange_rate: rateValue,
        fee_included: feeIncluded,
        fee_percent: feePctVal,
        owner_id: ownerId,
        orders: [buildOrderPayload(row, false)],
      });
      if (response.code !== 0 || !response.data) throw new Error(response.message || "同步运单号失败");
      const firstRow = response.data.rows?.[0];
      if (firstRow?.status === "failed") {
        throw new Error(firstRow.message || "同步运单号失败");
      }
      await loadPreview(since);
      await onImported();
    } catch (syncErr) {
      setError(syncErr instanceof Error ? syncErr.message : "同步运单号失败");
    } finally {
      setReimportingOrder(null);
    }
  };

  const reimportSingleOrder = async (row: TradeOrdoroRow) => {
    if (!preview) return;
    const edit = edits[row.order_number] || editFor(row);
    const grossVal = amountValue(edit.gross_amount);
    if (row.status !== "cancelled" && grossVal <= 0) {
      setError(`${row.order_number} 请先填写客户总付 USD 金额再重新导入`);
      return;
    }
    const useFee = feeIncluded && row.amount_source !== "lines";
    const calc = splitGross(grossVal, useFee, feePctVal, amountValue(edit.freight_amount));
    if (calc.invalidFreight) {
      setError(`${row.order_number} 拆出的运费（${calc.freight.toFixed(2)}）不能大于货款和运费小计（${calc.net.toFixed(2)}）`);
      return;
    }
    setReimportingOrder(row.order_number);
    setError("");
    try {
      const response = await api.post<TradeOrdoroImportResult>("/trade/ordoro/import/apply", {
        since: preview.since,
        customer_mode: customerMode,
        exchange_rate: rateValue,
        fee_included: feeIncluded,
        fee_percent: feePctVal,
        owner_id: ownerId,
        orders: [buildOrderPayload(row, true)],
      });
      if (response.code !== 0 || !response.data) throw new Error(response.message || "重新导入失败");
      const firstRow = response.data.rows?.[0];
      if (firstRow?.status === "failed") {
        throw new Error(firstRow.message || "重新导入失败");
      }
      await loadPreview(since);
      await onImported();
    } catch (reimportErr) {
      setError(reimportErr instanceof Error ? reimportErr.message : "重新导入失败");
    } finally {
      setReimportingOrder(null);
    }
  };

  const selectForReimport = (mode: "legacy" | "all") => {
    setRowFilter("imported");
    setEdits((current) => {
      const next = { ...current };
      for (const row of rows) {
        if (!isReimportCandidate(row)) continue;
        const match = mode === "all" || isLegacyPricingOrder(row) || Boolean(row.existing_in_trash);
        if (match) {
          next[row.order_number] = { ...(next[row.order_number] || editFor(row)), import: true };
        }
      }
      return next;
    });
  };

  const apply = async () => {
    if (!preview) return;
    if (selectedRows.length === 0) {
      setError("没有勾选要导入或重新导入的订单");
      return;
    }
    for (const row of selectedRows) {
      const edit = edits[row.order_number];
      if (requiresPositiveAmount(row) && (!edit?.deal_date || amountValue(edit.gross_amount) <= 0)) {
        setError(`${row.order_number} 需要成交日期和客户总付 USD 金额`);
        return;
      }
      if (needsAmount(row)) {
        const useFee = feeIncluded && row.amount_source !== "lines";
        const calc = splitGross(amountValue(edit.gross_amount), useFee, feePctVal, amountValue(edit.freight_amount));
        if (calc.invalidFreight) {
          setError(`${row.order_number} 拆出的运费（${calc.freight.toFixed(2)}）不能大于货款和运费小计（${calc.net.toFixed(2)}）`);
          return;
        }
      }
    }
    setApplying(true);
    setError("");
    try {
      const response = await api.post<TradeOrdoroImportResult>("/trade/ordoro/import/apply", {
        since: preview.since,
        customer_mode: customerMode,
        exchange_rate: rateValue,
        fee_included: feeIncluded,
        fee_percent: feePctVal,
        owner_id: ownerId,
        orders: selectedRows.map((row) => buildOrderPayload(row, isReimportCandidate(row))),
      });
      if (response.code !== 0 || !response.data) throw new Error(response.message || "导入失败");
      setResult(response.data);
      if (response.data.created + response.data.updated > 0) await onImported();
    } catch (applyError) {
      setError(applyError instanceof Error ? applyError.message : "导入失败");
    } finally {
      setApplying(false);
    }
  };

  const currentUser = users.find((user) => user.id === currentUserId);
  const currentUserLabel = currentUser?.username
    ? `${formatUserDisplayName(currentUser.username)}（我）`
    : "我自己";
  const ownerChoices = users.filter((user) => user.id !== currentUserId && user.status !== 0);
  const submitButtonLabel = (() => {
    if (applying) return "正在同步/导入...";
    const parts: string[] = [];
    if (selectedNewCount > 0) parts.push(`导入 ${selectedNewCount} 单`);
    if (selectedSyncTrackingCount > 0) parts.push(`同步运单 ${selectedSyncTrackingCount} 单`);
    if (selectedReimportCount > 0) parts.push(`重导重算 ${selectedReimportCount} 单`);
    return parts.length > 0 ? parts.join(" + ") : `导入 ${selectedRows.length} 单`;
  })();

  return (
    <div data-movable-dialog className="fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/45 sm:items-center sm:p-4">
      <div role="dialog" aria-label="从 Ordoro 导入订单" className="flex max-h-[92dvh] w-full max-w-[1440px] flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:max-h-[95vh] sm:rounded-xl">
        <div className="flex flex-col gap-2 border-b border-slate-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-5 sm:py-3.5">
          <div className="flex min-w-0 flex-1 items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <h2 className="truncate font-semibold text-slate-900">
                从 Ordoro 同步 / 重新导入订单{preview?.company_name ? ` · ${preview.company_name}` : ""}
              </h2>
              <p className="mt-0.5 truncate text-xs text-slate-500">
                {preview
                  ? `读取到 ${rows.length} 单（Ordoro 共 ${preview.total} 单）· 待发货单默认不自动勾选，核实 PayPal 收款后手动勾选导入采购中`
                  : "正在从 Ordoro 读取订单..."}
              </p>
            </div>
            <button type="button" onClick={onClose} disabled={applying} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-40 sm:hidden">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onOpenAutoSync && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAutoSync();
                }}
                className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-[#2F567E]/30 bg-[#2F567E]/[0.06] px-2.5 text-xs font-medium text-[#2F567E] hover:bg-[#2F567E]/12"
              >
                <Clock className="h-3.5 w-3.5 shrink-0" />
                自动定时同步
              </button>
            )}
            {currentUserId && (
              <button
                type="button"
                onClick={() => setKeyFormOpen((open) => !open)}
                className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 px-2.5 text-xs text-slate-600 hover:bg-slate-50"
              >
                <KeyRound className="h-3.5 w-3.5 shrink-0" />
                更换密钥
              </button>
            )}
            <button type="button" onClick={onClose} disabled={applying} className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-40 sm:inline-flex">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overflow-x-hidden p-3.5 sm:p-5">
          {keyFormOpen && currentUserId && (
            <div className="rounded-lg border border-slate-200 p-3">
              <OrdoroKeyForm
                userId={currentUserId}
                configured
                adminMode={false}
                onSaved={() => {
                  setKeyFormOpen(false);
                  void loadPreview(since);
                }}
              />
            </div>
          )}

          {!preview && loading && (
            <div className="flex h-44 items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-5 w-5 animate-spin" />
              正在从 Ordoro 读取订单...
            </div>
          )}

          {preview && result && <ImportResult result={result} />}

          {preview && !result && (
            <>
              <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 sm:grid-cols-2 lg:grid-cols-4">
                <label className="block text-sm">
                  <span className="mb-1 block text-xs font-medium text-slate-600">读取此日期之后下单的订单</span>
                  <div className="flex gap-1.5">
                    <input type="date" value={since} onChange={(event) => setSince(event.target.value)} className={inputClass} />
                    <button
                      type="button"
                      onClick={() => void loadPreview(since)}
                      disabled={busy}
                      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
                      读取
                    </button>
                  </div>
                  <span className="mt-0.5 block text-[11px] text-slate-400">留空读取全部订单</span>
                </label>

                <label className="block text-sm">
                  <span className="mb-1 block text-xs font-medium text-slate-600">结汇汇率（1 USD = ? CNY，可留空）</span>
                  <input
                    value={rate}
                    onChange={(event) => {
                      const next = sanitizeTypedNumber(event.target.value);
                      if (next !== null) setRate(next);
                    }}
                    placeholder="例如 7.1，留空保留原汇率"
                    inputMode="decimal"
                    className={inputClass}
                  />
                  <span className="mt-0.5 block text-[11px] text-slate-400">写清汇率即严格按该汇率折算利润</span>
                </label>

                <div className="block text-sm">
                  <span className="mb-1 block text-xs font-medium text-slate-600">PayPal 手续费反推规则</span>
                  <div className="flex h-8 items-center gap-2 rounded-md border border-slate-200 bg-white px-2.5">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-800">
                      <input
                        type="checkbox"
                        checked={feeIncluded}
                        onChange={(e) => setFeeIncluded(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      备注已含手续费
                    </label>
                    <input
                      value={feePercent}
                      disabled={!feeIncluded}
                      inputMode="decimal"
                      onChange={(e) => {
                        const clean = sanitizeTypedNumber(e.target.value);
                        if (clean !== null) setFeePercent(clean);
                      }}
                      className="h-6 w-12 rounded border border-slate-200 px-1 text-right text-xs tabular-nums disabled:bg-slate-50 disabled:text-slate-400"
                    />
                    <span className="text-xs text-slate-500">%</span>
                  </div>
                  <span className="mt-0.5 block text-[11px] text-slate-500">
                    货款及运费 = 导入总金额 ÷ {feeIncluded ? (1 + feePctVal / 100).toFixed(2) : "1.00"}（仅用于拆分）
                  </span>
                </div>

                {canAssignOwner && (ownerChoices.length > 0 || currentUser) ? (
                  <label className="block text-sm">
                    <span className="mb-1 block text-xs font-medium text-slate-600">归属业务员</span>
                    <select value={ownerId} onChange={(event) => setOwnerId(Number(event.target.value))} className={inputClass}>
                      <option value={0}>{currentUserLabel}</option>
                      {ownerChoices.map((user) => (
                        <option key={user.id} value={user.id}>
                          {formatUserDisplayName(user.username)}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <div />
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-2.5 sm:col-span-2 lg:col-span-4">
                  <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <input type="radio" checked={customerMode === "channel"} onChange={() => setCustomerMode("channel")} />
                      客户为销售渠道{channels.length > 0 ? `（${channels.join("、")}）` : ""}，收货方写在订单标题
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <input type="radio" checked={customerMode === "ship_to"} onChange={() => setCustomerMode("ship_to")} />
                      按收货公司建客户（已有客户自动匹配）
                    </label>
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-2 rounded-xl border border-[#2F567E]/20 bg-[#2F567E]/[0.04] px-3.5 py-2.5 text-xs text-slate-700">
                <Calculator className="mt-0.5 h-4 w-4 shrink-0 text-[#2F567E]" />
                <div>
                  <div className="mb-1 font-semibold text-slate-900">
                    防误导入 & 运单自动同步：Ordoro 不区分是否已收款，因此「待发货」单默认不自动勾选；但已在 Ordoro 补录 DHL / UPS / FedEx 等快递运单号的已导入订单会<strong>自动识别并勾选</strong>，一键同步运单号与「已发货」状态（保留原运费与成本，方便正常完结）。
                  </div>
                  导入总金额 = 产品报价×数量 + 报价运费 + 5% PayPal 费用；
                  <strong>实际利润 = 导入总金额 × 汇率 − 采购单价×数量 − 货代运费</strong>。
                  若此前误标记为「已取消」而 Ordoro 仍有效，直接点击行内「<strong>恢复并导入采购中</strong>」即可一键恢复！
                </div>
              </div>

              {preview.warnings.length > 0 && (
                <div className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  {preview.warnings.map((warning) => (
                    <div key={warning} className="flex items-center gap-1.5">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      {warning}
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-3 text-slate-600">
                  <span>共读取 <strong className="text-slate-900">{rows.length}</strong> 单</span>
                  {summaryStats.syncTrackingCount > 0 && (
                    <span>待同步运单 <strong className="text-[#2F567E]">{summaryStats.syncTrackingCount}</strong> 单</span>
                  )}
                  <span>待核实收款 <strong className="text-amber-700">{summaryStats.awaitingVerify}</strong> 单</span>
                  {summaryStats.pendingUpdate > summaryStats.syncTrackingCount && (
                    <span>状态同步 <strong className="text-blue-700">{summaryStats.pendingUpdate - summaryStats.syncTrackingCount}</strong> 单</span>
                  )}
                  {summaryStats.cancelledRecoverable > 0 && (
                    <span>ERP已取消可恢复 <strong className="text-rose-700">{summaryStats.cancelledRecoverable}</strong> 单</span>
                  )}
                  <span>已导入 <strong className="text-slate-900">{summaryStats.recognizedImported}</strong> 单</span>
                  {summaryStats.legacyReimportCount > 0 && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => selectForReimport("legacy")}
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                    >
                      <RotateCcw className="h-3 w-3" />
                      一键勾选旧版单价订单重导（{summaryStats.legacyReimportCount} 单）
                    </button>
                  )}
                  {summaryStats.reimportableCount > summaryStats.legacyReimportCount && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => selectForReimport("all")}
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                    >
                      <RotateCcw className="h-3 w-3" />
                      全选已导入订单重导（{summaryStats.reimportableCount} 单）
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="搜单号 / SKU / 收货公司"
                      className="h-7 w-48 rounded-lg border border-slate-200 bg-white pl-7 pr-6 text-xs text-slate-700 outline-none focus:border-[#2F567E]"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery("")}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        aria-label="清空搜索"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                    {([
                      ["all", `全部 (${rows.length})`],
                      ...(summaryStats.syncTrackingCount > 0
                        ? ([["sync_tracking", `待同步运单 (${summaryStats.syncTrackingCount})`]] as const)
                        : []),
                      ["awaiting", `待发货核实 (${summaryStats.awaitingVerify + summaryStats.cancelledRecoverable})`],
                      ["pending", `待导入/同步 (${summaryStats.pendingNew + summaryStats.pendingUpdate + summaryStats.cancelledRecoverable})`],
                      ["imported", `已导入 (${summaryStats.recognizedImported})`],
                    ] as const).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setRowFilter(key)}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                          rowFilter === key ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full min-w-[1320px] text-sm">
                  <thead className="bg-slate-50 text-left text-xs text-slate-600">
                    <tr>
                      <th className="w-10 px-2 py-2.5">
                        <input
                          type="checkbox"
                          aria-label="全选当前列表"
                          checked={visibleSelectableRows.length > 0 && visibleSelectableRows.every((row) => edits[row.order_number]?.import)}
                          onChange={(event) => {
                            const checked = event.target.checked;
                            setEdits((current) => {
                              const next = { ...current };
                              visibleSelectableRows.forEach((row) => {
                                next[row.order_number] = { ...next[row.order_number], import: checked };
                              });
                              return next;
                            });
                          }}
                        />
                      </th>
                      <th className="px-2 py-2.5">Ordoro 订单</th>
                      <th className="px-2 py-2.5">收货方 / 客户</th>
                      <th className="px-2 py-2.5">产品与数量</th>
                      <th className="w-34 px-2 py-2.5">成交日期</th>
                      <th className="w-30 px-2 py-2.5">客户总付 USD</th>
                      <th className="w-28 px-2 py-2.5">拆出运费（选填）</th>
                      <th className="w-48 px-2 py-2.5">总金额公式预览</th>
                      <th className="px-2 py-2.5">物流</th>
                      <th className="px-2 py-2.5">导入 / 重导操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row) => {
                      const edit = edits[row.order_number];
                      if (!edit) return null;
                      const locked = isLocked(row);
                      const reimportable = isReimportCandidate(row);
                      const withAmount = needsAmount(row);
                      const shipTo = row.ship_to_company || row.ship_to_name;
                      const useFee = feeIncluded && row.amount_source !== "lines";
                      const calc = splitGross(
                        amountValue(edit.gross_amount),
                        useFee,
                        feePctVal,
                        amountValue(edit.freight_amount),
                      );

                      return (
                        <tr
                          key={row.order_number}
                          className={`border-t border-slate-100 align-top ${
                            edit.import && !locked
                              ? reimportable
                                ? "bg-amber-50/40"
                                : ""
                              : "bg-slate-50/60 text-slate-500"
                          }`}
                        >
                          <td className="px-2 py-2.5">
                            <input
                              type="checkbox"
                              aria-label={`${reimportable ? "重新导入" : "导入"} ${row.order_number}`}
                              checked={edit.import && !locked}
                              disabled={locked}
                              onChange={(event) => updateRow(row.order_number, { import: event.target.checked })}
                            />
                          </td>
                          <td className="px-2 py-2.5">
                            <div className="font-mono text-xs font-semibold text-slate-800">{row.order_number}</div>
                            <div className="text-[11px] text-slate-400">{statusLabels[row.status] || row.status}</div>
                          </td>
                          <td className="max-w-52 px-2 py-2.5">
                            <div className="truncate font-medium text-slate-800" title={row.shipping_address}>
                              {shipTo}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {row.country}
                              {row.ship_to_company && row.ship_to_name ? ` · ${row.ship_to_name}` : ""}
                            </div>
                            {customerMode === "ship_to" ? (
                              row.matched_customer_id ? (
                                <div className="text-[11px] text-emerald-700">已有客户：{row.matched_customer_name}</div>
                              ) : (
                                <div className="text-[11px] text-[#2F567E]">新建客户</div>
                              )
                            ) : row.channel_customer_id ? (
                              <div className="text-[11px] text-emerald-700">客户：{row.channel_customer_name}</div>
                            ) : (
                              <div className="text-[11px] text-[#2F567E]">新建客户：{row.sales_channel || "Ordoro"}</div>
                            )}
                          </td>
                          <td className="max-w-56 px-2 py-2.5 text-xs">
                            {row.lines.map((line, index) => (
                              <div key={`${line.sku}-${index}`} className="truncate" title={line.product_name}>
                                <span className="font-mono font-medium text-slate-800">{line.sku}</span> × {line.quantity}
                              </div>
                            ))}
                          </td>
                          <td className="px-2 py-2.5">
                            {withAmount ? (
                              <input
                                type="date"
                                value={edit.deal_date}
                                disabled={locked}
                                onChange={(event) => updateRow(row.order_number, { deal_date: event.target.value })}
                                className={inputClass}
                              />
                            ) : (
                              <span className="text-xs tabular-nums">{row.placed_date}</span>
                            )}
                          </td>
                          <td className="px-2 py-2.5">
                            {withAmount ? (
                              <input
                                value={edit.gross_amount}
                                disabled={locked}
                                inputMode="decimal"
                                onChange={(event) => {
                                  const next = sanitizeTypedNumber(event.target.value);
                                  if (next !== null) updateRow(row.order_number, { gross_amount: next });
                                }}
                                className={`${inputClass} ${!locked && requiresPositiveAmount(row) && amountValue(edit.gross_amount) <= 0 ? "border-amber-400 bg-amber-50" : ""}`}
                              />
                            ) : (
                              <span className="text-xs text-slate-400">
                                {row.gross_amount ? `备注 $${row.gross_amount.toFixed(2)}` : "不导入金额"}
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-2.5">
                            {withAmount ? (
                              <input
                                value={edit.freight_amount}
                                disabled={locked}
                                inputMode="decimal"
                                placeholder="选填"
                                onChange={(event) => {
                                  const next = sanitizeTypedNumber(event.target.value);
                                  if (next !== null) updateRow(row.order_number, { freight_amount: next });
                                }}
                                className={`${inputClass} ${calc.invalidFreight ? "border-rose-400 bg-rose-50" : ""}`}
                              />
                            ) : (
                              <span className="text-xs text-slate-300">-</span>
                            )}
                          </td>
                          <td className="px-2 py-2.5 text-xs tabular-nums">
                            {withAmount && calc.gross > 0 ? (
                              <div className="leading-snug">
                                <div className="font-semibold text-[#2F567E]">
                                  收入 {money(calc.gross)}
                                  {rateValue > 0 && (
                                    <span className="ml-1 font-normal text-slate-500">
                                      (¥{(calc.gross * rateValue).toFixed(0)})
                                    </span>
                                  )}
                                </div>
                                {calc.fee > 0 && (
                                  <div className="text-[11px] text-slate-500">
                                    含 PayPal {feePctVal}%：{money(calc.fee)}
                                  </div>
                                )}
                                {calc.freight > 0 ? (
                                  <div className={`text-[11px] ${calc.invalidFreight ? "font-semibold text-rose-600" : "text-emerald-700"}`}>
                                    {calc.invalidFreight
                                      ? "运费超过小计！"
                                      : `PI参考：货 $${calc.goods.toFixed(2)} + 运 $${calc.freight.toFixed(2)}`}
                                  </div>
                                ) : (
                                  <div className="text-[10px] text-slate-500">
                                    整单总金额核算（不拆假单价）
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-300">-</span>
                            )}
                          </td>
                          <td className="px-2 py-2.5 text-xs">
                            {row.tracking_number ? (
                              <>
                                <div className="font-mono">{row.tracking_number}</div>
                                <div className="text-[11px] text-slate-400">
                                  {row.carrier}
                                  {row.ship_date ? ` · ${row.ship_date}` : ""}
                                </div>
                              </>
                            ) : (
                              <span className="text-slate-300">-</span>
                            )}
                          </td>
                          <td className="max-w-64 px-2 py-2.5 text-xs">
                            <ActionLabel row={row} />
                            {row.match_reason && (
                              <div className={`mt-0.5 ${row.existing_in_trash ? "text-amber-700" : "text-slate-500"}`}>
                                {row.match_reason}
                              </div>
                            )}
                            <div className="mt-1 flex flex-wrap gap-1">
                              {row.action === "sync_tracking" && (
                                <button
                                  type="button"
                                  onClick={() => void syncSingleTrackingOrder(row)}
                                  disabled={busy}
                                  className="inline-flex h-6 items-center gap-1 rounded bg-[#2F567E] px-2 text-[11px] font-semibold text-white transition hover:bg-[#254668] disabled:opacity-50"
                                >
                                  {reimportingOrder === row.order_number ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <Truck className="h-3 w-3" />
                                  )}
                                  立即同步运单号
                                </button>
                              )}
                              {reimportable && (
                                <button
                                  type="button"
                                  onClick={() => void reimportSingleOrder(row)}
                                  disabled={busy}
                                  className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-semibold transition disabled:opacity-50 ${
                                    isCancelledButActiveInOrdoro(row)
                                      ? "bg-emerald-600 text-white hover:bg-emerald-700"
                                      : isLegacyPricingOrder(row) || row.existing_in_trash
                                        ? "bg-amber-600 text-white hover:bg-amber-700"
                                        : "border border-[#2F567E]/30 bg-white text-[#2F567E] hover:bg-[#2F567E]/[0.06]"
                                  }`}
                                >
                                  {reimportingOrder === row.order_number ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <RotateCcw className="h-3 w-3" />
                                  )}
                                  {isCancelledButActiveInOrdoro(row)
                                    ? row.status === "shipped"
                                      ? "恢复并归档完成"
                                      : "恢复并导入采购中"
                                    : row.existing_in_trash
                                      ? "重新导入"
                                      : "重新导入（按总金额）"}
                                </button>
                              )}
                              {row.can_link_existing && row.existing_order_id && (
                                <button
                                  type="button"
                                  onClick={() => void linkExistingOrder(row)}
                                  disabled={busy || linkingOrder === row.order_number}
                                  className="inline-flex h-6 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                                >
                                  {linkingOrder === row.order_number ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <Link2 className="h-3 w-3" />
                                  )}
                                  仅关联面单
                                </button>
                              )}
                            </div>
                            {!locked && !reimportable && row.skip && row.skip_reason && <div className="text-slate-500">{row.skip_reason}</div>}
                            {!locked &&
                              row.problems.map((problem) => (
                                <div key={problem} className="text-amber-700">
                                  {problem}
                                </div>
                              ))}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div>}
        </div>

        <div className="flex flex-col gap-2 border-t border-slate-200 bg-slate-50/70 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-xs text-slate-600 sm:text-sm">
            {preview && !result && (
              <>
                已选 <strong>{selectedRows.length}</strong> 单
                {selectedReimportCount > 0 && (
                  <>（新导入 {selectedNewCount} + 重新导入 <strong className="text-amber-700">{selectedReimportCount}</strong>）</>
                )}
                ：客户总付 <strong>{money(totals.gross)}</strong> ·{" "}
                <strong className="text-[#2F567E]">货款及运费 {money(totals.net)}</strong>
                {rateValue > 0 && <>（≈ ¥{(totals.gross * rateValue).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}）</>}
                {totals.fee > 0 && <> · PayPal 手续费 {money(totals.fee)}（已计入收入）</>}
              </>
            )}
          </div>
          <div className="flex flex-wrap justify-end gap-2 pb-[env(safe-area-inset-bottom)] sm:pb-0">
            {preview && result && (
              <button
                type="button"
                onClick={() => void loadPreview(since)}
                disabled={loading}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
                返回列表继续导入
              </button>
            )}
            <button type="button" onClick={onClose} disabled={applying} className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-40">
              {result ? "完成" : "取消"}
            </button>
            {preview && !result && (
              <button
                type="button"
                onClick={() => void apply()}
                disabled={busy || selectedRows.length === 0}
                className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#2F567E] px-4 text-sm font-semibold text-white hover:bg-[#254668] disabled:opacity-40"
              >
                {applying ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudDownload className="h-4 w-4" />}
                {submitButtonLabel}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function ImportResult({ result }: { result: TradeOrdoroImportResult }) {
  const details = result.rows.filter((row) => row.message || row.status === "skipped" || row.status === "failed");
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
        <CheckCircle2 className="h-4 w-4" />
        新建 {result.created} 单
        {result.updated > 0 && `，重新导入/更新 ${result.updated} 单`}
        {result.skipped > 0 && `，跳过 ${result.skipped} 单`}
        {result.failed > 0 && `，失败 ${result.failed} 单`}
      </div>
      {details.length > 0 && (
        <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
          {details.map((row) => (
            <div key={row.order_number} className="flex gap-3 px-3 py-2">
              <span className="w-28 shrink-0 font-mono text-xs text-slate-500">{row.order_number}</span>
              <span
                className={
                  row.status === "failed"
                    ? "text-rose-700"
                    : row.status === "updated" || row.status === "created"
                      ? "text-emerald-700"
                      : "text-slate-500"
                }
              >
                {row.order_no ? `${row.order_no} · ` : ""}
                {row.message}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
