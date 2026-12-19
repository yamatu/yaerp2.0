package repo

import (
	"database/sql"
	"errors"
	"fmt"
	"time"

	"yaerp/internal/model"
)

func scanMailSendQueueItem(scanner interface{ Scan(dest ...any) error }) (*model.MailSendQueueItem, error) {
	item := &model.MailSendQueueItem{}
	err := scanner.Scan(
		&item.ID, &item.UserID, &item.AccountID, &item.AccountEmail,
		&item.Status, &item.Subject, &item.ToSummary,
		&item.AttachmentCount, &item.Attempts, &item.MaxAttempts,
		&item.NextRetryAt, &item.MessageID, &item.LastError,
		&item.CreatedAt, &item.StartedAt, &item.SentAt, &item.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	return item, nil
}

const mailSendQueueSelectCols = `id, user_id, account_id, account_email, status, subject, to_summary,
	attachment_count, attempts, max_attempts, next_retry_at, message_id, last_error,
	created_at, started_at, sent_at, updated_at`

func (r *MailRepo) CreateSendQueueItem(
	userID, accountID int64,
	accountEmail, subject, toSummary string,
	payload []byte,
	attachments []model.MailSendQueueAttachment,
) (*model.MailSendQueueItem, error) {
	tx, err := r.db.Begin()
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	item, err := scanMailSendQueueItem(tx.QueryRow(
		`INSERT INTO mail_send_queue (
			user_id, account_id, account_email, status, subject, to_summary,
			payload_json, attachment_count, attempts, max_attempts, next_retry_at
		) VALUES ($1, $2, $3, 'queued', $4, $5, $6, $7, 0, 3, NOW())
		RETURNING `+mailSendQueueSelectCols,
		userID, accountID, accountEmail, subject, toSummary, payload, len(attachments),
	))
	if err != nil {
		return nil, err
	}

	for _, att := range attachments {
		if _, err := tx.Exec(
			`INSERT INTO mail_send_queue_attachments (queue_id, filename, content_type, size_bytes, data)
			 VALUES ($1, $2, $3, $4, $5)`,
			item.ID, att.Filename, att.ContentType, len(att.Data), att.Data,
		); err != nil {
			return nil, err
		}
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return item, nil
}

// ListSendQueueItems returns the authenticated user's own outbox queue items.
// Strictly scoped by user_id to prevent cross-user IDOR.
func (r *MailRepo) ListSendQueueItems(userID int64, limit int) ([]model.MailSendQueueItem, error) {
	if limit <= 0 || limit > 100 {
		limit = 40
	}
	rows, err := r.db.Query(
		`SELECT `+mailSendQueueSelectCols+`
		   FROM mail_send_queue
		  WHERE user_id = $1
		    AND (
		      status IN ('queued', 'sending', 'failed')
		      OR (status = 'sent' AND updated_at >= NOW() - INTERVAL '24 hours')
		    )
		  ORDER BY
		    CASE status WHEN 'sending' THEN 0 WHEN 'queued' THEN 1 WHEN 'failed' THEN 2 ELSE 3 END,
		    created_at DESC
		  LIMIT $2`,
		userID, limit,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := make([]model.MailSendQueueItem, 0)
	for rows.Next() {
		item, scanErr := scanMailSendQueueItem(rows)
		if scanErr != nil {
			return nil, scanErr
		}
		result = append(result, *item)
	}
	return result, rows.Err()
}

func (r *MailRepo) GetSendQueueItem(userID, id int64) (*model.MailSendQueueItem, error) {
	item, err := scanMailSendQueueItem(r.db.QueryRow(
		`SELECT `+mailSendQueueSelectCols+`
		   FROM mail_send_queue
		  WHERE id = $1 AND user_id = $2`,
		id, userID,
	))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("发件队列记录不存在")
	}
	return item, err
}

// ClaimSendQueueItem atomically claims a due queued row for sending, ensuring at
// most one row per mailbox account is concurrently in 'sending' state so workers
// never block each other or starve other users behind a slow SMTP/AliMail account.
func (r *MailRepo) ClaimSendQueueItem(id int64) (*model.MailSendQueueItem, []byte, bool, error) {
	item := &model.MailSendQueueItem{}
	var payload []byte
	err := r.db.QueryRow(
		`UPDATE mail_send_queue q
		    SET status = 'sending',
		        attempts = attempts + 1,
		        started_at = COALESCE(started_at, NOW()),
		        updated_at = NOW()
		  WHERE q.id = $1
		    AND q.status = 'queued'
		    AND q.next_retry_at <= NOW()
		    AND NOT EXISTS (
		        SELECT 1 FROM mail_send_queue busy
		         WHERE busy.account_id = q.account_id
		           AND busy.status = 'sending'
		    )
		RETURNING `+mailSendQueueSelectCols+`, payload_json`,
		id,
	).Scan(
		&item.ID, &item.UserID, &item.AccountID, &item.AccountEmail,
		&item.Status, &item.Subject, &item.ToSummary,
		&item.AttachmentCount, &item.Attempts, &item.MaxAttempts,
		&item.NextRetryAt, &item.MessageID, &item.LastError,
		&item.CreatedAt, &item.StartedAt, &item.SentAt, &item.UpdatedAt,
		&payload,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil, false, nil
	}
	if err != nil {
		return nil, nil, false, err
	}
	return item, payload, true, nil
}

// TouchSendQueueHeartbeat refreshes updated_at while a large attachment is actively
// uploading over SMTP/AliMail so stale-item recovery never double-sends an active job.
func (r *MailRepo) TouchSendQueueHeartbeat(id int64) error {
	_, err := r.db.Exec(
		`UPDATE mail_send_queue SET updated_at = NOW() WHERE id = $1 AND status = 'sending'`,
		id,
	)
	return err
}

// NextDueSendQueueIDForAccount returns the next queued due item for an account so
// a worker can immediately chain-drain consecutive sends for the same mailbox.
func (r *MailRepo) NextDueSendQueueIDForAccount(accountID int64) (int64, error) {
	var id int64
	err := r.db.QueryRow(
		`SELECT id
		   FROM mail_send_queue
		  WHERE account_id = $1
		    AND status = 'queued'
		    AND next_retry_at <= NOW()
		  ORDER BY next_retry_at ASC, id ASC
		  LIMIT 1`,
		accountID,
	).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil
	}
	return id, err
}

func (r *MailRepo) ListSendQueueAttachments(queueID int64) ([]model.MailSendQueueAttachment, error) {
	rows, err := r.db.Query(
		`SELECT id, queue_id, filename, content_type, size_bytes, data
		   FROM mail_send_queue_attachments
		  WHERE queue_id = $1
		  ORDER BY id ASC`,
		queueID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]model.MailSendQueueAttachment, 0)
	for rows.Next() {
		var att model.MailSendQueueAttachment
		if err := rows.Scan(&att.ID, &att.QueueID, &att.Filename, &att.ContentType, &att.SizeBytes, &att.Data); err != nil {
			return nil, err
		}
		items = append(items, att)
	}
	return items, rows.Err()
}

