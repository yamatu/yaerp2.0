package service

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"

	"yaerp/internal/model"
)

// Cell changes travel as (row index, column key, value). That addressing is
// only meaningful while every participant agrees on the row/column layout: as
// soon as rows or cells are inserted or deleted, an index based update, merge
// or revert lands one row off and a row ends up with another row's value or
// formula. Two rules keep index based collaboration safe:
//
//  1. Every structural change bumps config.structureRevision. A save that was
//     built against an older revision is rejected (the client reloads) instead
//     of being applied to rows that have moved in the meantime.
//  2. A save that itself changes the structure is taken as one consistent
//     snapshot: the per-cell "keep the server value for cells the client did
//     not list" merge is skipped, because it compares cells by position.

// ErrSheetStructureConflict reports a save based on an outdated row/column layout.
var ErrSheetStructureConflict = errors.New("sheet structure changed by another editor")

const sheetStructureRevisionKey = "structureRevision"

// SheetSaveOptions describes how a client snapshot relates to the server state.
type SheetSaveOptions struct {
	// StructureChanged is set when rows, columns or cell ranges were inserted,
	// deleted or moved since the client's last successful save.
	StructureChanged bool
	// BaseStructureRevision is the structure revision the client edited. Nil
	// for clients that do not track it (no conflict detection).
	BaseStructureRevision *int64
}

// SheetStructureRevision reads the structure revision stored in a sheet config.
// Uses a zero-allocation top-level JSON scanner so reading a single integer from
// a multi-megabyte worksheet snapshot does not decode every cell.
func SheetStructureRevision(config json.RawMessage) int64 {
	if len(config) == 0 || !bytes.Contains(config, []byte(`"`+sheetStructureRevisionKey+`"`)) {
		return 0
	}
	if rev, ok := scanTopLevelInt64Field(config, sheetStructureRevisionKey); ok {
		if rev < 0 {
			return 0
		}
		return rev
	}
	var payload struct {
		Revision json.Number `json:"structureRevision"`
	}
	decoder := json.NewDecoder(bytes.NewReader(config))
	decoder.UseNumber()
	if err := decoder.Decode(&payload); err != nil {
		return 0
	}
	revision, err := payload.Revision.Int64()
	if err != nil || revision < 0 {
		return 0
	}
	return revision
}

// scanTopLevelInt64Field finds a top-level integer field inside a JSON object
// without decoding nested objects/arrays (such as univerSheetData.cellData).
func scanTopLevelInt64Field(data []byte, targetKey string) (int64, bool) {
	n := len(data)
	skipWS := func(i int) int {
		for i < n && (data[i] == ' ' || data[i] == '\t' || data[i] == '\n' || data[i] == '\r') {
			i++
		}
		return i
	}
	skipString := func(i int) (int, bool) {
		if i >= n || data[i] != '"' {
			return i, false
		}
		i++
		for i < n {
			c := data[i]
			if c == '\\' {
				i += 2
				continue
			}
			if c == '"' {
				return i + 1, true
			}
			i++
		}
		return n, false
	}
	skipValue := func(i int) (int, bool) {
		i = skipWS(i)
		if i >= n {
			return n, false
		}
		switch data[i] {
		case '"':
			return skipString(i)
		case '{', '[':
			depth := 0
			for i < n {
				switch data[i] {
				case '"':
					var ok bool
					i, ok = skipString(i)
					if !ok {
						return n, false
					}
					continue
				case '{', '[':
					depth++
				case '}', ']':
					depth--
					if depth == 0 {
						return i + 1, true
					}
				}
				i++
			}
			return n, false
		default:
			for i < n && data[i] != ',' && data[i] != '}' && data[i] != ']' && data[i] != ' ' && data[i] != '\t' && data[i] != '\n' && data[i] != '\r' {
				i++
			}
			return i, true
		}
	}

	i := skipWS(0)
	if i >= n || data[i] != '{' {
		return 0, false
	}
	i = skipWS(i + 1)
	if i < n && data[i] == '}' {
		return 0, true
	}
	targetBytes := []byte(targetKey)
	for i < n {
		i = skipWS(i)
		if i >= n || data[i] != '"' {
			return 0, false
		}
		keyStart := i + 1
		keyEnd, ok := skipString(i)
		if !ok {
			return 0, false
		}
		keySlice := data[keyStart : keyEnd-1]
		i = skipWS(keyEnd)
		if i >= n || data[i] != ':' {
			return 0, false
		}
		valStart := skipWS(i + 1)
		if bytes.Equal(keySlice, targetBytes) {
			valEnd := valStart
			if valEnd < n && data[valEnd] == '-' {
				valEnd++
			}
			for valEnd < n && data[valEnd] >= '0' && data[valEnd] <= '9' {
				valEnd++
			}
			if valEnd > valStart {
				after := skipWS(valEnd)
				if after < n && (data[after] == ',' || data[after] == '}') {
					v, err := strconv.ParseInt(string(data[valStart:valEnd]), 10, 64)
					if err == nil {
						return v, true
					}
				}
			}
			return 0, false
		}
		i, ok = skipValue(valStart)
		if !ok {
			return 0, false
		}
		i = skipWS(i)
		if i >= n {
			return 0, false
		}
		if data[i] == ',' {
			i++
			continue
		}
		if data[i] == '}' {
			return 0, true
		}
		return 0, false
	}
	return 0, false
}

