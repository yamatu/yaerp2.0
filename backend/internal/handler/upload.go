package handler

import (
	"database/sql"
	"errors"
	"io"
	"mime"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"yaerp/internal/model"
	"yaerp/internal/service"
	"yaerp/pkg/response"

	"github.com/gin-gonic/gin"
)

// isSafeInlineAttachment restricts inline browser rendering to non-scriptable
// media types so uploaded HTML/SVG/XML/JS files can never execute scripts in
// the YaERP origin (Stored XSS mitigation).
func isSafeInlineAttachment(mimeType, filename string) bool {
	ext := strings.ToLower(filepath.Ext(strings.TrimSpace(filename)))
	switch ext {
	case ".html", ".htm", ".xhtml", ".shtml", ".svg", ".svgz", ".xml", ".xsl", ".js", ".mjs", ".cjs", ".css", ".swf":
		return false
	}
	base := strings.ToLower(strings.TrimSpace(strings.SplitN(mimeType, ";", 2)[0]))
	switch base {
	case "image/png", "image/jpeg", "image/jpg", "image/gif", "image/webp", "image/bmp", "image/avif", "image/x-icon",
		"application/pdf", "text/plain",
		"audio/mpeg", "audio/ogg", "audio/wav", "audio/mp4", "audio/webm",
		"video/mp4", "video/webm", "video/ogg":
		return true
	default:
		return false
	}
}

type UploadHandler struct {
	uploadService               *service.UploadService
	galleryOCRService           *service.GalleryOCRService
	paymentAttachmentAuthorizer PaymentAttachmentAuthorizer
}

type PaymentAttachmentAuthorizer interface {
	AuthorizePaymentAttachment(userID, attachmentID int64) (protected, allowed bool, err error)
}

type TradeAttachmentAuthorizer interface {
	AuthorizeTradeAttachment(userID, attachmentID int64) (matched, allowed bool, err error)
}

type GalleryOrderSKUSyncer interface {
	SyncOrderImageSKUNames(userID int64, force bool) (*service.GalleryOrderSKUSyncResult, error)
}

func NewUploadHandler(uploadService *service.UploadService, authorizers ...PaymentAttachmentAuthorizer) *UploadHandler {
	handler := &UploadHandler{uploadService: uploadService}
	if len(authorizers) > 0 {
		handler.paymentAttachmentAuthorizer = authorizers[0]
	}
	return handler
}

func (h *UploadHandler) SetGalleryOCRService(ocrService *service.GalleryOCRService) {
	h.galleryOCRService = ocrService
}

func (h *UploadHandler) Upload(c *gin.Context) {
	userID := c.GetInt64("user_id")

	file, header, err := c.Request.FormFile("file")
	if err != nil {
		response.BadRequest(c, "file is required")
		return
	}
	defer file.Close()

	attachment, err := h.uploadService.Upload(file, header, userID)
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}

	response.OK(c, attachment)
}

func (h *UploadHandler) GetFile(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		response.BadRequest(c, "invalid file id")
		return
	}
	userID := c.GetInt64("user_id")
	authorizedByTrade := false
	if h.paymentAttachmentAuthorizer != nil {
		if tradeAuth, ok := h.paymentAttachmentAuthorizer.(TradeAttachmentAuthorizer); ok {
			matched, allowed, accessErr := tradeAuth.AuthorizeTradeAttachment(userID, id)
			if accessErr != nil {
				response.ServerError(c, accessErr.Error())
				return
			}
			if matched {
				if !allowed {
					response.Forbidden(c, "没有查看该业务单附件的权限")
					return
				}
				authorizedByTrade = true
			}
		} else {
			protected, allowed, accessErr := h.paymentAttachmentAuthorizer.AuthorizePaymentAttachment(userID, id)
			if accessErr != nil {
				response.ServerError(c, accessErr.Error())
				return
			}
			if protected && !allowed {
				response.Forbidden(c, "没有查看该付款凭证的权限")
				return
			}
		}
	}
	if !authorizedByTrade && h.uploadService != nil {
		allowed, accessErr := h.uploadService.CanAccessAttachment(userID, id)
		if accessErr != nil {
			if errors.Is(accessErr, sql.ErrNoRows) {
				response.NotFound(c, "attachment not found")
				return
			}
			response.ServerError(c, accessErr.Error())
			return
		}
		if !allowed {
			response.Forbidden(c, "没有查看该文件的权限")
			return
		}
	}

	url, err := h.uploadService.GetFileURL(id)
	if err != nil {
		response.NotFound(c, err.Error())
		return
	}

	response.OK(c, gin.H{"url": url})
}

