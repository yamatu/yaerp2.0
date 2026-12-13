package service

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"log"
	"regexp"
	"strings"
	"sync"
	"unicode"

	"yaerp/internal/model"
	"yaerp/internal/repo"

	"github.com/disintegration/imaging"
)

var (
	ErrGalleryOCRAccessDenied = errors.New("没有访问该图库图片的权限")
	ErrGalleryOCREditDenied   = errors.New("没有编辑该图片 OCR 型号标签的权限")
)

// Industrial SKU / part number regexes tuned for automation equipment
// (Fanuc, Siemens, ABB, Mitsubishi, Schneider, Festo, Phoenix Contact, Allen-Bradley, Omron, Yaskawa, etc.).
var (
	// Compound alphanumeric codes containing separators like '-', '/', '#', '.'
	// Examples: A660-2005-T506#L14R03, 6SL3120-1TE22-4AC0, 3HAC028357-001, CPV10-GE-MP-8, FX5U-32MT/ES
	compoundSKURegex = regexp.MustCompile(`\b[A-Za-z0-9]{2,12}(?:[-/#.][A-Za-z0-9]{1,14}){1,5}\b`)
	// Mixed alphanumeric codes without separators (must contain both letter and digit, length 5..24)
	// Examples: DSQC679, 6ES7315, E3Z81, SGMJV04ADA61, Q06UDEHCPU
	compactAlphaNumSKURegex = regexp.MustCompile(`\b(?:[A-Za-z]+[0-9][A-Za-z0-9]*|[0-9]+[A-Za-z][A-Za-z0-9]*)\b`)
	// Pure numeric part codes (6..9 digits) typically used by Phoenix Contact / WAGO / Festo
	// Examples: 1062540, 2866750
	numericSKURegex = regexp.MustCompile(`\b[0-9]{6,9}\b`)
	// Label-cued numeric part numbers in full OCR text (e.g. "P/N: 1062540", "Art.No 2866750", "Part # 1062540")
	cuedNumericSKURegex = regexp.MustCompile(`(?i)(?:p/?n|part\s*(?:no|num|number|#)?|art\.?\s*(?:no|nr)?|sku|order\s*(?:no|code)|cat\.?\s*no|型号|料号|货号|编码)[:：\s#-]*([0-9]{5,10})\b`)
	// Noise patterns to exclude from filename/text SKU extraction
	dateLikeNumericRegex   = regexp.MustCompile(`^(?:19|20)\d{6}$`)
	timestampNumericRegex  = regexp.MustCompile(`^\d{10,}$`)
	resolutionNoiseRegex   = regexp.MustCompile(`(?i)^\d{3,4}[xX]\d{3,4}$`)
	genericFilePrefixRegex = regexp.MustCompile(`(?i)^(?:IMG|DSC|PXL|MVIMG|VID|Screenshot|WXWork|mmexport|WeChat|WhatsApp|photo|image|pic|file|upload|temp|copy|scan)[-_]?\d+`)
)

// CompactSKU strips every non-alphanumeric character and uppercases ASCII letters
// so searches like "6sl31201te22" or "6SL3120 1TE22" match "6SL3120-1TE22-4AC0".
func CompactSKU(raw string) string {
	var b strings.Builder
	b.Grow(len(raw))
	for _, r := range raw {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(unicode.ToUpper(r))
		}
	}
	return b.String()
}

