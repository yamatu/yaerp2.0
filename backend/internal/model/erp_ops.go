package model

import "time"

// ============================================================================
// 1. Projects, WBS Tasks, Activity Types & Timesheets
// ============================================================================

type ERPProject struct {
	ID              int64          `json:"id"`
	ProjectNo       string         `json:"project_no"`
	Name            string         `json:"name"`
	ProjectType     string         `json:"project_type"`
	Status          string         `json:"status"`
	Priority        string         `json:"priority"`
	CustomerID      *int64         `json:"customer_id,omitempty"`
	CustomerName    string         `json:"customer_name,omitempty"`
	TradeOrderID    *int64         `json:"trade_order_id,omitempty"`
	TradeOrderNo    string         `json:"trade_order_no,omitempty"`
	ManagerID       *int64         `json:"manager_id,omitempty"`
	ManagerName     string         `json:"manager_name,omitempty"`
	DepartmentID    *int64         `json:"department_id,omitempty"`
	DepartmentName  string         `json:"department_name,omitempty"`
	CostCenterID    *int64         `json:"cost_center_id,omitempty"`
	StartDate       string         `json:"start_date,omitempty"`
	EndDate         string         `json:"end_date,omitempty"`
	ActualStartDate string         `json:"actual_start_date,omitempty"`
	ActualEndDate   string         `json:"actual_end_date,omitempty"`
	ProgressMethod  string         `json:"progress_method"`
	ProgressPct     float64        `json:"progress_pct"`
	ContractAmount  float64        `json:"contract_amount"`
	EstimatedCost   float64        `json:"estimated_cost"`
	BilledAmount    float64        `json:"billed_amount"`
	Currency        string         `json:"currency"`
	MemberIDs       []int64        `json:"member_ids"`
	CustomFields    map[string]any `json:"custom_fields"`
	Notes           string         `json:"notes"`
	TaskCount       int            `json:"task_count,omitempty"`
	CompletedTasks  int            `json:"completed_tasks,omitempty"`
	TotalHours      float64        `json:"total_hours,omitempty"`
	CreatedBy       *int64         `json:"created_by,omitempty"`
	CreatedAt       time.Time      `json:"created_at"`
	UpdatedAt       time.Time      `json:"updated_at"`
}

type ERPProjectInput struct {
	ProjectNo       string         `json:"project_no"`
	Name            string         `json:"name" binding:"required,max=200"`
	ProjectType     string         `json:"project_type"`
	Status          string         `json:"status"`
	Priority        string         `json:"priority"`
	CustomerID      *int64         `json:"customer_id,omitempty"`
	TradeOrderID    *int64         `json:"trade_order_id,omitempty"`
	ManagerID       *int64         `json:"manager_id,omitempty"`
	DepartmentID    *int64         `json:"department_id,omitempty"`
	CostCenterID    *int64         `json:"cost_center_id,omitempty"`
	StartDate       string         `json:"start_date"`
	EndDate         string         `json:"end_date"`
	ActualStartDate string         `json:"actual_start_date"`
	ActualEndDate   string         `json:"actual_end_date"`
	ProgressMethod  string         `json:"progress_method"`
	ProgressPct     *float64       `json:"progress_pct,omitempty"`
	ContractAmount  float64        `json:"contract_amount"`
	EstimatedCost   float64        `json:"estimated_cost"`
	Currency        string         `json:"currency"`
	MemberIDs       []int64        `json:"member_ids"`
	CustomFields    map[string]any `json:"custom_fields"`
	Notes           string         `json:"notes"`
}

type ERPProjectFilter struct {
	Search     string
	Status     string
	Priority   string
	ManagerID  int64
	CustomerID int64
	Page       int
	Size       int
}

type ERPProjectTask struct {
	ID             int64            `json:"id"`
	ProjectID      int64            `json:"project_id"`
	ProjectNo      string           `json:"project_no,omitempty"`
	ProjectName    string           `json:"project_name,omitempty"`
	ParentID       *int64           `json:"parent_id,omitempty"`
	Title          string           `json:"title"`
	TaskType       string           `json:"task_type"`
	Status         string           `json:"status"`
	Priority       string           `json:"priority"`
	AssigneeID     *int64           `json:"assignee_id,omitempty"`
	AssigneeName   string           `json:"assignee_name,omitempty"`
	IsGroup        bool             `json:"is_group"`
	IsMilestone    bool             `json:"is_milestone"`
	Weight         float64          `json:"weight"`
	ProgressPct    float64          `json:"progress_pct"`
	StartDate      string           `json:"start_date,omitempty"`
	DueDate        string           `json:"due_date,omitempty"`
	CompletedAt    *time.Time       `json:"completed_at,omitempty"`
	EstimatedHours float64          `json:"estimated_hours"`
	ActualHours    float64          `json:"actual_hours"`
	DependsOnIDs   []int64          `json:"depends_on_ids"`
	SortOrder      int              `json:"sort_order"`
	Description    string           `json:"description"`
	Children       []ERPProjectTask `json:"children,omitempty"`
	CreatedBy      *int64           `json:"created_by,omitempty"`
	CreatedAt      time.Time        `json:"created_at"`
	UpdatedAt      time.Time        `json:"updated_at"`
}

type ERPProjectTaskInput struct {
	ProjectID      int64   `json:"project_id"`
	ParentID       *int64  `json:"parent_id,omitempty"`
	Title          string  `json:"title" binding:"required,max=240"`
	TaskType       string  `json:"task_type"`
	Status         string  `json:"status"`
	Priority       string  `json:"priority"`
	AssigneeID     *int64  `json:"assignee_id,omitempty"`
	IsGroup        bool    `json:"is_group"`
	IsMilestone    bool    `json:"is_milestone"`
	Weight         *float64 `json:"weight,omitempty"`
	ProgressPct    float64 `json:"progress_pct"`
	StartDate      string  `json:"start_date"`
	DueDate        string  `json:"due_date"`
	EstimatedHours float64 `json:"estimated_hours"`
	DependsOnIDs   []int64 `json:"depends_on_ids"`
	SortOrder      int     `json:"sort_order"`
	Description    string  `json:"description"`
}

