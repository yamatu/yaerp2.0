package service

import (
	"bytes"
	"encoding/json"
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"github.com/xuri/excelize/v2"

	"yaerp/internal/model"
)

// A "hide formula" protection lets a user see a formula's result but not the
// formula itself. The formula never reaches such a user: the server strips it
// from every payload and, because that user's editor can no longer compute it,
// recalculates the result whenever the user saves (see
// recomputeHiddenFormulaResults).

// readSheetProtections decodes only the protection fields of a sheet config.
// Unlike parseSheetConfigProtection it does not materialise the worksheet
// snapshot, which matters for sheets with thousands of rows.
func readSheetProtections(config json.RawMessage) (protectionMaps, map[string]bool, error) {
	protections := protectionMaps{
		Rows:    map[string]protectionOwner{},
		Columns: map[string]protectionOwner{},
		Cells:   map[string]protectionOwner{},
	}
	legacyLocks := map[string]bool{}
	trimmed := bytes.TrimSpace(config)
	if len(trimmed) == 0 {
		return protections, legacyLocks, nil
	}

	var rawProtections, rawLockedCells json.RawMessage
	fastParsed := false
	if len(trimmed) > 2048 && trimmed[0] == '{' && trimmed[len(trimmed)-1] == '}' {
		hasProt := bytes.Contains(trimmed, []byte(`"protections"`))
		hasLegacy := bytes.Contains(trimmed, []byte(`"lockedCells"`))
		if !hasProt && !hasLegacy {
			return protections, legacyLocks, nil
		}
		if fields, ok := scanTopLevelRawFields(trimmed, "protections", "lockedCells"); ok {
			rawProtections = fields["protections"]
			rawLockedCells = fields["lockedCells"]
			fastParsed = true
		}
	}
	if !fastParsed {
		var meta struct {
			Protections json.RawMessage `json:"protections"`
			LockedCells json.RawMessage `json:"lockedCells"`
		}
		if err := json.Unmarshal(trimmed, &meta); err != nil {
			return protections, legacyLocks, fmt.Errorf("parse sheet config: %w", err)
		}
		rawProtections = meta.Protections
		rawLockedCells = meta.LockedCells
	}
	if hasRawJSONContent(rawProtections) {
		_ = json.Unmarshal(rawProtections, &protections)
		if protections.Rows == nil {
			protections.Rows = map[string]protectionOwner{}
		}
		if protections.Columns == nil {
			protections.Columns = map[string]protectionOwner{}
		}
		if protections.Cells == nil {
			protections.Cells = map[string]protectionOwner{}
		}
	}
	if hasRawJSONContent(rawLockedCells) {
		_ = json.Unmarshal(rawLockedCells, &legacyLocks)
	}
	return protections, legacyLocks, nil
}

func protectionInfoHidesFormula(info protectionOwner, userID int64, departmentIDs map[int64]struct{}) bool {
	return info.HideFormula && info.OwnerID != 0 && info.OwnerID != userID && !protectionAllowsViewHidden(info, userID, departmentIDs)
}

func protectionHidesFormula(protections protectionMaps, rowIndex int, columnKey string, userID int64, isAdmin bool, departmentIDs map[int64]struct{}) bool {
	if isAdmin {
		return false
	}
	if len(protections.Cells) > 0 {
		if info, ok := protections.Cells[strconv.Itoa(rowIndex)+":"+columnKey]; ok && protectionInfoHidesFormula(info, userID, departmentIDs) {
			return true
		}
	}
	if len(protections.Rows) > 0 {
		if info, ok := protections.Rows[strconv.Itoa(rowIndex)]; ok && protectionInfoHidesFormula(info, userID, departmentIDs) {
			return true
		}
	}
	if len(protections.Columns) > 0 {
		if info, ok := protections.Columns[columnKey]; ok && protectionInfoHidesFormula(info, userID, departmentIDs) {
			return true
		}
	}
	return false
}

