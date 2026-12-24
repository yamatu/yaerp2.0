package repo

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"time"

	"github.com/lib/pq"
	"yaerp/internal/model"
)

type SheetRepo struct {
	db *sql.DB
}

func NewSheetRepo(db *sql.DB) *SheetRepo {
	return &SheetRepo{db: db}
}

// ---------------------------------------------------------------------------
// Workbook CRUD
// ---------------------------------------------------------------------------

func (r *SheetRepo) CreateWorkbook(wb *model.Workbook) error {
	now := time.Now()
	metadata := wb.Metadata
	if len(metadata) == 0 {
		metadata = json.RawMessage(`{}`)
	}
	status := wb.Status
	if status == 0 {
		status = 1
	}
	err := r.db.QueryRow(
		`INSERT INTO workbooks (name, description, owner_id, folder_id, metadata, is_template, status, created_at, updated_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
		 RETURNING id`,
		wb.Name, wb.Description, wb.OwnerID, wb.FolderID, metadata, wb.IsTemplate, status, now, now,
	).Scan(&wb.ID)
	if err != nil {
		return fmt.Errorf("create workbook: %w", err)
	}
	wb.Metadata = metadata
	wb.Status = status
	wb.CreatedAt = now
	wb.UpdatedAt = now
	return nil
}

func (r *SheetRepo) ListWorkbookNames(ownerID int64, folderID *int64) ([]string, error) {
	rows, err := r.db.Query(
		`SELECT name
		 FROM workbooks
		 WHERE owner_id = $1 AND folder_id IS NOT DISTINCT FROM $2 AND deleted_at IS NULL
		 ORDER BY id`,
		ownerID, folderID,
	)
	if err != nil {
		return nil, fmt.Errorf("list workbook names: %w", err)
	}
	defer rows.Close()

	names := make([]string, 0)
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return nil, fmt.Errorf("scan workbook name: %w", err)
		}
		names = append(names, name)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate workbook names: %w", err)
	}
	return names, nil
}

