//go:build windows

package service

import (
	"path/filepath"

	"golang.org/x/sys/windows"
)

func queryDiskSpace(path string) (freeBytes uint64, totalBytes uint64) {
	abs, err := filepath.Abs(path)
	if err != nil {
		abs = path
	}
	ptr, err := windows.UTF16PtrFromString(abs)
	if err != nil {
		return 0, 0
	}
	var avail, total, free uint64
	if err := windows.GetDiskFreeSpaceEx(ptr, &avail, &total, &free); err != nil {
		return 0, 0
	}
	return avail, total
}
