package service

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"

	"yaerp/internal/model"
)

// CellHyperlinkMeta represents a hyperlink stored on a Univer spreadsheet cell
// (either in `cell.p.body.customRanges` or in an `=HYPERLINK(...)` formula).
type CellHyperlinkMeta struct {
	URL     string `json:"url"`
	Text    string `json:"text,omitempty"`
	Tooltip string `json:"tooltip,omitempty"`
}

// CellFormatMeta is a compact, AI-friendly summary of a cell's effective visual
// and numeric formatting resolved from worksheet/row/column/cell styles.
type CellFormatMeta struct {
	NumberFormat        string  `json:"number_format,omitempty"`
	BackgroundColor     string  `json:"background_color,omitempty"`
	TextColor           string  `json:"text_color,omitempty"`
	Bold                bool    `json:"bold,omitempty"`
	Italic              bool    `json:"italic,omitempty"`
	Underline           bool    `json:"underline,omitempty"`
	Strikethrough       bool    `json:"strikethrough,omitempty"`
	FontFamily          string  `json:"font_family,omitempty"`
	FontSize            float64 `json:"font_size,omitempty"`
	HorizontalAlignment string  `json:"horizontal_alignment,omitempty"`
	VerticalAlignment   string  `json:"vertical_alignment,omitempty"`
	Wrap                bool    `json:"wrap,omitempty"`
	BorderColor         string  `json:"border_color,omitempty"`
}

// SnapshotCellMeta captures full metadata for one visible spreadsheet cell.
type SnapshotCellMeta struct {
	Row        int                `json:"row"`
	DisplayRow int                `json:"display_row"`
	ColumnKey  string             `json:"column_key"`
	ColumnName string             `json:"column_name,omitempty"`
	A1         string             `json:"a1"`
	Value      any                `json:"value,omitempty"`
	Formula    string             `json:"formula,omitempty"`
	Hyperlink  *CellHyperlinkMeta `json:"hyperlink,omitempty"`
	Format     *CellFormatMeta    `json:"format,omitempty"`
}

func (f *CellFormatMeta) isEmpty() bool {
	if f == nil {
		return true
	}
	return f.NumberFormat == "" &&
		f.BackgroundColor == "" &&
		f.TextColor == "" &&
		!f.Bold &&
		!f.Italic &&
		!f.Underline &&
		!f.Strikethrough &&
		f.FontFamily == "" &&
		f.FontSize == 0 &&
		f.HorizontalAlignment == "" &&
		f.VerticalAlignment == "" &&
		!f.Wrap &&
		f.BorderColor == ""
}

// compactString renders a short inline hint for prompts, e.g. `numFmt=#,##0.00, bg=#EEF4FA, bold`.
func (f *CellFormatMeta) compactString() string {
	if f.isEmpty() {
		return ""
	}
	parts := make([]string, 0, 6)
	if f.NumberFormat != "" {
		parts = append(parts, "numFmt="+f.NumberFormat)
	}
	if f.BackgroundColor != "" {
		parts = append(parts, "bg="+f.BackgroundColor)
	}
	if f.TextColor != "" {
		parts = append(parts, "color="+f.TextColor)
	}
	if f.Bold {
		parts = append(parts, "bold")
	}
	if f.Italic {
		parts = append(parts, "italic")
	}
	if f.Underline {
		parts = append(parts, "underline")
	}
	if f.Strikethrough {
		parts = append(parts, "strike")
	}
	if f.FontSize > 0 {
		parts = append(parts, fmt.Sprintf("fs=%g", f.FontSize))
	}
	if f.HorizontalAlignment != "" {
		parts = append(parts, "align="+f.HorizontalAlignment)
	}
	if f.Wrap {
		parts = append(parts, "wrap")
	}
	return strings.Join(parts, ",")
}

var excelHyperlinkFormulaPattern = regexp.MustCompile(`(?is)^=\s*HYPERLINK\s*\(\s*"([^"]+)"\s*(?:,\s*"([^"]*)"\s*)?\)$`)

