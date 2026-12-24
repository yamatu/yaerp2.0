package service

import (
	"bufio"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"

	"yaerp/internal/model"
)

// --- In-memory fakes for deterministic scheduler testing ---

type memOrdoroSyncStore struct {
	mu           sync.Mutex
	accounts     map[int64]*model.TradeOrdoroAccountAutoSync
	runs         []*model.TradeOrdoroSyncRun
	nextRunID    int64
	touchCount   map[int64]int
	pruneCalls   int
	recoverCalls int
}

func newMemOrdoroSyncStore() *memOrdoroSyncStore {
	return &memOrdoroSyncStore{
		accounts:   make(map[int64]*model.TradeOrdoroAccountAutoSync),
		runs:       make([]*model.TradeOrdoroSyncRun, 0),
		nextRunID:  1,
		touchCount: make(map[int64]int),
	}
}

func cloneAccount(a *model.TradeOrdoroAccountAutoSync) *model.TradeOrdoroAccountAutoSync {
	if a == nil {
		return nil
	}
	cp := *a
	if a.Status.LastSyncAt != nil {
		t := *a.Status.LastSyncAt
		cp.Status.LastSyncAt = &t
	}
	if a.Status.NextSyncAt != nil {
		t := *a.Status.NextSyncAt
		cp.Status.NextSyncAt = &t
	}
	return &cp
}

func (m *memOrdoroSyncStore) putAccount(a *model.TradeOrdoroAccountAutoSync) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.accounts[a.UserID] = cloneAccount(a)
}

func (m *memOrdoroSyncStore) GetOrdoroAutoSyncAccount(userID int64) (*model.TradeOrdoroAccountAutoSync, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	a, ok := m.accounts[userID]
	if !ok {
		return nil, sql.ErrNoRows
	}
	return cloneAccount(a), nil
}

func (m *memOrdoroSyncStore) ListOrdoroAutoSyncAccounts() ([]model.TradeOrdoroAccountAutoSync, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]model.TradeOrdoroAccountAutoSync, 0, len(m.accounts))
	for _, a := range m.accounts {
		out = append(out, *cloneAccount(a))
	}
	return out, nil
}

func (m *memOrdoroSyncStore) ListDueOrdoroAutoSyncAccounts(now time.Time, limit int) ([]model.TradeOrdoroAccountAutoSync, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]model.TradeOrdoroAccountAutoSync, 0)
	for _, a := range m.accounts {
		if !a.AccountEnabled || !a.Config.AutoSyncEnabled {
			continue
		}
		if a.Status.LastSyncStatus == model.OrdoroSyncStatusRunning {
			continue
		}
		if a.Status.NextSyncAt == nil || !a.Status.NextSyncAt.After(now) {
			out = append(out, *cloneAccount(a))
			if limit > 0 && len(out) >= limit {
				break
			}
		}
	}
	return out, nil
}

func (m *memOrdoroSyncStore) UpdateOrdoroAutoSyncConfig(
	userID int64,
	cfg model.TradeOrdoroAutoSyncConfig,
	nextSyncAt *time.Time,
	resetFailures bool,
	actorID int64,
) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	a, ok := m.accounts[userID]
	if !ok {
		return sql.ErrNoRows
	}
	a.Config = cfg
	if nextSyncAt != nil {
		t := *nextSyncAt
		a.Status.NextSyncAt = &t
	} else {
		a.Status.NextSyncAt = nil
	}
	if resetFailures {
		a.Status.ConsecutiveFailures = 0
		a.Status.LastSyncError = ""
	}
	return nil
}

func (m *memOrdoroSyncStore) MarkOrdoroSyncRunning(userID int64) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if a, ok := m.accounts[userID]; ok {
		a.Status.LastSyncStatus = model.OrdoroSyncStatusRunning
		a.Status.IsRunning = true
	}
	return nil
}

func (m *memOrdoroSyncStore) UpdateOrdoroSyncResult(
	userID int64,
	finishedAt time.Time,
	status, errMsg string,
	summary model.TradeOrdoroSyncSummary,
	nextSyncAt *time.Time,
	consecutiveFailures int,
) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if a, ok := m.accounts[userID]; ok {
		t := finishedAt
		a.Status.LastSyncAt = &t
		a.Status.LastSyncStatus = status
		a.Status.IsRunning = status == model.OrdoroSyncStatusRunning
		a.Status.LastSyncError = errMsg
		a.Status.LastSyncSummary = summary
		a.Status.ConsecutiveFailures = consecutiveFailures
		if nextSyncAt != nil {
			nt := *nextSyncAt
			a.Status.NextSyncAt = &nt
		} else {
			a.Status.NextSyncAt = nil
		}
	}
	return nil
}

func (m *memOrdoroSyncStore) RecoverStaleOrdoroSyncStates(staleBefore time.Time) (int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.recoverCalls++
	var count int64
	for _, a := range m.accounts {
		if a.Status.LastSyncStatus == model.OrdoroSyncStatusRunning {
			a.Status.LastSyncStatus = model.OrdoroSyncStatusError
			a.Status.IsRunning = false
			count++
		}
	}
	return count, nil
}

func (m *memOrdoroSyncStore) CreateOrdoroSyncRun(run *model.TradeOrdoroSyncRun) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	run.ID = m.nextRunID
	m.nextRunID++
	cp := *run
	m.runs = append(m.runs, &cp)
	return nil
}

func (m *memOrdoroSyncStore) FinishOrdoroSyncRun(run *model.TradeOrdoroSyncRun) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for i, existing := range m.runs {
		if existing.ID == run.ID {
			cp := *run
			m.runs[i] = &cp
			return nil
		}
	}
	return sql.ErrNoRows
}

func (m *memOrdoroSyncStore) ListOrdoroSyncRuns(filter model.TradeOrdoroSyncRunFilter) ([]model.TradeOrdoroSyncRun, int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	matched := make([]model.TradeOrdoroSyncRun, 0)
	for i := len(m.runs) - 1; i >= 0; i-- {
		r := m.runs[i]
		if r.AccountUserID != filter.AccountUserID {
			continue
		}
		if filter.Status != "" && r.Status != filter.Status {
			continue
		}
		if filter.TriggerType != "" && r.TriggerType != filter.TriggerType {
			continue
		}
		matched = append(matched, *r)
	}
	total := int64(len(matched))
	page := filter.Page
	if page < 1 {
		page = 1
	}
	size := filter.Size
	if size <= 0 {
		size = 20
	}
	start := (page - 1) * size
	if start >= len(matched) {
		return []model.TradeOrdoroSyncRun{}, total, nil
	}
	end := start + size
	if end > len(matched) {
		end = len(matched)
	}
	return matched[start:end], total, nil
}

