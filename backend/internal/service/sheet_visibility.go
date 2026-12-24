package service

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	"yaerp/internal/model"
)

const hiddenCellPlaceholder = "••••"

var (
	maskedCellNoStyleJSON     = json.RawMessage(`{"t":1,"v":"` + hiddenCellPlaceholder + `"}`)
	hiddenPlaceholderQuotedJS = json.RawMessage(`"` + hiddenCellPlaceholder + `"`)
	styleKeyProbeBytes        = []byte(`"s"`)
	formulaKeyProbeBytes      = []byte(`"f"`)
	sharedKeyProbeBytes       = []byte(`"si"`)
	hiddenPlaceholderBytes    = []byte(hiddenCellPlaceholder)
)

func protectionHidesCell(protections protectionMaps, rowIndex int, columnKey string, userID int64, isAdmin bool, departmentIDs map[int64]struct{}) bool {
	if isAdmin {
		return false
	}
	if len(protections.Cells) > 0 {
		if info, ok := protections.Cells[strconv.Itoa(rowIndex)+":"+columnKey]; ok &&
			info.Hidden && info.OwnerID != 0 && info.OwnerID != userID && !protectionAllowsViewHidden(info, userID, departmentIDs) {
			return true
		}
	}
	if len(protections.Rows) > 0 {
		if info, ok := protections.Rows[strconv.Itoa(rowIndex)]; ok &&
			info.Hidden && info.OwnerID != 0 && info.OwnerID != userID && !protectionAllowsViewHidden(info, userID, departmentIDs) {
			return true
		}
	}
	if len(protections.Columns) > 0 {
		if info, ok := protections.Columns[columnKey]; ok &&
			info.Hidden && info.OwnerID != 0 && info.OwnerID != userID && !protectionAllowsViewHidden(info, userID, departmentIDs) {
			return true
		}
	}
	return false
}

func protectionPreventsCellEdit(protections protectionMaps, rowIndex int, columnKey string, userID int64, departmentIDs map[int64]struct{}) bool {
	if len(protections.Cells) > 0 {
		if info, ok := protections.Cells[strconv.Itoa(rowIndex)+":"+columnKey]; ok {
			if protectionInfoHidesFormula(info, userID, departmentIDs) ||
				(protectionLocksEditing(info) && info.OwnerID != userID && !protectionAllowsUser(info, userID, departmentIDs)) {
				return true
			}
		}
	}
	if len(protections.Rows) > 0 {
		if info, ok := protections.Rows[strconv.Itoa(rowIndex)]; ok {
			if protectionInfoHidesFormula(info, userID, departmentIDs) ||
				(protectionLocksEditing(info) && info.OwnerID != userID && !protectionAllowsUser(info, userID, departmentIDs)) {
				return true
			}
		}
	}
	if len(protections.Columns) > 0 {
		if info, ok := protections.Columns[columnKey]; ok {
			if protectionInfoHidesFormula(info, userID, departmentIDs) ||
				(protectionLocksEditing(info) && info.OwnerID != userID && !protectionAllowsUser(info, userID, departmentIDs)) {
				return true
			}
		}
	}
	return false
}

func hidesAnyCellFromUser(protections protectionMaps, userID int64, departmentIDs map[int64]struct{}) bool {
	for _, items := range []map[string]protectionOwner{protections.Rows, protections.Columns, protections.Cells} {
		for _, info := range items {
			if info.Hidden && info.OwnerID != 0 && info.OwnerID != userID && !protectionAllowsViewHidden(info, userID, departmentIDs) {
				return true
			}
		}
	}
	return false
}

func needsVisibilityMaskForUser(protections protectionMaps, matrix *model.PermissionMatrix, userID int64, departmentIDs map[int64]struct{}) bool {
	return hasRestrictedPermission(matrix) ||
		hidesAnyCellFromUser(protections, userID, departmentIDs) ||
		hidesFormulaFromUser(protections, userID, departmentIDs)
}

func isMaskedPlaceholderRawCell(raw json.RawMessage) bool {
	if !bytes.Contains(raw, hiddenPlaceholderBytes) {
		return false
	}
	var cell struct {
		V any              `json:"v"`
		F *json.RawMessage `json:"f"`
	}
	if err := json.Unmarshal(raw, &cell); err != nil {
		return false
	}
	return cell.V == hiddenCellPlaceholder && cell.F == nil
}

