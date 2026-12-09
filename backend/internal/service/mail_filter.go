package service

import "strings"

func normalizeMailFilter(raw string) string {
	filter := strings.ToLower(strings.TrimSpace(raw))
	switch filter {
	case "", "all", "unread", "starred", "attachment", "contacts":
		return filter
	default:
		return "all"
	}
}
