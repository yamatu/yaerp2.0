package service_test

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/gin-gonic/gin"

	"yaerp/internal/handler"
	"yaerp/internal/model"
	"yaerp/internal/repo"
	"yaerp/internal/service"
)

// ============================================================================
// Test Doubles for Frozen Wave 1 Contracts (ERPPlatformHooks & WMSStockPoster)
// ============================================================================

type mockPlatformHooks struct {
	enabledModules map[string]bool
	nextNo         map[string]string
	links          []model.ERPDocumentLinkInput
	activities     []model.ERPDocumentActivityInput
	wfRequiresApp  bool
	onlyOwnUsers   map[int64]bool
}

func newMockPlatformHooks() *mockPlatformHooks {
	return &mockPlatformHooks{
		enabledModules: map[string]bool{
			model.ERPModuleCRM:         true,
			model.ERPModuleProcurement: true,
			model.ERPModuleWMS:         true,
		},
		nextNo: map[string]string{
			"crm_lead":         "LD-202612-0001",
			"crm_opportunity":  "OPP-202612-0001",
			"material_request": "MR-202612-0001",
			"rfq":              "RFQ-202612-0001",
			"purchase_order":   "PO-202612-0001",
			"blanket_order":    "BO-2026-0001",
		},
	}
}

func (m *mockPlatformHooks) IsModuleEnabled(moduleKey string) bool {
	return m.enabledModules[moduleKey]
}

func (m *mockPlatformHooks) ModuleConfig(moduleKey string) map[string]any {
	return map[string]any{}
}

func (m *mockPlatformHooks) NextDocNo(ctx context.Context, tx *sql.Tx, doctype string) (string, error) {
	if no, ok := m.nextNo[doctype]; ok {
		return no, nil
	}
	return strings.ToUpper(doctype) + "-202612-0001", nil
}

func (m *mockPlatformHooks) RecordLink(ctx context.Context, tx *sql.Tx, link model.ERPDocumentLinkInput) error {
	m.links = append(m.links, link)
	return nil
}

func (m *mockPlatformHooks) LogActivity(ctx context.Context, tx *sql.Tx, act model.ERPDocumentActivityInput) error {
	m.activities = append(m.activities, act)
	return nil
}

func (m *mockPlatformHooks) EvaluateWorkflow(ctx context.Context, tx *sql.Tx, req model.ERPWorkflowEvalInput) (*model.ERPWorkflowEvalResult, error) {
	return &model.ERPWorkflowEvalResult{RequiresApproval: m.wfRequiresApp}, nil
}

func (m *mockPlatformHooks) Authorize(userID int64, moduleKey, doctype, action string) (*model.ERPEffectivePermission, error) {
	if !m.enabledModules[moduleKey] {
		return nil, service.ErrERPModuleDisabled
	}
	return &model.ERPEffectivePermission{
		ModuleKey:    moduleKey,
		Doctype:      doctype,
		CanRead:      true,
		CanCreate:    true,
		CanWrite:     true,
		CanDelete:    true,
		CanSubmit:    true,
		CanCancel:    true,
		OnlyOwn:      m.onlyOwnUsers[userID],
		CanViewPrice: true,
		CanViewCost:  true,
	}, nil
}

func (m *mockPlatformHooks) NotifyUsers(userIDs []int64, notif model.ERPNotificationInput) error {
	return nil
}

type mockWMSStockPoster struct {
	moves []model.WMSStockMoveRequest
}

func (m *mockWMSStockPoster) PostStockMoveTx(ctx context.Context, tx *sql.Tx, req model.WMSStockMoveRequest) (*model.WMSStockMoveResult, error) {
	m.moves = append(m.moves, req)
	return &model.WMSStockMoveResult{
		LedgerID:       int64(len(m.moves) + 100),
		ItemID:         req.ItemID,
		WarehouseID:    req.WarehouseID,
		QtyAfter:       req.QtyDelta,
		ValuationRate:  req.IncomingRate,
		StockValue:     req.QtyDelta * req.IncomingRate,
		StockValueDiff: req.QtyDelta * req.IncomingRate,
	}, nil
}

func (m *mockWMSStockPoster) ReverseStockMoveTx(ctx context.Context, tx *sql.Tx, voucherType string, voucherID int64, actorID int64) error {
	return nil
}

func (m *mockWMSStockPoster) GetItemValuationRate(ctx context.Context, itemID, warehouseID int64) (float64, error) {
	return 100, nil
}

func (m *mockWMSStockPoster) GetProjectedQty(ctx context.Context, itemID, warehouseID int64) (model.WMSBinSummary, error) {
	return model.WMSBinSummary{ItemID: itemID, WarehouseID: warehouseID}, nil
}

func mockCRMLeadCols() []string {
	return []string{
		"id", "lead_no", "lead_name", "company_name", "contact_name",
		"email", "phone", "whatsapp", "website", "country", "region",
		"territory_id", "territory_name",
		"source", "utm_source", "utm_medium", "utm_campaign",
		"status", "qualification_status", "is_pool",
		"owner_id", "owner_name",
		"claimed_at", "first_response_at", "first_response_seconds",
		"next_followup_at", "last_followup_at",
		"converted_customer_id", "converted_customer_code",
		"converted_opportunity_id", "converted_at",
		"estimated_value", "currency",
		"tags", "notes", "custom_fields",
		"created_by", "created_at", "updated_at",
	}
}

func mockCRMOppCols() []string {
	return []string{
		"id", "opp_no", "title", "lead_id", "lead_no",
		"customer_id", "customer_code", "customer_name", "customer_company",
		"stage_id", "stage_code", "stage_name", "stage_color", "is_closed_won", "is_closed_lost",
		"status", "probability", "currency", "expected_amount", "exchange_rate_cny",
		"expected_amount_cny", "weighted_amount_cny",
		"expected_close_date", "owner_id", "owner_name",
		"source", "competitor_names", "lost_reason", "lost_detail",
		"lost_at", "won_at", "first_response_at", "first_response_seconds",
		"converted_order_id", "converted_order_no",
		"next_followup_at", "last_followup_at",
		"notes", "custom_fields", "created_by", "created_at", "updated_at",
	}
}

