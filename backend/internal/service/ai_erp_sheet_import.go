package service

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"

	"yaerp/internal/model"
	"yaerp/internal/repo"
)

const aiSheetImportPrefix = "ai-sheet:"

type erpCompletedOrderItemDraft struct {
	SKU               string  `json:"sku"`
	ProductName       string  `json:"product_name"`
	Specification     string  `json:"specification,omitempty"`
	Quantity          float64 `json:"quantity"`
	Unit              string  `json:"unit,omitempty"`
	SalesUnitPrice    float64 `json:"sales_unit_price"`
	FreightAmount     float64 `json:"freight_amount,omitempty"`
	SupplierName      string  `json:"supplier_name,omitempty"`
	PurchaseCurrency  string  `json:"purchase_currency,omitempty"`
	PurchaseUnitPrice float64 `json:"purchase_unit_price,omitempty"`
}

type erpCompletedOrderDraft struct {
	RowNumbers       []int                        `json:"row_numbers,omitempty"`
	CustomerID       int64                        `json:"customer_id,omitempty"`
	CustomerName     string                       `json:"customer_name"`
	Country          string                       `json:"country,omitempty"`
	OwnerID          int64                        `json:"owner_id,omitempty"`
	OwnerName        string                       `json:"owner_name,omitempty"`
	OrderRef         string                       `json:"order_ref,omitempty"`
	Title            string                       `json:"title,omitempty"`
	DealDate         string                       `json:"deal_date"`
	SettlementMonth  string                       `json:"settlement_month,omitempty"`
	Currency         string                       `json:"currency,omitempty"`
	ExchangeRateCNY  float64                      `json:"exchange_rate_cny,omitempty"`
	PaymentFeeAmount float64                      `json:"payment_fee_amount,omitempty"`
	FreightRevenue   float64                      `json:"freight_revenue,omitempty"`
	ActualFreightCNY float64                      `json:"actual_freight_cny,omitempty"`
	TrackingNumbers  []string                     `json:"tracking_numbers,omitempty"`
	ShippingAddress  string                       `json:"shipping_address,omitempty"`
	Notes            string                       `json:"notes,omitempty"`
	Items            []erpCompletedOrderItemDraft `json:"items"`

	// Derived analysis & dedup fields:
	ImportKey       string  `json:"import_key,omitempty"`
	LegacySheetKey  string  `json:"legacy_sheet_key,omitempty"`
	GoodsRevenue    float64 `json:"goods_revenue,omitempty"`
	RevenueCNY      float64 `json:"revenue_cny,omitempty"`
	TotalCostCNY    float64 `json:"total_cost_cny,omitempty"`
	ProfitCNY       float64 `json:"profit_cny,omitempty"`
	ProfitMargin    float64 `json:"profit_margin,omitempty"`
	Duplicate       bool    `json:"duplicate,omitempty"`
	DuplicateOrder  string  `json:"duplicate_order,omitempty"`
	DuplicateReason string  `json:"duplicate_reason,omitempty"`
}

type erpBatchCompletedOrdersPayload struct {
	SourceSheetID   int64                    `json:"source_sheet_id,omitempty"`
	SourceSheetName string                   `json:"source_sheet_name,omitempty"`
	Orders          []erpCompletedOrderDraft `json:"orders"`
}

type aiSheetProfitAnalysis struct {
	SheetID            int64                    `json:"sheet_id"`
	SheetName          string                   `json:"sheet_name"`
	DefaultCurrency    string                   `json:"default_currency"`
	DetectedRateCNY    float64                  `json:"detected_rate_cny"`
	TotalOrders        int                      `json:"total_orders"`
	ReadyToImportCount int                      `json:"ready_to_import_count"`
	DuplicateCount     int                      `json:"duplicate_count"`
	TotalRevenueCNY    float64                  `json:"total_revenue_cny"`
	TotalCostCNY       float64                  `json:"total_cost_cny"`
	TotalProfitCNY     float64                  `json:"total_profit_cny"`
	OverallMarginPct   float64                  `json:"overall_margin_pct"`
	BySalesperson      []map[string]any         `json:"by_salesperson"`
	ByModel            []map[string]any         `json:"by_model"`
	Orders             []erpCompletedOrderDraft `json:"orders"`
	Warnings           []string                 `json:"warnings,omitempty"`
}

// buildAISheetOrderImportKey builds a canonical, deterministic fingerprint that
// distinguishes orders by (deal_date, normalized customer, order_ref OR sorted
// item/amount signature). Same customer on different dates or different
// customers on the same date ALWAYS produce distinct keys.
func buildAISheetOrderImportKey(order *erpCompletedOrderDraft) (aiKey string, legacySheetKey string) {
	dateCompact := strings.ReplaceAll(strings.TrimSpace(order.DealDate), "-", "")
	normCustomer := tradeSheetNameKey(order.CustomerName)
	if normCustomer == "" {
		normCustomer = "unknown"
	}
	goods := 0.0
	itemParts := make([]string, 0, len(order.Items))
	for _, item := range order.Items {
		qty := item.Quantity
		if qty <= 0 {
			qty = 1
		}
		goods += qty * math.Max(item.SalesUnitPrice, 0)
		id := tradeSheetNameKey(firstNonEmptyTrade(item.SKU, item.ProductName))
		itemParts = append(itemParts, fmt.Sprintf("%s:%.2f:%.2f", id, qty, math.Max(item.SalesUnitPrice, 0)))
	}
	sort.Strings(itemParts)
	goodsRounded := math.Round(goods*100) / 100
	legacySheetKey = fmt.Sprintf("sheet:%s:%s:%.2f", dateCompact, normCustomer, goodsRounded)

	normRef := tradeSheetNameKey(order.OrderRef)
	if normRef != "" {
		aiKey = fmt.Sprintf("%s%s:%s:ref-%s", aiSheetImportPrefix, dateCompact, normCustomer, normRef)
		return aiKey, legacySheetKey
	}
	sigHash := sha256.Sum256([]byte(strings.Join(itemParts, "|")))
	aiKey = fmt.Sprintf("%s%s:%s:%.2f-%s", aiSheetImportPrefix, dateCompact, normCustomer, goodsRounded, hex.EncodeToString(sigHash[:5]))
	return aiKey, legacySheetKey
}

type existingERPOrderIndex struct {
	byImportKey map[string]model.TradeImportedOrder
	byTracking  map[string]model.TradeImportedOrder
	byCustDate  map[string][]existingOrderFingerprint
}

type existingOrderFingerprint struct {
	OrderID     int64
	OrderNo     string
	GoodsAmount float64
	ItemSig     string
}

