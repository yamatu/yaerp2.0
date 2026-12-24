package model

import (
	"time"
)

// ============================================================================
// Manufacturing Master Data: Workstations, Operations, Routings
// ============================================================================

type ERPWorkstation struct {
	ID              int64     `json:"id"`
	Code            string    `json:"code"`
	Name            string    `json:"name"`
	WarehouseID     *int64    `json:"warehouse_id,omitempty"`
	ElectricityRate float64   `json:"electricity_rate"`
	LaborRate       float64   `json:"labor_rate"`
	OverheadRate    float64   `json:"overhead_rate"`
	HourlyRate      float64   `json:"hourly_rate"`
	CapacityPerDay  float64   `json:"capacity_per_day"`
	Status          string    `json:"status"` // active | maintenance | idle | disabled
	Notes           string    `json:"notes"`
	CostHidden      bool      `json:"cost_hidden,omitempty"`
	CreatedBy       *int64    `json:"created_by,omitempty"`
	CreatedAt       time.Time `json:"created_at"`
	UpdatedAt       time.Time `json:"updated_at"`
}

type ERPWorkstationInput struct {
	Code            string   `json:"code" binding:"required,max=32"`
	Name            string   `json:"name" binding:"required,max=120"`
	WarehouseID     *int64   `json:"warehouse_id,omitempty"`
	ElectricityRate float64  `json:"electricity_rate"`
	LaborRate       float64  `json:"labor_rate"`
	OverheadRate    float64  `json:"overhead_rate"`
	HourlyRate      *float64 `json:"hourly_rate,omitempty"`
	CapacityPerDay  float64  `json:"capacity_per_day"`
	Status          string   `json:"status"`
	Notes           string   `json:"notes"`
}

type ERPOperation struct {
	ID                     int64     `json:"id"`
	Code                   string    `json:"code"`
	Name                   string    `json:"name"`
	DefaultWorkstationID   *int64    `json:"default_workstation_id,omitempty"`
	DefaultWorkstationName string    `json:"default_workstation_name,omitempty"`
	DefaultHourlyRate      float64   `json:"default_hourly_rate,omitempty"`
	DefaultTimeMins        float64   `json:"default_time_mins"`
	QCTemplateID           *int64    `json:"qc_template_id,omitempty"`
	SOPInstructions        string    `json:"sop_instructions"`
	Enabled                bool      `json:"enabled"`
	CostHidden             bool      `json:"cost_hidden,omitempty"`
	CreatedBy              *int64    `json:"created_by,omitempty"`
	CreatedAt              time.Time `json:"created_at"`
	UpdatedAt              time.Time `json:"updated_at"`
}

type ERPOperationInput struct {
	Code                 string  `json:"code" binding:"required,max=32"`
	Name                 string  `json:"name" binding:"required,max=120"`
	DefaultWorkstationID *int64  `json:"default_workstation_id,omitempty"`
	DefaultTimeMins      float64 `json:"default_time_mins"`
	QCTemplateID         *int64  `json:"qc_template_id,omitempty"`
	SOPInstructions      string  `json:"sop_instructions"`
	Enabled              *bool   `json:"enabled,omitempty"`
}

type ERPRoutingStep struct {
	ID              int64   `json:"id"`
	RoutingID       int64   `json:"routing_id"`
	Seq             int     `json:"seq"`
	OperationID     int64   `json:"operation_id"`
	OperationName   string  `json:"operation_name,omitempty"`
	WorkstationID   *int64  `json:"workstation_id,omitempty"`
	WorkstationName string  `json:"workstation_name,omitempty"`
	HourlyRate      float64 `json:"hourly_rate,omitempty"`
	TimeMins        float64 `json:"time_mins"`
	Notes           string  `json:"notes"`
}

type ERPRoutingStepInput struct {
	Seq           int     `json:"seq"`
	OperationID   int64   `json:"operation_id" binding:"required,gt=0"`
	WorkstationID *int64  `json:"workstation_id,omitempty"`
	TimeMins      float64 `json:"time_mins"`
	Notes         string  `json:"notes"`
}

type ERPRouting struct {
	ID          int64            `json:"id"`
	Code        string           `json:"code"`
	Name        string           `json:"name"`
	Description string           `json:"description"`
	Enabled     bool             `json:"enabled"`
	Steps       []ERPRoutingStep `json:"steps"`
	CostHidden  bool             `json:"cost_hidden,omitempty"`
	CreatedBy   *int64           `json:"created_by,omitempty"`
	CreatedAt   time.Time        `json:"created_at"`
	UpdatedAt   time.Time        `json:"updated_at"`
}

type ERPRoutingInput struct {
	Code        string                `json:"code" binding:"required,max=32"`
	Name        string                `json:"name" binding:"required,max=160"`
	Description string                `json:"description"`
	Enabled     *bool                 `json:"enabled,omitempty"`
	Steps       []ERPRoutingStepInput `json:"steps"`
}

// ============================================================================
// Multi-level BOM (Bill of Materials)
// ============================================================================

type ERPBOMItem struct {
	ID                int64   `json:"id"`
	BOMID             int64   `json:"bom_id"`
	LineNo            int     `json:"line_no"`
	ItemID            int64   `json:"item_id"`
	ItemSKU           string  `json:"item_sku"`
	ItemName          string  `json:"item_name"`
	SubBOMID          *int64  `json:"sub_bom_id,omitempty"`
	SubBOMNo          string  `json:"sub_bom_no,omitempty"`
	Qty               float64 `json:"qty"`
	UOM               string  `json:"uom"`
	ScrapPct          float64 `json:"scrap_pct"`
	UnitCost          float64 `json:"unit_cost"`
	LineCost          float64 `json:"line_cost"`
	SourceWarehouseID *int64  `json:"source_warehouse_id,omitempty"`
	OperationID       *int64  `json:"operation_id,omitempty"`
	Notes             string  `json:"notes"`
}

type ERPBOMItemInput struct {
	LineNo            int     `json:"line_no"`
	ItemID            int64   `json:"item_id"`
	ItemSKU           string  `json:"item_sku"`
	ItemName          string  `json:"item_name"`
	SubBOMID          *int64  `json:"sub_bom_id,omitempty"`
	Qty               float64 `json:"qty" binding:"required,gt=0"`
	UOM               string  `json:"uom"`
	ScrapPct          float64 `json:"scrap_pct"`
	UnitCost          float64 `json:"unit_cost"`
	SourceWarehouseID *int64  `json:"source_warehouse_id,omitempty"`
	OperationID       *int64  `json:"operation_id,omitempty"`
	Notes             string  `json:"notes"`
}

type ERPBOMOperation struct {
	ID              int64   `json:"id"`
	BOMID           int64   `json:"bom_id"`
	Seq             int     `json:"seq"`
	OperationID     *int64  `json:"operation_id,omitempty"`
	OperationName   string  `json:"operation_name"`
	WorkstationID   *int64  `json:"workstation_id,omitempty"`
	WorkstationName string  `json:"workstation_name"`
	TimeMins        float64 `json:"time_mins"`
	HourlyRate      float64 `json:"hourly_rate"`
	OperatingCost   float64 `json:"operating_cost"`
	Notes           string  `json:"notes"`
}

