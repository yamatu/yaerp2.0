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

// ERPMfgQCRepo implements persistence and SQL queries for Manufacturing,
// Subcontracting, and Quality Control (Migration 091).
type ERPMfgQCRepo struct {
	db *sql.DB
}

func NewERPMfgQCRepo(db *sql.DB) *ERPMfgQCRepo {
	return &ERPMfgQCRepo{db: db}
}

func (r *ERPMfgQCRepo) DB() *sql.DB {
	return r.db
}

func (r *ERPMfgQCRepo) executor(tx *sql.Tx) sqlExecutor {
	if tx != nil {
		return tx
	}
	return r.db
}

func mfgNullInt64Ptr(n sql.NullInt64) *int64 {
	if !n.Valid {
		return nil
	}
	v := n.Int64
	return &v
}

func mfgNullFloat64Ptr(n sql.NullFloat64) *float64 {
	if !n.Valid {
		return nil
	}
	v := n.Float64
	return &v
}

func mfgNullTimePtr(n sql.NullTime) *time.Time {
	if !n.Valid {
		return nil
	}
	v := n.Time
	return &v
}

func mfgNullDateStrPtr(n sql.NullTime) *string {
	if !n.Valid {
		return nil
	}
	s := n.Time.Format("2006-01-02")
	return &s
}

func mfgPhotoAttachmentURLs(ids []int64) []string {
	urls := make([]string, 0, len(ids))
	for _, id := range ids {
		if id > 0 {
			urls = append(urls, fmt.Sprintf("/api/files/%d/content", id))
		}
	}
	return urls
}

func mfgRepoRound4(v float64) float64 {
	return math.Round(v*10000) / 10000
}

func mfgRepoRound2(v float64) float64 {
	return math.Round(v*100) / 100
}

// ============================================================================
// 1. Workstations
// ============================================================================

func (r *ERPMfgQCRepo) ListWorkstations(status, search string) ([]model.ERPWorkstation, error) {
	conds := []string{"1=1"}
	args := []any{}
	if s := strings.TrimSpace(status); s != "" {
		args = append(args, s)
		conds = append(conds, fmt.Sprintf("status = $%d", len(args)))
	}
	if q := strings.TrimSpace(search); q != "" {
		args = append(args, "%"+q+"%")
		conds = append(conds, fmt.Sprintf("(code ILIKE $%d OR name ILIKE $%d)", len(args), len(args)))
	}
	query := fmt.Sprintf(`
		SELECT id, code, name, warehouse_id, electricity_rate, labor_rate, overhead_rate,
		       hourly_rate, capacity_per_day, status, notes, created_by, created_at, updated_at
		FROM erp_workstations
		WHERE %s
		ORDER BY id ASC
	`, strings.Join(conds, " AND "))

	rows, err := r.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ERPWorkstation, 0)
	for rows.Next() {
		var ws model.ERPWorkstation
		var whID, createdBy sql.NullInt64
		if err := rows.Scan(
			&ws.ID, &ws.Code, &ws.Name, &whID, &ws.ElectricityRate, &ws.LaborRate, &ws.OverheadRate,
			&ws.HourlyRate, &ws.CapacityPerDay, &ws.Status, &ws.Notes, &createdBy, &ws.CreatedAt, &ws.UpdatedAt,
		); err != nil {
			return nil, err
		}
		ws.WarehouseID = mfgNullInt64Ptr(whID)
		ws.CreatedBy = mfgNullInt64Ptr(createdBy)
		list = append(list, ws)
	}
	return list, rows.Err()
}