type ERPActivityType struct {
	ID                 int64     `json:"id"`
	Code               string    `json:"code"`
	Name               string    `json:"name"`
	DefaultCostingRate float64   `json:"default_costing_rate"`
	DefaultBillingRate float64   `json:"default_billing_rate"`
	Description        string    `json:"description"`
	Enabled            bool      `json:"enabled"`
	CreatedAt          time.Time `json:"created_at"`
	UpdatedAt          time.Time `json:"updated_at"`
}

type ERPActivityTypeInput struct {
	Code               string  `json:"code" binding:"required,max=32"`
	Name               string  `json:"name" binding:"required,max=120"`
	DefaultCostingRate float64 `json:"default_costing_rate"`
	DefaultBillingRate float64 `json:"default_billing_rate"`
	Description        string  `json:"description"`
	Enabled            *bool   `json:"enabled,omitempty"`
}

type ERPTimesheet struct {
	ID               int64      `json:"id"`
	TimesheetNo      string     `json:"timesheet_no"`
	EmployeeUserID   int64      `json:"employee_user_id"`
	EmployeeName     string     `json:"employee_name,omitempty"`
	ProjectID        int64      `json:"project_id"`
	ProjectNo        string     `json:"project_no,omitempty"`
	ProjectName      string     `json:"project_name,omitempty"`
	TaskID           *int64     `json:"task_id,omitempty"`
	TaskTitle        string     `json:"task_title,omitempty"`
	ActivityTypeID   *int64     `json:"activity_type_id,omitempty"`
	ActivityTypeName string     `json:"activity_type_name,omitempty"`
	WorkDate         string     `json:"work_date"`
	Hours            float64    `json:"hours"`
	IsBillable       bool       `json:"is_billable"`
	CostingRate      float64    `json:"costing_rate"`
	CostingAmount    float64    `json:"costing_amount"`
	BillingRate      float64    `json:"billing_rate"`
	BillingAmount    float64    `json:"billing_amount"`
	Status           string     `json:"status"`
	BilledInvoiceID  *int64     `json:"billed_invoice_id,omitempty"`
	BilledAt         *time.Time `json:"billed_at,omitempty"`
	Notes            string     `json:"notes"`
	CreatedBy        *int64     `json:"created_by,omitempty"`
	SubmittedAt      *time.Time `json:"submitted_at,omitempty"`
	CreatedAt        time.Time  `json:"created_at"`
	UpdatedAt        time.Time  `json:"updated_at"`
}

type ERPTimesheetInput struct {
	EmployeeUserID int64    `json:"employee_user_id"`
	ProjectID      int64    `json:"project_id" binding:"required,gt=0"`
	TaskID         *int64   `json:"task_id,omitempty"`
	ActivityTypeID *int64   `json:"activity_type_id,omitempty"`
	WorkDate       string   `json:"work_date"`
	Hours          float64  `json:"hours" binding:"required,gt=0"`
	IsBillable     *bool    `json:"is_billable,omitempty"`
	CostingRate    *float64 `json:"costing_rate,omitempty"`
	BillingRate    *float64 `json:"billing_rate,omitempty"`
	Notes          string   `json:"notes"`
}

type ERPTimesheetBillInput struct {
	BilledInvoiceID *int64   `json:"billed_invoice_id,omitempty"`
	BillingAmount   *float64 `json:"billing_amount,omitempty"`
	Notes           string   `json:"notes"`
}

type ERPTimesheetFilter struct {
	ProjectID      int64
	TaskID         int64
	EmployeeUserID int64
	Status         string
	DateFrom       string
	DateTo         string
	Page           int
	Size           int
}

type ERPProjectActivityBreakdown struct {
	ActivityTypeID   int64   `json:"activity_type_id"`
	ActivityTypeName string  `json:"activity_type_name"`
	Hours            float64 `json:"hours"`
	CostingAmount    float64 `json:"costing_amount"`
	BillingAmount    float64 `json:"billing_amount"`
}

type ERPProjectProfitability struct {
	ProjectID             int64                         `json:"project_id"`
	ProjectNo             string                        `json:"project_no"`
	ProjectName           string                        `json:"project_name"`
	Currency              string                        `json:"currency"`
	ContractAmount        float64                       `json:"contract_amount"`
	EstimatedCost         float64                       `json:"estimated_cost"`
	ARInvoicedAmount      float64                       `json:"ar_invoiced_amount"`
	ARPaidAmount          float64                       `json:"ar_paid_amount"`
	TimesheetBilledAmount float64                       `json:"timesheet_billed_amount"`
	TimesheetBillableAmt  float64                       `json:"timesheet_billable_amount"`
	BilledRevenue         float64                       `json:"billed_revenue"`
	TotalLoggedHours      float64                       `json:"total_logged_hours"`
	TimesheetCostAmount   float64                       `json:"timesheet_cost_amount"`
	APCostAmount          float64                       `json:"ap_cost_amount"`
	ExpenseCostAmount     float64                       `json:"expense_cost_amount"`
	MaterialCostAmount    float64                       `json:"material_cost_amount"`
	TotalActualCost       float64                       `json:"total_actual_cost"`
	GrossProfit           float64                       `json:"gross_profit"`
	GrossMarginPct        float64                       `json:"gross_margin_pct"`
	BudgetVariance        float64                       `json:"budget_variance"`
	BudgetUtilizationPct  float64                       `json:"budget_utilization_pct"`
	ActivityBreakdown     []ERPProjectActivityBreakdown `json:"activity_breakdown"`
}

