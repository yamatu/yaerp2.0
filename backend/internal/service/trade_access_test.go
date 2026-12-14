package service

import (
	"slices"
	"testing"

	"yaerp/internal/model"
)

func TestCanViewTradeOrderUsesOwnerOrCurrentStage(t *testing.T) {
	service := &TradeService{}
	access := &tradeUserAccess{
		profile:     model.TradeAccessProfile{},
		stageAccess: map[string]bool{model.TradeStageInspection: true},
	}
	if !service.canViewTradeOrder(7, &model.TradeOrder{OwnerID: 7, Stage: model.TradeStagePurchase}, access) {
		t.Fatal("order owner should keep access to their own workflow")
	}
	if !service.canViewTradeOrder(7, &model.TradeOrder{OwnerID: 9, Stage: model.TradeStageInspection}, access) {
		t.Fatal("current-stage assignee should see the corresponding task")
	}
	if service.canViewTradeOrder(7, &model.TradeOrder{OwnerID: 9, Stage: model.TradeStageShipment}, access) {
		t.Fatal("employee must not see an unrelated stage")
	}
}

func TestCanViewTradeOrderAllowsConfiguredPositionsToFollowProgress(t *testing.T) {
	service := &TradeService{}
	access := &tradeUserAccess{
		profile:       model.TradeAccessProfile{CanViewOrderProgress: true},
		positionCodes: map[string]bool{"sales": true},
		stageAccess:   map[string]bool{model.TradeStageInquiry: true},
	}
	order := &model.TradeOrder{OwnerID: 9, Stage: model.TradeStagePacking}
	if !service.canViewTradeOrder(7, order, access) {
		t.Fatal("configured trade position should be able to follow order progress after handoff")
	}
	stages := tradeOrderScopeStages(access)
	for _, wanted := range []string{model.TradeStageInquiry, model.TradeStagePacking, model.TradeStageCompleted, model.TradeStageCancelled} {
		if !slices.Contains(stages, wanted) {
			t.Fatalf("progress scope should include stage %q: %#v", wanted, stages)
		}
	}
}

func TestTradeCustomerAccessScopeRequiresCustomerResponsibility(t *testing.T) {
	codes := map[string]bool{"packing": true}
	canView, canViewContact, canViewPricing := tradeCustomerAccessScope(false, false, true, codes)
	if canView || canViewContact || canViewPricing {
		t.Fatal("an unrelated task position must not receive customer data")
	}

	codes = map[string]bool{"quotation": true}
	canView, canViewContact, canViewPricing = tradeCustomerAccessScope(false, false, true, codes)
	if !canView || !canViewContact || !canViewPricing {
		t.Fatal("the active customer quotation task should receive the customer data it needs")
	}

	canView, canViewContact, canViewPricing = tradeCustomerAccessScope(false, true, false, map[string]bool{})
	if !canView || !canViewContact || !canViewPricing {
		t.Fatal("an order owner must retain access to their own customer")
	}
}

func TestTradePaymentRecordScopeUsesOrderAndTaskBoundaries(t *testing.T) {
	canView, canViewAll, canUpload, canManage := tradePaymentRecordScope(
		false, true, false, model.TradePaymentRecordAccessNone,
	)
	if !canView || canViewAll || !canUpload || canManage {
		t.Fatal("an order owner must be able to upload and view only their own payment proofs")
	}

	canView, canViewAll, canUpload, canManage = tradePaymentRecordScope(
		false, false, false, model.TradePaymentRecordAccessOwn,
	)
	if canView || canViewAll || canUpload || canManage {
		t.Fatal("own-record access must not expose payment proofs on unrelated orders")
	}

	canView, canViewAll, canUpload, canManage = tradePaymentRecordScope(
		false, false, true, model.TradePaymentRecordAccessOwn,
	)
	if !canView || canViewAll || !canUpload || canManage {
		t.Fatal("a current task assignee with own-record access must only manage their own proof")
	}

	canView, canViewAll, canUpload, canManage = tradePaymentRecordScope(
		false, false, false, model.TradePaymentRecordAccessAll,
	)
	if !canView || !canViewAll || !canUpload || !canManage {
		t.Fatal("explicit all-record access must retain reconciliation permissions")
	}
}

