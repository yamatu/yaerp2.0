package service

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"yaerp/internal/model"
	"yaerp/internal/repo"
)

var (
	ErrTradeQuoteSheetDenied       = errors.New("当前岗位无权访问关联报价表")
	quoteSheetYearPattern          = regexp.MustCompile(`(20[1-4][0-9])`)
	quoteSheetNumberPattern        = regexp.MustCompile(`([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)`)
	quoteSheetSignedNumberPattern  = regexp.MustCompile(`(-?[0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)`)
)

type tradeQuoteSheetCache struct {
	mu      sync.RWMutex
	entries map[int64]*cachedQuoteSheetIndex
	shards  [64]sync.Mutex
	writeShards [64]sync.Mutex
}

func (c *tradeQuoteSheetCache) writeLockForSheet(sheetID int64) *sync.Mutex {
	return &c.writeShards[uint64(sheetID)%uint64(len(c.writeShards))]
}

type cachedQuoteSheetIndex struct {
	signature        string
	sheetUpdatedAt   time.Time
	bindingUpdatedAt time.Time
	detectedHeader   int
	headers          []model.TradeQuoteSheetHeaderCol
	resolvedMap      model.TradeQuoteSheetColumnMap
	totalSheetRows   int
	rows             []quoteSheetIndexedRow
	exactByNorm      map[string][]int
}

type quoteSheetIndexedRow struct {
	match          model.TradeQuoteSheetMatch
	skuLower       string
	skuNorm        string
	supplierLower  string
	notesLower     string
	customerLower  string
	dateSortKey    string // YYYY-MM-DD for lexicographical sort
	bindingPrio    int
}

type quoteSheetSourceMeta struct {
	bindingID        int64
	bindingLabel     string
	bindingPriority  int
	workbookID       int64
	workbookName     string
	sheetID          int64
	sheetName        string
	supplierCurrency string
	salesCurrency    string
	defaultYear      int
}

type quoteSheetAccessScope struct {
	canManageBindings      bool
	canBrowseFullSheet     bool
	requireSpecificSKU     bool
	canViewSupplierPricing bool
	canViewSupplierDetails bool
	canViewCustomerPricing bool
	allowSalesCostRef      bool
	canViewProfit          bool
	canViewCustomerName    bool
	canViewNotes           bool
	salesOnly              bool
}

const quoteSheetMinSpecificSKUChars = 3
const quoteSheetNonAdminMaxResults = 12

func resolveQuoteSheetAccessScope(profile model.TradeAccessProfile) (quoteSheetAccessScope, error) {
	if profile.CanViewAllOrders {
		return quoteSheetAccessScope{
			canManageBindings:      true,
			canBrowseFullSheet:     true,
			requireSpecificSKU:     false,
			canViewSupplierPricing: true,
			canViewSupplierDetails: true,
			canViewCustomerPricing: true,
			allowSalesCostRef:      true,
			canViewProfit:          true,
			canViewCustomerName:    true,
			canViewNotes:           true,
		}, nil
	}
	if profile.CanViewSupplierPricing {
		// Procurement: targeted SKU lookup ONLY (cannot browse/dump the master sheet,
		// and never sees boss historical selling price / customer / profit from master sheet).
		return quoteSheetAccessScope{
			canManageBindings:      false,
			canBrowseFullSheet:     false,
			requireSpecificSKU:     true,
			canViewSupplierPricing: true,
			canViewSupplierDetails: true,
			canViewCustomerPricing: false,
			allowSalesCostRef:      false,
			canViewProfit:          false,
			canViewCustomerName:    false,
			canViewNotes:           true,
		}, nil
	}
	if profile.CanViewCustomerPricing {
		// Salesperson: targeted SKU lookup ONLY (cannot browse/dump the master sheet,
		// NEVER sees supplier cost, supplier name, website name, Taobao link,
		// customer names, notes, exchange rate, markup, or profit).
		return quoteSheetAccessScope{
			canManageBindings:      false,
			canBrowseFullSheet:     false,
			requireSpecificSKU:     true,
			canViewSupplierPricing: false,
			canViewSupplierDetails: false,
			canViewCustomerPricing: true,
			allowSalesCostRef:      false,
			canViewProfit:          false,
			canViewCustomerName:    false,
			canViewNotes:           false,
			salesOnly:              true,
		}, nil
	}
	return quoteSheetAccessScope{}, ErrTradeQuoteSheetDenied
}

func (c *tradeQuoteSheetCache) get(cacheKey int64, signature string, sheetUpdatedAt, bindingUpdatedAt time.Time) *cachedQuoteSheetIndex {
	c.mu.RLock()
	defer c.mu.RUnlock()
	if c.entries == nil {
		return nil
	}
	entry := c.entries[cacheKey]
	if entry == nil {
		return nil
	}
	if entry.signature != signature || !entry.sheetUpdatedAt.Equal(sheetUpdatedAt) || !entry.bindingUpdatedAt.Equal(bindingUpdatedAt) {
		return nil
	}
	return entry
}

func (c *tradeQuoteSheetCache) set(cacheKey int64, entry *cachedQuoteSheetIndex) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.entries == nil {
		c.entries = make(map[int64]*cachedQuoteSheetIndex)
	}
	c.entries[cacheKey] = entry
}

func (c *tradeQuoteSheetCache) invalidate(cacheKey int64) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.entries != nil {
		delete(c.entries, cacheKey)
	}
}

func (c *tradeQuoteSheetCache) lockForKey(cacheKey int64) *sync.Mutex {
	return &c.shards[uint64(cacheKey)%uint64(len(c.shards))]
}

func quoteSheetBindingSignature(b *model.TradeQuoteSheetBinding) string {
	colBytes, _ := json.Marshal(b.ColumnMap)
	return fmt.Sprintf("hr=%d|cm=%s|sc=%s|slc=%s|lbl=%s|p=%d",
		b.HeaderRow, string(colBytes), b.SupplierCurrency, b.SalesCurrency, b.Label, b.Priority)
}

func normalizeQuoteCurrency(raw, fallback string) string {
	c := strings.ToUpper(strings.TrimSpace(raw))
	if tradeCurrencyCodePattern.MatchString(c) {
		return c
	}
	return fallback
}

func quoteSheetColLabel(col int) string {
	if col < 0 {
		return ""
	}
	var parts []byte
	n := col + 1
	for n > 0 {
		n--
		parts = append(parts, byte('A'+(n%26)))
		n /= 26
	}
	for i, j := 0, len(parts)-1; i < j; i, j = i+1, j-1 {
		parts[i], parts[j] = parts[j], parts[i]
	}
	return string(parts)
}

func normalizeQuoteSKU(raw string) string {
	var b strings.Builder
	b.Grow(len(raw))
	for _, r := range strings.ToUpper(strings.TrimSpace(raw)) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func extractYearHint(names ...string) int {
	for _, name := range names {
		if m := quoteSheetYearPattern.FindStringSubmatch(name); len(m) >= 2 {
			if y, err := strconv.Atoi(m[1]); err == nil && y >= 2015 && y <= 2040 {
				return y
			}
		}
	}
	return time.Now().Year()
}

func roundQuotePrice(v float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) || v <= 0 {
		return 0
	}
	if v < 1 {
		return math.Round(v*10000) / 10000
	}
	return math.Round(v*100) / 100
}

func parseQuoteSheetPrice(raw string) (float64, string, bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || trimmed == "-" || trimmed == "/" || strings.EqualFold(trimmed, "n/a") {
		return 0, "", false
	}
	cleaned := strings.NewReplacer(
		"¥", "", "￥", "", "$", "", "€", "", "£", "",
		"RMB", "", "rmb", "", "CNY", "", "cny", "", "USD", "", "usd", "", "EUR", "", "eur", "",
		",", "", " ", "", "\u00a0", "",
	).Replace(trimmed)
	// Reject explicitly negative or accounting-parenthesized amounts so we never
	// silently strip the minus sign and turn a loss/credit into a positive price.
	if strings.HasPrefix(cleaned, "-") || (strings.HasPrefix(cleaned, "(") && strings.HasSuffix(cleaned, ")")) {
		return 0, trimmed, false
	}
	if v, err := strconv.ParseFloat(cleaned, 64); err == nil && !math.IsNaN(v) && !math.IsInf(v, 0) && v > 0 {
		return roundQuotePrice(v), trimmed, true
	}
	if m := quoteSheetNumberPattern.FindStringSubmatch(trimmed); len(m) >= 2 {
		numStr := strings.ReplaceAll(m[1], ",", "")
		if v, err := strconv.ParseFloat(numStr, 64); err == nil && !math.IsNaN(v) && !math.IsInf(v, 0) && v > 0 {
			return roundQuotePrice(v), trimmed, true
		}
	}
	return 0, trimmed, false
}

// parseQuoteSheetSignedNumber parses signed amounts such as historical profits/losses
// (e.g. "-15.50", "-¥120", "($15.50)") without corrupting negative values into positive ones.
func parseQuoteSheetSignedNumber(raw string) (float64, bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || trimmed == "-" || trimmed == "/" || strings.EqualFold(trimmed, "n/a") {
		return 0, false
	}
	cleaned := strings.NewReplacer(
		"¥", "", "￥", "", "$", "", "€", "", "£", "",
		"RMB", "", "rmb", "", "CNY", "", "cny", "", "USD", "", "usd", "", "EUR", "", "eur", "",
		",", "", " ", "", "\u00a0", "",
	).Replace(trimmed)
	negParen := strings.HasPrefix(cleaned, "(") && strings.HasSuffix(cleaned, ")")
	if negParen {
		cleaned = strings.TrimSuffix(strings.TrimPrefix(cleaned, "("), ")")
	}
	if v, err := strconv.ParseFloat(cleaned, 64); err == nil && !math.IsNaN(v) && !math.IsInf(v, 0) {
		if negParen && v > 0 {
			v = -v
		}
		return math.Round(v*100) / 100, true
	}
	if m := quoteSheetSignedNumberPattern.FindStringSubmatch(cleaned); len(m) >= 2 {
		if v, err := strconv.ParseFloat(m[1], 64); err == nil && !math.IsNaN(v) && !math.IsInf(v, 0) {
			if negParen && v > 0 {
				v = -v
			}
			return math.Round(v*100) / 100, true
		}
	}
	return 0, false
}

