package service

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"io"
	"mime/multipart"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"yaerp/internal/model"

	"github.com/xuri/excelize/v2"
)

const sheetImportMaxSheets = 100
const sheetImportMaxFileBytes = 50 << 20
const sheetImportDefaultColumnWidth = 140
const sheetImportDefaultRowHeight = 28

type WorkbookImportResult struct {
	Workbook       *model.Workbook `json:"workbook"`
	FirstSheetID   int64           `json:"first_sheet_id"`
	ImportedRows   int             `json:"imported_rows"`
	ImportedSheets int             `json:"imported_sheets"`
	ImportedImages int             `json:"imported_images,omitempty"`
	AttachmentID   *int64          `json:"attachment_id,omitempty"`
	AttachmentURL  string          `json:"attachment_url,omitempty"`
}

type WorkbookSourceXLSXFile struct {
	Filename    string
	ContentType string
	Size        int64
	Reader      io.ReadCloser
}

type workbookImportSourceMetadata struct {
	Filename      string `json:"filename"`
	ImportedAt    string `json:"imported_at"`
	AttachmentID  *int64 `json:"attachment_id"`
	AttachmentURL string `json:"attachment_url"`
	Mode          string `json:"mode"`
}

type workbookImportWorksheet struct {
	ID                 string                                 `json:"id"`
	Name               string                                 `json:"name"`
	TabColor           string                                 `json:"tabColor"`
	Hidden             int                                    `json:"hidden"`
	Freeze             univerExportFreeze                     `json:"freeze"`
	RowCount           int                                    `json:"rowCount"`
	ColumnCount        int                                    `json:"columnCount"`
	ZoomRatio          float64                                `json:"zoomRatio"`
	ScrollTop          int                                    `json:"scrollTop"`
	ScrollLeft         int                                    `json:"scrollLeft"`
	DefaultColumnWidth float64                                `json:"defaultColumnWidth"`
	DefaultRowHeight   float64                                `json:"defaultRowHeight"`
	MergeData          []univerExportRange                    `json:"mergeData"`
	CellData           map[string]map[string]univerExportCell `json:"cellData"`
	RowData            map[string]univerExportRow             `json:"rowData"`
	ColumnData         map[string]univerExportColumn          `json:"columnData"`
	RowHeader          map[string]float64                     `json:"rowHeader"`
	ColumnHeader       map[string]float64                     `json:"columnHeader"`
	ShowGridlines      int                                    `json:"showGridlines"`
	RightToLeft        int                                    `json:"rightToLeft"`
}

type workbookImportSheetSnapshot struct {
	Name           string
	Columns        []sheetColumnPayload
	Worksheet      workbookImportWorksheet
	Styles         map[string]univerStyleData
	RowCount       int
	ColumnCount    int
	ImportedImages int
}

type workbookImportOptions struct {
	RawData   []byte
	UserID    int64
	UploadSvc *UploadService
}

func (s *SheetImportService) ImportWorkbookXLSX(userID int64, file multipart.File, filename, requestedWorkbookName string, folderID *int64, source *SpreadsheetImportSource) (*WorkbookImportResult, error) {
	return s.ImportWorkbookXLSXWithPassword(userID, file, filename, requestedWorkbookName, folderID, source, "")
}

const maxWorkbookImportRawBytes = 64 << 20 // 64 MB

func (s *SheetImportService) ImportWorkbookXLSXWithPassword(userID int64, file multipart.File, filename, requestedWorkbookName string, folderID *int64, source *SpreadsheetImportSource, password string) (*WorkbookImportResult, error) {
	data, err := io.ReadAll(io.LimitReader(file, maxWorkbookImportRawBytes+1))
	if err != nil {
		return nil, fmt.Errorf("读取导入文件失败: %w", err)
	}
	if len(data) == 0 {
		return nil, fmt.Errorf("导入文件为空")
	}
	if len(data) > maxWorkbookImportRawBytes {
		return nil, fmt.Errorf("导入文件大小超过 %dMB 上限", maxWorkbookImportRawBytes>>20)
	}
	sourceFilename := filename
	sourceData := data
	if source != nil {
		sourceFilename = source.Filename
		sourceData = source.Data
	}
	return s.importWorkbookXLSXData(userID, data, filename, sourceFilename, sourceData, requestedWorkbookName, folderID, password)
}

func (s *SheetImportService) ImportStoredWorkbookXLSX(userID, attachmentID int64, requestedWorkbookName string, folderID *int64) (*WorkbookImportResult, error) {
	attachment, reader, err := s.uploadSvc.OpenStoredFile(attachmentID)
	if err != nil {
		return nil, err
	}
	defer reader.Close()
	if !IsSupportedExcelImportFilename(attachment.Filename) {
		return nil, fmt.Errorf("只有 XLS、XLSX、XLSM、XLTX 或 XLTM 附件可以保存为工作簿")
	}
	data, err := io.ReadAll(io.LimitReader(reader, sheetImportMaxFileBytes+1))
	if err != nil {
		return nil, fmt.Errorf("读取附件失败: %w", err)
	}
	if len(data) > sheetImportMaxFileBytes {
		return nil, fmt.Errorf("Excel 附件不能超过 50MB")
	}
	return s.importWorkbookXLSXData(userID, data, attachment.Filename, attachment.Filename, data, requestedWorkbookName, folderID, "")
}

func (s *SheetImportService) importWorkbookXLSXData(userID int64, data []byte, importFilename, sourceFilename string, sourceData []byte, requestedWorkbookName string, folderID *int64, password string) (*WorkbookImportResult, error) {
	if len(data) == 0 {
		return nil, fmt.Errorf("导入文件为空")
	}

	xlsx, err := openExcelImportFileWithPassword(data, importFilename, password)
	if err != nil {
		return nil, err
	}
	defer func() { _ = xlsx.Close() }()

	sheetNames := xlsx.GetSheetList()
	if len(sheetNames) == 0 {
		return nil, fmt.Errorf("未找到可导入的工作表")
	}
	if len(sheetNames) > sheetImportMaxSheets {
		return nil, fmt.Errorf("单个文件最多支持导入 %d 张工作表", sheetImportMaxSheets)
	}

	importedAt := time.Now().Format(time.RFC3339)
	attachmentID, attachmentURL := s.storeImportedWorkbookAttachment(userID, sourceFilename, sourceData)
	workbookName := resolveImportedWorkbookName(requestedWorkbookName, sourceFilename)
	description := fmt.Sprintf("由 Excel 文件 %s 导入", filepath.Base(sourceFilename))
	metadata, err := json.Marshal(map[string]any{
		"importSource": map[string]any{
			"filename":       sourceFilename,
			"imported_at":    importedAt,
			"attachment_id":  attachmentID,
			"attachment_url": attachmentURL,
			"mode":           "excel_univer_snapshot",
		},
	})
	if err != nil {
		return nil, fmt.Errorf("序列化工作簿导入信息失败: %w", err)
	}

	workbook := &model.Workbook{
		Name:        workbookName,
		Description: &description,
		OwnerID:     userID,
		FolderID:    folderID,
		Metadata:    metadata,
	}
	if err := s.sheetService.CreateWorkbookForUserWithSource(userID, workbook, "import", "导入 Excel 工作簿"); err != nil {
		return nil, err
	}

	var firstSheetID int64
	importedRows := 0
	importedSheets := 0
	importedImages := 0
	for index, sheetName := range sheetNames {
		snapshot, err := buildWorkbookImportSheetSnapshotWithOptions(xlsx, sheetName, index, workbookImportOptions{
			RawData:   data,
			UserID:    userID,
			UploadSvc: s.uploadSvc,
		})
		if err != nil {
			_ = s.sheetRepo.DeleteWorkbook(workbook.ID)
			return nil, err
		}

		columnsJSON, err := json.Marshal(snapshot.Columns)
		if err != nil {
			_ = s.sheetRepo.DeleteWorkbook(workbook.ID)
			return nil, fmt.Errorf("序列化工作表列结构失败: %w", err)
		}
		configJSON, err := marshalWorkbookImportSheetConfig(sourceFilename, importedAt, attachmentID, attachmentURL, snapshot)
		if err != nil {
			_ = s.sheetRepo.DeleteWorkbook(workbook.ID)
			return nil, err
		}

		sheet := &model.Sheet{
			WorkbookID: workbook.ID,
			Name:       snapshot.Name,
			Columns:    columnsJSON,
			Config:     configJSON,
			Frozen:     json.RawMessage(`{"row":0,"col":0}`),
		}
		if err := s.sheetService.CreateSheetForUserWithSource(userID, sheet, "import", "导入 Excel 工作簿"); err != nil {
			_ = s.sheetRepo.DeleteWorkbook(workbook.ID)
			return nil, err
		}
		if firstSheetID == 0 {
			firstSheetID = sheet.ID
		}
		importedRows += snapshot.RowCount
		importedSheets += 1
		importedImages += snapshot.ImportedImages
	}

	workbook.Sheets, _ = s.sheetRepo.GetSheetSummariesByWorkbook(workbook.ID)
	return &WorkbookImportResult{
		Workbook:       workbook,
		FirstSheetID:   firstSheetID,
		ImportedRows:   importedRows,
		ImportedSheets: importedSheets,
		ImportedImages: importedImages,
		AttachmentID:   attachmentID,
		AttachmentURL:  attachmentURL,
	}, nil
}