func hasHiddenFormulaProtection(protections protectionMaps) bool {
	for _, items := range []map[string]protectionOwner{protections.Rows, protections.Columns, protections.Cells} {
		for _, info := range items {
			if info.HideFormula {
				return true
			}
		}
	}
	return false
}

// hidesFormulaFromUser reports whether any formula on the sheet is hidden from
// the user, so the cheap paths can skip the cell scan entirely.
func hidesFormulaFromUser(protections protectionMaps, userID int64, departmentIDs map[int64]struct{}) bool {
	for _, items := range []map[string]protectionOwner{protections.Rows, protections.Columns, protections.Cells} {
		for _, info := range items {
			if protectionInfoHidesFormula(info, userID, departmentIDs) {
				return true
			}
		}
	}
	return false
}

func cellFormulaText(cell map[string]interface{}) string {
	if formula, ok := cell["f"].(string); ok && strings.HasPrefix(formula, "=") {
		return formula
	}
	return ""
}

// expandSharedFormulaMembers resolves `si`-only members into explicit formulas
// so that stripping a group owner does not break the members a user may see.
func expandSharedFormulaMembers(cellData map[string]interface{}) {
	type owner struct {
		row, column int
		formula     string
	}
	owners := map[string]owner{}
	hasMembers := false
	for rowKey, rowValue := range cellData {
		row, err := strconv.Atoi(rowKey)
		rowCells, ok := rowValue.(map[string]interface{})
		if err != nil || !ok {
			continue
		}
		for columnKey, value := range rowCells {
			column, err := strconv.Atoi(columnKey)
			cell, ok := value.(map[string]interface{})
			if err != nil || !ok {
				continue
			}
			shared, _ := cell["si"].(string)
			if shared == "" {
				continue
			}
			formula := cellFormulaText(cell)
			if formula == "" {
				hasMembers = true
				continue
			}
			current, exists := owners[shared]
			if !exists || row < current.row || (row == current.row && column < current.column) {
				owners[shared] = owner{row: row, column: column, formula: formula}
			}
		}
	}
	if !hasMembers {
		return
	}
	for rowKey, rowValue := range cellData {
		row, err := strconv.Atoi(rowKey)
		rowCells, ok := rowValue.(map[string]interface{})
		if err != nil || !ok {
			continue
		}
		for columnKey, value := range rowCells {
			column, err := strconv.Atoi(columnKey)
			cell, ok := value.(map[string]interface{})
			if err != nil || !ok {
				continue
			}
			shared, _ := cell["si"].(string)
			if shared == "" || cellFormulaText(cell) != "" {
				continue
			}
			if source, exists := owners[shared]; exists {
				cell["f"] = moveFormulaRelativeRefs(source.formula, column-source.column, row-source.row)
				delete(cell, "si")
			}
		}
	}
}

func stripCellFormula(cell map[string]interface{}) {
	delete(cell, "f")
	delete(cell, "si")
	if _, ok := cell["v"]; !ok {
		cell["v"] = ""
	}
}

// realtimeCellFilter shares the sheet lookups of one broadcast between all of
// its recipients, instead of loading and parsing the sheet once per user.
type realtimeCellFilter struct {
	service        *SheetService
	sheetID        int64
	changes        []model.CellUpdate
	preloadedSheet *model.Sheet

	loaded           bool
	loadErr          error
	protections      protectionMaps
	hasHiddenRules   bool
	storedValues     map[string]json.RawMessage // "row:col" -> stored result
	unrestrictedOnce bool
	unrestricted     []model.CellUpdate
}

// RealtimeCellFilter returns a function producing the changes a given user may
// receive. Use one filter per broadcast.
func (s *SheetService) RealtimeCellFilter(sheetID int64, changes []model.CellUpdate) func(userID int64) ([]model.CellUpdate, error) {
	filter := &realtimeCellFilter{service: s, sheetID: sheetID, changes: changes}
	return filter.forUser
}

