package service

import (
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"yaerp/internal/model"
)

type tradeBossCacheEntry struct {
	report    *model.TradeBossReport
	expiresAt time.Time
}

type tradeBossReportCache struct {
	mu      sync.RWMutex
	entries map[string]tradeBossCacheEntry
}

func (c *tradeBossReportCache) get(key string) (*model.TradeBossReport, bool) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	entry, ok := c.entries[key]
	if !ok || time.Now().After(entry.expiresAt) {
		return nil, false
	}
	return entry.report, true
}

func (c *tradeBossReportCache) set(key string, report *model.TradeBossReport, ttl time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.entries == nil {
		c.entries = make(map[string]tradeBossCacheEntry, 16)
	}
	if len(c.entries) >= 32 {
		c.entries = make(map[string]tradeBossCacheEntry, 16)
	}
	c.entries[key] = tradeBossCacheEntry{report: report, expiresAt: time.Now().Add(ttl)}
}

func (c *tradeBossReportCache) invalidate() {
	c.mu.Lock()
	c.entries = nil
	c.mu.Unlock()
}

var ErrTradeBossDenied = errors.New("仅管理员或业务负责人可以查看老板面板")

const (
	tradeBossPeriodMonth = "month"
	tradeBossPeriodYear  = "year"
	tradeBossRankLimit   = 10
	tradeBossOrderLimit  = 500
)

// BossReport is the boss panel for a month (period "month") or a year
// (period "year"). Orders count in the period they were completed in.
func (s *TradeService) BossReport(userID int64, period string, year, month int) (*model.TradeBossReport, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanViewAllOrders {
		return nil, ErrTradeBossDenied
	}
	now := time.Now()
	modules := s.Modules()
	cacheKey := fmt.Sprintf("%s|%d|%d|%d", period, year, month, modules.SettlementStartDay)
	if cached, ok := s.bossCache.get(cacheKey); ok {
		return cached, nil
	}
	orders, err := s.repo.ListOrdersForProfit()
	if err != nil {
		return nil, err
	}
	_, current, previous, rangeErr := tradeBossRanges(period, year, month, now, modules)
	var items []model.TradeOrderItem
	if rangeErr == nil {
		location := now.Location()
		relevantIDs := make([]int64, 0, len(orders))
		for index := range orders {
			order := &orders[index]
			if order.Stage == model.TradeStageCancelled {
				continue
			}
			if order.Stage != model.TradeStageCompleted {
				relevantIDs = append(relevantIDs, order.ID)
				continue
			}
			sm := tradeOrderSettlementMonth(order, modules, location)
			if current.holds(sm) || previous.holds(sm) {
				relevantIDs = append(relevantIDs, order.ID)
			}
		}
		itemsByOrder, err := s.repo.ListOrderItemsByOrderIDs(relevantIDs)
		if err != nil {
			return nil, err
		}
		items = make([]model.TradeOrderItem, 0, len(relevantIDs))
		for _, id := range relevantIDs {
			items = append(items, itemsByOrder[id]...)
		}
	} else {
		items, err = s.repo.ListAllOrderItems()
	}
	if err != nil {
		return nil, err
	}
	parcels, err := s.repo.ListParcelOrderIDs()
	if err != nil {
		return nil, err
	}
	for index := range orders {
		if parcels[orders[index].ID] {
			// Only presence matters to the profit rules (parcel freight is a cost).
			orders[index].Parcels = []model.TradeParcel{{ParcelNo: 1}}
		}
	}
	report, err := buildTradeBossReport(orders, items, period, year, month, now, modules)
	if err == nil && report != nil {
		s.bossCache.set(cacheKey, report, 15*time.Second)
	}
	return report, err
}

// tradeBossRange is the period being reported: deal dates in [start, end)
// and settlement months starting with monthPrefix ("2026-11" or "2026-").
type tradeBossRange struct {
	start, end  time.Time
	year        int
	month       int
	label       string
	monthPrefix string
}

