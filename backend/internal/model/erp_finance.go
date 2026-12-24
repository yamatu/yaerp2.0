package model

import "time"

// ============================================================================
// Finance Constants & Statuses
// ============================================================================

const (
	// Standard China GAAP System Account Codes
	FinanceAcctCash              = "1001"
	FinanceAcctBankGroup         = "1002"
	FinanceAcctBankCNY           = "100201"
	FinanceAcctBankFX            = "100202"
	FinanceAcctThirdPartyPay     = "1012"
	FinanceAcctAR                = "1122"
	FinanceAcctPrepayment        = "1123"
	FinanceAcctOtherReceivable   = "1221"
	FinanceAcctRawMaterial       = "1403"
	FinanceAcctInventory         = "1405"
	FinanceAcctWIP               = "1406"
	FinanceAcctFixedAsset        = "1601"
	FinanceAcctAccumDepreciation = "1602"
	FinanceAcctAP                = "2202"
	FinanceAcctCustomerAdvance   = "2203"
	FinanceAcctPayrollPayable    = "2211"
	FinanceAcctVATInput          = "222101"
	FinanceAcctVATOutput         = "222102"
	FinanceAcctOtherPayable      = "2241"
	FinanceAcctMainIncome        = "6001"
	FinanceAcctOtherIncome       = "6051"
	FinanceAcctMainCOGS          = "6401"
	FinanceAcctFreightCOGS       = "6402"
	FinanceAcctSellingExpense    = "660101"
	FinanceAcctAdminOfficeExp    = "660201"
	FinanceAcctAdminTravelExp    = "660202"
	FinanceAcctDepreciationExp   = "660203"
	FinanceAcctBankFee           = "660301"
	FinanceAcctFXGainLoss        = "660302"
)

// ============================================================================
// RBAC Finance Access Profile
// ============================================================================

type ERPFinanceAccessProfile struct {
	UserID            int64    `json:"user_id"`
	IsAdmin           bool     `json:"is_admin"`
	IsFinance         bool     `json:"is_finance"`
	IsSalesOnly       bool     `json:"is_sales_only"`
	IsPurchasingOnly  bool     `json:"is_purchasing_only"`
	CanViewAR         bool     `json:"can_view_ar"`
	CanManageAR       bool     `json:"can_manage_ar"`
	OnlyOwnAR         bool     `json:"only_own_ar"`
	CanViewAP         bool     `json:"can_view_ap"`
	CanManageAP       bool     `json:"can_manage_ap"`
	CanViewGL         bool     `json:"can_view_gl"`
	CanManageGL       bool     `json:"can_manage_gl"`
	CanViewCash       bool     `json:"can_view_cash"`
	CanManagePayments bool     `json:"can_manage_payments"`
	CanCancel         bool     `json:"can_cancel"`
	CanViewProfit     bool     `json:"can_view_profit"`
	CanApproveExpense bool     `json:"can_approve_expense"`
	CanPayExpense     bool     `json:"can_pay_expense"`
	RoleCodes         []string `json:"role_codes,omitempty"`
	PositionCodes     []string `json:"position_codes,omitempty"`
}

// ============================================================================
// 1. Chart of Accounts, Cost Centers, Bank Accounts, Payment Terms
// ============================================================================

type ERPAccount struct {
	ID          int64        `json:"id"`
	Code        string       `json:"code"`
	Name        string       `json:"name"`
	ParentID    *int64       `json:"parent_id,omitempty"`
	ParentCode  string       `json:"parent_code,omitempty"`
	ParentName  string       `json:"parent_name,omitempty"`
	IsGroup     bool         `json:"is_group"`
	RootType    string       `json:"root_type"`   // asset | liability | equity | income | expense
	ReportType  string       `json:"report_type"` // balance_sheet | profit_loss
	AccountType string       `json:"account_type"`
	Currency    string       `json:"currency"`
	IsSystem    bool         `json:"is_system"`
	Enabled     bool         `json:"enabled"`
	SortOrder   int          `json:"sort_order"`
	Notes       string       `json:"notes"`
	Balance     float64      `json:"balance"`
	Children    []ERPAccount `json:"children,omitempty"`
	CreatedAt   time.Time    `json:"created_at"`
	UpdatedAt   time.Time    `json:"updated_at"`
}

type ERPAccountInput struct {
	Code        string `json:"code" binding:"required,max=32"`
	Name        string `json:"name" binding:"required,max=120"`
	ParentID    *int64 `json:"parent_id,omitempty"`
	IsGroup     bool   `json:"is_group"`
	RootType    string `json:"root_type" binding:"required"`
	ReportType  string `json:"report_type"`
	AccountType string `json:"account_type"`
	Currency    string `json:"currency"`
	Enabled     *bool  `json:"enabled,omitempty"`
	SortOrder   int    `json:"sort_order"`
	Notes       string `json:"notes"`
}

type ERPCostCenter struct {
	ID             int64           `json:"id"`
	Code           string          `json:"code"`
	Name           string          `json:"name"`
	ParentID       *int64          `json:"parent_id,omitempty"`
	DepartmentID   *int64          `json:"department_id,omitempty"`
	DepartmentName string          `json:"department_name,omitempty"`
	IsGroup        bool            `json:"is_group"`
	Enabled        bool            `json:"enabled"`
	Notes          string          `json:"notes"`
	Children       []ERPCostCenter `json:"children,omitempty"`
	CreatedAt      time.Time       `json:"created_at"`
	UpdatedAt      time.Time       `json:"updated_at"`
}

type ERPCostCenterInput struct {
	Code         string `json:"code" binding:"required,max=32"`
	Name         string `json:"name" binding:"required,max=120"`
	ParentID     *int64 `json:"parent_id,omitempty"`
	DepartmentID *int64 `json:"department_id,omitempty"`
	IsGroup      bool   `json:"is_group"`
	Enabled      *bool  `json:"enabled,omitempty"`
	Notes        string `json:"notes"`
}

type ERPBankAccount struct {
	ID             int64     `json:"id"`
	Name           string    `json:"name"`
	AccountType    string    `json:"account_type"` // bank | cash | paypal | alipay | wechat | other
	BankName       string    `json:"bank_name"`
	AccountNo      string    `json:"account_no"`
	Currency       string    `json:"currency"`
	GLAccountID    *int64    `json:"gl_account_id,omitempty"`
	GLAccountCode  string    `json:"gl_account_code,omitempty"`
	GLAccountName  string    `json:"gl_account_name,omitempty"`
	OpeningBalance float64   `json:"opening_balance"`
	CurrentBalance float64   `json:"current_balance"`
	IsDefault      bool      `json:"is_default"`
	Enabled        bool      `json:"enabled"`
	Notes          string    `json:"notes"`
	CreatedAt      time.Time `json:"created_at"`
	UpdatedAt      time.Time `json:"updated_at"`
}

