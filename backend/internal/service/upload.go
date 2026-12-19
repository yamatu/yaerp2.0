package service

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"image"
	"image/color"
	"io"
	"mime/multipart"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"yaerp/internal/model"
	"yaerp/internal/repo"
	miniopkg "yaerp/pkg/minio"

	"github.com/disintegration/imaging"
	_ "golang.org/x/image/webp"
)

type thumbFlightCall struct {
	done        chan struct{}
	data        []byte
	contentType string
	err         error
}

type UploadService struct {
	minioClient        *miniopkg.Client
	attachmentRepo     *repo.AttachmentRepo
	channelRepo        *repo.ChannelRepo
	ocrRepo            *repo.AttachmentOCRRepo
	onGalleryImageSave func(attachmentID int64)
	fileURLSecret      string

	thumbSem      chan struct{}
	thumbFlightMu sync.Mutex
	thumbFlights  map[string]*thumbFlightCall
}

var (
	ErrInvalidFileSignature       = errors.New("invalid file signature")
	ErrGalleryImageMoveDenied     = errors.New("没有权限移动选中的图库图片")
	ErrGalleryDirectoryEditDenied = errors.New("没有目标图库目录的编辑权限")
)

const (
	maxReplacementImageBytes int64 = 40 << 20
	maxThumbnailDimension          = 12000
	maxThumbnailPixels             = 50_000_000
	maxThumbnailSourceBytes  int64 = 40 << 20
)

func isSafeRasterImageMime(mimeType string) bool {
	switch strings.ToLower(strings.TrimSpace(strings.Split(mimeType, ";")[0])) {
	case "image/png", "image/jpeg", "image/jpg", "image/gif", "image/webp", "image/bmp", "image/avif":
		return true
	default:
		return false
	}
}

func NewUploadService(minioClient *miniopkg.Client, attachmentRepo *repo.AttachmentRepo, channelRepo *repo.ChannelRepo, fileURLSecret string) *UploadService {
	return &UploadService{
		minioClient:    minioClient,
		attachmentRepo: attachmentRepo,
		channelRepo:    channelRepo,
		fileURLSecret:  fileURLSecret,
		thumbSem:       make(chan struct{}, 4),
		thumbFlights:   make(map[string]*thumbFlightCall),
	}
}

func sanitizeUploadFilename(name string) string {
	clean := filepath.Base(strings.TrimSpace(strings.ReplaceAll(name, "\\", "/")))
	clean = strings.Map(func(r rune) rune {
		if r < 32 || r == 127 {
			return -1
		}
		return r
	}, clean)
	if clean == "" || clean == "." || clean == "/" {
		return "file"
	}
	return clean
}

func (s *UploadService) Upload(file multipart.File, header *multipart.FileHeader, userID int64) (*model.Attachment, error) {
	safeName := sanitizeUploadFilename(header.Filename)
	ext := strings.ToLower(filepath.Ext(safeName))
	if len(ext) > 16 {
		ext = ""
	}
	objectKey := fmt.Sprintf("uploads/%d/%d%s", userID, time.Now().UnixNano(), ext)
	// Sniff the first 512 bytes so client-supplied Content-Type cannot disguise
	// active HTML/SVG payloads as safe binary/image types.
	var head [512]byte
	n, readErr := io.ReadFull(file, head[:])
	if readErr != nil && !errors.Is(readErr, io.EOF) && !errors.Is(readErr, io.ErrUnexpectedEOF) {
		return nil, fmt.Errorf("failed to inspect uploaded file: %w", readErr)
	}
	sniffed := http.DetectContentType(head[:n])
	contentType := strings.TrimSpace(header.Header.Get("Content-Type"))
	if contentType == "" || contentType == "application/octet-stream" || strings.HasPrefix(strings.ToLower(sniffed), "text/html") {
		contentType = sniffed
	}
	combined := io.MultiReader(bytes.NewReader(head[:n]), file)
	hasher := sha256.New()
	reader := io.TeeReader(combined, hasher)

	ctx := context.Background()
	if err := s.minioClient.Upload(ctx, objectKey, reader, header.Size, contentType); err != nil {
		return nil, fmt.Errorf("failed to upload file: %w", err)
	}

	attachment := &model.Attachment{
		Filename:    safeName,
		MimeType:    contentType,
		Size:        header.Size,
		Bucket:      "yaerp",
		ObjectKey:   objectKey,
		ContentHash: hex.EncodeToString(hasher.Sum(nil)),
		UploaderID:  userID,
	}

	if err := s.attachmentRepo.Create(attachment); err != nil {
		_ = s.minioClient.Delete(ctx, objectKey)
		return nil, fmt.Errorf("failed to save attachment: %w", err)
	}

	return attachment, nil
}

func (s *UploadService) UploadBytes(filename, contentType string, data []byte, userID int64) (*model.Attachment, string, error) {
	objectKey := fmt.Sprintf("uploads/%d/%d%s", userID, time.Now().UnixNano(), filepath.Ext(filename))
	reader := bytes.NewReader(data)
	contentHash := sha256.Sum256(data)

	ctx := context.Background()
	if err := s.minioClient.Upload(ctx, objectKey, reader, int64(len(data)), contentType); err != nil {
		return nil, "", fmt.Errorf("failed to upload generated file: %w", err)
	}

	attachment := &model.Attachment{
		Filename:    filename,
		MimeType:    contentType,
		Size:        int64(len(data)),
		Bucket:      "yaerp",
		ObjectKey:   objectKey,
		ContentHash: hex.EncodeToString(contentHash[:]),
		UploaderID:  userID,
	}

	if err := s.attachmentRepo.Create(attachment); err != nil {
		_ = s.minioClient.Delete(ctx, objectKey)
		return nil, "", fmt.Errorf("failed to save generated attachment: %w", err)
	}

	return attachment, s.attachmentAccessURL(attachment), nil
}