type ERPProjectDashboard struct {
	TotalProjects       int64   `json:"total_projects"`
	ActiveProjects      int64   `json:"active_projects"`
	CompletedProjects   int64   `json:"completed_projects"`
	OnHoldProjects      int64   `json:"on_hold_projects"`
	OverdueTasks        int64   `json:"overdue_tasks"`
	TotalContractAmount float64 `json:"total_contract_amount"`
	TotalBilledAmount   float64 `json:"total_billed_amount"`
	MonthLoggedHours    float64 `json:"month_logged_hours"`
	UnbilledHours       float64 `json:"unbilled_hours"`
	AvgProgressPct      float64 `json:"avg_progress_pct"`
}

// ============================================================================
// 2. Support SLA, Tickets, Warranty/RMA & Maintenance Schedules
// ============================================================================

type ERPSupportSLA struct {
	ID                int64     `json:"id"`
	Code              string    `json:"code"`
	Name              string    `json:"name"`
	Priority          string    `json:"priority"`
	ResponseMinutes   int       `json:"response_minutes"`
	ResolutionMinutes int       `json:"resolution_minutes"`
	WorkingHoursOnly  bool      `json:"working_hours_only"`
	WorkStartHour     int       `json:"work_start_hour"`
	WorkEndHour       int       `json:"work_end_hour"`
	WorkDays          []int     `json:"work_days"`
	IsDefault         bool      `json:"is_default"`
	Enabled           bool      `json:"enabled"`
	Description       string    `json:"description"`
	CreatedAt         time.Time `json:"created_at"`
	UpdatedAt         time.Time `json:"updated_at"`
}

type ERPSupportSLAInput struct {
	Code              string `json:"code" binding:"required,max=32"`
	Name              string `json:"name" binding:"required,max=120"`
	Priority          string `json:"priority" binding:"required"`
	ResponseMinutes   int    `json:"response_minutes" binding:"required,gt=0"`
	ResolutionMinutes int    `json:"resolution_minutes" binding:"required,gt=0"`
	WorkingHoursOnly  *bool  `json:"working_hours_only,omitempty"`
	WorkStartHour     *int   `json:"work_start_hour,omitempty"`
	WorkEndHour       *int   `json:"work_end_hour,omitempty"`
	WorkDays          []int  `json:"work_days"`
	IsDefault         bool   `json:"is_default"`
	Enabled           *bool  `json:"enabled,omitempty"`
	Description       string `json:"description"`
}

type ERPSupportTicket struct {
	ID                  int64          `json:"id"`
	TicketNo            string         `json:"ticket_no"`
	Subject             string         `json:"subject"`
	Category            string         `json:"category"`
	Priority            string         `json:"priority"`
	Status              string         `json:"status"`
	CustomerID          *int64         `json:"customer_id,omitempty"`
	CustomerName        string         `json:"customer_name,omitempty"`
	TradeOrderID        *int64         `json:"trade_order_id,omitempty"`
	TradeOrderNo        string         `json:"trade_order_no,omitempty"`
	ProjectID           *int64         `json:"project_id,omitempty"`
	ProjectName         string         `json:"project_name,omitempty"`
	SLAID               *int64         `json:"sla_id,omitempty"`
	SLAName             string         `json:"sla_name,omitempty"`
	AssigneeID          *int64         `json:"assignee_id,omitempty"`
	AssigneeName        string         `json:"assignee_name,omitempty"`
	ReporterName        string         `json:"reporter_name"`
	ReporterContact     string         `json:"reporter_contact"`
	ResponseDueAt       *time.Time     `json:"response_due_at,omitempty"`
	FirstRespondedAt    *time.Time     `json:"first_responded_at,omitempty"`
	ResolutionDueAt     *time.Time     `json:"resolution_due_at,omitempty"`
	ResolvedAt          *time.Time     `json:"resolved_at,omitempty"`
	ClosedAt            *time.Time     `json:"closed_at,omitempty"`
	HoldStartedAt       *time.Time     `json:"hold_started_at,omitempty"`
	TotalHoldSeconds    int64          `json:"total_hold_seconds"`
	SLAStatus           string         `json:"sla_status"`
	SLARemainingSeconds int64          `json:"sla_remaining_seconds"`
	Description         string         `json:"description"`
	ResolutionNotes     string         `json:"resolution_notes"`
	Attachments         []int64        `json:"attachments"`
	CustomFields        map[string]any `json:"custom_fields"`
	CreatedBy           *int64         `json:"created_by,omitempty"`
	CreatedAt           time.Time      `json:"created_at"`
	UpdatedAt           time.Time      `json:"updated_at"`
}

type ERPSupportTicketInput struct {
	Subject         string         `json:"subject" binding:"required,max=240"`
	Category        string         `json:"category"`
	Priority        string         `json:"priority"`
	CustomerID      *int64         `json:"customer_id,omitempty"`
	TradeOrderID    *int64         `json:"trade_order_id,omitempty"`
	ProjectID       *int64         `json:"project_id,omitempty"`
	SLAID           *int64         `json:"sla_id,omitempty"`
	AssigneeID      *int64         `json:"assignee_id,omitempty"`
	ReporterName    string         `json:"reporter_name"`
	ReporterContact string         `json:"reporter_contact"`
	Description     string         `json:"description"`
	ResolutionNotes string         `json:"resolution_notes"`
	Attachments     []int64        `json:"attachments"`
	CustomFields    map[string]any `json:"custom_fields"`
}

type ERPSupportTicketStatusInput struct {
	Status          string `json:"status" binding:"required"`
	ResolutionNotes string `json:"resolution_notes"`
	Comment         string `json:"comment"`
}

type ERPSupportTicketFilter struct {
	Search       string
	Status       string
	Priority     string
	Category     string
	SLAStatus    string
	CustomerID   int64
	TradeOrderID int64
	AssigneeID   int64
	Page         int
	Size         int
}

