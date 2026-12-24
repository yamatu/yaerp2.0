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

// ============================================================================
// Test Doubles: Mock WMSStockPoster & Mock ERPPlatformHooks
// ============================================================================

type mfgMockWMSPoster struct {
	moves       []model.WMSStockMoveRequest
	failOnIndex int // 1-based index to simulate failure; 0 disables failure
	valRates    map[int64]float64
}

func (m *mfgMockWMSPoster) PostStockMoveTx(_ context.Context, _ *sql.Tx, req model.WMSStockMoveRequest) (*model.WMSStockMoveResult, error) {
	m.moves = append(m.moves, req)
	if m.failOnIndex > 0 && len(m.moves) == m.failOnIndex {
		return nil, errors.New("simulated wms insufficient stock")
	}
	rate := req.IncomingRate
	if rate <= 0 && m.valRates != nil {
		rate = m.valRates[req.ItemID]
	}
	if rate <= 0 {
		rate = 10.0
	}
	valDiff := req.QtyDelta * rate
	return &model.WMSStockMoveResult{
		LedgerID:       int64(len(m.moves)),
		ItemID:         req.ItemID,
		WarehouseID:    req.WarehouseID,
		QtyAfter:       100 + req.QtyDelta,
		ValuationRate:  rate,
		StockValue:     (100 + req.QtyDelta) * rate,
		StockValueDiff: valDiff,
	}, nil
}

func (m *mfgMockWMSPoster) ReverseStockMoveTx(_ context.Context, _ *sql.Tx, _ string, _ int64, _ int64) error {
	return nil
}

func (m *mfgMockWMSPoster) GetItemValuationRate(_ context.Context, itemID, _ int64) (float64, error) {
	if m.valRates != nil {
		return m.valRates[itemID], nil
	}
	return 0, nil
}

func (m *mfgMockWMSPoster) GetProjectedQty(_ context.Context, itemID, warehouseID int64) (model.WMSBinSummary, error) {
	return model.WMSBinSummary{ItemID: itemID, WarehouseID: warehouseID}, nil
}

type mfgMockPlatformHooks struct {
	canViewCost bool
	docSeq      int
	links       []model.ERPDocumentLinkInput
	activities  []model.ERPDocumentActivityInput
}

func (m *mfgMockPlatformHooks) IsModuleEnabled(_ string) bool          { return true }
func (m *mfgMockPlatformHooks) ModuleConfig(_ string) map[string]any   { return map[string]any{} }
func (m *mfgMockPlatformHooks) NotifyUsers(_ []int64, _ model.ERPNotificationInput) error {
	return nil
}
func (m *mfgMockPlatformHooks) EvaluateWorkflow(_ context.Context, _ *sql.Tx, _ model.ERPWorkflowEvalInput) (*model.ERPWorkflowEvalResult, error) {
	return &model.ERPWorkflowEvalResult{RequiresApproval: false}, nil
}
func (m *mfgMockPlatformHooks) NextDocNo(_ context.Context, _ *sql.Tx, doctype string) (string, error) {
	m.docSeq++
	return strings.ToUpper(doctype) + "-TEST-0001", nil
}
func (m *mfgMockPlatformHooks) RecordLink(_ context.Context, _ *sql.Tx, link model.ERPDocumentLinkInput) error {
	m.links = append(m.links, link)
	return nil
}
func (m *mfgMockPlatformHooks) LogActivity(_ context.Context, _ *sql.Tx, act model.ERPDocumentActivityInput) error {
	m.activities = append(m.activities, act)
	return nil
}
func (m *mfgMockPlatformHooks) Authorize(_ int64, moduleKey, doctype, _ string) (*model.ERPEffectivePermission, error) {
	return &model.ERPEffectivePermission{
		ModuleKey:    moduleKey,
		Doctype:      doctype,
		CanRead:      true,
		CanCreate:    true,
		CanWrite:     true,
		CanDelete:    true,
		CanSubmit:    true,
		CanCancel:    true,
		CanExport:    true,
		CanPrint:     true,
		CanViewPrice: true,
		CanViewCost:  m.canViewCost,
	}, nil
}

func mfgFloatPtr(v float64) *float64 { return &v }
func mfgAlmostEqual(a, b, tol float64) bool {
	return math.Abs(a-b) <= tol
}

// ============================================================================
// 1. BOM Cycle Rejection (Self-loop, Multi-hop Cycle, and Recursive CTE Cycle)
// ============================================================================

