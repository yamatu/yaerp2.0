package service

import (
	"bytes"
	"context"
	"crypto/md5"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	"yaerp/internal/model"
	"yaerp/internal/repo"
)

const (
	trackingCacheTTLActive    = 15 * time.Minute
	trackingCacheTTLEmpty     = 3 * time.Minute
	trackingCacheTTLDelivered = 7 * 24 * time.Hour
	trackingRefreshCooldown   = 10 * time.Second
	trackingMaxParallelLegs   = 4
)

var (
	cnMobileRe   = regexp.MustCompile(`(?:^|[^0-9])(1[3-9][0-9]{9})(?:$|[^0-9])`)
	fourDigitsRe = regexp.MustCompile(`^[0-9]{4}$`)
	digitsOnlyRe = regexp.MustCompile(`^[0-9]+$`)
)

// SetTrackingProxyURLProvider supplies an optional HTTP/SOCKS5 proxy URL (e.g.
// built-in mihomo core) for overseas tracking APIs like DHL / 17TRACK.
func (s *TradeService) SetTrackingProxyURLProvider(fn func() string) {
	s.trackingProxyURL = fn
}

type carrierSpec struct {
	Code       string // normalized kuaidi100-compatible code
	Name       string
	KdniaoCode string
	Track17    int
	IsDomestic bool
	NeedsPhone bool
}

var knownCarriers = map[string]carrierSpec{
	"dhl":         {Code: "dhl", Name: "DHL Express", KdniaoCode: "DHL", Track17: 100001},
	"fedex":       {Code: "fedex", Name: "FedEx", KdniaoCode: "FEDEX", Track17: 100003},
	"ups":         {Code: "ups", Name: "UPS", KdniaoCode: "UPS", Track17: 100002},
	"tnt":         {Code: "tnt", Name: "TNT", KdniaoCode: "TNT", Track17: 100004},
	"ems":         {Code: "ems", Name: "EMS", KdniaoCode: "EMS", Track17: 3011},
	"shunfeng":    {Code: "shunfeng", Name: "顺丰速运", KdniaoCode: "SF", Track17: 100012, IsDomestic: true, NeedsPhone: true},
	"debangwuliu": {Code: "debangwuliu", Name: "德邦快递", KdniaoCode: "DBL", Track17: 190020, IsDomestic: true},
	"jd":          {Code: "jd", Name: "京东物流", KdniaoCode: "JD", Track17: 190105, IsDomestic: true},
	"zhongtong":   {Code: "zhongtong", Name: "中通快递", KdniaoCode: "ZTO", Track17: 190008, IsDomestic: true},
	"yuantong":    {Code: "yuantong", Name: "圆通速递", KdniaoCode: "YTO", Track17: 190002, IsDomestic: true},
	"shentong":    {Code: "shentong", Name: "申通快递", KdniaoCode: "STO", Track17: 190003, IsDomestic: true},
	"yunda":       {Code: "yunda", Name: "韵达快递", KdniaoCode: "YD", Track17: 190004, IsDomestic: true},
	"jtexpress":   {Code: "jtexpress", Name: "极兔速递", KdniaoCode: "JTSD", Track17: 100304, IsDomestic: true},
	"kuayue":      {Code: "kuayue", Name: "跨越速运", KdniaoCode: "KYSY", Track17: 190156, IsDomestic: true},
}

// DetectCarrierSpec infers normalized carrier metadata from explicit carrier text and tracking number format.
func DetectCarrierSpec(carrier, trackingNo string) carrierSpec {
	c := strings.ToLower(strings.TrimSpace(carrier))
	t := strings.ToUpper(strings.TrimSpace(trackingNo))

	switch {
	case strings.Contains(c, "顺丰") || c == "sf" || strings.Contains(c, "shunfeng"):
		return knownCarriers["shunfeng"]
	case strings.Contains(c, "dhl"):
		return knownCarriers["dhl"]
	case strings.Contains(c, "fedex") || strings.Contains(c, "联邦"):
		return knownCarriers["fedex"]
	case strings.Contains(c, "ups"):
		return knownCarriers["ups"]
	case strings.Contains(c, "tnt"):
		return knownCarriers["tnt"]
	case strings.Contains(c, "ems") || strings.Contains(c, "邮政"):
		return knownCarriers["ems"]
	case strings.Contains(c, "德邦") || strings.Contains(c, "deppon") || c == "dbl":
		return knownCarriers["debangwuliu"]
	case strings.Contains(c, "京东") || c == "jd":
		return knownCarriers["jd"]
	case strings.Contains(c, "中通") || c == "zto":
		return knownCarriers["zhongtong"]
	case strings.Contains(c, "圆通") || c == "yto":
		return knownCarriers["yuantong"]
	case strings.Contains(c, "申通") || c == "sto":
		return knownCarriers["shentong"]
	case strings.Contains(c, "韵达") || c == "yd":
		return knownCarriers["yunda"]
	case strings.Contains(c, "极兔") || c == "jt" || strings.Contains(c, "j&t"):
		return knownCarriers["jtexpress"]
	case strings.Contains(c, "跨越") || c == "ky":
		return knownCarriers["kuayue"]
	}

	// Prefix/pattern heuristics when carrier text is blank or generic ("国内直发", "快递", etc.)
	switch {
	case strings.HasPrefix(t, "SF") && len(t) >= 12:
		return knownCarriers["shunfeng"]
	case strings.HasPrefix(t, "1Z") && len(t) >= 16:
		return knownCarriers["ups"]
	case strings.HasPrefix(t, "YT") && len(t) >= 12:
		return knownCarriers["yuantong"]
	case strings.HasPrefix(t, "JT") && len(t) >= 12:
		return knownCarriers["jtexpress"]
	case strings.HasPrefix(t, "DPK") || strings.HasPrefix(t, "DP"):
		return knownCarriers["debangwuliu"]
	case strings.HasPrefix(t, "JD") && len(t) >= 12:
		return knownCarriers["jd"]
	case strings.HasPrefix(t, "KY") && len(t) >= 10:
		return knownCarriers["kuayue"]
	case (strings.HasPrefix(t, "73") || strings.HasPrefix(t, "75") || strings.HasPrefix(t, "78")) && len(t) == 14 && digitsOnlyRe.MatchString(t):
		return knownCarriers["zhongtong"]
	case strings.HasPrefix(t, "77") && len(t) == 15 && digitsOnlyRe.MatchString(t):
		return knownCarriers["shentong"]
	case len(t) == 10 && digitsOnlyRe.MatchString(t):
		return knownCarriers["dhl"]
	case len(t) == 12 && digitsOnlyRe.MatchString(t):
		return knownCarriers["fedex"]
	}

	name := strings.TrimSpace(carrier)
	if name == "" {
		name = "物流快递"
	}
	return carrierSpec{Code: "auto", Name: name}
}

