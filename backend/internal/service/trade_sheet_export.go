package service

import (
	"encoding/json"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/xuri/excelize/v2"

	"yaerp/internal/model"
)

// ExportERPToSheetRequest converts live ERP data (boss profit report, order
// register, or an order's packing slip) into a styled online spreadsheet with
// live formulas, closing the ERP <-> Spreadsheet loop.
type ExportERPToSheetRequest struct {
	// "boss_profit" | "orders" | "order_packing"
	Kind       string `json:"kind" binding:"required"`
	Title      string `json:"title"`
	WorkbookID int64  `json:"workbook_id"`
	FolderID   *int64 `json:"folder_id"`
	// Boss report parameters
	Period string `json:"period"` // "month" | "year"
	Year   int    `json:"year"`
	Month  int    `json:"month"`
	// Orders filter parameters
	Search          string `json:"search"`
	Stage           string `json:"stage"`
	SettlementMonth string `json:"settlement_month"`
	// Order packing parameter
	OrderID int64 `json:"order_id"`
}

type ExportERPToSheetResult struct {
	WorkbookID   int64  `json:"workbook_id"`
	WorkbookName string `json:"workbook_name"`
	SheetID      int64  `json:"sheet_id"`
	SheetName    string `json:"sheet_name"`
	SheetCount   int    `json:"sheet_count"`
	Rows         int    `json:"rows"`
	URL          string `json:"url"`
}

func (s *TradeService) SetSheetService(sheetSvc *SheetService) {
	s.sheetSvc = sheetSvc
}

