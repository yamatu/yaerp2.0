-- 079_mail_send_queue.sql
-- Persistent background outbox queue for instant, non-blocking single-email sending.

CREATE TABLE IF NOT EXISTS mail_send_queue (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id BIGINT NOT NULL REFERENCES mail_accounts(id) ON DELETE CASCADE,
    account_email VARCHAR(255) NOT NULL DEFAULT '',
    status VARCHAR(20) NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'cancelled')),
    subject TEXT NOT NULL DEFAULT '',
    to_summary TEXT NOT NULL DEFAULT '',
    payload_json JSONB NOT NULL,
    attachment_count INT NOT NULL DEFAULT 0,
    attempts INT NOT NULL DEFAULT 0,
    max_attempts INT NOT NULL DEFAULT 3,
    next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    message_id TEXT NOT NULL DEFAULT '',
    last_error TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at TIMESTAMPTZ,
    sent_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mail_send_queue_user_created
    ON mail_send_queue(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mail_send_queue_status_retry
    ON mail_send_queue(status, next_retry_at)
    WHERE status IN ('queued', 'sending');

CREATE TABLE IF NOT EXISTS mail_send_queue_attachments (
    id BIGSERIAL PRIMARY KEY,
    queue_id BIGINT NOT NULL REFERENCES mail_send_queue(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
    size_bytes INT NOT NULL DEFAULT 0,
    data BYTEA NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mail_send_queue_attachments_queue
    ON mail_send_queue_attachments(queue_id);