func (m *memOrdoroSyncStore) PruneOrdoroSyncRuns(accountUserID int64, keepLatest int) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.pruneCalls++
	if keepLatest <= 0 {
		return nil
	}
	kept := 0
	out := make([]*model.TradeOrdoroSyncRun, 0, len(m.runs))
	for i := len(m.runs) - 1; i >= 0; i-- {
		r := m.runs[i]
		if r.AccountUserID == accountUserID {
			kept++
			if kept > keepLatest {
				continue
			}
		}
		out = append(out, r)
	}
	// reverse back to chronological order
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
		out[i], out[j] = out[j], out[i]
	}
	m.runs = out
	return nil
}

func (m *memOrdoroSyncStore) ListOpenOrdoroOrdersMissingTracking(accountUserID int64, limit int) ([]model.TradeImportedOrder, error) {
	return []model.TradeImportedOrder{}, nil
}

func (m *memOrdoroSyncStore) TouchOrdoroImport(userID int64) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.touchCount[userID]++
	return nil
}

type memNotifStore struct {
	mu            sync.Mutex
	notifications []model.UserNotification
	recipients    [][]int64
}

func (m *memNotifStore) CreateNotifications(userIDs []int64, n model.UserNotification) ([]int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.notifications = append(m.notifications, n)
	m.recipients = append(m.recipients, append([]int64(nil), userIDs...))
	return append([]int64(nil), userIDs...), nil
}

type memAccessChecker struct {
	admins          map[int64]bool
	bosses          map[int64]bool
	canCreateOrders map[int64]bool
}

func (m *memAccessChecker) isAdmin(userID int64) (bool, error) {
	return m.admins[userID], nil
}

func (m *memAccessChecker) loadTradeUserAccess(userID int64) (*tradeUserAccess, error) {
	canCreate, ok := m.canCreateOrders[userID]
	if !ok {
		canCreate = true
	}
	return &tradeUserAccess{
		profile: model.TradeAccessProfile{
			UserID:           userID,
			CanCreateOrders:  canCreate,
			CanViewBossPanel: m.bosses[userID] || m.admins[userID],
		},
	}, nil
}

type memUserLookup struct {
	users map[int64]*model.User
}

func (m *memUserLookup) GetByID(id int64) (*model.User, error) {
	if u, ok := m.users[id]; ok {
		return u, nil
	}
	return nil, sql.ErrNoRows
}

func newTestOrdoroScheduler(store *memOrdoroSyncStore, checker *memAccessChecker, notifs *memNotifStore) *OrdoroScheduler {
	s := &OrdoroScheduler{
		accessChecker:    checker,
		store:            store,
		userRepo:         &memUserLookup{users: map[int64]*model.User{1: {ID: 1, Username: "admin"}, 2: {ID: 2, Username: "alice"}, 3: {ID: 3, Username: "bob"}}},
		automationRepo:   notifs,
		tickInterval:     20 * time.Millisecond,
		startupDelay:     0,
		accountTimeout:   5 * time.Second,
		lockTTL:          10 * time.Second,
		maxConcurrent:    2,
		retentionPerAcct: 5,
		memLocks:         make(map[int64]bool),
		nowFn:            time.Now,
	}
	return s
}

func ordoroBoolPtr(v bool) *bool        { return &v }
func ordoroIntPtr(v int) *int           { return &v }
func ordoroFloatPtr(v float64) *float64 { return &v }
func ordoroStrPtr(v string) *string     { return &v }

// --- 1. Config validation & clamping tests ---

func TestOrdoroAutoSyncConfigValidationAndClamping(t *testing.T) {
	if got := ClampOrdoroSyncInterval(0); got != 15 {
		t.Fatalf("ClampOrdoroSyncInterval(0) = %d, want 15", got)
	}
	if got := ClampOrdoroSyncInterval(2); got != 5 {
		t.Fatalf("ClampOrdoroSyncInterval(2) = %d, want 5", got)
	}
	if got := ClampOrdoroSyncInterval(3000); got != 1440 {
		t.Fatalf("ClampOrdoroSyncInterval(3000) = %d, want 1440", got)
	}
	if got := ClampOrdoroLookbackDays(0); got != 14 {
		t.Fatalf("ClampOrdoroLookbackDays(0) = %d, want 14", got)
	}
	if got := ClampOrdoroLookbackDays(999); got != 365 {
		t.Fatalf("ClampOrdoroLookbackDays(999) = %d, want 365", got)
	}

	base := model.DefaultTradeOrdoroAutoSyncConfig()

	// Valid update
	updated, err := ValidateOrdoroAutoSyncUpdate(base, &model.UpdateTradeOrdoroAutoSyncRequest{
		AutoSyncEnabled:     ordoroBoolPtr(true),
		SyncIntervalMinutes: ordoroIntPtr(30),
		AutoImportOrders:    ordoroBoolPtr(true),
		AutoSyncTracking:    ordoroBoolPtr(true),
		LookbackDays:        ordoroIntPtr(60),
		NotifyOnSync:        ordoroBoolPtr(false),
		CustomerMode:        ordoroStrPtr(model.TradeOrdoroCustomerShipTo),
		FeeIncluded:         ordoroBoolPtr(true),
		FeePercent:          ordoroFloatPtr(4.5),
	})
	if err != nil {
		t.Fatalf("expected valid update, got error: %v", err)
	}
	if !updated.AutoSyncEnabled || updated.SyncIntervalMinutes != 30 || updated.LookbackDays != 60 || updated.CustomerMode != "ship_to" || updated.FeePercent != 4.5 {
		t.Fatalf("unexpected updated config: %+v", updated)
	}

	// Reject out-of-range interval (< 5 and > 1440)
	if _, err := ValidateOrdoroAutoSyncUpdate(base, &model.UpdateTradeOrdoroAutoSyncRequest{SyncIntervalMinutes: ordoroIntPtr(4)}); !errors.Is(err, ErrOrdoroSyncInvalidConfig) {
		t.Fatalf("expected ErrOrdoroSyncInvalidConfig for interval=4, got %v", err)
	}
	if _, err := ValidateOrdoroAutoSyncUpdate(base, &model.UpdateTradeOrdoroAutoSyncRequest{SyncIntervalMinutes: ordoroIntPtr(1441)}); !errors.Is(err, ErrOrdoroSyncInvalidConfig) {
		t.Fatalf("expected ErrOrdoroSyncInvalidConfig for interval=1441, got %v", err)
	}

	// Reject out-of-range lookback_days
	if _, err := ValidateOrdoroAutoSyncUpdate(base, &model.UpdateTradeOrdoroAutoSyncRequest{LookbackDays: ordoroIntPtr(0)}); !errors.Is(err, ErrOrdoroSyncInvalidConfig) {
		t.Fatalf("expected ErrOrdoroSyncInvalidConfig for lookback=0, got %v", err)
	}
	if _, err := ValidateOrdoroAutoSyncUpdate(base, &model.UpdateTradeOrdoroAutoSyncRequest{LookbackDays: ordoroIntPtr(366)}); !errors.Is(err, ErrOrdoroSyncInvalidConfig) {
		t.Fatalf("expected ErrOrdoroSyncInvalidConfig for lookback=366, got %v", err)
	}

	// Reject invalid customer_mode and invalid fee_percent
	if _, err := ValidateOrdoroAutoSyncUpdate(base, &model.UpdateTradeOrdoroAutoSyncRequest{CustomerMode: ordoroStrPtr("unknown")}); !errors.Is(err, ErrOrdoroSyncInvalidConfig) {
		t.Fatalf("expected ErrOrdoroSyncInvalidConfig for bad customer_mode, got %v", err)
	}
	if _, err := ValidateOrdoroAutoSyncUpdate(base, &model.UpdateTradeOrdoroAutoSyncRequest{FeePercent: ordoroFloatPtr(-1)}); !errors.Is(err, ErrOrdoroSyncInvalidConfig) {
		t.Fatalf("expected ErrOrdoroSyncInvalidConfig for negative fee, got %v", err)
	}
	if _, err := ValidateOrdoroAutoSyncUpdate(base, &model.UpdateTradeOrdoroAutoSyncRequest{FeePercent: ordoroFloatPtr(math.NaN())}); !errors.Is(err, ErrOrdoroSyncInvalidConfig) {
		t.Fatalf("expected ErrOrdoroSyncInvalidConfig for NaN fee, got %v", err)
	}

	// Reject enabling auto-sync when both auto_import_orders and auto_sync_tracking are disabled
	if _, err := ValidateOrdoroAutoSyncUpdate(base, &model.UpdateTradeOrdoroAutoSyncRequest{
		AutoSyncEnabled:  ordoroBoolPtr(true),
		AutoImportOrders: ordoroBoolPtr(false),
		AutoSyncTracking: ordoroBoolPtr(false),
	}); !errors.Is(err, ErrOrdoroSyncInvalidConfig) {
		t.Fatalf("expected error when enabling auto-sync with no active tasks, got %v", err)
	}
}