func TestERPMfg_BOMCycleRejection(t *testing.T) {
	// 1a. Direct self-loop: BOM 1 -> BOM 1
	selfID := int64(1)
	selfMap := map[int64]*model.ERPBOM{
		1: {
			ID: 1, BOMNo: "BOM-SELF", OutputQty: 1,
			Items: []model.ERPBOMItem{
				{ID: 10, BOMID: 1, ItemID: 100, ItemSKU: "FG-1", SubBOMID: &selfID, Qty: 1, UOM: "PCS"},
			},
		},
	}
	if _, err := service.ExplodeBOMGraph(1, 1, selfMap); !errors.Is(err, service.ErrERPBOMCycle) {
		t.Fatalf("expected ErrERPBOMCycle for self-loop, got: %v", err)
	}

	// 1b. Transitive 3-hop circular BOM: BOM 1 -> BOM 2 -> BOM 3 -> BOM 1
	id1, id2, id3 := int64(1), int64(2), int64(3)
	cycleMap := map[int64]*model.ERPBOM{
		1: {
			ID: 1, BOMNo: "BOM-A", OutputQty: 1,
			Items: []model.ERPBOMItem{{ID: 11, BOMID: 1, ItemID: 200, ItemSKU: "SUB-B", SubBOMID: &id2, Qty: 1, UOM: "PCS"}},
		},
		2: {
			ID: 2, BOMNo: "BOM-B", OutputQty: 1,
			Items: []model.ERPBOMItem{{ID: 12, BOMID: 2, ItemID: 300, ItemSKU: "SUB-C", SubBOMID: &id3, Qty: 2, UOM: "PCS"}},
		},
		3: {
			ID: 3, BOMNo: "BOM-C", OutputQty: 1,
			Items: []model.ERPBOMItem{{ID: 13, BOMID: 3, ItemID: 100, ItemSKU: "FG-A", SubBOMID: &id1, Qty: 1, UOM: "PCS"}},
		},
	}
	if _, err := service.ExplodeBOMGraph(1, 5, cycleMap); !errors.Is(err, service.ErrERPBOMCycle) {
		t.Fatalf("expected ErrERPBOMCycle for A->B->C->A cycle, got: %v", err)
	}

	// 1c. Recursive CTE row-level cycle flag rejection
	root := &model.ERPBOM{ID: 1, BOMNo: "BOM-A", OutputQty: 1}
	cteRows := []repo.BOMExplosionRow{
		{ParentBOMID: 1, BOMItemID: 11, Level: 1, ItemID: 200, SubBOMID: &id2, EffectiveQty: 1, IsCycle: false},
		{ParentBOMID: 2, BOMItemID: 12, Level: 2, ItemID: 100, SubBOMID: &id1, EffectiveQty: 1, IsCycle: true},
	}
	if _, err := service.BuildBOMExplosionFromCTERows(root, 10, cteRows, true); !errors.Is(err, service.ErrERPBOMCycle) {
		t.Fatalf("expected ErrERPBOMCycle from CTE cycle flag, got: %v", err)
	}
}

// ============================================================================
// 2. Multi-level BOM Explosion & Cost Rollup (Materials + Operations + Process Loss)
// ============================================================================

