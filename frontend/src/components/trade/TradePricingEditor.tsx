"use client";

import { labelPartNumber, matchSupplierCosts } from "@/lib/trade/parts";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Calculator, FileSpreadsheet, Globe2, Home, Link2, Loader2, Plus, Save, Search, Sparkles, Trash2, UserPlus, Wallet, X } from "lucide-react";
import api from "@/lib/api";
import {
  collectMissingCount,
  focusFirstInvalidAfterRender,
  requiredFieldClass,
  requiredFieldDataAttrs,
} from "@/lib/formValidation";
import { formatUserDisplayName } from "@/lib/formatUserName";
import { CustomerCombobox } from "@/components/trade/CustomerCombobox";
import { CurrencyCombobox } from "@/components/trade/CurrencyCombobox";
import { CallableQuotePickerModal } from "@/components/trade/CallableQuotePickerModal";
import { QuoteSheetBindingsModal } from "@/components/trade/QuoteSheetBindingsModal";
import { QuoteSheetPickerModal } from "@/components/trade/QuoteSheetPickerModal";
import { amountValue, parseAmountText, sanitizeTypedNumber } from "@/lib/tradeNumbers";
import { tradeActiveItems } from "@/lib/tradeItems";
import { calculateTradeProfitPreview } from "@/lib/trade/profit";
import { todayInputDate } from "@/lib/tradeSettlement";
import type {
  TradeCallableQuote,
  TradeCustomer,
  TradeCustomerCreditLedger,
  TradeDeliveryScope,
  TradeOrder,
  TradePricingMode,
  TradeQuoteSheetBatchMatchResponse,
  TradeQuoteSheetBatchSummary,
  TradeQuoteSheetBinding,
  TradeQuoteSheetMatch,
  TradeShortageSettlement,
  TradeSupplier,
  User,
} from "@/types";

type ColumnKey = "sku" | "quantity" | "sales_price" | "freight_amount" | "purchase_price" | "supplier_name";

export interface PricingLine {
  key: string;
  order_item_id: number;
  product_name: string;
  specification: string;
  unit: string;
  purchase_currency: string;
  cost_exchange_rate?: number;
  sku: string;
  quantity: string;
  sales_price: string;
  freight_amount: string;
  purchase_price: string;
  supplier_name: string;
  weight_kg?: string;
  source_callable_quote_id?: number;
  source_quote_code?: string;
  cancelled_quantity?: number;
  cancel_settlement?: TradeShortageSettlement;
  cancel_freight_refund?: number;
}

interface GridColumn {
  key: ColumnKey;
  label: string;
  numeric: boolean;
  width: string;
}

const HEADER_ALIASES: Array<[ColumnKey, string[]]> = [
  ["purchase_price", ["采购单价", "采购价", "成本", "进价", "进货价", "cost"]],
  ["supplier_name", ["供应商", "厂家", "工厂", "supplier", "vendor"]],
  ["freight_amount", ["运费", "邮费", "freight", "shipping"]],
  ["quantity", ["数量", "qty", "quantity", "pcs"]],
  ["sales_price", ["售价", "单价", "价格", "报价", "销售价", "price"]],
  ["sku", ["sku", "型号", "产品", "品名", "料号", "货号", "编码", "model", "part", "product"]],
];

let lineCounter = 0;

function newPricingLine(patch: Partial<PricingLine> = {}): PricingLine {
  lineCounter += 1;
  return {
    key: `line-${Date.now()}-${lineCounter}`,
    order_item_id: 0,
    product_name: "",
    specification: "",
    unit: "件",
    purchase_currency: "CNY",
    sku: "",
    quantity: "",
    sales_price: "",
    freight_amount: "",
    purchase_price: "",
    supplier_name: "",
    weight_kg: "",
    cancelled_quantity: 0,
    cancel_settlement: "",
    cancel_freight_refund: 0,
    ...patch,
  };
}

function lineUsed(line: PricingLine) {
  return Boolean(
    line.sku.trim() || line.quantity || line.sales_price || line.freight_amount || line.purchase_price || line.supplier_name.trim(),
  );
}

function effectiveQtyOf(line: PricingLine) {
  const orig = amountValue(line.quantity);
  const cancelled = Math.min(orig, Math.max(0, line.cancelled_quantity || 0));
  return Math.max(0, orig - cancelled);
}

function effectiveFreightOf(line: PricingLine) {
  const orig = amountValue(line.freight_amount);
  const refunded = Math.min(orig, Math.max(0, line.cancel_freight_refund || 0));
  return Math.max(0, orig - refunded);
}

function linePayload(line: PricingLine) {
  const weightVal = line.weight_kg ? amountValue(line.weight_kg) : 0;
  return {
    order_item_id: line.order_item_id,
    sku: line.sku.trim(),
    product_name: line.product_name.trim(),
    specification: line.specification.trim(),
    quantity: amountValue(line.quantity),
    unit: line.unit.trim() || "件",
    sales_price: amountValue(line.sales_price),
    freight_amount: amountValue(line.freight_amount),
    supplier_name: line.supplier_name.trim(),
    purchase_currency: line.purchase_currency.trim().toUpperCase() || "CNY",
    purchase_price: amountValue(line.purchase_price),
    ...(weightVal > 0 ? { weight_kg: weightVal } : {}),
    ...(line.source_callable_quote_id && line.source_callable_quote_id > 0
      ? { source_callable_quote_id: line.source_callable_quote_id }
      : {}),
  };
}

function validateLines(lines: PricingLine[]) {
  const used = lines.filter(lineUsed);
  if (!used.length) return "请至少填写一个产品";
  for (const [index, line] of lines.entries()) {
    if (!lineUsed(line)) continue;
    if (!line.sku.trim()) return `第 ${index + 1} 行缺少 SKU`;
    if (amountValue(line.quantity) <= 0) return `第 ${index + 1} 行请填写数量`;
  }
  return "";
}

const RATE_KEY_PREFIX = "yaerp:trade:last-rate:";

function rememberedRate(currency: string) {
  if (typeof window === "undefined" || currency === "CNY") return "";
  return window.localStorage.getItem(RATE_KEY_PREFIX + currency) || "";
}

function rememberRate(currency: string, rate: string) {
  if (currency !== "CNY" && amountValue(rate) > 0)
    window.localStorage.setItem(RATE_KEY_PREFIX + currency, String(amountValue(rate)));
}

