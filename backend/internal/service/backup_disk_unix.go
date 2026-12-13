//go:build !windows

package service

import "syscall"

func queryDiskSpace(path string) (freeBytes uint64, totalBytes uint64) {
	var stat syscall.Statfs_t
	if err := syscall.Statfs(path, &stat); err != nil {
		return 0, 0
	}
	bsize := uint64(stat.Bsize)
	return stat.Bavail * bsize, stat.Blocks * bsize
}
