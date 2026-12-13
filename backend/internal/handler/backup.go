package handler

import (
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"yaerp/internal/service"

	"github.com/gin-gonic/gin"
)

type BackupHandler struct {
	backupService *service.BackupService
}

func NewBackupHandler(backupService *service.BackupService) *BackupHandler {
	return &BackupHandler{backupService: backupService}
}

func (h *BackupHandler) GetOverview(c *gin.Context) {
	overview, err := h.backupService.GetOverview(c.Request.Context())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": -1, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": overview})
}

func (h *BackupHandler) ListFiles(c *gin.Context) {
	files, err := h.backupService.ListBackupFiles()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": -1, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": files})
}

func (h *BackupHandler) StartBackupJob(c *gin.Context) {
	var req service.BackupStartJobRequest
	_ = c.ShouldBindJSON(&req)
	actor := c.GetString("username")
	if actor == "" {
		actor = "admin"
	}
	job, err := h.backupService.StartBackupJob(req, "manual", actor)
	if err != nil {
		if errors.Is(err, service.ErrBackupBusy) {
			c.JSON(http.StatusConflict, gin.H{"code": -1, "message": "已有备份或恢复任务正在运行中", "data": job})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"code": -1, "message": err.Error()})
		return
	}
	c.JSON(http.StatusAccepted, gin.H{"code": 0, "message": "备份任务已启动", "data": job})
}

func (h *BackupHandler) ListJobs(c *gin.Context) {
	active, recent := h.backupService.SnapshotJobs()
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{
		"active": active,
		"recent": recent,
	}})
}

func (h *BackupHandler) GetJob(c *gin.Context) {
	job := h.backupService.GetJob(c.Param("id"))
	if job == nil {
		c.JSON(http.StatusNotFound, gin.H{"code": -1, "message": "未找到对应任务"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": job})
}

func (h *BackupHandler) CancelJob(c *gin.Context) {
	if err := h.backupService.CancelJob(c.Param("id")); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": -1, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "message": "已发送取消信号"})
}

func (h *BackupHandler) VerifyFile(c *gin.Context) {
	res, err := h.backupService.VerifyBackupFile(c.Request.Context(), c.Param("name"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": -1, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": res})
}

func (h *BackupHandler) CreateDownloadToken(c *gin.Context) {
	name := c.Param("name")
	token, err := h.backupService.SignDownloadToken(name)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": -1, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{
		"token": token,
		"url":   "/api/admin/backup/download?token=" + token,
	}})
}

// SignedDownload serves a server backup file using http.ServeFile (zero RAM, Range/resume support).
func (h *BackupHandler) SignedDownload(c *gin.Context) {
	token := strings.TrimSpace(c.Query("token"))
	if token == "" {
		c.JSON(http.StatusForbidden, gin.H{"code": -1, "message": "missing download token"})
		return
	}
	fullPath, filename, err := h.backupService.ResolveSignedDownload(token)
	if err != nil {
		c.JSON(http.StatusForbidden, gin.H{"code": -1, "message": err.Error()})
		return
	}
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	c.Header("Cache-Control", "no-store")
	http.ServeFile(c.Writer, c.Request, fullPath)
}

func (h *BackupHandler) DeleteFile(c *gin.Context) {
	if err := h.backupService.DeleteBackupFile(c.Param("name")); err != nil {
		if errors.Is(err, service.ErrBackupBusy) {
			c.JSON(http.StatusConflict, gin.H{"code": -1, "message": "该备份正在任务处理中，暂不可删除"})
			return
		}
		c.JSON(http.StatusBadRequest, gin.H{"code": -1, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "message": "备份文件已删除"})
}

func (h *BackupHandler) GetSchedule(c *gin.Context) {
	cfg := h.backupService.GetScheduleConfig()
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": cfg})
}

func (h *BackupHandler) UpdateSchedule(c *gin.Context) {
	var req service.BackupScheduleConfig
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": -1, "message": err.Error()})
		return
	}
	updated, err := h.backupService.UpdateScheduleConfig(req)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": -1, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "message": "定时备份策略已保存并生效", "data": updated})
}

// ---------- Chunked Restore Upload & Dry-Run Inspect ----------