func (r tradeBossRange) holds(settlementMonth string) bool {
	return settlementMonth != "" && strings.HasPrefix(settlementMonth, r.monthPrefix)
}

func tradeBossRanges(period string, year, month int, now time.Time, modules model.TradeModules) (string, tradeBossRange, tradeBossRange, error) {
	location := now.Location()
	if period == "" {
		period = tradeBossPeriodMonth
	}
	defaultYear, defaultMonth := now.Year(), int(now.Month())
	if sm := modules.SettlementMonthFor(now); len(sm) == 7 {
		if y, err := strconv.Atoi(sm[:4]); err == nil && y >= 2000 {
			defaultYear = y
		}
		if m, err := strconv.Atoi(sm[5:7]); err == nil && m >= 1 && m <= 12 {
			defaultMonth = m
		}
	}
	if year == 0 {
		year = defaultYear
	}
	if year < 2000 || year > 2200 {
		return "", tradeBossRange{}, tradeBossRange{}, fmt.Errorf("年份无效")
	}
	switch period {
	case tradeBossPeriodMonth:
		if month == 0 {
			month = defaultMonth
		}
		if month < 1 || month > 12 {
			return "", tradeBossRange{}, tradeBossRange{}, fmt.Errorf("月份无效")
		}
		monthRange := func(first time.Time) tradeBossRange {
			start, end := modules.SettlementRange(first.Year(), first.Month(), location)
			return tradeBossRange{
				start:       start,
				end:         end,
				year:        first.Year(),
				month:       int(first.Month()),
				label:       first.Format("2006年1月"),
				monthPrefix: first.Format("2006-01"),
			}
		}
		first := time.Date(year, time.Month(month), 1, 0, 0, 0, 0, location)
		return period, monthRange(first), monthRange(first.AddDate(0, -1, 0)), nil
	case tradeBossPeriodYear:
		yearRange := func(y int) tradeBossRange {
			start, _ := modules.SettlementRange(y, time.January, location)
			end, _ := modules.SettlementRange(y+1, time.January, location)
			return tradeBossRange{
				start:       start,
				end:         end,
				year:        y,
				label:       fmt.Sprintf("%d年", y),
				monthPrefix: fmt.Sprintf("%04d-", y),
			}
		}
		return period, yearRange(year), yearRange(year - 1), nil
	default:
		return "", tradeBossRange{}, tradeBossRange{}, fmt.Errorf("报表周期只能是 month 或 year")
	}
}

func tradeOrderCompletedAt(order *model.TradeOrder) time.Time {
	if !order.StageUpdatedAt.IsZero() {
		return order.StageUpdatedAt
	}
	return order.UpdatedAt
}

// tradeOrderPeriodDate is the day an order counts on: its deal date, or for
// older orders without one, when it was completed.
func tradeOrderPeriodDate(order *model.TradeOrder) time.Time {
	if order.DealDate != nil {
		return *order.DealDate
	}
	return tradeOrderCompletedAt(order)
}

func tradeOrderSettlementMonth(order *model.TradeOrder, modules model.TradeModules, location *time.Location) string {
	if order.SettlementMonth != "" {
		return order.SettlementMonth
	}
	return modules.SettlementMonthFor(tradeOrderPeriodDate(order).In(location))
}

