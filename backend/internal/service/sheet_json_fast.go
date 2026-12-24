package service

import (
	"bytes"
	"encoding/json"
	"sort"
)

// splitJSONObjectRaw splits a JSON object's top-level key/value pairs into raw
// sub-slices of data without recursively decoding nested objects/arrays or
// allocating value buffers. Returns ok=false if data is not a well-formed JSON
// object so callers can fall back to encoding/json for error reporting.
func splitJSONObjectRaw(data []byte) (map[string]json.RawMessage, bool) {
	n := len(data)
	i := 0
	for i < n && (data[i] == ' ' || data[i] == '\t' || data[i] == '\n' || data[i] == '\r') {
		i++
	}
	if i >= n || data[i] != '{' {
		return nil, false
	}
	i++
	for i < n && (data[i] == ' ' || data[i] == '\t' || data[i] == '\n' || data[i] == '\r') {
		i++
	}
	if i >= n {
		return nil, false
	}
	if data[i] == '}' {
		i++
		for i < n && (data[i] == ' ' || data[i] == '\t' || data[i] == '\n' || data[i] == '\r') {
			i++
		}
		if i != n {
			return nil, false
		}
		return map[string]json.RawMessage{}, true
	}

	out := make(map[string]json.RawMessage, 16)
	for i < n {
		for i < n && (data[i] == ' ' || data[i] == '\t' || data[i] == '\n' || data[i] == '\r') {
			i++
		}
		if i >= n || data[i] != '"' {
			return nil, false
		}
		keyStart := i
		i++
		hasEscape := false
		for i < n {
			c := data[i]
			if c == '\\' {
				hasEscape = true
				i += 2
				continue
			}
			if c == '"' {
				break
			}
			i++
		}
		if i >= n || data[i] != '"' {
			return nil, false
		}
		var key string
		if !hasEscape {
			key = string(data[keyStart+1 : i])
		} else {
			if err := json.Unmarshal(data[keyStart:i+1], &key); err != nil {
				return nil, false
			}
		}
		i++ // past closing quote

		for i < n && (data[i] == ' ' || data[i] == '\t' || data[i] == '\n' || data[i] == '\r') {
			i++
		}
		if i >= n || data[i] != ':' {
			return nil, false
		}
		i++
		for i < n && (data[i] == ' ' || data[i] == '\t' || data[i] == '\n' || data[i] == '\r') {
			i++
		}
		if i >= n {
			return nil, false
		}

		valStart := i
		switch data[i] {
		case '"':
			i++
			closed := false
			for i < n {
				c := data[i]
				if c == '\\' {
					i += 2
					continue
				}
				if c == '"' {
					i++
					closed = true
					break
				}
				i++
			}
			if !closed {
				return nil, false
			}
		case '{', '[':
			depth := 0
			for i < n {
				switch data[i] {
				case '"':
					i++
					for i < n {
						c := data[i]
						if c == '\\' {
							i += 2
							continue
						}
						if c == '"' {
							break
						}
						i++
					}
					if i >= n {
						return nil, false
					}
				case '{', '[':
					depth++
				case '}', ']':
					depth--
					if depth == 0 {
						i++
						goto valueDone
					}
				}
				i++
			}
			return nil, false
		default:
			for i < n && data[i] != ',' && data[i] != '}' && data[i] != ']' && data[i] != ' ' && data[i] != '\t' && data[i] != '\n' && data[i] != '\r' {
				i++
			}
			if i == valStart {
				return nil, false
			}
		}
	valueDone:
		out[key] = json.RawMessage(data[valStart:i])

		for i < n && (data[i] == ' ' || data[i] == '\t' || data[i] == '\n' || data[i] == '\r') {
			i++
		}
		if i >= n {
			return nil, false
		}
		if data[i] == ',' {
			i++
			continue
		}
		if data[i] == '}' {
			i++
			for i < n && (data[i] == ' ' || data[i] == '\t' || data[i] == '\n' || data[i] == '\r') {
				i++
			}
			return out, i == n
		}
		return nil, false
	}
	return nil, false
}

func isSimpleJSONKey(s string) bool {
	for i := 0; i < len(s); i++ {
		c := s[i]
		if c < 0x20 || c == '"' || c == '\\' || c == '<' || c == '>' || c == '&' || c >= 0x7f {
			return false
		}
	}
	return true
}

