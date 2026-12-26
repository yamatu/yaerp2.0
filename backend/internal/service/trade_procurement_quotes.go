package service

import (
	"database/sql"
	"errors"
	"fmt"
	"math"
	"mime/multipart"
	"strings"
	"time"
	"unicode/utf8"

	"yaerp/internal/model"
)

var (
	ErrTradeProcurementQuoteForbidden = errors.New("当前岗位无权访问或维护采购核价")
	ErrTradeCallableQuoteForbidden    = errors.New("当前岗位无权访问可调用报价")
)

const maxProcurementQuoteImages = 30

func canManageProcurementQuotes(access *tradeUserAccess) bool {
	if access == nil {
		return false
	}
	if access.profile.CanViewAllOrders {
		return true
	}
	// Strictly block sales and quotation seats (including multi-role combos like
	// sales+quotation+warehouse+quality+packing+forwarder+logistics).
	if access.positionCodes["sales"] || access.positionCodes["quotation"] {
		return false
	}
	return access.profile.CanViewSupplierPricing && (access.positionCodes["purchasing"] || access.positionCodes["sourcing"])
}

func canViewCallableQuotes(access *tradeUserAccess) bool {
	if access == nil {
		return false
	}
	return access.profile.CanViewAllOrders ||
		access.profile.CanViewCustomerPricing ||
		access.positionCodes["sales"] ||
		access.positionCodes["quotation"] ||
		canManageProcurementQuotes(access)
}

func (s *TradeService) ListTradeSalespersons(userID int64) (*model.TradeSalespersonListResponse, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !canViewCallableQuotes(access) {
		return nil, ErrTradeCallableQuoteForbidden
	}
	includeAll := access.profile.CanViewAllOrders || canManageProcurementQuotes(access) || access.positionCodes["quotation"]
	items, err := s.repo.ListTradeSalespersons(includeAll, userID)
	if err != nil {
		return nil, err
	}
	if items == nil {
		items = []model.TradeSalespersonOption{}
	}
	return &model.TradeSalespersonListResponse{Items: items}, nil
}

func (s *TradeService) hydrateProcurementQuoteImages(images []model.TradeProcurementQuoteImage) []model.TradeProcurementQuoteImage {
	if len(images) == 0 {
		return []model.TradeProcurementQuoteImage{}
	}
	out := make([]model.TradeProcurementQuoteImage, len(images))
	for i, img := range images {
		if s.uploadSvc != nil {
			img.URL, img.ThumbnailURL = s.uploadSvc.BuildFileAndThumbnailURLs(img.AttachmentID, img.ContentHash, 480)
		}
		out[i] = img
	}
	return out
}

func redactProcurementQuoteForAccess(q *model.TradeProcurementQuote, access *tradeUserAccess) {
	if q == nil || access == nil {
		return
	}
	if !access.profile.CanViewProfit {
		q.MarkupPercent = 0
		q.ProfitUnitCNY = 0
		q.ProfitTotalCNY = 0
	}
}

func (s *TradeService) ListProcurementQuotes(userID int64, filter model.TradeProcurementQuoteFilter) ([]model.TradeProcurementQuote, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !canManageProcurementQuotes(access) {
		return nil, ErrTradeProcurementQuoteForbidden
	}
	list, err := s.repo.ListProcurementQuotes(filter)
	if err != nil {
		return nil, err
	}
	if len(list) == 0 {
		return []model.TradeProcurementQuote{}, nil
	}
	ids := make([]int64, len(list))
	for i := range list {
		ids[i] = list[i].ID
	}
	imagesByQuote, err := s.repo.ListProcurementQuoteImagesByQuoteIDs(ids)
	if err != nil {
		return nil, err
	}
	for i := range list {
		list[i].Images = s.hydrateProcurementQuoteImages(imagesByQuote[list[i].ID])
		redactProcurementQuoteForAccess(&list[i], access)
	}
	return list, nil
}