// extractCellHyperlink extracts hyperlink metadata from a Univer cell map (`p.body.customRanges`)
// or an `=HYPERLINK("url", "label")` formula.
func extractCellHyperlink(cellMap map[string]any) *CellHyperlinkMeta {
	if cellMap == nil {
		return nil
	}
	if rawDoc, ok := cellMap["p"]; ok && rawDoc != nil {
		if link := extractRichTextHyperlink(rawDoc); link != nil {
			return link
		}
	}
	if formula, ok := cellMap["f"].(string); ok {
		if matches := excelHyperlinkFormulaPattern.FindStringSubmatch(strings.TrimSpace(formula)); len(matches) >= 2 {
			url := strings.TrimSpace(matches[1])
			label := ""
			if len(matches) >= 3 {
				label = strings.TrimSpace(matches[2])
			}
			if label == "" {
				if v, ok := cellMap["v"].(string); ok && strings.TrimSpace(v) != "" {
					label = strings.TrimSpace(v)
				} else {
					label = url
				}
			}
			if url != "" {
				return &CellHyperlinkMeta{URL: url, Text: label}
			}
		}
	}
	return nil
}

// extractRichTextHyperlink reads the first hyperlink customRange from a Univer `p` document object.
func extractRichTextHyperlink(rawDoc any) *CellHyperlinkMeta {
	doc, ok := rawDoc.(map[string]any)
	if !ok || doc == nil {
		return nil
	}
	body, ok := doc["body"].(map[string]any)
	if !ok || body == nil {
		return nil
	}
	var ranges []map[string]any
	switch typed := body["customRanges"].(type) {
	case []any:
		for _, item := range typed {
			if rng, ok := item.(map[string]any); ok && rng != nil {
				ranges = append(ranges, rng)
			}
		}
	case []map[string]any:
		ranges = typed
	}
	if len(ranges) == 0 {
		return nil
	}
	stream, _ := body["dataStream"].(string)
	plain := strings.TrimRight(stream, "\r\n")
	plainRunes := []rune(plain)

	for _, rng := range ranges {
		if rng == nil {
			continue
		}
		if !isUniverHyperlinkRangeType(rng["rangeType"]) {
			continue
		}
		props, _ := rng["properties"].(map[string]any)
		if props == nil {
			continue
		}
		url := strings.TrimSpace(fmt.Sprint(props["url"]))
		if url == "" || url == "<nil>" {
			continue
		}
		tooltip := ""
		if rawTip, exists := props["tooltip"]; exists && rawTip != nil {
			tooltip = strings.TrimSpace(fmt.Sprint(rawTip))
			if tooltip == "<nil>" {
				tooltip = ""
			}
		}
		text := plain
		if st, stOK := toFloat64(rng["startIndex"]); stOK {
			if ed, edOK := toFloat64(rng["endIndex"]); edOK {
				startIdx := int(st)
				endIdx := int(ed)
				if startIdx >= 0 && endIdx >= startIdx && endIdx < len(plainRunes) {
					if sliced := strings.TrimSpace(string(plainRunes[startIdx : endIdx+1])); sliced != "" {
						text = sliced
					}
				}
			}
		}
		if text == "" {
			text = url
		}
		return &CellHyperlinkMeta{
			URL:     url,
			Text:    text,
			Tooltip: tooltip,
		}
	}
	return nil
}

func isUniverHyperlinkRangeType(raw any) bool {
	switch typed := raw.(type) {
	case float64:
		return int(typed) == 0
	case int:
		return typed == 0
	case int64:
		return typed == 0
	case json.Number:
		v, err := typed.Int64()
		return err == nil && v == 0
	case string:
		upper := strings.ToUpper(strings.TrimSpace(typed))
		return upper == "0" || upper == "HYPERLINK"
	default:
		return false
	}
}