func buildTrackingURLs(spec carrierSpec, trackingNo string) (officialURL, universalURL string) {
	escaped := url.QueryEscape(strings.TrimSpace(trackingNo))
	universalURL = "https://t.17track.net/zh-cn#nums=" + escaped
	switch spec.Code {
	case "dhl":
		officialURL = "https://www.dhl.com/cn-zh/home/tracking.html?tracking-id=" + escaped + "&submit=1"
	case "shunfeng":
		officialURL = "https://www.sf-express.com/chn/sc/waybill/list"
	case "fedex":
		officialURL = "https://www.fedex.com/fedextrack/?trknbr=" + escaped
	case "ups":
		officialURL = "https://www.ups.com/track?loc=zh_CN&tracknum=" + escaped
	case "ems":
		officialURL = "https://www.ems.com.cn/qps/yjcx/"
	default:
		officialURL = "https://www.kuaidi100.com/chaxun?nu=" + escaped
	}
	return officialURL, universalURL
}

func extractPhoneTail(candidates ...string) string {
	for _, raw := range candidates {
		trimmed := strings.TrimSpace(raw)
		if fourDigitsRe.MatchString(trimmed) {
			return trimmed
		}
		if match := cnMobileRe.FindStringSubmatch(trimmed); len(match) == 2 {
			return match[1][len(match[1])-4:]
		}
	}
	return ""
}

func trackingStatusLabel(code string) string {
	switch strings.ToLower(strings.TrimSpace(code)) {
	case "delivered":
		return "已签收"
	case "out_for_delivery":
		return "派送中"
	case "in_transit", "transit":
		return "运输中"
	case "picked_up", "pre-transit":
		return "已揽收"
	case "exception", "failure":
		return "物流异常"
	case "pending":
		return "待揽收"
	default:
		return "暂无实时轨迹"
	}
}

type decryptedTrackingCreds struct {
	DHLAPIKey         string
	Track17APIKey     string
	Kuaidi100Customer string
	Kuaidi100Key      string
	KdniaoEBusinessID string
	KdniaoAPIKey      string
	UseProxyForIntl   bool
}

func (c decryptedTrackingCreds) configuredProviders() []string {
	out := make([]string, 0, 4)
	if c.DHLAPIKey != "" {
		out = append(out, "dhl")
	}
	if c.Kuaidi100Customer != "" && c.Kuaidi100Key != "" {
		out = append(out, "kuaidi100")
	}
	if c.KdniaoEBusinessID != "" && c.KdniaoAPIKey != "" {
		out = append(out, "kdniao")
	}
	if c.Track17APIKey != "" {
		out = append(out, "17track")
	}
	return out
}

func (s *TradeService) loadTrackingCreds() (decryptedTrackingCreds, error) {
	rec, err := s.repo.GetTrackingSettings()
	if err != nil {
		return decryptedTrackingCreds{}, err
	}
	open := func(enc string) string {
		if strings.TrimSpace(enc) == "" {
			return ""
		}
		v, decErr := s.openOrdoroSecret(enc)
		if decErr != nil {
			return ""
		}
		return strings.TrimSpace(v)
	}
	return decryptedTrackingCreds{
		DHLAPIKey:         open(rec.DHLAPIKeyEncrypted),
		Track17APIKey:     open(rec.Track17APIKeyEncrypted),
		Kuaidi100Customer: strings.TrimSpace(rec.Kuaidi100Customer),
		Kuaidi100Key:      open(rec.Kuaidi100KeyEncrypted),
		KdniaoEBusinessID: strings.TrimSpace(rec.KdniaoEBusinessID),
		KdniaoAPIKey:      open(rec.KdniaoAPIKeyEncrypted),
		UseProxyForIntl:   rec.UseProxyForIntl,
	}, nil
}

// GetTrackingSettings returns masked tracking API configuration (Admin ONLY).
func (s *TradeService) GetTrackingSettings(userID int64) (*model.TradeTrackingSettingsView, error) {
	admin, err := s.isAdmin(userID)
	if err != nil {
		return nil, err
	}
	if !admin {
		return nil, fmt.Errorf("只有管理员可以查看物流追踪接口配置")
	}
	rec, err := s.repo.GetTrackingSettings()
	if err != nil {
		return nil, err
	}
	return &model.TradeTrackingSettingsView{
		DHLConfigured:       strings.TrimSpace(rec.DHLAPIKeyEncrypted) != "",
		Track17Configured:   strings.TrimSpace(rec.Track17APIKeyEncrypted) != "",
		Kuaidi100Customer:   strings.TrimSpace(rec.Kuaidi100Customer),
		Kuaidi100Configured: strings.TrimSpace(rec.Kuaidi100Customer) != "" && strings.TrimSpace(rec.Kuaidi100KeyEncrypted) != "",
		KdniaoEBusinessID:   strings.TrimSpace(rec.KdniaoEBusinessID),
		KdniaoConfigured:    strings.TrimSpace(rec.KdniaoEBusinessID) != "" && strings.TrimSpace(rec.KdniaoAPIKeyEncrypted) != "",
		UseProxyForIntl:     rec.UseProxyForIntl,
		UpdatedAt:           rec.UpdatedAt,
	}, nil
}

