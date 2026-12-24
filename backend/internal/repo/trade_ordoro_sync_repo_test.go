package repo

import (
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"

	"yaerp/internal/model"
)

func TestOrdoroAutoSyncRepoQueries(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	r := NewTradeRepo(db)
	now := time.Date(2026, 12, 24, 12, 0, 0, 0, time.UTC)
	next := now.Add(15 * time.Minute)

	// 1. GetOrdoroAutoSyncAccount
	cols := []string{
		"user_id", "username", "company_name", "enabled",
		"auto_sync_enabled", "sync_interval_minutes", "auto_import_orders",
		"auto_sync_tracking", "lookback_days", "notify_on_sync",
		"customer_mode", "fee_included", "fee_percent",
		"last_sync_at", "last_sync_status", "last_sync_error",
		"last_sync_summary", "next_sync_at", "consecutive_failures",
	}
	mock.ExpectQuery(`SELECT a\.user_id`).
		WithArgs(int64(2)).
		WillReturnRows(sqlmock.NewRows(cols).AddRow(
			int64(2), "alice", "PLC Direct LLC", true,
			true, 15, true, true, 14, true,
			"channel", true, 5.0,
			now, "success", "", `{"imported_count":2,"tracking_synced_count":1,"duration_ms":900}`, next, 0,
		))

	acct, err := r.GetOrdoroAutoSyncAccount(2)
	if err != nil {
		t.Fatalf("GetOrdoroAutoSyncAccount: %v", err)
	}
	if acct.UserID != 2 || acct.Username != "alice" || !acct.Config.AutoSyncEnabled || acct.Status.LastSyncSummary.ImportedCount != 2 {
		t.Fatalf("unexpected account: %+v", acct)
	}

	// 2. UpdateOrdoroAutoSyncConfig
	mock.ExpectExec(`UPDATE trade_ordoro_accounts`).
		WithArgs(int64(2), true, 30, true, true, 30, true, "channel", true, 5.0, &next, true, int64(1)).
		WillReturnResult(sqlmock.NewResult(0, 1))

	cfg := acct.Config
	cfg.SyncIntervalMinutes = 30
	cfg.LookbackDays = 30
	if err := r.UpdateOrdoroAutoSyncConfig(2, cfg, &next, true, 1); err != nil {
		t.Fatalf("UpdateOrdoroAutoSyncConfig: %v", err)
	}

	// 3. CreateOrdoroSyncRun & FinishOrdoroSyncRun
	actorID := int64(1)
	run := &model.TradeOrdoroSyncRun{
		AccountUserID: 2,
		TriggeredBy:   &actorID,
		TriggerType:   model.OrdoroSyncTriggerManual,
		Status:        model.OrdoroSyncStatusRunning,
		StartedAt:     now,
		Details:       model.TradeOrdoroSyncRunDetails{Items: []model.TradeOrdoroSyncRunItem{}},
	}
	mock.ExpectQuery(`INSERT INTO trade_ordoro_sync_runs`).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(77)))
	if err := r.CreateOrdoroSyncRun(run); err != nil || run.ID != 77 {
		t.Fatalf("CreateOrdoroSyncRun: id=%d err=%v", run.ID, err)
	}

	finished := now.Add(2 * time.Second)
	run.Status = model.OrdoroSyncStatusSuccess
	run.FinishedAt = &finished
	run.DurationMS = 2000
	run.ImportedCount = 1
	mock.ExpectExec(`UPDATE trade_ordoro_sync_runs`).
		WillReturnResult(sqlmock.NewResult(0, 1))
	if err := r.FinishOrdoroSyncRun(run); err != nil {
		t.Fatalf("FinishOrdoroSyncRun: %v", err)
	}

	// 4. ListOrdoroSyncRuns pagination
	mock.ExpectQuery(`SELECT COUNT\(\*\) FROM trade_ordoro_sync_runs`).
		WithArgs(int64(2), "success").
		WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(int64(1)))
	runCols := []string{
		"id", "account_user_id", "triggered_by", "username",
		"trigger_type", "status", "started_at", "finished_at", "duration_ms",
		"fetched_count", "imported_count", "updated_count",
		"tracking_synced_count", "skipped_count", "error_count",
		"error_message", "details",
	}
	mock.ExpectQuery(`SELECT r\.id, r\.account_user_id`).
		WithArgs(int64(2), "success", 20, 0).
		WillReturnRows(sqlmock.NewRows(runCols).AddRow(
			int64(77), int64(2), int64(1), "admin",
			"manual", "success", now, finished, int64(2000),
			5, 1, 1, 1, 3, 0, "", `{"items":[{"order_number":"1-1-999","action":"import","status":"imported"}]}`,
		))

	runs, total, err := r.ListOrdoroSyncRuns(model.TradeOrdoroSyncRunFilter{
		AccountUserID: 2, Status: "success", Page: 1, Size: 20,
	})
	if err != nil || total != 1 || len(runs) != 1 || len(runs[0].Details.Items) != 1 {
		t.Fatalf("ListOrdoroSyncRuns: total=%d runs=%+v err=%v", total, runs, err)
	}

	// 5. PruneOrdoroSyncRuns
	mock.ExpectExec(`DELETE FROM trade_ordoro_sync_runs`).
		WithArgs(int64(2), 100).
		WillReturnResult(sqlmock.NewResult(0, 3))
	if err := r.PruneOrdoroSyncRuns(2, 100); err != nil {
		t.Fatalf("PruneOrdoroSyncRuns: %v", err)
	}

	// 6. RecoverStaleOrdoroSyncStates
	mock.ExpectBegin()
	mock.ExpectExec(`UPDATE trade_ordoro_sync_runs`).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`UPDATE trade_ordoro_accounts`).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()
	recovered, err := r.RecoverStaleOrdoroSyncStates(now)
	if err != nil || recovered != 2 {
		t.Fatalf("RecoverStaleOrdoroSyncStates: recovered=%d err=%v", recovered, err)
	}

	// 7. ListDueOrdoroAutoSyncAccounts
	mock.ExpectQuery(`SELECT a\.user_id`).
		WithArgs(now, now.Add(-10*time.Minute), 20).
		WillReturnRows(sqlmock.NewRows(cols).AddRow(
			int64(2), "alice", "PLC Direct LLC", true,
			true, 15, true, true, 14, true,
			"channel", true, 5.0,
			now.Add(-20*time.Minute), "success", "", `{}`, now.Add(-5*time.Minute), 0,
		))
	due, err := r.ListDueOrdoroAutoSyncAccounts(now, 20)
	if err != nil || len(due) != 1 || due[0].UserID != 2 {
		t.Fatalf("ListDueOrdoroAutoSyncAccounts: due=%+v err=%v", due, err)
	}

	// 8. ListOpenOrdoroOrdersMissingTracking
	openCols := []string{
		"id", "owner_id", "order_no", "stage", "dealt", "deleted",
		"ordoro_order_number", "pricing_mode", "ordoro_gross_amount",
		"shipping_status", "parcel_count", "tracking_numbers",
	}
	mock.ExpectQuery(`SELECT o\.id, o\.owner_id, o\.order_no`).
		WithArgs(int64(2), 20).
		WillReturnRows(sqlmock.NewRows(openCols).AddRow(
			int64(101), int64(2), "FT-20261201-000101", "shipment", true, false,
			"1-1-32597", "ordoro_bundled", 1262.10, "待订舱", 0, "{}",
		))
	missing, err := r.ListOpenOrdoroOrdersMissingTracking(2, 20)
	if err != nil || len(missing) != 1 || missing[0].OrdoroOrderNumber != "1-1-32597" {
		t.Fatalf("ListOpenOrdoroOrdersMissingTracking: missing=%+v err=%v", missing, err)
	}

	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet sqlmock expectations: %v", err)
	}
}