func TestTradeSupplierAccessScopeRequiresMatchingCurrentStage(t *testing.T) {
	codes := map[string]bool{"quotation": true, "warehouse": true}
	canView, canViewPricing := tradeSupplierAccessScope(false, model.TradeStageReceiving, codes)
	if canView || canViewPricing {
		t.Fatal("holding another non-procurement position must not expose suppliers during receiving")
	}

	canView, canViewPricing = tradeSupplierAccessScope(false, model.TradeStageQuotation, codes)
	if canView || canViewPricing {
		t.Fatal("quotation-only role must NOT see supplier identities or purchase costs")
	}

	salesCodes := map[string]bool{"sales": true, "quotation": true, "purchasing": true}
	for _, stage := range tradeStageOrder {
		v, p := tradeSupplierAccessScope(false, stage, salesCodes)
		if v || p {
			t.Fatalf("salesperson must NEVER see suppliers or purchase costs in stage %q", stage)
		}
	}

	codes["purchasing"] = true
	canView, canViewPricing = tradeSupplierAccessScope(false, model.TradeStageQuotation, codes)
	if !canView || !canViewPricing {
		t.Fatal("a non-sales procurement employee may use supplier costs for quotation")
	}

	canView, canViewPricing = tradeSupplierAccessScope(true, model.TradeStageCompleted, map[string]bool{})
	if !canView || !canViewPricing {
		t.Fatal("full-access managers must retain supplier cost visibility")
	}
}

func TestRedactTradeTimelineDetailsKeepsOnlyCurrentTaskHandoff(t *testing.T) {
	actorID := int64(5)
	events := []model.TradeOrderStageEvent{
		{ID: 1, FromStage: model.TradeStageInquiry, ToStage: model.TradeStageSupplierQuote, ActorID: &actorID, ActorName: "sales", Note: "private inquiry note", Snapshot: map[string]any{"price": 10}},
		{ID: 2, FromStage: model.TradeStageSupplierQuote, ToStage: model.TradeStageQuotation, ActorID: &actorID, ActorName: "quotation", Note: "current handoff note", Snapshot: map[string]any{"supplier": "private"}},
	}
	redactTradeTimelineDetails(events, model.TradeStageQuotation, true)
	if events[0].Note != "" || events[0].ActorID != nil || events[0].ActorName != "" || len(events[0].Snapshot) != 0 {
		t.Fatalf("historic timeline details should be redacted: %#v", events[0])
	}
	if events[1].Note != "current handoff note" || events[1].ActorName != "quotation" || len(events[1].Snapshot) != 0 {
		t.Fatalf("current task handoff should keep note and actor but hide snapshot: %#v", events[1])
	}

	redactTradeTimelineDetails(events, model.TradeStagePacking, false)
	if events[1].Note != "" || events[1].ActorID != nil || events[1].ActorName != "" {
		t.Fatalf("progress-only timeline must not expose task details: %#v", events[1])
	}
}

func TestRedactTradePaymentRecordsUsesUploaderScope(t *testing.T) {
	quotes := []model.TradeCustomerQuoteRound{{
		ID: 1, Status: "accepted", PaymentStatus: "paid", PaymentCurrency: "USD", PaidAmount: 100,
		PaymentProofs: []model.TradePaymentProof{
			{ID: 11, UploadedBy: 7, UploadedByName: "current"},
			{ID: 12, UploadedBy: 9, UploadedByName: "other"},
		},
	}}
	redactTradePaymentRecords(7, quotes, &model.TradeOrderAccess{CanViewPaymentRecords: true})
	if len(quotes[0].PaymentProofs) != 1 || quotes[0].PaymentProofs[0].UploadedBy != 7 {
		t.Fatalf("own scope must only retain the current user's proof: %#v", quotes[0].PaymentProofs)
	}
	if quotes[0].PaymentStatus != "" || quotes[0].PaidAmount != 0 {
		t.Fatal("own scope must hide aggregate payment status and amount")
	}

	redactTradePaymentRecords(7, quotes, &model.TradeOrderAccess{})
	if quotes[0].PaymentStatus != "" || quotes[0].PaidAmount != 0 || quotes[0].PaymentProofs != nil {
		t.Fatalf("users without payment access must not receive payment data: %#v", quotes[0])
	}
}

