package handler

import (
	"errors"
	"io"
	"mime"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"time"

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
	paymentAttachmentAuthorizer PaymentAttachmentAuthorizer
}

type PaymentAttachmentAuthorizer interface {
	AuthorizePaymentAttachment(userID, attachmentID int64) (protected, allowed bool, err error)
}

func NewUploadHandler(uploadService *service.UploadService, authorizers ...PaymentAttachmentAuthorizer) *UploadHandler {
	handler := &UploadHandler{uploadService: uploadService}
	if len(authorizers) > 0 {
		handler.paymentAttachmentAuthorizer = authorizers[0]
	}
	return handler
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
	if h.paymentAttachmentAuthorizer != nil {
		protected, allowed, accessErr := h.paymentAttachmentAuthorizer.AuthorizePaymentAttachment(c.GetInt64("user_id"), id)
		if accessErr != nil {
			response.ServerError(c, accessErr.Error())
			return
		}
		if protected && !allowed {
			response.Forbidden(c, "没有查看该付款凭证的权限")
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
	c.Header("Cache-Control", "public, max-age=31536000, immutable")
	c.Data(http.StatusOK, contentType, data)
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

	list, total, err := h.uploadService.ListImagesFiltered(c.GetInt64("user_id"), page, size, parseOptionalQueryInt64(c, "directory_id"), parseOptionalQueryInt64(c, "channel_id"))
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}

	response.OKPage(c, list, total, page, size)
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