// UpdateTrackingSettings encrypts and saves tracking API credentials (Admin ONLY).
func (s *TradeService) UpdateTrackingSettings(userID int64, req *model.UpdateTradeTrackingSettingsRequest) (*model.TradeTrackingSettingsView, error) {
	admin, err := s.isAdmin(userID)
	if err != nil {
		return nil, err
	}
	if !admin {
		return nil, fmt.Errorf("只有管理员可以配置物流追踪接口")
	}
	if req == nil {
		return nil, fmt.Errorf("配置内容不能为空")
	}
	rec, err := s.repo.GetTrackingSettings()
	if err != nil {
		return nil, err
	}
	sealOpt := func(raw *string, clear bool, existing string) (string, error) {
		if clear {
			return "", nil
		}
		if raw == nil {
			return existing, nil
		}
		trimmed := strings.TrimSpace(*raw)
		if trimmed == "" {
			return existing, nil
		}
		return s.sealOrdoroSecret(trimmed)
	}
	if rec.DHLAPIKeyEncrypted, err = sealOpt(req.DHLAPIKey, req.ClearDHLAPIKey, rec.DHLAPIKeyEncrypted); err != nil {
		return nil, err
	}
	if rec.Track17APIKeyEncrypted, err = sealOpt(req.Track17APIKey, req.ClearTrack17Key, rec.Track17APIKeyEncrypted); err != nil {
		return nil, err
	}
	if req.Kuaidi100Customer != nil {
		rec.Kuaidi100Customer = strings.TrimSpace(*req.Kuaidi100Customer)
	}
	if rec.Kuaidi100KeyEncrypted, err = sealOpt(req.Kuaidi100Key, req.ClearKuaidi100Key, rec.Kuaidi100KeyEncrypted); err != nil {
		return nil, err
	}
	if req.KdniaoEBusinessID != nil {
		rec.KdniaoEBusinessID = strings.TrimSpace(*req.KdniaoEBusinessID)
	}
	if rec.KdniaoAPIKeyEncrypted, err = sealOpt(req.KdniaoAPIKey, req.ClearKdniaoKey, rec.KdniaoAPIKeyEncrypted); err != nil {
		return nil, err
	}
	if req.UseProxyForIntl != nil {
		rec.UseProxyForIntl = *req.UseProxyForIntl
	}
	if _, err := s.repo.SaveTrackingSettings(rec, userID); err != nil {
		return nil, err
	}
	return s.GetTrackingSettings(userID)
}

