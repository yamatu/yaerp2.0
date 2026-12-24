package repo

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"yaerp/internal/model"
)

type ERPFinanceRepo struct {
	db *sql.DB
}

func NewERPFinanceRepo(db *sql.DB) *ERPFinanceRepo {
	return &ERPFinanceRepo{db: db}
}

func (r *ERPFinanceRepo) DB() *sql.DB {
	return r.db
}

type financeQueryer interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

func (r *ERPFinanceRepo) q(tx *sql.Tx) financeQueryer {
	if tx != nil {
		return tx
	}
	return r.db
}

func finNullInt64Ptr(v sql.NullInt64) *int64 {
	if !v.Valid {
		return nil
	}
	id := v.Int64
	return &id
}

func finNullTimePtr(v sql.NullTime) *time.Time {
	if !v.Valid {
		return nil
	}
	t := v.Time
	return &t
}

func finNullDateStrPtr(v sql.NullTime) *string {
	if !v.Valid {
		return nil
	}
	s := v.Time.Format("2006-01-02")
	return &s
}

func finFormatDateVal(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.Format("2006-01-02")
}

// ============================================================================
// RBAC Role & Trade Position Lookup
// ============================================================================

func (r *ERPFinanceRepo) GetUserRoleAndPositionCodes(userID int64) ([]string, []string, error) {
	if r.db == nil || userID <= 0 {
		return nil, nil, nil
	}
	roleRows, err := r.db.Query(
		`SELECT r.code
		 FROM user_roles ur
		 JOIN roles r ON r.id = ur.role_id
		 WHERE ur.user_id = $1`, userID,
	)
	if err != nil {
		return nil, nil, fmt.Errorf("load user roles: %w", err)
	}
	defer roleRows.Close()
	roleCodes := []string{}
	for roleRows.Next() {
		var code string
		if err := roleRows.Scan(&code); err != nil {
			return nil, nil, err
		}
		roleCodes = append(roleCodes, strings.ToLower(strings.TrimSpace(code)))
	}

	posRows, err := r.db.Query(
		`SELECT p.code
		 FROM trade_user_positions up
		 JOIN trade_positions p ON p.id = up.position_id
		 WHERE up.user_id = $1 AND p.enabled = TRUE`, userID,
	)
	if err != nil {
		return nil, nil, fmt.Errorf("load trade positions: %w", err)
	}
	defer posRows.Close()
	posCodes := []string{}
	for posRows.Next() {
		var code string
		if err := posRows.Scan(&code); err != nil {
			return nil, nil, err
		}
		posCodes = append(posCodes, strings.ToLower(strings.TrimSpace(code)))
	}
	return roleCodes, posCodes, nil
}

// ============================================================================
// 1. Chart of Accounts (erp_accounts)
// ============================================================================

func (r *ERPFinanceRepo) ListAccounts(rootType string, enabledOnly bool) ([]model.ERPAccount, error) {
	where := []string{"1=1"}
	args := []any{}
	if rootType = strings.TrimSpace(rootType); rootType != "" {
		args = append(args, rootType)
		where = append(where, fmt.Sprintf("a.root_type = $%d", len(args)))
	}
	if enabledOnly {
		where = append(where, "a.enabled = TRUE")
	}

	query := fmt.Sprintf(`
		SELECT a.id, a.code, a.name, a.parent_id, COALESCE(p.code, ''), COALESCE(p.name, ''),
		       a.is_group, a.root_type, a.report_type, a.account_type, a.currency,
		       a.is_system, a.enabled, a.sort_order, a.notes,
		       COALESCE((
		           SELECT CASE WHEN a.root_type IN ('asset','expense')
		                       THEN SUM(l.debit_base - l.credit_base)
		                       ELSE SUM(l.credit_base - l.debit_base)
		                  END
		           FROM erp_journal_lines l
		           JOIN erp_journal_entries je ON je.id = l.entry_id
		           WHERE l.account_id = a.id AND je.status = 'posted'
		       ), 0) AS balance,
		       a.created_at, a.updated_at
		FROM erp_accounts a
		LEFT JOIN erp_accounts p ON p.id = a.parent_id
		WHERE %s
		ORDER BY a.sort_order ASC, a.code ASC`, strings.Join(where, " AND "))

	rows, err := r.db.Query(query, args...)
	if err != nil {
		return nil, fmt.Errorf("list erp accounts: %w", err)
	}
	defer rows.Close()

	list := []model.ERPAccount{}
	for rows.Next() {
		var a model.ERPAccount
		var parentID sql.NullInt64
		if err := rows.Scan(
			&a.ID, &a.Code, &a.Name, &parentID, &a.ParentCode, &a.ParentName,
			&a.IsGroup, &a.RootType, &a.ReportType, &a.AccountType, &a.Currency,
			&a.IsSystem, &a.Enabled, &a.SortOrder, &a.Notes, &a.Balance,
			&a.CreatedAt, &a.UpdatedAt,
		); err != nil {
			return nil, err
		}
		a.ParentID = finNullInt64Ptr(parentID)
		list = append(list, a)
	}
	return list, rows.Err()
}

