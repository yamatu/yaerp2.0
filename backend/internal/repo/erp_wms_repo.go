package repo

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"yaerp/internal/model"
)

type ERPWMSRepo struct {
	db *sql.DB
}

func NewERPWMSRepo(db *sql.DB) *ERPWMSRepo {
	return &ERPWMSRepo{db: db}
}

func (r *ERPWMSRepo) DB() *sql.DB {
	return r.db
}

func (r *ERPWMSRepo) executor(tx *sql.Tx) sqlExecutor {
	if tx != nil {
		return tx
	}
	return r.db
}

// ============================================================================
// Advisory Transaction Locking (Sorted Ascending to Prevent Deadlocks)
// ============================================================================

// AcquireItemAdvisoryLocksTx deduplicates and sorts itemIDs ascending, then
// executes pg_advisory_xact_lock(880001, item_id) inside tx before any bin/ledger update.
func (r *ERPWMSRepo) AcquireItemAdvisoryLocksTx(ctx context.Context, tx *sql.Tx, itemIDs []int64) error {
	if tx == nil || len(itemIDs) == 0 {
		return nil
	}
	uniq := make([]int64, 0, len(itemIDs))
	seen := make(map[int64]struct{}, len(itemIDs))
	for _, id := range itemIDs {
		if id <= 0 {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		uniq = append(uniq, id)
	}
	sort.Slice(uniq, func(i, j int) bool { return uniq[i] < uniq[j] })
	for _, id := range uniq {
		if _, err := tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock($1, $2)`, int64(model.WMSAdvisoryLockNamespace), id); err != nil {
			return fmt.Errorf("acquire wms advisory lock item %d: %w", id, err)
		}
	}
	return nil
}

// ============================================================================
// Summary & KPIs
// ============================================================================

func (r *ERPWMSRepo) GetSummary(ctx context.Context) (*model.WMSSummary, error) {
	var s model.WMSSummary
	if err := r.db.QueryRowContext(ctx, `
		SELECT
			(SELECT COUNT(*) FROM erp_items),
			(SELECT COUNT(*) FROM erp_items WHERE status = 'active'),
			(SELECT COUNT(*) FROM erp_warehouses WHERE is_active = TRUE AND is_group = FALSE),
			COALESCE((SELECT SUM(actual_qty) FROM erp_stock_bins), 0),
			COALESCE((SELECT SUM(stock_value) FROM erp_stock_bins), 0),
			(SELECT COUNT(*)
			 FROM erp_items i
			 LEFT JOIN (
				SELECT b.item_id, COALESCE(SUM(b.projected_qty), 0) AS total_proj
				FROM erp_stock_bins b
				JOIN erp_warehouses w ON w.id = b.warehouse_id AND w.is_rejected_warehouse = FALSE
				GROUP BY b.item_id
			 ) agg ON agg.item_id = i.id
			 WHERE i.status = 'active' AND i.is_stock_item = TRUE AND i.reorder_level > 0
			   AND COALESCE(agg.total_proj, 0) <= i.reorder_level),
			(SELECT COUNT(*) FROM erp_stock_batches
			 WHERE status = 'active' AND expiry_date IS NOT NULL
			   AND expiry_date <= CURRENT_DATE + INTERVAL '30 days'),
			(SELECT COUNT(*) FROM erp_stock_entries
			 WHERE doc_status = 'submitted'
			   AND (purpose = 'in_transit_transfer' OR add_to_transit = TRUE)
			   AND transit_completed = FALSE),
			(SELECT COUNT(*) FROM erp_stock_entries WHERE doc_status = 'draft')
	`).Scan(
		&s.TotalItems, &s.ActiveItems, &s.TotalWarehouses,
		&s.TotalStockQty, &s.TotalStockValue,
		&s.LowStockCount, &s.ExpiringBatchCount,
		&s.PendingTransitCount, &s.DraftEntriesCount,
	); err != nil {
		return nil, fmt.Errorf("wms summary: %w", err)
	}
	return &s, nil
}

// ============================================================================
// Item Groups
// ============================================================================

func (r *ERPWMSRepo) ListItemGroups(ctx context.Context) ([]model.ERPItemGroup, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT g.id, g.code, g.name, g.parent_id, g.is_group, g.description, g.sort_order,
		       (SELECT COUNT(*) FROM erp_items i WHERE i.item_group_id = g.id) AS item_count,
		       g.created_at, g.updated_at
		FROM erp_item_groups g
		ORDER BY g.sort_order ASC, g.id ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]model.ERPItemGroup, 0)
	for rows.Next() {
		var g model.ERPItemGroup
		var parentID sql.NullInt64
		if err := rows.Scan(&g.ID, &g.Code, &g.Name, &parentID, &g.IsGroup, &g.Description, &g.SortOrder, &g.ItemCount, &g.CreatedAt, &g.UpdatedAt); err != nil {
			return nil, err
		}
		if parentID.Valid {
			v := parentID.Int64
			g.ParentID = &v
		}
		out = append(out, g)
	}
	return out, rows.Err()
}

func (r *ERPWMSRepo) CreateItemGroup(ctx context.Context, g *model.ERPItemGroup) (*model.ERPItemGroup, error) {
	var parentID sql.NullInt64
	err := r.db.QueryRowContext(ctx, `
		INSERT INTO erp_item_groups (code, name, parent_id, is_group, description, sort_order)
		VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING id, code, name, parent_id, is_group, description, sort_order, created_at, updated_at
	`, g.Code, g.Name, wmsNullInt64Ptr(g.ParentID), g.IsGroup, g.Description, g.SortOrder).Scan(
		&g.ID, &g.Code, &g.Name, &parentID, &g.IsGroup, &g.Description, &g.SortOrder, &g.CreatedAt, &g.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	if parentID.Valid {
		v := parentID.Int64
		g.ParentID = &v
	}
	return g, nil
}

func (r *ERPWMSRepo) UpdateItemGroup(ctx context.Context, id int64, g *model.ERPItemGroup) (*model.ERPItemGroup, error) {
	var parentID sql.NullInt64
	err := r.db.QueryRowContext(ctx, `
		UPDATE erp_item_groups
		SET code = $1, name = $2, parent_id = $3, is_group = $4, description = $5, sort_order = $6, updated_at = NOW()
		WHERE id = $7
		RETURNING id, code, name, parent_id, is_group, description, sort_order, created_at, updated_at
	`, g.Code, g.Name, wmsNullInt64Ptr(g.ParentID), g.IsGroup, g.Description, g.SortOrder, id).Scan(
		&g.ID, &g.Code, &g.Name, &parentID, &g.IsGroup, &g.Description, &g.SortOrder, &g.CreatedAt, &g.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	if parentID.Valid {
		v := parentID.Int64
		g.ParentID = &v
	}
	return g, nil
}

func (r *ERPWMSRepo) DeleteItemGroup(ctx context.Context, id int64) error {
	res, err := r.db.ExecContext(ctx, `DELETE FROM erp_item_groups WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// ============================================================================
// Warehouses
// ============================================================================

func (r *ERPWMSRepo) ListWarehouses(ctx context.Context, warehouseType string, activeOnly bool) ([]model.ERPWarehouse, error) {
	where := []string{"1=1"}
	args := []any{}
	idx := 1
	if strings.TrimSpace(warehouseType) != "" {
		where = append(where, fmt.Sprintf("w.warehouse_type = $%d", idx))
		args = append(args, strings.TrimSpace(warehouseType))
		idx++
	}
	if activeOnly {
		where = append(where, "w.is_active = TRUE")
	}

	query := fmt.Sprintf(`
		SELECT w.id, w.code, w.name, w.parent_id, w.is_group, w.warehouse_type,
		       w.is_rejected_warehouse, w.default_transit_warehouse_id, w.supplier_id,
		       w.branch_id, w.address, w.contact_name, w.phone, w.manager_user_id,
		       COALESCE(u.username, ''), w.is_active, w.notes,
		       COALESCE(agg.sku_cnt, 0), COALESCE(agg.total_qty, 0), COALESCE(agg.total_val, 0),
		       w.created_at, w.updated_at
		FROM erp_warehouses w
		LEFT JOIN users u ON u.id = w.manager_user_id
		LEFT JOIN (
			SELECT warehouse_id,
			       COUNT(*) FILTER (WHERE actual_qty <> 0) AS sku_cnt,
			       COALESCE(SUM(actual_qty), 0) AS total_qty,
			       COALESCE(SUM(stock_value), 0) AS total_val
			FROM erp_stock_bins
			GROUP BY warehouse_id
		) agg ON agg.warehouse_id = w.id
		WHERE %s
		ORDER BY w.id ASC
	`, strings.Join(where, " AND "))

	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]model.ERPWarehouse, 0)
	for rows.Next() {
		w, err := scanWarehouseRow(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *w)
	}
	return out, rows.Err()
}

func (r *ERPWMSRepo) GetWarehouseByID(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPWarehouse, error) {
	ex := r.executor(tx)
	row := ex.QueryRowContext(ctx, `
		SELECT w.id, w.code, w.name, w.parent_id, w.is_group, w.warehouse_type,
		       w.is_rejected_warehouse, w.default_transit_warehouse_id, w.supplier_id,
		       w.branch_id, w.address, w.contact_name, w.phone, w.manager_user_id,
		       COALESCE(u.username, ''), w.is_active, w.notes,
		       0, 0, 0, w.created_at, w.updated_at
		FROM erp_warehouses w
		LEFT JOIN users u ON u.id = w.manager_user_id
		WHERE w.id = $1
	`, id)
	return scanWarehouseRow(row)
}

func (r *ERPWMSRepo) GetWarehouseByCode(ctx context.Context, tx *sql.Tx, code string) (*model.ERPWarehouse, error) {
	ex := r.executor(tx)
	row := ex.QueryRowContext(ctx, `
		SELECT w.id, w.code, w.name, w.parent_id, w.is_group, w.warehouse_type,
		       w.is_rejected_warehouse, w.default_transit_warehouse_id, w.supplier_id,
		       w.branch_id, w.address, w.contact_name, w.phone, w.manager_user_id,
		       COALESCE(u.username, ''), w.is_active, w.notes,
		       0, 0, 0, w.created_at, w.updated_at
		FROM erp_warehouses w
		LEFT JOIN users u ON u.id = w.manager_user_id
		WHERE w.code = $1
	`, code)
	return scanWarehouseRow(row)
}

func (r *ERPWMSRepo) CreateWarehouse(ctx context.Context, w *model.ERPWarehouse) (*model.ERPWarehouse, error) {
	var id int64
	err := r.db.QueryRowContext(ctx, `
		INSERT INTO erp_warehouses (
			code, name, parent_id, is_group, warehouse_type, is_rejected_warehouse,
			default_transit_warehouse_id, supplier_id, branch_id, address,
			contact_name, phone, manager_user_id, is_active, notes
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
		RETURNING id
	`, w.Code, w.Name, wmsNullInt64Ptr(w.ParentID), w.IsGroup, w.WarehouseType, w.IsRejectedWarehouse,
		wmsNullInt64Ptr(w.DefaultTransitWarehouseID), wmsNullInt64Ptr(w.SupplierID), wmsNullInt64Ptr(w.BranchID),
		w.Address, w.ContactName, w.Phone, wmsNullInt64Ptr(w.ManagerUserID), w.IsActive, w.Notes,
	).Scan(&id)
	if err != nil {
		return nil, err
	}
	return r.GetWarehouseByID(ctx, nil, id)
}

func (r *ERPWMSRepo) UpdateWarehouse(ctx context.Context, id int64, w *model.ERPWarehouse) (*model.ERPWarehouse, error) {
	res, err := r.db.ExecContext(ctx, `
		UPDATE erp_warehouses
		SET code = $1, name = $2, parent_id = $3, is_group = $4, warehouse_type = $5,
		    is_rejected_warehouse = $6, default_transit_warehouse_id = $7, supplier_id = $8,
		    branch_id = $9, address = $10, contact_name = $11, phone = $12,
		    manager_user_id = $13, is_active = $14, notes = $15, updated_at = NOW()
		WHERE id = $16
	`, w.Code, w.Name, wmsNullInt64Ptr(w.ParentID), w.IsGroup, w.WarehouseType, w.IsRejectedWarehouse,
		wmsNullInt64Ptr(w.DefaultTransitWarehouseID), wmsNullInt64Ptr(w.SupplierID), wmsNullInt64Ptr(w.BranchID),
		w.Address, w.ContactName, w.Phone, wmsNullInt64Ptr(w.ManagerUserID), w.IsActive, w.Notes, id,
	)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	return r.GetWarehouseByID(ctx, nil, id)
}

func (r *ERPWMSRepo) DeleteWarehouse(ctx context.Context, id int64) error {
	var ledgerCount int64
	if err := r.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM erp_stock_ledger WHERE warehouse_id = $1`, id).Scan(&ledgerCount); err != nil {
		return err
	}
	if ledgerCount > 0 {
		_, err := r.db.ExecContext(ctx, `UPDATE erp_warehouses SET is_active = FALSE, updated_at = NOW() WHERE id = $1`, id)
		return err
	}
	res, err := r.db.ExecContext(ctx, `DELETE FROM erp_warehouses WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

type wmsRowScanner interface {
	Scan(dest ...any) error
}

func scanWarehouseRow(s wmsRowScanner) (*model.ERPWarehouse, error) {
	var w model.ERPWarehouse
	var parentID, transitID, supplierID, branchID, managerID sql.NullInt64
	if err := s.Scan(
		&w.ID, &w.Code, &w.Name, &parentID, &w.IsGroup, &w.WarehouseType,
		&w.IsRejectedWarehouse, &transitID, &supplierID,
		&branchID, &w.Address, &w.ContactName, &w.Phone, &managerID,
		&w.ManagerName, &w.IsActive, &w.Notes,
		&w.TotalSKUCount, &w.TotalActualQty, &w.TotalStockValue,
		&w.CreatedAt, &w.UpdatedAt,
	); err != nil {
		return nil, err
	}
	w.ParentID = wmsFromNullInt64(parentID)
	w.DefaultTransitWarehouseID = wmsFromNullInt64(transitID)
	w.SupplierID = wmsFromNullInt64(supplierID)
	w.BranchID = wmsFromNullInt64(branchID)
	w.ManagerUserID = wmsFromNullInt64(managerID)
	return &w, nil
}

// ============================================================================
// Item Master & Party Codes & Sync from Trade
// ============================================================================

const itemSelectSQL = `
	SELECT i.id, i.item_code, i.item_name, i.item_name_en, i.item_group_id, COALESCE(g.name, ''),
	       i.specification, i.description, i.stock_uom, i.purchase_uom, i.sales_uom,
	       COALESCE(i.uom_conversions, '[]'::jsonb), i.is_stock_item, i.is_sales_item,
	       i.is_purchase_item, i.is_bundle, i.is_subcontracted, i.default_drop_ship,
	       i.valuation_method, i.standard_cost, i.valuation_rate, i.default_sell_price,
	       i.currency, i.safety_stock, i.reorder_level, i.reorder_qty, i.lead_time_days,
	       i.min_order_qty, i.has_batch_no, i.has_expiry_date, i.has_serial_no, i.warranty_days,
	       i.weight_kg, i.hs_code, i.barcode, i.default_warehouse_id, COALESCE(w.name, ''),
	       i.default_supplier_id, COALESCE(sup.name, ''), i.image_url, i.status, i.notes,
	       COALESCE(i.custom_fields, '{}'::jsonb),
	       COALESCE(agg.actual_qty, 0), COALESCE(agg.projected_qty, 0), COALESCE(agg.stock_value, 0),
	       i.created_by, i.created_at, i.updated_at
	FROM erp_items i
	LEFT JOIN erp_item_groups g ON g.id = i.item_group_id
	LEFT JOIN erp_warehouses w ON w.id = i.default_warehouse_id
	LEFT JOIN trade_suppliers sup ON sup.id = i.default_supplier_id
	LEFT JOIN (
		SELECT item_id,
		       COALESCE(SUM(actual_qty), 0) AS actual_qty,
		       COALESCE(SUM(projected_qty), 0) AS projected_qty,
		       COALESCE(SUM(stock_value), 0) AS stock_value
		FROM erp_stock_bins
		GROUP BY item_id
	) agg ON agg.item_id = i.id
`

func scanItemRow(s wmsRowScanner) (*model.ERPItem, error) {
	var it model.ERPItem
	var groupID, whID, supID, createdBy sql.NullInt64
	var uomConvRaw, cfRaw []byte
	if err := s.Scan(
		&it.ID, &it.ItemCode, &it.ItemName, &it.ItemNameEN, &groupID, &it.ItemGroupName,
		&it.Specification, &it.Description, &it.StockUOM, &it.PurchaseUOM, &it.SalesUOM,
		&uomConvRaw, &it.IsStockItem, &it.IsSalesItem,
		&it.IsPurchaseItem, &it.IsBundle, &it.IsSubcontracted, &it.DefaultDropShip,
		&it.ValuationMethod, &it.StandardCost, &it.ValuationRate, &it.DefaultSellPrice,
		&it.Currency, &it.SafetyStock, &it.ReorderLevel, &it.ReorderQty, &it.LeadTimeDays,
		&it.MinOrderQty, &it.HasBatchNo, &it.HasExpiryDate, &it.HasSerialNo, &it.WarrantyDays,
		&it.WeightKG, &it.HSCode, &it.Barcode, &whID, &it.DefaultWarehouseName,
		&supID, &it.DefaultSupplierName, &it.ImageURL, &it.Status, &it.Notes,
		&cfRaw, &it.TotalActualQty, &it.TotalProjectedQty, &it.TotalStockValue,
		&createdBy, &it.CreatedAt, &it.UpdatedAt,
	); err != nil {
		return nil, err
	}
	it.ItemGroupID = wmsFromNullInt64(groupID)
	it.DefaultWarehouseID = wmsFromNullInt64(whID)
	it.DefaultSupplierID = wmsFromNullInt64(supID)
	it.CreatedBy = wmsFromNullInt64(createdBy)
	it.UOMConversions = []model.ERPItemUOMConversion{}
	if len(uomConvRaw) > 0 {
		_ = json.Unmarshal(uomConvRaw, &it.UOMConversions)
	}
	it.CustomFields = map[string]any{}
	if len(cfRaw) > 0 {
		_ = json.Unmarshal(cfRaw, &it.CustomFields)
	}
	return &it, nil
}

func (r *ERPWMSRepo) ListItems(ctx context.Context, f model.ERPItemFilter) ([]model.ERPItem, int64, error) {
	where := []string{"1=1"}
	args := []any{}
	idx := 1
	if q := strings.TrimSpace(f.Query); q != "" {
		like := "%" + q + "%"
		where = append(where, fmt.Sprintf("(i.item_code ILIKE $%d OR i.item_name ILIKE $%d OR i.item_name_en ILIKE $%d OR i.specification ILIKE $%d OR i.barcode ILIKE $%d)", idx, idx, idx, idx, idx))
		args = append(args, like)
		idx++
	}
	if f.ItemGroupID != nil && *f.ItemGroupID > 0 {
		where = append(where, fmt.Sprintf("i.item_group_id = $%d", idx))
		args = append(args, *f.ItemGroupID)
		idx++
	}
	if st := strings.TrimSpace(f.Status); st != "" {
		where = append(where, fmt.Sprintf("i.status = $%d", idx))
		args = append(args, st)
		idx++
	}
	if f.IsStockItem != nil {
		where = append(where, fmt.Sprintf("i.is_stock_item = $%d", idx))
		args = append(args, *f.IsStockItem)
		idx++
	}
	if f.IsBundle != nil {
		where = append(where, fmt.Sprintf("i.is_bundle = $%d", idx))
		args = append(args, *f.IsBundle)
		idx++
	}
	whereClause := strings.Join(where, " AND ")

	var total int64
	if err := r.db.QueryRowContext(ctx, "SELECT COUNT(*) FROM erp_items i WHERE "+whereClause, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	page, size := wmsNormalizePageSize(f.Page, f.Size, 20, 200)
	offset := (page - 1) * size
	query := itemSelectSQL + " WHERE " + whereClause + fmt.Sprintf(" ORDER BY i.updated_at DESC, i.id DESC LIMIT $%d OFFSET $%d", idx, idx+1)
	args = append(args, size, offset)

	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := make([]model.ERPItem, 0, size)
	for rows.Next() {
		it, err := scanItemRow(rows)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, *it)
	}
	return out, total, rows.Err()
}

func (r *ERPWMSRepo) GetItemByID(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPItem, error) {
	ex := r.executor(tx)
	row := ex.QueryRowContext(ctx, itemSelectSQL+" WHERE i.id = $1", id)
	return scanItemRow(row)
}

func (r *ERPWMSRepo) GetItemByCode(ctx context.Context, tx *sql.Tx, code string) (*model.ERPItem, error) {
	ex := r.executor(tx)
	row := ex.QueryRowContext(ctx, itemSelectSQL+" WHERE UPPER(i.item_code) = UPPER($1)", code)
	return scanItemRow(row)
}

func (r *ERPWMSRepo) CreateItemTx(ctx context.Context, tx *sql.Tx, it *model.ERPItem) (*model.ERPItem, error) {
	ex := r.executor(tx)
	uomConvRaw, _ := json.Marshal(it.UOMConversions)
	if len(uomConvRaw) == 0 || string(uomConvRaw) == "null" {
		uomConvRaw = []byte("[]")
	}
	cfRaw, _ := json.Marshal(it.CustomFields)
	if len(cfRaw) == 0 || string(cfRaw) == "null" {
		cfRaw = []byte("{}")
	}
	var id int64
	err := ex.QueryRowContext(ctx, `
		INSERT INTO erp_items (
			item_code, item_name, item_name_en, item_group_id, specification, description,
			stock_uom, purchase_uom, sales_uom, uom_conversions,
			is_stock_item, is_sales_item, is_purchase_item, is_bundle, is_subcontracted, default_drop_ship,
			valuation_method, standard_cost, valuation_rate, default_sell_price, currency,
			safety_stock, reorder_level, reorder_qty, lead_time_days, min_order_qty,
			has_batch_no, has_expiry_date, has_serial_no, warranty_days,
			weight_kg, hs_code, barcode, default_warehouse_id, default_supplier_id,
			image_url, status, notes, custom_fields, created_by
		) VALUES (
			$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,
			$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,
			$22,$23,$24,$25,$26,$27,$28,$29,$30,
			$31,$32,$33,$34,$35,$36,$37,$38,$39,$40
		) RETURNING id
	`,
		it.ItemCode, it.ItemName, it.ItemNameEN, wmsNullInt64Ptr(it.ItemGroupID), it.Specification, it.Description,
		it.StockUOM, it.PurchaseUOM, it.SalesUOM, uomConvRaw,
		it.IsStockItem, it.IsSalesItem, it.IsPurchaseItem, it.IsBundle, it.IsSubcontracted, it.DefaultDropShip,
		it.ValuationMethod, it.StandardCost, it.ValuationRate, it.DefaultSellPrice, it.Currency,
		it.SafetyStock, it.ReorderLevel, it.ReorderQty, it.LeadTimeDays, it.MinOrderQty,
		it.HasBatchNo, it.HasExpiryDate, it.HasSerialNo, it.WarrantyDays,
		it.WeightKG, it.HSCode, it.Barcode, wmsNullInt64Ptr(it.DefaultWarehouseID), wmsNullInt64Ptr(it.DefaultSupplierID),
		it.ImageURL, it.Status, it.Notes, cfRaw, wmsNullInt64Ptr(it.CreatedBy),
	).Scan(&id)
	if err != nil {
		return nil, err
	}
	return r.GetItemByID(ctx, tx, id)
}

func (r *ERPWMSRepo) UpdateItem(ctx context.Context, id int64, it *model.ERPItem) (*model.ERPItem, error) {
	uomConvRaw, _ := json.Marshal(it.UOMConversions)
	if len(uomConvRaw) == 0 || string(uomConvRaw) == "null" {
		uomConvRaw = []byte("[]")
	}
	cfRaw, _ := json.Marshal(it.CustomFields)
	if len(cfRaw) == 0 || string(cfRaw) == "null" {
		cfRaw = []byte("{}")
	}
	res, err := r.db.ExecContext(ctx, `
		UPDATE erp_items SET
			item_code = $1, item_name = $2, item_name_en = $3, item_group_id = $4,
			specification = $5, description = $6, stock_uom = $7, purchase_uom = $8, sales_uom = $9,
			uom_conversions = $10, is_stock_item = $11, is_sales_item = $12, is_purchase_item = $13,
			is_bundle = $14, is_subcontracted = $15, default_drop_ship = $16, valuation_method = $17,
			standard_cost = $18, valuation_rate = $19, default_sell_price = $20, currency = $21,
			safety_stock = $22, reorder_level = $23, reorder_qty = $24, lead_time_days = $25,
			min_order_qty = $26, has_batch_no = $27, has_expiry_date = $28, has_serial_no = $29,
			warranty_days = $30, weight_kg = $31, hs_code = $32, barcode = $33,
			default_warehouse_id = $34, default_supplier_id = $35, image_url = $36, status = $37,
			notes = $38, custom_fields = $39, updated_at = NOW()
		WHERE id = $40
	`,
		it.ItemCode, it.ItemName, it.ItemNameEN, wmsNullInt64Ptr(it.ItemGroupID),
		it.Specification, it.Description, it.StockUOM, it.PurchaseUOM, it.SalesUOM,
		uomConvRaw, it.IsStockItem, it.IsSalesItem, it.IsPurchaseItem,
		it.IsBundle, it.IsSubcontracted, it.DefaultDropShip, it.ValuationMethod,
		it.StandardCost, it.ValuationRate, it.DefaultSellPrice, it.Currency,
		it.SafetyStock, it.ReorderLevel, it.ReorderQty, it.LeadTimeDays,
		it.MinOrderQty, it.HasBatchNo, it.HasExpiryDate, it.HasSerialNo,
		it.WarrantyDays, it.WeightKG, it.HSCode, it.Barcode,
		wmsNullInt64Ptr(it.DefaultWarehouseID), wmsNullInt64Ptr(it.DefaultSupplierID), it.ImageURL, it.Status,
		it.Notes, cfRaw, id,
	)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	return r.GetItemByID(ctx, nil, id)
}

func (r *ERPWMSRepo) UpdateItemValuationRateTx(ctx context.Context, tx *sql.Tx, itemID int64, valuationRate float64) error {
	ex := r.executor(tx)
	_, err := ex.ExecContext(ctx, `UPDATE erp_items SET valuation_rate = $1, updated_at = NOW() WHERE id = $2`, valuationRate, itemID)
	return err
}

func (r *ERPWMSRepo) DeleteOrArchiveItem(ctx context.Context, id int64) (archived bool, err error) {
	var ledgerCount int64
	if err := r.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM erp_stock_ledger WHERE item_id = $1`, id).Scan(&ledgerCount); err != nil {
		return false, err
	}
	if ledgerCount > 0 {
		res, err := r.db.ExecContext(ctx, `UPDATE erp_items SET status = 'archived', updated_at = NOW() WHERE id = $1`, id)
		if err != nil {
			return false, err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return false, sql.ErrNoRows
		}
		return true, nil
	}
	res, err := r.db.ExecContext(ctx, `DELETE FROM erp_items WHERE id = $1`, id)
	if err != nil {
		return false, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return false, sql.ErrNoRows
	}
	return false, nil
}

// Item Party Codes
func (r *ERPWMSRepo) ListItemPartyCodes(ctx context.Context, itemID int64) ([]model.ERPItemPartyCode, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT id, item_id, party_type, party_id, party_name, party_sku, party_item_name, notes, created_at, updated_at
		FROM erp_item_party_codes
		WHERE item_id = $1
		ORDER BY party_type ASC, id ASC
	`, itemID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]model.ERPItemPartyCode, 0)
	for rows.Next() {
		var pc model.ERPItemPartyCode
		if err := rows.Scan(&pc.ID, &pc.ItemID, &pc.PartyType, &pc.PartyID, &pc.PartyName, &pc.PartySKU, &pc.PartyItemName, &pc.Notes, &pc.CreatedAt, &pc.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, pc)
	}
	return out, rows.Err()
}

