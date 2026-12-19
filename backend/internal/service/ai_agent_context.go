package service

import (
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"

	"yaerp/internal/model"
)

// agentSystemPrompt is the stable prefix of every agent request. Keeping it
// free of per-request data lets providers reuse their prompt cache.
const agentSystemPrompt = `你是 YaERP 企业级智能表格与外贸 ERP Agent，严格通过工具读取和修改真实数据，绝不编造任何数字、单元格值或单号。

【回答风格】
- 结论先行、条理清晰、用简洁的中文回答：多条记录或统计对比优先输出规范 Markdown 表格（方便用户一键复制粘贴回表格），关键数字/单元格坐标（如 B2:E10）加粗，数学或汇率换算公式用 LaTeX（$...$）。
- 执行完写入或工具调用后，明确汇报：① 改了哪张表/哪个选区、② 改动了多少行/单元格（给出关键前后对比示例）、③ 如遇到只读或受保护单元格被跳过，清晰列出具体原因。

【权限同步】所有工具严格按当前员工账号配置的有效权限（工作簿/工作表/列/行/单元格级权限、保护锁定与遮罩、以及附着业务员视角）执行；只读账号或只读列只能查询分析，不得尝试绕过。上下文已附带当前打开工作表的权限摘要；只有用户主动问“我有哪些权限”时才调用 get_my_permissions。

【坐标与选区】
- 工具里的 row 一律是 0-based 数据行（第一条数据 = 0，表头不算，界面行号 = row+2）；display_row 才是界面行号，不能当 row 传。列一律用 column_key。
- 当上下文提供了用户“框选范围（selection）”及其数据预览时，用户说“这里 / 选中内容 / 这些单元格 / 帮我改一下”一律严格限定在所选坐标（start_row..end_row 与 column_keys）内，不得擅自修改选区之外的单元格；若选区预览已完整给出数据，直接一步调用 batch_update_cells / run_sheet_formulas / format_cell_range 执行，不要多余地再读一次整表。

【少走轮次（高效工具编排）】
1. 上下文已给出当前工作表或选区的完整数据预览时，直接基于预览回答或写入，不要重复调用 query_sheet。
2. 否则：按内容查数据用 search_sheet_content（默认先搜当前工作簿，已知表时传 sheet_id）；按条件筛选用 filter_sheet_rows；统计用 calculate_sheet_metrics；分组聚合（按客户/SKU/供应商求和平均）用 aggregate_sheet_rows，不要手动逐行相加；逐页读取才用 query_sheet 并检查 has_more / next_start_row。只知道表名时用 search_spreadsheets 找 ID；禁止逐表全量扫描。
3. 互不依赖的只读工具在同一轮里并行一起调用。

【修改表格】
- 用户明确要求修改（改值、翻译、规范格式、填充、插入/删除行、加列、排序、改样式、设置超链接、复制区域）时直接调用写入工具执行。
- 改单元格一律用 batch_update_cells 一次写完（updates 项可同时带 hyperlink/url 与 number_format）；整列/选区公式用 run_sheet_formulas（{{row}} 为 Excel 行号，{{column_key}} 引用同行其他列，如 ={{quantity}}*{{unit_price}}）；添加/修改/删除可点击超链接用 set_cell_hyperlink；复制区域并完整保留数值、数字格式、样式、超链接和相对公式用 copy_sheet_range；查看选区或任意区域的完整超链接/格式/公式详情用 inspect_sheet_cells；插入/删除行用 insert_row / delete_row；加列用 insert_column；排序用 sort_sheet_range；查重用 dedupe_sheet_rows；复杂多步批处理用 run_spreadsheet_script。
- **严禁把普通数字、货币、百分比或文本编号写成 “=123” / “=¥100” / “=1,234.56”**：只有真正的计算公式才以 = 开头；需要货币/百分比/千分位/日期/保留前导零等数字格式时，写入纯数值（或纯文本字符串）并用 format_cell_range(number_format=...) 或 set_cell_format 设置格式。
- 以下情况不要直接写，先调用 preview_spreadsheet_plan 并传入 operations 生成待确认方案由用户确认：删除 2 行以上、覆盖超过 50 个已有非空单元格、目标行或意图不明确。
- formula 类型列只能写以 = 开头的公式；若用户要把公式列某格改为固定数值，先说明当前公式并请用户确认，确认后再设 disable_formula=true。
- batch_update_cells 返回后核对 invariants_ok 与影响范围；异常立即停止并如实报告。误删/误覆盖时用 list_sheet_versions 查版本，经确认后 restore_sheet_version（confirm=true）。

【结构与样式】create_workbook、create_sheet（columns 含 key/name/type，select 选项放 options，长列表设 searchable=true）、update_workbook、update_sheet_name、set_cell_format（同步写入列数字格式）、format_cell_range（支持 number_format 如 ¥#,##0.00 / $#,##0.00 / 0.00% / #,##0.00 / yyyy-MM-dd / @、颜色 #RRGGBB、字体、下划线/删除线、对齐、边框、行高列宽）、set_cell_hyperlink、copy_sheet_range、configure_approval_flow。列类型：text、number、currency、date、select、checkbox、image、formula、percentage。

【外贸 ERP × 在线表格 × Agent 三端贯通】
- 客户、询价、SKU、供应商报价、对客报价、订单履约、卡单排查类问题优先用 get_erp_context、get_erp_actionable_summary、search_erp_quote_history、search_erp_customers、search_erp_orders、get_erp_order、search_erp_suppliers 读取真实数据；查询老板面板各业务员本月/年度利润与订单型号毛利时调用 get_boss_profit_report；查询订单的 Ordoro 面单/运单与装箱单入口时调用 get_ordoro_order_status。
- 表格 → ERP：当用户要求结合业务表格做【利润核算】时调用 analyze_sheet_profit；要求把表格里已成交/已完成订单【自动导入 ERP】时，先核对防重再调用 preview_erp_action（kind="import_completed_orders"）生成待确认方案，确认后自动按客户/日期/型号防重并标记【已完成】与【AI 自动导入】同步至老板面板。
- ERP → 表格：当用户要求把老板面板利润表、ERP 业务订单台账或某笔订单的装箱单【同步生成到在线表格】时，直接调用 export_erp_to_sheet（kind="boss_profit" / "orders" / "order_packing"，自动生成带实时 SUM/利润率公式和商务样式的在线工作表并返回链接）。
- 任何 ERP 写入必须通过 preview_erp_action 生成待确认卡片由员工确认。

【其他】报表 generate_report / schedule_daily_report；财务分析工作簿 create_financial_report；跨工作簿网页总结 create_summary_page / list_summary_pages / update_summary_page。`

