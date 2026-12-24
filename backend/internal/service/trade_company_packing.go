package service

import (
	"encoding/base64"
	"fmt"
	"math"
	"mime/multipart"
	"regexp"
	"strings"
	"time"

	"yaerp/internal/model"
)

const (
	companyPackingConditionTerms = `(?:factory[\s-]*sealed|new[\s-]*sealed|sealed[\s-]*surplus|never[\s-]*used[\s-]*surplus|never[\s-]*used|new[\s-]*surplus|used[\s-]*surplus|new[\s-]*in[\s-]*box|open[\s-]*box|no[\s-]*box|in[\s-]*box|brand[\s-]*new|refurbished|remanufactured|reconditioned|sealed|surplus|used)`
	companyPackingBrandTerms     = `(?:siemens|schneider(?:\s+electric)?|abb|omron|mitsubishi(?:\s+electric)?|yaskawa|delta|festo|beckhoff|pro[\s-]*face|proface|phoenix\s+contact|sick|rexroth|bosch\s+rexroth|kollmorgen|ifm|b&r|fanuc|allen[\s-]*bradley|rockwell|danfoss|keyence|panasonic|fuji(?:\s+electric)?|lenze|sew|pilz|turck|pepperl\+fuchs|balluff|smc|parker|eaton|honeywell|emerson|ge\s+fanuc|weidmuller|wago|moxa|hirschmann|endress\+hauser|kuka|staubli|banner|autonics|mean\s*well)`
)

var (
	labelHasConditionRE      = regexp.MustCompile(`(?i)(?:^|[\s_*/(（【\[–—,-])` + companyPackingConditionTerms + `(?:$|[\s_*/)）)】\]–—,-])`)
	labelTrailingConditionRE = regexp.MustCompile(`(?i)[\s_*/(（【\[–—,-]+` + companyPackingConditionTerms + `[*）)】\]\s.,-]*$`)
	labelInlineConditionRE   = regexp.MustCompile(`(?i)(^|[\s_*/(（【\[–—,-])` + companyPackingConditionTerms + `($|[\s_*/)）)】\]–—,-])`)
	labelBrandSuffixRE       = regexp.MustCompile(`(?i)[\s_*/(（【\[–—,-]+` + companyPackingBrandTerms + `[\s_*/)）)】\]–—,-]*$`)
	labelBrandPrefixRE       = regexp.MustCompile(`(?i)^` + companyPackingBrandTerms + `[\s_*/(（【\[–—,-]+`)
	labelEdgePunctRE         = regexp.MustCompile(`^[\s–—_,|/-]+|[\s–—_,|/-]+$`)
	labelMultiSpaceRE        = regexp.MustCompile(`\s{2,}`)
	labelDigitRE             = regexp.MustCompile(`\d`)
	labelSKUTokenRE          = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._/#+:-]*$`)
	companyPackingHexColorRE = regexp.MustCompile(`^#[0-9A-Fa-f]{6}$`)
	companyPackingSlugRE     = regexp.MustCompile(`[^a-zA-Z0-9_-]+`)
)

func trimLabelEdgePunct(s string) string {
	return strings.TrimSpace(labelEdgePunctRE.ReplaceAllString(strings.TrimSpace(s), ""))
}

func hasConditionNoise(value string) bool {
	return labelHasConditionRE.MatchString(strings.TrimSpace(value))
}

func isLikelyLabelSKUToken(token string, minLen int) bool {
	return len(token) >= minLen &&
		labelDigitRE.MatchString(token) &&
		labelSKUTokenRE.MatchString(token) &&
		!labelBrandSuffixRE.MatchString(" "+token)
}