// --- 2. Unpaid-order safety guard, deduplication, and cancelled-order protection tests ---

func TestOrdoroAutoImportUnpaidAndDeduplicationGuards(t *testing.T) {
	baseOrder := func() ordoroOrder {
		return ordoroOrder{
			OrderNumber:     "1-1-40001",
			OrderPlacedDate: "2026-12-23T10:00:00+00:00",
			Status:          "awaiting_fulfillment",
			InternalNotes:   "$1,262.10",
			Lines: []ordoroLine{
				{SKU: "6SL3120-2TE21-8AA3", ProductName: "Siemens Drive", Quantity: 1},
			},
		}
	}

	// 1) Paid awaiting_fulfillment with unambiguous gross note amount -> ELIGIBLE (routes to purchase stage)
	o1 := baseOrder()
	r1 := buildOrdoroRow(o1, nil)
	if ok, reason := EvaluateOrdoroAutoImportEligibility(o1, r1); !ok {
		t.Fatalf("paid awaiting_fulfillment should be eligible, rejected: %s", reason)
	}

	// 2) Explicit paid=false -> BLOCKED
	o2 := baseOrder()
	o2.Paid = ordoroBoolPtr(false)
	if ok, _ := EvaluateOrdoroAutoImportEligibility(o2, buildOrdoroRow(o2, nil)); ok {
		t.Fatal("order with paid=false MUST NOT be auto-imported")
	}

	// 3) Unpaid/pending/refunded payment_status or financial_status -> BLOCKED
	for _, st := range []string{"unpaid", "pending", "pending_payment", "awaiting_payment", "authorized", "partially_paid", "refunded", "voided"} {
		o := baseOrder()
		o.PaymentStatus = st
		if ok, _ := EvaluateOrdoroAutoImportEligibility(o, buildOrdoroRow(o, nil)); ok {
			t.Fatalf("payment_status=%q MUST NOT be auto-imported", st)
		}
		oFin := baseOrder()
		oFin.FinancialStatus = st
		if ok, _ := EvaluateOrdoroAutoImportEligibility(oFin, buildOrdoroRow(oFin, nil)); ok {
			t.Fatalf("financial_status=%q MUST NOT be auto-imported", st)
		}
	}

	// 4) Explicitly paid payment_status -> ELIGIBLE
	oPaid := baseOrder()
	oPaid.PaymentStatus = "paid"
	oPaid.FinancialStatus = "paid"
	if ok, reason := EvaluateOrdoroAutoImportEligibility(oPaid, buildOrdoroRow(oPaid, nil)); !ok {
		t.Fatalf("explicitly paid order should be eligible, got: %s", reason)
	}

	// 5) Blocked order statuses (pending_payment, unpaid, on_hold, cancelled, draft, unknown) -> BLOCKED
	for _, st := range []string{"pending_payment", "unpaid", "awaiting_payment", "on_hold", "cancelled", "canceled", "draft", "refunded", "unknown_status"} {
		o := baseOrder()
		o.Status = st
		if ok, _ := EvaluateOrdoroAutoImportEligibility(o, buildOrdoroRow(o, nil)); ok {
			t.Fatalf("status=%q MUST NOT be auto-imported", st)
		}
	}

	// 6) Unpaid / hold tags (both JSON string and JSON object forms, including name-only tag) -> BLOCKED
	var parsedWithTags ordoroOrder
	rawJSON := `{"order_number":"1-1-40002","order_placed_date":"2026-12-23T10:00:00Z","status":"awaiting_fulfillment","internal_notes":"$500.00","tags":["VIP",{"text":"Unpaid"}],"lines":[{"sku":"SKU1","quantity":1}]}`
	if err := json.Unmarshal([]byte(rawJSON), &parsedWithTags); err != nil {
		t.Fatalf("unmarshal tags failed: %v", err)
	}
	if ok, _ := EvaluateOrdoroAutoImportEligibility(parsedWithTags, buildOrdoroRow(parsedWithTags, nil)); ok {
		t.Fatal("order tagged Unpaid MUST NOT be auto-imported")
	}
	oNameOnlyTag := baseOrder()
	oNameOnlyTag.Tags = []ordoroTag{{Name: "On Hold"}}
	if ok, reason := EvaluateOrdoroAutoImportEligibility(oNameOnlyTag, buildOrdoroRow(oNameOnlyTag, nil)); ok || !strings.Contains(reason, "On Hold") {
		t.Fatalf("name-only tag must be blocked with tag name in reason, got ok=%v reason=%q", ok, reason)
	}

	// 7) Unpaid / hold keywords in internal_notes or notes_from_customer -> BLOCKED
	for _, note := range []string{"$500 unpaid", "Pending Payment $500", "$500 未付款", "$500 待付款", "on hold $500", "暂不采购 $500"} {
		o := baseOrder()
		o.InternalNotes = note
		if ok, _ := EvaluateOrdoroAutoImportEligibility(o, buildOrdoroRow(o, nil)); ok {
			t.Fatalf("note %q MUST NOT be auto-imported", note)
		}
	}

	// 8) Zero amount (no note amount and no line prices) -> BLOCKED
	oNoAmt := baseOrder()
	oNoAmt.InternalNotes = ""
	if ok, _ := EvaluateOrdoroAutoImportEligibility(oNoAmt, buildOrdoroRow(oNoAmt, nil)); ok {
		t.Fatal("order with 0 amount MUST NOT be auto-imported")
	}

	// 9) Split-order duplicate amount warning -> BLOCKED
	oSplitA := baseOrder()
	oSplitA.OrderNumber = "1-1-32332"
	oSplitB := baseOrder()
	oSplitB.OrderNumber = "1-1-32332-1"
	rows := []model.TradeOrdoroRow{buildOrdoroRow(oSplitA, nil), buildOrdoroRow(oSplitB, nil)}
	flagOrdoroSplitAmounts(rows)
	if ok, _ := EvaluateOrdoroAutoImportEligibility(oSplitA, rows[0]); ok {
		t.Fatal("split order with duplicate amount warning MUST NOT be auto-imported")
	}

	// 10) Already-imported ERP order & intentionally cancelled ERP order & recycle bin -> BLOCKED (dedup & no auto-restore)
	rDup := buildOrdoroRow(o1, nil)
	rDup.ExistingOrderID = 88
	rDup.ExistingOrderNo = "FT-20261223-000088"
	rDup.ExistingStage = model.TradeStagePurchase
	rDup.MatchType = "exact"
	if ok, _ := EvaluateOrdoroAutoImportEligibility(o1, rDup); ok {
		t.Fatal("duplicate existing ERP order MUST NOT be auto-imported")
	}

	rCancelledERP := buildOrdoroRow(o1, nil)
	applyOrdoroExisting(&rCancelledERP, model.TradeImportedOrder{ID: 99, OrderNo: "FT-99", Stage: model.TradeStageCancelled})
	if ok, _ := EvaluateOrdoroAutoImportEligibility(o1, rCancelledERP); ok {
		t.Fatal("intentionally cancelled ERP order MUST NOT be auto-restored")
	}

	rTrash := buildOrdoroRow(o1, nil)
	rTrash.ExistingInTrash = true
	rTrash.Skip = true
	if ok, _ := EvaluateOrdoroAutoImportEligibility(o1, rTrash); ok {
		t.Fatal("trashed ERP order MUST NOT be auto-reimported")
	}
}