func (s *AIService) loadExistingERPOrderIndex(userID int64, orders []erpCompletedOrderDraft) (*existingERPOrderIndex, error) {
	idx := &existingERPOrderIndex{
		byImportKey: map[string]model.TradeImportedOrder{},
		byTracking:  map[string]model.TradeImportedOrder{},
		byCustDate:  map[string][]existingOrderFingerprint{},
	}
	if s.tradeService == nil || s.tradeService.repo == nil {
		return idx, nil
	}
	canViewAll := false
	if userID > 0 {
		if profile, err := s.tradeService.AccessProfile(userID); err == nil && profile != nil {
			canViewAll = profile.CanViewAllOrders
		}
	}
	keys := make([]string, 0, len(orders)*2)
	trackings := make([]string, 0, len(orders))
	for i := range orders {
		if orders[i].ImportKey != "" {
			keys = append(keys, orders[i].ImportKey)
		}
		if orders[i].LegacySheetKey != "" {
			keys = append(keys, orders[i].LegacySheetKey)
		}
		trackings = append(trackings, orders[i].TrackingNumbers...)
	}
	if len(keys) > 0 {
		byKey, _, err := s.tradeService.repo.ImportedOrdersIncludingTrash(keys, nil)
		if err != nil {
			return nil, err
		}
		for k, ord := range byKey {
			if canViewAll || userID <= 0 || ord.OwnerID == userID {
				idx.byImportKey[k] = ord
			}
		}
	}
	if len(trackings) > 0 {
		byTrack, err := s.tradeService.repo.FindOrdersByTrackingNumbers(trackings)
		if err != nil {
			return nil, err
		}
		for k, ord := range byTrack {
			if canViewAll || userID <= 0 || ord.OwnerID == userID {
				idx.byTracking[k] = ord
			}
		}
	}

	existingOrders, err := s.tradeService.repo.ListOrdersForProfit()
	if err == nil && len(existingOrders) > 0 {
		existingItems, _ := s.tradeService.repo.ListAllOrderItems()
		itemsByOrder := map[int64][]model.TradeOrderItem{}
		for _, item := range existingItems {
			itemsByOrder[item.OrderID] = append(itemsByOrder[item.OrderID], item)
		}
		for _, ord := range existingOrders {
			if ord.Stage == model.TradeStageCancelled {
				continue
			}
			// Non-manager users may only deduplicate against their own orders so
			// other colleagues' customers/amounts are never disclosed.
			if !canViewAll && userID > 0 && ord.OwnerID != userID {
				continue
			}
			dealDate := ""
			if ord.DealDate != nil {
				dealDate = ord.DealDate.Format("2006-01-02")
			}
			if dealDate == "" {
				continue
			}
			custKey := tradeSheetNameKey(ord.CustomerName)
			if custKey == "" {
				continue
			}
			parts := make([]string, 0, len(itemsByOrder[ord.ID]))
			goods := 0.0
			for _, it := range itemsByOrder[ord.ID] {
				price := it.QuotedPrice
				if price <= 0 {
					price = it.TargetPrice
				}
				goods += it.Quantity * math.Max(price, 0)
				parts = append(parts, fmt.Sprintf("%s:%.2f", tradeSheetNameKey(firstNonEmptyTrade(it.SKU, it.ProductName)), it.Quantity))
			}
			sort.Strings(parts)
			if goods <= 0 {
				goods = ord.QuotedGoodsAmount
			}
			if goods <= 0 {
				goods = ord.TotalAmount
			}
			fp := existingOrderFingerprint{
				OrderID:     ord.ID,
				OrderNo:     ord.OrderNo,
				GoodsAmount: math.Round(goods*100) / 100,
				ItemSig:     strings.Join(parts, "|"),
			}
			bucketKey := dealDate + ":" + custKey
			idx.byCustDate[bucketKey] = append(idx.byCustDate[bucketKey], fp)
		}
	}
	return idx, nil
}

func markCompletedOrderDuplicates(orders []erpCompletedOrderDraft, idx *existingERPOrderIndex) {
	seenInBatch := map[string]int{}
	for i := range orders {
		ord := &orders[i]
		ord.ImportKey, ord.LegacySheetKey = buildAISheetOrderImportKey(ord)
		ord.Duplicate = false
		ord.DuplicateOrder = ""
		ord.DuplicateReason = ""

		if prevIdx, exists := seenInBatch[ord.ImportKey]; exists {
			ord.Duplicate = true
			ord.DuplicateReason = fmt.Sprintf("与本批第 %d 笔订单重复（同客户+同日期+同内容）", prevIdx+1)
			continue
		}
		seenInBatch[ord.ImportKey] = i

		if idx == nil {
			continue
		}
		if matched, ok := idx.byImportKey[ord.ImportKey]; ok {
			ord.Duplicate = true
			ord.DuplicateOrder = matched.OrderNo
			if matched.Deleted {
				ord.DuplicateReason = fmt.Sprintf("曾导入为 %s（位于回收站），自动跳过防重", matched.OrderNo)
			} else {
				ord.DuplicateReason = fmt.Sprintf("已导入为订单 %s，自动跳过防重", matched.OrderNo)
			}
			continue
		}
		if matched, ok := idx.byImportKey[ord.LegacySheetKey]; ok && !matched.Deleted {
			ord.Duplicate = true
			ord.DuplicateOrder = matched.OrderNo
			ord.DuplicateReason = fmt.Sprintf("已由月度表格导入为 %s，自动跳过防重", matched.OrderNo)
			continue
		}
		for _, tracking := range ord.TrackingNumbers {
			norm := strings.ToUpper(strings.TrimSpace(tracking))
			if norm == "" {
				continue
			}
			if matched, ok := idx.byTracking[norm]; ok {
				ord.Duplicate = true
				ord.DuplicateOrder = matched.OrderNo
				ord.DuplicateReason = fmt.Sprintf("物流单号 %s 已存在于订单 %s，自动跳过防重", tracking, matched.OrderNo)
				break
			}
		}
		if ord.Duplicate {
			continue
		}

		// Cross-check by (deal_date, normalized customer, items/goods amount) so manual orders
		// on the exact same date for the same customer with identical SKU/amount are not duplicated,
		// while same customer on DIFFERENT dates or DIFFERENT models on the same date are preserved!
		bucketKey := strings.TrimSpace(ord.DealDate) + ":" + tradeSheetNameKey(ord.CustomerName)
		if candidates := idx.byCustDate[bucketKey]; len(candidates) > 0 {
			itemParts := make([]string, 0, len(ord.Items))
			goods := 0.0
			for _, it := range ord.Items {
				qty := it.Quantity
				if qty <= 0 {
					qty = 1
				}
				goods += qty * math.Max(it.SalesUnitPrice, 0)
				itemParts = append(itemParts, fmt.Sprintf("%s:%.2f", tradeSheetNameKey(firstNonEmptyTrade(it.SKU, it.ProductName)), qty))
			}
			sort.Strings(itemParts)
			sig := strings.Join(itemParts, "|")
			for _, cand := range candidates {
				sameSig := sig != "" && cand.ItemSig == sig
				sameAmt := goods > 0 && math.Abs(cand.GoodsAmount-goods) <= 0.02
				if (sameSig && sameAmt) || (sameSig && cand.GoodsAmount == 0) || (ord.OrderRef == "" && sameAmt && len(ord.Items) == 1) {
					ord.Duplicate = true
					ord.DuplicateOrder = cand.OrderNo
					ord.DuplicateReason = fmt.Sprintf("同日期同客户订单已存在（%s），自动跳过防重", cand.OrderNo)
					break
				}
			}
		}
	}
}