// cleanLabelPartNumber mirrors frontend labelPartNumber(): when a SKU/title
// carries condition noise such as Sealed, Never Used, Surplus, or Used, it
// strips condition tags, brand names, and descriptive text so only the pure
// product SKU remains. Strings without condition markers are returned untouched.
func cleanLabelPartNumber(value string) string {
	original := strings.TrimSpace(value)
	if original == "" || !hasConditionNoise(original) {
		return original
	}

	cleaned := original
	// 1. Repeatedly strip trailing condition suffixes.
	for i := 0; i < 6; i++ {
		next := trimLabelEdgePunct(labelTrailingConditionRE.ReplaceAllString(cleaned, ""))
		if next == cleaned {
			break
		}
		cleaned = next
	}

	// 2. Strip trailing or leading brand names left behind after stripping conditions.
	for i := 0; i < 4; i++ {
		next := trimLabelEdgePunct(labelBrandSuffixRE.ReplaceAllString(cleaned, ""))
		if next == "" {
			break
		}
		withoutPrefix := trimLabelEdgePunct(labelBrandPrefixRE.ReplaceAllString(next, ""))
		if withoutPrefix != "" && labelDigitRE.MatchString(withoutPrefix) {
			next = withoutPrefix
		}
		if next == cleaned {
			break
		}
		cleaned = next
	}

	// 3. Remove any remaining inline/leading condition words.
	for i := 0; i < 4 && hasConditionNoise(cleaned); i++ {
		next := labelInlineConditionRE.ReplaceAllString(cleaned, "$1 $2")
		next = trimLabelEdgePunct(labelMultiSpaceRE.ReplaceAllString(next, " "))
		if next == cleaned {
			break
		}
		cleaned = next
	}
	for i := 0; i < 3; i++ {
		next := trimLabelEdgePunct(labelBrandSuffixRE.ReplaceAllString(cleaned, ""))
		if next == "" {
			break
		}
		withoutPrefix := trimLabelEdgePunct(labelBrandPrefixRE.ReplaceAllString(next, ""))
		if withoutPrefix != "" && labelDigitRE.MatchString(withoutPrefix) {
			next = withoutPrefix
		}
		if next == cleaned {
			break
		}
		cleaned = next
	}

	// 4. Extract pure SKU token when a full title remains (allowing 2-part spaced SKUs).
	if strings.ContainsAny(cleaned, " \t\r\n") {
		rawTokens := strings.Fields(cleaned)
		tokens := make([]string, 0, len(rawTokens))
		for _, tok := range rawTokens {
			if t := trimLabelEdgePunct(tok); t != "" {
				tokens = append(tokens, t)
			}
		}
		idx := -1
		if len(tokens) > 0 && isLikelyLabelSKUToken(tokens[0], 3) {
			idx = 0
		} else {
			for i, tok := range tokens {
				if isLikelyLabelSKUToken(tok, 4) {
					idx = i
					break
				}
			}
			if idx < 0 {
				for i, tok := range tokens {
					if isLikelyLabelSKUToken(tok, 3) {
						idx = i
						break
					}
				}
			}
		}
		if idx >= 0 {
			first := tokens[idx]
			if idx+1 < len(tokens) && isLikelyLabelSKUToken(tokens[idx+1], 4) {
				cleaned = first + " " + tokens[idx+1]
			} else {
				cleaned = first
			}
		}
	}

	cleaned = trimLabelEdgePunct(cleaned)
	if cleaned == "" {
		return original
	}
	return cleaned
}

