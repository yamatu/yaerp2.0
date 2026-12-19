package service

import (
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"

	"github.com/xuri/excelize/v2"
	"yaerp/internal/model"
)

// ---------------------------------------------------------------------------
// inspect_sheet_cells
// ---------------------------------------------------------------------------

// toolInspectSheetCells returns rich per-cell metadata (value, formula,
// hyperlink, and resolved formatting including number_format) for a bounded
// range, strictly filtered by the employee's effective permissions.
func (s *AIService) toolInspectSheetCells(userID int64, args map[string]any) (*toolExecutionResult, error) {
	sheetID, err := int64Arg(args, "sheet_id")
	if err != nil {
		return nil, err
	}
	if err := s.ensureSheetViewAccess(userID, sheetID); err != nil {
		return nil, err
	}

	sheet, err := s.sheetRepo.GetSheet(sheetID)
	if err != nil {
		return nil, err
	}
	columns, err := parseSheetColumns(sheet.Columns)
	if err != nil {
		return nil, err
	}
	rows, err := s.loadAgentRows(sheet)
	if err != nil {
		return nil, err
	}

	// Resolve requested columns (default all columns).
	requestedCols := stringSliceArg(args, "column_keys")
	selectedCols := make([]sheetColumnPayload, 0, len(columns))
	colIndexByKey := make(map[string]int, len(columns))
	for i, col := range columns {
		colIndexByKey[col.Key] = i
	}
	if len(requestedCols) == 0 {
		selectedCols = columns
	} else {
		seen := make(map[string]bool, len(requestedCols))
		for _, ref := range requestedCols {
			key, _ := resolveColumnReference(ref, columns)
			if key == "" {
				return nil, fmt.Errorf("列 %q 不存在；可用列：%s", ref, describeColumnKeys(columns))
			}
			if seen[key] {
				continue
			}
			seen[key] = true
			selectedCols = append(selectedCols, columns[colIndexByKey[key]])
		}
	}

	visible, err := s.buildVisiblePreviewRows(userID, sheet, selectedCols, rows)
	if err != nil {
		return nil, err
	}
	cellFilter, err := s.buildSheetCellFilter(userID, sheet)
	if err != nil {
		return nil, err
	}
	metaIdx := extractSnapshotCellMetaIndex(sheet.Config, columns)

	startRow, _ := intArgWithDefault(args, "start_row", 0)
	if startRow < 0 {
		startRow = 0
	}
	maxRow := startRow + 49
	if len(visible) > 0 {
		lastRow := visible[len(visible)-1].Row
		if lastRow < maxRow {
			maxRow = lastRow
		}
	}
	endRow, _ := intArgWithDefault(args, "end_row", maxRow)
	if endRow < startRow {
		endRow = startRow
	}
	if endRow-startRow > 200 {
		endRow = startRow + 200
	}
	includeEmpty := boolArg(args, "include_empty")

	visibleByRow := make(map[int]aiPreviewRow, len(visible))
	for _, r := range visible {
		visibleByRow[r.Row] = r
	}

	cells := make([]SnapshotCellMeta, 0)
	hyperlinkCount := 0
	formattedCount := 0
	formulaCount := 0
	const maxReturnedCells = 600

	for r := startRow; r <= endRow && len(cells) < maxReturnedCells; r++ {
		previewRow := visibleByRow[r]
		for _, col := range selectedCols {
			if len(cells) >= maxReturnedCells {
				break
			}
			if !permissionMatrixAllowsCell(cellFilter.matrix, col.Key, r, "read") ||
				protectionHidesCell(cellFilter.protections, r, col.Key, userID, cellFilter.isAdmin, cellFilter.departmentSet) {
				continue
			}

			val := previewRow.Data[col.Key]
			link := metaIdx.hyperlink(r, col.Key)
			fmtMeta := metaIdx.format(r, col.Key)
			formula := metaIdx.formula(r, col.Key)
			if formula != "" && protectionHidesFormula(cellFilter.protections, r, col.Key, userID, cellFilter.isAdmin, cellFilter.departmentSet) {
				formula = ""
				link = nil
			}

			isEmpty := (val == nil || val == "") && link == nil && fmtMeta == nil && formula == ""
			if isEmpty && !includeEmpty {
				continue
			}
			if link != nil {
				hyperlinkCount++
			}
			if fmtMeta != nil {
				formattedCount++
			}
			if formula != "" {
				formulaCount++
			}

			colLetter, _ := excelize.ColumnNumberToName(colIndexByKey[col.Key] + 1)
			cells = append(cells, SnapshotCellMeta{
				Row:        r,
				DisplayRow: r + 2,
				ColumnKey:  col.Key,
				ColumnName: col.Name,
				A1:         fmt.Sprintf("%s%d", colLetter, r+2),
				Value:      val,
				Formula:    formula,
				Hyperlink:  link,
				Format:     fmtMeta,
			})
		}
	}

	return &toolExecutionResult{
		Data: map[string]any{
			"ok":              true,
			"sheet_id":        sheetID,
			"sheet_name":      sheet.Name,
			"start_row":       startRow,
			"end_row":         endRow,
			"cell_count":      len(cells),
			"hyperlink_count": hyperlinkCount,
			"formatted_count": formattedCount,
			"formula_count":   formulaCount,
			"truncated":       len(cells) >= maxReturnedCells,
			"cells":           cells,
		},
		TouchedSheetIDs: []int64{sheetID},
		Summary:         fmt.Sprintf("已读取 %d 个单元格详情（含 %d 个超链接、%d 个样式/数字格式、%d 个公式）", len(cells), hyperlinkCount, formattedCount, formulaCount),
	}, nil
}