func (s *TradeService) ExportERPToSheet(userID int64, req *ExportERPToSheetRequest) (*ExportERPToSheetResult, error) {
	if s.sheetSvc == nil {
		return nil, fmt.Errorf("在线表格服务尚未初始化")
	}
	if req == nil {
		return nil, fmt.Errorf("导出参数不能为空")
	}
	kind := strings.ToLower(strings.TrimSpace(req.Kind))
	f := excelize.NewFile()
	defer f.Close()

	var workbookName string
	var description string
	var sheetNames []string

	switch kind {
	case "boss_profit":
		period := strings.TrimSpace(req.Period)
		if period != "year" {
			period = "month"
		}
		now := time.Now()
		year := req.Year
		if year <= 0 {
			year = now.Year()
		}
		month := req.Month
		if period == "month" && (month < 1 || month > 12) {
			month = int(now.Month())
		}
		report, err := s.BossReport(userID, period, year, month)
		if err != nil {
			return nil, err
		}
		workbookName = firstNonEmptyTrade(strings.TrimSpace(req.Title), fmt.Sprintf("老板经营利润表-%s", report.Label))
		description = fmt.Sprintf("由外贸 ERP 老板面板同步生成（%s · %s 至 %s）", report.Label, report.StartDate, report.EndDate)
		sheetNames, err = buildBossProfitExcelSheets(f, report)
		if err != nil {
			return nil, err
		}

	case "orders":
		profile, profileErr := s.AccessProfile(userID)
		if profileErr != nil {
			return nil, profileErr
		}
		orders, err := s.ListOrders(userID, model.TradeOrderFilter{
			Search:          strings.TrimSpace(req.Search),
			Stage:           strings.TrimSpace(req.Stage),
			SettlementMonth: strings.TrimSpace(req.SettlementMonth),
		})
		if err != nil {
			return nil, err
		}
		label := firstNonEmptyTrade(strings.TrimSpace(req.SettlementMonth), time.Now().Format("2006-01"))
		workbookName = firstNonEmptyTrade(strings.TrimSpace(req.Title), fmt.Sprintf("ERP业务订单台账-%s", label))
		description = fmt.Sprintf("由外贸 ERP 业务单列表同步生成（共 %d 单）", len(orders))
		sheetNames, err = buildOrdersRegisterExcelSheet(f, orders, profile)
		if err != nil {
			return nil, err
		}

	case "order_packing":
		if req.OrderID <= 0 {
			return nil, fmt.Errorf("请提供有效的订单编号 order_id")
		}
		order, err := s.GetOrder(userID, req.OrderID)
		if err != nil {
			return nil, fmt.Errorf("业务单不存在或无权访问")
		}
		workbookName = firstNonEmptyTrade(strings.TrimSpace(req.Title), fmt.Sprintf("装箱单-%s-%s", order.OrderNo, firstNonEmptyTrade(order.CustomerName, "客户")))
		description = fmt.Sprintf("由外贸 ERP 订单 %s 同步生成的标准装箱单", order.OrderNo)
		sheetNames, err = buildOrderPackingExcelSheet(f, order)
		if err != nil {
			return nil, err
		}

	default:
		return nil, fmt.Errorf("不支持的导出类型 %q（支持 boss_profit / orders / order_packing）", req.Kind)
	}

	var workbook *model.Workbook
	createdNewWorkbook := false
	if req.WorkbookID > 0 {
		existing, err := s.sheetSvc.sheetRepo.GetWorkbook(req.WorkbookID)
		if err != nil || existing == nil {
			return nil, fmt.Errorf("目标工作簿不存在")
		}
		workbook = existing
	} else {
		metaJSON, _ := json.Marshal(map[string]any{
			"erp_sync": map[string]any{
				"kind":       kind,
				"synced_at":  time.Now().Format(time.RFC3339),
				"order_id":   req.OrderID,
				"period":     req.Period,
				"year":       req.Year,
				"month":      req.Month,
			},
		})
		workbook = &model.Workbook{
			Name:        workbookName,
			Description: &description,
			OwnerID:     userID,
			FolderID:    req.FolderID,
			Metadata:    metaJSON,
		}
		if err := s.sheetSvc.CreateWorkbookForUserWithSource(userID, workbook, "erp_sync", "从外贸 ERP 同步创建工作簿"); err != nil {
			return nil, err
		}
		createdNewWorkbook = true
	}

	var firstSheetID int64
	var firstSheetName string
	totalRows := 0
	importedAt := time.Now().Format(time.RFC3339)

	for idx, sheetName := range sheetNames {
		snapshot, err := buildWorkbookImportSheetSnapshotWithOptions(f, sheetName, idx, workbookImportOptions{
			UserID: userID,
		})
		if err != nil {
			if createdNewWorkbook {
				_ = s.sheetSvc.sheetRepo.DeleteWorkbook(workbook.ID)
			}
			return nil, err
		}
		columnsJSON, err := json.Marshal(snapshot.Columns)
		if err != nil {
			return nil, err
		}
		configJSON, err := marshalWorkbookImportSheetConfig(workbookName+".xlsx", importedAt, nil, "", snapshot)
		if err != nil {
			return nil, err
		}
		sheet := &model.Sheet{
			WorkbookID: workbook.ID,
			Name:       snapshot.Name,
			Columns:    columnsJSON,
			Config:     configJSON,
			Frozen:     json.RawMessage(`{"row":1,"col":0}`),
		}
		if err := s.sheetSvc.CreateSheetForUserWithSource(userID, sheet, "erp_sync", "从外贸 ERP 同步工作表"); err != nil {
			if createdNewWorkbook {
				_ = s.sheetSvc.sheetRepo.DeleteWorkbook(workbook.ID)
			}
			return nil, err
		}
		if firstSheetID == 0 {
			firstSheetID = sheet.ID
			firstSheetName = sheet.Name
		}
		totalRows += snapshot.RowCount
	}

	return &ExportERPToSheetResult{
		WorkbookID:   workbook.ID,
		WorkbookName: workbook.Name,
		SheetID:      firstSheetID,
		SheetName:    firstSheetName,
		SheetCount:   len(sheetNames),
		Rows:         totalRows,
		URL:          fmt.Sprintf("/sheets/%d/%d", workbook.ID, firstSheetID),
	}, nil
}