func defaultCompanyPackingListProfiles(pi model.TradePIProfile) []model.TradeCompanyPackingListProfile {
	companyName := firstNonEmptyTrade(strings.TrimSpace(pi.CompanyName), "Company Packing List")
	address := strings.TrimSpace(pi.Address)
	phone := strings.TrimSpace(pi.Phone)
	email := strings.TrimSpace(pi.Email)
	footer := fmt.Sprintf("Thank you for choosing %s!", companyName)
	contactParts := nonEmptyOrdoroParts(phone, email)
	if len(contactParts) > 0 {
		footer += "\nFor customer support please contact " + strings.Join(contactParts, " or ") + "."
	}
	return []model.TradeCompanyPackingListProfile{
		{
			ID:                    "company-ordoro-style",
			Name:                  "公司标准装箱单（仿 Ordoro 双联）",
			IsDefault:             true,
			Layout:                model.CompanyPackingLayoutLetter2Up,
			AccentColor:           "#0F172A",
			DocumentTitle:         "PACKING LIST",
			CompanyName:           companyName,
			CompanySubtitle:       "Industrial Automation & Spare Parts",
			ShipFromAddress:       address,
			Phone:                 phone,
			Email:                 email,
			Website:               "",
			DefaultShippingMethod: "Express Shipping (DHL / FedEx / UPS)",
			HeaderNote:            "",
			NotesLabel:            "Customer Notes",
			FooterText:            footer,
			ShowBarcode:           true,
			ShowTrayNumber:        true,
			ShowShipFrom:          true,
			ShowShipTo:            true,
			ShowShippingMethod:    true,
			ShowItemDescription:   true,
			CleanSKU:              true,
			ShowUnit:              false,
			ShowPrices:            false,
			ShowCartonSummary:     true,
			ShowOrderNotes:        true,
			ShowSignatureLine:     false,
		},
		{
			ID:                    "company-a4-formal",
			Name:                  "公司正式 A4 装箱单（含箱规签核）",
			IsDefault:             false,
			Layout:                model.CompanyPackingLayoutA4Standard,
			AccentColor:           "#1E3A8A",
			DocumentTitle:         "PACKING LIST",
			CompanyName:           companyName,
			CompanySubtitle:       "Industrial Automation & Spare Parts",
			ShipFromAddress:       address,
			Phone:                 phone,
			Email:                 email,
			Website:               "",
			DefaultShippingMethod: "International Express / Air Freight",
			HeaderNote:            "MADE IN CHINA",
			NotesLabel:            "Order Notes",
			FooterText:            footer,
			ShowBarcode:           true,
			ShowTrayNumber:        false,
			ShowShipFrom:          true,
			ShowShipTo:            true,
			ShowShippingMethod:    true,
			ShowItemDescription:   true,
			CleanSKU:              true,
			ShowUnit:              true,
			ShowPrices:            false,
			ShowCartonSummary:     true,
			ShowOrderNotes:        true,
			ShowSignatureLine:     true,
		},
		{
			ID:                    "company-thermal-4x6",
			Name:                  "热敏 4×6 装箱贴纸",
			IsDefault:             false,
			Layout:                model.CompanyPackingLayoutThermal4x6,
			AccentColor:           "#0F172A",
			DocumentTitle:         "PACKING LIST",
			CompanyName:           companyName,
			CompanySubtitle:       "",
			ShipFromAddress:       address,
			Phone:                 phone,
			Email:                 email,
			Website:               "",
			DefaultShippingMethod: "Express Shipping",
			HeaderNote:            "",
			NotesLabel:            "Notes",
			FooterText:            footer,
			ShowBarcode:           true,
			ShowTrayNumber:        true,
			ShowShipFrom:          true,
			ShowShipTo:            true,
			ShowShippingMethod:    true,
			ShowItemDescription:   false,
			CleanSKU:              true,
			ShowUnit:              false,
			ShowPrices:            false,
			ShowCartonSummary:     true,
			ShowOrderNotes:        false,
			ShowSignatureLine:     false,
		},
	}
}

func normalizeCompanyPackingLayout(layout string) string {
	switch strings.TrimSpace(layout) {
	case model.CompanyPackingLayoutA4Standard:
		return model.CompanyPackingLayoutA4Standard
	case model.CompanyPackingLayoutThermal4x6:
		return model.CompanyPackingLayoutThermal4x6
	default:
		return model.CompanyPackingLayoutLetter2Up
	}
}

func normalizeCompanyPackingProfiles(input []model.TradeCompanyPackingListProfile, fallbackCompany string) ([]model.TradeCompanyPackingListProfile, error) {
	if len(input) == 0 {
		return nil, fmt.Errorf("至少保留一个公司装箱单模板")
	}
	if len(input) > 20 {
		return nil, fmt.Errorf("公司装箱单模板数量不能超过 20 个")
	}
	seenIDs := make(map[string]bool, len(input))
	out := make([]model.TradeCompanyPackingListProfile, 0, len(input))
	defaultIdx := -1
	for i, raw := range input {
		p := raw
		p.Name = strings.TrimSpace(p.Name)
		if p.Name == "" {
			return nil, fmt.Errorf("第 %d 个装箱单模板名称不能为空", i+1)
		}
		if len([]rune(p.Name)) > 60 {
			p.Name = string([]rune(p.Name)[:60])
		}
		id := strings.TrimSpace(companyPackingSlugRE.ReplaceAllString(strings.ToLower(strings.TrimSpace(p.ID)), "-"))
		id = strings.Trim(id, "-_")
		if id == "" || seenIDs[id] {
			id = fmt.Sprintf("profile-%d-%d", time.Now().Unix(), i+1)
		}
		seenIDs[id] = true
		p.ID = id
		p.Layout = normalizeCompanyPackingLayout(p.Layout)
		p.AccentColor = strings.TrimSpace(p.AccentColor)
		if !companyPackingHexColorRE.MatchString(p.AccentColor) {
			p.AccentColor = "#0F172A"
		}
		p.DocumentTitle = firstNonEmptyTrade(strings.TrimSpace(p.DocumentTitle), "PACKING LIST")
		p.CompanyName = firstNonEmptyTrade(strings.TrimSpace(p.CompanyName), strings.TrimSpace(fallbackCompany))
		p.CompanySubtitle = strings.TrimSpace(p.CompanySubtitle)
		p.ShipFromAddress = strings.TrimSpace(p.ShipFromAddress)
		p.Phone = strings.TrimSpace(p.Phone)
		p.Email = strings.TrimSpace(p.Email)
		p.Website = strings.TrimSpace(p.Website)
		p.DefaultShippingMethod = strings.TrimSpace(p.DefaultShippingMethod)
		p.HeaderNote = strings.TrimSpace(p.HeaderNote)
		p.NotesLabel = firstNonEmptyTrade(strings.TrimSpace(p.NotesLabel), "Notes")
		p.FooterText = strings.TrimSpace(p.FooterText)
		p.LogoURL = ""
		if p.LogoAttachmentID != nil && *p.LogoAttachmentID <= 0 {
			p.LogoAttachmentID = nil
		}
		if p.IsDefault && defaultIdx == -1 {
			defaultIdx = len(out)
		} else {
			p.IsDefault = false
		}
		out = append(out, p)
	}
	if defaultIdx == -1 && len(out) > 0 {
		out[0].IsDefault = true
	}
	return out, nil
}