func parseQuoteSheetDate(raw string, defaultYear int) (display string, sortKey string) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", ""
	}
	// Excel serial date (e.g. "46046" -> 2026-01-24)
	if f, err := strconv.ParseFloat(trimmed, 64); err == nil && !math.IsNaN(f) && !math.IsInf(f, 0) {
		days := int(math.Floor(f))
		if days >= 30000 && days <= 70000 {
			dt := time.Date(1899, 12, 30, 0, 0, 0, 0, time.UTC).AddDate(0, 0, days)
			s := dt.Format("2006-01-02")
			return s, s
		}
	}
	norm := strings.NewReplacer("年", "-", "月", "-", "日", "", ".", "-", "/", "-").Replace(trimmed)
	norm = strings.Trim(norm, "- ")
	if idx := strings.IndexAny(norm, " T"); idx > 0 {
		norm = norm[:idx]
	}
	parts := strings.Split(norm, "-")
	if len(parts) == 3 {
		y, errY := strconv.Atoi(strings.TrimSpace(parts[0]))
		m, errM := strconv.Atoi(strings.TrimSpace(parts[1]))
		d, errD := strconv.Atoi(strings.TrimSpace(parts[2]))
		if errY == nil && errM == nil && errD == nil {
			if y >= 20 && y <= 49 {
				y += 2000
			}
			if y >= 2000 && y <= 2099 && m >= 1 && m <= 12 && d >= 1 && d <= 31 {
				s := fmt.Sprintf("%04d-%02d-%02d", y, m, d)
				return s, s
			}
		}
	}
	if len(parts) == 2 && defaultYear >= 2000 && defaultYear <= 2099 {
		m, errM := strconv.Atoi(strings.TrimSpace(parts[0]))
		d, errD := strconv.Atoi(strings.TrimSpace(parts[1]))
		if errM == nil && errD == nil && m >= 1 && m <= 12 && d >= 1 && d <= 31 {
			s := fmt.Sprintf("%04d-%02d-%02d", defaultYear, m, d)
			return s, s
		}
	}
	return trimmed, ""
}

func extractUniverCellString(raw json.RawMessage) string {
	text, _ := extractUniverCellStringAndLink(raw)
	return text
}

func extractUniverCellStringAndLink(raw json.RawMessage) (string, string) {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" || trimmed == "null" {
		return "", ""
	}
	if trimmed[0] != '{' {
		var scalar any
		if err := json.Unmarshal(raw, &scalar); err == nil {
			text := formatQuoteCellAny(scalar)
			return text, extractSafeURLFromText(text)
		}
		return "", ""
	}
	var cellMap map[string]any
	if err := json.Unmarshal(raw, &cellMap); err != nil || cellMap == nil {
		return "", ""
	}

	var linkURL string
	var linkText string
	if hl := extractCellHyperlink(cellMap); hl != nil {
		linkURL = sanitizeSupplierLinkOrEmpty(hl.URL)
		linkText = strings.TrimSpace(hl.Text)
	}

	var text string
	if v, ok := cellMap["v"]; ok && v != nil {
		if s := formatQuoteCellAny(v); s != "" {
			text = s
		}
	}
	if text == "" {
		if rawDoc, ok := cellMap["p"].(map[string]any); ok && rawDoc != nil {
			if body, ok := rawDoc["body"].(map[string]any); ok && body != nil {
				if ds, ok := body["dataStream"].(string); ok {
					ds = strings.TrimSpace(strings.TrimRight(ds, "\r\n"))
					if ds != "" {
						text = ds
					}
				}
			}
		}
	}
	if text == "" && linkText != "" {
		text = linkText
	}
	if linkURL == "" && text != "" {
		linkURL = extractSafeURLFromText(text)
	}
	if text == "" && linkURL != "" {
		text = linkURL
	}
	return text, linkURL
}

func formatQuoteCellAny(v any) string {
	switch val := v.(type) {
	case nil:
		return ""
	case string:
		return strings.TrimSpace(val)
	case float64:
		if math.IsNaN(val) || math.IsInf(val, 0) {
			return ""
		}
		if math.Trunc(val) == val {
			return strconv.FormatInt(int64(val), 10)
		}
		return strconv.FormatFloat(val, 'f', -1, 64)
	case bool:
		if val {
			return "true"
		}
		return "false"
	default:
		return strings.TrimSpace(fmt.Sprintf("%v", val))
	}
}

type univerMergeRange struct {
	StartRow    int `json:"startRow"`
	EndRow      int `json:"endRow"`
	StartColumn int `json:"startColumn"`
	EndColumn   int `json:"endColumn"`
}

func parseQuoteSheetGridFromRaw(src *repo.QuoteSheetRawSource) (map[int]map[int]string, map[int]map[int]string, []univerMergeRange, int, int) {
	grid := make(map[int]map[int]string)
	links := make(map[int]map[int]string)
	var merges []univerMergeRange
	maxRow := -1
	maxCol := -1

	if src == nil {
		return grid, links, merges, maxRow, maxCol
	}

	if src.HasUniver && len(src.CellData) > 0 {
		var rawRows map[string]map[string]json.RawMessage
		if err := json.Unmarshal(src.CellData, &rawRows); err == nil {
			for rk, cols := range rawRows {
				rIdx, err := strconv.Atoi(rk)
				if err != nil || rIdx < 0 {
					continue
				}
				for ck, cellRaw := range cols {
					cIdx, err := strconv.Atoi(ck)
					if err != nil || cIdx < 0 {
						continue
					}
					val, linkURL := extractUniverCellStringAndLink(cellRaw)
					if val == "" && linkURL == "" {
						continue
					}
					if val != "" {
						if grid[rIdx] == nil {
							grid[rIdx] = make(map[int]string)
						}
						grid[rIdx][cIdx] = val
					}
					if linkURL != "" {
						if links[rIdx] == nil {
							links[rIdx] = make(map[int]string)
						}
						links[rIdx][cIdx] = linkURL
					}
					if rIdx > maxRow {
						maxRow = rIdx
					}
					if cIdx > maxCol {
						maxCol = cIdx
					}
				}
			}
		}
		if len(src.MergeData) > 0 {
			_ = json.Unmarshal(src.MergeData, &merges)
		}
		return grid, links, merges, maxRow, maxCol
	}

	// Fallback for legacy sheets without Univer snapshot
	var colDefs []struct {
		Key   string `json:"key"`
		Title string `json:"title"`
		Name  string `json:"name"`
	}
	if len(src.Columns) > 0 {
		_ = json.Unmarshal(src.Columns, &colDefs)
	}
	keyToIdx := make(map[string]int, len(colDefs))
	if len(colDefs) > 0 {
		grid[0] = make(map[int]string, len(colDefs))
		for idx, c := range colDefs {
			keyToIdx[c.Key] = idx
			title := firstNonEmptyTrade(strings.TrimSpace(c.Title), strings.TrimSpace(c.Name), strings.TrimSpace(c.Key))
			if title != "" {
				grid[0][idx] = title
			}
			if idx > maxCol {
				maxCol = idx
			}
		}
		maxRow = 0
	}
	for _, lr := range src.LegacyRows {
		var data map[string]any
		if err := json.Unmarshal(lr.Data, &data); err != nil || len(data) == 0 {
			continue
		}
		rIdx := lr.RowIndex + 1
		if grid[rIdx] == nil {
			grid[rIdx] = make(map[int]string)
		}
		for k, v := range data {
			cIdx, ok := keyToIdx[k]
			if !ok {
				if parsedIdx, err := strconv.Atoi(k); err == nil && parsedIdx >= 0 {
					cIdx = parsedIdx
				} else {
					cIdx = len(keyToIdx)
					keyToIdx[k] = cIdx
					if grid[0] == nil {
						grid[0] = make(map[int]string)
					}
					grid[0][cIdx] = k
				}
			}
			s := formatQuoteCellAny(v)
			if s == "" {
				continue
			}
			grid[rIdx][cIdx] = s
			if u := extractSafeURLFromText(s); u != "" {
				if links[rIdx] == nil {
					links[rIdx] = make(map[int]string)
				}
				links[rIdx][cIdx] = u
			}
			if rIdx > maxRow {
				maxRow = rIdx
			}
			if cIdx > maxCol {
				maxCol = cIdx
			}
		}
	}
	return grid, links, merges, maxRow, maxCol
}

