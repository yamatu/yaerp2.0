package service

import (
	"fmt"
	"math"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"

	"yaerp/internal/model"
)

var (
	tradeMonthKeyPattern = regexp.MustCompile(`^20[0-9]{2}-(0[1-9]|1[0-2])$`)
	rawURLInTextPattern  = regexp.MustCompile(`(?i)\bhttps?://[^\s<>"'\)\]]+`)
)

func tradeQuoteAdjustModeLabel(mode string) string {
	switch strings.TrimSpace(mode) {
	case model.TradeQuoteAdjustSupplierBargainKeepPrice:
		return "砍供应商价·保原报价"
	case model.TradeQuoteAdjustCutMarginOnly:
		return "客户嫌贵·仅降利润%"
	case model.TradeQuoteAdjustSupplierBargainKeepMargin:
		return "砍供应商价·保原利润%"
	case model.TradeQuoteAdjustBothCut:
		return "供应商与利润双砍"
	default:
		return "首次报价"
	}
}

func normalizeTradeQuoteAdjustMode(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case model.TradeQuoteAdjustSupplierBargainKeepPrice:
		return model.TradeQuoteAdjustSupplierBargainKeepPrice
	case model.TradeQuoteAdjustCutMarginOnly:
		return model.TradeQuoteAdjustCutMarginOnly
	case model.TradeQuoteAdjustSupplierBargainKeepMargin:
		return model.TradeQuoteAdjustSupplierBargainKeepMargin
	case model.TradeQuoteAdjustBothCut:
		return model.TradeQuoteAdjustBothCut
	default:
		return model.TradeQuoteAdjustInitial
	}
}

// sanitizeSupplierLink strictly validates external product/supplier links so only
// safe http:// or https:// URLs can be stored or rendered (blocking javascript:, data:, etc.).
func sanitizeSupplierLink(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", nil
	}
	if len(trimmed) > 1500 {
		return "", fmt.Errorf("供应商/商品链接长度不能超过 1500 个字符")
	}
	for _, r := range trimmed {
		if r < 0x20 || r == 0x7f {
			return "", fmt.Errorf("供应商/商品链接包含无效控制字符")
		}
	}
	candidate := trimmed
	lower := strings.ToLower(candidate)
	if strings.HasPrefix(lower, "www.") {
		candidate = "https://" + candidate
	}
	parsed, err := url.Parse(candidate)
	if err != nil {
		return "", fmt.Errorf("供应商/商品链接格式无效，仅支持 http:// 或 https:// 网址")
	}
	scheme := strings.ToLower(strings.TrimSpace(parsed.Scheme))
	if scheme != "http" && scheme != "https" {
		return "", fmt.Errorf("供应商/商品链接仅支持 http:// 或 https:// 网址")
	}
	if strings.TrimSpace(parsed.Host) == "" {
		return "", fmt.Errorf("供应商/商品链接缺少有效域名")
	}
	return parsed.String(), nil
}

// sanitizeSupplierLinkOrEmpty returns the normalized http(s) URL or "" when invalid.
func sanitizeSupplierLinkOrEmpty(raw string) string {
	cleaned, err := sanitizeSupplierLink(raw)
	if err != nil {
		return ""
	}
	return cleaned
}

// extractSafeURLFromText extracts the first valid http(s) URL embedded inside plain cell text.
func extractSafeURLFromText(text string) string {
	trimmed := strings.TrimSpace(text)
	if trimmed == "" {
		return ""
	}
	if exact := sanitizeSupplierLinkOrEmpty(trimmed); exact != "" {
		return exact
	}
	if match := rawURLInTextPattern.FindString(trimmed); match != "" {
		match = strings.TrimRight(match, ".,;:!?，。；：！？")
		return sanitizeSupplierLinkOrEmpty(match)
	}
	return ""
}

