-- YaERP 2.0 - 国内发往货代流程（走 DHL/FedEx/UPS 国际快递之前）
-- 新增业务单阶段 'forwarder'（位于 packing 与 shipment 之间），
-- 并在 trade_order_shipments / trade_order_parcels 上记录发往上海/宁波等货代网点、
-- 国内快递单号、发出/签收状态与日期，方便清晰掌握哪些货已发往货代、发往哪个网点。

ALTER TABLE trade_orders DROP CONSTRAINT IF EXISTS trade_orders_stage_check;
ALTER TABLE trade_orders
    ADD CONSTRAINT trade_orders_stage_check
    CHECK (stage IN (
        'inquiry',
        'supplier_quote',
        'quotation',
        'purchase',
        'receiving',
        'inspection',
        'packing',
        'forwarder',
        'shipment',
        'completed',
        'cancelled'
    ));

ALTER TABLE trade_order_shipments
    ADD COLUMN IF NOT EXISTS forwarder_hub          VARCHAR(64)  NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS forwarder_name         VARCHAR(160) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS forwarder_status       VARCHAR(32)  NOT NULL DEFAULT '待发货代',
    ADD COLUMN IF NOT EXISTS domestic_carrier       VARCHAR(64)  NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS domestic_tracking_no   VARCHAR(128) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS forwarder_sent_at      DATE,
    ADD COLUMN IF NOT EXISTS forwarder_received_at  DATE,
    ADD COLUMN IF NOT EXISTS forwarder_notes        TEXT         NOT NULL DEFAULT '';

ALTER TABLE trade_order_parcels
    ADD COLUMN IF NOT EXISTS forwarder_hub          VARCHAR(64)  NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_trade_order_shipments_forwarder_hub
    ON trade_order_shipments(forwarder_hub)
    WHERE TRIM(forwarder_hub) <> '';

CREATE INDEX IF NOT EXISTS idx_trade_order_shipments_domestic_tracking_upper
    ON trade_order_shipments (UPPER(TRIM(domestic_tracking_no)))
    WHERE TRIM(domestic_tracking_no) <> '';

-- 新增「货代发运员」职位（位于装箱员 70 与物流员 80 之间）
INSERT INTO trade_positions(code, name, description, stage, sort_order) VALUES
    ('forwarder', '货代发运员', '安排国内发往上海/宁波等货代并跟踪货代签收', 'forwarder', 75)
ON CONFLICT(code) DO UPDATE SET
    name = EXCLUDED.name,
    description = EXCLUDED.description,
    stage = EXCLUDED.stage,
    sort_order = EXCLUDED.sort_order,
    enabled = TRUE;

-- 首次迁移时自动继承现有「物流员」成员，避免升级后原物流人员无法处理货代环节
INSERT INTO trade_user_positions(user_id, position_id, assigned_by)
SELECT up.user_id, fp.id, up.assigned_by
FROM trade_user_positions up
JOIN trade_positions lp ON lp.id = up.position_id AND lp.code = 'logistics'
JOIN trade_positions fp ON fp.code = 'forwarder'
WHERE NOT EXISTS (
    SELECT 1 FROM trade_user_positions existing WHERE existing.position_id = fp.id
)
ON CONFLICT DO NOTHING;
