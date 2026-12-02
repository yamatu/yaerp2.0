package service

import (
	"bytes"
	"crypto/md5"
	"crypto/rc4"
	"encoding/binary"
	"fmt"
	"io"
	"math"
	"strings"
	"unicode/utf16"

	"github.com/richardlehane/mscfb"
	"github.com/xuri/excelize/v2"
	"golang.org/x/text/encoding"
	"golang.org/x/text/encoding/charmap"
	"golang.org/x/text/encoding/japanese"
	"golang.org/x/text/encoding/korean"
	"golang.org/x/text/encoding/simplifiedchinese"
	"golang.org/x/text/encoding/traditionalchinese"
)

const (
	biffRecEOF        = 0x000A
	biffRecBOF        = 0x0809
	biffRecFilePass   = 0x002F
	biffRecDateMode   = 0x0022
	biffRecCodePage   = 0x0042
	biffRecFormat     = 0x041E
	biffRecFont       = 0x0031
	biffRecXF         = 0x00E0
	biffRecPalette    = 0x0092
	biffRecBoundSheet = 0x0085
	biffRecSST        = 0x00FC
	biffRecContinue   = 0x003C
	biffRecColInfo    = 0x007D
	biffRecRow        = 0x0208
	biffRecMergeCells = 0x00E5
	biffRecNumber     = 0x0203
	biffRecRK         = 0x027E
	biffRecMulRK      = 0x00BD
	biffRecLabelSST   = 0x00FD
	biffRecLabel      = 0x0204
	biffRecRString    = 0x00D6
	biffRecBoolErr    = 0x0205
	biffRecFormula    = 0x0006
	biffRecString     = 0x0207
	biffRecInterface  = 0x00E1
	biffRecUsrExcl    = 0x0194
	biffRecFileLock   = 0x0195
	biffRecRRDInfo    = 0x0196
	biffRecRRDHead    = 0x0138
)

type biffRecord struct {
	typ     uint16
	offset  int
	payload []byte
}

type biffBoundSheet struct {
	offset    uint32
	sheetType byte
	name      string
}

type biffFont struct {
	sizePt  float64
	bold    bool
	italic  bool
	colorIx uint16
	name    string
}

type biffXF struct {
	fontIdx   uint16
	numFmtID  uint16
	hAlign    byte
	vAlign    byte
	wrapText  bool
	fillPat   byte
	fgColorIx uint16
}

type biffRC4Decryptor struct {
	baseKey []byte
	block   uint32
	pos     uint32
	cipher  *rc4.Cipher
}

func newBIFFRC4Decryptor(baseKey []byte) *biffRC4Decryptor {
	d := &biffRC4Decryptor{baseKey: append([]byte(nil), baseKey...), block: ^uint32(0)}
	d.rekey(0)
	return d
}

func (d *biffRC4Decryptor) rekey(block uint32) {
	if d.block == block && d.cipher != nil {
		return
	}
	var blockLE [4]byte
	binary.LittleEndian.PutUint32(blockLE[:], block)
	h := md5.New()
	_, _ = h.Write(d.baseKey)
	_, _ = h.Write(blockLE[:])
	key := h.Sum(nil)
	cipher, err := rc4.NewCipher(key)
	if err == nil {
		d.cipher = cipher
		d.block = block
	}
}

func (d *biffRC4Decryptor) advanceAndDecrypt(recType uint16, buf []byte) []byte {
	out := make([]byte, len(buf))
	copy(out, buf)
	switch recType {
	case biffRecBOF, 0x0009, 0x0209, 0x0409, biffRecFilePass, biffRecEOF,
		biffRecInterface, biffRecUsrExcl, biffRecFileLock, biffRecRRDInfo, biffRecRRDHead:
		d.skip(len(out))
		return out
	case biffRecBoundSheet:
		if len(out) <= 4 {
			d.skip(len(out))
			return out
		}
		d.skip(4)
		d.decryptInPlace(out[4:])
		return out
	default:
		d.decryptInPlace(out)
		return out
	}
}

func (d *biffRC4Decryptor) skip(n int) {
	if n <= 0 {
		return
	}
	scratch := make([]byte, n)
	d.decryptInPlace(scratch)
}

func (d *biffRC4Decryptor) decryptInPlace(buf []byte) {
	for i := 0; i < len(buf); {
		block := d.pos / 1024
		if block != d.block {
			d.rekey(block)
		}
		remainInBlock := int(1024 - (d.pos % 1024))
		chunk := len(buf) - i
		if chunk > remainInBlock {
			chunk = remainInBlock
		}
		if d.cipher != nil {
			d.cipher.XORKeyStream(buf[i:i+chunk], buf[i:i+chunk])
		}
		d.pos += uint32(chunk)
		i += chunk
	}
}