func isMaskedPlaceholderCell(value interface{}) bool {
	cell, ok := value.(map[string]interface{})
	if !ok || cell["v"] != hiddenCellPlaceholder {
		return false
	}
	_, hasFormula := cell["f"]
	return !hasFormula
}

func (s *SheetService) GetSheetForUser(sheetID, userID int64) (*model.Sheet, error) {
	sheet, err := s.getSheetCoalesced(sheetID)
	if err != nil {
		return nil, err
	}
	return s.maskSheetForUser(sheet, userID)
}

func (s *SheetService) GetSheetDataForUser(sheetID, userID int64) ([]model.Row, error) {
	sheet, err := s.sheetRepo.GetSheet(sheetID)
	if err != nil {
		return nil, err
	}
	rows, err := s.sheetRepo.GetRows(sheetID)
	if err != nil {
		return nil, err
	}
	return s.maskRowsForUser(sheet, rows, userID)
}

func (s *SheetService) maskSheetForUser(sheet *model.Sheet, userID int64) (*model.Sheet, error) {
	isAdmin, err := s.permService.IsAdmin(userID)
	if err != nil {
		return nil, err
	}
	if isAdmin {
		return sheet, nil
	}
	matrix, err := s.permService.GetPermissionMatrix(sheet.ID, userID)
	if err != nil {
		return nil, err
	}
	departmentIDs, err := s.permService.GetUserDepartmentIDs(userID)
	if err != nil {
		return nil, err
	}
	return applySheetVisibilityMask(sheet, userID, matrix, departmentIDs)
}

// maskSheetForUserScoped behaves like maskSheetForUser, but reuses the
// permission matrix and the department list the caller already resolved through
// the scope, so opening a workbook does not resolve them a second time for
// every sheet it contains.
func (s *SheetService) maskSheetForUserScoped(sheet *model.Sheet, userID int64, matrix *model.PermissionMatrix, scope *AccessScope) (*model.Sheet, error) {
	isAdmin, err := scope.IsAdmin(userID)
	if err != nil {
		return nil, err
	}
	if isAdmin {
		return sheet, nil
	}
	departmentIDs, err := scope.DepartmentIDs(userID)
	if err != nil {
		return nil, err
	}
	return applySheetVisibilityMask(sheet, userID, matrix, departmentIDs)
}

func applySheetVisibilityMask(sheet *model.Sheet, userID int64, matrix *model.PermissionMatrix, departmentIDs []int64) (*model.Sheet, error) {
	protections, _, err := readSheetProtections(sheet.Config)
	if err != nil {
		return nil, err
	}
	if !needsVisibilityMask(protections, matrix) {
		return sheet, nil
	}
	columnKeys, err := parseColumnKeys(sheet.Columns)
	if err != nil {
		return nil, err
	}
	maskedConfig, err := maskUniverSheetConfig(sheet.Config, columnKeys, protections, matrix, userID, false, int64Set(departmentIDs))
	if err != nil {
		return nil, err
	}
	copySheet := *sheet
	copySheet.Config = maskedConfig
	return &copySheet, nil
}