func TestRedactTradePaymentRecordsKeepsAllScope(t *testing.T) {
	quotes := []model.TradeCustomerQuoteRound{{
		PaymentStatus: "partial", PaymentCurrency: "USD", PaidAmount: 75,
		PaymentProofs: []model.TradePaymentProof{{ID: 11, UploadedBy: 7}, {ID: 12, UploadedBy: 9}},
	}}
	redactTradePaymentRecords(7, quotes, &model.TradeOrderAccess{
		CanViewPaymentRecords: true, CanViewAllPaymentRecords: true,
	})
	if quotes[0].PaymentStatus != "partial" || quotes[0].PaidAmount != 75 || len(quotes[0].PaymentProofs) != 2 {
		t.Fatalf("all scope should retain the complete payment record: %#v", quotes[0])
	}
}

func TestRedactTradePIBankImagesRequiresPIAccess(t *testing.T) {
	attachmentID := int64(18)
	quotes := []model.TradeCustomerQuoteRound{{
		PIBankDetailsImageAttachmentID: &attachmentID,
		PIBankDetailsImageURL:          "/files/18/content",
	}}
	redactTradePIBankImages(quotes, &model.TradeOrderAccess{})
	if quotes[0].PIBankDetailsImageAttachmentID != nil || quotes[0].PIBankDetailsImageURL != "" {
		t.Fatalf("PI bank image must be hidden without PI access: %#v", quotes[0])
	}

	quotes[0].PIBankDetailsImageAttachmentID = &attachmentID
	quotes[0].PIBankDetailsImageURL = "/files/18/content"
	redactTradePIBankImages(quotes, &model.TradeOrderAccess{CanViewPI: true})
	if quotes[0].PIBankDetailsImageAttachmentID == nil || quotes[0].PIBankDetailsImageURL == "" {
		t.Fatalf("PI bank image should remain visible to PI users: %#v", quotes[0])
	}
}

func TestTradePaymentReviewQuotesHidesQuotePricing(t *testing.T) {
	quotes := []model.TradeCustomerQuoteRound{
		{ID: 1, Status: "draft", GoodsAmount: 90},
		{
			ID: 2, OrderID: 3, RoundNo: 2, Currency: "USD", Status: "accepted",
			GoodsAmount: 100, TotalAmount: 120, CustomerFeedback: "private negotiation",
			PaymentStatus: "partial", PaymentCurrency: "USD", PaidAmount: 60,
			PaymentProofs: []model.TradePaymentProof{{ID: 5, UploadedBy: 7}},
		},
	}
	review := tradePaymentReviewQuotes(quotes)
	if len(review) != 1 || review[0].ID != 2 {
		t.Fatalf("payment review should only expose the accepted quote: %#v", review)
	}
	if review[0].GoodsAmount != 0 || review[0].TotalAmount != 0 || review[0].CustomerFeedback != "" || len(review[0].Items) != 0 {
		t.Fatalf("payment review must not expose quote pricing or negotiation details: %#v", review[0])
	}
	if review[0].PaymentStatus != "partial" || review[0].PaidAmount != 60 || len(review[0].PaymentProofs) != 1 {
		t.Fatalf("payment reconciliation fields should remain available: %#v", review[0])
	}
}

func TestNormalizeTradePaymentRecordAccess(t *testing.T) {
	for input, expected := range map[string]string{
		model.TradePaymentRecordAccessNone: model.TradePaymentRecordAccessNone,
		model.TradePaymentRecordAccessOwn:  model.TradePaymentRecordAccessOwn,
		model.TradePaymentRecordAccessAll:  model.TradePaymentRecordAccessAll,
		"unexpected":                       model.TradePaymentRecordAccessNone,
	} {
		if actual := normalizeTradePaymentRecordAccess(input); actual != expected {
			t.Fatalf("normalize %q: expected %q, got %q", input, expected, actual)
		}
	}
}

