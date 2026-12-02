package service

import (
	"strings"
	"testing"

	"yaerp/internal/model"
)

func TestParseSpreadsheetScriptStatementKinds(t *testing.T) {
	program, err := parseSpreadsheetScript(strings.Join([]string{
		"# 统计已付款订单",
		`select where status = "已付款"`,
		"filter where amount > 1000 and region contains 华南",
		"sort by amount desc",
		"compute total = SUM({{amount}})",
		`set note = "已核对"`,
	}, "\n"))
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if len(program.Steps) != 5 {
		t.Fatalf("steps = %d, want 5 (comments and blank lines are skipped)", len(program.Steps))
	}

	if program.Steps[0].Op != "select" || len(program.Steps[0].Condition) != 1 {
		t.Fatalf("select step = %+v", program.Steps[0])
	}
	if program.Steps[0].Condition[0].ColumnKey != "status" || program.Steps[0].Condition[0].Value != "已付款" {
		t.Fatalf("select condition = %+v", program.Steps[0].Condition[0])
	}

	if program.Steps[1].Op != "filter" || len(program.Steps[1].Condition) != 2 {
		t.Fatalf("filter step = %+v", program.Steps[1])
	}
	if op := program.Steps[1].Condition[1].Op; op != "contains" {
		t.Fatalf("second filter op = %q, want contains", op)
	}

	if program.Steps[2].Op != "sort" || program.Steps[2].Column != "amount" || !program.Steps[2].Descending {
		t.Fatalf("sort step = %+v", program.Steps[2])
	}

	if program.Steps[3].Op != "compute" || program.Steps[3].Column != "total" {
		t.Fatalf("compute step = %+v", program.Steps[3])
	}
	if !strings.EqualFold(program.Steps[3].Formula, "SUM({{amount}})") {
		t.Fatalf("compute formula = %q", program.Steps[3].Formula)
	}

	if program.Steps[4].Op != "set" || program.Steps[4].Set["note"] != "已核对" {
		t.Fatalf("set step = %+v", program.Steps[4])
	}
}

func TestParseSpreadsheetScriptRejectsUnknownVerb(t *testing.T) {
	_, err := parseSpreadsheetScript("delete everything")
	if err == nil {
		t.Fatal("expected an error for an unsupported keyword")
	}
	if !strings.Contains(err.Error(), "delete") {
		t.Fatalf("error should name the bad keyword, got %v", err)
	}
}

func TestParseSpreadsheetScriptRejectsBrokenSort(t *testing.T) {
	if _, err := parseSpreadsheetScript("sort"); err == nil {
		t.Fatal("expected an error for a sort without a column")
	}
	if _, err := parseSpreadsheetScript("sort by amount sideways"); err == nil {
		t.Fatal("expected an error for an unknown sort direction")
	}
}

func TestParseSpreadsheetScriptRejectsUnparseableCondition(t *testing.T) {
	if _, err := parseSpreadsheetScript("select where nothing at all"); err == nil {
		t.Fatal("expected an error for a condition without an operator")
	}
}

func TestParseSpreadsheetScriptSetRequiresAssignment(t *testing.T) {
	if _, err := parseSpreadsheetScript("set note"); err == nil {
		t.Fatal("expected an error for a set without '='")
	}
}

func TestParseScriptLiteralKinds(t *testing.T) {
	cases := []struct {
		input string
		want  any
	}{
		{`"已付款"`, "已付款"},
		{`'quoted'`, "quoted"},
		{`“中文引号”`, "中文引号"},
		{"42", float64(42)},
		{"3.5", 3.5},
		{"true", true},
		{"否", false},
		{"空", ""},
		{"plain", "plain"},
	}
	for _, testCase := range cases {
		if got := parseScriptLiteral(testCase.input); got != testCase.want {
			t.Fatalf("parseScriptLiteral(%q) = %#v, want %#v", testCase.input, got, testCase.want)
		}
	}
}

func TestSplitScriptAndIgnoresQuotedAndNestedSeparators(t *testing.T) {
	clauses := splitScriptAnd(`a = "x and y" and b = 1`)
	if len(clauses) != 2 {
		t.Fatalf("clauses = %d, want 2: %#v", len(clauses), clauses)
	}
	if !strings.Contains(clauses[0], `"x and y"`) {
		t.Fatalf("quoted separator was split: %#v", clauses[0])
	}
}

