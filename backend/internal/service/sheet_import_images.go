package service

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/xml"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"math"
	"net/http"
	"path"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode/utf16"

	"github.com/xuri/excelize/v2"
	_ "golang.org/x/image/webp"
)

const (
	sheetImportMaxImagesPerSheet = 400
	sheetImportMaxImageBytes     = 15 << 20
	sheetImportMinImageRowHeight = 76.0
)

var (
	excelDispImgFormulaPattern = regexp.MustCompile(`(?i)=?\s*(?:_xlfn\.)?DISPIMG\s*\(\s*"([^"]+)"`)
	excelImageFuncPattern      = regexp.MustCompile(`(?i)=?\s*(?:_xlfn\.)?IMAGE\s*\(\s*"([^"]+)"`)
)

type importedExcelImage struct {
	Col         int // 1-based Excel column
	Row         int // 1-based Excel row
	Name        string
	ContentType string
	Data        []byte
	SourceURL   string // optional external URL when =IMAGE("https://...")
}

type sheetImageCoord struct {
	Row int // 1-based
	Col int // 1-based
}

type preparedSheetCellImage struct {
	DrawingID string
	Title     string
	SourceURL string
	SourceTyp string // "URL" or "BASE64"
	Width     float64
	Height    float64
}

// extractSheetImportImages collects every image attached to a worksheet:
//  1. Standard Excel drawing pictures (twoCellAnchor / oneCellAnchor)
//  2. WPS & Excel 365 embedded cell images via =DISPIMG("ID_xxx", ...) + xl/cellimages.xml
//  3. Embedded OLE package images (Excel "插入对象")
func extractSheetImportImages(rawZip []byte, file *excelize.File, sheetName string) map[sheetImageCoord][]importedExcelImage {
	result := make(map[sheetImageCoord][]importedExcelImage)
	seenAtCell := make(map[string]bool)
	total := 0

	appendImg := func(col, row int, img importedExcelImage) {
		if col < 1 || row < 1 || total >= sheetImportMaxImagesPerSheet {
			return
		}
		if len(img.Data) == 0 && strings.TrimSpace(img.SourceURL) == "" {
			return
		}
		if len(img.Data) > sheetImportMaxImageBytes {
			return
		}
		sum := sha256.Sum256(img.Data)
		dedupKey := fmt.Sprintf("%d:%d:%s:%s", row, col, hex.EncodeToString(sum[:8]), strings.TrimSpace(img.SourceURL))
		if seenAtCell[dedupKey] {
			return
		}
		seenAtCell[dedupKey] = true
		img.Col = col
		img.Row = row
		key := sheetImageCoord{Row: row, Col: col}
		result[key] = append(result[key], img)
		total++
	}

	// 1. Standard Excel pictures via excelize.
	if cells, err := file.GetPictureCells(sheetName); err == nil {
		sort.Strings(cells)
		for _, cell := range cells {
			col, row, err := excelize.CellNameToCoordinates(cell)
			if err != nil {
				continue
			}
			pictures, err := file.GetPictures(sheetName, cell)
			if err != nil {
				continue
			}
			for index, pic := range pictures {
				if len(pic.File) == 0 {
					continue
				}
				contentType := detectSheetImportImageContentType(pic.File, pic.Extension)
				if contentType == "" {
					continue
				}
				ext := pic.Extension
				if ext == "" {
					ext = imageExtForContentType(contentType)
				}
				name := fmt.Sprintf("excel-%s-%d%s", strings.ToLower(cell), index+1, ext)
				appendImg(col, row, importedExcelImage{
					Name:        name,
					ContentType: contentType,
					Data:        pic.File,
				})
			}
		}
	}

	// 2. WPS / Excel 365 embedded cell images: xl/cellimages.xml + =DISPIMG("ID_xxx", 1).
	if len(rawZip) > 0 {
		dispImages := extractWPSCellImagesMap(rawZip)
		if len(dispImages) > 0 {
			if rows, err := file.GetRows(sheetName, excelize.Options{RawCellValue: true}); err == nil {
				for rowIdx, rowCells := range rows {
					excelRow := rowIdx + 1
					for colIdx := range rowCells {
						excelCol := colIdx + 1
						axis, _ := excelize.CoordinatesToCellName(excelCol, excelRow)
						formula, _ := file.GetCellFormula(sheetName, axis)
						candidate := formula
						if candidate == "" {
							candidate = rowCells[colIdx]
						}
						if id, ok := extractDispImgID(candidate); ok {
							if img, exists := dispImages[id]; exists {
								appendImg(excelCol, excelRow, img)
							}
						}
					}
				}
			}
		}

		// 3. Embedded OLE package images (e.g. 插入对象).
		if oleByRow, _, err := tradeSheetEmbeddedFiles(rawZip, sheetName); err == nil && len(oleByRow) > 0 {
			oleCols := extractOLEObjectColumns(rawZip, sheetName)
			rowKeys := make([]int, 0, len(oleByRow))
			for row := range oleByRow {
				rowKeys = append(rowKeys, row)
			}
			sort.Ints(rowKeys)
			for _, row := range rowKeys {
				cols := oleCols[row]
				for idx, img := range oleByRow[row] {
					targetCol := 1
					if idx < len(cols) && cols[idx] >= 1 {
						targetCol = cols[idx]
					} else if len(cols) > 0 && cols[0] >= 1 {
						targetCol = cols[0]
					}
					appendImg(targetCol, row, importedExcelImage{
						Name:        firstNonEmpty(img.name, fmt.Sprintf("ole-r%d-%d%s", row, idx+1, imageExtForContentType(img.contentType))),
						ContentType: img.contentType,
						Data:        img.data,
					})
				}
			}
		}
	}

	return result
}

