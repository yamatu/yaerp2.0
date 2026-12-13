CREATE TABLE IF NOT EXISTS attachment_ocr_indexes (
    attachment_id BIGINT PRIMARY KEY REFERENCES attachments(id) ON DELETE CASCADE,
    status VARCHAR(24) NOT NULL DEFAULT 'pending',
    ocr_text TEXT NOT NULL DEFAULT '',
    sku_tokens TEXT[] NOT NULL DEFAULT '{}',
    sku_compact TEXT NOT NULL DEFAULT '',
    brand VARCHAR(160) NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    model_used VARCHAR(160) NOT NULL DEFAULT '',
    error_message TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_attachment_ocr_status
    ON attachment_ocr_indexes(status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_attachment_ocr_sku_tokens
    ON attachment_ocr_indexes USING GIN(sku_tokens);
