package service

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"sync/atomic"
	"time"

	"yaerp/internal/model"
	"yaerp/internal/repo"
)

var (
	ErrERPBuyingSupplierBlocked = errors.New("supplier blocked by scorecard governance or hold")
	ErrERPCreditLimitExceeded   = errors.New("customer credit limit exceeded or account on hold")
	crmBuyingFallbackDocSeq     atomic.Int64
)

// Compile-time assertions for Wave 3 integration contracts.
var (
	_ ERPSearchProvider       = ((*ERPCRMBuyingService)(nil)).SearchProvider
	_ ERPWorkspaceKPIProvider = ((*ERPCRMBuyingService)(nil)).WorkspaceKPIProvider
	_ ERPWorkflowCallback     = ((*ERPCRMBuyingService)(nil)).WorkflowCallback
)

// CRMBuyingAccessContext captures effective RBAC flags for CRM & Buying isolation.
type CRMBuyingAccessContext struct {
	UserID           int64
	IsAdmin          bool
	IsManager        bool
	IsSalesRole      bool
	IsPurchasingRole bool
	IsFinanceRole    bool
	IsWarehouseRole  bool
	OnlyOwn          bool
	CanViewPrice     bool
	CanViewCost      bool
}

type ERPCRMBuyingService struct {
	repo           *repo.ERPCRMBuyingRepo
	platform       ERPPlatformHooks
	wmsPoster      WMSStockPoster
	financePoster  FinanceGLPoster
	accessOverride func(userID int64) ([]string, []string, error)
}

func NewERPCRMBuyingService(r *repo.ERPCRMBuyingRepo, platform ERPPlatformHooks) *ERPCRMBuyingService {
	return &ERPCRMBuyingService{
		repo:     r,
		platform: platform,
	}
}

func (s *ERPCRMBuyingService) SetWMSStockPoster(poster WMSStockPoster) {
	s.wmsPoster = poster
}

func (s *ERPCRMBuyingService) SetFinanceGLPoster(poster FinanceGLPoster) {
	s.financePoster = poster
}

// SetAccessFactsLoader allows unit tests to inject deterministic role/position facts.
func (s *ERPCRMBuyingService) SetAccessFactsLoader(fn func(userID int64) ([]string, []string, error)) {
	s.accessOverride = fn
}

// ============================================================================
// Strict RBAC Isolation (Sales vs Pure Purchasing Separation)
// ============================================================================

func (s *ERPCRMBuyingService) loadAccessFacts(userID int64) ([]string, []string, error) {
	if s.accessOverride != nil {
		return s.accessOverride(userID)
	}
	if s.repo == nil {
		return nil, nil, nil
	}
	return s.repo.LoadUserAccessFacts(userID)
}

// EvaluateCRMBuyingAccess resolves role & trade-position flags cleanly for both
// runtime authorization and unit testing.
func EvaluateCRMBuyingAccess(userID int64, roleCodes, positionCodes []string) CRMBuyingAccessContext {
	ctx := CRMBuyingAccessContext{UserID: userID}
	for _, rc := range roleCodes {
		switch strings.ToLower(strings.TrimSpace(rc)) {
		case "admin":
			ctx.IsAdmin = true
		case "sales_manager":
			ctx.IsSalesRole = true
			ctx.CanViewPrice = true
		case "sales_rep":
			ctx.IsSalesRole = true
			ctx.CanViewPrice = true
		case "purchase_manager":
			ctx.IsPurchasingRole = true
			ctx.CanViewCost = true
		case "finance_manager", "finance_clerk":
			ctx.IsFinanceRole = true
			ctx.CanViewPrice = true
			ctx.CanViewCost = true
		case "warehouse_keeper":
			ctx.IsWarehouseRole = true
		}
	}
	for _, pc := range positionCodes {
		switch strings.ToLower(strings.TrimSpace(pc)) {
		case "manager":
			ctx.IsManager = true
		case "sales", "quotation":
			ctx.IsSalesRole = true
			ctx.CanViewPrice = true
		case "sourcing", "purchasing":
			ctx.IsPurchasingRole = true
			ctx.CanViewCost = true
		case "warehouse":
			ctx.IsWarehouseRole = true
		}
	}
	if ctx.IsAdmin || ctx.IsManager {
		ctx.CanViewPrice = true
		ctx.CanViewCost = true
		ctx.OnlyOwn = false
	}
	return ctx
}

func crmBuyingHasRoleCode(roleCodes []string, target string) bool {
	for _, r := range roleCodes {
		if strings.EqualFold(strings.TrimSpace(r), target) {
			return true
		}
	}
	return false
}

// AuthorizeCRM enforces strict CRM access:
// - Admin / Trade Manager / Sales Manager: full CRM access
// - Pure Purchasing roles (`sourcing`, `purchasing`, `purchase_manager` without sales): HARD DENIED
// - Sales (`sales`, `sales_rep`, `quotation`): allowed with `OnlyOwn = true`
func (s *ERPCRMBuyingService) AuthorizeCRM(userID int64, doctype, action string) (*CRMBuyingAccessContext, error) {
	if userID <= 0 {
		return nil, fmt.Errorf("%w: 未登录或无效用户", ErrERPPermissionDenied)
	}
	roles, positions, err := s.loadAccessFacts(userID)
	if err != nil {
		return nil, err
	}
	acc := EvaluateCRMBuyingAccess(userID, roles, positions)
	if acc.IsAdmin || acc.IsManager {
		return &acc, nil
	}

	// IRON RULE: Pure purchasing roles NEVER see CRM leads, opportunities, or customer margins!
	if acc.IsPurchasingRole && !acc.IsSalesRole {
		return nil, fmt.Errorf("%w: 纯采购岗位无权访问 CRM 线索、商机及客户资料", ErrERPPermissionDenied)
	}

	// Check platform permission matrix if hooked
	var platformPerm *model.ERPEffectivePermission
	if s.platform != nil {
		p, pErr := s.platform.Authorize(userID, model.ERPModuleCRM, doctype, action)
		if pErr == nil && p != nil {
			platformPerm = p
		} else if errors.Is(pErr, ErrERPModuleDisabled) {
			return nil, pErr
		}
	}

	if crmBuyingHasRoleCode(roles, "sales_manager") {
		acc.OnlyOwn = false
		acc.CanViewPrice = true
		return &acc, nil
	}

	if acc.IsSalesRole {
		// Standard sales seats see own leads/opportunities + public pool leads.
		acc.OnlyOwn = true
		acc.CanViewPrice = true
		if platformPerm != nil && !platformPerm.OnlyOwn && platformPerm.CanRead {
			acc.OnlyOwn = false
		}
		if action == "delete" && doctype == "crm_stage" {
			return nil, fmt.Errorf("%w: 仅管理员或销售经理可维护销售阶段", ErrERPPermissionDenied)
		}
		if doctype == "crm_credit_control" && (action == "write" || action == "create") && !crmBuyingHasRoleCode(roles, "finance_manager") {
			if platformPerm == nil || !platformPerm.CanWrite {
				return nil, fmt.Errorf("%w: 仅管理员、销售经理或财务主管可调整客户授信额度与冻结状态", ErrERPPermissionDenied)
			}
		}
		return &acc, nil
	}

	// Finance managers may inspect/update credit controls
	if acc.IsFinanceRole && doctype == "crm_credit_control" {
		acc.OnlyOwn = false
		acc.CanViewPrice = true
		return &acc, nil
	}

	if platformPerm != nil {
		acc.OnlyOwn = platformPerm.OnlyOwn
		acc.CanViewPrice = platformPerm.CanViewPrice
		return &acc, nil
	}

	return nil, fmt.Errorf("%w: 当前岗位无权访问客户关系 (CRM) 模块", ErrERPPermissionDenied)
}

// AuthorizeBuying enforces strict Buying Governance access:
// - Admin / Trade Manager: full Buying access
// - Sales roles (`sales`, `quotation`, `sales_rep`, `sales_manager`): HARD DENIED from
//   all supplier pricing, RFQs, POs, and Supplier Scorecards!
// - Purchasing roles (`sourcing`, `purchasing`, `purchase_manager`): full Buying access
// - Warehouse roles: may read/receive POs & MRs with purchase pricing redacted (`CanViewCost = false`)
func (s *ERPCRMBuyingService) AuthorizeBuying(userID int64, doctype, action string) (*CRMBuyingAccessContext, error) {
	if userID <= 0 {
		return nil, fmt.Errorf("%w: 未登录或无效用户", ErrERPPermissionDenied)
	}
	roles, positions, err := s.loadAccessFacts(userID)
	if err != nil {
		return nil, err
	}
	acc := EvaluateCRMBuyingAccess(userID, roles, positions)
	if acc.IsAdmin || acc.IsManager {
		return &acc, nil
	}

	// IRON RULE: Sales roles MUST NEVER access supplier pricing, RFQs, POs, or Supplier Scorecards!
	if acc.IsSalesRole {
		return nil, fmt.Errorf("%w: 销售岗位严禁访问采购供应链、供应商报价、询比价及供应商评分卡", ErrERPPermissionDenied)
	}

	var platformPerm *model.ERPEffectivePermission
	if s.platform != nil {
		p, pErr := s.platform.Authorize(userID, model.ERPModuleProcurement, doctype, action)
		if pErr == nil && p != nil {
			platformPerm = p
		} else if errors.Is(pErr, ErrERPModuleDisabled) {
			return nil, pErr
		}
	}

	if acc.IsPurchasingRole {
		acc.CanViewCost = true
		return &acc, nil
	}

	if acc.IsFinanceRole {
		if action == "" || action == "read" || action == "view" {
			acc.CanViewCost = true
			return &acc, nil
		}
		if platformPerm != nil {
			acc.CanViewCost = platformPerm.CanViewCost
			return &acc, nil
		}
		return nil, fmt.Errorf("%w: 财务岗位仅拥有采购单据只读核账权限", ErrERPPermissionDenied)
	}

	if acc.IsWarehouseRole {
		// Warehouse may read MRs/POs and receive goods, with unit prices redacted; cannot view RFQs/scorecards.
		if (doctype == "purchase_order" || doctype == "material_request") && (action == "read" || action == "view" || action == "receive" || action == "create") {
			acc.CanViewCost = false
			return &acc, nil
		}
		return nil, fmt.Errorf("%w: 仓库岗位无权访问询比价、供应商报价或评分卡", ErrERPPermissionDenied)
	}

	if platformPerm != nil {
		acc.CanViewCost = platformPerm.CanViewCost
		return &acc, nil
	}

	return nil, fmt.Errorf("%w: 当前岗位无权访问采购供应链模块", ErrERPPermissionDenied)
}

func (s *ERPCRMBuyingService) nextDocNo(ctx context.Context, tx *sql.Tx, doctype, fallbackPrefix string) (string, error) {
	if s.platform != nil {
		no, err := s.platform.NextDocNo(ctx, tx, doctype)
		if err == nil && strings.TrimSpace(no) != "" {
			return no, nil
		}
	}
	seq := crmBuyingFallbackDocSeq.Add(1)
	return fmt.Sprintf("%s-%s-%04d", fallbackPrefix, time.Now().Format("200601"), seq), nil
}

func (s *ERPCRMBuyingService) recordLinkSafe(ctx context.Context, tx *sql.Tx, link model.ERPDocumentLinkInput) {
	if s.platform == nil {
		return
	}
	_ = s.platform.RecordLink(ctx, tx, link)
}

func (s *ERPCRMBuyingService) logActivitySafe(ctx context.Context, tx *sql.Tx, act model.ERPDocumentActivityInput) {
	if s.platform == nil {
		return
	}
	_ = s.platform.LogActivity(ctx, tx, act)
}

// ============================================================================
// Pure Business Calculation Helpers (Shared by Service & Unit Tests)
// ============================================================================

// ComputeOpportunityWeightedAmount calculates CNY total and probability-weighted forecast.
func ComputeOpportunityWeightedAmount(expectedAmount, exchangeRateCNY, probability float64) (float64, float64) {
	if expectedAmount < 0 {
		expectedAmount = 0
	}
	if exchangeRateCNY <= 0 {
		exchangeRateCNY = 1
	}
	if probability < 0 {
		probability = 0
	}
	if probability > 100 {
		probability = 100
	}
	expCNY := math.Round(expectedAmount*exchangeRateCNY*100) / 100
	weightedCNY := math.Round(expCNY*(probability/100.0)*100) / 100
	return expCNY, weightedCNY
}

// NormalizeTradeCustomerSource maps arbitrary CRM lead sources onto trade_customers CHECK constraint.
func NormalizeTradeCustomerSource(src string) string {
	switch strings.ToLower(strings.TrimSpace(src)) {
	case "manual", "whatsapp", "email", "website", "exhibition", "referral", "marketplace", "other":
		return strings.ToLower(strings.TrimSpace(src))
	case "":
		return "manual"
	default:
		return "other"
	}
}

// BuildRFQComparisonMatrix builds the side-by-side RFQ supplier bid comparison
// matrix, highlighting the lowest CNY unit price and fastest lead time per item.
func BuildRFQComparisonMatrix(rfq *model.ERPRFQ) *model.ERPRFQComparisonMatrix {
	matrix := &model.ERPRFQComparisonMatrix{
		RFQID:           rfq.ID,
		RFQNo:           rfq.RFQNo,
		Title:           rfq.Title,
		Status:          rfq.Status,
		Rows:            make([]model.ERPRFQComparisonRow, 0, len(rfq.Items)),
		SupplierSummary: make([]model.ERPRFQSupplierSummary, 0),
	}

	quotesByItem := make(map[int64][]model.ERPRFQQuote)
	for _, q := range rfq.Quotes {
		quotesByItem[q.RFQItemID] = append(quotesByItem[q.RFQItemID], q)
	}

	type supAgg struct {
		summary  model.ERPRFQSupplierSummary
		leadSum  int
		leadCnt  int
	}
	supMap := make(map[int64]*supAgg)
	for _, sp := range rfq.Suppliers {
		supMap[sp.SupplierID] = &supAgg{
			summary: model.ERPRFQSupplierSummary{
				SupplierID:     sp.SupplierID,
				SupplierName:   sp.SupplierName,
				ScorecardGrade: sp.ScorecardGrade,
				TotalItems:     len(rfq.Items),
			},
		}
	}

	for _, it := range rfq.Items {
		itemQuotes := quotesByItem[it.ID]
		row := model.ERPRFQComparisonRow{
			RFQItemID:   it.ID,
			LineNo:      it.LineNo,
			SKU:         it.SKU,
			ProductName: it.ProductName,
			Qty:         it.Qty,
			Unit:        it.Unit,
			Bids:        make([]model.ERPRFQComparisonBid, 0, len(itemQuotes)),
		}

		lowestPrice := math.MaxFloat64
		fastestLead := math.MaxInt
		for _, q := range itemQuotes {
			priceCNY := q.UnitPriceCNY
			if priceCNY <= 0 && q.UnitPrice > 0 {
				rate := q.ExchangeRateCNY
				if rate <= 0 {
					rate = 1
				}
				priceCNY = math.Round(q.UnitPrice*rate*10000) / 10000
			}
			if priceCNY > 0 && priceCNY < lowestPrice {
				lowestPrice = priceCNY
			}
			if q.LeadTimeDays > 0 && q.LeadTimeDays < fastestLead {
				fastestLead = q.LeadTimeDays
			}
		}
		if lowestPrice < math.MaxFloat64 {
			row.LowestPriceCNY = math.Round(lowestPrice*10000) / 10000
		}
		if fastestLead < math.MaxInt {
			row.FastestLeadDays = fastestLead
		}

		for _, q := range itemQuotes {
			priceCNY := q.UnitPriceCNY
			if priceCNY <= 0 && q.UnitPrice > 0 {
				rate := q.ExchangeRateCNY
				if rate <= 0 {
					rate = 1
				}
				priceCNY = math.Round(q.UnitPrice*rate*10000) / 10000
			}
			isLowest := row.LowestPriceCNY > 0 && math.Abs(priceCNY-row.LowestPriceCNY) <= 1e-6
			isFastest := row.FastestLeadDays > 0 && q.LeadTimeDays == row.FastestLeadDays
			diffPct := 0.0
			if row.LowestPriceCNY > 0 && priceCNY > row.LowestPriceCNY {
				diffPct = math.Round(((priceCNY-row.LowestPriceCNY)/row.LowestPriceCNY)*10000) / 100
			}
			if isLowest && row.LowestQuoteID == 0 {
				row.LowestQuoteID = q.ID
			}
			if isFastest && row.FastestQuoteID == 0 {
				row.FastestQuoteID = q.ID
			}
			lineTotal := math.Round(priceCNY*it.Qty*100) / 100
			row.Bids = append(row.Bids, model.ERPRFQComparisonBid{
				QuoteID:           q.ID,
				SupplierID:        q.SupplierID,
				SupplierName:      q.SupplierName,
				SupplierCode:      q.SupplierCode,
				ScorecardGrade:    q.ScorecardGrade,
				Currency:          q.Currency,
				UnitPrice:         q.UnitPrice,
				ExchangeRateCNY:   q.ExchangeRateCNY,
				UnitPriceCNY:      priceCNY,
				LineTotalCNY:      lineTotal,
				MOQ:               q.MOQ,
				LeadTimeDays:      q.LeadTimeDays,
				ValidUntil:        q.ValidUntil,
				IsLowestPrice:     isLowest,
				IsFastestLeadTime: isFastest,
				PriceDiffPercent:  diffPct,
				IsWinner:          q.IsWinner,
				Notes:             q.Notes,
			})

			agg, ok := supMap[q.SupplierID]
			if !ok {
				agg = &supAgg{
					summary: model.ERPRFQSupplierSummary{
						SupplierID:     q.SupplierID,
						SupplierName:   q.SupplierName,
						ScorecardGrade: q.ScorecardGrade,
						TotalItems:     len(rfq.Items),
					},
				}
				supMap[q.SupplierID] = agg
			}
			agg.summary.QuotedItems++
			agg.summary.TotalAmountCNY = math.Round((agg.summary.TotalAmountCNY+lineTotal)*100) / 100
			if isLowest {
				agg.summary.LowestWins++
			}
			if q.LeadTimeDays > 0 {
				agg.leadSum += q.LeadTimeDays
				agg.leadCnt++
			}
		}

		// Sort bids by lowest CNY price first, then fastest lead time.
		sort.SliceStable(row.Bids, func(i, j int) bool {
			if row.Bids[i].UnitPriceCNY != row.Bids[j].UnitPriceCNY {
				return row.Bids[i].UnitPriceCNY < row.Bids[j].UnitPriceCNY
			}
			return row.Bids[i].LeadTimeDays < row.Bids[j].LeadTimeDays
		})
		matrix.Rows = append(matrix.Rows, row)
	}

	for _, agg := range supMap {
		if agg.leadCnt > 0 {
			agg.summary.AvgLeadDays = math.Round((float64(agg.leadSum)/float64(agg.leadCnt))*10) / 10
		}
		matrix.SupplierSummary = append(matrix.SupplierSummary, agg.summary)
	}
	sort.SliceStable(matrix.SupplierSummary, func(i, j int) bool {
		if matrix.SupplierSummary[i].LowestWins != matrix.SupplierSummary[j].LowestWins {
			return matrix.SupplierSummary[i].LowestWins > matrix.SupplierSummary[j].LowestWins
		}
		return matrix.SupplierSummary[i].TotalAmountCNY < matrix.SupplierSummary[j].TotalAmountCNY
	})

	return matrix
}