func (h *UploadHandler) ServeFile(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		response.BadRequest(c, "invalid file id")
		return
	}

	attachment, reader, err := h.uploadService.OpenFile(id, c.Query("signature"))
	if err != nil {
		switch {
		case errors.Is(err, service.ErrInvalidFileSignature):
			response.Forbidden(c, "invalid file signature")
		default:
			response.NotFound(c, err.Error())
		}
		return
	}
	defer reader.Close()

	disposition := "inline"
	safeInline := isSafeInlineAttachment(attachment.MimeType, attachment.Filename)
	if c.Query("download") == "1" || c.Query("download") == "true" || !safeInline {
		disposition = "attachment"
	}
	c.Header("X-Content-Type-Options", "nosniff")
	if !safeInline {
		c.Header("Content-Security-Policy", "default-src 'none'; sandbox")
	}
	c.Header("Content-Disposition", mime.FormatMediaType(disposition, map[string]string{"filename": attachment.Filename}))
	if c.Query("v") != "" {
		c.Header("Cache-Control", "public, max-age=31536000, immutable")
	}
	contentType := attachment.MimeType
	if !safeInline && strings.HasPrefix(strings.ToLower(strings.TrimSpace(contentType)), "text/html") {
		contentType = "application/octet-stream"
	}
	if contentType != "" {
		c.Header("Content-Type", contentType)
	}
	// Object storage supports seeking, so serve the file through ServeContent:
	// that enables HTTP range requests and lets PDF viewers (and large images)
	// fetch only the bytes they need instead of the whole attachment.
	if seeker, ok := reader.(io.ReadSeeker); ok {
		http.ServeContent(c.Writer, c.Request, attachment.Filename, time.Time{}, seeker)
		return
	}
	c.DataFromReader(http.StatusOK, attachment.Size, contentType, reader, nil)
}

func (h *UploadHandler) ServeThumbnail(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		response.BadRequest(c, "invalid file id")
		return
	}
	size, _ := strconv.Atoi(c.DefaultQuery("size", "320"))
	data, contentType, err := h.uploadService.OpenThumbnail(id, c.Query("signature"), size)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrInvalidFileSignature):
			response.Forbidden(c, "invalid file signature")
		default:
			response.NotFound(c, err.Error())
		}
		return
	}
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Content-Security-Policy", "default-src 'none'; sandbox")
	c.Header("Cache-Control", "public, max-age=31536000, immutable")
	switch strings.ToLower(strings.TrimSpace(strings.Split(contentType, ";")[0])) {
	case "image/jpeg", "image/jpg", "image/png", "image/gif", "image/webp", "image/bmp", "image/avif":
		c.Data(http.StatusOK, contentType, data)
	default:
		c.Header("Content-Disposition", "attachment")
		c.Data(http.StatusOK, "application/octet-stream", data)
	}
}

func (h *UploadHandler) ListImages(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	size, _ := strconv.Atoi(c.DefaultQuery("size", "20"))
	if page < 1 {
		page = 1
	}
	if size < 1 || size > 100 {
		size = 20
	}
	query := strings.TrimSpace(c.Query("q"))
	ocrOnly := c.Query("ocr_only") == "1" || strings.EqualFold(c.Query("ocr_only"), "true")

	list, total, err := h.uploadService.ListImagesFilteredWithQuery(
		c.GetInt64("user_id"),
		page,
		size,
		parseOptionalQueryInt64(c, "directory_id"),
		parseOptionalQueryInt64(c, "channel_id"),
		query,
		ocrOnly,
	)
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}

	response.OKPage(c, list, total, page, size)
}

func (h *UploadHandler) GetGalleryOCRStatus(c *gin.Context) {
	if h.galleryOCRService == nil {
		response.ServerError(c, "图库 OCR 服务未启用")
		return
	}
	summary, err := h.galleryOCRService.GetStatus(c.GetInt64("user_id"), parseOptionalQueryInt64(c, "directory_id"))
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, summary)
}