func computeCompletedOrderProfitMetrics(order *erpCompletedOrderDraft, fallbackRate float64) {
	if order == nil {
		return
	}
	order.Currency = strings.ToUpper(firstNonEmptyTrade(strings.TrimSpace(order.Currency), "USD"))
	if order.Currency == "CNY" {
		order.ExchangeRateCNY = 1
	} else if order.ExchangeRateCNY <= 0 && fallbackRate > 0 {
		order.ExchangeRateCNY = fallbackRate
	}
	goods := 0.0
	freightRev := math.Max(order.FreightRevenue, 0)
	prodCostCNY := 0.0
	for i := range order.Items {
		it := &order.Items[i]
		if it.Quantity <= 0 {
			it.Quantity = 1
		}
		if strings.TrimSpace(it.Unit) == "" {
			it.Unit = "件"
		}
		if sku, name, err := normalizeTradeItemIdentity(it.SKU, it.ProductName); err == nil {
			it.SKU, it.ProductName = sku, name
		}
		goods += it.Quantity * math.Max(it.SalesUnitPrice, 0)
		freightRev += math.Max(it.FreightAmount, 0)
		if it.PurchaseUnitPrice > 0 {
			pCur := strings.ToUpper(firstNonEmptyTrade(strings.TrimSpace(it.PurchaseCurrency), "CNY"))
			it.PurchaseCurrency = pCur
			lineCost := it.Quantity * it.PurchaseUnitPrice
			if pCur == "CNY" {
				prodCostCNY += lineCost
			} else if order.ExchangeRateCNY > 0 {
				prodCostCNY += lineCost * order.ExchangeRateCNY
			}
		}
	}
	order.GoodsRevenue = math.Round(goods*100) / 100
	rate := order.ExchangeRateCNY
	if rate > 0 {
		revCNY := (goods + freightRev + math.Max(order.PaymentFeeAmount, 0)) * rate
		costCNY := prodCostCNY + math.Max(order.ActualFreightCNY, 0)
		profitCNY := revCNY - costCNY
		order.RevenueCNY = math.Round(revCNY*100) / 100
		order.TotalCostCNY = math.Round(costCNY*100) / 100
		order.ProfitCNY = math.Round(profitCNY*100) / 100
		if revCNY > 0 {
			order.ProfitMargin = math.Round((profitCNY/revCNY*100)*100) / 100
		}
	}
}

type aiSheetColumnMapping struct {
	customer      string
	dealDate      string
	orderRef      string
	sku           string
	productName   string
	specification string
	quantity      string
	unit          string
	salesPrice    string
	goodsAmount   string
	purchasePrice string
	purchaseCur   string
	supplier      string
	freightRev    string
	actualFreight string
	paymentFee    string
	currency      string
	exchangeRate  string
	tracking      string
	owner         string
	address       string
	remark        string
}

func detectAISheetColumnMapping(columns []sheetColumnPayload, sampleRows []aiPreviewRow) aiSheetColumnMapping {
	var m aiSheetColumnMapping
	assign := func(target *string, key string) {
		if *target == "" {
			*target = key
		}
	}
	matchHeader := func(key, rawLabel string) {
		text := strings.ToLower(strings.Join(strings.Fields(rawLabel), ""))
		if text == "" {
			return
		}
		switch {
		case strings.Contains(text, "客户") || text == "customer" || text == "client" || text == "buyer":
			assign(&m.customer, key)
		case strings.Contains(text, "日期") || strings.Contains(text, "时间") || text == "date" || strings.Contains(text, "dealdate"):
			assign(&m.dealDate, key)
		case strings.Contains(text, "单号") && !strings.Contains(text, "物流") && !strings.Contains(text, "运单") && !strings.Contains(text, "快递") ||
			strings.Contains(text, "pi号") || text == "pi" || strings.Contains(text, "合同号") || strings.Contains(text, "orderno") || strings.Contains(text, "order_no"):
			assign(&m.orderRef, key)
		case strings.Contains(text, "sku") || strings.Contains(text, "型号") || strings.Contains(text, "料号") || strings.Contains(text, "model"):
			assign(&m.sku, key)
		case strings.Contains(text, "品名") || strings.Contains(text, "产品") || strings.Contains(text, "商品") || strings.Contains(text, "product") || strings.Contains(text, "item"):
			assign(&m.productName, key)
		case strings.Contains(text, "规格") || strings.Contains(text, "spec"):
			assign(&m.specification, key)
		case strings.Contains(text, "数量") || text == "qty" || text == "quantity" || text == "pcs":
			assign(&m.quantity, key)
		case text == "单位" || text == "unit":
			assign(&m.unit, key)
		case (strings.Contains(text, "采购") || strings.Contains(text, "成本") || strings.Contains(text, "进价") || strings.Contains(text, "cost")) &&
			!strings.Contains(text, "币种") && !strings.Contains(text, "运费"):
			assign(&m.purchasePrice, key)
		case strings.Contains(text, "采购币种"):
			assign(&m.purchaseCur, key)
		case strings.Contains(text, "供应商") || strings.Contains(text, "工厂") || text == "supplier":
			assign(&m.supplier, key)
		case strings.Contains(text, "单价") || strings.Contains(text, "售价") || strings.Contains(text, "unitprice") || text == "price":
			assign(&m.salesPrice, key)
		case strings.Contains(text, "订单金额") || strings.Contains(text, "销售额") || strings.Contains(text, "货款") || strings.Contains(text, "总金额") || text == "金额" || text == "amount" || text == "total":
			assign(&m.goodsAmount, key)
		case strings.Contains(text, "运费") && (strings.Contains(text, "实际") || strings.Contains(text, "人民币") || strings.Contains(text, "cny") || strings.Contains(text, "rmb") || strings.Contains(text, "成本")):
			assign(&m.actualFreight, key)
		case strings.Contains(text, "运费") || strings.Contains(text, "freight") || strings.Contains(text, "shipping"):
			assign(&m.freightRev, key)
		case strings.Contains(text, "手续费") || strings.Contains(text, "paypal") || strings.Contains(text, "银行费") || text == "fee":
			assign(&m.paymentFee, key)
		case strings.Contains(text, "汇率") || strings.Contains(text, "rate"):
			assign(&m.exchangeRate, key)
		case strings.Contains(text, "币种") || text == "currency":
			assign(&m.currency, key)
		case strings.Contains(text, "物流单号") || strings.Contains(text, "运单号") || strings.Contains(text, "快递单号") || strings.Contains(text, "tracking"):
			assign(&m.tracking, key)
		case strings.Contains(text, "业务员") || strings.Contains(text, "负责人") || strings.Contains(text, "销售") || text == "owner" || text == "sales":
			assign(&m.owner, key)
		case strings.Contains(text, "地址") || strings.Contains(text, "address"):
			assign(&m.address, key)
		case strings.Contains(text, "备注") || strings.Contains(text, "remark") || strings.Contains(text, "note"):
			assign(&m.remark, key)
		}
	}
	for _, col := range columns {
		matchHeader(col.Key, col.Name)
	}
	// If imported workbook columns are generic A/B/C headers, check row 0 as header row.
	if m.customer == "" && len(sampleRows) > 0 {
		for key, raw := range sampleRows[0].Data {
			matchHeader(key, previewCellText(raw))
		}
	}
	return m
}