func (s *TradeService) prepareProcurementQuoteModel(
	userID int64,
	access *tradeUserAccess,
	req *model.SaveTradeProcurementQuoteRequest,
) (*model.TradeProcurementQuote, []int64, error) {
	if req == nil {
		return nil, nil, fmt.Errorf("采购核价数据不能为空")
	}
	if req.SalespersonID <= 0 {
		return nil, nil, fmt.Errorf("请选择询价/归属业务员")
	}
	if s.userRepo != nil {
		sp, spErr := s.userRepo.GetByID(req.SalespersonID)
		if spErr != nil || sp == nil || sp.Status != 1 {
			return nil, nil, fmt.Errorf("指定的归属业务员不存在或已停用")
		}
	}
	sku, productName, err := normalizeTradeItemIdentity(req.SKU, req.ProductName)
	if err != nil {
		return nil, nil, err
	}
	qty := req.Quantity
	if qty <= 0 {
		qty = 1
	}
	unit := firstNonEmptyTrade(strings.TrimSpace(req.Unit), "件")
	if req.CostUnitPrice < 0 || math.IsNaN(req.CostUnitPrice) || math.IsInf(req.CostUnitPrice, 0) {
		return nil, nil, fmt.Errorf("供应商报价成本不能小于零")
	}
	if req.CallableUnitPrice < 0 || math.IsNaN(req.CallableUnitPrice) || math.IsInf(req.CallableUnitPrice, 0) {
		return nil, nil, fmt.Errorf("业务员可调用报价不能小于零")
	}
	if req.WeightKG < 0 || req.MOQ < 0 || req.LeadTimeDays < 0 || req.ExchangeRate < 0 {
		return nil, nil, fmt.Errorf("重量、MOQ、交期或汇率不能小于零")
	}
	websiteName := strings.TrimSpace(req.SupplierWebsiteName)
	if utf8.RuneCountInString(websiteName) > 120 {
		return nil, nil, fmt.Errorf("供应商网站名称不能超过 120 字")
	}
	cleanLink, linkErr := sanitizeSupplierLink(req.SupplierLink)
	if linkErr != nil {
		return nil, nil, linkErr
	}
	validUntil, err := parseTradeDate(req.ValidUntil)
	if err != nil {
		return nil, nil, fmt.Errorf("报价有效期格式无效，请使用 YYYY-MM-DD")
	}
	costCur := normalizeQuoteCurrency(req.CostCurrency, "CNY")
	callableCur := normalizeQuoteCurrency(req.CallableCurrency, "USD")

	var supplierID *int64
	supplierName := strings.TrimSpace(req.SupplierName)
	if req.SupplierID != nil && *req.SupplierID > 0 {
		sup, supErr := s.repo.GetSupplier(*req.SupplierID)
		if supErr != nil {
			return nil, nil, fmt.Errorf("所选供应商不存在")
		}
		id := sup.ID
		supplierID = &id
		if supplierName == "" {
			supplierName = sup.Name
		}
		if websiteName == "" {
			websiteName = sup.WebsiteName
		}
	} else if supplierName != "" {
		if existing, fErr := s.repo.FindSupplierByName(supplierName); fErr == nil && existing != nil {
			id := existing.ID
			supplierID = &id
			supplierName = existing.Name
			if websiteName == "" {
				websiteName = existing.WebsiteName
			}
		} else if req.AutoCreateSupplier && access.profile.CanManageSuppliers {
			sup := &model.TradeSupplier{
				OwnerID:         userID,
				Name:            cleanTradePartyText(supplierName),
				CompanyName:     cleanTradePartyText(supplierName),
				DefaultCurrency: costCur,
				WebsiteName:     websiteName,
				Status:          "active",
				Notes:           "录入采购核价时自动建档",
			}
			if cErr := s.repo.CreateSupplier(userID, sup); cErr == nil && sup.ID > 0 {
				id := sup.ID
				supplierID = &id
				supplierName = sup.Name
			}
		}
	}

	// Validate order/item linkage if provided
	var orderID *int64
	var orderItemID *int64
	if req.OrderID != nil && *req.OrderID > 0 {
		ord, oErr := s.repo.GetOrder(*req.OrderID, userID, true)
		if oErr != nil || ord == nil {
			return nil, nil, fmt.Errorf("关联的业务单不存在")
		}
		v := ord.ID
		orderID = &v
		if req.OrderItemID != nil && *req.OrderItemID > 0 {
			ok, bErr := s.repo.OrderItemBelongsToOrder(ord.ID, *req.OrderItemID)
			if bErr != nil || !ok {
				return nil, nil, fmt.Errorf("关联的产品不属于该业务单")
			}
			iv := *req.OrderItemID
			orderItemID = &iv
		}
	}

	// Compute pricing metadata (markup / profit / callable price) when cost > 0
	pricingCfg := s.getPricingConfig()
	exchangeRate := req.ExchangeRate
	markupPercent := req.MarkupPercent
	callablePrice := req.CallableUnitPrice
	var profitUnitCNY, profitTotalCNY float64
	if req.CostUnitPrice > 0 && (callablePrice > 0 || markupPercent != 0) {
		computed, compErr := ComputeSupplierQuotePricing(SupplierQuotePricingInput{
			CostCurrency:      costCur,
			CostUnitPrice:     req.CostUnitPrice,
			QuoteCurrency:     callableCur,
			ExchangeRate:      exchangeRate,
			MarkupPercent:     markupPercent,
			QuotedUnitPrice:   callablePrice,
			PreferQuotedPrice: callablePrice > 0,
			Quantity:          qty,
			AdjustMode:        model.TradeQuoteAdjustInitial,
			PricingConfig:     pricingCfg,
			Month:             time.Now().Format("2006-01"),
		})
		if compErr != nil {
			return nil, nil, compErr
		}
		costCur = computed.CostCurrency
		callableCur = computed.QuoteCurrency
		exchangeRate = computed.ExchangeRate
		markupPercent = computed.MarkupPercent
		callablePrice = computed.QuotedUnitPrice
		profitUnitCNY = computed.ProfitUnitCNY
		profitTotalCNY = computed.ProfitTotalCNY
	} else if exchangeRate <= 0 && callableCur != "CNY" {
		exchangeRate = ResolveMonthlyExchangeRate(pricingCfg, time.Now().Format("2006-01"), callableCur)
	}

	// Validate optional pre-uploaded image attachment IDs
	cleanImages := make([]int64, 0, len(req.ImageAttachmentIDs))
	seenImg := make(map[int64]struct{}, len(req.ImageAttachmentIDs))
	if len(req.ImageAttachmentIDs) > maxProcurementQuoteImages {
		return nil, nil, fmt.Errorf("最多上传 %d 张产品图片", maxProcurementQuoteImages)
	}
	for _, attID := range req.ImageAttachmentIDs {
		if attID <= 0 {
			continue
		}
		if _, dup := seenImg[attID]; dup {
			continue
		}
		if err := s.validateProcurementQuoteAttachment(userID, access, attID); err != nil {
			return nil, nil, err
		}
		seenImg[attID] = struct{}{}
		cleanImages = append(cleanImages, attID)
	}

	q := &model.TradeProcurementQuote{
		SalespersonID:       req.SalespersonID,
		OrderID:             orderID,
		OrderItemID:         orderItemID,
		SKU:                 sku,
		ProductName:         productName,
		Specification:       strings.TrimSpace(req.Specification),
		Quantity:            qty,
		Unit:                unit,
		SupplierID:          supplierID,
		SupplierName:        supplierName,
		SupplierWebsiteName: websiteName,
		SupplierLink:        cleanLink,
		CostCurrency:        costCur,
		CostUnitPrice:       req.CostUnitPrice,
		ExchangeRate:        exchangeRate,
		MarkupPercent:       markupPercent,
		ProfitUnitCNY:       profitUnitCNY,
		ProfitTotalCNY:      profitTotalCNY,
		CallableCurrency:    callableCur,
		CallableUnitPrice:   callablePrice,
		WeightKG:            req.WeightKG,
		MOQ:                 req.MOQ,
		LeadTimeDays:        req.LeadTimeDays,
		ValidUntil:          validUntil,
		InternalNotes:       strings.TrimSpace(req.InternalNotes),
		PublicNotes:         strings.TrimSpace(req.PublicNotes),
		CreatedBy:           userID,
	}
	return q, cleanImages, nil
}

