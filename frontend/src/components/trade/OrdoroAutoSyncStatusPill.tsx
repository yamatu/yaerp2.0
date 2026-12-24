"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Clock, PauseCircle, RefreshCw } from "lucide-react";
import api from "@/lib/api";
import { ACT_AS_CHANGED_EVENT } from "@/lib/auth";
import type {
  TradeOrdoroAutoSyncOverview,
  TradeOrdoroAutoSyncState,
} from "@/types/ordoroSync";
import {
  ORDORO_AUTO_SYNC_UPDATED_EVENT,
  formatCompactDateTime,
  formatCountdown,
  formatIntervalLabel,
  formatRelativeTime,
} from "./OrdoroAutoSyncHelpers";

export interface OrdoroAutoSyncStatusPillProps {
  /**
   * Whether Ordoro is known to be configured (or admin can manage Ordoro accounts).
   * When explicitly `false`, the pill stays hidden without firing extra requests.
   */
  configured?: boolean;
  /** Read-only impersonation indicator (pill stays viewable & clickable to inspect). */
  readOnly?: boolean;
  /** Opens the full OrdoroAutoSyncPanel modal or drawer. */
  onClick?: () => void;
  /** Triggered when a background sync finishes with imported/updated orders. */
  onSynced?: () => void | Promise<void>;
  /** Optional externally managed state to avoid duplicate fetches. */
  stateOverride?: TradeOrdoroAutoSyncState | null;
  /** Visual density: "toolbar" for the Trade top bar (h-8), "badge" for dropdowns/cards. */
  variant?: "toolbar" | "badge";
  className?: string;
}