// --- 3. Exponential backoff tests ---

func TestNextOrdoroSyncAtExponentialBackoff(t *testing.T) {
	now := time.Date(2026, 12, 24, 10, 0, 0, 0, time.UTC)

	if got := NextOrdoroSyncAt(now, 15, 0); !got.Equal(now.Add(15 * time.Minute)) {
		t.Fatalf("0 failures: got %v, want +15m", got.Sub(now))
	}
	if got := NextOrdoroSyncAt(now, 15, 1); !got.Equal(now.Add(30 * time.Minute)) {
		t.Fatalf("1 failure: got %v, want +30m", got.Sub(now))
	}
	if got := NextOrdoroSyncAt(now, 15, 2); !got.Equal(now.Add(60 * time.Minute)) {
		t.Fatalf("2 failures: got %v, want +60m", got.Sub(now))
	}
	if got := NextOrdoroSyncAt(now, 15, 3); !got.Equal(now.Add(120 * time.Minute)) {
		t.Fatalf("3 failures: got %v, want +120m", got.Sub(now))
	}
	if got := NextOrdoroSyncAt(now, 15, 4); !got.Equal(now.Add(240 * time.Minute)) {
		t.Fatalf("4 failures: got %v, want +240m", got.Sub(now))
	}
	// High interval (60m) with many failures caps at 6 hours
	if got := NextOrdoroSyncAt(now, 60, 10); !got.Equal(now.Add(6 * time.Hour)) {
		t.Fatalf("60m interval 10 failures: got %v, want +6h cap", got.Sub(now))
	}
	// Very high interval (720m = 12h) never shrinks below base interval on failure
	if got := NextOrdoroSyncAt(now, 720, 1); !got.Equal(now.Add(12 * time.Hour)) {
		t.Fatalf("720m interval 1 failure: got %v, want +12h", got.Sub(now))
	}
}

// --- 4. Concurrent lock contention & multi-account parallelism tests ---

func TestOrdoroSchedulerLockContentionAndIsolation(t *testing.T) {
	store := newMemOrdoroSyncStore()
	notifs := &memNotifStore{}
	checker := &memAccessChecker{admins: map[int64]bool{1: true}}
	cfg := model.DefaultTradeOrdoroAutoSyncConfig()
	cfg.AutoSyncEnabled = true
	store.putAccount(&model.TradeOrdoroAccountAutoSync{UserID: 2, Username: "alice", CompanyName: "Co A", AccountEnabled: true, Config: cfg})
	store.putAccount(&model.TradeOrdoroAccountAutoSync{UserID: 3, Username: "bob", CompanyName: "Co B", AccountEnabled: true, Config: cfg})

	s := newTestOrdoroScheduler(store, checker, notifs)

	started := make(chan int64, 4)
	release := make(chan struct{})
	s.syncExecFn = func(ctx context.Context, acct *model.TradeOrdoroAccountAutoSync) (*ordoroSyncExecutionResult, error) {
		started <- acct.UserID
		<-release
		return &ordoroSyncExecutionResult{FetchedCount: 3, ImportedCount: 1}, nil
	}

	var wg sync.WaitGroup
	wg.Add(1)
	var firstRun *model.TradeOrdoroSyncRun
	var firstErr error
	go func() {
		defer wg.Done()
		firstRun, firstErr = s.RunAccountSync(context.Background(), 2, nil, model.OrdoroSyncTriggerScheduled)
	}()

	// Wait until account 2 holds its lock
	if uid := <-started; uid != 2 {
		t.Fatalf("expected account 2 to start first, got %d", uid)
	}

	// Second concurrent trigger for the SAME account 2 must immediately fail with ErrOrdoroSyncAlreadyRunning
	_, secondErr := s.RunAccountSync(context.Background(), 2, nil, model.OrdoroSyncTriggerManual)
	if !errors.Is(secondErr, ErrOrdoroSyncAlreadyRunning) {
		t.Fatalf("expected ErrOrdoroSyncAlreadyRunning on concurrent trigger for account 2, got %v", secondErr)
	}

	// Meanwhile, account 3 must NOT be blocked by account 2's lock
	wg.Add(1)
	var thirdErr error
	go func() {
		defer wg.Done()
		_, thirdErr = s.RunAccountSync(context.Background(), 3, nil, model.OrdoroSyncTriggerManual)
	}()
	if uid := <-started; uid != 3 {
		t.Fatalf("expected account 3 to run concurrently, got %d", uid)
	}

	close(release)
	wg.Wait()

	if firstErr != nil || firstRun == nil || firstRun.Status != model.OrdoroSyncStatusSuccess {
		t.Fatalf("first run failed: run=%+v err=%v", firstRun, firstErr)
	}
	if thirdErr != nil {
		t.Fatalf("third run failed: %v", thirdErr)
	}
}

