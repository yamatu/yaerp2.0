package service

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"yaerp/internal/model"
	"yaerp/internal/repo"
)

var (
	ErrFinanceUnbalancedJournal = errors.New("凭证借贷不平衡（借方本位币合计必须等于贷方本位币合计，差额须小于 0.005）")
	ErrFinanceJournalImmutable  = errors.New("已过账或已冲销的记账凭证不可修改或删除，请使用红字冲销")
	ErrFinanceBudgetExceeded    = errors.New("超出成本中心或项目预算控制上限")
	ErrFinanceBillOnHold        = errors.New("该应付账单已暂扣付款，请先解除暂扣后再核销付款")
)

const financeBalanceTolerance = 0.005

// Compile-time checks against Wave 1 frozen contracts in erp_contracts.go.
var (
	_ FinanceGLPoster         = (*ERPFinanceService)(nil)
	_ ERPSearchProvider       = ((*ERPFinanceService)(nil)).SearchProvider
	_ ERPWorkspaceKPIProvider = ((*ERPFinanceService)(nil)).WorkspaceKPIProvider
	_ ERPWorkflowCallback     = ((*ERPFinanceService)(nil)).HandleWorkflowDecision
)

type ERPFinanceService struct {
	repo     *repo.ERPFinanceRepo
	platform ERPPlatformHooks
}

func NewERPFinanceService(financeRepo *repo.ERPFinanceRepo, platform ERPPlatformHooks) *ERPFinanceService {
	return &ERPFinanceService{
		repo:     financeRepo,
		platform: platform,
	}
}

func (s *ERPFinanceService) SetPlatformHooks(platform ERPPlatformHooks) {
	s.platform = platform
}

// ============================================================================
// Pure Accounting & RBAC Calculation Helpers (Exported for Unit Testing)
// ============================================================================

func financeRound4(v float64) float64 {
	return math.Round(v*10000) / 10000
}

func financeRound2(v float64) float64 {
	return math.Round(v*100) / 100
}

// ValidateJournalBalance verifies double-entry integrity in Go before DB commit.
func ValidateJournalBalance(lines []model.ERPJournalLine) (float64, float64, error) {
	if len(lines) < 2 {
		return 0, 0, fmt.Errorf("%w: 记账凭证至少需要两条分录", ErrERPInvalidInput)
	}
	var totalDebit, totalCredit float64
	for i, l := range lines {
		if l.AccountID <= 0 {
			return 0, 0, fmt.Errorf("%w: 第 %d 行未选择会计科目", ErrERPInvalidInput, i+1)
		}
		if l.DebitBase < 0 || l.CreditBase < 0 || l.DebitOrig < 0 || l.CreditOrig < 0 {
			return 0, 0, fmt.Errorf("%w: 第 %d 行借贷金额不能为负数", ErrERPInvalidInput, i+1)
		}
		if l.DebitBase > 0 && l.CreditBase > 0 {
			return 0, 0, fmt.Errorf("%w: 第 %d 行不能同时填写借方和贷方金额", ErrERPInvalidInput, i+1)
		}
		totalDebit += l.DebitBase
		totalCredit += l.CreditBase
	}
	totalDebit = financeRound4(totalDebit)
	totalCredit = financeRound4(totalCredit)
	if totalDebit <= 0 || totalCredit <= 0 {
		return totalDebit, totalCredit, fmt.Errorf("%w: 凭证借贷总额必须大于 0", ErrERPInvalidInput)
	}
	if math.Abs(totalDebit-totalCredit) >= financeBalanceTolerance {
		return totalDebit, totalCredit, fmt.Errorf("%w（借方 %.4f，贷方 %.4f，差额 %.4f）",
			ErrFinanceUnbalancedJournal, totalDebit, totalCredit, totalDebit-totalCredit)
	}
	return totalDebit, totalCredit, nil
}

// CalculateRealizedFXGainLoss computes realized FX Gain (+) or Loss (-) in CNY base currency.
// - For AR Receive: allocated * (paymentRate - invoiceRate). Positive = FX Gain (more CNY received).
// - For AP Pay:     allocated * (billRate - paymentRate).    Positive = FX Gain (less CNY paid).
func CalculateRealizedFXGainLoss(paymentType string, allocatedAmount, voucherRate, paymentRate float64) float64 {
	if allocatedAmount <= 0 || voucherRate <= 0 || paymentRate <= 0 {
		return 0
	}
	switch strings.ToLower(strings.TrimSpace(paymentType)) {
	case "receive":
		return financeRound4(allocatedAmount * (paymentRate - voucherRate))
	case "pay":
		return financeRound4(allocatedAmount * (voucherRate - paymentRate))
	default:
		return 0
	}
}

// ClassifyAgingBucket maps a due date against an as-of date into the 6 standard aging buckets:
// not_due (未到期) | 0-30 | 31-60 | 61-90 | 91-120 | 120+
func ClassifyAgingBucket(dueDate, asOfDate time.Time) (string, int) {
	dueDay := time.Date(dueDate.Year(), dueDate.Month(), dueDate.Day(), 0, 0, 0, 0, time.UTC)
	asOfDay := time.Date(asOfDate.Year(), asOfDate.Month(), asOfDate.Day(), 0, 0, 0, 0, time.UTC)
	diff := int(asOfDay.Sub(dueDay).Hours() / 24)
	if diff <= 0 {
		return "not_due", 0
	}
	switch {
	case diff <= 30:
		return "0-30", diff
	case diff <= 60:
		return "31-60", diff
	case diff <= 90:
		return "61-90", diff
	case diff <= 120:
		return "91-120", diff
	default:
		return "120+", diff
	}
}

func finAddToAgingBuckets(b *model.ERPAgingBuckets, bucket string, amount float64) {
	switch bucket {
	case "not_due":
		b.NotDue = financeRound4(b.NotDue + amount)
	case "0-30":
		b.Days0To30 = financeRound4(b.Days0To30 + amount)
	case "31-60":
		b.Days31To60 = financeRound4(b.Days31To60 + amount)
	case "61-90":
		b.Days61To90 = financeRound4(b.Days61To90 + amount)
	case "91-120":
		b.Days91To120 = financeRound4(b.Days91To120 + amount)
	default:
		b.Days120Plus = financeRound4(b.Days120Plus + amount)
	}
	b.Total = financeRound4(b.Total + amount)
}

// BuildAgingReport aggregates open AR/AP vouchers into party-level and grand-total aging buckets.
func BuildAgingReport(reportType, asOfDate string, vouchers []model.ERPAgingVoucherRow) *model.ERPAgingReport {
	asOfTime := parseFinanceDate(asOfDate, time.Now())
	rep := &model.ERPAgingReport{
		ReportType: reportType,
		AsOfDate:   asOfTime.Format("2006-01-02"),
		Currency:   "CNY",
		Parties:    []model.ERPAgingPartyRow{},
	}

	partyMap := map[string]*model.ERPAgingPartyRow{}
	partyKeys := []string{}
	for _, v := range vouchers {
		dueTime := parseFinanceDate(v.DueDate, asOfTime)
		bucket, overdueDays := ClassifyAgingBucket(dueTime, asOfTime)
		v.Bucket = bucket
		v.OverdueDays = overdueDays
		if v.OutstandingBase == 0 && v.OutstandingAmount > 0 {
			rate := v.ExchangeRate
			if rate <= 0 {
				rate = 1
			}
			v.OutstandingBase = financeRound4(v.OutstandingAmount * rate)
		}

		finAddToAgingBuckets(&rep.Totals, bucket, v.OutstandingBase)

		key := fmt.Sprintf("name:%s", strings.TrimSpace(v.PartyName))
		if v.PartyID != nil && *v.PartyID > 0 {
			key = fmt.Sprintf("id:%d", *v.PartyID)
		}
		p, ok := partyMap[key]
		if !ok {
			name := strings.TrimSpace(v.PartyName)
			if name == "" {
				name = "未指定往来方"
			}
			p = &model.ERPAgingPartyRow{
				PartyID:   v.PartyID,
				PartyName: name,
				Vouchers:  []model.ERPAgingVoucherRow{},
			}
			partyMap[key] = p
			partyKeys = append(partyKeys, key)
		}
		p.InvoiceCount++
		finAddToAgingBuckets(&p.Buckets, bucket, v.OutstandingBase)
		p.Vouchers = append(p.Vouchers, v)
	}

	sort.Slice(partyKeys, func(i, j int) bool {
		return partyMap[partyKeys[i]].Buckets.Total > partyMap[partyKeys[j]].Buckets.Total
	})
	for _, k := range partyKeys {
		rep.Parties = append(rep.Parties, *partyMap[k])
	}
	return rep
}

// ResolveFinanceAccessProfile computes strict RBAC boundaries for finance endpoints.
// Enforces zero-leakage isolation:
// - Sales seats NEVER see AP bills, supplier costs, or company P&L/BS/GL.
// - Purchasing seats NEVER see AR invoices, customer payments, or customer margins.
// - Admin / finance_manager / finance_clerk / trade manager have full finance visibility.
func ResolveFinanceAccessProfile(
	userID int64,
	roleCodes []string,
	positionCodes []string,
	platformPerm *model.ERPEffectivePermission,
) model.ERPFinanceAccessProfile {
	roles := make(map[string]bool, len(roleCodes))
	for _, r := range roleCodes {
		roles[strings.ToLower(strings.TrimSpace(r))] = true
	}
	pos := make(map[string]bool, len(positionCodes))
	for _, p := range positionCodes {
		pos[strings.ToLower(strings.TrimSpace(p))] = true
	}

	prof := model.ERPFinanceAccessProfile{
		UserID:        userID,
		RoleCodes:     roleCodes,
		PositionCodes: positionCodes,
	}

	isAdmin := roles["admin"]
	isFinanceMgr := roles["finance_manager"] || pos["manager"]
	isFinanceClerk := roles["finance_clerk"]
	if isAdmin || isFinanceMgr {
		prof.IsAdmin = isAdmin
		prof.IsFinance = true
		prof.CanViewAR = true
		prof.CanManageAR = true
		prof.CanViewAP = true
		prof.CanManageAP = true
		prof.CanViewGL = true
		prof.CanManageGL = true
		prof.CanViewCash = true
		prof.CanManagePayments = true
		prof.CanCancel = true
		prof.CanViewProfit = true
		prof.CanApproveExpense = true
		prof.CanPayExpense = true
		return prof
	}
	if isFinanceClerk {
		prof.IsFinance = true
		prof.CanViewAR = true
		prof.CanManageAR = true
		prof.CanViewAP = true
		prof.CanManageAP = true
		prof.CanViewGL = true
		prof.CanManageGL = true
		prof.CanViewCash = true
		prof.CanManagePayments = true
		prof.CanCancel = platformPerm != nil && platformPerm.CanCancel
		prof.CanViewProfit = true
		prof.CanApproveExpense = false
		prof.CanPayExpense = true
		return prof
	}

	hasSales := roles["sales_manager"] || roles["sales_rep"] || pos["sales"] || pos["quotation"]
	hasPurchasing := roles["purchase_manager"] || pos["purchasing"] || pos["sourcing"]

	// Pure Sales isolation: AR only, strictly NO AP / supplier cost / GL / P&L.
	if hasSales && !hasPurchasing {
		prof.IsSalesOnly = true
		prof.CanViewAR = true
		prof.CanManageAR = roles["sales_manager"] || (platformPerm != nil && (platformPerm.CanCreate || platformPerm.CanWrite))
		prof.OnlyOwnAR = !roles["sales_manager"]
		prof.CanViewAP = false
		prof.CanManageAP = false
		prof.CanViewGL = false
		prof.CanManageGL = false
		prof.CanViewCash = false
		prof.CanManagePayments = false
		prof.CanViewProfit = false
		return prof
	}

	// Pure Purchasing isolation: AP only, strictly NO AR / customer margins / GL / P&L.
	if hasPurchasing && !hasSales {
		prof.IsPurchasingOnly = true
		prof.CanViewAP = true
		prof.CanManageAP = roles["purchase_manager"] || pos["purchasing"] || (platformPerm != nil && (platformPerm.CanCreate || platformPerm.CanWrite))
		prof.CanViewAR = false
		prof.CanManageAR = false
		prof.CanViewGL = false
		prof.CanManageGL = false
		prof.CanViewCash = false
		prof.CanManagePayments = false
		prof.CanViewProfit = false
		return prof
	}

	// Custom role configured in Wave 1 erp_role_permissions for finance
	if platformPerm != nil && platformPerm.CanRead {
		canPrice := platformPerm.CanViewPrice
		canCost := platformPerm.CanViewCost
		prof.CanViewAR = canPrice
		prof.CanManageAR = canPrice && (platformPerm.CanCreate || platformPerm.CanWrite)
		prof.OnlyOwnAR = platformPerm.OnlyOwn
		prof.CanViewAP = canCost
		prof.CanManageAP = canCost && (platformPerm.CanCreate || platformPerm.CanWrite)
		if canPrice && canCost {
			prof.IsFinance = true
			prof.CanViewGL = true
			prof.CanManageGL = platformPerm.CanWrite || platformPerm.CanSubmit
			prof.CanViewCash = true
			prof.CanManagePayments = platformPerm.CanSubmit
			prof.CanCancel = platformPerm.CanCancel
			prof.CanViewProfit = true
			prof.CanPayExpense = platformPerm.CanSubmit
		}
		return prof
	}

	return prof
}

func (s *ERPFinanceService) GetAccessProfile(userID int64) (model.ERPFinanceAccessProfile, error) {
	roleCodes, posCodes, err := s.repo.GetUserRoleAndPositionCodes(userID)
	if err != nil {
		return model.ERPFinanceAccessProfile{}, err
	}
	var platPerm *model.ERPEffectivePermission
	if s.platform != nil {
		perm, _ := s.platform.Authorize(userID, model.ERPModuleFinance, "*", "read")
		platPerm = perm
	}
	return ResolveFinanceAccessProfile(userID, roleCodes, posCodes, platPerm), nil
}

func (s *ERPFinanceService) requireARRead(userID int64) (model.ERPFinanceAccessProfile, error) {
	prof, err := s.GetAccessProfile(userID)
	if err != nil {
		return prof, err
	}
	if !prof.CanViewAR {
		return prof, fmt.Errorf("%w: 当前岗位/角色无权查看应收发票或客户账款数据", ErrERPPermissionDenied)
	}
	return prof, nil
}

func (s *ERPFinanceService) requireARWrite(userID int64) (model.ERPFinanceAccessProfile, error) {
	prof, err := s.GetAccessProfile(userID)
	if err != nil {
		return prof, err
	}
	if !prof.CanManageAR {
		return prof, fmt.Errorf("%w: 当前角色无权编辑或提交应收发票", ErrERPPermissionDenied)
	}
	return prof, nil
}

func (s *ERPFinanceService) requireAPRead(userID int64) (model.ERPFinanceAccessProfile, error) {
	prof, err := s.GetAccessProfile(userID)
	if err != nil {
		return prof, err
	}
	if !prof.CanViewAP {
		return prof, fmt.Errorf("%w: 当前岗位/角色无权查看应付账单或供应商成本数据", ErrERPPermissionDenied)
	}
	return prof, nil
}

func (s *ERPFinanceService) requireAPWrite(userID int64) (model.ERPFinanceAccessProfile, error) {
	prof, err := s.GetAccessProfile(userID)
	if err != nil {
		return prof, err
	}
	if !prof.CanManageAP {
		return prof, fmt.Errorf("%w: 当前角色无权编辑或提交应付账单", ErrERPPermissionDenied)
	}
	return prof, nil
}

func (s *ERPFinanceService) requireGLRead(userID int64) (model.ERPFinanceAccessProfile, error) {
	prof, err := s.GetAccessProfile(userID)
	if err != nil {
		return prof, err
	}
	if !prof.CanViewGL {
		return prof, fmt.Errorf("%w: 仅财务或管理员角色可查看总账与公司财务报表", ErrERPPermissionDenied)
	}
	return prof, nil
}

func (s *ERPFinanceService) requireGLWrite(userID int64) (model.ERPFinanceAccessProfile, error) {
	prof, err := s.GetAccessProfile(userID)
	if err != nil {
		return prof, err
	}
	if !prof.CanManageGL {
		return prof, fmt.Errorf("%w: 仅财务或管理员角色可维护会计凭证与科目", ErrERPPermissionDenied)
	}
	return prof, nil
}

func (s *ERPFinanceService) requireCashWrite(userID int64) (model.ERPFinanceAccessProfile, error) {
	prof, err := s.GetAccessProfile(userID)
	if err != nil {
		return prof, err
	}
	if !prof.CanManagePayments {
		return prof, fmt.Errorf("%w: 仅财务出纳或管理员可执行收付款核销与银行对账", ErrERPPermissionDenied)
	}
	return prof, nil
}

// ============================================================================
// FinanceGLPoster Implementation (Cross-Module Contract)
// ============================================================================

func (s *ERPFinanceService) GetAccountIDByCode(ctx context.Context, code string) (int64, error) {
	return s.repo.GetAccountIDByCodeTx(ctx, nil, code)
}

func (s *ERPFinanceService) nextDocNo(ctx context.Context, tx *sql.Tx, doctype, fallbackPrefix string) (string, error) {
	if s.platform != nil {
		if no, err := s.platform.NextDocNo(ctx, tx, doctype); err == nil && strings.TrimSpace(no) != "" {
			return no, nil
		}
	}
	return fmt.Sprintf("%s-%s-%04d", fallbackPrefix, time.Now().Format("20060102"), time.Now().UnixNano()%10000), nil
}

// PostJournalTx creates and validates a double-entry journal entry inside the caller's *sql.Tx.
// Enforces balance (< 0.005) BOTH in Go AND via SQL SUM inside the DB transaction!
func (s *ERPFinanceService) PostJournalTx(ctx context.Context, tx *sql.Tx, req model.ERPJournalPostRequest) (int64, error) {
	if len(req.Lines) < 2 {
		return 0, fmt.Errorf("%w: 总账凭证至少需要两条分录", ErrERPInvalidInput)
	}
	postingDate := req.PostingDate
	if postingDate.IsZero() {
		postingDate = time.Now()
	}
	voucherType := strings.TrimSpace(req.VoucherType)
	if voucherType == "" {
		voucherType = "manual"
	}
	currency := finNormalizeCurrency(req.Currency, "CNY")
	reqRate := req.ExchangeRate
	if reqRate <= 0 {
		reqRate = 1
	}

	lines := make([]model.ERPJournalLine, 0, len(req.Lines))
	for i, in := range req.Lines {
		acctID := in.AccountID
		if acctID <= 0 && strings.TrimSpace(in.AccountCode) != "" {
			resolved, err := s.repo.GetAccountIDByCodeTx(ctx, tx, in.AccountCode)
			if err != nil {
				return 0, fmt.Errorf("%w: 找不到会计科目编码 %s", ErrERPInvalidInput, in.AccountCode)
			}
			acctID = resolved
		}
		if acctID <= 0 {
			return 0, fmt.Errorf("%w: 第 %d 行缺少有效会计科目", ErrERPInvalidInput, i+1)
		}
		lineCurr := finNormalizeCurrency(in.Currency, currency)
		lineRate := in.ExchangeRate
		if lineRate <= 0 {
			lineRate = reqRate
		}
		debitOrig := financeRound4(in.Debit)
		creditOrig := financeRound4(in.Credit)
		debitBase := financeRound4(in.DebitBase)
		creditBase := financeRound4(in.CreditBase)
		if debitBase == 0 && debitOrig > 0 {
			debitBase = financeRound4(debitOrig * lineRate)
		}
		if creditBase == 0 && creditOrig > 0 {
			creditBase = financeRound4(creditOrig * lineRate)
		}
		if debitOrig == 0 && debitBase > 0 {
			debitOrig = financeRound4(debitBase / lineRate)
		}
		if creditOrig == 0 && creditBase > 0 {
			creditOrig = financeRound4(creditBase / lineRate)
		}
		if debitBase == 0 && creditBase == 0 {
			continue
		}
		lines = append(lines, model.ERPJournalLine{
			AccountID:    acctID,
			CostCenterID: in.CostCenterID,
			ProjectID:    in.ProjectID,
			PartyType:    strings.TrimSpace(in.PartyType),
			PartyID:      in.PartyID,
			Currency:     lineCurr,
			ExchangeRate: lineRate,
			DebitOrig:    debitOrig,
			CreditOrig:   creditOrig,
			DebitBase:    debitBase,
			CreditBase:   creditBase,
			Remarks:      strings.TrimSpace(in.Remarks),
		})
	}

	// Double-entry balance verification #1: Go layer
	totalDebit, totalCredit, err := ValidateJournalBalance(lines)
	if err != nil {
		return 0, err
	}

	voucherNo, err := s.nextDocNo(ctx, tx, "journal_entry", "JV")
	if err != nil {
		return 0, err
	}
	var createdBy *int64
	if req.ActorID > 0 {
		v := req.ActorID
		createdBy = &v
	}

	entry := &model.ERPJournalEntry{
		VoucherNo:   voucherNo,
		VoucherType: voucherType,
		PostingDate: postingDate.Format("2006-01-02"),
		Period:      postingDate.Format("2006-01"),
		SourceType:  strings.TrimSpace(req.RefDoctype),
		SourceID:    req.RefID,
		SourceNo:    strings.TrimSpace(req.RefNo),
		Currency:    currency,
		TotalDebit:  totalDebit,
		TotalCredit: totalCredit,
		Status:      "draft",
		Remarks:     strings.TrimSpace(req.Remarks),
		CreatedBy:   createdBy,
		Lines:       lines,
	}
	if _, err := s.repo.CreateJournalEntryTx(ctx, tx, entry); err != nil {
		return 0, err
	}

	shouldPost := req.AutoSubmit || voucherType != "manual"
	if shouldPost {
		// Double-entry balance verification #2: DB transaction SQL SUM check
		dbDebit, dbCredit, err := s.repo.VerifyJournalBalanceTx(ctx, tx, entry.ID)
		if err != nil {
			return 0, err
		}
		if math.Abs(dbDebit-dbCredit) >= financeBalanceTolerance {
			return 0, fmt.Errorf("%w（数据库事务复核借方 %.4f，贷方 %.4f）", ErrFinanceUnbalancedJournal, dbDebit, dbCredit)
		}
		if err := s.repo.MarkJournalPostedTx(ctx, tx, entry.ID, dbDebit, dbCredit, req.ActorID); err != nil {
			return 0, err
		}
	}
	return entry.ID, nil
}