// SupplierScorecardEval captures the computed scorecard grade & governance actions.
type SupplierScorecardEval struct {
	OnTimeRate      float64
	QualityPassRate float64
	RFQResponseRate float64
	TotalScore      float64
	StandingGrade   string
	WarnRFQ         bool
	WarnPO          bool
	PreventRFQ      bool
	PreventPO       bool
}

// CalculateSupplierScorecard computes 0–100 weighted performance score, A/B/C/D standing,
// and automatic warn/prevent procurement governance flags.
func CalculateSupplierScorecard(m repo.SupplierRawMetrics, wOnTime, wQuality, wResponse float64) SupplierScorecardEval {
	if wOnTime <= 0 && wQuality <= 0 && wResponse <= 0 {
		wOnTime, wQuality, wResponse = 40, 40, 20
	}
	weightSum := wOnTime + wQuality + wResponse

	onTimeRate := 100.0
	if m.TotalPOLines > 0 {
		onTimeRate = math.Round((float64(m.OnTimePOLines)/float64(m.TotalPOLines))*10000) / 100
	}
	qualityRate := 100.0
	if m.TotalInspectedQty > 0 {
		qualityRate = math.Round((m.AcceptedQty/m.TotalInspectedQty)*10000) / 100
	}
	responseRate := 100.0
	if m.TotalRFQs > 0 {
		responseRate = math.Round((float64(m.RespondedRFQs)/float64(m.TotalRFQs))*10000) / 100
	}

	raw := (onTimeRate*wOnTime + qualityRate*wQuality + responseRate*wResponse) / weightSum
	if raw < 0 {
		raw = 0
	}
	if raw > 100 {
		raw = 100
	}
	totalScore := math.Round(raw*100) / 100

	eval := SupplierScorecardEval{
		OnTimeRate:      onTimeRate,
		QualityPassRate: qualityRate,
		RFQResponseRate: responseRate,
		TotalScore:      totalScore,
	}
	switch {
	case totalScore >= 90:
		eval.StandingGrade = "A"
	case totalScore >= 75:
		eval.StandingGrade = "B"
	case totalScore >= 60:
		eval.StandingGrade = "C"
		eval.WarnRFQ = true
		eval.WarnPO = true
	default:
		eval.StandingGrade = "D"
		eval.WarnRFQ = true
		eval.WarnPO = true
		eval.PreventRFQ = true
		eval.PreventPO = true
	}
	return eval
}

// CheckSupplierGovernanceForPO enforces D-grade / prevent_po blocking and C-grade warnings.
func CheckSupplierGovernanceForPO(sup *model.ERPSupplierGovernance) (string, error) {
	if sup == nil {
		return "", fmt.Errorf("%w: 供应商不存在", ErrERPNotFound)
	}
	if sup.IsOnHold || sup.PreventPO || strings.EqualFold(sup.ScorecardGrade, "D") {
		return "", fmt.Errorf("%w: 供应商「%s」当前评级为 %s 级或已开启禁采冻结，禁止下达采购订单",
			ErrERPBuyingSupplierBlocked, sup.Name, nonEmptyStr(sup.ScorecardGrade, "冻结"))
	}
	if sup.WarnPO || strings.EqualFold(sup.ScorecardGrade, "C") {
		return fmt.Sprintf("预警：供应商「%s」绩效评级为 %s 级（%.1f 分），请谨慎下单并加强来料检验",
			sup.Name, nonEmptyStr(sup.ScorecardGrade, "C"), sup.ScorecardScore), nil
	}
	return "", nil
}

// ============================================================================
// CRM: Sales Stages
// ============================================================================

func (s *ERPCRMBuyingService) ListSalesStages(userID int64) ([]model.ERPCRMSalesStage, error) {
	if _, err := s.AuthorizeCRM(userID, "crm_stage", "read"); err != nil {
		return nil, err
	}
	return s.repo.ListSalesStages()
}

func (s *ERPCRMBuyingService) CreateSalesStage(userID int64, in *model.ERPCRMSalesStageInput) (*model.ERPCRMSalesStage, error) {
	acc, err := s.AuthorizeCRM(userID, "crm_stage", "create")
	if err != nil {
		return nil, err
	}
	if !acc.IsAdmin && !acc.IsManager && acc.OnlyOwn {
		return nil, fmt.Errorf("%w: 仅管理员或销售经理可维护销售阶段", ErrERPPermissionDenied)
	}
	if in.DefaultProbability < 0 || in.DefaultProbability > 100 {
		return nil, fmt.Errorf("%w: 默认赢率必须在 0-100 之间", ErrERPInvalidInput)
	}
	return s.repo.CreateSalesStage(in)
}

func (s *ERPCRMBuyingService) UpdateSalesStage(userID, id int64, in *model.ERPCRMSalesStageInput) (*model.ERPCRMSalesStage, error) {
	acc, err := s.AuthorizeCRM(userID, "crm_stage", "write")
	if err != nil {
		return nil, err
	}
	if !acc.IsAdmin && !acc.IsManager && acc.OnlyOwn {
		return nil, fmt.Errorf("%w: 仅管理员或销售经理可维护销售阶段", ErrERPPermissionDenied)
	}
	return s.repo.UpdateSalesStage(id, in)
}

func (s *ERPCRMBuyingService) DeleteSalesStage(userID, id int64) error {
	acc, err := s.AuthorizeCRM(userID, "crm_stage", "delete")
	if err != nil {
		return err
	}
	if !acc.IsAdmin && !acc.IsManager && acc.OnlyOwn {
		return fmt.Errorf("%w: 仅管理员或销售经理可删除销售阶段", ErrERPPermissionDenied)
	}
	return s.repo.DeleteSalesStage(id)
}

// ============================================================================
// CRM: Leads & Public Pool & 1-Click Conversion
// ============================================================================

func (s *ERPCRMBuyingService) ListLeads(userID int64, filter model.ERPCRMLeadFilter) ([]model.ERPCRMLead, int64, error) {
	acc, err := s.AuthorizeCRM(userID, "crm_lead", "read")
	if err != nil {
		return nil, 0, err
	}
	if acc.OnlyOwn {
		filter.OnlyOwnUserID = &userID
	}
	return s.repo.ListLeads(filter)
}

func (s *ERPCRMBuyingService) ListLeadPool(userID int64, search string, page, size int) ([]model.ERPCRMLead, int64, error) {
	if _, err := s.AuthorizeCRM(userID, "crm_lead", "read"); err != nil {
		return nil, 0, err
	}
	t := true
	return s.repo.ListLeads(model.ERPCRMLeadFilter{
		Search: search,
		IsPool: &t,
		Page:   page,
		Size:   size,
	})
}

func (s *ERPCRMBuyingService) GetLead(userID, id int64) (*model.ERPCRMLead, error) {
	acc, err := s.AuthorizeCRM(userID, "crm_lead", "read")
	if err != nil {
		return nil, err
	}
	lead, err := s.repo.GetLead(id)
	if err != nil {
		return nil, err
	}
	if acc.OnlyOwn && !lead.IsPool && (lead.OwnerID == nil || *lead.OwnerID != userID) {
		return nil, fmt.Errorf("%w: 无权查看其他业务员的私有线索", ErrERPPermissionDenied)
	}
	acts, _, _ := s.repo.ListActivities(model.ERPCRMActivityFilter{
		EntityType: "lead",
		EntityID:   &id,
		Page:       1,
		Size:       50,
	})
	lead.Activities = acts
	return lead, nil
}

func (s *ERPCRMBuyingService) CreateLead(ctx context.Context, userID, realUserID int64, in *model.ERPCRMLeadInput) (*model.ERPCRMLead, error) {
	acc, err := s.AuthorizeCRM(userID, "crm_lead", "create")
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(in.LeadName) == "" {
		return nil, fmt.Errorf("%w: 线索名称不能为空", ErrERPInvalidInput)
	}

	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	leadNo, err := s.nextDocNo(ctx, tx, "crm_lead", "LD")
	if err != nil {
		return nil, err
	}

	status := strings.TrimSpace(in.Status)
	if status == "" {
		status = "new"
	}
	qual := strings.TrimSpace(in.QualificationStatus)
	if qual == "" {
		qual = "unqualified"
	}
	currency := strings.ToUpper(strings.TrimSpace(in.Currency))
	if currency == "" {
		currency = "USD"
	}
	source := strings.TrimSpace(in.Source)
	if source == "" {
		source = "manual"
	}

	var ownerID *int64
	if !in.IsPool {
		if in.OwnerID != nil && *in.OwnerID > 0 && !acc.OnlyOwn {
			ownerID = in.OwnerID
		} else {
			uid := userID
			ownerID = &uid
		}
	}

	lead := &model.ERPCRMLead{
		LeadNo:              leadNo,
		LeadName:            strings.TrimSpace(in.LeadName),
		CompanyName:         strings.TrimSpace(in.CompanyName),
		ContactName:         strings.TrimSpace(in.ContactName),
		Email:               strings.TrimSpace(in.Email),
		Phone:               strings.TrimSpace(in.Phone),
		WhatsApp:            strings.TrimSpace(in.WhatsApp),
		Website:             strings.TrimSpace(in.Website),
		Country:             strings.TrimSpace(in.Country),
		Region:              strings.TrimSpace(in.Region),
		TerritoryID:         in.TerritoryID,
		Source:              source,
		UTMSource:           strings.TrimSpace(in.UTMSource),
		UTMMedium:           strings.TrimSpace(in.UTMMedium),
		UTMCampaign:         strings.TrimSpace(in.UTMCampaign),
		Status:              status,
		QualificationStatus: qual,
		IsPool:              in.IsPool,
		OwnerID:             ownerID,
		NextFollowupAt:      in.NextFollowupAt,
		EstimatedValue:      math.Max(0, in.EstimatedValue),
		Currency:            currency,
		Tags:                in.Tags,
		Notes:               strings.TrimSpace(in.Notes),
		CustomFields:        in.CustomFields,
		CreatedBy:           &userID,
	}

	created, err := s.repo.CreateLeadTx(ctx, tx, lead)
	if err != nil {
		return nil, err
	}
	s.logActivitySafe(ctx, tx, model.ERPDocumentActivityInput{
		Doctype:         "crm_lead",
		DocID:           created.ID,
		DocNo:           created.LeadNo,
		ActivityType:    "system",
		Content:         fmt.Sprintf("创建销售线索 %s（%s）", created.LeadNo, created.LeadName),
		ActorUserID:     userID,
		RealActorUserID: realUserID,
	})
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetLead(created.ID)
}

func (s *ERPCRMBuyingService) UpdateLead(userID, id int64, in *model.ERPCRMLeadInput) (*model.ERPCRMLead, error) {
	acc, err := s.AuthorizeCRM(userID, "crm_lead", "write")
	if err != nil {
		return nil, err
	}
	existing, err := s.repo.GetLead(id)
	if err != nil {
		return nil, err
	}
	if acc.OnlyOwn && (existing.OwnerID == nil || *existing.OwnerID != userID) {
		return nil, fmt.Errorf("%w: 仅可编辑本人负责的线索", ErrERPPermissionDenied)
	}

	status := strings.TrimSpace(in.Status)
	if status == "" {
		status = existing.Status
	}
	qual := strings.TrimSpace(in.QualificationStatus)
	if qual == "" {
		qual = existing.QualificationStatus
	}

	firstRespAt := existing.FirstResponseAt
	firstRespSec := existing.FirstResponseSeconds
	if firstRespAt == nil && existing.Status == "new" && status != "new" {
		now := time.Now()
		sec := int64(math.Max(0, now.Sub(existing.CreatedAt).Seconds()))
		firstRespAt = &now
		firstRespSec = &sec
	}

	ownerID := existing.OwnerID
	if !acc.OnlyOwn && in.OwnerID != nil {
		ownerID = in.OwnerID
	}
	if in.IsPool {
		ownerID = nil
	}

	next := &model.ERPCRMLead{
		LeadName:             nonEmptyStr(strings.TrimSpace(in.LeadName), existing.LeadName),
		CompanyName:          strings.TrimSpace(in.CompanyName),
		ContactName:          strings.TrimSpace(in.ContactName),
		Email:                strings.TrimSpace(in.Email),
		Phone:                strings.TrimSpace(in.Phone),
		WhatsApp:             strings.TrimSpace(in.WhatsApp),
		Website:              strings.TrimSpace(in.Website),
		Country:              strings.TrimSpace(in.Country),
		Region:               strings.TrimSpace(in.Region),
		TerritoryID:          in.TerritoryID,
		Source:               nonEmptyStr(strings.TrimSpace(in.Source), existing.Source),
		UTMSource:            strings.TrimSpace(in.UTMSource),
		UTMMedium:            strings.TrimSpace(in.UTMMedium),
		UTMCampaign:          strings.TrimSpace(in.UTMCampaign),
		Status:               status,
		QualificationStatus:  qual,
		IsPool:               in.IsPool,
		OwnerID:              ownerID,
		FirstResponseAt:      firstRespAt,
		FirstResponseSeconds: firstRespSec,
		NextFollowupAt:       in.NextFollowupAt,
		EstimatedValue:       math.Max(0, in.EstimatedValue),
		Currency:             nonEmptyStr(strings.ToUpper(strings.TrimSpace(in.Currency)), existing.Currency),
		Tags:                 in.Tags,
		Notes:                strings.TrimSpace(in.Notes),
		CustomFields:         in.CustomFields,
	}
	return s.repo.UpdateLead(id, next)
}

func (s *ERPCRMBuyingService) DeleteLead(userID, id int64) error {
	acc, err := s.AuthorizeCRM(userID, "crm_lead", "delete")
	if err != nil {
		return err
	}
	existing, err := s.repo.GetLead(id)
	if err != nil {
		return err
	}
	if existing.ConvertedCustomerID != nil {
		return fmt.Errorf("%w: 已转化的线索不可删除", ErrERPInvalidInput)
	}
	if acc.OnlyOwn && (existing.OwnerID == nil || *existing.OwnerID != userID) {
		return fmt.Errorf("%w: 仅可删除本人线索", ErrERPPermissionDenied)
	}
	return s.repo.DeleteLead(id)
}

func (s *ERPCRMBuyingService) ClaimLead(ctx context.Context, userID, realUserID, id int64) (*model.ERPCRMLead, error) {
	if _, err := s.AuthorizeCRM(userID, "crm_lead", "write"); err != nil {
		return nil, err
	}
	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	if err := s.repo.ClaimLeadTx(ctx, tx, id, userID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("%w: 线索已被他人领取或不在公海池中", ErrERPInvalidInput)
		}
		return nil, err
	}
	s.logActivitySafe(ctx, tx, model.ERPDocumentActivityInput{
		Doctype:         "crm_lead",
		DocID:           id,
		ActivityType:    "status_change",
		Content:         "从公海线索池领取线索",
		ActorUserID:     userID,
		RealActorUserID: realUserID,
	})
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetLead(id)
}

func (s *ERPCRMBuyingService) ReleaseLead(ctx context.Context, userID, realUserID, id int64, reason string) (*model.ERPCRMLead, error) {
	acc, err := s.AuthorizeCRM(userID, "crm_lead", "write")
	if err != nil {
		return nil, err
	}
	existing, err := s.repo.GetLead(id)
	if err != nil {
		return nil, err
	}
	if acc.OnlyOwn && (existing.OwnerID == nil || *existing.OwnerID != userID) {
		return nil, fmt.Errorf("%w: 仅可退回本人负责的线索", ErrERPPermissionDenied)
	}
	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	if err := s.repo.ReleaseLeadTx(ctx, tx, id); err != nil {
		return nil, err
	}
	note := "退回公海线索池"
	if r := strings.TrimSpace(reason); r != "" {
		note += "，原因：" + r
	}
	s.logActivitySafe(ctx, tx, model.ERPDocumentActivityInput{
		Doctype:         "crm_lead",
		DocID:           id,
		DocNo:           existing.LeadNo,
		ActivityType:    "status_change",
		Content:         note,
		ActorUserID:     userID,
		RealActorUserID: realUserID,
	})
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetLead(id)
}

