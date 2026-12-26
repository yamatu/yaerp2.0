package model

import (
	"encoding/json"
	"time"
)

const (
	TradeStageInquiry       = "inquiry"
	TradeStageSupplierQuote = "supplier_quote"
	TradeStageQuotation     = "quotation"
	TradeStagePurchase      = "purchase"
	TradeStageReceiving     = "receiving"
	TradeStageInspection    = "inspection"
	TradeStagePacking       = "packing"
	TradeStageForwarder     = "forwarder"
	TradeStageShipment      = "shipment"
	TradeStageCompleted     = "completed"
	TradeStageCancelled     = "cancelled"

	TradeForwarderStatusPending  = "待发货代"
	TradeForwarderStatusSent     = "已发往货代"
	TradeForwarderStatusReceived = "货代已签收"

	TradeDeliveryScopeInternational = "international"
	TradeDeliveryScopeDomestic      = "domestic"

	TradePaymentRecordAccessNone = "none"
	TradePaymentRecordAccessOwn  = "own"
	TradePaymentRecordAccessAll  = "all"

	TradeCustomerCooperationUnconverted = "unconverted"
	TradeCustomerCooperationCooperating = "cooperating"

	TradeShortageSettlementNone     = ""
	TradeShortageSettlementRefunded = "refunded"
	TradeShortageSettlementCredit   = "credit"

	TradeCreditEntryShortage     = "shortage_credit"
	TradeCreditEntryOrderApply   = "order_apply"
	TradeCreditEntryRefundPayout = "refund_payout"
	TradeCreditEntryManualAdjust = "manual_adjust"
)

type TradeSupplier struct {
	ID              int64     `json:"id"`
	SupplierCode    string    `json:"supplier_code"`
	OwnerID         int64     `json:"owner_id"`
	OwnerName       string    `json:"owner_name"`
	Name            string    `json:"name"`
	CompanyName     string    `json:"company_name"`
	ContactName     string    `json:"contact_name"`
	Phone           string    `json:"phone"`
	Email           string    `json:"email"`
	WhatsApp        string    `json:"whatsapp"`
	Country         string    `json:"country"`
	DefaultCurrency string    `json:"default_currency"`
	PaymentMethod   string    `json:"payment_method"`
	WebsiteName     string    `json:"website_name"`
	Status          string    `json:"status"`
	Notes           string    `json:"notes"`
	CreatedAt       time.Time `json:"created_at"`
	UpdatedAt       time.Time `json:"updated_at"`
}

type TradeCustomer struct {
	ID                 int64     `json:"id"`
	CustomerCode       string    `json:"customer_code"`
	OwnerID            int64     `json:"owner_id"`
	OwnerName          string    `json:"owner_name"`
	Name               string    `json:"name"`
	CompanyName        string    `json:"company_name"`
	Country            string    `json:"country"`
	Region             string    `json:"region"`
	ContactName        string    `json:"contact_name"`
	Email              string    `json:"email"`
	Phone              string    `json:"phone"`
	Source              string                       `json:"source"`
	Status              string                       `json:"status"`
	CooperationStage    string                       `json:"cooperation_stage"`
	FirstOrderAt        *time.Time                   `json:"first_order_at,omitempty"`
	CustomerLevel       string                       `json:"customer_level"`
	WhatsAppAccountID   *int64                       `json:"whatsapp_account_id,omitempty"`
	WhatsAppChatID      string                       `json:"whatsapp_chat_id"`
	WhatsAppChatName    string                       `json:"whatsapp_chat_name"`
	AvatarURL           string                       `json:"avatar_url"`
	ChannelID           *int64                       `json:"channel_id,omitempty"`
	Tags                []string                     `json:"tags"`
	Notes               string                       `json:"notes"`
	OrderCount          int64                        `json:"order_count"`
	OpenOrderCount      int64                        `json:"open_order_count"`
	ConfirmedOrderCount int64                        `json:"confirmed_order_count"`
	QuoteCount          int64                        `json:"quote_count"`
	CreditBalances      []TradeCustomerCreditBalance `json:"credit_balances,omitempty"`
	IntegrationWarning  string                       `json:"integration_warning,omitempty"`
	CreatedAt           time.Time                    `json:"created_at"`
	UpdatedAt           time.Time                    `json:"updated_at"`
}

type TradeCustomerFilter struct {
	Search           string
	CooperationStage string // "cooperating" | "unconverted" | "all"
	OwnerID          int64
}

const (
	TradePricingModeItemized      = "itemized"
	TradePricingModeOrdoroBundled = "ordoro_bundled"
)

type TradeCustomerCreditBalance struct {
	Currency string  `json:"currency"`
	Balance  float64 `json:"balance"`
}

type TradeCustomerCreditEntry struct {
	ID            int64     `json:"id"`
	CustomerID    int64     `json:"customer_id"`
	OrderID       *int64    `json:"order_id,omitempty"`
	OrderNo       string    `json:"order_no,omitempty"`
	OrderItemID   *int64    `json:"order_item_id,omitempty"`
	SKU           string    `json:"sku,omitempty"`
	EntryType     string    `json:"entry_type"`
	Currency      string    `json:"currency"`
	Amount        float64   `json:"amount"`
	Note          string    `json:"note"`
	CreatedBy     int64     `json:"created_by"`
	CreatedByName string    `json:"created_by_name"`
	CreatedAt     time.Time `json:"created_at"`
}

type TradeCustomerCreditLedger struct {
	CustomerID   int64                        `json:"customer_id"`
	CustomerName string                       `json:"customer_name"`
	Balances     []TradeCustomerCreditBalance `json:"balances"`
	Entries      []TradeCustomerCreditEntry   `json:"entries"`
}

type SettleTradeItemShortageRequest struct {
	CancelledQuantity float64 `json:"cancelled_quantity" binding:"gte=0"`
	// "" (restore) | "refunded" (refunded directly to customer) | "credit" (keep as customer balance for next order)
	Settlement    string  `json:"settlement"`
	FreightRefund float64 `json:"freight_refund" binding:"gte=0"`
	Reason        string  `json:"reason"`
}

type CreateTradeCustomerCreditEntryRequest struct {
	// "refund_payout" (payout credit back to customer) | "manual_adjust" (+ or - balance)
	EntryType string  `json:"entry_type" binding:"required"`
	Currency  string  `json:"currency"`
	Amount    float64 `json:"amount" binding:"required"`
	Note      string  `json:"note"`
}

type TradeCustomerDeleteRequest struct {
	ID              int64      `json:"id"`
	CustomerID      int64      `json:"customer_id"`
	CustomerCode    string     `json:"customer_code"`
	CustomerName    string     `json:"customer_name"`
	CustomerCompany string     `json:"customer_company"`
	RequestedBy     *int64     `json:"requested_by,omitempty"`
	RequesterName   string     `json:"requester_name"`
	Reason          string     `json:"reason"`
	Status          string     `json:"status"`
	DecidedBy       *int64     `json:"decided_by,omitempty"`
	DeciderName     string     `json:"decider_name"`
	DecisionComment string     `json:"decision_comment"`
	RequestedAt     time.Time  `json:"requested_at"`
	DecidedAt       *time.Time `json:"decided_at,omitempty"`
	UpdatedAt       time.Time  `json:"updated_at"`
}

type TradeOrderItem struct {
	ID               int64          `json:"id"`
	OrderID          int64          `json:"order_id"`
	LineNo           int            `json:"line_no"`
	SKU              string         `json:"sku"`
	ProductName      string         `json:"product_name"`
	Description      string         `json:"description"`
	Specification    string         `json:"specification"`
	Quantity         float64        `json:"quantity"`
	Unit             string         `json:"unit"`
	TargetPrice      float64        `json:"target_price"`
	QuotedPrice         float64        `json:"quoted_price"`
	SupplierName        string         `json:"supplier_name"`
	SupplierWebsiteName string         `json:"supplier_website_name,omitempty"`
	SupplierLink        string         `json:"supplier_link,omitempty"`
	PurchaseCurrency    string         `json:"purchase_currency"`
	PurchasePrice       float64        `json:"purchase_price"`
	WeightKG         float64        `json:"weight_kg,omitempty"`
	ReceivedQuantity float64        `json:"received_quantity"`
	AcceptedQuantity float64        `json:"accepted_quantity"`
	PackedQuantity   float64        `json:"packed_quantity"`
	CartonCount      int            `json:"carton_count"`
	HSCode           string         `json:"hs_code"`
	GrossWeight      float64        `json:"gross_weight"`
	NetWeight        float64        `json:"net_weight"`
	Status           string         `json:"status"`
	WorkflowData     map[string]any `json:"workflow_data,omitempty"`
	// Freight charged to the customer for this line, in the order currency.
	FreightAmount float64 `json:"freight_amount"`
	// Out-of-stock / cancelled quantity on this line (excluded from active revenue, cost, and profit).
	CancelledQuantity   float64          `json:"cancelled_quantity"`
	CancelSettlement    string           `json:"cancel_settlement,omitempty"`
	CancelFreightRefund float64          `json:"cancel_freight_refund"`
	CancelReason        string           `json:"cancel_reason,omitempty"`
	Images              []TradeItemImage `json:"images,omitempty"`
	CreatedAt           time.Time        `json:"created_at"`
	UpdatedAt           time.Time        `json:"updated_at"`
}

type TradeItemImage struct {
	ID           int64  `json:"id"`
	OrderID      int64  `json:"order_id"`
	OrderItemID  int64  `json:"order_item_id"`
	AttachmentID int64  `json:"attachment_id"`
	ContentHash  string `json:"-"`
	URL          string `json:"url"`
	ThumbnailURL string `json:"thumbnail_url"`
	Filename     string `json:"filename"`
	Source       string `json:"source"`
}

type TradeQuoteHistoryRecord struct {
	QuoteID             int64            `json:"quote_id"`
	RoundNo             int              `json:"round_no"`
	Status              string           `json:"status"`
	OrderID             int64            `json:"order_id"`
	OrderNo             string           `json:"order_no"`
	OrderTitle          string           `json:"order_title"`
	OrderStage          string           `json:"order_stage"`
	CustomerID          int64            `json:"customer_id"`
	CustomerName        string           `json:"customer_name"`
	OwnerID             int64            `json:"-"`
	OwnerName           string           `json:"owner_name"`
	OrderItemID         int64            `json:"order_item_id"`
	SKU                 string           `json:"sku"`
	ProductName         string           `json:"product_name"`
	Specification       string           `json:"specification"`
	Quantity            float64          `json:"quantity"`
	Unit                string           `json:"unit"`
	Currency            string           `json:"currency"`
	UnitPrice           float64          `json:"unit_price"`
	Amount              float64          `json:"amount"`
	QuotedAt            time.Time        `json:"quoted_at"`
	Images              []TradeItemImage `json:"images"`
	SupplierName        string           `json:"supplier_name,omitempty"`
	PurchaseCurrency    string           `json:"purchase_currency,omitempty"`
	PurchasePrice       float64          `json:"purchase_price,omitempty"`
	ExchangeRateCNY     float64          `json:"exchange_rate_cny,omitempty"`
	ProfitMarginPercent float64          `json:"profit_margin_percent,omitempty"`
	FreightAmount       float64          `json:"freight_amount,omitempty"`
	WeightKG            float64          `json:"weight_kg,omitempty"`
	Declined            bool             `json:"declined,omitempty"`
	UnitCostCNY         float64          `json:"unit_cost_cny,omitempty"`
	UnitPriceCNY        float64          `json:"unit_price_cny,omitempty"`
	UnitProfitCNY       float64          `json:"unit_profit_cny,omitempty"`
	ProfitMargin        float64          `json:"profit_margin,omitempty"`
	CostComplete        bool             `json:"cost_complete,omitempty"`
}

type TradeQuoteHistory struct {
	CanViewCost      bool                      `json:"can_view_cost"`
	CanViewSellPrice bool                      `json:"can_view_sell_price"`
	CanViewProfit    bool                      `json:"can_view_profit"`
	Records          []TradeQuoteHistoryRecord `json:"records"`
}

type TradeQuoteHistoryFilter struct {
	Search     string
	CustomerID int64
	Limit      int
}