func (s *SheetImportService) storeImportedWorkbookAttachment(userID int64, filename string, data []byte) (*int64, string) {
	if s.uploadSvc == nil {
		return nil, ""
	}
	attachment, url, err := s.uploadSvc.UploadBytes(filename, excelImportContentType(filename), data, userID)
	if err != nil {
		return nil, ""
	}
	return &attachment.ID, url
}

func (s *SheetImportService) BuildWorkbookSourceXLSXFile(userID, workbookID int64) (*WorkbookSourceXLSXFile, error) {
	if s.uploadSvc == nil {
		return nil, fmt.Errorf("原始 Excel 文件存储服务不可用")
	}

	workbook, err := s.sheetRepo.GetWorkbook(workbookID)
	if err != nil {
		return nil, err
	}
	if err := applyWorkbookLifecycleState(workbook); err != nil {
		return nil, err
	}
	if err := s.sheetService.ensureWorkbookVisible(workbook, userID); err != nil {
		return nil, err
	}
	if err := s.ensureWorkbookSourceXLSXDownloadAllowed(userID, workbook); err != nil {
		return nil, err
	}

	source, err := parseWorkbookImportSourceMetadata(workbook.Metadata)
	if err != nil {
		return nil, err
	}
	if source.AttachmentID == nil || *source.AttachmentID <= 0 {
		return nil, fmt.Errorf("当前工作簿没有可下载的原始 Excel 文件")
	}

	attachment, reader, err := s.uploadSvc.OpenStoredFile(*source.AttachmentID)
	if err != nil {
		return nil, err
	}

	filename := normalizeWorkbookSourceXLSXFilename(source.Filename, workbook.Name)
	contentType := strings.TrimSpace(attachment.MimeType)
	if contentType == "" {
		contentType = excelImportContentType(filename)
	}

	return &WorkbookSourceXLSXFile{
		Filename:    filename,
		ContentType: contentType,
		Size:        attachment.Size,
		Reader:      reader,
	}, nil
}

func (s *SheetImportService) ensureWorkbookSourceXLSXDownloadAllowed(userID int64, workbook *model.Workbook) error {
	canManage, err := s.sheetService.CanManageWorkbook(userID, workbook)
	if err != nil {
		return err
	}
	if canManage {
		return nil
	}

	sheets, err := s.sheetRepo.GetSearchSheets(workbook.ID)
	if err != nil {
		return err
	}
	if len(sheets) == 0 {
		return fmt.Errorf("%w: 当前账号没有下载原始 Excel 文件的权限", ErrSheetExportDenied)
	}
	departmentIDs, err := s.sheetService.permService.GetUserDepartmentIDs(userID)
	if err != nil {
		return err
	}
	deptSet := int64Set(departmentIDs)

	for i := range sheets {
		sheet := &sheets[i]
		if err := applySheetLifecycleState(sheet); err != nil {
			return err
		}
		if sheet.IsHidden {
			return fmt.Errorf("%w: 该工作簿包含受限或隐藏的工作表，不能下载未脱敏的原始 Excel 文件，请改用安全导出", ErrSheetExportDenied)
		}
		matrix, err := s.sheetService.permService.GetPermissionMatrix(sheet.ID, userID)
		if err != nil {
			return err
		}
		if matrix == nil || !matrix.Sheet.CanView || !matrix.Sheet.CanExport {
			return fmt.Errorf("%w: 当前账号没有下载原始 Excel 文件的权限，请联系管理员开启导出权限", ErrSheetExportDenied)
		}
		protections, _, err := readSheetProtections(sheet.Config)
		if err != nil {
			return err
		}
		if needsVisibilityMask(protections, matrix) || hidesFormulaFromUser(protections, userID, deptSet) {
			return fmt.Errorf("%w: 该工作簿包含按权限隐藏的列、行、单元格或公式，不能下载未脱敏的原始 Excel 文件，请改用安全导出", ErrSheetExportDenied)
		}
	}

	return nil
}

func parseWorkbookImportSourceMetadata(metadata json.RawMessage) (*workbookImportSourceMetadata, error) {
	if len(metadata) == 0 || string(metadata) == "null" {
		return nil, fmt.Errorf("当前工作簿不是通过 Excel 文件导入的，无法下载原始文件")
	}

	var payload struct {
		ImportSource workbookImportSourceMetadata `json:"importSource"`
	}
	if err := json.Unmarshal(metadata, &payload); err != nil {
		return nil, fmt.Errorf("解析工作簿导入信息失败: %w", err)
	}
	if strings.TrimSpace(payload.ImportSource.Mode) == "" && payload.ImportSource.AttachmentID == nil {
		return nil, fmt.Errorf("当前工作簿没有可下载的原始 Excel 文件")
	}

	return &payload.ImportSource, nil
}

func normalizeWorkbookSourceXLSXFilename(filename, workbookName string) string {
	base := strings.TrimSpace(filepath.Base(filename))
	if base == "." || base == string(filepath.Separator) {
		base = ""
	}
	if base == "" {
		base = strings.TrimSpace(workbookName)
	}
	base = sanitizeDownloadFilename(base)
	if !IsSupportedExcelImportFilename(base) {
		base += ".xlsx"
	}
	return base
}

func resolveImportedWorkbookName(requestedWorkbookName, filename string) string {
	if strings.TrimSpace(requestedWorkbookName) != "" {
		return strings.TrimSpace(requestedWorkbookName)
	}
	base := strings.TrimSpace(strings.TrimSuffix(filepath.Base(filename), filepath.Ext(filename)))
	if base != "" {
		return base
	}
	return "导入工作簿"
}

func marshalWorkbookImportSheetConfig(filename, importedAt string, attachmentID *int64, attachmentURL string, snapshot *workbookImportSheetSnapshot) (json.RawMessage, error) {
	payload := map[string]any{
		"importSource": map[string]any{
			"filename":       filename,
			"imported_at":    importedAt,
			"attachment_id":  attachmentID,
			"attachment_url": attachmentURL,
			"mode":           "excel_univer_snapshot",
		},
		"univerSheetData": snapshot.Worksheet,
		"univerStyles":    snapshot.Styles,
	}
	encoded, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("序列化工作表导入快照失败: %w", err)
	}
	return encoded, nil
}

