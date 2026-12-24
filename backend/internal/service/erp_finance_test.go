package service_test

import (
	"context"
	"database/sql"
	"errors"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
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
// Mock ERPPlatformHooks for isolated Wave 2B finance unit testing
// ============================================================================

type mockFinancePlatformHooks struct {
	seq              int64
	workflowRequired bool
	workflowInstID   int64
	workflowCalls    []model.ERPWorkflowEvalInput
	recordedLinks    []model.ERPDocumentLinkInput
	activities       []model.ERPDocumentActivityInput
	notifications    []model.ERPNotificationInput
	authPerm         *model.ERPEffectivePermission
}

func (m *mockFinancePlatformHooks) IsModuleEnabled(moduleKey string) bool { return true }
func (m *mockFinancePlatformHooks) ModuleConfig(moduleKey string) map[string]any {
	return map[string]any{}
}
func (m *mockFinancePlatformHooks) NextDocNo(_ context.Context, _ *sql.Tx, doctype string) (string, error) {
	m.seq++
	return strings.ToUpper(doctype) + "-202604-000" + string(rune('0'+m.seq)), nil
}
func (m *mockFinancePlatformHooks) RecordLink(_ context.Context, _ *sql.Tx, link model.ERPDocumentLinkInput) error {
	m.recordedLinks = append(m.recordedLinks, link)
	return nil
}
func (m *mockFinancePlatformHooks) LogActivity(_ context.Context, _ *sql.Tx, act model.ERPDocumentActivityInput) error {
	m.activities = append(m.activities, act)
	return nil
}
func (m *mockFinancePlatformHooks) EvaluateWorkflow(_ context.Context, _ *sql.Tx, req model.ERPWorkflowEvalInput) (*model.ERPWorkflowEvalResult, error) {
	m.workflowCalls = append(m.workflowCalls, req)
	if !m.workflowRequired {
		return &model.ERPWorkflowEvalResult{RequiresApproval: false}, nil
	}
	instID := m.workflowInstID
	if instID == 0 {
		instID = 9001
	}
	return &model.ERPWorkflowEvalResult{
		RequiresApproval: true,
		InstanceID:       instID,
		DefinitionName:   "费用报销审批流",
		CurrentStep:      1,
		AssigneeIDs:      []int64{1},
	}, nil
}
func (m *mockFinancePlatformHooks) Authorize(userID int64, moduleKey, doctype, action string) (*model.ERPEffectivePermission, error) {
	if m.authPerm != nil {
		return m.authPerm, nil
	}
	return &model.ERPEffectivePermission{ModuleKey: moduleKey, Doctype: doctype}, nil
}
func (m *mockFinancePlatformHooks) NotifyUsers(userIDs []int64, notif model.ERPNotificationInput) error {
	m.notifications = append(m.notifications, notif)
	return nil
}

func mockUserRolesAndPositions(mock sqlmock.Sqlmock, userID int64, roles, positions []string) {
	roleRows := sqlmock.NewRows([]string{"code"})
	for _, r := range roles {
		roleRows.AddRow(r)
	}
	mock.ExpectQuery(`SELECT r\.code\s+FROM user_roles`).WithArgs(userID).WillReturnRows(roleRows)

	posRows := sqlmock.NewRows([]string{"code"})
	for _, p := range positions {
		posRows.AddRow(p)
	}
	mock.ExpectQuery(`SELECT p\.code\s+FROM trade_user_positions`).WithArgs(userID).WillReturnRows(posRows)
}

// ============================================================================
// 1. Double-Entry Balance Enforcement (Go layer + DB tx SQL SUM)
// ============================================================================

func TestERPFinance_DoubleEntryBalanceRejectionAndPostTx(t *testing.T) {
	// 1a. Pure Go validation rejects unbalanced lines (diff >= 0.005)
	_, _, err := service.ValidateJournalBalance([]model.ERPJournalLine{
		{AccountID: 1, DebitOrig: 1000, DebitBase: 1000},
		{AccountID: 2, CreditOrig: 999.99, CreditBase: 999.99},
	})
	if !errors.Is(err, service.ErrFinanceUnbalancedJournal) {
		t.Fatalf("expected ErrFinanceUnbalancedJournal, got %v", err)
	}

	// 1b. Pure Go validation accepts exact balance (or tiny rounding < 0.005)
	dr, cr, err := service.ValidateJournalBalance([]model.ERPJournalLine{
		{AccountID: 1, DebitOrig: 100, DebitBase: 720.000},
		{AccountID: 2, CreditOrig: 100, CreditBase: 720.000},
	})
	if err != nil || dr != 720 || cr != 720 {
		t.Fatalf("expected balanced 720/720, got dr=%v cr=%v err=%v", dr, cr, err)
	}

	// 1c. PostJournalTx rejects unbalanced entry BEFORE touching DB
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()
	svc := service.NewERPFinanceService(repo.NewERPFinanceRepo(db), &mockFinancePlatformHooks{})

	mock.ExpectBegin()
	tx, err := db.Begin()
	if err != nil {
		t.Fatalf("db.Begin: %v", err)
	}
	_, err = svc.PostJournalTx(context.Background(), tx, model.ERPJournalPostRequest{
		PostingDate: time.Now(),
		VoucherType: "manual",
		Currency:    "CNY",
		Remarks:     "不平衡测试凭证",
		ActorID:     1,
		AutoSubmit:  true,
		Lines: []model.ERPJournalLineInput{
			{AccountID: 10, Debit: 500},
			{AccountID: 20, Credit: 450},
		},
	})
	if !errors.Is(err, service.ErrFinanceUnbalancedJournal) {
		t.Fatalf("PostJournalTx unbalanced error = %v, want ErrFinanceUnbalancedJournal", err)
	}
	mock.ExpectRollback()
	_ = tx.Rollback()

	// 1d. PostJournalTx also verifies SQL SUM inside DB transaction and rejects mismatch
	mock.ExpectBegin()
	tx2, _ := db.Begin()
	now := time.Now()
	mock.ExpectQuery(`INSERT INTO erp_journal_entries`).WillReturnRows(
		sqlmock.NewRows([]string{"id", "created_at", "updated_at"}).AddRow(int64(101), now, now),
	)
	mock.ExpectExec(`DELETE FROM erp_journal_lines`).WithArgs(int64(101)).WillReturnResult(sqlmock.NewResult(0, 0))
	mock.ExpectQuery(`INSERT INTO erp_journal_lines`).WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(1)))
	mock.ExpectQuery(`INSERT INTO erp_journal_lines`).WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(2)))
	// Simulate DB SUM returning unbalanced totals -> must fail before MarkJournalPostedTx!
	mock.ExpectQuery(`SELECT COALESCE\(SUM\(debit_base\), 0\), COALESCE\(SUM\(credit_base\), 0\)`).
		WithArgs(int64(101)).
		WillReturnRows(sqlmock.NewRows([]string{"dr", "cr"}).AddRow(500.0, 490.0))

	_, err = svc.PostJournalTx(context.Background(), tx2, model.ERPJournalPostRequest{
		PostingDate: now,
		VoucherType: "manual",
		Currency:    "CNY",
		ActorID:     1,
		AutoSubmit:  true,
		Lines: []model.ERPJournalLineInput{
			{AccountID: 10, Debit: 500},
			{AccountID: 20, Credit: 500},
		},
	})
	if !errors.Is(err, service.ErrFinanceUnbalancedJournal) {
		t.Fatalf("expected DB-level balance rejection, got %v", err)
	}
	mock.ExpectRollback()
	_ = tx2.Rollback()

	// 1e. Balanced PostJournalTx succeeds end-to-end and posts journal
	mock.ExpectBegin()
	tx3, _ := db.Begin()
	mock.ExpectQuery(`INSERT INTO erp_journal_entries`).WillReturnRows(
		sqlmock.NewRows([]string{"id", "created_at", "updated_at"}).AddRow(int64(102), now, now),
	)
	mock.ExpectExec(`DELETE FROM erp_journal_lines`).WithArgs(int64(102)).WillReturnResult(sqlmock.NewResult(0, 0))
	mock.ExpectQuery(`INSERT INTO erp_journal_lines`).WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(3)))
	mock.ExpectQuery(`INSERT INTO erp_journal_lines`).WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(4)))
	mock.ExpectQuery(`SELECT COALESCE\(SUM\(debit_base\), 0\), COALESCE\(SUM\(credit_base\), 0\)`).
		WithArgs(int64(102)).
		WillReturnRows(sqlmock.NewRows([]string{"dr", "cr"}).AddRow(1200.0, 1200.0))
	mock.ExpectExec(`UPDATE erp_journal_entries\s+SET status = 'posted'`).
		WithArgs(int64(102), 1200.0, 1200.0, sqlmock.AnyArg()).
		WillReturnResult(sqlmock.NewResult(0, 1))

	jeID, err := svc.PostJournalTx(context.Background(), tx3, model.ERPJournalPostRequest{
		PostingDate: now,
		VoucherType: "manual",
		Currency:    "CNY",
		ActorID:     1,
		AutoSubmit:  true,
		Lines: []model.ERPJournalLineInput{
			{AccountID: 10, Debit: 1200},
			{AccountID: 20, Credit: 1200},
		},
	})
	if err != nil || jeID != 102 {
		t.Fatalf("balanced PostJournalTx failed: id=%d err=%v", jeID, err)
	}
	mock.ExpectCommit()
	_ = tx3.Commit()

	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet sqlmock expectations: %v", err)
	}
}

