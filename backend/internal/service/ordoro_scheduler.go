package service

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math"
	"net/http"
	"regexp"
	"runtime/debug"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"

	"yaerp/internal/model"
	"yaerp/internal/repo"
)

var (
	ErrOrdoroSyncForbidden      = errors.New("没有操作该 Ordoro 自动同步配置的权限")
	ErrOrdoroSyncAlreadyRunning = errors.New("该账号的 Ordoro 同步任务正在执行中，请稍候查看结果")
	ErrOrdoroSyncNotConfigured  = errors.New("该账号尚未开通或未启用 Ordoro")
	ErrOrdoroSyncInvalidConfig  = errors.New("Ordoro 自动同步配置参数无效")
)

const (
	ordoroSyncDefaultTickInterval   = 30 * time.Second
	ordoroSyncDefaultStartupDelay   = 15 * time.Second
	ordoroSyncDefaultAccountTimeout = 3 * time.Minute
	ordoroSyncDefaultLockTTL        = 4 * time.Minute
	ordoroSyncDefaultMaxConcurrent  = 3
	ordoroSyncDefaultRetentionRuns  = 100
	ordoroSyncMaxDetailItems        = 100
	ordoroSyncBackfillOpenLimit     = 20
	ordoroSyncLockKeyPrefix         = "yaerp:ordoro:auto-sync:lock:"
)

var ordoroSyncLockReleaseScript = redis.NewScript(`
if redis.call("GET", KEYS[1]) == ARGV[1] then
	return redis.call("DEL", KEYS[1])
end
return 0
`)

var (
	ordoroUnpaidNotePattern = regexp.MustCompile(
		`(?i)(?:\b(?:unpaid|not\s+paid|pending\s+payment|awaiting\s+payment|payment\s+pending|no\s+payment|on\s+hold|do\s+not\s+ship|do\s+not\s+order|refunded|voided|chargeback)\b|未付款|未支付|待付款|未收款|未到账|尚未付款|尚未收款|先不采|暂不采|暂不发货|不要采购|不要发货|已退款)`,
	)
	ordoroPaidStatusAllowList = map[string]bool{
		"paid":      true,
		"settled":   true,
		"completed": true,
		"captured":  true,
		"succeeded": true,
	}
	ordoroAutoImportAllowedOrderStatuses = map[string]bool{
		"shipped":                true,
		"awaiting_fulfillment":   true,
		"dropshipment_requested": true,
	}
	ordoroUnpaidTagTokens = []string{
		"unpaid", "not paid", "not_paid", "pending payment", "pending_payment",
		"awaiting payment", "awaiting_payment", "payment pending", "payment_pending",
		"no payment", "on hold", "on_hold", "hold", "refunded", "voided",
		"未付款", "未支付", "待付款", "未收款", "未到账", "暂缓", "挂起",
	}
)

type ordoroSyncStore interface {
	GetOrdoroAutoSyncAccount(userID int64) (*model.TradeOrdoroAccountAutoSync, error)
	ListOrdoroAutoSyncAccounts() ([]model.TradeOrdoroAccountAutoSync, error)
	ListDueOrdoroAutoSyncAccounts(now time.Time, limit int) ([]model.TradeOrdoroAccountAutoSync, error)
	UpdateOrdoroAutoSyncConfig(userID int64, cfg model.TradeOrdoroAutoSyncConfig, nextSyncAt *time.Time, resetFailures bool, actorID int64) error
	MarkOrdoroSyncRunning(userID int64) error
	UpdateOrdoroSyncResult(userID int64, finishedAt time.Time, status, errMsg string, summary model.TradeOrdoroSyncSummary, nextSyncAt *time.Time, consecutiveFailures int) error
	RecoverStaleOrdoroSyncStates(staleBefore time.Time) (int64, error)
	CreateOrdoroSyncRun(run *model.TradeOrdoroSyncRun) error
	FinishOrdoroSyncRun(run *model.TradeOrdoroSyncRun) error
	ListOrdoroSyncRuns(filter model.TradeOrdoroSyncRunFilter) ([]model.TradeOrdoroSyncRun, int64, error)
	PruneOrdoroSyncRuns(accountUserID int64, keepLatest int) error
	ListOpenOrdoroOrdersMissingTracking(accountUserID int64, limit int) ([]model.TradeImportedOrder, error)
	TouchOrdoroImport(userID int64) error
}

type ordoroNotificationStore interface {
	CreateNotifications(userIDs []int64, n model.UserNotification) ([]int64, error)
}

type ordoroUserLookup interface {
	GetByID(id int64) (*model.User, error)
}

type ordoroAccessChecker interface {
	isAdmin(userID int64) (bool, error)
	loadTradeUserAccess(userID int64) (*tradeUserAccess, error)
}

type ordoroSyncExecutionResult struct {
	FetchedCount        int
	ImportedCount       int
	UpdatedCount        int
	TrackingSyncedCount int
	SkippedCount        int
	ErrorCount          int
	ErrorMessage        string
	Details             model.TradeOrdoroSyncRunDetails
	ImportedOrderNos    []string
	TrackingOrderNos    []string
}

// OrdoroScheduler runs periodic and on-demand Ordoro auto-sync jobs across all
// configured accounts with Redis distributed locking (and in-memory fallback),
// per-account timeouts, exponential failure backoff, and bounded run history.
type OrdoroScheduler struct {
	tradeSvc         *TradeService
	accessChecker    ordoroAccessChecker
	store            ordoroSyncStore
	userRepo         ordoroUserLookup
	automationRepo   ordoroNotificationStore
	rdb              *redis.Client
	notificationHook func([]int64)

	tickInterval     time.Duration
	startupDelay     time.Duration
	accountTimeout   time.Duration
	lockTTL          time.Duration
	maxConcurrent    int
	retentionPerAcct int

	memLocksMu sync.Mutex
	memLocks   map[int64]bool

	nowFn      func() time.Time
	syncExecFn func(ctx context.Context, account *model.TradeOrdoroAccountAutoSync) (*ordoroSyncExecutionResult, error)
}

// NewOrdoroScheduler constructs an OrdoroScheduler wired to production repos.
func NewOrdoroScheduler(
	tradeSvc *TradeService,
	tradeRepo *repo.TradeRepo,
	userRepo *repo.UserRepo,
	automationRepo *repo.AutomationRepo,
	rdb *redis.Client,
) *OrdoroScheduler {
	var checker ordoroAccessChecker
	if tradeSvc != nil {
		checker = tradeSvc
	}
	var store ordoroSyncStore
	if tradeRepo != nil {
		store = tradeRepo
	}
	var userLookup ordoroUserLookup
	if userRepo != nil {
		userLookup = userRepo
	}
	var notifStore ordoroNotificationStore
	if automationRepo != nil {
		notifStore = automationRepo
	}
	s := &OrdoroScheduler{
		tradeSvc:         tradeSvc,
		accessChecker:    checker,
		store:            store,
		userRepo:         userLookup,
		automationRepo:   notifStore,
		rdb:              rdb,
		tickInterval:     ordoroSyncDefaultTickInterval,
		startupDelay:     ordoroSyncDefaultStartupDelay,
		accountTimeout:   ordoroSyncDefaultAccountTimeout,
		lockTTL:          ordoroSyncDefaultLockTTL,
		maxConcurrent:    ordoroSyncDefaultMaxConcurrent,
		retentionPerAcct: ordoroSyncDefaultRetentionRuns,
		memLocks:         make(map[int64]bool),
		nowFn:            time.Now,
	}
	s.syncExecFn = s.executeAccountSync
	return s
}

