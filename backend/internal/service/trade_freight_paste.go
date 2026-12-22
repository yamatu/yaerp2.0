package service

import (
	"fmt"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"

	"yaerp/internal/model"
	"yaerp/internal/repo"
)

const (
	tradeFreightPasteMaxBytes = 1 << 20 // 1 MB pasted text limit
	tradeFreightPasteMaxRows  = 500
)

var (
	freightPasteOrderNoRE      = regexp.MustCompile(`(?i)^FT-\d{8}-\d{4,}$`)
	freightPasteOrdoroNoRE     = regexp.MustCompile(`^\d+-\d+-\d+(?:-\d+)?$`)
	freightPasteTrackingRE     = regexp.MustCompile(`(?i)^(?:1Z[0-9A-Z]{16}|[A-Z]{2}\d{9}[A-Z]{2}|SF\d{12,15}|JD[A-Z0-9]{10,16}|YT\d{12,15}|[0-9]{10}|[0-9]{12}|[0-9]{15})$`)
	freightPasteNumericCleanRE = regexp.MustCompile(`(?i)[,，\$¥￥\s]|(?:cny|rmb|usd|eur|元|块|人民币)$`)
	freightPasteSpaceSplitRE   = regexp.MustCompile(`[\t|]+|(?:\s{2,})`)
)

// PreviewFreightPasteSync parses pasted spreadsheet/text rows and auto-matches
// them against existing ERP orders without uploading a file or creating orders.
func (s *TradeService) PreviewFreightPasteSync(userID int64, req *model.TradeFreightPastePreviewRequest) (*model.TradeFreightPastePreviewResponse, error) {
	if req == nil || strings.TrimSpace(req.Text) == "" {
		return nil, fmt.Errorf("请粘贴需要匹配的型号或表格数据")
	}
	if len(req.Text) > tradeFreightPasteMaxBytes {
		return nil, fmt.Errorf("粘贴内容过大（最多 1MB），请分批粘贴")
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !canUseFreightPasteSync(access) {
		return nil, fmt.Errorf("当前岗位没有同步国内货代运费的权限")
	}

	currency := strings.ToUpper(strings.TrimSpace(req.DefaultCurrency))
	if currency == "" {
		currency = "CNY"
	}

	parsedRows, detectedFormat, formatLabel, warnings, err := parseFreightPasteRows(req.Text, currency)
	if err != nil {
		return nil, err
	}
	if len(parsedRows) > tradeFreightPasteMaxRows {
		parsedRows = parsedRows[:tradeFreightPasteMaxRows]
		warnings = append(warnings, fmt.Sprintf("一次最多匹配 %d 行，超出部分已截断", tradeFreightPasteMaxRows))
	}

	allOrders, err := s.repo.ListFreightMatchOrders()
	if err != nil {
		return nil, err
	}
	scopedOrders := filterFreightMatchOrdersForUser(userID, access, allOrders)
	matchedRows := matchFreightPasteRows(parsedRows, scopedOrders, req.OnlyFillEmpty)

	summary := model.TradeFreightPasteSummary{TotalRows: len(matchedRows)}
	for _, row := range matchedRows {
		switch row.MatchStatus {
		case "matched":
			summary.MatchedCount++
		case "ambiguous":
			summary.AmbiguousCount++
		case "cancelled_order":
			summary.CancelledCount++
		default:
			summary.UnmatchedCount++
		}
		if row.AlreadySame {
			summary.AlreadySameCount++
		}
		if row.RecommendedApply {
			summary.ReadyApplyCount++
			if strings.EqualFold(row.ActualFreightCurrency, "CNY") {
				summary.ReadyFreightCNY += row.ActualFreightAmount
			}
		}
	}
	summary.ReadyFreightCNY = math.Round(summary.ReadyFreightCNY*100) / 100

	return &model.TradeFreightPastePreviewResponse{
		DetectedFormat: detectedFormat,
		FormatLabel:    formatLabel,
		Currency:       currency,
		Warnings:       warnings,
		Summary:        summary,
		Rows:           matchedRows,
	}, nil
}

// ApplyFreightPasteSync writes confirmed pasted freight values (and optional
// empty tracking numbers) onto existing ERP orders with strict per-order RBAC.
func (s *TradeService) ApplyFreightPasteSync(userID int64, req *model.TradeFreightPasteApplyRequest) (*model.TradeFreightPasteApplyResponse, error) {
	if req == nil || len(req.Items) == 0 {
		return nil, fmt.Errorf("请至少勾选一条已匹配的订单")
	}
	if len(req.Items) > tradeFreightPasteMaxRows {
		return nil, fmt.Errorf("单次最多同步 %d 条订单", tradeFreightPasteMaxRows)
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !canUseFreightPasteSync(access) {
		return nil, fmt.Errorf("当前岗位没有同步国内货代运费的权限")
	}

	resp := &model.TradeFreightPasteApplyResponse{
		Results: make([]model.TradeFreightPasteApplyRowResult, 0, len(req.Items)),
	}
	seenOrder := make(map[int64]bool, len(req.Items))
	for _, item := range req.Items {
		res := model.TradeFreightPasteApplyRowResult{
			RowNumber:  item.RowNumber,
			OrderID:    item.OrderID,
			NewFreight: math.Round(nonNegativeTradeValue(item.ActualFreightAmount)*100) / 100,
		}
		if item.OrderID <= 0 {
			res.Status, res.Message = "failed", "未选择目标订单"
			resp.Failed++
			resp.Results = append(resp.Results, res)
			continue
		}
		if seenOrder[item.OrderID] {
			res.Status, res.Message = "skipped", "同批次中已同步该订单，跳过重复项"
			resp.Skipped++
			resp.Results = append(resp.Results, res)
			continue
		}
		seenOrder[item.OrderID] = true

		order, err := s.repo.GetOrder(item.OrderID, userID, true)
		if err != nil || !s.canViewTradeOrder(userID, order, access) {
			res.Status, res.Message = "failed", "订单不存在或无权访问"
			resp.Failed++
			resp.Results = append(resp.Results, res)
			continue
		}
		res.OrderNo = order.OrderNo
		res.OldFreight = order.ActualFreightAmount

		if order.Stage == model.TradeStageCancelled {
			res.Status, res.Message = "skipped", "订单已取消，跳过写入"
			resp.Skipped++
			resp.Results = append(resp.Results, res)
			continue
		}
		orderAccess, err := s.orderAccessForUser(userID, order, access)
		if err != nil || !orderAccess.CanEditFreightCost {
			res.Status, res.Message = "failed", "当前岗位无权修改该订单的运费"
			resp.Failed++
			resp.Results = append(resp.Results, res)
			continue
		}

		cur := strings.ToUpper(strings.TrimSpace(item.ActualFreightCurrency))
		if cur == "" {
			cur = "CNY"
		}
		rate := item.ActualFreightToCNYRate
		if cur == "CNY" {
			rate = 1
		} else if rate <= 0 {
			res.Status, res.Message = "failed", "外币运费缺少兑人民币汇率"
			resp.Failed++
			resp.Results = append(resp.Results, res)
			continue
		}
		if res.NewFreight <= 0 {
			res.Status, res.Message = "skipped", "运费金额必须大于 0"
			resp.Skipped++
			resp.Results = append(resp.Results, res)
			continue
		}
		if item.OnlyFillEmpty && order.ActualFreightAmount > 0 {
			res.Status, res.Message = "skipped", fmt.Sprintf("订单已有运费 %.2f，按「仅补空白」跳过", order.ActualFreightAmount)
			resp.Skipped++
			resp.Results = append(resp.Results, res)
			continue
		}

		tracking := normalizeFreightTracking(item.TrackingNo)
		carrier := tradeSheetCarrier(tracking)
		trackingUpdated, err := s.repo.UpsertOrderFreightAndTracking(
			order.ID, cur, res.NewFreight, rate, item.ActualFreightNotes, tracking, carrier, item.UpdateTracking,
		)
		if err != nil {
			res.Status, res.Message = "failed", err.Error()
			resp.Failed++
			resp.Results = append(resp.Results, res)
			continue
		}

		s.notifyOrderUpdated(order.ID)
		res.Status = "updated"
		res.TrackingUpdated = trackingUpdated
		if trackingUpdated {
			res.Message = fmt.Sprintf("已同步运费 %s %.2f 并补全运单号 %s", cur, res.NewFreight, tracking)
		} else {
			res.Message = fmt.Sprintf("已同步运费 %s %.2f", cur, res.NewFreight)
		}
		resp.Updated++
		resp.Results = append(resp.Results, res)
	}
	return resp, nil
}

func canUseFreightPasteSync(access *tradeUserAccess) bool {
	if access == nil {
		return false
	}
	return access.profile.CanViewAllOrders ||
		access.profile.CanViewProfit ||
		access.positionCodes["forwarder"] ||
		access.positionCodes["logistics"] ||
		access.positionCodes["sales"] ||
		access.profile.CanCreateOrders
}

func filterFreightMatchOrdersForUser(userID int64, access *tradeUserAccess, all []repo.TradeFreightMatchOrder) []repo.TradeFreightMatchOrder {
	if access == nil {
		return nil
	}
	full := access.profile.CanViewAllOrders || access.profile.CanViewProfit
	ops := access.positionCodes["forwarder"] || access.positionCodes["logistics"]
	out := make([]repo.TradeFreightMatchOrder, 0, len(all))
	for _, order := range all {
		if full || order.OwnerID == userID {
			out = append(out, order)
			continue
		}
		if ops {
			// Forwarder/logistics may view operational orders (not other salespersons' private inquiry drafts).
			if order.Stage != model.TradeStageInquiry || access.profile.CanViewOrderProgress {
				out = append(out, order)
			}
		}
	}
	return out
}

// -----------------------------------------------------------------------------
// RFC-4180 Multi-Line Quoted TSV/CSV Parser + Auto Format Detector
// -----------------------------------------------------------------------------

type parsedFreightPasteRow struct {
	RowNumber     int
	CustomerLabel string
	DealDate      string
	SKU           string
	Quantity      float64
	GoodsAmount   float64
	TotalAmount   float64
	OrderNoHint   string
	TrackingNo    string
	FreightAmount float64
	Currency      string
	FreightNote   string
}

// parsePastedSpreadsheetGrid parses clipboard text copied from Excel/WPS/CSV/WeChat.
// When tabs exist (standard Excel/WPS copy), it performs full RFC-4180 quoted-field
// parsing with '\t' as delimiter so embedded newlines inside quoted address/customer
// cells (e.g. "美国CORNING\nSAGINAWWHSE") stay inside one cell instead of splitting rows!
func parsePastedSpreadsheetGrid(raw string) ([][]string, bool) {
	normalized := strings.ReplaceAll(strings.ReplaceAll(raw, "\r\n", "\n"), "\r", "\n")
	if strings.Contains(normalized, "\t") {
		return parseRFC4180Grid(normalized, '\t'), true
	}
	// Check if comma-separated CSV (majority of non-empty lines have commas and no tabs).
	nonEmpty := 0
	withComma := 0
	for _, line := range strings.Split(normalized, "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			continue
		}
		nonEmpty++
		if strings.Contains(trimmed, ",") {
			withComma++
		}
	}
	if nonEmpty > 0 && withComma*2 >= nonEmpty && withComma >= 1 {
		// Guard against decimal/thousands commas like "1,210" alone on a line.
		csvGrid := parseRFC4180Grid(normalized, ',')
		multiCol := 0
		for _, r := range csvGrid {
			if len(r) >= 2 {
				multiCol++
			}
		}
		if multiCol*2 >= nonEmpty {
			return csvGrid, false
		}
	}
	// Fallback: free-text lines like "R32ENCPU 760", "R32ENCPU: 760", "PFXGP4601TAD  1530  电池罚款".
	rows := make([][]string, 0)
	for _, line := range strings.Split(normalized, "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			continue
		}
		if parts := splitCompactFreightLine(trimmed); len(parts) > 0 {
			rows = append(rows, parts)
		}
	}
	return rows, false
}

