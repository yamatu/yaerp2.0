-- YaERP 2.0 - Saved visual SKU label & packing slip canvas templates

CREATE TABLE IF NOT EXISTS trade_label_templates (
    id          BIGSERIAL PRIMARY KEY,
    name        VARCHAR(120) NOT NULL,
    category    VARCHAR(32)  NOT NULL DEFAULT 'sku',
    width_mm    DOUBLE PRECISION NOT NULL DEFAULT 100,
    height_mm   DOUBLE PRECISION NOT NULL DEFAULT 60,
    scene_json  JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_shared   BOOLEAN NOT NULL DEFAULT TRUE,
    created_by  BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_trade_label_templates_updated ON trade_label_templates(updated_at DESC);