func (s *TradeService) hydrateCompanyPackingProfiles(profiles []model.TradeCompanyPackingListProfile) {
	for i := range profiles {
		profiles[i].LogoURL = ""
		if profiles[i].LogoAttachmentID != nil && *profiles[i].LogoAttachmentID > 0 {
			if url, err := s.uploadSvc.GetFileURL(*profiles[i].LogoAttachmentID); err == nil {
				profiles[i].LogoURL = url
			}
		}
	}
}

func (s *TradeService) loadCompanyPackingProfiles() ([]model.TradeCompanyPackingListProfile, error) {
	stored, err := s.repo.GetCompanyPackingLists()
	if err != nil {
		return nil, err
	}
	if len(stored) > 0 {
		s.hydrateCompanyPackingProfiles(stored)
		return stored, nil
	}
	settings, err := s.repo.GetSettings()
	if err != nil {
		return nil, err
	}
	defaults := defaultCompanyPackingListProfiles(settings.PIProfile)
	return defaults, nil
}

func (s *TradeService) GetCompanyPackingLists(userID int64, realActorID ...int64) (*model.TradeCompanyPackingListConfig, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	admin, err := s.isAdmin(userID)
	if err != nil {
		return nil, err
	}
	if !admin && len(realActorID) > 0 && realActorID[0] > 0 && realActorID[0] != userID {
		if realAdmin, rErr := s.isAdmin(realActorID[0]); rErr == nil && realAdmin {
			admin = true
		}
	}
	profiles, err := s.loadCompanyPackingProfiles()
	if err != nil {
		return nil, err
	}
	return &model.TradeCompanyPackingListConfig{
		CanManage:     admin,
		CanViewPrices: access.profile.CanViewCustomerPricing,
		Profiles:      profiles,
	}, nil
}

func (s *TradeService) SaveCompanyPackingLists(actorID int64, request *model.UpdateTradeCompanyPackingListsRequest) (*model.TradeCompanyPackingListConfig, error) {
	if err := s.requireTradeAdmin(actorID, "只有管理员可以修改公司装箱单配置"); err != nil {
		return nil, err
	}
	if request == nil || len(request.Profiles) == 0 {
		return nil, fmt.Errorf("请至少提供一个公司装箱单模板")
	}
	settings, err := s.repo.GetSettings()
	if err != nil {
		return nil, err
	}
	profiles, err := normalizeCompanyPackingProfiles(request.Profiles, settings.PIProfile.CompanyName)
	if err != nil {
		return nil, err
	}
	// Validate every referenced logo attachment is a safe raster image.
	for i := range profiles {
		if profiles[i].LogoAttachmentID == nil {
			continue
		}
		att, attErr := s.uploadSvc.GetAttachment(*profiles[i].LogoAttachmentID)
		if attErr != nil {
			return nil, fmt.Errorf("模板「%s」的 Logo 图片不存在", profiles[i].Name)
		}
		mimeType := strings.ToLower(strings.TrimSpace(strings.Split(att.MimeType, ";")[0]))
		if !isSafeRasterImageMime(mimeType) {
			return nil, fmt.Errorf("公司装箱单 Logo 仅支持 PNG / JPEG / WebP / GIF 图片")
		}
		if att.Size > 5<<20 {
			return nil, fmt.Errorf("公司装箱单 Logo 图片不能超过 5MB")
		}
	}
	previous, _ := s.repo.GetCompanyPackingLists()
	if err := s.repo.SaveCompanyPackingLists(actorID, profiles); err != nil {
		return nil, err
	}
	// Clean up logo attachments no longer referenced by any profile.
	referenced := make(map[int64]bool, len(profiles))
	for i := range profiles {
		if profiles[i].LogoAttachmentID != nil {
			referenced[*profiles[i].LogoAttachmentID] = true
		}
	}
	for i := range previous {
		if previous[i].LogoAttachmentID != nil && !referenced[*previous[i].LogoAttachmentID] {
			_ = s.uploadSvc.DeleteFile(*previous[i].LogoAttachmentID)
		}
	}
	s.hydrateCompanyPackingProfiles(profiles)
	return &model.TradeCompanyPackingListConfig{
		CanManage:     true,
		CanViewPrices: true,
		Profiles:      profiles,
	}, nil
}

