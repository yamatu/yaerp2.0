package model

import "time"

// TradeQuoteSheetColumnMap stores optional 0-based column indices for a bound
// quote sheet. Nil entries fall back to header auto-detection.
type TradeQuoteSheetColumnMap struct {
	SKU           *int `json:"sku,omitempty"`
	SupplierPrice *int `json:"supplier_price,omitempty"`
	SalesPrice    *int `json:"sales_price,omitempty"`
	SupplierName        *int `json:"supplier_name,omitempty"`
	SupplierWebsiteName *int `json:"supplier_website_name,omitempty"`
	SupplierLink        *int `json:"supplier_link,omitempty"`
	QuoteDate     *int `json:"quote_date,omitempty"`
	OrderDate     *int `json:"order_date,omitempty"`
	CustomerName  *int `json:"customer_name,omitempty"`
	Quantity      *int `json:"quantity,omitempty"`
	Notes         *int `json:"notes,omitempty"`
	Profit        *int `json:"profit,omitempty"`
	WeightKG      *int `json:"weight_kg,omitempty"`
	OrderStatus   *int `json:"order_status,omitempty"`
	ExchangeRate  *int `json:"exchange_rate,omitempty"`
	MarkupPercent *int `json:"markup_percent,omitempty"`
	LeadTime      *int `json:"lead_time,omitempty"`
	QuoteRound    *int `json:"quote_round,omitempty"`
}

type TradeQuoteSheetBinding struct {
	ID                  int64                    `json:"id"`
	WorkbookID          int64                    `json:"workbook_id"`
	WorkbookName        string                   `json:"workbook_name"`
	SheetID             int64                    `json:"sheet_id"`
	SheetName           string                   `json:"sheet_name"`
	Label               string                   `json:"label"`
	HeaderRow           int                      `json:"header_row"` // -1 = auto-detect
	ColumnMap           TradeQuoteSheetColumnMap `json:"column_map"`
	SupplierCurrency    string                   `json:"supplier_currency"`
	SalesCurrency       string                   `json:"sales_currency"`
	Priority            int                      `json:"priority"`
	Enabled             bool                     `json:"enabled"`
	AllowSalesSellPrice bool                     `json:"allow_sales_sell_price"`
	AllowSalesCostRef   bool                     `json:"allow_sales_cost_ref"`
	AutoAppendEnabled   bool                     `json:"auto_append_enabled"`
	IndexedRowCount     int                      `json:"indexed_row_count"`
	SheetUpdatedAt      time.Time                `json:"sheet_updated_at"`
	CreatedBy           *int64                   `json:"created_by,omitempty"`
	CreatedAt           time.Time                `json:"created_at"`
	UpdatedAt           time.Time                `json:"updated_at"`
}

type SaveTradeQuoteSheetBindingRequest struct {
	WorkbookID          int64                    `json:"workbook_id"`
	SheetID             int64                    `json:"sheet_id" binding:"required"`
	Label               string                   `json:"label"`
	HeaderRow           *int                     `json:"header_row"`
	ColumnMap           TradeQuoteSheetColumnMap `json:"column_map"`
	SupplierCurrency    string                   `json:"supplier_currency"`
	SalesCurrency       string                   `json:"sales_currency"`
	Priority            *int                     `json:"priority"`
	Enabled             *bool                    `json:"enabled"`
	AllowSalesSellPrice *bool                    `json:"allow_sales_sell_price"`
	AllowSalesCostRef   *bool                    `json:"allow_sales_cost_ref"`
	AutoAppendEnabled   *bool                    `json:"auto_append_enabled"`
}

type TradeQuoteSheetCandidateSheet struct {
	SheetID   int64     `json:"sheet_id"`
	SheetName string    `json:"sheet_name"`
	SortOrder int       `json:"sort_order"`
	Bound     bool      `json:"bound"`
	BindingID int64     `json:"binding_id,omitempty"`
	UpdatedAt time.Time `json:"updated_at"`
}

type TradeQuoteSheetCandidateWorkbook struct {
	WorkbookID   int64                           `json:"workbook_id"`
	WorkbookName string                          `json:"workbook_name"`
	OwnerName    string                          `json:"owner_name"`
	UpdatedAt    time.Time                       `json:"updated_at"`
	Sheets       []TradeQuoteSheetCandidateSheet `json:"sheets"`
}

type TradeQuoteSheetHeaderCol struct {
	ColIndex int    `json:"col_index"`
	ColLabel string `json:"col_label"` // e.g. "A", "B", "C"
	Title    string `json:"title"`
}

type TradeQuoteSheetPreviewRequest struct {
	SheetID          int64                    `json:"sheet_id" binding:"required"`
	HeaderRow        *int                     `json:"header_row"`
	ColumnMap        TradeQuoteSheetColumnMap `json:"column_map"`
	SupplierCurrency string                   `json:"supplier_currency"`
	SalesCurrency    string                   `json:"sales_currency"`
}

