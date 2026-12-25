package service

import (
	"strings"
	"testing"
	"time"

	"yaerp/internal/model"
)

func strPtr(v string) *string    { return &v }
func floatPtr(v float64) *float64 { return &v }
func boolPtr(v bool) *bool       { return &v }

func TestRedactTradeOrderHidesQuoteStageMarkupAndProfitFromProcurement(t *testing.T) {
	svc := &TradeService{}
	modules := model.AllTradeModules()
	buyerLookup := &tradeStageLookup{
		svc:    svc,
		admins: map[int64]tradeLookupBool{20: {value: false}},
		positions: map[string]tradeLookupPosition{
			model.TradeStageSupplierQuote: {position: &model.TradePosition{ID: 2, Code: "sourcing", Stage: model.TradeStageSupplierQuote, Enabled: true}},
			model.TradeStagePurchase:      {position: &model.TradePosition{ID: 4, Code: "purchasing", Stage: model.TradeStagePurchase, Enabled: true}},
			model.TradeStageInspection:    {position: &model.TradePosition{ID: 6, Code: "quality", Stage: model.TradeStageInspection, Enabled: true}},
			model.TradeStagePacking:       {position: &model.TradePosition{ID: 7, Code: "packing", Stage: model.TradeStagePacking, Enabled: true}},
			model.TradeStageCompleted:     {position: &model.TradePosition{ID: 9, Code: "manager", Stage: model.TradeStageCompleted, Enabled: true}},
		},
		memberships: map[[2]int64]tradeLookupBool{
			{20, 2}: {value: true},
			{20, 4}: {value: true},
			{20, 6}: {value: false},
			{20, 7}: {value: false},
			{20, 9}: {value: false},
		},
		members: map[int64]tradeLookupUserIDs{
			2: {userIDs: []int64{20}},
			4: {userIDs: []int64{20}},
			6: {userIDs: []int64{30}},
			7: {userIDs: []int64{31}},
			9: {userIDs: []int64{1}},
		},
		modules: &modules,
	}
	buyerAccess := &tradeUserAccess{
		profile: model.TradeAccessProfile{
			UserID:                 20,
			CanViewOrderProgress:   true,
			CanViewSuppliers:       true,
			CanManageSuppliers:     true,
			CanViewSupplierPricing: true,
			IsProcurementOnly:      true,
		},
		positionCodes: map[string]bool{"sourcing": true, "purchasing": true},
		stageAccess:   map[string]bool{model.TradeStageSupplierQuote: true, model.TradeStagePurchase: true},
		stageLookup:   buyerLookup,
	}

	for _, stage := range []string{model.TradeStageInquiry, model.TradeStageSupplierQuote, model.TradeStageQuotation, model.TradeStagePurchase} {
		order := &model.TradeOrder{
			ID:      301,
			OrderNo: "FT-2026-301",
			OwnerID: 10,
			Stage:   stage,
			SupplierQuotes: []model.TradeSupplierQuote{{
				ID:              1,
				OrderID:         301,
				OrderItemID:     11,
				SupplierName:    "深圳精密电子",
				Currency:        "CNY",
				UnitPrice:       500,
				QuoteCurrency:   "USD",
				ExchangeRate:    7.2,
				MarkupPercent:   35,
				QuotedUnitPrice: 93.75,
				ProfitUnitCNY:   175,
				ProfitTotalCNY:  1750,
			}},
		}
		if err := svc.redactTradeOrder(20, order, buyerAccess); err != nil {
			t.Fatalf("redact stage %s failed: %v", stage, err)
		}
		q := order.SupplierQuotes[0]
		if q.MarkupPercent != 0 || q.QuotedUnitPrice != 0 || q.ProfitUnitCNY != 0 || q.ProfitTotalCNY != 0 {
			t.Fatalf("stage %s leaked markup/selling/profit on supplier quote to procurement: %#v", stage, q)
		}
		if q.SupplierName != "深圳精密电子" || q.UnitPrice != 500 || q.Currency != "CNY" {
			t.Fatalf("stage %s stripped buyer's own supplier cost: %#v", stage, q)
		}
		if !order.Access.CanEditProcurement {
			t.Fatalf("procurement user must receive CanEditProcurement in stage %s", stage)
		}
	}
}