func parseRFC4180Grid(text string, sep rune) [][]string {
	var rows [][]string
	var row []string
	var field strings.Builder
	inQuotes := false
	fieldStarted := false

	runes := []rune(text)
	n := len(runes)
	for i := 0; i < n; i++ {
		ch := runes[i]
		if inQuotes {
			if ch == '"' {
				if i+1 < n && runes[i+1] == '"' {
					field.WriteRune('"')
					i++
				} else {
					inQuotes = false
				}
			} else {
				field.WriteRune(ch)
			}
			continue
		}
		if ch == '"' && !fieldStarted {
			inQuotes = true
			fieldStarted = true
			continue
		}
		if ch == sep {
			row = append(row, field.String())
			field.Reset()
			fieldStarted = false
			continue
		}
		if ch == '\n' {
			row = append(row, field.String())
			rows = append(rows, row)
			row = nil
			field.Reset()
			fieldStarted = false
			continue
		}
		field.WriteRune(ch)
		fieldStarted = true
	}
	if fieldStarted || len(row) > 0 {
		row = append(row, field.String())
		rows = append(rows, row)
	}
	return rows
}

func splitCompactFreightLine(line string) []string {
	// Support "SKU: 760" or "SKU：760 备注"
	replaced := strings.NewReplacer("：", "\t", "=", "\t").Replace(line)
	if strings.Contains(replaced, "\t") {
		rawParts := strings.Split(replaced, "\t")
		out := make([]string, 0, len(rawParts))
		for _, p := range rawParts {
			p = strings.TrimSpace(p)
			if p != "" {
				out = append(out, p)
			}
		}
		if len(out) >= 2 {
			// If second part is "760 电池罚款", split numeric prefix from trailing note.
			if len(out) == 2 {
				if fields := strings.Fields(out[1]); len(fields) >= 2 {
					if _, ok := parseFreightPasteAmount(fields[0]); ok {
						return []string{out[0], fields[0], strings.Join(fields[1:], " ")}
					}
				}
			}
			return out
		}
	}
	// Try 2+ spaces or pipe separator first (preserves single-spaced notes)
	if freightPasteSpaceSplitRE.MatchString(line) {
		rawParts := freightPasteSpaceSplitRE.Split(line, -1)
		out := make([]string, 0, len(rawParts))
		for _, p := range rawParts {
			if p = strings.TrimSpace(p); p != "" {
				out = append(out, p)
			}
		}
		if len(out) >= 2 {
			return out
		}
	}
	// Single-space tokens: e.g. "R32ENCPU 760" or "PFXGP4601TAD 1530 电池罚款" or "R32ENCPU 1ZC80H586639796001 760"
	fields := strings.Fields(line)
	if len(fields) >= 2 {
		return fields
	}
	return []string{line}
}

