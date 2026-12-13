-- High-concurrency composite & functional indexes for 200+ concurrent ERP users.

CREATE INDEX IF NOT EXISTS idx_trade_orders_stage_settlement
    ON trade_orders (stage, settlement_month)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_trade_orders_owner_updated
    ON trade_orders (owner_id, updated_at DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_trade_order_parcels_tracking_upper
    ON trade_order_parcels (UPPER(TRIM(tracking_no)))
    WHERE TRIM(tracking_no) <> '';

CREATE INDEX IF NOT EXISTS idx_trade_order_shipments_booking_upper
    ON trade_order_shipments (UPPER(TRIM(booking_no)))
    WHERE TRIM(booking_no) <> '';

CREATE INDEX IF NOT EXISTS idx_workbooks_updated_desc
    ON workbooks (updated_at DESC, id DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_workbooks_owner_updated
    ON workbooks (owner_id, updated_at DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_user_notifications_user_unread
    ON user_notifications (user_id, id DESC)
    WHERE read_at IS NULL;
