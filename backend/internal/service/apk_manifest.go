package service

import (
	"archive/zip"
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"unicode/utf16"
)

// APKManifestInfo holds authoritative version metadata extracted directly from
// an Android APK's binary AndroidManifest.xml (AXML).
type APKManifestInfo struct {
	PackageName string
	VersionName string
	VersionCode int
}

const (
	axmlChunkXML           = 0x0003
	axmlChunkStringPool    = 0x0001
	axmlChunkResourceMap   = 0x0180
	axmlChunkStartElement  = 0x0102
	axmlFlagUTF8           = 0x00000100
	androidResVersionCode  = 0x0101021b
	androidResVersionName  = 0x0101021c
	axmlTypeString         = 0x03
	axmlTypeIntDec         = 0x10
	axmlTypeIntHex         = 0x11
	maxManifestBinaryBytes = 4 * 1024 * 1024
)

// ExtractReleaseManifestInfo extracts AndroidManifest.xml metadata from either
// a direct .apk file or a .zip release package containing an inner .apk.
func ExtractReleaseManifestInfo(path, filename string) (*APKManifestInfo, error) {
	if releaseFileExt(filename) != ".zip" {
		return ExtractAPKManifestInfo(path)
	}
	zr, err := zip.OpenReader(path)
	if err != nil {
		return nil, ErrInvalidReleaseZip
	}
	defer zr.Close()

	var bestAPK *zip.File
	for _, f := range zr.File {
		if f.Name == "AndroidManifest.xml" {
			return parseManifestZipFile(f)
		}
		if !f.FileInfo().IsDir() && strings.HasSuffix(strings.ToLower(f.Name), ".apk") && !strings.HasPrefix(filepath.Base(f.Name), "._") {
			if bestAPK == nil || f.UncompressedSize64 > bestAPK.UncompressedSize64 {
				bestAPK = f
			}
		}
	}
	if bestAPK == nil || bestAPK.UncompressedSize64 == 0 || bestAPK.UncompressedSize64 > MaxZipInnerAPKBytes {
		return nil, ErrInvalidReleaseZip
	}

	rc, err := bestAPK.Open()
	if err != nil {
		return nil, err
	}
	defer rc.Close()

	tmpAPK, err := os.CreateTemp("", "yaerp-manifest-inner-*.apk")
	if err != nil {
		return nil, err
	}
	tmpPath := tmpAPK.Name()
	defer os.Remove(tmpPath)

	buf := make([]byte, 512*1024)
	n, copyErr := io.CopyBuffer(tmpAPK, io.LimitReader(rc, MaxZipInnerAPKBytes+1), buf)
	closeErr := tmpAPK.Close()
	if copyErr != nil || closeErr != nil || n <= 0 || n > MaxZipInnerAPKBytes {
		return nil, ErrInvalidReleaseZip
	}
	return ExtractAPKManifestInfo(tmpPath)
}

// ExtractAPKManifestInfo opens an APK archive and parses its binary AndroidManifest.xml.
func ExtractAPKManifestInfo(apkPath string) (*APKManifestInfo, error) {
	zr, err := zip.OpenReader(apkPath)
	if err != nil {
		return nil, ErrInvalidAPKFile
	}
	defer zr.Close()
	for _, f := range zr.File {
		if f.Name == "AndroidManifest.xml" {
			return parseManifestZipFile(f)
		}
	}
	return nil, ErrInvalidAPKFile
}

func parseManifestZipFile(f *zip.File) (*APKManifestInfo, error) {
	rc, err := f.Open()
	if err != nil {
		return nil, err
	}
	defer rc.Close()
	data, err := io.ReadAll(io.LimitReader(rc, maxManifestBinaryBytes))
	if err != nil {
		return nil, err
	}
	return ParseBinaryAndroidManifest(data)
}

