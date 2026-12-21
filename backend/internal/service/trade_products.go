package service

import (
	"database/sql"
	"errors"
	"fmt"
	"math"
	"mime/multipart"
	"strings"

	"yaerp/internal/model"
)

const maxTradeItemImages = 12

// validateRequestedItemImages only accepts images the caller uploaded
// themselves, so an attachment ID cannot be used to pull in someone else's file.
func (s *TradeService) validateRequestedItemImages(userID int64, inputs []model.CreateTradeOrderItemRequest) error {
	for index, input := range inputs {
		if len(input.ImageAttachmentIDs) > maxTradeItemImages {
			return fmt.Errorf("第 %d 个产品最多上传 %d 张图片", index+1, maxTradeItemImages)
		}
		for _, attachmentID := range input.ImageAttachmentIDs {
			if err := s.validateOwnImageAttachment(userID, attachmentID); err != nil {
				return fmt.Errorf("第 %d 个产品：%w", index+1, err)
			}
		}
	}
	return nil
}

func (s *TradeService) validateOwnImageAttachment(userID, attachmentID int64) error {
	uploader, mimeType, err := s.repo.AttachmentUploader(attachmentID)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && uploader != userID) {
		return fmt.Errorf("图片 #%d 不存在或不是本人上传", attachmentID)
	}
	if err != nil {
		return err
	}
	if !strings.HasPrefix(strings.ToLower(mimeType), "image/") {
		return fmt.Errorf("附件 #%d 不是图片", attachmentID)
	}
	return nil
}

// attachRequestedItemImages relies on items keeping the request order, which
// buildTradeOrderItems and the repo inserts guarantee.
func (s *TradeService) attachRequestedItemImages(userID, orderID int64, items []model.TradeOrderItem, inputs []model.CreateTradeOrderItemRequest) error {
	order, _ := s.repo.GetOrder(orderID, userID, true)
	var dirID *int64
	for index, input := range inputs {
		if index >= len(items) || items[index].ID <= 0 {
			break
		}
		itemSKU := firstNonEmptyTrade(items[index].SKU, items[index].ProductName)
		for _, attachmentID := range input.ImageAttachmentIDs {
			if err := s.repo.AddItemImage(orderID, items[index].ID, attachmentID, userID); err != nil {
				return err
			}
			if itemSKU != "" {
				_, _, _, _ = s.renameAttachmentWithOrderSKUs(attachmentID, []string{itemSKU}, false)
			}
			if order != nil && s.uploadSvc != nil {
				if dirID == nil {
					dirID, _ = s.ensureOrderGalleryDirectory(order, userID)
				}
				if dirID != nil {
					_, _, _ = s.uploadSvc.SaveOrderImageToGallery(attachmentID, dirID, userID)
				}
			}
		}
	}
	return nil
}

func (s *TradeService) itemImagesWithURLs(itemIDs []int64, preferInspection bool) (map[int64][]model.TradeItemImage, error) {
	images, err := s.repo.ListItemImages(itemIDs, preferInspection)
	if err != nil {
		return nil, err
	}
	result := make(map[int64][]model.TradeItemImage, len(itemIDs))
	for _, image := range images {
		if s.uploadSvc != nil {
			image.URL, image.ThumbnailURL = s.uploadSvc.BuildFileAndThumbnailURLs(image.AttachmentID, image.ContentHash, 480)
		}
		result[image.OrderItemID] = append(result[image.OrderItemID], image)
	}
	return result, nil
}

func (s *TradeService) loadOrderItemImages(items []model.TradeOrderItem) error {
	ids := make([]int64, 0, len(items))
	for _, item := range items {
		ids = append(ids, item.ID)
	}
	byItem, err := s.itemImagesWithURLs(ids, false)
	if err != nil {
		return err
	}
	for index := range items {
		items[index].Images = byItem[items[index].ID]
	}
	return nil
}