func TestERPMfg_MultiLevelBOMExplosionAndCostRollup(t *testing.T) {
	subBOMID := int64(2)

	// Level 2 sub-assembly BOM (makes 2 sub-assemblies per batch):
	//   - 4 x SCREW-M3 (unit cost 0.50, scrap 0%)
	//   - 2 x PCB-MAIN (unit cost 20.00, scrap 5%)
	//   - Operation: 30 mins @ 60/hr = 30.00
	subBOM := &model.ERPBOM{
		ID: 2, BOMNo: "BOM-SUB-01", ItemID: 20, ItemSKU: "SUB-CTRL", ItemName: "主控模块",
		OutputQty: 2, UOM: "PCS", WithOperations: true, RMCostSource: "manual",
		Items: []model.ERPBOMItem{
			{ID: 21, BOMID: 2, ItemID: 101, ItemSKU: "SCREW-M3", ItemName: "M3 螺丝", Qty: 4, UOM: "PCS", UnitCost: 0.50},
			{ID: 22, BOMID: 2, ItemID: 102, ItemSKU: "PCB-MAIN", ItemName: "主控板", Qty: 2, UOM: "PCS", ScrapPct: 5, UnitCost: 20.00},
		},
		Operations: []model.ERPBOMOperation{
			{ID: 31, BOMID: 2, Seq: 10, OperationName: "模块焊接", TimeMins: 30, HourlyRate: 60.0},
		},
	}
	service.ComputeBOMCostRollup(subBOM, nil, nil)
	// Sub-BOM expected:
	//   RM = 4*0.50 + 2*1.05*20 = 2.00 + 42.00 = 44.00
	//   Op = (30/60)*60 = 30.00
	//   Total = 74.00, UnitCost (output_qty=2) = 37.00
	if !mfgAlmostEqual(subBOM.RawMaterialCost, 44.0, 0.001) {
		t.Fatalf("subBOM.RawMaterialCost = %.4f, want 44.0", subBOM.RawMaterialCost)
	}
	if !mfgAlmostEqual(subBOM.OperatingCost, 30.0, 0.001) {
		t.Fatalf("subBOM.OperatingCost = %.4f, want 30.0", subBOM.OperatingCost)
	}
	if !mfgAlmostEqual(subBOM.UnitCost, 37.0, 0.001) {
		t.Fatalf("subBOM.UnitCost = %.4f, want 37.0", subBOM.UnitCost)
	}

	// Level 1 Finished Good BOM (makes 1 unit, 10% process loss, 1.00 scrap recovery):
	//   - 1 x SUB-CTRL (linked to subBOMID=2 -> rolls up unit_cost 37.00)
	//   - 6 x SCREW-M3 (unit cost via valuation lookup = 0.50)
	//   - 1 x SHELL-ALU (unit cost via valuation lookup = 15.00)
	//   - Operation: 45 mins @ 100/hr = 75.00
	fgBOM := &model.ERPBOM{
		ID: 1, BOMNo: "BOM-FG-01", ItemID: 10, ItemSKU: "FG-LAMP-01", ItemName: "智能台灯",
		OutputQty: 1, UOM: "PCS", WithOperations: true, RMCostSource: "valuation",
		ProcessLossPct: 10, ScrapRecoveryValue: 1.0,
		Items: []model.ERPBOMItem{
			{ID: 11, BOMID: 1, ItemID: 20, ItemSKU: "SUB-CTRL", ItemName: "主控模块", SubBOMID: &subBOMID, Qty: 1, UOM: "PCS"},
			{ID: 12, BOMID: 1, ItemID: 101, ItemSKU: "SCREW-M3", ItemName: "M3 螺丝", Qty: 6, UOM: "PCS"},
			{ID: 13, BOMID: 1, ItemID: 103, ItemSKU: "SHELL-ALU", ItemName: "铝合金外壳", Qty: 1, UOM: "PCS"},
		},
		Operations: []model.ERPBOMOperation{
			{ID: 41, BOMID: 1, Seq: 10, OperationName: "整机组装", TimeMins: 45, HourlyRate: 100.0},
		},
	}

	valLookup := func(itemID int64, _ *int64) float64 {
		switch itemID {
		case 101:
			return 0.50
		case 103:
			return 15.00
		default:
			return 0
		}
	}
	service.ComputeBOMCostRollup(fgBOM, map[int64]float64{2: subBOM.UnitCost}, valLookup)
	// FG BOM expected:
	//   RM = 1*37.00 + 6*0.50 + 1*15.00 = 37 + 3 + 15 = 55.00
	//   Op = (45/60)*100 = 75.00
	//   Total = 55 + 75 - 1.00 = 129.00
	//   Effective output = 1 * (1 - 0.10) = 0.90 -> UnitCost = 129.00 / 0.90 = 143.3333
	if !mfgAlmostEqual(fgBOM.RawMaterialCost, 55.0, 0.001) {
		t.Fatalf("fgBOM.RawMaterialCost = %.4f, want 55.0", fgBOM.RawMaterialCost)
	}
	if !mfgAlmostEqual(fgBOM.OperatingCost, 75.0, 0.001) {
		t.Fatalf("fgBOM.OperatingCost = %.4f, want 75.0", fgBOM.OperatingCost)
	}
	if !mfgAlmostEqual(fgBOM.TotalCost, 129.0, 0.001) {
		t.Fatalf("fgBOM.TotalCost = %.4f, want 129.0", fgBOM.TotalCost)
	}
	if !mfgAlmostEqual(fgBOM.UnitCost, 143.3333, 0.001) {
		t.Fatalf("fgBOM.UnitCost = %.4f, want 143.3333", fgBOM.UnitCost)
	}

	// Explode for TargetQty = 10 finished units:
	//   - SCREW-M3: 10*6 (direct) + 10*(4/2) (via SUB-CTRL) = 60 + 20 = 80
	//   - PCB-MAIN: 10*(2*1.05/2) = 10.5
	//   - SHELL-ALU: 10*1 = 10
	exp, err := service.ExplodeBOMGraph(1, 10, map[int64]*model.ERPBOM{1: fgBOM, 2: subBOM})
	if err != nil {
		t.Fatalf("ExplodeBOMGraph failed: %v", err)
	}
	if exp.MaxDepth != 2 {
		t.Fatalf("MaxDepth = %d, want 2", exp.MaxDepth)
	}
	leafBySKU := make(map[string]model.ERPBOMLeafRequirement)
	for _, lr := range exp.LeafRequirements {
		leafBySKU[lr.ItemSKU] = lr
	}
	if !mfgAlmostEqual(leafBySKU["SCREW-M3"].RequiredQty, 80.0, 0.001) {
		t.Fatalf("exploded SCREW-M3 qty = %.4f, want 80", leafBySKU["SCREW-M3"].RequiredQty)
	}
	if !mfgAlmostEqual(leafBySKU["PCB-MAIN"].RequiredQty, 10.5, 0.001) {
		t.Fatalf("exploded PCB-MAIN qty = %.4f, want 10.5", leafBySKU["PCB-MAIN"].RequiredQty)
	}
	if !mfgAlmostEqual(leafBySKU["SHELL-ALU"].RequiredQty, 10.0, 0.001) {
		t.Fatalf("exploded SHELL-ALU qty = %.4f, want 10", leafBySKU["SHELL-ALU"].RequiredQty)
	}
}

