package service

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"yaerp/internal/model"
)

// ErrSheetSnapshotMissing indicates a sheet has not migrated to univerSheetData
// yet and therefore cannot accept incremental raw Univer cell patches.
var ErrSheetSnapshotMissing = errors.New("sheet snapshot is not initialized")

func isRawCellDelete(raw json.RawMessage) bool {
	trimmed := bytes.TrimSpace(raw)
	return len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) || bytes.Equal(trimmed, []byte("{}"))
}

// ApplyRawCellPatchesToConfig patches only the touched worksheet rows and
// styles into existingConfig. Untouched rows remain raw json.RawMessage slices
// and are never decoded or re-marshaled, turning single-cell edits on 3,000+
// row sheets into O(touched_rows) work.
func ApplyRawCellPatchesToConfig(
	existingConfig json.RawMessage,
	cellPatches map[string]map[string]json.RawMessage,
	stylesPatch map[string]json.RawMessage,
) (json.RawMessage, bool, error) {
	if len(cellPatches) == 0 && len(stylesPatch) == 0 {
		return existingConfig, false, nil
	}
	if len(existingConfig) == 0 {
		return nil, false, ErrSheetSnapshotMissing
	}

	configMap, ok := splitJSONObjectRaw(existingConfig)
	if !ok {
		if err := json.Unmarshal(existingConfig, &configMap); err != nil {
			return nil, false, fmt.Errorf("parse sheet config: %w", err)
		}
	}
	sheetRaw, ok := configMap["univerSheetData"]
	if !ok || len(bytes.TrimSpace(sheetRaw)) == 0 || bytes.Equal(bytes.TrimSpace(sheetRaw), []byte("null")) {
		return nil, false, ErrSheetSnapshotMissing
	}

	sheetMap, ok := splitJSONObjectRaw(sheetRaw)
	if !ok {
		if err := json.Unmarshal(sheetRaw, &sheetMap); err != nil {
			return nil, false, fmt.Errorf("parse univerSheetData: %w", err)
		}
	}

	mutated := false
	if len(cellPatches) > 0 {
		rowMap := map[string]json.RawMessage{}
		if rawCellData, exists := sheetMap["cellData"]; exists && len(bytes.TrimSpace(rawCellData)) > 0 && !bytes.Equal(bytes.TrimSpace(rawCellData), []byte("null")) {
			if parsedRows, fastOK := splitJSONObjectRaw(rawCellData); fastOK {
				rowMap = parsedRows
			} else if err := json.Unmarshal(rawCellData, &rowMap); err != nil {
				return nil, false, fmt.Errorf("parse univerSheetData.cellData: %w", err)
			}
		}

		maxRow := -1
		maxCol := -1
		for rowKey, cols := range cellPatches {
			rowIdx, err := strconv.Atoi(rowKey)
			if err != nil || rowIdx < 0 || len(cols) == 0 {
				continue
			}
			if rowIdx > maxRow {
				maxRow = rowIdx
			}

			existingRowCols := map[string]json.RawMessage{}
			if existingRowRaw, hasRow := rowMap[rowKey]; hasRow && len(bytes.TrimSpace(existingRowRaw)) > 0 && !bytes.Equal(bytes.TrimSpace(existingRowRaw), []byte("null")) {
				if parsedCols, fastOK := splitJSONObjectRaw(existingRowRaw); fastOK {
					existingRowCols = parsedCols
				} else if err := json.Unmarshal(existingRowRaw, &existingRowCols); err != nil {
					existingRowCols = map[string]json.RawMessage{}
				}
			}

			rowMutated := false
			for colKey, rawCell := range cols {
				colIdx, err := strconv.Atoi(colKey)
				if err != nil || colIdx < 0 {
					continue
				}
				if colIdx > maxCol {
					maxCol = colIdx
				}
				if isRawCellDelete(rawCell) {
					if _, existed := existingRowCols[colKey]; existed {
						delete(existingRowCols, colKey)
						rowMutated = true
					}
					continue
				}
				if prev, existed := existingRowCols[colKey]; !existed || !sameJSONText(prev, rawCell) {
					existingRowCols[colKey] = rawCell
					rowMutated = true
				}
			}
			if !rowMutated {
				continue
			}
			mutated = true
			if len(existingRowCols) == 0 {
				delete(rowMap, rowKey)
			} else {
				encodedRow, err := marshalRawObjectMap(existingRowCols)
				if err != nil {
					return nil, false, fmt.Errorf("marshal patched row %s: %w", rowKey, err)
				}
				rowMap[rowKey] = encodedRow
			}
		}

		if mutated {
			encodedCellData, err := marshalRawObjectMap(rowMap)
			if err != nil {
				return nil, false, fmt.Errorf("marshal patched cellData: %w", err)
			}
			sheetMap["cellData"] = encodedCellData

			if maxRow >= 0 {
				var curRows int
				if raw, ok := sheetMap["rowCount"]; ok {
					_ = json.Unmarshal(raw, &curRows)
				}
				if curRows <= maxRow {
					sheetMap["rowCount"] = json.RawMessage(strconv.Itoa(maxRow + 1))
				}
			}
			if maxCol >= 0 {
				var curCols int
				if raw, ok := sheetMap["columnCount"]; ok {
					_ = json.Unmarshal(raw, &curCols)
				}
				if curCols <= maxCol {
					sheetMap["columnCount"] = json.RawMessage(strconv.Itoa(maxCol + 1))
				}
			}

			encodedSheet, err := marshalRawObjectMap(sheetMap)
			if err != nil {
				return nil, false, fmt.Errorf("marshal patched univerSheetData: %w", err)
			}
			configMap["univerSheetData"] = encodedSheet
		}
	}

	if len(stylesPatch) > 0 {
		stylesMap := map[string]json.RawMessage{}
		if rawStyles, exists := configMap["univerStyles"]; exists && len(bytes.TrimSpace(rawStyles)) > 0 && !bytes.Equal(bytes.TrimSpace(rawStyles), []byte("null")) {
			if parsedStyles, fastOK := splitJSONObjectRaw(rawStyles); fastOK {
				stylesMap = parsedStyles
			} else {
				_ = json.Unmarshal(rawStyles, &stylesMap)
			}
		}
		stylesMutated := false
		for styleID, rawStyle := range stylesPatch {
			if strings.TrimSpace(styleID) == "" || isRawCellDelete(rawStyle) {
				continue
			}
			if prev, exists := stylesMap[styleID]; !exists || !sameJSONText(prev, rawStyle) {
				stylesMap[styleID] = rawStyle
				stylesMutated = true
			}
		}
		if stylesMutated {
			encodedStyles, err := marshalRawObjectMap(stylesMap)
			if err != nil {
				return nil, false, fmt.Errorf("marshal patched univerStyles: %w", err)
			}
			configMap["univerStyles"] = encodedStyles
			mutated = true
		}
	}

	if !mutated {
		return existingConfig, false, nil
	}
	encodedConfig, err := marshalRawObjectMap(configMap)
	if err != nil {
		return nil, false, fmt.Errorf("marshal patched sheet config: %w", err)
	}
	return encodedConfig, true, nil
}