func (s *ERPCRMBuyingService) ConvertLead(ctx context.Context, userID, realUserID, leadID int64, req *model.ERPCRMLeadConvertRequest) (*model.ERPCRMLeadConvertResult, error) {
	acc, err := s.AuthorizeCRM(userID, "crm_lead", "write")
	if err != nil {
		return nil, err
	}
	lead, err := s.repo.GetLead(leadID)
	if err != nil {
		return nil, err
	}
	if lead.Status == "converted" && lead.ConvertedCustomerID != nil {
		return nil, fmt.Errorf("%w: 该线索已完成转化", ErrERPInvalidInput)
	}
	if acc.OnlyOwn && !lead.IsPool && (lead.OwnerID == nil || *lead.OwnerID != userID) {
		return nil, fmt.Errorf("%w: 仅可转化本人负责的线索", ErrERPPermissionDenied)
	}
	if req == nil {
		req = &model.ERPCRMLeadConvertRequest{}
	}

	ownerID := userID
	if lead.OwnerID != nil && *lead.OwnerID > 0 {
		ownerID = *lead.OwnerID
	}

	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	var customer *model.TradeCustomer
	if req.ExistingCustomerID != nil && *req.ExistingCustomerID > 0 {
		customer, err = s.repo.GetTradeCustomerBasicTx(ctx, tx, *req.ExistingCustomerID)
		if err != nil {
			return nil, fmt.Errorf("%w: 指定的已有客户不存在", ErrERPNotFound)
		}
	} else {
		level := strings.ToUpper(strings.TrimSpace(req.CustomerLevel))
		if level != "A" && level != "B" && level != "C" {
			level = "B"
		}
		customer, err = s.repo.CreateCustomerFromLeadTx(ctx, tx, &model.TradeCustomer{
			OwnerID:       ownerID,
			Name:          lead.LeadName,
			CompanyName:   lead.CompanyName,
			Country:       lead.Country,
			Region:        lead.Region,
			ContactName:   nonEmptyStr(lead.ContactName, lead.LeadName),
			Email:         lead.Email,
			Phone:         nonEmptyStr(lead.Phone, lead.WhatsApp),
			Source:        NormalizeTradeCustomerSource(lead.Source),
			CustomerLevel: level,
			Tags:          lead.Tags,
			Notes:         nonEmptyStr(strings.TrimSpace(req.Notes), lead.Notes),
		})
		if err != nil {
			return nil, err
		}
	}

	var opp *model.ERPCRMOpportunity
	var oppIDPtr *int64
	if req.CreateOpportunity || strings.TrimSpace(req.OpportunityTitle) != "" {
		var stage *model.ERPCRMSalesStage
		if req.StageID != nil && *req.StageID > 0 {
			stage, err = s.repo.GetSalesStage(*req.StageID)
		} else {
			stage, err = s.repo.GetFirstOpenSalesStage()
		}
		if err != nil {
			return nil, fmt.Errorf("resolve initial sales stage: %w", err)
		}

		oppNo, err := s.nextDocNo(ctx, tx, "crm_opportunity", "OPP")
		if err != nil {
			return nil, err
		}
		oppTitle := strings.TrimSpace(req.OpportunityTitle)
		if oppTitle == "" {
			oppTitle = fmt.Sprintf("%s 商机", nonEmptyStr(lead.CompanyName, lead.LeadName))
		}
		currency := strings.ToUpper(strings.TrimSpace(req.Currency))
		if currency == "" {
			currency = nonEmptyStr(lead.Currency, "USD")
		}
		fx := req.ExchangeRateCNY
		if fx <= 0 {
			if currency == "CNY" {
				fx = 1.0
			} else {
				fx = 7.2
			}
		}
		expAmt := lead.EstimatedValue
		if req.ExpectedAmount != nil && *req.ExpectedAmount >= 0 {
			expAmt = *req.ExpectedAmount
		}
		oppItems := buildOppItemsFromInput(req.Items)
		if len(oppItems) > 0 {
			sum := 0.0
			for _, it := range oppItems {
				sum += it.Amount
			}
			if sum > 0 {
				expAmt = sum
			}
		}
		expCNY, weightedCNY := ComputeOpportunityWeightedAmount(expAmt, fx, stage.DefaultProbability)

		lid := lead.ID
		cid := customer.ID
		opp, err = s.repo.CreateOpportunityTx(ctx, tx, &model.ERPCRMOpportunity{
			OppNo:             oppNo,
			Title:             oppTitle,
			LeadID:            &lid,
			CustomerID:        &cid,
			StageID:           stage.ID,
			Status:            "open",
			Probability:       stage.DefaultProbability,
			Currency:          currency,
			ExpectedAmount:    expAmt,
			ExchangeRateCNY:   fx,
			ExpectedAmountCNY: expCNY,
			WeightedAmountCNY: weightedCNY,
			ExpectedCloseDate: strings.TrimSpace(req.ExpectedCloseDate),
			OwnerID:           ownerID,
			Source:            lead.Source,
			Notes:             nonEmptyStr(strings.TrimSpace(req.Notes), lead.Notes),
			CreatedBy:         &userID,
		}, oppItems)
		if err != nil {
			return nil, err
		}
		oid := opp.ID
		oppIDPtr = &oid

		s.recordLinkSafe(ctx, tx, model.ERPDocumentLinkInput{
			SourceDoctype: "crm_lead",
			SourceID:      lead.ID,
			SourceNo:      lead.LeadNo,
			TargetDoctype: "crm_opportunity",
			TargetID:      opp.ID,
			TargetNo:      opp.OppNo,
			LinkType:      "converted_to",
			CreatedBy:     &userID,
		})
	}

	if err := s.repo.MarkLeadConvertedTx(ctx, tx, lead.ID, customer.ID, oppIDPtr, ownerID); err != nil {
		return nil, err
	}

	s.recordLinkSafe(ctx, tx, model.ERPDocumentLinkInput{
		SourceDoctype: "crm_lead",
		SourceID:      lead.ID,
		SourceNo:      lead.LeadNo,
		TargetDoctype: "trade_customer",
		TargetID:      customer.ID,
		TargetNo:      customer.CustomerCode,
		LinkType:      "converted_to",
		CreatedBy:     &userID,
	})
	s.logActivitySafe(ctx, tx, model.ERPDocumentActivityInput{
		Doctype:         "crm_lead",
		DocID:           lead.ID,
		DocNo:           lead.LeadNo,
		ActivityType:    "status_change",
		Content:         fmt.Sprintf("线索已转化为正式客户 %s (%s)", customer.CustomerCode, customer.Name),
		ActorUserID:     userID,
		RealActorUserID: realUserID,
	})

	if err := tx.Commit(); err != nil {
		return nil, err
	}

	updatedLead, _ := s.repo.GetLead(lead.ID)
	if opp != nil {
		if loadedOpp, err := s.repo.GetOpportunity(opp.ID); err == nil {
			opp = loadedOpp
		}
	}
	return &model.ERPCRMLeadConvertResult{
		Lead:        updatedLead,
		Customer:    customer,
		Opportunity: opp,
	}, nil
}

// ============================================================================
// CRM: Opportunities, Kanban Stage Transition & Convert to Trade Order
// ============================================================================

func buildOppItemsFromInput(in []model.ERPCRMOpportunityItemIn) []model.ERPCRMOpportunityItem {
	items := make([]model.ERPCRMOpportunityItem, 0, len(in))
	for idx, it := range in {
		qty := it.Qty
		if qty <= 0 {
			qty = 1
		}
		unit := strings.TrimSpace(it.Unit)
		if unit == "" {
			unit = "件"
		}
		price := math.Max(0, it.ExpectedPrice)
		items = append(items, model.ERPCRMOpportunityItem{
			LineNo:        idx + 1,
			ItemID:        it.ItemID,
			SKU:           strings.TrimSpace(it.SKU),
			ProductName:   strings.TrimSpace(it.ProductName),
			Specification: strings.TrimSpace(it.Specification),
			Qty:           qty,
			Unit:          unit,
			ExpectedPrice: price,
			Amount:        math.Round(qty*price*100) / 100,
			Notes:         strings.TrimSpace(it.Notes),
		})
	}
	return items
}

func (s *ERPCRMBuyingService) ListOpportunities(userID int64, filter model.ERPCRMOpportunityFilter) ([]model.ERPCRMOpportunity, int64, error) {
	acc, err := s.AuthorizeCRM(userID, "crm_opportunity", "read")
	if err != nil {
		return nil, 0, err
	}
	if acc.OnlyOwn {
		filter.OnlyOwnUserID = &userID
	}
	return s.repo.ListOpportunities(filter)
}

func (s *ERPCRMBuyingService) GetOpportunity(userID, id int64) (*model.ERPCRMOpportunity, error) {
	acc, err := s.AuthorizeCRM(userID, "crm_opportunity", "read")
	if err != nil {
		return nil, err
	}
	opp, err := s.repo.GetOpportunity(id)
	if err != nil {
		return nil, err
	}
	if acc.OnlyOwn && opp.OwnerID != userID {
		return nil, fmt.Errorf("%w: 无权查看其他业务员的商机", ErrERPPermissionDenied)
	}
	acts, _, _ := s.repo.ListActivities(model.ERPCRMActivityFilter{
		EntityType: "opportunity",
		EntityID:   &id,
		Page:       1,
		Size:       50,
	})
	opp.Activities = acts
	return opp, nil
}

func (s *ERPCRMBuyingService) CreateOpportunity(ctx context.Context, userID, realUserID int64, in *model.ERPCRMOpportunityInput) (*model.ERPCRMOpportunity, error) {
	acc, err := s.AuthorizeCRM(userID, "crm_opportunity", "create")
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(in.Title) == "" {
		return nil, fmt.Errorf("%w: 商机标题不能为空", ErrERPInvalidInput)
	}

	var stage *model.ERPCRMSalesStage
	if in.StageID > 0 {
		stage, err = s.repo.GetSalesStage(in.StageID)
	} else {
		stage, err = s.repo.GetFirstOpenSalesStage()
	}
	if err != nil {
		return nil, fmt.Errorf("%w: 销售阶段不存在", ErrERPInvalidInput)
	}
	if stage.IsClosedLost && strings.TrimSpace(in.LostReason) == "" {
		return nil, fmt.Errorf("%w: 标记商机为丢单关闭时必须填写丢单原因 (lost_reason)", ErrERPInvalidInput)
	}

	prob := stage.DefaultProbability
	if in.Probability != nil {
		prob = *in.Probability
	}
	status := "open"
	var wonAt, lostAt *time.Time
	now := time.Now()
	if stage.IsClosedWon {
		status = "won"
		prob = 100
		wonAt = &now
	} else if stage.IsClosedLost {
		status = "lost"
		prob = 0
		lostAt = &now
	}

	currency := strings.ToUpper(strings.TrimSpace(in.Currency))
	if currency == "" {
		currency = "USD"
	}
	fx := in.ExchangeRateCNY
	if fx <= 0 {
		if currency == "CNY" {
			fx = 1.0
		} else {
			fx = 7.2
		}
	}

	items := buildOppItemsFromInput(in.Items)
	expAmt := math.Max(0, in.ExpectedAmount)
	if len(items) > 0 {
		sum := 0.0
		for _, it := range items {
			sum += it.Amount
		}
		if sum > 0 {
			expAmt = sum
		}
	}
	expCNY, weightedCNY := ComputeOpportunityWeightedAmount(expAmt, fx, prob)

	ownerID := userID
	if !acc.OnlyOwn && in.OwnerID != nil && *in.OwnerID > 0 {
		ownerID = *in.OwnerID
	}

	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	oppNo, err := s.nextDocNo(ctx, tx, "crm_opportunity", "OPP")
	if err != nil {
		return nil, err
	}
	opp := &model.ERPCRMOpportunity{
		OppNo:             oppNo,
		Title:             strings.TrimSpace(in.Title),
		LeadID:            in.LeadID,
		CustomerID:        in.CustomerID,
		StageID:           stage.ID,
		Status:            status,
		Probability:       prob,
		Currency:          currency,
		ExpectedAmount:    expAmt,
		ExchangeRateCNY:   fx,
		ExpectedAmountCNY: expCNY,
		WeightedAmountCNY: weightedCNY,
		ExpectedCloseDate: strings.TrimSpace(in.ExpectedCloseDate),
		OwnerID:           ownerID,
		Source:            nonEmptyStr(strings.TrimSpace(in.Source), "manual"),
		CompetitorNames:   strings.TrimSpace(in.CompetitorNames),
		LostReason:        strings.TrimSpace(in.LostReason),
		LostDetail:        strings.TrimSpace(in.LostDetail),
		LostAt:            lostAt,
		WonAt:             wonAt,
		NextFollowupAt:    in.NextFollowupAt,
		Notes:             strings.TrimSpace(in.Notes),
		CustomFields:      in.CustomFields,
		CreatedBy:         &userID,
	}

	created, err := s.repo.CreateOpportunityTx(ctx, tx, opp, items)
	if err != nil {
		return nil, err
	}
	s.logActivitySafe(ctx, tx, model.ERPDocumentActivityInput{
		Doctype:         "crm_opportunity",
		DocID:           created.ID,
		DocNo:           created.OppNo,
		ActivityType:    "system",
		Content:         fmt.Sprintf("创建销售商机 %s（%s），预计金额 %s %.2f", created.OppNo, created.Title, created.Currency, created.ExpectedAmount),
		ActorUserID:     userID,
		RealActorUserID: realUserID,
	})
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetOpportunity(created.ID)
}

func (s *ERPCRMBuyingService) UpdateOpportunity(ctx context.Context, userID, id int64, in *model.ERPCRMOpportunityInput) (*model.ERPCRMOpportunity, error) {
	acc, err := s.AuthorizeCRM(userID, "crm_opportunity", "write")
	if err != nil {
		return nil, err
	}
	existing, err := s.repo.GetOpportunity(id)
	if err != nil {
		return nil, err
	}
	if acc.OnlyOwn && existing.OwnerID != userID {
		return nil, fmt.Errorf("%w: 仅可编辑本人负责的商机", ErrERPPermissionDenied)
	}

	stageID := existing.StageID
	if in.StageID > 0 {
		stageID = in.StageID
	}
	stage, err := s.repo.GetSalesStage(stageID)
	if err != nil {
		return nil, fmt.Errorf("%w: 销售阶段不存在", ErrERPInvalidInput)
	}

	lostReason := nonEmptyStr(strings.TrimSpace(in.LostReason), existing.LostReason)
	if stage.IsClosedLost && lostReason == "" {
		return nil, fmt.Errorf("%w: 标记商机为丢单关闭时必须填写丢单原因 (lost_reason)", ErrERPInvalidInput)
	}

	prob := existing.Probability
	if stageID != existing.StageID {
		prob = stage.DefaultProbability
	}
	if in.Probability != nil {
		prob = *in.Probability
	}

	status := "open"
	wonAt := existing.WonAt
	lostAt := existing.LostAt
	now := time.Now()
	if stage.IsClosedWon {
		status = "won"
		prob = 100
		if wonAt == nil {
			wonAt = &now
		}
	} else if stage.IsClosedLost {
		status = "lost"
		prob = 0
		if lostAt == nil {
			lostAt = &now
		}
	}

	currency := nonEmptyStr(strings.ToUpper(strings.TrimSpace(in.Currency)), existing.Currency)
	fx := in.ExchangeRateCNY
	if fx <= 0 {
		fx = existing.ExchangeRateCNY
		if fx <= 0 {
			fx = 7.2
		}
	}

	replaceItems := in.Items != nil
	items := buildOppItemsFromInput(in.Items)
	expAmt := in.ExpectedAmount
	if replaceItems && len(items) > 0 {
		sum := 0.0
		for _, it := range items {
			sum += it.Amount
		}
		if sum > 0 {
			expAmt = sum
		}
	} else if expAmt <= 0 {
		expAmt = existing.ExpectedAmount
	}
	expCNY, weightedCNY := ComputeOpportunityWeightedAmount(expAmt, fx, prob)

	ownerID := existing.OwnerID
	if !acc.OnlyOwn && in.OwnerID != nil && *in.OwnerID > 0 {
		ownerID = *in.OwnerID
	}

	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	next := &model.ERPCRMOpportunity{
		ID:                id,
		Title:             nonEmptyStr(strings.TrimSpace(in.Title), existing.Title),
		LeadID:            in.LeadID,
		CustomerID:        in.CustomerID,
		StageID:           stage.ID,
		Status:            status,
		Probability:       prob,
		Currency:          currency,
		ExpectedAmount:    expAmt,
		ExchangeRateCNY:   fx,
		ExpectedAmountCNY: expCNY,
		WeightedAmountCNY: weightedCNY,
		ExpectedCloseDate: strings.TrimSpace(in.ExpectedCloseDate),
		OwnerID:           ownerID,
		Source:            nonEmptyStr(strings.TrimSpace(in.Source), existing.Source),
		CompetitorNames:   strings.TrimSpace(in.CompetitorNames),
		LostReason:        lostReason,
		LostDetail:        strings.TrimSpace(in.LostDetail),
		LostAt:            lostAt,
		WonAt:             wonAt,
		NextFollowupAt:    in.NextFollowupAt,
		Notes:             strings.TrimSpace(in.Notes),
		CustomFields:      in.CustomFields,
	}
	if err := s.repo.UpdateOpportunityTx(ctx, tx, next, items, replaceItems); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetOpportunity(id)
}

func (s *ERPCRMBuyingService) TransitionOpportunityStage(
	ctx context.Context, userID, realUserID, id int64, req *model.ERPCRMOpportunityStageTransition,
) (*model.ERPCRMOpportunity, error) {
	acc, err := s.AuthorizeCRM(userID, "crm_opportunity", "write")
	if err != nil {
		return nil, err
	}
	opp, err := s.repo.GetOpportunity(id)
	if err != nil {
		return nil, err
	}
	if acc.OnlyOwn && opp.OwnerID != userID {
		return nil, fmt.Errorf("%w: 仅可推进本人负责的商机阶段", ErrERPPermissionDenied)
	}
	stage, err := s.repo.GetSalesStage(req.StageID)
	if err != nil {
		return nil, fmt.Errorf("%w: 目标销售阶段不存在", ErrERPInvalidInput)
	}

	// MANDATORY lost_reason guard on closed-lost stage!
	lostReason := strings.TrimSpace(req.LostReason)
	if stage.IsClosedLost && lostReason == "" {
		return nil, fmt.Errorf("%w: 标记为「%s」时必须填写丢单原因 (lost_reason)", ErrERPInvalidInput, stage.Name)
	}

	prob := stage.DefaultProbability
	if req.Probability != nil && !stage.IsClosedWon && !stage.IsClosedLost {
		if *req.Probability < 0 || *req.Probability > 100 {
			return nil, fmt.Errorf("%w: 赢率必须在 0-100 之间", ErrERPInvalidInput)
		}
		prob = *req.Probability
	}
	status := "open"
	if stage.IsClosedWon {
		status = "won"
		prob = 100
	} else if stage.IsClosedLost {
		status = "lost"
		prob = 0
	}
	_, weightedCNY := ComputeOpportunityWeightedAmount(opp.ExpectedAmount, opp.ExchangeRateCNY, prob)

	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	if err := s.repo.UpdateOpportunityStageTx(
		ctx, tx, id, stage.ID, status, prob, weightedCNY,
		lostReason, strings.TrimSpace(req.LostDetail), strings.TrimSpace(req.CompetitorNames),
		stage.IsClosedWon, stage.IsClosedLost,
	); err != nil {
		return nil, err
	}

	content := fmt.Sprintf("商机阶段变更为「%s」（赢率 %.0f%%，加权预测 ¥%.2f）", stage.Name, prob, weightedCNY)
	if stage.IsClosedLost {
		content += fmt.Sprintf("，丢单原因：%s", lostReason)
	}
	if note := strings.TrimSpace(req.Note); note != "" {
		content += "；备注：" + note
	}
	s.logActivitySafe(ctx, tx, model.ERPDocumentActivityInput{
		Doctype:         "crm_opportunity",
		DocID:           opp.ID,
		DocNo:           opp.OppNo,
		ActivityType:    "status_change",
		Content:         content,
		ActorUserID:     userID,
		RealActorUserID: realUserID,
	})
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetOpportunity(id)
}

func (s *ERPCRMBuyingService) DeleteOpportunity(userID, id int64) error {
	acc, err := s.AuthorizeCRM(userID, "crm_opportunity", "delete")
	if err != nil {
		return err
	}
	opp, err := s.repo.GetOpportunity(id)
	if err != nil {
		return err
	}
	if opp.ConvertedOrderID != nil {
		return fmt.Errorf("%w: 已转外贸订单的商机不可删除", ErrERPInvalidInput)
	}
	if acc.OnlyOwn && opp.OwnerID != userID {
		return fmt.Errorf("%w: 仅可删除本人商机", ErrERPPermissionDenied)
	}
	return s.repo.DeleteOpportunity(id)
}

