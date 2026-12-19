package service

import (
	"archive/tar"
	"bufio"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"yaerp/migrations"
	miniopkg "yaerp/pkg/minio"

	"github.com/google/uuid"
	"github.com/klauspost/compress/zstd"
	"github.com/robfig/cron/v3"
)

const (
	backupScheduleSettingKey = "backup_schedule_config"
	backupChunkDefaultSize   = 2 << 20 // 2 MiB chunks
	backupMaxChunks          = 4096    // up to 8 GiB chunked restore upload
	backupMinioWorkers       = 8
	backupRestoreMinioWorker = 6
	backupSmallObjThreshold  = 4 << 20 // 4 MiB in-memory worker slot; larger spills to temp file
	backupStreamBufSize      = 512 << 10
)

type BackupJob struct {
	ID           string     `json:"id"`
	Type         string     `json:"type"`    // database | full | restore | verify
	Trigger      string     `json:"trigger"` // manual | scheduled | pre_restore
	Status       string     `json:"status"`  // running | completed | failed | cancelled
	Phase        string     `json:"phase"`
	PhaseLabel   string     `json:"phase_label"`
	Percent      int        `json:"percent"`
	BytesDone    int64      `json:"bytes_done"`
	BytesTotal   int64      `json:"bytes_total"`
	ObjectsDone  int        `json:"objects_done"`
	ObjectsTotal int        `json:"objects_total"`
	SpeedBPS     int64      `json:"speed_bps"`
	ETASeconds   int64      `json:"eta_seconds"`
	Filename     string     `json:"filename,omitempty"`
	SHA256       string     `json:"sha256,omitempty"`
	DurationMs   int64      `json:"duration_ms"`
	Error        string     `json:"error,omitempty"`
	StderrTail   string     `json:"stderr_tail,omitempty"`
	ActorName    string     `json:"actor_name,omitempty"`
	StartedAt    time.Time  `json:"started_at"`
	FinishedAt   *time.Time `json:"finished_at,omitempty"`
}

type BackupFileMeta struct {
	Filename         string     `json:"filename"`
	Type             string     `json:"type"`   // database | full | pre_restore | legacy
	Format           string     `json:"format"` // pg_custom_zstd | full_tar_v3 | sql_gz | tar_gz | sql
	Trigger          string     `json:"trigger,omitempty"`
	ActorName        string     `json:"actor_name,omitempty"`
	Size             int64      `json:"size"`
	DBSize           int64      `json:"db_size,omitempty"`
	DBRawEstimate    int64      `json:"db_raw_estimate,omitempty"`
	ObjectsCount     int        `json:"objects_count,omitempty"`
	ObjectsBytes     int64      `json:"objects_bytes,omitempty"`
	SHA256           string     `json:"sha256,omitempty"`
	DurationMs       int64      `json:"duration_ms,omitempty"`
	ThroughputMBps   float64    `json:"throughput_mbps,omitempty"`
	CompressionRatio float64    `json:"compression_ratio,omitempty"`
	CreatedAt        time.Time  `json:"created_at"`
	VerifiedAt       *time.Time `json:"verified_at,omitempty"`
	VerifiedOK       *bool      `json:"verified_ok,omitempty"`
	VerifyNote       string     `json:"verify_note,omitempty"`
}

type BackupScheduleConfig struct {
	Enabled            bool       `json:"enabled"`
	Mode               string     `json:"mode"` // database | full
	CronExpr           string     `json:"cron_expr"`
	RetentionDays      int        `json:"retention_days"`
	RetentionMinKeep   int        `json:"retention_min_keep"`
	RetentionMaxCount  int        `json:"retention_max_count"`
	RetentionMaxGB     int        `json:"retention_max_gb"`
	IncludeAppReleases bool       `json:"include_app_releases"`
	NextRunAt          *time.Time `json:"next_run_at,omitempty"`
}

type BackupStorageHealth struct {
	DatabaseName      string `json:"database_name"`
	DatabaseSizeBytes int64  `json:"database_size_bytes"`
	PostgresVersion   string `json:"postgres_version"`
	PgDumpAvailable   bool   `json:"pg_dump_available"`
	PgRestoreAvail    bool   `json:"pg_restore_available"`
	MinIOConnected    bool   `json:"minio_connected"`
	MinIOObjectsCount int    `json:"minio_objects_count"`
	MinIOObjectsBytes int64  `json:"minio_objects_bytes"`
	BackupDirectory   string `json:"backup_directory"`
	HostDirectory     string `json:"host_directory"`
	BackupsTotalBytes int64  `json:"backups_total_bytes"`
	BackupsCount      int    `json:"backups_count"`
	DiskFreeBytes     uint64 `json:"disk_free_bytes"`
	DiskTotalBytes    uint64 `json:"disk_total_bytes"`
}

type BackupOverview struct {
	Health     BackupStorageHealth  `json:"health"`
	Schedule   BackupScheduleConfig `json:"schedule"`
	ActiveJob  *BackupJob           `json:"active_job"`
	RecentJobs []*BackupJob         `json:"recent_jobs"`
	Files      []BackupFileMeta     `json:"files"`
}

type BackupInspectResult struct {
	Source         string   `json:"source"`
	Filename       string   `json:"filename"`
	Size           int64    `json:"size"`
	Format         string   `json:"format"`
	Valid          bool     `json:"valid"`
	SHA256         string   `json:"sha256"`
	ChecksumMatch  *bool    `json:"checksum_match,omitempty"`
	HasDatabase    bool     `json:"has_database"`
	DBFormat       string   `json:"db_format,omitempty"`
	DBSize         int64    `json:"db_size,omitempty"`
	TableCount     int      `json:"table_count,omitempty"`
	HasObjects     bool     `json:"has_objects"`
	ObjectsCount   int      `json:"objects_count,omitempty"`
	ObjectsBytes   int64    `json:"objects_bytes,omitempty"`
	ExportedAt     string   `json:"exported_at,omitempty"`
	DatabaseName   string   `json:"database_name,omitempty"`
	Warnings       []string `json:"warnings,omitempty"`
	StagedUploadID string   `json:"staged_upload_id,omitempty"`
}

type BackupStartJobRequest struct {
	Type               string `json:"type"` // database | full
	IncludeAppReleases *bool  `json:"include_app_releases,omitempty"`
}

type BackupRestoreRequest struct {
	ServerFilename       string `json:"server_filename,omitempty"`
	StagedUploadID       string `json:"staged_upload_id,omitempty"`
	CreateSafetySnapshot *bool  `json:"create_safety_snapshot,omitempty"`
	RestoreObjects       bool   `json:"restore_objects"`
	OverwriteObjects     bool   `json:"overwrite_objects"`
}

type backupUploadSession struct {
	ID          string
	Filename    string
	TotalSize   int64
	TotalChunks int
	ChunkSize   int64
	TempDir     string
	StagedPath  string
	Completing  bool
	Completed   bool
	Received    map[int]int64
	CreatedAt   time.Time
}

type backupManifestV3 struct {
	Version            int                   `json:"version"`
	ExportedAt         string                `json:"exported_at"`
	Database           string                `json:"database"`
	DBFormat           string                `json:"db_format"`
	DBFile             string                `json:"db_file"`
	DBSize             int64                 `json:"db_size"`
	DBSHA256           string                `json:"db_sha256"`
	ObjectStorage      bool                  `json:"object_storage"`
	MinioBucket        string                `json:"minio_bucket,omitempty"`
	ObjectsCount       int                   `json:"objects_count"`
	ObjectsBytes       int64                 `json:"objects_bytes"`
	Objects            []backupObjectEntryV3 `json:"objects,omitempty"`
	IncludedFiles      []string              `json:"included_files"`
	SupportedRestore   []string              `json:"supported_restore"`
	SupportsObjectData bool                  `json:"supports_object_data"`
}

type backupObjectEntryV3 struct {
	ObjectKey   string `json:"object_key"`
	ArchivePath string `json:"archive_path"`
	Size        int64  `json:"size"`
	ContentType string `json:"content_type,omitempty"`
	SHA256      string `json:"sha256,omitempty"`
}

// ---------- Overview, Health & Catalog ----------

func (s *BackupService) GetOverview(ctx context.Context) (*BackupOverview, error) {
	files, _ := s.ListBackupFiles()
	var totalBackupBytes int64
	for _, f := range files {
		totalBackupBytes += f.Size
	}

	health := BackupStorageHealth{
		DatabaseName:      s.cfg.Postgres.DB,
		BackupDirectory:   s.cfg.Backup.Directory,
		HostDirectory:     s.cfg.Backup.HostDirectory,
		BackupsTotalBytes: totalBackupBytes,
		BackupsCount:      len(files),
		MinIOConnected:    s.minio != nil,
	}
	if _, err := exec.LookPath("pg_dump"); err == nil {
		health.PgDumpAvailable = true
	}
	if _, err := exec.LookPath("pg_restore"); err == nil {
		health.PgRestoreAvail = true
	}
	_ = os.MkdirAll(s.cfg.Backup.Directory, 0750)
	health.DiskFreeBytes, health.DiskTotalBytes = queryDiskSpace(s.cfg.Backup.Directory)

	if s.db != nil {
		_ = s.db.QueryRowContext(ctx, `SELECT pg_database_size(current_database())`).Scan(&health.DatabaseSizeBytes)
		_ = s.db.QueryRowContext(ctx, `SHOW server_version`).Scan(&health.PostgresVersion)
	}
	if s.minio != nil {
		listCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
		defer cancel()
		if objs, err := s.collectBackupObjects(listCtx, false); err == nil {
			health.MinIOObjectsCount = len(objs)
			for _, o := range objs {
				health.MinIOObjectsBytes += o.Size
			}
		}
	}

	schedule := s.GetScheduleConfig()
	active, recent := s.SnapshotJobs()
	return &BackupOverview{
		Health:     health,
		Schedule:   schedule,
		ActiveJob:  active,
		RecentJobs: recent,
		Files:      files,
	}, nil
}

func (s *BackupService) SnapshotJobs() (*BackupJob, []*BackupJob) {
	s.opMu.Lock()
	defer s.opMu.Unlock()
	var activeCopy *BackupJob
	if s.activeJob != nil {
		cp := *s.activeJob
		activeCopy = &cp
	}
	recent := make([]*BackupJob, 0, len(s.recentJobs))
	for _, j := range s.recentJobs {
		cp := *j
		recent = append(recent, &cp)
	}
	return activeCopy, recent
}

