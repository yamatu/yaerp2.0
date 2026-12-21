package service

import (
	"archive/zip"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/minio/minio-go/v7"

	"yaerp/internal/model"
	"yaerp/internal/repo"
	miniopkg "yaerp/pkg/minio"
)

const (
	MaxAppReleaseFileSize = 300 << 20 // 300 MB max APK/ZIP
	MaxZipInnerAPKBytes   = 350 << 20 // 350 MB max uncompressed inner APK
	MaxZipEntryCount      = 1000
	DefaultUploadChunk    = 2 << 20   // 2 MB per chunk (fast parallel WAN upload & passes any reverse proxy)
	MaxUploadChunkBytes   = 16 << 20  // 16 MB hard ceiling per part request
	MaxUploadChunks       = 256
	uploadSessionTTL      = 2 * time.Hour
)

var (
	ErrInvalidAPKFile        = errors.New("上传的文件不是有效的 Android APK 安装包（缺少 AndroidManifest.xml）")
	ErrInvalidReleaseZip     = errors.New("上传的 ZIP 压缩包中未包含有效的 Android .apk 安装包")
	ErrInvalidReleaseMeta    = errors.New("客户端版本元数据无效")
	ErrUploadSessionNotFound = errors.New("上传会话不存在或已过期，请重新选择文件上传")
	ErrUploadIncomplete      = errors.New("安装包分片不完整，请重新上传")
	ErrReleaseNotFound       = errors.New("未找到对应的客户端版本")
)

type apkUploadSession struct {
	ID          string
	UserID      int64
	FileName    string
	FileSize    int64
	TotalChunks int
	TempDir     string
	CreatedAt   time.Time
	UpdatedAt   time.Time
	Received    map[int]int64
}

type AppReleaseService struct {
	repo        *repo.AppReleaseRepo
	minioClient *miniopkg.Client
	baseTempDir string

	mu          sync.Mutex
	sessions    map[string]*apkUploadSession
	onPublished func(*model.AppRelease)
}

func NewAppReleaseService(r *repo.AppReleaseRepo, minioClient *miniopkg.Client) *AppReleaseService {
	baseDir := filepath.Join(os.TempDir(), "yaerp-app-release-uploads")
	_ = os.MkdirAll(baseDir, 0o755)
	// Sweep orphaned temp dirs left over from previous restarts.
	if entries, err := os.ReadDir(baseDir); err == nil {
		cutoff := time.Now().Add(-uploadSessionTTL)
		for _, entry := range entries {
			if info, err := entry.Info(); err == nil && info.ModTime().Before(cutoff) {
				_ = os.RemoveAll(filepath.Join(baseDir, entry.Name()))
			}
		}
	}
	return &AppReleaseService{
		repo:        r,
		minioClient: minioClient,
		baseTempDir: baseDir,
		sessions:    make(map[string]*apkUploadSession),
	}
}

func (s *AppReleaseService) SetPublishedHook(fn func(*model.AppRelease)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.onPublished = fn
}

func (s *AppReleaseService) notifyPublished(rel *model.AppRelease) {
	if rel == nil {
		return
	}
	s.mu.Lock()
	fn := s.onPublished
	s.mu.Unlock()
	if fn != nil {
		fn(rel)
	}
}

func normalizePlatform(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "android":
		return "android"
	case "ios", "windows", "macos", "linux":
		return strings.ToLower(strings.TrimSpace(raw))
	default:
		return "android"
	}
}

func normalizeChannel(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "stable":
		return "stable"
	case "beta", "canary":
		return strings.ToLower(strings.TrimSpace(raw))
	default:
		return "stable"
	}
}

func releaseFileExt(name string) string {
	lower := strings.ToLower(strings.TrimSpace(name))
	if strings.HasSuffix(lower, ".zip") {
		return ".zip"
	}
	if strings.HasSuffix(lower, ".apk") {
		return ".apk"
	}
	return ""
}

func releaseContentType(name string) string {
	if releaseFileExt(name) == ".zip" {
		return "application/zip"
	}
	return "application/vnd.android.package-archive"
}

func sanitizeAPKFilename(name string) string {
	clean := sanitizeUploadFilename(name)
	if releaseFileExt(clean) == "" {
		clean += ".apk"
	}
	return clean
}

func generateUploadID() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(b[:]), nil
}

