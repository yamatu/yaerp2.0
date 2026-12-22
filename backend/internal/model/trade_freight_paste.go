package model

// TradeFreightPastePreviewRequest asks the server to parse pasted rows from
// Excel/WPS (either the fixed monthly workbook format or compact SKU+freight
// lines) and auto-match them against existing ERP orders without uploading a file.
type TradeFreightPastePreviewRequest struct {
	Text            string `json:"text"`
	DefaultCurrency string `json:"default_currency"`
	OnlyFillEmpty   bool   `json:"only_fill_empty"`
	UpdateTracking  bool   `json:"update_tracking"`
}

// TradeFreightPasteCandidate is one existing ERP order that could match a pasted row.
type TradeFreightPasteCandidate struct {
	OrderID               int64   `json:"order_id"`
	OrderNo               string  `json:"order_no"`
	OrdoroOrderNumber     string  `json:"ordoro_order_number,omitempty"`
	CustomerName          string  `json:"customer_name"`
	Stage                 string  `json:"stage"`
	DealDate              string  `json:"deal_date,omitempty"`
	Currency              string  `json:"currency"`
	TotalAmount           float64 `json:"total_amount"`
	OrdoroGrossAmount     float64 `json:"ordoro_gross_amount,omitempty"`
	ItemsSummary          string  `json:"items_summary"`
	CurrentFreightAmount  float64 `json:"current_freight_amount"`
	CurrentFreightCurrency string `json:"current_freight_currency"`
	CurrentFreightNotes   string  `json:"current_freight_notes,omitempty"`
	CurrentTrackingNo     string  `json:"current_tracking_no,omitempty"`
	Score                 int     `json:"score"`
	MatchReason           string  `json:"match_reason"`
}

// TradeFreightPasteRow is one parsed pasted row together with its match against ERP orders.
type TradeFreightPasteRow struct {
	RowNumber              int                          `json:"row_number"`
	CustomerLabel          string                       `json:"customer_label,omitempty"`
	DealDate               string                       `json:"deal_date,omitempty"`
	SKU                    string                       `json:"sku,omitempty"`
	Quantity               float64                      `json:"quantity,omitempty"`
	GoodsAmount            float64                      `json:"goods_amount,omitempty"`
	TotalAmount            float64                      `json:"total_amount,omitempty"`
	OrderNoHint            string                       `json:"order_no_hint,omitempty"`
	TrackingNo             string                       `json:"tracking_no,omitempty"`
	ActualFreightAmount    float64                      `json:"actual_freight_amount"`
	ActualFreightCurrency  string                       `json:"actual_freight_currency"`
	ActualFreightNotes     string                       `json:"actual_freight_notes,omitempty"`
	MatchStatus            string                       `json:"match_status"` // matched, ambiguous, cancelled_order, unmatched, invalid
	MatchType              string                       `json:"match_type,omitempty"` // order_no, tracking, sku_exact, sku_scored, sku_ambiguous
	MatchReason            string                       `json:"match_reason,omitempty"`
	MatchedOrderID         int64                        `json:"matched_order_id,omitempty"`
	MatchedOrderNo         string                       `json:"matched_order_no,omitempty"`
	MatchedCustomerName    string                       `json:"matched_customer_name,omitempty"`
	MatchedStage           string                       `json:"matched_stage,omitempty"`
	MatchedDealDate        string                       `json:"matched_deal_date,omitempty"`
	MatchedItemsSummary    string                       `json:"matched_items_summary,omitempty"`
	CurrentFreightAmount   float64                      `json:"current_freight_amount"`
	CurrentFreightCurrency string                       `json:"current_freight_currency,omitempty"`
	CurrentFreightNotes    string                       `json:"current_freight_notes,omitempty"`
	CurrentTrackingNo      string                       `json:"current_tracking_no,omitempty"`
	AlreadySame            bool                         `json:"already_same"`
	HasExistingFreight     bool                         `json:"has_existing_freight"`
	RecommendedApply       bool                         `json:"recommended_apply"`
	Candidates             []TradeFreightPasteCandidate `json:"candidates"`
}

type TradeFreightPasteSummary struct {
	TotalRows        int     `json:"total_rows"`
	MatchedCount     int     `json:"matched_count"`
	AmbiguousCount   int     `json:"ambiguous_count"`
	CancelledCount   int     `json:"cancelled_count"`
	UnmatchedCount   int     `json:"unmatched_count"`
	AlreadySameCount int     `json:"already_same_count"`
	ReadyApplyCount  int     `json:"ready_apply_count"`
	ReadyFreightCNY  float64 `json:"ready_freight_cny"`
}

type TradeFreightPastePreviewResponse struct {
	DetectedFormat string                   `json:"detected_format"`
	FormatLabel    string                   `json:"format_label"`
	Currency       string                   `json:"currency"`
	Warnings       []string                 `json:"warnings"`
	Summary        TradeFreightPasteSummary `json:"summary"`
	Rows           []TradeFreightPasteRow   `json:"rows"`
}

type TradeFreightPasteApplyItem struct {
	RowNumber              int     `json:"row_number"`
	OrderID                int64   `json:"order_id"`
	ActualFreightAmount    float64 `json:"actual_freight_amount"`
	ActualFreightCurrency  string  `json:"actual_freight_currency"`
	ActualFreightToCNYRate float64 `json:"actual_freight_to_cny_rate"`
	ActualFreightNotes     string  `json:"actual_freight_notes"`
	TrackingNo             string  `json:"tracking_no"`
	UpdateTracking         bool    `json:"update_tracking"`
	OnlyFillEmpty          bool    `json:"only_fill_empty"`
}

type TradeFreightPasteApplyRequest struct {
	Items []TradeFreightPasteApplyItem `json:"items"`
}

type TradeFreightPasteApplyRowResult struct {
	RowNumber       int     `json:"row_number"`
	OrderID         int64   `json:"order_id"`
	OrderNo         string  `json:"order_no,omitempty"`
	Status          string  `json:"status"` // updated, skipped, failed
	OldFreight      float64 `json:"old_freight"`
	NewFreight      float64 `json:"new_freight"`
	TrackingUpdated bool    `json:"tracking_updated,omitempty"`
	Message         string  `json:"message,omitempty"`
}

type TradeFreightPasteApplyResponse struct {
	Updated int                               `json:"updated"`
	Skipped int                               `json:"skipped"`
	Failed  int                               `json:"failed"`
	Results []TradeFreightPasteApplyRowResult `json:"results"`
}