func buildWorkbookImportSheetSnapshot(file *excelize.File, sheetName string, sheetIndex int) (*workbookImportSheetSnapshot, error) {
	return buildWorkbookImportSheetSnapshotWithOptions(file, sheetName, sheetIndex, workbookImportOptions{})
}

func buildWorkbookImportSheetSnapshotWithOptions(file *excelize.File, sheetName string, sheetIndex int, opts workbookImportOptions) (*workbookImportSheetSnapshot, error) {
	dimension, err := file.GetSheetDimension(sheetName)
	if err != nil {
		return nil, fmt.Errorf("读取工作表 %s 范围失败: %w", sheetName, err)
	}
	sheetImages := extractSheetImportImages(opts.RawData, file, sheetName)

	displayRows, _ := file.GetRows(sheetName)
	rawRows, _ := file.GetRows(sheetName, excelize.Options{RawCellValue: true})

	// Compute real non-empty content bounds so Excel/WPS sheets with whole-column
	// formatting (e.g. <dimension ref="A1:O1048576"/>) do not bloat into millions
	// of ghost empty rows and fail import.
	lastContentRow, lastContentCol := findExcelContentBounds(displayRows, rawRows, file, sheetName, sheetImages)
	dimStartCol, dimStartRow, dimEndCol, dimEndRow := parseExcelDimension(dimension)

	startCol := 1
	startRow := 1
	endCol := lastContentCol
	endRow := lastContentRow
	if dimStartCol >= 1 && dimStartCol <= endCol {
		startCol = minInt(startCol, dimStartCol)
	}
	if dimStartRow >= 1 && dimStartRow <= endRow {
		startRow = minInt(startRow, dimStartRow)
	}
	// Honor exact <dimension> for small sheets (preserves blank styled templates),
	// while clamping bloated ghost dimensions (like 65536 / 1048576 empty rows).
	if dimEndRow <= maxInt(lastContentRow+50, 500) {
		endRow = maxInt(endRow, dimEndRow)
	}
	if dimEndCol <= maxInt(lastContentCol+10, 50) {
		endCol = maxInt(endCol, dimEndCol)
	}
	if endRow < startRow {
		endRow = startRow
	}
	if endCol < startCol {
		endCol = startCol
	}
	rowCount := endRow - startRow + 1
	columnCount := endCol - startCol + 1
	if rowCount > sheetImportMaxRows {
		return nil, &SheetImportError{Row: sheetImportMaxRows + 1, Message: fmt.Sprintf("工作表「%s」有效数据不能超过 %d 行（当前 %d 行）", sheetName, sheetImportMaxRows, rowCount)}
	}

	styles := make(map[string]univerStyleData)
	styleIDs := make(map[int]string)
	cellData := make(map[string]map[string]univerExportCell)
	isLargeSheet := rowCount > 2000 || rowCount*columnCount > 40000

	imageRows := make(map[int]bool, len(sheetImages))
	for coord := range sheetImages {
		imageRows[coord.Row] = true
	}
	hyperlinkIndex, hasHyperlinkIndex := extractSheetImportHyperlinks(opts.RawData, sheetName)

	for row := startRow; row <= endRow; row++ {
		targetRow := row - startRow
		rowKey := strconv.Itoa(targetRow)
		var dispRow, rawRow []string
		if row-1 >= 0 && row-1 < len(displayRows) {
			dispRow = displayRows[row-1]
		}
		if row-1 >= 0 && row-1 < len(rawRows) {
			rawRow = rawRows[row-1]
		}
		if isLargeSheet && len(dispRow) == 0 && len(rawRow) == 0 && !imageRows[row] {
			continue
		}

		rowMaxCol := endCol
		if isLargeSheet {
			rowMaxCol = maxInt(len(dispRow), len(rawRow))
			if rowMaxCol < startCol {
				rowMaxCol = startCol
			}
			if rowMaxCol > endCol {
				rowMaxCol = endCol
			}
		}

		for col := startCol; col <= rowMaxCol; col++ {
			targetCol := col - startCol
			hasImportedImg := len(sheetImages[sheetImageCoord{Row: row, Col: col}]) > 0
			var preDisp, preRaw string
			if col-1 >= 0 && col-1 < len(dispRow) {
				preDisp = dispRow[col-1]
			}
			if col-1 >= 0 && col-1 < len(rawRow) {
				preRaw = rawRow[col-1]
			}
			if isLargeSheet && strings.TrimSpace(preDisp) == "" && strings.TrimSpace(preRaw) == "" && !hasImportedImg {
				continue
			}
			axis, _ := excelize.CoordinatesToCellName(col, row)
			var (
				cell univerExportCell
				ok   bool
				cErr error
			)
			if isLargeSheet {
				cell, ok, cErr = buildWorkbookImportCellFast(file, sheetName, axis, preDisp, preRaw, hasImportedImg, rowCount <= 10000, styles, styleIDs, hyperlinkIndex, hasHyperlinkIndex)
			} else {
				cell, ok, cErr = buildWorkbookImportCell(file, sheetName, axis, hasImportedImg, styles, styleIDs, hyperlinkIndex, hasHyperlinkIndex)
			}
			if cErr != nil {
				return nil, cErr
			}
			if !ok {
				continue
			}
			if _, exists := cellData[rowKey]; !exists {
				cellData[rowKey] = make(map[string]univerExportCell)
			}
			cellData[rowKey][strconv.Itoa(targetCol)] = cell
		}
	}

	columnData, err := buildWorkbookImportColumnData(file, sheetName, startCol, endCol, styles, styleIDs)
	if err != nil {
		return nil, err
	}
	rowData := buildWorkbookImportRowData(file, sheetName, startRow, endRow)

	importedImages := 0
	if len(sheetImages) > 0 {
		coords := make([]sheetImageCoord, 0, len(sheetImages))
		for coord := range sheetImages {
			coords = append(coords, coord)
		}
		// Sort deterministically by row then col.
		for i := 0; i < len(coords); i++ {
			for j := i + 1; j < len(coords); j++ {
				if coords[j].Row < coords[i].Row || (coords[j].Row == coords[i].Row && coords[j].Col < coords[i].Col) {
					coords[i], coords[j] = coords[j], coords[i]
				}
			}
		}
		for _, coord := range coords {
			if coord.Row < startRow || coord.Row > endRow || coord.Col < startCol || coord.Col > endCol {
				continue
			}
			targetRow := coord.Row - startRow
			targetCol := coord.Col - startCol
			rowKey := strconv.Itoa(targetRow)
			colKey := strconv.Itoa(targetCol)

			colWidth := float64(sheetImportDefaultColumnWidth)
			if colMeta, ok := columnData[colKey]; ok && colMeta.Width > 0 {
				colWidth = colMeta.Width
			}
			rowMeta := rowData[rowKey]
			if rowMeta.Height < sheetImportMinImageRowHeight {
				rowMeta.Height = sheetImportMinImageRowHeight
				rowData[rowKey] = rowMeta
			}

			seed := fmt.Sprintf("s%d_r%d_c%d", sheetIndex+1, targetRow, targetCol)
			prepared := prepareSheetCellImages(opts.UploadSvc, opts.UserID, sheetImages[coord], colWidth, rowMeta.Height, seed)
			if len(prepared) == 0 {
				continue
			}
			if _, exists := cellData[rowKey]; !exists {
				cellData[rowKey] = make(map[string]univerExportCell)
			}
			cell := cellData[rowKey][colKey]
			trailingText := ""
			if cell.Value != nil {
				if text := strings.TrimSpace(fmt.Sprint(cell.Value)); text != "" && !isDispImgFormula(text) {
					trailingText = text
				}
			}
			cell.P = buildUniverCellImageDocument(prepared, trailingText)
			cell.T = intPtr(1)
			cell.Value = nil
			cell.Formula = ""
			cellData[rowKey][colKey] = cell
			importedImages += len(prepared)
		}
	}

	mergeData := buildWorkbookImportMergeData(file, sheetName, startCol, startRow, endCol, endRow)
	freeze := buildWorkbookImportFreeze(file, sheetName)
	columns := buildWorkbookImportColumns(columnCount, columnData, cellData, styles)
	worksheetID := fmt.Sprintf("import-sheet-%d", sheetIndex+1)

	tabColor := ""
	if props, propErr := file.GetSheetProps(sheetName); propErr == nil && props.TabColorRGB != nil {
		tabColor = normalizeExcelColor(*props.TabColorRGB)
	}
	showGridlines := 1
	if view, viewErr := file.GetSheetView(sheetName, 0); viewErr == nil && view.ShowGridLines != nil && !*view.ShowGridLines {
		showGridlines = 0
	}

	worksheet := workbookImportWorksheet{
		ID:                 worksheetID,
		Name:               normalizeImportedExcelSheetName(sheetName, sheetIndex),
		TabColor:           tabColor,
		Hidden:             0,
		Freeze:             freeze,
		RowCount:           maxInt(rowCount+25, 200),
		ColumnCount:        maxInt(columnCount, 26),
		ZoomRatio:          1,
		ScrollTop:          0,
		ScrollLeft:         0,
		DefaultColumnWidth: sheetImportDefaultColumnWidth,
		DefaultRowHeight:   sheetImportDefaultRowHeight,
		MergeData:          mergeData,
		CellData:           cellData,
		RowData:            rowData,
		ColumnData:         columnData,
		RowHeader:          map[string]float64{"width": 46},
		ColumnHeader:       map[string]float64{"height": 30},
		ShowGridlines:      showGridlines,
		RightToLeft:        0,
	}

	return &workbookImportSheetSnapshot{
		Name:           worksheet.Name,
		Columns:        columns,
		Worksheet:      worksheet,
		Styles:         styles,
		RowCount:       rowCount,
		ColumnCount:    columnCount,
		ImportedImages: importedImages,
	}, nil
}