type ERPWarrantyRMA struct {
	ID                   int64      `json:"id"`
	RMANo                string     `json:"rma_no"`
	TicketID             *int64     `json:"ticket_id,omitempty"`
	TicketNo             string     `json:"ticket_no,omitempty"`
	CustomerID           *int64     `json:"customer_id,omitempty"`
	CustomerName         string     `json:"customer_name,omitempty"`
	TradeOrderID         *int64     `json:"trade_order_id,omitempty"`
	TradeOrderNo         string     `json:"trade_order_no,omitempty"`
	ItemID               *int64     `json:"item_id,omitempty"`
	WarehouseID          *int64     `json:"warehouse_id,omitempty"`
	ItemSKU              string     `json:"item_sku"`
	ItemName             string     `json:"item_name"`
	SerialOrBatchNo      string     `json:"serial_or_batch_no"`
	Qty                  float64    `json:"qty"`
	WarrantyStatus       string     `json:"warranty_status"`
	WarrantyExpiry       string     `json:"warranty_expiry,omitempty"`
	RMAType              string     `json:"rma_type"`
	ReturnTrackingNo     string     `json:"return_tracking_no"`
	Status               string     `json:"status"`
	Currency             string     `json:"currency"`
	CreditAmount         float64    `json:"credit_amount"`
	UnitCost             float64    `json:"unit_cost"`
	LinkedCreditEntryID  *int64     `json:"linked_credit_entry_id,omitempty"`
	LinkedARCreditNoteID *int64     `json:"linked_ar_credit_note_id,omitempty"`
	LinkedStockEntryID   *int64     `json:"linked_stock_entry_id,omitempty"`
	LinkedStockLedgerID  *int64     `json:"linked_stock_ledger_id,omitempty"`
	FaultDescription     string     `json:"fault_description"`
	ResolutionNotes      string     `json:"resolution_notes"`
	ResolvedBy           *int64     `json:"resolved_by,omitempty"`
	ResolvedByName       string     `json:"resolved_by_name,omitempty"`
	ResolvedAt           *time.Time `json:"resolved_at,omitempty"`
	CreatedBy            *int64     `json:"created_by,omitempty"`
	CreatedAt            time.Time  `json:"created_at"`
	UpdatedAt            time.Time  `json:"updated_at"`
}

type ERPWarrantyRMAInput struct {
	TicketID         *int64  `json:"ticket_id,omitempty"`
	CustomerID       *int64  `json:"customer_id,omitempty"`
	TradeOrderID     *int64  `json:"trade_order_id,omitempty"`
	ItemID           *int64  `json:"item_id,omitempty"`
	WarehouseID      *int64  `json:"warehouse_id,omitempty"`
	ItemSKU          string  `json:"item_sku"`
	ItemName         string  `json:"item_name" binding:"required,max=240"`
	SerialOrBatchNo  string  `json:"serial_or_batch_no"`
	Qty              float64 `json:"qty"`
	WarrantyStatus   string  `json:"warranty_status"`
	WarrantyExpiry   string  `json:"warranty_expiry"`
	RMAType          string  `json:"rma_type"`
	ReturnTrackingNo string  `json:"return_tracking_no"`
	Status           string  `json:"status"`
	Currency         string  `json:"currency"`
	CreditAmount     float64 `json:"credit_amount"`
	UnitCost         float64 `json:"unit_cost"`
	FaultDescription string  `json:"fault_description"`
	ResolutionNotes  string  `json:"resolution_notes"`
}

type ERPRMAResolveInput struct {
	RMAType           string  `json:"rma_type"` // replacement | repair | refund | credit
	Currency          string  `json:"currency"`
	CreditAmount      float64 `json:"credit_amount"`
	CreateCreditEntry bool    `json:"create_credit_entry"`
	CreateWMSReturn   bool    `json:"create_wms_return"`
	ItemID            *int64  `json:"item_id,omitempty"`
	WarehouseID       *int64  `json:"warehouse_id,omitempty"`
	UnitCost          float64 `json:"unit_cost"`
	ResolutionNotes   string  `json:"resolution_notes"`
}

type ERPRMAFilter struct {
	Search       string
	Status       string
	RMAType      string
	CustomerID   int64
	TradeOrderID int64
	Page         int
	Size         int
}

type ERPMaintenanceVisitLog struct {
	VisitDate   string `json:"visit_date"`
	CompletedBy int64  `json:"completed_by"`
	ActorName   string `json:"actor_name,omitempty"`
	Result      string `json:"result"`
	Notes       string `json:"notes"`
}

type ERPMaintenanceSchedule struct {
	ID            int64                    `json:"id"`
	ScheduleNo    string                   `json:"schedule_no"`
	Title         string                   `json:"title"`
	CustomerID    *int64                   `json:"customer_id,omitempty"`
	CustomerName  string                   `json:"customer_name,omitempty"`
	TradeOrderID  *int64                   `json:"trade_order_id,omitempty"`
	TradeOrderNo  string                   `json:"trade_order_no,omitempty"`
	ProjectID     *int64                   `json:"project_id,omitempty"`
	ProjectName   string                   `json:"project_name,omitempty"`
	ItemSKU       string                   `json:"item_sku"`
	ItemName      string                   `json:"item_name"`
	SerialNo      string                   `json:"serial_no"`
	Frequency     string                   `json:"frequency"`
	IntervalDays  int                      `json:"interval_days"`
	StartDate     string                   `json:"start_date"`
	EndDate       string                   `json:"end_date,omitempty"`
	NextVisitDate string                   `json:"next_visit_date,omitempty"`
	LastVisitDate string                   `json:"last_visit_date,omitempty"`
	AssigneeID    *int64                   `json:"assignee_id,omitempty"`
	AssigneeName  string                   `json:"assignee_name,omitempty"`
	Status        string                   `json:"status"`
	VisitLogs     []ERPMaintenanceVisitLog `json:"visit_logs"`
	Notes         string                   `json:"notes"`
	CreatedBy     *int64                   `json:"created_by,omitempty"`
	CreatedAt     time.Time                `json:"created_at"`
	UpdatedAt     time.Time                `json:"updated_at"`
}