type ERPBOMOperationInput struct {
	Seq             int     `json:"seq"`
	OperationID     *int64  `json:"operation_id,omitempty"`
	OperationName   string  `json:"operation_name"`
	WorkstationID   *int64  `json:"workstation_id,omitempty"`
	WorkstationName string  `json:"workstation_name"`
	TimeMins        float64 `json:"time_mins"`
	HourlyRate      float64 `json:"hourly_rate"`
	Notes           string  `json:"notes"`
}

type ERPBOM struct {
	ID                 int64             `json:"id"`
	BOMNo              string            `json:"bom_no"`
	ItemID             int64             `json:"item_id"`
	ItemSKU            string            `json:"item_sku"`
	ItemName           string            `json:"item_name"`
	OutputQty          float64           `json:"output_qty"`
	UOM                string            `json:"uom"`
	Version            string            `json:"version"`
	IsActive           bool              `json:"is_active"`
	IsDefault          bool              `json:"is_default"`
	WithOperations     bool              `json:"with_operations"`
	RoutingID          *int64            `json:"routing_id,omitempty"`
	RMCostSource       string            `json:"rm_cost_source"` // valuation | last_purchase | manual
	ProcessLossPct     float64           `json:"process_loss_pct"`
	ScrapRecoveryValue float64           `json:"scrap_recovery_value"`
	RawMaterialCost    float64           `json:"raw_material_cost"`
	OperatingCost      float64           `json:"operating_cost"`
	TotalCost          float64           `json:"total_cost"`
	UnitCost           float64           `json:"unit_cost"`
	SourceWarehouseID  *int64            `json:"source_warehouse_id,omitempty"`
	FGWarehouseID      *int64            `json:"fg_warehouse_id,omitempty"`
	QCTemplateID       *int64            `json:"qc_template_id,omitempty"`
	Status             string            `json:"status"` // draft | submitted | obsolete
	Notes              string            `json:"notes"`
	CustomFields       map[string]any    `json:"custom_fields"`
	Items              []ERPBOMItem      `json:"items"`
	Operations         []ERPBOMOperation `json:"operations"`
	CostHidden         bool              `json:"cost_hidden,omitempty"`
	CreatedBy          *int64            `json:"created_by,omitempty"`
	SubmittedAt        *time.Time        `json:"submitted_at,omitempty"`
	CreatedAt          time.Time         `json:"created_at"`
	UpdatedAt          time.Time         `json:"updated_at"`
}

type ERPBOMInput struct {
	ItemID             int64                  `json:"item_id"`
	ItemSKU            string                 `json:"item_sku"`
	ItemName           string                 `json:"item_name"`
	OutputQty          float64                `json:"output_qty"`
	UOM                string                 `json:"uom"`
	Version            string                 `json:"version"`
	IsActive           *bool                  `json:"is_active,omitempty"`
	IsDefault          bool                   `json:"is_default"`
	WithOperations     bool                   `json:"with_operations"`
	RoutingID          *int64                 `json:"routing_id,omitempty"`
	RMCostSource       string                 `json:"rm_cost_source"`
	ProcessLossPct     float64                `json:"process_loss_pct"`
	ScrapRecoveryValue float64                `json:"scrap_recovery_value"`
	SourceWarehouseID  *int64                 `json:"source_warehouse_id,omitempty"`
	FGWarehouseID      *int64                 `json:"fg_warehouse_id,omitempty"`
	QCTemplateID       *int64                 `json:"qc_template_id,omitempty"`
	Notes              string                 `json:"notes"`
	CustomFields       map[string]any         `json:"custom_fields,omitempty"`
	Items              []ERPBOMItemInput      `json:"items"`
	Operations         []ERPBOMOperationInput `json:"operations"`
}

type ERPBOMFilter struct {
	Search string
	Status string
	ItemID int64
	Active *bool
}

type ERPBOMExplosionNode struct {
	Level             int                   `json:"level"`
	ParentBOMID       int64                 `json:"parent_bom_id"`
	BOMItemID         int64                 `json:"bom_item_id"`
	ItemID            int64                 `json:"item_id"`
	ItemSKU           string                `json:"item_sku"`
	ItemName          string                `json:"item_name"`
	SubBOMID          *int64                `json:"sub_bom_id,omitempty"`
	IsSubAssembly     bool                  `json:"is_sub_assembly"`
	RawQty            float64               `json:"raw_qty"`
	ScrapPct          float64               `json:"scrap_pct"`
	EffectiveQty      float64               `json:"effective_qty"`
	UOM               string                `json:"uom"`
	UnitCost          float64               `json:"unit_cost"`
	ExtendedCost      float64               `json:"extended_cost"`
	SourceWarehouseID *int64                `json:"source_warehouse_id,omitempty"`
	Children          []ERPBOMExplosionNode `json:"children,omitempty"`
}

type ERPBOMLeafRequirement struct {
	ItemID            int64   `json:"item_id"`
	ItemSKU           string  `json:"item_sku"`
	ItemName          string  `json:"item_name"`
	UOM               string  `json:"uom"`
	RequiredQty       float64 `json:"required_qty"`
	UnitCost          float64 `json:"unit_cost"`
	ExtendedCost      float64 `json:"extended_cost"`
	SourceWarehouseID *int64  `json:"source_warehouse_id,omitempty"`
}

type ERPBOMExplosionResult struct {
	BOMID            int64                   `json:"bom_id"`
	BOMNo            string                  `json:"bom_no"`
	ItemID           int64                   `json:"item_id"`
	ItemSKU          string                  `json:"item_sku"`
	ItemName         string                  `json:"item_name"`
	TargetQty        float64                 `json:"target_qty"`
	MaxDepth         int                     `json:"max_depth"`
	Tree             []ERPBOMExplosionNode   `json:"tree"`
	LeafRequirements []ERPBOMLeafRequirement `json:"leaf_requirements"`
	TotalMaterialCost float64                `json:"total_material_cost"`
	CostHidden       bool                    `json:"cost_hidden,omitempty"`
}

// ============================================================================
// MRP Production Plans
// ============================================================================

type ERPProductionPlanItem struct {
	ID            int64      `json:"id"`
	PlanID        int64      `json:"plan_id"`
	LineNo        int        `json:"line_no"`
	TradeOrderID  *int64     `json:"trade_order_id,omitempty"`
	TradeOrderNo  string     `json:"trade_order_no"`
	ItemID        int64      `json:"item_id"`
	ItemSKU       string     `json:"item_sku"`
	ItemName      string     `json:"item_name"`
	BOMID         *int64     `json:"bom_id,omitempty"`
	BOMNo         string     `json:"bom_no,omitempty"`
	PlannedQty    float64    `json:"planned_qty"`
	UOM           string     `json:"uom"`
	WarehouseID   *int64     `json:"warehouse_id,omitempty"`
	PlannedStart  *time.Time `json:"planned_start,omitempty"`
	PlannedEnd    *time.Time `json:"planned_end,omitempty"`
	GeneratedWOID *int64     `json:"generated_wo_id,omitempty"`
	Notes         string     `json:"notes"`
}

