package service

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"yaerp/internal/model"
)

func TestQuoteFollowupNormalizationAndDateParsing(t *testing.T) {
	ch, err := normalizeQuoteFollowupChannel("")
	if err != nil || ch != "whatsapp" {
		t.Fatalf("default channel should be whatsapp, got %q err=%v", ch, err)
	}
	for _, valid := range []string{"whatsapp", "email", "wechat", "phone", "other"} {
		if got, err := normalizeQuoteFollowupChannel(valid); err != nil || got != valid {
			t.Fatalf("channel %q failed: got %q err=%v", valid, got, err)
		}
	}
	if _, err := normalizeQuoteFollowupChannel("fax"); err == nil {
		t.Fatal("invalid channel should be rejected")
	}

	st, err := normalizeQuoteFollowupStatus("")
	if err != nil || st != "following" {
		t.Fatalf("default status should be following, got %q err=%v", st, err)
	}
	for _, valid := range []string{"following", "sent_quote", "negotiating", "high_intent", "on_hold", "won", "lost"} {
		if got, err := normalizeQuoteFollowupStatus(valid); err != nil || got != valid {
			t.Fatalf("status %q failed: got %q err=%v", valid, got, err)
		}
	}
	if _, err := normalizeQuoteFollowupStatus("unknown"); err == nil {
		t.Fatal("invalid status should be rejected")
	}

	parsed, err := parseQuoteFollowupTime("2026-12-25")
	if err != nil || parsed == nil || parsed.Year() != 2026 || parsed.Month() != 12 || parsed.Day() != 25 || parsed.Hour() != 18 {
		t.Fatalf("date-only reminder should anchor to 18:00 local, got %v err=%v", parsed, err)
	}
	if parsed2, err := parseQuoteFollowupTime(""); err != nil || parsed2 != nil {
		t.Fatalf("blank reminder should be nil, got %v err=%v", parsed2, err)
	}
	if _, err := parseQuoteFollowupTime("not-a-date"); err == nil {
		t.Fatal("invalid reminder date should error")
	}
}

