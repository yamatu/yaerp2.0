package model

import (
	"strings"
	"time"
)

// FormatTradeDisplayName returns a clean, capitalized display name for trade
// owners and salespersons, preferring a non-admin HR full name when available
// and capitalizing plain lowercase ASCII handles (e.g. "flora" -> "Flora").
func FormatTradeDisplayName(username, hrFullName string) string {
	full := strings.TrimSpace(hrFullName)
	if full != "" && !strings.EqualFold(full, "admin") {
		return capitalizeLowerASCIIWord(full)
	}
	user := strings.TrimSpace(username)
	if user == "" {
		return ""
	}
	if strings.EqualFold(user, "admin") {
		return "管理员"
	}
	return capitalizeLowerASCIIWord(user)
}

func capitalizeLowerASCIIWord(s string) string {
	if s == "" {
		return ""
	}
	for _, r := range s {
		if r < 'a' || r > 'z' {
			return s
		}
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

type TradeSalespersonOption struct {
	ID            int64    `json:"id"`
	Username      string   `json:"username"`
	DisplayName   string   `json:"display_name"`
	Avatar        string   `json:"avatar"`
	PositionCodes []string `json:"position_codes"`
}

type TradeSalespersonListResponse struct {
	Items []TradeSalespersonOption `json:"items"`
}

type TradeProcurementQuoteImage struct {
	ID                 int64     `json:"id"`
	ProcurementQuoteID int64     `json:"procurement_quote_id"`
	AttachmentID       int64     `json:"attachment_id"`
	ContentHash        string    `json:"-"`
	URL                string    `json:"url"`
	ThumbnailURL       string    `json:"thumbnail_url"`
	Filename           string    `json:"filename"`
	Caption            string    `json:"caption"`
	SortOrder          int       `json:"sort_order"`
	UploadedBy         *int64    `json:"uploaded_by,omitempty"`
	CreatedAt          time.Time `json:"created_at"`
}

// TradeProcurementQuote represents a procurement quote entry managed strictly
// by admin / manager / purchasing / sourcing roles. Salespersons NEVER receive
// this struct; they ONLY receive TradeCallableQuote.
type TradeProcurementQuote struct {
	ID                  int64                        `json:"id"`
	QuoteCode           string                       `json:"quote_code"`
	SalespersonID       int64                        `json:"salesperson_id"`
	SalespersonName     string                       `json:"salesperson_name"`
	OrderID             *int64                       `json:"order_id,omitempty"`
	OrderNo             string                       `json:"order_no,omitempty"`
	OrderItemID         *int64                       `json:"order_item_id,omitempty"`
	SupplierQuoteID     *int64                       `json:"supplier_quote_id,omitempty"`
	SKU                 string                       `json:"sku"`
	ProductName         string                       `json:"product_name"`
	Specification       string                       `json:"specification"`
	Quantity            float64                      `json:"quantity"`
	Unit                string                       `json:"unit"`
	SupplierID          *int64                       `json:"supplier_id,omitempty"`
	SupplierCode        string                       `json:"supplier_code,omitempty"`
	SupplierName        string                       `json:"supplier_name"`
	SupplierWebsiteName string                       `json:"supplier_website_name"`
	SupplierLink        string                       `json:"supplier_link"`
	CostCurrency        string                       `json:"cost_currency"`
	CostUnitPrice       float64                      `json:"cost_unit_price"`
	ExchangeRate        float64                      `json:"exchange_rate,omitempty"`
	MarkupPercent       float64                      `json:"markup_percent,omitempty"`
	ProfitUnitCNY       float64                      `json:"profit_unit_cny,omitempty"`
	ProfitTotalCNY      float64                      `json:"profit_total_cny,omitempty"`
	CallableCurrency    string                       `json:"callable_currency"`
	CallableUnitPrice   float64                      `json:"callable_unit_price"`
	WeightKG            float64                      `json:"weight_kg"`
	MOQ                 float64                      `json:"moq"`
	LeadTimeDays        int                          `json:"lead_time_days"`
	ValidUntil          *time.Time                   `json:"valid_until,omitempty"`
	InternalNotes       string                       `json:"internal_notes"`
	PublicNotes         string                       `json:"public_notes"`
	Images              []TradeProcurementQuoteImage `json:"images"`
	CreatedBy           int64                        `json:"created_by"`
	CreatedByName       string                       `json:"created_by_name"`
	UpdatedBy           *int64                       `json:"updated_by,omitempty"`
	CreatedAt           time.Time                    `json:"created_at"`
	UpdatedAt           time.Time                    `json:"updated_at"`
}

// TradeCallableQuote is the dedicated, zero-cost DTO returned to salespersons
// via GET /api/trade/callable-quotes. It intentionally contains ZERO supplier,
// cost, website, Taobao link, markup, profit, or internal note fields so it is
// structurally impossible for JSON serialization to leak cost secrets to sales.
type TradeCallableQuote struct {
	ID                int64                        `json:"id"`
	QuoteCode         string                       `json:"quote_code"`
	SalespersonID     int64                        `json:"salesperson_id"`
	SalespersonName   string                       `json:"salesperson_name"`
	SKU               string                       `json:"sku"`
	ProductName       string                       `json:"product_name"`
	Specification     string                       `json:"specification"`
	Quantity          float64                      `json:"quantity"`
	Unit              string                       `json:"unit"`
	CallableCurrency  string                       `json:"callable_currency"`
	CallableUnitPrice float64                      `json:"callable_unit_price"`
	WeightKG          float64                      `json:"weight_kg"`
	MOQ               float64                      `json:"moq"`
	LeadTimeDays      int                          `json:"lead_time_days"`
	ValidUntil        *time.Time                   `json:"valid_until,omitempty"`
	PublicNotes       string                       `json:"public_notes"`
	Images            []TradeProcurementQuoteImage `json:"images"`
	OrderID           *int64                       `json:"order_id,omitempty"`
	OrderNo           string                       `json:"order_no,omitempty"`
	CreatedAt         time.Time                    `json:"created_at"`
	UpdatedAt         time.Time                    `json:"updated_at"`
}

type SaveTradeProcurementQuoteRequest struct {
	SalespersonID       int64   `json:"salesperson_id" binding:"required"`
	OrderID             *int64  `json:"order_id,omitempty"`
	OrderItemID         *int64  `json:"order_item_id,omitempty"`
	SKU                 string  `json:"sku"`
	ProductName         string  `json:"product_name"`
	Specification       string  `json:"specification"`
	Quantity            float64 `json:"quantity"`
	Unit                string  `json:"unit"`
	SupplierID          *int64  `json:"supplier_id,omitempty"`
	SupplierName        string  `json:"supplier_name"`
	SupplierWebsiteName string  `json:"supplier_website_name"`
	SupplierLink        string  `json:"supplier_link"`
	CostCurrency        string  `json:"cost_currency"`
	CostUnitPrice       float64 `json:"cost_unit_price"`
	ExchangeRate        float64 `json:"exchange_rate"`
	MarkupPercent       float64 `json:"markup_percent"`
	CallableCurrency    string  `json:"callable_currency"`
	CallableUnitPrice   float64 `json:"callable_unit_price"`
	WeightKG            float64 `json:"weight_kg"`
	MOQ                 float64 `json:"moq"`
	LeadTimeDays        int     `json:"lead_time_days"`
	ValidUntil          string  `json:"valid_until"`
	InternalNotes       string  `json:"internal_notes"`
	PublicNotes         string  `json:"public_notes"`
	ImageAttachmentIDs  []int64 `json:"image_attachment_ids,omitempty"`
	AutoCreateSupplier  bool    `json:"auto_create_supplier,omitempty"`
}

type TradeProcurementQuoteFilter struct {
	Search        string
	SalespersonID int64
	SupplierID    int64
	WebsiteName   string
	OrderID       int64
	Limit         int
}