func mockSalesStageCols() []string {
	return []string{
		"id", "code", "name", "default_probability", "sort_order", "color",
		"is_closed_won", "is_closed_lost", "enabled", "created_at", "updated_at",
	}
}

func mockSupplierGovCols() []string {
	return []string{
		"id", "supplier_code", "name", "company_name", "contact_name", "email", "phone",
		"default_currency", "supplier_group", "payment_terms_days",
		"is_on_hold", "is_subcontractor", "scorecard_grade", "scorecard_score",
		"warn_po", "prevent_po", "status",
	}
}

func mockPOCols() []string {
	return []string{
		"id", "po_no", "supplier_id", "supplier_code", "supplier_name", "scorecard_grade",
		"doc_status", "status", "order_date", "expected_date",
		"currency", "exchange_rate_cny", "subtotal_amount", "tax_rate",
		"tax_amount", "total_amount", "total_amount_cny", "payment_terms",
		"is_drop_ship", "is_subcontracted", "target_warehouse_id",
		"per_received", "per_billed", "blanket_order_id", "rfq_id",
		"scorecard_warning", "notes", "custom_fields",
		"created_by", "created_by_name", "submitted_by", "submitted_at",
		"created_at", "updated_at", "item_count",
	}
}

func mockPOItemCols() []string {
	return []string{
		"id", "purchase_order_id", "line_no", "item_id", "sku", "product_name",
		"specification", "qty", "received_qty", "accepted_qty", "rejected_qty",
		"billed_qty", "unit", "unit_price", "amount", "amount_cny",
		"expected_date", "last_received_at", "warehouse_id", "trade_order_id",
		"trade_order_no", "trade_order_item_id", "material_request_item_id", "rfq_quote_id", "notes",
	}
}

// ============================================================================
// 1. CRM: Lead -> Trade Customer -> Opportunity 1-Click Conversion
// ============================================================================

func TestERPCRM_LeadToCustomerToOpportunityConversion(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	hooks := newMockPlatformHooks()
	svc := service.NewERPCRMBuyingService(repo.NewERPCRMBuyingRepo(db), hooks)
	svc.SetAccessFactsLoader(func(userID int64) ([]string, []string, error) {
		return []string{"sales_rep"}, []string{"sales"}, nil
	})

	now := time.Now()
	// 1. GetLead(10)
	mock.ExpectQuery(`FROM erp_crm_leads l`).WithArgs(int64(10)).WillReturnRows(
		sqlmock.NewRows(mockCRMLeadCols()).AddRow(
			int64(10), "LD-202612-0010", "Acme Robotics", "Acme Corp", "Alice",
			"alice@acme.io", "+1-555-0100", "", "https://acme.io", "USA", "California",
			nil, "", "whatsapp", "", "", "",
			"qualified", "qualified", false,
			int64(2), "sales_user", nil, nil, nil, nil, nil,
			nil, "", nil, nil,
			10000.0, "USD", []byte(`["vip"]`), "High intent buyer", []byte(`{}`),
			int64(2), now, now,
		),
	)

	mock.ExpectBegin()
	// 2. CreateCustomerFromLeadTx -> trade_customer_code_seq + INSERT trade_customers
	mock.ExpectQuery(`SELECT nextval\('trade_customer_code_seq'\)`).WillReturnRows(
		sqlmock.NewRows([]string{"nextval"}).AddRow(int64(88)),
	)
	mock.ExpectQuery(`INSERT INTO trade_customers`).WillReturnRows(
		sqlmock.NewRows([]string{"id", "created_at", "updated_at"}).AddRow(int64(501), now, now),
	)
	// 3. GetFirstOpenSalesStage -> 初步接触 15%
	mock.ExpectQuery(`FROM erp_crm_sales_stages`).WillReturnRows(
		sqlmock.NewRows(mockSalesStageCols()).AddRow(
			int64(1), "initial_contact", "初步接触", 15.0, 10, "#3B82F6", false, false, true, now, now,
		),
	)
	// 4. CreateOpportunityTx
	mock.ExpectQuery(`INSERT INTO erp_crm_opportunities`).WillReturnRows(
		sqlmock.NewRows([]string{"id", "created_at", "updated_at"}).AddRow(int64(701), now, now),
	)
	mock.ExpectExec(`DELETE FROM erp_crm_opportunity_items`).WithArgs(int64(701)).WillReturnResult(sqlmock.NewResult(0, 0))
	mock.ExpectQuery(`INSERT INTO erp_crm_opportunity_items`).WillReturnRows(
		sqlmock.NewRows([]string{"id", "created_at"}).AddRow(int64(9001), now),
	)
	// 5. MarkLeadConvertedTx
	mock.ExpectExec(`UPDATE erp_crm_leads`).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()

	// Reload updated lead & opportunity
	mock.ExpectQuery(`FROM erp_crm_leads l`).WithArgs(int64(10)).WillReturnRows(
		sqlmock.NewRows(mockCRMLeadCols()).AddRow(
			int64(10), "LD-202612-0010", "Acme Robotics", "Acme Corp", "Alice",
			"alice@acme.io", "+1-555-0100", "", "https://acme.io", "USA", "California",
			nil, "", "whatsapp", "", "", "",
			"converted", "qualified", false,
			int64(2), "sales_user", nil, now, int64(30), nil, nil,
			int64(501), "CUS-000088", int64(701), now,
			10000.0, "USD", []byte(`["vip"]`), "High intent buyer", []byte(`{}`),
			int64(2), now, now,
		),
	)
	mock.ExpectQuery(`FROM erp_crm_opportunities o`).WithArgs(int64(701)).WillReturnRows(
		sqlmock.NewRows(mockCRMOppCols()).AddRow(
			int64(701), "OPP-202612-0001", "Acme Q1 Robotics Deal", int64(10), "LD-202612-0010",
			int64(501), "CUS-000088", "Acme Robotics", "Acme Corp",
			int64(1), "initial_contact", "初步接触", "#3B82F6", false, false,
			"open", 15.0, "USD", 10000.0, 7.2, 72000.0, 10800.0,
			"2026-12-31", int64(2), "sales_user", "whatsapp", "", "", "",
			nil, nil, nil, nil, nil, "", nil, nil,
			"High intent buyer", []byte(`{}`), int64(2), now, now,
		),
	)
	mock.ExpectQuery(`FROM erp_crm_opportunity_items`).WithArgs(int64(701)).WillReturnRows(
		sqlmock.NewRows([]string{"id", "opportunity_id", "line_no", "item_id", "sku", "product_name", "specification", "qty", "unit", "expected_price", "amount", "notes", "created_at"}).
			AddRow(int64(9001), int64(701), 1, nil, "SKU-R1", "Servo Motor", "24V", 100.0, "件", 100.0, 10000.0, "", now),
	)

	res, err := svc.ConvertLead(context.Background(), 2, 2, 10, &model.ERPCRMLeadConvertRequest{
		CreateOpportunity: true,
		OpportunityTitle:  "Acme Q1 Robotics Deal",
		Currency:          "USD",
		ExchangeRateCNY:   7.2,
		Items: []model.ERPCRMOpportunityItemIn{
			{SKU: "SKU-R1", ProductName: "Servo Motor", Specification: "24V", Qty: 100, ExpectedPrice: 100},
		},
	})
	if err != nil {
		t.Fatalf("ConvertLead failed: %v", err)
	}
	if res.Customer == nil || res.Customer.CustomerCode != "CUS-000088" {
		t.Fatalf("unexpected converted customer: %+v", res.Customer)
	}
	if res.Opportunity == nil || res.Opportunity.WeightedAmountCNY != 10800.0 {
		t.Fatalf("expected weighted_amount_cny=10800, got %+v", res.Opportunity)
	}
	if res.Lead == nil || res.Lead.Status != "converted" || res.Lead.FirstResponseAt == nil {
		t.Fatalf("expected lead status=converted with first_response_at tracked, got %+v", res.Lead)
	}
	if len(hooks.links) != 2 {
		t.Fatalf("expected 2 document links recorded (lead->opp, lead->customer), got %d", len(hooks.links))
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet sqlmock expectations: %v", err)
	}
}