func (s *TradeService) validateProcurementQuoteAttachment(userID int64, access *tradeUserAccess, attachmentID int64) error {
	uploader, mimeType, err := s.repo.AttachmentUploader(attachmentID)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("图片 #%d 不存在", attachmentID)
	}
	if err != nil {
		return err
	}
	if !strings.HasPrefix(strings.ToLower(mimeType), "image/") {
		return fmt.Errorf("附件 #%d 不是图片", attachmentID)
	}
	if uploader == userID || (access != nil && access.profile.CanViewAllOrders) {
		return nil
	}
	// Also permit procurement staff to keep existing images already attached to
	// a procurement quote or trade order item.
	if access != nil && canManageProcurementQuotes(access) {
		if refs, rErr := s.repo.ListProcurementQuoteAttachmentRefs(attachmentID); rErr == nil && len(refs) > 0 {
			return nil
		}
		if itemRefs, iErr := s.repo.ListItemImageOrdersByAttachment(attachmentID); iErr == nil && len(itemRefs) > 0 {
			return nil
		}
	}
	return fmt.Errorf("图片 #%d 不是本人上传", attachmentID)
}

func (s *TradeService) CreateProcurementQuote(userID int64, req *model.SaveTradeProcurementQuoteRequest) (*model.TradeProcurementQuote, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !canManageProcurementQuotes(access) {
		return nil, ErrTradeProcurementQuoteForbidden
	}
	q, cleanImages, err := s.prepareProcurementQuoteModel(userID, access, req)
	if err != nil {
		return nil, err
	}
	created, err := s.repo.CreateProcurementQuote(q, cleanImages, userID)
	if err != nil {
		return nil, err
	}
	s.syncProcurementQuoteBackToOrderItem(created, userID)
	if imgs, iErr := s.repo.ListProcurementQuoteImagesByQuoteIDs([]int64{created.ID}); iErr == nil {
		created.Images = s.hydrateProcurementQuoteImages(imgs[created.ID])
	}
	redactProcurementQuoteForAccess(created, access)
	return created, nil
}