func (r *SheetRepo) DuplicateWorkbook(sourceWorkbookID int64, clone *model.Workbook, actorID int64) error {
	tx, err := r.db.Begin()
	if err != nil {
		return fmt.Errorf("begin duplicate workbook: %w", err)
	}
	defer tx.Rollback()

	var sourceExists int
	if err := tx.QueryRow(`SELECT 1 FROM workbooks WHERE id = $1 AND deleted_at IS NULL FOR SHARE`, sourceWorkbookID).Scan(&sourceExists); err != nil {
		if err == sql.ErrNoRows {
			return fmt.Errorf("workbook %d not found", sourceWorkbookID)
		}
		return fmt.Errorf("lock source workbook: %w", err)
	}

	now := time.Now()
	metadata := clone.Metadata
	if len(metadata) == 0 {
		metadata = json.RawMessage(`{}`)
	}
	status := clone.Status
	if status == 0 {
		status = 1
	}
	if err := tx.QueryRow(
		`INSERT INTO workbooks (name, description, owner_id, folder_id, metadata, is_template, status, created_at, updated_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)
		 RETURNING id`,
		clone.Name, clone.Description, clone.OwnerID, clone.FolderID, metadata, clone.IsTemplate, status, now,
	).Scan(&clone.ID); err != nil {
		return fmt.Errorf("create duplicated workbook: %w", err)
	}

	type sourceSheet struct {
		id        int64
		name      string
		sortOrder int
	}
	sourceRows, err := tx.Query(
		`SELECT id, name, sort_order
		 FROM sheets
		 WHERE workbook_id = $1
		 ORDER BY sort_order, id`,
		sourceWorkbookID,
	)
	if err != nil {
		return fmt.Errorf("list source workbook sheets: %w", err)
	}
	sourceSheets := make([]sourceSheet, 0)
	for sourceRows.Next() {
		var item sourceSheet
		if err := sourceRows.Scan(&item.id, &item.name, &item.sortOrder); err != nil {
			sourceRows.Close()
			return fmt.Errorf("scan source workbook sheet: %w", err)
		}
		sourceSheets = append(sourceSheets, item)
	}
	if err := sourceRows.Err(); err != nil {
		sourceRows.Close()
		return fmt.Errorf("iterate source workbook sheets: %w", err)
	}
	if err := sourceRows.Close(); err != nil {
		return fmt.Errorf("close source workbook sheets: %w", err)
	}

	for _, source := range sourceSheets {
		if _, err := duplicateSheetTx(tx, source.id, clone.ID, source.name, source.sortOrder, actorID, now); err != nil {
			return fmt.Errorf("duplicate sheet %d: %w", source.id, err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit duplicate workbook: %w", err)
	}
	clone.Metadata = metadata
	clone.Status = status
	clone.CreatedAt = now
	clone.UpdatedAt = now
	return nil
}

func (r *SheetRepo) GetWorkbook(id int64) (*model.Workbook, error) {
	var wb model.Workbook
	err := r.db.QueryRow(
		`SELECT w.id, w.name, w.description, w.owner_id, u.username, w.folder_id, w.metadata, w.is_template, w.status, w.created_at, w.updated_at
		 FROM workbooks w
		 LEFT JOIN users u ON u.id = w.owner_id
		 WHERE w.id = $1 AND w.deleted_at IS NULL`, id,
	).Scan(&wb.ID, &wb.Name, &wb.Description, &wb.OwnerID, &wb.OwnerName, &wb.FolderID, &wb.Metadata, &wb.IsTemplate, &wb.Status, &wb.CreatedAt, &wb.UpdatedAt)
	if err == sql.ErrNoRows {
		return nil, fmt.Errorf("workbook %d not found", id)
	}
	if err != nil {
		return nil, fmt.Errorf("get workbook: %w", err)
	}
	return &wb, nil
}

func (r *SheetRepo) ActiveWorkbookExists(id int64) (bool, error) {
	if id <= 0 {
		return false, nil
	}
	var exists bool
	err := r.db.QueryRow(
		`SELECT EXISTS(SELECT 1 FROM workbooks WHERE id=$1 AND deleted_at IS NULL)`, id,
	).Scan(&exists)
	return exists, err
}

func (r *SheetRepo) ListWorkbooks(ownerID *int64, page, size int) ([]model.Workbook, int64, error) {
	var total int64
	countQuery := `SELECT COUNT(*) FROM workbooks WHERE deleted_at IS NULL`
	countArgs := make([]interface{}, 0, 1)
	if ownerID != nil {
		countQuery += ` AND owner_id = $1`
		countArgs = append(countArgs, *ownerID)
	}
	err := r.db.QueryRow(countQuery, countArgs...).Scan(&total)
	if err != nil {
		return nil, 0, fmt.Errorf("count workbooks: %w", err)
	}

	offset := (page - 1) * size
	query := `SELECT w.id, w.name, w.description, w.owner_id, u.username, w.folder_id, w.metadata, w.is_template, w.status, w.created_at, w.updated_at
		 FROM workbooks w
		 LEFT JOIN users u ON u.id = w.owner_id`
	args := make([]interface{}, 0, 3)
	query += ` WHERE w.deleted_at IS NULL`
	if ownerID != nil {
		query += ` AND w.owner_id = $1`
		args = append(args, *ownerID)
		query += ` ORDER BY w.updated_at DESC, w.id DESC LIMIT $2 OFFSET $3`
		args = append(args, size, offset)
	} else {
		query += ` ORDER BY w.updated_at DESC, w.id DESC LIMIT $1 OFFSET $2`
		args = append(args, size, offset)
	}
	rows, err := r.db.Query(query, args...)
	if err != nil {
		return nil, 0, fmt.Errorf("list workbooks: %w", err)
	}
	defer rows.Close()

	wbs := make([]model.Workbook, 0)
	for rows.Next() {
		var wb model.Workbook
		if err := rows.Scan(&wb.ID, &wb.Name, &wb.Description, &wb.OwnerID, &wb.OwnerName, &wb.FolderID, &wb.Metadata, &wb.IsTemplate, &wb.Status, &wb.CreatedAt, &wb.UpdatedAt); err != nil {
			return nil, 0, fmt.Errorf("scan workbook: %w", err)
		}
		wbs = append(wbs, wb)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, fmt.Errorf("iterate workbooks: %w", err)
	}
	return wbs, total, nil
}

// ListAllActiveWorkbooks lists active workbooks up to limit without running a
// redundant COUNT(*) query when the caller computes its own filtered total.
func (r *SheetRepo) ListAllActiveWorkbooks(limit int) ([]model.Workbook, error) {
	if limit <= 0 {
		limit = 10000
	}
	rows, err := r.db.Query(
		`SELECT w.id, w.name, w.description, w.owner_id, u.username, w.folder_id, w.metadata, w.is_template, w.status, w.created_at, w.updated_at
		 FROM workbooks w
		 LEFT JOIN users u ON u.id = w.owner_id
		 WHERE w.deleted_at IS NULL
		 ORDER BY w.updated_at DESC, w.id DESC
		 LIMIT $1`,
		limit,
	)
	if err != nil {
		return nil, fmt.Errorf("list active workbooks: %w", err)
	}
	defer rows.Close()

	wbs := make([]model.Workbook, 0)
	for rows.Next() {
		var wb model.Workbook
		if err := rows.Scan(&wb.ID, &wb.Name, &wb.Description, &wb.OwnerID, &wb.OwnerName, &wb.FolderID, &wb.Metadata, &wb.IsTemplate, &wb.Status, &wb.CreatedAt, &wb.UpdatedAt); err != nil {
			return nil, fmt.Errorf("scan active workbook: %w", err)
		}
		wbs = append(wbs, wb)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate active workbooks: %w", err)
	}
	return wbs, nil
}

// GetCandidateWorkbookIDsForUser returns in one query every active workbook ID
// where the user, their roles, or their departments have any sheet/cell grant
// or where a sheet carries visual protections. Callers combine this with owner,
// public, and folder visibility checks so GET /api/workbooks skips hundreds of
// unreachable workbooks without executing N+1 per-sheet permission queries.
func (r *SheetRepo) GetCandidateWorkbookIDsForUser(userID int64, roleIDs, departmentIDs []int64) (map[int64]bool, error) {
	if roleIDs == nil {
		roleIDs = []int64{}
	}
	if departmentIDs == nil {
		departmentIDs = []int64{}
	}
	rows, err := r.db.Query(
		`SELECT DISTINCT s.workbook_id
		 FROM sheets s
		 JOIN workbooks w ON w.id = s.workbook_id AND w.deleted_at IS NULL
		 WHERE s.id IN (
			 SELECT sheet_id FROM user_sheet_permissions
			 WHERE user_id = $1 AND (can_view OR can_edit OR can_delete OR can_export)
			 UNION
			 SELECT sheet_id FROM principal_sheet_permissions
			 WHERE ((principal_type = 'user' AND principal_id = $1)
				 OR (principal_type = 'department' AND principal_id = ANY($3::bigint[])))
			   AND (can_view OR can_edit OR can_delete OR can_export)
			 UNION
			 SELECT sheet_id FROM principal_cell_permissions
			 WHERE ((principal_type = 'user' AND principal_id = $1)
				 OR (principal_type = 'department' AND principal_id = ANY($3::bigint[])))
			   AND permission <> 'none'
			 UNION
			 SELECT sheet_id FROM sheet_permissions
			 WHERE role_id = ANY($2::bigint[])
			   AND (can_view OR can_edit OR can_delete OR can_export)
			 UNION
			 SELECT sheet_id FROM cell_permissions
			 WHERE role_id = ANY($2::bigint[])
			   AND permission <> 'none'
		 )
		 OR (
			 s.config->'protections' IS NOT NULL
			 AND s.config->'protections' <> '{}'::jsonb
			 AND s.config->'protections' <> 'null'::jsonb
		 )`,
		userID, pq.Array(roleIDs), pq.Array(departmentIDs),
	)
	if err != nil {
		return nil, fmt.Errorf("list candidate workbooks for user %d: %w", userID, err)
	}
	defer rows.Close()

	result := make(map[int64]bool)
	for rows.Next() {
		var workbookID int64
		if err := rows.Scan(&workbookID); err != nil {
			return nil, fmt.Errorf("scan candidate workbook id: %w", err)
		}
		result[workbookID] = true
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate candidate workbook ids: %w", err)
	}
	return result, nil
}

// HasAssignedWorkbookCopies reports via the partial metadata index whether any
// active workbook is an assigned copy of sourceWorkbookID.
func (r *SheetRepo) HasAssignedWorkbookCopies(sourceWorkbookID int64) (bool, error) {
	if sourceWorkbookID <= 0 {
		return false, nil
	}
	var exists bool
	err := r.db.QueryRow(
		`SELECT EXISTS(
			SELECT 1 FROM workbooks
			WHERE deleted_at IS NULL AND metadata->>'source_workbook_id' = $1
		)`,
		strconv.FormatInt(sourceWorkbookID, 10),
	).Scan(&exists)
	if err != nil {
		return false, fmt.Errorf("check assigned workbook copies: %w", err)
	}
	return exists, nil
}

// GetSheetWorkbookID reads only the parent workbook ID of a sheet without
// touching its TOASTed config JSONB blob.
func (r *SheetRepo) GetSheetWorkbookID(sheetID int64) (int64, error) {
	var workbookID int64
	err := r.db.QueryRow(`SELECT workbook_id FROM sheets WHERE id = $1`, sheetID).Scan(&workbookID)
	if err == sql.ErrNoRows {
		return 0, fmt.Errorf("sheet %d not found", sheetID)
	}
	if err != nil {
		return 0, fmt.Errorf("get sheet workbook id: %w", err)
	}
	return workbookID, nil
}

// ListSheetNamesByWorkbook returns only the sheet names of a workbook without
// reading any worksheet config payloads.
func (r *SheetRepo) ListSheetNamesByWorkbook(workbookID int64) ([]string, error) {
	rows, err := r.db.Query(
		`SELECT name FROM sheets WHERE workbook_id = $1 ORDER BY sort_order, id`,
		workbookID,
	)
	if err != nil {
		return nil, fmt.Errorf("list sheet names: %w", err)
	}
	defer rows.Close()

	names := make([]string, 0)
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return nil, fmt.Errorf("scan sheet name: %w", err)
		}
		names = append(names, name)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate sheet names: %w", err)
	}
	return names, nil
}