func TestQuoteWorkflowAccessAndRedactionBoundaries(t *testing.T) {
	svc := &TradeService{}
	modules := model.AllTradeModules()
	makeLookup := func(uid int64, isAdmin bool) *tradeStageLookup {
		return &tradeStageLookup{
			svc:    svc,
			admins: map[int64]tradeLookupBool{uid: {value: isAdmin}},
			positions: map[string]tradeLookupPosition{
				model.TradeStageInquiry:       {position: &model.TradePosition{ID: 1, Code: "sales", Stage: model.TradeStageInquiry, Enabled: true}},
				model.TradeStageSupplierQuote: {position: &model.TradePosition{ID: 2, Code: "sourcing", Stage: model.TradeStageSupplierQuote, Enabled: true}},
				model.TradeStageQuotation:     {position: &model.TradePosition{ID: 3, Code: "quotation", Stage: model.TradeStageQuotation, Enabled: true}},
				model.TradeStagePurchase:      {position: &model.TradePosition{ID: 4, Code: "purchasing", Stage: model.TradeStagePurchase, Enabled: true}},
				model.TradeStageInspection:    {position: &model.TradePosition{ID: 6, Code: "quality", Stage: model.TradeStageInspection, Enabled: true}},
				model.TradeStagePacking:       {position: &model.TradePosition{ID: 7, Code: "packing", Stage: model.TradeStagePacking, Enabled: true}},
				model.TradeStageCompleted:     {position: &model.TradePosition{ID: 9, Code: "manager", Stage: model.TradeStageCompleted, Enabled: true}},
			},
			memberships: map[[2]int64]tradeLookupBool{
				{uid, 1}: {value: uid == 10},
				{uid, 2}: {value: uid == 20},
				{uid, 3}: {value: false},
				{uid, 4}: {value: uid == 20},
				{uid, 6}: {value: false},
				{uid, 7}: {value: false},
				{uid, 9}: {value: false},
			},
			members: map[int64]tradeLookupUserIDs{
				1: {userIDs: []int64{10}},
				2: {userIDs: []int64{20}},
				3: {userIDs: []int64{}},
				4: {userIDs: []int64{20}},
				6: {userIDs: []int64{30}},
				7: {userIDs: []int64{31}},
				9: {userIDs: []int64{1}},
			},
			modules: &modules,
		}
	}

	nextFollowup := time.Now().Add(24 * time.Hour)
	lastFollowup := time.Now().Add(-2 * time.Hour)

	// 1. Dedicated procurement user (uid=20): MUST edit supplier quotes across inquiry/supplier_quote/quotation,
	//    MUST NOT see or manage follow-ups or customer data!
	buyerAccess := &tradeUserAccess{
		profile: model.TradeAccessProfile{
			UserID:                 20,
			CanViewOrderProgress:   true,
			CanViewSuppliers:       true,
			CanManageSuppliers:     true,
			CanViewSupplierPricing: true,
			IsProcurementOnly:      true,
		},
		positionCodes: map[string]bool{"purchasing": true},
		stageAccess:   map[string]bool{model.TradeStagePurchase: true},
		stageLookup:   makeLookup(20, false),
	}
	for _, st := range []string{model.TradeStageInquiry, model.TradeStageSupplierQuote, model.TradeStageQuotation} {
		order := &model.TradeOrder{
			ID: 50, OrderNo: "FT-Q-001", OwnerID: 10, Stage: st,
			CustomerID: 8, CustomerName: "Secret Client", Title: "Secret Client Inquiry",
			FollowupStatus: "negotiating", NextFollowupAt: &nextFollowup, LastFollowupAt: &lastFollowup,
			LastFollowupNote: "Customer asked for 5% discount", FollowupCount: 3, LostReason: "",
			Followups:          []model.TradeQuoteFollowup{{ID: 1, Content: "Private negotiation"}},
			SupplierQuoteCount: 2, CustomerQuoteCount: 1,
		}
		if err := svc.redactTradeOrder(20, order, buyerAccess); err != nil {
			t.Fatalf("buyer redact stage %s failed: %v", st, err)
		}
		if !order.Access.CanEditSupplierQuotes {
			t.Fatalf("procurement user must be able to edit supplier quotes in stage %s", st)
		}
		if order.Access.CanManageFollowups {
			t.Fatalf("procurement user must NOT manage follow-ups in stage %s", st)
		}
		if order.FollowupStatus != "" || order.NextFollowupAt != nil || order.LastFollowupNote != "" ||
			order.FollowupCount != 0 || len(order.Followups) != 0 || order.CustomerQuoteCount != 0 {
			t.Fatalf("procurement user leaked customer follow-ups in stage %s: %#v", st, order)
		}
		if order.SupplierQuoteCount != 2 {
			t.Fatalf("procurement user should keep SupplierQuoteCount, got %d", order.SupplierQuoteCount)
		}
	}

	// 2. Salesperson owner (uid=10): MUST manage follow-ups, MUST NEVER edit supplier quotes or see supplier quote count!
	salesAccess := &tradeUserAccess{
		profile: model.TradeAccessProfile{
			UserID:                 10,
			CanViewCustomers:       true,
			CanViewCustomerPricing: true,
		},
		positionCodes: map[string]bool{"sales": true, "purchasing": true}, // even dual-tagged!
		stageAccess:   map[string]bool{model.TradeStageInquiry: true},
		stageLookup:   makeLookup(10, false),
	}
	salesOrder := &model.TradeOrder{
		ID: 51, OrderNo: "FT-Q-002", OwnerID: 10, Stage: model.TradeStageQuotation,
		CustomerID: 8, CustomerName: "Acme Corp", Title: "Acme Quote",
		FollowupStatus: "high_intent", NextFollowupAt: &nextFollowup, LastFollowupNote: "Will wire tomorrow",
		FollowupCount: 2, Followups: []model.TradeQuoteFollowup{{ID: 9, Content: "Will wire tomorrow"}},
		SupplierQuoteCount: 4, CustomerQuoteCount: 2,
	}
	if err := svc.redactTradeOrder(10, salesOrder, salesAccess); err != nil {
		t.Fatalf("sales redact failed: %v", err)
	}
	if !salesOrder.Access.CanManageFollowups {
		t.Fatal("order owner salesperson must be able to manage follow-ups")
	}
	if salesOrder.Access.CanEditSupplierQuotes {
		t.Fatal("salesperson must NEVER get CanEditSupplierQuotes even when dual-tagged")
	}
	if salesOrder.SupplierQuoteCount != 0 {
		t.Fatalf("salesperson must not see SupplierQuoteCount, got %d", salesOrder.SupplierQuoteCount)
	}
	if salesOrder.FollowupCount != 2 || len(salesOrder.Followups) != 1 || salesOrder.CustomerQuoteCount != 2 {
		t.Fatalf("salesperson should retain follow-ups and customer quote count: %#v", salesOrder)
	}
}