// StoreOrReuseFile stores generated bytes in object storage and returns the row
// plus its signed access URL. Identical content is reused instead of uploaded
// again, which keeps repeated imports (mail attachments) from piling up rows.
func (s *UploadService) StoreOrReuseFile(filename, contentType string, data []byte, userID int64) (*model.Attachment, string, error) {
	if len(data) == 0 {
		return nil, "", fmt.Errorf("empty file content")
	}
	contentHash := sha256.Sum256(data)
	hash := hex.EncodeToString(contentHash[:])
	if existing, err := s.attachmentRepo.GetByContentHashForUploader(hash, userID); err == nil && existing != nil {
		// Only reuse the same uploader's row when it would be served with the
		// same media type, preventing cross-user deduplication leaks.
		if sameBaseContentType(existing.MimeType, contentType) {
			if reader, openErr := s.minioClient.GetObject(context.Background(), existing.ObjectKey); openErr == nil {
				_ = reader.Close()
				return existing, s.attachmentAccessURL(existing), nil
			}
		}
	}
	return s.UploadBytes(filename, contentType, data, userID)
}

// sameBaseContentType compares media types while ignoring parameters such as
// charset and any surrounding whitespace or casing.
func sameBaseContentType(left, right string) bool {
	normalize := func(value string) string {
		base := strings.SplitN(value, ";", 2)[0]
		return strings.ToLower(strings.TrimSpace(base))
	}
	leftType, rightType := normalize(left), normalize(right)
	if leftType == rightType {
		return true
	}
	// An untyped row would be served as raw bytes, so it is never reused.
	return false
}

func (s *UploadService) GetFileURL(attachmentID int64) (string, error) {
	attachment, err := s.attachmentRepo.GetByID(attachmentID)
	if err != nil {
		return "", fmt.Errorf("attachment not found: %w", err)
	}

	return s.attachmentAccessURL(attachment), nil
}

func (s *UploadService) SetOCRRepo(ocrRepo *repo.AttachmentOCRRepo) {
	s.ocrRepo = ocrRepo
}

func (s *UploadService) SetOnGalleryImageSaved(fn func(attachmentID int64)) {
	s.onGalleryImageSave = fn
}

type AttachmentWithURL struct {
	model.Attachment
	URL            string     `json:"url"`
	ThumbnailURL   string     `json:"thumbnail_url,omitempty"`
	CanManage      bool       `json:"can_manage"`
	LinkedSKUs     []string   `json:"linked_skus,omitempty"`
	LinkedOrderNos []string   `json:"linked_order_nos,omitempty"`
	OCRStatus      string     `json:"ocr_status,omitempty"`
	OCRSKUs        []string   `json:"ocr_skus,omitempty"`
	OCRBrand       string     `json:"ocr_brand,omitempty"`
	OCRSummary     string     `json:"ocr_summary,omitempty"`
	OCRText        string     `json:"ocr_text,omitempty"`
	OCRModel       string     `json:"ocr_model,omitempty"`
	OCRError       string     `json:"ocr_error,omitempty"`
	OCRUpdatedAt   *time.Time `json:"ocr_updated_at,omitempty"`
}

func (s *UploadService) GetAttachment(id int64) (*model.Attachment, error) {
	return s.attachmentRepo.GetByID(id)
}

func (s *UploadService) ReadAttachmentBytes(id int64) (*model.Attachment, []byte, error) {
	attachment, err := s.attachmentRepo.GetByID(id)
	if err != nil {
		return nil, nil, fmt.Errorf("attachment not found: %w", err)
	}
	data, err := s.minioClient.GetObjectBytes(context.Background(), attachment.ObjectKey)
	if err != nil {
		return nil, nil, fmt.Errorf("failed to read attachment: %w", err)
	}
	return attachment, data, nil
}

func (s *UploadService) GetThumbnailURL(id int64, size int) string {
	attachment, err := s.attachmentRepo.GetByID(id)
	if err != nil {
		return ""
	}
	if size <= 0 {
		size = 320
	}
	return s.thumbnailAccessURL(attachment, size)
}

// CanMutateAttachmentInPlace reports whether actorUserID may safely mutate
// attachmentID in place without overwriting or destroying another user's
// shared file. Admins may always edit in place; non-admins may only edit in
// place when they uploaded the file and no other user references it.
func (s *UploadService) CanMutateAttachmentInPlace(attachmentID, actorUserID int64, isAdmin bool) (bool, error) {
	if isAdmin {
		return true, nil
	}
	attachment, err := s.attachmentRepo.GetByID(attachmentID)
	if err != nil {
		return false, err
	}
	if attachment.UploaderID != actorUserID {
		return false, nil
	}
	shared, err := s.attachmentRepo.HasOtherUserReferences(attachmentID, actorUserID)
	if err != nil {
		return false, err
	}
	return !shared, nil
}