// ---------------------------------------------------------------------------
// set_cell_hyperlink
// ---------------------------------------------------------------------------

type hyperlinkEditItem struct {
	Row       int
	ColumnKey string
	URL       string
	Text      string
	Tooltip   string
	Remove    bool
}

// toolSetCellHyperlink adds, edits, or removes native clickable Univer
// hyperlinks (`p.body.customRanges`) while keeping existing styles intact.
func (s *AIService) toolSetCellHyperlink(userID int64, args map[string]any) (*toolExecutionResult, error) {
	sheetID, err := int64Arg(args, "sheet_id")
	if err != nil {
		return nil, err
	}
	if err := s.ensureSheetEditAccess(userID, sheetID); err != nil {
		return nil, err
	}

	items, err := parseHyperlinkEditItems(args)
	if err != nil {
		return nil, err
	}
	if len(items) == 0 {
		return nil, fmt.Errorf("请提供 row/column_key/url 或 links 数组")
	}
	if len(items) > 500 {
		return nil, fmt.Errorf("单次最多设置 500 个超链接，本次 %d 个", len(items))
	}

	sheet, err := s.sheetRepo.GetSheet(sheetID)
	if err != nil {
		return nil, err
	}
	columns, err := parseSheetColumns(sheet.Columns)
	if err != nil {
		return nil, err
	}
	colIndexByKey := make(map[string]int, len(columns))
	for i, col := range columns {
		colIndexByKey[col.Key] = i
	}

	access, err := newSheetCellAccessCache(s.permService, userID, sheetID, sheet.Config, true)
	if err != nil {
		return nil, err
	}

	rows, err := s.loadAgentRows(sheet)
	if err != nil {
		return nil, err
	}
	configPayload, worksheet, cellData, err := ensureAgentWorksheetSnapshot(sheet, columns, rows)
	if err != nil {
		return nil, err
	}

	applied := make([]map[string]any, 0, len(items))
	rowSyncUpdates := make([]model.CellUpdate, 0, len(items))

	for index, item := range items {
		if item.Row < 0 {
			return nil, fmt.Errorf("第 %d 项的 row 必须为非负整数", index+1)
		}
		key, _ := resolveColumnReference(item.ColumnKey, columns)
		if key == "" {
			return nil, fmt.Errorf("第 %d 项的列 %q 不存在；可用列：%s", index+1, item.ColumnKey, describeColumnKeys(columns))
		}
		wsRow := item.Row + 1
		if !access.allowsCell(key, wsRow, "write") {
			return nil, fmt.Errorf("没有权限修改第 %d 行 %s", item.Row+2, key)
		}
		if protected, reason := access.checkProtection(key, wsRow, userID); protected {
			return nil, fmt.Errorf("%s", reason)
		}

		colIdx := colIndexByKey[key]
		rowKey := strconv.Itoa(wsRow)
		colKey := strconv.Itoa(colIdx)
		rowCells, _ := cellData[rowKey].(map[string]any)
		if rowCells == nil {
			rowCells = make(map[string]any)
			cellData[rowKey] = rowCells
		}
		cell, _ := rowCells[colKey].(map[string]any)
		if cell == nil {
			cell = make(map[string]any)
			rowCells[colKey] = cell
		}

		if item.Remove {
			text := strings.TrimSpace(item.Text)
			if text == "" {
				if existing := extractCellHyperlink(cell); existing != nil && existing.Text != "" {
					text = existing.Text
				} else if v, ok := cell["v"].(string); ok {
					text = v
				} else {
					text = richTextCellValue(cell["p"])
				}
			}
			delete(cell, "p")
			cell["v"] = text
			cell["t"] = 1
			raw, _ := json.Marshal(text)
			rowSyncUpdates = append(rowSyncUpdates, model.CellUpdate{SheetID: sheetID, Row: item.Row, Col: key, Value: raw})
			applied = append(applied, map[string]any{"row": item.Row, "column_key": key, "removed": true, "text": text})
			continue
		}

		url := strings.TrimSpace(item.URL)
		if url == "" {
			return nil, fmt.Errorf("第 %d 项缺少 url（如需移除链接请传 remove=true）", index+1)
		}
		lowerURL := strings.ToLower(url)
		if !strings.HasPrefix(lowerURL, "http://") && !strings.HasPrefix(lowerURL, "https://") && !strings.HasPrefix(lowerURL, "mailto:") && !strings.HasPrefix(lowerURL, "#") {
			url = "https://" + url
		}
		displayText := strings.TrimSpace(item.Text)
		if displayText == "" {
			if existing := extractCellHyperlink(cell); existing != nil && existing.Text != "" {
				displayText = existing.Text
			} else if v, exists := cell["v"]; exists && v != nil && strings.TrimSpace(fmt.Sprint(v)) != "" {
				displayText = strings.TrimSpace(fmt.Sprint(v))
			} else {
				displayText = url
			}
		}
		cell["p"] = buildUniverHyperlinkDocument(displayText, url, item.Tooltip)
		cell["v"] = displayText
		cell["t"] = 1
		delete(cell, "f")
		delete(cell, "si")

		raw, _ := json.Marshal(displayText)
		rowSyncUpdates = append(rowSyncUpdates, model.CellUpdate{SheetID: sheetID, Row: item.Row, Col: key, Value: raw})
		applied = append(applied, map[string]any{"row": item.Row, "column_key": key, "text": displayText, "url": url})
	}

	worksheet["cellData"] = cellData
	configPayload["univerSheetData"] = worksheet
	nextConfig, err := json.Marshal(configPayload)
	if err != nil {
		return nil, fmt.Errorf("序列化超链接快照失败: %w", err)
	}
	beforeSheet := *sheet
	sheet.Config = nextConfig
	appliedUpdates := rowSyncUpdates
	if len(rowSyncUpdates) > 0 {
		cellResult, prepErr := s.sheetService.PrepareSheetCellChanges(userID, &beforeSheet, sheet, rowSyncUpdates, "ai")
		if prepErr != nil {
			return nil, fmt.Errorf("校验超链接审批规则失败: %w", prepErr)
		}
		if cellResult != nil {
			appliedUpdates = cellResult.AppliedChanges
		}
	}
	if err := s.saveSheetAsUser(userID, sheet, "sheet.hyperlink.update", fmt.Sprintf("AI 更新 %d 个单元格超链接", len(applied))); err != nil {
		return nil, fmt.Errorf("保存超链接失败: %w", err)
	}
	if len(appliedUpdates) > 0 {
		_ = s.sheetRepo.BatchUpdateCells(appliedUpdates, userID)
		s.sheetService.NotifyCellChanges(userID, appliedUpdates, "ai")
	}

	return &toolExecutionResult{
		Data: map[string]any{
			"ok":            true,
			"sheet_id":      sheetID,
			"updated_links": len(applied),
			"links":         applied,
		},
		TouchedSheetIDs: []int64{sheetID},
		ChangedSheetIDs: []int64{sheetID},
		Summary:         fmt.Sprintf("已更新 %d 个单元格超链接", len(applied)),
	}, nil
}