func (s *AIService) extractCompletedOrdersFromSheet(
	userID, sheetID int64,
	startRow, endRow *int,
	defaultCurrency string,
	overrideRate float64,
	defaultSettlementMonth string,
) (*aiSheetProfitAnalysis, error) {
	if err := s.ensureSheetViewAccess(userID, sheetID); err != nil {
		return nil, err
	}
	sheet, rows, err := s.loadAgentRowsByID(sheetID)
	if err != nil {
		return nil, err
	}
	columns, err := parseSheetColumns(sheet.Columns)
	if err != nil {
		return nil, err
	}
	visibleRows, err := s.buildVisiblePreviewRows(userID, sheet, columns, rows)
	if err != nil {
		return nil, err
	}
	if len(visibleRows) == 0 {
		return nil, fmt.Errorf("工作表「%s」没有可读取的数据行", sheet.Name)
	}

	mapping := detectAISheetColumnMapping(columns, visibleRows)
	// Detect sheet-wide exchange rate (e.g. a footer cell "汇率 | 7.2") before row filtering.
	detectedRate := overrideRate
	if detectedRate <= 0 {
		for _, vr := range visibleRows {
			for colIdx, col := range columns {
				text := previewCellText(vr.Data[col.Key])
				if strings.Contains(text, "汇率") {
					for next := colIdx + 1; next < len(columns); next++ {
						if r, ok := parseTradeSheetAmount(previewCellText(vr.Data[columns[next].Key])); ok && r > 0 && r < 100 {
							detectedRate = r
							break
						}
					}
				}
				if detectedRate > 0 {
					break
				}
			}
			if detectedRate > 0 {
				break
			}
		}
	}

	// Filter rows to requested selection range if provided.
	filteredRows := make([]aiPreviewRow, 0, len(visibleRows))
	for _, vr := range visibleRows {
		if startRow != nil && vr.Row < *startRow {
			continue
		}
		if endRow != nil && vr.Row > *endRow {
			continue
		}
		filteredRows = append(filteredRows, vr)
	}
	if len(filteredRows) == 0 {
		return nil, fmt.Errorf("指定行范围内没有可解析的数据行")
	}

	currencyDefault := strings.ToUpper(firstNonEmptyTrade(strings.TrimSpace(defaultCurrency), "USD"))
	modules := model.DefaultTradeModules()
	if s.tradeService != nil {
		modules = s.tradeService.Modules()
	}

	orders := make([]erpCompletedOrderDraft, 0)
	orderIndexByGroup := map[string]int{}
	warnings := make([]string, 0)
	var lastOrderIdx = -1

	cellText := func(vr aiPreviewRow, key string) string {
		if key == "" {
			return ""
		}
		return strings.TrimSpace(previewCellText(vr.Data[key]))
	}

	for _, vr := range filteredRows {
		// Skip subtotal / total / header-like rows.
		isTotalOrHeader := false
		for _, raw := range vr.Data {
			txt := strings.TrimSpace(previewCellText(raw))
			if strings.Contains(txt, "合计") || strings.Contains(txt, "总计") || strings.Contains(txt, "小计") || strings.Contains(txt, "汇率") {
				if cellText(vr, mapping.customer) == "" || strings.Contains(cellText(vr, mapping.customer), "合计") || strings.Contains(cellText(vr, mapping.customer), "总计") {
					isTotalOrHeader = true
					break
				}
			}
		}
		if isTotalOrHeader {
			continue
		}

		rawCustomer := cellText(vr, mapping.customer)
		rawDate := cellText(vr, mapping.dealDate)
		rawSKU := cellText(vr, mapping.sku)
		rawProduct := cellText(vr, mapping.productName)
		rawSpec := cellText(vr, mapping.specification)
		rawRef := cellText(vr, mapping.orderRef)

		// Skip embedded header row (when generic A/B/C columns were imported).
		if strings.EqualFold(rawCustomer, "客户") || strings.EqualFold(rawCustomer, "客户名称") || strings.EqualFold(rawCustomer, "customer") {
			continue
		}

		qty, hasQty := parseTradeSheetAmount(cellText(vr, mapping.quantity))
		if !hasQty || qty <= 0 {
			qty = 1
		}
		salesUnit, hasSalesUnit := parseTradeSheetAmount(cellText(vr, mapping.salesPrice))
		goodsAmt, hasGoodsAmt := parseTradeSheetAmount(cellText(vr, mapping.goodsAmount))
		if !hasSalesUnit && hasGoodsAmt && goodsAmt > 0 {
			salesUnit = math.Round((goodsAmt/qty)*10000) / 10000
		}
		purchaseUnit, _ := parseTradeSheetAmount(cellText(vr, mapping.purchasePrice))
		freightRev, _ := parseTradeSheetAmount(cellText(vr, mapping.freightRev))
		actualFreight, _ := parseTradeSheetAmount(cellText(vr, mapping.actualFreight))
		payFee, _ := parseTradeSheetAmount(cellText(vr, mapping.paymentFee))
		rowRate, _ := parseTradeSheetAmount(cellText(vr, mapping.exchangeRate))
		if rowRate <= 0 {
			rowRate = detectedRate
		}
		rowCurrency := strings.ToUpper(firstNonEmptyTrade(cellText(vr, mapping.currency), currencyDefault))

		// Skip blank / non-order rows.
		if rawCustomer == "" && rawSKU == "" && rawProduct == "" && salesUnit <= 0 && goodsAmt <= 0 {
			continue
		}

		item := erpCompletedOrderItemDraft{
			SKU:               rawSKU,
			ProductName:       firstNonEmptyTrade(rawProduct, rawSKU, "整单货款（AI 表格导入）"),
			Specification:     rawSpec,
			Quantity:          qty,
			Unit:              firstNonEmptyTrade(cellText(vr, mapping.unit), "件"),
			SalesUnitPrice:    salesUnit,
			FreightAmount:     freightRev,
			SupplierName:      cellText(vr, mapping.supplier),
			PurchaseCurrency:  strings.ToUpper(firstNonEmptyTrade(cellText(vr, mapping.purchaseCur), "CNY")),
			PurchaseUnitPrice: purchaseUnit,
		}

		// Continuation item line (blank customer & date directly below an active order).
		if rawCustomer == "" && rawDate == "" && lastOrderIdx >= 0 {
			orders[lastOrderIdx].Items = append(orders[lastOrderIdx].Items, item)
			orders[lastOrderIdx].RowNumbers = append(orders[lastOrderIdx].RowNumbers, vr.Row+2)
			orders[lastOrderIdx].ActualFreightCNY += actualFreight
			orders[lastOrderIdx].PaymentFeeAmount += payFee
			continue
		}

		if rawCustomer == "" {
			warnings = append(warnings, fmt.Sprintf("第 %d 行缺少客户名称，已跳过", vr.Row+2))
			continue
		}
		parsedDate, okDate := parseTradeSheetDate(rawDate)
		dealDate := ""
		if okDate {
			dealDate = parsedDate.Format("2006-01-02")
		} else {
			warnings = append(warnings, fmt.Sprintf("第 %d 行（%s）日期「%s」无法识别，已跳过", vr.Row+2, rawCustomer, rawDate))
			continue
		}
		if salesUnit <= 0 && goodsAmt <= 0 {
			warnings = append(warnings, fmt.Sprintf("第 %d 行（%s / %s）缺少有效售价/金额，已跳过", vr.Row+2, rawCustomer, dealDate))
			continue
		}

		country := ""
		customerName := rawCustomer
		if match := tradeSheetCountryPattern.FindStringSubmatch(rawCustomer); match != nil && strings.TrimSpace(match[2]) != "" {
			country = match[1]
			customerName = strings.TrimSpace(match[2])
		}

		trackings := make([]string, 0)
		for _, part := range tradeSheetTrackingSplit.Split(cellText(vr, mapping.tracking), -1) {
			part = strings.ToUpper(strings.TrimSpace(part))
			if len(part) >= 6 && !containsTradeString(trackings, part) {
				trackings = append(trackings, part)
			}
		}

		settlementMonth := strings.TrimSpace(defaultSettlementMonth)
		if settlementMonth == "" {
			settlementMonth = modules.SettlementMonthFor(parsedDate)
		}

		// Merge multi-SKU rows when they share the exact same OrderRef + Customer + DealDate.
		groupKey := ""
		if rawRef != "" {
			groupKey = dealDate + ":" + tradeSheetNameKey(customerName) + ":" + tradeSheetNameKey(rawRef)
		}
		if groupKey != "" {
			if existingIdx, exists := orderIndexByGroup[groupKey]; exists {
				orders[existingIdx].Items = append(orders[existingIdx].Items, item)
				orders[existingIdx].RowNumbers = append(orders[existingIdx].RowNumbers, vr.Row+2)
				orders[existingIdx].ActualFreightCNY += actualFreight
				orders[existingIdx].PaymentFeeAmount += payFee
				for _, tr := range trackings {
					if !containsTradeString(orders[existingIdx].TrackingNumbers, tr) {
						orders[existingIdx].TrackingNumbers = append(orders[existingIdx].TrackingNumbers, tr)
					}
				}
				lastOrderIdx = existingIdx
				continue
			}
		}

		title := customerName
		if rawRef != "" {
			title += " · " + rawRef
		} else if item.SKU != "" {
			title += " · " + item.SKU
		}
		draft := erpCompletedOrderDraft{
			RowNumbers:       []int{vr.Row + 2},
			CustomerName:     customerName,
			Country:          country,
			OwnerName:        cellText(vr, mapping.owner),
			OrderRef:         rawRef,
			Title:            title,
			DealDate:         dealDate,
			SettlementMonth:  settlementMonth,
			Currency:         rowCurrency,
			ExchangeRateCNY:  rowRate,
			PaymentFeeAmount: payFee,
			ActualFreightCNY: actualFreight,
			TrackingNumbers:  trackings,
			ShippingAddress:  cellText(vr, mapping.address),
			Notes:            cellText(vr, mapping.remark),
			Items:            []erpCompletedOrderItemDraft{item},
		}
		orders = append(orders, draft)
		lastOrderIdx = len(orders) - 1
		if groupKey != "" {
			orderIndexByGroup[groupKey] = lastOrderIdx
		}
	}

	if len(orders) == 0 {
		return nil, fmt.Errorf("未在工作表「%s」中识别到包含客户、日期和金额的订单记录；如列名非常规，可在提示词中说明列含义后让我解析", sheet.Name)
	}

	for i := range orders {
		computeCompletedOrderProfitMetrics(&orders[i], detectedRate)
	}

	existingIdx, err := s.loadExistingERPOrderIndex(userID, orders)
	if err != nil {
		return nil, err
	}
	markCompletedOrderDuplicates(orders, existingIdx)

	return summarizeAISheetProfit(sheet.ID, sheet.Name, currencyDefault, detectedRate, orders, warnings), nil
}