type ERPProductionPlanItemInput struct {
	LineNo       int        `json:"line_no"`
	TradeOrderID *int64     `json:"trade_order_id,omitempty"`
	TradeOrderNo string     `json:"trade_order_no"`
	ItemID       int64      `json:"item_id"`
	ItemSKU      string     `json:"item_sku"`
	ItemName     string     `json:"item_name"`
	BOMID        *int64     `json:"bom_id,omitempty"`
	PlannedQty   float64    `json:"planned_qty" binding:"required,gt=0"`
	UOM          string     `json:"uom"`
	WarehouseID  *int64     `json:"warehouse_id,omitempty"`
	PlannedStart *time.Time `json:"planned_start,omitempty"`
	PlannedEnd   *time.Time `json:"planned_end,omitempty"`
	Notes        string     `json:"notes"`
}

type MRPMaterialShortage struct {
	ItemID           int64   `json:"item_id"`
	ItemSKU          string  `json:"item_sku"`
	ItemName         string  `json:"item_name"`
	UOM              string  `json:"uom"`
	WarehouseID      *int64  `json:"warehouse_id,omitempty"`
	GrossRequiredQty float64 `json:"gross_required_qty"`
	SafetyStock      float64 `json:"safety_stock"`
	ActualQty        float64 `json:"actual_qty"`
	OrderedQty       float64 `json:"ordered_qty"`
	IndentedQty      float64 `json:"indented_qty"`
	ReservedQty      float64 `json:"reserved_qty"`
	ProjectedQty     float64 `json:"projected_qty"`
	NetShortageQty   float64 `json:"net_shortage_qty"`
	EstimatedCost    float64 `json:"estimated_cost"`
}

type ERPProductionPlan struct {
	ID                 int64                   `json:"id"`
	PlanNo             string                  `json:"plan_no"`
	Title              string                  `json:"title"`
	PlanDate           string                  `json:"plan_date"`
	DefaultWarehouseID *int64                  `json:"default_warehouse_id,omitempty"`
	WIPWarehouseID     *int64                  `json:"wip_warehouse_id,omitempty"`
	FGWarehouseID      *int64                  `json:"fg_warehouse_id,omitempty"`
	IncludeSafetyStock bool                    `json:"include_safety_stock"`
	Status             string                  `json:"status"` // draft | computed | generated | completed | cancelled
	MRPSnapshot        []MRPMaterialShortage   `json:"mrp_snapshot"`
	GeneratedWOIDs     []int64                 `json:"generated_wo_ids"`
	GeneratedMRIDs     []int64                 `json:"generated_mr_ids"`
	Notes              string                  `json:"notes"`
	Items              []ERPProductionPlanItem `json:"items"`
	CostHidden         bool                    `json:"cost_hidden,omitempty"`
	CreatedBy          *int64                  `json:"created_by,omitempty"`
	CreatedAt          time.Time               `json:"created_at"`
	UpdatedAt          time.Time               `json:"updated_at"`
}

type ERPProductionPlanInput struct {
	Title              string                       `json:"title"`
	PlanDate           string                       `json:"plan_date"`
	DefaultWarehouseID *int64                       `json:"default_warehouse_id,omitempty"`
	WIPWarehouseID     *int64                       `json:"wip_warehouse_id,omitempty"`
	FGWarehouseID      *int64                       `json:"fg_warehouse_id,omitempty"`
	IncludeSafetyStock *bool                        `json:"include_safety_stock,omitempty"`
	Notes              string                       `json:"notes"`
	Items              []ERPProductionPlanItemInput `json:"items"`
}

type MRPComputeResponse struct {
	PlanID             int64                 `json:"plan_id"`
	PlanNo             string                `json:"plan_no"`
	TotalShortageItems int                   `json:"total_shortage_items"`
	TotalShortageQty   float64               `json:"total_shortage_qty"`
	Materials          []MRPMaterialShortage `json:"materials"`
	CostHidden         bool                  `json:"cost_hidden,omitempty"`
}

type MRPGenerateRequest struct {
	CreateWorkOrders      *bool `json:"create_work_orders,omitempty"`
	CreateMaterialRequest *bool `json:"create_material_request,omitempty"`
	SkipWIPTransfer       bool  `json:"skip_wip_transfer"`
}

type MRPGenerateResponse struct {
	PlanID                  int64                  `json:"plan_id"`
	PlanNo                  string                 `json:"plan_no"`
	CreatedWorkOrders       []ERPWorkOrder         `json:"created_work_orders"`
	CreatedMaterialRequests []GeneratedMRSummary   `json:"created_material_requests"`
	Shortages               []MRPMaterialShortage  `json:"shortages"`
}

type GeneratedMRSummary struct {
	ID         int64  `json:"id"`
	MRNo       string `json:"mr_no"`
	ItemCount  int    `json:"item_count"`
	Persisted  bool   `json:"persisted"`
	Note       string `json:"note,omitempty"`
}

// ============================================================================
// Work Orders & Job Cards
// ============================================================================

type ERPWorkOrderItem struct {
	ID                int64   `json:"id"`
	WorkOrderID       int64   `json:"work_order_id"`
	LineNo            int     `json:"line_no"`
	ItemID            int64   `json:"item_id"`
	ItemSKU           string  `json:"item_sku"`
	ItemName          string  `json:"item_name"`
	SourceWarehouseID *int64  `json:"source_warehouse_id,omitempty"`
	UOM               string  `json:"uom"`
	RequiredQty       float64 `json:"required_qty"`
	TransferredQty    float64 `json:"transferred_qty"`
	ConsumedQty       float64 `json:"consumed_qty"`
	UnitCost          float64 `json:"unit_cost"`
	ActualCost        float64 `json:"actual_cost"`
}

type ERPWorkOrderItemInput struct {
	LineNo            int     `json:"line_no"`
	ItemID            int64   `json:"item_id"`
	ItemSKU           string  `json:"item_sku"`
	ItemName          string  `json:"item_name"`
	SourceWarehouseID *int64  `json:"source_warehouse_id,omitempty"`
	UOM               string  `json:"uom"`
	RequiredQty       float64 `json:"required_qty" binding:"required,gte=0"`
	UnitCost          float64 `json:"unit_cost"`
}

type ERPWorkOrderOperation struct {
	ID                   int64   `json:"id"`
	WorkOrderID          int64   `json:"work_order_id"`
	Seq                  int     `json:"seq"`
	OperationID          *int64  `json:"operation_id,omitempty"`
	OperationName        string  `json:"operation_name"`
	WorkstationID        *int64  `json:"workstation_id,omitempty"`
	WorkstationName      string  `json:"workstation_name"`
	PlannedTimeMins      float64 `json:"planned_time_mins"`
	ActualTimeMins       float64 `json:"actual_time_mins"`
	HourlyRate           float64 `json:"hourly_rate"`
	PlannedOperatingCost float64 `json:"planned_operating_cost"`
	ActualOperatingCost  float64 `json:"actual_operating_cost"`
	CompletedQty         float64 `json:"completed_qty"`
	Status               string  `json:"status"` // pending | in_process | completed
}