func (s *AppReleaseService) cleanupExpiredSessionsLocked(now time.Time) []string {
	var dirs []string
	for id, sess := range s.sessions {
		if now.Sub(sess.UpdatedAt) > uploadSessionTTL {
			dirs = append(dirs, sess.TempDir)
			delete(s.sessions, id)
		}
	}
	return dirs
}

func (s *AppReleaseService) InitChunkedUpload(userID int64, req *model.InitAppReleaseUploadRequest) (string, int, error) {
	if req == nil {
		return "", 0, errors.New("invalid upload request")
	}
	cleanName := sanitizeUploadFilename(req.FileName)
	if releaseFileExt(cleanName) == "" {
		return "", 0, errors.New("仅支持上传 .zip 压缩包或 .apk 格式的 Android 安装包")
	}
	if req.FileSize <= 0 || req.FileSize > MaxAppReleaseFileSize {
		return "", 0, fmt.Errorf("安装包大小必须在 1B～%dMB 之间", MaxAppReleaseFileSize>>20)
	}
	if req.TotalChunks <= 0 || req.TotalChunks > MaxUploadChunks {
		return "", 0, fmt.Errorf("分片数量无效（允许 1～%d 片）", MaxUploadChunks)
	}

	uploadID, err := generateUploadID()
	if err != nil {
		return "", 0, fmt.Errorf("create upload id: %w", err)
	}
	tempDir := filepath.Join(s.baseTempDir, uploadID)
	if err := os.MkdirAll(tempDir, 0o755); err != nil {
		return "", 0, fmt.Errorf("create upload temp dir: %w", err)
	}

	now := time.Now()
	s.mu.Lock()
	expiredDirs := s.cleanupExpiredSessionsLocked(now)
	s.sessions[uploadID] = &apkUploadSession{
		ID:          uploadID,
		UserID:      userID,
		FileName:    cleanName,
		FileSize:    req.FileSize,
		TotalChunks: req.TotalChunks,
		TempDir:     tempDir,
		CreatedAt:   now,
		UpdatedAt:   now,
		Received:    make(map[int]int64, req.TotalChunks),
	}
	s.mu.Unlock()
	for _, dir := range expiredDirs {
		_ = os.RemoveAll(dir)
	}

	return uploadID, DefaultUploadChunk, nil
}

func (s *AppReleaseService) WriteChunk(uploadID string, userID int64, index int, body io.Reader) (int64, error) {
	s.mu.Lock()
	sess, ok := s.sessions[uploadID]
	if !ok || sess.UserID != userID {
		s.mu.Unlock()
		return 0, ErrUploadSessionNotFound
	}
	if index < 0 || index >= sess.TotalChunks {
		s.mu.Unlock()
		return 0, fmt.Errorf("分片索引越界：%d", index)
	}
	tempDir := sess.TempDir
	partPath := filepath.Join(tempDir, fmt.Sprintf("part-%04d", index))
	s.mu.Unlock()

	f, err := os.CreateTemp(tempDir, fmt.Sprintf("part-%04d-*.tmp", index))
	if err != nil {
		return 0, fmt.Errorf("create part file: %w", err)
	}
	tmpPath := f.Name()
	buf := make([]byte, 256*1024)
	written, copyErr := io.CopyBuffer(f, io.LimitReader(body, MaxUploadChunkBytes+1), buf)
	closeErr := f.Close()
	if copyErr != nil {
		_ = os.Remove(tmpPath)
		return 0, fmt.Errorf("write chunk %d: %w", index, copyErr)
	}
	if closeErr != nil {
		_ = os.Remove(tmpPath)
		return 0, fmt.Errorf("close chunk %d: %w", index, closeErr)
	}
	if written <= 0 || written > MaxUploadChunkBytes {
		_ = os.Remove(tmpPath)
		return 0, fmt.Errorf("分片 %d 大小超限（单片最大 %dMB）", index, MaxUploadChunkBytes>>20)
	}
	s.mu.Lock()
	cur, exists := s.sessions[uploadID]
	if !exists || cur.UserID != userID {
		s.mu.Unlock()
		_ = os.Remove(tmpPath)
		return 0, ErrUploadSessionNotFound
	}
	prev, hadPrev := cur.Received[index]
	cur.Received[index] = written
	var sum int64
	for _, sz := range cur.Received {
		sum += sz
	}
	if sum > MaxAppReleaseFileSize {
		if hadPrev {
			cur.Received[index] = prev
		} else {
			delete(cur.Received, index)
		}
		s.mu.Unlock()
		_ = os.Remove(tmpPath)
		return 0, fmt.Errorf("累计上传大小超出上限（最大 %dMB）", MaxAppReleaseFileSize>>20)
	}
	if err := os.Rename(tmpPath, partPath); err != nil {
		if hadPrev {
			cur.Received[index] = prev
		} else {
			delete(cur.Received, index)
		}
		s.mu.Unlock()
		_ = os.Remove(tmpPath)
		return 0, fmt.Errorf("commit chunk %d: %w", index, err)
	}
	cur.UpdatedAt = time.Now()
	s.mu.Unlock()
	return written, nil
}