// buildUniverHyperlinkDocument constructs a native Univer 1.6 rich-text cell
// document (`p`) that renders a clickable hyperlink with CustomRangeType.HYPERLINK (0).
func buildUniverHyperlinkDocument(displayText, url, tooltip string) map[string]any {
	url = strings.TrimSpace(url)
	text := strings.TrimSpace(displayText)
	if text == "" {
		text = url
	}
	text = strings.ReplaceAll(text, "\r\n", " ")
	text = strings.ReplaceAll(text, "\r", " ")
	text = strings.ReplaceAll(text, "\n", " ")

	runeLen := utf8.RuneCountInString(text)
	endIndex := runeLen - 1
	if endIndex < 0 {
		endIndex = 0
	}

	props := map[string]any{
		"url": url,
	}
	if tip := strings.TrimSpace(tooltip); tip != "" {
		props["tooltip"] = tip
	}

	return map[string]any{
		"id": "d",
		"body": map[string]any{
			"dataStream": text + "\r\n",
			"textRuns":   []any{},
			"paragraphs": []any{
				map[string]any{
					"startIndex":     runeLen,
					"paragraphId":    "para_" + randomShortID(8),
					"paragraphStyle": map[string]any{"horizontalAlign": 0},
				},
			},
			"customRanges": []any{
				map[string]any{
					"rangeId":    "hl_" + randomShortID(10),
					"rangeType":  0,
					"startIndex": 0,
					"endIndex":   endIndex,
					"properties": props,
				},
			},
		},
		"drawings":      map[string]any{},
		"drawingsOrder": []any{},
		"documentStyle": map[string]any{
			"pageSize":     map[string]any{"width": nil, "height": nil},
			"marginTop":    0,
			"marginBottom": 2,
			"marginLeft":   2,
			"marginRight":  2,
			"renderConfig": map[string]any{
				"centerAngle":             0,
				"vertexAngle":             0,
				"wrapStrategy":            0,
				"verticalAlign":           2,
				"horizontalAlign":         0,
				"zeroWidthParagraphBreak": 1,
			},
		},
	}
}

func randomShortID(byteLen int) string {
	buf := make([]byte, byteLen)
	if _, err := rand.Read(buf); err != nil {
		return "yaerp0001"
	}
	return hex.EncodeToString(buf)
}

func univerStyleToCellFormatMeta(style *univerStyleData) *CellFormatMeta {
	if style == nil {
		return nil
	}
	meta := &CellFormatMeta{}
	if style.N != nil {
		pattern := strings.TrimSpace(style.N.Pattern)
		if pattern != "" && !strings.EqualFold(pattern, "General") {
			meta.NumberFormat = pattern
		}
	}
	if style.Bg != nil && style.Bg.RGB != nil {
		meta.BackgroundColor = strings.TrimSpace(*style.Bg.RGB)
	}
	if style.Cl != nil && style.Cl.RGB != nil {
		meta.TextColor = strings.TrimSpace(*style.Cl.RGB)
	}
	if style.Bl != nil && *style.Bl == 1 {
		meta.Bold = true
	}
	if style.It != nil && *style.It == 1 {
		meta.Italic = true
	}
	if style.Ul != nil && style.Ul.S != nil && *style.Ul.S == 1 {
		meta.Underline = true
	}
	if style.St != nil && style.St.S != nil && *style.St.S == 1 {
		meta.Strikethrough = true
	}
	if style.FF != nil && strings.TrimSpace(*style.FF) != "" {
		meta.FontFamily = strings.TrimSpace(*style.FF)
	}
	if style.FS != nil && *style.FS > 0 {
		meta.FontSize = *style.FS
	}
	if style.Ht != nil {
		switch *style.Ht {
		case 1:
			meta.HorizontalAlignment = "left"
		case 2:
			meta.HorizontalAlignment = "center"
		case 3:
			meta.HorizontalAlignment = "right"
		}
	}
	if style.Vt != nil {
		switch *style.Vt {
		case 1:
			meta.VerticalAlignment = "top"
		case 2:
			meta.VerticalAlignment = "middle"
		case 3:
			meta.VerticalAlignment = "bottom"
		}
	}
	if style.Tb != nil && *style.Tb == 3 {
		meta.Wrap = true
	}
	if style.Bd != nil {
		for _, edge := range []*univerBorderStyleData{style.Bd.T, style.Bd.R, style.Bd.B, style.Bd.L} {
			if edge != nil && edge.CL != nil && edge.CL.RGB != nil && strings.TrimSpace(*edge.CL.RGB) != "" {
				meta.BorderColor = strings.TrimSpace(*edge.CL.RGB)
				break
			}
		}
	}
	if meta.isEmpty() {
		return nil
	}
	return meta
}