type ERPWorkOrder struct {
	ID                  int64                   `json:"id"`
	WONo                string                  `json:"wo_no"`
	BOMID               *int64                  `json:"bom_id,omitempty"`
	BOMNo               string                  `json:"bom_no,omitempty"`
	ItemID              int64                   `json:"item_id"`
	ItemSKU             string                  `json:"item_sku"`
	ItemName            string                  `json:"item_name"`
	PlannedQty          float64                 `json:"planned_qty"`
	TransferredQty      float64                 `json:"transferred_qty"`
	ProducedQty         float64                 `json:"produced_qty"`
	ScrapQty            float64                 `json:"scrap_qty"`
	ProgressPct         float64                 `json:"progress_pct"`
	UOM                 string                  `json:"uom"`
	TradeOrderID        *int64                  `json:"trade_order_id,omitempty"`
	TradeOrderNo        string                  `json:"trade_order_no"`
	ProductionPlanID    *int64                  `json:"production_plan_id,omitempty"`
	ProjectID           *int64                  `json:"project_id,omitempty"`
	SourceWarehouseID   *int64                  `json:"source_warehouse_id,omitempty"`
	WIPWarehouseID      *int64                  `json:"wip_warehouse_id,omitempty"`
	FGWarehouseID       *int64                  `json:"fg_warehouse_id,omitempty"`
	SkipWIPTransfer     bool                    `json:"skip_wip_transfer"`
	QCTemplateID        *int64                  `json:"qc_template_id,omitempty"`
	PlannedStart        *time.Time              `json:"planned_start,omitempty"`
	PlannedEnd          *time.Time              `json:"planned_end,omitempty"`
	ActualStart         *time.Time              `json:"actual_start,omitempty"`
	ActualEnd           *time.Time              `json:"actual_end,omitempty"`
	PlannedCost         float64                 `json:"planned_cost"`
	ActualMaterialCost  float64                 `json:"actual_material_cost"`
	ActualOperatingCost float64                 `json:"actual_operating_cost"`
	TotalActualCost     float64                 `json:"total_actual_cost"`
	Status              string                  `json:"status"` // draft | not_started | in_process | completed | stopped | cancelled
	OwnerID             *int64                  `json:"owner_id,omitempty"`
	OwnerName           string                  `json:"owner_name,omitempty"`
	Notes               string                  `json:"notes"`
	CustomFields        map[string]any          `json:"custom_fields"`
	Items               []ERPWorkOrderItem      `json:"items"`
	Operations          []ERPWorkOrderOperation `json:"operations"`
	CostHidden          bool                    `json:"cost_hidden,omitempty"`
	CreatedBy           *int64                  `json:"created_by,omitempty"`
	CreatedAt           time.Time               `json:"created_at"`
	UpdatedAt           time.Time               `json:"updated_at"`
}

type ERPWorkOrderInput struct {
	BOMID             *int64                  `json:"bom_id,omitempty"`
	ItemID            int64                   `json:"item_id"`
	ItemSKU           string                  `json:"item_sku"`
	ItemName          string                  `json:"item_name"`
	PlannedQty        float64                 `json:"planned_qty" binding:"required,gt=0"`
	UOM               string                  `json:"uom"`
	TradeOrderID      *int64                  `json:"trade_order_id,omitempty"`
	TradeOrderNo      string                  `json:"trade_order_no"`
	ProductionPlanID  *int64                  `json:"production_plan_id,omitempty"`
	ProjectID         *int64                  `json:"project_id,omitempty"`
	SourceWarehouseID *int64                  `json:"source_warehouse_id,omitempty"`
	WIPWarehouseID    *int64                  `json:"wip_warehouse_id,omitempty"`
	FGWarehouseID     *int64                  `json:"fg_warehouse_id,omitempty"`
	SkipWIPTransfer   bool                    `json:"skip_wip_transfer"`
	QCTemplateID      *int64                  `json:"qc_template_id,omitempty"`
	PlannedStart      *time.Time              `json:"planned_start,omitempty"`
	PlannedEnd        *time.Time              `json:"planned_end,omitempty"`
	OwnerID           *int64                  `json:"owner_id,omitempty"`
	Notes             string                  `json:"notes"`
	CustomFields      map[string]any          `json:"custom_fields,omitempty"`
	Items             []ERPWorkOrderItemInput `json:"items,omitempty"`
}

type ERPWorkOrderFilter struct {
	Search       string
	Status       string
	TradeOrderID int64
	BOMID        int64
}

type WorkOrderIssueItemInput struct {
	WorkOrderItemID   int64   `json:"work_order_item_id"`
	ItemID            int64   `json:"item_id"`
	Qty               float64 `json:"qty"`
	SourceWarehouseID *int64  `json:"source_warehouse_id,omitempty"`
	BatchNo           string  `json:"batch_no,omitempty"`
}

type WorkOrderIssueMaterialsRequest struct {
	SourceWarehouseID *int64                    `json:"source_warehouse_id,omitempty"`
	WIPWarehouseID    *int64                    `json:"wip_warehouse_id,omitempty"`
	PostingAt         *time.Time                `json:"posting_at,omitempty"`
	AllowNegative     bool                      `json:"allow_negative,omitempty"`
	Items             []WorkOrderIssueItemInput `json:"items,omitempty"`
	Notes             string                    `json:"notes,omitempty"`
}

type WorkOrderCompleteRequest struct {
	CompletedQty      float64    `json:"completed_qty"`
	ScrapQty          float64    `json:"scrap_qty"`
	FGWarehouseID     *int64     `json:"fg_warehouse_id,omitempty"`
	SourceWarehouseID *int64     `json:"source_warehouse_id,omitempty"`
	WIPWarehouseID    *int64     `json:"wip_warehouse_id,omitempty"`
	BatchNo           string     `json:"batch_no,omitempty"`
	SerialNos         []string   `json:"serial_nos,omitempty"`
	PostingAt         *time.Time `json:"posting_at,omitempty"`
	AllowNegative     bool       `json:"allow_negative,omitempty"`
	Notes             string     `json:"notes,omitempty"`
}

// ============================================================================
// Job Cards & Time Logs
// ============================================================================

type ERPJobCardLog struct {
	ID           int64      `json:"id"`
	JobCardID    int64      `json:"job_card_id"`
	OperatorID   *int64     `json:"operator_id,omitempty"`
	OperatorName string     `json:"operator_name,omitempty"`
	FromTime     time.Time  `json:"from_time"`
	ToTime       *time.Time `json:"to_time,omitempty"`
	DurationMins float64    `json:"duration_mins"`
	CompletedQty float64    `json:"completed_qty"`
	ScrapQty     float64    `json:"scrap_qty"`
	Notes        string     `json:"notes"`
	CreatedAt    time.Time  `json:"created_at"`
}