func isLikelyNoiseToken(tok string) bool {
	upper := strings.ToUpper(strings.TrimSpace(tok))
	if len(upper) < 4 || len(upper) > 40 {
		return true
	}
	if resolutionNoiseRegex.MatchString(upper) || genericFilePrefixRegex.MatchString(upper) {
		return true
	}
	if dateLikeNumericRegex.MatchString(upper) || timestampNumericRegex.MatchString(upper) {
		return true
	}
	// Reject ISO dates like 2026-12-13 or 2026/12/13 or 12-13-2026
	if matched, _ := regexp.MatchString(`^(?:19|20)\d{2}[-/.]\d{1,2}[-/.]\d{1,2}$`, upper); matched {
		return true
	}
	if matched, _ := regexp.MatchString(`^\d{1,2}[-/.]\d{1,2}[-/.](?:19|20)\d{2}$`, upper); matched {
		return true
	}
	// Reject times like 16-01-21 or 16:01:21
	if matched, _ := regexp.MatchString(`^\d{1,2}[-:]\d{2}[-:]\d{2}$`, upper); matched {
		return true
	}
	// Reject voltage/frequency/weight specs like 24VDC, 220VAC, 50HZ, 100KG, 500MA, 10MM, 200W
	if matched, _ := regexp.MatchString(`^\d+(?:\.\d+)?(?:V|VDC|VAC|KV|MV|A|MA|HZ|KHZ|MHZ|W|KW|MW|KG|MG|MM|CM|UM|NM|RPM|BAR|PSI|MPA|MB|GB|KB|PX|DPI|PCS|QTY)$`, upper); matched {
		return true
	}
	// Reject common URL/file extensions or pure version strings like V1.0 / R2.3
	if matched, _ := regexp.MatchString(`^(?:V|VER|REV)\d+(?:\.\d+)*$`, upper); matched {
		return true
	}
	// Must contain at least one digit (pure words like "SIEMENS-CHINA" are brand/text, not SKU)
	hasDigit := false
	for _, r := range upper {
		if r >= '0' && r <= '9' {
			hasDigit = true
			break
		}
	}
	return !hasDigit
}

func cleanCandidateSKU(raw string) string {
	s := strings.TrimSpace(raw)
	s = strings.Trim(s, ".,;:()[]{}<>\"'`~*!?")
	s = strings.TrimSpace(s)
	return strings.ToUpper(s)
}

// ExtractIndustrialSKUs extracts and deduplicates industrial part numbers/SKUs
// from explicit SKU lists, OCR text, and filenames.
func ExtractIndustrialSKUs(explicitSKUs []string, ocrText string, filename string) []string {
	seenCompact := make(map[string]struct{}, 16)
	out := make([]string, 0, 12)

	addToken := func(raw string, allowPureNumeric bool) {
		tok := cleanCandidateSKU(raw)
		if tok == "" {
			return
		}
		if len(tok) < 4 || len(tok) > 40 {
			return
		}
		if !allowPureNumeric && numericSKURegex.MatchString(tok) {
			return
		}
		if isLikelyNoiseToken(tok) {
			return
		}
		compact := CompactSKU(tok)
		if len(compact) < 4 {
			return
		}
		if _, dup := seenCompact[compact]; dup {
			return
		}
		seenCompact[compact] = struct{}{}
		out = append(out, tok)
	}

	// 1. Explicit SKUs returned by Vision AI or entered by user have top priority
	for _, s := range explicitSKUs {
		for _, part := range strings.FieldsFunc(s, func(r rune) bool {
			return r == ',' || r == ';' || r == '\n' || r == '\r' || r == '，' || r == '；'
		}) {
			trimmed := strings.TrimSpace(part)
			if trimmed == "" {
				continue
			}
			// Keep multi-word only if there is no whitespace; otherwise split spaces
			if strings.ContainsAny(trimmed, " \t") {
				for _, sub := range strings.Fields(trimmed) {
					addToken(sub, true)
				}
			} else {
				addToken(trimmed, true)
			}
		}
	}

	// 2. Scan OCR full text for compound part numbers, cued numeric part numbers, and mixed alphanumeric codes
	if strings.TrimSpace(ocrText) != "" {
		for _, m := range compoundSKURegex.FindAllString(ocrText, 40) {
			addToken(m, false)
		}
		for _, sub := range cuedNumericSKURegex.FindAllStringSubmatch(ocrText, 20) {
			if len(sub) > 1 {
				addToken(sub[1], true)
			}
		}
		for _, m := range compactAlphaNumSKURegex.FindAllString(ocrText, 40) {
			if len(m) >= 5 {
				addToken(m, false)
			}
		}
	}

	// 3. Scan filename (without extension) for SKU codes too
	baseName := strings.TrimSpace(filename)
	if dot := strings.LastIndex(baseName, "."); dot > 0 {
		baseName = baseName[:dot]
	}
	if baseName != "" {
		// Replace underscores used as separators in filenames when scanning
		normalizedFile := strings.ReplaceAll(baseName, "_", " ")
		for _, m := range compoundSKURegex.FindAllString(baseName, 16) {
			addToken(m, false)
		}
		for _, m := range compoundSKURegex.FindAllString(normalizedFile, 16) {
			addToken(m, false)
		}
		for _, m := range compactAlphaNumSKURegex.FindAllString(normalizedFile, 16) {
			if len(m) >= 5 {
				addToken(m, false)
			}
		}
		// Pure numeric SKU filenames like "1062540.jpg" or "1062540_front.png"
		for _, m := range numericSKURegex.FindAllString(normalizedFile, 8) {
			addToken(m, true)
		}
	}

	if len(out) > 24 {
		out = out[:24]
	}
	return out
}