func summarizeAISheetProfit(
	sheetID int64,
	sheetName, defaultCurrency string,
	detectedRate float64,
	orders []erpCompletedOrderDraft,
	warnings []string,
) *aiSheetProfitAnalysis {
	out := &aiSheetProfitAnalysis{
		SheetID:         sheetID,
		SheetName:       sheetName,
		DefaultCurrency: defaultCurrency,
		DetectedRateCNY: detectedRate,
		TotalOrders:     len(orders),
		Orders:          orders,
		Warnings:        uniqueTradeImportStrings(warnings),
	}

	type agg struct {
		label      string
		orders     int
		quantity   float64
		revenueCNY float64
		costCNY    float64
		profitCNY  float64
	}
	bySales := map[string]*agg{}
	byModel := map[string]*agg{}

	for _, ord := range orders {
		if ord.Duplicate {
			out.DuplicateCount++
		} else {
			out.ReadyToImportCount++
		}
		out.TotalRevenueCNY += ord.RevenueCNY
		out.TotalCostCNY += ord.TotalCostCNY
		out.TotalProfitCNY += ord.ProfitCNY

		spLabel := firstNonEmptyTrade(ord.OwnerName, "当前导入账号")
		spKey := strings.ToUpper(spLabel)
		sp := bySales[spKey]
		if sp == nil {
			sp = &agg{label: spLabel}
			bySales[spKey] = sp
		}
		sp.orders++
		sp.revenueCNY += ord.RevenueCNY
		sp.costCNY += ord.TotalCostCNY
		sp.profitCNY += ord.ProfitCNY

		rate := ord.ExchangeRateCNY
		for _, it := range ord.Items {
			mLabel := firstNonEmptyTrade(it.SKU, it.ProductName)
			mKey := strings.ToUpper(mLabel)
			m := byModel[mKey]
			if m == nil {
				m = &agg{label: mLabel}
				byModel[mKey] = m
			}
			m.orders++
			m.quantity += it.Quantity
			if rate > 0 {
				rev := it.Quantity * math.Max(it.SalesUnitPrice, 0) * rate
				cost := 0.0
				if it.PurchaseUnitPrice > 0 {
					if strings.EqualFold(it.PurchaseCurrency, "CNY") || it.PurchaseCurrency == "" {
						cost = it.Quantity * it.PurchaseUnitPrice
					} else {
						cost = it.Quantity * it.PurchaseUnitPrice * rate
					}
				}
				m.revenueCNY += rev
				m.costCNY += cost
				m.profitCNY += rev - cost
			}
		}
	}

	out.TotalRevenueCNY = math.Round(out.TotalRevenueCNY*100) / 100
	out.TotalCostCNY = math.Round(out.TotalCostCNY*100) / 100
	out.TotalProfitCNY = math.Round(out.TotalProfitCNY*100) / 100
	if out.TotalRevenueCNY > 0 {
		out.OverallMarginPct = math.Round((out.TotalProfitCNY/out.TotalRevenueCNY*100)*100) / 100
	}

	toList := func(m map[string]*agg) []map[string]any {
		list := make([]*agg, 0, len(m))
		for _, v := range m {
			list = append(list, v)
		}
		sort.Slice(list, func(i, j int) bool {
			if list[i].profitCNY != list[j].profitCNY {
				return list[i].profitCNY > list[j].profitCNY
			}
			return list[i].label < list[j].label
		})
		res := make([]map[string]any, 0, len(list))
		for _, v := range list {
			margin := 0.0
			if v.revenueCNY > 0 {
				margin = math.Round((v.profitCNY/v.revenueCNY*100)*100) / 100
			}
			res = append(res, map[string]any{
				"label":        v.label,
				"orders":       v.orders,
				"quantity":     v.quantity,
				"revenue_cny":  math.Round(v.revenueCNY*100) / 100,
				"cost_cny":     math.Round(v.costCNY*100) / 100,
				"profit_cny":   math.Round(v.profitCNY*100) / 100,
				"margin_pct":   margin,
			})
		}
		return res
	}
	out.BySalesperson = toList(bySales)
	out.ByModel = toList(byModel)
	if detectedRate <= 0 && defaultCurrency != "CNY" {
		out.Warnings = uniqueTradeImportStrings(append(out.Warnings, "表格中未识别到结汇汇率，人民币利润按 0 占位；可在对话中指定汇率（如 7.2）重新核算。"))
	}
	return out
}

