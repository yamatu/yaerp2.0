package service

import (
	"bytes"
	"errors"
	"fmt"
	"path/filepath"
	"strings"

	"github.com/richardlehane/mscfb"
	"github.com/xuri/excelize/v2"
)

var (
	ErrExcelPasswordRequired  = errors.New("Excel 文件已加密，请输入打开密码")
	ErrExcelPasswordIncorrect = errors.New("Excel 打开密码不正确")
)

var nativeExcelImportExtensions = map[string]string{
	".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	".xlsm": "application/vnd.ms-excel.sheet.macroEnabled.12",
	".xltx": "application/vnd.openxmlformats-officedocument.spreadsheetml.template",
	".xltm": "application/vnd.ms-excel.template.macroEnabled.12",
}

const legacyExcelImportExtension = ".xls"

type SpreadsheetImportSource struct {
	Filename string
	Data     []byte
}

func IsNativeExcelImportFilename(filename string) bool {
	_, ok := nativeExcelImportExtensions[strings.ToLower(filepath.Ext(strings.TrimSpace(filename)))]
	return ok
}

func IsSupportedExcelImportFilename(filename string) bool {
	extension := strings.ToLower(filepath.Ext(strings.TrimSpace(filename)))
	return extension == legacyExcelImportExtension || IsNativeExcelImportFilename(filename)
}

func IsLegacyExcelImportFilename(filename string) bool {
	return strings.EqualFold(filepath.Ext(strings.TrimSpace(filename)), legacyExcelImportExtension)
}

func excelImportContentType(filename string) string {
	extension := strings.ToLower(filepath.Ext(strings.TrimSpace(filename)))
	if extension == legacyExcelImportExtension {
		return "application/vnd.ms-excel"
	}
	if contentType, ok := nativeExcelImportExtensions[extension]; ok {
		return contentType
	}
	return sheetExportContentType
}

func openNativeExcelImportFile(data []byte, filename string) (*excelize.File, error) {
	if !IsNativeExcelImportFilename(filename) {
		return nil, fmt.Errorf("不支持的 Excel 格式")
	}
	return openExcelImportFileWithPassword(data, filename, "")
}

func openExcelImportFile(data []byte, filename string) (*excelize.File, error) {
	return openExcelImportFileWithPassword(data, filename, "")
}

func openExcelImportFileWithPassword(data []byte, filename, password string) (*excelize.File, error) {
	if len(data) == 0 {
		return nil, fmt.Errorf("导入文件为空")
	}

	if IsLegacyExcelImportFilename(filename) {
		// Some ERP/banking tools export OOXML ZIP payloads with a .xls extension.
		if isZIPContainer(data) || isEncryptedOOXMLPayload(data) {
			return openOOXMLExcelImportFile(data, password)
		}
		return convertLegacyXLSToExcelize(data, password)
	}

	if !IsNativeExcelImportFilename(filename) {
		return nil, fmt.Errorf("不支持的 Excel 格式")
	}
	return openOOXMLExcelImportFile(data, password)
}

func openOOXMLExcelImportFile(data []byte, password string) (*excelize.File, error) {
	encrypted := isEncryptedOOXMLPayload(data)
	opts := excelize.Options{
		UnzipSizeLimit:    128 << 20, // 128 MB hard zip-bomb ceiling
		UnzipXMLSizeLimit: 32 << 20,  // 32 MB per XML stream
	}
	if password != "" {
		opts.Password = password
	}
	file, err := excelize.OpenReader(bytes.NewReader(data), opts)
	if err != nil {
		if encrypted || errors.Is(err, excelize.ErrWorkbookPassword) {
			if password == "" {
				return nil, fmt.Errorf("%w", ErrExcelPasswordRequired)
			}
			return nil, fmt.Errorf("%w", ErrExcelPasswordIncorrect)
		}
		return nil, fmt.Errorf("解析 Excel 文件失败: %w", err)
	}
	return file, nil
}

func isZIPContainer(data []byte) bool {
	return len(data) >= 4 && bytes.Equal(data[:4], []byte{'P', 'K', 0x03, 0x04})
}

func isEncryptedOOXMLPayload(data []byte) bool {
	if len(data) < 8 || !bytes.Equal(data[:8], []byte{0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1}) {
		return false
	}
	doc, err := mscfb.New(bytes.NewReader(data))
	if err != nil {
		return false
	}
	hasEncryptionInfo := false
	hasEncryptedPackage := false
	for entry, err := doc.Next(); err == nil; entry, err = doc.Next() {
		switch entry.Name {
		case "EncryptionInfo":
			hasEncryptionInfo = true
		case "EncryptedPackage":
			hasEncryptedPackage = true
		}
		if hasEncryptionInfo && hasEncryptedPackage {
			return true
		}
	}
	return false
}
