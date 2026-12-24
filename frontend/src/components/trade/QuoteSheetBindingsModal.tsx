"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileSpreadsheet,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { formatUserDisplayName } from "@/lib/formatUserName";
import type {
  TradeQuoteSheetBinding,
  TradeQuoteSheetCandidateWorkbook,
  TradeQuoteSheetColumnMap,
  TradeQuoteSheetPreview,
} from "@/types";

const COLUMN_FIELDS: {
  key: keyof TradeQuoteSheetColumnMap;
  label: string;
  required?: boolean;
}[] = [
  { key: "sku", label: "产品型号 / SKU", required: true },
  { key: "supplier_price", label: "供应商报价（采购价）" },
  { key: "supplier_name", label: "供应商名字（支持内嵌超链接）" },
  { key: "supplier_link", label: "供应商/商品链接（独立列，可选）" },
  { key: "sales_price", label: "对客报价 / 售价" },
  { key: "quote_date", label: "询价日期" },
  { key: "customer_name", label: "客户名称" },
  { key: "quantity", label: "物品数量" },
  { key: "notes", label: "备注" },
  { key: "profit", label: "利润（自动写公式）" },
  { key: "weight_kg", label: "单件重量" },
  { key: "exchange_rate", label: "汇率（可选）" },
  { key: "markup_percent", label: "加价利润%（可选）" },
  { key: "lead_time", label: "交期（可选）" },
  { key: "quote_round", label: "报价轮次（可选）" },
  { key: "order_date", label: "下单日期" },
  { key: "order_status", label: "下单情况 / 状态" },
];