func (h *BackupHandler) InitRestoreUpload(c *gin.Context) {
	var req struct {
		Filename  string `json:"filename"`
		TotalSize int64  `json:"total_size"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": -1, "message": err.Error()})
		return
	}
	data, err := h.backupService.InitRestoreUpload(req.Filename, req.TotalSize)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": -1, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": data})
}

func (h *BackupHandler) UploadRestorePart(c *gin.Context) {
	uploadID := c.Param("uploadId")
	index, err := strconv.Atoi(c.Query("index"))
	if err != nil || index < 0 {
		c.JSON(http.StatusBadRequest, gin.H{"code": -1, "message": "invalid chunk index"})
		return
	}
	n, err := h.backupService.WriteRestoreChunk(uploadID, index, c.Request.Body)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": -1, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{"index": index, "bytes": n}})
}

func (h *BackupHandler) CompleteRestoreUpload(c *gin.Context) {
	uploadID := c.Param("uploadId")
	inspect, err := h.backupService.CompleteRestoreUpload(c.Request.Context(), uploadID)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": -1, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": inspect})
}

func (h *BackupHandler) AbortRestoreUpload(c *gin.Context) {
	h.backupService.AbortRestoreUpload(c.Param("uploadId"))
	c.JSON(http.StatusOK, gin.H{"code": 0, "message": "aborted"})
}

func (h *BackupHandler) InspectBackup(c *gin.Context) {
	var req struct {
		ServerFilename string `json:"server_filename"`
		StagedUploadID string `json:"staged_upload_id"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": -1, "message": err.Error()})
		return
	}
	res, err := h.backupService.InspectBackup(c.Request.Context(), req.ServerFilename, req.StagedUploadID)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": -1, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": res})
}

func (h *BackupHandler) StartRestoreJob(c *gin.Context) {
	var req service.BackupRestoreRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": -1, "message": err.Error()})
		return
	}
	actor := c.GetString("username")
	if actor == "" {
		actor = "admin"
	}
	job, err := h.backupService.StartRestoreJob(req, actor)
	if err != nil {
		if errors.Is(err, service.ErrBackupBusy) {
			c.JSON(http.StatusConflict, gin.H{"code": -1, "message": "已有备份或恢复任务正在运行中", "data": job})
			return
		}
		c.JSON(http.StatusBadRequest, gin.H{"code": -1, "message": err.Error()})
		return
	}
	c.JSON(http.StatusAccepted, gin.H{"code": 0, "message": "恢复任务已启动", "data": job})
}

// ---------- Legacy Compatibility Endpoints ----------

func (h *BackupHandler) DownloadDatabase(c *gin.Context) {
	filename := fmt.Sprintf("yaerp_database_%s.sql", time.Now().Format("20060102_150405"))
	c.Header("Content-Disposition", fmt.Sprintf("attachment; filename=%s", filename))
	c.Header("Content-Type", "application/sql")
	c.Header("Cache-Control", "no-store")
	c.Status(http.StatusOK)

	if err := h.backupService.StreamDatabaseDump(c.Request.Context(), c.Writer); err != nil {
		log.Printf("database backup stream failed: %v", err)
	}
}

func (h *BackupHandler) DownloadConfig(c *gin.Context) {
	data, err := h.backupService.ExportConfig()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": -1, "message": err.Error()})
		return
	}

	filename := fmt.Sprintf("yaerp_config_%s.json", time.Now().Format("20060102_150405"))
	c.Header("Content-Disposition", fmt.Sprintf("attachment; filename=%s", filename))
	c.Data(http.StatusOK, "application/json", data)
}

func (h *BackupHandler) DownloadCombined(c *gin.Context) {
	data, err := h.backupService.CombinedBackup()
	if err != nil {
		if errors.Is(err, service.ErrBackupTooLarge) {
			c.JSON(http.StatusRequestEntityTooLarge, gin.H{"code": -1, "message": err.Error()})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"code": -1, "message": err.Error()})
		return
	}

	filename := fmt.Sprintf("yaerp_backup_%s.tar.gz", time.Now().Format("20060102_150405"))
	c.Header("Content-Disposition", fmt.Sprintf("attachment; filename=%s", filename))
	c.Data(http.StatusOK, "application/gzip", data)
}

func (h *BackupHandler) RestoreDatabase(c *gin.Context) {
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": -1, "message": "restore file is required"})
		return
	}
	defer file.Close()

	payload, err := io.ReadAll(file)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": -1, "message": "failed to read restore file"})
		return
	}

	if err := h.backupService.RestoreDatabase(header.Filename, payload); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": -1, "message": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"code": 0, "message": "database restored successfully"})
}

func (h *BackupHandler) AutomaticStatus(c *gin.Context) {
	status, err := h.backupService.GetAutomaticBackupStatus()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": -1, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": status})
}

func (h *BackupHandler) RunAutomaticBackup(c *gin.Context) {
	status, err := h.backupService.CreateAutomaticDatabaseBackup()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": -1, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "message": "database backup created", "data": status})
}