// UploadReplacementImageCopy creates a brand-new attachments row and MinIO
// object owned by actorUserID (copy-on-write), leaving baseAttachmentID and
// its MinIO object completely untouched for all other references.
func (s *UploadService) UploadReplacementImageCopy(actorUserID, baseAttachmentID int64, file multipart.File, header *multipart.FileHeader) (*AttachmentWithURL, error) {
	base, err := s.attachmentRepo.GetByID(baseAttachmentID)
	if err != nil {
		return nil, err
	}
	if !strings.HasPrefix(strings.ToLower(base.MimeType), "image/") {
		return nil, fmt.Errorf("attachment is not an image")
	}
	data, err := io.ReadAll(io.LimitReader(file, maxReplacementImageBytes+1))
	if err != nil {
		return nil, fmt.Errorf("failed to read replacement image: %w", err)
	}
	if int64(len(data)) > maxReplacementImageBytes {
		return nil, fmt.Errorf("图片不能超过 40MB")
	}
	if len(data) == 0 {
		return nil, fmt.Errorf("图片内容不能为空")
	}
	contentType := http.DetectContentType(data)
	if !isSupportedReplacementImageType(contentType) {
		return nil, fmt.Errorf("仅支持 JPEG、PNG、WebP 或 GIF 图片")
	}
	filename := normalizedReplacementImageFilename(header.Filename, base.Filename, contentType)
	contentHash := sha256.Sum256(data)
	objectKey := fmt.Sprintf("uploads/%d/%d%s", actorUserID, time.Now().UnixNano(), filepath.Ext(filename))
	ctx := context.Background()
	if err := s.minioClient.Upload(ctx, objectKey, bytes.NewReader(data), int64(len(data)), contentType); err != nil {
		return nil, fmt.Errorf("failed to upload replacement image copy: %w", err)
	}
	created := &model.Attachment{
		Filename:    filename,
		MimeType:    contentType,
		Size:        int64(len(data)),
		Bucket:      base.Bucket,
		ObjectKey:   objectKey,
		ContentHash: hex.EncodeToString(contentHash[:]),
		UploaderID:  actorUserID,
	}
	if err := s.attachmentRepo.Create(created); err != nil {
		_ = s.minioClient.Delete(ctx, objectKey)
		return nil, fmt.Errorf("failed to create replacement attachment: %w", err)
	}
	loaded, err := s.attachmentRepo.GetByID(created.ID)
	if err != nil {
		return nil, err
	}
	if s.onGalleryImageSave != nil {
		s.onGalleryImageSave(loaded.ID)
	}
	return s.attachmentWithURLs(loaded), nil
}

func (s *UploadService) RenameAttachment(id int64, filename string) (*AttachmentWithURL, error) {
	if err := s.attachmentRepo.UpdateFilename(id, filename); err != nil {
		return nil, err
	}
	attachment, err := s.attachmentRepo.GetByID(id)
	if err != nil {
		return nil, err
	}
	return s.attachmentWithURLs(attachment), nil
}

func (s *UploadService) ReplaceImageContent(id int64, file multipart.File, header *multipart.FileHeader) (*AttachmentWithURL, error) {
	attachment, err := s.attachmentRepo.GetByID(id)
	if err != nil {
		return nil, err
	}
	if !strings.HasPrefix(strings.ToLower(attachment.MimeType), "image/") {
		return nil, fmt.Errorf("attachment is not an image")
	}

	data, err := io.ReadAll(io.LimitReader(file, maxReplacementImageBytes+1))
	if err != nil {
		return nil, fmt.Errorf("failed to read replacement image: %w", err)
	}
	if int64(len(data)) > maxReplacementImageBytes {
		return nil, fmt.Errorf("图片不能超过 40MB")
	}
	if len(data) == 0 {
		return nil, fmt.Errorf("图片内容不能为空")
	}

	contentType := http.DetectContentType(data)
	if !isSupportedReplacementImageType(contentType) {
		return nil, fmt.Errorf("仅支持 JPEG、PNG、WebP 或 GIF 图片")
	}
	filename := normalizedReplacementImageFilename(header.Filename, attachment.Filename, contentType)
	contentHash := sha256.Sum256(data)
	objectKey := fmt.Sprintf("uploads/%d/%d%s", attachment.UploaderID, time.Now().UnixNano(), filepath.Ext(filename))
	ctx := context.Background()
	if err := s.minioClient.Upload(ctx, objectKey, bytes.NewReader(data), int64(len(data)), contentType); err != nil {
		return nil, fmt.Errorf("failed to upload replacement image: %w", err)
	}

	hashValue := hex.EncodeToString(contentHash[:])
	if err := s.attachmentRepo.ReplaceContent(attachment.ID, filename, contentType, int64(len(data)), objectKey, hashValue); err != nil {
		_ = s.minioClient.Delete(ctx, objectKey)
		return nil, fmt.Errorf("failed to save replacement image: %w", err)
	}
	_ = s.minioClient.Delete(ctx, attachment.ObjectKey)

	updated, err := s.attachmentRepo.GetByID(attachment.ID)
	if err != nil {
		return nil, err
	}
	s.purgeAttachmentThumbnails(updated.ID)
	if s.onGalleryImageSave != nil {
		s.onGalleryImageSave(updated.ID)
	}
	return s.attachmentWithURLs(updated), nil
}

func (s *UploadService) ListImages(userID int64, page, size int) ([]*AttachmentWithURL, int64, error) {
	return s.ListImagesFiltered(userID, page, size, nil, nil)
}

func (s *UploadService) ListImagesFiltered(userID int64, page, size int, directoryID *int64, channelID *int64) ([]*AttachmentWithURL, int64, error) {
	return s.ListImagesFilteredWithQuery(userID, page, size, directoryID, channelID, "", false)
}

