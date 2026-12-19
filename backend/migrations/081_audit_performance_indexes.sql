-- Performance indexes for hot reverse-lookups, audit/run timelines, gallery listing,
-- and trade order SKU / channel / workbook joins (verified against live repo queries).

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Attachment reverse-lookup FKs (AuthorizeTradeAttachment, ListOrderLinksForAttachments, ON DELETE CASCADE)
CREATE INDEX IF NOT EXISTS idx_trade_inspection_photos_attachment
    ON trade_inspection_photos (attachment_id);

CREATE INDEX IF NOT EXISTS idx_trade_payment_proofs_attachment
    ON trade_customer_payment_proofs (attachment_id);

CREATE INDEX IF NOT EXISTS idx_trade_item_images_attachment
    ON trade_item_images (attachment_id);

-- Global chronological timelines for audit logs and automation runs
CREATE INDEX IF NOT EXISTS idx_operation_logs_created_desc
    ON operation_logs (created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_automation_runs_created_desc
    ON automation_runs (created_at DESC, id DESC);

-- Gallery listing / uploader filtering sorted by created_at DESC
CREATE INDEX IF NOT EXISTS idx_attachments_created_desc
    ON attachments (created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_attachments_uploader_created
    ON attachments (uploader_id, created_at DESC)
    WHERE uploader_id IS NOT NULL;

-- Trade order channel/workbook foreign-key lookups and SKU trigram search
CREATE INDEX IF NOT EXISTS idx_trade_orders_channel
    ON trade_orders (channel_id)
    WHERE channel_id IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_trade_orders_workbook
    ON trade_orders (workbook_id)
    WHERE workbook_id IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_trade_order_items_sku_trgm
    ON trade_order_items USING gin (sku gin_trgm_ops)
    WHERE sku <> '';
