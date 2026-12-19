package repo

import (
	"database/sql"
	"fmt"
	"strings"
	"unicode"

	"yaerp/internal/model"

	"github.com/lib/pq"
)

type AttachmentRepo struct {
	db *sql.DB
}

func NewAttachmentRepo(db *sql.DB) *AttachmentRepo {
	return &AttachmentRepo{db: db}
}

func (r *AttachmentRepo) Create(a *model.Attachment) error {
	return r.db.QueryRow(
		`INSERT INTO attachments (filename, mime_type, size, bucket, object_key, content_hash, uploader_id)
		 VALUES ($1, $2, $3, $4, $5, NULLIF($6, ''), $7) RETURNING id, created_at`,
		a.Filename, a.MimeType, a.Size, a.Bucket, a.ObjectKey, a.ContentHash, a.UploaderID,
	).Scan(&a.ID, &a.CreatedAt)
}

func (r *AttachmentRepo) GetByID(id int64) (*model.Attachment, error) {
	a := &model.Attachment{}
	err := r.db.QueryRow(
		`SELECT a.id, a.filename, a.mime_type, a.size, a.bucket, a.object_key, COALESCE(a.content_hash, ''), COALESCE(a.uploader_id, 0),
		        COALESCE(u.username, ''), a.created_at
		 FROM attachments a
		 LEFT JOIN users u ON u.id = a.uploader_id
		 WHERE a.id = $1`, id,
	).Scan(&a.ID, &a.Filename, &a.MimeType, &a.Size, &a.Bucket, &a.ObjectKey, &a.ContentHash, &a.UploaderID, &a.UploaderName, &a.CreatedAt)
	if err != nil {
		return nil, err
	}
	return a, nil
}

// GetByContentHash looks up an already stored file with the same bytes.
func (r *AttachmentRepo) GetByContentHash(contentHash string) (*model.Attachment, error) {
	a := &model.Attachment{}
	err := r.db.QueryRow(
		`SELECT a.id, a.filename, a.mime_type, a.size, a.bucket, a.object_key, COALESCE(a.content_hash, ''), COALESCE(a.uploader_id, 0),
		        COALESCE(u.username, ''), a.created_at
		 FROM attachments a
		 LEFT JOIN users u ON u.id = a.uploader_id
		 WHERE a.content_hash = $1
		 ORDER BY a.id
		 LIMIT 1`, contentHash,
	).Scan(&a.ID, &a.Filename, &a.MimeType, &a.Size, &a.Bucket, &a.ObjectKey, &a.ContentHash, &a.UploaderID, &a.UploaderName, &a.CreatedAt)
	if err != nil {
		return nil, err
	}
	return a, nil
}

// GetByContentHashForUploader scopes byte-level deduplication to the same
// uploader so one user's private mail/upload attachment is never reused across
// unrelated users.
func (r *AttachmentRepo) GetByContentHashForUploader(contentHash string, uploaderID int64) (*model.Attachment, error) {
	a := &model.Attachment{}
	err := r.db.QueryRow(
		`SELECT a.id, a.filename, a.mime_type, a.size, a.bucket, a.object_key, COALESCE(a.content_hash, ''), COALESCE(a.uploader_id, 0),
		        COALESCE(u.username, ''), a.created_at
		 FROM attachments a
		 LEFT JOIN users u ON u.id = a.uploader_id
		 WHERE a.content_hash = $1 AND a.uploader_id = $2
		 ORDER BY a.id
		 LIMIT 1`, contentHash, uploaderID,
	).Scan(&a.ID, &a.Filename, &a.MimeType, &a.Size, &a.Bucket, &a.ObjectKey, &a.ContentHash, &a.UploaderID, &a.UploaderName, &a.CreatedAt)
	if err != nil {
		return nil, err
	}
	return a, nil
}

// HasOtherUserReferences reports whether any channel message, gallery item, or
// trade order photo owned/uploaded/saved by a user other than actorUserID
// references attachmentID, so callers avoid mutating shared attachments in place.
func (r *AttachmentRepo) HasOtherUserReferences(attachmentID, actorUserID int64) (bool, error) {
	var shared bool
	err := r.db.QueryRow(
		`SELECT EXISTS (
			SELECT 1 FROM channel_messages
			 WHERE attachment_id = $1 AND recalled_at IS NULL AND sender_id <> $2
		) OR EXISTS (
			SELECT 1 FROM gallery_images
			 WHERE attachment_id = $1 AND saved_by <> $2
		) OR EXISTS (
			SELECT 1 FROM trade_item_images
			 WHERE attachment_id = $1 AND COALESCE(uploaded_by, 0) <> $2
		) OR EXISTS (
			SELECT 1 FROM trade_inspection_photos
			 WHERE attachment_id = $1 AND COALESCE(uploaded_by, 0) <> $2
		)`,
		attachmentID, actorUserID,
	).Scan(&shared)
	return shared, err
}