// CopyRows copies all legacy rows from sourceSheetID to targetSheetID in a
// single SQL INSERT...SELECT without materializing rows in Go memory.
func (r *SheetRepo) CopyRows(sourceSheetID, targetSheetID, actorID int64) error {
	_, err := r.db.Exec(
		`INSERT INTO rows (sheet_id, row_index, data, created_by, updated_by, created_at, updated_at)
		 SELECT $2, row_index, data, $3, $3, NOW(), NOW()
		 FROM rows
		 WHERE sheet_id = $1`,
		sourceSheetID, targetSheetID, actorID,
	)
	if err != nil {
		return fmt.Errorf("copy rows from sheet %d to %d: %w", sourceSheetID, targetSheetID, err)
	}
	return nil
}

func (r *SheetRepo) UpdateWorkbook(wb *model.Workbook) error {
	wb.UpdatedAt = time.Now()
	result, err := r.db.Exec(
		`UPDATE workbooks SET name = $1, description = $2, metadata = $3, updated_at = $4
		 WHERE id = $5 AND deleted_at IS NULL`,
		wb.Name, wb.Description, wb.Metadata, wb.UpdatedAt, wb.ID,
	)
	if err != nil {
		return fmt.Errorf("update workbook: %w", err)
	}
	rows, _ := result.RowsAffected()
	if rows == 0 {
		return fmt.Errorf("workbook %d not found", wb.ID)
	}
	return nil
}

func (r *SheetRepo) ListWorkbooksInAssignmentGroup(sourceWorkbookID int64) ([]model.Workbook, error) {
	rows, err := r.db.Query(
		`SELECT w.id, w.name, w.description, w.owner_id, u.username, w.folder_id, w.metadata, w.is_template, w.status, w.created_at, w.updated_at
		 FROM workbooks w
		 LEFT JOIN users u ON u.id = w.owner_id
		 WHERE w.deleted_at IS NULL AND (w.id = $1 OR w.metadata->>'source_workbook_id' = $2)
		 ORDER BY CASE WHEN w.id = $1 THEN 0 ELSE 1 END, w.id`,
		sourceWorkbookID, strconv.FormatInt(sourceWorkbookID, 10),
	)
	if err != nil {
		return nil, fmt.Errorf("list assignment workbooks: %w", err)
	}
	defer rows.Close()

	workbooks := make([]model.Workbook, 0)
	for rows.Next() {
		var wb model.Workbook
		if err := rows.Scan(&wb.ID, &wb.Name, &wb.Description, &wb.OwnerID, &wb.OwnerName, &wb.FolderID, &wb.Metadata, &wb.IsTemplate, &wb.Status, &wb.CreatedAt, &wb.UpdatedAt); err != nil {
			return nil, fmt.Errorf("scan assignment workbook: %w", err)
		}
		workbooks = append(workbooks, wb)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate assignment workbooks: %w", err)
	}
	return workbooks, nil
}

func (r *SheetRepo) DeleteWorkbook(id int64) error {
	result, err := r.db.Exec(`DELETE FROM workbooks WHERE id = $1`, id)
	if err != nil {
		return fmt.Errorf("delete workbook: %w", err)
	}
	rows, _ := result.RowsAffected()
	if rows == 0 {
		return fmt.Errorf("workbook %d not found", id)
	}
	return nil
}

func (r *SheetRepo) SoftDeleteWorkbook(id, userID int64) error {
	result, err := r.db.Exec(
		`UPDATE workbooks
		 SET deleted_at = NOW(), deleted_by = $2, updated_at = NOW()
		 WHERE id = $1 AND deleted_at IS NULL`,
		id, userID,
	)
	if err != nil {
		return fmt.Errorf("move workbook to recycle bin: %w", err)
	}
	rows, _ := result.RowsAffected()
	if rows == 0 {
		return fmt.Errorf("workbook %d not found", id)
	}
	return nil
}

