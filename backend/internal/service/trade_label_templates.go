package service

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

type TradeLabelTemplate struct {
	ID          int64           `json:"id"`
	Name        string          `json:"name"`
	Category    string          `json:"category"`
	WidthMM     float64         `json:"width_mm"`
	HeightMM    float64         `json:"height_mm"`
	SceneJSON   json.RawMessage `json:"scene_json"`
	IsShared    bool            `json:"is_shared"`
	CreatedBy   *int64          `json:"created_by,omitempty"`
	CreatorName string          `json:"creator_name,omitempty"`
	CreatedAt   time.Time       `json:"created_at"`
	UpdatedAt   time.Time       `json:"updated_at"`
}

type SaveTradeLabelTemplateRequest struct {
	Name      string          `json:"name" binding:"required"`
	Category  string          `json:"category"`
	WidthMM   float64         `json:"width_mm"`
	HeightMM  float64         `json:"height_mm"`
	SceneJSON json.RawMessage `json:"scene_json"`
	IsShared  *bool           `json:"is_shared"`
}

func normalizeLabelTemplateCategory(category string) string {
	switch strings.ToLower(strings.TrimSpace(category)) {
	case "packing", "custom", "sku":
		return strings.ToLower(strings.TrimSpace(category))
	default:
		return "sku"
	}
}

func normalizeLabelTemplateInput(req *SaveTradeLabelTemplateRequest) (string, string, float64, float64, []byte, bool, error) {
	if req == nil {
		return "", "", 0, 0, nil, true, fmt.Errorf("模板内容不能为空")
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		return "", "", 0, 0, nil, true, fmt.Errorf("请输入模板名称")
	}
	if len([]rune(name)) > 80 {
		name = string([]rune(name)[:80])
	}
	category := normalizeLabelTemplateCategory(req.Category)
	w := req.WidthMM
	if w < 15 || w > 420 {
		w = 100
	}
	h := req.HeightMM
	if h < 15 || h > 420 {
		h = 60
	}
	sceneBytes := []byte("{}")
	if len(req.SceneJSON) > 0 {
		if len(req.SceneJSON) > 2*1024*1024 {
			return "", "", 0, 0, nil, true, fmt.Errorf("模板内容过大，请控制在 2MB 以内")
		}
		if !json.Valid(req.SceneJSON) {
			return "", "", 0, 0, nil, true, fmt.Errorf("模板画布 JSON 无效")
		}
		sceneBytes = req.SceneJSON
	}
	isShared := true
	if req.IsShared != nil {
		isShared = *req.IsShared
	}
	return name, category, w, h, sceneBytes, isShared, nil
}

func (s *TradeService) ListLabelTemplates(userID int64) ([]TradeLabelTemplate, error) {
	rows, err := s.repo.DB().Query(
		`SELECT t.id, t.name, t.category, t.width_mm, t.height_mm, t.scene_json,
		        t.is_shared, t.created_by, COALESCE(u.username, ''), t.created_at, t.updated_at
		 FROM trade_label_templates t
		 LEFT JOIN users u ON u.id = t.created_by
		 WHERE t.is_shared = TRUE OR t.created_by = $1
		 ORDER BY t.updated_at DESC, t.id DESC
		 LIMIT 200`,
		userID,
	)
	if err != nil {
		return nil, fmt.Errorf("加载标签模板失败: %w", err)
	}
	defer rows.Close()

	list := make([]TradeLabelTemplate, 0)
	for rows.Next() {
		var item TradeLabelTemplate
		var createdBy sql.NullInt64
		var raw []byte
		if err := rows.Scan(
			&item.ID, &item.Name, &item.Category, &item.WidthMM, &item.HeightMM,
			&raw, &item.IsShared, &createdBy, &item.CreatorName, &item.CreatedAt, &item.UpdatedAt,
		); err != nil {
			return nil, err
		}
		if createdBy.Valid {
			v := createdBy.Int64
			item.CreatedBy = &v
		}
		item.SceneJSON = json.RawMessage(raw)
		list = append(list, item)
	}
	return list, rows.Err()
}

