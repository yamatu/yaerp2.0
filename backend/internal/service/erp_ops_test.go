package service_test

import (
	"context"
	"database/sql"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/gin-gonic/gin"

	"yaerp/internal/handler"
	"yaerp/internal/model"
	"yaerp/internal/repo"
	"yaerp/internal/service"
)

// ============================================================================
// Test Doubles
// ============================================================================

type opsMockRoleReader struct {
	rolesByUser map[int64][]model.Role
}

func (m *opsMockRoleReader) GetUserRoles(userID int64) ([]model.Role, error) {
	return m.rolesByUser[userID], nil
}

type opsMockFinanceGLPoster struct {
	accountByCode map[string]int64
	postedReqs    []model.ERPJournalPostRequest
	nextJournalID int64
}

func (m *opsMockFinanceGLPoster) PostJournalTx(ctx context.Context, tx *sql.Tx, req model.ERPJournalPostRequest) (int64, error) {
	m.postedReqs = append(m.postedReqs, req)
	if m.nextJournalID <= 0 {
		m.nextJournalID = 9001
	}
	id := m.nextJournalID
	m.nextJournalID++
	return id, nil
}

func (m *opsMockFinanceGLPoster) ReverseJournalTx(ctx context.Context, tx *sql.Tx, journalID int64, actorID int64, reason string) (int64, error) {
	return journalID + 1, nil
}

func (m *opsMockFinanceGLPoster) GetAccountIDByCode(ctx context.Context, code string) (int64, error) {
	if id, ok := m.accountByCode[code]; ok {
		return id, nil
	}
	return 0, sql.ErrNoRows
}

type opsMockWMSStockPoster struct {
	moves []model.WMSStockMoveRequest
}

func (m *opsMockWMSStockPoster) PostStockMoveTx(ctx context.Context, tx *sql.Tx, req model.WMSStockMoveRequest) (*model.WMSStockMoveResult, error) {
	m.moves = append(m.moves, req)
	return &model.WMSStockMoveResult{
		LedgerID:      7701,
		ItemID:        req.ItemID,
		WarehouseID:   req.WarehouseID,
		QtyAfter:      req.QtyDelta,
		ValuationRate: req.IncomingRate,
		StockValue:    req.QtyDelta * req.IncomingRate,
	}, nil
}

func (m *opsMockWMSStockPoster) ReverseStockMoveTx(ctx context.Context, tx *sql.Tx, voucherType string, voucherID int64, actorID int64) error {
	return nil
}

func (m *opsMockWMSStockPoster) GetItemValuationRate(ctx context.Context, itemID, warehouseID int64) (float64, error) {
	return 88.5, nil
}

func (m *opsMockWMSStockPoster) GetProjectedQty(ctx context.Context, itemID, warehouseID int64) (model.WMSBinSummary, error) {
	return model.WMSBinSummary{ItemID: itemID, WarehouseID: warehouseID}, nil
}

// ============================================================================
// 1. Project Task Dependency Cycle Guard & Weighted Progress Rollup
// ============================================================================