func (s *TradeService) UploadCompanyPackingListLogo(actorID int64, file multipart.File, header *multipart.FileHeader) (*model.TradeCompanyPackingListLogoResult, error) {
	if err := s.requireTradeAdmin(actorID, "只有管理员可以上传公司装箱单 Logo"); err != nil {
		return nil, err
	}
	if file == nil || header == nil {
		return nil, fmt.Errorf("请选择要上传的公司 Logo 图片")
	}
	if header.Size <= 0 {
		return nil, fmt.Errorf("Logo 图片不能为空")
	}
	if header.Size > 5<<20 {
		return nil, fmt.Errorf("公司 Logo 图片不能超过 5MB")
	}
	attachment, err := s.uploadSvc.Upload(file, header, actorID)
	if err != nil {
		return nil, err
	}
	mimeType := strings.ToLower(strings.TrimSpace(strings.Split(attachment.MimeType, ";")[0]))
	if !isSafeRasterImageMime(mimeType) {
		_ = s.uploadSvc.DeleteFile(attachment.ID)
		return nil, fmt.Errorf("公司 Logo 仅支持 PNG / JPEG / WebP / GIF 格式")
	}
	url, _ := s.uploadSvc.GetFileURL(attachment.ID)
	return &model.TradeCompanyPackingListLogoResult{
		AttachmentID: attachment.ID,
		URL:          url,
	}, nil
}

func selectCompanyPackingProfile(profiles []model.TradeCompanyPackingListProfile, profileID string) model.TradeCompanyPackingListProfile {
	targetID := strings.TrimSpace(profileID)
	if targetID != "" {
		for _, p := range profiles {
			if p.ID == targetID {
				return p
			}
		}
	}
	for _, p := range profiles {
		if p.IsDefault {
			return p
		}
	}
	if len(profiles) > 0 {
		return profiles[0]
	}
	return defaultCompanyPackingListProfiles(model.TradePIProfile{})[0]
}

func applyCompanyPackingOptions(profile model.TradeCompanyPackingListProfile, opts *model.TradeCompanyPackingListRenderOptions, canViewPricing bool) model.TradeCompanyPackingListProfile {
	if opts != nil {
		if strings.TrimSpace(opts.Layout) != "" {
			profile.Layout = normalizeCompanyPackingLayout(opts.Layout)
		}
		if opts.ShowPrices != nil {
			profile.ShowPrices = *opts.ShowPrices
		}
		if opts.CleanSKU != nil {
			profile.CleanSKU = *opts.CleanSKU
		}
		if opts.ShowItemDescription != nil {
			profile.ShowItemDescription = *opts.ShowItemDescription
		}
		if opts.ShowCartonSummary != nil {
			profile.ShowCartonSummary = *opts.ShowCartonSummary
		}
		if opts.ShowBarcode != nil {
			profile.ShowBarcode = *opts.ShowBarcode
		}
	}
	// Hard RBAC boundary: never leak selling prices to roles without customer pricing permission.
	if !canViewPricing {
		profile.ShowPrices = false
	}
	return profile
}

func (s *TradeService) loadCompanyPackingLogoDataURL(profile model.TradeCompanyPackingListProfile) string {
	if profile.LogoAttachmentID == nil || *profile.LogoAttachmentID <= 0 {
		return ""
	}
	att, data, err := s.uploadSvc.ReadAttachmentBytes(*profile.LogoAttachmentID)
	if err != nil || len(data) == 0 {
		return ""
	}
	mimeType := strings.ToLower(strings.TrimSpace(strings.Split(att.MimeType, ";")[0]))
	if !isSafeRasterImageMime(mimeType) {
		return ""
	}
	return "data:" + mimeType + ";base64," + base64.StdEncoding.EncodeToString(data)
}

