package repo

import (
	"database/sql"
	"fmt"

	"yaerp/internal/model"

	"github.com/lib/pq"
)

type AttachmentOCRRepo struct {
	db *sql.DB
}

func NewAttachmentOCRRepo(db *sql.DB) *AttachmentOCRRepo {
	return &AttachmentOCRRepo{db: db}
}

func (r *AttachmentOCRRepo) Upsert(idx *model.GalleryOCRIndex) error {
	if idx == nil || idx.AttachmentID <= 0 {
		return fmt.Errorf("invalid gallery OCR index")
	}
	tokens := idx.SKUTokens
	if tokens == nil {
		tokens = []string{}
	}
	return r.db.QueryRow(
		`INSERT INTO attachment_ocr_indexes
		 (attachment_id, status, ocr_text, sku_tokens, sku_compact, brand, summary, model_used, error_message, updated_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
		 ON CONFLICT (attachment_id) DO UPDATE SET
		     status = EXCLUDED.status,
		     ocr_text = EXCLUDED.ocr_text,
		     sku_tokens = EXCLUDED.sku_tokens,
		     sku_compact = EXCLUDED.sku_compact,
		     brand = EXCLUDED.brand,
		     summary = EXCLUDED.summary,
		     model_used = EXCLUDED.model_used,
		     error_message = EXCLUDED.error_message,
		     updated_at = NOW()
		 RETURNING updated_at`,
		idx.AttachmentID,
		idx.Status,
		idx.OCRText,
		pq.Array(tokens),
		idx.SKUCompact,
		idx.Brand,
		idx.Summary,
		idx.ModelUsed,
		idx.ErrorMessage,
	).Scan(&idx.UpdatedAt)
}

func (r *AttachmentOCRRepo) MarkStatus(attachmentID int64, status, errorMsg string) error {
	_, err := r.db.Exec(
		`INSERT INTO attachment_ocr_indexes (attachment_id, status, error_message, updated_at)
		 VALUES ($1, $2, $3, NOW())
		 ON CONFLICT (attachment_id) DO UPDATE SET
		     status = EXCLUDED.status,
		     error_message = EXCLUDED.error_message,
		     updated_at = NOW()`,
		attachmentID, status, errorMsg,
	)
	return err
}