type ERPBankAccountInput struct {
	Name           string  `json:"name" binding:"required,max=120"`
	AccountType    string  `json:"account_type"`
	BankName       string  `json:"bank_name"`
	AccountNo      string  `json:"account_no"`
	Currency       string  `json:"currency"`
	GLAccountID    *int64  `json:"gl_account_id,omitempty"`
	OpeningBalance float64 `json:"opening_balance"`
	IsDefault      bool    `json:"is_default"`
	Enabled        *bool   `json:"enabled,omitempty"`
	Notes          string  `json:"notes"`
}

type ERPPaymentTermScheduleItem struct {
	PortionPct float64 `json:"portion_pct"`
	DueDays    int     `json:"due_days"`
	Label      string  `json:"label"`
	DueDate    string  `json:"due_date,omitempty"`
	Amount     float64 `json:"amount,omitempty"`
}

type ERPPaymentTerm struct {
	ID          int64                        `json:"id"`
	Name        string                       `json:"name"`
	Description string                       `json:"description"`
	Terms       []ERPPaymentTermScheduleItem `json:"terms"`
	Enabled     bool                         `json:"enabled"`
	CreatedAt   time.Time                    `json:"created_at"`
	UpdatedAt   time.Time                    `json:"updated_at"`
}

type ERPPaymentTermInput struct {
	Name        string                       `json:"name" binding:"required,max=120"`
	Description string                       `json:"description"`
	Terms       []ERPPaymentTermScheduleItem `json:"terms" binding:"required,min=1"`
	Enabled     *bool                        `json:"enabled,omitempty"`
}

// ============================================================================
// 2. AR Invoices (应收发票 / 红字贷项通知单)
// ============================================================================

type ERPARInvoiceItem struct {
	ID                int64   `json:"id"`
	InvoiceID         int64   `json:"invoice_id"`
	LineNo            int     `json:"line_no"`
	ItemID            *int64  `json:"item_id,omitempty"`
	SKU               string  `json:"sku"`
	ItemName          string  `json:"item_name"`
	Qty               float64 `json:"qty"`
	Unit              string  `json:"unit"`
	UnitPrice         float64 `json:"unit_price"`
	TaxRate           float64 `json:"tax_rate"`
	TaxAmount         float64 `json:"tax_amount"`
	LineAmount        float64 `json:"line_amount"`
	IncomeAccountID   *int64  `json:"income_account_id,omitempty"`
	IncomeAccountCode string  `json:"income_account_code,omitempty"`
	IncomeAccountName string  `json:"income_account_name,omitempty"`
	Notes             string  `json:"notes"`
}

type ERPARInvoice struct {
	ID                  int64                        `json:"id"`
	InvoiceNo           string                       `json:"invoice_no"`
	InvoiceType         string                       `json:"invoice_type"` // invoice | credit_note
	ReturnAgainstID     *int64                       `json:"return_against_id,omitempty"`
	ReturnAgainstNo     string                       `json:"return_against_no,omitempty"`
	CustomerID          *int64                       `json:"customer_id,omitempty"`
	CustomerName        string                       `json:"customer_name"`
	TradeOrderID        *int64                       `json:"trade_order_id,omitempty"`
	TradeOrderNo        string                       `json:"trade_order_no,omitempty"`
	ProjectID           *int64                       `json:"project_id,omitempty"`
	OwnerID             *int64                       `json:"owner_id,omitempty"`
	OwnerName           string                       `json:"owner_name,omitempty"`
	CostCenterID        *int64                       `json:"cost_center_id,omitempty"`
	CostCenterName      string                       `json:"cost_center_name,omitempty"`
	InvoiceDate         string                       `json:"invoice_date"`
	DueDate             string                       `json:"due_date"`
	PaymentTermID       *int64                       `json:"payment_term_id,omitempty"`
	Currency            string                       `json:"currency"`
	ExchangeRate        float64                      `json:"exchange_rate"`
	Subtotal            float64                      `json:"subtotal"`
	TaxAmount           float64                      `json:"tax_amount"`
	DiscountAmount      float64                      `json:"discount_amount"`
	TotalAmount         float64                      `json:"total_amount"`
	BaseTotalAmount     float64                      `json:"base_total_amount"`
	CreditAppliedAmount float64                      `json:"credit_applied_amount"`
	PaidAmount          float64                      `json:"paid_amount"`
	OutstandingAmount   float64                      `json:"outstanding_amount"`
	Status              string                       `json:"status"`
	PaymentSchedule     []ERPPaymentTermScheduleItem `json:"payment_schedule"`
	JournalEntryID      *int64                       `json:"journal_entry_id,omitempty"`
	Notes               string                       `json:"notes"`
	CustomFields        map[string]any               `json:"custom_fields,omitempty"`
	CreatedBy           *int64                       `json:"created_by,omitempty"`
	SubmittedAt         *time.Time                   `json:"submitted_at,omitempty"`
	CancelledAt         *time.Time                   `json:"cancelled_at,omitempty"`
	Items               []ERPARInvoiceItem           `json:"items,omitempty"`
	CreatedAt           time.Time                    `json:"created_at"`
	UpdatedAt           time.Time                    `json:"updated_at"`
}

type ERPARInvoiceItemInput struct {
	ItemID          *int64  `json:"item_id,omitempty"`
	SKU             string  `json:"sku"`
	ItemName        string  `json:"item_name" binding:"required"`
	Qty             float64 `json:"qty" binding:"gt=0"`
	Unit            string  `json:"unit"`
	UnitPrice       float64 `json:"unit_price" binding:"gte=0"`
	TaxRate         float64 `json:"tax_rate" binding:"gte=0"`
	IncomeAccountID *int64  `json:"income_account_id,omitempty"`
	Notes           string  `json:"notes"`
}