// ============================================================================
// 3. Work Order Transactional WMS Posting (2-step WIP & 1-step skip_wip_transfer)
// ============================================================================

func mockWorkOrderHeaderRow(id int64, status string, skipWIP bool, planned, transferred, produced, matCost, opCost float64) *sqlmock.Rows {
	now := time.Now()
	cols := []string{
		"id", "wo_no", "bom_id", "bom_no", "item_id", "item_sku", "item_name",
		"planned_qty", "transferred_qty", "produced_qty", "scrap_qty", "uom",
		"trade_order_id", "trade_order_no", "production_plan_id", "project_id",
		"source_warehouse_id", "wip_warehouse_id", "fg_warehouse_id", "skip_wip_transfer",
		"qc_template_id", "planned_start", "planned_end", "actual_start", "actual_end",
		"planned_cost", "actual_material_cost", "actual_operating_cost",
		"status", "owner_id", "owner_name", "notes",
		"custom_fields", "created_by", "created_at", "updated_at",
	}
	return sqlmock.NewRows(cols).AddRow(
		id, "WO-202604-0001", int64(1), "BOM-FG-01", int64(10), "FG-LAMP-01", "智能台灯",
		planned, transferred, produced, 0.0, "PCS",
		int64(500), "TO-2026-001", nil, nil,
		int64(1), int64(2), int64(3), skipWIP,
		nil, nil, nil, nil, nil,
		500.0, matCost, opCost,
		status, int64(1), "admin", "",
		[]byte(`{}`), int64(1), now, now,
	)
}

func mockWorkOrderItemsRows(woID int64, transferred, consumed float64) *sqlmock.Rows {
	cols := []string{
		"id", "work_order_id", "line_no", "item_id", "item_sku", "item_name", "source_warehouse_id",
		"uom", "required_qty", "transferred_qty", "consumed_qty", "unit_cost", "actual_cost",
	}
	return sqlmock.NewRows(cols).
		AddRow(int64(101), woID, 1, int64(1001), "RM-LED", "LED 灯珠", int64(1), "PCS", 20.0, transferred, consumed, 5.0, 0.0).
		AddRow(int64(102), woID, 2, int64(1002), "RM-CASE", "外壳", int64(1), "PCS", 10.0, transferred/2, consumed/2, 15.0, 0.0)
}

func mockEmptyWOOpsRows() *sqlmock.Rows {
	return sqlmock.NewRows([]string{
		"id", "work_order_id", "seq", "operation_id", "operation_name", "workstation_id", "workstation_name",
		"planned_time_mins", "actual_time_mins", "hourly_rate", "planned_operating_cost",
		"actual_operating_cost", "completed_qty", "status",
	})
}