// snapshotCellMetaIndex holds parsed cell hyperlinks, styles, and formulas
// keyed by (0-based data row, column key) for fast lookup across AI tools.
type snapshotCellMetaIndex struct {
	Hyperlinks map[int]map[string]*CellHyperlinkMeta
	Formats    map[int]map[string]*CellFormatMeta
	Formulas   map[int]map[string]string
}

func extractSnapshotCellMetaIndex(config json.RawMessage, columns []sheetColumnPayload) *snapshotCellMetaIndex {
	idx := &snapshotCellMetaIndex{
		Hyperlinks: make(map[int]map[string]*CellHyperlinkMeta),
		Formats:    make(map[int]map[string]*CellFormatMeta),
		Formulas:   make(map[int]map[string]string),
	}
	if len(config) == 0 || len(columns) == 0 {
		return idx
	}
	var payload map[string]any
	if err := json.Unmarshal(config, &payload); err != nil {
		return idx
	}
	worksheet, ok := payload["univerSheetData"].(map[string]any)
	if !ok || worksheet == nil {
		return idx
	}
	styles, _ := extractUniverStyleMap(config)
	defaultStyle := worksheet["defaultStyle"]
	rowData, _ := worksheet["rowData"].(map[string]any)
	columnData, _ := worksheet["columnData"].(map[string]any)
	rawCellData, _ := worksheet["cellData"].(map[string]any)
	if len(rawCellData) == 0 {
		return idx
	}

	colIndexToKey := make(map[int]string, len(columns))
	colDefaultStyles := make(map[int]any, len(columns))
	for i, col := range columns {
		colIndexToKey[i] = col.Key
		if colMeta, ok := columnData[strconv.Itoa(i)].(map[string]any); ok {
			colDefaultStyles[i] = colMeta["s"]
		}
	}

	// Collect shared-formula owners so member cells (`si` without `f`) also resolve cleanly.
	type sfOwner struct {
		row, col int
		formula  string
	}
	sharedOwners := map[string]sfOwner{}
	for rowKeyStr, rowVal := range rawCellData {
		wsRow, err := strconv.Atoi(rowKeyStr)
		if err != nil || wsRow < 1 {
			continue
		}
		rowMap, ok := rowVal.(map[string]any)
		if !ok {
			continue
		}
		for colKeyStr, cellVal := range rowMap {
			colIdx, err := strconv.Atoi(colKeyStr)
			if err != nil || colIdx < 0 {
				continue
			}
			cellMap, ok := cellVal.(map[string]any)
			if !ok {
				continue
			}
			si, _ := cellMap["si"].(string)
			f, _ := cellMap["f"].(string)
			if si != "" && strings.HasPrefix(strings.TrimSpace(f), "=") {
				if cur, exists := sharedOwners[si]; !exists || wsRow < cur.row || (wsRow == cur.row && colIdx < cur.col) {
					sharedOwners[si] = sfOwner{row: wsRow, col: colIdx, formula: strings.TrimSpace(f)}
				}
			}
		}
	}

	for rowKeyStr, rowVal := range rawCellData {
		wsRow, err := strconv.Atoi(rowKeyStr)
		if err != nil || wsRow < 1 {
			continue
		}
		dataRow := wsRow - 1
		rowMap, ok := rowVal.(map[string]any)
		if !ok {
			continue
		}
		var rowDefaultStyle any
		if rm, ok := rowData[rowKeyStr].(map[string]any); ok {
			rowDefaultStyle = rm["s"]
		}

		for colKeyStr, cellVal := range rowMap {
			colIdx, err := strconv.Atoi(colKeyStr)
			if err != nil {
				continue
			}
			colKey, ok := colIndexToKey[colIdx]
			if !ok {
				continue
			}
			cellMap, ok := cellVal.(map[string]any)
			if !ok {
				continue
			}

			if link := extractCellHyperlink(cellMap); link != nil {
				if idx.Hyperlinks[dataRow] == nil {
					idx.Hyperlinks[dataRow] = make(map[string]*CellHyperlinkMeta)
				}
				idx.Hyperlinks[dataRow][colKey] = link
			}

			formula, _ := cellMap["f"].(string)
			formula = strings.TrimSpace(formula)
			if formula == "" {
				if si, _ := cellMap["si"].(string); si != "" {
					if owner, exists := sharedOwners[si]; exists {
						formula = moveFormulaRelativeRefs(owner.formula, colIdx-owner.col, wsRow-owner.row)
					}
				}
			}
			if formula != "" {
				if !strings.HasPrefix(formula, "=") {
					formula = "=" + formula
				}
				if idx.Formulas[dataRow] == nil {
					idx.Formulas[dataRow] = make(map[string]string)
				}
				idx.Formulas[dataRow][colKey] = formula
			}

			// Resolve effective cell style (ignoring boilerplate vertical-align-only defaultStyle).
			if cellMap["s"] != nil || rowDefaultStyle != nil || colDefaultStyles[colIdx] != nil {
				composed := composeUniverStyles(styles, defaultStyle, rowDefaultStyle, colDefaultStyles[colIdx], cellMap["s"])
				// Don't report default middle-align alone as a custom format.
				if composed != nil && composed.Vt != nil && *composed.Vt == 2 &&
					composed.N == nil && composed.Bg == nil && composed.Cl == nil &&
					composed.Bl == nil && composed.It == nil && composed.Ul == nil &&
					composed.St == nil && composed.FF == nil && composed.FS == nil &&
					composed.Ht == nil && composed.Tb == nil && composed.Bd == nil {
					composed = nil
				}
				if fmtMeta := univerStyleToCellFormatMeta(composed); fmtMeta != nil {
					if idx.Formats[dataRow] == nil {
						idx.Formats[dataRow] = make(map[string]*CellFormatMeta)
					}
					idx.Formats[dataRow][colKey] = fmtMeta
				}
			}
		}
	}
	return idx
}