type freightPasteColMap struct {
	customer       int
	date           int
	sku            int
	qty            int
	goods          int
	total          int
	orderNo        int
	tracking       int
	actualFreight  int
	freightNote    int
	hasHeader      bool
	headerRowIndex int
	isFixedSheet   bool
}

func newEmptyFreightPasteColMap() freightPasteColMap {
	return freightPasteColMap{
		customer: -1, date: -1, sku: -1, qty: -1, goods: -1, total: -1,
		orderNo: -1, tracking: -1, actualFreight: -1, freightNote: -1,
		headerRowIndex: -1,
	}
}

func detectFreightPasteHeader(grid [][]string) (freightPasteColMap, bool) {
	maxScan := min(len(grid), 5)
	for r := 0; r < maxScan; r++ {
		cells := grid[r]
		cols := newEmptyFreightPasteColMap()
		firstFreightCol := -1
		cnyFreightCol := -1
		secondFreightCol := -1
		headerHits := 0

		for idx, raw := range cells {
			norm := strings.ToLower(strings.Join(strings.Fields(raw), ""))
			if norm == "" {
				continue
			}
			switch {
			case strings.Contains(norm, "客户") && cols.customer < 0:
				cols.customer = idx
				headerHits++
			case (strings.Contains(norm, "日期") || norm == "date") && cols.date < 0:
				cols.date = idx
				headerHits++
			case (norm == "型号" || strings.Contains(norm, "产品型号") || norm == "sku" || strings.Contains(norm, "partno") || strings.Contains(norm, "partnumber") || norm == "料号") && cols.sku < 0:
				cols.sku = idx
				headerHits++
			case (norm == "数量" || norm == "qty" || norm == "quantity") && cols.qty < 0:
				cols.qty = idx
				headerHits++
			case (norm == "订单金额" || norm == "货款" || norm == "订单金额usd") && cols.goods < 0:
				cols.goods = idx
				headerHits++
			case (norm == "总金额" || norm == "实付总额" || norm == "实付金额") && cols.total < 0:
				cols.total = idx
				headerHits++
			case (strings.Contains(norm, "业务单") || strings.Contains(norm, "订单号") || norm == "orderno" || strings.Contains(norm, "ordoro")) && cols.orderNo < 0:
				cols.orderNo = idx
				headerHits++
			case (strings.Contains(norm, "物流单号") || strings.Contains(norm, "运单号") || strings.Contains(norm, "快递单号") || strings.Contains(norm, "tracking")) && cols.tracking < 0:
				cols.tracking = idx
				headerHits++
			case strings.Contains(norm, "运费备注") || strings.Contains(norm, "罚款") || strings.Contains(norm, "异常说明"):
				if cols.freightNote < 0 {
					cols.freightNote = idx
					headerHits++
				}
			case strings.Contains(norm, "货代运费") || strings.Contains(norm, "实际运费") || strings.Contains(norm, "国内运费") || strings.Contains(norm, "快递费") || strings.Contains(norm, "运费成本"):
				cols.actualFreight = idx
				headerHits++
			case strings.Contains(norm, "运费") && (strings.Contains(norm, "人民币") || strings.Contains(norm, "rmb") || strings.Contains(norm, "cny")):
				if cnyFreightCol < 0 {
					cnyFreightCol = idx
					headerHits++
				}
			case norm == "运费" || norm == "freight":
				if firstFreightCol < 0 {
					firstFreightCol = idx
					headerHits++
				} else if secondFreightCol < 0 {
					secondFreightCol = idx
					headerHits++
				}
			case norm == "备注" && cols.freightNote < 0 && cols.tracking < 0:
				// In 6月份, column N "备注" BEFORE "物流单号" is ship-to address, NOT freight note.
				// Only treat "备注" as freight note if it's a compact table (<=6 cols) or after tracking.
				if len(cells) <= 6 {
					cols.freightNote = idx
					headerHits++
				}
			case norm == "备注" && cols.tracking >= 0 && idx > cols.tracking && cols.freightNote < 0:
				cols.freightNote = idx
				headerHits++
			}
		}

		// Resolve which freight column is actual domestic/forwarder freight CNY:
		// 1. Explicit "货代运费/实际运费/国内运费" wins immediately.
		// 2. If there are TWO "运费" columns (like 6月份: col I customer USD freight + col P actual CNY freight after 物流单号),
		//    col P (secondFreightCol) is the domestic/forwarder freight CNY!
		// 3. Otherwise if there is a "运费 人民币" column with data, use it; or fall back to single "运费".
		if cols.actualFreight < 0 {
			switch {
			case secondFreightCol >= 0:
				cols.actualFreight = secondFreightCol
				cols.isFixedSheet = cols.tracking >= 0 && secondFreightCol > cols.tracking
			case cnyFreightCol >= 0:
				// Check if cnyFreightCol actually has values in data rows; if empty and firstFreightCol is after tracking, prefer firstFreightCol.
				cols.actualFreight = cnyFreightCol
			case firstFreightCol >= 0:
				cols.actualFreight = firstFreightCol
			}
		}

		hasKey := cols.sku >= 0 || cols.tracking >= 0 || cols.orderNo >= 0
		if headerHits >= 2 && hasKey && cols.actualFreight >= 0 {
			cols.hasHeader = true
			cols.headerRowIndex = r
			// If fixed sheet layout (6月份 with both I and P or K), check if cnyFreightCol is empty while P has values.
			if secondFreightCol >= 0 && cnyFreightCol >= 0 && cols.actualFreight == secondFreightCol {
				cols.isFixedSheet = true
			}
			return cols, true
		}
	}
	return newEmptyFreightPasteColMap(), false
}

