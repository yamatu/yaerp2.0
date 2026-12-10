package service

import (
	"fmt"
	"strings"
	"time"
)

// toolGetBossProfitReport exposes the Boss Panel monthly/yearly salesperson
// profit summary and per-order SKU breakdown to the AI Agent under strict
// boss-report permission enforcement.
func (s *AIService) toolGetBossProfitReport(userID int64, args map[string]any) (*toolExecutionResult, error) {
	if s.tradeService == nil {
		return nil, fmt.Errorf("ERP Agent 尚未启用")
	}
	period, _ := stringArgWithDefault(args, "period", "month")
	if period != "year" {
		period = "month"
	}
	now := time.Now()
	year, _ := intArgWithDefault(args, "year", now.Year())
	month, _ := intArgWithDefault(args, "month", int(now.Month()))
	ownerFilter, _ := stringArgWithDefault(args, "owner_name", "")
	ownerFilterLower := strings.ToLower(strings.TrimSpace(ownerFilter))

	report, err := s.tradeService.BossReport(userID, period, year, month)
	if err != nil {
		return nil, err
	}

	salespersons := report.Salespersons
	orders := report.Orders
	if ownerFilterLower != "" {
		filteredSP := make([]any, 0)
		for _, sp := range report.Salespersons {
			if strings.Contains(strings.ToLower(sp.OwnerName), ownerFilterLower) {
				filteredSP = append(filteredSP, sp)
			}
		}
		filteredOrd := make([]any, 0)
		for _, ord := range report.Orders {
			if strings.Contains(strings.ToLower(ord.OwnerName), ownerFilterLower) {
				filteredOrd = append(filteredOrd, ord)
			}
		}
		return &toolExecutionResult{
			Data: map[string]any{
				"period":       report.Period,
				"label":        report.Label,
				"start_date":   report.StartDate,
				"end_date":     report.EndDate,
				"owner_filter": ownerFilter,
				"summary":      report.Summary,
				"salespersons": filteredSP,
				"orders":       filteredOrd,
				"boss_url":     "/trade?view=boss",
			},
			Summary: fmt.Sprintf("已读取 %s 老板利润报表（筛选业务员 %s，命中 %d 单）", report.Label, ownerFilter, len(filteredOrd)),
		}, nil
	}

	if len(orders) > 40 {
		orders = orders[:40]
	}
	return &toolExecutionResult{
		Data: map[string]any{
			"period":                     report.Period,
			"label":                      report.Label,
			"start_date":                 report.StartDate,
			"end_date":                   report.EndDate,
			"summary":                    report.Summary,
			"previous":                   report.Previous,
			"salespersons":               salespersons,
			"products":                   report.Products,
			"suppliers":                  report.Suppliers,
			"pipeline_stages":            report.PipelineStages,
			"active_orders":              report.ActiveOrders,
			"active_missing_cost_orders": report.ActiveMissingCostOrders,
			"orders":                     orders,
			"total_orders":               len(report.Orders),
			"boss_url":                   "/trade?view=boss",
		},
		Summary: fmt.Sprintf("已读取 %s 老板利润报表：%d 位业务员，%d 笔完成订单，人民币利润 %.2f", report.Label, len(salespersons), report.Summary.CompletedOrders, report.Summary.ProfitAmountCNY),
	}, nil
}

// toolExportERPToSheet bridges ERP data directly into a styled live online
// YaERP spreadsheet workbook/sheet with live Excel formulas.
func (s *AIService) toolExportERPToSheet(userID int64, args map[string]any) (*toolExecutionResult, error) {
	if s.tradeService == nil {
		return nil, fmt.Errorf("ERP Agent 尚未启用")
	}
	kind, _ := stringArgWithDefault(args, "kind", "boss_profit")
	title, _ := stringArgWithDefault(args, "title", "")
	period, _ := stringArgWithDefault(args, "period", "month")
	year, _ := intArgWithDefault(args, "year", time.Now().Year())
	month, _ := intArgWithDefault(args, "month", int(time.Now().Month()))
	wbIDInt, _ := intArgWithDefault(args, "workbook_id", 0)
	ordIDInt, _ := intArgWithDefault(args, "order_id", 0)
	workbookID := int64(wbIDInt)
	orderID := int64(ordIDInt)
	search, _ := stringArgWithDefault(args, "search", "")
	stage, _ := stringArgWithDefault(args, "stage", "")
	settlementMonth, _ := stringArgWithDefault(args, "settlement_month", "")

	res, err := s.tradeService.ExportERPToSheet(userID, &ExportERPToSheetRequest{
		Kind:            kind,
		Title:           title,
		WorkbookID:      workbookID,
		Period:          period,
		Year:            year,
		Month:           month,
		OrderID:         orderID,
		Search:          search,
		Stage:           stage,
		SettlementMonth: settlementMonth,
	})
	if err != nil {
		return nil, err
	}
	return &toolExecutionResult{
		Data:             res,
		Summary:          fmt.Sprintf("已将 ERP 数据同步生成在线工作簿「%s」（%d 个工作表，%d 行，含实时公式）", res.WorkbookName, res.SheetCount, res.Rows),
		ChangedSheetIDs:  []int64{res.SheetID},
		ResourcesChanged: true,
	}, nil
}

// toolGetOrdoroOrderStatus lets the AI Agent inspect an order's Ordoro binding,
// tracking status, label availability, and return direct links to the label
// center and custom packing slip designer.
func (s *AIService) toolGetOrdoroOrderStatus(userID int64, args map[string]any) (*toolExecutionResult, error) {
	if s.tradeService == nil {
		return nil, fmt.Errorf("ERP Agent 尚未启用")
	}
	ordIDInt, _ := intArgWithDefault(args, "order_id", 0)
	orderID := int64(ordIDInt)
	if orderID <= 0 {
		return nil, fmt.Errorf("请提供有效的 order_id")
	}
	info, err := s.tradeService.GetOrderOrdoroInfo(userID, orderID)
	if err != nil {
		return nil, err
	}
	return &toolExecutionResult{
		Data: map[string]any{
			"ordoro_info":      info,
			"packing_edit_url": fmt.Sprintf("/trade/labels/%d", orderID),
			"order_detail_url": fmt.Sprintf("/trade?order=%d", orderID),
		},
		Summary: fmt.Sprintf("已读取订单 %s 的 Ordoro 状态（关联单号：%s，运单：%s）", info.OrderNo, firstNonEmptyTrade(info.OrdoroOrderNumber, "未关联"), firstNonEmptyTrade(info.TrackingNumber, "待生成")),
	}, nil
}