func (s *UploadService) ListImagesFilteredWithQuery(userID int64, page, size int, directoryID *int64, channelID *int64, query string, ocrOnly bool) ([]*AttachmentWithURL, int64, error) {
	list, total, err := s.attachmentRepo.ListAccessibleByMimePrefixFilteredWithQuery("image/", page, size, userID, directoryID, channelID, query, ocrOnly)
	if err != nil {
		return nil, 0, err
	}

	result := make([]*AttachmentWithURL, 0, len(list))
	attachmentIDs := make([]int64, 0, len(list))
	for _, attachment := range list {
		attachmentIDs = append(attachmentIDs, attachment.ID)
	}
	var manageableIDs map[int64]bool
	if s.channelRepo != nil && len(attachmentIDs) > 0 {
		manageableIDs, _ = s.channelRepo.ListManageableGalleryImageIDs(attachmentIDs, userID)
	}
	var ocrMap map[int64]*model.GalleryOCRIndex
	if s.ocrRepo != nil && len(attachmentIDs) > 0 {
		ocrMap, _ = s.ocrRepo.GetByAttachmentIDs(attachmentIDs)
	}
	var orderLinks map[int64]*repo.AttachmentOrderLink
	if len(attachmentIDs) > 0 {
		orderLinks, _ = s.attachmentRepo.ListOrderLinksForAttachments(attachmentIDs, userID)
	}
	for _, a := range list {
		item := s.attachmentWithURLs(a)
		item.CanManage = manageableIDs[a.ID]
		if ocrMap != nil {
			if idx, ok := ocrMap[a.ID]; ok && idx != nil {
				applyOCRIndexToAttachment(item, idx)
			}
		}
		if orderLinks != nil {
			if link, ok := orderLinks[a.ID]; ok && link != nil {
				item.LinkedOrderNos = link.OrderNos
				item.LinkedSKUs = collectCleanOrderSKUs(link.SKUs)
			}
		}
		result = append(result, item)
	}
	return result, total, nil
}

func applyOCRIndexToAttachment(item *AttachmentWithURL, idx *model.GalleryOCRIndex) {
	if item == nil || idx == nil {
		return
	}
	item.OCRStatus = idx.Status
	item.OCRSKUs = idx.SKUTokens
	item.OCRBrand = idx.Brand
	item.OCRSummary = idx.Summary
	item.OCRText = idx.OCRText
	item.OCRModel = idx.ModelUsed
	item.OCRError = idx.ErrorMessage
	if !idx.UpdatedAt.IsZero() {
		ts := idx.UpdatedAt
		item.OCRUpdatedAt = &ts
	}
}

func (s *UploadService) CreateGalleryDirectory(userID int64, name string, channelID *int64, visibility *string) (*model.GalleryDirectory, error) {
	if s.channelRepo == nil {
		return nil, fmt.Errorf("gallery directory service is unavailable")
	}
	directoryVisibility := "private"
	if channelID != nil {
		allowed, err := s.channelRepo.IsChannelMember(*channelID, userID)
		if err != nil {
			return nil, err
		}
		if !allowed {
			return nil, fmt.Errorf("channel access denied")
		}
		directoryVisibility = "channel"
	}
	if visibility != nil && strings.TrimSpace(*visibility) != "" {
		directoryVisibility = strings.ToLower(strings.TrimSpace(*visibility))
	}
	if !isValidGalleryVisibility(directoryVisibility) {
		return nil, fmt.Errorf("invalid gallery visibility")
	}
	directory := &model.GalleryDirectory{Name: strings.TrimSpace(name), OwnerID: userID, ChannelID: channelID, Visibility: directoryVisibility, CanManage: true, CanEdit: true}
	if directory.Name == "" {
		return nil, fmt.Errorf("directory name is required")
	}
	if err := s.channelRepo.CreateGalleryDirectory(directory); err != nil {
		return nil, err
	}
	return directory, nil
}

func (s *UploadService) ListGalleryDirectories(userID int64, channelID *int64) ([]model.GalleryDirectory, error) {
	if s.channelRepo == nil {
		return nil, fmt.Errorf("gallery directory service is unavailable")
	}
	return s.channelRepo.ListGalleryDirectories(userID, channelID)
}

func (s *UploadService) DeleteGalleryDirectory(directoryID int64) error {
	if s.channelRepo == nil {
		return fmt.Errorf("gallery directory service is unavailable")
	}
	if err := s.channelRepo.DeleteGalleryDirectory(directoryID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return fmt.Errorf("图库目录不存在")
		}
		return err
	}
	return nil
}

func normalizeGalleryMoveAttachmentIDs(input []int64) ([]int64, error) {
	if len(input) == 0 {
		return nil, fmt.Errorf("请至少选择一张图片")
	}
	if len(input) > 5000 {
		return nil, fmt.Errorf("单次最多移动 5000 张图片")
	}
	seen := make(map[int64]struct{}, len(input))
	ids := make([]int64, 0, len(input))
	for _, id := range input {
		if id <= 0 {
			return nil, fmt.Errorf("图片 ID 无效")
		}
		if _, exists := seen[id]; exists {
			continue
		}
		seen[id] = struct{}{}
		ids = append(ids, id)
	}
	return ids, nil
}