// RealtimeCellFilterWithResult returns a filter that also reports whether the
// recipient received the unmodified canonical changes, allowing broadcasters to
// marshal the shared payload once across all unrestricted recipients.
func (s *SheetService) RealtimeCellFilterWithResult(sheetID int64, preloadedSheet *model.Sheet, changes []model.CellUpdate) func(userID int64) (filtered []model.CellUpdate, unmodified bool, err error) {
	filter := &realtimeCellFilter{
		service:        s,
		sheetID:        sheetID,
		changes:        changes,
		preloadedSheet: preloadedSheet,
	}
	return filter.forUserWithFlag
}

func (f *realtimeCellFilter) canonicalChanges() []model.CellUpdate {
	if !f.unrestrictedOnce {
		f.unrestrictedOnce = true
		f.unrestricted = filterRealtimeCellChanges(f.sheetID, 0, f.changes, true, protectionMaps{}, nil, nil)
	}
	return f.unrestricted
}

func (f *realtimeCellFilter) load() error {
	if f.loaded {
		return f.loadErr
	}
	f.loaded = true
	var (
		sheet *model.Sheet
		err   error
	)
	if f.preloadedSheet != nil {
		sheet = f.preloadedSheet
	} else {
		// Load only lightweight sheet metadata (omitting multi-MB cellData &
		// styles) so broadcasts on large sheets never transfer megabytes just
		// to check whether protections exist.
		sheet, err = f.service.sheetRepo.GetSearchSheet(f.sheetID)
		if err != nil {
			f.loadErr = err
			return err
		}
	}
	if f.protections, _, err = readSheetProtections(sheet.Config); err != nil {
		f.loadErr = err
		return err
	}
	f.hasHiddenRules = hasHiddenProtection(f.protections) || hasHiddenFormulaProtection(f.protections)
	if !hasHiddenFormulaProtection(f.protections) {
		return nil
	}
	fullSheet := f.preloadedSheet
	if fullSheet == nil {
		fullSheet, err = f.service.sheetRepo.GetSheet(f.sheetID)
		if err != nil {
			f.loadErr = err
			return err
		}
	}
	columnKeys, err := parseColumnKeys(fullSheet.Columns)
	if err != nil {
		f.loadErr = err
		return err
	}
	columnIndexes := make(map[string]int, len(columnKeys))
	for index, key := range columnKeys {
		columnIndexes[key] = index
	}
	cells, err := decodeRawCellData(fullSheet.Config)
	if err != nil {
		f.loadErr = err
		return err
	}
	f.storedValues = make(map[string]json.RawMessage, len(f.changes))
	for _, change := range f.changes {
		key := strconv.Itoa(change.Row) + ":" + change.Col
		column, ok := columnIndexes[change.Col]
		if !ok {
			continue
		}
		raw := cells[strconv.Itoa(change.Row+1)][strconv.Itoa(column)]
		fields, ok := decodeCellValueFields(raw)
		if !ok || len(fields.V) == 0 || bytes.Equal(fields.V, []byte("null")) {
			f.storedValues[key] = json.RawMessage(`""`)
			continue
		}
		f.storedValues[key] = fields.V
	}
	return nil
}

func (f *realtimeCellFilter) forUser(userID int64) ([]model.CellUpdate, error) {
	filtered, _, err := f.forUserWithFlag(userID)
	return filtered, err
}