func extractDispImgID(text string) (string, bool) {
	if text == "" {
		return "", false
	}
	match := excelDispImgFormulaPattern.FindStringSubmatch(text)
	if len(match) < 2 {
		return "", false
	}
	id := strings.TrimSpace(match[1])
	return id, id != ""
}

func isDispImgFormula(formula string) bool {
	_, ok := extractDispImgID(formula)
	return ok
}

// extractWPSCellImagesMap parses xl/cellimages.xml and xl/_rels/cellimages.xml.rels
// from an xlsx archive, mapping DISPIMG image IDs (e.g. "ID_8F3A...") to raw image bytes.
func extractWPSCellImagesMap(rawZip []byte) map[string]importedExcelImage {
	archive, err := zip.NewReader(bytes.NewReader(rawZip), int64(len(rawZip)))
	if err != nil {
		return nil
	}
	zipFiles := make(map[string]*zip.File, len(archive.File))
	for _, f := range archive.File {
		zipFiles[strings.ToLower(f.Name)] = f
	}
	readZipFile := func(target string) ([]byte, error) {
		f := zipFiles[strings.ToLower(strings.TrimPrefix(path.Clean(target), "/"))]
		if f == nil {
			return nil, fmt.Errorf("missing %s", target)
		}
		rc, err := f.Open()
		if err != nil {
			return nil, err
		}
		defer rc.Close()
		return io.ReadAll(io.LimitReader(rc, sheetImportMaxImageBytes))
	}

	cellImagesXML, err := readZipFile("xl/cellimages.xml")
	if err != nil {
		return nil
	}
	relsXML, err := readZipFile("xl/_rels/cellimages.xml.rels")
	if err != nil {
		return nil
	}
	rels := tradeSheetRelationships(relsXML, "xl")
	if len(rels) == 0 {
		return nil
	}

	// Parse <etc:cellImage> entries using token streaming so namespace prefixes
	// (xdr:, a:, r:, etc:) never break decoding.
	decoder := xml.NewDecoder(bytes.NewReader(cellImagesXML))
	out := make(map[string]importedExcelImage)
	inCellImage := false
	currentID := ""
	currentEmbed := ""

	flush := func() {
		if currentID == "" || currentEmbed == "" {
			return
		}
		target := rels[currentEmbed]
		if target == "" {
			return
		}
		imgBytes, readErr := readZipFile(target)
		if readErr != nil || len(imgBytes) == 0 {
			return
		}
		ext := path.Ext(target)
		contentType := detectSheetImportImageContentType(imgBytes, ext)
		if contentType == "" {
			return
		}
		out[currentID] = importedExcelImage{
			Name:        firstNonEmpty(path.Base(target), currentID+imageExtForContentType(contentType)),
			ContentType: contentType,
			Data:        imgBytes,
		}
	}

	for {
		tok, tokErr := decoder.Token()
		if tokErr != nil {
			break
		}
		switch elem := tok.(type) {
		case xml.StartElement:
			local := strings.ToLower(elem.Name.Local)
			if local == "cellimage" {
				inCellImage = true
				currentID = ""
				currentEmbed = ""
			} else if inCellImage {
				if local == "cnvpr" {
					for _, attr := range elem.Attr {
						if strings.EqualFold(attr.Name.Local, "name") && strings.TrimSpace(attr.Value) != "" {
							currentID = strings.TrimSpace(attr.Value)
						}
					}
				} else if local == "blip" {
					for _, attr := range elem.Attr {
						if strings.EqualFold(attr.Name.Local, "embed") && strings.TrimSpace(attr.Value) != "" {
							currentEmbed = strings.TrimSpace(attr.Value)
						}
					}
				}
			}
		case xml.EndElement:
			if strings.EqualFold(elem.Name.Local, "cellimage") {
				flush()
				inCellImage = false
				currentID = ""
				currentEmbed = ""
			}
		}
	}
	return out
}