// ============================================================================
// 2. CRM: Mandatory lost_reason on Closed-Lost Stage & Weighted Forecast Math
// ============================================================================

func TestERPCRM_OpportunityMandatoryLostReasonAndWeightedForecast(t *testing.T) {
	// Verify weighted forecast calculation formula
	expCNY, weightedCNY := service.ComputeOpportunityWeightedAmount(20000, 7.25, 75)
	if expCNY != 145000.0 || weightedCNY != 108750.0 {
		t.Fatalf("ComputeOpportunityWeightedAmount = (%.2f, %.2f), want (145000.00, 108750.00)", expCNY, weightedCNY)
	}

	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	hooks := newMockPlatformHooks()
	svc := service.NewERPCRMBuyingService(repo.NewERPCRMBuyingRepo(db), hooks)
	svc.SetAccessFactsLoader(func(userID int64) ([]string, []string, error) {
		return []string{"sales_rep"}, []string{"sales"}, nil
	})
	now := time.Now()

	// Case A: Transition to closed_lost WITHOUT lost_reason -> MUST FAIL!
	mock.ExpectQuery(`FROM erp_crm_opportunities o`).WithArgs(int64(701)).WillReturnRows(
		sqlmock.NewRows(mockCRMOppCols()).AddRow(
			int64(701), "OPP-202612-0001", "Big Deal", nil, "",
			int64(501), "CUS-000088", "Acme", "Acme Corp",
			int64(3), "proposal", "方案与报价", "#8B5CF6", false, false,
			"open", 50.0, "USD", 10000.0, 7.2, 72000.0, 36000.0,
			"", int64(2), "sales_user", "manual", "", "", "",
			nil, nil, nil, nil, nil, "", nil, nil, "", []byte(`{}`), int64(2), now, now,
		),
	)
	mock.ExpectQuery(`FROM erp_crm_opportunity_items`).WithArgs(int64(701)).WillReturnRows(
		sqlmock.NewRows([]string{"id", "opportunity_id", "line_no", "item_id", "sku", "product_name", "specification", "qty", "unit", "expected_price", "amount", "notes", "created_at"}),
	)
	mock.ExpectQuery(`FROM erp_crm_sales_stages WHERE id = \$1`).WithArgs(int64(6)).WillReturnRows(
		sqlmock.NewRows(mockSalesStageCols()).AddRow(
			int64(6), "closed_lost", "丢单关闭", 0.0, 60, "#EF4444", false, true, true, now, now,
		),
	)

	_, err = svc.TransitionOpportunityStage(context.Background(), 2, 2, 701, &model.ERPCRMOpportunityStageTransition{
		StageID:    6,
		LostReason: "   ", // empty!
	})
	if !errors.Is(err, service.ErrERPInvalidInput) {
		t.Fatalf("expected ErrERPInvalidInput when lost_reason is missing on lost stage, got: %v", err)
	}

	// Case B: Transition to closed_lost WITH lost_reason -> SUCCEEDS!
	mock.ExpectQuery(`FROM erp_crm_opportunities o`).WithArgs(int64(701)).WillReturnRows(
		sqlmock.NewRows(mockCRMOppCols()).AddRow(
			int64(701), "OPP-202612-0001", "Big Deal", nil, "",
			int64(501), "CUS-000088", "Acme", "Acme Corp",
			int64(3), "proposal", "方案与报价", "#8B5CF6", false, false,
			"open", 50.0, "USD", 10000.0, 7.2, 72000.0, 36000.0,
			"", int64(2), "sales_user", "manual", "", "", "",
			nil, nil, nil, nil, nil, "", nil, nil, "", []byte(`{}`), int64(2), now, now,
		),
	)
	mock.ExpectQuery(`FROM erp_crm_opportunity_items`).WithArgs(int64(701)).WillReturnRows(
		sqlmock.NewRows([]string{"id", "opportunity_id", "line_no", "item_id", "sku", "product_name", "specification", "qty", "unit", "expected_price", "amount", "notes", "created_at"}),
	)
	mock.ExpectQuery(`FROM erp_crm_sales_stages WHERE id = \$1`).WithArgs(int64(6)).WillReturnRows(
		sqlmock.NewRows(mockSalesStageCols()).AddRow(
			int64(6), "closed_lost", "丢单关闭", 0.0, 60, "#EF4444", false, true, true, now, now,
		),
	)
	mock.ExpectBegin()
	mock.ExpectExec(`UPDATE erp_crm_opportunities SET`).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()
	mock.ExpectQuery(`FROM erp_crm_opportunities o`).WithArgs(int64(701)).WillReturnRows(
		sqlmock.NewRows(mockCRMOppCols()).AddRow(
			int64(701), "OPP-202612-0001", "Big Deal", nil, "",
			int64(501), "CUS-000088", "Acme", "Acme Corp",
			int64(6), "closed_lost", "丢单关闭", "#EF4444", false, true,
			"lost", 0.0, "USD", 10000.0, 7.2, 72000.0, 0.0,
			"", int64(2), "sales_user", "manual", "Competitor X", "价格偏高", "客户预算不足",
			now, nil, now, int64(120), nil, "", nil, nil, "", []byte(`{}`), int64(2), now, now,
		),
	)
	mock.ExpectQuery(`FROM erp_crm_opportunity_items`).WithArgs(int64(701)).WillReturnRows(
		sqlmock.NewRows([]string{"id", "opportunity_id", "line_no", "item_id", "sku", "product_name", "specification", "qty", "unit", "expected_price", "amount", "notes", "created_at"}),
	)

	updated, err := svc.TransitionOpportunityStage(context.Background(), 2, 2, 701, &model.ERPCRMOpportunityStageTransition{
		StageID:         6,
		LostReason:      "价格偏高",
		LostDetail:      "客户预算不足",
		CompetitorNames: "Competitor X",
	})
	if err != nil {
		t.Fatalf("expected lost transition with lost_reason to succeed, got: %v", err)
	}
	if updated.Status != "lost" || updated.WeightedAmountCNY != 0 || updated.LostReason != "价格偏高" {
		t.Fatalf("unexpected lost opp state: %+v", updated)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet sqlmock expectations: %v", err)
	}
}

