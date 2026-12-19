-- YaERP 2.0: 外贸客户报价跟进记录与报价进度聚合字段
-- 支持报价后业务员持续跟进（WhatsApp / 邮件 / 微信 / 电话）、下次跟进提醒、丢单原因与一键转成交订单。

CREATE TABLE IF NOT EXISTS trade_quote_followups (
    id              BIGSERIAL PRIMARY KEY,
    order_id        BIGINT NOT NULL REFERENCES trade_orders(id) ON DELETE CASCADE,
    quote_round_id  BIGINT REFERENCES trade_customer_quote_rounds(id) ON DELETE SET NULL,
    channel         VARCHAR(32) NOT NULL DEFAULT 'whatsapp',
    status          VARCHAR(32) NOT NULL DEFAULT 'following',
    content         TEXT NOT NULL DEFAULT '',
    next_followup_at TIMESTAMPTZ,
    created_by      BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_trade_quote_followups_order
    ON trade_quote_followups(order_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_trade_quote_followups_next
    ON trade_quote_followups(next_followup_at)
    WHERE next_followup_at IS NOT NULL;

ALTER TABLE trade_orders
    ADD COLUMN IF NOT EXISTS followup_status    VARCHAR(32) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS next_followup_at   TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS last_followup_at   TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS last_followup_note TEXT        NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS followup_count     INTEGER     NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS lost_reason        TEXT        NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_trade_orders_next_followup
    ON trade_orders(next_followup_at)
    WHERE deleted_at IS NULL AND next_followup_at IS NOT NULL;