func (s *OrdoroScheduler) SetNotificationHook(hook func([]int64)) {
	s.notificationHook = hook
}

func (s *OrdoroScheduler) now() time.Time {
	if s.nowFn != nil {
		return s.nowFn()
	}
	return time.Now()
}

// ClampOrdoroSyncInterval enforces the safe [5, 1440] minute window.
func ClampOrdoroSyncInterval(minutes int) int {
	if minutes <= 0 {
		return model.OrdoroSyncDefaultIntervalMinutes
	}
	if minutes < model.OrdoroSyncMinIntervalMinutes {
		return model.OrdoroSyncMinIntervalMinutes
	}
	if minutes > model.OrdoroSyncMaxIntervalMinutes {
		return model.OrdoroSyncMaxIntervalMinutes
	}
	return minutes
}

// ClampOrdoroLookbackDays enforces the safe [1, 365] day window.
func ClampOrdoroLookbackDays(days int) int {
	if days <= 0 {
		return model.OrdoroSyncDefaultLookbackDays
	}
	if days < model.OrdoroSyncMinLookbackDays {
		return model.OrdoroSyncMinLookbackDays
	}
	if days > model.OrdoroSyncMaxLookbackDays {
		return model.OrdoroSyncMaxLookbackDays
	}
	return days
}

// ValidateOrdoroAutoSyncUpdate merges partial updates into current config and
// strictly validates all bounds before persisting.
func ValidateOrdoroAutoSyncUpdate(
	current model.TradeOrdoroAutoSyncConfig,
	req *model.UpdateTradeOrdoroAutoSyncRequest,
) (model.TradeOrdoroAutoSyncConfig, error) {
	if req == nil {
		return current, fmt.Errorf("%w：配置内容不能为空", ErrOrdoroSyncInvalidConfig)
	}
	next := current
	if next.SyncIntervalMinutes == 0 {
		next.SyncIntervalMinutes = model.OrdoroSyncDefaultIntervalMinutes
	}
	if next.LookbackDays == 0 {
		next.LookbackDays = model.OrdoroSyncDefaultLookbackDays
	}
	if strings.TrimSpace(next.CustomerMode) == "" {
		next.CustomerMode = model.TradeOrdoroCustomerChannel
	}

	if req.AutoSyncEnabled != nil {
		next.AutoSyncEnabled = *req.AutoSyncEnabled
	}
	if req.SyncIntervalMinutes != nil {
		v := *req.SyncIntervalMinutes
		if v < model.OrdoroSyncMinIntervalMinutes || v > model.OrdoroSyncMaxIntervalMinutes {
			return current, fmt.Errorf("%w：同步间隔必须在 %d 至 %d 分钟之间",
				ErrOrdoroSyncInvalidConfig, model.OrdoroSyncMinIntervalMinutes, model.OrdoroSyncMaxIntervalMinutes)
		}
		next.SyncIntervalMinutes = v
	}
	if req.AutoImportOrders != nil {
		next.AutoImportOrders = *req.AutoImportOrders
	}
	if req.AutoSyncTracking != nil {
		next.AutoSyncTracking = *req.AutoSyncTracking
	}
	if req.LookbackDays != nil {
		v := *req.LookbackDays
		if v < model.OrdoroSyncMinLookbackDays || v > model.OrdoroSyncMaxLookbackDays {
			return current, fmt.Errorf("%w：回溯天数必须在 %d 至 %d 天之间",
				ErrOrdoroSyncInvalidConfig, model.OrdoroSyncMinLookbackDays, model.OrdoroSyncMaxLookbackDays)
		}
		next.LookbackDays = v
	}
	if req.NotifyOnSync != nil {
		next.NotifyOnSync = *req.NotifyOnSync
	}
	if req.CustomerMode != nil {
		mode := strings.TrimSpace(*req.CustomerMode)
		if mode != model.TradeOrdoroCustomerChannel && mode != model.TradeOrdoroCustomerShipTo {
			return current, fmt.Errorf("%w：客户归属方式仅支持 channel 或 ship_to", ErrOrdoroSyncInvalidConfig)
		}
		next.CustomerMode = mode
	}
	if req.FeeIncluded != nil {
		next.FeeIncluded = *req.FeeIncluded
	}
	if req.FeePercent != nil {
		v := *req.FeePercent
		if math.IsNaN(v) || math.IsInf(v, 0) || v < 0 || v > model.OrdoroSyncMaxFeePercent {
			return current, fmt.Errorf("%w：手续费比例必须在 0 至 %.0f%% 之间",
				ErrOrdoroSyncInvalidConfig, model.OrdoroSyncMaxFeePercent)
		}
		next.FeePercent = math.Round(v*100) / 100
	}
	if next.AutoSyncEnabled && !next.AutoImportOrders && !next.AutoSyncTracking {
		return current, fmt.Errorf("%w：开启自动定时同步时，请至少启用「自动导入已付款订单」或「自动同步运单号」之一", ErrOrdoroSyncInvalidConfig)
	}
	next.SyncIntervalMinutes = ClampOrdoroSyncInterval(next.SyncIntervalMinutes)
	next.LookbackDays = ClampOrdoroLookbackDays(next.LookbackDays)
	return next, nil
}

// NextOrdoroSyncAt computes the next scheduled sync time with exponential
// backoff on consecutive fatal failures, capped cleanly so retries never stall
// indefinitely or hammer Ordoro.
func NextOrdoroSyncAt(now time.Time, intervalMinutes int, consecutiveFailures int) time.Time {
	base := time.Duration(ClampOrdoroSyncInterval(intervalMinutes)) * time.Minute
	if consecutiveFailures <= 0 {
		return now.Add(base)
	}
	shift := consecutiveFailures
	if shift > 4 {
		shift = 4
	}
	delay := base * time.Duration(1<<shift)
	capDelay := 6 * time.Hour
	if base > capDelay {
		capDelay = base
	}
	if capDelay > 24*time.Hour {
		capDelay = 24 * time.Hour
	}
	if delay > capDelay {
		delay = capDelay
	}
	return now.Add(delay)
}