// ---------------------------------------------------------------------------
// Condition evaluation
// ---------------------------------------------------------------------------

func TestMatchFilterConditionOperators(t *testing.T) {
	row := map[string]any{"status": "已付款", "amount": 1500.0, "note": ""}

	cases := []struct {
		name      string
		condition filterCondition
		want      bool
	}{
		{"equals text", filterCondition{ColumnKey: "status", Op: "equals", Value: "已付款"}, true},
		{"equals mismatch", filterCondition{ColumnKey: "status", Op: "equals", Value: "待付款"}, false},
		{"equals numeric string", filterCondition{ColumnKey: "amount", Op: "equals", Value: "1500"}, true},
		{"not equals", filterCondition{ColumnKey: "status", Op: "not_equals", Value: "待付款"}, true},
		{"contains", filterCondition{ColumnKey: "status", Op: "contains", Value: "付款"}, true},
		{"not contains", filterCondition{ColumnKey: "status", Op: "not_contains", Value: "退款"}, true},
		{"starts with", filterCondition{ColumnKey: "status", Op: "starts_with", Value: "已"}, true},
		{"greater than", filterCondition{ColumnKey: "amount", Op: "gt", Value: 1000}, true},
		{"greater equal", filterCondition{ColumnKey: "amount", Op: "gte", Value: 1500}, true},
		{"less than", filterCondition{ColumnKey: "amount", Op: "lt", Value: 1000}, false},
		{"less equal", filterCondition{ColumnKey: "amount", Op: "lte", Value: 1500}, true},
		{"empty", filterCondition{ColumnKey: "note", Op: "empty"}, true},
		{"not empty", filterCondition{ColumnKey: "status", Op: "not_empty"}, true},
		{"in list", filterCondition{ColumnKey: "status", Op: "in", Value: []any{"已付款", "已发货"}}, true},
		{"in list miss", filterCondition{ColumnKey: "status", Op: "in", Value: []any{"退款"}}, false},
		{"unknown op falls back to contains", filterCondition{ColumnKey: "status", Op: "resembles", Value: "付款"}, true},
	}
	for _, testCase := range cases {
		if got := matchFilterCondition(row[testCase.condition.ColumnKey], testCase.condition); got != testCase.want {
			t.Fatalf("%s: got %v, want %v", testCase.name, got, testCase.want)
		}
	}
}

func TestSheetValuesMatchRequiresAllConditions(t *testing.T) {
	values := map[string]any{"status": "已付款", "amount": 500.0}
	conditions := []filterCondition{
		{ColumnKey: "status", Op: "equals", Value: "已付款"},
		{ColumnKey: "amount", Op: "gt", Value: 1000},
	}
	if sheetValuesMatch(values, conditions) {
		t.Fatal("all conditions must match, the amount condition fails")
	}
}

func TestCompareSheetValuesOrdersNumbersNumerically(t *testing.T) {
	// String comparison would put "9" after "10"; the numeric path must not.
	if compareSheetValues(9, 10) >= 0 {
		t.Fatal("9 must sort before 10")
	}
	if compareSheetValues("10", "9") <= 0 {
		t.Fatal("numeric strings must compare numerically")
	}
	if compareSheetValues("apple", "banana") >= 0 {
		t.Fatal("text must compare alphabetically")
	}
	if compareSheetValues("Apple", "apple") != 0 {
		t.Fatal("text comparison must be case-insensitive")
	}
}

func TestNormalizeComparableValueUnwrapsCellStructures(t *testing.T) {
	if got := normalizeComparableValue(map[string]any{"value": 12.5}); got != 12.5 {
		t.Fatalf("map value = %#v", got)
	}
	if got := normalizeComparableValue(map[string]any{"label": "已付款"}); got != "已付款" {
		t.Fatalf("map label = %#v", got)
	}
	if got := normalizeComparableValue([]any{"a", "b"}); got != "a,b" {
		t.Fatalf("slice = %#v", got)
	}
	if got := normalizeComparableValue(nil); got != "" {
		t.Fatalf("nil = %#v", got)
	}
}

