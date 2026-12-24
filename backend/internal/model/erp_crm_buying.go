package model

import "time"

// ============================================================================
// CRM: Sales Stages
// ============================================================================

type ERPCRMSalesStage struct {
	ID                 int64     `json:"id"`
	Code               string    `json:"code"`
	Name               string    `json:"name"`
	DefaultProbability float64   `json:"default_probability"`
	SortOrder          int       `json:"sort_order"`
	Color              string    `json:"color"`
	IsClosedWon        bool      `json:"is_closed_won"`
	IsClosedLost       bool      `json:"is_closed_lost"`
	Enabled            bool      `json:"enabled"`
	CreatedAt          time.Time `json:"created_at"`
	UpdatedAt          time.Time `json:"updated_at"`
}

type ERPCRMSalesStageInput struct {
	Code               string  `json:"code" binding:"required,max=32"`
	Name               string  `json:"name" binding:"required,max=80"`
	DefaultProbability float64 `json:"default_probability"`
	SortOrder          int     `json:"sort_order"`
	Color              string  `json:"color"`
	IsClosedWon        bool    `json:"is_closed_won"`
	IsClosedLost       bool    `json:"is_closed_lost"`
	Enabled            *bool   `json:"enabled,omitempty"`
}

// ============================================================================
// CRM: Leads & Public Lead Pool
// ============================================================================

type ERPCRMLead struct {
	ID                     int64          `json:"id"`
	LeadNo                 string         `json:"lead_no"`
	LeadName               string         `json:"lead_name"`
	CompanyName            string         `json:"company_name"`
	ContactName            string         `json:"contact_name"`
	Email                  string         `json:"email"`
	Phone                  string         `json:"phone"`
	WhatsApp               string         `json:"whatsapp"`
	Website                string         `json:"website"`
	Country                string         `json:"country"`
	Region                 string         `json:"region"`
	TerritoryID            *int64         `json:"territory_id,omitempty"`
	TerritoryName          string         `json:"territory_name,omitempty"`
	Source                 string         `json:"source"`
	UTMSource              string         `json:"utm_source"`
	UTMMedium              string         `json:"utm_medium"`
	UTMCampaign            string         `json:"utm_campaign"`
	Status                 string         `json:"status"`
	QualificationStatus    string         `json:"qualification_status"`
	IsPool                 bool           `json:"is_pool"`
	OwnerID                *int64         `json:"owner_id,omitempty"`
	OwnerName              string         `json:"owner_name,omitempty"`
	ClaimedAt              *time.Time     `json:"claimed_at,omitempty"`
	FirstResponseAt        *time.Time     `json:"first_response_at,omitempty"`
	FirstResponseSeconds   *int64         `json:"first_response_seconds,omitempty"`
	NextFollowupAt         *time.Time     `json:"next_followup_at,omitempty"`
	LastFollowupAt         *time.Time     `json:"last_followup_at,omitempty"`
	ConvertedCustomerID    *int64         `json:"converted_customer_id,omitempty"`
	ConvertedCustomerCode  string         `json:"converted_customer_code,omitempty"`
	ConvertedOpportunityID *int64         `json:"converted_opportunity_id,omitempty"`
	ConvertedAt            *time.Time     `json:"converted_at,omitempty"`
	EstimatedValue         float64        `json:"estimated_value"`
	Currency               string         `json:"currency"`
	Tags                   []string       `json:"tags"`
	Notes                  string         `json:"notes"`
	CustomFields           map[string]any `json:"custom_fields"`
	CreatedBy              *int64         `json:"created_by,omitempty"`
	CreatedAt              time.Time      `json:"created_at"`
	UpdatedAt              time.Time      `json:"updated_at"`
	Activities             []ERPCRMActivity `json:"activities,omitempty"`
}

type ERPCRMLeadInput struct {
	LeadName            string         `json:"lead_name" binding:"required,max=200"`
	CompanyName         string         `json:"company_name"`
	ContactName         string         `json:"contact_name"`
	Email               string         `json:"email"`
	Phone               string         `json:"phone"`
	WhatsApp            string         `json:"whatsapp"`
	Website             string         `json:"website"`
	Country             string         `json:"country"`
	Region              string         `json:"region"`
	TerritoryID         *int64         `json:"territory_id,omitempty"`
	Source              string         `json:"source"`
	UTMSource           string         `json:"utm_source"`
	UTMMedium           string         `json:"utm_medium"`
	UTMCampaign         string         `json:"utm_campaign"`
	Status              string         `json:"status"`
	QualificationStatus string         `json:"qualification_status"`
	IsPool              bool           `json:"is_pool"`
	OwnerID             *int64         `json:"owner_id,omitempty"`
	NextFollowupAt      *time.Time     `json:"next_followup_at,omitempty"`
	EstimatedValue      float64        `json:"estimated_value"`
	Currency            string         `json:"currency"`
	Tags                []string       `json:"tags"`
	Notes               string         `json:"notes"`
	CustomFields        map[string]any `json:"custom_fields"`
}

type ERPCRMLeadFilter struct {
	Search              string
	Status              string
	QualificationStatus string
	Source              string
	OwnerID             *int64
	IsPool              *bool
	OnlyOwnUserID       *int64
	Page                int
	Size                int
}

type ERPCRMLeadReleaseRequest struct {
	Reason string `json:"reason"`
}

type ERPCRMLeadConvertRequest struct {
	ExistingCustomerID *int64                    `json:"existing_customer_id,omitempty"`
	CustomerLevel      string                    `json:"customer_level"`
	CreateOpportunity  bool                      `json:"create_opportunity"`
	OpportunityTitle   string                    `json:"opportunity_title"`
	StageID            *int64                    `json:"stage_id,omitempty"`
	ExpectedAmount     *float64                  `json:"expected_amount,omitempty"`
	Currency           string                    `json:"currency"`
	ExchangeRateCNY    float64                   `json:"exchange_rate_cny"`
	ExpectedCloseDate  string                    `json:"expected_close_date"`
	Items              []ERPCRMOpportunityItemIn `json:"items,omitempty"`
	Notes              string                    `json:"notes"`
}

type ERPCRMLeadConvertResult struct {
	Lead        *ERPCRMLead        `json:"lead"`
	Customer    *TradeCustomer     `json:"customer"`
	Opportunity *ERPCRMOpportunity `json:"opportunity,omitempty"`
}

// ============================================================================
// CRM: Opportunities & Opportunity Items
// ============================================================================