type TradeOrderStageEvent struct {
	ID        int64          `json:"id"`
	OrderID   int64          `json:"order_id"`
	FromStage string         `json:"from_stage"`
	ToStage   string         `json:"to_stage"`
	ActorID   *int64         `json:"actor_id,omitempty"`
	ActorName string         `json:"actor_name"`
	Note      string         `json:"note"`
	Snapshot  map[string]any `json:"snapshot"`
	CreatedAt time.Time      `json:"created_at"`
}

const (
	TradeQuoteAdjustInitial                  = "initial"
	TradeQuoteAdjustSupplierBargainKeepPrice = "supplier_bargain_keep_price"
	TradeQuoteAdjustCutMarginOnly            = "cut_margin_only"
	TradeQuoteAdjustSupplierBargainKeepMargin = "supplier_bargain_keep_margin"
	TradeQuoteAdjustBothCut                  = "both_cut"
)

type TradeSupplierQuote struct {
	ID                   int64      `json:"id"`
	OrderID              int64      `json:"order_id"`
	OrderItemID          int64      `json:"order_item_id"`
	LineNo               int        `json:"line_no"`
	SheetRowIndex        int        `json:"sheet_row_index"`
	SupplierID           *int64     `json:"supplier_id,omitempty"`
	SupplierCode         string     `json:"supplier_code"`
	SupplierName         string     `json:"supplier_name"`
	SupplierWebsiteName  string     `json:"supplier_website_name,omitempty"`
	SupplierLink         string     `json:"supplier_link,omitempty"`
	SalespersonID        *int64     `json:"salesperson_id,omitempty"`
	SalespersonName      string     `json:"salesperson_name,omitempty"`
	SKU                  string     `json:"sku"`
	ProductName          string     `json:"product_name"`
	Quantity             float64    `json:"quantity,omitempty"`
	Currency             string     `json:"currency"`
	UnitPrice            float64    `json:"unit_price"`
	QuoteCurrency        string     `json:"quote_currency"`
	ExchangeRate         float64    `json:"exchange_rate"`
	MarkupPercent        float64    `json:"markup_percent"`
	QuotedUnitPrice      float64    `json:"quoted_unit_price"`
	ProfitUnitCNY        float64    `json:"profit_unit_cny"`
	ProfitTotalCNY       float64    `json:"profit_total_cny"`
	WeightKG             float64    `json:"weight_kg,omitempty"`
	RoundNo              int        `json:"round_no"`
	ParentQuoteID        *int64     `json:"parent_quote_id,omitempty"`
	AdjustMode           string     `json:"adjust_mode"`
	SheetSyncedBindingID *int64     `json:"sheet_synced_binding_id,omitempty"`
	SheetSyncedRow       int        `json:"sheet_synced_row,omitempty"`
	MOQ                  float64    `json:"moq"`
	LeadTimeDays         int        `json:"lead_time_days"`
	ValidUntil           *time.Time `json:"valid_until,omitempty"`
	IsSelected           bool       `json:"is_selected"`
	Notes                string     `json:"notes"`
	CreatedBy            int64      `json:"created_by"`
	CreatedByName        string     `json:"created_by_name"`
	CreatedAt            time.Time  `json:"created_at"`
	UpdatedAt            time.Time  `json:"updated_at"`
}

type TradeCustomerQuoteItem struct {
	OrderItemID int64   `json:"order_item_id"`
	LineNo      int     `json:"line_no"`
	SKU         string  `json:"sku"`
	ProductName string  `json:"product_name"`
	Quantity    float64 `json:"quantity"`
	Unit        string  `json:"unit"`
	UnitPrice   float64 `json:"unit_price"`
	Amount      float64 `json:"amount"`
	// Cost markup used to price this line; zero for users who may not see cost.
	MarginPercent float64 `json:"margin_percent,omitempty"`
	// Freight quoted for this line, in the quote currency.
	FreightAmount float64 `json:"freight_amount,omitempty"`
	// Optional weight of one unit, in kilograms.
	WeightKG float64 `json:"weight_kg,omitempty"`
	// The line stays quoted (and in the quote library) but the customer does
	// not buy it.
	Declined bool `json:"declined,omitempty"`
}

type TradeCustomerQuoteRound struct {
	ID                             int64                    `json:"id"`
	OrderID                        int64                    `json:"order_id"`
	RoundNo                        int                      `json:"round_no"`
	Currency                       string                   `json:"currency"`
	Status                         string                   `json:"status"`
	GoodsAmount                    float64                  `json:"goods_amount"`
	ExchangeRateCNY                float64                  `json:"exchange_rate_cny"`
	ProfitMarginPercent            float64                  `json:"profit_margin_percent"`
	FreightMode                    string                   `json:"freight_mode"`
	FreightAmount                  float64                  `json:"freight_amount"`
	TotalAmount                    float64                  `json:"total_amount"`
	TotalAmountCNY                 float64                  `json:"total_amount_cny"`
	Items                          []TradeCustomerQuoteItem `json:"items"`
	CustomerFeedback               string                   `json:"customer_feedback"`
	Notes                          string                   `json:"notes"`
	PaymentStatus                  string                   `json:"payment_status"`
	PaymentCurrency                string                   `json:"payment_currency"`
	PaidAmount                     float64                  `json:"paid_amount"`
	PaymentProofs                  []TradePaymentProof      `json:"payment_proofs,omitempty"`
	PIBankDetailsImageAttachmentID *int64                   `json:"pi_bank_details_image_attachment_id,omitempty"`
	PIBankDetailsImageContentHash  string                   `json:"-"`
	PIBankDetailsImageURL          string                   `json:"pi_bank_details_image_url,omitempty"`
	PISellerProfile                *TradePISellerProfile    `json:"pi_seller_profile,omitempty"`
	CreatedBy                      int64                    `json:"created_by"`
	CreatedByName                  string                   `json:"created_by_name"`
	SentAt                         *time.Time               `json:"sent_at,omitempty"`
	CreatedAt                      time.Time                `json:"created_at"`
	UpdatedAt                      time.Time                `json:"updated_at"`
}

// ApplyItemTotals derives the round totals from the lines the customer buys.
// Line freights replace the round freight when any line carries one; older
// rounds with a single freight keep it.
func (q *TradeCustomerQuoteRound) ApplyItemTotals() {
	goods, lineFreight, hasLineFreight := 0.0, 0.0, false
	for _, item := range q.Items {
		if item.FreightAmount > 0 {
			hasLineFreight = true
		}
		if item.Declined {
			continue
		}
		goods += item.Amount
		lineFreight += item.FreightAmount
	}
	q.GoodsAmount = goods
	switch {
	case q.FreightMode != "quoted":
		q.FreightAmount = 0
	case hasLineFreight:
		q.FreightAmount = lineFreight
	}
	q.TotalAmount = q.GoodsAmount + q.FreightAmount
	q.TotalAmountCNY = q.TotalAmount * q.ExchangeRateCNY
}

// PurchasedItems are the quoted lines the customer buys.
func (q *TradeCustomerQuoteRound) PurchasedItems() []TradeCustomerQuoteItem {
	items := make([]TradeCustomerQuoteItem, 0, len(q.Items))
	for _, item := range q.Items {
		if !item.Declined {
			items = append(items, item)
		}
	}
	return items
}

type TradeShipment struct {
	OrderID                int64      `json:"order_id"`
	BookingNo              string     `json:"booking_no"`
	Carrier                string     `json:"carrier"`
	VesselFlight           string     `json:"vessel_flight"`
	ETD                    *time.Time `json:"etd,omitempty"`
	ETA                    *time.Time `json:"eta,omitempty"`
	BLNo                   string     `json:"bl_no"`
	ShippingStatus         string     `json:"shipping_status"`
	ForwarderHub           string     `json:"forwarder_hub"`
	ForwarderName          string     `json:"forwarder_name"`
	ForwarderStatus        string     `json:"forwarder_status"`
	DomesticCarrier        string     `json:"domestic_carrier"`
	DomesticTrackingNo     string     `json:"domestic_tracking_no"`
	ForwarderSentAt        *time.Time `json:"forwarder_sent_at,omitempty"`
	ForwarderReceivedAt    *time.Time `json:"forwarder_received_at,omitempty"`
	ForwarderNotes         string     `json:"forwarder_notes"`
	ActualFreightCurrency  string     `json:"actual_freight_currency"`
	ActualFreightAmount    float64    `json:"actual_freight_amount"`
	ActualFreightToCNYRate float64    `json:"actual_freight_to_cny_rate"`
	ActualFreightNotes     string     `json:"actual_freight_notes"`
	ActualFreightConfirmed bool       `json:"actual_freight_confirmed"`
	Notes                  string     `json:"notes"`
	UpdatedAt              time.Time  `json:"updated_at"`
}

const (
	TradePhotoCategoryProduct = "product"
	TradePhotoCategoryPacking = "packing"
)

type TradeInspectionPhoto struct {
	ID                 int64     `json:"id"`
	OrderID            int64     `json:"order_id"`
	OrderItemID        *int64    `json:"order_item_id,omitempty"`
	OrderItemLineNo    *int      `json:"order_item_line_no,omitempty"`
	SKU                string    `json:"sku"`
	AttachmentID       int64     `json:"attachment_id"`
	ContentHash        string    `json:"-"`
	AttachmentURL      string    `json:"attachment_url"`
	ThumbnailURL       string    `json:"thumbnail_url"`
	Filename           string    `json:"filename"`
	Note               string    `json:"note"`
	PhotoCategory      string    `json:"photo_category"`
	UploadedBy         int64     `json:"uploaded_by"`
	UploadedByName     string    `json:"uploaded_by_name"`
	GalleryDirectoryID *int64    `json:"gallery_directory_id,omitempty"`
	CreatedAt          time.Time `json:"created_at"`
}

type TradePaymentProof struct {
	ID                 int64      `json:"id"`
	OrderID            int64      `json:"order_id"`
	QuoteID            int64      `json:"quote_id"`
	AttachmentID       int64      `json:"attachment_id"`
	ContentHash        string     `json:"-"`
	AttachmentURL      string     `json:"attachment_url"`
	ThumbnailURL       string     `json:"thumbnail_url"`
	Filename           string     `json:"filename"`
	MimeType           string     `json:"mime_type"`
	Size               int64      `json:"size"`
	Note               string     `json:"note"`
	UploadedBy         int64      `json:"uploaded_by"`
	UploadedByName     string     `json:"uploaded_by_name"`
	GalleryDirectoryID *int64     `json:"gallery_directory_id,omitempty"`
	DeletedAt          *time.Time `json:"deleted_at,omitempty"`
	DeletedByID        *int64     `json:"deleted_by_id,omitempty"`
	CreatedAt          time.Time  `json:"created_at"`
}

type TradePackingGroupItem struct {
	OrderItemID int64   `json:"order_item_id"`
	LineNo      int     `json:"line_no"`
	SKU         string  `json:"sku"`
	ProductName string  `json:"product_name"`
	Quantity    float64 `json:"quantity"`
}

// TradeParcel is one consignment of an order: a carrier and tracking number
// carrying some of the packed boxes.
type TradeParcel struct {
	ID                     int64            `json:"id"`
	OrderID                int64            `json:"order_id"`
	ParcelNo               int              `json:"parcel_no"`
	ForwarderHub           string           `json:"forwarder_hub"`
	Carrier                string           `json:"carrier"`
	TrackingNo             string           `json:"tracking_no"`
	ShippingStatus         string           `json:"shipping_status"`
	ShipDate               *time.Time       `json:"ship_date,omitempty"`
	ActualFreightCurrency  string           `json:"actual_freight_currency"`
	ActualFreightAmount    float64          `json:"actual_freight_amount"`
	ActualFreightToCNYRate float64          `json:"actual_freight_to_cny_rate"`
	Boxes                  []TradeParcelBox `json:"boxes"`
	Notes                  string           `json:"notes"`
	UpdatedAt              time.Time        `json:"updated_at"`
}

// TradeParcelBox puts copies of a packing group (boxes packed the same way)
// into a parcel.
type TradeParcelBox struct {
	GroupNo int `json:"group_no"`
	Copies  int `json:"copies"`
}