func (s *SheetService) maskRowsForUser(sheet *model.Sheet, rows []model.Row, userID int64) ([]model.Row, error) {
	isAdmin, err := s.permService.IsAdmin(userID)
	if err != nil {
		return nil, err
	}
	if isAdmin {
		return rows, nil
	}
	matrix, err := s.permService.GetPermissionMatrix(sheet.ID, userID)
	if err != nil {
		return nil, err
	}
	departmentIDs, err := s.permService.GetUserDepartmentIDs(userID)
	if err != nil {
		return nil, err
	}
	departmentSet := int64Set(departmentIDs)
	protections, _, err := readSheetProtections(sheet.Config)
	if err != nil {
		return nil, err
	}
	if !needsVisibilityMask(protections, matrix) {
		return rows, nil
	}
	formulaResults := hiddenFormulaRowValues(sheet, protections, userID, departmentSet)
	masked := make([]model.Row, len(rows))
	copy(masked, rows)
	for index := range masked {
		data := map[string]json.RawMessage{}
		if len(masked[index].Data) > 0 {
			if err := json.Unmarshal(masked[index].Data, &data); err != nil {
				return nil, fmt.Errorf("parse sheet row %d: %w", masked[index].RowIndex, err)
			}
		}
		changed := false
		for columnKey := range data {
			if protectionHidesCell(protections, masked[index].RowIndex, columnKey, userID, false, departmentSet) ||
				!permissionMatrixAllowsCell(matrix, columnKey, masked[index].RowIndex, "read") {
				data[columnKey] = json.RawMessage(strconv.Quote(hiddenCellPlaceholder))
				changed = true
				continue
			}
			if formulaResults != nil && protectionHidesFormula(protections, masked[index].RowIndex, columnKey, userID, false, departmentSet) {
				data[columnKey] = formulaResults(masked[index].RowIndex, columnKey)
				changed = true
			}
		}
		if changed {
			encoded, err := json.Marshal(data)
			if err != nil {
				return nil, err
			}
			masked[index].Data = encoded
		}
	}
	return masked, nil
}

func maskUniverSheetConfig(config json.RawMessage, columnKeys []string, protections protectionMaps, matrix *model.PermissionMatrix, userID int64, isAdmin bool, departmentIDs map[int64]struct{}) (json.RawMessage, error) {
	if isAdmin || len(config) == 0 || !needsVisibilityMaskForUser(protections, matrix, userID, departmentIDs) {
		return config, nil
	}
	payload, ok := splitJSONObjectRaw(config)
	if !ok {
		return maskUniverSheetConfigFallback(config, columnKeys, protections, matrix, userID, departmentIDs)
	}
	sheetRaw, ok := payload["univerSheetData"]
	if !ok || len(bytes.TrimSpace(sheetRaw)) == 0 || bytes.Equal(bytes.TrimSpace(sheetRaw), []byte("null")) {
		return config, nil
	}
	sheetData, ok := splitJSONObjectRaw(sheetRaw)
	if !ok {
		return maskUniverSheetConfigFallback(config, columnKeys, protections, matrix, userID, departmentIDs)
	}
	cellRaw, ok := sheetData["cellData"]
	if !ok || len(bytes.TrimSpace(cellRaw)) == 0 || bytes.Equal(bytes.TrimSpace(cellRaw), []byte("null")) {
		return config, nil
	}
	rawRows, ok := splitJSONObjectRaw(cellRaw)
	if !ok {
		return maskUniverSheetConfigFallback(config, columnKeys, protections, matrix, userID, departmentIDs)
	}
	if len(rawRows) == 0 {
		return config, nil
	}

	cellData := make(map[string]map[string]json.RawMessage, len(rawRows))
	for rowKey, rowVal := range rawRows {
		rowCells, rowOK := splitJSONObjectRaw(rowVal)
		if !rowOK {
			return maskUniverSheetConfigFallback(config, columnKeys, protections, matrix, userID, departmentIDs)
		}
		cellData[rowKey] = rowCells
	}

	hidesFormulas := hidesFormulaFromUser(protections, userID, departmentIDs)
	mutated := false
	mutatedRows := make(map[string]bool)
	if hidesFormulas {
		if expandedRows := expandSharedFormulaMembersRaw(cellData); len(expandedRows) > 0 {
			mutated = true
			for rk := range expandedRows {
				mutatedRows[rk] = true
			}
		}
	}

	for worksheetRowKey, rowCells := range cellData {
		worksheetRow, err := strconv.Atoi(worksheetRowKey)
		if err != nil || worksheetRow < 0 || len(rowCells) == 0 {
			continue
		}
		dataRowIndex := worksheetRow - 1
		rowChanged := false
		for columnIndexKey, rawCell := range rowCells {
			columnIndex, err := strconv.Atoi(columnIndexKey)
			if err != nil || columnIndex < 0 {
				continue
			}
			var columnKey string
			if columnIndex < len(columnKeys) {
				columnKey = columnKeys[columnIndex]
			} else {
				columnKey = columnIndexToLetters(columnIndex)
			}
			if !protectionHidesCell(protections, dataRowIndex, columnKey, userID, false, departmentIDs) &&
				permissionMatrixAllowsCell(matrix, columnKey, dataRowIndex, "read") {
				if hidesFormulas && protectionHidesFormula(protections, dataRowIndex, columnKey, userID, false, departmentIDs) {
					if bytes.Contains(rawCell, formulaKeyProbeBytes) || bytes.Contains(rawCell, sharedKeyProbeBytes) {
						cellMap, cellOK := splitJSONObjectRaw(rawCell)
						if cellOK && cellMap != nil {
							delete(cellMap, "f")
							delete(cellMap, "si")
							if _, hasV := cellMap["v"]; !hasV {
								cellMap["v"] = json.RawMessage(`""`)
							}
							if encoded, encErr := marshalRawObjectMap(cellMap); encErr == nil {
								rowCells[columnIndexKey] = encoded
								rowChanged = true
							}
						}
					}
				}
				continue
			}
			rowCells[columnIndexKey] = buildMaskedRawCell(rawCell)
			rowChanged = true
		}
		if rowChanged {
			mutated = true
			mutatedRows[worksheetRowKey] = true
		}
	}

	if !mutated {
		return config, nil
	}
	for rk := range mutatedRows {
		encodedRow, err := marshalRawObjectMap(cellData[rk])
		if err != nil {
			return nil, err
		}
		rawRows[rk] = encodedRow
	}
	encodedCells, err := marshalRawObjectMap(rawRows)
	if err != nil {
		return nil, err
	}
	sheetData["cellData"] = encodedCells
	encodedSheet, err := marshalRawObjectMap(sheetData)
	if err != nil {
		return nil, err
	}
	payload["univerSheetData"] = encodedSheet
	return marshalRawObjectMap(payload)
}