func buildTradeBossReport(
	orders []model.TradeOrder,
	items []model.TradeOrderItem,
	period string,
	year, month int,
	now time.Time,
	modules model.TradeModules,
) (*model.TradeBossReport, error) {
	period, current, previous, err := tradeBossRanges(period, year, month, now, modules)
	if err != nil {
		return nil, err
	}
	location := now.Location()
	itemsByOrder := make(map[int64][]model.TradeOrderItem)
	for _, item := range items {
		itemsByOrder[item.OrderID] = append(itemsByOrder[item.OrderID], item)
	}
	report := &model.TradeBossReport{
		Period: period, Year: current.year, Label: current.label, PreviousLabel: previous.label,
		StartDate:      current.start.Format("2006-01-02"),
		EndDate:        current.end.AddDate(0, 0, -1).Format("2006-01-02"),
		Trend:          tradeBossTrendBuckets(period, current),
		Customers:      []model.TradeBossBreakdown{},
		Owners:         []model.TradeBossBreakdown{},
		Salespersons:   []model.TradeBossSalespersonSummary{},
		Products:       []model.TradeBossBreakdown{},
		Suppliers:      []model.TradeBossBreakdown{},
		PipelineStages: []model.TradeBossPipelineStage{},
		Currencies:     []model.TradeBossCurrencySummary{},
		Orders:         []model.TradeBossOrderSummary{},
		TotalOrders:    int64(len(orders)),
		AvailableYears: []int{},
	}
	if period == tradeBossPeriodMonth {
		report.Month = current.month
	}
	years := map[int]bool{now.Year(): true, current.year: true}
	customers := map[string]*model.TradeBossBreakdown{}
	owners := map[string]*model.TradeBossBreakdown{}
	salespersons := map[string]*model.TradeBossSalespersonSummary{}
	prevSalespersons := map[string]*model.TradeBossSalespersonSummary{}
	salespersonSKUs := map[string]map[string]bool{}
	products := map[string]*model.TradeBossBreakdown{}
	suppliers := map[string]*model.TradeBossBreakdown{}
	pipelineByStage := map[string]*model.TradeBossPipelineStage{}
	currencies := map[string]*model.TradeBossCurrencySummary{}

	salespersonKey := func(ownerID int64, ownerName string) (string, string) {
		label := firstNonEmptyTrade(strings.TrimSpace(ownerName), "未分配")
		key := strings.ToUpper(label)
		if ownerID > 0 {
			key = fmt.Sprintf("ID:%d", ownerID)
		}
		return key, label
	}

	getSalesperson := func(ownerID int64, ownerName string) (string, *model.TradeBossSalespersonSummary) {
		key, label := salespersonKey(ownerID, ownerName)
		entry := salespersons[key]
		if entry == nil {
			entry = &model.TradeBossSalespersonSummary{OwnerID: ownerID, OwnerName: label}
			salespersons[key] = entry
			salespersonSKUs[key] = map[string]bool{}
		}
		return key, entry
	}

	getPrevSalesperson := func(ownerID int64, ownerName string) *model.TradeBossSalespersonSummary {
		key, label := salespersonKey(ownerID, ownerName)
		entry := prevSalespersons[key]
		if entry == nil {
			entry = &model.TradeBossSalespersonSummary{OwnerID: ownerID, OwnerName: label}
			prevSalespersons[key] = entry
		}
		return entry
	}

	for index := range orders {
		order := &orders[index]
		if order.Stage == model.TradeStageCancelled {
			continue
		}
		orderItems := itemsByOrder[order.ID]
		profit := buildTradeProfitSummary(order, orderItems)
		completed := order.Stage == model.TradeStageCompleted
		if !completed {
			report.ActiveOrders++
			report.ActiveRevenueCNY += profit.RevenueCNY
			stageBucket := pipelineByStage[order.Stage]
			if stageBucket == nil {
				stageBucket = &model.TradeBossPipelineStage{
					Stage: order.Stage,
					Label: tradeStageLabel(order.Stage),
				}
				pipelineByStage[order.Stage] = stageBucket
			}
			stageBucket.Orders++
			stageBucket.RevenueCNY += profit.RevenueCNY
			if !profit.CostComplete {
				stageBucket.MissingCostOrders++
				report.ActiveMissingCostOrders++
			}
		}
		if !completed && order.DealDate == nil {
			continue
		}
		periodDate := tradeOrderPeriodDate(order).In(location)
		settlementMonth := tradeOrderSettlementMonth(order, modules, location)
		if len(settlementMonth) >= 4 {
			if year, err := strconv.Atoi(settlementMonth[:4]); err == nil {
				years[year] = true
			}
		}
		inCurrent := current.holds(settlementMonth)
		if previous.holds(settlementMonth) {
			addTradeBossSale(&report.Previous, profit)
			if completed {
				addTradeBossOrder(&report.Previous, profit)
				if profit.Finalized {
					prevSP := getPrevSalesperson(order.OwnerID, order.OwnerName)
					prevSP.RevenueCNY += profit.RevenueCNY
					prevSP.ProfitAmountCNY += profit.ProfitAmountCNY
				}
			}
		}
		if !inCurrent {
			continue
		}
		bucket := &report.Trend[tradeBossTrendIndex(period, current, settlementMonth, periodDate, len(report.Trend))]
		addTradeBossSale(&report.Summary, profit)
		spKey, sp := getSalesperson(order.OwnerID, order.OwnerName)
		sp.SalesOrders++
		bucket.SalesOrders++
		if profit.ExchangeRateCNY > 0 {
			bucket.SalesRevenueCNY += profit.RevenueCNY
		}
		if !completed {
			continue
		}
		addTradeBossOrder(&report.Summary, profit)
		sp.CompletedOrders++
		if order.Source == "ai_import" {
			sp.AIImportedOrders++
		}
		bucket.CompletedOrders++
		currency := strings.ToUpper(firstNonEmptyTrade(profit.Currency, "未设置"))
		for _, item := range orderItems {
			effQty := item.Quantity - item.CancelledQuantity
			if effQty < 0 {
				effQty = 0
			}
			sp.TotalQuantity += effQty
			if effQty > 0 {
				if skuKey := strings.ToUpper(strings.TrimSpace(firstNonEmptyTrade(item.SKU, item.ProductName))); skuKey != "" {
					salespersonSKUs[spKey][skuKey] = true
				}
			}
		}
		summaryRow := tradeBossOrderSummary(order, orderItems, profit, currency, periodDate, settlementMonth)
		summaryRow.TrendKey = bucket.Key
		report.Orders = append(report.Orders, summaryRow)
		if !profit.Finalized {
			sp.IncompleteOrders++
			continue
		}
		sp.FinalizedOrders++
		if profit.ProfitAmountCNY < 0 {
			sp.LossOrders++
		}
		sp.RevenueCNY += profit.RevenueCNY
		sp.ProductCostCNY += profit.ProductCost * profit.ExchangeRateCNY
		sp.FreightCostCNY += profit.FreightCostCNY
		sp.TotalCostCNY += profit.TotalCostCNY
		sp.ProfitAmountCNY += profit.ProfitAmountCNY
		bucket.FinalizedOrders++
		bucket.RevenueCNY += profit.RevenueCNY
		bucket.TotalCostCNY += profit.TotalCostCNY
		bucket.ProfitAmountCNY += profit.ProfitAmountCNY

		addTradeBossBreakdown(customers, firstNonEmptyTrade(order.CustomerName, "未命名客户"), 1, 0, profit.RevenueCNY, profit.TotalCostCNY)
		addTradeBossBreakdown(owners, firstNonEmptyTrade(order.OwnerName, "未分配"), 1, 0, profit.RevenueCNY, profit.TotalCostCNY)
		itemSupplierByID := make(map[int64]string, len(orderItems))
		itemSupplierByLine := make(map[int]string, len(orderItems))
		for _, raw := range orderItems {
			sup := strings.TrimSpace(raw.SupplierName)
			if sup == "" {
				continue
			}
			if raw.ID > 0 {
				itemSupplierByID[raw.ID] = sup
			}
			if raw.LineNo > 0 {
				itemSupplierByLine[raw.LineNo] = sup
			}
		}
		isBundledNoUnit := profit.PricingMode == model.TradePricingModeOrdoroBundled && profit.RevenueCNY > 0 && profit.GoodsRevenue <= 0
		activeQtyTotal := 0.0
		if isBundledNoUnit {
			for _, l := range profit.Lines {
				if l.Quantity > 0 {
					activeQtyTotal += l.Quantity
				}
			}
		}
		counted := map[string]bool{}
		countedSuppliers := map[string]bool{}
		for _, line := range profit.Lines {
			sku := strings.TrimSpace(firstNonEmptyTrade(line.SKU, line.ProductName))
			lineRevCNY := line.Revenue * profit.ExchangeRateCNY
			if isBundledNoUnit && activeQtyTotal > 0 && line.Quantity > 0 {
				lineRevCNY = profit.RevenueCNY * (line.Quantity / activeQtyTotal)
			}
			lineCostCNY := line.PurchaseCost * profit.ExchangeRateCNY
			if sku != "" {
				var orderCount int64
				if key := strings.ToUpper(sku); !counted[key] {
					counted[key] = true
					orderCount = 1
				}
				addTradeBossBreakdown(products, sku, orderCount, line.Quantity, lineRevCNY, lineCostCNY)
			}
			supplierName := itemSupplierByID[line.OrderItemID]
			if supplierName == "" && line.LineNo > 0 {
				supplierName = itemSupplierByLine[line.LineNo]
			}
			if supplierName != "" && lineCostCNY > 0 {
				var supOrderCount int64
				if key := strings.ToUpper(supplierName); !countedSuppliers[key] {
					countedSuppliers[key] = true
					supOrderCount = 1
				}
				addTradeBossBreakdown(suppliers, supplierName, supOrderCount, line.Quantity, lineRevCNY, lineCostCNY)
			}
		}
		summary := currencies[currency]
		if summary == nil {
			summary = &model.TradeBossCurrencySummary{Currency: currency}
			currencies[currency] = summary
		}
		summary.OrderCount++
		summary.Revenue += profit.Revenue
		summary.GoodsRevenue += profit.GoodsRevenue
		summary.FreightRevenue += profit.FreightRevenue
		summary.ProductCost += profit.ProductCost
		summary.ActualFreightCost += profit.ActualFreightCost
		summary.AdditionalCost += profit.AdditionalCost
		summary.TotalCost += profit.TotalCost
		summary.FreightProfit += profit.FreightProfit
		summary.ProfitAmount += profit.ProfitAmount
	}

	finishTradeBossSummary(&report.Summary)
	finishTradeBossSummary(&report.Previous)
	for index := range report.Trend {
		point := &report.Trend[index]
		if point.RevenueCNY != 0 {
			point.ProfitMargin = point.ProfitAmountCNY / point.RevenueCNY * 100
		}
	}
	report.Customers = rankTradeBossBreakdown(customers)
	report.Owners = rankTradeBossBreakdown(owners)
	report.Salespersons = buildTradeBossSalespersons(salespersons, prevSalespersons, salespersonSKUs, report.Summary.ProfitAmountCNY)
	report.Products = rankTradeBossBreakdown(products)
	report.Suppliers = rankTradeBossSuppliers(suppliers)
	for _, stage := range tradeStageOrder {
		if stage == model.TradeStageCompleted {
			continue
		}
		if bucket := pipelineByStage[stage]; bucket != nil && bucket.Orders > 0 {
			report.PipelineStages = append(report.PipelineStages, *bucket)
		}
	}
	for _, summary := range currencies {
		if summary.Revenue != 0 {
			summary.ProfitMargin = summary.ProfitAmount / summary.Revenue * 100
		}
		report.Currencies = append(report.Currencies, *summary)
	}
	sort.Slice(report.Currencies, func(a, b int) bool { return report.Currencies[a].Currency < report.Currencies[b].Currency })
	sort.Slice(report.Orders, func(a, b int) bool { return report.Orders[a].CompletedAt.After(report.Orders[b].CompletedAt) })
	if len(report.Orders) > tradeBossOrderLimit {
		report.Orders = report.Orders[:tradeBossOrderLimit]
	}
	for candidate := range years {
		report.AvailableYears = append(report.AvailableYears, candidate)
	}
	sort.Sort(sort.Reverse(sort.IntSlice(report.AvailableYears)))
	return report, nil
}