// ReverseJournalTx creates an immutable reversing journal entry with reversed_entry_id
// and marks the original posted journal as 'reversed' without modifying its lines.
func (s *ERPFinanceService) ReverseJournalTx(ctx context.Context, tx *sql.Tx, journalID int64, actorID int64, reason string) (int64, error) {
	orig, err := s.repo.GetJournalEntryByIDTx(ctx, tx, journalID, true)
	if err != nil {
		return 0, err
	}
	if orig.Status != "posted" {
		return 0, fmt.Errorf("%w: 仅已过账的凭证可以执行红字冲销（当前状态：%s）", ErrFinanceJournalImmutable, orig.Status)
	}
	if len(orig.Lines) < 2 {
		return 0, fmt.Errorf("%w: 原凭证分录为空，无法冲销", ErrERPInvalidInput)
	}

	revLines := make([]model.ERPJournalLine, 0, len(orig.Lines))
	for _, l := range orig.Lines {
		revLines = append(revLines, model.ERPJournalLine{
			AccountID:    l.AccountID,
			CostCenterID: l.CostCenterID,
			ProjectID:    l.ProjectID,
			PartyType:    l.PartyType,
			PartyID:      l.PartyID,
			Currency:     l.Currency,
			ExchangeRate: l.ExchangeRate,
			DebitOrig:    l.CreditOrig,
			CreditOrig:   l.DebitOrig,
			DebitBase:    l.CreditBase,
			CreditBase:   l.DebitBase,
			Remarks:      "红字冲销: " + l.Remarks,
		})
	}
	totalDebit, totalCredit, err := ValidateJournalBalance(revLines)
	if err != nil {
		return 0, err
	}

	revNo, err := s.nextDocNo(ctx, tx, "journal_entry", "JV")
	if err != nil {
		return 0, err
	}
	now := time.Now()
	var createdBy *int64
	if actorID > 0 {
		v := actorID
		createdBy = &v
	}
	revRemark := fmt.Sprintf("红字冲销原凭证 %s", orig.VoucherNo)
	if strings.TrimSpace(reason) != "" {
		revRemark += "：" + strings.TrimSpace(reason)
	}
	origID := orig.ID
	revEntry := &model.ERPJournalEntry{
		VoucherNo:       revNo,
		VoucherType:     "reversal",
		PostingDate:     now.Format("2006-01-02"),
		Period:          now.Format("2006-01"),
		SourceType:      orig.SourceType,
		SourceID:        orig.SourceID,
		SourceNo:        orig.SourceNo,
		ReversedEntryID: &origID,
		Currency:        orig.Currency,
		TotalDebit:      totalDebit,
		TotalCredit:     totalCredit,
		Status:          "draft",
		Remarks:         revRemark,
		CreatedBy:       createdBy,
		Lines:           revLines,
	}
	if _, err := s.repo.CreateJournalEntryTx(ctx, tx, revEntry); err != nil {
		return 0, err
	}
	dbDebit, dbCredit, err := s.repo.VerifyJournalBalanceTx(ctx, tx, revEntry.ID)
	if err != nil {
		return 0, err
	}
	if math.Abs(dbDebit-dbCredit) >= financeBalanceTolerance {
		return 0, ErrFinanceUnbalancedJournal
	}
	if err := s.repo.MarkJournalPostedTx(ctx, tx, revEntry.ID, dbDebit, dbCredit, actorID); err != nil {
		return 0, err
	}
	if err := s.repo.MarkJournalReversedTx(ctx, tx, orig.ID); err != nil {
		return 0, err
	}
	return revEntry.ID, nil
}

// ============================================================================
// 1. Accounts (Tree + CRUD), Cost Centers, Bank Accounts, Payment Terms
// ============================================================================

func (s *ERPFinanceService) ListAccounts(userID int64, rootType string, enabledOnly, asTree bool) ([]model.ERPAccount, error) {
	flat, err := s.repo.ListAccounts(rootType, enabledOnly)
	if err != nil {
		return nil, err
	}
	if !asTree {
		return flat, nil
	}
	return finBuildAccountTree(flat), nil
}

func finBuildAccountTree(flat []model.ERPAccount) []model.ERPAccount {
	byID := make(map[int64]*model.ERPAccount, len(flat))
	order := make([]int64, 0, len(flat))
	for i := range flat {
		node := flat[i]
		node.Children = []model.ERPAccount{}
		byID[node.ID] = &node
		order = append(order, node.ID)
	}
	childIDs := map[int64][]int64{}
	rootIDs := []int64{}
	for _, id := range order {
		n := byID[id]
		if n.ParentID != nil {
			if _, ok := byID[*n.ParentID]; ok {
				childIDs[*n.ParentID] = append(childIDs[*n.ParentID], id)
				continue
			}
		}
		rootIDs = append(rootIDs, id)
	}
	var materialize func(id int64) model.ERPAccount
	materialize = func(id int64) model.ERPAccount {
		n := *byID[id]
		kids := childIDs[id]
		n.Children = make([]model.ERPAccount, 0, len(kids))
		for _, cid := range kids {
			child := materialize(cid)
			n.Balance = financeRound4(n.Balance + child.Balance)
			n.Children = append(n.Children, child)
		}
		return n
	}
	roots := make([]model.ERPAccount, 0, len(rootIDs))
	for _, id := range rootIDs {
		roots = append(roots, materialize(id))
	}
	return roots
}

func (s *ERPFinanceService) CreateAccount(userID int64, in *model.ERPAccountInput) (*model.ERPAccount, error) {
	if _, err := s.requireGLWrite(userID); err != nil {
		return nil, err
	}
	a, err := finNormalizeAccountInput(in)
	if err != nil {
		return nil, err
	}
	return s.repo.CreateAccount(a)
}

func (s *ERPFinanceService) UpdateAccount(userID, id int64, in *model.ERPAccountInput) (*model.ERPAccount, error) {
	if _, err := s.requireGLWrite(userID); err != nil {
		return nil, err
	}
	a, err := finNormalizeAccountInput(in)
	if err != nil {
		return nil, err
	}
	return s.repo.UpdateAccount(id, a)
}

func (s *ERPFinanceService) DeleteAccount(userID, id int64) error {
	if _, err := s.requireGLWrite(userID); err != nil {
		return err
	}
	return s.repo.DeleteAccount(id)
}