func (s *AIService) toolAnalyzeSheetProfit(userID int64, args map[string]any) (*toolExecutionResult, error) {
	if s.tradeService != nil {
		profile, err := s.tradeService.AccessProfile(userID)
		if err != nil {
			return nil, err
		}
		if !profile.CanViewProfit && !profile.CanCreateOrders {
			return nil, fmt.Errorf("当前岗位没有销售利润核算权限（采购/仓配岗位不可查看或核算客户卖价与毛利）")
		}
	}
	sheetID, err := int64Arg(args, "sheet_id")
	if err != nil || sheetID <= 0 {
		return nil, fmt.Errorf("请先打开或指定需要核算利润的工作表 sheet_id")
	}
	var startRowPtr, endRowPtr *int
	if v, ok := optionalAISheetInt(args, "start_row"); ok {
		startRowPtr = &v
	}
	if v, ok := optionalAISheetInt(args, "end_row"); ok {
		endRowPtr = &v
	}
	defaultCurrency, _ := stringArgWithDefault(args, "currency", "USD")
	overrideRate := optionalAISheetFloat(args, "exchange_rate_cny")
	settlementMonth, _ := stringArgWithDefault(args, "settlement_month", "")

	analysis, err := s.extractCompletedOrdersFromSheet(userID, sheetID, startRowPtr, endRowPtr, defaultCurrency, overrideRate, settlementMonth)
	if err != nil {
		return nil, err
	}
	summary := fmt.Sprintf("已核算「%s」共 %d 笔订单（新订单 %d 笔，已导入防重 %d 笔），总毛利 CNY %.2f（毛利率 %.1f%%）",
		analysis.SheetName, analysis.TotalOrders, analysis.ReadyToImportCount, analysis.DuplicateCount, analysis.TotalProfitCNY, analysis.OverallMarginPct)
	return &toolExecutionResult{
		Data:            analysis,
		Summary:         summary,
		TouchedSheetIDs: []int64{sheetID},
	}, nil
}