func TestRedactTradeCustomerContact(t *testing.T) {
	accountID, channelID := int64(8), int64(9)
	customer := &model.TradeCustomer{
		Name: "Customer", ContactName: "Alice", Email: "alice@example.com", Phone: "123",
		WhatsAppAccountID: &accountID, WhatsAppChatID: "123@c.us", WhatsAppChatName: "Alice",
		ChannelID: &channelID, Tags: []string{"vip"}, Notes: "private",
	}
	redactTradeCustomerContact(customer)
	if customer.Name != "Customer" {
		t.Fatal("customer identity should remain available to operational roles")
	}
	if customer.ContactName != "" || customer.Email != "" || customer.Phone != "" || customer.ChannelID != nil || len(customer.Tags) != 0 {
		t.Fatal("customer contact and collaboration fields were not fully redacted")
	}
}

func TestRedactTradeWorkflowDataByStageScope(t *testing.T) {
	item := &model.TradeOrderItem{WorkflowData: map[string]any{
		"purchase_status": "已下单", "warehouse_location": "A-1", "inspection_issue": "scratch", "marks": "customer mark",
	}}
	redactTradeWorkflowData(item, &model.TradeOrderAccess{CanViewReceiving: true})
	if item.WorkflowData["warehouse_location"] != "A-1" {
		t.Fatal("receiving data should remain visible")
	}
	for _, key := range []string{"purchase_status", "inspection_issue", "marks"} {
		if _, exists := item.WorkflowData[key]; exists {
			t.Fatalf("workflow key %q should be redacted", key)
		}
	}
}

func TestProcurementBuyerRetainsSupplierCostAcrossPostPurchaseStages(t *testing.T) {
	buyerCodes := map[string]bool{"sourcing": true, "purchasing": true}
	for _, stage := range []string{
		model.TradeStageSupplierQuote,
		model.TradeStageQuotation,
		model.TradeStagePurchase,
		model.TradeStageReceiving,
		model.TradeStageInspection,
		model.TradeStagePacking,
		model.TradeStageShipment,
		model.TradeStageCompleted,
	} {
		canView, canViewPricing := tradeSupplierAccessScope(false, stage, buyerCodes)
		if !canView || !canViewPricing {
			t.Fatalf("procurement buyer must retain supplier and purchase cost visibility in stage %q", stage)
		}
	}
}