type ERPARInvoiceInput struct {
	InvoiceType         string                  `json:"invoice_type"`
	ReturnAgainstID     *int64                  `json:"return_against_id,omitempty"`
	CustomerID          *int64                  `json:"customer_id,omitempty"`
	CustomerName        string                  `json:"customer_name"`
	TradeOrderID        *int64                  `json:"trade_order_id,omitempty"`
	ProjectID           *int64                  `json:"project_id,omitempty"`
	OwnerID             *int64                  `json:"owner_id,omitempty"`
	CostCenterID        *int64                  `json:"cost_center_id,omitempty"`
	InvoiceDate         string                  `json:"invoice_date"`
	DueDate             string                  `json:"due_date"`
	PaymentTermID       *int64                  `json:"payment_term_id,omitempty"`
	Currency            string                  `json:"currency"`
	ExchangeRate        float64                 `json:"exchange_rate"`
	DiscountAmount      float64                 `json:"discount_amount"`
	CreditAppliedAmount float64                 `json:"credit_applied_amount"`
	Notes               string                  `json:"notes"`
	CustomFields        map[string]any          `json:"custom_fields,omitempty"`
	Items               []ERPARInvoiceItemInput `json:"items" binding:"required,min=1"`
}

type ERPARInvoiceFilter struct {
	Search       string
	Status       string
	InvoiceType  string
	CustomerID   int64
	TradeOrderID int64
	OwnerID      int64
	StartDate    string
	EndDate      string
	Page         int
	Size         int
}

type CreateARCreditNoteRequest struct {
	InvoiceDate string                  `json:"invoice_date"`
	Notes       string                  `json:"notes"`
	AutoSubmit  bool                    `json:"auto_submit"`
	Items       []ERPARInvoiceItemInput `json:"items,omitempty"`
}

type SyncARFromTradeOrderRequest struct {
	InvoiceDate   string  `json:"invoice_date"`
	DueDate       string  `json:"due_date"`
	PaymentTermID *int64  `json:"payment_term_id,omitempty"`
	CostCenterID  *int64  `json:"cost_center_id,omitempty"`
	ExchangeRate  float64 `json:"exchange_rate"`
	AutoSubmit    bool    `json:"auto_submit"`
	Notes         string  `json:"notes"`
}

// ============================================================================
// 3. AP Bills (应付账单 / 供应商借项通知单)
// ============================================================================

type ERPAPBillItem struct {
	ID                 int64   `json:"id"`
	BillID             int64   `json:"bill_id"`
	LineNo             int     `json:"line_no"`
	ItemID             *int64  `json:"item_id,omitempty"`
	SKU                string  `json:"sku"`
	ItemName           string  `json:"item_name"`
	Qty                float64 `json:"qty"`
	Unit               string  `json:"unit"`
	UnitPrice          float64 `json:"unit_price"`
	TaxRate            float64 `json:"tax_rate"`
	TaxAmount          float64 `json:"tax_amount"`
	LineAmount         float64 `json:"line_amount"`
	ExpenseAccountID   *int64  `json:"expense_account_id,omitempty"`
	ExpenseAccountCode string  `json:"expense_account_code,omitempty"`
	ExpenseAccountName string  `json:"expense_account_name,omitempty"`
	Notes              string  `json:"notes"`
}

type ERPAPBill struct {
	ID                int64           `json:"id"`
	BillNo            string          `json:"bill_no"`
	BillType          string          `json:"bill_type"` // bill | debit_note
	ReturnAgainstID   *int64          `json:"return_against_id,omitempty"`
	SupplierID        *int64          `json:"supplier_id,omitempty"`
	SupplierName      string          `json:"supplier_name"`
	SupplierInvoiceNo string          `json:"supplier_invoice_no"`
	TradeOrderID      *int64          `json:"trade_order_id,omitempty"`
	TradeOrderNo      string          `json:"trade_order_no,omitempty"`
	PurchaseOrderID   *int64          `json:"purchase_order_id,omitempty"`
	ProjectID         *int64          `json:"project_id,omitempty"`
	CostCenterID      *int64          `json:"cost_center_id,omitempty"`
	CostCenterName    string          `json:"cost_center_name,omitempty"`
	BillDate          string          `json:"bill_date"`
	DueDate           string          `json:"due_date"`
	PaymentTermID     *int64          `json:"payment_term_id,omitempty"`
	Currency          string          `json:"currency"`
	ExchangeRate      float64         `json:"exchange_rate"`
	Subtotal          float64         `json:"subtotal"`
	TaxAmount         float64         `json:"tax_amount"`
	DiscountAmount    float64         `json:"discount_amount"`
	TotalAmount       float64         `json:"total_amount"`
	BaseTotalAmount   float64         `json:"base_total_amount"`
	PaidAmount        float64         `json:"paid_amount"`
	OutstandingAmount float64         `json:"outstanding_amount"`
	OnHold            bool            `json:"on_hold"`
	HoldReason        string          `json:"hold_reason"`
	Status            string          `json:"status"`
	JournalEntryID    *int64          `json:"journal_entry_id,omitempty"`
	Notes             string          `json:"notes"`
	CustomFields      map[string]any  `json:"custom_fields,omitempty"`
	CreatedBy         *int64          `json:"created_by,omitempty"`
	SubmittedAt       *time.Time      `json:"submitted_at,omitempty"`
	CancelledAt       *time.Time      `json:"cancelled_at,omitempty"`
	Items             []ERPAPBillItem `json:"items,omitempty"`
	BudgetWarnings    []string        `json:"budget_warnings,omitempty"`
	CreatedAt         time.Time       `json:"created_at"`
	UpdatedAt         time.Time       `json:"updated_at"`
}

type ERPAPBillItemInput struct {
	ItemID           *int64  `json:"item_id,omitempty"`
	SKU              string  `json:"sku"`
	ItemName         string  `json:"item_name" binding:"required"`
	Qty              float64 `json:"qty" binding:"gt=0"`
	Unit             string  `json:"unit"`
	UnitPrice        float64 `json:"unit_price" binding:"gte=0"`
	TaxRate          float64 `json:"tax_rate" binding:"gte=0"`
	ExpenseAccountID *int64  `json:"expense_account_id,omitempty"`
	Notes            string  `json:"notes"`
}