// BuildSKUCompactIndex creates a space-separated compact alphanumeric string
// for fast dash-insensitive / case-insensitive SQL substring search.
func BuildSKUCompactIndex(skus []string, filename string) string {
	parts := make([]string, 0, len(skus)*2+2)
	seen := make(map[string]struct{}, len(skus)*2+2)
	add := func(v string) {
		c := CompactSKU(v)
		if len(c) < 3 {
			return
		}
		if _, ok := seen[c]; ok {
			return
		}
		seen[c] = struct{}{}
		parts = append(parts, c)
	}
	for _, sku := range skus {
		add(sku)
		// Also index segments split on '#' or '/' (e.g. A660-2005-T506#L14R03 -> A6602005T506 & L14R03)
		for _, seg := range strings.FieldsFunc(sku, func(r rune) bool { return r == '#' || r == '/' }) {
			add(seg)
		}
	}
	if base := strings.TrimSpace(filename); base != "" {
		if dot := strings.LastIndex(base, "."); dot > 0 {
			base = base[:dot]
		}
		add(base)
	}
	return strings.Join(parts, " ")
}

type VisionOCROutput struct {
	SKUs     []string `json:"skus"`
	Brand    string   `json:"brand"`
	Summary  string   `json:"summary"`
	FullText string   `json:"full_text"`
}

func (s *AIService) ResolveVisionAssistant() (*activeAIAssistant, error) {
	assistant, err := scanActiveAIAssistant(s.db.QueryRow(
		`SELECT ` + aiAssistantSelectColumns + `
		 FROM ai_assistants
		 WHERE enabled = TRUE AND supports_vision = TRUE
		 ORDER BY is_default DESC, id
		 LIMIT 1`,
	))
	if err == nil {
		return assistant, nil
	}
	return nil, fmt.Errorf("未配置支持视觉识别(Vision)的 AI 助手，请在「系统管理 → AI 助手」中开启视觉能力")
}

func prepareOCRImageForVision(raw []byte, mimeType string) ([]byte, string) {
	decoded, err := imaging.Decode(bytes.NewReader(raw), imaging.AutoOrientation(true))
	if err != nil {
		// Fall back to original bytes if format isn't decodable by Go stdlib/imaging
		if strings.TrimSpace(mimeType) == "" {
			mimeType = "image/jpeg"
		}
		return raw, mimeType
	}
	bounds := decoded.Bounds()
	w, h := bounds.Dx(), bounds.Dy()
	const maxEdge = 1800
	processed := decoded
	if w > maxEdge || h > maxEdge {
		processed = imaging.Fit(decoded, maxEdge, maxEdge, imaging.Lanczos)
	}
	// Flatten alpha onto crisp white background so transparent PNG labels remain readable
	bg := imaging.New(processed.Bounds().Dx(), processed.Bounds().Dy(), color.NRGBA{R: 255, G: 255, B: 255, A: 255})
	flattened := imaging.Overlay(bg, processed, image.Pt(0, 0), 1)
	var buf bytes.Buffer
	if err := imaging.Encode(&buf, flattened, imaging.JPEG, imaging.JPEGQuality(88)); err != nil {
		return raw, mimeType
	}
	return buf.Bytes(), "image/jpeg"
}