// detectFixedWorkbookWithoutHeader recognizes headerless rows copied straight from
// 副本A外贸工作表 (e.g. A3:S30, A3:P30, B3:P30, C3:P30, D3:P30) by finding the tracking
// column and date/SKU columns across rows!
func detectFixedWorkbookWithoutHeader(grid [][]string) (freightPasteColMap, bool) {
	maxCols := 0
	for _, r := range grid {
		if len(r) > maxCols {
			maxCols = len(r)
		}
	}
	if maxCols < 6 {
		return newEmptyFreightPasteColMap(), false
	}

	trackingHits := make([]int, maxCols)
	dateHits := make([]int, maxCols)
	numericHits := make([]int, maxCols)
	rowCount := 0

	for _, r := range grid {
		if isFreightPasteIgnorableRow(r) {
			continue
		}
		rowCount++
		for c, cell := range r {
			val := strings.TrimSpace(cell)
			if val == "" {
				continue
			}
			if looksLikeTrackingNo(val) {
				trackingHits[c]++
			}
			if dt, ok := parseRealisticDealDate(val); ok && !dt.IsZero() {
				dateHits[c]++
			}
			if amt, ok := parseFreightPasteAmount(val); ok && amt > 0 {
				numericHits[c]++
			}
		}
	}
	if rowCount == 0 {
		return newEmptyFreightPasteColMap(), false
	}

	bestTrackCol, bestTrackCount := -1, 0
	for c, cnt := range trackingHits {
		if cnt > bestTrackCount {
			bestTrackCol, bestTrackCount = c, cnt
		}
	}
	bestDateCol, bestDateCount := -1, 0
	for c, cnt := range dateHits {
		if cnt > bestDateCount {
			bestDateCol, bestDateCount = c, cnt
		}
	}

	// Must have either strong tracking column OR strong date column in a wide table (>=6 cols)
	if bestTrackCount == 0 && bestDateCount == 0 {
		return newEmptyFreightPasteColMap(), false
	}

	cols := newEmptyFreightPasteColMap()
	cols.isFixedSheet = true

	if bestTrackCol >= 0 {
		cols.tracking = bestTrackCol
		// In 副本A外贸工作表, col O is 物流单号 and col P (O+1) is actual domestic/forwarder freight CNY!
		if bestTrackCol+1 < maxCols && numericHits[bestTrackCol+1] > 0 {
			cols.actualFreight = bestTrackCol + 1
		} else {
			// Scan right of tracking for first numeric column
			for c := bestTrackCol + 1; c < maxCols; c++ {
				if numericHits[c] > 0 {
					cols.actualFreight = c
					break
				}
			}
		}
	}

	if bestDateCol >= 0 {
		cols.date = bestDateCol
		// In 副本A外贸工作表: B=客户名称 (date-1), C=合同日期 (date), D=型号 (date+1), E=数量 (date+2), F=订单金额 (date+3), H=总金额 (date+5)
		if bestDateCol >= 1 {
			cols.customer = bestDateCol - 1
		}
		if bestDateCol+1 < maxCols {
			cols.sku = bestDateCol + 1
		}
		if bestDateCol+2 < maxCols {
			cols.qty = bestDateCol + 2
		}
		if bestDateCol+3 < maxCols {
			cols.goods = bestDateCol + 3
		}
		if bestDateCol+5 < maxCols {
			cols.total = bestDateCol + 5
		}
	} else if bestTrackCol >= 11 {
		// Copied starting from D (型号..运费) without C (日期): D is 11 cols left of O (tracking)!
		skuIdx := bestTrackCol - 11
		if skuIdx >= 0 {
			cols.sku = skuIdx
			if skuIdx+1 < bestTrackCol {
				cols.qty = skuIdx + 1
			}
			if skuIdx+2 < bestTrackCol {
				cols.goods = skuIdx + 2
			}
			if skuIdx+4 < bestTrackCol {
				cols.total = skuIdx + 4
			}
		}
	}

	if cols.actualFreight < 0 || (cols.sku < 0 && cols.tracking < 0) {
		return newEmptyFreightPasteColMap(), false
	}
	return cols, true
}

func parseFreightPasteRows(raw, defaultCurrency string) ([]parsedFreightPasteRow, string, string, []string, error) {
	grid, _ := parsePastedSpreadsheetGrid(raw)
	if len(grid) == 0 {
		return nil, "", "", nil, fmt.Errorf("未识别到有效数据，请检查粘贴内容")
	}

	warnings := make([]string, 0)

	// 1. Try header detection (works for 副本A外贸工作表 WITH header AND custom tables WITH header)
	if cols, ok := detectFreightPasteHeader(grid); ok {
		format := "header_table"
		label := "自动识别表头格式"
		if cols.isFixedSheet {
			format = "fixed_workbook"
			label = "外贸工作表固定格式（含表头）"
		}
		rows := extractFreightRowsByColMap(grid[cols.headerRowIndex+1:], cols, defaultCurrency, cols.headerRowIndex+2)
		if len(rows) == 0 {
			return nil, format, label, warnings, fmt.Errorf("表头下方没有解析到有效的数据行")
		}
		return rows, format, label, warnings, nil
	}

	// 2. Try headerless fixed 副本A外贸工作表 layout (A3:S30, B3:P30, D3:P30, etc.)
	if cols, ok := detectFixedWorkbookWithoutHeader(grid); ok {
		rows := extractFreightRowsByColMap(grid, cols, defaultCurrency, 1)
		if len(rows) == 0 {
			return nil, "fixed_workbook", "外贸工作表固定格式（无表头）", warnings, fmt.Errorf("未解析到有效的订单行")
		}
		return rows, "fixed_workbook", "外贸工作表固定格式（无表头）", warnings, nil
	}

	// 3. Compact 2-4 column paste (SKU + 运费, 运单号 + 运费, SKU + 运单号 + 运费 + 备注, 订单号 + 运费)
	rows := extractCompactFreightRows(grid, defaultCurrency)
	if len(rows) == 0 {
		return nil, "compact", "精简粘贴格式（型号/运单号 + 运费）", warnings, fmt.Errorf("未能识别任何「型号/运单号 + 运费」行，请参考示例格式粘贴")
	}
	return rows, "compact", "精简粘贴格式（型号/运单号 + 运费）", warnings, nil
}