type ERPCRMOpportunityItem struct {
	ID            int64     `json:"id"`
	OpportunityID int64     `json:"opportunity_id"`
	LineNo        int       `json:"line_no"`
	ItemID        *int64    `json:"item_id,omitempty"`
	SKU           string    `json:"sku"`
	ProductName   string    `json:"product_name"`
	Specification string    `json:"specification"`
	Qty           float64   `json:"qty"`
	Unit          string    `json:"unit"`
	ExpectedPrice float64   `json:"expected_price"`
	Amount        float64   `json:"amount"`
	Notes         string    `json:"notes"`
	CreatedAt     time.Time `json:"created_at"`
}

type ERPCRMOpportunityItemIn struct {
	ItemID        *int64  `json:"item_id,omitempty"`
	SKU           string  `json:"sku"`
	ProductName   string  `json:"product_name" binding:"required,max=240"`
	Specification string  `json:"specification"`
	Qty           float64 `json:"qty"`
	Unit          string  `json:"unit"`
	ExpectedPrice float64 `json:"expected_price"`
	Notes         string  `json:"notes"`
}

type ERPCRMOpportunity struct {
	ID                   int64                   `json:"id"`
	OppNo                string                  `json:"opp_no"`
	Title                string                  `json:"title"`
	LeadID               *int64                  `json:"lead_id,omitempty"`
	LeadNo               string                  `json:"lead_no,omitempty"`
	CustomerID           *int64                  `json:"customer_id,omitempty"`
	CustomerCode         string                  `json:"customer_code,omitempty"`
	CustomerName         string                  `json:"customer_name,omitempty"`
	CustomerCompany      string                  `json:"customer_company,omitempty"`
	StageID              int64                   `json:"stage_id"`
	StageCode            string                  `json:"stage_code,omitempty"`
	StageName            string                  `json:"stage_name,omitempty"`
	StageColor           string                  `json:"stage_color,omitempty"`
	IsClosedWon          bool                    `json:"is_closed_won"`
	IsClosedLost         bool                    `json:"is_closed_lost"`
	Status               string                  `json:"status"`
	Probability          float64                 `json:"probability"`
	Currency             string                  `json:"currency"`
	ExpectedAmount       float64                 `json:"expected_amount"`
	ExchangeRateCNY      float64                 `json:"exchange_rate_cny"`
	ExpectedAmountCNY    float64                 `json:"expected_amount_cny"`
	WeightedAmountCNY    float64                 `json:"weighted_amount_cny"`
	ExpectedCloseDate    string                  `json:"expected_close_date,omitempty"`
	OwnerID              int64                   `json:"owner_id"`
	OwnerName            string                  `json:"owner_name,omitempty"`
	Source               string                  `json:"source"`
	CompetitorNames      string                  `json:"competitor_names"`
	LostReason           string                  `json:"lost_reason"`
	LostDetail           string                  `json:"lost_detail"`
	LostAt               *time.Time              `json:"lost_at,omitempty"`
	WonAt                *time.Time              `json:"won_at,omitempty"`
	FirstResponseAt      *time.Time              `json:"first_response_at,omitempty"`
	FirstResponseSeconds *int64                  `json:"first_response_seconds,omitempty"`
	ConvertedOrderID     *int64                  `json:"converted_order_id,omitempty"`
	ConvertedOrderNo     string                  `json:"converted_order_no,omitempty"`
	NextFollowupAt       *time.Time              `json:"next_followup_at,omitempty"`
	LastFollowupAt       *time.Time              `json:"last_followup_at,omitempty"`
	Notes                string                  `json:"notes"`
	CustomFields         map[string]any          `json:"custom_fields"`
	CreatedBy            *int64                  `json:"created_by,omitempty"`
	CreatedAt            time.Time               `json:"created_at"`
	UpdatedAt            time.Time               `json:"updated_at"`
	Items                []ERPCRMOpportunityItem `json:"items,omitempty"`
	Activities           []ERPCRMActivity        `json:"activities,omitempty"`
}

type ERPCRMOpportunityInput struct {
	Title             string                    `json:"title" binding:"required,max=240"`
	LeadID            *int64                    `json:"lead_id,omitempty"`
	CustomerID        *int64                    `json:"customer_id,omitempty"`
	StageID           int64                     `json:"stage_id"`
	Probability       *float64                  `json:"probability,omitempty"`
	Currency          string                    `json:"currency"`
	ExpectedAmount    float64                   `json:"expected_amount"`
	ExchangeRateCNY   float64                   `json:"exchange_rate_cny"`
	ExpectedCloseDate string                    `json:"expected_close_date"`
	OwnerID           *int64                    `json:"owner_id,omitempty"`
	Source            string                    `json:"source"`
	CompetitorNames   string                    `json:"competitor_names"`
	LostReason        string                    `json:"lost_reason"`
	LostDetail        string                    `json:"lost_detail"`
	NextFollowupAt    *time.Time                `json:"next_followup_at,omitempty"`
	Notes             string                    `json:"notes"`
	CustomFields      map[string]any            `json:"custom_fields"`
	Items             []ERPCRMOpportunityItemIn `json:"items"`
}

type ERPCRMOpportunityFilter struct {
	Search        string
	StageID       *int64
	Status        string
	OwnerID       *int64
	CustomerID    *int64
	OnlyOwnUserID *int64
	Page          int
	Size          int
}

type ERPCRMOpportunityStageTransition struct {
	StageID         int64    `json:"stage_id" binding:"required,gt=0"`
	Probability     *float64 `json:"probability,omitempty"`
	LostReason      string   `json:"lost_reason"`
	LostDetail      string   `json:"lost_detail"`
	CompetitorNames string   `json:"competitor_names"`
	Note            string   `json:"note"`
}

type ERPCRMOpportunityConvertOrderRequest struct {
	CustomerID         *int64 `json:"customer_id,omitempty"`
	Title              string `json:"title"`
	Stage              string `json:"stage"` // inquiry | quotation
	Incoterm           string `json:"incoterm"`
	DestinationCountry string `json:"destination_country"`
	PaymentTerms       string `json:"payment_terms"`
	BlanketOrderID     *int64 `json:"blanket_order_id,omitempty"`
	Notes              string `json:"notes"`
}

type ERPCRMOpportunityConvertOrderResult struct {
	Opportunity   *ERPCRMOpportunity `json:"opportunity"`
	OrderID       int64              `json:"order_id"`
	OrderNo       string             `json:"order_no"`
	CustomerID    int64              `json:"customer_id"`
	CreditWarning string             `json:"credit_warning,omitempty"`
}

// ============================================================================
// CRM: Unified Follow-Up Activities
// ============================================================================

