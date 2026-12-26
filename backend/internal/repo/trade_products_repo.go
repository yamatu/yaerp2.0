package repo

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/lib/pq"

	"yaerp/internal/model"
)

func (r *TradeRepo) AddItemImage(orderID, itemID, attachmentID, userID int64) error {
	return r.AddItemImageAndSyncInspection(orderID, itemID, attachmentID, userID, nil, "")
}

// AddItemImageAndSyncInspection inserts an item product image and atomically
// mirrors it into trade_inspection_photos (photo_category='product') so both
// product detail thumbnails and the order's product-photo gallery stay in sync.
func (r *TradeRepo) AddItemImageAndSyncInspection(orderID, itemID, attachmentID, userID int64, galleryDirID *int64, note string) error {
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.Exec(
		`INSERT INTO trade_item_images(order_id,order_item_id,attachment_id,uploaded_by,created_at)
		 SELECT item.order_id,item.id,$3,$4,NOW() FROM trade_order_items item
		 WHERE item.order_id=$1 AND item.id=$2
		 ON CONFLICT(order_item_id,attachment_id) DO NOTHING`,
		orderID, itemID, attachmentID, userID,
	); err != nil {
		return err
	}
	if _, err := tx.Exec(
		`INSERT INTO trade_inspection_photos(order_id,order_item_id,attachment_id,gallery_directory_id,note,photo_category,uploaded_by,created_at)
		 SELECT item.order_id,item.id,$3,$5,$6,'product',$4,NOW() FROM trade_order_items item
		 WHERE item.order_id=$1 AND item.id=$2
		 ON CONFLICT(order_id,attachment_id) DO NOTHING`,
		orderID, itemID, attachmentID, userID, galleryDirID, strings.TrimSpace(note),
	); err != nil {
		return err
	}
	return tx.Commit()
}

// DeleteItemImage removes the item product image and also removes the mirrored
// non-packing trade_inspection_photos row when no other item on the order still
// references the same attachment.
func (r *TradeRepo) DeleteItemImage(orderID, itemID, imageID int64) (bool, error) {
	tx, err := r.db.Begin()
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback() }()

	var attachmentID int64
	err = tx.QueryRow(
		`DELETE FROM trade_item_images WHERE id=$1 AND order_id=$2 AND order_item_id=$3 RETURNING attachment_id`,
		imageID, orderID, itemID,
	).Scan(&attachmentID)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}

	var survivingItemID int64
	err = tx.QueryRow(
		`SELECT order_item_id FROM trade_item_images WHERE order_id=$1 AND attachment_id=$2 ORDER BY id ASC LIMIT 1`,
		orderID, attachmentID,
	).Scan(&survivingItemID)
	if errors.Is(err, sql.ErrNoRows) {
		if _, err := tx.Exec(
			`DELETE FROM trade_inspection_photos
			 WHERE order_id=$1 AND attachment_id=$2 AND COALESCE(photo_category, 'product') <> 'packing'`,
			orderID, attachmentID,
		); err != nil {
			return false, err
		}
	} else if err != nil {
		return false, err
	} else {
		if _, err := tx.Exec(
			`UPDATE trade_inspection_photos
			 SET order_item_id=$3
			 WHERE order_id=$1 AND attachment_id=$2 AND order_item_id=$4 AND COALESCE(photo_category, 'product') <> 'packing'`,
			orderID, attachmentID, survivingItemID, itemID,
		); err != nil {
			return false, err
		}
	}

	if err := tx.Commit(); err != nil {
		return false, err
	}
	return true, nil
}