type ERPMaintenanceScheduleInput struct {
	Title         string `json:"title" binding:"required,max=200"`
	CustomerID    *int64 `json:"customer_id,omitempty"`
	TradeOrderID  *int64 `json:"trade_order_id,omitempty"`
	ProjectID     *int64 `json:"project_id,omitempty"`
	ItemSKU       string `json:"item_sku"`
	ItemName      string `json:"item_name"`
	SerialNo      string `json:"serial_no"`
	Frequency     string `json:"frequency"`
	IntervalDays  int    `json:"interval_days"`
	StartDate     string `json:"start_date"`
	EndDate       string `json:"end_date"`
	NextVisitDate string `json:"next_visit_date"`
	AssigneeID    *int64 `json:"assignee_id,omitempty"`
	Status        string `json:"status"`
	Notes         string `json:"notes"`
}

type ERPMaintenanceCompleteVisitInput struct {
	VisitDate string `json:"visit_date"`
	Result    string `json:"result"`
	Notes     string `json:"notes"`
}

type ERPSupportDashboard struct {
	OpenTickets         int64   `json:"open_tickets"`
	InProgressTickets   int64   `json:"in_progress_tickets"`
	OnHoldTickets       int64   `json:"on_hold_tickets"`
	ResolvedTickets     int64   `json:"resolved_tickets"`
	BreachedTickets     int64   `json:"breached_tickets"`
	SLACompliancePct    float64 `json:"sla_compliance_pct"`
	ActiveRMAs          int64   `json:"active_rmas"`
	ResolvedRMAs        int64   `json:"resolved_rmas"`
	UpcomingMaintenance int64   `json:"upcoming_maintenance"`
}

// ============================================================================
// 3. HR: Designations, Employees, Leave & Attendance
// ============================================================================

