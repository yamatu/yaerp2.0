package repo

import (
	"database/sql"
	"strings"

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

func (r *TradeRepo) ListEnabledOrdoroAccountUserIDs() ([]int64, error) {
	rows, err := r.db.Query(`SELECT user_id FROM trade_ordoro_accounts WHERE enabled = TRUE ORDER BY user_id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := make([]int64, 0)
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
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

func (r *TradeRepo) LinkOrderOrdoro(orderID int64, ordoroOrderNumber string, accountUserID *int64) error {
	_, err := r.db.Exec(
		`UPDATE trade_orders
		 SET ordoro_order_number = $2,
		     ordoro_account_user_id = COALESCE($3, ordoro_account_user_id),
		     updated_at = NOW()
		 WHERE id = $1 AND deleted_at IS NULL`,
		orderID, strings.TrimSpace(ordoroOrderNumber), accountUserID,
	)
	return err
}

// ImportedOrders maps the given import keys to the active orders holding them.
func (r *TradeRepo) ImportedOrders(keys []string) (map[string]model.TradeImportedOrder, error) {
	found := make(map[string]model.TradeImportedOrder)
	if len(keys) == 0 {
		return found, nil
	}
	rows, err := r.db.Query(
		`SELECT import_key, id, order_no, stage, deal_date IS NOT NULL, ordoro_order_number
		 FROM trade_orders
		 WHERE deleted_at IS NULL AND import_key = ANY($1)`, pq.Array(keys),
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var key string
		var order model.TradeImportedOrder
		if err := rows.Scan(&key, &order.ID, &order.OrderNo, &order.Stage, &order.Dealt, &order.OrdoroOrderNumber); err != nil {
			return nil, err
		}
		found[key] = order
	}
	return found, rows.Err()
}

// ImportedOrdersIncludingTrash finds active or soft-deleted orders matching import_key or ordoro_order_number.
func (r *TradeRepo) ImportedOrdersIncludingTrash(keys []string, ordoroNumbers []string) (map[string]model.TradeImportedOrder, map[string]model.TradeImportedOrder, error) {
	byKey := make(map[string]model.TradeImportedOrder)
	byOrdoro := make(map[string]model.TradeImportedOrder)
	if len(keys) == 0 && len(ordoroNumbers) == 0 {
		return byKey, byOrdoro, nil
	}
	rows, err := r.db.Query(
		`SELECT o.import_key, o.ordoro_order_number, o.id, o.owner_id, o.order_no, o.stage,
		        o.deal_date IS NOT NULL, o.deleted_at IS NOT NULL,
		        COALESCE(o.pricing_mode, 'itemized'), COALESCE(o.ordoro_gross_amount, 0),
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
		 WHERE (o.import_key <> '' AND o.import_key = ANY($1))
		    OR (o.ordoro_order_number <> '' AND o.ordoro_order_number = ANY($2))
		 ORDER BY (o.deleted_at IS NULL) DESC, o.id DESC`,
		pq.Array(keys), pq.Array(ordoroNumbers),
	)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var key, ordoroNo string
		var order model.TradeImportedOrder
		if err := rows.Scan(
			&key, &ordoroNo, &order.ID, &order.OwnerID, &order.OrderNo, &order.Stage,
			&order.Dealt, &order.Deleted, &order.PricingMode, &order.OrdoroGrossAmount,
			&order.ShippingStatus, &order.ParcelCount, pq.Array(&order.TrackingNumbers),
		); err != nil {
			return nil, nil, err
		}
		order.OrdoroOrderNumber = ordoroNo
		if key != "" {
			if _, exists := byKey[key]; !exists {
				byKey[key] = order
			}
		}
		if ordoroNo != "" {
			if _, exists := byOrdoro[ordoroNo]; !exists {
				byOrdoro[ordoroNo] = order
			}
		}
	}
	return byKey, byOrdoro, rows.Err()
}

// FindOrdersByTrackingNumbers maps normalized uppercase tracking numbers to active orders.
func (r *TradeRepo) FindOrdersByTrackingNumbers(trackings []string) (map[string]model.TradeImportedOrder, error) {
	found := make(map[string]model.TradeImportedOrder)
	clean := make([]string, 0, len(trackings))
	seen := map[string]bool{}
	for _, t := range trackings {
		norm := strings.ToUpper(strings.TrimSpace(t))
		if norm == "" || seen[norm] {
			continue
		}
		seen[norm] = true
		clean = append(clean, norm)
	}
	if len(clean) == 0 {
		return found, nil
	}

	rows, err := r.db.Query(
		`SELECT UPPER(TRIM(p.tracking_no)), o.id, o.owner_id, o.order_no, o.stage, o.deal_date IS NOT NULL, o.ordoro_order_number,
		        COALESCE(o.pricing_mode, 'itemized'), COALESCE(o.ordoro_gross_amount, 0)
		 FROM trade_order_parcels p
		 JOIN trade_orders o ON o.id = p.order_id
		 WHERE o.deleted_at IS NULL
		   AND TRIM(p.tracking_no) <> ''
		   AND UPPER(TRIM(p.tracking_no)) = ANY($1)
		 UNION ALL
		 SELECT UPPER(TRIM(s.booking_no)), o.id, o.owner_id, o.order_no, o.stage, o.deal_date IS NOT NULL, o.ordoro_order_number,
		        COALESCE(o.pricing_mode, 'itemized'), COALESCE(o.ordoro_gross_amount, 0)
		 FROM trade_order_shipments s
		 JOIN trade_orders o ON o.id = s.order_id
		 WHERE o.deleted_at IS NULL
		   AND TRIM(s.booking_no) <> ''
		   AND UPPER(TRIM(s.booking_no)) = ANY($1)`,
		pq.Array(clean),
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var token string
		var order model.TradeImportedOrder
		if err := rows.Scan(&token, &order.ID, &order.OwnerID, &order.OrderNo, &order.Stage, &order.Dealt, &order.OrdoroOrderNumber, &order.PricingMode, &order.OrdoroGrossAmount); err != nil {
			return nil, err
		}
		order.MatchedToken = token
		if _, exists := found[token]; !exists {
			found[token] = order
		}
	}
	return found, rows.Err()
}

// FindOrdersByRefTokens finds active orders whose title, notes, or order_no mention any of the given order/cart reference tokens.
func (r *TradeRepo) FindOrdersByRefTokens(tokens []string) (map[string]model.TradeImportedOrder, error) {
	found := make(map[string]model.TradeImportedOrder)
	clean := make([]string, 0, len(tokens))
	seen := map[string]bool{}
	for _, token := range tokens {
		trimmed := strings.TrimSpace(token)
		if len(trimmed) < 5 || seen[trimmed] {
			continue
		}
		seen[trimmed] = true
		clean = append(clean, trimmed)
	}
	if len(clean) == 0 {
		return found, nil
	}
	rows, err := r.db.Query(
		`SELECT tok, o.id, o.owner_id, o.order_no, o.stage, o.deal_date IS NOT NULL, o.ordoro_order_number,
		        COALESCE(o.pricing_mode, 'itemized'), COALESCE(o.ordoro_gross_amount, 0)
		 FROM unnest($1::text[]) AS tok
		 JOIN trade_orders o ON o.deleted_at IS NULL
		   AND (
		     POSITION(tok IN o.title) > 0
		     OR POSITION(tok IN o.notes) > 0
		     OR POSITION(tok IN o.order_no) > 0
		   )
		 ORDER BY o.id DESC`,
		pq.Array(clean),
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var token string
		var order model.TradeImportedOrder
		if err := rows.Scan(&token, &order.ID, &order.OwnerID, &order.OrderNo, &order.Stage, &order.Dealt, &order.OrdoroOrderNumber, &order.PricingMode, &order.OrdoroGrossAmount); err != nil {
			return nil, err
		}
		order.MatchedToken = token
		if _, exists := found[token]; !exists {
			found[token] = order
		}
	}
	return found, rows.Err()
}

// ClearTrashedImportKey releases an import_key / ordoro_order_number held by a
// soft-deleted order in the recycle bin (scoped by owner unless canViewAll).
func (r *TradeRepo) ClearTrashedImportKey(orderID, userID int64, canViewAll bool) error {
	result, err := r.db.Exec(
		`UPDATE trade_orders
		 SET import_key = '', ordoro_order_number = '', updated_at = NOW()
		 WHERE id = $1 AND deleted_at IS NOT NULL AND ($2 OR owner_id = $3)`,
		orderID, canViewAll, userID,
	)
	if err != nil {
		return err
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// AttachOrdoroImportIdentity binds an existing active order to its Ordoro order
// number and import key (when not already claimed by another active order).
func (r *TradeRepo) AttachOrdoroImportIdentity(orderID int64, importKey, ordoroOrderNumber string, accountUserID int64) error {
	key := strings.TrimSpace(importKey)
	ordoroNo := strings.TrimSpace(ordoroOrderNumber)
	if key != "" {
		// Release any soft-deleted duplicate holding this key first so re-link succeeds.
		_, _ = r.db.Exec(`UPDATE trade_orders SET import_key = '' WHERE import_key = $1 AND deleted_at IS NOT NULL`, key)
	}
	var uid any
	if accountUserID > 0 {
		uid = accountUserID
	}
	_, err := r.db.Exec(
		`UPDATE trade_orders
		 SET ordoro_order_number = CASE WHEN $2::text <> '' THEN $2::text ELSE ordoro_order_number END,
		     ordoro_account_user_id = COALESCE(ordoro_account_user_id, $3),
		     source = CASE WHEN source = '' OR source = 'manual' OR source = 'excel_import' THEN 'ordoro' ELSE source END,
		     import_key = CASE
		       WHEN $4::text <> '' AND NOT EXISTS (
		         SELECT 1 FROM trade_orders other WHERE other.import_key = $4::text AND other.id <> $1
		       ) THEN $4::text
		       ELSE import_key
		     END,
		     updated_at = NOW()
		 WHERE id = $1 AND deleted_at IS NULL`,
		orderID, ordoroNo, uid, key,
	)
	return err
}