func (h *UploadHandler) RecognizeGalleryImageOCR(c *gin.Context) {
	if h.galleryOCRService == nil {
		response.ServerError(c, "图库 OCR 服务未启用")
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		response.BadRequest(c, "invalid image id")
		return
	}
	idx, err := h.galleryOCRService.RecognizeAttachment(c.GetInt64("user_id"), id)
	if err != nil {
		if errors.Is(err, service.ErrGalleryOCRAccessDenied) {
			response.Forbidden(c, err.Error())
			return
		}
		if idx != nil {
			// Return partial index plus message when Vision AI failed transiently
			response.Error(c, http.StatusBadRequest, err.Error())
			return
		}
		response.Error(c, http.StatusBadRequest, err.Error())
		return
	}
	response.OK(c, idx)
}

func (h *UploadHandler) UpdateGalleryImageOCR(c *gin.Context) {
	if h.galleryOCRService == nil {
		response.ServerError(c, "图库 OCR 服务未启用")
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		response.BadRequest(c, "invalid image id")
		return
	}
	var req model.GalleryOCRUpdateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	idx, err := h.galleryOCRService.UpdateManualOCR(c.GetInt64("user_id"), id, &req)
	if err != nil {
		if errors.Is(err, service.ErrGalleryOCREditDenied) {
			response.Forbidden(c, err.Error())
			return
		}
		response.Error(c, http.StatusBadRequest, err.Error())
		return
	}
	response.OK(c, idx)
}

func (h *UploadHandler) SyncOrderImageSKUNames(c *gin.Context) {
	syncer, ok := h.paymentAttachmentAuthorizer.(GalleryOrderSKUSyncer)
	if !ok || syncer == nil {
		response.ServerError(c, "订单型号同步命名服务未启用")
		return
	}
	var req struct {
		Force bool `json:"force"`
	}
	if c.Request.ContentLength > 0 {
		_ = c.ShouldBindJSON(&req)
	}
	result, err := syncer.SyncOrderImageSKUNames(c.GetInt64("user_id"), req.Force)
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, result)
}

func (h *UploadHandler) StartGalleryOCRBatch(c *gin.Context) {
	if h.galleryOCRService == nil {
		response.ServerError(c, "图库 OCR 服务未启用")
		return
	}
	var req model.GalleryOCRBatchRequest
	if c.Request.ContentLength > 0 {
		_ = c.ShouldBindJSON(&req)
	}
	result, err := h.galleryOCRService.StartBatchOCR(c.GetInt64("user_id"), &req)
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, result)
}

func (h *UploadHandler) SearchGalleryByImage(c *gin.Context) {
	if h.galleryOCRService == nil {
		response.ServerError(c, "图库 OCR 服务未启用")
		return
	}
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		response.BadRequest(c, "请上传一张需要识别型号的图片")
		return
	}
	defer file.Close()

	const maxSearchImageBytes = 15 << 20
	data, readErr := io.ReadAll(io.LimitReader(file, maxSearchImageBytes+1))
	if readErr != nil {
		response.BadRequest(c, "读取上传图片失败")
		return
	}
	if int64(len(data)) > maxSearchImageBytes {
		response.BadRequest(c, "图片不能超过 15MB")
		return
	}
	mimeType := strings.TrimSpace(header.Header.Get("Content-Type"))
	if mimeType == "" || mimeType == "application/octet-stream" {
		mimeType = http.DetectContentType(data)
	}
	if !strings.HasPrefix(strings.ToLower(mimeType), "image/") {
		response.BadRequest(c, "仅支持上传图片进行拍照搜型号")
		return
	}

	var dirID *int64
	if rawDir := strings.TrimSpace(c.PostForm("directory_id")); rawDir != "" {
		if parsed, parseErr := strconv.ParseInt(rawDir, 10, 64); parseErr == nil && parsed > 0 {
			dirID = &parsed
		}
	}
	limit, _ := strconv.Atoi(c.DefaultPostForm("limit", "30"))
	result, err := h.galleryOCRService.SearchByImage(c.GetInt64("user_id"), data, mimeType, header.Filename, dirID, limit)
	if err != nil {
		response.Error(c, http.StatusBadRequest, err.Error())
		return
	}
	response.OK(c, result)
}

func (h *UploadHandler) DeleteFile(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		response.BadRequest(c, "invalid file id")
		return
	}

	if err := h.uploadService.DeleteFile(id); err != nil {
		response.NotFound(c, err.Error())
		return
	}

	response.OKMsg(c, "deleted")
}