// EvaluateOrdoroAutoImportEligibility enforces strict fail-closed safety guards
// before automatically importing an Ordoro order into ERP:
//   - NEVER imports already-matched, duplicate, trashed, or ERP-cancelled orders.
//   - NEVER imports unpaid / pending_payment / on_hold / cancelled / refunded orders.
//   - NEVER imports orders lacking a positive, unambiguous payment amount.
func EvaluateOrdoroAutoImportEligibility(order ordoroOrder, row model.TradeOrdoroRow) (bool, string) {
	if row.Skip {
		return false, firstNonEmptyTrade(row.SkipReason, "已跳过")
	}
	if row.ExistingInTrash {
		return false, "该订单曾在回收站中，自动同步不会恢复回收站旧单"
	}
	if row.ExistingOrderID > 0 && row.Action != model.TradeOrdoroActionUpgrade {
		if row.ExistingStage == model.TradeStageCancelled {
			return false, "ERP 中已取消，自动同步不会恢复人工取消的订单"
		}
		return false, firstNonEmptyTrade(row.SkipReason, "已存在对应的 ERP 订单，自动防重跳过")
	}
	if row.MatchType != "" && row.Action != model.TradeOrdoroActionUpgrade {
		return false, firstNonEmptyTrade(row.SkipReason, "已匹配到现有 ERP 订单，自动防重跳过")
	}
	if len(row.Lines) == 0 {
		return false, "订单缺少产品明细"
	}
	if strings.TrimSpace(row.PlacedDate) == "" {
		return false, "订单缺少下单日期"
	}

	status := strings.ToLower(strings.TrimSpace(firstNonEmptyTrade(order.Status, row.Status)))
	if !ordoroAutoImportAllowedOrderStatuses[status] {
		return false, fmt.Sprintf("订单状态为 %s，非允许自动导入状态，已安全跳过", firstNonEmptyTrade(status, "unknown"))
	}

	if order.Paid != nil && !*order.Paid {
		return false, "未付款订单（paid=false），已安全跳过"
	}
	for _, payStatusRaw := range []string{order.PaymentStatus, order.FinancialStatus} {
		payStatus := strings.ToLower(strings.TrimSpace(payStatusRaw))
		if payStatus == "" {
			continue
		}
		if !ordoroPaidStatusAllowList[payStatus] {
			return false, fmt.Sprintf("支付状态为 %s（非已付款），已安全跳过", payStatus)
		}
	}
	for _, tag := range order.Tags {
		tagDisplay := firstNonEmptyTrade(tag.Text, tag.Name)
		tagLower := strings.ToLower(strings.TrimSpace(tagDisplay))
		if tagLower == "" {
			continue
		}
		for _, blocked := range ordoroUnpaidTagTokens {
			if strings.Contains(tagLower, blocked) {
				return false, fmt.Sprintf("订单包含暂缓/未付款标签（%s），已安全跳过", tagDisplay)
			}
		}
	}
	if ordoroUnpaidNotePattern.MatchString(order.InternalNotes) || ordoroUnpaidNotePattern.MatchString(order.NotesFromCustomer) {
		return false, "订单备注含未付款/暂缓发货标记，已安全跳过"
	}

	amount := row.GrossAmount
	if amount <= 0 {
		amount = row.GoodsAmount
	}
	if amount <= 0 {
		return false, "未检测到有效收款金额，视为未确认付款并安全跳过"
	}
	for _, problem := range row.Problems {
		if strings.Contains(problem, "重复") || strings.Contains(problem, "多笔") || strings.Contains(problem, "没有金额") {
			return false, "订单金额存在歧义或拆分重复，需人工核对后导入"
		}
	}
	return true, ""
}

// Start runs the background Ordoro scheduled-sync ticker loop until ctx is
// cancelled, then waits for in-flight account syncs to exit cleanly.
func (s *OrdoroScheduler) Start(ctx context.Context) {
	if s == nil || s.store == nil {
		return
	}
	if ctx == nil {
		ctx = context.Background()
	}

	// Clear any accounts/runs left stuck in 'running' from an abrupt previous shutdown.
	if recovered, err := s.store.RecoverStaleOrdoroSyncStates(s.now().Add(-time.Minute)); err != nil {
		log.Printf("ordoro auto-sync: recover stale running states: %v", err)
	} else if recovered > 0 {
		log.Printf("ordoro auto-sync: recovered %d stale running state(s) on startup", recovered)
	}

	if s.startupDelay > 0 {
		timer := time.NewTimer(s.startupDelay)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-timer.C:
		}
	}

	tick := s.tickInterval
	if tick <= 0 {
		tick = ordoroSyncDefaultTickInterval
	}
	ticker := time.NewTicker(tick)
	defer ticker.Stop()

	var wg sync.WaitGroup
	s.runDueTick(ctx, &wg)

	for {
		select {
		case <-ctx.Done():
			done := make(chan struct{})
			go func() {
				wg.Wait()
				close(done)
			}()
			select {
			case <-done:
			case <-time.After(10 * time.Second):
				log.Printf("ordoro auto-sync: timed out waiting for in-flight syncs during shutdown")
			}
			return
		case <-ticker.C:
			s.runDueTick(ctx, &wg)
		}
	}
}

func (s *OrdoroScheduler) runDueTick(ctx context.Context, wg *sync.WaitGroup) {
	defer func() {
		if r := recover(); r != nil {
			log.Printf("ordoro auto-sync: panic recovered in scheduler tick: %v\n%s", r, string(debug.Stack()))
		}
	}()
	if ctx.Err() != nil {
		return
	}
	dueAccounts, err := s.store.ListDueOrdoroAutoSyncAccounts(s.now(), 20)
	if err != nil {
		log.Printf("ordoro auto-sync: query due accounts: %v", err)
		return
	}
	if len(dueAccounts) == 0 {
		return
	}
	maxConc := s.maxConcurrent
	if maxConc <= 0 {
		maxConc = ordoroSyncDefaultMaxConcurrent
	}
	sem := make(chan struct{}, maxConc)
	for _, acct := range dueAccounts {
		if ctx.Err() != nil {
			return
		}
		accountID := acct.UserID
		select {
		case sem <- struct{}{}:
		case <-ctx.Done():
			return
		}
		wg.Add(1)
		go func(uid int64) {
			defer wg.Done()
			defer func() { <-sem }()
			defer func() {
				if r := recover(); r != nil {
					log.Printf("ordoro auto-sync: panic recovered for account %d: %v\n%s", uid, r, string(debug.Stack()))
				}
			}()
			_, runErr := s.RunAccountSync(ctx, uid, nil, model.OrdoroSyncTriggerScheduled)
			if runErr != nil && !errors.Is(runErr, ErrOrdoroSyncAlreadyRunning) {
				log.Printf("ordoro auto-sync: scheduled run for account %d finished with error: %v", uid, runErr)
			}
		}(accountID)
	}
}

func (s *OrdoroScheduler) isLocallyLocked(accountUserID int64) bool {
	s.memLocksMu.Lock()
	defer s.memLocksMu.Unlock()
	return s.memLocks[accountUserID]
}

// acquireAccountLock guarantees mutual exclusion per Ordoro account using an
// in-process lock paired with a Redis SET NX EX distributed lock (gracefully
// falling back to the in-process lock if Redis is nil or transiently unavailable).
func (s *OrdoroScheduler) acquireAccountLock(ctx context.Context, accountUserID int64) (func(), error) {
	s.memLocksMu.Lock()
	if s.memLocks[accountUserID] {
		s.memLocksMu.Unlock()
		return nil, ErrOrdoroSyncAlreadyRunning
	}
	s.memLocks[accountUserID] = true
	s.memLocksMu.Unlock()

	releaseMem := func() {
		s.memLocksMu.Lock()
		delete(s.memLocks, accountUserID)
		s.memLocksMu.Unlock()
	}

	if s.rdb == nil {
		return releaseMem, nil
	}

	key := fmt.Sprintf("%s%d", ordoroSyncLockKeyPrefix, accountUserID)
	token := uuid.NewString()
	ttl := s.lockTTL
	if ttl <= 0 {
		ttl = ordoroSyncDefaultLockTTL
	}
	lockCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	acquired, err := s.rdb.SetNX(lockCtx, key, token, ttl).Result()
	if err != nil {
		// Safe fallback to in-memory lock when Redis is transiently unreachable.
		log.Printf("ordoro auto-sync: redis SetNX failed for account %d, using in-memory lock fallback: %v", accountUserID, err)
		return releaseMem, nil
	}
	if !acquired {
		releaseMem()
		return nil, ErrOrdoroSyncAlreadyRunning
	}

	return func() {
		relCtx, relCancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer relCancel()
		if err := ordoroSyncLockReleaseScript.Run(relCtx, s.rdb, []string{key}, token).Err(); err != nil && !errors.Is(err, redis.Nil) {
			log.Printf("ordoro auto-sync: redis unlock failed for account %d: %v", accountUserID, err)
		}
		releaseMem()
	}, nil
}