func finNormalizeAccountInput(in *model.ERPAccountInput) (*model.ERPAccount, error) {
	if in == nil || strings.TrimSpace(in.Code) == "" || strings.TrimSpace(in.Name) == "" {
		return nil, fmt.Errorf("%w: 科目编码和名称不能为空", ErrERPInvalidInput)
	}
	rt := strings.ToLower(strings.TrimSpace(in.RootType))
	switch rt {
	case "asset", "liability", "equity", "income", "expense":
	default:
		return nil, fmt.Errorf("%w: 科目大类仅支持 asset/liability/equity/income/expense", ErrERPInvalidInput)
	}
	repType := strings.ToLower(strings.TrimSpace(in.ReportType))
	if repType == "" {
		if rt == "income" || rt == "expense" {
			repType = "profit_loss"
		} else {
			repType = "balance_sheet"
		}
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	sortOrder := in.SortOrder
	if sortOrder == 0 {
		sortOrder = 999
	}
	return &model.ERPAccount{
		Code:        strings.TrimSpace(in.Code),
		Name:        strings.TrimSpace(in.Name),
		ParentID:    in.ParentID,
		IsGroup:     in.IsGroup,
		RootType:    rt,
		ReportType:  repType,
		AccountType: strings.TrimSpace(in.AccountType),
		Currency:    finNormalizeCurrency(in.Currency, "CNY"),
		Enabled:     enabled,
		SortOrder:   sortOrder,
		Notes:       strings.TrimSpace(in.Notes),
	}, nil
}

func (s *ERPFinanceService) ListCostCenters(enabledOnly bool) ([]model.ERPCostCenter, error) {
	return s.repo.ListCostCenters(enabledOnly)
}

func (s *ERPFinanceService) CreateCostCenter(userID int64, in *model.ERPCostCenterInput) (*model.ERPCostCenter, error) {
	if _, err := s.requireGLWrite(userID); err != nil {
		return nil, err
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	return s.repo.CreateCostCenter(&model.ERPCostCenter{
		Code:         strings.TrimSpace(in.Code),
		Name:         strings.TrimSpace(in.Name),
		ParentID:     in.ParentID,
		DepartmentID: in.DepartmentID,
		IsGroup:      in.IsGroup,
		Enabled:      enabled,
		Notes:        strings.TrimSpace(in.Notes),
	})
}

func (s *ERPFinanceService) UpdateCostCenter(userID, id int64, in *model.ERPCostCenterInput) (*model.ERPCostCenter, error) {
	if _, err := s.requireGLWrite(userID); err != nil {
		return nil, err
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	return s.repo.UpdateCostCenter(id, &model.ERPCostCenter{
		Code:         strings.TrimSpace(in.Code),
		Name:         strings.TrimSpace(in.Name),
		ParentID:     in.ParentID,
		DepartmentID: in.DepartmentID,
		IsGroup:      in.IsGroup,
		Enabled:      enabled,
		Notes:        strings.TrimSpace(in.Notes),
	})
}

func (s *ERPFinanceService) DeleteCostCenter(userID, id int64) error {
	if _, err := s.requireGLWrite(userID); err != nil {
		return err
	}
	return s.repo.DeleteCostCenter(id)
}

func (s *ERPFinanceService) ListBankAccounts(userID int64, enabledOnly bool) ([]model.ERPBankAccount, error) {
	prof, err := s.GetAccessProfile(userID)
	if err != nil {
		return nil, err
	}
	if !prof.CanViewCash && !prof.CanViewAR && !prof.CanViewAP {
		return nil, fmt.Errorf("%w: 无权查看资金账户列表", ErrERPPermissionDenied)
	}
	list, err := s.repo.ListBankAccounts(enabledOnly)
	if err != nil {
		return nil, err
	}
	// Hide actual balances from non-finance/non-cash roles
	if !prof.CanViewCash {
		for i := range list {
			list[i].OpeningBalance = 0
			list[i].CurrentBalance = 0
		}
	}
	return list, nil
}

func (s *ERPFinanceService) CreateBankAccount(userID int64, in *model.ERPBankAccountInput) (*model.ERPBankAccount, error) {
	if _, err := s.requireGLWrite(userID); err != nil {
		return nil, err
	}
	acctType := strings.ToLower(strings.TrimSpace(in.AccountType))
	if acctType == "" {
		acctType = "bank"
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	glID := in.GLAccountID
	if glID == nil {
		code := model.FinanceAcctBankCNY
		if acctType == "cash" {
			code = model.FinanceAcctCash
		} else if acctType == "paypal" {
			code = model.FinanceAcctThirdPartyPay
		} else if !strings.EqualFold(finNormalizeCurrency(in.Currency, "CNY"), "CNY") {
			code = model.FinanceAcctBankFX
		}
		if resolved, err := s.repo.GetAccountIDByCodeTx(context.Background(), nil, code); err == nil {
			glID = &resolved
		}
	}
	return s.repo.CreateBankAccount(&model.ERPBankAccount{
		Name:           strings.TrimSpace(in.Name),
		AccountType:    acctType,
		BankName:       strings.TrimSpace(in.BankName),
		AccountNo:      strings.TrimSpace(in.AccountNo),
		Currency:       finNormalizeCurrency(in.Currency, "CNY"),
		GLAccountID:    glID,
		OpeningBalance: financeRound4(in.OpeningBalance),
		IsDefault:      in.IsDefault,
		Enabled:        enabled,
		Notes:          strings.TrimSpace(in.Notes),
	})
}

func (s *ERPFinanceService) UpdateBankAccount(userID, id int64, in *model.ERPBankAccountInput) (*model.ERPBankAccount, error) {
	if _, err := s.requireGLWrite(userID); err != nil {
		return nil, err
	}
	acctType := strings.ToLower(strings.TrimSpace(in.AccountType))
	if acctType == "" {
		acctType = "bank"
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	return s.repo.UpdateBankAccount(id, &model.ERPBankAccount{
		Name:        strings.TrimSpace(in.Name),
		AccountType: acctType,
		BankName:    strings.TrimSpace(in.BankName),
		AccountNo:   strings.TrimSpace(in.AccountNo),
		Currency:    finNormalizeCurrency(in.Currency, "CNY"),
		GLAccountID: in.GLAccountID,
		IsDefault:   in.IsDefault,
		Enabled:     enabled,
		Notes:       strings.TrimSpace(in.Notes),
	})
}

func (s *ERPFinanceService) DeleteBankAccount(userID, id int64) error {
	if _, err := s.requireGLWrite(userID); err != nil {
		return err
	}
	return s.repo.DeleteBankAccount(id)
}

func (s *ERPFinanceService) ListPaymentTerms(enabledOnly bool) ([]model.ERPPaymentTerm, error) {
	return s.repo.ListPaymentTerms(enabledOnly)
}

func (s *ERPFinanceService) CreatePaymentTerm(userID int64, in *model.ERPPaymentTermInput) (*model.ERPPaymentTerm, error) {
	if _, err := s.requireGLWrite(userID); err != nil {
		return nil, err
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	return s.repo.CreatePaymentTerm(&model.ERPPaymentTerm{
		Name:        strings.TrimSpace(in.Name),
		Description: strings.TrimSpace(in.Description),
		Terms:       in.Terms,
		Enabled:     enabled,
	})
}

func (s *ERPFinanceService) UpdatePaymentTerm(userID, id int64, in *model.ERPPaymentTermInput) (*model.ERPPaymentTerm, error) {
	if _, err := s.requireGLWrite(userID); err != nil {
		return nil, err
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	return s.repo.UpdatePaymentTerm(id, &model.ERPPaymentTerm{
		Name:        strings.TrimSpace(in.Name),
		Description: strings.TrimSpace(in.Description),
		Terms:       in.Terms,
		Enabled:     enabled,
	})
}

func (s *ERPFinanceService) DeletePaymentTerm(userID, id int64) error {
	if _, err := s.requireGLWrite(userID); err != nil {
		return err
	}
	return s.repo.DeletePaymentTerm(id)
}

// ============================================================================
// 2. AR Invoices CRUD, Submit, Cancel, Credit Note, 1-Click Trade Order Sync
// ============================================================================

func (s *ERPFinanceService) ListARInvoices(userID int64, f model.ERPARInvoiceFilter) ([]model.ERPARInvoice, int64, error) {
	prof, err := s.requireARRead(userID)
	if err != nil {
		return nil, 0, err
	}
	if prof.OnlyOwnAR {
		f.OwnerID = userID
	}
	return s.repo.ListARInvoices(f)
}

func (s *ERPFinanceService) GetARInvoice(ctx context.Context, userID, id int64) (*model.ERPARInvoice, error) {
	prof, err := s.requireARRead(userID)
	if err != nil {
		return nil, err
	}
	inv, err := s.repo.GetARInvoiceByIDTx(ctx, nil, id, false)
	if err != nil {
		return nil, err
	}
	if prof.OnlyOwnAR {
		ownerMatch := (inv.OwnerID != nil && *inv.OwnerID == userID) || (inv.CreatedBy != nil && *inv.CreatedBy == userID)
		if !ownerMatch {
			return nil, fmt.Errorf("%w: 仅可查看本人负责的应收发票", ErrERPPermissionDenied)
		}
	}
	return inv, nil
}

func (s *ERPFinanceService) buildARInvoiceModel(ctx context.Context, tx *sql.Tx, actorID int64, in *model.ERPARInvoiceInput) (*model.ERPARInvoice, error) {
	if in == nil || len(in.Items) == 0 {
		return nil, fmt.Errorf("%w: 应收发票至少需要一条明细行", ErrERPInvalidInput)
	}
	invType := strings.ToLower(strings.TrimSpace(in.InvoiceType))
	if invType == "" {
		invType = "invoice"
	}
	if invType != "invoice" && invType != "credit_note" {
		return nil, fmt.Errorf("%w: 发票类型仅支持 invoice 或 credit_note", ErrERPInvalidInput)
	}
	invDate := parseFinanceDate(in.InvoiceDate, time.Now())
	dueDate := parseFinanceDate(in.DueDate, invDate)
	currency := finNormalizeCurrency(in.Currency, "CNY")
	rate := in.ExchangeRate
	if rate <= 0 {
		if currency == "CNY" {
			rate = 1
		} else {
			rate, _ = s.repo.GetLatestCurrencyRate(ctx, tx, currency, "CNY")
		}
	}

	defaultIncomeID, _ := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctMainIncome)
	items := make([]model.ERPARInvoiceItem, 0, len(in.Items))
	var subtotal, taxTotal float64
	for i, it := range in.Items {
		lineAmt := financeRound4(it.Qty * it.UnitPrice)
		lineTax := financeRound4(lineAmt * it.TaxRate / 100.0)
		subtotal += lineAmt
		taxTotal += lineTax
		acctID := it.IncomeAccountID
		if acctID == nil && defaultIncomeID > 0 {
			v := defaultIncomeID
			acctID = &v
		}
		unit := strings.TrimSpace(it.Unit)
		if unit == "" {
			unit = "件"
		}
		items = append(items, model.ERPARInvoiceItem{
			LineNo:          i + 1,
			ItemID:          it.ItemID,
			SKU:             strings.TrimSpace(it.SKU),
			ItemName:        strings.TrimSpace(it.ItemName),
			Qty:             financeRound4(it.Qty),
			Unit:            unit,
			UnitPrice:       financeRound4(it.UnitPrice),
			TaxRate:         it.TaxRate,
			TaxAmount:       lineTax,
			LineAmount:      lineAmt,
			IncomeAccountID: acctID,
			Notes:           strings.TrimSpace(it.Notes),
		})
	}

	subtotal = financeRound4(subtotal)
	taxTotal = financeRound4(taxTotal)
	discount := math.Max(0, financeRound4(in.DiscountAmount))
	total := math.Max(0, financeRound4(subtotal+taxTotal-discount))
	baseTotal := financeRound4(total * rate)
	creditApplied := math.Max(0, math.Min(total, financeRound4(in.CreditAppliedAmount)))
	outstanding := math.Max(0, financeRound4(total-creditApplied))

	schedule := []model.ERPPaymentTermScheduleItem{}
	if in.PaymentTermID != nil && *in.PaymentTermID > 0 {
		if pt, err := s.repo.GetPaymentTermByID(*in.PaymentTermID); err == nil && pt != nil {
			maxDays := 0
			for _, t := range pt.Terms {
				if t.DueDays > maxDays {
					maxDays = t.DueDays
				}
				schedule = append(schedule, model.ERPPaymentTermScheduleItem{
					PortionPct: t.PortionPct,
					DueDays:    t.DueDays,
					Label:      t.Label,
					DueDate:    invDate.AddDate(0, 0, t.DueDays).Format("2006-01-02"),
					Amount:     financeRound2(outstanding * t.PortionPct / 100.0),
				})
			}
			if strings.TrimSpace(in.DueDate) == "" {
				dueDate = invDate.AddDate(0, 0, maxDays)
			}
		}
	}

	ownerID := in.OwnerID
	if ownerID == nil && actorID > 0 {
		v := actorID
		ownerID = &v
	}
	var createdBy *int64
	if actorID > 0 {
		v := actorID
		createdBy = &v
	}
	return &model.ERPARInvoice{
		InvoiceType:         invType,
		ReturnAgainstID:     in.ReturnAgainstID,
		CustomerID:          in.CustomerID,
		CustomerName:        strings.TrimSpace(in.CustomerName),
		TradeOrderID:        in.TradeOrderID,
		ProjectID:           in.ProjectID,
		OwnerID:             ownerID,
		CostCenterID:        in.CostCenterID,
		InvoiceDate:         invDate.Format("2006-01-02"),
		DueDate:             dueDate.Format("2006-01-02"),
		PaymentTermID:       in.PaymentTermID,
		Currency:            currency,
		ExchangeRate:        rate,
		Subtotal:            subtotal,
		TaxAmount:           taxTotal,
		DiscountAmount:      discount,
		TotalAmount:         total,
		BaseTotalAmount:     baseTotal,
		CreditAppliedAmount: creditApplied,
		PaidAmount:          0,
		OutstandingAmount:   outstanding,
		Status:              "draft",
		PaymentSchedule:     schedule,
		Notes:               strings.TrimSpace(in.Notes),
		CustomFields:        in.CustomFields,
		CreatedBy:           createdBy,
		Items:               items,
	}, nil
}

func (s *ERPFinanceService) CreateARInvoice(ctx context.Context, userID, realUserID int64, in *model.ERPARInvoiceInput) (*model.ERPARInvoice, error) {
	if _, err := s.requireARWrite(userID); err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	inv, err := s.buildARInvoiceModel(ctx, tx, userID, in)
	if err != nil {
		return nil, err
	}
	no, err := s.nextDocNo(ctx, tx, "ar_invoice", "AR")
	if err != nil {
		return nil, err
	}
	inv.InvoiceNo = no
	if _, err := s.repo.CreateARInvoiceTx(ctx, tx, inv); err != nil {
		return nil, err
	}
	if s.platform != nil {
		if inv.TradeOrderID != nil && *inv.TradeOrderID > 0 {
			_ = s.platform.RecordLink(ctx, tx, model.ERPDocumentLinkInput{
				SourceDoctype: "trade_order", SourceID: *inv.TradeOrderID,
				TargetDoctype: "ar_invoice", TargetID: inv.ID, TargetNo: inv.InvoiceNo,
				LinkType: "generated_from", CreatedBy: &userID,
			})
		}
		_ = s.platform.LogActivity(ctx, tx, model.ERPDocumentActivityInput{
			Doctype: "ar_invoice", DocID: inv.ID, DocNo: inv.InvoiceNo,
			ActivityType: "system", Content: fmt.Sprintf("创建应收发票 %s（%s %.2f）", inv.InvoiceNo, inv.Currency, inv.TotalAmount),
			ActorUserID: userID, RealActorUserID: realUserID,
		})
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetARInvoiceByIDTx(ctx, nil, inv.ID, false)
}

func (s *ERPFinanceService) UpdateARInvoice(ctx context.Context, userID, id int64, in *model.ERPARInvoiceInput) (*model.ERPARInvoice, error) {
	if _, err := s.requireARWrite(userID); err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	existing, err := s.repo.GetARInvoiceByIDTx(ctx, tx, id, true)
	if err != nil {
		return nil, err
	}
	if existing.Status != "draft" {
		return nil, fmt.Errorf("%w: 仅草稿状态的应收发票可修改", ErrERPInvalidInput)
	}
	inv, err := s.buildARInvoiceModel(ctx, tx, userID, in)
	if err != nil {
		return nil, err
	}
	inv.ID = id
	inv.InvoiceNo = existing.InvoiceNo
	if err := s.repo.UpdateDraftARInvoiceTx(ctx, tx, inv); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetARInvoiceByIDTx(ctx, nil, id, false)
}

func (s *ERPFinanceService) DeleteARInvoice(userID, id int64) error {
	if _, err := s.requireARWrite(userID); err != nil {
		return err
	}
	return s.repo.DeleteDraftARInvoice(id)
}

func (s *ERPFinanceService) SubmitARInvoice(ctx context.Context, userID, realUserID, id int64) (*model.ERPARInvoice, error) {
	if _, err := s.requireARWrite(userID); err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	if err := s.submitARInvoiceInTx(ctx, tx, userID, realUserID, id); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetARInvoiceByIDTx(ctx, nil, id, false)
}

func (s *ERPFinanceService) submitARInvoiceInTx(ctx context.Context, tx *sql.Tx, userID, realUserID, id int64) error {
	inv, err := s.repo.GetARInvoiceByIDTx(ctx, tx, id, true)
	if err != nil {
		return err
	}
	if inv.Status != "draft" {
		return fmt.Errorf("%w: 仅草稿状态的应收发票可以提交", ErrERPInvalidInput)
	}
	if inv.TotalAmount <= 0 {
		return fmt.Errorf("%w: 应收发票金额必须大于 0", ErrERPInvalidInput)
	}

	isCreditNote := inv.InvoiceType == "credit_note"
	arAcctID, err := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctAR)
	if err != nil {
		return fmt.Errorf("未找到应收账款科目(1122): %w", err)
	}
	defaultIncID, err := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctMainIncome)
	if err != nil {
		return fmt.Errorf("未找到主营业务收入科目(6001): %w", err)
	}

	rate := inv.ExchangeRate
	if rate <= 0 {
		rate = 1
	}
	totalBase := financeRound4(inv.TotalAmount * rate)
	creditBase := financeRound4(inv.CreditAppliedAmount * rate)
	arNetBase := financeRound4(totalBase - creditBase)
	taxBase := financeRound4(inv.TaxAmount * rate)
	netIncomeBase := financeRound4(totalBase - taxBase)

	var lines []model.ERPJournalLineInput
	addLine := func(acctID int64, isDebit bool, baseAmt float64, remark string) {
		if baseAmt <= 0.0001 {
			return
		}
		if isCreditNote {
			isDebit = !isDebit
		}
		l := model.ERPJournalLineInput{
			AccountID:    acctID,
			CostCenterID: inv.CostCenterID,
			ProjectID:    inv.ProjectID,
			PartyType:    "customer",
			PartyID:      inv.CustomerID,
			Currency:     inv.Currency,
			ExchangeRate: rate,
			Remarks:      remark,
		}
		if isDebit {
			l.Debit = financeRound4(baseAmt / rate)
			l.DebitBase = baseAmt
		} else {
			l.Credit = financeRound4(baseAmt / rate)
			l.CreditBase = baseAmt
		}
		lines = append(lines, l)
	}

	addLine(arAcctID, true, arNetBase, fmt.Sprintf("应收发票 %s - %s", inv.InvoiceNo, inv.CustomerName))
	if creditBase > 0 {
		advAcctID, err := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctCustomerAdvance)
		if err != nil {
			advAcctID = arAcctID
		}
		addLine(advAcctID, true, creditBase, fmt.Sprintf("客户挂账余额抵扣 %s", inv.InvoiceNo))
	}

	// Group revenue by income account while ensuring exact base sum == netIncomeBase
	acctSums := map[int64]float64{}
	acctOrder := []int64{}
	var rawLineSum float64
	for _, it := range inv.Items {
		aid := defaultIncID
		if it.IncomeAccountID != nil && *it.IncomeAccountID > 0 {
			aid = *it.IncomeAccountID
		}
		if _, exists := acctSums[aid]; !exists {
			acctOrder = append(acctOrder, aid)
		}
		acctSums[aid] += it.LineAmount
		rawLineSum += it.LineAmount
	}
	var allocatedIncBase float64
	for idx, aid := range acctOrder {
		var share float64
		if idx == len(acctOrder)-1 || rawLineSum <= 0 {
			share = financeRound4(netIncomeBase - allocatedIncBase)
		} else {
			share = financeRound4(netIncomeBase * (acctSums[aid] / rawLineSum))
			allocatedIncBase = financeRound4(allocatedIncBase + share)
		}
		addLine(aid, false, share, fmt.Sprintf("确认收入 %s", inv.InvoiceNo))
	}
	if taxBase > 0 {
		vatID, err := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctVATOutput)
		if err != nil {
			vatID = defaultIncID
		}
		addLine(vatID, false, taxBase, fmt.Sprintf("销项税额 %s", inv.InvoiceNo))
	}

	invID := inv.ID
	jeID, err := s.PostJournalTx(ctx, tx, model.ERPJournalPostRequest{
		PostingDate:  parseFinanceDate(inv.InvoiceDate, time.Now()),
		VoucherType:  "ar_invoice",
		RefDoctype:   "ar_invoice",
		RefID:        &invID,
		RefNo:        inv.InvoiceNo,
		Currency:     inv.Currency,
		ExchangeRate: rate,
		Remarks:      fmt.Sprintf("应收发票自动过账 %s (%s)", inv.InvoiceNo, inv.CustomerName),
		Lines:        lines,
		ActorID:      userID,
		AutoSubmit:   true,
	})
	if err != nil {
		return err
	}

	outstanding := math.Max(0, financeRound4(inv.TotalAmount-inv.CreditAppliedAmount-inv.PaidAmount))
	nextStatus := "unpaid"
	if isCreditNote {
		nextStatus = "returned"
		outstanding = 0
		if inv.ReturnAgainstID != nil && *inv.ReturnAgainstID > 0 {
			orig, err := s.repo.GetARInvoiceByIDTx(ctx, tx, *inv.ReturnAgainstID, true)
			if err == nil && orig != nil && orig.Status != "cancelled" && orig.Status != "draft" {
				newOut := math.Max(0, financeRound4(orig.OutstandingAmount-inv.TotalAmount))
				origStatus := orig.Status
				if newOut <= financeBalanceTolerance {
					origStatus = "returned"
					newOut = 0
				}
				_ = s.repo.UpdateARInvoicePaymentStateTx(ctx, tx, orig.ID, orig.PaidAmount, newOut, origStatus)
			}
		}
	} else if outstanding <= financeBalanceTolerance {
		nextStatus = "paid"
		outstanding = 0
	} else if parseFinanceDate(inv.DueDate, time.Now()).Before(finTodayUTC()) {
		nextStatus = "overdue"
	}

	if err := s.repo.MarkARInvoiceSubmittedTx(ctx, tx, inv.ID, nextStatus, outstanding, &jeID); err != nil {
		return err
	}
	if s.platform != nil {
		_ = s.platform.LogActivity(ctx, tx, model.ERPDocumentActivityInput{
			Doctype: "ar_invoice", DocID: inv.ID, DocNo: inv.InvoiceNo,
			ActivityType: "status_change", Content: fmt.Sprintf("提交应收发票并生成总账凭证 #%d", jeID),
			ActorUserID: userID, RealActorUserID: realUserID,
		})
	}
	return nil
}

func (s *ERPFinanceService) CancelARInvoice(ctx context.Context, userID, realUserID, id int64) (*model.ERPARInvoice, error) {
	prof, err := s.requireARWrite(userID)
	if err != nil {
		return nil, err
	}
	if !prof.CanCancel && !prof.IsAdmin {
		return nil, fmt.Errorf("%w: 当前角色无权取消已提交发票", ErrERPPermissionDenied)
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	inv, err := s.repo.GetARInvoiceByIDTx(ctx, tx, id, true)
	if err != nil {
		return nil, err
	}
	if inv.Status == "cancelled" {
		return nil, fmt.Errorf("%w: 发票已取消", ErrERPInvalidInput)
	}
	if inv.PaidAmount > financeBalanceTolerance {
		return nil, fmt.Errorf("%w: 该应收发票已核销收款 %.2f，请先取消关联收款单", ErrERPInvalidInput, inv.PaidAmount)
	}
	if inv.JournalEntryID != nil && *inv.JournalEntryID > 0 {
		if _, err := s.ReverseJournalTx(ctx, tx, *inv.JournalEntryID, userID, "取消应收发票 "+inv.InvoiceNo); err != nil {
			return nil, err
		}
	}
	if err := s.repo.MarkARInvoiceCancelledTx(ctx, tx, id); err != nil {
		return nil, err
	}
	if s.platform != nil {
		_ = s.platform.LogActivity(ctx, tx, model.ERPDocumentActivityInput{
			Doctype: "ar_invoice", DocID: id, DocNo: inv.InvoiceNo,
			ActivityType: "status_change", Content: "取消应收发票并自动红冲关联总账凭证",
			ActorUserID: userID, RealActorUserID: realUserID,
		})
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetARInvoiceByIDTx(ctx, nil, id, false)
}

func (s *ERPFinanceService) CreateARCreditNote(ctx context.Context, userID, realUserID, origInvoiceID int64, req *model.CreateARCreditNoteRequest) (*model.ERPARInvoice, error) {
	if _, err := s.requireARWrite(userID); err != nil {
		return nil, err
	}
	orig, err := s.repo.GetARInvoiceByIDTx(ctx, nil, origInvoiceID, false)
	if err != nil {
		return nil, err
	}
	if orig.Status == "draft" || orig.Status == "cancelled" || orig.InvoiceType != "invoice" {
		return nil, fmt.Errorf("%w: 仅已提交的正常应收发票可开具红字冲销单", ErrERPInvalidInput)
	}

	items := req.Items
	if len(items) == 0 {
		for _, it := range orig.Items {
			items = append(items, model.ERPARInvoiceItemInput{
				ItemID:          it.ItemID,
				SKU:             it.SKU,
				ItemName:        it.ItemName,
				Qty:             it.Qty,
				Unit:            it.Unit,
				UnitPrice:       it.UnitPrice,
				TaxRate:         it.TaxRate,
				IncomeAccountID: it.IncomeAccountID,
				Notes:           it.Notes,
			})
		}
	}
	invDate := req.InvoiceDate
	if strings.TrimSpace(invDate) == "" {
		invDate = time.Now().Format("2006-01-02")
	}
	notes := strings.TrimSpace(req.Notes)
	if notes == "" {
		notes = fmt.Sprintf("红字贷项通知单，冲销原发票 %s", orig.InvoiceNo)
	}
	created, err := s.CreateARInvoice(ctx, userID, realUserID, &model.ERPARInvoiceInput{
		InvoiceType:     "credit_note",
		ReturnAgainstID: &orig.ID,
		CustomerID:      orig.CustomerID,
		CustomerName:    orig.CustomerName,
		TradeOrderID:    orig.TradeOrderID,
		ProjectID:       orig.ProjectID,
		OwnerID:         orig.OwnerID,
		CostCenterID:    orig.CostCenterID,
		InvoiceDate:     invDate,
		DueDate:         invDate,
		Currency:        orig.Currency,
		ExchangeRate:    orig.ExchangeRate,
		Notes:           notes,
		Items:           items,
	})
	if err != nil {
		return nil, err
	}
	if req.AutoSubmit {
		return s.SubmitARInvoice(ctx, userID, realUserID, created.ID)
	}
	return created, nil
}

// SyncARInvoiceFromTradeOrder creates an AR Invoice directly from an existing trade_orders record,
// preserving credit_applied_amount, effective quantities, freight, payment fee, and Ordoro bundled pricing.
func (s *ERPFinanceService) SyncARInvoiceFromTradeOrder(ctx context.Context, userID, realUserID, orderID int64, req *model.SyncARFromTradeOrderRequest) (*model.ERPARInvoice, error) {
	if _, err := s.requireARWrite(userID); err != nil {
		return nil, err
	}
	if req == nil {
		req = &model.SyncARFromTradeOrderRequest{}
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	snap, err := s.repo.LoadTradeOrderForSync(ctx, tx, orderID)
	if err != nil {
		return nil, err
	}

	mainIncID, _ := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctMainIncome)
	otherIncID, _ := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctOtherIncome)
	if otherIncID == 0 {
		otherIncID = mainIncID
	}

	items := []model.ERPARInvoiceItemInput{}
	var lineFreightSum float64
	for _, it := range snap.Items {
		effQty := math.Max(0, it.Quantity-it.CancelledQuantity)
		if effQty <= 0 {
			continue
		}
		if it.QuotedPrice > 0 {
			var incPtr *int64
			if mainIncID > 0 {
				v := mainIncID
				incPtr = &v
			}
			items = append(items, model.ERPARInvoiceItemInput{
				SKU:             it.SKU,
				ItemName:        it.ProductName,
				Qty:             effQty,
				Unit:            it.Unit,
				UnitPrice:       it.QuotedPrice,
				IncomeAccountID: incPtr,
			})
		}
		lineFreightSum += math.Max(0, it.FreightAmount)
	}

	// Ordoro bundled pricing fallback when items carry no individual quoted prices
	if len(items) == 0 && snap.PricingMode == model.TradePricingModeOrdoroBundled && snap.OrdoroGrossAmount > 0 {
		netBundle := math.Max(0, financeRound4(snap.OrdoroGrossAmount-snap.PaymentFeeAmount))
		var incPtr *int64
		if mainIncID > 0 {
			v := mainIncID
			incPtr = &v
		}
		items = append(items, model.ERPARInvoiceItemInput{
			ItemName:        fmt.Sprintf("外贸打包货款 (%s)", snap.OrderNo),
			Qty:             1,
			Unit:            "单",
			UnitPrice:       netBundle,
			IncomeAccountID: incPtr,
		})
	} else if len(items) == 0 && snap.TotalAmount > 0 {
		var incPtr *int64
		if mainIncID > 0 {
			v := mainIncID
			incPtr = &v
		}
		items = append(items, model.ERPARInvoiceItemInput{
			ItemName:        fmt.Sprintf("外贸订单货款 (%s - %s)", snap.OrderNo, snap.Title),
			Qty:             1,
			Unit:            "单",
			UnitPrice:       math.Max(0, snap.TotalAmount-snap.PaymentFeeAmount),
			IncomeAccountID: incPtr,
		})
	}

	freightRevenue := lineFreightSum
	if strings.EqualFold(snap.FreightMode, "quoted") && snap.QuotedFreightAmount > 0 {
		freightRevenue += snap.QuotedFreightAmount
	}
	if freightRevenue > 0 {
		var incPtr *int64
		if otherIncID > 0 {
			v := otherIncID
			incPtr = &v
		}
		items = append(items, model.ERPARInvoiceItemInput{
			ItemName:        "对客报价运费",
			Qty:             1,
			Unit:            "项",
			UnitPrice:       financeRound4(freightRevenue),
			IncomeAccountID: incPtr,
		})
	}
	if snap.PaymentFeeAmount > 0 {
		var incPtr *int64
		if otherIncID > 0 {
			v := otherIncID
			incPtr = &v
		}
		items = append(items, model.ERPARInvoiceItemInput{
			ItemName:        "代收支付平台手续费 (PayPal/渠道费)",
			Qty:             1,
			Unit:            "项",
			UnitPrice:       financeRound4(snap.PaymentFeeAmount),
			IncomeAccountID: incPtr,
		})
	}
	if len(items) == 0 {
		return nil, fmt.Errorf("%w: 外贸订单 %s 暂无可开票的金额明细", ErrERPInvalidInput, snap.OrderNo)
	}

	rate := req.ExchangeRate
	if rate <= 0 {
		rate = snap.QuoteExchangeRateCNY
	}
	if rate <= 0 {
		if strings.EqualFold(snap.Currency, "CNY") {
			rate = 1
		} else {
			rate, _ = s.repo.GetLatestCurrencyRate(ctx, tx, snap.Currency, "CNY")
		}
	}

	custID := snap.CustomerID
	ownerID := snap.OwnerID
	notes := strings.TrimSpace(req.Notes)
	if notes == "" {
		notes = fmt.Sprintf("由外贸订单 %s 一键同步生成", snap.OrderNo)
	}
	inv, err := s.buildARInvoiceModel(ctx, tx, userID, &model.ERPARInvoiceInput{
		InvoiceType:         "invoice",
		CustomerID:          &custID,
		CustomerName:        snap.CustomerName,
		TradeOrderID:        &snap.ID,
		OwnerID:             &ownerID,
		CostCenterID:        req.CostCenterID,
		InvoiceDate:         req.InvoiceDate,
		DueDate:             req.DueDate,
		PaymentTermID:       req.PaymentTermID,
		Currency:            snap.Currency,
		ExchangeRate:        rate,
		CreditAppliedAmount: snap.CreditAppliedAmount, // Preserved!
		Notes:               notes,
		Items:               items,
	})
	if err != nil {
		return nil, err
	}
	no, err := s.nextDocNo(ctx, tx, "ar_invoice", "AR")
	if err != nil {
		return nil, err
	}
	inv.InvoiceNo = no
	if _, err := s.repo.CreateARInvoiceTx(ctx, tx, inv); err != nil {
		return nil, err
	}
	if s.platform != nil {
		_ = s.platform.RecordLink(ctx, tx, model.ERPDocumentLinkInput{
			SourceDoctype: "trade_order", SourceID: snap.ID, SourceNo: snap.OrderNo,
			TargetDoctype: "ar_invoice", TargetID: inv.ID, TargetNo: inv.InvoiceNo,
			LinkType: "generated_from", CreatedBy: &userID,
		})
	}
	if req.AutoSubmit {
		if err := s.submitARInvoiceInTx(ctx, tx, userID, realUserID, inv.ID); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetARInvoiceByIDTx(ctx, nil, inv.ID, false)
}

// ============================================================================
// 3. AP Bills CRUD, Submit, Cancel, Hold, 1-Click Sync from Trade Order
// ============================================================================

func (s *ERPFinanceService) ListAPBills(userID int64, f model.ERPAPBillFilter) ([]model.ERPAPBill, int64, error) {
	if _, err := s.requireAPRead(userID); err != nil {
		return nil, 0, err
	}
	return s.repo.ListAPBills(f)
}

func (s *ERPFinanceService) GetAPBill(ctx context.Context, userID, id int64) (*model.ERPAPBill, error) {
	if _, err := s.requireAPRead(userID); err != nil {
		return nil, err
	}
	return s.repo.GetAPBillByIDTx(ctx, nil, id, false)
}

func (s *ERPFinanceService) buildAPBillModel(ctx context.Context, tx *sql.Tx, actorID int64, in *model.ERPAPBillInput) (*model.ERPAPBill, error) {
	if in == nil || len(in.Items) == 0 {
		return nil, fmt.Errorf("%w: 应付账单至少需要一条明细行", ErrERPInvalidInput)
	}
	billType := strings.ToLower(strings.TrimSpace(in.BillType))
	if billType == "" {
		billType = "bill"
	}
	if billType != "bill" && billType != "debit_note" {
		return nil, fmt.Errorf("%w: 账单类型仅支持 bill 或 debit_note", ErrERPInvalidInput)
	}
	billDate := parseFinanceDate(in.BillDate, time.Now())
	dueDate := parseFinanceDate(in.DueDate, billDate)
	currency := finNormalizeCurrency(in.Currency, "CNY")
	rate := in.ExchangeRate
	if rate <= 0 {
		if currency == "CNY" {
			rate = 1
		} else {
			rate, _ = s.repo.GetLatestCurrencyRate(ctx, tx, currency, "CNY")
		}
	}

	defaultExpID, _ := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctMainCOGS)
	items := make([]model.ERPAPBillItem, 0, len(in.Items))
	var subtotal, taxTotal float64
	for i, it := range in.Items {
		lineAmt := financeRound4(it.Qty * it.UnitPrice)
		lineTax := financeRound4(lineAmt * it.TaxRate / 100.0)
		subtotal += lineAmt
		taxTotal += lineTax
		acctID := it.ExpenseAccountID
		if acctID == nil && defaultExpID > 0 {
			v := defaultExpID
			acctID = &v
		}
		unit := strings.TrimSpace(it.Unit)
		if unit == "" {
			unit = "件"
		}
		items = append(items, model.ERPAPBillItem{
			LineNo:           i + 1,
			ItemID:           it.ItemID,
			SKU:              strings.TrimSpace(it.SKU),
			ItemName:         strings.TrimSpace(it.ItemName),
			Qty:              financeRound4(it.Qty),
			Unit:             unit,
			UnitPrice:        financeRound4(it.UnitPrice),
			TaxRate:          it.TaxRate,
			TaxAmount:        lineTax,
			LineAmount:       lineAmt,
			ExpenseAccountID: acctID,
			Notes:            strings.TrimSpace(it.Notes),
		})
	}
	subtotal = financeRound4(subtotal)
	taxTotal = financeRound4(taxTotal)
	discount := math.Max(0, financeRound4(in.DiscountAmount))
	total := math.Max(0, financeRound4(subtotal+taxTotal-discount))
	baseTotal := financeRound4(total * rate)

	var createdBy *int64
	if actorID > 0 {
		v := actorID
		createdBy = &v
	}
	return &model.ERPAPBill{
		BillType:          billType,
		ReturnAgainstID:   in.ReturnAgainstID,
		SupplierID:        in.SupplierID,
		SupplierName:      strings.TrimSpace(in.SupplierName),
		SupplierInvoiceNo: strings.TrimSpace(in.SupplierInvoiceNo),
		TradeOrderID:      in.TradeOrderID,
		PurchaseOrderID:   in.PurchaseOrderID,
		ProjectID:         in.ProjectID,
		CostCenterID:      in.CostCenterID,
		BillDate:          billDate.Format("2006-01-02"),
		DueDate:           dueDate.Format("2006-01-02"),
		PaymentTermID:     in.PaymentTermID,
		Currency:          currency,
		ExchangeRate:      rate,
		Subtotal:          subtotal,
		TaxAmount:         taxTotal,
		DiscountAmount:    discount,
		TotalAmount:       total,
		BaseTotalAmount:   baseTotal,
		PaidAmount:        0,
		OutstandingAmount: total,
		OnHold:            in.OnHold,
		HoldReason:        strings.TrimSpace(in.HoldReason),
		Status:            "draft",
		Notes:             strings.TrimSpace(in.Notes),
		CustomFields:      in.CustomFields,
		CreatedBy:         createdBy,
		Items:             items,
	}, nil
}

func (s *ERPFinanceService) CreateAPBill(ctx context.Context, userID, realUserID int64, in *model.ERPAPBillInput) (*model.ERPAPBill, error) {
	if _, err := s.requireAPWrite(userID); err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	bill, err := s.buildAPBillModel(ctx, tx, userID, in)
	if err != nil {
		return nil, err
	}
	no, err := s.nextDocNo(ctx, tx, "ap_bill", "AP")
	if err != nil {
		return nil, err
	}
	bill.BillNo = no
	if _, err := s.repo.CreateAPBillTx(ctx, tx, bill); err != nil {
		return nil, err
	}
	if s.platform != nil {
		if bill.TradeOrderID != nil && *bill.TradeOrderID > 0 {
			_ = s.platform.RecordLink(ctx, tx, model.ERPDocumentLinkInput{
				SourceDoctype: "trade_order", SourceID: *bill.TradeOrderID,
				TargetDoctype: "ap_bill", TargetID: bill.ID, TargetNo: bill.BillNo,
				LinkType: "generated_from", CreatedBy: &userID,
			})
		}
		_ = s.platform.LogActivity(ctx, tx, model.ERPDocumentActivityInput{
			Doctype: "ap_bill", DocID: bill.ID, DocNo: bill.BillNo,
			ActivityType: "system", Content: fmt.Sprintf("创建应付账单 %s（%s %.2f）", bill.BillNo, bill.Currency, bill.TotalAmount),
			ActorUserID: userID, RealActorUserID: realUserID,
		})
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetAPBillByIDTx(ctx, nil, bill.ID, false)
}

func (s *ERPFinanceService) UpdateAPBill(ctx context.Context, userID, id int64, in *model.ERPAPBillInput) (*model.ERPAPBill, error) {
	if _, err := s.requireAPWrite(userID); err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	existing, err := s.repo.GetAPBillByIDTx(ctx, tx, id, true)
	if err != nil {
		return nil, err
	}
	if existing.Status != "draft" {
		return nil, fmt.Errorf("%w: 仅草稿状态的应付账单可修改", ErrERPInvalidInput)
	}
	bill, err := s.buildAPBillModel(ctx, tx, userID, in)
	if err != nil {
		return nil, err
	}
	bill.ID = id
	bill.BillNo = existing.BillNo
	if err := s.repo.UpdateDraftAPBillTx(ctx, tx, bill); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetAPBillByIDTx(ctx, nil, id, false)
}

func (s *ERPFinanceService) DeleteAPBill(userID, id int64) error {
	if _, err := s.requireAPWrite(userID); err != nil {
		return err
	}
	return s.repo.DeleteDraftAPBill(id)
}

func (s *ERPFinanceService) SubmitAPBill(ctx context.Context, userID, realUserID, id int64) (*model.ERPAPBill, error) {
	if _, err := s.requireAPWrite(userID); err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	warnings, err := s.submitAPBillInTx(ctx, tx, userID, realUserID, id)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	bill, err := s.repo.GetAPBillByIDTx(ctx, nil, id, false)
	if err != nil {
		return nil, err
	}
	bill.BudgetWarnings = warnings
	return bill, nil
}

func (s *ERPFinanceService) submitAPBillInTx(ctx context.Context, tx *sql.Tx, userID, realUserID, id int64) ([]string, error) {
	bill, err := s.repo.GetAPBillByIDTx(ctx, tx, id, true)
	if err != nil {
		return nil, err
	}
	if bill.Status != "draft" {
		return nil, fmt.Errorf("%w: 仅草稿状态的应付账单可以提交", ErrERPInvalidInput)
	}
	if bill.TotalAmount <= 0 {
		return nil, fmt.Errorf("%w: 应付账单金额必须大于 0", ErrERPInvalidInput)
	}

	isDebitNote := bill.BillType == "debit_note"
	apAcctID, err := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctAP)
	if err != nil {
		return nil, fmt.Errorf("未找到应付账款科目(2202): %w", err)
	}
	defaultExpID, err := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctMainCOGS)
	if err != nil {
		return nil, fmt.Errorf("未找到主营业务成本科目(6401): %w", err)
	}

	rate := bill.ExchangeRate
	if rate <= 0 {
		rate = 1
	}
	totalBase := financeRound4(bill.TotalAmount * rate)
	taxBase := financeRound4(bill.TaxAmount * rate)
	netExpBase := financeRound4(totalBase - taxBase)
	billTime := parseFinanceDate(bill.BillDate, time.Now())

	// Group expense accounts
	acctSums := map[int64]float64{}
	acctOrder := []int64{}
	var rawLineSum float64
	for _, it := range bill.Items {
		aid := defaultExpID
		if it.ExpenseAccountID != nil && *it.ExpenseAccountID > 0 {
			aid = *it.ExpenseAccountID
		}
		if _, exists := acctSums[aid]; !exists {
			acctOrder = append(acctOrder, aid)
		}
		acctSums[aid] += it.LineAmount
		rawLineSum += it.LineAmount
	}

	// Budget utilization check for normal bills
	var warnings []string
	if !isDebitNote {
		for _, aid := range acctOrder {
			amtBase := financeRound4(acctSums[aid] * rate)
			if bill.CostCenterID != nil && *bill.CostCenterID > 0 {
				res, bErr := s.checkBudgetTx(ctx, tx, billTime.Year(), "cost_center", *bill.CostCenterID, aid, amtBase)
				if bErr != nil {
					return nil, bErr
				}
				if res.Action == "stop" {
					return nil, fmt.Errorf("%w: %s", ErrFinanceBudgetExceeded, res.Message)
				}
				if res.Action == "warn" && res.Message != "" {
					warnings = append(warnings, res.Message)
				}
			}
			if bill.ProjectID != nil && *bill.ProjectID > 0 {
				res, bErr := s.checkBudgetTx(ctx, tx, billTime.Year(), "project", *bill.ProjectID, aid, amtBase)
				if bErr != nil {
					return nil, bErr
				}
				if res.Action == "stop" {
					return nil, fmt.Errorf("%w: %s", ErrFinanceBudgetExceeded, res.Message)
				}
				if res.Action == "warn" && res.Message != "" {
					warnings = append(warnings, res.Message)
				}
			}
		}
	}

	var lines []model.ERPJournalLineInput
	addLine := func(acctID int64, isDebit bool, baseAmt float64, remark string) {
		if baseAmt <= 0.0001 {
			return
		}
		if isDebitNote {
			isDebit = !isDebit
		}
		l := model.ERPJournalLineInput{
			AccountID:    acctID,
			CostCenterID: bill.CostCenterID,
			ProjectID:    bill.ProjectID,
			PartyType:    "supplier",
			PartyID:      bill.SupplierID,
			Currency:     bill.Currency,
			ExchangeRate: rate,
			Remarks:      remark,
		}
		if isDebit {
			l.Debit = financeRound4(baseAmt / rate)
			l.DebitBase = baseAmt
		} else {
			l.Credit = financeRound4(baseAmt / rate)
			l.CreditBase = baseAmt
		}
		lines = append(lines, l)
	}

	var allocatedExpBase float64
	for idx, aid := range acctOrder {
		var share float64
		if idx == len(acctOrder)-1 || rawLineSum <= 0 {
			share = financeRound4(netExpBase - allocatedExpBase)
		} else {
			share = financeRound4(netExpBase * (acctSums[aid] / rawLineSum))
			allocatedExpBase = financeRound4(allocatedExpBase + share)
		}
		addLine(aid, true, share, fmt.Sprintf("确认采购成本/费用 %s", bill.BillNo))
	}
	if taxBase > 0 {
		vatInID, err := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctVATInput)
		if err != nil {
			vatInID = defaultExpID
		}
		addLine(vatInID, true, taxBase, fmt.Sprintf("进项税额 %s", bill.BillNo))
	}
	addLine(apAcctID, false, totalBase, fmt.Sprintf("应付账单 %s - %s", bill.BillNo, bill.SupplierName))

	billID := bill.ID
	jeID, err := s.PostJournalTx(ctx, tx, model.ERPJournalPostRequest{
		PostingDate:  billTime,
		VoucherType:  "ap_bill",
		RefDoctype:   "ap_bill",
		RefID:        &billID,
		RefNo:        bill.BillNo,
		Currency:     bill.Currency,
		ExchangeRate: rate,
		Remarks:      fmt.Sprintf("应付账单自动过账 %s (%s)", bill.BillNo, bill.SupplierName),
		Lines:        lines,
		ActorID:      userID,
		AutoSubmit:   true,
	})
	if err != nil {
		return nil, err
	}

	outstanding := math.Max(0, financeRound4(bill.TotalAmount-bill.PaidAmount))
	nextStatus := "unpaid"
	if isDebitNote {
		nextStatus = "returned"
		outstanding = 0
	} else if bill.OnHold {
		nextStatus = "on_hold"
	} else if parseFinanceDate(bill.DueDate, time.Now()).Before(finTodayUTC()) {
		nextStatus = "overdue"
	}
	if err := s.repo.MarkAPBillSubmittedTx(ctx, tx, bill.ID, nextStatus, outstanding, &jeID); err != nil {
		return nil, err
	}
	if s.platform != nil {
		_ = s.platform.LogActivity(ctx, tx, model.ERPDocumentActivityInput{
			Doctype: "ap_bill", DocID: bill.ID, DocNo: bill.BillNo,
			ActivityType: "status_change", Content: fmt.Sprintf("提交应付账单并生成总账凭证 #%d", jeID),
			ActorUserID: userID, RealActorUserID: realUserID,
		})
	}
	return warnings, nil
}

func (s *ERPFinanceService) HoldAPBill(ctx context.Context, userID, realUserID, id int64, req *model.HoldAPBillRequest) (*model.ERPAPBill, error) {
	if _, err := s.requireAPWrite(userID); err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	bill, err := s.repo.GetAPBillByIDTx(ctx, tx, id, true)
	if err != nil {
		return nil, err
	}
	if bill.Status == "paid" || bill.Status == "cancelled" {
		return nil, fmt.Errorf("%w: 已付清或已取消的账单不可设置暂扣", ErrERPInvalidInput)
	}
	nextStatus := bill.Status
	if bill.Status != "draft" {
		if req.OnHold {
			nextStatus = "on_hold"
		} else if bill.PaidAmount > financeBalanceTolerance {
			nextStatus = "partial"
		} else if parseFinanceDate(bill.DueDate, time.Now()).Before(finTodayUTC()) {
			nextStatus = "overdue"
		} else {
			nextStatus = "unpaid"
		}
	}
	if err := s.repo.UpdateAPBillHoldTx(ctx, tx, id, req.OnHold, strings.TrimSpace(req.HoldReason), nextStatus); err != nil {
		return nil, err
	}
	if s.platform != nil {
		msg := "解除应付账单暂扣付款"
		if req.OnHold {
			msg = "设置应付账单暂扣付款"
			if strings.TrimSpace(req.HoldReason) != "" {
				msg += "：" + strings.TrimSpace(req.HoldReason)
			}
		}
		_ = s.platform.LogActivity(ctx, tx, model.ERPDocumentActivityInput{
			Doctype: "ap_bill", DocID: id, DocNo: bill.BillNo,
			ActivityType: "status_change", Content: msg,
			ActorUserID: userID, RealActorUserID: realUserID,
		})
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetAPBillByIDTx(ctx, nil, id, false)
}

func (s *ERPFinanceService) CancelAPBill(ctx context.Context, userID, realUserID, id int64) (*model.ERPAPBill, error) {
	prof, err := s.requireAPWrite(userID)
	if err != nil {
		return nil, err
	}
	if !prof.CanCancel && !prof.IsAdmin {
		return nil, fmt.Errorf("%w: 当前角色无权取消应付账单", ErrERPPermissionDenied)
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	bill, err := s.repo.GetAPBillByIDTx(ctx, tx, id, true)
	if err != nil {
		return nil, err
	}
	if bill.Status == "cancelled" {
		return nil, fmt.Errorf("%w: 账单已取消", ErrERPInvalidInput)
	}
	if bill.PaidAmount > financeBalanceTolerance {
		return nil, fmt.Errorf("%w: 该应付账单已核销付款 %.2f，请先取消关联付款单", ErrERPInvalidInput, bill.PaidAmount)
	}
	if bill.JournalEntryID != nil && *bill.JournalEntryID > 0 {
		if _, err := s.ReverseJournalTx(ctx, tx, *bill.JournalEntryID, userID, "取消应付账单 "+bill.BillNo); err != nil {
			return nil, err
		}
	}
	if err := s.repo.MarkAPBillCancelledTx(ctx, tx, id); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetAPBillByIDTx(ctx, nil, id, false)
}

// SyncAPBillsFromTradeOrder groups active procurement lines of a trade order by supplier & currency
// and creates AP bill(s) linked to the trade order (plus optional freight AP bill).
func (s *ERPFinanceService) SyncAPBillsFromTradeOrder(ctx context.Context, userID, realUserID, orderID int64, req *model.SyncAPFromTradeOrderRequest) (*model.SyncAPFromTradeOrderResult, error) {
	if _, err := s.requireAPWrite(userID); err != nil {
		return nil, err
	}
	if req == nil {
		req = &model.SyncAPFromTradeOrderRequest{}
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	snap, err := s.repo.LoadTradeOrderForSync(ctx, tx, orderID)
	if err != nil {
		return nil, err
	}
	cogsID, _ := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctMainCOGS)
	freightExpID, _ := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctFreightCOGS)
	if freightExpID == 0 {
		freightExpID = cogsID
	}

	type supGroup struct {
		supplierName string
		currency     string
		items        []model.ERPAPBillItemInput
	}
	groups := map[string]*supGroup{}
	orderKeys := []string{}
	filterSup := strings.TrimSpace(req.SupplierName)

	for _, it := range snap.Items {
		effQty := math.Max(0, it.Quantity-it.CancelledQuantity)
		if effQty <= 0 || it.PurchasePrice <= 0 {
			continue
		}
		supName := strings.TrimSpace(it.SupplierName)
		if supName == "" {
			supName = "默认采购供应商"
		}
		if filterSup != "" && !strings.EqualFold(supName, filterSup) {
			continue
		}
		curr := finNormalizeCurrency(it.PurchaseCurrency, "CNY")
		key := strings.ToLower(supName) + "|" + curr
		g, ok := groups[key]
		if !ok {
			g = &supGroup{supplierName: supName, currency: curr}
			groups[key] = g
			orderKeys = append(orderKeys, key)
		}
		var acctPtr *int64
		if cogsID > 0 {
			v := cogsID
			acctPtr = &v
		}
		g.items = append(g.items, model.ERPAPBillItemInput{
			SKU:              it.SKU,
			ItemName:         it.ProductName,
			Qty:              effQty,
			Unit:             it.Unit,
			UnitPrice:        it.PurchasePrice,
			ExpenseAccountID: acctPtr,
		})
	}

	if req.IncludeFreight && snap.ActualFreightAmount > 0 {
		fwdName := strings.TrimSpace(snap.ForwarderName)
		if fwdName == "" {
			fwdName = "国际物流/货代供应商"
		}
		curr := finNormalizeCurrency(snap.ActualFreightCurrency, "CNY")
		key := "__freight__|" + strings.ToLower(fwdName) + "|" + curr
		var acctPtr *int64
		if freightExpID > 0 {
			v := freightExpID
			acctPtr = &v
		}
		groups[key] = &supGroup{
			supplierName: fwdName,
			currency:     curr,
			items: []model.ERPAPBillItemInput{{
				ItemName:         fmt.Sprintf("外贸订单实际物流运费 (%s)", snap.OrderNo),
				Qty:              1,
				Unit:             "项",
				UnitPrice:        snap.ActualFreightAmount,
				ExpenseAccountID: acctPtr,
			}},
		}
		orderKeys = append(orderKeys, key)
	}

	if len(orderKeys) == 0 {
		return nil, fmt.Errorf("%w: 外贸订单 %s 暂无已录入采购单价的明细行", ErrERPInvalidInput, snap.OrderNo)
	}

	createdIDs := make([]int64, 0, len(orderKeys))
	for _, key := range orderKeys {
		g := groups[key]
		supID, canonicalName := s.repo.LookupSupplierByNameTx(ctx, tx, g.supplierName)
		if canonicalName == "" {
			canonicalName = g.supplierName
		}
		rate := 1.0
		if !strings.EqualFold(g.currency, "CNY") {
			if strings.HasPrefix(key, "__freight__|") && snap.ActualFreightToCNYRate > 0 {
				rate = snap.ActualFreightToCNYRate
			} else {
				rate, _ = s.repo.GetLatestCurrencyRate(ctx, tx, g.currency, "CNY")
			}
		}
		notes := strings.TrimSpace(req.Notes)
		if notes == "" {
			notes = fmt.Sprintf("由外贸订单 %s 采购明细一键同步生成", snap.OrderNo)
		}
		bill, err := s.buildAPBillModel(ctx, tx, userID, &model.ERPAPBillInput{
			BillType:      "bill",
			SupplierID:    supID,
			SupplierName:  canonicalName,
			TradeOrderID:  &snap.ID,
			CostCenterID:  req.CostCenterID,
			BillDate:      req.BillDate,
			DueDate:       req.DueDate,
			PaymentTermID: req.PaymentTermID,
			Currency:      g.currency,
			ExchangeRate:  rate,
			Notes:         notes,
			Items:         g.items,
		})
		if err != nil {
			return nil, err
		}
		no, err := s.nextDocNo(ctx, tx, "ap_bill", "AP")
		if err != nil {
			return nil, err
		}
		bill.BillNo = no
		if _, err := s.repo.CreateAPBillTx(ctx, tx, bill); err != nil {
			return nil, err
		}
		if s.platform != nil {
			_ = s.platform.RecordLink(ctx, tx, model.ERPDocumentLinkInput{
				SourceDoctype: "trade_order", SourceID: snap.ID, SourceNo: snap.OrderNo,
				TargetDoctype: "ap_bill", TargetID: bill.ID, TargetNo: bill.BillNo,
				LinkType: "generated_from", CreatedBy: &userID,
			})
		}
		if req.AutoSubmit {
			if _, err := s.submitAPBillInTx(ctx, tx, userID, realUserID, bill.ID); err != nil {
				return nil, err
			}
		}
		createdIDs = append(createdIDs, bill.ID)
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	res := &model.SyncAPFromTradeOrderResult{Bills: make([]model.ERPAPBill, 0, len(createdIDs))}
	for _, bid := range createdIDs {
		if b, err := s.repo.GetAPBillByIDTx(ctx, nil, bid, false); err == nil && b != nil {
			res.Bills = append(res.Bills, *b)
		}
	}
	if len(res.Bills) > 0 {
		first := res.Bills[0]
		res.Bill = &first
	}
	return res, nil
}

// ============================================================================
// 4. Multi-Currency Payments, Allocations & Realized FX Gain/Loss (660302)
// ============================================================================

func (s *ERPFinanceService) ListPayments(userID int64, f model.ERPPaymentFilter) ([]model.ERPPayment, int64, error) {
	prof, err := s.GetAccessProfile(userID)
	if err != nil {
		return nil, 0, err
	}
	if prof.IsSalesOnly {
		if f.PaymentType == "pay" || f.PaymentType == "internal_transfer" {
			return nil, 0, fmt.Errorf("%w: 销售角色不可查看供应商付款与资金调拨记录", ErrERPPermissionDenied)
		}
		f.PaymentType = "receive"
		f.PartyType = "customer"
	} else if prof.IsPurchasingOnly {
		if f.PaymentType == "receive" || f.PaymentType == "internal_transfer" {
			return nil, 0, fmt.Errorf("%w: 采购角色不可查看客户收款与资金调拨记录", ErrERPPermissionDenied)
		}
		f.PaymentType = "pay"
		f.PartyType = "supplier"
	} else if !prof.CanViewCash && !prof.CanViewAR && !prof.CanViewAP {
		return nil, 0, fmt.Errorf("%w: 当前角色无权查看收付款记录", ErrERPPermissionDenied)
	}
	return s.repo.ListPayments(f)
}

func (s *ERPFinanceService) GetPayment(ctx context.Context, userID, id int64) (*model.ERPPayment, error) {
	prof, err := s.GetAccessProfile(userID)
	if err != nil {
		return nil, err
	}
	p, err := s.repo.GetPaymentByIDTx(ctx, nil, id, false)
	if err != nil {
		return nil, err
	}
	if prof.IsSalesOnly && p.PaymentType != "receive" {
		return nil, fmt.Errorf("%w: 销售角色不可查看付款或内部调拨单", ErrERPPermissionDenied)
	}
	if prof.IsPurchasingOnly && p.PaymentType != "pay" {
		return nil, fmt.Errorf("%w: 采购角色不可查看客户收款或内部调拨单", ErrERPPermissionDenied)
	}
	if !prof.CanViewCash && !prof.CanViewAR && !prof.CanViewAP {
		return nil, fmt.Errorf("%w: 无权查看此收付款单", ErrERPPermissionDenied)
	}
	return p, nil
}

func (s *ERPFinanceService) buildPaymentModel(ctx context.Context, tx *sql.Tx, actorID int64, in *model.ERPPaymentInput) (*model.ERPPayment, error) {
	if in == nil || in.Amount <= 0 {
		return nil, fmt.Errorf("%w: 收付款金额必须大于 0", ErrERPInvalidInput)
	}
	pType := strings.ToLower(strings.TrimSpace(in.PaymentType))
	switch pType {
	case "receive":
		if in.ToBankAccountID == nil || *in.ToBankAccountID <= 0 {
			return nil, fmt.Errorf("%w: 收款单必须指定收款资金账户", ErrERPInvalidInput)
		}
	case "pay":
		if in.FromBankAccountID == nil || *in.FromBankAccountID <= 0 {
			return nil, fmt.Errorf("%w: 付款单必须指定付款资金账户", ErrERPInvalidInput)
		}
	case "internal_transfer":
		if in.FromBankAccountID == nil || *in.FromBankAccountID <= 0 || in.ToBankAccountID == nil || *in.ToBankAccountID <= 0 {
			return nil, fmt.Errorf("%w: 内部资金调拨必须同时指定转出与转入资金账户", ErrERPInvalidInput)
		}
		if *in.FromBankAccountID == *in.ToBankAccountID {
			return nil, fmt.Errorf("%w: 转出和转入资金账户不能相同", ErrERPInvalidInput)
		}
	default:
		return nil, fmt.Errorf("%w: 收付款类型仅支持 receive / pay / internal_transfer", ErrERPInvalidInput)
	}

	payDate := parseFinanceDate(in.PaymentDate, time.Now())
	currency := finNormalizeCurrency(in.Currency, "CNY")
	rate := in.ExchangeRate
	if rate <= 0 {
		if currency == "CNY" {
			rate = 1
		} else {
			rate, _ = s.repo.GetLatestCurrencyRate(ctx, tx, currency, "CNY")
		}
	}
	amount := financeRound4(in.Amount)
	baseAmount := financeRound4(amount * rate)
	fee := math.Max(0, financeRound4(in.FeeAmount))

	targetCurr := finNormalizeCurrency(in.TargetCurrency, currency)
	targetRate := in.TargetExchangeRate
	if targetRate <= 0 {
		if targetCurr == "CNY" {
			targetRate = 1
		} else if targetCurr == currency {
			targetRate = rate
		} else {
			targetRate, _ = s.repo.GetLatestCurrencyRate(ctx, tx, targetCurr, "CNY")
		}
	}
	targetAmt := financeRound4(in.TargetAmount)
	if pType == "internal_transfer" && targetAmt <= 0 {
		targetAmt = financeRound4(math.Max(0, baseAmount-fee*rate) / targetRate)
	}

	allocs := make([]model.ERPPaymentAllocation, 0, len(in.Allocations))
	var allocTotal float64
	for _, a := range in.Allocations {
		vt := strings.ToLower(strings.TrimSpace(a.VoucherType))
		switch vt {
		case "ar_invoice", "ap_bill", "expense_claim", "trade_order":
		default:
			return nil, fmt.Errorf("%w: 不支持的核销单据类型 %q", ErrERPInvalidInput, a.VoucherType)
		}
		allocTotal += a.AllocatedAmount
		allocs = append(allocs, model.ERPPaymentAllocation{
			VoucherType:         vt,
			VoucherID:           a.VoucherID,
			AllocatedAmount:     financeRound4(a.AllocatedAmount),
			VoucherExchangeRate: rate,
		})
	}
	if allocTotal > amount+financeBalanceTolerance {
		return nil, fmt.Errorf("%w: 核销明细金额合计 (%.2f) 不能超过本次收付款总额 (%.2f)", ErrERPInvalidInput, allocTotal, amount)
	}

	partyType := strings.ToLower(strings.TrimSpace(in.PartyType))
	if partyType == "" {
		if pType == "receive" {
			partyType = "customer"
		} else if pType == "pay" {
			partyType = "supplier"
		}
	}
	var createdBy *int64
	if actorID > 0 {
		v := actorID
		createdBy = &v
	}
	return &model.ERPPayment{
		PaymentType:        pType,
		PartyType:          partyType,
		PartyID:            in.PartyID,
		PartyName:          strings.TrimSpace(in.PartyName),
		PaymentDate:        payDate.Format("2006-01-02"),
		FromBankAccountID:  in.FromBankAccountID,
		ToBankAccountID:    in.ToBankAccountID,
		PaymentMethod:      strings.TrimSpace(in.PaymentMethod),
		Currency:           currency,
		ExchangeRate:       rate,
		Amount:             amount,
		BaseAmount:         baseAmount,
		TargetCurrency:     targetCurr,
		TargetExchangeRate: targetRate,
		TargetAmount:       targetAmt,
		FeeAmount:          fee,
		ReferenceNo:        strings.TrimSpace(in.ReferenceNo),
		AttachmentID:       in.AttachmentID,
		Status:             "draft",
		Remarks:            strings.TrimSpace(in.Remarks),
		CreatedBy:          createdBy,
		Allocations:        allocs,
	}, nil
}

func (s *ERPFinanceService) CreatePayment(ctx context.Context, userID, realUserID int64, in *model.ERPPaymentInput) (*model.ERPPayment, error) {
	if _, err := s.requireCashWrite(userID); err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	p, err := s.buildPaymentModel(ctx, tx, userID, in)
	if err != nil {
		return nil, err
	}
	no, err := s.nextDocNo(ctx, tx, "payment", "PAY")
	if err != nil {
		return nil, err
	}
	p.PaymentNo = no
	if _, err := s.repo.CreatePaymentTx(ctx, tx, p); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetPaymentByIDTx(ctx, nil, p.ID, false)
}

func (s *ERPFinanceService) UpdatePayment(ctx context.Context, userID, id int64, in *model.ERPPaymentInput) (*model.ERPPayment, error) {
	if _, err := s.requireCashWrite(userID); err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	existing, err := s.repo.GetPaymentByIDTx(ctx, tx, id, true)
	if err != nil {
		return nil, err
	}
	if existing.Status != "draft" {
		return nil, fmt.Errorf("%w: 仅草稿状态的收付款单可修改", ErrERPInvalidInput)
	}
	p, err := s.buildPaymentModel(ctx, tx, userID, in)
	if err != nil {
		return nil, err
	}
	p.ID = id
	p.PaymentNo = existing.PaymentNo
	if err := s.repo.UpdateDraftPaymentTx(ctx, tx, p); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetPaymentByIDTx(ctx, nil, id, false)
}

func (s *ERPFinanceService) DeletePayment(userID, id int64) error {
	if _, err := s.requireCashWrite(userID); err != nil {
		return err
	}
	return s.repo.DeleteDraftPayment(id)
}

func (s *ERPFinanceService) SubmitPayment(ctx context.Context, userID, realUserID, id int64) (*model.ERPPayment, error) {
	if _, err := s.requireCashWrite(userID); err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	if err := s.submitPaymentInTx(ctx, tx, userID, realUserID, id); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetPaymentByIDTx(ctx, nil, id, false)
}

func (s *ERPFinanceService) submitPaymentInTx(ctx context.Context, tx *sql.Tx, userID, realUserID, id int64) error {
	p, err := s.repo.GetPaymentByIDTx(ctx, tx, id, true)
	if err != nil {
		return err
	}
	if p.Status != "draft" {
		return fmt.Errorf("%w: 仅草稿状态的收付款单可以提交", ErrERPInvalidInput)
	}

	arAcctID, _ := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctAR)
	apAcctID, _ := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctAP)
	advRecvID, _ := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctCustomerAdvance)
	prepayID, _ := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctPrepayment)
	otherPayID, _ := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctOtherPayable)
	feeAcctID, _ := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctBankFee)
	fxAcctID, _ := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctFXGainLoss)
	defaultBankGL, _ := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctBankCNY)

	rate := p.ExchangeRate
	if rate <= 0 {
		rate = 1
	}
	var lines []model.ERPJournalLineInput
	var totalFXGainLoss float64

	switch p.PaymentType {
	case "receive":
		toBank, err := s.repo.GetBankAccountByIDTx(ctx, tx, *p.ToBankAccountID, true)
		if err != nil {
			return fmt.Errorf("收款资金账户不存在: %w", err)
		}
		bankGL := defaultBankGL
		if toBank.GLAccountID != nil && *toBank.GLAccountID > 0 {
			bankGL = *toBank.GLAccountID
		}
		netBankAmt := math.Max(0, financeRound4(p.Amount-p.FeeAmount))
		netBankBase := financeRound4(netBankAmt * rate)
		feeBase := financeRound4(p.FeeAmount * rate)

		lines = append(lines, model.ERPJournalLineInput{
			AccountID: bankGL, Currency: p.Currency, ExchangeRate: rate,
			Debit: netBankAmt, DebitBase: netBankBase,
			Remarks: fmt.Sprintf("收到 %s 货款 (%s)", p.PartyName, p.PaymentNo),
		})
		if feeBase > 0 && feeAcctID > 0 {
			lines = append(lines, model.ERPJournalLineInput{
				AccountID: feeAcctID, Currency: p.Currency, ExchangeRate: rate,
				Debit: p.FeeAmount, DebitBase: feeBase,
				Remarks: fmt.Sprintf("收款渠道/银行手续费 (%s)", p.PaymentNo),
			})
		}

		var allocatedOrig float64
		for i := range p.Allocations {
			al := &p.Allocations[i]
			if al.VoucherType == "ar_invoice" {
				inv, err := s.repo.GetARInvoiceByIDTx(ctx, tx, al.VoucherID, true)
				if err != nil {
					return fmt.Errorf("核销应收发票 #%d 不存在: %w", al.VoucherID, err)
				}
				if inv.Status == "draft" || inv.Status == "cancelled" {
					return fmt.Errorf("%w: 应收发票 %s 状态为 %s，不可核销", ErrERPInvalidInput, inv.InvoiceNo, inv.Status)
				}
				if al.AllocatedAmount > inv.OutstandingAmount+financeBalanceTolerance {
					return fmt.Errorf("%w: 核销金额 %.2f 超过发票 %s 未收余额 %.2f", ErrERPInvalidInput, al.AllocatedAmount, inv.InvoiceNo, inv.OutstandingAmount)
				}
				al.VoucherNo = inv.InvoiceNo
				al.VoucherExchangeRate = inv.ExchangeRate
				fx := CalculateRealizedFXGainLoss("receive", al.AllocatedAmount, inv.ExchangeRate, rate)
				al.FXGainLossBase = fx
				totalFXGainLoss = financeRound4(totalFXGainLoss + fx)

				arClearBase := financeRound4(al.AllocatedAmount * inv.ExchangeRate)
				lines = append(lines, model.ERPJournalLineInput{
					AccountID: arAcctID, PartyType: "customer", PartyID: inv.CustomerID,
					Currency: inv.Currency, ExchangeRate: inv.ExchangeRate,
					Credit: al.AllocatedAmount, CreditBase: arClearBase,
					Remarks: fmt.Sprintf("核销应收发票 %s", inv.InvoiceNo),
				})

				newPaid := financeRound4(inv.PaidAmount + al.AllocatedAmount)
				newOut := math.Max(0, financeRound4(inv.OutstandingAmount-al.AllocatedAmount))
				nextStatus := "partial"
				if newOut <= financeBalanceTolerance {
					nextStatus = "paid"
					newOut = 0
				}
				if err := s.repo.UpdateARInvoicePaymentStateTx(ctx, tx, inv.ID, newPaid, newOut, nextStatus); err != nil {
					return err
				}
				if nextStatus == "paid" {
					_ = s.repo.ResolveDunningByInvoiceTx(ctx, tx, inv.ID)
				}
				if s.platform != nil {
					_ = s.platform.RecordLink(ctx, tx, model.ERPDocumentLinkInput{
						SourceDoctype: "ar_invoice", SourceID: inv.ID, SourceNo: inv.InvoiceNo,
						TargetDoctype: "payment", TargetID: p.ID, TargetNo: p.PaymentNo,
						LinkType: "payment_allocation", CreatedBy: &userID,
					})
				}
			} else {
				// Direct trade_order or other receive
				al.VoucherExchangeRate = rate
				al.FXGainLossBase = 0
				lines = append(lines, model.ERPJournalLineInput{
					AccountID: arAcctID, PartyType: p.PartyType, PartyID: p.PartyID,
					Currency: p.Currency, ExchangeRate: rate,
					Credit: al.AllocatedAmount, CreditBase: financeRound4(al.AllocatedAmount * rate),
					Remarks: fmt.Sprintf("核销单据 %s #%d", al.VoucherType, al.VoucherID),
				})
			}
			allocatedOrig = financeRound4(allocatedOrig + al.AllocatedAmount)
		}

		if unalloc := financeRound4(p.Amount - allocatedOrig); unalloc > financeBalanceTolerance {
			creditAcct := advRecvID
			if creditAcct == 0 {
				creditAcct = arAcctID
			}
			lines = append(lines, model.ERPJournalLineInput{
				AccountID: creditAcct, PartyType: "customer", PartyID: p.PartyID,
				Currency: p.Currency, ExchangeRate: rate,
				Credit: unalloc, CreditBase: financeRound4(unalloc * rate),
				Remarks: fmt.Sprintf("预收/未核销客户款项 (%s)", p.PaymentNo),
			})
		}

		// Post Realized FX Gain/Loss to 660302
		if math.Abs(totalFXGainLoss) >= financeBalanceTolerance && fxAcctID > 0 {
			if totalFXGainLoss > 0 {
				// FX Gain -> Credit 660302
				lines = append(lines, model.ERPJournalLineInput{
					AccountID: fxAcctID, Currency: "CNY", ExchangeRate: 1,
					Credit: totalFXGainLoss, CreditBase: totalFXGainLoss,
					Remarks: fmt.Sprintf("收款结汇已实现汇兑收益 (%s)", p.PaymentNo),
				})
			} else {
				// FX Loss -> Debit 660302
				loss := -totalFXGainLoss
				lines = append(lines, model.ERPJournalLineInput{
					AccountID: fxAcctID, Currency: "CNY", ExchangeRate: 1,
					Debit: loss, DebitBase: loss,
					Remarks: fmt.Sprintf("收款结汇已实现汇兑损失 (%s)", p.PaymentNo),
				})
			}
		}

		// Update bank account balance (+netBankAmt)
		if err := s.repo.AdjustBankBalanceTx(ctx, tx, toBank.ID, netBankAmt); err != nil {
			return err
		}

	case "pay":
		fromBank, err := s.repo.GetBankAccountByIDTx(ctx, tx, *p.FromBankAccountID, true)
		if err != nil {
			return fmt.Errorf("付款资金账户不存在: %w", err)
		}
		bankGL := defaultBankGL
		if fromBank.GLAccountID != nil && *fromBank.GLAccountID > 0 {
			bankGL = *fromBank.GLAccountID
		}
		bankOutAmt := financeRound4(p.Amount + p.FeeAmount)
		bankOutBase := financeRound4(bankOutAmt * rate)
		feeBase := financeRound4(p.FeeAmount * rate)

		var allocatedOrig float64
		for i := range p.Allocations {
			al := &p.Allocations[i]
			switch al.VoucherType {
			case "ap_bill":
				bill, err := s.repo.GetAPBillByIDTx(ctx, tx, al.VoucherID, true)
				if err != nil {
					return fmt.Errorf("核销应付账单 #%d 不存在: %w", al.VoucherID, err)
				}
				if bill.OnHold || bill.Status == "on_hold" {
					return fmt.Errorf("%w（账单 %s：%s）", ErrFinanceBillOnHold, bill.BillNo, bill.HoldReason)
				}
				if bill.Status == "draft" || bill.Status == "cancelled" {
					return fmt.Errorf("%w: 应付账单 %s 状态为 %s，不可核销", ErrERPInvalidInput, bill.BillNo, bill.Status)
				}
				if al.AllocatedAmount > bill.OutstandingAmount+financeBalanceTolerance {
					return fmt.Errorf("%w: 核销金额 %.2f 超过应付账单 %s 未付余额 %.2f", ErrERPInvalidInput, al.AllocatedAmount, bill.BillNo, bill.OutstandingAmount)
				}
				al.VoucherNo = bill.BillNo
				al.VoucherExchangeRate = bill.ExchangeRate
				fx := CalculateRealizedFXGainLoss("pay", al.AllocatedAmount, bill.ExchangeRate, rate)
				al.FXGainLossBase = fx
				totalFXGainLoss = financeRound4(totalFXGainLoss + fx)

				apClearBase := financeRound4(al.AllocatedAmount * bill.ExchangeRate)
				lines = append(lines, model.ERPJournalLineInput{
					AccountID: apAcctID, PartyType: "supplier", PartyID: bill.SupplierID,
					Currency: bill.Currency, ExchangeRate: bill.ExchangeRate,
					Debit: al.AllocatedAmount, DebitBase: apClearBase,
					Remarks: fmt.Sprintf("核销应付账单 %s", bill.BillNo),
				})

				newPaid := financeRound4(bill.PaidAmount + al.AllocatedAmount)
				newOut := math.Max(0, financeRound4(bill.OutstandingAmount-al.AllocatedAmount))
				nextStatus := "partial"
				if newOut <= financeBalanceTolerance {
					nextStatus = "paid"
					newOut = 0
				}
				if err := s.repo.UpdateAPBillPaymentStateTx(ctx, tx, bill.ID, newPaid, newOut, nextStatus); err != nil {
					return err
				}
				if s.platform != nil {
					_ = s.platform.RecordLink(ctx, tx, model.ERPDocumentLinkInput{
						SourceDoctype: "ap_bill", SourceID: bill.ID, SourceNo: bill.BillNo,
						TargetDoctype: "payment", TargetID: p.ID, TargetNo: p.PaymentNo,
						LinkType: "payment_allocation", CreatedBy: &userID,
					})
				}

			case "expense_claim":
				claim, err := s.repo.GetExpenseClaimByIDTx(ctx, tx, al.VoucherID, true)
				if err != nil {
					return fmt.Errorf("报销单 #%d 不存在: %w", al.VoucherID, err)
				}
				if claim.Status != "approved" {
					return fmt.Errorf("%w: 仅已审批通过的报销单可打款核销（当前状态：%s）", ErrERPInvalidInput, claim.Status)
				}
				al.VoucherNo = claim.ClaimNo
				al.VoucherExchangeRate = claim.ExchangeRate
				fx := CalculateRealizedFXGainLoss("pay", al.AllocatedAmount, claim.ExchangeRate, rate)
				al.FXGainLossBase = fx
				totalFXGainLoss = financeRound4(totalFXGainLoss + fx)

				clearBase := financeRound4(al.AllocatedAmount * claim.ExchangeRate)
				lines = append(lines, model.ERPJournalLineInput{
					AccountID: otherPayID, PartyType: "employee", PartyID: &claim.ApplicantID,
					Currency: claim.Currency, ExchangeRate: claim.ExchangeRate,
					Debit: al.AllocatedAmount, DebitBase: clearBase,
					Remarks: fmt.Sprintf("支付员工费用报销 %s", claim.ClaimNo),
				})
				if err := s.repo.MarkExpenseClaimPaidTx(ctx, tx, claim.ID, al.AllocatedAmount, p.ID); err != nil {
					return err
				}

			default:
				al.VoucherExchangeRate = rate
				al.FXGainLossBase = 0
				lines = append(lines, model.ERPJournalLineInput{
					AccountID: apAcctID, PartyType: p.PartyType, PartyID: p.PartyID,
					Currency: p.Currency, ExchangeRate: rate,
					Debit: al.AllocatedAmount, DebitBase: financeRound4(al.AllocatedAmount * rate),
					Remarks: fmt.Sprintf("付款核销 %s #%d", al.VoucherType, al.VoucherID),
				})
			}
			allocatedOrig = financeRound4(allocatedOrig + al.AllocatedAmount)
		}

		if unalloc := financeRound4(p.Amount - allocatedOrig); unalloc > financeBalanceTolerance {
			debitAcct := prepayID
			if debitAcct == 0 {
				debitAcct = apAcctID
			}
			lines = append(lines, model.ERPJournalLineInput{
				AccountID: debitAcct, PartyType: p.PartyType, PartyID: p.PartyID,
				Currency: p.Currency, ExchangeRate: rate,
				Debit: unalloc, DebitBase: financeRound4(unalloc * rate),
				Remarks: fmt.Sprintf("预付/未核销付款 (%s)", p.PaymentNo),
			})
		}
		if feeBase > 0 && feeAcctID > 0 {
			lines = append(lines, model.ERPJournalLineInput{
				AccountID: feeAcctID, Currency: p.Currency, ExchangeRate: rate,
				Debit: p.FeeAmount, DebitBase: feeBase,
				Remarks: fmt.Sprintf("付款银行手续费 (%s)", p.PaymentNo),
			})
		}
		lines = append(lines, model.ERPJournalLineInput{
			AccountID: bankGL, Currency: p.Currency, ExchangeRate: rate,
			Credit: bankOutAmt, CreditBase: bankOutBase,
			Remarks: fmt.Sprintf("向 %s 付款 (%s)", p.PartyName, p.PaymentNo),
		})
		if math.Abs(totalFXGainLoss) >= financeBalanceTolerance && fxAcctID > 0 {
			if totalFXGainLoss > 0 {
				lines = append(lines, model.ERPJournalLineInput{
					AccountID: fxAcctID, Currency: "CNY", ExchangeRate: 1,
					Credit: totalFXGainLoss, CreditBase: totalFXGainLoss,
					Remarks: fmt.Sprintf("付款购汇已实现汇兑收益 (%s)", p.PaymentNo),
				})
			} else {
				loss := -totalFXGainLoss
				lines = append(lines, model.ERPJournalLineInput{
					AccountID: fxAcctID, Currency: "CNY", ExchangeRate: 1,
					Debit: loss, DebitBase: loss,
					Remarks: fmt.Sprintf("付款购汇已实现汇兑损失 (%s)", p.PaymentNo),
				})
			}
		}

		// Update bank account balance (-bankOutAmt)
		if err := s.repo.AdjustBankBalanceTx(ctx, tx, fromBank.ID, -bankOutAmt); err != nil {
			return err
		}

	case "internal_transfer":
		fromBank, err := s.repo.GetBankAccountByIDTx(ctx, tx, *p.FromBankAccountID, true)
		if err != nil {
			return fmt.Errorf("转出资金账户不存在: %w", err)
		}
		toBank, err := s.repo.GetBankAccountByIDTx(ctx, tx, *p.ToBankAccountID, true)
		if err != nil {
			return fmt.Errorf("转入资金账户不存在: %w", err)
		}
		fromGL, toGL := defaultBankGL, defaultBankGL
		if fromBank.GLAccountID != nil && *fromBank.GLAccountID > 0 {
			fromGL = *fromBank.GLAccountID
		}
		if toBank.GLAccountID != nil && *toBank.GLAccountID > 0 {
			toGL = *toBank.GLAccountID
		}
		fromBase := financeRound4(p.Amount * rate)
		toRate := p.TargetExchangeRate
		if toRate <= 0 {
			toRate = 1
		}
		toAmt := p.TargetAmount
		if toAmt <= 0 {
			toAmt = financeRound4(math.Max(0, fromBase-p.FeeAmount*rate) / toRate)
		}
		toBase := financeRound4(toAmt * toRate)
		feeBase := financeRound4(p.FeeAmount * rate)
		totalFXGainLoss = financeRound4(toBase + feeBase - fromBase)

		lines = append(lines, model.ERPJournalLineInput{
			AccountID: toGL, Currency: p.TargetCurrency, ExchangeRate: toRate,
			Debit: toAmt, DebitBase: toBase,
			Remarks: fmt.Sprintf("内部调拨/结汇转入 %s (%s)", toBank.Name, p.PaymentNo),
		})
		if feeBase > 0 && feeAcctID > 0 {
			lines = append(lines, model.ERPJournalLineInput{
				AccountID: feeAcctID, Currency: p.Currency, ExchangeRate: rate,
				Debit: p.FeeAmount, DebitBase: feeBase,
				Remarks: fmt.Sprintf("调拨/结汇手续费 (%s)", p.PaymentNo),
			})
		}
		lines = append(lines, model.ERPJournalLineInput{
			AccountID: fromGL, Currency: p.Currency, ExchangeRate: rate,
			Credit: p.Amount, CreditBase: fromBase,
			Remarks: fmt.Sprintf("内部调拨/结汇转出 %s (%s)", fromBank.Name, p.PaymentNo),
		})
		if math.Abs(totalFXGainLoss) >= financeBalanceTolerance && fxAcctID > 0 {
			if totalFXGainLoss > 0 {
				lines = append(lines, model.ERPJournalLineInput{
					AccountID: fxAcctID, Currency: "CNY", ExchangeRate: 1,
					Credit: totalFXGainLoss, CreditBase: totalFXGainLoss,
					Remarks: fmt.Sprintf("内部换汇汇兑收益 (%s)", p.PaymentNo),
				})
			} else {
				loss := -totalFXGainLoss
				lines = append(lines, model.ERPJournalLineInput{
					AccountID: fxAcctID, Currency: "CNY", ExchangeRate: 1,
					Debit: loss, DebitBase: loss,
					Remarks: fmt.Sprintf("内部换汇汇兑损失 (%s)", p.PaymentNo),
				})
			}
		}

		if err := s.repo.AdjustBankBalanceTx(ctx, tx, fromBank.ID, -p.Amount); err != nil {
			return err
		}
		if err := s.repo.AdjustBankBalanceTx(ctx, tx, toBank.ID, toAmt); err != nil {
			return err
		}
	}

	payID := p.ID
	jeID, err := s.PostJournalTx(ctx, tx, model.ERPJournalPostRequest{
		PostingDate:  parseFinanceDate(p.PaymentDate, time.Now()),
		VoucherType:  "payment",
		RefDoctype:   "payment",
		RefID:        &payID,
		RefNo:        p.PaymentNo,
		Currency:     p.Currency,
		ExchangeRate: rate,
		Remarks:      fmt.Sprintf("收付款核销过账 %s (%s)", p.PaymentNo, p.PartyName),
		Lines:        lines,
		ActorID:      userID,
		AutoSubmit:   true,
	})
	if err != nil {
		return err
	}
	if err := s.repo.MarkPaymentSubmittedTx(ctx, tx, p.ID, totalFXGainLoss, &jeID, p.Allocations); err != nil {
		return err
	}
	if s.platform != nil {
		_ = s.platform.LogActivity(ctx, tx, model.ERPDocumentActivityInput{
			Doctype: "payment", DocID: p.ID, DocNo: p.PaymentNo,
			ActivityType: "status_change",
			Content:      fmt.Sprintf("提交收付款单，已实现汇兑损益 ¥%.2f，总账凭证 #%d", totalFXGainLoss, jeID),
			ActorUserID:  userID, RealActorUserID: realUserID,
		})
	}
	return nil
}