func parseVisionOCRJSON(reply string) *VisionOCROutput {
	trimmed := strings.TrimSpace(reply)
	if trimmed == "" {
		return &VisionOCROutput{}
	}
	// Strip markdown ```json ... ``` fences if present
	candidate := trimmed
	if start := strings.Index(candidate, "{"); start >= 0 {
		if end := strings.LastIndex(candidate, "}"); end > start {
			candidate = candidate[start : end+1]
		}
	}
	var parsed VisionOCROutput
	if err := json.Unmarshal([]byte(candidate), &parsed); err == nil {
		parsed.Brand = strings.TrimSpace(parsed.Brand)
		parsed.Summary = strings.TrimSpace(parsed.Summary)
		parsed.FullText = strings.TrimSpace(parsed.FullText)
		if parsed.FullText == "" && len(parsed.SKUs) > 0 {
			parsed.FullText = strings.Join(parsed.SKUs, " ")
		}
		return &parsed
	}
	return &VisionOCROutput{
		FullText: trimmed,
	}
}

const galleryOCRSystemPrompt = `你是工业自动化备件与外贸供应链高级 OCR 铭牌识别引擎。
你的任务是从图片中极其精准地提取所有产品型号、料号、SKU、订单号、品牌以及完整文字信息（包括金属铭牌、西门子/发那科/ABB/三菱/施耐德/费斯托/菲尼克斯/欧姆龙/罗克韦尔贴纸、包装箱标签、装箱单、运单、发票与电路板丝印）。

严格要求：
1. 必须仅输出一个合法 JSON 对象，不要包含任何额外解释或 Markdown 代码块以外的文字。
2. JSON 结构必须为：
{
  "skus": ["提取出的全部精准型号/料号/Part Number，严格保留横杠(-)、斜杠(/)、井号(#)和字母数字大小写，如 A660-2005-T506#L14R03、6SL3120-1TE22-4AC0、DSQC679、3HAC028357-001、1062540"],
  "brand": "检测到的主品牌（如 SIEMENS / FANUC / ABB / PHOENIX CONTACT / FESTO / MITSUBISHI / OMRON / ALLEN-BRADLEY，没有则为空字符串）",
  "summary": "简明中文产品/标签一句话描述（不超过40字，如：ABB 示教器触摸屏 DSQC679 装箱标签）",
  "full_text": "图片中识别到的全部可读文字，按行保留，不要漏掉数字编码、规格参数、数量和客户/国家信息"
}
3. 仔细区分易混淆字符：数字 0 与字母 O，数字 1 与字母 I/L，数字 5 与字母 S，数字 8 与字母 B。
4. 如果图片里没有明显型号，skus 返回空数组 []，但在 full_text 和 summary 中如实描述图片内容。`

func (s *AIService) ExtractGalleryOCRFromImage(imageBytes []byte, mimeType, filename string) (*VisionOCROutput, string, error) {
	assistant, err := s.ResolveVisionAssistant()
	if err != nil {
		return nil, "", err
	}
	optimizedBytes, finalMime := prepareOCRImageForVision(imageBytes, mimeType)
	if len(optimizedBytes) > 8*1024*1024 {
		return nil, "", fmt.Errorf("图片体积超过 8MB，无法发送给视觉 OCR 模型")
	}
	dataURL := fmt.Sprintf("data:%s;base64,%s", finalMime, base64.StdEncoding.EncodeToString(optimizedBytes))
	userPrompt := "请对这张图库图片执行高精度工业型号与全文本 OCR 识别，并严格返回指定 JSON。"
	if strings.TrimSpace(filename) != "" {
		userPrompt += fmt.Sprintf("\n参考文件名：%s", filename)
	}
	messages := []map[string]any{
		{
			"role":    "system",
			"content": galleryOCRSystemPrompt,
		},
		{
			"role": "user",
			"content": []map[string]any{
				{"type": "text", "text": userPrompt},
				{"type": "image_url", "image_url": map[string]any{"url": dataURL}},
			},
		},
	}

	resp, _, err := s.callAssistantCompletionWithTools(assistant, messages, nil)
	if err != nil {
		return nil, assistant.Model, fmt.Errorf("视觉 OCR 模型调用失败: %w", err)
	}
	if resp == nil || len(resp.Choices) == 0 {
		return nil, assistant.Model, fmt.Errorf("视觉 OCR 模型未返回识别结果")
	}
	reply := extractAIContent(resp.Choices[0].Message.Content)
	parsed := parseVisionOCRJSON(reply)
	modelUsed := firstNonEmpty(resp.Model, assistant.Model)
	return parsed, modelUsed, nil
}