func normalizeTradePricingConfig(cfg model.TradePricingConfig) model.TradePricingConfig {
	out := model.DefaultTradePricingConfig()
	if cfg.DefaultUSDCNYRate > 0 && !math.IsNaN(cfg.DefaultUSDCNYRate) && !math.IsInf(cfg.DefaultUSDCNYRate, 0) {
		out.DefaultUSDCNYRate = math.Round(cfg.DefaultUSDCNYRate*10000) / 10000
	}
	if cfg.DefaultMarkupPercent >= 0 && cfg.DefaultMarkupPercent <= 1000 && !math.IsNaN(cfg.DefaultMarkupPercent) && !math.IsInf(cfg.DefaultMarkupPercent, 0) {
		out.DefaultMarkupPercent = math.Round(cfg.DefaultMarkupPercent*100) / 100
	}
	out.AllowSalesSKULookup = cfg.AllowSalesSKULookup
	rates := make(map[string]map[string]float64)
	for monthKey, curMap := range cfg.MonthlyExchangeRates {
		m := strings.TrimSpace(monthKey)
		if !tradeMonthKeyPattern.MatchString(m) || len(curMap) == 0 {
			continue
		}
		cleanCur := make(map[string]float64)
		for cur, rate := range curMap {
			c := strings.ToUpper(strings.TrimSpace(cur))
			if !tradeCurrencyCodePattern.MatchString(c) || c == "CNY" {
				continue
			}
			if rate > 0 && !math.IsNaN(rate) && !math.IsInf(rate, 0) {
				cleanCur[c] = math.Round(rate*10000) / 10000
			}
		}
		if len(cleanCur) > 0 {
			rates[m] = cleanCur
		}
	}
	out.MonthlyExchangeRates = rates
	return out
}

// ResolveMonthlyExchangeRate resolves 1 `currency` -> CNY for the given YYYY-MM month.
func ResolveMonthlyExchangeRate(cfg model.TradePricingConfig, month, currency string) float64 {
	cur := strings.ToUpper(strings.TrimSpace(currency))
	if cur == "" || cur == "CNY" {
		return 1
	}
	m := strings.TrimSpace(month)
	if m == "" {
		m = time.Now().Format("2006-01")
	}
	if curMap, ok := cfg.MonthlyExchangeRates[m]; ok {
		if r := curMap[cur]; r > 0 {
			return r
		}
	}
	// Fallback: latest configured month that has this currency
	months := make([]string, 0, len(cfg.MonthlyExchangeRates))
	for k := range cfg.MonthlyExchangeRates {
		months = append(months, k)
	}
	sort.Sort(sort.Reverse(sort.StringSlice(months)))
	for _, mk := range months {
		if r := cfg.MonthlyExchangeRates[mk][cur]; r > 0 {
			return r
		}
	}
	switch cur {
	case "USD":
		if cfg.DefaultUSDCNYRate > 0 {
			return cfg.DefaultUSDCNYRate
		}
		return 7.20
	case "EUR":
		return 7.80
	case "GBP":
		return 9.10
	case "HKD":
		return 0.92
	case "JPY":
		return 0.048
	case "AUD":
		return 4.70
	case "CAD":
		return 5.20
	default:
		if cfg.DefaultUSDCNYRate > 0 {
			return cfg.DefaultUSDCNYRate
		}
		return 7.20
	}
}

type SupplierQuotePricingInput struct {
	CostCurrency      string
	CostUnitPrice     float64
	QuoteCurrency     string
	ExchangeRate      float64
	MarkupPercent     float64
	QuotedUnitPrice   float64
	PreferQuotedPrice bool
	Quantity          float64
	AdjustMode        string
	ParentQuote       *model.TradeSupplierQuote
	PricingConfig     model.TradePricingConfig
	Month             string
}

type SupplierQuotePricingResult struct {
	CostCurrency    string
	QuoteCurrency   string
	ExchangeRate    float64
	MarkupPercent   float64
	QuotedUnitPrice float64
	ProfitUnitCNY   float64
	ProfitTotalCNY  float64
	AdjustMode      string
}

func roundMoney2(v float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	return math.Round(v*100) / 100
}