func (s *TradeService) UpdateProcurementQuote(userID, quoteID int64, req *model.SaveTradeProcurementQuoteRequest) (*model.TradeProcurementQuote, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !canManageProcurementQuotes(access) {
		return nil, ErrTradeProcurementQuoteForbidden
	}
	existing, err := s.repo.GetProcurementQuote(quoteID)
	if err != nil {
		return nil, sql.ErrNoRows
	}
	q, cleanImages, err := s.prepareProcurementQuoteModel(userID, access, req)
	if err != nil {
		return nil, err
	}
	q.ID = existing.ID
	if q.OrderID == nil {
		q.OrderID = existing.OrderID
	}
	if q.OrderItemID == nil {
		q.OrderItemID = existing.OrderItemID
	}
	replaceImages := req.ImageAttachmentIDs != nil
	updated, err := s.repo.UpdateProcurementQuote(q, cleanImages, replaceImages, userID)
	if err != nil {
		return nil, err
	}
	s.syncProcurementQuoteBackToOrderItem(updated, userID)
	if imgs, iErr := s.repo.ListProcurementQuoteImagesByQuoteIDs([]int64{updated.ID}); iErr == nil {
		updated.Images = s.hydrateProcurementQuoteImages(imgs[updated.ID])
	}
	redactProcurementQuoteForAccess(updated, access)
	return updated, nil
}

func (s *TradeService) syncProcurementQuoteBackToOrderItem(q *model.TradeProcurementQuote, userID int64) {
	if q == nil || q.OrderID == nil || *q.OrderID <= 0 || q.OrderItemID == nil || *q.OrderItemID <= 0 {
		return
	}
	order, err := s.repo.GetOrder(*q.OrderID, userID, true)
	if err != nil || order == nil || !isTradeQuoteStage(order.Stage) {
		return
	}
	item, err := s.repo.GetOrderItem(order.ID, *q.OrderItemID)
	if err != nil || item == nil {
		return
	}
	if q.SupplierName != "" {
		item.SupplierName = q.SupplierName
	}
	if q.SupplierWebsiteName != "" {
		item.SupplierWebsiteName = q.SupplierWebsiteName
	}
	if q.SupplierLink != "" {
		item.SupplierLink = q.SupplierLink
	}
	if q.CostUnitPrice > 0 {
		item.PurchasePrice = q.CostUnitPrice
		item.PurchaseCurrency = firstNonEmptyTrade(q.CostCurrency, "CNY")
	}
	if q.WeightKG > 0 {
		item.WeightKG = q.WeightKG
	}
	if q.CallableUnitPrice > 0 {
		item.QuotedPrice = q.CallableUnitPrice
	}
	if err := s.repo.SaveOrderItem(item); err == nil {
		_ = s.repo.RecalculateOrderTotal(order.ID)
		s.notifyOrderUpdated(order.ID)
	}
}

func (s *TradeService) DeleteProcurementQuote(userID, quoteID int64) error {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return err
	}
	if !canManageProcurementQuotes(access) {
		return ErrTradeProcurementQuoteForbidden
	}
	return s.repo.SoftDeleteProcurementQuote(quoteID)
}