func matchQuoteHeaderField(rawTitle string) (field string, score int) {
	t := strings.ToLower(strings.TrimSpace(rawTitle))
	if t == "" {
		return "", 0
	}
	compact := strings.NewReplacer(" ", "", "\t", "", "\n", "", "\r", "", "（", "(", "）", ")", "：", ":").Replace(t)

	// 1. SKU / Part Number
	switch compact {
	case "型号", "产品型号", "料号", "商品型号", "货号", "sku", "partnumber", "partno", "p/n", "pn", "model", "modelno", "itemcode":
		return "sku", 100
	}
	if strings.Contains(compact, "型号") || strings.Contains(compact, "料号") || strings.Contains(compact, "sku") || strings.Contains(compact, "partnumber") || strings.Contains(compact, "partno") {
		if !strings.Contains(compact, "备注") {
			return "sku", 80
		}
	}

	// 2. Supplier Price (MUST check before sales_price because "供应商报价" contains "报价")
	switch compact {
	case "供应商报价", "采购报价", "采购价", "采购单价", "进价", "拿货价", "成本价", "供应商单价", "供应商价格", "supplierprice", "purchaseprice", "unitcost", "cost":
		return "supplier_price", 100
	}
	if (strings.Contains(compact, "供应商") || strings.Contains(compact, "采购") || strings.Contains(compact, "拿货") || strings.Contains(compact, "进价") || strings.Contains(compact, "成本")) &&
		(strings.Contains(compact, "报价") || strings.Contains(compact, "单价") || strings.Contains(compact, "价格") || strings.Contains(compact, "价") || strings.Contains(compact, "price") || strings.Contains(compact, "cost")) {
		return "supplier_price", 85
	}

	// 2.5 Supplier Link / Product URL (check before supplier_name!)
	switch compact {
	case "供应商链接", "商品链接", "采购链接", "物品链接", "货源链接", "产品链接", "链接", "url", "link", "supplierlink", "productlink", "itemlink":
		return "supplier_link", 100
	}
	if (strings.Contains(compact, "链接") || strings.Contains(compact, "网址") || strings.Contains(compact, "url") || strings.Contains(compact, "link")) &&
		!strings.Contains(compact, "客户") {
		return "supplier_link", 85
	}

	// 2.6 Supplier Website / Platform Name (check before supplier_name!)
	switch compact {
	case "供应商网站", "供应商网站名称", "网站名称", "采购网站", "货源网站", "采购平台", "货源平台", "平台名称", "平台", "website", "websitename", "supplierwebsite", "platform":
		return "supplier_website_name", 100
	}
	if (strings.Contains(compact, "网站") || strings.Contains(compact, "平台") || strings.Contains(compact, "website") || strings.Contains(compact, "platform")) &&
		!strings.Contains(compact, "客户") {
		return "supplier_website_name", 85
	}

	// 3. Supplier Name (after supplier_price, supplier_link, and supplier_website_name)
	switch compact {
	case "供应商名字", "供应商名称", "供应商", "货源", "厂家", "供货商", "supplier", "suppliername", "vendor", "vendorname":
		return "supplier_name", 100
	}
	if (strings.Contains(compact, "供应商") || strings.Contains(compact, "供货商") || strings.Contains(compact, "货源") || strings.Contains(compact, "vendor") || strings.Contains(compact, "supplier")) &&
		!strings.Contains(compact, "价") && !strings.Contains(compact, "金额") && !strings.Contains(compact, "币") && !strings.Contains(compact, "price") && !strings.Contains(compact, "链接") && !strings.Contains(compact, "link") && !strings.Contains(compact, "网站") && !strings.Contains(compact, "website") {
		return "supplier_name", 85
	}

	// 4. Sales Price / Customer Quote Price
	switch compact {
	case "报价", "对客报价", "客户报价", "销售价", "销售单价", "售价", "成交价", "卖价", "quotedunitprice(usd)", "quotedunitprice", "salesprice", "sellingprice", "unitprice", "quoteprice":
		return "sales_price", 100
	}
	if (strings.Contains(compact, "对客") || strings.Contains(compact, "售价") || strings.Contains(compact, "卖价") || strings.Contains(compact, "销售") || strings.Contains(compact, "quoted") || strings.Contains(compact, "selling")) &&
		(strings.Contains(compact, "价") || strings.Contains(compact, "price")) {
		return "sales_price", 80
	}
	if strings.Contains(compact, "报价") && !strings.Contains(compact, "日期") && !strings.Contains(compact, "单号") && !strings.Contains(compact, "状态") {
		return "sales_price", 70
	}

	// 5. Quote Date vs Order Date
	switch compact {
	case "询价日期", "报价日期", "日期", "时间", "inquired_at", "quotedate", "inquirydate", "date":
		return "quote_date", 100
	case "下单日期", "成交日期", "orderdate", "dealdate":
		return "order_date", 95
	}
	if strings.Contains(compact, "询价") && (strings.Contains(compact, "日期") || strings.Contains(compact, "时间")) {
		return "quote_date", 90
	}
	if strings.Contains(compact, "下单") && strings.Contains(compact, "日期") {
		return "order_date", 90
	}
	if (strings.Contains(compact, "日期") || compact == "date") && !strings.Contains(compact, "发货") && !strings.Contains(compact, "交期") && !strings.Contains(compact, "有效") {
		return "quote_date", 75
	}

	// 6. Customer Name
	switch compact {
	case "客户", "客户名称", "客户名字", "买家", "customer", "customername", "client":
		return "customer_name", 100
	}
	if (strings.Contains(compact, "客户") || strings.Contains(compact, "client") || strings.Contains(compact, "customer")) &&
		!strings.Contains(compact, "价") && !strings.Contains(compact, "地址") && !strings.Contains(compact, "反馈") {
		return "customer_name", 80
	}

	// 7. Quantity
	switch compact {
	case "物品数量", "数量", "采购数量", "询价数量", "qty", "quantity", "qtyrequested":
		return "quantity", 95
	}
	if strings.Contains(compact, "数量") || strings.Contains(compact, "qty") {
		return "quantity", 75
	}

	// 8. Notes / Condition
	switch compact {
	case "备注", "说明", "商品备注", "报价备注", "notes", "note", "remark", "remarks", "itemcondition", "condition":
		return "notes", 95
	}
	if strings.Contains(compact, "备注") || strings.Contains(compact, "remark") || strings.Contains(compact, "condition") {
		return "notes", 75
	}

	// 9. Markup Percent vs Profit (check markup_percent before profit)
	switch compact {
	case "加价率", "加价比例", "加价%", "加价(%)", "利润率", "利润%", "markup", "markup%", "markuppercent":
		return "markup_percent", 95
	}
	if strings.Contains(compact, "加价") || strings.Contains(compact, "markup") {
		return "markup_percent", 85
	}

	// 9.5 Exchange Rate
	switch compact {
	case "汇率", "本月汇率", "结汇汇率", "报价汇率", "exchangerate", "rate", "fxrate":
		return "exchange_rate", 95
	}
	if strings.Contains(compact, "汇率") || strings.Contains(compact, "exchangerate") {
		return "exchange_rate", 85
	}

	// 10. Profit
	switch compact {
	case "利润", "毛利", "净利润", "单件利润", "综合利润", "总利润", "profit", "margin":
		return "profit", 90
	}
	if strings.Contains(compact, "利润") || strings.Contains(compact, "profit") {
		return "profit", 70
	}

	// 11. Weight
	if strings.Contains(compact, "重量") || strings.Contains(compact, "weight") || compact == "kg" || strings.Contains(compact, "(kg)") {
		return "weight_kg", 80
	}

	// 12. Lead Time
	switch compact {
	case "交期", "货期", "交货期", "交期(天)", "交期天", "leadtime", "leadtimedays":
		return "lead_time", 90
	}
	if strings.Contains(compact, "交期") || strings.Contains(compact, "货期") || strings.Contains(compact, "leadtime") {
		return "lead_time", 80
	}

	// 13. Quote Round
	switch compact {
	case "轮次", "报价轮次", "第几轮", "round", "roundno", "quoteround":
		return "quote_round", 90
	}
	if strings.Contains(compact, "轮次") {
		return "quote_round", 80
	}

	// 14. Order Status
	if strings.Contains(compact, "下单情况") || strings.Contains(compact, "成交情况") || strings.Contains(compact, "状态") || compact == "status" {
		return "order_status", 75
	}

	return "", 0
}

func detectQuoteHeaderAndColumns(
	grid map[int]map[int]string,
	maxRow int,
	manualHeaderRow int,
	manualMap model.TradeQuoteSheetColumnMap,
) (int, []model.TradeQuoteSheetHeaderCol, model.TradeQuoteSheetColumnMap) {
	headerRow := manualHeaderRow
	if headerRow < 0 {
		scanLimit := maxRow
		if scanLimit > 15 {
			scanLimit = 15
		}
		bestRow := 0
		bestScore := -1
		for r := 0; r <= scanLimit; r++ {
			rowCells := grid[r]
			if len(rowCells) == 0 {
				continue
			}
			matchedFields := make(map[string]int)
			for _, cellVal := range rowCells {
				field, score := matchQuoteHeaderField(cellVal)
				if field != "" && score > matchedFields[field] {
					matchedFields[field] = score
				}
			}
			totalScore := 0
			for _, sc := range matchedFields {
				totalScore += sc
			}
			// Strongly prefer rows that identify SKU + at least one price/supplier column
			if matchedFields["sku"] > 0 {
				totalScore += 150
			}
			if matchedFields["supplier_price"] > 0 {
				totalScore += 120
			}
			if matchedFields["supplier_name"] > 0 {
				totalScore += 80
			}
			if totalScore > bestScore {
				bestScore = totalScore
				bestRow = r
			}
		}
		headerRow = bestRow
	}

	rowCells := grid[headerRow]
	colIndices := make([]int, 0, len(rowCells))
	for c := range rowCells {
		colIndices = append(colIndices, c)
	}
	sort.Ints(colIndices)

	headers := make([]model.TradeQuoteSheetHeaderCol, 0, len(colIndices))
	bestFieldCol := make(map[string]int)
	bestFieldScore := make(map[string]int)
	for _, c := range colIndices {
		title := strings.TrimSpace(rowCells[c])
		if title == "" {
			continue
		}
		headers = append(headers, model.TradeQuoteSheetHeaderCol{
			ColIndex: c,
			ColLabel: quoteSheetColLabel(c),
			Title:    title,
		})
		field, score := matchQuoteHeaderField(title)
		if field != "" && score > bestFieldScore[field] {
			bestFieldScore[field] = score
			bestFieldCol[field] = c
		}
	}

	pick := func(manual *int, field string) *int {
		if manual != nil {
			if *manual < 0 {
				return nil
			}
			v := *manual
			return &v
		}
		if col, ok := bestFieldCol[field]; ok {
			v := col
			return &v
		}
		return nil
	}

	resolved := model.TradeQuoteSheetColumnMap{
		SKU:           pick(manualMap.SKU, "sku"),
		SupplierPrice: pick(manualMap.SupplierPrice, "supplier_price"),
		SalesPrice:    pick(manualMap.SalesPrice, "sales_price"),
		SupplierName:        pick(manualMap.SupplierName, "supplier_name"),
		SupplierWebsiteName: pick(manualMap.SupplierWebsiteName, "supplier_website_name"),
		SupplierLink:        pick(manualMap.SupplierLink, "supplier_link"),
		QuoteDate:     pick(manualMap.QuoteDate, "quote_date"),
		OrderDate:     pick(manualMap.OrderDate, "order_date"),
		CustomerName:  pick(manualMap.CustomerName, "customer_name"),
		Quantity:      pick(manualMap.Quantity, "quantity"),
		Notes:         pick(manualMap.Notes, "notes"),
		Profit:        pick(manualMap.Profit, "profit"),
		WeightKG:      pick(manualMap.WeightKG, "weight_kg"),
		OrderStatus:   pick(manualMap.OrderStatus, "order_status"),
		ExchangeRate:  pick(manualMap.ExchangeRate, "exchange_rate"),
		MarkupPercent: pick(manualMap.MarkupPercent, "markup_percent"),
		LeadTime:      pick(manualMap.LeadTime, "lead_time"),
		QuoteRound:    pick(manualMap.QuoteRound, "quote_round"),
	}

	return headerRow, headers, resolved
}

func applyVerticalMergeLookup(grid map[int]map[int]string, merges []univerMergeRange, colPtr *int) map[int]string {
	if colPtr == nil || len(merges) == 0 {
		return nil
	}
	col := *colPtr
	out := make(map[int]string)
	for _, m := range merges {
		if col < m.StartColumn || col > m.EndColumn || m.EndRow <= m.StartRow {
			continue
		}
		baseVal := strings.TrimSpace(grid[m.StartRow][m.StartColumn])
		if baseVal == "" {
			continue
		}
		for r := m.StartRow + 1; r <= m.EndRow; r++ {
			if strings.TrimSpace(grid[r][col]) == "" {
				out[r] = baseVal
			}
		}
	}
	return out
}

