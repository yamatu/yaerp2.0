package service

import (
	"database/sql"
	"errors"
	"fmt"
	"sync"

	"yaerp/internal/model"
)

type tradeUserAccess struct {
	profile                model.TradeAccessProfile
	positionCodes          map[string]bool
	positionIDs            map[int64]bool
	stageAccess            map[string]bool
	hasExplicitPaymentPerm bool
	// Set while a list of orders is resolved; nil means look up per call.
	stageLookup *tradeStageLookup
}

func (s *TradeService) AccessProfile(userID int64) (*model.TradeAccessProfile, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	profile := access.profile
	return &profile, nil
}

func (s *TradeService) loadTradeUserAccess(userID int64) (*tradeUserAccess, error) {
	var (
		admin     bool
		adminErr  error
		positions []model.TradePosition
		posErr    error
		wg        sync.WaitGroup
	)
	wg.Add(2)
	go func() {
		defer wg.Done()
		admin, adminErr = s.isAdmin(userID)
	}()
	go func() {
		defer wg.Done()
		positions, posErr = s.repo.ListUserPositions(userID)
	}()
	wg.Wait()
	if adminErr != nil {
		return nil, adminErr
	}
	if posErr != nil {
		return nil, posErr
	}
	codes := make(map[string]bool, len(positions))
	posIDs := make(map[int64]bool, len(positions))
	stages := make(map[string]bool, len(positions))
	positionCodes := make([]string, 0, len(positions))
	positionNames := make([]string, 0, len(positions))
	allowedStages := make([]string, 0, len(positions))
	for _, position := range positions {
		codes[position.Code] = true
		posIDs[position.ID] = true
		stages[position.Stage] = true
		positionCodes = append(positionCodes, position.Code)
		positionNames = append(positionNames, position.Name)
		allowedStages = append(allowedStages, position.Stage)
	}
	manager := admin || codes["manager"]
	paymentRecordAccess := model.TradePaymentRecordAccessNone
	hasExplicitPaymentPerm := false
	if admin {
		paymentRecordAccess = model.TradePaymentRecordAccessAll
	} else {
		if manager {
			paymentRecordAccess = model.TradePaymentRecordAccessAll
		} else if codes["sales"] || codes["quotation"] {
			// Procurement roles ("purchasing" / "sourcing") and non-trade accounts
			// default to none so customer payment receipts cannot expose selling
			// totals and profit margins.
			paymentRecordAccess = model.TradePaymentRecordAccessOwn
		}
		for _, permission := range s.cachedPaymentRecordPermissions() {
			if permission.UserID == userID {
				paymentRecordAccess = normalizeTradePaymentRecordAccess(permission.Access)
				hasExplicitPaymentPerm = true
				break
			}
		}
	}
	// Operational roles follow orders across workflow stages (with sensitive
	// customer/pricing fields strictly redacted). Pure sales seats only see
	// their own orders so competing salespersons never view colleagues' deals.
	hasOperationalRole := codes["sourcing"] || codes["purchasing"] || codes["quotation"] ||
		codes["warehouse"] || codes["quality"] || codes["packing"] || codes["forwarder"] || codes["logistics"]
	canViewOrderProgress := admin || manager || hasOperationalRole
	canManageCustomerData := admin || manager || codes["sales"]
	// Supplier directory and supplier identities are strictly hidden from sales
	// and customer-quotation seats; only admins, managers, and dedicated
	// procurement roles (sourcing / purchasing without sales or quotation) may view/manage them.
	canManageSupplierData := admin || manager || ((codes["sourcing"] || codes["purchasing"]) && !codes["sales"] && !codes["quotation"])
	canViewCustomerPricing := admin || manager || codes["sales"] || codes["quotation"]
	canViewSupplierPricing := admin || manager || ((codes["sourcing"] || codes["purchasing"]) && !codes["sales"] && !codes["quotation"])
	isProcurementOnly := !admin && !manager && (codes["sourcing"] || codes["purchasing"]) && !codes["sales"] && !codes["quotation"]
	scopeLabel := "未分配外贸岗位（仅本人历史业务单可见）"
	switch {
	case admin:
		scopeLabel = "管理员：全部外贸数据"
	case manager:
		scopeLabel = "业务负责人：全部外贸流程"
	case isProcurementOnly:
		scopeLabel = fmt.Sprintf("采购岗位（%s）：仅见供应商与采购成本，已隐藏卖价与利润", joinTradeLabels(positionNames))
	case codes["sales"] && !hasOperationalRole:
		scopeLabel = "业务员：仅显示本人负责的客户与业务单"
	case len(positionNames) > 0:
		scopeLabel = fmt.Sprintf("岗位进度：%s（详细数据按岗位权限显示）", joinTradeLabels(positionNames))
	}
	return &tradeUserAccess{
		profile: model.TradeAccessProfile{
			UserID: userID, IsAdmin: admin, IsManager: manager,
			PositionCodes: positionCodes, PositionNames: positionNames, AllowedStages: allowedStages,
			CanViewAllOrders: admin || manager, CanViewOrderProgress: canViewOrderProgress,
			CanViewCustomers:       canManageCustomerData,
			CanCreateCustomers:     canManageCustomerData,
			CanCreateOrders:        canManageCustomerData,
			CanViewSuppliers:       canManageSupplierData,
			CanManageSuppliers:     canManageSupplierData,
			CanViewBossPanel:       admin || manager,
			CanViewProfit:          admin || manager,
			CanViewCustomerPricing: canViewCustomerPricing,
			CanViewSupplierPricing: canViewSupplierPricing,
			IsProcurementOnly:      isProcurementOnly,
			PaymentRecordAccess:    paymentRecordAccess,
			ScopeLabel:             scopeLabel,
		},
		positionCodes:          codes,
		positionIDs:            posIDs,
		stageAccess:            stages,
		hasExplicitPaymentPerm: hasExplicitPaymentPerm,
	}, nil
}

