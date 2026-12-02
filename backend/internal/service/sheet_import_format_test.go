package service

import (
	"bytes"
	"crypto/md5"
	"crypto/rc4"
	"encoding/binary"
	"errors"
	"math"
	"testing"

	"github.com/xuri/excelize/v2"
)

func TestSupportedExcelImportFilenames(t *testing.T) {
	tests := []struct {
		name       string
		supported  bool
		nativeRead bool
	}{
		{name: "report.xlsx", supported: true, nativeRead: true},
		{name: "report.XLSM", supported: true, nativeRead: true},
		{name: "template.xltx", supported: true, nativeRead: true},
		{name: "template.xltm", supported: true, nativeRead: true},
		{name: "legacy.xls", supported: true, nativeRead: false},
		{name: "report.csv", supported: false, nativeRead: false},
		{name: "report.xls.exe", supported: false, nativeRead: false},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := IsSupportedExcelImportFilename(test.name); got != test.supported {
				t.Fatalf("IsSupportedExcelImportFilename() = %v, want %v", got, test.supported)
			}
			if got := IsNativeExcelImportFilename(test.name); got != test.nativeRead {
				t.Fatalf("IsNativeExcelImportFilename() = %v, want %v", got, test.nativeRead)
			}
		})
	}
}

func TestOpenNativeExcelImportFileAcceptsMacroExtension(t *testing.T) {
	source := excelize.NewFile()
	defer func() { _ = source.Close() }()
	sheetName := source.GetSheetName(0)
	if err := source.SetCellValue(sheetName, "A1", "macro workbook"); err != nil {
		t.Fatal(err)
	}
	buffer := bytes.NewBuffer(nil)
	if _, err := source.WriteTo(buffer); err != nil {
		t.Fatal(err)
	}

	imported, err := openNativeExcelImportFile(buffer.Bytes(), "report.xlsm")
	if err != nil {
		t.Fatalf("openNativeExcelImportFile() error = %v", err)
	}
	defer func() { _ = imported.Close() }()
	value, err := imported.GetCellValue(imported.GetSheetName(0), "A1")
	if err != nil {
		t.Fatal(err)
	}
	if value != "macro workbook" {
		t.Fatalf("cell A1 = %q, want %q", value, "macro workbook")
	}
}

func TestNormalizeWorkbookSourceFilenamePreservesExcelFormat(t *testing.T) {
	if got := normalizeWorkbookSourceXLSXFilename("采购台账.xlsm", "采购台账"); got != "采购台账.xlsm" {
		t.Fatalf("normalizeWorkbookSourceXLSXFilename() = %q", got)
	}
	if got := normalizeWorkbookSourceXLSXFilename("采购台账", "采购台账"); got != "采购台账.xlsx" {
		t.Fatalf("normalizeWorkbookSourceXLSXFilename() fallback = %q", got)
	}
}

func TestOpenExcelImportFileWithPassword(t *testing.T) {
	source := excelize.NewFile()
	defer func() { _ = source.Close() }()
	sheetName := source.GetSheetName(0)
	if err := source.SetCellValue(sheetName, "A1", "加密单元格"); err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	if _, err := source.WriteTo(&buf, excelize.Options{Password: "yaerp-2026"}); err != nil {
		t.Fatalf("WriteTo encrypted xlsx failed: %v", err)
	}
	encrypted := buf.Bytes()

	if _, err := openExcelImportFileWithPassword(encrypted, "locked.xlsx", ""); !errors.Is(err, ErrExcelPasswordRequired) {
		t.Fatalf("expected ErrExcelPasswordRequired, got %v", err)
	}
	if _, err := openExcelImportFileWithPassword(encrypted, "locked.xlsx", "wrong-pass"); !errors.Is(err, ErrExcelPasswordIncorrect) {
		t.Fatalf("expected ErrExcelPasswordIncorrect, got %v", err)
	}

	unlocked, err := openExcelImportFileWithPassword(encrypted, "locked.xlsx", "yaerp-2026")
	if err != nil {
		t.Fatalf("expected valid unlock, got %v", err)
	}
	defer func() { _ = unlocked.Close() }()
	got, err := unlocked.GetCellValue(unlocked.GetSheetName(0), "A1")
	if err != nil {
		t.Fatal(err)
	}
	if got != "加密单元格" {
		t.Fatalf("unlocked A1 = %q, want %q", got, "加密单元格")
	}
}