// MarkSendQueueSent marks the item sent and purges stored attachment bytes so PostgreSQL stays lean.
func (r *MailRepo) MarkSendQueueSent(id int64, messageID string, sentAt time.Time) (*model.MailSendQueueItem, error) {
	tx, err := r.db.Begin()
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	item, err := scanMailSendQueueItem(tx.QueryRow(
		`UPDATE mail_send_queue
		    SET status = 'sent',
		        message_id = $2,
		        last_error = '',
		        sent_at = $3,
		        updated_at = NOW()
		  WHERE id = $1 AND status = 'sending'
		RETURNING `+mailSendQueueSelectCols,
		id, messageID, sentAt,
	))
	if err != nil {
		return nil, err
	}
	if _, err := tx.Exec(`DELETE FROM mail_send_queue_attachments WHERE queue_id = $1`, id); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return item, nil
}

// MarkSendQueueFailure schedules an exponential-backoff retry or marks failed permanently.
func (r *MailRepo) MarkSendQueueFailure(id int64, errMsg string, retryDelay time.Duration, permanent bool) (*model.MailSendQueueItem, error) {
	if permanent {
		return scanMailSendQueueItem(r.db.QueryRow(
			`UPDATE mail_send_queue
			    SET status = 'failed',
			        last_error = $2,
			        updated_at = NOW()
			  WHERE id = $1 AND status = 'sending'
			RETURNING `+mailSendQueueSelectCols,
			id, errMsg,
		))
	}
	nextAt := time.Now().Add(retryDelay)
	return scanMailSendQueueItem(r.db.QueryRow(
		`UPDATE mail_send_queue
		    SET status = CASE WHEN attempts < max_attempts THEN 'queued' ELSE 'failed' END,
		        last_error = $2,
		        next_retry_at = CASE WHEN attempts < max_attempts THEN $3 ELSE next_retry_at END,
		        updated_at = NOW()
		  WHERE id = $1 AND status = 'sending'
		RETURNING `+mailSendQueueSelectCols,
		id, errMsg, nextAt,
	))
}