// ============================================================================
// 2. Posted Journal Immutability & Reversal Entry Creation
// ============================================================================

func TestERPFinance_JournalImmutabilityAndReversal(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()
	svc := service.NewERPFinanceService(repo.NewERPFinanceRepo(db), &mockFinancePlatformHooks{})
	now := time.Now()

	journalCols := []string{
		"id", "voucher_no", "voucher_type", "posting_date", "period",
		"source_type", "source_id", "source_no", "reversed_entry_id",
		"currency", "total_debit", "total_credit", "status", "remarks",
		"created_by", "created_by_name", "posted_by", "posted_by_name",
		"posted_at", "created_at", "updated_at",
	}
	lineCols := []string{
		"id", "entry_id", "line_no", "account_id", "account_code", "account_name",
		"cost_center_id", "cost_center_name", "project_id", "party_type", "party_id",
		"currency", "exchange_rate", "debit_orig", "credit_orig", "debit_base", "credit_base", "remarks",
	}

	// 2a. Deleting a posted journal MUST be rejected as immutable
	mockUserRolesAndPositions(mock, 1, []string{"admin"}, nil)
	mock.ExpectQuery(`SELECT je\.id, je\.voucher_no`).WithArgs(int64(50)).WillReturnRows(
		sqlmock.NewRows(journalCols).AddRow(
			int64(50), "JV-202604-0001", "manual", now, "2026-04",
			"", nil, "", nil, "CNY", 1000.0, 1000.0, "posted", "原始凭证",
			int64(1), "admin", int64(1), "admin", now, now, now,
		),
	)
	mock.ExpectQuery(`SELECT l\.id, l\.entry_id`).WithArgs(int64(50)).WillReturnRows(
		sqlmock.NewRows(lineCols).
			AddRow(int64(1), int64(50), 1, int64(10), "100201", "银行存款", nil, "", nil, "", nil, "CNY", 1.0, 1000.0, 0.0, 1000.0, 0.0, "收款").
			AddRow(int64(2), int64(50), 2, int64(20), "6001", "主营业务收入", nil, "", nil, "", nil, "CNY", 1.0, 0.0, 1000.0, 0.0, 1000.0, "收入"),
	)
	if err := svc.DeleteJournalEntry(context.Background(), 1, 50); !errors.Is(err, service.ErrFinanceJournalImmutable) {
		t.Fatalf("expected ErrFinanceJournalImmutable on delete posted journal, got %v", err)
	}

	// 2b. Reversing a posted journal creates a new reversal entry with reversed_entry_id=50 and swapped lines
	mock.ExpectBegin()
	tx, _ := db.Begin()
	mock.ExpectQuery(`SELECT je\.id, je\.voucher_no`).WithArgs(int64(50)).WillReturnRows(
		sqlmock.NewRows(journalCols).AddRow(
			int64(50), "JV-202604-0001", "manual", now, "2026-04",
			"", nil, "", nil, "CNY", 1000.0, 1000.0, "posted", "原始凭证",
			int64(1), "admin", int64(1), "admin", now, now, now,
		),
	)
	mock.ExpectQuery(`SELECT l\.id, l\.entry_id`).WithArgs(int64(50)).WillReturnRows(
		sqlmock.NewRows(lineCols).
			AddRow(int64(1), int64(50), 1, int64(10), "100201", "银行存款", nil, "", nil, "", nil, "CNY", 1.0, 1000.0, 0.0, 1000.0, 0.0, "收款").
			AddRow(int64(2), int64(50), 2, int64(20), "6001", "主营业务收入", nil, "", nil, "", nil, "CNY", 1.0, 0.0, 1000.0, 0.0, 1000.0, "收入"),
	)
	// New reversal entry inserted with voucher_type='reversal' and reversed_entry_id=50
	mock.ExpectQuery(`INSERT INTO erp_journal_entries`).
		WithArgs(sqlmock.AnyArg(), "reversal", sqlmock.AnyArg(), sqlmock.AnyArg(), "", nil, "", int64(50), "CNY", 1000.0, 1000.0, "draft", sqlmock.AnyArg(), sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"id", "created_at", "updated_at"}).AddRow(int64(51), now, now))
	mock.ExpectExec(`DELETE FROM erp_journal_lines`).WithArgs(int64(51)).WillReturnResult(sqlmock.NewResult(0, 0))
	// Swapped line 1: acct 10 now Credit 1000
	mock.ExpectQuery(`INSERT INTO erp_journal_lines`).
		WithArgs(int64(51), 1, int64(10), nil, nil, "", nil, "CNY", 1.0, 0.0, 1000.0, 0.0, 1000.0, sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(11)))
	// Swapped line 2: acct 20 now Debit 1000
	mock.ExpectQuery(`INSERT INTO erp_journal_lines`).
		WithArgs(int64(51), 2, int64(20), nil, nil, "", nil, "CNY", 1.0, 1000.0, 0.0, 1000.0, 0.0, sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(12)))
	mock.ExpectQuery(`SELECT COALESCE\(SUM\(debit_base\), 0\), COALESCE\(SUM\(credit_base\), 0\)`).
		WithArgs(int64(51)).WillReturnRows(sqlmock.NewRows([]string{"dr", "cr"}).AddRow(1000.0, 1000.0))
	mock.ExpectExec(`UPDATE erp_journal_entries\s+SET status = 'posted'`).
		WithArgs(int64(51), 1000.0, 1000.0, sqlmock.AnyArg()).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`UPDATE erp_journal_entries SET status = 'reversed'`).
		WithArgs(int64(50)).WillReturnResult(sqlmock.NewResult(0, 1))

	revID, err := svc.ReverseJournalTx(context.Background(), tx, 50, 1, "错账红冲")
	if err != nil || revID != 51 {
		t.Fatalf("ReverseJournalTx failed: revID=%d err=%v", revID, err)
	}
	mock.ExpectCommit()
	_ = tx.Commit()

	// 2c. Reversing an already-reversed journal MUST be rejected
	mock.ExpectBegin()
	tx2, _ := db.Begin()
	mock.ExpectQuery(`SELECT je\.id, je\.voucher_no`).WithArgs(int64(50)).WillReturnRows(
		sqlmock.NewRows(journalCols).AddRow(
			int64(50), "JV-202604-0001", "manual", now, "2026-04",
			"", nil, "", nil, "CNY", 1000.0, 1000.0, "reversed", "原始凭证",
			int64(1), "admin", int64(1), "admin", now, now, now,
		),
	)
	mock.ExpectQuery(`SELECT l\.id, l\.entry_id`).WithArgs(int64(50)).WillReturnRows(sqlmock.NewRows(lineCols))
	if _, err := svc.ReverseJournalTx(context.Background(), tx2, 50, 1, "二次冲销"); !errors.Is(err, service.ErrFinanceJournalImmutable) {
		t.Fatalf("expected ErrFinanceJournalImmutable when reversing already-reversed journal, got %v", err)
	}
	mock.ExpectRollback()
	_ = tx2.Rollback()

	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet sqlmock expectations: %v", err)
	}
}