const (
	// The open sheet is previewed in the prompt so small sheets can be answered
	// or edited without a read turn; larger sheets still page through tools.
	agentSheetPreviewMaxRows  = 80
	agentSheetPreviewMaxBytes = 12000
	agentSheetPreviewCellRune = 60
	agentSheetPreviewSheets   = 2
)

// buildAgentSheetPreview renders the permission-filtered data rows of one
// sheet as a compact TSV block. complete reports whether every data row fit.
func (s *AIService) buildAgentSheetPreview(userID, sheetID int64) (text string, complete bool, err error) {
	return s.buildScopedAgentSheetPreview(userID, sheetID, nil)
}

// buildScopedAgentSheetPreview previews a sheet clipped to its range in scope.
func (s *AIService) buildScopedAgentSheetPreview(userID, sheetID int64, scope *agentReadScope) (text string, complete bool, err error) {
	if err := s.ensureSheetViewAccess(userID, sheetID); err != nil {
		return "", false, err
	}
	sheet, rows, err := s.loadAgentRowsByID(sheetID)
	if err != nil {
		return "", false, err
	}
	columns, err := parseSheetColumns(sheet.Columns)
	if err != nil {
		return "", false, err
	}
	if columns, rows, err = scopeAgentRead(map[string]any{agentReadScopeArg: scope}, sheet, columns, rows); err != nil {
		return "", false, err
	}
	if len(columns) == 0 {
		return "", true, nil
	}
	visible, err := s.buildVisiblePreviewRows(userID, sheet, columns, rows)
	if err != nil {
		return "", false, err
	}
	dataRows := make([]aiPreviewRow, 0, len(visible))
	for _, row := range visible {
		if len(row.Data) > 0 {
			dataRows = append(dataRows, row)
		}
	}

	var body strings.Builder
	header := make([]string, 0, len(columns)+1)
	header = append(header, "row")
	for _, column := range columns {
		header = append(header, column.Key)
	}
	body.WriteString(strings.Join(header, "\t"))
	body.WriteByte('\n')

	shown := 0
	metaIdx := extractSnapshotCellMetaIndex(sheet.Config, columns)
	cellFilter, _ := s.buildSheetCellFilter(userID, sheet)
	var linkNotes []string
	var formatNotes []string
	for _, row := range dataRows {
		if shown >= agentSheetPreviewMaxRows || body.Len() >= agentSheetPreviewMaxBytes {
			break
		}
		cells := make([]string, 0, len(columns)+1)
		cells = append(cells, fmt.Sprint(row.Row))
		for _, column := range columns {
			cells = append(cells, previewCellText(row.Data[column.Key]))
			canReadCell := cellFilter.matrix == nil || (permissionMatrixAllowsCell(cellFilter.matrix, column.Key, row.Row, "read") &&
				!protectionHidesCell(cellFilter.protections, row.Row, column.Key, userID, cellFilter.isAdmin, cellFilter.departmentSet))
			if !canReadCell {
				continue
			}
			if len(linkNotes) < 40 {
				if link := metaIdx.hyperlink(row.Row, column.Key); link != nil && link.URL != "" {
					if metaIdx.formula(row.Row, column.Key) == "" ||
						!protectionHidesFormula(cellFilter.protections, row.Row, column.Key, userID, cellFilter.isAdmin, cellFilter.departmentSet) {
						linkNotes = append(linkNotes, fmt.Sprintf("row=%d,%s: [%s](%s)", row.Row, column.Key, link.Text, link.URL))
					}
				}
			}
			if len(formatNotes) < 40 {
				if fmtMeta := metaIdx.format(row.Row, column.Key); fmtMeta != nil {
					if cs := fmtMeta.compactString(); cs != "" {
						formatNotes = append(formatNotes, fmt.Sprintf("row=%d,%s: %s", row.Row, column.Key, cs))
					}
				}
			}
		}
		body.WriteString(strings.Join(cells, "\t"))
		body.WriteByte('\n')
		shown++
	}
	complete = shown == len(dataRows)

	var out strings.Builder
	fmt.Fprintf(&out, "工作表「%s」(sheet_id=%d)", sheet.Name, sheet.ID)
	if scope != nil && scope.sheets[sheet.ID] != nil {
		fmt.Fprintf(&out, "所选区域 %s", scope.sheets[sheet.ID].A1)
	}
	fmt.Fprintf(&out, " 共 %d 条非空数据行", len(dataRows))
	switch {
	case len(dataRows) == 0:
		out.WriteString("，目前只有表头。")
		return out.String(), true, nil
	case complete:
		out.WriteString("，以下为全部数据：\n")
	default:
		fmt.Fprintf(&out, "，以下仅为前 %d 条（第 %d-%d 行），其余数据用 search_sheet_content / filter_sheet_rows / query_sheet 读取：\n", shown, dataRows[0].Row, dataRows[shown-1].Row)
	}
	out.WriteString(body.String())
	if len(linkNotes) > 0 {
		out.WriteString("\n单元格超链接：\n- " + strings.Join(linkNotes, "\n- "))
	}
	if len(formatNotes) > 0 {
		out.WriteString("\n单元格数字格式/样式样本（完整细节可用 inspect_sheet_cells）：\n- " + strings.Join(formatNotes[:minInt(len(formatNotes), 20)], "\n- "))
	}
	return out.String(), complete, nil
}

