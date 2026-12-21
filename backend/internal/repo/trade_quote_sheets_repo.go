package repo

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/lib/pq"

	"yaerp/internal/model"
)

type QuoteSheetRawSource struct {
	WorkbookID   int64
	WorkbookName string
	SheetID      int64
	SheetName    string
	UpdatedAt    time.Time
	HasUniver    bool
	CellData     json.RawMessage
	MergeData    json.RawMessage
	Columns      json.RawMessage
	LegacyRows   []QuoteSheetLegacyRow
}

type QuoteSheetLegacyRow struct {
	RowIndex int
	Data     json.RawMessage
}

func scanQuoteSheetBinding(scanner tradeRowScanner) (*model.TradeQuoteSheetBinding, error) {
	var item model.TradeQuoteSheetBinding
	var colMapRaw []byte
	var createdBy sql.NullInt64
	if err := scanner.Scan(
		&item.ID,
		&item.WorkbookID,
		&item.WorkbookName,
		&item.SheetID,
		&item.SheetName,
		&item.Label,
		&item.HeaderRow,
		&colMapRaw,
		&item.SupplierCurrency,
		&item.SalesCurrency,
		&item.Priority,
		&item.Enabled,
		&item.AllowSalesSellPrice,
		&item.AllowSalesCostRef,
		&item.AutoAppendEnabled,
		&createdBy,
		&item.CreatedAt,
		&item.UpdatedAt,
		&item.SheetUpdatedAt,
	); err != nil {
		return nil, err
	}
	if len(colMapRaw) > 0 {
		_ = json.Unmarshal(colMapRaw, &item.ColumnMap)
	}
	if createdBy.Valid {
		v := createdBy.Int64
		item.CreatedBy = &v
	}
	return &item, nil
}

const quoteSheetBindingSelect = `
	SELECT b.id, b.workbook_id, w.name, b.sheet_id, s.name, b.label, b.header_row,
	       b.column_map, b.supplier_currency, b.sales_currency, b.priority, b.enabled,
	       b.allow_sales_sell_price, b.allow_sales_cost_ref, b.auto_append_enabled,
	       b.created_by, b.created_at, b.updated_at, s.updated_at
	FROM trade_quote_sheet_bindings b
	JOIN sheets s ON s.id = b.sheet_id
	JOIN workbooks w ON w.id = s.workbook_id
	WHERE w.deleted_at IS NULL`

func (r *TradeRepo) ListQuoteSheetBindings(onlyEnabled bool) ([]model.TradeQuoteSheetBinding, error) {
	query := quoteSheetBindingSelect
	if onlyEnabled {
		query += ` AND b.enabled = TRUE`
	}
	query += ` ORDER BY b.priority ASC, b.id ASC`

	rows, err := r.db.Query(query)
	if err != nil {
		return nil, fmt.Errorf("list quote sheet bindings: %w", err)
	}
	defer rows.Close()

	items := make([]model.TradeQuoteSheetBinding, 0)
	for rows.Next() {
		item, err := scanQuoteSheetBinding(rows)
		if err != nil {
			return nil, fmt.Errorf("scan quote sheet binding: %w", err)
		}
		items = append(items, *item)
	}
	return items, rows.Err()
}

func (r *TradeRepo) GetQuoteSheetBinding(id int64) (*model.TradeQuoteSheetBinding, error) {
	row := r.db.QueryRow(quoteSheetBindingSelect+` AND b.id = $1`, id)
	item, err := scanQuoteSheetBinding(row)
	if err != nil {
		return nil, err
	}
	return item, nil
}