func TestProcurementWorkflowDataIsolationAcrossRoles(t *testing.T) {
	makeItem := func() *model.TradeOrderItem {
		return &model.TradeOrderItem{
			WorkflowData: map[string]any{
				"purchase_status":       "部分采购",
				"purchased_qty":         float64(6),
				"cost_exchange_rate":    float64(7.2),
				"purchase_note":         "1688 老板让价 5%",
				"purchase_date":         "2026-12-20",
				"purchase_order_no":     "PO-1688-999",
				"supplier_carrier":      "顺丰",
				"supplier_tracking_no":  "SF123456789",
				"expected_arrival_date": "2026-12-24",
				"shortage_alert":        true,
				"shortage_note":         "缺 4 件下周补发",
				"warehouse_location":    "A-02",
			},
		}
	}

	// 1. Salesperson (even with CanViewReceiving=true from owner visibility):
	//    sees NONE of purchase or incoming supplier tracking fields, only warehouse receipt info.
	salesItem := makeItem()
	redactTradeWorkflowData(salesItem, &model.TradeOrderAccess{
		CanViewCustomer:         true,
		CanViewCustomerPricing:  true,
		CanViewReceiving:        true,
		CanViewIncomingTracking: false,
	})
	for _, key := range []string{
		"purchase_status", "purchased_qty", "cost_exchange_rate", "purchase_note",
		"purchase_date", "purchase_order_no", "supplier_carrier", "supplier_tracking_no",
		"expected_arrival_date", "shortage_alert", "shortage_note",
	} {
		if salesItem.WorkflowData != nil {
			if _, exists := salesItem.WorkflowData[key]; exists {
				t.Fatalf("salesperson must NEVER see workflow key %q", key)
			}
		}
	}
	if salesItem.WorkflowData["warehouse_location"] != "A-02" {
		t.Fatalf("salesperson with CanViewReceiving should still see warehouse_location: %#v", salesItem.WorkflowData)
	}

	// 2. Warehouse receiving role: CAN see incoming domestic supplier tracking & ETA,
	//    MUST NOT see purchase cost, notes, PO number, or shortage internals.
	whItem := makeItem()
	redactTradeWorkflowData(whItem, &model.TradeOrderAccess{
		CanViewReceiving:        true,
		CanViewIncomingTracking: true,
	})
	if whItem.WorkflowData["supplier_carrier"] != "顺丰" ||
		whItem.WorkflowData["supplier_tracking_no"] != "SF123456789" ||
		whItem.WorkflowData["expected_arrival_date"] != "2026-12-24" ||
		whItem.WorkflowData["warehouse_location"] != "A-02" {
		t.Fatalf("warehouse should keep incoming tracking & location: %#v", whItem.WorkflowData)
	}
	for _, key := range []string{"purchase_status", "purchased_qty", "purchase_note", "purchase_order_no", "cost_exchange_rate"} {
		if _, exists := whItem.WorkflowData[key]; exists {
			t.Fatalf("warehouse must not see confidential procurement key %q", key)
		}
	}

	// 3. Procurement role: retains ALL purchase & incoming tracking keys.
	buyerItem := makeItem()
	redactTradeWorkflowData(buyerItem, &model.TradeOrderAccess{
		CanViewSupplier:         true,
		CanViewSupplierPricing:  true,
		CanViewIncomingTracking: true,
		CanViewReceiving:        true,
	})
	if buyerItem.WorkflowData["purchase_status"] != "部分采购" ||
		buyerItem.WorkflowData["supplier_tracking_no"] != "SF123456789" ||
		buyerItem.WorkflowData["purchase_order_no"] != "PO-1688-999" {
		t.Fatalf("procurement must keep full procurement workflow fields: %#v", buyerItem.WorkflowData)
	}
}