func extractQuoteSheetRows(
	grid map[int]map[int]string,
	links map[int]map[int]string,
	merges []univerMergeRange,
	maxRow int,
	headerRow int,
	colMap model.TradeQuoteSheetColumnMap,
	meta quoteSheetSourceMeta,
) []quoteSheetIndexedRow {
	if colMap.SKU == nil || maxRow <= headerRow {
		return nil
	}
	skuCol := *colMap.SKU
	mergedDates := applyVerticalMergeLookup(grid, merges, colMap.QuoteDate)
	mergedCustomers := applyVerticalMergeLookup(grid, merges, colMap.CustomerName)

	cellAt := func(rowCells map[int]string, col *int) string {
		if col == nil || rowCells == nil {
			return ""
		}
		return strings.TrimSpace(rowCells[*col])
	}
	linkAt := func(rowLinks map[int]string, col *int) string {
		if col == nil || rowLinks == nil {
			return ""
		}
		return strings.TrimSpace(rowLinks[*col])
	}

	rows := make([]quoteSheetIndexedRow, 0, maxRow-headerRow)
	lastDateDisplay := ""
	lastDateSort := ""
	lastCustomer := ""
	lastYear := meta.defaultYear
	blankStreak := 0

	for r := headerRow + 1; r <= maxRow; r++ {
		rowCells := grid[r]
		if len(rowCells) == 0 {
			blankStreak++
			lastCustomer = ""
			continue
		}

		// Update carry-forward date/customer even if date sits on a header/group row
		rawDate := cellAt(rowCells, colMap.QuoteDate)
		if rawDate == "" && mergedDates != nil {
			rawDate = mergedDates[r]
		}
		rawOrderDate := cellAt(rowCells, colMap.OrderDate)
		rawCustomer := cellAt(rowCells, colMap.CustomerName)
		if rawCustomer == "" && mergedCustomers != nil {
			rawCustomer = mergedCustomers[r]
		}

		dateDisplay, dateSort := parseQuoteSheetDate(rawDate, lastYear)
		dateInherited := false
		if dateDisplay != "" {
			lastDateDisplay = dateDisplay
			lastDateSort = dateSort
			if len(dateSort) >= 4 {
				if y, err := strconv.Atoi(dateSort[:4]); err == nil && y >= 2000 {
					lastYear = y
				}
			}
		} else if rawOrderDate != "" {
			odDisp, odSort := parseQuoteSheetDate(rawOrderDate, lastYear)
			if odDisp != "" {
				dateDisplay = odDisp
				dateSort = odSort
			}
		} else if lastDateDisplay != "" && blankStreak <= 3 {
			dateDisplay = lastDateDisplay
			dateSort = lastDateSort
			dateInherited = true
		}

		customer := rawCustomer
		if customer != "" {
			lastCustomer = customer
		} else if lastCustomer != "" && blankStreak == 0 {
			customer = lastCustomer
		}

		blankStreak = 0

		sku := strings.TrimSpace(rowCells[skuCol])
		if sku == "" {
			continue
		}
		// Skip repeated header rows embedded inside long sheets
		if field, sc := matchQuoteHeaderField(sku); field == "sku" && sc >= 90 {
			continue
		}

		rawSupPrice := cellAt(rowCells, colMap.SupplierPrice)
		supPrice, supPriceRaw, hasSupPrice := parseQuoteSheetPrice(rawSupPrice)
		rawSalesPrice := cellAt(rowCells, colMap.SalesPrice)
		salesPrice, salesPriceRaw, hasSalesPrice := parseQuoteSheetPrice(rawSalesPrice)

		supplierName := cellAt(rowCells, colMap.SupplierName)
		supplierWebsiteName := cellAt(rowCells, colMap.SupplierWebsiteName)
		rowLinks := links[r]
		supplierLink := firstNonEmptyTrade(
			linkAt(rowLinks, colMap.SupplierLink),
			extractSafeURLFromText(cellAt(rowCells, colMap.SupplierLink)),
			linkAt(rowLinks, colMap.SupplierName),
			extractSafeURLFromText(supplierName),
			linkAt(rowLinks, colMap.SKU),
		)
		qty := cellAt(rowCells, colMap.Quantity)
		notes := cellAt(rowCells, colMap.Notes)
		profit := cellAt(rowCells, colMap.Profit)
		if pf, ok := parseQuoteSheetSignedNumber(profit); ok {
			profit = strconv.FormatFloat(pf, 'f', -1, 64)
		}
		weightKG := cellAt(rowCells, colMap.WeightKG)
		exchangeRate := cellAt(rowCells, colMap.ExchangeRate)
		markupPercent := cellAt(rowCells, colMap.MarkupPercent)
		leadTime := cellAt(rowCells, colMap.LeadTime)
		quoteRound := cellAt(rowCells, colMap.QuoteRound)
		orderStatus := cellAt(rowCells, colMap.OrderStatus)

		// Keep rows that have at least one quote attribute (price, supplier, link, or note)
		if !hasSupPrice && !hasSalesPrice && supplierName == "" && supplierLink == "" && notes == "" {
			continue
		}

		supCur := ""
		if hasSupPrice {
			supCur = meta.supplierCurrency
		}
		salesCur := ""
		if hasSalesPrice {
			salesCur = meta.salesCurrency
		}

		m := model.TradeQuoteSheetMatch{
			BindingID:        meta.bindingID,
			BindingLabel:     meta.bindingLabel,
			WorkbookID:       meta.workbookID,
			WorkbookName:     meta.workbookName,
			SheetID:          meta.sheetID,
			SheetName:        meta.sheetName,
			RowNumber:        r + 1,
			SKU:              sku,
			SupplierPrice:    supPrice,
			SupplierPriceRaw: supPriceRaw,
			SupplierCurrency: supCur,
			SalesPrice:       salesPrice,
			SalesPriceRaw:    salesPriceRaw,
			SalesCurrency:    salesCur,
			SupplierName:        supplierName,
			SupplierWebsiteName: supplierWebsiteName,
			SupplierLink:        supplierLink,
			QuoteDate:        dateDisplay,
			DateInherited:    dateInherited,
			CustomerName:     customer,
			Quantity:         qty,
			WeightKG:         weightKG,
			ExchangeRate:     exchangeRate,
			MarkupPercent:    markupPercent,
			LeadTime:         leadTime,
			QuoteRound:       quoteRound,
			Profit:           profit,
			OrderStatus:      orderStatus,
			Notes:            notes,
		}

		rows = append(rows, quoteSheetIndexedRow{
			match:         m,
			skuLower:      strings.ToLower(sku),
			skuNorm:       normalizeQuoteSKU(sku),
			supplierLower: strings.ToLower(supplierName),
			notesLower:    strings.ToLower(notes),
			customerLower: strings.ToLower(customer),
			dateSortKey:   dateSort,
			bindingPrio:   meta.bindingPriority,
		})
	}
	return rows
}

func redactQuoteSheetMatch(m model.TradeQuoteSheetMatch, scope quoteSheetAccessScope) model.TradeQuoteSheetMatch {
	if !scope.canBrowseFullSheet {
		// Prevent non-admin / non-manager roles from discovering or opening the master spreadsheet.
		m.WorkbookID = 0
		m.WorkbookName = ""
		m.SheetID = 0
		m.SheetName = ""
		m.BindingLabel = "历史报价库"
		m.RowNumber = 0
	}
	if !scope.canViewSupplierPricing || scope.salesOnly {
		m.SupplierPrice = 0
		m.SupplierPriceRaw = ""
		m.SupplierCurrency = ""
	}
	if !scope.canViewSupplierDetails || scope.salesOnly {
		m.SupplierName = ""
		m.SupplierWebsiteName = ""
		m.SupplierLink = ""
	}
	if !scope.canViewCustomerPricing {
		m.SalesPrice = 0
		m.SalesPriceRaw = ""
		m.SalesCurrency = ""
	}
	if !scope.canViewProfit {
		m.Profit = ""
		m.MarkupPercent = ""
		m.ExchangeRate = ""
	}
	if !scope.canViewCustomerName {
		m.CustomerName = ""
	}
	if !scope.canViewNotes {
		m.Notes = ""
		m.OrderStatus = ""
	}
	return m
}

func hasSpecificQuoteSKUQuery(qTrim, qNorm string) bool {
	if len(qNorm) >= quoteSheetMinSpecificSKUChars {
		return true
	}
	return utf8.RuneCountInString(strings.TrimSpace(qTrim)) >= quoteSheetMinSpecificSKUChars
}

func scoreQuoteSheetEntry(entry *quoteSheetIndexedRow, qLower, qNorm string, tokens []string, scope quoteSheetAccessScope) (matchType string, score int) {
	if qLower == "" {
		if scope.requireSpecificSKU {
			return "", 0
		}
		return "recent", 10
	}
	// Exact match
	if entry.skuLower == qLower || (qNorm != "" && len(qNorm) >= 2 && entry.skuNorm == qNorm) {
		return "exact", 100
	}
	// Prefix / superstring SKU match (e.g. Ordoro SKU with condition suffix matching base SKU)
	if strings.HasPrefix(entry.skuLower, qLower) || (qNorm != "" && len(qNorm) >= 3 && strings.HasPrefix(entry.skuNorm, qNorm)) {
		return "prefix", 75
	}
	if len(entry.skuNorm) >= 5 && qNorm != "" && strings.HasPrefix(qNorm, entry.skuNorm) {
		return "prefix", 70
	}
	// Substring SKU match
	if strings.Contains(entry.skuLower, qLower) || (qNorm != "" && len(qNorm) >= 3 && strings.Contains(entry.skuNorm, qNorm)) {
		return "contains", 50
	}
	// Non-admin roles must ONLY match by product SKU (blocks dumping the table by supplier name / generic note words)
	if scope.requireSpecificSKU {
		if len(tokens) > 1 {
			allInSKU := true
			for _, tok := range tokens {
				if !strings.Contains(entry.skuLower, tok) {
					allInSKU = false
					break
				}
			}
			if allInSKU {
				return "contains", 40
			}
		}
		return "", 0
	}
	// Multi-token search (admins / managers only)
	if len(tokens) > 0 {
		allFound := true
		for _, tok := range tokens {
			found := strings.Contains(entry.skuLower, tok) ||
				(scope.canViewSupplierDetails && strings.Contains(entry.supplierLower, tok)) ||
				(scope.canViewNotes && strings.Contains(entry.notesLower, tok)) ||
				(scope.canViewCustomerName && strings.Contains(entry.customerLower, tok))
			if !found {
				allFound = false
				break
			}
		}
		if allFound {
			return "contains", 35
		}
	}
	return "", 0
}

type scoredQuoteSheetItem struct {
	entry     *quoteSheetIndexedRow
	matchType string
	score     int
	hasPrice  bool
}