func (s *AIService) prepareERPImportCompletedOrders(userID int64, raw map[string]any) (*storedERPAction, []string, error) {
	profile, err := s.tradeService.AccessProfile(userID)
	if err != nil {
		return nil, nil, err
	}
	if !profile.CanCreateOrders {
		return nil, nil, fmt.Errorf("当前岗位没有创建/导入 ERP 订单的权限")
	}

	sheetID := optionalERPInt64(raw, "sheet_id")
	sourceSheetName := stringValue(raw["source_sheet_name"])
	defaultCurrency := strings.ToUpper(firstNonEmptyTrade(stringValue(raw["currency"]), "USD"))
	overrideRate := optionalAISheetFloat(raw, "exchange_rate_cny")
	settlementMonth := strings.TrimSpace(stringValue(raw["settlement_month"]))
	if settlementMonth != "" {
		if normalized, normErr := normalizeSettlementMonth(settlementMonth); normErr != nil {
			return nil, nil, normErr
		} else {
			settlementMonth = normalized
		}
	}

	var orders []erpCompletedOrderDraft
	var warnings []string

	// Mode A: Explicit structured orders provided by the Agent (works for ANY custom sheet layout).
	if rawOrders, ok := raw["orders"].([]any); ok && len(rawOrders) > 0 {
		if err := decodeERPValue(rawOrders, &orders); err != nil {
			return nil, nil, fmt.Errorf("订单列表格式无效: %w", err)
		}
		modules := s.tradeService.Modules()
		for i := range orders {
			ord := &orders[i]
			ord.CustomerName = strings.TrimSpace(ord.CustomerName)
			if ord.CustomerName == "" {
				return nil, nil, fmt.Errorf("第 %d 笔订单缺少客户名称", i+1)
			}
			parsedDate, okDate := parseTradeSheetDate(ord.DealDate)
			if !okDate {
				return nil, nil, fmt.Errorf("第 %d 笔订单（%s）缺少有效的成交日期（如 2026-12-09）", i+1, ord.CustomerName)
			}
			ord.DealDate = parsedDate.Format("2006-01-02")
			if strings.TrimSpace(ord.SettlementMonth) == "" {
				if settlementMonth != "" {
					ord.SettlementMonth = settlementMonth
				} else {
					ord.SettlementMonth = modules.SettlementMonthFor(parsedDate)
				}
			}
			if len(ord.Items) == 0 {
				return nil, nil, fmt.Errorf("第 %d 笔订单（%s）至少需要包含 1 项产品型号", i+1, ord.CustomerName)
			}
			if strings.TrimSpace(ord.Currency) == "" {
				ord.Currency = defaultCurrency
			}
			computeCompletedOrderProfitMetrics(ord, overrideRate)
		}
		existingIdx, err := s.loadExistingERPOrderIndex(userID, orders)
		if err != nil {
			return nil, nil, err
		}
		markCompletedOrderDuplicates(orders, existingIdx)
	} else if sheetID > 0 {
		// Mode B: Directly parse the employee's open/specified spreadsheet (respecting permissions).
		var startRowPtr, endRowPtr *int
		if v, ok := optionalAISheetInt(raw, "start_row"); ok {
			startRowPtr = &v
		}
		if v, ok := optionalAISheetInt(raw, "end_row"); ok {
			endRowPtr = &v
		}
		analysis, err := s.extractCompletedOrdersFromSheet(userID, sheetID, startRowPtr, endRowPtr, defaultCurrency, overrideRate, settlementMonth)
		if err != nil {
			return nil, nil, err
		}
		sourceSheetName = firstNonEmptyTrade(sourceSheetName, analysis.SheetName)
		orders = analysis.Orders
		warnings = append(warnings, analysis.Warnings...)
	} else {
		return nil, nil, fmt.Errorf("请提供需要导入的 sheet_id 或结构化 orders 订单数组")
	}

	ready := make([]erpCompletedOrderDraft, 0, len(orders))
	duplicates := make([]erpCompletedOrderDraft, 0)
	totalRevCNY := 0.0
	totalProfitCNY := 0.0
	for _, ord := range orders {
		if ord.Duplicate {
			duplicates = append(duplicates, ord)
			continue
		}
		ready = append(ready, ord)
		totalRevCNY += ord.RevenueCNY
		totalProfitCNY += ord.ProfitCNY
	}
	if len(ready) == 0 {
		dupLabels := make([]string, 0, minInt(len(duplicates), 6))
		for _, dup := range duplicates[:minInt(len(duplicates), 6)] {
			dupLabels = append(dupLabels, fmt.Sprintf("%s %s（%s）", dup.DealDate, dup.CustomerName, firstNonEmptyTrade(dup.DuplicateReason, "已存在")))
		}
		return nil, nil, fmt.Errorf("检测到全部 %d 笔订单均已导入过，已自动拦截防重，无需重复导入：%s", len(duplicates), strings.Join(dupLabels, "；"))
	}

	details := make([]string, 0, minInt(len(ready)+len(duplicates)+3, 18))
	details = append(details, fmt.Sprintf("本次将新建 %d 笔【已完成】订单（均标注 AI 自动导入），自动跳过 %d 笔重复订单", len(ready), len(duplicates)))
	if totalRevCNY > 0 {
		details = append(details, fmt.Sprintf("预计计入老板面板：销售额 CNY %.2f · 预计毛利 CNY %.2f", totalRevCNY, totalProfitCNY))
	}
	for i, ord := range ready {
		if i >= 10 {
			details = append(details, fmt.Sprintf("… 其余 %d 笔待导入订单将在确认后一并写入", len(ready)-10))
			break
		}
		modelParts := make([]string, 0, minInt(len(ord.Items), 3))
		for _, it := range ord.Items[:minInt(len(ord.Items), 3)] {
			modelParts = append(modelParts, fmt.Sprintf("%s×%s", firstNonEmptyTrade(it.SKU, it.ProductName), formatERPNumber(it.Quantity)))
		}
		if len(ord.Items) > 3 {
			modelParts = append(modelParts, fmt.Sprintf("等%d项", len(ord.Items)))
		}
		profitText := ""
		if ord.RevenueCNY > 0 {
			profitText = fmt.Sprintf(" · 毛利 CNY %.2f", ord.ProfitCNY)
		}
		details = append(details, fmt.Sprintf("【新建已完成】%s · %s · %s · %s %.2f%s",
			ord.DealDate, ord.CustomerName, strings.Join(modelParts, "/"), ord.Currency, ord.GoodsRevenue, profitText))
	}
	for i, dup := range duplicates {
		if i >= 4 {
			details = append(details, fmt.Sprintf("… 另有 %d 笔重复订单已自动跳过", len(duplicates)-4))
			break
		}
		details = append(details, fmt.Sprintf("【跳过防重】%s · %s（%s）", dup.DealDate, dup.CustomerName, firstNonEmptyTrade(dup.DuplicateReason, dup.DuplicateOrder)))
	}
	if len(duplicates) > 0 {
		warnings = append(warnings, fmt.Sprintf("防重引擎已自动拦截 %d 笔已存在的订单，不会重复写入。", len(duplicates)))
	}

	payload := erpBatchCompletedOrdersPayload{
		SourceSheetID:   sheetID,
		SourceSheetName: sourceSheetName,
		Orders:          ready,
	}
	targetLabel := firstNonEmptyTrade(sourceSheetName, fmt.Sprintf("共 %d 笔已完成订单", len(ready)))
	preview := ERPActionPreview{
		Kind:        "import_completed_orders",
		Title:       fmt.Sprintf("AI 自动导入 %d 笔已完成订单", len(ready)),
		Description: "确认后将自动匹配或创建客户档案，直接创建【已完成】状态订单并打上「AI 自动导入」标记，自动防重并实时同步至老板利润面板。",
		TargetLabel: targetLabel,
		Details:     compactERPDetails(details),
	}
	return newStoredERPActionWithWarnings("import_completed_orders", preview, payload, uniqueTradeImportStrings(warnings))
}