func TestConvertedPaidOrderSkipsDuplicatePaymentProofBlocker(t *testing.T) {
	order := &model.TradeOrder{
		ID: 99, Stage: model.TradeStageShipment,
		Shipment: &model.TradeShipment{Carrier: "DHL", BookingNo: "123456", ShippingStatus: "已发货"},
		Items: []model.TradeOrderItem{{
			ID: 1, LineNo: 1, SKU: "6ES7214", Quantity: 2, QuotedPrice: 180,
			WorkflowData: map[string]any{"paid_contract": true},
		}},
		CustomerQuotes: []model.TradeCustomerQuoteRound{{ID: 5, Status: "sent"}},
	}
	if blockers := tradeOrderAdvanceBlockersWith(order, model.AllTradeModules()); len(blockers) != 0 {
		t.Fatalf("converted paid order should not require duplicate payment proof at shipment, got %#v", blockers)
	}
}

func TestDualRoleQuotationAndPurchasingCannotSeeOrOperateSupplierPricing(t *testing.T) {
	svc := &TradeService{}
	modules := model.AllTradeModules()
	lookup := &tradeStageLookup{
		svc:    svc,
		admins: map[int64]tradeLookupBool{25: {value: false}},
		positions: map[string]tradeLookupPosition{
			model.TradeStageInquiry:       {position: &model.TradePosition{ID: 1, Code: "sales", Stage: model.TradeStageInquiry, Enabled: true}},
			model.TradeStageSupplierQuote: {position: &model.TradePosition{ID: 2, Code: "sourcing", Stage: model.TradeStageSupplierQuote, Enabled: true}},
			model.TradeStageQuotation:     {position: &model.TradePosition{ID: 3, Code: "quotation", Stage: model.TradeStageQuotation, Enabled: true}},
			model.TradeStagePurchase:      {position: &model.TradePosition{ID: 4, Code: "purchasing", Stage: model.TradeStagePurchase, Enabled: true}},
			model.TradeStageCompleted:     {position: &model.TradePosition{ID: 9, Code: "manager", Stage: model.TradeStageCompleted, Enabled: true}},
		},
		memberships: map[[2]int64]tradeLookupBool{
			{25, 1}: {value: false},
			{25, 2}: {value: true},
			{25, 3}: {value: true}, // dual-tagged quotation + sourcing + purchasing!
			{25, 4}: {value: true},
			{25, 9}: {value: false},
		},
		members: map[int64]tradeLookupUserIDs{
			1: {userIDs: []int64{10}},
			2: {userIDs: []int64{25}},
			3: {userIDs: []int64{25}},
			4: {userIDs: []int64{25}},
			9: {userIDs: []int64{1}},
		},
		modules: &modules,
	}
	order := &model.TradeOrder{ID: 88, OwnerID: 10, Stage: model.TradeStageSupplierQuote}
	if canOp, _, err := lookup.canOperateStage(25, order, model.TradeStageSupplierQuote); err != nil || canOp {
		t.Fatalf("dual quotation+sourcing user must not operate supplier_quote stage: canOp=%v err=%v", canOp, err)
	}
	if canOp, _, err := lookup.canOperateStage(25, order, model.TradeStagePurchase); err != nil || canOp {
		t.Fatalf("dual quotation+purchasing user must not operate purchase stage: canOp=%v err=%v", canOp, err)
	}
	// On quotation stage, orderAccessForUser enforces mutual exclusion so dual
	// quotation+purchasing cannot see both sell price and purchase price nor
	// edit supplier quotes.
	dualAccess := &tradeUserAccess{
		profile: model.TradeAccessProfile{
			UserID:                 25,
			CanViewOrderProgress:   true,
			CanViewCustomerPricing: true,
			CanViewSupplierPricing: false,
		},
		positionCodes: map[string]bool{"quotation": true, "purchasing": true},
		stageAccess:   map[string]bool{model.TradeStageQuotation: true},
		stageLookup:   lookup,
	}
	quoteOrder := &model.TradeOrder{ID: 89, OwnerID: 10, Stage: model.TradeStageQuotation}
	oa, err := svc.orderAccessForUser(25, quoteOrder, dualAccess)
	if err != nil {
		t.Fatalf("orderAccessForUser failed: %v", err)
	}
	if oa.CanViewSupplierPricing || oa.CanEditSupplierQuotes {
		t.Fatalf("dual quotation+purchasing on quotation stage must NOT get supplier pricing or edit rights: %#v", oa)
	}
}