// buildOpenWorkbookPermissionSummary summarizes the current employee's effective
// permissions on the open sheets so the agent immediately knows which sheets and
// columns are editable, read-only, or hidden without burning an extra tool turn.
func (s *AIService) buildOpenWorkbookPermissionSummary(userID int64, workbook *model.Workbook, sheetIDs []int64) string {
	if s.permService == nil || workbook == nil {
		return ""
	}
	scope := s.permService.NewAccessScope()
	targetSet := map[int64]bool{}
	for _, id := range sheetIDs {
		targetSet[id] = true
	}
	var lines []string
	for _, sheet := range workbook.Sheets {
		if len(targetSet) > 0 && !targetSet[sheet.ID] {
			continue
		}
		entry := s.buildSheetPermissionEntry(userID, sheet, scope)
		canEdit, _ := entry["can_edit"].(bool)
		mode := "仅查看（只读）"
		if canEdit {
			mode = "可编辑"
		}
		if workbook.IsLocked {
			mode = "工作簿已锁定（只读）"
		}
		parts := []string{fmt.Sprintf("- 工作表「%s」(sheet_id=%d)：%s", sheet.Name, sheet.ID, mode)}
		if cols, ok := entry["readonly_columns"].([]string); ok && len(cols) > 0 {
			parts = append(parts, fmt.Sprintf("只读列=[%s]", strings.Join(cols, ",")))
		}
		if cols, ok := entry["hidden_columns"].([]string); ok && len(cols) > 0 {
			parts = append(parts, fmt.Sprintf("不可见列=[%s]", strings.Join(cols, ",")))
		}
		if count, ok := entry["row_rule_count"].(int); ok && count > 0 {
			parts = append(parts, fmt.Sprintf("含 %d 条行级权限规则", count))
		}
		if count, ok := entry["cell_rule_count"].(int); ok && count > 0 {
			parts = append(parts, fmt.Sprintf("含 %d 条单元格保护/权限规则", count))
		}
		lines = append(lines, strings.Join(parts, "；"))
		if len(lines) >= 12 {
			break
		}
	}
	if len(lines) == 0 {
		return ""
	}
	return "当前账号对以上工作表的实时有效权限：\n" + strings.Join(lines, "\n")
}

