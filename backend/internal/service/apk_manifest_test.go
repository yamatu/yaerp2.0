package service

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"testing"

	"yaerp/internal/model"
)

func TestCompareAppSemverAndUpdateGuard(t *testing.T) {
	cases := []struct {
		a, b string
		want int
		ok   bool
	}{
		{"2.13.0", "2.13.0", 0, true},
		{"2.13.1", "2.13.0", 1, true},
		{"2.12.0", "2.13.0", -1, true},
		{"v2.13.0+321", "2.13.0", 0, true},
		{"2.9.0", "2.13.0", -1, true},
		{"2.14.0-rc1", "2.14.0", -1, true},
		{"2.14.0", "2.14.0-beta.1", 1, true},
		{"invalid", "2.13.0", 0, false},
	}
	for _, tc := range cases {
		got, ok := compareAppSemver(tc.a, tc.b)
		if ok != tc.ok || got != tc.want {
			t.Fatalf("compareAppSemver(%q, %q) = (%d, %v), want (%d, %v)", tc.a, tc.b, got, ok, tc.want, tc.ok)
		}
	}

	// Regression test: DB row had mis-guessed version_code=330 while real 2.13.0 APK had 321.
	mismatchedLatest := &model.AppRelease{VersionName: "2.13.0", VersionCode: 330, ForceUpdate: true}
	if isReleaseNewerThanClient(mismatchedLatest, 321, "2.13.0") {
		t.Fatal("same semantic versionName must NOT re-trigger forced update even when version_code mismatched")
	}
	if !isReleaseNewerThanClient(mismatchedLatest, 320, "2.12.0") {
		t.Fatal("older client 2.12.0 (320) must still receive update to 2.13.0")
	}
	// Exact matching versionCode stops update even without current_name.
	exactLatest := &model.AppRelease{VersionName: "2.13.0", VersionCode: 321, ForceUpdate: true}
	if isReleaseNewerThanClient(exactLatest, 321, "") {
		t.Fatal("client with same versionCode 321 must NOT receive update")
	}
	if !isReleaseNewerThanClient(&model.AppRelease{VersionName: "2.13.1", VersionCode: 331, ForceUpdate: true}, 321, "2.13.0") {
		t.Fatal("client 2.13.0 (321) must receive update to 2.13.1 (331)")
	}
}

func TestExtractRealBuiltAPKAndZipManifest(t *testing.T) {
	apkPath := `C:\Users\98434\Desktop\yaerp-flutter\release\YaERP-2.13.0.apk`
	if _, err := os.Stat(apkPath); err != nil {
		t.Skip("local release APK not present")
	}
	info, err := ExtractAPKManifestInfo(apkPath)
	if err != nil {
		t.Fatalf("ExtractAPKManifestInfo failed: %v", err)
	}
	if info.VersionCode != 321 || info.VersionName != "2.13.0" {
		t.Fatalf("unexpected APK manifest info: %+v", info)
	}

	zipPath := `C:\Users\98434\Desktop\yaerp-flutter\release\YaERP-2.13.0.zip`
	if _, err := os.Stat(zipPath); err == nil {
		zInfo, err := ExtractReleaseManifestInfo(zipPath, "YaERP-2.13.0.zip")
		if err != nil {
			t.Fatalf("ExtractReleaseManifestInfo(zip) failed: %v", err)
		}
		if zInfo.VersionCode != 321 || zInfo.VersionName != "2.13.0" {
			t.Fatalf("unexpected ZIP manifest info: %+v", zInfo)
		}
	}
}

func TestPrepareReleaseAPKFromZipExtractsReadyAPKAndSkipsMacOSJunk(t *testing.T) {
	dir := t.TempDir()

	// Build a minimal valid inner APK archive.
	var innerBuf bytes.Buffer
	innerZW := zip.NewWriter(&innerBuf)
	mw, err := innerZW.Create("AndroidManifest.xml")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = mw.Write([]byte("fake-axml-content"))
	if err := innerZW.Close(); err != nil {
		t.Fatal(err)
	}
	innerBytes := innerBuf.Bytes()
	wantSum := sha256.Sum256(innerBytes)
	wantSHA := hex.EncodeToString(wantSum[:])

	// Wrap inside an outer .zip alongside __MACOSX resource fork junk.
	zipPath := filepath.Join(dir, "YaERP-2.14.1.zip")
	var outerBuf bytes.Buffer
	outerZW := zip.NewWriter(&outerBuf)
	junkW, _ := outerZW.Create("__MACOSX/._YaERP-2.14.1.apk")
	_, _ = junkW.Write([]byte("appledouble-junk"))
	apkW, err := outerZW.Create("release/YaERP-2.14.1.apk")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = apkW.Write(innerBytes)
	if err := outerZW.Close(); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(zipPath, outerBuf.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}

	destAPK := filepath.Join(dir, "deliverable.apk")
	prepared, err := PrepareReleaseAPK(zipPath, "YaERP-2.14.1.zip", destAPK)
	if err != nil {
		t.Fatalf("PrepareReleaseAPK failed: %v", err)
	}
	if prepared.APKPath != destAPK {
		t.Fatalf("expected APKPath=%q, got %q", destAPK, prepared.APKPath)
	}
	if prepared.FileName != "YaERP-2.14.1.apk" {
		t.Fatalf("expected FileName=YaERP-2.14.1.apk, got %q", prepared.FileName)
	}
	if prepared.FileSize != int64(len(innerBytes)) {
		t.Fatalf("expected FileSize=%d, got %d", len(innerBytes), prepared.FileSize)
	}
	if prepared.SHA256 != wantSHA {
		t.Fatalf("expected SHA256=%s, got %s", wantSHA, prepared.SHA256)
	}
	gotBytes, err := os.ReadFile(destAPK)
	if err != nil {
		t.Fatalf("read extracted apk: %v", err)
	}
	if !bytes.Equal(gotBytes, innerBytes) {
		t.Fatalf("extracted APK bytes do not match inner APK")
	}
}

func TestPrepareReleaseAPKFromRealZipMatchesDirectAPK(t *testing.T) {
	apkPath := `C:\Users\98434\Desktop\yaerp-flutter\release\YaERP-2.14.0.apk`
	zipPath := `C:\Users\98434\Desktop\yaerp-flutter\release\YaERP-2.14.0.zip`
	if _, err := os.Stat(apkPath); err != nil {
		t.Skip("local 2.14.0 APK not present")
	}
	if _, err := os.Stat(zipPath); err != nil {
		t.Skip("local 2.14.0 ZIP not present")
	}
	wantSHA, wantSize, err := computeFileSHA256AndSize(apkPath)
	if err != nil {
		t.Fatal(err)
	}

	destAPK := filepath.Join(t.TempDir(), "deliverable.apk")
	prepared, err := PrepareReleaseAPK(zipPath, "YaERP-2.14.0.zip", destAPK)
	if err != nil {
		t.Fatalf("PrepareReleaseAPK(real zip) failed: %v", err)
	}
	if prepared.Manifest == nil || prepared.Manifest.VersionCode != 340 || prepared.Manifest.VersionName != "2.14.0" {
		t.Fatalf("unexpected manifest: %+v", prepared.Manifest)
	}
	if prepared.FileName != "YaERP-2.14.0.apk" || prepared.FileSize != wantSize || prepared.SHA256 != wantSHA {
		t.Fatalf("extracted APK mismatch: got name=%q size=%d sha=%s, want size=%d sha=%s",
			prepared.FileName, prepared.FileSize, prepared.SHA256, wantSize, wantSHA)
	}
}