func (s *UploadService) MoveGalleryImages(userID int64, req *model.GalleryImagesMoveRequest) (*model.GalleryImagesMoveResult, error) {
	if s.channelRepo == nil {
		return nil, fmt.Errorf("gallery directory service is unavailable")
	}
	if req == nil || req.DirectoryID <= 0 {
		return nil, fmt.Errorf("请选择目标图库目录")
	}
	attachmentIDs, err := normalizeGalleryMoveAttachmentIDs(req.AttachmentIDs)
	if err != nil {
		return nil, err
	}
	directory, err := s.channelRepo.GetGalleryDirectory(req.DirectoryID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("目标图库目录不存在")
		}
		return nil, err
	}
	canEdit, err := s.channelRepo.CanEditGalleryDirectory(directory.ID, userID)
	if err != nil {
		return nil, err
	}
	if !canEdit {
		return nil, ErrGalleryDirectoryEditDenied
	}
	manageableCount, err := s.channelRepo.CountManageableGalleryImages(attachmentIDs, userID)
	if err != nil {
		return nil, err
	}
	if manageableCount != int64(len(attachmentIDs)) {
		return nil, ErrGalleryImageMoveDenied
	}
	movedCount, duplicatesRemoved, err := s.channelRepo.MoveGalleryImages(attachmentIDs, directory.ID, userID)
	if err != nil {
		return nil, err
	}
	return &model.GalleryImagesMoveResult{
		DirectoryID:       directory.ID,
		MovedCount:        movedCount,
		DuplicatesRemoved: duplicatesRemoved,
	}, nil
}

func (s *UploadService) SaveImageToGallery(attachmentID int64, directoryID *int64, channelID *int64, savedBy int64) error {
	_, _, err := s.SaveImageToGalleryDeduplicated(attachmentID, directoryID, channelID, savedBy)
	return err
}

// EnsureGalleryDirectoryViewer grants view-only permission on a private order
// gallery directory to the order owner so they can find their own order's
// photos in Gallery without making the directory public.
func (s *UploadService) EnsureGalleryDirectoryViewer(directoryID, userID int64) error {
	if s.channelRepo == nil || directoryID <= 0 || userID <= 0 {
		return nil
	}
	return s.channelRepo.EnsureGalleryDirectoryViewer(directoryID, userID)
}

// SaveOrderImageToGallery saves an order-linked image directly into the
// order's gallery directory (already authorized at the TradeService layer).
func (s *UploadService) SaveOrderImageToGallery(attachmentID int64, directoryID *int64, savedBy int64) (int64, bool, error) {
	if s.channelRepo == nil {
		return attachmentID, false, nil
	}
	attachment, err := s.ensureContentHash(attachmentID)
	if err != nil {
		return 0, false, err
	}
	effectiveID, duplicate, err := s.channelRepo.SaveGalleryImage(attachmentID, directoryID, nil, savedBy, attachment.ContentHash)
	if err == nil && !duplicate && s.onGalleryImageSave != nil {
		s.onGalleryImageSave(effectiveID)
	}
	return effectiveID, duplicate, err
}

// SeedOrderSKUIndex writes order-linked SKUs directly into the gallery SKU
// index (merging with any existing OCR tokens, never clobbering manual edits)
// so order photos are searchable immediately without waiting for vision OCR.
func (s *UploadService) SeedOrderSKUIndex(attachmentID int64, skus []string, filename string) {
	if s.ocrRepo == nil || attachmentID <= 0 || len(skus) == 0 {
		return
	}
	existing, err := s.ocrRepo.GetByAttachmentID(attachmentID)
	if err == nil && existing != nil && existing.Status == "manual" {
		return
	}
	mergedExplicit := append([]string(nil), skus...)
	ocrText, brand, summary, modelUsed, status := "", "", "", "order-sku-sync", "filename_only"
	if err == nil && existing != nil {
		mergedExplicit = append(mergedExplicit, existing.SKUTokens...)
		ocrText = existing.OCRText
		brand = existing.Brand
		summary = existing.Summary
		if existing.Status == "done" {
			status = "done"
			modelUsed = existing.ModelUsed
		}
	}
	tokens := ExtractIndustrialSKUs(mergedExplicit, ocrText, filename)
	if len(tokens) == 0 {
		tokens = collectCleanOrderSKUs(skus)
	}
	if summary == "" && len(tokens) > 0 {
		summary = "订单关联型号：" + strings.Join(tokens, " / ")
	}
	_ = s.ocrRepo.Upsert(&model.GalleryOCRIndex{
		AttachmentID: attachmentID,
		Status:       status,
		OCRText:      ocrText,
		SKUTokens:    tokens,
		SKUCompact:   BuildSKUCompactIndex(tokens, filename),
		Brand:        brand,
		Summary:      summary,
		ModelUsed:    modelUsed,
	})
}

func (s *UploadService) SaveImageToGalleryDeduplicated(attachmentID int64, directoryID *int64, channelID *int64, savedBy int64) (int64, bool, error) {
	if s.channelRepo == nil {
		return attachmentID, false, nil
	}
	if channelID != nil {
		allowed, err := s.channelRepo.IsChannelMember(*channelID, savedBy)
		if err != nil {
			return 0, false, err
		}
		if !allowed {
			return 0, false, fmt.Errorf("channel access denied")
		}
	}
	if directoryID != nil {
		directory, err := s.channelRepo.GetGalleryDirectory(*directoryID)
		if err != nil {
			return 0, false, fmt.Errorf("gallery directory not found: %w", err)
		}
		canEdit, err := s.channelRepo.CanEditGalleryDirectory(*directoryID, savedBy)
		if err != nil {
			return 0, false, err
		}
		if !canEdit {
			return 0, false, fmt.Errorf("gallery directory access denied")
		}
		if directory.ChannelID != nil && channelID != nil && *directory.ChannelID != *channelID {
			return 0, false, fmt.Errorf("gallery directory does not belong to selected channel")
		}
	}
	attachment, err := s.ensureContentHash(attachmentID)
	if err != nil {
		return 0, false, err
	}
	effectiveID, duplicate, err := s.channelRepo.SaveGalleryImage(attachmentID, directoryID, channelID, savedBy, attachment.ContentHash)
	if err == nil && !duplicate && s.onGalleryImageSave != nil {
		s.onGalleryImageSave(effectiveID)
	}
	return effectiveID, duplicate, err
}

