package repo

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/lib/pq"

	"yaerp/internal/model"
)

const tradeOrdoroAutoSyncAccountSelect = `
	SELECT a.user_id, COALESCE(u.username, ''), a.company_name, a.enabled,
	       a.auto_sync_enabled, a.sync_interval_minutes, a.auto_import_orders,
	       a.auto_sync_tracking, a.lookback_days, a.notify_on_sync,
	       a.customer_mode, a.fee_included, a.fee_percent,
	       a.last_sync_at, a.last_sync_status, a.last_sync_error,
	       COALESCE(a.last_sync_summary, '{}'::jsonb), a.next_sync_at, a.consecutive_failures
	FROM trade_ordoro_accounts a
	LEFT JOIN users u ON u.id = a.user_id
`

func scanOrdoroAutoSyncAccount(row interface{ Scan(...any) error }) (*model.TradeOrdoroAccountAutoSync, error) {
	item := &model.TradeOrdoroAccountAutoSync{}
	var lastSyncAt, nextSyncAt sql.NullTime
	var summaryRaw []byte
	if err := row.Scan(
		&item.UserID, &item.Username, &item.CompanyName, &item.AccountEnabled,
		&item.Config.AutoSyncEnabled, &item.Config.SyncIntervalMinutes, &item.Config.AutoImportOrders,
		&item.Config.AutoSyncTracking, &item.Config.LookbackDays, &item.Config.NotifyOnSync,
		&item.Config.CustomerMode, &item.Config.FeeIncluded, &item.Config.FeePercent,
		&lastSyncAt, &item.Status.LastSyncStatus, &item.Status.LastSyncError,
		&summaryRaw, &nextSyncAt, &item.Status.ConsecutiveFailures,
	); err != nil {
		return nil, err
	}
	if lastSyncAt.Valid {
		t := lastSyncAt.Time
		item.Status.LastSyncAt = &t
	}
	if nextSyncAt.Valid {
		t := nextSyncAt.Time
		item.Status.NextSyncAt = &t
	}
	if len(summaryRaw) > 0 {
		_ = json.Unmarshal(summaryRaw, &item.Status.LastSyncSummary)
	}
	if strings.TrimSpace(item.Config.CustomerMode) == "" {
		item.Config.CustomerMode = model.TradeOrdoroCustomerChannel
	}
	if strings.TrimSpace(item.Status.LastSyncStatus) == "" {
		item.Status.LastSyncStatus = model.OrdoroSyncStatusIdle
	}
	item.Status.IsRunning = item.Status.LastSyncStatus == model.OrdoroSyncStatusRunning
	return item, nil
}

// GetOrdoroAutoSyncAccount returns sql.ErrNoRows if the user has no Ordoro account.
func (r *TradeRepo) GetOrdoroAutoSyncAccount(userID int64) (*model.TradeOrdoroAccountAutoSync, error) {
	return scanOrdoroAutoSyncAccount(r.db.QueryRow(
		tradeOrdoroAutoSyncAccountSelect+` WHERE a.user_id = $1`, userID,
	))
}