func (s *AppReleaseService) AbortUpload(uploadID string, userID int64) {
	var removeDir string
	s.mu.Lock()
	sess, ok := s.sessions[uploadID]
	if ok && sess.UserID == userID {
		delete(s.sessions, uploadID)
		removeDir = sess.TempDir
	}
	s.mu.Unlock()
	if removeDir != "" {
		_ = os.RemoveAll(removeDir)
	}
}

// ValidateAPKFile checks that the file is a valid ZIP archive containing AndroidManifest.xml.
func ValidateAPKFile(path string) error {
	zr, err := zip.OpenReader(path)
	if err != nil {
		return ErrInvalidAPKFile
	}
	defer zr.Close()
	if len(zr.File) == 0 || len(zr.File) > maxAPKArchiveEntryCount {
		return ErrInvalidAPKFile
	}
	for _, f := range zr.File {
		if f.Name == "AndroidManifest.xml" {
			return nil
		}
	}
	return ErrInvalidAPKFile
}

// ValidateReleasePackage validates either a direct .apk file or a .zip bundle
// wrapping an Android .apk file (with zip-slip, entry-count, and size guards).
func ValidateReleasePackage(path, filename string) error {
	_, err := ValidateAndExtractReleasePackage(path, filename)
	return err
}

func (s *AppReleaseService) CompleteChunkedUpload(uploadID string, userID int64, req *model.CompleteAppReleaseUploadRequest) (*model.AppRelease, error) {
	if req == nil {
		return nil, errors.New("invalid complete request")
	}
	versionName := strings.TrimSpace(req.VersionName)
	if len(versionName) > 64 {
		return nil, fmt.Errorf("%w：版本号不能超过 64 个字符", ErrInvalidReleaseMeta)
	}

	s.mu.Lock()
	sess, ok := s.sessions[uploadID]
	if !ok || sess.UserID != userID {
		s.mu.Unlock()
		return nil, ErrUploadSessionNotFound
	}
	if len(sess.Received) < sess.TotalChunks {
		s.mu.Unlock()
		return nil, ErrUploadIncomplete
	}
	// Detach session so concurrent Complete calls cannot double-publish.
	delete(s.sessions, uploadID)
	s.mu.Unlock()

	defer os.RemoveAll(sess.TempDir)

	pkgExt := releaseFileExt(sess.FileName)
	if pkgExt == "" {
		pkgExt = ".apk"
	}
	assembledPath := filepath.Join(sess.TempDir, "assembled"+pkgExt)
	outFile, err := os.Create(assembledPath)
	if err != nil {
		return nil, fmt.Errorf("create assembled package: %w", err)
	}

	hasher := sha256.New()
	writer := io.MultiWriter(outFile, hasher)
	mergeBuf := make([]byte, 512*1024)
	var totalBytes int64
	for i := 0; i < sess.TotalChunks; i++ {
		partPath := filepath.Join(sess.TempDir, fmt.Sprintf("part-%04d", i))
		pf, err := os.Open(partPath)
		if err != nil {
			_ = outFile.Close()
			return nil, ErrUploadIncomplete
		}
		n, copyErr := io.CopyBuffer(writer, pf, mergeBuf)
		_ = pf.Close()
		_ = os.Remove(partPath)
		if copyErr != nil {
			_ = outFile.Close()
			return nil, fmt.Errorf("assemble chunk %d: %w", i, copyErr)
		}
		totalBytes += n
	}
	if err := outFile.Close(); err != nil {
		return nil, fmt.Errorf("close assembled package: %w", err)
	}
	if totalBytes <= 0 || totalBytes > MaxAppReleaseFileSize {
		return nil, fmt.Errorf("合并后的安装包大小无效：%d", totalBytes)
	}

	// Validate the archive, auto-extract any .zip wrapper to its ready-to-install
	// .apk, compute the deliverable .apk's SHA-256, and read authoritative
	// AndroidManifest.xml metadata in ONE decompression pass.
	extractedAPKPath := filepath.Join(sess.TempDir, "deliverable.apk")
	prepared, err := PrepareReleaseAPK(assembledPath, sess.FileName, extractedAPKPath)
	if err != nil {
		return nil, err
	}
	manifest := prepared.Manifest
	versionCode := req.VersionCode
	if manifest != nil {
		if manifest.VersionCode > 0 {
			if versionCode > 0 && versionCode != manifest.VersionCode {
				log.Printf("app_release: %s", FormatManifestOverrideNote(versionCode, manifest.VersionCode))
			}
			versionCode = manifest.VersionCode
		}
		if manifest.VersionName != "" {
			versionName = manifest.VersionName
		}
	}
	if versionName == "" {
		return nil, fmt.Errorf("%w：版本号不能为空且无法从 APK 自动识别", ErrInvalidReleaseMeta)
	}
	if versionCode <= 0 {
		return nil, fmt.Errorf("%w：内部版本码（version_code）必须为正整数", ErrInvalidReleaseMeta)
	}

	deliverPath := prepared.APKPath
	deliverFileName := sanitizeAPKFilename(prepared.FileName)
	deliverSize := prepared.FileSize
	shaHex := prepared.SHA256
	if deliverPath == assembledPath && pkgExt == ".apk" {
		// Reuse the hash & byte count already computed while merging chunks.
		shaHex = hex.EncodeToString(hasher.Sum(nil))
		deliverSize = totalBytes
	}

	platform := normalizePlatform(req.Platform)
	channel := normalizeChannel(req.Channel)
	objectKey := fmt.Sprintf("app-releases/%s/%s/v%d-%d.apk", platform, channel, versionCode, time.Now().Unix())

	f, err := os.Open(deliverPath)
	if err != nil {
		return nil, fmt.Errorf("reopen deliverable apk: %w", err)
	}
	defer f.Close()

	ctx := context.Background()
	if err := s.minioClient.Upload(ctx, objectKey, f, deliverSize, releaseContentType(deliverFileName)); err != nil {
		return nil, fmt.Errorf("upload release package to storage: %w", err)
	}

	isActive := true
	if req.IsActive != nil {
		isActive = *req.IsActive
	}
	pushNotify := true
	if req.PushNotify != nil {
		pushNotify = *req.PushNotify
	}

	title := strings.TrimSpace(req.Title)
	if title == "" {
		title = fmt.Sprintf("YaERP %s 新版本发布", versionName)
	}
	pubBy := userID
	rel := &model.AppRelease{
		Platform:       platform,
		Channel:        channel,
		VersionName:    versionName,
		VersionCode:    versionCode,
		MinVersionCode: req.MinVersionCode,
		ForceUpdate:    req.ForceUpdate,
		Title:          title,
		ReleaseNotes:   strings.TrimSpace(req.ReleaseNotes),
		FileName:       deliverFileName,
		FileSize:       deliverSize,
		SHA256:         shaHex,
		ObjectKey:      objectKey,
		IsActive:       isActive,
		PublishedBy:    &pubBy,
		PublishedAt:    time.Now(),
	}

	if err := s.repo.Create(rel); err != nil {
		_ = s.minioClient.Delete(ctx, objectKey)
		return nil, err
	}

	if full, err := s.repo.GetByID(rel.ID); err == nil && full != nil {
		rel = full
	}

	if rel.IsActive && pushNotify {
		s.notifyPublished(rel)
	}

	return rel, nil
}