func makeERPExportStyles(f *excelize.File) (headerStyle, bodyStyle, moneyStyle, pctStyle, totalStyle, totalMoneyStyle int) {
	border := []excelize.Border{
		{Type: "left", Color: "#CBD5E1", Style: 1},
		{Type: "right", Color: "#CBD5E1", Style: 1},
		{Type: "top", Color: "#CBD5E1", Style: 1},
		{Type: "bottom", Color: "#CBD5E1", Style: 1},
	}
	headerStyle, _ = f.NewStyle(&excelize.Style{
		Fill:      excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{"#2F567E"}},
		Font:      &excelize.Font{Bold: true, Color: "#FFFFFF", Size: 11},
		Alignment: &excelize.Alignment{Horizontal: "center", Vertical: "center"},
		Border:    border,
	})
	bodyStyle, _ = f.NewStyle(&excelize.Style{
		Alignment: &excelize.Alignment{Vertical: "center"},
		Border:    border,
	})
	moneyStyle, _ = f.NewStyle(&excelize.Style{
		NumFmt:    4, // #,##0.00
		Alignment: &excelize.Alignment{Horizontal: "right", Vertical: "center"},
		Border:    border,
	})
	pctStyle, _ = f.NewStyle(&excelize.Style{
		NumFmt:    10, // 0.00%
		Alignment: &excelize.Alignment{Horizontal: "right", Vertical: "center"},
		Border:    border,
	})
	totalStyle, _ = f.NewStyle(&excelize.Style{
		Fill:      excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{"#EEF4FA"}},
		Font:      &excelize.Font{Bold: true, Color: "#1E293B", Size: 11},
		Alignment: &excelize.Alignment{Vertical: "center"},
		Border:    border,
	})
	totalMoneyStyle, _ = f.NewStyle(&excelize.Style{
		Fill:      excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{"#EEF4FA"}},
		Font:      &excelize.Font{Bold: true, Color: "#0F5132", Size: 11},
		NumFmt:    4,
		Alignment: &excelize.Alignment{Horizontal: "right", Vertical: "center"},
		Border:    border,
	})
	return
}