type GalleryImageOCRSearchResult struct {
	RecognizedSKUs []string             `json:"recognized_skus"`
	Brand          string               `json:"brand"`
	Summary        string               `json:"summary"`
	OCRText        string               `json:"ocr_text"`
	ModelUsed      string               `json:"model_used"`
	QueryUsed      string               `json:"query_used"`
	Matches        []*AttachmentWithURL `json:"matches"`
}

type GalleryOCRService struct {
	uploadService *UploadService
	aiService     *AIService
	ocrRepo       *repo.AttachmentOCRRepo

	queue    chan int64
	inflight sync.Map
	stopCh   chan struct{}
	stopOnce sync.Once
	wg       sync.WaitGroup
}

func NewGalleryOCRService(uploadService *UploadService, aiService *AIService, ocrRepo *repo.AttachmentOCRRepo) *GalleryOCRService {
	return &GalleryOCRService{
		uploadService: uploadService,
		aiService:     aiService,
		ocrRepo:       ocrRepo,
		queue:         make(chan int64, 512),
		stopCh:        make(chan struct{}),
	}
}

func (s *GalleryOCRService) Start(workers int) {
	if workers <= 0 {
		workers = 2
	}
	for i := 0; i < workers; i++ {
		s.wg.Add(1)
		go s.workerLoop()
	}
}

func (s *GalleryOCRService) Stop() {
	s.stopOnce.Do(func() {
		close(s.stopCh)
	})
	s.wg.Wait()
}

func (s *GalleryOCRService) workerLoop() {
	defer s.wg.Done()
	for {
		select {
		case <-s.stopCh:
			return
		case attachmentID := <-s.queue:
			func() {
				defer s.inflight.Delete(attachmentID)
				if _, err := s.processAttachmentInternal(attachmentID); err != nil {
					log.Printf("[gallery-ocr] attachment %d failed: %v", attachmentID, err)
				}
			}()
		}
	}
}

func (s *GalleryOCRService) Enqueue(attachmentID int64) bool {
	if s == nil || attachmentID <= 0 {
		return false
	}
	if _, already := s.inflight.LoadOrStore(attachmentID, struct{}{}); already {
		return false
	}
	select {
	case s.queue <- attachmentID:
		return true
	default:
		s.inflight.Delete(attachmentID)
		return false
	}
}

func (s *GalleryOCRService) VisionInfo() (bool, string) {
	if s == nil || s.aiService == nil {
		return false, ""
	}
	assistant, err := s.aiService.ResolveVisionAssistant()
	if err != nil || assistant == nil {
		return false, ""
	}
	return true, firstNonEmpty(assistant.Name, assistant.Model)
}