// ---------------------------------------------------------------------------
// Sheet CRUD
// ---------------------------------------------------------------------------

func (r *SheetRepo) CreateSheet(s *model.Sheet) error {
	now := time.Now()
	frozen := s.Frozen
	if len(frozen) == 0 {
		frozen = json.RawMessage(`{"row":0,"col":0}`)
	}
	config := s.Config
	if len(config) == 0 {
		config = json.RawMessage(`{}`)
	}
	err := r.db.QueryRow(
		`INSERT INTO sheets (workbook_id, name, sort_order, columns, frozen, config, created_at, updated_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
		 RETURNING id`,
		s.WorkbookID, s.Name, s.SortOrder, s.Columns, frozen, config, now, now,
	).Scan(&s.ID)
	if err != nil {
		return fmt.Errorf("create sheet: %w", err)
	}
	s.Frozen = frozen
	s.Config = config
	s.CreatedAt = now
	s.UpdatedAt = now
	return nil
}

func (r *SheetRepo) DuplicateSheet(sourceSheetID, workbookID int64, name string, sortOrder int, actorID int64) (*model.Sheet, error) {
	tx, err := r.db.Begin()
	if err != nil {
		return nil, fmt.Errorf("begin duplicate sheet: %w", err)
	}
	defer tx.Rollback()

	clone, err := duplicateSheetTx(tx, sourceSheetID, workbookID, name, sortOrder, actorID, time.Now())
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("commit duplicate sheet: %w", err)
	}
	return clone, nil
}

func duplicateSheetTx(tx *sql.Tx, sourceSheetID, workbookID int64, name string, sortOrder int, actorID int64, now time.Time) (*model.Sheet, error) {
	clone := &model.Sheet{}
	err := tx.QueryRow(
		`INSERT INTO sheets (workbook_id, name, sort_order, columns, frozen, config, created_at, updated_at)
		 SELECT $2, $3, $4, columns, frozen, config, $5, $5
		 FROM sheets
		 WHERE id = $1
		 RETURNING id, workbook_id, name, sort_order, columns, frozen, config, created_at, updated_at`,
		sourceSheetID, workbookID, name, sortOrder, now,
	).Scan(
		&clone.ID,
		&clone.WorkbookID,
		&clone.Name,
		&clone.SortOrder,
		&clone.Columns,
		&clone.Frozen,
		&clone.Config,
		&clone.CreatedAt,
		&clone.UpdatedAt,
	)
	if err == sql.ErrNoRows {
		return nil, fmt.Errorf("sheet %d not found", sourceSheetID)
	}
	if err != nil {
		return nil, fmt.Errorf("create duplicated sheet: %w", err)
	}

	if _, err := tx.Exec(
		`INSERT INTO rows (sheet_id, row_index, data, created_by, updated_by, created_at, updated_at)
		 SELECT $2, row_index, data, $3, $3, $4, $4
		 FROM rows
		 WHERE sheet_id = $1`,
		sourceSheetID, clone.ID, actorID, now,
	); err != nil {
		return nil, fmt.Errorf("copy sheet rows: %w", err)
	}

	permissionCopies := []struct {
		name  string
		query string
	}{
		{
			name: "role sheet permissions",
			query: `INSERT INTO sheet_permissions (sheet_id, role_id, can_view, can_edit, can_delete, can_export)
				SELECT $2, role_id, can_view, can_edit, can_delete, can_export
				FROM sheet_permissions WHERE sheet_id = $1`,
		},
		{
			name: "role cell permissions",
			query: `INSERT INTO cell_permissions (sheet_id, role_id, column_key, row_index, permission)
				SELECT $2, role_id, column_key, row_index, permission
				FROM cell_permissions WHERE sheet_id = $1`,
		},
		{
			name: "user sheet permissions",
			query: `INSERT INTO user_sheet_permissions (sheet_id, user_id, can_view, can_edit, can_delete, can_export)
				SELECT $2, user_id, can_view, can_edit, can_delete, can_export
				FROM user_sheet_permissions WHERE sheet_id = $1`,
		},
		{
			name: "principal sheet permissions",
			query: `INSERT INTO principal_sheet_permissions (sheet_id, principal_type, principal_id, can_view, can_edit, can_delete, can_export, created_at, updated_at)
				SELECT $2, principal_type, principal_id, can_view, can_edit, can_delete, can_export, created_at, updated_at
				FROM principal_sheet_permissions WHERE sheet_id = $1`,
		},
		{
			name: "principal cell permissions",
			query: `INSERT INTO principal_cell_permissions (sheet_id, principal_type, principal_id, column_key, row_index, permission, created_at, updated_at)
				SELECT $2, principal_type, principal_id, column_key, row_index, permission, created_at, updated_at
				FROM principal_cell_permissions WHERE sheet_id = $1`,
		},
	}
	for _, permissionCopy := range permissionCopies {
		if _, err := tx.Exec(permissionCopy.query, sourceSheetID, clone.ID); err != nil {
			return nil, fmt.Errorf("copy %s: %w", permissionCopy.name, err)
		}
	}

	return clone, nil
}

func (r *SheetRepo) GetNextSheetSortOrder(workbookID int64) (int, error) {
	var nextSortOrder int
	err := r.db.QueryRow(
		`SELECT COALESCE(MAX(sort_order), -1) + 1 FROM sheets WHERE workbook_id = $1`,
		workbookID,
	).Scan(&nextSortOrder)
	if err != nil {
		return 0, fmt.Errorf("get next sheet sort order: %w", err)
	}
	return nextSortOrder, nil
}