func (s *TradeService) UploadProcurementQuoteImage(
	userID, quoteID int64,
	caption string,
	file multipart.File,
	header *multipart.FileHeader,
) (*model.TradeProcurementQuoteImage, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !canManageProcurementQuotes(access) {
		return nil, ErrTradeProcurementQuoteForbidden
	}
	quote, err := s.repo.GetProcurementQuote(quoteID)
	if err != nil {
		return nil, sql.ErrNoRows
	}
	existingImgs, err := s.repo.ListProcurementQuoteImagesByQuoteIDs([]int64{quoteID})
	if err != nil {
		return nil, err
	}
	if len(existingImgs[quoteID]) >= maxProcurementQuoteImages {
		return nil, fmt.Errorf("每条核价记录最多上传 %d 张图片", maxProcurementQuoteImages)
	}
	attachment, err := s.uploadSvc.Upload(file, header, userID)
	if err != nil {
		return nil, err
	}
	if !strings.HasPrefix(strings.ToLower(attachment.MimeType), "image/") {
		_ = s.uploadSvc.DeleteFile(attachment.ID)
		return nil, fmt.Errorf("产品图片必须是图片文件")
	}
	if skuLabel := firstNonEmptyTrade(quote.SKU, quote.ProductName); skuLabel != "" {
		_, _, _, _ = s.renameAttachmentWithOrderSKUs(attachment.ID, []string{skuLabel}, false)
	}
	img, err := s.repo.AddProcurementQuoteImage(quoteID, attachment.ID, caption, userID)
	if err != nil {
		_ = s.uploadSvc.DeleteFile(attachment.ID)
		return nil, err
	}
	// If linked to an order item, mirror into trade_item_images as well so the
	// order card displays the same product photo immediately.
	if quote.OrderID != nil && *quote.OrderID > 0 && quote.OrderItemID != nil && *quote.OrderItemID > 0 {
		_ = s.repo.AddItemImageAndSyncInspection(*quote.OrderID, *quote.OrderItemID, attachment.ID, userID, nil, caption)
		s.notifyOrderUpdated(*quote.OrderID)
	}
	if s.uploadSvc != nil {
		img.URL, img.ThumbnailURL = s.uploadSvc.BuildFileAndThumbnailURLs(img.AttachmentID, img.ContentHash, 480)
	}
	return img, nil
}

func (s *TradeService) DeleteProcurementQuoteImage(userID, quoteID, imageID int64) (*model.TradeProcurementQuote, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !canManageProcurementQuotes(access) {
		return nil, ErrTradeProcurementQuoteForbidden
	}
	if _, err := s.repo.GetProcurementQuote(quoteID); err != nil {
		return nil, sql.ErrNoRows
	}
	deleted, err := s.repo.DeleteProcurementQuoteImage(quoteID, imageID)
	if err != nil {
		return nil, err
	}
	if !deleted {
		return nil, fmt.Errorf("核价图片不存在")
	}
	fresh, err := s.repo.GetProcurementQuote(quoteID)
	if err != nil {
		return nil, err
	}
	if imgs, iErr := s.repo.ListProcurementQuoteImagesByQuoteIDs([]int64{quoteID}); iErr == nil {
		fresh.Images = s.hydrateProcurementQuoteImages(imgs[quoteID])
	}
	redactProcurementQuoteForAccess(fresh, access)
	return fresh, nil
}

// ListCallableQuotes returns the strictly zero-cost callable quote view for
// salespersons, managers, admins, and procurement. For non-admin/non-procurement
// callers (sales / quotation), salespersonID is ALWAYS forced to userID so a
// salesperson can only invoke quotes attributed to themselves.
func (s *TradeService) ListCallableQuotes(
	userID int64,
	search string,
	salespersonID, orderID int64,
	limit int,
) ([]model.TradeCallableQuote, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !canViewCallableQuotes(access) {
		return nil, ErrTradeCallableQuoteForbidden
	}
	effectiveSalespersonID := salespersonID
	if !access.profile.CanViewAllOrders && !canManageProcurementQuotes(access) {
		effectiveSalespersonID = userID
	}
	list, err := s.repo.ListCallableQuotes(effectiveSalespersonID, search, orderID, limit)
	if err != nil {
		return nil, err
	}
	if len(list) == 0 {
		return []model.TradeCallableQuote{}, nil
	}
	ids := make([]int64, len(list))
	for i := range list {
		ids[i] = list[i].ID
	}
	imagesByQuote, err := s.repo.ListProcurementQuoteImagesByQuoteIDs(ids)
	if err != nil {
		return nil, err
	}
	for i := range list {
		list[i].Images = s.hydrateProcurementQuoteImages(imagesByQuote[list[i].ID])
	}
	return list, nil
}