func setupBIFF8FilePassDecryptor(payload []byte, password string) (*biffRC4Decryptor, error) {
	if len(payload) < 2 {
		return nil, fmt.Errorf("加密头无效，无法解析 .xls 文件")
	}
	encType := binary.LittleEndian.Uint16(payload[:2])
	if password == "" {
		return nil, fmt.Errorf("%w", ErrExcelPasswordRequired)
	}
	if encType == 0x0000 {
		return nil, fmt.Errorf("%w（此 .xls 使用早期 XOR 加密，请先在 Excel 中另存为 .xlsx 后导入）", ErrExcelPasswordIncorrect)
	}
	if encType != 0x0001 || len(payload) < 6 {
		return nil, fmt.Errorf("不支持的 .xls 加密格式")
	}

	vMajor := binary.LittleEndian.Uint16(payload[2:4])
	vMinor := binary.LittleEndian.Uint16(payload[4:6])
	if vMajor != 1 || vMinor != 1 || len(payload) < 54 {
		return nil, fmt.Errorf("%w（此 .xls 使用 CryptoAPI 加密，请先在桌面上传或另存为 .xlsx 后导入）", ErrExcelPasswordIncorrect)
	}

	salt := payload[6:22]
	encryptedVerifier := payload[22:38]
	encryptedVerifierHash := payload[38:54]

	utf16Pass := encodeUTF16LE(password)
	h0 := md5.Sum(utf16Pass)
	pwKey := make([]byte, 0, 16*(5+16))
	for i := 0; i < 16; i++ {
		pwKey = append(pwKey, h0[:5]...)
		pwKey = append(pwKey, salt...)
	}
	baseDigest := md5.Sum(pwKey)
	baseKey := baseDigest[:5]

	var zeroBlock [4]byte
	verifyHashInput := md5.New()
	_, _ = verifyHashInput.Write(baseKey)
	_, _ = verifyHashInput.Write(zeroBlock[:])
	cipher, err := rc4.NewCipher(verifyHashInput.Sum(nil))
	if err != nil {
		return nil, fmt.Errorf("初始化 .xls 解密器失败: %w", err)
	}

	verifier := make([]byte, 16)
	verifierHash := make([]byte, 16)
	cipher.XORKeyStream(verifier, encryptedVerifier)
	cipher.XORKeyStream(verifierHash, encryptedVerifierHash)
	expectedHash := md5.Sum(verifier)
	if !bytes.Equal(expectedHash[:], verifierHash) {
		return nil, fmt.Errorf("%w", ErrExcelPasswordIncorrect)
	}

	return newBIFFRC4Decryptor(baseKey), nil
}

func encodeUTF16LE(s string) []byte {
	encoded := utf16.Encode([]rune(s))
	buf := make([]byte, len(encoded)*2)
	for i, v := range encoded {
		binary.LittleEndian.PutUint16(buf[i*2:i*2+2], v)
	}
	return buf
}

func convertLegacyXLSToExcelize(data []byte, password string) (*excelize.File, error) {
	if len(data) < 8 || !bytes.Equal(data[:8], []byte{0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1}) {
		return nil, fmt.Errorf("无效的 .xls 二进制文件，请确认文件未损坏")
	}

	doc, err := mscfb.New(bytes.NewReader(data))
	if err != nil {
		return nil, fmt.Errorf("解析 .xls 复合文档失败: %w", err)
	}

	var workbookBytes []byte
	var bookBytes []byte
	for entry, nextErr := doc.Next(); nextErr == nil; entry, nextErr = doc.Next() {
		name := strings.ToLower(strings.TrimSpace(entry.Name))
		switch name {
		case "workbook":
			workbookBytes, err = io.ReadAll(doc)
			if err != nil {
				return nil, fmt.Errorf("读取 .xls Workbook 流失败: %w", err)
			}
		case "book":
			if len(workbookBytes) == 0 {
				bookBytes, err = io.ReadAll(doc)
				if err != nil {
					return nil, fmt.Errorf("读取 .xls Book 流失败: %w", err)
				}
			}
		}
		if len(workbookBytes) > 0 {
			break
		}
	}

	stream := workbookBytes
	if len(stream) == 0 {
		stream = bookBytes
	}
	if len(stream) < 4 {
		return nil, fmt.Errorf(".xls 文件缺少 Workbook 工作簿数据")
	}

	return parseBIFFStreamToExcelize(stream, password)
}

func readAllBIFFRecords(stream []byte, password string) ([]biffRecord, map[int]int, uint16, error) {
	records := make([]biffRecord, 0, 256)
	offsetToIdx := make(map[int]int, 256)
	var biffVersion uint16 = 0x0600
	var decryptor *biffRC4Decryptor

	offset := 0
	for offset+4 <= len(stream) {
		recType := binary.LittleEndian.Uint16(stream[offset : offset+2])
		recLen := int(binary.LittleEndian.Uint16(stream[offset+2 : offset+4]))
		if offset+4+recLen > len(stream) {
			break
		}
		rawPayload := stream[offset+4 : offset+4+recLen]
		payload := rawPayload

		if recType == biffRecBOF && len(rawPayload) >= 2 && offset == 0 {
			biffVersion = binary.LittleEndian.Uint16(rawPayload[:2])
		}
		if recType == biffRecFilePass && decryptor == nil {
			var err error
			decryptor, err = setupBIFF8FilePassDecryptor(rawPayload, password)
			if err != nil {
				return nil, nil, biffVersion, err
			}
			// Advance RC4 stream position across unencrypted BOF and FilePass payloads.
			for _, prior := range records {
				decryptor.skip(len(prior.payload))
			}
			decryptor.skip(len(rawPayload))
		} else if decryptor != nil {
			payload = decryptor.advanceAndDecrypt(recType, rawPayload)
		}

		offsetToIdx[offset] = len(records)
		records = append(records, biffRecord{
			typ:     recType,
			offset:  offset,
			payload: payload,
		})
		offset += 4 + recLen
	}

	return records, offsetToIdx, biffVersion, nil
}

