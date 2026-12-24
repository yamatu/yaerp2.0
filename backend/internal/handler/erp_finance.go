package handler

import (
	"database/sql"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/lib/pq"

	"yaerp/internal/model"
	"yaerp/internal/service"
	"yaerp/pkg/response"
)

type ERPFinanceHandler struct {
	svc *service.ERPFinanceService
}

func NewERPFinanceHandler(svc *service.ERPFinanceService) *ERPFinanceHandler {
	return &ERPFinanceHandler{svc: svc}
}

func (h *ERPFinanceHandler) RegisterRoutes(api *gin.RouterGroup, moduleGuard gin.HandlerFunc) {
	f := api.Group("/erp/finance")
	if moduleGuard != nil {
		f.Use(moduleGuard)
	}
	// Defense-in-depth read-only impersonation write guard
	f.Use(func(c *gin.Context) {
		if c.GetBool("impersonating") && !c.GetBool("impersonation_can_edit") {
			switch c.Request.Method {
			case http.MethodGet, http.MethodHead, http.MethodOptions:
			default:
				response.Forbidden(c, "当前附着模式为只读查看权限，不能修改对方财务数据")
				c.Abort()
				return
			}
		}
		c.Next()
	})
	{
		// Access profile
		f.GET("/access", h.GetAccessProfile)

		// Chart of Accounts (tree + CRUD)
		f.GET("/accounts", h.ListAccounts)
		f.POST("/accounts", h.CreateAccount)
		f.PUT("/accounts/:id", h.UpdateAccount)
		f.DELETE("/accounts/:id", h.DeleteAccount)

		// Cost Centers
		f.GET("/cost-centers", h.ListCostCenters)
		f.POST("/cost-centers", h.CreateCostCenter)
		f.PUT("/cost-centers/:id", h.UpdateCostCenter)
		f.DELETE("/cost-centers/:id", h.DeleteCostCenter)

		// Bank & Cash Accounts
		f.GET("/bank-accounts", h.ListBankAccounts)
		f.POST("/bank-accounts", h.CreateBankAccount)
		f.PUT("/bank-accounts/:id", h.UpdateBankAccount)
		f.DELETE("/bank-accounts/:id", h.DeleteBankAccount)

		// Payment Terms
		f.GET("/payment-terms", h.ListPaymentTerms)
		f.POST("/payment-terms", h.CreatePaymentTerm)
		f.PUT("/payment-terms/:id", h.UpdatePaymentTerm)
		f.DELETE("/payment-terms/:id", h.DeletePaymentTerm)

		// AR Invoices
		f.GET("/ar-invoices", h.ListARInvoices)
		f.POST("/ar-invoices", h.CreateARInvoice)
		f.POST("/ar-invoices/from-trade-order/:orderId", h.SyncARFromTradeOrder)
		f.GET("/ar-invoices/:id", h.GetARInvoice)
		f.PUT("/ar-invoices/:id", h.UpdateARInvoice)
		f.DELETE("/ar-invoices/:id", h.DeleteARInvoice)
		f.POST("/ar-invoices/:id/submit", h.SubmitARInvoice)
		f.POST("/ar-invoices/:id/cancel", h.CancelARInvoice)
		f.POST("/ar-invoices/:id/credit-note", h.CreateARCreditNote)

		// AP Bills
		f.GET("/ap-bills", h.ListAPBills)
		f.POST("/ap-bills", h.CreateAPBill)
		f.POST("/ap-bills/from-trade-order/:orderId", h.SyncAPFromTradeOrder)
		f.GET("/ap-bills/:id", h.GetAPBill)
		f.PUT("/ap-bills/:id", h.UpdateAPBill)
		f.DELETE("/ap-bills/:id", h.DeleteAPBill)
		f.POST("/ap-bills/:id/submit", h.SubmitAPBill)
		f.POST("/ap-bills/:id/cancel", h.CancelAPBill)
		f.POST("/ap-bills/:id/hold", h.HoldAPBill)

		// Multi-Currency Payments & Allocations
		f.GET("/payments", h.ListPayments)
		f.POST("/payments", h.CreatePayment)
		f.GET("/payments/:id", h.GetPayment)
		f.PUT("/payments/:id", h.UpdatePayment)
		f.DELETE("/payments/:id", h.DeletePayment)
		f.POST("/payments/:id/submit", h.SubmitPayment)
		f.POST("/payments/:id/cancel", h.CancelPayment)

		// Double-Entry Journal Entries
		f.GET("/journal-entries", h.ListJournalEntries)
		f.POST("/journal-entries", h.CreateJournalEntry)
		f.GET("/journal-entries/:id", h.GetJournalEntry)
		f.PUT("/journal-entries/:id", h.UpdateJournalEntry)
		f.DELETE("/journal-entries/:id", h.DeleteJournalEntry)
		f.POST("/journal-entries/:id/submit", h.SubmitJournalEntry)
		f.POST("/journal-entries/:id/reverse", h.ReverseJournalEntry)

		// Expense Claims
		f.GET("/expense-claims", h.ListExpenseClaims)
		f.POST("/expense-claims", h.CreateExpenseClaim)
		f.GET("/expense-claims/:id", h.GetExpenseClaim)
		f.PUT("/expense-claims/:id", h.UpdateExpenseClaim)
		f.DELETE("/expense-claims/:id", h.DeleteExpenseClaim)
		f.POST("/expense-claims/:id/submit", h.SubmitExpenseClaim)
		f.POST("/expense-claims/:id/pay", h.PayExpenseClaim)

		// Bank Transactions & Reconciliation
		f.GET("/bank-transactions", h.ListBankTransactions)
		f.POST("/bank-transactions", h.CreateBankTransaction)
		f.POST("/bank-transactions/import", h.ImportBankTransactions)
		f.POST("/bank-transactions/:id/reconcile", h.ReconcileBankTransaction)

		// Budgets
		f.GET("/budgets", h.ListBudgets)
		f.POST("/budgets", h.CreateBudget)
		f.POST("/budgets/check", h.CheckBudgetUtilization)
		f.PUT("/budgets/:id", h.UpdateBudget)
		f.DELETE("/budgets/:id", h.DeleteBudget)

		// Dunning (Overdue Alerts & Notices)
		f.GET("/dunning", h.GetDunningOverview)
		f.POST("/dunning", h.CreateDunningNotice)
		f.POST("/dunning/:id/resolve", h.ResolveDunningNotice)

		// FX Revaluations
		f.GET("/fx-revaluations", h.ListFXRevaluations)
		f.POST("/fx-revaluations", h.RunFXRevaluation)

		// Real SQL Financial Reports
		f.GET("/reports/ar-aging", h.ReportARAging)
		f.GET("/reports/ap-aging", h.ReportAPAging)
		f.GET("/reports/pnl", h.ReportPnL)
		f.GET("/reports/balance-sheet", h.ReportBalanceSheet)
		f.GET("/reports/cash-flow", h.ReportCashFlow)
		f.GET("/reports/trial-balance", h.ReportTrialBalance)
		f.GET("/reports/summary", h.ReportSummary)
	}
}