func joinTradeLabels(values []string) string {
	if len(values) == 0 {
		return "未配置"
	}
	result := values[0]
	for index := 1; index < len(values); index++ {
		result += "、" + values[index]
	}
	return result
}

func (s *TradeService) canViewTradeOrder(userID int64, order *model.TradeOrder, access *tradeUserAccess) bool {
	if order == nil || access == nil {
		return false
	}
	// "inquiry" is strictly owner-scoped so competing salespersons cannot view
	// each other's inquiry orders simply by holding the shared sales position.
	stageMatch := order.Stage != model.TradeStageInquiry && access.stageAccess[order.Stage]
	return access.profile.CanViewAllOrders || access.profile.CanViewOrderProgress || order.OwnerID == userID || stageMatch
}

func tradeOrderScopeStages(access *tradeUserAccess) []string {
	if access == nil {
		return nil
	}
	if !access.profile.CanViewOrderProgress || access.profile.CanViewAllOrders {
		if access.profile.CanViewAllOrders {
			return access.profile.AllowedStages
		}
		// Never expose other salespersons' inquiry orders via shared stage matching;
		// own orders are always matched by o.owner_id = $2.
		stages := make([]string, 0, len(access.profile.AllowedStages))
		for _, st := range access.profile.AllowedStages {
			if st == model.TradeStageInquiry {
				continue
			}
			stages = append(stages, st)
		}
		return stages
	}
	stages := append([]string{}, tradeStageOrder...)
	return append(stages, model.TradeStageCancelled)
}

func tradeCustomerAccessScope(full, owner, currentTask bool, codes map[string]bool) (bool, bool, bool) {
	// Sales colleagues share the inquiry stage, so a sales seat alone must not
	// reveal another salesperson's customer; only the owner or the quotation
	// desk working the current task may see it.
	customerTask := currentTask && codes["quotation"]
	allowed := full || owner || customerTask
	return allowed, allowed, allowed
}

func tradeSupplierAccessScope(full bool, stage string, codes map[string]bool) (bool, bool) {
	if full {
		return true, true
	}
	// Salespersons (including dual-tagged sales+quotation) must NEVER see
	// supplier identities or supplier quotes at any stage.
	if codes["sales"] {
		return false, false
	}
	canView := false
	canViewPricing := false
	switch stage {
	case model.TradeStageInquiry, model.TradeStageSupplierQuote:
		canView = codes["sourcing"] || codes["purchasing"]
		canViewPricing = canView
	case model.TradeStageQuotation:
		canView = codes["purchasing"] || codes["sourcing"]
		canViewPricing = canView
	case model.TradeStagePurchase:
		canView = codes["purchasing"] || codes["sourcing"]
		canViewPricing = canView
	case model.TradeStageReceiving, model.TradeStageInspection, model.TradeStagePacking, model.TradeStageForwarder, model.TradeStageShipment, model.TradeStageCompleted:
		// Buyers need ongoing visibility of their own supplier and purchase cost
		// during receiving, QC rework/RMA, and historical reorder checks.
		// Selling prices remain strictly hidden unless full manager/admin access.
		canView = codes["purchasing"] || codes["sourcing"]
		canViewPricing = canView
	}
	return canView, canViewPricing
}