// ListItemImages returns the customer's inquiry images plus item-linked
// inspection (arrival) photos, deduplicated by (order_item_id, attachment_id).
// preferInspection puts the real goods photos first.
func (r *TradeRepo) ListItemImages(itemIDs []int64, preferInspection bool) ([]model.TradeItemImage, error) {
	if len(itemIDs) == 0 {
		return nil, nil
	}
	rows, err := r.db.Query(
		`SELECT id,order_id,order_item_id,attachment_id,content_hash,filename,source FROM (
		   SELECT id,order_id,order_item_id,attachment_id,content_hash,filename,source,rank,created_at,
		          ROW_NUMBER() OVER (PARTITION BY order_item_id, attachment_id ORDER BY rank, created_at, id) AS rn
		   FROM (
		     SELECT i.id,i.order_id,i.order_item_id,i.attachment_id,COALESCE(a.content_hash,'') AS content_hash,a.filename,'inquiry' AS source,
		            CASE WHEN $2 THEN 1 ELSE 0 END AS rank,i.created_at
		     FROM trade_item_images i JOIN attachments a ON a.id=i.attachment_id
		     WHERE i.order_item_id = ANY($1)
		       AND NOT EXISTS (
		         SELECT 1 FROM trade_inspection_photos p2
		         WHERE p2.order_id = i.order_id
		           AND p2.attachment_id = i.attachment_id
		           AND COALESCE(p2.photo_category, 'product') = 'packing'
		       )
		     UNION ALL
		     SELECT p.id,p.order_id,p.order_item_id,p.attachment_id,COALESCE(a.content_hash,'') AS content_hash,a.filename,'inspection' AS source,
		            CASE WHEN $2 THEN 0 ELSE 1 END AS rank,p.created_at
		     FROM trade_inspection_photos p JOIN attachments a ON a.id=p.attachment_id
		     WHERE p.order_item_id = ANY($1)
		       AND COALESCE(p.photo_category, 'product') <> 'packing'
		   ) raw_images
		 ) images WHERE rn = 1 ORDER BY rank,created_at,id`,
		pq.Array(itemIDs), preferInspection,
	)
	if err != nil {
		return nil, fmt.Errorf("list trade item images: %w", err)
	}
	defer rows.Close()
	result := make([]model.TradeItemImage, 0)
	for rows.Next() {
		var image model.TradeItemImage
		if err := rows.Scan(&image.ID, &image.OrderID, &image.OrderItemID, &image.AttachmentID, &image.ContentHash, &image.Filename, &image.Source); err != nil {
			return nil, err
		}
		result = append(result, image)
	}
	return result, rows.Err()
}

// ListItemImagesByOrder loads all inquiry and product-inspection images for
// one order directly by order_id (indexed on both tables), deduplicated by
// (order_item_id, attachment_id), allowing GetOrder to fetch item images in
// parallel with ListOrderItems without waiting for item IDs.
func (r *TradeRepo) ListItemImagesByOrder(orderID int64, preferInspection bool) ([]model.TradeItemImage, error) {
	if orderID <= 0 {
		return nil, nil
	}
	rows, err := r.db.Query(
		`SELECT id,order_id,order_item_id,attachment_id,content_hash,filename,source FROM (
		   SELECT id,order_id,order_item_id,attachment_id,content_hash,filename,source,rank,created_at,
		          ROW_NUMBER() OVER (PARTITION BY order_item_id, attachment_id ORDER BY rank, created_at, id) AS rn
		   FROM (
		     SELECT i.id,i.order_id,i.order_item_id,i.attachment_id,COALESCE(a.content_hash,'') AS content_hash,a.filename,'inquiry' AS source,
		            CASE WHEN $2 THEN 1 ELSE 0 END AS rank,i.created_at
		     FROM trade_item_images i JOIN attachments a ON a.id=i.attachment_id
		     WHERE i.order_id = $1
		       AND NOT EXISTS (
		         SELECT 1 FROM trade_inspection_photos p2
		         WHERE p2.order_id = i.order_id
		           AND p2.attachment_id = i.attachment_id
		           AND COALESCE(p2.photo_category, 'product') = 'packing'
		       )
		     UNION ALL
		     SELECT p.id,p.order_id,p.order_item_id,p.attachment_id,COALESCE(a.content_hash,'') AS content_hash,a.filename,'inspection' AS source,
		            CASE WHEN $2 THEN 0 ELSE 1 END AS rank,p.created_at
		     FROM trade_inspection_photos p JOIN attachments a ON a.id=p.attachment_id
		     WHERE p.order_id = $1
		       AND p.order_item_id IS NOT NULL
		       AND COALESCE(p.photo_category, 'product') <> 'packing'
		   ) raw_images
		 ) images WHERE rn = 1 ORDER BY rank,created_at,id`,
		orderID, preferInspection,
	)
	if err != nil {
		return nil, fmt.Errorf("list trade item images by order: %w", err)
	}
	defer rows.Close()
	result := make([]model.TradeItemImage, 0)
	for rows.Next() {
		var image model.TradeItemImage
		if err := rows.Scan(&image.ID, &image.OrderID, &image.OrderItemID, &image.AttachmentID, &image.ContentHash, &image.Filename, &image.Source); err != nil {
			return nil, err
		}
		result = append(result, image)
	}
	return result, rows.Err()
}