// RunAccountSync executes one locked sync run (scheduled or manual) for a
// specific Ordoro account, persists history & runtime status, applies backoff
// on failure, prunes history, and sends optional notifications.
func (s *OrdoroScheduler) RunAccountSync(
	ctx context.Context,
	accountUserID int64,
	triggeredBy *int64,
	triggerType string,
) (*model.TradeOrdoroSyncRun, error) {
	if s == nil || s.store == nil {
		return nil, fmt.Errorf("Ordoro 同步调度器未初始化")
	}
	if ctx == nil {
		ctx = context.Background()
	}
	if triggerType != model.OrdoroSyncTriggerManual {
		triggerType = model.OrdoroSyncTriggerScheduled
	}

	unlock, err := s.acquireAccountLock(ctx, accountUserID)
	if err != nil {
		return nil, err
	}
	defer unlock()

	acct, err := s.store.GetOrdoroAutoSyncAccount(accountUserID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrOrdoroSyncNotConfigured
	}
	if err != nil {
		return nil, err
	}
	if !acct.AccountEnabled {
		return nil, ErrOrdoroSyncNotConfigured
	}
	if triggerType == model.OrdoroSyncTriggerScheduled && !acct.Config.AutoSyncEnabled {
		return nil, nil
	}
	if !acct.Config.AutoImportOrders && !acct.Config.AutoSyncTracking {
		return nil, fmt.Errorf("%w：请至少启用「自动导入已付款订单」或「自动同步运单号」后再执行同步", ErrOrdoroSyncInvalidConfig)
	}

	startedAt := s.now()
	run := &model.TradeOrdoroSyncRun{
		AccountUserID: accountUserID,
		TriggeredBy:   triggeredBy,
		TriggerType:   triggerType,
		Status:        model.OrdoroSyncStatusRunning,
		StartedAt:     startedAt,
		Details: model.TradeOrdoroSyncRunDetails{
			Warnings: []string{},
			Items:    []model.TradeOrdoroSyncRunItem{},
		},
	}
	if err := s.store.CreateOrdoroSyncRun(run); err != nil {
		return nil, fmt.Errorf("创建同步运行记录失败：%w", err)
	}
	if err := s.store.MarkOrdoroSyncRunning(accountUserID); err != nil {
		log.Printf("ordoro auto-sync: mark account %d running failed: %v", accountUserID, err)
	}

	timeout := s.accountTimeout
	if timeout <= 0 {
		timeout = ordoroSyncDefaultAccountTimeout
	}
	execCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	var execRes *ordoroSyncExecutionResult
	var execErr error
	func() {
		defer func() {
			if r := recover(); r != nil {
				log.Printf("ordoro auto-sync: panic during account %d sync: %v\n%s", accountUserID, r, string(debug.Stack()))
				execErr = fmt.Errorf("同步执行发生内部异常：%v", r)
			}
		}()
		execRes, execErr = s.syncExecFn(execCtx, acct)
	}()

	finishedAt := s.now()
	durationMS := finishedAt.Sub(startedAt).Milliseconds()
	if durationMS < 0 {
		durationMS = 0
	}
	run.FinishedAt = &finishedAt
	run.DurationMS = durationMS

	nextFailures := acct.Status.ConsecutiveFailures
	if execRes != nil {
		run.FetchedCount = execRes.FetchedCount
		run.ImportedCount = execRes.ImportedCount
		run.UpdatedCount = execRes.UpdatedCount
		run.TrackingSyncedCount = execRes.TrackingSyncedCount
		run.SkippedCount = execRes.SkippedCount
		run.ErrorCount = execRes.ErrorCount
		run.Details = execRes.Details
	}
	if run.Details.Items == nil {
		run.Details.Items = []model.TradeOrdoroSyncRunItem{}
	}
	if execErr != nil {
		run.Status = model.OrdoroSyncStatusError
		errText := execErr.Error()
		if execRes != nil && strings.TrimSpace(execRes.ErrorMessage) != "" {
			errText = errText + "；" + execRes.ErrorMessage
		}
		run.ErrorMessage = truncateOrdoroSyncText(errText, 1000)
		if run.ErrorCount < 1 {
			run.ErrorCount = 1
		}
		nextFailures++
	} else {
		if execRes != nil {
			run.ErrorMessage = truncateOrdoroSyncText(execRes.ErrorMessage, 1000)
		}
		if run.ErrorCount > 0 {
			run.Status = model.OrdoroSyncStatusPartial
		} else {
			run.Status = model.OrdoroSyncStatusSuccess
		}
		nextFailures = 0
	}

	summary := model.TradeOrdoroSyncSummary{
		FetchedCount:        run.FetchedCount,
		ImportedCount:       run.ImportedCount,
		UpdatedCount:        run.UpdatedCount,
		TrackingSyncedCount: run.TrackingSyncedCount,
		SkippedCount:        run.SkippedCount,
		ErrorCount:          run.ErrorCount,
		DurationMS:          run.DurationMS,
	}

	var nextSyncAt *time.Time
	// Re-read current auto_sync_enabled flag in case the user toggled it while syncing.
	autoEnabled := acct.Config.AutoSyncEnabled
	intervalMinutes := acct.Config.SyncIntervalMinutes
	if latestAcct, getErr := s.store.GetOrdoroAutoSyncAccount(accountUserID); getErr == nil && latestAcct != nil {
		autoEnabled = latestAcct.Config.AutoSyncEnabled && latestAcct.AccountEnabled
		intervalMinutes = latestAcct.Config.SyncIntervalMinutes
	}
	if autoEnabled {
		t := NextOrdoroSyncAt(finishedAt, intervalMinutes, nextFailures)
		nextSyncAt = &t
	}

	if err := s.store.FinishOrdoroSyncRun(run); err != nil {
		log.Printf("ordoro auto-sync: finish run %d failed: %v", run.ID, err)
	}
	if err := s.store.UpdateOrdoroSyncResult(
		accountUserID, finishedAt, run.Status, run.ErrorMessage, summary, nextSyncAt, nextFailures,
	); err != nil {
		log.Printf("ordoro auto-sync: update account %d status failed: %v", accountUserID, err)
	}
	if run.ImportedCount+run.UpdatedCount > 0 {
		_ = s.store.TouchOrdoroImport(accountUserID)
	}
	if err := s.store.PruneOrdoroSyncRuns(accountUserID, s.retentionPerAcct); err != nil {
		log.Printf("ordoro auto-sync: prune runs for account %d failed: %v", accountUserID, err)
	}

	if acct.Config.NotifyOnSync {
		s.notifySyncOutcome(acct, run, execRes, nextFailures)
	}

	if triggeredBy != nil && *triggeredBy > 0 && s.userRepo != nil {
		if u, uErr := s.userRepo.GetByID(*triggeredBy); uErr == nil && u != nil {
			run.TriggeredByName = u.Username
		}
	}

	return run, execErr
}