type ERPCRMActivity struct {
	ID             int64      `json:"id"`
	EntityType     string     `json:"entity_type"`
	EntityID       int64      `json:"entity_id"`
	EntityTitle    string     `json:"entity_title,omitempty"`
	ActivityType   string     `json:"activity_type"`
	Channel        string     `json:"channel"`
	Summary        string     `json:"summary"`
	Outcome        string     `json:"outcome"`
	NextFollowupAt *time.Time `json:"next_followup_at,omitempty"`
	ScheduledAt    *time.Time `json:"scheduled_at,omitempty"`
	CompletedAt    *time.Time `json:"completed_at,omitempty"`
	Status         string     `json:"status"`
	OwnerID        int64      `json:"owner_id"`
	OwnerName      string     `json:"owner_name,omitempty"`
	CreatedBy      *int64     `json:"created_by,omitempty"`
	CreatedAt      time.Time  `json:"created_at"`
	UpdatedAt      time.Time  `json:"updated_at"`
}

type ERPCRMActivityInput struct {
	EntityType     string     `json:"entity_type" binding:"required,oneof=lead opportunity customer"`
	EntityID       int64      `json:"entity_id" binding:"required,gt=0"`
	ActivityType   string     `json:"activity_type"`
	Channel        string     `json:"channel"`
	Summary        string     `json:"summary" binding:"required"`
	Outcome        string     `json:"outcome"`
	NextFollowupAt *time.Time `json:"next_followup_at,omitempty"`
	ScheduledAt    *time.Time `json:"scheduled_at,omitempty"`
	Status         string     `json:"status"`
}

type ERPCRMActivityFilter struct {
	EntityType    string
	EntityID      *int64
	Status        string
	OwnerID       *int64
	OnlyOwnUserID *int64
	Page          int
	Size          int
}

type ERPCRMDueFollowupItem struct {
	Kind           string     `json:"kind"` // activity | lead | opportunity
	ID             int64      `json:"id"`
	EntityType     string     `json:"entity_type"`
	EntityID       int64      `json:"entity_id"`
	Title          string     `json:"title"`
	Summary        string     `json:"summary"`
	DueAt          *time.Time `json:"due_at,omitempty"`
	IsOverdue      bool       `json:"is_overdue"`
	OwnerID        int64      `json:"owner_id"`
	OwnerName      string     `json:"owner_name,omitempty"`
	Status         string     `json:"status"`
}

// ============================================================================
// CRM: B2B Customer Credit Controls (Strictly Decoupled from Store Credit!)
// ============================================================================

type ERPCRMCreditControl struct {
	CustomerID           int64   `json:"customer_id"`
	CustomerCode         string  `json:"customer_code"`
	CustomerName         string  `json:"customer_name"`
	CompanyName          string  `json:"company_name"`
	OwnerID              int64   `json:"owner_id"`
	OwnerName            string  `json:"owner_name,omitempty"`
	CreditLimit          float64 `json:"credit_limit"`
	CreditLimitCurrency  string  `json:"credit_limit_currency"`
	OverdueThreshold     float64 `json:"overdue_threshold"`
	IsOnHold             bool    `json:"is_on_hold"`
	HoldReleaseDate      string  `json:"hold_release_date,omitempty"`
	PaymentTermsDays     int     `json:"payment_terms_days"`
	TerritoryID          *int64  `json:"territory_id,omitempty"`
	TerritoryName        string  `json:"territory_name,omitempty"`
	AROutstandingAmount  float64 `json:"ar_outstanding_amount"`
	OpenOrdersAmount     float64 `json:"open_orders_amount"`
	TotalExposure        float64 `json:"total_exposure"`
	AvailableCredit      float64 `json:"available_credit"`
	UtilizationPercent   float64 `json:"utilization_percent"`
	IsOverLimit          bool    `json:"is_over_limit"`
}

type ERPCRMCreditControlUpdate struct {
	CreditLimit         *float64 `json:"credit_limit,omitempty"`
	CreditLimitCurrency *string  `json:"credit_limit_currency,omitempty"`
	OverdueThreshold    *float64 `json:"overdue_threshold,omitempty"`
	IsOnHold            *bool    `json:"is_on_hold,omitempty"`
	HoldReleaseDate     *string  `json:"hold_release_date,omitempty"`
	PaymentTermsDays    *int     `json:"payment_terms_days,omitempty"`
	TerritoryID         *int64   `json:"territory_id,omitempty"`
}

// ============================================================================
// CRM & Buying: Blanket Orders
// ============================================================================

type ERPBlanketOrderItem struct {
	ID             int64   `json:"id"`
	BlanketOrderID int64   `json:"blanket_order_id"`
	LineNo         int     `json:"line_no"`
	ItemID         *int64  `json:"item_id,omitempty"`
	SKU            string  `json:"sku"`
	ProductName    string  `json:"product_name"`
	Unit           string  `json:"unit"`
	Qty            float64 `json:"qty"`
	OrderedQty     float64 `json:"ordered_qty"`
	Rate           float64 `json:"rate"`
	Amount         float64 `json:"amount"`
}

type ERPBlanketOrderItemIn struct {
	ItemID      *int64  `json:"item_id,omitempty"`
	SKU         string  `json:"sku"`
	ProductName string  `json:"product_name" binding:"required,max=240"`
	Unit        string  `json:"unit"`
	Qty         float64 `json:"qty" binding:"gt=0"`
	Rate        float64 `json:"rate" binding:"gte=0"`
}

type ERPBlanketOrder struct {
	ID               int64                 `json:"id"`
	BlanketNo        string                `json:"blanket_no"`
	OrderType        string                `json:"order_type"` // selling | purchasing
	CustomerID       *int64                `json:"customer_id,omitempty"`
	CustomerName     string                `json:"customer_name,omitempty"`
	SupplierID       *int64                `json:"supplier_id,omitempty"`
	SupplierName     string                `json:"supplier_name,omitempty"`
	Title            string                `json:"title"`
	Currency         string                `json:"currency"`
	FromDate         string                `json:"from_date"`
	ToDate           string                `json:"to_date"`
	AllowancePercent float64               `json:"allowance_percent"`
	TotalQty         float64               `json:"total_qty"`
	OrderedQty       float64               `json:"ordered_qty"`
	ExecutionPercent float64               `json:"execution_percent"`
	TotalAmount      float64               `json:"total_amount"`
	Status           string                `json:"status"`
	Terms            string                `json:"terms"`
	Notes            string                `json:"notes"`
	OwnerID          int64                 `json:"owner_id"`
	OwnerName        string                `json:"owner_name,omitempty"`
	CreatedBy        *int64                `json:"created_by,omitempty"`
	CreatedAt        time.Time             `json:"created_at"`
	UpdatedAt        time.Time             `json:"updated_at"`
	Items            []ERPBlanketOrderItem `json:"items,omitempty"`
}

