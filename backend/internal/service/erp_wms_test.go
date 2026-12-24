package service_test

import (
	"context"
	"database/sql"
	"errors"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"

	"yaerp/internal/model"
	"yaerp/internal/repo"
	"yaerp/internal/service"
)

// stubWMSPlatformHooks implements service.ERPPlatformHooks for deterministic WMS tests.
type stubWMSPlatformHooks struct {
	enabled       bool
	moduleConfig  map[string]any
	perm          *model.ERPEffectivePermission
	authErr       error
	nextDocSeq    int
	recordedLinks []model.ERPDocumentLinkInput
	loggedActs    []model.ERPDocumentActivityInput
}

func (s *stubWMSPlatformHooks) IsModuleEnabled(moduleKey string) bool {
	return s.enabled
}

func (s *stubWMSPlatformHooks) ModuleConfig(moduleKey string) map[string]any {
	if s.moduleConfig == nil {
		return map[string]any{}
	}
	return s.moduleConfig
}

func (s *stubWMSPlatformHooks) NextDocNo(ctx context.Context, tx *sql.Tx, doctype string) (string, error) {
	s.nextDocSeq++
	return "DOC-202612-" + string(rune('0'+s.nextDocSeq)), nil
}

func (s *stubWMSPlatformHooks) RecordLink(ctx context.Context, tx *sql.Tx, link model.ERPDocumentLinkInput) error {
	s.recordedLinks = append(s.recordedLinks, link)
	return nil
}

func (s *stubWMSPlatformHooks) LogActivity(ctx context.Context, tx *sql.Tx, act model.ERPDocumentActivityInput) error {
	s.loggedActs = append(s.loggedActs, act)
	return nil
}

func (s *stubWMSPlatformHooks) EvaluateWorkflow(ctx context.Context, tx *sql.Tx, req model.ERPWorkflowEvalInput) (*model.ERPWorkflowEvalResult, error) {
	return &model.ERPWorkflowEvalResult{RequiresApproval: false}, nil
}

func (s *stubWMSPlatformHooks) Authorize(userID int64, moduleKey, doctype, action string) (*model.ERPEffectivePermission, error) {
	if s.authErr != nil {
		return nil, s.authErr
	}
	if s.perm != nil {
		return s.perm, nil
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
		CanViewPrice: true,
		CanViewCost:  true,
	}, nil
}

func (s *stubWMSPlatformHooks) NotifyUsers(userIDs []int64, notif model.ERPNotificationInput) error {
	return nil
}

func mockWMSItemRows(id int64, code, name, valMethod string, stdCost, valRate float64, isStock bool) *sqlmock.Rows {
	cols := []string{
		"id", "item_code", "item_name", "item_name_en", "item_group_id", "item_group_name",
		"specification", "description", "stock_uom", "purchase_uom", "sales_uom",
		"uom_conversions", "is_stock_item", "is_sales_item",
		"is_purchase_item", "is_bundle", "is_subcontracted", "default_drop_ship",
		"valuation_method", "standard_cost", "valuation_rate", "default_sell_price",
		"currency", "safety_stock", "reorder_level", "reorder_qty", "lead_time_days",
		"min_order_qty", "has_batch_no", "has_expiry_date", "has_serial_no", "warranty_days",
		"weight_kg", "hs_code", "barcode", "default_warehouse_id", "default_warehouse_name",
		"default_supplier_id", "default_supplier_name", "image_url", "status", "notes",
		"custom_fields", "actual_qty", "projected_qty", "stock_value",
		"created_by", "created_at", "updated_at",
	}
	now := time.Now()
	return sqlmock.NewRows(cols).AddRow(
		id, code, name, "EN-"+name, int64(1), "电子元件",
		"SOP-8", "", "PCS", "PCS", "PCS",
		[]byte(`[]`), isStock, true,
		true, false, false, false,
		valMethod, stdCost, valRate, 250.0,
		"CNY", 10.0, 20.0, 50.0, 7,
		1.0, false, false, false, 365,
		0.25, "854231", "BC-001", int64(1), "默认主仓",
		int64(9), "深圳晶圆厂", "", "active", "",
		[]byte(`{}`), 0.0, 0.0, 0.0,
		int64(1), now, now,
	)
}

