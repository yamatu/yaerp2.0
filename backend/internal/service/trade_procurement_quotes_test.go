package service

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"

	"yaerp/internal/model"
	"yaerp/internal/repo"
)

func mockUserRolesAndPositions(
	mock sqlmock.Sqlmock,
	userID int64,
	isAdmin bool,
	positions []model.TradePosition,
) {
	now := time.Now().UTC().Truncate(time.Second)
	roleRows := sqlmock.NewRows([]string{"id", "name", "code", "description", "created_at"})
	if isAdmin {
		roleRows.AddRow(int64(1), "Admin", "admin", "", now)
	}
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code, r\.description, r\.created_at\s+FROM roles r`).
		WithArgs(userID).
		WillReturnRows(roleRows)

	posRows := sqlmock.NewRows([]string{"id", "code", "name", "description", "stage", "sort_order", "enabled"})
	for _, p := range positions {
		posRows.AddRow(p.ID, p.Code, p.Name, p.Description, p.Stage, p.SortOrder, p.Enabled)
	}
	mock.ExpectQuery(`FROM trade_user_positions up`).
		WithArgs(userID).
		WillReturnRows(posRows)
}

func floraMultiRolePositions() []model.TradePosition {
	return []model.TradePosition{
		{ID: 1, Code: "sales", Name: "业务员", Stage: model.TradeStageInquiry, SortOrder: 10, Enabled: true},
		{ID: 3, Code: "quotation", Name: "报价员", Stage: model.TradeStageQuotation, SortOrder: 30, Enabled: true},
		{ID: 5, Code: "warehouse", Name: "仓管员", Stage: model.TradeStageReceiving, SortOrder: 50, Enabled: true},
		{ID: 6, Code: "quality", Name: "质检员", Stage: model.TradeStageInspection, SortOrder: 60, Enabled: true},
		{ID: 7, Code: "packing", Name: "装箱员", Stage: model.TradeStagePacking, SortOrder: 70, Enabled: true},
		{ID: 8, Code: "forwarder", Name: "发往货代", Stage: model.TradeStageForwarder, SortOrder: 80, Enabled: true},
		{ID: 9, Code: "logistics", Name: "物流员", Stage: model.TradeStageShipment, SortOrder: 90, Enabled: true},
	}
}

func buyerPositions() []model.TradePosition {
	return []model.TradePosition{
		{ID: 2, Code: "sourcing", Name: "供应商询价", Stage: model.TradeStageSupplierQuote, SortOrder: 20, Enabled: true},
		{ID: 4, Code: "purchasing", Name: "采购员", Stage: model.TradeStagePurchase, SortOrder: 40, Enabled: true},
	}
}

func seedTestStageLookup(svc *TradeService, userID int64, positions []model.TradePosition) *tradeStageLookup {
	modules := model.AllTradeModules()
	lookup := &tradeStageLookup{
		svc:         svc,
		admins:      map[int64]tradeLookupBool{userID: {value: false}},
		positions:   map[string]tradeLookupPosition{},
		memberships: map[[2]int64]tradeLookupBool{},
		members:     map[int64]tradeLookupUserIDs{},
		modules:     &modules,
	}
	allStages := []model.TradePosition{
		{ID: 1, Code: "sales", Stage: model.TradeStageInquiry, Enabled: true},
		{ID: 2, Code: "sourcing", Stage: model.TradeStageSupplierQuote, Enabled: true},
		{ID: 3, Code: "quotation", Stage: model.TradeStageQuotation, Enabled: true},
		{ID: 4, Code: "purchasing", Stage: model.TradeStagePurchase, Enabled: true},
		{ID: 5, Code: "warehouse", Stage: model.TradeStageReceiving, Enabled: true},
		{ID: 6, Code: "quality", Stage: model.TradeStageInspection, Enabled: true},
		{ID: 7, Code: "packing", Stage: model.TradeStagePacking, Enabled: true},
		{ID: 8, Code: "forwarder", Stage: model.TradeStageForwarder, Enabled: true},
		{ID: 9, Code: "logistics", Stage: model.TradeStageShipment, Enabled: true},
		{ID: 10, Code: "manager", Stage: model.TradeStageCompleted, Enabled: true},
	}
	hasID := map[int64]bool{}
	for _, p := range positions {
		hasID[p.ID] = true
	}
	for i := range allStages {
		p := allStages[i]
		lookup.positions[p.Stage] = tradeLookupPosition{position: &p}
		lookup.memberships[[2]int64{userID, p.ID}] = tradeLookupBool{value: hasID[p.ID]}
		if hasID[p.ID] {
			lookup.members[p.ID] = tradeLookupUserIDs{userIDs: []int64{userID}}
		} else {
			lookup.members[p.ID] = tradeLookupUserIDs{userIDs: []int64{999}}
		}
	}
	return lookup
}

func newTestTradeServiceWithDB(t *testing.T) (*TradeService, sqlmock.Sqlmock, func()) {
	t.Helper()
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	mock.MatchExpectationsInOrder(false)
	userRepo := repo.NewUserRepo(db)
	permSvc := NewPermissionService(repo.NewPermissionRepo(db), userRepo, nil, nil, nil)
	svc := &TradeService{
		repo:      repo.NewTradeRepo(db),
		userRepo:  userRepo,
		permSvc:   permSvc,
		uploadSvc: &UploadService{fileURLSecret: "test-secret"},
	}
	svc.modulesCache.modules = model.AllTradeModules()
	svc.modulesCache.visibility = model.DefaultTradeOwnerVisibility()
	svc.modulesCache.loadedAt = time.Now()
	return svc, mock, func() { _ = db.Close() }
}

func tradeProcurementQuoteCols() []string {
	return []string{
		"id", "quote_code", "salesperson_id", "sp_full_or_user", "sp_username",
		"order_id", "order_no", "order_item_id", "supplier_quote_id",
		"sku", "product_name", "specification", "quantity", "unit",
		"supplier_id", "supplier_code", "supplier_name", "supplier_website_name", "supplier_link",
		"cost_currency", "cost_unit_price", "exchange_rate", "markup_percent",
		"profit_unit_cny", "profit_total_cny",
		"callable_currency", "callable_unit_price", "weight_kg", "moq", "lead_time_days",
		"valid_until", "internal_notes", "public_notes",
		"created_by", "cb_full_or_user", "cb_username",
		"updated_by", "created_at", "updated_at",
	}
}

func TestFormatTradeDisplayName(t *testing.T) {
	cases := []struct {
		username string
		hrName   string
		want     string
	}{
		{"flora", "王小芳", "王小芳"},
		{"flora", "", "Flora"},
		{"calara", "", "Calara"},
		{"admin", "", "管理员"},
		{"janice_wang", "", "janice_wang"},
		{"FloraChen", "", "FloraChen"},
		{"张三", "", "张三"},
		{"", "", ""},
	}
	for _, tc := range cases {
		if got := model.FormatTradeDisplayName(tc.username, tc.hrName); got != tc.want {
			t.Fatalf("FormatTradeDisplayName(%q, %q) = %q, want %q", tc.username, tc.hrName, got, tc.want)
		}
	}
}

func TestRBACZeroCostLeakage_SalesAndFloraMultiRole(t *testing.T) {
	roleCases := []struct {
		name      string
		userID    int64
		positions []model.TradePosition
	}{
		{
			name:   "pure_sales",
			userID: 10,
			positions: []model.TradePosition{
				{ID: 1, Code: "sales", Name: "业务员", Stage: model.TradeStageInquiry, SortOrder: 10, Enabled: true},
			},
		},
		{
			name:      "flora_sales_quotation_warehouse_qc_packing_forwarder_logistics",
			userID:    11,
			positions: floraMultiRolePositions(),
		},
		{
			name:   "calara_sales_warehouse_qc_packing_forwarder_logistics",
			userID: 12,
			positions: []model.TradePosition{
				{ID: 1, Code: "sales", Name: "业务员", Stage: model.TradeStageInquiry, SortOrder: 10, Enabled: true},
				{ID: 5, Code: "warehouse", Name: "仓管员", Stage: model.TradeStageReceiving, SortOrder: 50, Enabled: true},
				{ID: 6, Code: "quality", Name: "质检员", Stage: model.TradeStageInspection, SortOrder: 60, Enabled: true},
				{ID: 7, Code: "packing", Name: "装箱员", Stage: model.TradeStagePacking, SortOrder: 70, Enabled: true},
				{ID: 8, Code: "forwarder", Name: "发往货代", Stage: model.TradeStageForwarder, SortOrder: 80, Enabled: true},
				{ID: 9, Code: "logistics", Name: "物流员", Stage: model.TradeStageShipment, SortOrder: 90, Enabled: true},
			},
		},
	}

	for _, tc := range roleCases {
		t.Run(tc.name, func(t *testing.T) {
			svc, mock, cleanup := newTestTradeServiceWithDB(t)
			defer cleanup()

			// 1. ListProcurementQuotes -> 403
			mockUserRolesAndPositions(mock, tc.userID, false, tc.positions)
			if _, err := svc.ListProcurementQuotes(tc.userID, model.TradeProcurementQuoteFilter{}); !errors.Is(err, ErrTradeProcurementQuoteForbidden) {
				t.Fatalf("ListProcurementQuotes: expected ErrTradeProcurementQuoteForbidden, got %v", err)
			}

			// 2. CreateProcurementQuote -> 403
			mockUserRolesAndPositions(mock, tc.userID, false, tc.positions)
			if _, err := svc.CreateProcurementQuote(tc.userID, &model.SaveTradeProcurementQuoteRequest{
				SalespersonID: tc.userID, SKU: "6ES7214", CostUnitPrice: 500, CallableUnitPrice: 120,
			}); !errors.Is(err, ErrTradeProcurementQuoteForbidden) {
				t.Fatalf("CreateProcurementQuote: expected ErrTradeProcurementQuoteForbidden, got %v", err)
			}

			// 3. DeleteProcurementQuote -> 403
			mockUserRolesAndPositions(mock, tc.userID, false, tc.positions)
			if err := svc.DeleteProcurementQuote(tc.userID, 1); !errors.Is(err, ErrTradeProcurementQuoteForbidden) {
				t.Fatalf("DeleteProcurementQuote: expected ErrTradeProcurementQuoteForbidden, got %v", err)
			}

			// 4. ListSupplierQuoteHistory -> 403
			mockUserRolesAndPositions(mock, tc.userID, false, tc.positions)
			if _, err := svc.ListSupplierQuoteHistory(tc.userID, "6ES7", 0, 20); !errors.Is(err, ErrTradeSupplierHistoryForbidden) {
				t.Fatalf("ListSupplierQuoteHistory: expected ErrTradeSupplierHistoryForbidden, got %v", err)
			}

			// 5. redactTradeOrder MUST strip supplier cost, supplier name, website name, link, supplier quotes & profit
			mockUserRolesAndPositions(mock, tc.userID, false, tc.positions)
			access, err := svc.loadTradeUserAccess(tc.userID)
			if err != nil {
				t.Fatalf("loadTradeUserAccess: %v", err)
			}
			access.stageLookup = seedTestStageLookup(svc, tc.userID, tc.positions)
			if access.profile.CanViewSupplierPricing || access.profile.CanViewSuppliers || access.profile.CanViewProfit {
				t.Fatalf("restricted role has forbidden pricing profile flags: %+v", access.profile)
			}
			order := &model.TradeOrder{
				ID:      77,
				OwnerID: tc.userID,
				Stage:   model.TradeStageQuotation,
				Items: []model.TradeOrderItem{{
					ID:                  1,
					SKU:                 "6ES7214-1AG40",
					QuotedPrice:         220,
					WeightKG:            1.8,
					SupplierName:        "深圳秘密工厂",
					SupplierWebsiteName: "淘宝",
					SupplierLink:        "https://item.taobao.com/item.htm?id=99999",
					PurchaseCurrency:    "CNY",
					PurchasePrice:       850,
				}},
				SupplierQuotes: []model.TradeSupplierQuote{{
					ID:                  10,
					SupplierName:        "深圳秘密工厂",
					SupplierWebsiteName: "1688",
					SupplierLink:        "https://detail.1688.com/offer/123.html",
					UnitPrice:           850,
					MarkupPercent:       35,
					ProfitUnitCNY:       400,
				}},
				ProfitSummary: &model.TradeProfitSummary{},
			}
			if err := svc.redactTradeOrder(tc.userID, order, access); err != nil {
				t.Fatalf("redactTradeOrder: %v", err)
			}
			it := order.Items[0]
			if it.PurchasePrice != 0 || it.PurchaseCurrency != "" || it.SupplierName != "" || it.SupplierWebsiteName != "" || it.SupplierLink != "" {
				t.Fatalf("redactTradeOrder leaked supplier/cost fields to %s: %+v", tc.name, it)
			}
			if it.QuotedPrice != 220 || it.WeightKG != 1.8 {
				t.Fatalf("redactTradeOrder stripped allowed callable price/weight: %+v", it)
			}
			if len(order.SupplierQuotes) != 0 || order.SupplierQuoteCount != 0 || order.ProfitSummary != nil {
				t.Fatalf("redactTradeOrder leaked supplier quotes or profit to %s", tc.name)
			}
			if err := mock.ExpectationsWereMet(); err != nil {
				t.Fatalf("unmet expectations: %v", err)
			}
		})
	}
}

func TestCallableQuoteJSONHasZeroCostOrSupplierKeys(t *testing.T) {
	now := time.Now().UTC()
	dto := model.TradeCallableQuote{
		ID:                42,
		QuoteCode:         "PQ-20261226-000042",
		SalespersonID:     11,
		SalespersonName:   "Flora",
		SKU:               "6ES7214-1AG40",
		ProductName:       "Siemens PLC",
		Quantity:          2,
		Unit:              "件",
		CallableCurrency:  "USD",
		CallableUnitPrice: 225.5,
		WeightKG:          1.8,
		MOQ:               1,
		LeadTimeDays:      5,
		PublicNotes:       "原装全新",
		Images: []model.TradeProcurementQuoteImage{{
			ID:           1,
			AttachmentID: 501,
			Filename:     "plc.jpg",
			URL:          "/api/files/501/content",
		}},
		CreatedAt: now,
		UpdatedAt: now,
	}
	raw, err := json.Marshal(dto)
	if err != nil {
		t.Fatalf("json.Marshal: %v", err)
	}
	var obj map[string]any
	if err := json.Unmarshal(raw, &obj); err != nil {
		t.Fatalf("json.Unmarshal: %v", err)
	}
	forbidden := []string{
		"cost_unit_price", "cost_currency", "purchase_price", "purchase_currency",
		"supplier_id", "supplier_name", "supplier_code", "supplier_website_name",
		"supplier_link", "taobao_link", "exchange_rate", "markup_percent",
		"profit_unit_cny", "profit_total_cny", "internal_notes",
	}
	for _, key := range forbidden {
		if _, exists := obj[key]; exists {
			t.Fatalf("TradeCallableQuote JSON must NEVER contain key %q, got %s", key, string(raw))
		}
	}
}

func TestCallableQuotes_ForcesSalespersonScopeAndAttachmentAuth(t *testing.T) {
	svc, mock, cleanup := newTestTradeServiceWithDB(t)
	defer cleanup()

	now := time.Now().UTC().Truncate(time.Second)
	floraID := int64(11)
	otherSalesID := int64(99)

	// Flora calls ListCallableQuotes trying to pass salesperson_id=99 -> MUST force $1 = 11!
	mockUserRolesAndPositions(mock, floraID, false, floraMultiRolePositions())
	mock.ExpectQuery(`FROM trade_procurement_quotes q`).
		WithArgs(floraID, int64(0), "", 300).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "quote_code", "salesperson_id", "sp_full_or_user", "sp_username",
			"sku", "product_name", "specification", "quantity", "unit",
			"callable_currency", "callable_unit_price", "weight_kg", "moq", "lead_time_days",
			"valid_until", "public_notes", "order_id", "order_no",
			"created_at", "updated_at",
		}).AddRow(
			int64(7), "PQ-20261226-000007", floraID, "王小芳", "flora",
			"6ES7214", "Siemens PLC", "24V", 2.0, "件",
			"USD", 220.0, 1.8, 1, 5,
			nil, "现货", nil, "",
			now, now,
		))
	mock.ExpectQuery(`FROM trade_procurement_quote_images i\s+JOIN attachments a`).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "procurement_quote_id", "attachment_id", "content_hash", "filename",
			"caption", "sort_order", "uploaded_by", "created_at",
		}).AddRow(int64(1), int64(7), int64(501), "hash501", "plc.jpg", "", 0, int64(20), now))

	quotes, err := svc.ListCallableQuotes(floraID, "", otherSalesID, 0, 0)
	if err != nil {
		t.Fatalf("ListCallableQuotes: %v", err)
	}
	if len(quotes) != 1 || quotes[0].SalespersonName != "王小芳" || quotes[0].CallableUnitPrice != 220.0 || quotes[0].WeightKG != 1.8 || len(quotes[0].Images) != 1 {
		t.Fatalf("unexpected callable quote response: %+v", quotes)
	}

	// Attachment authorization on trade_procurement_quote_images:
	// Flora (assigned salesperson=11) -> allowed=true; Other sales (99) -> allowed=false!
	expectNotReferencedElsewhere := func(attID int64) {
		mock.ExpectQuery(`FROM trade_item_images`).WithArgs(attID).WillReturnRows(sqlmock.NewRows([]string{"order_id"}))
		mock.ExpectQuery(`FROM trade_inspection_photos`).WithArgs(attID).WillReturnRows(sqlmock.NewRows([]string{"order_id"}))
		mock.ExpectQuery(`FROM trade_customer_payment_proofs`).WithArgs(attID).WillReturnRows(sqlmock.NewRows([]string{"order_id"}))
		mock.ExpectQuery(`FROM trade_customer_quote_rounds`).WithArgs(attID).WillReturnRows(sqlmock.NewRows([]string{"order_id"}))
	}

	// 1. Assigned salesperson (flora=11) -> allowed
	expectNotReferencedElsewhere(501)
	mock.ExpectQuery(`FROM trade_procurement_quote_images i\s+JOIN trade_procurement_quotes q`).
		WithArgs(int64(501)).
		WillReturnRows(sqlmock.NewRows([]string{"id", "salesperson_id", "created_by"}).AddRow(int64(7), floraID, int64(20)))
	mockUserRolesAndPositions(mock, floraID, false, floraMultiRolePositions())
	managed, allowed, err := svc.AuthorizeTradeAttachment(floraID, 501)
	if err != nil || !managed || !allowed {
		t.Fatalf("expected assigned salesperson to view procurement quote image, got managed=%v allowed=%v err=%v", managed, allowed, err)
	}

	// 2. Unrelated salesperson (99) -> DENIED (managed=true, allowed=false)
	expectNotReferencedElsewhere(501)
	mock.ExpectQuery(`FROM trade_procurement_quote_images i\s+JOIN trade_procurement_quotes q`).
		WithArgs(int64(501)).
		WillReturnRows(sqlmock.NewRows([]string{"id", "salesperson_id", "created_by"}).AddRow(int64(7), floraID, int64(20)))
	mockUserRolesAndPositions(mock, otherSalesID, false, []model.TradePosition{
		{ID: 1, Code: "sales", Name: "业务员", Stage: model.TradeStageInquiry, SortOrder: 10, Enabled: true},
	})
	managed, allowed, err = svc.AuthorizeTradeAttachment(otherSalesID, 501)
	if err != nil || !managed || allowed {
		t.Fatalf("expected unrelated salesperson to be denied procurement quote image, got managed=%v allowed=%v err=%v", managed, allowed, err)
	}

	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestPrepareOrderItemsWithCallableQuotes_OwnershipAndServerSideCost(t *testing.T) {
	svc, mock, cleanup := newTestTradeServiceWithDB(t)
	defer cleanup()

	now := time.Now().UTC().Truncate(time.Second)
	floraID := int64(11)
	otherSalesID := int64(99)
	quoteID := int64(55)

	mockUserRolesAndPositions(mock, floraID, false, floraMultiRolePositions())
	floraAccess, err := svc.loadTradeUserAccess(floraID)
	if err != nil {
		t.Fatalf("loadTradeUserAccess: %v", err)
	}
	floraAccess.stageLookup = seedTestStageLookup(svc, floraID, floraMultiRolePositions())

	// Case 1: Flora invokes her OWN callable quote -> fills price, weight, images, AND server-side cost
	mock.ExpectQuery(`FROM trade_procurement_quotes q`).
		WithArgs(quoteID).
		WillReturnRows(sqlmock.NewRows(tradeProcurementQuoteCols()).AddRow(
			quoteID, "PQ-20261226-000055", floraID, "flora", "flora",
			nil, "", nil, nil,
			"6ES7214-1AG40", "Siemens PLC", "24V", 1.0, "件",
			int64(3), "SUP-001", "深圳大厂", "淘宝", "https://item.taobao.com/item.htm?id=123",
			"CNY", 900.0, 7.2, 30.0,
			270.0, 270.0,
			"USD", 162.5, 2.35, 1, 3,
			nil, "老板底价", "现货",
			int64(20), "buyer", "buyer",
			int64(20), now, now,
		))
	mock.ExpectQuery(`FROM trade_procurement_quote_images i\s+JOIN attachments a`).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "procurement_quote_id", "attachment_id", "content_hash", "filename",
			"caption", "sort_order", "uploaded_by", "created_at",
		}).AddRow(int64(1), quoteID, int64(801), "hash801", "plc.jpg", "", 0, int64(20), now))

	items, extraImgs, err := svc.prepareOrderItemsWithCallableQuotes(floraID, floraAccess, []model.CreateTradeOrderItemRequest{{
		Quantity:              3,
		SourceCallableQuoteID: &quoteID,
	}})
	if err != nil {
		t.Fatalf("prepareOrderItemsWithCallableQuotes (own) failed: %v", err)
	}
	if len(items) != 1 || items[0].SKU != "6ES7214-1AG40" || items[0].QuotedPrice != 162.5 || items[0].WeightKG != 2.35 {
		t.Fatalf("callable quote auto-fill wrong: %+v", items)
	}
	if items[0].PurchasePrice != 900.0 || items[0].SupplierWebsiteName != "淘宝" || items[0].SupplierLink != "https://item.taobao.com/item.htm?id=123" {
		t.Fatalf("expected server-side internal cost metadata preserved before redaction: %+v", items[0])
	}
	if len(extraImgs[0]) != 1 || extraImgs[0][0] != 801 {
		t.Fatalf("expected procurement quote image attachment 801 copied, got %+v", extraImgs)
	}
	// When returned to Flora through redactTradeOrder, ALL cost/supplier/website/link fields MUST be scrubbed!
	ord := &model.TradeOrder{ID: 1, OwnerID: floraID, Stage: model.TradeStageInquiry, Items: items}
	if err := svc.redactTradeOrder(floraID, ord, floraAccess); err != nil {
		t.Fatalf("redactTradeOrder: %v", err)
	}
	if ord.Items[0].PurchasePrice != 0 || ord.Items[0].SupplierName != "" || ord.Items[0].SupplierWebsiteName != "" || ord.Items[0].SupplierLink != "" {
		t.Fatalf("sales response leaked cost/supplier from invoked callable quote: %+v", ord.Items[0])
	}
	if ord.Items[0].QuotedPrice != 162.5 || ord.Items[0].WeightKG != 2.35 {
		t.Fatalf("sales response lost callable price or weight: %+v", ord.Items[0])
	}

	// Case 2: Flora tries to invoke another salesperson's (99) callable quote -> 403!
	otherQuoteID := int64(56)
	mock.ExpectQuery(`FROM trade_procurement_quotes q`).
		WithArgs(otherQuoteID).
		WillReturnRows(sqlmock.NewRows(tradeProcurementQuoteCols()).AddRow(
			otherQuoteID, "PQ-20261226-000056", otherSalesID, "calara", "calara",
			nil, "", nil, nil,
			"OTHER-SKU", "Other Part", "", 1.0, "件",
			nil, "", "厂B", "1688", "https://detail.1688.com/offer/2.html",
			"CNY", 500.0, 7.2, 20.0,
			100.0, 100.0,
			"USD", 83.33, 0.5, 1, 2,
			nil, "", "",
			int64(20), "buyer", "buyer",
			int64(20), now, now,
		))
	if _, _, err := svc.prepareOrderItemsWithCallableQuotes(floraID, floraAccess, []model.CreateTradeOrderItemRequest{{
		Quantity:              1,
		SourceCallableQuoteID: &otherQuoteID,
	}}); !errors.Is(err, ErrTradeCallableQuoteForbidden) {
		t.Fatalf("expected ErrTradeCallableQuoteForbidden when invoking another salesperson's quote, got %v", err)
	}

	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestUpdateOrderOwner_ProcurementQuoteStageOnly(t *testing.T) {
	svc, mock, cleanup := newTestTradeServiceWithDB(t)
	defer cleanup()

	now := time.Now().UTC().Truncate(time.Second)
	buyerID := int64(20)
	targetSalesID := int64(11)

	orderCols := []string{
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
		"item_count", "sku_preview",
		"stage_updated_at", "created_at", "updated_at",
		"deal_date", "settlement_month", "shipping_address", "import_key",
		"ordoro_order_number", "ordoro_account_user_id", "sku_label_scene",
		"followup_status", "next_followup_at", "last_followup_at",
		"last_followup_note", "followup_count", "lost_reason",
		"supplier_quote_count", "customer_quote_count",
	}
	orderRow := func(id int64, stage string) *sqlmock.Rows {
		return sqlmock.NewRows(orderCols).AddRow(
			id, "FT-20261226-000001", int64(5), "Client", "", "",
			int64(10), "janice", "Quote", stage, "normal",
			now, nil, nil, "USD", "",
			"USA", "", "", "", 0.0,
			0.0, 7.2, "customer_forwarder", 0.0,
			"CNY", 0.0, 1.0, "",
			false, "", "", "",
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
			int64(1), "SKU-1",
			now, now, now,
			nil, "2026-12", "", "",
			"", nil, []byte(`null`),
			"", nil, nil,
			"", 0, "",
			0, 0,
		)
	}

	// 1. Procurement trying to change owner on a confirmed post-deal order (`purchase`) -> 403!
	mockUserRolesAndPositions(mock, buyerID, false, buyerPositions())
	mock.ExpectQuery(`FROM \(SELECT \* FROM trade_orders WHERE deleted_at IS NULL\) o\s+JOIN trade_customers c`).
		WithArgs(int64(101), true, buyerID).
		WillReturnRows(orderRow(101, model.TradeStagePurchase))
	if _, err := svc.UpdateOrderOwner(buyerID, 101, targetSalesID); !errors.Is(err, ErrTradeProcurementForbidden) {
		t.Fatalf("buyer should be blocked from changing owner on post-deal purchase order, got %v", err)
	}

	// 2. Sales (Flora) trying to change owner on quote stage -> 403!
	mockUserRolesAndPositions(mock, targetSalesID, false, floraMultiRolePositions())
	mock.ExpectQuery(`FROM \(SELECT \* FROM trade_orders WHERE deleted_at IS NULL\) o\s+JOIN trade_customers c`).
		WithArgs(int64(102), true, targetSalesID).
		WillReturnRows(orderRow(102, model.TradeStageSupplierQuote))
	if _, err := svc.UpdateOrderOwner(targetSalesID, 102, 10); !errors.Is(err, ErrTradeProcurementForbidden) {
		t.Fatalf("sales should be blocked from changing owner, got %v", err)
	}

	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestCustomerPoolFilteringAndBuyerProfitRedaction(t *testing.T) {
	svc, mock, cleanup := newTestTradeServiceWithDB(t)
	defer cleanup()

	now := time.Now().UTC().Truncate(time.Second)
	adminID := int64(1)
	salesID := int64(11)
	buyerID := int64(20)

	// 1. Admin listing default cooperating customers passes $4="cooperating"
	mockUserRolesAndPositions(mock, adminID, true, nil)
	mock.ExpectQuery(`FROM trade_customers c`).
		WithArgs(true, adminID, "", "cooperating", int64(0)).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "customer_code", "owner_id", "owner_name", "name", "company_name",
			"country", "region", "contact_name", "email", "phone", "source", "status",
			"cooperation_stage", "first_order_at",
			"customer_level", "whatsapp_account_id", "whatsapp_chat_id", "whatsapp_chat_name",
			"avatar_url", "channel_id", "tags", "notes", "order_count", "open_order_count",
			"confirmed_order_count", "quote_count",
			"created_at", "updated_at",
		}).AddRow(
			int64(5), "CUS-000005", salesID, "flora", "Coop Client", "Coop LLC",
			"USA", "", "Bob", "bob@example.com", "123", "manual", "active",
			"cooperating", now,
			"A", nil, "", "", "", nil, []byte(`[]`), "", int64(2), int64(1),
			int64(2), int64(0),
			now, now,
		))
	mock.ExpectQuery(`FROM trade_customer_credit_entries`).
		WillReturnRows(sqlmock.NewRows([]string{"customer_id", "cur", "balance"}))

	cooperating, err := svc.ListCustomersFiltered(adminID, model.TradeCustomerFilter{
		CooperationStage: model.TradeCustomerCooperationCooperating,
	})
	if err != nil {
		t.Fatalf("ListCustomersFiltered cooperating: %v", err)
	}
	if len(cooperating) != 1 || cooperating[0].CooperationStage != "cooperating" || cooperating[0].OwnerName != "Flora" {
		t.Fatalf("unexpected cooperating customers: %+v", cooperating)
	}

	// 2. Sales listing unconverted customers forces owner_id = salesID
	mockUserRolesAndPositions(mock, salesID, false, floraMultiRolePositions())
	mock.ExpectQuery(`FROM trade_customers c`).
		WithArgs(false, salesID, "", "unconverted", salesID).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "customer_code", "owner_id", "owner_name", "name", "company_name",
			"country", "region", "contact_name", "email", "phone", "source", "status",
			"cooperation_stage", "first_order_at",
			"customer_level", "whatsapp_account_id", "whatsapp_chat_id", "whatsapp_chat_name",
			"avatar_url", "channel_id", "tags", "notes", "order_count", "open_order_count",
			"confirmed_order_count", "quote_count",
			"created_at", "updated_at",
		}).AddRow(
			int64(6), "CUS-000006", salesID, "flora", "Quote Only Lead", "",
			"DE", "", "Hans", "", "", "manual", "lead",
			"unconverted", nil,
			"B", nil, "", "", "", nil, []byte(`[]`), "", int64(1), int64(1),
			int64(0), int64(1),
			now, now,
		))
	mock.ExpectQuery(`FROM trade_customer_credit_entries`).
		WillReturnRows(sqlmock.NewRows([]string{"customer_id", "cur", "balance"}))

	unconverted, err := svc.ListCustomersFiltered(salesID, model.TradeCustomerFilter{
		CooperationStage: model.TradeCustomerCooperationUnconverted,
		OwnerID:          999, // must be ignored & overridden with salesID!
	})
	if err != nil {
		t.Fatalf("ListCustomersFiltered unconverted: %v", err)
	}
	if len(unconverted) != 1 || unconverted[0].CooperationStage != "unconverted" || unconverted[0].QuoteCount != 1 || unconverted[0].ConfirmedOrderCount != 0 {
		t.Fatalf("unexpected unconverted customers: %+v", unconverted)
	}

	// 3. Dedicated buyer listing procurement quotes sees cost/supplier/website/link/callable price
	//    while markup_percent and profit_unit_cny/profit_total_cny are scrubbed to 0!
	mockUserRolesAndPositions(mock, buyerID, false, buyerPositions())
	mock.ExpectQuery(`FROM trade_procurement_quotes q`).
		WithArgs(int64(0), int64(0), int64(0), "", "", 300).
		WillReturnRows(sqlmock.NewRows(tradeProcurementQuoteCols()).AddRow(
			int64(9), "PQ-20261226-000009", salesID, "王小芳", "flora",
			nil, "", nil, nil,
			"6ES7214", "Siemens PLC", "", 2.0, "件",
			int64(3), "SUP-001", "华强工控", "淘宝", "https://item.taobao.com/item.htm?id=777",
			"CNY", 800.0, 7.2, 25.0,
			200.0, 400.0,
			"USD", 138.89, 1.5, 1, 3,
			nil, "含税", "现货",
			buyerID, "buyer_wang", "buyer_wang",
			buyerID, now, now,
		))
	mock.ExpectQuery(`FROM trade_procurement_quote_images i\s+JOIN attachments a`).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "procurement_quote_id", "attachment_id", "content_hash", "filename",
			"caption", "sort_order", "uploaded_by", "created_at",
		}))

	pqs, err := svc.ListProcurementQuotes(buyerID, model.TradeProcurementQuoteFilter{})
	if err != nil {
		t.Fatalf("ListProcurementQuotes for buyer: %v", err)
	}
	if len(pqs) != 1 {
		t.Fatalf("expected 1 procurement quote, got %d", len(pqs))
	}
	pq := pqs[0]
	if pq.CostUnitPrice != 800.0 || pq.SupplierWebsiteName != "淘宝" || pq.SupplierLink != "https://item.taobao.com/item.htm?id=777" || pq.CallableUnitPrice != 138.89 || pq.SalespersonName != "王小芳" {
		t.Fatalf("buyer missing expected procurement quote fields: %+v", pq)
	}
	if pq.MarkupPercent != 0 || pq.ProfitUnitCNY != 0 || pq.ProfitTotalCNY != 0 {
		t.Fatalf("buyer leaked profit/markup fields: %+v", pq)
	}

	// 4. Reject unsafe javascript: supplier link in procurement quote creation
	mockUserRolesAndPositions(mock, buyerID, false, buyerPositions())
	mock.ExpectQuery(`SELECT id, username, email, password, avatar, status, created_at, updated_at FROM users WHERE id = \$1`).
		WithArgs(salesID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "username", "email", "password", "avatar", "status", "created_at", "updated_at"}).
			AddRow(salesID, "flora", "flora@example.com", "hash", "", 1, now, now))
	if _, err := svc.CreateProcurementQuote(buyerID, &model.SaveTradeProcurementQuoteRequest{
		SalespersonID: salesID,
		SKU:           "TEST-1",
		SupplierLink:  "javascript:alert(1)",
	}); err == nil || !strings.Contains(err.Error(), "http://") {
		t.Fatalf("expected unsafe link rejection, got %v", err)
	}

	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestUpdateOrderPricing_CallableQuoteCarryOverPhotosAndRBAC(t *testing.T) {
	now := time.Now().UTC().Truncate(time.Second)
	adminID := int64(1)
	floraID := int64(11)
	otherSalesID := int64(99)
	orderID := int64(500)
	existingItemID := int64(601)
	newItemID := int64(602)
	ownQuoteID := int64(71)
	otherQuoteID := int64(72)

	orderCols := []string{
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
		"item_count", "sku_preview",
		"stage_updated_at", "created_at", "updated_at",
		"deal_date", "settlement_month", "shipping_address", "import_key",
		"ordoro_order_number", "ordoro_account_user_id", "sku_label_scene",
		"followup_status", "next_followup_at", "last_followup_at",
		"last_followup_note", "followup_count", "lost_reason",
		"supplier_quote_count", "customer_quote_count",
	}
	makeOrderRow := func(ownerID int64) *sqlmock.Rows {
		return sqlmock.NewRows(orderCols).AddRow(
			orderID, "FT-20261226-000500", int64(5), "Client", "", "",
			ownerID, "flora", "Order", model.TradeStagePurchase, "normal",
			now, nil, nil, "USD", "",
			"USA", "", "T/T", "T/T", 100.0,
			100.0, 7.2, "customer_forwarder", 0.0,
			"CNY", 0.0, 1.0, "",
			false, "", "", "",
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
			int64(1), "OLD-SKU",
			now, now, now,
			now, "2026-12", "", "",
			"", nil, []byte(`null`),
			"", nil, nil,
			"", 0, "",
			0, 0,
		)
	}
	itemCols := []string{
		"id", "order_id", "line_no", "sku", "product_name", "description", "specification", "quantity",
		"unit", "target_price", "quoted_price", "supplier_name", "supplier_website_name", "supplier_link", "purchase_currency", "purchase_price",
		"weight_kg", "received_quantity", "accepted_quantity", "packed_quantity", "carton_count", "hs_code",
		"gross_weight", "net_weight", "status", "workflow_data", "freight_amount",
		"cancelled_quantity", "cancel_settlement", "cancel_freight_refund", "cancel_reason",
		"created_at", "updated_at",
	}

	// Subtest 1: Salesperson passing ANOTHER salesperson's callable quote (both new & existing lines) -> 403!
	t.Run("cross_salesperson_callable_quote_rejected_403", func(t *testing.T) {
		for _, itemID := range []int64{0, existingItemID} {
			svc, mock, cleanup := newTestTradeServiceWithDB(t)
			svc.uploadSvc = nil

			mockUserRolesAndPositions(mock, floraID, false, floraMultiRolePositions())
			mock.ExpectQuery(`FROM \(SELECT \* FROM trade_orders WHERE deleted_at IS NULL\) o\s+JOIN trade_customers c`).
				WithArgs(orderID, true, floraID).
				WillReturnRows(makeOrderRow(floraID))
			// orderAccessForUser (with stageLookup seeded) queries positions & membership
			for _, stagePos := range []struct {
				id    int64
				code  string
				name  string
				stage string
				has   bool
			}{
				{4, "purchasing", "采购员", model.TradeStagePurchase, false},
				{6, "quality", "质检员", model.TradeStageInspection, true},
				{7, "packing", "装箱员", model.TradeStagePacking, true},
				{9, "manager", "业务负责人", model.TradeStageCompleted, false},
			} {
				mock.ExpectQuery(`FROM trade_positions WHERE stage=\$1`).
					WithArgs(stagePos.stage).
					WillReturnRows(sqlmock.NewRows([]string{"id", "code", "name", "description", "stage", "sort_order", "enabled"}).
						AddRow(stagePos.id, stagePos.code, stagePos.name, "", stagePos.stage, 10, true))
				mock.ExpectQuery(`SELECT EXISTS\(SELECT 1 FROM trade_user_positions`).
					WithArgs(floraID, stagePos.id).
					WillReturnRows(sqlmock.NewRows([]string{"exists"}).AddRow(stagePos.has))
				if !stagePos.has {
					mock.ExpectQuery(`SELECT u\.id FROM trade_user_positions up JOIN users u`).
						WithArgs(stagePos.id).
						WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(20)))
				}
			}
			mock.ExpectQuery(`FROM trade_order_items WHERE order_id = \$1`).
				WithArgs(orderID).
				WillReturnRows(sqlmock.NewRows(itemCols).AddRow(
					existingItemID, orderID, 1, "OLD-SKU", "Old Part", "", "", 1.0,
					"件", 100.0, 100.0, "", "", "", "CNY", 0.0,
					0.0, 0.0, 0.0, 0.0, 0, "",
					0.0, 0.0, "客户确认", []byte(`{}`), 0.0,
					0.0, "", 0.0, "", now, now,
				))
			mock.ExpectQuery(`FROM trade_procurement_quotes q`).
				WithArgs(otherQuoteID).
				WillReturnRows(sqlmock.NewRows(tradeProcurementQuoteCols()).AddRow(
					otherQuoteID, "PQ-20261226-000072", otherSalesID, "calara", "calara",
					nil, "", nil, nil,
					"SECRET-SKU", "Secret Part", "", 1.0, "件",
					nil, "", "厂B", "1688", "https://detail.1688.com/offer/2.html",
					"CNY", 500.0, 7.2, 20.0,
					100.0, 100.0,
					"USD", 85.0, 0.9, 1, 2,
					nil, "", "",
					int64(20), "buyer", "buyer",
					int64(20), now, now,
				))

			_, err := svc.UpdateOrderPricing(floraID, orderID, &model.UpdateTradeOrderPricingRequest{
				Items: []model.TradeOrderPricingItem{{
					OrderItemID:           itemID,
					SKU:                   "SECRET-SKU",
					Quantity:              1,
					SalesPrice:            85.0,
					SourceCallableQuoteID: &otherQuoteID,
				}},
			})
			cleanup()
			if !errors.Is(err, ErrTradeCallableQuoteForbidden) {
				t.Fatalf("itemID=%d: expected ErrTradeCallableQuoteForbidden, got %v", itemID, err)
			}
		}
	})

	// Subtest 2: Admin adding a new line via SourceCallableQuoteID copies photos + carries over & preserves server-side cost/supplier/website/link!
	t.Run("new_line_callable_quote_copies_photo_and_preserves_cost_in_db", func(t *testing.T) {
		svc, mock, cleanup := newTestTradeServiceWithDB(t)
		defer cleanup()
		svc.uploadSvc = nil

		mockUserRolesAndPositions(mock, adminID, true, nil)
		mock.ExpectQuery(`FROM \(SELECT \* FROM trade_orders WHERE deleted_at IS NULL\) o\s+JOIN trade_customers c`).
			WithArgs(orderID, true, adminID).
			WillReturnRows(makeOrderRow(floraID))
		// Initial ListOrderItems
		mock.ExpectQuery(`FROM trade_order_items WHERE order_id = \$1`).
			WithArgs(orderID).
			WillReturnRows(sqlmock.NewRows(itemCols).AddRow(
				existingItemID, orderID, 1, "OLD-SKU", "Old Part", "", "", 1.0,
				"件", 100.0, 100.0, "", "", "", "CNY", 0.0,
				0.0, 0.0, 0.0, 0.0, 0, "",
				0.0, 0.0, "客户确认", []byte(`{}`), 0.0,
				0.0, "", 0.0, "", now, now,
			))
		// prepareOrderItemsWithCallableQuotes fetches quote + images
		mock.ExpectQuery(`FROM trade_procurement_quotes q`).
			WithArgs(ownQuoteID).
			WillReturnRows(sqlmock.NewRows(tradeProcurementQuoteCols()).AddRow(
				ownQuoteID, "PQ-20261226-000071", floraID, "flora", "flora",
				nil, "", nil, nil,
				"6ES7214-1AG40", "Siemens PLC", "24V", 1.0, "件",
				int64(3), "SUP-001", "深圳大厂", "淘宝", "https://item.taobao.com/item.htm?id=123",
				"CNY", 900.0, 7.2, 30.0,
				270.0, 270.0,
				"USD", 162.5, 2.35, 1, 3,
				nil, "老板底价", "现货",
				int64(20), "buyer", "buyer",
				int64(20), now, now,
			))
		mock.ExpectQuery(`FROM trade_procurement_quote_images i\s+JOIN attachments a`).
			WillReturnRows(sqlmock.NewRows([]string{
				"id", "procurement_quote_id", "attachment_id", "content_hash", "filename",
				"caption", "sort_order", "uploaded_by", "created_at",
			}).AddRow(int64(1), ownQuoteID, int64(801), "hash801", "plc.jpg", "", 0, int64(20), now))

		// AddOrderItems MUST insert carried-over cost/supplier/website/link/weight/quoted_price!
		mock.ExpectBegin()
		mock.ExpectQuery(`SELECT id FROM trade_orders WHERE id=\$1 AND deleted_at IS NULL FOR UPDATE`).
			WithArgs(orderID).
			WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(orderID))
		mock.ExpectQuery(`SELECT COALESCE\(MAX\(line_no\),0\)\+1 FROM trade_order_items WHERE order_id=\$1`).
			WithArgs(orderID).
			WillReturnRows(sqlmock.NewRows([]string{"next"}).AddRow(2))
		mock.ExpectQuery(`INSERT INTO trade_order_items`).
			WithArgs(
				orderID, 2, "6ES7214-1AG40", "Siemens PLC", "", "24V", 2.0, "件", 162.5,
				162.5, "深圳大厂", "淘宝", "https://item.taobao.com/item.htm?id=123",
				"CNY", 900.0, 2.35, sqlmock.AnyArg(),
			).
			WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(newItemID))
		mock.ExpectExec(`UPDATE trade_orders SET updated_at=\$2`).
			WithArgs(orderID, sqlmock.AnyArg()).
			WillReturnResult(sqlmock.NewResult(0, 1))
		mock.ExpectCommit()

		// attachRequestedItemImagesWithExtra copies attachment 801 into trade_item_images + trade_inspection_photos!
		mock.ExpectQuery(`FROM \(SELECT \* FROM trade_orders WHERE deleted_at IS NULL\) o\s+JOIN trade_customers c`).
			WithArgs(orderID, true, adminID).
			WillReturnRows(makeOrderRow(floraID))
		mock.ExpectBegin()
		mock.ExpectExec(`INSERT INTO trade_item_images`).
			WithArgs(orderID, newItemID, int64(801), adminID).
			WillReturnResult(sqlmock.NewResult(1, 1))
		mock.ExpectExec(`INSERT INTO trade_inspection_photos`).
			WithArgs(orderID, newItemID, int64(801), adminID, (*int64)(nil), "").
			WillReturnResult(sqlmock.NewResult(1, 1))
		mock.ExpectCommit()

		// Reload ListOrderItems after add
		mock.ExpectQuery(`FROM trade_order_items WHERE order_id = \$1`).
			WithArgs(orderID).
			WillReturnRows(sqlmock.NewRows(itemCols).
				AddRow(
					existingItemID, orderID, 1, "OLD-SKU", "Old Part", "", "", 1.0,
					"件", 100.0, 100.0, "", "", "", "CNY", 0.0,
					0.0, 0.0, 0.0, 0.0, 0, "",
					0.0, 0.0, "客户确认", []byte(`{}`), 0.0,
					0.0, "", 0.0, "", now, now,
				).
				AddRow(
					newItemID, orderID, 2, "6ES7214-1AG40", "Siemens PLC", "", "24V", 2.0,
					"件", 162.5, 162.5, "深圳大厂", "淘宝", "https://item.taobao.com/item.htm?id=123", "CNY", 900.0,
					2.35, 0.0, 0.0, 0.0, 0, "",
					0.0, 0.0, "pending", []byte(`{}`), 0.0,
					0.0, "", 0.0, "", now, now,
				))

		// SaveOrderItem MUST preserve carried-over supplier/website/link/cost/weight/price even though admin omitted cost inputs!
		mock.ExpectExec(`INSERT INTO trade_order_items`).
			WithArgs(
				orderID, 2, "6ES7214-1AG40", "Siemens PLC", "", "24V", 2.0, "件", 162.5,
				162.5, "深圳大厂", "淘宝", "https://item.taobao.com/item.htm?id=123", "CNY",
				900.0, 2.35, 0.0, 0.0, 0.0, 0, "",
				0.0, 0.0, "客户确认", sqlmock.AnyArg(), 0.0,
				0.0, "", 0.0, "",
			).
			WillReturnResult(sqlmock.NewResult(0, 1))

		// UpdateOrderPricingHeader -> stop cleanly right after with sentinel error so we don't need full GetOrder hydration mocks
		sentinelErr := errors.New("pricing header reached cleanly")
		mock.ExpectExec(`UPDATE trade_orders SET\s+currency=CASE WHEN \$2::text`).
			WillReturnError(sentinelErr)

		_, err := svc.UpdateOrderPricing(adminID, orderID, &model.UpdateTradeOrderPricingRequest{
			Items: []model.TradeOrderPricingItem{{
				OrderItemID:           0,
				Quantity:              2,
				SourceCallableQuoteID: &ownQuoteID,
			}},
		})
		if !errors.Is(err, sentinelErr) {
			t.Fatalf("expected UpdateOrderPricing to persist callable quote item+photo and reach pricing header, got %v", err)
		}
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Fatalf("unmet expectations: %v", err)
		}
	})
}