func TestERPOps_ProjectTaskDependencyCycleGuardAndWeightedRollup(t *testing.T) {
	// A. Pure graph cycle detection
	edges := map[int64][]int64{
		1: {2},
		2: {3},
		3: {},
		4: {2},
	}
	if !service.HasTaskDependencyCycle(1, []int64{1}, edges) {
		t.Fatalf("expected direct self-dependency 1->1 to be rejected")
	}
	if !service.HasTaskDependencyCycle(2, []int64{1}, edges) {
		t.Fatalf("expected 2-node cycle 2->1->2 to be rejected")
	}
	if !service.HasTaskDependencyCycle(3, []int64{1}, edges) {
		t.Fatalf("expected 3-node cycle 3->1->2->3 to be rejected")
	}
	if service.HasTaskDependencyCycle(4, []int64{3}, edges) {
		t.Fatalf("expected valid DAG edge 4->3 to be allowed")
	}

	// B. SQL-mocked UpdateProjectTask verifying Recursive CTE rejects cycle & rolls back
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	opsSvc := service.NewERPOpsService(repo.NewERPOpsRepo(db), nil, nil)
	now := time.Now()
	taskCols := []string{
		"id", "project_id", "project_no", "project_name", "parent_id",
		"title", "task_type", "status", "priority", "assignee_id", "assignee_name",
		"is_group", "is_milestone", "weight", "progress_pct",
		"start_date", "due_date", "completed_at", "estimated_hours", "actual_hours",
		"depends_on_ids", "sort_order", "description", "created_by", "created_at", "updated_at",
	}

	mock.ExpectBegin()
	mock.ExpectQuery(`SELECT t\.id, t\.project_id`).WithArgs(int64(3)).WillReturnRows(
		sqlmock.NewRows(taskCols).AddRow(
			int64(3), int64(10), "PRJ-2026-0001", "ERP上线", nil,
			"验收测试", "task", "todo", "normal", nil, "",
			false, false, 2.0, 0.0,
			nil, nil, nil, 16.0, 0.0,
			[]byte(`[]`), 3, "", int64(1), now, now,
		),
	)
	mock.ExpectQuery(`SELECT COUNT\(\*\) FROM erp_project_tasks WHERE project_id`).WillReturnRows(
		sqlmock.NewRows([]string{"count"}).AddRow(1),
	)
	// Recursive CTE detects cycle: task 3 -> depends on 1 -> ... -> 3
	mock.ExpectQuery(`WITH RECURSIVE dep_walk`).WillReturnRows(
		sqlmock.NewRows([]string{"exists"}).AddRow(true),
	)
	mock.ExpectRollback()

	_, err = opsSvc.UpdateProjectTask(context.Background(), 1, 1, 3, &model.ERPProjectTaskInput{
		Title:        "验收测试",
		Status:       "in_progress",
		DependsOnIDs: []int64{1},
	})
	if err == nil || !strings.Contains(err.Error(), "环路") {
		t.Fatalf("expected dependency cycle error, got: %v", err)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet sqlmock expectations: %v", err)
	}

	// C. Weighted project progress rollup (excludes group & cancelled tasks)
	tasks := []model.ERPProjectTask{
		{ID: 1, IsGroup: true, Weight: 10, ProgressPct: 0, Status: "in_progress"},
		{ID: 2, IsGroup: false, Weight: 3, ProgressPct: 100, Status: "done"},
		{ID: 3, IsGroup: false, Weight: 1, ProgressPct: 20, Status: "in_progress"},
		{ID: 4, IsGroup: false, Weight: 5, ProgressPct: 0, Status: "cancelled"},
	}
	// Weighted: (3*100 + 1*20) / (3 + 1) = 320 / 4 = 80.0%
	gotWeighted := service.ComputeProjectProgressPct("task_weight", tasks)
	if math.Abs(gotWeighted-80.0) > 0.01 {
		t.Fatalf("weighted progress = %.2f, want 80.00", gotWeighted)
	}
	// Count: 1 done / 2 active leaf tasks = 50.0%
	gotCount := service.ComputeProjectProgressPct("task_count", tasks)
	if math.Abs(gotCount-50.0) > 0.01 {
		t.Fatalf("count progress = %.2f, want 50.00", gotCount)
	}
}

// ============================================================================
// 2. Support SLA Working-Time Engine, On-Hold Timer Pause & RMA Resolution
// ============================================================================