func buildMaskedRawCell(rawCell json.RawMessage) json.RawMessage {
	if bytes.Contains(rawCell, styleKeyProbeBytes) {
		var styleOnly struct {
			S json.RawMessage `json:"s"`
		}
		if json.Unmarshal(rawCell, &styleOnly) == nil && len(bytes.TrimSpace(styleOnly.S)) > 0 {
			var buf bytes.Buffer
			buf.Grow(len(styleOnly.S) + 28)
			buf.WriteString(`{"s":`)
			buf.Write(bytes.TrimSpace(styleOnly.S))
			buf.WriteString(`,"t":1,"v":"`)
			buf.WriteString(hiddenCellPlaceholder)
			buf.WriteString(`"}`)
			return buf.Bytes()
		}
	}
	return maskedCellNoStyleJSON
}

// expandSharedFormulaMembersRaw expands `si`-only shared formula members inside
// a raw cellData map without decoding non-formula cells, returning the set of
// modified row keys.
func expandSharedFormulaMembersRaw(cellData map[string]map[string]json.RawMessage) map[string]bool {
	type owner struct {
		row, column int
		formula     string
	}
	owners := map[string]owner{}
	type memberPos struct {
		rowKey, colKey string
		row, col       int
		si             string
	}
	var members []memberPos
	for rowKey, rowCells := range cellData {
		row, err := strconv.Atoi(rowKey)
		if err != nil || len(rowCells) == 0 {
			continue
		}
		for colKey, rawCell := range rowCells {
			if !bytes.Contains(rawCell, sharedKeyProbeBytes) {
				continue
			}
			col, err := strconv.Atoi(colKey)
			if err != nil {
				continue
			}
			var fields struct {
				F  string `json:"f"`
				SI string `json:"si"`
			}
			if json.Unmarshal(rawCell, &fields) != nil || fields.SI == "" {
				continue
			}
			if strings.HasPrefix(fields.F, "=") {
				current, exists := owners[fields.SI]
				if !exists || row < current.row || (row == current.row && col < current.column) {
					owners[fields.SI] = owner{row: row, column: col, formula: fields.F}
				}
			} else {
				members = append(members, memberPos{rowKey: rowKey, colKey: colKey, row: row, col: col, si: fields.SI})
			}
		}
	}
	if len(members) == 0 {
		return nil
	}
	changedRows := make(map[string]bool)
	for _, m := range members {
		source, exists := owners[m.si]
		if !exists {
			continue
		}
		cellMap, ok := splitJSONObjectRaw(cellData[m.rowKey][m.colKey])
		if !ok || cellMap == nil {
			continue
		}
		moved := moveFormulaRelativeRefs(source.formula, m.col-source.column, m.row-source.row)
		encodedFormula, err := json.Marshal(moved)
		if err != nil {
			continue
		}
		cellMap["f"] = encodedFormula
		delete(cellMap, "si")
		if encodedCell, err := marshalRawObjectMap(cellMap); err == nil {
			cellData[m.rowKey][m.colKey] = encodedCell
			changedRows[m.rowKey] = true
		}
	}
	return changedRows
}