func TestToFloatRejectsNonNumericText(t *testing.T) {
	if _, ok := toFloat("已付款"); ok {
		t.Fatal("text must not be treated as a number")
	}
	if value, ok := toFloat(" 42.5 "); !ok || value != 42.5 {
		t.Fatalf("toFloat(\" 42.5 \") = %v, %v", value, ok)
	}
}

// ---------------------------------------------------------------------------
// Aggregates
// ---------------------------------------------------------------------------

func TestComputeSelectionAggregate(t *testing.T) {
	visible := []map[string]any{
		{"amount": 100.0, "note": "a"},
		{"amount": 200.0, "note": ""},
		{"amount": "300", "note": "c"},
		{"amount": nil, "note": ""},
	}
	selection := []int{0, 1, 2, 3}

	cases := []struct {
		formula string
		want    any
	}{
		{"SUM(amount)", 600.0},
		{"AVG(amount)", 200.0},
		{"COUNT(amount)", 4},
		{"COUNT_NON_EMPTY(note)", 2},
		{"MIN(amount)", 100.0},
		{"MAX(amount)", 300.0},
	}
	for _, testCase := range cases {
		got, err := computeSelectionAggregate(visible, selection, "amount", testCase.formula)
		if testCase.formula == "COUNT_NON_EMPTY(note)" {
			if err != nil {
				t.Fatalf("%s: %v", testCase.formula, err)
			}
			if got != testCase.want {
				t.Fatalf("%s = %v, want %v", testCase.formula, got, testCase.want)
			}
			continue
		}
		if err != nil {
			t.Fatalf("%s: %v", testCase.formula, err)
		}
		if got != testCase.want {
			t.Fatalf("%s = %v, want %v", testCase.formula, got, testCase.want)
		}
	}
}

func TestComputeSelectionAggregateRejectsUnknownFunction(t *testing.T) {
	if _, err := computeSelectionAggregate(nil, nil, "amount", "MEDIAN(amount)"); err == nil {
		t.Fatal("expected an error for an unsupported aggregate")
	}
}

func TestComputeSelectionAggregateHandlesNoNumbers(t *testing.T) {
	visible := []map[string]any{{"amount": "n/a"}}
	if value, err := computeSelectionAggregate(visible, []int{0}, "amount", "AVG(amount)"); err != nil || value != nil {
		t.Fatalf("AVG over text = %v, %v; want nil, nil", value, err)
	}
	if value, err := computeSelectionAggregate(visible, []int{0}, "amount", "SUM(amount)"); err != nil || value != 0.0 {
		t.Fatalf("SUM over text = %v, %v; want 0, nil", value, err)
	}
}

// ---------------------------------------------------------------------------
// Batch parsing
// ---------------------------------------------------------------------------

func TestParseBatchCellUpdatesAcceptsBothShapes(t *testing.T) {
	updates, err := parseBatchCellUpdates(map[string]any{
		"rows": []any{
			map[string]any{"row": 0, "values": map[string]any{"qty": 3, "price": 12.5}},
			map[string]any{"row": 1, "values": map[string]any{"qty": 4}},
		},
	})
	if err != nil {
		t.Fatalf("row shape: %v", err)
	}
	// Two columns for row 0 plus one for row 1.
	if len(updates) != 3 {
		t.Fatalf("updates = %d, want 3", len(updates))
	}

	updates, err = parseBatchCellUpdates(map[string]any{
		"updates": []any{
			map[string]any{"row": 2, "column_key": "qty", "value": 5},
		},
	})
	if err != nil {
		t.Fatalf("update shape: %v", err)
	}
	if len(updates) != 1 || updates[0].ColumnKey != "qty" || updates[0].Row == nil || *updates[0].Row != 2 {
		t.Fatalf("updates = %+v", updates)
	}
}

func TestParseBatchCellUpdatesRejectsIncompleteEntries(t *testing.T) {
	if _, err := parseBatchCellUpdates(map[string]any{
		"rows": []any{map[string]any{"row": 0}},
	}); err == nil {
		t.Fatal("expected an error for a row without values")
	}
	if _, err := parseBatchCellUpdates(map[string]any{
		"updates": []any{map[string]any{"row": 0, "column_key": "qty"}},
	}); err == nil {
		t.Fatal("expected an error for an update without a value")
	}
}