var sheetImportOleAnchorPattern = regexp.MustCompile(`(?s)<(?:\w+:)?oleObject\b[^>]*>.*?<(?:\w+:)?from>.*?<(?:\w+:)?col>(\d+)</(?:\w+:)?col>.*?<(?:\w+:)?row>(\d+)</(?:\w+:)?row>`)

func extractOLEObjectColumns(rawZip []byte, sheetName string) map[int][]int {
	archive, err := zip.NewReader(bytes.NewReader(rawZip), int64(len(rawZip)))
	if err != nil {
		return nil
	}
	files := map[string]*zip.File{}
	for _, f := range archive.File {
		files[f.Name] = f
	}
	read := func(name string) ([]byte, error) {
		f := files[name]
		if f == nil {
			return nil, fmt.Errorf("missing %s", name)
		}
		rc, err := f.Open()
		if err != nil {
			return nil, err
		}
		defer rc.Close()
		return io.ReadAll(io.LimitReader(rc, TradeOrderSheetMaxBytes))
	}
	sheetPath, err := tradeSheetXMLPath(read, sheetName)
	if err != nil {
		return nil
	}
	sheetXML, err := read(sheetPath)
	if err != nil {
		return nil
	}
	colsByRow := map[int][]int{}
	for _, match := range sheetImportOleAnchorPattern.FindAllSubmatch(sheetXML, -1) {
		zeroCol, _ := strconv.Atoi(string(match[1]))
		zeroRow, _ := strconv.Atoi(string(match[2]))
		colsByRow[zeroRow+1] = append(colsByRow[zeroRow+1], zeroCol+1)
	}
	return colsByRow
}

func detectSheetImportImageContentType(data []byte, ext string) string {
	if len(data) == 0 {
		return ""
	}
	detected := http.DetectContentType(data)
	if strings.HasPrefix(detected, "image/") {
		return detected
	}
	switch strings.ToLower(strings.TrimSpace(ext)) {
	case ".png":
		return "image/png"
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".gif":
		return "image/gif"
	case ".webp":
		return "image/webp"
	case ".bmp":
		return "image/bmp"
	}
	return ""
}

func imageExtForContentType(contentType string) string {
	switch strings.ToLower(strings.TrimSpace(contentType)) {
	case "image/png":
		return ".png"
	case "image/jpeg":
		return ".jpg"
	case "image/gif":
		return ".gif"
	case "image/webp":
		return ".webp"
	case "image/bmp":
		return ".bmp"
	default:
		return ".png"
	}
}

