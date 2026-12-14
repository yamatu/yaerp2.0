package service

import (
	"encoding/json"
	"fmt"
	"reflect"
	"sort"
	"strconv"
	"strings"

	"yaerp/internal/model"
)

// planSheetSort builds a complete, validated value permutation. Rows retain
// their coordinates and IDs; sparse ranges and unreadable cells are rejected
// rather than silently sorting only the visible portion of a record.
func planSheetSort(sheetID int64, original, visible []aiPreviewRow, columns []sheetColumnPayload, start, end int, key string, descending bool) ([]model.CellUpdate, error) {
	if start < 0 || end < start {
		return nil, fmt.Errorf("排序范围无效")
	}
	knownColumns := make(map[string]bool, len(columns))
	for _, column := range columns {
		knownColumns[column.Key] = true
	}
	rawByRow := make(map[int]aiPreviewRow, len(original))
	visibleByRow := make(map[int]aiPreviewRow, len(visible))
	for _, row := range original {
		rawByRow[row.Row] = row
	}
	for _, row := range visible {
		visibleByRow[row.Row] = row
	}
	order := make([]int, 0, end-start+1)
	for row := start; row <= end; row++ {
		raw, rawExists := rawByRow[row]
		view, viewExists := visibleByRow[row]
		if !rawExists || !viewExists {
			return nil, fmt.Errorf("第 %d 行不存在，不能跨空缺行排序", row+1)
		}
		for columnKey := range raw.Data {
			if !knownColumns[columnKey] {
				return nil, fmt.Errorf("第 %d 行含有未登记的列 %s，无法安全移动完整数据行", row+1, columnKey)
			}
		}
		for _, column := range columns {
			if _, exists := raw.Data[column.Key]; exists {
				if _, readable := view.Data[column.Key]; !readable {
					return nil, fmt.Errorf("第 %d 行 %s 列不可读取；排序必须移动完整数据行", row+1, column.Key)
				}
			}
		}
		order = append(order, row)
	}
	sort.SliceStable(order, func(i, j int) bool {
		comparison := compareSheetValues(visibleByRow[order[i]].Data[key], visibleByRow[order[j]].Data[key])
		if descending {
			return comparison > 0
		}
		return comparison < 0
	})

	updates := make([]model.CellUpdate, 0)
	for index, sourceRow := range order {
		targetRow := start + index
		if sourceRow == targetRow {
			continue
		}
		source, target := visibleByRow[sourceRow].Data, visibleByRow[targetRow].Data
		for _, column := range columns {
			if column.Formula != "" || isSheetFormula(source[column.Key]) || isSheetFormula(target[column.Key]) {
				return nil, fmt.Errorf("%s 列含有公式，直接置换值会破坏相对引用；请先转换公式或缩小排序范围", column.Key)
			}
		}
		for _, column := range columns {
			value, sourceExists := source[column.Key]
			prior, targetExists := target[column.Key]
			if sourceExists == targetExists && reflect.DeepEqual(value, prior) {
				continue
			}
			// A blank source cell must clear the old value of the destination.
			// Skipping it would duplicate the previous row's data.
			raw, err := json.Marshal(value)
			if err != nil {
				return nil, fmt.Errorf("第 %d 行 %s 列无法编码: %w", sourceRow+1, column.Key, err)
			}
			updates = append(updates, model.CellUpdate{SheetID: sheetID, Row: targetRow, Col: column.Key, Value: raw})
		}
	}
	return updates, nil
}

// Univer may cache a formula's displayed value in `v`, so the visible row
// preview alone cannot reveal that the original cell has a formula in `f`.
func hasSheetSnapshotFormulas(config json.RawMessage) bool {
	var payload struct {
		Sheet struct {
			CellData map[string]map[string]json.RawMessage `json:"cellData"`
		} `json:"univerSheetData"`
	}
	if err := json.Unmarshal(config, &payload); err != nil {
		return len(config) > 0 // unknown snapshot shape: fail closed
	}
	for _, row := range payload.Sheet.CellData {
		for _, raw := range row {
			var cell map[string]any
			if json.Unmarshal(raw, &cell) == nil {
				if formula, ok := cell["f"].(string); ok && formula != "" {
					return true
				}
			}
		}
	}
	return false
}

func isSheetFormula(value any) bool {
	text, ok := value.(string)
	return ok && len(text) > 0 && text[0] == '='
}