func sortScoredQuoteItems(matched []scoredQuoteSheetItem, qLower, sortBy string, scope quoteSheetAccessScope) {
	sortMode := strings.ToLower(strings.TrimSpace(sortBy))
	sort.SliceStable(matched, func(i, j int) bool {
		a, b := matched[i], matched[j]
		// Always keep exact matches above fuzzy matches unless browsing with empty query
		if qLower != "" && (a.matchType == "exact") != (b.matchType == "exact") {
			return a.matchType == "exact"
		}
		if sortMode == "lowest" && scope.canViewSupplierPricing {
			aHas := a.entry.match.SupplierPrice > 0
			bHas := b.entry.match.SupplierPrice > 0
			if aHas != bHas {
				return aHas
			}
			if aHas && a.entry.match.SupplierPrice != b.entry.match.SupplierPrice {
				return a.entry.match.SupplierPrice < b.entry.match.SupplierPrice
			}
		}
		if sortMode == "match" && a.score != b.score {
			return a.score > b.score
		}
		if a.score != b.score && qLower != "" {
			return a.score > b.score
		}
		if a.hasPrice != b.hasPrice {
			return a.hasPrice
		}
		if a.entry.dateSortKey != b.entry.dateSortKey {
			return a.entry.dateSortKey > b.entry.dateSortKey
		}
		if a.entry.bindingPrio != b.entry.bindingPrio {
			return a.entry.bindingPrio < b.entry.bindingPrio
		}
		return a.entry.match.RowNumber > b.entry.match.RowNumber
	})
}

func searchQuoteSheetIndexes(
	indexes []*cachedQuoteSheetIndex,
	query string,
	supplierFilter string,
	bindingIDFilter int64,
	sortBy string,
	limit int,
	scope quoteSheetAccessScope,
) ([]model.TradeQuoteSheetMatch, []string, int) {
	if limit <= 0 || limit > 200 {
		limit = 60
	}
	qTrim := strings.TrimSpace(query)
	qLower := strings.ToLower(qTrim)
	qNorm := normalizeQuoteSKU(qTrim)
	if scope.requireSpecificSKU {
		// Strictly prohibit full-table browsing or 1-2 character dumps by procurement or sales.
		if !hasSpecificQuoteSKUQuery(qTrim, qNorm) {
			return []model.TradeQuoteSheetMatch{}, []string{}, 0
		}
		if limit > quoteSheetNonAdminMaxResults {
			limit = quoteSheetNonAdminMaxResults
		}
	}
	tokens := strings.Fields(qLower)

	supFilterLower := strings.ToLower(strings.TrimSpace(supplierFilter))
	if !scope.canViewSupplierDetails {
		supFilterLower = ""
	}

	matched := make([]scoredQuoteSheetItem, 0, 32)
	supplierSet := make(map[string]struct{})
	suppliers := make([]string, 0)

	for _, idxObj := range indexes {
		if idxObj == nil {
			continue
		}
		entries := idxObj.rows
		for idx := range entries {
			e := &entries[idx]
			if bindingIDFilter > 0 && e.match.BindingID != bindingIDFilter {
				continue
			}
			// For sales-only users, ONLY keep rows that have a customer selling price (never supplier cost!)
			if scope.salesOnly && e.match.SalesPrice <= 0 {
				continue
			}
			mType, sc := scoreQuoteSheetEntry(e, qLower, qNorm, tokens, scope)
			if sc == 0 {
				continue
			}
			if scope.canViewSupplierDetails && e.match.SupplierName != "" {
				if _, exists := supplierSet[e.match.SupplierName]; !exists {
					supplierSet[e.match.SupplierName] = struct{}{}
					suppliers = append(suppliers, e.match.SupplierName)
				}
			}
			if supFilterLower != "" && !strings.Contains(e.supplierLower, supFilterLower) {
				continue
			}
			hasPrice := (scope.canViewSupplierPricing && !scope.salesOnly && e.match.SupplierPrice > 0) ||
				(scope.canViewCustomerPricing && e.match.SalesPrice > 0)
			matched = append(matched, scoredQuoteSheetItem{
				entry:     e,
				matchType: mType,
				score:     sc,
				hasPrice:  hasPrice,
			})
		}
	}

	sort.Strings(suppliers)
	sortScoredQuoteItems(matched, qLower, sortBy, scope)

	total := len(matched)
	if len(matched) > limit {
		matched = matched[:limit]
	}

	out := make([]model.TradeQuoteSheetMatch, 0, len(matched))
	for _, item := range matched {
		m := redactQuoteSheetMatch(item.entry.match, scope)
		m.MatchType = item.matchType
		m.MatchScore = item.score
		out = append(out, m)
	}
	return out, suppliers, total
}

func searchQuoteSheetIndexedRows(
	entries []quoteSheetIndexedRow,
	query string,
	supplierFilter string,
	bindingIDFilter int64,
	sortBy string,
	limit int,
	scope quoteSheetAccessScope,
) ([]model.TradeQuoteSheetMatch, []string, int) {
	return searchQuoteSheetIndexes(
		[]*cachedQuoteSheetIndex{{rows: entries}},
		query, supplierFilter, bindingIDFilter, sortBy, limit, scope,
	)
}

func buildQuoteSheetExactMap(rows []quoteSheetIndexedRow) map[string][]int {
	exact := make(map[string][]int, len(rows))
	for i := range rows {
		if rows[i].skuNorm != "" {
			exact[rows[i].skuNorm] = append(exact[rows[i].skuNorm], i)
		}
	}
	return exact
}

func (s *TradeService) loadQuoteSheetIndex(binding *model.TradeQuoteSheetBinding) (*cachedQuoteSheetIndex, error) {
	cacheKey := binding.ID
	if cacheKey <= 0 {
		cacheKey = binding.SheetID
	}
	sig := quoteSheetBindingSignature(binding)
	if cached := s.quoteSheetCache.get(cacheKey, sig, binding.SheetUpdatedAt, binding.UpdatedAt); cached != nil {
		return cached, nil
	}
	// Per-binding build lock prevents thundering-herd DB/JSON parses when a bound sheet updates.
	buildLock := s.quoteSheetCache.lockForKey(cacheKey)
	buildLock.Lock()
	defer buildLock.Unlock()
	if cached := s.quoteSheetCache.get(cacheKey, sig, binding.SheetUpdatedAt, binding.UpdatedAt); cached != nil {
		return cached, nil
	}
	src, err := s.repo.LoadSheetRawForQuoteIndex(binding.SheetID)
	if err != nil {
		return nil, err
	}
	grid, links, merges, maxRow, _ := parseQuoteSheetGridFromRaw(src)
	headerRow, headers, resolvedMap := detectQuoteHeaderAndColumns(grid, maxRow, binding.HeaderRow, binding.ColumnMap)
	label := strings.TrimSpace(binding.Label)
	if label == "" {
		label = fmt.Sprintf("%s · %s", src.WorkbookName, src.SheetName)
	}
	meta := quoteSheetSourceMeta{
		bindingID:        binding.ID,
		bindingLabel:     label,
		bindingPriority:  binding.Priority,
		workbookID:       src.WorkbookID,
		workbookName:     src.WorkbookName,
		sheetID:          src.SheetID,
		sheetName:        src.SheetName,
		supplierCurrency: normalizeQuoteCurrency(binding.SupplierCurrency, "CNY"),
		salesCurrency:    normalizeQuoteCurrency(binding.SalesCurrency, "USD"),
		defaultYear:      extractYearHint(src.WorkbookName, src.SheetName),
	}
	indexed := extractQuoteSheetRows(grid, links, merges, maxRow, headerRow, resolvedMap, meta)
	entry := &cachedQuoteSheetIndex{
		signature:        sig,
		sheetUpdatedAt:   binding.SheetUpdatedAt,
		bindingUpdatedAt: binding.UpdatedAt,
		detectedHeader:   headerRow,
		headers:          headers,
		resolvedMap:      resolvedMap,
		totalSheetRows:   maxRow + 1,
		rows:             indexed,
		exactByNorm:      buildQuoteSheetExactMap(indexed),
	}
	s.quoteSheetCache.set(cacheKey, entry)
	return entry, nil
}

func (s *TradeService) canUserReadQuoteSheet(userID, sheetID int64, isAdmin bool) (bool, error) {
	if isAdmin || s.permSvc == nil {
		return true, nil
	}
	matrix, err := s.permSvc.GetPermissionMatrix(sheetID, userID)
	if err != nil {
		return false, err
	}
	if matrix == nil || !matrix.Sheet.CanView {
		return false, nil
	}
	// Reject sheets that have row/column/cell-level "none" (hidden) restrictions
	// for this user so quote-sheet preview/binding cannot bypass cell masking.
	if strings.EqualFold(strings.TrimSpace(matrix.DefaultPermission), "none") {
		return false, nil
	}
	for _, perm := range matrix.Rows {
		if strings.EqualFold(strings.TrimSpace(perm), "none") {
			return false, nil
		}
	}
	for _, perm := range matrix.Columns {
		if strings.EqualFold(strings.TrimSpace(perm), "none") {
			return false, nil
		}
	}
	for _, perm := range matrix.Cells {
		if strings.EqualFold(strings.TrimSpace(perm), "none") {
			return false, nil
		}
	}
	return true, nil
}

func (s *TradeService) ListQuoteSheetCandidates(userID int64, search string) ([]model.TradeQuoteSheetCandidateWorkbook, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanViewAllOrders {
		return nil, fmt.Errorf("%w: 仅管理员或业务负责人可管理关联报价表", ErrTradeQuoteSheetDenied)
	}
	candidates, err := s.repo.ListQuoteSheetCandidates(search, 120)
	if err != nil || access.profile.IsAdmin || s.permSvc == nil {
		return candidates, err
	}
	filtered := make([]model.TradeQuoteSheetCandidateWorkbook, 0, len(candidates))
	for _, wb := range candidates {
		visibleSheets := make([]model.TradeQuoteSheetCandidateSheet, 0, len(wb.Sheets))
		for _, sh := range wb.Sheets {
			if ok, permErr := s.canUserReadQuoteSheet(userID, sh.SheetID, false); permErr == nil && ok {
				visibleSheets = append(visibleSheets, sh)
			}
		}
		if len(visibleSheets) > 0 {
			wb.Sheets = visibleSheets
			filtered = append(filtered, wb)
		}
	}
	return filtered, nil
}