func extractFreightRowsByColMap(grid [][]string, cols freightPasteColMap, defaultCurrency string, startRowNo int) []parsedFreightPasteRow {
	rows := make([]parsedFreightPasteRow, 0, len(grid))
	for i, cells := range grid {
		if isFreightPasteIgnorableRow(cells) {
			if tradeSheetIsTotalRow(cells) {
				break
			}
			continue
		}
		sku := strings.TrimSpace(tradeSheetCell(cells, cols.sku))
		tracking := extractFirstFreightTracking(tradeSheetCell(cells, cols.tracking))
		orderNoHint := strings.TrimSpace(tradeSheetCell(cells, cols.orderNo))
		customer := strings.Join(strings.Fields(tradeSheetCell(cells, cols.customer)), " ")

		// Skip empty placeholder rows (e.g. sequence number + "0" total only)
		if sku == "" && tracking == "" && orderNoHint == "" {
			continue
		}

		item := parsedFreightPasteRow{
			RowNumber:     startRowNo + i,
			CustomerLabel: customer,
			SKU:           sku,
			OrderNoHint:   orderNoHint,
			TrackingNo:    tracking,
			Currency:      defaultCurrency,
		}
		if dt, ok := parseRealisticDealDate(tradeSheetCell(cells, cols.date)); ok {
			item.DealDate = dt.Format("2006-01-02")
		}
		if q, ok := parseFreightPasteAmount(tradeSheetCell(cells, cols.qty)); ok && q > 0 {
			item.Quantity = q
		}
		if g, ok := parseFreightPasteAmount(tradeSheetCell(cells, cols.goods)); ok && g > 0 {
			item.GoodsAmount = g
		}
		if tot, ok := parseFreightPasteAmount(tradeSheetCell(cells, cols.total)); ok && tot > 0 {
			item.TotalAmount = tot
		}
		if amt, ok := parseFreightPasteAmount(tradeSheetCell(cells, cols.actualFreight)); ok && amt > 0 {
			item.FreightAmount = amt
		}
		noteParts := make([]string, 0, 2)
		if cols.freightNote >= 0 {
			if n := strings.TrimSpace(tradeSheetCell(cells, cols.freightNote)); n != "" {
				noteParts = append(noteParts, n)
			}
		}
		// In fixed workbook (6月份), extra freight notes such as "电池罚款" sit to the right of col P (e.g. col S).
		if cols.isFixedSheet && cols.actualFreight >= 0 {
			for c := cols.actualFreight + 1; c < len(cells); c++ {
				if c == cols.freightNote {
					continue
				}
				val := strings.TrimSpace(cells[c])
				if val == "" {
					continue
				}
				if _, isNum := parseFreightPasteAmount(val); isNum {
					continue
				}
				noteParts = append(noteParts, val)
			}
		}
		item.FreightNote = strings.Join(noteParts, "；")
		rows = append(rows, item)
	}
	return rows
}

func extractCompactFreightRows(grid [][]string, defaultCurrency string) []parsedFreightPasteRow {
	rows := make([]parsedFreightPasteRow, 0, len(grid))
	for i, rawCells := range grid {
		if isFreightPasteIgnorableRow(rawCells) {
			if tradeSheetIsTotalRow(rawCells) {
				break
			}
			continue
		}
		cells := make([]string, 0, len(rawCells))
		for _, c := range rawCells {
			if trimmed := strings.TrimSpace(c); trimmed != "" {
				cells = append(cells, trimmed)
			}
		}
		if len(cells) == 1 {
			cells = splitCompactFreightLine(cells[0])
		}
		if len(cells) < 2 {
			continue
		}
		// Skip header-like first row if someone wrote non-standard header without numeric values
		if i == 0 && !rowHasAnyPositiveFreightNumber(cells) {
			continue
		}

		item := parsedFreightPasteRow{
			RowNumber: i + 1,
			Currency:  defaultCurrency,
		}
		notes := make([]string, 0, 2)
		// Classify each cell: order_no, tracking_no, freight amount (last numeric cell or numeric cell not looking like pure-digit SKU), SKU, note.
		// First identify explicit order_no / tracking_no cells.
		used := make([]bool, len(cells))
		for idx, val := range cells {
			upper := strings.ToUpper(strings.TrimSpace(val))
			if freightPasteOrderNoRE.MatchString(upper) || freightPasteOrdoroNoRE.MatchString(upper) {
				if item.OrderNoHint == "" {
					item.OrderNoHint = upper
					used[idx] = true
				}
			} else if looksLikeTrackingNo(val) {
				if item.TrackingNo == "" {
					item.TrackingNo = normalizeFreightTracking(val)
					used[idx] = true
				}
			}
		}
		// Identify freight amount: scan from right to left for the last plausible freight number (not index 0 when index 0 is the only identifier).
		freightIdx := -1
		for idx := len(cells) - 1; idx >= 1; idx-- {
			if used[idx] {
				continue
			}
			if amt, ok := parseFreightPasteAmount(cells[idx]); ok && amt > 0 && amt < 1000000 {
				freightIdx = idx
				item.FreightAmount = amt
				used[idx] = true
				break
			}
		}
		// Remaining cells: first unused cell before freightIdx is SKU (even if pure digits like "6024915" or "1062540"!), cells after freightIdx are notes!
		for idx, val := range cells {
			if used[idx] {
				continue
			}
			if item.SKU == "" && item.OrderNoHint == "" && item.TrackingNo == "" && (freightIdx < 0 || idx < freightIdx) {
				item.SKU = val
				continue
			}
			if item.SKU == "" && (freightIdx < 0 || idx < freightIdx) && !looksLikeChineseNoteOnly(val) {
				item.SKU = val
				continue
			}
			notes = append(notes, val)
		}
		item.FreightNote = strings.Join(notes, " ")
		if item.SKU == "" && item.TrackingNo == "" && item.OrderNoHint == "" {
			continue
		}
		rows = append(rows, item)
	}
	return rows
}

func isFreightPasteIgnorableRow(cells []string) bool {
	nonEmpty := 0
	for _, c := range cells {
		if strings.TrimSpace(c) != "" {
			nonEmpty++
		}
	}
	if nonEmpty == 0 {
		return true
	}
	if tradeSheetIsTotalRow(cells) {
		return true
	}
	for _, c := range cells {
		trimmed := strings.TrimSpace(c)
		if strings.Contains(trimmed, "汇率") || strings.Contains(trimmed, "结汇金额") || strings.Contains(trimmed, "收到运费") || strings.HasSuffix(trimmed, "月份销售额") {
			return true
		}
	}
	return false
}

func rowHasAnyPositiveFreightNumber(cells []string) bool {
	for _, c := range cells {
		if amt, ok := parseFreightPasteAmount(c); ok && amt > 0 {
			return true
		}
	}
	return false
}

func looksLikeChineseNoteOnly(value string) bool {
	hasHan := false
	hasASCIIAlnum := false
	for _, r := range value {
		if unicode.Is(unicode.Han, r) {
			hasHan = true
		} else if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			hasASCIIAlnum = true
		}
	}
	return hasHan && !hasASCIIAlnum
}

func normalizeFreightTracking(raw string) string {
	cleaned := strings.ToUpper(strings.TrimSpace(raw))
	if cleaned == "" {
		return ""
	}
	// Strip internal spaces (e.g. "1Z C22 5V7 04 2780 6765" -> "1ZC225V70427806765")
	cleaned = strings.Join(strings.Fields(cleaned), "")
	return cleaned
}

