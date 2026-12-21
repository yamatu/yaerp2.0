package service

import (
	"crypto/rand"
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"regexp"
	"strings"
	"unicode"

	"yaerp/internal/model"
)

const (
	orderSKURandomAlphabet = "abcdefghjkmnpqrstuvwxyz23456789"
	orderSKURandomLen      = 6
	orderSKUMaxParts       = 3
	orderSKUMaxBaseRunes   = 96
)

var (
	// Strips verbose distributor/marketplace condition suffixes like
	// "-Schneider Never Used Surplus", "- Proface - Sealed Surplus", "-Sealed", "-Used"
	orderSKUBrandConditionSuffix = regexp.MustCompile(`(?i)[\s\-–—]+(?:schneider|siemens|proface|pro-face|fanuc|abb|mitsubishi|omron|festo|yaskawa|allen[- ]?bradley|rockwell|honeywell|beckhoff|keyence|lenze|keba|bosch|rexroth|sew|danfoss|delta|fuji|panasonic|smc|sick|ifm|pilz|balluff|turck|wago|phoenix(?:\s+contact)?)[\s\-–—]+(?:never[\s-]+used|new|used|sealed|surplus|refurbished|open[\s-]+box|in[\s-]+box).*$`)
	orderSKUExtraConditionSuffix = regexp.MustCompile(`(?i)[\s\-–—]+(?:factory[\s-]+sealed|new[\s-]+sealed|never[\s-]+used[\s-]+surplus|sealed[\s-]+surplus|never[\s-]+used|sealed|surplus|used|refurbished|open[\s-]+box|new[\s-]+in[\s-]+box)(?:[\s\-–—]+(?:surplus|sealed|used|box|original))*$`)
	orderSKUUnsafeCharsRegex     = regexp.MustCompile(`[/\\:*?"<>|\r\n\t]+`)
	orderSKUMultiDashRegex       = regexp.MustCompile(`-{2,}`)
	orderSKUSpacesRegex          = regexp.MustCompile(`\s+`)
)

// GalleryOrderSKUSyncSample reports a single renamed image in batch sync output.
type GalleryOrderSKUSyncSample struct {
	AttachmentID int64    `json:"attachment_id"`
	OrderNo      string   `json:"order_no"`
	SKUs         []string `json:"skus"`
	OldFilename  string   `json:"old_filename"`
	NewFilename  string   `json:"new_filename"`
}

// GalleryOrderSKUSyncResult summarizes a batch order-SKU gallery naming sync.
type GalleryOrderSKUSyncResult struct {
	TotalScanned        int                         `json:"total_scanned"`
	RenamedCount        int                         `json:"renamed_count"`
	AddedToGalleryCount int                         `json:"added_to_gallery_count"`
	SkippedCount        int                         `json:"skipped_count"`
	Samples             []GalleryOrderSKUSyncSample `json:"samples"`
}

// cleanSKUForFilename turns a raw order SKU (which may carry distributor
// suffixes like "140NOE77100-Schneider Never Used Surplus" or unsafe chars)
// into a crisp, search-friendly filename token like "140NOE77100".
func cleanSKUForFilename(raw string) string {
	s := strings.TrimSpace(raw)
	// Strip brand + condition suffixes first (e.g. "-Schneider Never Used Surplus",
	// "- Proface - Sealed Surplus") before generic condition trimming.
	s = strings.TrimSpace(orderSKUBrandConditionSuffix.ReplaceAllString(s, ""))
	s = importedPartNumber(s)
	s = strings.TrimSpace(orderSKUExtraConditionSuffix.ReplaceAllString(s, ""))
	// Drop placeholder non-SKU product labels created by generic imports
	if s == "" || strings.HasPrefix(s, "整单货款") || strings.HasPrefix(s, "历史成交商品") {
		return ""
	}
	s = orderSKUUnsafeCharsRegex.ReplaceAllString(s, "-")
	s = orderSKUSpacesRegex.ReplaceAllString(s, "-")
	s = orderSKUMultiDashRegex.ReplaceAllString(s, "-")
	s = strings.Trim(s, "-_. ")
	runes := []rune(s)
	if len(runes) > 48 {
		s = strings.Trim(string(runes[:48]), "-_. ")
	}
	return s
}

