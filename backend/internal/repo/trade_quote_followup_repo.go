package repo

import (
	"database/sql"
	"fmt"
	"strings"
	"time"

	"yaerp/internal/model"
)

func (r *TradeRepo) ListQuoteFollowups(orderID int64) ([]model.TradeQuoteFollowup, error) {
	rows, err := r.db.Query(
		`SELECT f.id, f.order_id, f.quote_round_id, f.channel, f.status, f.content,
		        f.next_followup_at, f.created_by, COALESCE(u.username, ''), f.created_at
		   FROM trade_quote_followups f
		   LEFT JOIN users u ON u.id = f.created_by
		  WHERE f.order_id = $1
		  ORDER BY f.created_at DESC, f.id DESC`,
		orderID,
	)
	if err != nil {
		return nil, fmt.Errorf("list trade quote followups: %w", err)
	}
	defer rows.Close()
	result := make([]model.TradeQuoteFollowup, 0)
	for rows.Next() {
		var item model.TradeQuoteFollowup
		var quoteRoundID sql.NullInt64
		var nextAt sql.NullTime
		if scanErr := rows.Scan(
			&item.ID, &item.OrderID, &quoteRoundID, &item.Channel, &item.Status, &item.Content,
			&nextAt, &item.CreatedBy, &item.CreatedByName, &item.CreatedAt,
		); scanErr != nil {
			return nil, fmt.Errorf("scan trade quote followup: %w", scanErr)
		}
		if quoteRoundID.Valid {
			id := quoteRoundID.Int64
			item.QuoteRoundID = &id
		}
		if nextAt.Valid {
			t := nextAt.Time
			item.NextFollowupAt = &t
		}
		result = append(result, item)
	}
	return result, rows.Err()
}

