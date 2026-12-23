package model

import "time"

// TradeOrdoroStatus tells the current user whether they can use Ordoro.
type TradeOrdoroStatus struct {
	Configured  bool   `json:"configured"`
	CompanyName string `json:"company_name"`
	CanManage   bool   `json:"can_manage"`
}

// TradeOrdoroAccount is an employee's Ordoro API key pair; the secret never
// leaves the server.
type TradeOrdoroAccount struct {
	UserID       int64      `json:"user_id"`
	APIKey       string     `json:"-"`
	APIKeyMasked string     `json:"api_key_masked"`
	CompanyName  string     `json:"company_name"`
	Enabled      bool       `json:"enabled"`
	LastImportAt *time.Time `json:"last_import_at,omitempty"`
	UpdatedAt    time.Time  `json:"updated_at"`
	// Encrypted secret, loaded only for building the API client.
	SecretEncrypted string `json:"-"`
}

// SaveTradeOrdoroAccountRequest sets an employee's key pair. An empty secret
// keeps the stored one, so the account can be switched on and off.
type SaveTradeOrdoroAccountRequest struct {
	APIKey    string `json:"api_key"`
	APISecret string `json:"api_secret"`
	Enabled   bool   `json:"enabled"`
}

// TradeOrdoroPreview lists Ordoro orders and what importing each would do,
// before anything is saved.
type TradeOrdoroPreview struct {
	Since       string           `json:"since"`
	Total       int              `json:"total"`
	CompanyName string           `json:"company_name"`
	Currency    string           `json:"currency"`
	Rows        []TradeOrdoroRow `json:"rows"`
	Warnings    []string         `json:"warnings"`
}

type TradeOrdoroLine struct {
	UnitPrice   float64 `json:"unit_price,omitempty"`
	SKU         string  `json:"sku"`
	ProductName string  `json:"product_name"`
	Quantity    float64 `json:"quantity"`
}

const (
	// A shipped Ordoro order becomes a deal order with its amount.
	TradeOrdoroActionDeal = "deal"
	// An order not shipped yet (or cancelled) is kept as a record without
	// prices or payments and is not counted as a deal.
	TradeOrdoroActionRecord = "record"
	// A record imported earlier whose Ordoro order has shipped since.
	TradeOrdoroActionUpgrade = "upgrade"
	// A record imported earlier whose Ordoro order was cancelled since.
	TradeOrdoroActionCancel = "cancel"
	// An already-imported active order in ERP whose Ordoro order now carries a
	// tracking number (DHL / UPS / FedEx / etc.) or shipped status not yet synced.
	TradeOrdoroActionSyncTracking = "sync_tracking"
	// An already-imported order explicitly re-imported to refresh its Ordoro
	// bundled gross total / PayPal fee / pricing mode while keeping costs.
	TradeOrdoroActionReimport = "reimport"
)