// scanTopLevelRawFields extracts the raw JSON values of the requested top-level
// object keys without decoding nested payloads such as univerSheetData or
// univerStyles. Returns ok=false if data is not a well-formed top-level JSON
// object so callers can fall back to encoding/json for strict error reporting.
func scanTopLevelRawFields(data []byte, targets ...string) (map[string]json.RawMessage, bool) {
	n := len(data)
	skipWS := func(i int) int {
		for i < n && (data[i] == ' ' || data[i] == '\t' || data[i] == '\n' || data[i] == '\r') {
			i++
		}
		return i
	}
	skipString := func(i int) (int, bool) {
		if i >= n || data[i] != '"' {
			return i, false
		}
		i++
		for i < n {
			c := data[i]
			if c == '\\' {
				i += 2
				continue
			}
			if c == '"' {
				return i + 1, true
			}
			i++
		}
		return n, false
	}
	skipValue := func(i int) (int, bool) {
		i = skipWS(i)
		if i >= n {
			return n, false
		}
		switch data[i] {
		case '"':
			return skipString(i)
		case '{', '[':
			depth := 0
			for i < n {
				switch data[i] {
				case '"':
					var ok bool
					i, ok = skipString(i)
					if !ok {
						return n, false
					}
					continue
				case '{', '[':
					depth++
				case '}', ']':
					depth--
					if depth == 0 {
						return i + 1, true
					}
				}
				i++
			}
			return n, false
		default:
			for i < n && data[i] != ',' && data[i] != '}' && data[i] != ']' && data[i] != ' ' && data[i] != '\t' && data[i] != '\n' && data[i] != '\r' {
				i++
			}
			return i, true
		}
	}

	i := skipWS(0)
	if i >= n || data[i] != '{' {
		return nil, false
	}
	result := make(map[string]json.RawMessage, len(targets))
	i = skipWS(i + 1)
	if i < n && data[i] == '}' {
		return result, true
	}

	remaining := len(targets)
	for i < n {
		i = skipWS(i)
		if i >= n || data[i] != '"' {
			return nil, false
		}
		keyStart := i + 1
		keyEnd, ok := skipString(i)
		if !ok {
			return nil, false
		}
		keySlice := data[keyStart : keyEnd-1]
		i = skipWS(keyEnd)
		if i >= n || data[i] != ':' {
			return nil, false
		}
		valStart := skipWS(i + 1)
		valEnd, ok := skipValue(valStart)
		if !ok {
			return nil, false
		}
		for _, target := range targets {
			if len(keySlice) == len(target) && string(keySlice) == target {
				if _, seen := result[target]; !seen {
					remaining--
				}
				result[target] = json.RawMessage(data[valStart:valEnd])
				break
			}
		}
		if remaining == 0 {
			return result, true
		}
		i = skipWS(valEnd)
		if i >= n {
			return nil, false
		}
		if data[i] == ',' {
			i++
			continue
		}
		if data[i] == '}' {
			return result, true
		}
		return nil, false
	}
	return nil, false
}