func parseBIFFStreamToExcelize(stream []byte, password string) (*excelize.File, error) {
	records, offsetToIdx, biffVersion, err := readAllBIFFRecords(stream, password)
	if err != nil {
		return nil, err
	}
	if len(records) == 0 {
		return nil, fmt.Errorf(".xls 工作簿内容为空")
	}

	codepage := uint16(1252)
	date1904 := false
	formats := make(map[uint16]string)
	fonts := make([]biffFont, 0, 16)
	xfs := make([]biffXF, 0, 32)
	palette := defaultBIFFPalette()
	boundSheets := make([]biffBoundSheet, 0, 8)
	var sst []string

	for i := 0; i < len(records); i++ {
		rec := records[i]
		if rec.typ == biffRecEOF {
			break
		}
		switch rec.typ {
		case biffRecDateMode:
			if len(rec.payload) >= 2 {
				date1904 = binary.LittleEndian.Uint16(rec.payload[:2]) == 1
			}
		case biffRecCodePage:
			if len(rec.payload) >= 2 {
				codepage = binary.LittleEndian.Uint16(rec.payload[:2])
			}
		case biffRecFormat:
			if fmtID, fmtStr, ok := parseBIFFFormatRecord(rec.payload, biffVersion, codepage); ok {
				formats[fmtID] = fmtStr
			}
		case biffRecFont:
			fonts = append(fonts, parseBIFFFontRecord(rec.payload, biffVersion, codepage))
		case biffRecXF:
			xfs = append(xfs, parseBIFFXFRecord(rec.payload, biffVersion))
		case biffRecPalette:
			parseBIFFPaletteRecord(rec.payload, palette)
		case biffRecBoundSheet:
			if sheet, ok := parseBIFFBoundSheetRecord(rec.payload, biffVersion, codepage); ok {
				boundSheets = append(boundSheets, sheet)
			}
		case biffRecSST:
			chunks := [][]byte{rec.payload}
			for i+1 < len(records) && records[i+1].typ == biffRecContinue {
				i++
				chunks = append(chunks, records[i].payload)
			}
			sst = parseBIFFSST(chunks)
		}
	}

	xlsx := excelize.NewFile()
	if date1904 {
		truth := true
		_ = xlsx.SetWorkbookProps(&excelize.WorkbookPropsOptions{Date1904: &truth})
	}

	styleCache := make(map[uint16]int)
	usedSheetNames := make(map[string]bool)
	importedCount := 0

	for _, sheetMeta := range boundSheets {
		if sheetMeta.sheetType != 0x00 {
			continue
		}
		startIdx, ok := offsetToIdx[int(sheetMeta.offset)]
		if !ok {
			continue
		}

		sheetName := resolveUniqueXLSSheetName(sheetMeta.name, importedCount+1, usedSheetNames)
		if importedCount == 0 {
			if err := xlsx.SetSheetName("Sheet1", sheetName); err != nil {
				_, _ = xlsx.NewSheet(sheetName)
			}
		} else {
			_, _ = xlsx.NewSheet(sheetName)
		}
		importedCount++

		populateXLSWorksheet(xlsx, sheetName, records[startIdx:], biffVersion, codepage, sst, xfs, fonts, formats, palette, styleCache)
	}

	if importedCount == 0 {
		// Fallback for streams whose BOUNDSHEET offsets point outside the read stream.
		for i := 1; i < len(records); i++ {
			if records[i].typ == biffRecBOF && len(records[i].payload) >= 4 && binary.LittleEndian.Uint16(records[i].payload[2:4]) == 0x0010 {
				populateXLSWorksheet(xlsx, "Sheet1", records[i:], biffVersion, codepage, sst, xfs, fonts, formats, palette, styleCache)
				importedCount = 1
				break
			}
		}
	}

	if importedCount == 0 {
		_ = xlsx.Close()
		return nil, fmt.Errorf(".xls 文件中未找到可导入的工作表")
	}

	xlsx.SetActiveSheet(0)
	return xlsx, nil
}

func resolveUniqueXLSSheetName(raw string, index int, used map[string]bool) string {
	base := strings.TrimSpace(raw)
	if base == "" {
		base = fmt.Sprintf("Sheet%d", index)
	}
	replacer := strings.NewReplacer(":", "_", "\\", "_", "/", "_", "?", "_", "*", "_", "[", "(", "]", ")")
	base = replacer.Replace(base)
	runes := []rune(base)
	if len(runes) > 31 {
		base = string(runes[:31])
	}
	candidate := base
	suffix := 2
	for used[strings.ToLower(candidate)] {
		suffixText := fmt.Sprintf(" (%d)", suffix)
		maxRunes := 31 - len([]rune(suffixText))
		prefixRunes := []rune(base)
		if len(prefixRunes) > maxRunes {
			prefixRunes = prefixRunes[:maxRunes]
		}
		candidate = string(prefixRunes) + suffixText
		suffix++
	}
	used[strings.ToLower(candidate)] = true
	return candidate
}

