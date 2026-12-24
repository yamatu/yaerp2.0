package repo

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/lib/pq"

	"yaerp/internal/model"
)

type ERPOpsRepo struct {
	db *sql.DB
}

func NewERPOpsRepo(db *sql.DB) *ERPOpsRepo {
	return &ERPOpsRepo{db: db}
}

func (r *ERPOpsRepo) DB() *sql.DB {
	return r.db
}

func (r *ERPOpsRepo) exec(tx *sql.Tx) sqlExecutor {
	if tx != nil {
		return tx
	}
	return r.db
}

// ============================================================================
// Shared Repo Helpers
// ============================================================================

func opsNullDateStr(v string) any {
	s := strings.TrimSpace(v)
	if s == "" {
		return nil
	}
	return s
}

func opsFormatNullDate(nt sql.NullTime) string {
	if !nt.Valid {
		return ""
	}
	return nt.Time.Format("2006-01-02")
}

func opsNullInt64Ptr(n sql.NullInt64) *int64 {
	if !n.Valid {
		return nil
	}
	v := n.Int64
	return &v
}

func opsNullFloat64Ptr(n sql.NullFloat64) *float64 {
	if !n.Valid {
		return nil
	}
	v := n.Float64
	return &v
}

func opsNullTimePtr(n sql.NullTime) *time.Time {
	if !n.Valid {
		return nil
	}
	v := n.Time
	return &v
}

func opsMarshalJSON(v any, fallback string) []byte {
	if v == nil {
		return []byte(fallback)
	}
	b, err := json.Marshal(v)
	if err != nil || string(b) == "null" {
		return []byte(fallback)
	}
	return b
}

func opsTableExists(ctx context.Context, db *sql.DB, tableName string) bool {
	var reg sql.NullString
	if err := db.QueryRowContext(ctx, `SELECT to_regclass($1)`, "public."+tableName).Scan(&reg); err != nil {
		return false
	}
	return reg.Valid && reg.String != ""
}

// ============================================================================
// 1. Projects Management
// ============================================================================

func scanProject(scanner interface{ Scan(...any) error }) (*model.ERPProject, error) {
	var p model.ERPProject
	var customerID, tradeOrderID, managerID, deptID, ccID, createdBy sql.NullInt64
	var startDate, endDate, actualStart, actualEnd sql.NullTime
	var memberRaw, customRaw []byte

	if err := scanner.Scan(
		&p.ID, &p.ProjectNo, &p.Name, &p.ProjectType, &p.Status, &p.Priority,
		&customerID, &p.CustomerName, &tradeOrderID, &p.TradeOrderNo,
		&managerID, &p.ManagerName, &deptID, &p.DepartmentName, &ccID,
		&startDate, &endDate, &actualStart, &actualEnd,
		&p.ProgressMethod, &p.ProgressPct, &p.ContractAmount, &p.EstimatedCost, &p.BilledAmount,
		&p.Currency, &memberRaw, &customRaw, &p.Notes,
		&p.TaskCount, &p.CompletedTasks, &p.TotalHours,
		&createdBy, &p.CreatedAt, &p.UpdatedAt,
	); err != nil {
		return nil, err
	}
	p.CustomerID = opsNullInt64Ptr(customerID)
	p.TradeOrderID = opsNullInt64Ptr(tradeOrderID)
	p.ManagerID = opsNullInt64Ptr(managerID)
	p.DepartmentID = opsNullInt64Ptr(deptID)
	p.CostCenterID = opsNullInt64Ptr(ccID)
	p.CreatedBy = opsNullInt64Ptr(createdBy)
	p.StartDate = opsFormatNullDate(startDate)
	p.EndDate = opsFormatNullDate(endDate)
	p.ActualStartDate = opsFormatNullDate(actualStart)
	p.ActualEndDate = opsFormatNullDate(actualEnd)
	p.MemberIDs = []int64{}
	if len(memberRaw) > 0 {
		_ = json.Unmarshal(memberRaw, &p.MemberIDs)
	}
	p.CustomFields = map[string]any{}
	if len(customRaw) > 0 {
		_ = json.Unmarshal(customRaw, &p.CustomFields)
	}
	return &p, nil
}

const projectSelectColumns = `
	p.id, p.project_no, p.name, p.project_type, p.status, p.priority,
	p.customer_id, COALESCE(c.name, ''), p.trade_order_id, COALESCE(o.order_no, ''),
	p.manager_id, COALESCE(u.username, ''), p.department_id, COALESCE(d.name, ''), p.cost_center_id,
	p.start_date, p.end_date, p.actual_start_date, p.actual_end_date,
	p.progress_method, p.progress_pct, p.contract_amount, p.estimated_cost, p.billed_amount,
	p.currency, COALESCE(p.member_ids, '[]'::jsonb), COALESCE(p.custom_fields, '{}'::jsonb), p.notes,
	COALESCE((SELECT COUNT(*) FROM erp_project_tasks t WHERE t.project_id = p.id AND t.status <> 'cancelled'), 0),
	COALESCE((SELECT COUNT(*) FROM erp_project_tasks t WHERE t.project_id = p.id AND t.status = 'done'), 0),
	COALESCE((SELECT SUM(ts.hours) FROM erp_timesheets ts WHERE ts.project_id = p.id AND ts.status <> 'cancelled'), 0),
	p.created_by, p.created_at, p.updated_at
`

const projectFromJoins = `
	FROM erp_projects p
	LEFT JOIN trade_customers c ON c.id = p.customer_id
	LEFT JOIN trade_orders o ON o.id = p.trade_order_id
	LEFT JOIN users u ON u.id = p.manager_id
	LEFT JOIN departments d ON d.id = p.department_id
`

func (r *ERPOpsRepo) ListProjects(f model.ERPProjectFilter) ([]model.ERPProject, int64, error) {
	where := []string{"1=1"}
	args := []any{}
	idx := 1

	if q := strings.TrimSpace(f.Search); q != "" {
		where = append(where, fmt.Sprintf("(p.project_no ILIKE $%d OR p.name ILIKE $%d OR COALESCE(c.name,'') ILIKE $%d)", idx, idx, idx))
		args = append(args, "%"+q+"%")
		idx++
	}
	if f.Status != "" {
		where = append(where, fmt.Sprintf("p.status = $%d", idx))
		args = append(args, f.Status)
		idx++
	}
	if f.Priority != "" {
		where = append(where, fmt.Sprintf("p.priority = $%d", idx))
		args = append(args, f.Priority)
		idx++
	}
	if f.ManagerID > 0 {
		where = append(where, fmt.Sprintf("p.manager_id = $%d", idx))
		args = append(args, f.ManagerID)
		idx++
	}
	if f.CustomerID > 0 {
		where = append(where, fmt.Sprintf("p.customer_id = $%d", idx))
		args = append(args, f.CustomerID)
		idx++
	}
	whereSQL := strings.Join(where, " AND ")

	var total int64
	if err := r.db.QueryRow(`SELECT COUNT(*) `+projectFromJoins+` WHERE `+whereSQL, args...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count erp projects: %w", err)
	}

	page, size := f.Page, f.Size
	if page <= 0 {
		page = 1
	}
	if size <= 0 || size > 200 {
		size = 50
	}
	offset := (page - 1) * size
	args = append(args, size, offset)

	rows, err := r.db.Query(
		`SELECT `+projectSelectColumns+projectFromJoins+` WHERE `+whereSQL+
			fmt.Sprintf(` ORDER BY p.updated_at DESC, p.id DESC LIMIT $%d OFFSET $%d`, idx, idx+1),
		args...,
	)
	if err != nil {
		return nil, 0, fmt.Errorf("list erp projects: %w", err)
	}
	defer rows.Close()

	list := make([]model.ERPProject, 0)
	for rows.Next() {
		item, err := scanProject(rows)
		if err != nil {
			return nil, 0, err
		}
		list = append(list, *item)
	}
	return list, total, rows.Err()
}

func (r *ERPOpsRepo) GetProject(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPProject, error) {
	row := r.exec(tx).QueryRowContext(ctx, `SELECT `+projectSelectColumns+projectFromJoins+` WHERE p.id = $1`, id)
	return scanProject(row)
}

func (r *ERPOpsRepo) CreateProjectTx(ctx context.Context, tx *sql.Tx, p *model.ERPProject) (int64, error) {
	var id int64
	err := r.exec(tx).QueryRowContext(ctx, `
		INSERT INTO erp_projects (
			project_no, name, project_type, status, priority,
			customer_id, trade_order_id, manager_id, department_id, cost_center_id,
			start_date, end_date, actual_start_date, actual_end_date,
			progress_method, progress_pct, contract_amount, estimated_cost, billed_amount,
			currency, member_ids, custom_fields, notes, created_by
		) VALUES (
			$1,$2,$3,$4,$5,
			$6,$7,$8,$9,$10,
			$11,$12,$13,$14,
			$15,$16,$17,$18,$19,
			$20,$21,$22,$23,$24
		) RETURNING id
	`,
		p.ProjectNo, p.Name, p.ProjectType, p.Status, p.Priority,
		p.CustomerID, p.TradeOrderID, p.ManagerID, p.DepartmentID, p.CostCenterID,
		opsNullDateStr(p.StartDate), opsNullDateStr(p.EndDate), opsNullDateStr(p.ActualStartDate), opsNullDateStr(p.ActualEndDate),
		p.ProgressMethod, p.ProgressPct, p.ContractAmount, p.EstimatedCost, p.BilledAmount,
		p.Currency, opsMarshalJSON(p.MemberIDs, "[]"), opsMarshalJSON(p.CustomFields, "{}"), p.Notes, p.CreatedBy,
	).Scan(&id)
	return id, err
}