type sortCellKey struct {
	row int
	col string
}

func extractSnapshotFormulas(config json.RawMessage, columns []sheetColumnPayload) (map[sortCellKey]string, bool) {
	result := make(map[sortCellKey]string)
	if len(config) == 0 {
		return result, true
	}
	var payload struct {
		Sheet struct {
			CellData map[string]map[string]struct {
				F  string `json:"f"`
				SI string `json:"si"`
			} `json:"cellData"`
		} `json:"univerSheetData"`
	}
	if err := json.Unmarshal(config, &payload); err != nil {
		return nil, false
	}

	type sharedOwner struct {
		row, col int
		formula  string
	}
	owners := make(map[string]sharedOwner)
	for rowKey, rowCells := range payload.Sheet.CellData {
		row, err := strconv.Atoi(rowKey)
		if err != nil || row < 0 {
			continue
		}
		for colKey, cell := range rowCells {
			col, err := strconv.Atoi(colKey)
			if err != nil || col < 0 {
				continue
			}
			if cell.SI != "" && strings.HasPrefix(strings.TrimSpace(cell.F), "=") {
				current, exists := owners[cell.SI]
				if !exists || row < current.row || (row == current.row && col < current.col) {
					owners[cell.SI] = sharedOwner{row: row, col: col, formula: strings.TrimSpace(cell.F)}
				}
			}
		}
	}

	for rowKey, rowCells := range payload.Sheet.CellData {
		row, err := strconv.Atoi(rowKey)
		if err != nil || row < 1 {
			continue
		}
		dataRow := row - 1
		for colKey, cell := range rowCells {
			col, err := strconv.Atoi(colKey)
			if err != nil || col < 0 || col >= len(columns) {
				continue
			}
			formula := strings.TrimSpace(cell.F)
			if !strings.HasPrefix(formula, "=") && cell.SI != "" {
				if owner, ok := owners[cell.SI]; ok {
					formula = moveFormulaRelativeRefs(owner.formula, col-owner.col, row-owner.row)
				}
			}
			if strings.HasPrefix(formula, "=") {
				result[sortCellKey{row: dataRow, col: columns[col].Key}] = formula
			}
		}
	}
	return result, true
}

func canMoveFormulaAcrossRowSort(formula, sheetName string, excelRow int) bool {
	trimmed := strings.TrimSpace(formula)
	if trimmed == "" || strings.Contains(strings.ToUpper(trimmed), "#REF!") {
		return false
	}
	sameSheetRelativeOK := true
	sameSheetRelativeCount := 0
	rewriteFormulaRefs(trimmed, sheetName, func(start formulaRef, end *formulaRef) string {
		if !start.rowAbs {
			sameSheetRelativeCount++
			if start.row != excelRow {
				sameSheetRelativeOK = false
			}
		}
		if end != nil && !end.rowAbs {
			sameSheetRelativeCount++
			if end.row != excelRow {
				sameSheetRelativeOK = false
			}
		}
		return ""
	})
	if !sameSheetRelativeOK {
		return false
	}
	totalRelativeCount := 0
	rewriteFormulaRefs(trimmed, anyFormulaSheet, func(start formulaRef, end *formulaRef) string {
		if !start.rowAbs {
			totalRelativeCount++
		}
		if end != nil && !end.rowAbs {
			totalRelativeCount++
		}
		return ""
	})
	// Reject cross-sheet relative row references (e.g. Sheet2!A2 without $)
	// because only this sheet's rows are reordered.
	return totalRelativeCount == sameSheetRelativeCount
}