func buildCompanyPackingDoc(order *model.TradeOrder, profile model.TradeCompanyPackingListProfile, logoDataURL string, trayNo int) *companyPackingDoc {
	canViewCustomer := order.Access != nil && order.Access.CanViewCustomer
	canViewContact := order.Access != nil && order.Access.CanViewCustomerContact
	canViewPricing := order.Access != nil && order.Access.CanViewCustomerPricing

	effectiveProfile := profile
	if !canViewPricing {
		effectiveProfile.ShowPrices = false
	}

	orderDate := order.CreatedAt.Format("2006-01-02")
	if order.DealDate != nil && !order.DealDate.IsZero() {
		orderDate = order.DealDate.Format("2006-01-02")
	}

	shipToName := ""
	shipToCompany := ""
	shipToPhone := ""
	shipToEmail := ""
	if canViewCustomer {
		shipToName = cleanTradePartyText(order.CustomerName)
		shipToCompany = normalizeTradeDistinctCompany(shipToName, order.CustomerCompany)
		if order.Customer != nil {
			if shipToCompany == "" {
				shipToCompany = normalizeTradeDistinctCompany(shipToName, order.Customer.CompanyName)
			}
			if shipToName == "" {
				shipToName = cleanTradePartyText(order.Customer.ContactName)
				shipToCompany = normalizeTradeDistinctCompany(shipToName, shipToCompany)
			}
			if canViewContact {
				shipToPhone = strings.TrimSpace(order.Customer.Phone)
				shipToEmail = strings.TrimSpace(order.Customer.Email)
			}
		}
	}

	shippingAddr := strings.TrimSpace(order.ShippingAddress)
	if shippingAddr == "" {
		destParts := nonEmptyOrdoroParts(order.DestinationCountry, order.DestinationPort)
		shippingAddr = strings.Join(destParts, ", ")
	}

	carrier := strings.TrimSpace(order.ShippingCarrier)
	tracking := strings.TrimSpace(order.ShippingTrackingNo)
	if order.Shipment != nil {
		carrier = firstNonEmptyTrade(carrier, strings.TrimSpace(order.Shipment.Carrier))
		tracking = firstNonEmptyTrade(tracking, strings.TrimSpace(order.Shipment.BLNo), strings.TrimSpace(order.Shipment.BookingNo))
	}
	if len(order.Parcels) > 0 {
		var parcelCarriers []string
		var parcelTrackings []string
		for _, p := range order.Parcels {
			if c := strings.TrimSpace(p.Carrier); c != "" {
				parcelCarriers = append(parcelCarriers, c)
			}
			if t := strings.TrimSpace(p.TrackingNo); t != "" {
				parcelTrackings = append(parcelTrackings, t)
			}
		}
		if carrier == "" && len(parcelCarriers) > 0 {
			carrier = strings.Join(dedupeNonEmptyStrings(parcelCarriers), " / ")
		}
		if tracking == "" && len(parcelTrackings) > 0 {
			tracking = strings.Join(dedupeNonEmptyStrings(parcelTrackings), ", ")
		}
	}
	if carrier == "" && order.IsDomestic() {
		carrier = firstNonEmptyTrade(strings.TrimSpace(order.DomesticCarrier), "国内直发")
		tracking = firstNonEmptyTrade(tracking, strings.TrimSpace(order.DomesticTrackingNo))
	}
	shippingMethod := strings.Join(nonEmptyOrdoroParts(order.Incoterm, carrier), " · ")
	if shippingMethod == "" {
		shippingMethod = firstNonEmptyTrade(effectiveProfile.DefaultShippingMethod, "Express Shipping (DHL / FedEx / UPS)")
	}

	lines := make([]companyPackingLine, 0, len(order.Items))
	subtotal := 0.0
	shippingAmount := 0.0
	totalGrossWeight := 0.0
	for i := range order.Items {
		item := &order.Items[i]
		if tradeItemExcluded(item) {
			continue
		}
		qty := math.Max(0, item.Quantity-item.CancelledQuantity)
		if qty <= 0 {
			continue
		}
		rawSKU := firstNonEmptyTrade(strings.TrimSpace(item.SKU), strings.TrimSpace(item.ProductName), fmt.Sprintf("ITEM-%d", i+1))
		sku := rawSKU
		if effectiveProfile.CleanSKU {
			sku = cleanLabelPartNumber(rawSKU)
		}
		desc := strings.TrimSpace(item.ProductName)
		if effectiveProfile.CleanSKU && hasConditionNoise(desc) {
			desc = cleanLabelPartNumber(desc)
		}
		if strings.EqualFold(desc, sku) {
			desc = ""
		}
		spec := strings.TrimSpace(item.Specification)
		if effectiveProfile.CleanSKU && hasConditionNoise(spec) {
			spec = ""
		}
		descFull := strings.Join(nonEmptyOrdoroParts(desc, spec), " · ")
		unitPrice := 0.0
		lineTotal := 0.0
		if effectiveProfile.ShowPrices {
			unitPrice = item.QuotedPrice
			if unitPrice <= 0 {
				unitPrice = item.TargetPrice
			}
			lineTotal = unitPrice * qty
			subtotal += lineTotal
			shippingAmount += item.FreightAmount
		}
		if item.GrossWeight > 0 {
			totalGrossWeight += item.GrossWeight
		}
		lines = append(lines, companyPackingLine{
			LineNo:        len(lines) + 1,
			SKU:           sku,
			Description:   descFull,
			Quantity:      qty,
			Unit:          firstNonEmptyTrade(strings.TrimSpace(item.Unit), "PCS"),
			UnitPrice:     unitPrice,
			LineTotal:     lineTotal,
			GrossWeightKG: item.GrossWeight,
			HSCode:        strings.TrimSpace(item.HSCode),
		})
	}
	if effectiveProfile.ShowPrices && shippingAmount <= 0 && order.QuotedFreightAmount > 0 {
		shippingAmount = order.QuotedFreightAmount
	}

	cartons := make([]companyPackingCarton, 0, len(order.PackingGroups))
	totalBoxes := 0
	cartonWeight := 0.0
	for _, g := range order.PackingGroups {
		copies := g.Copies
		if copies <= 0 {
			copies = 1
		}
		totalBoxes += copies
		cartonWeight += g.WeightKG * float64(copies)
		var itemNotes []string
		for _, gi := range g.Items {
			sku := strings.TrimSpace(gi.SKU)
			if effectiveProfile.CleanSKU {
				sku = cleanLabelPartNumber(sku)
			}
			itemNotes = append(itemNotes, fmt.Sprintf("%s ×%s", firstNonEmptyTrade(sku, gi.ProductName), formatLabelQty(gi.Quantity, "")))
		}
		cartons = append(cartons, companyPackingCarton{
			GroupNo:  g.GroupNo,
			Copies:   copies,
			LengthCM: g.LengthCM,
			WidthCM:  g.WidthCM,
			HeightCM: g.HeightCM,
			WeightKG: g.WeightKG,
			Summary:  strings.Join(itemNotes, ", "),
			Notes:    strings.TrimSpace(g.Notes),
		})
	}
	if cartonWeight > 0 {
		totalGrossWeight = cartonWeight
	}

	currency := firstNonEmptyTrade(strings.TrimSpace(order.Currency), "USD")
	return &companyPackingDoc{
		OrderNo:            order.OrderNo,
		ReferenceNo:        firstNonEmptyTrade(strings.TrimSpace(order.OrdoroOrderNumber), order.OrderNo),
		Title:              strings.TrimSpace(order.Title),
		OwnerName:          strings.TrimSpace(order.OwnerName),
		OrderDate:          orderDate,
		TrayNo:             trayNo,
		Currency:           currency,
		ShipToName:         shipToName,
		ShipToCompany:      shipToCompany,
		ShipToPhone:        shipToPhone,
		ShipToEmail:        shipToEmail,
		ShippingAddress:    shippingAddr,
		DestinationCountry: strings.TrimSpace(order.DestinationCountry),
		ShippingMethod:     shippingMethod,
		Carrier:            carrier,
		TrackingNumber:     tracking,
		Notes:              strings.TrimSpace(order.Notes),
		Subtotal:           subtotal,
		Shipping:           shippingAmount,
		TotalAmount:        subtotal + shippingAmount,
		TotalBoxes:         totalBoxes,
		TotalWeightKG:      totalGrossWeight,
		Profile:            effectiveProfile,
		LogoDataURL:        logoDataURL,
		Lines:              lines,
		Cartons:            cartons,
	}
}