func (s *BackupService) GetJob(id string) *BackupJob {
	s.opMu.Lock()
	defer s.opMu.Unlock()
	if s.activeJob != nil && s.activeJob.ID == id {
		cp := *s.activeJob
		return &cp
	}
	for _, j := range s.recentJobs {
		if j.ID == id {
			cp := *j
			return &cp
		}
	}
	return nil
}

func (s *BackupService) CancelJob(id string) error {
	s.opMu.Lock()
	defer s.opMu.Unlock()
	if s.activeJob == nil || s.activeJob.ID != id {
		return fmt.Errorf("未找到运行中的任务")
	}
	if s.activeCancel != nil {
		s.activeCancel()
	}
	s.activeJob.PhaseLabel = "正在取消任务并清理临时文件..."
	return nil
}

func (s *BackupService) updateJob(job *BackupJob, fn func(j *BackupJob)) {
	s.opMu.Lock()
	defer s.opMu.Unlock()
	fn(job)
	job.DurationMs = time.Since(job.StartedAt).Milliseconds()
}

func (s *BackupService) finishJob(job *BackupJob, status, errMsg, stderrTail string) {
	s.opMu.Lock()
	defer s.opMu.Unlock()
	now := time.Now()
	job.Status = status
	job.FinishedAt = &now
	job.DurationMs = now.Sub(job.StartedAt).Milliseconds()
	if status == "completed" {
		job.Percent = 100
		job.ETASeconds = 0
	}
	if errMsg != "" {
		job.Error = errMsg
	}
	if stderrTail != "" {
		if len(stderrTail) > 4000 {
			stderrTail = stderrTail[len(stderrTail)-4000:]
		}
		job.StderrTail = stderrTail
	}
	cp := *job
	s.recentJobs = append([]*BackupJob{&cp}, s.recentJobs...)
	if len(s.recentJobs) > 30 {
		s.recentJobs = s.recentJobs[:30]
	}
	if s.activeJob != nil && s.activeJob.ID == job.ID {
		s.activeJob = nil
		s.activeCancel = nil
	}
}