func TestERPMfg_WorkOrderTransactionalWMSPosting(t *testing.T) {
	ctx := context.Background()

	t.Run("2-step WIP issue and completion", func(t *testing.T) {
		db, mock, err := sqlmock.New()
		if err != nil {
			t.Fatalf("sqlmock.New: %v", err)
		}
		defer db.Close()

		wms := &mfgMockWMSPoster{valRates: map[int64]float64{1001: 6.0, 1002: 18.0}}
		hooks := &mfgMockPlatformHooks{canViewCost: true}
		svc := service.NewERPMfgQCService(repo.NewERPMfgQCRepo(db), hooks, wms)

		// --- Step A: IssueWorkOrderMaterials (Source WH 1 -> WIP WH 2) ---
		mock.ExpectBegin()
		mock.ExpectQuery(`FROM erp_work_orders w`).WithArgs(int64(1)).WillReturnRows(mockWorkOrderHeaderRow(1, "not_started", false, 10, 0, 0, 0, 50))
		mock.ExpectQuery(`FROM erp_work_order_items`).WithArgs(int64(1)).WillReturnRows(mockWorkOrderItemsRows(1, 0, 0))
		mock.ExpectQuery(`FROM erp_work_order_operations`).WithArgs(int64(1)).WillReturnRows(mockEmptyWOOpsRows())
		mock.ExpectExec(`UPDATE erp_work_order_items`).WillReturnResult(sqlmock.NewResult(0, 1))
		mock.ExpectExec(`UPDATE erp_work_order_items`).WillReturnResult(sqlmock.NewResult(0, 1))
		mock.ExpectExec(`UPDATE erp_work_orders`).WillReturnResult(sqlmock.NewResult(0, 1))
		mock.ExpectCommit()
		// Post-commit reload
		mock.ExpectQuery(`FROM erp_work_orders w`).WithArgs(int64(1)).WillReturnRows(mockWorkOrderHeaderRow(1, "in_process", false, 10, 10, 0, 0, 50))
		mock.ExpectQuery(`FROM erp_work_order_items`).WithArgs(int64(1)).WillReturnRows(mockWorkOrderItemsRows(1, 20, 0))
		mock.ExpectQuery(`FROM erp_work_order_operations`).WithArgs(int64(1)).WillReturnRows(mockEmptyWOOpsRows())

		wo, err := svc.IssueWorkOrderMaterials(ctx, 1, 1, 1, &model.WorkOrderIssueMaterialsRequest{})
		if err != nil {
			t.Fatalf("IssueWorkOrderMaterials failed: %v", err)
		}
		if wo.Status != "in_process" {
			t.Fatalf("wo.Status = %q, want in_process", wo.Status)
		}
		// Expect 4 stock moves: 2 items x (outbound src WH 1 + inbound WIP WH 2)
		if len(wms.moves) != 4 {
			t.Fatalf("expected 4 mfg_issue moves, got %d", len(wms.moves))
		}
		if wms.moves[0].VoucherType != "mfg_issue" || wms.moves[0].WarehouseID != 1 || wms.moves[0].QtyDelta != -20 {
			t.Fatalf("unexpected move[0]: %+v", wms.moves[0])
		}
		if wms.moves[1].VoucherType != "mfg_issue" || wms.moves[1].WarehouseID != 2 || wms.moves[1].QtyDelta != 20 || wms.moves[1].IncomingRate != 6.0 {
			t.Fatalf("unexpected move[1]: %+v", wms.moves[1])
		}

		// --- Step B: CompleteWorkOrder (Backflush WIP WH 2 -> FG WH 3) ---
		wms.moves = nil
		mock.ExpectBegin()
		mock.ExpectQuery(`FROM erp_work_orders w`).WithArgs(int64(1)).WillReturnRows(mockWorkOrderHeaderRow(1, "in_process", false, 10, 10, 0, 0, 50))
		mock.ExpectQuery(`FROM erp_work_order_items`).WithArgs(int64(1)).WillReturnRows(mockWorkOrderItemsRows(1, 20, 0))
		mock.ExpectQuery(`FROM erp_work_order_operations`).WithArgs(int64(1)).WillReturnRows(mockEmptyWOOpsRows())
		mock.ExpectExec(`UPDATE erp_work_order_items`).WillReturnResult(sqlmock.NewResult(0, 1))
		mock.ExpectExec(`UPDATE erp_work_order_items`).WillReturnResult(sqlmock.NewResult(0, 1))
		mock.ExpectExec(`UPDATE erp_work_orders`).WillReturnResult(sqlmock.NewResult(0, 1))
		mock.ExpectCommit()
		mock.ExpectQuery(`FROM erp_work_orders w`).WithArgs(int64(1)).WillReturnRows(mockWorkOrderHeaderRow(1, "completed", false, 10, 10, 10, 300, 50))
		mock.ExpectQuery(`FROM erp_work_order_items`).WithArgs(int64(1)).WillReturnRows(mockWorkOrderItemsRows(1, 20, 20))
		mock.ExpectQuery(`FROM erp_work_order_operations`).WithArgs(int64(1)).WillReturnRows(mockEmptyWOOpsRows())

		completed, err := svc.CompleteWorkOrder(ctx, 1, 1, 1, &model.WorkOrderCompleteRequest{CompletedQty: 10})
		if err != nil {
			t.Fatalf("CompleteWorkOrder failed: %v", err)
		}
		if completed.Status != "completed" {
			t.Fatalf("completed.Status = %q, want completed", completed.Status)
		}
		// Expect 3 moves: 2 RM deductions from WIP WH 2 + 1 FG receipt into FG WH 3
		// Material cost = 20*6 + 10*18 = 120 + 180 = 300; Operating cost = 50 -> FG unit cost = (300+50)/10 = 35.0
		if len(wms.moves) != 3 {
			t.Fatalf("expected 3 mfg_receipt moves, got %d", len(wms.moves))
		}
		if wms.moves[0].WarehouseID != 2 || wms.moves[0].QtyDelta != -20 || wms.moves[0].VoucherType != "mfg_receipt" {
			t.Fatalf("unexpected backflush move[0]: %+v", wms.moves[0])
		}
		if wms.moves[2].WarehouseID != 3 || wms.moves[2].QtyDelta != 10 || !mfgAlmostEqual(wms.moves[2].IncomingRate, 35.0, 0.001) {
			t.Fatalf("unexpected FG receipt move[2]: %+v (want rate 35.0)", wms.moves[2])
		}
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Fatalf("sqlmock expectations: %v", err)
		}
	})

	t.Run("1-step skip_wip_transfer mode & rollback on WMS error", func(t *testing.T) {
		db, mock, err := sqlmock.New()
		if err != nil {
			t.Fatalf("sqlmock.New: %v", err)
		}
		defer db.Close()

		wms := &mfgMockWMSPoster{valRates: map[int64]float64{1001: 5.0, 1002: 15.0}}
		svc := service.NewERPMfgQCService(repo.NewERPMfgQCRepo(db), &mfgMockPlatformHooks{canViewCost: true}, wms)

		// IssueMaterials must be rejected in skip_wip_transfer=true mode
		mock.ExpectBegin()
		mock.ExpectQuery(`FROM erp_work_orders w`).WithArgs(int64(2)).WillReturnRows(mockWorkOrderHeaderRow(2, "in_process", true, 10, 0, 0, 0, 0))
		mock.ExpectQuery(`FROM erp_work_order_items`).WithArgs(int64(2)).WillReturnRows(mockWorkOrderItemsRows(2, 0, 0))
		mock.ExpectQuery(`FROM erp_work_order_operations`).WithArgs(int64(2)).WillReturnRows(mockEmptyWOOpsRows())
		mock.ExpectRollback()
		if _, err := svc.IssueWorkOrderMaterials(ctx, 1, 1, 2, nil); !errors.Is(err, service.ErrERPInvalidInput) {
			t.Fatalf("expected ErrERPInvalidInput for skip_wip_transfer issue, got: %v", err)
		}

		// Direct 1-step CompleteWorkOrder deducts from Source WH 1 (not WIP WH 2!)
		mock.ExpectBegin()
		mock.ExpectQuery(`FROM erp_work_orders w`).WithArgs(int64(2)).WillReturnRows(mockWorkOrderHeaderRow(2, "in_process", true, 10, 0, 0, 0, 0))
		mock.ExpectQuery(`FROM erp_work_order_items`).WithArgs(int64(2)).WillReturnRows(mockWorkOrderItemsRows(2, 0, 0))
		mock.ExpectQuery(`FROM erp_work_order_operations`).WithArgs(int64(2)).WillReturnRows(mockEmptyWOOpsRows())
		mock.ExpectExec(`UPDATE erp_work_order_items`).WillReturnResult(sqlmock.NewResult(0, 1))
		mock.ExpectExec(`UPDATE erp_work_order_items`).WillReturnResult(sqlmock.NewResult(0, 1))
		mock.ExpectExec(`UPDATE erp_work_orders`).WillReturnResult(sqlmock.NewResult(0, 1))
		mock.ExpectCommit()
		mock.ExpectQuery(`FROM erp_work_orders w`).WithArgs(int64(2)).WillReturnRows(mockWorkOrderHeaderRow(2, "completed", true, 10, 10, 10, 250, 0))
		mock.ExpectQuery(`FROM erp_work_order_items`).WithArgs(int64(2)).WillReturnRows(mockWorkOrderItemsRows(2, 20, 20))
		mock.ExpectQuery(`FROM erp_work_order_operations`).WithArgs(int64(2)).WillReturnRows(mockEmptyWOOpsRows())

		if _, err := svc.CompleteWorkOrder(ctx, 1, 1, 2, &model.WorkOrderCompleteRequest{CompletedQty: 10}); err != nil {
			t.Fatalf("1-step CompleteWorkOrder failed: %v", err)
		}
		if len(wms.moves) != 3 || wms.moves[0].WarehouseID != 1 || wms.moves[1].WarehouseID != 1 || wms.moves[2].WarehouseID != 3 {
			t.Fatalf("expected 1-step moves from WH 1 -> WH 3, got: %+v", wms.moves)
		}

		// Simulate WMS failure -> must rollback transaction cleanly
		wms.moves = nil
		wms.failOnIndex = 2
		mock.ExpectBegin()
		mock.ExpectQuery(`FROM erp_work_orders w`).WithArgs(int64(2)).WillReturnRows(mockWorkOrderHeaderRow(2, "in_process", true, 10, 0, 0, 0, 0))
		mock.ExpectQuery(`FROM erp_work_order_items`).WithArgs(int64(2)).WillReturnRows(mockWorkOrderItemsRows(2, 0, 0))
		mock.ExpectQuery(`FROM erp_work_order_operations`).WithArgs(int64(2)).WillReturnRows(mockEmptyWOOpsRows())
		mock.ExpectExec(`UPDATE erp_work_order_items`).WillReturnResult(sqlmock.NewResult(0, 1))
		mock.ExpectRollback()
		if _, err := svc.CompleteWorkOrder(ctx, 1, 1, 2, &model.WorkOrderCompleteRequest{CompletedQty: 10}); err == nil {
			t.Fatalf("expected error on simulated WMS failure")
		}
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Fatalf("sqlmock expectations: %v", err)
		}
	})
}