func (r *ERPWMSRepo) CreateItemPartyCode(ctx context.Context, pc *model.ERPItemPartyCode) (*model.ERPItemPartyCode, error) {
	err := r.db.QueryRowContext(ctx, `
		INSERT INTO erp_item_party_codes (item_id, party_type, party_id, party_name, party_sku, party_item_name, notes)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		RETURNING id, created_at, updated_at
	`, pc.ItemID, pc.PartyType, pc.PartyID, pc.PartyName, pc.PartySKU, pc.PartyItemName, pc.Notes).Scan(&pc.ID, &pc.CreatedAt, &pc.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return pc, nil
}

func (r *ERPWMSRepo) DeleteItemPartyCode(ctx context.Context, itemID, codeID int64) error {
	res, err := r.db.ExecContext(ctx, `DELETE FROM erp_item_party_codes WHERE id = $1 AND item_id = $2`, codeID, itemID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// TradeItemCandidate represents a deduplicated SKU extracted from trade_order_items & trade_supplier_quotes.
type TradeItemCandidate struct {
	SKU           string
	ProductName   string
	Specification string
	Unit          string
	HSCode        string
	WeightKG      float64
	PurchasePrice float64
	QuotedPrice   float64
	Currency      string
	SupplierID    *int64
	ImageURL      string
}

func (r *ERPWMSRepo) ListTradeItemCandidates(ctx context.Context, limit int) ([]TradeItemCandidate, error) {
	if limit <= 0 || limit > 1000 {
		limit = 500
	}
	rows, err := r.db.QueryContext(ctx, `
		SELECT DISTINCT ON (UPPER(TRIM(toi.sku)))
			UPPER(TRIM(toi.sku)) AS norm_sku,
			COALESCE(NULLIF(TRIM(toi.product_name), ''), UPPER(TRIM(toi.sku))) AS product_name,
			COALESCE(toi.specification, ''),
			COALESCE(NULLIF(TRIM(toi.unit), ''), 'PCS'),
			COALESCE(toi.hs_code, ''),
			COALESCE(NULLIF(toi.weight_kg, 0), NULLIF(sq.weight_kg, 0), NULLIF(toi.gross_weight, 0), toi.net_weight, 0) AS weight_kg,
			COALESCE(NULLIF(sq.unit_price, 0), toi.purchase_price, 0) AS purchase_price,
			COALESCE(NULLIF(toi.quoted_price, 0), NULLIF(sq.quoted_unit_price, 0), toi.target_price, 0) AS quoted_price,
			COALESCE(NULLIF(TRIM(sq.currency), ''), NULLIF(TRIM(toi.purchase_currency), ''), 'CNY') AS currency,
			COALESCE(sq.supplier_id, sup.id) AS supplier_id,
			COALESCE(img.image_url, '') AS image_url
		FROM trade_order_items toi
		LEFT JOIN LATERAL (
			SELECT q.supplier_id, q.unit_price, q.quoted_unit_price, q.currency, q.weight_kg
			FROM trade_supplier_quotes q
			WHERE q.order_item_id = toi.id
			ORDER BY q.is_selected DESC, q.round_no DESC, q.id DESC
			LIMIT 1
		) sq ON TRUE
		LEFT JOIN trade_suppliers sup
			ON sq.supplier_id IS NULL AND toi.supplier_name <> '' AND sup.name = toi.supplier_name
		LEFT JOIN LATERAL (
			SELECT '/api/attachments/' || ti.attachment_id::text || '/download' AS image_url
			FROM trade_item_images ti
			WHERE ti.order_item_id = toi.id
			ORDER BY ti.id ASC
			LIMIT 1
		) img ON TRUE
		WHERE TRIM(toi.sku) <> ''
		ORDER BY UPPER(TRIM(toi.sku)), toi.updated_at DESC, toi.id DESC
		LIMIT $1
	`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]TradeItemCandidate, 0)
	for rows.Next() {
		var c TradeItemCandidate
		var supID sql.NullInt64
		if err := rows.Scan(
			&c.SKU, &c.ProductName, &c.Specification, &c.Unit, &c.HSCode,
			&c.WeightKG, &c.PurchasePrice, &c.QuotedPrice, &c.Currency, &supID, &c.ImageURL,
		); err != nil {
			return nil, err
		}
		c.SupplierID = wmsFromNullInt64(supID)
		out = append(out, c)
	}
	return out, rows.Err()
}

func (r *ERPWMSRepo) LinkTradeOrderItemsBySKUTx(ctx context.Context, tx *sql.Tx, itemID int64, sku string) (int64, error) {
	ex := r.executor(tx)
	res, err := ex.ExecContext(ctx, `
		UPDATE trade_order_items
		SET item_id = $1
		WHERE item_id IS NULL AND UPPER(TRIM(sku)) = UPPER(TRIM($2))
	`, itemID, sku)
	if err != nil {
		return 0, err
	}
	n, _ := res.RowsAffected()
	return n, nil
}

// ============================================================================
// Product Bundles
// ============================================================================

func (r *ERPWMSRepo) ListProductBundles(ctx context.Context, query string) ([]model.ERPProductBundle, error) {
	args := []any{}
	where := "1=1"
	if q := strings.TrimSpace(query); q != "" {
		where = "(b.bundle_name ILIKE $1 OR i.item_code ILIKE $1 OR i.item_name ILIKE $1)"
		args = append(args, "%"+q+"%")
	}
	rows, err := r.db.QueryContext(ctx, `
		SELECT b.id, b.parent_item_id, i.item_code, i.item_name, b.bundle_name, b.description,
		       b.is_active, b.created_by, b.created_at, b.updated_at
		FROM erp_product_bundles b
		JOIN erp_items i ON i.id = b.parent_item_id
		WHERE `+where+`
		ORDER BY b.id DESC
	`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]model.ERPProductBundle, 0)
	for rows.Next() {
		var b model.ERPProductBundle
		var createdBy sql.NullInt64
		if err := rows.Scan(&b.ID, &b.ParentItemID, &b.ParentItemCode, &b.ParentItemName, &b.BundleName, &b.Description, &b.IsActive, &createdBy, &b.CreatedAt, &b.UpdatedAt); err != nil {
			return nil, err
		}
		b.CreatedBy = wmsFromNullInt64(createdBy)
		out = append(out, b)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for idx := range out {
		items, err := r.listBundleItems(ctx, nil, out[idx].ID)
		if err != nil {
			return nil, err
		}
		out[idx].Items = items
	}
	return out, nil
}

func (r *ERPWMSRepo) GetProductBundleByID(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPProductBundle, error) {
	ex := r.executor(tx)
	var b model.ERPProductBundle
	var createdBy sql.NullInt64
	err := ex.QueryRowContext(ctx, `
		SELECT b.id, b.parent_item_id, i.item_code, i.item_name, b.bundle_name, b.description,
		       b.is_active, b.created_by, b.created_at, b.updated_at
		FROM erp_product_bundles b
		JOIN erp_items i ON i.id = b.parent_item_id
		WHERE b.id = $1
	`, id).Scan(&b.ID, &b.ParentItemID, &b.ParentItemCode, &b.ParentItemName, &b.BundleName, &b.Description, &b.IsActive, &createdBy, &b.CreatedAt, &b.UpdatedAt)
	if err != nil {
		return nil, err
	}
	b.CreatedBy = wmsFromNullInt64(createdBy)
	items, err := r.listBundleItems(ctx, tx, b.ID)
	if err != nil {
		return nil, err
	}
	b.Items = items
	return &b, nil
}

func (r *ERPWMSRepo) GetProductBundleByParentItemID(ctx context.Context, tx *sql.Tx, parentItemID int64) (*model.ERPProductBundle, error) {
	ex := r.executor(tx)
	var id int64
	err := ex.QueryRowContext(ctx, `SELECT id FROM erp_product_bundles WHERE parent_item_id = $1 AND is_active = TRUE`, parentItemID).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return r.GetProductBundleByID(ctx, tx, id)
}

func (r *ERPWMSRepo) listBundleItems(ctx context.Context, tx *sql.Tx, bundleID int64) ([]model.ERPProductBundleItem, error) {
	ex := r.executor(tx)
	rows, err := ex.QueryContext(ctx, `
		SELECT bi.id, bi.bundle_id, bi.child_item_id, i.item_code, i.item_name, bi.qty, bi.uom, bi.sort_order
		FROM erp_product_bundle_items bi
		JOIN erp_items i ON i.id = bi.child_item_id
		WHERE bi.bundle_id = $1
		ORDER BY bi.sort_order ASC, bi.id ASC
	`, bundleID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]model.ERPProductBundleItem, 0)
	for rows.Next() {
		var bi model.ERPProductBundleItem
		if err := rows.Scan(&bi.ID, &bi.BundleID, &bi.ChildItemID, &bi.ChildItemCode, &bi.ChildItemName, &bi.Qty, &bi.UOM, &bi.SortOrder); err != nil {
			return nil, err
		}
		out = append(out, bi)
	}
	return out, rows.Err()
}

func (r *ERPWMSRepo) CreateProductBundleTx(ctx context.Context, tx *sql.Tx, b *model.ERPProductBundle) (*model.ERPProductBundle, error) {
	ex := r.executor(tx)
	var id int64
	err := ex.QueryRowContext(ctx, `
		INSERT INTO erp_product_bundles (parent_item_id, bundle_name, description, is_active, created_by)
		VALUES ($1, $2, $3, $4, $5)
		RETURNING id
	`, b.ParentItemID, b.BundleName, b.Description, b.IsActive, wmsNullInt64Ptr(b.CreatedBy)).Scan(&id)
	if err != nil {
		return nil, err
	}
	for i, it := range b.Items {
		uom := it.UOM
		if uom == "" {
			uom = "PCS"
		}
		sortOrder := it.SortOrder
		if sortOrder == 0 {
			sortOrder = (i + 1) * 10
		}
		if _, err := ex.ExecContext(ctx, `
			INSERT INTO erp_product_bundle_items (bundle_id, child_item_id, qty, uom, sort_order)
			VALUES ($1, $2, $3, $4, $5)
		`, id, it.ChildItemID, it.Qty, uom, sortOrder); err != nil {
			return nil, err
		}
	}
	_, _ = ex.ExecContext(ctx, `UPDATE erp_items SET is_bundle = TRUE, is_stock_item = FALSE, updated_at = NOW() WHERE id = $1`, b.ParentItemID)
	return r.GetProductBundleByID(ctx, tx, id)
}

func (r *ERPWMSRepo) UpdateProductBundleTx(ctx context.Context, tx *sql.Tx, id int64, b *model.ERPProductBundle) (*model.ERPProductBundle, error) {
	ex := r.executor(tx)
	res, err := ex.ExecContext(ctx, `
		UPDATE erp_product_bundles
		SET bundle_name = $1, description = $2, is_active = $3, updated_at = NOW()
		WHERE id = $4
	`, b.BundleName, b.Description, b.IsActive, id)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	if _, err := ex.ExecContext(ctx, `DELETE FROM erp_product_bundle_items WHERE bundle_id = $1`, id); err != nil {
		return nil, err
	}
	for i, it := range b.Items {
		uom := it.UOM
		if uom == "" {
			uom = "PCS"
		}
		sortOrder := it.SortOrder
		if sortOrder == 0 {
			sortOrder = (i + 1) * 10
		}
		if _, err := ex.ExecContext(ctx, `
			INSERT INTO erp_product_bundle_items (bundle_id, child_item_id, qty, uom, sort_order)
			VALUES ($1, $2, $3, $4, $5)
		`, id, it.ChildItemID, it.Qty, uom, sortOrder); err != nil {
			return nil, err
		}
	}
	return r.GetProductBundleByID(ctx, tx, id)
}

func (r *ERPWMSRepo) DeleteProductBundle(ctx context.Context, id int64) error {
	res, err := r.db.ExecContext(ctx, `DELETE FROM erp_product_bundles WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// ============================================================================
// Price Lists & Item Prices
// ============================================================================

func (r *ERPWMSRepo) ListPriceLists(ctx context.Context, listType string) ([]model.ERPPriceList, error) {
	where := "1=1"
	switch strings.ToLower(strings.TrimSpace(listType)) {
	case "selling":
		where = "is_selling = TRUE"
	case "buying":
		where = "is_buying = TRUE"
	}
	rows, err := r.db.QueryContext(ctx, `
		SELECT id, name, currency, is_selling, is_buying, is_default, enabled, notes, created_by, created_at, updated_at
		FROM erp_price_lists
		WHERE `+where+`
		ORDER BY is_default DESC, id ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]model.ERPPriceList, 0)
	for rows.Next() {
		var pl model.ERPPriceList
		var createdBy sql.NullInt64
		if err := rows.Scan(&pl.ID, &pl.Name, &pl.Currency, &pl.IsSelling, &pl.IsBuying, &pl.IsDefault, &pl.Enabled, &pl.Notes, &createdBy, &pl.CreatedAt, &pl.UpdatedAt); err != nil {
			return nil, err
		}
		pl.CreatedBy = wmsFromNullInt64(createdBy)
		out = append(out, pl)
	}
	return out, rows.Err()
}

func (r *ERPWMSRepo) GetPriceListByID(ctx context.Context, id int64) (*model.ERPPriceList, error) {
	var pl model.ERPPriceList
	var createdBy sql.NullInt64
	err := r.db.QueryRowContext(ctx, `
		SELECT id, name, currency, is_selling, is_buying, is_default, enabled, notes, created_by, created_at, updated_at
		FROM erp_price_lists WHERE id = $1
	`, id).Scan(&pl.ID, &pl.Name, &pl.Currency, &pl.IsSelling, &pl.IsBuying, &pl.IsDefault, &pl.Enabled, &pl.Notes, &createdBy, &pl.CreatedAt, &pl.UpdatedAt)
	if err != nil {
		return nil, err
	}
	pl.CreatedBy = wmsFromNullInt64(createdBy)
	return &pl, nil
}