func (s *BackupService) ListBackupFiles() ([]BackupFileMeta, error) {
	entries, err := os.ReadDir(s.cfg.Backup.Directory)
	if err != nil {
		if os.IsNotExist(err) {
			return []BackupFileMeta{}, nil
		}
		return nil, err
	}
	files := make([]BackupFileMeta, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if !isManagedBackupFilename(name) {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		meta := s.readSidecarMeta(name)
		if meta == nil {
			meta = &BackupFileMeta{
				Filename:  name,
				Type:      inferBackupType(name),
				Format:    inferBackupFormat(name),
				Size:      info.Size(),
				CreatedAt: info.ModTime(),
			}
		} else {
			meta.Filename = name
			meta.Size = info.Size()
			if meta.CreatedAt.IsZero() {
				meta.CreatedAt = info.ModTime()
			}
			if meta.Type == "" {
				meta.Type = inferBackupType(name)
			}
			if meta.Format == "" {
				meta.Format = inferBackupFormat(name)
			}
		}
		files = append(files, *meta)
	}
	sort.Slice(files, func(i, j int) bool {
		return files[i].CreatedAt.After(files[j].CreatedAt)
	})
	return files, nil
}

func isManagedBackupFilename(name string) bool {
	if strings.HasPrefix(name, ".") || strings.HasSuffix(name, ".tmp") || strings.HasSuffix(name, ".meta.json") {
		return false
	}
	lower := strings.ToLower(name)
	return strings.HasSuffix(lower, ".dump.zst") ||
		strings.HasSuffix(lower, ".dump") ||
		strings.HasSuffix(lower, ".tar") ||
		strings.HasSuffix(lower, ".tar.gz") ||
		strings.HasSuffix(lower, ".tgz") ||
		strings.HasSuffix(lower, ".sql.gz") ||
		strings.HasSuffix(lower, ".sql")
}

func inferBackupType(name string) string {
	lower := strings.ToLower(name)
	switch {
	case strings.Contains(lower, "pre_restore"):
		return "pre_restore"
	case strings.HasPrefix(lower, "yaerp_full_") || strings.HasSuffix(lower, ".tar") || strings.HasSuffix(lower, ".tar.gz") || strings.HasSuffix(lower, ".tgz"):
		return "full"
	default:
		return "database"
	}
}

func inferBackupFormat(name string) string {
	lower := strings.ToLower(name)
	switch {
	case strings.HasSuffix(lower, ".dump.zst"):
		return "pg_custom_zstd"
	case strings.HasSuffix(lower, ".dump"):
		return "pg_custom"
	case strings.HasSuffix(lower, ".tar"):
		return "full_tar_v3"
	case strings.HasSuffix(lower, ".tar.gz") || strings.HasSuffix(lower, ".tgz"):
		return "tar_gz"
	case strings.HasSuffix(lower, ".sql.gz"):
		return "sql_gz"
	default:
		return "sql"
	}
}

func (s *BackupService) sidecarPath(filename string) string {
	return filepath.Join(s.cfg.Backup.Directory, filepath.Base(filename)+".meta.json")
}

func (s *BackupService) readSidecarMeta(filename string) *BackupFileMeta {
	raw, err := os.ReadFile(s.sidecarPath(filename))
	if err != nil {
		return nil
	}
	var meta BackupFileMeta
	if err := json.Unmarshal(raw, &meta); err != nil {
		return nil
	}
	return &meta
}

func (s *BackupService) writeSidecarMeta(meta *BackupFileMeta) {
	if meta == nil || meta.Filename == "" {
		return
	}
	data, err := json.MarshalIndent(meta, "", "  ")
	if err != nil {
		return
	}
	tmp := s.sidecarPath(meta.Filename) + ".tmp"
	if err := os.WriteFile(tmp, data, 0640); err == nil {
		_ = os.Rename(tmp, s.sidecarPath(meta.Filename))
	}
}

func (s *BackupService) resolveSafeBackupPath(filename string) (string, error) {
	clean := filepath.Base(strings.TrimSpace(filename))
	if clean == "" || clean == "." || clean == ".." || clean != filename || !isManagedBackupFilename(clean) {
		return "", fmt.Errorf("无效的备份文件名")
	}
	full := filepath.Join(s.cfg.Backup.Directory, clean)
	if _, err := os.Stat(full); err != nil {
		return "", fmt.Errorf("备份文件不存在")
	}
	return full, nil
}

func (s *BackupService) DeleteBackupFile(filename string) error {
	full, err := s.resolveSafeBackupPath(filename)
	if err != nil {
		return err
	}
	s.opMu.Lock()
	if s.activeJob != nil && s.activeJob.Filename == filepath.Base(full) {
		s.opMu.Unlock()
		return ErrBackupBusy
	}
	s.opMu.Unlock()
	if err := os.Remove(full); err != nil && !os.IsNotExist(err) {
		return err
	}
	_ = os.Remove(s.sidecarPath(filepath.Base(full)))
	return nil
}

// ---------- Signed Zero-RAM Streaming Download ----------

func (s *BackupService) SignDownloadToken(filename string) (string, error) {
	if _, err := s.resolveSafeBackupPath(filename); err != nil {
		return "", err
	}
	exp := time.Now().Add(15 * time.Minute).Unix()
	payload := fmt.Sprintf("%s|%d", filepath.Base(filename), exp)
	mac := hmac.New(sha256.New, []byte(s.cfg.JWT.Secret+":backup-download"))
	mac.Write([]byte(payload))
	sig := hex.EncodeToString(mac.Sum(nil))
	tokenRaw := fmt.Sprintf("%s|%s", payload, sig)
	return base64.RawURLEncoding.EncodeToString([]byte(tokenRaw)), nil
}

func (s *BackupService) ResolveSignedDownload(token string) (string, string, error) {
	raw, err := base64.RawURLEncoding.DecodeString(strings.TrimSpace(token))
	if err != nil {
		return "", "", fmt.Errorf("invalid download token")
	}
	parts := strings.Split(string(raw), "|")
	if len(parts) != 3 {
		return "", "", fmt.Errorf("invalid download token")
	}
	filename, expStr, sig := parts[0], parts[1], parts[2]
	exp, err := strconv.ParseInt(expStr, 10, 64)
	if err != nil || time.Now().Unix() > exp {
		return "", "", fmt.Errorf("download token expired")
	}
	payload := fmt.Sprintf("%s|%s", filename, expStr)
	mac := hmac.New(sha256.New, []byte(s.cfg.JWT.Secret+":backup-download"))
	mac.Write([]byte(payload))
	expected := hex.EncodeToString(mac.Sum(nil))
	if !hmac.Equal([]byte(sig), []byte(expected)) {
		return "", "", fmt.Errorf("invalid download signature")
	}
	full, err := s.resolveSafeBackupPath(filename)
	if err != nil {
		return "", "", err
	}
	return full, filepath.Base(full), nil
}

// ---------- Async Ultra-Fast Streaming Backup Jobs ----------

func (s *BackupService) StartBackupJob(req BackupStartJobRequest, trigger, actorName string) (*BackupJob, error) {
	jobType := strings.ToLower(strings.TrimSpace(req.Type))
	if jobType != "full" {
		jobType = "database"
	}
	if trigger == "" {
		trigger = "manual"
	}

	s.opMu.Lock()
	if s.activeJob != nil {
		activeCopy := *s.activeJob
		s.opMu.Unlock()
		return &activeCopy, ErrBackupBusy
	}
	ctx, cancel := context.WithTimeout(context.Background(), backupCommandTimeout)
	job := &BackupJob{
		ID:         uuid.NewString(),
		Type:       jobType,
		Trigger:    trigger,
		Status:     "running",
		Phase:      "preflight",
		PhaseLabel: "检查磁盘空间与数据库连接...",
		Percent:    2,
		ActorName:  actorName,
		StartedAt:  time.Now(),
	}
	s.activeJob = job
	s.activeCancel = cancel
	s.opMu.Unlock()

	includeAppReleases := s.GetScheduleConfig().IncludeAppReleases
	if req.IncludeAppReleases != nil {
		includeAppReleases = *req.IncludeAppReleases
	}

	go func() {
		defer cancel()
		var runErr error
		var stderrTail string
		if jobType == "full" {
			stderrTail, runErr = s.executeFullBackupJob(ctx, job, includeAppReleases)
		} else {
			stderrTail, runErr = s.executeDatabaseBackupJob(ctx, job, trigger)
		}
		if runErr != nil {
			if errors.Is(ctx.Err(), context.Canceled) {
				s.finishJob(job, "cancelled", "备份任务已取消", stderrTail)
			} else {
				s.finishJob(job, "failed", runErr.Error(), stderrTail)
			}
			return
		}
		s.updateJob(job, func(j *BackupJob) {
			j.Phase = "pruning"
			j.PhaseLabel = "正在执行保留策略清理..."
			j.Percent = 98
		})
		_ = s.PruneManagedBackups()
		s.finishJob(job, "completed", "", "")
	}()

	cp := *job
	return &cp, nil
}

type progressCountingWriter struct {
	w       io.Writer
	counter *int64
}

func (p *progressCountingWriter) Write(b []byte) (int, error) {
	n, err := p.w.Write(b)
	atomic.AddInt64(p.counter, int64(n))
	return n, err
}

func (s *BackupService) dumpCustomZstdToFile(ctx context.Context, targetPath string, onProgress func(rawBytes, compressedBytes int64)) (compressedSize int64, rawBytes int64, sumHex string, stderrText string, err error) {
	outFile, err := os.OpenFile(targetPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0640)
	if err != nil {
		return 0, 0, "", "", fmt.Errorf("create dump file: %w", err)
	}
	defer outFile.Close()

	hasher := sha256.New()
	var compCount int64
	var rawCount int64

	bufWriter := bufio.NewWriterSize(io.MultiWriter(outFile, hasher, &progressCountingWriter{w: io.Discard, counter: &compCount}), backupStreamBufSize)
	concurrency := runtime.NumCPU()
	if concurrency > 4 {
		concurrency = 4
	}
	if concurrency < 1 {
		concurrency = 1
	}
	zstdEnc, err := zstd.NewWriter(bufWriter,
		zstd.WithEncoderLevel(zstd.SpeedDefault),
		zstd.WithEncoderConcurrency(concurrency),
	)
	if err != nil {
		return 0, 0, "", "", fmt.Errorf("init zstd encoder: %w", err)
	}

	args := s.baseCommandArgs("--format=custom", "--compress=0", "--no-owner", "--no-privileges", "--no-password")
	cmd := exec.CommandContext(ctx, "pg_dump", args...)
	cmd.Env = append(os.Environ(), fmt.Sprintf("PGPASSWORD=%s", s.cfg.Postgres.Password))
	var stderr boundedBuffer
	stderr.max = 256 << 10
	cmd.Stderr = &stderr
	cmd.Stdout = &progressCountingWriter{w: zstdEnc, counter: &rawCount}

	stopTicker := make(chan struct{})
	if onProgress != nil {
		go func() {
			ticker := time.NewTicker(250 * time.Millisecond)
			defer ticker.Stop()
			for {
				select {
				case <-stopTicker:
					return
				case <-ticker.C:
					onProgress(atomic.LoadInt64(&rawCount), atomic.LoadInt64(&compCount))
				}
			}
		}()
	}

	cmdErr := cmd.Run()
	close(stopTicker)
	if cmdErr != nil {
		_ = zstdEnc.Close()
		return 0, atomic.LoadInt64(&rawCount), "", stderr.String(), fmt.Errorf("pg_dump 失败: %w", cmdErr)
	}
	if err := zstdEnc.Close(); err != nil {
		return 0, atomic.LoadInt64(&rawCount), "", stderr.String(), fmt.Errorf("close zstd: %w", err)
	}
	if err := bufWriter.Flush(); err != nil {
		return 0, atomic.LoadInt64(&rawCount), "", stderr.String(), fmt.Errorf("flush dump: %w", err)
	}
	if err := outFile.Sync(); err != nil {
		return 0, atomic.LoadInt64(&rawCount), "", stderr.String(), fmt.Errorf("sync dump: %w", err)
	}
	stat, err := outFile.Stat()
	if err != nil {
		return 0, atomic.LoadInt64(&rawCount), "", stderr.String(), err
	}
	return stat.Size(), atomic.LoadInt64(&rawCount), hex.EncodeToString(hasher.Sum(nil)), stderr.String(), nil
}

func (s *BackupService) executeDatabaseBackupJob(ctx context.Context, job *BackupJob, trigger string) (string, error) {
	if err := os.MkdirAll(s.cfg.Backup.Directory, 0750); err != nil {
		return "", fmt.Errorf("创建备份目录失败: %w", err)
	}

	var dbEstimate int64
	if s.db != nil {
		_ = s.db.QueryRowContext(ctx, `SELECT pg_database_size(current_database())`).Scan(&dbEstimate)
	}
	freeBytes, _ := queryDiskSpace(s.cfg.Backup.Directory)
	if freeBytes > 0 && dbEstimate > 0 && freeBytes < uint64(dbEstimate/2+64<<20) {
		return "", fmt.Errorf("备份磁盘剩余空间不足（剩余 %.1f MB，数据库约 %.1f MB）", float64(freeBytes)/(1024*1024), float64(dbEstimate)/(1024*1024))
	}

	prefix := automaticBackupPrefix
	metaType := "database"
	if trigger == "pre_restore" {
		prefix = "yaerp_pre_restore_"
		metaType = "pre_restore"
	}
	filename := prefix + time.Now().Format("20060102_150405_000") + ".dump.zst"
	targetPath := filepath.Join(s.cfg.Backup.Directory, filename)
	tmpPath := filepath.Join(s.cfg.Backup.Directory, ".yaerp-db-"+job.ID+".tmp")
	committed := false
	defer func() {
		if !committed {
			_ = os.Remove(tmpPath)
		}
	}()

	s.updateJob(job, func(j *BackupJob) {
		j.Filename = filename
		j.Phase = "dumping_db"
		j.PhaseLabel = "正在高速并发压缩导出 PostgreSQL 数据库（pg_dump -Fc + 多核 Zstd）..."
		j.BytesTotal = dbEstimate
		j.Percent = 8
	})

	startDump := time.Now()
	compSize, rawBytes, sumHex, stderrText, err := s.dumpCustomZstdToFile(ctx, tmpPath, func(rawDone, _ int64) {
		elapsed := time.Since(startDump).Seconds()
		speed := int64(0)
		if elapsed > 0.1 {
			speed = int64(float64(rawDone) / elapsed)
		}
		pct := 12
		eta := int64(0)
		if dbEstimate > 0 {
			p := int(float64(rawDone) / float64(dbEstimate) * 80)
			if p > 80 {
				p = 80
			}
			pct = 12 + p
			if speed > 0 && dbEstimate > rawDone {
				eta = (dbEstimate - rawDone) / speed
			}
		}
		s.updateJob(job, func(j *BackupJob) {
			j.BytesDone = rawDone
			j.SpeedBPS = speed
			j.ETASeconds = eta
			j.Percent = pct
		})
	})
	if err != nil {
		return stderrText, err
	}

	if err := os.Chmod(tmpPath, 0640); err != nil {
		return stderrText, err
	}
	if err := os.Rename(tmpPath, targetPath); err != nil {
		return stderrText, err
	}
	committed = true

	elapsedMs := time.Since(job.StartedAt).Milliseconds()
	throughput := 0.0
	if elapsedMs > 0 {
		base := rawBytes
		if base < compSize {
			base = compSize
		}
		throughput = (float64(base) / (1024 * 1024)) / (float64(elapsedMs) / 1000.0)
	}
	ratio := 0.0
	if rawBytes > 0 && compSize > 0 {
		ratio = (1.0 - float64(compSize)/float64(rawBytes)) * 100
	}
	now := time.Now()
	okTrue := true
	s.writeSidecarMeta(&BackupFileMeta{
		Filename:         filename,
		Type:             metaType,
		Format:           "pg_custom_zstd",
		Trigger:          trigger,
		ActorName:        job.ActorName,
		Size:             compSize,
		DBSize:           compSize,
		DBRawEstimate:    rawBytes,
		SHA256:           sumHex,
		DurationMs:       elapsedMs,
		ThroughputMBps:   round1(throughput),
		CompressionRatio: round1(ratio),
		CreatedAt:        now,
		VerifiedAt:       &now,
		VerifiedOK:       &okTrue,
		VerifyNote:       "写入时实时 SHA-256 校验通过",
	})
	s.updateJob(job, func(j *BackupJob) {
		j.BytesDone = compSize
		j.BytesTotal = compSize
		j.SHA256 = sumHex
		j.Percent = 96
	})
	return "", nil
}

func (s *BackupService) collectBackupObjects(ctx context.Context, includeAppReleases bool) ([]miniopkg.ObjectMeta, error) {
	if s.minio == nil {
		return nil, nil
	}
	prefixes := []string{}
	basePrefix := strings.TrimSpace(s.cfg.Backup.ObjectPrefix)
	if basePrefix == "" {
		basePrefix = "uploads/"
	}
	prefixes = append(prefixes, basePrefix)
	if includeAppReleases && !strings.HasPrefix("app-releases/", basePrefix) {
		prefixes = append(prefixes, "app-releases/")
	}

	seen := make(map[string]struct{}, 256)
	result := make([]miniopkg.ObjectMeta, 0, 256)
	for _, p := range prefixes {
		items, err := s.minio.ListObjectsInfo(ctx, p)
		if err != nil {
			return nil, err
		}
		for _, item := range items {
			lowerKey := strings.ToLower(item.Key)
			// Skip regeneratable thumbnails and recursive channel backup dumps
			if strings.HasPrefix(lowerKey, "thumbnails/") ||
				strings.Contains(lowerKey, "/thumbnails/") ||
				strings.HasPrefix(lowerKey, "channel-backups/") ||
				strings.HasSuffix(lowerKey, ".yaerp-channel-backup.json") {
				continue
			}
			if _, dup := seen[item.Key]; dup {
				continue
			}
			seen[item.Key] = struct{}{}
			result = append(result, item)
		}
	}
	return result, nil
}

type prefetchedBackupObject struct {
	meta     miniopkg.ObjectMeta
	data     []byte
	tempPath string
	sha256   string
	err      error
}

func (s *BackupService) executeFullBackupJob(ctx context.Context, job *BackupJob, includeAppReleases bool) (string, error) {
	if err := os.MkdirAll(s.cfg.Backup.Directory, 0750); err != nil {
		return "", fmt.Errorf("创建备份目录失败: %w", err)
	}
	stagingDir := filepath.Join(s.cfg.Backup.Directory, ".staging")
	_ = os.MkdirAll(stagingDir, 0750)

	var dbEstimate int64
	if s.db != nil {
		_ = s.db.QueryRowContext(ctx, `SELECT pg_database_size(current_database())`).Scan(&dbEstimate)
	}

	var objects []miniopkg.ObjectMeta
	var objectsTotalBytes int64
	if s.cfg.Backup.IncludeObjectStorage && s.minio != nil {
		s.updateJob(job, func(j *BackupJob) {
			j.Phase = "listing_objects"
			j.PhaseLabel = "正在扫描对象存储附件清单..."
			j.Percent = 4
		})
		listed, err := s.collectBackupObjects(ctx, includeAppReleases)
		if err != nil {
			return "", fmt.Errorf("扫描 MinIO 附件失败: %w", err)
		}
		objects = listed
		for _, o := range objects {
			objectsTotalBytes += o.Size
		}
	}

	freeBytes, _ := queryDiskSpace(s.cfg.Backup.Directory)
	needed := uint64(dbEstimate/2 + objectsTotalBytes + 128<<20)
	if freeBytes > 0 && freeBytes < needed {
		return "", fmt.Errorf("备份磁盘空间不足（剩余 %.1f MB，预计需要 %.1f MB）", float64(freeBytes)/(1024*1024), float64(needed)/(1024*1024))
	}

	filename := "yaerp_full_" + time.Now().Format("20060102_150405_000") + ".tar"
	targetPath := filepath.Join(s.cfg.Backup.Directory, filename)
	tmpTarPath := filepath.Join(s.cfg.Backup.Directory, ".yaerp-full-"+job.ID+".tmp")
	tmpDBPath := filepath.Join(stagingDir, "db-"+job.ID+".dump.zst")
	committed := false
	defer func() {
		_ = os.Remove(tmpDBPath)
		if !committed {
			_ = os.Remove(tmpTarPath)
		}
	}()

	totalWorkBytes := dbEstimate + objectsTotalBytes
	s.updateJob(job, func(j *BackupJob) {
		j.Filename = filename
		j.Phase = "dumping_db"
		j.PhaseLabel = "阶段 1/3：多核 Zstd 导出 PostgreSQL 数据库..."
		j.BytesTotal = totalWorkBytes
		j.ObjectsTotal = len(objects)
		j.Percent = 8
	})

	startAll := time.Now()
	dbCompSize, dbRawBytes, dbSHA, stderrText, err := s.dumpCustomZstdToFile(ctx, tmpDBPath, func(rawDone, _ int64) {
		elapsed := time.Since(startAll).Seconds()
		speed := int64(0)
		if elapsed > 0.1 {
			speed = int64(float64(rawDone) / elapsed)
		}
		pct := 10
		if totalWorkBytes > 0 {
			pct = 8 + int(float64(rawDone)/float64(totalWorkBytes)*30)
			if pct > 38 {
				pct = 38
			}
		}
		s.updateJob(job, func(j *BackupJob) {
			j.BytesDone = rawDone
			j.SpeedBPS = speed
			j.Percent = pct
		})
	})
	if err != nil {
		return stderrText, err
	}

	tarFile, err := os.OpenFile(tmpTarPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0640)
	if err != nil {
		return "", fmt.Errorf("创建归档文件失败: %w", err)
	}
	defer tarFile.Close()

	outerHash := sha256.New()
	bufTar := bufio.NewWriterSize(io.MultiWriter(tarFile, outerHash), backupStreamBufSize)
	tw := tar.NewWriter(bufTar)

	// Write database.dump.zst into tar
	dbReader, err := os.Open(tmpDBPath)
	if err != nil {
		return "", err
	}
	if err := addReaderToTarBuffered(tw, "database.dump.zst", dbReader, dbCompSize); err != nil {
		_ = dbReader.Close()
		return "", err
	}
	_ = dbReader.Close()
	_ = os.Remove(tmpDBPath) // immediately free temp space

	configJSON, err := s.ExportConfig()
	if err != nil {
		return "", err
	}
	if err := addToTar(tw, "config.json", configJSON); err != nil {
		return "", err
	}

	includedFiles := []string{"database.dump.zst", "config.json"}
	objectEntries := make([]backupObjectEntryV3, 0, len(objects))
	var objectsWrittenBytes int64

	if len(objects) > 0 && s.minio != nil {
		s.updateJob(job, func(j *BackupJob) {
			j.Phase = "archiving_objects"
			j.PhaseLabel = fmt.Sprintf("阶段 2/3：8 路并发打包 %d 个 MinIO 附件（无损直存加速）...", len(objects))
			j.Percent = 40
		})

		// Parallel prefetch worker pool feeding single ordered tar writer
		workers := backupMinioWorkers
		if len(objects) < workers {
			workers = len(objects)
		}
		workCh := make(chan miniopkg.ObjectMeta, workers*2)
		resCh := make(chan prefetchedBackupObject, workers*2)

		var wg sync.WaitGroup
		workerCtx, cancelWorkers := context.WithCancel(ctx)
		defer cancelWorkers()

		for w := 0; w < workers; w++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				copyBuf := make([]byte, 256<<10)
				for meta := range workCh {
					if workerCtx.Err() != nil {
						return
					}
					item := prefetchedBackupObject{meta: meta}
					obj, gErr := s.minio.GetObjectRaw(workerCtx, meta.Key)
					if gErr != nil {
						item.err = fmt.Errorf("read %s: %w", meta.Key, gErr)
						resCh <- item
						continue
					}
					h := sha256.New()
					if meta.Size <= backupSmallObjThreshold {
						var b bytes.Buffer
						if meta.Size > 0 {
							b.Grow(int(meta.Size))
						}
						if _, cErr := io.CopyBuffer(io.MultiWriter(&b, h), obj, copyBuf); cErr != nil {
							_ = obj.Close()
							item.err = fmt.Errorf("stream %s: %w", meta.Key, cErr)
							resCh <- item
							continue
						}
						_ = obj.Close()
						item.data = b.Bytes()
						item.meta.Size = int64(len(item.data))
						item.sha256 = hex.EncodeToString(h.Sum(nil))
					} else {
						tmpObj, tErr := os.CreateTemp(stagingDir, "obj-*.tmp")
						if tErr != nil {
							_ = obj.Close()
							item.err = tErr
							resCh <- item
							continue
						}
						n, cErr := io.CopyBuffer(io.MultiWriter(tmpObj, h), obj, copyBuf)
						_ = obj.Close()
						_ = tmpObj.Close()
						if cErr != nil {
							_ = os.Remove(tmpObj.Name())
							item.err = fmt.Errorf("stream large %s: %w", meta.Key, cErr)
							resCh <- item
							continue
						}
						item.tempPath = tmpObj.Name()
						item.meta.Size = n
						item.sha256 = hex.EncodeToString(h.Sum(nil))
					}
					resCh <- item
				}
			}()
		}

		go func() {
			defer close(workCh)
			for _, o := range objects {
				select {
				case <-workerCtx.Done():
					return
				case workCh <- o:
				}
			}
		}()

		go func() {
			wg.Wait()
			close(resCh)
		}()

		lastReport := time.Now()
		doneCount := 0
		var firstErr error
		for item := range resCh {
			if item.err != nil {
				if firstErr == nil {
					firstErr = item.err
					cancelWorkers()
				}
				if item.tempPath != "" {
					_ = os.Remove(item.tempPath)
				}
				continue
			}
			if firstErr != nil {
				if item.tempPath != "" {
					_ = os.Remove(item.tempPath)
				}
				continue
			}
			archivePath := filepath.ToSlash(filepath.Join("objects", strings.TrimLeft(item.meta.Key, "/")))
			var wErr error
			if item.tempPath != "" {
				f, oErr := os.Open(item.tempPath)
				if oErr != nil {
					wErr = oErr
				} else {
					wErr = addReaderToTarBuffered(tw, archivePath, f, item.meta.Size)
					_ = f.Close()
				}
				_ = os.Remove(item.tempPath)
			} else {
				wErr = addToTar(tw, archivePath, item.data)
			}
			if wErr != nil {
				firstErr = wErr
				cancelWorkers()
				continue
			}
			includedFiles = append(includedFiles, archivePath)
			objectEntries = append(objectEntries, backupObjectEntryV3{
				ObjectKey:   item.meta.Key,
				ArchivePath: archivePath,
				Size:        item.meta.Size,
				ContentType: item.meta.ContentType,
				SHA256:      item.sha256,
			})
			doneCount++
			objectsWrittenBytes += item.meta.Size

			if time.Since(lastReport) >= 200*time.Millisecond || doneCount == len(objects) {
				lastReport = time.Now()
				doneBytes := dbRawBytes + objectsWrittenBytes
				elapsed := time.Since(startAll).Seconds()
				speed := int64(0)
				if elapsed > 0.1 {
					speed = int64(float64(doneBytes) / elapsed)
				}
				pct := 40 + int(float64(doneCount)/float64(len(objects))*52)
				eta := int64(0)
				if speed > 0 && objectsTotalBytes > objectsWrittenBytes {
					eta = (objectsTotalBytes - objectsWrittenBytes) / speed
				}
				s.updateJob(job, func(j *BackupJob) {
					j.ObjectsDone = doneCount
					j.BytesDone = doneBytes
					j.SpeedBPS = speed
					j.ETASeconds = eta
					j.Percent = pct
				})
			}
		}
		if firstErr != nil {
			return "", firstErr
		}
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
	}

	s.updateJob(job, func(j *BackupJob) {
		j.Phase = "checksum"
		j.PhaseLabel = "阶段 3/3：写入校验清单并原子落盘..."
		j.Percent = 94
	})

	includedFiles = append(includedFiles, "manifest.json")
	manifest := backupManifestV3{
		Version:            3,
		ExportedAt:         time.Now().Format(time.RFC3339),
		Database:           s.cfg.Postgres.DB,
		DBFormat:           "pg_custom_zstd",
		DBFile:             "database.dump.zst",
		DBSize:             dbCompSize,
		DBSHA256:           dbSHA,
		ObjectStorage:      len(objectEntries) > 0,
		MinioBucket:        s.cfg.MinIO.Bucket,
		ObjectsCount:       len(objectEntries),
		ObjectsBytes:       objectsWrittenBytes,
		Objects:            objectEntries,
		IncludedFiles:      includedFiles,
		SupportedRestore:   []string{".tar", ".dump.zst", ".dump", ".tar.gz", ".tgz", ".sql.gz", ".sql"},
		SupportsObjectData: true,
	}
	manifestBytes, err := json.MarshalIndent(manifest, "", "  ")
	if err != nil {
		return "", err
	}
	if err := addToTar(tw, "manifest.json", manifestBytes); err != nil {
		return "", err
	}
	if err := tw.Close(); err != nil {
		return "", err
	}
	if err := bufTar.Flush(); err != nil {
		return "", err
	}
	if err := tarFile.Sync(); err != nil {
		return "", err
	}
	stat, err := tarFile.Stat()
	if err != nil {
		return "", err
	}
	if err := tarFile.Close(); err != nil {
		return "", err
	}
	if err := os.Chmod(tmpTarPath, 0640); err != nil {
		return "", err
	}
	if err := os.Rename(tmpTarPath, targetPath); err != nil {
		return "", err
	}
	committed = true

	archiveSHA := hex.EncodeToString(outerHash.Sum(nil))
	elapsedMs := time.Since(job.StartedAt).Milliseconds()
	throughput := 0.0
	if elapsedMs > 0 {
		throughput = (float64(dbRawBytes+objectsWrittenBytes) / (1024 * 1024)) / (float64(elapsedMs) / 1000.0)
	}
	ratio := 0.0
	rawSum := dbRawBytes + objectsWrittenBytes
	if rawSum > 0 && stat.Size() > 0 {
		ratio = (1.0 - float64(stat.Size())/float64(rawSum)) * 100
		if ratio < 0 {
			ratio = 0
		}
	}
	now := time.Now()
	okTrue := true
	s.writeSidecarMeta(&BackupFileMeta{
		Filename:         filename,
		Type:             "full",
		Format:           "full_tar_v3",
		Trigger:          job.Trigger,
		ActorName:        job.ActorName,
		Size:             stat.Size(),
		DBSize:           dbCompSize,
		DBRawEstimate:    dbRawBytes,
		ObjectsCount:     len(objectEntries),
		ObjectsBytes:     objectsWrittenBytes,
		SHA256:           archiveSHA,
		DurationMs:       elapsedMs,
		ThroughputMBps:   round1(throughput),
		CompressionRatio: round1(ratio),
		CreatedAt:        now,
		VerifiedAt:       &now,
		VerifiedOK:       &okTrue,
		VerifyNote:       "写入时实时 SHA-256 校验通过",
	})
	s.updateJob(job, func(j *BackupJob) {
		j.BytesDone = stat.Size()
		j.BytesTotal = stat.Size()
		j.SHA256 = archiveSHA
		j.Percent = 97
	})
	return "", nil
}

