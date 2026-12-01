package repo

import (
	"database/sql"

	"github.com/lib/pq"

	"yaerp/internal/model"
)

const tradeOrdoroAccountColumns = `user_id, api_key, api_secret_encrypted, company_name, enabled, last_import_at, updated_at`

func scanTradeOrdoroAccount(row interface{ Scan(...any) error }) (*model.TradeOrdoroAccount, error) {
	account := &model.TradeOrdoroAccount{}
	var lastImport sql.NullTime
	if err := row.Scan(
		&account.UserID, &account.APIKey, &account.SecretEncrypted, &account.CompanyName,
		&account.Enabled, &lastImport, &account.UpdatedAt,
	); err != nil {
		return nil, err
	}
	if lastImport.Valid {
		account.LastImportAt = &lastImport.Time
	}
	return account, nil
}

// GetOrdoroAccount returns sql.ErrNoRows when the user has no account.
func (r *TradeRepo) GetOrdoroAccount(userID int64) (*model.TradeOrdoroAccount, error) {
	return scanTradeOrdoroAccount(r.db.QueryRow(
		`SELECT `+tradeOrdoroAccountColumns+` FROM trade_ordoro_accounts WHERE user_id = $1`, userID,
	))
}

func (r *TradeRepo) ListOrdoroAccounts() ([]model.TradeOrdoroAccount, error) {
	rows, err := r.db.Query(`SELECT ` + tradeOrdoroAccountColumns + ` FROM trade_ordoro_accounts ORDER BY user_id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	accounts := make([]model.TradeOrdoroAccount, 0)
	for rows.Next() {
		account, err := scanTradeOrdoroAccount(rows)
		if err != nil {
			return nil, err
		}
		accounts = append(accounts, *account)
	}
	return accounts, rows.Err()
}

func (r *TradeRepo) SaveOrdoroAccount(account *model.TradeOrdoroAccount, actorID int64) error {
	_, err := r.db.Exec(
		`INSERT INTO trade_ordoro_accounts(user_id, api_key, api_secret_encrypted, company_name, enabled, updated_by, created_at, updated_at)
		 VALUES($1, $2, $3, $4, $5, $6, NOW(), NOW())
		 ON CONFLICT(user_id) DO UPDATE SET api_key = EXCLUDED.api_key,
		   api_secret_encrypted = EXCLUDED.api_secret_encrypted, company_name = EXCLUDED.company_name,
		   enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
		account.UserID, account.APIKey, account.SecretEncrypted, account.CompanyName, account.Enabled, actorID,
	)
	return err
}

func (r *TradeRepo) DeleteOrdoroAccount(userID int64) error {
	_, err := r.db.Exec(`DELETE FROM trade_ordoro_accounts WHERE user_id = $1`, userID)
	return err
}

func (r *TradeRepo) TouchOrdoroImport(userID int64) error {
	_, err := r.db.Exec(`UPDATE trade_ordoro_accounts SET last_import_at = NOW() WHERE user_id = $1`, userID)
	return err
}

// ImportedOrders maps the given import keys to the orders holding them.
func (r *TradeRepo) ImportedOrders(keys []string) (map[string]model.TradeImportedOrder, error) {
	found := make(map[string]model.TradeImportedOrder)
	if len(keys) == 0 {
		return found, nil
	}
	rows, err := r.db.Query(
		`SELECT import_key, id, order_no, stage, deal_date IS NOT NULL FROM trade_orders
		 WHERE deleted_at IS NULL AND import_key = ANY($1)`, pq.Array(keys),
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var key string
		var order model.TradeImportedOrder
		if err := rows.Scan(&key, &order.ID, &order.OrderNo, &order.Stage, &order.Dealt); err != nil {
			return nil, err
		}
		found[key] = order
	}
	return found, rows.Err()
}