func tradePaymentRecordScope(full, owner, currentTask bool, configuredAccess string) (bool, bool, bool, bool) {
	configuredAccess = normalizeTradePaymentRecordAccess(configuredAccess)
	canViewAll := full || configuredAccess == model.TradePaymentRecordAccessAll
	canViewOwn := owner || (currentTask && configuredAccess == model.TradePaymentRecordAccessOwn)
	canView := canViewAll || canViewOwn
	canUpload := canViewAll || owner || (currentTask && configuredAccess == model.TradePaymentRecordAccessOwn)
	return canView, canViewAll, canUpload, canViewAll
}

func (s *TradeService) orderAccessForUser(userID int64, order *model.TradeOrder, access *tradeUserAccess) (*model.TradeOrderAccess, error) {
	if order == nil || access == nil {
		return nil, fmt.Errorf("业务单访问范围不能为空")
	}
	full := access.profile.CanViewAllOrders
	owner := order.OwnerID == userID
	codes := access.positionCodes
	canViewCustomer, canViewCustomerContact, canViewCustomerPricing := tradeCustomerAccessScope(
		full, owner, access.stageAccess[order.Stage], codes,
	)
	canViewSupplier, canViewSupplierPricing := tradeSupplierAccessScope(full, order.Stage, codes)
	// Seeing both the selling price and the purchase cost reveals the margin,
	// which is reserved for admins and the manager position.
	if !full && canViewCustomerPricing {
		canViewSupplierPricing = false
	}
	// The salesperson follows their order through the warehouse as configured
	// in the trade settings (receiving, inspection photos, packing).
	visibility := s.OwnerVisibility()
	canViewPayments, canViewAllPayments, canUploadPaymentProofs, canManagePaymentStatus := tradePaymentRecordScope(
		full, owner, access.stageAccess[order.Stage], access.profile.PaymentRecordAccess,
	)
	if !full && access.hasExplicitPaymentPerm && normalizeTradePaymentRecordAccess(access.profile.PaymentRecordAccess) == model.TradePaymentRecordAccessNone {
		canViewPayments, canViewAllPayments, canUploadPaymentProofs, canManagePaymentStatus = false, false, false, false
	}
	// Incoming domestic supplier tracking & ETA are visible ONLY to full/admin/manager
	// or dedicated non-sales/non-quotation operational roles (sourcing, purchasing,
	// warehouse, quality) — NEVER to salespersons even when visibility.Receiving is on.
	canViewIncomingTracking := full || (!codes["sales"] && !codes["quotation"] && (codes["sourcing"] || codes["purchasing"] || codes["warehouse"] || codes["quality"]))
	result := &model.TradeOrderAccess{
		CanViewCustomer:          canViewCustomer,
		CanViewCustomerContact:   canViewCustomerContact,
		CanViewCustomerPricing:   canViewCustomerPricing,
		CanViewSupplier:          canViewSupplier,
		CanViewSupplierPricing:   canViewSupplierPricing,
		CanViewIncomingTracking:  canViewIncomingTracking,
		CanViewReceiving:         full || codes["purchasing"] || codes["warehouse"] || codes["quality"] || (owner && visibility.Receiving),
		CanViewInspection:        full || codes["purchasing"] || codes["quality"] || codes["packing"] || (owner && visibility.Inspection),
		CanViewPacking:           full || codes["packing"] || codes["forwarder"] || codes["logistics"] || (owner && visibility.Packing),
		CanViewForwarder:         full || codes["packing"] || codes["forwarder"] || codes["logistics"] || (owner && visibility.Forwarder),
		CanViewShipment:          full || owner || codes["forwarder"] || codes["logistics"],
		CanViewProfit:            full,
		CanViewTimeline:          full || owner || access.profile.CanViewOrderProgress,
		CanViewPI:                full || owner,
		CanGeneratePI:            full || owner,
		CanViewPaymentRecords:    canViewPayments,
		CanViewAllPaymentRecords: canViewAllPayments,
		CanUploadPaymentProofs:   canUploadPaymentProofs,
		CanManagePaymentStatus:   canManagePaymentStatus,
	}
	switch {
	case full:
		result.ScopeLabel = "完整流程权限"
	case access.stageAccess[order.Stage]:
		result.ScopeLabel = fmt.Sprintf("当前任务：%s", tradeStageLabel(order.Stage))
	case owner:
		result.ScopeLabel = "本人业务单：隐藏非职责敏感数据"
	default:
		result.ScopeLabel = "流程进度可见：详细数据按岗位权限隐藏"
	}

	canOperate := full
	if !full {
		var err error
		lookup := access.stageLookup
		if lookup == nil {
			lookup = newTradeStageLookup(s)
		}
		canOperate, _, err = lookup.canOperateStage(userID, order, order.Stage)
		if err != nil {
			return nil, err
		}
	}
	earlyStage := order.Stage == model.TradeStageInquiry || order.Stage == model.TradeStageSupplierQuote || order.Stage == model.TradeStageQuotation
	activeStage := order.Stage != model.TradeStageCompleted && order.Stage != model.TradeStageCancelled
	result.CanAddItems = activeStage && (full || (earlyStage && (owner || canOperate)))
	// Product pictures can be fixed at any point of an open order by the
	// salesperson, the current stage's position or a full user.
	result.CanManageItemImages = activeStage && (full || owner || canOperate)
	result.CanManageInspectionPhotos = full
	result.CanEditFreightCost = order.Stage != model.TradeStageCancelled && (full || owner || codes["forwarder"] || codes["logistics"])
	result.CanSupplementProfit = order.Stage != model.TradeStageCancelled && (full || codes["forwarder"] || codes["logistics"] || (owner && canViewCustomerPricing))
	result.CanManageFollowups = order.Stage != model.TradeStageCancelled && (full || (owner && canViewCustomer) || (canViewCustomer && codes["quotation"]))
	result.CanEditSupplierQuotes = earlyStage && (full || (canViewSupplierPricing && (codes["sourcing"] || codes["purchasing"]) && !codes["sales"] && !codes["quotation"]))
	result.CanEditProcurement = order.Stage != model.TradeStageCancelled && (full || (canViewSupplierPricing && (codes["sourcing"] || codes["purchasing"]) && !codes["sales"] && !codes["quotation"]))
	if !full && (result.CanViewInspection || result.CanViewPacking) {
		lookup := access.stageLookup
		if lookup == nil {
			lookup = newTradeStageLookup(s)
		}
		canInspect, _, err := lookup.canOperateStage(userID, order, model.TradeStageInspection)
		if err != nil {
			return nil, err
		}
		canPack, _, err := lookup.canOperateStage(userID, order, model.TradeStagePacking)
		if err != nil {
			return nil, err
		}
		result.CanManageInspectionPhotos = canInspect || canPack || (owner && activeStage)
	}
	return result, nil
}