func (f *realtimeCellFilter) forUserWithFlag(userID int64) ([]model.CellUpdate, bool, error) {
	if len(f.changes) == 0 {
		return nil, true, nil
	}
	if err := f.load(); err != nil {
		return nil, false, err
	}
	s := f.service
	isAdmin, err := s.permService.IsAdmin(userID)
	if err != nil {
		return nil, false, err
	}
	if isAdmin {
		return f.canonicalChanges(), true, nil
	}
	matrix, err := s.permService.GetPermissionMatrix(f.sheetID, userID)
	if err != nil {
		return nil, false, err
	}
	if matrix == nil || !matrix.Sheet.CanView {
		return nil, false, nil
	}
	if !f.hasHiddenRules && !hasRestrictedPermission(matrix) {
		return f.canonicalChanges(), true, nil
	}
	departmentIDs, err := s.permService.GetUserDepartmentIDs(userID)
	if err != nil {
		return nil, false, err
	}
	departmentSet := int64Set(departmentIDs)
	filtered, maskedAny := filterRealtimeCellChangesFlagged(f.sheetID, userID, f.changes, false, f.protections, matrix, departmentSet)
	if f.storedValues == nil || !hidesFormulaFromUser(f.protections, userID, departmentSet) {
		if !maskedAny {
			return f.canonicalChanges(), true, nil
		}
		return filtered, false, nil
	}
	for index := range filtered {
		change := &filtered[index]
		if isHiddenPlaceholderValue(change.Value) || !protectionHidesFormula(f.protections, change.Row, change.Col, userID, false, departmentSet) {
			continue
		}
		maskedAny = true
		if stored, ok := f.storedValues[strconv.Itoa(change.Row)+":"+change.Col]; ok {
			change.Value = stored
		} else {
			change.Value = json.RawMessage(`""`)
		}
	}
	if !maskedAny {
		return f.canonicalChanges(), true, nil
	}
	return filtered, false, nil
}

func isHiddenPlaceholderValue(value json.RawMessage) bool {
	text, ok := rawString(value)
	return ok && text == hiddenCellPlaceholder
}

// Server side recalculation ------------------------------------------------

var formulaSheetReferencePattern = regexp.MustCompile(`'((?:[^']|'')+)'!|([A-Za-z_\p{Han}][\w.\p{Han}]*)!`)

func referencedFormulaSheets(formula string) []string {
	matches := formulaSheetReferencePattern.FindAllStringSubmatch(formula, -1)
	names := make([]string, 0, len(matches))
	for _, match := range matches {
		name := match[2]
		if match[1] != "" {
			name = strings.ReplaceAll(match[1], "''", "'")
		}
		names = append(names, name)
	}
	return names
}

type hiddenFormulaCell struct {
	row, column int
	formula     string
}

type recomputedFormulaResult struct {
	config json.RawMessage
	// values carries the new results, for the saving user's own editor.
	values []model.CellUpdate
	// formulas carries the same cells with their formula, for broadcasting:
	// the realtime filter turns them back into results for restricted users.
	formulas []model.CellUpdate
}

type FormulaCellError struct {
	Ref       string `json:"ref"`
	Row       int    `json:"row"`
	ColumnKey string `json:"column_key"`
	Formula   string `json:"formula"`
	Error     string `json:"error"`
}

type FormulaCellSample struct {
	Ref       string `json:"ref"`
	Row       int    `json:"row"`
	ColumnKey string `json:"column_key"`
	Formula   string `json:"formula"`
	Value     any    `json:"value"`
}

type FormulaRecalcReport struct {
	SheetID        int64               `json:"sheet_id"`
	EvaluatedCount int                 `json:"evaluated_count"`
	UpdatedCount   int                 `json:"updated_count"`
	Errors         []FormulaCellError  `json:"errors,omitempty"`
	SampleResults  []FormulaCellSample `json:"sample_results,omitempty"`
}

func isExcelFormulaErrorText(value string) bool {
	trimmed := strings.TrimSpace(value)
	switch trimmed {
	case "#NULL!", "#DIV/0!", "#VALUE!", "#REF!", "#NAME?", "#NUM!", "#N/A", "#CALC!", "#SPILL!":
		return true
	default:
		return false
	}
}

// foreignSheetLoader returns the cell data of another sheet of the workbook by
// name, or nil when there is none.
type foreignSheetLoader func(name string) map[string]map[string]json.RawMessage