// ============================================================================
// 3. Buying: RFQ Multi-Supplier Lowest-Price & Fastest-Lead-Time Matrix
// ============================================================================

func TestERPBuying_RFQComparisonMatrix(t *testing.T) {
	rfq := &model.ERPRFQ{
		ID:     42,
		RFQNo:  "RFQ-202612-0042",
		Title:  "Q4 核心元器件询比价",
		Status: "quoted",
		Items: []model.ERPRFQItem{
			{ID: 101, LineNo: 1, SKU: "IC-2040", ProductName: "主控芯片", Qty: 1000, Unit: "件"},
			{ID: 102, LineNo: 2, SKU: "CASE-AL", ProductName: "铝合金外壳", Qty: 500, Unit: "件"},
		},
		Suppliers: []model.ERPRFQSupplier{
			{SupplierID: 1, SupplierName: "华强电子厂", ScorecardGrade: "A"},
			{SupplierID: 2, SupplierName: "东莞精工科技", ScorecardGrade: "B"},
			{SupplierID: 3, SupplierName: "海外直供商", ScorecardGrade: "A"},
		},
		Quotes: []model.ERPRFQQuote{
			// Item 101 bids: Supplier 3 USD 1.00 * 7.2 = 7.20 CNY (lowest price!), Supplier 2 CNY 8.00 (5 days fastest lead!), Supplier 1 CNY 9.00 (10 days)
			{ID: 1, RFQItemID: 101, SupplierID: 1, SupplierName: "华强电子厂", Currency: "CNY", UnitPrice: 9.0, ExchangeRateCNY: 1, UnitPriceCNY: 9.0, LeadTimeDays: 10},
			{ID: 2, RFQItemID: 101, SupplierID: 2, SupplierName: "东莞精工科技", Currency: "CNY", UnitPrice: 8.0, ExchangeRateCNY: 1, UnitPriceCNY: 8.0, LeadTimeDays: 5},
			{ID: 3, RFQItemID: 101, SupplierID: 3, SupplierName: "海外直供商", Currency: "USD", UnitPrice: 1.0, ExchangeRateCNY: 7.2, UnitPriceCNY: 7.2, LeadTimeDays: 14},
			// Item 102 bids: Supplier 1 CNY 20.0 (7 days, lowest & fastest), Supplier 2 CNY 25.0 (12 days)
			{ID: 4, RFQItemID: 102, SupplierID: 1, SupplierName: "华强电子厂", Currency: "CNY", UnitPrice: 20.0, ExchangeRateCNY: 1, UnitPriceCNY: 20.0, LeadTimeDays: 7},
			{ID: 5, RFQItemID: 102, SupplierID: 2, SupplierName: "东莞精工科技", Currency: "CNY", UnitPrice: 25.0, ExchangeRateCNY: 1, UnitPriceCNY: 25.0, LeadTimeDays: 12},
		},
	}

	matrix := service.BuildRFQComparisonMatrix(rfq)
	if len(matrix.Rows) != 2 {
		t.Fatalf("expected 2 comparison rows, got %d", len(matrix.Rows))
	}

	row1 := matrix.Rows[0]
	if row1.LowestPriceCNY != 7.2 || row1.LowestQuoteID != 3 {
		t.Fatalf("item 101 lowest price = %.2f (quote %d), want 7.20 (quote 3)", row1.LowestPriceCNY, row1.LowestQuoteID)
	}
	if row1.FastestLeadDays != 5 || row1.FastestQuoteID != 2 {
		t.Fatalf("item 101 fastest lead = %d (quote %d), want 5 (quote 2)", row1.FastestLeadDays, row1.FastestQuoteID)
	}
	// Bids sorted ascending by CNY unit price: quote 3 (7.2), quote 2 (8.0), quote 1 (9.0)
	if row1.Bids[0].QuoteID != 3 || !row1.Bids[0].IsLowestPrice || row1.Bids[0].PriceDiffPercent != 0 {
		t.Fatalf("expected first bid to be lowest quote 3, got %+v", row1.Bids[0])
	}
	if row1.Bids[1].QuoteID != 2 || !row1.Bids[1].IsFastestLeadTime || row1.Bids[1].IsLowestPrice {
		t.Fatalf("expected second bid to be fastest quote 2, got %+v", row1.Bids[1])
	}

	row2 := matrix.Rows[1]
	if row2.LowestQuoteID != 4 || row2.FastestQuoteID != 4 {
		t.Fatalf("item 102 expected quote 4 to be both lowest & fastest, got lowest=%d fastest=%d", row2.LowestQuoteID, row2.FastestQuoteID)
	}
}