// ListOrdoroAutoSyncAccounts lists all Ordoro accounts with their auto-sync config/status.
func (r *TradeRepo) ListOrdoroAutoSyncAccounts() ([]model.TradeOrdoroAccountAutoSync, error) {
	rows, err := r.db.Query(tradeOrdoroAutoSyncAccountSelect + ` ORDER BY a.user_id ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]model.TradeOrdoroAccountAutoSync, 0)
	for rows.Next() {
		item, err := scanOrdoroAutoSyncAccount(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, *item)
	}
	return items, rows.Err()
}

// ListDueOrdoroAutoSyncAccounts finds enabled accounts whose scheduled auto-sync is due.
func (r *TradeRepo) ListDueOrdoroAutoSyncAccounts(now time.Time, limit int) ([]model.TradeOrdoroAccountAutoSync, error) {
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	staleBefore := now.Add(-10 * time.Minute)
	rows, err := r.db.Query(
		tradeOrdoroAutoSyncAccountSelect+`
		WHERE a.enabled = TRUE
		  AND a.auto_sync_enabled = TRUE
		  AND (a.last_sync_status <> 'running' OR a.updated_at <= $2)
		  AND (a.next_sync_at IS NULL OR a.next_sync_at <= $1)
		ORDER BY COALESCE(a.next_sync_at, TO_TIMESTAMP(0)) ASC, a.user_id ASC
		LIMIT $3`,
		now, staleBefore, limit,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]model.TradeOrdoroAccountAutoSync, 0)
	for rows.Next() {
		item, err := scanOrdoroAutoSyncAccount(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, *item)
	}
	return items, rows.Err()
}

// UpdateOrdoroAutoSyncConfig persists updated auto-sync preferences and next_sync_at.
func (r *TradeRepo) UpdateOrdoroAutoSyncConfig(
	userID int64,
	cfg model.TradeOrdoroAutoSyncConfig,
	nextSyncAt *time.Time,
	resetFailures bool,
	actorID int64,
) error {
	var actor any
	if actorID > 0 {
		actor = actorID
	}
	result, err := r.db.Exec(
		`UPDATE trade_ordoro_accounts
		 SET auto_sync_enabled     = $2,
		     sync_interval_minutes = $3,
		     auto_import_orders    = $4,
		     auto_sync_tracking    = $5,
		     lookback_days         = $6,
		     notify_on_sync        = $7,
		     customer_mode         = $8,
		     fee_included          = $9,
		     fee_percent           = $10,
		     next_sync_at          = $11,
		     consecutive_failures  = CASE WHEN $12 THEN 0 ELSE consecutive_failures END,
		     last_sync_error       = CASE WHEN $12 THEN '' ELSE last_sync_error END,
		     updated_by            = COALESCE($13, updated_by),
		     updated_at            = NOW()
		 WHERE user_id = $1`,
		userID,
		cfg.AutoSyncEnabled,
		cfg.SyncIntervalMinutes,
		cfg.AutoImportOrders,
		cfg.AutoSyncTracking,
		cfg.LookbackDays,
		cfg.NotifyOnSync,
		cfg.CustomerMode,
		cfg.FeeIncluded,
		cfg.FeePercent,
		nextSyncAt,
		resetFailures,
		actor,
	)
	if err != nil {
		return err
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// MarkOrdoroSyncRunning sets an account's live status to running.
func (r *TradeRepo) MarkOrdoroSyncRunning(userID int64) error {
	_, err := r.db.Exec(
		`UPDATE trade_ordoro_accounts
		 SET last_sync_status = 'running',
		     updated_at = NOW()
		 WHERE user_id = $1`,
		userID,
	)
	return err
}

// UpdateOrdoroSyncResult records the outcome of a finished sync run on the account.
func (r *TradeRepo) UpdateOrdoroSyncResult(
	userID int64,
	finishedAt time.Time,
	status string,
	errMsg string,
	summary model.TradeOrdoroSyncSummary,
	nextSyncAt *time.Time,
	consecutiveFailures int,
) error {
	summaryJSON, err := json.Marshal(summary)
	if err != nil {
		summaryJSON = []byte(`{}`)
	}
	_, err = r.db.Exec(
		`UPDATE trade_ordoro_accounts
		 SET last_sync_at         = $2,
		     last_sync_status     = $3,
		     last_sync_error      = $4,
		     last_sync_summary    = $5::jsonb,
		     next_sync_at         = $6,
		     consecutive_failures = $7,
		     updated_at           = NOW()
		 WHERE user_id = $1`,
		userID, finishedAt, status, errMsg, string(summaryJSON), nextSyncAt, consecutiveFailures,
	)
	return err
}

// RecoverStaleOrdoroSyncStates resets accounts and runs stuck in 'running' after a crash/restart.
func (r *TradeRepo) RecoverStaleOrdoroSyncStates(staleBefore time.Time) (int64, error) {
	tx, err := r.db.Begin()
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback() }()

	resRuns, err := tx.Exec(
		`UPDATE trade_ordoro_sync_runs
		 SET status = 'error',
		     finished_at = NOW(),
		     duration_ms = GREATEST(0, (EXTRACT(EPOCH FROM (NOW() - started_at)) * 1000)::bigint),
		     error_message = CASE WHEN error_message = '' THEN '服务重启导致上次同步中断' ELSE error_message END
		 WHERE status = 'running' AND started_at <= $1`,
		staleBefore,
	)
	if err != nil {
		return 0, err
	}
	affectedRuns, _ := resRuns.RowsAffected()

	resAccts, err := tx.Exec(
		`UPDATE trade_ordoro_accounts
		 SET last_sync_status = 'error',
		     last_sync_error = CASE WHEN last_sync_error = '' THEN '服务重启导致上次同步中断' ELSE last_sync_error END,
		     next_sync_at = CASE WHEN auto_sync_enabled THEN LEAST(COALESCE(next_sync_at, NOW()), NOW() + INTERVAL '1 minute') ELSE NULL END,
		     updated_at = NOW()
		 WHERE last_sync_status = 'running' AND updated_at <= $1`,
		staleBefore,
	)
	if err != nil {
		return 0, err
	}
	affectedAccts, _ := resAccts.RowsAffected()

	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return affectedRuns + affectedAccts, nil
}

// CreateOrdoroSyncRun inserts a newly started run record and sets run.ID.
func (r *TradeRepo) CreateOrdoroSyncRun(run *model.TradeOrdoroSyncRun) error {
	detailsJSON, err := json.Marshal(run.Details)
	if err != nil {
		detailsJSON = []byte(`{}`)
	}
	var triggeredBy any
	if run.TriggeredBy != nil && *run.TriggeredBy > 0 {
		triggeredBy = *run.TriggeredBy
	}
	return r.db.QueryRow(
		`INSERT INTO trade_ordoro_sync_runs (
			account_user_id, triggered_by, trigger_type, status, started_at, details
		 ) VALUES ($1, $2, $3, $4, $5, $6::jsonb)
		 RETURNING id`,
		run.AccountUserID, triggeredBy, run.TriggerType, run.Status, run.StartedAt, string(detailsJSON),
	).Scan(&run.ID)
}

// FinishOrdoroSyncRun updates a run record upon completion.
func (r *TradeRepo) FinishOrdoroSyncRun(run *model.TradeOrdoroSyncRun) error {
	detailsJSON, err := json.Marshal(run.Details)
	if err != nil {
		detailsJSON = []byte(`{}`)
	}
	_, err = r.db.Exec(
		`UPDATE trade_ordoro_sync_runs
		 SET status                = $2,
		     finished_at           = $3,
		     duration_ms           = $4,
		     fetched_count         = $5,
		     imported_count        = $6,
		     updated_count         = $7,
		     tracking_synced_count = $8,
		     skipped_count         = $9,
		     error_count           = $10,
		     error_message         = $11,
		     details               = $12::jsonb
		 WHERE id = $1`,
		run.ID,
		run.Status,
		run.FinishedAt,
		run.DurationMS,
		run.FetchedCount,
		run.ImportedCount,
		run.UpdatedCount,
		run.TrackingSyncedCount,
		run.SkippedCount,
		run.ErrorCount,
		run.ErrorMessage,
		string(detailsJSON),
	)
	return err
}

// ListOrdoroSyncRuns lists paginated sync run history for an account.
func (r *TradeRepo) ListOrdoroSyncRuns(filter model.TradeOrdoroSyncRunFilter) ([]model.TradeOrdoroSyncRun, int64, error) {
	page := filter.Page
	if page < 1 {
		page = 1
	}
	size := filter.Size
	if size <= 0 {
		size = 20
	}
	if size > 100 {
		size = 100
	}

	conds := []string{"r.account_user_id = $1"}
	args := []any{filter.AccountUserID}
	argIdx := 2

	if st := strings.TrimSpace(filter.Status); st != "" {
		conds = append(conds, fmt.Sprintf("r.status = $%d", argIdx))
		args = append(args, st)
		argIdx++
	}
	if tt := strings.TrimSpace(filter.TriggerType); tt != "" {
		conds = append(conds, fmt.Sprintf("r.trigger_type = $%d", argIdx))
		args = append(args, tt)
		argIdx++
	}
	whereClause := strings.Join(conds, " AND ")

	var total int64
	if err := r.db.QueryRow(`SELECT COUNT(*) FROM trade_ordoro_sync_runs r WHERE `+whereClause, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	if total == 0 {
		return []model.TradeOrdoroSyncRun{}, 0, nil
	}

	offset := (page - 1) * size
	queryArgs := append(append([]any(nil), args...), size, offset)
	rows, err := r.db.Query(
		fmt.Sprintf(`
			SELECT r.id, r.account_user_id, r.triggered_by, COALESCE(u.username, ''),
			       r.trigger_type, r.status, r.started_at, r.finished_at, r.duration_ms,
			       r.fetched_count, r.imported_count, r.updated_count,
			       r.tracking_synced_count, r.skipped_count, r.error_count,
			       r.error_message, COALESCE(r.details, '{}'::jsonb)
			FROM trade_ordoro_sync_runs r
			LEFT JOIN users u ON u.id = r.triggered_by
			WHERE %s
			ORDER BY r.started_at DESC, r.id DESC
			LIMIT $%d OFFSET $%d`, whereClause, argIdx, argIdx+1),
		queryArgs...,
	)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	runs := make([]model.TradeOrdoroSyncRun, 0, size)
	for rows.Next() {
		var run model.TradeOrdoroSyncRun
		var triggeredBy sql.NullInt64
		var finishedAt sql.NullTime
		var detailsRaw []byte
		if err := rows.Scan(
			&run.ID, &run.AccountUserID, &triggeredBy, &run.TriggeredByName,
			&run.TriggerType, &run.Status, &run.StartedAt, &finishedAt, &run.DurationMS,
			&run.FetchedCount, &run.ImportedCount, &run.UpdatedCount,
			&run.TrackingSyncedCount, &run.SkippedCount, &run.ErrorCount,
			&run.ErrorMessage, &detailsRaw,
		); err != nil {
			return nil, 0, err
		}
		if triggeredBy.Valid {
			v := triggeredBy.Int64
			run.TriggeredBy = &v
		}
		if finishedAt.Valid {
			t := finishedAt.Time
			run.FinishedAt = &t
		}
		if len(detailsRaw) > 0 {
			_ = json.Unmarshal(detailsRaw, &run.Details)
		}
		if run.Details.Items == nil {
			run.Details.Items = []model.TradeOrdoroSyncRunItem{}
		}
		runs = append(runs, run)
	}
	return runs, total, rows.Err()
}

// PruneOrdoroSyncRuns keeps at most keepLatest recent runs per account so the table never bloats.
func (r *TradeRepo) PruneOrdoroSyncRuns(accountUserID int64, keepLatest int) error {
	if keepLatest <= 0 {
		keepLatest = 100
	}
	_, err := r.db.Exec(
		`DELETE FROM trade_ordoro_sync_runs
		 WHERE account_user_id = $1
		   AND id NOT IN (
		       SELECT id FROM trade_ordoro_sync_runs
		       WHERE account_user_id = $1
		       ORDER BY started_at DESC, id DESC
		       LIMIT $2
		   )`,
		accountUserID, keepLatest,
	)
	return err
}

// ListOpenOrdoroOrdersMissingTracking finds active (non-completed, non-cancelled)
// ERP orders linked to an Ordoro order number for this account that still lack a
// shipped parcel tracking number, so auto-sync can pick up tracking even for
// orders placed before the lookback window.
func (r *TradeRepo) ListOpenOrdoroOrdersMissingTracking(accountUserID int64, limit int) ([]model.TradeImportedOrder, error) {
	if limit <= 0 || limit > 50 {
		limit = 20
	}
	rows, err := r.db.Query(
		`SELECT o.id, o.owner_id, o.order_no, o.stage,
		        o.deal_date IS NOT NULL, FALSE,
		        COALESCE(o.ordoro_order_number, ''),
		        COALESCE(o.pricing_mode, 'itemized'),
		        COALESCE(o.ordoro_gross_amount, 0),
		        COALESCE(s.shipping_status, ''),
		        (SELECT COUNT(*) FROM trade_order_parcels p WHERE p.order_id = o.id),
		        ARRAY(
		          SELECT DISTINCT UPPER(TRIM(tok))
		          FROM (
		            SELECT p.tracking_no AS tok FROM trade_order_parcels p WHERE p.order_id = o.id
		            UNION ALL
		            SELECT unnest(string_to_array(COALESCE(s.booking_no, ''), '、')) AS tok
		          ) t
		          WHERE TRIM(COALESCE(tok, '')) <> ''
		        )
		 FROM trade_orders o
		 LEFT JOIN trade_order_shipments s ON s.order_id = o.id
		 WHERE o.deleted_at IS NULL
		   AND o.stage NOT IN ('completed', 'cancelled')
		   AND COALESCE(o.ordoro_order_number, '') <> ''
		   AND (o.ordoro_account_user_id = $1 OR (o.ordoro_account_user_id IS NULL AND o.owner_id = $1))
		   AND (
		       COALESCE(s.shipping_status, '') NOT IN ('已发货', '已签收', 'shipped', 'delivered')
		       OR NOT EXISTS (
		           SELECT 1 FROM trade_order_parcels p
		           WHERE p.order_id = o.id AND TRIM(COALESCE(p.tracking_no, '')) <> ''
		       )
		   )
		 ORDER BY o.updated_at DESC, o.id DESC
		 LIMIT $2`,
		accountUserID, limit,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]model.TradeImportedOrder, 0, limit)
	for rows.Next() {
		var order model.TradeImportedOrder
		if err := rows.Scan(
			&order.ID, &order.OwnerID, &order.OrderNo, &order.Stage,
			&order.Dealt, &order.Deleted, &order.OrdoroOrderNumber,
			&order.PricingMode, &order.OrdoroGrossAmount,
			&order.ShippingStatus, &order.ParcelCount, pq.Array(&order.TrackingNumbers),
		); err != nil {
			return nil, err
		}
		out = append(out, order)
	}
	return out, rows.Err()
}