// IsUserAdmin returns true if userID holds the admin role.
func (r *AttachmentRepo) IsUserAdmin(userID int64) (bool, error) {
	var isAdmin bool
	err := r.db.QueryRow(
		`SELECT EXISTS(
			SELECT 1
			  FROM user_roles ur
			  JOIN roles role ON role.id = ur.role_id
			 WHERE ur.user_id = $1 AND role.code = 'admin'
		)`,
		userID,
	).Scan(&isAdmin)
	return isAdmin, err
}

// HasAccessibleChannelOrAvatarRef returns true when attachmentID belongs to a
// channel message, channel backup, or channel avatar that userID is a member
// or owner of, or is referenced as a user profile avatar.
func (r *AttachmentRepo) HasAccessibleChannelOrAvatarRef(attachmentID, userID int64) (bool, error) {
	var allowed bool
	err := r.db.QueryRow(
		`SELECT EXISTS (
			SELECT 1
			  FROM channel_messages m
			  JOIN channels c ON c.id = m.channel_id
			 WHERE m.attachment_id = $1
			   AND m.recalled_at IS NULL
			   AND (c.owner_id = $2 OR EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = $2))
		)
		OR EXISTS (
			SELECT 1
			  FROM channels c
			 WHERE c.avatar_attachment_id = $1
			   AND (c.owner_id = $2 OR EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = $2))
		)
		OR EXISTS (
			SELECT 1
			  FROM channel_backups cb
			  LEFT JOIN channels c ON c.id = cb.source_channel_id
			 WHERE cb.attachment_id = $1
			   AND (cb.created_by = $2 OR c.owner_id = $2)
		)
		OR EXISTS (
			SELECT 1
			  FROM users u
			 WHERE u.avatar LIKE '%/files/' || $1::text || '/%'
		)`,
		attachmentID, userID,
	).Scan(&allowed)
	return allowed, err
}