// maskUniverSheetConfigFallback handles legacy snapshots whose cellData rows
// contain non-object entries rejected by the typed raw decode above.
func maskUniverSheetConfigFallback(config json.RawMessage, columnKeys []string, protections protectionMaps, matrix *model.PermissionMatrix, userID int64, departmentIDs map[int64]struct{}) (json.RawMessage, error) {
	var payload map[string]interface{}
	if err := json.Unmarshal(config, &payload); err != nil {
		return nil, err
	}
	sheetData, ok := payload["univerSheetData"].(map[string]interface{})
	if !ok {
		return config, nil
	}
	cellData, ok := sheetData["cellData"].(map[string]interface{})
	if !ok {
		return config, nil
	}
	hidesFormulas := hidesFormulaFromUser(protections, userID, departmentIDs)
	if hidesFormulas {
		expandSharedFormulaMembers(cellData)
	}
	for worksheetRowKey, rowValue := range cellData {
		worksheetRow, err := strconv.Atoi(worksheetRowKey)
		if err != nil || worksheetRow < 0 {
			continue
		}
		rowCells, ok := rowValue.(map[string]interface{})
		if !ok {
			continue
		}
		dataRowIndex := worksheetRow - 1
		for columnIndexKey, cellValue := range rowCells {
			columnIndex, err := strconv.Atoi(columnIndexKey)
			if err != nil || columnIndex < 0 {
				continue
			}
			var columnKey string
			if columnIndex < len(columnKeys) {
				columnKey = columnKeys[columnIndex]
			} else {
				columnKey = columnIndexToLetters(columnIndex)
			}
			if !protectionHidesCell(protections, dataRowIndex, columnKey, userID, false, departmentIDs) &&
				permissionMatrixAllowsCell(matrix, columnKey, dataRowIndex, "read") {
				if hidesFormulas && protectionHidesFormula(protections, dataRowIndex, columnKey, userID, false, departmentIDs) {
					if original, ok := cellValue.(map[string]interface{}); ok {
						stripCellFormula(original)
					}
				}
				continue
			}
			maskedCell := map[string]interface{}{"v": hiddenCellPlaceholder, "t": 1}
			if original, ok := cellValue.(map[string]interface{}); ok {
				if style, exists := original["s"]; exists {
					maskedCell["s"] = style
				}
			}
			rowCells[columnIndexKey] = maskedCell
		}
	}
	return json.Marshal(payload)
}

