package handler

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/gin-gonic/gin"

	"yaerp/internal/repo"
	"yaerp/internal/service"
)

func setupOrdoroSyncTestRouter(h *OrdoroSyncHandler, userID, realUserID int64, impersonating, canEdit bool) *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set("user_id", userID)
		c.Set("real_user_id", realUserID)
		c.Set("impersonating", impersonating)
		c.Set("impersonation_can_edit", canEdit)
		c.Next()
	})
	r.GET("/api/trade/ordoro/auto-sync", h.GetAutoSync)
	r.PUT("/api/trade/ordoro/auto-sync", h.UpdateAutoSync)
	r.POST("/api/trade/ordoro/auto-sync/run", h.TriggerManualSync)
	r.GET("/api/trade/ordoro/auto-sync/runs", h.ListSyncRuns)
	r.GET("/api/trade/ordoro/auto-sync/overview", h.GetOverview)
	return r
}

func TestOrdoroSyncHandlerEndpointsAndAuthGuards(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	tradeRepo := repo.NewTradeRepo(db)
	userRepo := repo.NewUserRepo(db)
	scheduler := service.NewOrdoroScheduler(nil, tradeRepo, userRepo, nil, nil)
	h := NewOrdoroSyncHandler(scheduler)

	now := time.Date(2026, 12, 24, 12, 0, 0, 0, time.UTC)
	acctCols := []string{
		"user_id", "username", "company_name", "enabled",
		"auto_sync_enabled", "sync_interval_minutes", "auto_import_orders",
		"auto_sync_tracking", "lookback_days", "notify_on_sync",
		"customer_mode", "fee_included", "fee_percent",
		"last_sync_at", "last_sync_status", "last_sync_error",
		"last_sync_summary", "next_sync_at", "consecutive_failures",
	}

	// 1. GET /api/trade/ordoro/auto-sync -> 200 OK with zero credentials exposed
	mock.ExpectQuery(`SELECT a\.user_id`).
		WithArgs(int64(2)).
		WillReturnRows(sqlmock.NewRows(acctCols).AddRow(
			int64(2), "alice", "PLC Direct LLC", true,
			true, 15, true, true, 14, true,
			"channel", true, 5.0,
			now, "success", "", `{"imported_count":1,"tracking_synced_count":2,"duration_ms":510}`, now.Add(15*time.Minute), 0,
		))
	mock.ExpectQuery(`SELECT COUNT\(\*\) FROM trade_ordoro_sync_runs`).
		WithArgs(int64(2)).
		WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(int64(0)))

	r := setupOrdoroSyncTestRouter(h, 2, 2, false, true)
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/trade/ordoro/auto-sync", nil)
	r.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("GET auto-sync status = %d, body = %s", w.Code, w.Body.String())
	}
	bodyStr := w.Body.String()
	for _, secretWord := range []string{"api_key", "api_secret", "secret_encrypted"} {
		if strings.Contains(bodyStr, secretWord) {
			t.Fatalf("response leaked credential field %q: %s", secretWord, bodyStr)
		}
	}

	// 2. Non-admin cross-user GET ?user_id=9 -> 403 Forbidden
	w2 := httptest.NewRecorder()
	r.ServeHTTP(w2, httptest.NewRequest(http.MethodGet, "/api/trade/ordoro/auto-sync?user_id=9", nil))
	if w2.Code != http.StatusForbidden {
		t.Fatalf("cross-user GET status = %d, want 403", w2.Code)
	}

	// 3. PUT with invalid sync_interval_minutes=2 -> 400 BadRequest
	mock.ExpectQuery(`SELECT a\.user_id`).
		WithArgs(int64(2)).
		WillReturnRows(sqlmock.NewRows(acctCols).AddRow(
			int64(2), "alice", "PLC Direct LLC", true,
			false, 15, true, true, 14, true,
			"channel", true, 5.0,
			nil, "idle", "", `{}`, nil, 0,
		))
	w3 := httptest.NewRecorder()
	req3 := httptest.NewRequest(http.MethodPut, "/api/trade/ordoro/auto-sync", bytes.NewBufferString(`{"sync_interval_minutes":2}`))
	req3.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(w3, req3)
	if w3.Code != http.StatusBadRequest {
		t.Fatalf("invalid interval PUT status = %d, want 400, body=%s", w3.Code, w3.Body.String())
	}

	// 4. Read-only impersonation MUST block PUT and POST /run with 403 Forbidden
	rRO := setupOrdoroSyncTestRouter(h, 2, 5, true, false)
	wROPut := httptest.NewRecorder()
	reqROPut := httptest.NewRequest(http.MethodPut, "/api/trade/ordoro/auto-sync", bytes.NewBufferString(`{"auto_sync_enabled":true}`))
	reqROPut.Header.Set("Content-Type", "application/json")
	rRO.ServeHTTP(wROPut, reqROPut)
	if wROPut.Code != http.StatusForbidden {
		t.Fatalf("read-only impersonation PUT status = %d, want 403", wROPut.Code)
	}

	wRORun := httptest.NewRecorder()
	rRO.ServeHTTP(wRORun, httptest.NewRequest(http.MethodPost, "/api/trade/ordoro/auto-sync/run", nil))
	if wRORun.Code != http.StatusForbidden {
		t.Fatalf("read-only impersonation POST /run status = %d, want 403", wRORun.Code)
	}

	// 5. GET /runs with invalid status filter -> 400 BadRequest
	wRunsBad := httptest.NewRecorder()
	r.ServeHTTP(wRunsBad, httptest.NewRequest(http.MethodGet, "/api/trade/ordoro/auto-sync/runs?status=invalid", nil))
	if wRunsBad.Code != http.StatusBadRequest {
		t.Fatalf("invalid status filter GET /runs status = %d, want 400", wRunsBad.Code)
	}

	// 6. GET /runs paginated -> 200 OK
	mock.ExpectQuery(`SELECT COUNT\(\*\) FROM trade_ordoro_sync_runs`).
		WithArgs(int64(2)).
		WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(int64(0)))
	wRunsOK := httptest.NewRecorder()
	r.ServeHTTP(wRunsOK, httptest.NewRequest(http.MethodGet, "/api/trade/ordoro/auto-sync/runs?page=1&size=10", nil))
	if wRunsOK.Code != http.StatusOK {
		t.Fatalf("GET /runs status = %d, body=%s", wRunsOK.Code, wRunsOK.Body.String())
	}
	var env struct {
		Code int `json:"code"`
		Data struct {
			List  []any `json:"list"`
			Total int64 `json:"total"`
			Page  int   `json:"page"`
			Size  int   `json:"size"`
		} `json:"data"`
	}
	if err := json.Unmarshal(wRunsOK.Body.Bytes(), &env); err != nil || env.Code != 0 || env.Data.Page != 1 || env.Data.Size != 10 {
		t.Fatalf("unexpected paginated runs payload: %s", wRunsOK.Body.String())
	}

	// 7. Non-admin GET /overview -> 403 Forbidden
	wOverview := httptest.NewRecorder()
	r.ServeHTTP(wOverview, httptest.NewRequest(http.MethodGet, "/api/trade/ordoro/auto-sync/overview", nil))
	if wOverview.Code != http.StatusForbidden {
		t.Fatalf("non-admin GET /overview status = %d, want 403", wOverview.Code)
	}

	// 8. Unconfigured user GET /auto-sync -> 200 OK with configured=false
	rUnconf := setupOrdoroSyncTestRouter(h, 77, 77, false, true)
	mock.ExpectQuery(`SELECT a\.user_id`).
		WithArgs(int64(77)).
		WillReturnError(sql.ErrNoRows)
	mock.ExpectQuery(`SELECT id, username`).
		WithArgs(int64(77)).
		WillReturnError(sql.ErrNoRows)
	wUnconf := httptest.NewRecorder()
	rUnconf.ServeHTTP(wUnconf, httptest.NewRequest(http.MethodGet, "/api/trade/ordoro/auto-sync", nil))
	if wUnconf.Code != http.StatusOK || !strings.Contains(wUnconf.Body.String(), `"configured":false`) {
		t.Fatalf("unconfigured GET /auto-sync: status=%d body=%s", wUnconf.Code, wUnconf.Body.String())
	}

	// 9. Valid PUT /auto-sync -> 200 OK and returns updated config
	mock.ExpectQuery(`SELECT a\.user_id`).
		WithArgs(int64(2)).
		WillReturnRows(sqlmock.NewRows(acctCols).AddRow(
			int64(2), "alice", "PLC Direct LLC", true,
			false, 15, true, true, 14, true,
			"channel", true, 5.0,
			nil, "idle", "", `{}`, nil, 0,
		))
	mock.ExpectExec(`UPDATE trade_ordoro_accounts`).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(`SELECT a\.user_id`).
		WithArgs(int64(2)).
		WillReturnRows(sqlmock.NewRows(acctCols).AddRow(
			int64(2), "alice", "PLC Direct LLC", true,
			true, 30, true, true, 30, true,
			"channel", true, 5.0,
			nil, "idle", "", `{}`, now.Add(30*time.Minute), 0,
		))
	mock.ExpectQuery(`SELECT COUNT\(\*\) FROM trade_ordoro_sync_runs`).
		WithArgs(int64(2)).
		WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(int64(0)))

	wPutOK := httptest.NewRecorder()
	reqPutOK := httptest.NewRequest(http.MethodPut, "/api/trade/ordoro/auto-sync", bytes.NewBufferString(`{"auto_sync_enabled":true,"sync_interval_minutes":30,"lookback_days":30}`))
	reqPutOK.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(wPutOK, reqPutOK)
	if wPutOK.Code != http.StatusOK || !strings.Contains(wPutOK.Body.String(), `"sync_interval_minutes":30`) {
		t.Fatalf("valid PUT /auto-sync: status=%d body=%s", wPutOK.Code, wPutOK.Body.String())
	}

	// 10. Verify writeOrdoroSyncError maps ErrOrdoroSyncAlreadyRunning -> 409 Conflict with machine-readable error_code
	wConflict := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(wConflict)
	writeOrdoroSyncError(c, service.ErrOrdoroSyncAlreadyRunning)
	if wConflict.Code != http.StatusConflict || !strings.Contains(wConflict.Body.String(), `"ORDORO_SYNC_ALREADY_RUNNING"`) {
		t.Fatalf("expected 409 ORDORO_SYNC_ALREADY_RUNNING, got status=%d body=%s", wConflict.Code, wConflict.Body.String())
	}

	// 11. Negative JSON user_id in PUT and POST /run must return 400 BadRequest
	wNegPut := httptest.NewRecorder()
	reqNegPut := httptest.NewRequest(http.MethodPut, "/api/trade/ordoro/auto-sync", bytes.NewBufferString(`{"user_id":-5,"auto_sync_enabled":true}`))
	reqNegPut.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(wNegPut, reqNegPut)
	if wNegPut.Code != http.StatusBadRequest {
		t.Fatalf("negative user_id PUT status = %d, want 400", wNegPut.Code)
	}

	wNegRun := httptest.NewRecorder()
	reqNegRun := httptest.NewRequest(http.MethodPost, "/api/trade/ordoro/auto-sync/run", bytes.NewBufferString(`{"user_id":-3}`))
	reqNegRun.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(wNegRun, reqNegRun)
	if wNegRun.Code != http.StatusBadRequest {
		t.Fatalf("negative user_id POST /run status = %d, want 400", wNegRun.Code)
	}

	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet sqlmock expectations: %v", err)
	}
}
