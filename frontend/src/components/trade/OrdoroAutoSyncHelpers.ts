import {
  ORDORO_INTERVAL_PRESETS,
  ORDORO_LOOKBACK_PRESETS,
  type OrdoroAutoSyncRunStatus,
  type TradeOrdoroAutoSyncState,
} from "@/types/ordoroSync";

export const ORDORO_AUTO_SYNC_UPDATED_EVENT = "yaerp:ordoro-auto-sync-updated";

export function broadcastOrdoroAutoSyncState(state: TradeOrdoroAutoSyncState) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<TradeOrdoroAutoSyncState>(ORDORO_AUTO_SYNC_UPDATED_EVENT, {
      detail: state,
    }),
  );
}

export function isPresetInterval(minutes: number): boolean {
  return ORDORO_INTERVAL_PRESETS.some((item) => item.minutes === minutes);
}

export function isPresetLookback(days: number): boolean {
  return ORDORO_LOOKBACK_PRESETS.some((item) => item.days === days);
}

export function formatIntervalLabel(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return "未设置";
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return `每 ${hours} 小时`;
  }
  if (minutes > 60) {
    const hours = Math.floor(minutes / 60);
    const rem = minutes % 60;
    return `每 ${hours} 小时 ${rem} 分钟`;
  }
  return `每 ${minutes} 分钟`;
}

export function formatDurationMs(ms?: number | null): string {
  if (ms === undefined || ms === null || !Number.isFinite(ms) || ms < 0) return "-";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
  const totalSec = Math.round(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return secs > 0 ? `${mins} 分 ${secs} 秒` : `${mins} 分钟`;
}

export function formatFullDateTime(iso?: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function formatCompactDateTime(iso?: string | null): string {
  if (!iso) return "暂无记录";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "暂无记录";
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  if (sameDay) {
    return `今天 ${hh}:${mm}`;
  }
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${month}/${day} ${hh}:${mm}`;
}

export function formatRelativeTime(iso?: string | null, nowMs = Date.now()): string {
  if (!iso) return "尚未同步";
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return "尚未同步";
  const diffSec = Math.floor((nowMs - ts) / 1000);
  if (diffSec < 15) return "刚刚";
  if (diffSec < 60) return `${diffSec} 秒前`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return `${diffDay} 天前`;
  return formatCompactDateTime(iso);
}

export function formatCountdown(iso?: string | null, nowMs = Date.now(), compact = false): string {
  if (!iso) return "";
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return "";
  const diffSec = Math.ceil((ts - nowMs) / 1000);
  if (diffSec <= 0) return compact ? "即将执行" : "即将开始";
  if (diffSec < 60) {
    return compact ? `${diffSec}s 后` : `${diffSec} 秒后`;
  }
  const totalMin = Math.floor(diffSec / 60);
  const remSec = diffSec % 60;
  if (totalMin < 60) {
    if (compact) return `${totalMin}m 后`;
    return remSec > 0 && totalMin < 10 ? `${totalMin} 分 ${remSec} 秒后` : `${totalMin} 分钟后`;
  }
  const hours = Math.floor(totalMin / 60);
  const remMin = totalMin % 60;
  if (compact) return remMin > 0 ? `${hours}h${remMin}m 后` : `${hours}h 后`;
  return remMin > 0 ? `${hours} 小时 ${remMin} 分后` : `${hours} 小时后`;
}

export function getSyncStatusMeta(status: OrdoroAutoSyncRunStatus): {
  label: string;
  badgeClass: string;
  dotClass: string;
} {
  switch (status) {
    case "running":
      return {
        label: "运行中",
        badgeClass: "border-[#2F567E]/30 bg-[#2F567E]/[0.08] text-[#2F567E]",
        dotClass: "bg-[#2F567E]",
      };
    case "success":
      return {
        label: "成功",
        badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-700",
        dotClass: "bg-emerald-500",
      };
    case "partial":
      return {
        label: "部分成功",
        badgeClass: "border-amber-200 bg-amber-50 text-amber-800",
        dotClass: "bg-amber-500",
      };
    case "error":
      return {
        label: "失败",
        badgeClass: "border-rose-200 bg-rose-50 text-rose-700",
        dotClass: "bg-rose-500",
      };
    default:
      return {
        label: "待命",
        badgeClass: "border-slate-200 bg-slate-50 text-slate-600",
        dotClass: "bg-slate-400",
      };
  }
}

export function extractApiErrorCode(response: unknown): string | undefined {
  if (!response || typeof response !== "object") return undefined;
  const candidate = response as { error_code?: unknown; data?: { error_code?: unknown } };
  if (typeof candidate.error_code === "string") return candidate.error_code;
  if (candidate.data && typeof candidate.data.error_code === "string") return candidate.data.error_code;
  return undefined;
}