func TestRedactTradeOrderHidesProfitSellPriceAndPaymentsFromBuyer(t *testing.T) {
	svc := &TradeService{}
	channelID := int64(42)
	modules := model.AllTradeModules()
	access := &tradeUserAccess{
		profile: model.TradeAccessProfile{
			UserID:                 20,
			PositionCodes:          []string{"sourcing", "purchasing"},
			PositionNames:          []string{"供应商询价", "采购下单"},
			AllowedStages:          []string{model.TradeStageSupplierQuote, model.TradeStagePurchase},
			CanViewOrderProgress:   true,
			CanViewSuppliers:       true,
			CanManageSuppliers:     true,
			CanViewSupplierPricing: true,
			IsProcurementOnly:      true,
			PaymentRecordAccess:    model.TradePaymentRecordAccessNone,
		},
		positionCodes: map[string]bool{"sourcing": true, "purchasing": true},
		stageAccess:   map[string]bool{model.TradeStageSupplierQuote: true, model.TradeStagePurchase: true},
		stageLookup: &tradeStageLookup{
			svc: svc,
			admins: map[int64]tradeLookupBool{
				20: {value: false},
			},
			positions: map[string]tradeLookupPosition{
				model.TradeStagePurchase:   {position: &model.TradePosition{ID: 4, Code: "purchasing", Stage: model.TradeStagePurchase, Enabled: true}},
				model.TradeStageInspection: {position: &model.TradePosition{ID: 6, Code: "quality", Stage: model.TradeStageInspection, Enabled: true}},
				model.TradeStagePacking:    {position: &model.TradePosition{ID: 7, Code: "packing", Stage: model.TradeStagePacking, Enabled: true}},
				model.TradeStageCompleted:  {position: &model.TradePosition{ID: 9, Code: "manager", Stage: model.TradeStageCompleted, Enabled: true}},
			},
			memberships: map[[2]int64]tradeLookupBool{
				{20, 4}: {value: true},
				{20, 6}: {value: false},
				{20, 7}: {value: false},
				{20, 9}: {value: false},
			},
			members: map[int64]tradeLookupUserIDs{
				4: {userIDs: []int64{20}},
				6: {userIDs: []int64{30}},
				7: {userIDs: []int64{31}},
				9: {userIDs: []int64{1}},
			},
			modules: &modules,
		},
	}
	for _, stage := range []string{model.TradeStagePurchase, model.TradeStageCompleted} {
		order := &model.TradeOrder{
			ID:                   100,
			OrderNo:              "TRD-2026-001",
			OwnerID:              7,
			Stage:                stage,
			CustomerID:           88,
			CustomerName:         "Acme Global",
			CustomerCompany:      "Acme Inc.",
			ChannelID:            &channelID,
			Notes:                "VIP customer private margin 45%",
			AISourceText:         "sell 1000 buy 400",
			Currency:             "USD",
			TotalAmount:          1000,
			QuotedGoodsAmount:    900,
			QuoteExchangeRateCNY: 7.2,
			QuotedFreightAmount:  100,
			PaymentMethod:        "T/T",
			ActualFreightAmount:  300,
			AdditionalCostAmount: 50,
			Customer:             &model.TradeCustomer{ID: 88, Name: "Acme Global", Email: "ceo@acme.com", Phone: "+1-555-0100"},
			ProfitSummary:        &model.TradeProfitSummary{ProfitAmountCNY: 3200, ProfitMargin: 44.4},
			CustomerQuotes: []model.TradeCustomerQuoteRound{{
				ID: 1, Status: "accepted", Currency: "USD", TotalAmount: 1000, ProfitMarginPercent: 45,
				PaymentStatus: "paid", PaidAmount: 1000,
				PaymentProofs: []model.TradePaymentProof{{ID: 9, UploadedBy: 7}},
			}},
			Items: []model.TradeOrderItem{{
				ID: 10, SKU: "A660-2005", ProductName: "Servo Drive", Quantity: 2,
				TargetPrice: 400, QuotedPrice: 450, FreightAmount: 50,
				SupplierName: "华东工控厂", PurchaseCurrency: "CNY", PurchasePrice: 1100,
			}},
		}
		if err := svc.redactTradeOrder(20, order, access); err != nil {
			t.Fatalf("stage %s redact failed: %v", stage, err)
		}
		if order.TotalAmount != 0 || order.QuotedGoodsAmount != 0 || order.QuoteExchangeRateCNY != 0 ||
			order.ProfitSummary != nil || len(order.CustomerQuotes) != 0 ||
			order.CustomerID != 0 || order.CustomerName != "受限客户" || order.Customer != nil ||
			order.ChannelID != nil || order.Notes != "" || order.AISourceText != "" {
			t.Fatalf("stage %s leaked customer/pricing/profit data to buyer: %#v", stage, order)
		}
		item := order.Items[0]
		if item.QuotedPrice != 0 || item.TargetPrice != 0 || item.FreightAmount != 0 {
			t.Fatalf("stage %s leaked item sell price to buyer: %#v", stage, item)
		}
		if item.SupplierName != "华东工控厂" || item.PurchasePrice != 1100 || item.PurchaseCurrency != "CNY" {
			t.Fatalf("stage %s stripped buyer's own supplier/purchase cost: %#v", stage, item)
		}
		if !order.Access.CanViewSupplier || !order.Access.CanViewSupplierPricing ||
			!order.Access.CanViewReceiving || !order.Access.CanViewInspection ||
			order.Access.CanViewProfit || order.Access.CanViewCustomerPricing || order.Access.CanViewPaymentRecords {
			t.Fatalf("stage %s unexpected buyer order access flags: %#v", stage, order.Access)
		}
	}
}