// UpdateSheetSortOrders numbers the given sheets of a workbook 0..n-1 in a
// single UNNEST update.
func (r *SheetRepo) UpdateSheetSortOrders(workbookID int64, sheetIDs []int64) error {
	if len(sheetIDs) == 0 {
		return nil
	}
	if _, err := r.db.Exec(
		`UPDATE sheets AS s
		 SET sort_order = (u.ord - 1)::int
		 FROM UNNEST($1::bigint[]) WITH ORDINALITY AS u(id, ord)
		 WHERE s.id = u.id AND s.workbook_id = $2 AND s.sort_order <> (u.ord - 1)::int`,
		pq.Array(sheetIDs), workbookID,
	); err != nil {
		return fmt.Errorf("update sheet sort orders: %w", err)
	}
	return nil
}

func (r *SheetRepo) GetSheet(id int64) (*model.Sheet, error) {
	var s model.Sheet
	err := r.db.QueryRow(
		`SELECT id, workbook_id, name, sort_order, columns, frozen, config, created_at, updated_at
		 FROM sheets WHERE id = $1`, id,
	).Scan(&s.ID, &s.WorkbookID, &s.Name, &s.SortOrder, &s.Columns, &s.Frozen, &s.Config, &s.CreatedAt, &s.UpdatedAt)
	if err == sql.ErrNoRows {
		return nil, fmt.Errorf("sheet %d not found", id)
	}
	if err != nil {
		return nil, fmt.Errorf("get sheet: %w", err)
	}
	return &s, nil
}

func (r *SheetRepo) UpdateSheet(s *model.Sheet) error {
	s.UpdatedAt = time.Now()
	result, err := r.db.Exec(
		`UPDATE sheets SET name = $1, sort_order = $2, columns = $3, frozen = $4, config = $5, updated_at = $6
		 WHERE id = $7`,
		s.Name, s.SortOrder, s.Columns, s.Frozen, s.Config, s.UpdatedAt, s.ID,
	)
	if err != nil {
		return fmt.Errorf("update sheet: %w", err)
	}
	rows, _ := result.RowsAffected()
	if rows == 0 {
		return fmt.Errorf("sheet %d not found", s.ID)
	}
	return nil
}

func (r *SheetRepo) DeleteSheet(id int64) error {
	result, err := r.db.Exec(`DELETE FROM sheets WHERE id = $1`, id)
	if err != nil {
		return fmt.Errorf("delete sheet: %w", err)
	}
	rows, _ := result.RowsAffected()
	if rows == 0 {
		return fmt.Errorf("sheet %d not found", id)
	}
	return nil
}

func (r *SheetRepo) GetSheetsByWorkbook(workbookID int64) ([]model.Sheet, error) {
	rows, err := r.db.Query(
		`SELECT id, workbook_id, name, sort_order, columns, frozen, config, created_at, updated_at
		 FROM sheets WHERE workbook_id = $1
		 ORDER BY sort_order, id`, workbookID,
	)
	if err != nil {
		return nil, fmt.Errorf("get sheets by workbook: %w", err)
	}
	defer rows.Close()

	sheets := make([]model.Sheet, 0)
	for rows.Next() {
		var s model.Sheet
		if err := rows.Scan(&s.ID, &s.WorkbookID, &s.Name, &s.SortOrder, &s.Columns, &s.Frozen, &s.Config, &s.CreatedAt, &s.UpdatedAt); err != nil {
			return nil, fmt.Errorf("scan sheet: %w", err)
		}
		sheets = append(sheets, s)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate sheets: %w", err)
	}
	return sheets, nil
}

// ---------------------------------------------------------------------------
// Row operations
// ---------------------------------------------------------------------------

func (r *SheetRepo) UpsertRow(sheetID int64, rowIndex int, data json.RawMessage, userID int64) error {
	now := time.Now()
	_, err := r.db.Exec(
		`INSERT INTO rows (sheet_id, row_index, data, updated_by, created_at, updated_at)
		 VALUES ($1, $2, $3, $4, $5, $6)
		 ON CONFLICT (sheet_id, row_index)
		 DO UPDATE SET data = $3, updated_by = $4, updated_at = $6`,
		sheetID, rowIndex, data, userID, now, now,
	)
	if err != nil {
		return fmt.Errorf("upsert row: %w", err)
	}
	return nil
}

const bulkCellUpsertChunkSize = 1000

type groupedRowPatch struct {
	SheetID  int64
	RowIndex int
	Patch    string
}

type sheetRowKey struct {
	SheetID  int64
	RowIndex int
}

// groupCellUpdatesByRow collapses a slice of cell updates into one JSONB merge
// object per (sheet_id, row_index) sorted deterministically by (sheet_id,
// row_index). Later updates to the same (sheet_id, row, col) win, matching the
// semantics of sequential jsonb_set writes while avoiding repeated MVCC tuple
// rewrites on the same row and preventing cross-transaction lock-order deadlocks.
func groupCellUpdatesByRow(changes []model.CellUpdate) ([]groupedRowPatch, error) {
	if len(changes) == 0 {
		return nil, nil
	}
	byRow := make(map[sheetRowKey]map[string]json.RawMessage, len(changes))
	keys := make([]sheetRowKey, 0, len(changes))
	for _, change := range changes {
		key := sheetRowKey{SheetID: change.SheetID, RowIndex: change.Row}
		cells, exists := byRow[key]
		if !exists {
			cells = make(map[string]json.RawMessage, 4)
			byRow[key] = cells
			keys = append(keys, key)
		}
		val := change.Value
		if len(val) == 0 {
			val = json.RawMessage("null")
		}
		cells[change.Col] = val
	}
	sort.Slice(keys, func(i, j int) bool {
		if keys[i].SheetID != keys[j].SheetID {
			return keys[i].SheetID < keys[j].SheetID
		}
		return keys[i].RowIndex < keys[j].RowIndex
	})
	grouped := make([]groupedRowPatch, 0, len(keys))
	for _, key := range keys {
		encoded, err := json.Marshal(byRow[key])
		if err != nil {
			return nil, fmt.Errorf("marshal cell patch for sheet %d row %d: %w", key.SheetID, key.RowIndex, err)
		}
		grouped = append(grouped, groupedRowPatch{
			SheetID:  key.SheetID,
			RowIndex: key.RowIndex,
			Patch:    string(encoded),
		})
	}
	return grouped, nil
}