// WithSheetStructureRevision stores revision in config. The client echoes the
// config it loaded, so the server always overwrites the value with its own.
func WithSheetStructureRevision(config json.RawMessage, revision int64) (json.RawMessage, error) {
	if SheetStructureRevision(config) == revision && (revision != 0 || !bytes.Contains(config, []byte(sheetStructureRevisionKey))) {
		return config, nil
	}
	payload := map[string]json.RawMessage{}
	if len(config) > 0 {
		if err := json.Unmarshal(config, &payload); err != nil {
			return nil, fmt.Errorf("parse sheet config: %w", err)
		}
		if payload == nil {
			payload = map[string]json.RawMessage{}
		}
	}
	payload[sheetStructureRevisionKey] = json.RawMessage(strconv.FormatInt(revision, 10))
	encoded, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("marshal sheet config: %w", err)
	}
	return encoded, nil
}

func snapshotRowCount(config json.RawMessage) int {
	var payload struct {
		Sheet struct {
			RowCount int `json:"rowCount"`
		} `json:"univerSheetData"`
	}
	if err := json.Unmarshal(config, &payload); err != nil {
		return 0
	}
	return payload.Sheet.RowCount
}

func rawCellValue(raw json.RawMessage) []byte {
	fields, ok := decodeCellValueFields(raw)
	if !ok {
		return nil
	}
	if len(fields.F) > 0 && !bytes.Equal(fields.F, []byte("null")) && !bytes.Equal(fields.F, []byte(`""`)) {
		return fields.F
	}
	if bytes.Equal(fields.V, []byte("null")) || bytes.Equal(fields.V, []byte(`""`)) {
		return nil
	}
	return fields.V
}

func isEmptyRawValue(raw []byte) bool {
	trimmed := bytes.TrimSpace(raw)
	return len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) || bytes.Equal(trimmed, []byte(`""`))
}

// sameShiftedValue reports whether current is previous after moving delta rows:
// the same value, or the same formula with its references following the move.
func sameShiftedValue(previous, current []byte, delta int) bool {
	if bytes.Equal(previous, current) {
		return true
	}
	oldFormula, ok := rawString(previous)
	if !ok || len(oldFormula) == 0 || oldFormula[0] != '=' {
		return false
	}
	newFormula, ok := rawString(current)
	if !ok {
		return false
	}
	return moveFormulaRelativeRefs(oldFormula, 0, delta) == newFormula
}