func parseHyperlinkEditItems(args map[string]any) ([]hyperlinkEditItem, error) {
	items := make([]hyperlinkEditItem, 0)
	if rawList, ok := args["links"].([]any); ok {
		for index, raw := range rawList {
			entry, ok := raw.(map[string]any)
			if !ok {
				return nil, fmt.Errorf("links[%d] 必须是对象", index)
			}
			row, err := intArg(entry, "row")
			if err != nil {
				return nil, fmt.Errorf("links[%d]: %w", index, err)
			}
			colKey, err := stringArg(entry, "column_key")
			if err != nil {
				return nil, fmt.Errorf("links[%d]: %w", index, err)
			}
			items = append(items, hyperlinkEditItem{
				Row:       row,
				ColumnKey: colKey,
				URL:       firstStringValue(entry, "url", "href", "link"),
				Text:      firstStringValue(entry, "text", "label", "display_text"),
				Tooltip:   firstStringValue(entry, "tooltip"),
				Remove:    boolArg(entry, "remove"),
			})
		}
	}
	if len(items) == 0 {
		if _, hasRow := args["row"]; hasRow {
			row, err := intArg(args, "row")
			if err != nil {
				return nil, err
			}
			colKey, err := stringArg(args, "column_key")
			if err != nil {
				return nil, err
			}
			items = append(items, hyperlinkEditItem{
				Row:       row,
				ColumnKey: colKey,
				URL:       firstStringValue(args, "url", "href", "link"),
				Text:      firstStringValue(args, "text", "label", "display_text"),
				Tooltip:   firstStringValue(args, "tooltip"),
				Remove:    boolArg(args, "remove"),
			})
		}
	}
	return items, nil
}

