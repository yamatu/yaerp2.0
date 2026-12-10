package repo

import (
	"database/sql"
	"fmt"
	"strings"

	"github.com/lib/pq"

	"yaerp/internal/model"
)

type DelegationRepo struct {
	db *sql.DB
}

func NewDelegationRepo(db *sql.DB) *DelegationRepo {
	return &DelegationRepo{db: db}
}

func (r *DelegationRepo) CanImpersonate(operatorID, targetID int64) (bool, bool, error) {
	if operatorID <= 0 || targetID <= 0 || operatorID == targetID {
		return false, false, nil
	}
	var canEdit bool
	err := r.db.QueryRow(
		`SELECT d.can_edit
		 FROM user_delegations d
		 JOIN users op ON op.id = d.operator_id
		 JOIN users tg ON tg.id = d.target_user_id
		 WHERE d.operator_id = $1
		   AND d.target_user_id = $2
		   AND op.status = 1
		   AND tg.status = 1`,
		operatorID, targetID,
	).Scan(&canEdit)
	if err == sql.ErrNoRows {
		return false, false, nil
	}
	if err != nil {
		return false, false, fmt.Errorf("check user delegation: %w", err)
	}
	return true, canEdit, nil
}

func (r *DelegationRepo) ListAll() ([]model.UserDelegation, error) {
	rows, err := r.db.Query(
		`SELECT d.id, d.operator_id, op.username, d.target_user_id, tg.username, tg.email,
		        d.can_edit, d.note, d.created_by, d.created_at, d.updated_at
		 FROM user_delegations d
		 JOIN users op ON op.id = d.operator_id
		 JOIN users tg ON tg.id = d.target_user_id
		 ORDER BY op.username, tg.username`,
	)
	if err != nil {
		return nil, fmt.Errorf("list delegations: %w", err)
	}
	defer rows.Close()

	list := make([]model.UserDelegation, 0)
	for rows.Next() {
		var item model.UserDelegation
		var createdBy sql.NullInt64
		if err := rows.Scan(
			&item.ID, &item.OperatorID, &item.OperatorUsername,
			&item.TargetUserID, &item.TargetUsername, &item.TargetEmail,
			&item.CanEdit, &item.Note, &createdBy, &item.CreatedAt, &item.UpdatedAt,
		); err != nil {
			return nil, err
		}
		if createdBy.Valid {
			item.CreatedBy = &createdBy.Int64
		}
		list = append(list, item)
	}
	return list, rows.Err()
}

func (r *DelegationRepo) ListTargetsForOperator(operatorID int64, isAdmin bool) ([]model.ImpersonationTarget, error) {
	var rows *sql.Rows
	var err error
	if isAdmin {
		rows, err = r.db.Query(
			`SELECT u.id, u.username, u.email, u.avatar,
			        COALESCE(oa.enabled, FALSE) AS ordoro_configured,
			        TRUE AS can_edit,
			        COALESCE((
			            SELECT array_agg(tp.name ORDER BY tp.sort_order, tp.id)
			            FROM trade_user_positions tup
			            JOIN trade_positions tp ON tp.id = tup.position_id
			            WHERE tup.user_id = u.id AND tp.enabled = TRUE
			        ), ARRAY[]::text[]) AS trade_positions
			 FROM users u
			 LEFT JOIN trade_ordoro_accounts oa ON oa.user_id = u.id
			 WHERE u.status = 1 AND u.id <> $1
			 ORDER BY u.username, u.id`,
			operatorID,
		)
	} else {
		rows, err = r.db.Query(
			`SELECT u.id, u.username, u.email, u.avatar,
			        COALESCE(oa.enabled, FALSE) AS ordoro_configured,
			        d.can_edit,
			        COALESCE((
			            SELECT array_agg(tp.name ORDER BY tp.sort_order, tp.id)
			            FROM trade_user_positions tup
			            JOIN trade_positions tp ON tp.id = tup.position_id
			            WHERE tup.user_id = u.id AND tp.enabled = TRUE
			        ), ARRAY[]::text[]) AS trade_positions
			 FROM user_delegations d
			 JOIN users u ON u.id = d.target_user_id
			 LEFT JOIN trade_ordoro_accounts oa ON oa.user_id = u.id
			 WHERE d.operator_id = $1 AND u.status = 1 AND u.id <> $1
			 ORDER BY u.username, u.id`,
			operatorID,
		)
	}
	if err != nil {
		return nil, fmt.Errorf("list impersonation targets: %w", err)
	}
	defer rows.Close()

	targets := make([]model.ImpersonationTarget, 0)
	for rows.Next() {
		var item model.ImpersonationTarget
		var positions pq.StringArray
		if err := rows.Scan(
			&item.ID, &item.Username, &item.Email, &item.Avatar,
			&item.OrdoroConfigured, &item.CanEdit, &positions,
		); err != nil {
			return nil, err
		}
		item.TradePositions = []string(positions)
		if item.TradePositions == nil {
			item.TradePositions = []string{}
		}
		targets = append(targets, item)
	}
	return targets, rows.Err()
}

