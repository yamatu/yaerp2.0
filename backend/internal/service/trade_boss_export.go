package service

import (
	"bytes"
	"encoding/csv"
	"fmt"
	"strings"

	"github.com/xuri/excelize/v2"

	"yaerp/internal/model"
)

type BossReportExportFile struct {
	Filename    string
	ContentType string
	Data        []byte
}

// ExportBossReport generates a complete executive profit report without the 500-order UI cap,
// supporting styled multi-sheet Excel (.xlsx) and UTF-8 BOM CSV (.csv).
func (s *TradeService) ExportBossReport(userID int64, period string, year, month int, format string) (*BossReportExportFile, error) {
	report, err := s.BossReportForExport(userID, period, year, month)
	if err != nil {
		return nil, err
	}
	fmtLower := strings.ToLower(strings.TrimSpace(format))
	if fmtLower == "" {
		fmtLower = "xlsx"
	}
	switch fmtLower {
	case "csv":
		return buildBossReportCSV(report)
	case "xlsx", "excel":
		return buildBossReportXLSX(report)
	default:
		return nil, fmt.Errorf("不支持的导出格式：%s（仅支持 xlsx 或 csv）", format)
	}
}

func tradeBossSourceLabel(src string) string {
	switch src {
	case "ai_import":
		return "AI自动导入"
	case "excel_import":
		return "表格导入"
	case "ordoro":
		return "Ordoro"
	default:
		return "手工录入"
	}
}

func tradeBossPricingModeLabel(mode string) string {
	if mode == model.TradePricingModeOrdoroBundled {
		return "Ordoro总价"
	}
	return "明细报价"
}

func sanitizeCSVFormulaCell(val string) string {
	trimmed := strings.TrimLeft(val, " ")
	if len(trimmed) > 0 {
		switch trimmed[0] {
		case '=', '+', '-', '@', '\t', '\r':
			return "'" + val
		}
	}
	return val
}