func bulkUpsertCellsTx(tx *sql.Tx, changes []model.CellUpdate, userID int64) error {
	grouped, err := groupCellUpdatesByRow(changes)
	if err != nil {
		return err
	}
	if len(grouped) == 0 {
		return nil
	}
	for start := 0; start < len(grouped); start += bulkCellUpsertChunkSize {
		end := start + bulkCellUpsertChunkSize
		if end > len(grouped) {
			end = len(grouped)
		}
		chunk := grouped[start:end]
		sheetIDs := make([]int64, len(chunk))
		rowIndexes := make([]int64, len(chunk))
		patches := make([]string, len(chunk))
		for i, item := range chunk {
			sheetIDs[i] = item.SheetID
			rowIndexes[i] = int64(item.RowIndex)
			patches[i] = item.Patch
		}
		if _, err := tx.Exec(
			`INSERT INTO rows (sheet_id, row_index, data, created_by, updated_by, created_at, updated_at)
			 SELECT u.sheet_id, u.row_index, u.patch, $4, $4, NOW(), NOW()
			 FROM UNNEST($1::bigint[], $2::int[], $3::jsonb[]) AS u(sheet_id, row_index, patch)
			 ON CONFLICT (sheet_id, row_index)
			 DO UPDATE SET
				data = CASE
					WHEN jsonb_typeof(rows.data) = 'object' THEN rows.data || EXCLUDED.data
					ELSE EXCLUDED.data
				END,
				updated_by = $4,
				updated_at = NOW()`,
			pq.Array(sheetIDs), pq.Array(rowIndexes), pq.Array(patches), userID,
		); err != nil {
			return fmt.Errorf("bulk upsert %d cell rows: %w", len(chunk), err)
		}
	}
	return nil
}

func (r *SheetRepo) BatchUpdateCells(changes []model.CellUpdate, userID int64) error {
	if len(changes) == 0 {
		return nil
	}

	tx, err := r.db.Begin()
	if err != nil {
		return fmt.Errorf("begin cell update transaction: %w", err)
	}
	defer tx.Rollback()

	if err := bulkUpsertCellsTx(tx, changes, userID); err != nil {
		return err
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit cell updates: %w", err)
	}
	return nil
}

// SheetWriteStats is the per-sheet fingerprint used to validate a cell batch.
type SheetWriteStats struct {
	// Total is the number of physical rows registered on the sheet.
	Total int
	// Counts records, for every declared column key, how many rows carry it.
	Counts map[string]int
}

// SheetWriteInvariant describes what a guarded batch is allowed to change.
// Untouched columns must never lose non-empty cells and the total row count
// must never shrink; either condition means the write rebuilt the row domain
// from a partial payload and is rolled back.
type SheetWriteInvariant struct {
	// ColumnsBySheet lists every column key declared on each affected sheet.
	ColumnsBySheet map[int64][]string
	// TargetColumns marks the (sheet, column) pairs the batch may touch.
	TargetColumns map[int64]map[string]struct{}
}

// WriteInvariantViolation is returned when a guarded batch would have shrunk
// the sheet's row domain or blanked an untouched column.
type WriteInvariantViolation struct {
	SheetID int64
	Column  string
	Before  int
	After   int
	Reason  string
}

func (e *WriteInvariantViolation) Error() string {
	if e.Column == "" {
		return fmt.Sprintf("工作表 %d 写入被拒绝：%s", e.SheetID, e.Reason)
	}
	return fmt.Sprintf("工作表 %d 的列 %s 写入被拒绝：%s", e.SheetID, e.Column, e.Reason)
}

func isTargetColumn(targets map[int64]map[string]struct{}, sheetID int64, column string) bool {
	bySheet, ok := targets[sheetID]
	if !ok {
		return false
	}
	_, ok = bySheet[column]
	return ok
}

// VerifySheetWriteInvariant compares the before/after fingerprints and returns
// a WriteInvariantViolation when the batch lost rows or blanked untouched
// columns. It is pure so the safety rule can be unit tested without a database.
func VerifySheetWriteInvariant(before, after map[int64]SheetWriteStats, invariant SheetWriteInvariant) error {
	sheetIDs := make([]int64, 0, len(before))
	for sheetID := range before {
		sheetIDs = append(sheetIDs, sheetID)
	}
	sort.Slice(sheetIDs, func(i, j int) bool { return sheetIDs[i] < sheetIDs[j] })

	for _, sheetID := range sheetIDs {
		beforeStats := before[sheetID]
		afterStats := after[sheetID]
		if afterStats.Total < beforeStats.Total {
			return &WriteInvariantViolation{
				SheetID: sheetID,
				Before:  beforeStats.Total,
				After:   afterStats.Total,
				Reason:  fmt.Sprintf("写入后总行数从 %d 减少到 %d，已回滚以避免行注册表被重建", beforeStats.Total, afterStats.Total),
			}
		}
		for _, column := range invariant.ColumnsBySheet[sheetID] {
			if isTargetColumn(invariant.TargetColumns, sheetID, column) {
				continue
			}
			beforeCount := beforeStats.Counts[column]
			afterCount := afterStats.Counts[column]
			if afterCount < beforeCount {
				return &WriteInvariantViolation{
					SheetID: sheetID,
					Column:  column,
					Before:  beforeCount,
					After:   afterCount,
					Reason:  fmt.Sprintf("未参与本次写入的列非空单元格从 %d 个减少到 %d 个，已回滚以避免误删数据", beforeCount, afterCount),
				}
			}
		}
	}
	return nil
}