export function OrdoroAutoSyncStatusPill({
  configured,
  readOnly = false,
  onClick,
  onSynced,
  stateOverride,
  variant = "toolbar",
  className = "",
}: OrdoroAutoSyncStatusPillProps) {
  const [state, setState] = useState<TradeOrdoroAutoSyncState | null>(stateOverride ?? null);
  const [overview, setOverview] = useState<TradeOrdoroAutoSyncOverview | null>(null);
  const [loaded, setLoaded] = useState(Boolean(stateOverride));
  const [nowMs, setNowMs] = useState(() => Date.now());
  const mountedRef = useRef(true);
  const onSyncedRef = useRef(onSynced);
  const lastKnownSyncAtRef = useRef<string | null>(null);
  const lastFetchAtRef = useRef(0);

  useEffect(() => {
    onSyncedRef.current = onSynced;
  }, [onSynced]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (stateOverride !== undefined) {
      setState(stateOverride);
      setLoaded(true);
    }
  }, [stateOverride]);

  const fetchStatus = useCallback(async (force = false) => {
    if (stateOverride !== undefined || configured === false) return;
    const now = Date.now();
    if (!force && now - lastFetchAtRef.current < 2500) return;
    lastFetchAtRef.current = now;
    try {
      const res = await api.get<TradeOrdoroAutoSyncState>("/trade/ordoro/auto-sync?runs_limit=1");
      if (!mountedRef.current) return;
      if (res.code === 0 && res.data) {
        const next = res.data;
        const prevSyncAt = lastKnownSyncAtRef.current;
        const nextSyncAt = next.status?.last_sync_at || null;
        if (prevSyncAt && nextSyncAt && nextSyncAt !== prevSyncAt) {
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
        lastKnownSyncAtRef.current = nextSyncAt;
        setState(next);

        if (!next.configured && next.can_manage_all) {
          const ov = await api.get<TradeOrdoroAutoSyncOverview>("/trade/ordoro/auto-sync/overview");
          if (mountedRef.current && ov.code === 0 && ov.data) {
            setOverview(ov.data);
          }
        } else {
          setOverview(null);
        }
      }
    } catch {
      // Quietly degrade on transient network failures so the toolbar never breaks.
    } finally {
      if (mountedRef.current) setLoaded(true);
    }
  }, [configured, stateOverride]);

  useEffect(() => {
    if (configured === false || stateOverride !== undefined) return;
    void fetchStatus(true);
  }, [configured, stateOverride, fetchStatus]);

  // Listen to immediate state broadcasts from OrdoroAutoSyncPanel & identity switches.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleUpdated = (event: Event) => {
      const detail = (event as CustomEvent<TradeOrdoroAutoSyncState>).detail;
      if (!detail || !mountedRef.current) return;
      setState((current) => {
        // Update directly if matching user or no current state yet.
        if (!current || current.user_id === detail.user_id) {
          lastKnownSyncAtRef.current = detail.status?.last_sync_at || null;
          return detail;
        }
        return current;
      });
      if (!state?.configured && state?.can_manage_all) {
        void fetchStatus(true);
      }
    };
    const handleActAsChanged = () => {
      lastKnownSyncAtRef.current = null;
      void fetchStatus(true);
    };
    window.addEventListener(ORDORO_AUTO_SYNC_UPDATED_EVENT, handleUpdated);
    window.addEventListener(ACT_AS_CHANGED_EVENT, handleActAsChanged);
    return () => {
      window.removeEventListener(ORDORO_AUTO_SYNC_UPDATED_EVENT, handleUpdated);
      window.removeEventListener(ACT_AS_CHANGED_EVENT, handleActAsChanged);
    };
  }, [fetchStatus, state?.can_manage_all, state?.configured]);

  // Calm adaptive polling: fast (4s) only while actively running, else 60s when visible.
  const isRunning = Boolean(state?.status?.is_running || (overview && overview.running_accounts > 0));
  const isAutoEnabled = Boolean(
    (state?.configured && state.account_enabled && state.config?.auto_sync_enabled) ||
      (overview && overview.auto_sync_enabled_accounts > 0),
  );

  useEffect(() => {
    if (configured === false || stateOverride !== undefined) return;
    const intervalMs = isRunning ? 4000 : isAutoEnabled ? 60_000 : 120_000;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void fetchStatus();
      }
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [configured, fetchStatus, isAutoEnabled, isRunning, stateOverride]);

  // Live countdown ticker only when scheduled next_sync_at is active.
  const hasFutureNextSync = Boolean(
    state?.configured &&
      state.account_enabled &&
      state.config?.auto_sync_enabled &&
      !state.status?.is_running &&
      state.status?.next_sync_at,
  );
  useEffect(() => {
    if (!hasFutureNextSync) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [hasFutureNextSync, state?.status?.next_sync_at]);

  if (configured === false) return null;

  // Hide cleanly if loaded and user neither has Ordoro configured nor has managed Ordoro accounts.
  if (loaded && state && !state.configured) {
    if (!state.can_manage_all || !overview || overview.total_accounts === 0) {
      return null;
    }
  }

  // While initially loading without knowing if configured, don't flash a stub when configured is unknown.
  if (!loaded && configured === undefined) return null;

  // Admin overview mode (admin self has no Ordoro key, but employees do).
  if (state && !state.configured && overview && overview.total_accounts > 0) {
    const hasErr = overview.error_accounts > 0;
    const hasRun = overview.running_accounts > 0;
    const activeCount = overview.auto_sync_enabled_accounts;
    const pillTone = hasRun
      ? "border-[#2F567E]/30 bg-[#2F567E]/[0.07] text-[#2F567E] hover:bg-[#2F567E]/12"
      : hasErr
        ? "border-rose-200 bg-rose-50/90 text-rose-700 hover:bg-rose-100/80"
        : activeCount > 0
          ? "border-emerald-200/90 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-50"
          : "border-slate-200/90 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50";

    const tooltip = [
      `Ordoro 自动同步总览（${overview.auto_sync_enabled_accounts}/${overview.total_accounts} 个账号已开启）`,
      hasRun ? `运行中：${overview.running_accounts} 个` : "",
      hasErr ? `存在异常：${overview.error_accounts} 个` : "",
      readOnly ? "只读代看模式（仅查看）" : "点击管理各账号自动同步设置",
    ]
      .filter(Boolean)
      .join(" · ");

    return (
      <button
        type="button"
        onClick={onClick}
        title={tooltip}
        aria-label={tooltip}
        className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border font-medium transition ${
          variant === "badge" ? "h-6 px-2 text-[11px]" : "h-8 px-2 text-xs sm:px-2.5"
        } ${pillTone} ${className}`}
      >
        {hasRun ? (
          <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" />
        ) : hasErr ? (
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-600" />
        ) : (
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${
              activeCount > 0 ? "bg-emerald-500" : "bg-slate-400"
            }`}
          />
        )}
        <span className="sm:hidden">自动同步</span>
        <span className="hidden sm:inline">Ordoro 同步</span>
        <span className="hidden tabular-nums opacity-80 xl:inline">
          {hasErr
            ? `· ${overview.error_accounts} 异常`
            : `· ${activeCount}/${overview.total_accounts}`}
        </span>
      </button>
    );
  }

  const runtime = state?.status;
  const config = state?.config;
  const running = Boolean(runtime?.is_running);
  const hasError = Boolean(
    runtime && (runtime.consecutive_failures > 0 || runtime.last_sync_status === "error"),
  );
  const enabled = Boolean(state?.account_enabled && config?.auto_sync_enabled);
  const countdown =
    enabled && !running && runtime?.next_sync_at
      ? formatCountdown(runtime.next_sync_at, nowMs, true)
      : "";

  const pillClass = running
    ? "border-[#2F567E]/30 bg-[#2F567E]/[0.08] text-[#2F567E] hover:bg-[#2F567E]/12"
    : hasError
      ? "border-rose-200 bg-rose-50/90 text-rose-700 hover:bg-rose-100/80"
      : enabled
        ? "border-emerald-200/90 bg-emerald-50/65 text-emerald-800 hover:bg-emerald-50"
        : "border-slate-200/90 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50";

  const tooltipLines = [
    state?.company_name ? `Ordoro 自动同步 · ${state.company_name}` : "Ordoro 自动定时同步",
    running
      ? "状态：正在同步订单与运单..."
      : !state
        ? "状态：加载中"
        : !state.account_enabled
          ? "状态：账号已停用"
          : enabled
            ? `状态：已开启（${formatIntervalLabel(config?.sync_interval_minutes || 15)}）`
            : "状态：已暂停",
    runtime?.last_sync_at
      ? `上次同步：${formatRelativeTime(runtime.last_sync_at, nowMs)}（${formatCompactDateTime(runtime.last_sync_at)}）`
      : "上次同步：暂无记录",
    enabled && !running && runtime?.next_sync_at
      ? `下次计划：${formatCompactDateTime(runtime.next_sync_at)}（${formatCountdown(runtime.next_sync_at, nowMs)}）`
      : "",
    hasError && runtime?.last_sync_error ? `异常信息：${runtime.last_sync_error}` : "",
    readOnly ? "当前为只读模式，点击仅查看状态与日志" : "点击配置自动定时同步或立即同步",
  ].filter(Boolean);

  if (variant === "badge") {
    return (
      <span
        title={tooltipLines.join("\n")}
        className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium ${pillClass} ${className}`}
      >
        {running ? (
          <RefreshCw className="h-3 w-3 shrink-0 animate-spin" />
        ) : hasError ? (
          <AlertTriangle className="h-3 w-3 shrink-0" />
        ) : enabled ? (
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
        ) : (
          <PauseCircle className="h-3 w-3 shrink-0 text-slate-400" />
        )}
        <span>
          {running
            ? "同步中"
            : hasError
              ? `异常${runtime && runtime.consecutive_failures > 1 ? ` ×${runtime.consecutive_failures}` : ""}`
              : enabled
                ? formatIntervalLabel(config?.sync_interval_minutes || 15)
                : "已暂停"}
        </span>
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      title={tooltipLines.join("\n")}
      aria-label={tooltipLines[0]}
      className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2 text-xs font-medium leading-none transition sm:px-2.5 ${pillClass} ${className}`}
    >
      {running ? (
        <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin text-[#2F567E]" />
      ) : hasError ? (
        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-600" />
      ) : enabled ? (
        <span className="relative flex h-2 w-2 shrink-0">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
        </span>
      ) : (
        <Clock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
      )}
      <span className="sm:hidden">
        {running ? "同步中" : hasError ? "同步异常" : "自动同步"}
      </span>
      <span className="hidden sm:inline">
        {running
          ? "Ordoro 同步中"
          : hasError
            ? "Ordoro 同步异常"
            : "Ordoro 自动同步"}
      </span>
      <span className="hidden tabular-nums text-[11px] opacity-80 xl:inline">
        {running
          ? ""
          : hasError && runtime && runtime.consecutive_failures > 0
            ? `· 失败 ${runtime.consecutive_failures} 次`
            : enabled
              ? countdown
                ? `· ${countdown}`
                : `· ${formatIntervalLabel(config?.sync_interval_minutes || 15)}`
              : "· 已暂停"}
      </span>
    </button>
  );
}
