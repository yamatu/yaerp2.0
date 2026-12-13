"use client";

import { useState } from "react";
import { AlertTriangle, Building2, Factory, Package } from "lucide-react";
import type { TradeBossBreakdown } from "@/types";
import { cnySymbol, formatQty, marginTone, percent, profitTone } from "./bossFormat";

interface BossRankingsGridProps {
  customers: TradeBossBreakdown[];
  totalCustomers?: number;
  products: TradeBossBreakdown[];
  bottomProducts?: TradeBossBreakdown[];
  totalProducts?: number;
  suppliers: TradeBossBreakdown[];
  totalSuppliers?: number;
  selectedCustomer: string | null;
  selectedSKU: string | null;
  selectedSupplier: string | null;
  onSelectCustomer: (name: string | null) => void;
  onSelectSKU: (sku: string | null) => void;
  onSelectSupplier: (name: string | null) => void;
}

export function BossRankingsGrid({
  customers,
  totalCustomers,
  products,
  bottomProducts = [],
  totalProducts,
  suppliers,
  totalSuppliers,
  selectedCustomer,
  selectedSKU,
  selectedSupplier,
  onSelectCustomer,
  onSelectSKU,
  onSelectSupplier,
}: BossRankingsGridProps) {
  const [skuMode, setSkuMode] = useState<"top" | "bottom">("top");

  const maxCustomerProfit = Math.max(1, ...customers.map((c) => Math.abs(c.profit_amount_cny)));
  const activeProducts = skuMode === "bottom" ? bottomProducts : products;
  const maxProductProfit = Math.max(1, ...activeProducts.map((p) => Math.abs(p.profit_amount_cny)));
  const maxSupplierSpend = Math.max(1, ...suppliers.map((s) => s.cost_cny));

  return (
    <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
      {/* Column 1: Customer Profit Top 20 */}
      <div className="flex flex-col rounded-xl border border-slate-200/90 bg-white shadow-2xs">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <Building2 className="h-4 w-4 text-[#2F567E]" />
            客户利润排行
          </h3>
          <span className="text-[11px] text-slate-400 tabular-nums">
            展示 {customers.length} / 共 {totalCustomers ?? customers.length} 客
          </span>
        </div>
        <div className="max-h-[360px] divide-y divide-slate-100 overflow-y-auto px-3 py-1">
          {customers.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-400">暂无已核算客户数据</p>
          ) : (
            customers.map((item, idx) => {
              const active = selectedCustomer === item.label;
              const barPct = Math.min(100, (Math.abs(item.profit_amount_cny) / maxCustomerProfit) * 100);
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onSelectCustomer(active ? null : item.label)}
                  className={`w-full rounded-lg px-2 py-2 text-left transition ${
                    active ? "bg-[#2F567E]/10" : "hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-slate-100 text-[10px] font-bold text-slate-500">
                        {idx + 1}
                      </span>
                      <span className="truncate font-medium text-slate-800">{item.label}</span>
                    </div>
                    <span className={`shrink-0 font-bold tabular-nums ${profitTone(item.profit_amount_cny)}`}>
                      {cnySymbol(item.profit_amount_cny)}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px] text-slate-500 tabular-nums">
                    <span>
                      {item.orders} 单 · 营收 {cnySymbol(item.revenue_cny)}
                    </span>
                    <span className={marginTone(item.profit_margin)}>{percent(item.profit_margin)}</span>
                  </div>
                  <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full ${
                        item.profit_amount_cny < 0 ? "bg-rose-500" : "bg-[#2F567E]"
                      }`}
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Column 2: SKU Profit Top 20 + Bottom Margin / Loss Alert */}
      <div className="flex flex-col rounded-xl border border-slate-200/90 bg-white shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <Package className="h-4 w-4 text-[#2F567E]" />
            型号 (SKU) 盈利
          </h3>
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setSkuMode("top")}
              className={`rounded-md px-2 py-0.5 font-medium transition ${
                skuMode === "top"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-500 hover:text-slate-700"
              }`}
            >
              盈利 Top ({products.length})
            </button>
            <button
              type="button"
              onClick={() => setSkuMode("bottom")}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
                skuMode === "bottom"
                  ? "bg-rose-600 text-white shadow-2xs"
                  : bottomProducts.length > 0
                    ? "text-rose-600 hover:text-rose-700"
                    : "text-slate-400"
              }`}
            >
              {bottomProducts.length > 0 && <AlertTriangle className="h-2.5 w-2.5" />}
              预警 ({bottomProducts.length})
            </button>
          </div>
        </div>
        <div className="max-h-[360px] divide-y divide-slate-100 overflow-y-auto px-3 py-1">
          {activeProducts.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-400">
              {skuMode === "bottom" ? "本期无低毛利或亏损型号，盈利健康" : "暂无已核算型号数据"}
            </p>
          ) : (
            activeProducts.map((item, idx) => {
              const active = selectedSKU === item.label;
              const barPct = Math.min(100, (Math.abs(item.profit_amount_cny) / maxProductProfit) * 100);
              return (
                <button
                  key={`${skuMode}-${item.key}`}
                  type="button"
                  onClick={() => onSelectSKU(active ? null : item.label)}
                  className={`w-full rounded-lg px-2 py-2 text-left transition ${
                    active ? "bg-[#2F567E]/10" : "hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[10px] font-bold ${
                          skuMode === "bottom"
                            ? "bg-rose-50 text-rose-600"
                            : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <span className="truncate font-mono font-semibold text-slate-800">{item.label}</span>
                    </div>
                    <span className={`shrink-0 font-bold tabular-nums ${profitTone(item.profit_amount_cny)}`}>
                      {cnySymbol(item.profit_amount_cny)}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px] text-slate-500 tabular-nums">
                    <span>
                      {item.orders} 单 · {formatQty(item.quantity || 0)} 件 · 营收 {cnySymbol(item.revenue_cny)}
                    </span>
                    <span className={marginTone(item.profit_margin)}>{percent(item.profit_margin)}</span>
                  </div>
                  <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full ${
                        item.profit_amount_cny < 0
                          ? "bg-rose-500"
                          : item.profit_margin < 10
                            ? "bg-amber-500"
                            : "bg-emerald-600"
                      }`}
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                </button>
              );
            })
          )}
        </div>
        {totalProducts !== undefined && totalProducts > 0 && (
          <div className="border-t border-slate-100 px-4 py-1.5 text-right text-[10px] text-slate-400 tabular-nums">
            本期共涉及 {totalProducts} 个去重型号
          </div>
        )}
      </div>

      {/* Column 3: Supplier Spend Top 20 */}
      <div className="flex flex-col rounded-xl border border-slate-200/90 bg-white shadow-2xs">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <Factory className="h-4 w-4 text-[#2F567E]" />
            供应商采购支出排行
          </h3>
          <span className="text-[11px] text-slate-400 tabular-nums">
            展示 {suppliers.length} / 共 {totalSuppliers ?? suppliers.length} 家
          </span>
        </div>
        <div className="max-h-[360px] divide-y divide-slate-100 overflow-y-auto px-3 py-1">
          {suppliers.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-400">暂无供应商采购支出记录</p>
          ) : (
            suppliers.map((item, idx) => {
              const active = selectedSupplier === item.label;
              const barPct = Math.min(100, (item.cost_cny / maxSupplierSpend) * 100);
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onSelectSupplier(active ? null : item.label)}
                  className={`w-full rounded-lg px-2 py-2 text-left transition ${
                    active ? "bg-[#2F567E]/10" : "hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-slate-100 text-[10px] font-bold text-slate-500">
                        {idx + 1}
                      </span>
                      <span className="truncate font-medium text-slate-800">{item.label}</span>
                    </div>
                    <span className="shrink-0 font-bold text-slate-900 tabular-nums">
                      {cnySymbol(item.cost_cny)}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px] text-slate-500 tabular-nums">
                    <span>
                      {item.orders} 单 · {formatQty(item.quantity || 0)} 件
                    </span>
                    <span>对应毛利 {cnySymbol(item.profit_amount_cny)}</span>
                  </div>
                  <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-slate-500"
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