// ============================================================================
// 3. Realized FX Gain/Loss Calculation & Full Payment Allocation Posting (660302)
// ============================================================================

func TestERPFinance_RealizedFXGainLossCalculationAndPosting(t *testing.T) {
	// 3a. Pure math verification across all 4 FX directions
	if got := service.CalculateRealizedFXGainLoss("receive", 1000, 7.20, 7.35); got != 150.0 {
		t.Fatalf("AR receive FX gain = %.4f, want +150.0000", got)
	}
	if got := service.CalculateRealizedFXGainLoss("receive", 1000, 7.20, 7.05); got != -150.0 {
		t.Fatalf("AR receive FX loss = %.4f, want -150.0000", got)
	}
	if got := service.CalculateRealizedFXGainLoss("pay", 1000, 7.20, 7.00); got != 200.0 {
		t.Fatalf("AP pay FX gain = %.4f, want +200.0000", got)
	}
	if got := service.CalculateRealizedFXGainLoss("pay", 1000, 7.20, 7.40); got != -200.0 {
		t.Fatalf("AP pay FX loss = %.4f, want -200.0000", got)
	}

	// 3b. End-to-end transactional SubmitPayment for USD $1,000 @ 7.35 against AR invoice @ 7.20:
	//     Must credit 660302 (account_id=6602) by 150.00, clear AR (1122) by 7200.00,
	//     debit Bank (1012) by 7350.00, update AR invoice to 'paid', and increment bank balance +1000!
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()
	hooks := &mockFinancePlatformHooks{}
	svc := service.NewERPFinanceService(repo.NewERPFinanceRepo(db), hooks)
	now := time.Now()

	mockUserRolesAndPositions(mock, 1, []string{"finance_manager"}, nil)
	mock.ExpectBegin()

	payCols := []string{
		"id", "payment_no", "payment_type", "party_type", "party_id", "party_name",
		"payment_date", "from_bank_account_id", "from_bank_name", "to_bank_account_id", "to_bank_name",
		"payment_method", "currency", "exchange_rate", "amount", "base_amount",
		"target_currency", "target_exchange_rate", "target_amount",
		"fee_amount", "fx_gain_loss_base", "reference_no", "attachment_id",
		"clearance_date", "status", "journal_entry_id", "remarks",
		"created_by", "submitted_at", "cancelled_at", "created_at", "updated_at",
	}
	allocCols := []string{
		"id", "payment_id", "voucher_type", "voucher_id", "voucher_no",
		"allocated_amount", "voucher_exchange_rate", "fx_gain_loss_base",
	}
	bankCols := []string{
		"id", "name", "account_type", "bank_name", "account_no", "currency",
		"gl_account_id", "gl_code", "gl_name", "opening_balance", "current_balance",
		"is_default", "enabled", "notes", "created_at", "updated_at",
	}
	arCols := []string{
		"id", "invoice_no", "invoice_type", "return_against_id", "return_against_no",
		"customer_id", "customer_name", "trade_order_id", "trade_order_no",
		"project_id", "owner_id", "owner_name", "cost_center_id", "cost_center_name",
		"invoice_date", "due_date", "payment_term_id", "currency", "exchange_rate",
		"subtotal", "tax_amount", "discount_amount", "total_amount", "base_total_amount",
		"credit_applied_amount", "paid_amount", "outstanding_amount", "status",
		"payment_schedule", "journal_entry_id", "notes", "custom_fields",
		"created_by", "submitted_at", "cancelled_at", "created_at", "updated_at",
	}

	// Load draft payment #77
	mock.ExpectQuery(`SELECT p\.id, p\.payment_no`).WithArgs(int64(77)).WillReturnRows(
		sqlmock.NewRows(payCols).AddRow(
			int64(77), "PAY-202604-0001", "receive", "customer", int64(5), "ACME Corp",
			now, nil, "", int64(2), "PayPal 外币户 (USD)",
			"PayPal", "USD", 7.35, 1000.0, 7350.0,
			"USD", 7.35, 0.0,
			0.0, 0.0, "PP-TX-99", nil,
			nil, "draft", nil, "收款核销",
			int64(1), nil, nil, now, now,
		),
	)
	mock.ExpectQuery(`SELECT id, payment_id, voucher_type`).WithArgs(int64(77)).WillReturnRows(
		sqlmock.NewRows(allocCols).AddRow(int64(1), int64(77), "ar_invoice", int64(88), "AR-202604-0001", 1000.0, 7.20, 0.0),
	)

	// Resolve system account IDs (1122, 2202, 2203, 1123, 2241, 660301, 660302, 100201)
	acctLookup := map[string]int64{
		"1122": 1122, "2202": 2202, "2203": 2203, "1123": 1123,
		"2241": 2241, "660301": 660301, "660302": 660302, "100201": 100201,
	}
	for _, code := range []string{"1122", "2202", "2203", "1123", "2241", "660301", "660302", "100201"} {
		mock.ExpectQuery(`SELECT id FROM erp_accounts WHERE code = \$1`).WithArgs(code).
			WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(acctLookup[code]))
	}

	// Load PayPal bank account #2 (GL account 1012)
	mock.ExpectQuery(`SELECT b\.id, b\.name, b\.account_type`).WithArgs(int64(2)).WillReturnRows(
		sqlmock.NewRows(bankCols).AddRow(
			int64(2), "PayPal 外币户 (USD)", "paypal", "PayPal", "", "USD",
			int64(1012), "1012", "第三方支付", 0.0, 500.0, false, true, "", now, now,
		),
	)

	// Load AR Invoice #88 ($1,000 @ 7.20, outstanding=1000)
	mock.ExpectQuery(`SELECT i\.id, i\.invoice_no`).WithArgs(int64(88)).WillReturnRows(
		sqlmock.NewRows(arCols).AddRow(
			int64(88), "AR-202604-0001", "invoice", nil, "",
			int64(5), "ACME Corp", nil, "",
			nil, int64(1), "admin", nil, "",
			now, now, nil, "USD", 7.20,
			1000.0, 0.0, 0.0, 1000.0, 7200.0,
			0.0, 0.0, 1000.0, "unpaid",
			[]byte(`[]`), int64(10), "", []byte(`{}`),
			int64(1), now, nil, now, now,
		),
	)
	mock.ExpectQuery(`SELECT it\.id, it\.invoice_id`).WithArgs(int64(88)).WillReturnRows(
		sqlmock.NewRows([]string{"id", "invoice_id", "line_no", "item_id", "sku", "item_name", "qty", "unit", "unit_price", "tax_rate", "tax_amount", "line_amount", "income_account_id", "code", "name", "notes"}),
	)

	// AR Invoice updated to paid=1000, outstanding=0, status='paid', plus auto-resolve dunning
	mock.ExpectExec(`UPDATE erp_ar_invoices\s+SET paid_amount = \$2, outstanding_amount = \$3, status = \$4`).
		WithArgs(int64(88), 1000.0, 0.0, "paid").WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`UPDATE erp_dunning_notices SET status = 'resolved'`).
		WithArgs(int64(88)).WillReturnResult(sqlmock.NewResult(0, 0))

	// Bank account balance incremented by +1000.0
	mock.ExpectExec(`UPDATE erp_bank_accounts SET current_balance = current_balance \+ \$2`).
		WithArgs(int64(2), 1000.0).WillReturnResult(sqlmock.NewResult(0, 1))

	// Balanced GL journal created: Debit Bank (1012) 7350, Credit AR (1122) 7200, Credit FX Gain (660302) 150!
	mock.ExpectQuery(`INSERT INTO erp_journal_entries`).WillReturnRows(
		sqlmock.NewRows([]string{"id", "created_at", "updated_at"}).AddRow(int64(300), now, now),
	)
	mock.ExpectExec(`DELETE FROM erp_journal_lines`).WithArgs(int64(300)).WillReturnResult(sqlmock.NewResult(0, 0))
	// Line 1: Debit 1012 (Bank) 7350
	mock.ExpectQuery(`INSERT INTO erp_journal_lines`).
		WithArgs(int64(300), 1, int64(1012), nil, nil, "", nil, "USD", 7.35, 1000.0, 0.0, 7350.0, 0.0, sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(301)))
	// Line 2: Credit 1122 (AR) 7200
	mock.ExpectQuery(`INSERT INTO erp_journal_lines`).
		WithArgs(int64(300), 2, int64(1122), nil, nil, "customer", int64(5), "USD", 7.20, 0.0, 1000.0, 0.0, 7200.0, sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(302)))
	// Line 3: Credit 660302 (FX Gain) 150
	mock.ExpectQuery(`INSERT INTO erp_journal_lines`).
		WithArgs(int64(300), 3, int64(660302), nil, nil, "", nil, "CNY", 1.0, 0.0, 150.0, 0.0, 150.0, sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(303)))
	// DB balance verify: 7350 == 7350
	mock.ExpectQuery(`SELECT COALESCE\(SUM\(debit_base\), 0\), COALESCE\(SUM\(credit_base\), 0\)`).
		WithArgs(int64(300)).WillReturnRows(sqlmock.NewRows([]string{"dr", "cr"}).AddRow(7350.0, 7350.0))
	mock.ExpectExec(`UPDATE erp_journal_entries\s+SET status = 'posted'`).
		WithArgs(int64(300), 7350.0, 7350.0, sqlmock.AnyArg()).WillReturnResult(sqlmock.NewResult(0, 1))

	// Payment marked submitted with fx_gain_loss_base = +150.0 & updated allocation row
	mock.ExpectExec(`UPDATE erp_payments\s+SET status = 'submitted', fx_gain_loss_base = \$2`).
		WithArgs(int64(77), 150.0, int64(300)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`DELETE FROM erp_payment_allocations`).WithArgs(int64(77)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(`INSERT INTO erp_payment_allocations`).
		WithArgs(int64(77), "ar_invoice", int64(88), "AR-202604-0001", 1000.0, 7.20, 150.0).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(2)))
	mock.ExpectCommit()

	// Final reload of submitted payment
	mock.ExpectQuery(`SELECT p\.id, p\.payment_no`).WithArgs(int64(77)).WillReturnRows(
		sqlmock.NewRows(payCols).AddRow(
			int64(77), "PAY-202604-0001", "receive", "customer", int64(5), "ACME Corp",
			now, nil, "", int64(2), "PayPal 外币户 (USD)",
			"PayPal", "USD", 7.35, 1000.0, 7350.0,
			"USD", 7.35, 0.0,
			0.0, 150.0, "PP-TX-99", nil,
			nil, "submitted", int64(300), "收款核销",
			int64(1), now, nil, now, now,
		),
	)
	mock.ExpectQuery(`SELECT id, payment_id, voucher_type`).WithArgs(int64(77)).WillReturnRows(
		sqlmock.NewRows(allocCols).AddRow(int64(2), int64(77), "ar_invoice", int64(88), "AR-202604-0001", 1000.0, 7.20, 150.0),
	)

	res, err := svc.SubmitPayment(context.Background(), 1, 1, 77)
	if err != nil {
		t.Fatalf("SubmitPayment failed: %v", err)
	}
	if res.Status != "submitted" || res.FXGainLossBase != 150.0 {
		t.Fatalf("unexpected submitted payment: status=%s fx=%v", res.Status, res.FXGainLossBase)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet sqlmock expectations: %v", err)
	}
}