func populateXLSWorksheet(
	xlsx *excelize.File,
	sheetName string,
	records []biffRecord,
	biffVersion uint16,
	codepage uint16,
	sst []string,
	xfs []biffXF,
	fonts []biffFont,
	formats map[uint16]string,
	palette []string,
	styleCache map[uint16]int,
) {
	pendingFormulaCell := ""
	pendingFormulaXF := uint16(0)

	applyCellStyle := func(cell string, xfIdx uint16) {
		if int(xfIdx) >= len(xfs) {
			return
		}
		styleID, ok := styleCache[xfIdx]
		if !ok {
			styleID = buildExcelizeStyleForBIFFXF(xlsx, xfs[xfIdx], fonts, formats, palette)
			styleCache[xfIdx] = styleID
		}
		if styleID > 0 {
			_ = xlsx.SetCellStyle(sheetName, cell, cell, styleID)
		}
	}

	for i, rec := range records {
		if i > 0 && rec.typ == biffRecBOF {
			break
		}
		if rec.typ == biffRecEOF {
			break
		}

		if rec.typ != biffRecString {
			pendingFormulaCell = ""
		}

		switch rec.typ {
		case biffRecColInfo:
			if len(rec.payload) >= 6 {
				cFirst := int(binary.LittleEndian.Uint16(rec.payload[0:2]))
				cLast := int(binary.LittleEndian.Uint16(rec.payload[2:4]))
				widthUnits := binary.LittleEndian.Uint16(rec.payload[4:6])
				if cFirst >= 0 && cLast >= cFirst && widthUnits > 0 {
					startCol, err1 := excelize.ColumnNumberToName(cFirst + 1)
					endCol, err2 := excelize.ColumnNumberToName(cLast + 1)
					if err1 == nil && err2 == nil {
						width := float64(widthUnits) / 256.0
						if width > 0 {
							_ = xlsx.SetColWidth(sheetName, startCol, endCol, width)
						}
					}
				}
			}

		case biffRecRow:
			if len(rec.payload) >= 14 {
				row := int(binary.LittleEndian.Uint16(rec.payload[0:2]))
				rawHeight := binary.LittleEndian.Uint16(rec.payload[6:8])
				flags := binary.LittleEndian.Uint16(rec.payload[12:14])
				unsynced := (flags & 0x0040) != 0
				zeroHeight := (flags & 0x0020) != 0
				heightPt := float64(rawHeight&0x7FFF) / 20.0
				if zeroHeight {
					_ = xlsx.SetRowVisible(sheetName, row+1, false)
				} else if unsynced && heightPt > 0 {
					_ = xlsx.SetRowHeight(sheetName, row+1, heightPt)
				}
			}

		case biffRecMergeCells:
			if len(rec.payload) >= 2 {
				count := int(binary.LittleEndian.Uint16(rec.payload[0:2]))
				for m := 0; m < count && 2+(m+1)*8 <= len(rec.payload); m++ {
					entry := rec.payload[2+m*8 : 2+(m+1)*8]
					r1 := int(binary.LittleEndian.Uint16(entry[0:2]))
					r2 := int(binary.LittleEndian.Uint16(entry[2:4]))
					c1 := int(binary.LittleEndian.Uint16(entry[4:6]))
					c2 := int(binary.LittleEndian.Uint16(entry[6:8]))
					if topLeft, err1 := excelize.CoordinatesToCellName(c1+1, r1+1); err1 == nil {
						if bottomRight, err2 := excelize.CoordinatesToCellName(c2+1, r2+1); err2 == nil {
							_ = xlsx.MergeCell(sheetName, topLeft, bottomRight)
						}
					}
				}
			}

		case biffRecNumber:
			if len(rec.payload) >= 14 {
				row := int(binary.LittleEndian.Uint16(rec.payload[0:2]))
				col := int(binary.LittleEndian.Uint16(rec.payload[2:4]))
				xf := binary.LittleEndian.Uint16(rec.payload[4:6])
				val := math.Float64frombits(binary.LittleEndian.Uint64(rec.payload[6:14]))
				if cell, err := excelize.CoordinatesToCellName(col+1, row+1); err == nil {
					_ = xlsx.SetCellFloat(sheetName, cell, val, -1, 64)
					applyCellStyle(cell, xf)
				}
			}

		case biffRecRK:
			if len(rec.payload) >= 10 {
				row := int(binary.LittleEndian.Uint16(rec.payload[0:2]))
				col := int(binary.LittleEndian.Uint16(rec.payload[2:4]))
				xf := binary.LittleEndian.Uint16(rec.payload[4:6])
				rk := binary.LittleEndian.Uint32(rec.payload[6:10])
				if cell, err := excelize.CoordinatesToCellName(col+1, row+1); err == nil {
					setExcelizeRKCellValue(xlsx, sheetName, cell, rk)
					applyCellStyle(cell, xf)
				}
			}

		case biffRecMulRK:
			if len(rec.payload) >= 6 {
				row := int(binary.LittleEndian.Uint16(rec.payload[0:2]))
				colFirst := int(binary.LittleEndian.Uint16(rec.payload[2:4]))
				entryCount := (len(rec.payload) - 6) / 6
				for k := 0; k < entryCount; k++ {
					entry := rec.payload[4+k*6 : 4+(k+1)*6]
					xf := binary.LittleEndian.Uint16(entry[0:2])
					rk := binary.LittleEndian.Uint32(entry[2:6])
					if cell, err := excelize.CoordinatesToCellName(colFirst+k+1, row+1); err == nil {
						setExcelizeRKCellValue(xlsx, sheetName, cell, rk)
						applyCellStyle(cell, xf)
					}
				}
			}

		case biffRecLabelSST:
			if len(rec.payload) >= 10 {
				row := int(binary.LittleEndian.Uint16(rec.payload[0:2]))
				col := int(binary.LittleEndian.Uint16(rec.payload[2:4]))
				xf := binary.LittleEndian.Uint16(rec.payload[4:6])
				sstIdx := int(binary.LittleEndian.Uint32(rec.payload[6:10]))
				if sstIdx >= 0 && sstIdx < len(sst) {
					if cell, err := excelize.CoordinatesToCellName(col+1, row+1); err == nil {
						_ = xlsx.SetCellStr(sheetName, cell, sst[sstIdx])
						applyCellStyle(cell, xf)
					}
				}
			}

		case biffRecLabel, biffRecRString:
			if len(rec.payload) >= 8 {
				row := int(binary.LittleEndian.Uint16(rec.payload[0:2]))
				col := int(binary.LittleEndian.Uint16(rec.payload[2:4]))
				xf := binary.LittleEndian.Uint16(rec.payload[4:6])
				text, _ := readBIFFUnicodeString16(rec.payload[6:], biffVersion, codepage)
				if cell, err := excelize.CoordinatesToCellName(col+1, row+1); err == nil {
					_ = xlsx.SetCellStr(sheetName, cell, text)
					applyCellStyle(cell, xf)
				}
			}

		case biffRecBoolErr:
			if len(rec.payload) >= 8 {
				row := int(binary.LittleEndian.Uint16(rec.payload[0:2]))
				col := int(binary.LittleEndian.Uint16(rec.payload[2:4]))
				xf := binary.LittleEndian.Uint16(rec.payload[4:6])
				val := rec.payload[6]
				isErr := rec.payload[7] != 0
				if cell, err := excelize.CoordinatesToCellName(col+1, row+1); err == nil {
					if isErr {
						_ = xlsx.SetCellStr(sheetName, cell, biffErrorCodeString(val))
					} else {
						_ = xlsx.SetCellBool(sheetName, cell, val != 0)
					}
					applyCellStyle(cell, xf)
				}
			}

		case biffRecFormula:
			if len(rec.payload) >= 14 {
				row := int(binary.LittleEndian.Uint16(rec.payload[0:2]))
				col := int(binary.LittleEndian.Uint16(rec.payload[2:4]))
				xf := binary.LittleEndian.Uint16(rec.payload[4:6])
				result := rec.payload[6:14]
				if cell, err := excelize.CoordinatesToCellName(col+1, row+1); err == nil {
					if result[6] == 0xFF && result[7] == 0xFF {
						switch result[0] {
						case 0x00:
							pendingFormulaCell = cell
							pendingFormulaXF = xf
						case 0x01:
							_ = xlsx.SetCellBool(sheetName, cell, result[2] != 0)
							applyCellStyle(cell, xf)
						case 0x02:
							_ = xlsx.SetCellStr(sheetName, cell, biffErrorCodeString(result[2]))
							applyCellStyle(cell, xf)
						default:
							applyCellStyle(cell, xf)
						}
					} else {
						val := math.Float64frombits(binary.LittleEndian.Uint64(result))
						_ = xlsx.SetCellFloat(sheetName, cell, val, -1, 64)
						applyCellStyle(cell, xf)
					}
				}
			}

		case biffRecString:
			if pendingFormulaCell != "" {
				text, _ := readBIFFUnicodeString16(rec.payload, biffVersion, codepage)
				_ = xlsx.SetCellStr(sheetName, pendingFormulaCell, text)
				applyCellStyle(pendingFormulaCell, pendingFormulaXF)
				pendingFormulaCell = ""
			}
		}
	}
}