func tradeBossTrendBuckets(period string, current tradeBossRange) []model.TradeBossTrendPoint {
	if period == tradeBossPeriodYear {
		points := make([]model.TradeBossTrendPoint, 12)
		for index := range points {
			points[index] = model.TradeBossTrendPoint{
				Key:   fmt.Sprintf("%04d-%02d", current.year, index+1),
				Label: fmt.Sprintf("%d月", index+1),
			}
		}
		return points
	}
	points := make([]model.TradeBossTrendPoint, 0, 31)
	for day := current.start; day.Before(current.end); day = day.AddDate(0, 0, 1) {
		label := fmt.Sprintf("%d日", day.Day())
		if current.start.Day() != 1 {
			label = fmt.Sprintf("%d/%d", int(day.Month()), day.Day())
		}
		points = append(points, model.TradeBossTrendPoint{Key: day.Format("2006-01-02"), Label: label})
	}
	return points
}

// tradeBossTrendIndex picks the month of a yearly report or the day of a
// monthly one; a deal moved into another cycle by hand lands on its edge.
func tradeBossTrendIndex(period string, current tradeBossRange, settlementMonth string, date time.Time, buckets int) int {
	index := 0
	if period == tradeBossPeriodYear {
		if len(settlementMonth) >= 7 {
			month, _ := strconv.Atoi(settlementMonth[5:7])
			index = month - 1
		}
	} else {
		day := time.Date(date.Year(), date.Month(), date.Day(), 0, 0, 0, 0, current.start.Location())
		index = int(day.Sub(current.start).Hours() / 24)
	}
	return min(max(index, 0), buckets-1)
}