func (r *ERPWMSRepo) CreatePriceList(ctx context.Context, pl *model.ERPPriceList) (*model.ERPPriceList, error) {
	err := r.db.QueryRowContext(ctx, `
		INSERT INTO erp_price_lists (name, currency, is_selling, is_buying, is_default, enabled, notes, created_by)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
		RETURNING id, created_at, updated_at
	`, pl.Name, pl.Currency, pl.IsSelling, pl.IsBuying, pl.IsDefault, pl.Enabled, pl.Notes, wmsNullInt64Ptr(pl.CreatedBy)).Scan(&pl.ID, &pl.CreatedAt, &pl.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return pl, nil
}

func (r *ERPWMSRepo) UpdatePriceList(ctx context.Context, id int64, pl *model.ERPPriceList) (*model.ERPPriceList, error) {
	err := r.db.QueryRowContext(ctx, `
		UPDATE erp_price_lists
		SET name = $1, currency = $2, is_selling = $3, is_buying = $4, is_default = $5, enabled = $6, notes = $7, updated_at = NOW()
		WHERE id = $8
		RETURNING id, created_at, updated_at
	`, pl.Name, pl.Currency, pl.IsSelling, pl.IsBuying, pl.IsDefault, pl.Enabled, pl.Notes, id).Scan(&pl.ID, &pl.CreatedAt, &pl.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return pl, nil
}

func (r *ERPWMSRepo) DeletePriceList(ctx context.Context, id int64) error {
	res, err := r.db.ExecContext(ctx, `DELETE FROM erp_price_lists WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPWMSRepo) ListItemPrices(ctx context.Context, priceListID, itemID *int64, partyType string, partyID *int64) ([]model.ERPItemPrice, error) {
	where := []string{"1=1"}
	args := []any{}
	idx := 1
	if priceListID != nil && *priceListID > 0 {
		where = append(where, fmt.Sprintf("ip.price_list_id = $%d", idx))
		args = append(args, *priceListID)
		idx++
	}
	if itemID != nil && *itemID > 0 {
		where = append(where, fmt.Sprintf("ip.item_id = $%d", idx))
		args = append(args, *itemID)
		idx++
	}
	if pt := strings.TrimSpace(partyType); pt != "" {
		where = append(where, fmt.Sprintf("ip.party_type = $%d", idx))
		args = append(args, pt)
		idx++
	}
	if partyID != nil && *partyID > 0 {
		where = append(where, fmt.Sprintf("ip.party_id = $%d", idx))
		args = append(args, *partyID)
		idx++
	}

	rows, err := r.db.QueryContext(ctx, fmt.Sprintf(`
		SELECT ip.id, ip.price_list_id, pl.name, pl.is_selling, pl.is_buying,
		       ip.item_id, i.item_code, i.item_name, ip.uom, ip.min_qty, ip.price_list_rate,
		       ip.currency, ip.party_type, ip.party_id,
		       TO_CHAR(ip.valid_from, 'YYYY-MM-DD'), TO_CHAR(ip.valid_upto, 'YYYY-MM-DD'),
		       ip.notes, ip.created_by, ip.created_at, ip.updated_at
		FROM erp_item_prices ip
		JOIN erp_price_lists pl ON pl.id = ip.price_list_id
		JOIN erp_items i ON i.id = ip.item_id
		WHERE %s
		ORDER BY ip.id DESC
	`, strings.Join(where, " AND ")), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]model.ERPItemPrice, 0)
	for rows.Next() {
		var ip model.ERPItemPrice
		var pID, createdBy sql.NullInt64
		var vf, vu sql.NullString
		if err := rows.Scan(
			&ip.ID, &ip.PriceListID, &ip.PriceListName, &ip.IsSelling, &ip.IsBuying,
			&ip.ItemID, &ip.ItemCode, &ip.ItemName, &ip.UOM, &ip.MinQty, &ip.PriceListRate,
			&ip.Currency, &ip.PartyType, &pID, &vf, &vu, &ip.Notes, &createdBy, &ip.CreatedAt, &ip.UpdatedAt,
		); err != nil {
			return nil, err
		}
		ip.PartyID = wmsFromNullInt64(pID)
		ip.CreatedBy = wmsFromNullInt64(createdBy)
		ip.ValidFrom = wmsFromNullString(vf)
		ip.ValidUpto = wmsFromNullString(vu)
		out = append(out, ip)
	}
	return out, rows.Err()
}

func (r *ERPWMSRepo) CreateItemPrice(ctx context.Context, ip *model.ERPItemPrice) (*model.ERPItemPrice, error) {
	err := r.db.QueryRowContext(ctx, `
		INSERT INTO erp_item_prices (
			price_list_id, item_id, uom, min_qty, price_list_rate, currency,
			party_type, party_id, valid_from, valid_upto, notes, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
		RETURNING id, created_at, updated_at
	`, ip.PriceListID, ip.ItemID, ip.UOM, ip.MinQty, ip.PriceListRate, ip.Currency,
		ip.PartyType, wmsNullInt64Ptr(ip.PartyID), wmsNullDatePtr(ip.ValidFrom), wmsNullDatePtr(ip.ValidUpto),
		ip.Notes, wmsNullInt64Ptr(ip.CreatedBy),
	).Scan(&ip.ID, &ip.CreatedAt, &ip.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return ip, nil
}

func (r *ERPWMSRepo) UpdateItemPrice(ctx context.Context, id int64, ip *model.ERPItemPrice) (*model.ERPItemPrice, error) {
	err := r.db.QueryRowContext(ctx, `
		UPDATE erp_item_prices
		SET price_list_id = $1, item_id = $2, uom = $3, min_qty = $4, price_list_rate = $5,
		    currency = $6, party_type = $7, party_id = $8, valid_from = $9, valid_upto = $10,
		    notes = $11, updated_at = NOW()
		WHERE id = $12
		RETURNING id, created_at, updated_at
	`, ip.PriceListID, ip.ItemID, ip.UOM, ip.MinQty, ip.PriceListRate,
		ip.Currency, ip.PartyType, wmsNullInt64Ptr(ip.PartyID), wmsNullDatePtr(ip.ValidFrom), wmsNullDatePtr(ip.ValidUpto),
		ip.Notes, id,
	).Scan(&ip.ID, &ip.CreatedAt, &ip.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return ip, nil
}

func (r *ERPWMSRepo) DeleteItemPrice(ctx context.Context, id int64) error {
	res, err := r.db.ExecContext(ctx, `DELETE FROM erp_item_prices WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// ============================================================================
// Stock Bins & Reorder Alerts
// ============================================================================

func (r *ERPWMSRepo) GetBinForUpdateTx(ctx context.Context, tx *sql.Tx, itemID, warehouseID int64) (*model.ERPStockBin, error) {
	ex := r.executor(tx)
	var b model.ERPStockBin
	var fifoRaw []byte
	err := ex.QueryRowContext(ctx, `
		SELECT id, item_id, warehouse_id, actual_qty, ordered_qty, indented_qty, planned_qty,
		       reserved_qty, reserved_for_production, reserved_for_subcontract, reserved_for_production_plan,
		       reserved_stock, projected_qty, valuation_rate, stock_value, COALESCE(fifo_queue, '[]'::jsonb), updated_at
		FROM erp_stock_bins
		WHERE item_id = $1 AND warehouse_id = $2
		FOR UPDATE
	`, itemID, warehouseID).Scan(
		&b.ID, &b.ItemID, &b.WarehouseID, &b.ActualQty, &b.OrderedQty, &b.IndentedQty, &b.PlannedQty,
		&b.ReservedQty, &b.ReservedForProduction, &b.ReservedForSubcontract, &b.ReservedForProductionPlan,
		&b.ReservedStock, &b.ProjectedQty, &b.ValuationRate, &b.StockValue, &fifoRaw, &b.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return &model.ERPStockBin{
			ItemID:      itemID,
			WarehouseID: warehouseID,
			FIFOQueue:   []model.FIFOQueueEntry{},
		}, nil
	}
	if err != nil {
		return nil, err
	}
	b.FIFOQueue = []model.FIFOQueueEntry{}
	if len(fifoRaw) > 0 {
		_ = json.Unmarshal(fifoRaw, &b.FIFOQueue)
	}
	b.FreeQty = b.ActualQty - b.ReservedStock
	return &b, nil
}

func (r *ERPWMSRepo) UpsertBinTx(ctx context.Context, tx *sql.Tx, b *model.ERPStockBin) error {
	ex := r.executor(tx)
	fifoRaw, _ := json.Marshal(b.FIFOQueue)
	if len(fifoRaw) == 0 || string(fifoRaw) == "null" {
		fifoRaw = []byte("[]")
	}
	return ex.QueryRowContext(ctx, `
		INSERT INTO erp_stock_bins (
			item_id, warehouse_id, actual_qty, ordered_qty, indented_qty, planned_qty,
			reserved_qty, reserved_for_production, reserved_for_subcontract, reserved_for_production_plan,
			reserved_stock, projected_qty, valuation_rate, stock_value, fifo_queue, updated_at
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,NOW())
		ON CONFLICT (item_id, warehouse_id) DO UPDATE SET
			actual_qty = EXCLUDED.actual_qty,
			ordered_qty = EXCLUDED.ordered_qty,
			indented_qty = EXCLUDED.indented_qty,
			planned_qty = EXCLUDED.planned_qty,
			reserved_qty = EXCLUDED.reserved_qty,
			reserved_for_production = EXCLUDED.reserved_for_production,
			reserved_for_subcontract = EXCLUDED.reserved_for_subcontract,
			reserved_for_production_plan = EXCLUDED.reserved_for_production_plan,
			reserved_stock = EXCLUDED.reserved_stock,
			projected_qty = EXCLUDED.projected_qty,
			valuation_rate = EXCLUDED.valuation_rate,
			stock_value = EXCLUDED.stock_value,
			fifo_queue = EXCLUDED.fifo_queue,
			updated_at = NOW()
		RETURNING id
	`,
		b.ItemID, b.WarehouseID, b.ActualQty, b.OrderedQty, b.IndentedQty, b.PlannedQty,
		b.ReservedQty, b.ReservedForProduction, b.ReservedForSubcontract, b.ReservedForProductionPlan,
		b.ReservedStock, b.ProjectedQty, b.ValuationRate, b.StockValue, fifoRaw,
	).Scan(&b.ID)
}

func (r *ERPWMSRepo) GetBinSummary(ctx context.Context, itemID, warehouseID int64) (model.WMSBinSummary, error) {
	var out model.WMSBinSummary
	out.ItemID = itemID
	out.WarehouseID = warehouseID

	if warehouseID > 0 {
		err := r.db.QueryRowContext(ctx, `
			SELECT actual_qty, ordered_qty, indented_qty, planned_qty,
			       reserved_qty, reserved_for_production, reserved_for_subcontract,
			       projected_qty, valuation_rate, stock_value
			FROM erp_stock_bins
			WHERE item_id = $1 AND warehouse_id = $2
		`, itemID, warehouseID).Scan(
			&out.ActualQty, &out.OrderedQty, &out.IndentedQty, &out.PlannedQty,
			&out.ReservedQty, &out.ReservedForProduction, &out.ReservedForSubcontract,
			&out.ProjectedQty, &out.ValuationRate, &out.StockValue,
		)
		if errors.Is(err, sql.ErrNoRows) {
			return out, nil
		}
		return out, err
	}

	// Aggregate across all non-rejected warehouses when warehouseID == 0
	err := r.db.QueryRowContext(ctx, `
		SELECT COALESCE(SUM(b.actual_qty), 0), COALESCE(SUM(b.ordered_qty), 0),
		       COALESCE(SUM(b.indented_qty), 0), COALESCE(SUM(b.planned_qty), 0),
		       COALESCE(SUM(b.reserved_qty), 0), COALESCE(SUM(b.reserved_for_production), 0),
		       COALESCE(SUM(b.reserved_for_subcontract), 0), COALESCE(SUM(b.projected_qty), 0),
		       COALESCE(SUM(b.stock_value), 0)
		FROM erp_stock_bins b
		JOIN erp_warehouses w ON w.id = b.warehouse_id AND w.is_rejected_warehouse = FALSE
		WHERE b.item_id = $1
	`, itemID).Scan(
		&out.ActualQty, &out.OrderedQty, &out.IndentedQty, &out.PlannedQty,
		&out.ReservedQty, &out.ReservedForProduction, &out.ReservedForSubcontract,
		&out.ProjectedQty, &out.StockValue,
	)
	if err != nil {
		return out, err
	}
	if out.ActualQty > 0 {
		out.ValuationRate = out.StockValue / out.ActualQty
	}
	return out, nil
}

func (r *ERPWMSRepo) ListBins(ctx context.Context, f model.ERPStockBinFilter) ([]model.ERPStockBin, int64, error) {
	where := []string{"1=1"}
	args := []any{}
	idx := 1
	if f.ItemID != nil && *f.ItemID > 0 {
		where = append(where, fmt.Sprintf("b.item_id = $%d", idx))
		args = append(args, *f.ItemID)
		idx++
	}
	if f.WarehouseID != nil && *f.WarehouseID > 0 {
		where = append(where, fmt.Sprintf("b.warehouse_id = $%d", idx))
		args = append(args, *f.WarehouseID)
		idx++
	}
	if q := strings.TrimSpace(f.Query); q != "" {
		where = append(where, fmt.Sprintf("(i.item_code ILIKE $%d OR i.item_name ILIKE $%d OR w.name ILIKE $%d)", idx, idx, idx))
		args = append(args, "%"+q+"%")
		idx++
	}
	if f.OnlyInStock {
		where = append(where, "b.actual_qty > 0")
	}
	if f.LowStockOnly {
		where = append(where, "i.reorder_level > 0 AND b.projected_qty <= i.reorder_level")
	}
	whereClause := strings.Join(where, " AND ")

	var total int64
	if err := r.db.QueryRowContext(ctx, `
		SELECT COUNT(*)
		FROM erp_stock_bins b
		JOIN erp_items i ON i.id = b.item_id
		JOIN erp_warehouses w ON w.id = b.warehouse_id
		WHERE `+whereClause, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	page, size := wmsNormalizePageSize(f.Page, f.Size, 50, 200)
	offset := (page - 1) * size
	query := fmt.Sprintf(`
		SELECT b.id, b.item_id, i.item_code, i.item_name, i.specification, i.stock_uom,
		       i.reorder_level, i.safety_stock,
		       b.warehouse_id, w.code, w.name, w.warehouse_type,
		       b.actual_qty, b.ordered_qty, b.indented_qty, b.planned_qty,
		       b.reserved_qty, b.reserved_for_production, b.reserved_for_subcontract,
		       b.reserved_for_production_plan, b.reserved_stock, b.projected_qty,
		       b.valuation_rate, b.stock_value, COALESCE(b.fifo_queue, '[]'::jsonb), b.updated_at
		FROM erp_stock_bins b
		JOIN erp_items i ON i.id = b.item_id
		JOIN erp_warehouses w ON w.id = b.warehouse_id
		WHERE %s
		ORDER BY b.updated_at DESC, b.id DESC
		LIMIT $%d OFFSET $%d
	`, whereClause, idx, idx+1)
	args = append(args, size, offset)

	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := make([]model.ERPStockBin, 0, size)
	for rows.Next() {
		var b model.ERPStockBin
		var fifoRaw []byte
		if err := rows.Scan(
			&b.ID, &b.ItemID, &b.ItemCode, &b.ItemName, &b.Specification, &b.StockUOM,
			&b.ReorderLevel, &b.SafetyStock,
			&b.WarehouseID, &b.WarehouseCode, &b.WarehouseName, &b.WarehouseType,
			&b.ActualQty, &b.OrderedQty, &b.IndentedQty, &b.PlannedQty,
			&b.ReservedQty, &b.ReservedForProduction, &b.ReservedForSubcontract,
			&b.ReservedForProductionPlan, &b.ReservedStock, &b.ProjectedQty,
			&b.ValuationRate, &b.StockValue, &fifoRaw, &b.UpdatedAt,
		); err != nil {
			return nil, 0, err
		}
		b.FreeQty = b.ActualQty - b.ReservedStock
		b.FIFOQueue = []model.FIFOQueueEntry{}
		if len(fifoRaw) > 0 {
			_ = json.Unmarshal(fifoRaw, &b.FIFOQueue)
		}
		out = append(out, b)
	}
	return out, total, rows.Err()
}

func (r *ERPWMSRepo) ListReorderAlerts(ctx context.Context, warehouseID *int64) ([]model.WMSReorderAlert, error) {
	args := []any{}
	whFilter := "w.is_rejected_warehouse = FALSE"
	if warehouseID != nil && *warehouseID > 0 {
		whFilter = "b.warehouse_id = $1"
		args = append(args, *warehouseID)
	}
	rows, err := r.db.QueryContext(ctx, fmt.Sprintf(`
		SELECT i.id, i.item_code, i.item_name, i.stock_uom,
		       COALESCE(b.warehouse_id, COALESCE(i.default_warehouse_id, 0)),
		       COALESCE(w.name, '全部良品仓'),
		       COALESCE(b.actual_qty, 0),
		       COALESCE(b.projected_qty, 0),
		       i.safety_stock, i.reorder_level, i.reorder_qty,
		       i.default_supplier_id, COALESCE(sup.name, ''),
		       COALESCE(NULLIF(b.valuation_rate, 0), NULLIF(i.valuation_rate, 0), i.standard_cost, 0)
		FROM erp_items i
		LEFT JOIN erp_stock_bins b ON b.item_id = i.id
		LEFT JOIN erp_warehouses w ON w.id = b.warehouse_id
		LEFT JOIN trade_suppliers sup ON sup.id = i.default_supplier_id
		WHERE i.status = 'active'
		  AND i.is_stock_item = TRUE
		  AND i.reorder_level > 0
		  AND (b.id IS NULL OR %s)
		  AND COALESCE(b.projected_qty, 0) <= i.reorder_level
		ORDER BY (COALESCE(b.projected_qty, 0) - i.safety_stock) ASC, i.id ASC
		LIMIT 200
	`, whFilter), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]model.WMSReorderAlert, 0)
	for rows.Next() {
		var a model.WMSReorderAlert
		var supID sql.NullInt64
		if err := rows.Scan(
			&a.ItemID, &a.ItemCode, &a.ItemName, &a.StockUOM,
			&a.WarehouseID, &a.WarehouseName,
			&a.ActualQty, &a.ProjectedQty,
			&a.SafetyStock, &a.ReorderLevel, &a.ReorderQty,
			&supID, &a.DefaultSupplierName, &a.ValuationRate,
		); err != nil {
			return nil, err
		}
		a.DefaultSupplierID = wmsFromNullInt64(supID)
		shortfall := a.ReorderLevel - a.ProjectedQty
		if shortfall < 0 {
			shortfall = 0
		}
		if a.ReorderQty > shortfall {
			a.SuggestedQty = a.ReorderQty
		} else {
			a.SuggestedQty = shortfall
		}
		if a.SuggestedQty <= 0 {
			a.SuggestedQty = 1
		}
		a.EstimatedCostCNY = a.SuggestedQty * a.ValuationRate
		if a.ProjectedQty <= 0 || (a.SafetyStock > 0 && a.ProjectedQty <= a.SafetyStock) {
			a.Severity = "critical"
		} else {
			a.Severity = "warning"
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// ============================================================================
// Append-Only Stock Ledger
// ============================================================================

func (r *ERPWMSRepo) InsertStockLedgerTx(ctx context.Context, tx *sql.Tx, e *model.ERPStockLedgerEntry) error {
	ex := r.executor(tx)
	fifoRaw, _ := json.Marshal(e.FIFOQueue)
	if len(fifoRaw) == 0 || string(fifoRaw) == "null" {
		fifoRaw = []byte("[]")
	}
	return ex.QueryRowContext(ctx, `
		INSERT INTO erp_stock_ledger (
			posting_at, voucher_type, voucher_id, voucher_no, voucher_item_id,
			item_id, warehouse_id, batch_id, batch_no, serial_no,
			qty_delta, qty_after, incoming_rate, outgoing_rate, valuation_rate,
			stock_value, stock_value_diff, fifo_queue,
			is_cancelled, is_reversal, reversed_ledger_id,
			project_id, cost_center_id, notes, created_by
		) VALUES (
			$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,
			$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25
		) RETURNING id, created_at
	`,
		e.PostingAt, e.VoucherType, e.VoucherID, e.VoucherNo, wmsNullInt64Ptr(e.VoucherItemID),
		e.ItemID, e.WarehouseID, wmsNullInt64Ptr(e.BatchID), e.BatchNo, e.SerialNo,
		e.QtyDelta, e.QtyAfter, e.IncomingRate, e.OutgoingRate, e.ValuationRate,
		e.StockValue, e.StockValueDiff, fifoRaw,
		e.IsCancelled, e.IsReversal, wmsNullInt64Ptr(e.ReversedLedgerID),
		wmsNullInt64Ptr(e.ProjectID), wmsNullInt64Ptr(e.CostCenterID), e.Notes, wmsNullInt64Ptr(e.CreatedBy),
	).Scan(&e.ID, &e.CreatedAt)
}

func (r *ERPWMSRepo) ListActiveLedgerByVoucherTx(ctx context.Context, tx *sql.Tx, voucherType string, voucherID int64) ([]model.ERPStockLedgerEntry, error) {
	ex := r.executor(tx)
	rows, err := ex.QueryContext(ctx, `
		SELECT id, posting_at, voucher_type, voucher_id, voucher_no, voucher_item_id,
		       item_id, warehouse_id, batch_id, batch_no, serial_no,
		       qty_delta, qty_after, incoming_rate, outgoing_rate, valuation_rate,
		       stock_value, stock_value_diff, is_cancelled, is_reversal, reversed_ledger_id,
		       project_id, cost_center_id, notes, created_by, created_at
		FROM erp_stock_ledger
		WHERE voucher_type = $1 AND voucher_id = $2
		  AND is_cancelled = FALSE AND is_reversal = FALSE
		ORDER BY id ASC
	`, voucherType, voucherID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]model.ERPStockLedgerEntry, 0)
	for rows.Next() {
		var e model.ERPStockLedgerEntry
		var vItemID, batchID, revID, projID, ccID, createdBy sql.NullInt64
		if err := rows.Scan(
			&e.ID, &e.PostingAt, &e.VoucherType, &e.VoucherID, &e.VoucherNo, &vItemID,
			&e.ItemID, &e.WarehouseID, &batchID, &e.BatchNo, &e.SerialNo,
			&e.QtyDelta, &e.QtyAfter, &e.IncomingRate, &e.OutgoingRate, &e.ValuationRate,
			&e.StockValue, &e.StockValueDiff, &e.IsCancelled, &e.IsReversal, &revID,
			&projID, &ccID, &e.Notes, &createdBy, &e.CreatedAt,
		); err != nil {
			return nil, err
		}
		e.VoucherItemID = wmsFromNullInt64(vItemID)
		e.BatchID = wmsFromNullInt64(batchID)
		e.ReversedLedgerID = wmsFromNullInt64(revID)
		e.ProjectID = wmsFromNullInt64(projID)
		e.CostCenterID = wmsFromNullInt64(ccID)
		e.CreatedBy = wmsFromNullInt64(createdBy)
		out = append(out, e)
	}
	return out, rows.Err()
}

func (r *ERPWMSRepo) MarkLedgerCancelledTx(ctx context.Context, tx *sql.Tx, ledgerID int64) error {
	ex := r.executor(tx)
	_, err := ex.ExecContext(ctx, `UPDATE erp_stock_ledger SET is_cancelled = TRUE WHERE id = $1`, ledgerID)
	return err
}

func (r *ERPWMSRepo) ListStockLedger(ctx context.Context, f model.ERPStockLedgerFilter) ([]model.ERPStockLedgerEntry, int64, error) {
	where := []string{"1=1"}
	args := []any{}
	idx := 1
	if f.ItemID != nil && *f.ItemID > 0 {
		where = append(where, fmt.Sprintf("l.item_id = $%d", idx))
		args = append(args, *f.ItemID)
		idx++
	}
	if f.WarehouseID != nil && *f.WarehouseID > 0 {
		where = append(where, fmt.Sprintf("l.warehouse_id = $%d", idx))
		args = append(args, *f.WarehouseID)
		idx++
	}
	if vt := strings.TrimSpace(f.VoucherType); vt != "" {
		where = append(where, fmt.Sprintf("l.voucher_type = $%d", idx))
		args = append(args, vt)
		idx++
	}
	if vn := strings.TrimSpace(f.VoucherNo); vn != "" {
		where = append(where, fmt.Sprintf("l.voucher_no ILIKE $%d", idx))
		args = append(args, "%"+vn+"%")
		idx++
	}
	if bn := strings.TrimSpace(f.BatchNo); bn != "" {
		where = append(where, fmt.Sprintf("l.batch_no ILIKE $%d", idx))
		args = append(args, "%"+bn+"%")
		idx++
	}
	if fd := strings.TrimSpace(f.FromDate); fd != "" {
		where = append(where, fmt.Sprintf("l.posting_at >= $%d::date", idx))
		args = append(args, fd)
		idx++
	}
	if td := strings.TrimSpace(f.ToDate); td != "" {
		where = append(where, fmt.Sprintf("l.posting_at < ($%d::date + INTERVAL '1 day')", idx))
		args = append(args, td)
		idx++
	}
	whereClause := strings.Join(where, " AND ")

	var total int64
	if err := r.db.QueryRowContext(ctx, "SELECT COUNT(*) FROM erp_stock_ledger l WHERE "+whereClause, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	page, size := wmsNormalizePageSize(f.Page, f.Size, 50, 200)
	offset := (page - 1) * size
	query := fmt.Sprintf(`
		SELECT l.id, l.posting_at, l.voucher_type, l.voucher_id, l.voucher_no, l.voucher_item_id,
		       l.item_id, i.item_code, i.item_name, i.stock_uom,
		       l.warehouse_id, w.name, l.batch_id, l.batch_no, l.serial_no,
		       l.qty_delta, l.qty_after, l.incoming_rate, l.outgoing_rate, l.valuation_rate,
		       l.stock_value, l.stock_value_diff, COALESCE(l.fifo_queue, '[]'::jsonb),
		       l.is_cancelled, l.is_reversal, l.reversed_ledger_id,
		       l.project_id, l.cost_center_id, l.notes, l.created_by, COALESCE(u.username, ''), l.created_at
		FROM erp_stock_ledger l
		JOIN erp_items i ON i.id = l.item_id
		JOIN erp_warehouses w ON w.id = l.warehouse_id
		LEFT JOIN users u ON u.id = l.created_by
		WHERE %s
		ORDER BY l.posting_at DESC, l.id DESC
		LIMIT $%d OFFSET $%d
	`, whereClause, idx, idx+1)
	args = append(args, size, offset)

	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := make([]model.ERPStockLedgerEntry, 0, size)
	for rows.Next() {
		var e model.ERPStockLedgerEntry
		var vItemID, batchID, revID, projID, ccID, createdBy sql.NullInt64
		var fifoRaw []byte
		if err := rows.Scan(
			&e.ID, &e.PostingAt, &e.VoucherType, &e.VoucherID, &e.VoucherNo, &vItemID,
			&e.ItemID, &e.ItemCode, &e.ItemName, &e.StockUOM,
			&e.WarehouseID, &e.WarehouseName, &batchID, &e.BatchNo, &e.SerialNo,
			&e.QtyDelta, &e.QtyAfter, &e.IncomingRate, &e.OutgoingRate, &e.ValuationRate,
			&e.StockValue, &e.StockValueDiff, &fifoRaw,
			&e.IsCancelled, &e.IsReversal, &revID,
			&projID, &ccID, &e.Notes, &createdBy, &e.CreatedByName, &e.CreatedAt,
		); err != nil {
			return nil, 0, err
		}
		e.VoucherItemID = wmsFromNullInt64(vItemID)
		e.BatchID = wmsFromNullInt64(batchID)
		e.ReversedLedgerID = wmsFromNullInt64(revID)
		e.ProjectID = wmsFromNullInt64(projID)
		e.CostCenterID = wmsFromNullInt64(ccID)
		e.CreatedBy = wmsFromNullInt64(createdBy)
		e.FIFOQueue = []model.FIFOQueueEntry{}
		if len(fifoRaw) > 0 {
			_ = json.Unmarshal(fifoRaw, &e.FIFOQueue)
		}
		out = append(out, e)
	}
	return out, total, rows.Err()
}

// ============================================================================
// Batches & Serials
// ============================================================================

func (r *ERPWMSRepo) ListBatches(ctx context.Context, itemID *int64, query, status string, expiringWithinDays int) ([]model.ERPStockBatch, error) {
	where := []string{"1=1"}
	args := []any{}
	idx := 1
	if itemID != nil && *itemID > 0 {
		where = append(where, fmt.Sprintf("b.item_id = $%d", idx))
		args = append(args, *itemID)
		idx++
	}
	if q := strings.TrimSpace(query); q != "" {
		where = append(where, fmt.Sprintf("(b.batch_no ILIKE $%d OR i.item_code ILIKE $%d OR i.item_name ILIKE $%d)", idx, idx, idx))
		args = append(args, "%"+q+"%")
		idx++
	}
	if st := strings.TrimSpace(status); st != "" {
		where = append(where, fmt.Sprintf("b.status = $%d", idx))
		args = append(args, st)
		idx++
	}
	if expiringWithinDays > 0 {
		where = append(where, fmt.Sprintf("b.expiry_date IS NOT NULL AND b.expiry_date <= CURRENT_DATE + ($%d * INTERVAL '1 day')", idx))
		args = append(args, expiringWithinDays)
		idx++
	}

	rows, err := r.db.QueryContext(ctx, fmt.Sprintf(`
		SELECT b.id, b.batch_no, b.item_id, i.item_code, i.item_name,
		       b.supplier_id, COALESCE(sup.name, ''),
		       TO_CHAR(b.mfg_date, 'YYYY-MM-DD'), TO_CHAR(b.expiry_date, 'YYYY-MM-DD'),
		       CASE WHEN b.expiry_date IS NOT NULL THEN (b.expiry_date - CURRENT_DATE)::int ELSE NULL END,
		       b.batch_qty, b.status, b.notes, b.created_by, b.created_at, b.updated_at
		FROM erp_stock_batches b
		JOIN erp_items i ON i.id = b.item_id
		LEFT JOIN trade_suppliers sup ON sup.id = b.supplier_id
		WHERE %s
		ORDER BY b.expiry_date ASC NULLS LAST, b.id DESC
	`, strings.Join(where, " AND ")), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]model.ERPStockBatch, 0)
	for rows.Next() {
		var b model.ERPStockBatch
		var supID, createdBy sql.NullInt64
		var mfgDate, expDate sql.NullString
		var daysExp sql.NullInt32
		if err := rows.Scan(
			&b.ID, &b.BatchNo, &b.ItemID, &b.ItemCode, &b.ItemName,
			&supID, &b.SupplierName, &mfgDate, &expDate, &daysExp,
			&b.BatchQty, &b.Status, &b.Notes, &createdBy, &b.CreatedAt, &b.UpdatedAt,
		); err != nil {
			return nil, err
		}
		b.SupplierID = wmsFromNullInt64(supID)
		b.CreatedBy = wmsFromNullInt64(createdBy)
		b.MfgDate = wmsFromNullString(mfgDate)
		b.ExpiryDate = wmsFromNullString(expDate)
		if daysExp.Valid {
			d := int(daysExp.Int32)
			b.DaysToExpiry = &d
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

func (r *ERPWMSRepo) CreateBatch(ctx context.Context, b *model.ERPStockBatch) (*model.ERPStockBatch, error) {
	err := r.db.QueryRowContext(ctx, `
		INSERT INTO erp_stock_batches (batch_no, item_id, supplier_id, mfg_date, expiry_date, batch_qty, status, notes, created_by)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
		RETURNING id, created_at, updated_at
	`, b.BatchNo, b.ItemID, wmsNullInt64Ptr(b.SupplierID), wmsNullDatePtr(b.MfgDate), wmsNullDatePtr(b.ExpiryDate),
		b.BatchQty, b.Status, b.Notes, wmsNullInt64Ptr(b.CreatedBy),
	).Scan(&b.ID, &b.CreatedAt, &b.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return b, nil
}

func (r *ERPWMSRepo) UpdateBatch(ctx context.Context, id int64, b *model.ERPStockBatch) (*model.ERPStockBatch, error) {
	err := r.db.QueryRowContext(ctx, `
		UPDATE erp_stock_batches
		SET batch_no = $1, supplier_id = $2, mfg_date = $3, expiry_date = $4,
		    batch_qty = $5, status = $6, notes = $7, updated_at = NOW()
		WHERE id = $8
		RETURNING id, item_id, created_at, updated_at
	`, b.BatchNo, wmsNullInt64Ptr(b.SupplierID), wmsNullDatePtr(b.MfgDate), wmsNullDatePtr(b.ExpiryDate),
		b.BatchQty, b.Status, b.Notes, id,
	).Scan(&b.ID, &b.ItemID, &b.CreatedAt, &b.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return b, nil
}

func (r *ERPWMSRepo) UpsertBatchQtyTx(ctx context.Context, tx *sql.Tx, batchNo string, itemID int64, qtyDelta float64, actorID int64) (*int64, error) {
	batchNo = strings.TrimSpace(batchNo)
	if batchNo == "" {
		return nil, nil
	}
	ex := r.executor(tx)
	var id int64
	err := ex.QueryRowContext(ctx, `
		INSERT INTO erp_stock_batches (batch_no, item_id, batch_qty, status, created_by)
		VALUES ($1, $2, GREATEST(0, $3), 'active', $4)
		ON CONFLICT (batch_no) DO UPDATE SET
			batch_qty = GREATEST(0, erp_stock_batches.batch_qty + $3),
			status = CASE WHEN erp_stock_batches.batch_qty + $3 <= 0 THEN 'depleted' ELSE 'active' END,
			updated_at = NOW()
		RETURNING id
	`, batchNo, itemID, qtyDelta, actorID).Scan(&id)
	if err != nil {
		return nil, err
	}
	return &id, nil
}

func (r *ERPWMSRepo) ListSerials(ctx context.Context, itemID, warehouseID *int64, status, query string) ([]model.ERPStockSerial, error) {
	where := []string{"1=1"}
	args := []any{}
	idx := 1
	if itemID != nil && *itemID > 0 {
		where = append(where, fmt.Sprintf("s.item_id = $%d", idx))
		args = append(args, *itemID)
		idx++
	}
	if warehouseID != nil && *warehouseID > 0 {
		where = append(where, fmt.Sprintf("s.warehouse_id = $%d", idx))
		args = append(args, *warehouseID)
		idx++
	}
	if st := strings.TrimSpace(status); st != "" {
		where = append(where, fmt.Sprintf("s.status = $%d", idx))
		args = append(args, st)
		idx++
	}
	if q := strings.TrimSpace(query); q != "" {
		where = append(where, fmt.Sprintf("(s.serial_no ILIKE $%d OR i.item_code ILIKE $%d OR i.item_name ILIKE $%d)", idx, idx, idx))
		args = append(args, "%"+q+"%")
		idx++
	}

	rows, err := r.db.QueryContext(ctx, fmt.Sprintf(`
		SELECT s.id, s.serial_no, s.item_id, i.item_code, i.item_name,
		       s.warehouse_id, COALESCE(w.name, ''), s.batch_id, COALESCE(b.batch_no, ''),
		       s.status, s.customer_id, COALESCE(c.name, ''), s.supplier_id, COALESCE(sup.name, ''),
		       TO_CHAR(s.warranty_expiry_date, 'YYYY-MM-DD'), s.purchase_cost_cny,
		       s.last_voucher_type, s.last_voucher_id, s.notes, s.created_by, s.created_at, s.updated_at
		FROM erp_stock_serials s
		JOIN erp_items i ON i.id = s.item_id
		LEFT JOIN erp_warehouses w ON w.id = s.warehouse_id
		LEFT JOIN erp_stock_batches b ON b.id = s.batch_id
		LEFT JOIN trade_customers c ON c.id = s.customer_id
		LEFT JOIN trade_suppliers sup ON sup.id = s.supplier_id
		WHERE %s
		ORDER BY s.updated_at DESC, s.id DESC
		LIMIT 300
	`, strings.Join(where, " AND ")), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]model.ERPStockSerial, 0)
	for rows.Next() {
		var s model.ERPStockSerial
		var whID, batchID, custID, supID, lastVID, createdBy sql.NullInt64
		var warrantyExp sql.NullString
		if err := rows.Scan(
			&s.ID, &s.SerialNo, &s.ItemID, &s.ItemCode, &s.ItemName,
			&whID, &s.WarehouseName, &batchID, &s.BatchNo,
			&s.Status, &custID, &s.CustomerName, &supID, &s.SupplierName,
			&warrantyExp, &s.PurchaseCostCNY,
			&s.LastVoucherType, &lastVID, &s.Notes, &createdBy, &s.CreatedAt, &s.UpdatedAt,
		); err != nil {
			return nil, err
		}
		s.WarehouseID = wmsFromNullInt64(whID)
		s.BatchID = wmsFromNullInt64(batchID)
		s.CustomerID = wmsFromNullInt64(custID)
		s.SupplierID = wmsFromNullInt64(supID)
		s.LastVoucherID = wmsFromNullInt64(lastVID)
		s.CreatedBy = wmsFromNullInt64(createdBy)
		s.WarrantyExpiryDate = wmsFromNullString(warrantyExp)
		out = append(out, s)
	}
	return out, rows.Err()
}

func (r *ERPWMSRepo) CreateSerial(ctx context.Context, s *model.ERPStockSerial) (*model.ERPStockSerial, error) {
	err := r.db.QueryRowContext(ctx, `
		INSERT INTO erp_stock_serials (
			serial_no, item_id, warehouse_id, batch_id, status, customer_id, supplier_id,
			warranty_expiry_date, purchase_cost_cny, notes, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
		RETURNING id, created_at, updated_at
	`, s.SerialNo, s.ItemID, wmsNullInt64Ptr(s.WarehouseID), wmsNullInt64Ptr(s.BatchID), s.Status,
		wmsNullInt64Ptr(s.CustomerID), wmsNullInt64Ptr(s.SupplierID), wmsNullDatePtr(s.WarrantyExpiryDate),
		s.PurchaseCostCNY, s.Notes, wmsNullInt64Ptr(s.CreatedBy),
	).Scan(&s.ID, &s.CreatedAt, &s.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return s, nil
}

func (r *ERPWMSRepo) UpdateSerial(ctx context.Context, id int64, s *model.ERPStockSerial) (*model.ERPStockSerial, error) {
	err := r.db.QueryRowContext(ctx, `
		UPDATE erp_stock_serials
		SET serial_no = $1, warehouse_id = $2, batch_id = $3, status = $4,
		    customer_id = $5, supplier_id = $6, warranty_expiry_date = $7,
		    purchase_cost_cny = $8, notes = $9, updated_at = NOW()
		WHERE id = $10
		RETURNING id, item_id, created_at, updated_at
	`, s.SerialNo, wmsNullInt64Ptr(s.WarehouseID), wmsNullInt64Ptr(s.BatchID), s.Status,
		wmsNullInt64Ptr(s.CustomerID), wmsNullInt64Ptr(s.SupplierID), wmsNullDatePtr(s.WarrantyExpiryDate),
		s.PurchaseCostCNY, s.Notes, id,
	).Scan(&s.ID, &s.ItemID, &s.CreatedAt, &s.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return s, nil
}

func (r *ERPWMSRepo) UpsertSerialOnMoveTx(ctx context.Context, tx *sql.Tx, serialNo string, itemID, warehouseID int64, batchID *int64, inbound bool, unitCost float64, voucherType string, voucherID, actorID int64, customerID *int64, warrantyDays int) error {
	serialNo = strings.TrimSpace(serialNo)
	if serialNo == "" {
		return nil
	}
	ex := r.executor(tx)
	if inbound {
		_, err := ex.ExecContext(ctx, `
			INSERT INTO erp_stock_serials (
				serial_no, item_id, warehouse_id, batch_id, status,
				purchase_cost_cny, last_voucher_type, last_voucher_id, created_by
			) VALUES ($1,$2,$3,$4,'active',$5,$6,$7,$8)
			ON CONFLICT (serial_no) DO UPDATE SET
				warehouse_id = EXCLUDED.warehouse_id,
				batch_id = COALESCE(EXCLUDED.batch_id, erp_stock_serials.batch_id),
				status = 'active',
				purchase_cost_cny = CASE WHEN EXCLUDED.purchase_cost_cny > 0 THEN EXCLUDED.purchase_cost_cny ELSE erp_stock_serials.purchase_cost_cny END,
				last_voucher_type = EXCLUDED.last_voucher_type,
				last_voucher_id = EXCLUDED.last_voucher_id,
				updated_at = NOW()
		`, serialNo, itemID, warehouseID, wmsNullInt64Ptr(batchID), unitCost, voucherType, voucherID, actorID)
		return err
	}

	newStatus := "consumed"
	if voucherType == "delivery_note" {
		newStatus = "delivered"
	}
	var warrantyExp *string
	if voucherType == "delivery_note" && warrantyDays > 0 {
		s := time.Now().AddDate(0, 0, warrantyDays).Format("2006-01-02")
		warrantyExp = &s
	}
	_, err := ex.ExecContext(ctx, `
		UPDATE erp_stock_serials
		SET warehouse_id = NULL,
		    status = $1,
		    customer_id = COALESCE($2, customer_id),
		    warranty_expiry_date = COALESCE($3, warranty_expiry_date),
		    last_voucher_type = $4,
		    last_voucher_id = $5,
		    updated_at = NOW()
		WHERE serial_no = $6 AND item_id = $7
	`, newStatus, wmsNullInt64Ptr(customerID), wmsNullDatePtr(warrantyExp), voucherType, voucherID, serialNo, itemID)
	return err
}

// ============================================================================
// Stock Reservations
// ============================================================================

func (r *ERPWMSRepo) ListReservations(ctx context.Context, itemID, warehouseID *int64, status string) ([]model.ERPStockReservation, error) {
	where := []string{"1=1"}
	args := []any{}
	idx := 1
	if itemID != nil && *itemID > 0 {
		where = append(where, fmt.Sprintf("r.item_id = $%d", idx))
		args = append(args, *itemID)
		idx++
	}
	if warehouseID != nil && *warehouseID > 0 {
		where = append(where, fmt.Sprintf("r.warehouse_id = $%d", idx))
		args = append(args, *warehouseID)
		idx++
	}
	if st := strings.TrimSpace(status); st != "" {
		where = append(where, fmt.Sprintf("r.status = $%d", idx))
		args = append(args, st)
		idx++
	}
	rows, err := r.db.QueryContext(ctx, fmt.Sprintf(`
		SELECT r.id, r.item_id, i.item_code, i.item_name, r.warehouse_id, w.name,
		       r.voucher_type, r.voucher_id, r.voucher_item_id, r.reserved_qty, r.delivered_qty,
		       r.status, r.notes, r.created_by, r.created_at, r.updated_at
		FROM erp_stock_reservations r
		JOIN erp_items i ON i.id = r.item_id
		JOIN erp_warehouses w ON w.id = r.warehouse_id
		WHERE %s
		ORDER BY r.id DESC
	`, strings.Join(where, " AND ")), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]model.ERPStockReservation, 0)
	for rows.Next() {
		var res model.ERPStockReservation
		var vItemID, createdBy sql.NullInt64
		if err := rows.Scan(
			&res.ID, &res.ItemID, &res.ItemCode, &res.ItemName, &res.WarehouseID, &res.WarehouseName,
			&res.VoucherType, &res.VoucherID, &vItemID, &res.ReservedQty, &res.DeliveredQty,
			&res.Status, &res.Notes, &createdBy, &res.CreatedAt, &res.UpdatedAt,
		); err != nil {
			return nil, err
		}
		res.VoucherItemID = wmsFromNullInt64(vItemID)
		res.CreatedBy = wmsFromNullInt64(createdBy)
		out = append(out, res)
	}
	return out, rows.Err()
}

func (r *ERPWMSRepo) GetReservationByIDTx(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPStockReservation, error) {
	ex := r.executor(tx)
	var res model.ERPStockReservation
	var vItemID, createdBy sql.NullInt64
	err := ex.QueryRowContext(ctx, `
		SELECT r.id, r.item_id, i.item_code, i.item_name, r.warehouse_id, w.name,
		       r.voucher_type, r.voucher_id, r.voucher_item_id, r.reserved_qty, r.delivered_qty,
		       r.status, r.notes, r.created_by, r.created_at, r.updated_at
		FROM erp_stock_reservations r
		JOIN erp_items i ON i.id = r.item_id
		JOIN erp_warehouses w ON w.id = r.warehouse_id
		WHERE r.id = $1
	`, id).Scan(
		&res.ID, &res.ItemID, &res.ItemCode, &res.ItemName, &res.WarehouseID, &res.WarehouseName,
		&res.VoucherType, &res.VoucherID, &vItemID, &res.ReservedQty, &res.DeliveredQty,
		&res.Status, &res.Notes, &createdBy, &res.CreatedAt, &res.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	res.VoucherItemID = wmsFromNullInt64(vItemID)
	res.CreatedBy = wmsFromNullInt64(createdBy)
	return &res, nil
}

func (r *ERPWMSRepo) CreateReservationTx(ctx context.Context, tx *sql.Tx, res *model.ERPStockReservation) (*model.ERPStockReservation, error) {
	ex := r.executor(tx)
	err := ex.QueryRowContext(ctx, `
		INSERT INTO erp_stock_reservations (
			item_id, warehouse_id, voucher_type, voucher_id, voucher_item_id,
			reserved_qty, delivered_qty, status, notes, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,0,'reserved',$7,$8)
		RETURNING id, created_at, updated_at
	`, res.ItemID, res.WarehouseID, res.VoucherType, res.VoucherID, wmsNullInt64Ptr(res.VoucherItemID),
		res.ReservedQty, res.Notes, wmsNullInt64Ptr(res.CreatedBy),
	).Scan(&res.ID, &res.CreatedAt, &res.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return r.GetReservationByIDTx(ctx, tx, res.ID)
}

func (r *ERPWMSRepo) UpdateReservationStatusTx(ctx context.Context, tx *sql.Tx, id int64, status string) error {
	ex := r.executor(tx)
	_, err := ex.ExecContext(ctx, `UPDATE erp_stock_reservations SET status = $1, updated_at = NOW() WHERE id = $2`, status, id)
	return err
}

// ============================================================================
// Stock Entries
// ============================================================================

func (r *ERPWMSRepo) ListStockEntries(ctx context.Context, f model.ERPStockEntryFilter) ([]model.ERPStockEntry, int64, error) {
	where := []string{"1=1"}
	args := []any{}
	idx := 1
	if p := strings.TrimSpace(f.Purpose); p != "" {
		where = append(where, fmt.Sprintf("se.purpose = $%d", idx))
		args = append(args, p)
		idx++
	}
	if ds := strings.TrimSpace(f.DocStatus); ds != "" {
		where = append(where, fmt.Sprintf("se.doc_status = $%d", idx))
		args = append(args, ds)
		idx++
	}
	if f.WarehouseID != nil && *f.WarehouseID > 0 {
		where = append(where, fmt.Sprintf("(se.from_warehouse_id = $%d OR se.to_warehouse_id = $%d)", idx, idx))
		args = append(args, *f.WarehouseID)
		idx++
	}
	if q := strings.TrimSpace(f.Query); q != "" {
		where = append(where, fmt.Sprintf("(se.entry_no ILIKE $%d OR se.remarks ILIKE $%d)", idx, idx))
		args = append(args, "%"+q+"%")
		idx++
	}
	whereClause := strings.Join(where, " AND ")

	var total int64
	if err := r.db.QueryRowContext(ctx, "SELECT COUNT(*) FROM erp_stock_entries se WHERE "+whereClause, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	page, size := wmsNormalizePageSize(f.Page, f.Size, 20, 100)
	offset := (page - 1) * size
	query := fmt.Sprintf(`
		SELECT se.id, se.entry_no, se.purpose, se.doc_status,
		       se.from_warehouse_id, COALESCE(fw.name, ''),
		       se.to_warehouse_id, COALESCE(tw.name, ''),
		       se.add_to_transit, se.outgoing_entry_id, se.transit_completed,
		       se.posting_at, se.total_incoming_value, se.total_outgoing_value, se.additional_cost,
		       se.source_doc_type, se.source_doc_id, se.project_id, se.cost_center_id,
		       se.amended_from_id, se.remarks, COALESCE(se.custom_fields, '{}'::jsonb),
		       se.created_by, se.submitted_by, se.submitted_at, se.cancelled_by, se.cancelled_at,
		       se.created_at, se.updated_at
		FROM erp_stock_entries se
		LEFT JOIN erp_warehouses fw ON fw.id = se.from_warehouse_id
		LEFT JOIN erp_warehouses tw ON tw.id = se.to_warehouse_id
		WHERE %s
		ORDER BY se.posting_at DESC, se.id DESC
		LIMIT $%d OFFSET $%d
	`, whereClause, idx, idx+1)
	args = append(args, size, offset)

	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := make([]model.ERPStockEntry, 0, size)
	for rows.Next() {
		se, err := scanStockEntryRow(rows)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, *se)
	}
	return out, total, rows.Err()
}

func (r *ERPWMSRepo) GetStockEntryByID(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPStockEntry, error) {
	ex := r.executor(tx)
	row := ex.QueryRowContext(ctx, `
		SELECT se.id, se.entry_no, se.purpose, se.doc_status,
		       se.from_warehouse_id, COALESCE(fw.name, ''),
		       se.to_warehouse_id, COALESCE(tw.name, ''),
		       se.add_to_transit, se.outgoing_entry_id, se.transit_completed,
		       se.posting_at, se.total_incoming_value, se.total_outgoing_value, se.additional_cost,
		       se.source_doc_type, se.source_doc_id, se.project_id, se.cost_center_id,
		       se.amended_from_id, se.remarks, COALESCE(se.custom_fields, '{}'::jsonb),
		       se.created_by, se.submitted_by, se.submitted_at, se.cancelled_by, se.cancelled_at,
		       se.created_at, se.updated_at
		FROM erp_stock_entries se
		LEFT JOIN erp_warehouses fw ON fw.id = se.from_warehouse_id
		LEFT JOIN erp_warehouses tw ON tw.id = se.to_warehouse_id
		WHERE se.id = $1
	`, id)
	se, err := scanStockEntryRow(row)
	if err != nil {
		return nil, err
	}
	items, err := r.listStockEntryItems(ctx, tx, se.ID)
	if err != nil {
		return nil, err
	}
	se.Items = items
	return se, nil
}

func scanStockEntryRow(s wmsRowScanner) (*model.ERPStockEntry, error) {
	var se model.ERPStockEntry
	var fromWh, toWh, outEntryID, srcDocID, projID, ccID, amendID, createdBy, subBy, canBy sql.NullInt64
	var subAt, canAt sql.NullTime
	var cfRaw []byte
	if err := s.Scan(
		&se.ID, &se.EntryNo, &se.Purpose, &se.DocStatus,
		&fromWh, &se.FromWarehouseName, &toWh, &se.ToWarehouseName,
		&se.AddToTransit, &outEntryID, &se.TransitCompleted,
		&se.PostingAt, &se.TotalIncomingValue, &se.TotalOutgoingValue, &se.AdditionalCost,
		&se.SourceDocType, &srcDocID, &projID, &ccID,
		&amendID, &se.Remarks, &cfRaw,
		&createdBy, &subBy, &subAt, &canBy, &canAt,
		&se.CreatedAt, &se.UpdatedAt,
	); err != nil {
		return nil, err
	}
	se.FromWarehouseID = wmsFromNullInt64(fromWh)
	se.ToWarehouseID = wmsFromNullInt64(toWh)
	se.OutgoingEntryID = wmsFromNullInt64(outEntryID)
	se.SourceDocID = wmsFromNullInt64(srcDocID)
	se.ProjectID = wmsFromNullInt64(projID)
	se.CostCenterID = wmsFromNullInt64(ccID)
	se.AmendedFromID = wmsFromNullInt64(amendID)
	se.CreatedBy = wmsFromNullInt64(createdBy)
	se.SubmittedBy = wmsFromNullInt64(subBy)
	se.SubmittedAt = wmsFromNullTime(subAt)
	se.CancelledBy = wmsFromNullInt64(canBy)
	se.CancelledAt = wmsFromNullTime(canAt)
	se.CustomFields = map[string]any{}
	if len(cfRaw) > 0 {
		_ = json.Unmarshal(cfRaw, &se.CustomFields)
	}
	se.Items = []model.ERPStockEntryItem{}
	return &se, nil
}

func (r *ERPWMSRepo) listStockEntryItems(ctx context.Context, tx *sql.Tx, entryID int64) ([]model.ERPStockEntryItem, error) {
	ex := r.executor(tx)
	rows, err := ex.QueryContext(ctx, `
		SELECT si.id, si.entry_id, si.line_no, si.item_id, i.item_code, i.item_name,
		       si.from_warehouse_id, COALESCE(fw.name, ''),
		       si.to_warehouse_id, COALESCE(tw.name, ''),
		       si.qty, si.uom, si.conversion_factor, si.stock_qty, si.basic_rate,
		       si.additional_cost, si.valuation_rate, si.amount, si.batch_no,
		       COALESCE(si.serial_nos, '[]'::jsonb), si.is_finished_item, si.remarks
		FROM erp_stock_entry_items si
		JOIN erp_items i ON i.id = si.item_id
		LEFT JOIN erp_warehouses fw ON fw.id = si.from_warehouse_id
		LEFT JOIN erp_warehouses tw ON tw.id = si.to_warehouse_id
		WHERE si.entry_id = $1
		ORDER BY si.line_no ASC, si.id ASC
	`, entryID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]model.ERPStockEntryItem, 0)
	for rows.Next() {
		var it model.ERPStockEntryItem
		var fw, tw sql.NullInt64
		var serialRaw []byte
		if err := rows.Scan(
			&it.ID, &it.EntryID, &it.LineNo, &it.ItemID, &it.ItemCode, &it.ItemName,
			&fw, &it.FromWarehouseName, &tw, &it.ToWarehouseName,
			&it.Qty, &it.UOM, &it.ConversionFactor, &it.StockQty, &it.BasicRate,
			&it.AdditionalCost, &it.ValuationRate, &it.Amount, &it.BatchNo,
			&serialRaw, &it.IsFinishedItem, &it.Remarks,
		); err != nil {
			return nil, err
		}
		it.FromWarehouseID = wmsFromNullInt64(fw)
		it.ToWarehouseID = wmsFromNullInt64(tw)
		it.SerialNos = []string{}
		if len(serialRaw) > 0 {
			_ = json.Unmarshal(serialRaw, &it.SerialNos)
		}
		out = append(out, it)
	}
	return out, rows.Err()
}

func (r *ERPWMSRepo) CreateStockEntryTx(ctx context.Context, tx *sql.Tx, se *model.ERPStockEntry) (*model.ERPStockEntry, error) {
	ex := r.executor(tx)
	cfRaw, _ := json.Marshal(se.CustomFields)
	if len(cfRaw) == 0 || string(cfRaw) == "null" {
		cfRaw = []byte("{}")
	}
	var id int64
	err := ex.QueryRowContext(ctx, `
		INSERT INTO erp_stock_entries (
			entry_no, purpose, doc_status, from_warehouse_id, to_warehouse_id,
			add_to_transit, outgoing_entry_id, transit_completed, posting_at,
			total_incoming_value, total_outgoing_value, additional_cost,
			source_doc_type, source_doc_id, project_id, cost_center_id,
			amended_from_id, remarks, custom_fields, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
		RETURNING id
	`,
		se.EntryNo, se.Purpose, se.DocStatus, wmsNullInt64Ptr(se.FromWarehouseID), wmsNullInt64Ptr(se.ToWarehouseID),
		se.AddToTransit, wmsNullInt64Ptr(se.OutgoingEntryID), se.TransitCompleted, se.PostingAt,
		se.TotalIncomingValue, se.TotalOutgoingValue, se.AdditionalCost,
		se.SourceDocType, wmsNullInt64Ptr(se.SourceDocID), wmsNullInt64Ptr(se.ProjectID), wmsNullInt64Ptr(se.CostCenterID),
		wmsNullInt64Ptr(se.AmendedFromID), se.Remarks, cfRaw, wmsNullInt64Ptr(se.CreatedBy),
	).Scan(&id)
	if err != nil {
		return nil, err
	}
	if err := r.replaceStockEntryItemsTx(ctx, tx, id, se.Items); err != nil {
		return nil, err
	}
	return r.GetStockEntryByID(ctx, tx, id)
}

func (r *ERPWMSRepo) UpdateStockEntryTx(ctx context.Context, tx *sql.Tx, id int64, se *model.ERPStockEntry) (*model.ERPStockEntry, error) {
	ex := r.executor(tx)
	cfRaw, _ := json.Marshal(se.CustomFields)
	if len(cfRaw) == 0 || string(cfRaw) == "null" {
		cfRaw = []byte("{}")
	}
	res, err := ex.ExecContext(ctx, `
		UPDATE erp_stock_entries SET
			purpose = $1, from_warehouse_id = $2, to_warehouse_id = $3,
			add_to_transit = $4, outgoing_entry_id = $5, posting_at = $6,
			total_incoming_value = $7, total_outgoing_value = $8, additional_cost = $9,
			source_doc_type = $10, source_doc_id = $11, project_id = $12, cost_center_id = $13,
			remarks = $14, custom_fields = $15, updated_at = NOW()
		WHERE id = $16 AND doc_status = 'draft'
	`,
		se.Purpose, wmsNullInt64Ptr(se.FromWarehouseID), wmsNullInt64Ptr(se.ToWarehouseID),
		se.AddToTransit, wmsNullInt64Ptr(se.OutgoingEntryID), se.PostingAt,
		se.TotalIncomingValue, se.TotalOutgoingValue, se.AdditionalCost,
		se.SourceDocType, wmsNullInt64Ptr(se.SourceDocID), wmsNullInt64Ptr(se.ProjectID), wmsNullInt64Ptr(se.CostCenterID),
		se.Remarks, cfRaw, id,
	)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	if err := r.replaceStockEntryItemsTx(ctx, tx, id, se.Items); err != nil {
		return nil, err
	}
	return r.GetStockEntryByID(ctx, tx, id)
}

func (r *ERPWMSRepo) replaceStockEntryItemsTx(ctx context.Context, tx *sql.Tx, entryID int64, items []model.ERPStockEntryItem) error {
	ex := r.executor(tx)
	if _, err := ex.ExecContext(ctx, `DELETE FROM erp_stock_entry_items WHERE entry_id = $1`, entryID); err != nil {
		return err
	}
	for i, it := range items {
		serRaw, _ := json.Marshal(it.SerialNos)
		if len(serRaw) == 0 || string(serRaw) == "null" {
			serRaw = []byte("[]")
		}
		if _, err := ex.ExecContext(ctx, `
			INSERT INTO erp_stock_entry_items (
				entry_id, line_no, item_id, from_warehouse_id, to_warehouse_id,
				qty, uom, conversion_factor, stock_qty, basic_rate, additional_cost,
				valuation_rate, amount, batch_no, serial_nos, is_finished_item, remarks
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
		`,
			entryID, i+1, it.ItemID, wmsNullInt64Ptr(it.FromWarehouseID), wmsNullInt64Ptr(it.ToWarehouseID),
			it.Qty, it.UOM, it.ConversionFactor, it.StockQty, it.BasicRate, it.AdditionalCost,
			it.ValuationRate, it.Amount, it.BatchNo, serRaw, it.IsFinishedItem, it.Remarks,
		); err != nil {
			return err
		}
	}
	return nil
}

func (r *ERPWMSRepo) UpdateStockEntrySubmittedTx(ctx context.Context, tx *sql.Tx, id, actorID int64, totalIn, totalOut float64, items []model.ERPStockEntryItem) error {
	ex := r.executor(tx)
	for _, it := range items {
		if it.ID > 0 {
			if _, err := ex.ExecContext(ctx, `
				UPDATE erp_stock_entry_items SET valuation_rate = $1, amount = $2 WHERE id = $3
			`, it.ValuationRate, it.Amount, it.ID); err != nil {
				return err
			}
		}
	}
	_, err := ex.ExecContext(ctx, `
		UPDATE erp_stock_entries
		SET doc_status = 'submitted', total_incoming_value = $1, total_outgoing_value = $2,
		    submitted_by = $3, submitted_at = NOW(), updated_at = NOW()
		WHERE id = $4
	`, totalIn, totalOut, actorID, id)
	return err
}

func (r *ERPWMSRepo) UpdateStockEntryCancelledTx(ctx context.Context, tx *sql.Tx, id, actorID int64) error {
	ex := r.executor(tx)
	_, err := ex.ExecContext(ctx, `
		UPDATE erp_stock_entries
		SET doc_status = 'cancelled', cancelled_by = $1, cancelled_at = NOW(), updated_at = NOW()
		WHERE id = $2
	`, actorID, id)
	return err
}

func (r *ERPWMSRepo) MarkTransitCompletedTx(ctx context.Context, tx *sql.Tx, outgoingEntryID int64) error {
	ex := r.executor(tx)
	_, err := ex.ExecContext(ctx, `
		UPDATE erp_stock_entries SET transit_completed = TRUE, updated_at = NOW() WHERE id = $1
	`, outgoingEntryID)
	return err
}

// ============================================================================
// Stock Reconciliations
// ============================================================================

func (r *ERPWMSRepo) ListReconciliations(ctx context.Context, docStatus string, warehouseID *int64, page, size int) ([]model.ERPStockReconciliation, int64, error) {
	where := []string{"1=1"}
	args := []any{}
	idx := 1
	if ds := strings.TrimSpace(docStatus); ds != "" {
		where = append(where, fmt.Sprintf("sr.doc_status = $%d", idx))
		args = append(args, ds)
		idx++
	}
	if warehouseID != nil && *warehouseID > 0 {
		where = append(where, fmt.Sprintf("sr.warehouse_id = $%d", idx))
		args = append(args, *warehouseID)
		idx++
	}
	whereClause := strings.Join(where, " AND ")

	var total int64
	if err := r.db.QueryRowContext(ctx, "SELECT COUNT(*) FROM erp_stock_reconciliations sr WHERE "+whereClause, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	page, size = wmsNormalizePageSize(page, size, 20, 100)
	offset := (page - 1) * size

	rows, err := r.db.QueryContext(ctx, fmt.Sprintf(`
		SELECT sr.id, sr.reco_no, sr.purpose, sr.warehouse_id, COALESCE(w.name, ''),
		       sr.doc_status, sr.posting_at, sr.total_qty_diff, sr.total_value_diff,
		       sr.remarks, sr.created_by, sr.submitted_by, sr.submitted_at, sr.created_at, sr.updated_at
		FROM erp_stock_reconciliations sr
		LEFT JOIN erp_warehouses w ON w.id = sr.warehouse_id
		WHERE %s
		ORDER BY sr.posting_at DESC, sr.id DESC
		LIMIT $%d OFFSET $%d
	`, whereClause, idx, idx+1), append(args, size, offset)...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := make([]model.ERPStockReconciliation, 0, size)
	for rows.Next() {
		sr, err := scanReconciliationRow(rows)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, *sr)
	}
	return out, total, rows.Err()
}

func (r *ERPWMSRepo) GetReconciliationByID(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPStockReconciliation, error) {
	ex := r.executor(tx)
	row := ex.QueryRowContext(ctx, `
		SELECT sr.id, sr.reco_no, sr.purpose, sr.warehouse_id, COALESCE(w.name, ''),
		       sr.doc_status, sr.posting_at, sr.total_qty_diff, sr.total_value_diff,
		       sr.remarks, sr.created_by, sr.submitted_by, sr.submitted_at, sr.created_at, sr.updated_at
		FROM erp_stock_reconciliations sr
		LEFT JOIN erp_warehouses w ON w.id = sr.warehouse_id
		WHERE sr.id = $1
	`, id)
	sr, err := scanReconciliationRow(row)
	if err != nil {
		return nil, err
	}
	rows, err := ex.QueryContext(ctx, `
		SELECT sri.id, sri.reconciliation_id, sri.line_no, sri.item_id, i.item_code, i.item_name,
		       sri.warehouse_id, w.name, sri.current_qty, sri.counted_qty, sri.qty_diff,
		       sri.current_valuation_rate, sri.valuation_rate, sri.value_diff, sri.batch_no, sri.remarks
		FROM erp_stock_reconciliation_items sri
		JOIN erp_items i ON i.id = sri.item_id
		JOIN erp_warehouses w ON w.id = sri.warehouse_id
		WHERE sri.reconciliation_id = $1
		ORDER BY sri.line_no ASC, sri.id ASC
	`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var it model.ERPStockReconciliationItem
		if err := rows.Scan(
			&it.ID, &it.ReconciliationID, &it.LineNo, &it.ItemID, &it.ItemCode, &it.ItemName,
			&it.WarehouseID, &it.WarehouseName, &it.CurrentQty, &it.CountedQty, &it.QtyDiff,
			&it.CurrentValuationRate, &it.ValuationRate, &it.ValueDiff, &it.BatchNo, &it.Remarks,
		); err != nil {
			return nil, err
		}
		sr.Items = append(sr.Items, it)
	}
	return sr, rows.Err()
}

func scanReconciliationRow(s wmsRowScanner) (*model.ERPStockReconciliation, error) {
	var sr model.ERPStockReconciliation
	var whID, createdBy, subBy sql.NullInt64
	var subAt sql.NullTime
	if err := s.Scan(
		&sr.ID, &sr.RecoNo, &sr.Purpose, &whID, &sr.WarehouseName,
		&sr.DocStatus, &sr.PostingAt, &sr.TotalQtyDiff, &sr.TotalValueDiff,
		&sr.Remarks, &createdBy, &subBy, &subAt, &sr.CreatedAt, &sr.UpdatedAt,
	); err != nil {
		return nil, err
	}
	sr.WarehouseID = wmsFromNullInt64(whID)
	sr.CreatedBy = wmsFromNullInt64(createdBy)
	sr.SubmittedBy = wmsFromNullInt64(subBy)
	sr.SubmittedAt = wmsFromNullTime(subAt)
	sr.Items = []model.ERPStockReconciliationItem{}
	return &sr, nil
}

func (r *ERPWMSRepo) CreateReconciliationTx(ctx context.Context, tx *sql.Tx, sr *model.ERPStockReconciliation) (*model.ERPStockReconciliation, error) {
	ex := r.executor(tx)
	var id int64
	err := ex.QueryRowContext(ctx, `
		INSERT INTO erp_stock_reconciliations (
			reco_no, purpose, warehouse_id, doc_status, posting_at,
			total_qty_diff, total_value_diff, remarks, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
		RETURNING id
	`, sr.RecoNo, sr.Purpose, wmsNullInt64Ptr(sr.WarehouseID), sr.DocStatus, sr.PostingAt,
		sr.TotalQtyDiff, sr.TotalValueDiff, sr.Remarks, wmsNullInt64Ptr(sr.CreatedBy),
	).Scan(&id)
	if err != nil {
		return nil, err
	}
	if err := r.replaceReconciliationItemsTx(ctx, tx, id, sr.Items); err != nil {
		return nil, err
	}
	return r.GetReconciliationByID(ctx, tx, id)
}

func (r *ERPWMSRepo) UpdateReconciliationTx(ctx context.Context, tx *sql.Tx, id int64, sr *model.ERPStockReconciliation) (*model.ERPStockReconciliation, error) {
	ex := r.executor(tx)
	res, err := ex.ExecContext(ctx, `
		UPDATE erp_stock_reconciliations
		SET purpose = $1, warehouse_id = $2, posting_at = $3, total_qty_diff = $4,
		    total_value_diff = $5, remarks = $6, updated_at = NOW()
		WHERE id = $7 AND doc_status = 'draft'
	`, sr.Purpose, wmsNullInt64Ptr(sr.WarehouseID), sr.PostingAt, sr.TotalQtyDiff, sr.TotalValueDiff, sr.Remarks, id)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	if err := r.replaceReconciliationItemsTx(ctx, tx, id, sr.Items); err != nil {
		return nil, err
	}
	return r.GetReconciliationByID(ctx, tx, id)
}

func (r *ERPWMSRepo) replaceReconciliationItemsTx(ctx context.Context, tx *sql.Tx, recoID int64, items []model.ERPStockReconciliationItem) error {
	ex := r.executor(tx)
	if _, err := ex.ExecContext(ctx, `DELETE FROM erp_stock_reconciliation_items WHERE reconciliation_id = $1`, recoID); err != nil {
		return err
	}
	for i, it := range items {
		if _, err := ex.ExecContext(ctx, `
			INSERT INTO erp_stock_reconciliation_items (
				reconciliation_id, line_no, item_id, warehouse_id, current_qty, counted_qty,
				qty_diff, current_valuation_rate, valuation_rate, value_diff, batch_no, remarks
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
		`, recoID, i+1, it.ItemID, it.WarehouseID, it.CurrentQty, it.CountedQty,
			it.QtyDiff, it.CurrentValuationRate, it.ValuationRate, it.ValueDiff, it.BatchNo, it.Remarks,
		); err != nil {
			return err
		}
	}
	return nil
}

func (r *ERPWMSRepo) UpdateReconciliationSubmittedTx(ctx context.Context, tx *sql.Tx, id, actorID int64, totalQtyDiff, totalValDiff float64, items []model.ERPStockReconciliationItem) error {
	ex := r.executor(tx)
	for _, it := range items {
		if _, err := ex.ExecContext(ctx, `
			UPDATE erp_stock_reconciliation_items
			SET current_qty = $1, qty_diff = $2, current_valuation_rate = $3, valuation_rate = $4, value_diff = $5
			WHERE id = $6
		`, it.CurrentQty, it.QtyDiff, it.CurrentValuationRate, it.ValuationRate, it.ValueDiff, it.ID); err != nil {
			return err
		}
	}
	_, err := ex.ExecContext(ctx, `
		UPDATE erp_stock_reconciliations
		SET doc_status = 'submitted', total_qty_diff = $1, total_value_diff = $2,
		    submitted_by = $3, submitted_at = NOW(), updated_at = NOW()
		WHERE id = $4
	`, totalQtyDiff, totalValDiff, actorID, id)
	return err
}

// ============================================================================
// Purchase Receipts
// ============================================================================

func (r *ERPWMSRepo) ListPurchaseReceipts(ctx context.Context, f model.ERPPurchaseReceiptFilter) ([]model.ERPPurchaseReceipt, int64, error) {
	where := []string{"1=1"}
	args := []any{}
	idx := 1
	if f.SupplierID != nil && *f.SupplierID > 0 {
		where = append(where, fmt.Sprintf("pr.supplier_id = $%d", idx))
		args = append(args, *f.SupplierID)
		idx++
	}
	if f.TradeOrderID != nil && *f.TradeOrderID > 0 {
		where = append(where, fmt.Sprintf("pr.trade_order_id = $%d", idx))
		args = append(args, *f.TradeOrderID)
		idx++
	}
	if ds := strings.TrimSpace(f.DocStatus); ds != "" {
		where = append(where, fmt.Sprintf("pr.doc_status = $%d", idx))
		args = append(args, ds)
		idx++
	}
	if f.IsReturn != nil {
		where = append(where, fmt.Sprintf("pr.is_return = $%d", idx))
		args = append(args, *f.IsReturn)
		idx++
	}
	if q := strings.TrimSpace(f.Query); q != "" {
		where = append(where, fmt.Sprintf("(pr.receipt_no ILIKE $%d OR pr.supplier_name ILIKE $%d OR pr.remarks ILIKE $%d)", idx, idx, idx))
		args = append(args, "%"+q+"%")
		idx++
	}
	whereClause := strings.Join(where, " AND ")

	var total int64
	if err := r.db.QueryRowContext(ctx, "SELECT COUNT(*) FROM erp_purchase_receipts pr WHERE "+whereClause, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	page, size := wmsNormalizePageSize(f.Page, f.Size, 20, 100)
	offset := (page - 1) * size

	rows, err := r.db.QueryContext(ctx, fmt.Sprintf(`
		SELECT pr.id, pr.receipt_no, pr.supplier_id, COALESCE(NULLIF(pr.supplier_name,''), COALESCE(sup.name,'')),
		       pr.purchase_order_id, pr.trade_order_id, pr.is_return, pr.return_against_id,
		       pr.doc_status, pr.posting_at,
		       pr.accepted_warehouse_id, COALESCE(aw.name, ''),
		       pr.rejected_warehouse_id, COALESCE(rw.name, ''),
		       pr.currency, pr.exchange_rate_cny, pr.total_qty, pr.total_rejected_qty,
		       pr.total_amount, pr.total_amount_cny, pr.landed_cost_total_cny,
		       pr.remarks, COALESCE(pr.custom_fields, '{}'::jsonb),
		       pr.created_by, pr.submitted_by, pr.submitted_at, pr.cancelled_by, pr.cancelled_at,
		       pr.created_at, pr.updated_at
		FROM erp_purchase_receipts pr
		LEFT JOIN trade_suppliers sup ON sup.id = pr.supplier_id
		LEFT JOIN erp_warehouses aw ON aw.id = pr.accepted_warehouse_id
		LEFT JOIN erp_warehouses rw ON rw.id = pr.rejected_warehouse_id
		WHERE %s
		ORDER BY pr.posting_at DESC, pr.id DESC
		LIMIT $%d OFFSET $%d
	`, whereClause, idx, idx+1), append(args, size, offset)...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := make([]model.ERPPurchaseReceipt, 0, size)
	for rows.Next() {
		pr, err := scanPurchaseReceiptRow(rows)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, *pr)
	}
	return out, total, rows.Err()
}

func (r *ERPWMSRepo) GetPurchaseReceiptByID(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPPurchaseReceipt, error) {
	ex := r.executor(tx)
	row := ex.QueryRowContext(ctx, `
		SELECT pr.id, pr.receipt_no, pr.supplier_id, COALESCE(NULLIF(pr.supplier_name,''), COALESCE(sup.name,'')),
		       pr.purchase_order_id, pr.trade_order_id, pr.is_return, pr.return_against_id,
		       pr.doc_status, pr.posting_at,
		       pr.accepted_warehouse_id, COALESCE(aw.name, ''),
		       pr.rejected_warehouse_id, COALESCE(rw.name, ''),
		       pr.currency, pr.exchange_rate_cny, pr.total_qty, pr.total_rejected_qty,
		       pr.total_amount, pr.total_amount_cny, pr.landed_cost_total_cny,
		       pr.remarks, COALESCE(pr.custom_fields, '{}'::jsonb),
		       pr.created_by, pr.submitted_by, pr.submitted_at, pr.cancelled_by, pr.cancelled_at,
		       pr.created_at, pr.updated_at
		FROM erp_purchase_receipts pr
		LEFT JOIN trade_suppliers sup ON sup.id = pr.supplier_id
		LEFT JOIN erp_warehouses aw ON aw.id = pr.accepted_warehouse_id
		LEFT JOIN erp_warehouses rw ON rw.id = pr.rejected_warehouse_id
		WHERE pr.id = $1
	`, id)
	pr, err := scanPurchaseReceiptRow(row)
	if err != nil {
		return nil, err
	}
	rows, err := ex.QueryContext(ctx, `
		SELECT pri.id, pri.receipt_id, pri.line_no, pri.item_id, i.item_code, i.item_name,
		       pri.uom, pri.received_qty, pri.accepted_qty, pri.rejected_qty,
		       pri.accepted_warehouse_id, COALESCE(aw.name, ''),
		       pri.rejected_warehouse_id, COALESCE(rw.name, ''),
		       pri.unit_price, pri.unit_cost_cny, pri.landed_cost_cny, pri.amount, pri.amount_cny,
		       pri.batch_no, COALESCE(pri.serial_nos, '[]'::jsonb),
		       pri.quality_inspection_id, pri.purchase_order_item_id, pri.trade_order_item_id, pri.remarks
		FROM erp_purchase_receipt_items pri
		JOIN erp_items i ON i.id = pri.item_id
		LEFT JOIN erp_warehouses aw ON aw.id = pri.accepted_warehouse_id
		LEFT JOIN erp_warehouses rw ON rw.id = pri.rejected_warehouse_id
		WHERE pri.receipt_id = $1
		ORDER BY pri.line_no ASC, pri.id ASC
	`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var it model.ERPPurchaseReceiptItem
		var awID, rwID, qcID, poItemID, tradeItemID sql.NullInt64
		var serRaw []byte
		if err := rows.Scan(
			&it.ID, &it.ReceiptID, &it.LineNo, &it.ItemID, &it.ItemCode, &it.ItemName,
			&it.UOM, &it.ReceivedQty, &it.AcceptedQty, &it.RejectedQty,
			&awID, &it.AcceptedWarehouseName, &rwID, &it.RejectedWarehouseName,
			&it.UnitPrice, &it.UnitCostCNY, &it.LandedCostCNY, &it.Amount, &it.AmountCNY,
			&it.BatchNo, &serRaw, &qcID, &poItemID, &tradeItemID, &it.Remarks,
		); err != nil {
			return nil, err
		}
		it.AcceptedWarehouseID = wmsFromNullInt64(awID)
		it.RejectedWarehouseID = wmsFromNullInt64(rwID)
		it.QualityInspectionID = wmsFromNullInt64(qcID)
		it.PurchaseOrderItemID = wmsFromNullInt64(poItemID)
		it.TradeOrderItemID = wmsFromNullInt64(tradeItemID)
		it.SerialNos = []string{}
		if len(serRaw) > 0 {
			_ = json.Unmarshal(serRaw, &it.SerialNos)
		}
		pr.Items = append(pr.Items, it)
	}
	return pr, rows.Err()
}

func scanPurchaseReceiptRow(s wmsRowScanner) (*model.ERPPurchaseReceipt, error) {
	var pr model.ERPPurchaseReceipt
	var supID, poID, toID, retAgainstID, awID, rwID, createdBy, subBy, canBy sql.NullInt64
	var subAt, canAt sql.NullTime
	var cfRaw []byte
	if err := s.Scan(
		&pr.ID, &pr.ReceiptNo, &supID, &pr.SupplierName,
		&poID, &toID, &pr.IsReturn, &retAgainstID,
		&pr.DocStatus, &pr.PostingAt,
		&awID, &pr.AcceptedWarehouseName, &rwID, &pr.RejectedWarehouseName,
		&pr.Currency, &pr.ExchangeRateCNY, &pr.TotalQty, &pr.TotalRejectedQty,
		&pr.TotalAmount, &pr.TotalAmountCNY, &pr.LandedCostTotalCNY,
		&pr.Remarks, &cfRaw,
		&createdBy, &subBy, &subAt, &canBy, &canAt,
		&pr.CreatedAt, &pr.UpdatedAt,
	); err != nil {
		return nil, err
	}
	pr.SupplierID = wmsFromNullInt64(supID)
	pr.PurchaseOrderID = wmsFromNullInt64(poID)
	pr.TradeOrderID = wmsFromNullInt64(toID)
	pr.ReturnAgainstID = wmsFromNullInt64(retAgainstID)
	pr.AcceptedWarehouseID = wmsFromNullInt64(awID)
	pr.RejectedWarehouseID = wmsFromNullInt64(rwID)
	pr.CreatedBy = wmsFromNullInt64(createdBy)
	pr.SubmittedBy = wmsFromNullInt64(subBy)
	pr.SubmittedAt = wmsFromNullTime(subAt)
	pr.CancelledBy = wmsFromNullInt64(canBy)
	pr.CancelledAt = wmsFromNullTime(canAt)
	pr.CustomFields = map[string]any{}
	if len(cfRaw) > 0 {
		_ = json.Unmarshal(cfRaw, &pr.CustomFields)
	}
	pr.Items = []model.ERPPurchaseReceiptItem{}
	return &pr, nil
}

func (r *ERPWMSRepo) CreatePurchaseReceiptTx(ctx context.Context, tx *sql.Tx, pr *model.ERPPurchaseReceipt) (*model.ERPPurchaseReceipt, error) {
	ex := r.executor(tx)
	cfRaw, _ := json.Marshal(pr.CustomFields)
	if len(cfRaw) == 0 || string(cfRaw) == "null" {
		cfRaw = []byte("{}")
	}
	var id int64
	err := ex.QueryRowContext(ctx, `
		INSERT INTO erp_purchase_receipts (
			receipt_no, supplier_id, supplier_name, purchase_order_id, trade_order_id,
			is_return, return_against_id, doc_status, posting_at,
			accepted_warehouse_id, rejected_warehouse_id, currency, exchange_rate_cny,
			total_qty, total_rejected_qty, total_amount, total_amount_cny, landed_cost_total_cny,
			remarks, custom_fields, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
		RETURNING id
	`,
		pr.ReceiptNo, wmsNullInt64Ptr(pr.SupplierID), pr.SupplierName, wmsNullInt64Ptr(pr.PurchaseOrderID), wmsNullInt64Ptr(pr.TradeOrderID),
		pr.IsReturn, wmsNullInt64Ptr(pr.ReturnAgainstID), pr.DocStatus, pr.PostingAt,
		wmsNullInt64Ptr(pr.AcceptedWarehouseID), wmsNullInt64Ptr(pr.RejectedWarehouseID), pr.Currency, pr.ExchangeRateCNY,
		pr.TotalQty, pr.TotalRejectedQty, pr.TotalAmount, pr.TotalAmountCNY, pr.LandedCostTotalCNY,
		pr.Remarks, cfRaw, wmsNullInt64Ptr(pr.CreatedBy),
	).Scan(&id)
	if err != nil {
		return nil, err
	}
	if err := r.replacePurchaseReceiptItemsTx(ctx, tx, id, pr.Items); err != nil {
		return nil, err
	}
	return r.GetPurchaseReceiptByID(ctx, tx, id)
}

func (r *ERPWMSRepo) UpdatePurchaseReceiptTx(ctx context.Context, tx *sql.Tx, id int64, pr *model.ERPPurchaseReceipt) (*model.ERPPurchaseReceipt, error) {
	ex := r.executor(tx)
	cfRaw, _ := json.Marshal(pr.CustomFields)
	if len(cfRaw) == 0 || string(cfRaw) == "null" {
		cfRaw = []byte("{}")
	}
	res, err := ex.ExecContext(ctx, `
		UPDATE erp_purchase_receipts SET
			supplier_id = $1, supplier_name = $2, purchase_order_id = $3, trade_order_id = $4,
			is_return = $5, return_against_id = $6, posting_at = $7,
			accepted_warehouse_id = $8, rejected_warehouse_id = $9, currency = $10, exchange_rate_cny = $11,
			total_qty = $12, total_rejected_qty = $13, total_amount = $14, total_amount_cny = $15,
			remarks = $16, custom_fields = $17, updated_at = NOW()
		WHERE id = $18 AND doc_status = 'draft'
	`,
		wmsNullInt64Ptr(pr.SupplierID), pr.SupplierName, wmsNullInt64Ptr(pr.PurchaseOrderID), wmsNullInt64Ptr(pr.TradeOrderID),
		pr.IsReturn, wmsNullInt64Ptr(pr.ReturnAgainstID), pr.PostingAt,
		wmsNullInt64Ptr(pr.AcceptedWarehouseID), wmsNullInt64Ptr(pr.RejectedWarehouseID), pr.Currency, pr.ExchangeRateCNY,
		pr.TotalQty, pr.TotalRejectedQty, pr.TotalAmount, pr.TotalAmountCNY,
		pr.Remarks, cfRaw, id,
	)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	if err := r.replacePurchaseReceiptItemsTx(ctx, tx, id, pr.Items); err != nil {
		return nil, err
	}
	return r.GetPurchaseReceiptByID(ctx, tx, id)
}

func (r *ERPWMSRepo) replacePurchaseReceiptItemsTx(ctx context.Context, tx *sql.Tx, receiptID int64, items []model.ERPPurchaseReceiptItem) error {
	ex := r.executor(tx)
	if _, err := ex.ExecContext(ctx, `DELETE FROM erp_purchase_receipt_items WHERE receipt_id = $1`, receiptID); err != nil {
		return err
	}
	for i, it := range items {
		serRaw, _ := json.Marshal(it.SerialNos)
		if len(serRaw) == 0 || string(serRaw) == "null" {
			serRaw = []byte("[]")
		}
		if _, err := ex.ExecContext(ctx, `
			INSERT INTO erp_purchase_receipt_items (
				receipt_id, line_no, item_id, uom, received_qty, accepted_qty, rejected_qty,
				accepted_warehouse_id, rejected_warehouse_id, unit_price, unit_cost_cny,
				landed_cost_cny, amount, amount_cny, batch_no, serial_nos,
				quality_inspection_id, purchase_order_item_id, trade_order_item_id, remarks
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
		`,
			receiptID, i+1, it.ItemID, it.UOM, it.ReceivedQty, it.AcceptedQty, it.RejectedQty,
			wmsNullInt64Ptr(it.AcceptedWarehouseID), wmsNullInt64Ptr(it.RejectedWarehouseID), it.UnitPrice, it.UnitCostCNY,
			it.LandedCostCNY, it.Amount, it.AmountCNY, it.BatchNo, serRaw,
			wmsNullInt64Ptr(it.QualityInspectionID), wmsNullInt64Ptr(it.PurchaseOrderItemID), wmsNullInt64Ptr(it.TradeOrderItemID), it.Remarks,
		); err != nil {
			return err
		}
	}
	return nil
}

func (r *ERPWMSRepo) UpdatePurchaseReceiptStatusTx(ctx context.Context, tx *sql.Tx, id int64, status string, actorID int64) error {
	ex := r.executor(tx)
	if status == model.WMSDocStatusSubmitted {
		_, err := ex.ExecContext(ctx, `
			UPDATE erp_purchase_receipts
			SET doc_status = 'submitted', submitted_by = $1, submitted_at = NOW(), updated_at = NOW()
			WHERE id = $2
		`, actorID, id)
		return err
	}
	_, err := ex.ExecContext(ctx, `
		UPDATE erp_purchase_receipts
		SET doc_status = $1, cancelled_by = $2, cancelled_at = NOW(), updated_at = NOW()
		WHERE id = $3
	`, status, actorID, id)
	return err
}

func (r *ERPWMSRepo) AdjustTradeOrderItemReceivedTx(ctx context.Context, tx *sql.Tx, tradeOrderItemID int64, deltaReceived, deltaAccepted float64) error {
	ex := r.executor(tx)
	_, err := ex.ExecContext(ctx, `
		UPDATE trade_order_items
		SET received_quantity = GREATEST(0, received_quantity + $1),
		    accepted_quantity = GREATEST(0, accepted_quantity + $2),
		    updated_at = NOW()
		WHERE id = $3
	`, deltaReceived, deltaAccepted, tradeOrderItemID)
	return err
}

func (r *ERPWMSRepo) ApplyPurchaseReceiptLandedCostTx(ctx context.Context, tx *sql.Tx, receiptID, receiptItemID int64, addedLandedCostCNY float64) error {
	ex := r.executor(tx)
	if _, err := ex.ExecContext(ctx, `
		UPDATE erp_purchase_receipt_items
		SET landed_cost_cny = landed_cost_cny + $1
		WHERE id = $2
	`, addedLandedCostCNY, receiptItemID); err != nil {
		return err
	}
	_, err := ex.ExecContext(ctx, `
		UPDATE erp_purchase_receipts
		SET landed_cost_total_cny = landed_cost_total_cny + $1, updated_at = NOW()
		WHERE id = $2
	`, addedLandedCostCNY, receiptID)
	return err
}

// ============================================================================
// Delivery Notes
// ============================================================================

func (r *ERPWMSRepo) ListDeliveryNotes(ctx context.Context, f model.ERPDeliveryNoteFilter) ([]model.ERPDeliveryNote, int64, error) {
	where := []string{"1=1"}
	args := []any{}
	idx := 1
	if f.CustomerID != nil && *f.CustomerID > 0 {
		where = append(where, fmt.Sprintf("dn.customer_id = $%d", idx))
		args = append(args, *f.CustomerID)
		idx++
	}
	if f.TradeOrderID != nil && *f.TradeOrderID > 0 {
		where = append(where, fmt.Sprintf("dn.trade_order_id = $%d", idx))
		args = append(args, *f.TradeOrderID)
		idx++
	}
	if ds := strings.TrimSpace(f.DocStatus); ds != "" {
		where = append(where, fmt.Sprintf("dn.doc_status = $%d", idx))
		args = append(args, ds)
		idx++
	}
	if f.IsReturn != nil {
		where = append(where, fmt.Sprintf("dn.is_return = $%d", idx))
		args = append(args, *f.IsReturn)
		idx++
	}
	if q := strings.TrimSpace(f.Query); q != "" {
		where = append(where, fmt.Sprintf("(dn.dn_no ILIKE $%d OR dn.customer_name ILIKE $%d OR dn.tracking_no ILIKE $%d)", idx, idx, idx))
		args = append(args, "%"+q+"%")
		idx++
	}
	whereClause := strings.Join(where, " AND ")

	var total int64
	if err := r.db.QueryRowContext(ctx, "SELECT COUNT(*) FROM erp_delivery_notes dn WHERE "+whereClause, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	page, size := wmsNormalizePageSize(f.Page, f.Size, 20, 100)
	offset := (page - 1) * size

	rows, err := r.db.QueryContext(ctx, fmt.Sprintf(`
		SELECT dn.id, dn.dn_no, dn.customer_id, COALESCE(NULLIF(dn.customer_name,''), COALESCE(c.name,'')),
		       dn.trade_order_id, dn.is_return, dn.return_against_id, dn.doc_status, dn.posting_at,
		       dn.source_warehouse_id, COALESCE(sw.name, ''),
		       dn.currency, dn.exchange_rate_cny, dn.total_qty, dn.total_amount, dn.total_cost_cny,
		       dn.carrier, dn.tracking_no, dn.shipping_address, dn.print_without_amount,
		       dn.remarks, COALESCE(dn.custom_fields, '{}'::jsonb),
		       dn.created_by, dn.submitted_by, dn.submitted_at, dn.cancelled_by, dn.cancelled_at,
		       dn.created_at, dn.updated_at
		FROM erp_delivery_notes dn
		LEFT JOIN trade_customers c ON c.id = dn.customer_id
		LEFT JOIN erp_warehouses sw ON sw.id = dn.source_warehouse_id
		WHERE %s
		ORDER BY dn.posting_at DESC, dn.id DESC
		LIMIT $%d OFFSET $%d
	`, whereClause, idx, idx+1), append(args, size, offset)...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := make([]model.ERPDeliveryNote, 0, size)
	for rows.Next() {
		dn, err := scanDeliveryNoteRow(rows)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, *dn)
	}
	return out, total, rows.Err()
}

func (r *ERPWMSRepo) GetDeliveryNoteByID(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPDeliveryNote, error) {
	ex := r.executor(tx)
	row := ex.QueryRowContext(ctx, `
		SELECT dn.id, dn.dn_no, dn.customer_id, COALESCE(NULLIF(dn.customer_name,''), COALESCE(c.name,'')),
		       dn.trade_order_id, dn.is_return, dn.return_against_id, dn.doc_status, dn.posting_at,
		       dn.source_warehouse_id, COALESCE(sw.name, ''),
		       dn.currency, dn.exchange_rate_cny, dn.total_qty, dn.total_amount, dn.total_cost_cny,
		       dn.carrier, dn.tracking_no, dn.shipping_address, dn.print_without_amount,
		       dn.remarks, COALESCE(dn.custom_fields, '{}'::jsonb),
		       dn.created_by, dn.submitted_by, dn.submitted_at, dn.cancelled_by, dn.cancelled_at,
		       dn.created_at, dn.updated_at
		FROM erp_delivery_notes dn
		LEFT JOIN trade_customers c ON c.id = dn.customer_id
		LEFT JOIN erp_warehouses sw ON sw.id = dn.source_warehouse_id
		WHERE dn.id = $1
	`, id)
	dn, err := scanDeliveryNoteRow(row)
	if err != nil {
		return nil, err
	}
	rows, err := ex.QueryContext(ctx, `
		SELECT dni.id, dni.delivery_note_id, dni.line_no, dni.item_id, i.item_code, i.item_name,
		       dni.warehouse_id, COALESCE(w.name, ''), dni.uom, dni.qty, dni.unit_price, dni.amount,
		       dni.cost_rate_cny, dni.cost_amount_cny, dni.batch_no, COALESCE(dni.serial_nos, '[]'::jsonb),
		       dni.trade_order_item_id, dni.remarks
		FROM erp_delivery_note_items dni
		JOIN erp_items i ON i.id = dni.item_id
		LEFT JOIN erp_warehouses w ON w.id = dni.warehouse_id
		WHERE dni.delivery_note_id = $1
		ORDER BY dni.line_no ASC, dni.id ASC
	`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var it model.ERPDeliveryNoteItem
		var whID, tradeItemID sql.NullInt64
		var serRaw []byte
		if err := rows.Scan(
			&it.ID, &it.DeliveryNoteID, &it.LineNo, &it.ItemID, &it.ItemCode, &it.ItemName,
			&whID, &it.WarehouseName, &it.UOM, &it.Qty, &it.UnitPrice, &it.Amount,
			&it.CostRateCNY, &it.CostAmountCNY, &it.BatchNo, &serRaw, &tradeItemID, &it.Remarks,
		); err != nil {
			return nil, err
		}
		it.WarehouseID = wmsFromNullInt64(whID)
		it.TradeOrderItemID = wmsFromNullInt64(tradeItemID)
		it.SerialNos = []string{}
		if len(serRaw) > 0 {
			_ = json.Unmarshal(serRaw, &it.SerialNos)
		}
		dn.Items = append(dn.Items, it)
	}
	return dn, rows.Err()
}

func scanDeliveryNoteRow(s wmsRowScanner) (*model.ERPDeliveryNote, error) {
	var dn model.ERPDeliveryNote
	var custID, toID, retAgainstID, swID, createdBy, subBy, canBy sql.NullInt64
	var subAt, canAt sql.NullTime
	var cfRaw []byte
	if err := s.Scan(
		&dn.ID, &dn.DNNo, &custID, &dn.CustomerName,
		&toID, &dn.IsReturn, &retAgainstID, &dn.DocStatus, &dn.PostingAt,
		&swID, &dn.SourceWarehouseName,
		&dn.Currency, &dn.ExchangeRateCNY, &dn.TotalQty, &dn.TotalAmount, &dn.TotalCostCNY,
		&dn.Carrier, &dn.TrackingNo, &dn.ShippingAddress, &dn.PrintWithoutAmount,
		&dn.Remarks, &cfRaw,
		&createdBy, &subBy, &subAt, &canBy, &canAt,
		&dn.CreatedAt, &dn.UpdatedAt,
	); err != nil {
		return nil, err
	}
	dn.CustomerID = wmsFromNullInt64(custID)
	dn.TradeOrderID = wmsFromNullInt64(toID)
	dn.ReturnAgainstID = wmsFromNullInt64(retAgainstID)
	dn.SourceWarehouseID = wmsFromNullInt64(swID)
	dn.CreatedBy = wmsFromNullInt64(createdBy)
	dn.SubmittedBy = wmsFromNullInt64(subBy)
	dn.SubmittedAt = wmsFromNullTime(subAt)
	dn.CancelledBy = wmsFromNullInt64(canBy)
	dn.CancelledAt = wmsFromNullTime(canAt)
	dn.CustomFields = map[string]any{}
	if len(cfRaw) > 0 {
		_ = json.Unmarshal(cfRaw, &dn.CustomFields)
	}
	dn.Items = []model.ERPDeliveryNoteItem{}
	return &dn, nil
}

func (r *ERPWMSRepo) CreateDeliveryNoteTx(ctx context.Context, tx *sql.Tx, dn *model.ERPDeliveryNote) (*model.ERPDeliveryNote, error) {
	ex := r.executor(tx)
	cfRaw, _ := json.Marshal(dn.CustomFields)
	if len(cfRaw) == 0 || string(cfRaw) == "null" {
		cfRaw = []byte("{}")
	}
	var id int64
	err := ex.QueryRowContext(ctx, `
		INSERT INTO erp_delivery_notes (
			dn_no, customer_id, customer_name, trade_order_id, is_return, return_against_id,
			doc_status, posting_at, source_warehouse_id, currency, exchange_rate_cny,
			total_qty, total_amount, total_cost_cny, carrier, tracking_no, shipping_address,
			print_without_amount, remarks, custom_fields, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
		RETURNING id
	`,
		dn.DNNo, wmsNullInt64Ptr(dn.CustomerID), dn.CustomerName, wmsNullInt64Ptr(dn.TradeOrderID), dn.IsReturn, wmsNullInt64Ptr(dn.ReturnAgainstID),
		dn.DocStatus, dn.PostingAt, wmsNullInt64Ptr(dn.SourceWarehouseID), dn.Currency, dn.ExchangeRateCNY,
		dn.TotalQty, dn.TotalAmount, dn.TotalCostCNY, dn.Carrier, dn.TrackingNo, dn.ShippingAddress,
		dn.PrintWithoutAmount, dn.Remarks, cfRaw, wmsNullInt64Ptr(dn.CreatedBy),
	).Scan(&id)
	if err != nil {
		return nil, err
	}
	if err := r.replaceDeliveryNoteItemsTx(ctx, tx, id, dn.Items); err != nil {
		return nil, err
	}
	return r.GetDeliveryNoteByID(ctx, tx, id)
}

func (r *ERPWMSRepo) UpdateDeliveryNoteTx(ctx context.Context, tx *sql.Tx, id int64, dn *model.ERPDeliveryNote) (*model.ERPDeliveryNote, error) {
	ex := r.executor(tx)
	cfRaw, _ := json.Marshal(dn.CustomFields)
	if len(cfRaw) == 0 || string(cfRaw) == "null" {
		cfRaw = []byte("{}")
	}
	res, err := ex.ExecContext(ctx, `
		UPDATE erp_delivery_notes SET
			customer_id = $1, customer_name = $2, trade_order_id = $3, is_return = $4, return_against_id = $5,
			posting_at = $6, source_warehouse_id = $7, currency = $8, exchange_rate_cny = $9,
			total_qty = $10, total_amount = $11, carrier = $12, tracking_no = $13, shipping_address = $14,
			print_without_amount = $15, remarks = $16, custom_fields = $17, updated_at = NOW()
		WHERE id = $18 AND doc_status = 'draft'
	`,
		wmsNullInt64Ptr(dn.CustomerID), dn.CustomerName, wmsNullInt64Ptr(dn.TradeOrderID), dn.IsReturn, wmsNullInt64Ptr(dn.ReturnAgainstID),
		dn.PostingAt, wmsNullInt64Ptr(dn.SourceWarehouseID), dn.Currency, dn.ExchangeRateCNY,
		dn.TotalQty, dn.TotalAmount, dn.Carrier, dn.TrackingNo, dn.ShippingAddress,
		dn.PrintWithoutAmount, dn.Remarks, cfRaw, id,
	)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	if err := r.replaceDeliveryNoteItemsTx(ctx, tx, id, dn.Items); err != nil {
		return nil, err
	}
	return r.GetDeliveryNoteByID(ctx, tx, id)
}

func (r *ERPWMSRepo) replaceDeliveryNoteItemsTx(ctx context.Context, tx *sql.Tx, dnID int64, items []model.ERPDeliveryNoteItem) error {
	ex := r.executor(tx)
	if _, err := ex.ExecContext(ctx, `DELETE FROM erp_delivery_note_items WHERE delivery_note_id = $1`, dnID); err != nil {
		return err
	}
	for i, it := range items {
		serRaw, _ := json.Marshal(it.SerialNos)
		if len(serRaw) == 0 || string(serRaw) == "null" {
			serRaw = []byte("[]")
		}
		if _, err := ex.ExecContext(ctx, `
			INSERT INTO erp_delivery_note_items (
				delivery_note_id, line_no, item_id, warehouse_id, uom, qty, unit_price, amount,
				cost_rate_cny, cost_amount_cny, batch_no, serial_nos, trade_order_item_id, remarks
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
		`,
			dnID, i+1, it.ItemID, wmsNullInt64Ptr(it.WarehouseID), it.UOM, it.Qty, it.UnitPrice, it.Amount,
			it.CostRateCNY, it.CostAmountCNY, it.BatchNo, serRaw, wmsNullInt64Ptr(it.TradeOrderItemID), it.Remarks,
		); err != nil {
			return err
		}
	}
	return nil
}

func (r *ERPWMSRepo) UpdateDeliveryNoteSubmittedTx(ctx context.Context, tx *sql.Tx, id, actorID int64, totalCostCNY float64, items []model.ERPDeliveryNoteItem) error {
	ex := r.executor(tx)
	for _, it := range items {
		if _, err := ex.ExecContext(ctx, `
			UPDATE erp_delivery_note_items SET cost_rate_cny = $1, cost_amount_cny = $2 WHERE id = $3
		`, it.CostRateCNY, it.CostAmountCNY, it.ID); err != nil {
			return err
		}
	}
	_, err := ex.ExecContext(ctx, `
		UPDATE erp_delivery_notes
		SET doc_status = 'submitted', total_cost_cny = $1, submitted_by = $2, submitted_at = NOW(), updated_at = NOW()
		WHERE id = $3
	`, totalCostCNY, actorID, id)
	return err
}

func (r *ERPWMSRepo) UpdateDeliveryNoteCancelledTx(ctx context.Context, tx *sql.Tx, id, actorID int64) error {
	ex := r.executor(tx)
	_, err := ex.ExecContext(ctx, `
		UPDATE erp_delivery_notes
		SET doc_status = 'cancelled', cancelled_by = $1, cancelled_at = NOW(), updated_at = NOW()
		WHERE id = $2
	`, actorID, id)
	return err
}

// ============================================================================
// Pick Lists
// ============================================================================

func (r *ERPWMSRepo) ListPickLists(ctx context.Context, docStatus, purpose string, tradeOrderID *int64, page, size int) ([]model.ERPPickList, int64, error) {
	where := []string{"1=1"}
	args := []any{}
	idx := 1
	if ds := strings.TrimSpace(docStatus); ds != "" {
		where = append(where, fmt.Sprintf("p.doc_status = $%d", idx))
		args = append(args, ds)
		idx++
	}
	if purp := strings.TrimSpace(purpose); purp != "" {
		where = append(where, fmt.Sprintf("p.purpose = $%d", idx))
		args = append(args, purp)
		idx++
	}
	if tradeOrderID != nil && *tradeOrderID > 0 {
		where = append(where, fmt.Sprintf("p.trade_order_id = $%d", idx))
		args = append(args, *tradeOrderID)
		idx++
	}
	whereClause := strings.Join(where, " AND ")

	var total int64
	if err := r.db.QueryRowContext(ctx, "SELECT COUNT(*) FROM erp_pick_lists p WHERE "+whereClause, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	page, size = wmsNormalizePageSize(page, size, 20, 100)
	offset := (page - 1) * size

	rows, err := r.db.QueryContext(ctx, fmt.Sprintf(`
		SELECT p.id, p.pick_no, p.purpose, p.customer_id, COALESCE(c.name, ''),
		       p.trade_order_id, p.source_doc_type, p.source_doc_id, p.doc_status,
		       p.assigned_to, COALESCE(u.username, ''), p.remarks,
		       p.created_by, p.completed_at, p.created_at, p.updated_at
		FROM erp_pick_lists p
		LEFT JOIN trade_customers c ON c.id = p.customer_id
		LEFT JOIN users u ON u.id = p.assigned_to
		WHERE %s
		ORDER BY p.id DESC
		LIMIT $%d OFFSET $%d
	`, whereClause, idx, idx+1), append(args, size, offset)...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := make([]model.ERPPickList, 0, size)
	for rows.Next() {
		pl, err := scanPickListRow(rows)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, *pl)
	}
	return out, total, rows.Err()
}

func (r *ERPWMSRepo) GetPickListByID(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPPickList, error) {
	ex := r.executor(tx)
	row := ex.QueryRowContext(ctx, `
		SELECT p.id, p.pick_no, p.purpose, p.customer_id, COALESCE(c.name, ''),
		       p.trade_order_id, p.source_doc_type, p.source_doc_id, p.doc_status,
		       p.assigned_to, COALESCE(u.username, ''), p.remarks,
		       p.created_by, p.completed_at, p.created_at, p.updated_at
		FROM erp_pick_lists p
		LEFT JOIN trade_customers c ON c.id = p.customer_id
		LEFT JOIN users u ON u.id = p.assigned_to
		WHERE p.id = $1
	`, id)
	pl, err := scanPickListRow(row)
	if err != nil {
		return nil, err
	}
	rows, err := ex.QueryContext(ctx, `
		SELECT pi.id, pi.pick_list_id, pi.line_no, pi.item_id, i.item_code, i.item_name,
		       pi.warehouse_id, w.name, pi.uom, pi.required_qty, pi.picked_qty,
		       pi.batch_no, COALESCE(pi.serial_nos, '[]'::jsonb), pi.trade_order_item_id, pi.remarks
		FROM erp_pick_list_items pi
		JOIN erp_items i ON i.id = pi.item_id
		JOIN erp_warehouses w ON w.id = pi.warehouse_id
		WHERE pi.pick_list_id = $1
		ORDER BY pi.line_no ASC, pi.id ASC
	`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var it model.ERPPickListItem
		var tradeItemID sql.NullInt64
		var serRaw []byte
		if err := rows.Scan(
			&it.ID, &it.PickListID, &it.LineNo, &it.ItemID, &it.ItemCode, &it.ItemName,
			&it.WarehouseID, &it.WarehouseName, &it.UOM, &it.RequiredQty, &it.PickedQty,
			&it.BatchNo, &serRaw, &tradeItemID, &it.Remarks,
		); err != nil {
			return nil, err
		}
		it.TradeOrderItemID = wmsFromNullInt64(tradeItemID)
		it.SerialNos = []string{}
		if len(serRaw) > 0 {
			_ = json.Unmarshal(serRaw, &it.SerialNos)
		}
		pl.Items = append(pl.Items, it)
	}
	return pl, rows.Err()
}

func scanPickListRow(s wmsRowScanner) (*model.ERPPickList, error) {
	var pl model.ERPPickList
	var custID, toID, srcDocID, assignedTo, createdBy sql.NullInt64
	var completedAt sql.NullTime
	if err := s.Scan(
		&pl.ID, &pl.PickNo, &pl.Purpose, &custID, &pl.CustomerName,
		&toID, &pl.SourceDocType, &srcDocID, &pl.DocStatus,
		&assignedTo, &pl.AssignedName, &pl.Remarks,
		&createdBy, &completedAt, &pl.CreatedAt, &pl.UpdatedAt,
	); err != nil {
		return nil, err
	}
	pl.CustomerID = wmsFromNullInt64(custID)
	pl.TradeOrderID = wmsFromNullInt64(toID)
	pl.SourceDocID = wmsFromNullInt64(srcDocID)
	pl.AssignedTo = wmsFromNullInt64(assignedTo)
	pl.CreatedBy = wmsFromNullInt64(createdBy)
	pl.CompletedAt = wmsFromNullTime(completedAt)
	pl.Items = []model.ERPPickListItem{}
	return &pl, nil
}

func (r *ERPWMSRepo) CreatePickListTx(ctx context.Context, tx *sql.Tx, pl *model.ERPPickList) (*model.ERPPickList, error) {
	ex := r.executor(tx)
	var id int64
	err := ex.QueryRowContext(ctx, `
		INSERT INTO erp_pick_lists (
			pick_no, purpose, customer_id, trade_order_id, source_doc_type, source_doc_id,
			doc_status, assigned_to, remarks, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
		RETURNING id
	`, pl.PickNo, pl.Purpose, wmsNullInt64Ptr(pl.CustomerID), wmsNullInt64Ptr(pl.TradeOrderID),
		pl.SourceDocType, wmsNullInt64Ptr(pl.SourceDocID), pl.DocStatus, wmsNullInt64Ptr(pl.AssignedTo),
		pl.Remarks, wmsNullInt64Ptr(pl.CreatedBy),
	).Scan(&id)
	if err != nil {
		return nil, err
	}
	if err := r.replacePickListItemsTx(ctx, tx, id, pl.Items); err != nil {
		return nil, err
	}
	return r.GetPickListByID(ctx, tx, id)
}

func (r *ERPWMSRepo) UpdatePickListTx(ctx context.Context, tx *sql.Tx, id int64, pl *model.ERPPickList) (*model.ERPPickList, error) {
	ex := r.executor(tx)
	res, err := ex.ExecContext(ctx, `
		UPDATE erp_pick_lists
		SET purpose = $1, customer_id = $2, trade_order_id = $3, assigned_to = $4, remarks = $5, updated_at = NOW()
		WHERE id = $6 AND doc_status IN ('draft','in_progress')
	`, pl.Purpose, wmsNullInt64Ptr(pl.CustomerID), wmsNullInt64Ptr(pl.TradeOrderID), wmsNullInt64Ptr(pl.AssignedTo), pl.Remarks, id)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	if err := r.replacePickListItemsTx(ctx, tx, id, pl.Items); err != nil {
		return nil, err
	}
	return r.GetPickListByID(ctx, tx, id)
}

func (r *ERPWMSRepo) replacePickListItemsTx(ctx context.Context, tx *sql.Tx, pickListID int64, items []model.ERPPickListItem) error {
	ex := r.executor(tx)
	if _, err := ex.ExecContext(ctx, `DELETE FROM erp_pick_list_items WHERE pick_list_id = $1`, pickListID); err != nil {
		return err
	}
	for i, it := range items {
		serRaw, _ := json.Marshal(it.SerialNos)
		if len(serRaw) == 0 || string(serRaw) == "null" {
			serRaw = []byte("[]")
		}
		if _, err := ex.ExecContext(ctx, `
			INSERT INTO erp_pick_list_items (
				pick_list_id, line_no, item_id, warehouse_id, uom, required_qty, picked_qty,
				batch_no, serial_nos, trade_order_item_id, remarks
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
		`, pickListID, i+1, it.ItemID, it.WarehouseID, it.UOM, it.RequiredQty, it.PickedQty,
			it.BatchNo, serRaw, wmsNullInt64Ptr(it.TradeOrderItemID), it.Remarks,
		); err != nil {
			return err
		}
	}
	return nil
}

func (r *ERPWMSRepo) CompletePickListTx(ctx context.Context, tx *sql.Tx, id int64) error {
	ex := r.executor(tx)
	if _, err := ex.ExecContext(ctx, `
		UPDATE erp_pick_list_items
		SET picked_qty = CASE WHEN picked_qty <= 0 THEN required_qty ELSE picked_qty END
		WHERE pick_list_id = $1
	`, id); err != nil {
		return err
	}
	_, err := ex.ExecContext(ctx, `
		UPDATE erp_pick_lists SET doc_status = 'completed', completed_at = NOW(), updated_at = NOW() WHERE id = $1
	`, id)
	return err
}

// ============================================================================
// Landed Cost Vouchers
// ============================================================================

func (r *ERPWMSRepo) ListLandedCostVouchers(ctx context.Context, docStatus string, page, size int) ([]model.ERPLandedCostVoucher, int64, error) {
	where := "1=1"
	args := []any{}
	idx := 1
	if ds := strings.TrimSpace(docStatus); ds != "" {
		where = fmt.Sprintf("doc_status = $%d", idx)
		args = append(args, ds)
		idx++
	}
	var total int64
	if err := r.db.QueryRowContext(ctx, "SELECT COUNT(*) FROM erp_landed_cost_vouchers WHERE "+where, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	page, size = wmsNormalizePageSize(page, size, 20, 100)
	offset := (page - 1) * size
	rows, err := r.db.QueryContext(ctx, fmt.Sprintf(`
		SELECT id, lcv_no, doc_status, posting_at, distribute_charges_based_on,
		       total_charges_cny, remarks, created_by, submitted_by, submitted_at, created_at, updated_at
		FROM erp_landed_cost_vouchers
		WHERE %s
		ORDER BY posting_at DESC, id DESC
		LIMIT $%d OFFSET $%d
	`, where, idx, idx+1), append(args, size, offset)...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := make([]model.ERPLandedCostVoucher, 0, size)
	for rows.Next() {
		v, err := scanLCVRow(rows)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, *v)
	}
	return out, total, rows.Err()
}

func (r *ERPWMSRepo) GetLandedCostVoucherByID(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPLandedCostVoucher, error) {
	ex := r.executor(tx)
	row := ex.QueryRowContext(ctx, `
		SELECT id, lcv_no, doc_status, posting_at, distribute_charges_based_on,
		       total_charges_cny, remarks, created_by, submitted_by, submitted_at, created_at, updated_at
		FROM erp_landed_cost_vouchers
		WHERE id = $1
	`, id)
	v, err := scanLCVRow(row)
	if err != nil {
		return nil, err
	}
	itemRows, err := ex.QueryContext(ctx, `
		SELECT li.id, li.lcv_id, li.purchase_receipt_id, pr.receipt_no, li.purchase_receipt_item_id,
		       li.item_id, i.item_code, i.item_name, li.warehouse_id, w.name,
		       li.qty, li.base_amount_cny, li.applicable_charges_cny, li.new_valuation_rate
		FROM erp_landed_cost_items li
		JOIN erp_purchase_receipts pr ON pr.id = li.purchase_receipt_id
		JOIN erp_items i ON i.id = li.item_id
		JOIN erp_warehouses w ON w.id = li.warehouse_id
		WHERE li.lcv_id = $1
		ORDER BY li.id ASC
	`, id)
	if err != nil {
		return nil, err
	}
	defer itemRows.Close()
	for itemRows.Next() {
		var it model.ERPLandedCostItem
		if err := itemRows.Scan(
			&it.ID, &it.LCVID, &it.PurchaseReceiptID, &it.PurchaseReceiptNo, &it.PurchaseReceiptItemID,
			&it.ItemID, &it.ItemCode, &it.ItemName, &it.WarehouseID, &it.WarehouseName,
			&it.Qty, &it.BaseAmountCNY, &it.ApplicableChargesCNY, &it.NewValuationRate,
		); err != nil {
			return nil, err
		}
		v.Items = append(v.Items, it)
	}
	if err := itemRows.Err(); err != nil {
		return nil, err
	}

	chargeRows, err := ex.QueryContext(ctx, `
		SELECT id, lcv_id, charge_type, description, currency, exchange_rate_cny, amount, amount_cny
		FROM erp_landed_cost_charges
		WHERE lcv_id = $1
		ORDER BY id ASC
	`, id)
	if err != nil {
		return nil, err
	}
	defer chargeRows.Close()
	for chargeRows.Next() {
		var c model.ERPLandedCostCharge
		if err := chargeRows.Scan(&c.ID, &c.LCVID, &c.ChargeType, &c.Description, &c.Currency, &c.ExchangeRateCNY, &c.Amount, &c.AmountCNY); err != nil {
			return nil, err
		}
		v.Charges = append(v.Charges, c)
	}
	return v, chargeRows.Err()
}

func scanLCVRow(s wmsRowScanner) (*model.ERPLandedCostVoucher, error) {
	var v model.ERPLandedCostVoucher
	var createdBy, subBy sql.NullInt64
	var subAt sql.NullTime
	if err := s.Scan(
		&v.ID, &v.LCVNo, &v.DocStatus, &v.PostingAt, &v.DistributeChargesBasedOn,
		&v.TotalChargesCNY, &v.Remarks, &createdBy, &subBy, &subAt, &v.CreatedAt, &v.UpdatedAt,
	); err != nil {
		return nil, err
	}
	v.CreatedBy = wmsFromNullInt64(createdBy)
	v.SubmittedBy = wmsFromNullInt64(subBy)
	v.SubmittedAt = wmsFromNullTime(subAt)
	v.Items = []model.ERPLandedCostItem{}
	v.Charges = []model.ERPLandedCostCharge{}
	return &v, nil
}

func (r *ERPWMSRepo) CreateLandedCostVoucherTx(ctx context.Context, tx *sql.Tx, v *model.ERPLandedCostVoucher) (*model.ERPLandedCostVoucher, error) {
	ex := r.executor(tx)
	var id int64
	err := ex.QueryRowContext(ctx, `
		INSERT INTO erp_landed_cost_vouchers (
			lcv_no, doc_status, posting_at, distribute_charges_based_on, total_charges_cny, remarks, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7)
		RETURNING id
	`, v.LCVNo, v.DocStatus, v.PostingAt, v.DistributeChargesBasedOn, v.TotalChargesCNY, v.Remarks, wmsNullInt64Ptr(v.CreatedBy)).Scan(&id)
	if err != nil {
		return nil, err
	}
	if err := r.replaceLCVDetailsTx(ctx, tx, id, v.Items, v.Charges); err != nil {
		return nil, err
	}
	return r.GetLandedCostVoucherByID(ctx, tx, id)
}

func (r *ERPWMSRepo) UpdateLandedCostVoucherTx(ctx context.Context, tx *sql.Tx, id int64, v *model.ERPLandedCostVoucher) (*model.ERPLandedCostVoucher, error) {
	ex := r.executor(tx)
	res, err := ex.ExecContext(ctx, `
		UPDATE erp_landed_cost_vouchers
		SET posting_at = $1, distribute_charges_based_on = $2, total_charges_cny = $3, remarks = $4, updated_at = NOW()
		WHERE id = $5 AND doc_status = 'draft'
	`, v.PostingAt, v.DistributeChargesBasedOn, v.TotalChargesCNY, v.Remarks, id)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	if err := r.replaceLCVDetailsTx(ctx, tx, id, v.Items, v.Charges); err != nil {
		return nil, err
	}
	return r.GetLandedCostVoucherByID(ctx, tx, id)
}

func (r *ERPWMSRepo) replaceLCVDetailsTx(ctx context.Context, tx *sql.Tx, lcvID int64, items []model.ERPLandedCostItem, charges []model.ERPLandedCostCharge) error {
	ex := r.executor(tx)
	if _, err := ex.ExecContext(ctx, `DELETE FROM erp_landed_cost_items WHERE lcv_id = $1`, lcvID); err != nil {
		return err
	}
	if _, err := ex.ExecContext(ctx, `DELETE FROM erp_landed_cost_charges WHERE lcv_id = $1`, lcvID); err != nil {
		return err
	}
	for _, it := range items {
		if _, err := ex.ExecContext(ctx, `
			INSERT INTO erp_landed_cost_items (
				lcv_id, purchase_receipt_id, purchase_receipt_item_id, item_id, warehouse_id,
				qty, base_amount_cny, applicable_charges_cny, new_valuation_rate
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
		`, lcvID, it.PurchaseReceiptID, it.PurchaseReceiptItemID, it.ItemID, it.WarehouseID,
			it.Qty, it.BaseAmountCNY, it.ApplicableChargesCNY, it.NewValuationRate,
		); err != nil {
			return err
		}
	}
	for _, c := range charges {
		if _, err := ex.ExecContext(ctx, `
			INSERT INTO erp_landed_cost_charges (
				lcv_id, charge_type, description, currency, exchange_rate_cny, amount, amount_cny
			) VALUES ($1,$2,$3,$4,$5,$6,$7)
		`, lcvID, c.ChargeType, c.Description, c.Currency, c.ExchangeRateCNY, c.Amount, c.AmountCNY); err != nil {
			return err
		}
	}
	return nil
}

func (r *ERPWMSRepo) UpdateLandedCostVoucherSubmittedTx(ctx context.Context, tx *sql.Tx, id, actorID int64, items []model.ERPLandedCostItem) error {
	ex := r.executor(tx)
	for _, it := range items {
		if _, err := ex.ExecContext(ctx, `
			UPDATE erp_landed_cost_items
			SET applicable_charges_cny = $1, new_valuation_rate = $2
			WHERE id = $3
		`, it.ApplicableChargesCNY, it.NewValuationRate, it.ID); err != nil {
			return err
		}
	}
	_, err := ex.ExecContext(ctx, `
		UPDATE erp_landed_cost_vouchers
		SET doc_status = 'submitted', submitted_by = $1, submitted_at = NOW(), updated_at = NOW()
		WHERE id = $2
	`, actorID, id)
	return err
}

func (r *ERPWMSRepo) GetPurchaseReceiptItemSnapshotTx(ctx context.Context, tx *sql.Tx, receiptItemID int64) (receiptID, itemID, warehouseID int64, qty, amountCNY float64, err error) {
	ex := r.executor(tx)
	var awID, hdrAWID sql.NullInt64
	err = ex.QueryRowContext(ctx, `
		SELECT pri.receipt_id, pri.item_id, pri.accepted_warehouse_id, pr.accepted_warehouse_id,
		       pri.accepted_qty, pri.amount_cny
		FROM erp_purchase_receipt_items pri
		JOIN erp_purchase_receipts pr ON pr.id = pri.receipt_id
		WHERE pri.id = $1 AND pr.doc_status = 'submitted'
	`, receiptItemID).Scan(&receiptID, &itemID, &awID, &hdrAWID, &qty, &amountCNY)
	if err != nil {
		return 0, 0, 0, 0, 0, err
	}
	if awID.Valid {
		warehouseID = awID.Int64
	} else if hdrAWID.Valid {
		warehouseID = hdrAWID.Int64
	}
	return receiptID, itemID, warehouseID, qty, amountCNY, nil
}

// ============================================================================
// Awesomebar Global Search Queries
// ============================================================================

func (r *ERPWMSRepo) SearchItems(ctx context.Context, q string, limit int) ([]model.ERPSearchItem, error) {
	like := "%" + q + "%"
	rows, err := r.db.QueryContext(ctx, `
		SELECT id, item_code, item_name, specification, stock_uom
		FROM erp_items
		WHERE status <> 'archived'
		  AND (item_code ILIKE $1 OR item_name ILIKE $1 OR item_name_en ILIKE $1 OR barcode ILIKE $1)
		ORDER BY updated_at DESC
		LIMIT $2
	`, like, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]model.ERPSearchItem, 0)
	for rows.Next() {
		var id int64
		var code, name, spec, uom string
		if err := rows.Scan(&id, &code, &name, &spec, &uom); err != nil {
			return nil, err
		}
		sub := code
		if spec != "" {
			sub += " · " + spec
		}
		out = append(out, model.ERPSearchItem{
			ID:        fmt.Sprintf("%d", id),
			Doctype:   "item",
			Title:     name,
			Subtitle:  sub,
			Badge:     uom,
			BadgeTone: "info",
			ModuleKey: model.ERPModuleWMS,
			Href:      fmt.Sprintf("/erp/stock?tab=items&itemId=%d", id),
		})
	}
	return out, rows.Err()
}

func (r *ERPWMSRepo) SearchVouchers(ctx context.Context, q string, limit int) ([]model.ERPSearchItem, error) {
	like := "%" + q + "%"
	rows, err := r.db.QueryContext(ctx, `
		(SELECT id, 'stock_entry' AS doctype, entry_no AS doc_no, purpose AS sub, doc_status,
		        '/erp/stock?tab=entries&entryId=' || id::text AS href, posting_at
		 FROM erp_stock_entries WHERE entry_no ILIKE $1 OR remarks ILIKE $1 ORDER BY posting_at DESC LIMIT $2)
		UNION ALL
		(SELECT id, 'purchase_receipt' AS doctype, receipt_no AS doc_no, supplier_name AS sub, doc_status,
		        '/erp/stock?tab=receipts&receiptId=' || id::text AS href, posting_at
		 FROM erp_purchase_receipts WHERE receipt_no ILIKE $1 OR supplier_name ILIKE $1 ORDER BY posting_at DESC LIMIT $2)
		UNION ALL
		(SELECT id, 'delivery_note' AS doctype, dn_no AS doc_no, customer_name AS sub, doc_status,
		        '/erp/stock?tab=deliveries&dnId=' || id::text AS href, posting_at
		 FROM erp_delivery_notes WHERE dn_no ILIKE $1 OR customer_name ILIKE $1 OR tracking_no ILIKE $1 ORDER BY posting_at DESC LIMIT $2)
		ORDER BY posting_at DESC
		LIMIT $2
	`, like, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]model.ERPSearchItem, 0)
	for rows.Next() {
		var id int64
		var doctype, docNo, sub, status, href string
		var postingAt time.Time
		if err := rows.Scan(&id, &doctype, &docNo, &sub, &status, &href, &postingAt); err != nil {
			return nil, err
		}
		out = append(out, model.ERPSearchItem{
			ID:        fmt.Sprintf("%d", id),
			Doctype:   doctype,
			Title:     docNo,
			Subtitle:  sub,
			Badge:     status,
			ModuleKey: model.ERPModuleWMS,
			Href:      href,
		})
	}
	return out, rows.Err()
}

// ============================================================================
// Small SQL Null Helpers
// ============================================================================

func wmsNullInt64Ptr(v *int64) sql.NullInt64 {
	if v == nil || *v <= 0 {
		return sql.NullInt64{}
	}
	return sql.NullInt64{Int64: *v, Valid: true}
}

func wmsFromNullInt64(n sql.NullInt64) *int64 {
	if !n.Valid {
		return nil
	}
	v := n.Int64
	return &v
}

func wmsFromNullString(n sql.NullString) *string {
	if !n.Valid || n.String == "" {
		return nil
	}
	v := n.String
	return &v
}

func wmsFromNullTime(n sql.NullTime) *time.Time {
	if !n.Valid {
		return nil
	}
	t := n.Time
	return &t
}

func wmsNullDatePtr(s *string) sql.NullString {
	if s == nil || strings.TrimSpace(*s) == "" {
		return sql.NullString{}
	}
	return sql.NullString{String: strings.TrimSpace(*s), Valid: true}
}

func wmsNormalizePageSize(page, size, defSize, maxSize int) (int, int) {
	if page <= 0 {
		page = 1
	}
	if size <= 0 {
		size = defSize
	}
	if size > maxSize {
		size = maxSize
	}
	return page, size
}