func (idx *snapshotCellMetaIndex) hyperlink(row int, colKey string) *CellHyperlinkMeta {
	if idx == nil {
		return nil
	}
	if rowMap := idx.Hyperlinks[row]; rowMap != nil {
		return rowMap[colKey]
	}
	return nil
}

func (idx *snapshotCellMetaIndex) format(row int, colKey string) *CellFormatMeta {
	if idx == nil {
		return nil
	}
	if rowMap := idx.Formats[row]; rowMap != nil {
		return rowMap[colKey]
	}
	return nil
}

func (idx *snapshotCellMetaIndex) formula(row int, colKey string) string {
	if idx == nil {
		return ""
	}
	if rowMap := idx.Formulas[row]; rowMap != nil {
		return rowMap[colKey]
	}
	return ""
}

// ---------------------------------------------------------------------------
// Number format normalization & spurious leading-'=' sanitizer
// ---------------------------------------------------------------------------

// normalizeAgentNumberFormatPattern resolves friendly aliases (such as "cny",
// "usd", "percent", "thousands", "date", "text", "general") and normalizes
// Excel spacing tokens into a clean Univer number-format pattern.
func normalizeAgentNumberFormatPattern(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	switch strings.ToLower(trimmed) {
	case "general", "常规", "默认", "auto":
		return "General"
	case "text", "@", "文本", "纯文本":
		return "@"
	case "integer", "int", "0", "整数":
		return "0"
	case "decimal", "0.00", "两位小数", "小数":
		return "0.00"
	case "number", "thousands", "#,##0.00", "千分位", "数值":
		return "#,##0.00"
	case "cny", "rmb", "人民币", "¥":
		return "¥#,##0.00;-¥#,##0.00"
	case "usd", "美元", "$":
		return "$#,##0.00;-$#,##0.00"
	case "eur", "欧元", "€":
		return "€#,##0.00;-€#,##0.00"
	case "gbp", "英镑", "£":
		return "£#,##0.00;-£#,##0.00"
	case "currency", "货币", "金额":
		return "¥#,##0.00;-¥#,##0.00"
	case "percent", "percentage", "%", "百分比":
		return "0.00%"
	case "date", "日期":
		return "yyyy-MM-dd"
	case "datetime", "日期时间":
		return "yyyy-MM-dd hh:mm"
	case "time", "时间":
		return "hh:mm:ss"
	case "scientific", "科学计数":
		return "0.00E+00"
	default:
		return normalizeExcelNumberFormatPattern(trimmed)
	}
}