type TradeQuoteSheetPreview struct {
	WorkbookID        int64                      `json:"workbook_id"`
	WorkbookName      string                     `json:"workbook_name"`
	SheetID           int64                      `json:"sheet_id"`
	SheetName         string                     `json:"sheet_name"`
	DetectedHeaderRow int                        `json:"detected_header_row"` // 0-based
	Headers           []TradeQuoteSheetHeaderCol `json:"headers"`
	ResolvedColumnMap TradeQuoteSheetColumnMap   `json:"resolved_column_map"`
	TotalSheetRows    int                        `json:"total_sheet_rows"`
	IndexedQuoteRows  int                        `json:"indexed_quote_rows"`
	Samples           []TradeQuoteSheetMatch     `json:"samples"`
}

type TradeQuoteSheetMatch struct {
	BindingID        int64   `json:"binding_id"`
	BindingLabel     string  `json:"binding_label"`
	WorkbookID       int64   `json:"workbook_id"`
	WorkbookName     string  `json:"workbook_name"`
	SheetID          int64   `json:"sheet_id"`
	SheetName        string  `json:"sheet_name"`
	RowNumber        int     `json:"row_number"` // 1-based spreadsheet row
	SKU              string  `json:"sku"`
	SupplierPrice    float64 `json:"supplier_price,omitempty"`
	SupplierPriceRaw string  `json:"supplier_price_raw,omitempty"`
	SupplierCurrency string  `json:"supplier_currency,omitempty"`
	SalesPrice       float64 `json:"sales_price,omitempty"`
	SalesPriceRaw    string  `json:"sales_price_raw,omitempty"`
	SalesCurrency    string  `json:"sales_currency,omitempty"`
	SupplierName        string  `json:"supplier_name,omitempty"`
	SupplierWebsiteName string  `json:"supplier_website_name,omitempty"`
	SupplierLink        string  `json:"supplier_link,omitempty"`
	QuoteDate        string  `json:"quote_date,omitempty"`
	DateInherited    bool    `json:"date_inherited,omitempty"`
	CustomerName     string  `json:"customer_name,omitempty"`
	Quantity         string  `json:"quantity,omitempty"`
	WeightKG         string  `json:"weight_kg,omitempty"`
	ExchangeRate     string  `json:"exchange_rate,omitempty"`
	MarkupPercent    string  `json:"markup_percent,omitempty"`
	LeadTime         string  `json:"lead_time,omitempty"`
	QuoteRound       string  `json:"quote_round,omitempty"`
	Profit           string  `json:"profit,omitempty"`
	OrderStatus      string  `json:"order_status,omitempty"`
	Notes            string  `json:"notes,omitempty"`
	MatchType        string  `json:"match_type,omitempty"` // exact | prefix | contains
	MatchScore       int     `json:"match_score,omitempty"`
}

type TradeQuoteSheetSearchResponse struct {
	Query                  string                 `json:"query"`
	Sort                   string                 `json:"sort"`
	CanViewSupplierPricing bool                   `json:"can_view_supplier_pricing"`
	CanViewCustomerPricing bool                   `json:"can_view_customer_pricing"`
	CanViewSupplierDetails bool                   `json:"can_view_supplier_details"`
	CanViewProfit          bool                   `json:"can_view_profit"`
	CanManageBindings      bool                   `json:"can_manage_bindings"`
	RequireSpecificSKU     bool                   `json:"require_specific_sku"`
	MinQueryLength         int                    `json:"min_query_length,omitempty"`
	Notice                 string                 `json:"notice,omitempty"`
	BindingCount           int                    `json:"binding_count"`
	Total                  int                    `json:"total"`
	Suppliers              []string               `json:"suppliers"`
	Matches                []TradeQuoteSheetMatch `json:"matches"`
}

type TradeQuoteSheetBatchMatchRequest struct {
	SKUs []string `json:"skus"`
}

type TradeQuoteSheetBatchSummary struct {
	SKU                    string                 `json:"sku"`
	MatchCount             int                    `json:"match_count"`
	ExactCount             int                    `json:"exact_count"`
	MinSupplierPrice       float64                `json:"min_supplier_price,omitempty"`
	MaxSupplierPrice       float64                `json:"max_supplier_price,omitempty"`
	LatestSupplierPrice    float64                `json:"latest_supplier_price,omitempty"`
	LatestSupplierCurrency string                 `json:"latest_supplier_currency,omitempty"`
	LatestSupplierName     string                 `json:"latest_supplier_name,omitempty"`
	LatestSupplierLink     string                 `json:"latest_supplier_link,omitempty"`
	LatestSalesPrice       float64                `json:"latest_sales_price,omitempty"`
	LatestSalesCurrency    string                 `json:"latest_sales_currency,omitempty"`
	LatestWeightKG         string                 `json:"latest_weight_kg,omitempty"`
	LatestQuoteDate        string                 `json:"latest_quote_date,omitempty"`
	Suppliers              []string               `json:"suppliers,omitempty"`
	TopMatches             []TradeQuoteSheetMatch `json:"top_matches,omitempty"`
}

type TradeQuoteSheetBatchMatchResponse struct {
	BindingCount           int                                    `json:"binding_count"`
	CanViewSupplierPricing bool                                   `json:"can_view_supplier_pricing"`
	CanViewCustomerPricing bool                                   `json:"can_view_customer_pricing"`
	CanViewProfit          bool                                   `json:"can_view_profit"`
	CanManageBindings      bool                                   `json:"can_manage_bindings"`
	Results                map[string]TradeQuoteSheetBatchSummary `json:"results"`
}