// ComputeSupplierQuotePricing calculates marked-up selling quote price, effective
// markup %, and unit/total CNY profit across initial quoting and all 4 bargaining scenarios.
func ComputeSupplierQuotePricing(in SupplierQuotePricingInput) (SupplierQuotePricingResult, error) {
	if in.CostUnitPrice <= 0 || math.IsNaN(in.CostUnitPrice) || math.IsInf(in.CostUnitPrice, 0) {
		return SupplierQuotePricingResult{}, fmt.Errorf("供应商采购单价必须大于零")
	}
	costCur := normalizeQuoteCurrency(in.CostCurrency, "CNY")
	quoteCur := normalizeQuoteCurrency(in.QuoteCurrency, "USD")
	mode := normalizeTradeQuoteAdjustMode(in.AdjustMode)

	rate := in.ExchangeRate
	if quoteCur == "CNY" {
		rate = 1
	} else {
		if rate <= 0 && in.ParentQuote != nil && in.ParentQuote.ExchangeRate > 0 &&
			strings.EqualFold(in.ParentQuote.QuoteCurrency, quoteCur) {
			rate = in.ParentQuote.ExchangeRate
		}
		if rate <= 0 {
			rate = ResolveMonthlyExchangeRate(in.PricingConfig, in.Month, quoteCur)
		}
	}
	if rate <= 0 {
		return SupplierQuotePricingResult{}, fmt.Errorf("请填写有效的兑人民币汇率")
	}

	var costRateToCNY float64
	switch {
	case costCur == "CNY":
		costRateToCNY = 1
	case costCur == quoteCur:
		costRateToCNY = rate
	default:
		costRateToCNY = ResolveMonthlyExchangeRate(in.PricingConfig, in.Month, costCur)
	}
	costCNY := in.CostUnitPrice * costRateToCNY
	baseCostInQuote := costCNY / rate

	markup := in.MarkupPercent
	quotedPrice := in.QuotedUnitPrice

	switch mode {
	case model.TradeQuoteAdjustSupplierBargainKeepPrice:
		// Scenario 1: Procurement bargains supplier price down; quoted selling price stays locked
		// at previous round's price so company pockets the extra margin!
		locked := quotedPrice
		if locked <= 0 && in.ParentQuote != nil {
			if in.ParentQuote.QuotedUnitPrice > 0 {
				locked = in.ParentQuote.QuotedUnitPrice
			} else if in.ParentQuote.UnitPrice > 0 {
				pMarkup := in.ParentQuote.MarkupPercent
				if pMarkup == 0 && in.PricingConfig.DefaultMarkupPercent > 0 {
					pMarkup = in.PricingConfig.DefaultMarkupPercent
				}
				pCostCur := normalizeQuoteCurrency(in.ParentQuote.Currency, "CNY")
				pCostRate := 1.0
				if pCostCur != "CNY" {
					if pCostCur == quoteCur {
						pCostRate = rate
					} else {
						pCostRate = ResolveMonthlyExchangeRate(in.PricingConfig, in.Month, pCostCur)
					}
				}
				locked = (in.ParentQuote.UnitPrice * pCostRate / rate) * (1 + pMarkup/100)
			}
		}
		if locked <= 0 {
			return SupplierQuotePricingResult{}, fmt.Errorf("「砍供应商价·保原报价」模式需要有效的原对客报价")
		}
		quotedPrice = roundQuotePrice(locked)
		markup = roundMoney2(((quotedPrice * rate / costCNY) - 1) * 100)

	case model.TradeQuoteAdjustCutMarginOnly:
		// Scenario 2: Customer thinks it's too expensive; supplier cost stays, reduce markup % (or target price).
		if in.PreferQuotedPrice && quotedPrice > 0 {
			quotedPrice = roundQuotePrice(quotedPrice)
			markup = roundMoney2(((quotedPrice * rate / costCNY) - 1) * 100)
		} else {
			if markup < -99 || markup > 1000 {
				return SupplierQuotePricingResult{}, fmt.Errorf("加价利润比例需在 -99%% 到 1000%% 之间")
			}
			quotedPrice = roundQuotePrice(baseCostInQuote * (1 + markup/100))
		}

	case model.TradeQuoteAdjustSupplierBargainKeepMargin:
		// Scenario 3: Customer thinks it's too expensive; bargain supplier price down while keeping markup % unchanged.
		if markup == 0 && in.ParentQuote != nil && in.ParentQuote.MarkupPercent != 0 {
			markup = in.ParentQuote.MarkupPercent
		}
		if markup < -99 || markup > 1000 {
			return SupplierQuotePricingResult{}, fmt.Errorf("加价利润比例需在 -99%% 到 1000%% 之间")
		}
		quotedPrice = roundQuotePrice(baseCostInQuote * (1 + markup/100))

	case model.TradeQuoteAdjustBothCut:
		// Scenario 4: Large gap — bargain both supplier price AND markup %.
		if in.PreferQuotedPrice && quotedPrice > 0 {
			quotedPrice = roundQuotePrice(quotedPrice)
			markup = roundMoney2(((quotedPrice * rate / costCNY) - 1) * 100)
		} else {
			if markup < -99 || markup > 1000 {
				return SupplierQuotePricingResult{}, fmt.Errorf("加价利润比例需在 -99%% 到 1000%% 之间")
			}
			quotedPrice = roundQuotePrice(baseCostInQuote * (1 + markup/100))
		}

	default:
		// Initial quote
		if quotedPrice > 0 && (in.PreferQuotedPrice || markup == 0) {
			quotedPrice = roundQuotePrice(quotedPrice)
			markup = roundMoney2(((quotedPrice * rate / costCNY) - 1) * 100)
		} else if markup != 0 {
			if markup < -99 || markup > 1000 {
				return SupplierQuotePricingResult{}, fmt.Errorf("加价利润比例需在 -99%% 到 1000%% 之间")
			}
			quotedPrice = roundQuotePrice(baseCostInQuote * (1 + markup/100))
		}
	}

	var profitUnitCNY, profitTotalCNY float64
	if quotedPrice > 0 {
		profitUnitCNY = roundMoney2(quotedPrice*rate - costCNY)
		qty := in.Quantity
		if qty <= 0 {
			qty = 1
		}
		profitTotalCNY = roundMoney2(profitUnitCNY * qty)
	}

	return SupplierQuotePricingResult{
		CostCurrency:    costCur,
		QuoteCurrency:   quoteCur,
		ExchangeRate:    math.Round(rate*10000) / 10000,
		MarkupPercent:   roundMoney2(markup),
		QuotedUnitPrice: quotedPrice,
		ProfitUnitCNY:   profitUnitCNY,
		ProfitTotalCNY:  profitTotalCNY,
		AdjustMode:      mode,
	}, nil
}

