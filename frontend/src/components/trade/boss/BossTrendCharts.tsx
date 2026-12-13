"use client";

import { useEffect, useMemo, useState } from "react";
import type { TradeBossPeriod, TradeBossTrendPoint } from "@/types";
import { cnySymbol, compact, niceStep, percent, profitTone } from "./bossFormat";

interface BossTrendChartsProps {
  period: TradeBossPeriod;
  trend: TradeBossTrendPoint[];
  monthlyTrend?: TradeBossTrendPoint[];
  selectedKey: string | null;
  onSelectKey: (key: string | null) => void;
  onOpenYearMonth?: (year: number, month: number) => void;
}

export function BossTrendCharts({
  period,
  trend,
  monthlyTrend,
  selectedKey,
  onSelectKey,
  onOpenYearMonth,
}: BossTrendChartsProps) {
  const [chartMode, setChartMode] = useState<"period" | "rolling12">("period");
  const [showCumulative, setShowCumulative] = useState(false);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  // Reset cumulative toggle and chart mode cleanly when switching period
  useEffect(() => {
    setShowCumulative(false);
    setHoveredIdx(null);
    if (period === "year") {
      setChartMode("period");
    }
  }, [period]);

  const rawPoints =
    chartMode === "rolling12" && monthlyTrend && monthlyTrend.length > 0
      ? monthlyTrend
      : trend;

  const displayPoints = useMemo(() => {
    if (!showCumulative) return rawPoints;
    let cumRev = 0;
    let cumCost = 0;
    let cumProfit = 0;
    let cumSales = 0;
    return rawPoints.map((pt) => {
      cumRev += pt.revenue_cny;
      cumCost += pt.total_cost_cny;
      cumProfit += pt.profit_amount_cny;
      cumSales += pt.sales_revenue_cny || 0;
      return {
        ...pt,
        revenue_cny: cumRev,
        total_cost_cny: cumCost,
        profit_amount_cny: cumProfit,
        sales_revenue_cny: cumSales,
        profit_margin: cumRev !== 0 ? (cumProfit / cumRev) * 100 : 0,
      };
    });
  }, [rawPoints, showCumulative]);

  const svgW = 860;
  const svgH = 240;
  const padL = 54;
  const padR = 44;
  const padT = 22;
  const padB = 34;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const { maxY, minY, ticks, toY, zeroY } = useMemo(() => {
    let hi = 100;
    let lo = 0;
    for (const p of displayPoints) {
      hi = Math.max(hi, p.revenue_cny, p.profit_amount_cny);
      lo = Math.min(lo, p.profit_amount_cny);
    }
    const step = niceStep((hi - lo) / 4);
    const niceMax = Math.ceil(hi / step) * step;
    const niceMin = lo < 0 ? Math.floor(lo / step) * step : 0;
    const span = Math.max(1, niceMax - niceMin);
    const mapY = (v: number) => padT + ((niceMax - v) / span) * plotH;
    const yTicks: number[] = [];
    for (let v = niceMin; v <= niceMax + step * 0.01; v += step) {
      yTicks.push(Math.round(v));
    }
    return {
      maxY: niceMax,
      minY: niceMin,
      ticks: yTicks,
      toY: mapY,
      zeroY: mapY(0),
    };
  }, [displayPoints, plotH]);

  const marginLine = useMemo(() => {
    const valid = displayPoints
      .map((pt, idx) => ({ pt, idx }))
      .filter(({ pt }) => pt.revenue_cny > 0);
    if (valid.length < 2) return null;
    const maxM = Math.max(40, ...valid.map((v) => v.pt.profit_margin));
    const minM = Math.min(0, ...valid.map((v) => v.pt.profit_margin));
    const spanM = Math.max(10, maxM - minM);
    const mapMY = (m: number) => padT + ((maxM - m) / spanM) * plotH;
    const slotW = plotW / Math.max(1, displayPoints.length);
    const pathD = valid
      .map(({ pt, idx }, i) => {
        const x = padL + idx * slotW + slotW / 2;
        const y = mapMY(pt.profit_margin);
        return `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(" ");
    return { pathD, maxM, minM, mapMY, valid };
  }, [displayPoints, plotH, plotW]);

  const hovered = hoveredIdx !== null ? displayPoints[hoveredIdx] : null;
  const slotW = plotW / Math.max(1, displayPoints.length);
  const labelStride = displayPoints.length > 20 ? 3 : displayPoints.length > 14 ? 2 : 1;

  const handleBarClick = (pt: TradeBossTrendPoint) => {
    if (chartMode === "rolling12" && onOpenYearMonth && /^\d{4}-\d{2}$/.test(pt.key)) {
      const [yStr, mStr] = pt.key.split("-");
      onOpenYearMonth(Number(yStr), Number(mStr));
      return;
    }
    onSelectKey(selectedKey === pt.key ? null : pt.key);
  };

  return (
    <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-slate-900">
            {chartMode === "rolling12"
              ? "近 12 个月经营趋势 (环比)"
              : period === "year"
                ? "年度各月营收与利润趋势"
                : "结算周期每日营收与利润趋势"}
          </h3>

          {period === "month" && monthlyTrend && monthlyTrend.length > 0 && (
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setChartMode("period")}
                className={`rounded-md px-2 py-0.5 font-medium transition ${
                  chartMode === "period"
                    ? "bg-white text-slate-900 shadow-2xs"
                    : "text-slate-500 hover:text-slate-700"
                }`}
              >
                每日明细
              </button>
              <button
                type="button"
                onClick={() => setChartMode("rolling12")}
                className={`rounded-md px-2 py-0.5 font-medium transition ${
                  chartMode === "rolling12"
                    ? "bg-white text-slate-900 shadow-2xs"
                    : "text-slate-500 hover:text-slate-700"
                }`}
              >
                近12月环比
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px]">
          <div className="hidden items-center gap-3 text-slate-500 sm:flex">
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-xs bg-[#2F567E]/25 border border-[#2F567E]/50" />
              已核算营收
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-xs bg-emerald-600" />
              净利润
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-0.5 w-3.5 rounded bg-amber-500" />
              净利率%
            </span>
          </div>

          <button
            type="button"
            onClick={() => setShowCumulative((v) => !v)}
            className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
              showCumulative
                ? "border-[#2F567E] bg-[#2F567E]/10 text-[#2F567E]"
                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            }`}
          >
            {showCumulative ? "累计曲线：开" : "累计曲线"}
          </button>
        </div>
      </div>

      {/* Interactive Hover Detail Strip */}
      <div className="mt-2 flex min-h-[26px] flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50/80 px-3 py-1 text-[11px]">
        {hovered ? (
          <>
            <div className="flex flex-wrap items-center gap-3 tabular-nums">
              <strong className="text-slate-900">
                {hovered.key} ({hovered.label})
              </strong>
              <span className="text-slate-600">
                已核算营收 <strong className="text-slate-900">{cnySymbol(hovered.revenue_cny)}</strong>
              </span>
              <span className="text-slate-600">
                净利润{" "}
                <strong className={profitTone(hovered.profit_amount_cny)}>
                  {cnySymbol(hovered.profit_amount_cny)}
                </strong>
              </span>
              <span className="text-slate-600">
                净利率 <strong className="text-amber-700">{percent(hovered.profit_margin)}</strong>
              </span>
              <span className="text-slate-500">
                完成 {hovered.completed_orders} / 已核算 {hovered.finalized_orders} 单
              </span>
            </div>
            <span className="text-slate-400">
              {chartMode === "rolling12" ? "点击柱体切换至该月报表" : "点击柱体按该时段筛选明细"}
            </span>
          </>
        ) : (
          <div className="flex w-full items-center justify-between text-slate-400">
            <span>
              {chartMode === "rolling12"
                ? "点击任意月份柱体可直接跳转该结算月利润报表"
                : "点击任意柱体可联动筛选下方订单与型号明细"}
            </span>
            {selectedKey && chartMode === "period" && (
              <button
                type="button"
                onClick={() => onSelectKey(null)}
                className="font-medium text-[#2F567E] hover:underline"
              >
                已筛选 {selectedKey} · 清除
              </button>
            )}
          </div>
        )}
      </div>

      <div className="mt-2 overflow-x-auto">
        <svg
          viewBox={`0 0 ${svgW} ${svgH}`}
          className="h-[225px] w-full min-w-[540px] select-none"
          role="img"
          aria-label="经营营收与利润趋势图"
        >
          {/* Horizontal Grid + Left Y Axis */}
          {ticks.map((tick) => {
            const y = toY(tick);
            return (
              <g key={tick}>
                <line
                  x1={padL}
                  y1={y}
                  x2={svgW - padR}
                  y2={y}
                  stroke={tick === 0 ? "#CBD5E1" : "#F1F5F9"}
                  strokeWidth={tick === 0 ? 1.2 : 1}
                />
                <text
                  x={padL - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  className="fill-slate-400 text-[10px] tabular-nums"
                >
                  {compact(tick)}
                </text>
              </g>
            );
          })}

          {/* Right Y Axis for Net Margin % */}
          {marginLine && (
            <>
              <text
                x={svgW - padR + 6}
                y={padT + 4}
                textAnchor="start"
                className="fill-amber-600/80 text-[9px] tabular-nums"
              >
                {marginLine.maxM.toFixed(0)}%
              </text>
              <text
                x={svgW - padR + 6}
                y={padT + plotH + 3}
                textAnchor="start"
                className="fill-amber-600/80 text-[9px] tabular-nums"
              >
                {marginLine.minM.toFixed(0)}%
              </text>
            </>
          )}

          {/* Bars */}
          {displayPoints.map((pt, idx) => {
            const xCenter = padL + idx * slotW + slotW / 2;
            const barW = Math.min(24, Math.max(6, slotW * 0.62));
            const innerW = Math.max(4, barW * 0.56);
            const revY = toY(Math.max(0, pt.revenue_cny));
            const revH = Math.max(0, zeroY - revY);
            const profTop = pt.profit_amount_cny >= 0 ? toY(pt.profit_amount_cny) : zeroY;
            const profH = Math.abs(toY(pt.profit_amount_cny) - zeroY);
            const isSelected = chartMode === "period" && selectedKey === pt.key;
            const isHover = hoveredIdx === idx;
            const showLabel =
              idx === 0 ||
              idx === displayPoints.length - 1 ||
              idx % labelStride === 0;

            return (
              <g
                key={pt.key}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                onClick={() => handleBarClick(pt)}
                className="cursor-pointer"
              >
                {/* Invisible hit column for smooth hover */}
                <rect
                  x={padL + idx * slotW}
                  y={padT}
                  width={slotW}
                  height={plotH}
                  fill={isSelected ? "#2F567E" : isHover ? "#0F172A" : "transparent"}
                  opacity={isSelected ? 0.08 : isHover ? 0.04 : 0}
                />
                {/* Revenue outer bar */}
                {revH > 0.5 && (
                  <rect
                    x={xCenter - barW / 2}
                    y={revY}
                    width={barW}
                    height={revH}
                    rx={3}
                    fill="#2F567E"
                    opacity={isSelected || isHover ? 0.36 : 0.2}
                  />
                )}
                {/* Profit inner bar */}
                {profH > 0.5 && (
                  <rect
                    x={xCenter - innerW / 2}
                    y={profTop}
                    width={innerW}
                    height={profH}
                    rx={2.5}
                    fill={pt.profit_amount_cny < 0 ? "#E11D48" : "#059669"}
                    opacity={isSelected || isHover ? 1 : 0.86}
                  />
                )}
                {/* X-Axis label using backend point.label (fixes custom settlement cycle bug!) */}
                {showLabel && (
                  <text
                    x={xCenter}
                    y={svgH - 10}
                    textAnchor="middle"
                    className={`text-[10px] tabular-nums ${
                      isSelected ? "fill-[#2F567E] font-bold" : "fill-slate-500"
                    }`}
                  >
                    {pt.label}
                  </text>
                )}
              </g>
            );
          })}

          {/* Overlaid Net Margin % Line */}
          {marginLine && (
            <g className="pointer-events-none">
              <path
                d={marginLine.pathD}
                fill="none"
                stroke="#F59E0B"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {marginLine.valid.map(({ pt, idx }) => {
                const cx = padL + idx * slotW + slotW / 2;
                const cy = marginLine.mapMY(pt.profit_margin);
                const isHover = hoveredIdx === idx;
                return (
                  <circle
                    key={`m-${pt.key}`}
                    cx={cx}
                    cy={cy}
                    r={isHover ? 4 : 2.5}
                    fill="#FFFFFF"
                    stroke="#D97706"
                    strokeWidth={1.8}
                  />
                );
              })}
            </g>
          )}
        </svg>
      </div>
    </div>
  );
}