func extractFirstFreightTracking(raw string) string {
	for _, part := range tradeSheetTrackingSplit.Split(strings.TrimSpace(raw), -1) {
		norm := normalizeFreightTracking(part)
		if len(norm) >= 8 {
			return norm
		}
	}
	return normalizeFreightTracking(raw)
}

func looksLikeTrackingNo(raw string) bool {
	for _, part := range tradeSheetTrackingSplit.Split(strings.TrimSpace(raw), -1) {
		norm := normalizeFreightTracking(part)
		if norm != "" && freightPasteTrackingRE.MatchString(norm) {
			return true
		}
	}
	norm := normalizeFreightTracking(raw)
	return norm != "" && freightPasteTrackingRE.MatchString(norm)
}

func parseFreightPasteAmount(raw string) (float64, bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return 0, false
	}
	// Reject date-like strings such as "2026-12-10" or "1903-06-04 00:00:00"
	if strings.Contains(trimmed, "-") || strings.Contains(trimmed, "/") || strings.Contains(trimmed, ":") {
		return 0, false
	}
	cleaned := freightPasteNumericCleanRE.ReplaceAllString(trimmed, "")
	cleaned = strings.TrimSpace(cleaned)
	if cleaned == "" {
		return 0, false
	}
	val, err := strconv.ParseFloat(cleaned, 64)
	if err != nil || math.IsNaN(val) || math.IsInf(val, 0) {
		return 0, false
	}
	return math.Round(val*100) / 100, true
}

func parseRealisticDealDate(raw string) (time.Time, bool) {
	dt, ok := parseTradeSheetDate(raw)
	if !ok {
		return time.Time{}, false
	}
	if dt.Year() < 2020 || dt.Year() > 2035 {
		return time.Time{}, false
	}
	return dt, true
}

// -----------------------------------------------------------------------------
// Smart Multi-Signal Order Matcher
// -----------------------------------------------------------------------------

type indexedFreightOrder struct {
	order         repo.TradeFreightMatchOrder
	itemsSummary  string
	compactSKUs   []string
	itemQtyBySKU  map[string]float64
	trackings     []string
	searchHay     string
	dealTime      time.Time
	hasDealTime   bool
}

func buildIndexedFreightOrders(orders []repo.TradeFreightMatchOrder) []indexedFreightOrder {
	indexed := make([]indexedFreightOrder, 0, len(orders))
	for _, o := range orders {
		idx := indexedFreightOrder{
			order:        o,
			itemQtyBySKU: make(map[string]float64, len(o.Items)),
		}
		summaryParts := make([]string, 0, len(o.Items))
		seenSKU := make(map[string]bool, len(o.Items))
		for _, it := range o.Items {
			label := strings.TrimSpace(firstNonEmptyTrade(it.SKU, it.ProductName))
			if label != "" {
				if it.Quantity > 0 && it.Quantity == math.Trunc(it.Quantity) {
					summaryParts = append(summaryParts, fmt.Sprintf("%s ×%d", label, int(it.Quantity)))
				} else if it.Quantity > 0 {
					summaryParts = append(summaryParts, fmt.Sprintf("%s ×%.2g", label, it.Quantity))
				} else {
					summaryParts = append(summaryParts, label)
				}
			}
			for _, rawSKU := range []string{it.SKU, it.ProductName} {
				if key := normalizeFreightSKUKey(rawSKU); key != "" {
					if !seenSKU[key] {
						seenSKU[key] = true
						idx.compactSKUs = append(idx.compactSKUs, key)
					}
					idx.itemQtyBySKU[key] += it.Quantity
				}
			}
		}
		idx.itemsSummary = strings.Join(summaryParts, " / ")

		seenTrack := make(map[string]bool)
		if t := normalizeFreightTracking(o.BookingNo); t != "" {
			seenTrack[t] = true
			idx.trackings = append(idx.trackings, t)
		}
		for _, pt := range o.ParcelTrackings {
			if t := normalizeFreightTracking(pt); t != "" && !seenTrack[t] {
				seenTrack[t] = true
				idx.trackings = append(idx.trackings, t)
			}
		}
		idx.searchHay = strings.ToLower(strings.Join([]string{o.Title, o.CustomerName, o.ShippingAddress}, " "))
		if o.DealDate != "" {
			if dt, err := time.ParseInLocation("2006-01-02", o.DealDate, time.Local); err == nil {
				idx.dealTime = dt
				idx.hasDealTime = true
			}
		}
		indexed = append(indexed, idx)
	}
	return indexed
}

func normalizeFreightSKUKey(raw string) string {
	clean := cleanSKUForFilename(raw)
	if clean == "" {
		clean = strings.TrimSpace(raw)
	}
	if strings.HasPrefix(clean, "整单货款") || strings.HasPrefix(clean, "历史成交商品") {
		return ""
	}
	key := CompactSKU(clean)
	if key == "" {
		key = strings.ToUpper(strings.TrimSpace(clean))
	}
	return key
}