func (r *TradeRepo) UpsertQuoteSheetBinding(binding *model.TradeQuoteSheetBinding) (*model.TradeQuoteSheetBinding, error) {
	colMapBytes, err := json.Marshal(binding.ColumnMap)
	if err != nil {
		return nil, fmt.Errorf("marshal quote sheet column map: %w", err)
	}
	var id int64
	err = r.db.QueryRow(`
		INSERT INTO trade_quote_sheet_bindings (
			workbook_id, sheet_id, label, header_row, column_map,
			supplier_currency, sales_currency, priority, enabled,
			allow_sales_sell_price, allow_sales_cost_ref, auto_append_enabled,
			created_by, created_at, updated_at
		) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, $11, $12, $13, NOW(), NOW())
		ON CONFLICT (sheet_id) DO UPDATE SET
			workbook_id = EXCLUDED.workbook_id,
			label = EXCLUDED.label,
			header_row = EXCLUDED.header_row,
			column_map = EXCLUDED.column_map,
			supplier_currency = EXCLUDED.supplier_currency,
			sales_currency = EXCLUDED.sales_currency,
			priority = EXCLUDED.priority,
			enabled = EXCLUDED.enabled,
			allow_sales_sell_price = EXCLUDED.allow_sales_sell_price,
			allow_sales_cost_ref = EXCLUDED.allow_sales_cost_ref,
			auto_append_enabled = EXCLUDED.auto_append_enabled,
			updated_at = NOW()
		RETURNING id
	`,
		binding.WorkbookID,
		binding.SheetID,
		binding.Label,
		binding.HeaderRow,
		string(colMapBytes),
		binding.SupplierCurrency,
		binding.SalesCurrency,
		binding.Priority,
		binding.Enabled,
		binding.AllowSalesSellPrice,
		binding.AllowSalesCostRef,
		binding.AutoAppendEnabled,
		binding.CreatedBy,
	).Scan(&id)
	if err != nil {
		return nil, fmt.Errorf("upsert quote sheet binding: %w", err)
	}
	return r.GetQuoteSheetBinding(id)
}

func (r *TradeRepo) UpdateQuoteSheetBinding(binding *model.TradeQuoteSheetBinding) (*model.TradeQuoteSheetBinding, error) {
	colMapBytes, err := json.Marshal(binding.ColumnMap)
	if err != nil {
		return nil, fmt.Errorf("marshal quote sheet column map: %w", err)
	}
	result, err := r.db.Exec(`
		UPDATE trade_quote_sheet_bindings
		SET label = $1,
		    header_row = $2,
		    column_map = $3::jsonb,
		    supplier_currency = $4,
		    sales_currency = $5,
		    priority = $6,
		    enabled = $7,
		    allow_sales_sell_price = $8,
		    allow_sales_cost_ref = $9,
		    auto_append_enabled = $10,
		    updated_at = NOW()
		WHERE id = $11
	`,
		binding.Label,
		binding.HeaderRow,
		string(colMapBytes),
		binding.SupplierCurrency,
		binding.SalesCurrency,
		binding.Priority,
		binding.Enabled,
		binding.AllowSalesSellPrice,
		binding.AllowSalesCostRef,
		binding.AutoAppendEnabled,
		binding.ID,
	)
	if err != nil {
		return nil, fmt.Errorf("update quote sheet binding: %w", err)
	}
	affected, _ := result.RowsAffected()
	if affected == 0 {
		return nil, sql.ErrNoRows
	}
	return r.GetQuoteSheetBinding(binding.ID)
}