// ============================================================================
// 4. Subcontract Unit Valuation & RBAC Cost Redaction
// ============================================================================

func TestERPMfg_SubcontractValuationAndCostRedaction(t *testing.T) {
	// Subcontract unit cost = RM (800 / 20 = 40) + Service (12.50) + Additional (50 / 20 = 2.50) = 55.00
	rmU, addU, totU := service.ComputeSubcontractUnitValuation(800.0, 12.5, 50.0, 20.0)
	if !mfgAlmostEqual(rmU, 40.0, 0.001) || !mfgAlmostEqual(addU, 2.5, 0.001) || !mfgAlmostEqual(totU, 55.0, 0.001) {
		t.Fatalf("ComputeSubcontractUnitValuation = (%.4f, %.4f, %.4f), want (40, 2.5, 55)", rmU, addU, totU)
	}

	// Verify RBAC cost redaction when can_view_cost = false
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	now := time.Now()
	mock.ExpectQuery(`FROM erp_workstations`).WillReturnRows(
		sqlmock.NewRows([]string{
			"id", "code", "name", "warehouse_id", "electricity_rate", "labor_rate", "overhead_rate",
			"hourly_rate", "capacity_per_day", "status", "notes", "created_by", "created_at", "updated_at",
		}).AddRow(int64(1), "WS-ASSY-01", "总装装配线 A", nil, 15.0, 65.0, 20.0, 100.0, 8.0, "active", "", int64(1), now, now),
	)
	svc := service.NewERPMfgQCService(repo.NewERPMfgQCRepo(db), &mfgMockPlatformHooks{canViewCost: false}, nil)
	list, err := svc.ListWorkstations(2, "", "")
	if err != nil {
		t.Fatalf("ListWorkstations: %v", err)
	}
	if len(list) != 1 || !list[0].CostHidden || list[0].HourlyRate != 0 || list[0].LaborRate != 0 {
		t.Fatalf("expected workstation costs redacted for non-cost user, got: %+v", list)
	}
}

