package repo

import (
	"database/sql"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/lib/pq"

	"yaerp/internal/model"
)

// ProcurementQuoteAttachmentRef maps an attachment linked to a procurement
// quote back to its owning quote and assigned salesperson for RBAC checks.
type ProcurementQuoteAttachmentRef struct {
	QuoteID       int64
	SalespersonID int64
	CreatedBy     int64
}

// ListTradeSalespersons returns active users eligible to be chosen as an
// inquiring / responsible salesperson. Pure sales users see only themselves;
// procurement, managers, and admins see all sales / quotation / manager / admin
// staff with real display names (preferring erp_hr_employees.full_name).
func (r *TradeRepo) ListTradeSalespersons(includeAll bool, selfUserID int64) ([]model.TradeSalespersonOption, error) {
	rows, err := r.db.Query(
		`SELECT u.id,
		        u.username,
		        COALESCE(emp.full_name, ''),
		        COALESCE(u.avatar, ''),
		        COALESCE(
		            ARRAY_AGG(DISTINCT p.code) FILTER (WHERE p.code IS NOT NULL AND p.enabled = TRUE),
		            '{}'::text[]
		        ) AS position_codes,
		        BOOL_OR(r.code = 'admin') AS is_admin
		   FROM users u
		   LEFT JOIN erp_hr_employees emp ON emp.user_id = u.id
		   LEFT JOIN trade_user_positions up ON up.user_id = u.id
		   LEFT JOIN trade_positions p ON p.id = up.position_id
		   LEFT JOIN user_roles ur ON ur.user_id = u.id
		   LEFT JOIN roles r ON r.id = ur.role_id
		  WHERE u.status = 1
		    AND ($1::boolean OR u.id = $2::bigint)
		  GROUP BY u.id, u.username, emp.full_name, u.avatar
		  ORDER BY u.id ASC`,
		includeAll, selfUserID,
	)
	if err != nil {
		return nil, fmt.Errorf("list trade salespersons: %w", err)
	}
	defer rows.Close()

	type candidate struct {
		opt     model.TradeSalespersonOption
		isAdmin bool
		rank    int
	}
	allActive := make([]candidate, 0)
	eligible := make([]candidate, 0)

	for rows.Next() {
		var (
			id         int64
			username   string
			hrFullName string
			avatar     string
			posCodes   pq.StringArray
			isAdmin    sql.NullBool
		)
		if scanErr := rows.Scan(&id, &username, &hrFullName, &avatar, &posCodes, &isAdmin); scanErr != nil {
			return nil, fmt.Errorf("scan trade salesperson: %w", scanErr)
		}
		codes := make([]string, 0, len(posCodes))
		hasSales := false
		hasQuotation := false
		hasManager := false
		for _, c := range posCodes {
			c = strings.TrimSpace(c)
			if c == "" {
				continue
			}
			codes = append(codes, c)
			switch c {
			case "sales":
				hasSales = true
			case "quotation":
				hasQuotation = true
			case "manager":
				hasManager = true
			}
		}
		sort.Strings(codes)

		rank := 40
		switch {
		case hasSales:
			rank = 10
		case hasQuotation:
			rank = 20
		case hasManager:
			rank = 25
		case isAdmin.Bool:
			rank = 30
		}

		item := candidate{
			opt: model.TradeSalespersonOption{
				ID:            id,
				Username:      username,
				DisplayName:   model.FormatTradeDisplayName(username, hrFullName),
				Avatar:        avatar,
				PositionCodes: codes,
			},
			isAdmin: isAdmin.Bool,
			rank:    rank,
		}
		allActive = append(allActive, item)
		if !includeAll || hasSales || hasQuotation || hasManager || isAdmin.Bool {
			eligible = append(eligible, item)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	picked := eligible
	if len(picked) == 0 {
		picked = allActive
	}
	sort.SliceStable(picked, func(i, j int) bool {
		if picked[i].rank != picked[j].rank {
			return picked[i].rank < picked[j].rank
		}
		return strings.ToLower(picked[i].opt.DisplayName) < strings.ToLower(picked[j].opt.DisplayName)
	})

	out := make([]model.TradeSalespersonOption, 0, len(picked))
	for _, c := range picked {
		out = append(out, c.opt)
	}
	return out, nil
}

const tradeProcurementQuoteSelect = `
	SELECT q.id, q.quote_code, q.salesperson_id,
	       COALESCE(NULLIF(TRIM(sp_emp.full_name), ''), sp.username, ''),
	       COALESCE(sp.username, ''),
	       q.order_id, COALESCE(o.order_no, ''), q.order_item_id, q.supplier_quote_id,
	       q.sku, q.product_name, q.specification, q.quantity, q.unit,
	       q.supplier_id, COALESCE(s.supplier_code, ''),
	       COALESCE(NULLIF(TRIM(q.supplier_name), ''), s.name, ''),
	       COALESCE(NULLIF(TRIM(q.supplier_website_name), ''), s.website_name, ''),
	       q.supplier_link,
	       q.cost_currency, q.cost_unit_price, q.exchange_rate, q.markup_percent,
	       q.profit_unit_cny, q.profit_total_cny,
	       q.callable_currency, q.callable_unit_price, q.weight_kg, q.moq, q.lead_time_days,
	       q.valid_until, q.internal_notes, q.public_notes,
	       q.created_by, COALESCE(NULLIF(TRIM(cb_emp.full_name), ''), cb.username, ''), COALESCE(cb.username, ''),
	       q.updated_by, q.created_at, q.updated_at
	  FROM trade_procurement_quotes q
	  LEFT JOIN users sp ON sp.id = q.salesperson_id
	  LEFT JOIN erp_hr_employees sp_emp ON sp_emp.user_id = sp.id
	  LEFT JOIN users cb ON cb.id = q.created_by
	  LEFT JOIN erp_hr_employees cb_emp ON cb_emp.user_id = cb.id
	  LEFT JOIN trade_orders o ON o.id = q.order_id AND o.deleted_at IS NULL
	  LEFT JOIN trade_suppliers s ON s.id = q.supplier_id`

func scanTradeProcurementQuote(scanner tradeRowScanner) (*model.TradeProcurementQuote, error) {
	var (
		q                                                   model.TradeProcurementQuote
		spFullOrUser, spUsername, cbFullOrUser, cbUsername  string
		orderID, orderItemID, supQuoteID, supID, updatedBy  sql.NullInt64
		validUntil                                          sql.NullTime
	)
	if err := scanner.Scan(
		&q.ID, &q.QuoteCode, &q.SalespersonID, &spFullOrUser, &spUsername,
		&orderID, &q.OrderNo, &orderItemID, &supQuoteID,
		&q.SKU, &q.ProductName, &q.Specification, &q.Quantity, &q.Unit,
		&supID, &q.SupplierCode, &q.SupplierName, &q.SupplierWebsiteName, &q.SupplierLink,
		&q.CostCurrency, &q.CostUnitPrice, &q.ExchangeRate, &q.MarkupPercent,
		&q.ProfitUnitCNY, &q.ProfitTotalCNY,
		&q.CallableCurrency, &q.CallableUnitPrice, &q.WeightKG, &q.MOQ, &q.LeadTimeDays,
		&validUntil, &q.InternalNotes, &q.PublicNotes,
		&q.CreatedBy, &cbFullOrUser, &cbUsername,
		&updatedBy, &q.CreatedAt, &q.UpdatedAt,
	); err != nil {
		return nil, err
	}
	if spFullOrUser != spUsername {
		q.SalespersonName = model.FormatTradeDisplayName(spUsername, spFullOrUser)
	} else {
		q.SalespersonName = model.FormatTradeDisplayName(spUsername, "")
	}
	if cbFullOrUser != cbUsername {
		q.CreatedByName = model.FormatTradeDisplayName(cbUsername, cbFullOrUser)
	} else {
		q.CreatedByName = model.FormatTradeDisplayName(cbUsername, "")
	}
	if orderID.Valid {
		v := orderID.Int64
		q.OrderID = &v
	}
	if orderItemID.Valid {
		v := orderItemID.Int64
		q.OrderItemID = &v
	}
	if supQuoteID.Valid {
		v := supQuoteID.Int64
		q.SupplierQuoteID = &v
	}
	if supID.Valid {
		v := supID.Int64
		q.SupplierID = &v
	}
	if updatedBy.Valid {
		v := updatedBy.Int64
		q.UpdatedBy = &v
	}
	if validUntil.Valid {
		t := validUntil.Time
		q.ValidUntil = &t
	}
	q.Images = []model.TradeProcurementQuoteImage{}
	return &q, nil
}

func (r *TradeRepo) nextProcurementQuoteCodeTx(tx *sql.Tx) (string, error) {
	var seq int64
	if err := tx.QueryRow(`SELECT nextval('trade_procurement_quote_code_seq')`).Scan(&seq); err != nil {
		return "", fmt.Errorf("generate procurement quote code: %w", err)
	}
	return fmt.Sprintf("PQ-%s-%06d", time.Now().Format("20060102"), seq), nil
}

func (r *TradeRepo) CreateProcurementQuote(q *model.TradeProcurementQuote, imageAttachmentIDs []int64, uploaderID int64) (*model.TradeProcurementQuote, error) {
	tx, err := r.db.Begin()
	if err != nil {
		return nil, fmt.Errorf("begin create procurement quote: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	code, err := r.nextProcurementQuoteCodeTx(tx)
	if err != nil {
		return nil, err
	}
	q.QuoteCode = code

	var id int64
	if err := tx.QueryRow(
		`INSERT INTO trade_procurement_quotes (
			quote_code, salesperson_id, order_id, order_item_id, supplier_quote_id,
			sku, product_name, specification, quantity, unit,
			supplier_id, supplier_name, supplier_website_name, supplier_link,
			cost_currency, cost_unit_price, exchange_rate, markup_percent, profit_unit_cny, profit_total_cny,
			callable_currency, callable_unit_price, weight_kg, moq, lead_time_days, valid_until,
			internal_notes, public_notes, created_by, updated_by, created_at, updated_at
		 ) VALUES (
			$1, $2, $3, $4, $5,
			$6, $7, $8, $9, $10,
			$11, $12, $13, $14,
			$15, $16, $17, $18, $19, $20,
			$21, $22, $23, $24, $25, $26,
			$27, $28, $29, $29, NOW(), NOW()
		 ) RETURNING id`,
		q.QuoteCode, q.SalespersonID, q.OrderID, q.OrderItemID, q.SupplierQuoteID,
		q.SKU, q.ProductName, q.Specification, q.Quantity, q.Unit,
		q.SupplierID, q.SupplierName, q.SupplierWebsiteName, q.SupplierLink,
		q.CostCurrency, q.CostUnitPrice, q.ExchangeRate, q.MarkupPercent, q.ProfitUnitCNY, q.ProfitTotalCNY,
		q.CallableCurrency, q.CallableUnitPrice, q.WeightKG, q.MOQ, q.LeadTimeDays, q.ValidUntil,
		q.InternalNotes, q.PublicNotes, q.CreatedBy,
	).Scan(&id); err != nil {
		return nil, fmt.Errorf("insert procurement quote: %w", err)
	}

	for idx, attID := range imageAttachmentIDs {
		if attID <= 0 {
			continue
		}
		if _, err := tx.Exec(
			`INSERT INTO trade_procurement_quote_images (procurement_quote_id, attachment_id, caption, sort_order, uploaded_by, created_at)
			 VALUES ($1, $2, '', $3, $4, NOW())
			 ON CONFLICT (procurement_quote_id, attachment_id) DO NOTHING`,
			id, attID, idx, uploaderID,
		); err != nil {
			return nil, fmt.Errorf("insert procurement quote image: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("commit create procurement quote: %w", err)
	}
	return r.GetProcurementQuote(id)
}

func (r *TradeRepo) UpdateProcurementQuote(q *model.TradeProcurementQuote, imageAttachmentIDs []int64, replaceImages bool, uploaderID int64) (*model.TradeProcurementQuote, error) {
	tx, err := r.db.Begin()
	if err != nil {
		return nil, fmt.Errorf("begin update procurement quote: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	res, err := tx.Exec(
		`UPDATE trade_procurement_quotes
		    SET salesperson_id = $2,
		        order_id = $3,
		        order_item_id = $4,
		        sku = $5,
		        product_name = $6,
		        specification = $7,
		        quantity = $8,
		        unit = $9,
		        supplier_id = $10,
		        supplier_name = $11,
		        supplier_website_name = $12,
		        supplier_link = $13,
		        cost_currency = $14,
		        cost_unit_price = $15,
		        exchange_rate = $16,
		        markup_percent = $17,
		        profit_unit_cny = $18,
		        profit_total_cny = $19,
		        callable_currency = $20,
		        callable_unit_price = $21,
		        weight_kg = $22,
		        moq = $23,
		        lead_time_days = $24,
		        valid_until = $25,
		        internal_notes = $26,
		        public_notes = $27,
		        updated_by = $28,
		        updated_at = NOW()
		  WHERE id = $1 AND deleted_at IS NULL`,
		q.ID, q.SalespersonID, q.OrderID, q.OrderItemID,
		q.SKU, q.ProductName, q.Specification, q.Quantity, q.Unit,
		q.SupplierID, q.SupplierName, q.SupplierWebsiteName, q.SupplierLink,
		q.CostCurrency, q.CostUnitPrice, q.ExchangeRate, q.MarkupPercent, q.ProfitUnitCNY, q.ProfitTotalCNY,
		q.CallableCurrency, q.CallableUnitPrice, q.WeightKG, q.MOQ, q.LeadTimeDays, q.ValidUntil,
		q.InternalNotes, q.PublicNotes, uploaderID,
	)
	if err != nil {
		return nil, fmt.Errorf("update procurement quote: %w", err)
	}
	if affected, _ := res.RowsAffected(); affected == 0 {
		return nil, sql.ErrNoRows
	}

	if replaceImages {
		if _, err := tx.Exec(`DELETE FROM trade_procurement_quote_images WHERE procurement_quote_id = $1`, q.ID); err != nil {
			return nil, fmt.Errorf("clear procurement quote images: %w", err)
		}
		for idx, attID := range imageAttachmentIDs {
			if attID <= 0 {
				continue
			}
			if _, err := tx.Exec(
				`INSERT INTO trade_procurement_quote_images (procurement_quote_id, attachment_id, caption, sort_order, uploaded_by, created_at)
				 VALUES ($1, $2, '', $3, $4, NOW())
				 ON CONFLICT (procurement_quote_id, attachment_id) DO NOTHING`,
				q.ID, attID, idx, uploaderID,
			); err != nil {
				return nil, fmt.Errorf("insert updated procurement quote image: %w", err)
			}
		}
	}

	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("commit update procurement quote: %w", err)
	}
	return r.GetProcurementQuote(q.ID)
}

func (r *TradeRepo) SoftDeleteProcurementQuote(id int64) error {
	res, err := r.db.Exec(
		`UPDATE trade_procurement_quotes SET deleted_at = NOW(), updated_at = NOW()
		  WHERE id = $1 AND deleted_at IS NULL`,
		id,
	)
	if err != nil {
		return fmt.Errorf("delete procurement quote: %w", err)
	}
	if affected, _ := res.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *TradeRepo) GetProcurementQuote(id int64) (*model.TradeProcurementQuote, error) {
	q, err := scanTradeProcurementQuote(r.db.QueryRow(
		tradeProcurementQuoteSelect+` WHERE q.id = $1 AND q.deleted_at IS NULL`, id,
	))
	if err != nil {
		return nil, err
	}
	return q, nil
}

func (r *TradeRepo) ListProcurementQuotes(filter model.TradeProcurementQuoteFilter) ([]model.TradeProcurementQuote, error) {
	limit := filter.Limit
	if limit <= 0 || limit > 1000 {
		limit = 300
	}
	kw := escapeSQLWildcard(strings.TrimSpace(filter.Search))
	website := escapeSQLWildcard(strings.TrimSpace(filter.WebsiteName))
	rows, err := r.db.Query(
		tradeProcurementQuoteSelect+`
		  WHERE q.deleted_at IS NULL
		    AND ($1::bigint = 0 OR q.salesperson_id = $1::bigint)
		    AND ($2::bigint = 0 OR q.supplier_id = $2::bigint)
		    AND ($3::bigint = 0 OR q.order_id = $3::bigint)
		    AND ($4::text = '' OR COALESCE(NULLIF(TRIM(q.supplier_website_name), ''), s.website_name, '') ILIKE '%' || $4::text || '%' ESCAPE '\')
		    AND ($5::text = '' OR CONCAT_WS(' ', q.quote_code, q.sku, q.product_name, q.specification, q.supplier_name, COALESCE(s.name, ''), q.supplier_website_name, COALESCE(s.website_name, ''), q.internal_notes, q.public_notes, COALESCE(o.order_no, ''), COALESCE(sp.username, ''), COALESCE(sp_emp.full_name, '')) ILIKE '%' || $5::text || '%' ESCAPE '\')
		  ORDER BY q.updated_at DESC, q.id DESC
		  LIMIT $6`,
		filter.SalespersonID, filter.SupplierID, filter.OrderID, website, kw, limit,
	)
	if err != nil {
		return nil, fmt.Errorf("list procurement quotes: %w", err)
	}
	defer rows.Close()

	list := make([]model.TradeProcurementQuote, 0)
	for rows.Next() {
		item, scanErr := scanTradeProcurementQuote(rows)
		if scanErr != nil {
			return nil, fmt.Errorf("scan procurement quote: %w", scanErr)
		}
		list = append(list, *item)
	}
	return list, rows.Err()
}

// ListCallableQuotes selects ONLY non-cost, non-supplier columns directly from
// trade_procurement_quotes so even at the SQL layer cost/supplier/website/link
// columns are never loaded for salespersons.
func (r *TradeRepo) ListCallableQuotes(salespersonID int64, search string, orderID int64, limit int) ([]model.TradeCallableQuote, error) {
	if limit <= 0 || limit > 1000 {
		limit = 300
	}
	kw := escapeSQLWildcard(strings.TrimSpace(search))
	rows, err := r.db.Query(
		`SELECT q.id, q.quote_code, q.salesperson_id,
		        COALESCE(NULLIF(TRIM(sp_emp.full_name), ''), sp.username, ''),
		        COALESCE(sp.username, ''),
		        q.sku, q.product_name, q.specification, q.quantity, q.unit,
		        q.callable_currency, q.callable_unit_price, q.weight_kg, q.moq, q.lead_time_days,
		        q.valid_until, q.public_notes, q.order_id, COALESCE(o.order_no, ''),
		        q.created_at, q.updated_at
		   FROM trade_procurement_quotes q
		   LEFT JOIN users sp ON sp.id = q.salesperson_id
		   LEFT JOIN erp_hr_employees sp_emp ON sp_emp.user_id = sp.id
		   LEFT JOIN trade_orders o ON o.id = q.order_id AND o.deleted_at IS NULL
		  WHERE q.deleted_at IS NULL
		    AND ($1::bigint = 0 OR q.salesperson_id = $1::bigint)
		    AND ($2::bigint = 0 OR q.order_id = $2::bigint)
		    AND ($3::text = '' OR CONCAT_WS(' ', q.quote_code, q.sku, q.product_name, q.specification, q.public_notes, COALESCE(o.order_no, '')) ILIKE '%' || $3::text || '%' ESCAPE '\')
		  ORDER BY q.updated_at DESC, q.id DESC
		  LIMIT $4`,
		salespersonID, orderID, kw, limit,
	)
	if err != nil {
		return nil, fmt.Errorf("list callable quotes: %w", err)
	}
	defer rows.Close()

	list := make([]model.TradeCallableQuote, 0)
	for rows.Next() {
		var (
			item                     model.TradeCallableQuote
			spFullOrUser, spUsername string
			ordID                    sql.NullInt64
			validUntil               sql.NullTime
		)
		if scanErr := rows.Scan(
			&item.ID, &item.QuoteCode, &item.SalespersonID, &spFullOrUser, &spUsername,
			&item.SKU, &item.ProductName, &item.Specification, &item.Quantity, &item.Unit,
			&item.CallableCurrency, &item.CallableUnitPrice, &item.WeightKG, &item.MOQ, &item.LeadTimeDays,
			&validUntil, &item.PublicNotes, &ordID, &item.OrderNo,
			&item.CreatedAt, &item.UpdatedAt,
		); scanErr != nil {
			return nil, fmt.Errorf("scan callable quote: %w", scanErr)
		}
		if spFullOrUser != spUsername {
			item.SalespersonName = model.FormatTradeDisplayName(spUsername, spFullOrUser)
		} else {
			item.SalespersonName = model.FormatTradeDisplayName(spUsername, "")
		}
		if ordID.Valid {
			v := ordID.Int64
			item.OrderID = &v
		}
		if validUntil.Valid {
			t := validUntil.Time
			item.ValidUntil = &t
		}
		item.Images = []model.TradeProcurementQuoteImage{}
		list = append(list, item)
	}
	return list, rows.Err()
}

// UpsertProcurementQuoteFromSupplierQuote mirrors an order-linked supplier quote
// into trade_procurement_quotes (upsert keyed by supplier_quote_id) and copies
// any existing product images from trade_item_images of the order item.
func (r *TradeRepo) UpsertProcurementQuoteFromSupplierQuote(q *model.TradeProcurementQuote, copyFromOrderItemID int64) (*model.TradeProcurementQuote, error) {
	if q == nil || q.SupplierQuoteID == nil || *q.SupplierQuoteID <= 0 {
		return nil, fmt.Errorf("supplier_quote_id is required")
	}
	tx, err := r.db.Begin()
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	var quoteID int64
	err = tx.QueryRow(
		`SELECT id FROM trade_procurement_quotes WHERE supplier_quote_id = $1 AND deleted_at IS NULL FOR UPDATE`,
		*q.SupplierQuoteID,
	).Scan(&quoteID)

	switch {
	case errors.Is(err, sql.ErrNoRows):
		code, codeErr := r.nextProcurementQuoteCodeTx(tx)
		if codeErr != nil {
			return nil, codeErr
		}
		if err := tx.QueryRow(
			`INSERT INTO trade_procurement_quotes (
				quote_code, salesperson_id, order_id, order_item_id, supplier_quote_id,
				sku, product_name, specification, quantity, unit,
				supplier_id, supplier_name, supplier_website_name, supplier_link,
				cost_currency, cost_unit_price, exchange_rate, markup_percent, profit_unit_cny, profit_total_cny,
				callable_currency, callable_unit_price, weight_kg, moq, lead_time_days, valid_until,
				internal_notes, public_notes, created_by, updated_by, created_at, updated_at
			 ) VALUES (
				$1, $2, $3, $4, $5,
				$6, $7, $8, $9, $10,
				$11, $12, $13, $14,
				$15, $16, $17, $18, $19, $20,
				$21, $22, $23, $24, $25, $26,
				$27, $28, $29, $29, NOW(), NOW()
			 ) RETURNING id`,
			code, q.SalespersonID, q.OrderID, q.OrderItemID, q.SupplierQuoteID,
			q.SKU, q.ProductName, q.Specification, q.Quantity, q.Unit,
			q.SupplierID, q.SupplierName, q.SupplierWebsiteName, q.SupplierLink,
			q.CostCurrency, q.CostUnitPrice, q.ExchangeRate, q.MarkupPercent, q.ProfitUnitCNY, q.ProfitTotalCNY,
			q.CallableCurrency, q.CallableUnitPrice, q.WeightKG, q.MOQ, q.LeadTimeDays, q.ValidUntil,
			q.InternalNotes, q.PublicNotes, q.CreatedBy,
		).Scan(&quoteID); err != nil {
			return nil, fmt.Errorf("insert mirrored procurement quote: %w", err)
		}
	case err != nil:
		return nil, err
	default:
		if _, err := tx.Exec(
			`UPDATE trade_procurement_quotes
			    SET salesperson_id = $2,
			        order_id = $3,
			        order_item_id = $4,
			        sku = $5,
			        product_name = $6,
			        specification = $7,
			        quantity = $8,
			        unit = $9,
			        supplier_id = $10,
			        supplier_name = $11,
			        supplier_website_name = $12,
			        supplier_link = $13,
			        cost_currency = $14,
			        cost_unit_price = $15,
			        exchange_rate = $16,
			        markup_percent = $17,
			        profit_unit_cny = $18,
			        profit_total_cny = $19,
			        callable_currency = $20,
			        callable_unit_price = $21,
			        weight_kg = $22,
			        moq = $23,
			        lead_time_days = $24,
			        valid_until = $25,
			        internal_notes = $26,
			        updated_by = $27,
			        updated_at = NOW()
			  WHERE id = $1`,
			quoteID, q.SalespersonID, q.OrderID, q.OrderItemID,
			q.SKU, q.ProductName, q.Specification, q.Quantity, q.Unit,
			q.SupplierID, q.SupplierName, q.SupplierWebsiteName, q.SupplierLink,
			q.CostCurrency, q.CostUnitPrice, q.ExchangeRate, q.MarkupPercent, q.ProfitUnitCNY, q.ProfitTotalCNY,
			q.CallableCurrency, q.CallableUnitPrice, q.WeightKG, q.MOQ, q.LeadTimeDays, q.ValidUntil,
			q.InternalNotes, q.CreatedBy,
		); err != nil {
			return nil, fmt.Errorf("update mirrored procurement quote: %w", err)
		}
	}

	if copyFromOrderItemID > 0 {
		if _, err := tx.Exec(
			`INSERT INTO trade_procurement_quote_images (procurement_quote_id, attachment_id, caption, sort_order, uploaded_by, created_at)
			 SELECT $1, ti.attachment_id, '', 0, ti.uploaded_by, ti.created_at
			   FROM trade_item_images ti
			  WHERE ti.order_item_id = $2
			 ON CONFLICT (procurement_quote_id, attachment_id) DO NOTHING`,
			quoteID, copyFromOrderItemID,
		); err != nil {
			return nil, fmt.Errorf("sync item images to procurement quote: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return r.GetProcurementQuote(quoteID)
}

func (r *TradeRepo) SyncProcurementQuotesSalespersonByOrder(orderID, salespersonID int64) error {
	if orderID <= 0 || salespersonID <= 0 {
		return nil
	}
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.Exec(
		`UPDATE trade_procurement_quotes SET salesperson_id = $2, updated_at = NOW()
		  WHERE order_id = $1 AND deleted_at IS NULL`,
		orderID, salespersonID,
	); err != nil {
		return err
	}
	if _, err := tx.Exec(
		`UPDATE trade_supplier_quotes SET salesperson_id = $2, updated_at = NOW()
		  WHERE order_id = $1`,
		orderID, salespersonID,
	); err != nil {
		return err
	}
	return tx.Commit()
}

func (r *TradeRepo) SoftDeleteProcurementQuoteBySupplierQuote(supplierQuoteID int64) error {
	if supplierQuoteID <= 0 {
		return nil
	}
	_, err := r.db.Exec(
		`UPDATE trade_procurement_quotes SET deleted_at = NOW(), updated_at = NOW()
		  WHERE supplier_quote_id = $1 AND deleted_at IS NULL`,
		supplierQuoteID,
	)
	return err
}

func (r *TradeRepo) AddProcurementQuoteImage(quoteID, attachmentID int64, caption string, uploadedBy int64) (*model.TradeProcurementQuoteImage, error) {
	var img model.TradeProcurementQuoteImage
	var upBy sql.NullInt64
	if err := r.db.QueryRow(
		`INSERT INTO trade_procurement_quote_images (procurement_quote_id, attachment_id, caption, sort_order, uploaded_by, created_at)
		 VALUES (
		   $1, $2, $3,
		   COALESCE((SELECT MAX(sort_order) + 1 FROM trade_procurement_quote_images WHERE procurement_quote_id = $1), 0),
		   $4, NOW()
		 )
		 ON CONFLICT (procurement_quote_id, attachment_id) DO UPDATE SET
		   caption = CASE WHEN TRIM(EXCLUDED.caption) <> '' THEN EXCLUDED.caption ELSE trade_procurement_quote_images.caption END
		 RETURNING id, procurement_quote_id, attachment_id, caption, sort_order, uploaded_by, created_at`,
		quoteID, attachmentID, strings.TrimSpace(caption), uploadedBy,
	).Scan(
		&img.ID, &img.ProcurementQuoteID, &img.AttachmentID, &img.Caption, &img.SortOrder, &upBy, &img.CreatedAt,
	); err != nil {
		return nil, fmt.Errorf("add procurement quote image: %w", err)
	}
	if upBy.Valid {
		v := upBy.Int64
		img.UploadedBy = &v
	}
	_ = r.db.QueryRow(
		`SELECT COALESCE(content_hash, ''), filename FROM attachments WHERE id = $1`, attachmentID,
	).Scan(&img.ContentHash, &img.Filename)
	_, _ = r.db.Exec(`UPDATE trade_procurement_quotes SET updated_at = NOW() WHERE id = $1`, quoteID)
	return &img, nil
}

func (r *TradeRepo) DeleteProcurementQuoteImage(quoteID, imageID int64) (bool, error) {
	res, err := r.db.Exec(
		`DELETE FROM trade_procurement_quote_images WHERE procurement_quote_id = $1 AND id = $2`,
		quoteID, imageID,
	)
	if err != nil {
		return false, err
	}
	affected, _ := res.RowsAffected()
	if affected > 0 {
		_, _ = r.db.Exec(`UPDATE trade_procurement_quotes SET updated_at = NOW() WHERE id = $1`, quoteID)
		return true, nil
	}
	return false, nil
}

func (r *TradeRepo) ListProcurementQuoteImagesByQuoteIDs(quoteIDs []int64) (map[int64][]model.TradeProcurementQuoteImage, error) {
	result := make(map[int64][]model.TradeProcurementQuoteImage, len(quoteIDs))
	if len(quoteIDs) == 0 {
		return result, nil
	}
	rows, err := r.db.Query(
		`SELECT i.id, i.procurement_quote_id, i.attachment_id, COALESCE(a.content_hash, ''), a.filename,
		        i.caption, i.sort_order, i.uploaded_by, i.created_at
		   FROM trade_procurement_quote_images i
		   JOIN attachments a ON a.id = i.attachment_id
		  WHERE i.procurement_quote_id = ANY($1)
		  ORDER BY i.procurement_quote_id ASC, i.sort_order ASC, i.id ASC`,
		pq.Array(quoteIDs),
	)
	if err != nil {
		return nil, fmt.Errorf("list procurement quote images: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var img model.TradeProcurementQuoteImage
		var upBy sql.NullInt64
		if scanErr := rows.Scan(
			&img.ID, &img.ProcurementQuoteID, &img.AttachmentID, &img.ContentHash, &img.Filename,
			&img.Caption, &img.SortOrder, &upBy, &img.CreatedAt,
		); scanErr != nil {
			return nil, scanErr
		}
		if upBy.Valid {
			v := upBy.Int64
			img.UploadedBy = &v
		}
		result[img.ProcurementQuoteID] = append(result[img.ProcurementQuoteID], img)
	}
	return result, rows.Err()
}

func (r *TradeRepo) ListProcurementQuoteAttachmentRefs(attachmentID int64) ([]ProcurementQuoteAttachmentRef, error) {
	rows, err := r.db.Query(
		`SELECT q.id, q.salesperson_id, q.created_by
		   FROM trade_procurement_quote_images i
		   JOIN trade_procurement_quotes q ON q.id = i.procurement_quote_id
		  WHERE i.attachment_id = $1 AND q.deleted_at IS NULL`,
		attachmentID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	refs := make([]ProcurementQuoteAttachmentRef, 0)
	for rows.Next() {
		var ref ProcurementQuoteAttachmentRef
		if scanErr := rows.Scan(&ref.QuoteID, &ref.SalespersonID, &ref.CreatedBy); scanErr != nil {
			return nil, scanErr
		}
		refs = append(refs, ref)
	}
	return refs, rows.Err()
}