func (r *ERPMfgQCRepo) GetWorkstation(id int64) (*model.ERPWorkstation, error) {
	var ws model.ERPWorkstation
	var whID, createdBy sql.NullInt64
	err := r.db.QueryRow(`
		SELECT id, code, name, warehouse_id, electricity_rate, labor_rate, overhead_rate,
		       hourly_rate, capacity_per_day, status, notes, created_by, created_at, updated_at
		FROM erp_workstations WHERE id = $1
	`, id).Scan(
		&ws.ID, &ws.Code, &ws.Name, &whID, &ws.ElectricityRate, &ws.LaborRate, &ws.OverheadRate,
		&ws.HourlyRate, &ws.CapacityPerDay, &ws.Status, &ws.Notes, &createdBy, &ws.CreatedAt, &ws.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	ws.WarehouseID = mfgNullInt64Ptr(whID)
	ws.CreatedBy = mfgNullInt64Ptr(createdBy)
	return &ws, nil
}

func (r *ERPMfgQCRepo) CreateWorkstation(ws *model.ERPWorkstation) (*model.ERPWorkstation, error) {
	err := r.db.QueryRow(`
		INSERT INTO erp_workstations (
			code, name, warehouse_id, electricity_rate, labor_rate, overhead_rate,
			hourly_rate, capacity_per_day, status, notes, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
		RETURNING id, created_at, updated_at
	`, ws.Code, ws.Name, ws.WarehouseID, ws.ElectricityRate, ws.LaborRate, ws.OverheadRate,
		ws.HourlyRate, ws.CapacityPerDay, ws.Status, ws.Notes, ws.CreatedBy,
	).Scan(&ws.ID, &ws.CreatedAt, &ws.UpdatedAt)
	return ws, err
}

func (r *ERPMfgQCRepo) UpdateWorkstation(id int64, ws *model.ERPWorkstation) (*model.ERPWorkstation, error) {
	err := r.db.QueryRow(`
		UPDATE erp_workstations
		SET code=$1, name=$2, warehouse_id=$3, electricity_rate=$4, labor_rate=$5,
		    overhead_rate=$6, hourly_rate=$7, capacity_per_day=$8, status=$9, notes=$10, updated_at=NOW()
		WHERE id=$11
		RETURNING id, created_at, updated_at
	`, ws.Code, ws.Name, ws.WarehouseID, ws.ElectricityRate, ws.LaborRate,
		ws.OverheadRate, ws.HourlyRate, ws.CapacityPerDay, ws.Status, ws.Notes, id,
	).Scan(&ws.ID, &ws.CreatedAt, &ws.UpdatedAt)
	return ws, err
}

func (r *ERPMfgQCRepo) DeleteWorkstation(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_workstations WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// ============================================================================
// 2. Operations & Routings
// ============================================================================

func (r *ERPMfgQCRepo) ListOperations(search string) ([]model.ERPOperation, error) {
	args := []any{}
	where := "1=1"
	if q := strings.TrimSpace(search); q != "" {
		args = append(args, "%"+q+"%")
		where = "(o.code ILIKE $1 OR o.name ILIKE $1)"
	}
	query := fmt.Sprintf(`
		SELECT o.id, o.code, o.name, o.default_workstation_id, COALESCE(w.name, ''),
		       COALESCE(w.hourly_rate, 0), o.default_time_mins, o.qc_template_id,
		       o.sop_instructions, o.enabled, o.created_by, o.created_at, o.updated_at
		FROM erp_operations o
		LEFT JOIN erp_workstations w ON w.id = o.default_workstation_id
		WHERE %s
		ORDER BY o.id ASC
	`, where)

	rows, err := r.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ERPOperation, 0)
	for rows.Next() {
		var op model.ERPOperation
		var wsID, qcTplID, createdBy sql.NullInt64
		if err := rows.Scan(
			&op.ID, &op.Code, &op.Name, &wsID, &op.DefaultWorkstationName,
			&op.DefaultHourlyRate, &op.DefaultTimeMins, &qcTplID,
			&op.SOPInstructions, &op.Enabled, &createdBy, &op.CreatedAt, &op.UpdatedAt,
		); err != nil {
			return nil, err
		}
		op.DefaultWorkstationID = mfgNullInt64Ptr(wsID)
		op.QCTemplateID = mfgNullInt64Ptr(qcTplID)
		op.CreatedBy = mfgNullInt64Ptr(createdBy)
		list = append(list, op)
	}
	return list, rows.Err()
}

func (r *ERPMfgQCRepo) GetOperation(id int64) (*model.ERPOperation, error) {
	var op model.ERPOperation
	var wsID, qcTplID, createdBy sql.NullInt64
	err := r.db.QueryRow(`
		SELECT o.id, o.code, o.name, o.default_workstation_id, COALESCE(w.name, ''),
		       COALESCE(w.hourly_rate, 0), o.default_time_mins, o.qc_template_id,
		       o.sop_instructions, o.enabled, o.created_by, o.created_at, o.updated_at
		FROM erp_operations o
		LEFT JOIN erp_workstations w ON w.id = o.default_workstation_id
		WHERE o.id = $1
	`, id).Scan(
		&op.ID, &op.Code, &op.Name, &wsID, &op.DefaultWorkstationName,
		&op.DefaultHourlyRate, &op.DefaultTimeMins, &qcTplID,
		&op.SOPInstructions, &op.Enabled, &createdBy, &op.CreatedAt, &op.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	op.DefaultWorkstationID = mfgNullInt64Ptr(wsID)
	op.QCTemplateID = mfgNullInt64Ptr(qcTplID)
	op.CreatedBy = mfgNullInt64Ptr(createdBy)
	return &op, nil
}

func (r *ERPMfgQCRepo) CreateOperation(op *model.ERPOperation) (*model.ERPOperation, error) {
	err := r.db.QueryRow(`
		INSERT INTO erp_operations (
			code, name, default_workstation_id, default_time_mins, qc_template_id,
			sop_instructions, enabled, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
		RETURNING id, created_at, updated_at
	`, op.Code, op.Name, op.DefaultWorkstationID, op.DefaultTimeMins, op.QCTemplateID,
		op.SOPInstructions, op.Enabled, op.CreatedBy,
	).Scan(&op.ID, &op.CreatedAt, &op.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return r.GetOperation(op.ID)
}

func (r *ERPMfgQCRepo) UpdateOperation(id int64, op *model.ERPOperation) (*model.ERPOperation, error) {
	var outID int64
	err := r.db.QueryRow(`
		UPDATE erp_operations
		SET code=$1, name=$2, default_workstation_id=$3, default_time_mins=$4,
		    qc_template_id=$5, sop_instructions=$6, enabled=$7, updated_at=NOW()
		WHERE id=$8
		RETURNING id
	`, op.Code, op.Name, op.DefaultWorkstationID, op.DefaultTimeMins,
		op.QCTemplateID, op.SOPInstructions, op.Enabled, id,
	).Scan(&outID)
	if err != nil {
		return nil, err
	}
	return r.GetOperation(outID)
}

func (r *ERPMfgQCRepo) DeleteOperation(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_operations WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPMfgQCRepo) ListRoutings(search string) ([]model.ERPRouting, error) {
	args := []any{}
	where := "1=1"
	if q := strings.TrimSpace(search); q != "" {
		args = append(args, "%"+q+"%")
		where = "(code ILIKE $1 OR name ILIKE $1)"
	}
	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT id, code, name, description, enabled, created_by, created_at, updated_at
		FROM erp_routings WHERE %s ORDER BY id ASC
	`, where), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ERPRouting, 0)
	for rows.Next() {
		var rt model.ERPRouting
		var createdBy sql.NullInt64
		if err := rows.Scan(&rt.ID, &rt.Code, &rt.Name, &rt.Description, &rt.Enabled, &createdBy, &rt.CreatedAt, &rt.UpdatedAt); err != nil {
			return nil, err
		}
		rt.CreatedBy = mfgNullInt64Ptr(createdBy)
		rt.Steps = []model.ERPRoutingStep{}
		list = append(list, rt)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range list {
		steps, err := r.ListRoutingSteps(list[i].ID)
		if err != nil {
			return nil, err
		}
		list[i].Steps = steps
	}
	return list, nil
}

func (r *ERPMfgQCRepo) ListRoutingSteps(routingID int64) ([]model.ERPRoutingStep, error) {
	rows, err := r.db.Query(`
		SELECT s.id, s.routing_id, s.seq, s.operation_id, COALESCE(o.name, ''),
		       COALESCE(s.workstation_id, o.default_workstation_id),
		       COALESCE(w.name, ''), COALESCE(w.hourly_rate, 0), s.time_mins, s.notes
		FROM erp_routing_steps s
		LEFT JOIN erp_operations o ON o.id = s.operation_id
		LEFT JOIN erp_workstations w ON w.id = COALESCE(s.workstation_id, o.default_workstation_id)
		WHERE s.routing_id = $1
		ORDER BY s.seq ASC, s.id ASC
	`, routingID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	steps := make([]model.ERPRoutingStep, 0)
	for rows.Next() {
		var st model.ERPRoutingStep
		var wsID sql.NullInt64
		if err := rows.Scan(
			&st.ID, &st.RoutingID, &st.Seq, &st.OperationID, &st.OperationName,
			&wsID, &st.WorkstationName, &st.HourlyRate, &st.TimeMins, &st.Notes,
		); err != nil {
			return nil, err
		}
		st.WorkstationID = mfgNullInt64Ptr(wsID)
		steps = append(steps, st)
	}
	return steps, rows.Err()
}

func (r *ERPMfgQCRepo) GetRouting(id int64) (*model.ERPRouting, error) {
	var rt model.ERPRouting
	var createdBy sql.NullInt64
	err := r.db.QueryRow(`
		SELECT id, code, name, description, enabled, created_by, created_at, updated_at
		FROM erp_routings WHERE id = $1
	`, id).Scan(&rt.ID, &rt.Code, &rt.Name, &rt.Description, &rt.Enabled, &createdBy, &rt.CreatedAt, &rt.UpdatedAt)
	if err != nil {
		return nil, err
	}
	rt.CreatedBy = mfgNullInt64Ptr(createdBy)
	steps, err := r.ListRoutingSteps(rt.ID)
	if err != nil {
		return nil, err
	}
	rt.Steps = steps
	return &rt, nil
}

func (r *ERPMfgQCRepo) CreateRouting(rt *model.ERPRouting, steps []model.ERPRoutingStep) (*model.ERPRouting, error) {
	tx, err := r.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	if err := tx.QueryRow(`
		INSERT INTO erp_routings (code, name, description, enabled, created_by)
		VALUES ($1,$2,$3,$4,$5)
		RETURNING id, created_at, updated_at
	`, rt.Code, rt.Name, rt.Description, rt.Enabled, rt.CreatedBy).Scan(&rt.ID, &rt.CreatedAt, &rt.UpdatedAt); err != nil {
		return nil, err
	}
	for i, st := range steps {
		seq := st.Seq
		if seq <= 0 {
			seq = (i + 1) * 10
		}
		if _, err := tx.Exec(`
			INSERT INTO erp_routing_steps (routing_id, seq, operation_id, workstation_id, time_mins, notes)
			VALUES ($1,$2,$3,$4,$5,$6)
		`, rt.ID, seq, st.OperationID, st.WorkstationID, st.TimeMins, st.Notes); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return r.GetRouting(rt.ID)
}

func (r *ERPMfgQCRepo) UpdateRouting(id int64, rt *model.ERPRouting, steps []model.ERPRoutingStep) (*model.ERPRouting, error) {
	tx, err := r.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	res, err := tx.Exec(`
		UPDATE erp_routings SET code=$1, name=$2, description=$3, enabled=$4, updated_at=NOW()
		WHERE id=$5
	`, rt.Code, rt.Name, rt.Description, rt.Enabled, id)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	if _, err := tx.Exec(`DELETE FROM erp_routing_steps WHERE routing_id=$1`, id); err != nil {
		return nil, err
	}
	for i, st := range steps {
		seq := st.Seq
		if seq <= 0 {
			seq = (i + 1) * 10
		}
		if _, err := tx.Exec(`
			INSERT INTO erp_routing_steps (routing_id, seq, operation_id, workstation_id, time_mins, notes)
			VALUES ($1,$2,$3,$4,$5,$6)
		`, id, seq, st.OperationID, st.WorkstationID, st.TimeMins, st.Notes); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return r.GetRouting(id)
}

func (r *ERPMfgQCRepo) DeleteRouting(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_routings WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// ============================================================================
// 3. Multi-level BOMs + Recursive CTE Cycle Detection & Explosion
// ============================================================================

type BOMExplosionRow struct {
	ParentBOMID       int64
	BOMItemID         int64
	LineNo            int
	ItemID            int64
	ItemSKU           string
	ItemName          string
	SubBOMID          *int64
	RawQty            float64
	ScrapPct          float64
	EffectiveQty      float64
	UOM               string
	UnitCost          float64
	SourceWarehouseID *int64
	Level             int
	IsCycle           bool
}

// DetectBOMCycleWithCTE checks via PostgreSQL Recursive CTE whether linking
// rootBOMID -> any of candidateSubBOMIDs creates a circular BOM reference.
func (r *ERPMfgQCRepo) DetectBOMCycleWithCTE(ctx context.Context, tx *sql.Tx, rootBOMID int64, candidateSubBOMIDs []int64) (bool, error) {
	if rootBOMID <= 0 || len(candidateSubBOMIDs) == 0 {
		return false, nil
	}
	exec := r.executor(tx)
	for _, subID := range candidateSubBOMIDs {
		if subID == rootBOMID {
			return true, nil
		}
		var hasCycle bool
		err := exec.QueryRowContext(ctx, `
			WITH RECURSIVE walk AS (
				SELECT id, id AS cur_bom_id, ARRAY[$1::BIGINT, id] AS path, (id = $1::BIGINT) AS is_cycle, 1 AS depth
				FROM erp_boms
				WHERE id = $2

				UNION ALL

				SELECT b.id, bi.sub_bom_id AS cur_bom_id, w.path || bi.sub_bom_id,
				       (bi.sub_bom_id = ANY(w.path)) AS is_cycle, w.depth + 1
				FROM walk w
				JOIN erp_bom_items bi ON bi.bom_id = w.cur_bom_id
				JOIN erp_boms b ON b.id = bi.sub_bom_id
				WHERE bi.sub_bom_id IS NOT NULL AND NOT w.is_cycle AND w.depth < 25
			)
			SELECT COALESCE(BOOL_OR(is_cycle), FALSE) FROM walk
		`, rootBOMID, subID).Scan(&hasCycle)
		if err != nil {
			return false, err
		}
		if hasCycle {
			return true, nil
		}
	}
	return false, nil
}

// ExplodeBOMRecursiveCTE expands a multi-level BOM using PostgreSQL Recursive CTE
// with built-in cycle detection (path array tracking).
func (r *ERPMfgQCRepo) ExplodeBOMRecursiveCTE(ctx context.Context, tx *sql.Tx, bomID int64) ([]BOMExplosionRow, bool, error) {
	exec := r.executor(tx)
	rows, err := exec.QueryContext(ctx, `
		WITH RECURSIVE bom_tree AS (
			SELECT
				bi.bom_id AS parent_bom_id,
				bi.id AS bom_item_id,
				bi.line_no,
				bi.item_id,
				bi.item_sku,
				bi.item_name,
				bi.sub_bom_id,
				bi.qty::DOUBLE PRECISION AS raw_qty,
				bi.scrap_pct::DOUBLE PRECISION AS scrap_pct,
				(bi.qty * (1.0 + bi.scrap_pct / 100.0) / GREATEST(b.output_qty, 0.0001))::DOUBLE PRECISION AS effective_qty,
				bi.uom,
				bi.unit_cost::DOUBLE PRECISION AS unit_cost,
				bi.source_warehouse_id,
				1 AS level,
				ARRAY[b.id] AS path_ids,
				(bi.sub_bom_id IS NOT NULL AND bi.sub_bom_id = b.id) AS is_cycle
			FROM erp_boms b
			JOIN erp_bom_items bi ON bi.bom_id = b.id
			WHERE b.id = $1

			UNION ALL

			SELECT
				ci.bom_id AS parent_bom_id,
				ci.id AS bom_item_id,
				ci.line_no,
				ci.item_id,
				ci.item_sku,
				ci.item_name,
				ci.sub_bom_id,
				ci.qty::DOUBLE PRECISION AS raw_qty,
				ci.scrap_pct::DOUBLE PRECISION AS scrap_pct,
				(bt.effective_qty * ci.qty * (1.0 + ci.scrap_pct / 100.0) / GREATEST(sb.output_qty, 0.0001))::DOUBLE PRECISION AS effective_qty,
				ci.uom,
				ci.unit_cost::DOUBLE PRECISION AS unit_cost,
				COALESCE(ci.source_warehouse_id, bt.source_warehouse_id) AS source_warehouse_id,
				bt.level + 1 AS level,
				bt.path_ids || sb.id AS path_ids,
				(ci.sub_bom_id IS NOT NULL AND (ci.sub_bom_id = ANY(bt.path_ids || sb.id))) AS is_cycle
			FROM bom_tree bt
			JOIN erp_boms sb ON sb.id = bt.sub_bom_id
			JOIN erp_bom_items ci ON ci.bom_id = sb.id
			WHERE bt.sub_bom_id IS NOT NULL AND NOT bt.is_cycle AND bt.level < 20
		)
		SELECT parent_bom_id, bom_item_id, line_no, item_id, item_sku, item_name,
		       sub_bom_id, raw_qty, scrap_pct, effective_qty, uom, unit_cost,
		       source_warehouse_id, level, is_cycle
		FROM bom_tree
		ORDER BY level ASC, parent_bom_id ASC, line_no ASC, bom_item_id ASC
	`, bomID)
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()

	out := make([]BOMExplosionRow, 0)
	hasCycle := false
	for rows.Next() {
		var row BOMExplosionRow
		var subBOMID, srcWH sql.NullInt64
		if err := rows.Scan(
			&row.ParentBOMID, &row.BOMItemID, &row.LineNo, &row.ItemID, &row.ItemSKU, &row.ItemName,
			&subBOMID, &row.RawQty, &row.ScrapPct, &row.EffectiveQty, &row.UOM, &row.UnitCost,
			&srcWH, &row.Level, &row.IsCycle,
		); err != nil {
			return nil, false, err
		}
		row.SubBOMID = mfgNullInt64Ptr(subBOMID)
		row.SourceWarehouseID = mfgNullInt64Ptr(srcWH)
		if row.IsCycle {
			hasCycle = true
		}
		out = append(out, row)
	}
	return out, hasCycle, rows.Err()
}

func (r *ERPMfgQCRepo) ListBOMs(filter model.ERPBOMFilter) ([]model.ERPBOM, error) {
	conds := []string{"1=1"}
	args := []any{}
	if q := strings.TrimSpace(filter.Search); q != "" {
		args = append(args, "%"+q+"%")
		conds = append(conds, fmt.Sprintf("(bom_no ILIKE $%d OR item_sku ILIKE $%d OR item_name ILIKE $%d)", len(args), len(args), len(args)))
	}
	if s := strings.TrimSpace(filter.Status); s != "" {
		args = append(args, s)
		conds = append(conds, fmt.Sprintf("status = $%d", len(args)))
	}
	if filter.ItemID > 0 {
		args = append(args, filter.ItemID)
		conds = append(conds, fmt.Sprintf("item_id = $%d", len(args)))
	}
	if filter.Active != nil {
		args = append(args, *filter.Active)
		conds = append(conds, fmt.Sprintf("is_active = $%d", len(args)))
	}

	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT id, bom_no, item_id, item_sku, item_name, output_qty, uom, version,
		       is_active, is_default, with_operations, routing_id, rm_cost_source,
		       process_loss_pct, scrap_recovery_value, raw_material_cost, operating_cost,
		       total_cost, unit_cost, source_warehouse_id, fg_warehouse_id, qc_template_id,
		       status, notes, COALESCE(custom_fields, '{}'::jsonb), created_by, submitted_at, created_at, updated_at
		FROM erp_boms
		WHERE %s
		ORDER BY id DESC
	`, strings.Join(conds, " AND ")), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ERPBOM, 0)
	for rows.Next() {
		b, err := scanBOM(rows)
		if err != nil {
			return nil, err
		}
		list = append(list, *b)
	}
	return list, rows.Err()
}

type mfgRowScanner interface {
	Scan(dest ...any) error
}

func scanBOM(sc mfgRowScanner) (*model.ERPBOM, error) {
	var b model.ERPBOM
	var routingID, srcWH, fgWH, qcTplID, createdBy sql.NullInt64
	var submittedAt sql.NullTime
	var cfRaw []byte
	if err := sc.Scan(
		&b.ID, &b.BOMNo, &b.ItemID, &b.ItemSKU, &b.ItemName, &b.OutputQty, &b.UOM, &b.Version,
		&b.IsActive, &b.IsDefault, &b.WithOperations, &routingID, &b.RMCostSource,
		&b.ProcessLossPct, &b.ScrapRecoveryValue, &b.RawMaterialCost, &b.OperatingCost,
		&b.TotalCost, &b.UnitCost, &srcWH, &fgWH, &qcTplID,
		&b.Status, &b.Notes, &cfRaw, &createdBy, &submittedAt, &b.CreatedAt, &b.UpdatedAt,
	); err != nil {
		return nil, err
	}
	b.RoutingID = mfgNullInt64Ptr(routingID)
	b.SourceWarehouseID = mfgNullInt64Ptr(srcWH)
	b.FGWarehouseID = mfgNullInt64Ptr(fgWH)
	b.QCTemplateID = mfgNullInt64Ptr(qcTplID)
	b.CreatedBy = mfgNullInt64Ptr(createdBy)
	b.SubmittedAt = mfgNullTimePtr(submittedAt)
	b.CustomFields = map[string]any{}
	if len(cfRaw) > 0 {
		_ = json.Unmarshal(cfRaw, &b.CustomFields)
	}
	b.Items = []model.ERPBOMItem{}
	b.Operations = []model.ERPBOMOperation{}
	return &b, nil
}

func (r *ERPMfgQCRepo) GetBOM(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPBOM, error) {
	exec := r.executor(tx)
	row := exec.QueryRowContext(ctx, `
		SELECT id, bom_no, item_id, item_sku, item_name, output_qty, uom, version,
		       is_active, is_default, with_operations, routing_id, rm_cost_source,
		       process_loss_pct, scrap_recovery_value, raw_material_cost, operating_cost,
		       total_cost, unit_cost, source_warehouse_id, fg_warehouse_id, qc_template_id,
		       status, notes, COALESCE(custom_fields, '{}'::jsonb), created_by, submitted_at, created_at, updated_at
		FROM erp_boms WHERE id = $1
	`, id)
	b, err := scanBOM(row)
	if err != nil {
		return nil, err
	}
	items, err := r.ListBOMItems(ctx, tx, b.ID)
	if err != nil {
		return nil, err
	}
	ops, err := r.ListBOMOperations(ctx, tx, b.ID)
	if err != nil {
		return nil, err
	}
	b.Items = items
	b.Operations = ops
	return b, nil
}

func (r *ERPMfgQCRepo) FindDefaultBOMForItem(ctx context.Context, tx *sql.Tx, itemID int64, itemSKU string) (*model.ERPBOM, error) {
	exec := r.executor(tx)
	var id int64
	var err error
	if itemID > 0 {
		err = exec.QueryRowContext(ctx, `
			SELECT id FROM erp_boms
			WHERE item_id = $1 AND is_active = TRUE AND status <> 'obsolete'
			ORDER BY is_default DESC, (status = 'submitted') DESC, id DESC
			LIMIT 1
		`, itemID).Scan(&id)
	} else if strings.TrimSpace(itemSKU) != "" {
		err = exec.QueryRowContext(ctx, `
			SELECT id FROM erp_boms
			WHERE item_sku = $1 AND is_active = TRUE AND status <> 'obsolete'
			ORDER BY is_default DESC, (status = 'submitted') DESC, id DESC
			LIMIT 1
		`, strings.TrimSpace(itemSKU)).Scan(&id)
	} else {
		return nil, sql.ErrNoRows
	}
	if err != nil {
		return nil, err
	}
	return r.GetBOM(ctx, tx, id)
}

func (r *ERPMfgQCRepo) ListBOMItems(ctx context.Context, tx *sql.Tx, bomID int64) ([]model.ERPBOMItem, error) {
	exec := r.executor(tx)
	rows, err := exec.QueryContext(ctx, `
		SELECT bi.id, bi.bom_id, bi.line_no, bi.item_id, bi.item_sku, bi.item_name,
		       bi.sub_bom_id, COALESCE(sb.bom_no, ''), bi.qty, bi.uom, bi.scrap_pct,
		       bi.unit_cost, bi.line_cost, bi.source_warehouse_id, bi.operation_id, bi.notes
		FROM erp_bom_items bi
		LEFT JOIN erp_boms sb ON sb.id = bi.sub_bom_id
		WHERE bi.bom_id = $1
		ORDER BY bi.line_no ASC, bi.id ASC
	`, bomID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ERPBOMItem, 0)
	for rows.Next() {
		var it model.ERPBOMItem
		var subBOMID, srcWH, opID sql.NullInt64
		if err := rows.Scan(
			&it.ID, &it.BOMID, &it.LineNo, &it.ItemID, &it.ItemSKU, &it.ItemName,
			&subBOMID, &it.SubBOMNo, &it.Qty, &it.UOM, &it.ScrapPct,
			&it.UnitCost, &it.LineCost, &srcWH, &opID, &it.Notes,
		); err != nil {
			return nil, err
		}
		it.SubBOMID = mfgNullInt64Ptr(subBOMID)
		it.SourceWarehouseID = mfgNullInt64Ptr(srcWH)
		it.OperationID = mfgNullInt64Ptr(opID)
		list = append(list, it)
	}
	return list, rows.Err()
}

func (r *ERPMfgQCRepo) ListBOMOperations(ctx context.Context, tx *sql.Tx, bomID int64) ([]model.ERPBOMOperation, error) {
	exec := r.executor(tx)
	rows, err := exec.QueryContext(ctx, `
		SELECT id, bom_id, seq, operation_id, operation_name, workstation_id,
		       workstation_name, time_mins, hourly_rate, operating_cost, notes
		FROM erp_bom_operations
		WHERE bom_id = $1
		ORDER BY seq ASC, id ASC
	`, bomID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ERPBOMOperation, 0)
	for rows.Next() {
		var op model.ERPBOMOperation
		var opID, wsID sql.NullInt64
		if err := rows.Scan(
			&op.ID, &op.BOMID, &op.Seq, &opID, &op.OperationName, &wsID,
			&op.WorkstationName, &op.TimeMins, &op.HourlyRate, &op.OperatingCost, &op.Notes,
		); err != nil {
			return nil, err
		}
		op.OperationID = mfgNullInt64Ptr(opID)
		op.WorkstationID = mfgNullInt64Ptr(wsID)
		list = append(list, op)
	}
	return list, rows.Err()
}

func (r *ERPMfgQCRepo) CreateBOMTx(ctx context.Context, tx *sql.Tx, bom *model.ERPBOM) (*model.ERPBOM, error) {
	cfBytes, _ := json.Marshal(bom.CustomFields)
	if len(cfBytes) == 0 {
		cfBytes = []byte("{}")
	}
	if bom.IsDefault && bom.ItemID > 0 {
		_, _ = tx.ExecContext(ctx, `UPDATE erp_boms SET is_default = FALSE WHERE item_id = $1`, bom.ItemID)
	}
	err := tx.QueryRowContext(ctx, `
		INSERT INTO erp_boms (
			bom_no, item_id, item_sku, item_name, output_qty, uom, version,
			is_active, is_default, with_operations, routing_id, rm_cost_source,
			process_loss_pct, scrap_recovery_value, raw_material_cost, operating_cost,
			total_cost, unit_cost, source_warehouse_id, fg_warehouse_id, qc_template_id,
			status, notes, custom_fields, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)
		RETURNING id, created_at, updated_at
	`, bom.BOMNo, bom.ItemID, bom.ItemSKU, bom.ItemName, bom.OutputQty, bom.UOM, bom.Version,
		bom.IsActive, bom.IsDefault, bom.WithOperations, bom.RoutingID, bom.RMCostSource,
		bom.ProcessLossPct, bom.ScrapRecoveryValue, bom.RawMaterialCost, bom.OperatingCost,
		bom.TotalCost, bom.UnitCost, bom.SourceWarehouseID, bom.FGWarehouseID, bom.QCTemplateID,
		bom.Status, bom.Notes, cfBytes, bom.CreatedBy,
	).Scan(&bom.ID, &bom.CreatedAt, &bom.UpdatedAt)
	if err != nil {
		return nil, err
	}
	if err := r.replaceBOMChildrenTx(ctx, tx, bom.ID, bom.Items, bom.Operations); err != nil {
		return nil, err
	}
	return r.GetBOM(ctx, tx, bom.ID)
}

func (r *ERPMfgQCRepo) UpdateBOMTx(ctx context.Context, tx *sql.Tx, bom *model.ERPBOM) (*model.ERPBOM, error) {
	cfBytes, _ := json.Marshal(bom.CustomFields)
	if len(cfBytes) == 0 {
		cfBytes = []byte("{}")
	}
	if bom.IsDefault && bom.ItemID > 0 {
		_, _ = tx.ExecContext(ctx, `UPDATE erp_boms SET is_default = FALSE WHERE item_id = $1 AND id <> $2`, bom.ItemID, bom.ID)
	}
	res, err := tx.ExecContext(ctx, `
		UPDATE erp_boms
		SET item_id=$1, item_sku=$2, item_name=$3, output_qty=$4, uom=$5, version=$6,
		    is_active=$7, is_default=$8, with_operations=$9, routing_id=$10, rm_cost_source=$11,
		    process_loss_pct=$12, scrap_recovery_value=$13, raw_material_cost=$14, operating_cost=$15,
		    total_cost=$16, unit_cost=$17, source_warehouse_id=$18, fg_warehouse_id=$19, qc_template_id=$20,
		    notes=$21, custom_fields=$22, updated_at=NOW()
		WHERE id=$23
	`, bom.ItemID, bom.ItemSKU, bom.ItemName, bom.OutputQty, bom.UOM, bom.Version,
		bom.IsActive, bom.IsDefault, bom.WithOperations, bom.RoutingID, bom.RMCostSource,
		bom.ProcessLossPct, bom.ScrapRecoveryValue, bom.RawMaterialCost, bom.OperatingCost,
		bom.TotalCost, bom.UnitCost, bom.SourceWarehouseID, bom.FGWarehouseID, bom.QCTemplateID,
		bom.Notes, cfBytes, bom.ID,
	)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	if err := r.replaceBOMChildrenTx(ctx, tx, bom.ID, bom.Items, bom.Operations); err != nil {
		return nil, err
	}
	return r.GetBOM(ctx, tx, bom.ID)
}

func (r *ERPMfgQCRepo) replaceBOMChildrenTx(ctx context.Context, tx *sql.Tx, bomID int64, items []model.ERPBOMItem, ops []model.ERPBOMOperation) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM erp_bom_items WHERE bom_id = $1`, bomID); err != nil {
		return err
	}
	for i, it := range items {
		lineNo := it.LineNo
		if lineNo <= 0 {
			lineNo = i + 1
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO erp_bom_items (
				bom_id, line_no, item_id, item_sku, item_name, sub_bom_id,
				qty, uom, scrap_pct, unit_cost, line_cost, source_warehouse_id, operation_id, notes
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
		`, bomID, lineNo, it.ItemID, it.ItemSKU, it.ItemName, it.SubBOMID,
			it.Qty, it.UOM, it.ScrapPct, it.UnitCost, it.LineCost, it.SourceWarehouseID, it.OperationID, it.Notes,
		); err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM erp_bom_operations WHERE bom_id = $1`, bomID); err != nil {
		return err
	}
	for i, op := range ops {
		seq := op.Seq
		if seq <= 0 {
			seq = (i + 1) * 10
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO erp_bom_operations (
				bom_id, seq, operation_id, operation_name, workstation_id,
				workstation_name, time_mins, hourly_rate, operating_cost, notes
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
		`, bomID, seq, op.OperationID, op.OperationName, op.WorkstationID,
			op.WorkstationName, op.TimeMins, op.HourlyRate, op.OperatingCost, op.Notes,
		); err != nil {
			return err
		}
	}
	return nil
}