// ============================================================================
// 5. QC Multi-Sample Auto Pass/Fail Evaluation
// ============================================================================

func TestERPQC_MultiSampleAutoEvaluation(t *testing.T) {
	// Case A: All quantitative numeric samples inside tolerance + qualitative pass -> accepted
	passReadings := []model.ERPQCReading{
		{
			ParamName: "关键尺寸公差", ParamType: "numeric",
			MinValue: mfgFloatPtr(9.80), MaxValue: mfgFloatPtr(10.20), Unit: "mm",
			Readings: []any{9.95, 10.00, 10.05, 9.85, 10.15},
		},
		{
			ParamName: "外观与包装完好度", ParamType: "pass_fail",
			Readings: []any{"合格", "pass", true},
		},
	}
	evalA, resA := service.EvaluateQCReadings(passReadings)
	if resA != "accepted" {
		t.Fatalf("Case A overall result = %q, want accepted", resA)
	}
	if evalA[0].Status != "accepted" || evalA[1].Status != "accepted" {
		t.Fatalf("Case A reading statuses = %q, %q; want accepted", evalA[0].Status, evalA[1].Status)
	}
	if evalA[0].MeasuredAvg == nil || !mfgAlmostEqual(*evalA[0].MeasuredAvg, 10.0, 0.0001) {
		t.Fatalf("Case A avg = %v, want 10.0", evalA[0].MeasuredAvg)
	}
	if evalA[0].MeasuredMin == nil || !mfgAlmostEqual(*evalA[0].MeasuredMin, 9.85, 0.0001) || evalA[0].MeasuredMax == nil || !mfgAlmostEqual(*evalA[0].MeasuredMax, 10.15, 0.0001) {
		t.Fatalf("Case A min/max = %v/%v, want 9.85/10.15", evalA[0].MeasuredMin, evalA[0].MeasuredMax)
	}

	// Case B: One numeric sample exceeds max tolerance (10.25 > 10.20) -> rejected!
	failNumReadings := []model.ERPQCReading{
		{
			ParamName: "关键尺寸公差", ParamType: "numeric",
			MinValue: mfgFloatPtr(9.80), MaxValue: mfgFloatPtr(10.20), Unit: "mm",
			Readings: []any{10.00, 10.02, 10.25, 9.98, 10.01},
		},
		{
			ParamName: "外观与包装完好度", ParamType: "pass_fail",
			Readings: []any{"合格", "合格"},
		},
	}
	evalB, resB := service.EvaluateQCReadings(failNumReadings)
	if resB != "rejected" {
		t.Fatalf("Case B overall result = %q, want rejected", resB)
	}
	if evalB[0].Status != "rejected" || evalB[1].Status != "accepted" {
		t.Fatalf("Case B statuses = (%q, %q), want (rejected, accepted)", evalB[0].Status, evalB[1].Status)
	}

	// Case C: Qualitative pass_fail fails ("不合格") -> overall rejected!
	failQualReadings := []model.ERPQCReading{
		{
			ParamName: "单件净重检测", ParamType: "numeric",
			MinValue: mfgFloatPtr(95), MaxValue: mfgFloatPtr(105),
			Readings: []any{100.0, 101.2},
		},
		{
			ParamName: "整机通电功能测试", ParamType: "pass_fail",
			Readings: []any{"合格", "不合格"},
		},
	}
	evalC, resC := service.EvaluateQCReadings(failQualReadings)
	if resC != "rejected" || evalC[0].Status != "accepted" || evalC[1].Status != "rejected" {
		t.Fatalf("Case C = overall %q, statuses (%q, %q); want rejected, (accepted, rejected)", resC, evalC[0].Status, evalC[1].Status)
	}
}

