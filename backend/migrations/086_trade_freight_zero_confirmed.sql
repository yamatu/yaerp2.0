-- Track whether an order's actual freight (domestic courier or international forwarder)
-- was explicitly entered/confirmed by staff, distinguishing "unset (0)" from
-- "explicitly confirmed 0 / waived / freight-free" so 0-freight orders can complete
-- without perpetual missing-freight blockers or warnings.
ALTER TABLE trade_order_shipments
  ADD COLUMN IF NOT EXISTS actual_freight_confirmed BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE trade_order_shipments
   SET actual_freight_confirmed = TRUE
 WHERE actual_freight_confirmed = FALSE
   AND (
     actual_freight_amount > 0
     OR actual_freight_notes LIKE '%到付%'
     OR actual_freight_notes LIKE '%自提%'
     OR actual_freight_notes LIKE '%免运%'
     OR actual_freight_notes LIKE '%无运费%'
     OR actual_freight_notes LIKE '%无我方运费%'
     OR actual_freight_notes LIKE '%客户自有货代%'
   );
