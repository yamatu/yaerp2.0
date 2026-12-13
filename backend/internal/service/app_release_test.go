package service

import (
	"archive/zip"
	"bytes"
	"os"
	"path/filepath"
	"testing"

	"yaerp/internal/model"
)

func TestValidateAPKFile(t *testing.T) {
	dir := t.TempDir()

	// Valid minimal APK (ZIP containing AndroidManifest.xml)
	validAPK := filepath.Join(dir, "valid.apk")
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	w, err := zw.Create("AndroidManifest.xml")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = w.Write([]byte("binary-manifest"))
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(validAPK, buf.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := ValidateAPKFile(validAPK); err != nil {
		t.Fatalf("expected valid APK to pass, got %v", err)
	}

	// ZIP without AndroidManifest.xml should fail
	noManifestZip := filepath.Join(dir, "plain.zip")
	var buf2 bytes.Buffer
	zw2 := zip.NewWriter(&buf2)
	w2, _ := zw2.Create("readme.txt")
	_, _ = w2.Write([]byte("hello"))
	_ = zw2.Close()
	_ = os.WriteFile(noManifestZip, buf2.Bytes(), 0o644)
	if err := ValidateAPKFile(noManifestZip); err == nil {
		t.Fatalf("expected plain zip without AndroidManifest.xml to fail")
	}

	// Corrupt non-zip file should fail
	corrupt := filepath.Join(dir, "corrupt.apk")
	_ = os.WriteFile(corrupt, []byte("not-a-zip"), 0o644)
	if err := ValidateAPKFile(corrupt); err == nil {
		t.Fatalf("expected corrupt file to fail")
	}
}

func TestChunkedUploadSessionLifecycle(t *testing.T) {
	svc := NewAppReleaseService(nil, nil)
	svc.baseTempDir = t.TempDir()

	// Non-APK extension rejected
	if _, _, err := svc.InitChunkedUpload(1, &model.InitAppReleaseUploadRequest{
		FileName:    "evil.exe",
		FileSize:    1024,
		TotalChunks: 1,
	}); err == nil {
		t.Fatalf("expected non-apk file to be rejected")
	}

	// Valid init + chunk write + wrong user rejected + abort cleanup
	uploadID, chunkSize, err := svc.InitChunkedUpload(42, &model.InitAppReleaseUploadRequest{
		FileName:    "YaERP-2.2.0.apk",
		FileSize:    2048,
		TotalChunks: 2,
	})
	if err != nil {
		t.Fatalf("init failed: %v", err)
	}
	if uploadID == "" || chunkSize != DefaultUploadChunk {
		t.Fatalf("unexpected init result: id=%q chunkSize=%d", uploadID, chunkSize)
	}

	if _, err := svc.WriteChunk(uploadID, 99, 0, bytes.NewReader([]byte("x"))); err != ErrUploadSessionNotFound {
		t.Fatalf("expected wrong user to get ErrUploadSessionNotFound, got %v", err)
	}
	n, err := svc.WriteChunk(uploadID, 42, 0, bytes.NewReader([]byte("chunk0")))
	if err != nil || n != 6 {
		t.Fatalf("write chunk 0 failed: n=%d err=%v", n, err)
	}

	svc.AbortUpload(uploadID, 42)
	if _, err := svc.WriteChunk(uploadID, 42, 1, bytes.NewReader([]byte("chunk1"))); err != ErrUploadSessionNotFound {
		t.Fatalf("expected aborted session to be gone, got %v", err)
	}
}