func addTradeBossSale(summary *model.TradeBossPeriodSummary, profit *model.TradeProfitSummary) {
	summary.SalesOrders++
	if profit.ExchangeRateCNY > 0 {
		summary.SalesRevenueCNY += profit.RevenueCNY
	} else {
		summary.SalesMissingRateOrders++
	}
}

func addTradeBossOrder(summary *model.TradeBossPeriodSummary, profit *model.TradeProfitSummary) {
	summary.CompletedOrders++
	if !profit.Finalized {
		summary.IncompleteOrders++
		return
	}
	rate := profit.ExchangeRateCNY
	summary.FinalizedOrders++
	summary.RevenueCNY += profit.RevenueCNY
	summary.GoodsRevenueCNY += profit.GoodsRevenue * rate
	summary.FreightRevenueCNY += profit.FreightRevenueCNY
	summary.FeeRevenueCNY += profit.FeeRevenue * rate
	summary.ProductCostCNY += profit.ProductCost * rate
	summary.FreightCostCNY += profit.FreightCostCNY
	summary.AdditionalCostCNY += profit.AdditionalCost * rate
	summary.TotalCostCNY += profit.TotalCostCNY
	summary.ProfitAmountCNY += profit.ProfitAmountCNY
	switch {
	case profit.ProfitAmountCNY > 0:
		summary.ProfitableOrders++
	case profit.ProfitAmountCNY < 0:
		summary.LossOrders++
	}
}