func TestQuoteHistoryBuyerAndWarehouseRedaction(t *testing.T) {
	item := &model.TradeOrderItem{
		SupplierName:     "深圳精密配件",
		PurchaseCurrency: "CNY",
		PurchasePrice:    320,
	}
	buyerRec := model.TradeQuoteHistoryRecord{
		SKU: "SKU-1", CustomerID: 5, CustomerName: "MegaCorp", Currency: "USD",
		UnitPrice: 120, Amount: 240, FreightAmount: 30, ExchangeRateCNY: 7.2,
		ProfitMarginPercent: 45, UnitPriceCNY: 864, UnitProfitCNY: 544, ProfitMargin: 62.9, CostComplete: true,
	}
	applyTradeHistoryBuyerCostOnly(&buyerRec, item)
	if buyerRec.UnitPrice != 0 || buyerRec.Amount != 0 || buyerRec.Currency != "" ||
		buyerRec.CustomerID != 0 || buyerRec.CustomerName != "" ||
		buyerRec.ProfitMargin != 0 || buyerRec.UnitProfitCNY != 0 || buyerRec.CostComplete {
		t.Fatalf("buyer quote history must redact all selling prices, customer names, and profit: %#v", buyerRec)
	}
	if buyerRec.SupplierName != "深圳精密配件" || buyerRec.PurchasePrice != 320 || buyerRec.PurchaseCurrency != "CNY" {
		t.Fatalf("buyer quote history must preserve supplier and purchase price: %#v", buyerRec)
	}

	warehouseRec := model.TradeQuoteHistoryRecord{
		SKU: "SKU-1", CustomerID: 5, CustomerName: "MegaCorp", Currency: "USD",
		UnitPrice: 120, Amount: 240, SupplierName: "深圳精密配件", PurchasePrice: 320,
	}
	redactTradeHistoryCostAndProfit(&warehouseRec, 99, false)
	if warehouseRec.UnitPrice != 0 || warehouseRec.PurchasePrice != 0 || warehouseRec.SupplierName != "" || warehouseRec.CustomerName != "" {
		t.Fatalf("warehouse quote history must hide both selling price and purchase cost: %#v", warehouseRec)
	}
}