// BatchUpdateCellsGuarded is BatchUpdateCells plus a post-write invariant check.
// The check runs inside the same transaction as the writes, so a violation
// rolls the whole batch back and the sheet is left untouched.
func (r *SheetRepo) BatchUpdateCellsGuarded(changes []model.CellUpdate, userID int64, invariant SheetWriteInvariant) error {
	if len(changes) == 0 {
		return nil
	}

	sheetIDs := make([]int64, 0)
	seen := make(map[int64]struct{})
	for _, change := range changes {
		if _, ok := seen[change.SheetID]; ok {
			continue
		}
		seen[change.SheetID] = struct{}{}
		sheetIDs = append(sheetIDs, change.SheetID)
	}
	sort.Slice(sheetIDs, func(i, j int) bool { return sheetIDs[i] < sheetIDs[j] })

	tx, err := r.db.Begin()
	if err != nil {
		return fmt.Errorf("begin cell update transaction: %w", err)
	}
	defer tx.Rollback()

	// Lock the sheets in a stable order so concurrent batches cannot interleave
	// their before/after snapshots.
	for _, sheetID := range sheetIDs {
		if _, err := tx.Exec(`SELECT id FROM sheets WHERE id = $1 FOR UPDATE`, sheetID); err != nil {
			return fmt.Errorf("lock sheet %d: %w", sheetID, err)
		}
	}

	before, err := loadSheetWriteStatsTx(tx, sheetIDs)
	if err != nil {
		return err
	}

	if err := bulkUpsertCellsTx(tx, changes, userID); err != nil {
		return err
	}

	after, err := loadSheetWriteStatsTx(tx, sheetIDs)
	if err != nil {
		return err
	}
	if err := VerifySheetWriteInvariant(before, after, invariant); err != nil {
		return err
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit cell updates: %w", err)
	}
	return nil
}

// loadSheetWriteStatsTx fingerprints every affected sheet inside the open
// transaction in a single SQL round trip across all affected sheets. Cost is
// independent of the number of declared columns, and JSON null, a missing key
// and an empty string all count as blank.
func loadSheetWriteStatsTx(tx *sql.Tx, sheetIDs []int64) (map[int64]SheetWriteStats, error) {
	stats := make(map[int64]SheetWriteStats, len(sheetIDs))
	for _, sheetID := range sheetIDs {
		stats[sheetID] = SheetWriteStats{Total: 0, Counts: make(map[string]int)}
	}
	if len(sheetIDs) == 0 {
		return stats, nil
	}
	rows, err := tx.Query(
		`WITH target_rows AS (
			SELECT sheet_id, data FROM rows WHERE sheet_id = ANY($1::bigint[])
		)
		SELECT sheet_id, NULL::text AS col_key, COUNT(*)::int AS cnt
		FROM target_rows
		GROUP BY sheet_id
		UNION ALL
		SELECT r.sheet_id, cell.key AS col_key, COUNT(*)::int AS cnt
		FROM target_rows r
		CROSS JOIN LATERAL jsonb_each_text(r.data) AS cell(key, value)
		WHERE jsonb_typeof(r.data) = 'object' AND cell.value IS NOT NULL AND cell.value <> ''
		GROUP BY r.sheet_id, cell.key`,
		pq.Array(sheetIDs),
	)
	if err != nil {
		return nil, fmt.Errorf("load sheet write stats: %w", err)
	}
	defer rows.Close()

	for rows.Next() {
		var sheetID int64
		var colKey sql.NullString
		var count int
		if err := rows.Scan(&sheetID, &colKey, &count); err != nil {
			return nil, fmt.Errorf("scan sheet write stats: %w", err)
		}
		entry := stats[sheetID]
		if entry.Counts == nil {
			entry.Counts = make(map[string]int)
		}
		if !colKey.Valid {
			entry.Total = count
		} else {
			entry.Counts[colKey.String] = count
		}
		stats[sheetID] = entry
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate sheet write stats: %w", err)
	}
	return stats, nil
}

func (r *SheetRepo) GetRows(sheetID int64) ([]model.Row, error) {
	rows, err := r.db.Query(
		`SELECT id, sheet_id, row_index, data, updated_by, created_at, updated_at
		 FROM rows WHERE sheet_id = $1
		 ORDER BY row_index`, sheetID,
	)
	if err != nil {
		return nil, fmt.Errorf("get rows: %w", err)
	}
	defer rows.Close()

	result := make([]model.Row, 0)
	for rows.Next() {
		var row model.Row
		if err := rows.Scan(
			&row.ID, &row.SheetID, &row.RowIndex, &row.Data,
			&row.UpdatedBy, &row.CreatedAt, &row.UpdatedAt,
		); err != nil {
			return nil, fmt.Errorf("scan row: %w", err)
		}
		result = append(result, row)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate rows: %w", err)
	}
	return result, nil
}

