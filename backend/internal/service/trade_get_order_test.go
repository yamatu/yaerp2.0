package service

import (
	"database/sql"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"

	"yaerp/internal/model"
	"yaerp/internal/repo"
)

func mockOrderDetailHeaderRow(orderID, customerID, ownerID int64, stage string, now time.Time) *sqlmock.Rows {
	cols := []string{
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
	return sqlmock.NewRows(cols).AddRow(
		orderID, "FT-20261225-000188", customerID, "Secret Client", "Secret LLC", "",
		ownerID, "sales_alice", "Secret Client Order", stage, "normal",
		now, nil, nil, "USD", "",
		"USA", "", "T/T", "T/T", 1000.0,
		1000.0, 7.2, "customer_forwarder", 0.0,
		"CNY", 0.0, 1.0, "",
		false, "上海货代", "货代A", "货代已签收",
		"顺丰", "SF-999", now, now,
		"", "DHL", "DHL-123456", "已发货",
		0.0, "", 0.0, 0.0,
		"itemized", 0.0, "international",
		nil, "private order note", 70.0, 50.0,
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
		"customer confirmed", 1, "",
		orderID, "", now, nil, "", "ship note", now,
	)
}

func mockOrderItemsRow(orderID int64, now time.Time) *sqlmock.Rows {
	cols := []string{
		"id", "order_id", "line_no", "sku", "product_name", "description", "specification", "quantity",
		"unit", "target_price", "quoted_price", "supplier_name", "supplier_website_name", "supplier_link", "purchase_currency", "purchase_price",
		"weight_kg", "received_quantity", "accepted_quantity", "packed_quantity", "carton_count", "hs_code",
		"gross_weight", "net_weight", "status", "workflow_data", "freight_amount",
		"cancelled_quantity", "cancel_settlement", "cancel_freight_refund", "cancel_reason",
		"created_at", "updated_at",
	}
	return sqlmock.NewRows(cols).AddRow(
		int64(301), orderID, 1, "6ES7214-1AG40", "Siemens PLC", "", "", 2.0,
		"件", 480.0, 500.0, "Shenzhen Factory", "淘宝", "https://sup.example.com", "CNY", 1800.0,
		0.8, 2.0, 2.0, 2.0, 1, "",
		1.8, 1.6, "已发货", []byte(`{"purchase_status":"已采购"}`), 0.0,
		0.0, "", 0.0, "",
		now, now,
	)
}

func TestGetOrderParallelHydrationAdminAndNoNPlusOne(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()
	mock.MatchExpectationsInOrder(false)

	permSvc := NewPermissionService(repo.NewPermissionRepo(db), repo.NewUserRepo(db), nil, nil, nil)
	svc := &TradeService{
		repo:      repo.NewTradeRepo(db),
		permSvc:   permSvc,
		uploadSvc: &UploadService{fileURLSecret: "test-secret"},
	}
	svc.modulesCache.modules = model.AllTradeModules()
	svc.modulesCache.visibility = model.DefaultTradeOwnerVisibility()
	svc.modulesCache.loadedAt = time.Now()

	now := time.Now().UTC().Truncate(time.Second)
	orderID := int64(188)
	adminID := int64(1)
	customerID := int64(50)

	// Step 1 (parallel): header + loadTradeUserAccess (isAdmin + ListUserPositions)
	mock.ExpectQuery(`FROM trade_orders o\s+JOIN trade_customers c`).
		WithArgs(orderID).
		WillReturnRows(mockOrderDetailHeaderRow(orderID, customerID, 10, model.TradeStageShipment, now))
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code, r\.description, r\.created_at\s+FROM roles r`).
		WithArgs(adminID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "name", "code", "description", "created_at"}).
			AddRow(int64(1), "Admin", "admin", "", now))
	mock.ExpectQuery(`FROM trade_user_positions up`).
		WithArgs(adminID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "code", "name", "description", "stage", "sort_order", "enabled"}))

	// Step 2 (parallel): child hydration queries — NOTE: ZERO GetShipment, ZERO GetFileURL/attachments lookup, ZERO duplicate isAdmin!
	mock.ExpectQuery(`FROM trade_order_items WHERE order_id = \$1`).
		WithArgs(orderID).
		WillReturnRows(mockOrderItemsRow(orderID, now))
	mock.ExpectQuery(`FROM trade_item_images i JOIN attachments a`).
		WithArgs(orderID, false).
		WillReturnRows(sqlmock.NewRows([]string{"id", "order_id", "order_item_id", "attachment_id", "content_hash", "filename", "source"}).
			AddRow(int64(1), orderID, int64(301), int64(701), "hash701", "plc.jpg", "inquiry"))
	mock.ExpectQuery(`FROM trade_order_stage_events event`).
		WithArgs(orderID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "order_id", "from_stage", "to_stage", "actor_id", "username", "note", "snapshot", "created_at"}).
			AddRow(int64(1), orderID, "forwarder", "shipment", int64(1), "admin", "ship", []byte(`{}`), now))
	mock.ExpectQuery(`FROM trade_customers c`).
		WithArgs(customerID, true, adminID).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "customer_code", "owner_id", "owner_name", "name", "company_name",
			"country", "region", "contact_name", "email", "phone", "source", "status",
			"cooperation_stage", "first_order_at",
			"customer_level", "whatsapp_account_id", "whatsapp_chat_id", "whatsapp_chat_name",
			"avatar_url", "channel_id", "tags", "notes", "order_count", "open_order_count",
			"confirmed_order_count", "quote_count",
			"created_at", "updated_at",
		}).AddRow(
			customerID, "CUS-000050", int64(10), "sales_alice", "Secret Client", "Secret LLC",
			"USA", "", "John", "john@example.com", "12345", "manual", "active",
			"cooperating", now,
			"A", nil, "", "", "", nil, []byte(`[]`), "", int64(3), int64(1),
			int64(3), int64(0),
			now, now,
		))
	mock.ExpectQuery(`FROM trade_customer_credit_entries`).
		WithArgs(customerID).
		WillReturnRows(sqlmock.NewRows([]string{"customer_id", "cur", "balance"}).AddRow(customerID, "USD", 50.0))
	mock.ExpectQuery(`FROM trade_order_parcels WHERE order_id=\$1`).
		WithArgs(orderID).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "order_id", "parcel_no", "forwarder_hub", "carrier", "tracking_no", "shipping_status",
			"ship_date", "actual_freight_currency", "actual_freight_amount", "actual_freight_to_cny_rate",
			"boxes", "notes", "updated_at",
		}).AddRow(int64(1), orderID, 1, "上海货代", "DHL", "DHL-123456", "已发货", now, "CNY", 300.0, 1.0, []byte(`[]`), "", now))
	mock.ExpectQuery(`FROM trade_supplier_quotes q`).
		WithArgs(orderID).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "order_id", "order_item_id", "line_no", "sheet_row_index", "supplier_id",
			"supplier_code", "supplier_name", "supplier_website_name", "supplier_link",
			"salesperson_id", "salesperson_name", "sku", "product_name", "quantity",
			"currency", "unit_price", "quote_currency", "exchange_rate", "markup_percent", "quoted_unit_price",
			"profit_unit_cny", "profit_total_cny", "weight_kg", "round_no", "parent_quote_id", "adjust_mode",
			"sheet_synced_binding_id", "sheet_synced_row", "moq", "lead_time_days", "valid_until",
			"is_selected", "notes", "created_by", "created_by_name", "created_at", "updated_at",
		}))
	mock.ExpectQuery(`FROM trade_customer_quote_rounds q`).
		WithArgs(orderID).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "order_id", "round_no", "currency", "status", "goods_amount", "exchange_rate_cny",
			"profit_margin_percent", "freight_mode", "freight_amount", "total_amount", "total_amount_cny",
			"item_prices", "customer_feedback", "notes", "payment_status", "payment_currency", "paid_amount",
			"pi_bank_details_image_attachment_id", "bank_hash", "pi_seller_profile",
			"created_by", "created_by_name", "sent_at", "created_at", "updated_at",
		}).AddRow(
			int64(90), orderID, 1, "USD", "accepted", 1000.0, 7.2,
			20.0, "customer_forwarder", 0.0, 1000.0, 7200.0,
			[]byte(`[]`), "", "", "unpaid", "USD", 0.0,
			int64(808), "bankhash808", []byte(`{}`),
			int64(10), "sales_alice", now, now, now,
		))
	mock.ExpectQuery(`FROM trade_customer_payment_proofs p`).
		WithArgs(orderID).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "order_id", "quote_id", "attachment_id", "content_hash", "filename", "mime_type", "size",
			"note", "uploaded_by", "uploaded_by_name", "gallery_directory_id", "created_at",
		}))
	mock.ExpectQuery(`FROM trade_inspection_photos p`).
		WithArgs(orderID).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "order_id", "order_item_id", "line_no", "sku", "attachment_id", "content_hash", "filename",
			"note", "photo_category", "uploaded_by", "uploaded_by_name", "gallery_directory_id", "created_at",
		}))
	mock.ExpectQuery(`FROM trade_packing_groups WHERE order_id=\$1`).
		WithArgs(orderID).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "order_id", "group_no", "length_cm", "width_cm", "height_cm", "weight_kg",
			"volumetric_weight_kg", "copies", "items", "notes", "created_at", "updated_at",
		}))
	mock.ExpectQuery(`FROM trade_quote_followups f`).
		WithArgs(orderID).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "order_id", "quote_round_id", "channel", "status", "content",
			"next_followup_at", "created_by", "created_by_name", "created_at",
		}))
	mock.ExpectQuery(`SELECT id,code,name,description,stage,sort_order,enabled FROM trade_positions ORDER BY sort_order,id`).
		WillReturnRows(sqlmock.NewRows([]string{"id", "code", "name", "description", "stage", "sort_order", "enabled"}).
			AddRow(int64(8), "logistics", "物流员", "", model.TradeStageShipment, 80, true))
	mock.ExpectQuery(`SELECT up\.position_id,u\.id,u\.username`).
		WillReturnRows(sqlmock.NewRows([]string{"position_id", "id", "username", "avatar"}).
			AddRow(int64(8), int64(32), "logistics_user", ""))

	order, err := svc.GetOrder(adminID, orderID)
	if err != nil {
		t.Fatalf("GetOrder failed: %v", err)
	}
	if order.ItemCount != 1 || order.SKUPreview != "6ES7214-1AG40" {
		t.Fatalf("unexpected item summary: count=%d preview=%q", order.ItemCount, order.SKUPreview)
	}
	if len(order.Items) != 1 || len(order.Items[0].Images) != 1 || !strings.Contains(order.Items[0].Images[0].URL, "/api/files/701/content") {
		t.Fatalf("expected item image URL hydrated in memory: %+v", order.Items)
	}
	if order.Customer == nil || len(order.Customer.CreditBalances) != 1 || order.Customer.CreditBalances[0].Balance != 50.0 {
		t.Fatalf("expected customer credit balance hydrated in parallel: %+v", order.Customer)
	}
	if order.Shipment == nil || order.Shipment.BookingNo != "DHL-123456" {
		t.Fatalf("expected embedded shipment populated without extra query: %+v", order.Shipment)
	}
	if order.CustomerQuoteCount != 1 || !strings.Contains(order.CustomerQuotes[0].PIBankDetailsImageURL, "/api/files/808/content") {
		t.Fatalf("expected PI bank details image URL hydrated in memory without GetFileURL N+1: %+v", order.CustomerQuotes)
	}
	// Legacy accepted quote with ZERO payment proofs must have ZERO advance blockers at shipment stage!
	if !order.CanAdvance || len(order.AdvanceBlockers) != 0 {
		t.Fatalf("expected zero payment-proof blockers on shipment stage, got CanAdvance=%v blockers=%v", order.CanAdvance, order.AdvanceBlockers)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestGetOrderParallelRBACFailClosedBeforeChildQueries(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()
	mock.MatchExpectationsInOrder(false)

	permSvc := NewPermissionService(repo.NewPermissionRepo(db), repo.NewUserRepo(db), nil, nil, nil)
	svc := &TradeService{
		repo:    repo.NewTradeRepo(db),
		permSvc: permSvc,
	}
	svc.modulesCache.modules = model.AllTradeModules()
	svc.modulesCache.visibility = model.DefaultTradeOwnerVisibility()
	svc.modulesCache.loadedAt = time.Now()

	now := time.Now().UTC().Truncate(time.Second)
	orderID := int64(189)
	otherSalesID := int64(99)

	// Competing salesperson (not owner, only has 'sales' position) tries to open owner=10's order.
	mock.ExpectQuery(`FROM trade_orders o\s+JOIN trade_customers c`).
		WithArgs(orderID).
		WillReturnRows(mockOrderDetailHeaderRow(orderID, 50, 10, model.TradeStagePurchase, now))
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code, r\.description, r\.created_at\s+FROM roles r`).
		WithArgs(otherSalesID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "name", "code", "description", "created_at"}))
	mock.ExpectQuery(`FROM trade_user_positions up`).
		WithArgs(otherSalesID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "code", "name", "description", "stage", "sort_order", "enabled"}).
			AddRow(int64(1), "sales", "业务员", "", model.TradeStageInquiry, 10, true))

	// NO child queries are expected — RBAC must fail closed immediately with sql.ErrNoRows!
	_, err = svc.GetOrder(otherSalesID, orderID)
	if !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("expected sql.ErrNoRows for unauthorized salesperson, got %v", err)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestLegacyOrderWithAcceptedQuoteZeroPaymentProofsAdvancesCleanly(t *testing.T) {
	modules := model.AllTradeModules()
	cases := []struct {
		name  string
		order *model.TradeOrder
	}{
		{
			name: "legacy manual order with accepted quote and zero payment proofs",
			order: &model.TradeOrder{
				ID: 1, Stage: model.TradeStageShipment, Source: "manual",
				Items:          []model.TradeOrderItem{{ID: 1, LineNo: 1, SKU: "SKU-1", Quantity: 2, QuotedPrice: 100}},
				CustomerQuotes: []model.TradeCustomerQuoteRound{{ID: 10, Status: "accepted", PaymentProofs: nil}},
				Shipment:       &model.TradeShipment{Carrier: "DHL", BookingNo: "DHL-999", ShippingStatus: "已发货"},
			},
		},
		{
			name: "legacy manual order with no quotes and no paid_contract flag",
			order: &model.TradeOrder{
				ID: 2, Stage: model.TradeStageShipment, Source: "manual",
				Items:    []model.TradeOrderItem{{ID: 2, LineNo: 1, SKU: "SKU-2", Quantity: 1, QuotedPrice: 50}},
				Shipment: &model.TradeShipment{Carrier: "FedEx", BookingNo: "FDX-123", ShippingStatus: "已发货"},
			},
		},
		{
			name: "legacy ordoro itemized order with parcels and zero payment proofs",
			order: &model.TradeOrder{
				ID: 3, Stage: model.TradeStageShipment, Source: "ordoro", PricingMode: model.TradePricingModeItemized,
				Items:   []model.TradeOrderItem{{ID: 3, LineNo: 1, SKU: "SKU-3", Quantity: 1, QuotedPrice: 200}},
				Parcels: []model.TradeParcel{{ParcelNo: 1, Carrier: "UPS", TrackingNo: "1Z999", ShippingStatus: "已发货"}},
			},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			blockers := tradeOrderAdvanceBlockersWith(tc.order, modules)
			if len(blockers) != 0 {
				t.Fatalf("%s: expected 0 blockers, got %v", tc.name, blockers)
			}
		})
	}
}