type TradeParcelInput struct {
	// Existing parcel being edited; zero for a new one.
	ID                     int64            `json:"id"`
	ForwarderHub           string           `json:"forwarder_hub"`
	Carrier                string           `json:"carrier"`
	TrackingNo             string           `json:"tracking_no"`
	ShippingStatus         string           `json:"shipping_status"`
	ShipDate               string           `json:"ship_date"`
	ActualFreightCurrency  string           `json:"actual_freight_currency"`
	ActualFreightAmount    float64          `json:"actual_freight_amount"`
	ActualFreightToCNYRate float64          `json:"actual_freight_to_cny_rate"`
	ActualFreightConfirmed bool             `json:"actual_freight_confirmed,omitempty"`
	Boxes                  []TradeParcelBox `json:"boxes"`
	Notes                  string           `json:"notes"`
}

type UpdateTradeForwarderRequest struct {
	DeliveryScope          string   `json:"delivery_scope"`
	ForwarderHub           string   `json:"forwarder_hub"`
	ForwarderName          string   `json:"forwarder_name"`
	ForwarderStatus        string   `json:"forwarder_status"`
	DomesticCarrier        string   `json:"domestic_carrier"`
	DomesticTrackingNo     string   `json:"domestic_tracking_no"`
	ForwarderSentAt        string   `json:"forwarder_sent_at"`
	ForwarderReceivedAt    string   `json:"forwarder_received_at"`
	ForwarderNotes         string   `json:"forwarder_notes"`
	ActualFreightAmount    *float64 `json:"actual_freight_amount,omitempty"`
	ActualFreightNotes     *string  `json:"actual_freight_notes,omitempty"`
	ActualFreightConfirmed *bool    `json:"actual_freight_confirmed,omitempty"`
	AdvanceAfterSave       bool     `json:"advance_after_save,omitempty"`
}

type UpdateTradeDeliveryScopeRequest struct {
	DeliveryScope string `json:"delivery_scope" binding:"required"`
	Note          string `json:"note"`
}

type BatchUpdateTradeForwarderRequest struct {
	OrderIDs            []int64 `json:"order_ids" binding:"required,min=1"`
	DeliveryScope       string  `json:"delivery_scope"`
	ForwarderHub        string  `json:"forwarder_hub"`
	ForwarderName       string  `json:"forwarder_name"`
	ForwarderStatus     string  `json:"forwarder_status"`
	DomesticCarrier     string  `json:"domestic_carrier"`
	DomesticTrackingNo  string  `json:"domestic_tracking_no"`
	ForwarderSentAt     string  `json:"forwarder_sent_at"`
	ForwarderReceivedAt string  `json:"forwarder_received_at"`
	ForwarderNotes      string  `json:"forwarder_notes"`
	AdvanceToShipment   bool    `json:"advance_to_shipment"`
}

type BatchUpdateTradeForwarderResult struct {
	UpdatedCount  int      `json:"updated_count"`
	AdvancedCount int      `json:"advanced_count"`
	SkippedCount  int      `json:"skipped_count"`
	Skipped       []string `json:"skipped,omitempty"`
}

type UpdateTradeParcelsRequest struct {
	Parcels                []TradeParcelInput `json:"parcels"`
	ActualFreightConfirmed *bool              `json:"actual_freight_confirmed,omitempty"`
}

type TradePackingGroup struct {
	ID                 int64                   `json:"id"`
	OrderID            int64                   `json:"order_id"`
	GroupNo            int                     `json:"group_no"`
	LengthCM           float64                 `json:"length_cm"`
	WidthCM            float64                 `json:"width_cm"`
	HeightCM           float64                 `json:"height_cm"`
	WeightKG           float64                 `json:"weight_kg"`
	VolumetricWeightKG float64                 `json:"volumetric_weight_kg"`
	Copies             int                     `json:"copies"`
	Items              []TradePackingGroupItem `json:"items"`
	Notes              string                  `json:"notes"`
	CreatedAt          time.Time               `json:"created_at"`
	UpdatedAt          time.Time               `json:"updated_at"`
}

type TradePositionMember struct {
	UserID   int64  `json:"user_id"`
	Username string `json:"username"`
	Avatar   string `json:"avatar"`
}

type TradePosition struct {
	ID          int64                 `json:"id"`
	Code        string                `json:"code"`
	Name        string                `json:"name"`
	Description string                `json:"description"`
	Stage       string                `json:"stage"`
	SortOrder   int                   `json:"sort_order"`
	Enabled     bool                  `json:"enabled"`
	Members     []TradePositionMember `json:"members"`
}

type TradePricingConfig struct {
	DefaultUSDCNYRate    float64                       `json:"default_usd_cny_rate"`
	DefaultMarkupPercent float64                       `json:"default_markup_percent"`
	MonthlyExchangeRates map[string]map[string]float64 `json:"monthly_exchange_rates"`
	AllowSalesSKULookup  bool                          `json:"allow_sales_sku_lookup"`
}

func DefaultTradePricingConfig() TradePricingConfig {
	return TradePricingConfig{
		DefaultUSDCNYRate:    7.20,
		DefaultMarkupPercent: 15,
		MonthlyExchangeRates: map[string]map[string]float64{},
		AllowSalesSKULookup:  true,
	}
}

type TradeSettings struct {
	PaymentMethods           []string                       `json:"payment_methods"`
	PaymentRecordPermissions []TradePaymentRecordPermission `json:"payment_record_permissions"`
	PIProfile                TradePIProfile                 `json:"pi_profile"`
	Modules                  TradeModules                   `json:"modules"`
	OwnerVisibility          TradeOwnerVisibility           `json:"owner_visibility"`
	PricingConfig            TradePricingConfig             `json:"pricing_config"`
}

// TradeOwnerVisibility lets the salesperson who owns an order see the data
// later stages record, even without the warehouse/quality/packing position.
type TradeOwnerVisibility struct {
	Receiving  bool `json:"receiving"`
	Inspection bool `json:"inspection"`
	Packing    bool `json:"packing"`
	Forwarder  bool `json:"forwarder"`
}

func DefaultTradeOwnerVisibility() TradeOwnerVisibility {
	return TradeOwnerVisibility{Receiving: true, Inspection: true, Packing: true, Forwarder: true}
}

// TradeModules switches optional parts of the order workflow on or off. A
// switched-off stage is skipped when orders move forward or back; its data is
// kept and shows again once the module is switched back on.
type TradeModules struct {
	// Inquiry, supplier quotes, customer quote rounds, PI and the quote library.
	Quotation  bool `json:"quotation"`
	Purchase   bool `json:"purchase"`
	Receiving  bool `json:"receiving"`
	Inspection bool `json:"inspection"`
	Packing    bool `json:"packing"`
	Forwarder  bool `json:"forwarder"`
	Shipment   bool `json:"shipment"`
	// Keep switched-off stages that still hold old orders in the stage filter.
	ShowLegacyStages bool `json:"show_legacy_stages"`
	// Day of month a settlement cycle starts on. 1 (or 0) is the calendar
	// month; 26 puts deals from Oct 26 to Nov 25 into November.
	SettlementStartDay int `json:"settlement_start_day"`
}

// SettlementMonthFor returns the YYYY-MM settlement cycle a deal date falls in.
func (m TradeModules) SettlementMonthFor(date time.Time) string {
	start := m.SettlementStartDay
	if start > 1 && start <= 28 && date.Day() >= start {
		date = time.Date(date.Year(), date.Month(), 1, 0, 0, 0, 0, date.Location()).AddDate(0, 1, 0)
	}
	return date.Format("2006-01")
}

// SettlementRange is the [start, end) of deal dates in a settlement month.
func (m TradeModules) SettlementRange(year int, month time.Month, location *time.Location) (time.Time, time.Time) {
	start := time.Date(year, month, 1, 0, 0, 0, 0, location)
	if day := m.SettlementStartDay; day > 1 && day <= 28 {
		start = time.Date(year, month-1, day, 0, 0, 0, 0, location)
	}
	return start, start.AddDate(0, 1, 0)
}

func DefaultTradeModules() TradeModules {
	return TradeModules{Quotation: true, Purchase: true, Receiving: true, Inspection: true, Packing: true, Forwarder: true, Shipment: true}
}

func AllTradeModules() TradeModules {
	modules := DefaultTradeModules()
	modules.Quotation = true
	return modules
}

// StageEnabled reports whether orders stop at the stage under these modules.
func (m TradeModules) StageEnabled(stage string) bool {
	switch stage {
	case TradeStageInquiry, TradeStageSupplierQuote, TradeStageQuotation:
		return m.Quotation
	case TradeStagePurchase:
		return m.Purchase
	case TradeStageReceiving:
		return m.Receiving
	case TradeStageInspection:
		return m.Inspection
	case TradeStagePacking:
		return m.Packing
	case TradeStageForwarder:
		return m.Forwarder
	case TradeStageShipment:
		return m.Shipment
	default:
		return true
	}
}

type TradePaymentRecordPermission struct {
	UserID int64  `json:"user_id"`
	Access string `json:"access"`
}

type TradePIProfile struct {
	CompanyName                  string `json:"company_name"`
	Address                      string `json:"address"`
	ContactName                  string `json:"contact_name"`
	Phone                        string `json:"phone"`
	Email                        string `json:"email"`
	TaxID                        string `json:"tax_id"`
	BankName                     string `json:"bank_name"`
	BankAddress                  string `json:"bank_address"`
	AccountName                  string `json:"account_name"`
	AccountNumber                string `json:"account_number"`
	SwiftCode                    string `json:"swift_code"`
	BeneficiaryAddress           string `json:"beneficiary_address"`
	BankDetailsImageAttachmentID *int64 `json:"bank_details_image_attachment_id,omitempty"`
	BankDetailsImageURL          string `json:"bank_details_image_url,omitempty"`
	DefaultNotes                 string `json:"default_notes"`
}

type TradePISellerProfile struct {
	CompanyName string `json:"company_name"`
	Address     string `json:"address"`
	ContactName string `json:"contact_name"`
	Phone       string `json:"phone"`
	Email       string `json:"email"`
	TaxID       string `json:"tax_id"`
}

type TradeAccessProfile struct {
	UserID                 int64    `json:"user_id"`
	IsAdmin                bool     `json:"is_admin"`
	IsManager              bool     `json:"is_manager"`
	PositionCodes          []string `json:"position_codes"`
	PositionNames          []string `json:"position_names"`
	AllowedStages          []string `json:"allowed_stages"`
	CanViewAllOrders       bool     `json:"can_view_all_orders"`
	CanViewOrderProgress   bool     `json:"can_view_order_progress"`
	CanViewCustomers       bool     `json:"can_view_customers"`
	CanCreateCustomers     bool     `json:"can_create_customers"`
	CanCreateOrders        bool     `json:"can_create_orders"`
	CanViewSuppliers       bool     `json:"can_view_suppliers"`
	CanManageSuppliers     bool     `json:"can_manage_suppliers"`
	CanViewBossPanel       bool     `json:"can_view_boss_panel"`
	CanViewProfit          bool     `json:"can_view_profit"`
	CanViewCustomerPricing bool     `json:"can_view_customer_pricing"`
	CanViewSupplierPricing bool     `json:"can_view_supplier_pricing"`
	IsProcurementOnly      bool     `json:"is_procurement_only"`
	PaymentRecordAccess    string   `json:"payment_record_access"`
	ScopeLabel             string   `json:"scope_label"`
}

type TradeOrderAccess struct {
	ScopeLabel               string `json:"scope_label"`
	CanViewCustomer          bool   `json:"can_view_customer"`
	CanViewCustomerContact   bool   `json:"can_view_customer_contact"`
	CanViewCustomerPricing   bool   `json:"can_view_customer_pricing"`
	CanViewSupplier          bool   `json:"can_view_supplier"`
	CanViewSupplierPricing   bool   `json:"can_view_supplier_pricing"`
	CanViewIncomingTracking  bool   `json:"can_view_incoming_tracking"`
	CanViewReceiving         bool   `json:"can_view_receiving"`
	CanViewInspection        bool   `json:"can_view_inspection"`
	CanViewPacking           bool   `json:"can_view_packing"`
	CanViewForwarder         bool   `json:"can_view_forwarder"`
	CanViewShipment          bool   `json:"can_view_shipment"`
	CanViewProfit            bool   `json:"can_view_profit"`
	CanViewTimeline          bool   `json:"can_view_timeline"`
	CanAddItems              bool   `json:"can_add_items"`
	CanViewPaymentRecords    bool   `json:"can_view_payment_records"`
	CanViewAllPaymentRecords bool   `json:"can_view_all_payment_records"`
	CanUploadPaymentProofs   bool   `json:"can_upload_payment_proofs"`
	CanManagePaymentStatus   bool   `json:"can_manage_payment_status"`
	CanViewPI                bool   `json:"can_view_pi"`
	CanGeneratePI            bool   `json:"can_generate_pi"`
	CanManageItemImages      bool   `json:"can_manage_item_images"`
	// Delete, rotate or flip inspection photos (their uploader may as well).
	CanManageInspectionPhotos bool `json:"can_manage_inspection_photos"`
	// Edit actual freight cost (forwarder / domestic courier fee) even after completion.
	CanEditFreightCost bool `json:"can_edit_freight_cost"`
	// Supplement profit-related fields (freight / FX rate / quoted freight / pricing) after completion.
	CanSupplementProfit bool `json:"can_supplement_profit"`
	// Log / manage salesperson quote follow-ups (strictly hidden from procurement-only roles).
	CanManageFollowups bool `json:"can_manage_followups"`
	// Add / edit / adopt supplier purchase quotes across quotation stages.
	CanEditSupplierQuotes bool `json:"can_edit_supplier_quotes"`
	// Edit item-level supplier, purchase price, partial purchased qty, domestic supplier tracking, and purchase notes.
	CanEditProcurement bool `json:"can_edit_procurement"`
}