func setExcelizeRKCellValue(xlsx *excelize.File, sheetName, cell string, rk uint32) {
	isInt := (rk & 0x02) != 0
	div100 := (rk & 0x01) != 0
	if isInt {
		intVal := int64(int32(rk) >> 2)
		if div100 {
			_ = xlsx.SetCellFloat(sheetName, cell, float64(intVal)/100.0, -1, 64)
			return
		}
		_ = xlsx.SetCellInt(sheetName, cell, int(intVal))
		return
	}
	bits := uint64(rk&^uint32(3)) << 32
	val := math.Float64frombits(bits)
	if div100 {
		val /= 100.0
	}
	_ = xlsx.SetCellFloat(sheetName, cell, val, -1, 64)
}

func biffErrorCodeString(code byte) string {
	switch code {
	case 0x00:
		return "#NULL!"
	case 0x07:
		return "#DIV/0!"
	case 0x0F:
		return "#VALUE!"
	case 0x17:
		return "#REF!"
	case 0x1D:
		return "#NAME?"
	case 0x24:
		return "#NUM!"
	case 0x2A:
		return "#N/A"
	default:
		return "#VALUE!"
	}
}

func parseBIFFFormatRecord(payload []byte, biffVersion, codepage uint16) (uint16, string, bool) {
	if len(payload) < 4 {
		return 0, "", false
	}
	fmtID := binary.LittleEndian.Uint16(payload[0:2])
	var text string
	if biffVersion < 0x0600 {
		strLen := int(payload[2])
		if 3+strLen <= len(payload) {
			text = decodeBIFFCodepageBytes(payload[3:3+strLen], codepage)
		}
	} else {
		text, _ = readBIFFUnicodeString16(payload[2:], biffVersion, codepage)
	}
	return fmtID, text, text != ""
}