func (s *TradeService) getPricingConfig() model.TradePricingConfig {
	if s.repo == nil {
		return model.DefaultTradePricingConfig()
	}
	settings, err := s.repo.GetSettings()
	if err != nil || settings == nil {
		return model.DefaultTradePricingConfig()
	}
	return normalizeTradePricingConfig(settings.PricingConfig)
}

// UpdatePricingConfig lets admins or trade managers update the global monthly
// exchange rates, default markup %, and salesperson SKU lookup policy.
func (s *TradeService) UpdatePricingConfig(userID int64, request *model.UpdateTradePricingConfigRequest) (*model.TradeSettings, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanViewAllOrders && !access.profile.IsAdmin {
		return nil, fmt.Errorf("只有管理员或外贸负责人可以修改全局本月汇率与报价策略")
	}
	if request == nil {
		return nil, fmt.Errorf("汇率与报价配置不能为空")
	}
	current, err := s.repo.GetSettings()
	if err != nil {
		return nil, err
	}
	next := current.PricingConfig
	if request.DefaultUSDCNYRate > 0 {
		next.DefaultUSDCNYRate = request.DefaultUSDCNYRate
	}
	if request.DefaultMarkupPercent >= 0 && request.DefaultMarkupPercent <= 1000 {
		next.DefaultMarkupPercent = request.DefaultMarkupPercent
	}
	if request.MonthlyExchangeRates != nil {
		next.MonthlyExchangeRates = request.MonthlyExchangeRates
	}
	if request.AllowSalesSKULookup != nil {
		next.AllowSalesSKULookup = *request.AllowSalesSKULookup
	}
	next = normalizeTradePricingConfig(next)
	if err := s.repo.UpdatePricingConfig(userID, next); err != nil {
		return nil, err
	}
	s.invalidateSettingsCache()
	return s.GetSettings(userID)
}