func (r *TradeRepo) ListOrderItemsByIDs(itemIDs []int64) ([]model.TradeOrderItem, error) {
	if len(itemIDs) == 0 {
		return nil, nil
	}
	rows, err := r.db.Query(tradeOrderItemSelect+` WHERE id = ANY($1)`, pq.Array(itemIDs))
	if err != nil {
		return nil, fmt.Errorf("list trade order items by id: %w", err)
	}
	defer rows.Close()
	items := make([]model.TradeOrderItem, 0)
	for rows.Next() {
		item, err := scanTradeOrderItem(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, *item)
	}
	return items, rows.Err()
}

// ListQuoteHistory flattens every non-draft customer quote round into one row
// per quoted product. Text search is applied by the caller.
func (r *TradeRepo) ListQuoteHistory(filter model.TradeQuoteHistoryFilter) ([]model.TradeQuoteHistoryRecord, error) {
	limit := filter.Limit
	if limit <= 0 || limit > 3000 {
		limit = 3000
	}
	rows, err := r.db.Query(
		`SELECT q.id,q.round_no,q.status,q.currency,q.exchange_rate_cny,q.profit_margin_percent,
		        COALESCE(q.sent_at,q.created_at),q.item_prices,
		        o.id,o.order_no,o.title,o.stage,o.customer_id,COALESCE(c.name,''),o.owner_id,COALESCE(u.username,'')
		 FROM trade_customer_quote_rounds q
		 JOIN trade_orders o ON o.id=q.order_id AND o.deleted_at IS NULL
		 LEFT JOIN trade_customers c ON c.id=o.customer_id
		 LEFT JOIN users u ON u.id=o.owner_id
		 WHERE q.status <> 'draft' AND ($1::bigint = 0 OR o.customer_id=$1)
		 ORDER BY COALESCE(q.sent_at,q.created_at) DESC,q.id DESC
		 LIMIT $2`,
		filter.CustomerID, limit,
	)
	if err != nil {
		return nil, fmt.Errorf("list trade quote history: %w", err)
	}
	defer rows.Close()
	result := make([]model.TradeQuoteHistoryRecord, 0)
	for rows.Next() {
		var (
			quoteID, orderID, customerID, ownerID int64
			roundNo                               int
			status, currency                      string
			rate, margin                          float64
			quotedAt                              time.Time
			itemsRaw                              []byte
			orderNo, title, stage                 string
			customerName, ownerName               string
		)
		if err := rows.Scan(&quoteID, &roundNo, &status, &currency, &rate, &margin, &quotedAt, &itemsRaw,
			&orderID, &orderNo, &title, &stage, &customerID, &customerName, &ownerID, &ownerName); err != nil {
			return nil, err
		}
		var items []model.TradeCustomerQuoteItem
		if len(itemsRaw) > 0 {
			if err := json.Unmarshal(itemsRaw, &items); err != nil {
				return nil, fmt.Errorf("decode quote %d items: %w", quoteID, err)
			}
		}
		for _, item := range items {
			result = append(result, model.TradeQuoteHistoryRecord{
				QuoteID: quoteID, RoundNo: roundNo, Status: status,
				OrderID: orderID, OrderNo: orderNo, OrderTitle: title, OrderStage: stage,
				CustomerID: customerID, CustomerName: customerName, OwnerID: ownerID, OwnerName: ownerName,
				OrderItemID: item.OrderItemID, SKU: item.SKU, ProductName: item.ProductName,
				Quantity: item.Quantity, Unit: item.Unit, Currency: currency,
				UnitPrice: item.UnitPrice, Amount: item.Amount, QuotedAt: quotedAt,
				ExchangeRateCNY: rate, ProfitMarginPercent: firstPositiveTrade(item.MarginPercent, margin),
				FreightAmount: item.FreightAmount, WeightKG: item.WeightKG, Declined: item.Declined,
			})
		}
	}
	return result, rows.Err()
}

func (r *TradeRepo) AttachmentUploader(attachmentID int64) (int64, string, error) {
	var uploader sql.NullInt64
	var mimeType string
	err := r.db.QueryRow(`SELECT uploader_id,mime_type FROM attachments WHERE id=$1`, attachmentID).Scan(&uploader, &mimeType)
	return uploader.Int64, mimeType, err
}

func firstPositiveTrade(values ...float64) float64 {
	for _, value := range values {
		if value > 0 {
			return value
		}
	}
	return 0
}

func (r *TradeRepo) InspectionPhotoUploader(orderID, photoID int64) (int64, error) {
	var uploadedBy int64
	err := r.db.QueryRow(
		`SELECT uploaded_by FROM trade_inspection_photos WHERE id=$1 AND order_id=$2`, photoID, orderID,
	).Scan(&uploadedBy)
	return uploadedBy, err
}