func financeActorIDs(c *gin.Context) (int64, int64) {
	userID := c.GetInt64("user_id")
	realUserID := c.GetInt64("real_user_id")
	if realUserID == 0 {
		realUserID = userID
	}
	return userID, realUserID
}

func parseFinanceID(c *gin.Context, param string) (int64, bool) {
	id, err := strconv.ParseInt(c.Param(param), 10, 64)
	if err != nil || id <= 0 {
		response.BadRequest(c, "无效的编号参数")
		return 0, false
	}
	return id, true
}

func finQueryInt64(c *gin.Context, key string) int64 {
	v, _ := strconv.ParseInt(strings.TrimSpace(c.Query(key)), 10, 64)
	return v
}

func finQueryInt64Ptr(c *gin.Context, key string) *int64 {
	v := finQueryInt64(c, key)
	if v <= 0 {
		return nil
	}
	return &v
}

func finQueryPageSize(c *gin.Context) (int, int) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	size, _ := strconv.Atoi(c.DefaultQuery("size", "50"))
	return page, size
}

func handleFinanceError(c *gin.Context, err error) {
	if err == nil {
		return
	}
	switch {
	case errors.Is(err, service.ErrERPModuleDisabled):
		response.ErrorCode(c, http.StatusForbidden, "MODULE_DISABLED", err.Error())
	case errors.Is(err, service.ErrERPPermissionDenied):
		response.Forbidden(c, err.Error())
	case errors.Is(err, service.ErrERPInvalidInput),
		errors.Is(err, service.ErrFinanceUnbalancedJournal),
		errors.Is(err, service.ErrFinanceJournalImmutable),
		errors.Is(err, service.ErrFinanceBudgetExceeded),
		errors.Is(err, service.ErrFinanceBillOnHold):
		response.BadRequest(c, err.Error())
	case errors.Is(err, service.ErrERPNotFound), errors.Is(err, sql.ErrNoRows):
		response.NotFound(c, "财务记录不存在或状态不允许操作")
	default:
		var pqErr *pq.Error
		if errors.As(err, &pqErr) {
			switch pqErr.Code {
			case "23505":
				response.Conflict(c, "编码、名称或单号已存在，请检查后重试")
				return
			case "23503":
				response.BadRequest(c, "关联引用记录不存在或正在被其他单据使用")
				return
			case "23514":
				response.BadRequest(c, "数据校验未通过（如金额或借贷平衡约束）")
				return
			}
		}
		response.ServerError(c, err.Error())
	}
}