func (r *AttachmentOCRRepo) GetByAttachmentID(attachmentID int64) (*model.GalleryOCRIndex, error) {
	item := &model.GalleryOCRIndex{}
	var tokens pq.StringArray
	err := r.db.QueryRow(
		`SELECT attachment_id, status, ocr_text, sku_tokens, sku_compact, brand, summary, model_used, error_message, updated_at
		 FROM attachment_ocr_indexes
		 WHERE attachment_id = $1`,
		attachmentID,
	).Scan(
		&item.AttachmentID,
		&item.Status,
		&item.OCRText,
		&tokens,
		&item.SKUCompact,
		&item.Brand,
		&item.Summary,
		&item.ModelUsed,
		&item.ErrorMessage,
		&item.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	item.SKUTokens = []string(tokens)
	return item, nil
}

func (r *AttachmentOCRRepo) GetByAttachmentIDs(ids []int64) (map[int64]*model.GalleryOCRIndex, error) {
	result := make(map[int64]*model.GalleryOCRIndex, len(ids))
	if len(ids) == 0 {
		return result, nil
	}
	rows, err := r.db.Query(
		`SELECT attachment_id, status, ocr_text, sku_tokens, sku_compact, brand, summary, model_used, error_message, updated_at
		 FROM attachment_ocr_indexes
		 WHERE attachment_id = ANY($1)`,
		pq.Array(ids),
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	for rows.Next() {
		item := &model.GalleryOCRIndex{}
		var tokens pq.StringArray
		if err := rows.Scan(
			&item.AttachmentID,
			&item.Status,
			&item.OCRText,
			&tokens,
			&item.SKUCompact,
			&item.Brand,
			&item.Summary,
			&item.ModelUsed,
			&item.ErrorMessage,
			&item.UpdatedAt,
		); err != nil {
			return nil, err
		}
		item.SKUTokens = []string(tokens)
		result[item.AttachmentID] = item
	}
	return result, rows.Err()
}

func galleryAccessibleWhereClause(userID int64, directoryID *int64) (string, []any) {
	args := []any{"image/%", userID}
	where := ` WHERE a.mime_type LIKE $1 AND EXISTS (
		SELECT 1 FROM gallery_images gi
		LEFT JOIN gallery_directories gd ON gd.id = gi.directory_id
		WHERE gi.attachment_id = a.id`
	if directoryID != nil {
		args = append(args, *directoryID)
		where += fmt.Sprintf(` AND gi.directory_id = $%d`, len(args))
	}
	where += ` AND (
			a.uploader_id = $2
			OR (
				EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $2 AND r.code = 'admin')
				AND (
					COALESCE(gi.channel_id, gd.channel_id) IS NULL
					OR EXISTS (
						SELECT 1 FROM channel_members cm
						WHERE cm.channel_id = COALESCE(gi.channel_id, gd.channel_id) AND cm.user_id = $2
					)
				)
			)
			OR (gi.directory_id IS NULL AND gi.saved_by = $2)
			OR gd.owner_id = $2
			OR gd.visibility = 'public'
			OR EXISTS (SELECT 1 FROM gallery_directory_permissions gdp WHERE gdp.directory_id = gd.id AND gdp.user_id = $2 AND (gdp.can_view OR gdp.can_edit))
			OR (gd.visibility = 'channel' AND EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = gd.channel_id AND cm.user_id = $2))
		))`
	return where, args
}

func (r *AttachmentOCRRepo) GetStatusSummary(userID int64, directoryID *int64) (*model.GalleryOCRStatusSummary, error) {
	where, args := galleryAccessibleWhereClause(userID, directoryID)
	summary := &model.GalleryOCRStatusSummary{}
	err := r.db.QueryRow(
		`SELECT
			COUNT(*) AS total,
			COUNT(*) FILTER (WHERE aoi.status IN ('done', 'manual')) AS indexed,
			COUNT(*) FILTER (WHERE aoi.attachment_id IS NULL OR aoi.status = 'pending') AS pending,
			COUNT(*) FILTER (WHERE aoi.status = 'processing') AS processing,
			COUNT(*) FILTER (WHERE aoi.status = 'failed') AS failed,
			COUNT(*) FILTER (WHERE aoi.status = 'filename_only') AS filename_only
		 FROM attachments a
		 LEFT JOIN attachment_ocr_indexes aoi ON aoi.attachment_id = a.id`+where,
		args...,
	).Scan(
		&summary.Total,
		&summary.Indexed,
		&summary.Pending,
		&summary.Processing,
		&summary.Failed,
		&summary.FilenameOnly,
	)
	if err != nil {
		return nil, err
	}
	return summary, nil
}

func (r *AttachmentOCRRepo) ListPendingAccessibleIDs(userID int64, directoryID *int64, force bool, limit int) ([]int64, error) {
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	where, args := galleryAccessibleWhereClause(userID, directoryID)
	if !force {
		where += ` AND (aoi.attachment_id IS NULL OR aoi.status IN ('pending', 'failed', 'filename_only'))`
	} else {
		where += ` AND COALESCE(aoi.status, '') <> 'manual'`
	}
	args = append(args, limit)
	rows, err := r.db.Query(
		`SELECT a.id
		 FROM attachments a
		 LEFT JOIN attachment_ocr_indexes aoi ON aoi.attachment_id = a.id`+where+
			fmt.Sprintf(` ORDER BY a.created_at DESC LIMIT $%d`, len(args)),
		args...,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	ids := make([]int64, 0, limit)
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}