// --- 5. Redis distributed lock & fallback tests ---

func startFakeRedisLockServer(t *testing.T) (string, func()) {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen fake redis: %v", err)
	}
	var mu sync.Mutex
	kv := make(map[string]string)

	readRESPArray := func(r *bufio.Reader) ([]string, error) {
		line, err := r.ReadString('\n')
		if err != nil {
			return nil, err
		}
		line = strings.TrimRight(line, "\r\n")
		if !strings.HasPrefix(line, "*") {
			return nil, fmt.Errorf("unexpected RESP: %q", line)
		}
		n, err := strconv.Atoi(line[1:])
		if err != nil {
			return nil, err
		}
		args := make([]string, 0, n)
		for i := 0; i < n; i++ {
			lenLine, err := r.ReadString('\n')
			if err != nil {
				return nil, err
			}
			lenLine = strings.TrimRight(lenLine, "\r\n")
			sz, err := strconv.Atoi(strings.TrimPrefix(lenLine, "$"))
			if err != nil {
				return nil, err
			}
			buf := make([]byte, sz+2)
			if _, err := r.Read(buf); err != nil {
				// handle partial reads cleanly
				return nil, err
			}
			args = append(args, string(buf[:sz]))
		}
		return args, nil
	}

	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			go func(c net.Conn) {
				defer c.Close()
				r := bufio.NewReader(c)
				for {
					args, err := readRESPArray(r)
					if err != nil {
						return
					}
					if len(args) == 0 {
						continue
					}
					cmd := strings.ToUpper(args[0])
					switch cmd {
					case "HELLO":
						_, _ = c.Write([]byte("-ERR unknown command 'HELLO'\r\n"))
					case "CLIENT":
						_, _ = c.Write([]byte("+OK\r\n"))
					case "SET":
						// SET key val PX ttl NX
						key, val := args[1], args[2]
						mu.Lock()
						_, exists := kv[key]
						if !exists {
							kv[key] = val
						}
						mu.Unlock()
						if exists {
							_, _ = c.Write([]byte("$-1\r\n"))
						} else {
							_, _ = c.Write([]byte("+OK\r\n"))
						}
					case "EVALSHA":
						_, _ = c.Write([]byte("-NOSCRIPT No matching script\r\n"))
					case "EVAL":
						// EVAL script 1 key token
						if len(args) >= 5 {
							key, token := args[3], args[4]
							mu.Lock()
							deleted := 0
							if kv[key] == token {
								delete(kv, key)
								deleted = 1
							}
							mu.Unlock()
							_, _ = fmt.Fprintf(c, ":%d\r\n", deleted)
						} else {
							_, _ = c.Write([]byte(":0\r\n"))
						}
					default:
						_, _ = c.Write([]byte("+OK\r\n"))
					}
				}
			}(conn)
		}
	}()

	return ln.Addr().String(), func() { _ = ln.Close() }
}

func TestOrdoroSchedulerRedisDistributedLockAndFallback(t *testing.T) {
	addr, closeSrv := startFakeRedisLockServer(t)
	defer closeSrv()

	rdb := redis.NewClient(&redis.Options{Addr: addr, Protocol: 2, MaxRetries: 0})
	defer rdb.Close()

	// Two independent scheduler instances sharing the same Redis server
	s1 := &OrdoroScheduler{rdb: rdb, lockTTL: 10 * time.Second, memLocks: make(map[int64]bool)}
	s2 := &OrdoroScheduler{rdb: rdb, lockTTL: 10 * time.Second, memLocks: make(map[int64]bool)}

	unlock1, err := s1.acquireAccountLock(context.Background(), 42)
	if err != nil {
		t.Fatalf("s1 failed to acquire Redis lock: %v", err)
	}
	if _, err := s2.acquireAccountLock(context.Background(), 42); !errors.Is(err, ErrOrdoroSyncAlreadyRunning) {
		t.Fatalf("s2 should be blocked by Redis distributed lock, got %v", err)
	}
	unlock1()

	// After s1 releases via Lua script, s2 must acquire cleanly
	unlock2, err := s2.acquireAccountLock(context.Background(), 42)
	if err != nil {
		t.Fatalf("s2 should acquire lock after s1 release, got %v", err)
	}
	unlock2()

	// Close Redis server -> fallback to in-memory lock still works and prevents same-process overlap
	closeSrv()
	unlockFallback, err := s1.acquireAccountLock(context.Background(), 42)
	if err != nil {
		t.Fatalf("expected graceful in-memory fallback when Redis is down, got %v", err)
	}
	if _, err := s1.acquireAccountLock(context.Background(), 42); !errors.Is(err, ErrOrdoroSyncAlreadyRunning) {
		t.Fatalf("expected in-memory fallback lock to block overlap, got %v", err)
	}
	unlockFallback()
}

// --- 6. Error backoff, panic recovery, history pruning, and notifications ---