// RequoteSupplierQuote creates Round N+1 from an existing procurement quote
// using one of the 4 bargaining scenarios, automatically adopts the new round,
// updates the order item's cost/link/weight/marked-up selling price, and appends
// a brand-new row to the bound quote sheet (never modifying historical rows).
func (s *TradeService) RequoteSupplierQuote(
	userID, orderID, parentQuoteID int64,
	request *model.TradeSupplierQuoteEntry,
) (*model.SaveTradeSupplierQuotesResult, error) {
	if request == nil {
		return nil, fmt.Errorf("新一轮报价数据不能为空")
	}
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	if err := s.authorizeSupplierQuoteWrite(userID, order, true); err != nil {
		return nil, err
	}
	parent, err := s.repo.GetSupplierQuote(orderID, parentQuoteID)
	if err != nil {
		return nil, fmt.Errorf("原采购报价不存在")
	}
	item, err := s.repo.GetOrderItem(orderID, parent.OrderItemID)
	if err != nil {
		return nil, fmt.Errorf("对应产品不存在")
	}

	// Build a normalized entry inheriting parent defaults when omitted
	entry := *request
	entry.OrderItemID = parent.OrderItemID
	entry.ParentQuoteID = &parent.ID
	if entry.SupplierID <= 0 && strings.TrimSpace(entry.SupplierName) == "" && parent.SupplierID != nil {
		entry.SupplierID = *parent.SupplierID
	}
	if strings.TrimSpace(entry.SupplierWebsiteName) == "" {
		entry.SupplierWebsiteName = parent.SupplierWebsiteName
	}
	if strings.TrimSpace(entry.SupplierLink) == "" {
		entry.SupplierLink = parent.SupplierLink
	}
	if entry.SalespersonID == nil && parent.SalespersonID != nil {
		id := *parent.SalespersonID
		entry.SalespersonID = &id
	}
	if strings.TrimSpace(entry.Currency) == "" {
		entry.Currency = parent.Currency
	}
	if entry.UnitPrice <= 0 {
		entry.UnitPrice = parent.UnitPrice
	}
	if strings.TrimSpace(entry.QuoteCurrency) == "" {
		entry.QuoteCurrency = parent.QuoteCurrency
	}
	if entry.ExchangeRate <= 0 {
		entry.ExchangeRate = parent.ExchangeRate
	}
	if entry.LeadTimeDays <= 0 {
		entry.LeadTimeDays = parent.LeadTimeDays
	}
	if entry.WeightKG <= 0 && parent.WeightKG > 0 {
		entry.WeightKG = parent.WeightKG
	}
	if entry.MOQ <= 0 && parent.MOQ > 0 {
		entry.MOQ = parent.MOQ
	}
	if strings.TrimSpace(entry.ValidUntil) == "" && parent.ValidUntil != nil {
		entry.ValidUntil = parent.ValidUntil.Format("2006-01-02")
	}
	entry.AdjustMode = normalizeTradeQuoteAdjustMode(entry.AdjustMode)
	if entry.AdjustMode == model.TradeQuoteAdjustInitial {
		entry.AdjustMode = model.TradeQuoteAdjustBothCut
	}
	autoSel := true
	if entry.AutoSelect != nil {
		autoSel = *entry.AutoSelect
	}
	entry.AutoSelect = &autoSel

	syncFlag := true
	if entry.SyncToSheet != nil {
		syncFlag = *entry.SyncToSheet
	}

	// Delegate into SaveSupplierQuotes which handles supplier creation, pricing engine,
	// round numbering, auto-select, and append-only sheet sync in one consistent flow!
	_ = item
	return s.SaveSupplierQuotes(userID, orderID, &model.SaveTradeSupplierQuotesRequest{
		Quotes:      []model.TradeSupplierQuoteEntry{entry},
		SyncToSheet: &syncFlag,
	})
}