func appendBIFFRecord(dst []byte, typ uint16, payload []byte) []byte {
	var hdr [4]byte
	binary.LittleEndian.PutUint16(hdr[0:2], typ)
	binary.LittleEndian.PutUint16(hdr[2:4], uint16(len(payload)))
	dst = append(dst, hdr[:]...)
	return append(dst, payload...)
}

func makeBIFF8UnicodeString16(s string, forceUTF16 bool) []byte {
	runes := []rune(s)
	out := make([]byte, 0, 3+len(runes)*2)
	var lenBuf [2]byte
	binary.LittleEndian.PutUint16(lenBuf[:], uint16(len(runes)))
	out = append(out, lenBuf[:]...)
	if forceUTF16 {
		out = append(out, 0x01)
		out = append(out, encodeUTF16LE(s)...)
	} else {
		out = append(out, 0x00)
		for _, r := range runes {
			out = append(out, byte(r))
		}
	}
	return out
}

func TestParseBIFFStreamToExcelize(t *testing.T) {
	// Build Worksheet substream first to know its offset or patch BoundSheet offset afterward.
	var globals []byte
	var bofWB [16]byte
	binary.LittleEndian.PutUint16(bofWB[0:2], 0x0600)
	binary.LittleEndian.PutUint16(bofWB[2:4], 0x0005)
	globals = appendBIFFRecord(globals, biffRecBOF, bofWB[:])

	var cp [2]byte
	binary.LittleEndian.PutUint16(cp[:], 1200)
	globals = appendBIFFRecord(globals, biffRecCodePage, cp[:])

	// SST split cleanly across SST + CONTINUE mid-string.
	var sstHeader [8]byte
	binary.LittleEndian.PutUint32(sstHeader[0:4], 2)
	binary.LittleEndian.PutUint32(sstHeader[4:8], 2)
	s1 := makeBIFF8UnicodeString16("产品名称", true)
	s2 := makeBIFF8UnicodeString16("ABCD", false)
	// Put s1's first 2 UTF-16 chars ("产品") in SST and rest ("名称") + s2 in CONTINUE with option flag.
	sstChunk1 := append(append([]byte(nil), sstHeader[:]...), s1[:3+4]...)
	continueChunk := append([]byte{0x01}, s1[3+4:]...) // 0x01: remaining chars of s1 stay UTF-16LE
	continueChunk = append(continueChunk, s2...)
	globals = appendBIFFRecord(globals, biffRecSST, sstChunk1)
	globals = appendBIFFRecord(globals, biffRecContinue, continueChunk)

	// BoundSheet placeholder (offset patched after EOF).
	bsName := "销售明细"
	var bsPayload []byte
	bsPayload = make([]byte, 8+len(encodeUTF16LE(bsName)))
	bsPayload[4] = 0x00
	bsPayload[5] = 0x00
	bsPayload[6] = byte(len([]rune(bsName)))
	bsPayload[7] = 0x01
	copy(bsPayload[8:], encodeUTF16LE(bsName))

	bsOffsetPos := len(globals) + 4
	globals = appendBIFFRecord(globals, biffRecBoundSheet, bsPayload)
	globals = appendBIFFRecord(globals, biffRecEOF, nil)

	wsOffset := uint32(len(globals))
	binary.LittleEndian.PutUint32(globals[bsOffsetPos:bsOffsetPos+4], wsOffset)

	var ws []byte
	var bofWS [16]byte
	binary.LittleEndian.PutUint16(bofWS[0:2], 0x0600)
	binary.LittleEndian.PutUint16(bofWS[2:4], 0x0010)
	ws = appendBIFFRecord(ws, biffRecBOF, bofWS[:])

	// A1: LABELSST 0 ("产品名称")
	var l0 [10]byte
	binary.LittleEndian.PutUint16(l0[0:2], 0)
	binary.LittleEndian.PutUint16(l0[2:4], 0)
	binary.LittleEndian.PutUint32(l0[6:10], 0)
	ws = appendBIFFRecord(ws, biffRecLabelSST, l0[:])

	// B1: LABELSST 1 ("ABCD")
	var l1 [10]byte
	binary.LittleEndian.PutUint16(l1[0:2], 0)
	binary.LittleEndian.PutUint16(l1[2:4], 1)
	binary.LittleEndian.PutUint32(l1[6:10], 1)
	ws = appendBIFFRecord(ws, biffRecLabelSST, l1[:])

	// A2: RK integer 42 -> (42 << 2) | 0x02
	var rkRec [10]byte
	binary.LittleEndian.PutUint16(rkRec[0:2], 1)
	binary.LittleEndian.PutUint16(rkRec[2:4], 0)
	binary.LittleEndian.PutUint32(rkRec[6:10], uint32((42<<2)|0x02))
	ws = appendBIFFRecord(ws, biffRecRK, rkRec[:])

	// B2: NUMBER 12.5
	var numRec [14]byte
	binary.LittleEndian.PutUint16(numRec[0:2], 1)
	binary.LittleEndian.PutUint16(numRec[2:4], 1)
	binary.LittleEndian.PutUint64(numRec[6:14], math.Float64bits(12.5))
	ws = appendBIFFRecord(ws, biffRecNumber, numRec[:])

	// C2: FORMULA with cached STRING
	var fRec [22]byte
	binary.LittleEndian.PutUint16(fRec[0:2], 1)
	binary.LittleEndian.PutUint16(fRec[2:4], 2)
	fRec[6] = 0x00
	fRec[12] = 0xFF
	fRec[13] = 0xFF
	ws = appendBIFFRecord(ws, biffRecFormula, fRec[:])
	ws = appendBIFFRecord(ws, biffRecString, makeBIFF8UnicodeString16("合计结果", true))
	ws = appendBIFFRecord(ws, biffRecEOF, nil)

	stream := append(globals, ws...)
	book, err := parseBIFFStreamToExcelize(stream, "")
	if err != nil {
		t.Fatalf("parseBIFFStreamToExcelize() error = %v", err)
	}
	defer func() { _ = book.Close() }()

	if sheets := book.GetSheetList(); len(sheets) != 1 || sheets[0] != "销售明细" {
		t.Fatalf("unexpected sheets = %v", sheets)
	}
	assertCell := func(cell, want string) {
		t.Helper()
		got, err := book.GetCellValue("销售明细", cell)
		if err != nil {
			t.Fatalf("GetCellValue(%s): %v", cell, err)
		}
		if got != want {
			t.Fatalf("cell %s = %q, want %q", cell, got, want)
		}
	}
	assertCell("A1", "产品名称")
	assertCell("B1", "ABCD")
	assertCell("A2", "42")
	assertCell("B2", "12.5")
	assertCell("C2", "合计结果")
}