func TestSalespersonWithReceivingVisibilityNeverSeesIncomingSupplierTracking(t *testing.T) {
	svc := &TradeService{}
	modules := model.AllTradeModules()
	svc.modulesCache.modules = modules
	svc.modulesCache.visibility = model.TradeOwnerVisibility{
		Receiving:  true,
		Inspection: true,
		Packing:    true,
		Forwarder:  true,
	}
	svc.modulesCache.loadedAt = time.Now()

	newLookup := func(userID int64, isWarehouse bool) *tradeStageLookup {
		return &tradeStageLookup{
			svc:    svc,
			admins: map[int64]tradeLookupBool{userID: {value: false}},
			positions: map[string]tradeLookupPosition{
				model.TradeStageReceiving:  {position: &model.TradePosition{ID: 5, Code: "warehouse", Stage: model.TradeStageReceiving, Enabled: true}},
				model.TradeStageInspection: {position: &model.TradePosition{ID: 6, Code: "quality", Stage: model.TradeStageInspection, Enabled: true}},
				model.TradeStagePacking:    {position: &model.TradePosition{ID: 7, Code: "packing", Stage: model.TradeStagePacking, Enabled: true}},
			},
			memberships: map[[2]int64]tradeLookupBool{
				{userID, 5}: {value: isWarehouse},
				{userID, 6}: {value: false},
				{userID, 7}: {value: false},
			},
			members: map[int64]tradeLookupUserIDs{
				5: {userIDs: []int64{30}},
				6: {userIDs: []int64{31}},
				7: {userIDs: []int64{32}},
			},
			modules: &modules,
		}
	}

	makeOrder := func() *model.TradeOrder {
		return &model.TradeOrder{
			ID:      401,
			OrderNo: "FT-2026-401",
			OwnerID: 10,
			Stage:   model.TradeStageReceiving,
			Items: []model.TradeOrderItem{{
				ID:               1,
				OrderID:          401,
				LineNo:           1,
				SKU:              "A06B-6117-H105",
				Quantity:         4,
				QuotedPrice:      900,
				SupplierName:     "深圳秘密供应商",
				SupplierLink:     "https://detail.1688.com/offer/1.html",
				PurchaseCurrency: "CNY",
				PurchasePrice:    3200,
				ReceivedQuantity: 2,
				WorkflowData: map[string]any{
					"purchase_status":       "已采购",
					"purchased_qty":         float64(4),
					"purchase_order_no":     "PO-SECRET-001",
					"purchase_note":         "供应商内部备注",
					"supplier_carrier":      "顺丰速运",
					"supplier_tracking_no":  "SF999888777",
					"expected_arrival_date": "2026-12-26",
					"warehouse_location":    "B-12",
					"received_date":         "2026-12-24",
					"receipt_status":        "部分到货",
				},
			}},
		}
	}

	// Case A: Salesperson owner with visibility.Receiving = true
	salesOrder := makeOrder()
	salesAccess := &tradeUserAccess{
		profile: model.TradeAccessProfile{
			UserID:                 10,
			CanViewCustomerPricing: true,
			CanViewOrderProgress:   true,
		},
		positionCodes: map[string]bool{"sales": true},
		stageAccess:   map[string]bool{},
		stageLookup:   newLookup(10, false),
	}
	if err := svc.redactTradeOrder(10, salesOrder, salesAccess); err != nil {
		t.Fatalf("redact sales order failed: %v", err)
	}
	if !salesOrder.Access.CanViewReceiving {
		t.Fatal("salesperson owner should have CanViewReceiving when visibility.Receiving=true")
	}
	if salesOrder.Access.CanViewIncomingTracking {
		t.Fatal("salesperson owner must NEVER have CanViewIncomingTracking")
	}
	salesItem := salesOrder.Items[0]
	if salesItem.SupplierName != "" || salesItem.SupplierLink != "" || salesItem.PurchasePrice != 0 {
		t.Fatalf("salesperson must not see supplier fields: %#v", salesItem)
	}
	for _, forbiddenKey := range []string{
		"supplier_carrier", "supplier_tracking_no", "expected_arrival_date",
		"purchase_status", "purchased_qty", "purchase_order_no", "purchase_note",
	} {
		if _, exists := salesItem.WorkflowData[forbiddenKey]; exists {
			t.Fatalf("salesperson with visibility.Receiving=true leaked %q: %#v", forbiddenKey, salesItem.WorkflowData)
		}
	}
	if salesItem.WorkflowData["warehouse_location"] != "B-12" || salesItem.WorkflowData["receipt_status"] != "部分到货" {
		t.Fatalf("salesperson should retain receiving progress fields: %#v", salesItem.WorkflowData)
	}

	// Case B: Dual-tagged sales + warehouse non-admin STILL must not see incoming supplier tracking
	dualOrder := makeOrder()
	dualAccess := &tradeUserAccess{
		profile:       model.TradeAccessProfile{UserID: 10, CanViewOrderProgress: true},
		positionCodes: map[string]bool{"sales": true, "warehouse": true},
		stageAccess:   map[string]bool{model.TradeStageReceiving: true},
		stageLookup:   newLookup(10, true),
	}
	if err := svc.redactTradeOrder(10, dualOrder, dualAccess); err != nil {
		t.Fatalf("redact dual sales+warehouse order failed: %v", err)
	}
	if dualOrder.Access.CanViewIncomingTracking {
		t.Fatal("dual sales+warehouse user must NOT have CanViewIncomingTracking")
	}
	if _, exists := dualOrder.Items[0].WorkflowData["supplier_tracking_no"]; exists {
		t.Fatalf("dual sales+warehouse leaked supplier_tracking_no: %#v", dualOrder.Items[0].WorkflowData)
	}

	// Case C: Dedicated warehouse-only user sees incoming domestic tracking & ETA, NOT supplier name/price/PO
	whOrder := makeOrder()
	whAccess := &tradeUserAccess{
		profile:       model.TradeAccessProfile{UserID: 30, CanViewOrderProgress: true},
		positionCodes: map[string]bool{"warehouse": true},
		stageAccess:   map[string]bool{model.TradeStageReceiving: true},
		stageLookup:   newLookup(30, true),
	}
	if err := svc.redactTradeOrder(30, whOrder, whAccess); err != nil {
		t.Fatalf("redact warehouse order failed: %v", err)
	}
	if !whOrder.Access.CanViewIncomingTracking || whOrder.Access.CanViewSupplier || whOrder.Access.CanViewSupplierPricing {
		t.Fatalf("unexpected warehouse access flags: %#v", whOrder.Access)
	}
	whItem := whOrder.Items[0]
	if whItem.SupplierName != "" || whItem.PurchasePrice != 0 {
		t.Fatalf("warehouse must not see supplier name or purchase price: %#v", whItem)
	}
	if whItem.WorkflowData["supplier_carrier"] != "顺丰速运" ||
		whItem.WorkflowData["supplier_tracking_no"] != "SF999888777" ||
		whItem.WorkflowData["expected_arrival_date"] != "2026-12-26" {
		t.Fatalf("warehouse must retain incoming tracking & ETA: %#v", whItem.WorkflowData)
	}
	for _, forbiddenKey := range []string{"purchase_status", "purchased_qty", "purchase_order_no", "purchase_note"} {
		if _, exists := whItem.WorkflowData[forbiddenKey]; exists {
			t.Fatalf("warehouse must not see procurement internal key %q", forbiddenKey)
		}
	}
}

