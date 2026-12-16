-- Support domestic-direct delivery orders ("domestic") that skip international
-- shipping (DHL/FedEx/UPS parcels & overseas logistics) while keeping full
-- international export workflow ("international") as the default.

ALTER TABLE trade_orders
    ADD COLUMN IF NOT EXISTS delivery_scope VARCHAR(20) NOT NULL DEFAULT 'international';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'chk_trade_orders_delivery_scope'
    ) THEN
        ALTER TABLE trade_orders
            ADD CONSTRAINT chk_trade_orders_delivery_scope
            CHECK (delivery_scope IN ('international', 'domestic'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_trade_orders_delivery_scope
    ON trade_orders (delivery_scope);