func (s *UploadService) BackfillGalleryContentHashes() (int, int64, error) {
	attachments, err := s.attachmentRepo.ListGalleryAttachmentsMissingHash()
	if err != nil {
		return 0, 0, err
	}
	updated := 0
	var firstErr error
	for _, attachment := range attachments {
		if _, err := s.ensureContentHash(attachment.ID); err != nil {
			if firstErr == nil {
				firstErr = fmt.Errorf("hash gallery attachment %d: %w", attachment.ID, err)
			}
			continue
		}
		updated++
	}
	removed, err := s.channelRepo.DeleteDuplicateGalleryImages()
	if err != nil && firstErr == nil {
		firstErr = err
	}
	return updated, removed, firstErr
}

func (s *UploadService) ensureContentHash(attachmentID int64) (*model.Attachment, error) {
	attachment, err := s.attachmentRepo.GetByID(attachmentID)
	if err != nil {
		return nil, err
	}
	if attachment.ContentHash != "" {
		return attachment, nil
	}
	data, err := s.minioClient.GetObjectBytes(context.Background(), attachment.ObjectKey)
	if err != nil {
		return nil, fmt.Errorf("failed to hash attachment: %w", err)
	}
	sum := sha256.Sum256(data)
	attachment.ContentHash = hex.EncodeToString(sum[:])
	if err := s.attachmentRepo.UpdateContentHash(attachment.ID, attachment.ContentHash); err != nil {
		return nil, err
	}
	return attachment, nil
}

func (s *UploadService) CanAccessGalleryImage(userID, attachmentID int64) (bool, error) {
	if s.channelRepo == nil {
		return false, nil
	}
	return s.channelRepo.CanAccessGalleryImage(attachmentID, userID)
}

// CanAccessAttachment performs a default-deny authorization check for an
// attachment (admin, uploader, accessible gallery image, accessible channel
// message/avatar/backup, or user profile avatar). Trade-specific attachments
// (payment proofs, PI bank images, inspection photos, item images) are checked
// separately via TradeService.AuthorizeTradeAttachment before calling this.
func (s *UploadService) CanAccessAttachment(userID, attachmentID int64) (bool, error) {
	if s.attachmentRepo == nil {
		return false, nil
	}
	attachment, err := s.attachmentRepo.GetByID(attachmentID)
	if err != nil {
		return false, err
	}
	if attachment.UploaderID > 0 && attachment.UploaderID == userID {
		return true, nil
	}
	admin, adminErr := s.attachmentRepo.IsUserAdmin(userID)
	if adminErr != nil {
		return false, adminErr
	}
	if admin {
		return true, nil
	}
	allowed, galleryErr := s.CanAccessGalleryImage(userID, attachmentID)
	if galleryErr != nil {
		return false, galleryErr
	}
	if allowed {
		return true, nil
	}
	allowed, refErr := s.attachmentRepo.HasAccessibleChannelOrAvatarRef(attachmentID, userID)
	if refErr != nil {
		return false, refErr
	}
	if allowed {
		return true, nil
	}
	return false, nil
}

func (s *UploadService) CanManageGalleryImage(userID, attachmentID int64) (bool, error) {
	if s.channelRepo == nil {
		return false, nil
	}
	return s.channelRepo.CanManageGalleryImage(attachmentID, userID)
}

func (s *UploadService) GetGalleryDirectoryAccess(userID, directoryID int64) (*model.GalleryDirectoryAccess, error) {
	if s.channelRepo == nil {
		return nil, fmt.Errorf("gallery directory service is unavailable")
	}
	allowed, err := s.channelRepo.CanManageGalleryDirectory(directoryID, userID)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, fmt.Errorf("gallery directory manage denied")
	}
	return s.channelRepo.GetGalleryDirectoryAccess(directoryID)
}

func (s *UploadService) UpdateGalleryDirectoryAccess(userID, directoryID int64, req *model.GalleryDirectoryAccessRequest) (*model.GalleryDirectoryAccess, error) {
	if s.channelRepo == nil {
		return nil, fmt.Errorf("gallery directory service is unavailable")
	}
	visibility := strings.ToLower(strings.TrimSpace(req.Visibility))
	if !isValidGalleryVisibility(visibility) {
		return nil, fmt.Errorf("invalid gallery visibility")
	}
	allowed, err := s.channelRepo.CanManageGalleryDirectory(directoryID, userID)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, fmt.Errorf("gallery directory manage denied")
	}
	if err := s.channelRepo.UpdateGalleryDirectoryAccess(directoryID, visibility, req.ViewUserIDs, req.EditUserIDs); err != nil {
		return nil, err
	}
	return s.channelRepo.GetGalleryDirectoryAccess(directoryID)
}

func isValidGalleryVisibility(value string) bool {
	return value == "private" || value == "channel" || value == "public"
}

func (s *UploadService) DeleteFile(id int64) error {
	a, err := s.attachmentRepo.Delete(id)
	if err != nil {
		return fmt.Errorf("attachment not found: %w", err)
	}
	ctx := context.Background()
	_ = s.minioClient.Delete(ctx, a.ObjectKey)
	s.purgeAttachmentThumbnails(id)
	return nil
}