// splitShiftedCellChanges separates the cells of a structural save that merely
// moved with an inserted/deleted row from the cells the user really edited.
// Moved cells must not be treated as edits (an approval rule would "revert"
// them to the value of the row that used to live at that index).
func splitShiftedCellChanges(existingConfig, nextConfig, columns json.RawMessage, changes []model.CellUpdate) (edits, moved []model.CellUpdate) {
	delta := snapshotRowCount(nextConfig) - snapshotRowCount(existingConfig)
	if delta == 0 || len(changes) == 0 {
		return changes, nil
	}
	existingCells, err := decodeRawCellData(existingConfig)
	if err != nil || existingCells == nil {
		return changes, nil
	}
	nextCells, err := decodeRawCellData(nextConfig)
	if err != nil || nextCells == nil {
		return changes, nil
	}
	columnKeys, err := parseColumnKeys(columns)
	if err != nil {
		return changes, nil
	}
	columnIndexes := make(map[string]int, len(columnKeys))
	for index, key := range columnKeys {
		columnIndexes[key] = index
	}
	valueAt := func(cells map[string]map[string]json.RawMessage, worksheetRow int, columnKey string) []byte {
		if worksheetRow < 0 {
			return nil
		}
		return rawCellValue(cells[strconv.Itoa(worksheetRow)][columnKey])
	}
	edits = make([]model.CellUpdate, 0, len(changes))
	for _, change := range changes {
		columnIndex, exists := columnIndexes[change.Col]
		if !exists || change.Row < 0 {
			edits = append(edits, change)
			continue
		}
		columnKey := strconv.Itoa(columnIndex)
		worksheetRow := change.Row + 1
		next := valueAt(nextCells, worksheetRow, columnKey)
		// The cell came from the row that sat `delta` rows away before the shift.
		if !isEmptyRawValue(next) && sameShiftedValue(valueAt(existingCells, worksheetRow-delta, columnKey), next, delta) {
			moved = append(moved, change)
			continue
		}
		// The cell is now empty because its old content moved on (a new blank
		// row), or because its row was deleted.
		if isEmptyRawValue(next) {
			old := valueAt(existingCells, worksheetRow, columnKey)
			if delta < 0 || isEmptyRawValue(old) || sameShiftedValue(old, valueAt(nextCells, worksheetRow+delta, columnKey), delta) {
				moved = append(moved, change)
				continue
			}
		}
		edits = append(edits, change)
	}
	return edits, moved
}

// deriveDiffCellUpdates compares raw cell values/formulas between existingConfig
// and nextConfig so full-snapshot saves cannot omit modified cells from
// cell_changes to bypass cell approval interception or change notifications.
func deriveDiffCellUpdates(sheetID int64, existingConfig, nextConfig, existingCols, nextCols json.RawMessage) []model.CellUpdate {
	if len(nextConfig) == 0 {
		return nil
	}
	existingCells, _ := decodeRawCellData(existingConfig)
	nextCells, err := decodeRawCellData(nextConfig)
	if err != nil || nextCells == nil {
		return nil
	}
	columnKeys, _ := parseColumnKeys(existingCols)
	if len(columnKeys) == 0 {
		columnKeys, _ = parseColumnKeys(nextCols)
	}
	resolveColKey := func(colIdx int) string {
		if colIdx >= 0 && colIdx < len(columnKeys) {
			return columnKeys[colIdx]
		}
		return columnIndexToLetters(colIdx)
	}
	var diffs []model.CellUpdate
	appendDiffIfChanged := func(worksheetRow, colIdx int, oldRaw, newRaw json.RawMessage) {
		// Unchanged cells (~99.9% on large snapshots) are settled by raw byte
		// comparison with zero JSON decoding or allocation.
		if sameJSONText(oldRaw, newRaw) {
			return
		}
		oldVal := rawCellValue(oldRaw)
		newVal := rawCellValue(newRaw)
		if bytes.Equal(oldVal, newVal) {
			return
		}
		val := json.RawMessage("null")
		if len(newVal) > 0 {
			val = append(json.RawMessage(nil), newVal...)
		}
		diffs = append(diffs, model.CellUpdate{
			SheetID: sheetID,
			Row:     worksheetRow - 1,
			Col:     resolveColKey(colIdx),
			Value:   val,
		})
	}
	for rowKey, nextRow := range nextCells {
		worksheetRow, rErr := strconv.Atoi(rowKey)
		if rErr != nil || worksheetRow < 1 {
			continue
		}
		existingRow := existingCells[rowKey]
		for colKeyStr, newRaw := range nextRow {
			var oldRaw json.RawMessage
			if existingRow != nil {
				oldRaw = existingRow[colKeyStr]
			}
			if sameJSONText(oldRaw, newRaw) {
				continue
			}
			colIdx, cErr := strconv.Atoi(colKeyStr)
			if cErr != nil || colIdx < 0 {
				continue
			}
			appendDiffIfChanged(worksheetRow, colIdx, oldRaw, newRaw)
		}
	}
	for rowKey, existingRow := range existingCells {
		worksheetRow, rErr := strconv.Atoi(rowKey)
		if rErr != nil || worksheetRow < 1 {
			continue
		}
		nextRow := nextCells[rowKey]
		for colKeyStr, oldRaw := range existingRow {
			if nextRow != nil {
				if _, exists := nextRow[colKeyStr]; exists {
					continue
				}
			}
			colIdx, cErr := strconv.Atoi(colKeyStr)
			if cErr != nil || colIdx < 0 {
				continue
			}
			appendDiffIfChanged(worksheetRow, colIdx, oldRaw, nil)
		}
	}
	return diffs
}