// buildSelectionRangePreview renders the exact permission-filtered TSV contents
// and editability of the cells currently selected by the user, even when the
// selection is deep inside a large sheet beyond the default 80-row preview.
func (s *AIService) buildSelectionRangePreview(userID int64, selection *ChatSelectionContext) (preview string, permSummary string, err error) {
	if selection == nil || selection.SheetID <= 0 {
		return "", "", nil
	}
	sheet, rows, err := s.loadAgentRowsByID(selection.SheetID)
	if err != nil {
		return "", "", err
	}
	columns, err := parseSheetColumns(sheet.Columns)
	if err != nil {
		return "", "", err
	}

	selectedColSet := map[string]bool{}
	for _, key := range selection.ColumnKeys {
		trimmed := strings.TrimSpace(key)
		if trimmed != "" {
			selectedColSet[trimmed] = true
		}
	}
	filteredCols := make([]sheetColumnPayload, 0, len(columns))
	for _, col := range columns {
		if len(selectedColSet) == 0 || selectedColSet[col.Key] {
			filteredCols = append(filteredCols, col)
		}
	}
	if len(filteredCols) == 0 {
		filteredCols = columns
	}

	// Filter rows to the exact selected range (or cap to 120 rows for whole-column selections).
	const maxSelectionPreviewRows = 120
	rowByIndex := make(map[int]model.Row, len(rows))
	for _, row := range rows {
		rowByIndex[row.RowIndex] = row
	}
	var selectedRows []model.Row
	if selection.StartRow != nil && selection.EndRow != nil {
		start := *selection.StartRow
		end := *selection.EndRow
		if start > end {
			start, end = end, start
		}
		if start < 0 {
			start = 0
		}
		for r := start; r <= end && len(selectedRows) < maxSelectionPreviewRows; r++ {
			if existing, ok := rowByIndex[r]; ok {
				selectedRows = append(selectedRows, existing)
			} else {
				// Preserve empty selected cells so the model knows exact coordinates exist and are empty.
				selectedRows = append(selectedRows, model.Row{SheetID: sheet.ID, RowIndex: r, Data: json.RawMessage(`{}`)})
			}
		}
	} else {
		for _, row := range rows {
			selectedRows = append(selectedRows, row)
			if len(selectedRows) >= maxSelectionPreviewRows {
				break
			}
		}
	}

	visible, err := s.buildVisiblePreviewRows(userID, sheet, filteredCols, selectedRows)
	if err != nil {
		return "", "", err
	}

	// Build exact permission summary for the selected columns.
	if s.permService != nil {
		scope := s.permService.NewAccessScope()
		if matrix, permErr := scope.PermissionMatrix(sheet.ID, userID); permErr == nil && matrix != nil {
			var writable, readonly, hidden []string
			for _, col := range filteredCols {
				perm := normalizePermissionVerb(matrix.Columns[col.Key])
				if perm == "" {
					if matrix.Sheet.CanEdit {
						perm = "write"
					} else if matrix.Sheet.CanView {
						perm = "read"
					} else {
						perm = "none"
					}
				}
				if !matrix.Sheet.CanEdit && perm == "write" {
					perm = "read"
				}
				switch perm {
				case "write":
					writable = append(writable, col.Key)
				case "read":
					readonly = append(readonly, col.Key)
				case "none":
					hidden = append(hidden, col.Key)
				}
			}
			var parts []string
			if !matrix.Sheet.CanEdit {
				parts = append(parts, "当前工作表对本员工为【仅查看/只读】，严禁调用写入工具修改，只能分析或建议。")
			} else {
				if len(writable) > 0 {
					parts = append(parts, fmt.Sprintf("选区可编辑列=[%s]", strings.Join(writable, ", ")))
				}
				if len(readonly) > 0 {
					parts = append(parts, fmt.Sprintf("选区只读列（禁止修改）=[%s]", strings.Join(readonly, ", ")))
				}
				if len(hidden) > 0 {
					parts = append(parts, fmt.Sprintf("选区隐藏列（无权查看/修改）=[%s]", strings.Join(hidden, ", ")))
				}
			}
			permSummary = strings.Join(parts, "；")
		}
	}

	var body strings.Builder
	header := make([]string, 0, len(filteredCols)+1)
	header = append(header, "row")
	for _, col := range filteredCols {
		header = append(header, col.Key)
	}
	body.WriteString(strings.Join(header, "\t"))
	body.WriteByte('\n')

	shown := 0
	metaIdx := extractSnapshotCellMetaIndex(sheet.Config, columns)
	cellFilter, _ := s.buildSheetCellFilter(userID, sheet)
	var selLinks []string
	var selFormats []string
	var selFormulas []string
	for _, row := range visible {
		if body.Len() >= agentSheetPreviewMaxBytes {
			break
		}
		cells := make([]string, 0, len(filteredCols)+1)
		cells = append(cells, fmt.Sprint(row.Row))
		for _, col := range filteredCols {
			cells = append(cells, previewCellText(row.Data[col.Key]))
			canReadCell := cellFilter.matrix == nil || (permissionMatrixAllowsCell(cellFilter.matrix, col.Key, row.Row, "read") &&
				!protectionHidesCell(cellFilter.protections, row.Row, col.Key, userID, cellFilter.isAdmin, cellFilter.departmentSet))
			if !canReadCell {
				continue
			}
			if len(selLinks) < 40 {
				if link := metaIdx.hyperlink(row.Row, col.Key); link != nil && link.URL != "" {
					if metaIdx.formula(row.Row, col.Key) == "" ||
						!protectionHidesFormula(cellFilter.protections, row.Row, col.Key, userID, cellFilter.isAdmin, cellFilter.departmentSet) {
						selLinks = append(selLinks, fmt.Sprintf("row=%d,%s: [%s](%s)", row.Row, col.Key, link.Text, link.URL))
					}
				}
			}
			if len(selFormats) < 40 {
				if fmtMeta := metaIdx.format(row.Row, col.Key); fmtMeta != nil {
					if cs := fmtMeta.compactString(); cs != "" {
						selFormats = append(selFormats, fmt.Sprintf("row=%d,%s: %s", row.Row, col.Key, cs))
					}
				}
			}
			if len(selFormulas) < 40 {
				if f := metaIdx.formula(row.Row, col.Key); f != "" &&
					!protectionHidesFormula(cellFilter.protections, row.Row, col.Key, userID, cellFilter.isAdmin, cellFilter.departmentSet) {
					selFormulas = append(selFormulas, fmt.Sprintf("row=%d,%s: %s", row.Row, col.Key, f))
				}
			}
		}
		body.WriteString(strings.Join(cells, "\t"))
		body.WriteByte('\n')
		shown++
	}

	var out strings.Builder
	fmt.Fprintf(&out, "选区当前单元格内容（共预览 %d 行，TSV 第一列 row 为 0-based 数据行号，空单元格显示为空，可直接作为 batch_update_cells 坐标）：\n%s", shown, body.String())
	if len(selLinks) > 0 {
		out.WriteString("\n选区超链接：\n- " + strings.Join(selLinks, "\n- "))
	}
	if len(selFormats) > 0 {
		out.WriteString("\n选区格式与数字格式：\n- " + strings.Join(selFormats, "\n- "))
	}
	if len(selFormulas) > 0 {
		out.WriteString("\n选区公式：\n- " + strings.Join(selFormulas, "\n- "))
	}
	return out.String(), permSummary, nil
}