func buildBossProfitExcelSheets(f *excelize.File, report *model.TradeBossReport) ([]string, error) {
	headerStyle, bodyStyle, moneyStyle, pctStyle, totalStyle, totalMoneyStyle := makeERPExportStyles(f)

	// Sheet 1: 业务员利润汇总
	s1 := "业务员利润汇总"
	_ = f.SetSheetName("Sheet1", s1)
	h1 := []string{"业务员", "成交单数", "完成订单", "已核算", "AI自动导入", "涉及型号数", "总数量", "销售额(CNY)", "总成本(CNY)", "利润(CNY)", "利润率"}
	for i, h := range h1 {
		cell, _ := excelize.CoordinatesToCellName(i+1, 1)
		_ = f.SetCellValue(s1, cell, h)
	}
	_ = f.SetCellStyle(s1, "A1", "K1", headerStyle)
	_ = f.SetRowHeight(s1, 1, 28)

	for idx, sp := range report.Salespersons {
		r := idx + 2
		_ = f.SetCellValue(s1, fmt.Sprintf("A%d", r), sp.OwnerName)
		_ = f.SetCellValue(s1, fmt.Sprintf("B%d", r), sp.SalesOrders)
		_ = f.SetCellValue(s1, fmt.Sprintf("C%d", r), sp.CompletedOrders)
		_ = f.SetCellValue(s1, fmt.Sprintf("D%d", r), sp.FinalizedOrders)
		_ = f.SetCellValue(s1, fmt.Sprintf("E%d", r), sp.AIImportedOrders)
		_ = f.SetCellValue(s1, fmt.Sprintf("F%d", r), sp.DistinctSKUs)
		_ = f.SetCellValue(s1, fmt.Sprintf("G%d", r), sp.TotalQuantity)
		_ = f.SetCellValue(s1, fmt.Sprintf("H%d", r), sp.RevenueCNY)
		_ = f.SetCellValue(s1, fmt.Sprintf("I%d", r), sp.TotalCostCNY)
		_ = f.SetCellFormula(s1, fmt.Sprintf("J%d", r), fmt.Sprintf("H%d-I%d", r, r))
		_ = f.SetCellFormula(s1, fmt.Sprintf("K%d", r), fmt.Sprintf("IF(H%d>0,J%d/H%d,0)", r, r, r))
		_ = f.SetCellStyle(s1, fmt.Sprintf("A%d", r), fmt.Sprintf("G%d", r), bodyStyle)
		_ = f.SetCellStyle(s1, fmt.Sprintf("H%d", r), fmt.Sprintf("J%d", r), moneyStyle)
		_ = f.SetCellStyle(s1, fmt.Sprintf("K%d", r), fmt.Sprintf("K%d", r), pctStyle)
		_ = f.SetRowHeight(s1, r, 24)
	}
	if len(report.Salespersons) > 0 {
		tr := len(report.Salespersons) + 2
		last := tr - 1
		_ = f.SetCellValue(s1, fmt.Sprintf("A%d", tr), "团队合计")
		for _, col := range []string{"B", "C", "D", "E", "G", "H", "I", "J"} {
			_ = f.SetCellFormula(s1, fmt.Sprintf("%s%d", col, tr), fmt.Sprintf("SUM(%s2:%s%d)", col, col, last))
		}
		_ = f.SetCellValue(s1, fmt.Sprintf("F%d", tr), report.TotalProducts)
		_ = f.SetCellFormula(s1, fmt.Sprintf("K%d", tr), fmt.Sprintf("IF(H%d>0,J%d/H%d,0)", tr, tr, tr))
		_ = f.SetCellStyle(s1, fmt.Sprintf("A%d", tr), fmt.Sprintf("G%d", tr), totalStyle)
		_ = f.SetCellStyle(s1, fmt.Sprintf("H%d", tr), fmt.Sprintf("J%d", tr), totalMoneyStyle)
		_ = f.SetCellStyle(s1, fmt.Sprintf("K%d", tr), fmt.Sprintf("K%d", tr), pctStyle)
		_ = f.SetRowHeight(s1, tr, 26)
	}
	_ = f.SetColWidth(s1, "A", "A", 18)
	_ = f.SetColWidth(s1, "H", "J", 16)

	// Sheet 2: 订单型号利润明细
	s2 := "订单型号利润明细"
	_, _ = f.NewSheet(s2)
	h2 := []string{"成交日期", "订单号", "来源", "业务员", "客户", "型号(SKU)", "产品名称", "数量", "销售单价", "行销售额(CNY)", "行成本(CNY)", "行毛利(CNY)", "毛利率"}
	for i, h := range h2 {
		cell, _ := excelize.CoordinatesToCellName(i+1, 1)
		_ = f.SetCellValue(s2, cell, h)
	}
	_ = f.SetCellStyle(s2, "A1", "M1", headerStyle)
	_ = f.SetRowHeight(s2, 1, 28)

	rowIdx := 2
	for _, ord := range report.Orders {
		src := "手工录入"
		switch ord.Source {
		case "ai_import":
			src = "AI 自动导入"
		case "excel_import":
			src = "表格导入"
		case "ordoro":
			src = "Ordoro"
		}
		dateStr := firstNonEmptyTrade(ord.DealDate, ord.CompletedAt.Format("2006-01-02"))
		for _, item := range ord.Items {
			_ = f.SetCellValue(s2, fmt.Sprintf("A%d", rowIdx), dateStr)
			_ = f.SetCellValue(s2, fmt.Sprintf("B%d", rowIdx), ord.OrderNo)
			_ = f.SetCellValue(s2, fmt.Sprintf("C%d", rowIdx), src)
			_ = f.SetCellValue(s2, fmt.Sprintf("D%d", rowIdx), ord.OwnerName)
			_ = f.SetCellValue(s2, fmt.Sprintf("E%d", rowIdx), ord.CustomerName)
			_ = f.SetCellValue(s2, fmt.Sprintf("F%d", rowIdx), item.SKU)
			_ = f.SetCellValue(s2, fmt.Sprintf("G%d", rowIdx), item.ProductName)
			_ = f.SetCellValue(s2, fmt.Sprintf("H%d", rowIdx), item.Quantity)
			_ = f.SetCellValue(s2, fmt.Sprintf("I%d", rowIdx), item.SalesUnitPrice)
			_ = f.SetCellValue(s2, fmt.Sprintf("J%d", rowIdx), item.RevenueCNY)
			_ = f.SetCellValue(s2, fmt.Sprintf("K%d", rowIdx), item.PurchaseCostCNY)
			_ = f.SetCellFormula(s2, fmt.Sprintf("L%d", rowIdx), fmt.Sprintf("J%d-K%d", rowIdx, rowIdx))
			_ = f.SetCellFormula(s2, fmt.Sprintf("M%d", rowIdx), fmt.Sprintf("IF(J%d>0,L%d/J%d,0)", rowIdx, rowIdx, rowIdx))
			_ = f.SetCellStyle(s2, fmt.Sprintf("A%d", rowIdx), fmt.Sprintf("H%d", rowIdx), bodyStyle)
			_ = f.SetCellStyle(s2, fmt.Sprintf("I%d", rowIdx), fmt.Sprintf("L%d", rowIdx), moneyStyle)
			_ = f.SetCellStyle(s2, fmt.Sprintf("M%d", rowIdx), fmt.Sprintf("M%d", rowIdx), pctStyle)
			_ = f.SetRowHeight(s2, rowIdx, 23)
			rowIdx++
		}
	}
	if rowIdx > 2 {
		last := rowIdx - 1
		_ = f.SetCellValue(s2, fmt.Sprintf("A%d", rowIdx), "明细合计")
		_ = f.SetCellFormula(s2, fmt.Sprintf("H%d", rowIdx), fmt.Sprintf("SUM(H2:H%d)", last))
		_ = f.SetCellFormula(s2, fmt.Sprintf("J%d", rowIdx), fmt.Sprintf("SUM(J2:J%d)", last))
		_ = f.SetCellFormula(s2, fmt.Sprintf("K%d", rowIdx), fmt.Sprintf("SUM(K2:K%d)", last))
		_ = f.SetCellFormula(s2, fmt.Sprintf("L%d", rowIdx), fmt.Sprintf("SUM(L2:L%d)", last))
		_ = f.SetCellFormula(s2, fmt.Sprintf("M%d", rowIdx), fmt.Sprintf("IF(J%d>0,L%d/J%d,0)", rowIdx, rowIdx, rowIdx))
		_ = f.SetCellStyle(s2, fmt.Sprintf("A%d", rowIdx), fmt.Sprintf("I%d", rowIdx), totalStyle)
		_ = f.SetCellStyle(s2, fmt.Sprintf("J%d", rowIdx), fmt.Sprintf("L%d", rowIdx), totalMoneyStyle)
		_ = f.SetCellStyle(s2, fmt.Sprintf("M%d", rowIdx), fmt.Sprintf("M%d", rowIdx), pctStyle)
		_ = f.SetRowHeight(s2, rowIdx, 26)
	}
	_ = f.SetColWidth(s2, "B", "B", 20)
	_ = f.SetColWidth(s2, "E", "G", 22)
	_ = f.SetColWidth(s2, "J", "L", 16)

	sheets := []string{s1, s2}
	if len(report.Suppliers) > 0 {
		s3 := "供应商采购汇总"
		_, _ = f.NewSheet(s3)
		h3 := []string{"供应商", "涉及订单数", "采购件数", "采购额(CNY)", "关联销售额(CNY)", "关联毛利(CNY)", "关联毛利率"}
		for i, h := range h3 {
			cell, _ := excelize.CoordinatesToCellName(i+1, 1)
			_ = f.SetCellValue(s3, cell, h)
		}
		_ = f.SetCellStyle(s3, "A1", "G1", headerStyle)
		_ = f.SetRowHeight(s3, 1, 28)
		for idx, sup := range report.Suppliers {
			r := idx + 2
			_ = f.SetCellValue(s3, fmt.Sprintf("A%d", r), sup.Label)
			_ = f.SetCellValue(s3, fmt.Sprintf("B%d", r), sup.Orders)
			_ = f.SetCellValue(s3, fmt.Sprintf("C%d", r), sup.Quantity)
			_ = f.SetCellValue(s3, fmt.Sprintf("D%d", r), sup.CostCNY)
			_ = f.SetCellValue(s3, fmt.Sprintf("E%d", r), sup.RevenueCNY)
			_ = f.SetCellFormula(s3, fmt.Sprintf("F%d", r), fmt.Sprintf("E%d-D%d", r, r))
			_ = f.SetCellFormula(s3, fmt.Sprintf("G%d", r), fmt.Sprintf("IF(E%d>0,F%d/E%d,0)", r, r, r))
			_ = f.SetCellStyle(s3, fmt.Sprintf("A%d", r), fmt.Sprintf("C%d", r), bodyStyle)
			_ = f.SetCellStyle(s3, fmt.Sprintf("D%d", r), fmt.Sprintf("F%d", r), moneyStyle)
			_ = f.SetCellStyle(s3, fmt.Sprintf("G%d", r), fmt.Sprintf("G%d", r), pctStyle)
			_ = f.SetRowHeight(s3, r, 24)
		}
		tr := len(report.Suppliers) + 2
		last := tr - 1
		_ = f.SetCellValue(s3, fmt.Sprintf("A%d", tr), "合计")
		for _, col := range []string{"B", "C", "D", "E", "F"} {
			_ = f.SetCellFormula(s3, fmt.Sprintf("%s%d", col, tr), fmt.Sprintf("SUM(%s2:%s%d)", col, col, last))
		}
		_ = f.SetCellFormula(s3, fmt.Sprintf("G%d", tr), fmt.Sprintf("IF(E%d>0,F%d/E%d,0)", tr, tr, tr))
		_ = f.SetCellStyle(s3, fmt.Sprintf("A%d", tr), fmt.Sprintf("C%d", tr), totalStyle)
		_ = f.SetCellStyle(s3, fmt.Sprintf("D%d", tr), fmt.Sprintf("F%d", tr), totalMoneyStyle)
		_ = f.SetCellStyle(s3, fmt.Sprintf("G%d", tr), fmt.Sprintf("G%d", tr), pctStyle)
		_ = f.SetRowHeight(s3, tr, 26)
		_ = f.SetColWidth(s3, "A", "A", 24)
		_ = f.SetColWidth(s3, "D", "F", 16)
		sheets = append(sheets, s3)
	}

	return sheets, nil
}