func (s *TradeService) PreviewQuoteSheet(userID int64, req *model.TradeQuoteSheetPreviewRequest) (*model.TradeQuoteSheetPreview, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanViewAllOrders {
		return nil, fmt.Errorf("%w: 仅管理员或业务负责人可预览并配置关联报价表", ErrTradeQuoteSheetDenied)
	}
	if req == nil || req.SheetID <= 0 {
		return nil, fmt.Errorf("请选择要关联的工作表")
	}
	if ok, permErr := s.canUserReadQuoteSheet(userID, req.SheetID, access.profile.IsAdmin); permErr != nil {
		return nil, permErr
	} else if !ok {
		return nil, fmt.Errorf("%w: 您没有查看该工作表的权限，无法预览或绑定", ErrTradeQuoteSheetDenied)
	}
	src, err := s.repo.LoadSheetRawForQuoteIndex(req.SheetID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("工作表不存在或已删除")
		}
		return nil, err
	}
	grid, links, merges, maxRow, _ := parseQuoteSheetGridFromRaw(src)
	manualHeader := -1
	if req.HeaderRow != nil {
		manualHeader = *req.HeaderRow
	}
	headerRow, headers, resolvedMap := detectQuoteHeaderAndColumns(grid, maxRow, manualHeader, req.ColumnMap)
	meta := quoteSheetSourceMeta{
		workbookID:       src.WorkbookID,
		workbookName:     src.WorkbookName,
		sheetID:          src.SheetID,
		sheetName:        src.SheetName,
		bindingLabel:     fmt.Sprintf("%s · %s", src.WorkbookName, src.SheetName),
		supplierCurrency: normalizeQuoteCurrency(req.SupplierCurrency, "CNY"),
		salesCurrency:    normalizeQuoteCurrency(req.SalesCurrency, "USD"),
		defaultYear:      extractYearHint(src.WorkbookName, src.SheetName),
	}
	indexed := extractQuoteSheetRows(grid, links, merges, maxRow, headerRow, resolvedMap, meta)

	// Return up to 8 diverse samples (newest / tail rows + head rows so user sees real recent quotes!)
	samples := make([]model.TradeQuoteSheetMatch, 0, 8)
	if len(indexed) <= 8 {
		for _, item := range indexed {
			samples = append(samples, item.match)
		}
	} else {
		// Show 4 newest rows (from bottom) + 4 earliest rows (from top)
		for i := len(indexed) - 1; i >= len(indexed)-4 && i >= 0; i-- {
			samples = append(samples, indexed[i].match)
		}
		for i := 0; i < 4 && i < len(indexed); i++ {
			samples = append(samples, indexed[i].match)
		}
	}

	totalSheetRows := 0
	if maxRow >= 0 {
		totalSheetRows = maxRow + 1
	}

	return &model.TradeQuoteSheetPreview{
		WorkbookID:        src.WorkbookID,
		WorkbookName:      src.WorkbookName,
		SheetID:           src.SheetID,
		SheetName:         src.SheetName,
		DetectedHeaderRow: headerRow,
		Headers:           headers,
		ResolvedColumnMap: resolvedMap,
		TotalSheetRows:    totalSheetRows,
		IndexedQuoteRows:  len(indexed),
		Samples:           samples,
	}, nil
}

func (s *TradeService) ListQuoteSheetBindings(userID int64) ([]model.TradeQuoteSheetBinding, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	scope, err := resolveQuoteSheetAccessScope(access.profile)
	if err != nil {
		return []model.TradeQuoteSheetBinding{}, nil
	}

	onlyEnabled := !scope.canManageBindings
	bindings, err := s.repo.ListQuoteSheetBindings(onlyEnabled)
	if err != nil {
		return nil, err
	}
	out := make([]model.TradeQuoteSheetBinding, 0, len(bindings))
	for i := range bindings {
		b := bindings[i]
		if scope.salesOnly {
			if !b.AllowSalesSellPrice {
				continue
			}
		}
		if scope.canManageBindings {
			if b.Enabled {
				if idx, idxErr := s.loadQuoteSheetIndex(&b); idxErr == nil && idx != nil {
					b.IndexedRowCount = len(idx.rows)
				}
			} else {
				// Avoid eagerly loading and parsing disabled sheets from DB; use cached count if warm.
				if cached := s.quoteSheetCache.get(b.ID, quoteSheetBindingSignature(&b), b.SheetUpdatedAt, b.UpdatedAt); cached != nil {
					b.IndexedRowCount = len(cached.rows)
				}
			}
		} else {
			// Mask master workbook/sheet identifiers from non-admin/non-manager users.
			b.WorkbookID = 0
			b.WorkbookName = ""
			b.SheetID = 0
			b.SheetName = ""
			b.Label = "历史报价库"
			b.ColumnMap = model.TradeQuoteSheetColumnMap{}
			b.IndexedRowCount = 0
		}
		out = append(out, b)
	}
	return out, nil
}

func (s *TradeService) SaveQuoteSheetBinding(userID int64, bindingID int64, req *model.SaveTradeQuoteSheetBindingRequest) (*model.TradeQuoteSheetBinding, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanViewAllOrders {
		return nil, fmt.Errorf("%w: 仅管理员或业务负责人可保存关联报价表", ErrTradeQuoteSheetDenied)
	}
	if req == nil || req.SheetID <= 0 {
		return nil, fmt.Errorf("请选择要关联的工作表")
	}
	if ok, permErr := s.canUserReadQuoteSheet(userID, req.SheetID, access.profile.IsAdmin); permErr != nil {
		return nil, permErr
	} else if !ok {
		return nil, fmt.Errorf("%w: 您没有查看该工作表的权限，无法绑定为报价表", ErrTradeQuoteSheetDenied)
	}
	src, err := s.repo.LoadSheetRawForQuoteIndex(req.SheetID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("工作表不存在或已删除")
		}
		return nil, err
	}

	headerRow := -1
	if req.HeaderRow != nil {
		headerRow = *req.HeaderRow
	}
	priority := 100
	if req.Priority != nil && *req.Priority > 0 {
		priority = *req.Priority
	}
	enabled := true
	if req.Enabled != nil {
		enabled = *req.Enabled
	}
	allowSales := true
	if req.AllowSalesSellPrice != nil {
		allowSales = *req.AllowSalesSellPrice
	}
	// Hard security rule: sales roles may NEVER receive supplier cost prices
	// from quote sheets, so allow_sales_cost_ref is strictly disabled.
	allowSalesCostRef := false
	autoAppend := true
	if req.AutoAppendEnabled != nil {
		autoAppend = *req.AutoAppendEnabled
	}
	label := strings.TrimSpace(req.Label)
	if label == "" {
		label = fmt.Sprintf("%s · %s", src.WorkbookName, src.SheetName)
	}

	record := &model.TradeQuoteSheetBinding{
		ID:                  bindingID,
		WorkbookID:          src.WorkbookID,
		SheetID:             src.SheetID,
		Label:               label,
		HeaderRow:           headerRow,
		ColumnMap:           req.ColumnMap,
		SupplierCurrency:    normalizeQuoteCurrency(req.SupplierCurrency, "CNY"),
		SalesCurrency:       normalizeQuoteCurrency(req.SalesCurrency, "USD"),
		Priority:            priority,
		Enabled:             enabled,
		AllowSalesSellPrice: allowSales,
		AllowSalesCostRef:   allowSalesCostRef,
		AutoAppendEnabled:   autoAppend,
		CreatedBy:           &userID,
	}

	var saved *model.TradeQuoteSheetBinding
	if bindingID > 0 {
		saved, err = s.repo.UpdateQuoteSheetBinding(record)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("关联报价表记录不存在")
		}
	} else {
		saved, err = s.repo.UpsertQuoteSheetBinding(record)
	}
	if err != nil {
		return nil, err
	}
	s.quoteSheetCache.invalidate(saved.ID)
	if idx, idxErr := s.loadQuoteSheetIndex(saved); idxErr == nil && idx != nil {
		saved.IndexedRowCount = len(idx.rows)
	}
	return saved, nil
}

func (s *TradeService) DeleteQuoteSheetBinding(userID int64, bindingID int64) error {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return err
	}
	if !access.profile.CanViewAllOrders {
		return fmt.Errorf("%w: 仅管理员或业务负责人可移除关联报价表", ErrTradeQuoteSheetDenied)
	}
	s.quoteSheetCache.invalidate(bindingID)
	if err := s.repo.DeleteQuoteSheetBinding(bindingID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return fmt.Errorf("关联报价表记录不存在")
		}
		return err
	}
	return nil
}

func (s *TradeService) collectActiveQuoteIndexes(scope quoteSheetAccessScope) ([]*cachedQuoteSheetIndex, int, bool, error) {
	bindings, err := s.repo.ListQuoteSheetBindings(true)
	if err != nil {
		return nil, 0, false, err
	}
	activeCount := 0
	indexes := make([]*cachedQuoteSheetIndex, 0, len(bindings))
	for i := range bindings {
		b := bindings[i]
		if scope.salesOnly {
			if !b.AllowSalesSellPrice {
				continue
			}
		}
		activeCount++
		idx, idxErr := s.loadQuoteSheetIndex(&b)
		if idxErr != nil || idx == nil {
			continue
		}
		indexes = append(indexes, idx)
	}
	return indexes, activeCount, false, nil
}

func (s *TradeService) SearchQuoteSheetMatches(
	userID int64,
	query string,
	supplierFilter string,
	bindingIDFilter int64,
	sortBy string,
	limit int,
) (*model.TradeQuoteSheetSearchResponse, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	scope, err := resolveQuoteSheetAccessScope(access.profile)
	if err != nil {
		return nil, err
	}

	indexes, bindingCount, _, err := s.collectActiveQuoteIndexes(scope)
	if err != nil {
		return nil, err
	}
	// Hard RBAC lockdown: sales roles NEVER receive supplier cost reference.
	scope.allowSalesCostRef = false

	qTrim := strings.TrimSpace(query)
	qNorm := normalizeQuoteSKU(qTrim)
	notice := ""
	if scope.requireSpecificSKU && !hasSpecificQuoteSKUQuery(qTrim, qNorm) {
		if scope.salesOnly {
			notice = "请输入至少 3 位具体产品型号（SKU）查询该型号的历史对客报价与重量（不含采购成本，不支持浏览整张总表）"
		} else {
			notice = "请输入至少 3 位具体产品型号（SKU）查询该型号的历史报价（为保护总表数据，不支持空搜索浏览整张报价表）"
		}
	}

	matches, suppliers, total := searchQuoteSheetIndexes(indexes, query, supplierFilter, bindingIDFilter, sortBy, limit, scope)
	if sortBy == "" {
		sortBy = "newest"
	}
	return &model.TradeQuoteSheetSearchResponse{
		Query:                  qTrim,
		Sort:                   sortBy,
		CanViewSupplierPricing: scope.canViewSupplierPricing && !scope.salesOnly,
		CanViewCustomerPricing: scope.canViewCustomerPricing,
		CanViewSupplierDetails: scope.canViewSupplierDetails && !scope.salesOnly,
		CanViewProfit:          scope.canViewProfit,
		CanManageBindings:      scope.canManageBindings,
		RequireSpecificSKU:     scope.requireSpecificSKU,
		MinQueryLength:         quoteSheetMinSpecificSKUChars,
		Notice:                 notice,
		BindingCount:           bindingCount,
		Total:                  total,
		Suppliers:              suppliers,
		Matches:                matches,
	}, nil
}

