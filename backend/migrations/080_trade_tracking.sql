-- 080_trade_tracking.sql
-- Multi-provider logistics tracking (DHL Official Unified API, 17TRACK, Kuaidi100, Kdniao) + DB cache.

CREATE TABLE IF NOT EXISTS trade_tracking_settings (
    id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    dhl_api_key_encrypted TEXT NOT NULL DEFAULT '',
    track17_api_key_encrypted TEXT NOT NULL DEFAULT '',
    kuaidi100_customer VARCHAR(128) NOT NULL DEFAULT '',
    kuaidi100_key_encrypted TEXT NOT NULL DEFAULT '',
    kdniao_ebusiness_id VARCHAR(128) NOT NULL DEFAULT '',
    kdniao_api_key_encrypted TEXT NOT NULL DEFAULT '',
    use_proxy_for_intl BOOLEAN NOT NULL DEFAULT TRUE,
    updated_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO trade_tracking_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS trade_tracking_cache (
    id BIGSERIAL PRIMARY KEY,
    carrier_code VARCHAR(40) NOT NULL DEFAULT '',
    tracking_no VARCHAR(120) NOT NULL,
    phone_tail VARCHAR(8) NOT NULL DEFAULT '',
    provider VARCHAR(40) NOT NULL DEFAULT '',
    status_code VARCHAR(32) NOT NULL DEFAULT 'unknown',
    status_label VARCHAR(80) NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT '',
    destination TEXT NOT NULL DEFAULT '',
    estimated_delivery VARCHAR(64) NOT NULL DEFAULT '',
    last_event_time VARCHAR(64) NOT NULL DEFAULT '',
    last_event_text TEXT NOT NULL DEFAULT '',
    events_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    raw_error TEXT NOT NULL DEFAULT '',
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (carrier_code, tracking_no)
);

CREATE INDEX IF NOT EXISTS idx_trade_tracking_cache_lookup
    ON trade_tracking_cache(tracking_no, carrier_code);