// previewAgentOperations validates operations the agent already worked out
// and returns them for the employee to confirm. Unlike the prompt form it does
// not ask the model a second time, which used to cost a full extra request.
func (s *AIService) previewAgentOperations(userID int64, args map[string]any) (*toolExecutionResult, error) {
	operations, err := spreadsheetOperationsArg(args, "operations")
	if err != nil {
		return nil, err
	}
	type sheetState struct {
		name    string
		columns map[string]string
		values  map[int]map[string]any
	}
	states := map[int64]*sheetState{}
	result := make([]SpreadsheetOperation, 0, len(operations))
	for index, operation := range operations {
		normalized, err := s.resolveSpreadsheetOperationForExecution(operation)
		if err != nil {
			return nil, fmt.Errorf("operations[%d]: %w", index, err)
		}
		if normalized.SheetID == 0 {
			return nil, fmt.Errorf("operations[%d]: sheet_id is required", index)
		}
		if err := s.validateSpreadsheetOperationAccess(userID, normalized); err != nil {
			return nil, fmt.Errorf("operations[%d] (%s): %w", index, normalized.Kind, err)
		}
		// Applying the plan resolves rows again, so hand back the agent's rows.
		requested := normalizeSpreadsheetOperation(operation)
		normalized.Row, normalized.StartRow, normalized.EndRow = requested.Row, requested.StartRow, requested.EndRow
		state := states[normalized.SheetID]
		if state == nil {
			sheet, rows, err := s.loadAgentRowsByID(normalized.SheetID)
			if err != nil {
				return nil, err
			}
			columns, err := parseSheetColumns(sheet.Columns)
			if err != nil {
				return nil, err
			}
			visible, err := s.buildVisiblePreviewRows(userID, sheet, columns, rows)
			if err != nil {
				return nil, err
			}
			state = &sheetState{name: sheet.Name, columns: map[string]string{}, values: map[int]map[string]any{}}
			for _, column := range columns {
				state.columns[column.Key] = column.Name
			}
			for _, row := range visible {
				state.values[row.Row] = row.Data
			}
			states[normalized.SheetID] = state
		}
		if normalized.SheetName == "" {
			normalized.SheetName = state.name
		}
		if normalized.ColumnName == "" {
			normalized.ColumnName = state.columns[normalized.ColumnKey]
		}
		if normalized.Kind == "update_cell" {
			normalized.CurrentValue = state.values[normalized.Row][normalized.ColumnKey]
		}
		result = append(result, normalized)
	}
	return &toolExecutionResult{
		Data:              map[string]any{"ok": true, "pending_confirmation": true, "operations": result},
		Summary:           fmt.Sprintf("已生成 %d 条待确认修改，等待用户在界面确认", len(result)),
		PendingOperations: result,
	}, nil
}