func (s *ERPFinanceService) CancelPayment(ctx context.Context, userID, realUserID, id int64) (*model.ERPPayment, error) {
	prof, err := s.requireCashWrite(userID)
	if err != nil {
		return nil, err
	}
	if !prof.CanCancel && !prof.IsAdmin {
		return nil, fmt.Errorf("%w: 当前角色无权取消已提交收付款单", ErrERPPermissionDenied)
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	p, err := s.repo.GetPaymentByIDTx(ctx, tx, id, true)
	if err != nil {
		return nil, err
	}
	if p.Status == "cancelled" {
		return nil, fmt.Errorf("%w: 收付款单已取消", ErrERPInvalidInput)
	}
	if p.Status == "submitted" {
		// Reverse allocations on linked invoices/bills/expense claims
		for _, al := range p.Allocations {
			switch al.VoucherType {
			case "ar_invoice":
				if inv, err := s.repo.GetARInvoiceByIDTx(ctx, tx, al.VoucherID, true); err == nil && inv != nil {
					newPaid := math.Max(0, financeRound4(inv.PaidAmount-al.AllocatedAmount))
					newOut := math.Max(0, financeRound4(inv.TotalAmount-inv.CreditAppliedAmount-newPaid))
					nextStatus := "unpaid"
					if newPaid > financeBalanceTolerance {
						nextStatus = "partial"
					} else if parseFinanceDate(inv.DueDate, time.Now()).Before(finTodayUTC()) {
						nextStatus = "overdue"
					}
					_ = s.repo.UpdateARInvoicePaymentStateTx(ctx, tx, inv.ID, newPaid, newOut, nextStatus)
				}
			case "ap_bill":
				if bill, err := s.repo.GetAPBillByIDTx(ctx, tx, al.VoucherID, true); err == nil && bill != nil {
					newPaid := math.Max(0, financeRound4(bill.PaidAmount-al.AllocatedAmount))
					newOut := math.Max(0, financeRound4(bill.TotalAmount-newPaid))
					nextStatus := "unpaid"
					if bill.OnHold {
						nextStatus = "on_hold"
					} else if newPaid > financeBalanceTolerance {
						nextStatus = "partial"
					} else if parseFinanceDate(bill.DueDate, time.Now()).Before(finTodayUTC()) {
						nextStatus = "overdue"
					}
					_ = s.repo.UpdateAPBillPaymentStateTx(ctx, tx, bill.ID, newPaid, newOut, nextStatus)
				}
			case "expense_claim":
				_ = s.repo.UpdateExpenseClaimStatusTx(ctx, tx, al.VoucherID, "approved", nil, nil, al.AllocatedAmount, "", nil)
			}
		}

		// Reverse bank balances
		switch p.PaymentType {
		case "receive":
			if p.ToBankAccountID != nil {
				_ = s.repo.AdjustBankBalanceTx(ctx, tx, *p.ToBankAccountID, -math.Max(0, financeRound4(p.Amount-p.FeeAmount)))
			}
		case "pay":
			if p.FromBankAccountID != nil {
				_ = s.repo.AdjustBankBalanceTx(ctx, tx, *p.FromBankAccountID, financeRound4(p.Amount+p.FeeAmount))
			}
		case "internal_transfer":
			if p.FromBankAccountID != nil {
				_ = s.repo.AdjustBankBalanceTx(ctx, tx, *p.FromBankAccountID, p.Amount)
			}
			if p.ToBankAccountID != nil {
				_ = s.repo.AdjustBankBalanceTx(ctx, tx, *p.ToBankAccountID, -p.TargetAmount)
			}
		}

		// Reverse linked GL journal
		if p.JournalEntryID != nil && *p.JournalEntryID > 0 {
			if _, err := s.ReverseJournalTx(ctx, tx, *p.JournalEntryID, userID, "取消收付款单 "+p.PaymentNo); err != nil {
				return nil, err
			}
		}
	}

	if err := s.repo.MarkPaymentCancelledTx(ctx, tx, id); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetPaymentByIDTx(ctx, nil, id, false)
}

// ============================================================================
// 5. Journal Entries CRUD, Submit, Reverse (Strict Immutability!)
// ============================================================================

func (s *ERPFinanceService) ListJournalEntries(userID int64, f model.ERPJournalFilter) ([]model.ERPJournalEntry, int64, error) {
	if _, err := s.requireGLRead(userID); err != nil {
		return nil, 0, err
	}
	return s.repo.ListJournalEntries(f)
}

func (s *ERPFinanceService) GetJournalEntry(ctx context.Context, userID, id int64) (*model.ERPJournalEntry, error) {
	if _, err := s.requireGLRead(userID); err != nil {
		return nil, err
	}
	return s.repo.GetJournalEntryByIDTx(ctx, nil, id, false)
}

func (s *ERPFinanceService) CreateJournalEntry(ctx context.Context, userID int64, in *model.ERPJournalEntryInput) (*model.ERPJournalEntry, error) {
	if _, err := s.requireGLWrite(userID); err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	je, err := s.buildManualJournalModel(ctx, tx, userID, in)
	if err != nil {
		return nil, err
	}
	no, err := s.nextDocNo(ctx, tx, "journal_entry", "JV")
	if err != nil {
		return nil, err
	}
	je.VoucherNo = no
	if _, err := s.repo.CreateJournalEntryTx(ctx, tx, je); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetJournalEntryByIDTx(ctx, nil, je.ID, false)
}

func (s *ERPFinanceService) UpdateJournalEntry(ctx context.Context, userID, id int64, in *model.ERPJournalEntryInput) (*model.ERPJournalEntry, error) {
	if _, err := s.requireGLWrite(userID); err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	existing, err := s.repo.GetJournalEntryByIDTx(ctx, tx, id, true)
	if err != nil {
		return nil, err
	}
	if existing.Status != "draft" {
		return nil, ErrFinanceJournalImmutable
	}
	je, err := s.buildManualJournalModel(ctx, tx, userID, in)
	if err != nil {
		return nil, err
	}
	je.ID = id
	je.VoucherNo = existing.VoucherNo
	if err := s.repo.UpdateDraftJournalEntryTx(ctx, tx, je); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetJournalEntryByIDTx(ctx, nil, id, false)
}

func (s *ERPFinanceService) DeleteJournalEntry(ctx context.Context, userID, id int64) error {
	if _, err := s.requireGLWrite(userID); err != nil {
		return err
	}
	existing, err := s.repo.GetJournalEntryByIDTx(ctx, nil, id, false)
	if err != nil {
		return err
	}
	if existing.Status != "draft" {
		return ErrFinanceJournalImmutable
	}
	return s.repo.DeleteDraftJournalEntry(id)
}

func (s *ERPFinanceService) SubmitJournalEntry(ctx context.Context, userID, realUserID, id int64) (*model.ERPJournalEntry, error) {
	if _, err := s.requireGLWrite(userID); err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	je, err := s.repo.GetJournalEntryByIDTx(ctx, tx, id, true)
	if err != nil {
		return nil, err
	}
	if je.Status != "draft" {
		return nil, fmt.Errorf("%w: 仅草稿状态的记账凭证可过账", ErrFinanceJournalImmutable)
	}
	// Check #1: Go validation
	if _, _, err := ValidateJournalBalance(je.Lines); err != nil {
		return nil, err
	}
	// Check #2: DB transactional SUM check
	dbDebit, dbCredit, err := s.repo.VerifyJournalBalanceTx(ctx, tx, je.ID)
	if err != nil {
		return nil, err
	}
	if math.Abs(dbDebit-dbCredit) >= financeBalanceTolerance {
		return nil, fmt.Errorf("%w（数据库复核借方 %.4f，贷方 %.4f）", ErrFinanceUnbalancedJournal, dbDebit, dbCredit)
	}
	if err := s.repo.MarkJournalPostedTx(ctx, tx, je.ID, dbDebit, dbCredit, userID); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetJournalEntryByIDTx(ctx, nil, id, false)
}

func (s *ERPFinanceService) ReverseJournalEntry(ctx context.Context, userID, id int64, reason string) (*model.ERPJournalEntry, error) {
	prof, err := s.requireGLWrite(userID)
	if err != nil {
		return nil, err
	}
	if !prof.CanCancel && !prof.IsAdmin && !prof.IsFinance {
		return nil, fmt.Errorf("%w: 当前角色无权红字冲销记账凭证", ErrERPPermissionDenied)
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	revID, err := s.ReverseJournalTx(ctx, tx, id, userID, reason)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetJournalEntryByIDTx(ctx, nil, revID, false)
}

func (s *ERPFinanceService) buildManualJournalModel(ctx context.Context, tx *sql.Tx, actorID int64, in *model.ERPJournalEntryInput) (*model.ERPJournalEntry, error) {
	if in == nil || len(in.Lines) < 2 {
		return nil, fmt.Errorf("%w: 记账凭证至少需要两条分录", ErrERPInvalidInput)
	}
	postDate := parseFinanceDate(in.PostingDate, time.Now())
	vType := strings.TrimSpace(in.VoucherType)
	if vType == "" {
		vType = "manual"
	}
	currency := finNormalizeCurrency(in.Currency, "CNY")
	reqRate := in.ExchangeRate
	if reqRate <= 0 {
		reqRate = 1
	}
	lines := make([]model.ERPJournalLine, 0, len(in.Lines))
	var totDr, totCr float64
	for i, l := range in.Lines {
		acctID := l.AccountID
		if acctID <= 0 && strings.TrimSpace(l.AccountCode) != "" {
			if resolved, err := s.repo.GetAccountIDByCodeTx(ctx, tx, l.AccountCode); err == nil {
				acctID = resolved
			}
		}
		if acctID <= 0 {
			return nil, fmt.Errorf("%w: 第 %d 行未选择有效会计科目", ErrERPInvalidInput, i+1)
		}
		lCurr := finNormalizeCurrency(l.Currency, currency)
		lRate := l.ExchangeRate
		if lRate <= 0 {
			lRate = reqRate
		}
		drOrig := financeRound4(l.Debit)
		crOrig := financeRound4(l.Credit)
		drBase := financeRound4(l.DebitBase)
		crBase := financeRound4(l.CreditBase)
		if drBase == 0 && drOrig > 0 {
			drBase = financeRound4(drOrig * lRate)
		}
		if crBase == 0 && crOrig > 0 {
			crBase = financeRound4(crOrig * lRate)
		}
		totDr = financeRound4(totDr + drBase)
		totCr = financeRound4(totCr + crBase)
		lines = append(lines, model.ERPJournalLine{
			LineNo:       i + 1,
			AccountID:    acctID,
			CostCenterID: l.CostCenterID,
			ProjectID:    l.ProjectID,
			PartyType:    strings.TrimSpace(l.PartyType),
			PartyID:      l.PartyID,
			Currency:     lCurr,
			ExchangeRate: lRate,
			DebitOrig:    drOrig,
			CreditOrig:   crOrig,
			DebitBase:    drBase,
			CreditBase:   crBase,
			Remarks:      strings.TrimSpace(l.Remarks),
		})
	}
	var createdBy *int64
	if actorID > 0 {
		v := actorID
		createdBy = &v
	}
	return &model.ERPJournalEntry{
		VoucherType: vType,
		PostingDate: postDate.Format("2006-01-02"),
		Period:      postDate.Format("2006-01"),
		Currency:    currency,
		TotalDebit:  totDr,
		TotalCredit: totCr,
		Status:      "draft",
		Remarks:     strings.TrimSpace(in.Remarks),
		CreatedBy:   createdBy,
		Lines:       lines,
	}, nil
}

// ============================================================================
// 6. Expense Claims + Workflow Integration (/tasks) + HandleWorkflowDecision
// ============================================================================

func (s *ERPFinanceService) ListExpenseClaims(userID int64, f model.ERPExpenseClaimFilter) ([]model.ERPExpenseClaim, int64, error) {
	prof, err := s.GetAccessProfile(userID)
	if err != nil {
		return nil, 0, err
	}
	// Non-finance / non-admin employees only see their own expense claims!
	if !prof.IsFinance && !prof.IsAdmin {
		f.ApplicantID = userID
	}
	return s.repo.ListExpenseClaims(f)
}

func (s *ERPFinanceService) GetExpenseClaim(ctx context.Context, userID, id int64) (*model.ERPExpenseClaim, error) {
	prof, err := s.GetAccessProfile(userID)
	if err != nil {
		return nil, err
	}
	claim, err := s.repo.GetExpenseClaimByIDTx(ctx, nil, id, false)
	if err != nil {
		return nil, err
	}
	if !prof.IsFinance && !prof.IsAdmin && claim.ApplicantID != userID {
		return nil, fmt.Errorf("%w: 仅可查看本人提交的费用报销单", ErrERPPermissionDenied)
	}
	return claim, nil
}

func (s *ERPFinanceService) CreateExpenseClaim(ctx context.Context, userID int64, in *model.ERPExpenseClaimInput) (*model.ERPExpenseClaim, error) {
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	claim, err := s.buildExpenseClaimModel(ctx, tx, userID, in)
	if err != nil {
		return nil, err
	}
	no, err := s.nextDocNo(ctx, tx, "expense_claim", "EXP")
	if err != nil {
		return nil, err
	}
	claim.ClaimNo = no
	if _, err := s.repo.CreateExpenseClaimTx(ctx, tx, claim); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetExpenseClaimByIDTx(ctx, nil, claim.ID, false)
}

func (s *ERPFinanceService) UpdateExpenseClaim(ctx context.Context, userID, id int64, in *model.ERPExpenseClaimInput) (*model.ERPExpenseClaim, error) {
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	existing, err := s.repo.GetExpenseClaimByIDTx(ctx, tx, id, true)
	if err != nil {
		return nil, err
	}
	prof, err := s.GetAccessProfile(userID)
	if err != nil {
		return nil, err
	}
	if existing.ApplicantID != userID && !prof.IsAdmin && !prof.IsFinance {
		return nil, fmt.Errorf("%w: 仅报销申请人或财务可修改", ErrERPPermissionDenied)
	}
	if existing.Status != "draft" && existing.Status != "rejected" {
		return nil, fmt.Errorf("%w: 仅草稿或已驳回状态的报销单可修改", ErrERPInvalidInput)
	}
	claim, err := s.buildExpenseClaimModel(ctx, tx, existing.ApplicantID, in)
	if err != nil {
		return nil, err
	}
	claim.ID = id
	claim.ClaimNo = existing.ClaimNo
	if err := s.repo.UpdateDraftExpenseClaimTx(ctx, tx, claim); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetExpenseClaimByIDTx(ctx, nil, id, false)
}

func (s *ERPFinanceService) DeleteExpenseClaim(ctx context.Context, userID, id int64) error {
	existing, err := s.repo.GetExpenseClaimByIDTx(ctx, nil, id, false)
	if err != nil {
		return err
	}
	prof, err := s.GetAccessProfile(userID)
	if err != nil {
		return err
	}
	if existing.ApplicantID != userID && !prof.IsAdmin {
		return fmt.Errorf("%w: 无权删除他人报销单", ErrERPPermissionDenied)
	}
	if existing.Status != "draft" {
		return fmt.Errorf("%w: 仅草稿状态的报销单可删除", ErrERPInvalidInput)
	}
	return s.repo.DeleteDraftExpenseClaim(id)
}

func (s *ERPFinanceService) SubmitExpenseClaim(ctx context.Context, userID, realUserID, id int64) (*model.ERPExpenseClaim, error) {
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	claim, err := s.repo.GetExpenseClaimByIDTx(ctx, tx, id, true)
	if err != nil {
		return nil, err
	}
	prof, err := s.GetAccessProfile(userID)
	if err != nil {
		return nil, err
	}
	if claim.ApplicantID != userID && !prof.IsAdmin && !prof.IsFinance {
		return nil, fmt.Errorf("%w: 仅申请人或财务可提交此报销单", ErrERPPermissionDenied)
	}
	if claim.Status != "draft" && claim.Status != "rejected" {
		return nil, fmt.Errorf("%w: 当前状态（%s）不可重复提交", ErrERPInvalidInput, claim.Status)
	}
	if claim.TotalAmount <= 0 {
		return nil, fmt.Errorf("%w: 报销金额必须大于 0", ErrERPInvalidInput)
	}

	// Budget utilization check
	var warnings []string
	claimYear := parseFinanceDate(claim.ClaimDate, time.Now()).Year()
	defaultExpID, _ := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctAdminTravelExp)
	for _, it := range claim.Items {
		aid := defaultExpID
		if it.AccountID != nil && *it.AccountID > 0 {
			aid = *it.AccountID
		}
		amtBase := financeRound4(it.Amount * claim.ExchangeRate)
		if claim.CostCenterID != nil && *claim.CostCenterID > 0 && aid > 0 {
			res, bErr := s.checkBudgetTx(ctx, tx, claimYear, "cost_center", *claim.CostCenterID, aid, amtBase)
			if bErr != nil {
				return nil, bErr
			}
			if res.Action == "stop" {
				return nil, fmt.Errorf("%w: %s", ErrFinanceBudgetExceeded, res.Message)
			}
			if res.Action == "warn" && res.Message != "" {
				warnings = append(warnings, res.Message)
			}
		}
	}

	// Route through Wave 1 Approval Workflow Engine -> appears in /tasks!
	requiresApproval := false
	var wfInstID *int64
	if s.platform != nil {
		amt := claim.BaseTotalAmount
		evalRes, wfErr := s.platform.EvaluateWorkflow(ctx, tx, model.ERPWorkflowEvalInput{
			Doctype:      "expense_claim",
			DocID:        claim.ID,
			DocNo:        claim.ClaimNo,
			DocTitle:     claim.Title,
			DocAmount:    &amt,
			DocCurrency:  "CNY",
			DepartmentID: claim.DepartmentID,
			SubmittedBy:  userID,
			Snapshot: map[string]any{
				"total_amount":     claim.TotalAmount,
				"total_amount_cny": claim.BaseTotalAmount,
				"currency":         claim.Currency,
				"cost_center_id":   claim.CostCenterID,
				"department_id":    claim.DepartmentID,
				"applicant_id":     claim.ApplicantID,
			},
		})
		if wfErr != nil {
			return nil, wfErr
		}
		if evalRes != nil && evalRes.RequiresApproval {
			requiresApproval = true
			inst := evalRes.InstanceID
			wfInstID = &inst
		}
	}

	if requiresApproval {
		if err := s.repo.UpdateExpenseClaimStatusTx(ctx, tx, claim.ID, "pending_approval", wfInstID, nil, 0, "", nil); err != nil {
			return nil, err
		}
		if s.platform != nil {
			_ = s.platform.LogActivity(ctx, tx, model.ERPDocumentActivityInput{
				Doctype: "expense_claim", DocID: claim.ID, DocNo: claim.ClaimNo,
				ActivityType: "status_change", Content: "提交费用报销单，已进入企业审批流（待审批人于 /tasks 处理）",
				ActorUserID: userID, RealActorUserID: realUserID,
			})
		}
	} else {
		// No matching approval rule -> auto-approve & post accrual GL
		if err := s.approveExpenseClaimInTx(ctx, tx, claim, userID); err != nil {
			return nil, err
		}
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	out, err := s.repo.GetExpenseClaimByIDTx(ctx, nil, id, false)
	if err != nil {
		return nil, err
	}
	out.BudgetWarnings = warnings
	return out, nil
}

// HandleWorkflowDecision implements service.ERPWorkflowCallback for Wave 3 wiring.
// Invoked inside ERPPlatformService.DecideWorkflowTask's transaction when an expense claim
// approval reaches a final decision in /tasks.
func (s *ERPFinanceService) HandleWorkflowDecision(ctx context.Context, tx *sql.Tx, doctype string, docID int64, approved bool, actorID int64) error {
	if strings.TrimSpace(doctype) != "expense_claim" || docID <= 0 {
		return nil
	}
	claim, err := s.repo.GetExpenseClaimByIDTx(ctx, tx, docID, true)
	if err != nil {
		return err
	}
	if claim.Status != "pending_approval" {
		return nil
	}
	if approved {
		if err := s.approveExpenseClaimInTx(ctx, tx, claim, actorID); err != nil {
			return err
		}
		if s.platform != nil {
			_ = s.platform.NotifyUsers([]int64{claim.ApplicantID}, model.ERPNotificationInput{
				NotificationType: "erp_workflow",
				Title:            fmt.Sprintf("费用报销单 %s 已审批通过", claim.ClaimNo),
				Content:          fmt.Sprintf("%s（%s %.2f）已通过审批，等待财务打款", claim.Title, claim.Currency, claim.TotalAmount),
				LinkURL:          fmt.Sprintf("/erp/finance?tab=expenses&id=%d", claim.ID),
				EntityType:       "expense_claim",
				EntityID:         &claim.ID,
			})
		}
		return nil
	}

	if err := s.repo.UpdateExpenseClaimStatusTx(ctx, tx, claim.ID, "rejected", nil, &actorID, 0, "审批驳回", nil); err != nil {
		return err
	}
	if s.platform != nil {
		_ = s.platform.NotifyUsers([]int64{claim.ApplicantID}, model.ERPNotificationInput{
			NotificationType: "erp_workflow",
			Title:            fmt.Sprintf("费用报销单 %s 已被驳回", claim.ClaimNo),
			Content:          fmt.Sprintf("%s 已被审批驳回，可修改后重新提交", claim.Title),
			LinkURL:          fmt.Sprintf("/erp/finance?tab=expenses&id=%d", claim.ID),
			EntityType:       "expense_claim",
			EntityID:         &claim.ID,
		})
	}
	return nil
}

func (s *ERPFinanceService) approveExpenseClaimInTx(ctx context.Context, tx *sql.Tx, claim *model.ERPExpenseClaim, approverID int64) error {
	otherPayID, err := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctOtherPayable)
	if err != nil {
		return fmt.Errorf("未找到其他应付款科目(2241): %w", err)
	}
	defaultExpID, err := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctAdminTravelExp)
	if err != nil {
		defaultExpID, err = s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctAdminOfficeExp)
		if err != nil {
			return err
		}
	}
	rate := claim.ExchangeRate
	if rate <= 0 {
		rate = 1
	}
	var lines []model.ERPJournalLineInput
	var sumBase float64
	for idx, it := range claim.Items {
		aid := defaultExpID
		if it.AccountID != nil && *it.AccountID > 0 {
			aid = *it.AccountID
		}
		var lineBase float64
		if idx == len(claim.Items)-1 {
			lineBase = financeRound4(claim.BaseTotalAmount - sumBase)
		} else {
			lineBase = financeRound4(it.Amount * rate)
			sumBase = financeRound4(sumBase + lineBase)
		}
		lines = append(lines, model.ERPJournalLineInput{
			AccountID:    aid,
			CostCenterID: claim.CostCenterID,
			ProjectID:    claim.ProjectID,
			PartyType:    "employee",
			PartyID:      &claim.ApplicantID,
			Currency:     claim.Currency,
			ExchangeRate: rate,
			Debit:        it.Amount,
			DebitBase:    lineBase,
			Remarks:      fmt.Sprintf("报销费用 %s - %s", claim.ClaimNo, it.Description),
		})
	}
	lines = append(lines, model.ERPJournalLineInput{
		AccountID:    otherPayID,
		CostCenterID: claim.CostCenterID,
		ProjectID:    claim.ProjectID,
		PartyType:    "employee",
		PartyID:      &claim.ApplicantID,
		Currency:     claim.Currency,
		ExchangeRate: rate,
		Credit:       claim.TotalAmount,
		CreditBase:   claim.BaseTotalAmount,
		Remarks:      fmt.Sprintf("待付员工报销款 %s", claim.ClaimNo),
	})

	claimID := claim.ID
	jeID, err := s.PostJournalTx(ctx, tx, model.ERPJournalPostRequest{
		PostingDate:  parseFinanceDate(claim.ClaimDate, time.Now()),
		VoucherType:  "expense_claim",
		RefDoctype:   "expense_claim",
		RefID:        &claimID,
		RefNo:        claim.ClaimNo,
		Currency:     claim.Currency,
		ExchangeRate: rate,
		Remarks:      fmt.Sprintf("员工费用报销计提 %s (%s)", claim.ClaimNo, claim.Title),
		Lines:        lines,
		ActorID:      approverID,
		AutoSubmit:   true,
	})
	if err != nil {
		return err
	}
	return s.repo.UpdateExpenseClaimStatusTx(ctx, tx, claim.ID, "approved", nil, &approverID, claim.TotalAmount, "", &jeID)
}

