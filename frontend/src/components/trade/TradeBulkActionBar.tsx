"use client";

import { Download, Loader2, Printer, X } from "lucide-react";

interface TradeBulkActionBarProps {
  selectedCount: number;
  linkedOrdoroCount: number;
  printing: boolean;
  onPrintSinglePage: () => void;
  onPrintMultiPage: () => void;
  onExportSelectedCsv: () => void;
  onClear: () => void;
}

export default function TradeBulkActionBar({
  selectedCount,
  linkedOrdoroCount,
  printing,
  onPrintSinglePage,
  onPrintMultiPage,
  onExportSelectedCsv,
  onClear,
}: TradeBulkActionBarProps) {
  if (selectedCount <= 0) return null;

  return (
    <div className="hidden items-center justify-between gap-3 border-b border-slate-200 bg-slate-900 px-4 py-2 text-xs text-white md:flex">
      <div className="flex items-center gap-3">
        <span>
          已勾选 <strong className="font-semibold tabular-nums">{selectedCount}</strong> 笔订单
        </span>
        <span className="text-slate-400">
          其中 {linkedOrdoroCount} 笔已关联 Ordoro 单号
        </span>
      </div>
      <div className="flex items-center gap-2">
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
          批量打印热敏面单
        </button>
        <button
          type="button"
          onClick={onPrintMultiPage}
          disabled={printing}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-white/25 px-2.5 font-medium text-white transition hover:bg-white/10 disabled:opacity-50"
        >
          A4 合并面单
        </button>
        <button
          type="button"
          onClick={onExportSelectedCsv}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-white/25 px-2.5 font-medium text-white transition hover:bg-white/10"
        >
          <Download className="h-3.5 w-3.5" />
          导出选中
        </button>
        <button
          type="button"
          onClick={onClear}
          className="ml-1 inline-flex h-7 items-center gap-1 rounded-md px-2 text-slate-300 transition hover:bg-white/10 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
          取消
        </button>
      </div>
    </div>
  );
}