func (s *AppReleaseService) CheckUpdate(platform, channel string, currentCode int, currentNames ...string) (*model.AppUpdateCheckResponse, error) {
	normPlatform := normalizePlatform(platform)
	latest, err := s.repo.GetLatestActive(normPlatform, normalizeChannel(channel))
	if err != nil {
		return nil, err
	}
	resLatest := latest
	// Compatibility bridge for Android v2.14.0-v2.14.2 (versionCode 340..342):
	// those builds captured Dio's CancelToken inside Isolate.run() during client-side
	// SHA-256 verification and crashed before installing. Omitting sha256 ONLY for
	// those affected versionCodes allows them to self-upgrade over HTTPS + Android
	// APK signing-certificate validation straight to v2.14.3+ (which resumes full SHA-256).
	if latest != nil && normPlatform == "android" && currentCode >= 340 && currentCode <= 342 {
		copied := *latest
		copied.SHA256 = ""
		resLatest = &copied
	}
	res := &model.AppUpdateCheckResponse{
		CurrentVersionCode: currentCode,
		Latest:             resLatest,
	}
	currentName := ""
	if len(currentNames) > 0 {
		currentName = strings.TrimSpace(currentNames[0])
	}
	if latest != nil && isReleaseNewerThanClient(latest, currentCode, currentName) {
		res.HasUpdate = true
		res.ForceUpdate = latest.ForceUpdate || (latest.MinVersionCode > 0 && currentCode > 0 && currentCode < latest.MinVersionCode)
	}
	return res, nil
}