// ============================================================================
// 4. Aging Bucket Math (未到期 / 0-30 / 31-60 / 61-90 / 91-120 / 120+)
// ============================================================================

func TestERPFinance_AgingBucketMath(t *testing.T) {
	asOf := time.Date(2026, 6, 30, 0, 0, 0, 0, time.UTC)

	cases := []struct {
		dueDate    string
		wantBucket string
		wantDays   int
	}{
		{"2026-07-15", "not_due", 0}, // future -> not due
		{"2026-06-30", "not_due", 0}, // due today -> not due
		{"2026-06-29", "0-30", 1},    // 1 day overdue
		{"2026-05-31", "0-30", 30},   // exact 30 days overdue
		{"2026-05-30", "31-60", 31},  // 31 days overdue
		{"2026-05-01", "31-60", 60},  // exact 60 days overdue
		{"2026-04-30", "61-90", 61},  // 61 days overdue
		{"2026-04-01", "61-90", 90},  // exact 90 days overdue
		{"2026-03-31", "91-120", 91}, // 91 days overdue
		{"2026-03-02", "91-120", 120},
		{"2026-03-01", "120+", 121},
		{"2025-12-01", "120+", 211},
	}

	for _, tc := range cases {
		due, _ := time.Parse("2006-01-02", tc.dueDate)
		gotBucket, gotDays := service.ClassifyAgingBucket(due, asOf)
		if gotBucket != tc.wantBucket || gotDays != tc.wantDays {
			t.Errorf("ClassifyAgingBucket(due=%s, asOf=2026-06-30) = (%s, %d), want (%s, %d)",
				tc.dueDate, gotBucket, gotDays, tc.wantBucket, tc.wantDays)
		}
	}

	cust1 := int64(101)
	cust2 := int64(102)
	report := service.BuildAgingReport("ar", "2026-06-30", []model.ERPAgingVoucherRow{
		{VoucherID: 1, VoucherNo: "AR-1", PartyID: &cust1, PartyName: "北美大客户", DueDate: "2026-07-10", Currency: "USD", ExchangeRate: 7.2, OutstandingAmount: 100, OutstandingBase: 720},
		{VoucherID: 2, VoucherNo: "AR-2", PartyID: &cust1, PartyName: "北美大客户", DueDate: "2026-06-15", Currency: "CNY", ExchangeRate: 1, OutstandingAmount: 500, OutstandingBase: 500},
		{VoucherID: 3, VoucherNo: "AR-3", PartyID: &cust2, PartyName: "欧洲贸易商", DueDate: "2026-05-15", Currency: "CNY", ExchangeRate: 1, OutstandingAmount: 800, OutstandingBase: 800},
		{VoucherID: 4, VoucherNo: "AR-4", PartyID: &cust2, PartyName: "欧洲贸易商", DueDate: "2026-04-15", Currency: "CNY", ExchangeRate: 1, OutstandingAmount: 900, OutstandingBase: 900},
		{VoucherID: 5, VoucherNo: "AR-5", PartyID: &cust2, PartyName: "欧洲贸易商", DueDate: "2026-03-15", Currency: "CNY", ExchangeRate: 1, OutstandingAmount: 1000, OutstandingBase: 1000},
		{VoucherID: 6, VoucherNo: "AR-6", PartyID: &cust2, PartyName: "欧洲贸易商", DueDate: "2026-01-01", Currency: "CNY", ExchangeRate: 1, OutstandingAmount: 1200, OutstandingBase: 1200},
	})

	if report.Totals.NotDue != 720 ||
		report.Totals.Days0To30 != 500 ||
		report.Totals.Days31To60 != 800 ||
		report.Totals.Days61To90 != 900 ||
		report.Totals.Days91To120 != 1000 ||
		report.Totals.Days120Plus != 1200 ||
		math.Abs(report.Totals.Total-5120) > 0.001 {
		t.Fatalf("unexpected aging totals: %+v", report.Totals)
	}
	if len(report.Parties) != 2 || report.Parties[0].PartyName != "欧洲贸易商" {
		t.Fatalf("expected 2 parties sorted descending by total, got %+v", report.Parties)
	}
}