func parseExcelDimension(dimension string) (int, int, int, int) {
	parts := strings.Split(strings.TrimSpace(dimension), ":")
	if len(parts) == 0 || strings.TrimSpace(parts[0]) == "" {
		return 1, 1, 1, 1
	}
	startCol, startRow, err := excelize.CellNameToCoordinates(parts[0])
	if err != nil {
		return 1, 1, 1, 1
	}
	endCol, endRow := startCol, startRow
	if len(parts) > 1 && strings.TrimSpace(parts[1]) != "" {
		if col, row, err := excelize.CellNameToCoordinates(parts[1]); err == nil {
			endCol, endRow = col, row
		}
	}
	return startCol, startRow, endCol, endRow
}

func expandExcelDimensionFromRows(file *excelize.File, sheetName string, startCol, startRow, endCol, endRow int) (int, int, int, int) {
	rows, err := file.GetRows(sheetName)
	if err != nil || len(rows) == 0 {
		return startCol, startRow, endCol, endRow
	}

	maxRow := len(rows)
	maxCol := 1
	for _, row := range rows {
		if len(row) > maxCol {
			maxCol = len(row)
		}
	}
	if maxRow <= 0 || maxCol <= 0 {
		return startCol, startRow, endCol, endRow
	}
	return minInt(startCol, 1), minInt(startRow, 1), maxInt(endCol, maxCol), maxInt(endRow, maxRow)
}

func expandExcelDimensionFromMerges(file *excelize.File, sheetName string, startCol, startRow, endCol, endRow int) (int, int, int, int) {
	mergeCells, err := file.GetMergeCells(sheetName)
	if err != nil || len(mergeCells) == 0 {
		return startCol, startRow, endCol, endRow
	}
	for _, merge := range mergeCells {
		left, top, err := excelize.CellNameToCoordinates(merge.GetStartAxis())
		if err != nil {
			continue
		}
		right, bottom, err := excelize.CellNameToCoordinates(merge.GetEndAxis())
		if err != nil {
			continue
		}
		startCol = minInt(startCol, left)
		startRow = minInt(startRow, top)
		endCol = maxInt(endCol, right)
		endRow = maxInt(endRow, bottom)
	}
	return startCol, startRow, endCol, endRow
}

func findExcelContentBounds(displayRows, rawRows [][]string, file *excelize.File, sheetName string, sheetImages map[sheetImageCoord][]importedExcelImage) (int, int) {
	maxRow := 1
	maxCol := 1
	scanRows := func(rows [][]string) {
		for rIdx, row := range rows {
			foundInRow := false
			for cIdx := len(row) - 1; cIdx >= 0; cIdx-- {
				if strings.TrimSpace(row[cIdx]) != "" {
					if rIdx+1 > maxRow {
						maxRow = rIdx + 1
					}
					if cIdx+1 > maxCol {
						maxCol = cIdx + 1
					}
					foundInRow = true
					break
				}
			}
			// Catch rows that contain uncached formulas (e.g. B4 = SUM(B2:B3) without cached display value)
			if !foundInRow && len(row) > 0 && rIdx+1 > maxRow {
				for cIdx := len(row) - 1; cIdx >= 0; cIdx-- {
					axis, _ := excelize.CoordinatesToCellName(cIdx+1, rIdx+1)
					if f, err := file.GetCellFormula(sheetName, axis); err == nil && strings.TrimSpace(f) != "" {
						maxRow = rIdx + 1
						if cIdx+1 > maxCol {
							maxCol = cIdx + 1
						}
						break
					}
				}
			}
		}
	}
	scanRows(displayRows)
	scanRows(rawRows)

	if mergeCells, err := file.GetMergeCells(sheetName); err == nil {
		for _, merge := range mergeCells {
			left, top, err1 := excelize.CellNameToCoordinates(merge.GetStartAxis())
			right, bottom, err2 := excelize.CellNameToCoordinates(merge.GetEndAxis())
			if err1 != nil || err2 != nil {
				continue
			}
			// Ignore bogus whole-column / whole-sheet merges (>1000 rows spanning empty tail)
			if bottom-top > 1000 && bottom > maxRow+100 {
				continue
			}
			if bottom > maxRow {
				maxRow = bottom
			}
			if right > maxCol {
				maxCol = right
			}
			_ = left
		}
	}
	for coord := range sheetImages {
		if coord.Row > maxRow {
			maxRow = coord.Row
		}
		if coord.Col > maxCol {
			maxCol = coord.Col
		}
	}
	return maxRow, maxCol
}