func defaultNumberFormatForColumnType(columnType, currencyCode string) string {
	switch strings.ToLower(strings.TrimSpace(columnType)) {
	case "currency":
		switch strings.ToUpper(strings.TrimSpace(currencyCode)) {
		case "USD":
			return "$#,##0.00;-$#,##0.00"
		case "EUR":
			return "€#,##0.00;-€#,##0.00"
		case "GBP":
			return "£#,##0.00;-£#,##0.00"
		default:
			return "¥#,##0.00;-¥#,##0.00"
		}
	case "percentage":
		return "0.00%"
	case "date":
		return "yyyy-MM-dd"
	case "number":
		return "#,##0.00"
	case "text":
		return ""
	default:
		return ""
	}
}

var (
	// Matches spurious `=¥1,234.56`, `=$100.00`, `=1,234.56`, `=45.60%`, `=(123.45)`.
	// None of these are valid Excel formulas; they come from copying formatted numbers
	// or mis-prefixed formula-column workarounds.
	spuriousEqualsFormattedNumPattern = regexp.MustCompile(`^=\s*([-+]?)\s*([¥$€£])?\s*(\(?)\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s*(\)?)\s*(%?)\s*$`)
	// Matches a bare single numeric constant formula like `=1234.56` or `=-42`.
	spuriousEqualsBareNumPattern = regexp.MustCompile(`^=\s*([-+]?(?:\d+(?:\.\d+)?|\.\d+))\s*$`)
	// Matches Excel CSV leading-zero escape like `="00123"`.
	spuriousEqualsQuotedTextPattern = regexp.MustCompile(`^=\s*"([^"]*)"\s*$`)
)

// sanitizeAgentCellValue cleans accidental leading-'=' artifacts on copied or
// formatted numbers before writing into non-formula columns, and extracts any
// inline hyperlink object `{text, url, tooltip}` so callers can store native
// Univer hyperlinks and clean numeric values + inferred number formats.
type sanitizedAgentWrite struct {
	Value        any
	NumberFormat string
	Hyperlink    *CellHyperlinkMeta
	ClearLink    bool
}