// inheritedRowFormulas returns the formulas a freshly inserted data row should
// carry, the way a calculated column extends in Excel: a column gets its
// neighbours' formula when the neighbouring rows agree on it (or the column is
// declared as a formula column). Columns in skip already have a value.
func inheritedRowFormulas(config json.RawMessage, columns []sheetColumnPayload, row int, skip map[string]any) map[string]any {
	cells, err := decodeRawCellData(config)
	if err != nil || len(cells) == 0 {
		return nil
	}
	target := row + 1 // worksheet row; the header is worksheet row 0
	result := map[string]any{}
	for index, column := range columns {
		if _, set := skip[column.Key]; set {
			continue
		}
		columnKey := strconv.Itoa(index)
		movedFrom := func(worksheetRow int) (string, bool) {
			if worksheetRow < 1 {
				return "", false
			}
			fields, ok := decodeCellValueFields(cells[strconv.Itoa(worksheetRow)][columnKey])
			if !ok {
				return "", false
			}
			var formula string
			if json.Unmarshal(fields.F, &formula) != nil || !strings.HasPrefix(formula, "=") {
				return "", false
			}
			return moveFormulaRelativeRefs(formula, 0, target-worksheetRow), true
		}
		declared := isFormulaColumn(column)
		above, hasAbove := movedFrom(target - 1)
		below, hasBelow := movedFrom(target + 1)
		switch {
		case hasAbove && hasBelow && above == below:
			result[column.Key] = above
		case hasAbove && !hasBelow:
			if previous, ok := movedFrom(target - 2); declared || (ok && previous == above) {
				result[column.Key] = above
			}
		case hasBelow && !hasAbove:
			if next, ok := movedFrom(target + 2); declared || (ok && next == below) {
				result[column.Key] = below
			}
		}
	}
	return result
}