func (s *ERPCRMBuyingService) ConvertOpportunityToTradeOrder(
	ctx context.Context, userID, realUserID, oppID int64, req *model.ERPCRMOpportunityConvertOrderRequest,
) (*model.ERPCRMOpportunityConvertOrderResult, error) {
	acc, err := s.AuthorizeCRM(userID, "crm_opportunity", "write")
	if err != nil {
		return nil, err
	}
	opp, err := s.repo.GetOpportunity(oppID)
	if err != nil {
		return nil, err
	}
	if acc.OnlyOwn && opp.OwnerID != userID {
		return nil, fmt.Errorf("%w: 仅可转化本人负责的商机", ErrERPPermissionDenied)
	}
	if opp.ConvertedOrderID != nil && *opp.ConvertedOrderID > 0 {
		return nil, fmt.Errorf("%w: 该商机已关联外贸订单 %s，请勿重复转化", ErrERPInvalidInput, opp.ConvertedOrderNo)
	}
	if req == nil {
		req = &model.ERPCRMOpportunityConvertOrderRequest{}
	}

	// Resolve customer ID
	var customerID int64
	if req.CustomerID != nil && *req.CustomerID > 0 {
		customerID = *req.CustomerID
	} else if opp.CustomerID != nil && *opp.CustomerID > 0 {
		customerID = *opp.CustomerID
	}

	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	// If no customer yet but linked to lead, auto-create customer from lead!
	if customerID == 0 && opp.LeadID != nil && *opp.LeadID > 0 {
		lead, lErr := s.repo.GetLead(*opp.LeadID)
		if lErr == nil && lead != nil {
			if lead.ConvertedCustomerID != nil && *lead.ConvertedCustomerID > 0 {
				customerID = *lead.ConvertedCustomerID
			} else {
				cust, cErr := s.repo.CreateCustomerFromLeadTx(ctx, tx, &model.TradeCustomer{
					OwnerID:       opp.OwnerID,
					Name:          lead.LeadName,
					CompanyName:   lead.CompanyName,
					Country:       lead.Country,
					Region:        lead.Region,
					ContactName:   nonEmptyStr(lead.ContactName, lead.LeadName),
					Email:         lead.Email,
					Phone:         nonEmptyStr(lead.Phone, lead.WhatsApp),
					Source:        NormalizeTradeCustomerSource(lead.Source),
					CustomerLevel: "B",
					Tags:          lead.Tags,
					Notes:         lead.Notes,
				})
				if cErr != nil {
					return nil, cErr
				}
				customerID = cust.ID
				oid := opp.ID
				_ = s.repo.MarkLeadConvertedTx(ctx, tx, lead.ID, customerID, &oid, opp.OwnerID)
			}
		}
	}
	if customerID <= 0 {
		return nil, fmt.Errorf("%w: 请先为商机关联合同客户（customer_id）后再转为外贸订单", ErrERPInvalidInput)
	}

	// Check B2B Credit Control (strictly decoupled from trade_customer_credit_entries!)
	creditWarning := ""
	if cc, ccErr := s.repo.GetCreditControl(customerID); ccErr == nil && cc != nil {
		if cc.IsOnHold {
			return nil, fmt.Errorf("%w: 客户「%s」当前处于授信冻结停发状态，禁止创建新订单", ErrERPCreditLimitExceeded, cc.CustomerName)
		}
		if cc.CreditLimit > 0 && cc.TotalExposure+opp.ExpectedAmount > cc.CreditLimit {
			policy := s.repo.GetCreditLimitPolicy()
			msg := fmt.Sprintf("客户「%s」预计总敞口 %.2f 超出授信额度 %.2f %s",
				cc.CustomerName, cc.TotalExposure+opp.ExpectedAmount, cc.CreditLimit, cc.CreditLimitCurrency)
			if policy == "block" {
				return nil, fmt.Errorf("%w: %s", ErrERPCreditLimitExceeded, msg)
			}
			creditWarning = "授信预警：" + msg
		}
	}

	orderID, orderNo, err := s.repo.ConvertOpportunityToTradeOrderTx(ctx, tx, opp, req, customerID, userID)
	if err != nil {
		return nil, err
	}

	s.recordLinkSafe(ctx, tx, model.ERPDocumentLinkInput{
		SourceDoctype: "crm_opportunity",
		SourceID:      opp.ID,
		SourceNo:      opp.OppNo,
		TargetDoctype: "trade_order",
		TargetID:      orderID,
		TargetNo:      orderNo,
		LinkType:      "converted_to",
		CreatedBy:     &userID,
	})
	s.logActivitySafe(ctx, tx, model.ERPDocumentActivityInput{
		Doctype:         "crm_opportunity",
		DocID:           opp.ID,
		DocNo:           opp.OppNo,
		ActivityType:    "link_created",
		Content:         fmt.Sprintf("一键转化为外贸报价/订单 %s", orderNo),
		ActorUserID:     userID,
		RealActorUserID: realUserID,
	})
	if err := tx.Commit(); err != nil {
		return nil, err
	}

	updatedOpp, _ := s.repo.GetOpportunity(opp.ID)
	return &model.ERPCRMOpportunityConvertOrderResult{
		Opportunity:   updatedOpp,
		OrderID:       orderID,
		OrderNo:       orderNo,
		CustomerID:    customerID,
		CreditWarning: creditWarning,
	}, nil
}

// ============================================================================
// CRM: Activities & Due-Today Followups
// ============================================================================

func (s *ERPCRMBuyingService) ListActivities(userID int64, filter model.ERPCRMActivityFilter) ([]model.ERPCRMActivity, int64, error) {
	acc, err := s.AuthorizeCRM(userID, "crm_activity", "read")
	if err != nil {
		return nil, 0, err
	}
	if acc.OnlyOwn {
		filter.OnlyOwnUserID = &userID
	}
	return s.repo.ListActivities(filter)
}

func (s *ERPCRMBuyingService) ListDueTodayActivities(userID int64) ([]model.ERPCRMDueFollowupItem, error) {
	acc, err := s.AuthorizeCRM(userID, "crm_activity", "read")
	if err != nil {
		return nil, err
	}
	var onlyOwn *int64
	if acc.OnlyOwn {
		onlyOwn = &userID
	}
	now := time.Now()
	endOfToday := time.Date(now.Year(), now.Month(), now.Day(), 23, 59, 59, 0, now.Location())
	return s.repo.ListDueTodayFollowups(onlyOwn, endOfToday)
}

func (s *ERPCRMBuyingService) CreateActivity(ctx context.Context, userID int64, in *model.ERPCRMActivityInput) (*model.ERPCRMActivity, error) {
	if _, err := s.AuthorizeCRM(userID, "crm_activity", "create"); err != nil {
		return nil, err
	}
	if strings.TrimSpace(in.Summary) == "" {
		return nil, fmt.Errorf("%w: 跟进内容不能为空", ErrERPInvalidInput)
	}
	actType := strings.TrimSpace(in.ActivityType)
	if actType == "" {
		actType = "followup"
	}
	status := strings.TrimSpace(in.Status)
	if status == "" {
		status = "done"
	}

	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	created, err := s.repo.CreateActivityTx(ctx, tx, &model.ERPCRMActivity{
		EntityType:     in.EntityType,
		EntityID:       in.EntityID,
		ActivityType:   actType,
		Channel:        strings.TrimSpace(in.Channel),
		Summary:        strings.TrimSpace(in.Summary),
		Outcome:        strings.TrimSpace(in.Outcome),
		NextFollowupAt: in.NextFollowupAt,
		ScheduledAt:    in.ScheduledAt,
		Status:         status,
		OwnerID:        userID,
		CreatedBy:      &userID,
	})
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return created, nil
}

func (s *ERPCRMBuyingService) UpdateActivity(userID, id int64, status, summary, outcome string, nextFollowup *time.Time) (*model.ERPCRMActivity, error) {
	acc, err := s.AuthorizeCRM(userID, "crm_activity", "write")
	if err != nil {
		return nil, err
	}
	existing, err := s.repo.GetActivity(id)
	if err != nil {
		return nil, err
	}
	if acc.OnlyOwn && existing.OwnerID != userID {
		return nil, fmt.Errorf("%w: 仅可修改本人跟进记录", ErrERPPermissionDenied)
	}
	return s.repo.UpdateActivity(id, strings.TrimSpace(status), strings.TrimSpace(summary), strings.TrimSpace(outcome), nextFollowup)
}

func (s *ERPCRMBuyingService) DeleteActivity(userID, id int64) error {
	acc, err := s.AuthorizeCRM(userID, "crm_activity", "delete")
	if err != nil {
		return err
	}
	existing, err := s.repo.GetActivity(id)
	if err != nil {
		return err
	}
	if acc.OnlyOwn && existing.OwnerID != userID {
		return fmt.Errorf("%w: 仅可删除本人跟进记录", ErrERPPermissionDenied)
	}
	return s.repo.DeleteActivity(id)
}

// ============================================================================
// CRM: B2B Credit Controls, Blanket Orders, Sales Partners & Dashboard
// ============================================================================

func (s *ERPCRMBuyingService) ListCreditControls(userID int64, search string, onlyOnHold bool) ([]model.ERPCRMCreditControl, error) {
	acc, err := s.AuthorizeCRM(userID, "crm_credit_control", "read")
	if err != nil {
		return nil, err
	}
	var onlyOwn *int64
	if acc.OnlyOwn {
		onlyOwn = &userID
	}
	return s.repo.ListCreditControls(onlyOwn, search, onlyOnHold)
}

func (s *ERPCRMBuyingService) GetCreditControl(userID, customerID int64) (*model.ERPCRMCreditControl, error) {
	acc, err := s.AuthorizeCRM(userID, "crm_credit_control", "read")
	if err != nil {
		return nil, err
	}
	cc, err := s.repo.GetCreditControl(customerID)
	if err != nil {
		return nil, err
	}
	if acc.OnlyOwn && cc.OwnerID != userID {
		return nil, fmt.Errorf("%w: 无权查看其他业务员的客户授信信息", ErrERPPermissionDenied)
	}
	return cc, nil
}

func (s *ERPCRMBuyingService) UpdateCreditControl(userID, customerID int64, req *model.ERPCRMCreditControlUpdate) (*model.ERPCRMCreditControl, error) {
	if _, err := s.AuthorizeCRM(userID, "crm_credit_control", "write"); err != nil {
		return nil, err
	}
	if req.CreditLimit != nil && *req.CreditLimit < 0 {
		return nil, fmt.Errorf("%w: 授信额度不能小于 0", ErrERPInvalidInput)
	}
	if req.OverdueThreshold != nil && *req.OverdueThreshold < 0 {
		return nil, fmt.Errorf("%w: 逾期限额不能小于 0", ErrERPInvalidInput)
	}
	return s.repo.UpdateCreditControl(customerID, req)
}

func (s *ERPCRMBuyingService) ListBlanketOrders(userID int64, orderType, status, search string) ([]model.ERPBlanketOrder, error) {
	acc, err := s.AuthorizeCRM(userID, "blanket_order", "read")
	if err != nil {
		return nil, err
	}
	if acc.IsSalesRole && !acc.IsAdmin && !acc.IsManager {
		// Sales seats can never inspect purchasing blanket orders!
		orderType = "selling"
	}
	var onlyOwn *int64
	if acc.OnlyOwn {
		onlyOwn = &userID
	}
	return s.repo.ListBlanketOrders(orderType, status, search, onlyOwn)
}

func (s *ERPCRMBuyingService) GetBlanketOrder(userID, id int64) (*model.ERPBlanketOrder, error) {
	acc, err := s.AuthorizeCRM(userID, "blanket_order", "read")
	if err != nil {
		return nil, err
	}
	bo, err := s.repo.GetBlanketOrder(id)
	if err != nil {
		return nil, err
	}
	if bo.OrderType == "purchasing" && acc.IsSalesRole && !acc.IsAdmin && !acc.IsManager {
		return nil, fmt.Errorf("%w: 销售岗位无权查看采购框架协议", ErrERPPermissionDenied)
	}
	if acc.OnlyOwn && bo.OwnerID != userID {
		return nil, fmt.Errorf("%w: 无权查看其他业务员的框架协议", ErrERPPermissionDenied)
	}
	return bo, nil
}

func (s *ERPCRMBuyingService) CreateBlanketOrder(ctx context.Context, userID int64, in *model.ERPBlanketOrderInput) (*model.ERPBlanketOrder, error) {
	acc, err := s.AuthorizeCRM(userID, "blanket_order", "create")
	if err != nil {
		return nil, err
	}
	orderType := strings.TrimSpace(in.OrderType)
	if orderType == "" {
		orderType = "selling"
	}
	if orderType == "purchasing" && acc.IsSalesRole && !acc.IsAdmin && !acc.IsManager {
		return nil, fmt.Errorf("%w: 销售岗位无权创建采购框架协议", ErrERPPermissionDenied)
	}
	if len(in.Items) == 0 {
		return nil, fmt.Errorf("%w: 框架协议至少需要一行物料明细", ErrERPInvalidInput)
	}

	items := make([]model.ERPBlanketOrderItem, 0, len(in.Items))
	totalQty, totalAmt := 0.0, 0.0
	for i, it := range in.Items {
		amt := math.Round(it.Qty*it.Rate*100) / 100
		totalQty += it.Qty
		totalAmt += amt
		items = append(items, model.ERPBlanketOrderItem{
			LineNo:      i + 1,
			ItemID:      it.ItemID,
			SKU:         strings.TrimSpace(it.SKU),
			ProductName: strings.TrimSpace(it.ProductName),
			Unit:        nonEmptyStr(strings.TrimSpace(it.Unit), "件"),
			Qty:         it.Qty,
			Rate:        it.Rate,
			Amount:      amt,
		})
	}

	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	boNo, err := s.nextDocNo(ctx, tx, "blanket_order", "BO")
	if err != nil {
		return nil, err
	}
	status := nonEmptyStr(strings.TrimSpace(in.Status), "active")
	bo := &model.ERPBlanketOrder{
		BlanketNo:        boNo,
		OrderType:        orderType,
		CustomerID:       in.CustomerID,
		SupplierID:       in.SupplierID,
		Title:            nonEmptyStr(strings.TrimSpace(in.Title), boNo),
		Currency:         nonEmptyStr(strings.ToUpper(strings.TrimSpace(in.Currency)), "USD"),
		FromDate:         strings.TrimSpace(in.FromDate),
		ToDate:           strings.TrimSpace(in.ToDate),
		AllowancePercent: math.Max(0, in.AllowancePercent),
		TotalQty:         totalQty,
		TotalAmount:      math.Round(totalAmt*100) / 100,
		Status:           status,
		Terms:            strings.TrimSpace(in.Terms),
		Notes:            strings.TrimSpace(in.Notes),
		OwnerID:          userID,
		CreatedBy:        &userID,
	}
	created, err := s.repo.CreateBlanketOrderTx(ctx, tx, bo, items)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetBlanketOrder(created.ID)
}

func (s *ERPCRMBuyingService) UpdateBlanketOrder(ctx context.Context, userID, id int64, in *model.ERPBlanketOrderInput) (*model.ERPBlanketOrder, error) {
	acc, err := s.AuthorizeCRM(userID, "blanket_order", "write")
	if err != nil {
		return nil, err
	}
	existing, err := s.repo.GetBlanketOrder(id)
	if err != nil {
		return nil, err
	}
	if acc.OnlyOwn && existing.OwnerID != userID {
		return nil, fmt.Errorf("%w: 仅可编辑本人框架协议", ErrERPPermissionDenied)
	}
	items := make([]model.ERPBlanketOrderItem, 0, len(in.Items))
	totalQty, totalAmt := 0.0, 0.0
	for i, it := range in.Items {
		amt := math.Round(it.Qty*it.Rate*100) / 100
		totalQty += it.Qty
		totalAmt += amt
		items = append(items, model.ERPBlanketOrderItem{
			LineNo:      i + 1,
			ItemID:      it.ItemID,
			SKU:         strings.TrimSpace(it.SKU),
			ProductName: strings.TrimSpace(it.ProductName),
			Unit:        nonEmptyStr(strings.TrimSpace(it.Unit), "件"),
			Qty:         it.Qty,
			Rate:        it.Rate,
			Amount:      amt,
		})
	}
	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	next := &model.ERPBlanketOrder{
		ID:               id,
		Title:            nonEmptyStr(strings.TrimSpace(in.Title), existing.Title),
		CustomerID:       in.CustomerID,
		SupplierID:       in.SupplierID,
		Currency:         nonEmptyStr(strings.ToUpper(strings.TrimSpace(in.Currency)), existing.Currency),
		FromDate:         nonEmptyStr(strings.TrimSpace(in.FromDate), existing.FromDate),
		ToDate:           nonEmptyStr(strings.TrimSpace(in.ToDate), existing.ToDate),
		AllowancePercent: math.Max(0, in.AllowancePercent),
		TotalQty:         totalQty,
		TotalAmount:      math.Round(totalAmt*100) / 100,
		Status:           nonEmptyStr(strings.TrimSpace(in.Status), existing.Status),
		Terms:            strings.TrimSpace(in.Terms),
		Notes:            strings.TrimSpace(in.Notes),
	}
	if err := s.repo.UpdateBlanketOrderTx(ctx, tx, next, items); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetBlanketOrder(id)
}

func (s *ERPCRMBuyingService) DeleteBlanketOrder(userID, id int64) error {
	acc, err := s.AuthorizeCRM(userID, "blanket_order", "delete")
	if err != nil {
		return err
	}
	existing, err := s.repo.GetBlanketOrder(id)
	if err != nil {
		return err
	}
	if acc.OnlyOwn && existing.OwnerID != userID {
		return fmt.Errorf("%w: 仅可删除本人框架协议", ErrERPPermissionDenied)
	}
	return s.repo.DeleteBlanketOrder(id)
}

func (s *ERPCRMBuyingService) ListSalesPartners(userID int64, search, status string) ([]model.ERPSalesPartner, error) {
	if _, err := s.AuthorizeCRM(userID, "sales_partner", "read"); err != nil {
		return nil, err
	}
	return s.repo.ListSalesPartners(search, status)
}

func (s *ERPCRMBuyingService) CreateSalesPartner(userID int64, in *model.ERPSalesPartnerInput) (*model.ERPSalesPartner, error) {
	if _, err := s.AuthorizeCRM(userID, "sales_partner", "create"); err != nil {
		return nil, err
	}
	if in.CommissionRate < 0 || in.CommissionRate > 100 {
		return nil, fmt.Errorf("%w: 佣金比例必须在 0-100 之间", ErrERPInvalidInput)
	}
	code := strings.ToUpper(strings.TrimSpace(in.PartnerCode))
	if code == "" {
		code = fmt.Sprintf("SP-%04d", crmBuyingFallbackDocSeq.Add(1))
	}
	return s.repo.CreateSalesPartner(&model.ERPSalesPartner{
		PartnerCode:    code,
		Name:           strings.TrimSpace(in.Name),
		PartnerType:    nonEmptyStr(strings.TrimSpace(in.PartnerType), "agent"),
		ContactName:    strings.TrimSpace(in.ContactName),
		Email:          strings.TrimSpace(in.Email),
		Phone:          strings.TrimSpace(in.Phone),
		TerritoryID:    in.TerritoryID,
		CommissionRate: in.CommissionRate,
		Status:         nonEmptyStr(strings.TrimSpace(in.Status), "active"),
		Notes:          strings.TrimSpace(in.Notes),
		CreatedBy:      &userID,
	})
}