func mockWMSBinForUpdateRows(id, itemID, whID int64, actual, ordered, indented, planned, reserved, resProd, resSub, resPlan, resStock, valRate, stockVal float64, fifoJSON string) *sqlmock.Rows {
	cols := []string{
		"id", "item_id", "warehouse_id", "actual_qty", "ordered_qty", "indented_qty", "planned_qty",
		"reserved_qty", "reserved_for_production", "reserved_for_subcontract", "reserved_for_production_plan",
		"reserved_stock", "projected_qty", "valuation_rate", "stock_value", "fifo_queue", "updated_at",
	}
	proj := service.ComputeWMSProjectedQty(actual, ordered, indented, planned, reserved, resProd, resSub, resPlan)
	return sqlmock.NewRows(cols).AddRow(
		id, itemID, whID, actual, ordered, indented, planned,
		reserved, resProd, resSub, resPlan,
		resStock, proj, valRate, stockVal, []byte(fifoJSON), time.Now(),
	)
}

func TestERPWMS_MovingAverageAndFIFOCosting(t *testing.T) {
	// 1. Moving Average: Receipt 10 @ 100 -> Receipt 10 @ 140 -> avg 120 -> Issue 5 -> qty 15, val 1800, diff -600
	r1, err := service.CalculateWMSValuation(service.WMSValuationCalcInput{
		PrevQty: 0, PrevValuationRate: 0, PrevStockValue: 0,
		QtyDelta: 10, IncomingRate: 100, ValuationMethod: model.WMSValuationMovingAverage,
	})
	if err != nil {
		t.Fatalf("receipt 1: %v", err)
	}
	if r1.QtyAfter != 10 || r1.ValuationRate != 100 || r1.StockValue != 1000 || r1.StockValueDiff != 1000 {
		t.Fatalf("unexpected r1: %+v", r1)
	}

	r2, err := service.CalculateWMSValuation(service.WMSValuationCalcInput{
		PrevQty: r1.QtyAfter, PrevValuationRate: r1.ValuationRate, PrevStockValue: r1.StockValue,
		PrevFIFOQueue: r1.FIFOQueue,
		QtyDelta: 10, IncomingRate: 140, ValuationMethod: model.WMSValuationMovingAverage,
	})
	if err != nil {
		t.Fatalf("receipt 2: %v", err)
	}
	if r2.QtyAfter != 20 || r2.ValuationRate != 120 || r2.StockValue != 2400 || r2.StockValueDiff != 1400 {
		t.Fatalf("unexpected r2 (moving average): %+v", r2)
	}
	if len(r2.FIFOQueue) != 2 || r2.FIFOQueue[0].Rate != 100 || r2.FIFOQueue[1].Rate != 140 {
		t.Fatalf("unexpected fifo queue after r2: %+v", r2.FIFOQueue)
	}

	out1, err := service.CalculateWMSValuation(service.WMSValuationCalcInput{
		PrevQty: r2.QtyAfter, PrevValuationRate: r2.ValuationRate, PrevStockValue: r2.StockValue,
		PrevFIFOQueue: r2.FIFOQueue,
		QtyDelta: -5, ValuationMethod: model.WMSValuationMovingAverage,
	})
	if err != nil {
		t.Fatalf("issue 1: %v", err)
	}
	if out1.QtyAfter != 15 || out1.OutgoingRate != 120 || out1.ValuationRate != 120 || out1.StockValue != 1800 || out1.StockValueDiff != -600 {
		t.Fatalf("unexpected out1 (moving average): %+v", out1)
	}
	// FIFO queue should still be updated accurately (5 left of lot 1 @ 100, 10 of lot 2 @ 140)
	if len(out1.FIFOQueue) != 2 || out1.FIFOQueue[0].Qty != 5 || out1.FIFOQueue[0].Rate != 100 {
		t.Fatalf("unexpected fifo queue after issue: %+v", out1.FIFOQueue)
	}

	// 2. FIFO valuation mode: issuing 12 from [10@100, 10@140] consumes 10*100 + 2*140 = 1280, leaving 8*140 = 1120
	fifoOut, err := service.CalculateWMSValuation(service.WMSValuationCalcInput{
		PrevQty: 20, PrevValuationRate: 120, PrevStockValue: 2400,
		PrevFIFOQueue:   []model.FIFOQueueEntry{{Qty: 10, Rate: 100}, {Qty: 10, Rate: 140}},
		QtyDelta:        -12,
		ValuationMethod: model.WMSValuationFIFO,
	})
	if err != nil {
		t.Fatalf("fifo issue: %v", err)
	}
	if fifoOut.QtyAfter != 8 || fifoOut.StockValue != 1120 || fifoOut.ValuationRate != 140 || fifoOut.StockValueDiff != -1280 {
		t.Fatalf("unexpected fifoOut: %+v", fifoOut)
	}
	if len(fifoOut.FIFOQueue) != 1 || fifoOut.FIFOQueue[0].Qty != 8 || fifoOut.FIFOQueue[0].Rate != 140 {
		t.Fatalf("unexpected remaining fifo queue: %+v", fifoOut.FIFOQueue)
	}
}