func buildOrdersRegisterExcelSheet(f *excelize.File, orders []model.TradeOrder, profile *model.TradeAccessProfile) ([]string, error) {
	headerStyle, bodyStyle, moneyStyle, _, totalStyle, totalMoneyStyle := makeERPExportStyles(f)
	sheet := "ERP业务订单台账"
	_ = f.SetSheetName("Sheet1", sheet)
	canViewSell := profile == nil || profile.CanViewCustomerPricing
	canViewCost := profile != nil && !canViewSell && profile.CanViewSupplierPricing
	amountHeader := "订单总额"
	if canViewCost {
		amountHeader = "采购额"
	} else if !canViewSell {
		amountHeader = "金额(隐藏)"
	}
	headers := []string{"订单号", "来源", "阶段", "成交日期", "账期", "业务员", "客户", "目的国家", "SKU概览", "币种", amountHeader, "Ordoro单号", "标题/备注"}
	for i, h := range headers {
		cell, _ := excelize.CoordinatesToCellName(i+1, 1)
		_ = f.SetCellValue(sheet, cell, h)
	}
	_ = f.SetCellStyle(sheet, "A1", "M1", headerStyle)
	_ = f.SetRowHeight(sheet, 1, 28)

	for idx, ord := range orders {
		r := idx + 2
		src := "手工录入"
		switch ord.Source {
		case "ai_import":
			src = "AI 自动导入"
		case "excel_import":
			src = "表格导入"
		case "ordoro":
			src = "Ordoro"
		}
		dealStr := ""
		if ord.DealDate != nil {
			dealStr = ord.DealDate.Format("2006-01-02")
		}
		currencyVal := ord.Currency
		amountVal := ord.TotalAmount
		if !canViewSell {
			currencyVal = ""
			amountVal = 0
			if canViewCost {
				for _, it := range ord.Items {
					if it.PurchasePrice > 0 {
						if currencyVal == "" {
							currencyVal = firstNonEmptyTrade(it.PurchaseCurrency, "CNY")
						}
						amountVal += it.PurchasePrice * it.Quantity
					}
				}
			}
		}
		_ = f.SetCellValue(sheet, fmt.Sprintf("A%d", r), ord.OrderNo)
		_ = f.SetCellValue(sheet, fmt.Sprintf("B%d", r), src)
		_ = f.SetCellValue(sheet, fmt.Sprintf("C%d", r), firstNonEmptyTrade(tradeStageLabels[ord.Stage], ord.Stage))
		_ = f.SetCellValue(sheet, fmt.Sprintf("D%d", r), dealStr)
		_ = f.SetCellValue(sheet, fmt.Sprintf("E%d", r), ord.SettlementMonth)
		_ = f.SetCellValue(sheet, fmt.Sprintf("F%d", r), ord.OwnerName)
		_ = f.SetCellValue(sheet, fmt.Sprintf("G%d", r), ord.CustomerName)
		_ = f.SetCellValue(sheet, fmt.Sprintf("H%d", r), ord.DestinationCountry)
		_ = f.SetCellValue(sheet, fmt.Sprintf("I%d", r), ord.SKUPreview)
		_ = f.SetCellValue(sheet, fmt.Sprintf("J%d", r), currencyVal)
		_ = f.SetCellValue(sheet, fmt.Sprintf("K%d", r), amountVal)
		_ = f.SetCellValue(sheet, fmt.Sprintf("L%d", r), ord.OrdoroOrderNumber)
		_ = f.SetCellValue(sheet, fmt.Sprintf("M%d", r), ord.Title)
		_ = f.SetCellStyle(sheet, fmt.Sprintf("A%d", r), fmt.Sprintf("J%d", r), bodyStyle)
		_ = f.SetCellStyle(sheet, fmt.Sprintf("K%d", r), fmt.Sprintf("K%d", r), moneyStyle)
		_ = f.SetCellStyle(sheet, fmt.Sprintf("L%d", r), fmt.Sprintf("M%d", r), bodyStyle)
		_ = f.SetRowHeight(sheet, r, 24)
	}
	if len(orders) > 0 {
		tr := len(orders) + 2
		last := tr - 1
		_ = f.SetCellValue(sheet, fmt.Sprintf("A%d", tr), fmt.Sprintf("合计（%d 单）", len(orders)))
		_ = f.SetCellFormula(sheet, fmt.Sprintf("K%d", tr), fmt.Sprintf("SUM(K2:K%d)", last))
		_ = f.SetCellStyle(sheet, fmt.Sprintf("A%d", tr), fmt.Sprintf("J%d", tr), totalStyle)
		_ = f.SetCellStyle(sheet, fmt.Sprintf("K%d", tr), fmt.Sprintf("K%d", tr), totalMoneyStyle)
		_ = f.SetCellStyle(sheet, fmt.Sprintf("L%d", tr), fmt.Sprintf("M%d", tr), totalStyle)
		_ = f.SetRowHeight(sheet, tr, 26)
	}
	_ = f.SetColWidth(sheet, "A", "A", 20)
	_ = f.SetColWidth(sheet, "G", "I", 22)
	_ = f.SetColWidth(sheet, "M", "M", 28)
	return []string{sheet}, nil
}

