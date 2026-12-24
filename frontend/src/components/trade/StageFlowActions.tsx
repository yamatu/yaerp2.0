"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BellRing,
  ChevronRight,
  ClipboardCheck,
  Loader2,
  RotateCcw,
  UserRound,
  X,
} from "lucide-react";
import {
  focusFirstInvalidAfterRender,
  isBlank,
  requiredFieldClass,
  requiredFieldDataAttrs,
} from "@/lib/formValidation";

const ROLLBACK_QUICK_REASONS = [
  "型号 / SKU 信息需核对",
  "数量或单位有误，请重新确认",
  "缺少产品图片或规格参数",
  "售价 / 采购价或运费需调整",
  "收货 / 质检 / 装箱资料需补全",
  "客户或交付方式信息需修改",
];

interface StageFlowActionsProps {
  positionName: string;
  currentStageLabel?: string;
  blockers: string[];
  note: string;
  flowing: boolean;
  returnLabel?: string;
  returnTargetHint?: string;
  advanceLabel?: string;
  showRework: boolean;
  onNoteChange: (value: string) => void;
  onReturn?: (reason: string) => void;
  onAdvance?: () => void;
  onRework: () => void;
  onJumpToBlocker?: (blocker: string) => void;
}

export function StageFlowActions({
  positionName,
  currentStageLabel,
  blockers,
  note,
  flowing,
  returnLabel,
  returnTargetHint,
  advanceLabel,
  showRework,
  onNoteChange,
  onReturn,
  onAdvance,
  onRework,
  onJumpToBlocker,
}: StageFlowActionsProps) {
  const [returnModalOpen, setReturnModalOpen] = useState(false);
  const [returnReason, setReturnReason] = useState("");
  const [returnReasonError, setReturnReasonError] = useState("");
  const returnDialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!returnModalOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !flowing) {
        setReturnModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [returnModalOpen, flowing]);

  const openReturnModal = () => {
    setReturnReason(note.trim());
    setReturnReasonError("");
    setReturnModalOpen(true);
  };

  const appendQuickReason = (chip: string) => {
    setReturnReasonError("");
    setReturnReason((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return chip;
      if (trimmed.includes(chip)) return prev;
      return `${trimmed}；${chip}`;
    });
  };

  const confirmReturn = () => {
    const trimmed = returnReason.trim();
    if (!trimmed) {
      setReturnReasonError("请填写具体需要修改的内容或退回原因，方便目标成员在任务中心直接处理。");
      focusFirstInvalidAfterRender(() => returnDialogRef.current);
      return;
    }
    setReturnModalOpen(false);
    onReturn?.(trimmed);
  };

  return (
    <>
      <section className="mt-6 rounded-lg border border-sky-200 bg-sky-50/50 p-3 sm:p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-slate-900">本环节交接</div>
            <p className="mt-0.5 text-xs text-slate-500">
              当前由“{positionName || "业务负责人"}”处理，交接后将通知下一职位。
            </p>
          </div>
          <BellRing className="h-5 w-5 shrink-0 text-sky-600" />
        </div>

        {blockers.length > 0 && (
          <div className="mt-3 hidden rounded-lg border border-rose-200 bg-rose-50/75 px-3 py-2.5 md:block">
            <div className="flex items-center justify-between gap-2 text-sm font-semibold text-rose-800">
              <span className="flex items-center gap-2">
                <ClipboardCheck className="h-4 w-4" />
                推进前还需完成（{blockers.length} 项）
              </span>
              {onJumpToBlocker && (
                <button
                  type="button"
                  onClick={() => onJumpToBlocker(blockers[0])}
                  className="inline-flex items-center gap-0.5 rounded-md border border-rose-300 bg-white px-2 py-0.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                >
                  定位第一项红框
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <ul className="mt-1.5 space-y-1 text-xs leading-5 text-rose-700">
              {blockers.map((blocker) => (
                <li key={blocker}>
                  {onJumpToBlocker ? (
                    <button
                      type="button"
                      onClick={() => onJumpToBlocker(blocker)}
                      className="flex w-full items-center justify-between gap-2 rounded px-1.5 py-0.5 text-left transition hover:bg-rose-100/70"
                    >
                      <span>· {blocker}</span>
                      <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-semibold text-rose-600">
                        去补充
                        <ChevronRight className="h-3 w-3" />
                      </span>
                    </button>
                  ) : (
                    <span>· {blocker}</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        <textarea
          value={note}
          onChange={(event) => onNoteChange(event.target.value)}
          className="mt-3 min-h-20 w-full resize-y rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
          placeholder="交接说明、退回需修改内容或下一环节注意事项（可选）"
        />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            {onReturn && returnLabel && (
              <button
                type="button"
                onClick={openReturnModal}
                disabled={flowing}
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-amber-200 bg-white px-4 text-sm font-semibold text-amber-700 hover:bg-amber-50 disabled:opacity-40"
              >
                {flowing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ArrowLeft className="h-4 w-4" />
                )}
                退回{returnLabel}
              </button>
            )}
            {showRework && (
              <button
                type="button"
                onClick={onRework}
                disabled={flowing}
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-rose-200 bg-white px-3 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-40"
              >
                <RotateCcw className="h-4 w-4" />
                采购/发货异常
              </button>
            )}
          </div>
          {onAdvance && advanceLabel && (
            <button
              type="button"
              onClick={onAdvance}
              disabled={flowing || blockers.length > 0}
              title={blockers.length > 0 ? "请先完成本环节必填资料" : "推进到下一业务环节"}
              className="hidden h-9 items-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-40 md:inline-flex"
            >
              {flowing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ArrowRight className="h-4 w-4" />
              )}
              推进到{advanceLabel}
            </button>
          )}
        </div>
      </section>

      {returnModalOpen && returnLabel && (
        <div
          data-movable-dialog
          className="fixed inset-0 z-[105] flex items-end justify-center bg-slate-950/50 p-0 sm:items-center sm:p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !flowing) {
              setReturnModalOpen(false);
            }
          }}
        >
          <div
            ref={returnDialogRef}
            className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white shadow-2xl sm:rounded-xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-5">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <RotateCcw className="h-4 w-4 text-amber-600" />
                  退回{returnLabel} · 填写修改内容
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  {currentStageLabel ? `${currentStageLabel} → ${returnLabel}` : `退回到「${returnLabel}」`}
                  ，填写的修改内容将同步展示在「任务与审批中心」。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReturnModalOpen(false)}
                disabled={flowing}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100"
                title="关闭"
                aria-label="关闭"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3.5 p-4 sm:p-5">
              {returnTargetHint && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200/80 bg-amber-50/70 px-3 py-2 text-xs text-amber-900">
                  <UserRound className="h-3.5 w-3.5 shrink-0 text-amber-700" />
                  <span className="font-medium text-amber-700">接收回退处理成员：</span>
                  <span className="font-semibold">{returnTargetHint}</span>
                </div>
              )}

              <div>
                <div className="mb-1.5 text-[11px] font-medium text-slate-500">
                  快捷填入常见修改项（可多选）
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {ROLLBACK_QUICK_REASONS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => appendQuickReason(chip)}
                      className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-700 transition hover:border-amber-300 hover:bg-amber-50 hover:text-amber-800"
                    >
                      + {chip}
                    </button>
                  ))}
                </div>
              </div>

              <label className="block">
                <span className="text-xs font-semibold text-slate-700">
                  需要修改的内容 / 退回原因 <span className="text-rose-500">*</span>
                </span>
                <textarea
                  autoFocus
                  value={returnReason}
                  onChange={(event) => {
                    setReturnReason(event.target.value);
                    if (returnReasonError) setReturnReasonError("");
                  }}
                  placeholder="请具体说明哪个字段、型号、数量或资料需要修改，例如：型号 6SL3120 缺少电压后缀，请核对数量后重提"
                  {...requiredFieldDataAttrs(Boolean(returnReasonError) && isBlank(returnReason), isBlank(returnReason))}
                  className={`mt-1.5 min-h-28 w-full resize-y rounded-lg border px-3 py-2 text-sm leading-6 outline-none transition ${requiredFieldClass({
                    missing: isBlank(returnReason),
                    error: Boolean(returnReasonError) && isBlank(returnReason),
                    normalClass: "border-slate-200 bg-white focus:border-amber-400 focus:ring-2 focus:ring-amber-100",
                  })}`}
                />
              </label>

              {returnReasonError && (
                <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  {returnReasonError}
                </p>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 px-4 py-3 sm:px-5">
              <button
                type="button"
                onClick={() => setReturnModalOpen(false)}
                disabled={flowing}
                className="h-9 rounded-lg border border-slate-200 px-4 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40"
              >
                取消
              </button>
              <button
                type="button"
                onClick={confirmReturn}
                disabled={flowing}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-amber-600 px-4 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-40"
              >
                {flowing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RotateCcw className="h-4 w-4" />
                )}
                确认退回{returnLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