// ---------------------------------------------------------------------------
// copy_sheet_range
// ---------------------------------------------------------------------------

// toolCopySheetRange copies a rectangular block of cells (values, styles
// including number_format, native hyperlinks, and relative-shifted formulas)
// to a target coordinate within the same sheet or another authorized sheet.
// Plain numbers stay plain numbers (never prefixed with `=`).
func (s *AIService) toolCopySheetRange(userID int64, args map[string]any) (*toolExecutionResult, error) {
	sourceSheetID, err := int64Arg(args, "sheet_id")
	if err != nil {
		return nil, err
	}
	targetSheetID := sourceSheetID
	if rawTarget, exists := args["target_sheet_id"]; exists && rawTarget != nil {
		if parsed, ok := toInt64(rawTarget); ok && parsed > 0 {
			targetSheetID = parsed
		}
	}
	if err := s.ensureSheetViewAccess(userID, sourceSheetID); err != nil {
		return nil, err
	}
	if err := s.ensureSheetEditAccess(userID, targetSheetID); err != nil {
		return nil, err
	}

	srcStartRow, err := intArg(args, "source_start_row")
	if err != nil {
		return nil, fmt.Errorf("source_start_row: %w", err)
	}
	srcEndRow, _ := intArgWithDefault(args, "source_end_row", srcStartRow)
	if srcStartRow < 0 || srcEndRow < srcStartRow {
		return nil, fmt.Errorf("source_start_row / source_end_row 范围无效")
	}
	targetStartRow, err := intArg(args, "target_start_row")
	if err != nil {
		return nil, fmt.Errorf("target_start_row: %w", err)
	}
	if targetStartRow < 0 {
		return nil, fmt.Errorf("target_start_row 必须为非负整数")
	}

	copyValues := true
	if v, ok := optionalBoolArg(args, "copy_values"); ok {
		copyValues = v
	}
	copyFormats := true
	if v, ok := optionalBoolArg(args, "copy_formats"); ok {
		copyFormats = v
	}
	copyHyperlinks := true
	if v, ok := optionalBoolArg(args, "copy_hyperlinks"); ok {
		copyHyperlinks = v
	}
	copyFormulas := true
	if v, ok := optionalBoolArg(args, "copy_formulas"); ok {
		copyFormulas = v
	}
	if !copyValues && !copyFormats && !copyHyperlinks && !copyFormulas {
		return nil, fmt.Errorf("copy_values / copy_formats / copy_hyperlinks / copy_formulas 至少启用一项")
	}

	srcSheet, err := s.sheetRepo.GetSheet(sourceSheetID)
	if err != nil {
		return nil, err
	}
	srcColumns, err := parseSheetColumns(srcSheet.Columns)
	if err != nil {
		return nil, err
	}
	srcColIndexes, _, err := resolveFormatColumnIndexes(srcColumns, stringSliceArg(args, "source_column_keys"))
	if err != nil {
		return nil, err
	}
	if len(srcColIndexes) == 0 {
		return nil, fmt.Errorf("源工作表没有可复制的列")
	}

	var dstSheet *model.Sheet
	var dstColumns []sheetColumnPayload
	if targetSheetID == sourceSheetID {
		dstSheet = srcSheet
		dstColumns = srcColumns
	} else {
		dstSheet, err = s.sheetRepo.GetSheet(targetSheetID)
		if err != nil {
			return nil, err
		}
		dstColumns, err = parseSheetColumns(dstSheet.Columns)
		if err != nil {
			return nil, err
		}
	}

	dstColRefs := stringSliceArg(args, "target_column_keys")
	var dstColIndexes []int
	if len(dstColRefs) == 0 {
		dstColIndexes = make([]int, 0, len(srcColIndexes))
		for _, idx := range srcColIndexes {
			if idx >= len(dstColumns) {
				return nil, fmt.Errorf("目标工作表列数不足（需要第 %d 列）", idx+1)
			}
			dstColIndexes = append(dstColIndexes, idx)
		}
	} else {
		dstColIndexes, _, err = resolveFormatColumnIndexes(dstColumns, dstColRefs)
		if err != nil {
			return nil, err
		}
		if len(dstColIndexes) == 1 && len(srcColIndexes) > 1 {
			// Single anchor target column: expand consecutively across the same width.
			anchor := dstColIndexes[0]
			if anchor+len(srcColIndexes) > len(dstColumns) {
				return nil, fmt.Errorf("从目标起始列起剩余列数不足以容纳 %d 列", len(srcColIndexes))
			}
			expanded := make([]int, len(srcColIndexes))
			for i := range srcColIndexes {
				expanded[i] = anchor + i
			}
			dstColIndexes = expanded
		} else if len(dstColIndexes) != len(srcColIndexes) {
			return nil, fmt.Errorf("target_column_keys 数量（%d）必须与 source_column_keys（%d）一致，或仅传目标起始列", len(dstColIndexes), len(srcColIndexes))
		}
	}

	rowSpan := srcEndRow - srcStartRow + 1
	totalCells := rowSpan * len(srcColIndexes)
	if totalCells > maxBatchCellUpdates {
		return nil, fmt.Errorf("单次最多复制 %d 个单元格，本次 %d 个；请分批复制", maxBatchCellUpdates, totalCells)
	}

	srcFilter, err := s.buildSheetCellFilter(userID, srcSheet)
	if err != nil {
		return nil, err
	}
	dstAccess, err := newSheetCellAccessCache(s.permService, userID, targetSheetID, dstSheet.Config, true)
	if err != nil {
		return nil, err
	}

	srcRows, err := s.loadAgentRows(srcSheet)
	if err != nil {
		return nil, err
	}
	srcConfigPayload, srcWorksheet, srcCellData, err := ensureAgentWorksheetSnapshot(srcSheet, srcColumns, srcRows)
	if err != nil {
		return nil, err
	}
	srcStyles, _ := extractUniverStyleMap(srcSheet.Config)
	srcDefaultStyle := srcWorksheet["defaultStyle"]
	srcRowData, _ := srcWorksheet["rowData"].(map[string]any)
	srcColumnData, _ := srcWorksheet["columnData"].(map[string]any)
	srcMetaIdx := extractSnapshotCellMetaIndex(srcSheet.Config, srcColumns)

	var dstConfigPayload, dstWorksheet, dstCellData map[string]any
	if targetSheetID == sourceSheetID {
		dstConfigPayload, dstWorksheet, dstCellData = srcConfigPayload, srcWorksheet, srcCellData
	} else {
		dstRows, loadErr := s.loadAgentRows(dstSheet)
		if loadErr != nil {
			return nil, loadErr
		}
		dstConfigPayload, dstWorksheet, dstCellData, err = ensureAgentWorksheetSnapshot(dstSheet, dstColumns, dstRows)
		if err != nil {
			return nil, err
		}
	}
	_ = srcConfigPayload

	// Snapshot source cells up front so overlapping copies inside the same sheet
	// never corrupt source data mid-loop.
	type capturedCell struct {
		hasValue   bool
		value      any
		cellType   any
		formula    string
		hyperlink  *CellHyperlinkMeta
		rawP       map[string]any
		style      map[string]any
		srcRow     int
		srcCol     int
	}
	captured := make([][]capturedCell, rowSpan)
	for rOff := 0; rOff < rowSpan; rOff++ {
		srcDataRow := srcStartRow + rOff
		srcWSRow := srcDataRow + 1
		srcRowStr := strconv.Itoa(srcWSRow)
		rowCells, _ := srcCellData[srcRowStr].(map[string]any)
		var rowStyle any
		if rm, ok := srcRowData[srcRowStr].(map[string]any); ok {
			rowStyle = rm["s"]
		}

		captured[rOff] = make([]capturedCell, len(srcColIndexes))
		for cOff, srcColIdx := range srcColIndexes {
			srcColKey := srcColumns[srcColIdx].Key
			if !permissionMatrixAllowsCell(srcFilter.matrix, srcColKey, srcDataRow, "read") ||
				protectionHidesCell(srcFilter.protections, srcDataRow, srcColKey, userID, srcFilter.isAdmin, srcFilter.departmentSet) {
				return nil, fmt.Errorf("没有权限读取源单元格 %s%d", srcColumns[srcColIdx].Name, srcDataRow+2)
			}
			dstDataRow := targetStartRow + rOff
			dstColIdx := dstColIndexes[cOff]
			dstColKey := dstColumns[dstColIdx].Key
			if !dstAccess.allowsCell(dstColKey, dstDataRow+1, "write") {
				return nil, fmt.Errorf("没有权限写入目标单元格 %s%d", dstColumns[dstColIdx].Name, dstDataRow+2)
			}
			if protected, reason := dstAccess.checkProtection(dstColKey, dstDataRow+1, userID); protected {
				return nil, fmt.Errorf("%s", reason)
			}

			cellMap, _ := rowCells[strconv.Itoa(srcColIdx)].(map[string]any)
			capCell := capturedCell{srcRow: srcWSRow, srcCol: srcColIdx}
			if cellMap != nil {
				if v, exists := cellMap["v"]; exists && v != nil {
					capCell.hasValue = true
					capCell.value = v
				}
				if t, exists := cellMap["t"]; exists && t != nil {
					capCell.cellType = t
				}
				srcFormula := srcMetaIdx.formula(srcDataRow, srcColKey)
				hideSrcFormula := srcFormula != "" &&
					protectionHidesFormula(srcFilter.protections, srcDataRow, srcColKey, userID, srcFilter.isAdmin, srcFilter.departmentSet)
				if link := extractCellHyperlink(cellMap); link != nil && !hideSrcFormula {
					capCell.hyperlink = link
				} else if rawP, ok := cellMap["p"].(map[string]any); ok && rawP != nil {
					encoded, _ := json.Marshal(rawP)
					var cloned map[string]any
					if json.Unmarshal(encoded, &cloned) == nil {
						capCell.rawP = cloned
					}
				}
				if srcFormula != "" && !hideSrcFormula {
					capCell.formula = srcFormula
				}
			}

			if copyFormats {
				var colStyle any
				if cm, ok := srcColumnData[strconv.Itoa(srcColIdx)].(map[string]any); ok {
					colStyle = cm["s"]
				}
				var cellStyle any
				if cellMap != nil {
					cellStyle = cellMap["s"]
				}
				composed := composeUniverStyles(srcStyles, srcDefaultStyle, rowStyle, colStyle, cellStyle)
				if isMeaningfulUniverStyle(composed) {
					encoded, _ := json.Marshal(composed)
					var styleMap map[string]any
					if json.Unmarshal(encoded, &styleMap) == nil && len(styleMap) > 0 {
						capCell.style = styleMap
					}
				}
			}
			captured[rOff][cOff] = capCell
		}
	}

	copiedCells := 0
	copiedLinks := 0
	copiedFormats := 0
	copiedFormulas := 0
	rowSyncUpdates := make([]model.CellUpdate, 0, totalCells)

	for rOff := 0; rOff < rowSpan; rOff++ {
		dstDataRow := targetStartRow + rOff
		dstWSRow := dstDataRow + 1
		dstRowStr := strconv.Itoa(dstWSRow)
		dstRowCells, _ := dstCellData[dstRowStr].(map[string]any)
		if dstRowCells == nil {
			dstRowCells = make(map[string]any)
			dstCellData[dstRowStr] = dstRowCells
		}

		for cOff, dstColIdx := range dstColIndexes {
			src := captured[rOff][cOff]
			dstColStr := strconv.Itoa(dstColIdx)
			dstCell, _ := dstRowCells[dstColStr].(map[string]any)
			if dstCell == nil {
				dstCell = make(map[string]any)
				dstRowCells[dstColStr] = dstCell
			}

			var syncedRowVal any
			hasRowSync := false

			if copyFormulas && src.formula != "" {
				shifted := moveFormulaRelativeRefs(src.formula, dstColIdx-src.srcCol, dstWSRow-src.srcRow)
				dstCell["f"] = shifted
				delete(dstCell, "si")
				delete(dstCell, "p")
				delete(dstCell, "v")
				delete(dstCell, "t")
				copiedFormulas++
				syncedRowVal = shifted
				hasRowSync = true
			} else if copyHyperlinks && src.hyperlink != nil {
				dstCell["p"] = buildUniverHyperlinkDocument(src.hyperlink.Text, src.hyperlink.URL, src.hyperlink.Tooltip)
				dstCell["v"] = src.hyperlink.Text
				dstCell["t"] = 1
				delete(dstCell, "f")
				delete(dstCell, "si")
				copiedLinks++
				syncedRowVal = src.hyperlink.Text
				hasRowSync = true
			} else if copyValues {
				delete(dstCell, "f")
				delete(dstCell, "si")
				if src.rawP != nil {
					dstCell["p"] = src.rawP
					if src.hasValue {
						dstCell["v"] = src.value
					}
					if src.cellType != nil {
						dstCell["t"] = src.cellType
					}
					syncedRowVal = richTextCellValue(src.rawP)
					hasRowSync = true
				} else {
					delete(dstCell, "p")
					if src.hasValue {
						dstCell["v"] = src.value
						if src.cellType != nil {
							dstCell["t"] = src.cellType
						} else if encoded, err := json.Marshal(src.value); err == nil {
							if ct := univerCellValueType(encoded); ct != "" {
								if ctInt, err := strconv.Atoi(ct); err == nil {
									dstCell["t"] = ctInt
								}
							}
						}
						syncedRowVal = src.value
						hasRowSync = true
					} else {
						delete(dstCell, "v")
						delete(dstCell, "t")
						syncedRowVal = ""
						hasRowSync = true
					}
				}
			}

			if copyFormats {
				if len(src.style) > 0 {
					dstCell["s"] = src.style
					copiedFormats++
				} else {
					delete(dstCell, "s")
				}
			}

			if hasRowSync {
				if raw, err := json.Marshal(syncedRowVal); err == nil {
					rowSyncUpdates = append(rowSyncUpdates, model.CellUpdate{
						SheetID: targetSheetID,
						Row:     dstDataRow,
						Col:     dstColumns[dstColIdx].Key,
						Value:   raw,
					})
				}
			}
			copiedCells++
		}
	}

	existingRowCount, _ := dstWorksheet["rowCount"].(float64)
	neededRows := targetStartRow + rowSpan + 25
	if int(existingRowCount) < neededRows {
		dstWorksheet["rowCount"] = neededRows
	}
	dstWorksheet["cellData"] = dstCellData
	dstConfigPayload["univerSheetData"] = dstWorksheet
	nextConfig, err := json.Marshal(dstConfigPayload)
	if err != nil {
		return nil, fmt.Errorf("序列化复制结果失败: %w", err)
	}
	beforeDstSheet := *dstSheet
	dstSheet.Config = nextConfig
	appliedUpdates := rowSyncUpdates
	if len(rowSyncUpdates) > 0 {
		cellResult, prepErr := s.sheetService.PrepareSheetCellChanges(userID, &beforeDstSheet, dstSheet, rowSyncUpdates, "ai")
		if prepErr != nil {
			return nil, fmt.Errorf("校验复制区域审批规则失败: %w", prepErr)
		}
		if cellResult != nil {
			appliedUpdates = cellResult.AppliedChanges
		}
	}
	if err := s.saveSheetAsUser(userID, dstSheet, "sheet.range.copy", fmt.Sprintf("AI 复制 %d 个单元格（含格式/链接/公式）", copiedCells)); err != nil {
		return nil, fmt.Errorf("保存复制区域失败: %w", err)
	}
	if len(appliedUpdates) > 0 {
		_ = s.sheetRepo.BatchUpdateCells(appliedUpdates, userID)
		s.sheetService.NotifyCellChanges(userID, appliedUpdates, "ai")
	}
	if copiedFormulas > 0 {
		_, _ = s.sheetService.RecalculateSheetFormulas(userID, targetSheetID, func(dataRow int, _ string) bool {
			return dataRow >= targetStartRow && dataRow < targetStartRow+rowSpan
		})
	}

	touched := []int64{sourceSheetID}
	if targetSheetID != sourceSheetID {
		touched = append(touched, targetSheetID)
	}
	sort.Slice(touched, func(i, j int) bool { return touched[i] < touched[j] })

	return &toolExecutionResult{
		Data: map[string]any{
			"ok":               true,
			"source_sheet_id":  sourceSheetID,
			"target_sheet_id":  targetSheetID,
			"copied_cells":     copiedCells,
			"copied_formats":   copiedFormats,
			"copied_links":     copiedLinks,
			"copied_formulas":  copiedFormulas,
			"target_start_row": targetStartRow,
			"target_end_row":   targetStartRow + rowSpan - 1,
		},
		TouchedSheetIDs: touched,
		ChangedSheetIDs: []int64{targetSheetID},
		Summary:         fmt.Sprintf("已复制 %d 个单元格（保留 %d 处样式/数字格式、%d 个超链接、%d 个公式）", copiedCells, copiedFormats, copiedLinks, copiedFormulas),
	}, nil
}
