ALTER TABLE trade_orders
    ADD COLUMN IF NOT EXISTS sku_label_scene JSONB;