// ============================================================================
// 4. Buying: Supplier Scorecard Grading (A/B/C/D) & D-Grade PO Blocking
// ============================================================================

func TestERPBuying_SupplierScorecardGradingAndDGradePOBlock(t *testing.T) {
	// Grade A: 100% on-time, 98% quality, 90% response -> 40 + 39.2 + 18 = 97.2 -> A
	a := service.CalculateSupplierScorecard(repo.SupplierRawMetrics{
		TotalPOLines: 10, OnTimePOLines: 10,
		TotalInspectedQty: 100, AcceptedQty: 98,
		TotalRFQs: 10, RespondedRFQs: 9,
	}, 40, 40, 20)
	if a.StandingGrade != "A" || a.WarnPO || a.PreventPO || a.TotalScore < 90 {
		t.Fatalf("expected grade A without warnings, got %+v", a)
	}

	// Grade B: 80% on-time, 85% quality, 80% response -> 32 + 34 + 16 = 82.0 -> B
	b := service.CalculateSupplierScorecard(repo.SupplierRawMetrics{
		TotalPOLines: 10, OnTimePOLines: 8,
		TotalInspectedQty: 100, AcceptedQty: 85,
		TotalRFQs: 5, RespondedRFQs: 4,
	}, 40, 40, 20)
	if b.StandingGrade != "B" || b.WarnPO || b.PreventPO || b.TotalScore != 82.0 {
		t.Fatalf("expected grade B (82.0), got %+v", b)
	}

	// Grade C: 65% on-time, 70% quality, 70% response -> 26 + 28 + 14 = 68.0 -> C (warn_po=true, prevent_po=false)
	c := service.CalculateSupplierScorecard(repo.SupplierRawMetrics{
		TotalPOLines: 20, OnTimePOLines: 13,
		TotalInspectedQty: 100, AcceptedQty: 70,
		TotalRFQs: 10, RespondedRFQs: 7,
	}, 40, 40, 20)
	if c.StandingGrade != "C" || !c.WarnPO || c.PreventPO || c.TotalScore != 68.0 {
		t.Fatalf("expected grade C (68.0) with warn_po=true & prevent_po=false, got %+v", c)
	}

	// Grade D: 40% on-time, 50% quality, 50% response -> 16 + 20 + 10 = 46.0 -> D (prevent_po=true!)
	d := service.CalculateSupplierScorecard(repo.SupplierRawMetrics{
		TotalPOLines: 10, OnTimePOLines: 4,
		TotalInspectedQty: 100, AcceptedQty: 50,
		TotalRFQs: 4, RespondedRFQs: 2,
	}, 40, 40, 20)
	if d.StandingGrade != "D" || !d.WarnPO || !d.PreventPO || !d.PreventRFQ || d.TotalScore != 46.0 {
		t.Fatalf("expected grade D (46.0) with prevent_po=true, got %+v", d)
	}

	// Now verify CreatePurchaseOrder BLOCKS D-grade supplier & WARNS C-grade supplier!
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	hooks := newMockPlatformHooks()
	svc := service.NewERPCRMBuyingService(repo.NewERPCRMBuyingRepo(db), hooks)
	svc.SetAccessFactsLoader(func(userID int64) ([]string, []string, error) {
		return []string{"purchase_manager"}, []string{"purchasing"}, nil
	})

	// D-grade supplier blocked!
	mock.ExpectQuery(`FROM trade_suppliers\s+WHERE id = \$1`).WithArgs(int64(99)).WillReturnRows(
		sqlmock.NewRows(mockSupplierGovCols()).AddRow(
			int64(99), "SUP-000099", "黑名单加工厂", "黑名单有限公司", "王五", "bad@factory.cn", "13800000000",
			"CNY", "代工厂", 30, false, false, "D", 46.0, true, true, "active",
		),
	)
	_, err = svc.CreatePurchaseOrder(context.Background(), 5, 5, &model.ERPPurchaseOrderInput{
		SupplierID: 99,
		Currency:   "CNY",
		Items: []model.ERPPurchaseOrderItemIn{
			{SKU: "SKU-1", ProductName: "测试部件", Qty: 10, UnitPrice: 50},
		},
	})
	if !errors.Is(err, service.ErrERPBuyingSupplierBlocked) {
		t.Fatalf("expected ErrERPBuyingSupplierBlocked for D-grade supplier, got: %v", err)
	}

	// C-grade supplier allowed with warning!
	now := time.Now()
	mock.ExpectQuery(`FROM trade_suppliers\s+WHERE id = \$1`).WithArgs(int64(77)).WillReturnRows(
		sqlmock.NewRows(mockSupplierGovCols()).AddRow(
			int64(77), "SUP-000077", "预警供应商", "预警科技", "李四", "warn@factory.cn", "13900000000",
			"CNY", "包材", 15, false, false, "C", 68.0, true, false, "active",
		),
	)
	mock.ExpectBegin()
	mock.ExpectQuery(`INSERT INTO erp_purchase_orders`).WillReturnRows(
		sqlmock.NewRows([]string{"id", "created_at", "updated_at"}).AddRow(int64(301), now, now),
	)
	mock.ExpectExec(`DELETE FROM erp_purchase_order_items`).WithArgs(int64(301)).WillReturnResult(sqlmock.NewResult(0, 0))
	mock.ExpectQuery(`INSERT INTO erp_purchase_order_items`).WillReturnRows(
		sqlmock.NewRows([]string{"id"}).AddRow(int64(3001)),
	)
	mock.ExpectCommit()
	mock.ExpectQuery(`FROM erp_purchase_orders po`).WithArgs(int64(301)).WillReturnRows(
		sqlmock.NewRows(mockPOCols()).AddRow(
			int64(301), "PO-202612-0001", int64(77), "SUP-000077", "预警供应商", "C",
			"draft", "draft", "2026-12-24", "",
			"CNY", 1.0, 500.0, 0.0, 0.0, 500.0, 500.0, "",
			false, false, nil, 0.0, 0.0, nil, nil,
			"预警：供应商「预警供应商」绩效评级为 C 级（68.0 分），请谨慎下单并加强来料检验", "", []byte(`{}`),
			int64(5), "buyer", nil, nil, now, now, 1,
		),
	)
	mock.ExpectQuery(`FROM erp_purchase_order_items pi`).WithArgs(int64(301)).WillReturnRows(
		sqlmock.NewRows(mockPOItemCols()).AddRow(
			int64(3001), int64(301), 1, nil, "SKU-1", "测试部件", "", 10.0, 0.0, 0.0, 0.0, 0.0,
			"件", 50.0, 500.0, 500.0, "", nil, nil, nil, "", nil, nil, nil, "",
		),
	)

	po, err := svc.CreatePurchaseOrder(context.Background(), 5, 5, &model.ERPPurchaseOrderInput{
		SupplierID: 77,
		Currency:   "CNY",
		Items: []model.ERPPurchaseOrderItemIn{
			{SKU: "SKU-1", ProductName: "测试部件", Qty: 10, UnitPrice: 50},
		},
	})
	if err != nil {
		t.Fatalf("expected C-grade supplier PO to succeed with warning, got err: %v", err)
	}
	if !strings.Contains(po.ScorecardWarning, "C 级") {
		t.Fatalf("expected scorecard_warning mentioning C grade, got %q", po.ScorecardWarning)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet sqlmock expectations: %v", err)
	}
}