func finishTradeBossSummary(summary *model.TradeBossPeriodSummary) {
	if summary.RevenueCNY != 0 {
		summary.ProfitMargin = summary.ProfitAmountCNY / summary.RevenueCNY * 100
	}
	if summary.FinalizedOrders > 0 {
		summary.AverageProfitCNY = summary.ProfitAmountCNY / float64(summary.FinalizedOrders)
	}
}

func addTradeBossBreakdown(entries map[string]*model.TradeBossBreakdown, label string, orders int64, quantity, revenue, cost float64) {
	key := strings.ToUpper(strings.TrimSpace(label))
	entry := entries[key]
	if entry == nil {
		entry = &model.TradeBossBreakdown{Key: key, Label: strings.TrimSpace(label)}
		entries[key] = entry
	}
	entry.Orders += orders
	entry.Quantity += quantity
	entry.RevenueCNY += revenue
	entry.CostCNY += cost
	entry.ProfitAmountCNY += revenue - cost
}

func rankTradeBossBreakdown(entries map[string]*model.TradeBossBreakdown) []model.TradeBossBreakdown {
	result := make([]model.TradeBossBreakdown, 0, len(entries))
	for _, entry := range entries {
		if entry.RevenueCNY != 0 {
			entry.ProfitMargin = entry.ProfitAmountCNY / entry.RevenueCNY * 100
		}
		result = append(result, *entry)
	}
	sort.Slice(result, func(a, b int) bool {
		if result[a].ProfitAmountCNY != result[b].ProfitAmountCNY {
			return result[a].ProfitAmountCNY > result[b].ProfitAmountCNY
		}
		return result[a].Label < result[b].Label
	})
	if len(result) > tradeBossRankLimit {
		result = result[:tradeBossRankLimit]
	}
	return result
}