type TradeOrder struct {
	ID                     int64      `json:"id"`
	OrderNo                string     `json:"order_no"`
	CustomerID             int64      `json:"customer_id"`
	CustomerName           string     `json:"customer_name"`
	CustomerCompany        string     `json:"customer_company"`
	CustomerAvatarURL      string     `json:"customer_avatar_url"`
	OwnerID                int64      `json:"owner_id"`
	OwnerName              string     `json:"owner_name"`
	Title                  string     `json:"title"`
	Stage                  string     `json:"stage"`
	Priority               string     `json:"priority"`
	InquiryDate            time.Time  `json:"inquiry_date"`
	DealDate               *time.Time `json:"deal_date,omitempty"`
	SettlementMonth        string     `json:"settlement_month"`
	ShippingAddress        string     `json:"shipping_address"`
	ImportKey              string     `json:"import_key,omitempty"`
	OrdoroOrderNumber      string     `json:"ordoro_order_number,omitempty"`
	OrdoroAccountUserID    *int64     `json:"ordoro_account_user_id,omitempty"`
	QuoteDeadline          *time.Time `json:"quote_deadline,omitempty"`
	ExpectedShipDate       *time.Time `json:"expected_ship_date,omitempty"`
	Currency               string     `json:"currency"`
	Incoterm               string     `json:"incoterm"`
	DestinationCountry     string     `json:"destination_country"`
	DestinationPort        string     `json:"destination_port"`
	PaymentTerms           string     `json:"payment_terms"`
	PaymentMethod          string     `json:"payment_method"`
	TotalAmount            float64    `json:"total_amount"`
	QuotedGoodsAmount      float64    `json:"quoted_goods_amount"`
	QuoteExchangeRateCNY   float64    `json:"quote_exchange_rate_cny"`
	FreightMode            string     `json:"freight_mode"`
	QuotedFreightAmount    float64    `json:"quoted_freight_amount"`
	ActualFreightCurrency  string     `json:"actual_freight_currency"`
	ActualFreightAmount    float64    `json:"actual_freight_amount"`
	ActualFreightToCNYRate float64    `json:"actual_freight_to_cny_rate"`
	ActualFreightNotes     string     `json:"actual_freight_notes"`
	ActualFreightConfirmed bool       `json:"actual_freight_confirmed"`
	ForwarderHub           string     `json:"forwarder_hub"`
	ForwarderName          string     `json:"forwarder_name"`
	ForwarderStatus        string     `json:"forwarder_status"`
	DomesticCarrier        string     `json:"domestic_carrier"`
	DomesticTrackingNo     string     `json:"domestic_tracking_no"`
	ForwarderSentAt        *time.Time `json:"forwarder_sent_at,omitempty"`
	ForwarderReceivedAt    *time.Time `json:"forwarder_received_at,omitempty"`
	ForwarderNotes         string     `json:"forwarder_notes"`
	ShippingCarrier        string     `json:"shipping_carrier"`
	ShippingTrackingNo     string     `json:"shipping_tracking_no"`
	ShippingStatus         string     `json:"shipping_status"`
	AdditionalCostAmount   float64    `json:"additional_cost_amount"`
	AdditionalCostNotes    string     `json:"additional_cost_notes"`
	// Fee charged to the customer for paying by PayPal or similar (pass-through platform fee, not profit).
	PaymentFeeAmount float64 `json:"payment_fee_amount"`
	// Previous customer credit balance applied against this order's cash payment (reduces cash due, NOT real revenue/profit).
	CreditAppliedAmount float64 `json:"credit_applied_amount"`
	// "itemized" (per-SKU unit prices + shipping) or "ordoro_bundled" (Ordoro gross order total minus PayPal fee).
	PricingMode       string  `json:"pricing_mode"`
	OrdoroGrossAmount float64 `json:"ordoro_gross_amount"`
	// "international" (export via forwarder + DHL/UPS/FedEx) or "domestic" (China domestic delivery, skips international shipment).
	DeliveryScope                string                    `json:"delivery_scope"`
	ChannelID                    *int64                    `json:"channel_id,omitempty"`
	Notes                        string                    `json:"notes"`
	Source                       string                    `json:"source"`
	DataStatus                   string                    `json:"data_status"`
	AIImportID                   string                    `json:"ai_import_id,omitempty"`
	AISourceText                 string                    `json:"ai_source_text,omitempty"`
	AIMissingFields              []string                  `json:"ai_missing_fields,omitempty"`
	AIImportModel                string                    `json:"ai_import_model,omitempty"`
	LabelWidthMM                 float64                   `json:"label_width_mm"`
	LabelHeightMM                float64                   `json:"label_height_mm"`
	LabelPaperSize               string                    `json:"label_paper_size"`
	LabelPaperWidthMM            float64                   `json:"label_paper_width_mm"`
	LabelPaperHeightMM           float64                   `json:"label_paper_height_mm"`
	LabelOrientation             string                    `json:"label_orientation"`
	LabelMarginTopMM             float64                   `json:"label_margin_top_mm"`
	LabelMarginRightMM           float64                   `json:"label_margin_right_mm"`
	LabelMarginBottomMM          float64                   `json:"label_margin_bottom_mm"`
	LabelMarginLeftMM            float64                   `json:"label_margin_left_mm"`
	LabelGapXMM                  float64                   `json:"label_gap_x_mm"`
	LabelGapYMM                  float64                   `json:"label_gap_y_mm"`
	LabelContentScale            float64                   `json:"label_content_scale"`
	LabelStartSlot               int                       `json:"label_start_slot"`
	LabelOffsetXMM               float64                   `json:"label_offset_x_mm"`
	LabelOffsetYMM               float64                   `json:"label_offset_y_mm"`
	SKULabelScene                json.RawMessage           `json:"sku_label_scene,omitempty"`
	InspectionGalleryDirectoryID *int64                    `json:"inspection_gallery_directory_id,omitempty"`
	PaymentGalleryDirectoryID    *int64                    `json:"payment_gallery_directory_id,omitempty"`
	ReworkRequired               bool                      `json:"rework_required"`
	ReworkReason                 string                    `json:"rework_reason"`
	ReworkCount                  int                       `json:"rework_count"`
	ItemCount                    int64                     `json:"item_count"`
	SKUPreview                   string                    `json:"sku_preview"`
	RequiredPositionCode         string                    `json:"required_position_code"`
	RequiredPositionName         string                    `json:"required_position_name"`
	CanOperateStage              bool                      `json:"can_operate_stage"`
	CanAdvance                   bool                      `json:"can_advance"`
	CanReturn                    bool                      `json:"can_return"`
	NextStage                    string                    `json:"next_stage"`
	PrevStage                    string                    `json:"prev_stage"`
	AdvanceBlockers              []string                  `json:"advance_blockers"`
	Access                       *TradeOrderAccess         `json:"access,omitempty"`
	StageUpdatedAt               time.Time                 `json:"stage_updated_at"`
	CreatedAt                    time.Time                 `json:"created_at"`
	UpdatedAt                    time.Time                 `json:"updated_at"`
	Customer                     *TradeCustomer            `json:"customer,omitempty"`
	Items                        []TradeOrderItem          `json:"items,omitempty"`
	Events                       []TradeOrderStageEvent    `json:"events,omitempty"`
	SupplierQuotes               []TradeSupplierQuote      `json:"supplier_quotes,omitempty"`
	CustomerQuotes               []TradeCustomerQuoteRound `json:"customer_quotes,omitempty"`
	InspectionPhotos             []TradeInspectionPhoto    `json:"inspection_photos,omitempty"`
	PackingGroups                []TradePackingGroup       `json:"packing_groups,omitempty"`
	Shipment                     *TradeShipment            `json:"shipment,omitempty"`
	Parcels                      []TradeParcel             `json:"parcels,omitempty"`
	ProfitSummary                *TradeProfitSummary       `json:"profit_summary,omitempty"`
	ProfitCheck                  *TradeOrderProfitCheck    `json:"profit_check,omitempty"`
	FollowupStatus               string                    `json:"followup_status,omitempty"`
	NextFollowupAt               *time.Time                `json:"next_followup_at,omitempty"`
	LastFollowupAt               *time.Time                `json:"last_followup_at,omitempty"`
	LastFollowupNote             string                    `json:"last_followup_note,omitempty"`
	FollowupCount                int                       `json:"followup_count,omitempty"`
	LostReason                   string                    `json:"lost_reason,omitempty"`
	SupplierQuoteCount           int                       `json:"supplier_quote_count,omitempty"`
	CustomerQuoteCount           int                       `json:"customer_quote_count,omitempty"`
	Followups                    []TradeQuoteFollowup      `json:"followups,omitempty"`
}

// TradeQuoteFollowup represents one salesperson follow-up log on a customer quotation.
type TradeQuoteFollowup struct {
	ID             int64      `json:"id"`
	OrderID        int64      `json:"order_id"`
	QuoteRoundID   *int64     `json:"quote_round_id,omitempty"`
	Channel        string     `json:"channel"`
	Status         string     `json:"status"`
	Content        string     `json:"content"`
	NextFollowupAt *time.Time `json:"next_followup_at,omitempty"`
	CreatedBy      int64      `json:"created_by"`
	CreatedByName  string     `json:"created_by_name"`
	CreatedAt      time.Time  `json:"created_at"`
}

type CreateTradeQuoteFollowupRequest struct {
	QuoteRoundID   *int64 `json:"quote_round_id,omitempty"`
	Channel        string `json:"channel"`
	Status         string `json:"status"`
	Content        string `json:"content"`
	NextFollowupAt string `json:"next_followup_at"`
	MarkLost       bool   `json:"mark_lost"`
	LostReason     string `json:"lost_reason"`
}

type ConvertTradeQuoteItemInput struct {
	OrderItemID   int64    `json:"order_item_id"`
	SalesPrice    *float64 `json:"sales_price,omitempty"`
	FreightAmount *float64 `json:"freight_amount,omitempty"`
}

type ConvertTradeQuoteToOrderRequest struct {
	DealDate         string                       `json:"deal_date"`
	SettlementMonth  string                       `json:"settlement_month"`
	Currency         string                       `json:"currency"`
	PaymentMethod    string                       `json:"payment_method"`
	ExchangeRateCNY  *float64                     `json:"exchange_rate_cny,omitempty"`
	PaymentFeeAmount *float64                     `json:"payment_fee_amount,omitempty"`
	DeliveryScope    string                       `json:"delivery_scope"`
	Note             string                       `json:"note"`
	Items            []ConvertTradeQuoteItemInput `json:"items,omitempty"`
}