func (r *ERPMfgQCRepo) UpdateBOMStatusTx(ctx context.Context, tx *sql.Tx, bomID int64, status string) error {
	var query string
	if status == "submitted" {
		query = `UPDATE erp_boms SET status=$1, submitted_at=NOW(), updated_at=NOW() WHERE id=$2`
	} else {
		query = `UPDATE erp_boms SET status=$1, updated_at=NOW() WHERE id=$2`
	}
	res, err := tx.ExecContext(ctx, query, status, bomID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPMfgQCRepo) UpdateBOMCostsTx(ctx context.Context, tx *sql.Tx, bom *model.ERPBOM) error {
	if _, err := tx.ExecContext(ctx, `
		UPDATE erp_boms
		SET raw_material_cost=$1, operating_cost=$2, total_cost=$3, unit_cost=$4, updated_at=NOW()
		WHERE id=$5
	`, bom.RawMaterialCost, bom.OperatingCost, bom.TotalCost, bom.UnitCost, bom.ID); err != nil {
		return err
	}
	for _, it := range bom.Items {
		if it.ID > 0 {
			if _, err := tx.ExecContext(ctx, `
				UPDATE erp_bom_items SET unit_cost=$1, line_cost=$2 WHERE id=$3
			`, it.UnitCost, it.LineCost, it.ID); err != nil {
				return err
			}
		}
	}
	for _, op := range bom.Operations {
		if op.ID > 0 {
			if _, err := tx.ExecContext(ctx, `
				UPDATE erp_bom_operations SET hourly_rate=$1, operating_cost=$2 WHERE id=$3
			`, op.HourlyRate, op.OperatingCost, op.ID); err != nil {
				return err
			}
		}
	}
	return nil
}

func (r *ERPMfgQCRepo) DeleteBOM(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_boms WHERE id = $1 AND status = 'draft'`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// ============================================================================
// 4. Cross-Module Safe Lookups (WMS Bins / Items / Trade Orders / Material Requests)
// ============================================================================

func (r *ERPMfgQCRepo) tableExists(ctx context.Context, tx *sql.Tx, tableName string) bool {
	exec := r.executor(tx)
	var reg sql.NullString
	if err := exec.QueryRowContext(ctx, `SELECT to_regclass($1)`, "public."+tableName).Scan(&reg); err != nil {
		return false
	}
	return reg.Valid && reg.String != ""
}

func (r *ERPMfgQCRepo) LookupItemSafetyStockAndCost(ctx context.Context, tx *sql.Tx, itemID int64) (safetyStock float64, valuationRate float64, standardCost float64) {
	if itemID <= 0 || !r.tableExists(ctx, tx, "erp_items") {
		return 0, 0, 0
	}
	exec := r.executor(tx)
	_ = exec.QueryRowContext(ctx, `
		SELECT COALESCE(safety_stock, 0), COALESCE(valuation_rate, 0), COALESCE(standard_cost, 0)
		FROM erp_items WHERE id = $1
	`, itemID).Scan(&safetyStock, &valuationRate, &standardCost)
	return
}

func (r *ERPMfgQCRepo) LookupBinAggregate(ctx context.Context, tx *sql.Tx, itemID int64, warehouseID *int64) model.WMSBinSummary {
	out := model.WMSBinSummary{ItemID: itemID}
	if warehouseID != nil {
		out.WarehouseID = *warehouseID
	}
	if itemID <= 0 || !r.tableExists(ctx, tx, "erp_stock_bins") {
		return out
	}
	exec := r.executor(tx)
	if warehouseID != nil && *warehouseID > 0 {
		_ = exec.QueryRowContext(ctx, `
			SELECT COALESCE(actual_qty, 0), COALESCE(ordered_qty, 0), COALESCE(indented_qty, 0),
			       COALESCE(planned_qty, 0), COALESCE(reserved_qty, 0),
			       COALESCE(reserved_for_production, 0), COALESCE(reserved_for_subcontract, 0),
			       COALESCE(projected_qty, 0), COALESCE(valuation_rate, 0), COALESCE(stock_value, 0)
			FROM erp_stock_bins
			WHERE item_id = $1 AND warehouse_id = $2
		`, itemID, *warehouseID).Scan(
			&out.ActualQty, &out.OrderedQty, &out.IndentedQty, &out.PlannedQty,
			&out.ReservedQty, &out.ReservedForProduction, &out.ReservedForSubcontract,
			&out.ProjectedQty, &out.ValuationRate, &out.StockValue,
		)
		return out
	}
	_ = exec.QueryRowContext(ctx, `
		SELECT COALESCE(SUM(actual_qty), 0), COALESCE(SUM(ordered_qty), 0), COALESCE(SUM(indented_qty), 0),
		       COALESCE(SUM(planned_qty), 0), COALESCE(SUM(reserved_qty), 0),
		       COALESCE(SUM(reserved_for_production), 0), COALESCE(SUM(reserved_for_subcontract), 0),
		       COALESCE(SUM(projected_qty), 0),
		       CASE WHEN COALESCE(SUM(actual_qty), 0) > 0
		            THEN COALESCE(SUM(stock_value), 0) / SUM(actual_qty)
		            ELSE COALESCE(MAX(valuation_rate), 0) END,
		       COALESCE(SUM(stock_value), 0)
		FROM erp_stock_bins
		WHERE item_id = $1
	`, itemID).Scan(
		&out.ActualQty, &out.OrderedQty, &out.IndentedQty, &out.PlannedQty,
		&out.ReservedQty, &out.ReservedForProduction, &out.ReservedForSubcontract,
		&out.ProjectedQty, &out.ValuationRate, &out.StockValue,
	)
	return out
}

func (r *ERPMfgQCRepo) LookupTradeOrderNo(ctx context.Context, tx *sql.Tx, orderID int64) string {
	if orderID <= 0 {
		return ""
	}
	exec := r.executor(tx)
	var no string
	_ = exec.QueryRowContext(ctx, `SELECT COALESCE(order_no, '') FROM trade_orders WHERE id = $1`, orderID).Scan(&no)
	return no
}

func (r *ERPMfgQCRepo) LookupSupplierName(ctx context.Context, tx *sql.Tx, supplierID int64) string {
	if supplierID <= 0 {
		return ""
	}
	exec := r.executor(tx)
	var name string
	_ = exec.QueryRowContext(ctx, `SELECT COALESCE(name, '') FROM trade_suppliers WHERE id = $1`, supplierID).Scan(&name)
	return name
}

func (r *ERPMfgQCRepo) LookupCustomerName(ctx context.Context, tx *sql.Tx, customerID int64) string {
	if customerID <= 0 {
		return ""
	}
	exec := r.executor(tx)
	var name string
	_ = exec.QueryRowContext(ctx, `SELECT COALESCE(name, '') FROM trade_customers WHERE id = $1`, customerID).Scan(&name)
	return name
}

// CreateMaterialRequestForShortagesTx inserts a real Material Request in 090's
// erp_material_requests / erp_material_request_items tables when available.
func (r *ERPMfgQCRepo) CreateMaterialRequestForShortagesTx(
	ctx context.Context,
	tx *sql.Tx,
	mrNo string,
	targetWarehouseID *int64,
	planNo string,
	shortages []model.MRPMaterialShortage,
	actorID int64,
) (int64, bool, error) {
	if len(shortages) == 0 || !r.tableExists(ctx, tx, "erp_material_requests") || !r.tableExists(ctx, tx, "erp_material_request_items") {
		return 0, false, nil
	}
	var mrID int64
	err := tx.QueryRowContext(ctx, `
		INSERT INTO erp_material_requests (
			mr_no, purpose, doc_status, status, target_warehouse_id, required_date, notes, created_by
		) VALUES ($1, 'purchase', 'submitted', 'pending', $2, CURRENT_DATE + INTERVAL '7 days', $3, $4)
		RETURNING id
	`, mrNo, targetWarehouseID, fmt.Sprintf("由主生产计划 %s MRP 缺口核算自动生成", planNo), actorID).Scan(&mrID)
	if err != nil {
		// Schema variation fallback: don't fail the entire production plan if 090 uses different column set
		return 0, false, nil
	}
	for i, sh := range shortages {
		wh := sh.WarehouseID
		if wh == nil {
			wh = targetWarehouseID
		}
		prodName := strings.TrimSpace(sh.ItemName)
		if prodName == "" {
			prodName = sh.ItemSKU
		}
		unit := strings.TrimSpace(sh.UOM)
		if unit == "" {
			unit = "件"
		}
		_, itemErr := tx.ExecContext(ctx, `
			INSERT INTO erp_material_request_items (
				material_request_id, line_no, item_id, sku, product_name, qty, unit, warehouse_id, required_date
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8, CURRENT_DATE + INTERVAL '7 days')
		`, mrID, i+1, sh.ItemID, sh.ItemSKU, prodName, sh.NetShortageQty, unit, wh)
		if itemErr != nil {
			return mrID, true, nil
		}
	}
	return mrID, true, nil
}

// ============================================================================
// 5. Production Plans (MRP)
// ============================================================================

func (r *ERPMfgQCRepo) ListProductionPlans(status, search string) ([]model.ERPProductionPlan, error) {
	conds := []string{"1=1"}
	args := []any{}
	if s := strings.TrimSpace(status); s != "" {
		args = append(args, s)
		conds = append(conds, fmt.Sprintf("status = $%d", len(args)))
	}
	if q := strings.TrimSpace(search); q != "" {
		args = append(args, "%"+q+"%")
		conds = append(conds, fmt.Sprintf("(plan_no ILIKE $%d OR title ILIKE $%d)", len(args), len(args)))
	}
	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT id, plan_no, title, plan_date, default_warehouse_id, wip_warehouse_id, fg_warehouse_id,
		       include_safety_stock, status, COALESCE(mrp_snapshot, '[]'::jsonb),
		       COALESCE(generated_wo_ids, '[]'::jsonb), COALESCE(generated_mr_ids, '[]'::jsonb),
		       notes, created_by, created_at, updated_at
		FROM erp_production_plans
		WHERE %s
		ORDER BY id DESC
	`, strings.Join(conds, " AND ")), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ERPProductionPlan, 0)
	for rows.Next() {
		p, err := scanProductionPlan(rows)
		if err != nil {
			return nil, err
		}
		list = append(list, *p)
	}
	return list, rows.Err()
}

func scanProductionPlan(sc mfgRowScanner) (*model.ERPProductionPlan, error) {
	var p model.ERPProductionPlan
	var planDate time.Time
	var defWH, wipWH, fgWH, createdBy sql.NullInt64
	var mrpRaw, woRaw, mrRaw []byte
	if err := sc.Scan(
		&p.ID, &p.PlanNo, &p.Title, &planDate, &defWH, &wipWH, &fgWH,
		&p.IncludeSafetyStock, &p.Status, &mrpRaw, &woRaw, &mrRaw,
		&p.Notes, &createdBy, &p.CreatedAt, &p.UpdatedAt,
	); err != nil {
		return nil, err
	}
	p.PlanDate = planDate.Format("2006-01-02")
	p.DefaultWarehouseID = mfgNullInt64Ptr(defWH)
	p.WIPWarehouseID = mfgNullInt64Ptr(wipWH)
	p.FGWarehouseID = mfgNullInt64Ptr(fgWH)
	p.CreatedBy = mfgNullInt64Ptr(createdBy)
	p.MRPSnapshot = []model.MRPMaterialShortage{}
	p.GeneratedWOIDs = []int64{}
	p.GeneratedMRIDs = []int64{}
	p.Items = []model.ERPProductionPlanItem{}
	if len(mrpRaw) > 0 {
		_ = json.Unmarshal(mrpRaw, &p.MRPSnapshot)
	}
	if len(woRaw) > 0 {
		_ = json.Unmarshal(woRaw, &p.GeneratedWOIDs)
	}
	if len(mrRaw) > 0 {
		_ = json.Unmarshal(mrRaw, &p.GeneratedMRIDs)
	}
	return &p, nil
}

func (r *ERPMfgQCRepo) GetProductionPlan(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPProductionPlan, error) {
	exec := r.executor(tx)
	row := exec.QueryRowContext(ctx, `
		SELECT id, plan_no, title, plan_date, default_warehouse_id, wip_warehouse_id, fg_warehouse_id,
		       include_safety_stock, status, COALESCE(mrp_snapshot, '[]'::jsonb),
		       COALESCE(generated_wo_ids, '[]'::jsonb), COALESCE(generated_mr_ids, '[]'::jsonb),
		       notes, created_by, created_at, updated_at
		FROM erp_production_plans WHERE id = $1
	`, id)
	p, err := scanProductionPlan(row)
	if err != nil {
		return nil, err
	}
	items, err := r.ListProductionPlanItems(ctx, tx, p.ID)
	if err != nil {
		return nil, err
	}
	p.Items = items
	return p, nil
}

func (r *ERPMfgQCRepo) ListProductionPlanItems(ctx context.Context, tx *sql.Tx, planID int64) ([]model.ERPProductionPlanItem, error) {
	exec := r.executor(tx)
	rows, err := exec.QueryContext(ctx, `
		SELECT pi.id, pi.plan_id, pi.line_no, pi.trade_order_id, pi.trade_order_no,
		       pi.item_id, pi.item_sku, pi.item_name, pi.bom_id, COALESCE(b.bom_no, ''),
		       pi.planned_qty, pi.uom, pi.warehouse_id, pi.planned_start, pi.planned_end,
		       pi.generated_wo_id, pi.notes
		FROM erp_production_plan_items pi
		LEFT JOIN erp_boms b ON b.id = pi.bom_id
		WHERE pi.plan_id = $1
		ORDER BY pi.line_no ASC, pi.id ASC
	`, planID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ERPProductionPlanItem, 0)
	for rows.Next() {
		var it model.ERPProductionPlanItem
		var toID, bomID, whID, genWOID sql.NullInt64
		var pStart, pEnd sql.NullTime
		if err := rows.Scan(
			&it.ID, &it.PlanID, &it.LineNo, &toID, &it.TradeOrderNo,
			&it.ItemID, &it.ItemSKU, &it.ItemName, &bomID, &it.BOMNo,
			&it.PlannedQty, &it.UOM, &whID, &pStart, &pEnd, &genWOID, &it.Notes,
		); err != nil {
			return nil, err
		}
		it.TradeOrderID = mfgNullInt64Ptr(toID)
		it.BOMID = mfgNullInt64Ptr(bomID)
		it.WarehouseID = mfgNullInt64Ptr(whID)
		it.PlannedStart = mfgNullTimePtr(pStart)
		it.PlannedEnd = mfgNullTimePtr(pEnd)
		it.GeneratedWOID = mfgNullInt64Ptr(genWOID)
		list = append(list, it)
	}
	return list, rows.Err()
}

func (r *ERPMfgQCRepo) CreateProductionPlanTx(ctx context.Context, tx *sql.Tx, p *model.ERPProductionPlan) (*model.ERPProductionPlan, error) {
	err := tx.QueryRowContext(ctx, `
		INSERT INTO erp_production_plans (
			plan_no, title, plan_date, default_warehouse_id, wip_warehouse_id, fg_warehouse_id,
			include_safety_stock, status, notes, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
		RETURNING id, created_at, updated_at
	`, p.PlanNo, p.Title, p.PlanDate, p.DefaultWarehouseID, p.WIPWarehouseID, p.FGWarehouseID,
		p.IncludeSafetyStock, p.Status, p.Notes, p.CreatedBy,
	).Scan(&p.ID, &p.CreatedAt, &p.UpdatedAt)
	if err != nil {
		return nil, err
	}
	if err := r.replaceProductionPlanItemsTx(ctx, tx, p.ID, p.Items); err != nil {
		return nil, err
	}
	return r.GetProductionPlan(ctx, tx, p.ID)
}

func (r *ERPMfgQCRepo) UpdateProductionPlanTx(ctx context.Context, tx *sql.Tx, p *model.ERPProductionPlan) (*model.ERPProductionPlan, error) {
	res, err := tx.ExecContext(ctx, `
		UPDATE erp_production_plans
		SET title=$1, plan_date=$2, default_warehouse_id=$3, wip_warehouse_id=$4, fg_warehouse_id=$5,
		    include_safety_stock=$6, notes=$7, updated_at=NOW()
		WHERE id=$8
	`, p.Title, p.PlanDate, p.DefaultWarehouseID, p.WIPWarehouseID, p.FGWarehouseID,
		p.IncludeSafetyStock, p.Notes, p.ID,
	)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	if err := r.replaceProductionPlanItemsTx(ctx, tx, p.ID, p.Items); err != nil {
		return nil, err
	}
	return r.GetProductionPlan(ctx, tx, p.ID)
}

func (r *ERPMfgQCRepo) replaceProductionPlanItemsTx(ctx context.Context, tx *sql.Tx, planID int64, items []model.ERPProductionPlanItem) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM erp_production_plan_items WHERE plan_id = $1`, planID); err != nil {
		return err
	}
	for i, it := range items {
		lineNo := it.LineNo
		if lineNo <= 0 {
			lineNo = i + 1
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO erp_production_plan_items (
				plan_id, line_no, trade_order_id, trade_order_no, item_id, item_sku, item_name,
				bom_id, planned_qty, uom, warehouse_id, planned_start, planned_end, notes
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
		`, planID, lineNo, it.TradeOrderID, it.TradeOrderNo, it.ItemID, it.ItemSKU, it.ItemName,
			it.BOMID, it.PlannedQty, it.UOM, it.WarehouseID, it.PlannedStart, it.PlannedEnd, it.Notes,
		); err != nil {
			return err
		}
	}
	return nil
}

func (r *ERPMfgQCRepo) SaveProductionPlanMRPSnapshot(ctx context.Context, tx *sql.Tx, planID int64, status string, shortages []model.MRPMaterialShortage) error {
	exec := r.executor(tx)
	raw, _ := json.Marshal(shortages)
	_, err := exec.ExecContext(ctx, `
		UPDATE erp_production_plans
		SET mrp_snapshot = $1, status = $2, updated_at = NOW()
		WHERE id = $3
	`, raw, status, planID)
	return err
}

func (r *ERPMfgQCRepo) SaveProductionPlanGeneratedTx(ctx context.Context, tx *sql.Tx, planID int64, woIDs, mrIDs []int64, itemWO map[int64]int64) error {
	woRaw, _ := json.Marshal(woIDs)
	mrRaw, _ := json.Marshal(mrIDs)
	if _, err := tx.ExecContext(ctx, `
		UPDATE erp_production_plans
		SET generated_wo_ids = $1, generated_mr_ids = $2, status = 'generated', updated_at = NOW()
		WHERE id = $3
	`, woRaw, mrRaw, planID); err != nil {
		return err
	}
	for planItemID, woID := range itemWO {
		if _, err := tx.ExecContext(ctx, `
			UPDATE erp_production_plan_items SET generated_wo_id = $1 WHERE id = $2
		`, woID, planItemID); err != nil {
			return err
		}
	}
	return nil
}

func (r *ERPMfgQCRepo) DeleteProductionPlan(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_production_plans WHERE id = $1 AND status IN ('draft','computed')`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// ============================================================================
// 6. Work Orders
// ============================================================================

func (r *ERPMfgQCRepo) ListWorkOrders(filter model.ERPWorkOrderFilter) ([]model.ERPWorkOrder, error) {
	conds := []string{"1=1"}
	args := []any{}
	if q := strings.TrimSpace(filter.Search); q != "" {
		args = append(args, "%"+q+"%")
		conds = append(conds, fmt.Sprintf("(w.wo_no ILIKE $%d OR w.item_sku ILIKE $%d OR w.item_name ILIKE $%d OR w.trade_order_no ILIKE $%d)", len(args), len(args), len(args), len(args)))
	}
	if s := strings.TrimSpace(filter.Status); s != "" {
		args = append(args, s)
		conds = append(conds, fmt.Sprintf("w.status = $%d", len(args)))
	}
	if filter.TradeOrderID > 0 {
		args = append(args, filter.TradeOrderID)
		conds = append(conds, fmt.Sprintf("w.trade_order_id = $%d", len(args)))
	}
	if filter.BOMID > 0 {
		args = append(args, filter.BOMID)
		conds = append(conds, fmt.Sprintf("w.bom_id = $%d", len(args)))
	}

	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT w.id, w.wo_no, w.bom_id, COALESCE(b.bom_no, ''), w.item_id, w.item_sku, w.item_name,
		       w.planned_qty, w.transferred_qty, w.produced_qty, w.scrap_qty, w.uom,
		       w.trade_order_id, w.trade_order_no, w.production_plan_id, w.project_id,
		       w.source_warehouse_id, w.wip_warehouse_id, w.fg_warehouse_id, w.skip_wip_transfer,
		       w.qc_template_id, w.planned_start, w.planned_end, w.actual_start, w.actual_end,
		       w.planned_cost, w.actual_material_cost, w.actual_operating_cost,
		       w.status, w.owner_id, COALESCE(u.username, ''), w.notes,
		       COALESCE(w.custom_fields, '{}'::jsonb), w.created_by, w.created_at, w.updated_at
		FROM erp_work_orders w
		LEFT JOIN erp_boms b ON b.id = w.bom_id
		LEFT JOIN users u ON u.id = w.owner_id
		WHERE %s
		ORDER BY w.id DESC
	`, strings.Join(conds, " AND ")), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ERPWorkOrder, 0)
	for rows.Next() {
		wo, err := scanWorkOrder(rows)
		if err != nil {
			return nil, err
		}
		list = append(list, *wo)
	}
	return list, rows.Err()
}