func TestOrdoroSchedulerFailureBackoffPanicRecoveryAndNotifications(t *testing.T) {
	store := newMemOrdoroSyncStore()
	notifs := &memNotifStore{}
	checker := &memAccessChecker{admins: map[int64]bool{1: true}}

	cfg := model.DefaultTradeOrdoroAutoSyncConfig()
	cfg.AutoSyncEnabled = true
	cfg.SyncIntervalMinutes = 15
	cfg.NotifyOnSync = true
	store.putAccount(&model.TradeOrdoroAccountAutoSync{
		UserID: 2, Username: "alice", CompanyName: "PLC Direct", AccountEnabled: true, Config: cfg,
	})

	now := time.Date(2026, 12, 24, 12, 0, 0, 0, time.UTC)
	s := newTestOrdoroScheduler(store, checker, notifs)
	s.nowFn = func() time.Time { return now }
	var hookCalls atomic.Int32
	s.SetNotificationHook(func(ids []int64) {
		hookCalls.Add(1)
	})

	// Failure 1 -> consecutive_failures=1, next_sync_at=+30m, 1st failure notification sent
	s.syncExecFn = func(ctx context.Context, acct *model.TradeOrdoroAccountAutoSync) (*ordoroSyncExecutionResult, error) {
		return nil, errors.New("Ordoro API 503 unavailable")
	}
	run1, err := s.RunAccountSync(context.Background(), 2, nil, model.OrdoroSyncTriggerScheduled)
	if err == nil || run1 == nil || run1.Status != model.OrdoroSyncStatusError {
		t.Fatalf("expected error run 1, got run=%+v err=%v", run1, err)
	}
	acct, _ := store.GetOrdoroAutoSyncAccount(2)
	if acct.Status.ConsecutiveFailures != 1 || acct.Status.NextSyncAt == nil || !acct.Status.NextSyncAt.Equal(now.Add(30*time.Minute)) {
		t.Fatalf("after 1st failure: failures=%d next=%v", acct.Status.ConsecutiveFailures, acct.Status.NextSyncAt)
	}
	if len(notifs.notifications) != 1 {
		t.Fatalf("expected 1 failure notification after 1st failure, got %d", len(notifs.notifications))
	}

	// Failure 2 via panic -> recovered safely, consecutive_failures=2, next_sync_at=+60m, no duplicate spam notification
	s.syncExecFn = func(ctx context.Context, acct *model.TradeOrdoroAccountAutoSync) (*ordoroSyncExecutionResult, error) {
		panic("unexpected nil pointer in remote response")
	}
	run2, err := s.RunAccountSync(context.Background(), 2, nil, model.OrdoroSyncTriggerScheduled)
	if err == nil || run2 == nil || run2.Status != model.OrdoroSyncStatusError || !strings.Contains(run2.ErrorMessage, "内部异常") {
		t.Fatalf("expected recovered panic error run 2, got run=%+v err=%v", run2, err)
	}
	acct, _ = store.GetOrdoroAutoSyncAccount(2)
	if acct.Status.ConsecutiveFailures != 2 || !acct.Status.NextSyncAt.Equal(now.Add(60*time.Minute)) {
		t.Fatalf("after 2nd failure: failures=%d next=%v", acct.Status.ConsecutiveFailures, acct.Status.NextSyncAt)
	}
	if len(notifs.notifications) != 1 {
		t.Fatalf("expected no spam notification on 2nd failure, got %d", len(notifs.notifications))
	}

	// Failure 3 -> consecutive_failures=3, sends 3rd failure alert
	s.syncExecFn = func(ctx context.Context, acct *model.TradeOrdoroAccountAutoSync) (*ordoroSyncExecutionResult, error) {
		return nil, errors.New("still down")
	}
	_, _ = s.RunAccountSync(context.Background(), 2, nil, model.OrdoroSyncTriggerScheduled)
	if len(notifs.notifications) != 2 {
		t.Fatalf("expected alert on 3rd consecutive failure, got %d", len(notifs.notifications))
	}

	// Recovery run with imported + tracking synced orders -> resets consecutive_failures=0, next_sync_at=+15m, sends success notification
	s.syncExecFn = func(ctx context.Context, acct *model.TradeOrdoroAccountAutoSync) (*ordoroSyncExecutionResult, error) {
		return &ordoroSyncExecutionResult{
			FetchedCount:        10,
			ImportedCount:       2,
			UpdatedCount:        1,
			TrackingSyncedCount: 1,
			SkippedCount:        7,
			ImportedOrderNos:    []string{"FT-001", "FT-002"},
			TrackingOrderNos:    []string{"FT-003"},
		}, nil
	}
	run4, err := s.RunAccountSync(context.Background(), 2, nil, model.OrdoroSyncTriggerScheduled)
	if err != nil || run4.Status != model.OrdoroSyncStatusSuccess {
		t.Fatalf("expected recovery success run, got run=%+v err=%v", run4, err)
	}
	acct, _ = store.GetOrdoroAutoSyncAccount(2)
	if acct.Status.ConsecutiveFailures != 0 || !acct.Status.NextSyncAt.Equal(now.Add(15*time.Minute)) {
		t.Fatalf("after recovery: failures=%d next=%v", acct.Status.ConsecutiveFailures, acct.Status.NextSyncAt)
	}
	if acct.Status.LastSyncSummary.ImportedCount != 2 || acct.Status.LastSyncSummary.TrackingSyncedCount != 1 {
		t.Fatalf("unexpected last_sync_summary: %+v", acct.Status.LastSyncSummary)
	}
	if len(notifs.notifications) != 3 {
		t.Fatalf("expected success notification after recovery, got %d", len(notifs.notifications))
	}

	// Zero-change run must NOT spam notifications, and retention pruning keeps <= 5 runs
	s.syncExecFn = func(ctx context.Context, acct *model.TradeOrdoroAccountAutoSync) (*ordoroSyncExecutionResult, error) {
		return &ordoroSyncExecutionResult{FetchedCount: 5, SkippedCount: 5}, nil
	}
	for i := 0; i < 4; i++ {
		if _, err := s.RunAccountSync(context.Background(), 2, nil, model.OrdoroSyncTriggerScheduled); err != nil {
			t.Fatalf("zero-change run %d failed: %v", i, err)
		}
	}
	if len(notifs.notifications) != 3 {
		t.Fatalf("zero-change runs must not create notifications, got %d", len(notifs.notifications))
	}
	// Partial progress returned alongside a timeout error must be preserved on run + account summary + TouchOrdoroImport
	store.touchCount[2] = 0
	s.syncExecFn = func(ctx context.Context, acct *model.TradeOrdoroAccountAutoSync) (*ordoroSyncExecutionResult, error) {
		return &ordoroSyncExecutionResult{
			FetchedCount:        6,
			ImportedCount:       2,
			UpdatedCount:        1,
			TrackingSyncedCount: 1,
			SkippedCount:        2,
			Details: model.TradeOrdoroSyncRunDetails{
				Items: []model.TradeOrdoroSyncRunItem{
					{OrderNumber: "1-1-90001", OrderNo: "FT-90001", Action: "import", Status: "imported"},
				},
			},
		}, context.DeadlineExceeded
	}
	timeoutRun, timeoutErr := s.RunAccountSync(context.Background(), 2, nil, model.OrdoroSyncTriggerManual)
	if !errors.Is(timeoutErr, context.DeadlineExceeded) || timeoutRun == nil {
		t.Fatalf("expected deadline exceeded error with run, got run=%+v err=%v", timeoutRun, timeoutErr)
	}
	if timeoutRun.Status != model.OrdoroSyncStatusError || timeoutRun.ImportedCount != 2 || timeoutRun.TrackingSyncedCount != 1 || timeoutRun.FetchedCount != 6 || len(timeoutRun.Details.Items) != 1 {
		t.Fatalf("partial metrics/details lost on timeout error: %+v", timeoutRun)
	}
	if store.touchCount[2] != 1 {
		t.Fatalf("expected TouchOrdoroImport to run when partial orders committed before timeout, got %d", store.touchCount[2])
	}

	runs, total, _ := store.ListOrdoroSyncRuns(model.TradeOrdoroSyncRunFilter{AccountUserID: 2, Page: 1, Size: 20})
	if total != 5 || len(runs) != 5 {
		t.Fatalf("expected history pruned to retention=5, got total=%d len=%d", total, len(runs))
	}
}