type ERPJobCard struct {
	ID                   int64           `json:"id"`
	JobCardNo            string          `json:"job_card_no"`
	WorkOrderID          int64           `json:"work_order_id"`
	WONo                 string          `json:"wo_no,omitempty"`
	WorkOrderOperationID *int64          `json:"work_order_operation_id,omitempty"`
	OperationID          *int64          `json:"operation_id,omitempty"`
	OperationName        string          `json:"operation_name"`
	WorkstationID        *int64          `json:"workstation_id,omitempty"`
	WorkstationName      string          `json:"workstation_name"`
	OperatorID           *int64          `json:"operator_id,omitempty"`
	OperatorName         string          `json:"operator_name,omitempty"`
	PlannedQty           float64         `json:"planned_qty"`
	CompletedQty         float64         `json:"completed_qty"`
	ScrapQty             float64         `json:"scrap_qty"`
	HourlyRate           float64         `json:"hourly_rate"`
	TotalTimeMins        float64         `json:"total_time_mins"`
	ActualCost           float64         `json:"actual_cost"`
	Status               string          `json:"status"` // open | in_progress | paused | completed | cancelled
	StartedAt            *time.Time      `json:"started_at,omitempty"`
	CompletedAt          *time.Time      `json:"completed_at,omitempty"`
	Notes                string          `json:"notes"`
	Logs                 []ERPJobCardLog `json:"logs"`
	CostHidden           bool            `json:"cost_hidden,omitempty"`
	CreatedBy            *int64          `json:"created_by,omitempty"`
	CreatedAt            time.Time       `json:"created_at"`
	UpdatedAt            time.Time       `json:"updated_at"`
}

type ERPJobCardInput struct {
	WorkOrderID          int64   `json:"work_order_id" binding:"required,gt=0"`
	WorkOrderOperationID *int64  `json:"work_order_operation_id,omitempty"`
	OperationID          *int64  `json:"operation_id,omitempty"`
	OperationName        string  `json:"operation_name"`
	WorkstationID        *int64  `json:"workstation_id,omitempty"`
	WorkstationName      string  `json:"workstation_name"`
	OperatorID           *int64  `json:"operator_id,omitempty"`
	PlannedQty           float64 `json:"planned_qty"`
	HourlyRate           float64 `json:"hourly_rate"`
	Notes                string  `json:"notes"`
}

type JobCardTimerActionRequest struct {
	OperatorID   *int64  `json:"operator_id,omitempty"`
	CompletedQty float64 `json:"completed_qty"`
	ScrapQty     float64 `json:"scrap_qty"`
	DurationMins float64 `json:"duration_mins,omitempty"`
	Notes        string  `json:"notes,omitempty"`
}

// ============================================================================
// Subcontracting Orders & Receipts
// ============================================================================

type ERPSubcontractOrderItem struct {
	ID                 int64   `json:"id"`
	SubcontractOrderID int64   `json:"subcontract_order_id"`
	LineNo             int     `json:"line_no"`
	ItemID             int64   `json:"item_id"`
	ItemSKU            string  `json:"item_sku"`
	ItemName           string  `json:"item_name"`
	BOMID              *int64  `json:"bom_id,omitempty"`
	BOMNo              string  `json:"bom_no,omitempty"`
	Qty                float64 `json:"qty"`
	ReceivedQty        float64 `json:"received_qty"`
	UOM                string  `json:"uom"`
	ServiceUnitCost    float64 `json:"service_unit_cost"`
	RMUnitCost         float64 `json:"rm_unit_cost"`
	AdditionalUnitCost float64 `json:"additional_unit_cost"`
	TotalUnitCost      float64 `json:"total_unit_cost"`
}

type ERPSubcontractOrderItemInput struct {
	LineNo          int     `json:"line_no"`
	ItemID          int64   `json:"item_id"`
	ItemSKU         string  `json:"item_sku"`
	ItemName        string  `json:"item_name"`
	BOMID           *int64  `json:"bom_id,omitempty"`
	Qty             float64 `json:"qty" binding:"required,gt=0"`
	UOM             string  `json:"uom"`
	ServiceUnitCost float64 `json:"service_unit_cost"`
}

type ERPSubcontractSuppliedItem struct {
	ID                 int64   `json:"id"`
	SubcontractOrderID int64   `json:"subcontract_order_id"`
	FGItemID           int64   `json:"fg_item_id"`
	RMItemID           int64   `json:"rm_item_id"`
	RMItemSKU          string  `json:"rm_item_sku"`
	RMItemName         string  `json:"rm_item_name"`
	UOM                string  `json:"uom"`
	SourceWarehouseID  *int64  `json:"source_warehouse_id,omitempty"`
	RequiredQty        float64 `json:"required_qty"`
	SuppliedQty        float64 `json:"supplied_qty"`
	ConsumedQty        float64 `json:"consumed_qty"`
	ReturnedQty        float64 `json:"returned_qty"`
	UnitCost           float64 `json:"unit_cost"`
}

type ERPSubcontractSuppliedItemInput struct {
	FGItemID          int64   `json:"fg_item_id"`
	RMItemID          int64   `json:"rm_item_id"`
	RMItemSKU         string  `json:"rm_item_sku"`
	RMItemName        string  `json:"rm_item_name"`
	UOM               string  `json:"uom"`
	SourceWarehouseID *int64  `json:"source_warehouse_id,omitempty"`
	RequiredQty       float64 `json:"required_qty"`
	UnitCost          float64 `json:"unit_cost"`
}

type ERPSubcontractOrder struct {
	ID                  int64                        `json:"id"`
	SCONo               string                       `json:"sco_no"`
	SupplierID          *int64                       `json:"supplier_id,omitempty"`
	SupplierName        string                       `json:"supplier_name"`
	PurchaseOrderID     *int64                       `json:"purchase_order_id,omitempty"`
	TradeOrderID        *int64                       `json:"trade_order_id,omitempty"`
	SourceWarehouseID   *int64                       `json:"source_warehouse_id,omitempty"`
	SupplierWarehouseID *int64                       `json:"supplier_warehouse_id,omitempty"`
	TargetWarehouseID   *int64                       `json:"target_warehouse_id,omitempty"`
	OrderDate           string                       `json:"order_date"`
	RequiredDate        *string                      `json:"required_date,omitempty"`
	TotalServiceCost    float64                      `json:"total_service_cost"`
	TotalRMCost         float64                      `json:"total_rm_cost"`
	AdditionalCost      float64                      `json:"additional_cost"`
	TotalCost           float64                      `json:"total_cost"`
	Status              string                       `json:"status"`
	Notes               string                       `json:"notes"`
	Items               []ERPSubcontractOrderItem    `json:"items"`
	SuppliedItems       []ERPSubcontractSuppliedItem `json:"supplied_items"`
	CostHidden          bool                         `json:"cost_hidden,omitempty"`
	CreatedBy           *int64                       `json:"created_by,omitempty"`
	CreatedAt           time.Time                    `json:"created_at"`
	UpdatedAt           time.Time                    `json:"updated_at"`
}

