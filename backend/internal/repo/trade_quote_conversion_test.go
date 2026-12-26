package repo

import (
	"database/sql"
	"strings"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"

	"yaerp/internal/model"
)

func TestConvertQuoteToOrderTxUsesDistinctTypedFreightParams(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	r := NewTradeRepo(db)
	dealDate := time.Date(2026, 12, 25, 0, 0, 0, 0, time.UTC)
	pm := "PayPal"
	now := time.Now()

	mock.ExpectBegin()
	mock.ExpectQuery(`SELECT customer_id, order_no, title, stage\s+FROM trade_orders`).
		WithArgs(int64(42)).
		WillReturnRows(sqlmock.NewRows([]string{"customer_id", "order_no", "title", "stage"}).
			AddRow(int64(5), "FT-20261225-000042", "Quote Test", model.TradeStageQuotation))

	// Regression assertion for `pq: inconsistent types deduced for parameter $4`:
	// freight_amount (NUMERIC) uses $4::numeric while cancel_freight_refund (DOUBLE PRECISION)
	// uses distinct $7::double precision so PostgreSQL never deduces conflicting types.
	mock.ExpectExec(`UPDATE trade_order_items\s+SET quoted_price = \$3,\s+freight_amount = \$4::numeric,\s+cancel_freight_refund = LEAST\(cancel_freight_refund, \$7::double precision\)`).
		WithArgs(int64(101), int64(42), 185.5, 25.0, "客户确认", sqlmock.AnyArg(), 25.0).
		WillReturnResult(sqlmock.NewResult(0, 1))

	mock.ExpectExec(`UPDATE trade_orders SET delivery_scope = \$2`).
		WithArgs(int64(42), model.TradeDeliveryScopeInternational).
		WillReturnResult(sqlmock.NewResult(0, 1))

	mock.ExpectExec(`UPDATE trade_orders SET\s+deal_date = \$2,\s+settlement_month = \$3,\s+currency = CASE WHEN \$4::text <> '' THEN \$4::text ELSE currency END,\s+quote_exchange_rate_cny = \$5,\s+payment_fee_amount = \$6,\s+payment_method = COALESCE\(\$7::text, payment_method\)`).
		WithArgs(int64(42), &dealDate, "2026-12", "USD", 7.2, 10.5, &pm).
		WillReturnResult(sqlmock.NewResult(0, 1))

	mock.ExpectExec(`WITH lines AS`).
		WithArgs(int64(42)).
		WillReturnResult(sqlmock.NewResult(0, 1))

	mock.ExpectExec(`UPDATE trade_orders SET stage = \$2, stage_updated_at = \$3, updated_at = \$3`).
		WithArgs(int64(42), model.TradeStagePurchase, sqlmock.AnyArg()).
		WillReturnResult(sqlmock.NewResult(0, 1))

	mock.ExpectExec(`INSERT INTO trade_order_stage_events`).
		WithArgs(int64(42), model.TradeStageQuotation, model.TradeStagePurchase, int64(7), "客户确认转单", sqlmock.AnyArg()).
		WillReturnResult(sqlmock.NewResult(1, 1))

	mock.ExpectQuery(`INSERT INTO trade_quote_followups`).
		WithArgs(int64(42), "客户确认转单", int64(7)).
		WillReturnRows(sqlmock.NewRows([]string{"created_at"}).AddRow(now))

	mock.ExpectExec(`UPDATE trade_orders SET\s+followup_status = 'won'`).
		WithArgs(int64(42), now, "客户确认转单").
		WillReturnResult(sqlmock.NewResult(0, 1))

	mock.ExpectExec(`UPDATE trade_customers\s+SET cooperation_stage = 'cooperating'`).
		WithArgs(int64(5), sqlmock.AnyArg()).
		WillReturnResult(sqlmock.NewResult(0, 1))

	mock.ExpectCommit()

	err = r.ConvertQuoteToOrderTx(ConvertQuoteToOrderParams{
		OrderID:         42,
		UserID:          7,
		ExpectedStage:   model.TradeStageQuotation,
		TargetStage:     model.TradeStagePurchase,
		DeliveryScope:   model.TradeDeliveryScopeInternational,
		DealDate:        &dealDate,
		SettlementMonth: "2026-12",
		Currency:        "USD",
		ExchangeRateCNY: 7.2,
		PaymentFee:      10.5,
		PaymentMethod:   &pm,
		Note:            "客户确认转单",
		ItemUpdates: []ConvertQuoteToOrderItemUpdate{{
			ItemID:        101,
			QuotedPrice:   185.5,
			FreightAmount: 25.0,
			Status:        "客户确认",
			WorkflowData:  map[string]any{"paid_contract": true},
		}},
	})
	if err != nil {
		t.Fatalf("ConvertQuoteToOrderTx failed: %v", err)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestUpdateOrderItemPricingUsesDistinctTypedFreightParams(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	r := NewTradeRepo(db)
	status := "客户确认"
	mock.ExpectExec(`UPDATE trade_order_items\s+SET quoted_price=\$3,\s+freight_amount=\$4::numeric,\s+cancel_freight_refund=LEAST\(cancel_freight_refund, \$6::double precision\)`).
		WithArgs(int64(99), int64(12), 120.0, 15.5, &status, 15.5).
		WillReturnResult(sqlmock.NewResult(0, 1))

	if err := r.UpdateOrderItemPricing(12, 99, 120.0, 15.5, &status); err != nil {
		t.Fatalf("UpdateOrderItemPricing failed: %v", err)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestSelectSupplierQuoteUsesExplicitNumericAndTextCasts(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	r := NewTradeRepo(db)
	mock.ExpectBegin()
	mock.ExpectQuery(`SELECT q\.order_item_id,COALESCE\(s\.name,''\)`).
		WithArgs(int64(55), int64(10)).
		WillReturnRows(sqlmock.NewRows([]string{
			"order_item_id", "name", "supplier_website_name", "supplier_link", "unit_price", "currency",
			"quote_currency", "quoted_unit_price", "exchange_rate", "weight_kg",
		}).AddRow(int64(300), "Factory A", "淘宝", "https://example.com", 450.0, "CNY", "USD", 120.0, 7.2, 1.5))

	mock.ExpectExec(`UPDATE trade_supplier_quotes SET is_selected=FALSE`).
		WithArgs(int64(10), int64(300)).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`UPDATE trade_supplier_quotes SET is_selected=TRUE`).
		WithArgs(int64(55)).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`weight_kg=CASE WHEN \$7::numeric > 0 THEN \$7::numeric ELSE weight_kg END,\s+quoted_price=CASE WHEN \$8::numeric > 0 THEN \$8::numeric ELSE quoted_price END`).
		WithArgs(int64(300), "Factory A", "淘宝", "https://example.com", 450.0, "CNY", 1.5, 120.0).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`currency=CASE WHEN quote_exchange_rate_cny <= 0 AND \$2::text <> '' THEN \$2::text ELSE currency END`).
		WithArgs(int64(10), "USD", 7.2).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`WITH lines AS`).
		WithArgs(int64(10)).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()

	if err := r.SelectSupplierQuote(10, 55, 1); err != nil {
		t.Fatalf("SelectSupplierQuote failed: %v", err)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func tradeOrderDetailHeaderCols() []string {
	return []string{
		"id", "order_no", "customer_id", "customer_name", "customer_company", "customer_avatar_url",
		"owner_id", "owner_name", "title", "stage", "priority",
		"inquiry_date", "quote_deadline", "expected_ship_date", "currency", "incoterm",
		"destination_country", "destination_port", "payment_terms", "payment_method", "total_amount",
		"quoted_goods_amount", "quote_exchange_rate_cny", "freight_mode", "quoted_freight_amount",
		"actual_freight_currency", "actual_freight_amount", "actual_freight_to_cny_rate", "actual_freight_notes",
		"actual_freight_confirmed", "forwarder_hub", "forwarder_name", "forwarder_status",
		"domestic_carrier", "domestic_tracking_no", "forwarder_sent_at", "forwarder_received_at",
		"forwarder_notes", "shipping_carrier", "shipping_tracking_no", "shipping_status",
		"additional_cost_amount", "additional_cost_notes", "payment_fee_amount", "credit_applied_amount",
		"pricing_mode", "ordoro_gross_amount", "delivery_scope",
		"channel_id", "notes", "label_width_mm", "label_height_mm",
		"source", "data_status", "ai_import_id", "ai_source_text", "ai_missing_fields", "ai_import_model",
		"label_paper_size", "label_paper_width_mm", "label_paper_height_mm", "label_orientation",
		"label_margin_top_mm", "label_margin_right_mm", "label_margin_bottom_mm", "label_margin_left_mm",
		"label_gap_x_mm", "label_gap_y_mm", "label_content_scale", "label_start_slot",
		"label_offset_x_mm", "label_offset_y_mm", "inspection_gallery_directory_id",
		"payment_gallery_directory_id", "rework_required", "rework_reason", "rework_count",
		"stage_updated_at", "created_at", "updated_at",
		"deal_date", "settlement_month", "shipping_address", "import_key",
		"ordoro_order_number", "ordoro_account_user_id", "sku_label_scene",
		"followup_status", "next_followup_at", "last_followup_at",
		"last_followup_note", "followup_count", "lost_reason",
		"sh_order_id", "sh_vessel_flight", "sh_etd", "sh_eta", "sh_bl_no", "sh_notes", "sh_updated_at",
	}
}

func TestGetOrderDetailHeaderEmbedsShipmentWithoutCorrelatedSubqueries(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	r := NewTradeRepo(db)
	now := time.Now().UTC().Truncate(time.Second)
	etd := now.Add(24 * time.Hour)

	mock.ExpectQuery(`FROM trade_orders o\s+JOIN trade_customers c`).
		WithArgs(int64(77)).
		WillReturnRows(sqlmock.NewRows(tradeOrderDetailHeaderCols()).AddRow(
			int64(77), "FT-20261225-000077", int64(5), "Acme", "Acme LLC", "",
			int64(3), "alice", "Acme Order", model.TradeStageShipment, "normal",
			now, nil, nil, "USD", "",
			"USA", "", "T/T", "T/T", 1200.0,
			1000.0, 7.2, "quoted", 200.0,
			"CNY", 350.0, 1.0, "DHL actual",
			true, "上海货代", "小张", "货代已签收",
			"顺丰", "SF123", now, now,
			"已签收", "DHL", "9988776655", "已发货",
			0.0, "", 0.0, 0.0,
			"itemized", 0.0, "international",
			nil, "order notes", 70.0, 50.0,
			"manual", "ready", "", "", []byte(`[]`), "",
			"A4", 210.0, 297.0, "portrait",
			10.0, 10.0, 10.0, 10.0,
			2.0, 2.0, 1.0, 1,
			0.0, 0.0, nil,
			nil, false, "", 0,
			now, now, now,
			now, "2026-12", "100 Main St", "",
			"", nil, []byte(`null`),
			"won", nil, now,
			"done", 1, "",
			int64(77), "FL-888", etd, nil, "BL-01", "ship note", now,
		))

	order, err := r.GetOrderDetailHeader(77)
	if err != nil {
		t.Fatalf("GetOrderDetailHeader failed: %v", err)
	}
	if order.ID != 77 || order.OrderNo != "FT-20261225-000077" {
		t.Fatalf("unexpected order header: %+v", order)
	}
	if order.Shipment == nil {
		t.Fatal("expected embedded Shipment to be populated when sh.order_id is non-null")
	}
	if order.Shipment.Carrier != "DHL" || order.Shipment.BookingNo != "9988776655" ||
		order.Shipment.VesselFlight != "FL-888" || order.Shipment.BLNo != "BL-01" ||
		!order.Shipment.ActualFreightConfirmed || order.Shipment.ActualFreightAmount != 350.0 ||
		order.Shipment.Notes != "ship note" || order.Shipment.ETD == nil {
		t.Fatalf("unexpected embedded Shipment: %+v", order.Shipment)
	}

	// Also test when no shipment row exists (sh_order_id IS NULL) -> order.Shipment must be nil.
	mock.ExpectQuery(`FROM trade_orders o\s+JOIN trade_customers c`).
		WithArgs(int64(78)).
		WillReturnRows(sqlmock.NewRows(tradeOrderDetailHeaderCols()).AddRow(
			int64(78), "FT-20261225-000078", int64(5), "Acme", "", "",
			int64(3), "alice", "No Ship Order", model.TradeStagePurchase, "normal",
			now, nil, nil, "USD", "",
			"USA", "", "", "", 500.0,
			500.0, 7.2, "customer_forwarder", 0.0,
			"CNY", 0.0, 1.0, "",
			false, "", "", "待发货代",
			"", "", nil, nil,
			"", "", "", "",
			0.0, "", 0.0, 0.0,
			"itemized", 0.0, "international",
			nil, "", 70.0, 50.0,
			"manual", "ready", "", "", []byte(`[]`), "",
			"A4", 210.0, 297.0, "portrait",
			10.0, 10.0, 10.0, 10.0,
			2.0, 2.0, 1.0, 1,
			0.0, 0.0, nil,
			nil, false, "", 0,
			now, now, now,
			now, "2026-12", "", "",
			"", nil, []byte(`null`),
			"", nil, nil,
			"", 0, "",
			sql.NullInt64{}, "", nil, nil, "", "", nil,
		))

	orderNoShip, err := r.GetOrderDetailHeader(78)
	if err != nil {
		t.Fatalf("GetOrderDetailHeader (no shipment) failed: %v", err)
	}
	if orderNoShip.Shipment != nil {
		t.Fatalf("expected nil Shipment when no shipment row exists, got %+v", orderNoShip.Shipment)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestListItemImagesByOrder(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	r := NewTradeRepo(db)
	mock.ExpectQuery(`WHERE i\.order_id = \$1`).
		WithArgs(int64(77), false).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "order_id", "order_item_id", "attachment_id", "content_hash", "filename", "source",
		}).AddRow(int64(1), int64(77), int64(201), int64(900), "abc123", "sku.jpg", "inquiry"))

	images, err := r.ListItemImagesByOrder(77, false)
	if err != nil {
		t.Fatalf("ListItemImagesByOrder failed: %v", err)
	}
	if len(images) != 1 || images[0].OrderItemID != 201 || images[0].ContentHash != "abc123" || !strings.EqualFold(images[0].Source, "inquiry") {
		t.Fatalf("unexpected images: %+v", images)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestAdvanceOrderCustomerCooperationLifecycle(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	r := NewTradeRepo(db)

	// 1. inquiry -> supplier_quote (pre-deal quote stage): must NOT promote customer to cooperating
	mock.ExpectBegin()
	mock.ExpectQuery(`SELECT owner_id, customer_id, order_no, title, stage`).
		WithArgs(int64(10)).
		WillReturnRows(sqlmock.NewRows([]string{"owner_id", "customer_id", "order_no", "title", "stage"}).
			AddRow(int64(11), int64(50), "FT-10", "Quote 10", model.TradeStageInquiry))
	mock.ExpectExec(`UPDATE trade_orders SET stage = \$2`).
		WithArgs(int64(10), model.TradeStageSupplierQuote, sqlmock.AnyArg()).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`INSERT INTO trade_order_stage_events`).
		WithArgs(int64(10), model.TradeStageInquiry, model.TradeStageSupplierQuote, int64(11), "送采购询价", sqlmock.AnyArg()).
		WillReturnResult(sqlmock.NewResult(1, 1))
	mock.ExpectCommit()

	if err := r.AdvanceOrder(10, 11, true, model.TradeStageInquiry, model.TradeStageSupplierQuote, "送采购询价"); err != nil {
		t.Fatalf("AdvanceOrder inquiry->supplier_quote failed: %v", err)
	}

	// 2. quotation -> purchase (real order): MUST promote customer 50 to 'cooperating'
	mock.ExpectBegin()
	mock.ExpectQuery(`SELECT owner_id, customer_id, order_no, title, stage`).
		WithArgs(int64(10)).
		WillReturnRows(sqlmock.NewRows([]string{"owner_id", "customer_id", "order_no", "title", "stage"}).
			AddRow(int64(11), int64(50), "FT-10", "Quote 10", model.TradeStageQuotation))
	mock.ExpectExec(`UPDATE trade_orders SET stage = \$2`).
		WithArgs(int64(10), model.TradeStagePurchase, sqlmock.AnyArg()).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`INSERT INTO trade_order_stage_events`).
		WithArgs(int64(10), model.TradeStageQuotation, model.TradeStagePurchase, int64(11), "成交采购", sqlmock.AnyArg()).
		WillReturnResult(sqlmock.NewResult(1, 1))
	mock.ExpectExec(`UPDATE trade_customers\s+SET cooperation_stage = 'cooperating'`).
		WithArgs(int64(50), sqlmock.AnyArg()).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()

	if err := r.AdvanceOrder(10, 11, true, model.TradeStageQuotation, model.TradeStagePurchase, "成交采购"); err != nil {
		t.Fatalf("AdvanceOrder quotation->purchase failed: %v", err)
	}

	// 3. purchase -> cancelled: MUST recompute customer cooperation_stage
	mock.ExpectBegin()
	mock.ExpectQuery(`SELECT owner_id, customer_id, order_no, title, stage`).
		WithArgs(int64(10)).
		WillReturnRows(sqlmock.NewRows([]string{"owner_id", "customer_id", "order_no", "title", "stage"}).
			AddRow(int64(11), int64(50), "FT-10", "Quote 10", model.TradeStagePurchase))
	mock.ExpectExec(`UPDATE trade_orders SET stage = \$2`).
		WithArgs(int64(10), model.TradeStageCancelled, sqlmock.AnyArg()).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`INSERT INTO trade_order_stage_events`).
		WithArgs(int64(10), model.TradeStagePurchase, model.TradeStageCancelled, int64(11), "取消订单", sqlmock.AnyArg()).
		WillReturnResult(sqlmock.NewResult(1, 1))
	mock.ExpectExec(`UPDATE trade_customers c\s+SET cooperation_stage = CASE`).
		WithArgs(int64(50)).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()

	if err := r.AdvanceOrder(10, 11, true, model.TradeStagePurchase, model.TradeStageCancelled, "取消订单"); err != nil {
		t.Fatalf("AdvanceOrder purchase->cancelled failed: %v", err)
	}

	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}