func (s *GalleryOCRService) processAttachmentInternal(attachmentID int64) (*model.GalleryOCRIndex, error) {
	attachment, data, err := s.uploadService.ReadAttachmentBytes(attachmentID)
	if err != nil {
		_ = s.ocrRepo.MarkStatus(attachmentID, "failed", err.Error())
		return nil, err
	}
	if !strings.HasPrefix(strings.ToLower(attachment.MimeType), "image/") {
		return nil, fmt.Errorf("attachment %d is not an image", attachmentID)
	}

	_ = s.ocrRepo.MarkStatus(attachmentID, "processing", "")

	var visionOut *VisionOCROutput
	var modelUsed string
	var visionErr error
	visionAvailable, _ := s.VisionInfo()
	if visionAvailable {
		visionOut, modelUsed, visionErr = s.aiService.ExtractGalleryOCRFromImage(data, attachment.MimeType, attachment.Filename)
	}

	var explicitSKUs []string
	var ocrText, brand, summary string
	if visionOut != nil {
		explicitSKUs = visionOut.SKUs
		ocrText = visionOut.FullText
		brand = visionOut.Brand
		summary = visionOut.Summary
	}
	skus := ExtractIndustrialSKUs(explicitSKUs, ocrText, attachment.Filename)
	compact := BuildSKUCompactIndex(skus, attachment.Filename)

	status := "done"
	errMsg := ""
	if !visionAvailable {
		status = "filename_only"
		modelUsed = "filename-sku-parser"
		if summary == "" && len(skus) > 0 {
			summary = "已从文件名提取型号（配置支持视觉能力的 AI 助手后可识别图内铭牌文字）"
		}
	} else if visionErr != nil {
		status = "failed"
		errMsg = visionErr.Error()
		// Still keep filename-extracted SKUs searchable even if Vision AI failed transiently
	}

	idx := &model.GalleryOCRIndex{
		AttachmentID: attachmentID,
		Status:       status,
		OCRText:      ocrText,
		SKUTokens:    skus,
		SKUCompact:   compact,
		Brand:        brand,
		Summary:      summary,
		ModelUsed:    modelUsed,
		ErrorMessage: errMsg,
	}
	if err := s.ocrRepo.Upsert(idx); err != nil {
		return nil, err
	}
	if visionErr != nil {
		return idx, visionErr
	}
	return idx, nil
}

func (s *GalleryOCRService) RecognizeAttachment(userID, attachmentID int64) (*model.GalleryOCRIndex, error) {
	allowed, err := s.uploadService.CanAccessGalleryImage(userID, attachmentID)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, ErrGalleryOCRAccessDenied
	}
	idx, err := s.processAttachmentInternal(attachmentID)
	if err != nil {
		if idx != nil {
			return idx, err
		}
		return nil, err
	}
	return idx, nil
}

func (s *GalleryOCRService) UpdateManualOCR(userID, attachmentID int64, req *model.GalleryOCRUpdateRequest) (*model.GalleryOCRIndex, error) {
	if req == nil {
		return nil, fmt.Errorf("OCR 更新内容不能为空")
	}
	canManage, err := s.uploadService.CanManageGalleryImage(userID, attachmentID)
	if err != nil {
		return nil, err
	}
	if !canManage {
		return nil, ErrGalleryOCREditDenied
	}
	attachment, err := s.uploadService.GetAttachment(attachmentID)
	if err != nil {
		return nil, err
	}
	skus := ExtractIndustrialSKUs(req.SKUs, req.OCRText, attachment.Filename)
	compact := BuildSKUCompactIndex(skus, attachment.Filename)
	idx := &model.GalleryOCRIndex{
		AttachmentID: attachmentID,
		Status:       "manual",
		OCRText:      strings.TrimSpace(req.OCRText),
		SKUTokens:    skus,
		SKUCompact:   compact,
		Brand:        strings.TrimSpace(req.Brand),
		Summary:      strings.TrimSpace(req.Summary),
		ModelUsed:    "manual-verified",
		ErrorMessage: "",
	}
	if err := s.ocrRepo.Upsert(idx); err != nil {
		return nil, err
	}
	return idx, nil
}

func (s *GalleryOCRService) GetStatus(userID int64, directoryID *int64) (*model.GalleryOCRStatusSummary, error) {
	summary, err := s.ocrRepo.GetStatusSummary(userID, directoryID)
	if err != nil {
		return nil, err
	}
	visionOK, visionModel := s.VisionInfo()
	summary.VisionAvailable = visionOK
	summary.VisionModel = visionModel
	summary.QueueDepth = len(s.queue)
	return summary, nil
}

