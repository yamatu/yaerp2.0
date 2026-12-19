package service

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"yaerp/config"
	"yaerp/migrations"
	miniopkg "yaerp/pkg/minio"

	"github.com/robfig/cron/v3"
)

type BackupService struct {
	cfg            *config.Config
	db             *sql.DB
	minio          *miniopkg.Client
	restoreMu      sync.Mutex
	backupMu       sync.Mutex
	opMu           sync.Mutex
	activeJob      *BackupJob
	activeCancel   context.CancelFunc
	recentJobs     []*BackupJob
	uploadsMu      sync.Mutex
	uploads        map[string]*backupUploadSession
	cronMu         sync.Mutex
	cronEngine     *cron.Cron
	cronEntryID    cron.EntryID
	onRestoredHook func()
}

var (
	ErrBackupTooLarge = errors.New("backup exceeds configured size limit")
	ErrBackupBusy     = errors.New("another backup or restore job is currently running")
)

const backupCommandTimeout = 2 * time.Hour

type boundedBuffer struct {
	bytes.Buffer
	max     int64
	limited bool
}

func (b *boundedBuffer) Write(p []byte) (int, error) {
	if b.max > 0 && int64(b.Len())+int64(len(p)) > b.max {
		b.limited = true
		return 0, ErrBackupTooLarge
	}
	return b.Buffer.Write(p)
}

const automaticBackupPrefix = "yaerp_database_"

type AutomaticBackupStatus struct {
	Enabled       bool       `json:"enabled"`
	Directory     string     `json:"directory"`
	HostDirectory string     `json:"host_directory"`
	IntervalHours int        `json:"interval_hours"`
	RetentionDays int        `json:"retention_days"`
	LatestFile    string     `json:"latest_file,omitempty"`
	LatestAt      *time.Time `json:"latest_at,omitempty"`
	LatestSize    int64      `json:"latest_size,omitempty"`
}

type backupManifest struct {
	Version            int      `json:"version"`
	ExportedAt         string   `json:"exported_at"`
	Database           string   `json:"database"`
	ObjectStorage      bool     `json:"object_storage"`
	ObjectPrefix       string   `json:"object_prefix,omitempty"`
	MinioBucket        string   `json:"minio_bucket,omitempty"`
	PublicBaseURL      string   `json:"public_base_url,omitempty"`
	IncludedFiles      []string `json:"included_files"`
	SupportedRestore   []string `json:"supported_restore"`
	SupportsObjectData bool     `json:"supports_object_data"`
}

func NewBackupService(cfg *config.Config, db *sql.DB, minioClient *miniopkg.Client) *BackupService {
	return &BackupService{
		cfg:     cfg,
		db:      db,
		minio:   minioClient,
		uploads: make(map[string]*backupUploadSession),
	}
}

func (s *BackupService) SetOnRestoredHook(fn func()) {
	s.onRestoredHook = fn
}