// GetOrderTracking returns real-time/cached tracking progress for all tracking numbers on an order.
// Strictly verifies order visibility (no IDOR).
func (s *TradeService) GetOrderTracking(ctx context.Context, userID, orderID int64, refresh bool, phoneTailOverride string) (*model.TradeOrderTrackingResponse, error) {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !s.canViewTradeOrder(userID, order, access) {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	orderAccess, err := s.orderAccessForUser(userID, order, access)
	if err != nil {
		return nil, err
	}
	if !orderAccess.CanViewShipment && !orderAccess.CanViewForwarder {
		return nil, fmt.Errorf("当前岗位无权访问该业务单的物流轨迹")
	}

	// Load shipment & parcel rows explicitly because repo.GetOrder only selects
	// trade_orders header columns.
	if shipment, sErr := s.repo.GetShipment(orderID); sErr == nil && shipment != nil {
		order.Shipment = shipment
	}
	if orderAccess.CanViewShipment && !order.IsDomestic() {
		if parcels, pErr := s.repo.ListParcels(orderID); pErr == nil {
			order.Parcels = parcels
		}
	}

	creds, _ := s.loadTrackingCreds()
	phoneCandidates := []string{phoneTailOverride}
	if orderAccess.CanViewCustomerContact || orderAccess.CanViewShipment {
		phoneCandidates = append(phoneCandidates, order.ShippingAddress, order.Notes)
	}
	if orderAccess.CanViewForwarder || orderAccess.CanViewShipment {
		phoneCandidates = append(phoneCandidates, order.ForwarderNotes)
	}
	autoTail := extractPhoneTail(phoneCandidates...)

	type legInput struct {
		leg        string
		parcelNo   int
		carrier    string
		trackingNo string
	}
	legs := make([]legInput, 0, 4)
	seen := make(map[string]struct{})
	addLeg := func(leg string, parcelNo int, carrier, trackingNo string) {
		t := strings.TrimSpace(trackingNo)
		if t == "" {
			return
		}
		key := strings.ToUpper(t)
		if _, dup := seen[key]; dup {
			return
		}
		seen[key] = struct{}{}
		legs = append(legs, legInput{leg: leg, parcelNo: parcelNo, carrier: strings.TrimSpace(carrier), trackingNo: t})
	}

	// Domestic or forwarder domestic leg (requires forwarder or shipment visibility)
	if orderAccess.CanViewForwarder || orderAccess.CanViewShipment {
		fwTracking := strings.TrimSpace(order.DomesticTrackingNo)
		fwCarrier := strings.TrimSpace(order.DomesticCarrier)
		if order.Shipment != nil {
			if fwTracking == "" {
				fwTracking = strings.TrimSpace(order.Shipment.DomesticTrackingNo)
			}
			if fwCarrier == "" {
				fwCarrier = strings.TrimSpace(order.Shipment.DomesticCarrier)
			}
		}
		if fwTracking != "" {
			legName := "forwarder"
			if order.IsDomestic() {
				legName = "domestic"
			}
			addLeg(legName, 0, fwCarrier, fwTracking)
		}
	}

	// International parcels (strictly requires shipment visibility)
	if orderAccess.CanViewShipment && !order.IsDomestic() {
		for _, p := range order.Parcels {
			addLeg("parcel", p.ParcelNo, p.Carrier, p.TrackingNo)
		}
		if len(order.Parcels) == 0 && order.Shipment != nil && strings.TrimSpace(order.Shipment.BookingNo) != "" {
			addLeg("parcel", 1, order.Shipment.Carrier, order.Shipment.BookingNo)
		}
	}

	results := make([]model.TradeTrackingResult, len(legs))
	if len(legs) <= 1 {
		for i, leg := range legs {
			results[i] = s.resolveTrackingShipment(ctx, creds, leg.leg, leg.parcelNo, leg.carrier, leg.trackingNo, autoTail, refresh)
		}
	} else {
		sem := make(chan struct{}, trackingMaxParallelLegs)
		var wg sync.WaitGroup
		for i, leg := range legs {
			wg.Add(1)
			go func(idx int, l legInput) {
				defer wg.Done()
				select {
				case sem <- struct{}{}:
					defer func() { <-sem }()
				case <-ctx.Done():
					return
				}
				results[idx] = s.resolveTrackingShipment(ctx, creds, l.leg, l.parcelNo, l.carrier, l.trackingNo, autoTail, refresh)
			}(i, leg)
		}
		wg.Wait()
	}

	return &model.TradeOrderTrackingResponse{
		OrderID:             order.ID,
		OrderNo:             order.OrderNo,
		DeliveryScope:       model.NormalizeTradeDeliveryScope(order.DeliveryScope),
		ConfiguredProviders: creds.configuredProviders(),
		Shipments:           results,
	}, nil
}

// QueryAdhocTracking lets an authenticated trade user preview live progress for a tracking number
// directly inside the shipping/forwarder form before or after saving.
func (s *TradeService) QueryAdhocTracking(ctx context.Context, userID int64, req *model.TradeTrackingQueryRequest) (*model.TradeTrackingResult, error) {
	if req == nil || strings.TrimSpace(req.TrackingNo) == "" {
		return nil, fmt.Errorf("请填写物流单号")
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanViewAllOrders &&
		!access.profile.CanCreateOrders &&
		!access.profile.CanViewOrderProgress &&
		len(access.profile.AllowedStages) == 0 {
		return nil, fmt.Errorf("当前岗位无权查询物流轨迹")
	}
	trackingNo := strings.TrimSpace(req.TrackingNo)
	if len(trackingNo) > 80 {
		return nil, fmt.Errorf("物流单号长度无效")
	}
	creds, _ := s.loadTrackingCreds()
	res := s.resolveTrackingShipment(ctx, creds, "adhoc", 0, req.Carrier, trackingNo, extractPhoneTail(req.PhoneTail), req.Refresh)
	return &res, nil
}

func (s *TradeService) resolveTrackingShipment(
	ctx context.Context,
	creds decryptedTrackingCreds,
	leg string,
	parcelNo int,
	carrier string,
	trackingNo string,
	phoneTail string,
	refresh bool,
) model.TradeTrackingResult {
	spec := DetectCarrierSpec(carrier, trackingNo)
	officialURL, universalURL := buildTrackingURLs(spec, trackingNo)
	hasLiveAPI := s.hasProviderForCarrier(creds, spec)

	base := model.TradeTrackingResult{
		Leg:               leg,
		ParcelNo:          parcelNo,
		Carrier:           firstNonEmptyTrade(carrier, spec.Name),
		CarrierCode:       spec.Code,
		CarrierName:       spec.Name,
		TrackingNo:        trackingNo,
		PhoneTail:         phoneTail,
		NeedsPhoneTail:    spec.NeedsPhone && phoneTail == "",
		Provider:          "direct_link",
		StatusCode:        "unknown",
		StatusLabel:       trackingStatusLabel("unknown"),
		Events:            []model.TradeTrackingEvent{},
		OfficialURL:       officialURL,
		UniversalURL:      universalURL,
		ConfiguredLiveAPI: hasLiveAPI,
	}

	cacheTrackingKey := strings.ToUpper(strings.TrimSpace(trackingNo))
	// Check cache first unless refresh requested (and respect 10s cooldown to protect API quotas,
	// including negative/pending cache hits so newly dispatched parcels don't hammer DHL's 250/day quota).
	cached, _ := s.repo.GetTrackingCache(spec.Code, cacheTrackingKey)
	if cached != nil {
		ttl := trackingCacheTTLActive
		if cached.StatusCode == "delivered" {
			ttl = trackingCacheTTLDelivered
		} else if len(cached.Events) == 0 {
			ttl = trackingCacheTTLEmpty
		}
		withinCooldown := time.Since(cached.FetchedAt) < trackingRefreshCooldown
		phoneChanged := spec.NeedsPhone && phoneTail != "" && cached.PhoneTail != phoneTail
		if (!refresh && time.Since(cached.FetchedAt) < ttl && !phoneChanged) ||
			(refresh && withinCooldown && !phoneChanged) {
			t := cached.FetchedAt
			base.Provider = cached.Provider
			base.StatusCode = cached.StatusCode
			base.StatusLabel = firstNonEmptyTrade(cached.StatusLabel, trackingStatusLabel(cached.StatusCode))
			base.Origin = cached.Origin
			base.Destination = cached.Destination
			base.EstimatedDelivery = cached.EstimatedDelivery
			base.LastEventTime = cached.LastEventTime
			base.LastEventText = cached.LastEventText
			base.Events = cached.Events
			base.Error = cached.RawError
			base.FromCache = true
			base.FetchedAt = &t
			return base
		}
	}

	if !hasLiveAPI {
		return base
	}

	fetched, err := s.fetchTrackingFromProviders(ctx, creds, spec, trackingNo, phoneTail)
	if err != nil {
		// Return stale cached data if available alongside the error message
		if cached != nil && len(cached.Events) > 0 {
			t := cached.FetchedAt
			base.Provider = cached.Provider
			base.StatusCode = cached.StatusCode
			base.StatusLabel = firstNonEmptyTrade(cached.StatusLabel, trackingStatusLabel(cached.StatusCode))
			base.Origin = cached.Origin
			base.Destination = cached.Destination
			base.EstimatedDelivery = cached.EstimatedDelivery
			base.LastEventTime = cached.LastEventTime
			base.LastEventText = cached.LastEventText
			base.Events = cached.Events
			base.FromCache = true
			base.FetchedAt = &t
			base.Error = err.Error()
			return base
		}
		// Cache empty/error response briefly so repeated page views respect negative TTL & cooldown.
		_ = s.repo.UpsertTrackingCache(&repo.TradeTrackingCacheRow{
			CarrierCode: spec.Code,
			TrackingNo:  cacheTrackingKey,
			PhoneTail:   phoneTail,
			Provider:    "direct_link",
			StatusCode:  "unknown",
			StatusLabel: trackingStatusLabel("unknown"),
			Events:      []model.TradeTrackingEvent{},
			RawError:    err.Error(),
		})
		base.Error = err.Error()
		return base
	}

	now := time.Now()
	base.Provider = fetched.Provider
	base.StatusCode = fetched.StatusCode
	base.StatusLabel = firstNonEmptyTrade(fetched.StatusLabel, trackingStatusLabel(fetched.StatusCode))
	base.Origin = fetched.Origin
	base.Destination = fetched.Destination
	base.EstimatedDelivery = fetched.EstimatedDelivery
	base.Events = fetched.Events
	if len(fetched.Events) > 0 {
		base.LastEventTime = fetched.Events[0].Time
		base.LastEventText = fetched.Events[0].Description
	}
	base.FetchedAt = &now

	_ = s.repo.UpsertTrackingCache(&repo.TradeTrackingCacheRow{
		CarrierCode:       spec.Code,
		TrackingNo:        cacheTrackingKey,
		PhoneTail:         phoneTail,
		Provider:          base.Provider,
		StatusCode:        base.StatusCode,
		StatusLabel:       base.StatusLabel,
		Origin:            base.Origin,
		Destination:       base.Destination,
		EstimatedDelivery: base.EstimatedDelivery,
		LastEventTime:     base.LastEventTime,
		LastEventText:     base.LastEventText,
		Events:            base.Events,
	})
	return base
}

func (s *TradeService) hasProviderForCarrier(creds decryptedTrackingCreds, spec carrierSpec) bool {
	if spec.Code == "dhl" && creds.DHLAPIKey != "" {
		return true
	}
	if creds.Kuaidi100Customer != "" && creds.Kuaidi100Key != "" {
		return true
	}
	if creds.KdniaoEBusinessID != "" && creds.KdniaoAPIKey != "" {
		return true
	}
	if creds.Track17APIKey != "" {
		return true
	}
	return false
}

func (s *TradeService) trackingHTTPClient(useProxy bool) *http.Client {
	cacheKey := "direct"
	var proxyFunc func(*http.Request) (*url.URL, error)
	if useProxy {
		proxyFunc = http.ProxyFromEnvironment
		cacheKey = "env"
		if s.trackingProxyURL != nil {
			if raw := strings.TrimSpace(s.trackingProxyURL()); raw != "" {
				if parsed, err := url.Parse(raw); err == nil {
					proxyFunc = http.ProxyURL(parsed)
					cacheKey = "proxy:" + parsed.String()
				}
			}
		}
	}

	s.trackingHTTPMu.Lock()
	defer s.trackingHTTPMu.Unlock()
	if s.trackingHTTPClients == nil {
		s.trackingHTTPClients = make(map[string]*http.Client, 4)
	}
	if client, ok := s.trackingHTTPClients[cacheKey]; ok {
		return client
	}
	if len(s.trackingHTTPClients) >= 8 {
		// Evict stale proxy clients if proxy URL changed repeatedly.
		for k, old := range s.trackingHTTPClients {
			if k != "direct" && k != "env" {
				old.CloseIdleConnections()
				delete(s.trackingHTTPClients, k)
			}
		}
	}
	transport := &http.Transport{
		Proxy: proxyFunc,
		DialContext: (&net.Dialer{
			Timeout:   8 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		MaxIdleConns:          32,
		MaxIdleConnsPerHost:   8,
		IdleConnTimeout:       90 * time.Second,
		TLSHandshakeTimeout:   8 * time.Second,
		ExpectContinueTimeout: 1 * time.Second,
	}
	client := &http.Client{Timeout: 15 * time.Second, Transport: transport}
	s.trackingHTTPClients[cacheKey] = client
	return client
}

func (s *TradeService) fetchTrackingFromProviders(
	ctx context.Context,
	creds decryptedTrackingCreds,
	spec carrierSpec,
	trackingNo string,
	phoneTail string,
) (*model.TradeTrackingResult, error) {
	var errs []string

	// 1. Official FREE DHL Shipment Tracking Unified API for DHL
	if spec.Code == "dhl" && creds.DHLAPIKey != "" {
		res, err := s.queryDHLUnifiedAPI(ctx, creds.DHLAPIKey, trackingNo, creds.UseProxyForIntl)
		if err == nil {
			return res, nil
		}
		errs = append(errs, "DHL官方接口: "+err.Error())
	}

	// 2. Kuaidi100 (best for SF Express & all Chinese domestic couriers + supports DHL)
	if creds.Kuaidi100Customer != "" && creds.Kuaidi100Key != "" && spec.Code != "auto" {
		res, err := s.queryKuaidi100API(ctx, creds.Kuaidi100Customer, creds.Kuaidi100Key, spec, trackingNo, phoneTail)
		if err == nil {
			return res, nil
		}
		errs = append(errs, "快递100: "+err.Error())
	}

	// 3. Kdniao (SF Express + Chinese domestic + DHL)
	if creds.KdniaoEBusinessID != "" && creds.KdniaoAPIKey != "" && spec.KdniaoCode != "" {
		res, err := s.queryKdniaoAPI(ctx, creds.KdniaoEBusinessID, creds.KdniaoAPIKey, spec, trackingNo, phoneTail)
		if err == nil {
			return res, nil
		}
		errs = append(errs, "快递鸟: "+err.Error())
	}

	// 4. 17TRACK v2.2 (global fallback covering DHL, FedEx, UPS, SF Express & 2500+ carriers)
	if creds.Track17APIKey != "" {
		res, err := s.query17TrackAPI(ctx, creds.Track17APIKey, spec, trackingNo, creds.UseProxyForIntl)
		if err == nil {
			return res, nil
		}
		errs = append(errs, "17TRACK: "+err.Error())
	}

	if len(errs) == 0 {
		return nil, fmt.Errorf("未匹配到可用物流查询接口，请先配置快递公司名称或追踪 API 密钥")
	}
	return nil, fmt.Errorf("%s", strings.Join(errs, "；"))
}

// --- Provider 1: DHL Official Shipment Tracking Unified API (Free 250/day) ---
func (s *TradeService) queryDHLUnifiedAPI(ctx context.Context, apiKey, trackingNo string, useProxy bool) (*model.TradeTrackingResult, error) {
	endpoint := "https://api-eu.dhl.com/track/shipments?trackingNumber=" + url.QueryEscape(trackingNo) + "&service=express"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("DHL-API-Key", apiKey)
	req.Header.Set("Accept", "application/json")

	resp, err := s.trackingHTTPClient(useProxy).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode == http.StatusTooManyRequests {
		return nil, fmt.Errorf("DHL 免费查询额度已触发限流，请稍后再试")
	}
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		return nil, fmt.Errorf("DHL API Key 无效或未开通 Shipment Tracking Unified 权限")
	}
	if resp.StatusCode == http.StatusNotFound {
		return nil, fmt.Errorf("DHL 暂未查询到该单号（可能尚未交运或单号有误）")
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	return parseDHLUnifiedResponse(body)
}

func parseDHLUnifiedResponse(body []byte) (*model.TradeTrackingResult, error) {
	var payload struct {
		Shipments []struct {
			ID     string `json:"id"`
			Origin struct {
				Address struct {
					AddressLocality string `json:"addressLocality"`
					CountryCode     string `json:"countryCode"`
				} `json:"address"`
			} `json:"origin"`
			Destination struct {
				Address struct {
					AddressLocality string `json:"addressLocality"`
					CountryCode     string `json:"countryCode"`
				} `json:"address"`
			} `json:"destination"`
			EstimatedTimeOfDelivery string `json:"estimatedTimeOfDelivery"`
			Status                  struct {
				StatusCode  string `json:"statusCode"`
				Status      string `json:"status"`
				Description string `json:"description"`
			} `json:"status"`
			Events []struct {
				Timestamp string `json:"timestamp"`
				Location  struct {
					Address struct {
						AddressLocality string `json:"addressLocality"`
						CountryCode     string `json:"countryCode"`
					} `json:"address"`
				} `json:"location"`
				StatusCode  string `json:"statusCode"`
				Status      string `json:"status"`
				Description string `json:"description"`
			} `json:"events"`
		} `json:"shipments"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, fmt.Errorf("解析 DHL 响应失败: %w", err)
	}
	if len(payload.Shipments) == 0 {
		return nil, fmt.Errorf("DHL 未返回物流轨迹")
	}
	sh := payload.Shipments[0]
	events := make([]model.TradeTrackingEvent, 0, len(sh.Events))
	for _, ev := range sh.Events {
		locParts := make([]string, 0, 2)
		if v := strings.TrimSpace(ev.Location.Address.AddressLocality); v != "" {
			locParts = append(locParts, v)
		}
		if v := strings.TrimSpace(ev.Location.Address.CountryCode); v != "" {
			locParts = append(locParts, v)
		}
		desc := strings.TrimSpace(ev.Description)
		if desc == "" {
			desc = strings.TrimSpace(ev.Status)
		}
		events = append(events, model.TradeTrackingEvent{
			Time:        formatTrackingTimestamp(ev.Timestamp),
			Location:    strings.Join(locParts, ", "),
			Status:      strings.TrimSpace(ev.Status),
			Description: desc,
		})
	}
	code := normalizeDHLStatusCode(sh.Status.StatusCode, sh.Status.Description)
	origin := strings.Trim(strings.Join([]string{sh.Origin.Address.AddressLocality, sh.Origin.Address.CountryCode}, ", "), ", ")
	dest := strings.Trim(strings.Join([]string{sh.Destination.Address.AddressLocality, sh.Destination.Address.CountryCode}, ", "), ", ")
	return &model.TradeTrackingResult{
		Provider:          "dhl",
		StatusCode:        code,
		StatusLabel:       trackingStatusLabel(code),
		Origin:            origin,
		Destination:       dest,
		EstimatedDelivery: formatTrackingTimestamp(sh.EstimatedTimeOfDelivery),
		Events:            events,
	}, nil
}

func normalizeDHLStatusCode(statusCode, desc string) string {
	s := strings.ToLower(strings.TrimSpace(statusCode))
	d := strings.ToLower(strings.TrimSpace(desc))
	switch s {
	case "delivered":
		return "delivered"
	case "failure":
		return "exception"
	case "pre-transit":
		return "picked_up"
	case "transit":
		if strings.Contains(d, "with delivery courier") || strings.Contains(d, "out for delivery") {
			return "out_for_delivery"
		}
		return "in_transit"
	default:
		if strings.Contains(d, "delivered") {
			return "delivered"
		}
		return "in_transit"
	}
}

// --- Provider 2: Kuaidi100 Real-Time Query API (SF Express + Domestic + DHL) ---
func (s *TradeService) queryKuaidi100API(
	ctx context.Context,
	customer, key string,
	spec carrierSpec,
	trackingNo, phoneTail string,
) (*model.TradeTrackingResult, error) {
	paramObj := map[string]string{
		"com": spec.Code,
		"num": trackingNo,
	}
	if spec.NeedsPhone && phoneTail != "" {
		paramObj["phone"] = phoneTail
	}
	paramBytes, _ := json.Marshal(paramObj)
	paramStr := string(paramBytes)
	sum := md5.Sum([]byte(paramStr + key + customer))
	sign := strings.ToUpper(hex.EncodeToString(sum[:]))

	form := url.Values{}
	form.Set("customer", customer)
	form.Set("sign", sign)
	form.Set("param", paramStr)

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://poll.kuaidi100.com/poll/query.do", strings.NewReader(form.Encode()))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")

	resp, err := s.trackingHTTPClient(false).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("快递100 HTTP %d", resp.StatusCode)
	}
	return parseKuaidi100Response(body)
}

func parseKuaidi100Response(body []byte) (*model.TradeTrackingResult, error) {
	var payload struct {
		Message string `json:"message"`
		State   string `json:"state"`
		Status  string `json:"status"`
		Result  *bool  `json:"result"`
		Data    []struct {
			Time    string `json:"time"`
			FTime   string `json:"ftime"`
			Context string `json:"context"`
			Area    string `json:"areaName"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, fmt.Errorf("解析快递100响应失败: %w", err)
	}
	if payload.Result != nil && !*payload.Result {
		return nil, fmt.Errorf("%s", firstNonEmptyTrade(payload.Message, "未查到物流轨迹（顺丰请确认填写收/寄件人手机号后4位）"))
	}
	if payload.Status != "" && payload.Status != "200" {
		return nil, fmt.Errorf("%s", firstNonEmptyTrade(payload.Message, "快递100返回状态 "+payload.Status))
	}
	events := make([]model.TradeTrackingEvent, 0, len(payload.Data))
	for _, item := range payload.Data {
		events = append(events, model.TradeTrackingEvent{
			Time:        firstNonEmptyTrade(item.FTime, item.Time),
			Location:    strings.TrimSpace(item.Area),
			Description: strings.TrimSpace(item.Context),
		})
	}
	code := "in_transit"
	switch strings.TrimSpace(payload.State) {
	case "0":
		code = "in_transit"
	case "1":
		code = "picked_up"
	case "2", "4", "6":
		code = "exception"
	case "3":
		code = "delivered"
	case "5":
		code = "out_for_delivery"
	default:
		if len(events) == 0 {
			code = "pending"
		}
	}
	return &model.TradeTrackingResult{
		Provider:    "kuaidi100",
		StatusCode:  code,
		StatusLabel: trackingStatusLabel(code),
		Events:      events,
	}, nil
}

// --- Provider 3: Kdniao Instant Query API ---
func (s *TradeService) queryKdniaoAPI(
	ctx context.Context,
	ebusinessID, apiKey string,
	spec carrierSpec,
	trackingNo, phoneTail string,
) (*model.TradeTrackingResult, error) {
	reqData := map[string]string{
		"ShipperCode":  spec.KdniaoCode,
		"LogisticCode": trackingNo,
	}
	if spec.NeedsPhone && phoneTail != "" {
		reqData["CustomerName"] = phoneTail
	}
	dataBytes, _ := json.Marshal(reqData)
	dataStr := string(dataBytes)
	md5Sum := md5.Sum([]byte(dataStr + apiKey))
	dataSign := base64.StdEncoding.EncodeToString([]byte(hex.EncodeToString(md5Sum[:])))

	form := url.Values{}
	form.Set("RequestData", dataStr)
	form.Set("EBusinessID", ebusinessID)
	form.Set("RequestType", "1002")
	form.Set("DataSign", dataSign)
	form.Set("DataType", "2")

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.kdniao.com/Ebusiness/EbusinessOrderHandle.aspx", strings.NewReader(form.Encode()))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")

	resp, err := s.trackingHTTPClient(false).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("快递鸟 HTTP %d", resp.StatusCode)
	}
	var payload struct {
		Success bool   `json:"Success"`
		Reason  string `json:"Reason"`
		State   string `json:"State"`
		Traces  []struct {
			AcceptTime    string `json:"AcceptTime"`
			AcceptStation string `json:"AcceptStation"`
			Location      string `json:"Location"`
		} `json:"Traces"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, fmt.Errorf("解析快递鸟响应失败: %w", err)
	}
	if !payload.Success {
		return nil, fmt.Errorf("%s", firstNonEmptyTrade(payload.Reason, "快递鸟查询失败"))
	}
	// Kdniao returns oldest-first; reverse so newest is first.
	events := make([]model.TradeTrackingEvent, 0, len(payload.Traces))
	for i := len(payload.Traces) - 1; i >= 0; i-- {
		tr := payload.Traces[i]
		events = append(events, model.TradeTrackingEvent{
			Time:        strings.TrimSpace(tr.AcceptTime),
			Location:    strings.TrimSpace(tr.Location),
			Description: strings.TrimSpace(tr.AcceptStation),
		})
	}
	code := "in_transit"
	switch strings.TrimSpace(payload.State) {
	case "0":
		code = "pending"
	case "1":
		code = "picked_up"
	case "2":
		code = "in_transit"
	case "3":
		code = "delivered"
	case "4":
		code = "exception"
	}
	return &model.TradeTrackingResult{
		Provider:    "kdniao",
		StatusCode:  code,
		StatusLabel: trackingStatusLabel(code),
		Events:      events,
	}, nil
}

// --- Provider 4: 17TRACK API v2.2 (DHL, FedEx, UPS, SF Express & 2500+ carriers) ---
func (s *TradeService) query17TrackAPI(
	ctx context.Context,
	apiKey string,
	spec carrierSpec,
	trackingNo string,
	useProxy bool,
) (*model.TradeTrackingResult, error) {
	client := s.trackingHTTPClient(useProxy)
	post17 := func(endpoint string, payload any) ([]byte, error) {
		raw, _ := json.Marshal(payload)
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(raw))
		if err != nil {
			return nil, err
		}
		req.Header.Set("17token", apiKey)
		req.Header.Set("Content-Type", "application/json")
		resp, err := client.Do(req)
		if err != nil {
			return nil, err
		}
		defer resp.Body.Close()
		body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
		if err != nil {
			return nil, err
		}
		if resp.StatusCode == http.StatusUnauthorized {
			return nil, fmt.Errorf("17TRACK API Token 无效")
		}
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
		}
		return body, nil
	}

	item := map[string]any{"number": trackingNo}
	if spec.Track17 > 0 {
		item["carrier"] = spec.Track17
	}
	// Fetch first; if not registered yet, register once and re-query.
	body, err := post17("https://api.17track.net/track/v2.2/gettrackinfo", []any{item})
	if err != nil {
		return nil, err
	}
	parsed, needRegister, parseErr := parse17TrackResponse(body)
	if parseErr == nil && !needRegister {
		return parsed, nil
	}
	if needRegister {
		if _, regErr := post17("https://api.17track.net/track/v2.2/register", []any{item}); regErr != nil {
			return nil, regErr
		}
		timer := time.NewTimer(1200 * time.Millisecond)
		select {
		case <-ctx.Done():
			timer.Stop()
			return nil, ctx.Err()
		case <-timer.C:
		}
		body, err = post17("https://api.17track.net/track/v2.2/gettrackinfo", []any{item})
		if err != nil {
			return nil, err
		}
		parsed, _, parseErr = parse17TrackResponse(body)
		if parseErr != nil {
			return nil, parseErr
		}
		return parsed, nil
	}
	return nil, parseErr
}

func parse17TrackResponse(body []byte) (*model.TradeTrackingResult, bool, error) {
	var payload struct {
		Code int `json:"code"`
		Data struct {
			Accepted []struct {
				Number    string `json:"number"`
				TrackInfo struct {
					LatestStatus struct {
						Status string `json:"status"`
					} `json:"latest_status"`
					Tracking struct {
						Providers []struct {
							Events []struct {
								TimeISO     string `json:"time_iso"`
								TimeRaw     struct {
									Date string `json:"date"`
									Time string `json:"time"`
								} `json:"time_raw"`
								Description string `json:"description"`
								Location    string `json:"location"`
								Stage       string `json:"stage"`
							} `json:"events"`
						} `json:"providers"`
					} `json:"tracking"`
				} `json:"track_info"`
			} `json:"accepted"`
			Rejected []struct {
				Error struct {
					Code    int    `json:"code"`
					Message string `json:"message"`
				} `json:"error"`
			} `json:"rejected"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, false, fmt.Errorf("解析 17TRACK 响应失败: %w", err)
	}
	if len(payload.Data.Accepted) == 0 {
		if len(payload.Data.Rejected) > 0 {
			// Error code -18019902 means tracking number not registered yet in 17TRACK.
			if payload.Data.Rejected[0].Error.Code == -18019902 {
				return nil, true, nil
			}
			return nil, false, fmt.Errorf("%s", firstNonEmptyTrade(payload.Data.Rejected[0].Error.Message, "17TRACK 未查到单号"))
		}
		return nil, false, fmt.Errorf("17TRACK 暂未返回轨迹")
	}
	acc := payload.Data.Accepted[0]
	events := make([]model.TradeTrackingEvent, 0)
	for _, prov := range acc.TrackInfo.Tracking.Providers {
		for _, ev := range prov.Events {
			tStr := formatTrackingTimestamp(ev.TimeISO)
			if tStr == "" {
				tStr = strings.TrimSpace(ev.TimeRaw.Date + " " + ev.TimeRaw.Time)
			}
			events = append(events, model.TradeTrackingEvent{
				Time:        tStr,
				Location:    strings.TrimSpace(ev.Location),
				Status:      strings.TrimSpace(ev.Stage),
				Description: strings.TrimSpace(ev.Description),
			})
		}
	}
	code := "in_transit"
	switch strings.ToLower(strings.TrimSpace(acc.TrackInfo.LatestStatus.Status)) {
	case "delivered":
		code = "delivered"
	case "outfordelivery":
		code = "out_for_delivery"
	case "intransit":
		code = "in_transit"
	case "infomissing", "notfound":
		code = "pending"
	case "deliveryfailure", "exception", "expired", "undelivered":
		code = "exception"
	}
	return &model.TradeTrackingResult{
		Provider:    "17track",
		StatusCode:  code,
		StatusLabel: trackingStatusLabel(code),
		Events:      events,
	}, false, nil
}

func formatTrackingTimestamp(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	// RFC3339 carries an explicit timezone offset and can safely convert to local time.
	if t, err := time.Parse(time.RFC3339, s); err == nil {
		return t.Local().Format("2006-01-02 15:04")
	}
	// Timezone-less strings (e.g. DHL station local time or Kuaidi100 China time)
	// must NOT be re-interpreted as UTC and shifted by server timezone offset.
	for _, layout := range []string{"2006-01-02T15:04:05", "2006-01-02 15:04:05"} {
		if t, err := time.Parse(layout, s); err == nil {
			return t.Format("2006-01-02 15:04")
		}
	}
	return s
}