type ERPAPBillInput struct {
	BillType          string               `json:"bill_type"`
	ReturnAgainstID   *int64               `json:"return_against_id,omitempty"`
	SupplierID        *int64               `json:"supplier_id,omitempty"`
	SupplierName      string               `json:"supplier_name"`
	SupplierInvoiceNo string               `json:"supplier_invoice_no"`
	TradeOrderID      *int64               `json:"trade_order_id,omitempty"`
	PurchaseOrderID   *int64               `json:"purchase_order_id,omitempty"`
	ProjectID         *int64               `json:"project_id,omitempty"`
	CostCenterID      *int64               `json:"cost_center_id,omitempty"`
	BillDate          string               `json:"bill_date"`
	DueDate           string               `json:"due_date"`
	PaymentTermID     *int64               `json:"payment_term_id,omitempty"`
	Currency          string               `json:"currency"`
	ExchangeRate      float64              `json:"exchange_rate"`
	DiscountAmount    float64              `json:"discount_amount"`
	OnHold            bool                 `json:"on_hold"`
	HoldReason        string               `json:"hold_reason"`
	Notes             string               `json:"notes"`
	CustomFields      map[string]any       `json:"custom_fields,omitempty"`
	Items             []ERPAPBillItemInput `json:"items" binding:"required,min=1"`
}

type ERPAPBillFilter struct {
	Search          string
	Status          string
	BillType        string
	SupplierID      int64
	TradeOrderID    int64
	PurchaseOrderID int64
	StartDate       string
	EndDate         string
	Page            int
	Size            int
}

type HoldAPBillRequest struct {
	OnHold     bool   `json:"on_hold"`
	HoldReason string `json:"hold_reason"`
}

type SyncAPFromTradeOrderRequest struct {
	SupplierName   string `json:"supplier_name,omitempty"`
	BillDate       string `json:"bill_date"`
	DueDate        string `json:"due_date"`
	PaymentTermID  *int64 `json:"payment_term_id,omitempty"`
	CostCenterID   *int64 `json:"cost_center_id,omitempty"`
	IncludeFreight bool   `json:"include_freight"`
	AutoSubmit     bool   `json:"auto_submit"`
	Notes          string `json:"notes"`
}

type SyncAPFromTradeOrderResult struct {
	Bill  *ERPAPBill  `json:"bill,omitempty"`
	Bills []ERPAPBill `json:"bills"`
}

// ============================================================================
// 4. Multi-Currency Payments & Allocations (收付款与核销单)
// ============================================================================

type ERPPaymentAllocation struct {
	ID                  int64   `json:"id"`
	PaymentID           int64   `json:"payment_id"`
	VoucherType         string  `json:"voucher_type"` // ar_invoice | ap_bill | expense_claim | trade_order
	VoucherID           int64   `json:"voucher_id"`
	VoucherNo           string  `json:"voucher_no"`
	AllocatedAmount     float64 `json:"allocated_amount"`
	VoucherExchangeRate float64 `json:"voucher_exchange_rate"`
	FXGainLossBase      float64 `json:"fx_gain_loss_base"`
}

type ERPPayment struct {
	ID                  int64                  `json:"id"`
	PaymentNo           string                 `json:"payment_no"`
	PaymentType         string                 `json:"payment_type"` // receive | pay | internal_transfer
	PartyType           string                 `json:"party_type"`   // customer | supplier | employee | other | ""
	PartyID             *int64                 `json:"party_id,omitempty"`
	PartyName           string                 `json:"party_name"`
	PaymentDate         string                 `json:"payment_date"`
	FromBankAccountID   *int64                 `json:"from_bank_account_id,omitempty"`
	FromBankAccountName string                 `json:"from_bank_account_name,omitempty"`
	ToBankAccountID     *int64                 `json:"to_bank_account_id,omitempty"`
	ToBankAccountName   string                 `json:"to_bank_account_name,omitempty"`
	PaymentMethod       string                 `json:"payment_method"`
	Currency            string                 `json:"currency"`
	ExchangeRate        float64                `json:"exchange_rate"`
	Amount              float64                `json:"amount"`
	BaseAmount          float64                `json:"base_amount"`
	TargetCurrency      string                 `json:"target_currency"`
	TargetExchangeRate  float64                `json:"target_exchange_rate"`
	TargetAmount        float64                `json:"target_amount"`
	FeeAmount           float64                `json:"fee_amount"`
	FXGainLossBase      float64                `json:"fx_gain_loss_base"`
	ReferenceNo         string                 `json:"reference_no"`
	AttachmentID        *int64                 `json:"attachment_id,omitempty"`
	ClearanceDate       *string                `json:"clearance_date,omitempty"`
	Status              string                 `json:"status"`
	JournalEntryID      *int64                 `json:"journal_entry_id,omitempty"`
	Remarks             string                 `json:"remarks"`
	CreatedBy           *int64                 `json:"created_by,omitempty"`
	SubmittedAt         *time.Time             `json:"submitted_at,omitempty"`
	CancelledAt         *time.Time             `json:"cancelled_at,omitempty"`
	Allocations         []ERPPaymentAllocation `json:"allocations,omitempty"`
	CreatedAt           time.Time              `json:"created_at"`
	UpdatedAt           time.Time              `json:"updated_at"`
}

type ERPPaymentAllocationInput struct {
	VoucherType     string  `json:"voucher_type" binding:"required"`
	VoucherID       int64   `json:"voucher_id" binding:"required,gt=0"`
	AllocatedAmount float64 `json:"allocated_amount" binding:"required,gt=0"`
}

type ERPPaymentInput struct {
	PaymentType        string                      `json:"payment_type" binding:"required"`
	PartyType          string                      `json:"party_type"`
	PartyID            *int64                      `json:"party_id,omitempty"`
	PartyName          string                      `json:"party_name"`
	PaymentDate        string                      `json:"payment_date"`
	FromBankAccountID  *int64                      `json:"from_bank_account_id,omitempty"`
	ToBankAccountID    *int64                      `json:"to_bank_account_id,omitempty"`
	PaymentMethod      string                      `json:"payment_method"`
	Currency           string                      `json:"currency"`
	ExchangeRate       float64                     `json:"exchange_rate"`
	Amount             float64                     `json:"amount" binding:"required,gt=0"`
	TargetCurrency     string                      `json:"target_currency"`
	TargetExchangeRate float64                     `json:"target_exchange_rate"`
	TargetAmount       float64                     `json:"target_amount"`
	FeeAmount          float64                     `json:"fee_amount"`
	ReferenceNo        string                      `json:"reference_no"`
	AttachmentID       *int64                      `json:"attachment_id,omitempty"`
	Remarks            string                      `json:"remarks"`
	Allocations        []ERPPaymentAllocationInput `json:"allocations"`
}

type ERPPaymentFilter struct {
	Search        string
	PaymentType   string
	PartyType     string
	PartyID       int64
	BankAccountID int64
	Status        string
	StartDate     string
	EndDate       string
	Page          int
	Size          int
}