func scanWorkOrder(sc mfgRowScanner) (*model.ERPWorkOrder, error) {
	var wo model.ERPWorkOrder
	var bomID, toID, ppID, projID, srcWH, wipWH, fgWH, qcTplID, ownerID, createdBy sql.NullInt64
	var pStart, pEnd, aStart, aEnd sql.NullTime
	var cfRaw []byte
	if err := sc.Scan(
		&wo.ID, &wo.WONo, &bomID, &wo.BOMNo, &wo.ItemID, &wo.ItemSKU, &wo.ItemName,
		&wo.PlannedQty, &wo.TransferredQty, &wo.ProducedQty, &wo.ScrapQty, &wo.UOM,
		&toID, &wo.TradeOrderNo, &ppID, &projID,
		&srcWH, &wipWH, &fgWH, &wo.SkipWIPTransfer,
		&qcTplID, &pStart, &pEnd, &aStart, &aEnd,
		&wo.PlannedCost, &wo.ActualMaterialCost, &wo.ActualOperatingCost,
		&wo.Status, &ownerID, &wo.OwnerName, &wo.Notes,
		&cfRaw, &createdBy, &wo.CreatedAt, &wo.UpdatedAt,
	); err != nil {
		return nil, err
	}
	wo.BOMID = mfgNullInt64Ptr(bomID)
	wo.TradeOrderID = mfgNullInt64Ptr(toID)
	wo.ProductionPlanID = mfgNullInt64Ptr(ppID)
	wo.ProjectID = mfgNullInt64Ptr(projID)
	wo.SourceWarehouseID = mfgNullInt64Ptr(srcWH)
	wo.WIPWarehouseID = mfgNullInt64Ptr(wipWH)
	wo.FGWarehouseID = mfgNullInt64Ptr(fgWH)
	wo.QCTemplateID = mfgNullInt64Ptr(qcTplID)
	wo.PlannedStart = mfgNullTimePtr(pStart)
	wo.PlannedEnd = mfgNullTimePtr(pEnd)
	wo.ActualStart = mfgNullTimePtr(aStart)
	wo.ActualEnd = mfgNullTimePtr(aEnd)
	wo.OwnerID = mfgNullInt64Ptr(ownerID)
	wo.CreatedBy = mfgNullInt64Ptr(createdBy)
	wo.TotalActualCost = mfgRepoRound4(wo.ActualMaterialCost + wo.ActualOperatingCost)
	if wo.PlannedQty > 0 {
		wo.ProgressPct = mfgRepoRound2(math.Min(100, (wo.ProducedQty/wo.PlannedQty)*100))
	}
	wo.CustomFields = map[string]any{}
	if len(cfRaw) > 0 {
		_ = json.Unmarshal(cfRaw, &wo.CustomFields)
	}
	wo.Items = []model.ERPWorkOrderItem{}
	wo.Operations = []model.ERPWorkOrderOperation{}
	return &wo, nil
}

func (r *ERPMfgQCRepo) GetWorkOrder(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPWorkOrder, error) {
	exec := r.executor(tx)
	row := exec.QueryRowContext(ctx, `
		SELECT w.id, w.wo_no, w.bom_id, COALESCE(b.bom_no, ''), w.item_id, w.item_sku, w.item_name,
		       w.planned_qty, w.transferred_qty, w.produced_qty, w.scrap_qty, w.uom,
		       w.trade_order_id, w.trade_order_no, w.production_plan_id, w.project_id,
		       w.source_warehouse_id, w.wip_warehouse_id, w.fg_warehouse_id, w.skip_wip_transfer,
		       w.qc_template_id, w.planned_start, w.planned_end, w.actual_start, w.actual_end,
		       w.planned_cost, w.actual_material_cost, w.actual_operating_cost,
		       w.status, w.owner_id, COALESCE(u.username, ''), w.notes,
		       COALESCE(w.custom_fields, '{}'::jsonb), w.created_by, w.created_at, w.updated_at
		FROM erp_work_orders w
		LEFT JOIN erp_boms b ON b.id = w.bom_id
		LEFT JOIN users u ON u.id = w.owner_id
		WHERE w.id = $1
	`, id)
	wo, err := scanWorkOrder(row)
	if err != nil {
		return nil, err
	}
	items, err := r.ListWorkOrderItems(ctx, tx, wo.ID)
	if err != nil {
		return nil, err
	}
	ops, err := r.ListWorkOrderOperations(ctx, tx, wo.ID)
	if err != nil {
		return nil, err
	}
	wo.Items = items
	wo.Operations = ops
	return wo, nil
}

func (r *ERPMfgQCRepo) ListWorkOrderItems(ctx context.Context, tx *sql.Tx, woID int64) ([]model.ERPWorkOrderItem, error) {
	exec := r.executor(tx)
	rows, err := exec.QueryContext(ctx, `
		SELECT id, work_order_id, line_no, item_id, item_sku, item_name, source_warehouse_id,
		       uom, required_qty, transferred_qty, consumed_qty, unit_cost, actual_cost
		FROM erp_work_order_items
		WHERE work_order_id = $1
		ORDER BY line_no ASC, id ASC
	`, woID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ERPWorkOrderItem, 0)
	for rows.Next() {
		var it model.ERPWorkOrderItem
		var srcWH sql.NullInt64
		if err := rows.Scan(
			&it.ID, &it.WorkOrderID, &it.LineNo, &it.ItemID, &it.ItemSKU, &it.ItemName,
			&srcWH, &it.UOM, &it.RequiredQty, &it.TransferredQty, &it.ConsumedQty,
			&it.UnitCost, &it.ActualCost,
		); err != nil {
			return nil, err
		}
		it.SourceWarehouseID = mfgNullInt64Ptr(srcWH)
		list = append(list, it)
	}
	return list, rows.Err()
}

func (r *ERPMfgQCRepo) ListWorkOrderOperations(ctx context.Context, tx *sql.Tx, woID int64) ([]model.ERPWorkOrderOperation, error) {
	exec := r.executor(tx)
	rows, err := exec.QueryContext(ctx, `
		SELECT id, work_order_id, seq, operation_id, operation_name, workstation_id, workstation_name,
		       planned_time_mins, actual_time_mins, hourly_rate, planned_operating_cost,
		       actual_operating_cost, completed_qty, status
		FROM erp_work_order_operations
		WHERE work_order_id = $1
		ORDER BY seq ASC, id ASC
	`, woID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ERPWorkOrderOperation, 0)
	for rows.Next() {
		var op model.ERPWorkOrderOperation
		var opID, wsID sql.NullInt64
		if err := rows.Scan(
			&op.ID, &op.WorkOrderID, &op.Seq, &opID, &op.OperationName, &wsID, &op.WorkstationName,
			&op.PlannedTimeMins, &op.ActualTimeMins, &op.HourlyRate, &op.PlannedOperatingCost,
			&op.ActualOperatingCost, &op.CompletedQty, &op.Status,
		); err != nil {
			return nil, err
		}
		op.OperationID = mfgNullInt64Ptr(opID)
		op.WorkstationID = mfgNullInt64Ptr(wsID)
		list = append(list, op)
	}
	return list, rows.Err()
}

func (r *ERPMfgQCRepo) CreateWorkOrderTx(ctx context.Context, tx *sql.Tx, wo *model.ERPWorkOrder) (*model.ERPWorkOrder, error) {
	cfBytes, _ := json.Marshal(wo.CustomFields)
	if len(cfBytes) == 0 {
		cfBytes = []byte("{}")
	}
	err := tx.QueryRowContext(ctx, `
		INSERT INTO erp_work_orders (
			wo_no, bom_id, item_id, item_sku, item_name, planned_qty, uom,
			trade_order_id, trade_order_no, production_plan_id, project_id,
			source_warehouse_id, wip_warehouse_id, fg_warehouse_id, skip_wip_transfer,
			qc_template_id, planned_start, planned_end, planned_cost,
			status, owner_id, notes, custom_fields, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
		RETURNING id, created_at, updated_at
	`, wo.WONo, wo.BOMID, wo.ItemID, wo.ItemSKU, wo.ItemName, wo.PlannedQty, wo.UOM,
		wo.TradeOrderID, wo.TradeOrderNo, wo.ProductionPlanID, wo.ProjectID,
		wo.SourceWarehouseID, wo.WIPWarehouseID, wo.FGWarehouseID, wo.SkipWIPTransfer,
		wo.QCTemplateID, wo.PlannedStart, wo.PlannedEnd, wo.PlannedCost,
		wo.Status, wo.OwnerID, wo.Notes, cfBytes, wo.CreatedBy,
	).Scan(&wo.ID, &wo.CreatedAt, &wo.UpdatedAt)
	if err != nil {
		return nil, err
	}
	if err := r.replaceWorkOrderChildrenTx(ctx, tx, wo.ID, wo.Items, wo.Operations); err != nil {
		return nil, err
	}
	return r.GetWorkOrder(ctx, tx, wo.ID)
}

func (r *ERPMfgQCRepo) UpdateWorkOrderTx(ctx context.Context, tx *sql.Tx, wo *model.ERPWorkOrder) (*model.ERPWorkOrder, error) {
	cfBytes, _ := json.Marshal(wo.CustomFields)
	if len(cfBytes) == 0 {
		cfBytes = []byte("{}")
	}
	res, err := tx.ExecContext(ctx, `
		UPDATE erp_work_orders
		SET bom_id=$1, item_id=$2, item_sku=$3, item_name=$4, planned_qty=$5, uom=$6,
		    trade_order_id=$7, trade_order_no=$8, project_id=$9,
		    source_warehouse_id=$10, wip_warehouse_id=$11, fg_warehouse_id=$12, skip_wip_transfer=$13,
		    qc_template_id=$14, planned_start=$15, planned_end=$16, planned_cost=$17,
		    owner_id=$18, notes=$19, custom_fields=$20, updated_at=NOW()
		WHERE id=$21
	`, wo.BOMID, wo.ItemID, wo.ItemSKU, wo.ItemName, wo.PlannedQty, wo.UOM,
		wo.TradeOrderID, wo.TradeOrderNo, wo.ProjectID,
		wo.SourceWarehouseID, wo.WIPWarehouseID, wo.FGWarehouseID, wo.SkipWIPTransfer,
		wo.QCTemplateID, wo.PlannedStart, wo.PlannedEnd, wo.PlannedCost,
		wo.OwnerID, wo.Notes, cfBytes, wo.ID,
	)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	if len(wo.Items) > 0 || len(wo.Operations) > 0 {
		if err := r.replaceWorkOrderChildrenTx(ctx, tx, wo.ID, wo.Items, wo.Operations); err != nil {
			return nil, err
		}
	}
	return r.GetWorkOrder(ctx, tx, wo.ID)
}

func (r *ERPMfgQCRepo) replaceWorkOrderChildrenTx(ctx context.Context, tx *sql.Tx, woID int64, items []model.ERPWorkOrderItem, ops []model.ERPWorkOrderOperation) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM erp_work_order_items WHERE work_order_id = $1`, woID); err != nil {
		return err
	}
	for i, it := range items {
		lineNo := it.LineNo
		if lineNo <= 0 {
			lineNo = i + 1
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO erp_work_order_items (
				work_order_id, line_no, item_id, item_sku, item_name, source_warehouse_id,
				uom, required_qty, transferred_qty, consumed_qty, unit_cost, actual_cost
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
		`, woID, lineNo, it.ItemID, it.ItemSKU, it.ItemName, it.SourceWarehouseID,
			it.UOM, it.RequiredQty, it.TransferredQty, it.ConsumedQty, it.UnitCost, it.ActualCost,
		); err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM erp_work_order_operations WHERE work_order_id = $1`, woID); err != nil {
		return err
	}
	for i, op := range ops {
		seq := op.Seq
		if seq <= 0 {
			seq = (i + 1) * 10
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO erp_work_order_operations (
				work_order_id, seq, operation_id, operation_name, workstation_id, workstation_name,
				planned_time_mins, actual_time_mins, hourly_rate, planned_operating_cost,
				actual_operating_cost, completed_qty, status
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
		`, woID, seq, op.OperationID, op.OperationName, op.WorkstationID, op.WorkstationName,
			op.PlannedTimeMins, op.ActualTimeMins, op.HourlyRate, op.PlannedOperatingCost,
			op.ActualOperatingCost, op.CompletedQty, op.Status,
		); err != nil {
			return err
		}
	}
	return nil
}

func (r *ERPMfgQCRepo) UpdateWorkOrderStateTx(
	ctx context.Context, tx *sql.Tx, woID int64,
	status string, transferredQty, producedQty, scrapQty, actualMatCost float64,
	setActualStart, setActualEnd bool,
) error {
	_, err := tx.ExecContext(ctx, `
		UPDATE erp_work_orders
		SET status = $1,
		    transferred_qty = $2,
		    produced_qty = $3,
		    scrap_qty = $4,
		    actual_material_cost = $5,
		    actual_start = CASE WHEN $6 AND actual_start IS NULL THEN NOW() ELSE actual_start END,
		    actual_end = CASE WHEN $7 THEN NOW() ELSE actual_end END,
		    updated_at = NOW()
		WHERE id = $8
	`, status, transferredQty, producedQty, scrapQty, actualMatCost, setActualStart, setActualEnd, woID)
	return err
}

func (r *ERPMfgQCRepo) UpdateWorkOrderItemProgressTx(ctx context.Context, tx *sql.Tx, itemID int64, transferredQty, consumedQty, actualCost float64) error {
	_, err := tx.ExecContext(ctx, `
		UPDATE erp_work_order_items
		SET transferred_qty = $1, consumed_qty = $2, actual_cost = $3
		WHERE id = $4
	`, transferredQty, consumedQty, actualCost, itemID)
	return err
}

func (r *ERPMfgQCRepo) DeleteWorkOrder(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_work_orders WHERE id = $1 AND status IN ('draft','cancelled')`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// ============================================================================
// 7. Job Cards & Time Logs (with Work Order cost rollup)
// ============================================================================

func (r *ERPMfgQCRepo) ListJobCards(workOrderID int64, status string) ([]model.ERPJobCard, error) {
	conds := []string{"1=1"}
	args := []any{}
	if workOrderID > 0 {
		args = append(args, workOrderID)
		conds = append(conds, fmt.Sprintf("jc.work_order_id = $%d", len(args)))
	}
	if s := strings.TrimSpace(status); s != "" {
		args = append(args, s)
		conds = append(conds, fmt.Sprintf("jc.status = $%d", len(args)))
	}
	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT jc.id, jc.job_card_no, jc.work_order_id, COALESCE(w.wo_no, ''),
		       jc.work_order_operation_id, jc.operation_id, jc.operation_name,
		       jc.workstation_id, jc.workstation_name, jc.operator_id, COALESCE(u.username, ''),
		       jc.planned_qty, jc.completed_qty, jc.scrap_qty, jc.hourly_rate,
		       jc.total_time_mins, jc.actual_cost, jc.status, jc.started_at, jc.completed_at,
		       jc.notes, jc.created_by, jc.created_at, jc.updated_at
		FROM erp_job_cards jc
		LEFT JOIN erp_work_orders w ON w.id = jc.work_order_id
		LEFT JOIN users u ON u.id = jc.operator_id
		WHERE %s
		ORDER BY jc.id DESC
	`, strings.Join(conds, " AND ")), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ERPJobCard, 0)
	for rows.Next() {
		jc, err := scanJobCard(rows)
		if err != nil {
			return nil, err
		}
		list = append(list, *jc)
	}
	return list, rows.Err()
}

func scanJobCard(sc mfgRowScanner) (*model.ERPJobCard, error) {
	var jc model.ERPJobCard
	var woOpID, opID, wsID, operID, createdBy sql.NullInt64
	var startedAt, completedAt sql.NullTime
	if err := sc.Scan(
		&jc.ID, &jc.JobCardNo, &jc.WorkOrderID, &jc.WONo,
		&woOpID, &opID, &jc.OperationName,
		&wsID, &jc.WorkstationName, &operID, &jc.OperatorName,
		&jc.PlannedQty, &jc.CompletedQty, &jc.ScrapQty, &jc.HourlyRate,
		&jc.TotalTimeMins, &jc.ActualCost, &jc.Status, &startedAt, &completedAt,
		&jc.Notes, &createdBy, &jc.CreatedAt, &jc.UpdatedAt,
	); err != nil {
		return nil, err
	}
	jc.WorkOrderOperationID = mfgNullInt64Ptr(woOpID)
	jc.OperationID = mfgNullInt64Ptr(opID)
	jc.WorkstationID = mfgNullInt64Ptr(wsID)
	jc.OperatorID = mfgNullInt64Ptr(operID)
	jc.StartedAt = mfgNullTimePtr(startedAt)
	jc.CompletedAt = mfgNullTimePtr(completedAt)
	jc.CreatedBy = mfgNullInt64Ptr(createdBy)
	jc.Logs = []model.ERPJobCardLog{}
	return &jc, nil
}

func (r *ERPMfgQCRepo) GetJobCard(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPJobCard, error) {
	exec := r.executor(tx)
	row := exec.QueryRowContext(ctx, `
		SELECT jc.id, jc.job_card_no, jc.work_order_id, COALESCE(w.wo_no, ''),
		       jc.work_order_operation_id, jc.operation_id, jc.operation_name,
		       jc.workstation_id, jc.workstation_name, jc.operator_id, COALESCE(u.username, ''),
		       jc.planned_qty, jc.completed_qty, jc.scrap_qty, jc.hourly_rate,
		       jc.total_time_mins, jc.actual_cost, jc.status, jc.started_at, jc.completed_at,
		       jc.notes, jc.created_by, jc.created_at, jc.updated_at
		FROM erp_job_cards jc
		LEFT JOIN erp_work_orders w ON w.id = jc.work_order_id
		LEFT JOIN users u ON u.id = jc.operator_id
		WHERE jc.id = $1
	`, id)
	jc, err := scanJobCard(row)
	if err != nil {
		return nil, err
	}
	logs, err := r.ListJobCardLogs(ctx, tx, jc.ID)
	if err != nil {
		return nil, err
	}
	jc.Logs = logs
	return jc, nil
}

