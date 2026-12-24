package model

import (
	"time"
)

// ============================================================================
// WMS Constants & Enums
// ============================================================================

const (
	WMSAdvisoryLockNamespace = 880001

	WMSValuationMovingAverage = "moving_average"
	WMSValuationFIFO          = "fifo"
	WMSValuationStandard      = "standard"

	WMSWarehouseTypeStandard      = "standard"
	WMSWarehouseTypeTransit       = "transit"
	WMSWarehouseTypeRejected      = "rejected"
	WMSWarehouseTypeOverseas      = "overseas"
	WMSWarehouseTypeSubcontractor = "subcontractor"

	WMSStockEntryMaterialReceipt      = "material_receipt"
	WMSStockEntryMaterialIssue        = "material_issue"
	WMSStockEntryMaterialTransfer     = "material_transfer"
	WMSStockEntryInTransitTransfer    = "in_transit_transfer"
	WMSStockEntryRepack               = "repack"
	WMSStockEntryMfgIssue             = "mfg_issue"
	WMSStockEntryMfgReceipt           = "mfg_receipt"
	WMSStockEntrySendToSubcontractor  = "send_to_subcontractor"

	WMSDocStatusDraft           = "draft"
	WMSDocStatusPendingApproval = "pending_approval"
	WMSDocStatusSubmitted       = "submitted"
	WMSDocStatusCancelled       = "cancelled"
	WMSDocStatusAmended         = "amended"
)

// ============================================================================
// WMS Overview / Summary
// ============================================================================

type WMSSummary struct {
	TotalItems          int64   `json:"total_items"`
	ActiveItems         int64   `json:"active_items"`
	TotalWarehouses     int64   `json:"total_warehouses"`
	TotalStockQty       float64 `json:"total_stock_qty"`
	TotalStockValue     float64 `json:"total_stock_value"`
	LowStockCount       int64   `json:"low_stock_count"`
	ExpiringBatchCount  int64   `json:"expiring_batch_count"`
	PendingTransitCount int64   `json:"pending_transit_count"`
	DraftEntriesCount   int64   `json:"draft_entries_count"`
	CanViewCost         bool    `json:"can_view_cost"`
	CanViewPrice        bool    `json:"can_view_price"`
}

// ============================================================================
// Item Groups & Item Master
// ============================================================================

type ERPItemGroup struct {
	ID          int64          `json:"id"`
	Code        string         `json:"code"`
	Name        string         `json:"name"`
	ParentID    *int64         `json:"parent_id,omitempty"`
	IsGroup     bool           `json:"is_group"`
	Description string         `json:"description"`
	SortOrder   int            `json:"sort_order"`
	ItemCount   int64          `json:"item_count,omitempty"`
	Children    []ERPItemGroup `json:"children,omitempty"`
	CreatedAt   time.Time      `json:"created_at"`
	UpdatedAt   time.Time      `json:"updated_at"`
}

type ERPItemGroupInput struct {
	Code        string `json:"code" binding:"required,max=32"`
	Name        string `json:"name" binding:"required,max=100"`
	ParentID    *int64 `json:"parent_id,omitempty"`
	IsGroup     bool   `json:"is_group"`
	Description string `json:"description"`
	SortOrder   int    `json:"sort_order"`
}

type ERPItemUOMConversion struct {
	UOM    string  `json:"uom"`
	Factor float64 `json:"factor"`
}

type ERPItem struct {
	ID                   int64                  `json:"id"`
	ItemCode             string                 `json:"item_code"`
	ItemName             string                 `json:"item_name"`
	ItemNameEN           string                 `json:"item_name_en"`
	ItemGroupID          *int64                 `json:"item_group_id,omitempty"`
	ItemGroupName        string                 `json:"item_group_name,omitempty"`
	Specification        string                 `json:"specification"`
	Description          string                 `json:"description"`
	StockUOM             string                 `json:"stock_uom"`
	PurchaseUOM          string                 `json:"purchase_uom"`
	SalesUOM             string                 `json:"sales_uom"`
	UOMConversions       []ERPItemUOMConversion `json:"uom_conversions"`
	IsStockItem          bool                   `json:"is_stock_item"`
	IsSalesItem          bool                   `json:"is_sales_item"`
	IsPurchaseItem       bool                   `json:"is_purchase_item"`
	IsBundle             bool                   `json:"is_bundle"`
	IsSubcontracted      bool                   `json:"is_subcontracted"`
	DefaultDropShip      bool                   `json:"default_drop_ship"`
	ValuationMethod      string                 `json:"valuation_method"`
	StandardCost         float64                `json:"standard_cost"`
	ValuationRate        float64                `json:"valuation_rate"`
	DefaultSellPrice     float64                `json:"default_sell_price"`
	Currency             string                 `json:"currency"`
	SafetyStock          float64                `json:"safety_stock"`
	ReorderLevel         float64                `json:"reorder_level"`
	ReorderQty           float64                `json:"reorder_qty"`
	LeadTimeDays         int                    `json:"lead_time_days"`
	MinOrderQty          float64                `json:"min_order_qty"`
	HasBatchNo           bool                   `json:"has_batch_no"`
	HasExpiryDate        bool                   `json:"has_expiry_date"`
	HasSerialNo          bool                   `json:"has_serial_no"`
	WarrantyDays         int                    `json:"warranty_days"`
	WeightKG             float64                `json:"weight_kg"`
	HSCode               string                 `json:"hs_code"`
	Barcode              string                 `json:"barcode"`
	DefaultWarehouseID   *int64                 `json:"default_warehouse_id,omitempty"`
	DefaultWarehouseName string                 `json:"default_warehouse_name,omitempty"`
	DefaultSupplierID    *int64                 `json:"default_supplier_id,omitempty"`
	DefaultSupplierName  string                 `json:"default_supplier_name,omitempty"`
	ImageURL             string                 `json:"image_url"`
	Status               string                 `json:"status"`
	Notes                string                 `json:"notes"`
	CustomFields         map[string]any         `json:"custom_fields"`
	TotalActualQty       float64                `json:"total_actual_qty,omitempty"`
	TotalProjectedQty    float64                `json:"total_projected_qty,omitempty"`
	TotalStockValue      float64                `json:"total_stock_value,omitempty"`
	CostRedacted         bool                   `json:"cost_redacted,omitempty"`
	PriceRedacted        bool                   `json:"price_redacted,omitempty"`
	CreatedBy            *int64                 `json:"created_by,omitempty"`
	CreatedAt            time.Time              `json:"created_at"`
	UpdatedAt            time.Time              `json:"updated_at"`
}

