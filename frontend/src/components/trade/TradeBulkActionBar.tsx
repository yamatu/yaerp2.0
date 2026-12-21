"use client";

import { Download, Loader2, Printer, Truck, X } from "lucide-react";

interface TradeBulkActionBarProps {
  selectedCount: number;
  linkedOrdoroCount: number;
  printing: boolean;
  onBatchForwarder?: () => void;
  onPrintCompanyPackingList?: () => void;
  onPrintOrdoroPackingList?: () => void;
  onPrintSinglePage: () => void;
  onPrintMultiPage: () => void;
  onExportSelectedCsv: () => void;
  onClear: () => void;
}

export default function TradeBulkActionBar({
  selectedCount,
  linkedOrdoroCount,
  printing,
  onBatchForwarder,
  onPrintCompanyPackingList,
  onPrintOrdoroPackingList,
  onPrintSinglePage,
  onPrintMultiPage,
  onExportSelectedCsv,
  onClear,
}: TradeBulkActionBarProps) {
  if (selectedCount <= 0) return null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-900 px-3 py-2 text-xs text-white sm:px-4">
      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        <span>
          已勾选 <strong className="font-semibold tabular-nums">{selectedCount}</strong> 笔订单
        </span>
        {linkedOrdoroCount > 0 && (
          <span className="text-slate-400">
            其中 {linkedOrdoroCount} 笔为 Ordoro 订单
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
        {onBatchForwarder && (
          <button
            type="button"
            onClick={onBatchForwarder}
            className="inline-flex h-7 items-center gap-1.5 rounded-md bg-indigo-500 px-2.5 font-semibold text-white transition hover:bg-indigo-600"
          >
            <Truck className="h-3.5 w-3.5" />
            批量发往货代
          </button>
        )}
        {onPrintCompanyPackingList && (
          <button
            type="button"
            onClick={onPrintCompanyPackingList}
            disabled={printing}
            className="inline-flex h-7 items-center gap-1.5 rounded-md bg-[#2F567E] px-2.5 font-semibold text-white transition hover:bg-[#254668] disabled:opacity-50"
          >
            {printing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Printer className="h-3.5 w-3.5" />
            )}
            批量公司装箱单
          </button>
        )}
        {linkedOrdoroCount > 0 && onPrintOrdoroPackingList && (
          <button
            type="button"
            onClick={onPrintOrdoroPackingList}
            disabled={printing}
            className="inline-flex h-7 items-center gap-1.5 rounded-md bg-emerald-500 px-2.5 font-semibold text-white transition hover:bg-emerald-600 disabled:opacity-50"
          >
            {printing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Printer className="h-3.5 w-3.5" />
            )}
            批量 Ordoro 装箱单
          </button>
        )}
        {linkedOrdoroCount > 0 && (
          <>
            <button
              type="button"
              onClick={onPrintSinglePage}
              disabled={printing}
              className="inline-flex h-7 items-center gap-1.5 rounded-md bg-white px-2.5 font-semibold text-slate-900 transition hover:bg-slate-100 disabled:opacity-50"
            >
              {printing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Printer className="h-3.5 w-3.5" />
              )}
              热敏面单
            </button>
            <button
              type="button"
              onClick={onPrintMultiPage}
              disabled={printing}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-white/25 px-2.5 font-medium text-white transition hover:bg-white/10 disabled:opacity-50"
            >
              A4 合并
            </button>
          </>
        )}
        <button
          type="button"
          onClick={onExportSelectedCsv}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-white/25 px-2.5 font-medium text-white transition hover:bg-white/10"
        >
          <Download className="h-3.5 w-3.5" />
          导出
        </button>
        <button
          type="button"
          onClick={onClear}
          className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-slate-300 transition hover:bg-white/10 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
          取消
        </button>
      </div>
    </div>
  );
}