func (r *ERPFinanceRepo) GetAccountByID(id int64) (*model.ERPAccount, error) {
	var a model.ERPAccount
	var parentID sql.NullInt64
	err := r.db.QueryRow(
		`SELECT a.id, a.code, a.name, a.parent_id, COALESCE(p.code, ''), COALESCE(p.name, ''),
		        a.is_group, a.root_type, a.report_type, a.account_type, a.currency,
		        a.is_system, a.enabled, a.sort_order, a.notes, a.created_at, a.updated_at
		 FROM erp_accounts a
		 LEFT JOIN erp_accounts p ON p.id = a.parent_id
		 WHERE a.id = $1`, id,
	).Scan(
		&a.ID, &a.Code, &a.Name, &parentID, &a.ParentCode, &a.ParentName,
		&a.IsGroup, &a.RootType, &a.ReportType, &a.AccountType, &a.Currency,
		&a.IsSystem, &a.Enabled, &a.SortOrder, &a.Notes, &a.CreatedAt, &a.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	a.ParentID = finNullInt64Ptr(parentID)
	return &a, nil
}

func (r *ERPFinanceRepo) GetAccountIDByCodeTx(ctx context.Context, tx *sql.Tx, code string) (int64, error) {
	var id int64
	err := r.q(tx).QueryRowContext(
		ctx,
		`SELECT id FROM erp_accounts WHERE code = $1 AND enabled = TRUE`,
		strings.TrimSpace(code),
	).Scan(&id)
	if err != nil {
		return 0, err
	}
	return id, nil
}

func (r *ERPFinanceRepo) CreateAccount(a *model.ERPAccount) (*model.ERPAccount, error) {
	err := r.db.QueryRow(
		`INSERT INTO erp_accounts (code, name, parent_id, is_group, root_type, report_type, account_type, currency, is_system, enabled, sort_order, notes)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,FALSE,$9,$10,$11)
		 RETURNING id, created_at, updated_at`,
		a.Code, a.Name, a.ParentID, a.IsGroup, a.RootType, a.ReportType, a.AccountType,
		a.Currency, a.Enabled, a.SortOrder, a.Notes,
	).Scan(&a.ID, &a.CreatedAt, &a.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return a, nil
}

func (r *ERPFinanceRepo) UpdateAccount(id int64, a *model.ERPAccount) (*model.ERPAccount, error) {
	res, err := r.db.Exec(
		`UPDATE erp_accounts
		 SET code = $2, name = $3, parent_id = $4, is_group = $5, root_type = $6, report_type = $7,
		     account_type = $8, currency = $9, enabled = $10, sort_order = $11, notes = $12, updated_at = NOW()
		 WHERE id = $1`,
		id, a.Code, a.Name, a.ParentID, a.IsGroup, a.RootType, a.ReportType,
		a.AccountType, a.Currency, a.Enabled, a.SortOrder, a.Notes,
	)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	return r.GetAccountByID(id)
}

func (r *ERPFinanceRepo) DeleteAccount(id int64) error {
	var isSystem bool
	if err := r.db.QueryRow(`SELECT is_system FROM erp_accounts WHERE id = $1`, id).Scan(&isSystem); err != nil {
		return err
	}
	if isSystem {
		return errors.New("系统预置标准会计科目不可删除")
	}
	_, err := r.db.Exec(`DELETE FROM erp_accounts WHERE id = $1`, id)
	return err
}

// ============================================================================
// 2. Cost Centers, Bank Accounts, Payment Terms, Currency Rates
// ============================================================================

func (r *ERPFinanceRepo) ListCostCenters(enabledOnly bool) ([]model.ERPCostCenter, error) {
	filter := ""
	if enabledOnly {
		filter = "WHERE c.enabled = TRUE"
	}
	rows, err := r.db.Query(fmt.Sprintf(
		`SELECT c.id, c.code, c.name, c.parent_id, c.department_id, COALESCE(d.name, ''),
		        c.is_group, c.enabled, c.notes, c.created_at, c.updated_at
		 FROM erp_cost_centers c
		 LEFT JOIN departments d ON d.id = c.department_id
		 %s
		 ORDER BY c.code ASC`, filter))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []model.ERPCostCenter{}
	for rows.Next() {
		var c model.ERPCostCenter
		var parentID, deptID sql.NullInt64
		if err := rows.Scan(
			&c.ID, &c.Code, &c.Name, &parentID, &deptID, &c.DepartmentName,
			&c.IsGroup, &c.Enabled, &c.Notes, &c.CreatedAt, &c.UpdatedAt,
		); err != nil {
			return nil, err
		}
		c.ParentID = finNullInt64Ptr(parentID)
		c.DepartmentID = finNullInt64Ptr(deptID)
		list = append(list, c)
	}
	return list, rows.Err()
}

func (r *ERPFinanceRepo) CreateCostCenter(c *model.ERPCostCenter) (*model.ERPCostCenter, error) {
	err := r.db.QueryRow(
		`INSERT INTO erp_cost_centers (code, name, parent_id, department_id, is_group, enabled, notes)
		 VALUES ($1,$2,$3,$4,$5,$6,$7)
		 RETURNING id, created_at, updated_at`,
		c.Code, c.Name, c.ParentID, c.DepartmentID, c.IsGroup, c.Enabled, c.Notes,
	).Scan(&c.ID, &c.CreatedAt, &c.UpdatedAt)
	return c, err
}

func (r *ERPFinanceRepo) UpdateCostCenter(id int64, c *model.ERPCostCenter) (*model.ERPCostCenter, error) {
	res, err := r.db.Exec(
		`UPDATE erp_cost_centers
		 SET code = $2, name = $3, parent_id = $4, department_id = $5, is_group = $6,
		     enabled = $7, notes = $8, updated_at = NOW()
		 WHERE id = $1`,
		id, c.Code, c.Name, c.ParentID, c.DepartmentID, c.IsGroup, c.Enabled, c.Notes,
	)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	c.ID = id
	return c, nil
}

func (r *ERPFinanceRepo) DeleteCostCenter(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_cost_centers WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPFinanceRepo) ListBankAccounts(enabledOnly bool) ([]model.ERPBankAccount, error) {
	filter := ""
	if enabledOnly {
		filter = "WHERE b.enabled = TRUE"
	}
	rows, err := r.db.Query(fmt.Sprintf(
		`SELECT b.id, b.name, b.account_type, b.bank_name, b.account_no, b.currency,
		        b.gl_account_id, COALESCE(a.code, ''), COALESCE(a.name, ''),
		        b.opening_balance, b.current_balance, b.is_default, b.enabled, b.notes,
		        b.created_at, b.updated_at
		 FROM erp_bank_accounts b
		 LEFT JOIN erp_accounts a ON a.id = b.gl_account_id
		 %s
		 ORDER BY b.is_default DESC, b.id ASC`, filter))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []model.ERPBankAccount{}
	for rows.Next() {
		var b model.ERPBankAccount
		var glID sql.NullInt64
		if err := rows.Scan(
			&b.ID, &b.Name, &b.AccountType, &b.BankName, &b.AccountNo, &b.Currency,
			&glID, &b.GLAccountCode, &b.GLAccountName,
			&b.OpeningBalance, &b.CurrentBalance, &b.IsDefault, &b.Enabled, &b.Notes,
			&b.CreatedAt, &b.UpdatedAt,
		); err != nil {
			return nil, err
		}
		b.GLAccountID = finNullInt64Ptr(glID)
		list = append(list, b)
	}
	return list, rows.Err()
}

func (r *ERPFinanceRepo) GetBankAccountByIDTx(ctx context.Context, tx *sql.Tx, id int64, forUpdate bool) (*model.ERPBankAccount, error) {
	lock := ""
	if forUpdate {
		lock = " FOR UPDATE OF b"
	}
	var b model.ERPBankAccount
	var glID sql.NullInt64
	err := r.q(tx).QueryRowContext(ctx,
		`SELECT b.id, b.name, b.account_type, b.bank_name, b.account_no, b.currency,
		        b.gl_account_id, COALESCE(a.code, ''), COALESCE(a.name, ''),
		        b.opening_balance, b.current_balance, b.is_default, b.enabled, b.notes,
		        b.created_at, b.updated_at
		 FROM erp_bank_accounts b
		 LEFT JOIN erp_accounts a ON a.id = b.gl_account_id
		 WHERE b.id = $1`+lock, id,
	).Scan(
		&b.ID, &b.Name, &b.AccountType, &b.BankName, &b.AccountNo, &b.Currency,
		&glID, &b.GLAccountCode, &b.GLAccountName,
		&b.OpeningBalance, &b.CurrentBalance, &b.IsDefault, &b.Enabled, &b.Notes,
		&b.CreatedAt, &b.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	b.GLAccountID = finNullInt64Ptr(glID)
	return &b, nil
}

func (r *ERPFinanceRepo) CreateBankAccount(b *model.ERPBankAccount) (*model.ERPBankAccount, error) {
	if b.IsDefault {
		_, _ = r.db.Exec(`UPDATE erp_bank_accounts SET is_default = FALSE WHERE is_default = TRUE`)
	}
	err := r.db.QueryRow(
		`INSERT INTO erp_bank_accounts (name, account_type, bank_name, account_no, currency, gl_account_id, opening_balance, current_balance, is_default, enabled, notes)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10)
		 RETURNING id, created_at, updated_at`,
		b.Name, b.AccountType, b.BankName, b.AccountNo, b.Currency, b.GLAccountID,
		b.OpeningBalance, b.IsDefault, b.Enabled, b.Notes,
	).Scan(&b.ID, &b.CreatedAt, &b.UpdatedAt)
	if err != nil {
		return nil, err
	}
	b.CurrentBalance = b.OpeningBalance
	return b, nil
}

func (r *ERPFinanceRepo) UpdateBankAccount(id int64, b *model.ERPBankAccount) (*model.ERPBankAccount, error) {
	if b.IsDefault {
		_, _ = r.db.Exec(`UPDATE erp_bank_accounts SET is_default = FALSE WHERE id <> $1 AND is_default = TRUE`, id)
	}
	res, err := r.db.Exec(
		`UPDATE erp_bank_accounts
		 SET name = $2, account_type = $3, bank_name = $4, account_no = $5, currency = $6,
		     gl_account_id = $7, is_default = $8, enabled = $9, notes = $10, updated_at = NOW()
		 WHERE id = $1`,
		id, b.Name, b.AccountType, b.BankName, b.AccountNo, b.Currency,
		b.GLAccountID, b.IsDefault, b.Enabled, b.Notes,
	)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	return r.GetBankAccountByIDTx(context.Background(), nil, id, false)
}

func (r *ERPFinanceRepo) AdjustBankBalanceTx(ctx context.Context, tx *sql.Tx, id int64, delta float64) error {
	res, err := r.q(tx).ExecContext(ctx,
		`UPDATE erp_bank_accounts SET current_balance = current_balance + $2, updated_at = NOW() WHERE id = $1`,
		id, delta,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPFinanceRepo) DeleteBankAccount(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_bank_accounts WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPFinanceRepo) ListPaymentTerms(enabledOnly bool) ([]model.ERPPaymentTerm, error) {
	filter := ""
	if enabledOnly {
		filter = "WHERE enabled = TRUE"
	}
	rows, err := r.db.Query(fmt.Sprintf(
		`SELECT id, name, description, terms, enabled, created_at, updated_at
		 FROM erp_payment_terms %s ORDER BY id ASC`, filter))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []model.ERPPaymentTerm{}
	for rows.Next() {
		var p model.ERPPaymentTerm
		var raw []byte
		if err := rows.Scan(&p.ID, &p.Name, &p.Description, &raw, &p.Enabled, &p.CreatedAt, &p.UpdatedAt); err != nil {
			return nil, err
		}
		p.Terms = []model.ERPPaymentTermScheduleItem{}
		if len(raw) > 0 {
			_ = json.Unmarshal(raw, &p.Terms)
		}
		list = append(list, p)
	}
	return list, rows.Err()
}

func (r *ERPFinanceRepo) GetPaymentTermByID(id int64) (*model.ERPPaymentTerm, error) {
	var p model.ERPPaymentTerm
	var raw []byte
	err := r.db.QueryRow(
		`SELECT id, name, description, terms, enabled, created_at, updated_at
		 FROM erp_payment_terms WHERE id = $1`, id,
	).Scan(&p.ID, &p.Name, &p.Description, &raw, &p.Enabled, &p.CreatedAt, &p.UpdatedAt)
	if err != nil {
		return nil, err
	}
	p.Terms = []model.ERPPaymentTermScheduleItem{}
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &p.Terms)
	}
	return &p, nil
}

func (r *ERPFinanceRepo) CreatePaymentTerm(p *model.ERPPaymentTerm) (*model.ERPPaymentTerm, error) {
	raw, _ := json.Marshal(p.Terms)
	err := r.db.QueryRow(
		`INSERT INTO erp_payment_terms (name, description, terms, enabled)
		 VALUES ($1,$2,$3,$4) RETURNING id, created_at, updated_at`,
		p.Name, p.Description, raw, p.Enabled,
	).Scan(&p.ID, &p.CreatedAt, &p.UpdatedAt)
	return p, err
}

func (r *ERPFinanceRepo) UpdatePaymentTerm(id int64, p *model.ERPPaymentTerm) (*model.ERPPaymentTerm, error) {
	raw, _ := json.Marshal(p.Terms)
	res, err := r.db.Exec(
		`UPDATE erp_payment_terms SET name = $2, description = $3, terms = $4, enabled = $5, updated_at = NOW() WHERE id = $1`,
		id, p.Name, p.Description, raw, p.Enabled,
	)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	p.ID = id
	return p, nil
}

func (r *ERPFinanceRepo) DeletePaymentTerm(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_payment_terms WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPFinanceRepo) GetLatestCurrencyRate(ctx context.Context, tx *sql.Tx, fromCurrency, toCurrency string) (float64, error) {
	from := strings.ToUpper(strings.TrimSpace(fromCurrency))
	to := strings.ToUpper(strings.TrimSpace(toCurrency))
	if from == "" || to == "" || from == to {
		return 1.0, nil
	}
	var rate float64
	err := r.q(tx).QueryRowContext(ctx,
		`SELECT rate FROM erp_currency_rates
		 WHERE UPPER(from_currency) = $1 AND UPPER(to_currency) = $2
		 ORDER BY effective_date DESC, id DESC LIMIT 1`,
		from, to,
	).Scan(&rate)
	if errors.Is(err, sql.ErrNoRows) {
		return 1.0, nil
	}
	if err != nil || rate <= 0 {
		return 1.0, err
	}
	return rate, nil
}

// ============================================================================
// 3. Double-Entry Journal Entries (erp_journal_entries & erp_journal_lines)
// ============================================================================

func (r *ERPFinanceRepo) CreateJournalEntryTx(ctx context.Context, tx *sql.Tx, entry *model.ERPJournalEntry) (*model.ERPJournalEntry, error) {
	err := r.q(tx).QueryRowContext(ctx,
		`INSERT INTO erp_journal_entries (
			voucher_no, voucher_type, posting_date, period, source_type, source_id, source_no,
			reversed_entry_id, currency, total_debit, total_credit, status, remarks, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
		RETURNING id, created_at, updated_at`,
		entry.VoucherNo, entry.VoucherType, entry.PostingDate, entry.Period,
		entry.SourceType, entry.SourceID, entry.SourceNo, entry.ReversedEntryID,
		entry.Currency, entry.TotalDebit, entry.TotalCredit, entry.Status, entry.Remarks, entry.CreatedBy,
	).Scan(&entry.ID, &entry.CreatedAt, &entry.UpdatedAt)
	if err != nil {
		return nil, err
	}
	if err := r.ReplaceJournalLinesTx(ctx, tx, entry.ID, entry.Lines); err != nil {
		return nil, err
	}
	return entry, nil
}

func (r *ERPFinanceRepo) ReplaceJournalLinesTx(ctx context.Context, tx *sql.Tx, entryID int64, lines []model.ERPJournalLine) error {
	if _, err := r.q(tx).ExecContext(ctx, `DELETE FROM erp_journal_lines WHERE entry_id = $1`, entryID); err != nil {
		return err
	}
	for i := range lines {
		l := &lines[i]
		l.EntryID = entryID
		l.LineNo = i + 1
		if err := r.q(tx).QueryRowContext(ctx,
			`INSERT INTO erp_journal_lines (
				entry_id, line_no, account_id, cost_center_id, project_id,
				party_type, party_id, currency, exchange_rate,
				debit_orig, credit_orig, debit_base, credit_base, remarks
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
			RETURNING id`,
			l.EntryID, l.LineNo, l.AccountID, l.CostCenterID, l.ProjectID,
			l.PartyType, l.PartyID, l.Currency, l.ExchangeRate,
			l.DebitOrig, l.CreditOrig, l.DebitBase, l.CreditBase, l.Remarks,
		).Scan(&l.ID); err != nil {
			return err
		}
	}
	return nil
}

// VerifyJournalBalanceTx executes an authoritative SQL aggregation inside the DB
// transaction to guarantee total_debit_base == total_credit_base before posting.
func (r *ERPFinanceRepo) VerifyJournalBalanceTx(ctx context.Context, tx *sql.Tx, entryID int64) (float64, float64, error) {
	var totalDebit, totalCredit float64
	err := r.q(tx).QueryRowContext(ctx,
		`SELECT COALESCE(SUM(debit_base), 0), COALESCE(SUM(credit_base), 0)
		 FROM erp_journal_lines WHERE entry_id = $1`, entryID,
	).Scan(&totalDebit, &totalCredit)
	return totalDebit, totalCredit, err
}

func (r *ERPFinanceRepo) MarkJournalPostedTx(ctx context.Context, tx *sql.Tx, entryID int64, totalDebit, totalCredit float64, actorID int64) error {
	var postedBy *int64
	if actorID > 0 {
		v := actorID
		postedBy = &v
	}
	_, err := r.q(tx).ExecContext(ctx,
		`UPDATE erp_journal_entries
		 SET status = 'posted', total_debit = $2, total_credit = $3,
		     posted_by = $4, posted_at = NOW(), updated_at = NOW()
		 WHERE id = $1`,
		entryID, totalDebit, totalCredit, postedBy,
	)
	return err
}

func (r *ERPFinanceRepo) MarkJournalReversedTx(ctx context.Context, tx *sql.Tx, entryID int64) error {
	_, err := r.q(tx).ExecContext(ctx,
		`UPDATE erp_journal_entries SET status = 'reversed', updated_at = NOW() WHERE id = $1`, entryID,
	)
	return err
}

func (r *ERPFinanceRepo) UpdateDraftJournalEntryTx(ctx context.Context, tx *sql.Tx, entry *model.ERPJournalEntry) error {
	res, err := r.q(tx).ExecContext(ctx,
		`UPDATE erp_journal_entries
		 SET voucher_type = $2, posting_date = $3, period = $4, currency = $5,
		     total_debit = $6, total_credit = $7, remarks = $8, updated_at = NOW()
		 WHERE id = $1 AND status = 'draft'`,
		entry.ID, entry.VoucherType, entry.PostingDate, entry.Period, entry.Currency,
		entry.TotalDebit, entry.TotalCredit, entry.Remarks,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return r.ReplaceJournalLinesTx(ctx, tx, entry.ID, entry.Lines)
}

func (r *ERPFinanceRepo) DeleteDraftJournalEntry(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_journal_entries WHERE id = $1 AND status = 'draft'`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPFinanceRepo) GetJournalEntryByIDTx(ctx context.Context, tx *sql.Tx, id int64, forUpdate bool) (*model.ERPJournalEntry, error) {
	lock := ""
	if forUpdate {
		lock = " FOR UPDATE OF je"
	}
	var je model.ERPJournalEntry
	var postingDate time.Time
	var sourceID, reversedID, createdBy, postedBy sql.NullInt64
	var postedAt sql.NullTime
	err := r.q(tx).QueryRowContext(ctx,
		`SELECT je.id, je.voucher_no, je.voucher_type, je.posting_date, je.period,
		        je.source_type, je.source_id, je.source_no, je.reversed_entry_id,
		        je.currency, je.total_debit, je.total_credit, je.status, je.remarks,
		        je.created_by, COALESCE(cu.username, ''), je.posted_by, COALESCE(pu.username, ''),
		        je.posted_at, je.created_at, je.updated_at
		 FROM erp_journal_entries je
		 LEFT JOIN users cu ON cu.id = je.created_by
		 LEFT JOIN users pu ON pu.id = je.posted_by
		 WHERE je.id = $1`+lock, id,
	).Scan(
		&je.ID, &je.VoucherNo, &je.VoucherType, &postingDate, &je.Period,
		&je.SourceType, &sourceID, &je.SourceNo, &reversedID,
		&je.Currency, &je.TotalDebit, &je.TotalCredit, &je.Status, &je.Remarks,
		&createdBy, &je.CreatedByName, &postedBy, &je.PostedByName,
		&postedAt, &je.CreatedAt, &je.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	je.PostingDate = finFormatDateVal(postingDate)
	je.SourceID = finNullInt64Ptr(sourceID)
	je.ReversedEntryID = finNullInt64Ptr(reversedID)
	je.CreatedBy = finNullInt64Ptr(createdBy)
	je.PostedBy = finNullInt64Ptr(postedBy)
	je.PostedAt = finNullTimePtr(postedAt)

	lineRows, err := r.q(tx).QueryContext(ctx,
		`SELECT l.id, l.entry_id, l.line_no, l.account_id, COALESCE(a.code, ''), COALESCE(a.name, ''),
		        l.cost_center_id, COALESCE(cc.name, ''), l.project_id, l.party_type, l.party_id,
		        l.currency, l.exchange_rate, l.debit_orig, l.credit_orig, l.debit_base, l.credit_base, l.remarks
		 FROM erp_journal_lines l
		 LEFT JOIN erp_accounts a ON a.id = l.account_id
		 LEFT JOIN erp_cost_centers cc ON cc.id = l.cost_center_id
		 WHERE l.entry_id = $1
		 ORDER BY l.line_no ASC, l.id ASC`, id,
	)
	if err != nil {
		return nil, err
	}
	defer lineRows.Close()
	je.Lines = []model.ERPJournalLine{}
	for lineRows.Next() {
		var l model.ERPJournalLine
		var ccID, projID, partyID sql.NullInt64
		if err := lineRows.Scan(
			&l.ID, &l.EntryID, &l.LineNo, &l.AccountID, &l.AccountCode, &l.AccountName,
			&ccID, &l.CostCenterName, &projID, &l.PartyType, &partyID,
			&l.Currency, &l.ExchangeRate, &l.DebitOrig, &l.CreditOrig, &l.DebitBase, &l.CreditBase, &l.Remarks,
		); err != nil {
			return nil, err
		}
		l.CostCenterID = finNullInt64Ptr(ccID)
		l.ProjectID = finNullInt64Ptr(projID)
		l.PartyID = finNullInt64Ptr(partyID)
		je.Lines = append(je.Lines, l)
	}
	return &je, lineRows.Err()
}

func (r *ERPFinanceRepo) ListJournalEntries(f model.ERPJournalFilter) ([]model.ERPJournalEntry, int64, error) {
	where := []string{"1=1"}
	args := []any{}
	if s := strings.TrimSpace(f.Search); s != "" {
		args = append(args, "%"+s+"%")
		where = append(where, fmt.Sprintf("(je.voucher_no ILIKE $%d OR je.remarks ILIKE $%d OR je.source_no ILIKE $%d)", len(args), len(args), len(args)))
	}
	if f.VoucherType != "" {
		args = append(args, f.VoucherType)
		where = append(where, fmt.Sprintf("je.voucher_type = $%d", len(args)))
	}
	if f.Status != "" {
		args = append(args, f.Status)
		where = append(where, fmt.Sprintf("je.status = $%d", len(args)))
	}
	if f.AccountID > 0 {
		args = append(args, f.AccountID)
		where = append(where, fmt.Sprintf("EXISTS (SELECT 1 FROM erp_journal_lines jl WHERE jl.entry_id = je.id AND jl.account_id = $%d)", len(args)))
	}
	if f.StartDate != "" {
		args = append(args, f.StartDate)
		where = append(where, fmt.Sprintf("je.posting_date >= $%d", len(args)))
	}
	if f.EndDate != "" {
		args = append(args, f.EndDate)
		where = append(where, fmt.Sprintf("je.posting_date <= $%d", len(args)))
	}

	cond := strings.Join(where, " AND ")
	var total int64
	if err := r.db.QueryRow("SELECT COUNT(*) FROM erp_journal_entries je WHERE "+cond, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	page, size := finNormalizePageSize(f.Page, f.Size)
	args = append(args, size, (page-1)*size)
	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT je.id, je.voucher_no, je.voucher_type, je.posting_date, je.period,
		       je.source_type, je.source_id, je.source_no, je.reversed_entry_id,
		       je.currency, je.total_debit, je.total_credit, je.status, je.remarks,
		       je.created_by, COALESCE(cu.username, ''), je.posted_by, COALESCE(pu.username, ''),
		       je.posted_at, je.created_at, je.updated_at
		FROM erp_journal_entries je
		LEFT JOIN users cu ON cu.id = je.created_by
		LEFT JOIN users pu ON pu.id = je.posted_by
		WHERE %s
		ORDER BY je.posting_date DESC, je.id DESC
		LIMIT $%d OFFSET $%d`, cond, len(args)-1, len(args)), args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	list := []model.ERPJournalEntry{}
	for rows.Next() {
		var je model.ERPJournalEntry
		var postingDate time.Time
		var sourceID, reversedID, createdBy, postedBy sql.NullInt64
		var postedAt sql.NullTime
		if err := rows.Scan(
			&je.ID, &je.VoucherNo, &je.VoucherType, &postingDate, &je.Period,
			&je.SourceType, &sourceID, &je.SourceNo, &reversedID,
			&je.Currency, &je.TotalDebit, &je.TotalCredit, &je.Status, &je.Remarks,
			&createdBy, &je.CreatedByName, &postedBy, &je.PostedByName,
			&postedAt, &je.CreatedAt, &je.UpdatedAt,
		); err != nil {
			return nil, 0, err
		}
		je.PostingDate = finFormatDateVal(postingDate)
		je.SourceID = finNullInt64Ptr(sourceID)
		je.ReversedEntryID = finNullInt64Ptr(reversedID)
		je.CreatedBy = finNullInt64Ptr(createdBy)
		je.PostedBy = finNullInt64Ptr(postedBy)
		je.PostedAt = finNullTimePtr(postedAt)
		list = append(list, je)
	}
	return list, total, rows.Err()
}

// ============================================================================
// 4. AR Invoices (erp_ar_invoices & erp_ar_invoice_items)
// ============================================================================

func (r *ERPFinanceRepo) ListARInvoices(f model.ERPARInvoiceFilter) ([]model.ERPARInvoice, int64, error) {
	where := []string{"1=1"}
	args := []any{}
	if s := strings.TrimSpace(f.Search); s != "" {
		args = append(args, "%"+s+"%")
		where = append(where, fmt.Sprintf("(i.invoice_no ILIKE $%d OR i.customer_name ILIKE $%d OR COALESCE(o.order_no,'') ILIKE $%d)", len(args), len(args), len(args)))
	}
	if f.Status != "" {
		args = append(args, f.Status)
		where = append(where, fmt.Sprintf("i.status = $%d", len(args)))
	}
	if f.InvoiceType != "" {
		args = append(args, f.InvoiceType)
		where = append(where, fmt.Sprintf("i.invoice_type = $%d", len(args)))
	}
	if f.CustomerID > 0 {
		args = append(args, f.CustomerID)
		where = append(where, fmt.Sprintf("i.customer_id = $%d", len(args)))
	}
	if f.TradeOrderID > 0 {
		args = append(args, f.TradeOrderID)
		where = append(where, fmt.Sprintf("i.trade_order_id = $%d", len(args)))
	}
	if f.OwnerID > 0 {
		args = append(args, f.OwnerID)
		where = append(where, fmt.Sprintf("(i.owner_id = $%d OR i.created_by = $%d)", len(args), len(args)))
	}
	if f.StartDate != "" {
		args = append(args, f.StartDate)
		where = append(where, fmt.Sprintf("i.invoice_date >= $%d", len(args)))
	}
	if f.EndDate != "" {
		args = append(args, f.EndDate)
		where = append(where, fmt.Sprintf("i.invoice_date <= $%d", len(args)))
	}

	cond := strings.Join(where, " AND ")
	var total int64
	if err := r.db.QueryRow("SELECT COUNT(*) FROM erp_ar_invoices i LEFT JOIN trade_orders o ON o.id = i.trade_order_id WHERE "+cond, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	page, size := finNormalizePageSize(f.Page, f.Size)
	args = append(args, size, (page-1)*size)

	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT i.id, i.invoice_no, i.invoice_type, i.return_against_id, COALESCE(ra.invoice_no, ''),
		       i.customer_id, i.customer_name, i.trade_order_id, COALESCE(o.order_no, ''),
		       i.project_id, i.owner_id, COALESCE(u.username, ''), i.cost_center_id, COALESCE(cc.name, ''),
		       i.invoice_date, i.due_date, i.payment_term_id, i.currency, i.exchange_rate,
		       i.subtotal, i.tax_amount, i.discount_amount, i.total_amount, i.base_total_amount,
		       i.credit_applied_amount, i.paid_amount, i.outstanding_amount,
		       CASE WHEN i.status IN ('unpaid','partial') AND i.due_date < CURRENT_DATE AND i.outstanding_amount > 0.005 THEN 'overdue' ELSE i.status END,
		       i.payment_schedule, i.journal_entry_id, i.notes, i.custom_fields,
		       i.created_by, i.submitted_at, i.cancelled_at, i.created_at, i.updated_at
		FROM erp_ar_invoices i
		LEFT JOIN erp_ar_invoices ra ON ra.id = i.return_against_id
		LEFT JOIN trade_orders o ON o.id = i.trade_order_id
		LEFT JOIN users u ON u.id = i.owner_id
		LEFT JOIN erp_cost_centers cc ON cc.id = i.cost_center_id
		WHERE %s
		ORDER BY i.invoice_date DESC, i.id DESC
		LIMIT $%d OFFSET $%d`, cond, len(args)-1, len(args)), args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	list := []model.ERPARInvoice{}
	for rows.Next() {
		inv, err := scanARInvoiceRow(rows)
		if err != nil {
			return nil, 0, err
		}
		list = append(list, *inv)
	}
	return list, total, rows.Err()
}

func scanARInvoiceRow(scanner interface{ Scan(dest ...any) error }) (*model.ERPARInvoice, error) {
	var inv model.ERPARInvoice
	var retID, custID, orderID, projID, ownerID, ccID, termID, jeID, createdBy sql.NullInt64
	var invDate, dueDate time.Time
	var submittedAt, cancelledAt sql.NullTime
	var schedRaw, cfRaw []byte
	if err := scanner.Scan(
		&inv.ID, &inv.InvoiceNo, &inv.InvoiceType, &retID, &inv.ReturnAgainstNo,
		&custID, &inv.CustomerName, &orderID, &inv.TradeOrderNo,
		&projID, &ownerID, &inv.OwnerName, &ccID, &inv.CostCenterName,
		&invDate, &dueDate, &termID, &inv.Currency, &inv.ExchangeRate,
		&inv.Subtotal, &inv.TaxAmount, &inv.DiscountAmount, &inv.TotalAmount, &inv.BaseTotalAmount,
		&inv.CreditAppliedAmount, &inv.PaidAmount, &inv.OutstandingAmount, &inv.Status,
		&schedRaw, &jeID, &inv.Notes, &cfRaw,
		&createdBy, &submittedAt, &cancelledAt, &inv.CreatedAt, &inv.UpdatedAt,
	); err != nil {
		return nil, err
	}
	inv.ReturnAgainstID = finNullInt64Ptr(retID)
	inv.CustomerID = finNullInt64Ptr(custID)
	inv.TradeOrderID = finNullInt64Ptr(orderID)
	inv.ProjectID = finNullInt64Ptr(projID)
	inv.OwnerID = finNullInt64Ptr(ownerID)
	inv.CostCenterID = finNullInt64Ptr(ccID)
	inv.PaymentTermID = finNullInt64Ptr(termID)
	inv.JournalEntryID = finNullInt64Ptr(jeID)
	inv.CreatedBy = finNullInt64Ptr(createdBy)
	inv.InvoiceDate = finFormatDateVal(invDate)
	inv.DueDate = finFormatDateVal(dueDate)
	inv.SubmittedAt = finNullTimePtr(submittedAt)
	inv.CancelledAt = finNullTimePtr(cancelledAt)
	inv.PaymentSchedule = []model.ERPPaymentTermScheduleItem{}
	if len(schedRaw) > 0 {
		_ = json.Unmarshal(schedRaw, &inv.PaymentSchedule)
	}
	inv.CustomFields = map[string]any{}
	if len(cfRaw) > 0 {
		_ = json.Unmarshal(cfRaw, &inv.CustomFields)
	}
	return &inv, nil
}

func (r *ERPFinanceRepo) GetARInvoiceByIDTx(ctx context.Context, tx *sql.Tx, id int64, forUpdate bool) (*model.ERPARInvoice, error) {
	lock := ""
	if forUpdate {
		lock = " FOR UPDATE OF i"
	}
	row := r.q(tx).QueryRowContext(ctx,
		`SELECT i.id, i.invoice_no, i.invoice_type, i.return_against_id, COALESCE(ra.invoice_no, ''),
		        i.customer_id, i.customer_name, i.trade_order_id, COALESCE(o.order_no, ''),
		        i.project_id, i.owner_id, COALESCE(u.username, ''), i.cost_center_id, COALESCE(cc.name, ''),
		        i.invoice_date, i.due_date, i.payment_term_id, i.currency, i.exchange_rate,
		        i.subtotal, i.tax_amount, i.discount_amount, i.total_amount, i.base_total_amount,
		        i.credit_applied_amount, i.paid_amount, i.outstanding_amount, i.status,
		        i.payment_schedule, i.journal_entry_id, i.notes, i.custom_fields,
		        i.created_by, i.submitted_at, i.cancelled_at, i.created_at, i.updated_at
		 FROM erp_ar_invoices i
		 LEFT JOIN erp_ar_invoices ra ON ra.id = i.return_against_id
		 LEFT JOIN trade_orders o ON o.id = i.trade_order_id
		 LEFT JOIN users u ON u.id = i.owner_id
		 LEFT JOIN erp_cost_centers cc ON cc.id = i.cost_center_id
		 WHERE i.id = $1`+lock, id)
	inv, err := scanARInvoiceRow(row)
	if err != nil {
		return nil, err
	}

	itemRows, err := r.q(tx).QueryContext(ctx,
		`SELECT it.id, it.invoice_id, it.line_no, it.item_id, it.sku, it.item_name,
		        it.qty, it.unit, it.unit_price, it.tax_rate, it.tax_amount, it.line_amount,
		        it.income_account_id, COALESCE(a.code, ''), COALESCE(a.name, ''), it.notes
		 FROM erp_ar_invoice_items it
		 LEFT JOIN erp_accounts a ON a.id = it.income_account_id
		 WHERE it.invoice_id = $1
		 ORDER BY it.line_no ASC, it.id ASC`, id)
	if err != nil {
		return nil, err
	}
	defer itemRows.Close()
	inv.Items = []model.ERPARInvoiceItem{}
	for itemRows.Next() {
		var it model.ERPARInvoiceItem
		var itemID, acctID sql.NullInt64
		if err := itemRows.Scan(
			&it.ID, &it.InvoiceID, &it.LineNo, &itemID, &it.SKU, &it.ItemName,
			&it.Qty, &it.Unit, &it.UnitPrice, &it.TaxRate, &it.TaxAmount, &it.LineAmount,
			&acctID, &it.IncomeAccountCode, &it.IncomeAccountName, &it.Notes,
		); err != nil {
			return nil, err
		}
		it.ItemID = finNullInt64Ptr(itemID)
		it.IncomeAccountID = finNullInt64Ptr(acctID)
		inv.Items = append(inv.Items, it)
	}
	return inv, itemRows.Err()
}

func (r *ERPFinanceRepo) CreateARInvoiceTx(ctx context.Context, tx *sql.Tx, inv *model.ERPARInvoice) (*model.ERPARInvoice, error) {
	schedRaw, _ := json.Marshal(inv.PaymentSchedule)
	cfRaw, _ := json.Marshal(inv.CustomFields)
	if len(cfRaw) == 0 || string(cfRaw) == "null" {
		cfRaw = []byte(`{}`)
	}
	err := r.q(tx).QueryRowContext(ctx,
		`INSERT INTO erp_ar_invoices (
			invoice_no, invoice_type, return_against_id, customer_id, customer_name,
			trade_order_id, project_id, owner_id, cost_center_id,
			invoice_date, due_date, payment_term_id, currency, exchange_rate,
			subtotal, tax_amount, discount_amount, total_amount, base_total_amount,
			credit_applied_amount, paid_amount, outstanding_amount, status,
			payment_schedule, notes, custom_fields, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27)
		RETURNING id, created_at, updated_at`,
		inv.InvoiceNo, inv.InvoiceType, inv.ReturnAgainstID, inv.CustomerID, inv.CustomerName,
		inv.TradeOrderID, inv.ProjectID, inv.OwnerID, inv.CostCenterID,
		inv.InvoiceDate, inv.DueDate, inv.PaymentTermID, inv.Currency, inv.ExchangeRate,
		inv.Subtotal, inv.TaxAmount, inv.DiscountAmount, inv.TotalAmount, inv.BaseTotalAmount,
		inv.CreditAppliedAmount, inv.PaidAmount, inv.OutstandingAmount, inv.Status,
		schedRaw, inv.Notes, cfRaw, inv.CreatedBy,
	).Scan(&inv.ID, &inv.CreatedAt, &inv.UpdatedAt)
	if err != nil {
		return nil, err
	}
	if err := r.replaceARInvoiceItemsTx(ctx, tx, inv.ID, inv.Items); err != nil {
		return nil, err
	}
	return inv, nil
}

func (r *ERPFinanceRepo) replaceARInvoiceItemsTx(ctx context.Context, tx *sql.Tx, invoiceID int64, items []model.ERPARInvoiceItem) error {
	if _, err := r.q(tx).ExecContext(ctx, `DELETE FROM erp_ar_invoice_items WHERE invoice_id = $1`, invoiceID); err != nil {
		return err
	}
	for i := range items {
		it := &items[i]
		it.InvoiceID = invoiceID
		it.LineNo = i + 1
		if err := r.q(tx).QueryRowContext(ctx,
			`INSERT INTO erp_ar_invoice_items (
				invoice_id, line_no, item_id, sku, item_name, qty, unit,
				unit_price, tax_rate, tax_amount, line_amount, income_account_id, notes
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
			it.InvoiceID, it.LineNo, it.ItemID, it.SKU, it.ItemName, it.Qty, it.Unit,
			it.UnitPrice, it.TaxRate, it.TaxAmount, it.LineAmount, it.IncomeAccountID, it.Notes,
		).Scan(&it.ID); err != nil {
			return err
		}
	}
	return nil
}

func (r *ERPFinanceRepo) UpdateDraftARInvoiceTx(ctx context.Context, tx *sql.Tx, inv *model.ERPARInvoice) error {
	schedRaw, _ := json.Marshal(inv.PaymentSchedule)
	cfRaw, _ := json.Marshal(inv.CustomFields)
	if len(cfRaw) == 0 || string(cfRaw) == "null" {
		cfRaw = []byte(`{}`)
	}
	res, err := r.q(tx).ExecContext(ctx,
		`UPDATE erp_ar_invoices
		 SET customer_id = $2, customer_name = $3, trade_order_id = $4, project_id = $5,
		     owner_id = $6, cost_center_id = $7, invoice_date = $8, due_date = $9,
		     payment_term_id = $10, currency = $11, exchange_rate = $12,
		     subtotal = $13, tax_amount = $14, discount_amount = $15, total_amount = $16,
		     base_total_amount = $17, credit_applied_amount = $18, outstanding_amount = $19,
		     payment_schedule = $20, notes = $21, custom_fields = $22, updated_at = NOW()
		 WHERE id = $1 AND status = 'draft'`,
		inv.ID, inv.CustomerID, inv.CustomerName, inv.TradeOrderID, inv.ProjectID,
		inv.OwnerID, inv.CostCenterID, inv.InvoiceDate, inv.DueDate,
		inv.PaymentTermID, inv.Currency, inv.ExchangeRate,
		inv.Subtotal, inv.TaxAmount, inv.DiscountAmount, inv.TotalAmount,
		inv.BaseTotalAmount, inv.CreditAppliedAmount, inv.OutstandingAmount,
		schedRaw, inv.Notes, cfRaw,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return r.replaceARInvoiceItemsTx(ctx, tx, inv.ID, inv.Items)
}

func (r *ERPFinanceRepo) DeleteDraftARInvoice(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_ar_invoices WHERE id = $1 AND status = 'draft'`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPFinanceRepo) MarkARInvoiceSubmittedTx(ctx context.Context, tx *sql.Tx, id int64, status string, outstanding float64, journalID *int64) error {
	_, err := r.q(tx).ExecContext(ctx,
		`UPDATE erp_ar_invoices
		 SET status = $2, outstanding_amount = $3, journal_entry_id = $4,
		     submitted_at = NOW(), updated_at = NOW()
		 WHERE id = $1`,
		id, status, outstanding, journalID,
	)
	return err
}

func (r *ERPFinanceRepo) UpdateARInvoicePaymentStateTx(ctx context.Context, tx *sql.Tx, id int64, paidAmount, outstandingAmount float64, status string) error {
	_, err := r.q(tx).ExecContext(ctx,
		`UPDATE erp_ar_invoices
		 SET paid_amount = $2, outstanding_amount = $3, status = $4, updated_at = NOW()
		 WHERE id = $1`,
		id, paidAmount, outstandingAmount, status,
	)
	return err
}

func (r *ERPFinanceRepo) MarkARInvoiceCancelledTx(ctx context.Context, tx *sql.Tx, id int64) error {
	_, err := r.q(tx).ExecContext(ctx,
		`UPDATE erp_ar_invoices SET status = 'cancelled', outstanding_amount = 0, cancelled_at = NOW(), updated_at = NOW() WHERE id = $1`, id,
	)
	return err
}

// ============================================================================
// Trade Order Snapshot Loader for 1-Click AR / AP Sync
// ============================================================================

type TradeOrderSyncItem struct {
	ID                int64
	LineNo            int
	SKU               string
	ProductName       string
	Quantity          float64
	CancelledQuantity float64
	Unit              string
	QuotedPrice       float64
	FreightAmount     float64
	SupplierName      string
	PurchaseCurrency  string
	PurchasePrice     float64
	Status            string
}

type TradeOrderSyncSnapshot struct {
	ID                     int64
	OrderNo                string
	CustomerID             int64
	CustomerName           string
	OwnerID                int64
	Title                  string
	Currency               string
	QuoteExchangeRateCNY   float64
	PricingMode            string
	OrdoroGrossAmount      float64
	QuotedGoodsAmount      float64
	FreightMode            string
	QuotedFreightAmount    float64
	PaymentFeeAmount       float64
	CreditAppliedAmount    float64
	TotalAmount            float64
	ActualFreightCurrency  string
	ActualFreightAmount    float64
	ActualFreightToCNYRate float64
	ForwarderName          string
	Items                  []TradeOrderSyncItem
}

func (r *ERPFinanceRepo) LoadTradeOrderForSync(ctx context.Context, tx *sql.Tx, orderID int64) (*TradeOrderSyncSnapshot, error) {
	var snap TradeOrderSyncSnapshot
	err := r.q(tx).QueryRowContext(ctx,
		`SELECT o.id, o.order_no, o.customer_id, COALESCE(c.name, ''), o.owner_id, o.title,
		        COALESCE(NULLIF(o.currency, ''), 'USD'), COALESCE(o.quote_exchange_rate_cny, 0),
		        COALESCE(NULLIF(o.pricing_mode, ''), 'itemized'), COALESCE(o.ordoro_gross_amount, 0),
		        COALESCE(o.quoted_goods_amount, 0), COALESCE(o.freight_mode, ''),
		        COALESCE(o.quoted_freight_amount, 0), COALESCE(o.payment_fee_amount, 0),
		        COALESCE(o.credit_applied_amount, 0), COALESCE(o.total_amount, 0),
		        COALESCE(NULLIF(sh.actual_freight_currency, ''), 'CNY'),
		        COALESCE(sh.actual_freight_amount, 0),
		        COALESCE(NULLIF(sh.actual_freight_to_cny_rate, 0), 1),
		        COALESCE(sh.forwarder_name, '')
		 FROM trade_orders o
		 LEFT JOIN trade_customers c ON c.id = o.customer_id
		 LEFT JOIN trade_order_shipments sh ON sh.order_id = o.id
		 WHERE o.id = $1 AND o.deleted_at IS NULL`, orderID,
	).Scan(
		&snap.ID, &snap.OrderNo, &snap.CustomerID, &snap.CustomerName, &snap.OwnerID, &snap.Title,
		&snap.Currency, &snap.QuoteExchangeRateCNY,
		&snap.PricingMode, &snap.OrdoroGrossAmount,
		&snap.QuotedGoodsAmount, &snap.FreightMode,
		&snap.QuotedFreightAmount, &snap.PaymentFeeAmount,
		&snap.CreditAppliedAmount, &snap.TotalAmount,
		&snap.ActualFreightCurrency, &snap.ActualFreightAmount, &snap.ActualFreightToCNYRate,
		&snap.ForwarderName,
	)
	if err != nil {
		return nil, err
	}

	rows, err := r.q(tx).QueryContext(ctx,
		`SELECT id, line_no, sku, product_name, quantity, COALESCE(cancelled_quantity, 0),
		        unit, quoted_price, COALESCE(freight_amount, 0),
		        supplier_name, COALESCE(NULLIF(purchase_currency, ''), 'CNY'), purchase_price, status
		 FROM trade_order_items
		 WHERE order_id = $1
		 ORDER BY line_no ASC, id ASC`, orderID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	snap.Items = []TradeOrderSyncItem{}
	for rows.Next() {
		var it TradeOrderSyncItem
		if err := rows.Scan(
			&it.ID, &it.LineNo, &it.SKU, &it.ProductName, &it.Quantity, &it.CancelledQuantity,
			&it.Unit, &it.QuotedPrice, &it.FreightAmount,
			&it.SupplierName, &it.PurchaseCurrency, &it.PurchasePrice, &it.Status,
		); err != nil {
			return nil, err
		}
		snap.Items = append(snap.Items, it)
	}
	return &snap, rows.Err()
}

func (r *ERPFinanceRepo) LookupSupplierByNameTx(ctx context.Context, tx *sql.Tx, name string) (*int64, string) {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" {
		return nil, ""
	}
	var id int64
	var canonical string
	err := r.q(tx).QueryRowContext(ctx,
		`SELECT id, name FROM trade_suppliers
		 WHERE LOWER(BTRIM(name)) = LOWER($1) OR LOWER(BTRIM(company_name)) = LOWER($1)
		 ORDER BY id ASC LIMIT 1`, trimmed,
	).Scan(&id, &canonical)
	if err != nil {
		return nil, trimmed
	}
	return &id, canonical
}

// ============================================================================
// 5. AP Bills (erp_ap_bills & erp_ap_bill_items)
// ============================================================================

func (r *ERPFinanceRepo) ListAPBills(f model.ERPAPBillFilter) ([]model.ERPAPBill, int64, error) {
	where := []string{"1=1"}
	args := []any{}
	if s := strings.TrimSpace(f.Search); s != "" {
		args = append(args, "%"+s+"%")
		where = append(where, fmt.Sprintf("(b.bill_no ILIKE $%d OR b.supplier_name ILIKE $%d OR b.supplier_invoice_no ILIKE $%d OR COALESCE(o.order_no,'') ILIKE $%d)", len(args), len(args), len(args), len(args)))
	}
	if f.Status != "" {
		args = append(args, f.Status)
		where = append(where, fmt.Sprintf("b.status = $%d", len(args)))
	}
	if f.BillType != "" {
		args = append(args, f.BillType)
		where = append(where, fmt.Sprintf("b.bill_type = $%d", len(args)))
	}
	if f.SupplierID > 0 {
		args = append(args, f.SupplierID)
		where = append(where, fmt.Sprintf("b.supplier_id = $%d", len(args)))
	}
	if f.TradeOrderID > 0 {
		args = append(args, f.TradeOrderID)
		where = append(where, fmt.Sprintf("b.trade_order_id = $%d", len(args)))
	}
	if f.PurchaseOrderID > 0 {
		args = append(args, f.PurchaseOrderID)
		where = append(where, fmt.Sprintf("b.purchase_order_id = $%d", len(args)))
	}
	if f.StartDate != "" {
		args = append(args, f.StartDate)
		where = append(where, fmt.Sprintf("b.bill_date >= $%d", len(args)))
	}
	if f.EndDate != "" {
		args = append(args, f.EndDate)
		where = append(where, fmt.Sprintf("b.bill_date <= $%d", len(args)))
	}

	cond := strings.Join(where, " AND ")
	var total int64
	if err := r.db.QueryRow("SELECT COUNT(*) FROM erp_ap_bills b LEFT JOIN trade_orders o ON o.id = b.trade_order_id WHERE "+cond, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	page, size := finNormalizePageSize(f.Page, f.Size)
	args = append(args, size, (page-1)*size)

	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT b.id, b.bill_no, b.bill_type, b.return_against_id,
		       b.supplier_id, b.supplier_name, b.supplier_invoice_no,
		       b.trade_order_id, COALESCE(o.order_no, ''), b.purchase_order_id, b.project_id,
		       b.cost_center_id, COALESCE(cc.name, ''),
		       b.bill_date, b.due_date, b.payment_term_id, b.currency, b.exchange_rate,
		       b.subtotal, b.tax_amount, b.discount_amount, b.total_amount, b.base_total_amount,
		       b.paid_amount, b.outstanding_amount, b.on_hold, b.hold_reason,
		       CASE WHEN b.on_hold = TRUE AND b.status NOT IN ('draft','paid','cancelled','returned') THEN 'on_hold'
		            WHEN b.status IN ('unpaid','partial') AND b.due_date < CURRENT_DATE AND b.outstanding_amount > 0.005 THEN 'overdue'
		            ELSE b.status END,
		       b.journal_entry_id, b.notes, b.custom_fields,
		       b.created_by, b.submitted_at, b.cancelled_at, b.created_at, b.updated_at
		FROM erp_ap_bills b
		LEFT JOIN trade_orders o ON o.id = b.trade_order_id
		LEFT JOIN erp_cost_centers cc ON cc.id = b.cost_center_id
		WHERE %s
		ORDER BY b.bill_date DESC, b.id DESC
		LIMIT $%d OFFSET $%d`, cond, len(args)-1, len(args)), args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	list := []model.ERPAPBill{}
	for rows.Next() {
		bill, err := scanAPBillRow(rows)
		if err != nil {
			return nil, 0, err
		}
		list = append(list, *bill)
	}
	return list, total, rows.Err()
}

func scanAPBillRow(scanner interface{ Scan(dest ...any) error }) (*model.ERPAPBill, error) {
	var b model.ERPAPBill
	var retID, supID, orderID, poID, projID, ccID, termID, jeID, createdBy sql.NullInt64
	var billDate, dueDate time.Time
	var submittedAt, cancelledAt sql.NullTime
	var cfRaw []byte
	if err := scanner.Scan(
		&b.ID, &b.BillNo, &b.BillType, &retID,
		&supID, &b.SupplierName, &b.SupplierInvoiceNo,
		&orderID, &b.TradeOrderNo, &poID, &projID,
		&ccID, &b.CostCenterName,
		&billDate, &dueDate, &termID, &b.Currency, &b.ExchangeRate,
		&b.Subtotal, &b.TaxAmount, &b.DiscountAmount, &b.TotalAmount, &b.BaseTotalAmount,
		&b.PaidAmount, &b.OutstandingAmount, &b.OnHold, &b.HoldReason, &b.Status,
		&jeID, &b.Notes, &cfRaw,
		&createdBy, &submittedAt, &cancelledAt, &b.CreatedAt, &b.UpdatedAt,
	); err != nil {
		return nil, err
	}
	b.ReturnAgainstID = finNullInt64Ptr(retID)
	b.SupplierID = finNullInt64Ptr(supID)
	b.TradeOrderID = finNullInt64Ptr(orderID)
	b.PurchaseOrderID = finNullInt64Ptr(poID)
	b.ProjectID = finNullInt64Ptr(projID)
	b.CostCenterID = finNullInt64Ptr(ccID)
	b.PaymentTermID = finNullInt64Ptr(termID)
	b.JournalEntryID = finNullInt64Ptr(jeID)
	b.CreatedBy = finNullInt64Ptr(createdBy)
	b.BillDate = finFormatDateVal(billDate)
	b.DueDate = finFormatDateVal(dueDate)
	b.SubmittedAt = finNullTimePtr(submittedAt)
	b.CancelledAt = finNullTimePtr(cancelledAt)
	b.CustomFields = map[string]any{}
	if len(cfRaw) > 0 {
		_ = json.Unmarshal(cfRaw, &b.CustomFields)
	}
	return &b, nil
}

func (r *ERPFinanceRepo) GetAPBillByIDTx(ctx context.Context, tx *sql.Tx, id int64, forUpdate bool) (*model.ERPAPBill, error) {
	lock := ""
	if forUpdate {
		lock = " FOR UPDATE OF b"
	}
	row := r.q(tx).QueryRowContext(ctx,
		`SELECT b.id, b.bill_no, b.bill_type, b.return_against_id,
		        b.supplier_id, b.supplier_name, b.supplier_invoice_no,
		        b.trade_order_id, COALESCE(o.order_no, ''), b.purchase_order_id, b.project_id,
		        b.cost_center_id, COALESCE(cc.name, ''),
		        b.bill_date, b.due_date, b.payment_term_id, b.currency, b.exchange_rate,
		        b.subtotal, b.tax_amount, b.discount_amount, b.total_amount, b.base_total_amount,
		        b.paid_amount, b.outstanding_amount, b.on_hold, b.hold_reason, b.status,
		        b.journal_entry_id, b.notes, b.custom_fields,
		        b.created_by, b.submitted_at, b.cancelled_at, b.created_at, b.updated_at
		 FROM erp_ap_bills b
		 LEFT JOIN trade_orders o ON o.id = b.trade_order_id
		 LEFT JOIN erp_cost_centers cc ON cc.id = b.cost_center_id
		 WHERE b.id = $1`+lock, id)
	b, err := scanAPBillRow(row)
	if err != nil {
		return nil, err
	}

	itemRows, err := r.q(tx).QueryContext(ctx,
		`SELECT it.id, it.bill_id, it.line_no, it.item_id, it.sku, it.item_name,
		        it.qty, it.unit, it.unit_price, it.tax_rate, it.tax_amount, it.line_amount,
		        it.expense_account_id, COALESCE(a.code, ''), COALESCE(a.name, ''), it.notes
		 FROM erp_ap_bill_items it
		 LEFT JOIN erp_accounts a ON a.id = it.expense_account_id
		 WHERE it.bill_id = $1
		 ORDER BY it.line_no ASC, it.id ASC`, id)
	if err != nil {
		return nil, err
	}
	defer itemRows.Close()
	b.Items = []model.ERPAPBillItem{}
	for itemRows.Next() {
		var it model.ERPAPBillItem
		var itemID, acctID sql.NullInt64
		if err := itemRows.Scan(
			&it.ID, &it.BillID, &it.LineNo, &itemID, &it.SKU, &it.ItemName,
			&it.Qty, &it.Unit, &it.UnitPrice, &it.TaxRate, &it.TaxAmount, &it.LineAmount,
			&acctID, &it.ExpenseAccountCode, &it.ExpenseAccountName, &it.Notes,
		); err != nil {
			return nil, err
		}
		it.ItemID = finNullInt64Ptr(itemID)
		it.ExpenseAccountID = finNullInt64Ptr(acctID)
		b.Items = append(b.Items, it)
	}
	return b, itemRows.Err()
}

func (r *ERPFinanceRepo) CreateAPBillTx(ctx context.Context, tx *sql.Tx, b *model.ERPAPBill) (*model.ERPAPBill, error) {
	cfRaw, _ := json.Marshal(b.CustomFields)
	if len(cfRaw) == 0 || string(cfRaw) == "null" {
		cfRaw = []byte(`{}`)
	}
	err := r.q(tx).QueryRowContext(ctx,
		`INSERT INTO erp_ap_bills (
			bill_no, bill_type, return_against_id, supplier_id, supplier_name, supplier_invoice_no,
			trade_order_id, purchase_order_id, project_id, cost_center_id,
			bill_date, due_date, payment_term_id, currency, exchange_rate,
			subtotal, tax_amount, discount_amount, total_amount, base_total_amount,
			paid_amount, outstanding_amount, on_hold, hold_reason, status, notes, custom_fields, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28)
		RETURNING id, created_at, updated_at`,
		b.BillNo, b.BillType, b.ReturnAgainstID, b.SupplierID, b.SupplierName, b.SupplierInvoiceNo,
		b.TradeOrderID, b.PurchaseOrderID, b.ProjectID, b.CostCenterID,
		b.BillDate, b.DueDate, b.PaymentTermID, b.Currency, b.ExchangeRate,
		b.Subtotal, b.TaxAmount, b.DiscountAmount, b.TotalAmount, b.BaseTotalAmount,
		b.PaidAmount, b.OutstandingAmount, b.OnHold, b.HoldReason, b.Status, b.Notes, cfRaw, b.CreatedBy,
	).Scan(&b.ID, &b.CreatedAt, &b.UpdatedAt)
	if err != nil {
		return nil, err
	}
	if err := r.replaceAPBillItemsTx(ctx, tx, b.ID, b.Items); err != nil {
		return nil, err
	}
	return b, nil
}

func (r *ERPFinanceRepo) replaceAPBillItemsTx(ctx context.Context, tx *sql.Tx, billID int64, items []model.ERPAPBillItem) error {
	if _, err := r.q(tx).ExecContext(ctx, `DELETE FROM erp_ap_bill_items WHERE bill_id = $1`, billID); err != nil {
		return err
	}
	for i := range items {
		it := &items[i]
		it.BillID = billID
		it.LineNo = i + 1
		if err := r.q(tx).QueryRowContext(ctx,
			`INSERT INTO erp_ap_bill_items (
				bill_id, line_no, item_id, sku, item_name, qty, unit,
				unit_price, tax_rate, tax_amount, line_amount, expense_account_id, notes
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
			it.BillID, it.LineNo, it.ItemID, it.SKU, it.ItemName, it.Qty, it.Unit,
			it.UnitPrice, it.TaxRate, it.TaxAmount, it.LineAmount, it.ExpenseAccountID, it.Notes,
		).Scan(&it.ID); err != nil {
			return err
		}
	}
	return nil
}

func (r *ERPFinanceRepo) UpdateDraftAPBillTx(ctx context.Context, tx *sql.Tx, b *model.ERPAPBill) error {
	cfRaw, _ := json.Marshal(b.CustomFields)
	if len(cfRaw) == 0 || string(cfRaw) == "null" {
		cfRaw = []byte(`{}`)
	}
	res, err := r.q(tx).ExecContext(ctx,
		`UPDATE erp_ap_bills
		 SET supplier_id = $2, supplier_name = $3, supplier_invoice_no = $4,
		     trade_order_id = $5, purchase_order_id = $6, project_id = $7, cost_center_id = $8,
		     bill_date = $9, due_date = $10, payment_term_id = $11, currency = $12, exchange_rate = $13,
		     subtotal = $14, tax_amount = $15, discount_amount = $16, total_amount = $17,
		     base_total_amount = $18, outstanding_amount = $19, on_hold = $20, hold_reason = $21,
		     notes = $22, custom_fields = $23, updated_at = NOW()
		 WHERE id = $1 AND status = 'draft'`,
		b.ID, b.SupplierID, b.SupplierName, b.SupplierInvoiceNo,
		b.TradeOrderID, b.PurchaseOrderID, b.ProjectID, b.CostCenterID,
		b.BillDate, b.DueDate, b.PaymentTermID, b.Currency, b.ExchangeRate,
		b.Subtotal, b.TaxAmount, b.DiscountAmount, b.TotalAmount,
		b.BaseTotalAmount, b.OutstandingAmount, b.OnHold, b.HoldReason,
		b.Notes, cfRaw,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return r.replaceAPBillItemsTx(ctx, tx, b.ID, b.Items)
}

func (r *ERPFinanceRepo) DeleteDraftAPBill(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_ap_bills WHERE id = $1 AND status = 'draft'`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPFinanceRepo) MarkAPBillSubmittedTx(ctx context.Context, tx *sql.Tx, id int64, status string, outstanding float64, journalID *int64) error {
	_, err := r.q(tx).ExecContext(ctx,
		`UPDATE erp_ap_bills
		 SET status = $2, outstanding_amount = $3, journal_entry_id = $4,
		     submitted_at = NOW(), updated_at = NOW()
		 WHERE id = $1`,
		id, status, outstanding, journalID,
	)
	return err
}

func (r *ERPFinanceRepo) UpdateAPBillPaymentStateTx(ctx context.Context, tx *sql.Tx, id int64, paidAmount, outstandingAmount float64, status string) error {
	_, err := r.q(tx).ExecContext(ctx,
		`UPDATE erp_ap_bills
		 SET paid_amount = $2, outstanding_amount = $3, status = $4, updated_at = NOW()
		 WHERE id = $1`,
		id, paidAmount, outstandingAmount, status,
	)
	return err
}

func (r *ERPFinanceRepo) UpdateAPBillHoldTx(ctx context.Context, tx *sql.Tx, id int64, onHold bool, holdReason, nextStatus string) error {
	_, err := r.q(tx).ExecContext(ctx,
		`UPDATE erp_ap_bills
		 SET on_hold = $2, hold_reason = $3, status = $4, updated_at = NOW()
		 WHERE id = $1`,
		id, onHold, holdReason, nextStatus,
	)
	return err
}

func (r *ERPFinanceRepo) MarkAPBillCancelledTx(ctx context.Context, tx *sql.Tx, id int64) error {
	_, err := r.q(tx).ExecContext(ctx,
		`UPDATE erp_ap_bills SET status = 'cancelled', outstanding_amount = 0, cancelled_at = NOW(), updated_at = NOW() WHERE id = $1`, id,
	)
	return err
}

// ============================================================================
// 6. Payments & Allocations (erp_payments & erp_payment_allocations)
// ============================================================================

func (r *ERPFinanceRepo) ListPayments(f model.ERPPaymentFilter) ([]model.ERPPayment, int64, error) {
	where := []string{"1=1"}
	args := []any{}
	if s := strings.TrimSpace(f.Search); s != "" {
		args = append(args, "%"+s+"%")
		where = append(where, fmt.Sprintf("(p.payment_no ILIKE $%d OR p.party_name ILIKE $%d OR p.reference_no ILIKE $%d)", len(args), len(args), len(args)))
	}
	if f.PaymentType != "" {
		args = append(args, f.PaymentType)
		where = append(where, fmt.Sprintf("p.payment_type = $%d", len(args)))
	}
	if f.PartyType != "" {
		args = append(args, f.PartyType)
		where = append(where, fmt.Sprintf("p.party_type = $%d", len(args)))
	}
	if f.PartyID > 0 {
		args = append(args, f.PartyID)
		where = append(where, fmt.Sprintf("p.party_id = $%d", len(args)))
	}
	if f.BankAccountID > 0 {
		args = append(args, f.BankAccountID)
		where = append(where, fmt.Sprintf("(p.from_bank_account_id = $%d OR p.to_bank_account_id = $%d)", len(args), len(args)))
	}
	if f.Status != "" {
		args = append(args, f.Status)
		where = append(where, fmt.Sprintf("p.status = $%d", len(args)))
	}
	if f.StartDate != "" {
		args = append(args, f.StartDate)
		where = append(where, fmt.Sprintf("p.payment_date >= $%d", len(args)))
	}
	if f.EndDate != "" {
		args = append(args, f.EndDate)
		where = append(where, fmt.Sprintf("p.payment_date <= $%d", len(args)))
	}

	cond := strings.Join(where, " AND ")
	var total int64
	if err := r.db.QueryRow("SELECT COUNT(*) FROM erp_payments p WHERE "+cond, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	page, size := finNormalizePageSize(f.Page, f.Size)
	args = append(args, size, (page-1)*size)

	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT p.id, p.payment_no, p.payment_type, p.party_type, p.party_id, p.party_name,
		       p.payment_date, p.from_bank_account_id, COALESCE(fb.name, ''),
		       p.to_bank_account_id, COALESCE(tb.name, ''),
		       p.payment_method, p.currency, p.exchange_rate, p.amount, p.base_amount,
		       p.target_currency, p.target_exchange_rate, p.target_amount,
		       p.fee_amount, p.fx_gain_loss_base, p.reference_no, p.attachment_id,
		       p.clearance_date, p.status, p.journal_entry_id, p.remarks,
		       p.created_by, p.submitted_at, p.cancelled_at, p.created_at, p.updated_at
		FROM erp_payments p
		LEFT JOIN erp_bank_accounts fb ON fb.id = p.from_bank_account_id
		LEFT JOIN erp_bank_accounts tb ON tb.id = p.to_bank_account_id
		WHERE %s
		ORDER BY p.payment_date DESC, p.id DESC
		LIMIT $%d OFFSET $%d`, cond, len(args)-1, len(args)), args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	list := []model.ERPPayment{}
	for rows.Next() {
		p, err := scanPaymentRow(rows)
		if err != nil {
			return nil, 0, err
		}
		list = append(list, *p)
	}
	return list, total, rows.Err()
}

func scanPaymentRow(scanner interface{ Scan(dest ...any) error }) (*model.ERPPayment, error) {
	var p model.ERPPayment
	var partyID, fromID, toID, attID, jeID, createdBy sql.NullInt64
	var payDate time.Time
	var clearanceDate, submittedAt, cancelledAt sql.NullTime
	if err := scanner.Scan(
		&p.ID, &p.PaymentNo, &p.PaymentType, &p.PartyType, &partyID, &p.PartyName,
		&payDate, &fromID, &p.FromBankAccountName, &toID, &p.ToBankAccountName,
		&p.PaymentMethod, &p.Currency, &p.ExchangeRate, &p.Amount, &p.BaseAmount,
		&p.TargetCurrency, &p.TargetExchangeRate, &p.TargetAmount,
		&p.FeeAmount, &p.FXGainLossBase, &p.ReferenceNo, &attID,
		&clearanceDate, &p.Status, &jeID, &p.Remarks,
		&createdBy, &submittedAt, &cancelledAt, &p.CreatedAt, &p.UpdatedAt,
	); err != nil {
		return nil, err
	}
	p.PartyID = finNullInt64Ptr(partyID)
	p.FromBankAccountID = finNullInt64Ptr(fromID)
	p.ToBankAccountID = finNullInt64Ptr(toID)
	p.AttachmentID = finNullInt64Ptr(attID)
	p.JournalEntryID = finNullInt64Ptr(jeID)
	p.CreatedBy = finNullInt64Ptr(createdBy)
	p.PaymentDate = finFormatDateVal(payDate)
	p.ClearanceDate = finNullDateStrPtr(clearanceDate)
	p.SubmittedAt = finNullTimePtr(submittedAt)
	p.CancelledAt = finNullTimePtr(cancelledAt)
	return &p, nil
}

func (r *ERPFinanceRepo) GetPaymentByIDTx(ctx context.Context, tx *sql.Tx, id int64, forUpdate bool) (*model.ERPPayment, error) {
	lock := ""
	if forUpdate {
		lock = " FOR UPDATE OF p"
	}
	row := r.q(tx).QueryRowContext(ctx,
		`SELECT p.id, p.payment_no, p.payment_type, p.party_type, p.party_id, p.party_name,
		        p.payment_date, p.from_bank_account_id, COALESCE(fb.name, ''),
		        p.to_bank_account_id, COALESCE(tb.name, ''),
		        p.payment_method, p.currency, p.exchange_rate, p.amount, p.base_amount,
		        p.target_currency, p.target_exchange_rate, p.target_amount,
		        p.fee_amount, p.fx_gain_loss_base, p.reference_no, p.attachment_id,
		        p.clearance_date, p.status, p.journal_entry_id, p.remarks,
		        p.created_by, p.submitted_at, p.cancelled_at, p.created_at, p.updated_at
		 FROM erp_payments p
		 LEFT JOIN erp_bank_accounts fb ON fb.id = p.from_bank_account_id
		 LEFT JOIN erp_bank_accounts tb ON tb.id = p.to_bank_account_id
		 WHERE p.id = $1`+lock, id)
	p, err := scanPaymentRow(row)
	if err != nil {
		return nil, err
	}

	aRows, err := r.q(tx).QueryContext(ctx,
		`SELECT id, payment_id, voucher_type, voucher_id, voucher_no,
		        allocated_amount, voucher_exchange_rate, fx_gain_loss_base
		 FROM erp_payment_allocations
		 WHERE payment_id = $1
		 ORDER BY id ASC`, id)
	if err != nil {
		return nil, err
	}
	defer aRows.Close()
	p.Allocations = []model.ERPPaymentAllocation{}
	for aRows.Next() {
		var a model.ERPPaymentAllocation
		if err := aRows.Scan(
			&a.ID, &a.PaymentID, &a.VoucherType, &a.VoucherID, &a.VoucherNo,
			&a.AllocatedAmount, &a.VoucherExchangeRate, &a.FXGainLossBase,
		); err != nil {
			return nil, err
		}
		p.Allocations = append(p.Allocations, a)
	}
	return p, aRows.Err()
}

func (r *ERPFinanceRepo) CreatePaymentTx(ctx context.Context, tx *sql.Tx, p *model.ERPPayment) (*model.ERPPayment, error) {
	err := r.q(tx).QueryRowContext(ctx,
		`INSERT INTO erp_payments (
			payment_no, payment_type, party_type, party_id, party_name, payment_date,
			from_bank_account_id, to_bank_account_id, payment_method, currency, exchange_rate,
			amount, base_amount, target_currency, target_exchange_rate, target_amount,
			fee_amount, fx_gain_loss_base, reference_no, attachment_id, status, remarks, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
		RETURNING id, created_at, updated_at`,
		p.PaymentNo, p.PaymentType, p.PartyType, p.PartyID, p.PartyName, p.PaymentDate,
		p.FromBankAccountID, p.ToBankAccountID, p.PaymentMethod, p.Currency, p.ExchangeRate,
		p.Amount, p.BaseAmount, p.TargetCurrency, p.TargetExchangeRate, p.TargetAmount,
		p.FeeAmount, p.FXGainLossBase, p.ReferenceNo, p.AttachmentID, p.Status, p.Remarks, p.CreatedBy,
	).Scan(&p.ID, &p.CreatedAt, &p.UpdatedAt)
	if err != nil {
		return nil, err
	}
	if err := r.replacePaymentAllocationsTx(ctx, tx, p.ID, p.Allocations); err != nil {
		return nil, err
	}
	return p, nil
}

func (r *ERPFinanceRepo) replacePaymentAllocationsTx(ctx context.Context, tx *sql.Tx, paymentID int64, allocs []model.ERPPaymentAllocation) error {
	if _, err := r.q(tx).ExecContext(ctx, `DELETE FROM erp_payment_allocations WHERE payment_id = $1`, paymentID); err != nil {
		return err
	}
	for i := range allocs {
		a := &allocs[i]
		a.PaymentID = paymentID
		if a.VoucherExchangeRate <= 0 {
			a.VoucherExchangeRate = 1
		}
		if err := r.q(tx).QueryRowContext(ctx,
			`INSERT INTO erp_payment_allocations (
				payment_id, voucher_type, voucher_id, voucher_no,
				allocated_amount, voucher_exchange_rate, fx_gain_loss_base
			) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
			a.PaymentID, a.VoucherType, a.VoucherID, a.VoucherNo,
			a.AllocatedAmount, a.VoucherExchangeRate, a.FXGainLossBase,
		).Scan(&a.ID); err != nil {
			return err
		}
	}
	return nil
}

func (r *ERPFinanceRepo) UpdateDraftPaymentTx(ctx context.Context, tx *sql.Tx, p *model.ERPPayment) error {
	res, err := r.q(tx).ExecContext(ctx,
		`UPDATE erp_payments
		 SET payment_type = $2, party_type = $3, party_id = $4, party_name = $5, payment_date = $6,
		     from_bank_account_id = $7, to_bank_account_id = $8, payment_method = $9,
		     currency = $10, exchange_rate = $11, amount = $12, base_amount = $13,
		     target_currency = $14, target_exchange_rate = $15, target_amount = $16,
		     fee_amount = $17, reference_no = $18, attachment_id = $19, remarks = $20, updated_at = NOW()
		 WHERE id = $1 AND status = 'draft'`,
		p.ID, p.PaymentType, p.PartyType, p.PartyID, p.PartyName, p.PaymentDate,
		p.FromBankAccountID, p.ToBankAccountID, p.PaymentMethod,
		p.Currency, p.ExchangeRate, p.Amount, p.BaseAmount,
		p.TargetCurrency, p.TargetExchangeRate, p.TargetAmount,
		p.FeeAmount, p.ReferenceNo, p.AttachmentID, p.Remarks,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return r.replacePaymentAllocationsTx(ctx, tx, p.ID, p.Allocations)
}

func (r *ERPFinanceRepo) DeleteDraftPayment(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_payments WHERE id = $1 AND status = 'draft'`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPFinanceRepo) MarkPaymentSubmittedTx(ctx context.Context, tx *sql.Tx, id int64, fxGainLossBase float64, journalID *int64, allocs []model.ERPPaymentAllocation) error {
	if _, err := r.q(tx).ExecContext(ctx,
		`UPDATE erp_payments
		 SET status = 'submitted', fx_gain_loss_base = $2, journal_entry_id = $3,
		     submitted_at = NOW(), updated_at = NOW()
		 WHERE id = $1`,
		id, fxGainLossBase, journalID,
	); err != nil {
		return err
	}
	return r.replacePaymentAllocationsTx(ctx, tx, id, allocs)
}

func (r *ERPFinanceRepo) MarkPaymentCancelledTx(ctx context.Context, tx *sql.Tx, id int64) error {
	_, err := r.q(tx).ExecContext(ctx,
		`UPDATE erp_payments SET status = 'cancelled', cancelled_at = NOW(), updated_at = NOW() WHERE id = $1`, id,
	)
	return err
}

// ============================================================================
// 7. Expense Claims (erp_expense_claims & erp_expense_claim_items)
// ============================================================================

func (r *ERPFinanceRepo) ListExpenseClaims(f model.ERPExpenseClaimFilter) ([]model.ERPExpenseClaim, int64, error) {
	where := []string{"1=1"}
	args := []any{}
	if s := strings.TrimSpace(f.Search); s != "" {
		args = append(args, "%"+s+"%")
		where = append(where, fmt.Sprintf("(e.claim_no ILIKE $%d OR e.title ILIKE $%d OR COALESCE(u.username,'') ILIKE $%d)", len(args), len(args), len(args)))
	}
	if f.Status != "" {
		args = append(args, f.Status)
		where = append(where, fmt.Sprintf("e.status = $%d", len(args)))
	}
	if f.ApplicantID > 0 {
		args = append(args, f.ApplicantID)
		where = append(where, fmt.Sprintf("e.applicant_id = $%d", len(args)))
	}
	if f.StartDate != "" {
		args = append(args, f.StartDate)
		where = append(where, fmt.Sprintf("e.claim_date >= $%d", len(args)))
	}
	if f.EndDate != "" {
		args = append(args, f.EndDate)
		where = append(where, fmt.Sprintf("e.claim_date <= $%d", len(args)))
	}

	cond := strings.Join(where, " AND ")
	var total int64
	if err := r.db.QueryRow("SELECT COUNT(*) FROM erp_expense_claims e LEFT JOIN users u ON u.id = e.applicant_id WHERE "+cond, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	page, size := finNormalizePageSize(f.Page, f.Size)
	args = append(args, size, (page-1)*size)

	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT e.id, e.claim_no, e.applicant_id, COALESCE(u.username, ''),
		       e.department_id, COALESCE(d.name, ''), e.cost_center_id, COALESCE(cc.name, ''),
		       e.project_id, e.trade_order_id, e.title, e.claim_date,
		       e.currency, e.exchange_rate, e.total_amount, e.base_total_amount,
		       e.approved_amount, e.paid_amount, e.status, e.workflow_instance_id,
		       e.approver_id, COALESCE(au.username, ''), e.approved_at, e.reject_reason,
		       e.payment_id, e.journal_entry_id, e.notes, e.created_at, e.updated_at
		FROM erp_expense_claims e
		LEFT JOIN users u ON u.id = e.applicant_id
		LEFT JOIN departments d ON d.id = e.department_id
		LEFT JOIN erp_cost_centers cc ON cc.id = e.cost_center_id
		LEFT JOIN users au ON au.id = e.approver_id
		WHERE %s
		ORDER BY e.created_at DESC, e.id DESC
		LIMIT $%d OFFSET $%d`, cond, len(args)-1, len(args)), args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	list := []model.ERPExpenseClaim{}
	for rows.Next() {
		c, err := scanExpenseClaimRow(rows)
		if err != nil {
			return nil, 0, err
		}
		list = append(list, *c)
	}
	return list, total, rows.Err()
}

func scanExpenseClaimRow(scanner interface{ Scan(dest ...any) error }) (*model.ERPExpenseClaim, error) {
	var c model.ERPExpenseClaim
	var deptID, ccID, projID, orderID, wfID, approverID, payID, jeID sql.NullInt64
	var claimDate time.Time
	var approvedAt sql.NullTime
	if err := scanner.Scan(
		&c.ID, &c.ClaimNo, &c.ApplicantID, &c.ApplicantName,
		&deptID, &c.DepartmentName, &ccID, &c.CostCenterName,
		&projID, &orderID, &c.Title, &claimDate,
		&c.Currency, &c.ExchangeRate, &c.TotalAmount, &c.BaseTotalAmount,
		&c.ApprovedAmount, &c.PaidAmount, &c.Status, &wfID,
		&approverID, &c.ApproverName, &approvedAt, &c.RejectReason,
		&payID, &jeID, &c.Notes, &c.CreatedAt, &c.UpdatedAt,
	); err != nil {
		return nil, err
	}
	c.DepartmentID = finNullInt64Ptr(deptID)
	c.CostCenterID = finNullInt64Ptr(ccID)
	c.ProjectID = finNullInt64Ptr(projID)
	c.TradeOrderID = finNullInt64Ptr(orderID)
	c.WorkflowInstanceID = finNullInt64Ptr(wfID)
	c.ApproverID = finNullInt64Ptr(approverID)
	c.PaymentID = finNullInt64Ptr(payID)
	c.JournalEntryID = finNullInt64Ptr(jeID)
	c.ClaimDate = finFormatDateVal(claimDate)
	c.ApprovedAt = finNullTimePtr(approvedAt)
	return &c, nil
}

func (r *ERPFinanceRepo) GetExpenseClaimByIDTx(ctx context.Context, tx *sql.Tx, id int64, forUpdate bool) (*model.ERPExpenseClaim, error) {
	lock := ""
	if forUpdate {
		lock = " FOR UPDATE OF e"
	}
	row := r.q(tx).QueryRowContext(ctx,
		`SELECT e.id, e.claim_no, e.applicant_id, COALESCE(u.username, ''),
		        e.department_id, COALESCE(d.name, ''), e.cost_center_id, COALESCE(cc.name, ''),
		        e.project_id, e.trade_order_id, e.title, e.claim_date,
		        e.currency, e.exchange_rate, e.total_amount, e.base_total_amount,
		        e.approved_amount, e.paid_amount, e.status, e.workflow_instance_id,
		        e.approver_id, COALESCE(au.username, ''), e.approved_at, e.reject_reason,
		        e.payment_id, e.journal_entry_id, e.notes, e.created_at, e.updated_at
		 FROM erp_expense_claims e
		 LEFT JOIN users u ON u.id = e.applicant_id
		 LEFT JOIN departments d ON d.id = e.department_id
		 LEFT JOIN erp_cost_centers cc ON cc.id = e.cost_center_id
		 LEFT JOIN users au ON au.id = e.approver_id
		 WHERE e.id = $1`+lock, id)
	c, err := scanExpenseClaimRow(row)
	if err != nil {
		return nil, err
	}

	iRows, err := r.q(tx).QueryContext(ctx,
		`SELECT it.id, it.claim_id, it.line_no, it.expense_date, it.category,
		        it.account_id, COALESCE(a.code, ''), COALESCE(a.name, ''),
		        it.description, it.amount, it.attachment_id
		 FROM erp_expense_claim_items it
		 LEFT JOIN erp_accounts a ON a.id = it.account_id
		 WHERE it.claim_id = $1
		 ORDER BY it.line_no ASC, it.id ASC`, id)
	if err != nil {
		return nil, err
	}
	defer iRows.Close()
	c.Items = []model.ERPExpenseClaimItem{}
	for iRows.Next() {
		var it model.ERPExpenseClaimItem
		var expDate time.Time
		var acctID, attID sql.NullInt64
		if err := iRows.Scan(
			&it.ID, &it.ClaimID, &it.LineNo, &expDate, &it.Category,
			&acctID, &it.AccountCode, &it.AccountName,
			&it.Description, &it.Amount, &attID,
		); err != nil {
			return nil, err
		}
		it.ExpenseDate = finFormatDateVal(expDate)
		it.AccountID = finNullInt64Ptr(acctID)
		it.AttachmentID = finNullInt64Ptr(attID)
		c.Items = append(c.Items, it)
	}
	return c, iRows.Err()
}

func (r *ERPFinanceRepo) CreateExpenseClaimTx(ctx context.Context, tx *sql.Tx, c *model.ERPExpenseClaim) (*model.ERPExpenseClaim, error) {
	err := r.q(tx).QueryRowContext(ctx,
		`INSERT INTO erp_expense_claims (
			claim_no, applicant_id, department_id, cost_center_id, project_id, trade_order_id,
			title, claim_date, currency, exchange_rate, total_amount, base_total_amount, status, notes
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
		RETURNING id, created_at, updated_at`,
		c.ClaimNo, c.ApplicantID, c.DepartmentID, c.CostCenterID, c.ProjectID, c.TradeOrderID,
		c.Title, c.ClaimDate, c.Currency, c.ExchangeRate, c.TotalAmount, c.BaseTotalAmount, c.Status, c.Notes,
	).Scan(&c.ID, &c.CreatedAt, &c.UpdatedAt)
	if err != nil {
		return nil, err
	}
	if err := r.replaceExpenseClaimItemsTx(ctx, tx, c.ID, c.Items); err != nil {
		return nil, err
	}
	return c, nil
}

func (r *ERPFinanceRepo) replaceExpenseClaimItemsTx(ctx context.Context, tx *sql.Tx, claimID int64, items []model.ERPExpenseClaimItem) error {
	if _, err := r.q(tx).ExecContext(ctx, `DELETE FROM erp_expense_claim_items WHERE claim_id = $1`, claimID); err != nil {
		return err
	}
	for i := range items {
		it := &items[i]
		it.ClaimID = claimID
		it.LineNo = i + 1
		if err := r.q(tx).QueryRowContext(ctx,
			`INSERT INTO erp_expense_claim_items (
				claim_id, line_no, expense_date, category, account_id, description, amount, attachment_id
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
			it.ClaimID, it.LineNo, it.ExpenseDate, it.Category, it.AccountID, it.Description, it.Amount, it.AttachmentID,
		).Scan(&it.ID); err != nil {
			return err
		}
	}
	return nil
}

func (r *ERPFinanceRepo) UpdateDraftExpenseClaimTx(ctx context.Context, tx *sql.Tx, c *model.ERPExpenseClaim) error {
	res, err := r.q(tx).ExecContext(ctx,
		`UPDATE erp_expense_claims
		 SET department_id = $2, cost_center_id = $3, project_id = $4, trade_order_id = $5,
		     title = $6, claim_date = $7, currency = $8, exchange_rate = $9,
		     total_amount = $10, base_total_amount = $11, status = 'draft', notes = $12, updated_at = NOW()
		 WHERE id = $1 AND status IN ('draft','rejected')`,
		c.ID, c.DepartmentID, c.CostCenterID, c.ProjectID, c.TradeOrderID,
		c.Title, c.ClaimDate, c.Currency, c.ExchangeRate,
		c.TotalAmount, c.BaseTotalAmount, c.Notes,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return r.replaceExpenseClaimItemsTx(ctx, tx, c.ID, c.Items)
}

func (r *ERPFinanceRepo) DeleteDraftExpenseClaim(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_expense_claims WHERE id = $1 AND status = 'draft'`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPFinanceRepo) UpdateExpenseClaimStatusTx(
	ctx context.Context,
	tx *sql.Tx,
	id int64,
	status string,
	wfInstID *int64,
	approverID *int64,
	approvedAmount float64,
	rejectReason string,
	journalID *int64,
) error {
	if status == "approved" {
		_, err := r.q(tx).ExecContext(ctx,
			`UPDATE erp_expense_claims
			 SET status = $2, workflow_instance_id = COALESCE($3, workflow_instance_id),
			     approver_id = COALESCE($4, approver_id), approved_amount = $5,
			     approved_at = NOW(), reject_reason = '', journal_entry_id = COALESCE($6, journal_entry_id),
			     updated_at = NOW()
			 WHERE id = $1`,
			id, status, wfInstID, approverID, approvedAmount, journalID,
		)
		return err
	}
	_, err := r.q(tx).ExecContext(ctx,
		`UPDATE erp_expense_claims
		 SET status = $2, workflow_instance_id = COALESCE($3, workflow_instance_id),
		     approver_id = COALESCE($4, approver_id), reject_reason = $5, updated_at = NOW()
		 WHERE id = $1`,
		id, status, wfInstID, approverID, rejectReason,
	)
	return err
}

func (r *ERPFinanceRepo) MarkExpenseClaimPaidTx(ctx context.Context, tx *sql.Tx, id int64, paidAmount float64, paymentID int64) error {
	_, err := r.q(tx).ExecContext(ctx,
		`UPDATE erp_expense_claims
		 SET paid_amount = $2, payment_id = $3, status = 'paid', updated_at = NOW()
		 WHERE id = $1`,
		id, paidAmount, paymentID,
	)
	return err
}

// ============================================================================
// 8. Bank Transactions, Budgets, Dunning, FX Revaluation
// ============================================================================

func (r *ERPFinanceRepo) ListBankTransactions(bankAccountID int64, status, startDate, endDate string, page, size int) ([]model.ERPBankTransaction, int64, error) {
	where := []string{"1=1"}
	args := []any{}
	if bankAccountID > 0 {
		args = append(args, bankAccountID)
		where = append(where, fmt.Sprintf("bt.bank_account_id = $%d", len(args)))
	}
	if status != "" {
		args = append(args, status)
		where = append(where, fmt.Sprintf("bt.status = $%d", len(args)))
	}
	if startDate != "" {
		args = append(args, startDate)
		where = append(where, fmt.Sprintf("bt.tx_date >= $%d", len(args)))
	}
	if endDate != "" {
		args = append(args, endDate)
		where = append(where, fmt.Sprintf("bt.tx_date <= $%d", len(args)))
	}
	cond := strings.Join(where, " AND ")
	var total int64
	if err := r.db.QueryRow("SELECT COUNT(*) FROM erp_bank_transactions bt WHERE "+cond, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	page, size = finNormalizePageSize(page, size)
	args = append(args, size, (page-1)*size)

	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT bt.id, bt.bank_account_id, COALESCE(ba.name, ''), bt.tx_date, bt.direction,
		       bt.amount, bt.currency, bt.counterparty, bt.reference_no, bt.description,
		       bt.matched_payment_id, COALESCE(p.payment_no, ''), bt.status, bt.import_batch,
		       bt.reconciled_by, bt.reconciled_at, bt.created_at
		FROM erp_bank_transactions bt
		LEFT JOIN erp_bank_accounts ba ON ba.id = bt.bank_account_id
		LEFT JOIN erp_payments p ON p.id = bt.matched_payment_id
		WHERE %s
		ORDER BY bt.tx_date DESC, bt.id DESC
		LIMIT $%d OFFSET $%d`, cond, len(args)-1, len(args)), args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	list := []model.ERPBankTransaction{}
	for rows.Next() {
		var bt model.ERPBankTransaction
		var txDate time.Time
		var matchedID, recBy sql.NullInt64
		var recAt sql.NullTime
		if err := rows.Scan(
			&bt.ID, &bt.BankAccountID, &bt.BankAccountName, &txDate, &bt.Direction,
			&bt.Amount, &bt.Currency, &bt.Counterparty, &bt.ReferenceNo, &bt.Description,
			&matchedID, &bt.MatchedPaymentNo, &bt.Status, &bt.ImportBatch,
			&recBy, &recAt, &bt.CreatedAt,
		); err != nil {
			return nil, 0, err
		}
		bt.TxDate = finFormatDateVal(txDate)
		bt.MatchedPaymentID = finNullInt64Ptr(matchedID)
		bt.ReconciledBy = finNullInt64Ptr(recBy)
		bt.ReconciledAt = finNullTimePtr(recAt)
		list = append(list, bt)
	}
	return list, total, rows.Err()
}

func (r *ERPFinanceRepo) SuggestPaymentsForBankTx(bankAccountID int64, direction string, amount float64, txDate string) ([]model.ERPBankTransactionSuggestion, error) {
	payType := "receive"
	bankCol := "to_bank_account_id"
	if direction == "out" {
		payType = "pay"
		bankCol = "from_bank_account_id"
	}
	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT p.id, p.payment_no, p.payment_date, p.party_name, p.amount, p.reference_no
		FROM erp_payments p
		WHERE p.status = 'submitted'
		  AND p.clearance_date IS NULL
		  AND (p.payment_type = $1 OR p.payment_type = 'internal_transfer')
		  AND p.%s = $2
		  AND ABS(p.amount - $3) <= 1.0
		  AND ABS(p.payment_date - $4::date) <= 14
		ORDER BY ABS(p.amount - $3) ASC, ABS(p.payment_date - $4::date) ASC
		LIMIT 5`, bankCol),
		payType, bankAccountID, amount, txDate,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.ERPBankTransactionSuggestion{}
	for rows.Next() {
		var s model.ERPBankTransactionSuggestion
		var pd time.Time
		if err := rows.Scan(&s.PaymentID, &s.PaymentNo, &pd, &s.PartyName, &s.Amount, &s.ReferenceNo); err != nil {
			return nil, err
		}
		s.PaymentDate = finFormatDateVal(pd)
		s.Score = 80
		if math.Abs(s.Amount-amount) < 0.01 {
			s.Score = 98
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

func (r *ERPFinanceRepo) CreateBankTransactionsTx(ctx context.Context, tx *sql.Tx, list []model.ERPBankTransaction, actorID int64) ([]model.ERPBankTransaction, error) {
	var createdBy *int64
	if actorID > 0 {
		v := actorID
		createdBy = &v
	}
	out := make([]model.ERPBankTransaction, 0, len(list))
	for _, bt := range list {
		if err := r.q(tx).QueryRowContext(ctx,
			`INSERT INTO erp_bank_transactions (
				bank_account_id, tx_date, direction, amount, currency,
				counterparty, reference_no, description, status, import_batch, created_by
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'unreconciled',$9,$10)
			RETURNING id, created_at`,
			bt.BankAccountID, bt.TxDate, bt.Direction, bt.Amount, bt.Currency,
			bt.Counterparty, bt.ReferenceNo, bt.Description, bt.ImportBatch, createdBy,
		).Scan(&bt.ID, &bt.CreatedAt); err != nil {
			return nil, err
		}
		bt.Status = "unreconciled"
		out = append(out, bt)
	}
	return out, nil
}

func (r *ERPFinanceRepo) GetBankTransactionByIDTx(ctx context.Context, tx *sql.Tx, id int64, forUpdate bool) (*model.ERPBankTransaction, error) {
	lock := ""
	if forUpdate {
		lock = " FOR UPDATE OF bt"
	}
	var bt model.ERPBankTransaction
	var txDate time.Time
	var matchedID, recBy sql.NullInt64
	var recAt sql.NullTime
	err := r.q(tx).QueryRowContext(ctx,
		`SELECT bt.id, bt.bank_account_id, COALESCE(ba.name, ''), bt.tx_date, bt.direction,
		        bt.amount, bt.currency, bt.counterparty, bt.reference_no, bt.description,
		        bt.matched_payment_id, COALESCE(p.payment_no, ''), bt.status, bt.import_batch,
		        bt.reconciled_by, bt.reconciled_at, bt.created_at
		 FROM erp_bank_transactions bt
		 LEFT JOIN erp_bank_accounts ba ON ba.id = bt.bank_account_id
		 LEFT JOIN erp_payments p ON p.id = bt.matched_payment_id
		 WHERE bt.id = $1`+lock, id,
	).Scan(
		&bt.ID, &bt.BankAccountID, &bt.BankAccountName, &txDate, &bt.Direction,
		&bt.Amount, &bt.Currency, &bt.Counterparty, &bt.ReferenceNo, &bt.Description,
		&matchedID, &bt.MatchedPaymentNo, &bt.Status, &bt.ImportBatch,
		&recBy, &recAt, &bt.CreatedAt,
	)
	if err != nil {
		return nil, err
	}
	bt.TxDate = finFormatDateVal(txDate)
	bt.MatchedPaymentID = finNullInt64Ptr(matchedID)
	bt.ReconciledBy = finNullInt64Ptr(recBy)
	bt.ReconciledAt = finNullTimePtr(recAt)
	return &bt, nil
}

func (r *ERPFinanceRepo) UpdateBankTransactionReconcileTx(ctx context.Context, tx *sql.Tx, id int64, status string, paymentID *int64, actorID int64) error {
	var recBy *int64
	if actorID > 0 && status != "unreconciled" {
		v := actorID
		recBy = &v
	}
	if status == "unreconciled" {
		_, err := r.q(tx).ExecContext(ctx,
			`UPDATE erp_bank_transactions SET status = 'unreconciled', matched_payment_id = NULL, reconciled_by = NULL, reconciled_at = NULL WHERE id = $1`, id)
		return err
	}
	_, err := r.q(tx).ExecContext(ctx,
		`UPDATE erp_bank_transactions SET status = $2, matched_payment_id = $3, reconciled_by = $4, reconciled_at = NOW() WHERE id = $1`,
		id, status, paymentID, recBy,
	)
	return err
}

func (r *ERPFinanceRepo) SetPaymentClearanceDateTx(ctx context.Context, tx *sql.Tx, paymentID int64, clearanceDate *string) error {
	_, err := r.q(tx).ExecContext(ctx,
		`UPDATE erp_payments SET clearance_date = $2, updated_at = NOW() WHERE id = $1`,
		paymentID, clearanceDate,
	)
	return err
}

func (r *ERPFinanceRepo) ListBudgets(fiscalYear int, budgetAgainst string, targetID int64) ([]model.ERPBudget, error) {
	where := []string{"1=1"}
	args := []any{}
	if fiscalYear > 0 {
		args = append(args, fiscalYear)
		where = append(where, fmt.Sprintf("b.fiscal_year = $%d", len(args)))
	}
	if budgetAgainst != "" {
		args = append(args, budgetAgainst)
		where = append(where, fmt.Sprintf("b.budget_against = $%d", len(args)))
	}
	if targetID > 0 {
		args = append(args, targetID)
		where = append(where, fmt.Sprintf("b.target_id = $%d", len(args)))
	}
	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT b.id, b.name, b.fiscal_year, b.budget_against, b.target_id,
		       COALESCE(cc.name, ''), b.account_id, COALESCE(a.code, ''), COALESCE(a.name, ''),
		       b.annual_amount, b.monthly_amounts, b.action_on_exceed, b.enabled, b.notes,
		       b.created_at, b.updated_at
		FROM erp_budgets b
		LEFT JOIN erp_cost_centers cc ON b.budget_against = 'cost_center' AND cc.id = b.target_id
		LEFT JOIN erp_accounts a ON a.id = b.account_id
		WHERE %s
		ORDER BY b.fiscal_year DESC, a.code ASC, b.id ASC`, strings.Join(where, " AND ")), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []model.ERPBudget{}
	for rows.Next() {
		var b model.ERPBudget
		var raw []byte
		if err := rows.Scan(
			&b.ID, &b.Name, &b.FiscalYear, &b.BudgetAgainst, &b.TargetID,
			&b.TargetName, &b.AccountID, &b.AccountCode, &b.AccountName,
			&b.AnnualAmount, &raw, &b.ActionOnExceed, &b.Enabled, &b.Notes,
			&b.CreatedAt, &b.UpdatedAt,
		); err != nil {
			return nil, err
		}
		b.MonthlyAmounts = map[string]float64{}
		if len(raw) > 0 {
			_ = json.Unmarshal(raw, &b.MonthlyAmounts)
		}
		actual, _ := r.GetActualSpendForBudgetTx(context.Background(), nil, b.FiscalYear, b.BudgetAgainst, b.TargetID, b.AccountID)
		b.ActualAmount = actual
		b.RemainingAmount = b.AnnualAmount - actual
		if b.AnnualAmount > 0 {
			b.UtilizationPct = math.Round(actual/b.AnnualAmount*10000) / 100
		}
		b.IsExceeded = b.AnnualAmount > 0 && actual > b.AnnualAmount
		list = append(list, b)
	}
	return list, rows.Err()
}

func (r *ERPFinanceRepo) CreateBudget(b *model.ERPBudget, actorID int64) (*model.ERPBudget, error) {
	raw, _ := json.Marshal(b.MonthlyAmounts)
	if len(raw) == 0 || string(raw) == "null" {
		raw = []byte(`{}`)
	}
	var createdBy *int64
	if actorID > 0 {
		v := actorID
		createdBy = &v
	}
	err := r.db.QueryRow(
		`INSERT INTO erp_budgets (
			name, fiscal_year, budget_against, target_id, account_id,
			annual_amount, monthly_amounts, action_on_exceed, enabled, notes, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
		RETURNING id, created_at, updated_at`,
		b.Name, b.FiscalYear, b.BudgetAgainst, b.TargetID, b.AccountID,
		b.AnnualAmount, raw, b.ActionOnExceed, b.Enabled, b.Notes, createdBy,
	).Scan(&b.ID, &b.CreatedAt, &b.UpdatedAt)
	return b, err
}

func (r *ERPFinanceRepo) UpdateBudget(id int64, b *model.ERPBudget) (*model.ERPBudget, error) {
	raw, _ := json.Marshal(b.MonthlyAmounts)
	if len(raw) == 0 || string(raw) == "null" {
		raw = []byte(`{}`)
	}
	res, err := r.db.Exec(
		`UPDATE erp_budgets
		 SET name = $2, fiscal_year = $3, budget_against = $4, target_id = $5, account_id = $6,
		     annual_amount = $7, monthly_amounts = $8, action_on_exceed = $9, enabled = $10, notes = $11, updated_at = NOW()
		 WHERE id = $1`,
		id, b.Name, b.FiscalYear, b.BudgetAgainst, b.TargetID, b.AccountID,
		b.AnnualAmount, raw, b.ActionOnExceed, b.Enabled, b.Notes,
	)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	b.ID = id
	return b, nil
}

func (r *ERPFinanceRepo) DeleteBudget(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_budgets WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPFinanceRepo) FindMatchingBudgetTx(ctx context.Context, tx *sql.Tx, fiscalYear int, budgetAgainst string, targetID, accountID int64) (*model.ERPBudget, error) {
	var b model.ERPBudget
	var raw []byte
	err := r.q(tx).QueryRowContext(ctx,
		`SELECT id, name, fiscal_year, budget_against, target_id, account_id,
		        annual_amount, monthly_amounts, action_on_exceed, enabled, notes
		 FROM erp_budgets
		 WHERE fiscal_year = $1 AND budget_against = $2 AND target_id = $3 AND account_id = $4 AND enabled = TRUE`,
		fiscalYear, budgetAgainst, targetID, accountID,
	).Scan(
		&b.ID, &b.Name, &b.FiscalYear, &b.BudgetAgainst, &b.TargetID, &b.AccountID,
		&b.AnnualAmount, &raw, &b.ActionOnExceed, &b.Enabled, &b.Notes,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	b.MonthlyAmounts = map[string]float64{}
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &b.MonthlyAmounts)
	}
	return &b, nil
}

func (r *ERPFinanceRepo) GetActualSpendForBudgetTx(ctx context.Context, tx *sql.Tx, fiscalYear int, budgetAgainst string, targetID, accountID int64) (float64, error) {
	col := "l.cost_center_id"
	if budgetAgainst == "project" {
		col = "l.project_id"
	}
	startDate := fmt.Sprintf("%04d-01-01", fiscalYear)
	endDate := fmt.Sprintf("%04d-12-31", fiscalYear)
	var actual float64
	err := r.q(tx).QueryRowContext(ctx, fmt.Sprintf(`
		SELECT COALESCE(SUM(l.debit_base - l.credit_base), 0)
		FROM erp_journal_lines l
		JOIN erp_journal_entries je ON je.id = l.entry_id
		WHERE je.status = 'posted'
		  AND je.posting_date BETWEEN $1 AND $2
		  AND %s = $3
		  AND l.account_id = $4`, col),
		startDate, endDate, targetID, accountID,
	).Scan(&actual)
	return actual, err
}

func (r *ERPFinanceRepo) ListDunningNotices(status string, customerID int64) ([]model.ERPDunningNotice, error) {
	where := []string{"1=1"}
	args := []any{}
	if status != "" {
		args = append(args, status)
		where = append(where, fmt.Sprintf("status = $%d", len(args)))
	}
	if customerID > 0 {
		args = append(args, customerID)
		where = append(where, fmt.Sprintf("customer_id = $%d", len(args)))
	}
	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT id, dunning_no, customer_id, customer_name, ar_invoice_id, invoice_no,
		       currency, overdue_amount, overdue_days, annual_interest_rate,
		       interest_amount, dunning_fee, total_due, dunning_date, status,
		       remarks, resolved_at, created_at, updated_at
		FROM erp_dunning_notices
		WHERE %s
		ORDER BY dunning_date DESC, id DESC`, strings.Join(where, " AND ")), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []model.ERPDunningNotice{}
	for rows.Next() {
		var d model.ERPDunningNotice
		var custID, invID sql.NullInt64
		var dunDate time.Time
		var resolvedAt sql.NullTime
		if err := rows.Scan(
			&d.ID, &d.DunningNo, &custID, &d.CustomerName, &invID, &d.InvoiceNo,
			&d.Currency, &d.OverdueAmount, &d.OverdueDays, &d.AnnualInterestRate,
			&d.InterestAmount, &d.DunningFee, &d.TotalDue, &dunDate, &d.Status,
			&d.Remarks, &resolvedAt, &d.CreatedAt, &d.UpdatedAt,
		); err != nil {
			return nil, err
		}
		d.CustomerID = finNullInt64Ptr(custID)
		d.ARInvoiceID = finNullInt64Ptr(invID)
		d.DunningDate = finFormatDateVal(dunDate)
		d.ResolvedAt = finNullTimePtr(resolvedAt)
		list = append(list, d)
	}
	return list, rows.Err()
}

func (r *ERPFinanceRepo) ListOverdueARInvoices(ownerID int64) ([]model.ERPARInvoice, error) {
	where := "i.invoice_type = 'invoice' AND i.status IN ('unpaid','partial','overdue') AND i.outstanding_amount > 0.005 AND i.due_date < CURRENT_DATE"
	args := []any{}
	if ownerID > 0 {
		args = append(args, ownerID)
		where += fmt.Sprintf(" AND (i.owner_id = $%d OR i.created_by = $%d)", len(args), len(args))
	}
	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT i.id, i.invoice_no, i.invoice_type, i.return_against_id, '',
		       i.customer_id, i.customer_name, i.trade_order_id, COALESCE(o.order_no, ''),
		       i.project_id, i.owner_id, COALESCE(u.username, ''), i.cost_center_id, COALESCE(cc.name, ''),
		       i.invoice_date, i.due_date, i.payment_term_id, i.currency, i.exchange_rate,
		       i.subtotal, i.tax_amount, i.discount_amount, i.total_amount, i.base_total_amount,
		       i.credit_applied_amount, i.paid_amount, i.outstanding_amount, 'overdue',
		       i.payment_schedule, i.journal_entry_id, i.notes, i.custom_fields,
		       i.created_by, i.submitted_at, i.cancelled_at, i.created_at, i.updated_at
		FROM erp_ar_invoices i
		LEFT JOIN trade_orders o ON o.id = i.trade_order_id
		LEFT JOIN users u ON u.id = i.owner_id
		LEFT JOIN erp_cost_centers cc ON cc.id = i.cost_center_id
		WHERE %s
		ORDER BY i.due_date ASC, i.outstanding_amount DESC`, where), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []model.ERPARInvoice{}
	for rows.Next() {
		inv, err := scanARInvoiceRow(rows)
		if err != nil {
			return nil, err
		}
		list = append(list, *inv)
	}
	return list, rows.Err()
}

func (r *ERPFinanceRepo) CreateDunningNoticeTx(ctx context.Context, tx *sql.Tx, d *model.ERPDunningNotice, actorID int64) (*model.ERPDunningNotice, error) {
	var createdBy *int64
	if actorID > 0 {
		v := actorID
		createdBy = &v
	}
	err := r.q(tx).QueryRowContext(ctx,
		`INSERT INTO erp_dunning_notices (
			dunning_no, customer_id, customer_name, ar_invoice_id, invoice_no,
			currency, overdue_amount, overdue_days, annual_interest_rate,
			interest_amount, dunning_fee, total_due, dunning_date, status, remarks, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'open',$14,$15)
		RETURNING id, created_at, updated_at`,
		d.DunningNo, d.CustomerID, d.CustomerName, d.ARInvoiceID, d.InvoiceNo,
		d.Currency, d.OverdueAmount, d.OverdueDays, d.AnnualInterestRate,
		d.InterestAmount, d.DunningFee, d.TotalDue, d.DunningDate, d.Remarks, createdBy,
	).Scan(&d.ID, &d.CreatedAt, &d.UpdatedAt)
	d.Status = "open"
	return d, err
}

func (r *ERPFinanceRepo) UpdateDunningStatus(id int64, status string) (*model.ERPDunningNotice, error) {
	if status == "resolved" {
		if _, err := r.db.Exec(`UPDATE erp_dunning_notices SET status = 'resolved', resolved_at = NOW(), updated_at = NOW() WHERE id = $1`, id); err != nil {
			return nil, err
		}
	} else {
		if _, err := r.db.Exec(`UPDATE erp_dunning_notices SET status = $2, updated_at = NOW() WHERE id = $1`, id, status); err != nil {
			return nil, err
		}
	}
	list, err := r.ListDunningNotices("", 0)
	if err != nil {
		return nil, err
	}
	for i := range list {
		if list[i].ID == id {
			return &list[i], nil
		}
	}
	return nil, sql.ErrNoRows
}

func (r *ERPFinanceRepo) ResolveDunningByInvoiceTx(ctx context.Context, tx *sql.Tx, invoiceID int64) error {
	_, err := r.q(tx).ExecContext(ctx,
		`UPDATE erp_dunning_notices SET status = 'resolved', resolved_at = NOW(), updated_at = NOW()
		 WHERE ar_invoice_id = $1 AND status IN ('draft','open')`, invoiceID,
	)
	return err
}

func (r *ERPFinanceRepo) ListFXRevaluations(currency string) ([]model.ERPFXRevaluation, error) {
	filter := ""
	args := []any{}
	if c := strings.ToUpper(strings.TrimSpace(currency)); c != "" {
		args = append(args, c)
		filter = "WHERE UPPER(currency) = $1"
	}
	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT id, reval_no, revaluation_date, period, currency, old_rate, new_rate,
		       total_gain_loss_base, details_json, journal_entry_id, status, remarks, created_by, created_at
		FROM erp_fx_revaluations %s
		ORDER BY revaluation_date DESC, id DESC`, filter), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []model.ERPFXRevaluation{}
	for rows.Next() {
		var rItem model.ERPFXRevaluation
		var rDate time.Time
		var jeID, createdBy sql.NullInt64
		var raw []byte
		if err := rows.Scan(
			&rItem.ID, &rItem.RevalNo, &rDate, &rItem.Period, &rItem.Currency,
			&rItem.OldRate, &rItem.NewRate, &rItem.TotalGainLossBase, &raw,
			&jeID, &rItem.Status, &rItem.Remarks, &createdBy, &rItem.CreatedAt,
		); err != nil {
			return nil, err
		}
		rItem.RevaluationDate = finFormatDateVal(rDate)
		rItem.JournalEntryID = finNullInt64Ptr(jeID)
		rItem.CreatedBy = finNullInt64Ptr(createdBy)
		rItem.Details = []model.ERPFXRevaluationDetail{}
		if len(raw) > 0 {
			_ = json.Unmarshal(raw, &rItem.Details)
		}
		list = append(list, rItem)
	}
	return list, rows.Err()
}

func (r *ERPFinanceRepo) CollectFXPositionsTx(ctx context.Context, tx *sql.Tx, currency string, newRate float64) ([]model.ERPFXRevaluationDetail, error) {
	curr := strings.ToUpper(strings.TrimSpace(currency))
	details := []model.ERPFXRevaluationDetail{}

	// 1. Open AR invoices in foreign currency
	arAcctID, _ := r.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctAR)
	arRows, err := r.q(tx).QueryContext(ctx,
		`SELECT id, invoice_no, outstanding_amount, exchange_rate
		 FROM erp_ar_invoices
		 WHERE UPPER(currency) = $1 AND invoice_type = 'invoice'
		   AND status IN ('unpaid','partial','overdue') AND outstanding_amount > 0.005`, curr)
	if err != nil {
		return nil, err
	}
	for arRows.Next() {
		var id int64
		var no string
		var bal, rate float64
		if err := arRows.Scan(&id, &no, &bal, &rate); err != nil {
			arRows.Close()
			return nil, err
		}
		booked := finRound4(bal * rate)
		reval := finRound4(bal * newRate)
		diff := finRound4(reval - booked)
		if math.Abs(diff) >= 0.005 {
			details = append(details, model.ERPFXRevaluationDetail{
				SourceType:     "ar_invoice",
				SourceID:       id,
				SourceNo:       no,
				AccountID:      arAcctID,
				AccountCode:    model.FinanceAcctAR,
				AccountName:    "应收账款",
				ForeignBalance: bal,
				BookedRate:     rate,
				NewRate:        newRate,
				BookedBase:     booked,
				RevaluedBase:   reval,
				GainLossBase:   diff,
			})
		}
	}
	arRows.Close()

	// 2. Open AP bills in foreign currency (rate up => FX loss for payable!)
	apAcctID, _ := r.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctAP)
	apRows, err := r.q(tx).QueryContext(ctx,
		`SELECT id, bill_no, outstanding_amount, exchange_rate
		 FROM erp_ap_bills
		 WHERE UPPER(currency) = $1 AND bill_type = 'bill'
		   AND status IN ('unpaid','partial','overdue','on_hold') AND outstanding_amount > 0.005`, curr)
	if err != nil {
		return nil, err
	}
	for apRows.Next() {
		var id int64
		var no string
		var bal, rate float64
		if err := apRows.Scan(&id, &no, &bal, &rate); err != nil {
			apRows.Close()
			return nil, err
		}
		booked := finRound4(bal * rate)
		reval := finRound4(bal * newRate)
		diff := finRound4(booked - reval) // positive = gain (payable decreased in CNY)
		if math.Abs(diff) >= 0.005 {
			details = append(details, model.ERPFXRevaluationDetail{
				SourceType:     "ap_bill",
				SourceID:       id,
				SourceNo:       no,
				AccountID:      apAcctID,
				AccountCode:    model.FinanceAcctAP,
				AccountName:    "应付账款",
				ForeignBalance: bal,
				BookedRate:     rate,
				NewRate:        newRate,
				BookedBase:     booked,
				RevaluedBase:   reval,
				GainLossBase:   diff,
			})
		}
	}
	apRows.Close()

	// 3. Foreign-currency bank accounts
	oldRate, _ := r.GetLatestCurrencyRate(ctx, tx, curr, "CNY")
	bankRows, err := r.q(tx).QueryContext(ctx,
		`SELECT b.id, b.name, b.current_balance, COALESCE(b.gl_account_id, 0), COALESCE(a.code, ''), COALESCE(a.name, '')
		 FROM erp_bank_accounts b
		 LEFT JOIN erp_accounts a ON a.id = b.gl_account_id
		 WHERE UPPER(b.currency) = $1 AND b.enabled = TRUE AND ABS(b.current_balance) > 0.005`, curr)
	if err != nil {
		return nil, err
	}
	for bankRows.Next() {
		var id, glID int64
		var name, glCode, glName string
		var bal float64
		if err := bankRows.Scan(&id, &name, &bal, &glID, &glCode, &glName); err != nil {
			bankRows.Close()
			return nil, err
		}
		booked := finRound4(bal * oldRate)
		reval := finRound4(bal * newRate)
		diff := finRound4(reval - booked)
		if math.Abs(diff) >= 0.005 && glID > 0 {
			details = append(details, model.ERPFXRevaluationDetail{
				SourceType:     "bank_account",
				SourceID:       id,
				SourceNo:       name,
				AccountID:      glID,
				AccountCode:    glCode,
				AccountName:    glName,
				ForeignBalance: bal,
				BookedRate:     oldRate,
				NewRate:        newRate,
				BookedBase:     booked,
				RevaluedBase:   reval,
				GainLossBase:   diff,
			})
		}
	}
	bankRows.Close()
	return details, nil
}

func (r *ERPFinanceRepo) CreateFXRevaluationTx(ctx context.Context, tx *sql.Tx, rv *model.ERPFXRevaluation) (*model.ERPFXRevaluation, error) {
	raw, _ := json.Marshal(rv.Details)
	err := r.q(tx).QueryRowContext(ctx,
		`INSERT INTO erp_fx_revaluations (
			reval_no, revaluation_date, period, currency, old_rate, new_rate,
			total_gain_loss_base, details_json, journal_entry_id, status, remarks, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
		RETURNING id, created_at`,
		rv.RevalNo, rv.RevaluationDate, rv.Period, rv.Currency, rv.OldRate, rv.NewRate,
		rv.TotalGainLossBase, raw, rv.JournalEntryID, rv.Status, rv.Remarks, rv.CreatedBy,
	).Scan(&rv.ID, &rv.CreatedAt)
	return rv, err
}

// ============================================================================
// 9. Real SQL Financial Reports Queries
// ============================================================================

func (r *ERPFinanceRepo) QueryARAgingVouchers(asOfDate string, customerID, ownerID int64) ([]model.ERPAgingVoucherRow, error) {
	where := []string{
		"i.invoice_type = 'invoice'",
		"i.status IN ('unpaid','partial','overdue')",
		"i.outstanding_amount > 0.005",
		"i.invoice_date <= $1::date",
	}
	args := []any{asOfDate}
	if customerID > 0 {
		args = append(args, customerID)
		where = append(where, fmt.Sprintf("i.customer_id = $%d", len(args)))
	}
	if ownerID > 0 {
		args = append(args, ownerID)
		where = append(where, fmt.Sprintf("(i.owner_id = $%d OR i.created_by = $%d)", len(args), len(args)))
	}
	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT i.id, i.invoice_no, i.customer_id, i.customer_name,
		       i.invoice_date, i.due_date, i.currency, i.exchange_rate,
		       i.total_amount, i.outstanding_amount,
		       ROUND(i.outstanding_amount * i.exchange_rate, 4),
		       GREATEST(0, ($1::date - i.due_date))::int,
		       i.status
		FROM erp_ar_invoices i
		WHERE %s
		ORDER BY i.due_date ASC, i.id ASC`, strings.Join(where, " AND ")), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.ERPAgingVoucherRow{}
	for rows.Next() {
		var row model.ERPAgingVoucherRow
		var partyID sql.NullInt64
		var invDate, dueDate time.Time
		if err := rows.Scan(
			&row.VoucherID, &row.VoucherNo, &partyID, &row.PartyName,
			&invDate, &dueDate, &row.Currency, &row.ExchangeRate,
			&row.TotalAmount, &row.OutstandingAmount, &row.OutstandingBase,
			&row.OverdueDays, &row.Status,
		); err != nil {
			return nil, err
		}
		row.PartyID = finNullInt64Ptr(partyID)
		row.InvoiceDate = finFormatDateVal(invDate)
		row.DueDate = finFormatDateVal(dueDate)
		out = append(out, row)
	}
	return out, rows.Err()
}

func (r *ERPFinanceRepo) QueryAPAgingVouchers(asOfDate string, supplierID int64) ([]model.ERPAgingVoucherRow, error) {
	where := []string{
		"b.bill_type = 'bill'",
		"b.status IN ('unpaid','partial','overdue','on_hold')",
		"b.outstanding_amount > 0.005",
		"b.bill_date <= $1::date",
	}
	args := []any{asOfDate}
	if supplierID > 0 {
		args = append(args, supplierID)
		where = append(where, fmt.Sprintf("b.supplier_id = $%d", len(args)))
	}
	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT b.id, b.bill_no, b.supplier_id, b.supplier_name,
		       b.bill_date, b.due_date, b.currency, b.exchange_rate,
		       b.total_amount, b.outstanding_amount,
		       ROUND(b.outstanding_amount * b.exchange_rate, 4),
		       GREATEST(0, ($1::date - b.due_date))::int,
		       b.status
		FROM erp_ap_bills b
		WHERE %s
		ORDER BY b.due_date ASC, b.id ASC`, strings.Join(where, " AND ")), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.ERPAgingVoucherRow{}
	for rows.Next() {
		var row model.ERPAgingVoucherRow
		var partyID sql.NullInt64
		var billDate, dueDate time.Time
		if err := rows.Scan(
			&row.VoucherID, &row.VoucherNo, &partyID, &row.PartyName,
			&billDate, &dueDate, &row.Currency, &row.ExchangeRate,
			&row.TotalAmount, &row.OutstandingAmount, &row.OutstandingBase,
			&row.OverdueDays, &row.Status,
		); err != nil {
			return nil, err
		}
		row.PartyID = finNullInt64Ptr(partyID)
		row.InvoiceDate = finFormatDateVal(billDate)
		row.DueDate = finFormatDateVal(dueDate)
		out = append(out, row)
	}
	return out, rows.Err()
}

func (r *ERPFinanceRepo) QueryPnLAggregates(startDate, endDate string, costCenterID, projectID *int64) ([]model.ERPFinancialStatementLine, []model.ERPPnLMonthPoint, error) {
	where := []string{
		"je.status = 'posted'",
		"a.report_type = 'profit_loss'",
		"je.posting_date BETWEEN $1::date AND $2::date",
	}
	args := []any{startDate, endDate}
	if costCenterID != nil && *costCenterID > 0 {
		args = append(args, *costCenterID)
		where = append(where, fmt.Sprintf("l.cost_center_id = $%d", len(args)))
	}
	if projectID != nil && *projectID > 0 {
		args = append(args, *projectID)
		where = append(where, fmt.Sprintf("l.project_id = $%d", len(args)))
	}
	cond := strings.Join(where, " AND ")

	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT a.id, a.code, a.name, a.root_type, a.account_type,
		       CASE WHEN a.root_type = 'income'
		            THEN COALESCE(SUM(l.credit_base - l.debit_base), 0)
		            ELSE COALESCE(SUM(l.debit_base - l.credit_base), 0)
		       END AS amount
		FROM erp_journal_lines l
		JOIN erp_journal_entries je ON je.id = l.entry_id
		JOIN erp_accounts a ON a.id = l.account_id
		WHERE %s
		GROUP BY a.id, a.code, a.name, a.root_type, a.account_type
		HAVING ABS(COALESCE(SUM(l.debit_base - l.credit_base), 0)) >= 0.005
		ORDER BY a.code ASC`, cond), args...)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	lines := []model.ERPFinancialStatementLine{}
	for rows.Next() {
		var l model.ERPFinancialStatementLine
		if err := rows.Scan(&l.AccountID, &l.AccountCode, &l.AccountName, &l.RootType, &l.AccountType, &l.Amount); err != nil {
			return nil, nil, err
		}
		lines = append(lines, l)
	}
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}

	mRows, err := r.db.Query(fmt.Sprintf(`
		SELECT TO_CHAR(je.posting_date, 'YYYY-MM') AS ym,
		       COALESCE(SUM(CASE WHEN a.root_type = 'income' THEN l.credit_base - l.debit_base ELSE 0 END), 0),
		       COALESCE(SUM(CASE WHEN a.root_type = 'expense' AND (a.account_type = 'cogs' OR a.code LIKE '64%%') THEN l.debit_base - l.credit_base ELSE 0 END), 0),
		       COALESCE(SUM(CASE WHEN a.root_type = 'expense' AND NOT (a.account_type = 'cogs' OR a.code LIKE '64%%') THEN l.debit_base - l.credit_base ELSE 0 END), 0)
		FROM erp_journal_lines l
		JOIN erp_journal_entries je ON je.id = l.entry_id
		JOIN erp_accounts a ON a.id = l.account_id
		WHERE %s
		GROUP BY ym
		ORDER BY ym ASC`, cond), args...)
	if err != nil {
		return nil, nil, err
	}
	defer mRows.Close()
	series := []model.ERPPnLMonthPoint{}
	for mRows.Next() {
		var pt model.ERPPnLMonthPoint
		if err := mRows.Scan(&pt.Month, &pt.Income, &pt.COGS, &pt.Expenses); err != nil {
			return nil, nil, err
		}
		pt.NetProfit = finRound4(pt.Income - pt.COGS - pt.Expenses)
		series = append(series, pt)
	}
	return lines, series, mRows.Err()
}

func (r *ERPFinanceRepo) QueryBalanceSheetAggregates(asOfDate string) ([]model.ERPFinancialStatementLine, float64, error) {
	rows, err := r.db.Query(`
		SELECT a.id, a.code, a.name, a.root_type, a.account_type,
		       CASE WHEN a.root_type = 'asset'
		            THEN COALESCE(SUM(l.debit_base - l.credit_base), 0)
		            ELSE COALESCE(SUM(l.credit_base - l.debit_base), 0)
		       END AS amount
		FROM erp_journal_lines l
		JOIN erp_journal_entries je ON je.id = l.entry_id
		JOIN erp_accounts a ON a.id = l.account_id
		WHERE je.status = 'posted'
		  AND a.report_type = 'balance_sheet'
		  AND je.posting_date <= $1::date
		GROUP BY a.id, a.code, a.name, a.root_type, a.account_type
		HAVING ABS(COALESCE(SUM(l.debit_base - l.credit_base), 0)) >= 0.005
		ORDER BY a.code ASC`, asOfDate)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	lines := []model.ERPFinancialStatementLine{}
	for rows.Next() {
		var l model.ERPFinancialStatementLine
		if err := rows.Scan(&l.AccountID, &l.AccountCode, &l.AccountName, &l.RootType, &l.AccountType, &l.Amount); err != nil {
			return nil, 0, err
		}
		lines = append(lines, l)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, err
	}

	// Provisional unclosed P&L = SUM(credit_base - debit_base) over all P&L accounts up to asOfDate
	var provisionalPL float64
	if err := r.db.QueryRow(`
		SELECT COALESCE(SUM(l.credit_base - l.debit_base), 0)
		FROM erp_journal_lines l
		JOIN erp_journal_entries je ON je.id = l.entry_id
		JOIN erp_accounts a ON a.id = l.account_id
		WHERE je.status = 'posted'
		  AND a.report_type = 'profit_loss'
		  AND je.posting_date <= $1::date`, asOfDate,
	).Scan(&provisionalPL); err != nil {
		return nil, 0, err
	}
	return lines, provisionalPL, nil
}

func (r *ERPFinanceRepo) QueryCashFlowReport(startDate, endDate string) (*model.ERPCashFlowReport, error) {
	rep := &model.ERPCashFlowReport{
		StartDate:     startDate,
		EndDate:       endDate,
		Currency:      "CNY",
		Accounts:      []model.ERPCashFlowAccountRow{},
		MonthlySeries: []model.ERPCashFlowMonthPoint{},
	}

	// Aggregate direct cash flows from submitted payments
	if err := r.db.QueryRow(`
		SELECT
			COALESCE(SUM(CASE WHEN payment_type = 'receive' THEN base_amount ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN payment_type = 'pay' AND party_type <> 'employee' THEN base_amount ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN payment_type = 'pay' AND party_type = 'employee' THEN base_amount ELSE 0 END), 0),
			COALESCE(SUM(ROUND(fee_amount * exchange_rate, 4)), 0),
			COALESCE(SUM(CASE WHEN payment_type = 'internal_transfer' THEN base_amount ELSE 0 END), 0)
		FROM erp_payments
		WHERE status = 'submitted' AND payment_date BETWEEN $1::date AND $2::date`,
		startDate, endDate,
	).Scan(&rep.OperatingInflow, &rep.OperatingOutflow, &rep.ExpenseOutflow, &rep.BankFeeOutflow, &rep.InternalTransfer); err != nil {
		return nil, err
	}
	rep.NetOperatingFlow = finRound4(rep.OperatingInflow - rep.OperatingOutflow - rep.ExpenseOutflow - rep.BankFeeOutflow)
	rep.NetCashFlow = rep.NetOperatingFlow

	// Per-bank-account balances & period flows
	aRows, err := r.db.Query(`
		SELECT b.id, b.name, b.account_type, b.currency, b.opening_balance,
		       COALESCE((SELECT SUM(CASE WHEN p.payment_type = 'internal_transfer' THEN p.target_amount ELSE p.amount END)
		                 FROM erp_payments p
		                 WHERE p.status = 'submitted' AND p.to_bank_account_id = b.id AND p.payment_date < $1::date), 0)
		       - COALESCE((SELECT SUM(p.amount)
		                   FROM erp_payments p
		                   WHERE p.status = 'submitted' AND p.from_bank_account_id = b.id AND p.payment_date < $1::date), 0) AS pre_delta,
		       COALESCE((SELECT SUM(CASE WHEN p.payment_type = 'internal_transfer' THEN p.target_amount ELSE p.amount END)
		                 FROM erp_payments p
		                 WHERE p.status = 'submitted' AND p.to_bank_account_id = b.id AND p.payment_date BETWEEN $1::date AND $2::date), 0) AS period_in,
		       COALESCE((SELECT SUM(p.amount)
		                 FROM erp_payments p
		                 WHERE p.status = 'submitted' AND p.from_bank_account_id = b.id AND p.payment_date BETWEEN $1::date AND $2::date), 0) AS period_out
		FROM erp_bank_accounts b
		WHERE b.enabled = TRUE
		ORDER BY b.is_default DESC, b.id ASC`, startDate, endDate)
	if err != nil {
		return nil, err
	}
	defer aRows.Close()
	for aRows.Next() {
		var row model.ERPCashFlowAccountRow
		var baseOpening, preDelta float64
		if err := aRows.Scan(
			&row.BankAccountID, &row.BankAccountName, &row.AccountType, &row.Currency,
			&baseOpening, &preDelta, &row.PeriodInflow, &row.PeriodOutflow,
		); err != nil {
			return nil, err
		}
		row.OpeningBalance = finRound4(baseOpening + preDelta)
		row.NetFlow = finRound4(row.PeriodInflow - row.PeriodOutflow)
		row.ClosingBalance = finRound4(row.OpeningBalance + row.NetFlow)
		rate, _ := r.GetLatestCurrencyRate(context.Background(), nil, row.Currency, "CNY")
		rep.OpeningCashBase = finRound4(rep.OpeningCashBase + row.OpeningBalance*rate)
		rep.ClosingCashBase = finRound4(rep.ClosingCashBase + row.ClosingBalance*rate)
		rep.Accounts = append(rep.Accounts, row)
	}
	if err := aRows.Err(); err != nil {
		return nil, err
	}

	mRows, err := r.db.Query(`
		SELECT TO_CHAR(payment_date, 'YYYY-MM') AS ym,
		       COALESCE(SUM(CASE WHEN payment_type = 'receive' THEN base_amount ELSE 0 END), 0),
		       COALESCE(SUM(CASE WHEN payment_type = 'pay' THEN base_amount ELSE 0 END), 0)
		FROM erp_payments
		WHERE status = 'submitted' AND payment_date BETWEEN $1::date AND $2::date
		GROUP BY ym
		ORDER BY ym ASC`, startDate, endDate)
	if err != nil {
		return nil, err
	}
	defer mRows.Close()
	for mRows.Next() {
		var pt model.ERPCashFlowMonthPoint
		if err := mRows.Scan(&pt.Month, &pt.Inflow, &pt.Outflow); err != nil {
			return nil, err
		}
		pt.NetFlow = finRound4(pt.Inflow - pt.Outflow)
		rep.MonthlySeries = append(rep.MonthlySeries, pt)
	}
	return rep, mRows.Err()
}

func (r *ERPFinanceRepo) QueryTrialBalanceRows(startDate, endDate string) ([]model.ERPTrialBalanceRow, error) {
	rows, err := r.db.Query(`
		SELECT a.id, a.code, a.name, a.root_type,
		       COALESCE(SUM(CASE WHEN je.posting_date < $1::date THEN l.debit_base ELSE 0 END), 0) AS open_dr,
		       COALESCE(SUM(CASE WHEN je.posting_date < $1::date THEN l.credit_base ELSE 0 END), 0) AS open_cr,
		       COALESCE(SUM(CASE WHEN je.posting_date BETWEEN $1::date AND $2::date THEN l.debit_base ELSE 0 END), 0) AS per_dr,
		       COALESCE(SUM(CASE WHEN je.posting_date BETWEEN $1::date AND $2::date THEN l.credit_base ELSE 0 END), 0) AS per_cr
		FROM erp_accounts a
		LEFT JOIN erp_journal_lines l ON l.account_id = a.id
		LEFT JOIN erp_journal_entries je ON je.id = l.entry_id AND je.status = 'posted' AND je.posting_date <= $2::date
		WHERE a.is_group = FALSE AND a.enabled = TRUE
		GROUP BY a.id, a.code, a.name, a.root_type
		HAVING COALESCE(SUM(l.debit_base), 0) > 0 OR COALESCE(SUM(l.credit_base), 0) > 0
		ORDER BY a.code ASC`, startDate, endDate)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.ERPTrialBalanceRow{}
	for rows.Next() {
		var row model.ERPTrialBalanceRow
		var openDr, openCr float64
		if err := rows.Scan(
			&row.AccountID, &row.AccountCode, &row.AccountName, &row.RootType,
			&openDr, &openCr, &row.PeriodDebit, &row.PeriodCredit,
		); err != nil {
			return nil, err
		}
		openNet := finRound4(openDr - openCr)
		if openNet >= 0 {
			row.OpeningDebit = openNet
		} else {
			row.OpeningCredit = -openNet
		}
		closeNet := finRound4(openNet + row.PeriodDebit - row.PeriodCredit)
		if closeNet >= 0 {
			row.ClosingDebit = closeNet
		} else {
			row.ClosingCredit = -closeNet
		}
		out = append(out, row)
	}
	return out, rows.Err()
}

type FinanceSummaryRawStats struct {
	AROutstandingBase       float64
	AROverdueBase           float64
	AROverdueCount          int
	APOutstandingBase       float64
	APOverdueBase           float64
	APOverdueCount          int
	CashBalanceBase         float64
	PeriodIncomeBase        float64
	PeriodExpenseBase       float64
	RealizedFXGainLossBase  float64
	PendingExpenseCount     int
	PendingExpenseAmount    float64
	UnreconciledBankTxCount int
}

func (r *ERPFinanceRepo) QueryFinanceSummaryStats(startDate, endDate string, ownerID int64) (*FinanceSummaryRawStats, error) {
	stats := &FinanceSummaryRawStats{}

	arCond := "invoice_type = 'invoice' AND status IN ('unpaid','partial','overdue') AND outstanding_amount > 0.005"
	arArgs := []any{}
	if ownerID > 0 {
		arArgs = append(arArgs, ownerID)
		arCond += " AND (owner_id = $1 OR created_by = $1)"
	}
	_ = r.db.QueryRow(fmt.Sprintf(`
		SELECT COALESCE(SUM(ROUND(outstanding_amount * exchange_rate, 4)), 0),
		       COALESCE(SUM(CASE WHEN due_date < CURRENT_DATE THEN ROUND(outstanding_amount * exchange_rate, 4) ELSE 0 END), 0),
		       COALESCE(COUNT(*) FILTER (WHERE due_date < CURRENT_DATE), 0)
		FROM erp_ar_invoices WHERE %s`, arCond), arArgs...,
	).Scan(&stats.AROutstandingBase, &stats.AROverdueBase, &stats.AROverdueCount)

	_ = r.db.QueryRow(`
		SELECT COALESCE(SUM(ROUND(outstanding_amount * exchange_rate, 4)), 0),
		       COALESCE(SUM(CASE WHEN due_date < CURRENT_DATE THEN ROUND(outstanding_amount * exchange_rate, 4) ELSE 0 END), 0),
		       COALESCE(COUNT(*) FILTER (WHERE due_date < CURRENT_DATE), 0)
		FROM erp_ap_bills
		WHERE bill_type = 'bill' AND status IN ('unpaid','partial','overdue','on_hold') AND outstanding_amount > 0.005`,
	).Scan(&stats.APOutstandingBase, &stats.APOverdueBase, &stats.APOverdueCount)

	// Cash balances converted to CNY
	bankRows, err := r.db.Query(`SELECT currency, current_balance FROM erp_bank_accounts WHERE enabled = TRUE`)
	if err == nil {
		for bankRows.Next() {
			var curr string
			var bal float64
			if bankRows.Scan(&curr, &bal) == nil {
				rate, _ := r.GetLatestCurrencyRate(context.Background(), nil, curr, "CNY")
				stats.CashBalanceBase = finRound4(stats.CashBalanceBase + bal*rate)
			}
		}
		bankRows.Close()
	}

	_ = r.db.QueryRow(`
		SELECT COALESCE(SUM(CASE WHEN a.root_type = 'income' THEN l.credit_base - l.debit_base ELSE 0 END), 0),
		       COALESCE(SUM(CASE WHEN a.root_type = 'expense' THEN l.debit_base - l.credit_base ELSE 0 END), 0)
		FROM erp_journal_lines l
		JOIN erp_journal_entries je ON je.id = l.entry_id
		JOIN erp_accounts a ON a.id = l.account_id
		WHERE je.status = 'posted' AND je.posting_date BETWEEN $1::date AND $2::date`,
		startDate, endDate,
	).Scan(&stats.PeriodIncomeBase, &stats.PeriodExpenseBase)

	_ = r.db.QueryRow(`
		SELECT COALESCE(SUM(fx_gain_loss_base), 0)
		FROM erp_payments
		WHERE status = 'submitted' AND payment_date BETWEEN $1::date AND $2::date`,
		startDate, endDate,
	).Scan(&stats.RealizedFXGainLossBase)

	_ = r.db.QueryRow(`
		SELECT COUNT(*), COALESCE(SUM(base_total_amount), 0)
		FROM erp_expense_claims WHERE status IN ('pending_approval','approved')`,
	).Scan(&stats.PendingExpenseCount, &stats.PendingExpenseAmount)

	_ = r.db.QueryRow(`SELECT COUNT(*) FROM erp_bank_transactions WHERE status = 'unreconciled'`).Scan(&stats.UnreconciledBankTxCount)

	return stats, nil
}

// ============================================================================
// 10. Global Awesomebar Search Provider Query
// ============================================================================

func (r *ERPFinanceRepo) SearchFinanceEntities(ctx context.Context, query string, limit int, canAR, onlyOwnAR, canAP, canGL bool, userID int64) ([]model.ERPSearchGroup, error) {
	q := "%" + strings.TrimSpace(query) + "%"
	if limit <= 0 || limit > 15 {
		limit = 6
	}
	groups := []model.ERPSearchGroup{}

	if canAR {
		arSQL := `SELECT id, invoice_no, customer_name, currency, total_amount, status FROM erp_ar_invoices WHERE (invoice_no ILIKE $1 OR customer_name ILIKE $1)`
		args := []any{q}
		if onlyOwnAR {
			args = append(args, userID)
			arSQL += fmt.Sprintf(" AND (owner_id = $%d OR created_by = $%d)", len(args), len(args))
		}
		args = append(args, limit)
		arSQL += fmt.Sprintf(" ORDER BY id DESC LIMIT $%d", len(args))
		if rows, err := r.db.QueryContext(ctx, arSQL, args...); err == nil {
			items := []model.ERPSearchItem{}
			for rows.Next() {
				var id int64
				var no, cust, curr, status string
				var amt float64
				if rows.Scan(&id, &no, &cust, &curr, &amt, &status) == nil {
					items = append(items, model.ERPSearchItem{
						ID:        fmt.Sprintf("ar-%d", id),
						Doctype:   "ar_invoice",
						Title:     fmt.Sprintf("%s · %s", no, cust),
						Subtitle:  fmt.Sprintf("%s %.2f", curr, amt),
						Badge:     status,
						ModuleKey: model.ERPModuleFinance,
						Href:      fmt.Sprintf("/erp/finance?tab=ar&id=%d", id),
					})
				}
			}
			rows.Close()
			if len(items) > 0 {
				groups = append(groups, model.ERPSearchGroup{
					Category: "ar_invoice", Label: "应收发票", ModuleKey: model.ERPModuleFinance, Items: items,
				})
			}
		}
	}

	if canAP {
		if rows, err := r.db.QueryContext(ctx,
			`SELECT id, bill_no, supplier_name, currency, total_amount, status
			 FROM erp_ap_bills
			 WHERE bill_no ILIKE $1 OR supplier_name ILIKE $1 OR supplier_invoice_no ILIKE $1
			 ORDER BY id DESC LIMIT $2`, q, limit); err == nil {
			items := []model.ERPSearchItem{}
			for rows.Next() {
				var id int64
				var no, sup, curr, status string
				var amt float64
				if rows.Scan(&id, &no, &sup, &curr, &amt, &status) == nil {
					items = append(items, model.ERPSearchItem{
						ID:        fmt.Sprintf("ap-%d", id),
						Doctype:   "ap_bill",
						Title:     fmt.Sprintf("%s · %s", no, sup),
						Subtitle:  fmt.Sprintf("%s %.2f", curr, amt),
						Badge:     status,
						ModuleKey: model.ERPModuleFinance,
						Href:      fmt.Sprintf("/erp/finance?tab=ap&id=%d", id),
					})
				}
			}
			rows.Close()
			if len(items) > 0 {
				groups = append(groups, model.ERPSearchGroup{
					Category: "ap_bill", Label: "应付账单", ModuleKey: model.ERPModuleFinance, Items: items,
				})
			}
		}
	}

	if canGL {
		if rows, err := r.db.QueryContext(ctx,
			`SELECT id, voucher_no, remarks, total_debit, status
			 FROM erp_journal_entries
			 WHERE voucher_no ILIKE $1 OR remarks ILIKE $1 OR source_no ILIKE $1
			 ORDER BY id DESC LIMIT $2`, q, limit); err == nil {
			items := []model.ERPSearchItem{}
			for rows.Next() {
				var id int64
				var no, remarks, status string
				var amt float64
				if rows.Scan(&id, &no, &remarks, &amt, &status) == nil {
					items = append(items, model.ERPSearchItem{
						ID:        fmt.Sprintf("jv-%d", id),
						Doctype:   "journal_entry",
						Title:     fmt.Sprintf("%s · %s", no, remarks),
						Subtitle:  fmt.Sprintf("CNY %.2f", amt),
						Badge:     status,
						ModuleKey: model.ERPModuleFinance,
						Href:      fmt.Sprintf("/erp/finance?tab=gl&id=%d", id),
					})
				}
			}
			rows.Close()
			if len(items) > 0 {
				groups = append(groups, model.ERPSearchGroup{
					Category: "journal_entry", Label: "记账凭证", ModuleKey: model.ERPModuleFinance, Items: items,
				})
			}
		}
	}

	// Expense claims (own or all for finance/admin)
	expSQL := `SELECT id, claim_no, title, currency, total_amount, status FROM erp_expense_claims WHERE (claim_no ILIKE $1 OR title ILIKE $1)`
	expArgs := []any{q}
	if !canGL {
		expArgs = append(expArgs, userID)
		expSQL += fmt.Sprintf(" AND applicant_id = $%d", len(expArgs))
	}
	expArgs = append(expArgs, limit)
	expSQL += fmt.Sprintf(" ORDER BY id DESC LIMIT $%d", len(expArgs))
	if rows, err := r.db.QueryContext(ctx, expSQL, expArgs...); err == nil {
		items := []model.ERPSearchItem{}
		for rows.Next() {
			var id int64
			var no, title, curr, status string
			var amt float64
			if rows.Scan(&id, &no, &title, &curr, &amt, &status) == nil {
				items = append(items, model.ERPSearchItem{
					ID:        fmt.Sprintf("exp-%d", id),
					Doctype:   "expense_claim",
					Title:     fmt.Sprintf("%s · %s", no, title),
					Subtitle:  fmt.Sprintf("%s %.2f", curr, amt),
					Badge:     status,
					ModuleKey: model.ERPModuleFinance,
					Href:      fmt.Sprintf("/erp/finance?tab=expenses&id=%d", id),
				})
			}
		}
		rows.Close()
		if len(items) > 0 {
			groups = append(groups, model.ERPSearchGroup{
				Category: "expense_claim", Label: "费用报销单", ModuleKey: model.ERPModuleFinance, Items: items,
			})
		}
	}

	return groups, nil
}

func finNormalizePageSize(page, size int) (int, int) {
	if page <= 0 {
		page = 1
	}
	if size <= 0 || size > 200 {
		size = 50
	}
	return page, size
}

func finRound4(v float64) float64 {
	return math.Round(v*10000) / 10000
}
