"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Ban,
  Calculator,
  ClipboardPaste,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  History,
  Link2,
  Loader2,
  Plus,
  RotateCcw,
  Scale,
  Search,
  Settings2,
  Trash2,
  TrendingUp,
  Wand2,
  X,
} from "lucide-react";
import api from "@/lib/api";
import { requiredFieldClass, requiredFieldDataAttrs } from "@/lib/formValidation";
import { QuoteSheetBindingsModal } from "@/components/trade/QuoteSheetBindingsModal";
import { QuoteSheetPickerModal } from "@/components/trade/QuoteSheetPickerModal";
import { SupplierQuoteHistoryPickerModal } from "@/components/trade/SupplierQuoteHistoryPickerModal";
import { SupplierCombobox } from "@/components/trade/SupplierCombobox";
import { SupplierInlineSelect } from "@/components/trade/SupplierInlineSelect";
import {
  SUPPLIER_QUOTE_IMPORT_COLUMNS,
  parseSupplierQuoteText,
  type ParsedQuoteRow,
} from "@/lib/supplierQuoteImport";
import {
  calculateSupplierQuotePricing,
  currentYearMonth,
  resolveMonthlyExchangeRate,
  roundMoney2,
  safeExternalHttpUrl,
} from "@/lib/tradeQuotePricing";
import { tradeItemUnavailable, tradeItemUnavailableReason } from "@/lib/tradeItems";
import type {
  TradeOrder,
  TradePricingConfig,
  TradeQuoteSheetBatchMatchResponse,
  TradeQuoteSheetBatchSummary,
  TradeQuoteSheetBinding,
  TradeQuoteSheetMatch,
  TradeSupplier,
  TradeSupplierQuoteHistoryRecord,
} from "@/types";

export interface SupplierQuoteDraft {
  order_item_id: number;
  supplier_id: number;
  /** Typed supplier that does not exist yet; the server creates it on save. */
  supplier_name: string;
  /** Clickable product/supplier URL (Taobao / Xianyu / 1688 / website). */
  supplier_link: string;
  /** Supplier cost currency (default CNY). */
  currency: string;
  /** Supplier cost unit price. */
  unit_price: string;
  /** Selling quote currency passed to salesperson/customer (default USD). */
  quote_currency: string;
  /** Exchange rate (1 quote_currency = X CNY). */
  exchange_rate: string;
  /** Markup percentage added onto cost (e.g. "15" = +15%). */
  markup_percent: string;
  /** Calculated or manually overridden selling quote unit price. */
  quoted_unit_price: string;
  /** Optional unit weight in kg. */
  weight_kg: string;
  moq: string;
  /** Exact integer number of lead-time days. */
  lead_time_days: string;
  valid_until: string;
  notes: string;
}

export interface TradeItemAvailabilityChange {
  order_item_id: number;
  unavailable: boolean;
  reason: string;
}

export const QUICK_LEAD_TIME_DAYS = [1, 3, 5, 7, 10, 14, 30];
export const QUICK_MARKUP_PERCENTS = [10, 15, 20, 25, 30];