type ERPBlanketOrderInput struct {
	OrderType        string                  `json:"order_type"`
	CustomerID       *int64                  `json:"customer_id,omitempty"`
	SupplierID       *int64                  `json:"supplier_id,omitempty"`
	Title            string                  `json:"title"`
	Currency         string                  `json:"currency"`
	FromDate         string                  `json:"from_date" binding:"required"`
	ToDate           string                  `json:"to_date" binding:"required"`
	AllowancePercent float64                 `json:"allowance_percent"`
	Status           string                  `json:"status"`
	Terms            string                  `json:"terms"`
	Notes            string                  `json:"notes"`
	Items            []ERPBlanketOrderItemIn `json:"items" binding:"required,min=1"`
}

// ============================================================================
// CRM: Sales Partners & Order Sales Team
// ============================================================================

type ERPSalesPartner struct {
	ID             int64     `json:"id"`
	PartnerCode    string    `json:"partner_code"`
	Name           string    `json:"name"`
	PartnerType    string    `json:"partner_type"`
	ContactName    string    `json:"contact_name"`
	Email          string    `json:"email"`
	Phone          string    `json:"phone"`
	TerritoryID    *int64    `json:"territory_id,omitempty"`
	TerritoryName  string    `json:"territory_name,omitempty"`
	CommissionRate float64   `json:"commission_rate"`
	Status         string    `json:"status"`
	Notes          string    `json:"notes"`
	CreatedBy      *int64    `json:"created_by,omitempty"`
	CreatedAt      time.Time `json:"created_at"`
	UpdatedAt      time.Time `json:"updated_at"`
}

type ERPSalesPartnerInput struct {
	PartnerCode    string  `json:"partner_code"`
	Name           string  `json:"name" binding:"required,max=160"`
	PartnerType    string  `json:"partner_type"`
	ContactName    string  `json:"contact_name"`
	Email          string  `json:"email"`
	Phone          string  `json:"phone"`
	TerritoryID    *int64  `json:"territory_id,omitempty"`
	CommissionRate float64 `json:"commission_rate"`
	Status         string  `json:"status"`
	Notes          string  `json:"notes"`
}

type ERPOrderSalesTeamMember struct {
	ID                  int64     `json:"id"`
	OrderID             int64     `json:"order_id"`
	SalesPartnerID      *int64    `json:"sales_partner_id,omitempty"`
	SalesPartnerName    string    `json:"sales_partner_name,omitempty"`
	UserID              *int64    `json:"user_id,omitempty"`
	Username            string    `json:"username,omitempty"`
	AllocatedPercentage float64   `json:"allocated_percentage"`
	CommissionRate      float64   `json:"commission_rate"`
	Incentives          float64   `json:"incentives"`
	Notes               string    `json:"notes"`
	CreatedAt           time.Time `json:"created_at"`
}

type ERPOrderSalesTeamSaveRequest struct {
	Members []ERPOrderSalesTeamMember `json:"members"`
}

// ============================================================================
// CRM: Dashboard
// ============================================================================

type ERPCRMFunnelStageStat struct {
	StageID           int64   `json:"stage_id"`
	StageCode         string  `json:"stage_code"`
	StageName         string  `json:"stage_name"`
	Color             string  `json:"color"`
	Probability       float64 `json:"probability"`
	Count             int64   `json:"count"`
	ExpectedAmountCNY float64 `json:"expected_amount_cny"`
	WeightedAmountCNY float64 `json:"weighted_amount_cny"`
}

type ERPCRMLostReasonStat struct {
	Reason    string  `json:"reason"`
	Count     int64   `json:"count"`
	AmountCNY float64 `json:"amount_cny"`
}

type ERPCRMDashboard struct {
	TotalLeads              int64                   `json:"total_leads"`
	NewLeadsThisMonth       int64                   `json:"new_leads_this_month"`
	PoolLeadsCount          int64                   `json:"pool_leads_count"`
	ConvertedLeadsCount     int64                   `json:"converted_leads_count"`
	LeadConversionRate      float64                 `json:"lead_conversion_rate"`
	OpenOpportunitiesCount  int64                   `json:"open_opportunities_count"`
	OpenPipelineAmountCNY   float64                 `json:"open_pipeline_amount_cny"`
	WeightedForecastCNY     float64                 `json:"weighted_forecast_cny"`
	WonCountThisMonth       int64                   `json:"won_count_this_month"`
	WonAmountCNYThisMonth   float64                 `json:"won_amount_cny_this_month"`
	LostCountThisMonth      int64                   `json:"lost_count_this_month"`
	WinRate                 float64                 `json:"win_rate"`
	DueTodayCount           int64                   `json:"due_today_count"`
	OverdueFollowupsCount   int64                   `json:"overdue_followups_count"`
	AvgFirstResponseMinutes float64                 `json:"avg_first_response_minutes"`
	CreditOnHoldCount       int64                   `json:"credit_on_hold_count"`
	FunnelStages            []ERPCRMFunnelStageStat `json:"funnel_stages"`
	LostReasons             []ERPCRMLostReasonStat  `json:"lost_reasons"`
}

// ============================================================================
// Buying: Material Requests
// ============================================================================

type ERPMaterialRequestItem struct {
	ID                int64   `json:"id"`
	MaterialRequestID int64   `json:"material_request_id"`
	LineNo            int     `json:"line_no"`
	ItemID            *int64  `json:"item_id,omitempty"`
	SKU               string  `json:"sku"`
	ProductName       string  `json:"product_name"`
	Specification     string  `json:"specification"`
	Qty               float64 `json:"qty"`
	OrderedQty        float64 `json:"ordered_qty"`
	ReceivedQty       float64 `json:"received_qty"`
	Unit              string  `json:"unit"`
	WarehouseID       *int64  `json:"warehouse_id,omitempty"`
	RequiredDate      string  `json:"required_date,omitempty"`
	TradeOrderID      *int64  `json:"trade_order_id,omitempty"`
	TradeOrderItemID  *int64  `json:"trade_order_item_id,omitempty"`
	Notes             string  `json:"notes"`
}

type ERPMaterialRequestItemIn struct {
	ItemID           *int64  `json:"item_id,omitempty"`
	SKU              string  `json:"sku"`
	ProductName      string  `json:"product_name" binding:"required,max=240"`
	Specification    string  `json:"specification"`
	Qty              float64 `json:"qty" binding:"gt=0"`
	Unit             string  `json:"unit"`
	WarehouseID      *int64  `json:"warehouse_id,omitempty"`
	RequiredDate     string  `json:"required_date"`
	TradeOrderID     *int64  `json:"trade_order_id,omitempty"`
	TradeOrderItemID *int64  `json:"trade_order_item_id,omitempty"`
	Notes            string  `json:"notes"`
}