// ============================================================================
// 5. Double-Entry Journal Entries (记账凭证)
// ============================================================================

type ERPJournalLine struct {
	ID             int64   `json:"id"`
	EntryID        int64   `json:"entry_id"`
	LineNo         int     `json:"line_no"`
	AccountID      int64   `json:"account_id"`
	AccountCode    string  `json:"account_code,omitempty"`
	AccountName    string  `json:"account_name,omitempty"`
	CostCenterID   *int64  `json:"cost_center_id,omitempty"`
	CostCenterName string  `json:"cost_center_name,omitempty"`
	ProjectID      *int64  `json:"project_id,omitempty"`
	PartyType      string  `json:"party_type,omitempty"`
	PartyID        *int64  `json:"party_id,omitempty"`
	Currency       string  `json:"currency"`
	ExchangeRate   float64 `json:"exchange_rate"`
	DebitOrig      float64 `json:"debit_orig"`
	CreditOrig     float64 `json:"credit_orig"`
	DebitBase      float64 `json:"debit_base"`
	CreditBase     float64 `json:"credit_base"`
	Remarks        string  `json:"remarks"`
}

type ERPJournalEntry struct {
	ID              int64            `json:"id"`
	VoucherNo       string           `json:"voucher_no"`
	VoucherType     string           `json:"voucher_type"`
	PostingDate     string           `json:"posting_date"`
	Period          string           `json:"period"`
	SourceType      string           `json:"source_type,omitempty"`
	SourceID        *int64           `json:"source_id,omitempty"`
	SourceNo        string           `json:"source_no,omitempty"`
	ReversedEntryID *int64           `json:"reversed_entry_id,omitempty"`
	Currency        string           `json:"currency"`
	TotalDebit      float64          `json:"total_debit"`
	TotalCredit     float64          `json:"total_credit"`
	Status          string           `json:"status"`
	Remarks         string           `json:"remarks"`
	CreatedBy       *int64           `json:"created_by,omitempty"`
	CreatedByName   string           `json:"created_by_name,omitempty"`
	PostedBy        *int64           `json:"posted_by,omitempty"`
	PostedByName    string           `json:"posted_by_name,omitempty"`
	PostedAt        *time.Time       `json:"posted_at,omitempty"`
	Lines           []ERPJournalLine `json:"lines,omitempty"`
	CreatedAt       time.Time        `json:"created_at"`
	UpdatedAt       time.Time        `json:"updated_at"`
}

type ERPJournalEntryInput struct {
	VoucherType  string                `json:"voucher_type"`
	PostingDate  string                `json:"posting_date"`
	Currency     string                `json:"currency"`
	ExchangeRate float64               `json:"exchange_rate"`
	Remarks      string                `json:"remarks"`
	Lines        []ERPJournalLineInput `json:"lines" binding:"required,min=2"`
}

type ERPJournalReverseRequest struct {
	Reason string `json:"reason"`
}

type ERPJournalFilter struct {
	Search      string
	VoucherType string
	Status      string
	AccountID   int64
	StartDate   string
	EndDate     string
	Page        int
	Size        int
}

// ============================================================================
// 6. Expense Claims (员工费用报销单)
// ============================================================================

type ERPExpenseClaimItem struct {
	ID           int64   `json:"id"`
	ClaimID      int64   `json:"claim_id"`
	LineNo       int     `json:"line_no"`
	ExpenseDate  string  `json:"expense_date"`
	Category     string  `json:"category"`
	AccountID    *int64  `json:"account_id,omitempty"`
	AccountCode  string  `json:"account_code,omitempty"`
	AccountName  string  `json:"account_name,omitempty"`
	Description  string  `json:"description"`
	Amount       float64 `json:"amount"`
	AttachmentID *int64  `json:"attachment_id,omitempty"`
}

type ERPExpenseClaim struct {
	ID                 int64                 `json:"id"`
	ClaimNo            string                `json:"claim_no"`
	ApplicantID        int64                 `json:"applicant_id"`
	ApplicantName      string                `json:"applicant_name,omitempty"`
	DepartmentID       *int64                `json:"department_id,omitempty"`
	DepartmentName     string                `json:"department_name,omitempty"`
	CostCenterID       *int64                `json:"cost_center_id,omitempty"`
	CostCenterName     string                `json:"cost_center_name,omitempty"`
	ProjectID          *int64                `json:"project_id,omitempty"`
	TradeOrderID       *int64                `json:"trade_order_id,omitempty"`
	Title              string                `json:"title"`
	ClaimDate          string                `json:"claim_date"`
	Currency           string                `json:"currency"`
	ExchangeRate       float64               `json:"exchange_rate"`
	TotalAmount        float64               `json:"total_amount"`
	BaseTotalAmount    float64               `json:"base_total_amount"`
	ApprovedAmount     float64               `json:"approved_amount"`
	PaidAmount         float64               `json:"paid_amount"`
	Status             string                `json:"status"`
	WorkflowInstanceID *int64                `json:"workflow_instance_id,omitempty"`
	ApproverID         *int64                `json:"approver_id,omitempty"`
	ApproverName       string                `json:"approver_name,omitempty"`
	ApprovedAt         *time.Time            `json:"approved_at,omitempty"`
	RejectReason       string                `json:"reject_reason"`
	PaymentID          *int64                `json:"payment_id,omitempty"`
	JournalEntryID     *int64                `json:"journal_entry_id,omitempty"`
	Notes              string                `json:"notes"`
	Items              []ERPExpenseClaimItem `json:"items,omitempty"`
	BudgetWarnings     []string              `json:"budget_warnings,omitempty"`
	CreatedAt          time.Time             `json:"created_at"`
	UpdatedAt          time.Time             `json:"updated_at"`
}

type ERPExpenseClaimItemInput struct {
	ExpenseDate  string  `json:"expense_date"`
	Category     string  `json:"category"`
	AccountID    *int64  `json:"account_id,omitempty"`
	Description  string  `json:"description"`
	Amount       float64 `json:"amount" binding:"required,gt=0"`
	AttachmentID *int64  `json:"attachment_id,omitempty"`
}

