ALTER TABLE trade_inspection_photos
    ADD COLUMN IF NOT EXISTS photo_category VARCHAR(32) NOT NULL DEFAULT 'product';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_trade_inspection_photos_category'
    ) THEN
        ALTER TABLE trade_inspection_photos
            ADD CONSTRAINT chk_trade_inspection_photos_category
            CHECK (photo_category IN ('product', 'packing'));
    END IF;
END $$;

UPDATE trade_inspection_photos
   SET photo_category = 'packing'
 WHERE photo_category = 'product'
   AND (
       note ILIKE '%封箱%' OR note ILIKE '%外箱%' OR note ILIKE '%装箱%'
       OR note ILIKE '%箱贴%' OR note ILIKE '%标签%' OR note ILIKE '%称重%'
       OR note ILIKE '%磅单%' OR note ILIKE '%打托%' OR note ILIKE '%打包%'
       OR note ILIKE '%面单%' OR note ILIKE '%贴单%'
   );

CREATE INDEX IF NOT EXISTS idx_trade_inspection_photos_order_cat
    ON trade_inspection_photos(order_id, photo_category);