func parseBIFFFontRecord(payload []byte, biffVersion, codepage uint16) biffFont {
	font := biffFont{sizePt: 11}
	if len(payload) < 16 {
		return font
	}
	heightTwips := binary.LittleEndian.Uint16(payload[0:2])
	if heightTwips > 0 {
		font.sizePt = float64(heightTwips) / 20.0
	}
	attrs := binary.LittleEndian.Uint16(payload[2:4])
	font.italic = (attrs & 0x0002) != 0
	font.colorIx = binary.LittleEndian.Uint16(payload[4:6])
	weight := binary.LittleEndian.Uint16(payload[6:8])
	font.bold = weight >= 700
	font.name, _ = readBIFFUnicodeString8(payload[14:], biffVersion, codepage)
	return font
}

func parseBIFFXFRecord(payload []byte, biffVersion uint16) biffXF {
	xf := biffXF{}
	if len(payload) < 10 {
		return xf
	}
	xf.fontIdx = binary.LittleEndian.Uint16(payload[0:2])
	xf.numFmtID = binary.LittleEndian.Uint16(payload[2:4])
	if biffVersion >= 0x0600 && len(payload) >= 20 {
		alignFlags := payload[6]
		xf.hAlign = alignFlags & 0x07
		xf.wrapText = (alignFlags & 0x08) != 0
		xf.vAlign = (alignFlags >> 4) & 0x07
		fillPat := (binary.LittleEndian.Uint32(payload[14:18]) >> 26) & 0x3F
		xf.fillPat = byte(fillPat)
		xf.fgColorIx = binary.LittleEndian.Uint16(payload[18:20]) & 0x007F
	}
	return xf
}

func parseBIFFBoundSheetRecord(payload []byte, biffVersion, codepage uint16) (biffBoundSheet, bool) {
	if len(payload) < 8 {
		return biffBoundSheet{}, false
	}
	sheet := biffBoundSheet{
		offset:    binary.LittleEndian.Uint32(payload[0:4]),
		sheetType: payload[5],
	}
	sheet.name, _ = readBIFFUnicodeString8(payload[6:], biffVersion, codepage)
	return sheet, true
}

func buildExcelizeStyleForBIFFXF(xlsx *excelize.File, xf biffXF, fonts []biffFont, formats map[uint16]string, palette []string) int {
	style := &excelize.Style{}
	hasStyle := false

	if customFmt, ok := formats[xf.numFmtID]; ok && customFmt != "" && strings.ToLower(customFmt) != "general" {
		cleaned := customFmt
		style.CustomNumFmt = &cleaned
		hasStyle = true
	} else if xf.numFmtID > 0 && xf.numFmtID < 164 {
		style.NumFmt = int(xf.numFmtID)
		hasStyle = true
	}

	fontIdx := int(xf.fontIdx)
	if fontIdx > 4 {
		// BIFF reserves font slot 4 without writing a FONT record for it.
		fontIdx--
	}
	if fontIdx >= 0 && fontIdx < len(fonts) {
		f := fonts[fontIdx]
		if f.bold || f.italic || (f.sizePt > 0 && f.sizePt != 11) || (f.colorIx < uint16(len(palette)) && f.colorIx >= 8) {
			ef := &excelize.Font{
				Bold:   f.bold,
				Italic: f.italic,
				Size:   f.sizePt,
				Family: f.name,
			}
			if hex := resolveBIFFPaletteHex(palette, f.colorIx); hex != "" && hex != "000000" {
				ef.Color = hex
			}
			style.Font = ef
			hasStyle = true
		}
	}

	if xf.fillPat == 1 {
		if hex := resolveBIFFPaletteHex(palette, xf.fgColorIx); hex != "" {
			style.Fill = excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{hex}}
			hasStyle = true
		}
	}

	hAlignName := ""
	switch xf.hAlign {
	case 1:
		hAlignName = "left"
	case 2, 6:
		hAlignName = "center"
	case 3:
		hAlignName = "right"
	case 4:
		hAlignName = "fill"
	case 5:
		hAlignName = "justify"
	}
	vAlignName := ""
	switch xf.vAlign {
	case 0:
		vAlignName = "top"
	case 1:
		vAlignName = "center"
	case 2:
		vAlignName = "bottom"
	}
	if hAlignName != "" || vAlignName != "" || xf.wrapText {
		style.Alignment = &excelize.Alignment{
			Horizontal: hAlignName,
			Vertical:   vAlignName,
			WrapText:   xf.wrapText,
		}
		hasStyle = true
	}

	if !hasStyle {
		return 0
	}
	styleID, err := xlsx.NewStyle(style)
	if err != nil {
		return 0
	}
	return styleID
}