func (s *ERPFinanceService) PayExpenseClaim(ctx context.Context, userID, realUserID, id int64, req *model.PayExpenseClaimRequest) (*model.ERPExpenseClaim, error) {
	prof, err := s.GetAccessProfile(userID)
	if err != nil {
		return nil, err
	}
	if !prof.CanPayExpense {
		return nil, fmt.Errorf("%w: 仅财务出纳或管理员可执行报销打款", ErrERPPermissionDenied)
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	claim, err := s.repo.GetExpenseClaimByIDTx(ctx, tx, id, true)
	if err != nil {
		return nil, err
	}
	if claim.Status != "approved" {
		return nil, fmt.Errorf("%w: 仅已审批通过的报销单可以打款（当前状态：%s）", ErrERPInvalidInput, claim.Status)
	}

	payAmt := claim.ApprovedAmount
	if payAmt <= 0 {
		payAmt = claim.TotalAmount
	}
	rate := req.ExchangeRate
	if rate <= 0 {
		rate = claim.ExchangeRate
	}
	payDate := req.PaymentDate
	if strings.TrimSpace(payDate) == "" {
		payDate = time.Now().Format("2006-01-02")
	}
	bankID := req.BankAccountID
	appID := claim.ApplicantID
	p, err := s.buildPaymentModel(ctx, tx, userID, &model.ERPPaymentInput{
		PaymentType:       "pay",
		PartyType:         "employee",
		PartyID:           &appID,
		PartyName:         claim.ApplicantName,
		PaymentDate:       payDate,
		FromBankAccountID: &bankID,
		PaymentMethod:     req.PaymentMethod,
		Currency:          claim.Currency,
		ExchangeRate:      rate,
		Amount:            payAmt,
		ReferenceNo:       req.ReferenceNo,
		Remarks:           fmt.Sprintf("报销打款 %s：%s", claim.ClaimNo, strings.TrimSpace(req.Remarks)),
		Allocations: []model.ERPPaymentAllocationInput{{
			VoucherType:     "expense_claim",
			VoucherID:       claim.ID,
			AllocatedAmount: payAmt,
		}},
	})
	if err != nil {
		return nil, err
	}
	payNo, err := s.nextDocNo(ctx, tx, "payment", "PAY")
	if err != nil {
		return nil, err
	}
	p.PaymentNo = payNo
	if _, err := s.repo.CreatePaymentTx(ctx, tx, p); err != nil {
		return nil, err
	}
	if err := s.submitPaymentInTx(ctx, tx, userID, realUserID, p.ID); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetExpenseClaimByIDTx(ctx, nil, id, false)
}

func (s *ERPFinanceService) buildExpenseClaimModel(ctx context.Context, tx *sql.Tx, applicantID int64, in *model.ERPExpenseClaimInput) (*model.ERPExpenseClaim, error) {
	if in == nil || strings.TrimSpace(in.Title) == "" || len(in.Items) == 0 {
		return nil, fmt.Errorf("%w: 报销标题和费用明细不能为空", ErrERPInvalidInput)
	}
	claimDate := parseFinanceDate(in.ClaimDate, time.Now())
	currency := finNormalizeCurrency(in.Currency, "CNY")
	rate := in.ExchangeRate
	if rate <= 0 {
		if currency == "CNY" {
			rate = 1
		} else {
			rate, _ = s.repo.GetLatestCurrencyRate(ctx, tx, currency, "CNY")
		}
	}
	defaultExpID, _ := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctAdminTravelExp)
	items := make([]model.ERPExpenseClaimItem, 0, len(in.Items))
	var total float64
	for i, it := range in.Items {
		expDate := parseFinanceDate(it.ExpenseDate, claimDate)
		aid := it.AccountID
		if aid == nil && defaultExpID > 0 {
			v := defaultExpID
			aid = &v
		}
		amt := financeRound4(it.Amount)
		total = financeRound4(total + amt)
		items = append(items, model.ERPExpenseClaimItem{
			LineNo:       i + 1,
			ExpenseDate:  expDate.Format("2006-01-02"),
			Category:     strings.TrimSpace(it.Category),
			AccountID:    aid,
			Description:  strings.TrimSpace(it.Description),
			Amount:       amt,
			AttachmentID: it.AttachmentID,
		})
	}
	return &model.ERPExpenseClaim{
		ApplicantID:     applicantID,
		DepartmentID:    in.DepartmentID,
		CostCenterID:    in.CostCenterID,
		ProjectID:       in.ProjectID,
		TradeOrderID:    in.TradeOrderID,
		Title:           strings.TrimSpace(in.Title),
		ClaimDate:       claimDate.Format("2006-01-02"),
		Currency:        currency,
		ExchangeRate:    rate,
		TotalAmount:     total,
		BaseTotalAmount: financeRound4(total * rate),
		Status:          "draft",
		Notes:           strings.TrimSpace(in.Notes),
		Items:           items,
	}, nil
}