func (s *UploadService) OpenThumbnail(attachmentID int64, signature string, requestedSize int) ([]byte, string, error) {
	if !s.isValidSignature(attachmentID, signature) {
		return nil, "", ErrInvalidFileSignature
	}
	attachment, err := s.ensureContentHash(attachmentID)
	if err != nil {
		return nil, "", err
	}
	mimeType := strings.ToLower(strings.TrimSpace(strings.Split(attachment.MimeType, ";")[0]))
	if !isSafeRasterImageMime(mimeType) {
		return nil, "", fmt.Errorf("attachment is not a supported raster image")
	}
	size := normalizeThumbnailSize(requestedSize)
	objectKey := thumbnailObjectKey(attachment, size)
	ctx := context.Background()
	if cached, cachedErr := s.minioClient.GetObjectBytes(ctx, objectKey); cachedErr == nil && len(cached) > 0 {
		return cached, "image/jpeg", nil
	}
	if attachment.Size > maxThumbnailSourceBytes {
		return nil, "", fmt.Errorf("image source exceeds thumbnail size limit")
	}

	// Singleflight dedupe concurrent thumbnail misses for the same (attachment, size).
	flightKey := fmt.Sprintf("%d:%d:%s", attachment.ID, size, attachment.ContentHash)
	s.thumbFlightMu.Lock()
	if s.thumbFlights == nil {
		s.thumbFlights = make(map[string]*thumbFlightCall)
	}
	if call, ok := s.thumbFlights[flightKey]; ok {
		s.thumbFlightMu.Unlock()
		<-call.done
		return call.data, call.contentType, call.err
	}
	call := &thumbFlightCall{done: make(chan struct{})}
	s.thumbFlights[flightKey] = call
	s.thumbFlightMu.Unlock()

	defer func() {
		s.thumbFlightMu.Lock()
		delete(s.thumbFlights, flightKey)
		s.thumbFlightMu.Unlock()
		close(call.done)
	}()

	if s.thumbSem != nil {
		s.thumbSem <- struct{}{}
		defer func() { <-s.thumbSem }()
	}

	if cached, cachedErr := s.minioClient.GetObjectBytes(ctx, objectKey); cachedErr == nil && len(cached) > 0 {
		call.data, call.contentType = cached, "image/jpeg"
		return call.data, call.contentType, nil
	}

	original, err := s.minioClient.GetObjectBytes(ctx, attachment.ObjectKey)
	if err != nil {
		call.err = fmt.Errorf("failed to read thumbnail source: %w", err)
		return nil, "", call.err
	}
	thumbnail, err := buildCompressedThumbnail(original, size)
	if err != nil {
		// Reject decompression bombs; only fall back to safe raster original bytes
		// when Go's decoder doesn't support an uncommon raster codec (e.g. AVIF).
		if errors.Is(err, errImageDimensionsTooLarge) {
			call.err = err
			return nil, "", err
		}
		call.data, call.contentType = original, mimeType
		return call.data, call.contentType, nil
	}
	_ = s.minioClient.Upload(ctx, objectKey, bytes.NewReader(thumbnail), int64(len(thumbnail)), "image/jpeg")
	call.data, call.contentType = thumbnail, "image/jpeg"
	return call.data, call.contentType, nil
}

func (s *UploadService) OpenFile(attachmentID int64, signature string) (*model.Attachment, io.ReadCloser, error) {
	if !s.isValidSignature(attachmentID, signature) {
		return nil, nil, ErrInvalidFileSignature
	}

	return s.OpenStoredFile(attachmentID)
}

func (s *UploadService) OpenStoredFile(attachmentID int64) (*model.Attachment, io.ReadCloser, error) {
	attachment, err := s.attachmentRepo.GetByID(attachmentID)
	if err != nil {
		return nil, nil, fmt.Errorf("attachment not found: %w", err)
	}

	reader, err := s.minioClient.GetObject(context.Background(), attachment.ObjectKey)
	if err != nil {
		return nil, nil, fmt.Errorf("failed to open attachment: %w", err)
	}

	return attachment, reader, nil
}

func (s *UploadService) buildFileAccessURL(attachmentID int64) string {
	return fmt.Sprintf("/api/files/%d/content?signature=%s", attachmentID, s.signAttachmentID(attachmentID))
}

// BuildFileAccessURL computes a signed attachment URL purely in memory without a DB query.
func (s *UploadService) BuildFileAccessURL(attachmentID int64, contentHash string) string {
	url := s.buildFileAccessURL(attachmentID)
	if contentHash == "" {
		return url
	}
	version := contentHash
	if len(version) > 16 {
		version = version[:16]
	}
	return url + "&v=" + version
}

// BuildThumbnailAccessURL computes a signed thumbnail URL purely in memory without a DB query.
func (s *UploadService) BuildThumbnailAccessURL(attachmentID int64, contentHash string, size int) string {
	if size <= 0 {
		size = 320
	}
	url := fmt.Sprintf(
		"/api/files/%d/thumbnail?signature=%s&size=%d",
		attachmentID,
		s.signAttachmentID(attachmentID),
		normalizeThumbnailSize(size),
	)
	if contentHash == "" {
		return url
	}
	version := contentHash
	if len(version) > 16 {
		version = version[:16]
	}
	return url + "&v=" + version
}