func TestERPOps_SupportSLAOnHoldPauseAndRMAResolution(t *testing.T) {
	// A. Working-hours SLA deadline skips weekend cleanly
	// Friday 2026-04-03 17:00 UTC + 120 mins (9:00-18:00 Mon-Fri) -> 1h Fri + 1h Mon = Mon 2026-04-06 10:00 UTC
	fri17 := time.Date(2026, 4, 3, 17, 0, 0, 0, time.UTC)
	due := service.ComputeSLADeadline(fri17, 120, true, 9, 18, []int{1, 2, 3, 4, 5})
	wantDue := time.Date(2026, 4, 6, 10, 0, 0, 0, time.UTC)
	if !due.Equal(wantDue) {
		t.Fatalf("working-hours SLA due = %v, want %v", due, wantDue)
	}

	// B. On-hold SLA timer pause & exact deadline extension
	t0 := time.Date(2026, 4, 6, 9, 0, 0, 0, time.UTC)
	respDue := t0.Add(1 * time.Hour)  // 10:00
	resolDue := t0.Add(4 * time.Hour) // 13:00
	tk := &model.ERPSupportTicket{
		ID:              1,
		Status:          "open",
		ResponseDueAt:   &respDue,
		ResolutionDueAt: &resolDue,
		SLAStatus:       "on_track",
	}

	// 1. Agent picks up at 09:30 -> sets FirstRespondedAt
	t1 := t0.Add(30 * time.Minute)
	if _, err := service.ApplyTicketStatusTransition(tk, "in_progress", t1); err != nil {
		t.Fatalf("transition to in_progress: %v", err)
	}
	if tk.FirstRespondedAt == nil || !tk.FirstRespondedAt.Equal(t1) {
		t.Fatalf("expected FirstRespondedAt=%v, got %v", t1, tk.FirstRespondedAt)
	}

	// 2. Waiting on customer: enter on_hold at 10:00 -> SLA paused
	t2 := t0.Add(1 * time.Hour)
	if _, err := service.ApplyTicketStatusTransition(tk, "on_hold", t2); err != nil {
		t.Fatalf("transition to on_hold: %v", err)
	}
	if tk.SLAStatus != "paused" || tk.HoldStartedAt == nil {
		t.Fatalf("expected paused SLA & HoldStartedAt set, got status=%s hold=%v", tk.SLAStatus, tk.HoldStartedAt)
	}

	// 3. Customer replies 3 hours later (13:00): resume in_progress -> deadline extends 13:00 -> 16:00!
	t3 := t2.Add(3 * time.Hour)
	pausedSec, err := service.ApplyTicketStatusTransition(tk, "in_progress", t3)
	if err != nil {
		t.Fatalf("resume from on_hold: %v", err)
	}
	if pausedSec != 10800 || tk.TotalHoldSeconds != 10800 {
		t.Fatalf("pausedSec=%d totalHold=%d, want 10800", pausedSec, tk.TotalHoldSeconds)
	}
	wantExtendedDue := resolDue.Add(3 * time.Hour) // 16:00
	if tk.ResolutionDueAt == nil || !tk.ResolutionDueAt.Equal(wantExtendedDue) {
		t.Fatalf("extended resolution_due_at=%v, want %v", tk.ResolutionDueAt, wantExtendedDue)
	}
	if tk.HoldStartedAt != nil || tk.SLAStatus != "on_track" {
		t.Fatalf("expected hold cleared & on_track after resume, got hold=%v sla=%s", tk.HoldStartedAt, tk.SLAStatus)
	}

	// 4. Resolve at 15:00 (after original 13:00, BEFORE extended 16:00) -> MUST be fulfilled!
	t4 := t0.Add(6 * time.Hour)
	if _, err := service.ApplyTicketStatusTransition(tk, "resolved", t4); err != nil {
		t.Fatalf("transition to resolved: %v", err)
	}
	if tk.SLAStatus != "fulfilled" {
		t.Fatalf("expected sla_status=fulfilled after on-hold extension, got %q", tk.SLAStatus)
	}

	// C. ResolveWarrantyRMA with 1-click customer credit entry + WMS stock return
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	wmsMock := &opsMockWMSStockPoster{}
	opsSvc := service.NewERPOpsService(repo.NewERPOpsRepo(db), nil, nil)
	opsSvc.SetWMSPoster(wmsMock)

	rmaCols := []string{
		"id", "rma_no", "ticket_id", "ticket_no", "customer_id", "customer_name", "trade_order_id", "trade_order_no",
		"item_id", "warehouse_id", "item_sku", "item_name", "serial_or_batch_no", "qty",
		"warranty_status", "warranty_expiry", "rma_type", "return_tracking_no", "status",
		"currency", "credit_amount", "unit_cost",
		"linked_credit_entry_id", "linked_ar_credit_note_id", "linked_stock_entry_id", "linked_stock_ledger_id",
		"fault_description", "resolution_notes", "resolved_by", "resolved_by_name", "resolved_at",
		"created_by", "created_at", "updated_at",
	}
	now := time.Now()
	itemID, whID := int64(501), int64(11)

	mock.ExpectBegin()
	mock.ExpectQuery(`SELECT r\.id, r\.rma_no`).WithArgs(int64(22)).WillReturnRows(
		sqlmock.NewRows(rmaCols).AddRow(
			int64(22), "RMA-202604-0001", nil, "", int64(88), "Acme Corp", int64(300), "SO-2026-001",
			itemID, whID, "SKU-100", "智能控制器", "SN-001", 2.0,
			"under_warranty", nil, "credit", "SF123456", "inspecting",
			"USD", 150.0, 60.0,
			nil, nil, nil, nil,
			"不通电", "", nil, "", nil,
			int64(1), now, now,
		),
	)
	mock.ExpectQuery(`INSERT INTO trade_customer_credit_entries`).WillReturnRows(
		sqlmock.NewRows([]string{"id"}).AddRow(int64(909)),
	)
	mock.ExpectExec(`UPDATE erp_warranty_rma SET`).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()
	mock.ExpectQuery(`SELECT r\.id, r\.rma_no`).WithArgs(int64(22)).WillReturnRows(
		sqlmock.NewRows(rmaCols).AddRow(
			int64(22), "RMA-202604-0001", nil, "", int64(88), "Acme Corp", int64(300), "SO-2026-001",
			itemID, whID, "SKU-100", "智能控制器", "SN-001", 2.0,
			"under_warranty", nil, "credit", "SF123456", "resolved",
			"USD", 150.0, 60.0,
			int64(909), nil, nil, int64(7701),
			"不通电", "已转客户余额并退货回仓", int64(1), "admin", now,
			int64(1), now, now,
		),
	)

	resolved, err := opsSvc.ResolveWarrantyRMA(context.Background(), 1, 1, 22, &model.ERPRMAResolveInput{
		RMAType:           "credit",
		CreditAmount:      150.0,
		CreateCreditEntry: true,
		CreateWMSReturn:   true,
		ResolutionNotes:   "已转客户余额并退货回仓",
	})
	if err != nil {
		t.Fatalf("ResolveWarrantyRMA: %v", err)
	}
	if resolved.Status != "resolved" || resolved.LinkedCreditEntryID == nil || *resolved.LinkedCreditEntryID != 909 {
		t.Fatalf("expected resolved RMA linked to credit entry 909, got %+v", resolved)
	}
	if len(wmsMock.moves) != 1 || wmsMock.moves[0].QtyDelta != 2.0 || wmsMock.moves[0].VoucherType != "warranty_rma" {
		t.Fatalf("expected 1 WMS stock return move (+2.0), got %+v", wmsMock.moves)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet sqlmock expectations: %v", err)
	}
}