func (s *OrdoroScheduler) executeAccountSync(ctx context.Context, account *model.TradeOrdoroAccountAutoSync) (*ordoroSyncExecutionResult, error) {
	if s.tradeSvc == nil {
		return nil, fmt.Errorf("外贸服务未就绪")
	}
	userID := account.UserID
	client, _, err := s.tradeSvc.ordoroClientFor(userID)
	if err != nil {
		return nil, err
	}
	access, err := s.tradeSvc.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}

	lookbackDays := ClampOrdoroLookbackDays(account.Config.LookbackDays)
	sinceDay := s.now().In(time.Local).AddDate(0, 0, -lookbackDays)
	since := time.Date(sinceDay.Year(), sinceDay.Month(), sinceDay.Day(), 0, 0, 0, 0, time.Local)

	rawOrders, rows, _, warnings, err := s.tradeSvc.fetchOrdoroOrdersWithRows(ctx, client, since)
	if err != nil {
		return nil, err
	}
	if err := s.tradeSvc.matchOrdoroRows(userID, access, rows); err != nil {
		return nil, err
	}

	res := &ordoroSyncExecutionResult{
		FetchedCount: len(rows),
		Details: model.TradeOrdoroSyncRunDetails{
			Warnings: warnings,
			Items:    make([]model.TradeOrdoroSyncRunItem, 0),
		},
	}
	appendItem := func(item model.TradeOrdoroSyncRunItem) {
		if len(res.Details.Items) < ordoroSyncMaxDetailItems {
			res.Details.Items = append(res.Details.Items, item)
		}
	}
	if account.Config.AutoImportOrders && !access.profile.CanCreateOrders {
		res.Details.Warnings = append(res.Details.Warnings, "当前账号岗位无录入订单权限，已仅执行允许的运单同步")
	}

	customerMode := firstNonEmptyTrade(strings.TrimSpace(account.Config.CustomerMode), model.TradeOrdoroCustomerChannel)
	createdCustomers := map[string]int64{}
	seenOrdoroNumbers := make(map[string]bool, len(rows))
	var rowErrors []string

	for i, row := range rows {
		if ctx.Err() != nil {
			return res, fmt.Errorf("同步超时中断：%w", ctx.Err())
		}
		var rawOrder ordoroOrder
		if i < len(rawOrders) {
			rawOrder = rawOrders[i]
		}
		if row.OrderNumber != "" {
			seenOrdoroNumbers[strings.ToUpper(strings.TrimSpace(row.OrderNumber))] = true
		}

		switch {
		// 1. Existing active ERP order needs DHL/UPS/FedEx tracking number or shipped status synced.
		case account.Config.AutoSyncTracking && row.Action == model.TradeOrdoroActionSyncTracking && !row.Skip:
			updated, msg, syncErr := s.tradeSvc.syncOrdoroTrackingOrder(userID, access, row)
			if syncErr != nil {
				res.ErrorCount++
				rowErrors = append(rowErrors, fmt.Sprintf("%s: %v", row.OrderNumber, syncErr))
				appendItem(model.TradeOrdoroSyncRunItem{
					OrderNumber:    row.OrderNumber,
					OrderID:        row.ExistingOrderID,
					OrderNo:        row.ExistingOrderNo,
					Action:         "sync_tracking",
					Status:         "failed",
					Carrier:        row.Carrier,
					TrackingNumber: row.TrackingNumber,
					Message:        syncErr.Error(),
				})
				continue
			}
			res.TrackingSyncedCount++
			res.UpdatedCount++
			orderID, orderNo := row.ExistingOrderID, row.ExistingOrderNo
			if updated != nil {
				orderID, orderNo = updated.ID, updated.OrderNo
			}
			res.TrackingOrderNos = append(res.TrackingOrderNos, orderNo)
			appendItem(model.TradeOrdoroSyncRunItem{
				OrderNumber:    row.OrderNumber,
				OrderID:        orderID,
				OrderNo:        orderNo,
				Action:         "sync_tracking",
				Status:         "synced",
				Carrier:        row.Carrier,
				TrackingNumber: row.TrackingNumber,
				Message:        msg,
			})

		// 2. New Ordoro order (paid awaiting_fulfillment -> purchase, or shipped -> completed).
		case account.Config.AutoImportOrders && (row.Action == model.TradeOrdoroActionDeal || row.Action == model.TradeOrdoroActionRecord):
			if !access.profile.CanCreateOrders {
				res.SkippedCount++
				continue
			}
			eligible, skipReason := EvaluateOrdoroAutoImportEligibility(rawOrder, row)
			if !eligible {
				res.SkippedCount++
				appendItem(model.TradeOrdoroSyncRunItem{
					OrderNumber: row.OrderNumber,
					OrderID:     row.ExistingOrderID,
					OrderNo:     row.ExistingOrderNo,
					Action:      "skip",
					Status:      "skipped",
					GrossAmount: row.GrossAmount,
					Message:     skipReason,
				})
				continue
			}
			useFee := account.Config.FeeIncluded && row.AmountSource != "lines"
			feePct := account.Config.FeePercent
			applyInput := model.TradeOrdoroApplyOrder{
				Paid:          true,
				OrderNumber:   row.OrderNumber,
				DealDate:      row.PlacedDate,
				GrossAmount:   row.GrossAmount,
				GoodsAmount:   row.GoodsAmount,
				FreightAmount: row.FreightAmount,
				FeeIncluded:   &useFee,
				FeePercent:    &feePct,
			}
			order, impErr := s.tradeSvc.importOrdoroOrder(
				userID, userID, customerMode, 0, &useFee, &feePct, row, applyInput, createdCustomers,
			)
			if errors.Is(impErr, repo.ErrTradeOrderAlreadyImported) {
				res.SkippedCount++
				continue
			}
			if impErr != nil {
				res.ErrorCount++
				rowErrors = append(rowErrors, fmt.Sprintf("%s: %v", row.OrderNumber, impErr))
				appendItem(model.TradeOrdoroSyncRunItem{
					OrderNumber: row.OrderNumber,
					Action:      "import",
					Status:      "failed",
					GrossAmount: row.GrossAmount,
					Message:     impErr.Error(),
				})
				continue
			}
			// If an active unshipped order already carries a tracking number and auto_sync_tracking is on, attach parcel safely.
			if account.Config.AutoSyncTracking && row.Action != model.TradeOrdoroActionDeal && strings.TrimSpace(row.TrackingNumber) != "" && order != nil {
				_ = s.tradeSvc.saveOrdoroParcel(order.ID, row)
			}
			res.ImportedCount++
			stage := ""
			orderID, orderNo := int64(0), ""
			if order != nil {
				orderID, orderNo, stage = order.ID, order.OrderNo, order.Stage
				res.ImportedOrderNos = append(res.ImportedOrderNos, orderNo)
			}
			stageLabel := "采购中"
			if stage == model.TradeStageCompleted {
				stageLabel = "已完成"
			}
			appendItem(model.TradeOrdoroSyncRunItem{
				OrderNumber:    row.OrderNumber,
				OrderID:        orderID,
				OrderNo:        orderNo,
				Action:         "import",
				Status:         "imported",
				Stage:          stage,
				Carrier:        row.Carrier,
				TrackingNumber: row.TrackingNumber,
				GrossAmount:    row.GrossAmount,
				Message:        fmt.Sprintf("已自动导入至%s", stageLabel),
			})

		// 3. Previously imported quote-stage record that has now shipped in Ordoro.
		case account.Config.AutoImportOrders && row.Action == model.TradeOrdoroActionUpgrade && !row.Skip:
			if !access.profile.CanCreateOrders {
				res.SkippedCount++
				continue
			}
			eligible, skipReason := EvaluateOrdoroAutoImportEligibility(rawOrder, row)
			if !eligible {
				res.SkippedCount++
				appendItem(model.TradeOrdoroSyncRunItem{
					OrderNumber: row.OrderNumber,
					OrderID:     row.ExistingOrderID,
					OrderNo:     row.ExistingOrderNo,
					Action:      "skip",
					Status:      "skipped",
					Message:     skipReason,
				})
				continue
			}
			useFee := account.Config.FeeIncluded && row.AmountSource != "lines"
			feePct := account.Config.FeePercent
			applyInput := model.TradeOrdoroApplyOrder{
				Paid:          true,
				OrderNumber:   row.OrderNumber,
				DealDate:      row.PlacedDate,
				GrossAmount:   row.GrossAmount,
				GoodsAmount:   row.GoodsAmount,
				FreightAmount: row.FreightAmount,
				FeeIncluded:   &useFee,
				FeePercent:    &feePct,
			}
			order, upgErr := s.tradeSvc.upgradeOrdoroOrder(userID, access, 0, &useFee, &feePct, row, applyInput)
			if upgErr != nil {
				res.ErrorCount++
				rowErrors = append(rowErrors, fmt.Sprintf("%s: %v", row.OrderNumber, upgErr))
				appendItem(model.TradeOrdoroSyncRunItem{
					OrderNumber: row.OrderNumber,
					OrderID:     row.ExistingOrderID,
					OrderNo:     row.ExistingOrderNo,
					Action:      "upgrade",
					Status:      "failed",
					Message:     upgErr.Error(),
				})
				continue
			}
			res.UpdatedCount++
			if strings.TrimSpace(row.TrackingNumber) != "" {
				res.TrackingSyncedCount++
			}
			orderID, orderNo := row.ExistingOrderID, row.ExistingOrderNo
			if order != nil {
				orderID, orderNo = order.ID, order.OrderNo
			}
			appendItem(model.TradeOrdoroSyncRunItem{
				OrderNumber:    row.OrderNumber,
				OrderID:        orderID,
				OrderNo:        orderNo,
				Action:         "upgrade",
				Status:         "updated",
				Stage:          model.TradeStageCompleted,
				Carrier:        row.Carrier,
				TrackingNumber: row.TrackingNumber,
				GrossAmount:    row.GrossAmount,
				Message:        "Ordoro 已发货，已自动转为成交完成",
			})

		default:
			res.SkippedCount++
		}
	}

	// 4. Backfill tracking for older open ERP orders linked to Ordoro placed
	// before lookback_days that still lack shipped parcel tracking.
	if account.Config.AutoSyncTracking && ctx.Err() == nil {
		openOrders, openErr := s.store.ListOpenOrdoroOrdersMissingTracking(userID, ordoroSyncBackfillOpenLimit)
		if openErr != nil {
			res.Details.Warnings = append(res.Details.Warnings, "查询历史待同步运单的订单失败："+openErr.Error())
		} else {
			for _, openOrder := range openOrders {
				if ctx.Err() != nil {
					break
				}
				ordoroNo := strings.TrimSpace(openOrder.OrdoroOrderNumber)
				if ordoroNo == "" || seenOrdoroNumbers[strings.ToUpper(ordoroNo)] {
					continue
				}
				seenOrdoroNumbers[strings.ToUpper(ordoroNo)] = true
				liveOrder, fetchErr := client.getOrder(ctx, ordoroNo)
				if fetchErr != nil {
					var apiErr *ordoroError
					if errors.As(fetchErr, &apiErr) && apiErr.status == http.StatusTooManyRequests {
						res.Details.Warnings = append(res.Details.Warnings, "触发 Ordoro 速率限制，已延后历史订单运单补同步")
						break
					}
					continue
				}
				if liveOrder == nil {
					continue
				}
				row := buildOrdoroRow(*liveOrder, nil)
				row.ExistingOrderID = openOrder.ID
				row.ExistingOrderNo = openOrder.OrderNo
				row.ExistingStage = openOrder.Stage
				if !ordoroNeedsTrackingSync(row, openOrder) {
					continue
				}
				updated, msg, syncErr := s.tradeSvc.syncOrdoroTrackingOrder(userID, access, row)
				if syncErr != nil {
					res.ErrorCount++
					rowErrors = append(rowErrors, fmt.Sprintf("%s: %v", ordoroNo, syncErr))
					appendItem(model.TradeOrdoroSyncRunItem{
						OrderNumber:    ordoroNo,
						OrderID:        openOrder.ID,
						OrderNo:        openOrder.OrderNo,
						Action:         "sync_tracking",
						Status:         "failed",
						Carrier:        row.Carrier,
						TrackingNumber: row.TrackingNumber,
						Message:        syncErr.Error(),
					})
					continue
				}
				res.TrackingSyncedCount++
				res.UpdatedCount++
				orderNo := openOrder.OrderNo
				if updated != nil {
					orderNo = updated.OrderNo
				}
				res.TrackingOrderNos = append(res.TrackingOrderNos, orderNo)
				appendItem(model.TradeOrdoroSyncRunItem{
					OrderNumber:    ordoroNo,
					OrderID:        openOrder.ID,
					OrderNo:        orderNo,
					Action:         "sync_tracking",
					Status:         "synced",
					Carrier:        row.Carrier,
					TrackingNumber: row.TrackingNumber,
					Message:        msg,
				})
			}
		}
	}

	if len(rowErrors) > 0 {
		res.ErrorMessage = strings.Join(rowErrors, "；")
	}
	return res, nil
}