func (r *TradeRepo) DeleteQuoteSheetBinding(id int64) error {
	result, err := r.db.Exec(`DELETE FROM trade_quote_sheet_bindings WHERE id = $1`, id)
	if err != nil {
		return fmt.Errorf("delete quote sheet binding: %w", err)
	}
	affected, _ := result.RowsAffected()
	if affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *TradeRepo) ListQuoteSheetCandidates(search string, limit int) ([]model.TradeQuoteSheetCandidateWorkbook, error) {
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	trimmed := strings.TrimSpace(search)
	pattern := "%" + strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(trimmed) + "%"

	wbRows, err := r.db.Query(`
		SELECT w.id, w.name, COALESCE(u.username, ''), w.updated_at
		FROM workbooks w
		LEFT JOIN users u ON u.id = w.owner_id
		WHERE w.deleted_at IS NULL
		  AND ($1 = '' OR w.name ILIKE $2 OR EXISTS (
		      SELECT 1 FROM sheets s2 WHERE s2.workbook_id = w.id AND s2.name ILIKE $2
		  ))
		ORDER BY w.updated_at DESC, w.id DESC
		LIMIT $3
	`, trimmed, pattern, limit)
	if err != nil {
		return nil, fmt.Errorf("list quote sheet candidate workbooks: %w", err)
	}
	defer wbRows.Close()

	workbooks := make([]model.TradeQuoteSheetCandidateWorkbook, 0)
	indexByID := make(map[int64]int)
	wbIDs := make([]int64, 0)
	for wbRows.Next() {
		var wb model.TradeQuoteSheetCandidateWorkbook
		if err := wbRows.Scan(&wb.WorkbookID, &wb.WorkbookName, &wb.OwnerName, &wb.UpdatedAt); err != nil {
			return nil, fmt.Errorf("scan candidate workbook: %w", err)
		}
		wb.Sheets = make([]model.TradeQuoteSheetCandidateSheet, 0)
		indexByID[wb.WorkbookID] = len(workbooks)
		wbIDs = append(wbIDs, wb.WorkbookID)
		workbooks = append(workbooks, wb)
	}
	if err := wbRows.Err(); err != nil {
		return nil, err
	}
	if len(wbIDs) == 0 {
		return workbooks, nil
	}

	sheetRows, err := r.db.Query(`
		SELECT s.id, s.workbook_id, s.name, s.sort_order, s.updated_at, COALESCE(b.id, 0)
		FROM sheets s
		LEFT JOIN trade_quote_sheet_bindings b ON b.sheet_id = s.id
		WHERE s.workbook_id = ANY($1)
		ORDER BY s.workbook_id ASC, s.sort_order ASC, s.id ASC
	`, pq.Array(wbIDs))
	if err != nil {
		return nil, fmt.Errorf("list candidate sheets: %w", err)
	}
	defer sheetRows.Close()

	for sheetRows.Next() {
		var s model.TradeQuoteSheetCandidateSheet
		var wbID int64
		var bindingID int64
		if err := sheetRows.Scan(&s.SheetID, &wbID, &s.SheetName, &s.SortOrder, &s.UpdatedAt, &bindingID); err != nil {
			return nil, fmt.Errorf("scan candidate sheet: %w", err)
		}
		if bindingID > 0 {
			s.Bound = true
			s.BindingID = bindingID
		}
		if idx, ok := indexByID[wbID]; ok {
			workbooks[idx].Sheets = append(workbooks[idx].Sheets, s)
		}
	}
	if err := sheetRows.Err(); err != nil {
		return nil, err
	}

	filtered := make([]model.TradeQuoteSheetCandidateWorkbook, 0, len(workbooks))
	for _, wb := range workbooks {
		if len(wb.Sheets) > 0 {
			filtered = append(filtered, wb)
		}
	}
	return filtered, nil
}

// LoadSheetRawForQuoteIndex loads only cellData & mergeData (skipping heavy
// univerStyles) for fast in-memory indexing, falling back to legacy rows table
// when no Univer snapshot is present.
func (r *TradeRepo) LoadSheetRawForQuoteIndex(sheetID int64) (*QuoteSheetRawSource, error) {
	var src QuoteSheetRawSource
	var cellData []byte
	var mergeData []byte
	var columns []byte
	err := r.db.QueryRow(`
		SELECT w.id, w.name, s.id, s.name, s.updated_at,
		       (jsonb_typeof(s.config -> 'univerSheetData') = 'object') AS has_univer,
		       COALESCE(s.config #> '{univerSheetData,cellData}', '{}'::jsonb)::text,
		       COALESCE(s.config #> '{univerSheetData,mergeData}', '[]'::jsonb)::text,
		       COALESCE(s.columns, '[]'::jsonb)::text
		FROM sheets s
		JOIN workbooks w ON w.id = s.workbook_id
		WHERE s.id = $1 AND w.deleted_at IS NULL
	`, sheetID).Scan(
		&src.WorkbookID,
		&src.WorkbookName,
		&src.SheetID,
		&src.SheetName,
		&src.UpdatedAt,
		&src.HasUniver,
		&cellData,
		&mergeData,
		&columns,
	)
	if err != nil {
		return nil, err
	}
	src.CellData = json.RawMessage(cellData)
	src.MergeData = json.RawMessage(mergeData)
	src.Columns = json.RawMessage(columns)

	if !src.HasUniver {
		rows, err := r.db.Query(`
			SELECT row_index, COALESCE(data, '{}'::jsonb)::text
			FROM rows
			WHERE sheet_id = $1
			ORDER BY row_index ASC
		`, sheetID)
		if err != nil {
			return nil, fmt.Errorf("load legacy rows for quote index: %w", err)
		}
		defer rows.Close()
		for rows.Next() {
			var lr QuoteSheetLegacyRow
			var dataBytes []byte
			if err := rows.Scan(&lr.RowIndex, &dataBytes); err != nil {
				return nil, fmt.Errorf("scan legacy row: %w", err)
			}
			lr.Data = json.RawMessage(dataBytes)
			src.LegacyRows = append(src.LegacyRows, lr)
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}
	}
	return &src, nil
}