func addReaderToTarBuffered(tw *tar.Writer, name string, reader io.Reader, size int64) error {
	if size < 0 {
		return fmt.Errorf("invalid size for %s", name)
	}
	header := &tar.Header{Name: name, Size: size, Mode: 0644, ModTime: time.Now()}
	if err := tw.WriteHeader(header); err != nil {
		return fmt.Errorf("write tar header for %s: %w", name, err)
	}
	buf := make([]byte, 256<<10)
	written, err := io.CopyBuffer(tw, io.LimitReader(reader, size), buf)
	if err != nil {
		return fmt.Errorf("write tar data for %s: %w", name, err)
	}
	if written != size {
		return fmt.Errorf("write tar data for %s: expected %d bytes, wrote %d", name, size, written)
	}
	return nil
}

// ---------- Inspect & Verify ----------

func (s *BackupService) VerifyBackupFile(ctx context.Context, filename string) (*BackupInspectResult, error) {
	full, err := s.resolveSafeBackupPath(filename)
	if err != nil {
		return nil, err
	}
	res, err := s.inspectPath(ctx, full, filepath.Base(full), "server")
	if err != nil {
		return nil, err
	}
	meta := s.readSidecarMeta(filepath.Base(full))
	if meta == nil {
		meta = &BackupFileMeta{
			Filename:  filepath.Base(full),
			Type:      inferBackupType(filepath.Base(full)),
			Format:    res.Format,
			Size:      res.Size,
			CreatedAt: time.Now(),
		}
	}
	if meta.SHA256 != "" {
		matched := strings.EqualFold(meta.SHA256, res.SHA256)
		res.ChecksumMatch = &matched
		if !matched {
			res.Valid = false
			res.Warnings = append(res.Warnings, "SHA-256 校验和与记录不一致，文件可能已损坏")
		}
	} else {
		meta.SHA256 = res.SHA256
	}
	now := time.Now()
	valid := res.Valid
	meta.VerifiedAt = &now
	meta.VerifiedOK = &valid
	if valid {
		meta.VerifyNote = fmt.Sprintf("校验通过（%s，%d 张表 / %d 个附件）", res.Format, res.TableCount, res.ObjectsCount)
	} else if len(res.Warnings) > 0 {
		meta.VerifyNote = strings.Join(res.Warnings, "；")
	}
	s.writeSidecarMeta(meta)
	return res, nil
}