type ERPExpenseClaimInput struct {
	DepartmentID *int64                     `json:"department_id,omitempty"`
	CostCenterID *int64                     `json:"cost_center_id,omitempty"`
	ProjectID    *int64                     `json:"project_id,omitempty"`
	TradeOrderID *int64                     `json:"trade_order_id,omitempty"`
	Title        string                     `json:"title" binding:"required,max=200"`
	ClaimDate    string                     `json:"claim_date"`
	Currency     string                     `json:"currency"`
	ExchangeRate float64                    `json:"exchange_rate"`
	Notes        string                     `json:"notes"`
	Items        []ERPExpenseClaimItemInput `json:"items" binding:"required,min=1"`
}

type PayExpenseClaimRequest struct {
	BankAccountID int64   `json:"bank_account_id" binding:"required,gt=0"`
	PaymentDate   string  `json:"payment_date"`
	PaymentMethod string  `json:"payment_method"`
	ExchangeRate  float64 `json:"exchange_rate"`
	ReferenceNo   string  `json:"reference_no"`
	Remarks       string  `json:"remarks"`
}

type ERPExpenseClaimFilter struct {
	Search      string
	Status      string
	ApplicantID int64
	StartDate   string
	EndDate     string
	Page        int
	Size        int
}

// ============================================================================
// 7. Bank Transactions, Budgets, Dunning, FX Revaluation
// ============================================================================

type ERPBankTransactionSuggestion struct {
	PaymentID   int64   `json:"payment_id"`
	PaymentNo   string  `json:"payment_no"`
	PaymentDate string  `json:"payment_date"`
	PartyName   string  `json:"party_name"`
	Amount      float64 `json:"amount"`
	ReferenceNo string  `json:"reference_no"`
	Score       int     `json:"score"`
}

type ERPBankTransaction struct {
	ID                 int64                          `json:"id"`
	BankAccountID      int64                          `json:"bank_account_id"`
	BankAccountName    string                         `json:"bank_account_name,omitempty"`
	TxDate             string                         `json:"tx_date"`
	Direction          string                         `json:"direction"` // in | out
	Amount             float64                        `json:"amount"`
	Currency           string                         `json:"currency"`
	Counterparty       string                         `json:"counterparty"`
	ReferenceNo        string                         `json:"reference_no"`
	Description        string                         `json:"description"`
	MatchedPaymentID   *int64                         `json:"matched_payment_id,omitempty"`
	MatchedPaymentNo   string                         `json:"matched_payment_no,omitempty"`
	Status             string                         `json:"status"` // unreconciled | matched | ignored
	ImportBatch        string                         `json:"import_batch"`
	ReconciledBy       *int64                         `json:"reconciled_by,omitempty"`
	ReconciledAt       *time.Time                     `json:"reconciled_at,omitempty"`
	SuggestedPayments  []ERPBankTransactionSuggestion `json:"suggested_payments,omitempty"`
	CreatedAt          time.Time                      `json:"created_at"`
}

type ERPBankTransactionInput struct {
	BankAccountID int64   `json:"bank_account_id" binding:"required,gt=0"`
	TxDate        string  `json:"tx_date"`
	Direction     string  `json:"direction" binding:"required"`
	Amount        float64 `json:"amount" binding:"required,gt=0"`
	Currency      string  `json:"currency"`
	Counterparty  string  `json:"counterparty"`
	ReferenceNo   string  `json:"reference_no"`
	Description   string  `json:"description"`
	ImportBatch   string  `json:"import_batch"`
}

type ERPBankTransactionImportRequest struct {
	BankAccountID int64                     `json:"bank_account_id" binding:"required,gt=0"`
	ImportBatch   string                    `json:"import_batch"`
	Transactions  []ERPBankTransactionInput `json:"transactions" binding:"required,min=1"`
}

type ERPBankTransactionReconcileRequest struct {
	Action        string `json:"action"` // match | ignore | create_payment | unmatch
	PaymentID     *int64 `json:"payment_id,omitempty"`
	PartyType     string `json:"party_type,omitempty"`
	PartyID       *int64 `json:"party_id,omitempty"`
	PartyName     string `json:"party_name,omitempty"`
	PaymentMethod string `json:"payment_method,omitempty"`
	Remarks       string `json:"remarks,omitempty"`
}

type ERPBudget struct {
	ID              int64              `json:"id"`
	Name            string             `json:"name"`
	FiscalYear      int                `json:"fiscal_year"`
	BudgetAgainst   string             `json:"budget_against"` // cost_center | project
	TargetID        int64              `json:"target_id"`
	TargetName      string             `json:"target_name,omitempty"`
	AccountID       int64              `json:"account_id"`
	AccountCode     string             `json:"account_code,omitempty"`
	AccountName     string             `json:"account_name,omitempty"`
	AnnualAmount    float64            `json:"annual_amount"`
	MonthlyAmounts  map[string]float64 `json:"monthly_amounts"`
	ActionOnExceed  string             `json:"action_on_exceed"` // stop | warn | ignore
	Enabled         bool               `json:"enabled"`
	Notes           string             `json:"notes"`
	ActualAmount    float64            `json:"actual_amount"`
	RemainingAmount float64            `json:"remaining_amount"`
	UtilizationPct  float64            `json:"utilization_pct"`
	IsExceeded      bool               `json:"is_exceeded"`
	CreatedAt       time.Time          `json:"created_at"`
	UpdatedAt       time.Time          `json:"updated_at"`
}

type ERPBudgetInput struct {
	Name           string             `json:"name"`
	FiscalYear     int                `json:"fiscal_year" binding:"required"`
	BudgetAgainst  string             `json:"budget_against"`
	TargetID       int64              `json:"target_id" binding:"required,gt=0"`
	AccountID      int64              `json:"account_id" binding:"required,gt=0"`
	AnnualAmount   float64            `json:"annual_amount" binding:"gte=0"`
	MonthlyAmounts map[string]float64 `json:"monthly_amounts"`
	ActionOnExceed string             `json:"action_on_exceed"`
	Enabled        *bool              `json:"enabled,omitempty"`
	Notes          string             `json:"notes"`
}

type ERPBudgetCheckRequest struct {
	FiscalYear    int     `json:"fiscal_year"`
	BudgetAgainst string  `json:"budget_against"`
	TargetID      int64   `json:"target_id"`
	AccountID     int64   `json:"account_id"`
	Amount        float64 `json:"amount"`
}

type ERPBudgetCheckResult struct {
	Allowed        bool    `json:"allowed"`
	Action         string  `json:"action"` // ok | warn | stop
	BudgetID       int64   `json:"budget_id,omitempty"`
	BudgetAmount   float64 `json:"budget_amount"`
	ActualAmount   float64 `json:"actual_amount"`
	ProjectedTotal float64 `json:"projected_total"`
	UtilizationPct float64 `json:"utilization_pct"`
	Message        string  `json:"message,omitempty"`
}