// syncSupplierQuoteToProcurementPool mirrors an order-linked supplier quote
// into trade_procurement_quotes so it appears seamlessly in both 采购核价库 and
// the assigned salesperson's 可调用报价池.
func (s *TradeService) syncSupplierQuoteToProcurementPool(
	userID int64,
	order *model.TradeOrder,
	item *model.TradeOrderItem,
	quote *model.TradeSupplierQuote,
) {
	if s.repo == nil || order == nil || quote == nil || quote.ID <= 0 {
		return
	}
	salespersonID := order.OwnerID
	if quote.SalespersonID != nil && *quote.SalespersonID > 0 {
		salespersonID = *quote.SalespersonID
	}
	if salespersonID <= 0 {
		salespersonID = userID
	}
	sku := quote.SKU
	productName := quote.ProductName
	spec := ""
	qty := quote.Quantity
	unit := "件"
	var copyItemID int64
	if item != nil {
		sku = firstNonEmptyTrade(item.SKU, sku)
		productName = firstNonEmptyTrade(item.ProductName, productName)
		spec = item.Specification
		if item.Quantity > 0 {
			qty = item.Quantity
		}
		if strings.TrimSpace(item.Unit) != "" {
			unit = item.Unit
		}
		copyItemID = item.ID
	}
	if qty <= 0 {
		qty = 1
	}
	orderID := order.ID
	orderItemID := quote.OrderItemID
	sqID := quote.ID
	_, _ = s.repo.UpsertProcurementQuoteFromSupplierQuote(&model.TradeProcurementQuote{
		SalespersonID:       salespersonID,
		OrderID:             &orderID,
		OrderItemID:         &orderItemID,
		SupplierQuoteID:     &sqID,
		SKU:                 sku,
		ProductName:         productName,
		Specification:       spec,
		Quantity:            qty,
		Unit:                unit,
		SupplierID:          quote.SupplierID,
		SupplierName:        quote.SupplierName,
		SupplierWebsiteName: quote.SupplierWebsiteName,
		SupplierLink:        quote.SupplierLink,
		CostCurrency:        firstNonEmptyTrade(quote.Currency, "CNY"),
		CostUnitPrice:       quote.UnitPrice,
		ExchangeRate:        quote.ExchangeRate,
		MarkupPercent:       quote.MarkupPercent,
		ProfitUnitCNY:       quote.ProfitUnitCNY,
		ProfitTotalCNY:      quote.ProfitTotalCNY,
		CallableCurrency:    firstNonEmptyTrade(quote.QuoteCurrency, "USD"),
		CallableUnitPrice:   quote.QuotedUnitPrice,
		WeightKG:            quote.WeightKG,
		MOQ:                 quote.MOQ,
		LeadTimeDays:        quote.LeadTimeDays,
		ValidUntil:          quote.ValidUntil,
		InternalNotes:       quote.Notes,
		PublicNotes:         "",
		CreatedBy:           userID,
	}, copyItemID)
}