type ERPSubcontractOrderInput struct {
	SupplierID          *int64                            `json:"supplier_id,omitempty"`
	SupplierName        string                            `json:"supplier_name"`
	PurchaseOrderID     *int64                            `json:"purchase_order_id,omitempty"`
	TradeOrderID        *int64                            `json:"trade_order_id,omitempty"`
	SourceWarehouseID   *int64                            `json:"source_warehouse_id,omitempty"`
	SupplierWarehouseID *int64                            `json:"supplier_warehouse_id,omitempty"`
	TargetWarehouseID   *int64                            `json:"target_warehouse_id,omitempty"`
	OrderDate           string                            `json:"order_date"`
	RequiredDate        *string                           `json:"required_date,omitempty"`
	AdditionalCost      float64                           `json:"additional_cost"`
	Notes               string                            `json:"notes"`
	Items               []ERPSubcontractOrderItemInput    `json:"items" binding:"required,min=1"`
	SuppliedItems       []ERPSubcontractSuppliedItemInput `json:"supplied_items,omitempty"`
}

type SubcontractIssueItemInput struct {
	SuppliedItemID    int64   `json:"supplied_item_id"`
	RMItemID          int64   `json:"rm_item_id"`
	Qty               float64 `json:"qty"`
	SourceWarehouseID *int64  `json:"source_warehouse_id,omitempty"`
}

type SubcontractIssueMaterialsRequest struct {
	SourceWarehouseID   *int64                      `json:"source_warehouse_id,omitempty"`
	SupplierWarehouseID *int64                      `json:"supplier_warehouse_id,omitempty"`
	PostingAt           *time.Time                  `json:"posting_at,omitempty"`
	AllowNegative       bool                        `json:"allow_negative,omitempty"`
	Items               []SubcontractIssueItemInput `json:"items,omitempty"`
	Notes               string                      `json:"notes,omitempty"`
}

type ERPSubcontractReceiptItem struct {
	ID                     int64   `json:"id"`
	ReceiptID              int64   `json:"receipt_id"`
	SubcontractOrderItemID *int64  `json:"subcontract_order_item_id,omitempty"`
	ItemID                 int64   `json:"item_id"`
	ItemSKU                string  `json:"item_sku"`
	ItemName               string  `json:"item_name"`
	BOMID                  *int64  `json:"bom_id,omitempty"`
	ReceivedQty            float64 `json:"received_qty"`
	AcceptedQty            float64 `json:"accepted_qty"`
	RejectedQty            float64 `json:"rejected_qty"`
	ProcessLossQty         float64 `json:"process_loss_qty"`
	RMUnitCost             float64 `json:"rm_unit_cost"`
	ServiceUnitCost        float64 `json:"service_unit_cost"`
	AdditionalUnitCost     float64 `json:"additional_unit_cost"`
	TotalUnitCost          float64 `json:"total_unit_cost"`
	QCInspectionID         *int64  `json:"qc_inspection_id,omitempty"`
}

type ERPSubcontractReceiptItemInput struct {
	SubcontractOrderItemID *int64  `json:"subcontract_order_item_id,omitempty"`
	ItemID                 int64   `json:"item_id"`
	ItemSKU                string  `json:"item_sku"`
	ItemName               string  `json:"item_name"`
	BOMID                  *int64  `json:"bom_id,omitempty"`
	AcceptedQty            float64 `json:"accepted_qty"`
	RejectedQty            float64 `json:"rejected_qty"`
	ProcessLossQty         float64 `json:"process_loss_qty"`
	ServiceUnitCost        float64 `json:"service_unit_cost"`
	QCInspectionID         *int64  `json:"qc_inspection_id,omitempty"`
}

type ERPSubcontractReceipt struct {
	ID                  int64                       `json:"id"`
	ReceiptNo           string                      `json:"receipt_no"`
	SubcontractOrderID  int64                       `json:"subcontract_order_id"`
	SCONo               string                      `json:"sco_no,omitempty"`
	SupplierID          *int64                      `json:"supplier_id,omitempty"`
	SupplierName        string                      `json:"supplier_name"`
	SupplierWarehouseID *int64                      `json:"supplier_warehouse_id,omitempty"`
	TargetWarehouseID   *int64                      `json:"target_warehouse_id,omitempty"`
	RejectedWarehouseID *int64                      `json:"rejected_warehouse_id,omitempty"`
	PostingAt           time.Time                   `json:"posting_at"`
	AdditionalCost      float64                     `json:"additional_cost"`
	TotalRMCost         float64                     `json:"total_rm_cost"`
	TotalServiceCost    float64                     `json:"total_service_cost"`
	TotalFGValue        float64                     `json:"total_fg_value"`
	Status              string                      `json:"status"` // draft | submitted | cancelled
	Notes               string                      `json:"notes"`
	Items               []ERPSubcontractReceiptItem `json:"items"`
	CostHidden          bool                        `json:"cost_hidden,omitempty"`
	CreatedBy           *int64                      `json:"created_by,omitempty"`
	SubmittedAt         *time.Time                  `json:"submitted_at,omitempty"`
	CreatedAt           time.Time                   `json:"created_at"`
	UpdatedAt           time.Time                   `json:"updated_at"`
}

type ERPSubcontractReceiptInput struct {
	SubcontractOrderID  int64                            `json:"subcontract_order_id" binding:"required,gt=0"`
	SupplierWarehouseID *int64                           `json:"supplier_warehouse_id,omitempty"`
	TargetWarehouseID   *int64                           `json:"target_warehouse_id,omitempty"`
	RejectedWarehouseID *int64                           `json:"rejected_warehouse_id,omitempty"`
	PostingAt           *time.Time                       `json:"posting_at,omitempty"`
	AdditionalCost      float64                          `json:"additional_cost"`
	AllowNegative       bool                             `json:"allow_negative,omitempty"`
	AutoSubmit          bool                             `json:"auto_submit,omitempty"`
	Notes               string                           `json:"notes"`
	Items               []ERPSubcontractReceiptItemInput `json:"items" binding:"required,min=1"`
}

// ============================================================================
// Manufacturing Dashboard
// ============================================================================

type MfgWorkstationLoad struct {
	WorkstationID   int64   `json:"workstation_id"`
	WorkstationName string  `json:"workstation_name"`
	Status          string  `json:"status"`
	ActiveJobCards  int     `json:"active_job_cards"`
	LoggedHours     float64 `json:"logged_hours"`
	CapacityPerDay  float64 `json:"capacity_per_day"`
}

type ERPMfgDashboard struct {
	ActiveWorkOrders         int                  `json:"active_work_orders"`
	CompletedWorkOrdersMonth int                  `json:"completed_work_orders_month"`
	OnTimeCompletionPct      float64              `json:"on_time_completion_pct"`
	WIPValue                 float64              `json:"wip_value"`
	OpenSubcontractOrders    int                  `json:"open_subcontract_orders"`
	ActiveBOMs               int                  `json:"active_boms"`
	ActiveJobCards           int                  `json:"active_job_cards"`
	RecentWorkOrders         []ERPWorkOrder       `json:"recent_work_orders"`
	WorkstationLoads         []MfgWorkstationLoad `json:"workstation_loads"`
	CostVisible              bool                 `json:"cost_visible"`
}