type ERPHRDesignation struct {
	ID          int64     `json:"id"`
	Code        string    `json:"code"`
	Name        string    `json:"name"`
	Level       int       `json:"level"`
	Description string    `json:"description"`
	Enabled     bool      `json:"enabled"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

type ERPHRDesignationInput struct {
	Code        string `json:"code" binding:"required,max=32"`
	Name        string `json:"name" binding:"required,max=120"`
	Level       int    `json:"level"`
	Description string `json:"description"`
	Enabled     *bool  `json:"enabled,omitempty"`
}

type ERPHREmployee struct {
	ID                int64          `json:"id"`
	EmployeeNo        string         `json:"employee_no"`
	UserID            *int64         `json:"user_id,omitempty"`
	Username          string         `json:"username,omitempty"`
	FullName          string         `json:"full_name"`
	Gender            string         `json:"gender"`
	Phone             string         `json:"phone"`
	WorkEmail         string         `json:"work_email"`
	DepartmentID      *int64         `json:"department_id,omitempty"`
	DepartmentName    string         `json:"department_name,omitempty"`
	DesignationID     *int64         `json:"designation_id,omitempty"`
	DesignationName   string         `json:"designation_name,omitempty"`
	ReportsToID       *int64         `json:"reports_to_id,omitempty"`
	ReportsToName     string         `json:"reports_to_name,omitempty"`
	EmploymentType    string         `json:"employment_type"`
	Status            string         `json:"status"`
	JoinDate          string         `json:"join_date,omitempty"`
	ConfirmationDate  string         `json:"confirmation_date,omitempty"`
	ContractEndDate   string         `json:"contract_end_date,omitempty"`
	ResignDate        string         `json:"resign_date,omitempty"`
	BankName          string         `json:"bank_name"`
	BankAccountNo     string         `json:"bank_account_no"`
	EmergencyContact  string         `json:"emergency_contact"`
	EmergencyPhone    string         `json:"emergency_phone"`
	BaseSalaryMonthly *float64       `json:"base_salary_monthly,omitempty"`
	SalaryRedacted    bool           `json:"salary_redacted"`
	Currency          string         `json:"currency"`
	CustomFields      map[string]any `json:"custom_fields"`
	Notes             string         `json:"notes"`
	CreatedBy         *int64         `json:"created_by,omitempty"`
	CreatedAt         time.Time      `json:"created_at"`
	UpdatedAt         time.Time      `json:"updated_at"`
}

type ERPHREmployeeInput struct {
	EmployeeNo        string         `json:"employee_no"`
	UserID            *int64         `json:"user_id,omitempty"`
	FullName          string         `json:"full_name" binding:"required,max=120"`
	Gender            string         `json:"gender"`
	Phone             string         `json:"phone"`
	WorkEmail         string         `json:"work_email"`
	DepartmentID      *int64         `json:"department_id,omitempty"`
	DesignationID     *int64         `json:"designation_id,omitempty"`
	ReportsToID       *int64         `json:"reports_to_id,omitempty"`
	EmploymentType    string         `json:"employment_type"`
	Status            string         `json:"status"`
	JoinDate          string         `json:"join_date"`
	ConfirmationDate  string         `json:"confirmation_date"`
	ContractEndDate   string         `json:"contract_end_date"`
	ResignDate        string         `json:"resign_date"`
	BankName          string         `json:"bank_name"`
	BankAccountNo     string         `json:"bank_account_no"`
	EmergencyContact  string         `json:"emergency_contact"`
	EmergencyPhone    string         `json:"emergency_phone"`
	BaseSalaryMonthly *float64       `json:"base_salary_monthly,omitempty"`
	Currency          string         `json:"currency"`
	CustomFields      map[string]any `json:"custom_fields"`
	Notes             string         `json:"notes"`
}

type ERPHREmployeeFilter struct {
	Search        string
	Status        string
	DepartmentID  int64
	DesignationID int64
	Page          int
	Size          int
}

type ERPHRSyncUsersResult struct {
	TotalUsers       int             `json:"total_users"`
	CreatedCount     int             `json:"created_count"`
	SkippedCount     int             `json:"skipped_count"`
	CreatedEmployees []ERPHREmployee `json:"created_employees"`
}

type ERPHRLeaveType struct {
	ID                int64     `json:"id"`
	Code              string    `json:"code"`
	Name              string    `json:"name"`
	AnnualQuotaDays   float64   `json:"annual_quota_days"`
	IsPaid            bool      `json:"is_paid"`
	AllowCarryForward bool      `json:"allow_carry_forward"`
	RequiresApproval  bool      `json:"requires_approval"`
	Enabled           bool      `json:"enabled"`
	Description       string    `json:"description"`
	CreatedAt         time.Time `json:"created_at"`
	UpdatedAt         time.Time `json:"updated_at"`
}

type ERPHRLeaveTypeInput struct {
	Code              string  `json:"code" binding:"required,max=32"`
	Name              string  `json:"name" binding:"required,max=80"`
	AnnualQuotaDays   float64 `json:"annual_quota_days"`
	IsPaid            *bool   `json:"is_paid,omitempty"`
	AllowCarryForward bool    `json:"allow_carry_forward"`
	RequiresApproval  *bool   `json:"requires_approval,omitempty"`
	Enabled           *bool   `json:"enabled,omitempty"`
	Description       string  `json:"description"`
}

type ERPHRLeaveApplication struct {
	ID                 int64      `json:"id"`
	ApplicationNo      string     `json:"application_no"`
	EmployeeID         int64      `json:"employee_id"`
	EmployeeNo         string     `json:"employee_no,omitempty"`
	EmployeeName       string     `json:"employee_name,omitempty"`
	DepartmentName     string     `json:"department_name,omitempty"`
	LeaveTypeID        int64      `json:"leave_type_id"`
	LeaveTypeName      string     `json:"leave_type_name,omitempty"`
	StartDate          string     `json:"start_date"`
	EndDate            string     `json:"end_date"`
	Days               float64    `json:"days"`
	Reason             string     `json:"reason"`
	Status             string     `json:"status"`
	ApproverID         *int64     `json:"approver_id,omitempty"`
	ApproverName       string     `json:"approver_name,omitempty"`
	WorkflowInstanceID *int64     `json:"workflow_instance_id,omitempty"`
	DecisionComment    string     `json:"decision_comment"`
	DecidedAt          *time.Time `json:"decided_at,omitempty"`
	CreatedBy          *int64     `json:"created_by,omitempty"`
	CreatedAt          time.Time  `json:"created_at"`
	UpdatedAt          time.Time  `json:"updated_at"`
}

type ERPHRLeaveApplicationInput struct {
	EmployeeID  int64   `json:"employee_id"`
	LeaveTypeID int64   `json:"leave_type_id" binding:"required,gt=0"`
	StartDate   string  `json:"start_date" binding:"required"`
	EndDate     string  `json:"end_date" binding:"required"`
	Days        float64 `json:"days"`
	Reason      string  `json:"reason"`
	AutoSubmit  bool    `json:"auto_submit"`
}

type ERPHRLeaveDecisionInput struct {
	Decision string `json:"decision" binding:"required,oneof=approve reject"`
	Comment  string `json:"comment"`
}

type ERPHRLeaveFilter struct {
	EmployeeID  int64
	LeaveTypeID int64
	Status      string
	Year        int
	Page        int
	Size        int
}

type ERPHRLeaveBalance struct {
	LeaveTypeID     int64   `json:"leave_type_id"`
	LeaveTypeCode   string  `json:"leave_type_code"`
	LeaveTypeName   string  `json:"leave_type_name"`
	AnnualQuotaDays float64 `json:"annual_quota_days"`
	UsedDays        float64 `json:"used_days"`
	PendingDays     float64 `json:"pending_days"`
	RemainingDays   float64 `json:"remaining_days"`
}

type ERPHRAttendance struct {
	ID                 int64      `json:"id"`
	EmployeeID         int64      `json:"employee_id"`
	EmployeeNo         string     `json:"employee_no,omitempty"`
	EmployeeName       string     `json:"employee_name,omitempty"`
	DepartmentName     string     `json:"department_name,omitempty"`
	WorkDate           string     `json:"work_date"`
	CheckInAt          *time.Time `json:"check_in_at,omitempty"`
	CheckOutAt         *time.Time `json:"check_out_at,omitempty"`
	WorkHours          float64    `json:"work_hours"`
	Status             string     `json:"status"`
	LeaveApplicationID *int64     `json:"leave_application_id,omitempty"`
	Note               string     `json:"note"`
	CreatedAt          time.Time  `json:"created_at"`
	UpdatedAt          time.Time  `json:"updated_at"`
}

type ERPHRAttendanceCheckInput struct {
	EmployeeID int64  `json:"employee_id"`
	WorkDate   string `json:"work_date"`
	Status     string `json:"status"` // optional override (e.g. remote)
	Note       string `json:"note"`
}

type ERPHRAttendanceFilter struct {
	EmployeeID   int64
	DepartmentID int64
	Month        string // YYYY-MM
	Status       string
	Page         int
	Size         int
}

type ERPHRAttendanceMonthlySummaryItem struct {
	EmployeeID      int64   `json:"employee_id"`
	EmployeeNo      string  `json:"employee_no"`
	EmployeeName    string  `json:"employee_name"`
	DepartmentName  string  `json:"department_name"`
	PresentDays     int     `json:"present_days"`
	LateDays        int     `json:"late_days"`
	EarlyLeaveDays  int     `json:"early_leave_days"`
	LeaveDays       int     `json:"leave_days"`
	RemoteDays      int     `json:"remote_days"`
	AbsentDays      int     `json:"absent_days"`
	TotalWorkHours  float64 `json:"total_work_hours"`
	AttendanceDays  int     `json:"attendance_days"`
}

type ERPHRAttendanceMonthlySummary struct {
	Month string                              `json:"month"`
	Items []ERPHRAttendanceMonthlySummaryItem `json:"items"`
}

type ERPHRDashboard struct {
	TotalEmployees    int64 `json:"total_employees"`
	ActiveEmployees   int64 `json:"active_employees"`
	ProbationCount    int64 `json:"probation_count"`
	PendingLeaves     int64 `json:"pending_leaves"`
	TodayCheckedIn    int64 `json:"today_checked_in"`
	TodayOnLeave      int64 `json:"today_on_leave"`
	DepartmentCount   int64 `json:"department_count"`
	DesignationCount  int64 `json:"designation_count"`
}

// ============================================================================
// 4. Fixed Assets, Depreciation Schedules, Movements & Maintenance
// ============================================================================

type ERPAssetCategory struct {
	ID                     int64     `json:"id"`
	Code                   string    `json:"code"`
	Name                   string    `json:"name"`
	DepreciationMethod     string    `json:"depreciation_method"`
	UsefulLifeMonths       int       `json:"useful_life_months"`
	SalvageRatePct         float64   `json:"salvage_rate_pct"`
	AssetAccountID         *int64    `json:"asset_account_id,omitempty"`
	AccumDeprAccountID     *int64    `json:"accum_depr_account_id,omitempty"`
	DeprExpenseAccountID   *int64    `json:"depr_expense_account_id,omitempty"`
	AssetAccountCode       string    `json:"asset_account_code"`
	AccumDeprAccountCode   string    `json:"accum_depr_account_code"`
	DeprExpenseAccountCode string    `json:"depr_expense_account_code"`
	Enabled                bool      `json:"enabled"`
	Description            string    `json:"description"`
	CreatedAt              time.Time `json:"created_at"`
	UpdatedAt              time.Time `json:"updated_at"`
}

type ERPAssetCategoryInput struct {
	Code                   string  `json:"code" binding:"required,max=32"`
	Name                   string  `json:"name" binding:"required,max=120"`
	DepreciationMethod     string  `json:"depreciation_method"`
	UsefulLifeMonths       int     `json:"useful_life_months"`
	SalvageRatePct         float64 `json:"salvage_rate_pct"`
	AssetAccountID         *int64  `json:"asset_account_id,omitempty"`
	AccumDeprAccountID     *int64  `json:"accum_depr_account_id,omitempty"`
	DeprExpenseAccountID   *int64  `json:"depr_expense_account_id,omitempty"`
	AssetAccountCode       string  `json:"asset_account_code"`
	AccumDeprAccountCode   string  `json:"accum_depr_account_code"`
	DeprExpenseAccountCode string  `json:"depr_expense_account_code"`
	Enabled                *bool   `json:"enabled,omitempty"`
	Description            string  `json:"description"`
}

type ERPAsset struct {
	ID                 int64                         `json:"id"`
	AssetNo            string                        `json:"asset_no"`
	Name               string                        `json:"name"`
	CategoryID         int64                         `json:"category_id"`
	CategoryName       string                        `json:"category_name,omitempty"`
	PurchaseDate       string                        `json:"purchase_date"`
	AvailableDate      string                        `json:"available_date"`
	PurchaseAmount     float64                       `json:"purchase_amount"`
	SalvageValue       float64                       `json:"salvage_value"`
	OpeningAccumDepr   float64                       `json:"opening_accum_depr"`
	AccumDepr          float64                       `json:"accum_depr"`
	NetBookValue       float64                       `json:"net_book_value"`
	DepreciationMethod string                        `json:"depreciation_method"`
	UsefulLifeMonths   int                           `json:"useful_life_months"`
	Location           string                        `json:"location"`
	DepartmentID       *int64                        `json:"department_id,omitempty"`
	DepartmentName     string                        `json:"department_name,omitempty"`
	CostCenterID       *int64                        `json:"cost_center_id,omitempty"`
	CustodianUserID    *int64                        `json:"custodian_user_id,omitempty"`
	CustodianName      string                        `json:"custodian_name,omitempty"`
	SupplierID         *int64                        `json:"supplier_id,omitempty"`
	SupplierName       string                        `json:"supplier_name,omitempty"`
	APBillID           *int64                        `json:"ap_bill_id,omitempty"`
	SerialNo           string                        `json:"serial_no"`
	Status             string                        `json:"status"`
	DisposalDate       string                        `json:"disposal_date,omitempty"`
	DisposalAmount     *float64                      `json:"disposal_amount,omitempty"`
	CustomFields       map[string]any                `json:"custom_fields"`
	Notes              string                        `json:"notes"`
	Schedules          []ERPAssetDepreciationSchedule `json:"schedules,omitempty"`
	CreatedBy          *int64                        `json:"created_by,omitempty"`
	ActivatedAt        *time.Time                    `json:"activated_at,omitempty"`
	CreatedAt          time.Time                     `json:"created_at"`
	UpdatedAt          time.Time                     `json:"updated_at"`
}

type ERPAssetInput struct {
	AssetNo            string         `json:"asset_no"`
	Name               string         `json:"name" binding:"required,max=200"`
	CategoryID         int64          `json:"category_id" binding:"required,gt=0"`
	PurchaseDate       string         `json:"purchase_date"`
	AvailableDate      string         `json:"available_date"`
	PurchaseAmount     float64        `json:"purchase_amount" binding:"required,gt=0"`
	SalvageValue       *float64       `json:"salvage_value,omitempty"`
	OpeningAccumDepr   float64        `json:"opening_accum_depr"`
	DepreciationMethod string         `json:"depreciation_method"`
	UsefulLifeMonths   int            `json:"useful_life_months"`
	Location           string         `json:"location"`
	DepartmentID       *int64         `json:"department_id,omitempty"`
	CostCenterID       *int64         `json:"cost_center_id,omitempty"`
	CustodianUserID    *int64         `json:"custodian_user_id,omitempty"`
	SupplierID         *int64         `json:"supplier_id,omitempty"`
	APBillID           *int64         `json:"ap_bill_id,omitempty"`
	SerialNo           string         `json:"serial_no"`
	CustomFields       map[string]any `json:"custom_fields"`
	Notes              string         `json:"notes"`
}

type ERPAssetFilter struct {
	Search          string
	Status          string
	CategoryID      int64
	DepartmentID    int64
	CustodianUserID int64
	Page            int
	Size            int
}

type ERPAssetDepreciationSchedule struct {
	ID             int64      `json:"id"`
	AssetID        int64      `json:"asset_id"`
	AssetNo        string     `json:"asset_no,omitempty"`
	AssetName      string     `json:"asset_name,omitempty"`
	PeriodNo       int        `json:"period_no"`
	ScheduleDate   string     `json:"schedule_date"`
	Period         string     `json:"period"`
	DeprAmount     float64    `json:"depr_amount"`
	AccumDeprAfter float64    `json:"accum_depr_after"`
	NetValueAfter  float64    `json:"net_value_after"`
	Status         string     `json:"status"`
	JournalEntryID *int64     `json:"journal_entry_id,omitempty"`
	PostedAt       *time.Time `json:"posted_at,omitempty"`
	CreatedAt      time.Time  `json:"created_at"`
}

type ERPAssetRunDepreciationInput struct {
	Period string `json:"period"` // YYYY-MM, defaults to current month
}

type ERPAssetRunDepreciationResult struct {
	Period          string                         `json:"period"`
	ProcessedCount  int                            `json:"processed_count"`
	TotalDeprAmount float64                        `json:"total_depr_amount"`
	JournalEntryID  *int64                         `json:"journal_entry_id,omitempty"`
	Schedules       []ERPAssetDepreciationSchedule `json:"schedules"`
}

type ERPAssetMovement struct {
	ID                 int64     `json:"id"`
	MovementNo         string    `json:"movement_no"`
	AssetID            int64     `json:"asset_id"`
	AssetNo            string    `json:"asset_no,omitempty"`
	AssetName          string    `json:"asset_name,omitempty"`
	MovementType       string    `json:"movement_type"` // checkout | transfer | return
	MovementDate       string    `json:"movement_date"`
	FromLocation       string    `json:"from_location"`
	ToLocation         string    `json:"to_location"`
	FromDepartmentID   *int64    `json:"from_department_id,omitempty"`
	FromDepartmentName string    `json:"from_department_name,omitempty"`
	ToDepartmentID     *int64    `json:"to_department_id,omitempty"`
	ToDepartmentName   string    `json:"to_department_name,omitempty"`
	FromCustodianID    *int64    `json:"from_custodian_id,omitempty"`
	FromCustodianName  string    `json:"from_custodian_name,omitempty"`
	ToCustodianID      *int64    `json:"to_custodian_id,omitempty"`
	ToCustodianName    string    `json:"to_custodian_name,omitempty"`
	Notes              string    `json:"notes"`
	CreatedBy          *int64    `json:"created_by,omitempty"`
	CreatedAt          time.Time `json:"created_at"`
}

type ERPAssetMovementInput struct {
	AssetID        int64  `json:"asset_id" binding:"required,gt=0"`
	MovementType   string `json:"movement_type" binding:"required"` // checkout | transfer | return
	MovementDate   string `json:"movement_date"`
	ToLocation     string `json:"to_location"`
	ToDepartmentID *int64 `json:"to_department_id,omitempty"`
	ToCustodianID  *int64 `json:"to_custodian_id,omitempty"`
	Notes          string `json:"notes"`
}

type ERPAssetMaintenance struct {
	ID              int64     `json:"id"`
	AssetID         int64     `json:"asset_id"`
	AssetNo         string    `json:"asset_no,omitempty"`
	AssetName       string    `json:"asset_name,omitempty"`
	MaintenanceType string    `json:"maintenance_type"` // preventive | repair | calibration | inspection
	Title           string    `json:"title"`
	ScheduledDate   string    `json:"scheduled_date,omitempty"`
	CompletedDate   string    `json:"completed_date,omitempty"`
	CostAmount      float64   `json:"cost_amount"`
	Currency        string    `json:"currency"`
	VendorName      string    `json:"vendor_name"`
	AssigneeID      *int64    `json:"assignee_id,omitempty"`
	AssigneeName    string    `json:"assignee_name,omitempty"`
	Status          string    `json:"status"` // scheduled | in_progress | completed | cancelled
	Notes           string    `json:"notes"`
	CreatedBy       *int64    `json:"created_by,omitempty"`
	CreatedAt       time.Time `json:"created_at"`
	UpdatedAt       time.Time `json:"updated_at"`
}

type ERPAssetMaintenanceInput struct {
	AssetID         int64   `json:"asset_id" binding:"required,gt=0"`
	MaintenanceType string  `json:"maintenance_type"`
	Title           string  `json:"title" binding:"required,max=200"`
	ScheduledDate   string  `json:"scheduled_date"`
	CompletedDate   string  `json:"completed_date"`
	CostAmount      float64 `json:"cost_amount"`
	Currency        string  `json:"currency"`
	VendorName      string  `json:"vendor_name"`
	AssigneeID      *int64  `json:"assignee_id,omitempty"`
	Status          string  `json:"status"`
	Notes           string  `json:"notes"`
}

type ERPAssetDashboard struct {
	TotalAssets            int64   `json:"total_assets"`
	ActiveAssets           int64   `json:"active_assets"`
	InMaintenanceAssets    int64   `json:"in_maintenance_assets"`
	FullyDepreciatedAssets int64   `json:"fully_depreciated_assets"`
	TotalOriginalValue     float64 `json:"total_original_value"`
	TotalAccumDepr         float64 `json:"total_accum_depr"`
	TotalNetBookValue      float64 `json:"total_net_book_value"`
	CurrentMonthDueDepr    float64 `json:"current_month_due_depr"`
	CurrentMonthDueCount   int64   `json:"current_month_due_count"`
}