func (s *ERPCRMBuyingService) UpdateSalesPartner(userID, id int64, in *model.ERPSalesPartnerInput) (*model.ERPSalesPartner, error) {
	if _, err := s.AuthorizeCRM(userID, "sales_partner", "write"); err != nil {
		return nil, err
	}
	if in.CommissionRate < 0 || in.CommissionRate > 100 {
		return nil, fmt.Errorf("%w: 佣金比例必须在 0-100 之间", ErrERPInvalidInput)
	}
	return s.repo.UpdateSalesPartner(id, &model.ERPSalesPartner{
		PartnerCode:    strings.ToUpper(strings.TrimSpace(in.PartnerCode)),
		Name:           strings.TrimSpace(in.Name),
		PartnerType:    nonEmptyStr(strings.TrimSpace(in.PartnerType), "agent"),
		ContactName:    strings.TrimSpace(in.ContactName),
		Email:          strings.TrimSpace(in.Email),
		Phone:          strings.TrimSpace(in.Phone),
		TerritoryID:    in.TerritoryID,
		CommissionRate: in.CommissionRate,
		Status:         nonEmptyStr(strings.TrimSpace(in.Status), "active"),
		Notes:          strings.TrimSpace(in.Notes),
	})
}

func (s *ERPCRMBuyingService) DeleteSalesPartner(userID, id int64) error {
	if _, err := s.AuthorizeCRM(userID, "sales_partner", "delete"); err != nil {
		return err
	}
	return s.repo.DeleteSalesPartner(id)
}

func (s *ERPCRMBuyingService) ListOrderSalesTeam(userID, orderID int64) ([]model.ERPOrderSalesTeamMember, error) {
	if _, err := s.AuthorizeCRM(userID, "sales_partner", "read"); err != nil {
		return nil, err
	}
	return s.repo.ListOrderSalesTeam(orderID)
}

func (s *ERPCRMBuyingService) SaveOrderSalesTeam(userID, orderID int64, members []model.ERPOrderSalesTeamMember) ([]model.ERPOrderSalesTeamMember, error) {
	if _, err := s.AuthorizeCRM(userID, "sales_partner", "write"); err != nil {
		return nil, err
	}
	totalAlloc := 0.0
	for _, m := range members {
		if m.AllocatedPercentage < 0 || m.AllocatedPercentage > 100 {
			return nil, fmt.Errorf("%w: 业绩分摊比例必须在 0-100 之间", ErrERPInvalidInput)
		}
		totalAlloc += m.AllocatedPercentage
	}
	if totalAlloc > 100.01 {
		return nil, fmt.Errorf("%w: 多业务员业绩分摊比例合计不能超过 100%%", ErrERPInvalidInput)
	}
	return s.repo.ReplaceOrderSalesTeam(orderID, members)
}

func (s *ERPCRMBuyingService) GetCRMDashboard(userID int64) (*model.ERPCRMDashboard, error) {
	acc, err := s.AuthorizeCRM(userID, "crm_dashboard", "read")
	if err != nil {
		return nil, err
	}
	var onlyOwn *int64
	if acc.OnlyOwn {
		onlyOwn = &userID
	}
	return s.repo.GetCRMDashboard(onlyOwn)
}

// ============================================================================
// Buying: Suppliers Governance Lookup
// ============================================================================

func (s *ERPCRMBuyingService) ListSuppliersGovernance(userID int64, search string) ([]model.ERPSupplierGovernance, error) {
	if _, err := s.AuthorizeBuying(userID, "supplier_scorecard", "read"); err != nil {
		return nil, err
	}
	return s.repo.ListSuppliersGovernance(search)
}

// ============================================================================
// Buying: Material Requests (CRUD, Submit, Cancel, From Low Stock)
// ============================================================================

func (s *ERPCRMBuyingService) ListMaterialRequests(userID int64, filter model.ERPMaterialRequestFilter) ([]model.ERPMaterialRequest, int64, error) {
	if _, err := s.AuthorizeBuying(userID, "material_request", "read"); err != nil {
		return nil, 0, err
	}
	return s.repo.ListMaterialRequests(filter)
}

func (s *ERPCRMBuyingService) GetMaterialRequest(userID, id int64) (*model.ERPMaterialRequest, error) {
	if _, err := s.AuthorizeBuying(userID, "material_request", "read"); err != nil {
		return nil, err
	}
	return s.repo.GetMaterialRequest(id)
}

func buildMRItems(in []model.ERPMaterialRequestItemIn) []model.ERPMaterialRequestItem {
	items := make([]model.ERPMaterialRequestItem, 0, len(in))
	for i, it := range in {
		items = append(items, model.ERPMaterialRequestItem{
			LineNo:           i + 1,
			ItemID:           it.ItemID,
			SKU:              strings.TrimSpace(it.SKU),
			ProductName:      strings.TrimSpace(it.ProductName),
			Specification:    strings.TrimSpace(it.Specification),
			Qty:              it.Qty,
			Unit:             nonEmptyStr(strings.TrimSpace(it.Unit), "件"),
			WarehouseID:      it.WarehouseID,
			RequiredDate:     strings.TrimSpace(it.RequiredDate),
			TradeOrderID:     it.TradeOrderID,
			TradeOrderItemID: it.TradeOrderItemID,
			Notes:            strings.TrimSpace(it.Notes),
		})
	}
	return items
}

func (s *ERPCRMBuyingService) CreateMaterialRequest(ctx context.Context, userID, realUserID int64, in *model.ERPMaterialRequestInput) (*model.ERPMaterialRequest, error) {
	if _, err := s.AuthorizeBuying(userID, "material_request", "create"); err != nil {
		return nil, err
	}
	if len(in.Items) == 0 {
		return nil, fmt.Errorf("%w: 请购单至少包含一行物料", ErrERPInvalidInput)
	}

	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	mrNo, err := s.nextDocNo(ctx, tx, "material_request", "MR")
	if err != nil {
		return nil, err
	}
	mr := &model.ERPMaterialRequest{
		MRNo:              mrNo,
		Purpose:           nonEmptyStr(strings.TrimSpace(in.Purpose), "purchase"),
		DocStatus:         "draft",
		Status:            "draft",
		TargetWarehouseID: in.TargetWarehouseID,
		RequiredDate:      nonEmptyStr(strings.TrimSpace(in.RequiredDate), time.Now().AddDate(0, 0, 7).Format("2006-01-02")),
		SourceOrderID:     in.SourceOrderID,
		DepartmentID:      in.DepartmentID,
		Notes:             strings.TrimSpace(in.Notes),
		CustomFields:      in.CustomFields,
		CreatedBy:         userID,
	}
	created, err := s.repo.CreateMaterialRequestTx(ctx, tx, mr, buildMRItems(in.Items))
	if err != nil {
		return nil, err
	}
	s.logActivitySafe(ctx, tx, model.ERPDocumentActivityInput{
		Doctype:         "material_request",
		DocID:           created.ID,
		DocNo:           created.MRNo,
		ActivityType:    "system",
		Content:         fmt.Sprintf("创建请购单 %s（共 %d 项物料）", created.MRNo, len(in.Items)),
		ActorUserID:     userID,
		RealActorUserID: realUserID,
	})
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetMaterialRequest(created.ID)
}

func (s *ERPCRMBuyingService) UpdateMaterialRequest(ctx context.Context, userID, id int64, in *model.ERPMaterialRequestInput) (*model.ERPMaterialRequest, error) {
	if _, err := s.AuthorizeBuying(userID, "material_request", "write"); err != nil {
		return nil, err
	}
	existing, err := s.repo.GetMaterialRequest(id)
	if err != nil {
		return nil, err
	}
	if existing.DocStatus != "draft" {
		return nil, fmt.Errorf("%w: 仅草稿状态的请购单允许编辑", ErrERPInvalidInput)
	}
	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	next := &model.ERPMaterialRequest{
		ID:                id,
		Purpose:           nonEmptyStr(strings.TrimSpace(in.Purpose), existing.Purpose),
		TargetWarehouseID: in.TargetWarehouseID,
		RequiredDate:      nonEmptyStr(strings.TrimSpace(in.RequiredDate), existing.RequiredDate),
		SourceOrderID:     in.SourceOrderID,
		DepartmentID:      in.DepartmentID,
		Notes:             strings.TrimSpace(in.Notes),
		CustomFields:      in.CustomFields,
	}
	if err := s.repo.UpdateMaterialRequestTx(ctx, tx, next, buildMRItems(in.Items)); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetMaterialRequest(id)
}

func (s *ERPCRMBuyingService) DeleteMaterialRequest(userID, id int64) error {
	if _, err := s.AuthorizeBuying(userID, "material_request", "delete"); err != nil {
		return err
	}
	return s.repo.DeleteMaterialRequest(id)
}

func (s *ERPCRMBuyingService) SubmitMaterialRequest(ctx context.Context, userID, realUserID, id int64) (*model.ERPMaterialRequest, error) {
	if _, err := s.AuthorizeBuying(userID, "material_request", "submit"); err != nil {
		return nil, err
	}
	mr, err := s.repo.GetMaterialRequest(id)
	if err != nil {
		return nil, err
	}
	if mr.DocStatus != "draft" {
		return nil, fmt.Errorf("%w: 请购单当前状态为 %s，不可重复提交", ErrERPInvalidInput, mr.DocStatus)
	}

	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	docStatus, bizStatus := "submitted", "pending"
	if s.platform != nil {
		wfRes, wfErr := s.platform.EvaluateWorkflow(ctx, tx, model.ERPWorkflowEvalInput{
			Doctype:      "material_request",
			DocID:        mr.ID,
			DocNo:        mr.MRNo,
			DocTitle:     fmt.Sprintf("请购单 %s", mr.MRNo),
			DepartmentID: mr.DepartmentID,
			SubmittedBy:  userID,
			Snapshot: map[string]any{
				"purpose":    mr.Purpose,
				"item_count": len(mr.Items),
			},
		})
		if wfErr == nil && wfRes != nil && wfRes.RequiresApproval {
			docStatus = "pending_approval"
			bizStatus = "draft"
		}
	}

	if err := s.repo.UpdateMaterialRequestStatusTx(ctx, tx, id, docStatus, bizStatus, &userID); err != nil {
		return nil, err
	}
	s.logActivitySafe(ctx, tx, model.ERPDocumentActivityInput{
		Doctype:         "material_request",
		DocID:           mr.ID,
		DocNo:           mr.MRNo,
		ActivityType:    "status_change",
		Content:         fmt.Sprintf("提交请购单 %s，状态更新为 %s", mr.MRNo, docStatus),
		ActorUserID:     userID,
		RealActorUserID: realUserID,
	})
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetMaterialRequest(id)
}

func (s *ERPCRMBuyingService) CancelMaterialRequest(ctx context.Context, userID, realUserID, id int64) (*model.ERPMaterialRequest, error) {
	if _, err := s.AuthorizeBuying(userID, "material_request", "cancel"); err != nil {
		return nil, err
	}
	mr, err := s.repo.GetMaterialRequest(id)
	if err != nil {
		return nil, err
	}
	if mr.DocStatus == "cancelled" {
		return mr, nil
	}
	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if err := s.repo.UpdateMaterialRequestStatusTx(ctx, tx, id, "cancelled", "cancelled", nil); err != nil {
		return nil, err
	}
	s.logActivitySafe(ctx, tx, model.ERPDocumentActivityInput{
		Doctype:         "material_request",
		DocID:           mr.ID,
		DocNo:           mr.MRNo,
		ActivityType:    "status_change",
		Content:         fmt.Sprintf("取消请购单 %s", mr.MRNo),
		ActorUserID:     userID,
		RealActorUserID: realUserID,
	})
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetMaterialRequest(id)
}

func (s *ERPCRMBuyingService) GenerateMaterialRequestFromLowStock(
	ctx context.Context, userID, realUserID int64, req *model.ERPFromLowStockRequest,
) (*model.ERPFromLowStockResult, error) {
	if _, err := s.AuthorizeBuying(userID, "material_request", "create"); err != nil {
		return nil, err
	}
	if req == nil {
		req = &model.ERPFromLowStockRequest{}
	}
	alertItems, err := s.repo.QueryLowStockReorderItems(req.WarehouseID)
	if err != nil {
		return nil, err
	}
	if len(alertItems) == 0 {
		return &model.ERPFromLowStockResult{
			AlertItemCount: 0,
			Message:        "当前没有低于补货点的低库存预警物料",
		}, nil
	}

	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	mrNo, err := s.nextDocNo(ctx, tx, "material_request", "MR")
	if err != nil {
		return nil, err
	}
	docStatus, status := "draft", "draft"
	var subBy *int64
	if req.AutoSubmit {
		docStatus = "submitted"
		status = "pending"
		subBy = &userID
	}
	mr := &model.ERPMaterialRequest{
		MRNo:                  mrNo,
		Purpose:               "purchase",
		DocStatus:             docStatus,
		Status:                status,
		TargetWarehouseID:     req.WarehouseID,
		RequiredDate:          nonEmptyStr(strings.TrimSpace(req.RequiredDate), time.Now().AddDate(0, 0, 7).Format("2006-01-02")),
		AutoCreatedViaReorder: true,
		Notes:                 nonEmptyStr(strings.TrimSpace(req.Notes), fmt.Sprintf("由 WMS 低库存预警自动生成（%d 项物料）", len(alertItems))),
		CreatedBy:             userID,
		SubmittedBy:           subBy,
	}
	created, err := s.repo.CreateMaterialRequestTx(ctx, tx, mr, alertItems)
	if err != nil {
		return nil, err
	}
	if req.AutoSubmit {
		_ = s.repo.UpdateMaterialRequestStatusTx(ctx, tx, created.ID, "submitted", "pending", &userID)
	}
	s.logActivitySafe(ctx, tx, model.ERPDocumentActivityInput{
		Doctype:         "material_request",
		DocID:           created.ID,
		DocNo:           created.MRNo,
		ActivityType:    "system",
		Content:         fmt.Sprintf("根据低库存补货预警自动生成请购单 %s（共 %d 项）", created.MRNo, len(alertItems)),
		ActorUserID:     userID,
		RealActorUserID: realUserID,
	})
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	full, _ := s.repo.GetMaterialRequest(created.ID)
	return &model.ERPFromLowStockResult{
		MaterialRequest: full,
		AlertItemCount:  len(alertItems),
		Message:         fmt.Sprintf("已为 %d 项低库存预警物料生成请购单 %s", len(alertItems), created.MRNo),
	}, nil
}

// ============================================================================
// Buying: RFQs, Quotes, Comparison Matrix & Award
// ============================================================================

func (s *ERPCRMBuyingService) ListRFQs(userID int64, filter model.ERPRFQFilter) ([]model.ERPRFQ, int64, error) {
	if _, err := s.AuthorizeBuying(userID, "rfq", "read"); err != nil {
		return nil, 0, err
	}
	return s.repo.ListRFQs(filter)
}

func (s *ERPCRMBuyingService) GetRFQ(userID, id int64) (*model.ERPRFQ, error) {
	if _, err := s.AuthorizeBuying(userID, "rfq", "read"); err != nil {
		return nil, err
	}
	return s.repo.GetRFQ(id)
}

func buildRFQItems(in []model.ERPRFQItemIn) []model.ERPRFQItem {
	items := make([]model.ERPRFQItem, 0, len(in))
	for i, it := range in {
		items = append(items, model.ERPRFQItem{
			LineNo:                i + 1,
			ItemID:                it.ItemID,
			SKU:                   strings.TrimSpace(it.SKU),
			ProductName:           strings.TrimSpace(it.ProductName),
			Specification:         strings.TrimSpace(it.Specification),
			Qty:                   it.Qty,
			Unit:                  nonEmptyStr(strings.TrimSpace(it.Unit), "件"),
			RequiredDate:          strings.TrimSpace(it.RequiredDate),
			WarehouseID:           it.WarehouseID,
			MaterialRequestItemID: it.MaterialRequestItemID,
			TradeOrderID:          it.TradeOrderID,
			TradeOrderItemID:      it.TradeOrderItemID,
			Notes:                 strings.TrimSpace(it.Notes),
		})
	}
	return items
}

func (s *ERPCRMBuyingService) validateRFQSuppliers(supplierIDs []int64) ([]string, error) {
	warnings := make([]string, 0)
	for _, sid := range supplierIDs {
		sup, err := s.repo.GetSupplierGovernance(sid)
		if err != nil {
			return nil, fmt.Errorf("%w: 供应商 #%d 不存在", ErrERPNotFound, sid)
		}
		warn, blockErr := CheckSupplierGovernanceForPO(sup)
		if blockErr != nil {
			return nil, blockErr
		}
		if warn != "" {
			warnings = append(warnings, warn)
		}
	}
	return warnings, nil
}

func (s *ERPCRMBuyingService) CreateRFQ(ctx context.Context, userID, realUserID int64, in *model.ERPRFQInput) (*model.ERPRFQ, error) {
	if _, err := s.AuthorizeBuying(userID, "rfq", "create"); err != nil {
		return nil, err
	}
	if len(in.Items) == 0 || len(in.SupplierIDs) == 0 {
		return nil, fmt.Errorf("%w: 询比价单必须至少包含 1 项物料和 1 家候选供应商", ErrERPInvalidInput)
	}
	warnings, err := s.validateRFQSuppliers(in.SupplierIDs)
	if err != nil {
		return nil, err
	}

	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	rfqNo, err := s.nextDocNo(ctx, tx, "rfq", "RFQ")
	if err != nil {
		return nil, err
	}
	rfq := &model.ERPRFQ{
		RFQNo:              rfqNo,
		Title:              strings.TrimSpace(in.Title),
		MaterialRequestID:  in.MaterialRequestID,
		SourceOrderID:      in.SourceOrderID,
		Currency:           nonEmptyStr(strings.ToUpper(strings.TrimSpace(in.Currency)), "CNY"),
		Deadline:           strings.TrimSpace(in.Deadline),
		MessageForSupplier: strings.TrimSpace(in.MessageForSupplier),
		Notes:              strings.TrimSpace(in.Notes),
		CustomFields:       in.CustomFields,
		CreatedBy:          userID,
	}
	created, err := s.repo.CreateRFQTx(ctx, tx, rfq, buildRFQItems(in.Items), in.SupplierIDs)
	if err != nil {
		return nil, err
	}
	if rfq.MaterialRequestID != nil && *rfq.MaterialRequestID > 0 {
		s.recordLinkSafe(ctx, tx, model.ERPDocumentLinkInput{
			SourceDoctype: "material_request",
			SourceID:      *rfq.MaterialRequestID,
			TargetDoctype: "rfq",
			TargetID:      created.ID,
			TargetNo:      created.RFQNo,
			LinkType:      "generated_from",
			CreatedBy:     &userID,
		})
	}
	s.logActivitySafe(ctx, tx, model.ERPDocumentActivityInput{
		Doctype:         "rfq",
		DocID:           created.ID,
		DocNo:           created.RFQNo,
		ActivityType:    "system",
		Content:         fmt.Sprintf("创建询比价单 %s（%d 项物料，%d 家供应商）", created.RFQNo, len(in.Items), len(in.SupplierIDs)),
		ActorUserID:     userID,
		RealActorUserID: realUserID,
	})
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	full, err := s.repo.GetRFQ(created.ID)
	if err != nil {
		return nil, err
	}
	full.Warnings = warnings
	return full, nil
}