// ============================================================================
// 7. Bank Transactions, Budgets, Dunning, FX Revaluation
// ============================================================================

func (s *ERPFinanceService) ListBankTransactions(userID, bankAccountID int64, status, startDate, endDate string, page, size int) ([]model.ERPBankTransaction, int64, error) {
	if _, err := s.requireGLRead(userID); err != nil {
		return nil, 0, err
	}
	list, total, err := s.repo.ListBankTransactions(bankAccountID, status, startDate, endDate, page, size)
	if err != nil {
		return nil, 0, err
	}
	for i := range list {
		if list[i].Status == "unreconciled" {
			list[i].SuggestedPayments, _ = s.repo.SuggestPaymentsForBankTx(
				list[i].BankAccountID, list[i].Direction, list[i].Amount, list[i].TxDate,
			)
		}
	}
	return list, total, nil
}

func (s *ERPFinanceService) CreateOrImportBankTransactions(ctx context.Context, userID int64, inputs []model.ERPBankTransactionInput, defaultBankID int64, batch string) ([]model.ERPBankTransaction, error) {
	if _, err := s.requireCashWrite(userID); err != nil {
		return nil, err
	}
	if len(inputs) == 0 {
		return nil, fmt.Errorf("%w: 流水记录不能为空", ErrERPInvalidInput)
	}
	if strings.TrimSpace(batch) == "" {
		batch = "IMP-" + time.Now().Format("20060102150405")
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	toInsert := make([]model.ERPBankTransaction, 0, len(inputs))
	for _, in := range inputs {
		bid := in.BankAccountID
		if bid <= 0 {
			bid = defaultBankID
		}
		if bid <= 0 {
			return nil, fmt.Errorf("%w: 必须指定资金账户", ErrERPInvalidInput)
		}
		dir := strings.ToLower(strings.TrimSpace(in.Direction))
		if dir != "in" && dir != "out" {
			return nil, fmt.Errorf("%w: 流水方向仅支持 in / out", ErrERPInvalidInput)
		}
		curr := finNormalizeCurrency(in.Currency, "")
		if curr == "" {
			if ba, err := s.repo.GetBankAccountByIDTx(ctx, tx, bid, false); err == nil && ba != nil {
				curr = ba.Currency
			} else {
				curr = "CNY"
			}
		}
		toInsert = append(toInsert, model.ERPBankTransaction{
			BankAccountID: bid,
			TxDate:        parseFinanceDate(in.TxDate, time.Now()).Format("2006-01-02"),
			Direction:     dir,
			Amount:        financeRound4(in.Amount),
			Currency:      curr,
			Counterparty:  strings.TrimSpace(in.Counterparty),
			ReferenceNo:   strings.TrimSpace(in.ReferenceNo),
			Description:   strings.TrimSpace(in.Description),
			ImportBatch:   nonEmptyFinanceStr(in.ImportBatch, batch),
		})
	}
	created, err := s.repo.CreateBankTransactionsTx(ctx, tx, toInsert, userID)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return created, nil
}

func (s *ERPFinanceService) ReconcileBankTransaction(ctx context.Context, userID, realUserID, id int64, req *model.ERPBankTransactionReconcileRequest) (*model.ERPBankTransaction, error) {
	if _, err := s.requireCashWrite(userID); err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	bt, err := s.repo.GetBankTransactionByIDTx(ctx, tx, id, true)
	if err != nil {
		return nil, err
	}
	action := strings.ToLower(strings.TrimSpace(req.Action))
	if action == "" {
		if req.PaymentID != nil && *req.PaymentID > 0 {
			action = "match"
		} else {
			action = "create_payment"
		}
	}

	switch action {
	case "ignore":
		if err := s.repo.UpdateBankTransactionReconcileTx(ctx, tx, id, "ignored", nil, userID); err != nil {
			return nil, err
		}
	case "unmatch":
		if bt.MatchedPaymentID != nil {
			_ = s.repo.SetPaymentClearanceDateTx(ctx, tx, *bt.MatchedPaymentID, nil)
		}
		if err := s.repo.UpdateBankTransactionReconcileTx(ctx, tx, id, "unreconciled", nil, userID); err != nil {
			return nil, err
		}
	case "match":
		if req.PaymentID == nil || *req.PaymentID <= 0 {
			return nil, fmt.Errorf("%w: 请选择要勾稽的收付款单", ErrERPInvalidInput)
		}
		pay, err := s.repo.GetPaymentByIDTx(ctx, tx, *req.PaymentID, true)
		if err != nil {
			return nil, err
		}
		if pay.Status != "submitted" {
			return nil, fmt.Errorf("%w: 仅已提交的收付款单可用于银行对账勾稽", ErrERPInvalidInput)
		}
		txDate := bt.TxDate
		if err := s.repo.SetPaymentClearanceDateTx(ctx, tx, pay.ID, &txDate); err != nil {
			return nil, err
		}
		if err := s.repo.UpdateBankTransactionReconcileTx(ctx, tx, id, "matched", &pay.ID, userID); err != nil {
			return nil, err
		}
	case "create_payment":
		pType := "receive"
		pPartyType := nonEmptyFinanceStr(req.PartyType, "customer")
		var fromID, toID *int64
		bid := bt.BankAccountID
		if bt.Direction == "out" {
			pType = "pay"
			pPartyType = nonEmptyFinanceStr(req.PartyType, "supplier")
			fromID = &bid
		} else {
			toID = &bid
		}
		p, err := s.buildPaymentModel(ctx, tx, userID, &model.ERPPaymentInput{
			PaymentType:       pType,
			PartyType:         pPartyType,
			PartyID:           req.PartyID,
			PartyName:         nonEmptyFinanceStr(req.PartyName, nonEmptyFinanceStr(bt.Counterparty, "银行流水对手方")),
			PaymentDate:       bt.TxDate,
			FromBankAccountID: fromID,
			ToBankAccountID:   toID,
			PaymentMethod:     nonEmptyFinanceStr(req.PaymentMethod, "银行转账"),
			Currency:          bt.Currency,
			Amount:            bt.Amount,
			ReferenceNo:       bt.ReferenceNo,
			Remarks:           nonEmptyFinanceStr(req.Remarks, bt.Description),
		})
		if err != nil {
			return nil, err
		}
		pNo, err := s.nextDocNo(ctx, tx, "payment", "PAY")
		if err != nil {
			return nil, err
		}
		p.PaymentNo = pNo
		if _, err := s.repo.CreatePaymentTx(ctx, tx, p); err != nil {
			return nil, err
		}
		if err := s.submitPaymentInTx(ctx, tx, userID, realUserID, p.ID); err != nil {
			return nil, err
		}
		txDate := bt.TxDate
		_ = s.repo.SetPaymentClearanceDateTx(ctx, tx, p.ID, &txDate)
		if err := s.repo.UpdateBankTransactionReconcileTx(ctx, tx, id, "matched", &p.ID, userID); err != nil {
			return nil, err
		}
	default:
		return nil, fmt.Errorf("%w: 不支持的对账动作 %q", ErrERPInvalidInput, action)
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetBankTransactionByIDTx(ctx, nil, id, false)
}

func (s *ERPFinanceService) ListBudgets(userID int64, fiscalYear int, budgetAgainst string, targetID int64) ([]model.ERPBudget, error) {
	if _, err := s.requireGLRead(userID); err != nil {
		return nil, err
	}
	return s.repo.ListBudgets(fiscalYear, budgetAgainst, targetID)
}

func (s *ERPFinanceService) CreateBudget(userID int64, in *model.ERPBudgetInput) (*model.ERPBudget, error) {
	if _, err := s.requireGLWrite(userID); err != nil {
		return nil, err
	}
	b := finNormalizeBudgetInput(in)
	return s.repo.CreateBudget(b, userID)
}

func (s *ERPFinanceService) UpdateBudget(userID, id int64, in *model.ERPBudgetInput) (*model.ERPBudget, error) {
	if _, err := s.requireGLWrite(userID); err != nil {
		return nil, err
	}
	b := finNormalizeBudgetInput(in)
	return s.repo.UpdateBudget(id, b)
}

func (s *ERPFinanceService) DeleteBudget(userID, id int64) error {
	if _, err := s.requireGLWrite(userID); err != nil {
		return err
	}
	return s.repo.DeleteBudget(id)
}

func (s *ERPFinanceService) CheckBudgetUtilization(ctx context.Context, userID int64, req *model.ERPBudgetCheckRequest) (*model.ERPBudgetCheckResult, error) {
	if _, err := s.requireGLRead(userID); err != nil {
		return nil, err
	}
	fy := req.FiscalYear
	if fy <= 0 {
		fy = time.Now().Year()
	}
	against := nonEmptyFinanceStr(req.BudgetAgainst, "cost_center")
	return s.checkBudgetTx(ctx, nil, fy, against, req.TargetID, req.AccountID, req.Amount)
}

func (s *ERPFinanceService) checkBudgetTx(ctx context.Context, tx *sql.Tx, fiscalYear int, budgetAgainst string, targetID, accountID int64, additionalBase float64) (*model.ERPBudgetCheckResult, error) {
	b, err := s.repo.FindMatchingBudgetTx(ctx, tx, fiscalYear, budgetAgainst, targetID, accountID)
	if err != nil {
		return nil, err
	}
	if b == nil || b.AnnualAmount <= 0 {
		return &model.ERPBudgetCheckResult{Allowed: true, Action: "ok"}, nil
	}
	actual, err := s.repo.GetActualSpendForBudgetTx(ctx, tx, fiscalYear, budgetAgainst, targetID, accountID)
	if err != nil {
		return nil, err
	}
	projected := financeRound4(actual + additionalBase)
	pct := financeRound2(projected / b.AnnualAmount * 100)
	res := &model.ERPBudgetCheckResult{
		Allowed:        true,
		Action:         "ok",
		BudgetID:       b.ID,
		BudgetAmount:   b.AnnualAmount,
		ActualAmount:   actual,
		ProjectedTotal: projected,
		UtilizationPct: pct,
	}
	if projected > b.AnnualAmount+financeBalanceTolerance {
		res.Action = b.ActionOnExceed
		res.Message = fmt.Sprintf("预算「%s」年度额度 ¥%.2f，当前累计 ¥%.2f + 本次 ¥%.2f = ¥%.2f（使用率 %.1f%%）",
			nonEmptyFinanceStr(b.Name, fmt.Sprintf("#%d", b.ID)), b.AnnualAmount, actual, additionalBase, projected, pct)
		if b.ActionOnExceed == "stop" {
			res.Allowed = false
		}
	}
	return res, nil
}

func finNormalizeBudgetInput(in *model.ERPBudgetInput) *model.ERPBudget {
	against := strings.ToLower(strings.TrimSpace(in.BudgetAgainst))
	if against != "project" {
		against = "cost_center"
	}
	action := strings.ToLower(strings.TrimSpace(in.ActionOnExceed))
	if action != "stop" && action != "ignore" {
		action = "warn"
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	monthly := in.MonthlyAmounts
	if monthly == nil {
		monthly = map[string]float64{}
	}
	return &model.ERPBudget{
		Name:           strings.TrimSpace(in.Name),
		FiscalYear:     in.FiscalYear,
		BudgetAgainst:  against,
		TargetID:       in.TargetID,
		AccountID:      in.AccountID,
		AnnualAmount:   financeRound4(in.AnnualAmount),
		MonthlyAmounts: monthly,
		ActionOnExceed: action,
		Enabled:        enabled,
		Notes:          strings.TrimSpace(in.Notes),
	}
}

func (s *ERPFinanceService) GetDunningOverview(userID int64, status string, customerID int64) (*model.ERPDunningOverview, error) {
	prof, err := s.requireARRead(userID)
	if err != nil {
		return nil, err
	}
	ownerFilter := int64(0)
	if prof.OnlyOwnAR {
		ownerFilter = userID
	}
	notices, err := s.repo.ListDunningNotices(status, customerID)
	if err != nil {
		return nil, err
	}
	overdue, err := s.repo.ListOverdueARInvoices(ownerFilter)
	if err != nil {
		return nil, err
	}
	return &model.ERPDunningOverview{
		Notices:         notices,
		OverdueInvoices: overdue,
	}, nil
}

func (s *ERPFinanceService) CreateDunningNotice(ctx context.Context, userID int64, in *model.ERPDunningInput) (*model.ERPDunningNotice, error) {
	if _, err := s.requireARWrite(userID); err != nil {
		return nil, err
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	inv, err := s.repo.GetARInvoiceByIDTx(ctx, tx, in.ARInvoiceID, false)
	if err != nil {
		return nil, err
	}
	if inv.OutstandingAmount <= financeBalanceTolerance || inv.Status == "draft" || inv.Status == "cancelled" || inv.Status == "paid" {
		return nil, fmt.Errorf("%w: 该应收发票当前无逾期未收金额", ErrERPInvalidInput)
	}
	dunDate := parseFinanceDate(in.DunningDate, time.Now())
	_, overdueDays := ClassifyAgingBucket(parseFinanceDate(inv.DueDate, dunDate), dunDate)
	annualRate := math.Max(0, in.AnnualInterestRate)
	interest := financeRound4(inv.OutstandingAmount * (annualRate / 100.0) * (float64(overdueDays) / 365.0))
	fee := math.Max(0, financeRound4(in.DunningFee))
	totalDue := financeRound4(inv.OutstandingAmount + interest + fee)

	no, err := s.nextDocNo(ctx, tx, "dunning", "DUN")
	if err != nil {
		return nil, err
	}
	invID := inv.ID
	notice := &model.ERPDunningNotice{
		DunningNo:          no,
		CustomerID:         inv.CustomerID,
		CustomerName:       inv.CustomerName,
		ARInvoiceID:        &invID,
		InvoiceNo:          inv.InvoiceNo,
		Currency:           inv.Currency,
		OverdueAmount:      inv.OutstandingAmount,
		OverdueDays:        overdueDays,
		AnnualInterestRate: annualRate,
		InterestAmount:     interest,
		DunningFee:         fee,
		TotalDue:           totalDue,
		DunningDate:        dunDate.Format("2006-01-02"),
		Remarks:            strings.TrimSpace(in.Remarks),
	}
	if _, err := s.repo.CreateDunningNoticeTx(ctx, tx, notice, userID); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return notice, nil
}

func (s *ERPFinanceService) ResolveDunningNotice(userID, id int64) (*model.ERPDunningNotice, error) {
	if _, err := s.requireARWrite(userID); err != nil {
		return nil, err
	}
	return s.repo.UpdateDunningStatus(id, "resolved")
}

func (s *ERPFinanceService) ListFXRevaluations(userID int64, currency string) ([]model.ERPFXRevaluation, error) {
	if _, err := s.requireGLRead(userID); err != nil {
		return nil, err
	}
	return s.repo.ListFXRevaluations(currency)
}

func (s *ERPFinanceService) RunFXRevaluation(ctx context.Context, userID int64, in *model.ERPFXRevaluationInput) (*model.ERPFXRevaluation, error) {
	if _, err := s.requireGLWrite(userID); err != nil {
		return nil, err
	}
	curr := finNormalizeCurrency(in.Currency, "")
	if curr == "" || curr == "CNY" {
		return nil, fmt.Errorf("%w: 期末汇兑重估仅适用于外币（非 CNY）", ErrERPInvalidInput)
	}
	revalDate := parseFinanceDate(in.RevaluationDate, time.Now())
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	oldRate, _ := s.repo.GetLatestCurrencyRate(ctx, tx, curr, "CNY")
	details, err := s.repo.CollectFXPositionsTx(ctx, tx, curr, in.NewRate)
	if err != nil {
		return nil, err
	}
	var totalGainLoss float64
	for _, d := range details {
		totalGainLoss = financeRound4(totalGainLoss + d.GainLossBase)
	}

	rv := &model.ERPFXRevaluation{
		RevaluationDate:   revalDate.Format("2006-01-02"),
		Period:            revalDate.Format("2006-01"),
		Currency:          curr,
		OldRate:           oldRate,
		NewRate:           in.NewRate,
		TotalGainLossBase: totalGainLoss,
		Details:           details,
		Status:            "draft",
		Remarks:           strings.TrimSpace(in.Remarks),
	}
	if in.Preview {
		return rv, nil
	}

	no, err := s.nextDocNo(ctx, tx, "fx_revaluation", "FXR")
	if err != nil {
		return nil, err
	}
	rv.RevalNo = no
	var createdBy *int64
	if userID > 0 {
		v := userID
		createdBy = &v
	}
	rv.CreatedBy = createdBy

	if len(details) > 0 && math.Abs(totalGainLoss) >= financeBalanceTolerance {
		fxAcctID, err := s.repo.GetAccountIDByCodeTx(ctx, tx, model.FinanceAcctFXGainLoss)
		if err != nil {
			return nil, err
		}
		lines := make([]model.ERPJournalLineInput, 0, len(details)+1)
		for _, d := range details {
			if d.AccountID <= 0 || math.Abs(d.GainLossBase) < financeBalanceTolerance {
				continue
			}
			// Positive gain increases asset (Debit) or decreases liability (Debit).
			// Negative loss decreases asset (Credit) or increases liability (Credit).
			if d.GainLossBase > 0 {
				lines = append(lines, model.ERPJournalLineInput{
					AccountID: d.AccountID, Currency: "CNY", ExchangeRate: 1,
					Debit: d.GainLossBase, DebitBase: d.GainLossBase,
					Remarks: fmt.Sprintf("期末调汇 %s (%s)", d.SourceNo, curr),
				})
			} else {
				amt := -d.GainLossBase
				lines = append(lines, model.ERPJournalLineInput{
					AccountID: d.AccountID, Currency: "CNY", ExchangeRate: 1,
					Credit: amt, CreditBase: amt,
					Remarks: fmt.Sprintf("期末调汇 %s (%s)", d.SourceNo, curr),
				})
			}
		}
		if totalGainLoss > 0 {
			lines = append(lines, model.ERPJournalLineInput{
				AccountID: fxAcctID, Currency: "CNY", ExchangeRate: 1,
				Credit: totalGainLoss, CreditBase: totalGainLoss,
				Remarks: fmt.Sprintf("%s 期末汇兑重估未实现收益", curr),
			})
		} else {
			amt := -totalGainLoss
			lines = append(lines, model.ERPJournalLineInput{
				AccountID: fxAcctID, Currency: "CNY", ExchangeRate: 1,
				Debit: amt, DebitBase: amt,
				Remarks: fmt.Sprintf("%s 期末汇兑重估未实现损失", curr),
			})
		}
		jeID, err := s.PostJournalTx(ctx, tx, model.ERPJournalPostRequest{
			PostingDate:  revalDate,
			VoucherType:  "fx_revaluation",
			RefDoctype:   "fx_revaluation",
			RefNo:        rv.RevalNo,
			Currency:     "CNY",
			ExchangeRate: 1,
			Remarks:      fmt.Sprintf("%s 期末汇兑重估（新汇率 %.6f）", curr, in.NewRate),
			Lines:        lines,
			ActorID:      userID,
			AutoSubmit:   true,
		})
		if err != nil {
			return nil, err
		}
		rv.JournalEntryID = &jeID
	}
	rv.Status = "posted"
	if _, err := s.repo.CreateFXRevaluationTx(ctx, tx, rv); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return rv, nil
}

// ============================================================================
// 8. Real SQL Financial Reports
// ============================================================================

func (s *ERPFinanceService) GetARAgingReport(userID int64, asOfDate string, customerID int64) (*model.ERPAgingReport, error) {
	prof, err := s.requireARRead(userID)
	if err != nil {
		return nil, err
	}
	asOf := parseFinanceDate(asOfDate, time.Now()).Format("2006-01-02")
	ownerFilter := int64(0)
	if prof.OnlyOwnAR {
		ownerFilter = userID
	}
	vouchers, err := s.repo.QueryARAgingVouchers(asOf, customerID, ownerFilter)
	if err != nil {
		return nil, err
	}
	return BuildAgingReport("ar", asOf, vouchers), nil
}

func (s *ERPFinanceService) GetAPAgingReport(userID int64, asOfDate string, supplierID int64) (*model.ERPAgingReport, error) {
	if _, err := s.requireAPRead(userID); err != nil {
		return nil, err
	}
	asOf := parseFinanceDate(asOfDate, time.Now()).Format("2006-01-02")
	vouchers, err := s.repo.QueryAPAgingVouchers(asOf, supplierID)
	if err != nil {
		return nil, err
	}
	return BuildAgingReport("ap", asOf, vouchers), nil
}

func (s *ERPFinanceService) GetPnLReport(userID int64, startDate, endDate string, costCenterID, projectID *int64) (*model.ERPPnLReport, error) {
	if _, err := s.requireGLRead(userID); err != nil {
		return nil, err
	}
	sDate, eDate := defaultFinanceDateRange(startDate, endDate)
	lines, series, err := s.repo.QueryPnLAggregates(sDate, eDate, costCenterID, projectID)
	if err != nil {
		return nil, err
	}
	rep := &model.ERPPnLReport{
		StartDate:     sDate,
		EndDate:       eDate,
		CostCenterID:  costCenterID,
		ProjectID:     projectID,
		Currency:      "CNY",
		IncomeLines:   []model.ERPFinancialStatementLine{},
		COGSLines:     []model.ERPFinancialStatementLine{},
		ExpenseLines:  []model.ERPFinancialStatementLine{},
		MonthlySeries: series,
	}
	for _, l := range lines {
		if l.RootType == "income" {
			rep.IncomeLines = append(rep.IncomeLines, l)
			rep.TotalIncome = financeRound4(rep.TotalIncome + l.Amount)
		} else if l.AccountType == "cogs" || strings.HasPrefix(l.AccountCode, "64") {
			rep.COGSLines = append(rep.COGSLines, l)
			rep.TotalCOGS = financeRound4(rep.TotalCOGS + l.Amount)
		} else {
			rep.ExpenseLines = append(rep.ExpenseLines, l)
			rep.TotalExpenses = financeRound4(rep.TotalExpenses + l.Amount)
			if l.AccountCode == model.FinanceAcctFXGainLoss || l.AccountType == "fx_gain_loss" {
				// Expense line positive = FX Loss, negative = FX Gain; expose net gain as positive
				rep.FXGainLossNet = financeRound4(rep.FXGainLossNet - l.Amount)
			}
		}
	}
	rep.GrossProfit = financeRound4(rep.TotalIncome - rep.TotalCOGS)
	rep.NetProfit = financeRound4(rep.GrossProfit - rep.TotalExpenses)
	if math.Abs(rep.TotalIncome) > 0.005 {
		rep.GrossMarginPct = financeRound2(rep.GrossProfit / rep.TotalIncome * 100)
		rep.NetMarginPct = financeRound2(rep.NetProfit / rep.TotalIncome * 100)
		for i := range rep.IncomeLines {
			rep.IncomeLines[i].PctOfIncome = financeRound2(rep.IncomeLines[i].Amount / rep.TotalIncome * 100)
		}
		for i := range rep.COGSLines {
			rep.COGSLines[i].PctOfIncome = financeRound2(rep.COGSLines[i].Amount / rep.TotalIncome * 100)
		}
		for i := range rep.ExpenseLines {
			rep.ExpenseLines[i].PctOfIncome = financeRound2(rep.ExpenseLines[i].Amount / rep.TotalIncome * 100)
		}
	}
	return rep, nil
}

func (s *ERPFinanceService) GetBalanceSheetReport(userID int64, asOfDate string) (*model.ERPBalanceSheetReport, error) {
	if _, err := s.requireGLRead(userID); err != nil {
		return nil, err
	}
	asOf := parseFinanceDate(asOfDate, time.Now()).Format("2006-01-02")
	lines, provisionalPL, err := s.repo.QueryBalanceSheetAggregates(asOf)
	if err != nil {
		return nil, err
	}
	rep := &model.ERPBalanceSheetReport{
		AsOfDate:              asOf,
		Currency:              "CNY",
		AssetLines:            []model.ERPFinancialStatementLine{},
		LiabilityLines:        []model.ERPFinancialStatementLine{},
		EquityLines:           []model.ERPFinancialStatementLine{},
		ProvisionalProfitLoss: financeRound4(provisionalPL),
	}
	for _, l := range lines {
		switch l.RootType {
		case "asset":
			rep.AssetLines = append(rep.AssetLines, l)
			rep.TotalAssets = financeRound4(rep.TotalAssets + l.Amount)
		case "liability":
			rep.LiabilityLines = append(rep.LiabilityLines, l)
			rep.TotalLiabilities = financeRound4(rep.TotalLiabilities + l.Amount)
		case "equity":
			rep.EquityLines = append(rep.EquityLines, l)
			rep.TotalEquity = financeRound4(rep.TotalEquity + l.Amount)
		}
	}
	rep.TotalLiabilitiesAndEquity = financeRound4(rep.TotalLiabilities + rep.TotalEquity + rep.ProvisionalProfitLoss)
	rep.BalanceDiff = financeRound4(rep.TotalAssets - rep.TotalLiabilitiesAndEquity)
	rep.IsBalanced = math.Abs(rep.BalanceDiff) < 0.01
	return rep, nil
}

func (s *ERPFinanceService) GetCashFlowReport(userID int64, startDate, endDate string) (*model.ERPCashFlowReport, error) {
	if _, err := s.requireGLRead(userID); err != nil {
		return nil, err
	}
	sDate, eDate := defaultFinanceDateRange(startDate, endDate)
	return s.repo.QueryCashFlowReport(sDate, eDate)
}

func (s *ERPFinanceService) GetTrialBalanceReport(userID int64, startDate, endDate string) (*model.ERPTrialBalanceReport, error) {
	if _, err := s.requireGLRead(userID); err != nil {
		return nil, err
	}
	sDate, eDate := defaultFinanceDateRange(startDate, endDate)
	rows, err := s.repo.QueryTrialBalanceRows(sDate, eDate)
	if err != nil {
		return nil, err
	}
	rep := &model.ERPTrialBalanceReport{
		StartDate: sDate,
		EndDate:   eDate,
		Currency:  "CNY",
		Rows:      rows,
	}
	for _, r := range rows {
		rep.TotalOpeningDebit = financeRound4(rep.TotalOpeningDebit + r.OpeningDebit)
		rep.TotalOpeningCredit = financeRound4(rep.TotalOpeningCredit + r.OpeningCredit)
		rep.TotalPeriodDebit = financeRound4(rep.TotalPeriodDebit + r.PeriodDebit)
		rep.TotalPeriodCredit = financeRound4(rep.TotalPeriodCredit + r.PeriodCredit)
		rep.TotalClosingDebit = financeRound4(rep.TotalClosingDebit + r.ClosingDebit)
		rep.TotalClosingCredit = financeRound4(rep.TotalClosingCredit + r.ClosingCredit)
	}
	rep.IsBalanced = math.Abs(rep.TotalPeriodDebit-rep.TotalPeriodCredit) < 0.01 &&
		math.Abs(rep.TotalClosingDebit-rep.TotalClosingCredit) < 0.01
	return rep, nil
}

func (s *ERPFinanceService) GetSummaryKPIs(userID int64, startDate, endDate string) (*model.ERPFinanceSummaryKPIs, error) {
	prof, err := s.GetAccessProfile(userID)
	if err != nil {
		return nil, err
	}
	sDate, eDate := defaultFinanceDateRange(startDate, endDate)
	ownerFilter := int64(0)
	if prof.OnlyOwnAR {
		ownerFilter = userID
	}
	raw, err := s.repo.QueryFinanceSummaryStats(sDate, eDate, ownerFilter)
	if err != nil {
		return nil, err
	}
	out := &model.ERPFinanceSummaryKPIs{
		StartDate: sDate,
		EndDate:   eDate,
		Currency:  "CNY",
		Access:    prof,
	}
	// Apply strict RBAC redaction on every KPI field
	if prof.CanViewAR {
		out.AROutstandingBase = raw.AROutstandingBase
		out.AROverdueBase = raw.AROverdueBase
		out.AROverdueCount = raw.AROverdueCount
	}
	if prof.CanViewAP {
		out.APOutstandingBase = raw.APOutstandingBase
		out.APOverdueBase = raw.APOverdueBase
		out.APOverdueCount = raw.APOverdueCount
	}
	if prof.CanViewCash {
		out.CashBalanceBase = raw.CashBalanceBase
		out.UnreconciledBankTxCount = raw.UnreconciledBankTxCount
	}
	if prof.CanViewProfit {
		out.PeriodIncomeBase = raw.PeriodIncomeBase
		out.PeriodExpenseBase = raw.PeriodExpenseBase
		out.PeriodNetProfitBase = financeRound4(raw.PeriodIncomeBase - raw.PeriodExpenseBase)
		out.RealizedFXGainLossBase = raw.RealizedFXGainLossBase
	}
	if prof.IsFinance || prof.IsAdmin {
		out.PendingExpenseCount = raw.PendingExpenseCount
		out.PendingExpenseAmount = raw.PendingExpenseAmount
	}
	return out, nil
}

// ============================================================================
// 9. Wave 3 Wiring Providers: SearchProvider & WorkspaceKPIProvider
// ============================================================================

func (s *ERPFinanceService) SearchProvider(ctx context.Context, userID int64, query string, limit int) ([]model.ERPSearchGroup, error) {
	if strings.TrimSpace(query) == "" {
		return nil, nil
	}
	prof, err := s.GetAccessProfile(userID)
	if err != nil {
		return nil, err
	}
	return s.repo.SearchFinanceEntities(ctx, query, limit, prof.CanViewAR, prof.OnlyOwnAR, prof.CanViewAP, prof.CanViewGL, userID)
}

func (s *ERPFinanceService) WorkspaceKPIProvider(ctx context.Context, userID int64) ([]model.ERPWorkspaceNumberCard, []model.ERPWorkspaceQuickItem, error) {
	now := time.Now()
	monthStart := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, now.Location()).Format("2006-01-02")
	today := now.Format("2006-01-02")

	kpi, err := s.GetSummaryKPIs(userID, monthStart, today)
	if err != nil {
		return nil, nil, err
	}
	cards := []model.ERPWorkspaceNumberCard{}
	quick := []model.ERPWorkspaceQuickItem{}

	if kpi.Access.CanViewAR {
		tone := "info"
		if kpi.AROverdueCount > 0 {
			tone = "warning"
		}
		cards = append(cards, model.ERPWorkspaceNumberCard{
			ID:             "finance_ar_outstanding",
			Label:          "应收待收总额",
			ModuleKey:      model.ERPModuleFinance,
			Value:          kpi.AROutstandingBase,
			FormattedValue: fmt.Sprintf("¥%.2f", kpi.AROutstandingBase),
			Unit:           "CNY",
			Tone:           tone,
			Href:           "/erp/finance?tab=ar",
			Icon:           "Receipt",
		})
		if kpi.AROverdueCount > 0 {
			quick = append(quick, model.ERPWorkspaceQuickItem{
				ID:         "finance_ar_overdue_alert",
				ListKey:    "alerts",
				Title:      fmt.Sprintf("逾期应收账单 %d 笔待催收", kpi.AROverdueCount),
				Subtitle:   "请及时核对回款或发送催款通知",
				Badge:      "逾期预警",
				BadgeTone:  "danger",
				AmountText: fmt.Sprintf("¥%.2f", kpi.AROverdueBase),
				ModuleKey:  model.ERPModuleFinance,
				Href:       "/erp/finance?tab=dunning",
			})
		}
	}
	if kpi.Access.CanViewAP {
		cards = append(cards, model.ERPWorkspaceNumberCard{
			ID:             "finance_ap_outstanding",
			Label:          "应付待付总额",
			ModuleKey:      model.ERPModuleFinance,
			Value:          kpi.APOutstandingBase,
			FormattedValue: fmt.Sprintf("¥%.2f", kpi.APOutstandingBase),
			Unit:           "CNY",
			Tone:           "default",
			Href:           "/erp/finance?tab=ap",
			Icon:           "FileSpreadsheet",
		})
	}
	if kpi.Access.CanViewCash {
		cards = append(cards, model.ERPWorkspaceNumberCard{
			ID:             "finance_cash_balance",
			Label:          "资金账户余额",
			ModuleKey:      model.ERPModuleFinance,
			Value:          kpi.CashBalanceBase,
			FormattedValue: fmt.Sprintf("¥%.2f", kpi.CashBalanceBase),
			Unit:           "CNY",
			Tone:           "success",
			Href:           "/erp/finance?tab=payments",
			Icon:           "Landmark",
		})
	}
	if kpi.Access.CanViewProfit {
		tone := "success"
		if kpi.PeriodNetProfitBase < 0 {
			tone = "danger"
		}
		cards = append(cards, model.ERPWorkspaceNumberCard{
			ID:             "finance_month_net_profit",
			Label:          "本月净利润",
			ModuleKey:      model.ERPModuleFinance,
			Value:          kpi.PeriodNetProfitBase,
			FormattedValue: fmt.Sprintf("¥%.2f", kpi.PeriodNetProfitBase),
			Unit:           "CNY",
			Tone:           tone,
			Href:           "/erp/finance?tab=reports",
			Icon:           "TrendingUp",
		})
	}
	if kpi.PendingExpenseCount > 0 && (kpi.Access.IsFinance || kpi.Access.IsAdmin) {
		quick = append(quick, model.ERPWorkspaceQuickItem{
			ID:         "finance_pending_expenses",
			ListKey:    "alerts",
			Title:      fmt.Sprintf("待处理费用报销 %d 笔", kpi.PendingExpenseCount),
			Subtitle:   "审批或待出纳打款核销",
			Badge:      "待处理",
			BadgeTone:  "warning",
			AmountText: fmt.Sprintf("¥%.2f", kpi.PendingExpenseAmount),
			ModuleKey:  model.ERPModuleFinance,
			Href:       "/erp/finance?tab=expenses",
		})
	}

	return cards, quick, nil
}

// ============================================================================
// Internal Date / String Helpers
// ============================================================================

func finNormalizeCurrency(v, fallback string) string {
	s := strings.ToUpper(strings.TrimSpace(v))
	if s == "" {
		return fallback
	}
	return s
}

func nonEmptyFinanceStr(v, fallback string) string {
	if s := strings.TrimSpace(v); s != "" {
		return s
	}
	return fallback
}

func parseFinanceDate(raw string, fallback time.Time) time.Time {
	s := strings.TrimSpace(raw)
	if s == "" {
		return fallback
	}
	if len(s) >= 10 {
		if t, err := time.Parse("2006-01-02", s[:10]); err == nil {
			return t
		}
	}
	if t, err := time.Parse(time.RFC3339, s); err == nil {
		return t
	}
	return fallback
}

func finTodayUTC() time.Time {
	now := time.Now()
	return time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
}

func defaultFinanceDateRange(startDate, endDate string) (string, string) {
	now := time.Now()
	s := strings.TrimSpace(startDate)
	e := strings.TrimSpace(endDate)
	if s == "" {
		s = fmt.Sprintf("%04d-01-01", now.Year())
	} else {
		s = parseFinanceDate(s, now).Format("2006-01-02")
	}
	if e == "" {
		e = now.Format("2006-01-02")
	} else {
		e = parseFinanceDate(e, now).Format("2006-01-02")
	}
	return s, e
}