func TestApplyTradeProcurementItemPatchAndPartialPurchaseBlockers(t *testing.T) {
	order := &model.TradeOrder{
		ID:      501,
		OrderNo: "FT-2026-501",
		Stage:   model.TradeStagePurchase,
	}
	item := &model.TradeOrderItem{
		ID:       11,
		OrderID:  501,
		LineNo:   1,
		SKU:      "6ES7214-1AG40",
		Quantity: 10,
		Status:   tradePurchasePending,
	}

	// Saving a purchase price estimate WITHOUT PurchaseStatus or PurchasedQty
	// MUST keep the item in 待采购 (never auto-mark 已采购 and unlock receiving!).
	estItem := &model.TradeOrderItem{
		ID:       12,
		OrderID:  501,
		LineNo:   2,
		SKU:      "6SL3352-1AG37",
		Quantity: 3,
		Status:   tradePurchasePending,
	}
	if _, err := applyTradeProcurementItemPatch(order, estItem, &model.TradeProcurementItemUpdate{
		OrderItemID:   12,
		PurchasePrice: floatPtr(23500),
	}, 20); err != nil {
		t.Fatalf("price estimate patch failed: %v", err)
	}
	if tradeItemPurchaseStatus(estItem) != tradePurchasePending {
		t.Fatalf("entering PurchasePrice estimate must stay 待采购, got %q wf=%#v", tradeItemPurchaseStatus(estItem), estItem.WorkflowData)
	}
	order.Items = []model.TradeOrderItem{*estItem}
	if blockers := tradeOrderAdvanceBlockersWith(order, model.AllTradeModules()); len(blockers) == 0 {
		t.Fatal("item with only a purchase price estimate must remain blocked in purchase stage until explicitly marked 已采购")
	}

	// Partial procurement (bought 6 of 10): auto-sets 部分采购 and blocks advancing.
	triggered, err := applyTradeProcurementItemPatch(order, item, &model.TradeProcurementItemUpdate{
		OrderItemID:         11,
		SupplierName:        strPtr("华东工控"),
		SupplierLink:        strPtr("https://detail.1688.com/offer/123456.html"),
		PurchaseCurrency:    strPtr("CNY"),
		PurchasePrice:       floatPtr(320),
		PurchasedQty:        floatPtr(6),
		SupplierCarrier:     strPtr("顺丰"),
		SupplierTrackingNo:  strPtr("SF88889999"),
		ExpectedArrivalDate: strPtr("2026-12-28"),
		PurchaseNote:        strPtr("先发 6 件，剩余 4 件周五补发"),
		ShortageAlert:       boolPtr(true),
		ShortageNote:        strPtr("供应商库存仅剩 6 件"),
	}, 20)
	if err != nil {
		t.Fatalf("partial purchase patch failed: %v", err)
	}
	if !triggered {
		t.Fatal("expected shortage alert to trigger on first flag")
	}
	if item.Status != tradePurchasePartial || tradeItemPurchaseStatus(item) != tradePurchasePartial {
		t.Fatalf("expected 部分采购, got status=%q wf=%#v", item.Status, item.WorkflowData)
	}
	if tradeWorkflowString(item, "supplier_tracking_no") != "SF88889999" {
		t.Fatalf("expected supplier_tracking_no saved, got %#v", item.WorkflowData)
	}

	// Verify blocker clearly reports partial procurement!
	order.Items = []model.TradeOrderItem{*item}
	blockers := tradeOrderAdvanceBlockersWith(order, model.AllTradeModules())
	if len(blockers) == 0 || !strings.Contains(blockers[0], "部分采购") {
		t.Fatalf("expected partial purchase blocker, got %#v", blockers)
	}

	// Complete remaining quantity -> auto-flips to 已采购 and clears blockers.
	triggered2, err := applyTradeProcurementItemPatch(order, item, &model.TradeProcurementItemUpdate{
		OrderItemID:   11,
		PurchasedQty:  floatPtr(10),
		ShortageAlert: boolPtr(false),
	}, 20)
	if err != nil {
		t.Fatalf("complete purchase patch failed: %v", err)
	}
	if triggered2 {
		t.Fatal("clearing alert must not trigger notification")
	}
	if item.Status != tradePurchaseBought || tradeItemShortageAlert(item) {
		t.Fatalf("expected 已采购 with cleared alert, got status=%q wf=%#v", item.Status, item.WorkflowData)
	}
	order.Items = []model.TradeOrderItem{*item}
	if blockers = tradeOrderAdvanceBlockersWith(order, model.AllTradeModules()); len(blockers) != 0 {
		t.Fatalf("expected zero blockers once fully purchased, got %#v", blockers)
	}

	// Guard: invalid JS link rejected.
	if _, err := applyTradeProcurementItemPatch(order, item, &model.TradeProcurementItemUpdate{
		OrderItemID:  11,
		SupplierLink: strPtr("javascript:alert(1)"),
	}, 20); err == nil {
		t.Fatal("expected invalid javascript: supplier link to fail")
	}

	// Guard: cannot mark 没买到 on a completed order.
	completedOrder := &model.TradeOrder{ID: 502, Stage: model.TradeStageCompleted}
	if _, err := applyTradeProcurementItemPatch(completedOrder, item, &model.TradeProcurementItemUpdate{
		OrderItemID:    11,
		PurchaseStatus: strPtr(tradePurchaseNotBought),
	}, 20); err == nil {
		t.Fatal("expected 没买到 to be rejected on completed order")
	}
}