// ============================================================================
// 5. Strict RBAC Isolation (Sales vs Purchasing) & Read-Only Impersonation 403
// ============================================================================

func TestERPFinance_RBACIsolationAndReadOnlyImpersonation(t *testing.T) {
	// 5a. Pure RBAC resolution checks
	salesProf := service.ResolveFinanceAccessProfile(10, []string{"sales_rep"}, []string{"sales"}, nil)
	if !salesProf.CanViewAR || !salesProf.OnlyOwnAR || salesProf.CanViewAP || salesProf.CanViewGL || salesProf.CanViewProfit {
		t.Fatalf("sales profile violated isolation: %+v", salesProf)
	}

	buyProf := service.ResolveFinanceAccessProfile(20, []string{"purchase_manager"}, []string{"purchasing"}, nil)
	if !buyProf.CanViewAP || buyProf.CanViewAR || buyProf.CanViewGL || buyProf.CanViewProfit {
		t.Fatalf("purchasing profile violated isolation: %+v", buyProf)
	}

	clerkProf := service.ResolveFinanceAccessProfile(30, []string{"finance_clerk"}, nil, nil)
	if !clerkProf.CanViewAR || !clerkProf.CanViewAP || !clerkProf.CanViewGL || clerkProf.CanCancel {
		t.Fatalf("finance_clerk profile mismatch: %+v", clerkProf)
	}

	// 5b. Service & HTTP Handler enforcement
	gin.SetMode(gin.TestMode)
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()
	svc := service.NewERPFinanceService(repo.NewERPFinanceRepo(db), &mockFinancePlatformHooks{})
	h := handler.NewERPFinanceHandler(svc)

	r := gin.New()
	r.Use(func(c *gin.Context) {
		switch c.GetHeader("X-Test-Role") {
		case "sales":
			c.Set("user_id", int64(10))
		case "purchasing":
			c.Set("user_id", int64(20))
		default:
			c.Set("user_id", int64(1))
		}
		if c.GetHeader("X-Test-RO-Impersonate") == "1" {
			c.Set("impersonating", true)
			c.Set("impersonation_can_edit", false)
		}
		c.Next()
	})
	h.RegisterRoutes(r.Group("/api"), nil)

	// Sales attempting GET /ap-bills -> 403 Forbidden
	mockUserRolesAndPositions(mock, 10, []string{"sales_rep"}, []string{"sales"})
	req1 := httptest.NewRequest(http.MethodGet, "/api/erp/finance/ap-bills", nil)
	req1.Header.Set("X-Test-Role", "sales")
	rec1 := httptest.NewRecorder()
	r.ServeHTTP(rec1, req1)
	if rec1.Code != http.StatusForbidden {
		t.Fatalf("sales GET /ap-bills status = %d, want 403, body=%s", rec1.Code, rec1.Body.String())
	}

	// Sales attempting GET /reports/ap-aging -> 403 Forbidden
	mockUserRolesAndPositions(mock, 10, []string{"sales_rep"}, []string{"sales"})
	req2 := httptest.NewRequest(http.MethodGet, "/api/erp/finance/reports/ap-aging", nil)
	req2.Header.Set("X-Test-Role", "sales")
	rec2 := httptest.NewRecorder()
	r.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusForbidden {
		t.Fatalf("sales GET /reports/ap-aging status = %d, want 403", rec2.Code)
	}

	// Purchasing attempting GET /ar-invoices -> 403 Forbidden
	mockUserRolesAndPositions(mock, 20, []string{"purchase_manager"}, []string{"purchasing"})
	req3 := httptest.NewRequest(http.MethodGet, "/api/erp/finance/ar-invoices", nil)
	req3.Header.Set("X-Test-Role", "purchasing")
	rec3 := httptest.NewRecorder()
	r.ServeHTTP(rec3, req3)
	if rec3.Code != http.StatusForbidden {
		t.Fatalf("purchasing GET /ar-invoices status = %d, want 403, body=%s", rec3.Code, rec3.Body.String())
	}

	// Purchasing attempting GET /reports/pnl -> 403 Forbidden
	mockUserRolesAndPositions(mock, 20, []string{"purchase_manager"}, []string{"purchasing"})
	req4 := httptest.NewRequest(http.MethodGet, "/api/erp/finance/reports/pnl", nil)
	req4.Header.Set("X-Test-Role", "purchasing")
	rec4 := httptest.NewRecorder()
	r.ServeHTTP(rec4, req4)
	if rec4.Code != http.StatusForbidden {
		t.Fatalf("purchasing GET /reports/pnl status = %d, want 403", rec4.Code)
	}

	// Read-only impersonation attempting POST /ar-invoices -> 403 Forbidden
	req5 := httptest.NewRequest(http.MethodPost, "/api/erp/finance/ar-invoices", strings.NewReader(`{}`))
	req5.Header.Set("Content-Type", "application/json")
	req5.Header.Set("X-Test-RO-Impersonate", "1")
	rec5 := httptest.NewRecorder()
	r.ServeHTTP(rec5, req5)
	if rec5.Code != http.StatusForbidden {
		t.Fatalf("read-only impersonation POST /ar-invoices status = %d, want 403", rec5.Code)
	}

	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet sqlmock expectations: %v", err)
	}
}