func sanitizeAgentCellValue(raw any, isFormulaCol bool) sanitizedAgentWrite {
	// 1. Structured hyperlink object: {"text": "...", "url": "https://...", "tooltip": "..."}
	if obj, ok := raw.(map[string]any); ok {
		url := strings.TrimSpace(firstStringValue(obj, "url", "href", "link", "hyperlink"))
		if url != "" {
			text := strings.TrimSpace(firstStringValue(obj, "text", "label", "title", "value"))
			if text == "" {
				text = url
			}
			tooltip := strings.TrimSpace(firstStringValue(obj, "tooltip"))
			return sanitizedAgentWrite{
				Value:     text,
				Hyperlink: &CellHyperlinkMeta{URL: url, Text: text, Tooltip: tooltip},
			}
		}
		if inner, exists := obj["value"]; exists {
			raw = inner
		}
	}

	str, ok := raw.(string)
	if !ok {
		return sanitizedAgentWrite{Value: raw}
	}
	trimmed := strings.TrimSpace(str)
	if trimmed == "" || !strings.HasPrefix(trimmed, "=") {
		return sanitizedAgentWrite{Value: raw}
	}

	// 2. Spurious `="00123"` (Excel CSV leading-zero escape) -> clean text + `@` format in non-formula columns.
	if !isFormulaCol {
		if m := spuriousEqualsQuotedTextPattern.FindStringSubmatch(trimmed); len(m) == 2 {
			text := m[1]
			nf := ""
			if len(text) > 1 && text[0] == '0' && isAllDigits(text) {
				nf = "@"
			}
			return sanitizedAgentWrite{Value: text, NumberFormat: nf}
		}
	}

	// 3. Spurious formatted number with leading '=': `=¥1,234.56`, `=$100.00`, `=1,234.56`, `=45.60%`.
	if m := spuriousEqualsFormattedNumPattern.FindStringSubmatch(trimmed); len(m) == 8 {
		sign, curr, openP, intPart, fracPart, closeP, pct := m[1], m[2], m[3], m[4], m[5], m[6], m[7]
		hasFormatting := curr != "" || strings.Contains(intPart, ",") || pct != "" || (openP == "(" && closeP == ")")
		// For formatted invalid Excel syntax (`=¥1,234.56`, `=1,234.56`, `=45.6%`) ALWAYS sanitize;
		// for bare `=1234.56` sanitize on non-formula columns so numbers stay numbers, not `=1234.56`.
		if hasFormatting || !isFormulaCol {
			if openP != "" && closeP == "" || openP == "" && closeP != "" {
				return sanitizedAgentWrite{Value: raw}
			}
			cleanNum := strings.ReplaceAll(intPart, ",", "")
			if fracPart != "" {
				cleanNum += "." + fracPart
			}
			parsed, err := strconv.ParseFloat(cleanNum, 64)
			if err == nil {
				if sign == "-" || openP == "(" {
					parsed = -parsed
				}
				nf := ""
				if pct == "%" {
					parsed = parsed / 100.0
					nf = "0.00%"
				} else if curr != "" {
					nf = fmt.Sprintf("%s#,##0.00;-%s#,##0.00", curr, curr)
				} else if strings.Contains(intPart, ",") {
					if fracPart != "" {
						nf = "#,##0.00"
					} else {
						nf = "#,##0"
					}
				}
				return sanitizedAgentWrite{Value: parsed, NumberFormat: nf}
			}
		}
	}

	// 4. Bare numeric constant like `=1234.56` on a non-formula column.
	if !isFormulaCol {
		if m := spuriousEqualsBareNumPattern.FindStringSubmatch(trimmed); len(m) == 2 {
			if parsed, err := strconv.ParseFloat(m[1], 64); err == nil {
				return sanitizedAgentWrite{Value: parsed}
			}
		}
	}

	return sanitizedAgentWrite{Value: raw}
}

func isAllDigits(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

// looksLikeRealFormulaExpression reports whether a formula template actually
// contains a formula (operators, function calls, cell references, or template
// column placeholders) as opposed to a plain number or label accidentally sent
// to run_sheet_formulas.
var formulaExprTokenPattern = regexp.MustCompile(`(\{\{[^}]+\}\}|[A-Za-z_][A-Za-z0-9_.]*\s*\(|\$?[A-Za-z]{1,3}\$?\d+|[+\-*/^&<>=])`)

func looksLikeRealFormulaExpression(raw string) bool {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return false
	}
	body := strings.TrimSpace(strings.TrimPrefix(trimmed, "="))
	if body == "" {
		return false
	}
	// Reject pure numbers (`123`, `-45.6`) or currency strings (`¥1,234.56`) without operators/refs.
	if spuriousEqualsFormattedNumPattern.MatchString("="+body) || spuriousEqualsBareNumPattern.MatchString("="+body) {
		return false
	}
	return formulaExprTokenPattern.MatchString(body)
}