func rankTradeBossSuppliers(entries map[string]*model.TradeBossBreakdown) []model.TradeBossBreakdown {
	result := make([]model.TradeBossBreakdown, 0, len(entries))
	for _, entry := range entries {
		if entry.RevenueCNY != 0 {
			entry.ProfitMargin = entry.ProfitAmountCNY / entry.RevenueCNY * 100
		}
		result = append(result, *entry)
	}
	sort.Slice(result, func(a, b int) bool {
		if result[a].CostCNY != result[b].CostCNY {
			return result[a].CostCNY > result[b].CostCNY
		}
		if result[a].Orders != result[b].Orders {
			return result[a].Orders > result[b].Orders
		}
		return result[a].Label < result[b].Label
	})
	if len(result) > tradeBossRankLimit {
		result = result[:tradeBossRankLimit]
	}
	return result
}

func buildTradeBossSalespersons(
	entries map[string]*model.TradeBossSalespersonSummary,
	previous map[string]*model.TradeBossSalespersonSummary,
	skus map[string]map[string]bool,
	totalProfitCNY float64,
) []model.TradeBossSalespersonSummary {
	result := make([]model.TradeBossSalespersonSummary, 0, len(entries))
	for key, entry := range entries {
		entry.DistinctSKUs = int64(len(skus[key]))
		if prev := previous[key]; prev != nil {
			entry.PreviousProfitCNY = prev.ProfitAmountCNY
			entry.PreviousRevenueCNY = prev.RevenueCNY
		}
		if entry.FinalizedOrders > 0 {
			entry.AvgOrderProfitCNY = entry.ProfitAmountCNY / float64(entry.FinalizedOrders)
		}
		if entry.RevenueCNY != 0 {
			entry.ProfitMargin = entry.ProfitAmountCNY / entry.RevenueCNY * 100
		}
		if totalProfitCNY > 0 && entry.ProfitAmountCNY > 0 {
			entry.ProfitSharePct = entry.ProfitAmountCNY / totalProfitCNY * 100
		}
		result = append(result, *entry)
	}
	sort.Slice(result, func(a, b int) bool {
		if result[a].ProfitAmountCNY != result[b].ProfitAmountCNY {
			return result[a].ProfitAmountCNY > result[b].ProfitAmountCNY
		}
		if result[a].RevenueCNY != result[b].RevenueCNY {
			return result[a].RevenueCNY > result[b].RevenueCNY
		}
		if result[a].CompletedOrders != result[b].CompletedOrders {
			return result[a].CompletedOrders > result[b].CompletedOrders
		}
		return result[a].OwnerName < result[b].OwnerName
	})
	return result
}