func (s *TradeService) itemImageOrderAccess(userID, orderID, itemID int64) error {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return fmt.Errorf("业务单不存在或无权访问")
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return err
	}
	if !s.canViewTradeOrder(userID, order, access) {
		return fmt.Errorf("业务单不存在或无权访问")
	}
	orderAccess, err := s.orderAccessForUser(userID, order, access)
	if err != nil {
		return err
	}
	if !orderAccess.CanManageItemImages {
		return fmt.Errorf("只有订单负责人、当前环节负责人或业务负责人可以维护产品图片")
	}
	belongs, err := s.repo.OrderItemBelongsToOrder(orderID, itemID)
	if err != nil {
		return err
	}
	if !belongs {
		return fmt.Errorf("产品不属于当前业务单")
	}
	return nil
}

func (s *TradeService) UploadItemImage(userID, orderID, itemID int64, file multipart.File, header *multipart.FileHeader) (*model.TradeOrder, error) {
	if err := s.itemImageOrderAccess(userID, orderID, itemID); err != nil {
		return nil, err
	}
	existing, err := s.repo.ListItemImages([]int64{itemID}, false)
	if err != nil {
		return nil, err
	}
	inquiryImages := 0
	for _, image := range existing {
		if image.Source == "inquiry" {
			inquiryImages++
		}
	}
	if inquiryImages >= maxTradeItemImages {
		return nil, fmt.Errorf("每个产品最多保存 %d 张产品图片", maxTradeItemImages)
	}
	attachment, err := s.uploadSvc.Upload(file, header, userID)
	if err != nil {
		return nil, err
	}
	if !strings.HasPrefix(strings.ToLower(attachment.MimeType), "image/") {
		_ = s.uploadSvc.DeleteFile(attachment.ID)
		return nil, fmt.Errorf("产品图片必须是图片文件")
	}
	// Auto-name uploaded product image with its item SKU + random suffix and
	// register it in the order's gallery directory so Gallery search finds it.
	if itemRows, itemErr := s.repo.ListOrderItemsByIDs([]int64{itemID}); itemErr == nil && len(itemRows) > 0 {
		if sku := firstNonEmptyTrade(itemRows[0].SKU, itemRows[0].ProductName); sku != "" {
			_, _, _, _ = s.renameAttachmentWithOrderSKUs(attachment.ID, []string{sku}, false)
		}
	}
	if err := s.repo.AddItemImage(orderID, itemID, attachment.ID, userID); err != nil {
		_ = s.uploadSvc.DeleteFile(attachment.ID)
		return nil, err
	}
	if order, oErr := s.repo.GetOrder(orderID, userID, true); oErr == nil && order != nil {
		if dirID, dirErr := s.ensureOrderGalleryDirectory(order, userID); dirErr == nil && dirID != nil {
			_, _, _ = s.uploadSvc.SaveOrderImageToGallery(attachment.ID, dirID, userID)
		}
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

func (s *TradeService) DeleteItemImage(userID, orderID, itemID, imageID int64) (*model.TradeOrder, error) {
	if err := s.itemImageOrderAccess(userID, orderID, itemID); err != nil {
		return nil, err
	}
	deleted, err := s.repo.DeleteItemImage(orderID, itemID, imageID)
	if err != nil {
		return nil, err
	}
	if !deleted {
		return nil, fmt.Errorf("产品图片不存在")
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

// QuoteHistory lists historical product records with strict pricing isolation:
// - Admins and managers see customer selling price, supplier cost, and profit.
// - Sales / quotation staff see customer selling prices only (no cost/profit).
// - Procurement staff ("purchasing" / "sourcing" without customer-pricing roles)
//   see supplier and historical purchase costs only (selling price, customer, and
//   profit are strictly redacted so buyers cannot back-calculate margins).
// - Warehouse / QC / packing / logistics staff see SKU specs and images only.
func (s *TradeService) QuoteHistory(userID int64, filter model.TradeQuoteHistoryFilter) (*model.TradeQuoteHistory, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	profile := access.profile
	if !profile.IsAdmin && !profile.IsManager && !profile.CanViewOrderProgress && !profile.CanViewCustomers && !profile.CanViewSuppliers {
		return nil, fmt.Errorf("当前账号没有外贸业务权限")
	}
	canViewProfit := profile.CanViewAllOrders
	canViewSellPrice := profile.CanViewAllOrders || profile.CanViewCustomerPricing
	// Iron rule: never expose both selling price and purchase cost unless full
	// admin/manager access.
	canViewCost := canViewProfit || (!canViewSellPrice && profile.CanViewSupplierPricing)
	if filter.CustomerID > 0 {
		if !profile.CanViewCustomers {
			return &model.TradeQuoteHistory{
				CanViewCost:      canViewCost,
				CanViewSellPrice: canViewSellPrice,
				CanViewProfit:    canViewProfit,
				Records:          []model.TradeQuoteHistoryRecord{},
			}, nil
		}
		if !profile.CanViewAllOrders {
			if _, custErr := s.repo.GetCustomer(filter.CustomerID, userID, false); custErr != nil {
				return &model.TradeQuoteHistory{
					CanViewCost:      canViewCost,
					CanViewSellPrice: canViewSellPrice,
					CanViewProfit:    canViewProfit,
					Records:          []model.TradeQuoteHistoryRecord{},
				}, nil
			}
		}
	}
	records, err := s.repo.ListQuoteHistory(filter)
	if err != nil {
		return nil, err
	}

	itemIDs := make([]int64, 0, len(records))
	seen := make(map[int64]bool, len(records))
	for _, record := range records {
		if record.OrderItemID > 0 && !seen[record.OrderItemID] {
			seen[record.OrderItemID] = true
			itemIDs = append(itemIDs, record.OrderItemID)
		}
	}
	items, err := s.repo.ListOrderItemsByIDs(itemIDs)
	if err != nil {
		return nil, err
	}
	itemByID := make(map[int64]*model.TradeOrderItem, len(items))
	for index := range items {
		itemByID[items[index].ID] = &items[index]
	}

	search := strings.ToLower(strings.TrimSpace(filter.Search))
	filtered := make([]model.TradeQuoteHistoryRecord, 0, len(records))
	for _, record := range records {
		item := itemByID[record.OrderItemID]
		if item != nil {
			record.SKU = firstNonEmptyTrade(item.SKU, record.SKU, item.ProductName, record.ProductName)
			record.ProductName = firstNonEmptyTrade(item.ProductName, record.ProductName)
			record.Specification = item.Specification
		} else {
			record.SKU = firstNonEmptyTrade(record.SKU, record.ProductName)
		}
		if canViewProfit {
			applyTradeHistoryCost(&record, item)
		} else if canViewCost {
			applyTradeHistoryBuyerCostOnly(&record, item)
		} else {
			// Competing salespersons must NEVER see colleagues' quote records,
			// selling prices, order titles, or customer deals.
			if canViewSellPrice && record.OwnerID != userID {
				continue
			}
			redactTradeHistoryCostAndProfit(&record, userID, canViewSellPrice)
		}
		if search != "" && !tradeHistoryMatches(search, record) {
			continue
		}
		filtered = append(filtered, record)
	}

	// Respect OwnerVisibility.Inspection and position visibility when attaching
	// inspection photos to QuoteHistory records.
	canSeeAllInspection := profile.CanViewAllOrders ||
		access.positionCodes["quality"] ||
		access.positionCodes["warehouse"] ||
		access.positionCodes["packing"]
	ownerCanSeeInspection := s.OwnerVisibility().Inspection
	inspectionAllowedIDs := make([]int64, 0, len(filtered))
	inquiryOnlyIDs := make([]int64, 0, len(filtered))
	seen = make(map[int64]bool, len(filtered))
	for _, record := range filtered {
		if record.OrderItemID <= 0 || seen[record.OrderItemID] {
			continue
		}
		seen[record.OrderItemID] = true
		if canSeeAllInspection || (ownerCanSeeInspection && record.OwnerID == userID) {
			inspectionAllowedIDs = append(inspectionAllowedIDs, record.OrderItemID)
		} else {
			inquiryOnlyIDs = append(inquiryOnlyIDs, record.OrderItemID)
		}
	}
	imagesByItem := make(map[int64][]model.TradeItemImage, len(seen))
	if len(inspectionAllowedIDs) > 0 {
		m, err := s.itemImagesWithURLs(inspectionAllowedIDs, true)
		if err != nil {
			return nil, err
		}
		for k, v := range m {
			imagesByItem[k] = v
		}
	}
	if len(inquiryOnlyIDs) > 0 {
		m, err := s.itemImagesWithURLs(inquiryOnlyIDs, false)
		if err != nil {
			return nil, err
		}
		for k, v := range m {
			imagesByItem[k] = v
		}
	}
	for index := range filtered {
		filtered[index].Images = imagesByItem[filtered[index].OrderItemID]
		if filtered[index].Images == nil {
			filtered[index].Images = []model.TradeItemImage{}
		}
	}
	return &model.TradeQuoteHistory{
		CanViewCost:      canViewCost,
		CanViewSellPrice: canViewSellPrice,
		CanViewProfit:    canViewProfit,
		Records:          filtered,
	}, nil
}

func tradeHistoryMatches(search string, record model.TradeQuoteHistoryRecord) bool {
	for _, value := range []string{record.SKU, record.ProductName, record.Specification, record.OrderNo, record.OrderTitle, record.SupplierName} {
		if value != "" && strings.Contains(strings.ToLower(value), search) {
			return true
		}
	}
	return false
}

// applyTradeHistoryBuyerCostOnly exposes supplier name & historical purchase
// cost to procurement roles while stripping every customer selling price,
// exchange rate, customer name, and margin field.
func applyTradeHistoryBuyerCostOnly(record *model.TradeQuoteHistoryRecord, item *model.TradeOrderItem) {
	if record == nil {
		return
	}
	record.CustomerID = 0
	record.CustomerName = ""
	record.OrderTitle = ""
	record.OwnerName = ""
	record.Currency = ""
	record.UnitPrice = 0
	record.Amount = 0
	record.FreightAmount = 0
	record.ExchangeRateCNY = 0
	record.ProfitMarginPercent = 0
	record.UnitPriceCNY = 0
	record.UnitCostCNY = 0
	record.UnitProfitCNY = 0
	record.ProfitMargin = 0
	record.CostComplete = false
	if item != nil {
		record.SupplierName = item.SupplierName
		if item.PurchasePrice > 0 {
			record.PurchaseCurrency = firstNonEmptyTrade(item.PurchaseCurrency, "CNY")
			record.PurchasePrice = item.PurchasePrice
		}
	}
}

func redactTradeHistoryCostAndProfit(record *model.TradeQuoteHistoryRecord, userID int64, canViewSellPrice bool) {
	if record == nil {
		return
	}
	record.SupplierName = ""
	record.PurchaseCurrency = ""
	record.PurchasePrice = 0
	record.ExchangeRateCNY = 0
	record.ProfitMarginPercent = 0
	record.UnitCostCNY = 0
	record.UnitPriceCNY = 0
	record.UnitProfitCNY = 0
	record.ProfitMargin = 0
	record.CostComplete = false
	if !canViewSellPrice {
		record.Currency = ""
		record.UnitPrice = 0
		record.Amount = 0
		record.FreightAmount = 0
		record.CustomerID = 0
		record.CustomerName = ""
		record.OrderTitle = ""
		record.OwnerName = ""
	} else if record.OwnerID != userID {
		record.CustomerID = 0
		record.CustomerName = ""
		record.OrderTitle = ""
		record.OwnerName = ""
		record.Currency = ""
		record.UnitPrice = 0
		record.Amount = 0
		record.FreightAmount = 0
	}
}

func applyTradeHistoryCost(record *model.TradeQuoteHistoryRecord, item *model.TradeOrderItem) {
	if record == nil || item == nil {
		return
	}
	record.SupplierName = item.SupplierName
	record.PurchaseCurrency = item.PurchaseCurrency
	record.PurchasePrice = item.PurchasePrice
	quoteRate := record.ExchangeRateCNY
	if strings.EqualFold(record.Currency, "CNY") {
		quoteRate = 1
	}
	costRate := tradeProfitExchangeRate(record.Currency, quoteRate, item)
	if item.PurchasePrice <= 0 || costRate <= 0 || quoteRate <= 0 {
		return
	}
	round := func(value float64) float64 { return math.Round(value*10000) / 10000 }
	record.UnitPriceCNY = round(record.UnitPrice * quoteRate)
	record.UnitCostCNY = round(item.PurchasePrice * costRate * quoteRate)
	record.UnitProfitCNY = round(record.UnitPriceCNY - record.UnitCostCNY)
	if record.UnitPriceCNY > 0 {
		record.ProfitMargin = round(record.UnitProfitCNY / record.UnitPriceCNY * 100)
	}
	record.CostComplete = true
}