func (r *TradeRepo) CreateQuoteFollowup(
	orderID, userID int64,
	quoteRoundID *int64,
	channel, status, content string,
	nextAt *time.Time,
	lostReason string,
) (*model.TradeQuoteFollowup, error) {
	tx, err := r.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	var created model.TradeQuoteFollowup
	var roundNull sql.NullInt64
	if quoteRoundID != nil && *quoteRoundID > 0 {
		roundNull = sql.NullInt64{Int64: *quoteRoundID, Valid: true}
	}
	var nextNull sql.NullTime
	if nextAt != nil {
		nextNull = sql.NullTime{Time: *nextAt, Valid: true}
	}
	var outRound sql.NullInt64
	var outNext sql.NullTime
	if err := tx.QueryRow(
		`INSERT INTO trade_quote_followups (order_id, quote_round_id, channel, status, content, next_followup_at, created_by)
		 VALUES ($1, $2, $3, $4, $5, $6, $7)
		 RETURNING id, order_id, quote_round_id, channel, status, content, next_followup_at, created_by, created_at`,
		orderID, roundNull, channel, status, content, nextNull, userID,
	).Scan(
		&created.ID, &created.OrderID, &outRound, &created.Channel, &created.Status,
		&created.Content, &outNext, &created.CreatedBy, &created.CreatedAt,
	); err != nil {
		return nil, fmt.Errorf("insert trade quote followup: %w", err)
	}
	if outRound.Valid {
		id := outRound.Int64
		created.QuoteRoundID = &id
	}
	if outNext.Valid {
		t := outNext.Time
		created.NextFollowupAt = &t
	}
	_ = tx.QueryRow(`SELECT COALESCE(username, '') FROM users WHERE id = $1`, userID).Scan(&created.CreatedByName)

	summaryNote := strings.TrimSpace(content)
	if len([]rune(summaryNote)) > 240 {
		summaryNote = string([]rune(summaryNote)[:240]) + "…"
	}
	if _, err := tx.Exec(
		`UPDATE trade_orders SET
		   followup_status = $2,
		   next_followup_at = $3,
		   last_followup_at = $4,
		   last_followup_note = $5,
		   followup_count = (SELECT COUNT(*) FROM trade_quote_followups WHERE order_id = $1),
		   lost_reason = CASE WHEN $6 <> '' THEN $6 ELSE lost_reason END,
		   updated_at = NOW()
		 WHERE id = $1 AND deleted_at IS NULL`,
		orderID, status, nextNull, created.CreatedAt, summaryNote, strings.TrimSpace(lostReason),
	); err != nil {
		return nil, fmt.Errorf("update trade order followup summary: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return &created, nil
}

func (r *TradeRepo) GetQuoteFollowup(orderID, followupID int64) (*model.TradeQuoteFollowup, error) {
	var item model.TradeQuoteFollowup
	var quoteRoundID sql.NullInt64
	var nextAt sql.NullTime
	err := r.db.QueryRow(
		`SELECT f.id, f.order_id, f.quote_round_id, f.channel, f.status, f.content,
		        f.next_followup_at, f.created_by, COALESCE(u.username, ''), f.created_at
		   FROM trade_quote_followups f
		   LEFT JOIN users u ON u.id = f.created_by
		  WHERE f.order_id = $1 AND f.id = $2`,
		orderID, followupID,
	).Scan(
		&item.ID, &item.OrderID, &quoteRoundID, &item.Channel, &item.Status, &item.Content,
		&nextAt, &item.CreatedBy, &item.CreatedByName, &item.CreatedAt,
	)
	if err != nil {
		return nil, err
	}
	if quoteRoundID.Valid {
		id := quoteRoundID.Int64
		item.QuoteRoundID = &id
	}
	if nextAt.Valid {
		t := nextAt.Time
		item.NextFollowupAt = &t
	}
	return &item, nil
}

func (r *TradeRepo) DeleteQuoteFollowup(orderID, followupID int64) error {
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	res, err := tx.Exec(`DELETE FROM trade_quote_followups WHERE order_id = $1 AND id = $2`, orderID, followupID)
	if err != nil {
		return err
	}
	if affected, _ := res.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}

	var latestStatus, latestNote string
	var latestNext, latestAt sql.NullTime
	err = tx.QueryRow(
		`SELECT status, content, next_followup_at, created_at
		   FROM trade_quote_followups
		  WHERE order_id = $1
		  ORDER BY created_at DESC, id DESC
		  LIMIT 1`,
		orderID,
	).Scan(&latestStatus, &latestNote, &latestNext, &latestAt)
	if err != nil && err != sql.ErrNoRows {
		return err
	}
	if len([]rune(latestNote)) > 240 {
		latestNote = string([]rune(latestNote)[:240]) + "…"
	}
	if _, err := tx.Exec(
		`UPDATE trade_orders SET
		   followup_status = $2,
		   next_followup_at = $3,
		   last_followup_at = $4,
		   last_followup_note = $5,
		   followup_count = (SELECT COUNT(*) FROM trade_quote_followups WHERE order_id = $1),
		   updated_at = NOW()
		 WHERE id = $1 AND deleted_at IS NULL`,
		orderID, latestStatus, latestNext, latestAt, strings.TrimSpace(latestNote),
	); err != nil {
		return err
	}
	return tx.Commit()
}

// ListSupplierQuoteHistory returns historical purchase quotes across BOTH
// trade_supplier_quotes (all supplier quotes entered during sourcing/quotation)
// and trade_order_items (all confirmed/historical orders with purchase_price > 0).
// Caller MUST verify CanViewSupplierPricing before invoking.
func (r *TradeRepo) ListSupplierQuoteHistory(search string, supplierID int64, limit int) ([]model.TradeSupplierQuoteHistoryRecord, error) {
	if limit <= 0 || limit > 1500 {
		limit = 600
	}
	kw := strings.TrimSpace(search)
	rows, err := r.db.Query(
		`SELECT record_key, source, order_id, order_no, order_stage, order_item_id,
		        sku, product_name, specification, quantity, unit,
		        supplier_id, supplier_name, supplier_code, currency, unit_price,
		        moq, lead_time_days, is_selected, notes, quoted_at
		   FROM (
		       SELECT
		           'sq-' || q.id::text AS record_key,
		           'supplier_quote' AS source,
		           o.id AS order_id,
		           o.order_no,
		           o.stage AS order_stage,
		           i.id AS order_item_id,
		           COALESCE(NULLIF(TRIM(i.sku), ''), i.product_name) AS sku,
		           i.product_name,
		           i.specification,
		           i.quantity,
		           i.unit,
		           q.supplier_id,
		           COALESCE(s.name, i.supplier_name, '') AS supplier_name,
		           COALESCE(s.supplier_code, '') AS supplier_code,
		           COALESCE(NULLIF(TRIM(q.currency), ''), 'CNY') AS currency,
		           q.unit_price,
		           q.moq,
		           q.lead_time_days,
		           q.is_selected,
		           q.notes,
		           COALESCE(q.updated_at, q.created_at) AS quoted_at
		       FROM trade_supplier_quotes q
		       JOIN trade_orders o ON o.id = q.order_id AND o.deleted_at IS NULL
		       JOIN trade_order_items i ON i.id = q.order_item_id
		       LEFT JOIN trade_suppliers s ON s.id = q.supplier_id
		       WHERE q.unit_price > 0
		         AND ($2 = 0 OR q.supplier_id = $2)
		         AND ($1 = '' OR CONCAT_WS(' ', i.sku, i.product_name, i.specification, COALESCE(s.name, ''), COALESCE(s.supplier_code, ''), o.order_no, q.notes) ILIKE '%' || $1 || '%')

		       UNION ALL

		       SELECT
		           'oi-' || i.id::text AS record_key,
		           'order_purchase' AS source,
		           o.id AS order_id,
		           o.order_no,
		           o.stage AS order_stage,
		           i.id AS order_item_id,
		           COALESCE(NULLIF(TRIM(i.sku), ''), i.product_name) AS sku,
		           i.product_name,
		           i.specification,
		           i.quantity,
		           i.unit,
		           NULL::bigint AS supplier_id,
		           COALESCE(i.supplier_name, '') AS supplier_name,
		           '' AS supplier_code,
		           COALESCE(NULLIF(TRIM(i.purchase_currency), ''), 'CNY') AS currency,
		           i.purchase_price AS unit_price,
		           0::numeric AS moq,
		           0 AS lead_time_days,
		           TRUE AS is_selected,
		           COALESCE(i.description, '') AS notes,
		           COALESCE(o.deal_date::timestamptz, i.updated_at, o.created_at) AS quoted_at
		       FROM trade_order_items i
		       JOIN trade_orders o ON o.id = i.order_id AND o.deleted_at IS NULL
		       WHERE i.purchase_price > 0
		         AND $2 = 0
		         AND NOT EXISTS (
		             SELECT 1 FROM trade_supplier_quotes q
		              WHERE q.order_item_id = i.id AND q.is_selected = TRUE AND q.unit_price = i.purchase_price
		         )
		         AND ($1 = '' OR CONCAT_WS(' ', i.sku, i.product_name, i.specification, i.supplier_name, o.order_no, i.description) ILIKE '%' || $1 || '%')
		   ) combined
		  ORDER BY quoted_at DESC, order_item_id DESC
		  LIMIT $3`,
		kw, supplierID, limit,
	)
	if err != nil {
		return nil, fmt.Errorf("list supplier quote history: %w", err)
	}
	defer rows.Close()

	records := make([]model.TradeSupplierQuoteHistoryRecord, 0)
	for rows.Next() {
		var rec model.TradeSupplierQuoteHistoryRecord
		var supID sql.NullInt64
		if scanErr := rows.Scan(
			&rec.RecordKey, &rec.Source, &rec.OrderID, &rec.OrderNo, &rec.OrderStage, &rec.OrderItemID,
			&rec.SKU, &rec.ProductName, &rec.Specification, &rec.Quantity, &rec.Unit,
			&supID, &rec.SupplierName, &rec.SupplierCode, &rec.Currency, &rec.UnitPrice,
			&rec.MOQ, &rec.LeadTimeDays, &rec.IsSelected, &rec.Notes, &rec.QuotedAt,
		); scanErr != nil {
			return nil, fmt.Errorf("scan supplier quote history: %w", scanErr)
		}
		if supID.Valid {
			id := supID.Int64
			rec.SupplierID = &id
		}
		rec.Images = []model.TradeItemImage{}
		records = append(records, rec)
	}
	return records, rows.Err()
}