// --- 7. Permissions, impersonation, manual trigger when paused, and overview isolation ---

func TestOrdoroSchedulerPermissionsImpersonationAndOverview(t *testing.T) {
	store := newMemOrdoroSyncStore()
	notifs := &memNotifStore{}
	checker := &memAccessChecker{
		admins:          map[int64]bool{1: true},
		bosses:          map[int64]bool{9: true},
		canCreateOrders: map[int64]bool{2: true, 3: false},
	}
	cfg := model.DefaultTradeOrdoroAutoSyncConfig()
	cfg.AutoSyncEnabled = false
	store.putAccount(&model.TradeOrdoroAccountAutoSync{UserID: 2, Username: "alice", CompanyName: "Co A", AccountEnabled: true, Config: cfg})
	store.putAccount(&model.TradeOrdoroAccountAutoSync{UserID: 3, Username: "buyer", CompanyName: "Co B", AccountEnabled: true, Config: cfg})

	now := time.Date(2026, 12, 24, 15, 0, 0, 0, time.UTC)
	s := newTestOrdoroScheduler(store, checker, notifs)
	s.nowFn = func() time.Time { return now }
	s.syncExecFn = func(ctx context.Context, acct *model.TradeOrdoroAccountAutoSync) (*ordoroSyncExecutionResult, error) {
		return &ordoroSyncExecutionResult{FetchedCount: 2, TrackingSyncedCount: 1, UpdatedCount: 1}, nil
	}

	// Non-admin cannot view or update another user's config
	if _, err := s.GetAutoSyncState(2, 2, 3, false, true, 10); !errors.Is(err, ErrOrdoroSyncForbidden) {
		t.Fatalf("non-admin cross-user GET should return ErrOrdoroSyncForbidden, got %v", err)
	}
	if _, err := s.UpdateAutoSyncConfig(2, 2, false, true, &model.UpdateTradeOrdoroAutoSyncRequest{UserID: 3, AutoSyncEnabled: ordoroBoolPtr(true)}); !errors.Is(err, ErrOrdoroSyncForbidden) {
		t.Fatalf("non-admin cross-user PUT should return ErrOrdoroSyncForbidden, got %v", err)
	}

	// Read-only impersonation cannot PUT or TriggerManualSync
	if _, err := s.UpdateAutoSyncConfig(2, 5, true, false, &model.UpdateTradeOrdoroAutoSyncRequest{AutoSyncEnabled: ordoroBoolPtr(true)}); !errors.Is(err, ErrOrdoroSyncForbidden) {
		t.Fatalf("read-only impersonation PUT must fail with ErrOrdoroSyncForbidden, got %v", err)
	}
	if _, err := s.TriggerManualSync(context.Background(), 2, 5, 0, true, false); !errors.Is(err, ErrOrdoroSyncForbidden) {
		t.Fatalf("read-only impersonation POST run must fail with ErrOrdoroSyncForbidden, got %v", err)
	}
	// Read-only impersonation CAN read state and sees can_edit=false
	roState, err := s.GetAutoSyncState(2, 5, 0, true, false, 10)
	if err != nil || roState.CanEdit {
		t.Fatalf("read-only impersonation GET should succeed with can_edit=false, got state=%+v err=%v", roState, err)
	}

	// Account without CanCreateOrders cannot enable auto_import_orders
	if _, err := s.UpdateAutoSyncConfig(3, 3, false, true, &model.UpdateTradeOrdoroAutoSyncRequest{
		AutoSyncEnabled:  ordoroBoolPtr(true),
		AutoImportOrders: ordoroBoolPtr(true),
	}); !errors.Is(err, ErrOrdoroSyncForbidden) {
		t.Fatalf("user without CanCreateOrders must be blocked from enabling auto_import_orders, got %v", err)
	}

	// Manual trigger works even when auto_sync_enabled=false and keeps next_sync_at=nil
	manualRes, err := s.TriggerManualSync(context.Background(), 2, 2, 0, false, true)
	if err != nil || manualRes.Run == nil || manualRes.Run.TriggerType != model.OrdoroSyncTriggerManual {
		t.Fatalf("manual sync failed: res=%+v err=%v", manualRes, err)
	}
	if manualRes.State.Status.NextSyncAt != nil {
		t.Fatalf("manual sync while auto_sync_enabled=false must keep next_sync_at=nil, got %v", manualRes.State.Status.NextSyncAt)
	}

	// Enabling auto-sync recalculates next_sync_at
	enabledState, err := s.UpdateAutoSyncConfig(2, 2, false, true, &model.UpdateTradeOrdoroAutoSyncRequest{
		AutoSyncEnabled:     ordoroBoolPtr(true),
		SyncIntervalMinutes: ordoroIntPtr(20),
	})
	if err != nil || enabledState.Status.NextSyncAt == nil || !enabledState.Status.NextSyncAt.Equal(now.Add(20*time.Minute)) {
		t.Fatalf("enabling auto-sync should schedule next_sync_at=+20m, got %+v err=%v", enabledState, err)
	}

	// Overview: forbidden for regular user, allowed for admin & trade boss
	if _, err := s.GetOverview(2, 2); !errors.Is(err, ErrOrdoroSyncForbidden) {
		t.Fatalf("regular user must be denied overview, got %v", err)
	}
	bossOverview, err := s.GetOverview(9, 9)
	if err != nil || bossOverview.TotalAccounts != 2 || bossOverview.AutoSyncEnabledAccounts != 1 {
		t.Fatalf("boss overview mismatch: %+v err=%v", bossOverview, err)
	}
	adminOverview, err := s.GetOverview(1, 1)
	if err != nil || adminOverview.TotalAccounts != 2 {
		t.Fatalf("admin overview mismatch: %+v err=%v", adminOverview, err)
	}
}

// --- 8. Background ticker loop & graceful context shutdown ---