// isReleaseNewerThanClient ensures we never trap an already-updated client in a
// forced-update loop: the server release must have a strictly higher versionCode,
// AND if the client reports its semantic versionName (e.g. "2.13.0"), the server
// release must not have an equal-or-older semantic versionName.
func isReleaseNewerThanClient(latest *model.AppRelease, currentCode int, currentName string) bool {
	if latest == nil {
		return false
	}
	if currentCode > 0 && latest.VersionCode <= currentCode {
		return false
	}
	if currentName != "" {
		if cmp, ok := compareAppSemver(currentName, latest.VersionName); ok && cmp >= 0 {
			return false
		}
	}
	return latest.VersionCode > currentCode
}

func (s *AppReleaseService) List(platform string, limit int) ([]model.AppRelease, error) {
	return s.repo.List(platform, limit)
}

func (s *AppReleaseService) GetByID(id int64) (*model.AppRelease, error) {
	rel, err := s.repo.GetByID(id)
	if err != nil {
		return nil, err
	}
	if rel == nil {
		return nil, ErrReleaseNotFound
	}
	return rel, nil
}

func (s *AppReleaseService) Update(id int64, req *model.UpdateAppReleaseRequest) (*model.AppRelease, error) {
	if _, err := s.GetByID(id); err != nil {
		return nil, err
	}
	if err := s.repo.Update(id, req); err != nil {
		return nil, err
	}
	return s.GetByID(id)
}

func (s *AppReleaseService) PushNotification(id int64) (*model.AppRelease, error) {
	rel, err := s.GetByID(id)
	if err != nil {
		return nil, err
	}
	if !rel.IsActive {
		return nil, errors.New("该版本处于停用状态，请先启用后再推送更新")
	}
	s.notifyPublished(rel)
	return rel, nil
}

func (s *AppReleaseService) Delete(id int64) error {
	rel, err := s.GetByID(id)
	if err != nil {
		return err
	}
	if err := s.repo.Delete(id); err != nil {
		return err
	}
	if rel.ObjectKey != "" {
		_ = s.minioClient.Delete(context.Background(), rel.ObjectKey)
	}
	return nil
}

func (s *AppReleaseService) OpenReleaseFile(ctx context.Context, id int64, allowInactive bool) (*model.AppRelease, *minio.Object, error) {
	rel, err := s.GetByID(id)
	if err != nil {
		return nil, nil, err
	}
	if !allowInactive && !rel.IsActive {
		return nil, nil, ErrReleaseNotFound
	}
	if ctx == nil {
		ctx = context.Background()
	}
	obj, err := s.minioClient.GetObject(ctx, rel.ObjectKey)
	if err != nil {
		return nil, nil, fmt.Errorf("open apk object: %w", err)
	}
	if _, statErr := obj.Stat(); statErr != nil {
		_ = obj.Close()
		return nil, nil, ErrReleaseNotFound
	}
	go func(releaseID int64) {
		_ = s.repo.IncrementDownloadCount(releaseID)
	}(rel.ID)
	return rel, obj, nil
}

func (s *AppReleaseService) OpenLatestReleaseFile(ctx context.Context, platform, channel string) (*model.AppRelease, *minio.Object, error) {
	rel, err := s.repo.GetLatestActive(normalizePlatform(platform), normalizeChannel(channel))
	if err != nil {
		return nil, nil, err
	}
	if rel == nil {
		return nil, nil, ErrReleaseNotFound
	}
	if ctx == nil {
		ctx = context.Background()
	}
	obj, err := s.minioClient.GetObject(ctx, rel.ObjectKey)
	if err != nil {
		return nil, nil, fmt.Errorf("open latest apk object: %w", err)
	}
	if _, statErr := obj.Stat(); statErr != nil {
		_ = obj.Close()
		return nil, nil, ErrReleaseNotFound
	}
	go func(releaseID int64) {
		_ = s.repo.IncrementDownloadCount(releaseID)
	}(rel.ID)
	return rel, obj, nil
}
