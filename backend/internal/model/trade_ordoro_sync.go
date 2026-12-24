package model

import "time"

const (
	OrdoroSyncStatusIdle    = "idle"
	OrdoroSyncStatusRunning = "running"
	OrdoroSyncStatusSuccess = "success"
	OrdoroSyncStatusPartial = "partial"
	OrdoroSyncStatusError   = "error"

	OrdoroSyncTriggerScheduled = "scheduled"
	OrdoroSyncTriggerManual    = "manual"

	OrdoroSyncMinIntervalMinutes     = 5
	OrdoroSyncMaxIntervalMinutes     = 1440
	OrdoroSyncDefaultIntervalMinutes = 15

	OrdoroSyncMinLookbackDays     = 1
	OrdoroSyncMaxLookbackDays     = 365
	OrdoroSyncDefaultLookbackDays = 14

	OrdoroSyncDefaultFeePercent = 5.0
	OrdoroSyncMaxFeePercent     = 30.0
)

// TradeOrdoroSyncSummary captures lightweight numeric stats stored in
// trade_ordoro_accounts.last_sync_summary JSONB.
type TradeOrdoroSyncSummary struct {
	FetchedCount        int   `json:"fetched_count"`
	ImportedCount       int   `json:"imported_count"`
	UpdatedCount        int   `json:"updated_count"`
	TrackingSyncedCount int   `json:"tracking_synced_count"`
	SkippedCount        int   `json:"skipped_count"`
	ErrorCount          int   `json:"error_count"`
	DurationMS          int64 `json:"duration_ms"`
}

// TradeOrdoroAutoSyncConfig holds per-account scheduled sync settings.
type TradeOrdoroAutoSyncConfig struct {
	AutoSyncEnabled     bool    `json:"auto_sync_enabled"`
	SyncIntervalMinutes int     `json:"sync_interval_minutes"`
	AutoImportOrders    bool    `json:"auto_import_orders"`
	AutoSyncTracking    bool    `json:"auto_sync_tracking"`
	LookbackDays        int     `json:"lookback_days"`
	NotifyOnSync        bool    `json:"notify_on_sync"`
	CustomerMode        string  `json:"customer_mode"`
	FeeIncluded         bool    `json:"fee_included"`
	FeePercent          float64 `json:"fee_percent"`
}

// DefaultTradeOrdoroAutoSyncConfig returns safe opt-in defaults.
func DefaultTradeOrdoroAutoSyncConfig() TradeOrdoroAutoSyncConfig {
	return TradeOrdoroAutoSyncConfig{
		AutoSyncEnabled:     false,
		SyncIntervalMinutes: OrdoroSyncDefaultIntervalMinutes,
		AutoImportOrders:    true,
		AutoSyncTracking:    true,
		LookbackDays:        OrdoroSyncDefaultLookbackDays,
		NotifyOnSync:        true,
		CustomerMode:        TradeOrdoroCustomerChannel,
		FeeIncluded:         true,
		FeePercent:          OrdoroSyncDefaultFeePercent,
	}
}

// TradeOrdoroAutoSyncStatus holds live runtime status for an Ordoro account.
type TradeOrdoroAutoSyncStatus struct {
	LastSyncAt          *time.Time             `json:"last_sync_at,omitempty"`
	LastSyncStatus      string                 `json:"last_sync_status"`
	LastSyncError       string                 `json:"last_sync_error"`
	LastSyncSummary     TradeOrdoroSyncSummary `json:"last_sync_summary"`
	NextSyncAt          *time.Time             `json:"next_sync_at,omitempty"`
	ConsecutiveFailures int                    `json:"consecutive_failures"`
	IsRunning           bool                   `json:"is_running"`
}

// TradeOrdoroAccountAutoSync represents one row from trade_ordoro_accounts
// joined with users; credentials are intentionally omitted and never returned.
type TradeOrdoroAccountAutoSync struct {
	UserID         int64                     `json:"user_id"`
	Username       string                    `json:"username"`
	CompanyName    string                    `json:"company_name"`
	AccountEnabled bool                      `json:"account_enabled"`
	Config         TradeOrdoroAutoSyncConfig `json:"config"`
	Status         TradeOrdoroAutoSyncStatus `json:"status"`
}

// TradeOrdoroSyncRunItem captures a single order outcome recorded in run details.
type TradeOrdoroSyncRunItem struct {
	OrderNumber    string  `json:"order_number"`
	OrderID        int64   `json:"order_id,omitempty"`
	OrderNo        string  `json:"order_no,omitempty"`
	Action         string  `json:"action"` // import, sync_tracking, upgrade, skip, error
	Status         string  `json:"status"` // imported, synced, updated, skipped, failed
	Stage          string  `json:"stage,omitempty"`
	Carrier        string  `json:"carrier,omitempty"`
	TrackingNumber string  `json:"tracking_number,omitempty"`
	GrossAmount    float64 `json:"gross_amount,omitempty"`
	Message        string  `json:"message,omitempty"`
}