func normalizeTradePaymentRecordAccess(value string) string {
	switch value {
	case model.TradePaymentRecordAccessAll:
		return model.TradePaymentRecordAccessAll
	case model.TradePaymentRecordAccessOwn:
		return model.TradePaymentRecordAccessOwn
	default:
		return model.TradePaymentRecordAccessNone
	}
}

func (s *TradeService) AuthorizePaymentAttachment(userID, attachmentID int64) (bool, bool, error) {
	references, err := s.repo.ListPaymentProofReferencesByAttachment(attachmentID)
	if err != nil {
		return false, false, err
	}
	piOrderIDs, err := s.repo.ListPIBankImageOrderIDsByAttachment(attachmentID)
	if err != nil {
		return false, false, err
	}
	if len(references) == 0 && len(piOrderIDs) == 0 {
		return false, true, nil
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return true, false, err
	}
	for _, reference := range references {
		if reference.DeletedAt != nil {
			if access.profile.IsAdmin {
				return true, true, nil
			}
			continue
		}
		order, orderErr := s.repo.GetOrder(reference.OrderID, userID, true)
		if errors.Is(orderErr, sql.ErrNoRows) {
			continue
		}
		if orderErr != nil {
			return true, false, orderErr
		}
		if !s.canViewTradeOrder(userID, order, access) {
			continue
		}
		orderAccess, accessErr := s.orderAccessForUser(userID, order, access)
		if accessErr != nil {
			return true, false, accessErr
		}
		if !orderAccess.CanViewPaymentRecords {
			continue
		}
		if orderAccess.CanViewAllPaymentRecords || reference.UploadedBy == userID {
			return true, true, nil
		}
	}
	for _, orderID := range piOrderIDs {
		order, orderErr := s.repo.GetOrder(orderID, userID, true)
		if errors.Is(orderErr, sql.ErrNoRows) {
			continue
		}
		if orderErr != nil {
			return true, false, orderErr
		}
		if !s.canViewTradeOrder(userID, order, access) {
			continue
		}
		orderAccess, accessErr := s.orderAccessForUser(userID, order, access)
		if accessErr != nil {
			return true, false, accessErr
		}
		if orderAccess.CanViewPI {
			return true, true, nil
		}
	}
	return true, false, nil
}