func TestParseBatchCellUpdatesIsEmptyWithoutInput(t *testing.T) {
	updates, err := parseBatchCellUpdates(map[string]any{})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(updates) != 0 {
		t.Fatalf("updates = %d, want 0", len(updates))
	}
}

func TestParseFilterConditionsDefaultsAndValidation(t *testing.T) {
	conditions, err := parseFilterConditions(map[string]any{
		"conditions": []any{
			map[string]any{"column_key": "status", "value": "已付款"},
			map[string]any{"column_key": "amount", "op": "GT", "value": 100},
		},
	})
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if conditions[0].Op != "equals" {
		t.Fatalf("default op = %q, want equals", conditions[0].Op)
	}
	if conditions[1].Op != "gt" {
		t.Fatalf("op = %q, want gt (lower-cased)", conditions[1].Op)
	}

	if _, err := parseFilterConditions(map[string]any{
		"conditions": []any{map[string]any{"op": "equals", "value": 1}},
	}); err == nil {
		t.Fatal("expected an error for a condition without a column")
	}
}

func TestBoolArgAcceptsCommonTruthyForms(t *testing.T) {
	cases := map[any]bool{
		true: true, "true": true, "1": true, "是": true,
		false: false, "false": false, "no": false, 1: false,
	}
	for input, want := range cases {
		if got := boolArg(map[string]any{"apply": input}, "apply"); got != want {
			t.Fatalf("boolArg(%#v) = %v, want %v", input, got, want)
		}
	}
	if boolArg(map[string]any{}, "apply") {
		t.Fatal("a missing key must default to false")
	}
}

func TestRecalculateSnapshotFormulasEvaluatesAndDetectsErrors(t *testing.T) {
	config := []byte(`{
		"univerSheetData": {
			"cellData": {
				"0": {"0": {"v": "qty"}, "1": {"v": "price"}, "2": {"v": "subtotal"}, "3": {"v": "ratio"}},
				"1": {"0": {"v": 3, "t": 2}, "1": {"v": 15.5, "t": 2}, "2": {"f": "=A2*B2"}, "3": {"f": "=C2/0"}},
				"2": {"0": {"v": 2, "t": 2}, "1": {"v": 10, "t": 2}, "2": {"f": "=A3*B3"}, "3": {"f": "=C3/A3"}}
			}
		}
	}`)
	columns := []string{"qty", "price", "subtotal", "ratio"}
	recomputed, report, err := RecalculateSnapshotFormulas(config, "报价表", columns, nil, nil)
	if err != nil {
		t.Fatalf("RecalculateSnapshotFormulas() error = %v", err)
	}
	if report.EvaluatedCount != 4 {
		t.Fatalf("EvaluatedCount = %d, want 4", report.EvaluatedCount)
	}
	if recomputed == nil || report.UpdatedCount == 0 {
		t.Fatalf("expected updated cached values in snapshot")
	}
	if len(report.Errors) != 1 || report.Errors[0].Ref != "D2" || report.Errors[0].Error != "#DIV/0!" {
		t.Fatalf("unexpected formula errors: %+v", report.Errors)
	}

	previewCols := []sheetColumnPayload{{Key: "qty"}, {Key: "price"}, {Key: "subtotal"}, {Key: "ratio"}}
	rows, ok := snapshotDataRows(recomputed.config, previewCols)
	if !ok || len(rows) != 2 {
		t.Fatalf("expected 2 snapshot rows, got %d (ok=%v)", len(rows), ok)
	}
	byIdx := map[int]map[string]any{}
	for _, r := range rows {
		byIdx[r.RowIndex] = r.Data
	}
	if byIdx[1]["subtotal"] != 46.5 {
		t.Fatalf("row 1 subtotal = %#v, want 46.5", byIdx[1]["subtotal"])
	}
	if byIdx[2]["subtotal"] != 20.0 || byIdx[2]["ratio"] != 10.0 {
		t.Fatalf("row 2 computed = %+v", byIdx[2])
	}
}