func (s *OrdoroScheduler) notifySyncOutcome(
	account *model.TradeOrdoroAccountAutoSync,
	run *model.TradeOrdoroSyncRun,
	execRes *ordoroSyncExecutionResult,
	consecutiveFailures int,
) {
	if s.automationRepo == nil || account == nil || run == nil {
		return
	}
	var title, content string
	if run.Status == model.OrdoroSyncStatusError {
		// Notify on 1st and 3rd consecutive failures so users aren't spammed during an outage.
		if run.TriggerType == model.OrdoroSyncTriggerScheduled && consecutiveFailures != 1 && consecutiveFailures != 3 {
			return
		}
		title = "Ordoro 自动同步失败"
		if account.CompanyName != "" {
			title = fmt.Sprintf("Ordoro 自动同步失败（%s）", account.CompanyName)
		}
		content = fmt.Sprintf("同步异常：%s。请检查 Ordoro API 密钥或网络连接，系统将自动退避重试。", firstNonEmptyTrade(run.ErrorMessage, "未知错误"))
	} else if run.ImportedCount > 0 || run.TrackingSyncedCount > 0 || run.UpdatedCount > 0 {
		parts := make([]string, 0, 3)
		if run.ImportedCount > 0 {
			parts = append(parts, fmt.Sprintf("新导入 %d 单（直达采购中/完成）", run.ImportedCount))
		}
		if run.TrackingSyncedCount > 0 {
			parts = append(parts, fmt.Sprintf("同步运单号 %d 单", run.TrackingSyncedCount))
		} else if run.UpdatedCount > 0 {
			parts = append(parts, fmt.Sprintf("更新 %d 单", run.UpdatedCount))
		}
		if run.ErrorCount > 0 {
			parts = append(parts, fmt.Sprintf("失败 %d 单", run.ErrorCount))
		}
		prefix := "Ordoro 自动同步完成"
		if run.TriggerType == model.OrdoroSyncTriggerManual {
			prefix = "Ordoro 手动同步完成"
		}
		title = prefix + "：" + strings.Join(parts, "，")
		contentParts := []string{strings.Join(parts, "，")}
		if execRes != nil && len(execRes.ImportedOrderNos) > 0 {
			sample := execRes.ImportedOrderNos
			if len(sample) > 5 {
				sample = sample[:5]
			}
			contentParts = append(contentParts, "新单号："+strings.Join(sample, "、"))
		}
		if execRes != nil && len(execRes.TrackingOrderNos) > 0 {
			sample := execRes.TrackingOrderNos
			if len(sample) > 5 {
				sample = sample[:5]
			}
			contentParts = append(contentParts, "运单更新："+strings.Join(sample, "、"))
		}
		content = strings.Join(contentParts, "；")
	} else {
		return
	}

	meta, _ := json.Marshal(map[string]any{
		"run_id":                run.ID,
		"account_user_id":       account.UserID,
		"trigger_type":          run.TriggerType,
		"status":                run.Status,
		"imported_count":        run.ImportedCount,
		"updated_count":         run.UpdatedCount,
		"tracking_synced_count": run.TrackingSyncedCount,
		"skipped_count":         run.SkippedCount,
		"error_count":           run.ErrorCount,
	})
	entityID := run.ID
	createdFor, err := s.automationRepo.CreateNotifications([]int64{account.UserID}, model.UserNotification{
		NotificationType: "ordoro_auto_sync",
		Title:            title,
		Content:          content,
		LinkURL:          "/trade?view=orders",
		EntityType:       "ordoro_sync_run",
		EntityID:         &entityID,
		Metadata:         meta,
	})
	if err == nil && len(createdFor) > 0 && s.notificationHook != nil {
		go s.notificationHook(createdFor)
	}
}