// TradeOrdoroSyncRunDetails is serialized into trade_ordoro_sync_runs.details JSONB.
type TradeOrdoroSyncRunDetails struct {
	Warnings []string                 `json:"warnings,omitempty"`
	Items    []TradeOrdoroSyncRunItem `json:"items,omitempty"`
}

// TradeOrdoroSyncRun records a single scheduled or manual Ordoro sync execution.
type TradeOrdoroSyncRun struct {
	ID                  int64                     `json:"id"`
	AccountUserID       int64                     `json:"account_user_id"`
	TriggeredBy         *int64                    `json:"triggered_by,omitempty"`
	TriggeredByName     string                    `json:"triggered_by_name,omitempty"`
	TriggerType         string                    `json:"trigger_type"`
	Status              string                    `json:"status"`
	StartedAt           time.Time                 `json:"started_at"`
	FinishedAt          *time.Time                `json:"finished_at,omitempty"`
	DurationMS          int64                     `json:"duration_ms"`
	FetchedCount        int                       `json:"fetched_count"`
	ImportedCount       int                       `json:"imported_count"`
	UpdatedCount        int                       `json:"updated_count"`
	TrackingSyncedCount int                       `json:"tracking_synced_count"`
	SkippedCount        int                       `json:"skipped_count"`
	ErrorCount          int                       `json:"error_count"`
	ErrorMessage        string                    `json:"error_message"`
	Details             TradeOrdoroSyncRunDetails `json:"details"`
}

// TradeOrdoroAutoSyncState is returned by GET/PUT /api/trade/ordoro/auto-sync.
type TradeOrdoroAutoSyncState struct {
	Configured     bool                      `json:"configured"`
	AccountEnabled bool                      `json:"account_enabled"`
	UserID         int64                     `json:"user_id"`
	Username       string                    `json:"username"`
	CompanyName    string                    `json:"company_name"`
	CanEdit        bool                      `json:"can_edit"`
	CanManageAll   bool                      `json:"can_manage_all"`
	Config         TradeOrdoroAutoSyncConfig `json:"config"`
	Status         TradeOrdoroAutoSyncStatus `json:"status"`
	RecentRuns     []TradeOrdoroSyncRun      `json:"recent_runs"`
}

// UpdateTradeOrdoroAutoSyncRequest updates an account's auto-sync config.
// Pointer fields allow both partial and full updates cleanly.
type UpdateTradeOrdoroAutoSyncRequest struct {
	UserID              int64    `json:"user_id,omitempty"`
	AutoSyncEnabled     *bool    `json:"auto_sync_enabled,omitempty"`
	SyncIntervalMinutes *int     `json:"sync_interval_minutes,omitempty"`
	AutoImportOrders    *bool    `json:"auto_import_orders,omitempty"`
	AutoSyncTracking    *bool    `json:"auto_sync_tracking,omitempty"`
	LookbackDays        *int     `json:"lookback_days,omitempty"`
	NotifyOnSync        *bool    `json:"notify_on_sync,omitempty"`
	CustomerMode        *string  `json:"customer_mode,omitempty"`
	FeeIncluded         *bool    `json:"fee_included,omitempty"`
	FeePercent          *float64 `json:"fee_percent,omitempty"`
}

// TriggerTradeOrdoroAutoSyncRequest optionally specifies target user_id for admins.
type TriggerTradeOrdoroAutoSyncRequest struct {
	UserID int64 `json:"user_id,omitempty"`
}

// TradeOrdoroAutoSyncRunResponse is returned by POST /api/trade/ordoro/auto-sync/run.
type TradeOrdoroAutoSyncRunResponse struct {
	Run   *TradeOrdoroSyncRun       `json:"run"`
	State *TradeOrdoroAutoSyncState `json:"state"`
}

// TradeOrdoroAutoSyncOverview summarizes all Ordoro accounts for admin/boss visibility.
type TradeOrdoroAutoSyncOverview struct {
	TotalAccounts           int                          `json:"total_accounts"`
	EnabledAccounts         int                          `json:"enabled_accounts"`
	AutoSyncEnabledAccounts int                          `json:"auto_sync_enabled_accounts"`
	RunningAccounts         int                          `json:"running_accounts"`
	ErrorAccounts           int                          `json:"error_accounts"`
	Accounts                []TradeOrdoroAccountAutoSync `json:"accounts"`
}

// TradeOrdoroSyncRunFilter filters paginated run history queries.
type TradeOrdoroSyncRunFilter struct {
	AccountUserID int64
	Status        string
	TriggerType   string
	Page          int
	Size          int
}