func (r *ERPMfgQCRepo) ListJobCardLogs(ctx context.Context, tx *sql.Tx, jobCardID int64) ([]model.ERPJobCardLog, error) {
	exec := r.executor(tx)
	rows, err := exec.QueryContext(ctx, `
		SELECT l.id, l.job_card_id, l.operator_id, COALESCE(u.username, ''),
		       l.from_time, l.to_time, l.duration_mins, l.completed_qty, l.scrap_qty, l.notes, l.created_at
		FROM erp_job_card_logs l
		LEFT JOIN users u ON u.id = l.operator_id
		WHERE l.job_card_id = $1
		ORDER BY l.from_time DESC, l.id DESC
	`, jobCardID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ERPJobCardLog, 0)
	for rows.Next() {
		var lg model.ERPJobCardLog
		var operID sql.NullInt64
		var toTime sql.NullTime
		if err := rows.Scan(
			&lg.ID, &lg.JobCardID, &operID, &lg.OperatorName,
			&lg.FromTime, &toTime, &lg.DurationMins, &lg.CompletedQty, &lg.ScrapQty, &lg.Notes, &lg.CreatedAt,
		); err != nil {
			return nil, err
		}
		lg.OperatorID = mfgNullInt64Ptr(operID)
		lg.ToTime = mfgNullTimePtr(toTime)
		list = append(list, lg)
	}
	return list, rows.Err()
}

func (r *ERPMfgQCRepo) CreateJobCardTx(ctx context.Context, tx *sql.Tx, jc *model.ERPJobCard) (*model.ERPJobCard, error) {
	err := tx.QueryRowContext(ctx, `
		INSERT INTO erp_job_cards (
			job_card_no, work_order_id, work_order_operation_id, operation_id, operation_name,
			workstation_id, workstation_name, operator_id, planned_qty, hourly_rate,
			status, notes, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
		RETURNING id, created_at, updated_at
	`, jc.JobCardNo, jc.WorkOrderID, jc.WorkOrderOperationID, jc.OperationID, jc.OperationName,
		jc.WorkstationID, jc.WorkstationName, jc.OperatorID, jc.PlannedQty, jc.HourlyRate,
		jc.Status, jc.Notes, jc.CreatedBy,
	).Scan(&jc.ID, &jc.CreatedAt, &jc.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return r.GetJobCard(ctx, tx, jc.ID)
}

func (r *ERPMfgQCRepo) UpdateJobCardTx(ctx context.Context, tx *sql.Tx, jc *model.ERPJobCard) (*model.ERPJobCard, error) {
	res, err := tx.ExecContext(ctx, `
		UPDATE erp_job_cards
		SET operation_id=$1, operation_name=$2, workstation_id=$3, workstation_name=$4,
		    operator_id=$5, planned_qty=$6, hourly_rate=$7, notes=$8, updated_at=NOW()
		WHERE id=$9
	`, jc.OperationID, jc.OperationName, jc.WorkstationID, jc.WorkstationName,
		jc.OperatorID, jc.PlannedQty, jc.HourlyRate, jc.Notes, jc.ID)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	return r.GetJobCard(ctx, tx, jc.ID)
}

func (r *ERPMfgQCRepo) DeleteJobCard(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_job_cards WHERE id = $1 AND status IN ('open','cancelled')`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPMfgQCRepo) InsertJobCardLogTx(ctx context.Context, tx *sql.Tx, log *model.ERPJobCardLog) error {
	return tx.QueryRowContext(ctx, `
		INSERT INTO erp_job_card_logs (job_card_id, operator_id, from_time, to_time, duration_mins, completed_qty, scrap_qty, notes)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
		RETURNING id, created_at
	`, log.JobCardID, log.OperatorID, log.FromTime, log.ToTime, log.DurationMins, log.CompletedQty, log.ScrapQty, log.Notes).Scan(&log.ID, &log.CreatedAt)
}

func (r *ERPMfgQCRepo) CloseOpenJobCardLogTx(ctx context.Context, tx *sql.Tx, jobCardID int64, toTime time.Time, overrideMins, completedQty, scrapQty float64, notes string) (bool, error) {
	var logID int64
	var fromTime time.Time
	err := tx.QueryRowContext(ctx, `
		SELECT id, from_time FROM erp_job_card_logs
		WHERE job_card_id = $1 AND to_time IS NULL
		ORDER BY id DESC LIMIT 1
	`, jobCardID).Scan(&logID, &fromTime)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	mins := mfgRepoRound2(toTime.Sub(fromTime).Minutes())
	if mins < 0 {
		mins = 0
	}
	if overrideMins > 0 {
		mins = mfgRepoRound2(overrideMins)
	}
	_, err = tx.ExecContext(ctx, `
		UPDATE erp_job_card_logs
		SET to_time=$1, duration_mins=$2, completed_qty=$3, scrap_qty=$4,
		    notes = CASE WHEN $5 <> '' THEN $5 ELSE notes END
		WHERE id=$6
	`, toTime, mins, completedQty, scrapQty, notes, logID)
	return true, err
}

func (r *ERPMfgQCRepo) RecalcJobCardAndRollupWorkOrderTx(ctx context.Context, tx *sql.Tx, jobCardID int64, status string, setStarted, setCompleted bool) (*model.ERPJobCard, error) {
	var woID int64
	var woOpID sql.NullInt64
	var hourlyRate float64
	if err := tx.QueryRowContext(ctx, `
		SELECT work_order_id, work_order_operation_id, hourly_rate FROM erp_job_cards WHERE id = $1
	`, jobCardID).Scan(&woID, &woOpID, &hourlyRate); err != nil {
		return nil, err
	}

	var totalMins, totalCompleted, totalScrap float64
	if err := tx.QueryRowContext(ctx, `
		SELECT COALESCE(SUM(duration_mins), 0), COALESCE(SUM(completed_qty), 0), COALESCE(SUM(scrap_qty), 0)
		FROM erp_job_card_logs WHERE job_card_id = $1
	`, jobCardID).Scan(&totalMins, &totalCompleted, &totalScrap); err != nil {
		return nil, err
	}
	actualCost := mfgRepoRound4((totalMins / 60.0) * hourlyRate)

	if _, err := tx.ExecContext(ctx, `
		UPDATE erp_job_cards
		SET total_time_mins = $1,
		    completed_qty = $2,
		    scrap_qty = $3,
		    actual_cost = $4,
		    status = $5,
		    started_at = CASE WHEN $6 AND started_at IS NULL THEN NOW() ELSE started_at END,
		    completed_at = CASE WHEN $7 THEN NOW() ELSE completed_at END,
		    updated_at = NOW()
		WHERE id = $8
	`, totalMins, totalCompleted, totalScrap, actualCost, status, setStarted, setCompleted, jobCardID); err != nil {
		return nil, err
	}

	// Roll up into linked Work Order Operation if present
	if woOpID.Valid && woOpID.Int64 > 0 {
		opStatus := "in_process"
		if status == "completed" {
			opStatus = "completed"
		}
		_, _ = tx.ExecContext(ctx, `
			UPDATE erp_work_order_operations op
			SET actual_time_mins = COALESCE((SELECT SUM(total_time_mins) FROM erp_job_cards WHERE work_order_operation_id = op.id AND status <> 'cancelled'), 0),
			    actual_operating_cost = COALESCE((SELECT SUM(actual_cost) FROM erp_job_cards WHERE work_order_operation_id = op.id AND status <> 'cancelled'), 0),
			    completed_qty = COALESCE((SELECT SUM(completed_qty) FROM erp_job_cards WHERE work_order_operation_id = op.id AND status <> 'cancelled'), 0),
			    status = $1
			WHERE op.id = $2
		`, opStatus, woOpID.Int64)
	}

	// Roll up total actual operating cost back to the Work Order
	if _, err := tx.ExecContext(ctx, `
		UPDATE erp_work_orders
		SET actual_operating_cost = COALESCE((
		        SELECT SUM(actual_cost) FROM erp_job_cards WHERE work_order_id = $1 AND status <> 'cancelled'
		    ), 0),
		    updated_at = NOW()
		WHERE id = $1
	`, woID); err != nil {
		return nil, err
	}

	return r.GetJobCard(ctx, tx, jobCardID)
}

// ============================================================================
// 8. Subcontracting Orders & Receipts
// ============================================================================

func (r *ERPMfgQCRepo) ListSubcontractOrders(status, search string) ([]model.ERPSubcontractOrder, error) {
	conds := []string{"1=1"}
	args := []any{}
	if s := strings.TrimSpace(status); s != "" {
		args = append(args, s)
		conds = append(conds, fmt.Sprintf("status = $%d", len(args)))
	}
	if q := strings.TrimSpace(search); q != "" {
		args = append(args, "%"+q+"%")
		conds = append(conds, fmt.Sprintf("(sco_no ILIKE $%d OR supplier_name ILIKE $%d)", len(args), len(args)))
	}
	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT id, sco_no, supplier_id, supplier_name, purchase_order_id, trade_order_id,
		       source_warehouse_id, supplier_warehouse_id, target_warehouse_id,
		       order_date, required_date, total_service_cost, total_rm_cost, additional_cost,
		       total_cost, status, notes, created_by, created_at, updated_at
		FROM erp_subcontract_orders
		WHERE %s
		ORDER BY id DESC
	`, strings.Join(conds, " AND ")), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ERPSubcontractOrder, 0)
	for rows.Next() {
		o, err := scanSubcontractOrder(rows)
		if err != nil {
			return nil, err
		}
		list = append(list, *o)
	}
	return list, rows.Err()
}

func scanSubcontractOrder(sc mfgRowScanner) (*model.ERPSubcontractOrder, error) {
	var o model.ERPSubcontractOrder
	var supID, poID, toID, srcWH, supWH, tgtWH, createdBy sql.NullInt64
	var orderDate time.Time
	var reqDate sql.NullTime
	if err := sc.Scan(
		&o.ID, &o.SCONo, &supID, &o.SupplierName, &poID, &toID,
		&srcWH, &supWH, &tgtWH, &orderDate, &reqDate,
		&o.TotalServiceCost, &o.TotalRMCost, &o.AdditionalCost, &o.TotalCost,
		&o.Status, &o.Notes, &createdBy, &o.CreatedAt, &o.UpdatedAt,
	); err != nil {
		return nil, err
	}
	o.SupplierID = mfgNullInt64Ptr(supID)
	o.PurchaseOrderID = mfgNullInt64Ptr(poID)
	o.TradeOrderID = mfgNullInt64Ptr(toID)
	o.SourceWarehouseID = mfgNullInt64Ptr(srcWH)
	o.SupplierWarehouseID = mfgNullInt64Ptr(supWH)
	o.TargetWarehouseID = mfgNullInt64Ptr(tgtWH)
	o.OrderDate = orderDate.Format("2006-01-02")
	o.RequiredDate = mfgNullDateStrPtr(reqDate)
	o.CreatedBy = mfgNullInt64Ptr(createdBy)
	o.Items = []model.ERPSubcontractOrderItem{}
	o.SuppliedItems = []model.ERPSubcontractSuppliedItem{}
	return &o, nil
}

func (r *ERPMfgQCRepo) GetSubcontractOrder(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPSubcontractOrder, error) {
	exec := r.executor(tx)
	row := exec.QueryRowContext(ctx, `
		SELECT id, sco_no, supplier_id, supplier_name, purchase_order_id, trade_order_id,
		       source_warehouse_id, supplier_warehouse_id, target_warehouse_id,
		       order_date, required_date, total_service_cost, total_rm_cost, additional_cost,
		       total_cost, status, notes, created_by, created_at, updated_at
		FROM erp_subcontract_orders WHERE id = $1
	`, id)
	o, err := scanSubcontractOrder(row)
	if err != nil {
		return nil, err
	}
	items, err := r.ListSubcontractOrderItems(ctx, tx, o.ID)
	if err != nil {
		return nil, err
	}
	supplied, err := r.ListSubcontractSuppliedItems(ctx, tx, o.ID)
	if err != nil {
		return nil, err
	}
	o.Items = items
	o.SuppliedItems = supplied
	return o, nil
}

func (r *ERPMfgQCRepo) ListSubcontractOrderItems(ctx context.Context, tx *sql.Tx, scoID int64) ([]model.ERPSubcontractOrderItem, error) {
	exec := r.executor(tx)
	rows, err := exec.QueryContext(ctx, `
		SELECT i.id, i.subcontract_order_id, i.line_no, i.item_id, i.item_sku, i.item_name,
		       i.bom_id, COALESCE(b.bom_no, ''), i.qty, i.received_qty, i.uom,
		       i.service_unit_cost, i.rm_unit_cost, i.additional_unit_cost, i.total_unit_cost
		FROM erp_subcontract_order_items i
		LEFT JOIN erp_boms b ON b.id = i.bom_id
		WHERE i.subcontract_order_id = $1
		ORDER BY i.line_no ASC, i.id ASC
	`, scoID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ERPSubcontractOrderItem, 0)
	for rows.Next() {
		var it model.ERPSubcontractOrderItem
		var bomID sql.NullInt64
		if err := rows.Scan(
			&it.ID, &it.SubcontractOrderID, &it.LineNo, &it.ItemID, &it.ItemSKU, &it.ItemName,
			&bomID, &it.BOMNo, &it.Qty, &it.ReceivedQty, &it.UOM,
			&it.ServiceUnitCost, &it.RMUnitCost, &it.AdditionalUnitCost, &it.TotalUnitCost,
		); err != nil {
			return nil, err
		}
		it.BOMID = mfgNullInt64Ptr(bomID)
		list = append(list, it)
	}
	return list, rows.Err()
}

func (r *ERPMfgQCRepo) ListSubcontractSuppliedItems(ctx context.Context, tx *sql.Tx, scoID int64) ([]model.ERPSubcontractSuppliedItem, error) {
	exec := r.executor(tx)
	rows, err := exec.QueryContext(ctx, `
		SELECT id, subcontract_order_id, fg_item_id, rm_item_id, rm_item_sku, rm_item_name,
		       uom, source_warehouse_id, required_qty, supplied_qty, consumed_qty, returned_qty, unit_cost
		FROM erp_subcontract_supplied_items
		WHERE subcontract_order_id = $1
		ORDER BY id ASC
	`, scoID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ERPSubcontractSuppliedItem, 0)
	for rows.Next() {
		var it model.ERPSubcontractSuppliedItem
		var srcWH sql.NullInt64
		if err := rows.Scan(
			&it.ID, &it.SubcontractOrderID, &it.FGItemID, &it.RMItemID, &it.RMItemSKU, &it.RMItemName,
			&it.UOM, &srcWH, &it.RequiredQty, &it.SuppliedQty, &it.ConsumedQty, &it.ReturnedQty, &it.UnitCost,
		); err != nil {
			return nil, err
		}
		it.SourceWarehouseID = mfgNullInt64Ptr(srcWH)
		list = append(list, it)
	}
	return list, rows.Err()
}

func (r *ERPMfgQCRepo) CreateSubcontractOrderTx(ctx context.Context, tx *sql.Tx, o *model.ERPSubcontractOrder) (*model.ERPSubcontractOrder, error) {
	err := tx.QueryRowContext(ctx, `
		INSERT INTO erp_subcontract_orders (
			sco_no, supplier_id, supplier_name, purchase_order_id, trade_order_id,
			source_warehouse_id, supplier_warehouse_id, target_warehouse_id,
			order_date, required_date, total_service_cost, total_rm_cost, additional_cost,
			total_cost, status, notes, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
		RETURNING id, created_at, updated_at
	`, o.SCONo, o.SupplierID, o.SupplierName, o.PurchaseOrderID, o.TradeOrderID,
		o.SourceWarehouseID, o.SupplierWarehouseID, o.TargetWarehouseID,
		o.OrderDate, o.RequiredDate, o.TotalServiceCost, o.TotalRMCost, o.AdditionalCost,
		o.TotalCost, o.Status, o.Notes, o.CreatedBy,
	).Scan(&o.ID, &o.CreatedAt, &o.UpdatedAt)
	if err != nil {
		return nil, err
	}
	if err := r.replaceSubcontractOrderChildrenTx(ctx, tx, o.ID, o.Items, o.SuppliedItems); err != nil {
		return nil, err
	}
	return r.GetSubcontractOrder(ctx, tx, o.ID)
}

func (r *ERPMfgQCRepo) UpdateSubcontractOrderTx(ctx context.Context, tx *sql.Tx, o *model.ERPSubcontractOrder) (*model.ERPSubcontractOrder, error) {
	res, err := tx.ExecContext(ctx, `
		UPDATE erp_subcontract_orders
		SET supplier_id=$1, supplier_name=$2, purchase_order_id=$3, trade_order_id=$4,
		    source_warehouse_id=$5, supplier_warehouse_id=$6, target_warehouse_id=$7,
		    order_date=$8, required_date=$9, total_service_cost=$10, total_rm_cost=$11,
		    additional_cost=$12, total_cost=$13, notes=$14, updated_at=NOW()
		WHERE id=$15
	`, o.SupplierID, o.SupplierName, o.PurchaseOrderID, o.TradeOrderID,
		o.SourceWarehouseID, o.SupplierWarehouseID, o.TargetWarehouseID,
		o.OrderDate, o.RequiredDate, o.TotalServiceCost, o.TotalRMCost,
		o.AdditionalCost, o.TotalCost, o.Notes, o.ID)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	if err := r.replaceSubcontractOrderChildrenTx(ctx, tx, o.ID, o.Items, o.SuppliedItems); err != nil {
		return nil, err
	}
	return r.GetSubcontractOrder(ctx, tx, o.ID)
}

func (r *ERPMfgQCRepo) replaceSubcontractOrderChildrenTx(ctx context.Context, tx *sql.Tx, scoID int64, items []model.ERPSubcontractOrderItem, supplied []model.ERPSubcontractSuppliedItem) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM erp_subcontract_order_items WHERE subcontract_order_id = $1`, scoID); err != nil {
		return err
	}
	for i, it := range items {
		lineNo := it.LineNo
		if lineNo <= 0 {
			lineNo = i + 1
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO erp_subcontract_order_items (
				subcontract_order_id, line_no, item_id, item_sku, item_name, bom_id,
				qty, received_qty, uom, service_unit_cost, rm_unit_cost, additional_unit_cost, total_unit_cost
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
		`, scoID, lineNo, it.ItemID, it.ItemSKU, it.ItemName, it.BOMID,
			it.Qty, it.ReceivedQty, it.UOM, it.ServiceUnitCost, it.RMUnitCost, it.AdditionalUnitCost, it.TotalUnitCost,
		); err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM erp_subcontract_supplied_items WHERE subcontract_order_id = $1`, scoID); err != nil {
		return err
	}
	for _, sp := range supplied {
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO erp_subcontract_supplied_items (
				subcontract_order_id, fg_item_id, rm_item_id, rm_item_sku, rm_item_name,
				uom, source_warehouse_id, required_qty, supplied_qty, consumed_qty, returned_qty, unit_cost
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
		`, scoID, sp.FGItemID, sp.RMItemID, sp.RMItemSKU, sp.RMItemName,
			sp.UOM, sp.SourceWarehouseID, sp.RequiredQty, sp.SuppliedQty, sp.ConsumedQty, sp.ReturnedQty, sp.UnitCost,
		); err != nil {
			return err
		}
	}
	return nil
}