// marshalRawObjectMap serializes a map of already-valid json.RawMessage values
// in a single pre-sized buffer allocation, avoiding encoding/json's redundant
// byte-by-byte json.Compact pass across every untouched row/cell on multi-MB
// snapshots.
func marshalRawObjectMap(m map[string]json.RawMessage) ([]byte, error) {
	if len(m) == 0 {
		return []byte("{}"), nil
	}
	total := 2 // '{' + '}'
	for k, v := range m {
		val := bytes.TrimSpace(v)
		if len(val) == 0 {
			total += len(k) + 8 // "k":null,
		} else {
			total += len(k) + len(val) + 4 // "k":v,
		}
	}
	buf := make([]byte, 0, total)
	buf = append(buf, '{')
	first := true
	for k, v := range m {
		if !first {
			buf = append(buf, ',')
		}
		first = false
		if isSimpleJSONKey(k) {
			buf = append(buf, '"')
			buf = append(buf, k...)
			buf = append(buf, '"')
		} else {
			encodedKey, err := json.Marshal(k)
			if err != nil {
				return nil, err
			}
			buf = append(buf, encodedKey...)
		}
		buf = append(buf, ':')
		val := bytes.TrimSpace(v)
		if len(val) == 0 {
			buf = append(buf, "null"...)
		} else {
			buf = append(buf, val...)
		}
	}
	buf = append(buf, '}')
	return buf, nil
}

// marshalRawObjectMapSorted is marshalRawObjectMap with deterministic
// lexicographical key ordering so identical small row maps compare byte-equal.
func marshalRawObjectMapSorted(m map[string]json.RawMessage) ([]byte, error) {
	if len(m) == 0 {
		return []byte("{}"), nil
	}
	keys := make([]string, 0, len(m))
	total := 2
	for k, v := range m {
		keys = append(keys, k)
		val := bytes.TrimSpace(v)
		if len(val) == 0 {
			total += len(k) + 8
		} else {
			total += len(k) + len(val) + 4
		}
	}
	sort.Strings(keys)
	buf := make([]byte, 0, total)
	buf = append(buf, '{')
	for idx, k := range keys {
		if idx > 0 {
			buf = append(buf, ',')
		}
		if isSimpleJSONKey(k) {
			buf = append(buf, '"')
			buf = append(buf, k...)
			buf = append(buf, '"')
		} else {
			encodedKey, err := json.Marshal(k)
			if err != nil {
				return nil, err
			}
			buf = append(buf, encodedKey...)
		}
		buf = append(buf, ':')
		val := bytes.TrimSpace(m[k])
		if len(val) == 0 {
			buf = append(buf, "null"...)
		} else {
			buf = append(buf, val...)
		}
	}
	buf = append(buf, '}')
	return buf, nil
}

// decodeRawCellDataFast extracts univerSheetData.cellData as nested raw JSON
// slices in a single non-allocating scan (one map per row, zero cell copies).
func decodeRawCellDataFast(config json.RawMessage) (map[string]map[string]json.RawMessage, bool) {
	if len(config) == 0 {
		return nil, true
	}
	payload, ok := splitJSONObjectRaw(config)
	if !ok {
		return nil, false
	}
	sheetRaw, hasSheet := payload["univerSheetData"]
	if !hasSheet {
		return nil, true
	}
	sheetTrim := bytes.TrimSpace(sheetRaw)
	if len(sheetTrim) == 0 || bytes.Equal(sheetTrim, []byte("null")) {
		return nil, true
	}
	sheetMap, ok := splitJSONObjectRaw(sheetTrim)
	if !ok {
		return nil, false
	}
	cellRaw, hasCells := sheetMap["cellData"]
	if !hasCells {
		return nil, true
	}
	cellTrim := bytes.TrimSpace(cellRaw)
	if len(cellTrim) == 0 || bytes.Equal(cellTrim, []byte("null")) {
		return nil, true
	}
	rowRawMap, ok := splitJSONObjectRaw(cellTrim)
	if !ok {
		return nil, false
	}
	cells := make(map[string]map[string]json.RawMessage, len(rowRawMap))
	for rowKey, rowVal := range rowRawMap {
		rowMap, rowOK := splitJSONObjectRaw(rowVal)
		if !rowOK {
			return nil, false
		}
		cells[rowKey] = rowMap
	}
	return cells, true
}