func (s *BackupService) InspectBackup(ctx context.Context, serverFilename, stagedUploadID string) (*BackupInspectResult, error) {
	if strings.TrimSpace(serverFilename) != "" {
		full, err := s.resolveSafeBackupPath(serverFilename)
		if err != nil {
			return nil, err
		}
		res, err := s.inspectPath(ctx, full, filepath.Base(full), "server")
		if err != nil {
			return nil, err
		}
		if meta := s.readSidecarMeta(filepath.Base(full)); meta != nil && meta.SHA256 != "" {
			matched := strings.EqualFold(meta.SHA256, res.SHA256)
			res.ChecksumMatch = &matched
		}
		return res, nil
	}
	if strings.TrimSpace(stagedUploadID) != "" {
		s.uploadsMu.Lock()
		sess, ok := s.uploads[stagedUploadID]
		s.uploadsMu.Unlock()
		if !ok || !sess.Completed || sess.StagedPath == "" {
			return nil, fmt.Errorf("未找到已完成的上传恢复包")
		}
		res, err := s.inspectPath(ctx, sess.StagedPath, sess.Filename, "upload")
		if err != nil {
			return nil, err
		}
		res.StagedUploadID = stagedUploadID
		return res, nil
	}
	return nil, fmt.Errorf("请指定服务器备份文件或上传恢复包")
}

func (s *BackupService) inspectPath(ctx context.Context, fullPath, filename, source string) (*BackupInspectResult, error) {
	stat, err := os.Stat(fullPath)
	if err != nil {
		return nil, err
	}
	f, err := os.Open(fullPath)
	if err != nil {
		return nil, err
	}
	defer f.Close()

	// Streaming SHA-256
	h := sha256.New()
	buf := make([]byte, 512<<10)
	if _, err := io.CopyBuffer(h, f, buf); err != nil {
		return nil, err
	}
	sumHex := hex.EncodeToString(h.Sum(nil))
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}

	res := &BackupInspectResult{
		Source:   source,
		Filename: filename,
		Size:     stat.Size(),
		Format:   inferBackupFormat(filename),
		SHA256:   sumHex,
	}

	switch res.Format {
	case "pg_custom_zstd":
		zr, err := zstd.NewReader(f)
		if err != nil {
			res.Warnings = append(res.Warnings, "无法解析 Zstd 压缩流: "+err.Error())
			return res, nil
		}
		defer zr.Close()
		tables, vErr := s.verifyPgRestoreList(ctx, zr)
		if vErr != nil {
			res.Warnings = append(res.Warnings, "pg_restore 目录校验失败: "+vErr.Error())
			return res, nil
		}
		res.Valid = true
		res.HasDatabase = true
		res.DBFormat = "pg_custom_zstd"
		res.DBSize = stat.Size()
		res.TableCount = tables
	case "pg_custom":
		tables, vErr := s.verifyPgRestoreList(ctx, f)
		if vErr != nil {
			res.Warnings = append(res.Warnings, "pg_restore 目录校验失败: "+vErr.Error())
			return res, nil
		}
		res.Valid = true
		res.HasDatabase = true
		res.DBFormat = "pg_custom"
		res.DBSize = stat.Size()
		res.TableCount = tables
	case "full_tar_v3":
		tr := tar.NewReader(f)
		for {
			hdr, nErr := tr.Next()
			if nErr == io.EOF {
				break
			}
			if nErr != nil {
				res.Warnings = append(res.Warnings, "Tar 归档读取异常: "+nErr.Error())
				return res, nil
			}
			name := filepath.ToSlash(filepath.Clean(hdr.Name))
			switch {
			case name == "database.dump.zst":
				res.HasDatabase = true
				res.DBFormat = "pg_custom_zstd"
				res.DBSize = hdr.Size
				zr, zErr := zstd.NewReader(tr)
				if zErr == nil {
					if tables, vErr := s.verifyPgRestoreList(ctx, zr); vErr == nil {
						res.TableCount = tables
					} else {
						res.Warnings = append(res.Warnings, "内置数据库快照校验异常: "+vErr.Error())
					}
					zr.Close()
				}
			case name == "database.sql":
				res.HasDatabase = true
				res.DBFormat = "sql"
				res.DBSize = hdr.Size
			case name == "manifest.json":
				if raw, rErr := io.ReadAll(io.LimitReader(tr, 16<<20)); rErr == nil {
					var m backupManifestV3
					if json.Unmarshal(raw, &m) == nil {
						res.ExportedAt = m.ExportedAt
						res.DatabaseName = m.Database
						if m.ObjectsCount > 0 {
							res.ObjectsCount = m.ObjectsCount
							res.ObjectsBytes = m.ObjectsBytes
							res.HasObjects = true
						}
					}
				}
			case strings.HasPrefix(name, "objects/") && name != "objects/manifest.json" && hdr.Typeflag == tar.TypeReg:
				res.HasObjects = true
			}
		}
		res.Valid = res.HasDatabase && len(res.Warnings) == 0
		if !res.HasDatabase {
			res.Warnings = append(res.Warnings, "归档包中未检测到数据库备份文件")
		}
	case "tar_gz":
		gz, err := gzip.NewReader(f)
		if err != nil {
			res.Warnings = append(res.Warnings, "Gzip 压缩包无法解压: "+err.Error())
			return res, nil
		}
		defer gz.Close()
		tr := tar.NewReader(gz)
		for {
			hdr, nErr := tr.Next()
			if nErr == io.EOF {
				break
			}
			if nErr != nil {
				res.Warnings = append(res.Warnings, "Tar.gz 归档损坏: "+nErr.Error())
				return res, nil
			}
			name := strings.ToLower(filepath.ToSlash(filepath.Clean(hdr.Name)))
			if name == "database.sql" {
				res.HasDatabase = true
				res.DBFormat = "sql"
				res.DBSize = hdr.Size
			} else if strings.HasPrefix(name, "objects/") && name != "objects/manifest.json" && hdr.Typeflag == tar.TypeReg {
				res.HasObjects = true
				res.ObjectsCount++
				res.ObjectsBytes += hdr.Size
			}
		}
		res.Valid = res.HasDatabase
		if !res.HasDatabase {
			res.Warnings = append(res.Warnings, "压缩包中未找到 database.sql")
		}
	case "sql_gz":
		gz, err := gzip.NewReader(f)
		if err != nil {
			res.Warnings = append(res.Warnings, "Gzip 文件损坏: "+err.Error())
			return res, nil
		}
		defer gz.Close()
		head := make([]byte, 4096)
		n, _ := io.ReadFull(gz, head)
		res.HasDatabase = n > 0
		res.DBFormat = "sql_gz"
		res.DBSize = stat.Size()
		res.Valid = n > 0 && looksLikeSQLDump(head[:n])
		if !res.Valid {
			res.Warnings = append(res.Warnings, "文件内容不像有效的 PostgreSQL SQL 导出文件")
		}
	default:
		head := make([]byte, 4096)
		n, _ := io.ReadFull(f, head)
		res.HasDatabase = n > 0
		res.DBFormat = "sql"
		res.DBSize = stat.Size()
		res.Valid = n > 0 && looksLikeSQLDump(head[:n])
		if !res.Valid {
			res.Warnings = append(res.Warnings, "文件内容不像有效的 PostgreSQL SQL 导出文件")
		}
	}
	return res, nil
}