func TestLegacyManualPurchaseOrderWithoutPaidContractFlagUnblocksOnceBought(t *testing.T) {
	modules := model.AllTradeModules()
	dealDate := time.Date(2026, 11, 23, 0, 0, 0, 0, time.UTC)

	// Legacy 2026-11-23 manual order (like FT-20261123-000025): no paid_contract flag,
	// no customer quote rounds, already marked 已采购 with purchase_price > 0 and blank supplier.
	legacyBought := &model.TradeOrder{
		ID: 25, Source: "manual", Stage: model.TradeStagePurchase, DealDate: &dealDate,
		Items: []model.TradeOrderItem{{
			ID: 258, LineNo: 1, SKU: "SKU-258", Quantity: 1, PurchasePrice: 390,
			Status: "已采购", WorkflowData: map[string]any{"purchase_status": "已采购"},
		}},
	}
	if blockers := tradeOrderAdvanceBlockersWith(legacyBought, modules); len(blockers) != 0 {
		t.Fatalf("legacy manual order already marked 已采购 should advance cleanly, got %v", blockers)
	}

	// Same legacy manual order BEFORE being marked 已采购 (only purchase_price estimate) MUST stay blocked!
	legacyPending := &model.TradeOrder{
		ID: 22, Source: "manual", Stage: model.TradeStagePurchase, DealDate: &dealDate,
		Items: []model.TradeOrderItem{{
			ID: 250, LineNo: 1, SKU: "402AA00306", Quantity: 4, PurchasePrice: 390,
			Status: "待采购", WorkflowData: map[string]any{"purchase_status": "待采购"},
		}},
	}
	if blockers := tradeOrderAdvanceBlockersWith(legacyPending, modules); len(blockers) == 0 {
		t.Fatal("legacy manual order still 待采购 must remain blocked in purchase stage")
	}
}

