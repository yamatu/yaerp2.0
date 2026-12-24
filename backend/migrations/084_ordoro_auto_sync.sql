-- YaERP 2.0 - Ordoro automatic scheduled sync configuration, runtime status,
-- and bounded run history.

ALTER TABLE trade_ordoro_accounts
    ADD COLUMN IF NOT EXISTS auto_sync_enabled     BOOLEAN          NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS sync_interval_minutes INTEGER          NOT NULL DEFAULT 15,
    ADD COLUMN IF NOT EXISTS auto_import_orders    BOOLEAN          NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS auto_sync_tracking    BOOLEAN          NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS lookback_days         INTEGER          NOT NULL DEFAULT 14,
    ADD COLUMN IF NOT EXISTS notify_on_sync        BOOLEAN          NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS customer_mode         VARCHAR(24)      NOT NULL DEFAULT 'channel',
    ADD COLUMN IF NOT EXISTS fee_included          BOOLEAN          NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS fee_percent           DOUBLE PRECISION NOT NULL DEFAULT 5.0,
    ADD COLUMN IF NOT EXISTS last_sync_at          TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS last_sync_status      VARCHAR(24)      NOT NULL DEFAULT 'idle',
    ADD COLUMN IF NOT EXISTS last_sync_error       TEXT             NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS last_sync_summary     JSONB            NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS next_sync_at          TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS consecutive_failures  INTEGER          NOT NULL DEFAULT 0;

ALTER TABLE trade_ordoro_accounts DROP CONSTRAINT IF EXISTS trade_ordoro_accounts_sync_interval_check;
ALTER TABLE trade_ordoro_accounts
    ADD CONSTRAINT trade_ordoro_accounts_sync_interval_check
    CHECK (sync_interval_minutes >= 5 AND sync_interval_minutes <= 1440);

ALTER TABLE trade_ordoro_accounts DROP CONSTRAINT IF EXISTS trade_ordoro_accounts_lookback_days_check;
ALTER TABLE trade_ordoro_accounts
    ADD CONSTRAINT trade_ordoro_accounts_lookback_days_check
    CHECK (lookback_days >= 1 AND lookback_days <= 365);

ALTER TABLE trade_ordoro_accounts DROP CONSTRAINT IF EXISTS trade_ordoro_accounts_customer_mode_check;
ALTER TABLE trade_ordoro_accounts
    ADD CONSTRAINT trade_ordoro_accounts_customer_mode_check
    CHECK (customer_mode IN ('channel', 'ship_to'));

ALTER TABLE trade_ordoro_accounts DROP CONSTRAINT IF EXISTS trade_ordoro_accounts_last_sync_status_check;
ALTER TABLE trade_ordoro_accounts
    ADD CONSTRAINT trade_ordoro_accounts_last_sync_status_check
    CHECK (last_sync_status IN ('idle', 'running', 'success', 'partial', 'error'));

CREATE INDEX IF NOT EXISTS idx_trade_ordoro_accounts_auto_sync_due
    ON trade_ordoro_accounts (next_sync_at)
    WHERE enabled = TRUE AND auto_sync_enabled = TRUE;

CREATE TABLE IF NOT EXISTS trade_ordoro_sync_runs (
    id                    BIGSERIAL   PRIMARY KEY,
    account_user_id       BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    triggered_by          BIGINT      REFERENCES users(id) ON DELETE SET NULL,
    trigger_type          VARCHAR(24) NOT NULL DEFAULT 'scheduled',
    status                VARCHAR(24) NOT NULL DEFAULT 'running',
    started_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at           TIMESTAMPTZ,
    duration_ms           BIGINT      NOT NULL DEFAULT 0,
    fetched_count         INTEGER     NOT NULL DEFAULT 0,
    imported_count        INTEGER     NOT NULL DEFAULT 0,
    updated_count         INTEGER     NOT NULL DEFAULT 0,
    tracking_synced_count INTEGER     NOT NULL DEFAULT 0,
    skipped_count         INTEGER     NOT NULL DEFAULT 0,
    error_count           INTEGER     NOT NULL DEFAULT 0,
    error_message         TEXT        NOT NULL DEFAULT '',
    details               JSONB       NOT NULL DEFAULT '{}'::jsonb,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT trade_ordoro_sync_runs_trigger_type_check
        CHECK (trigger_type IN ('scheduled', 'manual')),
    CONSTRAINT trade_ordoro_sync_runs_status_check
        CHECK (status IN ('running', 'success', 'partial', 'error'))
);

CREATE INDEX IF NOT EXISTS idx_trade_ordoro_sync_runs_account_started
    ON trade_ordoro_sync_runs (account_user_id, started_at DESC, id DESC);