// ============================================================================
// Quality Control: Templates, Inspections, Readings, NCR/CAPA, Dashboard
// ============================================================================

type ERPQCTemplateParam struct {
	ID          int64    `json:"id"`
	TemplateID  int64    `json:"template_id"`
	Seq         int      `json:"seq"`
	ParamName   string   `json:"param_name"`
	ParamType   string   `json:"param_type"` // numeric | pass_fail | text
	MinValue    *float64 `json:"min_value,omitempty"`
	MaxValue    *float64 `json:"max_value,omitempty"`
	TargetValue string   `json:"target_value"`
	Unit        string   `json:"unit"`
	IsCritical  bool     `json:"is_critical"`
	MethodNotes string   `json:"method_notes"`
}

type ERPQCTemplateParamInput struct {
	Seq         int      `json:"seq"`
	ParamName   string   `json:"param_name" binding:"required,max=120"`
	ParamType   string   `json:"param_type"` // numeric | pass_fail | text
	MinValue    *float64 `json:"min_value,omitempty"`
	MaxValue    *float64 `json:"max_value,omitempty"`
	TargetValue string   `json:"target_value"`
	Unit        string   `json:"unit"`
	IsCritical  bool     `json:"is_critical"`
	MethodNotes string   `json:"method_notes"`
}

type ERPQCTemplate struct {
	ID                int64                `json:"id"`
	Code              string               `json:"code"`
	Name              string               `json:"name"`
	InspectionType    string               `json:"inspection_type"` // iqc | ipqc | oqc | general
	DefaultSampleSize float64              `json:"default_sample_size"`
	Description       string               `json:"description"`
	Enabled           bool                 `json:"enabled"`
	Params            []ERPQCTemplateParam `json:"params"`
	CreatedBy         *int64               `json:"created_by,omitempty"`
	CreatedAt         time.Time            `json:"created_at"`
	UpdatedAt         time.Time            `json:"updated_at"`
}

type ERPQCTemplateInput struct {
	Code              string                    `json:"code" binding:"required,max=32"`
	Name              string                    `json:"name" binding:"required,max=160"`
	InspectionType    string                    `json:"inspection_type"`
	DefaultSampleSize float64                   `json:"default_sample_size"`
	Description       string                    `json:"description"`
	Enabled           *bool                     `json:"enabled,omitempty"`
	Params            []ERPQCTemplateParamInput `json:"params"`
}

type ERPQCReading struct {
	ID           int64    `json:"id"`
	InspectionID int64    `json:"inspection_id"`
	Seq          int      `json:"seq"`
	ParamName    string   `json:"param_name"`
	ParamType    string   `json:"param_type"` // numeric | pass_fail | text
	MinValue     *float64 `json:"min_value,omitempty"`
	MaxValue     *float64 `json:"max_value,omitempty"`
	TargetValue  string   `json:"target_value"`
	Unit         string   `json:"unit"`
	IsCritical   bool     `json:"is_critical"`
	Readings     []any    `json:"readings"`
	MeasuredAvg  *float64 `json:"measured_avg,omitempty"`
	MeasuredMin  *float64 `json:"measured_min,omitempty"`
	MeasuredMax  *float64 `json:"measured_max,omitempty"`
	Status       string   `json:"status"` // pending | accepted | rejected
	Remarks      string   `json:"remarks"`
}

type ERPQCReadingInput struct {
	Seq         int      `json:"seq"`
	ParamName   string   `json:"param_name" binding:"required,max=120"`
	ParamType   string   `json:"param_type"` // numeric | pass_fail | text
	MinValue    *float64 `json:"min_value,omitempty"`
	MaxValue    *float64 `json:"max_value,omitempty"`
	TargetValue string   `json:"target_value"`
	Unit        string   `json:"unit"`
	IsCritical  bool     `json:"is_critical"`
	Readings    []any    `json:"readings"`
	Status      string   `json:"status,omitempty"`
	Remarks     string   `json:"remarks"`
}

type ERPQCInspection struct {
	ID                 int64          `json:"id"`
	QCNo               string         `json:"qc_no"`
	InspectionType     string         `json:"inspection_type"` // iqc | ipqc | oqc
	SourceType         string         `json:"source_type"`     // purchase_receipt | work_order | job_card | delivery_note | trade_order | subcontract_receipt | manual
	SourceID           *int64         `json:"source_id,omitempty"`
	SourceNo           string         `json:"source_no"`
	ItemID             int64          `json:"item_id"`
	ItemSKU            string         `json:"item_sku"`
	ItemName           string         `json:"item_name"`
	SupplierID         *int64         `json:"supplier_id,omitempty"`
	SupplierName       string         `json:"supplier_name"`
	CustomerID         *int64         `json:"customer_id,omitempty"`
	CustomerName       string         `json:"customer_name"`
	BatchNo            string         `json:"batch_no"`
	InspectedQty       float64        `json:"inspected_qty"`
	SampleSize         float64        `json:"sample_size"`
	PassedQty          float64        `json:"passed_qty"`
	FailedQty          float64        `json:"failed_qty"`
	TemplateID         *int64         `json:"template_id,omitempty"`
	TemplateName       string         `json:"template_name,omitempty"`
	InspectorID        *int64         `json:"inspector_id,omitempty"`
	InspectorName      string         `json:"inspector_name,omitempty"`
	InspectedAt        *time.Time     `json:"inspected_at,omitempty"`
	DocStatus          string         `json:"doc_status"` // draft | submitted | cancelled
	Result             string         `json:"result"`     // pending | accepted | rejected | conditional
	ManualOverride     bool           `json:"manual_override"`
	Remarks            string         `json:"remarks"`
	PhotoAttachmentIDs []int64        `json:"photo_attachment_ids"`
	PhotoURLs          []string       `json:"photo_urls"`
	CustomFields       map[string]any `json:"custom_fields"`
	Readings           []ERPQCReading `json:"readings"`
	CreatedBy          *int64         `json:"created_by,omitempty"`
	SubmittedAt        *time.Time     `json:"submitted_at,omitempty"`
	CreatedAt          time.Time      `json:"created_at"`
	UpdatedAt          time.Time      `json:"updated_at"`
}