func (s *SheetService) restoreHiddenCellsForUser(sheetID, userID int64, existingConfig, nextConfig, columns json.RawMessage) (json.RawMessage, error) {
	isAdmin, err := s.permService.IsAdmin(userID)
	if err != nil {
		return nil, err
	}
	if isAdmin || len(nextConfig) == 0 {
		return nextConfig, nil
	}
	matrix, err := s.permService.GetPermissionMatrix(sheetID, userID)
	if err != nil {
		return nil, err
	}
	// Only decode protection state when the config actually carries any, which
	// lets the common unprotected sheet skip a full snapshot decode.
	protections, _, err := readSheetProtections(existingConfig)
	if err != nil {
		return nil, err
	}
	if !needsVisibilityMask(protections, matrix) {
		return nextConfig, nil
	}
	departmentIDs, err := s.permService.GetUserDepartmentIDs(userID)
	if err != nil {
		return nil, err
	}
	departmentSet := int64Set(departmentIDs)
	if !needsVisibilityMaskForUser(protections, matrix, userID, departmentSet) {
		return nextConfig, nil
	}
	columnKeys, err := parseColumnKeys(columns)
	if err != nil {
		return nil, err
	}

	// Fast raw-JSON path: untouched visible cells are never decoded or
	// re-marshaled; only cells subject to restoration are inspected.
	existingCells, existingOK := decodeRawCellDataFast(existingConfig)
	if existingOK {
		if nextPayload, pOK := splitJSONObjectRaw(nextConfig); pOK {
			if nextSheet, sOK := splitJSONObjectRaw(nextPayload["univerSheetData"]); sOK {
				if nextRawRows, rOK := splitJSONObjectRaw(nextSheet["cellData"]); rOK {
					nextCells := make(map[string]map[string]json.RawMessage, len(nextRawRows))
					allRowsOK := true
					for rk, rv := range nextRawRows {
						rm, ok := splitJSONObjectRaw(rv)
						if !ok {
							allRowsOK = false
							break
						}
						nextCells[rk] = rm
					}
					if allRowsOK {
						resolveColKey := func(columnIndex int) string {
							if columnIndex >= 0 && columnIndex < len(columnKeys) {
								return columnKeys[columnIndex]
							}
							return columnIndexToLetters(columnIndex)
						}
						mutatedRows := make(map[string]bool)
						for worksheetRowKey, existingRow := range existingCells {
							worksheetRow, err := strconv.Atoi(worksheetRowKey)
							if err != nil || worksheetRow < 0 {
								continue
							}
							dataRowIndex := worksheetRow - 1
							nextRow := nextCells[worksheetRowKey]
							for columnIndexKey, original := range existingRow {
								columnIndex, err := strconv.Atoi(columnIndexKey)
								if err != nil || columnIndex < 0 {
									continue
								}
								colKey := resolveColKey(columnIndex)
								if !cellIsRestored(protections, matrix, dataRowIndex, colKey, userID, departmentSet) {
									continue
								}
								nextValue, nextExists := nextRow[columnIndexKey]
								if nextExists && sameJSONText(original, nextValue) {
									continue
								}
								if !protectionPreventsCellEdit(protections, dataRowIndex, colKey, userID, departmentSet) &&
									nextExists && !isMaskedPlaceholderRawCell(nextValue) {
									continue
								}
								if nextRow == nil {
									nextRow = map[string]json.RawMessage{}
									nextCells[worksheetRowKey] = nextRow
								}
								nextRow[columnIndexKey] = original
								mutatedRows[worksheetRowKey] = true
							}
						}
						for worksheetRowKey, nextRow := range nextCells {
							worksheetRow, err := strconv.Atoi(worksheetRowKey)
							if err != nil || worksheetRow < 0 {
								continue
							}
							dataRowIndex := worksheetRow - 1
							existingRow := existingCells[worksheetRowKey]
							for columnIndexKey, nextValue := range nextRow {
								columnIndex, err := strconv.Atoi(columnIndexKey)
								if err != nil || columnIndex < 0 {
									continue
								}
								colKey := resolveColKey(columnIndex)
								if !cellIsRestored(protections, matrix, dataRowIndex, colKey, userID, departmentSet) {
									continue
								}
								if !protectionPreventsCellEdit(protections, dataRowIndex, colKey, userID, departmentSet) &&
									!isMaskedPlaceholderRawCell(nextValue) {
									continue
								}
								if original, exists := existingRow[columnIndexKey]; exists {
									if !sameJSONText(original, nextValue) {
										nextRow[columnIndexKey] = original
										mutatedRows[worksheetRowKey] = true
									}
									continue
								}
								delete(nextRow, columnIndexKey)
								mutatedRows[worksheetRowKey] = true
							}
						}
						if len(mutatedRows) == 0 {
							return nextConfig, nil
						}
						for rk := range mutatedRows {
							encodedRow, err := marshalRawObjectMap(nextCells[rk])
							if err != nil {
								return nil, err
							}
							nextRawRows[rk] = encodedRow
						}
						encodedCells, err := marshalRawObjectMap(nextRawRows)
						if err != nil {
							return nil, err
						}
						nextSheet["cellData"] = encodedCells
						encodedSheet, err := marshalRawObjectMap(nextSheet)
						if err != nil {
							return nil, err
						}
						nextPayload["univerSheetData"] = encodedSheet
						return marshalRawObjectMap(nextPayload)
					}
				}
			}
		}
	}

	var existingPayload map[string]interface{}
	var fallbackNextPayload map[string]interface{}
	if err := json.Unmarshal(existingConfig, &existingPayload); err != nil {
		return nil, err
	}
	if err := json.Unmarshal(nextConfig, &fallbackNextPayload); err != nil {
		return nil, err
	}
	existingFallbackCells := nestedCellData(existingPayload)
	nextFallbackCells := nestedCellData(fallbackNextPayload)
	if nextFallbackCells == nil {
		return nextConfig, nil
	}
	resolveColKey := func(columnIndex int) string {
		if columnIndex >= 0 && columnIndex < len(columnKeys) {
			return columnKeys[columnIndex]
		}
		return columnIndexToLetters(columnIndex)
	}
	for worksheetRowKey, existingRowValue := range existingFallbackCells {
		worksheetRow, err := strconv.Atoi(worksheetRowKey)
		if err != nil || worksheetRow < 0 {
			continue
		}
		existingRow, ok := existingRowValue.(map[string]interface{})
		if !ok {
			continue
		}
		nextRow, _ := nextFallbackCells[worksheetRowKey].(map[string]interface{})
		if nextRow == nil {
			nextRow = map[string]interface{}{}
			nextFallbackCells[worksheetRowKey] = nextRow
		}
		dataRowIndex := worksheetRow - 1
		for columnIndexKey, original := range existingRow {
			columnIndex, err := strconv.Atoi(columnIndexKey)
			if err != nil || columnIndex < 0 {
				continue
			}
			colKey := resolveColKey(columnIndex)
			if !cellIsRestored(protections, matrix, dataRowIndex, colKey, userID, departmentSet) {
				continue
			}
			nextValue, nextExists := nextRow[columnIndexKey]
			if !protectionPreventsCellEdit(protections, dataRowIndex, colKey, userID, departmentSet) &&
				nextExists && !isMaskedPlaceholderCell(nextValue) {
				continue
			}
			nextRow[columnIndexKey] = original
		}
	}
	for worksheetRowKey, nextRowValue := range nextFallbackCells {
		worksheetRow, err := strconv.Atoi(worksheetRowKey)
		if err != nil || worksheetRow < 0 {
			continue
		}
		nextRow, ok := nextRowValue.(map[string]interface{})
		if !ok {
			continue
		}
		dataRowIndex := worksheetRow - 1
		for columnIndexKey := range nextRow {
			columnIndex, err := strconv.Atoi(columnIndexKey)
			if err != nil || columnIndex < 0 {
				continue
			}
			colKey := resolveColKey(columnIndex)
			if !cellIsRestored(protections, matrix, dataRowIndex, colKey, userID, departmentSet) {
				continue
			}
			if !protectionPreventsCellEdit(protections, dataRowIndex, colKey, userID, departmentSet) &&
				!isMaskedPlaceholderCell(nextRow[columnIndexKey]) {
				continue
			}
			if existingRow, ok := existingFallbackCells[worksheetRowKey].(map[string]interface{}); ok {
				if original, exists := existingRow[columnIndexKey]; exists {
					nextRow[columnIndexKey] = original
					continue
				}
			}
			delete(nextRow, columnIndexKey)
		}
	}
	return json.Marshal(fallbackNextPayload)
}