func (s *OrdoroScheduler) checkAdmin(userID int64) bool {
	if s.accessChecker == nil || userID <= 0 {
		return false
	}
	admin, err := s.accessChecker.isAdmin(userID)
	return err == nil && admin
}

func (s *OrdoroScheduler) resolveTargetAccountUserID(
	effectiveUserID, realActorID, requestedTargetID int64,
) (targetID int64, realIsAdmin bool, err error) {
	realIsAdmin = s.checkAdmin(realActorID)
	targetID = effectiveUserID
	if requestedTargetID > 0 && requestedTargetID != effectiveUserID {
		if !realIsAdmin {
			return 0, false, fmt.Errorf("%w：只有管理员可以查看或管理其他员工的 Ordoro 自动同步配置", ErrOrdoroSyncForbidden)
		}
		targetID = requestedTargetID
	}
	if targetID <= 0 {
		return 0, realIsAdmin, fmt.Errorf("%w：无效的用户编号", ErrOrdoroSyncInvalidConfig)
	}
	return targetID, realIsAdmin, nil
}

// GetAutoSyncState returns the target account's auto-sync configuration,
// live status, and recent sync run history.
func (s *OrdoroScheduler) GetAutoSyncState(
	effectiveUserID, realActorID, requestedTargetID int64,
	impersonating, canEdit bool,
	runsLimit int,
) (*model.TradeOrdoroAutoSyncState, error) {
	targetID, realIsAdmin, err := s.resolveTargetAccountUserID(effectiveUserID, realActorID, requestedTargetID)
	if err != nil {
		return nil, err
	}
	if runsLimit <= 0 {
		runsLimit = 10
	}
	if runsLimit > 50 {
		runsLimit = 50
	}
	effectiveCanEdit := !impersonating || canEdit
	if realIsAdmin && requestedTargetID > 0 && !impersonating {
		effectiveCanEdit = true
	}

	acct, err := s.store.GetOrdoroAutoSyncAccount(targetID)
	if errors.Is(err, sql.ErrNoRows) {
		username := ""
		if s.userRepo != nil {
			if u, uErr := s.userRepo.GetByID(targetID); uErr == nil && u != nil {
				username = u.Username
			}
		}
		return &model.TradeOrdoroAutoSyncState{
			Configured:     false,
			AccountEnabled: false,
			UserID:         targetID,
			Username:       username,
			CanEdit:        effectiveCanEdit,
			CanManageAll:   realIsAdmin,
			Config:         model.DefaultTradeOrdoroAutoSyncConfig(),
			Status: model.TradeOrdoroAutoSyncStatus{
				LastSyncStatus: model.OrdoroSyncStatusIdle,
			},
			RecentRuns: []model.TradeOrdoroSyncRun{},
		}, nil
	}
	if err != nil {
		return nil, err
	}

	if s.isLocallyLocked(targetID) {
		acct.Status.IsRunning = true
		acct.Status.LastSyncStatus = model.OrdoroSyncStatusRunning
	}

	recentRuns, _, err := s.store.ListOrdoroSyncRuns(model.TradeOrdoroSyncRunFilter{
		AccountUserID: targetID,
		Page:          1,
		Size:          runsLimit,
	})
	if err != nil {
		return nil, err
	}
	if recentRuns == nil {
		recentRuns = []model.TradeOrdoroSyncRun{}
	}

	return &model.TradeOrdoroAutoSyncState{
		Configured:     acct.AccountEnabled,
		AccountEnabled: acct.AccountEnabled,
		UserID:         acct.UserID,
		Username:       acct.Username,
		CompanyName:    acct.CompanyName,
		CanEdit:        effectiveCanEdit,
		CanManageAll:   realIsAdmin,
		Config:         acct.Config,
		Status:         acct.Status,
		RecentRuns:     recentRuns,
	}, nil
}

