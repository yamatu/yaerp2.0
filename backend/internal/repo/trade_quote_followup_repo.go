package repo

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"yaerp/internal/model"
)

func escapeSQLWildcard(s string) string {
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `%`, `\%`)
	s = strings.ReplaceAll(s, `_`, `\_`)
	return s
}

func (r *TradeRepo) QuoteRoundBelongsToOrder(orderID, roundID int64) (bool, error) {
	if orderID <= 0 || roundID <= 0 {
		return false, nil
	}
	var exists bool
	err := r.db.QueryRow(
		`SELECT EXISTS(SELECT 1 FROM trade_customer_quote_rounds WHERE id = $1 AND order_id = $2)`,
		roundID, orderID,
	).Scan(&exists)
	return exists, err
}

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
	return r.CreateQuoteFollowupWithCancel(orderID, userID, quoteRoundID, channel, status, content, nextAt, lostReason, false, "", "")
}

// CreateQuoteFollowupWithCancel inserts a quote follow-up, updates the order's
// denormalized summary fields, and (when cancelQuote is true) atomically
// transitions the order from expectedStage to TradeStageCancelled inside a
// single database transaction.
func (r *TradeRepo) CreateQuoteFollowupWithCancel(
	orderID, userID int64,
	quoteRoundID *int64,
	channel, status, content string,
	nextAt *time.Time,
	lostReason string,
	cancelQuote bool,
	expectedStage, cancelNote string,
) (*model.TradeQuoteFollowup, error) {
	tx, err := r.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	var orderNo, title, currentStage string
	if cancelQuote {
		if err := tx.QueryRow(
			`SELECT order_no, title, stage FROM trade_orders WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
			orderID,
		).Scan(&orderNo, &title, &currentStage); err != nil {
			return nil, err
		}
		if expectedStage != "" && currentStage != expectedStage {
			return nil, fmt.Errorf("业务单阶段已变更为 %s，请刷新后重试", currentStage)
		}
	}

	var created model.TradeQuoteFollowup
	var roundNull sql.NullInt64
	if quoteRoundID != nil && *quoteRoundID > 0 {
		var belongs bool
		if err := tx.QueryRow(
			`SELECT EXISTS(SELECT 1 FROM trade_customer_quote_rounds WHERE id = $1 AND order_id = $2)`,
			*quoteRoundID, orderID,
		).Scan(&belongs); err != nil {
			return nil, err
		}
		if !belongs {
			return nil, fmt.Errorf("所选报价轮次不属于该业务单")
		}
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
		   lost_reason = CASE WHEN $6::text <> '' THEN $6::text ELSE lost_reason END,
		   updated_at = NOW()
		 WHERE id = $1 AND deleted_at IS NULL`,
		orderID, status, nextNull, created.CreatedAt, summaryNote, strings.TrimSpace(lostReason),
	); err != nil {
		return nil, fmt.Errorf("update trade order followup summary: %w", err)
	}

	if cancelQuote {
		now := time.Now()
		if _, err := tx.Exec(
			`UPDATE trade_orders SET stage = $2, stage_updated_at = $3, updated_at = $3
			 WHERE id = $1 AND deleted_at IS NULL`,
			orderID, model.TradeStageCancelled, now,
		); err != nil {
			return nil, fmt.Errorf("cancel trade quote order: %w", err)
		}
		snapshot, _ := json.Marshal(map[string]any{"order_no": orderNo, "title": title})
		if _, err := tx.Exec(
			`INSERT INTO trade_order_stage_events (order_id, from_stage, to_stage, actor_id, note, snapshot)
			 VALUES ($1,$2,$3,$4,$5,$6)`,
			orderID, currentStage, model.TradeStageCancelled, userID, strings.TrimSpace(cancelNote), snapshot,
		); err != nil {
			return nil, fmt.Errorf("record trade quote cancel event: %w", err)
		}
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
		   followup_status = $2::varchar(32),
		   next_followup_at = $3,
		   last_followup_at = $4,
		   last_followup_note = $5,
		   followup_count = (SELECT COUNT(*) FROM trade_quote_followups WHERE order_id = $1),
		   lost_reason = CASE WHEN $2::varchar(32) = 'lost' THEN lost_reason ELSE '' END,
		   updated_at = NOW()
		 WHERE id = $1 AND deleted_at IS NULL`,
		orderID, latestStatus, latestNext, latestAt, strings.TrimSpace(latestNote),
	); err != nil {
		return err
	}
	return tx.Commit()
}

type ConvertQuoteToOrderItemUpdate struct {
	ItemID        int64
	QuotedPrice   float64
	FreightAmount float64
	Status        string
	WorkflowData  map[string]any
}

type ConvertQuoteToOrderParams struct {
	OrderID         int64
	UserID          int64
	ExpectedStage   string
	TargetStage     string
	DeliveryScope   string
	DealDate        *time.Time
	SettlementMonth string
	Currency        string
	ExchangeRateCNY float64
	PaymentFee      float64
	PaymentMethod   *string
	Note            string
	ItemUpdates     []ConvertQuoteToOrderItemUpdate
}

// ConvertQuoteToOrderTx atomically locks the quotation order, updates active
// item prices/flags, sets deal & pricing headers, recalculates total, advances
// the stage, and inserts the "won" follow-up in a single transaction.
func (r *TradeRepo) ConvertQuoteToOrderTx(p ConvertQuoteToOrderParams) error {
	tx, err := r.db.Begin()
	if err != nil {
		return fmt.Errorf("begin convert quote to order: %w", err)
	}
	defer tx.Rollback()

	var customerID int64
	var orderNo, title, currentStage string
	if err := tx.QueryRow(
		`SELECT customer_id, order_no, title, stage
		   FROM trade_orders
		  WHERE id = $1 AND deleted_at IS NULL
		  FOR UPDATE`,
		p.OrderID,
	).Scan(&customerID, &orderNo, &title, &currentStage); err != nil {
		return err
	}
	if p.ExpectedStage != "" && currentStage != p.ExpectedStage {
		return fmt.Errorf("业务单阶段已变更为 %s，请刷新后重试", currentStage)
	}

	for _, u := range p.ItemUpdates {
		wf := u.WorkflowData
		if wf == nil {
			wf = map[string]any{}
		}
		wfRaw, marshalErr := json.Marshal(wf)
		if marshalErr != nil {
			return fmt.Errorf("marshal item workflow data: %w", marshalErr)
		}
		if _, err := tx.Exec(
			`UPDATE trade_order_items
			    SET quoted_price = $3,
			        freight_amount = $4::numeric,
			        cancel_freight_refund = LEAST(cancel_freight_refund, $7::double precision),
			        status = $5,
			        workflow_data = $6,
			        updated_at = NOW()
			  WHERE id = $1 AND order_id = $2`,
			u.ItemID, p.OrderID, u.QuotedPrice, u.FreightAmount, u.Status, wfRaw, u.FreightAmount,
		); err != nil {
			return fmt.Errorf("update item during quote conversion: %w", err)
		}
	}

	if scope := strings.TrimSpace(p.DeliveryScope); scope != "" {
		normalized := model.NormalizeTradeDeliveryScope(scope)
		if _, err := tx.Exec(
			`UPDATE trade_orders SET delivery_scope = $2, updated_at = NOW() WHERE id = $1 AND deleted_at IS NULL`,
			p.OrderID, normalized,
		); err != nil {
			return fmt.Errorf("update delivery scope: %w", err)
		}
	}

	cur := strings.TrimSpace(p.Currency)
	if _, err := tx.Exec(
		`UPDATE trade_orders SET
		   deal_date = $2,
		   settlement_month = $3,
		   currency = CASE WHEN $4::text <> '' THEN $4::text ELSE currency END,
		   quote_exchange_rate_cny = $5,
		   payment_fee_amount = $6,
		   payment_method = COALESCE($7::text, payment_method),
		   payment_terms = CASE WHEN TRIM(COALESCE(payment_terms,''))='' THEN COALESCE($7::text, payment_terms) ELSE payment_terms END,
		   updated_at = NOW()
		 WHERE id = $1 AND deleted_at IS NULL`,
		p.OrderID, p.DealDate, p.SettlementMonth, cur, p.ExchangeRateCNY, p.PaymentFee, p.PaymentMethod,
	); err != nil {
		return fmt.Errorf("update order deal & pricing header: %w", err)
	}

	if _, err := tx.Exec(tradeRecalculateSQL, p.OrderID); err != nil {
		return fmt.Errorf("recalculate order total: %w", err)
	}

	now := time.Now()
	if _, err := tx.Exec(
		`UPDATE trade_orders SET stage = $2, stage_updated_at = $3, updated_at = $3
		 WHERE id = $1 AND deleted_at IS NULL`,
		p.OrderID, p.TargetStage, now,
	); err != nil {
		return fmt.Errorf("advance converted order stage: %w", err)
	}

	snapshot, _ := json.Marshal(map[string]any{"order_no": orderNo, "title": title})
	if _, err := tx.Exec(
		`INSERT INTO trade_order_stage_events (order_id, from_stage, to_stage, actor_id, note, snapshot)
		 VALUES ($1,$2,$3,$4,$5,$6)`,
		p.OrderID, currentStage, p.TargetStage, p.UserID, strings.TrimSpace(p.Note), snapshot,
	); err != nil {
		return fmt.Errorf("record converted order stage event: %w", err)
	}

	summaryNote := strings.TrimSpace(p.Note)
	if len([]rune(summaryNote)) > 240 {
		summaryNote = string([]rune(summaryNote)[:240]) + "…"
	}
	var followupAt time.Time
	if err := tx.QueryRow(
		`INSERT INTO trade_quote_followups (order_id, quote_round_id, channel, status, content, next_followup_at, created_by)
		 VALUES ($1, NULL, 'other', 'won', $2, NULL, $3)
		 RETURNING created_at`,
		p.OrderID, strings.TrimSpace(p.Note), p.UserID,
	).Scan(&followupAt); err != nil {
		return fmt.Errorf("insert won followup: %w", err)
	}
	if _, err := tx.Exec(
		`UPDATE trade_orders SET
		   followup_status = 'won',
		   next_followup_at = NULL,
		   last_followup_at = $2,
		   last_followup_note = $3,
		   followup_count = (SELECT COUNT(*) FROM trade_quote_followups WHERE order_id = $1),
		   lost_reason = '',
		   updated_at = NOW()
		 WHERE id = $1 AND deleted_at IS NULL`,
		p.OrderID, followupAt, summaryNote,
	); err != nil {
		return fmt.Errorf("update won followup summary: %w", err)
	}

	firstOrderAt := now
	if p.DealDate != nil && !p.DealDate.IsZero() {
		firstOrderAt = *p.DealDate
	}
	if err := r.PromoteCustomerToCooperatingTx(tx, customerID, firstOrderAt); err != nil {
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
	kw := escapeSQLWildcard(strings.TrimSpace(search))
	rows, err := r.db.Query(
		`SELECT record_key, source, order_id, order_no, order_stage, order_item_id,
		        sku, product_name, specification, quantity, unit,
		        supplier_id, supplier_name, supplier_code, supplier_website_name, supplier_link,
		        currency, unit_price, quote_currency, quoted_unit_price, weight_kg,
		        salesperson_id, salesperson_name,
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
		           COALESCE(NULLIF(TRIM(q.supplier_website_name), ''), NULLIF(TRIM(s.website_name), ''), i.supplier_website_name, '') AS supplier_website_name,
		           COALESCE(NULLIF(TRIM(q.supplier_link), ''), i.supplier_link, '') AS supplier_link,
		           COALESCE(NULLIF(TRIM(q.currency), ''), 'CNY') AS currency,
		           q.unit_price,
		           COALESCE(NULLIF(TRIM(q.quote_currency), ''), 'USD') AS quote_currency,
		           q.quoted_unit_price,
		           CASE WHEN q.weight_kg > 0 THEN q.weight_kg ELSE i.weight_kg END AS weight_kg,
		           COALESCE(q.salesperson_id, o.owner_id) AS salesperson_id,
		           COALESCE(sp.username, '') AS salesperson_name,
		           q.moq,
		           q.lead_time_days,
		           q.is_selected,
		           q.notes,
		           COALESCE(q.updated_at, q.created_at) AS quoted_at
		       FROM trade_supplier_quotes q
		       JOIN trade_orders o ON o.id = q.order_id AND o.deleted_at IS NULL
		       JOIN trade_order_items i ON i.id = q.order_item_id
		       LEFT JOIN trade_suppliers s ON s.id = q.supplier_id
		       LEFT JOIN users sp ON sp.id = COALESCE(q.salesperson_id, o.owner_id)
		       WHERE q.unit_price > 0
		         AND ($2::bigint = 0 OR q.supplier_id = $2::bigint)
		         AND ($1::text = '' OR CONCAT_WS(' ', i.sku, i.product_name, i.specification, COALESCE(s.name, ''), COALESCE(s.supplier_code, ''), q.supplier_website_name, o.order_no, q.notes, COALESCE(sp.username, '')) ILIKE '%' || $1::text || '%' ESCAPE '\')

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
		           sm.id AS supplier_id,
		           COALESCE(i.supplier_name, '') AS supplier_name,
		           COALESCE(sm.supplier_code, '') AS supplier_code,
		           COALESCE(NULLIF(TRIM(i.supplier_website_name), ''), COALESCE(sm.website_name, '')) AS supplier_website_name,
		           COALESCE(i.supplier_link, '') AS supplier_link,
		           COALESCE(NULLIF(TRIM(i.purchase_currency), ''), 'CNY') AS currency,
		           i.purchase_price AS unit_price,
		           COALESCE(NULLIF(TRIM(o.currency), ''), 'USD') AS quote_currency,
		           i.quoted_price AS quoted_unit_price,
		           i.weight_kg,
		           o.owner_id AS salesperson_id,
		           COALESCE(owner_u.username, '') AS salesperson_name,
		           0::numeric AS moq,
		           0 AS lead_time_days,
		           TRUE AS is_selected,
		           COALESCE(i.description, '') AS notes,
		           COALESCE(o.deal_date::timestamptz, i.updated_at, o.created_at) AS quoted_at
		       FROM trade_order_items i
		       JOIN trade_orders o ON o.id = i.order_id AND o.deleted_at IS NULL
		       LEFT JOIN users owner_u ON owner_u.id = o.owner_id
		       LEFT JOIN trade_suppliers sm ON $2::bigint > 0 AND sm.id = $2::bigint
		       WHERE i.purchase_price > 0
		         AND ($2::bigint = 0 OR (sm.id IS NOT NULL AND LOWER(TRIM(i.supplier_name)) = LOWER(TRIM(sm.name))))
		         AND NOT EXISTS (
		             SELECT 1 FROM trade_supplier_quotes q
		              WHERE q.order_item_id = i.id AND q.is_selected = TRUE AND q.unit_price = i.purchase_price
		         )
		         AND ($1::text = '' OR CONCAT_WS(' ', i.sku, i.product_name, i.specification, i.supplier_name, i.supplier_website_name, o.order_no, i.description, COALESCE(owner_u.username, '')) ILIKE '%' || $1::text || '%' ESCAPE '\')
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
		var supID, spID sql.NullInt64
		if scanErr := rows.Scan(
			&rec.RecordKey, &rec.Source, &rec.OrderID, &rec.OrderNo, &rec.OrderStage, &rec.OrderItemID,
			&rec.SKU, &rec.ProductName, &rec.Specification, &rec.Quantity, &rec.Unit,
			&supID, &rec.SupplierName, &rec.SupplierCode, &rec.SupplierWebsiteName, &rec.SupplierLink,
			&rec.Currency, &rec.UnitPrice, &rec.QuoteCurrency, &rec.QuotedUnitPrice, &rec.WeightKG,
			&spID, &rec.SalespersonName,
			&rec.MOQ, &rec.LeadTimeDays, &rec.IsSelected, &rec.Notes, &rec.QuotedAt,
		); scanErr != nil {
			return nil, fmt.Errorf("scan supplier quote history: %w", scanErr)
		}
		rec.SalespersonName = model.FormatTradeDisplayName(rec.SalespersonName, "")
		if supID.Valid {
			id := supID.Int64
			rec.SupplierID = &id
		}
		if spID.Valid {
			id := spID.Int64
			rec.SalespersonID = &id
		}
		rec.Images = []model.TradeItemImage{}
		records = append(records, rec)
	}
	return records, rows.Err()
}