type ERPMaterialRequest struct {
	ID                    int64                    `json:"id"`
	MRNo                  string                   `json:"mr_no"`
	Purpose               string                   `json:"purpose"`
	DocStatus             string                   `json:"doc_status"`
	Status                string                   `json:"status"`
	TargetWarehouseID     *int64                   `json:"target_warehouse_id,omitempty"`
	RequiredDate          string                   `json:"required_date"`
	AutoCreatedViaReorder bool                     `json:"auto_created_via_reorder"`
	SourceOrderID         *int64                   `json:"source_order_id,omitempty"`
	SourceOrderNo         string                   `json:"source_order_no,omitempty"`
	PerOrdered            float64                  `json:"per_ordered"`
	PerReceived           float64                  `json:"per_received"`
	DepartmentID          *int64                   `json:"department_id,omitempty"`
	Notes                 string                   `json:"notes"`
	CustomFields          map[string]any           `json:"custom_fields"`
	CreatedBy             int64                    `json:"created_by"`
	CreatedByName         string                   `json:"created_by_name,omitempty"`
	SubmittedBy           *int64                   `json:"submitted_by,omitempty"`
	SubmittedAt           *time.Time               `json:"submitted_at,omitempty"`
	CreatedAt             time.Time                `json:"created_at"`
	UpdatedAt             time.Time                `json:"updated_at"`
	Items                 []ERPMaterialRequestItem `json:"items,omitempty"`
}

type ERPMaterialRequestInput struct {
	Purpose           string                     `json:"purpose"`
	TargetWarehouseID *int64                     `json:"target_warehouse_id,omitempty"`
	RequiredDate      string                     `json:"required_date"`
	SourceOrderID     *int64                     `json:"source_order_id,omitempty"`
	DepartmentID      *int64                     `json:"department_id,omitempty"`
	Notes             string                     `json:"notes"`
	CustomFields      map[string]any             `json:"custom_fields"`
	Items             []ERPMaterialRequestItemIn `json:"items" binding:"required,min=1"`
}

type ERPMaterialRequestFilter struct {
	Search    string
	Purpose   string
	Status    string
	DocStatus string
	Page      int
	Size      int
}

type ERPFromLowStockRequest struct {
	WarehouseID  *int64 `json:"warehouse_id,omitempty"`
	RequiredDate string `json:"required_date"`
	AutoSubmit   bool   `json:"auto_submit"`
	Notes        string `json:"notes"`
}

type ERPFromLowStockResult struct {
	MaterialRequest *ERPMaterialRequest `json:"material_request,omitempty"`
	AlertItemCount  int                 `json:"alert_item_count"`
	Message         string              `json:"message"`
}

// ============================================================================
// Buying: RFQs, Supplier Bids, Comparison Matrix & Award
// ============================================================================

type ERPRFQItem struct {
	ID                    int64   `json:"id"`
	RFQID                 int64   `json:"rfq_id"`
	LineNo                int     `json:"line_no"`
	ItemID                *int64  `json:"item_id,omitempty"`
	SKU                   string  `json:"sku"`
	ProductName           string  `json:"product_name"`
	Specification         string  `json:"specification"`
	Qty                   float64 `json:"qty"`
	Unit                  string  `json:"unit"`
	RequiredDate          string  `json:"required_date,omitempty"`
	WarehouseID           *int64  `json:"warehouse_id,omitempty"`
	MaterialRequestItemID *int64  `json:"material_request_item_id,omitempty"`
	TradeOrderID          *int64  `json:"trade_order_id,omitempty"`
	TradeOrderItemID      *int64  `json:"trade_order_item_id,omitempty"`
	Notes                 string  `json:"notes"`
}

type ERPRFQItemIn struct {
	ItemID                *int64  `json:"item_id,omitempty"`
	SKU                   string  `json:"sku"`
	ProductName           string  `json:"product_name" binding:"required,max=240"`
	Specification         string  `json:"specification"`
	Qty                   float64 `json:"qty" binding:"gt=0"`
	Unit                  string  `json:"unit"`
	RequiredDate          string  `json:"required_date"`
	WarehouseID           *int64  `json:"warehouse_id,omitempty"`
	MaterialRequestItemID *int64  `json:"material_request_item_id,omitempty"`
	TradeOrderID          *int64  `json:"trade_order_id,omitempty"`
	TradeOrderItemID      *int64  `json:"trade_order_item_id,omitempty"`
	Notes                 string  `json:"notes"`
}

type ERPRFQSupplier struct {
	ID             int64      `json:"id"`
	RFQID          int64      `json:"rfq_id"`
	SupplierID     int64      `json:"supplier_id"`
	SupplierCode   string     `json:"supplier_code,omitempty"`
	SupplierName   string     `json:"supplier_name,omitempty"`
	ScorecardGrade string     `json:"scorecard_grade,omitempty"`
	WarnPO         bool       `json:"warn_po"`
	PreventPO      bool       `json:"prevent_po"`
	ContactEmail   string     `json:"contact_email"`
	EmailSent      bool       `json:"email_sent"`
	SentAt         *time.Time `json:"sent_at,omitempty"`
	QuoteStatus    string     `json:"quote_status"`
	RespondedAt    *time.Time `json:"responded_at,omitempty"`
	Notes          string     `json:"notes"`
}

type ERPRFQQuote struct {
	ID                 int64      `json:"id"`
	RFQID              int64      `json:"rfq_id"`
	RFQItemID          int64      `json:"rfq_item_id"`
	SupplierID         int64      `json:"supplier_id"`
	SupplierName       string     `json:"supplier_name,omitempty"`
	SupplierCode       string     `json:"supplier_code,omitempty"`
	ScorecardGrade     string     `json:"scorecard_grade,omitempty"`
	Currency           string     `json:"currency"`
	UnitPrice          float64    `json:"unit_price"`
	ExchangeRateCNY    float64    `json:"exchange_rate_cny"`
	UnitPriceCNY       float64    `json:"unit_price_cny"`
	MOQ                float64    `json:"moq"`
	LeadTimeDays       int        `json:"lead_time_days"`
	ValidUntil         string     `json:"valid_until,omitempty"`
	SupplierPartNo     string     `json:"supplier_part_no"`
	IsWinner           bool       `json:"is_winner"`
	AwardedPOID        *int64     `json:"awarded_po_id,omitempty"`
	SyncedTradeQuoteID *int64     `json:"synced_trade_quote_id,omitempty"`
	Notes              string     `json:"notes"`
	QuotedAt           time.Time  `json:"quoted_at"`
	CreatedBy          *int64     `json:"created_by,omitempty"`
	CreatedAt          time.Time  `json:"created_at"`
	UpdatedAt          time.Time  `json:"updated_at"`
}

