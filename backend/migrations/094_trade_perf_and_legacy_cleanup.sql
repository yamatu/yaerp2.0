-- 094_trade_perf_and_legacy_cleanup.sql
--
-- 1. Targeted partial/composite indexes for Trade Order detail (GetOrder) and
--    list (ListOrdersScoped) hot paths verified against production EXPLAIN ANALYZE:
--    - active payment proofs per order
--    - inspection photos ordered by (created_at DESC, id DESC)
--    - active customer order count aggregate (Index-Only Scan on customer_id, stage)
--    - active orders filtered by settlement_month ordered by (updated_at DESC, id DESC)
--    - parcels per order ordered by (parcel_no, id)
--
-- 2. Strict, conservative, 100%-idempotent cleanup guard:
--    Moves any unambiguous unpurchased order erroneously placed in 'receiving'
--    back to 'purchase' ONLY when ALL of the following hold:
--      * stage = 'receiving' AND deleted_at IS NULL
--      * ZERO items have purchase_price > 0
--      * ZERO items have received_quantity > 0, accepted_quantity > 0, or packed_quantity > 0
--      * ZERO items have purchase_status IN ('已采购', '已下单', '生产中', '已完成')
--        or numeric purchased_qty > 0
--      * ZERO inspection photos, ZERO packing groups, ZERO parcels
--    Orders where an operator manually entered a purchase price or confirmed
--    procurement (including confirmed WeChat/Xianyu purchases) are NOT touched.

-- ============================================================================
-- 1. Trade Performance Indexes
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_trade_customer_payment_proofs_order_active
    ON trade_customer_payment_proofs (order_id, created_at DESC, id DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_trade_inspection_photos_order_created_id
    ON trade_inspection_photos (order_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_trade_orders_customer_active
    ON trade_orders (customer_id, stage)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_trade_orders_settlement_stage_updated
    ON trade_orders (settlement_month, updated_at DESC, id DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_trade_order_parcels_order_parcel
    ON trade_order_parcels (order_id, parcel_no, id);

-- ============================================================================
-- 2. Conservative Unpurchased Receiving -> Purchase Guard (Idempotent)
-- ============================================================================

WITH candidate_orders AS (
    SELECT o.id, o.order_no, o.title
    FROM trade_orders o
    WHERE o.deleted_at IS NULL
      AND o.stage = 'receiving'
      AND EXISTS (
          SELECT 1 FROM trade_order_items it WHERE it.order_id = o.id
      )
      AND NOT EXISTS (
          SELECT 1
          FROM trade_order_items it
          WHERE it.order_id = o.id
            AND (
                it.purchase_price > 0
                OR it.received_quantity > 0
                OR it.accepted_quantity > 0
                OR it.packed_quantity > 0
                OR COALESCE(it.workflow_data->>'purchase_status', '') IN ('已采购', '已下单', '生产中', '已完成')
                OR (
                    COALESCE(it.workflow_data->>'purchased_qty', '') ~ '^[0-9]+(\.[0-9]+)?$'
                    AND (it.workflow_data->>'purchased_qty')::numeric > 0
                )
            )
      )
      AND NOT EXISTS (SELECT 1 FROM trade_inspection_photos p WHERE p.order_id = o.id)
      AND NOT EXISTS (SELECT 1 FROM trade_packing_groups g WHERE g.order_id = o.id)
      AND NOT EXISTS (SELECT 1 FROM trade_order_parcels pc WHERE pc.order_id = o.id)
),
updated_orders AS (
    UPDATE trade_orders o
    SET stage = 'purchase',
        stage_updated_at = NOW(),
        updated_at = NOW()
    FROM candidate_orders c
    WHERE o.id = c.id
    RETURNING o.id, c.order_no, c.title
)
INSERT INTO trade_order_stage_events (order_id, from_stage, to_stage, actor_id, note, snapshot)
SELECT u.id,
       'receiving',
       'purchase',
       NULL,
       '系统清理：未录入采购价且未到货订单退回采购中',
       jsonb_build_object('order_no', u.order_no, 'title', u.title, 'migration', '094_trade_perf_and_legacy_cleanup')
FROM updated_orders u;