func mergeReportedAndDerivedChanges(reported, derived []model.CellUpdate) []model.CellUpdate {
	if len(derived) == 0 {
		return reported
	}
	if len(reported) == 0 {
		return derived
	}
	present := make(map[string]struct{}, len(reported))
	for _, ch := range reported {
		present[fmt.Sprintf("%d:%s", ch.Row, ch.Col)] = struct{}{}
	}
	merged := append([]model.CellUpdate(nil), reported...)
	for _, ch := range derived {
		key := fmt.Sprintf("%d:%s", ch.Row, ch.Col)
		if _, exists := present[key]; !exists {
			merged = append(merged, ch)
		}
	}
	return merged
}

// PrepareSheetCellChangesWithOptions is PrepareSheetCellChanges for clients
// that report structural changes and the structure revision they edited.
func (s *SheetService) PrepareSheetCellChangesWithOptions(userID int64, existing, next *model.Sheet, changes []model.CellUpdate, source string, options SheetSaveOptions) (*model.CellUpdateResult, error) {
	if existing == nil || next == nil {
		return &model.CellUpdateResult{AppliedChanges: changes}, nil
	}
	currentRevision := SheetStructureRevision(existing.Config)
	if options.BaseStructureRevision != nil && *options.BaseStructureRevision != currentRevision {
		return nil, ErrSheetStructureConflict
	}
	if !options.StructureChanged {
		result, err := s.PrepareSheetCellChanges(userID, existing, next, changes, source)
		if err != nil {
			return nil, err
		}
		next.Config, err = WithSheetStructureRevision(next.Config, currentRevision)
		if err != nil {
			return nil, err
		}
		return result, nil
	}

	effectiveChanges := changes
	if s.cellApprovalInterceptor != nil {
		derived := deriveDiffCellUpdates(existing.ID, existing.Config, next.Config, existing.Columns, next.Columns)
		effectiveChanges = mergeReportedAndDerivedChanges(changes, derived)
	}

	result := &model.CellUpdateResult{AppliedChanges: effectiveChanges}
	if len(effectiveChanges) > 0 {
		collapsed, err := collapseCellChanges(effectiveChanges)
		if err != nil {
			return nil, err
		}
		result = &model.CellUpdateResult{AppliedChanges: collapsed}
		edits, moved := splitShiftedCellChanges(existing.Config, next.Config, next.Columns, collapsed)
		if s.cellApprovalInterceptor != nil && len(edits) > 0 {
			intercepted, err := s.cellApprovalInterceptor(userID, edits, source)
			if err != nil {
				return nil, err
			}
			if intercepted != nil {
				result = intercepted
				result.AppliedChanges = append(result.AppliedChanges, moved...)
			}
		}
		if len(result.RevertedChanges) > 0 {
			next.Config, err = restoreWorksheetCellValues(existing.Config, next.Config, next.Columns, result.RevertedChanges)
			if err != nil {
				return nil, err
			}
		}
	}
	// No positional merge here: the snapshot is the only consistent description
	// of the new layout.
	var err error
	next.Config, err = WithSheetStructureRevision(next.Config, currentRevision+1)
	if err != nil {
		return nil, err
	}
	return result, nil
}

// bumpSheetStructureRevision is used by server side structural edits.
func bumpSheetStructureRevision(config json.RawMessage) (json.RawMessage, error) {
	return WithSheetStructureRevision(config, SheetStructureRevision(config)+1)
}