func TestCanAccessTradeProcurementEnforcesRoleSeparation(t *testing.T) {
	if !canAccessTradeProcurement(&tradeUserAccess{
		profile: model.TradeAccessProfile{CanViewAllOrders: true},
	}) {
		t.Fatal("admin/manager must access procurement workbench")
	}
	if !canAccessTradeProcurement(&tradeUserAccess{
		profile:       model.TradeAccessProfile{CanViewSupplierPricing: true, IsProcurementOnly: true},
		positionCodes: map[string]bool{"purchasing": true},
	}) {
		t.Fatal("dedicated purchasing role must access procurement workbench")
	}
	if canAccessTradeProcurement(&tradeUserAccess{
		profile:       model.TradeAccessProfile{CanViewCustomerPricing: true},
		positionCodes: map[string]bool{"sales": true},
	}) {
		t.Fatal("salesperson must NEVER access procurement workbench")
	}
	if canAccessTradeProcurement(&tradeUserAccess{
		profile:       model.TradeAccessProfile{CanViewSupplierPricing: true},
		positionCodes: map[string]bool{"sales": true, "purchasing": true},
	}) {
		t.Fatal("dual-tagged sales+purchasing non-admin must NEVER access procurement workbench")
	}
	if canAccessTradeProcurement(&tradeUserAccess{
		profile:       model.TradeAccessProfile{},
		positionCodes: map[string]bool{"warehouse": true},
	}) {
		t.Fatal("warehouse-only role must not access procurement cost workbench")
	}
}

