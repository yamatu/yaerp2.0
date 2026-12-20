package handler

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"yaerp/internal/model"
	"yaerp/internal/service"
	"yaerp/pkg/response"
)

type AppReleaseHandler struct {
	svc *service.AppReleaseService
}

func NewAppReleaseHandler(svc *service.AppReleaseService) *AppReleaseHandler {
	return &AppReleaseHandler{svc: svc}
}

func actorUserID(c *gin.Context) int64 {
	if id := c.GetInt64("real_user_id"); id > 0 {
		return id
	}
	return c.GetInt64("user_id")
}

// CheckLatest is called by the Flutter mobile app (and public check links) over the ERP domain.
func (h *AppReleaseHandler) CheckLatest(c *gin.Context) {
	platform := c.DefaultQuery("platform", "android")
	channel := c.DefaultQuery("channel", "stable")
	currentCode, _ := strconv.Atoi(c.DefaultQuery("current_code", "0"))
	currentName := strings.TrimSpace(c.Query("current_name"))

	res, err := h.svc.CheckUpdate(platform, channel, currentCode, currentName)
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, res)
}

func asciiHeaderFilename(name string) string {
	var b strings.Builder
	for _, r := range name {
		if r >= 0x20 && r <= 0x7e && r != '"' && r != '\\' && r != ';' {
			b.WriteRune(r)
		} else {
			b.WriteByte('_')
		}
	}
	out := strings.TrimSpace(b.String())
	if out == "" {
		return "YaERP.apk"
	}
	return out
}

func streamAPKResponse(c *gin.Context, rel *model.AppRelease, obj io.ReadCloser) {
	defer obj.Close()
	encodedName := url.PathEscape(rel.FileName)
	asciiName := asciiHeaderFilename(rel.FileName)
	contentType := "application/vnd.android.package-archive"
	if strings.HasSuffix(strings.ToLower(rel.FileName), ".zip") {
		contentType = "application/zip"
	}
	c.Header("Content-Type", contentType)
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"; filename*=UTF-8''%s`, asciiName, encodedName))
	c.Header("Content-Length", strconv.FormatInt(rel.FileSize, 10))
	c.Header("X-APK-SHA256", rel.SHA256)
	c.Header("X-APK-Version-Name", rel.VersionName)
	c.Header("X-APK-Version-Code", strconv.Itoa(rel.VersionCode))
	c.Header("Cache-Control", "no-store")
	c.Status(http.StatusOK)
	_, _ = io.Copy(c.Writer, obj)
}

// Download streams an active APK release by ID over the ERP domain.
func (h *AppReleaseHandler) Download(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		response.BadRequest(c, "invalid release id")
		return
	}
	rel, obj, err := h.svc.OpenReleaseFile(c.Request.Context(), id, false)
	if err != nil {
		if errors.Is(err, service.ErrReleaseNotFound) {
			response.NotFound(c, "安装包版本不存在或已下线")
			return
		}
		response.ServerError(c, err.Error())
		return
	}
	streamAPKResponse(c, rel, obj)
}

// DownloadLatest streams the newest active APK directly (ideal for browser QR links).
func (h *AppReleaseHandler) DownloadLatest(c *gin.Context) {
	platform := c.DefaultQuery("platform", "android")
	channel := c.DefaultQuery("channel", "stable")
	rel, obj, err := h.svc.OpenLatestReleaseFile(c.Request.Context(), platform, channel)
	if err != nil {
		if errors.Is(err, service.ErrReleaseNotFound) {
			response.NotFound(c, "尚未发布可用的客户端安装包")
			return
		}
		response.ServerError(c, err.Error())
		return
	}
	streamAPKResponse(c, rel, obj)
}

// Admin endpoints

func (h *AppReleaseHandler) AdminList(c *gin.Context) {
	platform := c.Query("platform")
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "50"))
	list, err := h.svc.List(platform, limit)
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, list)
}

func (h *AppReleaseHandler) InitUpload(c *gin.Context) {
	var req model.InitAppReleaseUploadRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "上传初始化参数无效")
		return
	}
	uploadID, chunkSize, err := h.svc.InitChunkedUpload(actorUserID(c), &req)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, gin.H{
		"upload_id":  uploadID,
		"chunk_size": chunkSize,
	})
}

func (h *AppReleaseHandler) UploadPart(c *gin.Context) {
	uploadID := c.Param("uploadId")
	index, err := strconv.Atoi(c.Query("index"))
	if err != nil || index < 0 {
		response.BadRequest(c, "分片索引无效")
		return
	}
	written, err := h.svc.WriteChunk(uploadID, actorUserID(c), index, c.Request.Body)
	if err != nil {
		if errors.Is(err, service.ErrUploadSessionNotFound) {
			response.NotFound(c, err.Error())
			return
		}
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, gin.H{
		"index": index,
		"bytes": written,
	})
}

func (h *AppReleaseHandler) CompleteUpload(c *gin.Context) {
	uploadID := c.Param("uploadId")
	var req model.CompleteAppReleaseUploadRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "发布参数格式无效")
		return
	}
	rel, err := h.svc.CompleteChunkedUpload(uploadID, actorUserID(c), &req)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrUploadSessionNotFound):
			response.NotFound(c, err.Error())
		case errors.Is(err, service.ErrInvalidAPKFile),
			errors.Is(err, service.ErrInvalidReleaseZip),
			errors.Is(err, service.ErrInvalidReleaseMeta),
			errors.Is(err, service.ErrUploadIncomplete):
			response.BadRequest(c, err.Error())
		default:
			response.ServerError(c, err.Error())
		}
		return
	}
	response.OK(c, rel)
}

func (h *AppReleaseHandler) AbortUpload(c *gin.Context) {
	h.svc.AbortUpload(c.Param("uploadId"), actorUserID(c))
	response.OKMsg(c, "已取消上传")
}

func (h *AppReleaseHandler) AdminUpdate(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		response.BadRequest(c, "invalid release id")
		return
	}
	var req model.UpdateAppReleaseRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "invalid request body")
		return
	}
	rel, err := h.svc.Update(id, &req)
	if err != nil {
		if errors.Is(err, service.ErrReleaseNotFound) {
			response.NotFound(c, err.Error())
			return
		}
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, rel)
}

func (h *AppReleaseHandler) AdminPush(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		response.BadRequest(c, "invalid release id")
		return
	}
	rel, err := h.svc.PushNotification(id)
	if err != nil {
		if errors.Is(err, service.ErrReleaseNotFound) {
			response.NotFound(c, err.Error())
			return
		}
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, rel)
}

func (h *AppReleaseHandler) AdminDelete(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		response.BadRequest(c, "invalid release id")
		return
	}
	if err := h.svc.Delete(id); err != nil {
		if errors.Is(err, service.ErrReleaseNotFound) {
			response.NotFound(c, err.Error())
			return
		}
		response.ServerError(c, err.Error())
		return
	}
	response.OKMsg(c, "已删除安装包版本")
}