// summarizeBatchSKUForIndexes uses the O(1) exactByNorm inverted index when exact
// matches exist (and falls back to full zero-copy scan only when no exact match
// exists), while computing Min/Max/ExactCount across ALL matches rather than only
// the top-12 truncated slice.
func summarizeBatchSKUForIndexes(indexes []*cachedQuoteSheetIndex, sku string, scope quoteSheetAccessScope) model.TradeQuoteSheetBatchSummary {
	qLower := strings.ToLower(sku)
	qNorm := normalizeQuoteSKU(sku)
	tokens := strings.Fields(qLower)

	matched := make([]scoredQuoteSheetItem, 0, 16)
	supplierSet := make(map[string]struct{})
	suppliers := make([]string, 0)

	appendEntry := func(e *quoteSheetIndexedRow, mType string, sc int) {
		if scope.salesOnly && e.match.SalesPrice <= 0 {
			return
		}
		if scope.canViewSupplierDetails && !scope.salesOnly && e.match.SupplierName != "" {
			if _, exists := supplierSet[e.match.SupplierName]; !exists {
				supplierSet[e.match.SupplierName] = struct{}{}
				suppliers = append(suppliers, e.match.SupplierName)
			}
		}
		hasPrice := (scope.canViewSupplierPricing && !scope.salesOnly && e.match.SupplierPrice > 0) ||
			(scope.canViewCustomerPricing && e.match.SalesPrice > 0)
		matched = append(matched, scoredQuoteSheetItem{
			entry:     e,
			matchType: mType,
			score:     sc,
			hasPrice:  hasPrice,
		})
	}

	// Fast path: O(1) exact normalized SKU lookup across bound sheets.
	if len(qNorm) >= 2 {
		for _, idxObj := range indexes {
			if idxObj == nil || len(idxObj.exactByNorm) == 0 {
				continue
			}
			for _, rowPos := range idxObj.exactByNorm[qNorm] {
				appendEntry(&idxObj.rows[rowPos], "exact", 100)
			}
		}
	}

	// Fallback fuzzy scan only when no exact normalized match was found.
	if len(matched) == 0 {
		for _, idxObj := range indexes {
			if idxObj == nil {
				continue
			}
			for i := range idxObj.rows {
				e := &idxObj.rows[i]
				if scope.salesOnly && e.match.SalesPrice <= 0 {
					continue
				}
				mType, sc := scoreQuoteSheetEntry(e, qLower, qNorm, tokens, scope)
				if sc == 0 {
					continue
				}
				appendEntry(e, mType, sc)
			}
		}
	}

	sort.Strings(suppliers)
	sortScoredQuoteItems(matched, qLower, "newest", scope)

	summary := model.TradeQuoteSheetBatchSummary{
		SKU:        sku,
		MatchCount: len(matched),
		Suppliers:  suppliers,
	}
	topLimit := 3
	if len(matched) < topLimit {
		topLimit = len(matched)
	}
	summary.TopMatches = make([]model.TradeQuoteSheetMatch, 0, topLimit)

	for i, item := range matched {
		m := item.entry.match
		if item.matchType == "exact" {
			summary.ExactCount++
		}
		if scope.canViewSupplierPricing && !scope.salesOnly && m.SupplierPrice > 0 {
			if summary.MinSupplierPrice == 0 || m.SupplierPrice < summary.MinSupplierPrice {
				summary.MinSupplierPrice = m.SupplierPrice
			}
			if m.SupplierPrice > summary.MaxSupplierPrice {
				summary.MaxSupplierPrice = m.SupplierPrice
			}
			if summary.LatestSupplierPrice == 0 {
				summary.LatestSupplierPrice = m.SupplierPrice
				summary.LatestSupplierCurrency = m.SupplierCurrency
				if scope.canViewSupplierDetails {
					summary.LatestSupplierName = m.SupplierName
					summary.LatestSupplierLink = m.SupplierLink
				}
				summary.LatestQuoteDate = m.QuoteDate
			}
		}
		if m.WeightKG != "" && summary.LatestWeightKG == "" {
			summary.LatestWeightKG = m.WeightKG
		}
		if scope.canViewCustomerPricing && m.SalesPrice > 0 && summary.LatestSalesPrice == 0 {
			summary.LatestSalesPrice = m.SalesPrice
			summary.LatestSalesCurrency = m.SalesCurrency
			if summary.LatestQuoteDate == "" {
				summary.LatestQuoteDate = m.QuoteDate
			}
		}
		if i < topLimit {
			redacted := redactQuoteSheetMatch(m, scope)
			redacted.MatchType = item.matchType
			redacted.MatchScore = item.score
			summary.TopMatches = append(summary.TopMatches, redacted)
		}
	}
	return summary
}

func (s *TradeService) BatchMatchQuoteSheetSKUs(userID int64, req *model.TradeQuoteSheetBatchMatchRequest) (*model.TradeQuoteSheetBatchMatchResponse, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	scope, err := resolveQuoteSheetAccessScope(access.profile)
	if err != nil {
		return nil, err
	}

	indexes, bindingCount, _, err := s.collectActiveQuoteIndexes(scope)
	if err != nil {
		return nil, err
	}
	scope.allowSalesCostRef = false

	results := make(map[string]model.TradeQuoteSheetBatchSummary)
	if req != nil && bindingCount > 0 {
		summaryByLower := make(map[string]model.TradeQuoteSheetBatchSummary)
		for _, rawSKU := range req.SKUs {
			sku := strings.TrimSpace(rawSKU)
			if sku == "" {
				continue
			}
			if scope.requireSpecificSKU && !hasSpecificQuoteSKUQuery(sku, normalizeQuoteSKU(sku)) {
				continue
			}
			key := strings.ToLower(sku)
			if cached, ok := summaryByLower[key]; ok {
				cached.SKU = sku
				results[sku] = cached
				continue
			}
			if len(summaryByLower) >= 100 {
				break
			}
			summary := summarizeBatchSKUForIndexes(indexes, sku, scope)
			summaryByLower[key] = summary
			results[sku] = summary
		}
	}

	return &model.TradeQuoteSheetBatchMatchResponse{
		BindingCount:           bindingCount,
		CanViewSupplierPricing: scope.canViewSupplierPricing && !scope.salesOnly,
		CanViewCustomerPricing: scope.canViewCustomerPricing,
		CanViewProfit:          scope.canViewProfit,
		CanManageBindings:      scope.canManageBindings,
		Results:                results,
	}, nil
}

// quoteSheetAppendEntry carries one newly created ERP supplier quote to append
// strictly as a brand-new row at the bottom of the primary auto-append bound quote sheet.
type quoteSheetAppendEntry struct {
	Quote        model.TradeSupplierQuote
	ItemQuantity float64
	OrderNo      string
	CustomerName string
}