// ============================================================================
// 5. Buying: PO Receive Transactionally Calls WMSStockPoster
// ============================================================================

func TestERPBuying_POReceivePostsToWMSStockPoster(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	hooks := newMockPlatformHooks()
	wmsMock := &mockWMSStockPoster{}
	svc := service.NewERPCRMBuyingService(repo.NewERPCRMBuyingRepo(db), hooks)
	svc.SetWMSStockPoster(wmsMock)
	svc.SetAccessFactsLoader(func(userID int64) ([]string, []string, error) {
		return []string{"purchase_manager"}, []string{"purchasing"}, nil
	})

	now := time.Now()
	itemID := int64(801)
	whID := int64(12)

	// Initial GetPurchaseOrder(301)
	mock.ExpectQuery(`FROM erp_purchase_orders po`).WithArgs(int64(301)).WillReturnRows(
		sqlmock.NewRows(mockPOCols()).AddRow(
			int64(301), "PO-202612-0001", int64(1), "SUP-000001", "华强电子厂", "A",
			"submitted", "to_receive_and_bill", "2026-12-24", "2026-12-30",
			"CNY", 1.0, 1000.0, 0.0, 0.0, 1000.0, 1000.0, "",
			false, false, whID, 0.0, 0.0, nil, nil,
			"", "", []byte(`{}`), int64(5), "buyer", int64(5), now, now, now, 1,
		),
	)
	mock.ExpectQuery(`FROM erp_purchase_order_items pi`).WithArgs(int64(301)).WillReturnRows(
		sqlmock.NewRows(mockPOItemCols()).AddRow(
			int64(3001), int64(301), 1, itemID, "IC-2040", "主控芯片", "", 100.0, 0.0, 0.0, 0.0, 0.0,
			"件", 10.0, 1000.0, 1000.0, "2026-12-30", nil, whID, nil, "", nil, nil, nil, "",
		),
	)

	mock.ExpectBegin()
	mock.ExpectExec(`UPDATE erp_purchase_order_items`).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(`SELECT COALESCE\(SUM\(qty\), 0\), COALESCE\(SUM\(received_qty\), 0\)`).WithArgs(int64(301)).WillReturnRows(
		sqlmock.NewRows([]string{"qty", "recv"}).AddRow(100.0, 100.0),
	)
	mock.ExpectQuery(`SELECT per_billed FROM erp_purchase_orders`).WithArgs(int64(301)).WillReturnRows(
		sqlmock.NewRows([]string{"per_billed"}).AddRow(0.0),
	)
	mock.ExpectExec(`UPDATE erp_purchase_orders\s+SET per_received = \$2, status = \$3`).WithArgs(int64(301), 100.0, "to_bill").WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()

	// Reload PO after receive
	mock.ExpectQuery(`FROM erp_purchase_orders po`).WithArgs(int64(301)).WillReturnRows(
		sqlmock.NewRows(mockPOCols()).AddRow(
			int64(301), "PO-202612-0001", int64(1), "SUP-000001", "华强电子厂", "A",
			"submitted", "to_bill", "2026-12-24", "2026-12-30",
			"CNY", 1.0, 1000.0, 0.0, 0.0, 1000.0, 1000.0, "",
			false, false, whID, 100.0, 0.0, nil, nil,
			"", "", []byte(`{}`), int64(5), "buyer", int64(5), now, now, now, 1,
		),
	)
	mock.ExpectQuery(`FROM erp_purchase_order_items pi`).WithArgs(int64(301)).WillReturnRows(
		sqlmock.NewRows(mockPOItemCols()).AddRow(
			int64(3001), int64(301), 1, itemID, "IC-2040", "主控芯片", "", 100.0, 100.0, 98.0, 2.0, 0.0,
			"件", 10.0, 1000.0, 1000.0, "2026-12-30", now, whID, nil, "", nil, nil, nil, "",
		),
	)

	res, err := svc.ReceivePurchaseOrder(context.Background(), 5, 5, 301, &model.ERPPOReceiveRequest{
		Items: []model.ERPPOReceiveItemInput{
			{POItemID: 3001, AcceptedQty: 98, RejectedQty: 2, BatchNo: "B-202612"},
		},
	})
	if err != nil {
		t.Fatalf("ReceivePurchaseOrder failed: %v", err)
	}
	if len(wmsMock.moves) != 1 {
		t.Fatalf("expected 1 WMSStockMoveRequest posted, got %d", len(wmsMock.moves))
	}
	if wmsMock.moves[0].ItemID != 801 || wmsMock.moves[0].WarehouseID != 12 || wmsMock.moves[0].QtyDelta != 98 || wmsMock.moves[0].IncomingRate != 10 {
		t.Fatalf("unexpected WMS stock move payload: %+v", wmsMock.moves[0])
	}
	if res.PurchaseOrder.PerReceived != 100 || res.PurchaseOrder.Status != "to_bill" {
		t.Fatalf("expected per_received=100 status=to_bill, got %.2f / %s", res.PurchaseOrder.PerReceived, res.PurchaseOrder.Status)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet sqlmock expectations: %v", err)
	}
}

