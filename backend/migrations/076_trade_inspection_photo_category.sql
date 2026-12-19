DO $$
DECLARE
    col_added BOOLEAN := FALSE;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = 'trade_inspection_photos'
           AND column_name = 'photo_category'
    ) THEN
        ALTER TABLE trade_inspection_photos
            ADD COLUMN photo_category VARCHAR(32) NOT NULL DEFAULT 'product';
        col_added := TRUE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_trade_inspection_photos_category'
    ) THEN
        ALTER TABLE trade_inspection_photos
            ADD CONSTRAINT chk_trade_inspection_photos_category
            CHECK (photo_category IN ('product', 'packing'));
    END IF;

    -- Only run the heuristic note backfill on the initial schema upgrade so
    -- operators' manual photo recategorizations are never overwritten on replay.
    IF col_added THEN
        UPDATE trade_inspection_photos
           SET photo_category = 'packing'
         WHERE photo_category = 'product'
           AND (
               note ILIKE '%封箱%' OR note ILIKE '%外箱%' OR note ILIKE '%装箱%'
               OR note ILIKE '%箱贴%' OR note ILIKE '%标签%' OR note ILIKE '%称重%'
               OR note ILIKE '%磅单%' OR note ILIKE '%打托%' OR note ILIKE '%打包%'
               OR note ILIKE '%面单%' OR note ILIKE '%贴单%'
           );
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_trade_inspection_photos_order_cat
    ON trade_inspection_photos(order_id, photo_category);