func TestGetOrderParallelProcurementOnlyRedaction(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()
	mock.MatchExpectationsInOrder(false)

	permSvc := NewPermissionService(repo.NewPermissionRepo(db), repo.NewUserRepo(db), nil, nil, nil)
	svc := &TradeService{
		repo:      repo.NewTradeRepo(db),
		permSvc:   permSvc,
		uploadSvc: &UploadService{fileURLSecret: "test-secret"},
	}
	svc.modulesCache.modules = model.AllTradeModules()
	svc.modulesCache.visibility = model.DefaultTradeOwnerVisibility()
	svc.modulesCache.loadedAt = time.Now()

	now := time.Now().UTC().Truncate(time.Second)
	orderID := int64(190)
	buyerID := int64(20)
	customerID := int64(50)

	// Dedicated buyer (purchasing position id=4, non-admin)
	mock.ExpectQuery(`FROM trade_orders o\s+JOIN trade_customers c`).
		WithArgs(orderID).
		WillReturnRows(mockOrderDetailHeaderRow(orderID, customerID, 10, model.TradeStagePurchase, now))
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code, r\.description, r\.created_at\s+FROM roles r`).
		WithArgs(buyerID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "name", "code", "description", "created_at"}))
	mock.ExpectQuery(`FROM trade_user_positions up`).
		WithArgs(buyerID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "code", "name", "description", "stage", "sort_order", "enabled"}).
			AddRow(int64(4), "purchasing", "采购员", "", model.TradeStagePurchase, 40, true))

	// Child hydration queries
	mock.ExpectQuery(`FROM trade_order_items WHERE order_id = \$1`).
		WithArgs(orderID).
		WillReturnRows(mockOrderItemsRow(orderID, now))
	mock.ExpectQuery(`FROM trade_item_images i JOIN attachments a`).
		WithArgs(orderID, false).
		WillReturnRows(sqlmock.NewRows([]string{"id", "order_id", "order_item_id", "attachment_id", "content_hash", "filename", "source"}))
	mock.ExpectQuery(`FROM trade_order_stage_events event`).
		WithArgs(orderID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "order_id", "from_stage", "to_stage", "actor_id", "username", "note", "snapshot", "created_at"}))
	mock.ExpectQuery(`FROM trade_customers c`).
		WithArgs(customerID, true, buyerID).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "customer_code", "owner_id", "owner_name", "name", "company_name",
			"country", "region", "contact_name", "email", "phone", "source", "status",
			"cooperation_stage", "first_order_at",
			"customer_level", "whatsapp_account_id", "whatsapp_chat_id", "whatsapp_chat_name",
			"avatar_url", "channel_id", "tags", "notes", "order_count", "open_order_count",
			"confirmed_order_count", "quote_count",
			"created_at", "updated_at",
		}).AddRow(
			customerID, "CUS-000050", int64(10), "sales_alice", "Secret Client", "Secret LLC",
			"USA", "", "John", "john@example.com", "12345", "manual", "active",
			"cooperating", now,
			"A", nil, "", "", "", nil, []byte(`[]`), "", int64(3), int64(1),
			int64(3), int64(0),
			now, now,
		))
	mock.ExpectQuery(`FROM trade_customer_credit_entries`).
		WithArgs(customerID).
		WillReturnRows(sqlmock.NewRows([]string{"customer_id", "cur", "balance"}))
	mock.ExpectQuery(`FROM trade_order_parcels WHERE order_id=\$1`).
		WithArgs(orderID).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "order_id", "parcel_no", "forwarder_hub", "carrier", "tracking_no", "shipping_status",
			"ship_date", "actual_freight_currency", "actual_freight_amount", "actual_freight_to_cny_rate",
			"boxes", "notes", "updated_at",
		}))
	mock.ExpectQuery(`FROM trade_supplier_quotes q`).
		WithArgs(orderID).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "order_id", "order_item_id", "line_no", "sheet_row_index", "supplier_id",
			"supplier_code", "supplier_name", "supplier_website_name", "supplier_link",
			"salesperson_id", "salesperson_name", "sku", "product_name", "quantity",
			"currency", "unit_price", "quote_currency", "exchange_rate", "markup_percent", "quoted_unit_price",
			"profit_unit_cny", "profit_total_cny", "weight_kg", "round_no", "parent_quote_id", "adjust_mode",
			"sheet_synced_binding_id", "sheet_synced_row", "moq", "lead_time_days", "valid_until",
			"is_selected", "notes", "created_by", "created_by_name", "created_at", "updated_at",
		}))
	mock.ExpectQuery(`FROM trade_customer_quote_rounds q`).
		WithArgs(orderID).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "order_id", "round_no", "currency", "status", "goods_amount", "exchange_rate_cny",
			"profit_margin_percent", "freight_mode", "freight_amount", "total_amount", "total_amount_cny",
			"item_prices", "customer_feedback", "notes", "payment_status", "payment_currency", "paid_amount",
			"pi_bank_details_image_attachment_id", "bank_hash", "pi_seller_profile",
			"created_by", "created_by_name", "sent_at", "created_at", "updated_at",
		}))
	mock.ExpectQuery(`FROM trade_customer_payment_proofs p`).
		WithArgs(orderID).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "order_id", "quote_id", "attachment_id", "content_hash", "filename", "mime_type", "size",
			"note", "uploaded_by", "uploaded_by_name", "gallery_directory_id", "created_at",
		}))
	mock.ExpectQuery(`FROM trade_inspection_photos p`).
		WithArgs(orderID).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "order_id", "order_item_id", "line_no", "sku", "attachment_id", "content_hash", "filename",
			"note", "photo_category", "uploaded_by", "uploaded_by_name", "gallery_directory_id", "created_at",
		}))
	mock.ExpectQuery(`FROM trade_packing_groups WHERE order_id=\$1`).
		WithArgs(orderID).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "order_id", "group_no", "length_cm", "width_cm", "height_cm", "weight_kg",
			"volumetric_weight_kg", "copies", "items", "notes", "created_at", "updated_at",
		}))
	mock.ExpectQuery(`FROM trade_quote_followups f`).
		WithArgs(orderID).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "order_id", "quote_round_id", "channel", "status", "content",
			"next_followup_at", "created_by", "created_by_name", "created_at",
		}))

	// Single batched ListPositions() pre-seeds ALL stage positions & member lists in parallel,
	// eliminating ALL sequential PositionForStage / PositionUserIDs / UserHasPosition queries!
	mock.ExpectQuery(`SELECT id,code,name,description,stage,sort_order,enabled FROM trade_positions ORDER BY sort_order,id`).
		WillReturnRows(sqlmock.NewRows([]string{"id", "code", "name", "description", "stage", "sort_order", "enabled"}).
			AddRow(int64(1), "sales", "业务员", "", model.TradeStageInquiry, 10, true).
			AddRow(int64(3), "quotation", "报价员", "", model.TradeStageQuotation, 30, true).
			AddRow(int64(4), "purchasing", "采购员", "", model.TradeStagePurchase, 40, true).
			AddRow(int64(6), "quality", "质检员", "", model.TradeStageInspection, 60, true).
			AddRow(int64(7), "packing", "装箱员", "", model.TradeStagePacking, 70, true).
			AddRow(int64(9), "manager", "业务负责人", "", model.TradeStageCompleted, 90, true))
	mock.ExpectQuery(`SELECT up\.position_id,u\.id,u\.username`).
		WillReturnRows(sqlmock.NewRows([]string{"position_id", "id", "username", "avatar"}).
			AddRow(int64(4), buyerID, "buyer_wang", "").
			AddRow(int64(6), int64(30), "qc_liu", "").
			AddRow(int64(7), int64(31), "pack_chen", ""))

	order, err := svc.GetOrder(buyerID, orderID)
	if err != nil {
		t.Fatalf("GetOrder for buyer failed: %v", err)
	}
	if order.CustomerName != "受限客户" || order.Customer != nil || order.TotalAmount != 0 || order.ProfitSummary != nil {
		t.Fatalf("buyer leaked customer/commercial data: name=%q total=%v profit=%+v", order.CustomerName, order.TotalAmount, order.ProfitSummary)
	}
	if len(order.Items) != 1 || order.Items[0].PurchasePrice != 1800.0 || order.Items[0].SupplierName != "Shenzhen Factory" || order.Items[0].QuotedPrice != 0 {
		t.Fatalf("buyer item redaction wrong: %+v", order.Items)
	}
	if !order.CanOperateStage || !order.Access.CanEditProcurement || order.Access.CanViewCustomerPricing {
		t.Fatalf("unexpected buyer access flags: CanOperate=%v access=%+v", order.CanOperateStage, order.Access)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}