func (r *SheetRepo) DeleteRow(sheetID int64, rowIndex int) error {
	tx, err := r.db.Begin()
	if err != nil {
		return fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback()

	_, err = tx.Exec(
		`DELETE FROM rows WHERE sheet_id = $1 AND row_index = $2`,
		sheetID, rowIndex,
	)
	if err != nil {
		return fmt.Errorf("delete row: %w", err)
	}

	if err := shiftRowsForDeleteTx(tx, sheetID, rowIndex); err != nil {
		return err
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit tx: %w", err)
	}
	return nil
}

func (r *SheetRepo) DeleteRowWithConfig(sheetID int64, rowIndex int, config json.RawMessage) error {
	tx, err := r.db.Begin()
	if err != nil {
		return fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback()

	if _, err := tx.Exec(
		`UPDATE sheets SET config = $1, updated_at = NOW() WHERE id = $2`,
		config, sheetID,
	); err != nil {
		return fmt.Errorf("update sheet config: %w", err)
	}

	if _, err := tx.Exec(
		`DELETE FROM rows WHERE sheet_id = $1 AND row_index = $2`,
		sheetID, rowIndex,
	); err != nil {
		return fmt.Errorf("delete row: %w", err)
	}

	if err := shiftRowsForDeleteTx(tx, sheetID, rowIndex); err != nil {
		return err
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit tx: %w", err)
	}

	return nil
}

func (r *SheetRepo) InsertRow(sheetID int64, afterRow int) error {
	tx, err := r.db.Begin()
	if err != nil {
		return fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback()

	if err := shiftRowsForInsertTx(tx, sheetID, afterRow+1); err != nil {
		return err
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit tx: %w", err)
	}
	return nil
}

func (r *SheetRepo) InsertRowWithConfig(sheetID int64, afterRow int, config json.RawMessage) error {
	tx, err := r.db.Begin()
	if err != nil {
		return fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback()

	if _, err := tx.Exec(
		`UPDATE sheets SET config = $1, updated_at = NOW() WHERE id = $2`,
		config, sheetID,
	); err != nil {
		return fmt.Errorf("update sheet config: %w", err)
	}

	if err := shiftRowsForInsertTx(tx, sheetID, afterRow+1); err != nil {
		return err
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit tx: %w", err)
	}

	return nil
}

func shiftRowsForDeleteTx(tx *sql.Tx, sheetID int64, rowIndex int) error {
	const rowShiftOffset = 1000000
	firstAffectedRow := rowIndex + 1

	if _, err := tx.Exec(
		`UPDATE rows SET row_index = row_index + $3
		 WHERE sheet_id = $1 AND row_index >= $2`,
		sheetID, firstAffectedRow, rowShiftOffset,
	); err != nil {
		return fmt.Errorf("shift rows after delete: %w", err)
	}

	if _, err := tx.Exec(
		`UPDATE rows SET row_index = row_index - $3 - 1
		 WHERE sheet_id = $1 AND row_index >= ($2::int + $3::int)`,
		sheetID, firstAffectedRow, rowShiftOffset,
	); err != nil {
		return fmt.Errorf("finalize delete row shift: %w", err)
	}

	// Keep row-scoped DB cell permissions synchronized with shifted rows.
	if _, err := tx.Exec(
		`DELETE FROM cell_permissions WHERE sheet_id = $1 AND row_index = $2`,
		sheetID, rowIndex,
	); err != nil {
		return fmt.Errorf("delete row cell permissions: %w", err)
	}
	if _, err := tx.Exec(
		`UPDATE cell_permissions SET row_index = row_index + $3
		 WHERE sheet_id = $1 AND row_index IS NOT NULL AND row_index >= $2`,
		sheetID, firstAffectedRow, rowShiftOffset,
	); err != nil {
		return fmt.Errorf("shift cell permissions after delete: %w", err)
	}
	if _, err := tx.Exec(
		`UPDATE cell_permissions SET row_index = row_index - $3 - 1
		 WHERE sheet_id = $1 AND row_index IS NOT NULL AND row_index >= ($2::int + $3::int)`,
		sheetID, firstAffectedRow, rowShiftOffset,
	); err != nil {
		return fmt.Errorf("finalize cell permissions delete shift: %w", err)
	}

	if _, err := tx.Exec(
		`DELETE FROM principal_cell_permissions WHERE sheet_id = $1 AND row_index = $2`,
		sheetID, rowIndex,
	); err != nil {
		return fmt.Errorf("delete row principal cell permissions: %w", err)
	}
	if _, err := tx.Exec(
		`UPDATE principal_cell_permissions SET row_index = row_index + $3, updated_at = NOW()
		 WHERE sheet_id = $1 AND row_index IS NOT NULL AND row_index >= $2`,
		sheetID, firstAffectedRow, rowShiftOffset,
	); err != nil {
		return fmt.Errorf("shift principal cell permissions after delete: %w", err)
	}
	if _, err := tx.Exec(
		`UPDATE principal_cell_permissions SET row_index = row_index - $3 - 1, updated_at = NOW()
		 WHERE sheet_id = $1 AND row_index IS NOT NULL AND row_index >= ($2::int + $3::int)`,
		sheetID, firstAffectedRow, rowShiftOffset,
	); err != nil {
		return fmt.Errorf("finalize principal cell permissions delete shift: %w", err)
	}

	return nil
}

func shiftRowsForInsertTx(tx *sql.Tx, sheetID int64, insertAt int) error {
	const rowShiftOffset = 1000000

	if _, err := tx.Exec(
		`UPDATE rows SET row_index = row_index + $3
		 WHERE sheet_id = $1 AND row_index >= $2`,
		sheetID, insertAt, rowShiftOffset,
	); err != nil {
		return fmt.Errorf("shift rows for insert: %w", err)
	}

	if _, err := tx.Exec(
		`UPDATE rows SET row_index = row_index - $3 + 1
		 WHERE sheet_id = $1 AND row_index >= ($2::int + $3::int)`,
		sheetID, insertAt, rowShiftOffset,
	); err != nil {
		return fmt.Errorf("finalize insert row shift: %w", err)
	}

	// Keep row-scoped DB cell permissions pinned to their original data rows so
	// inserting a row above a hidden/restricted row never shifts secret data
	// outside its deny/read-only rule.
	if _, err := tx.Exec(
		`UPDATE cell_permissions SET row_index = row_index + $3
		 WHERE sheet_id = $1 AND row_index IS NOT NULL AND row_index >= $2`,
		sheetID, insertAt, rowShiftOffset,
	); err != nil {
		return fmt.Errorf("shift cell permissions for insert: %w", err)
	}
	if _, err := tx.Exec(
		`UPDATE cell_permissions SET row_index = row_index - $3 + 1
		 WHERE sheet_id = $1 AND row_index IS NOT NULL AND row_index >= ($2::int + $3::int)`,
		sheetID, insertAt, rowShiftOffset,
	); err != nil {
		return fmt.Errorf("finalize cell permissions insert shift: %w", err)
	}

	if _, err := tx.Exec(
		`UPDATE principal_cell_permissions SET row_index = row_index + $3, updated_at = NOW()
		 WHERE sheet_id = $1 AND row_index IS NOT NULL AND row_index >= $2`,
		sheetID, insertAt, rowShiftOffset,
	); err != nil {
		return fmt.Errorf("shift principal cell permissions for insert: %w", err)
	}
	if _, err := tx.Exec(
		`UPDATE principal_cell_permissions SET row_index = row_index - $3 + 1, updated_at = NOW()
		 WHERE sheet_id = $1 AND row_index IS NOT NULL AND row_index >= ($2::int + $3::int)`,
		sheetID, insertAt, rowShiftOffset,
	); err != nil {
		return fmt.Errorf("finalize principal cell permissions insert shift: %w", err)
	}

	return nil
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

func (r *SheetRepo) GetSheetData(sheetID int64) ([]model.Row, error) {
	return r.GetRows(sheetID)
}