func (s *ERPCRMBuyingService) UpdateRFQ(ctx context.Context, userID, id int64, in *model.ERPRFQInput) (*model.ERPRFQ, error) {
	if _, err := s.AuthorizeBuying(userID, "rfq", "write"); err != nil {
		return nil, err
	}
	existing, err := s.repo.GetRFQ(id)
	if err != nil {
		return nil, err
	}
	if existing.DocStatus != "draft" {
		return nil, fmt.Errorf("%w: 仅草稿状态的询比价单允许修改", ErrERPInvalidInput)
	}
	warnings, err := s.validateRFQSuppliers(in.SupplierIDs)
	if err != nil {
		return nil, err
	}
	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	next := &model.ERPRFQ{
		ID:                 id,
		Title:              nonEmptyStr(strings.TrimSpace(in.Title), existing.Title),
		MaterialRequestID:  in.MaterialRequestID,
		SourceOrderID:      in.SourceOrderID,
		Currency:           nonEmptyStr(strings.ToUpper(strings.TrimSpace(in.Currency)), existing.Currency),
		Deadline:           strings.TrimSpace(in.Deadline),
		MessageForSupplier: strings.TrimSpace(in.MessageForSupplier),
		Notes:              strings.TrimSpace(in.Notes),
		CustomFields:       in.CustomFields,
	}
	if err := s.repo.UpdateRFQTx(ctx, tx, next, buildRFQItems(in.Items), in.SupplierIDs); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	full, err := s.repo.GetRFQ(id)
	if err != nil {
		return nil, err
	}
	full.Warnings = warnings
	return full, nil
}

func (s *ERPCRMBuyingService) DeleteRFQ(userID, id int64) error {
	if _, err := s.AuthorizeBuying(userID, "rfq", "delete"); err != nil {
		return err
	}
	return s.repo.DeleteRFQ(id)
}

func (s *ERPCRMBuyingService) SubmitRFQ(ctx context.Context, userID, realUserID, id int64) (*model.ERPRFQ, error) {
	if _, err := s.AuthorizeBuying(userID, "rfq", "submit"); err != nil {
		return nil, err
	}
	rfq, err := s.repo.GetRFQ(id)
	if err != nil {
		return nil, err
	}
	if rfq.DocStatus != "draft" {
		return nil, fmt.Errorf("%w: 询比价单已提交或已取消", ErrERPInvalidInput)
	}
	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if err := s.repo.SubmitRFQTx(ctx, tx, id); err != nil {
		return nil, err
	}
	s.logActivitySafe(ctx, tx, model.ERPDocumentActivityInput{
		Doctype:         "rfq",
		DocID:           rfq.ID,
		DocNo:           rfq.RFQNo,
		ActivityType:    "status_change",
		Content:         fmt.Sprintf("发出询比价单 %s 至 %d 家供应商", rfq.RFQNo, len(rfq.Suppliers)),
		ActorUserID:     userID,
		RealActorUserID: realUserID,
	})
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetRFQ(id)
}

func (s *ERPCRMBuyingService) RecordRFQQuotes(ctx context.Context, userID, rfqID int64, req *model.ERPRFQQuotesBatchInput) (*model.ERPRFQ, error) {
	if _, err := s.AuthorizeBuying(userID, "rfq", "write"); err != nil {
		return nil, err
	}
	rfq, err := s.repo.GetRFQ(rfqID)
	if err != nil {
		return nil, err
	}
	if rfq.DocStatus == "cancelled" {
		return nil, fmt.Errorf("%w: 已取消的询比价单不可录入报价", ErrERPInvalidInput)
	}

	rawQuotes := req.Quotes
	if len(rawQuotes) == 0 && req.SupplierID > 0 && req.RFQItemID > 0 && req.UnitPrice > 0 {
		rawQuotes = []model.ERPRFQQuoteInput{{
			SupplierID:      req.SupplierID,
			RFQItemID:       req.RFQItemID,
			Currency:        req.Currency,
			UnitPrice:       req.UnitPrice,
			ExchangeRateCNY: req.ExchangeRateCNY,
			MOQ:             req.MOQ,
			LeadTimeDays:    req.LeadTimeDays,
			ValidUntil:      req.ValidUntil,
			SupplierPartNo:  req.SupplierPartNo,
			Notes:           req.Notes,
		}}
	}
	if len(rawQuotes) == 0 {
		return nil, fmt.Errorf("%w: 请至少提交一条有效的供应商报价记录", ErrERPInvalidInput)
	}

	validItemIDs := make(map[int64]bool, len(rfq.Items))
	for _, it := range rfq.Items {
		validItemIDs[it.ID] = true
	}

	quotes := make([]model.ERPRFQQuote, 0, len(rawQuotes))
	for _, rq := range rawQuotes {
		if !validItemIDs[rq.RFQItemID] {
			return nil, fmt.Errorf("%w: 报价行 rfq_item_id=%d 不属于当前询比价单", ErrERPInvalidInput, rq.RFQItemID)
		}
		if rq.UnitPrice <= 0 {
			return nil, fmt.Errorf("%w: 供应商报价单价必须大于 0", ErrERPInvalidInput)
		}
		cur := nonEmptyStr(strings.ToUpper(strings.TrimSpace(rq.Currency)), nonEmptyStr(rfq.Currency, "CNY"))
		fx := rq.ExchangeRateCNY
		if fx <= 0 {
			if cur == "CNY" {
				fx = 1.0
			} else {
				fx = 7.2
			}
		}
		priceCNY := math.Round(rq.UnitPrice*fx*10000) / 10000
		moq := rq.MOQ
		if moq <= 0 {
			moq = 1
		}
		quotes = append(quotes, model.ERPRFQQuote{
			RFQID:           rfqID,
			RFQItemID:       rq.RFQItemID,
			SupplierID:      rq.SupplierID,
			Currency:        cur,
			UnitPrice:       rq.UnitPrice,
			ExchangeRateCNY: fx,
			UnitPriceCNY:    priceCNY,
			MOQ:             moq,
			LeadTimeDays:    int(math.Max(0, float64(rq.LeadTimeDays))),
			ValidUntil:      strings.TrimSpace(rq.ValidUntil),
			SupplierPartNo:  strings.TrimSpace(rq.SupplierPartNo),
			Notes:           strings.TrimSpace(rq.Notes),
			CreatedBy:       &userID,
		})
	}

	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if err := s.repo.UpsertRFQQuotesTx(ctx, tx, rfqID, quotes); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetRFQ(rfqID)
}

func (s *ERPCRMBuyingService) GetRFQComparison(userID, rfqID int64) (*model.ERPRFQComparisonMatrix, error) {
	if _, err := s.AuthorizeBuying(userID, "rfq", "read"); err != nil {
		return nil, err
	}
	rfq, err := s.repo.GetRFQ(rfqID)
	if err != nil {
		return nil, err
	}
	return BuildRFQComparisonMatrix(rfq), nil
}

func (s *ERPCRMBuyingService) AwardRFQ(ctx context.Context, userID, realUserID, rfqID int64, req *model.ERPRFQAwardRequest) (*model.ERPRFQAwardResult, error) {
	if _, err := s.AuthorizeBuying(userID, "rfq", "submit"); err != nil {
		return nil, err
	}
	if req == nil || len(req.QuoteIDs) == 0 {
		return nil, fmt.Errorf("%w: 请至少选择一条中标报价", ErrERPInvalidInput)
	}
	rfq, err := s.repo.GetRFQ(rfqID)
	if err != nil {
		return nil, err
	}

	itemByID := make(map[int64]model.ERPRFQItem, len(rfq.Items))
	for _, it := range rfq.Items {
		itemByID[it.ID] = it
	}
	quoteByID := make(map[int64]model.ERPRFQQuote, len(rfq.Quotes))
	for _, q := range rfq.Quotes {
		quoteByID[q.ID] = q
	}

	// Group winning quotes by supplier
	selectedQuotes := make([]model.ERPRFQQuote, 0, len(req.QuoteIDs))
	bySupplier := make(map[int64][]model.ERPRFQQuote)
	supplierOrder := make([]int64, 0)
	for _, qid := range req.QuoteIDs {
		q, ok := quoteByID[qid]
		if !ok {
			return nil, fmt.Errorf("%w: 报价 #%d 不属于询比价单 %s", ErrERPInvalidInput, qid, rfq.RFQNo)
		}
		selectedQuotes = append(selectedQuotes, q)
		if _, exists := bySupplier[q.SupplierID]; !exists {
			supplierOrder = append(supplierOrder, q.SupplierID)
		}
		bySupplier[q.SupplierID] = append(bySupplier[q.SupplierID], q)
	}

	// Validate scorecard governance for every winning supplier BEFORE writing anything!
	warnings := make([]string, 0)
	supWarnMap := make(map[int64]string)
	for _, sid := range supplierOrder {
		sup, sErr := s.repo.GetSupplierGovernance(sid)
		if sErr != nil {
			return nil, sErr
		}
		warn, blockErr := CheckSupplierGovernanceForPO(sup)
		if blockErr != nil {
			return nil, blockErr
		}
		if warn != "" {
			warnings = append(warnings, warn)
			supWarnMap[sid] = warn
		}
	}

	createPOs := true
	if req.CreatePurchaseOrders != nil {
		createPOs = *req.CreatePurchaseOrders
	}

	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	createdPOs := make([]model.ERPPurchaseOrder, 0)
	quoteToPO := make(map[int64]int64)
	quoteToTradeQuote := make(map[int64]int64)
	syncedTradeQuoteIDs := make([]int64, 0)

	if createPOs {
		for _, sid := range supplierOrder {
			sQuotes := bySupplier[sid]
			poNo, err := s.nextDocNo(ctx, tx, "purchase_order", "PO")
			if err != nil {
				return nil, err
			}
			cur := nonEmptyStr(sQuotes[0].Currency, nonEmptyStr(rfq.Currency, "CNY"))
			fx := sQuotes[0].ExchangeRateCNY
			if fx <= 0 {
				fx = 1.0
			}

			poItems := make([]model.ERPPurchaseOrderItem, 0, len(sQuotes))
			subtotal, totalCNY := 0.0, 0.0
			maxLeadDays := 0
			for idx, q := range sQuotes {
				rit := itemByID[q.RFQItemID]
				if q.LeadTimeDays > maxLeadDays {
					maxLeadDays = q.LeadTimeDays
				}
				amt := math.Round(rit.Qty*q.UnitPrice*100) / 100
				amtCNY := math.Round(rit.Qty*q.UnitPriceCNY*100) / 100
				subtotal += amt
				totalCNY += amtCNY
				qid := q.ID
				whID := rit.WarehouseID
				if whID == nil {
					whID = req.TargetWarehouseID
				}
				poItems = append(poItems, model.ERPPurchaseOrderItem{
					LineNo:                idx + 1,
					ItemID:                rit.ItemID,
					SKU:                   rit.SKU,
					ProductName:           rit.ProductName,
					Specification:         rit.Specification,
					Qty:                   rit.Qty,
					Unit:                  rit.Unit,
					UnitPrice:             q.UnitPrice,
					Amount:                amt,
					AmountCNY:             amtCNY,
					ExpectedDate:          rit.RequiredDate,
					WarehouseID:           whID,
					TradeOrderID:          rit.TradeOrderID,
					TradeOrderItemID:      rit.TradeOrderItemID,
					MaterialRequestItemID: rit.MaterialRequestItemID,
					RFQQuoteID:            &qid,
					Notes:                 q.Notes,
				})
			}

			expDate := ""
			if maxLeadDays > 0 {
				expDate = time.Now().AddDate(0, 0, maxLeadDays).Format("2006-01-02")
			}
			docStatus, status := "draft", "draft"
			if req.AutoSubmitPO {
				docStatus = "submitted"
				status = "to_receive_and_bill"
			}
			rfqIDCopy := rfq.ID
			po := &model.ERPPurchaseOrder{
				PONo:              poNo,
				SupplierID:        sid,
				DocStatus:         docStatus,
				Status:            status,
				OrderDate:         time.Now().Format("2006-01-02"),
				ExpectedDate:      expDate,
				Currency:          cur,
				ExchangeRateCNY:   fx,
				SubtotalAmount:    math.Round(subtotal*100) / 100,
				TotalAmount:       math.Round(subtotal*100) / 100,
				TotalAmountCNY:    math.Round(totalCNY*100) / 100,
				TargetWarehouseID: req.TargetWarehouseID,
				RFQID:             &rfqIDCopy,
				ScorecardWarning:  supWarnMap[sid],
				Notes:             nonEmptyStr(strings.TrimSpace(req.Notes), fmt.Sprintf("由询比价单 %s 中标自动生成", rfq.RFQNo)),
				CreatedBy:         userID,
			}
			createdPO, err := s.repo.CreatePurchaseOrderTx(ctx, tx, po, poItems)
			if err != nil {
				return nil, err
			}
			if req.AutoSubmitPO {
				_ = s.repo.UpdatePurchaseOrderStatusTx(ctx, tx, createdPO.ID, "submitted", "to_receive_and_bill", &userID)
				for _, pit := range poItems {
					if pit.MaterialRequestItemID != nil && *pit.MaterialRequestItemID > 0 {
						_ = s.repo.SyncMRItemProgressTx(ctx, tx, *pit.MaterialRequestItemID, pit.Qty, 0)
					}
				}
			}
			for _, q := range sQuotes {
				quoteToPO[q.ID] = createdPO.ID
			}
			createdPOs = append(createdPOs, *createdPO)

			s.recordLinkSafe(ctx, tx, model.ERPDocumentLinkInput{
				SourceDoctype: "rfq",
				SourceID:      rfq.ID,
				SourceNo:      rfq.RFQNo,
				TargetDoctype: "purchase_order",
				TargetID:      createdPO.ID,
				TargetNo:      createdPO.PONo,
				LinkType:      "awarded_to",
				CreatedBy:     &userID,
			})
		}
	}

	if req.SyncToTradeQuotes {
		for _, q := range selectedQuotes {
			rit := itemByID[q.RFQItemID]
			if rit.TradeOrderID != nil && *rit.TradeOrderID > 0 && rit.TradeOrderItemID != nil && *rit.TradeOrderItemID > 0 {
				tqID, err := s.repo.InsertTradeSupplierQuoteFromRFQTx(
					ctx, tx, *rit.TradeOrderID, *rit.TradeOrderItemID, q.SupplierID,
					q.Currency, q.UnitPrice, q.MOQ, q.LeadTimeDays, q.ValidUntil,
					fmt.Sprintf("来自询比价单 %s 中标报价", rfq.RFQNo), userID,
				)
				if err != nil {
					return nil, err
				}
				quoteToTradeQuote[q.ID] = tqID
				syncedTradeQuoteIDs = append(syncedTradeQuoteIDs, tqID)
			}
		}
	}

	if err := s.repo.MarkRFQAwardedTx(ctx, tx, rfq.ID, req.QuoteIDs, quoteToPO, quoteToTradeQuote); err != nil {
		return nil, err
	}
	s.logActivitySafe(ctx, tx, model.ERPDocumentActivityInput{
		Doctype:         "rfq",
		DocID:           rfq.ID,
		DocNo:           rfq.RFQNo,
		ActivityType:    "status_change",
		Content:         fmt.Sprintf("询比价单 %s 已定标，生成 %d 张采购订单", rfq.RFQNo, len(createdPOs)),
		ActorUserID:     userID,
		RealActorUserID: realUserID,
	})
	if err := tx.Commit(); err != nil {
		return nil, err
	}

	updatedRFQ, _ := s.repo.GetRFQ(rfq.ID)
	fullPOs := make([]model.ERPPurchaseOrder, 0, len(createdPOs))
	for _, po := range createdPOs {
		if loaded, err := s.repo.GetPurchaseOrder(po.ID); err == nil {
			fullPOs = append(fullPOs, *loaded)
		} else {
			fullPOs = append(fullPOs, po)
		}
	}
	return &model.ERPRFQAwardResult{
		RFQ:                 updatedRFQ,
		PurchaseOrders:      fullPOs,
		SyncedTradeQuoteIDs: syncedTradeQuoteIDs,
		Warnings:            warnings,
	}, nil
}

// ============================================================================
// Buying: Purchase Orders, Trade Consolidation & Receiving
// ============================================================================

func redactPOIfNoCostAccess(po *model.ERPPurchaseOrder, canViewCost bool) {
	if po == nil || canViewCost {
		return
	}
	po.SubtotalAmount = 0
	po.TaxAmount = 0
	po.TotalAmount = 0
	po.TotalAmountCNY = 0
	for i := range po.Items {
		po.Items[i].UnitPrice = 0
		po.Items[i].Amount = 0
		po.Items[i].AmountCNY = 0
	}
}

func (s *ERPCRMBuyingService) ListPurchaseOrders(userID int64, filter model.ERPPurchaseOrderFilter) ([]model.ERPPurchaseOrder, int64, error) {
	acc, err := s.AuthorizeBuying(userID, "purchase_order", "read")
	if err != nil {
		return nil, 0, err
	}
	list, total, err := s.repo.ListPurchaseOrders(filter)
	if err != nil {
		return nil, 0, err
	}
	if !acc.CanViewCost {
		for i := range list {
			redactPOIfNoCostAccess(&list[i], false)
		}
	}
	return list, total, nil
}

func (s *ERPCRMBuyingService) GetPurchaseOrder(userID, id int64) (*model.ERPPurchaseOrder, error) {
	acc, err := s.AuthorizeBuying(userID, "purchase_order", "read")
	if err != nil {
		return nil, err
	}
	po, err := s.repo.GetPurchaseOrder(id)
	if err != nil {
		return nil, err
	}
	redactPOIfNoCostAccess(po, acc.CanViewCost)
	return po, nil
}

func buildPOItems(in []model.ERPPurchaseOrderItemIn, fx float64, defaultWhID *int64) ([]model.ERPPurchaseOrderItem, float64) {
	items := make([]model.ERPPurchaseOrderItem, 0, len(in))
	subtotal := 0.0
	for i, it := range in {
		amt := math.Round(it.Qty*it.UnitPrice*100) / 100
		amtCNY := math.Round(amt*fx*100) / 100
		subtotal += amt
		wh := it.WarehouseID
		if wh == nil {
			wh = defaultWhID
		}
		items = append(items, model.ERPPurchaseOrderItem{
			LineNo:                i + 1,
			ItemID:                it.ItemID,
			SKU:                   strings.TrimSpace(it.SKU),
			ProductName:           strings.TrimSpace(it.ProductName),
			Specification:         strings.TrimSpace(it.Specification),
			Qty:                   it.Qty,
			Unit:                  nonEmptyStr(strings.TrimSpace(it.Unit), "件"),
			UnitPrice:             it.UnitPrice,
			Amount:                amt,
			AmountCNY:             amtCNY,
			ExpectedDate:          strings.TrimSpace(it.ExpectedDate),
			WarehouseID:           wh,
			TradeOrderID:          it.TradeOrderID,
			TradeOrderItemID:      it.TradeOrderItemID,
			MaterialRequestItemID: it.MaterialRequestItemID,
			RFQQuoteID:            it.RFQQuoteID,
			Notes:                 strings.TrimSpace(it.Notes),
		})
	}
	return items, math.Round(subtotal*100) / 100
}