// ============================================================================
// Access & Masters (Accounts, Cost Centers, Bank Accounts, Payment Terms)
// ============================================================================

func (h *ERPFinanceHandler) GetAccessProfile(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	prof, err := h.svc.GetAccessProfile(userID)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, prof)
}

func (h *ERPFinanceHandler) ListAccounts(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	rootType := c.Query("root_type")
	enabledOnly := c.Query("enabled_only") == "true"
	asTree := c.Query("tree") == "true" || c.Query("view") == "tree"
	data, err := h.svc.ListAccounts(userID, rootType, enabledOnly, asTree)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) CreateAccount(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	var req model.ERPAccountInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "会计科目参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateAccount(userID, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) UpdateAccount(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	var req model.ERPAccountInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "会计科目参数格式有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateAccount(userID, id, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) DeleteAccount(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteAccount(userID, id); err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OKMsg(c, "已删除会计科目")
}

func (h *ERPFinanceHandler) ListCostCenters(c *gin.Context) {
	data, err := h.svc.ListCostCenters(c.Query("enabled_only") == "true")
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) CreateCostCenter(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	var req model.ERPCostCenterInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "成本中心参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateCostCenter(userID, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) UpdateCostCenter(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	var req model.ERPCostCenterInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "成本中心参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateCostCenter(userID, id, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) DeleteCostCenter(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteCostCenter(userID, id); err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OKMsg(c, "已删除成本中心")
}

func (h *ERPFinanceHandler) ListBankAccounts(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	data, err := h.svc.ListBankAccounts(userID, c.Query("enabled_only") == "true")
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) CreateBankAccount(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	var req model.ERPBankAccountInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "资金账户参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateBankAccount(userID, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) UpdateBankAccount(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	var req model.ERPBankAccountInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "资金账户参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateBankAccount(userID, id, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) DeleteBankAccount(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteBankAccount(userID, id); err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OKMsg(c, "已删除资金账户")
}

func (h *ERPFinanceHandler) ListPaymentTerms(c *gin.Context) {
	data, err := h.svc.ListPaymentTerms(c.Query("enabled_only") == "true")
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) CreatePaymentTerm(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	var req model.ERPPaymentTermInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "付款条件参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreatePaymentTerm(userID, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) UpdatePaymentTerm(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	var req model.ERPPaymentTermInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "付款条件参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdatePaymentTerm(userID, id, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) DeletePaymentTerm(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeletePaymentTerm(userID, id); err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OKMsg(c, "已删除付款条件模板")
}

// ============================================================================
// AR Invoices Handlers
// ============================================================================

func (h *ERPFinanceHandler) ListARInvoices(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	page, size := finQueryPageSize(c)
	list, total, err := h.svc.ListARInvoices(userID, model.ERPARInvoiceFilter{
		Search:       c.Query("search"),
		Status:       c.Query("status"),
		InvoiceType:  c.Query("invoice_type"),
		CustomerID:   finQueryInt64(c, "customer_id"),
		TradeOrderID: finQueryInt64(c, "trade_order_id"),
		OwnerID:      finQueryInt64(c, "owner_id"),
		StartDate:    c.Query("start_date"),
		EndDate:      c.Query("end_date"),
		Page:         page,
		Size:         size,
	})
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPFinanceHandler) GetARInvoice(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetARInvoice(c.Request.Context(), userID, id)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) CreateARInvoice(c *gin.Context) {
	userID, realUserID := financeActorIDs(c)
	var req model.ERPARInvoiceInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "应收发票参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateARInvoice(c.Request.Context(), userID, realUserID, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) UpdateARInvoice(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	var req model.ERPARInvoiceInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "应收发票参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateARInvoice(c.Request.Context(), userID, id, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) DeleteARInvoice(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteARInvoice(userID, id); err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OKMsg(c, "已删除草稿应收发票")
}

func (h *ERPFinanceHandler) SubmitARInvoice(c *gin.Context) {
	userID, realUserID := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.SubmitARInvoice(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) CancelARInvoice(c *gin.Context) {
	userID, realUserID := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.CancelARInvoice(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) CreateARCreditNote(c *gin.Context) {
	userID, realUserID := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	var req model.CreateARCreditNoteRequest
	_ = c.ShouldBindJSON(&req)
	data, err := h.svc.CreateARCreditNote(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) SyncARFromTradeOrder(c *gin.Context) {
	userID, realUserID := financeActorIDs(c)
	orderID, ok := parseFinanceID(c, "orderId")
	if !ok {
		return
	}
	var req model.SyncARFromTradeOrderRequest
	_ = c.ShouldBindJSON(&req)
	data, err := h.svc.SyncARInvoiceFromTradeOrder(c.Request.Context(), userID, realUserID, orderID, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// AP Bills Handlers
// ============================================================================

func (h *ERPFinanceHandler) ListAPBills(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	page, size := finQueryPageSize(c)
	list, total, err := h.svc.ListAPBills(userID, model.ERPAPBillFilter{
		Search:          c.Query("search"),
		Status:          c.Query("status"),
		BillType:        c.Query("bill_type"),
		SupplierID:      finQueryInt64(c, "supplier_id"),
		TradeOrderID:    finQueryInt64(c, "trade_order_id"),
		PurchaseOrderID: finQueryInt64(c, "purchase_order_id"),
		StartDate:       c.Query("start_date"),
		EndDate:         c.Query("end_date"),
		Page:            page,
		Size:            size,
	})
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPFinanceHandler) GetAPBill(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetAPBill(c.Request.Context(), userID, id)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) CreateAPBill(c *gin.Context) {
	userID, realUserID := financeActorIDs(c)
	var req model.ERPAPBillInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "应付账单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateAPBill(c.Request.Context(), userID, realUserID, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) UpdateAPBill(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	var req model.ERPAPBillInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "应付账单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateAPBill(c.Request.Context(), userID, id, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) DeleteAPBill(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteAPBill(userID, id); err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OKMsg(c, "已删除草稿应付账单")
}

func (h *ERPFinanceHandler) SubmitAPBill(c *gin.Context) {
	userID, realUserID := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.SubmitAPBill(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) CancelAPBill(c *gin.Context) {
	userID, realUserID := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.CancelAPBill(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) HoldAPBill(c *gin.Context) {
	userID, realUserID := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	var req model.HoldAPBillRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "暂扣参数有误: "+err.Error())
		return
	}
	data, err := h.svc.HoldAPBill(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) SyncAPFromTradeOrder(c *gin.Context) {
	userID, realUserID := financeActorIDs(c)
	orderID, ok := parseFinanceID(c, "orderId")
	if !ok {
		return
	}
	var req model.SyncAPFromTradeOrderRequest
	_ = c.ShouldBindJSON(&req)
	data, err := h.svc.SyncAPBillsFromTradeOrder(c.Request.Context(), userID, realUserID, orderID, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// Payments, Journal Entries, Expense Claims Handlers
// ============================================================================

func (h *ERPFinanceHandler) ListPayments(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	page, size := finQueryPageSize(c)
	list, total, err := h.svc.ListPayments(userID, model.ERPPaymentFilter{
		Search:        c.Query("search"),
		PaymentType:   c.Query("payment_type"),
		PartyType:     c.Query("party_type"),
		PartyID:       finQueryInt64(c, "party_id"),
		BankAccountID: finQueryInt64(c, "bank_account_id"),
		Status:        c.Query("status"),
		StartDate:     c.Query("start_date"),
		EndDate:       c.Query("end_date"),
		Page:          page,
		Size:          size,
	})
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPFinanceHandler) GetPayment(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetPayment(c.Request.Context(), userID, id)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) CreatePayment(c *gin.Context) {
	userID, realUserID := financeActorIDs(c)
	var req model.ERPPaymentInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "收付款单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreatePayment(c.Request.Context(), userID, realUserID, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) UpdatePayment(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	var req model.ERPPaymentInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "收付款单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdatePayment(c.Request.Context(), userID, id, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) DeletePayment(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeletePayment(userID, id); err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OKMsg(c, "已删除草稿收付款单")
}

func (h *ERPFinanceHandler) SubmitPayment(c *gin.Context) {
	userID, realUserID := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.SubmitPayment(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) CancelPayment(c *gin.Context) {
	userID, realUserID := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.CancelPayment(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) ListJournalEntries(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	page, size := finQueryPageSize(c)
	list, total, err := h.svc.ListJournalEntries(userID, model.ERPJournalFilter{
		Search:      c.Query("search"),
		VoucherType: c.Query("voucher_type"),
		Status:      c.Query("status"),
		AccountID:   finQueryInt64(c, "account_id"),
		StartDate:   c.Query("start_date"),
		EndDate:     c.Query("end_date"),
		Page:        page,
		Size:        size,
	})
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPFinanceHandler) GetJournalEntry(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetJournalEntry(c.Request.Context(), userID, id)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) CreateJournalEntry(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	var req model.ERPJournalEntryInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "记账凭证参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateJournalEntry(c.Request.Context(), userID, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) UpdateJournalEntry(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	var req model.ERPJournalEntryInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "记账凭证参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateJournalEntry(c.Request.Context(), userID, id, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) DeleteJournalEntry(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteJournalEntry(c.Request.Context(), userID, id); err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OKMsg(c, "已删除草稿凭证")
}

func (h *ERPFinanceHandler) SubmitJournalEntry(c *gin.Context) {
	userID, realUserID := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.SubmitJournalEntry(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) ReverseJournalEntry(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	var req model.ERPJournalReverseRequest
	_ = c.ShouldBindJSON(&req)
	data, err := h.svc.ReverseJournalEntry(c.Request.Context(), userID, id, req.Reason)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) ListExpenseClaims(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	page, size := finQueryPageSize(c)
	list, total, err := h.svc.ListExpenseClaims(userID, model.ERPExpenseClaimFilter{
		Search:      c.Query("search"),
		Status:      c.Query("status"),
		ApplicantID: finQueryInt64(c, "applicant_id"),
		StartDate:   c.Query("start_date"),
		EndDate:     c.Query("end_date"),
		Page:        page,
		Size:        size,
	})
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPFinanceHandler) GetExpenseClaim(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetExpenseClaim(c.Request.Context(), userID, id)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) CreateExpenseClaim(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	var req model.ERPExpenseClaimInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "费用报销单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateExpenseClaim(c.Request.Context(), userID, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) UpdateExpenseClaim(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	var req model.ERPExpenseClaimInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "费用报销单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateExpenseClaim(c.Request.Context(), userID, id, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) DeleteExpenseClaim(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteExpenseClaim(c.Request.Context(), userID, id); err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OKMsg(c, "已删除草稿费用报销单")
}

func (h *ERPFinanceHandler) SubmitExpenseClaim(c *gin.Context) {
	userID, realUserID := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.SubmitExpenseClaim(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) PayExpenseClaim(c *gin.Context) {
	userID, realUserID := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	var req model.PayExpenseClaimRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "报销打款参数有误: "+err.Error())
		return
	}
	data, err := h.svc.PayExpenseClaim(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// Bank Transactions, Budgets, Dunning, FX Revaluations Handlers
// ============================================================================

func (h *ERPFinanceHandler) ListBankTransactions(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	page, size := finQueryPageSize(c)
	list, total, err := h.svc.ListBankTransactions(
		userID,
		finQueryInt64(c, "bank_account_id"),
		c.Query("status"),
		c.Query("start_date"),
		c.Query("end_date"),
		page,
		size,
	)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPFinanceHandler) CreateBankTransaction(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	var req model.ERPBankTransactionInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "银行流水参数有误: "+err.Error())
		return
	}
	created, err := h.svc.CreateOrImportBankTransactions(c.Request.Context(), userID, []model.ERPBankTransactionInput{req}, req.BankAccountID, req.ImportBatch)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	if len(created) == 1 {
		response.OK(c, created[0])
		return
	}
	response.OK(c, created)
}

func (h *ERPFinanceHandler) ImportBankTransactions(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	var req model.ERPBankTransactionImportRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "批量导入银行流水参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateOrImportBankTransactions(c.Request.Context(), userID, req.Transactions, req.BankAccountID, req.ImportBatch)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) ReconcileBankTransaction(c *gin.Context) {
	userID, realUserID := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	var req model.ERPBankTransactionReconcileRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "对账参数有误: "+err.Error())
		return
	}
	data, err := h.svc.ReconcileBankTransaction(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) ListBudgets(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	fy, _ := strconv.Atoi(c.Query("fiscal_year"))
	data, err := h.svc.ListBudgets(userID, fy, c.Query("budget_against"), finQueryInt64(c, "target_id"))
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) CreateBudget(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	var req model.ERPBudgetInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "预算配置参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateBudget(userID, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) UpdateBudget(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	var req model.ERPBudgetInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "预算配置参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateBudget(userID, id, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) DeleteBudget(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteBudget(userID, id); err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OKMsg(c, "已删除预算")
}

func (h *ERPFinanceHandler) CheckBudgetUtilization(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	var req model.ERPBudgetCheckRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "预算校验参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CheckBudgetUtilization(c.Request.Context(), userID, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) GetDunningOverview(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	data, err := h.svc.GetDunningOverview(userID, c.Query("status"), finQueryInt64(c, "customer_id"))
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) CreateDunningNotice(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	var req model.ERPDunningInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "催款单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateDunningNotice(c.Request.Context(), userID, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) ResolveDunningNotice(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	id, ok := parseFinanceID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.ResolveDunningNotice(userID, id)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) ListFXRevaluations(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	data, err := h.svc.ListFXRevaluations(userID, c.Query("currency"))
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) RunFXRevaluation(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	var req model.ERPFXRevaluationInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "汇兑重估参数有误: "+err.Error())
		return
	}
	data, err := h.svc.RunFXRevaluation(c.Request.Context(), userID, &req)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// Real SQL Financial Reports Handlers
// ============================================================================

func (h *ERPFinanceHandler) ReportARAging(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	data, err := h.svc.GetARAgingReport(userID, c.Query("as_of_date"), finQueryInt64(c, "customer_id"))
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) ReportAPAging(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	data, err := h.svc.GetAPAgingReport(userID, c.Query("as_of_date"), finQueryInt64(c, "supplier_id"))
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) ReportPnL(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	data, err := h.svc.GetPnLReport(
		userID,
		c.Query("start_date"),
		c.Query("end_date"),
		finQueryInt64Ptr(c, "cost_center_id"),
		finQueryInt64Ptr(c, "project_id"),
	)
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) ReportBalanceSheet(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	data, err := h.svc.GetBalanceSheetReport(userID, c.Query("as_of_date"))
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) ReportCashFlow(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	data, err := h.svc.GetCashFlowReport(userID, c.Query("start_date"), c.Query("end_date"))
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) ReportTrialBalance(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	data, err := h.svc.GetTrialBalanceReport(userID, c.Query("start_date"), c.Query("end_date"))
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPFinanceHandler) ReportSummary(c *gin.Context) {
	userID, _ := financeActorIDs(c)
	data, err := h.svc.GetSummaryKPIs(userID, c.Query("start_date"), c.Query("end_date"))
	if err != nil {
		handleFinanceError(c, err)
		return
	}
	response.OK(c, data)
}