// ============================================================================
// 6. STRICT RBAC Separation (Sales vs Pure Purchasing + HTTP Handler 403)
// ============================================================================

func TestERPCRM_Buying_StrictRBACSeparation(t *testing.T) {
	gin.SetMode(gin.TestMode)
	hooks := newMockPlatformHooks()
	hooks.onlyOwnUsers = map[int64]bool{10: true}
	svc := service.NewERPCRMBuyingService(nil, hooks)

	// User 10 = Sales seat (trade position `sales` + role `sales_rep`)
	// User 11 = Sales Manager (role `sales_manager`)
	// User 20 = Pure Purchasing seat (trade positions `sourcing`, `purchasing` + role `purchase_manager`)
	// User 30 = Warehouse keeper (role `warehouse_keeper` + position `warehouse`)
	// User 1  = Admin
	svc.SetAccessFactsLoader(func(userID int64) ([]string, []string, error) {
		switch userID {
		case 1:
			return []string{"admin"}, nil, nil
		case 10:
			return []string{"sales_rep"}, []string{"sales"}, nil
		case 11:
			return []string{"sales_manager"}, []string{"sales"}, nil
		case 20:
			return []string{"purchase_manager"}, []string{"sourcing", "purchasing"}, nil
		case 30:
			return []string{"warehouse_keeper"}, []string{"warehouse"}, nil
		default:
			return nil, nil, nil
		}
	})

	// 1. Sales rep (user 10) CAN access CRM (OnlyOwn = true), MUST be DENIED all Buying endpoints!
	crmAcc, err := svc.AuthorizeCRM(10, "crm_opportunity", "read")
	if err != nil || !crmAcc.OnlyOwn {
		t.Fatalf("expected sales user to access CRM with OnlyOwn=true, got acc=%+v err=%v", crmAcc, err)
	}
	for _, dt := range []string{"purchase_order", "rfq", "supplier_scorecard", "material_request", "buying_dashboard"} {
		if _, err := svc.AuthorizeBuying(10, dt, "read"); !errors.Is(err, service.ErrERPPermissionDenied) {
			t.Fatalf("sales user MUST be blocked from buying doctype %q, got err=%v", dt, err)
		}
	}

	// 1b. Sales manager (user 11) gets global CRM (OnlyOwn = false), STILL DENIED all Buying endpoints!
	mgrAcc, err := svc.AuthorizeCRM(11, "crm_opportunity", "read")
	if err != nil || mgrAcc.OnlyOwn {
		t.Fatalf("expected sales_manager to access CRM with OnlyOwn=false, got acc=%+v err=%v", mgrAcc, err)
	}
	if _, err := svc.AuthorizeBuying(11, "purchase_order", "read"); !errors.Is(err, service.ErrERPPermissionDenied) {
		t.Fatalf("sales_manager MUST be blocked from buying POs, got err=%v", err)
	}

	// 2. Pure Purchasing (user 20) CAN access Buying (CanViewCost = true), MUST be DENIED all CRM endpoints!
	buyAcc, err := svc.AuthorizeBuying(20, "purchase_order", "create")
	if err != nil || !buyAcc.CanViewCost {
		t.Fatalf("expected purchasing user to access Buying with CanViewCost=true, got acc=%+v err=%v", buyAcc, err)
	}
	for _, dt := range []string{"crm_lead", "crm_opportunity", "crm_activity", "crm_credit_control", "crm_dashboard"} {
		if _, err := svc.AuthorizeCRM(20, dt, "read"); !errors.Is(err, service.ErrERPPermissionDenied) {
			t.Fatalf("pure purchasing user MUST be blocked from CRM doctype %q, got err=%v", dt, err)
		}
	}

	// 3. Warehouse (user 30) can receive POs with CanViewCost=false, CANNOT access RFQ/Scorecards or CRM!
	whPO, err := svc.AuthorizeBuying(30, "purchase_order", "receive")
	if err != nil || whPO.CanViewCost {
		t.Fatalf("expected warehouse user to receive PO with CanViewCost=false, got acc=%+v err=%v", whPO, err)
	}
	if _, err := svc.AuthorizeBuying(30, "rfq", "read"); !errors.Is(err, service.ErrERPPermissionDenied) {
		t.Fatalf("warehouse user MUST be blocked from RFQ supplier pricing, got err=%v", err)
	}
	if _, err := svc.AuthorizeBuying(30, "supplier_scorecard", "read"); !errors.Is(err, service.ErrERPPermissionDenied) {
		t.Fatalf("warehouse user MUST be blocked from supplier scorecards, got err=%v", err)
	}

	// 4. Admin (user 1) has full access to both CRM and Buying
	if _, err := svc.AuthorizeCRM(1, "crm_lead", "delete"); err != nil {
		t.Fatalf("admin should access CRM: %v", err)
	}
	if _, err := svc.AuthorizeBuying(1, "purchase_order", "submit"); err != nil {
		t.Fatalf("admin should access Buying: %v", err)
	}

	// 5. End-to-end HTTP Gin route test verifying 403 Forbidden across domain boundaries
	r := gin.New()
	r.Use(func(c *gin.Context) {
		switch c.GetHeader("X-Test-User") {
		case "sales":
			c.Set("user_id", int64(10))
		case "purchasing":
			c.Set("user_id", int64(20))
		}
		c.Next()
	})
	api := r.Group("/api")
	h := handler.NewERPCRMBuyingHandler(svc)
	h.RegisterCRMRoutes(api, nil)
	h.RegisterBuyingRoutes(api, nil)

	// Sales hitting /api/erp/buying/purchase-orders -> 403
	req1 := httptest.NewRequest(http.MethodGet, "/api/erp/buying/purchase-orders", nil)
	req1.Header.Set("X-Test-User", "sales")
	rec1 := httptest.NewRecorder()
	r.ServeHTTP(rec1, req1)
	if rec1.Code != http.StatusForbidden {
		t.Fatalf("sales GET /api/erp/buying/purchase-orders status = %d, want 403, body=%s", rec1.Code, rec1.Body.String())
	}

	// Sales hitting /api/erp/buying/rfqs -> 403
	req2 := httptest.NewRequest(http.MethodGet, "/api/erp/buying/rfqs", nil)
	req2.Header.Set("X-Test-User", "sales")
	rec2 := httptest.NewRecorder()
	r.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusForbidden {
		t.Fatalf("sales GET /api/erp/buying/rfqs status = %d, want 403", rec2.Code)
	}

	// Purchasing hitting /api/erp/crm/opportunities -> 403
	req3 := httptest.NewRequest(http.MethodGet, "/api/erp/crm/opportunities", nil)
	req3.Header.Set("X-Test-User", "purchasing")
	rec3 := httptest.NewRecorder()
	r.ServeHTTP(rec3, req3)
	if rec3.Code != http.StatusForbidden {
		t.Fatalf("purchasing GET /api/erp/crm/opportunities status = %d, want 403, body=%s", rec3.Code, rec3.Body.String())
	}

	// Purchasing hitting /api/erp/crm/leads -> 403
	req4 := httptest.NewRequest(http.MethodGet, "/api/erp/crm/leads", nil)
	req4.Header.Set("X-Test-User", "purchasing")
	rec4 := httptest.NewRecorder()
	r.ServeHTTP(rec4, req4)
	if rec4.Code != http.StatusForbidden {
		t.Fatalf("purchasing GET /api/erp/crm/leads status = %d, want 403", rec4.Code)
	}
}