type ERPRFQ struct {
	ID                 int64            `json:"id"`
	RFQNo              string           `json:"rfq_no"`
	Title              string           `json:"title"`
	DocStatus          string           `json:"doc_status"`
	Status             string           `json:"status"`
	MaterialRequestID  *int64           `json:"material_request_id,omitempty"`
	SourceOrderID      *int64           `json:"source_order_id,omitempty"`
	Currency           string           `json:"currency"`
	Deadline           string           `json:"deadline,omitempty"`
	MessageForSupplier string           `json:"message_for_supplier"`
	Notes              string           `json:"notes"`
	CustomFields       map[string]any   `json:"custom_fields"`
	CreatedBy          int64            `json:"created_by"`
	CreatedByName      string           `json:"created_by_name,omitempty"`
	SubmittedAt        *time.Time       `json:"submitted_at,omitempty"`
	AwardedAt          *time.Time       `json:"awarded_at,omitempty"`
	CreatedAt          time.Time        `json:"created_at"`
	UpdatedAt          time.Time        `json:"updated_at"`
	SupplierCount      int              `json:"supplier_count,omitempty"`
	RespondedCount     int              `json:"responded_count,omitempty"`
	ItemCount          int              `json:"item_count,omitempty"`
	Warnings           []string         `json:"warnings,omitempty"`
	Items              []ERPRFQItem     `json:"items,omitempty"`
	Suppliers          []ERPRFQSupplier `json:"suppliers,omitempty"`
	Quotes             []ERPRFQQuote    `json:"quotes,omitempty"`
}

type ERPRFQInput struct {
	Title              string         `json:"title" binding:"required,max=240"`
	MaterialRequestID  *int64         `json:"material_request_id,omitempty"`
	SourceOrderID      *int64         `json:"source_order_id,omitempty"`
	Currency           string         `json:"currency"`
	Deadline           string         `json:"deadline"`
	MessageForSupplier string         `json:"message_for_supplier"`
	Notes              string         `json:"notes"`
	CustomFields       map[string]any `json:"custom_fields"`
	SupplierIDs        []int64        `json:"supplier_ids" binding:"required,min=1"`
	Items              []ERPRFQItemIn `json:"items" binding:"required,min=1"`
}

type ERPRFQFilter struct {
	Search    string
	Status    string
	DocStatus string
	Page      int
	Size      int
}

type ERPRFQQuoteInput struct {
	SupplierID      int64   `json:"supplier_id" binding:"required,gt=0"`
	RFQItemID       int64   `json:"rfq_item_id" binding:"required,gt=0"`
	Currency        string  `json:"currency"`
	UnitPrice       float64 `json:"unit_price" binding:"gt=0"`
	ExchangeRateCNY float64 `json:"exchange_rate_cny"`
	MOQ             float64 `json:"moq"`
	LeadTimeDays    int     `json:"lead_time_days"`
	ValidUntil      string  `json:"valid_until"`
	SupplierPartNo  string  `json:"supplier_part_no"`
	Notes           string  `json:"notes"`
}

type ERPRFQQuotesBatchInput struct {
	Quotes []ERPRFQQuoteInput `json:"quotes"`
	// Also supports flat single-quote submission for API ergonomics.
	SupplierID      int64   `json:"supplier_id"`
	RFQItemID       int64   `json:"rfq_item_id"`
	Currency        string  `json:"currency"`
	UnitPrice       float64 `json:"unit_price"`
	ExchangeRateCNY float64 `json:"exchange_rate_cny"`
	MOQ             float64 `json:"moq"`
	LeadTimeDays    int     `json:"lead_time_days"`
	ValidUntil      string  `json:"valid_until"`
	SupplierPartNo  string  `json:"supplier_part_no"`
	Notes           string  `json:"notes"`
}

type ERPRFQComparisonBid struct {
	QuoteID            int64   `json:"quote_id"`
	SupplierID         int64   `json:"supplier_id"`
	SupplierName       string  `json:"supplier_name"`
	SupplierCode       string  `json:"supplier_code"`
	ScorecardGrade     string  `json:"scorecard_grade"`
	Currency           string  `json:"currency"`
	UnitPrice          float64 `json:"unit_price"`
	ExchangeRateCNY    float64 `json:"exchange_rate_cny"`
	UnitPriceCNY       float64 `json:"unit_price_cny"`
	LineTotalCNY       float64 `json:"line_total_cny"`
	MOQ                float64 `json:"moq"`
	LeadTimeDays       int     `json:"lead_time_days"`
	ValidUntil         string  `json:"valid_until,omitempty"`
	IsLowestPrice      bool    `json:"is_lowest_price"`
	IsFastestLeadTime  bool    `json:"is_fastest_lead_time"`
	PriceDiffPercent   float64 `json:"price_diff_percent"`
	IsWinner           bool    `json:"is_winner"`
	Notes              string  `json:"notes"`
}

type ERPRFQComparisonRow struct {
	RFQItemID         int64                 `json:"rfq_item_id"`
	LineNo            int                   `json:"line_no"`
	SKU               string                `json:"sku"`
	ProductName       string                `json:"product_name"`
	Qty               float64               `json:"qty"`
	Unit              string                `json:"unit"`
	LowestPriceCNY    float64               `json:"lowest_price_cny"`
	FastestLeadDays   int                   `json:"fastest_lead_days"`
	LowestQuoteID     int64                 `json:"lowest_quote_id,omitempty"`
	FastestQuoteID    int64                 `json:"fastest_quote_id,omitempty"`
	Bids              []ERPRFQComparisonBid `json:"bids"`
}

type ERPRFQSupplierSummary struct {
	SupplierID     int64   `json:"supplier_id"`
	SupplierName   string  `json:"supplier_name"`
	ScorecardGrade string  `json:"scorecard_grade"`
	QuotedItems    int     `json:"quoted_items"`
	TotalItems     int     `json:"total_items"`
	TotalAmountCNY float64 `json:"total_amount_cny"`
	AvgLeadDays    float64 `json:"avg_lead_days"`
	LowestWins     int     `json:"lowest_wins"`
}

type ERPRFQComparisonMatrix struct {
	RFQID            int64                   `json:"rfq_id"`
	RFQNo            string                  `json:"rfq_no"`
	Title            string                  `json:"title"`
	Status           string                  `json:"status"`
	Rows             []ERPRFQComparisonRow   `json:"rows"`
	SupplierSummary  []ERPRFQSupplierSummary `json:"supplier_summary"`
}

type ERPRFQAwardRequest struct {
	QuoteIDs             []int64 `json:"quote_ids" binding:"required,min=1"`
	CreatePurchaseOrders *bool   `json:"create_purchase_orders,omitempty"`
	AutoSubmitPO         bool    `json:"auto_submit_po"`
	SyncToTradeQuotes    bool    `json:"sync_to_trade_quotes"`
	TargetWarehouseID    *int64  `json:"target_warehouse_id,omitempty"`
	Notes                string  `json:"notes"`
}