func TestOrdoroSchedulerStartRunsDueAccountAndStopsGracefully(t *testing.T) {
	store := newMemOrdoroSyncStore()
	notifs := &memNotifStore{}
	checker := &memAccessChecker{admins: map[int64]bool{1: true}}

	cfg := model.DefaultTradeOrdoroAutoSyncConfig()
	cfg.AutoSyncEnabled = true
	cfg.SyncIntervalMinutes = 15
	past := time.Now().Add(-1 * time.Minute)
	store.putAccount(&model.TradeOrdoroAccountAutoSync{
		UserID: 2, Username: "alice", CompanyName: "Co A", AccountEnabled: true,
		Config: cfg,
		Status: model.TradeOrdoroAutoSyncStatus{
			LastSyncStatus: model.OrdoroSyncStatusIdle,
			NextSyncAt:     &past,
		},
	})

	s := newTestOrdoroScheduler(store, checker, notifs)
	ran := make(chan struct{}, 1)
	s.syncExecFn = func(ctx context.Context, acct *model.TradeOrdoroAccountAutoSync) (*ordoroSyncExecutionResult, error) {
		select {
		case ran <- struct{}{}:
		default:
		}
		return &ordoroSyncExecutionResult{FetchedCount: 1, SkippedCount: 1}, nil
	}

	ctx, cancel := context.WithCancel(context.Background())
	stopped := make(chan struct{})
	go func() {
		s.Start(ctx)
		close(stopped)
	}()

	select {
	case <-ran:
	case <-time.After(2 * time.Second):
		cancel()
		t.Fatal("scheduler did not execute due account")
	}

	cancel()
	select {
	case <-stopped:
	case <-time.After(2 * time.Second):
		t.Fatal("scheduler did not shut down gracefully on context cancel")
	}

	if store.recoverCalls != 1 {
		t.Fatalf("expected startup stale-state recovery to run once, got %d", store.recoverCalls)
	}
}

// --- 9. End-to-end Ordoro HTTP payload parsing + tracking auto-sync + freight preservation ---

func TestOrdoroAutoSyncClientPayloadParsingAndTrackingSyncCheck(t *testing.T) {
	payload := `{
		"count": 4,
		"order": [
			{
				"order_number": "1-1-50001",
				"order_placed_date": "2026-12-23T08:00:00Z",
				"status": "awaiting_fulfillment",
				"payment_status": "paid",
				"internal_notes": "$882.00",
				"shipping_address": {"company": "Acme Plant", "country": "US"},
				"lines": [{"sku": "6ES7214-1AG40-0XB0", "product_name": "Siemens PLC", "quantity": 2}],
				"sales_channel": {"id": 100},
				"shipping_info": {}
			},
			{
				"order_number": "1-1-50002",
				"order_placed_date": "2026-12-23T07:00:00Z",
				"status": "pending_payment",
				"internal_notes": "$420.00",
				"shipping_address": {"company": "Unpaid Co", "country": "US"},
				"lines": [{"sku": "SKU-UNPAID", "quantity": 1}],
				"sales_channel": {"id": 100},
				"shipping_info": {}
			},
			{
				"order_number": "1-1-50003",
				"order_placed_date": "2026-12-22T07:00:00Z",
				"status": "awaiting_fulfillment",
				"tags": [{"text": "On Hold"}],
				"internal_notes": "$500.00",
				"shipping_address": {"company": "Hold Co", "country": "US"},
				"lines": [{"sku": "SKU-HOLD", "quantity": 1}],
				"sales_channel": {"id": 100},
				"shipping_info": {}
			},
			{
				"order_number": "1-1-50004",
				"order_placed_date": "2026-12-20T07:00:00Z",
				"status": "shipped",
				"internal_notes": "$1,050.00",
				"shipping_address": {"company": "Tracked Co", "country": "DE"},
				"lines": [{"sku": "SKU-TRK", "quantity": 1}],
				"sales_channel": {"id": 100},
				"shipping_info": {
					"tracking_number": "4993649988",
					"carrier_name": "dhl_express",
					"ship_date": "2026-12-23T12:00:00Z"
				}
			}
		]
	}`

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v3/order":
			_, _ = w.Write([]byte(payload))
		case "/cart/":
			_, _ = w.Write([]byte(`{"cart":[{"id":100,"name":"PLC Direct LLC"}]}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	client := newOrdoroClient(srv.URL, "k", "s")
	client.http = srv.Client()
	svc := &TradeService{}
	rawOrders, rows, total, _, err := svc.fetchOrdoroOrdersWithRows(context.Background(), client, time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC))
	if err != nil || total != 4 || len(rows) != 4 || len(rawOrders) != 4 {
		t.Fatalf("fetchOrdoroOrdersWithRows failed: total=%d rows=%d err=%v", total, len(rows), err)
	}

	// Order 1: paid awaiting_fulfillment -> eligible & routes directly to purchase
	if ok, reason := EvaluateOrdoroAutoImportEligibility(rawOrders[0], rows[0]); !ok {
		t.Fatalf("order 1-1-50001 should be eligible, got %s", reason)
	}
	confirmed, stage := resolveOrdoroImportStage(rows[0].Status, model.TradeModules{Quotation: true, Purchase: true})
	if !confirmed || stage != model.TradeStagePurchase {
		t.Fatalf("order 1-1-50001 stage = %v/%q, want true/purchase", confirmed, stage)
	}

	// Order 2: pending_payment -> strictly blocked
	if ok, _ := EvaluateOrdoroAutoImportEligibility(rawOrders[1], rows[1]); ok {
		t.Fatal("order 1-1-50002 (pending_payment) must be blocked")
	}

	// Order 3: On Hold tag -> strictly blocked
	if ok, _ := EvaluateOrdoroAutoImportEligibility(rawOrders[2], rows[2]); ok {
		t.Fatal("order 1-1-50003 (On Hold tag) must be blocked")
	}

	// Order 4: matched against existing ERP order missing DHL tracking -> sync_tracking & freight preserved
	existingERP := model.TradeImportedOrder{
		ID: 504, OrderNo: "FT-20261220-000504", Stage: model.TradeStageShipment,
		Dealt: true, ShippingStatus: "待订舱", ParcelCount: 0,
	}
	applyOrdoroExisting(&rows[3], existingERP)
	if rows[3].Action != model.TradeOrdoroActionSyncTracking {
		t.Fatalf("order 1-1-50004 expected action=sync_tracking, got %q", rows[3].Action)
	}
	shipDate := time.Date(2026, 12, 23, 0, 0, 0, 0, time.UTC)
	existingShip := &model.TradeShipment{
		ForwarderHub:           "深圳货代",
		ActualFreightCurrency:  "CNY",
		ActualFreightAmount:    880,
		ActualFreightToCNYRate: 1,
	}
	parcels, summary := mergeOrdoroParcel(nil, existingShip, nil, rows[3].Carrier, rows[3].TrackingNumber, &shipDate)
	if len(parcels) != 1 || parcels[0].Carrier != "DHL" || parcels[0].TrackingNo != "4993649988" || summary.ActualFreightAmount != 880 {
		t.Fatalf("tracking auto-sync failed to preserve freight or sync DHL: parcels=%+v summary=%+v", parcels, summary)
	}
}