// DeleteInspectionPhoto removes an inspection/product/packing photo from the
// order and atomically removes any synced trade_item_images rows for the same
// (order_id, attachment_id) so no ghost thumbnails remain.
func (r *TradeRepo) DeleteInspectionPhoto(orderID, photoID int64) error {
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	var attachmentID int64
	if err := tx.QueryRow(
		`DELETE FROM trade_inspection_photos WHERE id=$1 AND order_id=$2 RETURNING attachment_id`,
		photoID, orderID,
	).Scan(&attachmentID); err != nil {
		return err
	}
	if _, err := tx.Exec(
		`DELETE FROM trade_item_images WHERE order_id=$1 AND attachment_id=$2`,
		orderID, attachmentID,
	); err != nil {
		return err
	}
	return tx.Commit()
}

// TradeImageSource tells whether an attachment is a product picture
// ("inquiry") or an inspection photo of the order, and who added it.
func (r *TradeRepo) TradeImageSource(orderID, attachmentID int64) (string, int64, error) {
	var source string
	var uploadedBy int64
	err := r.db.QueryRow(
		`SELECT source, uploaded_by FROM (
		   SELECT 'inquiry' AS source, COALESCE(uploaded_by,0) AS uploaded_by FROM trade_item_images WHERE order_id=$1 AND attachment_id=$2
		   UNION ALL
		   SELECT 'inspection', COALESCE(uploaded_by,0) FROM trade_inspection_photos WHERE order_id=$1 AND attachment_id=$2
		 ) images LIMIT 1`, orderID, attachmentID,
	).Scan(&source, &uploadedBy)
	return source, uploadedBy, err
}

func (r *TradeRepo) RebindTradeImageAttachment(orderID, oldAttachmentID, newAttachmentID int64) error {
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(
		`UPDATE trade_item_images SET attachment_id = $3 WHERE order_id = $1 AND attachment_id = $2`,
		orderID, oldAttachmentID, newAttachmentID,
	); err != nil {
		return err
	}
	if _, err := tx.Exec(
		`UPDATE trade_inspection_photos SET attachment_id = $3 WHERE order_id = $1 AND attachment_id = $2`,
		orderID, oldAttachmentID, newAttachmentID,
	); err != nil {
		return err
	}
	return tx.Commit()
}

func (r *TradeRepo) ListParcels(orderID int64) ([]model.TradeParcel, error) {
	rows, err := r.db.Query(
		`SELECT id,order_id,parcel_no,COALESCE(forwarder_hub,''),carrier,tracking_no,shipping_status,ship_date,actual_freight_currency,
		 actual_freight_amount,actual_freight_to_cny_rate,boxes,notes,updated_at
		 FROM trade_order_parcels WHERE order_id=$1 ORDER BY parcel_no,id`, orderID,
	)
	if err != nil {
		return nil, fmt.Errorf("list trade parcels: %w", err)
	}
	defer rows.Close()
	parcels := make([]model.TradeParcel, 0)
	for rows.Next() {
		var parcel model.TradeParcel
		var shipDate sql.NullTime
		var boxesRaw []byte
		if err := rows.Scan(&parcel.ID, &parcel.OrderID, &parcel.ParcelNo, &parcel.ForwarderHub, &parcel.Carrier, &parcel.TrackingNo,
			&parcel.ShippingStatus, &shipDate, &parcel.ActualFreightCurrency, &parcel.ActualFreightAmount,
			&parcel.ActualFreightToCNYRate, &boxesRaw, &parcel.Notes, &parcel.UpdatedAt); err != nil {
			return nil, err
		}
		if shipDate.Valid {
			parcel.ShipDate = &shipDate.Time
		}
		parcel.Boxes = []model.TradeParcelBox{}
		if err := json.Unmarshal(boxesRaw, &parcel.Boxes); err != nil {
			return nil, err
		}
		parcels = append(parcels, parcel)
	}
	return parcels, rows.Err()
}

// ListParcelOrderIDs returns the orders that ship as at least one parcel.
func (r *TradeRepo) ListParcelOrderIDs() (map[int64]bool, error) {
	rows, err := r.db.Query(`SELECT DISTINCT order_id FROM trade_order_parcels`)
	if err != nil {
		return nil, fmt.Errorf("list parcel order ids: %w", err)
	}
	defer rows.Close()
	ids := make(map[int64]bool)
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids[id] = true
	}
	return ids, rows.Err()
}