function formatInputDate(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function supplierQuoteDraftForItem(
  itemID: number,
  pricingConfig?: TradePricingConfig | null,
  defaultQuoteCurrency = "USD",
): SupplierQuoteDraft {
  const validUntil = new Date();
  validUntil.setDate(validUntil.getDate() + 30);
  const quoteCur = (defaultQuoteCurrency || "USD").trim().toUpperCase();
  const rate = quoteCur === "CNY" ? 1 : resolveMonthlyExchangeRate(pricingConfig, quoteCur, currentYearMonth());
  const defaultMarkup = pricingConfig?.default_markup_percent ?? 15;
  return {
    order_item_id: itemID,
    supplier_id: 0,
    supplier_name: "",
    supplier_link: "",
    currency: "CNY",
    unit_price: "",
    quote_currency: quoteCur,
    exchange_rate: String(rate),
    markup_percent: String(defaultMarkup),
    quoted_unit_price: "",
    weight_kg: "",
    moq: "",
    lead_time_days: "3",
    valid_until: formatInputDate(validUntil),
    notes: "",
  };
}

export function hasDraftSupplier(draft: SupplierQuoteDraft) {
  return draft.supplier_id > 0 || draft.supplier_name.trim() !== "";
}

export function isFilledSupplierQuote(draft: SupplierQuoteDraft) {
  return draft.order_item_id > 0 && hasDraftSupplier(draft) && Number(draft.unit_price) > 0;
}

function isBlankDraft(draft: SupplierQuoteDraft) {
  return !hasDraftSupplier(draft) && !draft.unit_price.trim();
}

type Availability = Record<number, { unavailable: boolean; reason: string }>;
type Tab = "all" | "pending" | "recorded" | "unavailable";

const TABS: Array<{ key: Tab; label: string }> = [
  { key: "all", label: "全部" },
  { key: "pending", label: "未录入报价" },
  { key: "recorded", label: "已录入报价" },
  { key: "unavailable", label: "无法报价" },
];

interface SupplierQuoteBatchModalProps {
  order: TradeOrder;
  suppliers: TradeSupplier[];
  drafts: SupplierQuoteDraft[];
  onChange: (drafts: SupplierQuoteDraft[]) => void;
  editing: boolean;
  saving: boolean;
  error?: string;
  canAddItems: boolean;
  canManageQuoteSheets?: boolean;
  pricingConfig?: TradePricingConfig | null;
  onOpenPricingSettings?: () => void;
  defaultCurrency: (supplier?: TradeSupplier) => string;
  onAddItems: () => void;
  onCreateSupplier: () => void;
  onClose: () => void;
  onSave: (availability: TradeItemAvailabilityChange[], syncToSheet: boolean) => void;
}

export function SupplierQuoteBatchModal({
  order,
  suppliers,
  drafts,
  onChange,
  editing,
  saving,
  error,
  canAddItems,
  canManageQuoteSheets = false,
  pricingConfig,
  onOpenPricingSettings,
  defaultCurrency,
  onAddItems,
  onCreateSupplier,
  onClose,
  onSave,
}: SupplierQuoteBatchModalProps) {
  const items = useMemo(() => order.items || [], [order.items]);
  const itemByID = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const initialAvailability = useMemo(() => {
    const result: Availability = {};
    for (const item of items) result[item.id] = { unavailable: tradeItemUnavailable(item), reason: tradeItemUnavailableReason(item) };
    return result;
  }, [items]);
  const [availability, setAvailability] = useState<Availability>(initialAvailability);
  const savedQuoteCount = useMemo(() => {
    const counts = new Map<number, number>();
    for (const quote of order.supplier_quotes || []) counts.set(quote.order_item_id, (counts.get(quote.order_item_id) || 0) + 1);
    return counts;
  }, [order.supplier_quotes]);

  const thisMonth = useMemo(() => currentYearMonth(), []);
  const globalUsdRate = useMemo(
    () => resolveMonthlyExchangeRate(pricingConfig, "USD", thisMonth),
    [pricingConfig, thisMonth],
  );
  const [bulkSupplierID, setBulkSupplierID] = useState(0);
  const [bulkCurrency, setBulkCurrency] = useState("");
  const [bulkQuoteCurrency, setBulkQuoteCurrency] = useState("USD");
  const [bulkExchangeRate, setBulkExchangeRate] = useState(() => String(globalUsdRate));
  const [bulkMarkupPercent, setBulkMarkupPercent] = useState(() =>
    String(pricingConfig?.default_markup_percent ?? 15),
  );
  const [bulkLeadTime, setBulkLeadTime] = useState("");
  const [bulkValidUntil, setBulkValidUntil] = useState("");
  const [syncToSheet, setSyncToSheet] = useState(true);
  const [tab, setTab] = useState<Tab>("all");
  // Membership of the open tab is frozen when it is chosen: a row must not
  // vanish from "未录入" while its price is being typed.
  const [tabItems, setTabItems] = useState<Set<number> | null>(null);
  // Sync newly added items into availability & active tab filter without
  // overwriting the user's in-progress unavailability toggles.
  useEffect(() => {
    setAvailability((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const item of items) {
        if (!(item.id in next)) {
          next[item.id] = { unavailable: tradeItemUnavailable(item), reason: tradeItemUnavailableReason(item) };
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    setTabItems((prev) => {
      if (!prev) return prev;
      let added = false;
      const next = new Set(prev);
      for (const item of items) {
        if (!prev.has(item.id) && (tab === "pending" || tab === "all")) {
          next.add(item.id);
          added = true;
        }
      }
      return added ? next : prev;
    });
  }, [items, tab]);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [quoteBindings, setQuoteBindings] = useState<TradeQuoteSheetBinding[]>([]);
  const [quoteBindingsVersion, setQuoteBindingsVersion] = useState(0);
  const [batchSummaries, setBatchSummaries] = useState<Record<string, TradeQuoteSheetBatchSummary>>({});
  const [pickerDraftIndex, setPickerDraftIndex] = useState<number | null>(null);
  const [historyPickerDraftIndex, setHistoryPickerDraftIndex] = useState<number | null>(null);
  const [zoomPhotoUrl, setZoomPhotoUrl] = useState<string | null>(null);
  const [bindingsModalOpen, setBindingsModalOpen] = useState(false);

  const enabledBindings = useMemo(() => quoteBindings.filter((b) => b.enabled), [quoteBindings]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      try {
        const res = await api.get<TradeQuoteSheetBinding[]>("/trade/quote-sheets/bindings");
        if (cancelled || res.code !== 0 || !Array.isArray(res.data)) return;
        setQuoteBindings(res.data);
        const active = res.data.filter((b) => b.enabled);
        const skus = Array.from(new Set(items.map((it) => (it.sku || it.product_name || "").trim()).filter((s) => s.length >= 2)));
        if (active.length === 0 || skus.length === 0) {
          setBatchSummaries({});
          return;
        }
        const batch = await api.post<TradeQuoteSheetBatchMatchResponse>("/trade/quote-sheets/batch-match", { skus });
        if (!cancelled && batch.code === 0 && batch.data) {
          setBatchSummaries(batch.data.results || {});
        }
      } catch {
        // non-blocking helper metadata
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [items, quoteBindingsVersion]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving && pickerDraftIndex === null && historyPickerDraftIndex === null && !bindingsModalOpen) {
        if (zoomPhotoUrl) {
          e.preventDefault();
          setZoomPhotoUrl(null);
          return;
        }
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, saving, pickerDraftIndex, historyPickerDraftIndex, bindingsModalOpen, zoomPhotoUrl]);

  const recalcDraftWithPatch = (
    current: SupplierQuoteDraft,
    patch: Partial<SupplierQuoteDraft>,
    preferQuotedPrice = false,
  ): SupplierQuoteDraft => {
    const merged: SupplierQuoteDraft = { ...current, ...patch };
    const item = itemByID.get(merged.order_item_id);
    const quoteCur = (merged.quote_currency || "USD").toUpperCase();
    const rateNum =
      quoteCur === "CNY"
        ? 1
        : Number(merged.exchange_rate) > 0
          ? Number(merged.exchange_rate)
          : resolveMonthlyExchangeRate(pricingConfig, quoteCur, thisMonth);
    const costNum = Number(merged.unit_price) || 0;
    if (costNum > 0 && rateNum > 0) {
      const calc = calculateSupplierQuotePricing({
        costCurrency: merged.currency || "CNY",
        costUnitPrice: costNum,
        quoteCurrency: quoteCur,
        exchangeRate: rateNum,
        markupPercent: Number(merged.markup_percent) || 0,
        quotedUnitPrice: Number(merged.quoted_unit_price) || 0,
        preferQuotedPrice,
        quantity: item?.quantity || 1,
        config: pricingConfig,
      });
      if (preferQuotedPrice) {
        merged.markup_percent = String(calc.markupPercent);
      } else {
        merged.quoted_unit_price = calc.quotedUnitPrice > 0 ? String(calc.quotedUnitPrice) : "";
      }
    } else if (!preferQuotedPrice && patch.unit_price !== undefined && !merged.unit_price.trim()) {
      merged.quoted_unit_price = "";
    }
    return merged;
  };

  const applyQuoteMatchToDraft = (draftIndex: number, match: TradeQuoteSheetMatch) => {
    const current = drafts[draftIndex];
    if (!current) return;
    const matchedSup = match.supplier_name
      ? suppliers.find(
          (s) =>
            s.name.trim().toLowerCase() === match.supplier_name!.trim().toLowerCase() ||
            s.company_name?.trim().toLowerCase() === match.supplier_name!.trim().toLowerCase(),
        )
      : undefined;
    const noteParts = [
      match.quote_date ? `历史表 ${match.quote_date}` : "",
      match.notes || "",
    ].filter(Boolean);
    const parsedWeight = match.weight_kg ? match.weight_kg.replace(/[^\d.]/g, "") : "";
    const parsedLead = match.lead_time ? match.lead_time.replace(/[^\d]/g, "") : "";
    const nextCurrency = (match.supplier_currency || (matchedSup ? defaultCurrency(matchedSup) : current.currency) || "CNY").toUpperCase();
    const nextPrice = (match.supplier_price || 0) > 0 ? String(match.supplier_price) : current.unit_price;
    const nextDraft = recalcDraftWithPatch(current, {
      supplier_id: matchedSup ? matchedSup.id : 0,
      supplier_name: matchedSup ? "" : match.supplier_name || current.supplier_name,
      supplier_link: match.supplier_link || current.supplier_link,
      currency: nextCurrency,
      unit_price: nextPrice,
      weight_kg: parsedWeight || current.weight_kg,
      lead_time_days: parsedLead || current.lead_time_days,
      notes: current.notes.trim() || noteParts.join(" · "),
    });
    onChange(drafts.map((d, i) => (i === draftIndex ? nextDraft : d)));
    setPickerDraftIndex(null);
  };

  const applySupplierHistoryToDraft = (draftIndex: number, rec: TradeSupplierQuoteHistoryRecord) => {
    const current = drafts[draftIndex];
    if (!current) return;
    const matchedSup =
      (rec.supplier_id ? suppliers.find((s) => s.id === rec.supplier_id) : undefined) ||
      (rec.supplier_name
        ? suppliers.find(
            (s) =>
              s.name.trim().toLowerCase() === rec.supplier_name.trim().toLowerCase() ||
              s.company_name?.trim().toLowerCase() === rec.supplier_name.trim().toLowerCase(),
          )
        : undefined);
    const noteParts = [
      rec.order_no ? `参考 ${rec.order_no}` : "",
      rec.notes || "",
    ].filter(Boolean);
    const nextDraft = recalcDraftWithPatch(current, {
      supplier_id: matchedSup ? matchedSup.id : 0,
      supplier_name: matchedSup ? "" : rec.supplier_name || current.supplier_name,
      currency: (rec.currency || (matchedSup ? defaultCurrency(matchedSup) : current.currency) || "CNY").toUpperCase(),
      unit_price: rec.unit_price > 0 ? String(rec.unit_price) : current.unit_price,
      moq: rec.moq && rec.moq > 0 ? String(rec.moq) : current.moq,
      lead_time_days: rec.lead_time_days && rec.lead_time_days > 0 ? String(rec.lead_time_days) : current.lead_time_days,
      notes: current.notes.trim() || noteParts.join(" · "),
    });
    onChange(drafts.map((d, i) => (i === draftIndex ? nextDraft : d)));
    setHistoryPickerDraftIndex(null);
  };

  const draftCountByItem = useMemo(() => {
    const countsMap = new Map<number, number>();
    for (const d of drafts) {
      countsMap.set(d.order_item_id, (countsMap.get(d.order_item_id) || 0) + 1);
    }
    return countsMap;
  }, [drafts]);

  const filledItemIDs = useMemo(() => {
    const set = new Set<number>();
    for (const d of drafts) {
      if (isFilledSupplierQuote(d)) set.add(d.order_item_id);
    }
    return set;
  }, [drafts]);

  const isUnavailable = (itemID: number) => Boolean(availability[itemID]?.unavailable);
  const itemStatus = (itemID: number): Exclude<Tab, "all"> => {
    if (isUnavailable(itemID)) return "unavailable";
    if ((savedQuoteCount.get(itemID) || 0) > 0 || filledItemIDs.has(itemID)) return "recorded";
    return "pending";
  };
  const counts = { all: items.length, pending: 0, recorded: 0, unavailable: 0 };
  for (const item of items) counts[itemStatus(item.id)] += 1;

  const chooseTab = (next: Tab) => {
    setTab(next);
    setTabItems(next === "all" ? null : new Set(items.filter((item) => itemStatus(item.id) === next).map((item) => item.id)));
  };
  const rowVisible = (draft: SupplierQuoteDraft) => editing || !tabItems || tabItems.has(draft.order_item_id);

  const activeDrafts = drafts.filter((draft) => !isUnavailable(draft.order_item_id));
  const filledCount = activeDrafts.filter(isFilledSupplierQuote).length;
  const newSupplierNames = new Set(
    activeDrafts.filter((draft) => isFilledSupplierQuote(draft) && !draft.supplier_id).map((draft) => draft.supplier_name.trim().toLowerCase()),
  );
  const availabilityChanges: TradeItemAvailabilityChange[] = editing
    ? []
    : items
        .filter((item) => {
          const before = initialAvailability[item.id];
          const after = availability[item.id];
          return before && after && (before.unavailable !== after.unavailable || (after.unavailable && before.reason !== after.reason.trim()));
        })
        .map((item) => ({ order_item_id: item.id, unavailable: availability[item.id].unavailable, reason: availability[item.id].reason.trim() }));

  const update = (index: number, patch: Partial<SupplierQuoteDraft>) =>
    onChange(drafts.map((draft, draftIndex) => (draftIndex === index ? { ...draft, ...patch } : draft)));

  const updateWithPricing = (index: number, patch: Partial<SupplierQuoteDraft>, preferQuotedPrice = false) =>
    onChange(
      drafts.map((draft, draftIndex) =>
        draftIndex === index ? recalcDraftWithPatch(draft, patch, preferQuotedPrice) : draft,
      ),
    );

  const setItemAvailability = (itemID: number, unavailable: boolean, reason?: string) =>
    setAvailability((current) => ({
      ...current,
      [itemID]: { unavailable, reason: reason ?? current[itemID]?.reason ?? "" },
    }));

  const applyBulk = (onlyEmpty: boolean) => {
    const supplier = suppliers.find((candidate) => candidate.id === bulkSupplierID);
    const nextQuoteCur = (bulkQuoteCurrency || "USD").toUpperCase();
    const nextRate =
      nextQuoteCur === "CNY"
        ? "1"
        : bulkExchangeRate.trim() || String(resolveMonthlyExchangeRate(pricingConfig, nextQuoteCur, thisMonth));
    onChange(
      drafts.map((draft) => {
        if (!rowVisible(draft) || isUnavailable(draft.order_item_id)) return draft;
        if (onlyEmpty && hasDraftSupplier(draft)) return draft;
        return recalcDraftWithPatch(draft, {
          supplier_id: bulkSupplierID || draft.supplier_id,
          supplier_name: bulkSupplierID ? "" : draft.supplier_name,
          currency: bulkCurrency || (supplier ? defaultCurrency(supplier) : draft.currency),
          quote_currency: nextQuoteCur,
          exchange_rate: nextRate,
          markup_percent: bulkMarkupPercent !== "" ? bulkMarkupPercent : draft.markup_percent,
          lead_time_days: bulkLeadTime || draft.lead_time_days,
          valid_until: bulkValidUntil || draft.valid_until,
        });
      }),
    );
  };

  const parsed = useMemo(
    () => (importOpen && importText.trim() ? parseSupplierQuoteText(importText, items, suppliers) : null),
    [importOpen, importText, items, suppliers],
  );
  const importable = (parsed?.rows || []).filter((row) => !row.error);

  const applyImport = (rows: ParsedQuoteRow[]) => {
    const next = [...drafts];
    const nextAvailability = { ...availability };
    for (const row of rows) {
      if (!row.item) continue;
      const itemID = row.item.id;
      if (row.unavailable) {
        nextAvailability[itemID] = { unavailable: true, reason: row.reason };
        continue;
      }
      nextAvailability[itemID] = { unavailable: false, reason: nextAvailability[itemID]?.reason || "" };
      const supplier = row.supplierID ? suppliers.find((candidate) => candidate.id === row.supplierID) : undefined;
      const patch: Partial<SupplierQuoteDraft> = {
        supplier_id: row.supplierID,
        supplier_name: row.supplierID ? "" : row.supplierName,
        currency: row.currency || (supplier ? defaultCurrency(supplier) : "CNY"),
        unit_price: row.unitPrice,
        moq: row.moq,
        notes: row.notes,
        ...(row.leadTime ? { lead_time_days: row.leadTime } : {}),
        ...(row.validUntil ? { valid_until: row.validUntil } : {}),
      };
      const blank = next.findIndex((draft) => draft.order_item_id === itemID && isBlankDraft(draft));
      if (blank >= 0) {
        next[blank] = { ...next[blank], ...patch };
        continue;
      }
      let last = -1;
      next.forEach((draft, index) => {
        if (draft.order_item_id === itemID) last = index;
      });
      const base = last >= 0 ? next[last] : supplierQuoteDraftForItem(itemID, pricingConfig);
      const row_draft: SupplierQuoteDraft = recalcDraftWithPatch(
        {
          ...supplierQuoteDraftForItem(itemID, pricingConfig),
          lead_time_days: base.lead_time_days,
          valid_until: base.valid_until,
        },
        patch,
      );
      if (last >= 0) next.splice(last + 1, 0, row_draft);
      else next.push(row_draft);
    }
    onChange(next);
    setAvailability(nextAvailability);
    setImportOpen(false);
    setImportText("");
    chooseTab("all");
  };

  const firstRowOfItem = new Set<number>();
  const rows = drafts.map((draft, index) => {
    const first = !firstRowOfItem.has(draft.order_item_id);
    firstRowOfItem.add(draft.order_item_id);
    return { draft, index, first };
  });
  const visibleRows = rows.filter(({ draft, first }) => rowVisible(draft) && (!isUnavailable(draft.order_item_id) || first));
  const canSave = !saving && (filledCount > 0 || availabilityChanges.length > 0);

  const aggregateSummary = useMemo(() => {
    let totalCostCNY = 0;
    let totalQuotedCNY = 0;
    let totalProfitCNY = 0;
    const byQuoteCur = new Map<string, number>();
    for (const draft of activeDrafts) {
      if (!isFilledSupplierQuote(draft)) continue;
      const item = itemByID.get(draft.order_item_id);
      const qty = item?.quantity && item.quantity > 0 ? item.quantity : 1;
      const calc = calculateSupplierQuotePricing({
        costCurrency: draft.currency || "CNY",
        costUnitPrice: Number(draft.unit_price) || 0,
        quoteCurrency: draft.quote_currency || "USD",
        exchangeRate: Number(draft.exchange_rate) || 0,
        markupPercent: Number(draft.markup_percent) || 0,
        quotedUnitPrice: Number(draft.quoted_unit_price) || 0,
        quantity: qty,
        config: pricingConfig,
      });
      totalCostCNY += calc.costCNY * qty;
      totalQuotedCNY += calc.quotedUnitCNY * qty;
      totalProfitCNY += calc.profitTotalCNY;
      if (calc.quotedUnitPrice > 0) {
        byQuoteCur.set(calc.quoteCurrency, (byQuoteCur.get(calc.quoteCurrency) || 0) + calc.quotedUnitPrice * qty);
      }
    }
    return {
      totalCostCNY: roundMoney2(totalCostCNY),
      totalQuotedCNY: roundMoney2(totalQuotedCNY),
      totalProfitCNY: roundMoney2(totalProfitCNY),
      quoteTotals: Array.from(byQuoteCur.entries()).map(([cur, val]) => `${cur} ${roundMoney2(val).toLocaleString("zh-CN")}`),
    };
  }, [activeDrafts, itemByID, pricingConfig]);

  return (
    <div data-movable-dialog className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/45 sm:items-center sm:p-4">
      <div className="flex max-h-[95vh] w-full max-w-[1440px] flex-col overflow-hidden rounded-t-lg bg-white shadow-2xl sm:rounded-lg">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
          <div>
            <h2 className="font-semibold">{editing ? "修改供应商报价" : "录入采购报价（含加价利润换算）"}</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {order.order_no} · 供应商底价（默认 CNY）÷ 本月汇率 × (1 + 加价利润%) = 对客报价（默认 USD）；交期请填写确切天数，重量为选填。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50/80 px-2.5 text-xs font-semibold text-sky-900">
              <Calculator className="h-3.5 w-3.5 text-sky-700" />
              <span>
                本月全局汇率 ({thisMonth})：1 USD = <strong>{globalUsdRate}</strong> CNY
              </span>
              {onOpenPricingSettings && canManageQuoteSheets && (
                <button
                  type="button"
                  onClick={onOpenPricingSettings}
                  className="ml-1 inline-flex items-center gap-0.5 rounded bg-white px-1.5 py-0.5 text-[10px] font-bold text-[#2F567E] ring-1 ring-sky-200 hover:bg-sky-100"
                >
                  <Settings2 className="h-2.5 w-2.5" />
                  调整
                </button>
              )}
            </div>
            {canManageQuoteSheets && (
              <button
                type="button"
                onClick={() => setBindingsModalOpen(true)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-teal-200 bg-teal-50/70 px-2.5 text-xs font-semibold text-teal-800 hover:bg-teal-100"
              >
                <Link2 className="h-3.5 w-3.5" />
                {enabledBindings.length > 0 ? `已关联 ${enabledBindings.length} 张报价表` : "关联报价表"}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100"
              title="关闭"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {!editing && (
          <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
            <div className="flex flex-wrap items-end gap-2">
              <div className="w-56 text-xs font-medium text-slate-600">
                统一供应商
                <div className="mt-1 flex gap-1">
                  <div className="min-w-0 flex-1">
                    <SupplierCombobox
                      suppliers={suppliers}
                      value={bulkSupplierID}
                      onChange={(supplierID, supplier) => {
                        setBulkSupplierID(supplierID);
                        setBulkCurrency(defaultCurrency(supplier));
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={onCreateSupplier}
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white"
                    title="新增供应商（填写完整资料）"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <label className="w-20 text-xs font-medium text-slate-600">
                成本币种
                <select
                  value={bulkCurrency}
                  onChange={(event) => setBulkCurrency(event.target.value)}
                  className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-1.5 text-xs font-semibold outline-none"
                >
                  <option value="">默认</option>
                  <option value="CNY">CNY</option>
                  <option value="USD">USD</option>
                  <option value="EUR">EUR</option>
                  <option value="HKD">HKD</option>
                </select>
              </label>
              <label className="w-22 text-xs font-medium text-slate-600">
                对外币种
                <select
                  value={bulkQuoteCurrency}
                  onChange={(event) => {
                    const nextCur = event.target.value;
                    setBulkQuoteCurrency(nextCur);
                    setBulkExchangeRate(
                      nextCur === "CNY" ? "1" : String(resolveMonthlyExchangeRate(pricingConfig, nextCur, thisMonth)),
                    );
                  }}
                  className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-1.5 text-xs font-semibold text-[#2F567E] outline-none"
                >
                  <option value="USD">USD $</option>
                  <option value="CNY">CNY ¥</option>
                  <option value="EUR">EUR €</option>
                  <option value="GBP">GBP £</option>
                </select>
              </label>
              <label className="w-20 text-xs font-medium text-slate-600">
                汇率
                <input
                  type="number"
                  step="any"
                  min="0"
                  disabled={bulkQuoteCurrency === "CNY"}
                  value={bulkQuoteCurrency === "CNY" ? "1" : bulkExchangeRate}
                  onChange={(event) => setBulkExchangeRate(event.target.value)}
                  className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-2 text-right font-mono text-xs outline-none disabled:bg-slate-100"
                />
              </label>
              <label className="w-22 text-xs font-medium text-slate-600">
                加价利润%
                <input
                  type="number"
                  step="any"
                  value={bulkMarkupPercent}
                  onChange={(event) => setBulkMarkupPercent(event.target.value)}
                  className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-2 text-right font-mono text-xs font-bold text-emerald-700 outline-none"
                  placeholder="15"
                />
              </label>
              <label className="w-22 text-xs font-medium text-slate-600">
                交期(天)
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={bulkLeadTime}
                  onChange={(event) => setBulkLeadTime(event.target.value.replace(/[^\d]/g, ""))}
                  placeholder="确切天"
                  className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-2 text-right font-mono text-xs outline-none"
                />
              </label>
              <label className="w-32 text-xs font-medium text-slate-600">
                有效期至
                <input
                  type="date"
                  value={bulkValidUntil}
                  onChange={(event) => setBulkValidUntil(event.target.value)}
                  className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs"
                />
              </label>
              <button
                type="button"
                onClick={() => applyBulk(false)}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-700"
              >
                <Wand2 className="h-3.5 w-3.5" />
                应用到当前列表
              </button>
              <button
                type="button"
                onClick={() => applyBulk(true)}
                className="h-10 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
              >
                仅填空白行
              </button>
              <div className="ml-auto flex gap-2">
                <button
                  type="button"
                  onClick={() => setImportOpen((current) => !current)}
                  className={`inline-flex h-10 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold ${importOpen ? "border-sky-300 bg-sky-50 text-sky-700" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"}`}
                >
                  <ClipboardPaste className="h-3.5 w-3.5" />
                  批量导入
                </button>
                {canAddItems && (
                  <button
                    type="button"
                    onClick={onAddItems}
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-emerald-200 bg-white px-3 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    添加产品
                  </button>
                )}
              </div>
            </div>

            {importOpen && (
              <div className="mt-3 rounded-lg border border-sky-200 bg-white p-3" data-supplier-quote-import>
                <div className="text-xs text-slate-600">
                  从 Excel / WPS 复制后直接粘贴，每行一条报价。可带表头（列顺序随意），不带表头时按顺序：
                  <span className="font-semibold text-slate-800"> {SUPPLIER_QUOTE_IMPORT_COLUMNS.join(" · ")}</span>
                  。产品按 SKU 或品名匹配；供应商按名称匹配，没有的保存时自动新增；单价或状态写「无法报价 / 缺货 / 停产」即标记无法报价。
                </div>
                <textarea
                  value={importText}
                  onChange={(event) => setImportText(event.target.value)}
                  placeholder={"SKU\t供应商\t单价\t币种\tMOQ\t交期\t有效期\t备注\nA-001\t华强电子\t12.5\tCNY\t100\t7\t2026-12-31\t含税\nA-002\t\t无法报价"}
                  className="mt-2 h-32 w-full resize-y rounded-md border border-slate-200 p-2 font-mono text-xs outline-none focus:border-sky-400"
                />
                {parsed && (
                  <div className="mt-2 max-h-48 overflow-auto rounded-md border border-slate-100">
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 bg-slate-50 text-left text-slate-500">
                        <tr>
                          <th className="px-2 py-1">行</th>
                          <th className="px-2 py-1">产品</th>
                          <th className="px-2 py-1">供应商</th>
                          <th className="px-2 py-1 text-right">单价</th>
                          <th className="px-2 py-1">交期 / 有效期</th>
                          <th className="px-2 py-1">结果</th>
                        </tr>
                      </thead>
                      <tbody>
                        {parsed.rows.map((row) => (
                          <tr key={row.source} className={`border-t border-slate-100 ${row.error ? "bg-rose-50/60" : ""}`}>
                            <td className="px-2 py-1 text-slate-400">{row.source}</td>
                            <td className="px-2 py-1">{row.item ? row.item.sku || row.item.product_name : row.itemText || "-"}</td>
                            <td className="px-2 py-1">
                              {row.unavailable ? (
                                <span className="text-slate-400">-</span>
                              ) : (
                                <>
                                  {row.supplierName || "-"}
                                  {row.supplierIsNew && <span className="ml-1 rounded bg-amber-100 px-1 text-[10px] font-semibold text-amber-700">新</span>}
                                </>
                              )}
                            </td>
                            <td className="px-2 py-1 text-right tabular-nums">{row.unavailable ? "-" : `${row.currency || ""} ${row.unitPrice}`}</td>
                            <td className="px-2 py-1 text-slate-500">{[row.leadTime && `${row.leadTime} 天`, row.validUntil].filter(Boolean).join(" · ") || "-"}</td>
                            <td className="px-2 py-1">
                              {row.error ? (
                                <span className="text-rose-600">{row.error}</span>
                              ) : row.unavailable ? (
                                <span className="text-amber-700">无法报价：{row.reason}</span>
                              ) : (
                                <span className="text-emerald-700">可导入</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-500">
                    {parsed
                      ? `${parsed.headerDetected ? "已识别表头 · " : ""}共 ${parsed.rows.length} 行，可导入 ${importable.length} 行${parsed.rows.length - importable.length ? `，${parsed.rows.length - importable.length} 行有问题将跳过` : ""}`
                      : "粘贴后会先预览，确认无误再导入到下方表格。"}
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setImportOpen(false);
                        setImportText("");
                      }}
                      className="h-8 rounded-md border border-slate-200 px-3 text-xs"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={importable.length === 0}
                      onClick={() => applyImport(importable)}
                      className="h-8 rounded-md bg-sky-600 px-3 text-xs font-semibold text-white disabled:opacity-40"
                    >
                      导入 {importable.length} 行到表格
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div className="mt-3 flex flex-wrap gap-1.5" role="tablist" aria-label="按报价状态筛选">
              {TABS.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  role="tab"
                  aria-selected={tab === option.key}
                  onClick={() => chooseTab(option.key)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold ${
                    tab === option.key ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {option.label}
                  <span className={`rounded-full px-1.5 text-[11px] ${tab === option.key ? "bg-white/20" : "bg-slate-100 text-slate-500"}`}>
                    {counts[option.key]}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {error && (
          <div role="alert" className="mx-4 mt-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full min-w-[1280px] border-collapse text-sm">
            <thead className="sticky top-0 z-10 bg-white text-left text-xs text-slate-500 shadow-[0_1px_0_#e2e8f0]">
              <tr>
                <th className="w-9 px-2 py-2 text-center">#</th>
                <th className="min-w-[175px] px-2 py-2">SKU / 询价数量</th>
                <th className="min-w-[215px] px-2 py-2">供应商 & 商品链接</th>
                <th className="w-36 px-2 py-2">供应商底价</th>
                <th className="w-36 px-2 py-2">对外币种 & 汇率</th>
                <th className="min-w-[235px] px-2 py-2">加价% → 对客报价 / 实时利润</th>
                <th className="w-36 px-2 py-2">确切交期 / 重量</th>
                <th className="min-w-[145px] px-2 py-2">备注 / 有效期</th>
                <th className="w-20 px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {visibleRows.length === 0 && (
                <tr>
                  <td colSpan={9} className="h-24 text-center text-sm text-slate-400">
                    {tab === "pending" ? "所有产品都已录入报价或标记无法报价" : "当前分类没有产品"}
                  </td>
                </tr>
              )}
              {visibleRows.map(({ draft, index, first }) => {
                const item = itemByID.get(draft.order_item_id);
                const unavailable = isUnavailable(draft.order_item_id);
                const filled = isFilledSupplierQuote(draft);
                const saved = savedQuoteCount.get(draft.order_item_id) || 0;
                return (
                  <tr
                    key={index}
                    data-quote-row={draft.order_item_id}
                    className={`border-t border-slate-100 align-middle ${unavailable ? "bg-slate-50" : filled ? "bg-emerald-50/40" : ""}`}
                  >
                    <td className="px-2 py-1.5 text-center text-xs font-semibold text-slate-400">{first ? item?.line_no || index + 1 : ""}</td>
                    <td className="px-2 py-1.5">
                      {editing ? (
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-2">
                            {item && item.images && item.images.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setZoomPhotoUrl(item.images![0].url || item.images![0].thumbnail_url)}
                                className="relative h-8 w-8 shrink-0 overflow-hidden rounded-md border border-slate-200 bg-slate-50"
                                title="查看客户产品参考图"
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={item.images[0].thumbnail_url || item.images[0].url}
                                  alt={item.sku || item.product_name}
                                  className="h-full w-full object-cover"
                                />
                              </button>
                            )}
                            <select
                              value={draft.order_item_id}
                              onChange={(event) => update(index, { order_item_id: Number(event.target.value) })}
                              className="h-8 min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2"
                            >
                              {items.map((candidate) => (
                                <option key={candidate.id} value={candidate.id}>
                                  {candidate.line_no}. {candidate.sku || candidate.product_name}
                                </option>
                              ))}
                            </select>
                          </div>
                          {item && (
                            <div className="flex flex-wrap items-center gap-1 text-xs">
                              <button
                                type="button"
                                onClick={() => setHistoryPickerDraftIndex(index)}
                                className="inline-flex items-center gap-1 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-100"
                              >
                                <History className="h-2.5 w-2.5" />
                                历史采购价
                              </button>
                              {enabledBindings.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setPickerDraftIndex(index)}
                                  className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-slate-200"
                                >
                                  <Search className="h-2.5 w-2.5" />
                                  查报价表
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className={first ? "flex items-start gap-2" : "pl-3 text-slate-400"}>
                          {first && item && item.images && item.images.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setZoomPhotoUrl(item.images![0].url || item.images![0].thumbnail_url)}
                              className="relative mt-0.5 h-10 w-10 shrink-0 overflow-hidden rounded-md border border-slate-200 bg-slate-50"
                              title="查看客户产品参考图"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={item.images[0].thumbnail_url || item.images[0].url}
                                alt={item.sku || item.product_name}
                                className="h-full w-full object-cover"
                              />
                              {item.images.length > 1 && (
                                <span className="absolute bottom-0 right-0 rounded-tl bg-slate-900/75 px-1 text-[9px] font-semibold text-white">
                                  +{item.images.length - 1}
                                </span>
                              )}
                            </button>
                          )}
                          <div className="min-w-0 flex-1">
                          <div className={`font-medium ${unavailable ? "text-slate-400 line-through" : "text-slate-800"}`}>
                            {first ? item?.sku || item?.product_name || "-" : "↳ 同 SKU 另一家"}
                          </div>
                          {first && item && (
                            <div className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-slate-400">
                              <span>
                                {item.quantity} {item.unit}
                                {item.specification ? ` · ${item.specification}` : ""}
                              </span>
                              {saved > 0 && (
                                <span className="rounded bg-sky-50 px-1 text-[10px] font-semibold text-sky-700" title="该产品已保存的供应商报价">
                                  已有 {saved} 家
                                </span>
                              )}
                              {!unavailable && (
                                <button
                                  type="button"
                                  onClick={() => setHistoryPickerDraftIndex(index)}
                                  className="inline-flex items-center gap-1 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-100"
                                  title="查询历史采购报价与过往订单采购价"
                                >
                                  <History className="h-2.5 w-2.5" />
                                  历史采购价
                                </button>
                              )}
                              {enabledBindings.length > 0 && !unavailable && (() => {
                                const skuText = (item.sku || item.product_name || "").trim();
                                const sum = skuText ? batchSummaries[skuText] : undefined;
                                return (
                                  <button
                                    type="button"
                                    onClick={() => setPickerDraftIndex(index)}
                                    className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold transition ${
                                      sum && sum.match_count > 0
                                        ? "bg-teal-50 text-teal-700 ring-1 ring-teal-200 hover:bg-teal-100"
                                        : "bg-slate-100 text-slate-500 hover:bg-slate-200 hover:text-slate-700"
                                    }`}
                                    title="从关联历史报价表选择供应商与价格"
                                  >
                                    {sum && sum.match_count > 0 ? (
                                      <>
                                        <FileSpreadsheet className="h-2.5 w-2.5" />
                                        报价表 {sum.match_count}条
                                        {sum.min_supplier_price ? ` · ¥${sum.min_supplier_price}` : ""}
                                      </>
                                    ) : (
                                      <>
                                        <Search className="h-2.5 w-2.5" />
                                        查报价表
                                      </>
                                    )}
                                  </button>
                                );
                              })()}
                            </div>
                          )}
                          </div>
                        </div>
                      )}
                    </td>
                    {unavailable ? (
                      <td colSpan={6} className="px-2 py-2">
                        <div className="flex items-center gap-2">
                          <span className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-amber-100 px-2 text-xs font-semibold text-amber-800">
                            <Ban className="h-3 w-3" />
                            无法报价
                          </span>
                          <input
                            value={availability[draft.order_item_id]?.reason || ""}
                            onChange={(event) => setItemAvailability(draft.order_item_id, true, event.target.value)}
                            placeholder="原因（选填）：缺货、停产、找不到货源…"
                            maxLength={200}
                            className="h-8 min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 text-sm outline-none focus:border-sky-400"
                          />
                        </div>
                      </td>
                    ) : (() => {
                      const validRowLink = safeExternalHttpUrl(draft.supplier_link);
                      const rowQty = item?.quantity && item.quantity > 0 ? item.quantity : 1;
                      const needsQuoteOnRow = saved === 0 || !isBlankDraft(draft);
                      const supplierMissing = needsQuoteOnRow && !hasDraftSupplier(draft);
                      const priceMissing = needsQuoteOnRow && !(Number(draft.unit_price) > 0);
                      const quoteRateMissing =
                        !isBlankDraft(draft) &&
                        (draft.quote_currency || "USD") !== "CNY" &&
                        !(Number(draft.exchange_rate) > 0);
                      const rowCalc =
                        Number(draft.unit_price) > 0
                          ? calculateSupplierQuotePricing({
                              costCurrency: draft.currency || "CNY",
                              costUnitPrice: Number(draft.unit_price) || 0,
                              quoteCurrency: draft.quote_currency || "USD",
                              exchangeRate: Number(draft.exchange_rate) || 0,
                              markupPercent: Number(draft.markup_percent) || 0,
                              quotedUnitPrice: Number(draft.quoted_unit_price) || 0,
                              quantity: rowQty,
                              config: pricingConfig,
                            })
                          : null;
                      return (
                      <>
                        {/* Supplier Name + Clickable Product/Supplier Link */}
                        <td className="px-2 py-2 align-top">
                          <SupplierInlineSelect
                            suppliers={suppliers}
                            value={draft.supplier_id}
                            pendingName={draft.supplier_name}
                            missing={supplierMissing}
                            onChange={(supplierID, supplier) =>
                              updateWithPricing(index, {
                                supplier_id: supplierID,
                                supplier_name: "",
                                currency: supplier ? defaultCurrency(supplier) : draft.currency,
                              })
                            }
                            onUseName={(name) => {
                              const match = suppliers.find(
                                (supplier) => supplier.name.trim().toLowerCase() === name.toLowerCase() || supplier.company_name?.trim().toLowerCase() === name.toLowerCase(),
                              );
                              updateWithPricing(
                                index,
                                match
                                  ? { supplier_id: match.id, supplier_name: "", currency: defaultCurrency(match) }
                                  : { supplier_id: 0, supplier_name: name },
                              );
                            }}
                          />
                          <div className="mt-1 flex items-center gap-1">
                            <div className="relative min-w-0 flex-1">
                              <Link2 className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400" />
                              <input
                                type="url"
                                value={draft.supplier_link}
                                onChange={(event) => update(index, { supplier_link: event.target.value })}
                                placeholder="商品/供应商链接 https://..."
                                className="h-7 w-full rounded-md border border-slate-200 bg-white pl-6 pr-2 text-[11px] text-slate-700 outline-none focus:border-[#2F567E]"
                              />
                            </div>
                            {validRowLink && (
                              <a
                                href={validRowLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-sky-200 bg-sky-50 text-[#2F567E] hover:bg-sky-100"
                                title={`打开链接：${validRowLink}`}
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                            )}
                          </div>
                        </td>

                        {/* Supplier Cost Currency & Unit Price */}
                        <td className="px-2 py-2 align-top">
                          <div className="flex gap-1">
                            <select
                              value={draft.currency || "CNY"}
                              onChange={(event) => updateWithPricing(index, { currency: event.target.value })}
                              className="h-8 w-16 shrink-0 rounded-md border border-slate-200 bg-white px-1 text-xs font-semibold outline-none focus:border-sky-400"
                            >
                              <option value="CNY">CNY</option>
                              <option value="USD">USD</option>
                              <option value="EUR">EUR</option>
                              <option value="HKD">HKD</option>
                            </select>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={draft.unit_price}
                              onChange={(event) => updateWithPricing(index, { unit_price: event.target.value })}
                              {...requiredFieldDataAttrs(false, priceMissing)}
                              className={`h-8 min-w-0 flex-1 rounded-md border px-2 text-right font-mono text-xs font-bold tabular-nums outline-none transition ${requiredFieldClass({
                                missing: priceMissing,
                                normalClass: "border-slate-200 bg-white focus:border-sky-400",
                              })}`}
                              placeholder="必填底价"
                            />
                          </div>
                          <div className="mt-1 flex items-center gap-1 text-[10px] text-slate-400">
                            <span>MOQ</span>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={draft.moq}
                              onChange={(event) => update(index, { moq: event.target.value })}
                              placeholder="选填"
                              className="h-6 w-16 rounded border border-slate-200 bg-white px-1.5 text-right font-mono text-[11px] text-slate-600 outline-none focus:border-sky-400"
                            />
                          </div>
                        </td>

                        {/* Quote Currency (default USD) + Exchange Rate */}
                        <td className="px-2 py-2 align-top">
                          <div className="flex gap-1">
                            <select
                              value={draft.quote_currency || "USD"}
                              onChange={(event) => {
                                const nextCur = event.target.value;
                                const nextRate =
                                  nextCur === "CNY"
                                    ? "1"
                                    : String(resolveMonthlyExchangeRate(pricingConfig, nextCur, thisMonth));
                                updateWithPricing(index, {
                                  quote_currency: nextCur,
                                  exchange_rate: nextRate,
                                });
                              }}
                              className="h-8 w-16 shrink-0 rounded-md border border-slate-200 bg-white px-1 text-xs font-bold text-[#2F567E] outline-none focus:border-[#2F567E]"
                            >
                              <option value="USD">USD</option>
                              <option value="CNY">CNY</option>
                              <option value="EUR">EUR</option>
                              <option value="GBP">GBP</option>
                            </select>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              disabled={(draft.quote_currency || "USD") === "CNY"}
                              value={(draft.quote_currency || "USD") === "CNY" ? "1" : draft.exchange_rate}
                              onChange={(event) => updateWithPricing(index, { exchange_rate: event.target.value })}
                              {...requiredFieldDataAttrs(false, quoteRateMissing)}
                              className={`h-8 min-w-0 flex-1 rounded-md border px-2 text-right font-mono text-xs tabular-nums outline-none transition disabled:bg-slate-100 ${requiredFieldClass({
                                missing: quoteRateMissing,
                                disabled: (draft.quote_currency || "USD") === "CNY",
                                normalClass: "border-slate-200 bg-white focus:border-[#2F567E]",
                              })}`}
                              placeholder="汇率"
                              title="1 报价币种 = ? CNY"
                            />
                          </div>
                          {rowCalc && rowCalc.quoteCurrency !== "CNY" && (
                            <div className="mt-1 text-[10px] tabular-nums text-slate-400">
                              折合底价 {rowCalc.quoteCurrency} {rowCalc.baseCostInQuote.toLocaleString("zh-CN")}
                            </div>
                          )}
                        </td>

                        {/* Markup % <-> Quoted Unit Price + Real-time Profit */}
                        <td className="px-2 py-2 align-top">
                          <div className="flex items-center gap-1">
                            <div className="relative w-20 shrink-0">
                              <input
                                type="number"
                                step="any"
                                value={draft.markup_percent}
                                onChange={(event) =>
                                  updateWithPricing(index, { markup_percent: event.target.value }, false)
                                }
                                className="h-8 w-full rounded-md border border-emerald-300 bg-white pl-2 pr-5 text-right font-mono text-xs font-bold text-emerald-700 outline-none focus:border-emerald-500"
                                placeholder="15"
                                title="加价利润百分比（如 15 代表 ×1.15）"
                              />
                              <span className="pointer-events-none absolute inset-y-0 right-1.5 flex items-center text-[10px] font-bold text-emerald-600">
                                %
                              </span>
                            </div>
                            <span className="text-[11px] text-slate-400">→</span>
                            <div className="relative min-w-0 flex-1">
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={draft.quoted_unit_price}
                                onChange={(event) =>
                                  updateWithPricing(index, { quoted_unit_price: event.target.value }, true)
                                }
                                className="h-8 w-full rounded-md border border-[#2F567E]/35 bg-white px-2 text-right font-mono text-xs font-extrabold text-[#2F567E] outline-none focus:border-[#2F567E]"
                                placeholder={`对客价 ${draft.quote_currency || "USD"}`}
                                title="修改对客报价会自动反算加价利润%"
                              />
                            </div>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            {QUICK_MARKUP_PERCENTS.map((pct) => (
                              <button
                                key={pct}
                                type="button"
                                onClick={() =>
                                  updateWithPricing(index, { markup_percent: String(pct) }, false)
                                }
                                className={`rounded px-1 py-0.2 text-[10px] font-semibold ${
                                  Number(draft.markup_percent) === pct
                                    ? "bg-emerald-600 text-white"
                                    : "bg-slate-100 text-slate-500 hover:bg-emerald-50 hover:text-emerald-700"
                                }`}
                              >
                                +{pct}%
                              </button>
                            ))}
                          </div>
                          {rowCalc && rowCalc.quotedUnitPrice > 0 && (
                            <div
                              className={`mt-1 inline-flex flex-wrap items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums ${
                                rowCalc.profitUnitCNY >= 0
                                  ? "bg-emerald-50 text-emerald-800"
                                  : "bg-rose-50 text-rose-700"
                              }`}
                            >
                              <span>单利 ¥{rowCalc.profitUnitCNY.toLocaleString("zh-CN")}</span>
                              {rowQty > 1 && (
                                <span>· 共 ¥{rowCalc.profitTotalCNY.toLocaleString("zh-CN")}</span>
                              )}
                              <span className="opacity-75">· 毛利 {rowCalc.grossMarginPercent}%</span>
                            </div>
                          )}
                        </td>

                        {/* Exact Numeric Lead Time (days) + Optional Weight (kg) */}
                        <td className="px-2 py-2 align-top">
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min="1"
                              step="1"
                              value={draft.lead_time_days}
                              onChange={(event) =>
                                update(index, { lead_time_days: event.target.value.replace(/[^\d]/g, "") })
                              }
                              placeholder="天数"
                              className="h-8 w-16 rounded-md border border-slate-200 bg-white px-2 text-right font-mono text-xs font-bold outline-none focus:border-sky-400"
                              title="请填写确切交期天数"
                            />
                            <span className="text-xs text-slate-500">天</span>
                            <div className="flex gap-0.5">
                              {[3, 7, 14].map((d) => (
                                <button
                                  key={d}
                                  type="button"
                                  onClick={() => update(index, { lead_time_days: String(d) })}
                                  className={`rounded px-1 py-0.5 text-[10px] font-semibold ${
                                    Number(draft.lead_time_days) === d
                                      ? "bg-slate-800 text-white"
                                      : "bg-slate-100 text-slate-500 hover:bg-slate-200"
                                  }`}
                                >
                                  {d}
                                </button>
                              ))}
                            </div>
                          </div>
                          <div className="mt-1 flex items-center gap-1">
                            <Scale className="h-3 w-3 shrink-0 text-slate-400" />
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={draft.weight_kg}
                              onChange={(event) => update(index, { weight_kg: event.target.value })}
                              placeholder="重量 kg（选填）"
                              className="h-7 w-full rounded-md border border-slate-200 bg-white px-2 text-right font-mono text-[11px] outline-none focus:border-sky-400"
                            />
                          </div>
                        </td>

                        {/* Notes + Valid Until */}
                        <td className="px-2 py-2 align-top">
                          <input
                            value={draft.notes}
                            onChange={(event) => update(index, { notes: event.target.value })}
                            placeholder="成色/含税/现货说明"
                            className="h-8 w-full rounded-md border border-slate-200 bg-white px-2 text-xs outline-none focus:border-sky-400"
                          />
                          <input
                            type="date"
                            value={draft.valid_until}
                            onChange={(event) => update(index, { valid_until: event.target.value })}
                            className="mt-1 h-7 w-full rounded-md border border-slate-200 bg-white px-1.5 text-[11px] text-slate-500"
                            title="报价有效期至"
                          />
                        </td>
                      </>
                      );
                    })()}
                    <td className="px-2 py-1.5">
                      {!editing && (
                        <div className="flex justify-end gap-0.5">
                          {unavailable ? (
                            <button
                              type="button"
                              onClick={() => setItemAvailability(draft.order_item_id, false)}
                              className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-semibold text-sky-700 hover:bg-sky-50"
                              title="恢复为可报价"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              恢复
                            </button>
                          ) : (
                            <>
                              {first && (
                                <button
                                  type="button"
                                  onClick={() => setItemAvailability(draft.order_item_id, true)}
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-md text-amber-600 hover:bg-amber-50"
                                  title="该产品无法报价（缺货、停产、找不到货源）"
                                  aria-label="标记无法报价"
                                >
                                  <Ban className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  onChange([
                                    ...drafts.slice(0, index + 1),
                                    {
                                      ...draft,
                                      supplier_id: 0,
                                      supplier_name: "",
                                      supplier_link: "",
                                      unit_price: "",
                                      quoted_unit_price: "",
                                      moq: "",
                                      notes: "",
                                    },
                                    ...drafts.slice(index + 1),
                                  ])
                                }
                                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100"
                                title="同一 SKU 再录一家供应商"
                              >
                                <Copy className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onChange(drafts.filter((_, draftIndex) => draftIndex !== index))}
                                disabled={(draftCountByItem.get(draft.order_item_id) || 0) <= 1}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-rose-500 hover:bg-rose-50 disabled:opacity-30"
                                title="移除这一行"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/70 px-4 py-3">
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
            <span>
              已填写 <strong className="text-slate-900">{filledCount}</strong> 条报价
              {newSupplierNames.size > 0 && <span className="text-amber-700"> · 将自动新增 {newSupplierNames.size} 个供应商</span>}
              {availabilityChanges.length > 0 && <span className="text-amber-700"> · 无法报价变更 {availabilityChanges.length} 项</span>}
            </span>
            {aggregateSummary.totalCostCNY > 0 && (
              <span className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/80 px-2.5 py-1 text-[11px] font-semibold text-emerald-900">
                <TrendingUp className="h-3.5 w-3.5 text-emerald-700" />
                <span>采购成本 ¥{aggregateSummary.totalCostCNY.toLocaleString("zh-CN")}</span>
                {aggregateSummary.quoteTotals.length > 0 && (
                  <span>· 对客合计 {aggregateSummary.quoteTotals.join(" + ")}</span>
                )}
                <span className={aggregateSummary.totalProfitCNY >= 0 ? "font-bold text-emerald-700" : "font-bold text-rose-600"}>
                  · 预计总利润 {aggregateSummary.totalProfitCNY >= 0 ? "+" : ""}¥{aggregateSummary.totalProfitCNY.toLocaleString("zh-CN")}
                </span>
              </span>
            )}
            {!editing && enabledBindings.length > 0 && (
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50/70 px-2.5 py-1 text-[11px] font-medium text-teal-900">
                <input
                  type="checkbox"
                  checked={syncToSheet}
                  onChange={(e) => setSyncToSheet(e.target.checked)}
                  className="rounded border-teal-400"
                />
                <span>同步自增写入关联报价表（只增新行，不改删历史行）</span>
              </label>
            )}
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-sm">
              取消
            </button>
            <button
              type="button"
              onClick={() => onSave(availabilityChanges, syncToSheet)}
              disabled={!canSave}
              className="inline-flex h-9 items-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-40"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {filledCount > 0 ? `保存 ${filledCount} 条报价` : "保存"}
            </button>
          </div>
        </div>
      </div>

      {pickerDraftIndex !== null && drafts[pickerDraftIndex] && (() => {
        const targetItem = itemByID.get(drafts[pickerDraftIndex].order_item_id);
        const initialSKU = (targetItem?.sku || targetItem?.product_name || "").trim();
        return (
          <QuoteSheetPickerModal
            initialQuery={initialSKU}
            targetLabel={initialSKU ? `型号：${initialSKU}` : undefined}
            bindings={quoteBindings}
            allowFillSales={false}
            canManageBindings={canManageQuoteSheets}
            onSelect={(match) => applyQuoteMatchToDraft(pickerDraftIndex, match)}
            onOpenBindings={
              canManageQuoteSheets
                ? () => {
                    setPickerDraftIndex(null);
                    setBindingsModalOpen(true);
                  }
                : undefined
            }
            onClose={() => setPickerDraftIndex(null)}
          />
        );
      })()}

      {historyPickerDraftIndex !== null && drafts[historyPickerDraftIndex] && (() => {
        const targetItem = itemByID.get(drafts[historyPickerDraftIndex].order_item_id);
        const initialSKU = (targetItem?.sku || targetItem?.product_name || "").trim();
        return (
          <SupplierQuoteHistoryPickerModal
            initialQuery={initialSKU}
            targetLabel={initialSKU ? `型号：${initialSKU}` : undefined}
            suppliers={suppliers}
            onSelect={(rec) => applySupplierHistoryToDraft(historyPickerDraftIndex, rec)}
            onClose={() => setHistoryPickerDraftIndex(null)}
          />
        );
      })()}

      {zoomPhotoUrl && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/80 p-4"
          onClick={() => setZoomPhotoUrl(null)}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={zoomPhotoUrl}
            alt="客户产品参考图"
            className="max-h-[85vh] max-w-[90vw] rounded-lg bg-white object-contain shadow-2xl"
          />
        </div>
      )}

      {bindingsModalOpen && (
        <QuoteSheetBindingsModal
          onClose={() => setBindingsModalOpen(false)}
          onChanged={() => setQuoteBindingsVersion((v) => v + 1)}
        />
      )}
    </div>
  );
}