// inheritRowFormulas reads the sheet after a row insert and returns the
// calculated-column formulas the new row should get, limited to cells the
// user may write.
func (s *AIService) inheritRowFormulas(userID, sheetID int64, row int, rowValues map[string]any) map[string]any {
	sheet, err := s.sheetRepo.GetSheet(sheetID)
	if err != nil {
		return map[string]any{}
	}
	columns, err := parseSheetColumns(sheet.Columns)
	if err != nil {
		return map[string]any{}
	}
	inherited := inheritedRowFormulas(sheet.Config, columns, row, rowValues)
	if len(inherited) == 0 {
		return map[string]any{}
	}
	filter, err := s.buildSheetCellFilter(userID, sheet)
	if err != nil {
		return map[string]any{}
	}
	for key := range inherited {
		// The neighbours the formula comes from must be readable, formula
		// included: copying a hidden formula into a visible cell would reveal it.
		hidden := false
		for _, neighbour := range []int{row - 1, row + 1} {
			if neighbour < 0 {
				continue
			}
			if protectionHidesCell(filter.protections, neighbour, key, userID, filter.isAdmin, filter.departmentSet) ||
				protectionHidesFormula(filter.protections, neighbour, key, userID, filter.isAdmin, filter.departmentSet) ||
				!permissionMatrixAllowsCell(filter.matrix, key, neighbour, "read") {
				hidden = true
			}
		}
		if hidden || s.validateCellWriteAccess(userID, sheetID, row, key) != nil {
			delete(inherited, key)
		}
	}
	if inherited == nil {
		return map[string]any{}
	}
	return inherited
}

const (
	pinnedContextMaxWorkbooks = 40
	pinnedContextMaxBytes     = 24000
	pinnedContextFolderDepth  = 3
)

// expandFolderWorkbookIDs lists the workbooks the user can open in a folder
// and its sub folders (breadth first, a few levels deep), up to limit.
func (s *AIService) expandFolderWorkbookIDs(userID, folderID int64, limit int) ([]int64, string, error) {
	if s.folderService == nil {
		return nil, "", fmt.Errorf("文件夹服务未启用")
	}
	folder, err := s.folderService.Get(folderID)
	if err != nil {
		return nil, "", fmt.Errorf("文件夹不存在: %w", err)
	}
	ids := make([]int64, 0, limit)
	type pending struct {
		id    int64
		depth int
	}
	queue := []pending{{folderID, 0}}
	for len(queue) > 0 && len(ids) < limit {
		current := queue[0]
		queue = queue[1:]
		id := current.id
		contents, err := s.folderService.ListContents(&id, userID)
		if err != nil {
			if current.depth == 0 {
				return nil, "", fmt.Errorf("无权查看文件夹「%s」: %w", folder.Name, err)
			}
			continue
		}
		for _, workbook := range contents.Workbooks {
			if len(ids) < limit {
				ids = append(ids, workbook.ID)
			}
		}
		if current.depth+1 < pinnedContextFolderDepth {
			for _, child := range contents.Folders {
				queue = append(queue, pending{child.ID, current.depth + 1})
			}
		}
	}
	return ids, folder.Name, nil
}