// ListParcelOrderIDsByOrderIDs filters parcel presence strictly to the relevant order IDs.
func (r *TradeRepo) ListParcelOrderIDsByOrderIDs(orderIDs []int64) (map[int64]bool, error) {
	ids := make(map[int64]bool, len(orderIDs))
	if len(orderIDs) == 0 {
		return ids, nil
	}
	rows, err := r.db.Query(`SELECT DISTINCT order_id FROM trade_order_parcels WHERE order_id = ANY($1)`, pq.Array(orderIDs))
	if err != nil {
		return nil, fmt.Errorf("list parcel order ids by order ids: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids[id] = true
	}
	return ids, rows.Err()
}

// ReplaceParcels stores the parcels of an order and the order-level shipment
// summary in one transaction.
func (r *TradeRepo) ReplaceParcels(orderID int64, parcels []model.TradeParcel, summary *model.TradeShipment) error {
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`DELETE FROM trade_order_parcels WHERE order_id=$1`, orderID); err != nil {
		return err
	}
	for _, parcel := range parcels {
		boxes, err := json.Marshal(parcel.Boxes)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(
			`INSERT INTO trade_order_parcels(order_id,parcel_no,forwarder_hub,carrier,tracking_no,shipping_status,ship_date,
			 actual_freight_currency,actual_freight_amount,actual_freight_to_cny_rate,boxes,notes,created_at,updated_at)
			 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NOW(),NOW())`,
			orderID, parcel.ParcelNo, parcel.ForwarderHub, parcel.Carrier, parcel.TrackingNo, parcel.ShippingStatus, parcel.ShipDate,
			parcel.ActualFreightCurrency, parcel.ActualFreightAmount, parcel.ActualFreightToCNYRate, boxes, parcel.Notes,
		); err != nil {
			return fmt.Errorf("save parcel %d: %w", parcel.ParcelNo, err)
		}
	}
	freightCurrency := strings.TrimSpace(summary.ActualFreightCurrency)
	if freightCurrency == "" {
		freightCurrency = "CNY"
	}
	freightRate := summary.ActualFreightToCNYRate
	if strings.EqualFold(freightCurrency, "CNY") && freightRate <= 0 {
		freightRate = 1
	}
	freightConfirmed := summary.ActualFreightConfirmed || summary.ActualFreightAmount > 0
	if _, err := tx.Exec(
		`INSERT INTO trade_order_shipments(order_id,booking_no,carrier,etd,shipping_status,
		 actual_freight_currency,actual_freight_amount,actual_freight_to_cny_rate,actual_freight_notes,actual_freight_confirmed,updated_at)
		 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW())
		 ON CONFLICT(order_id) DO UPDATE SET
		 booking_no=EXCLUDED.booking_no,
		 carrier=EXCLUDED.carrier,
		 etd=COALESCE(EXCLUDED.etd, trade_order_shipments.etd),
		 shipping_status=EXCLUDED.shipping_status,
		 actual_freight_currency=CASE WHEN EXCLUDED.actual_freight_amount > 0 OR EXCLUDED.actual_freight_confirmed THEN EXCLUDED.actual_freight_currency ELSE trade_order_shipments.actual_freight_currency END,
		 actual_freight_amount=CASE WHEN EXCLUDED.actual_freight_amount > 0 OR EXCLUDED.actual_freight_confirmed THEN EXCLUDED.actual_freight_amount ELSE trade_order_shipments.actual_freight_amount END,
		 actual_freight_to_cny_rate=CASE WHEN EXCLUDED.actual_freight_amount > 0 OR EXCLUDED.actual_freight_confirmed THEN EXCLUDED.actual_freight_to_cny_rate ELSE trade_order_shipments.actual_freight_to_cny_rate END,
		 actual_freight_notes=COALESCE(NULLIF(TRIM(EXCLUDED.actual_freight_notes), ''), trade_order_shipments.actual_freight_notes),
		 actual_freight_confirmed=CASE WHEN EXCLUDED.actual_freight_amount > 0 OR EXCLUDED.actual_freight_confirmed THEN TRUE ELSE trade_order_shipments.actual_freight_confirmed END,
		 updated_at=NOW()`,
		orderID, summary.BookingNo, summary.Carrier, summary.ETD, summary.ShippingStatus,
		freightCurrency, summary.ActualFreightAmount, freightRate, summary.ActualFreightNotes, freightConfirmed,
	); err != nil {
		return fmt.Errorf("save shipment summary: %w", err)
	}
	_, err = tx.Exec(`UPDATE trade_orders SET updated_at=NOW() WHERE id=$1`, orderID)
	if err != nil {
		return err
	}
	return tx.Commit()
}