func tradeBossOrderSummary(
	order *model.TradeOrder,
	rawItems []model.TradeOrderItem,
	profit *model.TradeProfitSummary,
	currency string,
	completedAt time.Time,
	settlementMonth string,
) model.TradeBossOrderSummary {
	itemMetaByID := make(map[int64]model.TradeOrderItem, len(rawItems))
	itemMetaByLine := make(map[int]model.TradeOrderItem, len(rawItems))
	for _, raw := range rawItems {
		if raw.ID > 0 {
			itemMetaByID[raw.ID] = raw
		}
		if raw.LineNo > 0 {
			itemMetaByLine[raw.LineNo] = raw
		}
	}
	rate := profit.ExchangeRateCNY
	isBundledNoUnit := profit.PricingMode == model.TradePricingModeOrdoroBundled && profit.RevenueCNY > 0 && profit.GoodsRevenue <= 0
	activeQtyTotal := 0.0
	if isBundledNoUnit {
		for _, line := range profit.Lines {
			if line.Quantity > 0 {
				activeQtyTotal += line.Quantity
			}
		}
	}
	itemSummaries := make([]model.TradeBossOrderItemSummary, 0, len(profit.Lines))
	for _, line := range profit.Lines {
		meta := itemMetaByID[line.OrderItemID]
		if meta.ID == 0 && line.LineNo > 0 {
			meta = itemMetaByLine[line.LineNo]
		}
		revCNY := 0.0
		costCNY := 0.0
		profitCNY := 0.0
		lineMargin := line.ProfitMargin
		if rate > 0 {
			costCNY = line.PurchaseCost * rate
			if isBundledNoUnit && activeQtyTotal > 0 && line.Quantity > 0 {
				// In Ordoro bundled mode, allocate net order revenue proportionally
				// by quantity instead of showing misleading negative per-line profits.
				revCNY = profit.RevenueCNY * (line.Quantity / activeQtyTotal)
			} else {
				revCNY = line.Revenue * rate
			}
			profitCNY = revCNY - costCNY
			if revCNY > 0 {
				lineMargin = profitCNY / revCNY * 100
			}
		}
		itemSummaries = append(itemSummaries, model.TradeBossOrderItemSummary{
			ID:                line.OrderItemID,
			LineNo:            line.LineNo,
			SKU:               line.SKU,
			ProductName:       line.ProductName,
			Specification:     meta.Specification,
			Quantity:          line.Quantity,
			Unit:              firstNonEmptyTrade(meta.Unit, "件"),
			SalesUnitPrice:    line.SalesUnitPrice,
			Revenue:           line.Revenue,
			RevenueCNY:        revCNY,
			SupplierName:      meta.SupplierName,
			PurchaseCurrency:  line.PurchaseCurrency,
			PurchaseUnitPrice: line.PurchaseUnitPrice,
			PurchaseCostCNY:   costCNY,
			ProfitCNY:         profitCNY,
			ProfitMargin:      lineMargin,
			CostComplete:      line.CostComplete,
		})
	}
	dealDate := ""
	if order.DealDate != nil {
		dealDate = order.DealDate.Format("2006-01-02")
	}
	aiNote := ""
	if order.Source == "ai_import" {
		aiNote = firstNonEmptyTrade(strings.TrimSpace(order.Notes), "AI 自动导入已完成订单")
		if len([]rune(aiNote)) > 160 {
			aiNote = string([]rune(aiNote)[:160]) + "…"
		}
	}
	return model.TradeBossOrderSummary{
		ID: order.ID, OrderNo: order.OrderNo, Title: order.Title,
		CustomerName: order.CustomerName, OwnerID: order.OwnerID, OwnerName: order.OwnerName,
		Stage: order.Stage, Source: order.Source, AIImportID: order.AIImportID, AIImportNote: aiNote,
		DealDate: dealDate, SettlementMonth: settlementMonth,
		Currency: currency, Revenue: profit.Revenue, GoodsRevenue: profit.GoodsRevenue,
		FreightRevenue: profit.FreightRevenue, TotalCost: profit.TotalCost,
		ActualFreightCost: profit.ActualFreightCost, FreightProfit: profit.FreightProfit,
		ProfitAmount: profit.ProfitAmount, ProfitMargin: profit.ProfitMargin,
		RevenueCNY: profit.RevenueCNY, TotalCostCNY: profit.TotalCostCNY,
		ProfitAmountCNY: profit.ProfitAmountCNY, FreightProfitCNY: profit.FreightProfitCNY,
		CostComplete: profit.CostComplete, CNYComplete: profit.CNYComplete,
		Finalized: profit.Finalized, Warnings: profit.Warnings, Items: itemSummaries,
		CompletedAt: completedAt, UpdatedAt: order.UpdatedAt,
	}
}