// ParseBinaryAndroidManifest decodes Android's compiled AXML format and reads
// <manifest android:versionCode, android:versionName, package>.
func ParseBinaryAndroidManifest(data []byte) (*APKManifestInfo, error) {
	if len(data) < 8 {
		return nil, errors.New("AndroidManifest.xml 数据过短")
	}
	rootType := binary.LittleEndian.Uint16(data[0:2])
	rootHeaderSize := int(binary.LittleEndian.Uint16(data[2:4]))
	rootSize := int(binary.LittleEndian.Uint32(data[4:8]))
	if rootType != axmlChunkXML || rootHeaderSize < 8 || rootHeaderSize > len(data) {
		return nil, errors.New("不是有效的 Android 二进制清单文件")
	}
	if rootSize > len(data) {
		rootSize = len(data)
	}

	var stringsPool []string
	var resIDs []uint32
	info := &APKManifestInfo{}

	offset := rootHeaderSize
	for offset+8 <= rootSize {
		chunkType := binary.LittleEndian.Uint16(data[offset : offset+2])
		headerSize := int(binary.LittleEndian.Uint16(data[offset+2 : offset+4]))
		chunkSize := int(binary.LittleEndian.Uint32(data[offset+4 : offset+8]))
		if chunkSize < 8 || offset+chunkSize > rootSize {
			break
		}
		chunk := data[offset : offset+chunkSize]

		switch chunkType {
		case axmlChunkStringPool:
			pool, err := parseAXMLStringPool(chunk, headerSize)
			if err == nil {
				stringsPool = pool
			}
		case axmlChunkResourceMap:
			if headerSize >= 8 && headerSize <= len(chunk) {
				body := chunk[headerSize:]
				count := len(body) / 4
				resIDs = make([]uint32, count)
				for i := 0; i < count; i++ {
					resIDs[i] = binary.LittleEndian.Uint32(body[i*4 : i*4+4])
				}
			}
		case axmlChunkStartElement:
			// ResXMLTree_node header (16 bytes) + ResXMLTree_attrExt (20 bytes)
			if headerSize >= 16 && len(chunk) >= headerSize+20 {
				ext := chunk[headerSize:]
				nameIdx := int32(binary.LittleEndian.Uint32(ext[4:8]))
				elemName := axmlLookupString(stringsPool, nameIdx)
				if elemName == "manifest" {
					attrStart := int(binary.LittleEndian.Uint16(ext[8:10]))
					attrSize := int(binary.LittleEndian.Uint16(ext[10:12]))
					attrCount := int(binary.LittleEndian.Uint16(ext[12:14]))
					if attrSize < 20 {
						attrSize = 20
					}
					attrsOffset := headerSize + attrStart
					for i := 0; i < attrCount; i++ {
						pos := attrsOffset + i*attrSize
						if pos+20 > len(chunk) {
							break
						}
						attr := chunk[pos : pos+20]
						attrNameIdx := int32(binary.LittleEndian.Uint32(attr[4:8]))
						rawValIdx := int32(binary.LittleEndian.Uint32(attr[8:12]))
						valType := attr[15]
						valData := binary.LittleEndian.Uint32(attr[16:20])

						attrName := axmlLookupString(stringsPool, attrNameIdx)
						var resID uint32
						if attrNameIdx >= 0 && int(attrNameIdx) < len(resIDs) {
							resID = resIDs[attrNameIdx]
						}

						switch {
						case resID == androidResVersionCode || attrName == "versionCode":
							if valType == axmlTypeIntDec || valType == axmlTypeIntHex {
								info.VersionCode = int(int32(valData))
							} else if s := axmlAttrString(stringsPool, rawValIdx, valType, valData); s != "" {
								if parsed, pErr := strconv.Atoi(strings.TrimSpace(s)); pErr == nil {
									info.VersionCode = parsed
								}
							}
						case resID == androidResVersionName || attrName == "versionName":
							if s := axmlAttrString(stringsPool, rawValIdx, valType, valData); s != "" {
								info.VersionName = strings.TrimSpace(s)
							}
						case attrName == "package":
							if s := axmlAttrString(stringsPool, rawValIdx, valType, valData); s != "" {
								info.PackageName = strings.TrimSpace(s)
							}
						}
					}
					if info.VersionCode > 0 || info.VersionName != "" || info.PackageName != "" {
						return info, nil
					}
				}
			}
		}
		offset += chunkSize
	}

	if info.VersionCode <= 0 && info.VersionName == "" {
		return nil, errors.New("未在 AndroidManifest.xml 中找到版本信息")
	}
	return info, nil
}

func axmlLookupString(pool []string, idx int32) string {
	if idx < 0 || int(idx) >= len(pool) {
		return ""
	}
	return pool[idx]
}

func axmlAttrString(pool []string, rawValIdx int32, valType byte, valData uint32) string {
	if rawValIdx >= 0 && int(rawValIdx) < len(pool) {
		return pool[rawValIdx]
	}
	if valType == axmlTypeString {
		return axmlLookupString(pool, int32(valData))
	}
	return ""
}