func TestSalespersonIsolationAndTitleRedaction(t *testing.T) {
	svc := &TradeService{}
	modules := model.AllTradeModules()
	makeLookup := func(uid int64) *tradeStageLookup {
		return &tradeStageLookup{
			svc: svc,
			admins: map[int64]tradeLookupBool{
				uid: {value: false},
			},
			positions: map[string]tradeLookupPosition{
				model.TradeStageInquiry:    {position: &model.TradePosition{ID: 1, Code: "sales", Stage: model.TradeStageInquiry, Enabled: true}},
				model.TradeStagePurchase:   {position: &model.TradePosition{ID: 4, Code: "purchasing", Stage: model.TradeStagePurchase, Enabled: true}},
				model.TradeStageInspection: {position: &model.TradePosition{ID: 6, Code: "quality", Stage: model.TradeStageInspection, Enabled: true}},
				model.TradeStagePacking:    {position: &model.TradePosition{ID: 7, Code: "packing", Stage: model.TradeStagePacking, Enabled: true}},
				model.TradeStageShipment:   {position: &model.TradePosition{ID: 8, Code: "logistics", Stage: model.TradeStageShipment, Enabled: true}},
				model.TradeStageCompleted:  {position: &model.TradePosition{ID: 9, Code: "manager", Stage: model.TradeStageCompleted, Enabled: true}},
			},
			memberships: map[[2]int64]tradeLookupBool{
				{uid, 1}: {value: uid == 10},
				{uid, 4}: {value: uid == 30},
				{uid, 6}: {value: false},
				{uid, 7}: {value: false},
				{uid, 8}: {value: false},
				{uid, 9}: {value: false},
			},
			members: map[int64]tradeLookupUserIDs{
				1: {userIDs: []int64{10, 20}},
				4: {userIDs: []int64{30}},
				6: {userIDs: []int64{31}},
				7: {userIDs: []int64{32}},
				8: {userIDs: []int64{33}},
				9: {userIDs: []int64{1}},
			},
			modules: &modules,
		}
	}

	// Pure salesperson (user 10) must NOT view colleague's (user 20) inquiry or downstream order.
	salesAccess := &tradeUserAccess{
		profile: model.TradeAccessProfile{
			UserID:                 10,
			PositionCodes:          []string{"sales"},
			AllowedStages:          []string{model.TradeStageInquiry},
			CanViewOrderProgress:   false,
			CanViewCustomers:       true,
			CanViewCustomerPricing: true,
		},
		positionCodes: map[string]bool{"sales": true},
		stageAccess:   map[string]bool{model.TradeStageInquiry: true},
		stageLookup:   makeLookup(10),
	}
	colleagueInquiry := &model.TradeOrder{ID: 1, OrderNo: "FT-2026-0001", OwnerID: 20, Stage: model.TradeStageInquiry}
	if svc.canViewTradeOrder(10, colleagueInquiry, salesAccess) {
		t.Fatal("salesperson must NOT see another salesperson's inquiry order")
	}
	if stages := tradeOrderScopeStages(salesAccess); len(stages) != 0 {
		t.Fatalf("sales-only scope stages must exclude shared inquiry pool, got %#v", stages)
	}
	ownOrder := &model.TradeOrder{ID: 2, OrderNo: "FT-2026-0002", OwnerID: 10, Stage: model.TradeStagePurchase}
	if !svc.canViewTradeOrder(10, ownOrder, salesAccess) {
		t.Fatal("salesperson must keep access to their own order")
	}

	// Non-owner sales seat must NOT get CanViewShipment on a colleague's order.
	orderAccess, err := svc.orderAccessForUser(10, &model.TradeOrder{ID: 3, OrderNo: "FT-2026-0003", OwnerID: 20, Stage: model.TradeStageShipment}, salesAccess)
	if err != nil {
		t.Fatalf("orderAccessForUser failed: %v", err)
	}
	if orderAccess.CanViewShipment {
		t.Fatal("non-owner salesperson must NOT receive CanViewShipment on another salesperson's order")
	}

	// Explicit admin PaymentRecordAccessNone must override owner's default payment access.
	revokedAccess := &tradeUserAccess{
		profile: model.TradeAccessProfile{
			UserID:              10,
			PaymentRecordAccess: model.TradePaymentRecordAccessNone,
		},
		positionCodes:          map[string]bool{"sales": true},
		stageAccess:            map[string]bool{model.TradeStageInquiry: true},
		hasExplicitPaymentPerm: true,
		stageLookup:            makeLookup(10),
	}
	revokedOrderAccess, err := svc.orderAccessForUser(10, ownOrder, revokedAccess)
	if err != nil {
		t.Fatalf("orderAccessForUser failed: %v", err)
	}
	if revokedOrderAccess.CanViewPaymentRecords || revokedOrderAccess.CanUploadPaymentProofs {
		t.Fatalf("explicit PaymentRecordAccessNone must override owner default: %#v", revokedOrderAccess)
	}

	// Buyer redaction must strip customer name embedded in Title and OrdoroOrderNumber.
	buyerAccess := &tradeUserAccess{
		profile: model.TradeAccessProfile{
			UserID:                 30,
			CanViewOrderProgress:   true,
			CanViewSuppliers:       true,
			CanViewSupplierPricing: true,
			IsProcurementOnly:      true,
		},
		positionCodes: map[string]bool{"purchasing": true},
		stageAccess:   map[string]bool{model.TradeStagePurchase: true},
		stageLookup:   makeLookup(30),
	}
	order := &model.TradeOrder{
		ID: 4, OrderNo: "FT-2026-0004", OwnerID: 20, Stage: model.TradeStagePurchase,
		Title: "美国Dustie Ball · 1-1-32001", CustomerName: "美国Dustie Ball",
		OrdoroOrderNumber: "1-1-32001",
	}
	if err := svc.redactTradeOrder(30, order, buyerAccess); err != nil {
		t.Fatalf("redactTradeOrder failed: %v", err)
	}
	if order.Title != "FT-2026-0004" || order.OrdoroOrderNumber != "" || order.CustomerName != "受限客户" {
		t.Fatalf("buyer redaction leaked title or ordoro number: title=%q ordoro=%q cust=%q", order.Title, order.OrdoroOrderNumber, order.CustomerName)
	}
}