type TradeOrdoroRow struct {
	OrderNumber string `json:"order_number"`
	// Number the sales channel knows the order by, e.g. 1-31822.
	CartOrderID     string            `json:"cart_order_id"`
	Status          string            `json:"status"`
	PlacedDate      string            `json:"placed_date"`
	SalesChannel    string            `json:"sales_channel"`
	ShipToName      string            `json:"ship_to_name"`
	ShipToCompany   string            `json:"ship_to_company"`
	Country         string            `json:"country"`
	ShippingAddress string            `json:"shipping_address"`
	Lines           []TradeOrdoroLine `json:"lines"`
	// GrossAmount is the raw customer payment recorded in Ordoro internal notes
	// (e.g. $667.80 = (goods + shipping) * 1.05 including 5% PayPal fee).
	GrossAmount      float64 `json:"gross_amount"`
	GoodsAmount      float64 `json:"goods_amount"`
	FreightAmount    float64 `json:"freight_amount,omitempty"`
	PaymentFeeAmount float64 `json:"payment_fee_amount"`
	FeeIncluded      bool    `json:"fee_included"`
	// "notes" when read from the internal note ($667.80), "lines" when
	// summed from line prices, empty when Ordoro has no amount.
	AmountSource   string `json:"amount_source"`
	Carrier        string `json:"carrier"`
	TrackingNumber string `json:"tracking_number"`
	ShipDate       string `json:"ship_date"`
	CustomerNotes  string `json:"customer_notes"`
	// Existing customer for the ship-to party and for the sales channel.
	MatchedCustomerID   int64   `json:"matched_customer_id,omitempty"`
	MatchedCustomerName string  `json:"matched_customer_name,omitempty"`
	ChannelCustomerID   int64   `json:"channel_customer_id,omitempty"`
	ChannelCustomerName string  `json:"channel_customer_name,omitempty"`
	ImportKey           string  `json:"import_key"`
	ExistingOrderID        int64   `json:"existing_order_id,omitempty"`
	ExistingOrderNo        string  `json:"existing_order_no,omitempty"`
	ExistingStage          string  `json:"existing_stage,omitempty"`
	ExistingTracking       string  `json:"existing_tracking,omitempty"`
	ExistingShippingStatus string  `json:"existing_shipping_status,omitempty"`
	ExistingPricingMode    string  `json:"existing_pricing_mode,omitempty"`
	ExistingGrossAmount float64 `json:"existing_gross_amount,omitempty"`
	MatchType           string  `json:"match_type,omitempty"`
	MatchReason         string  `json:"match_reason,omitempty"`
	ExistingInTrash     bool    `json:"existing_in_trash,omitempty"`
	CanLinkExisting     bool    `json:"can_link_existing,omitempty"`
	CanReimport         bool    `json:"can_reimport,omitempty"`
	// What importing does; empty when there is nothing to do.
	Action     string   `json:"action"`
	Skip       bool     `json:"skip"`
	SkipReason string   `json:"skip_reason,omitempty"`
	Problems   []string `json:"problems"`
}

const (
	// One customer named after the Ordoro sales channel (the reseller that
	// pays for the orders); the ship-to party stays in the order title.
	TradeOrdoroCustomerChannel = "channel"
	// One customer per ship-to company or person.
	TradeOrdoroCustomerShipTo = "ship_to"
)

type TradeOrdoroApplyRequest struct {
	Since        string   `json:"since"`
	CustomerMode string   `json:"customer_mode"`
	ExchangeRate float64  `json:"exchange_rate"`
	FeeIncluded  *bool    `json:"fee_included,omitempty"`
	FeePercent   *float64 `json:"fee_percent,omitempty"`
	// Salesperson owning customers created by the import; 0 is the importer.
	OwnerID int64                   `json:"owner_id"`
	Orders  []TradeOrdoroApplyOrder `json:"orders"`
}

type TradeOrdoroApplyOrder struct {
	Paid          bool     `json:"paid"`
	OrderNumber   string   `json:"order_number"`
	DealDate      string   `json:"deal_date"`
	GrossAmount   float64  `json:"gross_amount,omitempty"`
	GoodsAmount   float64  `json:"goods_amount"`
	FreightAmount float64  `json:"freight_amount,omitempty"`
	FeeIncluded   *bool    `json:"fee_included,omitempty"`
	FeePercent    *float64 `json:"fee_percent,omitempty"`
	ForceReimport bool     `json:"force_reimport,omitempty"`
}

type TradeOrdoroImportResult struct {
	Created int                          `json:"created"`
	Updated int                          `json:"updated"`
	Skipped int                          `json:"skipped"`
	Failed  int                          `json:"failed"`
	Months  []string                     `json:"months"`
	Rows    []TradeOrdoroImportRowResult `json:"rows"`
}

type TradeOrdoroImportRowResult struct {
	OrderNumber string `json:"order_number"`
	// created, updated, skipped or failed.
	Status  string `json:"status"`
	OrderID int64  `json:"order_id,omitempty"`
	OrderNo string `json:"order_no,omitempty"`
	Message string `json:"message,omitempty"`
}