// prepareOrderItemsWithCallableQuotes validates & expands order item inputs
// (including optional source_callable_quote_id references), enforcing strict
// salesperson ownership, auto-filling callable price / weight / SKU when
// omitted, carrying server-side cost metadata into DB (strictly redacted from
// sales responses), and returning authorized procurement quote attachment IDs.
func (s *TradeService) prepareOrderItemsWithCallableQuotes(
	userID int64,
	access *tradeUserAccess,
	inputs []model.CreateTradeOrderItemRequest,
) ([]model.TradeOrderItem, map[int][]int64, error) {
	resolvedInputs := make([]model.CreateTradeOrderItemRequest, len(inputs))
	copy(resolvedInputs, inputs)
	quoteIDs := make([]int64, 0)
	quoteByIndex := make(map[int]*model.TradeProcurementQuote)

	for idx := range resolvedInputs {
		in := &resolvedInputs[idx]
		if in.SourceCallableQuoteID == nil || *in.SourceCallableQuoteID <= 0 {
			continue
		}
		pq, err := s.repo.GetProcurementQuote(*in.SourceCallableQuoteID)
		if err != nil {
			return nil, nil, fmt.Errorf("第 %d 个产品引用的可调用报价不存在", idx+1)
		}
		if !access.profile.CanViewAllOrders && !canManageProcurementQuotes(access) && pq.SalespersonID != userID {
			return nil, nil, fmt.Errorf("%w：第 %d 个产品只能调用归属在本人名下的核价记录", ErrTradeCallableQuoteForbidden, idx+1)
		}
		quoteByIndex[idx] = pq
		quoteIDs = append(quoteIDs, pq.ID)

		if strings.TrimSpace(in.SKU) == "" && strings.TrimSpace(pq.SKU) != "" {
			in.SKU = pq.SKU
		}
		if strings.TrimSpace(in.ProductName) == "" && strings.TrimSpace(pq.ProductName) != "" {
			in.ProductName = pq.ProductName
		}
		if strings.TrimSpace(in.Specification) == "" && strings.TrimSpace(pq.Specification) != "" {
			in.Specification = pq.Specification
		}
		if strings.TrimSpace(in.Unit) == "" && strings.TrimSpace(pq.Unit) != "" {
			in.Unit = pq.Unit
		}
		if (in.WeightKG == nil || *in.WeightKG <= 0) && pq.WeightKG > 0 {
			w := pq.WeightKG
			in.WeightKG = &w
		}
		if in.SalesPrice <= 0 && pq.CallableUnitPrice > 0 {
			in.SalesPrice = pq.CallableUnitPrice
		}
		if in.TargetPrice <= 0 && pq.CallableUnitPrice > 0 {
			in.TargetPrice = pq.CallableUnitPrice
		}
	}

	items, err := buildTradeOrderItems(resolvedInputs)
	if err != nil {
		return nil, nil, err
	}
	for idx := range items {
		if resolvedInputs[idx].WeightKG != nil && *resolvedInputs[idx].WeightKG > 0 {
			items[idx].WeightKG = nonNegativeTradeValue(*resolvedInputs[idx].WeightKG)
		}
		if resolvedInputs[idx].SalesPrice > 0 && items[idx].QuotedPrice <= 0 {
			items[idx].QuotedPrice = nonNegativeTradeValue(resolvedInputs[idx].SalesPrice)
		}
		pq := quoteByIndex[idx]
		if pq == nil {
			continue
		}
		if items[idx].WeightKG <= 0 && pq.WeightKG > 0 {
			items[idx].WeightKG = pq.WeightKG
		}
		if items[idx].QuotedPrice <= 0 && pq.CallableUnitPrice > 0 {
			items[idx].QuotedPrice = pq.CallableUnitPrice
		}
		// Carry internal procurement cost/supplier/website/link server-side into DB
		// so downstream purchasing/profit accounting has it, while redactTradeOrder
		// strictly strips all of these fields from sales responses.
		if items[idx].PurchasePrice <= 0 && pq.CostUnitPrice > 0 {
			items[idx].PurchasePrice = pq.CostUnitPrice
			items[idx].PurchaseCurrency = firstNonEmptyTrade(pq.CostCurrency, "CNY")
		}
		if strings.TrimSpace(items[idx].SupplierName) == "" && pq.SupplierName != "" {
			items[idx].SupplierName = pq.SupplierName
		}
		if strings.TrimSpace(items[idx].SupplierWebsiteName) == "" && pq.SupplierWebsiteName != "" {
			items[idx].SupplierWebsiteName = pq.SupplierWebsiteName
		}
		if strings.TrimSpace(items[idx].SupplierLink) == "" && pq.SupplierLink != "" {
			items[idx].SupplierLink = pq.SupplierLink
		}
	}

	extraImages := make(map[int][]int64)
	if len(quoteIDs) > 0 {
		imgsByQuote, imgErr := s.repo.ListProcurementQuoteImagesByQuoteIDs(quoteIDs)
		if imgErr != nil {
			return nil, nil, imgErr
		}
		for idx, pq := range quoteByIndex {
			for _, img := range imgsByQuote[pq.ID] {
				if img.AttachmentID > 0 {
					extraImages[idx] = append(extraImages[idx], img.AttachmentID)
				}
			}
		}
	}
	return items, extraImages, nil
}