func (r *DelegationRepo) Upsert(operatorID, targetUserID, createdBy int64, canEdit bool, note string) (*model.UserDelegation, error) {
	if operatorID <= 0 || targetUserID <= 0 || operatorID == targetUserID {
		return nil, fmt.Errorf("操作人与被附着业务员不能相同")
	}
	var id int64
	err := r.db.QueryRow(
		`INSERT INTO user_delegations (operator_id, target_user_id, can_edit, note, created_by, created_at, updated_at)
		 VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
		 ON CONFLICT (operator_id, target_user_id) DO UPDATE SET
		     can_edit = EXCLUDED.can_edit,
		     note = EXCLUDED.note,
		     created_by = EXCLUDED.created_by,
		     updated_at = NOW()
		 RETURNING id`,
		operatorID, targetUserID, canEdit, strings.TrimSpace(note), createdBy,
	).Scan(&id)
	if err != nil {
		return nil, fmt.Errorf("save user delegation: %w", err)
	}
	return r.GetByID(id)
}

func (r *DelegationRepo) GetByID(id int64) (*model.UserDelegation, error) {
	var item model.UserDelegation
	var createdBy sql.NullInt64
	err := r.db.QueryRow(
		`SELECT d.id, d.operator_id, op.username, d.target_user_id, tg.username, tg.email,
		        d.can_edit, d.note, d.created_by, d.created_at, d.updated_at
		 FROM user_delegations d
		 JOIN users op ON op.id = d.operator_id
		 JOIN users tg ON tg.id = d.target_user_id
		 WHERE d.id = $1`,
		id,
	).Scan(
		&item.ID, &item.OperatorID, &item.OperatorUsername,
		&item.TargetUserID, &item.TargetUsername, &item.TargetEmail,
		&item.CanEdit, &item.Note, &createdBy, &item.CreatedAt, &item.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	if createdBy.Valid {
		item.CreatedBy = &createdBy.Int64
	}
	return &item, nil
}

func (r *DelegationRepo) ReplaceForOperator(operatorID, createdBy int64, targetIDs []int64, canEdit bool, note string) error {
	if operatorID <= 0 {
		return fmt.Errorf("无效的操作人编号")
	}
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	if _, err := tx.Exec(`DELETE FROM user_delegations WHERE operator_id = $1`, operatorID); err != nil {
		return fmt.Errorf("clear delegations: %w", err)
	}
	seen := map[int64]bool{}
	trimmedNote := strings.TrimSpace(note)
	for _, targetID := range targetIDs {
		if targetID <= 0 || targetID == operatorID || seen[targetID] {
			continue
		}
		seen[targetID] = true
		if _, err := tx.Exec(
			`INSERT INTO user_delegations (operator_id, target_user_id, can_edit, note, created_by, created_at, updated_at)
			 VALUES ($1, $2, $3, $4, $5, NOW(), NOW())`,
			operatorID, targetID, canEdit, trimmedNote, createdBy,
		); err != nil {
			return fmt.Errorf("insert delegation for target %d: %w", targetID, err)
		}
	}
	return tx.Commit()
}

func (r *DelegationRepo) Delete(id int64) error {
	res, err := r.db.Exec(`DELETE FROM user_delegations WHERE id = $1`, id)
	if err != nil {
		return fmt.Errorf("delete delegation: %w", err)
	}
	if affected, _ := res.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}