func dedupeNonEmptyStrings(items []string) []string {
	seen := make(map[string]bool, len(items))
	out := make([]string, 0, len(items))
	for _, s := range items {
		s = strings.TrimSpace(s)
		if s == "" || seen[s] {
			continue
		}
		seen[s] = true
		out = append(out, s)
	}
	return out
}

func (s *TradeService) GenerateCompanyPackingListPDF(userID, orderID int64, opts *model.TradeCompanyPackingListRenderOptions) ([]byte, string, error) {
	order, err := s.GetOrder(userID, orderID)
	if err != nil {
		return nil, "", fmt.Errorf("业务单不存在或无权访问")
	}
	if order.Access == nil || (!order.Access.CanViewShipment && !order.Access.CanViewPacking && !order.Access.CanViewCustomer) {
		return nil, "", fmt.Errorf("当前岗位无权打印装箱单")
	}
	profiles, err := s.loadCompanyPackingProfiles()
	if err != nil {
		return nil, "", err
	}
	profile := selectCompanyPackingProfile(profiles, func() string {
		if opts != nil {
			return opts.ProfileID
		}
		return ""
	}())
	profile = applyCompanyPackingOptions(profile, opts, order.Access.CanViewCustomerPricing)
	logoDataURL := s.loadCompanyPackingLogoDataURL(profile)
	trayNo := 1
	if opts != nil && opts.TrayStart > 0 {
		trayNo = opts.TrayStart
	}
	doc := buildCompanyPackingDoc(order, profile, logoDataURL, trayNo)
	if len(doc.Lines) == 0 {
		return nil, "", fmt.Errorf("该订单没有可打印的有效产品明细")
	}
	pdfBytes, err := renderCompanyPackingListPDF([]*companyPackingDoc{doc}, profile.Layout)
	if err != nil {
		return nil, "", err
	}
	filename := fmt.Sprintf("packing-list-%s.pdf", sanitizeTradePIFilename(firstNonEmptyTrade(order.OrderNo, fmt.Sprintf("order-%d", orderID))))
	return pdfBytes, filename, nil
}