// ============================================================================
// 3. HR Strict Salary & Bank Account Redaction + Leave Approval Callback
// ============================================================================

func TestERPOps_HRSalaryRedactionAndLeaveCallback(t *testing.T) {
	roles := &opsMockRoleReader{
		rolesByUser: map[int64][]model.Role{
			1: {{Code: "admin", Name: "管理员"}},
			2: {{Code: "hr_manager", Name: "人事主管"}},
			3: {{Code: "sales_rep", Name: "销售专员"}},
			4: {{Code: "project_manager", Name: "项目经理"}},
		},
	}

	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	opsSvc := service.NewERPOpsService(repo.NewERPOpsRepo(db), roles, nil)

	if !opsSvc.CanViewHRSensitiveFields(1) || !opsSvc.CanViewHRSensitiveFields(2) {
		t.Fatalf("admin and hr_manager must see HR sensitive fields")
	}
	if opsSvc.CanViewHRSensitiveFields(3) || opsSvc.CanViewHRSensitiveFields(4) {
		t.Fatalf("sales_rep and project_manager MUST NOT see HR sensitive fields")
	}

	empCols := []string{
		"id", "employee_no", "user_id", "username", "full_name", "gender",
		"phone", "work_email", "department_id", "department_name", "designation_id", "designation_name",
		"reports_to_id", "reports_to_name", "employment_type", "status",
		"join_date", "confirmation_date", "contract_end_date", "resign_date",
		"bank_name", "bank_account_no", "emergency_contact", "emergency_phone",
		"base_salary_monthly", "currency", "custom_fields", "notes",
		"created_by", "created_at", "updated_at",
	}
	now := time.Now()
	makeEmpRows := func() *sqlmock.Rows {
		return sqlmock.NewRows(empCols).AddRow(
			int64(10), "EMP-0001", int64(5), "zhangsan", "张三", "male",
			"13800138000", "zhangsan@yaerp.local", int64(1), "研发部", int64(2), "技术工程师",
			nil, "", "full_time", "active",
			now, nil, nil, nil,
			"招商银行", "6225880199998888", "李四", "13900139000",
			28000.00, "CNY", []byte(`{}`), "",
			int64(1), now, now,
		)
	}

	// Non-admin / non-hr_manager (user 3 = sales_rep) -> REDACTED!
	mock.ExpectQuery(`SELECT e\.id, e\.employee_no`).WithArgs(int64(10)).WillReturnRows(makeEmpRows())
	empForSales, err := opsSvc.GetEmployee(context.Background(), 3, 10)
	if err != nil {
		t.Fatalf("GetEmployee for sales: %v", err)
	}
	if !empForSales.SalaryRedacted || empForSales.BaseSalaryMonthly != nil || empForSales.BankAccountNo != "" {
		t.Fatalf("expected salary & bank_account_no strictly redacted for sales_rep, got redacted=%v salary=%v bank=%q",
			empForSales.SalaryRedacted, empForSales.BaseSalaryMonthly, empForSales.BankAccountNo)
	}

	// HR Manager (user 2) -> VISIBLE!
	mock.ExpectQuery(`SELECT e\.id, e\.employee_no`).WithArgs(int64(10)).WillReturnRows(makeEmpRows())
	empForHR, err := opsSvc.GetEmployee(context.Background(), 2, 10)
	if err != nil {
		t.Fatalf("GetEmployee for hr_manager: %v", err)
	}
	if empForHR.SalaryRedacted || empForHR.BaseSalaryMonthly == nil || *empForHR.BaseSalaryMonthly != 28000.00 || empForHR.BankAccountNo != "6225880199998888" {
		t.Fatalf("expected hr_manager to see salary 28000 & bank_account_no, got %+v", empForHR)
	}

	// Workflow Callback on approved leave -> marks erp_hr_attendance as 'leave' inside caller tx!
	leaveCols := []string{
		"id", "application_no", "employee_id", "employee_no", "employee_name", "department_name",
		"leave_type_id", "leave_type_name", "start_date", "end_date", "days", "reason", "status",
		"approver_id", "approver_name", "workflow_instance_id", "decision_comment", "decided_at",
		"created_by", "created_at", "updated_at",
	}
	startD := time.Date(2026, 5, 4, 0, 0, 0, 0, time.UTC)
	endD := time.Date(2026, 5, 6, 0, 0, 0, 0, time.UTC)

	mock.ExpectBegin()
	mock.ExpectQuery(`SELECT la\.id, la\.application_no`).WithArgs(int64(55)).WillReturnRows(
		sqlmock.NewRows(leaveCols).AddRow(
			int64(55), "LV-202605-0001", int64(10), "EMP-0001", "张三", "研发部",
			int64(1), "年假", startD, endD, 3.0, "探亲", "pending_approval",
			nil, "", int64(700), "", nil,
			int64(5), now, now,
		),
	)
	mock.ExpectExec(`UPDATE erp_hr_leave_applications SET`).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`INSERT INTO erp_hr_attendance`).WillReturnResult(sqlmock.NewResult(0, 3))
	mock.ExpectCommit()

	tx, err := db.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatalf("begin tx: %v", err)
	}
	if err := opsSvc.HandleWorkflowCallback(context.Background(), tx, "leave_application", 55, true, 1); err != nil {
		t.Fatalf("HandleWorkflowCallback: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("commit tx: %v", err)
	}

	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet sqlmock expectations: %v", err)
	}
}