func TestERPWMS_EightTermProjectedQtyFormula(t *testing.T) {
	// projected_qty = actual + ordered + indented + planned - reserved - reserved_prod - reserved_sub - reserved_prod_plan
	// 100 + 40 + 25 + 30 - 15 - 10 - 5 - 12 = 153
	got := service.ComputeWMSProjectedQty(100, 40, 25, 30, 15, 10, 5, 12)
	if got != 153 {
		t.Fatalf("ComputeWMSProjectedQty = %.4f, want 153", got)
	}

	// Verify deficit scenario (negative projected qty triggers reorder alerts)
	deficit := service.ComputeWMSProjectedQty(5, 0, 0, 0, 12, 3, 2, 0)
	if deficit != -12 {
		t.Fatalf("ComputeWMSProjectedQty deficit = %.4f, want -12", deficit)
	}
}

func TestERPWMS_NegativeStockBlockedByDefaultAndAllowedWhenConfigured(t *testing.T) {
	// 1. Default allow_negative_stock = false -> reject over-issue cleanly in Chinese
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	hooks := &stubWMSPlatformHooks{
		enabled:      true,
		moduleConfig: map[string]any{"allow_negative_stock": false},
	}
	svc := service.NewERPWMSService(repo.NewERPWMSRepo(db), hooks)

	mock.ExpectBegin()
	mock.ExpectExec(`SELECT pg_advisory_xact_lock\(\$1, \$2\)`).WithArgs(int64(880001), int64(42)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(`SELECT i\.id, i\.item_code`).WithArgs(int64(42)).WillReturnRows(mockWMSItemRows(42, "SKU-042", "电源模块", model.WMSValuationMovingAverage, 80, 80, true))
	mock.ExpectQuery(`SELECT id, item_id, warehouse_id`).WithArgs(int64(42), int64(1)).
		WillReturnRows(mockWMSBinForUpdateRows(1, 42, 1, 5, 0, 0, 0, 0, 0, 0, 0, 0, 80, 400, `[{"qty":5,"rate":80}]`))
	mock.ExpectRollback()

	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	_, err = svc.PostStockMoveTx(context.Background(), tx, model.WMSStockMoveRequest{
		VoucherType: "delivery_note",
		VoucherID:   10,
		VoucherNo:   "DN-202612-0001",
		ItemID:      42,
		WarehouseID: 1,
		QtyDelta:    -8, // exceeds available 5
		ActorID:     1,
	})
	_ = tx.Rollback()
	if !errors.Is(err, service.ErrERPInvalidInput) {
		t.Fatalf("expected ErrERPInvalidInput on negative stock, got %v", err)
	}
	if !strings.Contains(err.Error(), "禁止负库存") {
		t.Fatalf("expected clear Chinese negative stock error, got %q", err.Error())
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}

	// 2. When module config sets allow_negative_stock = true -> succeeds
	hooks.moduleConfig["allow_negative_stock"] = true
	mock.ExpectBegin()
	mock.ExpectExec(`SELECT pg_advisory_xact_lock\(\$1, \$2\)`).WithArgs(int64(880001), int64(42)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(`SELECT i\.id, i\.item_code`).WithArgs(int64(42)).WillReturnRows(mockWMSItemRows(42, "SKU-042", "电源模块", model.WMSValuationMovingAverage, 80, 80, true))
	mock.ExpectQuery(`SELECT id, item_id, warehouse_id`).WithArgs(int64(42), int64(1)).
		WillReturnRows(mockWMSBinForUpdateRows(1, 42, 1, 5, 0, 0, 0, 0, 0, 0, 0, 0, 80, 400, `[{"qty":5,"rate":80}]`))
	mock.ExpectQuery(`INSERT INTO erp_stock_bins`).WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(1)))
	mock.ExpectExec(`UPDATE erp_items SET valuation_rate`).WithArgs(80.0, int64(42)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(`INSERT INTO erp_stock_ledger`).WillReturnRows(sqlmock.NewRows([]string{"id", "created_at"}).AddRow(int64(101), time.Now()))
	mock.ExpectCommit()

	tx2, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	mv, err := svc.PostStockMoveTx(context.Background(), tx2, model.WMSStockMoveRequest{
		VoucherType: "delivery_note",
		VoucherID:   11,
		VoucherNo:   "DN-202612-0002",
		ItemID:      42,
		WarehouseID: 1,
		QtyDelta:    -8,
		ActorID:     1,
	})
	if err != nil {
		t.Fatalf("expected negative stock to succeed when enabled, got %v", err)
	}
	if err := tx2.Commit(); err != nil {
		t.Fatal(err)
	}
	if mv.QtyAfter != -3 || mv.StockValue != -240 || mv.StockValueDiff != -640 {
		t.Fatalf("unexpected negative stock move result: %+v", mv)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestERPWMS_AdvisoryLockSortedAscending(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	wmsRepo := repo.NewERPWMSRepo(db)
	mock.ExpectBegin()
	// Unsorted with duplicates [35, 12, 20, 12, 0, -1] MUST lock strictly ascending: 12, 20, 35
	mock.ExpectExec(`SELECT pg_advisory_xact_lock\(\$1, \$2\)`).WithArgs(int64(880001), int64(12)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`SELECT pg_advisory_xact_lock\(\$1, \$2\)`).WithArgs(int64(880001), int64(20)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`SELECT pg_advisory_xact_lock\(\$1, \$2\)`).WithArgs(int64(880001), int64(35)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()

	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	if err := wmsRepo.AcquireItemAdvisoryLocksTx(context.Background(), tx, []int64{35, 12, 20, 12, 0, -1}); err != nil {
		t.Fatalf("AcquireItemAdvisoryLocksTx: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("advisory locks must execute in strictly sorted deduplicated ascending order: %v", err)
	}
}

func TestERPWMS_ReverseStockMoveTxImmutability(t *testing.T) {
	// Cancelling a document MUST NOT delete ledger rows: it acquires sorted item locks,
	// marks original rows is_cancelled=TRUE, updates bins with inverse qty, and APPENDS reversal rows!
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	svc := service.NewERPWMSService(repo.NewERPWMSRepo(db), &stubWMSPlatformHooks{enabled: true})
	now := time.Now()

	mock.ExpectBegin()
	// Active ledger entries for stock_entry #77 (transfer from item 20 and item 10)
	ledgerCols := []string{
		"id", "posting_at", "voucher_type", "voucher_id", "voucher_no", "voucher_item_id",
		"item_id", "warehouse_id", "batch_id", "batch_no", "serial_no",
		"qty_delta", "qty_after", "incoming_rate", "outgoing_rate", "valuation_rate",
		"stock_value", "stock_value_diff", "is_cancelled", "is_reversal", "reversed_ledger_id",
		"project_id", "cost_center_id", "notes", "created_by", "created_at",
	}
	mock.ExpectQuery(`SELECT id, posting_at, voucher_type`).WithArgs("stock_entry", int64(77)).
		WillReturnRows(sqlmock.NewRows(ledgerCols).
			AddRow(int64(501), now, "stock_entry", int64(77), "STK-202612-0077", nil, int64(20), int64(1), nil, "", "", 10.0, 10.0, 50.0, 0.0, 50.0, 500.0, 500.0, false, false, nil, nil, nil, "", int64(1), now).
			AddRow(int64(502), now, "stock_entry", int64(77), "STK-202612-0077", nil, int64(10), int64(1), nil, "", "", -4.0, 6.0, 0.0, 30.0, 30.0, 180.0, -120.0, false, false, nil, nil, nil, "", int64(1), now))

	// MUST sort item_ids [20, 10] -> lock 10 then 20!
	mock.ExpectExec(`SELECT pg_advisory_xact_lock\(\$1, \$2\)`).WithArgs(int64(880001), int64(10)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`SELECT pg_advisory_xact_lock\(\$1, \$2\)`).WithArgs(int64(880001), int64(20)).WillReturnResult(sqlmock.NewResult(0, 1))

	// Reverses in reverse order: first row 502 (item 10, -4 -> +4)
	mock.ExpectExec(`UPDATE erp_stock_ledger SET is_cancelled = TRUE WHERE id = \$1`).WithArgs(int64(502)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(`SELECT i\.id, i\.item_code`).WithArgs(int64(10)).WillReturnRows(mockWMSItemRows(10, "SKU-10", "电阻", model.WMSValuationMovingAverage, 30, 30, true))
	mock.ExpectQuery(`SELECT id, item_id, warehouse_id`).WithArgs(int64(10), int64(1)).
		WillReturnRows(mockWMSBinForUpdateRows(1, 10, 1, 6, 0, 0, 0, 0, 0, 0, 0, 0, 30, 180, `[{"qty":6,"rate":30}]`))
	mock.ExpectQuery(`INSERT INTO erp_stock_bins`).WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(1)))
	mock.ExpectExec(`UPDATE erp_items SET valuation_rate`).WithArgs(30.0, int64(10)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(`INSERT INTO erp_stock_ledger`).WillReturnRows(sqlmock.NewRows([]string{"id", "created_at"}).AddRow(int64(601), now))

	// Next row 501 (item 20, +10 -> -10)
	mock.ExpectExec(`UPDATE erp_stock_ledger SET is_cancelled = TRUE WHERE id = \$1`).WithArgs(int64(501)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(`SELECT i\.id, i\.item_code`).WithArgs(int64(20)).WillReturnRows(mockWMSItemRows(20, "SKU-20", "电容", model.WMSValuationMovingAverage, 50, 50, true))
	mock.ExpectQuery(`SELECT id, item_id, warehouse_id`).WithArgs(int64(20), int64(1)).
		WillReturnRows(mockWMSBinForUpdateRows(2, 20, 1, 10, 0, 0, 0, 0, 0, 0, 0, 0, 50, 500, `[{"qty":10,"rate":50}]`))
	mock.ExpectQuery(`INSERT INTO erp_stock_bins`).WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(2)))
	mock.ExpectExec(`UPDATE erp_items SET valuation_rate`).WithArgs(50.0, int64(20)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(`INSERT INTO erp_stock_ledger`).WillReturnRows(sqlmock.NewRows([]string{"id", "created_at"}).AddRow(int64(602), now))
	mock.ExpectCommit()

	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.ReverseStockMoveTx(context.Background(), tx, "stock_entry", 77, 1); err != nil {
		t.Fatalf("ReverseStockMoveTx: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations (ledger must be append-only with sorted locks): %v", err)
	}
}

func TestERPWMS_LandedCostAllocation(t *testing.T) {
	items := []model.ERPLandedCostItem{
		{ID: 1, ItemID: 10, Qty: 10, BaseAmountCNY: 1000},
		{ID: 2, ItemID: 20, Qty: 20, BaseAmountCNY: 3000},
	}

	// 1. By amount (25% / 75% of 400 = 100 / 300)
	byAmt, err := service.AllocateLandedCostCharges("amount", 400, items)
	if err != nil {
		t.Fatalf("allocate by amount: %v", err)
	}
	if byAmt[0].ApplicableChargesCNY != 100 || byAmt[1].ApplicableChargesCNY != 300 {
		t.Fatalf("unexpected amount allocation: %+v", byAmt)
	}

	// 2. By qty with repeating decimals (100 split 1:1:1 -> exact sum conservation 100.0000)
	three := []model.ERPLandedCostItem{
		{ID: 1, Qty: 1, BaseAmountCNY: 100},
		{ID: 2, Qty: 1, BaseAmountCNY: 100},
		{ID: 3, Qty: 1, BaseAmountCNY: 100},
	}
	byQty, err := service.AllocateLandedCostCharges("qty", 100, three)
	if err != nil {
		t.Fatalf("allocate by qty: %v", err)
	}
	sum := byQty[0].ApplicableChargesCNY + byQty[1].ApplicableChargesCNY + byQty[2].ApplicableChargesCNY
	if math.Abs(sum-100) > 1e-6 {
		t.Fatalf("expected exact sum 100, got %.6f (%+v)", sum, byQty)
	}

	// 3. Manual mismatch rejected
	badManual := []model.ERPLandedCostItem{
		{ID: 1, Qty: 10, ApplicableChargesCNY: 50},
		{ID: 2, Qty: 10, ApplicableChargesCNY: 40},
	}
	if _, err := service.AllocateLandedCostCharges("manual", 100, badManual); !errors.Is(err, service.ErrERPInvalidInput) {
		t.Fatalf("expected ErrERPInvalidInput for manual sum mismatch, got %v", err)
	}
}

func TestERPWMS_RBACCostAndPriceRedaction(t *testing.T) {
	salesPerm := &model.ERPEffectivePermission{
		ModuleKey:    model.ERPModuleWMS,
		CanRead:      true,
		CanViewPrice: true,
		CanViewCost:  false,
	}
	whPerm := &model.ERPEffectivePermission{
		ModuleKey:    model.ERPModuleWMS,
		CanRead:      true,
		CanViewPrice: false,
		CanViewCost:  false,
	}
	purchPerm := &model.ERPEffectivePermission{
		ModuleKey:    model.ERPModuleWMS,
		CanRead:      true,
		CanViewPrice: false,
		CanViewCost:  true,
	}

	// 1. Sales sees qty & sell price, NEVER cost / valuation / stock_value / supplier!
	supID := int64(88)
	item := model.ERPItem{
		ID: 1, ItemCode: "SKU-001", ItemName: "变频器",
		StandardCost: 500, ValuationRate: 520, DefaultSellPrice: 880,
		TotalActualQty: 50, TotalStockValue: 26000,
		DefaultSupplierID: &supID, DefaultSupplierName: "保密工厂A",
	}
	service.RedactItemForPermission(&item, salesPerm)
	if !item.CostRedacted || item.PriceRedacted {
		t.Fatalf("sales item flags wrong: costRedacted=%v priceRedacted=%v", item.CostRedacted, item.PriceRedacted)
	}
	if item.StandardCost != 0 || item.ValuationRate != 0 || item.TotalStockValue != 0 || item.DefaultSupplierID != nil || item.DefaultSupplierName != "" {
		t.Fatalf("sales must NEVER see cost or supplier: %+v", item)
	}
	if item.DefaultSellPrice != 880 || item.TotalActualQty != 50 {
		t.Fatalf("sales should keep qty & sell price: %+v", item)
	}

	// Bin & Ledger redaction for sales
	bin := model.ERPStockBin{
		ItemID: 1, WarehouseID: 1, ActualQty: 50, ProjectedQty: 45,
		ValuationRate: 520, StockValue: 26000,
		FIFOQueue: []model.FIFOQueueEntry{{Qty: 50, Rate: 520}},
	}
	service.RedactBinForPermission(&bin, salesPerm)
	if !bin.CostRedacted || bin.ValuationRate != 0 || bin.StockValue != 0 || bin.FIFOQueue != nil {
		t.Fatalf("sales bin must redact valuation & stock_value: %+v", bin)
	}
	if bin.ActualQty != 50 || bin.ProjectedQty != 45 {
		t.Fatalf("sales bin must preserve quantities: %+v", bin)
	}

	ledger := model.ERPStockLedgerEntry{
		QtyDelta: 10, QtyAfter: 50, IncomingRate: 520, OutgoingRate: 520,
		ValuationRate: 520, StockValue: 26000, StockValueDiff: 5200,
	}
	service.RedactLedgerForPermission(&ledger, salesPerm)
	if !ledger.CostRedacted || ledger.IncomingRate != 0 || ledger.ValuationRate != 0 || ledger.StockValue != 0 || ledger.StockValueDiff != 0 {
		t.Fatalf("sales ledger must redact all cost/value fields: %+v", ledger)
	}

	// 2. Warehouse keeper hides BOTH sell price and cost, and forces Delivery Note print_without_amount=true
	dn := model.ERPDeliveryNote{
		DNNo: "DN-1", TotalQty: 10, TotalAmount: 8800, TotalCostCNY: 5200, PrintWithoutAmount: false,
		Items: []model.ERPDeliveryNoteItem{{Qty: 10, UnitPrice: 880, Amount: 8800, CostRateCNY: 520, CostAmountCNY: 5200}},
	}
	service.RedactDeliveryNoteForPermission(&dn, whPerm)
	if !dn.CostRedacted || !dn.PriceRedacted || !dn.PrintWithoutAmount || dn.TotalAmount != 0 || dn.TotalCostCNY != 0 {
		t.Fatalf("warehouse keeper delivery note must hide both price & cost and force print_without_amount: %+v", dn)
	}
	if dn.Items[0].UnitPrice != 0 || dn.Items[0].Amount != 0 || dn.Items[0].CostRateCNY != 0 {
		t.Fatalf("warehouse keeper delivery note items leaked price/cost: %+v", dn.Items[0])
	}

	// 3. Purchase manager sees cost/supplier, hides selling price
	itemForPurch := model.ERPItem{
		StandardCost: 500, ValuationRate: 520, DefaultSellPrice: 880,
		DefaultSupplierID: &supID, DefaultSupplierName: "工厂A",
	}
	service.RedactItemForPermission(&itemForPurch, purchPerm)
	if itemForPurch.CostRedacted || !itemForPurch.PriceRedacted || itemForPurch.DefaultSellPrice != 0 || itemForPurch.ValuationRate != 520 {
		t.Fatalf("purchasing must keep cost and redact sell price: %+v", itemForPurch)
	}

	// 4. Service GetSummary & WorkspaceKPIProvider redact TotalStockValue / omit value card for sales!
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	svc := service.NewERPWMSService(repo.NewERPWMSRepo(db), &stubWMSPlatformHooks{enabled: true, perm: salesPerm})

	mock.ExpectQuery(`SELECT\s+\(SELECT COUNT`).WillReturnRows(sqlmock.NewRows([]string{
		"total_items", "active_items", "total_warehouses", "total_qty", "total_val",
		"low_stock", "expiring", "transit", "drafts",
	}).AddRow(int64(25), int64(20), int64(3), 450.0, 98000.0, int64(2), int64(1), int64(1), int64(0)))

	sum, err := svc.GetSummary(context.Background(), 7)
	if err != nil {
		t.Fatalf("GetSummary: %v", err)
	}
	if sum.CanViewCost || !sum.CanViewPrice || sum.TotalStockValue != 0 || sum.TotalStockQty != 450 {
		t.Fatalf("sales summary must redact TotalStockValue=0 while preserving qty: %+v", sum)
	}

	mock.ExpectQuery(`SELECT\s+\(SELECT COUNT`).WillReturnRows(sqlmock.NewRows([]string{
		"total_items", "active_items", "total_warehouses", "total_qty", "total_val",
		"low_stock", "expiring", "transit", "drafts",
	}).AddRow(int64(25), int64(20), int64(3), 450.0, 98000.0, int64(2), int64(1), int64(1), int64(0)))
	mock.ExpectQuery(`SELECT i\.id, i\.item_code`).WillReturnRows(sqlmock.NewRows([]string{
		"id", "item_code", "item_name", "stock_uom", "wh_id", "wh_name",
		"actual", "proj", "safety", "reorder_lvl", "reorder_qty", "sup_id", "sup_name", "val_rate",
	}))

	cards, _, err := svc.WorkspaceKPIProvider(context.Background(), 7)
	if err != nil {
		t.Fatalf("WorkspaceKPIProvider: %v", err)
	}
	for _, c := range cards {
		if c.ID == "wms_stock_value" {
			t.Fatalf("sales user must NEVER receive wms_stock_value KPI card")
		}
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestERPWMS_WarehouseAndItemGroupTrees(t *testing.T) {
	p1 := int64(1)
	whTree := service.BuildWarehouseTree([]model.ERPWarehouse{
		{ID: 1, Code: "WH-ROOT", Name: "总仓", IsGroup: true},
		{ID: 2, Code: "WH-MAIN", Name: "默认主仓", ParentID: &p1},
		{ID: 3, Code: "WH-REJECT", Name: "不良品拒收仓", ParentID: &p1, IsRejectedWarehouse: true},
	})
	if len(whTree) != 1 || len(whTree[0].Children) != 2 {
		t.Fatalf("unexpected warehouse tree: %+v", whTree)
	}

	grpTree := service.BuildItemGroupTree([]model.ERPItemGroup{
		{ID: 1, Code: "ALL", Name: "全部物料", IsGroup: true},
		{ID: 2, Code: "ELEC", Name: "电子元件", ParentID: &p1},
	})
	if len(grpTree) != 1 || len(grpTree[0].Children) != 1 || grpTree[0].Children[0].Code != "ELEC" {
		t.Fatalf("unexpected item group tree: %+v", grpTree)
	}
}

func TestERPWMS_Migration088SQLIdempotencyAndSeeds(t *testing.T) {
	sqlPath := filepath.Join("..", "..", "migrations", "088_erp_wms_inventory.sql")
	raw, err := os.ReadFile(sqlPath)
	if err != nil {
		t.Fatalf("read 088_erp_wms_inventory.sql: %v", err)
	}
	content := string(raw)

	requiredTables := []string{
		"erp_item_groups", "erp_warehouses", "erp_items", "erp_item_party_codes",
		"erp_product_bundles", "erp_product_bundle_items",
		"erp_price_lists", "erp_item_prices",
		"erp_stock_bins", "erp_stock_batches", "erp_stock_serials",
		"erp_stock_ledger", "erp_stock_entries", "erp_stock_entry_items",
		"erp_stock_reconciliations", "erp_stock_reconciliation_items",
		"erp_purchase_receipts", "erp_purchase_receipt_items",
		"erp_delivery_notes", "erp_delivery_note_items",
		"erp_stock_reservations", "erp_pick_lists", "erp_pick_list_items",
		"erp_landed_cost_vouchers", "erp_landed_cost_items", "erp_landed_cost_charges",
	}
	for _, tbl := range requiredTables {
		if !strings.Contains(content, "CREATE TABLE IF NOT EXISTS "+tbl) {
			t.Errorf("migration 088 missing CREATE TABLE IF NOT EXISTS %s", tbl)
		}
	}

	requiredSeeds := []string{
		"默认主仓", "在途仓", "不良品拒收仓",
		"电子元件", "成品设备", "包装耗材", "备品备件",
		"ADD COLUMN IF NOT EXISTS item_id",
		"ADD COLUMN IF NOT EXISTS warehouse_id",
		"ADD COLUMN IF NOT EXISTS fulfillment_mode",
		"DEFAULT 'dropship'",
	}
	for _, seed := range requiredSeeds {
		if !strings.Contains(content, seed) {
			t.Errorf("migration 088 missing required seed/DDL %q", seed)
		}
	}
}