type ERPDunningNotice struct {
	ID                 int64      `json:"id"`
	DunningNo          string     `json:"dunning_no"`
	CustomerID         *int64     `json:"customer_id,omitempty"`
	CustomerName       string     `json:"customer_name"`
	ARInvoiceID        *int64     `json:"ar_invoice_id,omitempty"`
	InvoiceNo          string     `json:"invoice_no"`
	Currency           string     `json:"currency"`
	OverdueAmount      float64    `json:"overdue_amount"`
	OverdueDays        int        `json:"overdue_days"`
	AnnualInterestRate float64    `json:"annual_interest_rate"`
	InterestAmount     float64    `json:"interest_amount"`
	DunningFee         float64    `json:"dunning_fee"`
	TotalDue           float64    `json:"total_due"`
	DunningDate        string     `json:"dunning_date"`
	Status             string     `json:"status"`
	Remarks            string     `json:"remarks"`
	ResolvedAt         *time.Time `json:"resolved_at,omitempty"`
	CreatedAt          time.Time  `json:"created_at"`
	UpdatedAt          time.Time  `json:"updated_at"`
}

type ERPDunningInput struct {
	ARInvoiceID        int64   `json:"ar_invoice_id" binding:"required,gt=0"`
	AnnualInterestRate float64 `json:"annual_interest_rate"`
	DunningFee         float64 `json:"dunning_fee"`
	DunningDate        string  `json:"dunning_date"`
	Remarks            string  `json:"remarks"`
}

type ERPDunningOverview struct {
	Notices         []ERPDunningNotice `json:"notices"`
	OverdueInvoices []ERPARInvoice     `json:"overdue_invoices"`
}

type ERPFXRevaluationDetail struct {
	SourceType     string  `json:"source_type"` // bank_account | ar_invoice | ap_bill
	SourceID       int64   `json:"source_id"`
	SourceNo       string  `json:"source_no"`
	AccountID      int64   `json:"account_id"`
	AccountCode    string  `json:"account_code"`
	AccountName    string  `json:"account_name"`
	ForeignBalance float64 `json:"foreign_balance"`
	BookedRate     float64 `json:"booked_rate"`
	NewRate        float64 `json:"new_rate"`
	BookedBase     float64 `json:"booked_base"`
	RevaluedBase   float64 `json:"revalued_base"`
	GainLossBase   float64 `json:"gain_loss_base"`
}

type ERPFXRevaluation struct {
	ID                int64                    `json:"id"`
	RevalNo           string                   `json:"reval_no"`
	RevaluationDate   string                   `json:"revaluation_date"`
	Period            string                   `json:"period"`
	Currency          string                   `json:"currency"`
	OldRate           float64                  `json:"old_rate"`
	NewRate           float64                  `json:"new_rate"`
	TotalGainLossBase float64                  `json:"total_gain_loss_base"`
	Details           []ERPFXRevaluationDetail `json:"details"`
	JournalEntryID    *int64                   `json:"journal_entry_id,omitempty"`
	Status            string                   `json:"status"`
	Remarks           string                   `json:"remarks"`
	CreatedBy         *int64                   `json:"created_by,omitempty"`
	CreatedAt         time.Time                `json:"created_at"`
}

type ERPFXRevaluationInput struct {
	RevaluationDate string  `json:"revaluation_date"`
	Currency        string  `json:"currency" binding:"required"`
	NewRate         float64 `json:"new_rate" binding:"required,gt=0"`
	Remarks         string  `json:"remarks"`
	Preview         bool    `json:"preview"`
}

// ============================================================================
// 8. Real SQL Financial Reports DTOs
// ============================================================================

type ERPAgingBuckets struct {
	NotDue      float64 `json:"not_due"`       // 未到期
	Days0To30   float64 `json:"days_0_30"`     // 0-30天
	Days31To60  float64 `json:"days_31_60"`    // 31-60天
	Days61To90  float64 `json:"days_61_90"`    // 61-90天
	Days91To120 float64 `json:"days_91_120"`   // 91-120天
	Days120Plus float64 `json:"days_120_plus"` // 120天以上
	Total       float64 `json:"total"`
}

type ERPAgingVoucherRow struct {
	VoucherID         int64   `json:"voucher_id"`
	VoucherNo         string  `json:"voucher_no"`
	PartyID           *int64  `json:"party_id,omitempty"`
	PartyName         string  `json:"party_name"`
	InvoiceDate       string  `json:"invoice_date"`
	DueDate           string  `json:"due_date"`
	Currency          string  `json:"currency"`
	ExchangeRate      float64 `json:"exchange_rate"`
	TotalAmount       float64 `json:"total_amount"`
	OutstandingAmount float64 `json:"outstanding_amount"`
	OutstandingBase   float64 `json:"outstanding_base"`
	OverdueDays       int     `json:"overdue_days"`
	Bucket            string  `json:"bucket"` // not_due | 0-30 | 31-60 | 61-90 | 91-120 | 120+
	Status            string  `json:"status"`
}

type ERPAgingPartyRow struct {
	PartyID      *int64               `json:"party_id,omitempty"`
	PartyName    string               `json:"party_name"`
	InvoiceCount int                  `json:"invoice_count"`
	Buckets      ERPAgingBuckets      `json:"buckets"`
	Vouchers     []ERPAgingVoucherRow `json:"vouchers,omitempty"`
}

type ERPAgingReport struct {
	ReportType string             `json:"report_type"` // ar | ap
	AsOfDate   string             `json:"as_of_date"`
	Currency   string             `json:"currency"` // CNY base
	Totals     ERPAgingBuckets    `json:"totals"`
	Parties    []ERPAgingPartyRow `json:"parties"`
}

type ERPFinancialStatementLine struct {
	AccountID   int64   `json:"account_id"`
	AccountCode string  `json:"account_code"`
	AccountName string  `json:"account_name"`
	RootType    string  `json:"root_type"`
	AccountType string  `json:"account_type"`
	Amount      float64 `json:"amount"`
	PctOfIncome float64 `json:"pct_of_income,omitempty"`
}

type ERPPnLMonthPoint struct {
	Month     string  `json:"month"`
	Income    float64 `json:"income"`
	COGS      float64 `json:"cogs"`
	Expenses  float64 `json:"expenses"`
	NetProfit float64 `json:"net_profit"`
}