// UpdateAutoSyncConfig validates and saves an account's auto-sync settings,
// recalculating next_sync_at cleanly.
func (s *OrdoroScheduler) UpdateAutoSyncConfig(
	effectiveUserID, realActorID int64,
	impersonating, canEdit bool,
	req *model.UpdateTradeOrdoroAutoSyncRequest,
) (*model.TradeOrdoroAutoSyncState, error) {
	if impersonating && !canEdit {
		return nil, fmt.Errorf("%w：当前附着模式为只读权限，不能修改 Ordoro 自动同步配置", ErrOrdoroSyncForbidden)
	}
	if req == nil {
		return nil, fmt.Errorf("%w：配置内容不能为空", ErrOrdoroSyncInvalidConfig)
	}
	targetID, _, err := s.resolveTargetAccountUserID(effectiveUserID, realActorID, req.UserID)
	if err != nil {
		return nil, err
	}
	acct, err := s.store.GetOrdoroAutoSyncAccount(targetID)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && !acct.AccountEnabled) {
		return nil, ErrOrdoroSyncNotConfigured
	}
	if err != nil {
		return nil, err
	}

	nextCfg, err := ValidateOrdoroAutoSyncUpdate(acct.Config, req)
	if err != nil {
		return nil, err
	}

	// Verify target account is allowed to create trade orders when enabling auto_import_orders.
	if nextCfg.AutoImportOrders && s.accessChecker != nil {
		if access, accErr := s.accessChecker.loadTradeUserAccess(targetID); accErr == nil && access != nil && !access.profile.CanCreateOrders {
			return nil, fmt.Errorf("%w：该账号岗位没有录入外贸订单权限，不能开启「自动导入已付款订单」", ErrOrdoroSyncForbidden)
		}
	}

	now := s.now()
	var nextSyncAt *time.Time
	resetFailures := false
	if nextCfg.AutoSyncEnabled {
		// Recalculate next_sync_at whenever auto-sync is newly enabled, interval
		// changed, or no next_sync_at was scheduled yet.
		if !acct.Config.AutoSyncEnabled ||
			acct.Config.SyncIntervalMinutes != nextCfg.SyncIntervalMinutes ||
			acct.Status.NextSyncAt == nil ||
			acct.Status.ConsecutiveFailures > 0 {
			t := NextOrdoroSyncAt(now, nextCfg.SyncIntervalMinutes, 0)
			nextSyncAt = &t
			resetFailures = true
		} else {
			nextSyncAt = acct.Status.NextSyncAt
		}
	} else {
		nextSyncAt = nil
		resetFailures = acct.Status.ConsecutiveFailures > 0
	}

	actorID := realActorID
	if actorID <= 0 {
		actorID = effectiveUserID
	}
	if err := s.store.UpdateOrdoroAutoSyncConfig(targetID, nextCfg, nextSyncAt, resetFailures, actorID); err != nil {
		return nil, err
	}
	return s.GetAutoSyncState(effectiveUserID, realActorID, req.UserID, impersonating, canEdit, 10)
}

// TriggerManualSync runs an immediate locked sync for the target account using
// the same scheduler engine and returns both the run record and refreshed state.
func (s *OrdoroScheduler) TriggerManualSync(
	ctx context.Context,
	effectiveUserID, realActorID, requestedTargetID int64,
	impersonating, canEdit bool,
) (*model.TradeOrdoroAutoSyncRunResponse, error) {
	if impersonating && !canEdit {
		return nil, fmt.Errorf("%w：当前附着模式为只读权限，不能触发 Ordoro 同步", ErrOrdoroSyncForbidden)
	}
	targetID, _, err := s.resolveTargetAccountUserID(effectiveUserID, realActorID, requestedTargetID)
	if err != nil {
		return nil, err
	}
	actorID := realActorID
	if actorID <= 0 {
		actorID = effectiveUserID
	}
	// Detach from short client cancellation so a completed/mid-flight DB import
	// finishes cleanly within the scheduler's per-account timeout.
	runCtx := context.Background()
	if ctx != nil && ctx.Err() != nil {
		return nil, ctx.Err()
	}
	run, runErr := s.RunAccountSync(runCtx, targetID, &actorID, model.OrdoroSyncTriggerManual)
	if run == nil && runErr != nil {
		return nil, runErr
	}
	state, stateErr := s.GetAutoSyncState(effectiveUserID, realActorID, requestedTargetID, impersonating, canEdit, 10)
	if stateErr != nil {
		return &model.TradeOrdoroAutoSyncRunResponse{Run: run}, nil
	}
	return &model.TradeOrdoroAutoSyncRunResponse{
		Run:   run,
		State: state,
	}, nil
}

// ListSyncRuns returns paginated sync run history for the target account.
func (s *OrdoroScheduler) ListSyncRuns(
	effectiveUserID, realActorID, requestedTargetID int64,
	page, size int,
	status, triggerType string,
) ([]model.TradeOrdoroSyncRun, int64, error) {
	targetID, _, err := s.resolveTargetAccountUserID(effectiveUserID, realActorID, requestedTargetID)
	if err != nil {
		return nil, 0, err
	}
	if status != "" {
		switch status {
		case model.OrdoroSyncStatusRunning, model.OrdoroSyncStatusSuccess, model.OrdoroSyncStatusPartial, model.OrdoroSyncStatusError:
		default:
			return nil, 0, fmt.Errorf("%w：无效的同步状态筛选", ErrOrdoroSyncInvalidConfig)
		}
	}
	if triggerType != "" && triggerType != model.OrdoroSyncTriggerScheduled && triggerType != model.OrdoroSyncTriggerManual {
		return nil, 0, fmt.Errorf("%w：无效的触发方式筛选", ErrOrdoroSyncInvalidConfig)
	}
	return s.store.ListOrdoroSyncRuns(model.TradeOrdoroSyncRunFilter{
		AccountUserID: targetID,
		Status:        status,
		TriggerType:   triggerType,
		Page:          page,
		Size:          size,
	})
}

// GetOverview returns a cross-account summary of all Ordoro accounts for admins
// and trade bosses (never exposing API keys or encrypted secrets).
func (s *OrdoroScheduler) GetOverview(effectiveUserID, realActorID int64) (*model.TradeOrdoroAutoSyncOverview, error) {
	allowed := s.checkAdmin(realActorID) || s.checkAdmin(effectiveUserID)
	if !allowed && s.accessChecker != nil {
		if access, err := s.accessChecker.loadTradeUserAccess(effectiveUserID); err == nil && access != nil {
			allowed = access.profile.CanViewBossPanel
		}
	}
	if !allowed {
		return nil, fmt.Errorf("%w：只有管理员或老板可查看全部 Ordoro 自动同步总览", ErrOrdoroSyncForbidden)
	}
	accounts, err := s.store.ListOrdoroAutoSyncAccounts()
	if err != nil {
		return nil, err
	}
	overview := &model.TradeOrdoroAutoSyncOverview{
		TotalAccounts: len(accounts),
		Accounts:      accounts,
	}
	for i := range overview.Accounts {
		acct := &overview.Accounts[i]
		if s.isLocallyLocked(acct.UserID) {
			acct.Status.IsRunning = true
			acct.Status.LastSyncStatus = model.OrdoroSyncStatusRunning
		}
		if acct.AccountEnabled {
			overview.EnabledAccounts++
		}
		if acct.AccountEnabled && acct.Config.AutoSyncEnabled {
			overview.AutoSyncEnabledAccounts++
		}
		if acct.Status.IsRunning {
			overview.RunningAccounts++
		}
		if acct.Status.LastSyncStatus == model.OrdoroSyncStatusError || acct.Status.ConsecutiveFailures > 0 {
			overview.ErrorAccounts++
		}
	}
	return overview, nil
}

func truncateOrdoroSyncText(s string, maxRunes int) string {
	s = strings.TrimSpace(s)
	if maxRunes <= 0 {
		return s
	}
	runes := []rune(s)
	if len(runes) <= maxRunes {
		return s
	}
	return string(runes[:maxRunes]) + "…"
}