func (s *TradeService) CreateLabelTemplate(userID int64, req *SaveTradeLabelTemplateRequest) (*TradeLabelTemplate, error) {
	name, category, w, h, sceneBytes, isShared, err := normalizeLabelTemplateInput(req)
	if err != nil {
		return nil, err
	}
	var id int64
	err = s.repo.DB().QueryRow(
		`INSERT INTO trade_label_templates (name, category, width_mm, height_mm, scene_json, is_shared, created_by, created_at, updated_at)
		 VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, NOW(), NOW())
		 RETURNING id`,
		name, category, w, h, string(sceneBytes), isShared, userID,
	).Scan(&id)
	if err != nil {
		return nil, fmt.Errorf("保存模板失败: %w", err)
	}
	return s.getLabelTemplateByID(id)
}

func (s *TradeService) UpdateLabelTemplate(userID, templateID int64, req *SaveTradeLabelTemplateRequest, realActorID ...int64) (*TradeLabelTemplate, error) {
	existing, err := s.getLabelTemplateByID(templateID)
	if err != nil {
		return nil, err
	}
	if err := s.requireLabelTemplateOwnerOrAdmin(userID, existing, realActorID...); err != nil {
		return nil, err
	}
	name, category, w, h, sceneBytes, isShared, err := normalizeLabelTemplateInput(req)
	if err != nil {
		return nil, err
	}
	_, err = s.repo.DB().Exec(
		`UPDATE trade_label_templates
		 SET name = $1, category = $2, width_mm = $3, height_mm = $4,
		     scene_json = $5::jsonb, is_shared = $6, updated_at = NOW()
		 WHERE id = $7`,
		name, category, w, h, string(sceneBytes), isShared, templateID,
	)
	if err != nil {
		return nil, fmt.Errorf("更新模板失败: %w", err)
	}
	return s.getLabelTemplateByID(templateID)
}

func (s *TradeService) DeleteLabelTemplate(userID, templateID int64, realActorID ...int64) error {
	existing, err := s.getLabelTemplateByID(templateID)
	if err != nil {
		return err
	}
	if err := s.requireLabelTemplateOwnerOrAdmin(userID, existing, realActorID...); err != nil {
		return err
	}
	_, err = s.repo.DB().Exec(`DELETE FROM trade_label_templates WHERE id = $1`, templateID)
	return err
}

func (s *TradeService) getLabelTemplateByID(id int64) (*TradeLabelTemplate, error) {
	var item TradeLabelTemplate
	var createdBy sql.NullInt64
	var raw []byte
	err := s.repo.DB().QueryRow(
		`SELECT t.id, t.name, t.category, t.width_mm, t.height_mm, t.scene_json,
		        t.is_shared, t.created_by, COALESCE(u.username, ''), t.created_at, t.updated_at
		 FROM trade_label_templates t
		 LEFT JOIN users u ON u.id = t.created_by
		 WHERE t.id = $1`,
		id,
	).Scan(
		&item.ID, &item.Name, &item.Category, &item.WidthMM, &item.HeightMM,
		&raw, &item.IsShared, &createdBy, &item.CreatorName, &item.CreatedAt, &item.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, sql.ErrNoRows
	}
	if err != nil {
		return nil, err
	}
	if createdBy.Valid {
		v := createdBy.Int64
		item.CreatedBy = &v
	}
	item.SceneJSON = json.RawMessage(raw)
	return &item, nil
}

func (s *TradeService) requireLabelTemplateOwnerOrAdmin(userID int64, tpl *TradeLabelTemplate, realActorID ...int64) error {
	if tpl == nil {
		return sql.ErrNoRows
	}
	if tpl.IsShared {
		// Shared team templates can be updated by creator or any admin; deleting still checks owner/admin.
	}
	if tpl.CreatedBy != nil && *tpl.CreatedBy == userID {
		return nil
	}
	if admin, err := s.isAdmin(userID); err == nil && admin {
		return nil
	}
	if len(realActorID) > 0 && realActorID[0] > 0 {
		if tpl.CreatedBy != nil && *tpl.CreatedBy == realActorID[0] {
			return nil
		}
		if admin, err := s.isAdmin(realActorID[0]); err == nil && admin {
			return nil
		}
	}
	return fmt.Errorf("只有模板创建人或管理员可以修改或删除该模板")
}
