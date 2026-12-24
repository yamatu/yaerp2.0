"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bell,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  Clock,
  CloudDownload,
  ExternalLink,
  Info,
  KeyRound,
  Loader2,
  Lock,
  PauseCircle,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Truck,
  Users,
  X,
} from "lucide-react";
import api from "@/lib/api";
import { ACT_AS_CHANGED_EVENT } from "@/lib/auth";
import { formatUserDisplayName } from "@/lib/formatUserName";
import { sanitizeTypedNumber } from "@/lib/tradeNumbers";
import { SelectDropdown } from "@/components/ui/SelectDropdown";
import {
  DEFAULT_ORDORO_AUTO_SYNC_CONFIG,
  ORDORO_INTERVAL_PRESETS,
  ORDORO_LOOKBACK_PRESETS,
  type OrdoroCustomerMode,
  type TradeOrdoroAutoSyncConfig,
  type TradeOrdoroAutoSyncOverview,
  type TradeOrdoroAutoSyncState,
  type TradeOrdoroSyncRun,
  type TriggerTradeOrdoroAutoSyncResponse,
  type UpdateTradeOrdoroAutoSyncRequest,
} from "@/types/ordoroSync";
import {
  broadcastOrdoroAutoSyncState,
  extractApiErrorCode,
  formatCompactDateTime,
  formatCountdown,
  formatDurationMs,
  formatFullDateTime,
  formatIntervalLabel,
  formatRelativeTime,
  getSyncStatusMeta,
  isPresetInterval,
  isPresetLookback,
} from "./OrdoroAutoSyncHelpers";
import { OrdoroAutoSyncHistory } from "./OrdoroAutoSyncHistory";
export {
  OrdoroAutoSyncStatusPill,
  type OrdoroAutoSyncStatusPillProps,
} from "./OrdoroAutoSyncStatusPill";

export interface OrdoroAutoSyncPanelProps {
  /** Read-only impersonation guard; disables all edits and manual sync triggering. */
  readOnly?: boolean;
  /** Lock the panel to a specific employee's Ordoro account (admin use). */
  userId?: number;
  /** Render inline inside a page/settings tab or as a full responsive modal dialog. */
  mode?: "inline" | "modal";
  /** Callback to close when mode="modal". */
  onClose?: () => void;
  /** Called after manual sync (or observed background run) completes so parent refreshes orders. */
  onSynced?: (run?: TradeOrdoroSyncRun) => void | Promise<void>;
  /** Optional jump handler to Ordoro API key settings when account is unconfigured. */
  onOpenAccountSettings?: () => void;
  /** Optional jump handler to open the manual Ordoro import preview modal. */
  onOpenManualImport?: () => void;
  className?: string;
}