// ============================================================================
// 6. Expense Claim Workflow Submission & HandleWorkflowDecision Callback
// ============================================================================

func TestERPFinance_ExpenseClaimWorkflowAndCallback(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	hooks := &mockFinancePlatformHooks{workflowRequired: true, workflowInstID: 777}
	svc := service.NewERPFinanceService(repo.NewERPFinanceRepo(db), hooks)
	now := time.Now()

	claimCols := []string{
		"id", "claim_no", "applicant_id", "applicant_name",
		"department_id", "dept_name", "cost_center_id", "cc_name",
		"project_id", "trade_order_id", "title", "claim_date",
		"currency", "exchange_rate", "total_amount", "base_total_amount",
		"approved_amount", "paid_amount", "status", "workflow_instance_id",
		"approver_id", "approver_name", "approved_at", "reject_reason",
		"payment_id", "journal_entry_id", "notes", "created_at", "updated_at",
	}
	itemCols := []string{
		"id", "claim_id", "line_no", "expense_date", "category",
		"account_id", "acct_code", "acct_name", "description", "amount", "attachment_id",
	}

	// 6a. SubmitExpenseClaim triggers EvaluateWorkflow -> pending_approval
	mock.ExpectBegin()
	mock.ExpectQuery(`SELECT e\.id, e\.claim_no`).WithArgs(int64(44)).WillReturnRows(
		sqlmock.NewRows(claimCols).AddRow(
			int64(44), "EXP-202604-0001", int64(8), "小王",
			int64(2), "外贸一部", nil, "",
			nil, nil, "广交会差旅报销", now,
			"CNY", 1.0, 2500.0, 2500.0,
			0.0, 0.0, "draft", nil,
			nil, "", nil, "",
			nil, nil, "", now, now,
		),
	)
	mock.ExpectQuery(`SELECT it\.id, it\.claim_id`).WithArgs(int64(44)).WillReturnRows(
		sqlmock.NewRows(itemCols).AddRow(
			int64(1), int64(44), 1, now, "差旅费", int64(660202), "660202", "差旅费", "高铁票+酒店", 2500.0, nil,
		),
	)
	mockUserRolesAndPositions(mock, 8, []string{"sales_rep"}, []string{"sales"})
	mock.ExpectQuery(`SELECT id FROM erp_accounts WHERE code = \$1`).WithArgs("660202").
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(660202)))
	mock.ExpectExec(`UPDATE erp_expense_claims\s+SET status = \$2, workflow_instance_id`).
		WithArgs(int64(44), "pending_approval", int64(777), nil, "").
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()

	// Final reload after submit
	mock.ExpectQuery(`SELECT e\.id, e\.claim_no`).WithArgs(int64(44)).WillReturnRows(
		sqlmock.NewRows(claimCols).AddRow(
			int64(44), "EXP-202604-0001", int64(8), "小王",
			int64(2), "外贸一部", nil, "",
			nil, nil, "广交会差旅报销", now,
			"CNY", 1.0, 2500.0, 2500.0,
			0.0, 0.0, "pending_approval", int64(777),
			nil, "", nil, "",
			nil, nil, "", now, now,
		),
	)
	mock.ExpectQuery(`SELECT it\.id, it\.claim_id`).WithArgs(int64(44)).WillReturnRows(
		sqlmock.NewRows(itemCols).AddRow(
			int64(1), int64(44), 1, now, "差旅费", int64(660202), "660202", "差旅费", "高铁票+酒店", 2500.0, nil,
		),
	)

	submitted, err := svc.SubmitExpenseClaim(context.Background(), 8, 8, 44)
	if err != nil {
		t.Fatalf("SubmitExpenseClaim failed: %v", err)
	}
	if submitted.Status != "pending_approval" || len(hooks.workflowCalls) != 1 || hooks.workflowCalls[0].Doctype != "expense_claim" {
		t.Fatalf("expected workflow evaluation into pending_approval, got status=%s calls=%d", submitted.Status, len(hooks.workflowCalls))
	}

	// 6b. HandleWorkflowDecision(approved=true) posts accrual GL (Debit 660202 / Credit 2241) and marks approved
	mock.ExpectBegin()
	tx, _ := db.Begin()
	mock.ExpectQuery(`SELECT e\.id, e\.claim_no`).WithArgs(int64(44)).WillReturnRows(
		sqlmock.NewRows(claimCols).AddRow(
			int64(44), "EXP-202604-0001", int64(8), "小王",
			int64(2), "外贸一部", nil, "",
			nil, nil, "广交会差旅报销", now,
			"CNY", 1.0, 2500.0, 2500.0,
			0.0, 0.0, "pending_approval", int64(777),
			nil, "", nil, "",
			nil, nil, "", now, now,
		),
	)
	mock.ExpectQuery(`SELECT it\.id, it\.claim_id`).WithArgs(int64(44)).WillReturnRows(
		sqlmock.NewRows(itemCols).AddRow(
			int64(1), int64(44), 1, now, "差旅费", int64(660202), "660202", "差旅费", "高铁票+酒店", 2500.0, nil,
		),
	)
	mock.ExpectQuery(`SELECT id FROM erp_accounts WHERE code = \$1`).WithArgs("2241").
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(2241)))
	mock.ExpectQuery(`SELECT id FROM erp_accounts WHERE code = \$1`).WithArgs("660202").
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(660202)))
	mock.ExpectQuery(`INSERT INTO erp_journal_entries`).WillReturnRows(
		sqlmock.NewRows([]string{"id", "created_at", "updated_at"}).AddRow(int64(400), now, now),
	)
	mock.ExpectExec(`DELETE FROM erp_journal_lines`).WithArgs(int64(400)).WillReturnResult(sqlmock.NewResult(0, 0))
	mock.ExpectQuery(`INSERT INTO erp_journal_lines`).WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(401)))
	mock.ExpectQuery(`INSERT INTO erp_journal_lines`).WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(402)))
	mock.ExpectQuery(`SELECT COALESCE\(SUM\(debit_base\), 0\), COALESCE\(SUM\(credit_base\), 0\)`).
		WithArgs(int64(400)).WillReturnRows(sqlmock.NewRows([]string{"dr", "cr"}).AddRow(2500.0, 2500.0))
	mock.ExpectExec(`UPDATE erp_journal_entries\s+SET status = 'posted'`).
		WithArgs(int64(400), 2500.0, 2500.0, sqlmock.AnyArg()).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`UPDATE erp_expense_claims\s+SET status = \$2`).
		WithArgs(int64(44), "approved", nil, int64(1), 2500.0, int64(400)).
		WillReturnResult(sqlmock.NewResult(0, 1))

	if err := svc.HandleWorkflowDecision(context.Background(), tx, "expense_claim", 44, true, 1); err != nil {
		t.Fatalf("HandleWorkflowDecision failed: %v", err)
	}
	mock.ExpectCommit()
	_ = tx.Commit()

	if len(hooks.notifications) == 0 {
		t.Fatalf("expected approval notification sent to applicant")
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet sqlmock expectations: %v", err)
	}
}