// extractSheetImportHyperlinks builds an O(1) lookup map of cell axis -> URL
// directly from the worksheet XML + .rels in rawZip, avoiding excelize's
// O(hyperlinks) linear scan per cell (which becomes O(rows * links) quadratic
// on 5,000+ row Taobao/1688 link workbooks).
func extractSheetImportHyperlinks(rawZip []byte, sheetName string) (map[string]string, bool) {
	if len(rawZip) == 0 {
		return nil, false
	}
	archive, err := zip.NewReader(bytes.NewReader(rawZip), int64(len(rawZip)))
	if err != nil {
		return nil, false
	}
	files := make(map[string]*zip.File, len(archive.File))
	for _, f := range archive.File {
		files[f.Name] = f
	}
	readEntry := func(name string) ([]byte, error) {
		f := files[name]
		if f == nil {
			return nil, fmt.Errorf("missing %s", name)
		}
		rc, err := f.Open()
		if err != nil {
			return nil, err
		}
		defer rc.Close()
		return io.ReadAll(io.LimitReader(rc, maxWorkbookImportRawBytes))
	}
	sheetPath, err := tradeSheetXMLPath(readEntry, sheetName)
	if err != nil {
		return nil, false
	}
	sheetXML, err := readEntry(sheetPath)
	if err != nil {
		return nil, false
	}
	startIdx := bytes.Index(sheetXML, []byte("<hyperlinks"))
	if startIdx < 0 {
		return map[string]string{}, true
	}
	endIdx := bytes.Index(sheetXML[startIdx:], []byte("</hyperlinks>"))
	if endIdx < 0 {
		return nil, false
	}
	hyperlinksBlock := sheetXML[startIdx : startIdx+endIdx+len("</hyperlinks>")]

	// Parse worksheet relationships preserving external URL targets verbatim.
	relTargets := map[string]string{}
	relsPath := path.Join(path.Dir(sheetPath), "_rels", path.Base(sheetPath)+".rels")
	if relsXML, relErr := readEntry(relsPath); relErr == nil {
		var relDoc struct {
			Relationships []struct {
				ID     string `xml:"Id,attr"`
				Target string `xml:"Target,attr"`
			} `xml:"Relationship"`
		}
		if xml.Unmarshal(relsXML, &relDoc) == nil {
			for _, rel := range relDoc.Relationships {
				if rel.ID != "" && rel.Target != "" {
					relTargets[rel.ID] = rel.Target
				}
			}
		}
	}

	decoder := xml.NewDecoder(bytes.NewReader(hyperlinksBlock))
	links := make(map[string]string)
	for {
		tok, tokErr := decoder.Token()
		if tokErr != nil {
			break
		}
		elem, ok := tok.(xml.StartElement)
		if !ok || !strings.EqualFold(elem.Name.Local, "hyperlink") {
			continue
		}
		var ref, rID, location string
		for _, attr := range elem.Attr {
			switch strings.ToLower(attr.Name.Local) {
			case "ref":
				ref = strings.TrimSpace(attr.Value)
			case "id":
				rID = strings.TrimSpace(attr.Value)
			case "location":
				location = strings.TrimSpace(attr.Value)
			}
		}
		if ref == "" {
			continue
		}
		target := ""
		if rID != "" {
			target = strings.TrimSpace(relTargets[rID])
		}
		if target == "" {
			target = location
		}
		if target == "" {
			continue
		}
		if colon := strings.IndexByte(ref, ':'); colon >= 0 {
			c1, r1, err1 := excelize.CellNameToCoordinates(ref[:colon])
			c2, r2, err2 := excelize.CellNameToCoordinates(ref[colon+1:])
			if err1 == nil && err2 == nil && (c2-c1+1)*(r2-r1+1) <= 5000 {
				for r := r1; r <= r2; r++ {
					for c := c1; c <= c2; c++ {
						if cellAxis, axErr := excelize.CoordinatesToCellName(c, r); axErr == nil {
							links[cellAxis] = target
						}
					}
				}
			}
			continue
		}
		links[strings.ToUpper(ref)] = target
	}
	return links, true
}

func lookupImportedCellHyperlink(file *excelize.File, sheetName, axis string, hyperlinkIndex map[string]string, hasHyperlinkIndex bool) (string, bool) {
	if hasHyperlinkIndex {
		target, ok := hyperlinkIndex[axis]
		return target, ok && target != ""
	}
	hasLink, linkTarget, linkErr := file.GetCellHyperLink(sheetName, axis)
	if linkErr != nil || !hasLink || strings.TrimSpace(linkTarget) == "" {
		return "", false
	}
	return strings.TrimSpace(linkTarget), true
}

// buildWorkbookImportCellFast uses pre-fetched row values from GetRows to avoid
// redundant XML scans on 5,000–100,000 row sheets while keeping formulas, styles,
// hyperlinks, and number formatting intact.
func buildWorkbookImportCellFast(file *excelize.File, sheetName, axis, displayValue, rawValue string, hasImportedImage, includeRichText bool, styles map[string]univerStyleData, styleIDs map[int]string, hyperlinkIndex map[string]string, hasHyperlinkIndex bool) (univerExportCell, bool, error) {
	formula, _ := file.GetCellFormula(sheetName, axis)
	cellType, err := file.GetCellType(sheetName, axis)
	if err != nil {
		cellType = excelize.CellTypeUnset
	}
	styleRef, err := workbookImportCellStyleRef(file, sheetName, axis, styles, styleIDs)
	if err != nil {
		return univerExportCell{}, false, err
	}

	cell := univerExportCell{}
	isWPSDispImg := isDispImgFormula(formula) || isDispImgFormula(rawValue) || isDispImgFormula(displayValue)
	if !isWPSDispImg {
		if value, ok := normalizeWorkbookImportCellValue(cellType, rawValue, displayValue); ok {
			cell.Value = value
		}
		if strings.TrimSpace(formula) != "" {
			cell.Formula = normalizeUniverFormula(formula)
		} else if !hasImportedImage && (strings.TrimSpace(displayValue) != "" || strings.TrimSpace(rawValue) != "") {
			if linkTarget, hasLink := lookupImportedCellHyperlink(file, sheetName, axis, hyperlinkIndex, hasHyperlinkIndex); hasLink {
				label := firstNonEmpty(strings.TrimSpace(displayValue), firstNonEmpty(strings.TrimSpace(rawValue), linkTarget))
				cell.P = buildUniverHyperlinkDocument(label, linkTarget, "")
				cell.Value = label
				cell.T = intPtr(1)
			} else if includeRichText {
				if richRuns, rtErr := file.GetCellRichText(sheetName, axis); rtErr == nil && len(richRuns) > 1 {
					if rtDoc := buildUniverRichTextDocument(richRuns, strings.ToLower(axis)); rtDoc != nil {
						cell.P = rtDoc
						cell.T = intPtr(1)
						cell.Value = nil
					}
				}
			}
		}
	}
	if styleRef != "" {
		cell.Style = styleRef
	}
	if cell.Value == nil && cell.Formula == "" && cell.Style == nil && cell.P == nil {
		return cell, false, nil
	}
	return cell, true, nil
}

func buildWorkbookImportCell(file *excelize.File, sheetName, axis string, hasImportedImage bool, styles map[string]univerStyleData, styleIDs map[int]string, hyperlinkIndex map[string]string, hasHyperlinkIndex bool) (univerExportCell, bool, error) {
	formula, err := file.GetCellFormula(sheetName, axis)
	if err != nil {
		return univerExportCell{}, false, fmt.Errorf("读取 %s!%s 公式失败: %w", sheetName, axis, err)
	}
	displayValue, err := file.GetCellValue(sheetName, axis)
	if err != nil {
		return univerExportCell{}, false, fmt.Errorf("读取 %s!%s 值失败: %w", sheetName, axis, err)
	}
	rawValue, err := file.GetCellValue(sheetName, axis, excelize.Options{RawCellValue: true})
	if err != nil {
		rawValue = displayValue
	}
	cellType, err := file.GetCellType(sheetName, axis)
	if err != nil {
		cellType = excelize.CellTypeUnset
	}
	styleRef, err := workbookImportCellStyleRef(file, sheetName, axis, styles, styleIDs)
	if err != nil {
		return univerExportCell{}, false, err
	}

	cell := univerExportCell{}
	isWPSDispImg := isDispImgFormula(formula) || isDispImgFormula(rawValue) || isDispImgFormula(displayValue)
	if !isWPSDispImg {
		if value, ok := normalizeWorkbookImportCellValue(cellType, rawValue, displayValue); ok {
			cell.Value = value
		}
		if strings.TrimSpace(formula) != "" {
			cell.Formula = normalizeUniverFormula(formula)
		} else if !hasImportedImage && (strings.TrimSpace(displayValue) != "" || strings.TrimSpace(rawValue) != "") {
			if linkTarget, hasLink := lookupImportedCellHyperlink(file, sheetName, axis, hyperlinkIndex, hasHyperlinkIndex); hasLink {
				label := strings.TrimSpace(displayValue)
				if label == "" {
					label = strings.TrimSpace(rawValue)
				}
				if label == "" {
					label = linkTarget
				}
				cell.P = buildUniverHyperlinkDocument(label, linkTarget, "")
				cell.Value = label
				cell.T = intPtr(1)
			} else if richRuns, rtErr := file.GetCellRichText(sheetName, axis); rtErr == nil && len(richRuns) > 1 {
				if rtDoc := buildUniverRichTextDocument(richRuns, strings.ToLower(axis)); rtDoc != nil {
					cell.P = rtDoc
					cell.T = intPtr(1)
					cell.Value = nil
				}
			}
		}
	}
	if styleRef != "" {
		cell.Style = styleRef
	}
	if cell.Value == nil && cell.Formula == "" && cell.Style == nil && cell.P == nil {
		return cell, false, nil
	}
	return cell, true, nil
}