func parseAXMLStringPool(chunk []byte, headerSize int) ([]string, error) {
	if len(chunk) < 28 || headerSize < 28 || headerSize > len(chunk) {
		return nil, errors.New("invalid string pool header")
	}
	stringCount := int(binary.LittleEndian.Uint32(chunk[8:12]))
	flags := binary.LittleEndian.Uint32(chunk[16:20])
	stringsStart := int(binary.LittleEndian.Uint32(chunk[20:24]))
	isUTF8 := (flags & axmlFlagUTF8) != 0

	if stringCount < 0 || stringCount > 100000 || stringsStart > len(chunk) {
		return nil, errors.New("invalid string pool bounds")
	}
	offsetsEnd := headerSize + stringCount*4
	if offsetsEnd > len(chunk) {
		return nil, errors.New("truncated string pool offsets")
	}

	pool := make([]string, stringCount)
	for i := 0; i < stringCount; i++ {
		relOff := int(binary.LittleEndian.Uint32(chunk[headerSize+i*4 : headerSize+i*4+4]))
		pos := stringsStart + relOff
		if pos < stringsStart || pos >= len(chunk) {
			continue
		}
		if isUTF8 {
			// Skip UTF-16 length varint, then read UTF-8 byte length varint.
			_, n1 := readAXMLUTF8Len(chunk[pos:])
			pos += n1
			if pos >= len(chunk) {
				continue
			}
			byteLen, n2 := readAXMLUTF8Len(chunk[pos:])
			pos += n2
			if pos+byteLen > len(chunk) {
				byteLen = len(chunk) - pos
			}
			if byteLen > 0 {
				pool[i] = string(bytes.TrimRight(chunk[pos:pos+byteLen], "\x00"))
			}
		} else {
			charLen, n := readAXMLUTF16Len(chunk[pos:])
			pos += n
			byteLen := charLen * 2
			if pos+byteLen > len(chunk) {
				byteLen = ((len(chunk) - pos) / 2) * 2
			}
			if byteLen > 0 {
				u16 := make([]uint16, byteLen/2)
				for j := 0; j < len(u16); j++ {
					u16[j] = binary.LittleEndian.Uint16(chunk[pos+j*2 : pos+j*2+2])
				}
				pool[i] = string(utf16.Decode(u16))
			}
		}
	}
	return pool, nil
}

func readAXMLUTF8Len(b []byte) (int, int) {
	if len(b) == 0 {
		return 0, 0
	}
	if b[0]&0x80 == 0 {
		return int(b[0]), 1
	}
	if len(b) < 2 {
		return int(b[0] & 0x7f), 1
	}
	return (int(b[0]&0x7f) << 8) | int(b[1]), 2
}

func readAXMLUTF16Len(b []byte) (int, int) {
	if len(b) < 2 {
		return 0, len(b)
	}
	first := binary.LittleEndian.Uint16(b[0:2])
	if first&0x8000 == 0 {
		return int(first), 2
	}
	if len(b) < 4 {
		return int(first & 0x7fff), 2
	}
	second := binary.LittleEndian.Uint16(b[2:4])
	return (int(first&0x7fff) << 16) | int(second), 4
}

// compareAppSemver compares two dotted numeric version strings (e.g. "2.13.0" vs "2.13.1").
// Returns (cmp, true) where cmp is -1, 0, or 1; returns (0, false) if either is unparseable.
func compareAppSemver(a, b string) (int, bool) {
	pa, okA := parseAppSemverParts(a)
	pb, okB := parseAppSemverParts(b)
	if !okA || !okB {
		return 0, false
	}
	maxLen := len(pa)
	if len(pb) > maxLen {
		maxLen = len(pb)
	}
	for i := 0; i < maxLen; i++ {
		va, vb := 0, 0
		if i < len(pa) {
			va = pa[i]
		}
		if i < len(pb) {
			vb = pb[i]
		}
		if va < vb {
			return -1, true
		}
		if va > vb {
			return 1, true
		}
	}
	return 0, true
}

func parseAppSemverParts(raw string) ([]int, bool) {
	s := strings.TrimSpace(raw)
	s = strings.TrimPrefix(strings.TrimPrefix(s, "v"), "V")
	if idx := strings.IndexAny(s, "+-"); idx >= 0 {
		s = s[:idx]
	}
	if s == "" {
		return nil, false
	}
	tokens := strings.Split(s, ".")
	if len(tokens) < 2 || len(tokens) > 4 {
		return nil, false
	}
	out := make([]int, len(tokens))
	for i, tok := range tokens {
		v, err := strconv.Atoi(strings.TrimSpace(tok))
		if err != nil || v < 0 {
			return nil, false
		}
		out[i] = v
	}
	return out, true
}

// FormatManifestOverrideNote formats a human-friendly log message when the
// authoritative APK versionCode differs from the form input.
func FormatManifestOverrideNote(formCode, apkCode int) string {
	return fmt.Sprintf("已自动从 APK AndroidManifest.xml 校准版本码：%d → %d", formCode, apkCode)
}