// TradeSupplierQuoteHistoryRecord flattens historical purchase quotes across
// both trade_supplier_quotes and trade_order_items (procurement & admin only).
type TradeSupplierQuoteHistoryRecord struct {
	RecordKey    string           `json:"record_key"`
	Source       string           `json:"source"` // "supplier_quote" | "order_purchase"
	OrderID      int64            `json:"order_id"`
	OrderNo      string           `json:"order_no"`
	OrderStage   string           `json:"order_stage"`
	OrderItemID  int64            `json:"order_item_id"`
	SKU          string           `json:"sku"`
	ProductName  string           `json:"product_name"`
	Specification string          `json:"specification"`
	Quantity     float64          `json:"quantity"`
	Unit         string           `json:"unit"`
	SupplierID          *int64           `json:"supplier_id,omitempty"`
	SupplierName        string           `json:"supplier_name"`
	SupplierCode        string           `json:"supplier_code,omitempty"`
	SupplierWebsiteName string           `json:"supplier_website_name,omitempty"`
	SupplierLink        string           `json:"supplier_link,omitempty"`
	Currency            string           `json:"currency"`
	UnitPrice           float64          `json:"unit_price"`
	QuoteCurrency       string           `json:"quote_currency,omitempty"`
	QuotedUnitPrice     float64          `json:"quoted_unit_price,omitempty"`
	WeightKG            float64          `json:"weight_kg,omitempty"`
	SalespersonID       *int64           `json:"salesperson_id,omitempty"`
	SalespersonName     string           `json:"salesperson_name,omitempty"`
	MOQ                 float64          `json:"moq,omitempty"`
	LeadTimeDays int              `json:"lead_time_days,omitempty"`
	IsSelected   bool             `json:"is_selected"`
	Notes        string           `json:"notes,omitempty"`
	QuotedAt     time.Time        `json:"quoted_at"`
	Images       []TradeItemImage `json:"images"`
}

type TradeSupplierQuoteHistoryResponse struct {
	Records []TradeSupplierQuoteHistoryRecord `json:"records"`
}

// TradeOrderMissingField describes one profit/cost configuration field that
// still needs to be filled in, strictly scoped to the caller's RBAC permissions.
type TradeOrderMissingField struct {
	Code  string `json:"code"`
	Label string `json:"label"`
	Count int    `json:"count,omitempty"`
}

// TradeOrderProfitCheck summarizes whether profit-related pricing/freight/FX
// configuration is complete for an order (used on list & detail views).
type TradeOrderProfitCheck struct {
	Complete      bool                     `json:"complete"`
	MissingFields []TradeOrderMissingField `json:"missing_fields,omitempty"`
	CanSupplement bool                     `json:"can_supplement"`
}

// UpdateTradeProfitSupplementRequest allows authorized staff (admin/manager,
// order salesperson, or logistics/forwarder) to supplement missing freight,
// exchange rate, or quoted shipping fields on shipped/completed orders without
// leaking supplier costs or margins to unauthorized roles.
type UpdateTradeProfitSupplementRequest struct {
	ActualFreightCurrency  string   `json:"actual_freight_currency"`
	ActualFreightAmount    *float64 `json:"actual_freight_amount,omitempty"`
	ActualFreightToCNYRate *float64 `json:"actual_freight_to_cny_rate,omitempty"`
	ActualFreightNotes     *string  `json:"actual_freight_notes,omitempty"`
	ActualFreightConfirmed *bool    `json:"actual_freight_confirmed,omitempty"`
	FreightMode            *string  `json:"freight_mode,omitempty"`
	QuotedFreightAmount    *float64 `json:"quoted_freight_amount,omitempty"`
	QuoteExchangeRateCNY   *float64 `json:"quote_exchange_rate_cny,omitempty"`
	PaymentFeeAmount       *float64 `json:"payment_fee_amount,omitempty"`
}

type TradeProfitLine struct {
	OrderItemID       int64   `json:"order_item_id"`
	LineNo            int     `json:"line_no"`
	SKU               string  `json:"sku"`
	ProductName       string  `json:"product_name"`
	OriginalQuantity  float64 `json:"original_quantity"`
	CancelledQuantity float64 `json:"cancelled_quantity,omitempty"`
	CancelSettlement  string  `json:"cancel_settlement,omitempty"`
	Quantity          float64 `json:"quantity"`
	SalesUnitPrice    float64 `json:"sales_unit_price"`
	Revenue           float64 `json:"revenue"`
	FreightAmount     float64 `json:"freight_amount"`
	PurchaseCurrency  string  `json:"purchase_currency"`
	PurchaseUnitPrice float64 `json:"purchase_unit_price"`
	CostExchangeRate  float64 `json:"cost_exchange_rate"`
	PurchaseCost      float64 `json:"purchase_cost"`
	ProfitAmount      float64 `json:"profit_amount"`
	ProfitMargin      float64 `json:"profit_margin"`
	CostComplete      bool    `json:"cost_complete"`
}

type TradeProfitSummary struct {
	PricingMode         string            `json:"pricing_mode"`
	OrdoroGrossAmount   float64           `json:"ordoro_gross_amount"`
	Currency            string            `json:"currency"`
	Revenue             float64           `json:"revenue"`
	GoodsRevenue        float64           `json:"goods_revenue"`
	FreightRevenue      float64           `json:"freight_revenue"`
	FeeRevenue          float64           `json:"fee_revenue"`
	GrossPayment        float64           `json:"gross_payment"`
	CreditApplied       float64           `json:"credit_applied"`
	CashDue             float64           `json:"cash_due"`
	ShortageRefunded    float64           `json:"shortage_refunded"`
	ShortageCredited    float64           `json:"shortage_credited"`
	TotalQuantity       float64           `json:"total_quantity"`
	EffectiveQuantity   float64           `json:"effective_quantity"`
	CancelledQuantity   float64           `json:"cancelled_quantity"`
	ProductCost         float64           `json:"product_cost"`
	ProductCostCNY      float64           `json:"product_cost_cny"`
	ActualFreightCost   float64           `json:"actual_freight_cost"`
	AdditionalCost      float64           `json:"additional_cost"`
	AdditionalCostCNY   float64           `json:"additional_cost_cny"`
	TotalCost           float64           `json:"total_cost"`
	GoodsProfit         float64           `json:"goods_profit"`
	FreightProfit       float64           `json:"freight_profit"`
	ProfitAmount        float64           `json:"profit_amount"`
	ProfitMargin        float64           `json:"profit_margin"`
	ExchangeRateCNY     float64           `json:"exchange_rate_cny"`
	RevenueCNY          float64           `json:"revenue_cny"`
	TotalCostCNY        float64           `json:"total_cost_cny"`
	ProfitAmountCNY     float64           `json:"profit_amount_cny"`
	FreightRevenueCNY   float64           `json:"freight_revenue_cny"`
	FreightCostCNY      float64           `json:"freight_cost_cny"`
	FreightProfitCNY    float64           `json:"freight_profit_cny"`
	CostComplete        bool              `json:"cost_complete"`
	CNYComplete         bool              `json:"cny_complete"`
	Finalized           bool              `json:"finalized"`
	Warnings            []string          `json:"warnings"`
	AdditionalCostNotes string            `json:"additional_cost_notes"`
	Lines               []TradeProfitLine `json:"lines,omitempty"`
}

type TradeBossCurrencySummary struct {
	Currency          string  `json:"currency"`
	OrderCount        int64   `json:"order_count"`
	Revenue           float64 `json:"revenue"`
	GoodsRevenue      float64 `json:"goods_revenue"`
	FreightRevenue    float64 `json:"freight_revenue"`
	FeeRevenue        float64 `json:"fee_revenue"`
	ProductCost       float64 `json:"product_cost"`
	ActualFreightCost float64 `json:"actual_freight_cost"`
	AdditionalCost    float64 `json:"additional_cost"`
	TotalCost         float64 `json:"total_cost"`
	FreightProfit     float64 `json:"freight_profit"`
	ProfitAmount      float64 `json:"profit_amount"`
	ProfitMargin      float64 `json:"profit_margin"`
	ShortageRefunded  float64 `json:"shortage_refunded,omitempty"`
	ShortageCredited  float64 `json:"shortage_credited,omitempty"`
	CreditApplied     float64 `json:"credit_applied,omitempty"`
}

type TradeBossOrderItemSummary struct {
	ID                int64   `json:"id"`
	OrderItemID       int64   `json:"order_item_id"`
	LineNo            int     `json:"line_no"`
	SKU               string  `json:"sku"`
	ProductName       string  `json:"product_name"`
	Specification     string  `json:"specification,omitempty"`
	Quantity          float64 `json:"quantity"`
	Unit              string  `json:"unit"`
	SalesUnitPrice    float64 `json:"sales_unit_price"`
	Revenue           float64 `json:"revenue"`
	RevenueCNY        float64 `json:"revenue_cny"`
	RevenueAllocated  bool    `json:"revenue_allocated,omitempty"`
	SupplierName      string  `json:"supplier_name,omitempty"`
	PurchaseCurrency  string  `json:"purchase_currency,omitempty"`
	PurchaseUnitPrice float64 `json:"purchase_unit_price"`
	PurchaseCostCNY   float64 `json:"purchase_cost_cny"`
	ProfitCNY         float64 `json:"profit_cny"`
	ProfitMargin      float64 `json:"profit_margin"`
	CostComplete      bool    `json:"cost_complete"`
}

type TradeBossSalespersonSummary struct {
	OwnerID             int64   `json:"owner_id"`
	OwnerName           string  `json:"owner_name"`
	SalesOrders         int64   `json:"sales_orders"`
	CompletedOrders     int64   `json:"completed_orders"`
	FinalizedOrders     int64   `json:"finalized_orders"`
	IncompleteOrders    int64   `json:"incomplete_orders"`
	LossOrders          int64   `json:"loss_orders"`
	LowMarginOrders     int64   `json:"low_margin_orders"`
	AIImportedOrders    int64   `json:"ai_imported_orders"`
	DistinctSKUs        int64   `json:"distinct_skus"`
	TotalQuantity       float64 `json:"total_quantity"`
	RevenueCNY          float64 `json:"revenue_cny"`
	GoodsRevenueCNY     float64 `json:"goods_revenue_cny"`
	FreightRevenueCNY   float64 `json:"freight_revenue_cny"`
	FeeRevenueCNY       float64 `json:"fee_revenue_cny"`
	ProductCostCNY      float64 `json:"product_cost_cny"`
	FreightCostCNY      float64 `json:"freight_cost_cny"`
	AdditionalCostCNY   float64 `json:"additional_cost_cny"`
	TotalCostCNY        float64 `json:"total_cost_cny"`
	FreightProfitCNY    float64 `json:"freight_profit_cny"`
	ProfitAmountCNY     float64 `json:"profit_amount_cny"`
	ShortageRefundedCNY float64 `json:"shortage_refunded_cny,omitempty"`
	ShortageCreditedCNY float64 `json:"shortage_credited_cny,omitempty"`
	PreviousProfitCNY   float64 `json:"previous_profit_cny"`
	PreviousRevenueCNY  float64 `json:"previous_revenue_cny"`
	AvgOrderProfitCNY   float64 `json:"avg_order_profit_cny"`
	ProfitMargin        float64 `json:"profit_margin"`
	ProfitSharePct      float64 `json:"profit_share_pct"`
}

type TradeBossOrderSummary struct {
	ID                int64                       `json:"id"`
	OrderNo           string                      `json:"order_no"`
	Title             string                      `json:"title"`
	CustomerID        int64                       `json:"customer_id,omitempty"`
	CustomerName      string                      `json:"customer_name"`
	OwnerID           int64                       `json:"owner_id,omitempty"`
	OwnerName         string                      `json:"owner_name"`
	Stage             string                      `json:"stage"`
	Source            string                      `json:"source,omitempty"`
	OrdoroOrderNumber string                      `json:"ordoro_order_number,omitempty"`
	PricingMode       string                      `json:"pricing_mode,omitempty"`
	OrdoroGrossAmount float64                     `json:"ordoro_gross_amount,omitempty"`
	ExchangeRateCNY   float64                     `json:"exchange_rate_cny,omitempty"`
	AIImportID        string                      `json:"ai_import_id,omitempty"`
	AIImportNote      string                      `json:"ai_import_note,omitempty"`
	DealDate          string                      `json:"deal_date,omitempty"`
	SettlementMonth   string                      `json:"settlement_month,omitempty"`
	Currency          string                      `json:"currency"`
	Revenue           float64                     `json:"revenue"`
	GoodsRevenue      float64                     `json:"goods_revenue"`
	FreightRevenue    float64                     `json:"freight_revenue"`
	FeeRevenue        float64                     `json:"fee_revenue,omitempty"`
	FeeRevenueCNY     float64                     `json:"fee_revenue_cny,omitempty"`
	ProductCostCNY    float64                     `json:"product_cost_cny,omitempty"`
	FreightCostCNY    float64                     `json:"freight_cost_cny,omitempty"`
	AdditionalCost    float64                     `json:"additional_cost,omitempty"`
	AdditionalCostCNY float64                     `json:"additional_cost_cny,omitempty"`
	TotalCost         float64                     `json:"total_cost"`
	ActualFreightCost float64                     `json:"actual_freight_cost"`
	FreightProfit     float64                     `json:"freight_profit"`
	ProfitAmount      float64                     `json:"profit_amount"`
	ProfitMargin      float64                     `json:"profit_margin"`
	RevenueCNY        float64                     `json:"revenue_cny"`
	TotalCostCNY      float64                     `json:"total_cost_cny"`
	ProfitAmountCNY   float64                     `json:"profit_amount_cny"`
	FreightProfitCNY  float64                     `json:"freight_profit_cny"`
	CreditApplied     float64                     `json:"credit_applied,omitempty"`
	CashDue           float64                     `json:"cash_due,omitempty"`
	ShortageRefunded  float64                     `json:"shortage_refunded,omitempty"`
	ShortageCredited  float64                     `json:"shortage_credited,omitempty"`
	CancelledQuantity float64                     `json:"cancelled_quantity,omitempty"`
	CostComplete      bool                        `json:"cost_complete"`
	CNYComplete       bool                        `json:"cny_complete"`
	Finalized         bool                        `json:"finalized"`
	Warnings          []string                    `json:"warnings"`
	Items             []TradeBossOrderItemSummary `json:"items"`
	CompletedAt       time.Time                   `json:"completed_at"`
	UpdatedAt         time.Time                   `json:"updated_at"`
	// Trend slot the order is counted in; differs from its date when the
	// order was moved into this cycle by hand.
	TrendKey string `json:"trend_key"`
}