function money(value: number, currency: string) {
  return `${currency} ${value.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function splitClipboard(text: string): string[][] {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\n+$/, "")
    .split("\n")
    .map((row) => row.split("\t").map((cell) => cell.trim().replace(/^"([\s\S]*)"$/, "$1")));
}

function headerKey(cell: string): ColumnKey | null {
  const text = cell.trim().toLowerCase();
  if (!text) return null;
  for (const [key, aliases] of HEADER_ALIASES) {
    if (aliases.some((alias) => text.includes(alias))) return key;
  }
  return null;
}

const PAYPAL_FEE_PERCENT = 5;

/** For itemized mode: fee on top of (goods + freight), supports "5%" or exact amount. */
function itemizedFeeAmount(text: string, base: number) {
  const trimmed = text.trim();
  if (trimmed.endsWith("%")) return Math.round(base * amountValue(trimmed.slice(0, -1))) / 100;
  return amountValue(trimmed);
}

/** For ordoro_bundled mode: fee extracted from gross total = gross - gross / (1 + pct/100), or exact amount. */
function ordoroFeeAmount(text: string, gross: number) {
  const trimmed = text.trim();
  if (trimmed.endsWith("%")) {
    const pct = amountValue(trimmed.slice(0, -1));
    if (pct <= 0 || gross <= 0) return 0;
    const net = Math.round((gross / (1 + pct / 100)) * 100) / 100;
    return Math.max(0, Math.round((gross - net) * 100) / 100);
  }
  return Math.min(gross, amountValue(trimmed));
}

function initialItemizedFeeText(fee: number, base: number) {
  if (!(fee > 0)) return "";
  if (base > 0) {
    const percent = Math.round(((fee / base) * 100) * 10) / 10;
    if (percent > 0 && percent <= 20 && Math.abs(Math.round(base * percent) / 100 - fee) < 0.006)
      return `${percent}%`;
  }
  return String(fee);
}

function initialOrdoroFeeText(fee: number, gross: number) {
  if (!(fee > 0)) return gross > 0 ? "" : `${PAYPAL_FEE_PERCENT}%`;
  if (gross > fee) {
    const net = gross - fee;
    const percent = Math.round(((fee / net) * 100) * 10) / 10;
    if (percent > 0 && percent <= 20 && Math.abs(ordoroFeeAmount(`${percent}%`, gross) - fee) < 0.015)
      return `${percent}%`;
  }
  return String(fee);
}

function useEscape(onEscape: () => void, disabled: boolean) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || disabled || event.isComposing) return;
      const dialog = dialogRef.current;
      const active = document.activeElement;
      const outside = active && active !== document.body && !dialog?.contains(active);
      if (outside && active.closest('[role="dialog"], [data-movable-dialog]')) return;
      if (outside && dialog?.closest('[data-floating="true"]')) return;
      if (dialog?.querySelector('[aria-expanded="true"]')) return;
      onEscape();
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [onEscape, disabled]);
  return dialogRef;
}

function useCustomerCreditBalance(customerID: number, currency: string, existingAppliedOnThisOrder = 0) {
  const [ledger, setLedger] = useState<TradeCustomerCreditLedger | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!customerID || customerID <= 0) {
      setLedger(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    api
      .get<TradeCustomerCreditLedger>(`/trade/customers/${customerID}/credits`)
      .then((res) => {
        if (!cancelled && res.code === 0 && res.data) {
          setLedger(res.data);
        }
      })
      .catch(() => {
        if (!cancelled) setLedger(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [customerID]);

  const currentCurrencyBalance = useMemo(() => {
    const code = currency.trim().toUpperCase();
    const raw = ledger?.balances?.find((b) => b.currency.toUpperCase() === code)?.balance || 0;
    return Math.max(0, Math.round((raw + Math.max(0, existingAppliedOnThisOrder)) * 100) / 100);
  }, [ledger, currency, existingAppliedOnThisOrder]);

  return { ledger, loading, availableForOrder: currentCurrencyBalance };
}

const fieldClass =
  "h-9 w-full min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 text-sm text-slate-900 outline-none focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/15";

function PricingModeSwitcher({
  mode,
  onChange,
}: {
  mode: TradePricingMode;
  onChange: (next: TradePricingMode) => void;
}) {
  return (
    <div className="grid gap-2 sm:grid-cols-2" data-pricing-mode-switcher>
      <button
        type="button"
        onClick={() => onChange("ordoro_bundled")}
        className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition ${
          mode === "ordoro_bundled"
            ? "border-[#2F567E] bg-[#2F567E]/[0.06] ring-1 ring-[#2F567E]/30"
            : "border-slate-200 bg-white hover:border-slate-300"
        }`}
      >
        <span
          className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
            mode === "ordoro_bundled" ? "bg-[#2F567E] text-white" : "bg-slate-100 text-slate-500"
          }`}
        >
          <Calculator className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <div className="text-xs font-bold text-slate-900">Ordoro 整单核算模板（推荐 Ordoro 订单）</div>
          <div className="mt-0.5 text-[11px] leading-snug text-slate-500">
            按 <strong>Ordoro 实付总额（含客户支付的手续费） × 汇率 − 采购成本 − 货代运费</strong> 算真实利润。
          </div>
        </div>
      </button>

      <button
        type="button"
        onClick={() => onChange("itemized")}
        className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition ${
          mode === "itemized"
            ? "border-[#2F567E] bg-[#2F567E]/[0.06] ring-1 ring-[#2F567E]/30"
            : "border-slate-200 bg-white hover:border-slate-300"
        }`}
      >
        <span
          className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
            mode === "itemized" ? "bg-[#2F567E] text-white" : "bg-slate-100 text-slate-500"
          }`}
        >
          <Save className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <div className="text-xs font-bold text-slate-900">逐项明细报价模板（信用卡 / 电汇 / 手工 / AI 导表）</div>
          <div className="mt-0.5 text-[11px] leading-snug text-slate-500">
            逐行录对客产品报价×数量 + 报价运费，按 <strong>(货款 + 报价运费) × 汇率 − 采购成本 − 货代运费</strong> 算利润。
          </div>
        </div>
      </button>
    </div>
  );
}

function PricingGrid({
  lines,
  onChange,
  currency,
  showCost,
  pricingMode,
  canManageQuoteSheets = false,
  onPickCallableQuote,
  showRequiredErrors = false,
}: {
  lines: PricingLine[];
  onChange: (lines: PricingLine[]) => void;
  currency: string;
  showCost: boolean;
  pricingMode: TradePricingMode;
  canManageQuoteSheets?: boolean;
  onPickCallableQuote?: () => void;
  showRequiredErrors?: boolean;
}) {
  const gridRef = useRef<HTMLDivElement>(null);
  const [notice, setNotice] = useState("");
  const [rejected, setRejected] = useState<string | null>(null);
  const [priceEntryMode, setPriceEntryMode] = useState<"unit" | "line_total">("unit");
  const [showOptionalPIColumns, setShowOptionalPIColumns] = useState(() =>
    lines.some((l) => amountValue(l.sales_price) > 0 || amountValue(l.freight_amount) > 0),
  );

  // Linked historical quote sheet integration
  const [quoteBindings, setQuoteBindings] = useState<TradeQuoteSheetBinding[]>([]);
  const [quoteBindingsLoaded, setQuoteBindingsLoaded] = useState(false);
  const [quoteBindingsVersion, setQuoteBindingsVersion] = useState(0);
  const [batchSummaries, setBatchSummaries] = useState<Record<string, TradeQuoteSheetBatchSummary>>({});
  const [batchCanManage, setBatchCanManage] = useState(false);
  const [batchMatching, setBatchMatching] = useState(false);
  const [pickerRow, setPickerRow] = useState<number | null>(null);
  const [bindingsModalOpen, setBindingsModalOpen] = useState(false);

  const enabledBindings = useMemo(
    () => quoteBindings.filter((b) => b.enabled),
    [quoteBindings],
  );
  const effectiveCanManageBindings = canManageQuoteSheets || batchCanManage;

  const loadQuoteBindings = useCallback(async () => {
    try {
      const res = await api.get<TradeQuoteSheetBinding[]>("/trade/quote-sheets/bindings");
      if (res.code === 0 && Array.isArray(res.data)) {
        setQuoteBindings(res.data);
      }
    } finally {
      setQuoteBindingsLoaded(true);
    }
  }, []);

  useEffect(() => {
    void loadQuoteBindings();
  }, [loadQuoteBindings, quoteBindingsVersion]);

  const skuKeyList = useMemo(
    () =>
      Array.from(
        new Set(
          lines
            .map((l) => l.sku.trim())
            .filter((s) => s.length >= 2),
        ),
      ),
    [lines],
  );
  const skuListSignature = skuKeyList.join("\u0001");

  useEffect(() => {
    if (!quoteBindingsLoaded || enabledBindings.length === 0 || skuKeyList.length === 0) {
      if (skuKeyList.length === 0) setBatchSummaries({});
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setBatchMatching(true);
      try {
        const res = await api.post<TradeQuoteSheetBatchMatchResponse>(
          "/trade/quote-sheets/batch-match",
          { skus: skuKeyList },
        );
        if (!cancelled && res.code === 0 && res.data) {
          setBatchSummaries(res.data.results || {});
          setBatchCanManage(Boolean(res.data.can_manage_bindings));
        }
      } finally {
        if (!cancelled) setBatchMatching(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [quoteBindingsLoaded, enabledBindings.length, skuListSignature, quoteBindingsVersion, skuKeyList]);

  const applyQuoteMatchToRow = (
    rowIndex: number,
    match: TradeQuoteSheetMatch,
    mode: "purchase_only" | "purchase_and_sales",
  ) => {
    const next = [...lines];
    const current = next[rowIndex];
    if (!current) return;
    const updated: PricingLine = { ...current };
    if (!updated.sku.trim() && match.sku) {
      updated.sku = match.sku;
    }
    if (!updated.quantity.trim()) {
      updated.quantity = "1";
    }
    if (showCost) {
      if ((match.supplier_price || 0) > 0) {
        updated.purchase_price = String(match.supplier_price);
      }
      if (match.supplier_name) {
        updated.supplier_name = match.supplier_name;
      }
      if (match.supplier_currency) {
        updated.purchase_currency = match.supplier_currency.toUpperCase();
      }
    }
    if (mode === "purchase_and_sales" && (match.sales_price || 0) > 0) {
      updated.sales_price = String(match.sales_price);
    }
    next[rowIndex] = updated;
    onChange(next);
    setPickerRow(null);
    const parts: string[] = [];
    if (showCost && (match.supplier_price || 0) > 0) {
      parts.push(
        `采购价 ${match.supplier_currency || "CNY"} ${match.supplier_price}`,
      );
    }
    if (showCost && match.supplier_name) {
      parts.push(`供应商「${match.supplier_name}」`);
    }
    if (mode === "purchase_and_sales" && (match.sales_price || 0) > 0) {
      parts.push(`对客价 ${match.sales_price}`);
    }
    setNotice(
      `第 ${rowIndex + 1} 行已从《${match.binding_label || match.sheet_name}》${match.quote_date ? `（${match.quote_date}）` : ""}填入：${parts.join(" · ")}`,
    );
  };

  const autoFillCount = useMemo(() => {
    if (!showCost || enabledBindings.length === 0) return 0;
    let count = 0;
    for (const line of lines) {
      const sku = line.sku.trim();
      if (!sku || amountValue(line.purchase_price) > 0) continue;
      const summary = batchSummaries[sku];
      if (summary && (summary.latest_supplier_price || 0) > 0) {
        count += 1;
      }
    }
    return count;
  }, [showCost, enabledBindings.length, lines, batchSummaries]);

  const applyLatestQuoteMatchesToEmptyRows = () => {
    if (!showCost || enabledBindings.length === 0) return;
    let filled = 0;
    let multiChoice = 0;
    const next = lines.map((line) => {
      const sku = line.sku.trim();
      if (!sku || amountValue(line.purchase_price) > 0) return line;
      const summary = batchSummaries[sku];
      if (!summary || !(summary.latest_supplier_price || 0)) return line;
      filled += 1;
      if (summary.match_count > 1) multiChoice += 1;
      return {
        ...line,
        purchase_price: String(summary.latest_supplier_price),
        purchase_currency: (summary.latest_supplier_currency || line.purchase_currency || "CNY").toUpperCase(),
        supplier_name: line.supplier_name.trim() || summary.latest_supplier_name || "",
      };
    });
    if (filled === 0) {
      setNotice("没有需要自动填充的空采购价行，您可以点击行内「查表」按钮手动切换历史报价。");
      return;
    }
    onChange(next);
    setNotice(
      `已按最新历史报价自动填入 ${filled} 行采购价与供应商${multiChoice > 0 ? `（其中 ${multiChoice} 行有多条不同时间/供应商报价，可点击行内绿色标签切换）` : ""}。`,
    );
  };

  const isOrdoroBundled = pricingMode === "ordoro_bundled";
  const showSellingCols = !isOrdoroBundled || showOptionalPIColumns;

  const columns = useMemo<GridColumn[]>(
    () => [
      { key: "sku", label: "SKU / 型号", numeric: false, width: "min-w-[180px]" },
      { key: "quantity", label: "数量", numeric: true, width: "w-20" },
      ...(showSellingCols
        ? ([
            {
              key: "sales_price",
              label:
                priceEntryMode === "line_total"
                  ? `行货款总价（${currency}，自动÷数量）`
                  : isOrdoroBundled
                    ? `对客单价（${currency}，选填）`
                    : `对客单件报价（${currency}）`,
              numeric: true,
              width: priceEntryMode === "line_total" ? "w-44" : "w-32",
            },
            {
              key: "freight_amount",
              label: isOrdoroBundled ? `报价运费（${currency}，选填）` : `对客报价运费（${currency}，行总计）`,
              numeric: true,
              width: "w-36",
            },
          ] as GridColumn[])
        : []),
      ...(showCost
        ? ([
            { key: "purchase_price", label: "我方采购单价（CNY）", numeric: true, width: "w-36" },
            { key: "supplier_name", label: "供应商（选填）", numeric: false, width: "w-36" },
          ] as GridColumn[])
        : []),
    ],
    [currency, showCost, showSellingCols, priceEntryMode, isOrdoroBundled],
  );

  const focusCell = (row: number, column: number, attempts = 6) => {
    window.requestAnimationFrame(() => {
      const cell = gridRef.current?.querySelector<HTMLInputElement>(`[data-cell="${row}:${column}"]`);
      if (!cell) {
        if (attempts > 0) focusCell(row, column, attempts - 1);
        return;
      }
      cell.focus();
      cell.select();
    });
  };

  const setCell = (row: number, key: ColumnKey, value: string) =>
    onChange(lines.map((line, index) => (index === row ? { ...line, [key]: value } : line)));

  const reject = (row: number, column: GridColumn, raw: string) => {
    setRejected(`${row}:${column.key}`);
    setNotice(`第 ${row + 1} 行「${column.label}」只能填数字，「${raw.slice(0, 20)}」没有填入。`);
    window.setTimeout(() => setRejected(null), 900);
  };

  const pasteBlock = (row: number, columnIndex: number, text: string) => {
    let rows = splitClipboard(text);
    let mapping: Array<ColumnKey | null> = columns.slice(columnIndex).map((column) => column.key);
    const headerKeys = rows[0]?.map(headerKey) || [];
    if (rows.length > 1 && headerKeys.filter(Boolean).length >= 2) {
      mapping = headerKeys.map((key) => (key && columns.some((column) => column.key === key) ? key : null));
      rows = rows.slice(1);
    }
    if (showCost && mapping.includes("sku") && mapping.includes("purchase_price") &&
        headerKeys.includes("purchase_price") && headerKeys.includes("sku") && lines.some(l=>l.order_item_id)) {
      const {matches,issues}=matchSupplierCosts(lines,rows,mapping.indexOf("sku"),mapping.indexOf("purchase_price"));
      if(issues.length){
        setNotice("未写入成本，请核对："+issues.slice(0,5).join("、"));
        return;
      }
      onChange(lines.map((line,i)=>matches.has(i)?{...line,purchase_price:matches.get(i)!}:line));
      setNotice("已按型号匹配 "+matches.size+" 行采购单价，保存前请核对。");
      return;
    }
    const next = [...lines];
    const problems: string[] = [];
    rows.forEach((cells, offset) => {
      const target = row + offset;
      if (!next[target]) next[target] = newPricingLine();
      const line = { ...next[target] };
      cells.forEach((raw, cellIndex) => {
        const key = mapping[cellIndex];
        if (!key) return;
        const column = columns.find((item) => item.key === key)!;
        if (!column.numeric) {
          line[key] = raw;
          return;
        }
        const parsed = parseAmountText(raw);
        if (parsed === null) problems.push(`第 ${target + 1} 行${column.label}「${raw.slice(0, 16)}」`);
        else line[key] = parsed;
      });
      next[target] = line;
    });
    onChange(next);
    setNotice(
      problems.length
        ? `已粘贴 ${rows.length} 行；以下内容不是数字，没有填入：${problems.slice(0, 4).join("、")}${problems.length > 4 ? ` 等 ${problems.length} 处` : ""}`
        : `已粘贴 ${rows.length} 行。`,
    );
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>, row: number, column: number) => {
    if (event.nativeEvent.isComposing) return;
    const input = event.currentTarget;
    const atStart = input.selectionStart === 0 && input.selectionEnd === 0;
    const atEnd = input.selectionStart === input.value.length && input.selectionEnd === input.value.length;
    if (event.key === "Enter" || (event.key === "ArrowDown" && !event.altKey)) {
      event.preventDefault();
      const down = event.key === "Enter" && event.shiftKey ? row - 1 : row + 1;
      if (down < 0) return;
      if (down >= lines.length) {
        if (!lineUsed(lines[row])) return;
        onChange([...lines, newPricingLine()]);
      }
      focusCell(down, column);
    } else if (event.key === "ArrowUp" && row > 0) {
      event.preventDefault();
      focusCell(row - 1, column);
    } else if (event.key === "ArrowLeft" && atStart && column > 0) {
      event.preventDefault();
      focusCell(row, column - 1);
    } else if (event.key === "ArrowRight" && atEnd && column < columns.length - 1) {
      event.preventDefault();
      focusCell(row, column + 1);
    }
  };

  const remove = (row: number) => {
    if ((lines[row]?.cancelled_quantity || 0) > 0) {
      setNotice("该产品行已登记缺货退款或客户挂账，请先在订单详情页「缺货/退款」中恢复后再删除。");
      return;
    }
    const next = lines.filter((_, index) => index !== row);
    onChange(next.length ? next : [newPricingLine()]);
  };

  const missingPrice = isOrdoroBundled
    ? []
    : lines
        .map((line, index) => (lineUsed(line) && effectiveQtyOf(line) > 0 && amountValue(line.sales_price) <= 0 ? index + 1 : 0))
        .filter(Boolean);
  const anyLineUsed = lines.some(lineUsed);

  return (
    <div>
      {/* Linked Quote Sheets Status & One-Click Match Bar */}
      {quoteBindingsLoaded && (enabledBindings.length > 0 || effectiveCanManageBindings) && (
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-200/80 bg-gradient-to-r from-teal-50/80 via-white to-[#2F567E]/[0.04] px-3 py-2 text-xs">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-teal-800">
              <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-teal-600" />
              {enabledBindings.length > 0
                ? `已关联 ${enabledBindings.length} 张报价表`
                : "尚未关联历史报价表"}
            </span>
            {enabledBindings.length > 0 ? (
              <span className="truncate text-[11px] text-slate-600">
                {enabledBindings
                  .slice(0, 2)
                  .map((b) => b.label || `${b.workbook_name}·${b.sheet_name}`)
                  .join(" / ")}
                {enabledBindings.length > 2 ? ` 等 ${enabledBindings.length} 张` : ""}
              </span>
            ) : (
              <span className="text-[11px] text-slate-500">
                绑定《博睿凯外贸销售统计表》后，录型号自动搜历史供应商报价与不同时间价格对比
              </span>
            )}
            {batchMatching && (
              <span className="inline-flex items-center gap-1 text-[11px] text-teal-700">
                <Loader2 className="h-3 w-3 animate-spin" />
                正在匹配型号...
              </span>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {showCost && autoFillCount > 0 && (
              <button
                type="button"
                onClick={applyLatestQuoteMatchesToEmptyRows}
                className="inline-flex h-7 items-center gap-1 rounded-lg bg-teal-600 px-2.5 text-[11px] font-semibold text-white shadow-2xs transition hover:bg-teal-700"
              >
                <Sparkles className="h-3 w-3" />
                一键填入最新采购价 ({autoFillCount}行)
              </button>
            )}
            {effectiveCanManageBindings && (
              <button
                type="button"
                onClick={() => setBindingsModalOpen(true)}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                <Link2 className="h-3 w-3 text-[#2F567E]" />
                {enabledBindings.length > 0 ? "管理关联表" : "立即关联报价表"}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-medium text-slate-600">
          {isOrdoroBundled
            ? "填写采购单价，或粘贴带「SKU、采购单价」表头的两列，自动按型号匹配。"
            : "产品报价与采购成本明细"}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {onPickCallableQuote && (
            <button
              type="button"
              onClick={onPickCallableQuote}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#2F567E]/30 bg-[#2F567E]/8 px-2.5 text-[11px] font-semibold text-[#2F567E] transition hover:bg-[#2F567E]/15"
            >
              <Sparkles className="h-3 w-3" />
              从采购核价调用
            </button>
          )}
          {isOrdoroBundled && (
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50">
              <input
                type="checkbox"
                checked={showOptionalPIColumns}
                onChange={(e) => setShowOptionalPIColumns(e.target.checked)}
                className="rounded border-slate-300"
              />
              展开选填 PI 对客报价/运费列（仅核对用，不影响利润）
            </label>
          )}
          {showSellingCols && (
            <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              <button
                type="button"
                onClick={() => setPriceEntryMode("unit")}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  priceEntryMode === "unit" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500 hover:text-slate-800"
                }`}
              >
                按单件报价填
              </button>
              <button
                type="button"
                onClick={() => setPriceEntryMode("line_total")}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  priceEntryMode === "line_total" ? "bg-white text-[#2F567E] shadow-2xs" : "text-slate-500 hover:text-slate-800"
                }`}
              >
                按行总价填（÷数量）
              </button>
            </div>
          )}
        </div>
      </div>

      <div ref={gridRef} className="overflow-x-auto rounded-lg border border-slate-200" data-pricing-grid>
        <table className={`w-full border-collapse text-sm ${showSellingCols ? "min-w-[820px]" : "min-w-[600px]"}`}>
          <thead className="bg-slate-50 text-left text-xs text-slate-600">
            <tr>
              <th className="w-9 border-b border-r border-slate-200 px-2 py-2 text-center">#</th>
              {columns.map((column) => (
                <th key={column.key} className={`${column.width} border-b border-r border-slate-200 px-2 py-2 font-semibold`}>
                  {column.label}
                  {(column.key === "sku" || column.key === "quantity") && (
                    <span className="ml-0.5 text-rose-500">*</span>
                  )}
                </th>
              ))}
              <th className="w-40 border-b border-r border-slate-200 px-2 py-2 text-right font-semibold">
                {isOrdoroBundled && !showOptionalPIColumns ? "采购成本小计（CNY）" : `行小计（${currency} / 采购）`}
              </th>
              <th className="w-9 border-b border-slate-200" />
            </tr>
          </thead>
          <tbody>
            {lines.map((line, row) => {
              const origQty = amountValue(line.quantity);
              const effQty = effectiveQtyOf(line);
              const effFreight = effectiveFreightOf(line);
              const unitSale = amountValue(line.sales_price);
              const goodsSubtotal = effQty * unitSale;
              const lineSubtotal = goodsSubtotal + effFreight;
              const purchaseSubtotalCNY = effQty * amountValue(line.purchase_price);
              const cancelledQty = line.cancelled_quantity || 0;
              const isFullyCancelled = cancelledQty > 0 && effQty <= 0;

              return (
                <tr key={line.key} data-pricing-line className={`group ${isFullyCancelled ? "bg-slate-50/70" : ""}`}>
                  <td className="border-b border-r border-slate-200 bg-slate-50 px-2 text-center text-xs text-slate-400">
                    {row + 1}
                  </td>
                  {columns.map((column, columnIndex) => {
                    const isLineTotalCell = column.key === "sales_price" && priceEntryMode === "line_total";
                    const rawQtyForTotal = amountValue(line.quantity) > 0 ? amountValue(line.quantity) : 1;
                    const value = isLineTotalCell
                      ? amountValue(line.sales_price) > 0
                        ? String(Math.round(amountValue(line.sales_price) * rawQtyForTotal * 100) / 100)
                        : ""
                      : line[column.key];
                    const flagged = rejected === `${row}:${column.key}`;
                    const usedRow = lineUsed(line);
                    const skuMissing = (!anyLineUsed && row === 0) || (usedRow && !line.sku.trim());
                    const qtyMissing = usedRow && amountValue(line.quantity) <= 0;
                    const priceMissing =
                      !isOrdoroBundled &&
                      column.key === "sales_price" &&
                      usedRow &&
                      effQty > 0 &&
                      amountValue(line.sales_price) <= 0;
                    const cellMissing =
                      (column.key === "sku" && skuMissing) ||
                      (column.key === "quantity" && qtyMissing) ||
                      priceMissing;
                    const cellError =
                      flagged ||
                      (showRequiredErrors &&
                        ((column.key === "sku" && skuMissing) ||
                          (column.key === "quantity" && qtyMissing)));
                    const applyNumericCell = (clean: string) => {
                      if (!isLineTotalCell) {
                        setCell(row, column.key, clean);
                        return;
                      }
                      if (!clean) {
                        setCell(row, "sales_price", "");
                        return;
                      }
                      const totalNum = amountValue(clean);
                      const computedUnit = Math.round((totalNum / rawQtyForTotal) * 10000) / 10000;
                      setCell(row, "sales_price", String(computedUnit));
                    };
                    return (
                      <td
                        key={column.key}
                        className={`border-b border-r border-slate-200 p-0 align-top ${
                          flagged ? "bg-rose-100" : cellError ? "bg-rose-50/75" : cellMissing ? "bg-rose-50/35" : ""
                        }`}
                      >
                        <input
                          value={value}
                          data-cell={`${row}:${columnIndex}`}
                          inputMode={column.numeric ? "decimal" : undefined}
                          list={column.key === "supplier_name" ? "trade-pricing-suppliers" : undefined}
                          aria-label={`第 ${row + 1} 行${column.label.replace(/（.*）/, "")}`}
                          {...requiredFieldDataAttrs(cellError, !cellError && cellMissing)}
                          onChange={(event) => {
                            if (!column.numeric) {
                              setCell(row, column.key, event.target.value);
                              return;
                            }
                            const clean = sanitizeTypedNumber(event.target.value);
                            if (clean === null) reject(row, column, event.target.value);
                            else applyNumericCell(clean);
                          }}
                          onPaste={(event) => {
                            const text = event.clipboardData.getData("text");
                            if (/[\t\n]/.test(text.replace(/\n+$/, ""))) {
                              event.preventDefault();
                              pasteBlock(row, columnIndex, text);
                              return;
                            }
                            if (!column.numeric) return;
                            event.preventDefault();
                            const parsed = parseAmountText(text);
                            if (parsed === null) reject(row, column, text);
                            else applyNumericCell(parsed);
                          }}
                          onKeyDown={(event) => onKeyDown(event, row, columnIndex)}
                          placeholder={
                            row === 0 && column.key === "sku"
                              ? "必填，可直接粘贴 Excel 多行"
                              : column.key === "sku" && skuMissing
                                ? "必填 SKU"
                                : column.key === "quantity" && qtyMissing
                                  ? "必填数量"
                                  : priceMissing
                                    ? "待填报价"
                                    : isOrdoroBundled && (column.key === "sales_price" || column.key === "freight_amount")
                                      ? "选填"
                                      : undefined
                          }
                          className={`h-9 w-full min-w-0 bg-transparent px-2 outline-none transition focus:bg-sky-50/60 focus:ring-2 focus:ring-inset focus:ring-[#2F567E]/40 ${
                            column.numeric ? "text-right tabular-nums" : ""
                          } ${
                            cellError
                              ? "ring-2 ring-inset ring-rose-500"
                              : cellMissing
                                ? "ring-1 ring-inset ring-rose-400"
                                : ""
                          } ${isFullyCancelled ? "text-slate-400 line-through" : "text-slate-900"}`}
                        />
                        {isLineTotalCell && amountValue(line.sales_price) > 0 && (
                          <div className="px-2 pb-1 text-right text-[10px] text-slate-400 tabular-nums">
                            单价 {amountValue(line.sales_price).toFixed(2)}
                          </div>
                        )}
                        {column.key === "sku" && (line.source_callable_quote_id || (line.weight_kg && Number(line.weight_kg) > 0)) && (
                          <div className="flex flex-wrap items-center gap-1 px-2 pb-1 text-[10px]">
                            {line.source_callable_quote_id && (
                              <span className="rounded bg-sky-50 px-1 py-0.5 font-semibold text-[#2F567E]">
                                核价调用{line.source_quote_code ? ` · ${line.source_quote_code}` : ""}
                              </span>
                            )}
                            {line.weight_kg && Number(line.weight_kg) > 0 && (
                              <span className="rounded bg-slate-100 px-1 py-0.5 font-mono text-slate-600">
                                {line.weight_kg} kg
                              </span>
                            )}
                          </div>
                        )}
                        {column.key === "quantity" && cancelledQty > 0 && (
                          <div className="px-1.5 pb-1 text-right text-[10px] font-medium text-amber-700">
                            有效 {effQty} / 缺货 {cancelledQty}
                          </div>
                        )}
                        {enabledBindings.length > 0 &&
                          ((showCost && column.key === "purchase_price") ||
                            (!showCost && column.key === "sku")) && (() => {
                            const skuTrim = line.sku.trim();
                            const summary = skuTrim ? batchSummaries[skuTrim] : undefined;
                            const hasMatch = Boolean(summary && summary.match_count > 0);
                            const priceRangeText =
                              showCost && summary && (summary.min_supplier_price || 0) > 0
                                ? summary.max_supplier_price &&
                                  summary.max_supplier_price > (summary.min_supplier_price || 0)
                                  ? `${summary.latest_supplier_currency || "CNY"} ${summary.min_supplier_price}~${summary.max_supplier_price}`
                                  : `${summary.latest_supplier_currency || "CNY"} ${summary.min_supplier_price}`
                                : !showCost && summary && (summary.latest_sales_price || 0) > 0
                                  ? `${summary.latest_sales_currency || "USD"} ${summary.latest_sales_price}`
                                  : "";
                            return (
                              <div className="flex justify-end px-1.5 pb-1">
                                <button
                                  type="button"
                                  tabIndex={-1}
                                  onClick={() => setPickerRow(row)}
                                  title={
                                    hasMatch
                                      ? `在关联报价表中找到 ${summary?.match_count} 条历史记录，点击对比并选择`
                                      : "在关联报价表中搜索历史价格"
                                  }
                                  className={`inline-flex max-w-full items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold transition ${
                                    hasMatch
                                      ? "bg-teal-50 text-teal-700 ring-1 ring-teal-200 hover:bg-teal-100"
                                      : "text-slate-400 hover:bg-slate-100 hover:text-[#2F567E]"
                                  }`}
                                >
                                  <Search className="h-2.5 w-2.5 shrink-0" />
                                  <span className="truncate">
                                    {hasMatch
                                      ? `选价(${summary?.match_count}条)${priceRangeText ? ` · ${priceRangeText}` : ""}`
                                      : "查报价表"}
                                  </span>
                                </button>
                              </div>
                            );
                          })()}
                      </td>
                    );
                  })}
                  <td className="border-b border-r border-slate-200 bg-slate-50/60 px-2 py-1 text-right tabular-nums">
                    {isFullyCancelled ? (
                      <span className="inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
                        {line.cancel_settlement === "credit" ? "已转挂账 · 不计本单" : "已缺货退款 · 不计本单"}
                      </span>
                    ) : isOrdoroBundled && !showOptionalPIColumns ? (
                      <div className="leading-tight">
                        <div className="font-semibold text-slate-800">
                          {purchaseSubtotalCNY > 0
                            ? `${line.purchase_currency} ${purchaseSubtotalCNY.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                            : "-"}
                        </div>
                        {purchaseSubtotalCNY > 0 && effQty > 0 && (
                          <div className="text-[11px] text-slate-500">
                            {amountValue(line.purchase_price)} × {effQty}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="leading-tight">
                        <div className="font-semibold text-slate-800">{lineSubtotal.toFixed(2)}</div>
                        <div className="text-[11px] text-slate-500">
                          {origQty > 1 ? `${unitSale.toFixed(2)}×${effQty}` : `货款 ${goodsSubtotal.toFixed(2)}`}
                          {effFreight > 0 ? ` + 运 ${effFreight.toFixed(2)}` : ""}
                        </div>
                        {showCost && purchaseSubtotalCNY > 0 && (
                          <div className="text-[10px] text-slate-400">
                            采 {line.purchase_currency} {purchaseSubtotalCNY.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}
                          </div>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="border-b border-slate-200 text-center">
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => remove(row)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded text-slate-300 hover:bg-rose-50 hover:text-rose-600 group-hover:text-slate-400"
                      title="删除这一行"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => {
            onChange([...lines, newPricingLine()]);
            focusCell(lines.length, 0);
          }}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-dashed border-slate-300 px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50"
        >
          <Plus className="h-3.5 w-3.5" />
          添加一行
        </button>
        <span className="text-xs text-slate-500">
          {isOrdoroBundled
            ? "采购单价填人民币单件进价，系统自动乘以有效数量汇总采购总成本。"
            : "售价/采购价均填单件价格（自动×有效数量）；对客报价运费填该行总运费。支持 Excel 直接粘贴多行。"}
        </span>
      </div>
      {notice && (
        <div role="status" className="mt-2 rounded-lg bg-slate-100 px-3 py-1.5 text-xs text-slate-600">
          {notice}
        </div>
      )}
      {missingPrice.length > 0 && (
        <div className="mt-2 text-xs text-amber-700">
          第 {missingPrice.slice(0, 8).join("、")} 行还没有填对客报价，保存后利润会少算。
        </div>
      )}

      {pickerRow !== null && lines[pickerRow] && (
        <QuoteSheetPickerModal
          initialQuery={lines[pickerRow].sku.trim()}
          targetLabel={`第 ${pickerRow + 1} 行${lines[pickerRow].sku.trim() ? ` · ${lines[pickerRow].sku.trim()}` : ""}`}
          bindings={quoteBindings}
          allowFillSales={!isOrdoroBundled || showOptionalPIColumns}
          canManageBindings={effectiveCanManageBindings}
          onSelect={(match, mode) => applyQuoteMatchToRow(pickerRow, match, mode)}
          onOpenBindings={
            effectiveCanManageBindings
              ? () => {
                  setPickerRow(null);
                  setBindingsModalOpen(true);
                }
              : undefined
          }
          onClose={() => setPickerRow(null)}
        />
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

function ProfitSummary({
  quotedFreight = 0,
  pricingMode,
  ordoroGross,
  lines,
  currency,
  rate,
  fee,
  actualFreightCNY,
  additionalCostOrderCur,
  creditApplied,
  showCost,
  isDomestic = false,
}: {
  pricingMode: TradePricingMode;
  quotedFreight?: number;
  ordoroGross: number;
  lines: PricingLine[];
  currency: string;
  rate: number;
  fee: number;
  actualFreightCNY: number;
  additionalCostOrderCur: number;
  creditApplied: number;
  showCost: boolean;
  isDomestic?: boolean;
}) {
  const result = useMemo(
    () =>
      calculateTradeProfitPreview({
        quotedFreight,
        pricingMode,
        ordoroGross,
        currency,
        rate,
        fee,
        actualFreightCNY,
        additionalCostOrderCur,
        creditApplied,
        lines: lines.filter(lineUsed).map((line) => ({
          quantity: amountValue(line.quantity),
          cancelledQuantity: line.cancelled_quantity,
          cancelSettlement: line.cancel_settlement,
          cancelFreightRefund: line.cancel_freight_refund,
          salesPrice: amountValue(line.sales_price),
          freightAmount: amountValue(line.freight_amount),
          purchasePrice: amountValue(line.purchase_price),
          purchaseCurrency: line.purchase_currency,
          costExchangeRate: line.cost_exchange_rate,
        })),
      }),
    [quotedFreight, pricingMode, ordoroGross, lines, currency, rate, fee, actualFreightCNY, additionalCostOrderCur, creditApplied],
  );

  const fmtNum = (n: number) => n.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 text-xs" data-profit-preview>
      {/* Row 1: Customer Payment Split Breakdown (NO vague lumped total!) */}
      <div className="rounded-lg border border-slate-200/80 bg-white p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-slate-800">
            ① 客户付款拆分明细（{result.isOrdoro ? "Ordoro 整单模板" : "逐项明细报价模板"}）
          </span>
          {result.cancelledQty > 0 && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
              有效 {result.effectiveQty} 件 · 已扣减缺货 {result.cancelledQty} 件
            </span>
          )}
        </div>

        {result.isOrdoro ? (
          <div className="grid gap-2 sm:grid-cols-4">
            <div className="rounded-md bg-slate-50 px-2.5 py-2">
              <div className="text-[11px] text-slate-500">Ordoro 导入金额</div>
              <div className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900" data-payment-total>
                {money(ordoroGross, currency)}
              </div>
            </div>
            <div className="rounded-md bg-slate-50 px-2.5 py-2">
              <div className="text-[11px] text-slate-500">其中客户付 PayPal 费</div>
              <div className="mt-0.5 text-sm font-semibold tabular-nums text-slate-700">
                {money(fee, currency)}
              </div>
              <div className="text-[10px] text-slate-400">已包含在收入中</div>
            </div>
            <div className="rounded-md bg-[#2F567E]/[0.06] px-2.5 py-2">
              <div className="text-[11px] text-[#2F567E]">订单收入</div>
              <div className="mt-0.5 text-sm font-bold tabular-nums text-[#2F567E]" data-net-revenue>
                {money(result.netRevenue, currency)}
              </div>
              {(result.goods > 0 || result.freight > 0) && (
                <div className="text-[10px] text-slate-500 tabular-nums">
                  参考：货 {fmtNum(result.goods)} + 运 {fmtNum(result.freight)}
                </div>
              )}
            </div>
            <div className="rounded-md bg-slate-50 px-2.5 py-2">
              <div className="text-[11px] text-slate-500">
                按指定汇率折算 CNY {result.cnyRate > 0 ? `(×${result.cnyRate})` : ""}
              </div>
              <div className="mt-0.5 text-sm font-bold tabular-nums text-slate-900">
                {result.rateMissing ? "请先填写汇率" : money(result.netRevenueCNY, "CNY")}
              </div>
            </div>
          </div>
        ) : (
          <div className="grid gap-2 sm:grid-cols-4">
            <div className="rounded-md bg-slate-50 px-2.5 py-2">
              <div className="text-[11px] text-slate-500">产品报价合计（{result.effectiveQty} 件）</div>
              <div className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900">
                {money(result.goods, currency)}
              </div>
            </div>
            <div className="rounded-md bg-slate-50 px-2.5 py-2">
              <div className="text-[11px] text-slate-500">+ 对客报价运费</div>
              <div className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900">
                {money(result.freight, currency)}
              </div>
            </div>
            <div className="rounded-md bg-[#2F567E]/[0.06] px-2.5 py-2">
              <div className="text-[11px] text-[#2F567E]">订单收入（含手续费）</div>
              <div className="mt-0.5 text-sm font-bold tabular-nums text-[#2F567E]" data-net-revenue>
                {money(result.netRevenue, currency)}
              </div>
              {currency !== "CNY" && (
                <div className="text-[10px] text-slate-500 tabular-nums">
                  {result.rateMissing ? "填汇率后折 CNY" : `× ${result.cnyRate} = ${money(result.netRevenueCNY, "CNY")}`}
                </div>
              )}
            </div>
            <div className="rounded-md bg-slate-50 px-2.5 py-2">
              <div className="text-[11px] text-slate-500">客户支付手续费（已计入）</div>
              <div className="mt-0.5 text-sm font-semibold tabular-nums text-slate-700">
                {money(fee, currency)}
              </div>
              <div className="text-[10px] text-slate-400 tabular-nums" data-payment-total>
                水单总打款 {money(result.grossPayment, currency)}
              </div>
            </div>
          </div>
        )}

        {creditApplied > 0 && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50/70 px-2.5 py-1.5 text-[11px] text-amber-900">
            <span>
              历史客户挂账抵扣：<strong>- {money(creditApplied, currency)}</strong>（仅扣减客户本次打款，不影响本单订单收入与真实利润）
            </span>
            <span className="font-bold tabular-nums">本次客户实需打款：{money(result.cashDue, currency)}</span>
          </div>
        )}
      </div>

      {/* Row 2: Our Costs & Real Profit Formula */}
      {showCost && (
        <div className="rounded-lg border border-slate-200/80 bg-white p-3">
          <div className="grid gap-2 sm:grid-cols-4">
            <div className="rounded-md bg-slate-50 px-2.5 py-2">
              <div className="text-[11px] text-slate-500">② 采购成本（采购单价×数量）</div>
              <div className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900">
                {money(result.productCostCNY, "CNY")}
              </div>
              {!result.costKnown && <div className="text-[10px] text-amber-600">请核对采购单价、成本汇率和实际运费</div>}
            </div>
            <div className="rounded-md bg-slate-50 px-2.5 py-2">
              <div className="text-[11px] text-slate-500">
                {isDomestic ? "③ 国内快递 / 物流费（CNY）" : "③ 货代实际运费（CNY）"}
              </div>
              <div className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900">
                {money(result.realFreightCNY, "CNY")}
              </div>
              {result.realAddCNY > 0 && (
                <div className="text-[10px] text-slate-500 tabular-nums">
                  + 附加成本 {money(result.realAddCNY, "CNY")}
                </div>
              )}
            </div>
            <div className="rounded-md bg-emerald-50/70 px-2.5 py-2 sm:col-span-2">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[11px] font-medium text-emerald-800">{result.costKnown?"利润预览":"暂估利润 · 成本待补"}</span>
                <span className="text-[11px] font-semibold tabular-nums text-emerald-700">
                  {result.rateMissing ? "-" : `利润率 ${result.margin.toFixed(1)}%`}
                </span>
              </div>
              <div
                data-profit-value
                className={`mt-0.5 text-base font-bold tabular-nums ${result.profitCNY < 0 ? "text-rose-600" : "text-emerald-700"}`}
              >
                {result.rateMissing ? "请明确填写汇率后自动计算" : money(result.profitCNY, "CNY")}
              </div>
              {!result.rateMissing && (
                <div className="mt-0.5 text-[11px] text-slate-600 tabular-nums">
                  验算：
                  {`${fmtNum(result.netRevenue)} × ${result.cnyRate}`}
                  {` − 采 ${fmtNum(result.productCostCNY)} − ${isDomestic ? "快递" : "货代"} ${fmtNum(result.realFreightCNY)}`}
                  {result.realAddCNY > 0 ? ` − 附加 ${fmtNum(result.realAddCNY)}` : ""}
                  {` = ¥${fmtNum(result.profitCNY)}`}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function NumberField({
  label,
  value,
  onChange,
  placeholder,
  disabled,
  allowPercent,
  required = false,
  missing = false,
  invalid = false,
  errorMessage,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  allowPercent?: boolean;
  required?: boolean;
  missing?: boolean;
  invalid?: boolean;
  errorMessage?: string;
}) {
  const [error, setError] = useState(false);
  const accept = (raw: string, pasted: boolean) => {
    const percent = allowPercent && /[%％]\s*$/.test(raw);
    const body = percent ? raw.replace(/[%％]\s*$/, "") : raw;
    const clean = pasted ? parseAmountText(body) : sanitizeTypedNumber(body);
    if (clean === null) {
      setError(true);
      window.setTimeout(() => setError(false), 900);
      return;
    }
    onChange(percent ? `${clean}%` : clean);
  };
  const isErr = Boolean(invalid) || error;
  const isMissing = !isErr && Boolean(missing);
  return (
    <label className="block text-sm">
      <span className="mb-1 block text-xs font-medium text-slate-600">
        {label}
        {required && <span className="ml-0.5 text-rose-500">*</span>}
      </span>
      <input
        value={value}
        disabled={disabled}
        inputMode="decimal"
        aria-label={label}
        {...requiredFieldDataAttrs(isErr, isMissing)}
        onChange={(event) => accept(event.target.value, false)}
        onPaste={(event) => {
          event.preventDefault();
          accept(event.clipboardData.getData("text"), true);
        }}
        placeholder={placeholder}
        className={`${fieldClass} transition disabled:bg-slate-50 disabled:text-slate-400 ${requiredFieldClass({
          missing: isMissing,
          error: isErr,
          disabled,
          normalClass: "",
        })}`}
      />
      {invalid && errorMessage && (
        <span className="mt-1 block text-[11px] font-medium text-rose-600">{errorMessage}</span>
      )}
    </label>
  );
}

function OrdoroBundledHeaderFields({
  currency,
  rate,
  ordoroGross,
  fee,
  submitted = false,
  onCurrencyChange,
  onRateChange,
  onOrdoroGrossChange,
  onFeeChange,
}: {
  currency: string;
  rate: string;
  ordoroGross: string;
  fee: string;
  submitted?: boolean;
  onCurrencyChange: (value: string) => void;
  onRateChange: (value: string) => void;
  onOrdoroGrossChange: (value: string) => void;
  onFeeChange: (value: string) => void;
}) {
  const grossNum = amountValue(ordoroGross);
  const feeNum = ordoroFeeAmount(fee, grossNum);
  const netNum = Math.max(0, Math.round((grossNum - feeNum) * 100) / 100);

  return (
    <div className="grid gap-3 rounded-xl border border-[#2F567E]/25 bg-[#2F567E]/[0.03] p-3.5 sm:grid-cols-2 lg:grid-cols-4">
      <label className="block text-sm">
        <span className="mb-1 block text-xs font-medium text-slate-600">售价币种</span>
        <CurrencyCombobox value={currency} onChange={onCurrencyChange} />
      </label>

      <div>
        <NumberField
          label={`明确结算汇率（1 ${currency} = ? CNY）`}
          value={currency === "CNY" ? "1" : rate}
          disabled={currency === "CNY"}
          onChange={onRateChange}
          placeholder="例如 7.0 或 7.15"
        />
        <div className="mt-1 text-[11px] text-slate-500">填多少汇率就严格按多少折算</div>
      </div>

      <div>
        <NumberField
          label={`Ordoro 导入总金额（${currency}）`}
          required
          missing={grossNum <= 0}
          invalid={submitted && grossNum <= 0}
          errorMessage="请填写 Ordoro 导入总金额"
          value={ordoroGross}
          onChange={onOrdoroGrossChange}
          placeholder="如 667.80（含运费与 PayPal 费）"
        />
        <div className="mt-1 text-[11px] text-[#2F567E] tabular-nums">
          货款和运费小计：{money(netNum, currency)}
        </div>
      </div>

      <div>
        <NumberField
          label={`内含客户付 PayPal 费（${currency}，可填 5%）`}
          value={fee}
          onChange={onFeeChange}
          placeholder="默认 5%（= 总价 − 总价÷1.05）"
          allowPercent
        />
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
          <button
            type="button"
            onClick={() => onFeeChange(`${PAYPAL_FEE_PERCENT}%`)}
            className={`rounded-md border px-1.5 py-0.5 ${
              fee.trim() === `${PAYPAL_FEE_PERCENT}%`
                ? "border-[#2F567E]/40 bg-[#2F567E]/10 text-[#2F567E]"
                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            }`}
          >
            PayPal {PAYPAL_FEE_PERCENT}%
          </button>
          <button
            type="button"
            onClick={() => onFeeChange("")}
            className={`rounded-md border px-1.5 py-0.5 ${
              !fee.trim()
                ? "border-[#2F567E]/40 bg-[#2F567E]/10 text-[#2F567E]"
                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            }`}
          >
            无手续费
          </button>
          {fee.trim().endsWith("%") && grossNum > 0 && (
            <span className="text-slate-500 tabular-nums">= {money(feeNum, currency)}</span>
          )}
        </div>
      </div>
    </div>
  );
}

function OrderMoneyFields({
  currency,
  rate,
  fee,
  feeBase,
  paymentMethod,
  onCurrencyChange,
  onRateChange,
  onFeeChange,
  onPaymentMethodChange,
}: {
  currency: string;
  rate: string;
  fee: string;
  feeBase: number;
  paymentMethod: string;
  onCurrencyChange: (value: string) => void;
  onRateChange: (value: string) => void;
  onFeeChange: (value: string) => void;
  onPaymentMethodChange: (value: string) => void;
}) {
  return (
    <>
      <label className="block text-sm">
        <span className="mb-1 block text-xs font-medium text-slate-600">售价币种</span>
        <CurrencyCombobox value={currency} onChange={onCurrencyChange} />
      </label>
      <div>
        <NumberField
          label={`明确结算汇率（1 ${currency} = ? CNY）`}
          value={currency === "CNY" ? "1" : rate}
          disabled={currency === "CNY"}
          onChange={onRateChange}
          placeholder="例如 7.0 或 7.15"
        />
        <div className="mt-1 text-[11px] text-slate-500">填多少汇率就严格按多少折算</div>
      </div>
      <label className="block text-sm">
        <span className="mb-1 block text-xs font-medium text-slate-600">收款方式</span>
        <input
          value={paymentMethod}
          list="trade-payment-options"
          onChange={(event) => onPaymentMethodChange(event.target.value)}
          placeholder="PayPal / 信用卡 / T/T 电汇"
          aria-label="收款方式"
          className={fieldClass}
        />
      </label>
      <div>
        <NumberField
          label={`客户支付的手续费（${currency}，计入收入）`}
          value={fee}
          onChange={onFeeChange}
          placeholder="如 PayPal 5% 或实填金额"
          allowPercent
        />
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
          <button
            type="button"
            onClick={() => {
              onFeeChange(`${PAYPAL_FEE_PERCENT}%`);
              if (!paymentMethod.trim() || /bank|t\/t|电汇|银行/i.test(paymentMethod)) onPaymentMethodChange("PayPal");
            }}
            className={`rounded-md border px-1.5 py-0.5 ${
              fee.trim() === `${PAYPAL_FEE_PERCENT}%`
                ? "border-[#2F567E]/40 bg-[#2F567E]/10 text-[#2F567E]"
                : "border-slate-200 text-slate-600 hover:bg-slate-50"
            }`}
          >
            PayPal {PAYPAL_FEE_PERCENT}%
          </button>
          <button
            type="button"
            onClick={() => {
              onFeeChange("");
              if (!paymentMethod.trim() || /paypal/i.test(paymentMethod)) onPaymentMethodChange("信用卡 / T/T");
            }}
            className={`rounded-md border px-1.5 py-0.5 ${
              !fee.trim()
                ? "border-[#2F567E]/40 bg-[#2F567E]/10 text-[#2F567E]"
                : "border-slate-200 text-slate-600 hover:bg-slate-50"
            }`}
          >
            无手续费
          </button>
          {fee.trim().endsWith("%") && (
            <span className="text-slate-500 tabular-nums">
              = {money(itemizedFeeAmount(fee, feeBase), currency)}（计入收入）
            </span>
          )}
        </div>
      </div>
    </>
  );
}

function CostAndCreditSection({
  currency,
  showCost,
  isDomestic = false,
  actualFreightCNY,
  actualFreightNotes,
  additionalCostOrderCur,
  additionalCostNotes,
  creditApplied,
  availableCredit,
  creditLoading,
  grossPayment,
  onActualFreightChange,
  onActualFreightNotesChange,
  onAdditionalCostChange,
  onAdditionalCostNotesChange,
  onCreditAppliedChange,
}: {
  currency: string;
  showCost: boolean;
  isDomestic?: boolean;
  actualFreightCNY: string;
  actualFreightNotes: string;
  additionalCostOrderCur: string;
  additionalCostNotes: string;
  creditApplied: string;
  availableCredit: number;
  creditLoading: boolean;
  grossPayment: number;
  onActualFreightChange: (v: string) => void;
  onActualFreightNotesChange: (v: string) => void;
  onAdditionalCostChange: (v: string) => void;
  onAdditionalCostNotesChange: (v: string) => void;
  onCreditAppliedChange: (v: string) => void;
}) {
  const maxSuggestedCredit = Math.max(0, Math.round(Math.min(availableCredit, grossPayment) * 100) / 100);

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-semibold text-slate-800">
          {showCost
            ? isDomestic
              ? "国内快递运费（CNY，选填）、附加杂费与客户挂账抵扣"
              : "货代报给我的运费价格（CNY）、附加杂费与客户挂账抵扣"
            : "客户挂账余额抵扣"}
        </div>
        {creditLoading ? (
          <span className="inline-flex items-center gap-1 text-xs text-slate-400">
            <Loader2 className="h-3 w-3 animate-spin" /> 查询客户余额...
          </span>
        ) : availableCredit > 0 ? (
          <div className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs text-amber-800">
            <Wallet className="h-3.5 w-3.5 shrink-0 text-amber-700" />
            <span>
              该客户当前有可用挂账余额 <strong>{money(availableCredit, currency)}</strong>（来自历史缺货未退金额）
            </span>
            {maxSuggestedCredit > 0 && (
              <button
                type="button"
                onClick={() => onCreditAppliedChange(String(maxSuggestedCredit))}
                className="rounded bg-amber-700 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-amber-800"
              >
                一键抵扣 {money(maxSuggestedCredit, currency)}
              </button>
            )}
          </div>
        ) : null}
      </div>

      <div className={`grid gap-3 ${showCost ? "sm:grid-cols-2 lg:grid-cols-5" : "sm:grid-cols-2"}`}>
        {showCost && (
          <>
            <NumberField
              label={isDomestic ? "国内快递运费（CNY，选填）" : "货代报给我的运费价格（CNY）"}
              value={actualFreightCNY}
              onChange={onActualFreightChange}
              placeholder={isDomestic ? "顺丰/德邦国内运费，无运费可填 0" : "货代实报人民币运费，无运费填 0"}
            />
            <label className="block text-sm">
              <span className="mb-1 block text-xs font-medium text-slate-600">
                {isDomestic ? "国内快递备注（选填）" : "货代/渠道备注（选填）"}
              </span>
              <input
                value={actualFreightNotes}
                onChange={(e) => onActualFreightNotesChange(e.target.value)}
                placeholder={isDomestic ? "如 顺丰包邮 / 到付 / 客户自提" : "如 UPS/DHL 货代与计费重"}
                className={fieldClass}
              />
            </label>
            <NumberField
              label={`附加成本（${currency}，选填）`}
              value={additionalCostOrderCur}
              onChange={onAdditionalCostChange}
              placeholder="包装 / 报关 / 杂费"
            />
            <label className="block text-sm">
              <span className="mb-1 block text-xs font-medium text-slate-600">附加成本说明</span>
              <input
                value={additionalCostNotes}
                onChange={(e) => onAdditionalCostNotesChange(e.target.value)}
                placeholder="如木箱包装费、国内快递"
                className={fieldClass}
              />
            </label>
          </>
        )}
        <div>
          <NumberField
            label={`抵扣客户挂账余额（${currency}）`}
            value={creditApplied}
            onChange={onCreditAppliedChange}
            placeholder="0.00（上次缺货未退款项）"
          />
          <p className="mt-1 text-[11px] text-slate-500">
            仅扣减客户本次打款额，不影响本单真实利润。
          </p>
        </div>
      </div>
    </div>
  );
}

function SupplierOptions({ suppliers }: { suppliers: TradeSupplier[] }) {
  return (
    <datalist id="trade-pricing-suppliers">
      {suppliers.map((supplier) => (
        <option key={supplier.id} value={supplier.name} />
      ))}
    </datalist>
  );
}

function effectiveGoodsAndFreight(lines: PricingLine[]) {
  return lines
    .filter(lineUsed)
    .reduce((sum, line) => sum + effectiveQtyOf(line) * amountValue(line.sales_price) + effectiveFreightOf(line), 0);
}

function DialogFrame({
  title,
  subtitle,
  dialogRef,
  onClose,
  footer,
  children,
  zIndex,
}: {
  title: string;
  subtitle: React.ReactNode;
  dialogRef: React.RefObject<HTMLDivElement>;
  onClose: () => void;
  footer: React.ReactNode;
  children: React.ReactNode;
  zIndex: string;
}) {
  return (
    <div data-movable-dialog className={`fixed inset-0 ${zIndex} flex items-end justify-center bg-slate-950/45 sm:items-center sm:p-4`}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-label={title}
        className="flex max-h-[92dvh] w-full max-w-6xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:max-h-[94vh] sm:rounded-xl"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 px-3.5 py-3 sm:px-5 sm:py-3.5">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-slate-900 sm:text-base">{title}</h2>
            <p className="mt-0.5 truncate text-xs text-slate-500">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            title="关闭（Esc）"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden p-3.5 sm:p-5">{children}</div>
        <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-slate-200 bg-slate-50/70 px-3.5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 sm:pb-3">{footer}</div>
      </div>
    </div>
  );
}

function SaveButtons({ saving, label, onCancel, onSave }: { saving: boolean; label: string; onCancel: () => void; onSave: () => void }) {
  return (
    <>
      <button type="button" onClick={onCancel} className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-sm text-slate-700 hover:bg-slate-50">
        取消
      </button>
      <button
        type="button"
        onClick={onSave}
        disabled={saving}
        className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#2F567E] px-4 text-sm font-semibold text-white hover:bg-[#264667] disabled:opacity-40"
      >
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
        {label}
      </button>
    </>
  );
}

function ErrorBox({ message }: { message: string }) {
  if (!message) return null;
  return <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{message}</div>;
}

export function ConfirmedOrderModal({
  customers,
  suppliers,
  users = [],
  canAssignOwner = false,
  currentUserId,
  currentUserName,
  showCost,
  canManageQuoteSheets = false,
  selectedCustomerID,
  initialCallableQuote = null,
  isRecentlyCreatedCustomer,
  canDeleteCustomer,
  onDeleteCustomer,
  onClose,
  onCreated,
  onCreateCustomer,
}: {
  customers: TradeCustomer[];
  suppliers: TradeSupplier[];
  users?: User[];
  canAssignOwner?: boolean;
  currentUserId?: number;
  currentUserName?: string;
  showCost: boolean;
  canManageQuoteSheets?: boolean;
  selectedCustomerID?: number;
  initialCallableQuote?: TradeCallableQuote | null;
  isRecentlyCreatedCustomer?: (customer: TradeCustomer) => boolean;
  canDeleteCustomer?: (customer: TradeCustomer) => boolean;
  onDeleteCustomer?: (customer: TradeCustomer) => void;
  onClose: () => void;
  onCreated: (order: TradeOrder) => void | Promise<void>;
  onCreateCustomer?: () => void;
}) {
  const [pricingMode, setPricingMode] = useState<TradePricingMode>("itemized");
  const [deliveryScope, setDeliveryScope] = useState<TradeDeliveryScope>("international");
  const [customerID, setCustomerID] = useState(selectedCustomerID || 0);
  const [ownerID, setOwnerID] = useState(currentUserId || 0);
  const activeUsers = useMemo(() => users.filter((u) => u.status !== 0), [users]);
  const [title, setTitle] = useState("");
  const [currency, setCurrency] = useState(
    () => (initialCallableQuote?.callable_currency || "USD").toUpperCase(),
  );
  const [rate, setRate] = useState(() =>
    rememberedRate((initialCallableQuote?.callable_currency || "USD").toUpperCase()),
  );
  const [ordoroGross, setOrdoroGross] = useState("");
  const [fee, setFee] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [actualFreightCNY, setActualFreightCNY] = useState("");
  const [actualFreightNotes, setActualFreightNotes] = useState("");
  const [additionalCostOrderCur, setAdditionalCostOrderCur] = useState("");
  const [additionalCostNotes, setAdditionalCostNotes] = useState("");
  const [creditApplied, setCreditApplied] = useState("");
  const [notes, setNotes] = useState(() => initialCallableQuote?.public_notes || "");
  const [dealDate, setDealDate] = useState(() => todayInputDate());
  const [shippingAddress, setShippingAddress] = useState("");
  const [callablePickerOpen, setCallablePickerOpen] = useState(false);
  const [lines, setLines] = useState<PricingLine[]>(() => {
    if (initialCallableQuote) {
      return [
        newPricingLine({
          sku: initialCallableQuote.sku || initialCallableQuote.product_name,
          product_name: initialCallableQuote.product_name || initialCallableQuote.sku,
          specification: initialCallableQuote.specification || "",
          quantity: String(initialCallableQuote.quantity > 0 ? initialCallableQuote.quantity : 1),
          unit: initialCallableQuote.unit || "件",
          sales_price:
            initialCallableQuote.callable_unit_price > 0
              ? String(initialCallableQuote.callable_unit_price)
              : "",
          weight_kg:
            initialCallableQuote.weight_kg > 0 ? String(initialCallableQuote.weight_kg) : "",
          source_callable_quote_id: initialCallableQuote.id,
          source_quote_code: initialCallableQuote.quote_code || "",
        }),
        newPricingLine(),
      ];
    }
    return [newPricingLine(), newPricingLine(), newPricingLine()];
  });

  const applyCallableQuoteToOrder = (quote: TradeCallableQuote) => {
    const mappedLine = newPricingLine({
      sku: quote.sku || quote.product_name,
      product_name: quote.product_name || quote.sku,
      specification: quote.specification || "",
      quantity: String(quote.quantity > 0 ? quote.quantity : 1),
      unit: quote.unit || "件",
      sales_price: quote.callable_unit_price > 0 ? String(quote.callable_unit_price) : "",
      weight_kg: quote.weight_kg > 0 ? String(quote.weight_kg) : "",
      source_callable_quote_id: quote.id,
      source_quote_code: quote.quote_code || "",
    });
    const hasUsed = lines.some(lineUsed);
    if (!hasUsed && quote.callable_currency) {
      const nextCur = quote.callable_currency.toUpperCase();
      setCurrency(nextCur);
      setRate(rememberedRate(nextCur));
    }
    setLines((prev) => {
      const blankIdx = prev.findIndex((l) => !lineUsed(l));
      if (blankIdx >= 0) {
        return prev.map((l, i) => (i === blankIdx ? mappedLine : l));
      }
      return [...prev, mappedLine];
    });
    setCallablePickerOpen(false);
  };
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const submitLockRef = useRef(false);
  const [error, setError] = useState("");
  const close = useCallback(() => onClose(), [onClose]);
  const dialogRef = useEscape(close, saving);

  useEffect(() => {
    if (selectedCustomerID && selectedCustomerID > 0) {
      setCustomerID(selectedCustomerID);
    }
  }, [selectedCustomerID]);

  useEffect(() => {
    if (!ownerID && currentUserId && currentUserId > 0) {
      setOwnerID(currentUserId);
    }
  }, [currentUserId, ownerID]);

  useEffect(() => {
    if (customerID > 0 && !customers.some((c) => c.id === customerID)) {
      setCustomerID(0);
    }
  }, [customerID, customers]);

  const handleModeChange = (next: TradePricingMode) => {
    setPricingMode(next);
    if (next === "ordoro_bundled") {
      if (!fee) setFee(`${PAYPAL_FEE_PERCENT}%`);
      if (!paymentMethod) setPaymentMethod("PayPal");
    }
  };

  const base = effectiveGoodsAndFreight(lines);
  const grossNum = amountValue(ordoroGross);
  const computedFee = pricingMode === "ordoro_bundled" ? ordoroFeeAmount(fee, grossNum) : itemizedFeeAmount(fee, base);
  const grossPayment = pricingMode === "ordoro_bundled" ? grossNum : base + computedFee;
  const { loading: creditLoading, availableForOrder } = useCustomerCreditBalance(customerID, currency, 0);

  const missingRequiredCount = collectMissingCount([
    !customerID,
    !dealDate,
    pricingMode === "ordoro_bundled" && grossNum <= 0,
    Boolean(validateLines(lines)),
  ]);

  const submit = async () => {
    if (submitLockRef.current) return;
    setSubmitted(true);
    if (!customerID) {
      setError("请选择客户");
      focusFirstInvalidAfterRender(() => dialogRef.current);
      return;
    }
    if (!dealDate) {
      setError("请填写成交日期");
      focusFirstInvalidAfterRender(() => dialogRef.current);
      return;
    }
    if (pricingMode === "ordoro_bundled" && grossNum <= 0) {
      setError("Ordoro 整单模式下请填写 Ordoro 导入总金额");
      focusFirstInvalidAfterRender(() => dialogRef.current);
      return;
    }
    const message = validateLines(lines);
    if (message) {
      setError(message);
      focusFirstInvalidAfterRender(() => dialogRef.current);
      return;
    }
    submitLockRef.current = true;
    setSaving(true);
    setError("");
    try {
      const response = await api.post<TradeOrder>("/trade/orders", {
        customer_id: customerID,
        ...(canAssignOwner && ownerID > 0 ? { owner_id: ownerID } : {}),
        title: title.trim(),
        currency,
        delivery_scope: deliveryScope,
        pricing_mode: pricingMode,
        ordoro_gross_amount: pricingMode === "ordoro_bundled" ? grossNum : 0,
        exchange_rate_cny: currency === "CNY" ? 1 : amountValue(rate),
        payment_fee_amount: computedFee,
        payment_method: paymentMethod.trim() || (pricingMode === "ordoro_bundled" && computedFee > 0 ? "PayPal" : ""),
        credit_applied_amount: amountValue(creditApplied),
        actual_freight_amount: showCost ? amountValue(actualFreightCNY) : 0,
        actual_freight_confirmed: showCost && actualFreightCNY.trim() !== "",
        actual_freight_notes: showCost ? actualFreightNotes.trim() : "",
        additional_cost_amount: showCost ? amountValue(additionalCostOrderCur) : 0,
        additional_cost_notes: showCost ? additionalCostNotes.trim() : "",
        notes: notes.trim(),
        deal_date: dealDate,
        shipping_address: shippingAddress.trim(),
        confirmed: true,
        items: lines.filter(lineUsed).map((line) => {
          const payload = linePayload(line);
          return {
            sku: payload.sku,
            product_name: payload.product_name,
            specification: payload.specification,
            quantity: payload.quantity,
            unit: payload.unit,
            sales_price: payload.sales_price,
            freight_amount: payload.freight_amount,
            supplier_name: payload.supplier_name,
            purchase_currency: payload.purchase_currency,
            purchase_price: payload.purchase_price,
            ...(payload.weight_kg ? { weight_kg: payload.weight_kg } : {}),
            ...(payload.source_callable_quote_id
              ? { source_callable_quote_id: payload.source_callable_quote_id }
              : {}),
          };
        }),
      });
      if (response.code !== 0 || !response.data) throw new Error(response.message || "录入成交订单失败");
      rememberRate(currency, rate);
      await onCreated(response.data);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "录入成交订单失败");
    } finally {
      submitLockRef.current = false;
      setSaving(false);
    }
  };

  return (
    <DialogFrame
      title="录入成交订单"
      subtitle="按业务类型选择「Ordoro 整单模板」或「逐项明细报价模板」，清晰拆分客户收款与成本，严格按您填写的汇率核算利润。"
      dialogRef={dialogRef}
      onClose={close}
      zIndex="z-[61]"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          {missingRequiredCount > 0 ? (
            <span className="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700">
              红框为必填项 · 还差 {missingRequiredCount} 项
            </span>
          ) : (
            <span className="text-xs text-emerald-700">必填项已填写完整</span>
          )}
          <div className="flex items-center gap-2">
            <SaveButtons saving={saving} label="保存成交订单" onCancel={close} onSave={() => void submit()} />
          </div>
        </div>
      }
    >
      <SupplierOptions suppliers={suppliers} />
      <PricingModeSwitcher mode={pricingMode} onChange={handleModeChange} />

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs font-semibold text-slate-700">发货方式：</span>
          <button
            type="button"
            onClick={() => setDeliveryScope("international")}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition ${
              deliveryScope === "international"
                ? "border-[#2F567E] bg-[#2F567E] text-white shadow-2xs"
                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
            }`}
          >
            <Globe2 className="h-3.5 w-3.5" />
            国际物流发货（货代 + DHL 等）
          </button>
          <button
            type="button"
            onClick={() => setDeliveryScope("domestic")}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition ${
              deliveryScope === "domestic"
                ? "border-emerald-600 bg-emerald-600 text-white shadow-2xs"
                : "border-slate-200 bg-white text-slate-600 hover:bg-emerald-50 hover:text-emerald-800"
            }`}
          >
            <Home className="h-3.5 w-3.5" />
            发国内（免配置国外物流）
          </button>
        </div>
        <span className="text-[11px] text-slate-500">
          {deliveryScope === "domestic"
            ? "装箱后直接国内发货即可完成订单，自动跳过国际发货环节"
            : "标准外贸流程：装箱 → 发往货代 → 国际发货"}
        </span>
      </div>

      <div className={`grid gap-3 sm:grid-cols-2 ${canAssignOwner && (activeUsers.length > 0 || currentUserId) ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
        <div className="block text-sm lg:col-span-2">
          <span className="mb-1 flex items-center justify-between text-xs font-medium text-slate-600">
            <span>
              客户<span className="ml-0.5 text-rose-500">*</span>
            </span>
            {onCreateCustomer && (
              <button type="button" onClick={onCreateCustomer} className="inline-flex items-center gap-1 text-[#2F567E] hover:underline">
                <UserPlus className="h-3 w-3" />
                新客户
              </button>
            )}
          </span>
          <CustomerCombobox
            customers={customers}
            value={customerID}
            missing={!customerID}
            invalid={submitted && !customerID}
            errorMessage="请选择客户"
            onChange={(id) => {
              setCustomerID(id);
              if (error) setError("");
            }}
            isRecentlyCreated={isRecentlyCreatedCustomer}
            canDeleteCustomer={canDeleteCustomer}
            onDeleteCustomer={onDeleteCustomer}
          />
        </div>
        {canAssignOwner && (activeUsers.length > 0 || currentUserId) && (
          <label className="block text-sm">
            <span className="mb-1 block text-xs font-medium text-slate-600">负责业务员</span>
            <select
              aria-label="负责业务员"
              value={ownerID || currentUserId || 0}
              onChange={(event) => setOwnerID(Number(event.target.value))}
              className={fieldClass}
            >
              {currentUserId && !activeUsers.some((u) => u.id === currentUserId) && (
                <option value={currentUserId}>
                  {formatUserDisplayName(currentUserName) || `用户 #${currentUserId}`}（我）
                </option>
              )}
              {activeUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  {formatUserDisplayName(u.username)}
                  {u.id === currentUserId ? "（我）" : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="block text-sm">
          <span className="mb-1 block text-xs font-medium text-slate-600">订单标题（选填）</span>
          <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="不填自动生成" className={fieldClass} />
        </label>
      </div>

      {pricingMode === "ordoro_bundled" ? (
        <OrdoroBundledHeaderFields
          currency={currency}
          rate={rate}
          ordoroGross={ordoroGross}
          fee={fee}
          submitted={submitted}
          onCurrencyChange={(value) => {
            const next = value.trim().toUpperCase() || "USD";
            setCurrency(next);
            setRate(rememberedRate(next));
          }}
          onRateChange={setRate}
          onOrdoroGrossChange={setOrdoroGross}
          onFeeChange={setFee}
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <OrderMoneyFields
            currency={currency}
            rate={rate}
            fee={fee}
            feeBase={base}
            paymentMethod={paymentMethod}
            onCurrencyChange={(value) => {
              const next = value.trim().toUpperCase() || "USD";
              setCurrency(next);
              setRate(rememberedRate(next));
            }}
            onRateChange={setRate}
            onFeeChange={setFee}
            onPaymentMethodChange={setPaymentMethod}
          />
        </div>
      )}

      <PricingGrid
        lines={lines}
        onChange={setLines}
        currency={currency}
        showCost={showCost}
        pricingMode={pricingMode}
        canManageQuoteSheets={canManageQuoteSheets}
        onPickCallableQuote={() => setCallablePickerOpen(true)}
        showRequiredErrors={submitted}
      />

      {callablePickerOpen && (
        <CallableQuotePickerModal
          title="从采购核价调用到成交订单"
          subtitle="选择归属你的采购核价记录，自动回填型号、对外报价与重量"
          onSelect={applyCallableQuoteToOrder}
          onClose={() => setCallablePickerOpen(false)}
        />
      )}

      <CostAndCreditSection
        currency={currency}
        showCost={showCost}
        isDomestic={deliveryScope === "domestic"}
        actualFreightCNY={actualFreightCNY}
        actualFreightNotes={actualFreightNotes}
        additionalCostOrderCur={additionalCostOrderCur}
        additionalCostNotes={additionalCostNotes}
        creditApplied={creditApplied}
        availableCredit={availableForOrder}
        creditLoading={creditLoading}
        grossPayment={grossPayment}
        onActualFreightChange={setActualFreightCNY}
        onActualFreightNotesChange={setActualFreightNotes}
        onAdditionalCostChange={setAdditionalCostOrderCur}
        onAdditionalCostNotesChange={setAdditionalCostNotes}
        onCreditAppliedChange={setCreditApplied}
      />

      <ProfitSummary
        pricingMode={pricingMode}
        ordoroGross={grossNum}
        lines={lines}
        currency={currency}
        rate={amountValue(rate)}
        fee={computedFee}
        actualFreightCNY={showCost ? amountValue(actualFreightCNY) : 0}
        additionalCostOrderCur={showCost ? amountValue(additionalCostOrderCur) : 0}
        creditApplied={amountValue(creditApplied)}
        showCost={showCost}
        isDomestic={deliveryScope === "domestic"}
      />

      <div className="grid gap-3 sm:grid-cols-[180px_1fr_1fr]">
        <label className="block text-sm">
          <span className="mb-1 block text-xs font-medium text-slate-600">
            成交日期（合同日期）<span className="ml-0.5 text-rose-500">*</span>
          </span>
          <input
            type="date"
            value={dealDate}
            onChange={(event) => {
              setDealDate(event.target.value);
              if (error) setError("");
            }}
            {...requiredFieldDataAttrs(submitted && !dealDate, !dealDate)}
            className={`${fieldClass} transition ${requiredFieldClass({
              missing: !dealDate,
              error: submitted && !dealDate,
              normalClass: "",
            })}`}
          />
          {submitted && !dealDate ? (
            <span className="mt-0.5 block text-[11px] font-medium text-rose-600">请填写成交日期</span>
          ) : (
            <span className="mt-0.5 block text-[11px] text-slate-400">按这个日期计入月度账期</span>
          )}
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-xs font-medium text-slate-600">收货地址（选填）</span>
          <textarea
            value={shippingAddress}
            onChange={(event) => setShippingAddress(event.target.value)}
            rows={2}
            placeholder="收件人、街道、城市、邮编、国家"
            className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm outline-none focus:border-[#2F567E]"
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-xs font-medium text-slate-600">备注（选填）</span>
          <textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            rows={2}
            className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm outline-none focus:border-[#2F567E]"
          />
        </label>
      </div>
      <ErrorBox message={error} />
    </DialogFrame>
  );
}

export function OrderPricingModal({
  order,
  suppliers,
  convert,
  showCost,
  canManageQuoteSheets = false,
  initialModeOverride,
  onClose,
  onSaved,
}: {
  order: TradeOrder;
  suppliers: TradeSupplier[];
  convert: boolean;
  showCost: boolean;
  canManageQuoteSheets?: boolean;
  initialModeOverride?: TradePricingMode;
  onClose: () => void;
  onSaved: (order: TradeOrder, convert: boolean) => void | Promise<void>;
}) {
  const initialCurrency = (order.currency || "USD").toUpperCase();
  const initialMode: TradePricingMode =
    initialModeOverride ||
    (order.pricing_mode === "ordoro_bundled" ? "ordoro_bundled" : "itemized");

  const quotedFreight = order.freight_mode === "quoted" ? order.quoted_freight_amount || 0 : 0;
  const initialGoodsAndFreight = quotedFreight + tradeActiveItems(order.items || []).reduce((sum, item) => {
    const effQty = Math.max(0, (item.quantity || 0) - (item.cancelled_quantity || 0));
    const effFreight = Math.max(0, (item.freight_amount || 0) - (item.cancel_freight_refund || 0));
    return sum + effQty * (item.quoted_price || 0) + effFreight;
  }, 0);

  // When switching an existing legacy Ordoro order into ordoro_bundled mode,
  // detect if the old order's goods amount was actually the raw Ordoro gross note.
  const inferredLegacyGross = (() => {
    if (order.ordoro_gross_amount && order.ordoro_gross_amount > 0) return order.ordoro_gross_amount;
    if (initialGoodsAndFreight > 0) {
      const feeVal = order.payment_fee_amount || 0;
      const netIf105 = Math.round((initialGoodsAndFreight / 1.05) * 100) / 100;
      const recon = Math.round(netIf105 * 1.05 * 100) / 100;
      if (feeVal > 0 && Math.abs(recon - initialGoodsAndFreight) < 0.015) {
        return initialGoodsAndFreight;
      }
      return Math.round((initialGoodsAndFreight + feeVal) * 100) / 100;
    }
    return order.total_amount || 0;
  })();

  const [pricingMode, setPricingMode] = useState<TradePricingMode>(initialMode);
  const [currency, setCurrency] = useState(initialCurrency);
  const [rate, setRate] = useState(() =>
    order.quote_exchange_rate_cny > 0 ? String(order.quote_exchange_rate_cny) : rememberedRate(initialCurrency),
  );
  const [ordoroGross, setOrdoroGross] = useState(() =>
    inferredLegacyGross > 0 ? String(inferredLegacyGross) : "",
  );
  const [fee, setFee] = useState(() =>
    initialMode === "ordoro_bundled"
      ? initialOrdoroFeeText(
          order.pricing_mode === "ordoro_bundled" ? order.payment_fee_amount || 0 : ordoroFeeAmount("5%", inferredLegacyGross),
          inferredLegacyGross,
        )
      : initialItemizedFeeText(order.payment_fee_amount || 0, initialGoodsAndFreight),
  );
  const [paymentMethod, setPaymentMethod] = useState(
    order.payment_method || (initialMode === "ordoro_bundled" ? "PayPal" : ""),
  );
  const [actualFreightCNY, setActualFreightCNY] = useState(() => {
    if (!order.actual_freight_amount) {
      return order.actual_freight_confirmed ? "0" : "";
    }
    const cur = (order.actual_freight_currency || "CNY").toUpperCase();
    const toCny = cur === "CNY" ? 1 : order.actual_freight_to_cny_rate || 1;
    return String(Math.round(order.actual_freight_amount * toCny * 100) / 100);
  });
  const [actualFreightNotes, setActualFreightNotes] = useState(order.actual_freight_notes || "");
  const [additionalCostOrderCur, setAdditionalCostOrderCur] = useState(() =>
    order.additional_cost_amount ? String(order.additional_cost_amount) : "",
  );
  const [additionalCostNotes, setAdditionalCostNotes] = useState(order.additional_cost_notes || "");
  const [creditApplied, setCreditApplied] = useState(() =>
    order.credit_applied_amount ? String(order.credit_applied_amount) : "",
  );

  const [lines, setLines] = useState<PricingLine[]>(() => {
    const items = tradeActiveItems(order.items || []);
    const clearFakeUnitPrice = initialModeOverride === "ordoro_bundled" && order.pricing_mode !== "ordoro_bundled";
    const loaded = items.map((item) =>
      newPricingLine({
        order_item_id: item.id,
        sku: labelPartNumber(item.sku || item.product_name),
        product_name: item.product_name,
        specification: item.specification,
        quantity: item.quantity ? String(item.quantity) : "",
        unit: item.unit || "件",
        sales_price: !clearFakeUnitPrice && item.quoted_price ? String(item.quoted_price) : "",
        freight_amount: !clearFakeUnitPrice && item.freight_amount ? String(item.freight_amount) : "",
        supplier_name: item.supplier_name || "",
        purchase_currency: item.purchase_currency || "CNY",
        cost_exchange_rate: Number(item.workflow_data?.cost_exchange_rate)||0,
        purchase_price: item.purchase_price ? String(item.purchase_price) : "",
        cancelled_quantity: item.cancelled_quantity || 0,
        cancel_settlement: item.cancel_settlement || "",
        cancel_freight_refund: item.cancel_freight_refund || 0,
      }),
    );
    return [...loaded, newPricingLine()];
  });

  const handleModeSwitch = (next: TradePricingMode) => {
    if (next === pricingMode) return;
    setPricingMode(next);
    if (next === "ordoro_bundled") {
      if (!ordoroGross && base > 0) {
        setOrdoroGross(String(Math.round((base + itemizedFeeAmount(fee, base)) * 100) / 100));
      }
      setFee(`${PAYPAL_FEE_PERCENT}%`);
      if (!paymentMethod) setPaymentMethod("PayPal");
    }
  };

  const foreignCosts = showCost
    ? tradeActiveItems(order.items || []).filter(
        (item) => item.purchase_price > 0 && (item.purchase_currency || "CNY").toUpperCase() !== "CNY",
      )
    : [];

  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const submitLockRef = useRef(false);
  const [error, setError] = useState("");
  const close = useCallback(() => onClose(), [onClose]);
  const dialogRef = useEscape(close, saving);

  const base = quotedFreight + effectiveGoodsAndFreight(lines);
  const grossNum = amountValue(ordoroGross);
  const computedFee = pricingMode === "ordoro_bundled" ? ordoroFeeAmount(fee, grossNum) : itemizedFeeAmount(fee, base);
  const grossPayment = pricingMode === "ordoro_bundled" ? grossNum : base + computedFee;

  const { loading: creditLoading, availableForOrder } = useCustomerCreditBalance(
    order.customer_id,
    currency,
    order.credit_applied_amount || 0,
  );
  const [callablePickerOpen, setCallablePickerOpen] = useState(false);

  const applyCallableQuoteToOrder = (quote: TradeCallableQuote) => {
    const mappedLine = newPricingLine({
      sku: quote.sku || quote.product_name,
      product_name: quote.product_name || quote.sku,
      specification: quote.specification || "",
      quantity: String(quote.quantity > 0 ? quote.quantity : 1),
      unit: quote.unit || "件",
      sales_price: quote.callable_unit_price > 0 ? String(quote.callable_unit_price) : "",
      weight_kg: quote.weight_kg > 0 ? String(quote.weight_kg) : "",
      source_callable_quote_id: quote.id,
      source_quote_code: quote.quote_code || "",
    });
    setLines((prev) => {
      const blankIdx = prev.findIndex((l) => !lineUsed(l));
      if (blankIdx >= 0) {
        return prev.map((l, i) => (i === blankIdx ? mappedLine : l));
      }
      return [...prev, mappedLine];
    });
    setCallablePickerOpen(false);
  };

  const title = convert ? "转为成交订单" : "订单收支与利润核算";
  const missingRequiredCount = collectMissingCount([
    pricingMode === "ordoro_bundled" && grossNum <= 0,
    Boolean(validateLines(lines)),
  ]);

  const submit = async () => {
    if (submitLockRef.current) return;
    setSubmitted(true);
    if (pricingMode === "ordoro_bundled" && grossNum <= 0) {
      setError("Ordoro 整单核算模式下，请填写 Ordoro 导入总金额");
      focusFirstInvalidAfterRender(() => dialogRef.current);
      return;
    }
    const message = validateLines(lines);
    if (message) {
      setError(message);
      focusFirstInvalidAfterRender(() => dialogRef.current);
      return;
    }
    submitLockRef.current = true;
    setSaving(true);
    setError("");
    try {
      const used = lines.filter(lineUsed);
      const kept = new Set(used.map((line) => line.order_item_id).filter(Boolean));
      const removed = tradeActiveItems(order.items || [])
        .map((item) => item.id)
        .filter((id) => !kept.has(id));
      const payload: Record<string, unknown> = {
        currency,
        pricing_mode: pricingMode,
        ordoro_gross_amount: pricingMode === "ordoro_bundled" ? grossNum : 0,
        exchange_rate_cny: currency === "CNY" ? 1 : amountValue(rate),
        payment_fee_amount: computedFee,
        payment_method: paymentMethod.trim() || (pricingMode === "ordoro_bundled" && computedFee > 0 ? "PayPal" : ""),
        credit_applied_amount: amountValue(creditApplied),
        items: used.map(linePayload),
        removed_item_ids: removed,
      };
      if (showCost) {
        if (actualFreightCNY.trim() !== "") {
          payload.actual_freight_amount = amountValue(actualFreightCNY);
          payload.actual_freight_confirmed = true;
        } else if (order.actual_freight_amount > 0 || order.actual_freight_confirmed) {
          payload.actual_freight_amount = 0;
          payload.actual_freight_confirmed = false;
        }
        payload.actual_freight_notes = actualFreightNotes.trim();
        payload.additional_cost_amount = amountValue(additionalCostOrderCur);
        payload.additional_cost_notes = additionalCostNotes.trim();
      }
      const response = await api.put<TradeOrder>(`/trade/orders/${order.id}/pricing`, payload);
      if (response.code !== 0 || !response.data) throw new Error(response.message || "保存收支核算失败");
      rememberRate(currency, rate);
      await onSaved(response.data, convert);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "保存收支核算失败");
    } finally {
      submitLockRef.current = false;
      setSaving(false);
    }
  };

  return (
    <DialogFrame
      title={title}
      subtitle={
        <>
          {order.order_no} · {order.customer_name}
          {convert
            ? " · 删除客户没有购买的产品，核对收支明细与成本后保存。"
            : " · 支持「Ordoro 整单核算模板」与「逐项明细报价模板」切换，严格按指定汇率计算真实利润。"}
        </>
      }
      dialogRef={dialogRef}
      onClose={close}
      zIndex="z-[80]"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          {missingRequiredCount > 0 ? (
            <span className="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700">
              红框为必填项 · 还差 {missingRequiredCount} 项
            </span>
          ) : (
            <span className="text-xs text-emerald-700">必填项已填写完整</span>
          )}
          <div className="flex items-center gap-2">
            <SaveButtons saving={saving} label={convert ? "保存并转为成交" : "保存核算"} onCancel={close} onSave={() => void submit()} />
          </div>
        </div>
      }
    >
      <SupplierOptions suppliers={suppliers} />
      <PricingModeSwitcher mode={pricingMode} onChange={handleModeSwitch} />

      {pricingMode === "ordoro_bundled" ? (
        <OrdoroBundledHeaderFields
          currency={currency}
          rate={rate}
          ordoroGross={ordoroGross}
          fee={fee}
          submitted={submitted}
          onCurrencyChange={(value) => {
            const next = value.trim().toUpperCase() || "USD";
            setCurrency(next);
            if (next !== currency) setRate(rememberedRate(next));
          }}
          onRateChange={setRate}
          onOrdoroGrossChange={setOrdoroGross}
          onFeeChange={setFee}
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <OrderMoneyFields
            currency={currency}
            rate={rate}
            fee={fee}
            feeBase={base}
            paymentMethod={paymentMethod}
            onCurrencyChange={(value) => {
              const next = value.trim().toUpperCase() || "USD";
              setCurrency(next);
              if (next !== currency) setRate(rememberedRate(next));
            }}
            onRateChange={setRate}
            onFeeChange={setFee}
            onPaymentMethodChange={setPaymentMethod}
          />
        </div>
      )}

      {foreignCosts.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800" data-foreign-cost-notice>
          {foreignCosts.map((item) => (
            <div key={item.id}>
              第 {item.line_no} 行采购价币种保持为原币，单价为 {money(item.purchase_price, (item.purchase_currency || "").toUpperCase())}。
            </div>
          ))}
          <div className="mt-0.5 text-xs text-amber-700">
            已有外币的行请继续填写原币采购单价，其他行默认人民币。
          </div>
        </div>
      )}

      <PricingGrid
        lines={lines}
        onChange={setLines}
        currency={currency}
        showCost={showCost}
        pricingMode={pricingMode}
        canManageQuoteSheets={canManageQuoteSheets}
        onPickCallableQuote={() => setCallablePickerOpen(true)}
        showRequiredErrors={submitted}
      />

      {callablePickerOpen && (
        <CallableQuotePickerModal
          title="从采购核价调用到成交订单"
          subtitle="选择归属你的采购核价记录，自动回填型号、对外报价与重量"
          onSelect={applyCallableQuoteToOrder}
          onClose={() => setCallablePickerOpen(false)}
        />
      )}

      <CostAndCreditSection
        currency={currency}
        showCost={showCost}
        isDomestic={order.delivery_scope === "domestic"}
        actualFreightCNY={actualFreightCNY}
        actualFreightNotes={actualFreightNotes}
        additionalCostOrderCur={additionalCostOrderCur}
        additionalCostNotes={additionalCostNotes}
        creditApplied={creditApplied}
        availableCredit={availableForOrder}
        creditLoading={creditLoading}
        grossPayment={grossPayment}
        onActualFreightChange={setActualFreightCNY}
        onActualFreightNotesChange={setActualFreightNotes}
        onAdditionalCostChange={setAdditionalCostOrderCur}
        onAdditionalCostNotesChange={setAdditionalCostNotes}
        onCreditAppliedChange={setCreditApplied}
      />

      <ProfitSummary
          quotedFreight={quotedFreight}
        pricingMode={pricingMode}
        ordoroGross={grossNum}
        lines={lines}
        currency={currency}
        rate={amountValue(rate)}
        fee={computedFee}
        actualFreightCNY={showCost ? amountValue(actualFreightCNY) : 0}
        additionalCostOrderCur={showCost ? amountValue(additionalCostOrderCur) : 0}
        creditApplied={amountValue(creditApplied)}
        showCost={showCost}
        isDomestic={order.delivery_scope === "domestic"}
      />

      <ErrorBox message={error} />
    </DialogFrame>
  );
}