func TestBuildTradeStageNotificationPayloadIncludesMembersAndRespectsPrivacy(t *testing.T) {
	order := &model.TradeOrder{
		ID:           150,
		OrderNo:      "FT-20261219-000150",
		CustomerName: "Acme Corp",
		Currency:     "USD",
		TotalAmount:  1850,
	}
	position := &model.TradePosition{Code: "sales", Name: "业务员"}
	opts := tradeStageNotifyOptions{
		ActorID:      12,
		FromStage:    model.TradeStageSupplierQuote,
		Action:       "return",
		ChangeDetail: "型号 6SL3120 缺少电压后缀，请核对数量与铭牌图后重提",
	}

	privTitle, privContent, privMetaRaw := buildTradeStageNotificationPayload(
		order, position, model.TradeStageInquiry, opts.ChangeDetail, opts,
		"王采购", "采购", []int64{8}, []string{"张业务"}, "张业务",
		"Acme Corp", "6SL3120×2", true,
	)
	if !strings.Contains(privTitle, "退回修改") || !strings.Contains(privTitle, "张业务") {
		t.Fatalf("unexpected privileged rollback title: %q", privTitle)
	}
	if !strings.Contains(privContent, "发起退回：王采购（采购）") ||
		!strings.Contains(privContent, "需处理成员：张业务（业务员）") ||
		!strings.Contains(privContent, "修改内容：型号 6SL3120 缺少电压后缀") {
		t.Fatalf("expected rollback actor, target member, and change detail in content: %q", privContent)
	}
	var privMeta map[string]any
	if err := json.Unmarshal(privMetaRaw, &privMeta); err != nil {
		t.Fatalf("unmarshal privileged metadata: %v", err)
	}
	if privMeta["is_rollback"] != true || privMeta["actor_name"] != "王采购" || privMeta["change_detail"] != opts.ChangeDetail {
		t.Fatalf("unexpected privileged metadata: %#v", privMeta)
	}

	// Operational recipients (e.g. buyers receiving a rework/return to purchase)
	// MUST receive actor, target members, and change detail WITHOUT customer or amount leaks.
	buyPos := &model.TradePosition{Code: "purchasing", Name: "采购员"}
	reworkOpts := tradeStageNotifyOptions{
		ActorID:      20,
		FromStage:    model.TradeStageInspection,
		Action:       "rework",
		ChangeDetail: "实收型号发错，需退货重采 6SL3120-1TE22",
	}
	opTitle, opContent, opMetaRaw := buildTradeStageNotificationPayload(
		order, buyPos, model.TradeStagePurchase, reworkOpts.ChangeDetail, reworkOpts,
		"刘质检", "质检", []int64{12, 13}, []string{"王采购", "陈采购"}, "",
		"", "6SL3120×2", false,
	)
	if strings.Contains(opTitle, "Acme") || strings.Contains(opContent, "Acme") || strings.Contains(opContent, "1850") {
		t.Fatalf("operational rollback notification leaked commercial info: title=%q content=%q", opTitle, opContent)
	}
	if !strings.Contains(opContent, "发起退回：刘质检（质检）") ||
		!strings.Contains(opContent, "需处理成员：王采购、陈采购（采购员）") ||
		!strings.Contains(opContent, "修改内容：实收型号发错") {
		t.Fatalf("operational rollback missing actor/targets/change detail: %q", opContent)
	}
	var opMeta map[string]any
	if err := json.Unmarshal(opMetaRaw, &opMeta); err != nil {
		t.Fatalf("unmarshal operational metadata: %v", err)
	}
	if _, leaked := opMeta["customer_name"]; leaked {
		t.Fatalf("operational metadata leaked customer_name: %#v", opMeta)
	}
	if _, leaked := opMeta["total_amount"]; leaked {
		t.Fatalf("operational metadata leaked total_amount: %#v", opMeta)
	}
	if opMeta["change_detail"] != reworkOpts.ChangeDetail {
		t.Fatalf("operational metadata missing change_detail: %#v", opMeta)
	}
}

func TestCanOwnerSelfDeleteNewCustomerBoundaries(t *testing.T) {
	now := time.Now()
	if !canOwnerSelfDeleteNewCustomer(10, 10, 0, 0, now.Add(-10*time.Minute), now) {
		t.Fatal("owner should be able to self-delete a freshly created empty customer")
	}
	if canOwnerSelfDeleteNewCustomer(10, 11, 0, 0, now.Add(-10*time.Minute), now) {
		t.Fatal("different employee must NEVER self-delete another salesperson's customer")
	}
	if canOwnerSelfDeleteNewCustomer(10, 10, 1, 0, now.Add(-10*time.Minute), now) {
		t.Fatal("customer with existing orders/quotes must require admin approval")
	}
	if canOwnerSelfDeleteNewCustomer(10, 10, 0, 1, now.Add(-10*time.Minute), now) {
		t.Fatal("customer with credit ledger entries must require admin approval")
	}
	if canOwnerSelfDeleteNewCustomer(10, 10, 0, 0, now.Add(-25*time.Hour), now) {
		t.Fatal("customer older than 24h must require admin approval")
	}
}