func (s *AIService) executeERPImportCompletedOrders(userID int64, payload erpBatchCompletedOrdersPayload) (*ERPApplyResult, error) {
	if len(payload.Orders) == 0 {
		return nil, fmt.Errorf("待导入订单列表为空")
	}
	access, err := s.tradeService.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanCreateOrders {
		return nil, fmt.Errorf("当前岗位没有创建/导入 ERP 订单的权限")
	}

	// Re-run deduplication atomically at apply time so concurrent or repeated confirmations never create duplicates.
	existingIdx, err := s.loadExistingERPOrderIndex(userID, payload.Orders)
	if err != nil {
		return nil, err
	}
	markCompletedOrderDuplicates(payload.Orders, existingIdx)

	customers, err := s.tradeService.repo.ListCustomers(userID, access.profile.CanViewAllOrders, "")
	if err != nil {
		return nil, err
	}
	customerIndex := tradeSheetCustomerIndex(customers)
	createdCustomers := map[string]int64{}

	// Optional salesperson lookup for admin/manager assigning historical orders to the sheet's salesperson.
	userByName := map[string]int64{}
	if access.profile.CanViewAllOrders && s.tradeService.userRepo != nil {
		if users, _, uErr := s.tradeService.userRepo.List(1, 500); uErr == nil {
			for _, u := range users {
				if key := strings.ToLower(strings.TrimSpace(u.Username)); key != "" {
					userByName[key] = u.ID
				}
			}
		}
	}

	createdOrderNos := make([]string, 0, len(payload.Orders))
	var lastOrderID int64
	skippedCount := 0
	failedNotes := make([]string, 0)

	for i := range payload.Orders {
		ord := &payload.Orders[i]
		if ord.Duplicate {
			skippedCount++
			continue
		}

		ownerID := userID
		if access.profile.CanViewAllOrders {
			if ord.OwnerID > 0 {
				ownerID = ord.OwnerID
			} else if key := strings.ToLower(strings.TrimSpace(ord.OwnerName)); key != "" && userByName[key] > 0 {
				ownerID = userByName[key]
			}
		}

		customerID := ord.CustomerID
		if customerID <= 0 {
			if matched := customerIndex.match(ord.Country+" "+ord.CustomerName, ord.CustomerName); matched != nil {
				customerID = matched.ID
			}
		}
		if customerID <= 0 {
			cleanName := cleanTradePartyText(ord.CustomerName)
			custKey := tradeSheetNameKey(ord.Country + cleanName)
			customerID = createdCustomers[custKey]
			if customerID == 0 {
				if candidates, findErr := s.tradeService.repo.FindCustomersByNormalizedName(ownerID, cleanName); findErr == nil {
					if existing := matchExistingOwnerCustomerByName(candidates, cleanName, ""); existing != nil {
						customerID = existing.ID
						createdCustomers[custKey] = customerID
					}
				}
			}
			if customerID == 0 {
				if !access.profile.CanCreateCustomers {
					failedNotes = append(failedNotes, fmt.Sprintf("%s %s：未找到已有客户且无建客户权限", ord.DealDate, ord.CustomerName))
					continue
				}
				customer := &model.TradeCustomer{
					OwnerID:       ownerID,
					Name:          cleanName,
					CompanyName:   "",
					Country:       ord.Country,
					Source:        "other",
					CustomerLevel: "B",
					Tags:          []string{"AI自动导入"},
					Notes:         fmt.Sprintf("AI 自动导入已完成订单时自动建档（来源：%s）", firstNonEmptyTrade(payload.SourceSheetName, "业务表格")),
				}
				if err := validateTradeCustomerLengths(customer); err != nil {
					failedNotes = append(failedNotes, fmt.Sprintf("%s %s：%v", ord.DealDate, ord.CustomerName, err))
					continue
				}
				if err := s.tradeService.repo.CreateCustomer(customer); err != nil {
					failedNotes = append(failedNotes, fmt.Sprintf("%s %s：建客户失败 %v", ord.DealDate, ord.CustomerName, err))
					continue
				}
				customerID = customer.ID
				createdCustomers[custKey] = customerID
			}
		}

		reqItems := make([]model.CreateTradeOrderItemRequest, 0, len(ord.Items))
		for _, it := range ord.Items {
			qty := it.Quantity
			if qty <= 0 {
				qty = 1
			}
			reqItems = append(reqItems, model.CreateTradeOrderItemRequest{
				SKU:              it.SKU,
				ProductName:      firstNonEmptyTrade(it.ProductName, it.SKU, "表格导入产品"),
				Specification:    it.Specification,
				Quantity:         qty,
				Unit:             firstNonEmptyTrade(it.Unit, "件"),
				SalesPrice:       math.Max(it.SalesUnitPrice, 0),
				FreightAmount:    math.Max(it.FreightAmount, 0),
				SupplierName:     it.SupplierName,
				PurchaseCurrency: firstNonEmptyTrade(it.PurchaseCurrency, "CNY"),
				PurchasePrice:    math.Max(it.PurchaseUnitPrice, 0),
			})
		}

		sourceDesc := firstNonEmptyTrade(payload.SourceSheetName, "业务表格")
		noteParts := []string{fmt.Sprintf("【AI 自动导入 · 已完成订单】来源：%s；成交日期：%s（已通过客户/日期/型号智能防重校验）", sourceDesc, ord.DealDate)}
		if strings.TrimSpace(ord.OrderRef) != "" {
			noteParts = append(noteParts, "原始单号："+strings.TrimSpace(ord.OrderRef))
		}
		if strings.TrimSpace(ord.Notes) != "" {
			noteParts = append(noteParts, "原表备注："+strings.TrimSpace(ord.Notes))
		}

		title := strings.TrimSpace(ord.Title)
		if title == "" {
			title = fmt.Sprintf("%s · %s", ord.CustomerName, firstNonEmptyTrade(ord.OrderRef, reqItems[0].SKU, reqItems[0].ProductName))
		}

		created, createErr := s.tradeService.CreateOrder(userID, &model.CreateTradeOrderRequest{
			CustomerID:       customerID,
			OwnerID:          ownerID,
			Title:            title,
			Currency:         firstNonEmptyTrade(ord.Currency, "USD"),
			Confirmed:        true,
			ExchangeRateCNY:  ord.ExchangeRateCNY,
			PaymentFeeAmount: math.Max(ord.PaymentFeeAmount, 0),
			DealDate:         ord.DealDate,
			SettlementMonth:  ord.SettlementMonth,
			ShippingAddress:  ord.ShippingAddress,
			Notes:            strings.Join(noteParts, "\n"),
			ImportKey:        ord.ImportKey,
			ImportStage:      model.TradeStageCompleted,
			Items:            reqItems,
		})
		if errors.Is(createErr, repo.ErrTradeOrderAlreadyImported) {
			skippedCount++
			continue
		}
		if createErr != nil {
			failedNotes = append(failedNotes, fmt.Sprintf("%s %s：%v", ord.DealDate, ord.CustomerName, createErr))
			continue
		}

		if len(ord.TrackingNumbers) > 0 || ord.ActualFreightCNY > 0 {
			rowProxy := model.TradeOrderSheetRow{TrackingNumbers: ord.TrackingNumbers}
			if parcels := tradeSheetParcels(rowProxy, math.Max(ord.ActualFreightCNY, 0)); len(parcels) > 0 {
				_ = s.tradeService.repo.ReplaceParcels(created.ID, parcels, tradeParcelSummary(parcels))
			}
		}
		s.tradeService.notifyOrderUpdated(created.ID)
		createdOrderNos = append(createdOrderNos, created.OrderNo)
		lastOrderID = created.ID
	}

	if len(createdOrderNos) == 0 && len(failedNotes) > 0 {
		return nil, fmt.Errorf("AI 批量导入未成功创建订单：%s", strings.Join(failedNotes, "；"))
	}

	msg := fmt.Sprintf("AI 自动导入已完成：成功写入 %d 笔【已完成】订单（已标注 AI 自动导入），自动跳过 %d 笔重复订单。", len(createdOrderNos), skippedCount)
	if len(createdOrderNos) > 0 {
		shown := createdOrderNos
		if len(shown) > 8 {
			shown = shown[:8]
		}
		msg += fmt.Sprintf("\n新建订单号：%s", strings.Join(shown, "、"))
		if len(createdOrderNos) > 8 {
			msg += fmt.Sprintf(" 等 %d 笔", len(createdOrderNos))
		}
	}
	if len(failedNotes) > 0 {
		msg += "\n部分行未写入：" + strings.Join(failedNotes, "；")
	}
	return &ERPApplyResult{
		ActionKind:       "import_completed_orders",
		Message:          msg,
		NextStep:         "所有新建订单已自动标记为「已完成」与「AI 自动导入」，老板面板（经营利润报表）中的业务员本月利润与订单型号明细已实时同步。",
		OrderID:          lastOrderID,
		ResourcesChanged: len(createdOrderNos) > 0,
	}, nil
}

func optionalAISheetInt(args map[string]any, key string) (int, bool) {
	if args == nil {
		return 0, false
	}
	raw, exists := args[key]
	if !exists || raw == nil {
		return 0, false
	}
	switch v := raw.(type) {
	case int:
		return v, true
	case int64:
		return int(v), true
	case float64:
		return int(v), true
	case json.Number:
		if parsed, err := v.Int64(); err == nil {
			return int(parsed), true
		}
	}
	return 0, false
}

func optionalAISheetFloat(args map[string]any, key string) float64 {
	if args == nil {
		return 0
	}
	raw, exists := args[key]
	if !exists || raw == nil {
		return 0
	}
	switch v := raw.(type) {
	case float64:
		return v
	case float32:
		return float64(v)
	case int:
		return float64(v)
	case int64:
		return float64(v)
	case json.Number:
		parsed, _ := v.Float64()
		return parsed
	case string:
		parsed, _ := parseTradeSheetAmount(v)
		return parsed
	}
	return 0
}