func collectCleanOrderSKUs(rawSKUs []string) []string {
	seen := make(map[string]struct{}, len(rawSKUs))
	out := make([]string, 0, orderSKUMaxParts)
	for _, raw := range rawSKUs {
		clean := cleanSKUForFilename(raw)
		if clean == "" {
			continue
		}
		key := CompactSKU(clean)
		if key == "" {
			key = strings.ToUpper(clean)
		}
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, clean)
		if len(out) >= orderSKUMaxParts {
			break
		}
	}
	return out
}

func generateOrderSKURandomSuffix(length int) string {
	if length <= 0 {
		length = orderSKURandomLen
	}
	buf := make([]byte, length)
	if _, err := rand.Read(buf); err != nil {
		// Fallback deterministic-safe entropy shouldn't happen, but guard anyway.
		for i := range buf {
			buf[i] = byte(i * 37)
		}
	}
	out := make([]byte, length)
	alphabetLen := len(orderSKURandomAlphabet)
	for i, b := range buf {
		out[i] = orderSKURandomAlphabet[int(b)%alphabetLen]
	}
	return string(out)
}

func normalizeImageExtension(originalFilename, mimeType string) string {
	ext := strings.ToLower(strings.TrimSpace(filepath.Ext(strings.TrimSpace(originalFilename))))
	switch ext {
	case ".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".avif":
		if ext == ".jpeg" {
			return ".jpg"
		}
		return ext
	}
	base := strings.ToLower(strings.TrimSpace(strings.SplitN(mimeType, ";", 2)[0]))
	switch base {
	case "image/png":
		return ".png"
	case "image/webp":
		return ".webp"
	case "image/gif":
		return ".gif"
	case "image/bmp":
		return ".bmp"
	case "image/avif":
		return ".avif"
	default:
		return ".jpg"
	}
}

// buildOrderSKUFilename generates "<SKU>_<6-char-random>.<ext>" (or
// "<SKU1>+<SKU2>_<6-char-random>.<ext>" for multi-SKU order-level photos).
// Returns "" if no valid SKU is available.
func buildOrderSKUFilename(rawSKUs []string, originalFilename, mimeType string) string {
	cleanSKUs := collectCleanOrderSKUs(rawSKUs)
	if len(cleanSKUs) == 0 {
		return ""
	}
	base := strings.Join(cleanSKUs, "+")
	runes := []rune(base)
	if len(runes) > orderSKUMaxBaseRunes {
		base = strings.Trim(string(runes[:orderSKUMaxBaseRunes]), "-_+.")
	}
	if base == "" {
		return ""
	}
	ext := normalizeImageExtension(originalFilename, mimeType)
	return fmt.Sprintf("%s_%s%s", base, generateOrderSKURandomSuffix(orderSKURandomLen), ext)
}

// filenameAlreadyMatchesOrderSKUs returns true when filename already begins
// with the cleaned SKU prefix followed by an underscore suffix (e.g.
// "CPV10-GE-MP-8_k7m2p9.jpg"), making repeated syncs idempotent.
func filenameAlreadyMatchesOrderSKUs(filename string, rawSKUs []string) bool {
	cleanSKUs := collectCleanOrderSKUs(rawSKUs)
	if len(cleanSKUs) == 0 {
		return true
	}
	trimmed := strings.TrimSpace(filename)
	ext := filepath.Ext(trimmed)
	stem := strings.TrimSuffix(trimmed, ext)
	idx := strings.LastIndex(stem, "_")
	if idx <= 0 {
		return false
	}
	prefix := stem[:idx]
	suffix := stem[idx+1:]
	// Require a short alphanumeric random suffix (4..10 chars)
	if len(suffix) < 4 || len(suffix) > 10 {
		return false
	}
	for _, r := range suffix {
		if !unicode.IsLetter(r) && !unicode.IsDigit(r) {
			return false
		}
	}
	expected := strings.Join(cleanSKUs, "+")
	if runes := []rune(expected); len(runes) > orderSKUMaxBaseRunes {
		expected = strings.Trim(string(runes[:orderSKUMaxBaseRunes]), "-_+.")
	}
	return CompactSKU(prefix) != "" && CompactSKU(prefix) == CompactSKU(expected)
}