func TestBIFF8FilePassRC4Verification(t *testing.T) {
	salt := []byte{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16}
	verifier := []byte("0123456789ABCDEF")
	verifierHash := md5.Sum(verifier)

	h0 := md5.Sum(encodeUTF16LE("pass123"))
	var pwKey []byte
	for i := 0; i < 16; i++ {
		pwKey = append(pwKey, h0[:5]...)
		pwKey = append(pwKey, salt...)
	}
	baseDigest := md5.Sum(pwKey)
	baseKey := baseDigest[:5]

	var zeroBlock [4]byte
	keyInput := md5.New()
	_, _ = keyInput.Write(baseKey)
	_, _ = keyInput.Write(zeroBlock[:])
	c, err := rc4.NewCipher(keyInput.Sum(nil))
	if err != nil {
		t.Fatal(err)
	}
	encVerifier := make([]byte, 16)
	encHash := make([]byte, 16)
	c.XORKeyStream(encVerifier, verifier)
	c.XORKeyStream(encHash, verifierHash[:])

	var filePassPayload []byte
	var hdr [6]byte
	binary.LittleEndian.PutUint16(hdr[0:2], 0x0001)
	binary.LittleEndian.PutUint16(hdr[2:4], 1)
	binary.LittleEndian.PutUint16(hdr[4:6], 1)
	filePassPayload = append(filePassPayload, hdr[:]...)
	filePassPayload = append(filePassPayload, salt...)
	filePassPayload = append(filePassPayload, encVerifier...)
	filePassPayload = append(filePassPayload, encHash...)

	if _, err := setupBIFF8FilePassDecryptor(filePassPayload, ""); !errors.Is(err, ErrExcelPasswordRequired) {
		t.Fatalf("expected ErrExcelPasswordRequired, got %v", err)
	}
	if _, err := setupBIFF8FilePassDecryptor(filePassPayload, "wrong"); !errors.Is(err, ErrExcelPasswordIncorrect) {
		t.Fatalf("expected ErrExcelPasswordIncorrect, got %v", err)
	}
	if dec, err := setupBIFF8FilePassDecryptor(filePassPayload, "pass123"); err != nil || dec == nil {
		t.Fatalf("expected valid BIFF8 RC4 decryptor, got dec=%v err=%v", dec, err)
	}
}