func (s *TradeService) GenerateBatchCompanyPackingListPDF(userID int64, req *model.BatchCompanyPackingListRequest) ([]byte, string, error) {
	if req == nil || len(req.OrderIDs) == 0 {
		return nil, "", fmt.Errorf("请选择需要批量打印装箱单的订单")
	}
	if len(req.OrderIDs) > 100 {
		return nil, "", fmt.Errorf("单次批量打印装箱单最多支持 100 个订单")
	}
	profiles, err := s.loadCompanyPackingProfiles()
	if err != nil {
		return nil, "", err
	}
	baseProfile := selectCompanyPackingProfile(profiles, req.Options.ProfileID)
	logoDataURL := s.loadCompanyPackingLogoDataURL(baseProfile)

	seen := make(map[int64]bool, len(req.OrderIDs))
	docs := make([]*companyPackingDoc, 0, len(req.OrderIDs))
	trayStart := req.Options.TrayStart
	if trayStart <= 0 {
		trayStart = 1
	}
	layout := baseProfile.Layout
	if strings.TrimSpace(req.Options.Layout) != "" {
		layout = normalizeCompanyPackingLayout(req.Options.Layout)
	}
	for _, id := range req.OrderIDs {
		if id <= 0 || seen[id] {
			continue
		}
		seen[id] = true
		order, err := s.GetOrder(userID, id)
		if err != nil {
			return nil, "", fmt.Errorf("业务单 #%d 不存在或无权访问", id)
		}
		if order.Access == nil || (!order.Access.CanViewShipment && !order.Access.CanViewPacking && !order.Access.CanViewCustomer) {
			return nil, "", fmt.Errorf("当前岗位无权打印业务单 #%d 的装箱单", id)
		}
		effectiveProfile := applyCompanyPackingOptions(baseProfile, &req.Options, order.Access.CanViewCustomerPricing)
		doc := buildCompanyPackingDoc(order, effectiveProfile, logoDataURL, trayStart+len(docs))
		if len(doc.Lines) == 0 {
			continue
		}
		docs = append(docs, doc)
	}
	if len(docs) == 0 {
		return nil, "", fmt.Errorf("所选订单没有可打印的有效产品明细")
	}
	pdfBytes, err := renderCompanyPackingListPDF(docs, layout)
	if err != nil {
		return nil, "", err
	}
	return pdfBytes, fmt.Sprintf("company-packing-lists-batch-%d.pdf", len(docs)), nil
}