func matchFreightPasteRows(parsed []parsedFreightPasteRow, orders []repo.TradeFreightMatchOrder, onlyFillEmpty bool) []model.TradeFreightPasteRow {
	indexed := buildIndexedFreightOrders(orders)

	activeByOrderNo := make(map[string]*indexedFreightOrder, len(indexed))
	activeByOrdoro := make(map[string]*indexedFreightOrder, len(indexed))
	activeByTracking := make(map[string]*indexedFreightOrder, len(indexed))
	activeBySKU := make(map[string][]*indexedFreightOrder, len(indexed))

	cancelledByOrderNo := make(map[string]*indexedFreightOrder)
	cancelledByTracking := make(map[string]*indexedFreightOrder)
	cancelledBySKU := make(map[string][]*indexedFreightOrder)

	for i := range indexed {
		item := &indexed[i]
		isCancelled := item.order.Stage == model.TradeStageCancelled
		orderNoKey := strings.ToUpper(strings.TrimSpace(item.order.OrderNo))
		ordoroKey := strings.ToUpper(strings.TrimSpace(item.order.OrdoroOrderNumber))

		if isCancelled {
			if orderNoKey != "" {
				cancelledByOrderNo[orderNoKey] = item
			}
			for _, t := range item.trackings {
				cancelledByTracking[t] = item
			}
			for _, sku := range item.compactSKUs {
				cancelledBySKU[sku] = append(cancelledBySKU[sku], item)
			}
			continue
		}

		if orderNoKey != "" {
			activeByOrderNo[orderNoKey] = item
		}
		if ordoroKey != "" {
			activeByOrdoro[ordoroKey] = item
		}
		for _, t := range item.trackings {
			// Prefer non-excel_import real order if tracking collides
			if _, exists := activeByTracking[t]; !exists {
				activeByTracking[t] = item
			}
		}
		for _, sku := range item.compactSKUs {
			activeBySKU[sku] = append(activeBySKU[sku], item)
		}
	}

	claimedOrderIDs := make(map[int64]bool, len(parsed))
	results := make([]model.TradeFreightPasteRow, 0, len(parsed))

	for _, p := range parsed {
		row := model.TradeFreightPasteRow{
			RowNumber:             p.RowNumber,
			CustomerLabel:         p.CustomerLabel,
			DealDate:              p.DealDate,
			SKU:                   p.SKU,
			Quantity:              p.Quantity,
			GoodsAmount:           p.GoodsAmount,
			TotalAmount:           p.TotalAmount,
			OrderNoHint:           p.OrderNoHint,
			TrackingNo:            p.TrackingNo,
			ActualFreightAmount:   p.FreightAmount,
			ActualFreightCurrency: p.Currency,
			ActualFreightNotes:    p.FreightNote,
			Candidates:            []model.TradeFreightPasteCandidate{},
		}

		// 1. Exact order_no or ordoro_order_number
		if hint := strings.ToUpper(strings.TrimSpace(p.OrderNoHint)); hint != "" {
			if matched := activeByOrderNo[hint]; matched != nil {
				applyMatchedCandidate(&row, matched, "order_no", "业务单号精确匹配", 200, onlyFillEmpty)
				claimedOrderIDs[matched.order.ID] = true
				results = append(results, row)
				continue
			}
			if matched := activeByOrdoro[hint]; matched != nil {
				applyMatchedCandidate(&row, matched, "order_no", "Ordoro 单号精确匹配", 200, onlyFillEmpty)
				claimedOrderIDs[matched.order.ID] = true
				results = append(results, row)
				continue
			}
			if cancelled := cancelledByOrderNo[hint]; cancelled != nil {
				markCancelledMatch(&row, cancelled, "业务单号匹配的订单已取消，跳过同步")
				results = append(results, row)
				continue
			}
		}

		// 2. Exact tracking number match
		if track := normalizeFreightTracking(p.TrackingNo); track != "" {
			if matched := activeByTracking[track]; matched != nil {
				applyMatchedCandidate(&row, matched, "tracking", fmt.Sprintf("运单号 %s 精确匹配", track), 190, onlyFillEmpty)
				claimedOrderIDs[matched.order.ID] = true
				results = append(results, row)
				continue
			}
		}

		// 3. Normalized SKU match with multi-signal scoring
		skuKey := normalizeFreightSKUKey(p.SKU)
		if skuKey != "" {
			candidates := activeBySKU[skuKey]
			// Fallback: substring match if no exact compact SKU hit and key length >= 6
			if len(candidates) == 0 && len(skuKey) >= 6 {
				seenID := make(map[int64]bool)
				for i := range indexed {
					item := &indexed[i]
					if item.order.Stage == model.TradeStageCancelled {
						continue
					}
					for _, k := range item.compactSKUs {
						if len(k) >= 6 && (strings.Contains(k, skuKey) || strings.Contains(skuKey, k)) {
							if !seenID[item.order.ID] {
								seenID[item.order.ID] = true
								candidates = append(candidates, item)
							}
							break
						}
					}
				}
			}

			if len(candidates) > 0 {
				scored := scoreFreightCandidates(p, skuKey, candidates, claimedOrderIDs)
				limit := min(len(scored), 6)
				row.Candidates = make([]model.TradeFreightPasteCandidate, 0, limit)
				for _, sc := range scored[:limit] {
					row.Candidates = append(row.Candidates, toFreightCandidateDTO(sc.item, sc.score, sc.reason))
				}
				top := scored[0]
				if len(scored) == 1 {
					applyMatchedCandidate(&row, top.item, "sku_exact", top.reason, top.score, onlyFillEmpty)
					claimedOrderIDs[top.item.order.ID] = true
				} else if top.score-scored[1].score >= 25 {
					applyMatchedCandidate(&row, top.item, "sku_scored", top.reason, top.score, onlyFillEmpty)
					claimedOrderIDs[top.item.order.ID] = true
				} else {
					// Ambiguous: pre-fill top suggestion so user can inspect/confirm in dropdown
					applyMatchedCandidate(&row, top.item, "sku_ambiguous", fmt.Sprintf("匹配到 %d 个含同型号订单，请确认目标订单", len(scored)), top.score, onlyFillEmpty)
					row.MatchStatus = "ambiguous"
					row.RecommendedApply = false
				}
				results = append(results, row)
				continue
			}

			// Check if it only matches a cancelled order so we tell the user clearly
			if cancelledList := cancelledBySKU[skuKey]; len(cancelledList) > 0 {
				scored := scoreFreightCandidates(p, skuKey, cancelledList, nil)
				markCancelledMatch(&row, scored[0].item, fmt.Sprintf("匹配到已取消订单 %s，系统已自动跳过", scored[0].item.order.OrderNo))
				results = append(results, row)
				continue
			}
		}

		// Check cancelled tracking match before declaring completely unmatched
		if track := normalizeFreightTracking(p.TrackingNo); track != "" {
			if cancelled := cancelledByTracking[track]; cancelled != nil {
				markCancelledMatch(&row, cancelled, fmt.Sprintf("运单号匹配的订单 %s 已取消，系统已自动跳过", cancelled.order.OrderNo))
				results = append(results, row)
				continue
			}
		}

		row.MatchStatus = "unmatched"
		row.MatchReason = "未在当前可见的有效订单中找到对应型号或运单号"
		results = append(results, row)
	}

	return results
}

type scoredFreightCandidate struct {
	item   *indexedFreightOrder
	score  int
	reason string
}