// TradeBossPeriodSummary adds up the completed orders of a period in CNY.
// Only orders whose cost and exchange rate are complete count as finalized
// and enter the amounts.
type TradeBossPeriodSummary struct {
	// Every deal of the period whatever its stage or cost (销售额), in CNY at
	// the order rate; orders still missing that rate are only counted.
	SalesOrders              int64   `json:"sales_orders"`
	SalesRevenueCNY          float64 `json:"sales_revenue_cny"`
	SalesMissingRateOrders   int64   `json:"sales_missing_rate_orders"`
	CompletedOrders          int64   `json:"completed_orders"`
	FinalizedOrders          int64   `json:"finalized_orders"`
	IncompleteOrders         int64   `json:"incomplete_orders"`
	ProfitableOrders         int64   `json:"profitable_orders"`
	LossOrders               int64   `json:"loss_orders"`
	LowMarginOrders          int64   `json:"low_margin_orders"`
	FreightLossOrders        int64   `json:"freight_loss_orders"`
	RevenueCNY               float64 `json:"revenue_cny"`
	GoodsRevenueCNY          float64 `json:"goods_revenue_cny"`
	BundledRevenueCNY        float64 `json:"bundled_revenue_cny"`
	FreightRevenueCNY        float64 `json:"freight_revenue_cny"`
	FeeRevenueCNY            float64 `json:"fee_revenue_cny"`
	ProductCostCNY           float64 `json:"product_cost_cny"`
	FreightCostCNY           float64 `json:"freight_cost_cny"`
	AdditionalCostCNY        float64 `json:"additional_cost_cny"`
	TotalCostCNY             float64 `json:"total_cost_cny"`
	ProfitAmountCNY          float64 `json:"profit_amount_cny"`
	ProfitMargin             float64 `json:"profit_margin"`
	AverageProfitCNY         float64 `json:"average_profit_cny"`
	ShortageRefundedCNY      float64 `json:"shortage_refunded_cny"`
	ShortageCreditedCNY      float64 `json:"shortage_credited_cny"`
	CreditAppliedCNY         float64 `json:"credit_applied_cny"`
	FinalizedRevenueSharePct float64 `json:"finalized_revenue_share_pct"`
}

// TradeBossTrendPoint is one day of a monthly report or one month of a yearly one.
type TradeBossTrendPoint struct {
	Key             string  `json:"key"`
	Label           string  `json:"label"`
	SalesOrders     int64   `json:"sales_orders"`
	SalesRevenueCNY float64 `json:"sales_revenue_cny"`
	CompletedOrders int64   `json:"completed_orders"`
	FinalizedOrders int64   `json:"finalized_orders"`
	RevenueCNY      float64 `json:"revenue_cny"`
	TotalCostCNY    float64 `json:"total_cost_cny"`
	ProfitAmountCNY float64 `json:"profit_amount_cny"`
	ProfitMargin    float64 `json:"profit_margin"`
}

// TradeBossBreakdown is the profit of one customer, salesperson or product.
type TradeBossBreakdown struct {
	Key             string  `json:"key"`
	Label           string  `json:"label"`
	Orders          int64   `json:"orders"`
	Quantity        float64 `json:"quantity,omitempty"`
	RevenueCNY      float64 `json:"revenue_cny"`
	CostCNY         float64 `json:"cost_cny"`
	ProfitAmountCNY float64 `json:"profit_amount_cny"`
	ProfitMargin    float64 `json:"profit_margin"`
}

// TradeBossPipelineStage summarizes in-progress orders currently sitting at one workflow stage.
type TradeBossPipelineStage struct {
	Stage             string  `json:"stage"`
	Label             string  `json:"label"`
	Orders            int64   `json:"orders"`
	RevenueCNY        float64 `json:"revenue_cny"`
	MissingCostOrders int64   `json:"missing_cost_orders"`
}

type TradeBossAnomalySummary struct {
	LossOrders            int64    `json:"loss_orders"`
	LowMarginOrders       int64    `json:"low_margin_orders"`
	LowMarginThresholdPct float64  `json:"low_margin_threshold_pct"`
	FreightLossOrders     int64    `json:"freight_loss_orders"`
	IncompleteOrders      int64    `json:"incomplete_orders"`
	MissingRateOrders     int64    `json:"missing_rate_orders"`
	MissingRateCurrencies []string `json:"missing_rate_currencies,omitempty"`
}

type TradeBossCreditSummary struct {
	Currency      string  `json:"currency"`
	CustomerCount int64   `json:"customer_count"`
	Balance       float64 `json:"balance"`
}

// TradeBossReport is the boss panel for one month or one year.
type TradeBossReport struct {
	Period                  string                        `json:"period"`
	Year                    int                           `json:"year"`
	Month                   int                           `json:"month,omitempty"`
	Label                   string                        `json:"label"`
	PreviousLabel           string                        `json:"previous_label"`
	StartDate               string                        `json:"start_date"`
	EndDate                 string                        `json:"end_date"`
	Summary                 TradeBossPeriodSummary        `json:"summary"`
	Previous                TradeBossPeriodSummary        `json:"previous"`
	Trend                   []TradeBossTrendPoint         `json:"trend"`
	MonthlyTrend            []TradeBossTrendPoint         `json:"monthly_trend,omitempty"`
	Customers               []TradeBossBreakdown          `json:"customers"`
	Owners                  []TradeBossBreakdown          `json:"owners"`
	Salespersons            []TradeBossSalespersonSummary `json:"salespersons"`
	Products                []TradeBossBreakdown          `json:"products"`
	BottomProducts          []TradeBossBreakdown          `json:"bottom_products,omitempty"`
	Suppliers               []TradeBossBreakdown          `json:"suppliers"`
	PipelineStages          []TradeBossPipelineStage      `json:"pipeline_stages"`
	Currencies              []TradeBossCurrencySummary    `json:"currencies"`
	Orders                  []TradeBossOrderSummary       `json:"orders"`
	Anomalies               TradeBossAnomalySummary       `json:"anomalies"`
	CustomerCredits         []TradeBossCreditSummary      `json:"customer_credits,omitempty"`
	ActiveOrders            int64                         `json:"active_orders"`
	ActiveRevenueCNY        float64                       `json:"active_revenue_cny"`
	ActiveMissingCostOrders int64                         `json:"active_missing_cost_orders"`
	TotalOrders             int64                         `json:"total_orders"`
	TotalPeriodOrders       int64                         `json:"total_period_orders"`
	OrdersTruncated         bool                          `json:"orders_truncated"`
	TotalCustomers          int                           `json:"total_customers"`
	TotalProducts           int                           `json:"total_products"`
	TotalSuppliers          int                           `json:"total_suppliers"`
	AvailableYears          []int                         `json:"available_years"`
}

type TradeDashboard struct {
	CustomerCount            int64            `json:"customer_count"`
	CooperatingCustomerCount int64            `json:"cooperating_customer_count"`
	UnconvertedCustomerCount int64            `json:"unconverted_customer_count"`
	ActiveOrderCount         int64            `json:"active_order_count"`
	PendingQuoteCount     int64            `json:"pending_quote_count"`
	PurchaseCount         int64            `json:"purchase_count"`
	WarehouseCount        int64            `json:"warehouse_count"`
	ForwarderCount        int64            `json:"forwarder_count"`
	ForwarderPendingCount int64            `json:"forwarder_pending_count"`
	ShippingCount         int64            `json:"shipping_count"`
	OverdueQuoteCount     int64            `json:"overdue_quote_count"`
	CompletedThisMonth    int64            `json:"completed_this_month"`
	StageCounts           map[string]int64 `json:"stage_counts"`
}

type CreateTradeCustomerRequest struct {
	OwnerID           *int64   `json:"owner_id,omitempty"`
	Name              string   `json:"name" binding:"required"`
	CompanyName       string   `json:"company_name"`
	Country           string   `json:"country"`
	Region            string   `json:"region"`
	ContactName       string   `json:"contact_name"`
	Email             string   `json:"email"`
	Phone             string   `json:"phone"`
	Source            string   `json:"source"`
	CustomerLevel     string   `json:"customer_level"`
	WhatsAppAccountID *int64   `json:"whatsapp_account_id"`
	WhatsAppChatID    string   `json:"whatsapp_chat_id"`
	WhatsAppChatName  string   `json:"whatsapp_chat_name"`
	AvatarURL         string   `json:"avatar_url"`
	Tags              []string `json:"tags"`
	Notes             string   `json:"notes"`
}

type UpdateTradeCustomerRequest struct {
	OwnerID           *int64   `json:"owner_id,omitempty"`
	Name              string   `json:"name" binding:"required"`
	CompanyName       string   `json:"company_name"`
	Country           string   `json:"country"`
	Region            string   `json:"region"`
	ContactName       string   `json:"contact_name"`
	Email             string   `json:"email"`
	Phone             string   `json:"phone"`
	Source            string   `json:"source"`
	Status            string   `json:"status"`
	CustomerLevel     string   `json:"customer_level"`
	WhatsAppAccountID *int64   `json:"whatsapp_account_id"`
	WhatsAppChatID    string   `json:"whatsapp_chat_id"`
	WhatsAppChatName  string   `json:"whatsapp_chat_name"`
	AvatarURL         string   `json:"avatar_url"`
	Tags              []string `json:"tags"`
	Notes             string   `json:"notes"`
}

type UpdateTradeCustomerOwnerRequest struct {
	OwnerID int64 `json:"owner_id" binding:"required"`
}

type TradeCustomerDeleteRequestInput struct {
	Reason string `json:"reason"`
}

type TradeCustomerDeleteDecisionInput struct {
	Decision string `json:"decision" binding:"required"`
	Comment  string `json:"comment"`
}

type CreateTradeOrderItemRequest struct {
	SKU           string  `json:"sku"`
	ProductName   string  `json:"product_name"`
	Description   string  `json:"description"`
	Specification string  `json:"specification"`
	Quantity      float64 `json:"quantity" binding:"gt=0"`
	Unit          string  `json:"unit"`
	TargetPrice   float64 `json:"target_price"`
	// Attachments uploaded beforehand through /upload by the same user.
	ImageAttachmentIDs []int64 `json:"image_attachment_ids"`
	// Used by confirmed orders, which skip quoting: the agreed selling price
	// and, for users who may see cost, what the goods cost.
	SalesPrice            float64  `json:"sales_price"`
	FreightAmount         float64  `json:"freight_amount"`
	SupplierName          string   `json:"supplier_name"`
	SupplierWebsiteName   *string  `json:"supplier_website_name,omitempty"`
	SupplierLink          *string  `json:"supplier_link,omitempty"`
	WeightKG              *float64 `json:"weight_kg,omitempty"`
	SourceCallableQuoteID *int64   `json:"source_callable_quote_id,omitempty"`
	PurchaseCurrency      string   `json:"purchase_currency"`
	PurchasePrice         float64  `json:"purchase_price"`
}