// planSheetSortWithFormulas extends planSheetSort by translating row-local or
// $-locked formulas with moveFormulaRelativeRefs, while refusing cross-row or
// cross-sheet relative formulas that permutation would corrupt.
func planSheetSortWithFormulas(sheet *model.Sheet, original, visible []aiPreviewRow, columns []sheetColumnPayload, start, end int, key string, descending bool, hiddenFormulaCheck ...func(dataRow int, columnKey string) bool) ([]model.CellUpdate, int, error) {
	if start < 0 || end < start {
		return nil, 0, fmt.Errorf("排序范围无效")
	}
	knownColumns := make(map[string]bool, len(columns))
	for _, column := range columns {
		knownColumns[column.Key] = true
	}
	rawByRow := make(map[int]aiPreviewRow, len(original))
	visibleByRow := make(map[int]aiPreviewRow, len(visible))
	for _, row := range original {
		rawByRow[row.Row] = row
	}
	for _, row := range visible {
		visibleByRow[row.Row] = row
	}
	snapshotFormulas, parsedSnapshot := extractSnapshotFormulas(sheet.Config, columns)
	if !parsedSnapshot {
		return nil, 0, fmt.Errorf("工作表结构无法解析，请刷新后再排序")
	}

	resolveCellFormula := func(rowIdx int, colKey string, rawVal any) (string, bool) {
		if f, ok := snapshotFormulas[sortCellKey{row: rowIdx, col: colKey}]; ok {
			return f, true
		}
		if isSheetFormula(rawVal) {
			return fmt.Sprint(rawVal), true
		}
		return "", false
	}

	order := make([]int, 0, end-start+1)
	for row := start; row <= end; row++ {
		raw, rawExists := rawByRow[row]
		view, viewExists := visibleByRow[row]
		if !rawExists || !viewExists {
			return nil, 0, fmt.Errorf("第 %d 行不存在，不能跨空缺行排序", row+1)
		}
		for columnKey := range raw.Data {
			if !knownColumns[columnKey] {
				return nil, 0, fmt.Errorf("第 %d 行含有未登记的列 %s，无法安全移动完整数据行", row+1, columnKey)
			}
		}
		for _, column := range columns {
			if _, exists := raw.Data[column.Key]; exists {
				if _, readable := view.Data[column.Key]; !readable {
					return nil, 0, fmt.Errorf("第 %d 行 %s 列不可读取；排序必须移动完整数据行", row+1, column.Key)
				}
			}
			if formula, ok := resolveCellFormula(row, column.Key, raw.Data[column.Key]); ok {
				if len(hiddenFormulaCheck) > 0 && hiddenFormulaCheck[0] != nil && hiddenFormulaCheck[0](row, column.Key) {
					return nil, 0, fmt.Errorf("第 %d 行 %s 列包含受保护的隐藏公式，无法排序", row+1, column.Key)
				}
				if !canMoveFormulaAcrossRowSort(formula, sheet.Name, row+2) {
					return nil, 0, fmt.Errorf("第 %d 行 %s 列公式（%s）包含跨行或跨表相对引用，直接排序会破坏公式；请先锁定 $ 行号或缩小范围", row+1, column.Key, formula)
				}
			}
		}
		order = append(order, row)
	}

	sort.SliceStable(order, func(i, j int) bool {
		comparison := compareSheetValues(visibleByRow[order[i]].Data[key], visibleByRow[order[j]].Data[key])
		if descending {
			return comparison > 0
		}
		return comparison < 0
	})

	updates := make([]model.CellUpdate, 0)
	movedFormulas := 0
	for index, sourceRow := range order {
		targetRow := start + index
		if sourceRow == targetRow {
			continue
		}
		source, target := visibleByRow[sourceRow].Data, visibleByRow[targetRow].Data
		rawSource, rawTarget := rawByRow[sourceRow].Data, rawByRow[targetRow].Data
		for _, column := range columns {
			formula, hasFormula := resolveCellFormula(sourceRow, column.Key, rawSource[column.Key])
			targetFormula, targetHasFormula := resolveCellFormula(targetRow, column.Key, rawTarget[column.Key])

			var nextValue any
			var hasNextValue bool
			if hasFormula {
				nextValue = moveFormulaRelativeRefs(formula, 0, targetRow-sourceRow)
				hasNextValue = true
				movedFormulas++
			} else {
				nextValue, hasNextValue = source[column.Key]
			}

			prior, hasPrior := target[column.Key]
			if hasFormula == targetHasFormula {
				if hasFormula && nextValue == targetFormula {
					continue
				}
				if !hasFormula && hasNextValue == hasPrior && reflect.DeepEqual(nextValue, prior) {
					continue
				}
			}

			raw, err := json.Marshal(nextValue)
			if err != nil {
				return nil, 0, fmt.Errorf("第 %d 行 %s 列无法编码: %w", sourceRow+1, column.Key, err)
			}
			updates = append(updates, model.CellUpdate{SheetID: sheet.ID, Row: targetRow, Col: column.Key, Value: raw})
		}
	}
	return updates, movedFormulas, nil
}
