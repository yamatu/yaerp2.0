package service

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"yaerp/internal/model"
)

const (
	tradeItemUnavailableKey       = "supplier_unavailable"
	tradeItemUnavailableReasonKey = "supplier_unavailable_reason"
	tradeItemUnavailableAtKey     = "supplier_unavailable_at"
)

// tradeItemUnavailable reports an item no supplier can provide. Such items
// stay on the order for the record but are skipped by pricing, profit and the
// later workflow stages.
func tradeItemUnavailable(item *model.TradeOrderItem) bool {
	if item == nil || item.WorkflowData == nil {
		return false
	}
	value, _ := item.WorkflowData[tradeItemUnavailableKey].(bool)
	return value
}

const tradeItemDeclinedKey = "customer_declined"

// tradeItemDeclined reports an item that was quoted but which the customer
// chose not to buy when accepting the quote.
func tradeItemDeclined(item *model.TradeOrderItem) bool {
	if item == nil || item.WorkflowData == nil {
		return false
	}
	value, _ := item.WorkflowData[tradeItemDeclinedKey].(bool)
	return value
}

func tradeItemFullyCancelled(item *model.TradeOrderItem) bool {
	if item == nil {
		return false
	}
	return item.Quantity > 0 && item.CancelledQuantity >= item.Quantity &&
		(item.CancelSettlement == model.TradeShortageSettlementRefunded || item.CancelSettlement == model.TradeShortageSettlementCredit)
}

// tradeItemExcluded items take no further part in purchasing, receiving,
// inspection, packing, shipment and profit.
func tradeItemExcluded(item *model.TradeOrderItem) bool {
	return tradeItemUnavailable(item) || tradeItemDeclined(item) || tradeItemFullyCancelled(item)
}

func tradeActiveItems(items []model.TradeOrderItem) []model.TradeOrderItem {
	active := make([]model.TradeOrderItem, 0, len(items))
	for index := range items {
		if !tradeItemExcluded(&items[index]) {
			active = append(active, items[index])
		}
	}
	return active
}

func tradeAvailableItems(items []model.TradeOrderItem) []model.TradeOrderItem {
	available := make([]model.TradeOrderItem, 0, len(items))
	for index := range items {
		if !tradeItemUnavailable(&items[index]) {
			available = append(available, items[index])
		}
	}
	return available
}

func setTradeItemAvailability(item *model.TradeOrderItem, unavailable bool, reason string) {
	if !unavailable {
		if item.WorkflowData != nil {
			delete(item.WorkflowData, tradeItemUnavailableKey)
			delete(item.WorkflowData, tradeItemUnavailableReasonKey)
			delete(item.WorkflowData, tradeItemUnavailableAtKey)
		}
		return
	}
	setTradeWorkflowValue(item, tradeItemUnavailableKey, true)
	setTradeWorkflowValue(item, tradeItemUnavailableReasonKey, strings.TrimSpace(reason))
	setTradeWorkflowValue(item, tradeItemUnavailableAtKey, time.Now().UTC().Format(time.RFC3339))
}