type ERPRFQAwardResult struct {
	RFQ                    *ERPRFQ            `json:"rfq"`
	PurchaseOrders         []ERPPurchaseOrder `json:"purchase_orders"`
	SyncedTradeQuoteIDs    []int64            `json:"synced_trade_quote_ids,omitempty"`
	Warnings               []string           `json:"warnings,omitempty"`
}

// ============================================================================
// Buying: Purchase Orders & Receiving
// ============================================================================

type ERPPurchaseOrderItem struct {
	ID                    int64      `json:"id"`
	PurchaseOrderID       int64      `json:"purchase_order_id"`
	LineNo                int        `json:"line_no"`
	ItemID                *int64     `json:"item_id,omitempty"`
	SKU                   string     `json:"sku"`
	ProductName           string     `json:"product_name"`
	Specification         string     `json:"specification"`
	Qty                   float64    `json:"qty"`
	ReceivedQty           float64    `json:"received_qty"`
	AcceptedQty           float64    `json:"accepted_qty"`
	RejectedQty           float64    `json:"rejected_qty"`
	BilledQty             float64    `json:"billed_qty"`
	Unit                  string     `json:"unit"`
	UnitPrice             float64    `json:"unit_price"`
	Amount                float64    `json:"amount"`
	AmountCNY             float64    `json:"amount_cny"`
	ExpectedDate          string     `json:"expected_date,omitempty"`
	LastReceivedAt        *time.Time `json:"last_received_at,omitempty"`
	WarehouseID           *int64     `json:"warehouse_id,omitempty"`
	TradeOrderID          *int64     `json:"trade_order_id,omitempty"`
	TradeOrderNo          string     `json:"trade_order_no,omitempty"`
	TradeOrderItemID      *int64     `json:"trade_order_item_id,omitempty"`
	MaterialRequestItemID *int64     `json:"material_request_item_id,omitempty"`
	RFQQuoteID            *int64     `json:"rfq_quote_id,omitempty"`
	Notes                 string     `json:"notes"`
}

type ERPPurchaseOrderItemIn struct {
	ItemID                *int64  `json:"item_id,omitempty"`
	SKU                   string  `json:"sku"`
	ProductName           string  `json:"product_name" binding:"required,max=240"`
	Specification         string  `json:"specification"`
	Qty                   float64 `json:"qty" binding:"gt=0"`
	Unit                  string  `json:"unit"`
	UnitPrice             float64 `json:"unit_price" binding:"gte=0"`
	ExpectedDate          string  `json:"expected_date"`
	WarehouseID           *int64  `json:"warehouse_id,omitempty"`
	TradeOrderID          *int64  `json:"trade_order_id,omitempty"`
	TradeOrderItemID      *int64  `json:"trade_order_item_id,omitempty"`
	MaterialRequestItemID *int64  `json:"material_request_item_id,omitempty"`
	RFQQuoteID            *int64  `json:"rfq_quote_id,omitempty"`
	Notes                 string  `json:"notes"`
}

type ERPPurchaseOrder struct {
	ID                int64                  `json:"id"`
	PONo              string                 `json:"po_no"`
	SupplierID        int64                  `json:"supplier_id"`
	SupplierCode      string                 `json:"supplier_code,omitempty"`
	SupplierName      string                 `json:"supplier_name,omitempty"`
	ScorecardGrade    string                 `json:"scorecard_grade,omitempty"`
	DocStatus         string                 `json:"doc_status"`
	Status            string                 `json:"status"`
	OrderDate         string                 `json:"order_date"`
	ExpectedDate      string                 `json:"expected_date,omitempty"`
	Currency          string                 `json:"currency"`
	ExchangeRateCNY   float64                `json:"exchange_rate_cny"`
	SubtotalAmount    float64                `json:"subtotal_amount"`
	TaxRate           float64                `json:"tax_rate"`
	TaxAmount         float64                `json:"tax_amount"`
	TotalAmount       float64                `json:"total_amount"`
	TotalAmountCNY    float64                `json:"total_amount_cny"`
	PaymentTerms      string                 `json:"payment_terms"`
	IsDropShip        bool                   `json:"is_drop_ship"`
	IsSubcontracted   bool                   `json:"is_subcontracted"`
	TargetWarehouseID *int64                 `json:"target_warehouse_id,omitempty"`
	PerReceived       float64                `json:"per_received"`
	PerBilled         float64                `json:"per_billed"`
	BlanketOrderID    *int64                 `json:"blanket_order_id,omitempty"`
	RFQID             *int64                 `json:"rfq_id,omitempty"`
	ScorecardWarning  string                 `json:"scorecard_warning,omitempty"`
	Notes             string                 `json:"notes"`
	CustomFields      map[string]any         `json:"custom_fields"`
	CreatedBy         int64                  `json:"created_by"`
	CreatedByName     string                 `json:"created_by_name,omitempty"`
	SubmittedBy       *int64                 `json:"submitted_by,omitempty"`
	SubmittedAt       *time.Time             `json:"submitted_at,omitempty"`
	CreatedAt         time.Time              `json:"created_at"`
	UpdatedAt         time.Time              `json:"updated_at"`
	ItemCount         int                    `json:"item_count,omitempty"`
	Items             []ERPPurchaseOrderItem `json:"items,omitempty"`
}

type ERPPurchaseOrderInput struct {
	SupplierID        int64                    `json:"supplier_id" binding:"required,gt=0"`
	OrderDate         string                   `json:"order_date"`
	ExpectedDate      string                   `json:"expected_date"`
	Currency          string                   `json:"currency"`
	ExchangeRateCNY   float64                  `json:"exchange_rate_cny"`
	TaxRate           float64                  `json:"tax_rate"`
	PaymentTerms      string                   `json:"payment_terms"`
	IsDropShip        bool                     `json:"is_drop_ship"`
	IsSubcontracted   bool                     `json:"is_subcontracted"`
	TargetWarehouseID *int64                   `json:"target_warehouse_id,omitempty"`
	BlanketOrderID    *int64                   `json:"blanket_order_id,omitempty"`
	RFQID             *int64                   `json:"rfq_id,omitempty"`
	Notes             string                   `json:"notes"`
	CustomFields      map[string]any           `json:"custom_fields"`
	Items             []ERPPurchaseOrderItemIn `json:"items" binding:"required,min=1"`
}

type ERPPurchaseOrderFilter struct {
	Search     string
	SupplierID *int64
	Status     string
	DocStatus  string
	Page       int
	Size       int
}