func normalizeWorkbookImportCellValue(cellType excelize.CellType, rawValue, displayValue string) (any, bool) {
	displayValue = strings.TrimSpace(displayValue)
	rawValue = strings.TrimSpace(rawValue)
	if displayValue == "" && rawValue == "" {
		return nil, false
	}

	switch cellType {
	case excelize.CellTypeBool:
		normalized := strings.ToLower(firstNonEmpty(rawValue, displayValue))
		switch normalized {
		case "1", "true":
			return true, true
		case "0", "false":
			return false, true
		}
	case excelize.CellTypeNumber, excelize.CellTypeFormula, excelize.CellTypeUnset:
		if rawValue != "" {
			if !strings.ContainsAny(rawValue, ".eE") {
				if integer, err := strconv.ParseInt(rawValue, 10, 64); err == nil {
					return integer, true
				}
			}
			if number, err := strconv.ParseFloat(rawValue, 64); err == nil {
				return number, true
			}
		}
	}

	if displayValue != "" {
		return displayValue, true
	}
	return rawValue, true
}

func workbookImportCellStyleRef(file *excelize.File, sheetName, axis string, styles map[string]univerStyleData, styleIDs map[int]string) (string, error) {
	styleID, err := file.GetCellStyle(sheetName, axis)
	if err != nil {
		return "", fmt.Errorf("读取 %s!%s 样式失败: %w", sheetName, axis, err)
	}
	return workbookImportStyleRef(file, styleID, styles, styleIDs)
}

func workbookImportStyleRef(file *excelize.File, styleID int, styles map[string]univerStyleData, styleIDs map[int]string) (string, error) {
	if styleID <= 0 {
		return "", nil
	}
	if existing, ok := styleIDs[styleID]; ok {
		return existing, nil
	}
	excelStyle, err := file.GetStyle(styleID)
	if err != nil {
		return "", fmt.Errorf("读取样式 %d 失败: %w", styleID, err)
	}
	univerStyle := convertExcelStyleToUniverStyle(excelStyle)
	// Theme font colors and every fill of a file without a theme part are
	// missing from GetStyle; read those colors from styles.xml directly.
	fillColor, fontColor := rawExcelStyleColors(file, styleID)
	if univerStyle.Bg == nil && fillColor != "" {
		univerStyle.Bg = &univerColorStyle{RGB: stringPtr(fillColor)}
	}
	if univerStyle.Cl == nil && fontColor != "" {
		univerStyle.Cl = &univerColorStyle{RGB: stringPtr(fontColor)}
	}
	if univerStyle.Bd != nil {
		borderColors := rawExcelBorderColors(file, styleID)
		if univerStyle.Bd.T != nil && univerStyle.Bd.T.CL == nil && borderColors.Top != "" {
			univerStyle.Bd.T.CL = &univerColorStyle{RGB: stringPtr(borderColors.Top)}
		}
		if univerStyle.Bd.R != nil && univerStyle.Bd.R.CL == nil && borderColors.Right != "" {
			univerStyle.Bd.R.CL = &univerColorStyle{RGB: stringPtr(borderColors.Right)}
		}
		if univerStyle.Bd.B != nil && univerStyle.Bd.B.CL == nil && borderColors.Bottom != "" {
			univerStyle.Bd.B.CL = &univerColorStyle{RGB: stringPtr(borderColors.Bottom)}
		}
		if univerStyle.Bd.L != nil && univerStyle.Bd.L.CL == nil && borderColors.Left != "" {
			univerStyle.Bd.L.CL = &univerColorStyle{RGB: stringPtr(borderColors.Left)}
		}
	}
	if !isMeaningfulUniverStyle(&univerStyle) {
		styleIDs[styleID] = ""
		return "", nil
	}
	ref := fmt.Sprintf("xlsx-style-%d", styleID)
	styles[ref] = univerStyle
	styleIDs[styleID] = ref
	return ref, nil
}

func buildWorkbookImportColumnData(file *excelize.File, sheetName string, startCol, endCol int, styles map[string]univerStyleData, styleIDs map[int]string) (map[string]univerExportColumn, error) {
	columnData := make(map[string]univerExportColumn)
	for col := startCol; col <= endCol; col++ {
		targetCol := col - startCol
		colName, _ := excelize.ColumnNumberToName(col)
		column := univerExportColumn{}
		width, err := file.GetColWidth(sheetName, colName)
		if err == nil && width > 0 {
			column.Width = excelColumnWidthToUniver(width)
		}
		styleID, styleErr := file.GetColStyle(sheetName, colName)
		if styleErr != nil {
			return nil, fmt.Errorf("读取 %s!%s 列默认样式失败: %w", sheetName, colName, styleErr)
		}
		styleRef, styleErr := workbookImportStyleRef(file, styleID, styles, styleIDs)
		if styleErr != nil {
			return nil, styleErr
		}
		if styleRef != "" {
			column.Style = styleRef
		}
		if visible, visErr := file.GetColVisible(sheetName, colName); visErr == nil && !visible {
			column.Hidden = 1
		}
		if column.Width > 0 || column.Style != nil || column.Hidden == 1 {
			columnData[strconv.Itoa(targetCol)] = column
		}
	}
	return columnData, nil
}

func buildWorkbookImportRowData(file *excelize.File, sheetName string, startRow, endRow int) map[string]univerExportRow {
	rowData := make(map[string]univerExportRow)
	for row := startRow; row <= endRow; row++ {
		targetRow := row - startRow
		entry := univerExportRow{}
		height, err := file.GetRowHeight(sheetName, row)
		if err == nil && height > 0 {
			entry.Height = excelRowHeightToUniver(height)
		}
		if visible, visErr := file.GetRowVisible(sheetName, row); visErr == nil && !visible {
			entry.Hidden = 1
		}
		if entry.Height > 0 || entry.Hidden == 1 {
			rowData[strconv.Itoa(targetRow)] = entry
		}
	}
	return rowData
}

func buildWorkbookImportMergeData(file *excelize.File, sheetName string, startCol, startRow, endCol, endRow int) []univerExportRange {
	mergeCells, err := file.GetMergeCells(sheetName)
	if err != nil {
		return nil
	}
	result := make([]univerExportRange, 0, len(mergeCells))
	for _, merge := range mergeCells {
		left, top, err := excelize.CellNameToCoordinates(merge.GetStartAxis())
		if err != nil {
			continue
		}
		right, bottom, err := excelize.CellNameToCoordinates(merge.GetEndAxis())
		if err != nil {
			continue
		}
		if right < startCol || left > endCol || bottom < startRow || top > endRow {
			continue
		}
		result = append(result, univerExportRange{
			StartRow:    maxInt(top, startRow) - startRow,
			StartColumn: maxInt(left, startCol) - startCol,
			EndRow:      minInt(bottom, endRow) - startRow,
			EndColumn:   minInt(right, endCol) - startCol,
		})
	}
	return result
}

