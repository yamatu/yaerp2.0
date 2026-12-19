package service

import (
	"os"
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