func buildBossReportCSV(report *model.TradeBossReport) (*BossReportExportFile, error) {
	var buf bytes.Buffer
	// UTF-8 BOM for seamless Excel double-click opening on Windows/macOS.
	buf.Write([]byte{0xEF, 0xBB, 0xBF})
	w := csv.NewWriter(&buf)
	headers := []string{
		"成交日期", "结算月", "订单号", "Ordoro单号", "订单来源", "计价模式", "客户", "业务员",
		"原币种", "结算汇率", "原币总额", "原币货款", "原币运费收入", "PayPal手续费收入",
		"原币实际运费", "原币附加成本", "原币总成本", "原币净利润",
		"销售额(CNY)", "采购成本(CNY)", "实际运费(CNY)", "附加成本(CNY)", "总成本(CNY)",
		"运费毛利(CNY)", "净利润(CNY)", "净利率(%)",
		"抵扣挂账(原币)", "应收现款(原币)", "缺货退款(原币)", "缺货转挂账(原币)",
		"核算状态", "风险提示", "型号数", "型号汇总",
	}
	if err := w.Write(headers); err != nil {
		return nil, err
	}
	for _, ord := range report.Orders {
		status := "待补成本/汇率"
		if ord.Finalized {
			status = "已核算"
		}
		skus := make([]string, 0, len(ord.Items))
		for _, it := range ord.Items {
			label := firstNonEmptyTrade(it.SKU, it.ProductName)
			if label != "" {
				skus = append(skus, fmt.Sprintf("%s×%g", label, it.Quantity))
			}
		}
		dateStr := firstNonEmptyTrade(ord.DealDate, ord.CompletedAt.Format("2006-01-02"))
		row := []string{
			dateStr,
			ord.SettlementMonth,
			sanitizeCSVFormulaCell(ord.OrderNo),
			sanitizeCSVFormulaCell(ord.OrdoroOrderNumber),
			tradeBossSourceLabel(ord.Source),
			tradeBossPricingModeLabel(ord.PricingMode),
			sanitizeCSVFormulaCell(ord.CustomerName),
			sanitizeCSVFormulaCell(ord.OwnerName),
			ord.Currency,
			fmt.Sprintf("%.4f", ord.ExchangeRateCNY),
			fmt.Sprintf("%.2f", ord.Revenue),
			fmt.Sprintf("%.2f", ord.GoodsRevenue),
			fmt.Sprintf("%.2f", ord.FreightRevenue),
			fmt.Sprintf("%.2f", ord.FeeRevenue),
			fmt.Sprintf("%.2f", ord.ActualFreightCost),
			fmt.Sprintf("%.2f", ord.AdditionalCost),
			fmt.Sprintf("%.2f", ord.TotalCost),
			fmt.Sprintf("%.2f", ord.ProfitAmount),
			fmt.Sprintf("%.2f", ord.RevenueCNY),
			fmt.Sprintf("%.2f", ord.ProductCostCNY),
			fmt.Sprintf("%.2f", ord.FreightCostCNY),
			fmt.Sprintf("%.2f", ord.AdditionalCostCNY),
			fmt.Sprintf("%.2f", ord.TotalCostCNY),
			fmt.Sprintf("%.2f", ord.FreightProfitCNY),
			fmt.Sprintf("%.2f", ord.ProfitAmountCNY),
			fmt.Sprintf("%.2f", ord.ProfitMargin),
			fmt.Sprintf("%.2f", ord.CreditApplied),
			fmt.Sprintf("%.2f", ord.CashDue),
			fmt.Sprintf("%.2f", ord.ShortageRefunded),
			fmt.Sprintf("%.2f", ord.ShortageCredited),
			status,
			sanitizeCSVFormulaCell(strings.Join(ord.Warnings, "; ")),
			fmt.Sprintf("%d", len(ord.Items)),
			sanitizeCSVFormulaCell(strings.Join(skus, " / ")),
		}
		if err := w.Write(row); err != nil {
			return nil, err
		}
	}
	w.Flush()
	if err := w.Error(); err != nil {
		return nil, err
	}
	return &BossReportExportFile{
		Filename:    fmt.Sprintf("经营利润报表_%s.csv", report.Label),
		ContentType: "text/csv; charset=utf-8",
		Data:        buf.Bytes(),
	}, nil
}