func buildOrderPackingExcelSheet(f *excelize.File, order *model.TradeOrder) ([]string, error) {
	sheet := "装箱单"
	_ = f.SetSheetName("Sheet1", sheet)
	border := []excelize.Border{
		{Type: "left", Color: "#000000", Style: 2},
		{Type: "right", Color: "#000000", Style: 2},
		{Type: "top", Color: "#000000", Style: 2},
		{Type: "bottom", Color: "#000000", Style: 2},
	}
	bannerLabelStyle, _ := f.NewStyle(&excelize.Style{
		Font:      &excelize.Font{Family: "SimSun", Size: 14, Bold: false, Color: "#000000"},
		Alignment: &excelize.Alignment{Horizontal: "center", Vertical: "center"},
		Border:    border,
	})
	bannerValueStyle, _ := f.NewStyle(&excelize.Style{
		Font:      &excelize.Font{Family: "SimSun", Size: 24, Bold: false, Color: "#000000"},
		Alignment: &excelize.Alignment{Horizontal: "center", Vertical: "center"},
		Border:    border,
	})
	colHeadStyle, _ := f.NewStyle(&excelize.Style{
		Font:      &excelize.Font{Bold: true, Size: 12, Color: "#000000"},
		Alignment: &excelize.Alignment{Horizontal: "center", Vertical: "center"},
		Border:    border,
	})
	cellCenterStyle, _ := f.NewStyle(&excelize.Style{
		Font:      &excelize.Font{Bold: true, Size: 11, Color: "#000000"},
		Alignment: &excelize.Alignment{Horizontal: "center", Vertical: "center", WrapText: true},
		Border:    border,
	})

	// Row 1: Exact photo-style merged banner ("国家：" | "墨西哥Cristian")
	custBanner := cleanTradePartyText(firstNonEmptyTrade(order.CustomerName, order.CustomerCompany))
	destBanner := strings.TrimSpace(order.DestinationCountry)
	countryCustomer := custBanner
	if destBanner != "" && !strings.HasPrefix(strings.ToLower(custBanner), strings.ToLower(destBanner)) {
		countryCustomer = strings.TrimSpace(destBanner + custBanner)
	}
	if countryCustomer == "" {
		countryCustomer = order.OrderNo
	}
	_ = f.SetCellValue(sheet, "A1", "国家：")
	_ = f.SetCellValue(sheet, "B1", countryCustomer)
	_ = f.MergeCell(sheet, "B1", "E1")
	_ = f.SetCellStyle(sheet, "A1", "A1", bannerLabelStyle)
	_ = f.SetCellStyle(sheet, "B1", "E1", bannerValueStyle)
	_ = f.SetRowHeight(sheet, 1, 46)

	// Row 2: Column Headers
	headers := []string{"No.", "Part number", "Product / Spec", "QTY", "G.W.(KG)"}
	for i, h := range headers {
		cell, _ := excelize.CoordinatesToCellName(i+1, 2)
		_ = f.SetCellValue(sheet, cell, h)
	}
	_ = f.SetCellStyle(sheet, "A2", "E2", colHeadStyle)
	_ = f.SetRowHeight(sheet, 2, 28)

	rowNum := 0
	for i := range order.Items {
		item := &order.Items[i]
		if tradeItemExcluded(item) {
			continue
		}
		qty := math.Max(0, item.Quantity-item.CancelledQuantity)
		if qty <= 0 {
			continue
		}
		rowNum++
		r := rowNum + 2
		_ = f.SetCellValue(sheet, fmt.Sprintf("A%d", r), rowNum)
		_ = f.SetCellValue(sheet, fmt.Sprintf("B%d", r), cleanLabelPartNumber(firstNonEmptyTrade(item.SKU, item.ProductName)))
		_ = f.SetCellValue(sheet, fmt.Sprintf("C%d", r), strings.TrimSpace(strings.Join(nonEmptyOrdoroParts(item.ProductName, item.Specification), " · ")))
		_ = f.SetCellValue(sheet, fmt.Sprintf("D%d", r), qty)
		_ = f.SetCellValue(sheet, fmt.Sprintf("E%d", r), item.GrossWeight)
		_ = f.SetCellStyle(sheet, fmt.Sprintf("A%d", r), fmt.Sprintf("E%d", r), cellCenterStyle)
		_ = f.SetRowHeight(sheet, r, 32)
	}
	if rowNum > 0 {
		tr := rowNum + 3
		last := tr - 1
		_ = f.SetCellValue(sheet, fmt.Sprintf("A%d", tr), "Total")
		_ = f.SetCellValue(sheet, fmt.Sprintf("B%d", tr), fmt.Sprintf("PO: %s", order.OrderNo))
		_ = f.SetCellValue(sheet, fmt.Sprintf("C%d", tr), firstNonEmptyTrade(order.OrdoroOrderNumber, "MADE IN CHINA"))
		_ = f.SetCellFormula(sheet, fmt.Sprintf("D%d", tr), fmt.Sprintf("SUM(D3:D%d)", last))
		_ = f.SetCellFormula(sheet, fmt.Sprintf("E%d", tr), fmt.Sprintf("SUM(E3:E%d)", last))
		_ = f.SetCellStyle(sheet, fmt.Sprintf("A%d", tr), fmt.Sprintf("E%d", tr), colHeadStyle)
		_ = f.SetRowHeight(sheet, tr, 28)
	}

	_ = f.SetColWidth(sheet, "A", "A", 12)
	_ = f.SetColWidth(sheet, "B", "B", 34)
	_ = f.SetColWidth(sheet, "C", "C", 28)
	_ = f.SetColWidth(sheet, "D", "E", 14)
	return []string{sheet}, nil
}