type ERPItemInput struct {
	ItemCode           string                 `json:"item_code"`
	ItemName           string                 `json:"item_name" binding:"required,max=240"`
	ItemNameEN         string                 `json:"item_name_en"`
	ItemGroupID        *int64                 `json:"item_group_id,omitempty"`
	Specification      string                 `json:"specification"`
	Description        string                 `json:"description"`
	StockUOM           string                 `json:"stock_uom"`
	PurchaseUOM        string                 `json:"purchase_uom"`
	SalesUOM           string                 `json:"sales_uom"`
	UOMConversions     []ERPItemUOMConversion `json:"uom_conversions"`
	IsStockItem        *bool                  `json:"is_stock_item,omitempty"`
	IsSalesItem        *bool                  `json:"is_sales_item,omitempty"`
	IsPurchaseItem     *bool                  `json:"is_purchase_item,omitempty"`
	IsBundle           bool                   `json:"is_bundle"`
	IsSubcontracted    bool                   `json:"is_subcontracted"`
	DefaultDropShip    bool                   `json:"default_drop_ship"`
	ValuationMethod    string                 `json:"valuation_method"`
	StandardCost       float64                `json:"standard_cost"`
	ValuationRate      float64                `json:"valuation_rate"`
	DefaultSellPrice   float64                `json:"default_sell_price"`
	Currency           string                 `json:"currency"`
	SafetyStock        float64                `json:"safety_stock"`
	ReorderLevel       float64                `json:"reorder_level"`
	ReorderQty         float64                `json:"reorder_qty"`
	LeadTimeDays       int                    `json:"lead_time_days"`
	MinOrderQty        float64                `json:"min_order_qty"`
	HasBatchNo         bool                   `json:"has_batch_no"`
	HasExpiryDate      bool                   `json:"has_expiry_date"`
	HasSerialNo        bool                   `json:"has_serial_no"`
	WarrantyDays       int                    `json:"warranty_days"`
	WeightKG           float64                `json:"weight_kg"`
	HSCode             string                 `json:"hs_code"`
	Barcode            string                 `json:"barcode"`
	DefaultWarehouseID *int64                 `json:"default_warehouse_id,omitempty"`
	DefaultSupplierID  *int64                 `json:"default_supplier_id,omitempty"`
	ImageURL           string                 `json:"image_url"`
	Status             string                 `json:"status"`
	Notes              string                 `json:"notes"`
	CustomFields       map[string]any         `json:"custom_fields,omitempty"`
}

type ERPItemFilter struct {
	Query       string
	ItemGroupID *int64
	Status      string
	IsStockItem *bool
	IsBundle    *bool
	Page        int
	Size        int
}

type ERPItemPartyCode struct {
	ID            int64     `json:"id"`
	ItemID        int64     `json:"item_id"`
	PartyType     string    `json:"party_type"` // customer | supplier
	PartyID       int64     `json:"party_id"`
	PartyName     string    `json:"party_name"`
	PartySKU      string    `json:"party_sku"`
	PartyItemName string    `json:"party_item_name"`
	Notes         string    `json:"notes"`
	CreatedAt     time.Time `json:"created_at"`
	UpdatedAt     time.Time `json:"updated_at"`
}

type ERPItemPartyCodeInput struct {
	PartyType     string `json:"party_type" binding:"required,oneof=customer supplier"`
	PartyID       int64  `json:"party_id"`
	PartyName     string `json:"party_name"`
	PartySKU      string `json:"party_sku" binding:"required,max=120"`
	PartyItemName string `json:"party_item_name"`
	Notes         string `json:"notes"`
}

type ERPItemDetail struct {
	Item       ERPItem            `json:"item"`
	Bins       []ERPStockBin      `json:"bins"`
	PartyCodes []ERPItemPartyCode `json:"party_codes"`
	Bundle     *ERPProductBundle  `json:"bundle,omitempty"`
	Prices     []ERPItemPrice     `json:"prices"`
}

type WMSSyncFromTradeRequest struct {
	Limit              int    `json:"limit"`
	LinkOrderItems     *bool  `json:"link_order_items,omitempty"`
	DefaultWarehouseID *int64 `json:"default_warehouse_id,omitempty"`
	DefaultItemGroupID *int64 `json:"default_item_group_id,omitempty"`
}

type WMSSyncFromTradeResult struct {
	CreatedCount     int       `json:"created_count"`
	SkippedCount     int       `json:"skipped_count"`
	LinkedOrderItems int64     `json:"linked_order_items"`
	Items            []ERPItem `json:"items"`
}

// ============================================================================
// Product Bundles
// ============================================================================

type ERPProductBundleItem struct {
	ID            int64   `json:"id"`
	BundleID      int64   `json:"bundle_id"`
	ChildItemID   int64   `json:"child_item_id"`
	ChildItemCode string  `json:"child_item_code,omitempty"`
	ChildItemName string  `json:"child_item_name,omitempty"`
	Qty           float64 `json:"qty"`
	UOM           string  `json:"uom"`
	SortOrder     int     `json:"sort_order"`
}

type ERPProductBundle struct {
	ID             int64                  `json:"id"`
	ParentItemID   int64                  `json:"parent_item_id"`
	ParentItemCode string                 `json:"parent_item_code,omitempty"`
	ParentItemName string                 `json:"parent_item_name,omitempty"`
	BundleName     string                 `json:"bundle_name"`
	Description    string                 `json:"description"`
	IsActive       bool                   `json:"is_active"`
	Items          []ERPProductBundleItem `json:"items"`
	CreatedBy      *int64                 `json:"created_by,omitempty"`
	CreatedAt      time.Time              `json:"created_at"`
	UpdatedAt      time.Time              `json:"updated_at"`
}

type ERPProductBundleItemInput struct {
	ChildItemID int64   `json:"child_item_id" binding:"required,gt=0"`
	Qty         float64 `json:"qty" binding:"required,gt=0"`
	UOM         string  `json:"uom"`
	SortOrder   int     `json:"sort_order"`
}

type ERPProductBundleInput struct {
	ParentItemID int64                       `json:"parent_item_id" binding:"required,gt=0"`
	BundleName   string                      `json:"bundle_name"`
	Description  string                      `json:"description"`
	IsActive     *bool                       `json:"is_active,omitempty"`
	Items        []ERPProductBundleItemInput `json:"items" binding:"required,min=1"`
}

// ============================================================================
// Price Lists & Item Prices
// ============================================================================