func (r *MailRepo) RetrySendQueueItem(userID, id int64) (*model.MailSendQueueItem, error) {
	item, err := scanMailSendQueueItem(r.db.QueryRow(
		`UPDATE mail_send_queue
		    SET status = 'queued',
		        attempts = 0,
		        last_error = '',
		        next_retry_at = NOW(),
		        started_at = NULL,
		        updated_at = NOW()
		  WHERE id = $1
		    AND user_id = $2
		    AND status IN ('failed', 'cancelled')
		RETURNING `+mailSendQueueSelectCols,
		id, userID,
	))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("仅支持重试发送失败的邮件")
	}
	return item, err
}

func (r *MailRepo) DeleteSendQueueItem(userID, id int64) error {
	res, err := r.db.Exec(
		`DELETE FROM mail_send_queue WHERE id = $1 AND user_id = $2 AND status <> 'sending'`,
		id, userID,
	)
	if err != nil {
		return err
	}
	if affected, _ := res.RowsAffected(); affected > 0 {
		return nil
	}
	var status string
	err = r.db.QueryRow(
		`SELECT status FROM mail_send_queue WHERE id = $1 AND user_id = $2`,
		id, userID,
	).Scan(&status)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("发件队列记录不存在")
	}
	if err != nil {
		return err
	}
	if status == "sending" {
		return fmt.Errorf("该邮件正在发送中，请稍候片刻")
	}
	return fmt.Errorf("发件队列记录不存在")
}

func (r *MailRepo) RecoverStaleSendQueueItems(staleBefore time.Time) (int64, error) {
	res, err := r.db.Exec(
		`UPDATE mail_send_queue
		    SET status = CASE WHEN attempts < max_attempts THEN 'queued' ELSE 'failed' END,
		        last_error = CASE WHEN attempts < max_attempts THEN last_error ELSE '后台发送超时，请手动重试' END,
		        next_retry_at = NOW(),
		        updated_at = NOW()
		  WHERE status = 'sending'
		    AND updated_at < $1`,
		staleBefore,
	)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func (r *MailRepo) ListDueSendQueueIDs(limit int) ([]int64, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	// Pick at most one due item per idle mailbox account so workers never
	// pile up behind a single slow account.
	rows, err := r.db.Query(
		`SELECT id FROM (
		    SELECT DISTINCT ON (q.account_id) q.id, q.next_retry_at
		      FROM mail_send_queue q
		     WHERE q.status = 'queued'
		       AND q.next_retry_at <= NOW()
		       AND NOT EXISTS (
		           SELECT 1 FROM mail_send_queue busy
		            WHERE busy.account_id = q.account_id
		              AND busy.status = 'sending'
		       )
		     ORDER BY q.account_id, q.next_retry_at ASC, q.id ASC
		 ) due
		 ORDER BY next_retry_at ASC, id ASC
		 LIMIT $1`,
		limit,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := make([]int64, 0)
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// CleanupOldSendQueueItems trims completed/cancelled outbox rows (>14 days) and
// permanently failed attachment payloads (>14 days) / rows (>30 days) so BYTEA
// blobs never accumulate indefinitely in PostgreSQL.
func (r *MailRepo) CleanupOldSendQueueItems() {
	_, _ = r.db.Exec(
		`DELETE FROM mail_send_queue
		  WHERE (status IN ('sent', 'cancelled') AND updated_at < NOW() - INTERVAL '14 days')
		     OR (status = 'failed' AND updated_at < NOW() - INTERVAL '30 days')`,
	)
	_, _ = r.db.Exec(
		`DELETE FROM mail_send_queue_attachments a
		  USING mail_send_queue q
		  WHERE a.queue_id = q.id
		    AND q.status = 'failed'
		    AND q.updated_at < NOW() - INTERVAL '14 days'`,
	)
}