func (s *BackupService) CreateAutomaticDatabaseBackup() (*AutomaticBackupStatus, error) {
	s.backupMu.Lock()
	defer s.backupMu.Unlock()

	if err := os.MkdirAll(s.cfg.Backup.Directory, 0750); err != nil {
		return nil, fmt.Errorf("create backup directory: %w", err)
	}

	filename := automaticBackupPrefix + time.Now().Format("20060102_150405_000") + ".sql.gz"
	targetPath := filepath.Join(s.cfg.Backup.Directory, filename)
	temporaryFile, err := os.CreateTemp(s.cfg.Backup.Directory, ".yaerp-backup-*.tmp")
	if err != nil {
		return nil, fmt.Errorf("create temporary backup: %w", err)
	}
	temporaryPath := temporaryFile.Name()
	committed := false
	defer func() {
		_ = temporaryFile.Close()
		if !committed {
			_ = os.Remove(temporaryPath)
		}
	}()

	gzipWriter := gzip.NewWriter(temporaryFile)
	if err := s.streamDatabaseDump(context.Background(), gzipWriter); err != nil {
		_ = gzipWriter.Close()
		return nil, fmt.Errorf("write automatic backup: %w", err)
	}
	if err := gzipWriter.Close(); err != nil {
		return nil, fmt.Errorf("finish automatic backup compression: %w", err)
	}
	if err := temporaryFile.Sync(); err != nil {
		return nil, fmt.Errorf("sync automatic backup: %w", err)
	}
	if err := temporaryFile.Close(); err != nil {
		return nil, fmt.Errorf("close automatic backup: %w", err)
	}
	if err := os.Chmod(temporaryPath, 0640); err != nil {
		return nil, fmt.Errorf("set automatic backup permissions: %w", err)
	}
	if err := os.Rename(temporaryPath, targetPath); err != nil {
		return nil, fmt.Errorf("commit automatic backup: %w", err)
	}
	committed = true

	if err := s.pruneAutomaticBackups(); err != nil {
		return nil, err
	}
	return s.GetAutomaticBackupStatus()
}