func (s *GalleryOCRService) StartBatchOCR(userID int64, req *model.GalleryOCRBatchRequest) (*model.GalleryOCRBatchResult, error) {
	var dirID *int64
	force := false
	limit := 200
	if req != nil {
		dirID = req.DirectoryID
		force = req.Force
		if req.Limit > 0 {
			limit = req.Limit
		}
	}
	ids, err := s.ocrRepo.ListPendingAccessibleIDs(userID, dirID, force, limit)
	if err != nil {
		return nil, err
	}
	queued := 0
	skipped := 0
	for _, id := range ids {
		if s.Enqueue(id) {
			queued++
		} else {
			skipped++
		}
	}
	visionOK, visionModel := s.VisionInfo()
	return &model.GalleryOCRBatchResult{
		Queued:          queued,
		Skipped:         skipped,
		VisionAvailable: visionOK,
		VisionModel:     visionModel,
	}, nil
}

func (s *GalleryOCRService) SearchByImage(userID int64, imageBytes []byte, mimeType, filename string, directoryID *int64, limit int) (*GalleryImageOCRSearchResult, error) {
	if len(imageBytes) == 0 {
		return nil, fmt.Errorf("请先选择或拍摄一张包含型号的图片")
	}
	if limit <= 0 || limit > 60 {
		limit = 30
	}
	visionOut, modelUsed, err := s.aiService.ExtractGalleryOCRFromImage(imageBytes, mimeType, filename)
	if err != nil {
		// Graceful fallback to filename SKUs when Vision AI isn't configured yet
		fallbackSKUs := ExtractIndustrialSKUs(nil, "", filename)
		if len(fallbackSKUs) == 0 {
			return nil, err
		}
		matches, _, searchErr := s.uploadService.ListImagesFilteredWithQuery(userID, 1, limit, directoryID, nil, fallbackSKUs[0], false)
		if searchErr != nil {
			return nil, searchErr
		}
		return &GalleryImageOCRSearchResult{
			RecognizedSKUs: fallbackSKUs,
			ModelUsed:      "filename-fallback",
			QueryUsed:      fallbackSKUs[0],
			Matches:        matches,
		}, nil
	}

	skus := ExtractIndustrialSKUs(visionOut.SKUs, visionOut.FullText, filename)
	queries := make([]string, 0, len(skus)+2)
	queries = append(queries, skus...)
	if visionOut.Brand != "" {
		queries = append(queries, visionOut.Brand)
	}
	if len(queries) == 0 && strings.TrimSpace(visionOut.FullText) != "" {
		firstLine := strings.TrimSpace(strings.SplitN(visionOut.FullText, "\n", 2)[0])
		if len(firstLine) > 40 {
			firstLine = firstLine[:40]
		}
		if firstLine != "" {
			queries = append(queries, firstLine)
		}
	}

	seenIDs := make(map[int64]struct{}, limit)
	matches := make([]*AttachmentWithURL, 0, limit)
	usedQuery := ""
	for i, q := range queries {
		if i >= 4 || len(matches) >= limit {
			break
		}
		found, _, searchErr := s.uploadService.ListImagesFilteredWithQuery(userID, 1, limit, directoryID, nil, q, false)
		if searchErr != nil {
			continue
		}
		if len(found) > 0 && usedQuery == "" {
			usedQuery = q
		}
		for _, item := range found {
			if _, ok := seenIDs[item.ID]; ok {
				continue
			}
			seenIDs[item.ID] = struct{}{}
			matches = append(matches, item)
			if len(matches) >= limit {
				break
			}
		}
	}
	if usedQuery == "" && len(queries) > 0 {
		usedQuery = queries[0]
	}

	return &GalleryImageOCRSearchResult{
		RecognizedSKUs: skus,
		Brand:          visionOut.Brand,
		Summary:        visionOut.Summary,
		OCRText:        visionOut.FullText,
		ModelUsed:      modelUsed,
		QueryUsed:      usedQuery,
		Matches:        matches,
	}, nil
}
