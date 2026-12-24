package repo

import (
	"database/sql"
	"fmt"
	"strings"

	"yaerp/internal/model"
)

// ListCustomerCreditBalances returns non-zero per-currency credit balances for
// the given customers (positive = customer has store credit available to deduct
// on future orders).
func (r *TradeRepo) ListCustomerCreditBalances(customerIDs []int64) (map[int64][]model.TradeCustomerCreditBalance, error) {
	result := make(map[int64][]model.TradeCustomerCreditBalance)
	if len(customerIDs) == 0 {
		return result, nil
	}
	placeholders := make([]string, len(customerIDs))
	args := make([]any, len(customerIDs))
	for i, id := range customerIDs {
		placeholders[i] = fmt.Sprintf("$%d", i+1)
		args[i] = id
	}
	rows, err := r.db.Query(
		`SELECT customer_id, UPPER(COALESCE(NULLIF(TRIM(currency),''), 'USD')) AS cur, COALESCE(SUM(amount), 0)
		 FROM trade_customer_credit_entries
		 WHERE customer_id IN (`+strings.Join(placeholders, ",")+`)
		 GROUP BY customer_id, cur
		 HAVING ABS(COALESCE(SUM(amount), 0)) >= 0.005
		 ORDER BY customer_id, cur`,
		args...,
	)
	if err != nil {
		return nil, fmt.Errorf("list customer credit balances: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var cid int64
		var b model.TradeCustomerCreditBalance
		if err := rows.Scan(&cid, &b.Currency, &b.Balance); err != nil {
			return nil, fmt.Errorf("scan customer credit balance: %w", err)
		}
		result[cid] = append(result[cid], b)
	}
	return result, rows.Err()
}

func (r *TradeRepo) ListCustomerCreditEntries(customerID int64, limit int) ([]model.TradeCustomerCreditEntry, error) {
	if limit <= 0 || limit > 300 {
		limit = 100
	}
	rows, err := r.db.Query(
		`SELECT e.id, e.customer_id, e.order_id, COALESCE(o.order_no, ''), e.order_item_id,
		        COALESCE(NULLIF(TRIM(i.sku), ''), COALESCE(i.product_name, '')),
		        e.entry_type, UPPER(COALESCE(NULLIF(TRIM(e.currency),''), 'USD')), e.amount, e.note,
		        e.created_by, COALESCE(u.username, ''), e.created_at
		 FROM trade_customer_credit_entries e
		 LEFT JOIN trade_orders o ON o.id = e.order_id
		 LEFT JOIN trade_order_items i ON i.id = e.order_item_id
		 LEFT JOIN users u ON u.id = e.created_by
		 WHERE e.customer_id = $1
		 ORDER BY e.created_at DESC, e.id DESC
		 LIMIT $2`,
		customerID, limit,
	)
	if err != nil {
		return nil, fmt.Errorf("list customer credit entries: %w", err)
	}
	defer rows.Close()
	entries := make([]model.TradeCustomerCreditEntry, 0)
	for rows.Next() {
		var e model.TradeCustomerCreditEntry
		var orderID, itemID sql.NullInt64
		if err := rows.Scan(
			&e.ID, &e.CustomerID, &orderID, &e.OrderNo, &itemID, &e.SKU,
			&e.EntryType, &e.Currency, &e.Amount, &e.Note,
			&e.CreatedBy, &e.CreatedByName, &e.CreatedAt,
		); err != nil {
			return nil, fmt.Errorf("scan customer credit entry: %w", err)
		}
		if orderID.Valid {
			v := orderID.Int64
			e.OrderID = &v
		}
		if itemID.Valid {
			v := itemID.Int64
			e.OrderItemID = &v
		}
		entries = append(entries, e)
	}
	return entries, rows.Err()
}

func (r *TradeRepo) CreateCustomerCreditEntry(entry *model.TradeCustomerCreditEntry) error {
	if entry == nil || entry.CustomerID <= 0 {
		return fmt.Errorf("invalid customer credit entry")
	}
	currency := strings.ToUpper(strings.TrimSpace(entry.Currency))
	if currency == "" {
		currency = "USD"
	}
	entry.Currency = currency
	return r.db.QueryRow(
		`INSERT INTO trade_customer_credit_entries
		 (customer_id, order_id, order_item_id, entry_type, currency, amount, note, created_by, created_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
		 RETURNING id, created_at`,
		entry.CustomerID, entry.OrderID, entry.OrderItemID, entry.EntryType,
		currency, entry.Amount, strings.TrimSpace(entry.Note), entry.CreatedBy,
	).Scan(&entry.ID, &entry.CreatedAt)
}

// SyncOrderItemShortageCredit replaces any previous shortage_credit entry for
// (orderID, itemID) with a fresh entry when amount > 0, or removes it when 0.
// This keeps repeated edits of an item's shortage settlement 100% idempotent.
func (r *TradeRepo) SyncOrderItemShortageCredit(customerID, orderID, itemID int64, currency string, amount float64, note string, actorID int64) error {
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(
		`DELETE FROM trade_customer_credit_entries
		 WHERE order_id = $1 AND order_item_id = $2 AND entry_type = $3`,
		orderID, itemID, model.TradeCreditEntryShortage,
	); err != nil {
		return fmt.Errorf("clear prior item shortage credit: %w", err)
	}
	if amount > 0.0001 {
		cur := strings.ToUpper(strings.TrimSpace(currency))
		if cur == "" {
			cur = "USD"
		}
		if _, err := tx.Exec(
			`INSERT INTO trade_customer_credit_entries
			 (customer_id, order_id, order_item_id, entry_type, currency, amount, note, created_by, created_at)
			 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())`,
			customerID, orderID, itemID, model.TradeCreditEntryShortage,
			cur, amount, strings.TrimSpace(note), actorID,
		); err != nil {
			return fmt.Errorf("insert item shortage credit: %w", err)
		}
	}
	return tx.Commit()
}

// SyncOrderAppliedCredit atomically updates trade_orders.credit_applied_amount
// and maintains a single negative order_apply ledger row for this order so
// changing or clearing the credit offset never double-deducts customer balance.
func (r *TradeRepo) SyncOrderAppliedCredit(customerID, orderID int64, currency string, appliedAmount float64, note string, actorID int64) error {
	if appliedAmount < 0 {
		appliedAmount = 0
	}
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(
		`UPDATE trade_orders SET credit_applied_amount = $2, updated_at = NOW()
		 WHERE id = $1 AND deleted_at IS NULL`,
		orderID, appliedAmount,
	); err != nil {
		return fmt.Errorf("update order credit_applied_amount: %w", err)
	}
	if _, err := tx.Exec(
		`DELETE FROM trade_customer_credit_entries
		 WHERE order_id = $1 AND entry_type = $2`,
		orderID, model.TradeCreditEntryOrderApply,
	); err != nil {
		return fmt.Errorf("clear prior order applied credit: %w", err)
	}
	if appliedAmount > 0.0001 {
		cur := strings.ToUpper(strings.TrimSpace(currency))
		if cur == "" {
			cur = "USD"
		}
		if _, err := tx.Exec(
			`INSERT INTO trade_customer_credit_entries
			 (customer_id, order_id, order_item_id, entry_type, currency, amount, note, created_by, created_at)
			 VALUES ($1, $2, NULL, $3, $4, $5, $6, $7, NOW())`,
			customerID, orderID, model.TradeCreditEntryOrderApply,
			cur, -appliedAmount, strings.TrimSpace(note), actorID,
		); err != nil {
			return fmt.Errorf("insert order applied credit: %w", err)
		}
	}
	return tx.Commit()
}

// UpdateOrderItemShortage saves shortage cancellation fields for one order line.
func (r *TradeRepo) UpdateOrderItemShortage(orderID, itemID int64, cancelledQty float64, settlement string, freightRefund float64, reason string) error {
	result, err := r.db.Exec(
		`UPDATE trade_order_items
		 SET cancelled_quantity = $3,
		     cancel_settlement = $4,
		     cancel_freight_refund = $5,
		     cancel_reason = $6,
		     updated_at = NOW()
		 WHERE order_id = $1 AND id = $2`,
		orderID, itemID, cancelledQty, strings.TrimSpace(settlement), freightRefund, strings.TrimSpace(reason),
	)
	if err != nil {
		return fmt.Errorf("update trade order item shortage: %w", err)
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// UpsertOrderActualFreight writes the order's actual domestic/forwarder freight
// cost directly from the unified pricing, forwarder, or profit-supplement modal.
// confirmed=true records that the user explicitly confirmed the entered freight
// (including 0 for freight-free / collect deliveries).
func (r *TradeRepo) UpsertOrderActualFreight(orderID int64, currency string, amount, toCNYRate float64, notes string, confirmed bool) error {
	cur := strings.ToUpper(strings.TrimSpace(currency))
	if cur == "" {
		cur = "CNY"
	}
	if cur == "CNY" {
		toCNYRate = 1
	} else if toCNYRate <= 0 {
		toCNYRate = 1
	}
	if amount < 0 {
		amount = 0
	}
	isConfirmed := confirmed || amount > 0
	_, err := r.db.Exec(
		`INSERT INTO trade_order_shipments(
			order_id, booking_no, carrier, vessel_flight, bl_no, shipping_status,
			actual_freight_currency, actual_freight_amount, actual_freight_to_cny_rate, actual_freight_notes, actual_freight_confirmed, notes, updated_at
		 ) VALUES ($1, '', '', '', '', '未发货', $2, $3, $4, $5, $6, '', NOW())
		 ON CONFLICT(order_id) DO UPDATE SET
			actual_freight_currency = EXCLUDED.actual_freight_currency,
			actual_freight_amount = EXCLUDED.actual_freight_amount,
			actual_freight_to_cny_rate = EXCLUDED.actual_freight_to_cny_rate,
			actual_freight_notes = CASE WHEN EXCLUDED.actual_freight_notes <> '' THEN EXCLUDED.actual_freight_notes ELSE trade_order_shipments.actual_freight_notes END,
			actual_freight_confirmed = EXCLUDED.actual_freight_confirmed,
			updated_at = NOW()`,
		orderID, cur, amount, toCNYRate, strings.TrimSpace(notes), isConfirmed,
	)
	return err
}