type ERPQCInspectionInput struct {
	InspectionType     string              `json:"inspection_type"`
	SourceType         string              `json:"source_type"`
	SourceID           *int64              `json:"source_id,omitempty"`
	SourceNo           string              `json:"source_no"`
	ItemID             int64               `json:"item_id"`
	ItemSKU            string              `json:"item_sku"`
	ItemName           string              `json:"item_name"`
	SupplierID         *int64              `json:"supplier_id,omitempty"`
	SupplierName       string              `json:"supplier_name"`
	CustomerID         *int64              `json:"customer_id,omitempty"`
	CustomerName       string              `json:"customer_name"`
	BatchNo            string              `json:"batch_no"`
	InspectedQty       float64             `json:"inspected_qty"`
	SampleSize         float64             `json:"sample_size"`
	PassedQty          float64             `json:"passed_qty"`
	FailedQty          float64             `json:"failed_qty"`
	TemplateID         *int64              `json:"template_id,omitempty"`
	InspectorID        *int64              `json:"inspector_id,omitempty"`
	InspectedAt        *time.Time          `json:"inspected_at,omitempty"`
	ManualOverride     bool                `json:"manual_override"`
	Result             string              `json:"result,omitempty"`
	Remarks            string              `json:"remarks"`
	PhotoAttachmentIDs []int64             `json:"photo_attachment_ids,omitempty"`
	CustomFields       map[string]any      `json:"custom_fields,omitempty"`
	Readings           []ERPQCReadingInput `json:"readings,omitempty"`
}

type ERPQCInspectionFilter struct {
	Search         string
	InspectionType string
	SourceType     string
	SourceID       int64
	DocStatus      string
	Result         string
	SupplierID     int64
}

type QCSubmitInspectionRequest struct {
	ManualOverride bool                `json:"manual_override,omitempty"`
	OverrideResult string              `json:"override_result,omitempty"` // accepted | rejected | conditional
	PassedQty      *float64            `json:"passed_qty,omitempty"`
	FailedQty      *float64            `json:"failed_qty,omitempty"`
	Remarks        string              `json:"remarks,omitempty"`
	Readings       []ERPQCReadingInput `json:"readings,omitempty"`
}

type ERPQCNCR struct {
	ID                 int64      `json:"id"`
	NCRNo              string     `json:"ncr_no"`
	QCInspectionID     *int64     `json:"qc_inspection_id,omitempty"`
	QCNo               string     `json:"qc_no,omitempty"`
	SourceType         string     `json:"source_type"`
	SourceID           *int64     `json:"source_id,omitempty"`
	SourceNo           string     `json:"source_no"`
	ItemID             int64      `json:"item_id"`
	ItemSKU            string     `json:"item_sku"`
	ItemName           string     `json:"item_name"`
	SupplierID         *int64     `json:"supplier_id,omitempty"`
	SupplierName       string     `json:"supplier_name"`
	CustomerID         *int64     `json:"customer_id,omitempty"`
	Severity           string     `json:"severity"`    // minor | major | critical
	DefectCategory     string     `json:"defect_category"`
	DefectDescription  string     `json:"defect_description"`
	DefectQty          float64    `json:"defect_qty"`
	Disposition        string     `json:"disposition"` // pending | rework | scrap | return_to_supplier | use_as_is
	RootCause          string     `json:"root_cause"`
	CorrectiveAction   string     `json:"corrective_action"`
	PreventiveAction   string     `json:"preventive_action"`
	OwnerID            *int64     `json:"owner_id,omitempty"`
	OwnerName          string     `json:"owner_name,omitempty"`
	DueDate            *string    `json:"due_date,omitempty"`
	PhotoAttachmentIDs []int64    `json:"photo_attachment_ids"`
	PhotoURLs          []string   `json:"photo_urls"`
	Status             string     `json:"status"` // open | in_progress | verified | closed | cancelled
	ClosedBy           *int64     `json:"closed_by,omitempty"`
	ClosedAt           *time.Time `json:"closed_at,omitempty"`
	CreatedBy          *int64     `json:"created_by,omitempty"`
	CreatedAt          time.Time  `json:"created_at"`
	UpdatedAt          time.Time  `json:"updated_at"`
}

type ERPQCNCRInput struct {
	QCInspectionID     *int64   `json:"qc_inspection_id,omitempty"`
	SourceType         string   `json:"source_type"`
	SourceID           *int64   `json:"source_id,omitempty"`
	SourceNo           string   `json:"source_no"`
	ItemID             int64    `json:"item_id"`
	ItemSKU            string   `json:"item_sku"`
	ItemName           string   `json:"item_name"`
	SupplierID         *int64   `json:"supplier_id,omitempty"`
	SupplierName       string   `json:"supplier_name"`
	CustomerID         *int64   `json:"customer_id,omitempty"`
	Severity           string   `json:"severity"`
	DefectCategory     string   `json:"defect_category"`
	DefectDescription  string   `json:"defect_description"`
	DefectQty          float64  `json:"defect_qty"`
	Disposition        string   `json:"disposition"`
	RootCause          string   `json:"root_cause"`
	CorrectiveAction   string   `json:"corrective_action"`
	PreventiveAction   string   `json:"preventive_action"`
	OwnerID            *int64   `json:"owner_id,omitempty"`
	DueDate            *string  `json:"due_date,omitempty"`
	PhotoAttachmentIDs []int64  `json:"photo_attachment_ids,omitempty"`
	Status             string   `json:"status,omitempty"`
}

type ERPQCNCRFilter struct {
	Search      string
	Status      string
	Severity    string
	Disposition string
	SupplierID  int64
}

type QCNCRCloseRequest struct {
	Disposition      string `json:"disposition" binding:"required"`
	RootCause        string `json:"root_cause" binding:"required"`
	CorrectiveAction string `json:"corrective_action" binding:"required"`
	PreventiveAction string `json:"preventive_action"`
}

type QCSupplierDefectStat struct {
	SupplierID         int64   `json:"supplier_id"`
	SupplierName       string  `json:"supplier_name"`
	TotalInspections   int     `json:"total_inspections"`
	RejectedCount      int     `json:"rejected_count"`
	NCRCount           int     `json:"ncr_count"`
	TotalDefectQty     float64 `json:"total_defect_qty"`
	PassRatePct        float64 `json:"pass_rate_pct"`
}

type QCDefectCategoryStat struct {
	Category string  `json:"category"`
	Count    int     `json:"count"`
	TotalQty float64 `json:"total_qty"`
}

type ERPQCDashboard struct {
	FPYPct                 float64                `json:"fpy_pct"`
	InspectionPassRatePct  float64                `json:"inspection_pass_rate_pct"`
	IQCPassRatePct         float64                `json:"iqc_pass_rate_pct"`
	IPQCPassRatePct        float64                `json:"ipqc_pass_rate_pct"`
	OQCPassRatePct         float64                `json:"oqc_pass_rate_pct"`
	TotalInspections       int                    `json:"total_inspections"`
	AcceptedInspections    int                    `json:"accepted_inspections"`
	RejectedInspections    int                    `json:"rejected_inspections"`
	OpenNCRs               int                    `json:"open_ncrs"`
	ClosedNCRs             int                    `json:"closed_ncrs"`
	CAPAOnTimeClosePct     float64                `json:"capa_on_time_close_pct"`
	TopDefectSuppliers     []QCSupplierDefectStat `json:"top_defect_suppliers"`
	DefectCategories       []QCDefectCategoryStat `json:"defect_categories"`
	RecentInspections      []ERPQCInspection      `json:"recent_inspections"`
}