func nestedCellData(payload map[string]interface{}) map[string]interface{} {
	sheetData, _ := payload["univerSheetData"].(map[string]interface{})
	cellData, _ := sheetData["cellData"].(map[string]interface{})
	return cellData
}

func hasHiddenProtection(protections protectionMaps) bool {
	for _, items := range []map[string]protectionOwner{protections.Rows, protections.Columns, protections.Cells} {
		for _, info := range items {
			if info.Hidden {
				return true
			}
		}
	}
	return false
}

func hasRestrictedPermission(matrix *model.PermissionMatrix) bool {
	if matrix == nil {
		return true
	}
	if matrix.DefaultPermission == "none" {
		return true
	}
	for _, permissions := range permissionMatrixMaps(matrix) {
		for _, permission := range permissions {
			if permission == "none" {
				return true
			}
		}
	}
	return false
}

// needsVisibilityMask reports whether a user without admin rights may receive
// a different view of the sheet than what is stored.
func needsVisibilityMask(protections protectionMaps, matrix *model.PermissionMatrix) bool {
	return hasHiddenProtection(protections) || hasHiddenFormulaProtection(protections) || hasRestrictedPermission(matrix)
}

// cellIsRestored reports whether the server, not the user's snapshot, owns the
// content of a cell: masked cells and cells whose formula is hidden.
func cellIsRestored(protections protectionMaps, matrix *model.PermissionMatrix, rowIndex int, columnKey string, userID int64, departmentIDs map[int64]struct{}) bool {
	return cellIsMasked(protections, matrix, rowIndex, columnKey, userID, departmentIDs) ||
		protectionHidesFormula(protections, rowIndex, columnKey, userID, false, departmentIDs)
}