func TestPurchaseBlockerRespectsWorkflowPurchaseStatus(t *testing.T) {
	// Reproduces QA-PO-202612-001 item 3 where item.Status was still "客户确认"
	// while workflow_data.purchase_status was already "已采购".
	order := &model.TradeOrder{
		ID:    130,
		Stage: model.TradeStagePurchase,
		Items: []model.TradeOrderItem{
			{
				ID: 1, LineNo: 1, SKU: "A06B-6117-H105", Quantity: 2,
				SupplierName: "深圳华强北数控配件厂", PurchasePrice: 3850,
				Status: "待采购", WorkflowData: map[string]any{"purchase_status": "待采购"},
			},
			{
				ID: 3, LineNo: 3, SKU: "A860-2000-T301", Quantity: 3,
				SupplierName: "苏州恒达自动化备件行", PurchasePrice: 780,
				Status: "客户确认", WorkflowData: map[string]any{"purchase_status": "已采购"},
			},
		},
	}
	blockers := tradeOrderAdvanceBlockersWith(order, model.AllTradeModules())
	if len(blockers) != 1 {
		t.Fatalf("expected exactly 1 blocker for item 1, got %#v", blockers)
	}
	if strings.Contains(blockers[0], "A860-2000-T301") {
		t.Fatalf("purchased item 3 must NOT be flagged as incomplete blocker: %#v", blockers)
	}
	if !strings.Contains(blockers[0], "A06B-6117-H105") {
		t.Fatalf("pending item 1 must remain flagged: %#v", blockers)
	}
}