func (r *ERPOpsRepo) UpdateProjectTx(ctx context.Context, tx *sql.Tx, id int64, p *model.ERPProject) error {
	res, err := r.exec(tx).ExecContext(ctx, `
		UPDATE erp_projects SET
			name = $1, project_type = $2, status = $3, priority = $4,
			customer_id = $5, trade_order_id = $6, manager_id = $7, department_id = $8, cost_center_id = $9,
			start_date = $10, end_date = $11, actual_start_date = $12, actual_end_date = $13,
			progress_method = $14, progress_pct = $15, contract_amount = $16, estimated_cost = $17,
			currency = $18, member_ids = $19, custom_fields = $20, notes = $21, updated_at = NOW()
		WHERE id = $22
	`,
		p.Name, p.ProjectType, p.Status, p.Priority,
		p.CustomerID, p.TradeOrderID, p.ManagerID, p.DepartmentID, p.CostCenterID,
		opsNullDateStr(p.StartDate), opsNullDateStr(p.EndDate), opsNullDateStr(p.ActualStartDate), opsNullDateStr(p.ActualEndDate),
		p.ProgressMethod, p.ProgressPct, p.ContractAmount, p.EstimatedCost,
		p.Currency, opsMarshalJSON(p.MemberIDs, "[]"), opsMarshalJSON(p.CustomFields, "{}"), p.Notes, id,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPOpsRepo) DeleteProject(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_projects WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPOpsRepo) UpdateProjectProgressTx(ctx context.Context, tx *sql.Tx, projectID int64, pct float64) error {
	_, err := r.exec(tx).ExecContext(ctx,
		`UPDATE erp_projects SET progress_pct = $1, updated_at = NOW() WHERE id = $2`, pct, projectID)
	return err
}

func (r *ERPOpsRepo) AddProjectBilledAmountTx(ctx context.Context, tx *sql.Tx, projectID int64, delta float64) error {
	_, err := r.exec(tx).ExecContext(ctx,
		`UPDATE erp_projects SET billed_amount = billed_amount + $1, updated_at = NOW() WHERE id = $2`, delta, projectID)
	return err
}

// ============================================================================
// Project WBS Tasks & Recursive CTE Dependency Cycle Check
// ============================================================================

func scanProjectTask(scanner interface{ Scan(...any) error }) (*model.ERPProjectTask, error) {
	var t model.ERPProjectTask
	var parentID, assigneeID, createdBy sql.NullInt64
	var startDate, dueDate, completedAt sql.NullTime
	var depRaw []byte

	if err := scanner.Scan(
		&t.ID, &t.ProjectID, &t.ProjectNo, &t.ProjectName, &parentID, &t.Title, &t.TaskType,
		&t.Status, &t.Priority, &assigneeID, &t.AssigneeName,
		&t.IsGroup, &t.IsMilestone, &t.Weight, &t.ProgressPct,
		&startDate, &dueDate, &completedAt, &t.EstimatedHours, &t.ActualHours,
		&depRaw, &t.SortOrder, &t.Description, &createdBy, &t.CreatedAt, &t.UpdatedAt,
	); err != nil {
		return nil, err
	}
	t.ParentID = opsNullInt64Ptr(parentID)
	t.AssigneeID = opsNullInt64Ptr(assigneeID)
	t.CreatedBy = opsNullInt64Ptr(createdBy)
	t.StartDate = opsFormatNullDate(startDate)
	t.DueDate = opsFormatNullDate(dueDate)
	t.CompletedAt = opsNullTimePtr(completedAt)
	t.DependsOnIDs = []int64{}
	if len(depRaw) > 0 {
		_ = json.Unmarshal(depRaw, &t.DependsOnIDs)
	}
	return &t, nil
}

const projectTaskSelectSQL = `
	SELECT t.id, t.project_id, COALESCE(p.project_no,''), COALESCE(p.name,''), t.parent_id,
	       t.title, t.task_type, t.status, t.priority, t.assignee_id, COALESCE(u.username,''),
	       t.is_group, t.is_milestone, t.weight, t.progress_pct,
	       t.start_date, t.due_date, t.completed_at, t.estimated_hours, t.actual_hours,
	       COALESCE(t.depends_on_ids, '[]'::jsonb), t.sort_order, t.description,
	       t.created_by, t.created_at, t.updated_at
	FROM erp_project_tasks t
	LEFT JOIN erp_projects p ON p.id = t.project_id
	LEFT JOIN users u ON u.id = t.assignee_id
`

func (r *ERPOpsRepo) ListProjectTasks(ctx context.Context, tx *sql.Tx, projectID int64) ([]model.ERPProjectTask, error) {
	rows, err := r.exec(tx).QueryContext(ctx,
		projectTaskSelectSQL+` WHERE t.project_id = $1 ORDER BY t.sort_order ASC, t.id ASC`, projectID)
	if err != nil {
		return nil, fmt.Errorf("list project tasks: %w", err)
	}
	defer rows.Close()

	list := make([]model.ERPProjectTask, 0)
	for rows.Next() {
		item, err := scanProjectTask(rows)
		if err != nil {
			return nil, err
		}
		list = append(list, *item)
	}
	return list, rows.Err()
}

func (r *ERPOpsRepo) GetProjectTask(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPProjectTask, error) {
	row := r.exec(tx).QueryRowContext(ctx, projectTaskSelectSQL+` WHERE t.id = $1`, id)
	return scanProjectTask(row)
}

// CheckProjectTaskDependencyCycleTx uses a PostgreSQL Recursive CTE to detect
// any cycle introduced by setting taskID's dependencies to proposedDeps.
func (r *ERPOpsRepo) CheckProjectTaskDependencyCycleTx(ctx context.Context, tx *sql.Tx, projectID, taskID int64, proposedDeps []int64) (bool, error) {
	if len(proposedDeps) == 0 {
		return false, nil
	}
	// Self-dependency check
	for _, d := range proposedDeps {
		if d == taskID && taskID > 0 {
			return true, nil
		}
	}
	if taskID <= 0 {
		// Newly inserted task cannot already be depended upon by existing tasks.
		return false, nil
	}
	var hasCycle bool
	err := r.exec(tx).QueryRowContext(ctx, `
		WITH RECURSIVE dep_walk(node_id, path) AS (
			SELECT d_id, ARRAY[d_id]::BIGINT[]
			FROM UNNEST($1::BIGINT[]) AS d_id
			UNION ALL
			SELECT (elem.val)::BIGINT, w.path || (elem.val)::BIGINT
			FROM dep_walk w
			JOIN erp_project_tasks t ON t.id = w.node_id AND t.project_id = $2
			CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(t.depends_on_ids, '[]'::jsonb)) AS elem(val)
			WHERE elem.val ~ '^[0-9]+$'
			  AND NOT ((elem.val)::BIGINT = ANY(w.path))
		)
		SELECT EXISTS (SELECT 1 FROM dep_walk WHERE node_id = $3)
	`, pq.Array(proposedDeps), projectID, taskID).Scan(&hasCycle)
	if err != nil {
		return false, fmt.Errorf("check project task dependency cycle: %w", err)
	}
	return hasCycle, nil
}

func (r *ERPOpsRepo) VerifyTaskIDsBelongToProjectTx(ctx context.Context, tx *sql.Tx, projectID int64, ids []int64) (bool, error) {
	if len(ids) == 0 {
		return true, nil
	}
	var count int
	err := r.exec(tx).QueryRowContext(ctx,
		`SELECT COUNT(*) FROM erp_project_tasks WHERE project_id = $1 AND id = ANY($2)`,
		projectID, pq.Array(ids),
	).Scan(&count)
	if err != nil {
		return false, err
	}
	return count == len(ids), nil
}

func (r *ERPOpsRepo) CreateProjectTaskTx(ctx context.Context, tx *sql.Tx, t *model.ERPProjectTask) (int64, error) {
	var id int64
	err := r.exec(tx).QueryRowContext(ctx, `
		INSERT INTO erp_project_tasks (
			project_id, parent_id, title, task_type, status, priority, assignee_id,
			is_group, is_milestone, weight, progress_pct, start_date, due_date, completed_at,
			estimated_hours, actual_hours, depends_on_ids, sort_order, description, created_by
		) VALUES (
			$1,$2,$3,$4,$5,$6,$7,
			$8,$9,$10,$11,$12,$13,$14,
			$15,$16,$17,$18,$19,$20
		) RETURNING id
	`,
		t.ProjectID, t.ParentID, t.Title, t.TaskType, t.Status, t.Priority, t.AssigneeID,
		t.IsGroup, t.IsMilestone, t.Weight, t.ProgressPct, opsNullDateStr(t.StartDate), opsNullDateStr(t.DueDate), t.CompletedAt,
		t.EstimatedHours, t.ActualHours, opsMarshalJSON(t.DependsOnIDs, "[]"), t.SortOrder, t.Description, t.CreatedBy,
	).Scan(&id)
	return id, err
}

func (r *ERPOpsRepo) UpdateProjectTaskTx(ctx context.Context, tx *sql.Tx, id int64, t *model.ERPProjectTask) error {
	res, err := r.exec(tx).ExecContext(ctx, `
		UPDATE erp_project_tasks SET
			parent_id = $1, title = $2, task_type = $3, status = $4, priority = $5,
			assignee_id = $6, is_group = $7, is_milestone = $8, weight = $9, progress_pct = $10,
			start_date = $11, due_date = $12, completed_at = $13, estimated_hours = $14,
			depends_on_ids = $15, sort_order = $16, description = $17, updated_at = NOW()
		WHERE id = $18
	`,
		t.ParentID, t.Title, t.TaskType, t.Status, t.Priority,
		t.AssigneeID, t.IsGroup, t.IsMilestone, t.Weight, t.ProgressPct,
		opsNullDateStr(t.StartDate), opsNullDateStr(t.DueDate), t.CompletedAt, t.EstimatedHours,
		opsMarshalJSON(t.DependsOnIDs, "[]"), t.SortOrder, t.Description, id,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPOpsRepo) DeleteProjectTaskTx(ctx context.Context, tx *sql.Tx, id int64) (int64, error) {
	var projectID int64
	err := r.exec(tx).QueryRowContext(ctx, `DELETE FROM erp_project_tasks WHERE id = $1 RETURNING project_id`, id).Scan(&projectID)
	return projectID, err
}

func (r *ERPOpsRepo) RecalcProjectTaskActualHoursTx(ctx context.Context, tx *sql.Tx, taskID int64) error {
	_, err := r.exec(tx).ExecContext(ctx, `
		UPDATE erp_project_tasks SET
			actual_hours = COALESCE((
				SELECT SUM(hours) FROM erp_timesheets WHERE task_id = $1 AND status <> 'cancelled'
			), 0),
			updated_at = NOW()
		WHERE id = $1
	`, taskID)
	return err
}

// ============================================================================
// Activity Types & Timesheets
// ============================================================================

func (r *ERPOpsRepo) ListActivityTypes(enabledOnly bool) ([]model.ERPActivityType, error) {
	q := `SELECT id, code, name, default_costing_rate, default_billing_rate, description, enabled, created_at, updated_at
	      FROM erp_activity_types`
	if enabledOnly {
		q += ` WHERE enabled = TRUE`
	}
	q += ` ORDER BY id ASC`
	rows, err := r.db.Query(q)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := make([]model.ERPActivityType, 0)
	for rows.Next() {
		var a model.ERPActivityType
		if err := rows.Scan(&a.ID, &a.Code, &a.Name, &a.DefaultCostingRate, &a.DefaultBillingRate, &a.Description, &a.Enabled, &a.CreatedAt, &a.UpdatedAt); err != nil {
			return nil, err
		}
		list = append(list, a)
	}
	return list, rows.Err()
}

func (r *ERPOpsRepo) GetActivityType(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPActivityType, error) {
	var a model.ERPActivityType
	err := r.exec(tx).QueryRowContext(ctx,
		`SELECT id, code, name, default_costing_rate, default_billing_rate, description, enabled, created_at, updated_at
		 FROM erp_activity_types WHERE id = $1`, id,
	).Scan(&a.ID, &a.Code, &a.Name, &a.DefaultCostingRate, &a.DefaultBillingRate, &a.Description, &a.Enabled, &a.CreatedAt, &a.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return &a, nil
}

func (r *ERPOpsRepo) CreateActivityType(a *model.ERPActivityType) (*model.ERPActivityType, error) {
	err := r.db.QueryRow(`
		INSERT INTO erp_activity_types (code, name, default_costing_rate, default_billing_rate, description, enabled)
		VALUES ($1,$2,$3,$4,$5,$6)
		RETURNING id, created_at, updated_at
	`, a.Code, a.Name, a.DefaultCostingRate, a.DefaultBillingRate, a.Description, a.Enabled).Scan(&a.ID, &a.CreatedAt, &a.UpdatedAt)
	return a, err
}

func (r *ERPOpsRepo) UpdateActivityType(id int64, a *model.ERPActivityType) (*model.ERPActivityType, error) {
	err := r.db.QueryRow(`
		UPDATE erp_activity_types SET
			code = $1, name = $2, default_costing_rate = $3, default_billing_rate = $4,
			description = $5, enabled = $6, updated_at = NOW()
		WHERE id = $7
		RETURNING id, created_at, updated_at
	`, a.Code, a.Name, a.DefaultCostingRate, a.DefaultBillingRate, a.Description, a.Enabled, id).Scan(&a.ID, &a.CreatedAt, &a.UpdatedAt)
	return a, err
}

func (r *ERPOpsRepo) DeleteActivityType(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_activity_types WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func scanTimesheet(scanner interface{ Scan(...any) error }) (*model.ERPTimesheet, error) {
	var ts model.ERPTimesheet
	var taskID, actID, billedInvID, createdBy sql.NullInt64
	var workDate, billedAt, submittedAt sql.NullTime
	if err := scanner.Scan(
		&ts.ID, &ts.TimesheetNo, &ts.EmployeeUserID, &ts.EmployeeName,
		&ts.ProjectID, &ts.ProjectNo, &ts.ProjectName,
		&taskID, &ts.TaskTitle, &actID, &ts.ActivityTypeName,
		&workDate, &ts.Hours, &ts.IsBillable,
		&ts.CostingRate, &ts.CostingAmount, &ts.BillingRate, &ts.BillingAmount,
		&ts.Status, &billedInvID, &billedAt, &ts.Notes,
		&createdBy, &submittedAt, &ts.CreatedAt, &ts.UpdatedAt,
	); err != nil {
		return nil, err
	}
	ts.TaskID = opsNullInt64Ptr(taskID)
	ts.ActivityTypeID = opsNullInt64Ptr(actID)
	ts.BilledInvoiceID = opsNullInt64Ptr(billedInvID)
	ts.CreatedBy = opsNullInt64Ptr(createdBy)
	ts.WorkDate = opsFormatNullDate(workDate)
	ts.BilledAt = opsNullTimePtr(billedAt)
	ts.SubmittedAt = opsNullTimePtr(submittedAt)
	return &ts, nil
}

const timesheetSelectSQL = `
	SELECT ts.id, ts.timesheet_no, ts.employee_user_id, COALESCE(u.username,''),
	       ts.project_id, COALESCE(p.project_no,''), COALESCE(p.name,''),
	       ts.task_id, COALESCE(t.title,''), ts.activity_type_id, COALESCE(at.name,''),
	       ts.work_date, ts.hours, ts.is_billable,
	       ts.costing_rate, ts.costing_amount, ts.billing_rate, ts.billing_amount,
	       ts.status, ts.billed_invoice_id, ts.billed_at, ts.notes,
	       ts.created_by, ts.submitted_at, ts.created_at, ts.updated_at
	FROM erp_timesheets ts
	LEFT JOIN users u ON u.id = ts.employee_user_id
	LEFT JOIN erp_projects p ON p.id = ts.project_id
	LEFT JOIN erp_project_tasks t ON t.id = ts.task_id
	LEFT JOIN erp_activity_types at ON at.id = ts.activity_type_id
`

func (r *ERPOpsRepo) ListTimesheets(f model.ERPTimesheetFilter) ([]model.ERPTimesheet, int64, error) {
	where := []string{"1=1"}
	args := []any{}
	idx := 1

	if f.ProjectID > 0 {
		where = append(where, fmt.Sprintf("ts.project_id = $%d", idx))
		args = append(args, f.ProjectID)
		idx++
	}
	if f.TaskID > 0 {
		where = append(where, fmt.Sprintf("ts.task_id = $%d", idx))
		args = append(args, f.TaskID)
		idx++
	}
	if f.EmployeeUserID > 0 {
		where = append(where, fmt.Sprintf("ts.employee_user_id = $%d", idx))
		args = append(args, f.EmployeeUserID)
		idx++
	}
	if f.Status != "" {
		where = append(where, fmt.Sprintf("ts.status = $%d", idx))
		args = append(args, f.Status)
		idx++
	}
	if f.DateFrom != "" {
		where = append(where, fmt.Sprintf("ts.work_date >= $%d", idx))
		args = append(args, f.DateFrom)
		idx++
	}
	if f.DateTo != "" {
		where = append(where, fmt.Sprintf("ts.work_date <= $%d", idx))
		args = append(args, f.DateTo)
		idx++
	}
	whereSQL := strings.Join(where, " AND ")

	var total int64
	if err := r.db.QueryRow(`SELECT COUNT(*) FROM erp_timesheets ts WHERE `+whereSQL, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	page, size := f.Page, f.Size
	if page <= 0 {
		page = 1
	}
	if size <= 0 || size > 200 {
		size = 50
	}
	args = append(args, size, (page-1)*size)

	rows, err := r.db.Query(timesheetSelectSQL+` WHERE `+whereSQL+fmt.Sprintf(` ORDER BY ts.work_date DESC, ts.id DESC LIMIT $%d OFFSET $%d`, idx, idx+1), args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	list := make([]model.ERPTimesheet, 0)
	for rows.Next() {
		item, err := scanTimesheet(rows)
		if err != nil {
			return nil, 0, err
		}
		list = append(list, *item)
	}
	return list, total, rows.Err()
}

func (r *ERPOpsRepo) GetTimesheet(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPTimesheet, error) {
	row := r.exec(tx).QueryRowContext(ctx, timesheetSelectSQL+` WHERE ts.id = $1`, id)
	return scanTimesheet(row)
}

func (r *ERPOpsRepo) CreateTimesheetTx(ctx context.Context, tx *sql.Tx, ts *model.ERPTimesheet) (int64, error) {
	var id int64
	err := r.exec(tx).QueryRowContext(ctx, `
		INSERT INTO erp_timesheets (
			timesheet_no, employee_user_id, project_id, task_id, activity_type_id,
			work_date, hours, is_billable, costing_rate, costing_amount,
			billing_rate, billing_amount, status, notes, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
		RETURNING id
	`,
		ts.TimesheetNo, ts.EmployeeUserID, ts.ProjectID, ts.TaskID, ts.ActivityTypeID,
		ts.WorkDate, ts.Hours, ts.IsBillable, ts.CostingRate, ts.CostingAmount,
		ts.BillingRate, ts.BillingAmount, ts.Status, ts.Notes, ts.CreatedBy,
	).Scan(&id)
	return id, err
}

func (r *ERPOpsRepo) UpdateTimesheetTx(ctx context.Context, tx *sql.Tx, id int64, ts *model.ERPTimesheet) error {
	res, err := r.exec(tx).ExecContext(ctx, `
		UPDATE erp_timesheets SET
			employee_user_id = $1, project_id = $2, task_id = $3, activity_type_id = $4,
			work_date = $5, hours = $6, is_billable = $7, costing_rate = $8, costing_amount = $9,
			billing_rate = $10, billing_amount = $11, notes = $12, updated_at = NOW()
		WHERE id = $13
	`,
		ts.EmployeeUserID, ts.ProjectID, ts.TaskID, ts.ActivityTypeID,
		ts.WorkDate, ts.Hours, ts.IsBillable, ts.CostingRate, ts.CostingAmount,
		ts.BillingRate, ts.BillingAmount, ts.Notes, id,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPOpsRepo) SubmitTimesheetTx(ctx context.Context, tx *sql.Tx, id int64) error {
	res, err := r.exec(tx).ExecContext(ctx, `
		UPDATE erp_timesheets SET status = 'submitted', submitted_at = NOW(), updated_at = NOW()
		WHERE id = $1 AND status = 'draft'
	`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPOpsRepo) BillTimesheetTx(ctx context.Context, tx *sql.Tx, id int64, invoiceID *int64, billingAmt float64, notes string) error {
	res, err := r.exec(tx).ExecContext(ctx, `
		UPDATE erp_timesheets SET
			status = 'billed',
			billed_invoice_id = COALESCE($1, billed_invoice_id),
			billing_amount = $2,
			billed_at = NOW(),
			notes = CASE WHEN $3 <> '' THEN $3 ELSE notes END,
			updated_at = NOW()
		WHERE id = $4 AND status IN ('submitted','approved')
	`, invoiceID, billingAmt, notes, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPOpsRepo) DeleteTimesheetTx(ctx context.Context, tx *sql.Tx, id int64) (*int64, error) {
	var taskID sql.NullInt64
	err := r.exec(tx).QueryRowContext(ctx, `DELETE FROM erp_timesheets WHERE id = $1 RETURNING task_id`, id).Scan(&taskID)
	return opsNullInt64Ptr(taskID), err
}

// GetProjectProfitability computes real SQL profitability across timesheets and
// cross-module finance/WMS tables (AR invoices, AP bills, expense claims, stock ledger).
func (r *ERPOpsRepo) GetProjectProfitability(ctx context.Context, projectID int64) (*model.ERPProjectProfitability, error) {
	proj, err := r.GetProject(ctx, nil, projectID)
	if err != nil {
		return nil, err
	}

	out := &model.ERPProjectProfitability{
		ProjectID:         proj.ID,
		ProjectNo:         proj.ProjectNo,
		ProjectName:       proj.Name,
		Currency:          proj.Currency,
		ContractAmount:    proj.ContractAmount,
		EstimatedCost:     proj.EstimatedCost,
		ActivityBreakdown: []model.ERPProjectActivityBreakdown{},
	}

	// 1. Timesheets real SQL aggregation
	if err := r.db.QueryRowContext(ctx, `
		SELECT
			COALESCE(SUM(hours), 0),
			COALESCE(SUM(costing_amount), 0),
			COALESCE(SUM(CASE WHEN is_billable THEN billing_amount ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN status = 'billed' THEN billing_amount ELSE 0 END), 0)
		FROM erp_timesheets
		WHERE project_id = $1 AND status <> 'cancelled'
	`, projectID).Scan(
		&out.TotalLoggedHours,
		&out.TimesheetCostAmount,
		&out.TimesheetBillableAmt,
		&out.TimesheetBilledAmount,
	); err != nil {
		return nil, fmt.Errorf("aggregate project timesheets: %w", err)
	}

	// Activity breakdown
	rows, err := r.db.QueryContext(ctx, `
		SELECT COALESCE(ts.activity_type_id, 0), COALESCE(at.name, '未分类作业'),
		       COALESCE(SUM(ts.hours), 0), COALESCE(SUM(ts.costing_amount), 0),
		       COALESCE(SUM(CASE WHEN ts.is_billable THEN ts.billing_amount ELSE 0 END), 0)
		FROM erp_timesheets ts
		LEFT JOIN erp_activity_types at ON at.id = ts.activity_type_id
		WHERE ts.project_id = $1 AND ts.status <> 'cancelled'
		GROUP BY COALESCE(ts.activity_type_id, 0), COALESCE(at.name, '未分类作业')
		ORDER BY SUM(ts.hours) DESC
	`, projectID)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var b model.ERPProjectActivityBreakdown
			if sErr := rows.Scan(&b.ActivityTypeID, &b.ActivityTypeName, &b.Hours, &b.CostingAmount, &b.BillingAmount); sErr == nil {
				out.ActivityBreakdown = append(out.ActivityBreakdown, b)
			}
		}
	}

	// 2. AR Invoices linked to project (if 089 finance table exists)
	if opsTableExists(ctx, r.db, "erp_ar_invoices") {
		_ = r.db.QueryRowContext(ctx, `
			SELECT
				COALESCE(SUM(CASE WHEN invoice_type = 'credit_note' THEN -ABS(base_total_amount) ELSE base_total_amount END), 0),
				COALESCE(SUM(paid_amount * COALESCE(NULLIF(exchange_rate, 0), 1)), 0)
			FROM erp_ar_invoices
			WHERE project_id = $1 AND status NOT IN ('draft','cancelled')
		`, projectID).Scan(&out.ARInvoicedAmount, &out.ARPaidAmount)
	}

	// 3. AP Bills linked to project (if 089 finance table exists)
	if opsTableExists(ctx, r.db, "erp_ap_bills") {
		_ = r.db.QueryRowContext(ctx, `
			SELECT COALESCE(SUM(CASE WHEN bill_type = 'debit_note' THEN -ABS(base_total_amount) ELSE base_total_amount END), 0)
			FROM erp_ap_bills
			WHERE project_id = $1 AND status NOT IN ('draft','cancelled')
		`, projectID).Scan(&out.APCostAmount)
	}

	// 4. Approved/Paid Expense Claims linked to project (if 089 finance table exists)
	if opsTableExists(ctx, r.db, "erp_expense_claims") {
		_ = r.db.QueryRowContext(ctx, `
			SELECT COALESCE(SUM(COALESCE(NULLIF(approved_amount, 0), total_amount) * COALESCE(NULLIF(exchange_rate, 0), 1)), 0)
			FROM erp_expense_claims
			WHERE project_id = $1 AND status IN ('approved','paid')
		`, projectID).Scan(&out.ExpenseCostAmount)
	}

	// 5. Material Issue Cost linked to project via WMS Stock Ledger (if 088 exists)
	if opsTableExists(ctx, r.db, "erp_stock_ledger") {
		_ = r.db.QueryRowContext(ctx, `
			SELECT COALESCE(SUM(CASE WHEN qty_delta < 0 THEN ABS(stock_value_diff) ELSE -ABS(stock_value_diff) END), 0)
			FROM erp_stock_ledger
			WHERE project_id = $1 AND is_cancelled = FALSE
		`, projectID).Scan(&out.MaterialCostAmount)
		if out.MaterialCostAmount < 0 {
			out.MaterialCostAmount = 0
		}
	}

	// Compute billed revenue & margins
	if out.ARInvoicedAmount > 0 {
		out.BilledRevenue = out.ARInvoicedAmount
	} else if out.TimesheetBilledAmount > 0 {
		out.BilledRevenue = out.TimesheetBilledAmount
	} else {
		out.BilledRevenue = proj.BilledAmount
	}

	out.TotalActualCost = out.TimesheetCostAmount + out.APCostAmount + out.ExpenseCostAmount + out.MaterialCostAmount
	out.GrossProfit = out.BilledRevenue - out.TotalActualCost
	if out.BilledRevenue > 0 {
		out.GrossMarginPct = (out.GrossProfit / out.BilledRevenue) * 100
	}
	out.BudgetVariance = out.EstimatedCost - out.TotalActualCost
	if out.EstimatedCost > 0 {
		out.BudgetUtilizationPct = (out.TotalActualCost / out.EstimatedCost) * 100
	}
	return out, nil
}

func (r *ERPOpsRepo) GetProjectDashboard(ctx context.Context) (*model.ERPProjectDashboard, error) {
	var d model.ERPProjectDashboard
	if err := r.db.QueryRowContext(ctx, `
		SELECT
			COUNT(*),
			COUNT(*) FILTER (WHERE status = 'active'),
			COUNT(*) FILTER (WHERE status = 'completed'),
			COUNT(*) FILTER (WHERE status = 'on_hold'),
			COALESCE(SUM(contract_amount) FILTER (WHERE status <> 'cancelled'), 0),
			COALESCE(SUM(billed_amount) FILTER (WHERE status <> 'cancelled'), 0),
			COALESCE(AVG(progress_pct) FILTER (WHERE status IN ('planning','active','on_hold')), 0)
		FROM erp_projects
	`).Scan(&d.TotalProjects, &d.ActiveProjects, &d.CompletedProjects, &d.OnHoldProjects,
		&d.TotalContractAmount, &d.TotalBilledAmount, &d.AvgProgressPct); err != nil {
		return nil, err
	}

	_ = r.db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM erp_project_tasks
		WHERE status NOT IN ('done','cancelled') AND due_date IS NOT NULL AND due_date < CURRENT_DATE
	`).Scan(&d.OverdueTasks)

	_ = r.db.QueryRowContext(ctx, `
		SELECT
			COALESCE(SUM(hours) FILTER (WHERE date_trunc('month', work_date) = date_trunc('month', CURRENT_DATE)), 0),
			COALESCE(SUM(hours) FILTER (WHERE is_billable = TRUE AND status IN ('submitted','approved')), 0)
		FROM erp_timesheets
		WHERE status <> 'cancelled'
	`).Scan(&d.MonthLoggedHours, &d.UnbilledHours)

	return &d, nil
}

// ============================================================================
// 2. Support SLA, Tickets, Warranty RMA & Maintenance Schedules
// ============================================================================

func scanSupportSLA(scanner interface{ Scan(...any) error }) (*model.ERPSupportSLA, error) {
	var s model.ERPSupportSLA
	var daysRaw []byte
	if err := scanner.Scan(
		&s.ID, &s.Code, &s.Name, &s.Priority, &s.ResponseMinutes, &s.ResolutionMinutes,
		&s.WorkingHoursOnly, &s.WorkStartHour, &s.WorkEndHour, &daysRaw,
		&s.IsDefault, &s.Enabled, &s.Description, &s.CreatedAt, &s.UpdatedAt,
	); err != nil {
		return nil, err
	}
	s.WorkDays = []int{1, 2, 3, 4, 5}
	if len(daysRaw) > 0 {
		_ = json.Unmarshal(daysRaw, &s.WorkDays)
	}
	return &s, nil
}

const slaSelectCols = `id, code, name, priority, response_minutes, resolution_minutes, working_hours_only, work_start_hour, work_end_hour, COALESCE(work_days, '[1,2,3,4,5]'::jsonb), is_default, enabled, description, created_at, updated_at`

func (r *ERPOpsRepo) ListSupportSLAs(enabledOnly bool) ([]model.ERPSupportSLA, error) {
	q := `SELECT ` + slaSelectCols + ` FROM erp_support_slas`
	if enabledOnly {
		q += ` WHERE enabled = TRUE`
	}
	q += ` ORDER BY CASE priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'normal' THEN 3 ELSE 4 END, id ASC`
	rows, err := r.db.Query(q)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := make([]model.ERPSupportSLA, 0)
	for rows.Next() {
		item, err := scanSupportSLA(rows)
		if err != nil {
			return nil, err
		}
		list = append(list, *item)
	}
	return list, rows.Err()
}

func (r *ERPOpsRepo) GetSupportSLA(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPSupportSLA, error) {
	return scanSupportSLA(r.exec(tx).QueryRowContext(ctx, `SELECT `+slaSelectCols+` FROM erp_support_slas WHERE id = $1`, id))
}

func (r *ERPOpsRepo) GetDefaultSupportSLAByPriority(ctx context.Context, tx *sql.Tx, priority string) (*model.ERPSupportSLA, error) {
	row := r.exec(tx).QueryRowContext(ctx, `
		SELECT `+slaSelectCols+` FROM erp_support_slas
		WHERE priority = $1 AND enabled = TRUE
		ORDER BY is_default DESC, id ASC LIMIT 1
	`, priority)
	s, err := scanSupportSLA(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return s, err
}

func (r *ERPOpsRepo) CreateSupportSLA(s *model.ERPSupportSLA) (*model.ERPSupportSLA, error) {
	err := r.db.QueryRow(`
		INSERT INTO erp_support_slas (
			code, name, priority, response_minutes, resolution_minutes,
			working_hours_only, work_start_hour, work_end_hour, work_days,
			is_default, enabled, description
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
		RETURNING id, created_at, updated_at
	`,
		s.Code, s.Name, s.Priority, s.ResponseMinutes, s.ResolutionMinutes,
		s.WorkingHoursOnly, s.WorkStartHour, s.WorkEndHour, opsMarshalJSON(s.WorkDays, "[1,2,3,4,5]"),
		s.IsDefault, s.Enabled, s.Description,
	).Scan(&s.ID, &s.CreatedAt, &s.UpdatedAt)
	return s, err
}

func (r *ERPOpsRepo) UpdateSupportSLA(id int64, s *model.ERPSupportSLA) (*model.ERPSupportSLA, error) {
	err := r.db.QueryRow(`
		UPDATE erp_support_slas SET
			code = $1, name = $2, priority = $3, response_minutes = $4, resolution_minutes = $5,
			working_hours_only = $6, work_start_hour = $7, work_end_hour = $8, work_days = $9,
			is_default = $10, enabled = $11, description = $12, updated_at = NOW()
		WHERE id = $13
		RETURNING id, created_at, updated_at
	`,
		s.Code, s.Name, s.Priority, s.ResponseMinutes, s.ResolutionMinutes,
		s.WorkingHoursOnly, s.WorkStartHour, s.WorkEndHour, opsMarshalJSON(s.WorkDays, "[1,2,3,4,5]"),
		s.IsDefault, s.Enabled, s.Description, id,
	).Scan(&s.ID, &s.CreatedAt, &s.UpdatedAt)
	return s, err
}

func (r *ERPOpsRepo) DeleteSupportSLA(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_support_slas WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func scanSupportTicket(scanner interface{ Scan(...any) error }) (*model.ERPSupportTicket, error) {
	var t model.ERPSupportTicket
	var custID, orderID, projID, slaID, assigneeID, createdBy sql.NullInt64
	var respDue, firstResp, resolDue, resolvedAt, closedAt, holdStart sql.NullTime
	var attRaw, customRaw []byte
	if err := scanner.Scan(
		&t.ID, &t.TicketNo, &t.Subject, &t.Category, &t.Priority, &t.Status,
		&custID, &t.CustomerName, &orderID, &t.TradeOrderNo, &projID, &t.ProjectName,
		&slaID, &t.SLAName, &assigneeID, &t.AssigneeName,
		&t.ReporterName, &t.ReporterContact,
		&respDue, &firstResp, &resolDue, &resolvedAt, &closedAt, &holdStart,
		&t.TotalHoldSeconds, &t.SLAStatus, &t.Description, &t.ResolutionNotes,
		&attRaw, &customRaw, &createdBy, &t.CreatedAt, &t.UpdatedAt,
	); err != nil {
		return nil, err
	}
	t.CustomerID = opsNullInt64Ptr(custID)
	t.TradeOrderID = opsNullInt64Ptr(orderID)
	t.ProjectID = opsNullInt64Ptr(projID)
	t.SLAID = opsNullInt64Ptr(slaID)
	t.AssigneeID = opsNullInt64Ptr(assigneeID)
	t.CreatedBy = opsNullInt64Ptr(createdBy)
	t.ResponseDueAt = opsNullTimePtr(respDue)
	t.FirstRespondedAt = opsNullTimePtr(firstResp)
	t.ResolutionDueAt = opsNullTimePtr(resolDue)
	t.ResolvedAt = opsNullTimePtr(resolvedAt)
	t.ClosedAt = opsNullTimePtr(closedAt)
	t.HoldStartedAt = opsNullTimePtr(holdStart)
	t.Attachments = []int64{}
	if len(attRaw) > 0 {
		_ = json.Unmarshal(attRaw, &t.Attachments)
	}
	t.CustomFields = map[string]any{}
	if len(customRaw) > 0 {
		_ = json.Unmarshal(customRaw, &t.CustomFields)
	}
	return &t, nil
}

const ticketSelectSQL = `
	SELECT tk.id, tk.ticket_no, tk.subject, tk.category, tk.priority, tk.status,
	       tk.customer_id, COALESCE(c.name,''), tk.trade_order_id, COALESCE(o.order_no,''),
	       tk.project_id, COALESCE(p.name,''), tk.sla_id, COALESCE(s.name,''),
	       tk.assignee_id, COALESCE(u.username,''), tk.reporter_name, tk.reporter_contact,
	       tk.response_due_at, tk.first_responded_at, tk.resolution_due_at,
	       tk.resolved_at, tk.closed_at, tk.hold_started_at, tk.total_hold_seconds,
	       tk.sla_status, tk.description, tk.resolution_notes,
	       COALESCE(tk.attachments, '[]'::jsonb), COALESCE(tk.custom_fields, '{}'::jsonb),
	       tk.created_by, tk.created_at, tk.updated_at
	FROM erp_support_tickets tk
	LEFT JOIN trade_customers c ON c.id = tk.customer_id
	LEFT JOIN trade_orders o ON o.id = tk.trade_order_id
	LEFT JOIN erp_projects p ON p.id = tk.project_id
	LEFT JOIN erp_support_slas s ON s.id = tk.sla_id
	LEFT JOIN users u ON u.id = tk.assignee_id
`

func (r *ERPOpsRepo) ListSupportTickets(f model.ERPSupportTicketFilter) ([]model.ERPSupportTicket, int64, error) {
	where := []string{"1=1"}
	args := []any{}
	idx := 1

	if q := strings.TrimSpace(f.Search); q != "" {
		where = append(where, fmt.Sprintf("(tk.ticket_no ILIKE $%d OR tk.subject ILIKE $%d OR COALESCE(c.name,'') ILIKE $%d OR COALESCE(o.order_no,'') ILIKE $%d)", idx, idx, idx, idx))
		args = append(args, "%"+q+"%")
		idx++
	}
	if f.Status != "" {
		where = append(where, fmt.Sprintf("tk.status = $%d", idx))
		args = append(args, f.Status)
		idx++
	}
	if f.Priority != "" {
		where = append(where, fmt.Sprintf("tk.priority = $%d", idx))
		args = append(args, f.Priority)
		idx++
	}
	if f.Category != "" {
		where = append(where, fmt.Sprintf("tk.category = $%d", idx))
		args = append(args, f.Category)
		idx++
	}
	if f.SLAStatus != "" {
		where = append(where, fmt.Sprintf("tk.sla_status = $%d", idx))
		args = append(args, f.SLAStatus)
		idx++
	}
	if f.CustomerID > 0 {
		where = append(where, fmt.Sprintf("tk.customer_id = $%d", idx))
		args = append(args, f.CustomerID)
		idx++
	}
	if f.TradeOrderID > 0 {
		where = append(where, fmt.Sprintf("tk.trade_order_id = $%d", idx))
		args = append(args, f.TradeOrderID)
		idx++
	}
	if f.AssigneeID > 0 {
		where = append(where, fmt.Sprintf("tk.assignee_id = $%d", idx))
		args = append(args, f.AssigneeID)
		idx++
	}
	whereSQL := strings.Join(where, " AND ")

	var total int64
	if err := r.db.QueryRow(`
		SELECT COUNT(*) FROM erp_support_tickets tk
		LEFT JOIN trade_customers c ON c.id = tk.customer_id
		LEFT JOIN trade_orders o ON o.id = tk.trade_order_id
		WHERE `+whereSQL, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	page, size := f.Page, f.Size
	if page <= 0 {
		page = 1
	}
	if size <= 0 || size > 200 {
		size = 50
	}
	args = append(args, size, (page-1)*size)

	rows, err := r.db.Query(ticketSelectSQL+` WHERE `+whereSQL+fmt.Sprintf(` ORDER BY tk.updated_at DESC, tk.id DESC LIMIT $%d OFFSET $%d`, idx, idx+1), args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	list := make([]model.ERPSupportTicket, 0)
	for rows.Next() {
		item, err := scanSupportTicket(rows)
		if err != nil {
			return nil, 0, err
		}
		list = append(list, *item)
	}
	return list, total, rows.Err()
}

func (r *ERPOpsRepo) GetSupportTicket(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPSupportTicket, error) {
	return scanSupportTicket(r.exec(tx).QueryRowContext(ctx, ticketSelectSQL+` WHERE tk.id = $1`, id))
}

func (r *ERPOpsRepo) CreateSupportTicketTx(ctx context.Context, tx *sql.Tx, t *model.ERPSupportTicket) (int64, error) {
	var id int64
	err := r.exec(tx).QueryRowContext(ctx, `
		INSERT INTO erp_support_tickets (
			ticket_no, subject, category, priority, status,
			customer_id, trade_order_id, project_id, sla_id, assignee_id,
			reporter_name, reporter_contact, response_due_at, resolution_due_at,
			sla_status, description, resolution_notes, attachments, custom_fields, created_by
		) VALUES (
			$1,$2,$3,$4,$5,
			$6,$7,$8,$9,$10,
			$11,$12,$13,$14,
			$15,$16,$17,$18,$19,$20
		) RETURNING id
	`,
		t.TicketNo, t.Subject, t.Category, t.Priority, t.Status,
		t.CustomerID, t.TradeOrderID, t.ProjectID, t.SLAID, t.AssigneeID,
		t.ReporterName, t.ReporterContact, t.ResponseDueAt, t.ResolutionDueAt,
		t.SLAStatus, t.Description, t.ResolutionNotes,
		opsMarshalJSON(t.Attachments, "[]"), opsMarshalJSON(t.CustomFields, "{}"), t.CreatedBy,
	).Scan(&id)
	return id, err
}

func (r *ERPOpsRepo) UpdateSupportTicketTx(ctx context.Context, tx *sql.Tx, id int64, t *model.ERPSupportTicket) error {
	res, err := r.exec(tx).ExecContext(ctx, `
		UPDATE erp_support_tickets SET
			subject = $1, category = $2, priority = $3,
			customer_id = $4, trade_order_id = $5, project_id = $6, sla_id = $7, assignee_id = $8,
			reporter_name = $9, reporter_contact = $10, description = $11, resolution_notes = $12,
			attachments = $13, custom_fields = $14, updated_at = NOW()
		WHERE id = $15
	`,
		t.Subject, t.Category, t.Priority,
		t.CustomerID, t.TradeOrderID, t.ProjectID, t.SLAID, t.AssigneeID,
		t.ReporterName, t.ReporterContact, t.Description, t.ResolutionNotes,
		opsMarshalJSON(t.Attachments, "[]"), opsMarshalJSON(t.CustomFields, "{}"), id,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPOpsRepo) UpdateSupportTicketTransitionTx(ctx context.Context, tx *sql.Tx, t *model.ERPSupportTicket) error {
	res, err := r.exec(tx).ExecContext(ctx, `
		UPDATE erp_support_tickets SET
			status = $1, response_due_at = $2, first_responded_at = $3,
			resolution_due_at = $4, resolved_at = $5, closed_at = $6,
			hold_started_at = $7, total_hold_seconds = $8, sla_status = $9,
			resolution_notes = $10, updated_at = NOW()
		WHERE id = $11
	`,
		t.Status, t.ResponseDueAt, t.FirstRespondedAt,
		t.ResolutionDueAt, t.ResolvedAt, t.ClosedAt,
		t.HoldStartedAt, t.TotalHoldSeconds, t.SLAStatus,
		t.ResolutionNotes, t.ID,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPOpsRepo) DeleteSupportTicket(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_support_tickets WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// ============================================================================
// Warranty & RMA
// ============================================================================

func scanWarrantyRMA(scanner interface{ Scan(...any) error }) (*model.ERPWarrantyRMA, error) {
	var r model.ERPWarrantyRMA
	var ticketID, custID, orderID, itemID, whID sql.NullInt64
	var creditEntryID, arCreditID, stockEntryID, stockLedgerID, resolvedBy, createdBy sql.NullInt64
	var warrantyExpiry, resolvedAt sql.NullTime

	if err := scanner.Scan(
		&r.ID, &r.RMANo, &ticketID, &r.TicketNo, &custID, &r.CustomerName, &orderID, &r.TradeOrderNo,
		&itemID, &whID, &r.ItemSKU, &r.ItemName, &r.SerialOrBatchNo, &r.Qty,
		&r.WarrantyStatus, &warrantyExpiry, &r.RMAType, &r.ReturnTrackingNo, &r.Status,
		&r.Currency, &r.CreditAmount, &r.UnitCost,
		&creditEntryID, &arCreditID, &stockEntryID, &stockLedgerID,
		&r.FaultDescription, &r.ResolutionNotes, &resolvedBy, &r.ResolvedByName, &resolvedAt,
		&createdBy, &r.CreatedAt, &r.UpdatedAt,
	); err != nil {
		return nil, err
	}
	r.TicketID = opsNullInt64Ptr(ticketID)
	r.CustomerID = opsNullInt64Ptr(custID)
	r.TradeOrderID = opsNullInt64Ptr(orderID)
	r.ItemID = opsNullInt64Ptr(itemID)
	r.WarehouseID = opsNullInt64Ptr(whID)
	r.LinkedCreditEntryID = opsNullInt64Ptr(creditEntryID)
	r.LinkedARCreditNoteID = opsNullInt64Ptr(arCreditID)
	r.LinkedStockEntryID = opsNullInt64Ptr(stockEntryID)
	r.LinkedStockLedgerID = opsNullInt64Ptr(stockLedgerID)
	r.ResolvedBy = opsNullInt64Ptr(resolvedBy)
	r.CreatedBy = opsNullInt64Ptr(createdBy)
	r.WarrantyExpiry = opsFormatNullDate(warrantyExpiry)
	r.ResolvedAt = opsNullTimePtr(resolvedAt)
	return &r, nil
}

const rmaSelectSQL = `
	SELECT r.id, r.rma_no, r.ticket_id, COALESCE(tk.ticket_no,''),
	       r.customer_id, COALESCE(c.name,''), r.trade_order_id, COALESCE(o.order_no,''),
	       r.item_id, r.warehouse_id, r.item_sku, r.item_name, r.serial_or_batch_no, r.qty,
	       r.warranty_status, r.warranty_expiry, r.rma_type, r.return_tracking_no, r.status,
	       r.currency, r.credit_amount, r.unit_cost,
	       r.linked_credit_entry_id, r.linked_ar_credit_note_id, r.linked_stock_entry_id, r.linked_stock_ledger_id,
	       r.fault_description, r.resolution_notes, r.resolved_by, COALESCE(u.username,''), r.resolved_at,
	       r.created_by, r.created_at, r.updated_at
	FROM erp_warranty_rma r
	LEFT JOIN erp_support_tickets tk ON tk.id = r.ticket_id
	LEFT JOIN trade_customers c ON c.id = r.customer_id
	LEFT JOIN trade_orders o ON o.id = r.trade_order_id
	LEFT JOIN users u ON u.id = r.resolved_by
`

func (r *ERPOpsRepo) ListWarrantyRMAs(f model.ERPRMAFilter) ([]model.ERPWarrantyRMA, int64, error) {
	where := []string{"1=1"}
	args := []any{}
	idx := 1

	if q := strings.TrimSpace(f.Search); q != "" {
		where = append(where, fmt.Sprintf("(r.rma_no ILIKE $%d OR r.item_sku ILIKE $%d OR r.item_name ILIKE $%d OR COALESCE(c.name,'') ILIKE $%d)", idx, idx, idx, idx))
		args = append(args, "%"+q+"%")
		idx++
	}
	if f.Status != "" {
		where = append(where, fmt.Sprintf("r.status = $%d", idx))
		args = append(args, f.Status)
		idx++
	}
	if f.RMAType != "" {
		where = append(where, fmt.Sprintf("r.rma_type = $%d", idx))
		args = append(args, f.RMAType)
		idx++
	}
	if f.CustomerID > 0 {
		where = append(where, fmt.Sprintf("r.customer_id = $%d", idx))
		args = append(args, f.CustomerID)
		idx++
	}
	if f.TradeOrderID > 0 {
		where = append(where, fmt.Sprintf("r.trade_order_id = $%d", idx))
		args = append(args, f.TradeOrderID)
		idx++
	}
	whereSQL := strings.Join(where, " AND ")

	var total int64
	if err := r.db.QueryRow(`SELECT COUNT(*) FROM erp_warranty_rma r LEFT JOIN trade_customers c ON c.id = r.customer_id WHERE `+whereSQL, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	page, size := f.Page, f.Size
	if page <= 0 {
		page = 1
	}
	if size <= 0 || size > 200 {
		size = 50
	}
	args = append(args, size, (page-1)*size)

	rows, err := r.db.Query(rmaSelectSQL+` WHERE `+whereSQL+fmt.Sprintf(` ORDER BY r.updated_at DESC, r.id DESC LIMIT $%d OFFSET $%d`, idx, idx+1), args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	list := make([]model.ERPWarrantyRMA, 0)
	for rows.Next() {
		item, err := scanWarrantyRMA(rows)
		if err != nil {
			return nil, 0, err
		}
		list = append(list, *item)
	}
	return list, total, rows.Err()
}

func (r *ERPOpsRepo) GetWarrantyRMA(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPWarrantyRMA, error) {
	return scanWarrantyRMA(r.exec(tx).QueryRowContext(ctx, rmaSelectSQL+` WHERE r.id = $1`, id))
}

func (r *ERPOpsRepo) CreateWarrantyRMATx(ctx context.Context, tx *sql.Tx, rma *model.ERPWarrantyRMA) (int64, error) {
	var id int64
	err := r.exec(tx).QueryRowContext(ctx, `
		INSERT INTO erp_warranty_rma (
			rma_no, ticket_id, customer_id, trade_order_id, item_id, warehouse_id,
			item_sku, item_name, serial_or_batch_no, qty, warranty_status, warranty_expiry,
			rma_type, return_tracking_no, status, currency, credit_amount, unit_cost,
			fault_description, resolution_notes, created_by
		) VALUES (
			$1,$2,$3,$4,$5,$6,
			$7,$8,$9,$10,$11,$12,
			$13,$14,$15,$16,$17,$18,
			$19,$20,$21
		) RETURNING id
	`,
		rma.RMANo, rma.TicketID, rma.CustomerID, rma.TradeOrderID, rma.ItemID, rma.WarehouseID,
		rma.ItemSKU, rma.ItemName, rma.SerialOrBatchNo, rma.Qty, rma.WarrantyStatus, opsNullDateStr(rma.WarrantyExpiry),
		rma.RMAType, rma.ReturnTrackingNo, rma.Status, rma.Currency, rma.CreditAmount, rma.UnitCost,
		rma.FaultDescription, rma.ResolutionNotes, rma.CreatedBy,
	).Scan(&id)
	return id, err
}

func (r *ERPOpsRepo) UpdateWarrantyRMATx(ctx context.Context, tx *sql.Tx, id int64, rma *model.ERPWarrantyRMA) error {
	res, err := r.exec(tx).ExecContext(ctx, `
		UPDATE erp_warranty_rma SET
			ticket_id = $1, customer_id = $2, trade_order_id = $3, item_id = $4, warehouse_id = $5,
			item_sku = $6, item_name = $7, serial_or_batch_no = $8, qty = $9,
			warranty_status = $10, warranty_expiry = $11, rma_type = $12, return_tracking_no = $13,
			status = $14, currency = $15, credit_amount = $16, unit_cost = $17,
			fault_description = $18, resolution_notes = $19, updated_at = NOW()
		WHERE id = $20
	`,
		rma.TicketID, rma.CustomerID, rma.TradeOrderID, rma.ItemID, rma.WarehouseID,
		rma.ItemSKU, rma.ItemName, rma.SerialOrBatchNo, rma.Qty,
		rma.WarrantyStatus, opsNullDateStr(rma.WarrantyExpiry), rma.RMAType, rma.ReturnTrackingNo,
		rma.Status, rma.Currency, rma.CreditAmount, rma.UnitCost,
		rma.FaultDescription, rma.ResolutionNotes, id,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPOpsRepo) ResolveWarrantyRMATx(ctx context.Context, tx *sql.Tx, rma *model.ERPWarrantyRMA) error {
	res, err := r.exec(tx).ExecContext(ctx, `
		UPDATE erp_warranty_rma SET
			rma_type = $1, status = 'resolved', currency = $2, credit_amount = $3,
			item_id = $4, warehouse_id = $5, unit_cost = $6,
			linked_credit_entry_id = COALESCE($7, linked_credit_entry_id),
			linked_stock_ledger_id = COALESCE($8, linked_stock_ledger_id),
			resolution_notes = $9, resolved_by = $10, resolved_at = $11, updated_at = NOW()
		WHERE id = $12
	`,
		rma.RMAType, rma.Currency, rma.CreditAmount,
		rma.ItemID, rma.WarehouseID, rma.UnitCost,
		rma.LinkedCreditEntryID, rma.LinkedStockLedgerID,
		rma.ResolutionNotes, rma.ResolvedBy, rma.ResolvedAt, rma.ID,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPOpsRepo) CreateCustomerCreditEntryTx(ctx context.Context, tx *sql.Tx, customerID int64, orderID *int64, currency string, amount float64, note string, createdBy int64) (int64, error) {
	var id int64
	err := r.exec(tx).QueryRowContext(ctx, `
		INSERT INTO trade_customer_credit_entries (customer_id, order_id, entry_type, currency, amount, note, created_by)
		VALUES ($1, $2, 'manual_adjust', $3, $4, $5, $6)
		RETURNING id
	`, customerID, orderID, currency, amount, note, createdBy).Scan(&id)
	return id, err
}

func (r *ERPOpsRepo) DeleteWarrantyRMA(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_warranty_rma WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// ============================================================================
// Maintenance Schedules & Support Dashboard
// ============================================================================

func scanMaintenanceSchedule(scanner interface{ Scan(...any) error }) (*model.ERPMaintenanceSchedule, error) {
	var m model.ERPMaintenanceSchedule
	var custID, orderID, projID, assigneeID, createdBy sql.NullInt64
	var startDate, endDate, nextDate, lastDate sql.NullTime
	var logsRaw []byte

	if err := scanner.Scan(
		&m.ID, &m.ScheduleNo, &m.Title, &custID, &m.CustomerName,
		&orderID, &m.TradeOrderNo, &projID, &m.ProjectName,
		&m.ItemSKU, &m.ItemName, &m.SerialNo, &m.Frequency, &m.IntervalDays,
		&startDate, &endDate, &nextDate, &lastDate,
		&assigneeID, &m.AssigneeName, &m.Status, &logsRaw, &m.Notes,
		&createdBy, &m.CreatedAt, &m.UpdatedAt,
	); err != nil {
		return nil, err
	}
	m.CustomerID = opsNullInt64Ptr(custID)
	m.TradeOrderID = opsNullInt64Ptr(orderID)
	m.ProjectID = opsNullInt64Ptr(projID)
	m.AssigneeID = opsNullInt64Ptr(assigneeID)
	m.CreatedBy = opsNullInt64Ptr(createdBy)
	m.StartDate = opsFormatNullDate(startDate)
	m.EndDate = opsFormatNullDate(endDate)
	m.NextVisitDate = opsFormatNullDate(nextDate)
	m.LastVisitDate = opsFormatNullDate(lastDate)
	m.VisitLogs = []model.ERPMaintenanceVisitLog{}
	if len(logsRaw) > 0 {
		_ = json.Unmarshal(logsRaw, &m.VisitLogs)
	}
	return &m, nil
}

const maintSchedSelectSQL = `
	SELECT m.id, m.schedule_no, m.title, m.customer_id, COALESCE(c.name,''),
	       m.trade_order_id, COALESCE(o.order_no,''), m.project_id, COALESCE(p.name,''),
	       m.item_sku, m.item_name, m.serial_no, m.frequency, m.interval_days,
	       m.start_date, m.end_date, m.next_visit_date, m.last_visit_date,
	       m.assignee_id, COALESCE(u.username,''), m.status, COALESCE(m.visit_logs, '[]'::jsonb), m.notes,
	       m.created_by, m.created_at, m.updated_at
	FROM erp_maintenance_schedules m
	LEFT JOIN trade_customers c ON c.id = m.customer_id
	LEFT JOIN trade_orders o ON o.id = m.trade_order_id
	LEFT JOIN erp_projects p ON p.id = m.project_id
	LEFT JOIN users u ON u.id = m.assignee_id
`

func (r *ERPOpsRepo) ListMaintenanceSchedules(status string) ([]model.ERPMaintenanceSchedule, error) {
	where := "1=1"
	args := []any{}
	if strings.TrimSpace(status) != "" {
		where = "m.status = $1"
		args = append(args, status)
	}
	rows, err := r.db.Query(maintSchedSelectSQL+` WHERE `+where+` ORDER BY m.next_visit_date ASC NULLS LAST, m.id DESC`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := make([]model.ERPMaintenanceSchedule, 0)
	for rows.Next() {
		item, err := scanMaintenanceSchedule(rows)
		if err != nil {
			return nil, err
		}
		list = append(list, *item)
	}
	return list, rows.Err()
}

func (r *ERPOpsRepo) GetMaintenanceSchedule(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPMaintenanceSchedule, error) {
	return scanMaintenanceSchedule(r.exec(tx).QueryRowContext(ctx, maintSchedSelectSQL+` WHERE m.id = $1`, id))
}

func (r *ERPOpsRepo) CreateMaintenanceScheduleTx(ctx context.Context, tx *sql.Tx, m *model.ERPMaintenanceSchedule) (int64, error) {
	var id int64
	err := r.exec(tx).QueryRowContext(ctx, `
		INSERT INTO erp_maintenance_schedules (
			schedule_no, title, customer_id, trade_order_id, project_id,
			item_sku, item_name, serial_no, frequency, interval_days,
			start_date, end_date, next_visit_date, assignee_id, status, notes, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
		RETURNING id
	`,
		m.ScheduleNo, m.Title, m.CustomerID, m.TradeOrderID, m.ProjectID,
		m.ItemSKU, m.ItemName, m.SerialNo, m.Frequency, m.IntervalDays,
		opsNullDateStr(m.StartDate), opsNullDateStr(m.EndDate), opsNullDateStr(m.NextVisitDate),
		m.AssigneeID, m.Status, m.Notes, m.CreatedBy,
	).Scan(&id)
	return id, err
}

func (r *ERPOpsRepo) UpdateMaintenanceSchedule(id int64, m *model.ERPMaintenanceSchedule) error {
	res, err := r.db.Exec(`
		UPDATE erp_maintenance_schedules SET
			title = $1, customer_id = $2, trade_order_id = $3, project_id = $4,
			item_sku = $5, item_name = $6, serial_no = $7, frequency = $8, interval_days = $9,
			start_date = $10, end_date = $11, next_visit_date = $12, last_visit_date = $13,
			assignee_id = $14, status = $15, visit_logs = $16, notes = $17, updated_at = NOW()
		WHERE id = $18
	`,
		m.Title, m.CustomerID, m.TradeOrderID, m.ProjectID,
		m.ItemSKU, m.ItemName, m.SerialNo, m.Frequency, m.IntervalDays,
		opsNullDateStr(m.StartDate), opsNullDateStr(m.EndDate), opsNullDateStr(m.NextVisitDate), opsNullDateStr(m.LastVisitDate),
		m.AssigneeID, m.Status, opsMarshalJSON(m.VisitLogs, "[]"), m.Notes, id,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPOpsRepo) DeleteMaintenanceSchedule(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_maintenance_schedules WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPOpsRepo) GetSupportDashboard(ctx context.Context) (*model.ERPSupportDashboard, error) {
	var d model.ERPSupportDashboard
	var totalEvaluated, fulfilled int64
	if err := r.db.QueryRowContext(ctx, `
		SELECT
			COUNT(*) FILTER (WHERE status = 'open'),
			COUNT(*) FILTER (WHERE status = 'in_progress'),
			COUNT(*) FILTER (WHERE status = 'on_hold'),
			COUNT(*) FILTER (WHERE status IN ('resolved','closed')),
			COUNT(*) FILTER (WHERE sla_status = 'breached' OR (status NOT IN ('resolved','closed','on_hold') AND resolution_due_at IS NOT NULL AND resolution_due_at < NOW())),
			COUNT(*) FILTER (WHERE sla_id IS NOT NULL),
			COUNT(*) FILTER (WHERE sla_id IS NOT NULL AND sla_status <> 'breached' AND NOT (status NOT IN ('resolved','closed','on_hold') AND resolution_due_at IS NOT NULL AND resolution_due_at < NOW()))
		FROM erp_support_tickets
	`).Scan(&d.OpenTickets, &d.InProgressTickets, &d.OnHoldTickets, &d.ResolvedTickets, &d.BreachedTickets, &totalEvaluated, &fulfilled); err != nil {
		return nil, err
	}
	if totalEvaluated > 0 {
		d.SLACompliancePct = (float64(fulfilled) / float64(totalEvaluated)) * 100
	} else {
		d.SLACompliancePct = 100
	}

	_ = r.db.QueryRowContext(ctx, `
		SELECT
			COUNT(*) FILTER (WHERE status IN ('requested','approved','goods_received','inspecting')),
			COUNT(*) FILTER (WHERE status = 'resolved')
		FROM erp_warranty_rma
	`).Scan(&d.ActiveRMAs, &d.ResolvedRMAs)

	_ = r.db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM erp_maintenance_schedules
		WHERE status = 'active' AND next_visit_date IS NOT NULL AND next_visit_date <= CURRENT_DATE + INTERVAL '30 days'
	`).Scan(&d.UpcomingMaintenance)

	return &d, nil
}

// ============================================================================
// 3. HR: Designations, Employees, Leave & Attendance
// ============================================================================

func (r *ERPOpsRepo) ListDesignations(enabledOnly bool) ([]model.ERPHRDesignation, error) {
	q := `SELECT id, code, name, level, description, enabled, created_at, updated_at FROM erp_hr_designations`
	if enabledOnly {
		q += ` WHERE enabled = TRUE`
	}
	q += ` ORDER BY level DESC, id ASC`
	rows, err := r.db.Query(q)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := make([]model.ERPHRDesignation, 0)
	for rows.Next() {
		var d model.ERPHRDesignation
		if err := rows.Scan(&d.ID, &d.Code, &d.Name, &d.Level, &d.Description, &d.Enabled, &d.CreatedAt, &d.UpdatedAt); err != nil {
			return nil, err
		}
		list = append(list, d)
	}
	return list, rows.Err()
}

func (r *ERPOpsRepo) CreateDesignation(d *model.ERPHRDesignation) (*model.ERPHRDesignation, error) {
	err := r.db.QueryRow(`
		INSERT INTO erp_hr_designations (code, name, level, description, enabled)
		VALUES ($1,$2,$3,$4,$5)
		RETURNING id, created_at, updated_at
	`, d.Code, d.Name, d.Level, d.Description, d.Enabled).Scan(&d.ID, &d.CreatedAt, &d.UpdatedAt)
	return d, err
}

func (r *ERPOpsRepo) UpdateDesignation(id int64, d *model.ERPHRDesignation) (*model.ERPHRDesignation, error) {
	err := r.db.QueryRow(`
		UPDATE erp_hr_designations SET code=$1, name=$2, level=$3, description=$4, enabled=$5, updated_at=NOW()
		WHERE id = $6
		RETURNING id, created_at, updated_at
	`, d.Code, d.Name, d.Level, d.Description, d.Enabled, id).Scan(&d.ID, &d.CreatedAt, &d.UpdatedAt)
	return d, err
}

func (r *ERPOpsRepo) DeleteDesignation(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_hr_designations WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func scanEmployee(scanner interface{ Scan(...any) error }) (*model.ERPHREmployee, error) {
	var e model.ERPHREmployee
	var userID, deptID, desigID, reportsToID, createdBy sql.NullInt64
	var joinDate, confDate, contractEnd, resignDate sql.NullTime
	var salary float64
	var customRaw []byte
	if err := scanner.Scan(
		&e.ID, &e.EmployeeNo, &userID, &e.Username, &e.FullName, &e.Gender,
		&e.Phone, &e.WorkEmail, &deptID, &e.DepartmentName, &desigID, &e.DesignationName,
		&reportsToID, &e.ReportsToName, &e.EmploymentType, &e.Status,
		&joinDate, &confDate, &contractEnd, &resignDate,
		&e.BankName, &e.BankAccountNo, &e.EmergencyContact, &e.EmergencyPhone,
		&salary, &e.Currency, &customRaw, &e.Notes,
		&createdBy, &e.CreatedAt, &e.UpdatedAt,
	); err != nil {
		return nil, err
	}
	e.UserID = opsNullInt64Ptr(userID)
	e.DepartmentID = opsNullInt64Ptr(deptID)
	e.DesignationID = opsNullInt64Ptr(desigID)
	e.ReportsToID = opsNullInt64Ptr(reportsToID)
	e.CreatedBy = opsNullInt64Ptr(createdBy)
	e.JoinDate = opsFormatNullDate(joinDate)
	e.ConfirmationDate = opsFormatNullDate(confDate)
	e.ContractEndDate = opsFormatNullDate(contractEnd)
	e.ResignDate = opsFormatNullDate(resignDate)
	sVal := salary
	e.BaseSalaryMonthly = &sVal
	e.CustomFields = map[string]any{}
	if len(customRaw) > 0 {
		_ = json.Unmarshal(customRaw, &e.CustomFields)
	}
	return &e, nil
}

const employeeSelectSQL = `
	SELECT e.id, e.employee_no, e.user_id, COALESCE(u.username,''), e.full_name, e.gender,
	       e.phone, e.work_email, e.department_id, COALESCE(d.name,''), e.designation_id, COALESCE(ds.name,''),
	       e.reports_to_id, COALESCE(mgr.full_name,''), e.employment_type, e.status,
	       e.join_date, e.confirmation_date, e.contract_end_date, e.resign_date,
	       e.bank_name, e.bank_account_no, e.emergency_contact, e.emergency_phone,
	       e.base_salary_monthly, e.currency, COALESCE(e.custom_fields, '{}'::jsonb), e.notes,
	       e.created_by, e.created_at, e.updated_at
	FROM erp_hr_employees e
	LEFT JOIN users u ON u.id = e.user_id
	LEFT JOIN departments d ON d.id = e.department_id
	LEFT JOIN erp_hr_designations ds ON ds.id = e.designation_id
	LEFT JOIN erp_hr_employees mgr ON mgr.id = e.reports_to_id
`

func (r *ERPOpsRepo) ListEmployees(f model.ERPHREmployeeFilter) ([]model.ERPHREmployee, int64, error) {
	where := []string{"1=1"}
	args := []any{}
	idx := 1

	if q := strings.TrimSpace(f.Search); q != "" {
		where = append(where, fmt.Sprintf("(e.employee_no ILIKE $%d OR e.full_name ILIKE $%d OR e.work_email ILIKE $%d OR e.phone ILIKE $%d)", idx, idx, idx, idx))
		args = append(args, "%"+q+"%")
		idx++
	}
	if f.Status != "" {
		where = append(where, fmt.Sprintf("e.status = $%d", idx))
		args = append(args, f.Status)
		idx++
	}
	if f.DepartmentID > 0 {
		where = append(where, fmt.Sprintf("e.department_id = $%d", idx))
		args = append(args, f.DepartmentID)
		idx++
	}
	if f.DesignationID > 0 {
		where = append(where, fmt.Sprintf("e.designation_id = $%d", idx))
		args = append(args, f.DesignationID)
		idx++
	}
	whereSQL := strings.Join(where, " AND ")

	var total int64
	if err := r.db.QueryRow(`SELECT COUNT(*) FROM erp_hr_employees e WHERE `+whereSQL, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	page, size := f.Page, f.Size
	if page <= 0 {
		page = 1
	}
	if size <= 0 || size > 200 {
		size = 50
	}
	args = append(args, size, (page-1)*size)

	rows, err := r.db.Query(employeeSelectSQL+` WHERE `+whereSQL+fmt.Sprintf(` ORDER BY e.id ASC LIMIT $%d OFFSET $%d`, idx, idx+1), args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	list := make([]model.ERPHREmployee, 0)
	for rows.Next() {
		item, err := scanEmployee(rows)
		if err != nil {
			return nil, 0, err
		}
		list = append(list, *item)
	}
	return list, total, rows.Err()
}

func (r *ERPOpsRepo) GetEmployee(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPHREmployee, error) {
	return scanEmployee(r.exec(tx).QueryRowContext(ctx, employeeSelectSQL+` WHERE e.id = $1`, id))
}

func (r *ERPOpsRepo) GetEmployeeByUserID(ctx context.Context, tx *sql.Tx, userID int64) (*model.ERPHREmployee, error) {
	e, err := scanEmployee(r.exec(tx).QueryRowContext(ctx, employeeSelectSQL+` WHERE e.user_id = $1`, userID))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return e, err
}

func (r *ERPOpsRepo) CreateEmployeeTx(ctx context.Context, tx *sql.Tx, e *model.ERPHREmployee) (int64, error) {
	salary := 0.0
	if e.BaseSalaryMonthly != nil {
		salary = *e.BaseSalaryMonthly
	}
	var id int64
	err := r.exec(tx).QueryRowContext(ctx, `
		INSERT INTO erp_hr_employees (
			employee_no, user_id, full_name, gender, phone, work_email,
			department_id, designation_id, reports_to_id, employment_type, status,
			join_date, confirmation_date, contract_end_date, resign_date,
			bank_name, bank_account_no, emergency_contact, emergency_phone,
			base_salary_monthly, currency, custom_fields, notes, created_by
		) VALUES (
			$1,$2,$3,$4,$5,$6,
			$7,$8,$9,$10,$11,
			$12,$13,$14,$15,
			$16,$17,$18,$19,
			$20,$21,$22,$23,$24
		) RETURNING id
	`,
		e.EmployeeNo, e.UserID, e.FullName, e.Gender, e.Phone, e.WorkEmail,
		e.DepartmentID, e.DesignationID, e.ReportsToID, e.EmploymentType, e.Status,
		opsNullDateStr(e.JoinDate), opsNullDateStr(e.ConfirmationDate), opsNullDateStr(e.ContractEndDate), opsNullDateStr(e.ResignDate),
		e.BankName, e.BankAccountNo, e.EmergencyContact, e.EmergencyPhone,
		salary, e.Currency, opsMarshalJSON(e.CustomFields, "{}"), e.Notes, e.CreatedBy,
	).Scan(&id)
	return id, err
}

func (r *ERPOpsRepo) UpdateEmployee(id int64, e *model.ERPHREmployee, updateSensitive bool) error {
	if updateSensitive {
		salary := 0.0
		if e.BaseSalaryMonthly != nil {
			salary = *e.BaseSalaryMonthly
		}
		res, err := r.db.Exec(`
			UPDATE erp_hr_employees SET
				user_id=$1, full_name=$2, gender=$3, phone=$4, work_email=$5,
				department_id=$6, designation_id=$7, reports_to_id=$8, employment_type=$9, status=$10,
				join_date=$11, confirmation_date=$12, contract_end_date=$13, resign_date=$14,
				bank_name=$15, bank_account_no=$16, emergency_contact=$17, emergency_phone=$18,
				base_salary_monthly=$19, currency=$20, custom_fields=$21, notes=$22, updated_at=NOW()
			WHERE id=$23
		`,
			e.UserID, e.FullName, e.Gender, e.Phone, e.WorkEmail,
			e.DepartmentID, e.DesignationID, e.ReportsToID, e.EmploymentType, e.Status,
			opsNullDateStr(e.JoinDate), opsNullDateStr(e.ConfirmationDate), opsNullDateStr(e.ContractEndDate), opsNullDateStr(e.ResignDate),
			e.BankName, e.BankAccountNo, e.EmergencyContact, e.EmergencyPhone,
			salary, e.Currency, opsMarshalJSON(e.CustomFields, "{}"), e.Notes, id,
		)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return sql.ErrNoRows
		}
		return nil
	}

	res, err := r.db.Exec(`
		UPDATE erp_hr_employees SET
			user_id=$1, full_name=$2, gender=$3, phone=$4, work_email=$5,
			department_id=$6, designation_id=$7, reports_to_id=$8, employment_type=$9, status=$10,
			join_date=$11, confirmation_date=$12, contract_end_date=$13, resign_date=$14,
			bank_name=$15, emergency_contact=$16, emergency_phone=$17,
			currency=$18, custom_fields=$19, notes=$20, updated_at=NOW()
		WHERE id=$21
	`,
		e.UserID, e.FullName, e.Gender, e.Phone, e.WorkEmail,
		e.DepartmentID, e.DesignationID, e.ReportsToID, e.EmploymentType, e.Status,
		opsNullDateStr(e.JoinDate), opsNullDateStr(e.ConfirmationDate), opsNullDateStr(e.ContractEndDate), opsNullDateStr(e.ResignDate),
		e.BankName, e.EmergencyContact, e.EmergencyPhone,
		e.Currency, opsMarshalJSON(e.CustomFields, "{}"), e.Notes, id,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPOpsRepo) DeleteEmployee(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_hr_employees WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

type UnsyncedUserRow struct {
	UserID       int64
	Username     string
	Email        string
	DepartmentID *int64
	JoinDate     string
	HasEmployee  bool
}

func (r *ERPOpsRepo) ListUsersForEmployeeSyncTx(ctx context.Context, tx *sql.Tx) ([]UnsyncedUserRow, error) {
	rows, err := r.exec(tx).QueryContext(ctx, `
		SELECT u.id, u.username, COALESCE(u.email, ''),
		       (SELECT dm.department_id FROM department_members dm WHERE dm.user_id = u.id ORDER BY dm.created_at ASC, dm.department_id ASC LIMIT 1),
		       u.created_at,
		       EXISTS (SELECT 1 FROM erp_hr_employees e WHERE e.user_id = u.id)
		FROM users u
		WHERE u.status = 1
		ORDER BY u.id ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := make([]UnsyncedUserRow, 0)
	for rows.Next() {
		var row UnsyncedUserRow
		var deptID sql.NullInt64
		var createdAt time.Time
		if err := rows.Scan(&row.UserID, &row.Username, &row.Email, &deptID, &createdAt, &row.HasEmployee); err != nil {
			return nil, err
		}
		row.DepartmentID = opsNullInt64Ptr(deptID)
		row.JoinDate = createdAt.Format("2006-01-02")
		list = append(list, row)
	}
	return list, rows.Err()
}

// ============================================================================
// Leave Types & Leave Applications
// ============================================================================

func (r *ERPOpsRepo) ListLeaveTypes(enabledOnly bool) ([]model.ERPHRLeaveType, error) {
	q := `SELECT id, code, name, annual_quota_days, is_paid, allow_carry_forward, requires_approval, enabled, description, created_at, updated_at
	      FROM erp_hr_leave_types`
	if enabledOnly {
		q += ` WHERE enabled = TRUE`
	}
	q += ` ORDER BY id ASC`
	rows, err := r.db.Query(q)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := make([]model.ERPHRLeaveType, 0)
	for rows.Next() {
		var lt model.ERPHRLeaveType
		if err := rows.Scan(&lt.ID, &lt.Code, &lt.Name, &lt.AnnualQuotaDays, &lt.IsPaid, &lt.AllowCarryForward, &lt.RequiresApproval, &lt.Enabled, &lt.Description, &lt.CreatedAt, &lt.UpdatedAt); err != nil {
			return nil, err
		}
		list = append(list, lt)
	}
	return list, rows.Err()
}

func (r *ERPOpsRepo) GetLeaveType(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPHRLeaveType, error) {
	var lt model.ERPHRLeaveType
	err := r.exec(tx).QueryRowContext(ctx, `
		SELECT id, code, name, annual_quota_days, is_paid, allow_carry_forward, requires_approval, enabled, description, created_at, updated_at
		FROM erp_hr_leave_types WHERE id = $1
	`, id).Scan(&lt.ID, &lt.Code, &lt.Name, &lt.AnnualQuotaDays, &lt.IsPaid, &lt.AllowCarryForward, &lt.RequiresApproval, &lt.Enabled, &lt.Description, &lt.CreatedAt, &lt.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return &lt, nil
}

func (r *ERPOpsRepo) CreateLeaveType(lt *model.ERPHRLeaveType) (*model.ERPHRLeaveType, error) {
	err := r.db.QueryRow(`
		INSERT INTO erp_hr_leave_types (code, name, annual_quota_days, is_paid, allow_carry_forward, requires_approval, enabled, description)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
		RETURNING id, created_at, updated_at
	`, lt.Code, lt.Name, lt.AnnualQuotaDays, lt.IsPaid, lt.AllowCarryForward, lt.RequiresApproval, lt.Enabled, lt.Description).Scan(&lt.ID, &lt.CreatedAt, &lt.UpdatedAt)
	return lt, err
}

func (r *ERPOpsRepo) UpdateLeaveType(id int64, lt *model.ERPHRLeaveType) (*model.ERPHRLeaveType, error) {
	err := r.db.QueryRow(`
		UPDATE erp_hr_leave_types SET
			code=$1, name=$2, annual_quota_days=$3, is_paid=$4, allow_carry_forward=$5,
			requires_approval=$6, enabled=$7, description=$8, updated_at=NOW()
		WHERE id=$9
		RETURNING id, created_at, updated_at
	`, lt.Code, lt.Name, lt.AnnualQuotaDays, lt.IsPaid, lt.AllowCarryForward, lt.RequiresApproval, lt.Enabled, lt.Description, id).Scan(&lt.ID, &lt.CreatedAt, &lt.UpdatedAt)
	return lt, err
}

func (r *ERPOpsRepo) DeleteLeaveType(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_hr_leave_types WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func scanLeaveApplication(scanner interface{ Scan(...any) error }) (*model.ERPHRLeaveApplication, error) {
	var l model.ERPHRLeaveApplication
	var approverID, wfID, createdBy sql.NullInt64
	var startDate, endDate, decidedAt sql.NullTime
	if err := scanner.Scan(
		&l.ID, &l.ApplicationNo, &l.EmployeeID, &l.EmployeeNo, &l.EmployeeName, &l.DepartmentName,
		&l.LeaveTypeID, &l.LeaveTypeName, &startDate, &endDate, &l.Days, &l.Reason, &l.Status,
		&approverID, &l.ApproverName, &wfID, &l.DecisionComment, &decidedAt,
		&createdBy, &l.CreatedAt, &l.UpdatedAt,
	); err != nil {
		return nil, err
	}
	l.StartDate = opsFormatNullDate(startDate)
	l.EndDate = opsFormatNullDate(endDate)
	l.ApproverID = opsNullInt64Ptr(approverID)
	l.WorkflowInstanceID = opsNullInt64Ptr(wfID)
	l.DecidedAt = opsNullTimePtr(decidedAt)
	l.CreatedBy = opsNullInt64Ptr(createdBy)
	return &l, nil
}

const leaveAppSelectSQL = `
	SELECT la.id, la.application_no, la.employee_id, COALESCE(e.employee_no,''), COALESCE(e.full_name,''), COALESCE(d.name,''),
	       la.leave_type_id, COALESCE(lt.name,''), la.start_date, la.end_date, la.days, la.reason, la.status,
	       la.approver_id, COALESCE(u.username,''), la.workflow_instance_id, la.decision_comment, la.decided_at,
	       la.created_by, la.created_at, la.updated_at
	FROM erp_hr_leave_applications la
	LEFT JOIN erp_hr_employees e ON e.id = la.employee_id
	LEFT JOIN departments d ON d.id = e.department_id
	LEFT JOIN erp_hr_leave_types lt ON lt.id = la.leave_type_id
	LEFT JOIN users u ON u.id = la.approver_id
`

func (r *ERPOpsRepo) ListLeaveApplications(f model.ERPHRLeaveFilter) ([]model.ERPHRLeaveApplication, int64, error) {
	where := []string{"1=1"}
	args := []any{}
	idx := 1

	if f.EmployeeID > 0 {
		where = append(where, fmt.Sprintf("la.employee_id = $%d", idx))
		args = append(args, f.EmployeeID)
		idx++
	}
	if f.LeaveTypeID > 0 {
		where = append(where, fmt.Sprintf("la.leave_type_id = $%d", idx))
		args = append(args, f.LeaveTypeID)
		idx++
	}
	if f.Status != "" {
		where = append(where, fmt.Sprintf("la.status = $%d", idx))
		args = append(args, f.Status)
		idx++
	}
	if f.Year > 0 {
		where = append(where, fmt.Sprintf("EXTRACT(YEAR FROM la.start_date) = $%d", idx))
		args = append(args, f.Year)
		idx++
	}
	whereSQL := strings.Join(where, " AND ")

	var total int64
	if err := r.db.QueryRow(`SELECT COUNT(*) FROM erp_hr_leave_applications la WHERE `+whereSQL, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	page, size := f.Page, f.Size
	if page <= 0 {
		page = 1
	}
	if size <= 0 || size > 200 {
		size = 50
	}
	args = append(args, size, (page-1)*size)

	rows, err := r.db.Query(leaveAppSelectSQL+` WHERE `+whereSQL+fmt.Sprintf(` ORDER BY la.created_at DESC, la.id DESC LIMIT $%d OFFSET $%d`, idx, idx+1), args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	list := make([]model.ERPHRLeaveApplication, 0)
	for rows.Next() {
		item, err := scanLeaveApplication(rows)
		if err != nil {
			return nil, 0, err
		}
		list = append(list, *item)
	}
	return list, total, rows.Err()
}

func (r *ERPOpsRepo) GetLeaveApplication(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPHRLeaveApplication, error) {
	return scanLeaveApplication(r.exec(tx).QueryRowContext(ctx, leaveAppSelectSQL+` WHERE la.id = $1`, id))
}

func (r *ERPOpsRepo) HasOverlappingLeaveTx(ctx context.Context, tx *sql.Tx, employeeID int64, startDate, endDate string, excludeID int64) (bool, error) {
	var exists bool
	err := r.exec(tx).QueryRowContext(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM erp_hr_leave_applications
			WHERE employee_id = $1
			  AND id <> $2
			  AND status IN ('pending_approval', 'approved')
			  AND start_date <= $4::DATE
			  AND end_date >= $3::DATE
		)
	`, employeeID, excludeID, startDate, endDate).Scan(&exists)
	return exists, err
}

func (r *ERPOpsRepo) SumEmployeeLeaveDaysForYearTx(ctx context.Context, tx *sql.Tx, employeeID, leaveTypeID int64, year int, excludeID int64) (float64, error) {
	var used float64
	err := r.exec(tx).QueryRowContext(ctx, `
		SELECT COALESCE(SUM(days), 0)
		FROM erp_hr_leave_applications
		WHERE employee_id = $1
		  AND leave_type_id = $2
		  AND id <> $3
		  AND EXTRACT(YEAR FROM start_date) = $4
		  AND status IN ('pending_approval', 'approved')
	`, employeeID, leaveTypeID, excludeID, year).Scan(&used)
	return used, err
}

func (r *ERPOpsRepo) CreateLeaveApplicationTx(ctx context.Context, tx *sql.Tx, l *model.ERPHRLeaveApplication) (int64, error) {
	var id int64
	err := r.exec(tx).QueryRowContext(ctx, `
		INSERT INTO erp_hr_leave_applications (
			application_no, employee_id, leave_type_id, start_date, end_date, days,
			reason, status, approver_id, workflow_instance_id, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
		RETURNING id
	`,
		l.ApplicationNo, l.EmployeeID, l.LeaveTypeID, l.StartDate, l.EndDate, l.Days,
		l.Reason, l.Status, l.ApproverID, l.WorkflowInstanceID, l.CreatedBy,
	).Scan(&id)
	return id, err
}

func (r *ERPOpsRepo) UpdateLeaveApplicationDecisionTx(ctx context.Context, tx *sql.Tx, id int64, status string, approverID *int64, wfInstID *int64, comment string) error {
	var decidedAt any
	if status == "approved" || status == "rejected" {
		decidedAt = time.Now()
	}
	res, err := r.exec(tx).ExecContext(ctx, `
		UPDATE erp_hr_leave_applications SET
			status = $1,
			approver_id = COALESCE($2, approver_id),
			workflow_instance_id = COALESCE($3, workflow_instance_id),
			decision_comment = CASE WHEN $4 <> '' THEN $4 ELSE decision_comment END,
			decided_at = COALESCE($5, decided_at),
			updated_at = NOW()
		WHERE id = $6
	`, status, approverID, wfInstID, comment, decidedAt, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPOpsRepo) DeleteLeaveApplication(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_hr_leave_applications WHERE id = $1 AND status IN ('draft','cancelled','rejected')`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPOpsRepo) GetEmployeeLeaveBalances(employeeID int64, year int) ([]model.ERPHRLeaveBalance, error) {
	rows, err := r.db.Query(`
		SELECT lt.id, lt.code, lt.name, lt.annual_quota_days,
		       COALESCE(SUM(la.days) FILTER (WHERE la.status = 'approved'), 0),
		       COALESCE(SUM(la.days) FILTER (WHERE la.status = 'pending_approval'), 0)
		FROM erp_hr_leave_types lt
		LEFT JOIN erp_hr_leave_applications la
		       ON la.leave_type_id = lt.id
		      AND la.employee_id = $1
		      AND EXTRACT(YEAR FROM la.start_date) = $2
		WHERE lt.enabled = TRUE
		GROUP BY lt.id, lt.code, lt.name, lt.annual_quota_days
		ORDER BY lt.id ASC
	`, employeeID, year)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := make([]model.ERPHRLeaveBalance, 0)
	for rows.Next() {
		var b model.ERPHRLeaveBalance
		if err := rows.Scan(&b.LeaveTypeID, &b.LeaveTypeCode, &b.LeaveTypeName, &b.AnnualQuotaDays, &b.UsedDays, &b.PendingDays); err != nil {
			return nil, err
		}
		if b.AnnualQuotaDays > 0 {
			rem := b.AnnualQuotaDays - b.UsedDays - b.PendingDays
			if rem < 0 {
				rem = 0
			}
			b.RemainingDays = rem
		}
		list = append(list, b)
	}
	return list, rows.Err()
}

// ============================================================================
// Attendance & HR Dashboard
// ============================================================================

func scanAttendance(scanner interface{ Scan(...any) error }) (*model.ERPHRAttendance, error) {
	var a model.ERPHRAttendance
	var workDate, checkIn, checkOut sql.NullTime
	var leaveAppID sql.NullInt64
	if err := scanner.Scan(
		&a.ID, &a.EmployeeID, &a.EmployeeNo, &a.EmployeeName, &a.DepartmentName,
		&workDate, &checkIn, &checkOut, &a.WorkHours, &a.Status,
		&leaveAppID, &a.Note, &a.CreatedAt, &a.UpdatedAt,
	); err != nil {
		return nil, err
	}
	a.WorkDate = opsFormatNullDate(workDate)
	a.CheckInAt = opsNullTimePtr(checkIn)
	a.CheckOutAt = opsNullTimePtr(checkOut)
	a.LeaveApplicationID = opsNullInt64Ptr(leaveAppID)
	return &a, nil
}

const attendanceSelectSQL = `
	SELECT a.id, a.employee_id, COALESCE(e.employee_no,''), COALESCE(e.full_name,''), COALESCE(d.name,''),
	       a.work_date, a.check_in_at, a.check_out_at, a.work_hours, a.status,
	       a.leave_application_id, a.note, a.created_at, a.updated_at
	FROM erp_hr_attendance a
	LEFT JOIN erp_hr_employees e ON e.id = a.employee_id
	LEFT JOIN departments d ON d.id = e.department_id
`

func (r *ERPOpsRepo) ListAttendance(f model.ERPHRAttendanceFilter) ([]model.ERPHRAttendance, int64, error) {
	where := []string{"1=1"}
	args := []any{}
	idx := 1

	if f.EmployeeID > 0 {
		where = append(where, fmt.Sprintf("a.employee_id = $%d", idx))
		args = append(args, f.EmployeeID)
		idx++
	}
	if f.DepartmentID > 0 {
		where = append(where, fmt.Sprintf("e.department_id = $%d", idx))
		args = append(args, f.DepartmentID)
		idx++
	}
	if f.Month != "" {
		where = append(where, fmt.Sprintf("to_char(a.work_date, 'YYYY-MM') = $%d", idx))
		args = append(args, f.Month)
		idx++
	}
	if f.Status != "" {
		where = append(where, fmt.Sprintf("a.status = $%d", idx))
		args = append(args, f.Status)
		idx++
	}
	whereSQL := strings.Join(where, " AND ")

	var total int64
	if err := r.db.QueryRow(`SELECT COUNT(*) FROM erp_hr_attendance a LEFT JOIN erp_hr_employees e ON e.id = a.employee_id WHERE `+whereSQL, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	page, size := f.Page, f.Size
	if page <= 0 {
		page = 1
	}
	if size <= 0 || size > 500 {
		size = 100
	}
	args = append(args, size, (page-1)*size)

	rows, err := r.db.Query(attendanceSelectSQL+` WHERE `+whereSQL+fmt.Sprintf(` ORDER BY a.work_date DESC, a.employee_id ASC LIMIT $%d OFFSET $%d`, idx, idx+1), args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	list := make([]model.ERPHRAttendance, 0)
	for rows.Next() {
		item, err := scanAttendance(rows)
		if err != nil {
			return nil, 0, err
		}
		list = append(list, *item)
	}
	return list, total, rows.Err()
}

func (r *ERPOpsRepo) GetAttendanceByEmployeeDateTx(ctx context.Context, tx *sql.Tx, employeeID int64, workDate string) (*model.ERPHRAttendance, error) {
	a, err := scanAttendance(r.exec(tx).QueryRowContext(ctx, attendanceSelectSQL+` WHERE a.employee_id = $1 AND a.work_date = $2::DATE`, employeeID, workDate))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return a, err
}

func (r *ERPOpsRepo) UpsertAttendanceCheckInTx(ctx context.Context, tx *sql.Tx, employeeID int64, workDate string, checkIn time.Time, status, note string, actorID int64) (int64, error) {
	var id int64
	err := r.exec(tx).QueryRowContext(ctx, `
		INSERT INTO erp_hr_attendance (employee_id, work_date, check_in_at, status, note, created_by)
		VALUES ($1, $2::DATE, $3, $4, $5, $6)
		ON CONFLICT (employee_id, work_date) DO UPDATE SET
			check_in_at = COALESCE(erp_hr_attendance.check_in_at, EXCLUDED.check_in_at),
			status = CASE WHEN erp_hr_attendance.status = 'leave' THEN 'leave' ELSE EXCLUDED.status END,
			note = CASE WHEN EXCLUDED.note <> '' THEN EXCLUDED.note ELSE erp_hr_attendance.note END,
			updated_at = NOW()
		RETURNING id
	`, employeeID, workDate, checkIn, status, note, actorID).Scan(&id)
	return id, err
}

func (r *ERPOpsRepo) UpdateAttendanceCheckOutTx(ctx context.Context, tx *sql.Tx, id int64, checkOut time.Time, workHours float64, status, note string) error {
	_, err := r.exec(tx).ExecContext(ctx, `
		UPDATE erp_hr_attendance SET
			check_out_at = $1,
			work_hours = $2,
			status = $3,
			note = CASE WHEN $4 <> '' THEN $4 ELSE note END,
			updated_at = NOW()
		WHERE id = $5
	`, checkOut, workHours, status, note, id)
	return err
}

func (r *ERPOpsRepo) MarkAttendanceLeaveRangeTx(ctx context.Context, tx *sql.Tx, employeeID, leaveAppID int64, startDate, endDate, note string, actorID int64) error {
	_, err := r.exec(tx).ExecContext(ctx, `
		INSERT INTO erp_hr_attendance (employee_id, work_date, status, leave_application_id, note, created_by)
		SELECT $1, d::DATE, 'leave', $2, $5, $6
		FROM generate_series($3::DATE, $4::DATE, INTERVAL '1 day') AS d
		ON CONFLICT (employee_id, work_date) DO UPDATE SET
			status = 'leave',
			leave_application_id = EXCLUDED.leave_application_id,
			note = EXCLUDED.note,
			updated_at = NOW()
	`, employeeID, leaveAppID, startDate, endDate, note, actorID)
	return err
}

func (r *ERPOpsRepo) GetAttendanceMonthlySummary(month string, departmentID int64) (*model.ERPHRAttendanceMonthlySummary, error) {
	where := "e.status <> 'resigned'"
	args := []any{month}
	if departmentID > 0 {
		where += " AND e.department_id = $2"
		args = append(args, departmentID)
	}
	rows, err := r.db.Query(`
		SELECT e.id, e.employee_no, e.full_name, COALESCE(d.name,''),
		       COUNT(a.id) FILTER (WHERE a.status = 'present'),
		       COUNT(a.id) FILTER (WHERE a.status = 'late'),
		       COUNT(a.id) FILTER (WHERE a.status = 'early_leave'),
		       COUNT(a.id) FILTER (WHERE a.status = 'leave'),
		       COUNT(a.id) FILTER (WHERE a.status = 'remote'),
		       COUNT(a.id) FILTER (WHERE a.status = 'absent'),
		       COALESCE(SUM(a.work_hours), 0),
		       COUNT(a.id) FILTER (WHERE a.status IN ('present','late','early_leave','remote'))
		FROM erp_hr_employees e
		LEFT JOIN departments d ON d.id = e.department_id
		LEFT JOIN erp_hr_attendance a ON a.employee_id = e.id AND to_char(a.work_date, 'YYYY-MM') = $1
		WHERE `+where+`
		GROUP BY e.id, e.employee_no, e.full_name, d.name
		ORDER BY e.id ASC
	`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := &model.ERPHRAttendanceMonthlySummary{Month: month, Items: []model.ERPHRAttendanceMonthlySummaryItem{}}
	for rows.Next() {
		var item model.ERPHRAttendanceMonthlySummaryItem
		if err := rows.Scan(
			&item.EmployeeID, &item.EmployeeNo, &item.EmployeeName, &item.DepartmentName,
			&item.PresentDays, &item.LateDays, &item.EarlyLeaveDays, &item.LeaveDays,
			&item.RemoteDays, &item.AbsentDays, &item.TotalWorkHours, &item.AttendanceDays,
		); err != nil {
			return nil, err
		}
		out.Items = append(out.Items, item)
	}
	return out, rows.Err()
}

func (r *ERPOpsRepo) GetHRDashboard(ctx context.Context) (*model.ERPHRDashboard, error) {
	var d model.ERPHRDashboard
	if err := r.db.QueryRowContext(ctx, `
		SELECT
			COUNT(*),
			COUNT(*) FILTER (WHERE status = 'active'),
			COUNT(*) FILTER (WHERE status = 'probation')
		FROM erp_hr_employees
	`).Scan(&d.TotalEmployees, &d.ActiveEmployees, &d.ProbationCount); err != nil {
		return nil, err
	}
	_ = r.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM erp_hr_leave_applications WHERE status = 'pending_approval'`).Scan(&d.PendingLeaves)
	_ = r.db.QueryRowContext(ctx, `
		SELECT
			COUNT(*) FILTER (WHERE status IN ('present','late','early_leave','remote')),
			COUNT(*) FILTER (WHERE status = 'leave')
		FROM erp_hr_attendance WHERE work_date = CURRENT_DATE
	`).Scan(&d.TodayCheckedIn, &d.TodayOnLeave)
	_ = r.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM departments`).Scan(&d.DepartmentCount)
	_ = r.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM erp_hr_designations WHERE enabled = TRUE`).Scan(&d.DesignationCount)
	return &d, nil
}

// ============================================================================
// 4. Fixed Assets, Depreciation Schedules, Movements & Maintenance
// ============================================================================

func scanAssetCategory(scanner interface{ Scan(...any) error }) (*model.ERPAssetCategory, error) {
	var c model.ERPAssetCategory
	var assetAccID, accumAccID, expAccID sql.NullInt64
	if err := scanner.Scan(
		&c.ID, &c.Code, &c.Name, &c.DepreciationMethod, &c.UsefulLifeMonths, &c.SalvageRatePct,
		&assetAccID, &accumAccID, &expAccID,
		&c.AssetAccountCode, &c.AccumDeprAccountCode, &c.DeprExpenseAccountCode,
		&c.Enabled, &c.Description, &c.CreatedAt, &c.UpdatedAt,
	); err != nil {
		return nil, err
	}
	c.AssetAccountID = opsNullInt64Ptr(assetAccID)
	c.AccumDeprAccountID = opsNullInt64Ptr(accumAccID)
	c.DeprExpenseAccountID = opsNullInt64Ptr(expAccID)
	return &c, nil
}

const assetCatSelectCols = `
	id, code, name, depreciation_method, useful_life_months, salvage_rate_pct,
	asset_account_id, accum_depr_account_id, depr_expense_account_id,
	asset_account_code, accum_depr_account_code, depr_expense_account_code,
	enabled, description, created_at, updated_at
`

func (r *ERPOpsRepo) ListAssetCategories(enabledOnly bool) ([]model.ERPAssetCategory, error) {
	q := `SELECT ` + assetCatSelectCols + ` FROM erp_asset_categories`
	if enabledOnly {
		q += ` WHERE enabled = TRUE`
	}
	q += ` ORDER BY id ASC`
	rows, err := r.db.Query(q)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := make([]model.ERPAssetCategory, 0)
	for rows.Next() {
		item, err := scanAssetCategory(rows)
		if err != nil {
			return nil, err
		}
		list = append(list, *item)
	}
	return list, rows.Err()
}

func (r *ERPOpsRepo) GetAssetCategory(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPAssetCategory, error) {
	return scanAssetCategory(r.exec(tx).QueryRowContext(ctx, `SELECT `+assetCatSelectCols+` FROM erp_asset_categories WHERE id = $1`, id))
}

func (r *ERPOpsRepo) CreateAssetCategory(c *model.ERPAssetCategory) (*model.ERPAssetCategory, error) {
	err := r.db.QueryRow(`
		INSERT INTO erp_asset_categories (
			code, name, depreciation_method, useful_life_months, salvage_rate_pct,
			asset_account_id, accum_depr_account_id, depr_expense_account_id,
			asset_account_code, accum_depr_account_code, depr_expense_account_code,
			enabled, description
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
		RETURNING id, created_at, updated_at
	`,
		c.Code, c.Name, c.DepreciationMethod, c.UsefulLifeMonths, c.SalvageRatePct,
		c.AssetAccountID, c.AccumDeprAccountID, c.DeprExpenseAccountID,
		c.AssetAccountCode, c.AccumDeprAccountCode, c.DeprExpenseAccountCode,
		c.Enabled, c.Description,
	).Scan(&c.ID, &c.CreatedAt, &c.UpdatedAt)
	return c, err
}

func (r *ERPOpsRepo) UpdateAssetCategory(id int64, c *model.ERPAssetCategory) (*model.ERPAssetCategory, error) {
	err := r.db.QueryRow(`
		UPDATE erp_asset_categories SET
			code=$1, name=$2, depreciation_method=$3, useful_life_months=$4, salvage_rate_pct=$5,
			asset_account_id=$6, accum_depr_account_id=$7, depr_expense_account_id=$8,
			asset_account_code=$9, accum_depr_account_code=$10, depr_expense_account_code=$11,
			enabled=$12, description=$13, updated_at=NOW()
		WHERE id=$14
		RETURNING id, created_at, updated_at
	`,
		c.Code, c.Name, c.DepreciationMethod, c.UsefulLifeMonths, c.SalvageRatePct,
		c.AssetAccountID, c.AccumDeprAccountID, c.DeprExpenseAccountID,
		c.AssetAccountCode, c.AccumDeprAccountCode, c.DeprExpenseAccountCode,
		c.Enabled, c.Description, id,
	).Scan(&c.ID, &c.CreatedAt, &c.UpdatedAt)
	return c, err
}

func (r *ERPOpsRepo) DeleteAssetCategory(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_asset_categories WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func scanAsset(scanner interface{ Scan(...any) error }) (*model.ERPAsset, error) {
	var a model.ERPAsset
	var deptID, ccID, custodianID, supID, apBillID, createdBy sql.NullInt64
	var purchDate, availDate, dispDate, activatedAt sql.NullTime
	var dispAmt sql.NullFloat64
	var customRaw []byte

	if err := scanner.Scan(
		&a.ID, &a.AssetNo, &a.Name, &a.CategoryID, &a.CategoryName,
		&purchDate, &availDate, &a.PurchaseAmount, &a.SalvageValue,
		&a.OpeningAccumDepr, &a.AccumDepr, &a.NetBookValue,
		&a.DepreciationMethod, &a.UsefulLifeMonths, &a.Location,
		&deptID, &a.DepartmentName, &ccID, &custodianID, &a.CustodianName,
		&supID, &a.SupplierName, &apBillID, &a.SerialNo, &a.Status,
		&dispDate, &dispAmt, &customRaw, &a.Notes,
		&createdBy, &activatedAt, &a.CreatedAt, &a.UpdatedAt,
	); err != nil {
		return nil, err
	}
	a.PurchaseDate = opsFormatNullDate(purchDate)
	a.AvailableDate = opsFormatNullDate(availDate)
	a.DisposalDate = opsFormatNullDate(dispDate)
	a.DepartmentID = opsNullInt64Ptr(deptID)
	a.CostCenterID = opsNullInt64Ptr(ccID)
	a.CustodianUserID = opsNullInt64Ptr(custodianID)
	a.SupplierID = opsNullInt64Ptr(supID)
	a.APBillID = opsNullInt64Ptr(apBillID)
	a.CreatedBy = opsNullInt64Ptr(createdBy)
	a.DisposalAmount = opsNullFloat64Ptr(dispAmt)
	a.ActivatedAt = opsNullTimePtr(activatedAt)
	a.CustomFields = map[string]any{}
	if len(customRaw) > 0 {
		_ = json.Unmarshal(customRaw, &a.CustomFields)
	}
	return &a, nil
}

const assetSelectSQL = `
	SELECT a.id, a.asset_no, a.name, a.category_id, COALESCE(c.name,''),
	       a.purchase_date, a.available_date, a.purchase_amount, a.salvage_value,
	       a.opening_accum_depr, a.accum_depr, a.net_book_value,
	       a.depreciation_method, a.useful_life_months, a.location,
	       a.department_id, COALESCE(d.name,''), a.cost_center_id, a.custodian_user_id, COALESCE(u.username,''),
	       a.supplier_id, COALESCE(sup.name,''), a.ap_bill_id, a.serial_no, a.status,
	       a.disposal_date, a.disposal_amount, COALESCE(a.custom_fields, '{}'::jsonb), a.notes,
	       a.created_by, a.activated_at, a.created_at, a.updated_at
	FROM erp_assets a
	LEFT JOIN erp_asset_categories c ON c.id = a.category_id
	LEFT JOIN departments d ON d.id = a.department_id
	LEFT JOIN users u ON u.id = a.custodian_user_id
	LEFT JOIN trade_suppliers sup ON sup.id = a.supplier_id
`

func (r *ERPOpsRepo) ListAssets(f model.ERPAssetFilter) ([]model.ERPAsset, int64, error) {
	where := []string{"1=1"}
	args := []any{}
	idx := 1

	if q := strings.TrimSpace(f.Search); q != "" {
		where = append(where, fmt.Sprintf("(a.asset_no ILIKE $%d OR a.name ILIKE $%d OR a.serial_no ILIKE $%d OR a.location ILIKE $%d)", idx, idx, idx, idx))
		args = append(args, "%"+q+"%")
		idx++
	}
	if f.Status != "" {
		where = append(where, fmt.Sprintf("a.status = $%d", idx))
		args = append(args, f.Status)
		idx++
	}
	if f.CategoryID > 0 {
		where = append(where, fmt.Sprintf("a.category_id = $%d", idx))
		args = append(args, f.CategoryID)
		idx++
	}
	if f.DepartmentID > 0 {
		where = append(where, fmt.Sprintf("a.department_id = $%d", idx))
		args = append(args, f.DepartmentID)
		idx++
	}
	if f.CustodianUserID > 0 {
		where = append(where, fmt.Sprintf("a.custodian_user_id = $%d", idx))
		args = append(args, f.CustodianUserID)
		idx++
	}
	whereSQL := strings.Join(where, " AND ")

	var total int64
	if err := r.db.QueryRow(`SELECT COUNT(*) FROM erp_assets a WHERE `+whereSQL, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	page, size := f.Page, f.Size
	if page <= 0 {
		page = 1
	}
	if size <= 0 || size > 200 {
		size = 50
	}
	args = append(args, size, (page-1)*size)

	rows, err := r.db.Query(assetSelectSQL+` WHERE `+whereSQL+fmt.Sprintf(` ORDER BY a.updated_at DESC, a.id DESC LIMIT $%d OFFSET $%d`, idx, idx+1), args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	list := make([]model.ERPAsset, 0)
	for rows.Next() {
		item, err := scanAsset(rows)
		if err != nil {
			return nil, 0, err
		}
		list = append(list, *item)
	}
	return list, total, rows.Err()
}

func (r *ERPOpsRepo) GetAsset(ctx context.Context, tx *sql.Tx, id int64) (*model.ERPAsset, error) {
	return scanAsset(r.exec(tx).QueryRowContext(ctx, assetSelectSQL+` WHERE a.id = $1`, id))
}

func (r *ERPOpsRepo) CreateAssetTx(ctx context.Context, tx *sql.Tx, a *model.ERPAsset) (int64, error) {
	var id int64
	err := r.exec(tx).QueryRowContext(ctx, `
		INSERT INTO erp_assets (
			asset_no, name, category_id, purchase_date, available_date,
			purchase_amount, salvage_value, opening_accum_depr, accum_depr, net_book_value,
			depreciation_method, useful_life_months, location, department_id, cost_center_id,
			custodian_user_id, supplier_id, ap_bill_id, serial_no, status,
			custom_fields, notes, created_by
		) VALUES (
			$1,$2,$3,$4,$5,
			$6,$7,$8,$9,$10,
			$11,$12,$13,$14,$15,
			$16,$17,$18,$19,$20,
			$21,$22,$23
		) RETURNING id
	`,
		a.AssetNo, a.Name, a.CategoryID, a.PurchaseDate, a.AvailableDate,
		a.PurchaseAmount, a.SalvageValue, a.OpeningAccumDepr, a.AccumDepr, a.NetBookValue,
		a.DepreciationMethod, a.UsefulLifeMonths, a.Location, a.DepartmentID, a.CostCenterID,
		a.CustodianUserID, a.SupplierID, a.APBillID, a.SerialNo, a.Status,
		opsMarshalJSON(a.CustomFields, "{}"), a.Notes, a.CreatedBy,
	).Scan(&id)
	return id, err
}

func (r *ERPOpsRepo) UpdateAsset(id int64, a *model.ERPAsset) error {
	res, err := r.db.Exec(`
		UPDATE erp_assets SET
			name=$1, category_id=$2, purchase_date=$3, available_date=$4,
			purchase_amount=$5, salvage_value=$6, opening_accum_depr=$7, accum_depr=$8, net_book_value=$9,
			depreciation_method=$10, useful_life_months=$11, location=$12, department_id=$13, cost_center_id=$14,
			custodian_user_id=$15, supplier_id=$16, ap_bill_id=$17, serial_no=$18,
			custom_fields=$19, notes=$20, updated_at=NOW()
		WHERE id=$21
	`,
		a.Name, a.CategoryID, a.PurchaseDate, a.AvailableDate,
		a.PurchaseAmount, a.SalvageValue, a.OpeningAccumDepr, a.AccumDepr, a.NetBookValue,
		a.DepreciationMethod, a.UsefulLifeMonths, a.Location, a.DepartmentID, a.CostCenterID,
		a.CustodianUserID, a.SupplierID, a.APBillID, a.SerialNo,
		opsMarshalJSON(a.CustomFields, "{}"), a.Notes, id,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPOpsRepo) DeleteAsset(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_assets WHERE id = $1 AND status = 'draft'`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPOpsRepo) ActivateAssetAndReplaceSchedulesTx(ctx context.Context, tx *sql.Tx, assetID int64, schedules []model.ERPAssetDepreciationSchedule) error {
	if _, err := r.exec(tx).ExecContext(ctx, `
		UPDATE erp_assets SET status = 'active', activated_at = NOW(), updated_at = NOW()
		WHERE id = $1 AND status = 'draft'
	`, assetID); err != nil {
		return err
	}
	if _, err := r.exec(tx).ExecContext(ctx, `DELETE FROM erp_asset_depreciation_schedules WHERE asset_id = $1 AND status = 'scheduled'`, assetID); err != nil {
		return err
	}
	for _, s := range schedules {
		if _, err := r.exec(tx).ExecContext(ctx, `
			INSERT INTO erp_asset_depreciation_schedules (
				asset_id, period_no, schedule_date, period, depr_amount, accum_depr_after, net_value_after, status
			) VALUES ($1,$2,$3,$4,$5,$6,$7,'scheduled')
		`, assetID, s.PeriodNo, s.ScheduleDate, s.Period, s.DeprAmount, s.AccumDeprAfter, s.NetValueAfter); err != nil {
			return err
		}
	}
	return nil
}

func (r *ERPOpsRepo) ListAssetDepreciationSchedules(ctx context.Context, tx *sql.Tx, assetID int64, period, status string) ([]model.ERPAssetDepreciationSchedule, error) {
	where := []string{"1=1"}
	args := []any{}
	idx := 1
	if assetID > 0 {
		where = append(where, fmt.Sprintf("s.asset_id = $%d", idx))
		args = append(args, assetID)
		idx++
	}
	if period != "" {
		where = append(where, fmt.Sprintf("s.period = $%d", idx))
		args = append(args, period)
		idx++
	}
	if status != "" {
		where = append(where, fmt.Sprintf("s.status = $%d", idx))
		args = append(args, status)
		idx++
	}
	rows, err := r.exec(tx).QueryContext(ctx, `
		SELECT s.id, s.asset_id, COALESCE(a.asset_no,''), COALESCE(a.name,''),
		       s.period_no, s.schedule_date, s.period, s.depr_amount, s.accum_depr_after, s.net_value_after,
		       s.status, s.journal_entry_id, s.posted_at, s.created_at
		FROM erp_asset_depreciation_schedules s
		LEFT JOIN erp_assets a ON a.id = s.asset_id
		WHERE `+strings.Join(where, " AND ")+`
		ORDER BY s.asset_id ASC, s.period_no ASC
	`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := make([]model.ERPAssetDepreciationSchedule, 0)
	for rows.Next() {
		var s model.ERPAssetDepreciationSchedule
		var schedDate, postedAt sql.NullTime
		var jeID sql.NullInt64
		if err := rows.Scan(
			&s.ID, &s.AssetID, &s.AssetNo, &s.AssetName,
			&s.PeriodNo, &schedDate, &s.Period, &s.DeprAmount, &s.AccumDeprAfter, &s.NetValueAfter,
			&s.Status, &jeID, &postedAt, &s.CreatedAt,
		); err != nil {
			return nil, err
		}
		s.ScheduleDate = opsFormatNullDate(schedDate)
		s.JournalEntryID = opsNullInt64Ptr(jeID)
		s.PostedAt = opsNullTimePtr(postedAt)
		list = append(list, s)
	}
	return list, rows.Err()
}

type DueDepreciationRow struct {
	Schedule               model.ERPAssetDepreciationSchedule
	CostCenterID           *int64
	SalvageValue           float64
	AccumDeprAccountID     *int64
	DeprExpenseAccountID   *int64
	AccumDeprAccountCode   string
	DeprExpenseAccountCode string
}

func (r *ERPOpsRepo) ListDueDepreciationSchedulesForUpdateTx(ctx context.Context, tx *sql.Tx, period string) ([]DueDepreciationRow, error) {
	rows, err := r.exec(tx).QueryContext(ctx, `
		SELECT s.id, s.asset_id, a.asset_no, a.name,
		       s.period_no, s.schedule_date, s.period, s.depr_amount, s.accum_depr_after, s.net_value_after,
		       s.status, s.created_at,
		       a.cost_center_id, a.salvage_value,
		       c.accum_depr_account_id, c.depr_expense_account_id,
		       c.accum_depr_account_code, c.depr_expense_account_code
		FROM erp_asset_depreciation_schedules s
		JOIN erp_assets a ON a.id = s.asset_id
		JOIN erp_asset_categories c ON c.id = a.category_id
		WHERE s.period = $1
		  AND s.status = 'scheduled'
		  AND a.status IN ('active', 'in_maintenance')
		ORDER BY s.asset_id ASC, s.period_no ASC
		FOR UPDATE OF s, a
	`, period)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]DueDepreciationRow, 0)
	for rows.Next() {
		var row DueDepreciationRow
		var schedDate sql.NullTime
		var ccID, accumAccID, expAccID sql.NullInt64
		if err := rows.Scan(
			&row.Schedule.ID, &row.Schedule.AssetID, &row.Schedule.AssetNo, &row.Schedule.AssetName,
			&row.Schedule.PeriodNo, &schedDate, &row.Schedule.Period, &row.Schedule.DeprAmount,
			&row.Schedule.AccumDeprAfter, &row.Schedule.NetValueAfter,
			&row.Schedule.Status, &row.Schedule.CreatedAt,
			&ccID, &row.SalvageValue,
			&accumAccID, &expAccID,
			&row.AccumDeprAccountCode, &row.DeprExpenseAccountCode,
		); err != nil {
			return nil, err
		}
		row.Schedule.ScheduleDate = opsFormatNullDate(schedDate)
		row.CostCenterID = opsNullInt64Ptr(ccID)
		row.AccumDeprAccountID = opsNullInt64Ptr(accumAccID)
		row.DeprExpenseAccountID = opsNullInt64Ptr(expAccID)
		list = append(list, row)
	}
	return list, rows.Err()
}

func (r *ERPOpsRepo) MarkDepreciationPostedTx(ctx context.Context, tx *sql.Tx, scheduleID, assetID int64, journalID *int64, accumAfter, netAfter, salvageValue float64) error {
	if _, err := r.exec(tx).ExecContext(ctx, `
		UPDATE erp_asset_depreciation_schedules SET
			status = 'posted', journal_entry_id = $1, posted_at = NOW()
		WHERE id = $2
	`, journalID, scheduleID); err != nil {
		return err
	}

	var remaining int
	if err := r.exec(tx).QueryRowContext(ctx, `
		SELECT COUNT(*) FROM erp_asset_depreciation_schedules WHERE asset_id = $1 AND status = 'scheduled'
	`, assetID).Scan(&remaining); err != nil {
		return err
	}

	nextStatus := "active"
	if remaining == 0 || netAfter <= salvageValue+0.005 {
		nextStatus = "fully_depreciated"
	}
	_, err := r.exec(tx).ExecContext(ctx, `
		UPDATE erp_assets SET
			accum_depr = $1,
			net_book_value = $2,
			status = CASE WHEN status IN ('active','in_maintenance') AND $3 = 'fully_depreciated' THEN 'fully_depreciated' ELSE status END,
			updated_at = NOW()
		WHERE id = $4
	`, accumAfter, netAfter, nextStatus, assetID)
	return err
}

// ============================================================================
// Asset Movements & Maintenance & Dashboard
// ============================================================================

func (r *ERPOpsRepo) ListAssetMovements(assetID int64) ([]model.ERPAssetMovement, error) {
	where := "1=1"
	args := []any{}
	if assetID > 0 {
		where = "m.asset_id = $1"
		args = append(args, assetID)
	}
	rows, err := r.db.Query(`
		SELECT m.id, m.movement_no, m.asset_id, COALESCE(a.asset_no,''), COALESCE(a.name,''),
		       m.movement_type, m.movement_date, m.from_location, m.to_location,
		       m.from_department_id, COALESCE(fd.name,''), m.to_department_id, COALESCE(td.name,''),
		       m.from_custodian_id, COALESCE(fu.username,''), m.to_custodian_id, COALESCE(tu.username,''),
		       m.notes, m.created_by, m.created_at
		FROM erp_asset_movements m
		LEFT JOIN erp_assets a ON a.id = m.asset_id
		LEFT JOIN departments fd ON fd.id = m.from_department_id
		LEFT JOIN departments td ON td.id = m.to_department_id
		LEFT JOIN users fu ON fu.id = m.from_custodian_id
		LEFT JOIN users tu ON tu.id = m.to_custodian_id
		WHERE `+where+`
		ORDER BY m.movement_date DESC, m.id DESC
	`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := make([]model.ERPAssetMovement, 0)
	for rows.Next() {
		var m model.ERPAssetMovement
		var movDate sql.NullTime
		var fdID, tdID, fcID, tcID, createdBy sql.NullInt64
		if err := rows.Scan(
			&m.ID, &m.MovementNo, &m.AssetID, &m.AssetNo, &m.AssetName,
			&m.MovementType, &movDate, &m.FromLocation, &m.ToLocation,
			&fdID, &m.FromDepartmentName, &tdID, &m.ToDepartmentName,
			&fcID, &m.FromCustodianName, &tcID, &m.ToCustodianName,
			&m.Notes, &createdBy, &m.CreatedAt,
		); err != nil {
			return nil, err
		}
		m.MovementDate = opsFormatNullDate(movDate)
		m.FromDepartmentID = opsNullInt64Ptr(fdID)
		m.ToDepartmentID = opsNullInt64Ptr(tdID)
		m.FromCustodianID = opsNullInt64Ptr(fcID)
		m.ToCustodianID = opsNullInt64Ptr(tcID)
		m.CreatedBy = opsNullInt64Ptr(createdBy)
		list = append(list, m)
	}
	return list, rows.Err()
}

func (r *ERPOpsRepo) CreateAssetMovementTx(ctx context.Context, tx *sql.Tx, m *model.ERPAssetMovement) (int64, error) {
	var id int64
	if err := r.exec(tx).QueryRowContext(ctx, `
		INSERT INTO erp_asset_movements (
			movement_no, asset_id, movement_type, movement_date,
			from_location, to_location, from_department_id, to_department_id,
			from_custodian_id, to_custodian_id, notes, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
		RETURNING id
	`,
		m.MovementNo, m.AssetID, m.MovementType, m.MovementDate,
		m.FromLocation, m.ToLocation, m.FromDepartmentID, m.ToDepartmentID,
		m.FromCustodianID, m.ToCustodianID, m.Notes, m.CreatedBy,
	).Scan(&id); err != nil {
		return 0, err
	}

	// Update current asset custody/location atomically
	_, err := r.exec(tx).ExecContext(ctx, `
		UPDATE erp_assets SET
			location = $1, department_id = $2, custodian_user_id = $3, updated_at = NOW()
		WHERE id = $4
	`, m.ToLocation, m.ToDepartmentID, m.ToCustodianID, m.AssetID)
	return id, err
}

func (r *ERPOpsRepo) ListAssetMaintenance(assetID int64, status string) ([]model.ERPAssetMaintenance, error) {
	where := []string{"1=1"}
	args := []any{}
	idx := 1
	if assetID > 0 {
		where = append(where, fmt.Sprintf("am.asset_id = $%d", idx))
		args = append(args, assetID)
		idx++
	}
	if status != "" {
		where = append(where, fmt.Sprintf("am.status = $%d", idx))
		args = append(args, status)
		idx++
	}
	rows, err := r.db.Query(`
		SELECT am.id, am.asset_id, COALESCE(a.asset_no,''), COALESCE(a.name,''),
		       am.maintenance_type, am.title, am.scheduled_date, am.completed_date,
		       am.cost_amount, am.currency, am.vendor_name, am.assignee_id, COALESCE(u.username,''),
		       am.status, am.notes, am.created_by, am.created_at, am.updated_at
		FROM erp_asset_maintenance am
		LEFT JOIN erp_assets a ON a.id = am.asset_id
		LEFT JOIN users u ON u.id = am.assignee_id
		WHERE `+strings.Join(where, " AND ")+`
		ORDER BY am.updated_at DESC, am.id DESC
	`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := make([]model.ERPAssetMaintenance, 0)
	for rows.Next() {
		var m model.ERPAssetMaintenance
		var schedDate, compDate sql.NullTime
		var assigneeID, createdBy sql.NullInt64
		if err := rows.Scan(
			&m.ID, &m.AssetID, &m.AssetNo, &m.AssetName,
			&m.MaintenanceType, &m.Title, &schedDate, &compDate,
			&m.CostAmount, &m.Currency, &m.VendorName, &assigneeID, &m.AssigneeName,
			&m.Status, &m.Notes, &createdBy, &m.CreatedAt, &m.UpdatedAt,
		); err != nil {
			return nil, err
		}
		m.ScheduledDate = opsFormatNullDate(schedDate)
		m.CompletedDate = opsFormatNullDate(compDate)
		m.AssigneeID = opsNullInt64Ptr(assigneeID)
		m.CreatedBy = opsNullInt64Ptr(createdBy)
		list = append(list, m)
	}
	return list, rows.Err()
}

func (r *ERPOpsRepo) CreateAssetMaintenanceTx(ctx context.Context, tx *sql.Tx, m *model.ERPAssetMaintenance) (int64, error) {
	var id int64
	if err := r.exec(tx).QueryRowContext(ctx, `
		INSERT INTO erp_asset_maintenance (
			asset_id, maintenance_type, title, scheduled_date, completed_date,
			cost_amount, currency, vendor_name, assignee_id, status, notes, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
		RETURNING id
	`,
		m.AssetID, m.MaintenanceType, m.Title, opsNullDateStr(m.ScheduledDate), opsNullDateStr(m.CompletedDate),
		m.CostAmount, m.Currency, m.VendorName, m.AssigneeID, m.Status, m.Notes, m.CreatedBy,
	).Scan(&id); err != nil {
		return 0, err
	}
	if m.Status == "in_progress" {
		_, _ = r.exec(tx).ExecContext(ctx, `UPDATE erp_assets SET status = 'in_maintenance', updated_at = NOW() WHERE id = $1 AND status = 'active'`, m.AssetID)
	}
	return id, nil
}

func (r *ERPOpsRepo) UpdateAssetMaintenanceTx(ctx context.Context, tx *sql.Tx, id int64, m *model.ERPAssetMaintenance) error {
	res, err := r.exec(tx).ExecContext(ctx, `
		UPDATE erp_asset_maintenance SET
			maintenance_type=$1, title=$2, scheduled_date=$3, completed_date=$4,
			cost_amount=$5, currency=$6, vendor_name=$7, assignee_id=$8,
			status=$9, notes=$10, updated_at=NOW()
		WHERE id=$11
	`,
		m.MaintenanceType, m.Title, opsNullDateStr(m.ScheduledDate), opsNullDateStr(m.CompletedDate),
		m.CostAmount, m.Currency, m.VendorName, m.AssigneeID,
		m.Status, m.Notes, id,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	if m.Status == "in_progress" {
		_, _ = r.exec(tx).ExecContext(ctx, `UPDATE erp_assets SET status = 'in_maintenance', updated_at = NOW() WHERE id = $1 AND status = 'active'`, m.AssetID)
	} else if m.Status == "completed" {
		_, _ = r.exec(tx).ExecContext(ctx, `UPDATE erp_assets SET status = 'active', updated_at = NOW() WHERE id = $1 AND status = 'in_maintenance'`, m.AssetID)
	}
	return nil
}

func (r *ERPOpsRepo) DeleteAssetMaintenance(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_asset_maintenance WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPOpsRepo) GetAssetDashboard(ctx context.Context, currentPeriod string) (*model.ERPAssetDashboard, error) {
	var d model.ERPAssetDashboard
	if err := r.db.QueryRowContext(ctx, `
		SELECT
			COUNT(*),
			COUNT(*) FILTER (WHERE status = 'active'),
			COUNT(*) FILTER (WHERE status = 'in_maintenance'),
			COUNT(*) FILTER (WHERE status = 'fully_depreciated'),
			COALESCE(SUM(purchase_amount) FILTER (WHERE status NOT IN ('disposed','scrapped')), 0),
			COALESCE(SUM(accum_depr) FILTER (WHERE status NOT IN ('disposed','scrapped')), 0),
			COALESCE(SUM(net_book_value) FILTER (WHERE status NOT IN ('disposed','scrapped')), 0)
		FROM erp_assets
	`).Scan(
		&d.TotalAssets, &d.ActiveAssets, &d.InMaintenanceAssets, &d.FullyDepreciatedAssets,
		&d.TotalOriginalValue, &d.TotalAccumDepr, &d.TotalNetBookValue,
	); err != nil {
		return nil, err
	}

	_ = r.db.QueryRowContext(ctx, `
		SELECT COALESCE(SUM(s.depr_amount), 0), COUNT(*)
		FROM erp_asset_depreciation_schedules s
		JOIN erp_assets a ON a.id = s.asset_id
		WHERE s.period = $1 AND s.status = 'scheduled' AND a.status IN ('active','in_maintenance')
	`, currentPeriod).Scan(&d.CurrentMonthDueDepr, &d.CurrentMonthDueCount)

	return &d, nil
}