func (r *ERPMfgQCRepo) UpdateSubcontractOrderStatusTx(ctx context.Context, tx *sql.Tx, scoID int64, status string) error {
	res, err := tx.ExecContext(ctx, `UPDATE erp_subcontract_orders SET status=$1, updated_at=NOW() WHERE id=$2`, status, scoID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPMfgQCRepo) UpdateSubcontractSuppliedItemTx(ctx context.Context, tx *sql.Tx, id int64, suppliedQty, consumedQty, unitCost float64) error {
	_, err := tx.ExecContext(ctx, `
		UPDATE erp_subcontract_supplied_items
		SET supplied_qty = $1, consumed_qty = $2, unit_cost = CASE WHEN $3 > 0 THEN $3 ELSE unit_cost END
		WHERE id = $4
	`, suppliedQty, consumedQty, unitCost, id)
	return err
}

func (r *ERPMfgQCRepo) UpdateSubcontractOrderItemReceiptTx(ctx context.Context, tx *sql.Tx, id int64, receivedQty, rmUnitCost, addUnitCost, totalUnitCost float64) error {
	_, err := tx.ExecContext(ctx, `
		UPDATE erp_subcontract_order_items
		SET received_qty=$1, rm_unit_cost=$2, additional_unit_cost=$3, total_unit_cost=$4
		WHERE id=$5
	`, receivedQty, rmUnitCost, addUnitCost, totalUnitCost, id)
	return err
}

func (r *ERPMfgQCRepo) DeleteSubcontractOrder(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_subcontract_orders WHERE id = $1 AND status IN ('draft','cancelled')`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPMfgQCRepo) ListSubcontractReceipts(scoID int64) ([]model.ERPSubcontractReceipt, error) {
	cond := "1=1"
	args := []any{}
	if scoID > 0 {
		cond = "r.subcontract_order_id = $1"
		args = append(args, scoID)
	}
	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT r.id, r.receipt_no, r.subcontract_order_id, COALESCE(o.sco_no, ''),
		       r.supplier_id, r.supplier_name, r.supplier_warehouse_id, r.target_warehouse_id,
		       r.rejected_warehouse_id, r.posting_at, r.additional_cost, r.total_rm_cost,
		       r.total_service_cost, r.total_fg_value, r.status, r.notes,
		       r.created_by, r.submitted_at, r.created_at, r.updated_at
		FROM erp_subcontract_receipts r
		LEFT JOIN erp_subcontract_orders o ON o.id = r.subcontract_order_id
		WHERE %s
		ORDER BY r.id DESC
	`, cond), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ERPSubcontractReceipt, 0)
	for rows.Next() {
		rc, err := scanSubcontractReceipt(rows)
		if err != nil {
			return nil, err
		}
		list = append(list, *rc)
	}
	return list, rows.Err()
}

func scanSubcontractReceipt(sc mfgRowScanner) (*model.ERPSubcontractReceipt, error) {
	var rc model.ERPSubcontractReceipt
	var supID, supWH, tgtWH, rejWH, createdBy sql.NullInt64
	var submittedAt sql.NullTime
	if err := sc.Scan(
		&rc.ID, &rc.ReceiptNo, &rc.SubcontractOrderID, &rc.SCONo,
		&supID, &rc.SupplierName, &supWH, &tgtWH, &rejWH,
		&rc.PostingAt, &rc.AdditionalCost, &rc.TotalRMCost, &rc.TotalServiceCost,
		&rc.TotalFGValue, &rc.Status, &rc.Notes, &createdBy, &submittedAt, &rc.CreatedAt, &rc.UpdatedAt,
	); err != nil {
		return nil, err
	}
	rc.SupplierID = mfgNullInt64Ptr(supID)
	rc.SupplierWarehouseID = mfgNullInt64Ptr(supWH)
	rc.TargetWarehouseID = mfgNullInt64Ptr(tgtWH)
	rc.RejectedWarehouseID = mfgNullInt64Ptr(rejWH)
	rc.CreatedBy = mfgNullInt64Ptr(createdBy)
	rc.SubmittedAt = mfgNullTimePtr(submittedAt)
	rc.Items = []model.ERPSubcontractReceiptItem{}
	return &rc, nil
}

func (r *ERPMfgQCRepo) GetSubcontractReceipt(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPSubcontractReceipt, error) {
	exec := r.executor(tx)
	row := exec.QueryRowContext(ctx, `
		SELECT r.id, r.receipt_no, r.subcontract_order_id, COALESCE(o.sco_no, ''),
		       r.supplier_id, r.supplier_name, r.supplier_warehouse_id, r.target_warehouse_id,
		       r.rejected_warehouse_id, r.posting_at, r.additional_cost, r.total_rm_cost,
		       r.total_service_cost, r.total_fg_value, r.status, r.notes,
		       r.created_by, r.submitted_at, r.created_at, r.updated_at
		FROM erp_subcontract_receipts r
		LEFT JOIN erp_subcontract_orders o ON o.id = r.subcontract_order_id
		WHERE r.id = $1
	`, id)
	rc, err := scanSubcontractReceipt(row)
	if err != nil {
		return nil, err
	}
	items, err := r.ListSubcontractReceiptItems(ctx, tx, rc.ID)
	if err != nil {
		return nil, err
	}
	rc.Items = items
	return rc, nil
}

func (r *ERPMfgQCRepo) ListSubcontractReceiptItems(ctx context.Context, tx *sql.Tx, receiptID int64) ([]model.ERPSubcontractReceiptItem, error) {
	exec := r.executor(tx)
	rows, err := exec.QueryContext(ctx, `
		SELECT id, receipt_id, subcontract_order_item_id, item_id, item_sku, item_name, bom_id,
		       received_qty, accepted_qty, rejected_qty, process_loss_qty,
		       rm_unit_cost, service_unit_cost, additional_unit_cost, total_unit_cost, qc_inspection_id
		FROM erp_subcontract_receipt_items
		WHERE receipt_id = $1
		ORDER BY id ASC
	`, receiptID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ERPSubcontractReceiptItem, 0)
	for rows.Next() {
		var it model.ERPSubcontractReceiptItem
		var scoItemID, bomID, qcID sql.NullInt64
		if err := rows.Scan(
			&it.ID, &it.ReceiptID, &scoItemID, &it.ItemID, &it.ItemSKU, &it.ItemName, &bomID,
			&it.ReceivedQty, &it.AcceptedQty, &it.RejectedQty, &it.ProcessLossQty,
			&it.RMUnitCost, &it.ServiceUnitCost, &it.AdditionalUnitCost, &it.TotalUnitCost, &qcID,
		); err != nil {
			return nil, err
		}
		it.SubcontractOrderItemID = mfgNullInt64Ptr(scoItemID)
		it.BOMID = mfgNullInt64Ptr(bomID)
		it.QCInspectionID = mfgNullInt64Ptr(qcID)
		list = append(list, it)
	}
	return list, rows.Err()
}