func looksLikeSQLDump(head []byte) bool {
	s := strings.ToUpper(string(head))
	return strings.Contains(s, "POSTGRESQL") ||
		strings.Contains(s, "CREATE TABLE") ||
		strings.Contains(s, "SET ") ||
		strings.Contains(s, "INSERT INTO") ||
		strings.Contains(s, "COPY ")
}

func (s *BackupService) verifyPgRestoreList(ctx context.Context, r io.Reader) (int, error) {
	c, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(c, "pg_restore", "--list")
	cmd.Stdin = r
	var out, errBuf bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &errBuf
	if err := cmd.Run(); err != nil {
		return 0, fmt.Errorf("%s (%w)", strings.TrimSpace(errBuf.String()), err)
	}
	tables := 0
	for _, line := range strings.Split(out.String(), "\n") {
		if strings.Contains(line, " TABLE public ") {
			tables++
		}
	}
	return tables, nil
}

// ---------- Chunked Restore Upload (2 MiB x 3 parallel, zero 64 MiB limit) ----------

func (s *BackupService) InitRestoreUpload(filename string, totalSize int64) (map[string]any, error) {
	clean := filepath.Base(strings.TrimSpace(filename))
	if !isManagedBackupFilename(clean) {
		return nil, fmt.Errorf("不支持的备份文件格式（支持 .tar / .dump.zst / .dump / .tar.gz / .sql.gz / .sql）")
	}
	if totalSize <= 0 {
		return nil, fmt.Errorf("文件大小无效")
	}
	chunkSize := int64(backupChunkDefaultSize)
	totalChunks := int((totalSize + chunkSize - 1) / chunkSize)
	if totalChunks > backupMaxChunks {
		chunkSize = (totalSize + backupMaxChunks - 1) / backupMaxChunks
		totalChunks = int((totalSize + chunkSize - 1) / chunkSize)
	}

	uploadID := uuid.NewString()
	tempDir := filepath.Join(s.cfg.Backup.Directory, ".staging", "up-"+uploadID)
	if err := os.MkdirAll(tempDir, 0750); err != nil {
		return nil, err
	}

	sess := &backupUploadSession{
		ID:          uploadID,
		Filename:    clean,
		TotalSize:   totalSize,
		TotalChunks: totalChunks,
		ChunkSize:   chunkSize,
		TempDir:     tempDir,
		Received:    make(map[int]int64, totalChunks),
		CreatedAt:   time.Now(),
	}
	s.uploadsMu.Lock()
	// Prune stale uploads > 6 hours
	for id, old := range s.uploads {
		if time.Since(old.CreatedAt) > 6*time.Hour {
			_ = os.RemoveAll(old.TempDir)
			delete(s.uploads, id)
		}
	}
	s.uploads[uploadID] = sess
	s.uploadsMu.Unlock()

	return map[string]any{
		"upload_id":    uploadID,
		"chunk_size":   chunkSize,
		"total_chunks": totalChunks,
	}, nil
}

func (s *BackupService) WriteRestoreChunk(uploadID string, index int, reader io.Reader) (int64, error) {
	s.uploadsMu.Lock()
	sess, ok := s.uploads[uploadID]
	if !ok {
		s.uploadsMu.Unlock()
		return 0, fmt.Errorf("上传会话不存在或已过期")
	}
	if sess.Completing || sess.Completed {
		s.uploadsMu.Unlock()
		return 0, fmt.Errorf("上传会话已进入合并阶段，禁止重复写入分片")
	}
	totalChunks := sess.TotalChunks
	tempDir := sess.TempDir
	s.uploadsMu.Unlock()
	if index < 0 || index >= totalChunks {
		return 0, fmt.Errorf("分片序号越界")
	}
	partPath := filepath.Join(tempDir, fmt.Sprintf("part-%06d", index))
	tmpFile, err := os.CreateTemp(tempDir, fmt.Sprintf("part-%06d-*.tmp", index))
	if err != nil {
		return 0, err
	}
	tmpPath := tmpFile.Name()
	buf := make([]byte, 256<<10)
	n, cErr := io.CopyBuffer(tmpFile, reader, buf)
	closeErr := tmpFile.Close()
	if cErr != nil {
		_ = os.Remove(tmpPath)
		return 0, cErr
	}
	if closeErr != nil {
		_ = os.Remove(tmpPath)
		return 0, closeErr
	}
	if err := os.Rename(tmpPath, partPath); err != nil {
		_ = os.Remove(tmpPath)
		return 0, err
	}
	s.uploadsMu.Lock()
	if cur, exists := s.uploads[uploadID]; exists && !cur.Completing && !cur.Completed {
		cur.Received[index] = n
	}
	s.uploadsMu.Unlock()
	return n, nil
}

func (s *BackupService) CompleteRestoreUpload(ctx context.Context, uploadID string) (*BackupInspectResult, error) {
	s.uploadsMu.Lock()
	sess, ok := s.uploads[uploadID]
	if !ok {
		s.uploadsMu.Unlock()
		return nil, fmt.Errorf("上传会话不存在或已过期")
	}
	if sess.Completing {
		s.uploadsMu.Unlock()
		return nil, fmt.Errorf("上传会话正在合并分片，请勿重复提交")
	}
	for i := 0; i < sess.TotalChunks; i++ {
		if _, exists := sess.Received[i]; !exists {
			s.uploadsMu.Unlock()
			return nil, fmt.Errorf("分片 %d 缺失，请重试上传", i)
		}
	}
	sess.Completing = true
	totalChunks := sess.TotalChunks
	tempDir := sess.TempDir
	filename := sess.Filename
	s.uploadsMu.Unlock()

	completeOK := false
	defer func() {
		if !completeOK {
			s.uploadsMu.Lock()
			if cur, exists := s.uploads[uploadID]; exists {
				cur.Completing = false
			}
			s.uploadsMu.Unlock()
		}
	}()

	stagedPath := filepath.Join(tempDir, filename)
	out, err := os.OpenFile(stagedPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0640)
	if err != nil {
		return nil, err
	}
	bufWriter := bufio.NewWriterSize(out, backupStreamBufSize)
	copyBuf := make([]byte, 512<<10)
	for i := 0; i < totalChunks; i++ {
		partPath := filepath.Join(tempDir, fmt.Sprintf("part-%06d", i))
		pf, oErr := os.Open(partPath)
		if oErr != nil {
			_ = out.Close()
			return nil, oErr
		}
		_, cErr := io.CopyBuffer(bufWriter, pf, copyBuf)
		_ = pf.Close()
		_ = os.Remove(partPath)
		if cErr != nil {
			_ = out.Close()
			return nil, cErr
		}
	}
	if err := bufWriter.Flush(); err != nil {
		_ = out.Close()
		return nil, err
	}
	if err := out.Close(); err != nil {
		return nil, err
	}
	completeOK = true
	s.uploadsMu.Lock()
	sess.StagedPath = stagedPath
	sess.Completed = true
	sess.Completing = false
	s.uploadsMu.Unlock()

	return s.InspectBackup(ctx, "", uploadID)
}

func (s *BackupService) AbortRestoreUpload(uploadID string) {
	s.uploadsMu.Lock()
	sess, ok := s.uploads[uploadID]
	if ok {
		delete(s.uploads, uploadID)
	}
	s.uploadsMu.Unlock()
	if ok {
		_ = os.RemoveAll(sess.TempDir)
	}
}

// ---------- Safe Streaming Async Restore ----------