type ERPPriceList struct {
	ID        int64     `json:"id"`
	Name      string    `json:"name"`
	Currency  string    `json:"currency"`
	IsSelling bool      `json:"is_selling"`
	IsBuying  bool      `json:"is_buying"`
	IsDefault bool      `json:"is_default"`
	Enabled   bool      `json:"enabled"`
	Notes     string    `json:"notes"`
	CreatedBy *int64    `json:"created_by,omitempty"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

type ERPPriceListInput struct {
	Name      string `json:"name" binding:"required,max=120"`
	Currency  string `json:"currency"`
	IsSelling bool   `json:"is_selling"`
	IsBuying  bool   `json:"is_buying"`
	IsDefault bool   `json:"is_default"`
	Enabled   *bool  `json:"enabled,omitempty"`
	Notes     string `json:"notes"`
}

type ERPItemPrice struct {
	ID            int64     `json:"id"`
	PriceListID   int64     `json:"price_list_id"`
	PriceListName string    `json:"price_list_name,omitempty"`
	IsSelling     bool      `json:"is_selling,omitempty"`
	IsBuying      bool      `json:"is_buying,omitempty"`
	ItemID        int64     `json:"item_id"`
	ItemCode      string    `json:"item_code,omitempty"`
	ItemName      string    `json:"item_name,omitempty"`
	UOM           string    `json:"uom"`
	MinQty        float64   `json:"min_qty"`
	PriceListRate float64   `json:"price_list_rate"`
	Currency      string    `json:"currency"`
	PartyType     string    `json:"party_type"`
	PartyID       *int64    `json:"party_id,omitempty"`
	ValidFrom     *string   `json:"valid_from,omitempty"`
	ValidUpto     *string   `json:"valid_upto,omitempty"`
	Notes         string    `json:"notes"`
	CreatedBy     *int64    `json:"created_by,omitempty"`
	CreatedAt     time.Time `json:"created_at"`
	UpdatedAt     time.Time `json:"updated_at"`
}

type ERPItemPriceInput struct {
	PriceListID   int64   `json:"price_list_id" binding:"required,gt=0"`
	ItemID        int64   `json:"item_id" binding:"required,gt=0"`
	UOM           string  `json:"uom"`
	MinQty        float64 `json:"min_qty"`
	PriceListRate float64 `json:"price_list_rate" binding:"gte=0"`
	Currency      string  `json:"currency"`
	PartyType     string  `json:"party_type"`
	PartyID       *int64  `json:"party_id,omitempty"`
	ValidFrom     *string `json:"valid_from,omitempty"`
	ValidUpto     *string `json:"valid_upto,omitempty"`
	Notes         string  `json:"notes"`
}

// ============================================================================
// Warehouses (Tree)
// ============================================================================

type ERPWarehouse struct {
	ID                         int64          `json:"id"`
	Code                       string         `json:"code"`
	Name                       string         `json:"name"`
	ParentID                   *int64         `json:"parent_id,omitempty"`
	IsGroup                    bool           `json:"is_group"`
	WarehouseType              string         `json:"warehouse_type"`
	IsRejectedWarehouse        bool           `json:"is_rejected_warehouse"`
	DefaultTransitWarehouseID  *int64         `json:"default_transit_warehouse_id,omitempty"`
	SupplierID                 *int64         `json:"supplier_id,omitempty"`
	BranchID                   *int64         `json:"branch_id,omitempty"`
	Address                    string         `json:"address"`
	ContactName                string         `json:"contact_name"`
	Phone                      string         `json:"phone"`
	ManagerUserID              *int64         `json:"manager_user_id,omitempty"`
	ManagerName                string         `json:"manager_name,omitempty"`
	IsActive                   bool           `json:"is_active"`
	Notes                      string         `json:"notes"`
	TotalSKUCount              int64          `json:"total_sku_count,omitempty"`
	TotalActualQty             float64        `json:"total_actual_qty,omitempty"`
	TotalStockValue            float64        `json:"total_stock_value,omitempty"`
	Children                   []ERPWarehouse `json:"children,omitempty"`
	CreatedAt                  time.Time      `json:"created_at"`
	UpdatedAt                  time.Time      `json:"updated_at"`
}

type ERPWarehouseInput struct {
	Code                      string `json:"code" binding:"required,max=32"`
	Name                      string `json:"name" binding:"required,max=120"`
	ParentID                  *int64 `json:"parent_id,omitempty"`
	IsGroup                   bool   `json:"is_group"`
	WarehouseType             string `json:"warehouse_type"`
	IsRejectedWarehouse       bool   `json:"is_rejected_warehouse"`
	DefaultTransitWarehouseID *int64 `json:"default_transit_warehouse_id,omitempty"`
	SupplierID                *int64 `json:"supplier_id,omitempty"`
	BranchID                  *int64 `json:"branch_id,omitempty"`
	Address                   string `json:"address"`
	ContactName               string `json:"contact_name"`
	Phone                     string `json:"phone"`
	ManagerUserID             *int64 `json:"manager_user_id,omitempty"`
	IsActive                  *bool  `json:"is_active,omitempty"`
	Notes                     string `json:"notes"`
}

// ============================================================================
// Stock Bins, Reorder Alerts, FIFO Queue & Append-Only Stock Ledger
// ============================================================================

type FIFOQueueEntry struct {
	Qty  float64 `json:"qty"`
	Rate float64 `json:"rate"`
}

type ERPStockBin struct {
	ID                        int64            `json:"id"`
	ItemID                    int64            `json:"item_id"`
	ItemCode                  string           `json:"item_code,omitempty"`
	ItemName                  string           `json:"item_name,omitempty"`
	Specification             string           `json:"specification,omitempty"`
	StockUOM                  string           `json:"stock_uom,omitempty"`
	ReorderLevel              float64          `json:"reorder_level,omitempty"`
	SafetyStock               float64          `json:"safety_stock,omitempty"`
	WarehouseID               int64            `json:"warehouse_id"`
	WarehouseCode             string           `json:"warehouse_code,omitempty"`
	WarehouseName             string           `json:"warehouse_name,omitempty"`
	WarehouseType             string           `json:"warehouse_type,omitempty"`
	ActualQty                 float64          `json:"actual_qty"`
	OrderedQty                float64          `json:"ordered_qty"`
	IndentedQty               float64          `json:"indented_qty"`
	PlannedQty                float64          `json:"planned_qty"`
	ReservedQty               float64          `json:"reserved_qty"`
	ReservedForProduction     float64          `json:"reserved_for_production"`
	ReservedForSubcontract    float64          `json:"reserved_for_subcontract"`
	ReservedForProductionPlan float64          `json:"reserved_for_production_plan"`
	ReservedStock             float64          `json:"reserved_stock"`
	FreeQty                   float64          `json:"free_qty"`
	ProjectedQty              float64          `json:"projected_qty"`
	ValuationRate             float64          `json:"valuation_rate"`
	StockValue                float64          `json:"stock_value"`
	FIFOQueue                 []FIFOQueueEntry `json:"fifo_queue,omitempty"`
	CostRedacted              bool             `json:"cost_redacted,omitempty"`
	UpdatedAt                 time.Time        `json:"updated_at"`
}

type ERPStockBinFilter struct {
	ItemID       *int64
	WarehouseID  *int64
	Query        string
	OnlyInStock  bool
	LowStockOnly bool
	Page         int
	Size         int
}

type WMSReorderAlert struct {
	ItemID               int64   `json:"item_id"`
	ItemCode             string  `json:"item_code"`
	ItemName             string  `json:"item_name"`
	StockUOM             string  `json:"stock_uom"`
	WarehouseID          int64   `json:"warehouse_id"`
	WarehouseName        string  `json:"warehouse_name"`
	ActualQty            float64 `json:"actual_qty"`
	ProjectedQty         float64 `json:"projected_qty"`
	SafetyStock          float64 `json:"safety_stock"`
	ReorderLevel         float64 `json:"reorder_level"`
	ReorderQty           float64 `json:"reorder_qty"`
	SuggestedQty         float64 `json:"suggested_qty"`
	DefaultSupplierID    *int64  `json:"default_supplier_id,omitempty"`
	DefaultSupplierName  string  `json:"default_supplier_name,omitempty"`
	ValuationRate        float64 `json:"valuation_rate"`
	EstimatedCostCNY     float64 `json:"estimated_cost_cny"`
	Severity             string  `json:"severity"` // critical | warning
	CostRedacted         bool    `json:"cost_redacted,omitempty"`
}

type ERPStockLedgerEntry struct {
	ID               int64            `json:"id"`
	PostingAt        time.Time        `json:"posting_at"`
	VoucherType      string           `json:"voucher_type"`
	VoucherID        int64            `json:"voucher_id"`
	VoucherNo        string           `json:"voucher_no"`
	VoucherItemID    *int64           `json:"voucher_item_id,omitempty"`
	ItemID           int64            `json:"item_id"`
	ItemCode         string           `json:"item_code,omitempty"`
	ItemName         string           `json:"item_name,omitempty"`
	StockUOM         string           `json:"stock_uom,omitempty"`
	WarehouseID      int64            `json:"warehouse_id"`
	WarehouseName    string           `json:"warehouse_name,omitempty"`
	BatchID          *int64           `json:"batch_id,omitempty"`
	BatchNo          string           `json:"batch_no"`
	SerialNo         string           `json:"serial_no"`
	QtyDelta         float64          `json:"qty_delta"`
	QtyAfter         float64          `json:"qty_after"`
	IncomingRate     float64          `json:"incoming_rate"`
	OutgoingRate     float64          `json:"outgoing_rate"`
	ValuationRate    float64          `json:"valuation_rate"`
	StockValue       float64          `json:"stock_value"`
	StockValueDiff   float64          `json:"stock_value_diff"`
	FIFOQueue        []FIFOQueueEntry `json:"fifo_queue,omitempty"`
	IsCancelled      bool             `json:"is_cancelled"`
	IsReversal       bool             `json:"is_reversal"`
	ReversedLedgerID *int64           `json:"reversed_ledger_id,omitempty"`
	ProjectID        *int64           `json:"project_id,omitempty"`
	CostCenterID     *int64           `json:"cost_center_id,omitempty"`
	Notes            string           `json:"notes"`
	CostRedacted     bool             `json:"cost_redacted,omitempty"`
	CreatedBy        *int64           `json:"created_by,omitempty"`
	CreatedByName    string           `json:"created_by_name,omitempty"`
	CreatedAt        time.Time        `json:"created_at"`
}

type ERPStockLedgerFilter struct {
	ItemID      *int64
	WarehouseID *int64
	VoucherType string
	VoucherNo   string
	BatchNo     string
	FromDate    string
	ToDate      string
	Page        int
	Size        int
}

// ============================================================================
// Batches & Serials
// ============================================================================

type ERPStockBatch struct {
	ID           int64     `json:"id"`
	BatchNo      string    `json:"batch_no"`
	ItemID       int64     `json:"item_id"`
	ItemCode     string    `json:"item_code,omitempty"`
	ItemName     string    `json:"item_name,omitempty"`
	SupplierID   *int64    `json:"supplier_id,omitempty"`
	SupplierName string    `json:"supplier_name,omitempty"`
	MfgDate      *string   `json:"mfg_date,omitempty"`
	ExpiryDate   *string   `json:"expiry_date,omitempty"`
	BatchQty     float64   `json:"batch_qty"`
	Status       string    `json:"status"`
	DaysToExpiry *int      `json:"days_to_expiry,omitempty"`
	Notes        string    `json:"notes"`
	CreatedBy    *int64    `json:"created_by,omitempty"`
	CreatedAt    time.Time `json:"created_at"`
	UpdatedAt    time.Time `json:"updated_at"`
}

type ERPStockBatchInput struct {
	BatchNo    string  `json:"batch_no" binding:"required,max=80"`
	ItemID     int64   `json:"item_id" binding:"required,gt=0"`
	SupplierID *int64  `json:"supplier_id,omitempty"`
	MfgDate    *string `json:"mfg_date,omitempty"`
	ExpiryDate *string `json:"expiry_date,omitempty"`
	BatchQty   float64 `json:"batch_qty"`
	Status     string  `json:"status"`
	Notes      string  `json:"notes"`
}

type ERPStockSerial struct {
	ID                 int64     `json:"id"`
	SerialNo           string    `json:"serial_no"`
	ItemID             int64     `json:"item_id"`
	ItemCode           string    `json:"item_code,omitempty"`
	ItemName           string    `json:"item_name,omitempty"`
	WarehouseID        *int64    `json:"warehouse_id,omitempty"`
	WarehouseName      string    `json:"warehouse_name,omitempty"`
	BatchID            *int64    `json:"batch_id,omitempty"`
	BatchNo            string    `json:"batch_no,omitempty"`
	Status             string    `json:"status"`
	CustomerID         *int64    `json:"customer_id,omitempty"`
	CustomerName       string    `json:"customer_name,omitempty"`
	SupplierID         *int64    `json:"supplier_id,omitempty"`
	SupplierName       string    `json:"supplier_name,omitempty"`
	WarrantyExpiryDate *string   `json:"warranty_expiry_date,omitempty"`
	PurchaseCostCNY    float64   `json:"purchase_cost_cny"`
	LastVoucherType    string    `json:"last_voucher_type"`
	LastVoucherID      *int64    `json:"last_voucher_id,omitempty"`
	Notes              string    `json:"notes"`
	CostRedacted       bool      `json:"cost_redacted,omitempty"`
	CreatedBy          *int64    `json:"created_by,omitempty"`
	CreatedAt          time.Time `json:"created_at"`
	UpdatedAt          time.Time `json:"updated_at"`
}

type ERPStockSerialInput struct {
	SerialNo           string  `json:"serial_no" binding:"required,max=120"`
	ItemID             int64   `json:"item_id" binding:"required,gt=0"`
	WarehouseID        *int64  `json:"warehouse_id,omitempty"`
	BatchID            *int64  `json:"batch_id,omitempty"`
	Status             string  `json:"status"`
	CustomerID         *int64  `json:"customer_id,omitempty"`
	SupplierID         *int64  `json:"supplier_id,omitempty"`
	WarrantyExpiryDate *string `json:"warranty_expiry_date,omitempty"`
	PurchaseCostCNY    float64 `json:"purchase_cost_cny"`
	Notes              string  `json:"notes"`
}

// ============================================================================
// Stock Entries (Unified Material Receipt / Issue / Transfer / In-Transit / Repack / Mfg / Subcontract)
// ============================================================================

type ERPStockEntryItem struct {
	ID                int64    `json:"id"`
	EntryID           int64    `json:"entry_id"`
	LineNo            int      `json:"line_no"`
	ItemID            int64    `json:"item_id"`
	ItemCode          string   `json:"item_code,omitempty"`
	ItemName          string   `json:"item_name,omitempty"`
	FromWarehouseID   *int64   `json:"from_warehouse_id,omitempty"`
	FromWarehouseName string   `json:"from_warehouse_name,omitempty"`
	ToWarehouseID     *int64   `json:"to_warehouse_id,omitempty"`
	ToWarehouseName   string   `json:"to_warehouse_name,omitempty"`
	Qty               float64  `json:"qty"`
	UOM               string   `json:"uom"`
	ConversionFactor  float64  `json:"conversion_factor"`
	StockQty          float64  `json:"stock_qty"`
	BasicRate         float64  `json:"basic_rate"`
	AdditionalCost    float64  `json:"additional_cost"`
	ValuationRate     float64  `json:"valuation_rate"`
	Amount            float64  `json:"amount"`
	BatchNo           string   `json:"batch_no"`
	SerialNos         []string `json:"serial_nos"`
	IsFinishedItem    bool     `json:"is_finished_item"`
	Remarks           string   `json:"remarks"`
}

type ERPStockEntry struct {
	ID                 int64               `json:"id"`
	EntryNo            string              `json:"entry_no"`
	Purpose            string              `json:"purpose"`
	DocStatus          string              `json:"doc_status"`
	FromWarehouseID    *int64              `json:"from_warehouse_id,omitempty"`
	FromWarehouseName  string              `json:"from_warehouse_name,omitempty"`
	ToWarehouseID      *int64              `json:"to_warehouse_id,omitempty"`
	ToWarehouseName    string              `json:"to_warehouse_name,omitempty"`
	AddToTransit       bool                `json:"add_to_transit"`
	OutgoingEntryID    *int64              `json:"outgoing_entry_id,omitempty"`
	TransitCompleted   bool                `json:"transit_completed"`
	PostingAt          time.Time           `json:"posting_at"`
	TotalIncomingValue float64             `json:"total_incoming_value"`
	TotalOutgoingValue float64             `json:"total_outgoing_value"`
	AdditionalCost     float64             `json:"additional_cost"`
	SourceDocType      string              `json:"source_doc_type"`
	SourceDocID        *int64              `json:"source_doc_id,omitempty"`
	ProjectID          *int64              `json:"project_id,omitempty"`
	CostCenterID       *int64              `json:"cost_center_id,omitempty"`
	AmendedFromID      *int64              `json:"amended_from_id,omitempty"`
	Remarks            string              `json:"remarks"`
	CustomFields       map[string]any      `json:"custom_fields"`
	Items              []ERPStockEntryItem `json:"items"`
	CostRedacted       bool                `json:"cost_redacted,omitempty"`
	CreatedBy          *int64              `json:"created_by,omitempty"`
	SubmittedBy        *int64              `json:"submitted_by,omitempty"`
	SubmittedAt        *time.Time          `json:"submitted_at,omitempty"`
	CancelledBy        *int64              `json:"cancelled_by,omitempty"`
	CancelledAt        *time.Time          `json:"cancelled_at,omitempty"`
	CreatedAt          time.Time           `json:"created_at"`
	UpdatedAt          time.Time           `json:"updated_at"`
}

type ERPStockEntryItemInput struct {
	ItemID           int64    `json:"item_id" binding:"required,gt=0"`
	FromWarehouseID  *int64   `json:"from_warehouse_id,omitempty"`
	ToWarehouseID    *int64   `json:"to_warehouse_id,omitempty"`
	Qty              float64  `json:"qty" binding:"required,gt=0"`
	UOM              string   `json:"uom"`
	ConversionFactor float64  `json:"conversion_factor"`
	BasicRate        float64  `json:"basic_rate"`
	AdditionalCost   float64  `json:"additional_cost"`
	BatchNo          string   `json:"batch_no"`
	SerialNos        []string `json:"serial_nos"`
	IsFinishedItem   bool     `json:"is_finished_item"`
	Remarks          string   `json:"remarks"`
}

type ERPStockEntryInput struct {
	Purpose         string                   `json:"purpose" binding:"required"`
	FromWarehouseID *int64                   `json:"from_warehouse_id,omitempty"`
	ToWarehouseID   *int64                   `json:"to_warehouse_id,omitempty"`
	AddToTransit    bool                     `json:"add_to_transit"`
	OutgoingEntryID *int64                   `json:"outgoing_entry_id,omitempty"`
	PostingAt       *time.Time               `json:"posting_at,omitempty"`
	AdditionalCost  float64                  `json:"additional_cost"`
	SourceDocType   string                   `json:"source_doc_type"`
	SourceDocID     *int64                   `json:"source_doc_id,omitempty"`
	ProjectID       *int64                   `json:"project_id,omitempty"`
	CostCenterID    *int64                   `json:"cost_center_id,omitempty"`
	Remarks         string                   `json:"remarks"`
	CustomFields    map[string]any           `json:"custom_fields,omitempty"`
	Items           []ERPStockEntryItemInput `json:"items" binding:"required,min=1"`
}

type CompleteTransitTransferInput struct {
	ToWarehouseID int64  `json:"to_warehouse_id" binding:"required,gt=0"`
	Remarks       string `json:"remarks"`
}

type ERPStockEntryFilter struct {
	Purpose     string
	DocStatus   string
	WarehouseID *int64
	Query       string
	Page        int
	Size        int
}

// ============================================================================
// Stock Reconciliations
// ============================================================================

type ERPStockReconciliationItem struct {
	ID                   int64   `json:"id"`
	ReconciliationID     int64   `json:"reconciliation_id"`
	LineNo               int     `json:"line_no"`
	ItemID               int64   `json:"item_id"`
	ItemCode             string  `json:"item_code,omitempty"`
	ItemName             string  `json:"item_name,omitempty"`
	WarehouseID          int64   `json:"warehouse_id"`
	WarehouseName        string  `json:"warehouse_name,omitempty"`
	CurrentQty           float64 `json:"current_qty"`
	CountedQty           float64 `json:"counted_qty"`
	QtyDiff              float64 `json:"qty_diff"`
	CurrentValuationRate float64 `json:"current_valuation_rate"`
	ValuationRate        float64 `json:"valuation_rate"`
	ValueDiff            float64 `json:"value_diff"`
	BatchNo              string  `json:"batch_no"`
	Remarks              string  `json:"remarks"`
}

type ERPStockReconciliation struct {
	ID             int64                        `json:"id"`
	RecoNo         string                       `json:"reco_no"`
	Purpose        string                       `json:"purpose"` // opening_stock | stock_reconciliation
	WarehouseID    *int64                       `json:"warehouse_id,omitempty"`
	WarehouseName  string                       `json:"warehouse_name,omitempty"`
	DocStatus      string                       `json:"doc_status"`
	PostingAt      time.Time                    `json:"posting_at"`
	TotalQtyDiff   float64                      `json:"total_qty_diff"`
	TotalValueDiff float64                      `json:"total_value_diff"`
	Remarks        string                       `json:"remarks"`
	Items          []ERPStockReconciliationItem `json:"items"`
	CostRedacted   bool                         `json:"cost_redacted,omitempty"`
	CreatedBy      *int64                       `json:"created_by,omitempty"`
	SubmittedBy    *int64                       `json:"submitted_by,omitempty"`
	SubmittedAt    *time.Time                   `json:"submitted_at,omitempty"`
	CreatedAt      time.Time                    `json:"created_at"`
	UpdatedAt      time.Time                    `json:"updated_at"`
}

type ERPStockReconciliationItemInput struct {
	ItemID        int64   `json:"item_id" binding:"required,gt=0"`
	WarehouseID   int64   `json:"warehouse_id"`
	CountedQty    float64 `json:"counted_qty" binding:"gte=0"`
	ValuationRate float64 `json:"valuation_rate" binding:"gte=0"`
	BatchNo       string  `json:"batch_no"`
	Remarks       string  `json:"remarks"`
}

type ERPStockReconciliationInput struct {
	Purpose     string                            `json:"purpose"`
	WarehouseID *int64                            `json:"warehouse_id,omitempty"`
	PostingAt   *time.Time                        `json:"posting_at,omitempty"`
	Remarks     string                            `json:"remarks"`
	Items       []ERPStockReconciliationItemInput `json:"items" binding:"required,min=1"`
}

// ============================================================================
// Purchase Receipts (Accepted + Rejected Split Warehouses)
// ============================================================================

type ERPPurchaseReceiptItem struct {
	ID                    int64    `json:"id"`
	ReceiptID             int64    `json:"receipt_id"`
	LineNo                int      `json:"line_no"`
	ItemID                int64    `json:"item_id"`
	ItemCode              string   `json:"item_code,omitempty"`
	ItemName              string   `json:"item_name,omitempty"`
	UOM                   string   `json:"uom"`
	ReceivedQty           float64  `json:"received_qty"`
	AcceptedQty           float64  `json:"accepted_qty"`
	RejectedQty           float64  `json:"rejected_qty"`
	AcceptedWarehouseID   *int64   `json:"accepted_warehouse_id,omitempty"`
	AcceptedWarehouseName string   `json:"accepted_warehouse_name,omitempty"`
	RejectedWarehouseID   *int64   `json:"rejected_warehouse_id,omitempty"`
	RejectedWarehouseName string   `json:"rejected_warehouse_name,omitempty"`
	UnitPrice             float64  `json:"unit_price"`
	UnitCostCNY           float64  `json:"unit_cost_cny"`
	LandedCostCNY         float64  `json:"landed_cost_cny"`
	Amount                float64  `json:"amount"`
	AmountCNY             float64  `json:"amount_cny"`
	BatchNo               string   `json:"batch_no"`
	SerialNos             []string `json:"serial_nos"`
	QualityInspectionID   *int64   `json:"quality_inspection_id,omitempty"`
	PurchaseOrderItemID   *int64   `json:"purchase_order_item_id,omitempty"`
	TradeOrderItemID      *int64   `json:"trade_order_item_id,omitempty"`
	Remarks               string   `json:"remarks"`
}

type ERPPurchaseReceipt struct {
	ID                    int64                    `json:"id"`
	ReceiptNo             string                   `json:"receipt_no"`
	SupplierID            *int64                   `json:"supplier_id,omitempty"`
	SupplierName          string                   `json:"supplier_name"`
	PurchaseOrderID       *int64                   `json:"purchase_order_id,omitempty"`
	TradeOrderID          *int64                   `json:"trade_order_id,omitempty"`
	IsReturn              bool                     `json:"is_return"`
	ReturnAgainstID       *int64                   `json:"return_against_id,omitempty"`
	DocStatus             string                   `json:"doc_status"`
	PostingAt             time.Time                `json:"posting_at"`
	AcceptedWarehouseID   *int64                   `json:"accepted_warehouse_id,omitempty"`
	AcceptedWarehouseName string                   `json:"accepted_warehouse_name,omitempty"`
	RejectedWarehouseID   *int64                   `json:"rejected_warehouse_id,omitempty"`
	RejectedWarehouseName string                   `json:"rejected_warehouse_name,omitempty"`
	Currency              string                   `json:"currency"`
	ExchangeRateCNY       float64                  `json:"exchange_rate_cny"`
	TotalQty              float64                  `json:"total_qty"`
	TotalRejectedQty      float64                  `json:"total_rejected_qty"`
	TotalAmount           float64                  `json:"total_amount"`
	TotalAmountCNY        float64                  `json:"total_amount_cny"`
	LandedCostTotalCNY    float64                  `json:"landed_cost_total_cny"`
	Remarks               string                   `json:"remarks"`
	CustomFields          map[string]any           `json:"custom_fields"`
	Items                 []ERPPurchaseReceiptItem `json:"items"`
	CostRedacted          bool                     `json:"cost_redacted,omitempty"`
	CreatedBy             *int64                   `json:"created_by,omitempty"`
	SubmittedBy           *int64                   `json:"submitted_by,omitempty"`
	SubmittedAt           *time.Time               `json:"submitted_at,omitempty"`
	CancelledBy           *int64                   `json:"cancelled_by,omitempty"`
	CancelledAt           *time.Time               `json:"cancelled_at,omitempty"`
	CreatedAt             time.Time                `json:"created_at"`
	UpdatedAt             time.Time                `json:"updated_at"`
}

type ERPPurchaseReceiptItemInput struct {
	ItemID              int64    `json:"item_id" binding:"required,gt=0"`
	UOM                 string   `json:"uom"`
	ReceivedQty         float64  `json:"received_qty"`
	AcceptedQty         float64  `json:"accepted_qty" binding:"gte=0"`
	RejectedQty         float64  `json:"rejected_qty" binding:"gte=0"`
	AcceptedWarehouseID *int64   `json:"accepted_warehouse_id,omitempty"`
	RejectedWarehouseID *int64   `json:"rejected_warehouse_id,omitempty"`
	UnitPrice           float64  `json:"unit_price" binding:"gte=0"`
	BatchNo             string   `json:"batch_no"`
	SerialNos           []string `json:"serial_nos"`
	QualityInspectionID *int64   `json:"quality_inspection_id,omitempty"`
	PurchaseOrderItemID *int64   `json:"purchase_order_item_id,omitempty"`
	TradeOrderItemID    *int64   `json:"trade_order_item_id,omitempty"`
	Remarks             string   `json:"remarks"`
}

type ERPPurchaseReceiptInput struct {
	SupplierID          *int64                        `json:"supplier_id,omitempty"`
	SupplierName        string                        `json:"supplier_name"`
	PurchaseOrderID     *int64                        `json:"purchase_order_id,omitempty"`
	TradeOrderID        *int64                        `json:"trade_order_id,omitempty"`
	IsReturn            bool                          `json:"is_return"`
	ReturnAgainstID     *int64                        `json:"return_against_id,omitempty"`
	PostingAt           *time.Time                    `json:"posting_at,omitempty"`
	AcceptedWarehouseID *int64                        `json:"accepted_warehouse_id,omitempty"`
	RejectedWarehouseID *int64                        `json:"rejected_warehouse_id,omitempty"`
	Currency            string                        `json:"currency"`
	ExchangeRateCNY     float64                       `json:"exchange_rate_cny"`
	Remarks             string                        `json:"remarks"`
	CustomFields        map[string]any                `json:"custom_fields,omitempty"`
	Items               []ERPPurchaseReceiptItemInput `json:"items" binding:"required,min=1"`
}

type ERPPurchaseReceiptFilter struct {
	SupplierID   *int64
	TradeOrderID *int64
	DocStatus    string
	IsReturn     *bool
	Query        string
	Page         int
	Size         int
}

// ============================================================================
// Delivery Notes (Sales Dispatch / Returns / Print Without Amount)
// ============================================================================

type ERPDeliveryNoteItem struct {
	ID               int64    `json:"id"`
	DeliveryNoteID   int64    `json:"delivery_note_id"`
	LineNo           int      `json:"line_no"`
	ItemID           int64    `json:"item_id"`
	ItemCode         string   `json:"item_code,omitempty"`
	ItemName         string   `json:"item_name,omitempty"`
	WarehouseID      *int64   `json:"warehouse_id,omitempty"`
	WarehouseName    string   `json:"warehouse_name,omitempty"`
	UOM              string   `json:"uom"`
	Qty              float64  `json:"qty"`
	UnitPrice        float64  `json:"unit_price"`
	Amount           float64  `json:"amount"`
	CostRateCNY      float64  `json:"cost_rate_cny"`
	CostAmountCNY    float64  `json:"cost_amount_cny"`
	BatchNo          string   `json:"batch_no"`
	SerialNos        []string `json:"serial_nos"`
	TradeOrderItemID *int64   `json:"trade_order_item_id,omitempty"`
	Remarks          string   `json:"remarks"`
}

type ERPDeliveryNote struct {
	ID                  int64                 `json:"id"`
	DNNo                string                `json:"dn_no"`
	CustomerID          *int64                `json:"customer_id,omitempty"`
	CustomerName        string                `json:"customer_name"`
	TradeOrderID        *int64                `json:"trade_order_id,omitempty"`
	IsReturn            bool                  `json:"is_return"`
	ReturnAgainstID     *int64                `json:"return_against_id,omitempty"`
	DocStatus           string                `json:"doc_status"`
	PostingAt           time.Time             `json:"posting_at"`
	SourceWarehouseID   *int64                `json:"source_warehouse_id,omitempty"`
	SourceWarehouseName string                `json:"source_warehouse_name,omitempty"`
	Currency            string                `json:"currency"`
	ExchangeRateCNY     float64               `json:"exchange_rate_cny"`
	TotalQty            float64               `json:"total_qty"`
	TotalAmount         float64               `json:"total_amount"`
	TotalCostCNY        float64               `json:"total_cost_cny"`
	Carrier             string                `json:"carrier"`
	TrackingNo          string                `json:"tracking_no"`
	ShippingAddress     string                `json:"shipping_address"`
	PrintWithoutAmount  bool                  `json:"print_without_amount"`
	Remarks             string                `json:"remarks"`
	CustomFields        map[string]any        `json:"custom_fields"`
	Items               []ERPDeliveryNoteItem `json:"items"`
	CostRedacted        bool                  `json:"cost_redacted,omitempty"`
	PriceRedacted       bool                  `json:"price_redacted,omitempty"`
	CreatedBy           *int64                `json:"created_by,omitempty"`
	SubmittedBy         *int64                `json:"submitted_by,omitempty"`
	SubmittedAt         *time.Time            `json:"submitted_at,omitempty"`
	CancelledBy         *int64                `json:"cancelled_by,omitempty"`
	CancelledAt         *time.Time            `json:"cancelled_at,omitempty"`
	CreatedAt           time.Time             `json:"created_at"`
	UpdatedAt           time.Time             `json:"updated_at"`
}

type ERPDeliveryNoteItemInput struct {
	ItemID           int64    `json:"item_id" binding:"required,gt=0"`
	WarehouseID      *int64   `json:"warehouse_id,omitempty"`
	UOM              string   `json:"uom"`
	Qty              float64  `json:"qty" binding:"required,gt=0"`
	UnitPrice        float64  `json:"unit_price" binding:"gte=0"`
	BatchNo          string   `json:"batch_no"`
	SerialNos        []string `json:"serial_nos"`
	TradeOrderItemID *int64   `json:"trade_order_item_id,omitempty"`
	Remarks          string   `json:"remarks"`
}

type ERPDeliveryNoteInput struct {
	CustomerID         *int64                     `json:"customer_id,omitempty"`
	CustomerName       string                     `json:"customer_name"`
	TradeOrderID       *int64                     `json:"trade_order_id,omitempty"`
	IsReturn           bool                       `json:"is_return"`
	ReturnAgainstID    *int64                     `json:"return_against_id,omitempty"`
	PostingAt          *time.Time                 `json:"posting_at,omitempty"`
	SourceWarehouseID  *int64                     `json:"source_warehouse_id,omitempty"`
	Currency           string                     `json:"currency"`
	ExchangeRateCNY    float64                    `json:"exchange_rate_cny"`
	Carrier            string                     `json:"carrier"`
	TrackingNo         string                     `json:"tracking_no"`
	ShippingAddress    string                     `json:"shipping_address"`
	PrintWithoutAmount bool                       `json:"print_without_amount"`
	Remarks            string                     `json:"remarks"`
	CustomFields       map[string]any             `json:"custom_fields,omitempty"`
	Items              []ERPDeliveryNoteItemInput `json:"items" binding:"required,min=1"`
}

type ERPDeliveryNoteFilter struct {
	CustomerID   *int64
	TradeOrderID *int64
	DocStatus    string
	IsReturn     *bool
	Query        string
	Page         int
	Size         int
}

// ============================================================================
// Stock Reservations & Pick Lists
// ============================================================================

type ERPStockReservation struct {
	ID            int64     `json:"id"`
	ItemID        int64     `json:"item_id"`
	ItemCode      string    `json:"item_code,omitempty"`
	ItemName      string    `json:"item_name,omitempty"`
	WarehouseID   int64     `json:"warehouse_id"`
	WarehouseName string    `json:"warehouse_name,omitempty"`
	VoucherType   string    `json:"voucher_type"`
	VoucherID     int64     `json:"voucher_id"`
	VoucherItemID *int64    `json:"voucher_item_id,omitempty"`
	ReservedQty   float64   `json:"reserved_qty"`
	DeliveredQty  float64   `json:"delivered_qty"`
	Status        string    `json:"status"`
	Notes         string    `json:"notes"`
	CreatedBy     *int64    `json:"created_by,omitempty"`
	CreatedAt     time.Time `json:"created_at"`
	UpdatedAt     time.Time `json:"updated_at"`
}

type ERPStockReservationInput struct {
	ItemID        int64   `json:"item_id" binding:"required,gt=0"`
	WarehouseID   int64   `json:"warehouse_id" binding:"required,gt=0"`
	VoucherType   string  `json:"voucher_type" binding:"required,max=48"`
	VoucherID     int64   `json:"voucher_id" binding:"required,gt=0"`
	VoucherItemID *int64  `json:"voucher_item_id,omitempty"`
	ReservedQty   float64 `json:"reserved_qty" binding:"required,gt=0"`
	Notes         string  `json:"notes"`
}

type ERPPickListItem struct {
	ID               int64    `json:"id"`
	PickListID       int64    `json:"pick_list_id"`
	LineNo           int      `json:"line_no"`
	ItemID           int64    `json:"item_id"`
	ItemCode         string   `json:"item_code,omitempty"`
	ItemName         string   `json:"item_name,omitempty"`
	WarehouseID      int64    `json:"warehouse_id"`
	WarehouseName    string   `json:"warehouse_name,omitempty"`
	UOM              string   `json:"uom"`
	RequiredQty      float64  `json:"required_qty"`
	PickedQty        float64  `json:"picked_qty"`
	BatchNo          string   `json:"batch_no"`
	SerialNos        []string `json:"serial_nos"`
	TradeOrderItemID *int64   `json:"trade_order_item_id,omitempty"`
	Remarks          string   `json:"remarks"`
}

type ERPPickList struct {
	ID            int64             `json:"id"`
	PickNo        string            `json:"pick_no"`
	Purpose       string            `json:"purpose"`
	CustomerID    *int64            `json:"customer_id,omitempty"`
	CustomerName  string            `json:"customer_name,omitempty"`
	TradeOrderID  *int64            `json:"trade_order_id,omitempty"`
	SourceDocType string            `json:"source_doc_type"`
	SourceDocID   *int64            `json:"source_doc_id,omitempty"`
	DocStatus     string            `json:"doc_status"`
	AssignedTo    *int64            `json:"assigned_to,omitempty"`
	AssignedName  string            `json:"assigned_name,omitempty"`
	Remarks       string            `json:"remarks"`
	Items         []ERPPickListItem `json:"items"`
	CreatedBy     *int64            `json:"created_by,omitempty"`
	CompletedAt   *time.Time        `json:"completed_at,omitempty"`
	CreatedAt     time.Time         `json:"created_at"`
	UpdatedAt     time.Time         `json:"updated_at"`
}

type ERPPickListItemInput struct {
	ItemID           int64    `json:"item_id" binding:"required,gt=0"`
	WarehouseID      int64    `json:"warehouse_id" binding:"required,gt=0"`
	UOM              string   `json:"uom"`
	RequiredQty      float64  `json:"required_qty" binding:"required,gt=0"`
	PickedQty        float64  `json:"picked_qty" binding:"gte=0"`
	BatchNo          string   `json:"batch_no"`
	SerialNos        []string `json:"serial_nos"`
	TradeOrderItemID *int64   `json:"trade_order_item_id,omitempty"`
	Remarks          string   `json:"remarks"`
}

type ERPPickListInput struct {
	Purpose       string                 `json:"purpose"`
	CustomerID    *int64                 `json:"customer_id,omitempty"`
	TradeOrderID  *int64                 `json:"trade_order_id,omitempty"`
	SourceDocType string                 `json:"source_doc_type"`
	SourceDocID   *int64                 `json:"source_doc_id,omitempty"`
	AssignedTo    *int64                 `json:"assigned_to,omitempty"`
	Remarks       string                 `json:"remarks"`
	Items         []ERPPickListItemInput `json:"items" binding:"required,min=1"`
}

// ============================================================================
// Landed Cost Vouchers
// ============================================================================

type ERPLandedCostItem struct {
	ID                    int64   `json:"id"`
	LCVID                 int64   `json:"lcv_id"`
	PurchaseReceiptID     int64   `json:"purchase_receipt_id"`
	PurchaseReceiptNo     string  `json:"purchase_receipt_no,omitempty"`
	PurchaseReceiptItemID int64   `json:"purchase_receipt_item_id"`
	ItemID                int64   `json:"item_id"`
	ItemCode              string  `json:"item_code,omitempty"`
	ItemName              string  `json:"item_name,omitempty"`
	WarehouseID           int64   `json:"warehouse_id"`
	WarehouseName         string  `json:"warehouse_name,omitempty"`
	Qty                   float64 `json:"qty"`
	BaseAmountCNY         float64 `json:"base_amount_cny"`
	ApplicableChargesCNY  float64 `json:"applicable_charges_cny"`
	NewValuationRate      float64 `json:"new_valuation_rate"`
}

type ERPLandedCostCharge struct {
	ID              int64   `json:"id"`
	LCVID           int64   `json:"lcv_id"`
	ChargeType      string  `json:"charge_type"` // freight | customs | insurance | handling | other
	Description     string  `json:"description"`
	Currency        string  `json:"currency"`
	ExchangeRateCNY float64 `json:"exchange_rate_cny"`
	Amount          float64 `json:"amount"`
	AmountCNY       float64 `json:"amount_cny"`
}

type ERPLandedCostVoucher struct {
	ID                       int64                 `json:"id"`
	LCVNo                    string                `json:"lcv_no"`
	DocStatus                string                `json:"doc_status"`
	PostingAt                time.Time             `json:"posting_at"`
	DistributeChargesBasedOn string                `json:"distribute_charges_based_on"` // amount | qty | manual
	TotalChargesCNY          float64               `json:"total_charges_cny"`
	Remarks                  string                `json:"remarks"`
	Items                    []ERPLandedCostItem   `json:"items"`
	Charges                  []ERPLandedCostCharge `json:"charges"`
	CostRedacted             bool                  `json:"cost_redacted,omitempty"`
	CreatedBy                *int64                `json:"created_by,omitempty"`
	SubmittedBy              *int64                `json:"submitted_by,omitempty"`
	SubmittedAt              *time.Time            `json:"submitted_at,omitempty"`
	CreatedAt                time.Time             `json:"created_at"`
	UpdatedAt                time.Time             `json:"updated_at"`
}

type ERPLandedCostItemInput struct {
	PurchaseReceiptID     int64   `json:"purchase_receipt_id" binding:"required,gt=0"`
	PurchaseReceiptItemID int64   `json:"purchase_receipt_item_id" binding:"required,gt=0"`
	ItemID                int64   `json:"item_id"`
	WarehouseID           int64   `json:"warehouse_id"`
	Qty                   float64 `json:"qty"`
	BaseAmountCNY         float64 `json:"base_amount_cny"`
	ApplicableChargesCNY  float64 `json:"applicable_charges_cny"`
}

type ERPLandedCostChargeInput struct {
	ChargeType      string  `json:"charge_type" binding:"required"`
	Description     string  `json:"description"`
	Currency        string  `json:"currency"`
	ExchangeRateCNY float64 `json:"exchange_rate_cny"`
	Amount          float64 `json:"amount" binding:"required,gt=0"`
}

type ERPLandedCostVoucherInput struct {
	PostingAt                *time.Time                 `json:"posting_at,omitempty"`
	DistributeChargesBasedOn string                     `json:"distribute_charges_based_on"`
	Remarks                  string                     `json:"remarks"`
	Items                    []ERPLandedCostItemInput   `json:"items" binding:"required,min=1"`
	Charges                  []ERPLandedCostChargeInput `json:"charges" binding:"required,min=1"`
}