func TestPlanSheetSortWithFormulasTranslatesRowLocalAndRejectsCrossRow(t *testing.T) {
	columns := []sheetColumnPayload{{Key: "qty"}, {Key: "price"}, {Key: "total"}}
	// Safe row-local formulas: =A2*B2 and =A3*B3, plus $-locked =A2*$D$1
	safeSheet := &model.Sheet{
		ID:     1,
		Name:   "明细",
		Config: []byte(`{"univerSheetData":{"cellData":{"1":{"0":{"v":20},"1":{"v":2},"2":{"f":"=A2*$B$1","v":40}},"2":{"0":{"v":5},"1":{"v":3},"2":{"f":"=A3*$B$1","v":15}}}}}`),
	}
	rows := []aiPreviewRow{
		{Row: 0, Data: map[string]any{"qty": 20, "price": 2, "total": 40}},
		{Row: 1, Data: map[string]any{"qty": 5, "price": 3, "total": 15}},
	}
	updates, movedFormulas, err := planSheetSortWithFormulas(safeSheet, rows, rows, columns, 0, 1, "qty", false)
	if err != nil {
		t.Fatalf("expected row-local formulas to sort cleanly, got err=%v", err)
	}
	if movedFormulas != 2 || len(updates) == 0 {
		t.Fatalf("expected translated formula updates, got updates=%d movedFormulas=%d", len(updates), movedFormulas)
	}

	// Unsafe cross-row relative formula (=A1+B3 at row 1 / Excel row 3)
	unsafeSheet := &model.Sheet{
		ID:     1,
		Name:   "明细",
		Config: []byte(`{"univerSheetData":{"cellData":{"1":{"0":{"v":20},"1":{"v":2},"2":{"f":"=A2*B2","v":40}},"2":{"0":{"v":5},"1":{"v":3},"2":{"f":"=C2+A3","v":45}}}}}`),
	}
	if _, _, err := planSheetSortWithFormulas(unsafeSheet, rows, rows, columns, 0, 1, "qty", false); err == nil {
		t.Fatal("expected error when sorting across cross-row relative formula")
	}

	// Unsafe cross-sheet relative formula (Sheet2!A2 without $)
	crossSheet := &model.Sheet{
		ID:     1,
		Name:   "明细",
		Config: []byte(`{"univerSheetData":{"cellData":{"1":{"0":{"v":20},"1":{"v":2},"2":{"f":"=Sheet2!A2","v":10}},"2":{"0":{"v":5},"1":{"v":3},"2":{"v":15}}}}}`),
	}
	if _, _, err := planSheetSortWithFormulas(crossSheet, rows, rows, columns, 0, 1, "qty", false); err == nil {
		t.Fatal("expected error when sorting row referencing cross-sheet relative row without $")
	}
}

func TestEvaluateScriptFormulaExpression(t *testing.T) {
	columns := []sheetColumnPayload{{Key: "qty"}, {Key: "price"}, {Key: "discount"}}
	visible := []map[string]any{
		{"qty": 2, "price": 100.0, "discount": 10.0},
		{"qty": 3, "price": 50.0, "discount": 5.0},
	}
	got, err := evaluateScriptFormulaExpression(visible, []int{0, 1}, columns, "ROUND(SUMPRODUCT({{qty}}, {{price}}) - SUM({{discount}}), 2)")
	if err != nil {
		t.Fatalf("evaluateScriptFormulaExpression() error = %v", err)
	}
	if got != 335.0 {
		t.Fatalf("computed = %#v, want 335.0", got)
	}
	medianGot, err := evaluateScriptFormulaExpression(visible, []int{0, 1}, columns, "MEDIAN({{qty}})")
	if err != nil {
		t.Fatalf("MEDIAN() error = %v", err)
	}
	if medianGot != 2.5 {
		t.Fatalf("median = %#v, want 2.5", medianGot)
	}
	if _, err := evaluateScriptFormulaExpression(visible, []int{0, 1}, columns, "SUM({{missing_col}})"); err == nil {
		t.Fatal("expected error for unknown column")
	}
	if _, err := evaluateScriptFormulaExpression(visible, []int{0, 1}, columns, "UNKNOWN_CUSTOM_FUNC({{qty}})"); err == nil {
		t.Fatal("expected error for unsupported excel formula")
	}
}