// AuthorizeTradeAttachment enforces per-order access control for ALL trade
// attachments (payment proofs, PI bank images, inspection photos, and product
// item images). Payment proofs and PI bank images always take strict precedence.
func (s *TradeService) AuthorizeTradeAttachment(userID, attachmentID int64) (bool, bool, error) {
	protected, allowed, err := s.AuthorizePaymentAttachment(userID, attachmentID)
	if err != nil || protected {
		return protected, allowed, err
	}
	inspectionOrderIDs, err := s.repo.ListInspectionPhotoOrderIDsByAttachment(attachmentID)
	if err != nil {
		return false, false, err
	}
	itemImageRefs, err := s.repo.ListItemImageOrdersByAttachment(attachmentID)
	if err != nil {
		return false, false, err
	}
	procQuoteRefs, err := s.repo.ListProcurementQuoteAttachmentRefs(attachmentID)
	if err != nil {
		return false, false, err
	}
	if len(inspectionOrderIDs) == 0 && len(itemImageRefs) == 0 && len(procQuoteRefs) == 0 {
		return false, false, nil
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return true, false, err
	}
	for _, ref := range procQuoteRefs {
		if access.profile.CanViewAllOrders || canManageProcurementQuotes(access) || ref.SalespersonID == userID {
			return true, true, nil
		}
	}
	for _, orderID := range inspectionOrderIDs {
		order, orderErr := s.repo.GetOrder(orderID, userID, true)
		if errors.Is(orderErr, sql.ErrNoRows) {
			continue
		}
		if orderErr != nil {
			return true, false, orderErr
		}
		if !s.canViewTradeOrder(userID, order, access) {
			continue
		}
		orderAccess, accessErr := s.orderAccessForUser(userID, order, access)
		if accessErr != nil {
			return true, false, accessErr
		}
		if orderAccess.CanViewInspection {
			return true, true, nil
		}
	}
	for _, ref := range itemImageRefs {
		order, orderErr := s.repo.GetOrder(ref.OrderID, userID, true)
		if errors.Is(orderErr, sql.ErrNoRows) {
			continue
		}
		if orderErr != nil {
			return true, false, orderErr
		}
		if !s.canViewTradeOrder(userID, order, access) {
			continue
		}
		orderAccess, accessErr := s.orderAccessForUser(userID, order, access)
		if accessErr != nil {
			return true, false, accessErr
		}
		if ref.Source == "inquiry" || orderAccess.CanViewInspection {
			return true, true, nil
		}
	}
	return true, false, nil
}