func (s *BackupService) GetAutomaticBackupStatus() (*AutomaticBackupStatus, error) {
	status := &AutomaticBackupStatus{
		Enabled:       s.cfg.Backup.AutomaticEnabled,
		Directory:     s.cfg.Backup.Directory,
		HostDirectory: s.cfg.Backup.HostDirectory,
		IntervalHours: s.cfg.Backup.IntervalHours,
		RetentionDays: s.cfg.Backup.RetentionDays,
	}

	entries, err := os.ReadDir(s.cfg.Backup.Directory)
	if err != nil {
		if os.IsNotExist(err) {
			return status, nil
		}
		return nil, fmt.Errorf("read automatic backup directory: %w", err)
	}
	for _, entry := range entries {
		if entry.IsDir() || !isAutomaticBackupFilename(entry.Name()) {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		if status.LatestAt == nil || info.ModTime().After(*status.LatestAt) {
			modifiedAt := info.ModTime()
			status.LatestFile = entry.Name()
			status.LatestAt = &modifiedAt
			status.LatestSize = info.Size()
		}
	}
	return status, nil
}

func (s *BackupService) StartAutomaticBackups(ctx context.Context) {
	s.StartDynamicScheduler(ctx)
}

func waitForBackupSchedule(ctx context.Context, delay time.Duration) bool {
	if delay <= 0 {
		return true
	}
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}

func (s *BackupService) pruneAutomaticBackups() error {
	entries, err := os.ReadDir(s.cfg.Backup.Directory)
	if err != nil {
		return fmt.Errorf("read automatic backup directory: %w", err)
	}
	cutoff := time.Now().AddDate(0, 0, -s.cfg.Backup.RetentionDays)
	for _, entry := range entries {
		if entry.IsDir() || !isAutomaticBackupFilename(entry.Name()) {
			continue
		}
		info, err := entry.Info()
		if err != nil || !info.ModTime().Before(cutoff) {
			continue
		}
		if err := os.Remove(filepath.Join(s.cfg.Backup.Directory, entry.Name())); err != nil && !os.IsNotExist(err) {
			return fmt.Errorf("remove expired automatic backup %s: %w", entry.Name(), err)
		}
	}
	return nil
}

func isAutomaticBackupFilename(name string) bool {
	return strings.HasPrefix(name, automaticBackupPrefix) && strings.HasSuffix(name, ".sql.gz")
}

// StreamDatabaseDump runs pg_dump directly into dst. It does not accumulate
// the SQL dump in memory, which is essential for large automatic backups.
func (s *BackupService) StreamDatabaseDump(ctx context.Context, dst io.Writer) error {
	s.backupMu.Lock()
	defer s.backupMu.Unlock()
	return s.streamDatabaseDump(ctx, dst)
}

func (s *BackupService) streamDatabaseDump(ctx context.Context, dst io.Writer) error {
	if dst == nil {
		return errors.New("backup destination is nil")
	}
	if ctx == nil {
		ctx = context.Background()
	}
	ctx, cancel := context.WithTimeout(ctx, backupCommandTimeout)
	defer cancel()

	cmd := exec.CommandContext(ctx, "pg_dump", s.baseCommandArgs("--no-password")...)
	cmd.Env = append(os.Environ(), fmt.Sprintf("PGPASSWORD=%s", s.cfg.Postgres.Password))
	pipeReader, pipeWriter := io.Pipe()
	cmd.Stdout = pipeWriter
	var stderr boundedBuffer
	stderr.max = 1 << 20
	cmd.Stderr = &stderr

	copyErr := make(chan error, 1)
	go func() {
		_, err := io.Copy(dst, pipeReader)
		_ = pipeReader.CloseWithError(err)
		copyErr <- err
		if err != nil {
			cancel()
		}
	}()

	commandErr := cmd.Run()
	_ = pipeWriter.Close()
	destinationErr := <-copyErr
	if destinationErr != nil {
		return fmt.Errorf("stream database dump: %w", destinationErr)
	}
	if commandErr != nil {
		if ctx.Err() != nil {
			return fmt.Errorf("pg_dump stopped: %w", ctx.Err())
		}
		if stderr.limited {
			return ErrBackupTooLarge
		}
		return fmt.Errorf("pg_dump failed: %s: %w", stderr.String(), commandErr)
	}
	return nil
}

// DumpDatabase runs pg_dump and returns the SQL dump as bytes. It remains for
// the in-memory combined-backup API, but automatic and direct downloads use
// StreamDatabaseDump instead.
func (s *BackupService) DumpDatabase() ([]byte, error) {
	s.backupMu.Lock()
	defer s.backupMu.Unlock()
	return s.dumpDatabase()
}

func (s *BackupService) dumpDatabase() ([]byte, error) {
	ctx, cancel := context.WithTimeout(context.Background(), backupCommandTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, "pg_dump", s.baseCommandArgs("--no-password")...)
	cmd.Env = append(os.Environ(), fmt.Sprintf("PGPASSWORD=%s", s.cfg.Postgres.Password))
	var stdout boundedBuffer
	stdout.max = s.cfg.Backup.MaxBytes
	var stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	if err := cmd.Run(); err != nil {
		if stdout.limited {
			return nil, ErrBackupTooLarge
		}
		if ctx.Err() != nil {
			return nil, fmt.Errorf("pg_dump timed out: %w", ctx.Err())
		}
		return nil, fmt.Errorf("pg_dump failed: %s: %w", stderr.String(), err)
	}

	return stdout.Bytes(), nil
}

func (s *BackupService) RestoreDatabase(filename string, payload []byte) error {
	// Coordinate with BackupEngine jobs so legacy restore cannot race active backups/restores.
	s.opMu.Lock()
	if s.activeJob != nil {
		s.opMu.Unlock()
		return ErrBackupBusy
	}
	s.activeJob = &BackupJob{
		ID:        fmt.Sprintf("legacy-restore-%d", time.Now().UnixNano()),
		Type:      "restore",
		Trigger:   "manual",
		Status:    "running",
		Phase:     "restoring_db",
		Filename:  filename,
		StartedAt: time.Now(),
	}
	s.opMu.Unlock()
	defer func() {
		s.opMu.Lock()
		s.activeJob = nil
		s.opMu.Unlock()
	}()

	s.restoreMu.Lock()
	defer s.restoreMu.Unlock()

	sqlDump, err := extractRestoreSQL(filename, payload)
	if err != nil {
		return err
	}
	if len(bytes.TrimSpace(sqlDump)) == 0 {
		return fmt.Errorf("restore file does not contain SQL data")
	}

	resetSQL := []byte(`DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;
GRANT ALL ON SCHEMA public TO CURRENT_USER;
GRANT ALL ON SCHEMA public TO PUBLIC;`)
	if err := s.runPSQL(resetSQL); err != nil {
		return fmt.Errorf("reset database failed: %w", err)
	}

	if err := s.runPSQL(sqlDump); err != nil {
		return fmt.Errorf("restore database failed: %w", err)
	}

	if err := migrations.Apply(s.db); err != nil {
		return fmt.Errorf("apply migrations after restore failed: %w", err)
	}

	return nil
}

// ExportConfig returns a JSON representation of non-sensitive configuration.
func (s *BackupService) ExportConfig() ([]byte, error) {
	configExport := map[string]interface{}{
		"exported_at": time.Now().Format(time.RFC3339),
		"backup": map[string]interface{}{
			"include_object_storage": s.cfg.Backup.IncludeObjectStorage,
			"object_prefix":          s.cfg.Backup.ObjectPrefix,
		},
		"postgres": map[string]interface{}{
			"host": s.cfg.Postgres.Host,
			"port": s.cfg.Postgres.Port,
			"db":   s.cfg.Postgres.DB,
			"user": s.cfg.Postgres.User,
		},
		"redis": map[string]interface{}{
			"host": s.cfg.Redis.Host,
			"port": s.cfg.Redis.Port,
		},
		"minio": map[string]interface{}{
			"endpoint":        s.cfg.MinIO.Endpoint,
			"bucket":          s.cfg.MinIO.Bucket,
			"public_endpoint": s.cfg.MinIO.PublicEndpoint,
		},
		"server": map[string]interface{}{
			"port": s.cfg.Server.Port,
			"mode": s.cfg.Server.Mode,
		},
	}

	return json.MarshalIndent(configExport, "", "  ")
}

// CombinedBackup creates a tar.gz bundle containing both the SQL dump and config JSON.
func (s *BackupService) CombinedBackup() ([]byte, error) {
	sqlDump, err := s.DumpDatabase()
	if err != nil {
		return nil, fmt.Errorf("database dump failed: %w", err)
	}

	configJSON, err := s.ExportConfig()
	if err != nil {
		return nil, fmt.Errorf("config export failed: %w", err)
	}

	var buf boundedBuffer
	buf.max = s.cfg.Backup.MaxBytes
	gzWriter := gzip.NewWriter(&buf)
	tarWriter := tar.NewWriter(gzWriter)

	// Add SQL dump
	if err := addToTar(tarWriter, "database.sql", sqlDump); err != nil {
		return nil, err
	}

	// Add config JSON
	if err := addToTar(tarWriter, "config.json", configJSON); err != nil {
		return nil, err
	}

	includedFiles := []string{"database.sql", "config.json"}

	if s.cfg.Backup.IncludeObjectStorage && s.minio != nil {
		objectFiles, err := s.addObjectStorageBackup(tarWriter)
		if err != nil {
			return nil, fmt.Errorf("object storage backup failed: %w", err)
		}
		includedFiles = append(includedFiles, objectFiles...)
	}

	includedFiles = append(includedFiles, "manifest.json")
	manifestJSON, err := s.ExportManifest(includedFiles)
	if err != nil {
		return nil, fmt.Errorf("manifest export failed: %w", err)
	}
	if err := addToTar(tarWriter, "manifest.json", manifestJSON); err != nil {
		return nil, err
	}

	if err := tarWriter.Close(); err != nil {
		return nil, fmt.Errorf("close tar writer: %w", err)
	}
	if err := gzWriter.Close(); err != nil {
		return nil, fmt.Errorf("close gzip writer: %w", err)
	}

	return buf.Bytes(), nil
}

func addToTar(tw *tar.Writer, name string, data []byte) error {
	header := &tar.Header{
		Name:    name,
		Size:    int64(len(data)),
		Mode:    0644,
		ModTime: time.Now(),
	}
	if err := tw.WriteHeader(header); err != nil {
		return fmt.Errorf("write tar header for %s: %w", name, err)
	}
	if _, err := tw.Write(data); err != nil {
		return fmt.Errorf("write tar data for %s: %w", name, err)
	}
	return nil
}

func addReaderToTar(tw *tar.Writer, name string, reader io.Reader, size int64) error {
	if size < 0 {
		return fmt.Errorf("invalid size for %s", name)
	}
	header := &tar.Header{Name: name, Size: size, Mode: 0644, ModTime: time.Now()}
	if err := tw.WriteHeader(header); err != nil {
		return fmt.Errorf("write tar header for %s: %w", name, err)
	}
	written, err := io.CopyN(tw, reader, size)
	if err != nil {
		return fmt.Errorf("write tar data for %s: %w", name, err)
	}
	if written != size {
		return fmt.Errorf("write tar data for %s: expected %d bytes, wrote %d", name, size, written)
	}
	return nil
}

func (s *BackupService) ExportManifest(includedFiles []string) ([]byte, error) {
	manifest := backupManifest{
		Version:            2,
		ExportedAt:         time.Now().Format(time.RFC3339),
		Database:           s.cfg.Postgres.DB,
		ObjectStorage:      s.cfg.Backup.IncludeObjectStorage && s.minio != nil,
		ObjectPrefix:       s.cfg.Backup.ObjectPrefix,
		MinioBucket:        s.cfg.MinIO.Bucket,
		PublicBaseURL:      s.cfg.Backup.PublicBaseURL,
		IncludedFiles:      includedFiles,
		SupportedRestore:   []string{".sql", ".sql.gz", ".tar.gz", ".tgz"},
		SupportsObjectData: s.cfg.Backup.IncludeObjectStorage && s.minio != nil,
	}
	return json.MarshalIndent(manifest, "", "  ")
}

func (s *BackupService) addObjectStorageBackup(tw *tar.Writer) ([]string, error) {
	ctx := context.Background()
	prefix := s.cfg.Backup.ObjectPrefix
	keys, err := s.minio.ListObjectKeys(ctx, prefix)
	if err != nil {
		return nil, fmt.Errorf("list object keys: %w", err)
	}

	manifest := make([]map[string]any, 0, len(keys))
	includedFiles := make([]string, 0, len(keys)+1)
	for _, key := range keys {
		object, err := s.minio.GetObject(ctx, key)
		if err != nil {
			return nil, fmt.Errorf("read object %s: %w", key, err)
		}
		info, err := object.Stat()
		if err != nil {
			_ = object.Close()
			return nil, fmt.Errorf("stat object %s: %w", key, err)
		}
		relativeName := strings.TrimLeft(strings.TrimPrefix(key, prefix), "/")
		archivePath := filepath.ToSlash(filepath.Join("objects", relativeName))
		if err := addReaderToTar(tw, archivePath, object, info.Size); err != nil {
			_ = object.Close()
			return nil, err
		}
		if err := object.Close(); err != nil {
			return nil, fmt.Errorf("close object %s: %w", key, err)
		}
		includedFiles = append(includedFiles, archivePath)
		manifest = append(manifest, map[string]any{
			"object_key":   key,
			"archive_path": archivePath,
			"size":         info.Size,
			"url":          s.minio.PublicURLForObject(key),
		})
	}

	manifestJSON, err := json.MarshalIndent(map[string]any{
		"bucket":  s.minio.BucketName(),
		"prefix":  prefix,
		"objects": manifest,
	}, "", "  ")
	if err != nil {
		return nil, fmt.Errorf("marshal object manifest: %w", err)
	}
	if err := addToTar(tw, "objects/manifest.json", manifestJSON); err != nil {
		return nil, err
	}
	includedFiles = append(includedFiles, "objects/manifest.json")
	return includedFiles, nil
}

func (s *BackupService) baseCommandArgs(extraArgs ...string) []string {
	args := []string{
		"-h", s.cfg.Postgres.Host,
		"-p", fmt.Sprintf("%d", s.cfg.Postgres.Port),
		"-U", s.cfg.Postgres.User,
		"-d", s.cfg.Postgres.DB,
	}
	return append(args, extraArgs...)
}

func (s *BackupService) runPSQL(input []byte) error {
	ctx, cancel := context.WithTimeout(context.Background(), backupCommandTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, "psql", s.baseCommandArgs("--no-password", "-v", "ON_ERROR_STOP=1", "-f", "-")...)
	cmd.Env = append(os.Environ(), fmt.Sprintf("PGPASSWORD=%s", s.cfg.Postgres.Password))
	cmd.Stdin = bytes.NewReader(input)

	var stderr bytes.Buffer
	cmd.Stderr = &stderr

	if err := cmd.Run(); err != nil {
		return fmt.Errorf("psql failed: %s: %w", stderr.String(), err)
	}

	return nil
}

func extractRestoreSQL(filename string, payload []byte) ([]byte, error) {
	lowerName := strings.ToLower(filename)

	switch {
	case strings.HasSuffix(lowerName, ".tar.gz") || strings.HasSuffix(lowerName, ".tgz"):
		return extractSQLFromTarGz(payload)
	case strings.HasSuffix(lowerName, ".sql.gz") || strings.HasSuffix(lowerName, ".gz"):
		return gunzipBytes(payload)
	case strings.HasSuffix(lowerName, ".sql"):
		return payload, nil
	default:
		if bytes.HasPrefix(payload, []byte{0x1f, 0x8b}) {
			return gunzipBytes(payload)
		}
		return payload, nil
	}
}

const maxRestoreDecompressedBytes int64 = 512 << 20 // 512 MiB cap against gzip/tar bombs

func readBoundedRestoreStream(reader io.Reader, limit int64) ([]byte, error) {
	if limit <= 0 {
		limit = maxRestoreDecompressedBytes
	}
	data, err := io.ReadAll(io.LimitReader(reader, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, fmt.Errorf("restore SQL exceeds maximum decompressed size (%d bytes)", limit)
	}
	return data, nil
}

func gunzipBytes(payload []byte) ([]byte, error) {
	reader, err := gzip.NewReader(bytes.NewReader(payload))
	if err != nil {
		return nil, fmt.Errorf("open gzip: %w", err)
	}
	defer reader.Close()

	data, err := readBoundedRestoreStream(reader, maxRestoreDecompressedBytes)
	if err != nil {
		return nil, fmt.Errorf("read gzip content: %w", err)
	}

	return data, nil
}

func extractSQLFromTarGz(payload []byte) ([]byte, error) {
	gzReader, err := gzip.NewReader(bytes.NewReader(payload))
	if err != nil {
		return nil, fmt.Errorf("open backup archive: %w", err)
	}
	defer gzReader.Close()

	tarReader := tar.NewReader(gzReader)
	for {
		header, err := tarReader.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("read backup archive: %w", err)
		}
		if header == nil || header.Typeflag != tar.TypeReg {
			continue
		}
		cleaned := filepath.Clean(strings.ReplaceAll(header.Name, "\\", "/"))
		if strings.HasPrefix(cleaned, "..") || filepath.IsAbs(cleaned) {
			return nil, fmt.Errorf("invalid archive entry path: %s", header.Name)
		}

		name := strings.ToLower(cleaned)
		if name == "database.sql" || strings.HasSuffix(name, ".sql") {
			data, err := readBoundedRestoreStream(tarReader, maxRestoreDecompressedBytes)
			if err != nil {
				return nil, fmt.Errorf("read sql from backup archive: %w", err)
			}
			return data, nil
		}
	}

	return nil, fmt.Errorf("database.sql not found in backup archive")
}
