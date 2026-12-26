-- 095_sync_item_and_inspection_photos.sql
--
-- Bidirectional sync backfill & helper index unifying per-SKU product images
-- (`trade_item_images`) and order product inspection photos
-- (`trade_inspection_photos` where `photo_category = 'product'`).
--
-- 100% idempotent: safe to run repeatedly without creating duplicates or
-- touching photos explicitly designated as `photo_category = 'packing'`.

-- ============================================================================
-- 1. Helper Index for Fast Order+Attachment Lookup / Bidirectional Delete
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_trade_item_images_order_attachment
    ON trade_item_images (order_id, attachment_id);

-- ============================================================================
-- 2. Backfill trade_item_images -> trade_inspection_photos (product category)
-- ============================================================================
-- Deduplicates per (order_id, attachment_id) and skips any attachment already
-- present in trade_inspection_photos (preserving existing notes and 'packing'
-- categorizations). Uses COALESCE(ti.uploaded_by, o.owner_id) because
-- trade_inspection_photos.uploaded_by is NOT NULL REFERENCES users(id).

INSERT INTO trade_inspection_photos (
    order_id,
    order_item_id,
    attachment_id,
    gallery_directory_id,
    note,
    photo_category,
    uploaded_by,
    created_at
)
SELECT DISTINCT ON (ti.order_id, ti.attachment_id)
    ti.order_id,
    ti.order_item_id,
    ti.attachment_id,
    o.inspection_gallery_directory_id,
    '',
    'product',
    COALESCE(ti.uploaded_by, o.owner_id),
    ti.created_at
FROM trade_item_images ti
JOIN trade_orders o
  ON o.id = ti.order_id
WHERE COALESCE(ti.uploaded_by, o.owner_id) IS NOT NULL
  AND NOT EXISTS (
      SELECT 1
      FROM trade_inspection_photos p
      WHERE p.order_id = ti.order_id
        AND p.attachment_id = ti.attachment_id
  )
ORDER BY ti.order_id, ti.attachment_id, ti.created_at ASC, ti.id ASC
ON CONFLICT (order_id, attachment_id) DO NOTHING;

-- ============================================================================
-- 3. Associate Unlinked Product Inspection Photos on Single-Item Orders
-- ============================================================================
-- When a product-category inspection photo has order_item_id IS NULL, bind it
-- to its matching trade_item_images item (if any) or to the sole active
-- non-cancelled item of that order so SKU labels and item thumbnails stay aligned.

WITH single_active_item AS (
    SELECT it.order_id,
           MIN(it.id) AS only_item_id
    FROM trade_order_items it
    WHERE COALESCE(it.workflow_data->>'supplier_unavailable', '') <> 'true'
      AND COALESCE(it.workflow_data->>'customer_declined', '') <> 'true'
      AND NOT (
          it.quantity > 0
          AND it.cancelled_quantity >= it.quantity
          AND it.cancel_settlement IN ('refunded', 'credit')
      )
    GROUP BY it.order_id
    HAVING COUNT(*) = 1
),
resolved_item_link AS (
    SELECT p.id AS photo_id,
           COALESCE(
               (
                   SELECT ti.order_item_id
                   FROM trade_item_images ti
                   WHERE ti.order_id = p.order_id
                     AND ti.attachment_id = p.attachment_id
                   ORDER BY ti.id ASC
                   LIMIT 1
               ),
               sai.only_item_id
           ) AS target_item_id
    FROM trade_inspection_photos p
    LEFT JOIN single_active_item sai
      ON sai.order_id = p.order_id
    WHERE p.order_item_id IS NULL
      AND COALESCE(p.photo_category, 'product') IN ('product', '')
)
UPDATE trade_inspection_photos p
SET order_item_id = r.target_item_id
FROM resolved_item_link r
WHERE p.id = r.photo_id
  AND p.order_item_id IS NULL
  AND r.target_item_id IS NOT NULL;

-- ============================================================================
-- 4. Backfill trade_inspection_photos (product) -> trade_item_images
-- ============================================================================
-- Copies every product-category inspection photo that has a resolved
-- order_item_id (explicit or sole active non-cancelled item) into
-- trade_item_images, deduplicated by (order_item_id, attachment_id).
-- Packing photos ('packing') are strictly excluded.

WITH single_active_item AS (
    SELECT it.order_id,
           MIN(it.id) AS only_item_id
    FROM trade_order_items it
    WHERE COALESCE(it.workflow_data->>'supplier_unavailable', '') <> 'true'
      AND COALESCE(it.workflow_data->>'customer_declined', '') <> 'true'
      AND NOT (
          it.quantity > 0
          AND it.cancelled_quantity >= it.quantity
          AND it.cancel_settlement IN ('refunded', 'credit')
      )
    GROUP BY it.order_id
    HAVING COUNT(*) = 1
),
source_photos AS (
    SELECT p.order_id,
           COALESCE(p.order_item_id, sai.only_item_id) AS resolved_item_id,
           p.attachment_id,
           p.uploaded_by,
           p.created_at
    FROM trade_inspection_photos p
    LEFT JOIN single_active_item sai
      ON sai.order_id = p.order_id
    WHERE COALESCE(p.photo_category, 'product') IN ('product', '')
      AND COALESCE(p.order_item_id, sai.only_item_id) IS NOT NULL
)
INSERT INTO trade_item_images (
    order_id,
    order_item_id,
    attachment_id,
    uploaded_by,
    created_at
)
SELECT sp.order_id,
       sp.resolved_item_id,
       sp.attachment_id,
       sp.uploaded_by,
       sp.created_at
FROM source_photos sp
JOIN trade_order_items it
  ON it.id = sp.resolved_item_id
 AND it.order_id = sp.order_id
WHERE NOT EXISTS (
    SELECT 1
    FROM trade_item_images ti
    WHERE ti.order_item_id = sp.resolved_item_id
      AND ti.attachment_id = sp.attachment_id
)
ON CONFLICT (order_item_id, attachment_id) DO NOTHING;