func extractSKUsFromOrderItems(items []model.TradeOrderItem, targetItemID *int64) []string {
	raw := make([]string, 0, len(items))
	if targetItemID != nil && *targetItemID > 0 {
		for _, it := range items {
			if it.ID == *targetItemID {
				if lbl := firstNonEmptyTrade(it.SKU, it.ProductName); lbl != "" {
					raw = append(raw, lbl)
				}
				break
			}
		}
	}
	if len(raw) == 0 {
		for _, it := range items {
			if tradeItemUnavailable(&it) || tradeItemDeclined(&it) {
				continue
			}
			if lbl := firstNonEmptyTrade(it.SKU, it.ProductName); lbl != "" {
				raw = append(raw, lbl)
			}
		}
	}
	if len(raw) == 0 {
		for _, it := range items {
			if lbl := firstNonEmptyTrade(it.SKU, it.ProductName); lbl != "" {
				raw = append(raw, lbl)
			}
		}
	}
	return collectCleanOrderSKUs(raw)
}

// ensureOrderGalleryDirectory returns (creating if needed) the order's private
// gallery directory and guarantees the order owner has view access to it.
func (s *TradeService) ensureOrderGalleryDirectory(order *model.TradeOrder, actorID int64) (*int64, error) {
	if order == nil || s.uploadSvc == nil {
		return nil, nil
	}
	grantOwnerViewer := s.OwnerVisibility().Inspection
	if order.InspectionGalleryDirectoryID != nil && *order.InspectionGalleryDirectoryID > 0 {
		if grantOwnerViewer && order.OwnerID > 0 && order.OwnerID != actorID {
			_ = s.uploadSvc.EnsureGalleryDirectoryViewer(*order.InspectionGalleryDirectoryID, order.OwnerID)
		}
		return order.InspectionGalleryDirectoryID, nil
	}
	visibility := "private"
	dirOwner := actorID
	if dirOwner <= 0 {
		dirOwner = order.OwnerID
	}
	directory, err := s.uploadSvc.CreateGalleryDirectory(dirOwner, "订单图片 - "+order.OrderNo, nil, &visibility)
	if err != nil {
		return nil, err
	}
	if grantOwnerViewer && order.OwnerID > 0 && order.OwnerID != dirOwner {
		_ = s.uploadSvc.EnsureGalleryDirectoryViewer(directory.ID, order.OwnerID)
	}
	if err := s.repo.SetInspectionGalleryDirectory(order.ID, directory.ID); err != nil {
		return nil, err
	}
	order.InspectionGalleryDirectoryID = &directory.ID
	return &directory.ID, nil
}

// renameAttachmentWithOrderSKUs renames attachmentID to "<SKU>_<random>.<ext>"
// (unless it already carries that SKU prefix and force is false) and refreshes
// the gallery SKU search index immediately.
func (s *TradeService) renameAttachmentWithOrderSKUs(attachmentID int64, rawSKUs []string, force bool) (string, string, bool, error) {
	if s.uploadSvc == nil || attachmentID <= 0 {
		return "", "", false, nil
	}
	cleanSKUs := collectCleanOrderSKUs(rawSKUs)
	if len(cleanSKUs) == 0 {
		return "", "", false, nil
	}
	att, err := s.uploadSvc.GetAttachment(attachmentID)
	if err != nil {
		return "", "", false, err
	}
	oldName := att.Filename
	if !force && filenameAlreadyMatchesOrderSKUs(oldName, cleanSKUs) {
		s.uploadSvc.SeedOrderSKUIndex(attachmentID, cleanSKUs, oldName)
		return oldName, oldName, false, nil
	}
	newName := buildOrderSKUFilename(cleanSKUs, att.Filename, att.MimeType)
	if newName == "" || newName == oldName {
		return oldName, oldName, false, nil
	}
	if _, err := s.uploadSvc.RenameAttachment(attachmentID, newName); err != nil {
		return oldName, oldName, false, err
	}
	s.uploadSvc.SeedOrderSKUIndex(attachmentID, cleanSKUs, newName)
	return oldName, newName, true, nil
}