// hiddenFormulaRowValues returns a lookup of the cached results of formulas
// hidden from the user, for the legacy row payload. Nil when there are none.
func hiddenFormulaRowValues(sheet *model.Sheet, protections protectionMaps, userID int64, departmentIDs map[int64]struct{}) func(rowIndex int, columnKey string) json.RawMessage {
	if !hidesFormulaFromUser(protections, userID, departmentIDs) {
		return nil
	}
	columnKeys, _ := parseColumnKeys(sheet.Columns)
	columnIndexes := make(map[string]int, len(columnKeys))
	for index, key := range columnKeys {
		columnIndexes[key] = index
	}
	cells, _ := decodeRawCellData(sheet.Config)
	empty := json.RawMessage(strconv.Quote(""))
	return func(rowIndex int, columnKey string) json.RawMessage {
		column, ok := columnIndexes[columnKey]
		if !ok {
			return empty
		}
		fields, ok := decodeCellValueFields(cells[strconv.Itoa(rowIndex+1)][strconv.Itoa(column)])
		if !ok || len(fields.V) == 0 || string(fields.V) == "null" {
			return empty
		}
		return fields.V
	}
}

func cellIsMasked(protections protectionMaps, matrix *model.PermissionMatrix, rowIndex int, columnKey string, userID int64, departmentIDs map[int64]struct{}) bool {
	return protectionHidesCell(protections, rowIndex, columnKey, userID, false, departmentIDs) ||
		!permissionMatrixAllowsCell(matrix, columnKey, rowIndex, "read")
}

func (s *SheetService) RealtimeCellChangesForUser(sheetID, userID int64, changes []model.CellUpdate) ([]model.CellUpdate, error) {
	return s.RealtimeCellFilter(sheetID, changes)(userID)
}

func filterRealtimeCellChanges(
	sheetID int64,
	userID int64,
	changes []model.CellUpdate,
	isAdmin bool,
	protections protectionMaps,
	matrix *model.PermissionMatrix,
	departmentIDs map[int64]struct{},
) []model.CellUpdate {
	filtered, _ := filterRealtimeCellChangesFlagged(sheetID, userID, changes, isAdmin, protections, matrix, departmentIDs)
	return filtered
}

func filterRealtimeCellChangesFlagged(
	sheetID int64,
	userID int64,
	changes []model.CellUpdate,
	isAdmin bool,
	protections protectionMaps,
	matrix *model.PermissionMatrix,
	departmentIDs map[int64]struct{},
) ([]model.CellUpdate, bool) {
	filtered := make([]model.CellUpdate, 0, len(changes))
	maskedAny := false
	for _, change := range changes {
		if change.Row < 0 || change.Col == "" {
			continue
		}
		next := change
		next.SheetID = sheetID
		if !isAdmin && cellIsMasked(protections, matrix, change.Row, change.Col, userID, departmentIDs) {
			next.Value = hiddenPlaceholderQuotedJS
			maskedAny = true
		}
		filtered = append(filtered, next)
	}
	return filtered, maskedAny
}