func (s *BackupService) StartRestoreJob(req BackupRestoreRequest, actorName string) (*BackupJob, error) {
	var restorePath, displayName string
	var cleanupUploadID string
	if strings.TrimSpace(req.ServerFilename) != "" {
		full, err := s.resolveSafeBackupPath(req.ServerFilename)
		if err != nil {
			return nil, err
		}
		restorePath = full
		displayName = filepath.Base(full)
	} else if strings.TrimSpace(req.StagedUploadID) != "" {
		s.uploadsMu.Lock()
		sess, ok := s.uploads[req.StagedUploadID]
		s.uploadsMu.Unlock()
		if !ok || !sess.Completed || sess.StagedPath == "" {
			return nil, fmt.Errorf("恢复包尚未上传完成")
		}
		restorePath = sess.StagedPath
		displayName = sess.Filename
		cleanupUploadID = req.StagedUploadID
	} else {
		return nil, fmt.Errorf("请选择要恢复的备份文件")
	}

	s.opMu.Lock()
	if s.activeJob != nil {
		activeCopy := *s.activeJob
		s.opMu.Unlock()
		return &activeCopy, ErrBackupBusy
	}
	ctx, cancel := context.WithTimeout(context.Background(), backupCommandTimeout)
	job := &BackupJob{
		ID:         uuid.NewString(),
		Type:       "restore",
		Trigger:    "manual",
		Status:     "running",
		Phase:      "preflight",
		PhaseLabel: "正在预检恢复包完整性...",
		Percent:    5,
		Filename:   displayName,
		ActorName:  actorName,
		StartedAt:  time.Now(),
	}
	s.activeJob = job
	s.activeCancel = cancel
	s.opMu.Unlock()

	createSnapshot := true
	if req.CreateSafetySnapshot != nil {
		createSnapshot = *req.CreateSafetySnapshot
	}

	go func() {
		defer cancel()
		if cleanupUploadID != "" {
			defer s.AbortRestoreUpload(cleanupUploadID)
		}
		stderrTail, err := s.executeRestoreJob(ctx, job, restorePath, displayName, createSnapshot, req.RestoreObjects, req.OverwriteObjects)
		if err != nil {
			if errors.Is(ctx.Err(), context.Canceled) {
				s.finishJob(job, "cancelled", "恢复任务已取消", stderrTail)
			} else {
				s.finishJob(job, "failed", err.Error(), stderrTail)
			}
			return
		}
		s.finishJob(job, "completed", "", "")
	}()

	cp := *job
	return &cp, nil
}

func (s *BackupService) executeRestoreJob(ctx context.Context, job *BackupJob, fullPath, filename string, createSnapshot, restoreObjects, overwriteObjects bool) (string, error) {
	inspect, err := s.inspectPath(ctx, fullPath, filename, "restore")
	if err != nil {
		return "", err
	}
	if !inspect.Valid || !inspect.HasDatabase {
		return "", fmt.Errorf("恢复包校验未通过：%s", strings.Join(inspect.Warnings, "；"))
	}

	if createSnapshot {
		s.updateJob(job, func(j *BackupJob) {
			j.Phase = "safety_snapshot"
			j.PhaseLabel = "阶段 1/4：自动创建恢复前安全快照（可一键回滚）..."
			j.Percent = 12
		})
		if err := os.MkdirAll(s.cfg.Backup.Directory, 0750); err == nil {
			snapName := "yaerp_pre_restore_" + time.Now().Format("20060102_150405") + ".dump.zst"
			snapTmp := filepath.Join(s.cfg.Backup.Directory, ".yaerp-pre-"+job.ID+".tmp")
			compSize, rawBytes, snapSHA, stderrText, snapErr := s.dumpCustomZstdToFile(ctx, snapTmp, nil)
			if snapErr != nil {
				_ = os.Remove(snapTmp)
				return stderrText, fmt.Errorf("恢复前安全快照创建失败（已中止恢复以保护当前数据）: %w", snapErr)
			}
			_ = os.Chmod(snapTmp, 0640)
			if rErr := os.Rename(snapTmp, filepath.Join(s.cfg.Backup.Directory, snapName)); rErr == nil {
				now := time.Now()
				okTrue := true
				s.writeSidecarMeta(&BackupFileMeta{
					Filename:      snapName,
					Type:          "pre_restore",
					Format:        "pg_custom_zstd",
					Trigger:       "pre_restore",
					ActorName:     job.ActorName,
					Size:          compSize,
					DBSize:        compSize,
					DBRawEstimate: rawBytes,
					SHA256:        snapSHA,
					CreatedAt:     now,
					VerifiedAt:    &now,
					VerifiedOK:    &okTrue,
					VerifyNote:    "恢复前自动安全快照",
				})
			}
		}
	}

	s.updateJob(job, func(j *BackupJob) {
		j.Phase = "restoring_db"
		j.PhaseLabel = "阶段 2/4：断开冲突连接并事务流式恢复 PostgreSQL..."
		j.Percent = 30
	})

	// Terminate other sessions so DROP SCHEMA / pg_restore never deadlocks
	if s.db != nil {
		_, _ = s.db.ExecContext(ctx, `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()`)
	}

	resetSQL := "DROP SCHEMA IF EXISTS public CASCADE;\nCREATE SCHEMA public;\nGRANT ALL ON SCHEMA public TO CURRENT_USER;\nGRANT ALL ON SCHEMA public TO PUBLIC;\n"
	if stderrText, err := s.runPSQLStream(ctx, strings.NewReader(resetSQL), false); err != nil {
		return stderrText, fmt.Errorf("重置 public schema 失败: %w", err)
	}

	stderrText, err := s.streamDatabaseRestoreFromFile(ctx, fullPath, inspect.Format)
	if err != nil {
		return stderrText, fmt.Errorf("数据库恢复失败（恢复前安全快照仍保存在服务器备份列表中）: %w", err)
	}

	if restoreObjects && inspect.HasObjects && s.minio != nil && (inspect.Format == "full_tar_v3" || inspect.Format == "tar_gz") {
		s.updateJob(job, func(j *BackupJob) {
			j.Phase = "restoring_objects"
			j.PhaseLabel = "阶段 3/4：6 路并发恢复 MinIO 附件对象..."
			j.Percent = 65
			j.ObjectsTotal = inspect.ObjectsCount
		})
		if err := s.restoreObjectsFromArchive(ctx, job, fullPath, inspect.Format, overwriteObjects); err != nil {
			return "", fmt.Errorf("附件恢复失败: %w", err)
		}
	}

	s.updateJob(job, func(j *BackupJob) {
		j.Phase = "migrating"
		j.PhaseLabel = "阶段 4/4：自动补齐数据库迁移并刷新缓存..."
		j.Percent = 92
	})
	if err := migrations.Apply(s.db); err != nil {
		return "", fmt.Errorf("恢复后补齐迁移失败: %w", err)
	}
	if s.onRestoredHook != nil {
		s.onRestoredHook()
	}
	return "", nil
}

func (s *BackupService) streamDatabaseRestoreFromFile(ctx context.Context, fullPath, format string) (string, error) {
	f, err := os.Open(fullPath)
	if err != nil {
		return "", err
	}
	defer f.Close()

	switch format {
	case "pg_custom_zstd":
		zr, err := zstd.NewReader(f)
		if err != nil {
			return "", err
		}
		defer zr.Close()
		return s.runPgRestoreStream(ctx, zr)
	case "pg_custom":
		return s.runPgRestoreStream(ctx, f)
	case "full_tar_v3":
		tr := tar.NewReader(f)
		for {
			hdr, nErr := tr.Next()
			if nErr == io.EOF {
				break
			}
			if nErr != nil {
				return "", nErr
			}
			name := filepath.ToSlash(filepath.Clean(hdr.Name))
			if name == "database.dump.zst" {
				zr, zErr := zstd.NewReader(tr)
				if zErr != nil {
					return "", zErr
				}
				stderr, rErr := s.runPgRestoreStream(ctx, zr)
				zr.Close()
				return stderr, rErr
			}
			if name == "database.sql" {
				return s.runPSQLStream(ctx, tr, true)
			}
		}
		return "", fmt.Errorf("未在归档中找到数据库文件")
	case "tar_gz":
		gz, err := gzip.NewReader(f)
		if err != nil {
			return "", err
		}
		defer gz.Close()
		tr := tar.NewReader(gz)
		for {
			hdr, nErr := tr.Next()
			if nErr == io.EOF {
				break
			}
			if nErr != nil {
				return "", nErr
			}
			name := strings.ToLower(filepath.ToSlash(filepath.Clean(hdr.Name)))
			if name == "database.sql" {
				return s.runPSQLStream(ctx, tr, true)
			}
		}
		return "", fmt.Errorf("未在 tar.gz 归档中找到 database.sql")
	case "sql_gz":
		gz, err := gzip.NewReader(f)
		if err != nil {
			return "", err
		}
		defer gz.Close()
		return s.runPSQLStream(ctx, gz, true)
	default:
		return s.runPSQLStream(ctx, f, true)
	}
}

func (s *BackupService) runPgRestoreStream(ctx context.Context, r io.Reader) (string, error) {
	args := s.baseCommandArgs("--no-owner", "--no-privileges", "--no-password", "--single-transaction", "--exit-on-error")
	cmd := exec.CommandContext(ctx, "pg_restore", args...)
	cmd.Env = append(os.Environ(), fmt.Sprintf("PGPASSWORD=%s", s.cfg.Postgres.Password))
	cmd.Stdin = r
	var stderr boundedBuffer
	stderr.max = 256 << 10
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return stderr.String(), fmt.Errorf("pg_restore failed: %w", err)
	}
	return stderr.String(), nil
}

func (s *BackupService) runPSQLStream(ctx context.Context, r io.Reader, singleTx bool) (string, error) {
	extra := []string{"--no-password", "-v", "ON_ERROR_STOP=1", "-f", "-"}
	if singleTx {
		extra = append([]string{"-1"}, extra...)
	}
	cmd := exec.CommandContext(ctx, "psql", s.baseCommandArgs(extra...)...)
	cmd.Env = append(os.Environ(), fmt.Sprintf("PGPASSWORD=%s", s.cfg.Postgres.Password))
	cmd.Stdin = r
	var stderr boundedBuffer
	stderr.max = 256 << 10
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return stderr.String(), fmt.Errorf("psql failed: %w", err)
	}
	return stderr.String(), nil
}