// SyncOrderImageSKUNames scans all active orders the user is authorized to
// manage, registers any un-indexed order product images into the order's
// gallery directory, and renames order-linked photos to "<SKU>_<random>.<ext>"
// so searching any part number in the Gallery finds them instantly.
func (s *TradeService) SyncOrderImageSKUNames(userID int64, force bool) (*GalleryOrderSKUSyncResult, error) {
	if s.uploadSvc == nil {
		return nil, fmt.Errorf("图库服务未启用")
	}
	if err := s.requireTradeAdmin(userID, "只有管理员可以批量同步订单图片型号"); err != nil {
		return nil, err
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	bindings, err := s.repo.ListOrderImageSKUBindings(userID, access.profile.CanViewAllOrders)
	if err != nil {
		return nil, err
	}
	result := &GalleryOrderSKUSyncResult{
		Samples: make([]GalleryOrderSKUSyncSample, 0, 20),
	}
	orderCache := make(map[int64]*model.TradeOrder)
	orderItemsCache := make(map[int64][]model.TradeOrderItem)
	processedAttachments := make(map[int64]bool, len(bindings))

	for _, b := range bindings {
		if b.AttachmentID <= 0 || processedAttachments[b.AttachmentID] {
			continue
		}
		processedAttachments[b.AttachmentID] = true
		result.TotalScanned++

		order, ok := orderCache[b.OrderID]
		if !ok {
			loaded, oErr := s.repo.GetOrder(b.OrderID, userID, true)
			if oErr != nil {
				if errors.Is(oErr, sql.ErrNoRows) {
					continue
				}
				return nil, oErr
			}
			order = loaded
			orderCache[b.OrderID] = order
		}
		items, ok := orderItemsCache[b.OrderID]
		if !ok {
			loadedItems, iErr := s.repo.ListOrderItems(b.OrderID)
			if iErr != nil {
				return nil, iErr
			}
			items = loadedItems
			orderItemsCache[b.OrderID] = items
		}

		// Ensure the image is registered in the order's gallery directory so it
		// shows up in Gallery search!
		if !b.InGallery {
			dirID, dirErr := s.ensureOrderGalleryDirectory(order, userID)
			if dirErr == nil && dirID != nil {
				savedBy := b.UploadedBy
				if savedBy <= 0 {
					savedBy = order.OwnerID
				}
				if savedBy <= 0 {
					savedBy = userID
				}
				if _, _, saveErr := s.uploadSvc.SaveOrderImageToGallery(b.AttachmentID, dirID, savedBy); saveErr == nil {
					result.AddedToGalleryCount++
				}
			}
		}

		skus := extractSKUsFromOrderItems(items, b.OrderItemID)
		if len(skus) == 0 {
			result.SkippedCount++
			continue
		}
		oldName, newName, changed, renErr := s.renameAttachmentWithOrderSKUs(b.AttachmentID, skus, force)
		if renErr != nil {
			result.SkippedCount++
			continue
		}
		if changed {
			result.RenamedCount++
			if len(result.Samples) < 20 {
				result.Samples = append(result.Samples, GalleryOrderSKUSyncSample{
					AttachmentID: b.AttachmentID,
					OrderNo:      order.OrderNo,
					SKUs:         skus,
					OldFilename:  oldName,
					NewFilename:  newName,
				})
			}
		} else {
			result.SkippedCount++
		}
	}

	return result, nil
}