func (s *TradeService) redactTradeOrder(userID int64, order *model.TradeOrder, access *tradeUserAccess) error {
	orderAccess, err := s.orderAccessForUser(userID, order, access)
	if err != nil {
		return err
	}
	// Keep the original unstructured import for audit on the server. It can mix
	// customer pricing, supplier cost, and payment details, so only a fully
	// privileged trade view may receive it.
	if !orderAccess.CanViewCustomerPricing || !orderAccess.CanViewSupplierPricing || !orderAccess.CanViewPaymentRecords {
		order.AISourceText = ""
	}
	order.Access = orderAccess
	// Compute RBAC-scoped missing-profit check BEFORE redacting fields so each
	// role sees only the missing items they are permitted to know/supplement.
	order.ProfitCheck = buildTradeOrderProfitCheck(order, order.Items, order.ProfitSummary, orderAccess, order.OwnerID == userID)
	if !orderAccess.CanViewCustomer {
		order.CustomerID = 0
		order.CustomerName = "受限客户"
		order.CustomerCompany = ""
		order.CustomerAvatarURL = ""
		order.Customer = nil
		// Order titles frequently embed the customer name ("美国Dustie · ..."),
		// so fall back to the neutral OrderNo for non-customer roles.
		order.Title = order.OrderNo
		order.FollowupStatus = ""
		order.NextFollowupAt = nil
		order.LastFollowupAt = nil
		order.LastFollowupNote = ""
		order.FollowupCount = 0
		order.LostReason = ""
		order.Followups = nil
	} else if order.Customer != nil && !orderAccess.CanViewCustomerContact {
		redactTradeCustomerContact(order.Customer)
	}
	if !orderAccess.CanViewCustomer && !orderAccess.CanViewShipment && !orderAccess.CanViewPacking {
		order.OrdoroOrderNumber = ""
	}
	if !orderAccess.CanViewCustomerContact {
		order.ChannelID = nil
		order.Notes = ""
	}
	redactTradePaymentRecords(userID, order.CustomerQuotes, orderAccess)
	redactTradePIBankImages(order.CustomerQuotes, orderAccess)
	if !orderAccess.CanViewProfit {
		for index := range order.CustomerQuotes {
			order.CustomerQuotes[index].ProfitMarginPercent = 0
			for itemIndex := range order.CustomerQuotes[index].Items {
				order.CustomerQuotes[index].Items[itemIndex].MarginPercent = 0
			}
		}
		if !orderAccess.CanEditFreightCost {
			if order.Shipment != nil {
				order.Shipment.ActualFreightCurrency = ""
				order.Shipment.ActualFreightAmount = 0
				order.Shipment.ActualFreightToCNYRate = 0
				order.Shipment.ActualFreightNotes = ""
				order.Shipment.ActualFreightConfirmed = false
			}
			for index := range order.Parcels {
				order.Parcels[index].ActualFreightCurrency = ""
				order.Parcels[index].ActualFreightAmount = 0
				order.Parcels[index].ActualFreightToCNYRate = 0
			}
		}
	}
	if !orderAccess.CanViewCustomerPricing {
		order.TotalAmount = 0
		order.QuotedGoodsAmount = 0
		order.QuoteExchangeRateCNY = 0
		order.QuotedFreightAmount = 0
		order.PaymentFeeAmount = 0
		order.CreditAppliedAmount = 0
		order.OrdoroGrossAmount = 0
		order.QuoteDeadline = nil
		order.PaymentMethod = ""
		order.PaymentTerms = ""
		if orderAccess.CanViewPaymentRecords {
			order.CustomerQuotes = tradePaymentReviewQuotes(order.CustomerQuotes)
		} else {
			order.CustomerQuotes = nil
		}
		order.CustomerQuoteCount = 0
		order.PaymentGalleryDirectoryID = nil
	} else if !orderAccess.CanViewAllPaymentRecords {
		order.PaymentGalleryDirectoryID = nil
	}
	if !orderAccess.CanViewProfit {
		if !orderAccess.CanEditFreightCost {
			order.ActualFreightCurrency = ""
			order.ActualFreightAmount = 0
			order.ActualFreightToCNYRate = 0
			order.ActualFreightNotes = ""
			order.ActualFreightConfirmed = false
		}
		order.AdditionalCostAmount = 0
		order.AdditionalCostNotes = ""
		order.ProfitSummary = nil
	}
	if !orderAccess.CanViewCustomer && !orderAccess.CanViewShipment {
		order.DestinationCountry = ""
		order.DestinationPort = ""
		order.ShippingAddress = ""
	}
	if !orderAccess.CanViewInspection {
		order.InspectionPhotos = nil
		order.InspectionGalleryDirectoryID = nil
	}
	if !orderAccess.CanViewForwarder && !orderAccess.CanViewShipment {
		order.ForwarderHub = ""
		order.ForwarderName = ""
		order.ForwarderStatus = ""
		order.DomesticCarrier = ""
		order.DomesticTrackingNo = ""
		order.ForwarderSentAt = nil
		order.ForwarderReceivedAt = nil
		order.ForwarderNotes = ""
	}
	if !orderAccess.CanViewShipment {
		order.ShippingCarrier = ""
		order.ShippingTrackingNo = ""
		order.ShippingStatus = ""
		order.Shipment = nil
		order.Parcels = nil
	}
	if !orderAccess.CanViewPacking {
		order.PackingGroups = nil
	}
	if !orderAccess.CanViewSupplier {
		order.SupplierQuotes = nil
		order.SupplierQuoteCount = 0
		// Also scrub supplier-stage timeline snapshots/notes so order owners
		// (salespersons) cannot infer supplier names from workflow history.
		// Keep explicit rollback instructions when an order is returned back to
		// inquiry so the salesperson knows what needs to be modified.
		for index := range order.Events {
			ev := &order.Events[index]
			if ev.FromStage == model.TradeStageSupplierQuote || ev.ToStage == model.TradeStageSupplierQuote ||
				ev.FromStage == model.TradeStagePurchase || ev.ToStage == model.TradeStagePurchase {
				ev.Snapshot = map[string]any{}
				if !(ev.FromStage == model.TradeStageSupplierQuote && ev.ToStage == model.TradeStageInquiry) {
					ev.Note = ""
				}
			}
		}
	} else if !orderAccess.CanViewSupplierPricing {
		for index := range order.SupplierQuotes {
			quote := &order.SupplierQuotes[index]
			quote.SupplierWebsiteName = ""
			quote.SupplierLink = ""
			quote.Currency = ""
			quote.UnitPrice = 0
			quote.QuoteCurrency = ""
			quote.ExchangeRate = 0
			quote.MarkupPercent = 0
			quote.QuotedUnitPrice = 0
			quote.ProfitUnitCNY = 0
			quote.ProfitTotalCNY = 0
			quote.Notes = ""
		}
	} else if !orderAccess.CanViewProfit {
		// Strictly hide selling markup %, quoted selling price, and CNY profit
		// figures from procurement-only roles in ALL stages so buyers cannot
		// back-calculate margins.
		for index := range order.SupplierQuotes {
			quote := &order.SupplierQuotes[index]
			quote.MarkupPercent = 0
			quote.QuotedUnitPrice = 0
			quote.ProfitUnitCNY = 0
			quote.ProfitTotalCNY = 0
		}
	}
	for index := range order.Items {
		item := &order.Items[index]
		if !orderAccess.CanViewCustomerPricing {
			item.TargetPrice = 0
			item.QuotedPrice = 0
			item.FreightAmount = 0
			item.CancelFreightRefund = 0
		}
		if !orderAccess.CanViewSupplier {
			item.SupplierName = ""
			item.SupplierWebsiteName = ""
			item.SupplierLink = ""
		}
		if !orderAccess.CanViewSupplierPricing {
			item.PurchaseCurrency = ""
			item.PurchasePrice = 0
		}
		if !orderAccess.CanViewReceiving {
			item.ReceivedQuantity = 0
		}
		if !orderAccess.CanViewInspection {
			item.AcceptedQuantity = 0
		}
		if !orderAccess.CanViewPacking {
			item.PackedQuantity = 0
			item.CartonCount = 0
			item.HSCode = ""
			item.GrossWeight = 0
			item.NetWeight = 0
		}
		redactTradeWorkflowData(item, orderAccess)
		if !orderAccess.CanViewInspection && len(item.Images) > 0 {
			inquiryImages := make([]model.TradeItemImage, 0, len(item.Images))
			for _, image := range item.Images {
				if image.Source == "inquiry" {
					inquiryImages = append(inquiryImages, image)
				}
			}
			item.Images = inquiryImages
		}
	}
	if orderAccess.CanViewTimeline && !access.profile.CanViewAllOrders && order.OwnerID != userID {
		redactTradeTimelineDetails(order.Events, order.Stage, access.stageAccess[order.Stage])
	} else if !orderAccess.CanViewTimeline && len(order.Events) > 0 {
		var relevant *model.TradeOrderStageEvent
		for index := len(order.Events) - 1; index >= 0; index-- {
			if order.Events[index].ToStage == order.Stage {
				event := order.Events[index]
				event.Snapshot = map[string]any{}
				relevant = &event
				break
			}
		}
		if relevant == nil {
			order.Events = nil
		} else {
			order.Events = []model.TradeOrderStageEvent{*relevant}
		}
	}
	return nil
}