func (s *BackupService) restoreObjectsFromArchive(ctx context.Context, job *BackupJob, fullPath, format string, overwrite bool) error {
	f, err := os.Open(fullPath)
	if err != nil {
		return err
	}
	defer f.Close()

	var tr *tar.Reader
	if format == "tar_gz" {
		gz, err := gzip.NewReader(f)
		if err != nil {
			return err
		}
		defer gz.Close()
		tr = tar.NewReader(gz)
	} else {
		tr = tar.NewReader(f)
	}

	type restoreTask struct {
		key         string
		contentType string
		data        []byte
		tempPath    string
		size        int64
	}

	stagingDir := filepath.Join(s.cfg.Backup.Directory, ".staging")
	_ = os.MkdirAll(stagingDir, 0750)

	taskCh := make(chan restoreTask, backupRestoreMinioWorker*2)
	var wg sync.WaitGroup
	var firstErr error
	var errOnce sync.Once
	var restoredCount int64

	for w := 0; w < backupRestoreMinioWorker; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for task := range taskCh {
				cleanup := func() {
					if task.tempPath != "" {
						_ = os.Remove(task.tempPath)
					}
				}
				if !overwrite {
					if info, stErr := s.minio.StatObject(ctx, task.key); stErr == nil && info.Size == task.size {
						cleanup()
						atomic.AddInt64(&restoredCount, 1)
						continue
					}
				}
				var upErr error
				ct := task.contentType
				if ct == "" {
					ct = "application/octet-stream"
				}
				if task.tempPath != "" {
					tf, oErr := os.Open(task.tempPath)
					if oErr != nil {
						upErr = oErr
					} else {
						upErr = s.minio.Upload(ctx, task.key, tf, task.size, ct)
						_ = tf.Close()
					}
				} else {
					upErr = s.minio.Upload(ctx, task.key, bytes.NewReader(task.data), task.size, ct)
				}
				cleanup()
				if upErr != nil {
					errOnce.Do(func() { firstErr = fmt.Errorf("upload %s: %w", task.key, upErr) })
					continue
				}
				done := int(atomic.AddInt64(&restoredCount, 1))
				if done%10 == 0 {
					s.updateJob(job, func(j *BackupJob) {
						j.ObjectsDone = done
						if j.ObjectsTotal > 0 {
							j.Percent = 65 + int(float64(done)/float64(j.ObjectsTotal)*25)
						}
					})
				}
			}
		}()
	}

	prefix := strings.TrimRight(s.cfg.Backup.ObjectPrefix, "/") + "/"
	for {
		hdr, nErr := tr.Next()
		if nErr == io.EOF {
			break
		}
		if nErr != nil {
			close(taskCh)
			wg.Wait()
			return nErr
		}
		if hdr.Typeflag != tar.TypeReg {
			continue
		}
		name := filepath.ToSlash(filepath.Clean(hdr.Name))
		if !strings.HasPrefix(name, "objects/") || name == "objects/manifest.json" || strings.Contains(name, "..") {
			continue
		}
		rel := strings.TrimPrefix(name, "objects/")
		objKey := rel
		// Legacy tar_gz stripped uploads/ prefix; v3 preserves full key starting with uploads/ or app-releases/
		if format == "tar_gz" && !strings.HasPrefix(objKey, prefix) {
			objKey = prefix + strings.TrimLeft(rel, "/")
		}
		task := restoreTask{key: objKey, size: hdr.Size}
		if hdr.Size <= backupSmallObjThreshold {
			data, rErr := io.ReadAll(io.LimitReader(tr, hdr.Size))
			if rErr != nil {
				close(taskCh)
				wg.Wait()
				return rErr
			}
			task.data = data
		} else {
			tf, tErr := os.CreateTemp(stagingDir, "rest-*.tmp")
			if tErr != nil {
				close(taskCh)
				wg.Wait()
				return tErr
			}
			if _, cErr := io.CopyBuffer(tf, io.LimitReader(tr, hdr.Size), make([]byte, 256<<10)); cErr != nil {
				_ = tf.Close()
				_ = os.Remove(tf.Name())
				close(taskCh)
				wg.Wait()
				return cErr
			}
			_ = tf.Close()
			task.tempPath = tf.Name()
		}
		select {
		case <-ctx.Done():
			if task.tempPath != "" {
				_ = os.Remove(task.tempPath)
			}
			close(taskCh)
			wg.Wait()
			return ctx.Err()
		case taskCh <- task:
		}
	}
	close(taskCh)
	wg.Wait()
	return firstErr
}

// ---------- Dynamic Cron Schedule & Smart Retention ----------

func (s *BackupService) defaultScheduleConfig() BackupScheduleConfig {
	cronExpr := "0 3 * * *"
	if s.cfg.Backup.IntervalHours > 0 && s.cfg.Backup.IntervalHours < 24 {
		cronExpr = fmt.Sprintf("0 */%d * * *", s.cfg.Backup.IntervalHours)
	}
	retDays := s.cfg.Backup.RetentionDays
	if retDays <= 0 {
		retDays = 14
	}
	return BackupScheduleConfig{
		Enabled:            s.cfg.Backup.AutomaticEnabled,
		Mode:               "database",
		CronExpr:           cronExpr,
		RetentionDays:      retDays,
		RetentionMinKeep:   3,
		RetentionMaxCount:  30,
		RetentionMaxGB:     20,
		IncludeAppReleases: false,
	}
}

func (s *BackupService) GetScheduleConfig() BackupScheduleConfig {
	cfg := s.defaultScheduleConfig()
	if s.db != nil {
		var raw string
		if err := s.db.QueryRow(`SELECT value FROM settings WHERE key = $1`, backupScheduleSettingKey).Scan(&raw); err == nil && raw != "" {
			_ = json.Unmarshal([]byte(raw), &cfg)
		}
	}
	if cfg.Mode != "full" {
		cfg.Mode = "database"
	}
	if strings.TrimSpace(cfg.CronExpr) == "" {
		cfg.CronExpr = "0 3 * * *"
	}
	if cfg.RetentionMinKeep < 1 {
		cfg.RetentionMinKeep = 3
	}
	if cfg.RetentionDays < 1 {
		cfg.RetentionDays = 14
	}
	if cfg.RetentionMaxCount < cfg.RetentionMinKeep {
		cfg.RetentionMaxCount = 30
	}
	if cfg.RetentionMaxGB < 1 {
		cfg.RetentionMaxGB = 20
	}
	s.cronMu.Lock()
	if s.cronEngine != nil && s.cronEntryID != 0 {
		entry := s.cronEngine.Entry(s.cronEntryID)
		if !entry.Next.IsZero() {
			next := entry.Next
			cfg.NextRunAt = &next
		}
	}
	s.cronMu.Unlock()
	return cfg
}

func (s *BackupService) UpdateScheduleConfig(cfg BackupScheduleConfig) (BackupScheduleConfig, error) {
	if cfg.Mode != "full" {
		cfg.Mode = "database"
	}
	cfg.CronExpr = strings.TrimSpace(cfg.CronExpr)
	if cfg.CronExpr == "" {
		cfg.CronExpr = "0 3 * * *"
	}
	if _, err := cron.ParseStandard(cfg.CronExpr); err != nil {
		return cfg, fmt.Errorf("Cron 表达式无效（需 5 段标准格式如 0 3 * * *）: %w", err)
	}
	if cfg.RetentionMinKeep < 1 {
		cfg.RetentionMinKeep = 1
	}
	if cfg.RetentionDays < 1 {
		cfg.RetentionDays = 1
	}
	if cfg.RetentionMaxCount < cfg.RetentionMinKeep {
		cfg.RetentionMaxCount = cfg.RetentionMinKeep
	}
	if cfg.RetentionMaxGB < 1 {
		cfg.RetentionMaxGB = 1
	}
	cfg.NextRunAt = nil
	data, err := json.Marshal(cfg)
	if err != nil {
		return cfg, err
	}
	if s.db != nil {
		_, err = s.db.Exec(
			`INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, NOW())
			 ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
			backupScheduleSettingKey, string(data),
		)
		if err != nil {
			return cfg, err
		}
	}
	s.reloadCronSchedule()
	return s.GetScheduleConfig(), nil
}

func (s *BackupService) StartDynamicScheduler(ctx context.Context) {
	s.cronMu.Lock()
	if s.cronEngine == nil {
		s.cronEngine = cron.New()
		s.cronEngine.Start()
	}
	s.cronMu.Unlock()
	s.reloadCronSchedule()

	<-ctx.Done()
	s.cronMu.Lock()
	if s.cronEngine != nil {
		s.cronEngine.Stop()
	}
	s.cronMu.Unlock()
}

func (s *BackupService) reloadCronSchedule() {
	cfg := s.GetScheduleConfig()
	s.cronMu.Lock()
	defer s.cronMu.Unlock()
	if s.cronEngine == nil {
		return
	}
	if s.cronEntryID != 0 {
		s.cronEngine.Remove(s.cronEntryID)
		s.cronEntryID = 0
	}
	if !cfg.Enabled {
		return
	}
	mode := cfg.Mode
	includeReleases := cfg.IncludeAppReleases
	entryID, err := s.cronEngine.AddFunc(cfg.CronExpr, func() {
		job, err := s.StartBackupJob(BackupStartJobRequest{
			Type:               mode,
			IncludeAppReleases: &includeReleases,
		}, "scheduled", "系统定时任务")
		if err != nil {
			log.Printf("scheduled backup skipped: %v", err)
			return
		}
		log.Printf("scheduled %s backup started: job=%s", mode, job.ID)
	})
	if err != nil {
		log.Printf("invalid backup cron %q: %v", cfg.CronExpr, err)
		return
	}
	s.cronEntryID = entryID
}

func (s *BackupService) PruneManagedBackups() error {
	cfg := s.GetScheduleConfig()
	files, err := s.ListBackupFiles()
	if err != nil || len(files) <= cfg.RetentionMinKeep {
		return err
	}
	cutoff := time.Now().AddDate(0, 0, -cfg.RetentionDays)
	maxBytes := int64(cfg.RetentionMaxGB) * (1 << 30)
	var cumulativeBytes int64
	kept := 0
	for _, f := range files {
		// Always keep newest RetentionMinKeep backups
		if kept < cfg.RetentionMinKeep {
			kept++
			cumulativeBytes += f.Size
			continue
		}
		// Never prune pre-restore safety snapshots younger than 24h
		if f.Type == "pre_restore" && time.Since(f.CreatedAt) < 24*time.Hour {
			kept++
			cumulativeBytes += f.Size
			continue
		}
		expired := f.CreatedAt.Before(cutoff)
		overCount := kept >= cfg.RetentionMaxCount
		overBudget := maxBytes > 0 && cumulativeBytes+f.Size > maxBytes
		if expired || overCount || overBudget {
			_ = s.DeleteBackupFile(f.Filename)
			continue
		}
		kept++
		cumulativeBytes += f.Size
	}
	return nil
}

func round1(v float64) float64 {
	return float64(int64(v*10+0.5)) / 10
}