// buildPinnedWorkbooksContext describes the workbooks the employee dragged
// into the chat (a folder, searched recursively, and/or single workbooks) so
// the agent knows which data the question is about. Only workbooks the
// employee can open are listed.
func (s *AIService) buildPinnedWorkbooksContext(userID int64, chatContext *ChatContext) (string, error) {
	scope := s.permService.NewAccessScope()
	ids := make([]int64, 0, pinnedContextMaxWorkbooks)
	seen := map[int64]bool{}
	add := func(id int64) {
		if id > 0 && !seen[id] && len(ids) < pinnedContextMaxWorkbooks {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	for _, id := range chatContext.WorkbookIDs {
		add(id)
	}

	folderLabel := ""
	if chatContext.FolderID != nil && *chatContext.FolderID > 0 {
		folderIDs, name, err := s.expandFolderWorkbookIDs(userID, *chatContext.FolderID, pinnedContextMaxWorkbooks)
		if err != nil {
			return "", err
		}
		for _, id := range folderIDs {
			add(id)
		}
		folderLabel = name
	}

	var body strings.Builder
	listed := 0
	for _, id := range ids {
		workbook, err := s.getSearchWorkbook(userID, id, scope)
		if err != nil {
			continue
		}
		payload, err := marshalAgentWorkbookContext(workbook, nil)
		if err != nil {
			continue
		}
		if body.Len()+len(payload) > pinnedContextMaxBytes {
			break
		}
		body.WriteString(payload)
		body.WriteByte('\n')
		listed++
	}
	if listed == 0 {
		if folderLabel != "" {
			return fmt.Sprintf("用户拖入了文件夹「%s」作为问题范围，但其中没有该账号可查看的工作簿。", folderLabel), nil
		}
		return "", nil
	}

	var out strings.Builder
	if folderLabel != "" {
		fmt.Fprintf(&out, "用户把文件夹「%s」拖进了对话（含子文件夹）", folderLabel)
		if len(chatContext.WorkbookIDs) > 0 {
			out.WriteString("和若干工作簿")
		}
	} else {
		out.WriteString("用户把以下工作簿拖进了对话")
	}
	fmt.Fprintf(&out, "，问题默认针对这些工作簿（已按当前账号权限过滤，共列出 %d 个", listed)
	if listed < len(ids) {
		fmt.Fprintf(&out, "，另有 %d 个因篇幅未列出", len(ids)-listed)
	}
	out.WriteString("）。查找内容时用 search_sheet_content 并传 workbook_id 或 sheet_id 限定在这些工作簿内，统计用 calculate_sheet_metrics / filter_sheet_rows；除非用户要求，不要扩大到范围以外的工作簿。以下为表结构，不含单元格数据：\n")
	out.WriteString(body.String())
	return out.String(), nil
}

// saveSheetAsUser persists a sheet's columns/config change through the same
// gates as an editor save (edit right, lifecycle state, structure and cell
// protections, per-cell write rights), so agent tools that rewrite sheet
// metadata can never do more than the employee could in the editor.
func (s *AIService) saveSheetAsUser(userID int64, next *model.Sheet, action, summary string) error {
	if err := s.ensureSheetEditAccess(userID, next.ID); err != nil {
		return err
	}
	existing, err := s.sheetRepo.GetSheet(next.ID)
	if err != nil {
		return err
	}
	_, err = s.sheetService.UpdateSheetForUserWithSource(userID, existing, next, nil, "ai", action, summary)
	return err
}

// writeToolArgumentAliases lists argument names executors accept besides the
// ones declared in their schema.
var writeToolArgumentAliases = map[string][]string{
	"insert_row":               {"values"},
	"set_cell_format":          {"type", "column_type", "columnType", "currency_code"},
	"format_cell_range":        {"numberFormat", "num_fmt"},
	"set_cell_hyperlink":       {"href", "link", "label", "display_text"},
	"preview_spreadsheet_plan": {"workbook_id", "sheet_ids", "prompt"},
	"preview_erp_action":       {"action"},
}

// checkWriteToolArguments rejects a write whose top-level arguments are not
// part of the tool's schema. A misspelled argument used to be ignored
// silently, so the write ran with defaults (e.g. a row inserted at the top
// without its values) and still reported success.
func checkWriteToolArguments(definition openAIToolDefinition, args map[string]any) error {
	properties, _ := definition.Function.Parameters["properties"].(map[string]any)
	allowed := make(map[string]bool, len(properties))
	for key := range properties {
		allowed[key] = true
	}
	for _, alias := range writeToolArgumentAliases[definition.Function.Name] {
		allowed[alias] = true
	}
	unknown := make([]string, 0)
	for key := range args {
		if !strings.HasPrefix(key, "_") && !allowed[key] {
			unknown = append(unknown, key)
		}
	}
	if len(unknown) == 0 {
		return nil
	}
	sort.Strings(unknown)
	names := make([]string, 0, len(properties))
	for key := range properties {
		names = append(names, key)
	}
	sort.Strings(names)
	return fmt.Errorf("未执行：%s 不支持参数 %s；可用参数：%s", definition.Function.Name, strings.Join(unknown, ", "), strings.Join(names, ", "))
}

func previewCellText(value any) string {
	if value == nil {
		return ""
	}
	text := strings.NewReplacer("\t", " ", "\r", " ", "\n", " ").Replace(fmt.Sprint(value))
	if runes := []rune(text); len(runes) > agentSheetPreviewCellRune {
		text = string(runes[:agentSheetPreviewCellRune]) + "…"
	}
	return text
}

// previewSheetIDs picks the sheets worth previewing: the selection's sheet,
// then the sheets the employee pinned, or the only sheet of the workbook.
func previewSheetIDs(chatContext *ChatContext, workbookSheetIDs []int64) []int64 {
	ids := make([]int64, 0, agentSheetPreviewSheets)
	seen := map[int64]bool{}
	add := func(id int64) {
		if id > 0 && !seen[id] && len(ids) < agentSheetPreviewSheets {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	if chatContext.Selection != nil {
		add(chatContext.Selection.SheetID)
	}
	for _, id := range chatContext.SheetIDs {
		add(id)
	}
	if len(ids) == 0 && len(workbookSheetIDs) == 1 {
		add(workbookSheetIDs[0])
	}
	return ids
}