func measureImageNaturalSize(data []byte) (float64, float64) {
	if len(data) == 0 {
		return 72, 72
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 {
		return 72, 72
	}
	return float64(cfg.Width), float64(cfg.Height)
}

func fitImageToCellBox(natW, natH, boxW, boxH float64) (float64, float64) {
	if natW <= 0 || natH <= 0 {
		natW, natH = 72, 72
	}
	maxW := math.Max(48, boxW-8)
	maxH := math.Max(48, boxH-8)
	scale := math.Min(maxW/natW, maxH/natH)
	if scale > 1 {
		scale = 1
	}
	w := math.Max(24, math.Round(natW*scale))
	h := math.Max(24, math.Round(natH*scale))
	return w, h
}

func prepareSheetCellImages(
	uploadSvc *UploadService,
	userID int64,
	images []importedExcelImage,
	cellWidth, cellHeight float64,
	idSeed string,
) []preparedSheetCellImage {
	prepared := make([]preparedSheetCellImage, 0, len(images))
	for idx, img := range images {
		natW, natH := measureImageNaturalSize(img.Data)
		renderW, renderH := fitImageToCellBox(natW, natH, cellWidth, cellHeight)
		drawingID := fmt.Sprintf("impimg_%s_%d", idSeed, idx+1)
		title := firstNonEmpty(img.Name, drawingID+".png")

		if strings.TrimSpace(img.SourceURL) != "" && len(img.Data) == 0 {
			prepared = append(prepared, preparedSheetCellImage{
				DrawingID: drawingID,
				Title:     title,
				SourceURL: strings.TrimSpace(img.SourceURL),
				SourceTyp: "URL",
				Width:     renderW,
				Height:    renderH,
			})
			continue
		}

		if uploadSvc != nil && userID > 0 {
			if _, url, err := uploadSvc.StoreOrReuseFile(title, img.ContentType, img.Data, userID); err == nil && url != "" {
				prepared = append(prepared, preparedSheetCellImage{
					DrawingID: drawingID,
					Title:     title,
					SourceURL: url,
					SourceTyp: "URL",
					Width:     renderW,
					Height:    renderH,
				})
				continue
			}
		}

		// Fallback when object storage is unavailable (or unit tests): inline data URI.
		if len(img.Data) <= 2<<20 {
			dataURI := fmt.Sprintf("data:%s;base64,%s", img.ContentType, base64.StdEncoding.EncodeToString(img.Data))
			prepared = append(prepared, preparedSheetCellImage{
				DrawingID: drawingID,
				Title:     title,
				SourceURL: dataURI,
				SourceTyp: "BASE64",
				Width:     renderW,
				Height:    renderH,
			})
		}
	}
	return prepared
}

// buildUniverCellImageDocument constructs the exact Univer IDocumentData snapshot
// produced by @univerjs/sheets-drawing-ui's insertCellImageByUrl so imported
// Excel/WPS images render natively inside Univer cells on first load.
func buildUniverCellImageDocument(images []preparedSheetCellImage, trailingText string) map[string]any {
	if len(images) == 0 {
		return nil
	}
	trailingText = strings.ReplaceAll(strings.ReplaceAll(trailingText, "\r\n", "\n"), "\r", "\n")

	var stream strings.Builder
	customBlocks := make([]map[string]any, 0, len(images))
	drawings := make(map[string]any, len(images))
	drawingsOrder := make([]string, 0, len(images))

	for idx, img := range images {
		stream.WriteByte('\b')
		customBlocks = append(customBlocks, map[string]any{
			"startIndex": idx,
			"blockId":    img.DrawingID,
		})
		drawingsOrder = append(drawingsOrder, img.DrawingID)
		drawings[img.DrawingID] = map[string]any{
			"unitId":          "d",
			"subUnitId":       "d",
			"drawingId":       img.DrawingID,
			"drawingType":     0, // DrawingTypeEnum.DRAWING_IMAGE
			"imageSourceType": img.SourceTyp,
			"source":          img.SourceURL,
			"transform": map[string]any{
				"left":   0,
				"top":    0,
				"width":  img.Width,
				"height": img.Height,
			},
			"docTransform": map[string]any{
				"size": map[string]any{
					"width":  img.Width,
					"height": img.Height,
				},
				"positionH": map[string]any{
					"relativeFrom": 0, // ObjectRelativeFromH.PAGE
					"posOffset":    0,
				},
				"positionV": map[string]any{
					"relativeFrom": 1, // ObjectRelativeFromV.PARAGRAPH
					"posOffset":    0,
				},
				"angle": 0,
			},
			"behindDoc":   0,
			"title":       img.Title,
			"description": "",
			"layoutType":  0, // PositionedObjectLayoutType.INLINE
			"wrapText":    0, // WrapTextType.BOTH_SIDES
			"distB":       0,
			"distL":       0,
			"distR":       0,
			"distT":       0,
		}
	}

	if trailingText != "" {
		stream.WriteString(trailingText)
	}
	// Univer document offsets are UTF-16 code unit indices (matching JS string.length).
	contentUTF16Len := len(utf16.Encode([]rune(stream.String())))
	stream.WriteString("\r\n")

	seed := images[0].DrawingID
	return map[string]any{
		"id": "d",
		"body": map[string]any{
			"dataStream":   stream.String(),
			"textRuns":     []any{},
			"customBlocks": customBlocks,
			"paragraphs": []map[string]any{
				{
					"startIndex":     contentUTF16Len,
					"paragraphId":    "p_" + seed,
					"paragraphStyle": map[string]any{"horizontalAlign": 2},
				},
			},
			"sectionBreaks": []map[string]any{
				{
					"sectionId":  "s_" + seed,
					"startIndex": contentUTF16Len + 1,
				},
			},
		},
		"documentStyle": map[string]any{
			"textStyle":               map[string]any{},
			"defaultParagraphStyle":   map[string]any{"horizontalAlign": 2},
			"pageSize":                map[string]any{"width": nil, "height": nil},
			"documentFlavor":          0,
			"marginTop":               2,
			"marginBottom":            2,
			"marginLeft":              2,
			"marginRight":             2,
			"paragraphLineGapDefault": 0,
			"renderConfig": map[string]any{
				"horizontalAlign": 2,
				"verticalAlign":   2,
				"centerAngle":     0,
				"vertexAngle":     0,
				"wrapStrategy":    3,
			},
		},
		"drawings":      drawings,
		"drawingsOrder": drawingsOrder,
	}
}

// buildUniverRichTextDocument converts multi-run Excel rich text into a Univer
// IDocumentData cell snapshot so mixed colors/bold/italic inside one cell survive import.
func buildUniverRichTextDocument(runs []excelize.RichTextRun, seed string) map[string]any {
	if len(runs) <= 1 {
		return nil
	}
	hasStyledRun := false
	for _, run := range runs {
		if run.Font != nil {
			if run.Font.Bold || run.Font.Italic || run.Font.Strike || strings.TrimSpace(run.Font.Underline) != "" || normalizeExcelColor(run.Font.Color) != "" || run.Font.Size > 0 {
				hasStyledRun = true
				break
			}
		}
	}
	if !hasStyledRun {
		return nil
	}

	var stream strings.Builder
	textRuns := make([]map[string]any, 0, len(runs))
	offset := 0
	for _, run := range runs {
		text := strings.ReplaceAll(strings.ReplaceAll(run.Text, "\r\n", "\n"), "\r", "\n")
		if text == "" {
			continue
		}
		length := len(utf16.Encode([]rune(text)))
		stream.WriteString(text)
		ts := map[string]any{}
		if run.Font != nil {
			if run.Font.Bold {
				ts["bl"] = 1
			}
			if run.Font.Italic {
				ts["it"] = 1
			}
			if run.Font.Strike {
				ts["st"] = map[string]any{"s": 1}
			}
			if strings.TrimSpace(run.Font.Underline) != "" {
				ts["ul"] = map[string]any{"s": 1}
			}
			if strings.TrimSpace(run.Font.Family) != "" {
				ts["ff"] = strings.TrimSpace(run.Font.Family)
			}
			if run.Font.Size > 0 {
				ts["fs"] = run.Font.Size
			}
			if c := normalizeExcelColor(run.Font.Color); c != "" {
				ts["cl"] = map[string]any{"rgb": c}
			}
		}
		if len(ts) > 0 {
			textRuns = append(textRuns, map[string]any{
				"st": offset,
				"ed": offset + length,
				"ts": ts,
			})
		}
		offset += length
	}
	if offset == 0 || len(textRuns) == 0 {
		return nil
	}
	stream.WriteString("\r\n")
	return map[string]any{
		"id": "d",
		"body": map[string]any{
			"dataStream": stream.String(),
			"textRuns":   textRuns,
			"paragraphs": []map[string]any{
				{
					"startIndex":  offset,
					"paragraphId": "pr_" + seed,
				},
			},
			"sectionBreaks": []map[string]any{
				{
					"sectionId":  "sr_" + seed,
					"startIndex": offset + 1,
				},
			},
		},
		"documentStyle": map[string]any{
			"textStyle":               map[string]any{},
			"pageSize":                map[string]any{"width": nil, "height": nil},
			"documentFlavor":          0,
			"marginTop":               2,
			"marginBottom":            2,
			"marginLeft":              2,
			"marginRight":             2,
			"paragraphLineGapDefault": 0,
		},
	}
}