func resolveBIFFPaletteHex(palette []string, idx uint16) string {
	switch {
	case idx == 0 || idx == 0x7FFF || idx == 64 || idx == 65:
		return ""
	case idx < 8:
		return defaultBIFFPalette()[idx]
	case int(idx) < len(palette):
		return palette[idx]
	default:
		return ""
	}
}

func parseBIFFPaletteRecord(payload []byte, palette []string) {
	if len(payload) < 2 {
		return
	}
	count := int(binary.LittleEndian.Uint16(payload[0:2]))
	for i := 0; i < count && 2+(i+1)*4 <= len(payload); i++ {
		idx := 8 + i
		if idx >= len(palette) {
			break
		}
		r := payload[2+i*4]
		g := payload[2+i*4+1]
		b := payload[2+i*4+2]
		palette[idx] = fmt.Sprintf("%02X%02X%02X", r, g, b)
	}
}

func defaultBIFFPalette() []string {
	palette := make([]string, 64)
	base := []string{
		"000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF",
		"000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF",
		"800000", "008000", "000080", "808000", "800080", "008080", "C0C0C0", "808080",
		"9999FF", "993366", "FFFFCC", "CCFFFF", "660066", "FF8080", "0066CC", "CCCCFF",
		"000080", "FF00FF", "FFFF00", "00FFFF", "800080", "800000", "008080", "0000FF",
		"00CCFF", "CCFFFF", "CCFFCC", "FFFF99", "99CCFF", "FF99CC", "CC99FF", "FFCC99",
		"3366FF", "33CCCC", "99CC00", "FFCC00", "FF9900", "FF6600", "666699", "969696",
		"003366", "339966", "003300", "333300", "993300", "993366", "333399", "333333",
	}
	copy(palette, base)
	return palette
}

type biffSSTCursor struct {
	chunks [][]byte
	chunk  int
	pos    int
}

func (c *biffSSTCursor) readByte() (byte, bool) {
	for c.chunk < len(c.chunks) && c.pos >= len(c.chunks[c.chunk]) {
		c.chunk++
		c.pos = 0
	}
	if c.chunk >= len(c.chunks) {
		return 0, false
	}
	b := c.chunks[c.chunk][c.pos]
	c.pos++
	return b, true
}

func (c *biffSSTCursor) readUint16() (uint16, bool) {
	b0, ok0 := c.readByte()
	b1, ok1 := c.readByte()
	if !ok0 || !ok1 {
		return 0, false
	}
	return uint16(b0) | uint16(b1)<<8, true
}

func (c *biffSSTCursor) readUint32() (uint32, bool) {
	lo, ok0 := c.readUint16()
	hi, ok1 := c.readUint16()
	if !ok0 || !ok1 {
		return 0, false
	}
	return uint32(lo) | uint32(hi)<<16, true
}

func (c *biffSSTCursor) skipBytes(n int) {
	for n > 0 && c.chunk < len(c.chunks) {
		avail := len(c.chunks[c.chunk]) - c.pos
		if avail <= 0 {
			c.chunk++
			c.pos = 0
			continue
		}
		if n <= avail {
			c.pos += n
			return
		}
		n -= avail
		c.chunk++
		c.pos = 0
	}
}

func (c *biffSSTCursor) readBIFF8String() (string, bool) {
	charCount, ok := c.readUint16()
	if !ok {
		return "", false
	}
	flags, ok := c.readByte()
	if !ok {
		return "", false
	}
	isUTF16 := (flags & 0x01) != 0
	hasAsian := (flags & 0x04) != 0
	hasRich := (flags & 0x08) != 0

	richRuns := uint16(0)
	if hasRich {
		var errOK bool
		richRuns, errOK = c.readUint16()
		if !errOK {
			return "", false
		}
	}
	extSize := uint32(0)
	if hasAsian {
		var errOK bool
		extSize, errOK = c.readUint32()
		if !errOK {
			return "", false
		}
	}

	units := make([]uint16, 0, charCount)
	remaining := int(charCount)
	for remaining > 0 {
		for c.chunk < len(c.chunks) && c.pos >= len(c.chunks[c.chunk]) {
			c.chunk++
			c.pos = 0
			if c.chunk >= len(c.chunks) || len(c.chunks[c.chunk]) == 0 {
				return "", false
			}
			// BIFF8 CONTINUE boundaries prepend a 1-byte highByte option flag.
			opt := c.chunks[c.chunk][c.pos]
			c.pos++
			isUTF16 = (opt & 0x01) != 0
		}
		if c.chunk >= len(c.chunks) {
			return "", false
		}
		avail := len(c.chunks[c.chunk]) - c.pos
		charSize := 1
		if isUTF16 {
			charSize = 2
		}
		canRead := avail / charSize
		if canRead == 0 {
			c.chunk++
			c.pos = 0
			if c.chunk >= len(c.chunks) || len(c.chunks[c.chunk]) == 0 {
				return "", false
			}
			opt := c.chunks[c.chunk][c.pos]
			c.pos++
			isUTF16 = (opt & 0x01) != 0
			continue
		}
		if canRead > remaining {
			canRead = remaining
		}
		slice := c.chunks[c.chunk][c.pos : c.pos+canRead*charSize]
		c.pos += canRead * charSize
		remaining -= canRead
		if isUTF16 {
			for k := 0; k < canRead; k++ {
				units = append(units, binary.LittleEndian.Uint16(slice[k*2:k*2+2]))
			}
		} else {
			for _, b := range slice {
				units = append(units, uint16(b))
			}
		}
	}

	if richRuns > 0 {
		c.skipBytes(int(richRuns) * 4)
	}
	if extSize > 0 {
		c.skipBytes(int(extSize))
	}

	return string(utf16.Decode(units)), true
}