function ToggleSwitch({
  checked,
  disabled,
  onChange,
  ariaLabel,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus:outline-none focus:ring-2 focus:ring-[#2F567E]/25 focus:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 ${
        checked ? "bg-[#2F567E]" : "bg-slate-200"
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-[18px] w-[18px] transform rounded-full bg-white shadow-xs transition-transform ${
          checked ? "translate-x-5" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

function configsEqual(a: TradeOrdoroAutoSyncConfig, b: TradeOrdoroAutoSyncConfig): boolean {
  return (
    a.auto_sync_enabled === b.auto_sync_enabled &&
    a.sync_interval_minutes === b.sync_interval_minutes &&
    a.auto_import_orders === b.auto_import_orders &&
    a.auto_sync_tracking === b.auto_sync_tracking &&
    a.lookback_days === b.lookback_days &&
    a.notify_on_sync === b.notify_on_sync &&
    a.customer_mode === b.customer_mode &&
    a.fee_included === b.fee_included &&
    Math.abs(a.fee_percent - b.fee_percent) < 0.001
  );
}

export function OrdoroAutoSyncPanel({
  readOnly = false,
  userId,
  mode = "inline",
  onClose,
  onSynced,
  onOpenAccountSettings,
  onOpenManualImport,
  className = "",
}: OrdoroAutoSyncPanelProps) {
  const [selectedUserId, setSelectedUserId] = useState<number | undefined>(userId);
  const [state, setState] = useState<TradeOrdoroAutoSyncState | null>(null);
  const [overview, setOverview] = useState<TradeOrdoroAutoSyncOverview | null>(null);
  const [draft, setDraft] = useState<TradeOrdoroAutoSyncConfig>(DEFAULT_ORDORO_AUTO_SYNC_CONFIG);
  const [customIntervalMode, setCustomIntervalMode] = useState(false);
  const [customIntervalInput, setCustomIntervalInput] = useState("45");
  const [feePercentInput, setFeePercentInput] = useState("5");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [importTooltipOpen, setImportTooltipOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [triggering, setTriggering] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<{
    tone: "success" | "info" | "warning";
    text: string;
  } | null>(null);
  const [historyRefreshToken, setHistoryRefreshToken] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const mountedRef = useRef(true);
  const reqSeqRef = useRef(0);
  const onSyncedRef = useRef(onSynced);
  const dirtyRef = useRef(false);
  const lastObservedSyncAtRef = useRef<string | null>(null);

  useEffect(() => {
    onSyncedRef.current = onSynced;
  }, [onSynced]);

  useEffect(() => {
    setSelectedUserId(userId);
  }, [userId]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Close modal with Escape when safe.
  useEffect(() => {
    if (mode !== "modal" || !onClose) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving && !triggering) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mode, onClose, saving, triggering]);

  const applyConfigToDraft = useCallback((cfg: TradeOrdoroAutoSyncConfig) => {
    setDraft(cfg);
    const preset = isPresetInterval(cfg.sync_interval_minutes);
    setCustomIntervalMode(!preset);
    setCustomIntervalInput(String(cfg.sync_interval_minutes || 15));
    setFeePercentInput(String(cfg.fee_percent ?? 5));
  }, []);

  const loadOverview = useCallback(async () => {
    if (userId) return;
    try {
      const res = await api.get<TradeOrdoroAutoSyncOverview>("/trade/ordoro/auto-sync/overview");
      if (mountedRef.current && res.code === 0 && res.data) {
        setOverview(res.data);
      }
    } catch {
      // Non-admin or transient error — silently ignore.
    }
  }, [userId]);

  const loadState = useCallback(
    async (opts?: { silent?: boolean; preserveDraft?: boolean; targetUserId?: number }) => {
      const seq = ++reqSeqRef.current;
      const effectiveTarget = opts?.targetUserId !== undefined ? opts.targetUserId : selectedUserId;
      if (!opts?.silent) {
        setLoading(true);
        setError("");
      }
      try {
        const params = new URLSearchParams({ runs_limit: "10" });
        if (effectiveTarget && effectiveTarget > 0) {
          params.set("user_id", String(effectiveTarget));
        }
        const res = await api.get<TradeOrdoroAutoSyncState>(
          `/trade/ordoro/auto-sync?${params.toString()}`,
        );
        if (!mountedRef.current || seq !== reqSeqRef.current) return;
        if (res.code !== 0 || !res.data) {
          throw new Error(res.message || "读取 Ordoro 自动同步配置失败");
        }
        const next = res.data;
        const prevSyncAt = lastObservedSyncAtRef.current;
        const nextSyncAt = next.status?.last_sync_at || null;
        if (opts?.silent && prevSyncAt && nextSyncAt && prevSyncAt !== nextSyncAt) {
          setHistoryRefreshToken((t) => t + 1);
          const summary = next.status?.last_sync_summary;
          if (
            summary &&
            (summary.imported_count > 0 ||
              summary.updated_count > 0 ||
              summary.tracking_synced_count > 0)
          ) {
            void onSyncedRef.current?.();
          }
        }
        lastObservedSyncAtRef.current = nextSyncAt;
        setState(next);
        broadcastOrdoroAutoSyncState(next);
        if (!opts?.preserveDraft || !dirtyRef.current) {
          applyConfigToDraft(next.config || DEFAULT_ORDORO_AUTO_SYNC_CONFIG);
        }
        if (next.can_manage_all && !userId) {
          void loadOverview();
        }
      } catch (err) {
        if (!mountedRef.current || seq !== reqSeqRef.current) return;
        if (!opts?.silent) {
          setError(err instanceof Error ? err.message : "读取 Ordoro 自动同步配置失败");
        }
      } finally {
        if (mountedRef.current && seq === reqSeqRef.current && !opts?.silent) {
          setLoading(false);
        }
      }
    },
    [applyConfigToDraft, loadOverview, selectedUserId, userId],
  );

  useEffect(() => {
    void loadState({ silent: false, preserveDraft: false });
  }, [loadState]);

  // Refetch if admin switches impersonated identity while panel is mounted.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleActAsChanged = () => {
      lastObservedSyncAtRef.current = null;
      void loadState({ silent: false, preserveDraft: false });
    };
    window.addEventListener(ACT_AS_CHANGED_EVENT, handleActAsChanged);
    return () => window.removeEventListener(ACT_AS_CHANGED_EVENT, handleActAsChanged);
  }, [loadState]);

  // Poll calmly while running (3.5s) or auto-sync enabled (30s) while panel is open.
  const isRunning = Boolean(state?.status?.is_running);
  const autoEnabled = Boolean(state?.configured && state.account_enabled && state.config?.auto_sync_enabled);
  useEffect(() => {
    if (!state?.configured) return;
    if (!isRunning && !autoEnabled) return;
    const intervalMs = isRunning ? 3500 : 30_000;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadState({ silent: true, preserveDraft: true });
      }
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [autoEnabled, isRunning, loadState, state?.configured]);

  // Live 1-second countdown ticker while panel displays next scheduled sync.
  const hasFutureNextSync = Boolean(
    autoEnabled && !isRunning && state?.status?.next_sync_at,
  );
  useEffect(() => {
    if (!hasFutureNextSync) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasFutureNextSync, state?.status?.next_sync_at]);

  const effectiveReadOnly = Boolean(readOnly) || (state !== null && !state.can_edit);

  const parsedCustomMinutes = useMemo(() => {
    const n = Number.parseInt(customIntervalInput.trim(), 10);
    return Number.isFinite(n) ? n : NaN;
  }, [customIntervalInput]);

  const effectiveIntervalMinutes = customIntervalMode
    ? Number.isFinite(parsedCustomMinutes)
      ? parsedCustomMinutes
      : draft.sync_interval_minutes
    : draft.sync_interval_minutes;

  const customIntervalInvalid =
    customIntervalMode &&
    (!Number.isFinite(parsedCustomMinutes) || parsedCustomMinutes < 5 || parsedCustomMinutes > 1440);

  const parsedFeePercent = useMemo(() => {
    const trimmed = feePercentInput.trim();
    if (!trimmed) return 0;
    const n = Number.parseFloat(trimmed);
    return Number.isFinite(n) ? n : NaN;
  }, [feePercentInput]);

  const feePercentInvalid =
    draft.fee_included &&
    (!Number.isFinite(parsedFeePercent) || parsedFeePercent < 0 || parsedFeePercent > 30);

  const effectiveDraft: TradeOrdoroAutoSyncConfig = useMemo(
    () => ({
      ...draft,
      sync_interval_minutes: effectiveIntervalMinutes,
      fee_percent: Number.isFinite(parsedFeePercent) ? parsedFeePercent : draft.fee_percent,
    }),
    [draft, effectiveIntervalMinutes, parsedFeePercent],
  );

  const isDirty = useMemo(() => {
    if (!state?.configured) return false;
    return !configsEqual(effectiveDraft, state.config);
  }, [effectiveDraft, state]);

  useEffect(() => {
    dirtyRef.current = isDirty;
  }, [isDirty]);

  const missingSyncTaskWarning =
    effectiveDraft.auto_sync_enabled &&
    !effectiveDraft.auto_import_orders &&
    !effectiveDraft.auto_sync_tracking;

  const canSave =
    !effectiveReadOnly &&
    Boolean(state?.configured) &&
    isDirty &&
    !saving &&
    !customIntervalInvalid &&
    !feePercentInvalid &&
    !missingSyncTaskWarning;

  const handleSave = async () => {
    if (!state?.configured || effectiveReadOnly) return;
    if (customIntervalInvalid) {
      setError("自定义同步间隔必须在 5 到 1440 分钟之间");
      return;
    }
    if (feePercentInvalid) {
      setError("PayPal 手续费比例必须在 0% 到 30% 之间");
      return;
    }
    if (missingSyncTaskWarning) {
      setError("启用自动定时同步时，请至少开启「自动导入已付款待发订单」或「自动回写运单号」中的一项");
      return;
    }

    setSaving(true);
    setError("");
    setNotice(null);
    try {
      const payload: UpdateTradeOrdoroAutoSyncRequest = {
        auto_sync_enabled: effectiveDraft.auto_sync_enabled,
        sync_interval_minutes: effectiveDraft.sync_interval_minutes,
        auto_import_orders: effectiveDraft.auto_import_orders,
        auto_sync_tracking: effectiveDraft.auto_sync_tracking,
        lookback_days: effectiveDraft.lookback_days,
        notify_on_sync: effectiveDraft.notify_on_sync,
        customer_mode: effectiveDraft.customer_mode,
        fee_included: effectiveDraft.fee_included,
        fee_percent: effectiveDraft.fee_percent,
      };
      if (selectedUserId && selectedUserId > 0) {
        payload.user_id = selectedUserId;
      }

      const res = await api.put<TradeOrdoroAutoSyncState>("/trade/ordoro/auto-sync", payload);
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "保存自动同步配置失败");
      }
      const next = res.data;
      setState(next);
      applyConfigToDraft(next.config);
      broadcastOrdoroAutoSyncState(next);
      if (next.can_manage_all && !userId) {
        void loadOverview();
      }
      setNotice({
        tone: "success",
        text: next.config.auto_sync_enabled
          ? `配置已保存，已开启${formatIntervalLabel(next.config.sync_interval_minutes)}自动同步${
              next.status?.next_sync_at
                ? `（下次执行：${formatCompactDateTime(next.status.next_sync_at)}）`
                : ""
            }。`
          : "配置已保存，自动定时同步已暂停。",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存自动同步配置失败");
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    if (!state) return;
    setError("");
    setNotice(null);
    applyConfigToDraft(state.config);
  };

  const handleRunNow = async () => {
    if (!state?.configured || !state.account_enabled || effectiveReadOnly || triggering || isRunning) {
      return;
    }
    setTriggering(true);
    setError("");
    setNotice(null);
    try {
      const body = selectedUserId && selectedUserId > 0 ? { user_id: selectedUserId } : {};
      const res = await api.post<TriggerTradeOrdoroAutoSyncResponse>(
        "/trade/ordoro/auto-sync/run",
        body,
      );
      const errCode = extractApiErrorCode(res);
      if (res.code === 409 || errCode === "ORDORO_SYNC_ALREADY_RUNNING") {
        setNotice({
          tone: "info",
          text: "该账号当前已有同步任务正在运行，已为您刷新最新同步进度。",
        });
        await loadState({ silent: true, preserveDraft: true });
        return;
      }
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "手动触发同步失败");
      }

      const { run, state: nextState } = res.data;
      lastObservedSyncAtRef.current = nextState.status?.last_sync_at || null;
      setState(nextState);
      if (!dirtyRef.current) {
        applyConfigToDraft(nextState.config);
      }
      broadcastOrdoroAutoSyncState(nextState);
      setHistoryRefreshToken((t) => t + 1);
      if (nextState.can_manage_all && !userId) {
        void loadOverview();
      }

      const summaryParts: string[] = [];
      if (run.imported_count > 0) summaryParts.push(`新导入 ${run.imported_count} 单`);
      if (run.tracking_synced_count > 0) summaryParts.push(`回写运单 ${run.tracking_synced_count} 单`);
      if (run.updated_count > 0 && run.updated_count !== run.tracking_synced_count) {
        summaryParts.push(`更新 ${run.updated_count} 单`);
      }
      if (run.skipped_count > 0) summaryParts.push(`跳过 ${run.skipped_count} 单`);

      const summaryText =
        summaryParts.length > 0 ? summaryParts.join("、") : `已扫描 ${run.fetched_count} 单，无新增变更`;

      if (run.status === "error") {
        setNotice({
          tone: "warning",
          text: `同步执行失败（${formatDurationMs(run.duration_ms)}）：${run.error_message || "请展开下方日志查看详情"}`,
        });
      } else if (run.status === "partial") {
        setNotice({
          tone: "warning",
          text: `同步部分完成（${formatDurationMs(run.duration_ms)}）：${summaryText}，存在 ${run.error_count} 条异常。`,
        });
      } else {
        setNotice({
          tone: "success",
          text: `同步完成（${formatDurationMs(run.duration_ms)}）：${summaryText}${
            run.imported_count + run.updated_count + run.tracking_synced_count > 0
              ? "，已自动刷新订单列表。"
              : "。"
          }`,
        });
      }

      if (
        run.status !== "error" ||
        run.imported_count > 0 ||
        run.updated_count > 0 ||
        run.tracking_synced_count > 0
      ) {
        await onSyncedRef.current?.(run);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "手动触发同步失败");
    } finally {
      if (mountedRef.current) setTriggering(false);
    }
  };

  const handleSelectAccount = (nextUserIdStr: string) => {
    const nextId = Number(nextUserIdStr);
    if (!Number.isFinite(nextId) || nextId <= 0) return;
    setSelectedUserId(nextId);
    setNotice(null);
    setError("");
    lastObservedSyncAtRef.current = null;
  };

  const extraLookbackDays = useMemo(() => {
    if (!draft.lookback_days || isPresetLookback(draft.lookback_days)) return null;
    return draft.lookback_days;
  }, [draft.lookback_days]);

  const runtime = state?.status;
  const lastSummary = runtime?.last_sync_summary;
  const hasConsecutiveError = Boolean(
    runtime && (runtime.consecutive_failures > 0 || runtime.last_sync_status === "error"),
  );
  const lastStatusMeta = runtime ? getSyncStatusMeta(runtime.last_sync_status) : null;

  const accountOptions = useMemo(() => {
    if (!overview?.accounts) return [];
    return overview.accounts.map((acc) => {
      const hasErr = acc.status.consecutive_failures > 0 || acc.status.last_sync_status === "error";
      const badge = acc.status.is_running
        ? "同步中"
        : hasErr
          ? "异常"
          : !acc.account_enabled
            ? "已停用"
            : acc.config.auto_sync_enabled
              ? formatIntervalLabel(acc.config.sync_interval_minutes)
              : "已暂停";
      return {
        value: String(acc.user_id),
        label: formatUserDisplayName(acc.username) || `用户 #${acc.user_id}`,
        description: acc.company_name || undefined,
        badge,
      };
    });
  }, [overview]);

  const bodyContent = (
    <div className="space-y-4">
      {effectiveReadOnly && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/90 px-3.5 py-2.5 text-xs text-amber-900">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
          <span>
            当前为只读代看或无编辑权限模式，仅可查看自动同步配置、运行状态与执行日志，不可修改设置或手动触发同步。
          </span>
        </div>
      )}

      {/* Admin multi-account switcher & overview */}
      {!userId && state?.can_manage_all && overview && overview.accounts.length > 0 && (
        <div className="flex flex-col gap-2.5 rounded-xl border border-slate-200/80 bg-white px-3.5 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
              <Users className="h-3.5 w-3.5 text-[#2F567E]" />
              全员 Ordoro 概览
            </span>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 tabular-nums text-[11px] text-slate-600">
              已开通 {overview.enabled_accounts}/{overview.total_accounts}
            </span>
            <span className="rounded-full bg-emerald-50 px-2 py-0.5 tabular-nums text-[11px] font-medium text-emerald-700">
              自动同步开启 {overview.auto_sync_enabled_accounts}
            </span>
            {overview.running_accounts > 0 && (
              <span className="rounded-full bg-[#2F567E]/10 px-2 py-0.5 tabular-nums text-[11px] font-medium text-[#2F567E]">
                运行中 {overview.running_accounts}
              </span>
            )}
            {overview.error_accounts > 0 && (
              <span className="rounded-full bg-rose-50 px-2 py-0.5 tabular-nums text-[11px] font-semibold text-rose-700">
                异常 {overview.error_accounts}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 sm:w-64">
            <span className="shrink-0 text-[11px] text-slate-400">切换账号</span>
            <SelectDropdown
              size="sm"
              align="right"
              value={String(selectedUserId || state.user_id || "")}
              onChange={handleSelectAccount}
              options={accountOptions}
              placeholder="选择员工 Ordoro 账号"
              ariaLabel="选择管理的 Ordoro 账号"
              className="min-w-0 flex-1"
            />
          </div>
        </div>
      )}

      {loading && !state ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-slate-200/80 bg-white py-14 text-xs text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin text-[#2F567E]" />
          正在读取 Ordoro 自动同步状态...
        </div>
      ) : error && !state ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            加载失败
          </div>
          <p className="mt-1 leading-5">{error}</p>
          <button
            type="button"
            onClick={() => void loadState({ silent: false })}
            className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 text-xs font-medium text-rose-700 hover:bg-rose-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            重试
          </button>
        </div>
      ) : state && !state.configured ? (
        <div className="rounded-xl border border-slate-200/80 bg-white p-6 text-center shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 text-slate-500">
            <KeyRound className="h-5 w-5" />
          </div>
          <h3 className="mt-3 text-sm font-semibold text-slate-900">
            当前账号尚未配置 Ordoro API 密钥
          </h3>
          <p className="mx-auto mt-1 max-w-md text-xs leading-5 text-slate-500">
            完成 Ordoro API Key 与密钥验证后，即可开启后台自动定时同步，自动导入已付款待发订单并回写 DHL / UPS / FedEx 运单号。
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {onOpenAccountSettings && !effectiveReadOnly && (
              <button
                type="button"
                onClick={() => {
                  onClose?.();
                  onOpenAccountSettings();
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white transition hover:bg-[#254566]"
              >
                <KeyRound className="h-3.5 w-3.5" />
                前往配置 Ordoro 密钥
              </button>
            )}
            {state.can_manage_all && overview && overview.accounts.length > 0 && (
              <button
                type="button"
                onClick={() => handleSelectAccount(String(overview.accounts[0].user_id))}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Users className="h-3.5 w-3.5 text-[#2F567E]" />
                查看已开通员工账号（{formatUserDisplayName(overview.accounts[0].username)}）
              </button>
            )}
          </div>
        </div>
      ) : state ? (
        <>
          {!state.account_enabled && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                该员工（{formatUserDisplayName(state.username)}）的 Ordoro 账号目前处于停用状态，自动定时任务不会调度执行。如需恢复，请在「流程与权限 → Ordoro」中重新启用账号。
              </span>
            </div>
          )}

          {/* Hero Live Status & Quick Trigger Card */}
          <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <div
              className={`h-1 w-full ${
                isRunning
                  ? "bg-[#2F567E]"
                  : hasConsecutiveError
                    ? "bg-rose-500"
                    : autoEnabled
                      ? "bg-emerald-500"
                      : "bg-slate-200"
              }`}
            />
            <div className="p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    {isRunning ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-[#2F567E]/30 bg-[#2F567E]/[0.08] px-2.5 py-0.5 text-xs font-semibold text-[#2F567E]">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        同步执行中
                      </span>
                    ) : autoEnabled ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                        <span className="relative flex h-2 w-2">
                          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                          <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                        </span>
                        自动同步已开启
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                        <PauseCircle className="h-3.5 w-3.5 text-slate-400" />
                        自动同步已暂停
                      </span>
                    )}

                    {lastStatusMeta && runtime?.last_sync_at && (
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${lastStatusMeta.badgeClass}`}
                      >
                        最近结果：{lastStatusMeta.label}
                      </span>
                    )}
                  </div>

                  <div className="text-xs text-slate-500">
                    <span className="font-semibold text-slate-800">
                      {state.company_name || "Ordoro 店铺"}
                    </span>
                    {state.username && <span> · 负责人 {formatUserDisplayName(state.username)}</span>}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {onOpenManualImport && !effectiveReadOnly && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose?.();
                        onOpenManualImport();
                      }}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                    >
                      <CloudDownload className="h-3.5 w-3.5 text-[#2F567E]" />
                      手动核对导入
                      <ExternalLink className="h-3 w-3 text-slate-400" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleRunNow()}
                    disabled={
                      effectiveReadOnly ||
                      !state.account_enabled ||
                      triggering ||
                      isRunning
                    }
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#254566] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {triggering || isRunning ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                    {triggering || isRunning ? "正在同步..." : "立即同步一次"}
                  </button>
                </div>
              </div>

              {/* 3-Metric Runtime Strip */}
              <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div className="rounded-lg border border-slate-100 bg-slate-50/75 px-3 py-2.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                    <Clock className="h-3.5 w-3.5" />
                    上次同步时间
                  </div>
                  <div
                    className="mt-1 text-sm font-semibold tabular-nums text-slate-900"
                    title={formatFullDateTime(runtime?.last_sync_at)}
                  >
                    {runtime?.last_sync_at
                      ? `${formatRelativeTime(runtime.last_sync_at, nowMs)} · ${formatCompactDateTime(runtime.last_sync_at)}`
                      : "尚未执行过同步"}
                  </div>
                  {lastSummary && runtime?.last_sync_at && (
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums text-slate-500">
                      <span className={lastSummary.imported_count > 0 ? "font-medium text-emerald-700" : ""}>
                        导入 {lastSummary.imported_count}
                      </span>
                      <span>·</span>
                      <span className={lastSummary.tracking_synced_count > 0 ? "font-medium text-[#2F567E]" : ""}>
                        运单 {lastSummary.tracking_synced_count}
                      </span>
                      <span>·</span>
                      <span>跳过 {lastSummary.skipped_count}</span>
                      {lastSummary.duration_ms > 0 && (
                        <>
                          <span>·</span>
                          <span>{formatDurationMs(lastSummary.duration_ms)}</span>
                        </>
                      )}
                    </div>
                  )}
                </div>

                <div className="rounded-lg border border-slate-100 bg-slate-50/75 px-3 py-2.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                    <CalendarClock className="h-3.5 w-3.5" />
                    下次计划同步
                  </div>
                  <div
                    className="mt-1 text-sm font-semibold tabular-nums text-slate-900"
                    title={formatFullDateTime(runtime?.next_sync_at)}
                  >
                    {isRunning
                      ? "当前任务执行中..."
                      : autoEnabled && runtime?.next_sync_at
                        ? formatCountdown(runtime.next_sync_at, nowMs)
                        : "未调度（已暂停）"}
                  </div>
                  <div className="mt-1 text-[11px] tabular-nums text-slate-500">
                    {autoEnabled && runtime?.next_sync_at
                      ? `预计 ${formatCompactDateTime(runtime.next_sync_at)}`
                      : "开启自动定时同步后按周期触发"}
                  </div>
                </div>

                <div className="rounded-lg border border-slate-100 bg-slate-50/75 px-3 py-2.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    生效策略
                  </div>
                  <div className="mt-1 text-sm font-semibold tabular-nums text-slate-900">
                    {formatIntervalLabel(state.config.sync_interval_minutes)} · 回溯 {state.config.lookback_days} 天
                  </div>
                  <div className="mt-1 truncate text-[11px] text-slate-500">
                    {[
                      state.config.auto_import_orders ? "自动导入已付单" : null,
                      state.config.auto_sync_tracking ? "回写运单" : null,
                      state.config.notify_on_sync ? "消息通知" : null,
                    ]
                      .filter(Boolean)
                      .join(" / ") || "未启用子任务"}
                  </div>
                </div>
              </div>

              {/* Live Feedback Banner */}
              {notice && (
                <div
                  className={`mt-3 flex items-start justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                    notice.tone === "success"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : notice.tone === "warning"
                        ? "border-amber-200 bg-amber-50 text-amber-800"
                        : "border-[#2F567E]/25 bg-[#2F567E]/[0.06] text-[#2F567E]"
                  }`}
                >
                  <div className="flex items-start gap-2 leading-5">
                    {notice.tone === "success" ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>{notice.text}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setNotice(null)}
                    className="shrink-0 rounded p-0.5 opacity-60 hover:opacity-100"
                    aria-label="关闭提示"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {/* Consecutive Failure Alert Banner */}
              {hasConsecutiveError && (
                <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50/90 px-3.5 py-2.5 text-xs text-rose-800">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold text-rose-900">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
                      <span>
                        {runtime && runtime.consecutive_failures > 0
                          ? `连续同步失败 ${runtime.consecutive_failures} 次`
                          : "最近一次同步发生异常"}
                      </span>
                    </div>
                    <span className="text-[11px] text-rose-600">
                      系统已启用自动退避保护，排查后可点击「立即同步一次」恢复
                    </span>
                  </div>
                  {runtime?.last_sync_error && (
                    <div className="mt-1.5 break-words rounded-lg bg-white/80 px-2.5 py-1.5 font-mono text-[11px] leading-5 text-rose-700 ring-1 ring-rose-200/70">
                      {runtime.last_sync_error}
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* Auto-Sync Settings Card */}
          <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <div className="border-b border-slate-100 px-4 py-3">
              <h3 className="text-sm font-semibold text-slate-900">自动同步规则配置</h3>
              <p className="mt-0.5 text-[11px] text-slate-400">
                所有定时任务均带分布式防重锁与超时保护，绝不重复建单或覆盖已录入的采购成本与货代运费
              </p>
            </div>

            <div className="divide-y divide-slate-100">
              {/* Switch 1: Master enable */}
              <div
                className={`flex items-center justify-between gap-4 px-4 py-3.5 transition ${
                  draft.auto_sync_enabled ? "bg-[#2F567E]/[0.03]" : ""
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">启用自动定时同步</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                        draft.auto_sync_enabled
                          ? "bg-[#2F567E]/10 text-[#2F567E]"
                          : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {draft.auto_sync_enabled ? "已开启" : "已关闭"}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    开启后，后台调度器会按下方设定的时间间隔静默拉取 Ordoro 订单并执行已勾选的同步项。
                  </p>
                </div>
                <ToggleSwitch
                  checked={draft.auto_sync_enabled}
                  disabled={effectiveReadOnly || saving}
                  onChange={(next) =>
                    setDraft((curr) => ({ ...curr, auto_sync_enabled: next }))
                  }
                  ariaLabel="启用自动定时同步"
                />
              </div>

              {/* Switch 2: Auto import paid awaiting orders */}
              <div className="flex items-start justify-between gap-4 px-4 py-3.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-medium text-slate-900">
                      自动导入已付款待发订单
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700">
                      <ShieldCheck className="h-3 w-3 shrink-0" />
                      安全防误导
                    </span>
                    <button
                      type="button"
                      onClick={() => setImportTooltipOpen((open) => !open)}
                      title="自动跳过未付款订单、自动防重、直达采购中"
                      aria-label="查看自动导入安全规则说明"
                      aria-expanded={importTooltipOpen}
                      className="inline-flex h-5 w-5 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-[#2F567E]"
                    >
                      <Info className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    自动跳过未付款订单、自动防重、直达采购中
                  </p>
                  {importTooltipOpen && (
                    <div className="mt-2 rounded-lg border border-[#2F567E]/20 bg-[#2F567E]/[0.04] px-3 py-2 text-[11px] leading-5 text-slate-700">
                      系统严格校验 Ordoro 付款状态与金额凭证：<strong>未付款 / 待支付订单一律自动跳过</strong>；已导入或已在回收站/手动取消的订单自动防重不重复创建；确认已付款的待发单会直接进入 ERP「采购中」阶段等待采购处理。
                    </div>
                  )}
                </div>
                <ToggleSwitch
                  checked={draft.auto_import_orders}
                  disabled={effectiveReadOnly || saving}
                  onChange={(next) =>
                    setDraft((curr) => ({ ...curr, auto_import_orders: next }))
                  }
                  ariaLabel="自动导入已付款待发订单"
                />
              </div>

              {/* Switch 3: Auto sync tracking */}
              <div className="flex items-start justify-between gap-4 px-4 py-3.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Truck className="h-3.5 w-3.5 shrink-0 text-[#2F567E]" />
                    <span className="text-sm font-medium text-slate-900">
                      自动回写 DHL / UPS / FedEx 运单号与已发货状态
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    自动匹配已有 ERP 订单，补齐承运商、国际运单号并同步已发货状态；严格保留您原有的货代运费与采购成本记录。
                  </p>
                </div>
                <ToggleSwitch
                  checked={draft.auto_sync_tracking}
                  disabled={effectiveReadOnly || saving}
                  onChange={(next) =>
                    setDraft((curr) => ({ ...curr, auto_sync_tracking: next }))
                  }
                  ariaLabel="自动回写 DHL/UPS/FedEx 运单号与已发货状态"
                />
              </div>

              {/* Switch 4: Notifications */}
              <div className="flex items-start justify-between gap-4 px-4 py-3.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Bell className="h-3.5 w-3.5 shrink-0 text-[#2F567E]" />
                    <span className="text-sm font-medium text-slate-900">同步结果消息通知</span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    当检测到新订单入库或运单号回写更新时，向账号负责人推送站内实时通知（无变更时不打扰）。
                  </p>
                </div>
                <ToggleSwitch
                  checked={draft.notify_on_sync}
                  disabled={effectiveReadOnly || saving}
                  onChange={(next) =>
                    setDraft((curr) => ({ ...curr, notify_on_sync: next }))
                  }
                  ariaLabel="同步结果消息通知"
                />
              </div>

              {/* Schedule Interval & Lookback Days */}
              <div className="grid grid-cols-1 gap-5 px-4 py-4 md:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-800">同步间隔周期</label>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    建议选择 15 分钟或 30 分钟，兼顾订单时效与 Ordoro API 配额
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {ORDORO_INTERVAL_PRESETS.map((preset) => {
                      const active =
                        !customIntervalMode && draft.sync_interval_minutes === preset.minutes;
                      return (
                        <button
                          key={preset.minutes}
                          type="button"
                          disabled={effectiveReadOnly || saving}
                          onClick={() => {
                            setCustomIntervalMode(false);
                            setCustomIntervalInput(String(preset.minutes));
                            setDraft((curr) => ({
                              ...curr,
                              sync_interval_minutes: preset.minutes,
                            }));
                          }}
                          className={`h-8 rounded-lg border px-2.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
                            active
                              ? "border-[#2F567E] bg-[#2F567E] text-white shadow-xs"
                              : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      disabled={effectiveReadOnly || saving}
                      onClick={() => {
                        setCustomIntervalMode(true);
                        if (!customIntervalInput) {
                          setCustomIntervalInput(String(draft.sync_interval_minutes || 45));
                        }
                      }}
                      className={`h-8 rounded-lg border px-2.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
                        customIntervalMode
                          ? "border-[#2F567E] bg-[#2F567E] text-white shadow-xs"
                          : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                      }`}
                    >
                      自定义
                    </button>
                  </div>

                  {customIntervalMode && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <div className="inline-flex items-center gap-1.5">
                        <span className="text-xs text-slate-500">每</span>
                        <input
                          type="text"
                          inputMode="numeric"
                          disabled={effectiveReadOnly || saving}
                          value={customIntervalInput}
                          onChange={(event) => {
                            const digits = event.target.value.replace(/[^\d]/g, "").slice(0, 4);
                            setCustomIntervalInput(digits);
                          }}
                          placeholder="5-1440"
                          aria-label="自定义同步间隔分钟数"
                          className={`h-8 w-24 rounded-lg border bg-white px-2.5 text-center text-xs font-medium tabular-nums outline-none transition disabled:bg-slate-50 disabled:text-slate-400 ${
                            customIntervalInvalid
                              ? "border-rose-400 ring-2 ring-rose-100"
                              : "border-slate-200 focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/12"
                          }`}
                        />
                        <span className="text-xs text-slate-500">分钟执行一次</span>
                      </div>
                      {customIntervalInvalid ? (
                        <span className="text-[11px] font-medium text-rose-600">
                          请输入 5 – 1440 分钟
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-400">
                          （{formatIntervalLabel(parsedCustomMinutes)}）
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-800">订单回溯天数</label>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    每次同步扫描最近 N 天内下单或更新运单的 Ordoro 订单
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {ORDORO_LOOKBACK_PRESETS.map((preset) => {
                      const active = draft.lookback_days === preset.days;
                      return (
                        <button
                          key={preset.days}
                          type="button"
                          disabled={effectiveReadOnly || saving}
                          onClick={() =>
                            setDraft((curr) => ({ ...curr, lookback_days: preset.days }))
                          }
                          className={`h-8 rounded-lg border px-3 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
                            active
                              ? "border-[#2F567E] bg-[#2F567E] text-white shadow-xs"
                              : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                    {extraLookbackDays !== null && (
                      <span className="inline-flex h-8 items-center rounded-lg border border-[#2F567E] bg-[#2F567E] px-3 text-xs font-medium text-white">
                        {extraLookbackDays}天
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Collapsible Advanced Defaults */}
              <div className="px-4 py-3">
                <button
                  type="button"
                  onClick={() => setAdvancedOpen((open) => !open)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 transition hover:text-slate-800"
                  aria-expanded={advancedOpen}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>高级导入默认规则（客户建档方式、PayPal 手续费拆分）</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform ${advancedOpen ? "rotate-180" : ""}`}
                  />
                </button>

                {advancedOpen && (
                  <div className="mt-3 grid grid-cols-1 gap-4 rounded-xl border border-slate-100 bg-slate-50/70 p-3.5 sm:grid-cols-2">
                    <div>
                      <div className="text-xs font-semibold text-slate-700">自动建档客户归属</div>
                      <div className="mt-2 space-y-2 text-xs text-slate-700">
                        {(
                          [
                            ["channel", "按销售渠道建客户（推荐），收货方写入订单标题"],
                            ["ship_to", "按收货公司建客户（已有客户自动匹配）"],
                          ] as Array<[OrdoroCustomerMode, string]>
                        ).map(([val, label]) => (
                          <label
                            key={val}
                            className={`flex items-start gap-2 ${
                              effectiveReadOnly ? "cursor-not-allowed opacity-60" : "cursor-pointer"
                            }`}
                          >
                            <input
                              type="radio"
                              name="ordoro-auto-sync-customer-mode"
                              checked={draft.customer_mode === val}
                              disabled={effectiveReadOnly || saving}
                              onChange={() =>
                                setDraft((curr) => ({ ...curr, customer_mode: val }))
                              }
                              className="mt-0.5 accent-[#2F567E]"
                            />
                            <span className="leading-5">{label}</span>
                          </label>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className="text-xs font-semibold text-slate-700">
                        PayPal 手续费反推默认规则
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <label
                          className={`inline-flex items-center gap-1.5 text-xs text-slate-700 ${
                            effectiveReadOnly ? "cursor-not-allowed opacity-60" : "cursor-pointer"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={draft.fee_included}
                            disabled={effectiveReadOnly || saving}
                            onChange={(event) =>
                              setDraft((curr) => ({
                                ...curr,
                                fee_included: event.target.checked,
                              }))
                            }
                            className="rounded border-slate-300 accent-[#2F567E]"
                          />
                          备注总付已含手续费
                        </label>
                        <div className="inline-flex items-center gap-1">
                          <input
                            type="text"
                            inputMode="decimal"
                            disabled={effectiveReadOnly || saving || !draft.fee_included}
                            value={feePercentInput}
                            onChange={(event) => {
                              const clean = sanitizeTypedNumber(event.target.value);
                              if (clean !== null) setFeePercentInput(clean);
                            }}
                            aria-label="PayPal 手续费百分比"
                            className={`h-7 w-16 rounded-md border bg-white px-2 text-right text-xs tabular-nums outline-none disabled:bg-slate-100 disabled:text-slate-400 ${
                              feePercentInvalid
                                ? "border-rose-400 ring-2 ring-rose-100"
                                : "border-slate-200 focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/12"
                            }`}
                          />
                          <span className="text-xs text-slate-500">%</span>
                        </div>
                      </div>
                      {feePercentInvalid ? (
                        <p className="mt-1 text-[11px] font-medium text-rose-600">
                          手续费比例需在 0% – 30% 之间
                        </p>
                      ) : (
                        <p className="mt-1 text-[11px] text-slate-400">
                          与手动导入一致，自动导入整单金额时按此比例拆分货款与手续费。
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {missingSyncTaskWarning && (
              <div className="mx-4 mb-3 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  请至少开启「自动导入已付款待发订单」或「自动回写运单号」中的一项后再保存。
                </span>
              </div>
            )}

            {error && (
              <div className="mx-4 mb-3 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* Inline Save Footer */}
            {mode === "inline" && !effectiveReadOnly && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-4 py-3">
                <div className="text-xs text-slate-500">
                  {isDirty ? (
                    <span className="inline-flex items-center gap-1.5 font-medium text-amber-700">
                      <span className="h-2 w-2 rounded-full bg-amber-500" />
                      配置已修改，点击右侧保存生效
                    </span>
                  ) : (
                    <span>当前配置与服务器一致</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {isDirty && (
                    <button
                      type="button"
                      onClick={handleReset}
                      disabled={saving}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      重置
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleSave()}
                    disabled={!canSave}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white transition hover:bg-[#254566] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {saving ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    保存配置
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Expandable Sync History Log */}
          <OrdoroAutoSyncHistory
            key={state.user_id}
            userId={state.user_id}
            initialRuns={state.recent_runs || []}
            refreshToken={historyRefreshToken}
          />
        </>
      ) : null}
    </div>
  );

  if (mode === "inline") {
    return <div className={className}>{bodyContent}</div>;
  }

  return (
    <div
      data-movable-dialog
      className="fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/45 backdrop-blur-[1px] sm:items-center sm:p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget && !saving && !triggering) {
          onClose?.();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Ordoro 自动定时同步"
        className={`flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl bg-[#F8F9FB] shadow-2xl sm:rounded-2xl sm:border sm:border-slate-200 ${className}`}
      >
        {/* Modal Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200/90 bg-white px-4 py-3 sm:px-5 sm:py-3.5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-base font-semibold text-slate-900">
                Ordoro 自动定时同步
              </h2>
              {state?.configured && (
                <span className="hidden rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 sm:inline-block">
                  {state.company_name || formatUserDisplayName(state.username)}
                </span>
              )}
              {effectiveReadOnly && (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                  <Lock className="h-3 w-3" />
                  只读
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-xs text-slate-500">
              后台自动拉取已付款待发单进采购、回写国际运单号，并保留完整同步审计日志
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadState({ silent: false, preserveDraft: true })}
              disabled={loading}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800 disabled:opacity-40"
              title="刷新状态"
              aria-label="刷新状态"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={saving || triggering}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
              aria-label="关闭"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Modal Body */}
        <div className="min-h-0 flex-1 overflow-y-auto p-3.5 sm:p-5">{bodyContent}</div>

        {/* Modal Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-200/90 bg-white px-4 py-3 sm:px-5">
          <div className="text-xs text-slate-500">
            {effectiveReadOnly ? (
              <span>只读查看模式</span>
            ) : isDirty ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-amber-700">
                <span className="h-2 w-2 rounded-full bg-amber-500" />
                有未保存的配置更改
              </span>
            ) : state?.configured ? (
              <span>配置已同步生效</span>
            ) : (
              <span />
            )}
          </div>
          <div className="flex items-center gap-2">
            {isDirty && !effectiveReadOnly && (
              <button
                type="button"
                onClick={handleReset}
                disabled={saving}
                className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                重置
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              disabled={saving || triggering}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              关闭
            </button>
            {state?.configured && !effectiveReadOnly && (
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={!canSave}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white transition hover:bg-[#254566] disabled:cursor-not-allowed disabled:opacity-40"
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                保存配置
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Convenience modal wrapper for mounting OrdoroAutoSyncPanel as a dialog in trade/page.tsx. */
export function OrdoroAutoSyncModal(
  props: Omit<OrdoroAutoSyncPanelProps, "mode"> & { onClose: () => void },
) {
  return <OrdoroAutoSyncPanel {...props} mode="modal" />;
}
