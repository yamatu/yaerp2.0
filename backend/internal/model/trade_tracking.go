package model

import "time"

type TradeTrackingEvent struct {
	Time        string `json:"time"`
	Location    string `json:"location,omitempty"`
	Status      string `json:"status,omitempty"`
	Description string `json:"description"`
}

type TradeTrackingResult struct {
	Leg               string               `json:"leg"` // "domestic" | "forwarder" | "parcel" | "adhoc"
	ParcelNo          int                  `json:"parcel_no,omitempty"`
	Carrier           string               `json:"carrier"`
	CarrierCode       string               `json:"carrier_code"`
	CarrierName       string               `json:"carrier_name"`
	TrackingNo        string               `json:"tracking_no"`
	PhoneTail         string               `json:"phone_tail,omitempty"`
	NeedsPhoneTail    bool                 `json:"needs_phone_tail,omitempty"`
	Provider          string               `json:"provider"` // "dhl" | "kuaidi100" | "kdniao" | "17track" | "direct_link"
	StatusCode        string               `json:"status_code"` // "pending" | "picked_up" | "in_transit" | "out_for_delivery" | "delivered" | "exception" | "unknown"
	StatusLabel       string               `json:"status_label"`
	Origin            string               `json:"origin,omitempty"`
	Destination       string               `json:"destination,omitempty"`
	EstimatedDelivery string               `json:"estimated_delivery,omitempty"`
	LastEventTime     string               `json:"last_event_time,omitempty"`
	LastEventText     string               `json:"last_event_text,omitempty"`
	Events            []TradeTrackingEvent `json:"events"`
	OfficialURL       string               `json:"official_url"`
	UniversalURL      string               `json:"universal_url"`
	FromCache         bool                 `json:"from_cache"`
	FetchedAt         *time.Time           `json:"fetched_at,omitempty"`
	Error             string               `json:"error,omitempty"`
	ConfiguredLiveAPI bool                 `json:"configured_live_api"`
}

type TradeOrderTrackingResponse struct {
	OrderID             int64                 `json:"order_id"`
	OrderNo             string                `json:"order_no"`
	DeliveryScope       string                `json:"delivery_scope"`
	ConfiguredProviders []string              `json:"configured_providers"`
	Shipments           []TradeTrackingResult `json:"shipments"`
}

type TradeTrackingQueryRequest struct {
	Carrier    string `json:"carrier"`
	TrackingNo string `json:"tracking_no" binding:"required"`
	PhoneTail  string `json:"phone_tail"`
	Refresh    bool   `json:"refresh"`
}

// TradeTrackingSettingsRecord stores encrypted credentials in DB.
type TradeTrackingSettingsRecord struct {
	DHLAPIKeyEncrypted     string
	Track17APIKeyEncrypted string
	Kuaidi100Customer      string
	Kuaidi100KeyEncrypted  string
	KdniaoEBusinessID      string
	KdniaoAPIKeyEncrypted  string
	UseProxyForIntl        bool
	UpdatedAt              time.Time
}

// TradeTrackingSettingsView is returned to admins only; secrets are NEVER exposed in plaintext.
type TradeTrackingSettingsView struct {
	DHLConfigured       bool      `json:"dhl_configured"`
	Track17Configured   bool      `json:"track17_configured"`
	Kuaidi100Customer   string    `json:"kuaidi100_customer"`
	Kuaidi100Configured bool      `json:"kuaidi100_configured"`
	KdniaoEBusinessID   string    `json:"kdniao_ebusiness_id"`
	KdniaoConfigured    bool      `json:"kdniao_configured"`
	UseProxyForIntl     bool      `json:"use_proxy_for_intl"`
	UpdatedAt           time.Time `json:"updated_at"`
}

type UpdateTradeTrackingSettingsRequest struct {
	DHLAPIKey         *string `json:"dhl_api_key"`
	ClearDHLAPIKey    bool    `json:"clear_dhl_api_key"`
	Track17APIKey     *string `json:"track17_api_key"`
	ClearTrack17Key   bool    `json:"clear_track17_api_key"`
	Kuaidi100Customer *string `json:"kuaidi100_customer"`
	Kuaidi100Key      *string `json:"kuaidi100_key"`
	ClearKuaidi100Key bool    `json:"clear_kuaidi100_key"`
	KdniaoEBusinessID *string `json:"kdniao_ebusiness_id"`
	KdniaoAPIKey      *string `json:"kdniao_api_key"`
	ClearKdniaoKey    bool    `json:"clear_kdniao_api_key"`
	UseProxyForIntl   *bool   `json:"use_proxy_for_intl"`
}