// ============================================================================
// 7. Migration 089_erp_finance.sql Integrity & 42-Account China GAAP Seed Audit
// ============================================================================

func TestERPFinance_Migration089ChinaGAAP42Accounts(t *testing.T) {
	migPath := filepath.Join("..", "..", "migrations", "089_erp_finance.sql")
	raw, err := os.ReadFile(migPath)
	if err != nil {
		t.Fatalf("read 089_erp_finance.sql: %v", err)
	}
	sqlText := string(raw)

	// Verify exact 42 China GAAP account codes seeded (1001 .. 660302)
	re := regexp.MustCompile(`\(\s*'(\d{4,6})'\s*,\s*'[^']+'`)
	matches := re.FindAllStringSubmatch(sqlText, -1)
	seen := map[string]bool{}
	for _, m := range matches {
		seen[m[1]] = true
	}
	if len(seen) != 42 {
		t.Fatalf("expected exactly 42 pre-seeded China GAAP accounts, found %d", len(seen))
	}
	for _, requiredCode := range []string{"1001", "100201", "1012", "1122", "1405", "1601", "1602", "2202", "2203", "2241", "4001", "6001", "6401", "660203", "660301", "660302"} {
		if !seen[requiredCode] {
			t.Fatalf("missing required China GAAP account code %s", requiredCode)
		}
	}
	// Verify required default seeds
	for _, seed := range []string{
		"公司总部",
		"公司基本户 (CNY)",
		"PayPal 外币户 (USD)",
		"现金账户 (CNY)",
		"款到发货 100%",
		"30% 定金 + 70% 发货前",
		"月结 30 天",
		"NUMERIC(18,4)",
		"ON CONFLICT",
	} {
		if !strings.Contains(sqlText, seed) {
			t.Fatalf("089_erp_finance.sql missing required seed/clause: %q", seed)
		}
	}
}
