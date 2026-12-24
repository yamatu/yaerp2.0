export type OrdoroAutoSyncRunStatus = "idle" | "running" | "success" | "partial" | "error";

export type OrdoroSyncRunOutcome = "running" | "success" | "partial" | "error";

export type OrdoroSyncTriggerType = "scheduled" | "manual";

export type OrdoroCustomerMode = "channel" | "ship_to";

export interface TradeOrdoroAutoSyncConfig {
  auto_sync_enabled: boolean;
  sync_interval_minutes: number;
  auto_import_orders: boolean;
  auto_sync_tracking: boolean;
  lookback_days: number;
  notify_on_sync: boolean;
  customer_mode: OrdoroCustomerMode;
  fee_included: boolean;
  fee_percent: number;
}

export interface TradeOrdoroSyncSummary {
  fetched_count: number;
  imported_count: number;
  updated_count: number;
  tracking_synced_count: number;
  skipped_count: number;
  error_count: number;
  duration_ms: number;
}

export interface TradeOrdoroAutoSyncRuntimeStatus {
  last_sync_at?: string | null;
  last_sync_status: OrdoroAutoSyncRunStatus;
  last_sync_error: string;
  last_sync_summary?: TradeOrdoroSyncSummary | null;
  next_sync_at?: string | null;
  consecutive_failures: number;
  is_running: boolean;
}

export interface TradeOrdoroSyncRunItem {
  order_number: string;
  order_id?: number;
  order_no?: string;
  action: string;
  status: string;
  stage?: string;
  carrier?: string;
  tracking_number?: string;
  gross_amount?: number;
  message?: string;
}

export interface TradeOrdoroSyncRunDetails {
  warnings?: string[];
  items?: TradeOrdoroSyncRunItem[];
}

export interface TradeOrdoroSyncRun {
  id: number;
  account_user_id: number;
  triggered_by?: number | null;
  triggered_by_name?: string;
  trigger_type: OrdoroSyncTriggerType;
  status: OrdoroSyncRunOutcome;
  started_at: string;
  finished_at?: string | null;
  duration_ms: number;
  fetched_count: number;
  imported_count: number;
  updated_count: number;
  tracking_synced_count: number;
  skipped_count: number;
  error_count: number;
  error_message?: string;
  details?: TradeOrdoroSyncRunDetails | null;
}

export interface TradeOrdoroAutoSyncState {
  configured: boolean;
  account_enabled: boolean;
  user_id: number;
  username: string;
  company_name: string;
  can_edit: boolean;
  can_manage_all: boolean;
  config: TradeOrdoroAutoSyncConfig;
  status: TradeOrdoroAutoSyncRuntimeStatus;
  recent_runs: TradeOrdoroSyncRun[];
}

export interface UpdateTradeOrdoroAutoSyncRequest {
  user_id?: number;
  auto_sync_enabled?: boolean;
  sync_interval_minutes?: number;
  auto_import_orders?: boolean;
  auto_sync_tracking?: boolean;
  lookback_days?: number;
  notify_on_sync?: boolean;
  customer_mode?: OrdoroCustomerMode;
  fee_included?: boolean;
  fee_percent?: number;
}

export interface TriggerTradeOrdoroAutoSyncResponse {
  run: TradeOrdoroSyncRun;
  state: TradeOrdoroAutoSyncState;
}

export interface TradeOrdoroSyncRunsPage {
  list: TradeOrdoroSyncRun[];
  total: number;
  page: number;
  size: number;
}

export interface TradeOrdoroAutoSyncOverviewAccount {
  user_id: number;
  username: string;
  company_name: string;
  account_enabled: boolean;
  config: TradeOrdoroAutoSyncConfig;
  status: TradeOrdoroAutoSyncRuntimeStatus;
}

export interface TradeOrdoroAutoSyncOverview {
  total_accounts: number;
  enabled_accounts: number;
  auto_sync_enabled_accounts: number;
  running_accounts: number;
  error_accounts: number;
  accounts: TradeOrdoroAutoSyncOverviewAccount[];
}

export const ORDORO_INTERVAL_PRESETS = [
  { minutes: 5, label: "5分钟" },
  { minutes: 10, label: "10分钟" },
  { minutes: 15, label: "15分钟" },
  { minutes: 30, label: "30分钟" },
  { minutes: 60, label: "1小时" },
  { minutes: 120, label: "2小时" },
] as const;

export const ORDORO_LOOKBACK_PRESETS = [
  { days: 7, label: "7天" },
  { days: 14, label: "14天" },
  { days: 30, label: "30天" },
  { days: 60, label: "60天" },
] as const;

export const DEFAULT_ORDORO_AUTO_SYNC_CONFIG: TradeOrdoroAutoSyncConfig = {
  auto_sync_enabled: false,
  sync_interval_minutes: 15,
  auto_import_orders: true,
  auto_sync_tracking: true,
  lookback_days: 14,
  notify_on_sync: true,
  customer_mode: "channel",
  fee_included: true,
  fee_percent: 5,
};