export function QuoteSheetBindingsModal({
  onClose,
  onChanged,
}: {
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [bindings, setBindings] = useState<TradeQuoteSheetBinding[]>([]);
  const [candidates, setCandidates] = useState<TradeQuoteSheetCandidateWorkbook[]>([]);
  const [loading, setLoading] = useState(true);
  const [candLoading, setCandLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Active draft for creating or editing a binding
  const [editingBindingId, setEditingBindingId] = useState<number | null>(null);
  const [selectedSheetId, setSelectedSheetId] = useState<number>(0);
  const [selectedWorkbookId, setSelectedWorkbookId] = useState<number>(0);
  const [label, setLabel] = useState("");
  const [headerRow, setHeaderRow] = useState<number>(-1);
  const [columnMap, setColumnMap] = useState<TradeQuoteSheetColumnMap>({});
  const [supplierCurrency, setSupplierCurrency] = useState("CNY");
  const [salesCurrency, setSalesCurrency] = useState("USD");
  const [priority, setPriority] = useState("100");
  const [enabled, setEnabled] = useState(true);
  const [allowSalesSellPrice, setAllowSalesSellPrice] = useState(true);
  const [allowSalesCostRef, setAllowSalesCostRef] = useState(true);
  const [autoAppendEnabled, setAutoAppendEnabled] = useState(true);
  const [showColumnConfig, setShowColumnConfig] = useState(false);

  const [preview, setPreview] = useState<TradeQuoteSheetPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const candSeqRef = useRef(0);
  const previewSeqRef = useRef(0);
  const didMountSearchRef = useRef(false);

  const loadBindings = useCallback(async () => {
    try {
      const res = await api.get<TradeQuoteSheetBinding[]>("/trade/quote-sheets/bindings");
      if (res.code === 0 && Array.isArray(res.data)) {
        setBindings(res.data);
      } else {
        setError(res.message || "加载已关联报价表失败");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载已关联报价表失败");
    }
  }, []);

  const loadCandidates = useCallback(async (q: string) => {
    const seq = ++candSeqRef.current;
    setCandLoading(true);
    try {
      const qs = q.trim() ? `?search=${encodeURIComponent(q.trim())}` : "";
      const res = await api.get<TradeQuoteSheetCandidateWorkbook[]>(
        `/trade/quote-sheets/candidates${qs}`,
      );
      if (seq !== candSeqRef.current) return;
      if (res.code === 0 && Array.isArray(res.data)) {
        setCandidates(res.data);
      }
    } catch (err) {
      if (seq === candSeqRef.current) {
        setError(err instanceof Error ? err.message : "加载在线表格列表失败");
      }
    } finally {
      if (seq === candSeqRef.current) {
        setCandLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      await Promise.all([loadBindings(), loadCandidates("")]);
      if (active) setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [loadBindings, loadCandidates]);

  useEffect(() => {
    if (!didMountSearchRef.current) {
      didMountSearchRef.current = true;
      return;
    }
    const timer = window.setTimeout(() => {
      void loadCandidates(search);
    }, 240);
    return () => window.clearTimeout(timer);
  }, [search, loadCandidates]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const runPreview = useCallback(
    async (
      sheetId: number,
      hr: number,
      cm: TradeQuoteSheetColumnMap,
      supCur: string,
      saleCur: string,
    ) => {
      const seq = ++previewSeqRef.current;
      if (!sheetId) {
        setPreview(null);
        return;
      }
      setPreviewLoading(true);
      setError("");
      try {
        const res = await api.post<TradeQuoteSheetPreview>("/trade/quote-sheets/preview", {
          sheet_id: sheetId,
          header_row: hr,
          column_map: cm,
          supplier_currency: supCur,
          sales_currency: saleCur,
        });
        if (seq !== previewSeqRef.current) return;
        if (res.code !== 0 || !res.data) {
          setError(res.message || "预览工作表失败");
          setPreview(null);
          return;
        }
        setPreview(res.data);
        // Auto-expand column editor if SKU or supplier price wasn't auto-detected
        if (
          res.data.resolved_column_map?.sku == null ||
          res.data.resolved_column_map?.supplier_price == null
        ) {
          setShowColumnConfig(true);
        }
      } catch (err) {
        if (seq === previewSeqRef.current) {
          setError(err instanceof Error ? err.message : "预览工作表失败");
          setPreview(null);
        }
      } finally {
        if (seq === previewSeqRef.current) {
          setPreviewLoading(false);
        }
      }
    },
    [],
  );

  const selectCandidateSheet = (
    wb: TradeQuoteSheetCandidateWorkbook,
    sheetId: number,
    sheetName: string,
  ) => {
    const existing = bindings.find((b) => b.sheet_id === sheetId);
    if (existing) {
      startEditBinding(existing);
      return;
    }
    setEditingBindingId(null);
    setSelectedWorkbookId(wb.workbook_id);
    setSelectedSheetId(sheetId);
    setLabel(`${wb.workbook_name} · ${sheetName}`);
    setHeaderRow(-1);
    setColumnMap({});
    setSupplierCurrency("CNY");
    setSalesCurrency("USD");
    setPriority(String((bindings.length + 1) * 10));
    setEnabled(true);
    setAllowSalesSellPrice(true);
    setAllowSalesCostRef(true);
    setAutoAppendEnabled(true);
    setShowColumnConfig(false);
    setNotice("");
    void runPreview(sheetId, -1, {}, "CNY", "USD");
  };

  const startEditBinding = (b: TradeQuoteSheetBinding) => {
    setEditingBindingId(b.id);
    setSelectedWorkbookId(b.workbook_id);
    setSelectedSheetId(b.sheet_id);
    setLabel(b.label || `${b.workbook_name} · ${b.sheet_name}`);
    setHeaderRow(b.header_row);
    setColumnMap(b.column_map || {});
    setSupplierCurrency(b.supplier_currency || "CNY");
    setSalesCurrency(b.sales_currency || "USD");
    setPriority(String(b.priority || 100));
    setEnabled(b.enabled);
    setAllowSalesSellPrice(Boolean(b.allow_sales_sell_price));
    setAllowSalesCostRef(b.allow_sales_cost_ref !== false);
    setAutoAppendEnabled(b.auto_append_enabled !== false);
    setShowColumnConfig(false);
    setNotice("");
    void runPreview(
      b.sheet_id,
      b.header_row,
      b.column_map || {},
      b.supplier_currency || "CNY",
      b.sales_currency || "USD",
    );
  };

  const resetEditor = () => {
    setEditingBindingId(null);
    setSelectedSheetId(0);
    setSelectedWorkbookId(0);
    setPreview(null);
    setError("");
  };

  const handleSave = async () => {
    if (!selectedSheetId) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const payload = {
        workbook_id: selectedWorkbookId,
        sheet_id: selectedSheetId,
        label: label.trim(),
        header_row: headerRow,
        column_map: columnMap,
        supplier_currency: supplierCurrency.trim().toUpperCase() || "CNY",
        sales_currency: salesCurrency.trim().toUpperCase() || "USD",
        priority: Math.max(1, Number.parseInt(priority, 10) || 100),
        enabled,
        allow_sales_sell_price: allowSalesSellPrice,
        allow_sales_cost_ref: allowSalesCostRef,
        auto_append_enabled: autoAppendEnabled,
      };
      const res = editingBindingId
        ? await api.put<TradeQuoteSheetBinding>(
            `/trade/quote-sheets/bindings/${editingBindingId}`,
            payload,
          )
        : await api.post<TradeQuoteSheetBinding>("/trade/quote-sheets/bindings", payload);

      if (res.code !== 0 || !res.data) {
        setError(res.message || "保存关联报价表失败");
        return;
      }
      setNotice(
        `已成功关联「${res.data.label}」（共索引 ${res.data.indexed_row_count} 条报价记录），录入订单时将自动按型号匹配历史价格！`,
      );
      await Promise.all([loadBindings(), loadCandidates(search)]);
      setEditingBindingId(res.data.id);
      onChanged?.();
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = async (b: TradeQuoteSheetBinding) => {
    setBusyId(b.id);
    setError("");
    try {
      const res = await api.put<TradeQuoteSheetBinding>(`/trade/quote-sheets/bindings/${b.id}`, {
        workbook_id: b.workbook_id,
        sheet_id: b.sheet_id,
        label: b.label,
        header_row: b.header_row,
        column_map: b.column_map || {},
        supplier_currency: b.supplier_currency || "CNY",
        sales_currency: b.sales_currency || "USD",
        priority: b.priority || 100,
        enabled: !b.enabled,
        allow_sales_sell_price: b.allow_sales_sell_price,
        allow_sales_cost_ref: b.allow_sales_cost_ref !== false,
        auto_append_enabled: b.auto_append_enabled !== false,
      });
      if (res.code === 0) {
        await loadBindings();
        onChanged?.();
      } else {
        setError(res.message || "更新状态失败");
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (b: TradeQuoteSheetBinding) => {
    if (!window.confirm(`确定解除关联「${b.label}」吗？（不会删除原工作表数据）`)) {
      return;
    }
    setBusyId(b.id);
    setError("");
    try {
      const res = await api.delete(`/trade/quote-sheets/bindings/${b.id}`);
      if (res.code === 0) {
        if (editingBindingId === b.id) resetEditor();
        await Promise.all([loadBindings(), loadCandidates(search)]);
        onChanged?.();
      } else {
        setError(res.message || "解除关联失败");
      }
    } finally {
      setBusyId(null);
    }
  };

  const updateColumnField = (key: keyof TradeQuoteSheetColumnMap, rawVal: string) => {
    const nextMap: TradeQuoteSheetColumnMap = { ...columnMap };
    if (rawVal === "auto") {
      delete nextMap[key];
    } else {
      nextMap[key] = Number(rawVal);
    }
    setColumnMap(nextMap);
    if (selectedSheetId) {
      void runPreview(selectedSheetId, headerRow, nextMap, supplierCurrency, salesCurrency);
    }
  };

  const resolvedMap = useMemo(
    () => preview?.resolved_column_map || {},
    [preview],
  );

  return (
    <div
      data-movable-dialog
      className="fixed inset-0 z-[95] flex items-end justify-center bg-slate-950/55 sm:items-center sm:p-4"
    >
      <div className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#2F567E]/10 text-[#2F567E]">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-base font-bold text-slate-900">
                关联历史报价表格（ERP ↔ 在线表格联动）
              </h2>
              <p className="truncate text-xs text-slate-500">
                绑定《博睿凯外贸销售统计表》等询价/报价工作表后，录入成交订单或核算成本时自动按型号匹配不同时间与供应商的历史价格
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-slate-200 overflow-y-auto lg:grid-cols-[360px_1fr] lg:divide-x lg:divide-y-0">
          {/* Left column: Bound sheets + Workbook picker */}
          <div className="flex min-h-0 flex-col bg-slate-50/60">
            {/* Active bindings */}
            <div className="border-b border-slate-200 bg-white p-3.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">
                  已关联的报价表 ({bindings.length})
                </span>
                <button
                  type="button"
                  onClick={() => void loadBindings()}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                >
                  <RefreshCw className="h-3 w-3" />
                  刷新
                </button>
              </div>
              {loading ? (
                <div className="flex items-center gap-2 py-4 text-xs text-slate-400">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  正在加载关联配置...
                </div>
              ) : bindings.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 p-3 text-xs text-slate-500">
                  尚未关联任何报价表。请在下方搜索并点击您的工作表（例如 <strong>博睿凯外贸销售统计表</strong> → <strong>询价表</strong>）。
                </div>
              ) : (
                <div className="max-h-52 space-y-2 overflow-y-auto pr-0.5">
                  {bindings.map((b) => {
                    const active = editingBindingId === b.id;
                    return (
                      <div
                        key={b.id}
                        className={`rounded-lg border p-2.5 transition ${
                          active
                            ? "border-[#2F567E] bg-[#2F567E]/[0.04] shadow-2xs"
                            : "border-slate-200 bg-white hover:border-slate-300"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => startEditBinding(b)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`h-2 w-2 shrink-0 rounded-full ${
                                  b.enabled ? "bg-emerald-500" : "bg-slate-300"
                                }`}
                              />
                              <span className="truncate text-xs font-semibold text-slate-900">
                                {b.label || `${b.workbook_name} · ${b.sheet_name}`}
                              </span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                              <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700">
                                {b.indexed_row_count.toLocaleString("zh-CN")} 条报价
                              </span>
                              <span>
                                采购 {b.supplier_currency} / 对客 {b.sales_currency}
                              </span>
                            </div>
                          </button>
                          <div className="flex shrink-0 items-center gap-1">
                            <a
                              href={`/sheets/${b.workbook_id}/${b.sheet_id}`}
                              target="_blank"
                              rel="noreferrer"
                              title="在新标签打开原工作表"
                              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                            <button
                              type="button"
                              disabled={busyId === b.id}
                              onClick={() => void handleToggleEnabled(b)}
                              title={b.enabled ? "点击暂停参与匹配" : "点击恢复参与匹配"}
                              className={`rounded-md px-2 py-1 text-[11px] font-semibold ${
                                b.enabled
                                  ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                                  : "bg-slate-100 text-slate-500 hover:bg-slate-200"
                              }`}
                            >
                              {b.enabled ? "启用" : "停用"}
                            </button>
                            <button
                              type="button"
                              disabled={busyId === b.id}
                              onClick={() => void handleDelete(b)}
                              title="解除关联"
                              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Candidate workbook/sheet chooser */}
            <div className="flex min-h-0 flex-1 flex-col p-3.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">
                  选择在线工作簿与工作表
                </span>
                {candLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />}
              </div>
              <div className="relative mb-2.5">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索工作簿或表名，如：博睿凯、询价表、报价表..."
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-8 text-xs outline-none focus:border-[#2F567E]"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <div className="min-h-[200px] flex-1 space-y-2 overflow-y-auto pr-0.5">
                {candidates.length === 0 && !candLoading ? (
                  <div className="py-8 text-center text-xs text-slate-400">
                    未找到匹配的工作簿
                  </div>
                ) : (
                  candidates.map((wb) => (
                    <div
                      key={wb.workbook_id}
                      className="rounded-lg border border-slate-200/90 bg-white p-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-semibold text-slate-800">
                          {wb.workbook_name}
                        </span>
                        {wb.owner_name && (
                          <span className="shrink-0 text-[10px] text-slate-400">
                            {formatUserDisplayName(wb.owner_name)}
                          </span>
                        )}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {wb.sheets.map((sh) => {
                          const isSelected = selectedSheetId === sh.sheet_id;
                          return (
                            <button
                              key={sh.sheet_id}
                              type="button"
                              onClick={() =>
                                selectCandidateSheet(wb, sh.sheet_id, sh.sheet_name)
                              }
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                                isSelected
                                  ? "border-[#2F567E] bg-[#2F567E] text-white"
                                  : sh.bound
                                    ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                                    : "border-slate-200 bg-slate-50 text-slate-700 hover:border-[#2F567E]/40 hover:bg-[#2F567E]/[0.05]"
                              }`}
                            >
                              {sh.bound ? (
                                <Check className="h-3 w-3 shrink-0" />
                              ) : (
                                <Plus className="h-3 w-3 shrink-0" />
                              )}
                              <span className="max-w-[160px] truncate">{sh.sheet_name}</span>
                              {sh.bound && !isSelected && (
                                <span className="rounded bg-emerald-600/15 px-1 text-[10px]">
                                  已绑
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Right column: Preview, Column Auto-Detection & Save */}
          <div className="flex min-h-0 flex-col p-4 sm:p-5">
            {error && (
              <div className="mb-3 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            {notice && (
              <div className="mb-3 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                <Check className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{notice}</span>
              </div>
            )}

            {!selectedSheetId ? (
              <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/50 p-8 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#2F567E]/10 text-[#2F567E]">
                  <Link2 className="h-6 w-6" />
                </div>
                <h3 className="mt-3 text-sm font-bold text-slate-800">
                  在左侧选择一张工作表开始关联
                </h3>
                <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-500">
                  系统会自动跳过标题栏、精准识别「型号 / 供应商报价 / 供应商名字 / 报价 / 询价日期 / 备注」等表头，并自动解码日期与合并同批询价行。支持同时绑定多张历史表格，表格更新后 ERP 实时生效！
                </p>
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col space-y-3.5 overflow-y-auto">
                {/* Basic settings */}
                <div className="grid gap-3 sm:grid-cols-12">
                  <label className="block text-xs sm:col-span-6">
                    <span className="mb-1 block font-semibold text-slate-700">
                      显示名称（便于在选价弹窗中区分来源表）
                    </span>
                    <input
                      value={label}
                      onChange={(e) => setLabel(e.target.value)}
                      className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm outline-none focus:border-[#2F567E]"
                      placeholder="例如：博睿凯外贸销售统计表2026.8.4 · 询价表"
                    />
                  </label>
                  <label className="block text-xs sm:col-span-2">
                    <span className="mb-1 block font-semibold text-slate-700">
                      采购价币种
                    </span>
                    <select
                      value={supplierCurrency}
                      onChange={(e) => {
                        setSupplierCurrency(e.target.value);
                        void runPreview(
                          selectedSheetId,
                          headerRow,
                          columnMap,
                          e.target.value,
                          salesCurrency,
                        );
                      }}
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm outline-none focus:border-[#2F567E]"
                    >
                      <option value="CNY">CNY (¥)</option>
                      <option value="USD">USD ($)</option>
                      <option value="EUR">EUR (€)</option>
                      <option value="GBP">GBP (£)</option>
                      <option value="HKD">HKD</option>
                    </select>
                  </label>
                  <label className="block text-xs sm:col-span-2">
                    <span className="mb-1 block font-semibold text-slate-700">
                      对客价币种
                    </span>
                    <select
                      value={salesCurrency}
                      onChange={(e) => {
                        setSalesCurrency(e.target.value);
                        void runPreview(
                          selectedSheetId,
                          headerRow,
                          columnMap,
                          supplierCurrency,
                          e.target.value,
                        );
                      }}
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm outline-none focus:border-[#2F567E]"
                    >
                      <option value="USD">USD ($)</option>
                      <option value="EUR">EUR (€)</option>
                      <option value="CNY">CNY (¥)</option>
                      <option value="GBP">GBP (£)</option>
                    </select>
                  </label>
                  <label className="block text-xs sm:col-span-2">
                    <span className="mb-1 block font-semibold text-slate-700">
                      优先级
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={9999}
                      value={priority}
                      onChange={(e) => setPriority(e.target.value)}
                      className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm outline-none focus:border-[#2F567E]"
                      title="数字越小越靠前"
                    />
                  </label>
                </div>

                {/* Permission & status toggles */}
                <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-4">
                    <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-700">
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={(e) => setEnabled(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      启用该报价表参与型号自动匹配
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-teal-800">
                      <input
                        type="checkbox"
                        checked={autoAppendEnabled}
                        onChange={(e) => setAutoAppendEnabled(e.target.checked)}
                        className="rounded border-teal-400"
                      />
                      ERP 新增报价自动自增写入本表（只增不改删，行满自动扩行并自动写利润公式与商品链接）
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 border-t border-slate-200/80 pt-2">
                    <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-700">
                      <input
                        type="checkbox"
                        checked={allowSalesSellPrice}
                        onChange={(e) => setAllowSalesSellPrice(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                      允许业务员按具体型号搜看「历史对客报价」
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-700">
                      <input
                        type="checkbox"
                        checked={allowSalesCostRef}
                        onChange={(e) => setAllowSalesCostRef(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      允许业务员搜特定型号时同时参考「历史采购价」（严禁看总表、严格隐藏供应商名/链接/客户名）
                    </label>
                  </div>
                </div>

                {/* Detection Summary + Column Override Toggle */}
                {previewLoading ? (
                  <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 py-10 text-xs text-slate-500">
                    <Loader2 className="h-4 w-4 animate-spin text-[#2F567E]" />
                    正在智能扫描表头并解析历史报价行...
                  </div>
                ) : preview ? (
                  <>
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 font-semibold text-emerald-700">
                            <Check className="h-3.5 w-3.5" />
                            识别出 {preview.indexed_quote_rows.toLocaleString("zh-CN")} 条有效历史报价
                          </span>
                          <span className="text-slate-500">
                            表头位于第 <strong>{preview.detected_header_row + 1}</strong> 行 · 共{" "}
                            {preview.total_sheet_rows.toLocaleString("zh-CN")} 行
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowColumnConfig((v) => !v)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
                        >
                          <Settings2 className="h-3.5 w-3.5" />
                          列映射设置
                          {showColumnConfig ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>

                      {/* Detected field pills */}
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {COLUMN_FIELDS.slice(0, 8).map((f) => {
                          const colIdx = resolvedMap[f.key];
                          const hdr = preview.headers.find((h) => h.col_index === colIdx);
                          return (
                            <span
                              key={f.key}
                              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] ${
                                hdr
                                  ? "bg-[#2F567E]/[0.08] font-medium text-[#2F567E]"
                                  : f.required
                                    ? "bg-rose-50 font-semibold text-rose-700"
                                    : "bg-slate-100 text-slate-400"
                              }`}
                            >
                              <span>{f.label.replace(/（.*）/, "")}:</span>
                              <strong>
                                {hdr ? `${hdr.col_label}·${hdr.title}` : "未匹配"}
                              </strong>
                            </span>
                          );
                        })}
                      </div>

                      {/* Optional Manual Column Mapping */}
                      {showColumnConfig && (
                        <div className="mt-3 border-t border-slate-100 pt-3">
                          <div className="mb-2.5 flex flex-wrap items-center gap-3 text-xs">
                            <label className="inline-flex items-center gap-2 font-medium text-slate-700">
                              <span>表头所在行：</span>
                              <select
                                value={headerRow}
                                onChange={(e) => {
                                  const nextHr = Number(e.target.value);
                                  setHeaderRow(nextHr);
                                  setColumnMap({});
                                  void runPreview(
                                    selectedSheetId,
                                    nextHr,
                                    {},
                                    supplierCurrency,
                                    salesCurrency,
                                  );
                                }}
                                className="h-8 rounded-md border border-slate-200 bg-white px-2 text-xs"
                              >
                                <option value={-1}>
                                  自动识别（当前第 {preview.detected_header_row + 1} 行）
                                </option>
                                {Array.from({ length: 10 }, (_, idx) => (
                                  <option key={idx} value={idx}>
                                    第 {idx + 1} 行
                                  </option>
                                ))}
                              </select>
                            </label>
                            <span className="text-[11px] text-slate-400">
                              修改任意列映射后下方预览会自动刷新
                            </span>
                          </div>
                          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                            {COLUMN_FIELDS.map((f) => {
                              const explicit = columnMap[f.key];
                              const selectValue =
                                explicit === undefined || explicit === null
                                  ? "auto"
                                  : String(explicit);
                              const autoCol = resolvedMap[f.key];
                              const autoHdr = preview.headers.find(
                                (h) => h.col_index === autoCol,
                              );
                              return (
                                <label key={f.key} className="block text-[11px]">
                                  <span className="mb-0.5 block font-medium text-slate-600">
                                    {f.label}
                                    {f.required && (
                                      <span className="ml-0.5 text-rose-500">*</span>
                                    )}
                                  </span>
                                  <select
                                    value={selectValue}
                                    onChange={(e) =>
                                      updateColumnField(f.key, e.target.value)
                                    }
                                    className="h-8 w-full rounded-md border border-slate-200 bg-white px-2 text-xs outline-none focus:border-[#2F567E]"
                                  >
                                    <option value="auto">
                                      自动（
                                      {autoHdr
                                        ? `${autoHdr.col_label} · ${autoHdr.title}`
                                        : "无"}
                                      ）
                                    </option>
                                    <option value="-1">不使用此列</option>
                                    {preview.headers.map((h) => (
                                      <option key={h.col_index} value={h.col_index}>
                                        {h.col_label} 列 · {h.title}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Sample Parsed Rows */}
                    <div className="rounded-xl border border-slate-200 bg-white">
                      <div className="flex items-center justify-between border-b border-slate-100 px-3.5 py-2">
                        <span className="text-xs font-semibold text-slate-800">
                          解析样例预览（最新行 + 顶部行）
                        </span>
                        <span className="text-[11px] text-slate-400">
                          日期已自动解码并继承同批询价行
                        </span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[640px] border-collapse text-xs">
                          <thead className="bg-slate-50 text-left text-[11px] text-slate-500">
                            <tr>
                              <th className="px-2.5 py-2">行</th>
                              <th className="px-2.5 py-2">日期</th>
                              <th className="px-2.5 py-2">型号 / SKU</th>
                              <th className="px-2.5 py-2 text-right">供应商报价</th>
                              <th className="px-2.5 py-2">供应商名字</th>
                              <th className="px-2.5 py-2 text-right">对客报价</th>
                              <th className="px-2.5 py-2">客户 / 备注</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {preview.samples.length === 0 ? (
                              <tr>
                                <td
                                  colSpan={7}
                                  className="px-3 py-6 text-center text-slate-400"
                                >
                                  未识别到有效报价行，请展开上方「列映射设置」指定「型号」与「供应商报价」列
                                </td>
                              </tr>
                            ) : (
                              preview.samples.map((row, idx) => (
                                <tr key={`${row.row_number}-${idx}`} className="hover:bg-slate-50/70">
                                  <td className="px-2.5 py-1.5 font-mono text-[11px] text-slate-400">
                                    #{row.row_number}
                                  </td>
                                  <td className="whitespace-nowrap px-2.5 py-1.5 text-slate-600">
                                    {row.quote_date || "-"}
                                  </td>
                                  <td className="max-w-[180px] truncate px-2.5 py-1.5 font-semibold text-slate-900">
                                    {row.sku}
                                  </td>
                                  <td className="whitespace-nowrap px-2.5 py-1.5 text-right font-semibold tabular-nums text-emerald-700">
                                    {row.supplier_price
                                      ? `${row.supplier_currency || supplierCurrency} ${row.supplier_price}`
                                      : "-"}
                                  </td>
                                  <td className="max-w-[160px] truncate px-2.5 py-1.5 text-slate-700">
                                    {row.supplier_link ? (
                                      <a
                                        href={row.supplier_link}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1 font-medium text-[#2F567E] hover:underline"
                                        title={row.supplier_link}
                                      >
                                        <span className="truncate">{row.supplier_name || "商品链接"}</span>
                                        <ExternalLink className="h-3 w-3 shrink-0" />
                                      </a>
                                    ) : (
                                      row.supplier_name || "-"
                                    )}
                                  </td>
                                  <td className="whitespace-nowrap px-2.5 py-1.5 text-right tabular-nums text-slate-700">
                                    {row.sales_price
                                      ? `${row.sales_currency || salesCurrency} ${row.sales_price}`
                                      : "-"}
                                  </td>
                                  <td className="max-w-[180px] truncate px-2.5 py-1.5 text-slate-500">
                                    {[row.customer_name, row.notes].filter(Boolean).join(" · ") ||
                                      "-"}
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </>
                ) : null}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/70 px-4 py-3 sm:px-5">
          <div className="text-xs text-slate-500">
            提示：原在线表格新增或修改报价后，ERP 端会自动实时同步，无需重新绑定。
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              关闭
            </button>
            {selectedSheetId > 0 && (
              <button
                type="button"
                disabled={saving || previewLoading}
                onClick={() => void handleSave()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white shadow-2xs hover:bg-[#244465] disabled:opacity-45"
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                {editingBindingId ? "保存关联修改" : "确认关联此报价表"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
