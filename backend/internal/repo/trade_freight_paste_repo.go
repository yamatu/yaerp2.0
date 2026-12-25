package repo

import (
	"database/sql"
	"fmt"
	"strings"
	"time"

	"github.com/lib/pq"
)

// TradeFreightMatchItem is a compact item snapshot used when matching pasted
// freight rows or sheet rows against existing ERP orders.
type TradeFreightMatchItem struct {
	SKU         string
	ProductName string
	Quantity    float64
}

// TradeFreightMatchOrder is a lightweight read model of an existing ERP order
// used for fast in-memory matching by order_no, tracking_no, or normalized SKU.
type TradeFreightMatchOrder struct {
	ID                     int64
	OrderNo                string
	Title                  string
	OrdoroOrderNumber      string
	OwnerID                int64
	Stage                  string
	SettlementMonth        string
	DealDate               string
	Currency               string
	TotalAmount            float64
	OrdoroGrossAmount      float64
	ShippingAddress        string
	CustomerName           string
	ActualFreightCurrency  string
	ActualFreightAmount    float64
	ActualFreightToCNYRate float64
	ActualFreightNotes     string
	BookingNo              string
	Carrier                string
	ParcelTrackings        []string
	Items                  []TradeFreightMatchItem
}

// ListFreightMatchOrders loads non-deleted orders with their items and parcel
// tracking numbers in 3 flat queries so paste/import matching stays fast.
func (r *TradeRepo) ListFreightMatchOrders() ([]TradeFreightMatchOrder, error) {
	rows, err := r.db.Query(
		`SELECT o.id, o.order_no, COALESCE(o.title, ''), COALESCE(o.ordoro_order_number, ''),
		        o.owner_id, o.stage, COALESCE(o.settlement_month, ''), o.deal_date,
		        COALESCE(o.currency, 'USD'), COALESCE(o.total_amount, 0), COALESCE(o.ordoro_gross_amount, 0),
		        COALESCE(o.shipping_address, ''), COALESCE(c.name, ''),
		        COALESCE(sh.actual_freight_currency, 'CNY'), COALESCE(sh.actual_freight_amount, 0),
		        COALESCE(sh.actual_freight_to_cny_rate, 1), COALESCE(sh.actual_freight_notes, ''),
		        COALESCE(sh.booking_no, ''), COALESCE(sh.carrier, '')
		 FROM trade_orders o
		 LEFT JOIN trade_customers c ON c.id = o.customer_id
		 LEFT JOIN trade_order_shipments sh ON sh.order_id = o.id
		 WHERE o.deleted_at IS NULL
		 ORDER BY o.id DESC`,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	orders := make([]TradeFreightMatchOrder, 0, 128)
	indexByID := make(map[int64]int, 128)
	orderIDs := make([]int64, 0, 128)
	for rows.Next() {
		var item TradeFreightMatchOrder
		var dealDate sql.NullTime
		if err := rows.Scan(
			&item.ID, &item.OrderNo, &item.Title, &item.OrdoroOrderNumber,
			&item.OwnerID, &item.Stage, &item.SettlementMonth, &dealDate,
			&item.Currency, &item.TotalAmount, &item.OrdoroGrossAmount,
			&item.ShippingAddress, &item.CustomerName,
			&item.ActualFreightCurrency, &item.ActualFreightAmount,
			&item.ActualFreightToCNYRate, &item.ActualFreightNotes,
			&item.BookingNo, &item.Carrier,
		); err != nil {
			return nil, err
		}
		if dealDate.Valid {
			item.DealDate = dealDate.Time.In(time.Local).Format("2006-01-02")
		}
		indexByID[item.ID] = len(orders)
		orderIDs = append(orderIDs, item.ID)
		orders = append(orders, item)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(orderIDs) == 0 {
		return orders, nil
	}

	itemRows, err := r.db.Query(
		`SELECT order_id, COALESCE(sku, ''), COALESCE(product_name, ''), COALESCE(quantity, 0)
		 FROM trade_order_items
		 WHERE order_id = ANY($1)
		 ORDER BY order_id, line_no, id`,
		pq.Array(orderIDs),
	)
	if err != nil {
		return nil, err
	}
	defer itemRows.Close()
	for itemRows.Next() {
		var orderID int64
		var line TradeFreightMatchItem
		if err := itemRows.Scan(&orderID, &line.SKU, &line.ProductName, &line.Quantity); err != nil {
			return nil, err
		}
		if idx, ok := indexByID[orderID]; ok {
			orders[idx].Items = append(orders[idx].Items, line)
		}
	}
	if err := itemRows.Err(); err != nil {
		return nil, err
	}

	parcelRows, err := r.db.Query(
		`SELECT order_id, COALESCE(tracking_no, '')
		 FROM trade_order_parcels
		 WHERE order_id = ANY($1) AND TRIM(COALESCE(tracking_no, '')) <> ''
		 ORDER BY order_id, parcel_no, id`,
		pq.Array(orderIDs),
	)
	if err != nil {
		return nil, err
	}
	defer parcelRows.Close()
	for parcelRows.Next() {
		var orderID int64
		var tracking string
		if err := parcelRows.Scan(&orderID, &tracking); err != nil {
			return nil, err
		}
		if idx, ok := indexByID[orderID]; ok {
			orders[idx].ParcelTrackings = append(orders[idx].ParcelTrackings, strings.TrimSpace(tracking))
		}
	}
	if err := parcelRows.Err(); err != nil {
		return nil, err
	}

	return orders, nil
}

// UpsertOrderFreightAndTracking writes actual freight cost into trade_order_shipments
// and optionally fills booking_no/carrier when updateTracking is true and booking_no is blank.
// Existing non-empty tracking numbers are never overwritten.
func (r *TradeRepo) UpsertOrderFreightAndTracking(
	orderID int64,
	currency string,
	amount, toCNYRate float64,
	notes, trackingNo, carrier string,
	updateTracking bool,
) (bool, error) {
	if orderID <= 0 {
		return false, fmt.Errorf("无效的订单编号")
	}
	cur := strings.ToUpper(strings.TrimSpace(currency))
	if cur == "" {
		cur = "CNY"
	}
	if cur == "CNY" {
		toCNYRate = 1
	} else if toCNYRate <= 0 {
		toCNYRate = 1
	}
	if amount < 0 {
		amount = 0
	}
	notes = strings.TrimSpace(notes)
	trackingNo = strings.ToUpper(strings.TrimSpace(trackingNo))
	carrier = strings.TrimSpace(carrier)

	tx, err := r.db.Begin()
	if err != nil {
		return false, err
	}
	defer tx.Rollback()

	var existingBooking, existingCarrier string
	err = tx.QueryRow(
		`SELECT COALESCE(booking_no, ''), COALESCE(carrier, '')
		 FROM trade_order_shipments
		 WHERE order_id = $1`,
		orderID,
	).Scan(&existingBooking, &existingCarrier)
	shipmentExists := err == nil
	if err != nil && err != sql.ErrNoRows {
		return false, err
	}

	trackingUpdated := false
	nextBooking := strings.TrimSpace(existingBooking)
	nextCarrier := strings.TrimSpace(existingCarrier)
	if updateTracking && trackingNo != "" && nextBooking == "" {
		nextBooking = trackingNo
		if nextCarrier == "" && carrier != "" {
			nextCarrier = carrier
		}
		trackingUpdated = true
	}

	if !shipmentExists {
		shippingStatus := "未发货"
		if nextBooking != "" {
			shippingStatus = "已发货"
		}
		if _, err := tx.Exec(
			`INSERT INTO trade_order_shipments(
				order_id, booking_no, carrier, vessel_flight, bl_no, shipping_status,
				actual_freight_currency, actual_freight_amount, actual_freight_to_cny_rate, actual_freight_notes, notes, updated_at
			 ) VALUES ($1, $2, $3, '', '', $4, $5, $6, $7, $8, '', NOW())`,
			orderID, nextBooking, nextCarrier, shippingStatus, cur, amount, toCNYRate, notes,
		); err != nil {
			return false, err
		}
	} else {
		if _, err := tx.Exec(
			`UPDATE trade_order_shipments
			 SET actual_freight_currency = $2,
			     actual_freight_amount = $3,
			     actual_freight_to_cny_rate = $4,
			     actual_freight_notes = CASE WHEN $5::text <> '' THEN $5::text ELSE actual_freight_notes END,
			     booking_no = CASE WHEN $6 THEN $7 ELSE booking_no END,
			     carrier = CASE WHEN $6 AND TRIM(COALESCE(carrier, '')) = '' AND $8::text <> '' THEN $8::text ELSE carrier END,
			     shipping_status = CASE WHEN $6 AND (TRIM(COALESCE(shipping_status, '')) = '' OR shipping_status = '未发货') THEN '已发货' ELSE shipping_status END,
			     updated_at = NOW()
			 WHERE order_id = $1`,
			orderID, cur, amount, toCNYRate, notes, trackingUpdated, nextBooking, nextCarrier,
		); err != nil {
			return false, err
		}
	}

	if _, err := tx.Exec(`UPDATE trade_orders SET updated_at = NOW() WHERE id = $1`, orderID); err != nil {
		return false, err
	}
	if err := tx.Commit(); err != nil {
		return false, err
	}
	return trackingUpdated, nil
}