// TradeImportedOrder is an order already holding an import key or matched signal.
type TradeImportedOrder struct {
	ID                int64
	OwnerID           int64
	OrderNo           string
	Stage             string
	Dealt             bool
	Deleted           bool
	OrdoroOrderNumber string
	PricingMode       string
	OrdoroGrossAmount float64
	MatchedToken      string
	TrackingNumbers   []string
	ShippingStatus    string
	ParcelCount       int
}

type TradeOrdoroPackingListProfile struct {
	ID                 int64  `json:"id"`
	Name               string `json:"name"`
	IsDefault          bool   `json:"is_default"`
	CustomText         string `json:"custom_text,omitempty"`
	Email              string `json:"email,omitempty"`
	Phone              string `json:"phone,omitempty"`
	Website            string `json:"website,omitempty"`
	Footer             string `json:"footer,omitempty"`
	ShipFromAliasName  string `json:"ship_from_alias_name,omitempty"`
	CustomerNotesLabel string `json:"customer_notes_label,omitempty"`
	LogoHash           string `json:"logo_hash,omitempty"`
}

type TradeOrdoroOrderInfo struct {
	OrderID              int64                           `json:"order_id"`
	OrderNo              string                          `json:"order_no"`
	OrdoroOrderNumber    string                          `json:"ordoro_order_number"`
	OrdoroAccountUserID  *int64                          `json:"ordoro_account_user_id,omitempty"`
	Status               string                          `json:"status,omitempty"`
	SalesChannel         string                          `json:"sales_channel,omitempty"`
	Country              string                          `json:"country,omitempty"`
	ShipToName           string                          `json:"ship_to_name,omitempty"`
	ShipToCompany        string                          `json:"ship_to_company,omitempty"`
	ShippingAddress      string                          `json:"shipping_address,omitempty"`
	Carrier              string                          `json:"carrier,omitempty"`
	ShippingMethod       string                          `json:"shipping_method,omitempty"`
	TrackingNumber       string                          `json:"tracking_number,omitempty"`
	TrackingURL          string                          `json:"tracking_url,omitempty"`
	ShipDate             string                          `json:"ship_date,omitempty"`
	Barcode              string                          `json:"barcode,omitempty"`
	HasOrdoroLabel       bool                            `json:"has_ordoro_label"`
	HasAdditionalDocs    bool                            `json:"has_additional_docs"`
	LabelSource          string                          `json:"label_source,omitempty"`
	SiblingOrderNumbers  []string                        `json:"sibling_order_numbers,omitempty"`
	Lines                []TradeOrdoroLine               `json:"lines"`
	PackingLists         []TradeOrdoroPackingListProfile `json:"packing_lists,omitempty"`
	DefaultPackingListID int64                           `json:"default_packing_list_id,omitempty"`
	HasOrdoroAccount     bool                            `json:"has_ordoro_account"`
	Warning              string                          `json:"warning,omitempty"`
}

type TradeOrdoroSearchHit struct {
	OrderNumber    string            `json:"order_number"`
	CartOrderID    string            `json:"cart_order_id,omitempty"`
	Status         string            `json:"status"`
	PlacedDate     string            `json:"placed_date,omitempty"`
	ShipToName     string            `json:"ship_to_name,omitempty"`
	ShipToCompany  string            `json:"ship_to_company,omitempty"`
	Country        string            `json:"country,omitempty"`
	Carrier        string            `json:"carrier,omitempty"`
	TrackingNumber string            `json:"tracking_number,omitempty"`
	HasLabel       bool              `json:"has_label"`
	Lines          []TradeOrdoroLine `json:"lines"`
}

type LinkTradeOrdoroRequest struct {
	OrdoroOrderNumber string `json:"ordoro_order_number"`
}

type BatchOrdoroLabelRequest struct {
	OrderIDs      []int64 `json:"order_ids" binding:"required,min=1"`
	PDFType       string  `json:"pdf_type"`
	PackingListID int64   `json:"packing_list_id,omitempty"`
}