// applySheetCellHyperlinksAndFormats updates Univer snapshot cells' `p` (hyperlinks)
// and `s.n` (number formats) in one clean config save, preserving existing styles
// and ensuring `sheet.Config` stays authoritative.
func (s *SheetService) ApplySnapshotCellExtras(userID, sheetID int64, extras []snapshotCellExtra, action, summary string) (int, error) {
	if len(extras) == 0 {
		return 0, nil
	}
	unlock := s.lockSheetWrite(sheetID)
	defer unlock()
	sheet, err := s.sheetRepo.GetSheet(sheetID)
	if err != nil {
		return 0, err
	}
	columns, err := parseSheetColumns(sheet.Columns)
	if err != nil {
		return 0, err
	}
	rows, err := s.sheetRepo.GetRows(sheetID)
	if err != nil {
		return 0, err
	}
	configPayload, worksheet, cellData, err := ensureAgentWorksheetSnapshot(sheet, columns, rows)
	if err != nil {
		return 0, err
	}
	styles, _ := configPayload["univerStyles"].(map[string]any)

	colIndexByKey := make(map[string]int, len(columns))
	for i, col := range columns {
		colIndexByKey[col.Key] = i
	}

	updated := 0
	for _, extra := range extras {
		colIdx, ok := colIndexByKey[extra.Col]
		if !ok || extra.Row < 0 {
			continue
		}
		wsRow := extra.Row + 1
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

		changed := false
		if extra.Hyperlink != nil {
			text := strings.TrimSpace(extra.Hyperlink.Text)
			if text == "" {
				if v, ok := cell["v"].(string); ok && strings.TrimSpace(v) != "" {
					text = strings.TrimSpace(v)
				} else if existing := extractCellHyperlink(cell); existing != nil && existing.Text != "" {
					text = existing.Text
				} else {
					text = extra.Hyperlink.URL
				}
			}
			cell["p"] = buildUniverHyperlinkDocument(text, extra.Hyperlink.URL, extra.Hyperlink.Tooltip)
			cell["v"] = text
			cell["t"] = 1
			delete(cell, "f")
			delete(cell, "si")
			changed = true
		} else if extra.ClearHyperlink {
			if existing := extractCellHyperlink(cell); existing != nil {
				text := strings.TrimSpace(extra.PlainTextFallback)
				if text == "" {
					text = existing.Text
				}
				delete(cell, "p")
				cell["v"] = text
				cell["t"] = 1
				changed = true
			} else if _, hasP := cell["p"]; hasP {
				text := richTextCellValue(cell["p"])
				delete(cell, "p")
				if text != "" {
					cell["v"] = text
					cell["t"] = 1
				}
				changed = true
			}
		}

		if extra.NumberFormat != "" {
			style := resolveAgentInlineStyle(cell["s"], styles)
			if strings.EqualFold(extra.NumberFormat, "General") {
				delete(style, "n")
			} else {
				style["n"] = map[string]any{"pattern": extra.NumberFormat}
			}
			if len(style) > 0 {
				cell["s"] = style
			} else {
				delete(cell, "s")
			}
			changed = true
		}

		if changed {
			updated++
		}
	}
	if updated == 0 {
		return 0, nil
	}

	worksheet["cellData"] = cellData
	configPayload["univerSheetData"] = worksheet
	nextConfig, err := json.Marshal(configPayload)
	if err != nil {
		return 0, err
	}
	sheet.Config = nextConfig
	if err := s.updateSheetConfigLocked(userID, sheet, action, summary); err != nil {
		return 0, err
	}
	return updated, nil
}

type snapshotCellExtra struct {
	Row               int
	Col               string
	Hyperlink         *CellHyperlinkMeta
	ClearHyperlink    bool
	PlainTextFallback string
	NumberFormat      string
}

// UpdateSheetConfig saves sheet.Config with audit/history logging and broadcasts
// a sheet reload signal so live connected Univer clients pull updated hyperlinks/styles.
func (s *SheetService) UpdateSheetConfig(userID int64, sheet *model.Sheet, action, summary string) error {
	if sheet == nil {
		return fmt.Errorf("sheet is required")
	}
	unlock := s.lockSheetWrite(sheet.ID)
	defer unlock()
	return s.updateSheetConfigLocked(userID, sheet, action, summary)
}

func (s *SheetService) updateSheetConfigLocked(userID int64, sheet *model.Sheet, action, summary string) error {
	if sheet == nil {
		return fmt.Errorf("sheet is required")
	}
	history, err := s.beginHistory(userID, sheet.ID, "ai", action, summary, true)
	if err != nil {
		return err
	}
	if err := s.sheetRepo.UpdateSheet(sheet); err != nil {
		return err
	}
	if err := s.finishHistory(history); err != nil {
		return err
	}
	return nil
}