// ============================================================================
// 7. Migration 090 Idempotency & Credit-Decoupling Invariant Audit
// ============================================================================

func TestERPCRM_Buying_Migration090Invariants(t *testing.T) {
	migPath := filepath.Join("..", "..", "migrations", "090_erp_crm_buying.sql")
	raw, err := os.ReadFile(migPath)
	if err != nil {
		t.Fatalf("read 090_erp_crm_buying.sql: %v", err)
	}
	sqlText := string(raw)

	// Verify all 6 pre-seeded Chinese sales stages exist
	for _, stage := range []string{"初步接触", "需求确认", "方案与报价", "商务谈判", "赢单成交", "丢单关闭"} {
		if !strings.Contains(sqlText, stage) {
			t.Fatalf("migration 090 missing pre-seeded sales stage %q", stage)
		}
	}

	// Verify zero modification of trade_customer_credit_entries
	if strings.Contains(sqlText, "ALTER TABLE trade_customer_credit_entries") ||
		strings.Contains(sqlText, "DROP TABLE") {
		t.Fatalf("migration 090 must never alter trade_customer_credit_entries or drop tables")
	}

	// Verify idempotent ADD COLUMN IF NOT EXISTS on trade_customers, trade_suppliers, trade_orders
	for _, snippet := range []string{
		"ALTER TABLE trade_customers",
		"ADD COLUMN IF NOT EXISTS credit_limit",
		"ADD COLUMN IF NOT EXISTS is_on_hold",
		"ALTER TABLE trade_suppliers",
		"ADD COLUMN IF NOT EXISTS scorecard_grade",
		"ADD COLUMN IF NOT EXISTS warn_po",
		"ADD COLUMN IF NOT EXISTS prevent_po",
		"ALTER TABLE trade_orders",
		"ADD COLUMN IF NOT EXISTS crm_opportunity_id",
		"ADD COLUMN IF NOT EXISTS blanket_order_id",
	} {
		if !strings.Contains(sqlText, snippet) {
			t.Fatalf("migration 090 missing expected clause %q", snippet)
		}
	}
}