type ERPPOConsolidateFromTradeRequest struct {
	SupplierID        int64   `json:"supplier_id" binding:"required,gt=0"`
	TradeOrderItemIDs []int64 `json:"trade_order_item_ids" binding:"required,min=1"`
	TargetWarehouseID *int64  `json:"target_warehouse_id,omitempty"`
	ExpectedDate      string  `json:"expected_date"`
	Currency          string  `json:"currency"`
	ExchangeRateCNY   float64 `json:"exchange_rate_cny"`
	PaymentTerms      string  `json:"payment_terms"`
	AutoSubmit        bool    `json:"auto_submit"`
	Notes             string  `json:"notes"`
}

type ERPPOReceiveItemInput struct {
	POItemID    int64   `json:"po_item_id" binding:"required,gt=0"`
	AcceptedQty float64 `json:"accepted_qty" binding:"gte=0"`
	RejectedQty float64 `json:"rejected_qty" binding:"gte=0"`
	WarehouseID *int64  `json:"warehouse_id,omitempty"`
	BatchNo     string  `json:"batch_no"`
	Notes       string  `json:"notes"`
}

type ERPPOReceiveRequest struct {
	WarehouseID *int64                  `json:"warehouse_id,omitempty"`
	ReceivedAt  *time.Time              `json:"received_at,omitempty"`
	Items       []ERPPOReceiveItemInput `json:"items" binding:"required,min=1"`
	Notes       string                  `json:"notes"`
}

type ERPPOReceiveResult struct {
	PurchaseOrder *ERPPurchaseOrder    `json:"purchase_order"`
	StockMoves    []WMSStockMoveResult `json:"stock_moves,omitempty"`
}

// ============================================================================
// Buying: Supplier Performance Scorecards
// ============================================================================

type ERPSupplierGovernance struct {
	ID              int64   `json:"id"`
	SupplierCode    string  `json:"supplier_code"`
	Name            string  `json:"name"`
	CompanyName     string  `json:"company_name"`
	ContactName     string  `json:"contact_name"`
	Email           string  `json:"email"`
	Phone           string  `json:"phone"`
	DefaultCurrency string  `json:"default_currency"`
	SupplierGroup   string  `json:"supplier_group"`
	PaymentTerms    int     `json:"payment_terms_days"`
	IsOnHold        bool    `json:"is_on_hold"`
	IsSubcontractor bool    `json:"is_subcontractor"`
	ScorecardGrade  string  `json:"scorecard_grade"`
	ScorecardScore  float64 `json:"scorecard_score"`
	WarnPO          bool    `json:"warn_po"`
	PreventPO       bool    `json:"prevent_po"`
	Status          string  `json:"status"`
}

type ERPSupplierScorecardPeriod struct {
	ID                int64     `json:"id"`
	ScorecardID       int64     `json:"scorecard_id"`
	SupplierID        int64     `json:"supplier_id"`
	PeriodStart       string    `json:"period_start"`
	PeriodEnd         string    `json:"period_end"`
	TotalPOLines      int       `json:"total_po_lines"`
	OnTimePOLines     int       `json:"on_time_po_lines"`
	OnTimeRate        float64   `json:"on_time_rate"`
	TotalInspectedQty float64   `json:"total_inspected_qty"`
	AcceptedQty       float64   `json:"accepted_qty"`
	QualityPassRate   float64   `json:"quality_pass_rate"`
	TotalRFQs         int       `json:"total_rfqs"`
	RespondedRFQs     int       `json:"responded_rfqs"`
	RFQResponseRate   float64   `json:"rfq_response_rate"`
	TotalScore        float64   `json:"total_score"`
	StandingGrade     string    `json:"standing_grade"`
	CreatedAt         time.Time `json:"created_at"`
}

type ERPSupplierScorecard struct {
	ID               int64                        `json:"id"`
	SupplierID       int64                        `json:"supplier_id"`
	SupplierCode     string                       `json:"supplier_code,omitempty"`
	SupplierName     string                       `json:"supplier_name,omitempty"`
	PeriodType       string                       `json:"period_type"`
	WeightOnTime     float64                      `json:"weight_on_time"`
	WeightQuality    float64                      `json:"weight_quality"`
	WeightResponse   float64                      `json:"weight_response"`
	CurrentScore     float64                      `json:"current_score"`
	StandingGrade    string                       `json:"standing_grade"`
	WarnRFQ          bool                         `json:"warn_rfq"`
	WarnPO           bool                         `json:"warn_po"`
	PreventRFQ       bool                         `json:"prevent_rfq"`
	PreventPO        bool                         `json:"prevent_po"`
	LastCalculatedAt *time.Time                   `json:"last_calculated_at,omitempty"`
	Notes            string                       `json:"notes"`
	UpdatedBy        *int64                       `json:"updated_by,omitempty"`
	CreatedAt        time.Time                    `json:"created_at"`
	UpdatedAt        time.Time                    `json:"updated_at"`
	Periods          []ERPSupplierScorecardPeriod `json:"periods,omitempty"`
}

type ERPSupplierScorecardInput struct {
	SupplierID     int64   `json:"supplier_id" binding:"required,gt=0"`
	PeriodType     string  `json:"period_type"`
	WeightOnTime   float64 `json:"weight_on_time"`
	WeightQuality  float64 `json:"weight_quality"`
	WeightResponse float64 `json:"weight_response"`
	Notes          string  `json:"notes"`
}

type ERPSupplierScorecardRecalcRequest struct {
	SupplierID  *int64 `json:"supplier_id,omitempty"`
	PeriodStart string `json:"period_start"`
	PeriodEnd   string `json:"period_end"`
}

type ERPSupplierScorecardRecalcResult struct {
	RecalculatedCount int                    `json:"recalculated_count"`
	Scorecards        []ERPSupplierScorecard `json:"scorecards"`
}

// ============================================================================
// Buying: Dashboard
// ============================================================================

type ERPBuyingGradeDistribution struct {
	Grade string `json:"grade"`
	Count int64  `json:"count"`
}

type ERPBuyingDashboard struct {
	OpenPOCount         int64                        `json:"open_po_count"`
	OpenPOAmountCNY     float64                      `json:"open_po_amount_cny"`
	OverduePOCount      int64                        `json:"overdue_po_count"`
	PendingMRCount      int64                        `json:"pending_mr_count"`
	AutoReorderMRCount  int64                        `json:"auto_reorder_mr_count"`
	ActiveRFQCount      int64                        `json:"active_rfq_count"`
	QuotedRFQCount      int64                        `json:"quoted_rfq_count"`
	AvgOnTimeRate       float64                      `json:"avg_on_time_rate"`
	WarnedSupplierCount int64                        `json:"warned_supplier_count"`
	BlockedSupplierCount int64                       `json:"blocked_supplier_count"`
	GradeDistribution   []ERPBuyingGradeDistribution `json:"grade_distribution"`
}
