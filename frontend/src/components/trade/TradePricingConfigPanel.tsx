"use client";

import { useEffect, useMemo, useState } from "react";
import { Calculator, Check, Loader2, Plus, ShieldCheck, Trash2 } from "lucide-react";
import api from "@/lib/api";
import {
  DEFAULT_TRADE_PRICING_CONFIG,
  currentYearMonth,
  resolveMonthlyExchangeRate,
} from "@/lib/tradeQuotePricing";
import type { TradePricingConfig, TradeSettings } from "@/types";

const COMMON_CURRENCIES = ["USD", "EUR", "GBP", "HKD", "AUD", "CAD", "JPY"];

export function TradePricingConfigPanel({
  pricingConfig,
  onSaved,
}: {
  pricingConfig?: TradePricingConfig | null;
  onSaved: (settings: TradeSettings) => void;
}) {
  const thisMonth = useMemo(() => currentYearMonth(), []);
  const initial = pricingConfig || DEFAULT_TRADE_PRICING_CONFIG;

  const [defaultUsdRate, setDefaultUsdRate] = useState(String(initial.default_usd_cny_rate || 7.2));
  const [defaultMarkup, setDefaultMarkup] = useState(String(initial.default_markup_percent ?? 15));
  const [allowSalesLookup, setAllowSalesLookup] = useState(initial.allow_sales_sku_lookup !== false);
  const [monthlyRates, setMonthlyRates] = useState<Record<string, Record<string, number>>>(() => ({
    ...(initial.monthly_exchange_rates || {}),
  }));
  const [selectedMonth, setSelectedMonth] = useState(thisMonth);
  const [newCurrency, setNewCurrency] = useState("EUR");
  const [newRateValue, setNewRateValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!pricingConfig) return;
    setDefaultUsdRate(String(pricingConfig.default_usd_cny_rate || 7.2));
    setDefaultMarkup(String(pricingConfig.default_markup_percent ?? 15));
    setAllowSalesLookup(pricingConfig.allow_sales_sku_lookup !== false);
    setMonthlyRates({ ...(pricingConfig.monthly_exchange_rates || {}) });
  }, [pricingConfig]);

  const currentMonthMap = monthlyRates[selectedMonth] || {};
  const effectiveMonthUsd =
    currentMonthMap.USD || resolveMonthlyExchangeRate({ ...initial, monthly_exchange_rates: monthlyRates }, "USD", selectedMonth);

  const setMonthCurrencyRate = (month: string, currency: string, rawVal: string) => {
    const cur = currency.trim().toUpperCase();
    const parsed = Number(rawVal);
    setMonthlyRates((prev) => {
      const next = { ...prev, [month]: { ...(prev[month] || {}) } };
      if (!rawVal.trim() || !Number.isFinite(parsed) || parsed <= 0) {
        delete next[month][cur];
        if (Object.keys(next[month]).length === 0) delete next[month];
      } else {
        next[month][cur] = parsed;
      }
      return next;
    });
  };

  const handleAddMonthRate = () => {
    const cur = newCurrency.trim().toUpperCase();
    const val = Number(newRateValue);
    if (!cur || cur === "CNY") {
      setError("请选择非人民币的外币币种。");
      return;
    }
    if (!Number.isFinite(val) || val <= 0) {
      setError("请填写大于 0 的汇率数值。");
      return;
    }
    setError("");
    setMonthCurrencyRate(selectedMonth, cur, String(val));
    setNewRateValue("");
  };

  const handleSave = async () => {
    const usdNum = Number(defaultUsdRate);
    const markupNum = Number(defaultMarkup);
    if (!Number.isFinite(usdNum) || usdNum <= 0) {
      setError("默认 USD 汇率必须大于 0。");
      return;
    }
    if (!Number.isFinite(markupNum) || markupNum < 0 || markupNum > 1000) {
      setError("默认加价利润比例需在 0 到 1000 之间。");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const res = await api.put<TradeSettings>("/trade/pricing-config", {
        default_usd_cny_rate: usdNum,
        default_markup_percent: markupNum,
        monthly_exchange_rates: monthlyRates,
        allow_sales_sku_lookup: allowSalesLookup,
      });
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "保存全局本月汇率与报价策略失败");
      }
      onSaved(res.data);
      setNotice("全局本月汇率与报价策略已保存，采购录入报价与砍价重算将立即生效。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const sortedMonths = useMemo(
    () => Array.from(new Set([thisMonth, selectedMonth, ...Object.keys(monthlyRates)])).sort().reverse(),
    [thisMonth, selectedMonth, monthlyRates],
  );

  return (
    <div className="space-y-4">
      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          {notice}
        </div>
      )}

      {/* Monthly Exchange Rate Card */}
      <div className="rounded-xl border border-sky-200 bg-sky-50/45 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
              <Calculator className="h-4 w-4 text-[#2F567E]" />
              全局本月汇率配置（人民币买货 → 换算外币加利润报价）
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              采购在录入供应商报价、选择加价利润%以及多轮砍价重算时，会自动套用当前月份的全局汇率（单条报价也支持临时覆盖）。
            </p>
          </div>
          <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <span>配置月份</span>
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value || thisMonth)}
              className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs font-mono"
            />
          </label>
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-4">
          {["USD", "EUR", "GBP", "HKD"].map((cur) => {
            const val = currentMonthMap[cur];
            const fallback = resolveMonthlyExchangeRate(
              { ...initial, default_usd_cny_rate: Number(defaultUsdRate) || 7.2, monthly_exchange_rates: monthlyRates },
              cur,
              selectedMonth,
            );
            return (
              <label key={cur} className="block rounded-lg border border-slate-200 bg-white p-2.5 text-xs">
                <div className="flex items-center justify-between font-semibold text-slate-700">
                  <span>1 {cur} = ? CNY</span>
                  {cur === "USD" && (
                    <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] text-[#2F567E]">主币种</span>
                  )}
                </div>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={val !== undefined ? String(val) : ""}
                  onChange={(e) => setMonthCurrencyRate(selectedMonth, cur, e.target.value)}
                  placeholder={`默认 ${fallback}`}
                  className="mt-1.5 h-8 w-full rounded-md border border-slate-200 px-2 text-right font-mono text-sm font-bold text-slate-900 outline-none focus:border-[#2F567E]"
                />
              </label>
            );
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500">添加其他币种汇率到 {selectedMonth}：</span>
          <select
            value={newCurrency}
            onChange={(e) => setNewCurrency(e.target.value)}
            className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold"
          >
            {COMMON_CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <input
            type="number"
            step="any"
            min="0"
            value={newRateValue}
            onChange={(e) => setNewRateValue(e.target.value)}
            placeholder="例如 7.80"
            className="h-8 w-28 rounded-lg border border-slate-200 bg-white px-2 text-right font-mono text-xs outline-none focus:border-[#2F567E]"
          />
          <button
            type="button"
            onClick={handleAddMonthRate}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 font-semibold text-slate-700 hover:bg-slate-100"
          >
            <Plus className="h-3.5 w-3.5" />
            设置
          </button>
          <span className="ml-auto text-[11px] font-medium text-[#2F567E]">
            当前生效示例：¥7,500 ÷ {effectiveMonthUsd} × {(1 + (Number(defaultMarkup) || 0) / 100).toFixed(2)} = USD{" "}
            {((7500 / (effectiveMonthUsd || 7.2)) * (1 + (Number(defaultMarkup) || 0) / 100)).toFixed(2)}
          </span>
        </div>

        {/* Saved monthly rates summary */}
        {Object.keys(monthlyRates).length > 0 && (
          <div className="mt-3 space-y-1.5 border-t border-sky-200/70 pt-3">
            <div className="text-[11px] font-semibold text-slate-500">已保存月份汇率记录</div>
            <div className="flex flex-wrap gap-2">
              {sortedMonths
                .filter((m) => monthlyRates[m] && Object.keys(monthlyRates[m]).length > 0)
                .map((m) => (
                  <div
                    key={m}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedMonth(m)}
                      className="font-mono font-bold text-[#2F567E] hover:underline"
                    >
                      {m}
                    </button>
                    <span className="text-slate-600">
                      {Object.entries(monthlyRates[m])
                        .map(([c, r]) => `${c} ${r}`)
                        .join(" · ")}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setMonthlyRates((prev) => {
                          const next = { ...prev };
                          delete next[m];
                          return next;
                        })
                      }
                      className="text-slate-400 hover:text-rose-600"
                      title={`移除 ${m} 月汇率`}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
            </div>
          </div>
        )}
      </div>

      {/* Default Fallback Rate & Markup */}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block rounded-xl border border-slate-200 bg-white p-3.5 text-xs">
          <span className="block font-bold text-slate-800">默认美元兜底汇率 (1 USD = ? CNY)</span>
          <span className="mt-0.5 block text-[11px] text-slate-500">
            当新月份尚未单独配置月度汇率时自动使用此兜底汇率。
          </span>
          <input
            type="number"
            step="any"
            min="0"
            value={defaultUsdRate}
            onChange={(e) => setDefaultUsdRate(e.target.value)}
            className="mt-2 h-9 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm font-bold outline-none focus:border-[#2F567E]"
          />
        </label>

        <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs">
          <span className="block font-bold text-slate-800">默认采购加价利润比例 (%)</span>
          <span className="mt-0.5 block text-[11px] text-slate-500">
            采购录入报价时默认带出的加价率（如 15 代表 成本÷汇率×1.15）。
          </span>
          <div className="mt-2 flex items-center gap-2">
            <div className="relative w-28">
              <input
                type="number"
                step="any"
                min="0"
                max="1000"
                value={defaultMarkup}
                onChange={(e) => setDefaultMarkup(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 pl-3 pr-7 font-mono text-sm font-bold text-emerald-700 outline-none focus:border-emerald-500"
              />
              <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-xs text-slate-400">
                %
              </span>
            </div>
            <div className="flex flex-wrap gap-1">
              {[10, 15, 20, 25, 30].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => setDefaultMarkup(String(pct))}
                  className={`rounded-md px-2 py-1 text-[11px] font-semibold ${
                    Number(defaultMarkup) === pct
                      ? "bg-emerald-600 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-emerald-50 hover:text-emerald-700"
                  }`}
                >
                  +{pct}%
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Salesperson Specific SKU Lookup Policy */}
      <label className="flex cursor-pointer items-start justify-between gap-4 rounded-xl border border-slate-200 bg-white px-4 py-3 hover:bg-slate-50">
        <span className="min-w-0">
          <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-800">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            允许业务员搜特定产品型号时参考「历史采购价 + 历史加利润报价」
          </span>
          <span className="mt-0.5 block text-xs leading-relaxed text-slate-500">
            开启后，当客户询问某个具体型号时，业务员在「查型号参考价」中输入 ≥3 位具体型号即可看到该型号的历史采购参考价与历史对客报价作为参考；系统仍严格禁止采购和业务员浏览整张报价总表，且对业务员彻底隐藏供应商名称、商品链接与历史客户名称。
          </span>
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={allowSalesLookup}
          onChange={(e) => setAllowSalesLookup(e.target.checked)}
          className="mt-1 h-5 w-5 shrink-0 accent-[#2F567E]"
        />
      </label>

      <div className="flex justify-end">
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#234364] disabled:opacity-45"
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
          保存本月汇率与报价策略
        </button>
      </div>
    </div>
  );
}