type AddTradeOrderItemsRequest struct {
	Items []CreateTradeOrderItemRequest `json:"items" binding:"required,min=1,dive"`
}

type UpdateTradeStageItemRequest struct {
	OrderItemID      int64          `json:"order_item_id" binding:"required"`
	SKU              string         `json:"sku"`
	ProductName      string         `json:"product_name"`
	Description      string         `json:"description"`
	Specification    string         `json:"specification"`
	Quantity         float64        `json:"quantity"`
	Unit             string         `json:"unit"`
	TargetPrice         float64        `json:"target_price"`
	SupplierName        string         `json:"supplier_name"`
	SupplierWebsiteName *string        `json:"supplier_website_name,omitempty"`
	SupplierLink        *string        `json:"supplier_link,omitempty"`
	PurchaseCurrency    string         `json:"purchase_currency"`
	PurchasePrice    float64        `json:"purchase_price"`
	WeightKG         *float64       `json:"weight_kg,omitempty"`
	ReceivedQuantity float64        `json:"received_quantity"`
	AcceptedQuantity float64        `json:"accepted_quantity"`
	PackedQuantity   float64        `json:"packed_quantity"`
	CartonCount      int            `json:"carton_count"`
	HSCode           string         `json:"hs_code"`
	GrossWeight      float64        `json:"gross_weight"`
	NetWeight        float64        `json:"net_weight"`
	Status           string         `json:"status"`
	WorkflowData     map[string]any `json:"workflow_data"`
}

type UpdateTradeStageShipmentRequest struct {
	BookingNo              string  `json:"booking_no"`
	Carrier                string  `json:"carrier"`
	VesselFlight           string  `json:"vessel_flight"`
	ETD                    string  `json:"etd"`
	ETA                    string  `json:"eta"`
	BLNo                   string  `json:"bl_no"`
	ShippingStatus         string  `json:"shipping_status"`
	ActualFreightCurrency  string  `json:"actual_freight_currency"`
	ActualFreightAmount    float64 `json:"actual_freight_amount"`
	ActualFreightToCNYRate float64 `json:"actual_freight_to_cny_rate"`
	ActualFreightNotes     string  `json:"actual_freight_notes"`
	ActualFreightConfirmed bool    `json:"actual_freight_confirmed,omitempty"`
	Notes                  string  `json:"notes"`
}

type UpdateTradeStageDataRequest struct {
	Items    []UpdateTradeStageItemRequest    `json:"items"`
	Shipment *UpdateTradeStageShipmentRequest `json:"shipment,omitempty"`
}

type TradeItemCostRateInput struct {
	OrderItemID int64   `json:"order_item_id" binding:"required"`
	Rate        float64 `json:"rate" binding:"gte=0"`
	// Currency of the purchase price; empty keeps the stored one.
	Currency string `json:"currency"`
}

type TradeOrderPricingItem struct {
	// Zero adds a new line.
	OrderItemID           int64    `json:"order_item_id"`
	SKU                   string   `json:"sku"`
	ProductName           string   `json:"product_name"`
	Specification         string   `json:"specification"`
	Quantity              float64  `json:"quantity"`
	Unit                  string   `json:"unit"`
	SalesPrice            float64  `json:"sales_price"`
	FreightAmount         float64  `json:"freight_amount"`
	SupplierName          string   `json:"supplier_name"`
	SupplierWebsiteName   *string  `json:"supplier_website_name,omitempty"`
	SupplierLink          *string  `json:"supplier_link,omitempty"`
	WeightKG              *float64 `json:"weight_kg,omitempty"`
	SourceCallableQuoteID *int64   `json:"source_callable_quote_id,omitempty"`
	PurchaseCurrency      string   `json:"purchase_currency"`
	PurchasePrice         float64  `json:"purchase_price"`
}

// UpdateTradeOrderPricingRequest edits only the lines it lists; order-level
// values left nil keep their current value.
type UpdateTradeOrderPricingRequest struct {
	Currency             string                  `json:"currency"`
	PricingMode          *string                 `json:"pricing_mode"`
	OrdoroGrossAmount    *float64                `json:"ordoro_gross_amount"`
	ExchangeRateCNY      *float64                `json:"exchange_rate_cny"`
	PaymentFeeAmount     *float64                `json:"payment_fee_amount"`
	PaymentMethod        *string                 `json:"payment_method"`
	CreditAppliedAmount  *float64                `json:"credit_applied_amount"`
	ActualFreightAmount    *float64                `json:"actual_freight_amount"`
	ActualFreightNotes     *string                 `json:"actual_freight_notes"`
	ActualFreightConfirmed *bool                   `json:"actual_freight_confirmed,omitempty"`
	AdditionalCostAmount   *float64                `json:"additional_cost_amount"`
	AdditionalCostNotes  *string                 `json:"additional_cost_notes"`
	Items                []TradeOrderPricingItem `json:"items"`
	RemovedItemIDs       []int64                 `json:"removed_item_ids"`
}

type UpdateTradeProfitSettingsRequest struct {
	AdditionalCostAmount float64                  `json:"additional_cost_amount" binding:"gte=0"`
	AdditionalCostNotes  string                   `json:"additional_cost_notes"`
	ItemRates            []TradeItemCostRateInput `json:"item_rates"`
}

type CreateTradeOrderRequest struct {
	CustomerID         int64                         `json:"customer_id" binding:"required"`
	OwnerID            int64                         `json:"owner_id,omitempty"`
	Title              string                        `json:"title"`
	Priority           string                        `json:"priority"`
	QuoteDeadline      string                        `json:"quote_deadline"`
	ExpectedShipDate   string                        `json:"expected_ship_date"`
	Currency           string                        `json:"currency"`
	Incoterm           string                        `json:"incoterm"`
	DestinationCountry string                        `json:"destination_country"`
	DestinationPort    string                        `json:"destination_port"`
	PaymentTerms       string                        `json:"payment_terms"`
	PaymentMethod      string                        `json:"payment_method"`
	Notes              string                        `json:"notes"`
	Items              []CreateTradeOrderItemRequest `json:"items" binding:"required,min=1,dive"`
	// A confirmed order is one the customer already accepted and paid: it
	// skips quoting and starts at the first enabled stage after it.
	Confirmed        bool `json:"confirmed"`
	// When creating a customer quotation (Confirmed=false), optionally push it
	// straight from inquiry -> supplier_quote so procurement can quote immediately.
	SubmitToSourcing bool `json:"submit_to_sourcing"`
	DeliveryScope        string  `json:"delivery_scope"`
	PricingMode          string  `json:"pricing_mode"`
	OrdoroGrossAmount    float64 `json:"ordoro_gross_amount"`
	ExchangeRateCNY      float64 `json:"exchange_rate_cny"`
	PaymentFeeAmount    float64 `json:"payment_fee_amount"`
	CreditAppliedAmount float64 `json:"credit_applied_amount"`
	ActualFreightAmount    float64 `json:"actual_freight_amount"`
	ActualFreightNotes     string  `json:"actual_freight_notes"`
	ActualFreightConfirmed bool    `json:"actual_freight_confirmed,omitempty"`
	AdditionalCostAmount   float64 `json:"additional_cost_amount"`
	AdditionalCostNotes string  `json:"additional_cost_notes"`
	// YYYY-MM-DD; confirmed orders default to today.
	DealDate string `json:"deal_date"`
	// YYYY-MM; empty derives it from the deal date and the cycle start day.
	SettlementMonth string `json:"settlement_month"`
	ShippingAddress string `json:"shipping_address"`
	// AI import metadata is service-internal and cannot be supplied through the
	// public create-order API.
	AIImportID      string   `json:"-"`
	AISourceText    string   `json:"-"`
	AIMissingFields []string `json:"-"`
	AIImportModel   string   `json:"-"`
	// Set by the monthly workbook import: the row's identity and the stage the
	// order lands in. Imported orders notify nobody.
	ImportKey   string `json:"-"`
	ImportStage string `json:"-"`
}

type AdvanceTradeOrderRequest struct {
	ToStage string `json:"to_stage" binding:"required"`
	Note    string `json:"note"`
}

// AI import records are intentionally cleared by an explicit user action after
// the operator has filled and checked the missing fields in the order.
type CompleteAITradeImportRequest struct{}

type CreateTradeSupplierRequest struct {
	Name            string `json:"name" binding:"required"`
	CompanyName     string `json:"company_name"`
	ContactName     string `json:"contact_name"`
	Phone           string `json:"phone"`
	Email           string `json:"email"`
	WhatsApp        string `json:"whatsapp"`
	Country         string `json:"country"`
	DefaultCurrency string `json:"default_currency"`
	PaymentMethod   string `json:"payment_method"`
	WebsiteName     string `json:"website_name"`
	Notes           string `json:"notes"`
}

type UpsertTradeSupplierQuoteRequest struct {
	OrderItemID         int64   `json:"order_item_id" binding:"required"`
	SupplierID          int64   `json:"supplier_id" binding:"required"`
	SupplierWebsiteName string  `json:"supplier_website_name"`
	SupplierLink        string  `json:"supplier_link"`
	SalespersonID       *int64  `json:"salesperson_id,omitempty"`
	Currency            string  `json:"currency"`
	UnitPrice       float64  `json:"unit_price" binding:"gte=0"`
	QuoteCurrency   string   `json:"quote_currency"`
	ExchangeRate    float64  `json:"exchange_rate" binding:"gte=0"`
	MarkupPercent   float64  `json:"markup_percent"`
	QuotedUnitPrice float64  `json:"quoted_unit_price" binding:"gte=0"`
	ProfitUnitCNY   float64  `json:"profit_unit_cny"`
	ProfitTotalCNY  float64  `json:"profit_total_cny"`
	WeightKG        float64  `json:"weight_kg" binding:"gte=0"`
	RoundNo         int      `json:"round_no"`
	ParentQuoteID   *int64   `json:"parent_quote_id,omitempty"`
	AdjustMode      string   `json:"adjust_mode"`
	SyncToSheet     *bool    `json:"sync_to_sheet,omitempty"`
	AutoSelect      *bool    `json:"auto_select,omitempty"`
	MOQ             float64  `json:"moq" binding:"gte=0"`
	LeadTimeDays    int      `json:"lead_time_days" binding:"gte=0"`
	ValidUntil      string   `json:"valid_until"`
	Notes           string   `json:"notes"`
}

type BatchTradeSupplierQuoteRequest struct {
	Quotes []UpsertTradeSupplierQuoteRequest `json:"quotes" binding:"required,min=1,dive"`
}

// TradeSupplierQuoteEntry names its supplier either by ID or by name; a name
// that matches no supplier creates one.
type TradeSupplierQuoteEntry struct {
	OrderItemID         int64   `json:"order_item_id"`
	SupplierID          int64   `json:"supplier_id"`
	SupplierName        string  `json:"supplier_name"`
	SupplierWebsiteName string  `json:"supplier_website_name"`
	SupplierLink        string  `json:"supplier_link"`
	SalespersonID       *int64  `json:"salesperson_id,omitempty"`
	Currency            string  `json:"currency"`
	UnitPrice       float64 `json:"unit_price"`
	QuoteCurrency   string  `json:"quote_currency"`
	ExchangeRate    float64 `json:"exchange_rate"`
	MarkupPercent   float64 `json:"markup_percent"`
	QuotedUnitPrice float64 `json:"quoted_unit_price"`
	WeightKG        float64 `json:"weight_kg"`
	ParentQuoteID   *int64  `json:"parent_quote_id,omitempty"`
	AdjustMode      string  `json:"adjust_mode"`
	SyncToSheet     *bool   `json:"sync_to_sheet,omitempty"`
	AutoSelect      *bool   `json:"auto_select,omitempty"`
	MOQ             float64 `json:"moq"`
	LeadTimeDays    int     `json:"lead_time_days"`
	ValidUntil      string  `json:"valid_until"`
	Notes           string  `json:"notes"`
}

type TradeItemAvailabilityInput struct {
	OrderItemID int64  `json:"order_item_id"`
	Unavailable bool   `json:"unavailable"`
	Reason      string `json:"reason"`
}