func (r *ERPMfgQCRepo) CreateSubcontractReceiptTx(ctx context.Context, tx *sql.Tx, rc *model.ERPSubcontractReceipt) (*model.ERPSubcontractReceipt, error) {
	err := tx.QueryRowContext(ctx, `
		INSERT INTO erp_subcontract_receipts (
			receipt_no, subcontract_order_id, supplier_id, supplier_name,
			supplier_warehouse_id, target_warehouse_id, rejected_warehouse_id,
			posting_at, additional_cost, total_rm_cost, total_service_cost, total_fg_value,
			status, notes, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
		RETURNING id, created_at, updated_at
	`, rc.ReceiptNo, rc.SubcontractOrderID, rc.SupplierID, rc.SupplierName,
		rc.SupplierWarehouseID, rc.TargetWarehouseID, rc.RejectedWarehouseID,
		rc.PostingAt, rc.AdditionalCost, rc.TotalRMCost, rc.TotalServiceCost, rc.TotalFGValue,
		rc.Status, rc.Notes, rc.CreatedBy,
	).Scan(&rc.ID, &rc.CreatedAt, &rc.UpdatedAt)
	if err != nil {
		return nil, err
	}
	for _, it := range rc.Items {
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO erp_subcontract_receipt_items (
				receipt_id, subcontract_order_item_id, item_id, item_sku, item_name, bom_id,
				received_qty, accepted_qty, rejected_qty, process_loss_qty,
				rm_unit_cost, service_unit_cost, additional_unit_cost, total_unit_cost, qc_inspection_id
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
		`, rc.ID, it.SubcontractOrderItemID, it.ItemID, it.ItemSKU, it.ItemName, it.BOMID,
			it.ReceivedQty, it.AcceptedQty, it.RejectedQty, it.ProcessLossQty,
			it.RMUnitCost, it.ServiceUnitCost, it.AdditionalUnitCost, it.TotalUnitCost, it.QCInspectionID,
		); err != nil {
			return nil, err
		}
	}
	return r.GetSubcontractReceipt(ctx, tx, rc.ID)
}

func (r *ERPMfgQCRepo) FinalizeSubcontractReceiptTx(ctx context.Context, tx *sql.Tx, rc *model.ERPSubcontractReceipt) error {
	if _, err := tx.ExecContext(ctx, `
		UPDATE erp_subcontract_receipts
		SET total_rm_cost=$1, total_service_cost=$2, total_fg_value=$3,
		    status='submitted', submitted_at=NOW(), updated_at=NOW()
		WHERE id=$4
	`, rc.TotalRMCost, rc.TotalServiceCost, rc.TotalFGValue, rc.ID); err != nil {
		return err
	}
	for _, it := range rc.Items {
		if it.ID > 0 {
			if _, err := tx.ExecContext(ctx, `
				UPDATE erp_subcontract_receipt_items
				SET rm_unit_cost=$1, service_unit_cost=$2, additional_unit_cost=$3, total_unit_cost=$4
				WHERE id=$5
			`, it.RMUnitCost, it.ServiceUnitCost, it.AdditionalUnitCost, it.TotalUnitCost, it.ID); err != nil {
				return err
			}
		}
	}
	return nil
}

// ============================================================================
// 9. Manufacturing Dashboard Aggregation
// ============================================================================

func (r *ERPMfgQCRepo) GetMfgDashboard(ctx context.Context) (*model.ERPMfgDashboard, error) {
	dash := &model.ERPMfgDashboard{
		RecentWorkOrders: []model.ERPWorkOrder{},
		WorkstationLoads: []model.MfgWorkstationLoad{},
	}

	var completedTotal, completedOnTime int
	if err := r.db.QueryRowContext(ctx, `
		SELECT
			COALESCE(COUNT(*) FILTER (WHERE status IN ('not_started','in_process')), 0),
			COALESCE(COUNT(*) FILTER (WHERE status = 'completed' AND actual_end >= DATE_TRUNC('month', NOW())), 0),
			COALESCE(COUNT(*) FILTER (WHERE status = 'completed'), 0),
			COALESCE(COUNT(*) FILTER (WHERE status = 'completed' AND (planned_end IS NULL OR actual_end <= planned_end)), 0),
			COALESCE(SUM(actual_material_cost + actual_operating_cost) FILTER (WHERE status = 'in_process'), 0)
		FROM erp_work_orders
	`).Scan(&dash.ActiveWorkOrders, &dash.CompletedWorkOrdersMonth, &completedTotal, &completedOnTime, &dash.WIPValue); err != nil {
		return nil, err
	}
	if completedTotal > 0 {
		dash.OnTimeCompletionPct = mfgRepoRound2((float64(completedOnTime) / float64(completedTotal)) * 100)
	}

	_ = r.db.QueryRowContext(ctx, `
		SELECT COALESCE(COUNT(*), 0) FROM erp_subcontract_orders
		WHERE status IN ('open','partial_material_transferred','material_transferred','partially_received')
	`).Scan(&dash.OpenSubcontractOrders)

	_ = r.db.QueryRowContext(ctx, `
		SELECT COALESCE(COUNT(*), 0) FROM erp_boms WHERE is_active = TRUE AND status = 'submitted'
	`).Scan(&dash.ActiveBOMs)

	_ = r.db.QueryRowContext(ctx, `
		SELECT COALESCE(COUNT(*), 0) FROM erp_job_cards WHERE status IN ('open','in_progress','paused')
	`).Scan(&dash.ActiveJobCards)

	// Recent work orders (top 8)
	recentRows, err := r.db.QueryContext(ctx, `
		SELECT w.id, w.wo_no, w.bom_id, COALESCE(b.bom_no, ''), w.item_id, w.item_sku, w.item_name,
		       w.planned_qty, w.transferred_qty, w.produced_qty, w.scrap_qty, w.uom,
		       w.trade_order_id, w.trade_order_no, w.production_plan_id, w.project_id,
		       w.source_warehouse_id, w.wip_warehouse_id, w.fg_warehouse_id, w.skip_wip_transfer,
		       w.qc_template_id, w.planned_start, w.planned_end, w.actual_start, w.actual_end,
		       w.planned_cost, w.actual_material_cost, w.actual_operating_cost,
		       w.status, w.owner_id, COALESCE(u.username, ''), w.notes,
		       COALESCE(w.custom_fields, '{}'::jsonb), w.created_by, w.created_at, w.updated_at
		FROM erp_work_orders w
		LEFT JOIN erp_boms b ON b.id = w.bom_id
		LEFT JOIN users u ON u.id = w.owner_id
		ORDER BY w.updated_at DESC, w.id DESC
		LIMIT 8
	`)
	if err == nil {
		defer recentRows.Close()
		for recentRows.Next() {
			if wo, scanErr := scanWorkOrder(recentRows); scanErr == nil {
				dash.RecentWorkOrders = append(dash.RecentWorkOrders, *wo)
			}
		}
	}

	// Workstation utilization
	wsRows, err := r.db.QueryContext(ctx, `
		SELECT ws.id, ws.name, ws.status,
		       COALESCE(COUNT(jc.id) FILTER (WHERE jc.status IN ('open','in_progress','paused')), 0),
		       COALESCE(SUM(jc.total_time_mins) / 60.0, 0),
		       ws.capacity_per_day
		FROM erp_workstations ws
		LEFT JOIN erp_job_cards jc ON jc.workstation_id = ws.id AND jc.status <> 'cancelled'
		GROUP BY ws.id, ws.name, ws.status, ws.capacity_per_day
		ORDER BY ws.id ASC
	`)
	if err == nil {
		defer wsRows.Close()
		for wsRows.Next() {
			var load model.MfgWorkstationLoad
			if scanErr := wsRows.Scan(&load.WorkstationID, &load.WorkstationName, &load.Status, &load.ActiveJobCards, &load.LoggedHours, &load.CapacityPerDay); scanErr == nil {
				load.LoggedHours = mfgRepoRound2(load.LoggedHours)
				dash.WorkstationLoads = append(dash.WorkstationLoads, load)
			}
		}
	}

	return dash, nil
}

// ============================================================================
// 10. Quality Control: Templates, Inspections, Readings, NCR/CAPA, Dashboard
// ============================================================================

func (r *ERPMfgQCRepo) ListQCTemplates(inspectionType, search string) ([]model.ERPQCTemplate, error) {
	conds := []string{"1=1"}
	args := []any{}
	if t := strings.TrimSpace(inspectionType); t != "" {
		args = append(args, t)
		conds = append(conds, fmt.Sprintf("inspection_type = $%d", len(args)))
	}
	if q := strings.TrimSpace(search); q != "" {
		args = append(args, "%"+q+"%")
		conds = append(conds, fmt.Sprintf("(code ILIKE $%d OR name ILIKE $%d)", len(args), len(args)))
	}
	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT id, code, name, inspection_type, default_sample_size, description, enabled, created_by, created_at, updated_at
		FROM erp_qc_templates
		WHERE %s
		ORDER BY id ASC
	`, strings.Join(conds, " AND ")), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ERPQCTemplate, 0)
	for rows.Next() {
		var tpl model.ERPQCTemplate
		var createdBy sql.NullInt64
		if err := rows.Scan(
			&tpl.ID, &tpl.Code, &tpl.Name, &tpl.InspectionType, &tpl.DefaultSampleSize,
			&tpl.Description, &tpl.Enabled, &createdBy, &tpl.CreatedAt, &tpl.UpdatedAt,
		); err != nil {
			return nil, err
		}
		tpl.CreatedBy = mfgNullInt64Ptr(createdBy)
		tpl.Params = []model.ERPQCTemplateParam{}
		list = append(list, tpl)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range list {
		params, err := r.ListQCTemplateParams(context.Background(), nil, list[i].ID)
		if err != nil {
			return nil, err
		}
		list[i].Params = params
	}
	return list, nil
}

func (r *ERPMfgQCRepo) ListQCTemplateParams(ctx context.Context, tx *sql.Tx, templateID int64) ([]model.ERPQCTemplateParam, error) {
	exec := r.executor(tx)
	rows, err := exec.QueryContext(ctx, `
		SELECT id, template_id, seq, param_name, param_type, min_value, max_value,
		       target_value, unit, is_critical, method_notes
		FROM erp_qc_template_params
		WHERE template_id = $1
		ORDER BY seq ASC, id ASC
	`, templateID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ERPQCTemplateParam, 0)
	for rows.Next() {
		var p model.ERPQCTemplateParam
		var minV, maxV sql.NullFloat64
		if err := rows.Scan(
			&p.ID, &p.TemplateID, &p.Seq, &p.ParamName, &p.ParamType,
			&minV, &maxV, &p.TargetValue, &p.Unit, &p.IsCritical, &p.MethodNotes,
		); err != nil {
			return nil, err
		}
		p.MinValue = mfgNullFloat64Ptr(minV)
		p.MaxValue = mfgNullFloat64Ptr(maxV)
		list = append(list, p)
	}
	return list, rows.Err()
}

func (r *ERPMfgQCRepo) GetQCTemplate(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPQCTemplate, error) {
	exec := r.executor(tx)
	var tpl model.ERPQCTemplate
	var createdBy sql.NullInt64
	err := exec.QueryRowContext(ctx, `
		SELECT id, code, name, inspection_type, default_sample_size, description, enabled, created_by, created_at, updated_at
		FROM erp_qc_templates WHERE id = $1
	`, id).Scan(
		&tpl.ID, &tpl.Code, &tpl.Name, &tpl.InspectionType, &tpl.DefaultSampleSize,
		&tpl.Description, &tpl.Enabled, &createdBy, &tpl.CreatedAt, &tpl.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	tpl.CreatedBy = mfgNullInt64Ptr(createdBy)
	params, err := r.ListQCTemplateParams(ctx, tx, tpl.ID)
	if err != nil {
		return nil, err
	}
	tpl.Params = params
	return &tpl, nil
}

func (r *ERPMfgQCRepo) CreateQCTemplate(tpl *model.ERPQCTemplate) (*model.ERPQCTemplate, error) {
	tx, err := r.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	if err := tx.QueryRow(`
		INSERT INTO erp_qc_templates (code, name, inspection_type, default_sample_size, description, enabled, created_by)
		VALUES ($1,$2,$3,$4,$5,$6,$7)
		RETURNING id, created_at, updated_at
	`, tpl.Code, tpl.Name, tpl.InspectionType, tpl.DefaultSampleSize, tpl.Description, tpl.Enabled, tpl.CreatedBy).Scan(&tpl.ID, &tpl.CreatedAt, &tpl.UpdatedAt); err != nil {
		return nil, err
	}
	for i, p := range tpl.Params {
		seq := p.Seq
		if seq <= 0 {
			seq = (i + 1) * 10
		}
		if _, err := tx.Exec(`
			INSERT INTO erp_qc_template_params (template_id, seq, param_name, param_type, min_value, max_value, target_value, unit, is_critical, method_notes)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
		`, tpl.ID, seq, p.ParamName, p.ParamType, p.MinValue, p.MaxValue, p.TargetValue, p.Unit, p.IsCritical, p.MethodNotes); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return r.GetQCTemplate(context.Background(), nil, tpl.ID)
}

func (r *ERPMfgQCRepo) UpdateQCTemplate(id int64, tpl *model.ERPQCTemplate) (*model.ERPQCTemplate, error) {
	tx, err := r.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	res, err := tx.Exec(`
		UPDATE erp_qc_templates
		SET code=$1, name=$2, inspection_type=$3, default_sample_size=$4, description=$5, enabled=$6, updated_at=NOW()
		WHERE id=$7
	`, tpl.Code, tpl.Name, tpl.InspectionType, tpl.DefaultSampleSize, tpl.Description, tpl.Enabled, id)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	if _, err := tx.Exec(`DELETE FROM erp_qc_template_params WHERE template_id = $1`, id); err != nil {
		return nil, err
	}
	for i, p := range tpl.Params {
		seq := p.Seq
		if seq <= 0 {
			seq = (i + 1) * 10
		}
		if _, err := tx.Exec(`
			INSERT INTO erp_qc_template_params (template_id, seq, param_name, param_type, min_value, max_value, target_value, unit, is_critical, method_notes)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
		`, id, seq, p.ParamName, p.ParamType, p.MinValue, p.MaxValue, p.TargetValue, p.Unit, p.IsCritical, p.MethodNotes); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return r.GetQCTemplate(context.Background(), nil, id)
}

func (r *ERPMfgQCRepo) DeleteQCTemplate(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_qc_templates WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// --- QC Inspections ---

func (r *ERPMfgQCRepo) ListQCInspections(filter model.ERPQCInspectionFilter) ([]model.ERPQCInspection, error) {
	conds := []string{"1=1"}
	args := []any{}
	if q := strings.TrimSpace(filter.Search); q != "" {
		args = append(args, "%"+q+"%")
		conds = append(conds, fmt.Sprintf("(i.qc_no ILIKE $%d OR i.item_sku ILIKE $%d OR i.item_name ILIKE $%d OR i.source_no ILIKE $%d)", len(args), len(args), len(args), len(args)))
	}
	if s := strings.TrimSpace(filter.InspectionType); s != "" {
		args = append(args, s)
		conds = append(conds, fmt.Sprintf("i.inspection_type = $%d", len(args)))
	}
	if s := strings.TrimSpace(filter.SourceType); s != "" {
		args = append(args, s)
		conds = append(conds, fmt.Sprintf("i.source_type = $%d", len(args)))
	}
	if filter.SourceID > 0 {
		args = append(args, filter.SourceID)
		conds = append(conds, fmt.Sprintf("i.source_id = $%d", len(args)))
	}
	if s := strings.TrimSpace(filter.DocStatus); s != "" {
		args = append(args, s)
		conds = append(conds, fmt.Sprintf("i.doc_status = $%d", len(args)))
	}
	if s := strings.TrimSpace(filter.Result); s != "" {
		args = append(args, s)
		conds = append(conds, fmt.Sprintf("i.result = $%d", len(args)))
	}
	if filter.SupplierID > 0 {
		args = append(args, filter.SupplierID)
		conds = append(conds, fmt.Sprintf("i.supplier_id = $%d", len(args)))
	}

	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT i.id, i.qc_no, i.inspection_type, i.source_type, i.source_id, i.source_no,
		       i.item_id, i.item_sku, i.item_name, i.supplier_id, i.supplier_name,
		       i.customer_id, i.customer_name, i.batch_no, i.inspected_qty, i.sample_size,
		       i.passed_qty, i.failed_qty, i.template_id, COALESCE(t.name, ''),
		       i.inspector_id, COALESCE(u.username, ''), i.inspected_at,
		       i.doc_status, i.result, i.manual_override, i.remarks,
		       COALESCE(i.photo_attachment_ids, '[]'::jsonb), COALESCE(i.custom_fields, '{}'::jsonb),
		       i.created_by, i.submitted_at, i.created_at, i.updated_at
		FROM erp_qc_inspections i
		LEFT JOIN erp_qc_templates t ON t.id = i.template_id
		LEFT JOIN users u ON u.id = i.inspector_id
		WHERE %s
		ORDER BY i.id DESC
	`, strings.Join(conds, " AND ")), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ERPQCInspection, 0)
	for rows.Next() {
		ins, err := scanQCInspection(rows)
		if err != nil {
			return nil, err
		}
		list = append(list, *ins)
	}
	return list, rows.Err()
}

func scanQCInspection(sc mfgRowScanner) (*model.ERPQCInspection, error) {
	var ins model.ERPQCInspection
	var srcID, supID, custID, tplID, inspID, createdBy sql.NullInt64
	var inspectedAt, submittedAt sql.NullTime
	var photosRaw, cfRaw []byte
	if err := sc.Scan(
		&ins.ID, &ins.QCNo, &ins.InspectionType, &ins.SourceType, &srcID, &ins.SourceNo,
		&ins.ItemID, &ins.ItemSKU, &ins.ItemName, &supID, &ins.SupplierName,
		&custID, &ins.CustomerName, &ins.BatchNo, &ins.InspectedQty, &ins.SampleSize,
		&ins.PassedQty, &ins.FailedQty, &tplID, &ins.TemplateName,
		&inspID, &ins.InspectorName, &inspectedAt,
		&ins.DocStatus, &ins.Result, &ins.ManualOverride, &ins.Remarks,
		&photosRaw, &cfRaw, &createdBy, &submittedAt, &ins.CreatedAt, &ins.UpdatedAt,
	); err != nil {
		return nil, err
	}
	ins.SourceID = mfgNullInt64Ptr(srcID)
	ins.SupplierID = mfgNullInt64Ptr(supID)
	ins.CustomerID = mfgNullInt64Ptr(custID)
	ins.TemplateID = mfgNullInt64Ptr(tplID)
	ins.InspectorID = mfgNullInt64Ptr(inspID)
	ins.InspectedAt = mfgNullTimePtr(inspectedAt)
	ins.CreatedBy = mfgNullInt64Ptr(createdBy)
	ins.SubmittedAt = mfgNullTimePtr(submittedAt)
	ins.PhotoAttachmentIDs = []int64{}
	if len(photosRaw) > 0 {
		_ = json.Unmarshal(photosRaw, &ins.PhotoAttachmentIDs)
	}
	ins.PhotoURLs = mfgPhotoAttachmentURLs(ins.PhotoAttachmentIDs)
	ins.CustomFields = map[string]any{}
	if len(cfRaw) > 0 {
		_ = json.Unmarshal(cfRaw, &ins.CustomFields)
	}
	ins.Readings = []model.ERPQCReading{}
	return &ins, nil
}

func (r *ERPMfgQCRepo) GetQCInspection(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPQCInspection, error) {
	exec := r.executor(tx)
	row := exec.QueryRowContext(ctx, `
		SELECT i.id, i.qc_no, i.inspection_type, i.source_type, i.source_id, i.source_no,
		       i.item_id, i.item_sku, i.item_name, i.supplier_id, i.supplier_name,
		       i.customer_id, i.customer_name, i.batch_no, i.inspected_qty, i.sample_size,
		       i.passed_qty, i.failed_qty, i.template_id, COALESCE(t.name, ''),
		       i.inspector_id, COALESCE(u.username, ''), i.inspected_at,
		       i.doc_status, i.result, i.manual_override, i.remarks,
		       COALESCE(i.photo_attachment_ids, '[]'::jsonb), COALESCE(i.custom_fields, '{}'::jsonb),
		       i.created_by, i.submitted_at, i.created_at, i.updated_at
		FROM erp_qc_inspections i
		LEFT JOIN erp_qc_templates t ON t.id = i.template_id
		LEFT JOIN users u ON u.id = i.inspector_id
		WHERE i.id = $1
	`, id)
	ins, err := scanQCInspection(row)
	if err != nil {
		return nil, err
	}
	readings, err := r.ListQCReadings(ctx, tx, ins.ID)
	if err != nil {
		return nil, err
	}
	ins.Readings = readings
	return ins, nil
}

func (r *ERPMfgQCRepo) ListQCReadings(ctx context.Context, tx *sql.Tx, inspectionID int64) ([]model.ERPQCReading, error) {
	exec := r.executor(tx)
	rows, err := exec.QueryContext(ctx, `
		SELECT id, inspection_id, seq, param_name, param_type, min_value, max_value,
		       target_value, unit, is_critical, COALESCE(readings, '[]'::jsonb),
		       measured_avg, measured_min, measured_max, status, remarks
		FROM erp_qc_readings
		WHERE inspection_id = $1
		ORDER BY seq ASC, id ASC
	`, inspectionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ERPQCReading, 0)
	for rows.Next() {
		var rd model.ERPQCReading
		var minV, maxV, mAvg, mMin, mMax sql.NullFloat64
		var rawReadings []byte
		if err := rows.Scan(
			&rd.ID, &rd.InspectionID, &rd.Seq, &rd.ParamName, &rd.ParamType,
			&minV, &maxV, &rd.TargetValue, &rd.Unit, &rd.IsCritical, &rawReadings,
			&mAvg, &mMin, &mMax, &rd.Status, &rd.Remarks,
		); err != nil {
			return nil, err
		}
		rd.MinValue = mfgNullFloat64Ptr(minV)
		rd.MaxValue = mfgNullFloat64Ptr(maxV)
		rd.MeasuredAvg = mfgNullFloat64Ptr(mAvg)
		rd.MeasuredMin = mfgNullFloat64Ptr(mMin)
		rd.MeasuredMax = mfgNullFloat64Ptr(mMax)
		rd.Readings = []any{}
		if len(rawReadings) > 0 {
			_ = json.Unmarshal(rawReadings, &rd.Readings)
		}
		list = append(list, rd)
	}
	return list, rows.Err()
}

func (r *ERPMfgQCRepo) CreateQCInspectionTx(ctx context.Context, tx *sql.Tx, ins *model.ERPQCInspection) (*model.ERPQCInspection, error) {
	photosBytes, _ := json.Marshal(ins.PhotoAttachmentIDs)
	if len(photosBytes) == 0 {
		photosBytes = []byte("[]")
	}
	cfBytes, _ := json.Marshal(ins.CustomFields)
	if len(cfBytes) == 0 {
		cfBytes = []byte("{}")
	}
	err := tx.QueryRowContext(ctx, `
		INSERT INTO erp_qc_inspections (
			qc_no, inspection_type, source_type, source_id, source_no,
			item_id, item_sku, item_name, supplier_id, supplier_name,
			customer_id, customer_name, batch_no, inspected_qty, sample_size,
			passed_qty, failed_qty, template_id, inspector_id, inspected_at,
			doc_status, result, manual_override, remarks, photo_attachment_ids, custom_fields, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27)
		RETURNING id, created_at, updated_at
	`, ins.QCNo, ins.InspectionType, ins.SourceType, ins.SourceID, ins.SourceNo,
		ins.ItemID, ins.ItemSKU, ins.ItemName, ins.SupplierID, ins.SupplierName,
		ins.CustomerID, ins.CustomerName, ins.BatchNo, ins.InspectedQty, ins.SampleSize,
		ins.PassedQty, ins.FailedQty, ins.TemplateID, ins.InspectorID, ins.InspectedAt,
		ins.DocStatus, ins.Result, ins.ManualOverride, ins.Remarks, photosBytes, cfBytes, ins.CreatedBy,
	).Scan(&ins.ID, &ins.CreatedAt, &ins.UpdatedAt)
	if err != nil {
		return nil, err
	}
	if err := r.replaceQCReadingsTx(ctx, tx, ins.ID, ins.Readings); err != nil {
		return nil, err
	}
	return r.GetQCInspection(ctx, tx, ins.ID)
}

func (r *ERPMfgQCRepo) UpdateQCInspectionTx(ctx context.Context, tx *sql.Tx, ins *model.ERPQCInspection) (*model.ERPQCInspection, error) {
	photosBytes, _ := json.Marshal(ins.PhotoAttachmentIDs)
	if len(photosBytes) == 0 {
		photosBytes = []byte("[]")
	}
	cfBytes, _ := json.Marshal(ins.CustomFields)
	if len(cfBytes) == 0 {
		cfBytes = []byte("{}")
	}
	res, err := tx.ExecContext(ctx, `
		UPDATE erp_qc_inspections
		SET inspection_type=$1, source_type=$2, source_id=$3, source_no=$4,
		    item_id=$5, item_sku=$6, item_name=$7, supplier_id=$8, supplier_name=$9,
		    customer_id=$10, customer_name=$11, batch_no=$12, inspected_qty=$13, sample_size=$14,
		    passed_qty=$15, failed_qty=$16, template_id=$17, inspector_id=$18, inspected_at=$19,
		    manual_override=$20, result=$21, remarks=$22, photo_attachment_ids=$23, custom_fields=$24,
		    updated_at=NOW()
		WHERE id=$25
	`, ins.InspectionType, ins.SourceType, ins.SourceID, ins.SourceNo,
		ins.ItemID, ins.ItemSKU, ins.ItemName, ins.SupplierID, ins.SupplierName,
		ins.CustomerID, ins.CustomerName, ins.BatchNo, ins.InspectedQty, ins.SampleSize,
		ins.PassedQty, ins.FailedQty, ins.TemplateID, ins.InspectorID, ins.InspectedAt,
		ins.ManualOverride, ins.Result, ins.Remarks, photosBytes, cfBytes, ins.ID)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	if err := r.replaceQCReadingsTx(ctx, tx, ins.ID, ins.Readings); err != nil {
		return nil, err
	}
	return r.GetQCInspection(ctx, tx, ins.ID)
}

func (r *ERPMfgQCRepo) SubmitQCInspectionTx(ctx context.Context, tx *sql.Tx, ins *model.ERPQCInspection) (*model.ERPQCInspection, error) {
	if err := r.replaceQCReadingsTx(ctx, tx, ins.ID, ins.Readings); err != nil {
		return nil, err
	}
	_, err := tx.ExecContext(ctx, `
		UPDATE erp_qc_inspections
		SET passed_qty=$1, failed_qty=$2, manual_override=$3, result=$4, remarks=$5,
		    doc_status='submitted', inspected_at=COALESCE(inspected_at, NOW()),
		    submitted_at=NOW(), updated_at=NOW()
		WHERE id=$6
	`, ins.PassedQty, ins.FailedQty, ins.ManualOverride, ins.Result, ins.Remarks, ins.ID)
	if err != nil {
		return nil, err
	}
	return r.GetQCInspection(ctx, tx, ins.ID)
}

func (r *ERPMfgQCRepo) replaceQCReadingsTx(ctx context.Context, tx *sql.Tx, inspectionID int64, readings []model.ERPQCReading) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM erp_qc_readings WHERE inspection_id = $1`, inspectionID); err != nil {
		return err
	}
	for i, rd := range readings {
		seq := rd.Seq
		if seq <= 0 {
			seq = (i + 1) * 10
		}
		raw, _ := json.Marshal(rd.Readings)
		if len(raw) == 0 {
			raw = []byte("[]")
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO erp_qc_readings (
				inspection_id, seq, param_name, param_type, min_value, max_value,
				target_value, unit, is_critical, readings, measured_avg, measured_min, measured_max, status, remarks
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
		`, inspectionID, seq, rd.ParamName, rd.ParamType, rd.MinValue, rd.MaxValue,
			rd.TargetValue, rd.Unit, rd.IsCritical, raw, rd.MeasuredAvg, rd.MeasuredMin, rd.MeasuredMax, rd.Status, rd.Remarks,
		); err != nil {
			return err
		}
	}
	return nil
}

func (r *ERPMfgQCRepo) DeleteQCInspection(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_qc_inspections WHERE id = $1 AND doc_status = 'draft'`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// --- NCR / CAPA ---

func (r *ERPMfgQCRepo) ListQCNCRs(filter model.ERPQCNCRFilter) ([]model.ERPQCNCR, error) {
	conds := []string{"1=1"}
	args := []any{}
	if q := strings.TrimSpace(filter.Search); q != "" {
		args = append(args, "%"+q+"%")
		conds = append(conds, fmt.Sprintf("(n.ncr_no ILIKE $%d OR n.item_sku ILIKE $%d OR n.item_name ILIKE $%d OR n.defect_category ILIKE $%d)", len(args), len(args), len(args), len(args)))
	}
	if s := strings.TrimSpace(filter.Status); s != "" {
		args = append(args, s)
		conds = append(conds, fmt.Sprintf("n.status = $%d", len(args)))
	}
	if s := strings.TrimSpace(filter.Severity); s != "" {
		args = append(args, s)
		conds = append(conds, fmt.Sprintf("n.severity = $%d", len(args)))
	}
	if s := strings.TrimSpace(filter.Disposition); s != "" {
		args = append(args, s)
		conds = append(conds, fmt.Sprintf("n.disposition = $%d", len(args)))
	}
	if filter.SupplierID > 0 {
		args = append(args, filter.SupplierID)
		conds = append(conds, fmt.Sprintf("n.supplier_id = $%d", len(args)))
	}

	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT n.id, n.ncr_no, n.qc_inspection_id, COALESCE(qi.qc_no, ''),
		       n.source_type, n.source_id, n.source_no, n.item_id, n.item_sku, n.item_name,
		       n.supplier_id, n.supplier_name, n.customer_id, n.severity,
		       n.defect_category, n.defect_description, n.defect_qty, n.disposition,
		       n.root_cause, n.corrective_action, n.preventive_action,
		       n.owner_id, COALESCE(u.username, ''), n.due_date,
		       COALESCE(n.photo_attachment_ids, '[]'::jsonb), n.status,
		       n.closed_by, n.closed_at, n.created_by, n.created_at, n.updated_at
		FROM erp_qc_non_conformances n
		LEFT JOIN erp_qc_inspections qi ON qi.id = n.qc_inspection_id
		LEFT JOIN users u ON u.id = n.owner_id
		WHERE %s
		ORDER BY n.id DESC
	`, strings.Join(conds, " AND ")), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ERPQCNCR, 0)
	for rows.Next() {
		ncr, err := scanQCNCR(rows)
		if err != nil {
			return nil, err
		}
		list = append(list, *ncr)
	}
	return list, rows.Err()
}

func scanQCNCR(sc mfgRowScanner) (*model.ERPQCNCR, error) {
	var n model.ERPQCNCR
	var qcID, srcID, supID, custID, ownerID, closedBy, createdBy sql.NullInt64
	var dueDate, closedAt sql.NullTime
	var photosRaw []byte
	if err := sc.Scan(
		&n.ID, &n.NCRNo, &qcID, &n.QCNo,
		&n.SourceType, &srcID, &n.SourceNo, &n.ItemID, &n.ItemSKU, &n.ItemName,
		&supID, &n.SupplierName, &custID, &n.Severity,
		&n.DefectCategory, &n.DefectDescription, &n.DefectQty, &n.Disposition,
		&n.RootCause, &n.CorrectiveAction, &n.PreventiveAction,
		&ownerID, &n.OwnerName, &dueDate, &photosRaw, &n.Status,
		&closedBy, &closedAt, &createdBy, &n.CreatedAt, &n.UpdatedAt,
	); err != nil {
		return nil, err
	}
	n.QCInspectionID = mfgNullInt64Ptr(qcID)
	n.SourceID = mfgNullInt64Ptr(srcID)
	n.SupplierID = mfgNullInt64Ptr(supID)
	n.CustomerID = mfgNullInt64Ptr(custID)
	n.OwnerID = mfgNullInt64Ptr(ownerID)
	n.DueDate = mfgNullDateStrPtr(dueDate)
	n.ClosedBy = mfgNullInt64Ptr(closedBy)
	n.ClosedAt = mfgNullTimePtr(closedAt)
	n.CreatedBy = mfgNullInt64Ptr(createdBy)
	n.PhotoAttachmentIDs = []int64{}
	if len(photosRaw) > 0 {
		_ = json.Unmarshal(photosRaw, &n.PhotoAttachmentIDs)
	}
	n.PhotoURLs = mfgPhotoAttachmentURLs(n.PhotoAttachmentIDs)
	return &n, nil
}

func (r *ERPMfgQCRepo) GetQCNCR(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPQCNCR, error) {
	exec := r.executor(tx)
	row := exec.QueryRowContext(ctx, `
		SELECT n.id, n.ncr_no, n.qc_inspection_id, COALESCE(qi.qc_no, ''),
		       n.source_type, n.source_id, n.source_no, n.item_id, n.item_sku, n.item_name,
		       n.supplier_id, n.supplier_name, n.customer_id, n.severity,
		       n.defect_category, n.defect_description, n.defect_qty, n.disposition,
		       n.root_cause, n.corrective_action, n.preventive_action,
		       n.owner_id, COALESCE(u.username, ''), n.due_date,
		       COALESCE(n.photo_attachment_ids, '[]'::jsonb), n.status,
		       n.closed_by, n.closed_at, n.created_by, n.created_at, n.updated_at
		FROM erp_qc_non_conformances n
		LEFT JOIN erp_qc_inspections qi ON qi.id = n.qc_inspection_id
		LEFT JOIN users u ON u.id = n.owner_id
		WHERE n.id = $1
	`, id)
	return scanQCNCR(row)
}

func (r *ERPMfgQCRepo) CreateQCNCRTx(ctx context.Context, tx *sql.Tx, n *model.ERPQCNCR) (*model.ERPQCNCR, error) {
	photosBytes, _ := json.Marshal(n.PhotoAttachmentIDs)
	if len(photosBytes) == 0 {
		photosBytes = []byte("[]")
	}
	err := tx.QueryRowContext(ctx, `
		INSERT INTO erp_qc_non_conformances (
			ncr_no, qc_inspection_id, source_type, source_id, source_no,
			item_id, item_sku, item_name, supplier_id, supplier_name, customer_id,
			severity, defect_category, defect_description, defect_qty, disposition,
			root_cause, corrective_action, preventive_action, owner_id, due_date,
			photo_attachment_ids, status, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
		RETURNING id, created_at, updated_at
	`, n.NCRNo, n.QCInspectionID, n.SourceType, n.SourceID, n.SourceNo,
		n.ItemID, n.ItemSKU, n.ItemName, n.SupplierID, n.SupplierName, n.CustomerID,
		n.Severity, n.DefectCategory, n.DefectDescription, n.DefectQty, n.Disposition,
		n.RootCause, n.CorrectiveAction, n.PreventiveAction, n.OwnerID, n.DueDate,
		photosBytes, n.Status, n.CreatedBy,
	).Scan(&n.ID, &n.CreatedAt, &n.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return r.GetQCNCR(ctx, tx, n.ID)
}

func (r *ERPMfgQCRepo) UpdateQCNCRTx(ctx context.Context, tx *sql.Tx, n *model.ERPQCNCR) (*model.ERPQCNCR, error) {
	photosBytes, _ := json.Marshal(n.PhotoAttachmentIDs)
	if len(photosBytes) == 0 {
		photosBytes = []byte("[]")
	}
	res, err := tx.ExecContext(ctx, `
		UPDATE erp_qc_non_conformances
		SET severity=$1, defect_category=$2, defect_description=$3, defect_qty=$4,
		    disposition=$5, root_cause=$6, corrective_action=$7, preventive_action=$8,
		    owner_id=$9, due_date=$10, photo_attachment_ids=$11, status=$12, updated_at=NOW()
		WHERE id=$13
	`, n.Severity, n.DefectCategory, n.DefectDescription, n.DefectQty,
		n.Disposition, n.RootCause, n.CorrectiveAction, n.PreventiveAction,
		n.OwnerID, n.DueDate, photosBytes, n.Status, n.ID)
	if err != nil {
		return nil, err
	}
	if cnt, _ := res.RowsAffected(); cnt == 0 {
		return nil, sql.ErrNoRows
	}
	return r.GetQCNCR(ctx, tx, n.ID)
}

func (r *ERPMfgQCRepo) CloseQCNCRTx(ctx context.Context, tx *sql.Tx, id int64, disposition, rootCause, corrective, preventive string, closedBy int64) (*model.ERPQCNCR, error) {
	res, err := tx.ExecContext(ctx, `
		UPDATE erp_qc_non_conformances
		SET disposition=$1, root_cause=$2, corrective_action=$3, preventive_action=$4,
		    status='closed', closed_by=$5, closed_at=NOW(), updated_at=NOW()
		WHERE id=$6
	`, disposition, rootCause, corrective, preventive, closedBy, id)
	if err != nil {
		return nil, err
	}
	if cnt, _ := res.RowsAffected(); cnt == 0 {
		return nil, sql.ErrNoRows
	}
	return r.GetQCNCR(ctx, tx, id)
}

func (r *ERPMfgQCRepo) DeleteQCNCR(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_qc_non_conformances WHERE id = $1 AND status IN ('open','cancelled')`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// --- QC Dashboard Aggregation ---

func (r *ERPMfgQCRepo) GetQCDashboardData(ctx context.Context) (submitted []model.ERPQCInspection, openNCRs int, closedNCRs int, onTimeClosed int, topSuppliers []model.QCSupplierDefectStat, defectCats []model.QCDefectCategoryStat, recent []model.ERPQCInspection, err error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT i.id, i.qc_no, i.inspection_type, i.source_type, i.source_id, i.source_no,
		       i.item_id, i.item_sku, i.item_name, i.supplier_id, i.supplier_name,
		       i.customer_id, i.customer_name, i.batch_no, i.inspected_qty, i.sample_size,
		       i.passed_qty, i.failed_qty, i.template_id, COALESCE(t.name, ''),
		       i.inspector_id, COALESCE(u.username, ''), i.inspected_at,
		       i.doc_status, i.result, i.manual_override, i.remarks,
		       COALESCE(i.photo_attachment_ids, '[]'::jsonb), COALESCE(i.custom_fields, '{}'::jsonb),
		       i.created_by, i.submitted_at, i.created_at, i.updated_at
		FROM erp_qc_inspections i
		LEFT JOIN erp_qc_templates t ON t.id = i.template_id
		LEFT JOIN users u ON u.id = i.inspector_id
		WHERE i.doc_status = 'submitted'
		ORDER BY i.id DESC
	`)
	if err != nil {
		return
	}
	defer rows.Close()
	submitted = make([]model.ERPQCInspection, 0)
	recent = make([]model.ERPQCInspection, 0, 8)
	for rows.Next() {
		var ins *model.ERPQCInspection
		ins, err = scanQCInspection(rows)
		if err != nil {
			return
		}
		submitted = append(submitted, *ins)
		if len(recent) < 8 {
			recent = append(recent, *ins)
		}
	}
	if err = rows.Err(); err != nil {
		return
	}

	_ = r.db.QueryRowContext(ctx, `
		SELECT
			COALESCE(COUNT(*) FILTER (WHERE status IN ('open','in_progress','verified')), 0),
			COALESCE(COUNT(*) FILTER (WHERE status = 'closed'), 0),
			COALESCE(COUNT(*) FILTER (WHERE status = 'closed' AND (due_date IS NULL OR closed_at::DATE <= due_date)), 0)
		FROM erp_qc_non_conformances
	`).Scan(&openNCRs, &closedNCRs, &onTimeClosed)

	// Top defect suppliers
	topSuppliers = make([]model.QCSupplierDefectStat, 0)
	supRows, supErr := r.db.QueryContext(ctx, `
		WITH insp_stats AS (
			SELECT supplier_id, MAX(supplier_name) AS supplier_name,
			       COUNT(*) AS total_insp,
			       COUNT(*) FILTER (WHERE result = 'rejected') AS rej_insp
			FROM erp_qc_inspections
			WHERE doc_status = 'submitted' AND supplier_id IS NOT NULL
			GROUP BY supplier_id
		),
		ncr_stats AS (
			SELECT supplier_id, MAX(supplier_name) AS supplier_name,
			       COUNT(*) AS ncr_cnt,
			       COALESCE(SUM(defect_qty), 0) AS defect_qty
			FROM erp_qc_non_conformances
			WHERE supplier_id IS NOT NULL AND status <> 'cancelled'
			GROUP BY supplier_id
		)
		SELECT COALESCE(i.supplier_id, n.supplier_id) AS sid,
		       COALESCE(NULLIF(i.supplier_name, ''), NULLIF(n.supplier_name, ''), COALESCE(ts.name, '')) AS sname,
		       COALESCE(i.total_insp, 0),
		       COALESCE(i.rej_insp, 0),
		       COALESCE(n.ncr_cnt, 0),
		       COALESCE(n.defect_qty, 0)
		FROM insp_stats i
		FULL OUTER JOIN ncr_stats n ON n.supplier_id = i.supplier_id
		LEFT JOIN trade_suppliers ts ON ts.id = COALESCE(i.supplier_id, n.supplier_id)
		ORDER BY COALESCE(i.rej_insp, 0) + COALESCE(n.ncr_cnt, 0) DESC, COALESCE(n.defect_qty, 0) DESC
		LIMIT 6
	`)
	if supErr == nil {
		defer supRows.Close()
		for supRows.Next() {
			var st model.QCSupplierDefectStat
			if scanErr := supRows.Scan(&st.SupplierID, &st.SupplierName, &st.TotalInspections, &st.RejectedCount, &st.NCRCount, &st.TotalDefectQty); scanErr == nil {
				if st.TotalInspections > 0 {
					st.PassRatePct = mfgRepoRound2(float64(st.TotalInspections-st.RejectedCount) / float64(st.TotalInspections) * 100)
				}
				topSuppliers = append(topSuppliers, st)
			}
		}
	}

	// Defect categories
	defectCats = make([]model.QCDefectCategoryStat, 0)
	catRows, catErr := r.db.QueryContext(ctx, `
		SELECT COALESCE(NULLIF(defect_category, ''), '未分类') AS cat,
		       COUNT(*), COALESCE(SUM(defect_qty), 0)
		FROM erp_qc_non_conformances
		WHERE status <> 'cancelled'
		GROUP BY cat
		ORDER BY COUNT(*) DESC, SUM(defect_qty) DESC
		LIMIT 8
	`)
	if catErr == nil {
		defer catRows.Close()
		for catRows.Next() {
			var c model.QCDefectCategoryStat
			if scanErr := catRows.Scan(&c.Category, &c.Count, &c.TotalQty); scanErr == nil {
				defectCats = append(defectCats, c)
			}
		}
	}
	return
}

// ============================================================================
// 11. Awesomebar Search & Workspace KPI Repo Queries
// ============================================================================

func (r *ERPMfgQCRepo) SearchManufacturing(ctx context.Context, q string, limit int) (boms []model.ERPBOM, wos []model.ERPWorkOrder, scos []model.ERPSubcontractOrder, err error) {
	like := "%" + strings.TrimSpace(q) + "%"
	if limit <= 0 {
		limit = 5
	}

	bRows, err := r.db.QueryContext(ctx, `
		SELECT id, bom_no, item_id, item_sku, item_name, output_qty, uom, version,
		       is_active, is_default, with_operations, routing_id, rm_cost_source,
		       process_loss_pct, scrap_recovery_value, raw_material_cost, operating_cost,
		       total_cost, unit_cost, source_warehouse_id, fg_warehouse_id, qc_template_id,
		       status, notes, COALESCE(custom_fields, '{}'::jsonb), created_by, submitted_at, created_at, updated_at
		FROM erp_boms
		WHERE bom_no ILIKE $1 OR item_sku ILIKE $1 OR item_name ILIKE $1
		ORDER BY id DESC LIMIT $2
	`, like, limit)
	if err == nil {
		defer bRows.Close()
		for bRows.Next() {
			if b, sErr := scanBOM(bRows); sErr == nil {
				boms = append(boms, *b)
			}
		}
	}

	wRows, err := r.db.QueryContext(ctx, `
		SELECT w.id, w.wo_no, w.bom_id, COALESCE(b.bom_no, ''), w.item_id, w.item_sku, w.item_name,
		       w.planned_qty, w.transferred_qty, w.produced_qty, w.scrap_qty, w.uom,
		       w.trade_order_id, w.trade_order_no, w.production_plan_id, w.project_id,
		       w.source_warehouse_id, w.wip_warehouse_id, w.fg_warehouse_id, w.skip_wip_transfer,
		       w.qc_template_id, w.planned_start, w.planned_end, w.actual_start, w.actual_end,
		       w.planned_cost, w.actual_material_cost, w.actual_operating_cost,
		       w.status, w.owner_id, COALESCE(u.username, ''), w.notes,
		       COALESCE(w.custom_fields, '{}'::jsonb), w.created_by, w.created_at, w.updated_at
		FROM erp_work_orders w
		LEFT JOIN erp_boms b ON b.id = w.bom_id
		LEFT JOIN users u ON u.id = w.owner_id
		WHERE w.wo_no ILIKE $1 OR w.item_sku ILIKE $1 OR w.item_name ILIKE $1 OR w.trade_order_no ILIKE $1
		ORDER BY w.id DESC LIMIT $2
	`, like, limit)
	if err == nil {
		defer wRows.Close()
		for wRows.Next() {
			if w, sErr := scanWorkOrder(wRows); sErr == nil {
				wos = append(wos, *w)
			}
		}
	}

	sRows, err := r.db.QueryContext(ctx, `
		SELECT id, sco_no, supplier_id, supplier_name, purchase_order_id, trade_order_id,
		       source_warehouse_id, supplier_warehouse_id, target_warehouse_id,
		       order_date, required_date, total_service_cost, total_rm_cost, additional_cost,
		       total_cost, status, notes, created_by, created_at, updated_at
		FROM erp_subcontract_orders
		WHERE sco_no ILIKE $1 OR supplier_name ILIKE $1
		ORDER BY id DESC LIMIT $2
	`, like, limit)
	if err == nil {
		defer sRows.Close()
		for sRows.Next() {
			if sc, sErr := scanSubcontractOrder(sRows); sErr == nil {
				scos = append(scos, *sc)
			}
		}
	}
	return boms, wos, scos, nil
}

func (r *ERPMfgQCRepo) SearchQuality(ctx context.Context, q string, limit int) (inspections []model.ERPQCInspection, ncrs []model.ERPQCNCR, err error) {
	like := "%" + strings.TrimSpace(q) + "%"
	if limit <= 0 {
		limit = 5
	}

	iRows, err := r.db.QueryContext(ctx, `
		SELECT i.id, i.qc_no, i.inspection_type, i.source_type, i.source_id, i.source_no,
		       i.item_id, i.item_sku, i.item_name, i.supplier_id, i.supplier_name,
		       i.customer_id, i.customer_name, i.batch_no, i.inspected_qty, i.sample_size,
		       i.passed_qty, i.failed_qty, i.template_id, COALESCE(t.name, ''),
		       i.inspector_id, COALESCE(u.username, ''), i.inspected_at,
		       i.doc_status, i.result, i.manual_override, i.remarks,
		       COALESCE(i.photo_attachment_ids, '[]'::jsonb), COALESCE(i.custom_fields, '{}'::jsonb),
		       i.created_by, i.submitted_at, i.created_at, i.updated_at
		FROM erp_qc_inspections i
		LEFT JOIN erp_qc_templates t ON t.id = i.template_id
		LEFT JOIN users u ON u.id = i.inspector_id
		WHERE i.qc_no ILIKE $1 OR i.item_sku ILIKE $1 OR i.item_name ILIKE $1 OR i.source_no ILIKE $1
		ORDER BY i.id DESC LIMIT $2
	`, like, limit)
	if err == nil {
		defer iRows.Close()
		for iRows.Next() {
			if ins, sErr := scanQCInspection(iRows); sErr == nil {
				inspections = append(inspections, *ins)
			}
		}
	}

	nRows, err := r.db.QueryContext(ctx, `
		SELECT n.id, n.ncr_no, n.qc_inspection_id, COALESCE(qi.qc_no, ''),
		       n.source_type, n.source_id, n.source_no, n.item_id, n.item_sku, n.item_name,
		       n.supplier_id, n.supplier_name, n.customer_id, n.severity,
		       n.defect_category, n.defect_description, n.defect_qty, n.disposition,
		       n.root_cause, n.corrective_action, n.preventive_action,
		       n.owner_id, COALESCE(u.username, ''), n.due_date,
		       COALESCE(n.photo_attachment_ids, '[]'::jsonb), n.status,
		       n.closed_by, n.closed_at, n.created_by, n.created_at, n.updated_at
		FROM erp_qc_non_conformances n
		LEFT JOIN erp_qc_inspections qi ON qi.id = n.qc_inspection_id
		LEFT JOIN users u ON u.id = n.owner_id
		WHERE n.ncr_no ILIKE $1 OR n.item_sku ILIKE $1 OR n.item_name ILIKE $1 OR n.defect_category ILIKE $1
		ORDER BY n.id DESC LIMIT $2
	`, like, limit)
	if err == nil {
		defer nRows.Close()
		for nRows.Next() {
			if ncr, sErr := scanQCNCR(nRows); sErr == nil {
				ncrs = append(ncrs, *ncr)
			}
		}
	}
	return inspections, ncrs, nil
}