func buildWorkbookImportFreeze(file *excelize.File, sheetName string) univerExportFreeze {
	panes, err := file.GetPanes(sheetName)
	if err != nil || !panes.Freeze {
		return univerExportFreeze{}
	}
	return univerExportFreeze{
		XSplit:      maxInt(panes.XSplit, 0),
		YSplit:      maxInt(panes.YSplit, 0),
		StartRow:    maxInt(panes.YSplit, 0),
		StartColumn: maxInt(panes.XSplit, 0),
	}
}

func buildWorkbookImportColumns(columnCount int, columnData map[string]univerExportColumn, cellData map[string]map[string]univerExportCell, styles map[string]univerStyleData) []sheetColumnPayload {
	inferredTypes := make([]string, columnCount)
	currencyCodes := make([]string, columnCount)
	for index := 0; index < columnCount; index++ {
		if column, ok := columnData[strconv.Itoa(index)]; ok {
			pattern := workbookImportNumberPattern(column.Style, styles)
			inferredTypes[index], currencyCodes[index] = inferWorkbookImportColumnFormat(pattern)
		}
	}
	formulaCounts := make([]int, columnCount)
	nonEmptyDataCounts := make([]int, columnCount)
	for rowKeyStr, row := range cellData {
		rowIdx, rowErr := strconv.Atoi(rowKeyStr)
		for columnKey, cell := range row {
			index, err := strconv.Atoi(columnKey)
			if err != nil || index < 0 || index >= columnCount {
				continue
			}
			isDataRow := rowErr == nil && rowIdx > 0
			hasFormula := strings.TrimSpace(cell.Formula) != ""
			hasValue := cell.Value != nil && strings.TrimSpace(fmt.Sprint(cell.Value)) != ""
			if isDataRow && (hasFormula || hasValue || cell.P != nil) {
				nonEmptyDataCounts[index]++
				if hasFormula {
					formulaCounts[index]++
				}
			}
			candidate, currencyCode := inferWorkbookImportColumnFormat(workbookImportNumberPattern(cell.Style, styles))
			if workbookImportColumnTypePriority(candidate) > workbookImportColumnTypePriority(inferredTypes[index]) {
				inferredTypes[index] = candidate
			}
			if currencyCodes[index] == "" {
				currencyCodes[index] = currencyCode
			}
		}
	}
	// Only classify a column as type="formula" when formulas make up at least
	// half of its non-empty data rows; a single bottom `=SUM(...)` subtotal row
	// must not turn a numeric/currency column into a formula-only column.
	for index := 0; index < columnCount; index++ {
		if formulaCounts[index] > 0 && formulaCounts[index]*2 >= nonEmptyDataCounts[index] {
			inferredTypes[index] = "formula"
		}
	}

	columns := make([]sheetColumnPayload, 0, columnCount)
	for index := 0; index < columnCount; index++ {
		key := fmt.Sprintf("col_%d", index+1)
		width := float64(sheetImportDefaultColumnWidth)
		if column, ok := columnData[strconv.Itoa(index)]; ok && column.Width > 0 {
			width = column.Width
		}
		columnType := inferredTypes[index]
		if columnType == "" {
			columnType = "text"
		}
		columns = append(columns, sheetColumnPayload{
			Key:          key,
			Name:         columnIndexLabel(index),
			Type:         columnType,
			Width:        width,
			CurrencyCode: currencyCodes[index],
		})
	}
	return columns
}

func normalizeUniverFormula(formula string) string {
	trimmed := strings.TrimSpace(formula)
	if trimmed == "" || strings.HasPrefix(trimmed, "=") {
		return trimmed
	}
	return "=" + trimmed
}

func workbookImportNumberPattern(styleRef any, styles map[string]univerStyleData) string {
	ref, ok := styleRef.(string)
	if !ok || strings.TrimSpace(ref) == "" {
		return ""
	}
	style, ok := styles[ref]
	if !ok || style.N == nil {
		return ""
	}
	return strings.TrimSpace(style.N.Pattern)
}

func inferWorkbookImportColumnFormat(pattern string) (string, string) {
	lower := strings.ToLower(strings.TrimSpace(pattern))
	if lower == "" || lower == "general" || lower == "@" || lower == "@@@" {
		return "", ""
	}
	if strings.Contains(lower, "%") {
		return "percentage", ""
	}
	if excelDateFormatTokenPattern.MatchString(lower) || strings.Contains(lower, "[h]") || strings.Contains(lower, "am/pm") || strings.Contains(lower, "a/p") {
		return "date", ""
	}
	if strings.ContainsAny(pattern, "$¥€£₹₩₽") {
		currencyCode := ""
		switch {
		case strings.Contains(pattern, "¥"):
			currencyCode = "CNY"
		case strings.Contains(pattern, "€"):
			currencyCode = "EUR"
		case strings.Contains(pattern, "£"):
			currencyCode = "GBP"
		case strings.Contains(pattern, "₹"):
			currencyCode = "INR"
		case strings.Contains(pattern, "₩"):
			currencyCode = "KRW"
		case strings.Contains(pattern, "₽"):
			currencyCode = "RUB"
		case strings.Contains(pattern, "$"):
			currencyCode = "USD"
		}
		return "currency", currencyCode
	}
	if strings.ContainsAny(lower, "0#?") {
		return "number", ""
	}
	return "", ""
}

func workbookImportColumnTypePriority(columnType string) int {
	switch columnType {
	case "formula":
		return 5
	case "date":
		return 4
	case "currency", "percentage":
		return 3
	case "number":
		return 2
	default:
		return 0
	}
}

func normalizeImportedExcelSheetName(sheetName string, index int) string {
	trimmed := strings.TrimSpace(sheetName)
	if trimmed != "" {
		return trimmed
	}
	return fmt.Sprintf("Sheet%d", index+1)
}

func convertExcelStyleToUniverStyle(style *excelize.Style) univerStyleData {
	if style == nil {
		return univerStyleData{}
	}
	result := univerStyleData{}
	if font := convertExcelFontToUniver(style.Font); font != nil {
		result = mergeUniverStyleValues(result, *font)
	}
	if bg := convertExcelFillToUniverColor(style.Fill); bg != nil {
		result.Bg = bg
	}
	if alignment := convertExcelAlignmentToUniver(style.Alignment); alignment != nil {
		result = mergeUniverStyleValues(result, *alignment)
	}
	if border := convertExcelBordersToUniver(style.Border); border != nil {
		result.Bd = border
	}
	if pattern := excelStyleNumberFormatPattern(style); pattern != "" && !strings.EqualFold(pattern, "General") {
		result.N = &univerNumberFormat{Pattern: pattern}
	}
	return result
}

var excelLocaleCurrencyPattern = regexp.MustCompile(`\[\$([^\]-]*)(?:-[^\]]+)?\]`)
var excelDateFormatTokenPattern = regexp.MustCompile(`(?i)(^|[^a-z])(y{2,4}|m{1,4}|d{1,4}|h{1,2}|s{1,2})([^a-z]|$)`)

func excelStyleNumberFormatPattern(style *excelize.Style) string {
	if style == nil {
		return ""
	}
	if style.CustomNumFmt != nil && strings.TrimSpace(*style.CustomNumFmt) != "" {
		return normalizeExcelNumberFormatPattern(*style.CustomNumFmt)
	}
	return normalizeExcelNumberFormatPattern(excelBuiltinNumberFormatPattern(style.NumFmt))
}