func (s *ERPCRMBuyingService) CreatePurchaseOrder(ctx context.Context, userID, realUserID int64, in *model.ERPPurchaseOrderInput) (*model.ERPPurchaseOrder, error) {
	if _, err := s.AuthorizeBuying(userID, "purchase_order", "create"); err != nil {
		return nil, err
	}
	if len(in.Items) == 0 {
		return nil, fmt.Errorf("%w: 采购订单至少需要一行物料", ErrERPInvalidInput)
	}

	sup, err := s.repo.GetSupplierGovernance(in.SupplierID)
	if err != nil {
		return nil, fmt.Errorf("%w: 供应商不存在", ErrERPNotFound)
	}
	scorecardWarn, blockErr := CheckSupplierGovernanceForPO(sup)
	if blockErr != nil {
		return nil, blockErr
	}

	cur := nonEmptyStr(strings.ToUpper(strings.TrimSpace(in.Currency)), nonEmptyStr(sup.DefaultCurrency, "CNY"))
	fx := in.ExchangeRateCNY
	if fx <= 0 {
		if cur == "CNY" {
			fx = 1.0
		} else {
			fx = 7.2
		}
	}
	taxRate := math.Max(0, math.Min(100, in.TaxRate))
	items, subtotal := buildPOItems(in.Items, fx, in.TargetWarehouseID)
	taxAmt := math.Round(subtotal*(taxRate/100.0)*100) / 100
	totalAmt := math.Round((subtotal+taxAmt)*100) / 100
	totalCNY := math.Round(totalAmt*fx*100) / 100

	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	poNo, err := s.nextDocNo(ctx, tx, "purchase_order", "PO")
	if err != nil {
		return nil, err
	}
	po := &model.ERPPurchaseOrder{
		PONo:              poNo,
		SupplierID:        in.SupplierID,
		DocStatus:         "draft",
		Status:            "draft",
		OrderDate:         nonEmptyStr(strings.TrimSpace(in.OrderDate), time.Now().Format("2006-01-02")),
		ExpectedDate:      strings.TrimSpace(in.ExpectedDate),
		Currency:          cur,
		ExchangeRateCNY:   fx,
		SubtotalAmount:    subtotal,
		TaxRate:           taxRate,
		TaxAmount:         taxAmt,
		TotalAmount:       totalAmt,
		TotalAmountCNY:    totalCNY,
		PaymentTerms:      strings.TrimSpace(in.PaymentTerms),
		IsDropShip:        in.IsDropShip,
		IsSubcontracted:   in.IsSubcontracted,
		TargetWarehouseID: in.TargetWarehouseID,
		BlanketOrderID:    in.BlanketOrderID,
		RFQID:             in.RFQID,
		ScorecardWarning:  scorecardWarn,
		Notes:             strings.TrimSpace(in.Notes),
		CustomFields:      in.CustomFields,
		CreatedBy:         userID,
	}
	created, err := s.repo.CreatePurchaseOrderTx(ctx, tx, po, items)
	if err != nil {
		return nil, err
	}
	s.logActivitySafe(ctx, tx, model.ERPDocumentActivityInput{
		Doctype:         "purchase_order",
		DocID:           created.ID,
		DocNo:           created.PONo,
		ActivityType:    "system",
		Content:         fmt.Sprintf("创建采购订单 %s（供应商：%s，总额 %s %.2f）", created.PONo, sup.Name, created.Currency, created.TotalAmount),
		ActorUserID:     userID,
		RealActorUserID: realUserID,
	})
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetPurchaseOrder(created.ID)
}

func (s *ERPCRMBuyingService) UpdatePurchaseOrder(ctx context.Context, userID, id int64, in *model.ERPPurchaseOrderInput) (*model.ERPPurchaseOrder, error) {
	if _, err := s.AuthorizeBuying(userID, "purchase_order", "write"); err != nil {
		return nil, err
	}
	existing, err := s.repo.GetPurchaseOrder(id)
	if err != nil {
		return nil, err
	}
	if existing.DocStatus != "draft" {
		return nil, fmt.Errorf("%w: 仅草稿状态的采购订单允许修改", ErrERPInvalidInput)
	}
	sup, err := s.repo.GetSupplierGovernance(in.SupplierID)
	if err != nil {
		return nil, fmt.Errorf("%w: 供应商不存在", ErrERPNotFound)
	}
	scorecardWarn, blockErr := CheckSupplierGovernanceForPO(sup)
	if blockErr != nil {
		return nil, blockErr
	}

	cur := nonEmptyStr(strings.ToUpper(strings.TrimSpace(in.Currency)), existing.Currency)
	fx := in.ExchangeRateCNY
	if fx <= 0 {
		fx = existing.ExchangeRateCNY
		if fx <= 0 {
			fx = 1.0
		}
	}
	taxRate := math.Max(0, math.Min(100, in.TaxRate))
	items, subtotal := buildPOItems(in.Items, fx, in.TargetWarehouseID)
	taxAmt := math.Round(subtotal*(taxRate/100.0)*100) / 100
	totalAmt := math.Round((subtotal+taxAmt)*100) / 100
	totalCNY := math.Round(totalAmt*fx*100) / 100

	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	next := &model.ERPPurchaseOrder{
		ID:                id,
		SupplierID:        in.SupplierID,
		OrderDate:         nonEmptyStr(strings.TrimSpace(in.OrderDate), existing.OrderDate),
		ExpectedDate:      strings.TrimSpace(in.ExpectedDate),
		Currency:          cur,
		ExchangeRateCNY:   fx,
		SubtotalAmount:    subtotal,
		TaxRate:           taxRate,
		TaxAmount:         taxAmt,
		TotalAmount:       totalAmt,
		TotalAmountCNY:    totalCNY,
		PaymentTerms:      strings.TrimSpace(in.PaymentTerms),
		IsDropShip:        in.IsDropShip,
		IsSubcontracted:   in.IsSubcontracted,
		TargetWarehouseID: in.TargetWarehouseID,
		BlanketOrderID:    in.BlanketOrderID,
		ScorecardWarning:  scorecardWarn,
		Notes:             strings.TrimSpace(in.Notes),
		CustomFields:      in.CustomFields,
	}
	if err := s.repo.UpdatePurchaseOrderTx(ctx, tx, next, items); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetPurchaseOrder(id)
}

func (s *ERPCRMBuyingService) DeletePurchaseOrder(userID, id int64) error {
	if _, err := s.AuthorizeBuying(userID, "purchase_order", "delete"); err != nil {
		return err
	}
	return s.repo.DeletePurchaseOrder(id)
}

func (s *ERPCRMBuyingService) SubmitPurchaseOrder(ctx context.Context, userID, realUserID, id int64) (*model.ERPPurchaseOrder, error) {
	if _, err := s.AuthorizeBuying(userID, "purchase_order", "submit"); err != nil {
		return nil, err
	}
	po, err := s.repo.GetPurchaseOrder(id)
	if err != nil {
		return nil, err
	}
	if po.DocStatus != "draft" {
		return nil, fmt.Errorf("%w: 采购订单当前状态为 %s，不可重复提交", ErrERPInvalidInput, po.DocStatus)
	}

	// Re-enforce supplier governance at submit time!
	sup, err := s.repo.GetSupplierGovernance(po.SupplierID)
	if err != nil {
		return nil, err
	}
	if _, blockErr := CheckSupplierGovernanceForPO(sup); blockErr != nil {
		return nil, blockErr
	}

	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	docStatus, status := "submitted", "to_receive_and_bill"
	if s.platform != nil {
		amt := po.TotalAmountCNY
		wfRes, wfErr := s.platform.EvaluateWorkflow(ctx, tx, model.ERPWorkflowEvalInput{
			Doctype:     "purchase_order",
			DocID:       po.ID,
			DocNo:       po.PONo,
			DocTitle:    fmt.Sprintf("采购订单 %s · %s", po.PONo, sup.Name),
			DocAmount:   &amt,
			DocCurrency: "CNY",
			SubmittedBy: userID,
			Snapshot: map[string]any{
				"total_amount":     po.TotalAmount,
				"total_amount_cny": po.TotalAmountCNY,
				"supplier_id":      po.SupplierID,
				"scorecard_grade":  sup.ScorecardGrade,
			},
		})
		if wfErr == nil && wfRes != nil && wfRes.RequiresApproval {
			docStatus = "pending_approval"
			status = "pending_approval"
		}
	}

	if err := s.repo.UpdatePurchaseOrderStatusTx(ctx, tx, id, docStatus, status, &userID); err != nil {
		return nil, err
	}
	if docStatus == "submitted" {
		for _, it := range po.Items {
			if it.MaterialRequestItemID != nil && *it.MaterialRequestItemID > 0 {
				_ = s.repo.SyncMRItemProgressTx(ctx, tx, *it.MaterialRequestItemID, it.Qty, 0)
			}
		}
	}
	s.logActivitySafe(ctx, tx, model.ERPDocumentActivityInput{
		Doctype:         "purchase_order",
		DocID:           po.ID,
		DocNo:           po.PONo,
		ActivityType:    "status_change",
		Content:         fmt.Sprintf("提交采购订单 %s，状态更新为 %s", po.PONo, status),
		ActorUserID:     userID,
		RealActorUserID: realUserID,
	})
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetPurchaseOrder(id)
}

func (s *ERPCRMBuyingService) CancelPurchaseOrder(ctx context.Context, userID, realUserID, id int64) (*model.ERPPurchaseOrder, error) {
	if _, err := s.AuthorizeBuying(userID, "purchase_order", "cancel"); err != nil {
		return nil, err
	}
	po, err := s.repo.GetPurchaseOrder(id)
	if err != nil {
		return nil, err
	}
	if po.DocStatus == "cancelled" {
		return po, nil
	}
	if po.PerReceived > 0 {
		return nil, fmt.Errorf("%w: 已发生收货的采购订单不可直接取消，请走采购退货流程", ErrERPInvalidInput)
	}
	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	wasSubmitted := po.DocStatus == "submitted"
	if err := s.repo.UpdatePurchaseOrderStatusTx(ctx, tx, id, "cancelled", "cancelled", nil); err != nil {
		return nil, err
	}
	if wasSubmitted {
		for _, it := range po.Items {
			if it.MaterialRequestItemID != nil && *it.MaterialRequestItemID > 0 {
				_ = s.repo.SyncMRItemProgressTx(ctx, tx, *it.MaterialRequestItemID, -it.Qty, 0)
			}
		}
	}
	s.logActivitySafe(ctx, tx, model.ERPDocumentActivityInput{
		Doctype:         "purchase_order",
		DocID:           po.ID,
		DocNo:           po.PONo,
		ActivityType:    "status_change",
		Content:         fmt.Sprintf("取消采购订单 %s", po.PONo),
		ActorUserID:     userID,
		RealActorUserID: realUserID,
	})
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetPurchaseOrder(id)
}

// ConsolidatePOFromTrade merges multiple trade_order_items for the same supplier
// into 1 formal erp_purchase_orders and updates the linked trade_order_items!
func (s *ERPCRMBuyingService) ConsolidatePOFromTrade(
	ctx context.Context, userID, realUserID int64, req *model.ERPPOConsolidateFromTradeRequest,
) (*model.ERPPurchaseOrder, error) {
	if _, err := s.AuthorizeBuying(userID, "purchase_order", "create"); err != nil {
		return nil, err
	}
	if req == nil || len(req.TradeOrderItemIDs) == 0 {
		return nil, fmt.Errorf("%w: 请至少选择一条外贸订单待采明细", ErrERPInvalidInput)
	}

	sup, err := s.repo.GetSupplierGovernance(req.SupplierID)
	if err != nil {
		return nil, fmt.Errorf("%w: 供应商不存在", ErrERPNotFound)
	}
	scorecardWarn, blockErr := CheckSupplierGovernanceForPO(sup)
	if blockErr != nil {
		return nil, blockErr
	}

	tradeItems, err := s.repo.LoadTradeOrderItemsForConsolidation(req.TradeOrderItemIDs)
	if err != nil {
		return nil, err
	}
	if len(tradeItems) == 0 {
		return nil, fmt.Errorf("%w: 未找到可合并的有效外贸订单明细", ErrERPInvalidInput)
	}

	cur := nonEmptyStr(strings.ToUpper(strings.TrimSpace(req.Currency)), nonEmptyStr(sup.DefaultCurrency, "CNY"))
	fx := req.ExchangeRateCNY
	if fx <= 0 {
		if cur == "CNY" {
			fx = 1.0
		} else {
			fx = 7.2
		}
	}

	poItems := make([]model.ERPPurchaseOrderItem, 0, len(tradeItems))
	subtotal := 0.0
	orderSet := make(map[int64]string)
	for i, ti := range tradeItems {
		qty := ti.EffectiveQty
		if qty <= 0 {
			continue
		}
		amt := math.Round(qty*ti.PurchasePrice*100) / 100
		amtCNY := math.Round(amt*fx*100) / 100
		subtotal += amt
		toID := ti.OrderID
		toItemID := ti.OrderItemID
		orderSet[ti.OrderID] = ti.OrderNo
		poItems = append(poItems, model.ERPPurchaseOrderItem{
			LineNo:           i + 1,
			ItemID:           ti.ItemID,
			SKU:              ti.SKU,
			ProductName:      ti.ProductName,
			Specification:    ti.Specification,
			Qty:              qty,
			Unit:             ti.Unit,
			UnitPrice:        ti.PurchasePrice,
			Amount:           amt,
			AmountCNY:        amtCNY,
			ExpectedDate:     strings.TrimSpace(req.ExpectedDate),
			WarehouseID:      req.TargetWarehouseID,
			TradeOrderID:     &toID,
			TradeOrderItemID: &toItemID,
			Notes:            fmt.Sprintf("外贸订单 %s 跨单合并采购", ti.OrderNo),
		})
	}
	if len(poItems) == 0 {
		return nil, fmt.Errorf("%w: 所选外贸明细有效采购数量均为 0", ErrERPInvalidInput)
	}

	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	poNo, err := s.nextDocNo(ctx, tx, "purchase_order", "PO")
	if err != nil {
		return nil, err
	}
	docStatus, status := "draft", "draft"
	if req.AutoSubmit {
		docStatus = "submitted"
		status = "to_receive_and_bill"
	}
	totalCNY := math.Round(subtotal*fx*100) / 100
	po := &model.ERPPurchaseOrder{
		PONo:              poNo,
		SupplierID:        sup.ID,
		DocStatus:         docStatus,
		Status:            status,
		OrderDate:         time.Now().Format("2006-01-02"),
		ExpectedDate:      strings.TrimSpace(req.ExpectedDate),
		Currency:          cur,
		ExchangeRateCNY:   fx,
		SubtotalAmount:    math.Round(subtotal*100) / 100,
		TotalAmount:       math.Round(subtotal*100) / 100,
		TotalAmountCNY:    totalCNY,
		PaymentTerms:      strings.TrimSpace(req.PaymentTerms),
		TargetWarehouseID: req.TargetWarehouseID,
		ScorecardWarning:  scorecardWarn,
		Notes:             nonEmptyStr(strings.TrimSpace(req.Notes), fmt.Sprintf("合并自 %d 张外贸订单（%d 行明细）", len(orderSet), len(poItems))),
		CreatedBy:         userID,
	}
	created, err := s.repo.CreatePurchaseOrderTx(ctx, tx, po, poItems)
	if err != nil {
		return nil, err
	}
	if req.AutoSubmit {
		_ = s.repo.UpdatePurchaseOrderStatusTx(ctx, tx, created.ID, "submitted", "to_receive_and_bill", &userID)
	}
	if err := s.repo.SyncTradeOrderItemsFromPOTx(ctx, tx, created.PONo, sup.Name, cur, poItems); err != nil {
		return nil, err
	}
	for oid, ono := range orderSet {
		s.recordLinkSafe(ctx, tx, model.ERPDocumentLinkInput{
			SourceDoctype: "trade_order",
			SourceID:      oid,
			SourceNo:      ono,
			TargetDoctype: "purchase_order",
			TargetID:      created.ID,
			TargetNo:      created.PONo,
			LinkType:      "consolidated_po",
			CreatedBy:     &userID,
		})
	}
	s.logActivitySafe(ctx, tx, model.ERPDocumentActivityInput{
		Doctype:         "purchase_order",
		DocID:           created.ID,
		DocNo:           created.PONo,
		ActivityType:    "system",
		Content:         fmt.Sprintf("跨单合并 %d 张外贸订单（%d 项明细）生成采购订单 %s", len(orderSet), len(poItems), created.PONo),
		ActorUserID:     userID,
		RealActorUserID: realUserID,
	})
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetPurchaseOrder(created.ID)
}