// ============================================================================
// 6. QC FPY (First Pass Yield %) & Migration 091 Idempotency Check
// ============================================================================

func TestERPQC_FPYCalculation(t *testing.T) {
	inspections := []model.ERPQCInspection{
		// IQC: 100 inspected, 98 passed, 2 failed -> accepted
		{InspectionType: "iqc", InspectedQty: 100, PassedQty: 98, FailedQty: 2, Result: "accepted"},
		// IQC: 100 inspected, 80 passed, 20 failed -> rejected
		{InspectionType: "iqc", InspectedQty: 100, PassedQty: 80, FailedQty: 20, Result: "rejected"},
		// IPQC: 50 inspected, 50 passed -> accepted
		{InspectionType: "ipqc", InspectedQty: 50, PassedQty: 50, FailedQty: 0, Result: "accepted"},
		// OQC: 150 inspected, 148 passed, 2 failed -> accepted
		{InspectionType: "oqc", InspectedQty: 150, PassedQty: 148, FailedQty: 2, Result: "accepted"},
	}

	// Total inspected = 400, total passed = 98 + 80 + 50 + 148 = 376 -> FPY = 376 / 400 = 94.00%
	// Inspection pass rate = 3 / 4 = 75.00%
	// IQC = 1/2 = 50%, IPQC = 1/1 = 100%, OQC = 1/1 = 100%
	fpy, inspRate, iqc, ipqc, oqc, accCnt, rejCnt := service.CalculateQCFPY(inspections)
	if !mfgAlmostEqual(fpy, 94.0, 0.01) {
		t.Fatalf("FPY = %.2f%%, want 94.00%%", fpy)
	}
	if !mfgAlmostEqual(inspRate, 75.0, 0.01) || accCnt != 3 || rejCnt != 1 {
		t.Fatalf("inspRate=%.2f acc=%d rej=%d, want 75.00 / 3 / 1", inspRate, accCnt, rejCnt)
	}
	if !mfgAlmostEqual(iqc, 50.0, 0.01) || !mfgAlmostEqual(ipqc, 100.0, 0.01) || !mfgAlmostEqual(oqc, 100.0, 0.01) {
		t.Fatalf("IQC/IPQC/OQC = %.2f/%.2f/%.2f, want 50/100/100", iqc, ipqc, oqc)
	}

	// Zero-qty fallback should use inspection-level pass rate (1/2 = 50%)
	zeroQty := []model.ERPQCInspection{
		{InspectionType: "iqc", Result: "accepted"},
		{InspectionType: "oqc", Result: "rejected"},
	}
	fpyZ, _, _, _, _, _, _ := service.CalculateQCFPY(zeroQty)
	if !mfgAlmostEqual(fpyZ, 50.0, 0.01) {
		t.Fatalf("zero-qty fallback FPY = %.2f%%, want 50.00%%", fpyZ)
	}
}

func TestERPQC_Migration091IdempotencyAndSeeds(t *testing.T) {
	migPath := filepath.Join("..", "..", "migrations", "091_erp_mfg_qc.sql")
	raw, err := os.ReadFile(migPath)
	if err != nil {
		t.Fatalf("read 091_erp_mfg_qc.sql: %v", err)
	}
	sqlText := string(raw)
	requiredFragments := []string{
		"CREATE TABLE IF NOT EXISTS erp_workstations",
		"CREATE TABLE IF NOT EXISTS erp_operations",
		"CREATE TABLE IF NOT EXISTS erp_routings",
		"CREATE TABLE IF NOT EXISTS erp_boms",
		"CREATE TABLE IF NOT EXISTS erp_production_plans",
		"CREATE TABLE IF NOT EXISTS erp_work_orders",
		"CREATE TABLE IF NOT EXISTS erp_job_cards",
		"CREATE TABLE IF NOT EXISTS erp_subcontract_orders",
		"CREATE TABLE IF NOT EXISTS erp_subcontract_receipts",
		"CREATE TABLE IF NOT EXISTS erp_qc_templates",
		"CREATE TABLE IF NOT EXISTS erp_qc_inspections",
		"CREATE TABLE IF NOT EXISTS erp_qc_readings",
		"CREATE TABLE IF NOT EXISTS erp_qc_non_conformances",
		"WS-ASSY-01",
		"WS-PACK-01",
		"QCT-IQC-STD",
		"QCT-OQC-STD",
		"ON CONFLICT",
	}
	for _, frag := range requiredFragments {
		if !strings.Contains(sqlText, frag) {
			t.Errorf("091_erp_mfg_qc.sql missing required fragment: %q", frag)
		}
	}
}