// SaveSupplierQuotes stores the quote entry dialog in one call: quotes whose
// supplier is given by ID or by name (unknown names create the supplier), and
// items marked as impossible to quote. Everything is validated before any
// write, so a bad row leaves the order untouched.
func (s *TradeService) SaveSupplierQuotes(userID, orderID int64, request *model.SaveTradeSupplierQuotesRequest) (*model.SaveTradeSupplierQuotesResult, error) {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	if err := s.authorizeSupplierQuoteWrite(userID, order, true); err != nil {
		return nil, err
	}
	if request == nil || (len(request.Quotes) == 0 && len(request.Availability) == 0) {
		return nil, fmt.Errorf("请至少填写一条供应商报价或标记一项无法报价")
	}

	items, err := s.repo.ListOrderItems(orderID)
	if err != nil {
		return nil, err
	}
	itemByID := make(map[int64]*model.TradeOrderItem, len(items))
	for index := range items {
		itemByID[items[index].ID] = &items[index]
	}

	unavailable := make(map[int64]bool, len(items))
	for index := range items {
		unavailable[items[index].ID] = tradeItemUnavailable(&items[index])
	}
	changed := make([]*model.TradeOrderItem, 0, len(request.Availability))
	for _, input := range request.Availability {
		item := itemByID[input.OrderItemID]
		if item == nil {
			return nil, fmt.Errorf("标记无法报价的产品不属于该业务单")
		}
		if len([]rune(strings.TrimSpace(input.Reason))) > 200 {
			return nil, fmt.Errorf("产品 %s 的无法报价原因不能超过 200 字", firstNonEmptyTrade(item.SKU, item.ProductName))
		}
		if unavailable[item.ID] == input.Unavailable &&
			(!input.Unavailable || tradeWorkflowString(item, tradeItemUnavailableReasonKey) == strings.TrimSpace(input.Reason)) {
			continue
		}
		unavailable[item.ID] = input.Unavailable
		setTradeItemAvailability(item, input.Unavailable, input.Reason)
		changed = append(changed, item)
	}

	type pendingQuote struct {
		request     model.UpsertTradeSupplierQuoteRequest
		validUntil  *time.Time
		newName     string
		autoSelect  bool
		syncToSheet bool
		item        *model.TradeOrderItem
	}
	pricingCfg := s.getPricingConfig()
	currentMonth := time.Now().Format("2006-01")
	defaultSyncToSheet := true
	if request.SyncToSheet != nil {
		defaultSyncToSheet = *request.SyncToSheet
	}
	pending := make([]pendingQuote, 0, len(request.Quotes))
	known := make(map[string]*model.TradeSupplier)
	toCreate := make(map[string]string)
	createOrder := make([]string, 0)
	for index, entry := range request.Quotes {
		row := index + 1
		item := itemByID[entry.OrderItemID]
		if item == nil {
			return nil, fmt.Errorf("第 %d 条报价的产品不属于该业务单", row)
		}
		if unavailable[item.ID] {
			return nil, fmt.Errorf("第 %d 条报价的产品 %s 已标记为无法报价", row, firstNonEmptyTrade(item.SKU, item.ProductName))
		}
		if entry.UnitPrice <= 0 {
			return nil, fmt.Errorf("第 %d 条报价的单价必须大于零", row)
		}
		if entry.MOQ < 0 || entry.LeadTimeDays < 0 || entry.WeightKG < 0 {
			return nil, fmt.Errorf("第 %d 条报价的 MOQ、交期或重量不能小于零", row)
		}
		websiteName := strings.TrimSpace(entry.SupplierWebsiteName)
		if len([]rune(websiteName)) > 120 {
			return nil, fmt.Errorf("第 %d 条报价的供应商网站名称不能超过 120 字", row)
		}
		cleanLink, linkErr := sanitizeSupplierLink(entry.SupplierLink)
		if linkErr != nil {
			return nil, fmt.Errorf("第 %d 条报价：%w", row, linkErr)
		}
		if entry.SalespersonID != nil && *entry.SalespersonID > 0 && s.userRepo != nil {
			if sp, spErr := s.userRepo.GetByID(*entry.SalespersonID); spErr != nil || sp == nil || sp.Status != 1 {
				return nil, fmt.Errorf("第 %d 条报价指定的询价业务员不存在或已停用", row)
			}
		}
		validUntil, err := parseTradeDate(entry.ValidUntil)
		if err != nil {
			return nil, fmt.Errorf("第 %d 条报价有效期格式无效", row)
		}
		var parentQuote *model.TradeSupplierQuote
		if entry.ParentQuoteID != nil && *entry.ParentQuoteID > 0 {
			pqQuote, pqErr := s.repo.GetSupplierQuote(orderID, *entry.ParentQuoteID)
			if pqErr != nil {
				return nil, fmt.Errorf("第 %d 条报价引用的上一轮报价不存在", row)
			}
			parentQuote = pqQuote
		}

		quote := pendingQuote{
			request: model.UpsertTradeSupplierQuoteRequest{
				OrderItemID:         entry.OrderItemID,
				SupplierID:          entry.SupplierID,
				SupplierWebsiteName: websiteName,
				SupplierLink:        cleanLink,
				SalespersonID:       entry.SalespersonID,
				Currency:            strings.ToUpper(strings.TrimSpace(entry.Currency)),
				UnitPrice:       entry.UnitPrice,
				QuoteCurrency:   strings.ToUpper(strings.TrimSpace(entry.QuoteCurrency)),
				ExchangeRate:    entry.ExchangeRate,
				MarkupPercent:   entry.MarkupPercent,
				QuotedUnitPrice: entry.QuotedUnitPrice,
				WeightKG:        entry.WeightKG,
				ParentQuoteID:   entry.ParentQuoteID,
				AdjustMode:      normalizeTradeQuoteAdjustMode(entry.AdjustMode),
				MOQ:             entry.MOQ,
				LeadTimeDays:    entry.LeadTimeDays,
				Notes:           strings.TrimSpace(entry.Notes),
			},
			validUntil:  validUntil,
			autoSelect:  entry.AutoSelect != nil && *entry.AutoSelect,
			syncToSheet: defaultSyncToSheet,
			item:        item,
		}
		if entry.SyncToSheet != nil {
			quote.syncToSheet = *entry.SyncToSheet
		}
		var supplier *model.TradeSupplier
		if entry.SupplierID > 0 {
			supplier, err = s.repo.GetSupplier(entry.SupplierID)
			if err != nil {
				return nil, fmt.Errorf("第 %d 条报价的供应商不存在", row)
			}
		} else {
			name := strings.TrimSpace(entry.SupplierName)
			if name == "" {
				return nil, fmt.Errorf("第 %d 条报价请填写供应商", row)
			}
			if len([]rune(name)) > 128 {
				return nil, fmt.Errorf("第 %d 条报价的供应商名称过长", row)
			}
			key := strings.ToLower(name)
			if cached, ok := known[key]; ok {
				supplier = cached
			} else if _, waiting := toCreate[key]; !waiting {
				found, err := s.repo.FindSupplierByName(name)
				switch {
				case err == nil:
					known[key] = found
					supplier = found
				case errors.Is(err, sql.ErrNoRows):
					toCreate[key] = name
					createOrder = append(createOrder, key)
				default:
					return nil, err
				}
			}
			if supplier == nil {
				quote.newName = key
			}
		}
		if supplier != nil {
			quote.request.SupplierID = supplier.ID
			if quote.request.SupplierWebsiteName == "" {
				quote.request.SupplierWebsiteName = supplier.WebsiteName
			}
			if quote.request.Currency == "" {
				quote.request.Currency = defaultTradeSupplierQuoteCurrency(supplier)
			}
		}
		if quote.request.Currency == "" {
			quote.request.Currency = "CNY"
		}
		computed, compErr := ComputeSupplierQuotePricing(SupplierQuotePricingInput{
			CostCurrency:    quote.request.Currency,
			CostUnitPrice:   quote.request.UnitPrice,
			QuoteCurrency:   quote.request.QuoteCurrency,
			ExchangeRate:    quote.request.ExchangeRate,
			MarkupPercent:   quote.request.MarkupPercent,
			QuotedUnitPrice: quote.request.QuotedUnitPrice,
			Quantity:        item.Quantity,
			AdjustMode:      quote.request.AdjustMode,
			ParentQuote:     parentQuote,
			PricingConfig:   pricingCfg,
			Month:           currentMonth,
		})
		if compErr != nil {
			return nil, fmt.Errorf("第 %d 条报价：%w", row, compErr)
		}
		quote.request.Currency = computed.CostCurrency
		quote.request.QuoteCurrency = computed.QuoteCurrency
		quote.request.ExchangeRate = computed.ExchangeRate
		quote.request.MarkupPercent = computed.MarkupPercent
		quote.request.QuotedUnitPrice = computed.QuotedUnitPrice
		quote.request.ProfitUnitCNY = computed.ProfitUnitCNY
		quote.request.ProfitTotalCNY = computed.ProfitTotalCNY
		quote.request.AdjustMode = computed.AdjustMode

		pending = append(pending, quote)
	}

	created := make([]model.TradeSupplier, 0, len(createOrder))
	if len(createOrder) > 0 {
		access, err := s.loadTradeUserAccess(userID)
		if err != nil {
			return nil, err
		}
		if !access.profile.CanManageSuppliers {
			return nil, fmt.Errorf("供应商「%s」不存在，当前岗位没有新增供应商的权限", toCreate[createOrder[0]])
		}
		currencies := make(map[string]string, len(createOrder))
		websites := make(map[string]string, len(createOrder))
		for _, quote := range pending {
			if quote.newName != "" && currencies[quote.newName] == "" {
				currencies[quote.newName] = quote.request.Currency
			}
			if quote.newName != "" && websites[quote.newName] == "" && quote.request.SupplierWebsiteName != "" {
				websites[quote.newName] = quote.request.SupplierWebsiteName
			}
		}
		for _, key := range createOrder {
			supplier := &model.TradeSupplier{
				OwnerID: userID, Name: toCreate[key], CompanyName: toCreate[key],
				DefaultCurrency: firstNonEmptyTrade(currencies[key], "CNY"), WebsiteName: websites[key], Status: "active",
				Notes: fmt.Sprintf("录入 %s 供应商报价时自动新增", order.OrderNo),
			}
			if err := s.repo.CreateSupplier(userID, supplier); err != nil {
				return nil, fmt.Errorf("新增供应商「%s」失败: %w", toCreate[key], err)
			}
			known[key] = supplier
			created = append(created, *supplier)
		}
	}

	syncedSheetRows := 0
	syncWarning := ""
	if len(pending) > 0 {
		requests := make([]model.UpsertTradeSupplierQuoteRequest, len(pending))
		validUntils := make([]*time.Time, len(pending))
		for index, quote := range pending {
			if quote.newName != "" {
				quote.request.SupplierID = known[quote.newName].ID
			}
			requests[index] = quote.request
			validUntils[index] = quote.validUntil
		}
		createdIDs, err := s.repo.CreateSupplierQuotes(orderID, userID, requests, validUntils)
		if err != nil {
			return nil, err
		}
		for index, quote := range pending {
			if quote.autoSelect && index < len(createdIDs) {
				_ = s.repo.SelectSupplierQuote(orderID, createdIDs[index], userID)
			}
		}
		s.autoSelectMissingSupplierQuotes(orderID, userID)

		// Mirror every saved supplier quote into trade_procurement_quotes (under
		// COALESCE(salesperson_id, order.owner_id)) and append-only sync to bound sheet.
		appendEntries := make([]quoteSheetAppendEntry, 0, len(createdIDs))
		for index, quoteID := range createdIDs {
			savedQuote, getErr := s.repo.GetSupplierQuote(orderID, quoteID)
			if getErr != nil || savedQuote == nil {
				continue
			}
			var linkedItem *model.TradeOrderItem
			if index < len(pending) {
				linkedItem = pending[index].item
			}
			s.syncSupplierQuoteToProcurementPool(userID, order, linkedItem, savedQuote)
			if index >= len(pending) || !pending[index].syncToSheet {
				continue
			}
			qty := 1.0
			if linkedItem != nil && linkedItem.Quantity > 0 {
				qty = linkedItem.Quantity
			}
			appendEntries = append(appendEntries, quoteSheetAppendEntry{
				Quote:        *savedQuote,
				ItemQuantity: qty,
				OrderNo:      order.OrderNo,
				CustomerName: order.CustomerName,
			})
		}
		if len(appendEntries) > 0 {
			syncedSheetRows, syncWarning, _ = s.AppendQuotesToBoundSheet(userID, order, appendEntries)
		}
	}
	for _, item := range changed {
		if err := s.repo.SaveOrderItem(item); err != nil {
			return nil, err
		}
	}

	s.notifyOrderUpdated(orderID)
	updated, err := s.GetOrder(userID, orderID)
	if err != nil {
		return nil, err
	}
	unavailableCount := 0
	for _, value := range unavailable {
		if value {
			unavailableCount++
		}
	}
	return &model.SaveTradeSupplierQuotesResult{
		Order:            updated,
		SavedQuotes:      len(pending),
		CreatedSuppliers: created,
		UnavailableItems: unavailableCount,
		SyncedSheetRows:  syncedSheetRows,
		SyncWarning:      syncWarning,
	}, nil
}