func (s *ERPCRMBuyingService) ReceivePurchaseOrder(
	ctx context.Context, userID, realUserID, poID int64, req *model.ERPPOReceiveRequest,
) (*model.ERPPOReceiveResult, error) {
	acc, err := s.AuthorizeBuying(userID, "purchase_order", "receive")
	if err != nil {
		return nil, err
	}
	if req == nil || len(req.Items) == 0 {
		return nil, fmt.Errorf("%w: 请至少指定一行收货明细", ErrERPInvalidInput)
	}
	po, err := s.repo.GetPurchaseOrder(poID)
	if err != nil {
		return nil, err
	}
	if po.DocStatus != "submitted" {
		return nil, fmt.Errorf("%w: 仅已提交的采购订单可以办理收货入库", ErrERPInvalidInput)
	}

	poItemMap := make(map[int64]model.ERPPurchaseOrderItem, len(po.Items))
	for _, it := range po.Items {
		poItemMap[it.ID] = it
	}

	updates := make([]repo.POReceiveLineUpdate, 0, len(req.Items))
	for _, in := range req.Items {
		poItem, ok := poItemMap[in.POItemID]
		if !ok {
			return nil, fmt.Errorf("%w: 采购行 #%d 不属于订单 %s", ErrERPInvalidInput, in.POItemID, po.PONo)
		}
		if in.AcceptedQty+in.RejectedQty <= 0 {
			continue
		}
		whID := in.WarehouseID
		if whID == nil {
			whID = req.WarehouseID
		}
		if whID == nil {
			whID = poItem.WarehouseID
		}
		if whID == nil {
			whID = po.TargetWarehouseID
		}
		unitPriceCNY := poItem.UnitPrice * po.ExchangeRateCNY
		updates = append(updates, repo.POReceiveLineUpdate{
			POItemID:              in.POItemID,
			AcceptedQty:           in.AcceptedQty,
			RejectedQty:           in.RejectedQty,
			ItemID:                poItem.ItemID,
			WarehouseID:           whID,
			UnitPriceCNY:          math.Round(unitPriceCNY*10000) / 10000,
			TradeOrderItemID:      poItem.TradeOrderItemID,
			MaterialRequestItemID: poItem.MaterialRequestItemID,
			BatchNo:               strings.TrimSpace(in.BatchNo),
			Notes:                 strings.TrimSpace(in.Notes),
		})
	}
	if len(updates) == 0 {
		return nil, fmt.Errorf("%w: 本次收货数量必须大于 0", ErrERPInvalidInput)
	}

	receivedAt := time.Now()
	if req.ReceivedAt != nil && !req.ReceivedAt.IsZero() {
		receivedAt = *req.ReceivedAt
	}

	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	perRecv, newStatus, err := s.repo.ReceivePurchaseOrderItemsTx(ctx, tx, poID, updates, receivedAt)
	if err != nil {
		return nil, err
	}

	// Atomically post stock intake via WMSStockPoster if WMS is enabled and item_id/warehouse_id present.
	stockMoves := make([]model.WMSStockMoveResult, 0)
	wmsEnabled := s.wmsPoster != nil && (s.platform == nil || s.platform.IsModuleEnabled(model.ERPModuleWMS))
	if wmsEnabled {
		for _, u := range updates {
			if u.AcceptedQty > 0 && u.ItemID != nil && *u.ItemID > 0 && u.WarehouseID != nil && *u.WarehouseID > 0 {
				moveRes, mErr := s.wmsPoster.PostStockMoveTx(ctx, tx, model.WMSStockMoveRequest{
					PostingAt:    receivedAt,
					VoucherType:  "purchase_order",
					VoucherID:    po.ID,
					VoucherNo:    po.PONo,
					ItemID:       *u.ItemID,
					WarehouseID:  *u.WarehouseID,
					QtyDelta:     u.AcceptedQty,
					IncomingRate: u.UnitPriceCNY,
					BatchNo:      u.BatchNo,
					ActorID:      userID,
					Notes:        nonEmptyStr(u.Notes, fmt.Sprintf("采购订单 %s 收货入库", po.PONo)),
				})
				if mErr != nil {
					return nil, fmt.Errorf("WMS 入库过账失败: %w", mErr)
				}
				if moveRes != nil {
					stockMoves = append(stockMoves, *moveRes)
				}
			}
		}
	}

	s.logActivitySafe(ctx, tx, model.ERPDocumentActivityInput{
		Doctype:         "purchase_order",
		DocID:           po.ID,
		DocNo:           po.PONo,
		ActivityType:    "status_change",
		Content:         fmt.Sprintf("办理采购收货入库（累计已收 %.1f%%，状态：%s）", perRecv, newStatus),
		ActorUserID:     userID,
		RealActorUserID: realUserID,
	})
	if err := tx.Commit(); err != nil {
		return nil, err
	}

	updatedPO, err := s.repo.GetPurchaseOrder(poID)
	if err != nil {
		return nil, err
	}
	redactPOIfNoCostAccess(updatedPO, acc.CanViewCost)
	return &model.ERPPOReceiveResult{
		PurchaseOrder: updatedPO,
		StockMoves:    stockMoves,
	}, nil
}

// ============================================================================
// Buying: Supplier Performance Scorecards & Recalculation
// ============================================================================

func (s *ERPCRMBuyingService) ListSupplierScorecards(userID int64, search, grade string, page, size int) ([]model.ERPSupplierScorecard, int64, error) {
	if _, err := s.AuthorizeBuying(userID, "supplier_scorecard", "read"); err != nil {
		return nil, 0, err
	}
	return s.repo.ListSupplierScorecards(search, grade, page, size)
}

func (s *ERPCRMBuyingService) GetSupplierScorecard(userID, supplierID int64) (*model.ERPSupplierScorecard, error) {
	if _, err := s.AuthorizeBuying(userID, "supplier_scorecard", "read"); err != nil {
		return nil, err
	}
	return s.repo.GetSupplierScorecardBySupplier(supplierID)
}

func (s *ERPCRMBuyingService) SaveSupplierScorecard(userID int64, in *model.ERPSupplierScorecardInput) (*model.ERPSupplierScorecard, error) {
	if _, err := s.AuthorizeBuying(userID, "supplier_scorecard", "write"); err != nil {
		return nil, err
	}
	wOnTime, wQuality, wResponse := in.WeightOnTime, in.WeightQuality, in.WeightResponse
	if wOnTime == 0 && wQuality == 0 && wResponse == 0 {
		wOnTime, wQuality, wResponse = 40, 40, 20
	}
	if wOnTime < 0 || wQuality < 0 || wResponse < 0 || math.Abs((wOnTime+wQuality+wResponse)-100) > 0.01 {
		return nil, fmt.Errorf("%w: 交期、质量、响应三项权重之和必须等于 100", ErrERPInvalidInput)
	}
	periodType := nonEmptyStr(strings.TrimSpace(in.PeriodType), "monthly")
	return s.repo.UpsertSupplierScorecard(&model.ERPSupplierScorecard{
		SupplierID:     in.SupplierID,
		PeriodType:     periodType,
		WeightOnTime:   wOnTime,
		WeightQuality:  wQuality,
		WeightResponse: wResponse,
		Notes:          strings.TrimSpace(in.Notes),
		UpdatedBy:      &userID,
	})
}

func (s *ERPCRMBuyingService) UpdateSupplierScorecardByID(userID, id int64, in *model.ERPSupplierScorecardInput) (*model.ERPSupplierScorecard, error) {
	if _, err := s.AuthorizeBuying(userID, "supplier_scorecard", "write"); err != nil {
		return nil, err
	}
	if in.SupplierID <= 0 {
		existing, err := s.repo.GetSupplierScorecardByID(id)
		if err != nil {
			return nil, err
		}
		in.SupplierID = existing.SupplierID
	}
	return s.SaveSupplierScorecard(userID, in)
}

func (s *ERPCRMBuyingService) DeleteSupplierScorecard(userID, id int64) error {
	if _, err := s.AuthorizeBuying(userID, "supplier_scorecard", "delete"); err != nil {
		return err
	}
	return s.repo.DeleteSupplierScorecard(id)
}

func (s *ERPCRMBuyingService) RecalculateSupplierScorecards(
	ctx context.Context, userID int64, req *model.ERPSupplierScorecardRecalcRequest,
) (*model.ERPSupplierScorecardRecalcResult, error) {
	if _, err := s.AuthorizeBuying(userID, "supplier_scorecard", "submit"); err != nil {
		return nil, err
	}
	if req == nil {
		req = &model.ERPSupplierScorecardRecalcRequest{}
	}
	periodEnd := nonEmptyStr(strings.TrimSpace(req.PeriodEnd), time.Now().Format("2006-01-02"))
	periodStart := nonEmptyStr(strings.TrimSpace(req.PeriodStart), time.Now().AddDate(0, -3, 0).Format("2006-01-02"))

	var supplierIDs []int64
	if req.SupplierID != nil && *req.SupplierID > 0 {
		supplierIDs = []int64{*req.SupplierID}
	} else {
		var err error
		supplierIDs, err = s.repo.ListActiveSupplierIDs()
		if err != nil {
			return nil, err
		}
	}

	results := make([]model.ERPSupplierScorecard, 0, len(supplierIDs))
	tx, err := s.repo.BeginTx(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	for _, sid := range supplierIDs {
		wOnTime, wQuality, wResponse := 40.0, 40.0, 20.0
		periodType := "monthly"
		if existing, eErr := s.repo.GetSupplierScorecardBySupplier(sid); eErr == nil && existing != nil {
			wOnTime = existing.WeightOnTime
			wQuality = existing.WeightQuality
			wResponse = existing.WeightResponse
			periodType = existing.PeriodType
		}
		metrics, mErr := s.repo.ComputeSupplierMetrics(sid, periodStart, periodEnd)
		if mErr != nil {
			return nil, mErr
		}
		eval := CalculateSupplierScorecard(metrics, wOnTime, wQuality, wResponse)

		sc := &model.ERPSupplierScorecard{
			SupplierID:     sid,
			PeriodType:     periodType,
			WeightOnTime:   wOnTime,
			WeightQuality:  wQuality,
			WeightResponse: wResponse,
			CurrentScore:   eval.TotalScore,
			StandingGrade:  eval.StandingGrade,
			WarnRFQ:        eval.WarnRFQ,
			WarnPO:         eval.WarnPO,
			PreventRFQ:     eval.PreventRFQ,
			PreventPO:      eval.PreventPO,
			UpdatedBy:      &userID,
		}
		period := &model.ERPSupplierScorecardPeriod{
			SupplierID:        sid,
			PeriodStart:       periodStart,
			PeriodEnd:         periodEnd,
			TotalPOLines:      metrics.TotalPOLines,
			OnTimePOLines:     metrics.OnTimePOLines,
			OnTimeRate:        eval.OnTimeRate,
			TotalInspectedQty: metrics.TotalInspectedQty,
			AcceptedQty:       metrics.AcceptedQty,
			QualityPassRate:   eval.QualityPassRate,
			TotalRFQs:         metrics.TotalRFQs,
			RespondedRFQs:     metrics.RespondedRFQs,
			RFQResponseRate:   eval.RFQResponseRate,
			TotalScore:        eval.TotalScore,
			StandingGrade:     eval.StandingGrade,
		}
		scID, sErr := s.repo.SaveSupplierScorecardResultTx(ctx, tx, sc, period)
		if sErr != nil {
			return nil, sErr
		}
		sc.ID = scID
		sc.Periods = []model.ERPSupplierScorecardPeriod{*period}
		results = append(results, *sc)
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}

	// Reload joined supplier names cleanly
	finalList := make([]model.ERPSupplierScorecard, 0, len(results))
	for _, sc := range results {
		if loaded, err := s.repo.GetSupplierScorecardBySupplier(sc.SupplierID); err == nil {
			finalList = append(finalList, *loaded)
		} else {
			finalList = append(finalList, sc)
		}
	}
	return &model.ERPSupplierScorecardRecalcResult{
		RecalculatedCount: len(finalList),
		Scorecards:        finalList,
	}, nil
}

func (s *ERPCRMBuyingService) GetBuyingDashboard(userID int64) (*model.ERPBuyingDashboard, error) {
	if _, err := s.AuthorizeBuying(userID, "buying_dashboard", "read"); err != nil {
		return nil, err
	}
	return s.repo.GetBuyingDashboard()
}

// ============================================================================
// Wave 3 Platform Integration Hooks: Search, Workspace KPI & Workflow Callback
// ============================================================================

func (s *ERPCRMBuyingService) CRMSearchProvider(ctx context.Context, userID int64, query string, limit int) ([]model.ERPSearchGroup, error) {
	if s.repo == nil {
		return nil, nil
	}
	if s.platform != nil && !s.platform.IsModuleEnabled(model.ERPModuleCRM) {
		return nil, nil
	}
	acc, err := s.AuthorizeCRM(userID, "crm_lead", "read")
	if err != nil {
		return nil, nil
	}
	var onlyOwn *int64
	if acc.OnlyOwn {
		onlyOwn = &userID
	}
	leads, opps, err := s.repo.SearchCRM(query, onlyOwn, limit)
	if err != nil {
		return nil, err
	}
	groups := make([]model.ERPSearchGroup, 0, 2)
	if len(leads) > 0 {
		groups = append(groups, model.ERPSearchGroup{
			Category:  "crm_lead",
			Label:     "销售线索",
			ModuleKey: model.ERPModuleCRM,
			Items:     leads,
		})
	}
	if len(opps) > 0 {
		groups = append(groups, model.ERPSearchGroup{
			Category:  "crm_opportunity",
			Label:     "销售商机",
			ModuleKey: model.ERPModuleCRM,
			Items:     opps,
		})
	}
	return groups, nil
}

func (s *ERPCRMBuyingService) BuyingSearchProvider(ctx context.Context, userID int64, query string, limit int) ([]model.ERPSearchGroup, error) {
	if s.repo == nil {
		return nil, nil
	}
	if s.platform != nil && !s.platform.IsModuleEnabled(model.ERPModuleProcurement) {
		return nil, nil
	}
	if _, err := s.AuthorizeBuying(userID, "purchase_order", "read"); err != nil {
		return nil, nil
	}
	mrs, rfqs, pos, err := s.repo.SearchBuying(query, limit)
	if err != nil {
		return nil, err
	}
	groups := make([]model.ERPSearchGroup, 0, 3)
	if len(pos) > 0 {
		groups = append(groups, model.ERPSearchGroup{
			Category:  "purchase_order",
			Label:     "采购订单 (PO)",
			ModuleKey: model.ERPModuleProcurement,
			Items:     pos,
		})
	}
	if len(rfqs) > 0 {
		groups = append(groups, model.ERPSearchGroup{
			Category:  "rfq",
			Label:     "询比价单 (RFQ)",
			ModuleKey: model.ERPModuleProcurement,
			Items:     rfqs,
		})
	}
	if len(mrs) > 0 {
		groups = append(groups, model.ERPSearchGroup{
			Category:  "material_request",
			Label:     "请购单 (MR)",
			ModuleKey: model.ERPModuleProcurement,
			Items:     mrs,
		})
	}
	return groups, nil
}

func (s *ERPCRMBuyingService) SearchProvider(ctx context.Context, userID int64, query string, limit int) ([]model.ERPSearchGroup, error) {
	crmGroups, _ := s.CRMSearchProvider(ctx, userID, query, limit)
	buyingGroups, _ := s.BuyingSearchProvider(ctx, userID, query, limit)
	return append(crmGroups, buyingGroups...), nil
}

func (s *ERPCRMBuyingService) CRMWorkspaceKPIProvider(ctx context.Context, userID int64) ([]model.ERPWorkspaceNumberCard, []model.ERPWorkspaceQuickItem, error) {
	if s.repo == nil {
		return nil, nil, nil
	}
	if s.platform != nil && !s.platform.IsModuleEnabled(model.ERPModuleCRM) {
		return nil, nil, nil
	}
	dash, err := s.GetCRMDashboard(userID)
	if err != nil || dash == nil {
		return nil, nil, nil
	}
	cards := []model.ERPWorkspaceNumberCard{
		{
			ID:             "crm-weighted-forecast",
			Label:          "商机加权预测",
			ModuleKey:      model.ERPModuleCRM,
			Value:          dash.WeightedForecastCNY,
			FormattedValue: fmt.Sprintf("¥%.0f", dash.WeightedForecastCNY),
			Tone:           "info",
			Href:           "/erp/crm?tab=opportunities",
			Icon:           "Target",
		},
		{
			ID:             "crm-open-opps",
			Label:          "进行中商机",
			ModuleKey:      model.ERPModuleCRM,
			Value:          float64(dash.OpenOpportunitiesCount),
			FormattedValue: fmt.Sprintf("%d", dash.OpenOpportunitiesCount),
			Unit:           "个",
			Tone:           "default",
			Href:           "/erp/crm?tab=opportunities",
			Icon:           "TrendingUp",
		},
	}
	quick := make([]model.ERPWorkspaceQuickItem, 0, 2)
	if dash.OverdueFollowupsCount > 0 {
		quick = append(quick, model.ERPWorkspaceQuickItem{
			ID:        "crm-overdue-followups",
			ListKey:   "alerts",
			Title:     fmt.Sprintf("有 %d 项客户跟进已逾期", dash.OverdueFollowupsCount),
			Subtitle:  "请前往 CRM 跟进待办及时联系客户",
			Badge:     "跟进预警",
			BadgeTone: "warning",
			ModuleKey: model.ERPModuleCRM,
			Href:      "/erp/crm?tab=activities",
		})
	}
	return cards, quick, nil
}

func (s *ERPCRMBuyingService) BuyingWorkspaceKPIProvider(ctx context.Context, userID int64) ([]model.ERPWorkspaceNumberCard, []model.ERPWorkspaceQuickItem, error) {
	if s.repo == nil {
		return nil, nil, nil
	}
	if s.platform != nil && !s.platform.IsModuleEnabled(model.ERPModuleProcurement) {
		return nil, nil, nil
	}
	dash, err := s.GetBuyingDashboard(userID)
	if err != nil || dash == nil {
		return nil, nil, nil
	}
	cards := []model.ERPWorkspaceNumberCard{
		{
			ID:             "buying-open-pos",
			Label:          "在途采购订单",
			ModuleKey:      model.ERPModuleProcurement,
			Value:          float64(dash.OpenPOCount),
			FormattedValue: fmt.Sprintf("%d", dash.OpenPOCount),
			Unit:           "单",
			Tone:           "info",
			Href:           "/erp/buying?tab=po",
			Icon:           "ShoppingCart",
		},
		{
			ID:             "buying-pending-mrs",
			Label:          "待处理请购单",
			ModuleKey:      model.ERPModuleProcurement,
			Value:          float64(dash.PendingMRCount),
			FormattedValue: fmt.Sprintf("%d", dash.PendingMRCount),
			Unit:           "单",
			Tone:           "default",
			Href:           "/erp/buying?tab=mr",
			Icon:           "ClipboardList",
		},
	}
	quick := make([]model.ERPWorkspaceQuickItem, 0, 2)
	if dash.OverduePOCount > 0 {
		quick = append(quick, model.ERPWorkspaceQuickItem{
			ID:        "buying-overdue-pos",
			ListKey:   "alerts",
			Title:     fmt.Sprintf("有 %d 笔采购订单逾期未到货", dash.OverduePOCount),
			Subtitle:  "请及时跟催供应商并核查交期绩效",
			Badge:     "交期预警",
			BadgeTone: "danger",
			ModuleKey: model.ERPModuleProcurement,
			Href:      "/erp/buying?tab=po",
		})
	}
	if dash.BlockedSupplierCount > 0 {
		quick = append(quick, model.ERPWorkspaceQuickItem{
			ID:        "buying-blocked-suppliers",
			ListKey:   "alerts",
			Title:     fmt.Sprintf("有 %d 家供应商处于 D 级禁采/冻结状态", dash.BlockedSupplierCount),
			Subtitle:  "请查看供应商绩效评分卡安排整改或替换",
			Badge:     "供应商风控",
			BadgeTone: "warning",
			ModuleKey: model.ERPModuleProcurement,
			Href:      "/erp/buying?tab=scorecards",
		})
	}
	return cards, quick, nil
}

func (s *ERPCRMBuyingService) WorkspaceKPIProvider(ctx context.Context, userID int64) ([]model.ERPWorkspaceNumberCard, []model.ERPWorkspaceQuickItem, error) {
	cCards, cQuick, _ := s.CRMWorkspaceKPIProvider(ctx, userID)
	bCards, bQuick, _ := s.BuyingWorkspaceKPIProvider(ctx, userID)
	return append(cCards, bCards...), append(cQuick, bQuick...), nil
}

func (s *ERPCRMBuyingService) WorkflowCallback(ctx context.Context, tx *sql.Tx, doctype string, docID int64, approved bool, actorID int64) error {
	if s.repo == nil {
		return nil
	}
	switch strings.TrimSpace(doctype) {
	case "purchase_order":
		if approved {
			return s.repo.UpdatePurchaseOrderStatusTx(ctx, tx, docID, "submitted", "to_receive_and_bill", &actorID)
		}
		return s.repo.UpdatePurchaseOrderStatusTx(ctx, tx, docID, "draft", "draft", nil)
	case "material_request":
		if approved {
			return s.repo.UpdateMaterialRequestStatusTx(ctx, tx, docID, "submitted", "pending", &actorID)
		}
		return s.repo.UpdateMaterialRequestStatusTx(ctx, tx, docID, "draft", "draft", nil)
	default:
		return nil
	}
}