// appendQuotesToUniverWorksheet mutates worksheet/cellData IN MEMORY strictly by
// appending brand-new rows after maxNonEmptyRow (NEVER touching or deleting any
// existing row) and automatically expanding `rowCount` & `columnCount` when rows
// approach the bottom of the sheet.
func appendQuotesToUniverWorksheet(
	worksheet map[string]any,
	binding *model.TradeQuoteSheetBinding,
	entries []quoteSheetAppendEntry,
	now time.Time,
) (map[int64]int, error) {
	if worksheet == nil {
		return nil, fmt.Errorf("工作表未初始化 Univer 数据")
	}
	if len(entries) == 0 {
		return map[int64]int{}, nil
	}

	cellData, _ := worksheet["cellData"].(map[string]any)
	if cellData == nil {
		cellData = make(map[string]any)
		worksheet["cellData"] = cellData
	}

	// Build light string grid from current cellData to detect header row & find exact maxNonEmptyRow.
	grid := make(map[int]map[int]string)
	maxRow := -1
	maxCol := 0
	for rk, rawRow := range cellData {
		rIdx, err := strconv.Atoi(rk)
		if err != nil || rIdx < 0 {
			continue
		}
		rowMap, ok := rawRow.(map[string]any)
		if !ok || len(rowMap) == 0 {
			continue
		}
		rowHasContent := false
		for ck, rawCell := range rowMap {
			cIdx, err := strconv.Atoi(ck)
			if err != nil || cIdx < 0 {
				continue
			}
			cellBytes, _ := json.Marshal(rawCell)
			val, linkURL := extractUniverCellStringAndLink(cellBytes)
			if val == "" && linkURL == "" {
				continue
			}
			rowHasContent = true
			if grid[rIdx] == nil {
				grid[rIdx] = make(map[int]string)
			}
			grid[rIdx][cIdx] = firstNonEmptyTrade(val, linkURL)
			if cIdx > maxCol {
				maxCol = cIdx
			}
		}
		if rowHasContent && rIdx > maxRow {
			maxRow = rIdx
		}
	}

	headerRow, _, colMap := detectQuoteHeaderAndColumns(grid, maxRow, binding.HeaderRow, binding.ColumnMap)
	if maxRow < headerRow {
		maxRow = headerRow
	}

	setTextCell := func(rowMap map[string]any, col *int, val string) {
		if col == nil || *col < 0 || strings.TrimSpace(val) == "" {
			return
		}
		rowMap[strconv.Itoa(*col)] = map[string]any{
			"v": strings.TrimSpace(val),
			"t": 1,
		}
		if *col > maxCol {
			maxCol = *col
		}
	}
	setNumCell := func(rowMap map[string]any, col *int, val float64) {
		if col == nil || *col < 0 {
			return
		}
		rowMap[strconv.Itoa(*col)] = map[string]any{
			"v": val,
			"t": 2,
		}
		if *col > maxCol {
			maxCol = *col
		}
	}
	setHyperlinkCell := func(rowMap map[string]any, col *int, displayText, linkURL string) {
		if col == nil || *col < 0 {
			return
		}
		text := strings.TrimSpace(displayText)
		safeURL := sanitizeSupplierLinkOrEmpty(linkURL)
		if text == "" && safeURL == "" {
			return
		}
		if safeURL != "" {
			if text == "" {
				text = safeURL
			}
			rowMap[strconv.Itoa(*col)] = map[string]any{
				"p": buildUniverHyperlinkDocument(text, safeURL, "点击打开商品/供应商链接"),
				"v": text,
				"t": 1,
			}
		} else {
			rowMap[strconv.Itoa(*col)] = map[string]any{
				"v": text,
				"t": 1,
			}
		}
		if *col > maxCol {
			maxCol = *col
		}
	}

	dateText := now.Format("2006-01-02")
	syncedRows := make(map[int64]int, len(entries))

	for _, entry := range entries {
		q := entry.Quote
		// STRICT APPEND-ONLY: always write to maxRow+1, never overwrite existing historical rows!
		targetRow := maxRow + 1
		maxRow = targetRow
		displayRow := targetRow + 1 // 1-based Excel row number

		rowMap := make(map[string]any)
		setTextCell(rowMap, colMap.QuoteDate, dateText)
		setTextCell(rowMap, colMap.CustomerName, entry.CustomerName)
		setTextCell(rowMap, colMap.SKU, firstNonEmptyTrade(q.SKU, q.ProductName))

		qty := entry.ItemQuantity
		if qty <= 0 {
			qty = q.Quantity
		}
		if qty <= 0 {
			qty = 1
		}
		setNumCell(rowMap, colMap.Quantity, qty)

		if q.UnitPrice > 0 {
			setNumCell(rowMap, colMap.SupplierPrice, q.UnitPrice)
		}
		if q.QuotedUnitPrice > 0 {
			setNumCell(rowMap, colMap.SalesPrice, q.QuotedUnitPrice)
		}

		// Supplier cell: embeds clickable Univer hyperlink directly when SupplierLink is present!
		setHyperlinkCell(rowMap, colMap.SupplierName, q.SupplierName, q.SupplierLink)
		if colMap.SupplierWebsiteName != nil && q.SupplierWebsiteName != "" {
			setTextCell(rowMap, colMap.SupplierWebsiteName, q.SupplierWebsiteName)
		}
		if colMap.SupplierLink != nil && q.SupplierLink != "" {
			setHyperlinkCell(rowMap, colMap.SupplierLink, q.SupplierLink, q.SupplierLink)
		}

		if q.WeightKG > 0 {
			setNumCell(rowMap, colMap.WeightKG, q.WeightKG)
		}
		if q.ExchangeRate > 0 {
			setNumCell(rowMap, colMap.ExchangeRate, q.ExchangeRate)
		}
		if q.MarkupPercent != 0 {
			setNumCell(rowMap, colMap.MarkupPercent, q.MarkupPercent)
		}
		if q.LeadTimeDays > 0 {
			setTextCell(rowMap, colMap.LeadTime, fmt.Sprintf("%d天", q.LeadTimeDays))
		}
		if q.RoundNo > 0 {
			setTextCell(rowMap, colMap.QuoteRound, fmt.Sprintf("第%d轮", q.RoundNo))
		}

		// Live profit formula + cached calculated value so BOTH Univer spreadsheet and ERP display exact profit!
		if colMap.Profit != nil && *colMap.Profit >= 0 && q.QuotedUnitPrice > 0 {
			profitCell := map[string]any{
				"v": q.ProfitTotalCNY,
				"t": 2,
			}
			if colMap.SalesPrice != nil && colMap.SupplierPrice != nil {
				salesRef := fmt.Sprintf("%s%d", quoteSheetColLabel(*colMap.SalesPrice), displayRow)
				costRef := fmt.Sprintf("%s%d", quoteSheetColLabel(*colMap.SupplierPrice), displayRow)
				qtyPart := ""
				if colMap.Quantity != nil {
					qtyPart = fmt.Sprintf("*%s%d", quoteSheetColLabel(*colMap.Quantity), displayRow)
				} else if qty != 1 {
					qtyPart = fmt.Sprintf("*%s", strconv.FormatFloat(qty, 'f', -1, 64))
				}
				var ratePart string
				if strings.EqualFold(q.QuoteCurrency, "CNY") || q.ExchangeRate <= 0 {
					ratePart = ""
				} else if colMap.ExchangeRate != nil {
					ratePart = fmt.Sprintf("*%s%d", quoteSheetColLabel(*colMap.ExchangeRate), displayRow)
				} else {
					ratePart = fmt.Sprintf("*%s", strconv.FormatFloat(q.ExchangeRate, 'f', -1, 64))
				}
				costCur := strings.ToUpper(strings.TrimSpace(q.Currency))
				if costCur == "" || costCur == "CNY" {
					profitCell["f"] = fmt.Sprintf("=ROUND((%s%s-%s)%s,2)", salesRef, ratePart, costRef, qtyPart)
				} else if strings.EqualFold(costCur, q.QuoteCurrency) && ratePart != "" {
					profitCell["f"] = fmt.Sprintf("=ROUND(((%s-%s)%s)%s,2)", salesRef, costRef, ratePart, qtyPart)
				}
			}
			rowMap[strconv.Itoa(*colMap.Profit)] = profitCell
			if *colMap.Profit > maxCol {
				maxCol = *colMap.Profit
			}
		}

		// Structured audit notes (order no, round, bargain scenario, currency/rate/markup, lead time, user notes)
		noteParts := make([]string, 0, 6)
		if entry.OrderNo != "" {
			noteParts = append(noteParts, fmt.Sprintf("ERP %s", entry.OrderNo))
		}
		if q.RoundNo > 1 || (q.AdjustMode != "" && q.AdjustMode != model.TradeQuoteAdjustInitial) {
			noteParts = append(noteParts, fmt.Sprintf("第%d轮·%s", max(q.RoundNo, 1), tradeQuoteAdjustModeLabel(q.AdjustMode)))
		}
		if q.QuotedUnitPrice > 0 {
			rateInfo := ""
			if !strings.EqualFold(q.QuoteCurrency, "CNY") && q.ExchangeRate > 0 {
				rateInfo = fmt.Sprintf(" 汇率%s", strconv.FormatFloat(q.ExchangeRate, 'f', -1, 64))
			}
			noteParts = append(noteParts, fmt.Sprintf("加价%s%%%s", strconv.FormatFloat(q.MarkupPercent, 'f', -1, 64), rateInfo))
		}
		if q.LeadTimeDays > 0 && colMap.LeadTime == nil {
			noteParts = append(noteParts, fmt.Sprintf("交期%d天", q.LeadTimeDays))
		}
		if trimmedNote := strings.TrimSpace(q.Notes); trimmedNote != "" {
			noteParts = append(noteParts, trimmedNote)
		}
		if len(noteParts) > 0 {
			setTextCell(rowMap, colMap.Notes, strings.Join(noteParts, " | "))
		}

		cellData[strconv.Itoa(targetRow)] = rowMap
		syncedRows[q.ID] = displayRow
	}

	// Auto-grow rowCount & columnCount so the spreadsheet NEVER runs out of rows!
	existingRowCount := 0
	switch v := worksheet["rowCount"].(type) {
	case float64:
		existingRowCount = int(v)
	case int:
		existingRowCount = v
	case json.Number:
		if parsed, err := v.Int64(); err == nil {
			existingRowCount = int(parsed)
		}
	}
	requiredRows := maxRow + 1
	if existingRowCount < requiredRows+20 {
		newRowCount := requiredRows + 200
		if newRowCount < 200 {
			newRowCount = 200
		}
		worksheet["rowCount"] = newRowCount
	}

	existingColCount := 0
	switch v := worksheet["columnCount"].(type) {
	case float64:
		existingColCount = int(v)
	case int:
		existingColCount = v
	case json.Number:
		if parsed, err := v.Int64(); err == nil {
			existingColCount = int(parsed)
		}
	}
	if existingColCount < maxCol+5 {
		newColCount := maxCol + 10
		if newColCount < 26 {
			newColCount = 26
		}
		worksheet["columnCount"] = newColCount
	}

	worksheet["cellData"] = cellData
	return syncedRows, nil
}

// AppendQuotesToBoundSheet appends newly created ERP procurement quotes to the
// highest-priority enabled quote sheet binding that has auto_append_enabled=true.
// Existing historical rows in the sheet are NEVER modified or deleted.
func (s *TradeService) AppendQuotesToBoundSheet(userID int64, order *model.TradeOrder, entries []quoteSheetAppendEntry) (int, string, error) {
	if s.sheetSvc == nil || s.repo == nil || len(entries) == 0 {
		return 0, "", nil
	}
	bindings, err := s.repo.ListQuoteSheetBindings(true)
	if err != nil {
		return 0, "", err
	}
	var target *model.TradeQuoteSheetBinding
	for i := range bindings {
		if bindings[i].Enabled && bindings[i].AutoAppendEnabled {
			b := bindings[i]
			target = &b
			break
		}
	}
	if target == nil {
		return 0, "", nil
	}

	mu := s.quoteSheetCache.writeLockForSheet(target.SheetID)
	mu.Lock()
	defer mu.Unlock()

	sheet, err := s.sheetSvc.sheetRepo.GetSheet(target.SheetID)
	if err != nil {
		return 0, fmt.Sprintf("读取关联报价表失败（%v），报价已在 ERP 中保存成功", err), nil
	}

	var configPayload map[string]any
	if len(sheet.Config) > 0 {
		_ = json.Unmarshal(sheet.Config, &configPayload)
	}
	if configPayload == nil {
		configPayload = map[string]any{}
	}
	worksheet, _ := configPayload["univerSheetData"].(map[string]any)
	if worksheet == nil {
		return 0, "关联报价表不是在线表格格式，暂未自动自增写入", nil
	}

	syncedRows, err := appendQuotesToUniverWorksheet(worksheet, target, entries, time.Now())
	if err != nil {
		return 0, fmt.Sprintf("同步至关联报价表失败（%v），报价已在 ERP 中保存成功", err), nil
	}

	configPayload["univerSheetData"] = worksheet
	nextConfig, err := json.Marshal(configPayload)
	if err != nil {
		return 0, fmt.Sprintf("序列化报价表失败（%v）", err), nil
	}
	sheet.Config = nextConfig

	orderNo := ""
	if order != nil {
		orderNo = order.OrderNo
	}
	summary := fmt.Sprintf("ERP %s 自动自增写入 %d 条报价记录", orderNo, len(syncedRows))
	if err := s.sheetSvc.UpdateSheetWithSource(userID, sheet, "erp_quote_sync", "trade.quote.append", summary, false); err != nil {
		return 0, fmt.Sprintf("保存关联报价表失败（%v），报价已在 ERP 中保存成功", err), nil
	}

	for quoteID, rowNum := range syncedRows {
		if quoteID > 0 && rowNum > 0 {
			_ = s.repo.MarkSupplierQuoteSheetSynced(quoteID, target.ID, rowNum)
		}
	}
	s.quoteSheetCache.invalidate(target.ID)
	return len(syncedRows), "", nil
}