// ============================================================================
// 4. Straight-Line, DDB & WDV Depreciation Math + Monthly GL Posting via Mock
// ============================================================================

func TestERPOps_DepreciationMathAndMonthlyGLPosting(t *testing.T) {
	avail := time.Date(2026, 4, 1, 0, 0, 0, 0, time.UTC)

	// A. Straight-Line: 36,000 original, 1,800 salvage (5%), 36 months -> 950/month exact
	sl, err := service.GenerateDepreciationSchedule(36000, 1800, 0, "straight_line", 36, avail)
	if err != nil {
		t.Fatalf("straight_line: %v", err)
	}
	if len(sl) != 36 {
		t.Fatalf("straight_line len = %d, want 36", len(sl))
	}
	var slSum float64
	for _, s := range sl {
		slSum += s.DeprAmount
	}
	if math.Abs(slSum-34200) > 0.01 {
		t.Fatalf("straight_line sum = %.2f, want 34200.00", slSum)
	}
	if math.Abs(sl[0].DeprAmount-950) > 0.01 || sl[0].Period != "2026-04" || sl[0].ScheduleDate != "2026-04-30" {
		t.Fatalf("straight_line first period unexpected: %+v", sl[0])
	}
	if math.Abs(sl[35].NetValueAfter-1800) > 0.01 {
		t.Fatalf("straight_line final net value = %.2f, want 1800.00", sl[35].NetValueAfter)
	}

	// B. Double Declining Balance: 120,000 original, 6,000 salvage (5%), 48 months
	ddb, err := service.GenerateDepreciationSchedule(120000, 6000, 0, "double_declining", 48, avail)
	if err != nil {
		t.Fatalf("double_declining: %v", err)
	}
	if len(ddb) != 48 {
		t.Fatalf("ddb len = %d, want 48", len(ddb))
	}
	// First month DDB: 120000 * (2/48) = 5000.00, higher than straight line (2375.00)
	if math.Abs(ddb[0].DeprAmount-5000) > 0.01 {
		t.Fatalf("ddb month 1 = %.2f, want 5000.00", ddb[0].DeprAmount)
	}
	if ddb[0].DeprAmount <= ddb[12].DeprAmount {
		t.Fatalf("ddb must accelerate early: m1=%.2f <= m13=%.2f", ddb[0].DeprAmount, ddb[12].DeprAmount)
	}
	var ddbSum float64
	for _, s := range ddb {
		ddbSum += s.DeprAmount
		if s.NetValueAfter < 6000-0.01 {
			t.Fatalf("ddb dipped below salvage value at period %d: %.2f", s.PeriodNo, s.NetValueAfter)
		}
	}
	if math.Abs(ddbSum-114000) > 0.01 || math.Abs(ddb[len(ddb)-1].NetValueAfter-6000) > 0.01 {
		t.Fatalf("ddb total=%.2f finalNet=%.2f, want 114000 / 6000", ddbSum, ddb[len(ddb)-1].NetValueAfter)
	}

	// C. WDV: 60,000 original, 3,000 salvage, 60 months
	wdv, err := service.GenerateDepreciationSchedule(60000, 3000, 0, "wdv", 60, avail)
	if err != nil {
		t.Fatalf("wdv: %v", err)
	}
	var wdvSum float64
	for _, s := range wdv {
		wdvSum += s.DeprAmount
	}
	if math.Abs(wdvSum-57000) > 0.01 || math.Abs(wdv[len(wdv)-1].NetValueAfter-3000) > 0.01 {
		t.Fatalf("wdv total=%.2f finalNet=%.2f, want 57000 / 3000", wdvSum, wdv[len(wdv)-1].NetValueAfter)
	}

	// D. Monthly GL Posting in ONE transaction via mock FinanceGLPoster
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	finMock := &opsMockFinanceGLPoster{
		accountByCode: map[string]int64{
			"1602": 102, // 累计折旧
			"6602": 202, // 管理费用-折旧费
			"6401": 201, // 制造/生产成本-折旧费
		},
		nextJournalID: 8801,
	}
	opsSvc := service.NewERPOpsService(repo.NewERPOpsRepo(db), nil, nil)
	opsSvc.SetFinancePoster(finMock)

	dueCols := []string{
		"id", "asset_id", "asset_no", "asset_name",
		"period_no", "schedule_date", "period", "depr_amount", "accum_depr_after", "net_value_after",
		"status", "created_at",
		"cost_center_id", "salvage_value",
		"accum_depr_account_id", "depr_expense_account_id",
		"accum_depr_account_code", "depr_expense_account_code",
	}
	now := time.Now()
	schedDate := time.Date(2026, 4, 30, 0, 0, 0, 0, time.UTC)

	mock.ExpectBegin()
	mock.ExpectQuery(`SELECT s\.id, s\.asset_id, a\.asset_no`).WithArgs("2026-04").WillReturnRows(
		sqlmock.NewRows(dueCols).
			AddRow(int64(101), int64(1), "AST-2026-0001", "MacBook Pro 研发本", 1, schedDate, "2026-04", 950.0, 950.0, 35050.0, "scheduled", now, int64(1), 1800.0, nil, nil, "1602", "6602").
			AddRow(int64(102), int64(2), "AST-2026-0002", "CNC 加工中心", 1, schedDate, "2026-04", 2000.0, 2000.0, 238000.0, "scheduled", now, int64(2), 12000.0, nil, nil, "1602", "6401"),
	)
	// Asset 1 schedule posted + remaining count + asset book value update
	mock.ExpectExec(`UPDATE erp_asset_depreciation_schedules SET`).WithArgs(int64(8801), int64(101)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(`SELECT COUNT\(\*\) FROM erp_asset_depreciation_schedules`).WithArgs(int64(1)).WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(35))
	mock.ExpectExec(`UPDATE erp_assets SET`).WithArgs(950.0, 35050.0, "active", int64(1)).WillReturnResult(sqlmock.NewResult(0, 1))
	// Asset 2 schedule posted + remaining count (0 -> fully_depreciated!) + asset update
	mock.ExpectExec(`UPDATE erp_asset_depreciation_schedules SET`).WithArgs(int64(8801), int64(102)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(`SELECT COUNT\(\*\) FROM erp_asset_depreciation_schedules`).WithArgs(int64(2)).WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(0))
	mock.ExpectExec(`UPDATE erp_assets SET`).WithArgs(2000.0, 238000.0, "fully_depreciated", int64(2)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()

	res, err := opsSvc.RunMonthlyDepreciation(context.Background(), 1, 1, "2026-04")
	if err != nil {
		t.Fatalf("RunMonthlyDepreciation: %v", err)
	}
	if res.ProcessedCount != 2 || math.Abs(res.TotalDeprAmount-2950.0) > 0.01 {
		t.Fatalf("unexpected run result: %+v", res)
	}
	if res.JournalEntryID == nil || *res.JournalEntryID != 8801 {
		t.Fatalf("expected journal_entry_id=8801, got %v", res.JournalEntryID)
	}
	if len(finMock.postedReqs) != 1 {
		t.Fatalf("expected 1 consolidated GL journal post, got %d", len(finMock.postedReqs))
	}
	glReq := finMock.postedReqs[0]
	if glReq.VoucherType != "depreciation" || !glReq.AutoSubmit {
		t.Fatalf("expected depreciation auto-submit journal, got %+v", glReq)
	}
	var sumDr, sumCr float64
	for _, ln := range glReq.Lines {
		sumDr += ln.DebitBase
		sumCr += ln.CreditBase
	}
	if math.Abs(sumDr-2950.0) > 0.01 || math.Abs(sumCr-2950.0) > 0.01 || math.Abs(sumDr-sumCr) > 0.001 {
		t.Fatalf("unbalanced GL journal! Dr=%.2f Cr=%.2f", sumDr, sumCr)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet sqlmock expectations: %v", err)
	}
}

// ============================================================================
// 5. Gin Route Registration (Zero Wildcard Conflicts), Read-Only Impersonation & 092 SQL Check
// ============================================================================

func TestERPOps_RoutesImpersonationAndMigrationSQL(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		if c.GetHeader("X-RO-Impersonate") == "1" {
			c.Set("impersonating", true)
			c.Set("impersonation_can_edit", false)
		}
		c.Next()
	})
	api := r.Group("/api")
	opsHandler := handler.NewERPOpsHandler(service.NewERPOpsService(nil, nil, nil))
	// Must register all 4 module route groups with zero Gin radix-tree panic!
	opsHandler.RegisterProjectRoutes(api, nil)
	opsHandler.RegisterSupportRoutes(api, nil)
	opsHandler.RegisterHRRoutes(api, nil)
	opsHandler.RegisterAssetRoutes(api, nil)

	mutatingPaths := []struct {
		method string
		path   string
	}{
		{http.MethodPost, "/api/erp/projects/projects"},
		{http.MethodPost, "/api/erp/support/tickets"},
		{http.MethodPost, "/api/erp/hr/employees/sync-from-users"},
		{http.MethodPost, "/api/erp/assets/depreciation/run-monthly"},
	}
	for _, tc := range mutatingPaths {
		req := httptest.NewRequest(tc.method, tc.path, strings.NewReader(`{}`))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-RO-Impersonate", "1")
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("%s %s in read-only impersonation = %d, want 403", tc.method, tc.path, rec.Code)
		}
	}

	// Verify 092 migration SQL idempotency, required Chinese seeds & no duplicate departments columns
	sqlPath := filepath.Join("..", "..", "migrations", "092_erp_projects_support_hr_assets.sql")
	raw, err := os.ReadFile(sqlPath)
	if err != nil {
		t.Fatalf("read 092 migration: %v", err)
	}
	sqlText := string(raw)
	requiredTokens := []string{
		"erp_projects", "erp_project_tasks", "erp_activity_types", "erp_timesheets",
		"方案设计", "研发实施", "现场调试", "售后技术支持", "项目管理",
		"erp_support_slas", "紧急 P1: 1h响应/4h解决", "高 P2: 2h/8h", "常规 P3: 4h/24h", "低 P4: 8h/72h",
		"erp_support_tickets", "erp_warranty_rma", "erp_maintenance_schedules",
		"erp_hr_designations", "erp_hr_employees", "erp_hr_leave_types", "erp_hr_leave_applications", "erp_hr_attendance",
		"年假", "病假", "事假", "调休", "婚假/产假",
		"erp_asset_categories", "电子与办公设备", "生产制造设备", "运输车辆", "办公家具",
		"erp_assets", "erp_asset_depreciation_schedules", "erp_asset_movements", "erp_asset_maintenance",
	}
	for _, tok := range requiredTokens {
		if !strings.Contains(sqlText, tok) {
			t.Fatalf("092 migration missing required token %q", tok)
		}
	}
	if strings.Contains(strings.ToUpper(sqlText), "ALTER TABLE DEPARTMENTS") {
		t.Fatalf("092 migration MUST NOT duplicate departments tree columns (already added in 087)")
	}
}