func normalizeExcelNumberFormatPattern(pattern string) string {
	pattern = strings.TrimSpace(pattern)
	if pattern == "" {
		return ""
	}

	var normalized strings.Builder
	inQuote := false
	for index := 0; index < len(pattern); index++ {
		current := pattern[index]
		if current == '"' {
			inQuote = !inQuote
			normalized.WriteByte(current)
			continue
		}
		if inQuote {
			normalized.WriteByte(current)
			continue
		}
		if current == '_' || current == '*' {
			if index+1 < len(pattern) {
				index++
			}
			continue
		}
		if current == '\\' && index+1 < len(pattern) {
			next := pattern[index+1]
			switch next {
			case '(', ')', '-', '+', ' ', '_', '*':
				normalized.WriteByte(next)
				index++
				continue
			}
		}
		normalized.WriteByte(current)
	}

	result := excelLocaleCurrencyPattern.ReplaceAllStringFunc(strings.TrimSpace(normalized.String()), func(token string) string {
		matches := excelLocaleCurrencyPattern.FindStringSubmatch(token)
		if len(matches) < 2 || strings.TrimSpace(matches[1]) == "" {
			return ""
		}
		return `"` + strings.TrimSpace(matches[1]) + `"`
	})
	return strings.TrimSpace(result)
}

func excelBuiltinNumberFormatPattern(numFmt int) string {
	patterns := map[int]string{
		0: "General", 1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00",
		9: "0%", 10: "0.00%", 11: "0.00E+00", 12: "# ?/?", 13: "# ??/??",
		14: "mm-dd-yy", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy",
		18: "h:mm AM/PM", 19: "h:mm:ss AM/PM", 20: "h:mm", 21: "h:mm:ss", 22: "m/d/yy h:mm",
		37: "#,##0;(#,##0)", 38: "#,##0;[Red](#,##0)",
		39: "#,##0.00;(#,##0.00)", 40: "#,##0.00;[Red](#,##0.00)",
		45: "mm:ss", 46: "[h]:mm:ss", 47: "mmss.0", 48: "##0.0E+0", 49: "@",
	}
	return patterns[numFmt]
}

func convertExcelFontToUniver(font *excelize.Font) *univerStyleData {
	if font == nil {
		return nil
	}
	result := univerStyleData{}
	if strings.TrimSpace(font.Family) != "" {
		result.FF = stringPtr(strings.TrimSpace(font.Family))
	}
	if font.Size > 0 {
		result.FS = float64Ptr(font.Size)
	}
	if font.Bold {
		result.Bl = intPtr(1)
	}
	if font.Italic {
		result.It = intPtr(1)
	}
	if strings.TrimSpace(font.Underline) != "" {
		result.Ul = &univerTextDecoration{S: intPtr(1)}
	}
	if font.Strike {
		result.St = &univerTextDecoration{S: intPtr(1)}
	}
	if color := normalizeExcelColor(font.Color); color != "" {
		result.Cl = &univerColorStyle{RGB: stringPtr(color)}
	}
	switch strings.ToLower(strings.TrimSpace(font.VertAlign)) {
	case "subscript":
		result.Va = intPtr(2)
	case "superscript":
		result.Va = intPtr(3)
	}
	if !isMeaningfulUniverStyle(&result) {
		return nil
	}
	return &result
}

func convertExcelFillToUniverColor(fill excelize.Fill) *univerColorStyle {
	if strings.ToLower(strings.TrimSpace(fill.Type)) != "pattern" || fill.Pattern == 0 || len(fill.Color) == 0 {
		return nil
	}
	if color := normalizeExcelColor(fill.Color[0]); color != "" {
		return &univerColorStyle{RGB: stringPtr(color)}
	}
	return nil
}

func convertExcelAlignmentToUniver(alignment *excelize.Alignment) *univerStyleData {
	if alignment == nil {
		return nil
	}
	result := univerStyleData{}
	switch strings.ToLower(strings.TrimSpace(alignment.Horizontal)) {
	case "center", "centercontinuous":
		result.Ht = intPtr(2)
	case "right":
		result.Ht = intPtr(3)
	case "left", "fill":
		result.Ht = intPtr(1)
	case "justify", "distributed":
		result.Ht = intPtr(4)
	}
	switch strings.ToLower(strings.TrimSpace(alignment.Vertical)) {
	case "center", "justify", "distributed":
		result.Vt = intPtr(2)
	case "bottom":
		result.Vt = intPtr(3)
	case "top":
		result.Vt = intPtr(1)
	}
	if alignment.WrapText {
		result.Tb = intPtr(3)
	} else if alignment.ShrinkToFit {
		result.Tb = intPtr(1)
	}
	if alignment.TextRotation != 0 {
		if alignment.TextRotation == 255 {
			result.Tr = &univerTextRotation{V: intPtr(1)}
		} else {
			result.Tr = &univerTextRotation{A: float64(alignment.TextRotation)}
		}
	}
	if !isMeaningfulUniverStyle(&result) {
		return nil
	}
	return &result
}

func convertExcelBordersToUniver(borders []excelize.Border) *univerBorderData {
	if len(borders) == 0 {
		return nil
	}
	result := &univerBorderData{}
	for _, border := range borders {
		side := convertExcelBorderSideToUniver(border)
		if side == nil {
			continue
		}
		switch strings.ToLower(strings.TrimSpace(border.Type)) {
		case "top":
			result.T = side
		case "right":
			result.R = side
		case "bottom":
			result.B = side
		case "left":
			result.L = side
		}
	}
	if result.T == nil && result.R == nil && result.B == nil && result.L == nil {
		return nil
	}
	return result
}

func convertExcelBorderSideToUniver(border excelize.Border) *univerBorderStyleData {
	if border.Style <= 0 {
		return nil
	}
	result := &univerBorderStyleData{S: intPtr(mapUniverBorderStyle(border.Style))}
	if color := normalizeExcelColor(border.Color); color != "" {
		result.CL = &univerColorStyle{RGB: stringPtr(color)}
	}
	return result
}

func mapUniverBorderStyle(excelStyle int) int {
	switch excelStyle {
	case 1:
		return 1
	case 7:
		return 2
	case 4:
		return 3
	case 3:
		return 4
	case 9:
		return 5
	case 11:
		return 6
	case 6:
		return 7
	case 2:
		return 8
	case 8:
		return 9
	case 10:
		return 10
	case 12:
		return 11
	case 13:
		return 12
	case 5:
		return 13
	default:
		return 1
	}
}

func mergeUniverStyleValues(base, overlay univerStyleData) univerStyleData {
	merged := mergeUniverStyles(&base, &overlay)
	if merged == nil {
		return univerStyleData{}
	}
	return *merged
}

func normalizeExcelColor(value string) string {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return ""
	}
	trimmed = strings.TrimPrefix(trimmed, "#")
	if len(trimmed) == 8 {
		trimmed = trimmed[2:]
	}
	if len(trimmed) != 6 {
		return ""
	}
	for _, r := range trimmed {
		if !((r >= '0' && r <= '9') || (r >= 'a' && r <= 'f') || (r >= 'A' && r <= 'F')) {
			return ""
		}
	}
	return "#" + strings.ToUpper(trimmed)
}

func excelColumnWidthToUniver(width float64) float64 {
	if width <= 0 {
		return sheetImportDefaultColumnWidth
	}
	return width * 8
}

func excelRowHeightToUniver(height float64) float64 {
	if height <= 0 {
		return sheetImportDefaultRowHeight
	}
	return height * 4 / 3
}

func minInt(left, right int) int {
	if left < right {
		return left
	}
	return right
}

func maxInt(left, right int) int {
	if left > right {
		return left
	}
	return right
}