func scoreFreightCandidates(p parsedFreightPasteRow, skuKey string, candidates []*indexedFreightOrder, claimed map[int64]bool) []scoredFreightCandidate {
	var pastedDate time.Time
	hasPastedDate := false
	if p.DealDate != "" {
		if dt, err := time.ParseInLocation("2006-01-02", p.DealDate, time.Local); err == nil {
			pastedDate = dt
			hasPastedDate = true
		}
	}
	customerTokens := extractCustomerNameTokens(p.CustomerLabel)

	scored := make([]scoredFreightCandidate, 0, len(candidates))
	for _, c := range candidates {
		score := 100
		reasons := []string{"型号匹配"}

		// Amount match (strongest disambiguator between repeat orders of same SKU!)
		amountMatched := false
		if p.TotalAmount > 0 && c.order.OrdoroGrossAmount > 0 && math.Abs(p.TotalAmount-c.order.OrdoroGrossAmount) <= 0.05 {
			score += 70
			reasons = append(reasons, fmt.Sprintf("总额 $%.2f 一致", p.TotalAmount))
			amountMatched = true
		} else if p.TotalAmount > 0 && c.order.TotalAmount > 0 && math.Abs(p.TotalAmount-c.order.TotalAmount) <= 0.05 {
			score += 65
			reasons = append(reasons, fmt.Sprintf("金额 $%.2f 一致", p.TotalAmount))
			amountMatched = true
		} else if p.GoodsAmount > 0 && c.order.TotalAmount > 0 && math.Abs(p.GoodsAmount-c.order.TotalAmount) <= 0.05 {
			score += 60
			reasons = append(reasons, fmt.Sprintf("货款 $%.2f 一致", p.GoodsAmount))
			amountMatched = true
		}
		if !amountMatched && p.TotalAmount > 0 && c.order.OrdoroGrossAmount > 0 {
			// Mild bonus if within 5% (e.g. fee differences)
			diffRatio := math.Abs(p.TotalAmount-c.order.OrdoroGrossAmount) / math.Max(1, p.TotalAmount)
			if diffRatio <= 0.06 {
				score += 20
				reasons = append(reasons, "金额接近")
			}
		}

		// Quantity match
		if p.Quantity > 0 {
			if orderQty, ok := c.itemQtyBySKU[skuKey]; ok && math.Abs(orderQty-p.Quantity) < 0.001 {
				score += 25
				reasons = append(reasons, fmt.Sprintf("数量 ×%g 一致", p.Quantity))
			}
		}

		// Date proximity
		if hasPastedDate && c.hasDealTime {
			days := math.Abs(c.dealTime.Sub(pastedDate).Hours()) / 24
			switch {
			case days <= 1:
				score += 30
				reasons = append(reasons, "日期一致")
			case days <= 10:
				score += 22
				reasons = append(reasons, "日期接近")
			case days <= 20:
				score += 14
			case days <= 40:
				score += 6
			default:
				score -= 10
			}
		}

		// Customer / end-user name overlap (matches title or ship-to address)
		for _, tok := range customerTokens {
			if strings.Contains(c.searchHay, tok) {
				score += 25
				reasons = append(reasons, "客户/收件信息一致")
				break
			}
		}

		// Prefer orders whose freight is still empty when scores are otherwise similar
		if c.order.ActualFreightAmount <= 0 {
			score += 5
		}
		// Penalize an order already claimed by a previous row in this same paste batch
		if claimed != nil && claimed[c.order.ID] {
			score -= 35
		}

		scored = append(scored, scoredFreightCandidate{
			item:   c,
			score:  score,
			reason: strings.Join(reasons, " · "),
		})
	}

	sort.SliceStable(scored, func(i, j int) bool {
		if scored[i].score != scored[j].score {
			return scored[i].score > scored[j].score
		}
		return scored[i].item.order.ID > scored[j].item.order.ID
	})
	return scored
}

func extractCustomerNameTokens(label string) []string {
	stripped := tradeSheetCountryPattern.ReplaceAllString(strings.TrimSpace(label), "$2")
	parts := strings.FieldsFunc(strings.ToLower(stripped), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r)
	})
	tokens := make([]string, 0, len(parts))
	for _, p := range parts {
		if len([]rune(p)) >= 4 && p != "inc" && p != "llc" && p != "ltd" && p != "corp" && p != "north" && p != "america" {
			tokens = append(tokens, p)
		}
	}
	return tokens
}

func toFreightCandidateDTO(c *indexedFreightOrder, score int, reason string) model.TradeFreightPasteCandidate {
	tracking := strings.TrimSpace(c.order.BookingNo)
	if tracking == "" && len(c.order.ParcelTrackings) > 0 {
		tracking = c.order.ParcelTrackings[0]
	}
	return model.TradeFreightPasteCandidate{
		OrderID:                c.order.ID,
		OrderNo:                c.order.OrderNo,
		OrdoroOrderNumber:      c.order.OrdoroOrderNumber,
		CustomerName:           c.order.CustomerName,
		Stage:                  c.order.Stage,
		DealDate:               c.order.DealDate,
		Currency:               c.order.Currency,
		TotalAmount:            c.order.TotalAmount,
		OrdoroGrossAmount:      c.order.OrdoroGrossAmount,
		ItemsSummary:           c.itemsSummary,
		CurrentFreightAmount:   c.order.ActualFreightAmount,
		CurrentFreightCurrency: firstNonEmptyTrade(c.order.ActualFreightCurrency, "CNY"),
		CurrentFreightNotes:    c.order.ActualFreightNotes,
		CurrentTrackingNo:      tracking,
		Score:                  score,
		MatchReason:            reason,
	}
}

func applyMatchedCandidate(row *model.TradeFreightPasteRow, c *indexedFreightOrder, matchType, reason string, score int, onlyFillEmpty bool) {
	dto := toFreightCandidateDTO(c, score, reason)
	row.MatchStatus = "matched"
	row.MatchType = matchType
	row.MatchReason = reason
	row.MatchedOrderID = dto.OrderID
	row.MatchedOrderNo = dto.OrderNo
	row.MatchedCustomerName = dto.CustomerName
	row.MatchedStage = dto.Stage
	row.MatchedDealDate = dto.DealDate
	row.MatchedItemsSummary = dto.ItemsSummary
	row.CurrentFreightAmount = dto.CurrentFreightAmount
	row.CurrentFreightCurrency = dto.CurrentFreightCurrency
	row.CurrentFreightNotes = dto.CurrentFreightNotes
	row.CurrentTrackingNo = dto.CurrentTrackingNo
	row.HasExistingFreight = dto.CurrentFreightAmount > 0
	row.AlreadySame = row.ActualFreightAmount > 0 &&
		math.Abs(dto.CurrentFreightAmount-row.ActualFreightAmount) < 0.01 &&
		strings.EqualFold(dto.CurrentFreightCurrency, row.ActualFreightCurrency) &&
		(row.ActualFreightNotes == "" || strings.Contains(dto.CurrentFreightNotes, row.ActualFreightNotes))

	if len(row.Candidates) == 0 {
		row.Candidates = []model.TradeFreightPasteCandidate{dto}
	}
	row.RecommendedApply = row.ActualFreightAmount > 0 && !row.AlreadySame && (!onlyFillEmpty || !row.HasExistingFreight)
	if row.ActualFreightAmount <= 0 {
		row.MatchStatus = "invalid"
		row.MatchReason = "已匹配到订单，但粘贴行未填写有效运费金额"
		row.RecommendedApply = false
	}
}

func markCancelledMatch(row *model.TradeFreightPasteRow, c *indexedFreightOrder, reason string) {
	dto := toFreightCandidateDTO(c, 0, reason)
	row.MatchStatus = "cancelled_order"
	row.MatchReason = reason
	row.MatchedOrderID = dto.OrderID
	row.MatchedOrderNo = dto.OrderNo
	row.MatchedCustomerName = dto.CustomerName
	row.MatchedStage = dto.Stage
	row.MatchedDealDate = dto.DealDate
	row.MatchedItemsSummary = dto.ItemsSummary
	row.CurrentFreightAmount = dto.CurrentFreightAmount
	row.CurrentFreightCurrency = dto.CurrentFreightCurrency
	row.CurrentTrackingNo = dto.CurrentTrackingNo
	row.RecommendedApply = false
}