func redactTradePaymentRecords(userID int64, quotes []model.TradeCustomerQuoteRound, access *model.TradeOrderAccess) {
	for quoteIndex := range quotes {
		quote := &quotes[quoteIndex]
		if access == nil || !access.CanViewPaymentRecords {
			quote.PaymentStatus = ""
			quote.PaymentCurrency = ""
			quote.PaidAmount = 0
			quote.PaymentProofs = nil
			continue
		}
		if access.CanViewAllPaymentRecords {
			continue
		}
		quote.PaymentStatus = ""
		quote.PaymentCurrency = ""
		quote.PaidAmount = 0
		visibleProofs := make([]model.TradePaymentProof, 0, len(quote.PaymentProofs))
		for _, proof := range quote.PaymentProofs {
			if proof.UploadedBy == userID {
				visibleProofs = append(visibleProofs, proof)
			}
		}
		quote.PaymentProofs = visibleProofs
	}
}

func redactTradePIBankImages(quotes []model.TradeCustomerQuoteRound, access *model.TradeOrderAccess) {
	if access != nil && access.CanViewPI {
		return
	}
	for quoteIndex := range quotes {
		quotes[quoteIndex].PIBankDetailsImageAttachmentID = nil
		quotes[quoteIndex].PIBankDetailsImageURL = ""
		quotes[quoteIndex].PISellerProfile = nil
	}
}

