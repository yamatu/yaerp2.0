"use client";

import { useState } from "react";
import type { TradeBossPeriodSummary } from "@/types";
import { cnySymbol, compact, percent, profitTone } from "./bossFormat";

interface BossProfitWaterfallProps {
  summary: TradeBossPeriodSummary;
}

export function BossProfitWaterfall({ summary }: BossProfitWaterfallProps) {
  const [hoveredStep, setHoveredStep] = useState<string | null>(null);

  const rev = Math.max(0, summary.revenue_cny || 0);
  const prodCost = Math.max(0, summary.product_cost_cny || 0);
  const freightCost = Math.max(0, summary.freight_cost_cny || 0);
  const addCost = Math.max(0, summary.additional_cost_cny || 0);
  const profit = summary.profit_amount_cny || 0;

  const afterProd = rev - prodCost;
  const afterFreight = afterProd - freightCost;
  const afterAdd = afterFreight - addCost;

  const steps = [
    {
      key: "revenue",
      label: "已核算营收",
      amount: rev,
      start: 0,
      end: rev,
      color: "#2F567E",
      badge: "100%",
      desc: "已完成且成本、汇率齐全的客户实付总额 (CNY)",
    },
    {
      key: "product",
      label: "采购成本",
      amount: -prodCost,
      start: rev,
      end: afterProd,
      color: "#64748B",
      badge: rev > 0 ? `-${((prodCost / rev) * 100).toFixed(1)}%` : "0%",
      desc: "按各 SKU 采购币种精确折算的人民币采购成本",
    },
    {
      key: "freight",
      label: "货代运费",
      amount: -freightCost,
      start: afterProd,
      end: afterFreight,
      color: "#0284C7",
      badge: rev > 0 ? `-${((freightCost / rev) * 100).toFixed(1)}%` : "0%",
      desc: "国内货代/快递实际支出（CNY）",
    },
    {
      key: "additional",
      label: "附加/手续费",
      amount: -addCost,
      start: afterFreight,
      end: afterAdd,
      color: "#D97706",
      badge: rev > 0 ? `-${((addCost / rev) * 100).toFixed(1)}%` : "0%",
      desc: "支付通道费、税费或其他附加支出",
    },
    {
      key: "profit",
      label: "净利润",
      amount: profit,
      start: 0,
      end: profit,
      color: profit >= 0 ? "#059669" : "#E11D48",
      badge: percent(summary.profit_margin),
      desc: "营收扣除全部成本后的最终净利润",
    },
  ];

  // SVG coordinate calculation supporting negative net profit cleanly
  const allY = [0, rev, afterProd, afterFreight, afterAdd, profit];
  const rawMax = Math.max(...allY, 100);
  const rawMin = Math.min(...allY, 0);
  const span = Math.max(1, rawMax - rawMin);
  const padTop = 28;
  const padBottom = 34;
  const chartH = 180;
  const plotH = chartH - padTop - padBottom;
  const toY = (v: number) => padTop + ((rawMax - v) / span) * plotH;
  const zeroY = toY(0);

  const svgW = 540;
  const colW = svgW / steps.length;
  const barW = 58;

  const freightNet = (summary.freight_revenue_cny || 0) - (summary.freight_cost_cny || 0);
  const revenueItems = [
    { label: "商品货款收入", value: summary.goods_revenue_cny || 0, tone: "bg-[#2F567E]" },
    ...(summary.bundled_revenue_cny && summary.bundled_revenue_cny > 0.01
      ? [{ label: "Ordoro 未拆分总价", value: summary.bundled_revenue_cny, tone: "bg-indigo-500" }]
      : []),
    { label: "客户运费收入", value: summary.freight_revenue_cny || 0, tone: "bg-sky-500" },
    { label: "PayPal 手续费收入", value: summary.fee_revenue_cny || 0, tone: "bg-teal-500" },
  ];

  const activeStep = steps.find((s) => s.key === hoveredStep);

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
      {/* Left 7 cols: Interactive SVG Profit Waterfall Bridge */}
      <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-2xs lg:col-span-7">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">利润瀑布桥 (Profit Bridge)</h3>
            <p className="text-[11px] text-slate-500">
              从已核算营收逐项扣减采购、货代运费与附加成本至最终净利润
            </p>
          </div>
          {activeStep ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-700">
              <strong className="text-slate-900">{activeStep.label}</strong>：
              <span className="font-semibold tabular-nums">{cnySymbol(activeStep.amount)}</span>
              <span className="ml-1.5 text-slate-500">({activeStep.badge})</span>
            </div>
          ) : (
            <span className="text-[11px] text-slate-400">悬停柱体查看口径</span>
          )}
        </div>

        <div className="mt-3 overflow-x-auto">
          <svg
            viewBox={`0 0 ${svgW} ${chartH}`}
            className="h-[190px] w-full min-w-[360px] select-none"
            role="img"
            aria-label="利润瀑布桥图表"
          >
            {/* Zero baseline */}
            <line
              x1={12}
              y1={zeroY}
              x2={svgW - 12}
              y2={zeroY}
              stroke="#CBD5E1"
              strokeWidth={1}
              strokeDasharray="3 3"
            />

            {steps.map((step, i) => {
              const cx = i * colW + colW / 2;
              const x = cx - barW / 2;
              const y1 = toY(Math.max(step.start, step.end));
              const y2 = toY(Math.min(step.start, step.end));
              const h = Math.max(3, y2 - y1);
              const isHover = hoveredStep === step.key;

              // Connector dashed line to next step
              const nextStep = steps[i + 1];
              const connectorY = toY(step.end);

              return (
                <g
                  key={step.key}
                  onMouseEnter={() => setHoveredStep(step.key)}
                  onMouseLeave={() => setHoveredStep(null)}
                  className="cursor-pointer"
                >
                  {nextStep && i < steps.length - 1 && (
                    <line
                      x1={x + barW}
                      y1={connectorY}
                      x2={(i + 1) * colW + colW / 2 - barW / 2}
                      y2={connectorY}
                      stroke="#94A3B8"
                      strokeWidth={1}
                      strokeDasharray="2 2"
                    />
                  )}
                  <rect
                    x={x}
                    y={y1}
                    width={barW}
                    height={h}
                    rx={5}
                    fill={step.color}
                    opacity={hoveredStep && !isHover ? 0.55 : 0.92}
                  />
                  {/* Amount label above bar */}
                  <text
                    x={cx}
                    y={Math.max(13, y1 - 7)}
                    textAnchor="middle"
                    className="fill-slate-800 text-[10px] font-semibold tabular-nums"
                  >
                    {step.amount < 0 ? `-${compact(Math.abs(step.amount))}` : compact(step.amount)}
                  </text>
                  {/* Step name below */}
                  <text
                    x={cx}
                    y={chartH - 16}
                    textAnchor="middle"
                    className="fill-slate-600 text-[10px] font-medium"
                  >
                    {step.label}
                  </text>
                  <text
                    x={cx}
                    y={chartH - 4}
                    textAnchor="middle"
                    className="fill-slate-400 text-[9px] tabular-nums"
                  >
                    {step.badge}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Right 5 cols: Revenue Breakdown & Freight Reconciliation */}
      <div className="flex flex-col justify-between rounded-xl border border-slate-200/90 bg-white p-4 shadow-2xs lg:col-span-5">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">营收口径与运费对账</h3>
          <p className="text-[11px] text-slate-500">
            所有分项求和严格闭合等于已核算营收
          </p>

          <div className="mt-3 space-y-2.5">
            {revenueItems.map((item) => {
              const share = rev > 0 ? Math.max(0, Math.min(100, (item.value / rev) * 100)) : 0;
              return (
                <div key={item.label}>
                  <div className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1.5 text-slate-600">
                      <span className={`h-2 w-2 rounded-full ${item.tone}`} />
                      {item.label}
                    </span>
                    <span className="font-semibold text-slate-800 tabular-nums">
                      {cnySymbol(item.value)}
                      <span className="ml-1.5 text-[10px] font-normal text-slate-400">
                        {share.toFixed(1)}%
                      </span>
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full ${item.tone}`}
                      style={{ width: `${share}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Freight margin reconciliation box */}
        <div className="mt-4 rounded-lg border border-slate-200/80 bg-slate-50/80 p-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-600">运费净毛利 (收 − 支)</span>
            <span className={`text-sm font-bold tabular-nums ${profitTone(freightNet)}`}>
              {cnySymbol(freightNet)}
            </span>
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
            <span>客户运费收入 {cnySymbol(summary.freight_revenue_cny || 0)}</span>
            <span>货代实付 {cnySymbol(summary.freight_cost_cny || 0)}</span>
          </div>
          {(summary.freight_loss_orders || 0) > 0 && (
            <p className="mt-1 text-[11px] font-medium text-amber-700">
              提示：本期有 {summary.freight_loss_orders} 笔订单实际运费高于客户报价运费
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