// BuildFileAndThumbnailURLs computes both signed file and thumbnail URLs purely in memory.
func (s *UploadService) BuildFileAndThumbnailURLs(attachmentID int64, contentHash string, thumbSize int) (string, string) {
	return s.BuildFileAccessURL(attachmentID, contentHash), s.BuildThumbnailAccessURL(attachmentID, contentHash, thumbSize)
}

func (s *UploadService) attachmentAccessURL(attachment *model.Attachment) string {
	return s.BuildFileAccessURL(attachment.ID, attachment.ContentHash)
}

func (s *UploadService) attachmentWithURLs(attachment *model.Attachment) *AttachmentWithURL {
	return &AttachmentWithURL{
		Attachment:   *attachment,
		URL:          s.attachmentAccessURL(attachment),
		ThumbnailURL: s.thumbnailAccessURL(attachment, 320),
	}
}

func (s *UploadService) thumbnailAccessURL(attachment *model.Attachment, size int) string {
	return s.BuildThumbnailAccessURL(attachment.ID, attachment.ContentHash, size)
}

func normalizeThumbnailSize(size int) int {
	switch {
	case size <= 160:
		return 160
	case size <= 320:
		return 320
	case size <= 640:
		return 640
	default:
		return 960
	}
}

func thumbnailObjectKey(attachment *model.Attachment, size int) string {
	version := attachment.ContentHash
	if len(version) > 20 {
		version = version[:20]
	}
	if version == "" {
		version = "unversioned"
	}
	return fmt.Sprintf("thumbnails/%d/%s-%d.jpg", attachment.ID, version, normalizeThumbnailSize(size))
}

var errImageDimensionsTooLarge = errors.New("image dimensions exceed safe decoding limit")

func buildCompressedThumbnail(data []byte, size int) ([]byte, error) {
	if cfg, _, cfgErr := image.DecodeConfig(bytes.NewReader(data)); cfgErr == nil {
		if cfg.Width <= 0 || cfg.Height <= 0 ||
			cfg.Width > maxThumbnailDimension || cfg.Height > maxThumbnailDimension ||
			int64(cfg.Width)*int64(cfg.Height) > maxThumbnailPixels {
			return nil, errImageDimensionsTooLarge
		}
	}
	source, err := imaging.Decode(bytes.NewReader(data), imaging.AutoOrientation(true))
	if err != nil {
		return nil, err
	}
	thumbnail := imaging.Fit(source, normalizeThumbnailSize(size), normalizeThumbnailSize(size), imaging.Lanczos)
	background := imaging.New(thumbnail.Bounds().Dx(), thumbnail.Bounds().Dy(), color.NRGBA{R: 255, G: 255, B: 255, A: 255})
	thumbnail = imaging.Overlay(background, thumbnail, image.Pt(0, 0), 1)
	var buffer bytes.Buffer
	if err := imaging.Encode(&buffer, thumbnail, imaging.JPEG, imaging.JPEGQuality(76)); err != nil {
		return nil, err
	}
	return buffer.Bytes(), nil
}

func (s *UploadService) purgeAttachmentThumbnails(attachmentID int64) {
	ctx := context.Background()
	keys, err := s.minioClient.ListObjectKeys(ctx, fmt.Sprintf("thumbnails/%d/", attachmentID))
	if err != nil {
		return
	}
	for _, key := range keys {
		_ = s.minioClient.Delete(ctx, key)
	}
}

func isSupportedReplacementImageType(contentType string) bool {
	switch strings.ToLower(strings.TrimSpace(contentType)) {
	case "image/jpeg", "image/png", "image/webp", "image/gif":
		return true
	default:
		return false
	}
}

func normalizedReplacementImageFilename(candidate, fallback, contentType string) string {
	filename := filepath.Base(strings.ReplaceAll(strings.TrimSpace(candidate), `\`, "/"))
	if filename == "" || filename == "." {
		filename = filepath.Base(strings.ReplaceAll(strings.TrimSpace(fallback), `\`, "/"))
	}
	base := strings.TrimSuffix(filename, filepath.Ext(filename))
	if base == "" || base == "." {
		base = "image"
	}
	extension := replacementImageExtension(contentType)
	currentExtension := strings.ToLower(filepath.Ext(filename))
	if replacementImageExtensionMatches(currentExtension, contentType) {
		extension = currentExtension
	}
	return base + extension
}

func replacementImageExtension(contentType string) string {
	switch strings.ToLower(strings.TrimSpace(contentType)) {
	case "image/jpeg":
		return ".jpg"
	case "image/webp":
		return ".webp"
	case "image/gif":
		return ".gif"
	default:
		return ".png"
	}
}

func replacementImageExtensionMatches(extension, contentType string) bool {
	switch strings.ToLower(strings.TrimSpace(contentType)) {
	case "image/jpeg":
		return extension == ".jpg" || extension == ".jpeg"
	case "image/png":
		return extension == ".png"
	case "image/webp":
		return extension == ".webp"
	case "image/gif":
		return extension == ".gif"
	default:
		return false
	}
}

func (s *UploadService) signAttachmentID(attachmentID int64) string {
	mac := hmac.New(sha256.New, []byte(s.fileURLSecret))
	_, _ = mac.Write([]byte(fmt.Sprintf("attachment:%d", attachmentID)))
	return hex.EncodeToString(mac.Sum(nil))
}

func (s *UploadService) isValidSignature(attachmentID int64, signature string) bool {
	expected := s.signAttachmentID(attachmentID)
	return subtle.ConstantTimeCompare([]byte(expected), []byte(signature)) == 1
}