func buildBossReportXLSX(report *model.TradeBossReport) (*BossReportExportFile, error) {
	f := excelize.NewFile()
	defer func() { _ = f.Close() }()

	headerStyle, bodyStyle, moneyStyle, pctStyle, totalStyle, totalMoneyStyle := makeERPExportStyles(f)
	titleStyle, _ := f.NewStyle(&excelize.Style{
		Fill:      excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{"#0F172A"}},
		Font:      &excelize.Font{Bold: true, Color: "#FFFFFF", Size: 13},
		Alignment: &excelize.Alignment{Horizontal: "left", Vertical: "center"},
	})
	subTitleStyle, _ := f.NewStyle(&excelize.Style{
		Fill:      excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{"#F1F5F9"}},
		Font:      &excelize.Font{Bold: true, Color: "#334155", Size: 10},
		Alignment: &excelize.Alignment{Horizontal: "left", Vertical: "center"},
	})
	negMoneyStyle, _ := f.NewStyle(&excelize.Style{
		Font:      &excelize.Font{Bold: true, Color: "#DC2626"},
		NumFmt:    4,
		Alignment: &excelize.Alignment{Horizontal: "right", Vertical: "center"},
		Border: []excelize.Border{
			{Type: "left", Color: "#CBD5E1", Style: 1},
			{Type: "right", Color: "#CBD5E1", Style: 1},
			{Type: "top", Color: "#CBD5E1", Style: 1},
			{Type: "bottom", Color: "#CBD5E1", Style: 1},
		},
	})

	// Sheet 1: 经营总览 (Executive P&L Summary & Waterfall)
	s0 := "经营总览"
	_ = f.SetSheetName("Sheet1", s0)
	_ = f.MergeCell(s0, "A1", "E1")
	_ = f.SetCellValue(s0, "A1", fmt.Sprintf("YaERP 经营利润汇总报告 · %s（%s 至 %s）", report.Label, report.StartDate, report.EndDate))
	_ = f.SetCellStyle(s0, "A1", "E1", titleStyle)
	_ = f.SetRowHeight(s0, 1, 32)

	overviewHeaders := []string{"财务指标", "本期金额/数量", "上期金额/数量", "环比变动", "说明"}
	for i, h := range overviewHeaders {
		cell, _ := excelize.CoordinatesToCellName(i+1, 3)
		_ = f.SetCellValue(s0, cell, h)
	}
	_ = f.SetCellStyle(s0, "A3", "E3", headerStyle)
	_ = f.SetRowHeight(s0, 3, 26)

	cur, prev := report.Summary, report.Previous
	type metricRow struct {
		name  string
		curV  float64
		prevV float64
		isPct bool
		isInt bool
		note  string
	}
	metrics := []metricRow{
		{"已核算销售额 (CNY)", cur.RevenueCNY, prev.RevenueCNY, false, false, "已完成且成本、汇率齐全的实付折合人民币"},
		{"  其中：商品货款 (CNY)", cur.GoodsRevenueCNY, prev.GoodsRevenueCNY, false, false, "按明细报价拆分出的商品收入"},
		{"  其中：Ordoro未拆分总价 (CNY)", cur.BundledRevenueCNY, prev.BundledRevenueCNY, false, false, "Ordoro总价模式未拆分货款/运费部分"},
		{"  其中：客户运费收入 (CNY)", cur.FreightRevenueCNY, prev.FreightRevenueCNY, false, false, "报价运费及行运费收入"},
		{"  其中：PayPal手续费收入 (CNY)", cur.FeeRevenueCNY, prev.FeeRevenueCNY, false, false, "客户承担的手续费收入"},
		{"采购商品成本 (CNY)", cur.ProductCostCNY, prev.ProductCostCNY, false, false, "按各型号采购币种精确折算"},
		{"实际货代运费成本 (CNY)", cur.FreightCostCNY, prev.FreightCostCNY, false, false, "国内货代/快递实际支出"},
		{"附加成本/手续费支出 (CNY)", cur.AdditionalCostCNY, prev.AdditionalCostCNY, false, false, "支付通道费及其他附加支出"},
		{"总成本 (CNY)", cur.TotalCostCNY, prev.TotalCostCNY, false, false, "采购 + 运费 + 附加成本"},
		{"已核算净利润 (CNY)", cur.ProfitAmountCNY, prev.ProfitAmountCNY, false, false, "已核算销售额 − 总成本"},
		{"综合净利率", cur.ProfitMargin / 100, prev.ProfitMargin / 100, true, false, "净利润 / 已核算销售额"},
		{"全部成交销售额 (CNY)", cur.SalesRevenueCNY, prev.SalesRevenueCNY, false, false, "含在途执行中订单（已设汇率）"},
		{"已完成订单数", float64(cur.CompletedOrders), float64(prev.CompletedOrders), false, true, fmt.Sprintf("已核算 %d 单 / 待补 %d 单", cur.FinalizedOrders, cur.IncompleteOrders)},
		{"亏损单 / 低毛利单(<10%)", float64(cur.LossOrders), float64(cur.LowMarginOrders), false, true, "本期列=亏损单数，上期列=低毛利单数"},
		{"缺货退款 (CNY)", cur.ShortageRefundedCNY, prev.ShortageRefundedCNY, false, false, "缺货已退款金额折合人民币"},
		{"缺货转客户挂账 (CNY)", cur.ShortageCreditedCNY, prev.ShortageCreditedCNY, false, false, "转入客户余额抵扣后续订单"},
	}
	for i, m := range metrics {
		r := 4 + i
		_ = f.SetCellValue(s0, fmt.Sprintf("A%d", r), m.name)
		_ = f.SetCellValue(s0, fmt.Sprintf("B%d", r), m.curV)
		_ = f.SetCellValue(s0, fmt.Sprintf("C%d", r), m.prevV)
		if m.isInt {
			_ = f.SetCellValue(s0, fmt.Sprintf("D%d", r), m.curV-m.prevV)
			_ = f.SetCellStyle(s0, fmt.Sprintf("A%d", r), fmt.Sprintf("E%d", r), bodyStyle)
		} else if m.isPct {
			_ = f.SetCellValue(s0, fmt.Sprintf("D%d", r), m.curV-m.prevV)
			_ = f.SetCellStyle(s0, fmt.Sprintf("A%d", r), fmt.Sprintf("A%d", r), bodyStyle)
			_ = f.SetCellStyle(s0, fmt.Sprintf("B%d", r), fmt.Sprintf("D%d", r), pctStyle)
			_ = f.SetCellStyle(s0, fmt.Sprintf("E%d", r), fmt.Sprintf("E%d", r), bodyStyle)
		} else {
			_ = f.SetCellFormula(s0, fmt.Sprintf("D%d", r), fmt.Sprintf("B%d-C%d", r, r))
			_ = f.SetCellStyle(s0, fmt.Sprintf("A%d", r), fmt.Sprintf("A%d", r), bodyStyle)
			_ = f.SetCellStyle(s0, fmt.Sprintf("B%d", r), fmt.Sprintf("D%d", r), moneyStyle)
			_ = f.SetCellStyle(s0, fmt.Sprintf("E%d", r), fmt.Sprintf("E%d", r), bodyStyle)
		}
		_ = f.SetCellValue(s0, fmt.Sprintf("E%d", r), m.note)
		if m.name == "已核算净利润 (CNY)" {
			_ = f.SetCellStyle(s0, fmt.Sprintf("A%d", r), fmt.Sprintf("A%d", r), totalStyle)
			_ = f.SetCellStyle(s0, fmt.Sprintf("B%d", r), fmt.Sprintf("D%d", r), totalMoneyStyle)
		}
		_ = f.SetRowHeight(s0, r, 23)
	}
	_ = f.SetColWidth(s0, "A", "A", 28)
	_ = f.SetColWidth(s0, "B", "D", 18)
	_ = f.SetColWidth(s0, "E", "E", 40)

	// Sheet 2: 业务员利润汇总
	s1 := "业务员利润"
	_, _ = f.NewSheet(s1)
	h1 := []string{"业务员", "成交单", "完成单", "已核算", "待补成本", "亏损单", "低毛利单", "涉及型号数", "总数量", "销售额(CNY)", "采购成本(CNY)", "实际运费(CNY)", "附加成本(CNY)", "总成本(CNY)", "净利润(CNY)", "净利率", "利润占比"}
	for i, h := range h1 {
		cell, _ := excelize.CoordinatesToCellName(i+1, 1)
		_ = f.SetCellValue(s1, cell, h)
	}
	_ = f.SetCellStyle(s1, "A1", "Q1", headerStyle)
	_ = f.SetRowHeight(s1, 1, 28)
	for idx, sp := range report.Salespersons {
		r := idx + 2
		_ = f.SetCellValue(s1, fmt.Sprintf("A%d", r), sp.OwnerName)
		_ = f.SetCellValue(s1, fmt.Sprintf("B%d", r), sp.SalesOrders)
		_ = f.SetCellValue(s1, fmt.Sprintf("C%d", r), sp.CompletedOrders)
		_ = f.SetCellValue(s1, fmt.Sprintf("D%d", r), sp.FinalizedOrders)
		_ = f.SetCellValue(s1, fmt.Sprintf("E%d", r), sp.IncompleteOrders)
		_ = f.SetCellValue(s1, fmt.Sprintf("F%d", r), sp.LossOrders)
		_ = f.SetCellValue(s1, fmt.Sprintf("G%d", r), sp.LowMarginOrders)
		_ = f.SetCellValue(s1, fmt.Sprintf("H%d", r), sp.DistinctSKUs)
		_ = f.SetCellValue(s1, fmt.Sprintf("I%d", r), sp.TotalQuantity)
		_ = f.SetCellValue(s1, fmt.Sprintf("J%d", r), sp.RevenueCNY)
		_ = f.SetCellValue(s1, fmt.Sprintf("K%d", r), sp.ProductCostCNY)
		_ = f.SetCellValue(s1, fmt.Sprintf("L%d", r), sp.FreightCostCNY)
		_ = f.SetCellValue(s1, fmt.Sprintf("M%d", r), sp.AdditionalCostCNY)
		_ = f.SetCellValue(s1, fmt.Sprintf("N%d", r), sp.TotalCostCNY)
		_ = f.SetCellFormula(s1, fmt.Sprintf("O%d", r), fmt.Sprintf("J%d-N%d", r, r))
		_ = f.SetCellFormula(s1, fmt.Sprintf("P%d", r), fmt.Sprintf("IF(J%d>0,O%d/J%d,0)", r, r, r))
		_ = f.SetCellValue(s1, fmt.Sprintf("Q%d", r), sp.ProfitSharePct/100)
		_ = f.SetCellStyle(s1, fmt.Sprintf("A%d", r), fmt.Sprintf("I%d", r), bodyStyle)
		_ = f.SetCellStyle(s1, fmt.Sprintf("J%d", r), fmt.Sprintf("O%d", r), moneyStyle)
		if sp.ProfitAmountCNY < 0 {
			_ = f.SetCellStyle(s1, fmt.Sprintf("O%d", r), fmt.Sprintf("O%d", r), negMoneyStyle)
		}
		_ = f.SetCellStyle(s1, fmt.Sprintf("P%d", r), fmt.Sprintf("Q%d", r), pctStyle)
		_ = f.SetRowHeight(s1, r, 23)
	}
	if len(report.Salespersons) > 0 {
		tr := len(report.Salespersons) + 2
		last := tr - 1
		_ = f.SetCellValue(s1, fmt.Sprintf("A%d", tr), "团队合计")
		for _, col := range []string{"B", "C", "D", "E", "F", "G", "I", "J", "K", "L", "M", "N", "O"} {
			_ = f.SetCellFormula(s1, fmt.Sprintf("%s%d", col, tr), fmt.Sprintf("SUM(%s2:%s%d)", col, col, last))
		}
		_ = f.SetCellValue(s1, fmt.Sprintf("H%d", tr), report.TotalProducts)
		_ = f.SetCellFormula(s1, fmt.Sprintf("P%d", tr), fmt.Sprintf("IF(J%d>0,O%d/J%d,0)", tr, tr, tr))
		_ = f.SetCellValue(s1, fmt.Sprintf("Q%d", tr), 1.0)
		_ = f.SetCellStyle(s1, fmt.Sprintf("A%d", tr), fmt.Sprintf("I%d", tr), totalStyle)
		_ = f.SetCellStyle(s1, fmt.Sprintf("J%d", tr), fmt.Sprintf("O%d", tr), totalMoneyStyle)
		_ = f.SetCellStyle(s1, fmt.Sprintf("P%d", tr), fmt.Sprintf("Q%d", tr), pctStyle)
		_ = f.SetRowHeight(s1, tr, 26)
	}
	_ = f.SetColWidth(s1, "A", "A", 16)
	_ = f.SetColWidth(s1, "J", "O", 15)
	_ = f.SetColWidth(s1, "P", "Q", 11)

	// Sheet 3: 完整订单明细 (All period completed orders, no 500 cap)
	s2 := "完整订单明细"
	_, _ = f.NewSheet(s2)
	h2 := []string{"成交日期", "结算月", "订单号", "Ordoro单号", "来源", "计价模式", "客户", "业务员", "币种", "汇率", "销售额(CNY)", "采购成本(CNY)", "实际运费(CNY)", "附加成本(CNY)", "总成本(CNY)", "运费毛利(CNY)", "净利润(CNY)", "净利率", "状态", "风险提示"}
	for i, h := range h2 {
		cell, _ := excelize.CoordinatesToCellName(i+1, 1)
		_ = f.SetCellValue(s2, cell, h)
	}
	_ = f.SetCellStyle(s2, "A1", "T1", headerStyle)
	_ = f.SetRowHeight(s2, 1, 28)
	for idx, ord := range report.Orders {
		r := idx + 2
		dateStr := firstNonEmptyTrade(ord.DealDate, ord.CompletedAt.Format("2006-01-02"))
		status := "待补成本/汇率"
		if ord.Finalized {
			status = "已核算"
		}
		_ = f.SetCellValue(s2, fmt.Sprintf("A%d", r), dateStr)
		_ = f.SetCellValue(s2, fmt.Sprintf("B%d", r), ord.SettlementMonth)
		_ = f.SetCellValue(s2, fmt.Sprintf("C%d", r), ord.OrderNo)
		_ = f.SetCellValue(s2, fmt.Sprintf("D%d", r), ord.OrdoroOrderNumber)
		_ = f.SetCellValue(s2, fmt.Sprintf("E%d", r), tradeBossSourceLabel(ord.Source))
		_ = f.SetCellValue(s2, fmt.Sprintf("F%d", r), tradeBossPricingModeLabel(ord.PricingMode))
		_ = f.SetCellValue(s2, fmt.Sprintf("G%d", r), ord.CustomerName)
		_ = f.SetCellValue(s2, fmt.Sprintf("H%d", r), ord.OwnerName)
		_ = f.SetCellValue(s2, fmt.Sprintf("I%d", r), ord.Currency)
		_ = f.SetCellValue(s2, fmt.Sprintf("J%d", r), ord.ExchangeRateCNY)
		_ = f.SetCellValue(s2, fmt.Sprintf("K%d", r), ord.RevenueCNY)
		_ = f.SetCellValue(s2, fmt.Sprintf("L%d", r), ord.ProductCostCNY)
		_ = f.SetCellValue(s2, fmt.Sprintf("M%d", r), ord.FreightCostCNY)
		_ = f.SetCellValue(s2, fmt.Sprintf("N%d", r), ord.AdditionalCostCNY)
		_ = f.SetCellValue(s2, fmt.Sprintf("O%d", r), ord.TotalCostCNY)
		_ = f.SetCellValue(s2, fmt.Sprintf("P%d", r), ord.FreightProfitCNY)
		_ = f.SetCellFormula(s2, fmt.Sprintf("Q%d", r), fmt.Sprintf("K%d-O%d", r, r))
		_ = f.SetCellFormula(s2, fmt.Sprintf("R%d", r), fmt.Sprintf("IF(K%d>0,Q%d/K%d,0)", r, r, r))
		_ = f.SetCellValue(s2, fmt.Sprintf("S%d", r), status)
		_ = f.SetCellValue(s2, fmt.Sprintf("T%d", r), strings.Join(ord.Warnings, "; "))
		_ = f.SetCellStyle(s2, fmt.Sprintf("A%d", r), fmt.Sprintf("J%d", r), bodyStyle)
		_ = f.SetCellStyle(s2, fmt.Sprintf("K%d", r), fmt.Sprintf("Q%d", r), moneyStyle)
		if ord.ProfitAmountCNY < 0 {
			_ = f.SetCellStyle(s2, fmt.Sprintf("Q%d", r), fmt.Sprintf("Q%d", r), negMoneyStyle)
		}
		_ = f.SetCellStyle(s2, fmt.Sprintf("R%d", r), fmt.Sprintf("R%d", r), pctStyle)
		_ = f.SetCellStyle(s2, fmt.Sprintf("S%d", r), fmt.Sprintf("T%d", r), bodyStyle)
		_ = f.SetRowHeight(s2, r, 22)
	}
	_ = f.SetColWidth(s2, "A", "B", 12)
	_ = f.SetColWidth(s2, "C", "D", 18)
	_ = f.SetColWidth(s2, "G", "H", 18)
	_ = f.SetColWidth(s2, "K", "Q", 15)
	_ = f.SetColWidth(s2, "T", "T", 32)

	// Sheet 4: 订单型号明细
	s3 := "型号利润明细"
	_, _ = f.NewSheet(s3)
	h3 := []string{"成交日期", "订单号", "业务员", "客户", "型号(SKU)", "产品名称", "供应商", "数量", "收入口径", "行销售额(CNY)", "行成本(CNY)", "行毛利(CNY)", "毛利率"}
	for i, h := range h3 {
		cell, _ := excelize.CoordinatesToCellName(i+1, 1)
		_ = f.SetCellValue(s3, cell, h)
	}
	_ = f.SetCellStyle(s3, "A1", "M1", headerStyle)
	_ = f.SetRowHeight(s3, 1, 28)
	rowIdx := 2
	for _, ord := range report.Orders {
		dateStr := firstNonEmptyTrade(ord.DealDate, ord.CompletedAt.Format("2006-01-02"))
		for _, it := range ord.Items {
			basis := "实价"
			if it.RevenueAllocated {
				basis = "按量分摊"
			}
			_ = f.SetCellValue(s3, fmt.Sprintf("A%d", rowIdx), dateStr)
			_ = f.SetCellValue(s3, fmt.Sprintf("B%d", rowIdx), ord.OrderNo)
			_ = f.SetCellValue(s3, fmt.Sprintf("C%d", rowIdx), ord.OwnerName)
			_ = f.SetCellValue(s3, fmt.Sprintf("D%d", rowIdx), ord.CustomerName)
			_ = f.SetCellValue(s3, fmt.Sprintf("E%d", rowIdx), it.SKU)
			_ = f.SetCellValue(s3, fmt.Sprintf("F%d", rowIdx), it.ProductName)
			_ = f.SetCellValue(s3, fmt.Sprintf("G%d", rowIdx), it.SupplierName)
			_ = f.SetCellValue(s3, fmt.Sprintf("H%d", rowIdx), it.Quantity)
			_ = f.SetCellValue(s3, fmt.Sprintf("I%d", rowIdx), basis)
			_ = f.SetCellValue(s3, fmt.Sprintf("J%d", rowIdx), it.RevenueCNY)
			_ = f.SetCellValue(s3, fmt.Sprintf("K%d", rowIdx), it.PurchaseCostCNY)
			_ = f.SetCellFormula(s3, fmt.Sprintf("L%d", rowIdx), fmt.Sprintf("J%d-K%d", rowIdx, rowIdx))
			_ = f.SetCellFormula(s3, fmt.Sprintf("M%d", rowIdx), fmt.Sprintf("IF(J%d>0,L%d/J%d,0)", rowIdx, rowIdx, rowIdx))
			_ = f.SetCellStyle(s3, fmt.Sprintf("A%d", rowIdx), fmt.Sprintf("I%d", rowIdx), bodyStyle)
			_ = f.SetCellStyle(s3, fmt.Sprintf("J%d", rowIdx), fmt.Sprintf("L%d", rowIdx), moneyStyle)
			if it.ProfitCNY < 0 {
				_ = f.SetCellStyle(s3, fmt.Sprintf("L%d", rowIdx), fmt.Sprintf("L%d", rowIdx), negMoneyStyle)
			}
			_ = f.SetCellStyle(s3, fmt.Sprintf("M%d", rowIdx), fmt.Sprintf("M%d", rowIdx), pctStyle)
			_ = f.SetRowHeight(s3, rowIdx, 22)
			rowIdx++
		}
	}
	_ = f.SetColWidth(s3, "A", "B", 16)
	_ = f.SetColWidth(s3, "D", "G", 20)
	_ = f.SetColWidth(s3, "J", "L", 15)

	// Sheet 5: 币种与排行汇总
	s4 := "币种与客户排行"
	_, _ = f.NewSheet(s4)
	_ = f.MergeCell(s4, "A1", "I1")
	_ = f.SetCellValue(s4, "A1", "按原币种利润汇总")
	_ = f.SetCellStyle(s4, "A1", "I1", subTitleStyle)
	curH := []string{"币种", "已核算单数", "总收入", "商品货款", "运费收入", "PayPal手续费", "采购+附加+运费成本", "原币净利润", "净利率"}
	for i, h := range curH {
		cell, _ := excelize.CoordinatesToCellName(i+1, 2)
		_ = f.SetCellValue(s4, cell, h)
	}
	_ = f.SetCellStyle(s4, "A2", "I2", headerStyle)
	r := 3
	for _, c := range report.Currencies {
		_ = f.SetCellValue(s4, fmt.Sprintf("A%d", r), c.Currency)
		_ = f.SetCellValue(s4, fmt.Sprintf("B%d", r), c.OrderCount)
		_ = f.SetCellValue(s4, fmt.Sprintf("C%d", r), c.Revenue)
		_ = f.SetCellValue(s4, fmt.Sprintf("D%d", r), c.GoodsRevenue)
		_ = f.SetCellValue(s4, fmt.Sprintf("E%d", r), c.FreightRevenue)
		_ = f.SetCellValue(s4, fmt.Sprintf("F%d", r), c.FeeRevenue)
		_ = f.SetCellValue(s4, fmt.Sprintf("G%d", r), c.TotalCost)
		_ = f.SetCellValue(s4, fmt.Sprintf("H%d", r), c.ProfitAmount)
		_ = f.SetCellValue(s4, fmt.Sprintf("I%d", r), c.ProfitMargin/100)
		_ = f.SetCellStyle(s4, fmt.Sprintf("A%d", r), fmt.Sprintf("B%d", r), bodyStyle)
		_ = f.SetCellStyle(s4, fmt.Sprintf("C%d", r), fmt.Sprintf("H%d", r), moneyStyle)
		_ = f.SetCellStyle(s4, fmt.Sprintf("I%d", r), fmt.Sprintf("I%d", r), pctStyle)
		r++
	}
	r += 2
	_ = f.MergeCell(s4, fmt.Sprintf("A%d", r), fmt.Sprintf("F%d", r))
	_ = f.SetCellValue(s4, fmt.Sprintf("A%d", r), "客户利润排行 Top 20 (CNY)")
	_ = f.SetCellStyle(s4, fmt.Sprintf("A%d", r), fmt.Sprintf("F%d", r), subTitleStyle)
	r++
	custH := []string{"客户名称", "单数", "销售额(CNY)", "总成本(CNY)", "净利润(CNY)", "净利率"}
	for i, h := range custH {
		cell, _ := excelize.CoordinatesToCellName(i+1, r)
		_ = f.SetCellValue(s4, cell, h)
	}
	_ = f.SetCellStyle(s4, fmt.Sprintf("A%d", r), fmt.Sprintf("F%d", r), headerStyle)
	r++
	for _, cust := range report.Customers {
		_ = f.SetCellValue(s4, fmt.Sprintf("A%d", r), cust.Label)
		_ = f.SetCellValue(s4, fmt.Sprintf("B%d", r), cust.Orders)
		_ = f.SetCellValue(s4, fmt.Sprintf("C%d", r), cust.RevenueCNY)
		_ = f.SetCellValue(s4, fmt.Sprintf("D%d", r), cust.CostCNY)
		_ = f.SetCellValue(s4, fmt.Sprintf("E%d", r), cust.ProfitAmountCNY)
		_ = f.SetCellValue(s4, fmt.Sprintf("F%d", r), cust.ProfitMargin/100)
		_ = f.SetCellStyle(s4, fmt.Sprintf("A%d", r), fmt.Sprintf("B%d", r), bodyStyle)
		_ = f.SetCellStyle(s4, fmt.Sprintf("C%d", r), fmt.Sprintf("E%d", r), moneyStyle)
		_ = f.SetCellStyle(s4, fmt.Sprintf("F%d", r), fmt.Sprintf("F%d", r), pctStyle)
		r++
	}
	_ = f.SetColWidth(s4, "A", "A", 24)
	_ = f.SetColWidth(s4, "C", "H", 16)

	var buf bytes.Buffer
	if err := f.Write(&buf); err != nil {
		return nil, fmt.Errorf("生成经营利润 Excel 失败: %w", err)
	}
	return &BossReportExportFile{
		Filename:    fmt.Sprintf("经营利润报表_%s.xlsx", report.Label),
		ContentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
		Data:        buf.Bytes(),
	}, nil
}