func excelizeSheetName(name string) string {
	cleaned := strings.Map(func(r rune) rune {
		if strings.ContainsRune(`[]:*?/\`, r) {
			return '_'
		}
		return r
	}, strings.Trim(name, "'"))
	if runes := []rune(cleaned); len(runes) > 31 {
		cleaned = string(runes[:31])
	}
	if strings.TrimSpace(cleaned) == "" {
		return "Sheet1"
	}
	return cleaned
}

func setExcelizeCellFromUniver(file *excelize.File, sheet string, row, column int, raw json.RawMessage) {
	var cell struct {
		V json.RawMessage `json:"v"`
		T int             `json:"t"`
	}
	if err := json.Unmarshal(raw, &cell); err != nil || len(cell.V) == 0 || bytes.Equal(cell.V, []byte("null")) {
		return
	}
	ref, err := excelize.CoordinatesToCellName(column+1, row+1)
	if err != nil {
		return
	}
	var value interface{}
	if err := json.Unmarshal(cell.V, &value); err != nil {
		return
	}
	switch typed := value.(type) {
	case float64:
		_ = file.SetCellValue(sheet, ref, typed)
	case bool:
		_ = file.SetCellBool(sheet, ref, typed)
	case string:
		if cell.T == 2 {
			if number, err := strconv.ParseFloat(strings.TrimSpace(typed), 64); err == nil {
				_ = file.SetCellValue(sheet, ref, number)
				return
			}
		}
		if typed != "" {
			_ = file.SetCellStr(sheet, ref, typed)
		}
	}
}

// recomputeHiddenFormulaResults recalculates the formulas hidden from userID,
// whose cached results that user's editor cannot refresh. Visible formulas are
// taken at their cached value: the user's own editor computed them.
func recomputeHiddenFormulaResults(config json.RawMessage, sheetName string, columnKeys []string, protections protectionMaps, userID int64, departmentIDs map[int64]struct{}, loadForeign foreignSheetLoader) (*recomputedFormulaResult, error) {
	if len(config) == 0 || !hidesFormulaFromUser(protections, userID, departmentIDs) {
		return nil, nil
	}
	result, _, err := evaluateSnapshotFormulaCells(config, sheetName, columnKeys, loadForeign, func(row int, colKey string) bool {
		return protectionHidesFormula(protections, row, colKey, userID, false, departmentIDs)
	}, false)
	return result, err
}

func RecalculateSnapshotFormulas(config json.RawMessage, sheetName string, columnKeys []string, loadForeign foreignSheetLoader, targetFilter func(dataRow int, colKey string) bool) (*recomputedFormulaResult, *FormulaRecalcReport, error) {
	if len(config) == 0 {
		return nil, &FormulaRecalcReport{}, nil
	}
	return evaluateSnapshotFormulaCells(config, sheetName, columnKeys, loadForeign, targetFilter, true)
}

func evaluateSnapshotFormulaCells(config json.RawMessage, sheetName string, columnKeys []string, loadForeign foreignSheetLoader, targetFilter func(dataRow int, colKey string) bool, evaluateAllInWorkbook bool) (*recomputedFormulaResult, *FormulaRecalcReport, error) {
	report := &FormulaRecalcReport{}
	var payload map[string]json.RawMessage
	if err := json.Unmarshal(config, &payload); err != nil {
		return nil, report, err
	}
	var sheetData map[string]json.RawMessage
	if err := json.Unmarshal(payload["univerSheetData"], &sheetData); err != nil || sheetData == nil {
		return nil, report, nil
	}
	var cells map[string]map[string]json.RawMessage
	if err := json.Unmarshal(sheetData["cellData"], &cells); err != nil || cells == nil {
		return nil, report, nil
	}

	type sharedOwner struct {
		row, column int
		formula     string
	}
	owners := map[string]sharedOwner{}
	type parsedCell struct {
		F  string `json:"f"`
		SI string `json:"si"`
	}
	parsed := make(map[[2]int]parsedCell)
	for rowKey, rowCells := range cells {
		row, err := strconv.Atoi(rowKey)
		if err != nil || row < 0 {
			continue
		}
		for columnKey, raw := range rowCells {
			column, err := strconv.Atoi(columnKey)
			if err != nil || column < 0 || (!bytes.Contains(raw, []byte(`"f"`)) && !bytes.Contains(raw, []byte(`"si"`))) {
				continue
			}
			var cell parsedCell
			if json.Unmarshal(raw, &cell) != nil {
				continue
			}
			parsed[[2]int{row, column}] = cell
			if cell.SI != "" && strings.HasPrefix(cell.F, "=") {
				current, exists := owners[cell.SI]
				if !exists || row < current.row || (row == current.row && column < current.column) {
					owners[cell.SI] = sharedOwner{row: row, column: column, formula: cell.F}
				}
			}
		}
	}

	allFormulas := make(map[[2]int]string)
	targets := make([]hiddenFormulaCell, 0)
	for position, cell := range parsed {
		row, column := position[0], position[1]
		formula := cell.F
		if !strings.HasPrefix(formula, "=") && cell.SI != "" {
			if source, ok := owners[cell.SI]; ok {
				formula = moveFormulaRelativeRefs(source.formula, column-source.column, row-source.row)
			}
		}
		if !strings.HasPrefix(formula, "=") {
			continue
		}
		allFormulas[position] = formula
		if row < 1 || column >= len(columnKeys) {
			continue
		}
		if targetFilter != nil && !targetFilter(row-1, columnKeys[column]) {
			continue
		}
		targets = append(targets, hiddenFormulaCell{row: row, column: column, formula: formula})
	}
	if len(targets) == 0 {
		return nil, report, nil
	}

	file := excelize.NewFile()
	defer file.Close()
	ownSheet := excelizeSheetName(sheetName)
	if ownSheet != "Sheet1" {
		if err := file.SetSheetName("Sheet1", ownSheet); err != nil {
			ownSheet = "Sheet1"
		}
	}
	targetMap := make(map[[2]int]string, len(targets))
	for _, cell := range targets {
		targetMap[[2]int{cell.row, cell.column}] = cell.formula
	}
	for rowKey, rowCells := range cells {
		row, err := strconv.Atoi(rowKey)
		if err != nil || row < 0 {
			continue
		}
		for columnKey, raw := range rowCells {
			column, err := strconv.Atoi(columnKey)
			if err != nil || column < 0 {
				continue
			}
			pos := [2]int{row, column}
			if formula, isTarget := targetMap[pos]; isTarget {
				if ref, err := excelize.CoordinatesToCellName(column+1, row+1); err == nil {
					_ = file.SetCellFormula(ownSheet, ref, strings.TrimPrefix(formula, "="))
				}
				continue
			}
			if evaluateAllInWorkbook {
				if formula, isFormula := allFormulas[pos]; isFormula {
					if ref, err := excelize.CoordinatesToCellName(column+1, row+1); err == nil {
						_ = file.SetCellFormula(ownSheet, ref, strings.TrimPrefix(formula, "="))
					}
					continue
				}
			}
			setExcelizeCellFromUniver(file, ownSheet, row, column, raw)
		}
	}

	if loadForeign != nil {
		loaded := map[string]bool{ownSheet: true}
		for _, cell := range targets {
			for _, name := range referencedFormulaSheets(cell.formula) {
				target := excelizeSheetName(name)
				if loaded[target] {
					continue
				}
				loaded[target] = true
				foreignCells := loadForeign(name)
				if foreignCells == nil {
					continue
				}
				if _, err := file.NewSheet(target); err != nil {
					continue
				}
				for rowKey, rowCells := range foreignCells {
					row, err := strconv.Atoi(rowKey)
					if err != nil || row < 0 {
						continue
					}
					for columnKey, raw := range rowCells {
						if column, err := strconv.Atoi(columnKey); err == nil && column >= 0 {
							setExcelizeCellFromUniver(file, target, row, column, raw)
						}
					}
				}
			}
		}
	}

	result := &recomputedFormulaResult{}
	changed := false
	for _, cell := range targets {
		ref, err := excelize.CoordinatesToCellName(cell.column+1, cell.row+1)
		if err != nil {
			continue
		}
		report.EvaluatedCount++
		value, err := file.CalcCellValue(ownSheet, ref, excelize.Options{RawCellValue: true})
		if err != nil {
			report.Errors = append(report.Errors, FormulaCellError{
				Ref:       ref,
				Row:       cell.row - 1,
				ColumnKey: columnKeys[cell.column],
				Formula:   cell.formula,
				Error:     err.Error(),
			})
			continue
		}
		if isExcelFormulaErrorText(value) {
			report.Errors = append(report.Errors, FormulaCellError{
				Ref:       ref,
				Row:       cell.row - 1,
				ColumnKey: columnKeys[cell.column],
				Formula:   cell.formula,
				Error:     strings.TrimSpace(value),
			})
		}

		var nextValue interface{} = value
		cellType := 1
		if number, err := strconv.ParseFloat(value, 64); err == nil && value != "" {
			nextValue = number
			cellType = 2
		} else if upper := strings.ToUpper(strings.TrimSpace(value)); upper == "TRUE" || upper == "FALSE" {
			nextValue = upper == "TRUE"
			cellType = 4
		}

		if len(report.SampleResults) < 8 {
			report.SampleResults = append(report.SampleResults, FormulaCellSample{
				Ref:       ref,
				Row:       cell.row - 1,
				ColumnKey: columnKeys[cell.column],
				Formula:   cell.formula,
				Value:     nextValue,
			})
		}

		rowKey, columnKey := strconv.Itoa(cell.row), strconv.Itoa(cell.column)
		var current map[string]json.RawMessage
		if err := json.Unmarshal(cells[rowKey][columnKey], &current); err != nil || current == nil {
			continue
		}
		encodedValue, _ := json.Marshal(nextValue)
		if bytes.Equal(bytes.TrimSpace(current["v"]), encodedValue) {
			continue
		}
		current["v"] = encodedValue
		current["t"] = json.RawMessage(strconv.Itoa(cellType))
		updated, err := json.Marshal(current)
		if err != nil {
			continue
		}
		cells[rowKey][columnKey] = updated
		changed = true
		report.UpdatedCount++
		encodedFormula, _ := json.Marshal(cell.formula)
		result.values = append(result.values, model.CellUpdate{Row: cell.row - 1, Col: columnKeys[cell.column], Value: encodedValue})
		result.formulas = append(result.formulas, model.CellUpdate{Row: cell.row - 1, Col: columnKeys[cell.column], Value: encodedFormula})
	}
	if !changed {
		return nil, report, nil
	}
	encodedCells, err := json.Marshal(cells)
	if err != nil {
		return nil, report, err
	}
	sheetData["cellData"] = encodedCells
	encodedSheet, err := json.Marshal(sheetData)
	if err != nil {
		return nil, report, err
	}
	payload["univerSheetData"] = encodedSheet
	if result.config, err = json.Marshal(payload); err != nil {
		return nil, report, err
	}
	return result, report, nil
}

// DropHiddenFormulaChanges removes changes a user made to cells whose formula
// is hidden from them. The server restores those cells, so the edits must not
// be broadcast either: another editor would write them over the formula.
func (s *SheetService) DropHiddenFormulaChanges(userID int64, sheet *model.Sheet, changes []model.CellUpdate) ([]model.CellUpdate, error) {
	if len(changes) == 0 || sheet == nil {
		return changes, nil
	}
	protections, _, err := readSheetProtections(sheet.Config)
	if err != nil || !hasHiddenFormulaProtection(protections) {
		return changes, err
	}
	isAdmin, err := s.permService.IsAdmin(userID)
	if err != nil || isAdmin {
		return changes, err
	}
	departmentIDs, err := s.permService.GetUserDepartmentIDs(userID)
	if err != nil {
		return nil, err
	}
	departmentSet := int64Set(departmentIDs)
	kept := changes[:0:0]
	for _, change := range changes {
		if protectionHidesFormula(protections, change.Row, change.Col, userID, false, departmentSet) {
			continue
		}
		kept = append(kept, change)
	}
	return kept, nil
}

// SheetUserCellFilter caches the sheet protections, permission matrix, user
// departments, and (when needed) stored formula result cells for a single
// (sheetID, userID) pair so batch masking (e.g. ListCellApprovalStates or
// ListRuns) performs one DB lookup instead of O(N) lookups and JSON parses.
type SheetUserCellFilter struct {
	sheetID       int64
	userID        int64
	isAdmin       bool
	canView       bool
	protections   protectionMaps
	matrix        *model.PermissionMatrix
	departmentSet map[int64]struct{}
	hidesFormulas bool
	columnIndexes map[string]int
	cells         map[string]map[string]json.RawMessage
}

// NewUserCellFilter builds a reusable cell visibility filter for (sheetID, userID).
// Callers that already loaded the sheet can pass preloadedSheet to avoid a redundant DB read.
func (s *SheetService) NewUserCellFilter(sheetID, userID int64, preloadedSheet *model.Sheet) (*SheetUserCellFilter, error) {
	f := &SheetUserCellFilter{sheetID: sheetID, userID: userID}
	isAdmin, err := s.permService.IsAdmin(userID)
	if err != nil {
		return nil, err
	}
	f.isAdmin = isAdmin
	if isAdmin {
		f.canView = true
		return f, nil
	}
	matrix, err := s.permService.GetPermissionMatrix(sheetID, userID)
	if err != nil {
		return nil, err
	}
	if matrix == nil || !matrix.Sheet.CanView {
		return f, nil
	}
	f.canView = true
	f.matrix = matrix

	departmentIDs, err := s.permService.GetUserDepartmentIDs(userID)
	if err != nil {
		return nil, err
	}
	f.departmentSet = int64Set(departmentIDs)

	sheet := preloadedSheet
	if sheet == nil {
		sheet, err = s.sheetRepo.GetSheet(sheetID)
		if err != nil {
			return nil, err
		}
	}
	f.protections, _, err = readSheetProtections(sheet.Config)
	if err != nil {
		return nil, err
	}
	if hidesFormulaFromUser(f.protections, userID, f.departmentSet) {
		columnKeys, err := parseColumnKeys(sheet.Columns)
		if err != nil {
			return nil, err
		}
		columnIndexes := make(map[string]int, len(columnKeys))
		for index, key := range columnKeys {
			columnIndexes[key] = index
		}
		cells, err := decodeRawCellData(sheet.Config)
		if err != nil {
			return nil, err
		}
		f.hidesFormulas = true
		f.columnIndexes = columnIndexes
		f.cells = cells
	}
	return f, nil
}

// Filter masks a batch of cell changes using cached sheet/user visibility rules.
func (f *SheetUserCellFilter) Filter(changes []model.CellUpdate) []model.CellUpdate {
	if f == nil || len(changes) == 0 || !f.canView {
		return nil
	}
	if f.isAdmin {
		return filterRealtimeCellChanges(f.sheetID, f.userID, changes, true, protectionMaps{}, nil, nil)
	}
	filtered := filterRealtimeCellChanges(f.sheetID, f.userID, changes, false, f.protections, f.matrix, f.departmentSet)
	if !f.hidesFormulas {
		return filtered
	}
	for index := range filtered {
		change := &filtered[index]
		if isHiddenPlaceholderValue(change.Value) || !protectionHidesFormula(f.protections, change.Row, change.Col, f.userID, false, f.departmentSet) {
			continue
		}
		column, ok := f.columnIndexes[change.Col]
		if !ok || f.cells == nil {
			change.Value = json.RawMessage(`""`)
			continue
		}
		raw := f.cells[strconv.Itoa(change.Row+1)][strconv.Itoa(column)]
		fields, ok := decodeCellValueFields(raw)
		if !ok || len(fields.V) == 0 || bytes.Equal(fields.V, []byte("null")) {
			change.Value = json.RawMessage(`""`)
			continue
		}
		change.Value = fields.V
	}
	return filtered
}