func parseBIFFSST(chunks [][]byte) []string {
	if len(chunks) == 0 || len(chunks[0]) < 8 {
		return nil
	}
	uniqueCount := int(binary.LittleEndian.Uint32(chunks[0][4:8]))
	if uniqueCount <= 0 {
		return nil
	}
	if uniqueCount > 2_000_000 {
		uniqueCount = 2_000_000
	}
	cursor := &biffSSTCursor{chunks: chunks, chunk: 0, pos: 8}
	stringsList := make([]string, 0, uniqueCount)
	for i := 0; i < uniqueCount; i++ {
		text, ok := cursor.readBIFF8String()
		if !ok {
			break
		}
		stringsList = append(stringsList, text)
	}
	return stringsList
}

func readBIFFUnicodeString8(buf []byte, biffVersion, codepage uint16) (string, int) {
	if len(buf) < 1 {
		return "", 0
	}
	charCount := int(buf[0])
	if biffVersion < 0x0600 {
		if 1+charCount > len(buf) {
			return "", len(buf)
		}
		return decodeBIFFCodepageBytes(buf[1:1+charCount], codepage), 1 + charCount
	}
	if len(buf) < 2 {
		return "", len(buf)
	}
	return decodeBIFF8StringBody(charCount, buf[1:])
}

func readBIFFUnicodeString16(buf []byte, biffVersion, codepage uint16) (string, int) {
	if len(buf) < 2 {
		return "", 0
	}
	charCount := int(binary.LittleEndian.Uint16(buf[0:2]))
	if biffVersion < 0x0600 {
		if 2+charCount > len(buf) {
			return "", len(buf)
		}
		return decodeBIFFCodepageBytes(buf[2:2+charCount], codepage), 2 + charCount
	}
	if len(buf) < 3 {
		return "", len(buf)
	}
	return decodeBIFF8StringBody(charCount, buf[2:])
}

func decodeBIFF8StringBody(charCount int, rest []byte) (string, int) {
	if len(rest) < 1 {
		return "", 0
	}
	flags := rest[0]
	pos := 1
	isUTF16 := (flags & 0x01) != 0
	hasAsian := (flags & 0x04) != 0
	hasRich := (flags & 0x08) != 0

	if hasRich {
		if pos+2 > len(rest) {
			return "", len(rest)
		}
		pos += 2
	}
	if hasAsian {
		if pos+4 > len(rest) {
			return "", len(rest)
		}
		pos += 4
	}

	if charCount <= 0 {
		return "", pos
	}
	if isUTF16 {
		byteLen := charCount * 2
		if pos+byteLen > len(rest) {
			byteLen = (len(rest) - pos) &^ 1
		}
		units := make([]uint16, byteLen/2)
		for i := range units {
			units[i] = binary.LittleEndian.Uint16(rest[pos+i*2 : pos+i*2+2])
		}
		return string(utf16.Decode(units)), pos + byteLen
	}

	byteLen := charCount
	if pos+byteLen > len(rest) {
		byteLen = len(rest) - pos
	}
	units := make([]uint16, byteLen)
	for i := 0; i < byteLen; i++ {
		units[i] = uint16(rest[pos+i])
	}
	return string(utf16.Decode(units)), pos + byteLen
}

func decodeBIFFCodepageBytes(raw []byte, codepage uint16) string {
	var enc encoding.Encoding
	switch codepage {
	case 936:
		enc = simplifiedchinese.GBK
	case 950:
		enc = traditionalchinese.Big5
	case 932:
		enc = japanese.ShiftJIS
	case 949:
		enc = korean.EUCKR
	case 65001, 1200:
		return string(raw)
	case 1252, 32769:
		enc = charmap.Windows1252
	default:
		enc = charmap.Windows1252
	}
	decoded, err := enc.NewDecoder().Bytes(raw)
	if err != nil {
		return string(raw)
	}
	return string(decoded)
}