func (r *AttachmentRepo) UpdateContentHash(id int64, contentHash string) error {
	result, err := r.db.Exec(
		`UPDATE attachments
		    SET content_hash = $1
		  WHERE id = $2 AND COALESCE(content_hash, '') = ''`,
		contentHash, id,
	)
	if err != nil {
		return err
	}
	rows, _ := result.RowsAffected()
	if rows == 0 {
		var exists bool
		if err := r.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM attachments WHERE id = $1)`, id).Scan(&exists); err != nil {
			return err
		}
		if !exists {
			return sql.ErrNoRows
		}
	}
	return nil
}

func (r *AttachmentRepo) ListGalleryAttachmentsMissingHash() ([]*model.Attachment, error) {
	rows, err := r.db.Query(
		`SELECT DISTINCT a.id, a.filename, a.mime_type, a.size, a.bucket, a.object_key,
		        COALESCE(a.content_hash, ''), COALESCE(a.uploader_id, 0), COALESCE(u.username, ''), a.created_at
		   FROM attachments a
		   JOIN gallery_images gi ON gi.attachment_id = a.id
		   LEFT JOIN users u ON u.id = a.uploader_id
		  WHERE COALESCE(a.content_hash, '') = ''
		  ORDER BY a.id`,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	attachments := make([]*model.Attachment, 0)
	for rows.Next() {
		a := &model.Attachment{}
		if err := rows.Scan(&a.ID, &a.Filename, &a.MimeType, &a.Size, &a.Bucket, &a.ObjectKey, &a.ContentHash, &a.UploaderID, &a.UploaderName, &a.CreatedAt); err != nil {
			return nil, err
		}
		attachments = append(attachments, a)
	}
	return attachments, rows.Err()
}

func (r *AttachmentRepo) UpdateFilename(id int64, filename string) error {
	result, err := r.db.Exec(`UPDATE attachments SET filename = $1 WHERE id = $2`, filename, id)
	if err != nil {
		return err
	}
	rows, _ := result.RowsAffected()
	if rows == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *AttachmentRepo) ReplaceContent(id int64, filename, mimeType string, size int64, objectKey, contentHash string) error {
	result, err := r.db.Exec(
		`UPDATE attachments
		    SET filename = $1,
		        mime_type = $2,
		        size = $3,
		        object_key = $4,
		        content_hash = $5
		  WHERE id = $6`,
		filename, mimeType, size, objectKey, contentHash, id,
	)
	if err != nil {
		return err
	}
	rows, _ := result.RowsAffected()
	if rows == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *AttachmentRepo) ListByMimePrefix(prefix string, page, size int) ([]*model.Attachment, int64, error) {
	return r.ListByMimePrefixFiltered(prefix, page, size, nil, nil)
}

func (r *AttachmentRepo) ListByMimePrefixFiltered(prefix string, page, size int, directoryID *int64, channelID *int64) ([]*model.Attachment, int64, error) {
	return r.ListAccessibleByMimePrefixFiltered(prefix, page, size, 0, directoryID, channelID)
}

func compactSearchToken(raw string) string {
	var b strings.Builder
	b.Grow(len(raw))
	for _, r := range raw {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(unicode.ToUpper(r))
		}
	}
	return b.String()
}

func (r *AttachmentRepo) ListAccessibleByMimePrefixFiltered(prefix string, page, size int, userID int64, directoryID *int64, channelID *int64) ([]*model.Attachment, int64, error) {
	return r.ListAccessibleByMimePrefixFilteredWithQuery(prefix, page, size, userID, directoryID, channelID, "", false)
}

func (r *AttachmentRepo) ListAccessibleByMimePrefixFilteredWithQuery(prefix string, page, size int, userID int64, directoryID *int64, channelID *int64, query string, ocrOnly bool) ([]*model.Attachment, int64, error) {
	where := ` WHERE a.mime_type LIKE $1 AND EXISTS (
		SELECT 1 FROM gallery_images gi
		LEFT JOIN gallery_directories gd ON gd.id = gi.directory_id
		WHERE gi.attachment_id = a.id`
	args := []any{prefix + "%", userID}
	if directoryID != nil {
		args = append(args, *directoryID)
		where += fmt.Sprintf(` AND gi.directory_id = $%d`, len(args))
	}
	if channelID != nil {
		args = append(args, *channelID)
		where += fmt.Sprintf(` AND COALESCE(gi.channel_id, gd.channel_id) = $%d`, len(args))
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

	if ocrOnly {
		where += ` AND COALESCE(aoi.status, '') IN ('done', 'manual')`
	}

	trimmedQuery := strings.TrimSpace(query)
	if trimmedQuery != "" {
		terms := strings.Fields(trimmedQuery)
		if len(terms) > 6 {
			terms = terms[:6]
		}
		for _, term := range terms {
			likeArg := "%" + term + "%"
			args = append(args, likeArg)
			likeIdx := len(args)
			compact := compactSearchToken(term)
			orderScopeSQL := `
					   AND (
					       o.owner_id = $2
					       OR EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $2 AND r.code = 'admin')
					       OR EXISTS (
					           SELECT 1 FROM trade_user_positions tup
					           JOIN trade_positions tp ON tp.id = tup.position_id
					           WHERE tup.user_id = $2 AND tp.enabled = TRUE
					             AND (
					                 tp.code = 'manager'
					                 OR tp.code IN ('sourcing', 'purchasing', 'quotation')
					                 OR (tp.code <> 'sales' AND o.stage NOT IN ('inquiry', 'supplier_quote', 'quotation'))
					             )
					       )
					   )`
			orderMatchSQL := fmt.Sprintf(
				` OR EXISTS (
					SELECT 1
					  FROM trade_item_images ti
					  JOIN trade_orders o ON o.id = ti.order_id AND o.deleted_at IS NULL
					  JOIN trade_order_items it ON it.id = ti.order_item_id
					 WHERE ti.attachment_id = a.id`+orderScopeSQL+`
					   AND (o.order_no ILIKE $%d OR it.sku ILIKE $%d OR it.product_name ILIKE $%d%%s)
				) OR EXISTS (
					SELECT 1
					  FROM trade_inspection_photos ip
					  JOIN trade_orders o ON o.id = ip.order_id AND o.deleted_at IS NULL
					  JOIN trade_order_items it ON it.order_id = o.id AND (ip.order_item_id IS NULL OR it.id = ip.order_item_id)
					 WHERE ip.attachment_id = a.id`+orderScopeSQL+`
					   AND (o.order_no ILIKE $%d OR it.sku ILIKE $%d OR it.product_name ILIKE $%d%%s)
				)`,
				likeIdx, likeIdx, likeIdx, likeIdx, likeIdx, likeIdx,
			)
			if len(compact) >= 2 {
				args = append(args, "%"+compact+"%")
				compactIdx := len(args)
				compactClause := fmt.Sprintf(` OR regexp_replace(UPPER(it.sku), '[^A-Z0-9]+', '', 'g') LIKE $%d`, compactIdx)
				orderMatchSQL = fmt.Sprintf(orderMatchSQL, compactClause, compactClause)
				where += fmt.Sprintf(
					` AND (a.filename ILIKE $%d OR COALESCE(aoi.ocr_text, '') ILIKE $%d OR COALESCE(aoi.brand, '') ILIKE $%d OR COALESCE(aoi.summary, '') ILIKE $%d OR COALESCE(aoi.sku_compact, '') LIKE $%d OR regexp_replace(UPPER(a.filename), '[^A-Z0-9]+', '', 'g') LIKE $%d%s)`,
					likeIdx, likeIdx, likeIdx, likeIdx, compactIdx, compactIdx, orderMatchSQL,
				)
			} else {
				orderMatchSQL = fmt.Sprintf(orderMatchSQL, "", "")
				where += fmt.Sprintf(
					` AND (a.filename ILIKE $%d OR COALESCE(aoi.ocr_text, '') ILIKE $%d OR COALESCE(aoi.brand, '') ILIKE $%d OR COALESCE(aoi.summary, '') ILIKE $%d%s)`,
					likeIdx, likeIdx, likeIdx, likeIdx, orderMatchSQL,
				)
			}
		}
	}

	joinOCR := ` LEFT JOIN attachment_ocr_indexes aoi ON aoi.attachment_id = a.id`

	var total int64
	err := r.db.QueryRow(
		`SELECT COUNT(*) FROM attachments a`+joinOCR+where,
		args...,
	).Scan(&total)
	if err != nil {
		return nil, 0, err
	}

	orderBy := ` ORDER BY a.created_at DESC`
	if trimmedQuery != "" {
		fullUpper := strings.ToUpper(trimmedQuery)
		fullLike := "%" + trimmedQuery + "%"
		fullCompact := compactSearchToken(trimmedQuery)
		args = append(args, fullUpper, "%"+fullCompact+"%", fullLike)
		upperIdx := len(args) - 2
		compactIdx := len(args) - 1
		likeIdx := len(args)
		if len(fullCompact) >= 2 {
			orderBy = fmt.Sprintf(
				` ORDER BY CASE
					WHEN $%d = ANY(COALESCE(aoi.sku_tokens, '{}')) THEN 0
					WHEN COALESCE(aoi.sku_compact, '') LIKE $%d THEN 1
					WHEN a.filename ILIKE $%d THEN 2
					WHEN COALESCE(aoi.brand, '') ILIKE $%d THEN 3
					ELSE 4
				END ASC, a.created_at DESC`,
				upperIdx, compactIdx, likeIdx, likeIdx,
			)
		} else {
			orderBy = fmt.Sprintf(
				` ORDER BY CASE
					WHEN a.filename ILIKE $%d THEN 1
					WHEN COALESCE(aoi.brand, '') ILIKE $%d THEN 2
					ELSE 3
				END ASC, a.created_at DESC`,
				likeIdx, likeIdx,
			)
		}
	}

	offset := (page - 1) * size
	args = append(args, size, offset)
	rows, err := r.db.Query(
		`SELECT a.id, a.filename, a.mime_type, a.size, a.bucket, a.object_key, COALESCE(a.content_hash, ''), COALESCE(a.uploader_id, 0),
		        COALESCE(u.username, ''), a.created_at
		 FROM attachments a
		 LEFT JOIN users u ON u.id = a.uploader_id`+joinOCR+where+orderBy+fmt.Sprintf(` LIMIT $%d OFFSET $%d`, len(args)-1, len(args)),
		args...,
	)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	var list []*model.Attachment
	for rows.Next() {
		a := &model.Attachment{}
		if err := rows.Scan(&a.ID, &a.Filename, &a.MimeType, &a.Size, &a.Bucket, &a.ObjectKey, &a.ContentHash, &a.UploaderID, &a.UploaderName, &a.CreatedAt); err != nil {
			return nil, 0, err
		}
		list = append(list, a)
	}
	return list, total, nil
}

type AttachmentOrderLink struct {
	OrderNos []string
	SKUs     []string
}

// ListOrderLinksForAttachments resolves linked trade order numbers and SKUs
// for a batch of gallery attachments, strictly scoped to active orders the
// caller has permission to view (admin, manager, owner, or operational seat).
func (r *AttachmentRepo) ListOrderLinksForAttachments(attachmentIDs []int64, userID int64) (map[int64]*AttachmentOrderLink, error) {
	result := make(map[int64]*AttachmentOrderLink, len(attachmentIDs))
	if len(attachmentIDs) == 0 {
		return result, nil
	}
	rows, err := r.db.Query(
		`SELECT attachment_id, order_no, sku
		 FROM (
			SELECT ti.attachment_id, o.order_no, COALESCE(NULLIF(TRIM(it.sku), ''), TRIM(it.product_name), '') AS sku
			  FROM trade_item_images ti
			  JOIN trade_orders o ON o.id = ti.order_id AND o.deleted_at IS NULL
			  JOIN trade_order_items it ON it.id = ti.order_item_id
			 WHERE ti.attachment_id = ANY($1)
			   AND (
			       o.owner_id = $2
			       OR EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $2 AND r.code = 'admin')
			       OR EXISTS (
			           SELECT 1 FROM trade_user_positions tup
			           JOIN trade_positions tp ON tp.id = tup.position_id
			           WHERE tup.user_id = $2 AND tp.enabled = TRUE
			             AND (
			                 tp.code = 'manager'
			                 OR tp.code IN ('sourcing', 'purchasing', 'quotation')
			                 OR (tp.code <> 'sales' AND o.stage NOT IN ('inquiry', 'supplier_quote', 'quotation'))
			             )
			       )
			   )
			UNION
			SELECT ip.attachment_id, o.order_no, COALESCE(NULLIF(TRIM(it.sku), ''), TRIM(it.product_name), '') AS sku
			  FROM trade_inspection_photos ip
			  JOIN trade_orders o ON o.id = ip.order_id AND o.deleted_at IS NULL
			  JOIN trade_order_items it ON it.order_id = o.id AND (ip.order_item_id IS NULL OR it.id = ip.order_item_id)
			 WHERE ip.attachment_id = ANY($1)
			   AND (
			       o.owner_id = $2
			       OR EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $2 AND r.code = 'admin')
			       OR EXISTS (
			           SELECT 1 FROM trade_user_positions tup
			           JOIN trade_positions tp ON tp.id = tup.position_id
			           WHERE tup.user_id = $2 AND tp.enabled = TRUE
			             AND (
			                 tp.code = 'manager'
			                 OR tp.code IN ('sourcing', 'purchasing', 'quotation')
			                 OR (tp.code <> 'sales' AND o.stage NOT IN ('inquiry', 'supplier_quote', 'quotation'))
			             )
			       )
			   )
		 ) links
		 ORDER BY attachment_id, order_no, sku`,
		pq.Array(attachmentIDs), userID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	seenOrder := make(map[int64]map[string]bool)
	seenSKU := make(map[int64]map[string]bool)
	for rows.Next() {
		var attID int64
		var orderNo, sku string
		if err := rows.Scan(&attID, &orderNo, &sku); err != nil {
			return nil, err
		}
		entry := result[attID]
		if entry == nil {
			entry = &AttachmentOrderLink{}
			result[attID] = entry
			seenOrder[attID] = map[string]bool{}
			seenSKU[attID] = map[string]bool{}
		}
		if orderNo != "" && !seenOrder[attID][orderNo] {
			seenOrder[attID][orderNo] = true
			entry.OrderNos = append(entry.OrderNos, orderNo)
		}
		if sku != "" && !seenSKU[attID][sku] {
			seenSKU[attID][sku] = true
			entry.SKUs = append(entry.SKUs, sku)
		}
	}
	return result, rows.Err()
}

func (r *AttachmentRepo) Delete(id int64) (*model.Attachment, error) {
	a := &model.Attachment{}
	err := r.db.QueryRow(
		`DELETE FROM attachments WHERE id = $1
		 RETURNING id, filename, mime_type, size, bucket, object_key, COALESCE(content_hash, ''), COALESCE(uploader_id, 0), created_at`, id,
	).Scan(&a.ID, &a.Filename, &a.MimeType, &a.Size, &a.Bucket, &a.ObjectKey, &a.ContentHash, &a.UploaderID, &a.CreatedAt)
	if err != nil {
		return nil, err
	}
	return a, nil
}