type ERPPnLReport struct {
	StartDate      string                      `json:"start_date"`
	EndDate        string                      `json:"end_date"`
	CostCenterID   *int64                      `json:"cost_center_id,omitempty"`
	ProjectID      *int64                      `json:"project_id,omitempty"`
	Currency       string                      `json:"currency"`
	IncomeLines    []ERPFinancialStatementLine `json:"income_lines"`
	COGSLines      []ERPFinancialStatementLine `json:"cogs_lines"`
	ExpenseLines   []ERPFinancialStatementLine `json:"expense_lines"`
	TotalIncome    float64                     `json:"total_income"`
	TotalCOGS      float64                     `json:"total_cogs"`
	GrossProfit    float64                     `json:"gross_profit"`
	GrossMarginPct float64                     `json:"gross_margin_pct"`
	TotalExpenses  float64                     `json:"total_expenses"`
	FXGainLossNet  float64                     `json:"fx_gain_loss_net"`
	NetProfit      float64                     `json:"net_profit"`
	NetMarginPct   float64                     `json:"net_margin_pct"`
	MonthlySeries  []ERPPnLMonthPoint          `json:"monthly_series"`
}

type ERPBalanceSheetReport struct {
	AsOfDate                  string                      `json:"as_of_date"`
	Currency                  string                      `json:"currency"`
	AssetLines                []ERPFinancialStatementLine `json:"asset_lines"`
	LiabilityLines            []ERPFinancialStatementLine `json:"liability_lines"`
	EquityLines               []ERPFinancialStatementLine `json:"equity_lines"`
	TotalAssets               float64                     `json:"total_assets"`
	TotalLiabilities          float64                     `json:"total_liabilities"`
	TotalEquity               float64                     `json:"total_equity"`
	ProvisionalProfitLoss     float64                     `json:"provisional_profit_loss"`
	TotalLiabilitiesAndEquity float64                     `json:"total_liabilities_and_equity"`
	BalanceDiff               float64                     `json:"balance_diff"`
	IsBalanced                bool                        `json:"is_balanced"`
}

type ERPCashFlowAccountRow struct {
	BankAccountID   int64   `json:"bank_account_id"`
	BankAccountName string  `json:"bank_account_name"`
	AccountType     string  `json:"account_type"`
	Currency        string  `json:"currency"`
	OpeningBalance  float64 `json:"opening_balance"`
	PeriodInflow    float64 `json:"period_inflow"`
	PeriodOutflow   float64 `json:"period_outflow"`
	NetFlow         float64 `json:"net_flow"`
	ClosingBalance  float64 `json:"closing_balance"`
}

type ERPCashFlowMonthPoint struct {
	Month   string  `json:"month"`
	Inflow  float64 `json:"inflow"`
	Outflow float64 `json:"outflow"`
	NetFlow float64 `json:"net_flow"`
}

type ERPCashFlowReport struct {
	StartDate          string                  `json:"start_date"`
	EndDate            string                  `json:"end_date"`
	Currency           string                  `json:"currency"`
	OperatingInflow    float64                 `json:"operating_inflow"`
	OperatingOutflow   float64                 `json:"operating_outflow"`
	ExpenseOutflow     float64                 `json:"expense_outflow"`
	BankFeeOutflow     float64                 `json:"bank_fee_outflow"`
	InternalTransfer   float64                 `json:"internal_transfer"`
	NetOperatingFlow   float64                 `json:"net_operating_flow"`
	NetCashFlow        float64                 `json:"net_cash_flow"`
	OpeningCashBase    float64                 `json:"opening_cash_base"`
	ClosingCashBase    float64                 `json:"closing_cash_base"`
	Accounts           []ERPCashFlowAccountRow `json:"accounts"`
	MonthlySeries      []ERPCashFlowMonthPoint `json:"monthly_series"`
}

type ERPTrialBalanceRow struct {
	AccountID     int64   `json:"account_id"`
	AccountCode   string  `json:"account_code"`
	AccountName   string  `json:"account_name"`
	RootType      string  `json:"root_type"`
	OpeningDebit  float64 `json:"opening_debit"`
	OpeningCredit float64 `json:"opening_credit"`
	PeriodDebit   float64 `json:"period_debit"`
	PeriodCredit  float64 `json:"period_credit"`
	ClosingDebit  float64 `json:"closing_debit"`
	ClosingCredit float64 `json:"closing_credit"`
}

type ERPTrialBalanceReport struct {
	StartDate          string               `json:"start_date"`
	EndDate            string               `json:"end_date"`
	Currency           string               `json:"currency"`
	Rows               []ERPTrialBalanceRow `json:"rows"`
	TotalOpeningDebit  float64              `json:"total_opening_debit"`
	TotalOpeningCredit float64              `json:"total_opening_credit"`
	TotalPeriodDebit   float64              `json:"total_period_debit"`
	TotalPeriodCredit  float64              `json:"total_period_credit"`
	TotalClosingDebit  float64              `json:"total_closing_debit"`
	TotalClosingCredit float64              `json:"total_closing_credit"`
	IsBalanced         bool                 `json:"is_balanced"`
}

type ERPFinanceSummaryKPIs struct {
	StartDate               string                  `json:"start_date"`
	EndDate                 string                  `json:"end_date"`
	Currency                string                  `json:"currency"`
	AROutstandingBase       float64                 `json:"ar_outstanding_base"`
	AROverdueBase           float64                 `json:"ar_overdue_base"`
	AROverdueCount          int                     `json:"ar_overdue_count"`
	APOutstandingBase       float64                 `json:"ap_outstanding_base"`
	APOverdueBase           float64                 `json:"ap_overdue_base"`
	APOverdueCount          int                     `json:"ap_overdue_count"`
	CashBalanceBase         float64                 `json:"cash_balance_base"`
	PeriodIncomeBase        float64                 `json:"period_income_base"`
	PeriodExpenseBase       float64                 `json:"period_expense_base"`
	PeriodNetProfitBase     float64                 `json:"period_net_profit_base"`
	RealizedFXGainLossBase  float64                 `json:"realized_fx_gain_loss_base"`
	PendingExpenseCount     int                     `json:"pending_expense_count"`
	PendingExpenseAmount    float64                 `json:"pending_expense_amount"`
	UnreconciledBankTxCount int                     `json:"unreconciled_bank_tx_count"`
	Access                  ERPFinanceAccessProfile `json:"access"`
}