type SaveTradeSupplierQuotesRequest struct {
	Quotes       []TradeSupplierQuoteEntry    `json:"quotes"`
	Availability []TradeItemAvailabilityInput `json:"availability"`
	SyncToSheet  *bool                        `json:"sync_to_sheet,omitempty"`
}

type SaveTradeSupplierQuotesResult struct {
	Order            *TradeOrder     `json:"order"`
	SavedQuotes      int             `json:"saved_quotes"`
	CreatedSuppliers []TradeSupplier `json:"created_suppliers"`
	UnavailableItems int             `json:"unavailable_items"`
	SyncedSheetRows  int             `json:"synced_sheet_rows"`
	SyncWarning      string          `json:"sync_warning,omitempty"`
}

type TradeCustomerQuoteItemInput struct {
	OrderItemID int64 `json:"order_item_id" binding:"required"`
	// A draft may leave the price empty; it is only required before a round is
	// marked as sent to the customer.
	UnitPrice     float64 `json:"unit_price" binding:"gte=0"`
	MarginPercent float64 `json:"margin_percent" binding:"gte=0"`
	FreightAmount float64 `json:"freight_amount" binding:"gte=0"`
	WeightKG      float64 `json:"weight_kg" binding:"gte=0"`
	Declined      bool    `json:"declined"`
}

// TradeCustomerQuoteRoundRequest carries one round of customer pricing, either
// as a new round (POST) or as a correction of an unfinished one (PUT).
type TradeCustomerQuoteRoundRequest struct {
	Currency            string                        `json:"currency"`
	ExchangeRateCNY     float64                       `json:"exchange_rate_cny"`
	ProfitMarginPercent float64                       `json:"profit_margin_percent"`
	FreightMode         string                        `json:"freight_mode"`
	FreightAmount       float64                       `json:"freight_amount"`
	Status              string                        `json:"status"`
	CustomerFeedback    string                        `json:"customer_feedback"`
	Notes               string                        `json:"notes"`
	Items               []TradeCustomerQuoteItemInput `json:"items" binding:"required,min=1,dive"`
}

type CreateTradeCustomerQuoteRequest = TradeCustomerQuoteRoundRequest

type UpdateTradeCustomerQuoteStatusRequest struct {
	Status           string `json:"status" binding:"required"`
	CustomerFeedback string `json:"customer_feedback"`
	Notes            string `json:"notes"`
	// Products the customer buys when the round is accepted; nil keeps the
	// selection saved with the round.
	SelectedItemIDs []int64 `json:"selected_item_ids"`
}

type UpdateTradeCustomerPaymentRequest struct {
	PaymentStatus   string  `json:"payment_status" binding:"required"`
	PaymentCurrency string  `json:"payment_currency"`
	PaidAmount      float64 `json:"paid_amount" binding:"gte=0"`
}

type LinkTradeInspectionPhotosRequest struct {
	OrderItemID   *int64  `json:"order_item_id"`
	AttachmentIDs []int64 `json:"attachment_ids" binding:"required,min=1"`
	Note          string  `json:"note"`
	PhotoCategory string  `json:"photo_category"`
}

type SetTradeOrderPackingPhotosRequest struct {
	AttachmentIDs []int64 `json:"attachment_ids"`
}

type TradePackingGroupItemInput struct {
	OrderItemID int64   `json:"order_item_id" binding:"required"`
	Quantity    float64 `json:"quantity" binding:"gt=0"`
}

type TradePackingGroupInput struct {
	LengthCM float64                      `json:"length_cm" binding:"gte=0"`
	WidthCM  float64                      `json:"width_cm" binding:"gte=0"`
	HeightCM float64                      `json:"height_cm" binding:"gte=0"`
	WeightKG float64                      `json:"weight_kg" binding:"gte=0"`
	Copies   int                          `json:"copies" binding:"gte=1"`
	Items    []TradePackingGroupItemInput `json:"items" binding:"required,min=1,dive"`
	Notes    string                       `json:"notes"`
}

type UpdateTradePackingGroupsRequest struct {
	Groups []TradePackingGroupInput `json:"groups" binding:"required,min=1,dive"`
}

type ReturnTradeOrderToPurchaseRequest struct {
	Reason string `json:"reason" binding:"required"`
}

type TradePositionAssignmentsRequest struct {
	Assignments map[string][]int64 `json:"assignments" binding:"required"`
}

type UpdateTradeSettingsRequest struct {
	PaymentMethods           []string                       `json:"payment_methods" binding:"required"`
	PaymentRecordPermissions []TradePaymentRecordPermission `json:"payment_record_permissions"`
	PIProfile                *TradePIProfile                `json:"pi_profile"`
	PricingConfig            *TradePricingConfig            `json:"pricing_config,omitempty"`
}

type UpdateTradePricingConfigRequest struct {
	DefaultUSDCNYRate    float64                       `json:"default_usd_cny_rate"`
	DefaultMarkupPercent float64                       `json:"default_markup_percent"`
	MonthlyExchangeRates map[string]map[string]float64 `json:"monthly_exchange_rates"`
	AllowSalesSKULookup  *bool                         `json:"allow_sales_sku_lookup,omitempty"`
}

type TradePIRequest struct {
	QuoteID       int64  `json:"quote_id"`
	IssueDate     string `json:"issue_date"`
	ValidUntil    string `json:"valid_until"`
	PaymentMethod string `json:"payment_method"`
	DeliveryTerms string `json:"delivery_terms"`
	DeliveryTime  string `json:"delivery_time"`
	Notes         string `json:"notes"`
}

type UpdateTradePISellerProfileRequest struct {
	Profile TradePISellerProfile `json:"profile" binding:"required"`
}

type UpdateTradeLabelSettingsRequest struct {
	WidthMM        float64  `json:"width_mm" binding:"gte=20,lte=300"`
	HeightMM       float64  `json:"height_mm" binding:"gte=15,lte=300"`
	PaperSize      string   `json:"paper_size"`
	PaperWidthMM   float64  `json:"paper_width_mm" binding:"gte=50,lte=500"`
	PaperHeightMM  float64  `json:"paper_height_mm" binding:"gte=50,lte=500"`
	Orientation    string   `json:"orientation"`
	MarginTopMM    float64  `json:"margin_top_mm" binding:"gte=0,lte=100"`
	MarginRightMM  float64  `json:"margin_right_mm" binding:"gte=0,lte=100"`
	MarginBottomMM float64  `json:"margin_bottom_mm" binding:"gte=0,lte=100"`
	MarginLeftMM   float64  `json:"margin_left_mm" binding:"gte=0,lte=100"`
	GapXMM         float64  `json:"gap_x_mm" binding:"gte=0,lte=50"`
	GapYMM         float64  `json:"gap_y_mm" binding:"gte=0,lte=50"`
	ContentScale   float64  `json:"content_scale" binding:"gte=0.5,lte=1.8"`
	StartSlot      int      `json:"start_slot" binding:"gte=0,lte=500"`
	OffsetXMM      *float64 `json:"offset_x_mm" binding:"omitempty,gte=0,lte=500"`
	OffsetYMM      *float64 `json:"offset_y_mm" binding:"omitempty,gte=0,lte=500"`
}

type SaveTradeOrderSKULabelSceneRequest struct {
	SceneJSON json.RawMessage `json:"scene_json"`
}

type TradeOrderFilter struct {
	Search     string
	Stage      string
	CustomerID int64
	// "orders" (paid fulfillment orders) | "quotes" (pre-deal customer quotations) | "" (all)
	Kind string
	// YYYY-MM settlement month; empty lists every month.
	SettlementMonth string
	// Service-internal RBAC flag: allow search matching against supplier_name / supplier_tracking_no.
	CanSearchSupplier bool `json:"-"`
}

// UpdateTradeOrderDealRequest edits when an order was closed and where it ships.
type UpdateTradeOrderDealRequest struct {
	DealDate        string  `json:"deal_date"`
	SettlementMonth string  `json:"settlement_month"`
	ShippingAddress *string `json:"shipping_address"`
	OwnerID         *int64  `json:"owner_id,omitempty"`
}

type UpdateTradeOrderOwnerRequest struct {
	OwnerID int64 `json:"owner_id" binding:"required"`
}

type TradeSettlementMonth struct {
	Month  string `json:"month"`
	Orders int64  `json:"orders"`
}

// SetMonthExchangeRateRequest applies one settlement rate (结汇汇率) to the
// orders of a settlement month that are sold in Currency.
type SetMonthExchangeRateRequest struct {
	Currency     string  `json:"currency"`
	Rate         float64 `json:"rate"`
	OnlyMissing  bool    `json:"only_missing"`
}

func NormalizeTradeDeliveryScope(scope string) string {
	switch scope {
	case TradeDeliveryScopeDomestic, "国内", "国内直发", "发国内", "domestic_direct":
		return TradeDeliveryScopeDomestic
	default:
		return TradeDeliveryScopeInternational
	}
}

func (o *TradeOrder) IsDomestic() bool {
	if o == nil {
		return false
	}
	return NormalizeTradeDeliveryScope(o.DeliveryScope) == TradeDeliveryScopeDomestic
}

const (
	CompanyPackingLayoutLetter2Up  = "letter_2up"
	CompanyPackingLayoutA4Standard = "a4_standard"
	CompanyPackingLayoutThermal4x6 = "thermal_4x6"
)

// TradeCompanyPackingListProfile stores one Ordoro-style company packing list
// configuration template owned by the company (stored in trade_settings).
type TradeCompanyPackingListProfile struct {
	ID                    string `json:"id"`
	Name                  string `json:"name"`
	IsDefault             bool   `json:"is_default"`
	Layout                string `json:"layout"` // letter_2up | a4_standard | thermal_4x6
	AccentColor           string `json:"accent_color"`
	DocumentTitle         string `json:"document_title"`
	CompanyName           string `json:"company_name"`
	CompanySubtitle       string `json:"company_subtitle"`
	LogoAttachmentID      *int64 `json:"logo_attachment_id,omitempty"`
	LogoURL               string `json:"logo_url,omitempty"`
	ShipFromAddress       string `json:"ship_from_address"`
	Phone                 string `json:"phone"`
	Email                 string `json:"email"`
	Website               string `json:"website"`
	DefaultShippingMethod string `json:"default_shipping_method"`
	HeaderNote            string `json:"header_note"`
	NotesLabel            string `json:"notes_label"`
	FooterText            string `json:"footer_text"`
	ShowBarcode           bool   `json:"show_barcode"`
	ShowTrayNumber        bool   `json:"show_tray_number"`
	ShowShipFrom          bool   `json:"show_ship_from"`
	ShowShipTo            bool   `json:"show_ship_to"`
	ShowShippingMethod    bool   `json:"show_shipping_method"`
	ShowItemDescription   bool   `json:"show_item_description"`
	CleanSKU              bool   `json:"clean_sku"`
	ShowUnit              bool   `json:"show_unit"`
	ShowPrices            bool   `json:"show_prices"`
	ShowCartonSummary     bool   `json:"show_carton_summary"`
	ShowOrderNotes        bool   `json:"show_order_notes"`
	ShowSignatureLine     bool   `json:"show_signature_line"`
}

type TradeCompanyPackingListConfig struct {
	CanManage     bool                             `json:"can_manage"`
	CanViewPrices bool                             `json:"can_view_prices"`
	Profiles      []TradeCompanyPackingListProfile `json:"profiles"`
}

type UpdateTradeCompanyPackingListsRequest struct {
	Profiles []TradeCompanyPackingListProfile `json:"profiles" binding:"required,min=1"`
}

type TradeCompanyPackingListLogoResult struct {
	AttachmentID int64  `json:"attachment_id"`
	URL          string `json:"url"`
}

type TradeCompanyPackingListRenderOptions struct {
	ProfileID           string `json:"profile_id"`
	Layout              string `json:"layout"`
	ShowPrices          *bool  `json:"show_prices,omitempty"`
	CleanSKU            *bool  `json:"clean_sku,omitempty"`
	ShowItemDescription *bool  `json:"show_item_description,omitempty"`
	ShowCartonSummary   *bool  `json:"show_carton_summary,omitempty"`
	ShowBarcode         *bool  `json:"show_barcode,omitempty"`
	TrayStart           int    `json:"tray_start,omitempty"`
}

type BatchCompanyPackingListRequest struct {
	OrderIDs []int64                              `json:"order_ids" binding:"required,min=1"`
	Options  TradeCompanyPackingListRenderOptions `json:"options"`
}