// ApplySheetCellPatchesForUser applies an incremental cell-patch save with the
// exact same lifecycle, structure-revision, permission, protection, hidden-cell,
// approval, hidden-formula, and history guarantees as UpdateSheetForUserWithSource,
// without requiring the browser to upload or the server to diff the whole sheet.
func (s *SheetService) ApplySheetCellPatchesForUser(
	userID int64,
	existing *model.Sheet,
	req *model.UpdateSheetRequest,
) (*model.Sheet, *model.CellUpdateResult, *SheetSaveOutcome, error) {
	if existing == nil || req == nil {
		return nil, nil, nil, fmt.Errorf("invalid cell patch save request")
	}
	// Serialize concurrent cell-patch saves on the same sheet and re-read the
	// freshest config under lock so two employees editing simultaneously never
	// overwrite each other's cells.
	unlock := s.lockSheetWrite(existing.ID)
	defer unlock()
	fresh, err := s.sheetRepo.GetSheet(existing.ID)
	if err != nil {
		if existing.WorkbookID == 0 {
			return nil, nil, nil, err
		}
	} else if fresh != nil {
		existing = fresh
	}
	if err := applySheetLifecycleState(existing); err != nil {
		return nil, nil, nil, err
	}
	if err := s.ensureSheetModificationAllowed(existing, userID); err != nil {
		return nil, nil, nil, err
	}

	currentRevision := SheetStructureRevision(existing.Config)
	if req.BaseStructureRevision != nil && *req.BaseStructureRevision != currentRevision {
		return nil, nil, nil, ErrSheetStructureConflict
	}

	// Always trust the persisted server column schema for authorization; never
	// let a client-supplied req.Columns remap column indices past permissions.
	columnKeys, err := parseColumnKeys(existing.Columns)
	if err != nil {
		return nil, nil, nil, err
	}
	columnIndexByKey := make(map[string]int, len(columnKeys))
	for index, key := range columnKeys {
		columnIndexByKey[key] = index
	}
	resolvePatchColumnKey := func(colIdx int) string {
		if colIdx >= 0 && colIdx < len(columnKeys) {
			return columnKeys[colIdx]
		}
		return columnIndexToLetters(colIdx)
	}

	accessCache, err := newSheetCellAccessCache(s.permService, userID, existing.ID, existing.Config, true)
	if err != nil {
		return nil, nil, nil, err
	}

	// Validate cell_changes against permissions & protections in O(K).
	for _, change := range req.CellChanges {
		if change.Row < 0 || strings.TrimSpace(change.Col) == "" {
			return nil, nil, nil, fmt.Errorf("invalid cell target")
		}
		worksheetRow := change.Row + 1
		if !accessCache.allowsCell(change.Col, worksheetRow, "write") {
			return nil, nil, nil, fmt.Errorf("%w: no write permission for %s%d", ErrSheetPermissionDenied, change.Col, change.Row+2)
		}
		if protected, reason := accessCache.checkProtection(change.Col, worksheetRow, userID); protected {
			return nil, nil, nil, fmt.Errorf("%w: %s", ErrProtectionDenied, reason)
		}
	}

	// Validate and filter raw cell patches in O(K), never letting a non-admin
	// overwrite hidden/masked or protected cells (including columns beyond
	// len(columnKeys)). Also collect server-derived cell changes so the approval
	// interceptor cannot be bypassed by omitting req.CellChanges.
	type patchChangeKey struct {
		row int
		col string
	}
	workingPatches := make(map[string]map[string]json.RawMessage, len(req.CellPatches))
	derivedChanges := make([]model.CellUpdate, 0, len(req.CellChanges))
	seenChangeKey := make(map[patchChangeKey]bool, len(req.CellChanges))
	for _, change := range req.CellChanges {
		seenChangeKey[patchChangeKey{row: change.Row, col: change.Col}] = true
		derivedChanges = append(derivedChanges, change)
	}
	for rowKey, cols := range req.CellPatches {
		worksheetRow, err := strconv.Atoi(rowKey)
		if err != nil || worksheetRow < 0 || len(cols) == 0 {
			continue
		}
		dataRowIndex := worksheetRow - 1
		for colKey, rawCell := range cols {
			colIdx, err := strconv.Atoi(colKey)
			if err != nil || colIdx < 0 {
				continue
			}
			columnKey := resolvePatchColumnKey(colIdx)
			if !accessCache.isAdmin {
				// Skip masked placeholder round-trips on hidden/masked cells.
				if cellIsRestored(accessCache.protections, accessCache.matrix, dataRowIndex, columnKey, userID, accessCache.departmentIDs) {
					if protectionPreventsCellEdit(accessCache.protections, dataRowIndex, columnKey, userID, accessCache.departmentIDs) ||
						isMaskedPlaceholderRawCell(rawCell) {
						continue
					}
				}
				// Never let a non-admin overwrite a hidden formula cell.
				if protectionHidesFormula(accessCache.protections, dataRowIndex, columnKey, userID, false, accessCache.departmentIDs) {
					return nil, nil, nil, fmt.Errorf("%w: 单元格公式已隐藏保护，不能修改", ErrProtectionDenied)
				}
				if !accessCache.allowsCell(columnKey, worksheetRow, "write") {
					return nil, nil, nil, fmt.Errorf("%w: no write permission for %s%d", ErrSheetPermissionDenied, columnKey, worksheetRow+1)
				}
				if protected, reason := accessCache.checkProtection(columnKey, worksheetRow, userID); protected {
					return nil, nil, nil, fmt.Errorf("%w: %s", ErrProtectionDenied, reason)
				}
			}
			if workingPatches[rowKey] == nil {
				workingPatches[rowKey] = make(map[string]json.RawMessage, len(cols))
			}
			workingPatches[rowKey][colKey] = rawCell
			if dataRowIndex >= 0 {
				ck := patchChangeKey{row: dataRowIndex, col: columnKey}
				if !seenChangeKey[ck] {
					seenChangeKey[ck] = true
					var cellObj map[string]json.RawMessage
					valRaw := json.RawMessage("null")
					if json.Unmarshal(rawCell, &cellObj) == nil && cellObj != nil {
						if f, ok := cellObj["f"]; ok && len(bytes.TrimSpace(f)) > 0 && string(bytes.TrimSpace(f)) != "null" {
							valRaw = f
						} else if v, ok := cellObj["v"]; ok && len(bytes.TrimSpace(v)) > 0 {
							valRaw = v
						}
					}
					derivedChanges = append(derivedChanges, model.CellUpdate{
						SheetID: existing.ID,
						Row:     dataRowIndex,
						Col:     columnKey,
						Value:   valRaw,
					})
				}
			}
		}
	}

	// Run approval interception if configured across ALL effective cell edits.
	cellResult := &model.CellUpdateResult{AppliedChanges: derivedChanges}
	if len(derivedChanges) > 0 {
		collapsed, err := collapseCellChanges(derivedChanges)
		if err != nil {
			return nil, nil, nil, err
		}
		cellResult = &model.CellUpdateResult{AppliedChanges: collapsed}
		if s.cellApprovalInterceptor != nil {
			intercepted, err := s.cellApprovalInterceptor(userID, collapsed, "web")
			if err != nil {
				return nil, nil, nil, err
			}
			if intercepted != nil {
				cellResult = intercepted
			}
		}
		for _, reverted := range cellResult.RevertedChanges {
			if reverted.Row < 0 {
				continue
			}
			colIdx, exists := columnIndexByKey[reverted.Col]
			if !exists {
				colIdx = columnLettersToIndex(reverted.Col)
			}
			if colIdx < 0 {
				continue
			}
			rowKey := strconv.Itoa(reverted.Row + 1)
			colKey := strconv.Itoa(colIdx)
			if rowCols := workingPatches[rowKey]; rowCols != nil {
				delete(rowCols, colKey)
				if len(rowCols) == 0 {
					delete(workingPatches, rowKey)
				}
			}
		}
	}

	if !accessCache.isAdmin && hasHiddenFormulaProtection(accessCache.protections) && len(cellResult.AppliedChanges) > 0 {
		kept := cellResult.AppliedChanges[:0:0]
		for _, change := range cellResult.AppliedChanges {
			if protectionHidesFormula(accessCache.protections, change.Row, change.Col, userID, false, accessCache.departmentIDs) {
				continue
			}
			kept = append(kept, change)
		}
		cellResult.AppliedChanges = kept
	}

	patchedConfig, mutated, err := ApplyRawCellPatchesToConfig(existing.Config, workingPatches, req.StylesPatch)
	if err != nil {
		return nil, nil, nil, err
	}

	next := &model.Sheet{
		ID:         existing.ID,
		WorkbookID: existing.WorkbookID,
		Name:       existing.Name,
		SortOrder:  existing.SortOrder,
		Columns:    existing.Columns,
		Frozen:     existing.Frozen,
		Config:     patchedConfig,
	}
	metaChanged := false
	if req.Name != nil && *req.Name != existing.Name {
		next.Name = *req.Name
		metaChanged = true
	}
	if req.SortOrder != nil && *req.SortOrder != existing.SortOrder {
		next.SortOrder = *req.SortOrder
		metaChanged = true
	}
	if req.Columns != nil && !sameJSONText(existing.Columns, *req.Columns) {
		next.Columns = *req.Columns
		metaChanged = true
	}
	if req.Frozen != nil && !sameJSONText(existing.Frozen, *req.Frozen) {
		next.Frozen = *req.Frozen
		metaChanged = true
	}

	if !mutated && !metaChanged && len(cellResult.AppliedChanges) == 0 {
		return next, cellResult, &SheetSaveOutcome{}, nil
	}

	outcome := &SheetSaveOutcome{}
	if !accessCache.isAdmin && hasHiddenFormulaProtection(accessCache.protections) {
		recomputed, err := s.recomputeHiddenFormulasForSave(userID, existing, next)
		if err != nil {
			return nil, nil, nil, err
		}
		if recomputed != nil {
			next.Config = recomputed.config
			outcome.ComputedValues = recomputed.values
			outcome.ComputedFormulas = recomputed.formulas
		}
	}

	if err := s.sheetRepo.UpdateSheet(next); err != nil {
		return nil, nil, nil, err
	}
	if s.history != nil {
		// Record version history & audit diff off the HTTP hot path using the
		// in-memory before/after snapshots so the editor never waits for
		// multi-MB DB snapshot reloads or full JSON canonicalization.
		s.history.recordSheetTransitionAsync(userID, existing, next, "web", "sheet.update", "保存工作表快照", true)
	}
	return next, cellResult, outcome, nil
}