func tradePaymentReviewQuotes(quotes []model.TradeCustomerQuoteRound) []model.TradeCustomerQuoteRound {
	result := make([]model.TradeCustomerQuoteRound, 0, 1)
	for _, quote := range quotes {
		if quote.Status != "accepted" {
			continue
		}
		result = append(result, model.TradeCustomerQuoteRound{
			ID: quote.ID, OrderID: quote.OrderID, RoundNo: quote.RoundNo,
			Currency: quote.Currency, Status: quote.Status,
			PaymentStatus: quote.PaymentStatus, PaymentCurrency: quote.PaymentCurrency,
			PaidAmount: quote.PaidAmount, PaymentProofs: quote.PaymentProofs,
			CreatedAt: quote.CreatedAt, UpdatedAt: quote.UpdatedAt,
		})
	}
	return result
}

func redactTradeTimelineDetails(events []model.TradeOrderStageEvent, currentStage string, canViewCurrentTask bool) {
	visibleDetailIndex := -1
	if canViewCurrentTask {
		for index := len(events) - 1; index >= 0; index-- {
			if events[index].ToStage == currentStage {
				visibleDetailIndex = index
				break
			}
		}
	}
	for index := range events {
		events[index].Snapshot = map[string]any{}
		if index == visibleDetailIndex {
			continue
		}
		events[index].ActorID = nil
		events[index].ActorName = ""
		events[index].Note = ""
	}
}

func redactTradeCustomerContact(customer *model.TradeCustomer) {
	if customer == nil {
		return
	}
	customer.ContactName = ""
	customer.Email = ""
	customer.Phone = ""
	customer.WhatsAppAccountID = nil
	customer.WhatsAppChatID = ""
	customer.WhatsAppChatName = ""
	customer.ChannelID = nil
	customer.Tags = nil
	customer.Notes = ""
}

func redactTradeWorkflowData(item *model.TradeOrderItem, access *model.TradeOrderAccess) {
	if item == nil || item.WorkflowData == nil || access == nil {
		return
	}
	remove := func(keys ...string) {
		for _, key := range keys {
			delete(item.WorkflowData, key)
		}
	}
	if !access.CanViewSupplierPricing {
		remove(
			"purchase_status",
			"cost_exchange_rate",
			"purchased_qty",
			"purchase_note",
			"purchase_date",
			"purchase_order_no",
			"shortage_alert",
			"shortage_note",
			"shortage_alert_at",
			"shortage_alert_by",
		)
	}
	// Warehouse receiving & quality need incoming domestic express tracking & ETA
	// to match arriving packages without seeing supplier names or purchase costs;
	// salespersons & quotation desk must NEVER see supplier delivery tracking even
	// when owner receiving visibility is enabled.
	if !access.CanViewIncomingTracking {
		remove("supplier_carrier", "supplier_tracking_no", "expected_arrival_date")
	}
	if !access.CanViewReceiving {
		remove("warehouse_location", "received_date", "receipt_status")
	}
	if !access.CanViewInspection {
		remove("sample_qty", "inspection_result", "inspection_issue", "inspector", "inspection_date")
	}
	if !access.CanViewPacking {
		remove("carton_no", "carton_size", "marks")
	}
	if len(item.WorkflowData) == 0 {
		item.WorkflowData = nil
	}
}
