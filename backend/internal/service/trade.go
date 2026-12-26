package service

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"mime/multipart"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"yaerp/internal/model"
	"yaerp/internal/repo"
)

var (
	tradePhoneDigitsPattern  = regexp.MustCompile(`[^0-9+]`)
	tradeCurrencyCodePattern = regexp.MustCompile(`^[A-Z]{3}$`)
)

var tradeStageOrder = []string{
	model.TradeStageInquiry,
	model.TradeStageSupplierQuote,
	model.TradeStageQuotation,
	model.TradeStagePurchase,
	model.TradeStageReceiving,
	model.TradeStageInspection,
	model.TradeStagePacking,
	model.TradeStageForwarder,
	model.TradeStageShipment,
	model.TradeStageCompleted,
}

var tradeStageLabels = map[string]string{
	model.TradeStageInquiry:       "询价",
	model.TradeStageSupplierQuote: "供应商询价",
	model.TradeStageQuotation:     "对客报价与议价",
	model.TradeStagePurchase:      "采购",
	model.TradeStageReceiving:     "仓库到货",
	model.TradeStageInspection:    "质检",
	model.TradeStagePacking:       "装箱",
	model.TradeStageForwarder:     "发往货代",
	model.TradeStageShipment:      "国际发货",
	model.TradeStageCompleted:     "已完成",
	model.TradeStageCancelled:     "已取消",
}

type TradeService struct {
	repo             *repo.TradeRepo
	channelSvc       *ChannelService
	whatsAppSvc      *WhatsAppService
	uploadSvc        *UploadService
	sheetSvc         *SheetService
	permSvc          *PermissionService
	userRepo         *repo.UserRepo
	automationRepo   *repo.AutomationRepo
	notificationHook func([]int64)
	orderUpdatedHook func(orderID int64)
	modulesCache     tradeModulesCache
	bossCache        tradeBossReportCache
	quoteSheetCache  tradeQuoteSheetCache
	ordoroSecretKey  [32]byte
	labelQRKey       [32]byte
	ordoroBaseURL       string
	trackingProxyURL    func() string
	trackingHTTPMu      sync.Mutex
	trackingHTTPClients map[string]*http.Client
}

func NewTradeService(
	tradeRepo *repo.TradeRepo,
	channelSvc *ChannelService,
	whatsAppSvc *WhatsAppService,
	uploadSvc *UploadService,
	permSvc *PermissionService,
	userRepo *repo.UserRepo,
	automationRepo *repo.AutomationRepo,
) *TradeService {
	return &TradeService{
		repo: tradeRepo, channelSvc: channelSvc,
		whatsAppSvc: whatsAppSvc, uploadSvc: uploadSvc, permSvc: permSvc, userRepo: userRepo,
		automationRepo: automationRepo,
	}
}

func (s *TradeService) SetNotificationHook(hook func([]int64)) {
	s.notificationHook = hook
}

func (s *TradeService) SetOrderUpdatedHook(hook func(int64)) {
	s.orderUpdatedHook = hook
}

func (s *TradeService) notifyOrderUpdated(orderID int64) {
	s.bossCache.invalidate()
	if s.orderUpdatedHook != nil && orderID > 0 {
		go s.orderUpdatedHook(orderID)
	}
}

func (s *TradeService) isAdmin(userID int64) (bool, error) {
	return s.permSvc.IsAdmin(userID)
}

func (s *TradeService) Dashboard(userID int64) (*model.TradeDashboard, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	now := time.Now()
	modules := s.Modules()
	currentMonth := modules.SettlementMonthFor(now)
	cycleYear, cycleMonth := now.Year(), now.Month()
	if parts := strings.Split(currentMonth, "-"); len(parts) == 2 {
		if y, err := strconv.Atoi(parts[0]); err == nil && y >= 2000 {
			cycleYear = y
		}
		if m, err := strconv.Atoi(parts[1]); err == nil && m >= 1 && m <= 12 {
			cycleMonth = time.Month(m)
		}
	}
	cycleStart, cycleEnd := modules.SettlementRange(cycleYear, cycleMonth, now.Location())
	return s.repo.DashboardScopedForCycle(
		userID, access.profile.CanViewAllOrders, tradeOrderScopeStages(access),
		access.profile.CanViewCustomers, currentMonth, cycleStart, cycleEnd,
	)
}

func (s *TradeService) ListCustomers(userID int64, search string) ([]model.TradeCustomer, error) {
	return s.ListCustomersFiltered(userID, model.TradeCustomerFilter{
		Search:           search,
		CooperationStage: "all",
	})
}

func (s *TradeService) ListCustomersFiltered(userID int64, filter model.TradeCustomerFilter) ([]model.TradeCustomer, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanViewCustomers {
		return []model.TradeCustomer{}, nil
	}
	if !access.profile.CanViewAllOrders {
		filter.OwnerID = userID
	}
	customers, err := s.repo.ListCustomersFiltered(userID, access.profile.CanViewAllOrders, filter)
	if err != nil {
		return nil, err
	}
	s.hydrateCustomerCreditBalances(customers)
	return customers, nil
}

// SyncCustomerCooperationStageForOrder recomputes the cooperation_stage of the
// customer owning orderID (used when an order is restored or purged from the
// recycle bin).
func (s *TradeService) SyncCustomerCooperationStageForOrder(orderID int64) {
	if s.repo == nil || orderID <= 0 {
		return
	}
	_ = s.repo.SyncCustomerCooperationStageByOrder(orderID)
}

// normalizeTradePartyKey collapses whitespace and lowercases a party name so
// redundant company/contact values and duplicate customer names compare equal.
func normalizeTradePartyKey(value string) string {
	return strings.ToLower(strings.Join(strings.Fields(strings.TrimSpace(value)), " "))
}

// cleanTradePartyText trims whitespace and collapses corrupted middle-dot
// self-duplications such as "俄罗斯Dmitry · 俄罗斯Dmitry" back to "俄罗斯Dmitry".
func cleanTradePartyText(value string) string {
	trimmed := strings.Join(strings.Fields(strings.TrimSpace(value)), " ")
	if trimmed == "" {
		return ""
	}
	if !strings.ContainsAny(trimmed, "·•") {
		return trimmed
	}
	rawParts := strings.FieldsFunc(trimmed, func(r rune) bool {
		return r == '·' || r == '•'
	})
	seen := make(map[string]bool, len(rawParts))
	unique := make([]string, 0, len(rawParts))
	for _, part := range rawParts {
		cleaned := strings.Join(strings.Fields(strings.TrimSpace(part)), " ")
		if cleaned == "" {
			continue
		}
		key := strings.ToLower(cleaned)
		if seen[key] {
			continue
		}
		seen[key] = true
		unique = append(unique, cleaned)
	}
	if len(unique) == 0 {
		return trimmed
	}
	return strings.Join(unique, " · ")
}

// normalizeTradeDistinctCompany returns a cleaned company name only when it is
// non-empty and genuinely distinct from the primary customer/party name.
func normalizeTradeDistinctCompany(name, company string) string {
	cleanName := cleanTradePartyText(name)
	cleanCompany := cleanTradePartyText(company)
	if cleanCompany == "" {
		return ""
	}
	if cleanName != "" && normalizeTradePartyKey(cleanCompany) == normalizeTradePartyKey(cleanName) {
		return ""
	}
	return cleanCompany
}

// formatTradePartyPair joins primary and secondary party strings using sep
// while skipping blanks and case/space-insensitive duplicates.
func formatTradePartyPair(primary, secondary, sep string) string {
	first := cleanTradePartyText(primary)
	second := cleanTradePartyText(secondary)
	if first == "" {
		return second
	}
	if second == "" || normalizeTradePartyKey(first) == normalizeTradePartyKey(second) {
		return first
	}
	return first + sep + second
}

// matchExistingOwnerCustomerByName picks an existing same-owner customer when
// the normalized name matches and the company name does not indicate a distinct
// company entity (e.g., either company is blank/redundant or matches).
func matchExistingOwnerCustomerByName(existing []model.TradeCustomer, name, company string) *model.TradeCustomer {
	targetNameKey := normalizeTradePartyKey(cleanTradePartyText(name))
	if targetNameKey == "" || len(existing) == 0 {
		return nil
	}
	targetCompanyKey := normalizeTradePartyKey(normalizeTradeDistinctCompany(name, company))
	for i := range existing {
		candidate := &existing[i]
		if normalizeTradePartyKey(cleanTradePartyText(candidate.Name)) != targetNameKey {
			continue
		}
		existingCompanyKey := normalizeTradePartyKey(normalizeTradeDistinctCompany(candidate.Name, candidate.CompanyName))
		if targetCompanyKey == "" || existingCompanyKey == "" || targetCompanyKey == existingCompanyKey {
			return candidate
		}
	}
	return nil
}

// resolveTradeCustomerOwner validates an optional customer owner_id assignment.
// Only admins/managers (canManageAll) may assign or reassign a customer to
// another active user; non-privileged callers attempting to assign someone else
// receive ErrTradeProcurementForbidden (HTTP 403).
func resolveTradeCustomerOwner(
	canManageAll bool,
	requestedOwnerID *int64,
	defaultOwnerID int64,
	lookup func(int64) (*model.User, error),
) (int64, error) {
	if requestedOwnerID == nil || *requestedOwnerID <= 0 || *requestedOwnerID == defaultOwnerID {
		return defaultOwnerID, nil
	}
	if !canManageAll {
		return 0, fmt.Errorf("%w：仅管理员或业务负责人可以指定或修改客户负责人", ErrTradeProcurementForbidden)
	}
	if lookup == nil {
		return 0, fmt.Errorf("用户服务不可用")
	}
	target, err := lookup(*requestedOwnerID)
	if err != nil || target == nil || target.Status != 1 {
		return 0, fmt.Errorf("指定的客户负责人不存在或已停用")
	}
	return target.ID, nil
}

func (s *TradeService) CreateCustomer(userID int64, request *model.CreateTradeCustomerRequest) (*model.TradeCustomer, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanCreateCustomers {
		return nil, fmt.Errorf("当前岗位没有录入客户的权限")
	}
	if request == nil {
		return nil, fmt.Errorf("客户资料不能为空")
	}
	name := cleanTradePartyText(request.Name)
	if name == "" {
		return nil, fmt.Errorf("客户名称不能为空")
	}
	var lookupUser func(int64) (*model.User, error)
	if s.userRepo != nil {
		lookupUser = s.userRepo.GetByID
	}
	targetOwnerID, err := resolveTradeCustomerOwner(access.profile.CanViewAllOrders, request.OwnerID, userID, lookupUser)
	if err != nil {
		return nil, err
	}
	companyName := normalizeTradeDistinctCompany(name, request.CompanyName)
	request.WhatsAppChatID = strings.TrimSpace(request.WhatsAppChatID)
	if request.WhatsAppChatID != "" {
		if existing, err := s.repo.GetCustomerByWhatsApp(targetOwnerID, request.WhatsAppChatID); err == nil {
			existing.IntegrationWarning = "该 WhatsApp 客户已建档，已直接打开原客户资料。"
			return existing, nil
		} else if !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
	}
	if candidates, findErr := s.repo.FindCustomersByNormalizedName(targetOwnerID, name); findErr != nil {
		return nil, findErr
	} else if existing := matchExistingOwnerCustomerByName(candidates, name, companyName); existing != nil {
		existing.IntegrationWarning = fmt.Sprintf("客户「%s」已建档（%s），已直接为您选中原客户资料。", existing.Name, existing.CustomerCode)
		return existing, nil
	}

	source := strings.ToLower(strings.TrimSpace(request.Source))
	if source == "" {
		if request.WhatsAppChatID != "" {
			source = "whatsapp"
		} else {
			source = "manual"
		}
	}
	if !validTradeCustomerSource(source) {
		return nil, fmt.Errorf("不支持的客户来源")
	}
	level := strings.ToUpper(strings.TrimSpace(request.CustomerLevel))
	if level == "" {
		level = "B"
	}
	if level != "A" && level != "B" && level != "C" {
		return nil, fmt.Errorf("客户等级仅支持 A、B、C")
	}
	phone := strings.TrimSpace(request.Phone)
	if phone == "" && request.WhatsAppChatID != "" {
		phone = phoneFromWhatsAppChat(request.WhatsAppChatID)
	}
	customer := &model.TradeCustomer{
		OwnerID: targetOwnerID, Name: name, CompanyName: companyName,
		Country: strings.TrimSpace(request.Country), Region: strings.TrimSpace(request.Region),
		ContactName: cleanTradePartyText(request.ContactName), Email: strings.TrimSpace(request.Email),
		Phone: phone, Source: source, CustomerLevel: level, WhatsAppAccountID: request.WhatsAppAccountID,
		WhatsAppChatID: request.WhatsAppChatID, WhatsAppChatName: strings.TrimSpace(request.WhatsAppChatName),
		AvatarURL: strings.TrimSpace(request.AvatarURL),
		Tags:      normalizeTradeTags(request.Tags), Notes: strings.TrimSpace(request.Notes),
	}
	if err := validateTradeCustomerLengths(customer); err != nil {
		return nil, err
	}
	if err := s.repo.CreateCustomer(customer); err != nil {
		return nil, err
	}
	if s.userRepo != nil {
		if user, err := s.userRepo.GetByID(targetOwnerID); err == nil && user != nil {
			customer.OwnerName = model.FormatTradeDisplayName(user.Username, "")
		}
	}

	if loaded, err := s.getCustomer(userID, customer.ID); err == nil {
		return loaded, nil
	}
	return customer, nil
}

func (s *TradeService) UpdateCustomer(userID, customerID int64, request *model.UpdateTradeCustomerRequest) (*model.TradeCustomer, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanViewCustomers {
		return nil, fmt.Errorf("当前岗位没有编辑客户资料的权限")
	}
	current, err := s.repo.GetCustomer(customerID, userID, access.profile.CanViewAllOrders)
	if err != nil {
		return nil, err
	}
	var lookupUser func(int64) (*model.User, error)
	if s.userRepo != nil {
		lookupUser = s.userRepo.GetByID
	}
	nextOwnerID, err := resolveTradeCustomerOwner(access.profile.CanViewAllOrders, request.OwnerID, current.OwnerID, lookupUser)
	if err != nil {
		return nil, err
	}
	updated, err := normalizeTradeCustomerUpdate(request)
	if err != nil {
		return nil, err
	}
	updated.ID = current.ID
	updated.OwnerID = nextOwnerID
	updated.CustomerCode = current.CustomerCode
	updated.ChannelID = current.ChannelID
	if err := s.repo.UpdateCustomer(updated); err != nil {
		if strings.Contains(err.Error(), "uq_trade_customers_owner_whatsapp_chat") {
			return nil, fmt.Errorf("目标负责人名下已存在绑定该 WhatsApp 会话的客户")
		}
		return nil, err
	}
	if nextOwnerID != current.OwnerID {
		s.bossCache.invalidate()
	}
	return s.repo.GetCustomer(customerID, userID, access.profile.CanViewAllOrders)
}

// UpdateCustomerOwner reassigns an existing customer's responsible person (负责人/录入人).
// Strictly restricted to admins and trade managers (CanViewAllOrders).
func (s *TradeService) UpdateCustomerOwner(userID, customerID, ownerID int64) (*model.TradeCustomer, error) {
	if ownerID <= 0 {
		return nil, fmt.Errorf("请选择有效的客户负责人")
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanViewAllOrders {
		return nil, fmt.Errorf("%w：仅管理员或业务负责人可以修改客户负责人", ErrTradeProcurementForbidden)
	}
	current, err := s.repo.GetCustomer(customerID, userID, true)
	if err != nil {
		return nil, sql.ErrNoRows
	}
	var lookupUser func(int64) (*model.User, error)
	if s.userRepo != nil {
		lookupUser = s.userRepo.GetByID
	}
	nextOwnerID, err := resolveTradeCustomerOwner(true, &ownerID, current.OwnerID, lookupUser)
	if err != nil {
		return nil, err
	}
	if nextOwnerID != current.OwnerID {
		if err := s.repo.UpdateCustomerOwner(customerID, nextOwnerID); err != nil {
			if strings.Contains(err.Error(), "uq_trade_customers_owner_whatsapp_chat") {
				return nil, fmt.Errorf("目标负责人名下已存在绑定该 WhatsApp 会话的客户")
			}
			return nil, err
		}
		s.bossCache.invalidate()
	}
	return s.repo.GetCustomer(customerID, userID, true)
}

func normalizeTradeCustomerUpdate(request *model.UpdateTradeCustomerRequest) (*model.TradeCustomer, error) {
	if request == nil {
		return nil, fmt.Errorf("客户资料不能为空")
	}
	name := cleanTradePartyText(request.Name)
	if name == "" {
		return nil, fmt.Errorf("客户名称不能为空")
	}
	source := strings.ToLower(strings.TrimSpace(request.Source))
	if source == "" {
		source = "manual"
	}
	if !validTradeCustomerSource(source) {
		return nil, fmt.Errorf("不支持的客户来源")
	}
	status := strings.ToLower(strings.TrimSpace(request.Status))
	if status == "" {
		status = "lead"
	}
	if !validTradeCustomerStatus(status) {
		return nil, fmt.Errorf("不支持的客户状态")
	}
	level := strings.ToUpper(strings.TrimSpace(request.CustomerLevel))
	if level == "" {
		level = "B"
	}
	if level != "A" && level != "B" && level != "C" {
		return nil, fmt.Errorf("客户等级仅支持 A、B、C")
	}
	companyName := normalizeTradeDistinctCompany(name, request.CompanyName)
	customer := &model.TradeCustomer{
		Name: name, CompanyName: companyName, Country: strings.TrimSpace(request.Country),
		Region: strings.TrimSpace(request.Region), ContactName: cleanTradePartyText(request.ContactName),
		Email: strings.TrimSpace(request.Email), Phone: strings.TrimSpace(request.Phone), Source: source,
		Status: status, CustomerLevel: level, WhatsAppAccountID: request.WhatsAppAccountID,
		WhatsAppChatID:   strings.TrimSpace(request.WhatsAppChatID),
		WhatsAppChatName: strings.TrimSpace(request.WhatsAppChatName),
		AvatarURL:        strings.TrimSpace(request.AvatarURL), Tags: normalizeTradeTags(request.Tags),
		Notes: strings.TrimSpace(request.Notes),
	}
	if err := validateTradeCustomerLengths(customer); err != nil {
		return nil, err
	}
	return customer, nil
}

// Limits mirror the VARCHAR sizes of trade_customers.
func validateTradeCustomerLengths(customer *model.TradeCustomer) error {
	fields := []struct {
		label string
		value string
		limit int
	}{
		{"客户简称", customer.Name, 200},
		{"公司全称", customer.CompanyName, 240},
		{"联系人", customer.ContactName, 160},
		{"邮箱", customer.Email, 200},
		{"电话 / WhatsApp", customer.Phone, 80},
		{"WhatsApp 会话 ID", customer.WhatsAppChatID, 200},
		{"WhatsApp 会话名称", customer.WhatsAppChatName, 240},
	}
	for _, field := range fields {
		if count := utf8.RuneCountInString(field.value); count > field.limit {
			return fmt.Errorf("%s最多 %d 个字符，当前 %d 个", field.label, field.limit, count)
		}
	}
	return nil
}

func (s *TradeService) ListCustomerDeleteRequests(userID int64, status string) ([]model.TradeCustomerDeleteRequest, error) {
	admin, err := s.isAdmin(userID)
	if err != nil {
		return nil, err
	}
	status = strings.ToLower(strings.TrimSpace(status))
	if status != "" && status != "pending" && status != "approved" && status != "rejected" && status != "cancelled" {
		return nil, fmt.Errorf("无效的客户删除申请状态")
	}
	return s.repo.ListCustomerDeleteRequests(userID, admin, status)
}

func (s *TradeService) RequestCustomerDelete(userID, customerID int64, input *model.TradeCustomerDeleteRequestInput) (*model.TradeCustomerDeleteRequest, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanViewCustomers {
		return nil, fmt.Errorf("当前岗位没有访问客户资料的权限")
	}
	customer, err := s.repo.GetCustomer(customerID, userID, access.profile.CanViewAllOrders)
	if err != nil {
		return nil, err
	}
	reason := ""
	if input != nil {
		reason = strings.TrimSpace(input.Reason)
	}
	if reason == "" {
		return nil, fmt.Errorf("请填写删除客户的原因，便于管理员审批")
	}
	if len(reason) > 2000 {
		return nil, fmt.Errorf("删除原因不能超过 2000 个字符")
	}
	if existing, existingErr := s.repo.GetPendingCustomerDeleteRequest(customerID); existingErr == nil {
		return existing, nil
	} else if !errors.Is(existingErr, sql.ErrNoRows) {
		return nil, existingErr
	}
	request, err := s.repo.CreateCustomerDeleteRequest(customerID, userID, reason)
	if err != nil {
		return nil, err
	}
	s.notifyCustomerDeleteRequested(customer, request)
	return request, nil
}

func (s *TradeService) DecideCustomerDeleteRequest(userID, requestID int64, input *model.TradeCustomerDeleteDecisionInput) (*model.TradeCustomerDeleteRequest, error) {
	admin, err := s.isAdmin(userID)
	if err != nil {
		return nil, err
	}
	if !admin {
		return nil, fmt.Errorf("仅管理员可以审批客户删除申请")
	}
	if input == nil {
		return nil, fmt.Errorf("审批内容不能为空")
	}
	decision := strings.ToLower(strings.TrimSpace(input.Decision))
	if decision != "approve" && decision != "reject" {
		return nil, fmt.Errorf("审批决定仅支持 approve/reject")
	}
	comment := strings.TrimSpace(input.Comment)
	if len(comment) > 2000 {
		return nil, fmt.Errorf("审批意见不能超过 2000 个字符")
	}
	request, err := s.repo.DecideCustomerDeleteRequest(requestID, userID, decision, comment)
	if err != nil {
		return nil, err
	}
	s.notifyCustomerDeleteDecision(request)
	return request, nil
}

const newlyCreatedCustomerSelfDeleteWindow = 24 * time.Hour

func canOwnerSelfDeleteNewCustomer(ownerID, userID, orderCount, creditCount int64, createdAt, now time.Time) bool {
	if ownerID <= 0 || ownerID != userID {
		return false
	}
	if orderCount > 0 || creditCount > 0 {
		return false
	}
	if now.Sub(createdAt) > newlyCreatedCustomerSelfDeleteWindow {
		return false
	}
	return true
}

func (s *TradeService) DeleteCustomer(userID, customerID int64) (*model.TradeCustomerDeleteRequest, error) {
	admin, err := s.isAdmin(userID)
	if err != nil {
		return nil, err
	}
	if !admin {
		access, accErr := s.loadTradeUserAccess(userID)
		if accErr != nil {
			return nil, accErr
		}
		if !access.profile.CanCreateCustomers {
			return nil, fmt.Errorf("当前岗位没有维护客户资料的权限")
		}
		return s.repo.DeleteNewlyCreatedCustomerByOwner(customerID, userID, newlyCreatedCustomerSelfDeleteWindow)
	}
	if _, err := s.repo.GetCustomer(customerID, userID, true); err != nil {
		return nil, err
	}
	request, err := s.repo.AdminDeleteCustomer(customerID, userID)
	if err != nil {
		return nil, err
	}
	if request.RequestedBy != nil && *request.RequestedBy != userID {
		s.notifyCustomerDeleteDecision(request)
	}
	return request, nil
}

func (s *TradeService) notifyCustomerDeleteRequested(customer *model.TradeCustomer, request *model.TradeCustomerDeleteRequest) {
	if customer == nil || request == nil || s.automationRepo == nil || s.userRepo == nil {
		return
	}
	adminIDs, err := s.userRepo.ListAdminIDs()
	if err != nil || len(adminIDs) == 0 {
		return
	}
	metadata, _ := json.Marshal(map[string]any{
		"request_id": request.ID, "customer_id": customer.ID, "customer_code": customer.CustomerCode,
	})
	entityID := request.ID
	createdFor, err := s.automationRepo.CreateNotifications(adminIDs, model.UserNotification{
		NotificationType: "trade_customer_delete", Title: "客户删除申请：" + customer.Name,
		Content: request.RequesterName + " 申请删除客户 " + customer.CustomerCode + "，请进入外贸客户列表审批。",
		LinkURL: "/trade", EntityType: "trade_customer_delete_request", EntityID: &entityID, Metadata: metadata,
	})
	if err == nil && len(createdFor) > 0 && s.notificationHook != nil {
		go s.notificationHook(createdFor)
	}
}

func (s *TradeService) notifyCustomerDeleteDecision(request *model.TradeCustomerDeleteRequest) {
	if request == nil || request.RequestedBy == nil || s.automationRepo == nil {
		return
	}
	statusLabel := "已拒绝"
	if request.Status == "approved" {
		statusLabel = "已同意"
	}
	metadata, _ := json.Marshal(map[string]any{
		"request_id": request.ID, "customer_id": request.CustomerID, "status": request.Status,
	})
	entityID := request.ID
	createdFor, err := s.automationRepo.CreateNotifications([]int64{*request.RequestedBy}, model.UserNotification{
		NotificationType: "trade_customer_delete", Title: "客户删除申请" + statusLabel,
		Content: fmt.Sprintf("客户 %s（%s）的删除申请%s。", request.CustomerName, request.CustomerCode, statusLabel),
		LinkURL: "/trade", EntityType: "trade_customer_delete_request", EntityID: &entityID, Metadata: metadata,
	})
	if err == nil && len(createdFor) > 0 && s.notificationHook != nil {
		go s.notificationHook(createdFor)
	}
}

func (s *TradeService) getCustomer(userID, customerID int64) (*model.TradeCustomer, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanViewCustomers {
		return nil, sql.ErrNoRows
	}
	return s.repo.GetCustomer(customerID, userID, access.profile.CanViewAllOrders)
}

func (s *TradeService) ListOrders(userID int64, filter model.TradeOrderFilter) ([]model.TradeOrder, error) {
	if filter.Stage != "" && !validTradeStage(filter.Stage) {
		return nil, fmt.Errorf("无效的业务阶段")
	}
	month, err := normalizeSettlementMonth(filter.SettlementMonth)
	if err != nil {
		return nil, err
	}
	filter.SettlementMonth = month
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if filter.CustomerID > 0 {
		if !access.profile.CanViewCustomers {
			return []model.TradeOrder{}, nil
		}
		if !access.profile.CanViewAllOrders {
			if _, custErr := s.repo.GetCustomer(filter.CustomerID, userID, false); custErr != nil {
				return []model.TradeOrder{}, nil
			}
		}
	}
	filter.CanSearchSupplier = access.profile.CanViewSuppliers || access.profile.CanViewSupplierPricing
	orders, err := s.repo.ListOrdersScoped(userID, access.profile.CanViewAllOrders, tradeOrderScopeStages(access), filter)
	if err != nil {
		return nil, err
	}
	if len(orders) > 0 {
		orderIDs := make([]int64, len(orders))
		for index := range orders {
			orderIDs[index] = orders[index].ID
		}
		itemsByOrder, itemsErr := s.repo.ListOrderItemsByOrderIDs(orderIDs)
		if itemsErr != nil {
			return nil, itemsErr
		}
		allItemIDs := make([]int64, 0, len(orders)*2)
		for _, items := range itemsByOrder {
			for _, item := range items {
				allItemIDs = append(allItemIDs, item.ID)
			}
		}
		var itemImagesByItem map[int64][]model.TradeItemImage
		if len(allItemIDs) > 0 {
			if imagesMap, imgErr := s.itemImagesWithURLs(allItemIDs, false); imgErr == nil {
				itemImagesByItem = imagesMap
			}
		}
		photosByOrder, _ := s.repo.ListInspectionPhotosByOrderIDs(orderIDs)
		parcelOrderIDs, _ := s.repo.ListParcelOrderIDsByOrderIDs(orderIDs)
		for index := range orders {
			if parcelOrderIDs[orders[index].ID] {
				// Presence sentinel so ProfitCheck / ProfitSummary agree with GetOrder;
				// cleared right after redaction so list payloads never emit dummy parcels.
				orders[index].Parcels = []model.TradeParcel{{ParcelNo: 1}}
			}
			if items := itemsByOrder[orders[index].ID]; len(items) > 0 {
				if len(itemImagesByItem) > 0 {
					for itemIdx := range items {
						if imgs := itemImagesByItem[items[itemIdx].ID]; len(imgs) > 0 {
							items[itemIdx].Images = imgs
						}
					}
				}
				orders[index].Items = items
				orders[index].ItemCount = int64(len(items))
				orders[index].SKUPreview = buildTradeOrderSKUPreview(items)
				if orders[index].PricingMode == model.TradePricingModeOrdoroBundled || orders[index].PaymentFeeAmount > 0 {
					orders[index].TotalAmount = buildTradeProfitSummary(&orders[index], items).GrossPayment
				}
			}
			if photos := dedupeTradeInspectionPhotos(photosByOrder[orders[index].ID]); len(photos) > 0 {
				if s.uploadSvc != nil {
					for pIdx := range photos {
						photos[pIdx].AttachmentURL, photos[pIdx].ThumbnailURL = s.uploadSvc.BuildFileAndThumbnailURLs(
							photos[pIdx].AttachmentID, photos[pIdx].ContentHash, 480,
						)
					}
				}
				orders[index].InspectionPhotos = photos
			}
		}
	}
	// One lookup for the whole page: the permission queries do not depend on
	// the row, only on the user and the stage.
	access.stageLookup = newTradeStageLookupFromAccess(s, userID, access)
	for index := range orders {
		s.enrichOrderPermissionsWith(access.stageLookup, userID, &orders[index])
		if err := s.redactTradeOrder(userID, &orders[index], access); err != nil {
			return nil, err
		}
		orders[index].Parcels = nil
	}
	return orders, nil
}

func buildTradeOrderSKUPreview(items []model.TradeOrderItem) string {
	limit := len(items)
	if limit > 4 {
		limit = 4
	}
	codes := make([]string, 0, limit)
	for i := 0; i < limit; i++ {
		code := strings.TrimSpace(items[i].SKU)
		if code == "" {
			code = items[i].ProductName
		}
		codes = append(codes, code)
	}
	return strings.Join(codes, " · ")
}

func (s *TradeService) GetOrder(userID, orderID int64) (*model.TradeOrder, error) {
	var (
		order     *model.TradeOrder
		orderErr  error
		access    *tradeUserAccess
		accessErr error
		headerWG  sync.WaitGroup
	)
	headerWG.Add(2)
	go func() {
		defer headerWG.Done()
		order, orderErr = s.repo.GetOrderDetailHeader(orderID)
	}()
	go func() {
		defer headerWG.Done()
		access, accessErr = s.loadTradeUserAccess(userID)
	}()
	headerWG.Wait()
	if orderErr != nil {
		return nil, orderErr
	}
	if accessErr != nil {
		return nil, accessErr
	}
	if !s.canViewTradeOrder(userID, order, access) {
		return nil, sql.ErrNoRows
	}

	var (
		items          []model.TradeOrderItem
		itemsErr       error
		itemImages     []model.TradeItemImage
		itemImgErr     error
		events         []model.TradeOrderStageEvent
		eventsErr      error
		customer       *model.TradeCustomer
		customerErr    error
		creditMap      map[int64][]model.TradeCustomerCreditBalance
		parcels        []model.TradeParcel
		parcelsErr     error
		supplierQuotes []model.TradeSupplierQuote
		supQuotesErr   error
		customerQuotes []model.TradeCustomerQuoteRound
		custQuotesErr  error
		proofs         []model.TradePaymentProof
		proofsErr      error
		photos         []model.TradeInspectionPhoto
		photosErr      error
		groups         []model.TradePackingGroup
		groupsErr      error
		followups      []model.TradeQuoteFollowup
		followupsErr   error
		allPositions   []model.TradePosition
		allPosLoaded   bool
	)

	// Bound concurrent DB queries per GetOrder request so detail latency drops
	// from ~20+ sequential RTTs to ~2-3 parallel RTTs without starving the pool.
	sem := make(chan struct{}, 6)
	var wg sync.WaitGroup
	run := func(fn func()) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			fn()
		}()
	}

	run(func() { items, itemsErr = s.repo.ListOrderItems(orderID) })
	run(func() { itemImages, itemImgErr = s.repo.ListItemImagesByOrder(orderID, false) })
	run(func() { events, eventsErr = s.repo.ListOrderEvents(orderID) })
	run(func() { customer, customerErr = s.repo.GetCustomerIncludingDeleted(order.CustomerID, userID, true) })
	if order.CustomerID > 0 {
		customerID := order.CustomerID
		run(func() {
			if balances, err := s.repo.ListCustomerCreditBalances([]int64{customerID}); err == nil {
				creditMap = balances
			}
		})
	}
	run(func() { parcels, parcelsErr = s.repo.ListParcels(orderID) })
	run(func() { supplierQuotes, supQuotesErr = s.repo.ListSupplierQuotes(orderID) })
	run(func() { customerQuotes, custQuotesErr = s.repo.ListCustomerQuoteRounds(orderID) })
	run(func() { proofs, proofsErr = s.repo.ListPaymentProofs(orderID) })
	run(func() { photos, photosErr = s.repo.ListInspectionPhotos(orderID) })
	run(func() { groups, groupsErr = s.repo.ListPackingGroups(orderID) })
	run(func() { followups, followupsErr = s.repo.ListQuoteFollowups(orderID) })
	if order.Stage != model.TradeStageCancelled {
		run(func() {
			if positions, err := s.repo.ListPositions(); err == nil {
				allPositions = positions
				allPosLoaded = true
			}
		})
	}
	wg.Wait()

	for _, err := range []error{
		itemsErr, eventsErr, customerErr, itemImgErr, parcelsErr,
		supQuotesErr, custQuotesErr, proofsErr, photosErr, groupsErr, followupsErr,
	} {
		if err != nil {
			return nil, err
		}
	}

	if customer != nil && len(creditMap) > 0 {
		customer.CreditBalances = creditMap[customer.ID]
	}
	if len(itemImages) > 0 && len(items) > 0 {
		byItem := make(map[int64][]model.TradeItemImage, len(items))
		for _, image := range itemImages {
			if s.uploadSvc != nil {
				image.URL, image.ThumbnailURL = s.uploadSvc.BuildFileAndThumbnailURLs(
					image.AttachmentID, image.ContentHash, 480,
				)
			}
			byItem[image.OrderItemID] = append(byItem[image.OrderItemID], image)
		}
		for index := range items {
			items[index].Images = dedupeTradeItemImages(byItem[items[index].ID])
		}
	}

	order.Items = items
	order.ItemCount = int64(len(items))
	order.SKUPreview = buildTradeOrderSKUPreview(items)
	order.Events = events
	order.Customer = customer
	// Parcels decide whether recorded shipping counts as a cost.
	order.Parcels = parcels
	order.ProfitSummary = buildTradeProfitSummary(order, items)
	if order.PricingMode == model.TradePricingModeOrdoroBundled || order.PaymentFeeAmount > 0 {
		order.TotalAmount = order.ProfitSummary.GrossPayment
	}
	order.SupplierQuotes = supplierQuotes
	order.SupplierQuoteCount = len(supplierQuotes)

	proofsByQuote := make(map[int64][]model.TradePaymentProof, len(proofs))
	for index := range proofs {
		if s.uploadSvc != nil {
			proofs[index].AttachmentURL, proofs[index].ThumbnailURL = s.uploadSvc.BuildFileAndThumbnailURLs(
				proofs[index].AttachmentID, proofs[index].ContentHash, 480,
			)
		}
		proofsByQuote[proofs[index].QuoteID] = append(proofsByQuote[proofs[index].QuoteID], proofs[index])
	}
	for index := range customerQuotes {
		if attachmentID := customerQuotes[index].PIBankDetailsImageAttachmentID; attachmentID != nil && s.uploadSvc != nil {
			if customerQuotes[index].PIBankDetailsImageContentHash != "" {
				customerQuotes[index].PIBankDetailsImageURL = s.uploadSvc.BuildFileAccessURL(
					*attachmentID, customerQuotes[index].PIBankDetailsImageContentHash,
				)
			} else {
				customerQuotes[index].PIBankDetailsImageURL, _ = s.uploadSvc.GetFileURL(*attachmentID)
			}
		}
		customerQuotes[index].PaymentProofs = proofsByQuote[customerQuotes[index].ID]
	}
	order.CustomerQuotes = customerQuotes
	order.CustomerQuoteCount = len(customerQuotes)

	photos = dedupeTradeInspectionPhotos(photos)
	for index := range photos {
		if s.uploadSvc != nil {
			photos[index].AttachmentURL, photos[index].ThumbnailURL = s.uploadSvc.BuildFileAndThumbnailURLs(
				photos[index].AttachmentID, photos[index].ContentHash, 480,
			)
		}
	}
	order.InspectionPhotos = photos
	order.PackingGroups = groups
	order.Followups = followups

	lookup := newTradeStageLookupFromAccess(s, userID, access)
	if allPosLoaded {
		lookup.seedPositions(allPositions)
	}
	access.stageLookup = lookup
	s.enrichOrderPermissionsWith(lookup, userID, order)
	if err := s.redactTradeOrder(userID, order, access); err != nil {
		return nil, err
	}
	return order, nil
}

// CompleteAIImport removes the temporary completeness blocker after an
// operator has manually checked the imported order and filled the remaining
// fields in the order.
func (s *TradeService) CompleteAIImport(userID, orderID int64) (*model.TradeOrder, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	order, err := s.repo.GetOrder(orderID, userID, access.profile.CanViewAllOrders)
	if err != nil {
		return nil, err
	}
	if !s.canViewTradeOrder(userID, order, access) {
		return nil, sql.ErrNoRows
	}
	if order.Source != "ai_import" {
		return nil, fmt.Errorf("该业务单不是 AI 导入订单")
	}
	if order.DataStatus == "importing" {
		return nil, fmt.Errorf("AI 导入仍在处理中，请等待完成或重新提交原导入任务")
	}
	if !access.profile.IsAdmin && !access.profile.IsManager && order.OwnerID != userID {
		return nil, fmt.Errorf("只有订单负责人、业务经理或管理员可以确认 AI 导入资料")
	}
	if err := s.repo.CompleteAIImport(orderID); err != nil {
		return nil, err
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

func (s *TradeService) UpdateProfitSettings(userID, orderID int64, request *model.UpdateTradeProfitSettingsRequest) (*model.TradeOrder, error) {
	if request == nil {
		return nil, fmt.Errorf("利润设置不能为空")
	}
	if request.AdditionalCostAmount < 0 {
		return nil, fmt.Errorf("附加成本不能小于零")
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanViewAllOrders {
		return nil, fmt.Errorf("仅管理员或业务负责人可以维护订单利润")
	}
	if _, err := s.repo.GetOrder(orderID, userID, true); err != nil {
		return nil, err
	}
	items, err := s.repo.ListOrderItems(orderID)
	if err != nil {
		return nil, err
	}
	itemsByID := make(map[int64]*model.TradeOrderItem, len(items))
	for index := range items {
		itemsByID[items[index].ID] = &items[index]
	}
	for _, input := range request.ItemRates {
		item := itemsByID[input.OrderItemID]
		if item == nil {
			return nil, fmt.Errorf("产品不属于当前业务单")
		}
		if input.Rate < 0 {
			return nil, fmt.Errorf("成本换算率不能小于零")
		}
		if strings.TrimSpace(input.Currency) != "" {
			currency, err := normalizeTradePurchaseCurrency(input.Currency)
			if err != nil {
				return nil, fmt.Errorf("第 %d 行%w", item.LineNo, err)
			}
			item.PurchaseCurrency = currency
		}
		if item.WorkflowData == nil {
			item.WorkflowData = map[string]any{}
		}
		if input.Rate == 0 {
			delete(item.WorkflowData, "cost_exchange_rate")
		} else {
			item.WorkflowData["cost_exchange_rate"] = input.Rate
		}
		if err := s.repo.SaveOrderItem(item); err != nil {
			return nil, err
		}
	}
	if err := s.repo.UpdateOrderProfitSettings(orderID, request.AdditionalCostAmount, request.AdditionalCostNotes); err != nil {
		return nil, err
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

func (s *TradeService) DeleteOrder(userID, orderID int64) error {
	admin, err := s.isAdmin(userID)
	if err != nil {
		return err
	}
	if !admin {
		return fmt.Errorf("仅管理员可以删除业务订单")
	}
	if _, err := s.repo.GetOrder(orderID, userID, true); err != nil {
		return err
	}
	if err := s.repo.SoftDeleteOrder(orderID, userID); err != nil {
		return err
	}
	s.notifyOrderUpdated(orderID)
	return nil
}

// resolveTradeOrderOwner determines the owner of a newly created or imported
// order. It ALWAYS defaults to the current effective operator (userID, which
// respects X-Act-As-User-Id impersonation) instead of silently inheriting
// customer.OwnerID, and honors an explicit requestedOwnerID only when the
// operator is allowed to assign orders across users (admin/manager).
func resolveTradeOrderOwner(
	userID int64,
	canAssignAnyOwner bool,
	requestedOwnerID int64,
	lookupUser func(int64) (*model.User, error),
) (int64, string, error) {
	targetID := userID
	explicit := false
	if canAssignAnyOwner && requestedOwnerID > 0 && requestedOwnerID != userID {
		targetID = requestedOwnerID
		explicit = true
	}
	if lookupUser == nil || targetID <= 0 {
		return targetID, "", nil
	}
	targetUser, err := lookupUser(targetID)
	if err != nil || targetUser == nil || targetUser.Status != 1 {
		if explicit {
			return 0, "", fmt.Errorf("指定的负责业务员不存在或已停用")
		}
		return targetID, "", nil
	}
	return targetUser.ID, targetUser.Username, nil
}

func (s *TradeService) CreateOrder(userID int64, request *model.CreateTradeOrderRequest) (*model.TradeOrder, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanCreateOrders {
		return nil, fmt.Errorf("当前岗位没有创建客户询价的权限")
	}
	if request == nil || request.CustomerID <= 0 {
		return nil, fmt.Errorf("请选择客户")
	}
	if len(request.Items) == 0 {
		return nil, fmt.Errorf("至少添加一个产品")
	}
	customer, err := s.getCustomer(userID, request.CustomerID)
	if err != nil {
		return nil, fmt.Errorf("客户不存在或无权访问")
	}
	if strings.TrimSpace(request.Title) == "" && !request.Confirmed {
		request.Title = fmt.Sprintf("%s %s 客户报价", firstNonEmptyTrade(customer.Name, customer.CompanyName), time.Now().Format("2006-01-02"))
	}
	isAIImport := strings.TrimSpace(request.AIImportID) != ""
	dealt := request.Confirmed || isAIImport
	dealDate, err := parseTradeDate(request.DealDate)
	if err != nil {
		return nil, fmt.Errorf("成交日期格式无效")
	}
	if dealDate == nil && dealt {
		today := time.Now()
		dealDate = &today
	}
	settlementMonth, err := s.resolveSettlementMonth(request.SettlementMonth, dealDate, time.Now())
	if err != nil {
		return nil, err
	}
	if request.Confirmed {
		if err := validateConfirmedTradeOrder(request); err != nil {
			return nil, err
		}
		if strings.TrimSpace(request.Title) == "" {
			request.Title = fmt.Sprintf("%s %s 成交订单", firstNonEmptyTrade(customer.Name, customer.CompanyName), dealDate.Format("2006-01-02"))
		}
	}
	quoteDeadline, err := parseTradeDate(request.QuoteDeadline)
	if err != nil {
		return nil, fmt.Errorf("报价截止日期格式无效")
	}
	priority := strings.ToLower(strings.TrimSpace(request.Priority))
	if priority == "" {
		priority = "normal"
	}
	if priority != "low" && priority != "normal" && priority != "high" && priority != "urgent" {
		return nil, fmt.Errorf("无效的优先级")
	}
	items, extraImages, err := s.prepareOrderItemsWithCallableQuotes(userID, access, request.Items)
	if err != nil {
		return nil, err
	}
	if err := s.validateRequestedItemImages(userID, request.Items); err != nil {
		return nil, err
	}
	currency := strings.ToUpper(strings.TrimSpace(request.Currency))
	if currency == "" {
		currency = "USD"
	}
	paymentMethod := strings.TrimSpace(request.PaymentMethod)
	if paymentMethod == "" {
		paymentMethod = strings.TrimSpace(request.PaymentTerms)
	}
	destination := mergeTradeDestination(request.DestinationCountry, request.DestinationPort)
	pricingMode := strings.TrimSpace(request.PricingMode)
	if pricingMode != model.TradePricingModeOrdoroBundled {
		pricingMode = model.TradePricingModeItemized
	}
	deliveryScope := model.NormalizeTradeDeliveryScope(strings.TrimSpace(request.DeliveryScope))
	var lookupUser func(int64) (*model.User, error)
	if s.userRepo != nil {
		lookupUser = s.userRepo.GetByID
	}
	orderOwnerID, orderOwnerName, err := resolveTradeOrderOwner(
		userID,
		access.profile.CanViewAllOrders,
		request.OwnerID,
		lookupUser,
	)
	if err != nil {
		return nil, err
	}
	order := &model.TradeOrder{
		CustomerID: customer.ID, CustomerName: cleanTradePartyText(customer.Name), CustomerCompany: normalizeTradeDistinctCompany(customer.Name, customer.CompanyName),
		OwnerID: orderOwnerID, OwnerName: orderOwnerName, Title: strings.TrimSpace(request.Title),
		Priority: priority, InquiryDate: time.Now(), QuoteDeadline: quoteDeadline,
		Currency: currency, Incoterm: "", DestinationCountry: destination,
		DestinationPort: "", PaymentTerms: paymentMethod, PaymentMethod: paymentMethod,
		PricingMode: pricingMode, OrdoroGrossAmount: nonNegativeTradeValue(request.OrdoroGrossAmount),
		DeliveryScope: deliveryScope,
		ChannelID: customer.ChannelID, Notes: strings.TrimSpace(request.Notes),
		Source: "manual", DataStatus: "ready",
		DealDate: dealDate, SettlementMonth: settlementMonth,
		ShippingAddress: strings.TrimSpace(request.ShippingAddress),
	}
	if key := strings.TrimSpace(request.ImportKey); key != "" {
		order.Source = "excel_import"
		if ordoroNo, ok := strings.CutPrefix(key, ordoroImportPrefix); ok {
			order.Source = "ordoro"
			order.OrdoroOrderNumber = strings.TrimSpace(ordoroNo)
			uid := userID
			order.OrdoroAccountUserID = &uid
		} else if strings.HasPrefix(key, aiSheetImportPrefix) {
			order.Source = "ai_import"
		}
		order.ImportKey = key
	}
	if isAIImport {
		order.Source = "ai_import"
		order.DataStatus = "importing"
		order.AIImportID = strings.TrimSpace(request.AIImportID)
		order.AISourceText = strings.TrimSpace(request.AISourceText)
		order.AIMissingFields = append([]string(nil), request.AIMissingFields...)
		order.AIImportModel = strings.TrimSpace(request.AIImportModel)
	}
	if err := s.repo.CreateOrder(order, items, userID); err != nil {
		return nil, err
	}
	if err := s.attachRequestedItemImagesWithExtra(userID, order.ID, items, request.Items, extraImages); err != nil {
		return nil, err
	}
	if request.Confirmed && !isAIImport {
		withCost := access.profile.CanViewAllOrders || access.profile.CanManageSuppliers
		return s.finishConfirmedOrder(userID, order, request, withCost)
	}
	for _, it := range items {
		if it.QuotedPrice > 0 {
			_ = s.repo.RecalculateOrderTotal(order.ID)
			break
		}
	}
	// Imported records notify nobody, like imported deal orders.
	quiet := isAIImport || order.ImportKey != ""
	if request.SubmitToSourcing && !quiet && s.Modules().Quotation {
		if advErr := s.repo.AdvanceOrder(order.ID, userID, true, model.TradeStageInquiry, model.TradeStageSupplierQuote, "业务员创建客户报价并提交采购询价"); advErr == nil {
			order.Stage = model.TradeStageSupplierQuote
		}
	}
	if order.ChannelID != nil && !quiet {
		stageName := tradeStageLabelForOrder(order, order.Stage)
		_, _ = s.channelSvc.CreateMessage(userID, *order.ChannelID, ChannelMessageInput{
			Content:      fmt.Sprintf("已创建客户报价单 %s：%s。当前阶段：%s。", order.OrderNo, order.Title, stageName),
			InternalOnly: true,
		})
	}
	if !quiet {
		if order.Stage == model.TradeStageSupplierQuote {
			s.notifyStageAssigneesWithContext(order, model.TradeStageSupplierQuote, "新的客户报价待采购录入采购价", tradeStageNotifyOptions{
				ActorID:   userID,
				FromStage: model.TradeStageInquiry,
				Action:    "create",
			})
		} else {
			s.notifyStageAssigneesWithContext(order, model.TradeStageInquiry, "新的客户询价待处理", tradeStageNotifyOptions{
				ActorID: userID,
				Action:  "create",
			})
		}
	}
	s.notifyOrderUpdated(order.ID)
	return s.GetOrder(userID, order.ID)
}

func (s *TradeService) AddOrderItems(userID, orderID int64, request *model.AddTradeOrderItemsRequest) (*model.TradeOrder, error) {
	if request == nil || len(request.Items) == 0 {
		return nil, fmt.Errorf("请至少添加一个产品")
	}
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, sql.ErrNoRows
	}
	userAccess, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !s.canViewTradeOrder(userID, order, userAccess) {
		return nil, sql.ErrNoRows
	}
	orderAccess, err := s.orderAccessForUser(userID, order, userAccess)
	if err != nil {
		return nil, err
	}
	if !orderAccess.CanAddItems {
		return nil, fmt.Errorf("当前阶段不能直接新增产品，请先将流程退回报价环节或联系业务负责人")
	}
	items, extraImages, err := s.prepareOrderItemsWithCallableQuotes(userID, userAccess, request.Items)
	if err != nil {
		return nil, err
	}
	if err := s.validateRequestedItemImages(userID, request.Items); err != nil {
		return nil, err
	}
	if err := s.repo.AddOrderItems(orderID, items); err != nil {
		return nil, err
	}
	if err := s.attachRequestedItemImagesWithExtra(userID, orderID, items, request.Items, extraImages); err != nil {
		return nil, err
	}
	_ = s.repo.RecalculateOrderTotal(orderID)
	if order.ChannelID != nil {
		_, _ = s.channelSvc.CreateMessage(userID, *order.ChannelID, ChannelMessageInput{
			Content:      fmt.Sprintf("业务单 %s 新增 %d 个产品。", order.OrderNo, len(items)),
			InternalOnly: true,
		})
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

func (s *TradeService) DeleteOrderItem(userID, orderID, itemID int64) (*model.TradeOrder, error) {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, sql.ErrNoRows
	}
	userAccess, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !s.canViewTradeOrder(userID, order, userAccess) {
		return nil, sql.ErrNoRows
	}
	orderAccess, err := s.orderAccessForUser(userID, order, userAccess)
	if err != nil {
		return nil, err
	}
	if !orderAccess.CanAddItems {
		return nil, fmt.Errorf("当前阶段不能删除产品，请先将流程退回询价或报价环节")
	}
	var customerQuotes []model.TradeCustomerQuoteRound
	if order.Stage == model.TradeStageQuotation {
		quotes, quoteErr := s.repo.ListCustomerQuoteRounds(orderID)
		if quoteErr != nil {
			return nil, quoteErr
		}
		customerQuotes = quotes
	}
	if err := validateTradeOrderItemDeletion(order.Stage, customerQuotes); err != nil {
		return nil, err
	}
	item, err := s.repo.GetOrderItem(orderID, itemID)
	if err != nil {
		return nil, sql.ErrNoRows
	}
	if err := s.repo.DeleteOrderItem(orderID, itemID); err != nil {
		if errors.Is(err, repo.ErrLastTradeOrderItem) {
			return nil, fmt.Errorf("订单至少需要保留一个产品，不能删除最后一项")
		}
		return nil, err
	}
	if order.ChannelID != nil {
		_, _ = s.channelSvc.CreateMessage(userID, *order.ChannelID, ChannelMessageInput{
			Content:      fmt.Sprintf("业务单 %s 删除产品：%s。", order.OrderNo, firstNonEmptyTrade(item.SKU, item.ProductName)),
			InternalOnly: true,
		})
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

func validateTradeOrderItemDeletion(stage string, quotes []model.TradeCustomerQuoteRound) error {
	if stage != model.TradeStageInquiry && stage != model.TradeStageSupplierQuote && stage != model.TradeStageQuotation {
		return fmt.Errorf("只有询价、供应商询价和对客报价阶段可以删除产品")
	}
	for _, quote := range quotes {
		if quote.Status == "accepted" {
			return fmt.Errorf("客户已经接受报价，不能删除产品；请先退回并作废已接受的报价")
		}
	}
	return nil
}

func (s *TradeService) UpdateStageData(userID, orderID int64, request *model.UpdateTradeStageDataRequest) (*model.TradeOrder, error) {
	if request == nil {
		return nil, fmt.Errorf("环节数据不能为空")
	}
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	canOperate, position, err := s.canOperateStage(userID, order)
	if err != nil {
		return nil, err
	}
	if !canOperate {
		positionName := "当前环节负责人"
		if position != nil {
			positionName = position.Name
		}
		return nil, fmt.Errorf("当前阶段由%s处理，您不能修改本环节数据", positionName)
	}
	if order.Stage == model.TradeStageSupplierQuote || order.Stage == model.TradeStageQuotation {
		return nil, fmt.Errorf("当前环节请使用供应商报价或对客报价功能维护数据")
	}
	if order.Stage == model.TradeStageCompleted || order.Stage == model.TradeStageCancelled {
		return nil, fmt.Errorf("已结束业务单不能继续修改环节数据")
	}

	if order.Stage == model.TradeStageForwarder {
		return nil, fmt.Errorf("请使用发往货代面板保存国内发运资料")
	}
	if order.Stage == model.TradeStageShipment {
		if request.Shipment == nil {
			return nil, fmt.Errorf("请填写发货跟踪数据")
		}
		shipment := &model.TradeShipment{
			OrderID: orderID, BookingNo: strings.TrimSpace(request.Shipment.BookingNo),
			Carrier: strings.TrimSpace(request.Shipment.Carrier), VesselFlight: strings.TrimSpace(request.Shipment.VesselFlight),
			BLNo: strings.TrimSpace(request.Shipment.BLNo), ShippingStatus: normalizeTradeShippingStatus(request.Shipment.ShippingStatus),
			ActualFreightCurrency:  strings.ToUpper(strings.TrimSpace(request.Shipment.ActualFreightCurrency)),
			ActualFreightAmount:    nonNegativeTradeValue(request.Shipment.ActualFreightAmount),
			ActualFreightToCNYRate: nonNegativeTradeValue(request.Shipment.ActualFreightToCNYRate),
			ActualFreightNotes:     strings.TrimSpace(request.Shipment.ActualFreightNotes),
			ActualFreightConfirmed: request.Shipment.ActualFreightConfirmed || request.Shipment.ActualFreightAmount > 0,
			Notes:                  strings.TrimSpace(request.Shipment.Notes),
		}
		if shipment.ActualFreightCurrency == "" {
			shipment.ActualFreightCurrency = "CNY"
		}
		if strings.EqualFold(shipment.ActualFreightCurrency, "CNY") {
			shipment.ActualFreightToCNYRate = 1
		}
		if order.FreightMode == "customer_forwarder" && order.PricingMode != model.TradePricingModeOrdoroBundled {
			shipment.ActualFreightAmount = 0
			shipment.ActualFreightToCNYRate = 1
			shipment.ActualFreightNotes = "客户自有货代，无我方运费"
			shipment.ActualFreightConfirmed = true
		} else if shipment.ActualFreightAmount > 0 && shipment.ActualFreightToCNYRate <= 0 {
			return nil, fmt.Errorf("实际运费为外币时必须填写兑人民币汇率")
		}
		shipment.ETD, err = parseTradeDate(request.Shipment.ETD)
		if err != nil {
			return nil, fmt.Errorf("ETD 日期格式无效")
		}
		shipment.ETA, err = parseTradeDate(request.Shipment.ETA)
		if err != nil {
			return nil, fmt.Errorf("ETA 日期格式无效")
		}
		if err := s.repo.UpsertShipment(shipment); err != nil {
			return nil, err
		}
	} else {
		if len(request.Items) == 0 {
			return nil, fmt.Errorf("请填写至少一项产品的环节数据")
		}
		seen := make(map[int64]struct{}, len(request.Items))
		for _, input := range request.Items {
			if input.OrderItemID <= 0 {
				return nil, fmt.Errorf("产品编号无效")
			}
			if _, exists := seen[input.OrderItemID]; exists {
				return nil, fmt.Errorf("同一产品不能重复提交")
			}
			seen[input.OrderItemID] = struct{}{}
			item, itemErr := s.repo.GetOrderItem(orderID, input.OrderItemID)
			if itemErr != nil {
				return nil, fmt.Errorf("产品不存在或不属于当前业务单")
			}
			if err := applyTradeStageItemUpdate(order.Stage, item, &input); err != nil {
				return nil, fmt.Errorf("第 %d 行：%w", item.LineNo, err)
			}
			if err := s.repo.SaveOrderItem(item); err != nil {
				return nil, err
			}
		}
	}
	if err := s.repo.RecalculateOrderTotal(orderID); err != nil {
		return nil, err
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

func applyTradeStageItemUpdate(stage string, item *model.TradeOrderItem, input *model.UpdateTradeStageItemRequest) error {
	if item == nil || input == nil {
		return fmt.Errorf("产品数据不能为空")
	}
	if item.WorkflowData == nil {
		item.WorkflowData = map[string]any{}
	}
	switch stage {
	case model.TradeStageInquiry:
		sku, productName, err := normalizeTradeItemIdentity(input.SKU, input.ProductName)
		if err != nil {
			return err
		}
		if input.Quantity <= 0 {
			return fmt.Errorf("数量必须大于零")
		}
		item.SKU = sku
		item.ProductName = productName
		item.Description = strings.TrimSpace(input.Description)
		item.Specification = strings.TrimSpace(input.Specification)
		item.Quantity = input.Quantity
		item.Unit = firstNonEmptyTrade(strings.TrimSpace(input.Unit), "件")
		item.TargetPrice = nonNegativeTradeValue(input.TargetPrice)
		inquiryStatus := firstNonEmptyTrade(strings.TrimSpace(input.Status), "待询价")
		setTradeWorkflowValue(item, "inquiry_status", inquiryStatus)
		item.Status = inquiryStatus
	case model.TradeStagePurchase:
		item.SupplierName = strings.TrimSpace(input.SupplierName)
		if input.SupplierWebsiteName != nil {
			item.SupplierWebsiteName = strings.TrimSpace(*input.SupplierWebsiteName)
		}
		if input.SupplierLink != nil {
			cleanLink, linkErr := sanitizeSupplierLink(*input.SupplierLink)
			if linkErr != nil {
				return linkErr
			}
			item.SupplierLink = cleanLink
		}
		if input.WeightKG != nil {
			item.WeightKG = nonNegativeTradeValue(*input.WeightKG)
		}
		currency, err := normalizeTradePurchaseCurrency(input.PurchaseCurrency)
		if err != nil {
			return err
		}
		item.PurchaseCurrency = currency
		item.PurchasePrice = nonNegativeTradeValue(input.PurchasePrice)
		copyTradeWorkflowFields(
			item.WorkflowData,
			input.WorkflowData,
			"purchase_status",
			"cost_exchange_rate",
			"purchased_qty",
			"supplier_carrier",
			"supplier_tracking_no",
			"purchase_order_no",
			"purchase_date",
			"expected_arrival_date",
			"purchase_note",
			"shortage_alert",
			"shortage_note",
		)
		reconcileTradePurchaseItemStatus(item, input.WorkflowData)
	case model.TradeStageReceiving:
		item.ReceivedQuantity = nonNegativeTradeValue(input.ReceivedQuantity)
		copyTradeWorkflowFields(item.WorkflowData, input.WorkflowData, "warehouse_location", "received_date", "receipt_status")
		// The status and the quantity follow each other, so either one is enough.
		expected := math.Max(0, item.Quantity-item.CancelledQuantity)
		switch status := tradeWorkflowString(item, "receipt_status"); {
		case status == "全部到货" && item.ReceivedQuantity < expected:
			item.ReceivedQuantity = expected
		case item.ReceivedQuantity >= expected && expected > 0 && (status == "" || status == "待到货" || status == "部分到货"):
			setTradeWorkflowValue(item, "receipt_status", "全部到货")
		case item.ReceivedQuantity > 0 && item.ReceivedQuantity < expected && (status == "" || status == "待到货"):
			setTradeWorkflowValue(item, "receipt_status", "部分到货")
		}
		item.Status = firstNonEmptyTrade(tradeWorkflowString(item, "receipt_status"), item.Status)
	case model.TradeStageInspection:
		item.AcceptedQuantity = nonNegativeTradeValue(input.AcceptedQuantity)
		copyTradeWorkflowFields(item.WorkflowData, input.WorkflowData, "sample_qty", "inspection_result", "inspection_issue", "inspector", "inspection_date")
		if tradeWorkflowString(item, "inspection_result") == "合格" {
			if expected := firstNonZeroTrade(item.ReceivedQuantity, math.Max(0, item.Quantity-item.CancelledQuantity)); item.AcceptedQuantity < expected {
				item.AcceptedQuantity = expected
			}
		}
		item.Status = firstNonEmptyTrade(tradeWorkflowString(item, "inspection_result"), item.Status)
	case model.TradeStagePacking:
		item.PackedQuantity = nonNegativeTradeValue(input.PackedQuantity)
		item.CartonCount = max(0, input.CartonCount)
		item.HSCode = strings.TrimSpace(input.HSCode)
		item.GrossWeight = nonNegativeTradeValue(input.GrossWeight)
		item.NetWeight = nonNegativeTradeValue(input.NetWeight)
		copyTradeWorkflowFields(item.WorkflowData, input.WorkflowData, "carton_no", "carton_size", "marks")
	default:
		return fmt.Errorf("当前环节没有可直接维护的产品数据")
	}
	return nil
}

func copyTradeWorkflowFields(target, source map[string]any, keys ...string) {
	if target == nil || source == nil {
		return
	}
	for _, key := range keys {
		value, exists := source[key]
		if !exists {
			continue
		}
		if text, ok := value.(string); ok {
			target[key] = strings.TrimSpace(text)
			continue
		}
		target[key] = value
	}
}

// Profit calculation lives in trade_profit.go (buildTradeProfitSummary).

func tradeStageAtOrAfter(stage, target string) bool {
	stageIndex, targetIndex := -1, -1
	for index, candidate := range tradeStageOrder {
		if candidate == stage {
			stageIndex = index
		}
		if candidate == target {
			targetIndex = index
		}
	}
	return stageIndex >= 0 && targetIndex >= 0 && stageIndex >= targetIndex
}

// normalizeTradePurchaseCurrency turns what people type into a currency code;
// purchases are paid in CNY, so an empty or RMB-like value is CNY.
func normalizeTradePurchaseCurrency(value string) (string, error) {
	cleaned := strings.ToUpper(strings.TrimSpace(value))
	switch cleaned {
	case "", "RMB", "CNY", "CNH", "人民币", "元", "¥", "￥", "RMB¥":
		return "CNY", nil
	case "美元", "美金", "$", "US$", "USD$":
		return "USD", nil
	case "欧元", "€":
		return "EUR", nil
	case "港币", "港元", "HK$":
		return "HKD", nil
	case "日元", "円":
		return "JPY", nil
	}
	if !tradeCurrencyCodePattern.MatchString(cleaned) {
		return "", fmt.Errorf("采购币种无效：%s（人民币请填 CNY）", strings.TrimSpace(value))
	}
	return cleaned, nil
}

// tradePurchaseCurrency: purchase costs are paid in CNY, so a cost entered
// without a currency is CNY. AI imports leave it empty when unknown.
func tradePurchaseCurrency(item *model.TradeOrderItem) string {
	currency := strings.ToUpper(strings.TrimSpace(item.PurchaseCurrency))
	if currency == "" && !isAIImportedTradeItem(item) {
		return "CNY"
	}
	return currency
}

// tradeProfitExchangeRate converts one unit of purchase currency into the
// order currency. A CNY cost always follows the order's CNY rate, so a stray
// manual rate cannot inflate it; other currencies need the manual rate.
func tradeProfitExchangeRate(orderCurrency string, quoteRateCNY float64, item *model.TradeOrderItem) float64 {
	if item == nil {
		return 1
	}
	purchaseCurrency := tradePurchaseCurrency(item)
	if purchaseCurrency == "" {
		return 0
	}
	if strings.EqualFold(purchaseCurrency, orderCurrency) {
		return 1
	}
	if purchaseCurrency == "CNY" {
		if quoteRateCNY > 0 {
			return 1 / quoteRateCNY
		}
		return 0
	}
	return tradeWorkflowFloat(item, "cost_exchange_rate")
}

func isAIImportedTradeItem(item *model.TradeOrderItem) bool {
	if item == nil || item.WorkflowData == nil {
		return false
	}
	value, ok := item.WorkflowData["ai_import"].(bool)
	return ok && value
}

func normalizeTradeShippingStatus(status string) string {
	switch strings.TrimSpace(status) {
	case "已发货", "到了", "已离港", "运输中", "已到港", "已签收":
		return "已发货"
	default:
		return "未发货"
	}
}

func (s *TradeService) AdvanceOrder(userID, orderID int64, request *model.AdvanceTradeOrderRequest) (*model.TradeOrder, error) {
	if request == nil {
		return nil, fmt.Errorf("流程推进参数不能为空")
	}
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	targetStage := strings.TrimSpace(request.ToStage)
	if !validTradeStage(targetStage) {
		return nil, fmt.Errorf("无效的目标阶段")
	}
	modules := tradeModulesForOrder(order, s.Modules())
	nextStage := ""
	if order.Stage != model.TradeStageCancelled {
		nextStage = nextEnabledTradeStage(order.Stage, modules)
	}
	prevStage := prevEnabledTradeStage(order.Stage, modules)
	isCancelled := targetStage == model.TradeStageCancelled
	restoreStage := confirmedOrderStartStage(modules)
	// Prevent cancel->restore workflow bypass: orders without a DealDate may only
	// restore back into an enabled quote stage, never directly into purchase/receiving.
	isRestore := order.Stage == model.TradeStageCancelled && modules.StageEnabled(targetStage) && (
		(order.DealDate != nil && targetStage == restoreStage) ||
			(order.DealDate == nil && isTradeQuoteStage(targetStage)))

	if isCancelled {
		if order.Stage == model.TradeStageCancelled {
			return nil, fmt.Errorf("该业务单已经是取消状态")
		}
		if order.Stage == model.TradeStageCompleted {
			return nil, fmt.Errorf("已完成订单不能直接取消，请先退回上一环节")
		}
		if order.OwnerID != userID {
			userAccess, accessErr := s.loadTradeUserAccess(userID)
			if accessErr != nil {
				return nil, accessErr
			}
			if !userAccess.profile.CanViewAllOrders {
				return nil, fmt.Errorf("只有业务单负责人、业务负责人或管理员可以取消业务单")
			}
		}
	} else if isRestore {
		if order.OwnerID != userID {
			userAccess, accessErr := s.loadTradeUserAccess(userID)
			if accessErr != nil {
				return nil, accessErr
			}
			if !userAccess.profile.CanViewAllOrders {
				return nil, fmt.Errorf("只有业务单负责人、业务负责人或管理员可以恢复已取消的业务单")
			}
		}
	} else {
		if order.Stage == model.TradeStageCompleted || order.Stage == model.TradeStageCancelled {
			if targetStage != prevStage {
				return nil, fmt.Errorf("当前业务单已经结束，只能退回上一阶段")
			}
		}
		canOperate, position, err := s.canOperateStage(userID, order)
		if err != nil {
			return nil, err
		}
		if !canOperate {
			positionName := "当前环节负责人"
			if position != nil {
				positionName = position.Name
			}
			return nil, fmt.Errorf("当前阶段由%s处理，您没有流转权限", positionName)
		}
	}
	isForward := targetStage != "" && targetStage == nextStage
	isBackward := targetStage != "" && targetStage == prevStage
	if !isCancelled && !isRestore && !isForward && !isBackward {
		return nil, fmt.Errorf("当前处于%s阶段，只能进入相邻的上一步或下一步", tradeStageLabelForOrder(order, order.Stage))
	}
	if isForward {
		blockers, blockerErr := s.loadTradeOrderAdvanceBlockers(order)
		if blockerErr != nil {
			return nil, blockerErr
		}
		if len(blockers) > 0 {
			return nil, fmt.Errorf("暂不能推进到%s：%s", tradeStageLabelForOrder(order, targetStage), strings.Join(blockers, "；"))
		}
	}
	rawNote := strings.TrimSpace(request.Note)
	note := rawNote
	if note == "" {
		switch {
		case isCancelled:
			note = "客户取消订单"
		case isRestore:
			note = fmt.Sprintf("从已取消恢复到%s", tradeStageLabelForOrder(order, targetStage))
		case isBackward:
			note = fmt.Sprintf("从%s退回到%s", tradeStageLabelForOrder(order, order.Stage), tradeStageLabelForOrder(order, targetStage))
		default:
			note = fmt.Sprintf("从%s推进到%s", tradeStageLabelForOrder(order, order.Stage), tradeStageLabelForOrder(order, targetStage))
		}
	}
	if err := s.repo.AdvanceOrder(orderID, userID, true, order.Stage, targetStage, note); err != nil {
		return nil, err
	}
	if isForward && order.Stage == model.TradeStagePurchase && order.ReworkRequired {
		if err := s.repo.ClearOrderRework(orderID); err != nil {
			return nil, err
		}
	}
	if isForward && order.DealDate == nil && tradeStageAtOrAfter(targetStage, model.TradeStagePurchase) {
		today := time.Now()
		if err := s.repo.MarkOrderDealt(orderID, today, s.Modules().SettlementMonthFor(today)); err != nil {
			return nil, err
		}
	}
	if order.ChannelID != nil {
		content := fmt.Sprintf("业务单 %s 已进入【%s】阶段。%s", order.OrderNo, tradeStageLabelForOrder(order, targetStage), note)
		_, _ = s.channelSvc.CreateMessage(userID, *order.ChannelID, ChannelMessageInput{
			Content: content, InternalOnly: true,
		})
	}
	actionKind := "advance"
	switch {
	case isBackward:
		actionKind = "return"
	case isRestore:
		actionKind = "restore"
	case isCancelled:
		actionKind = "cancel"
	}
	s.notifyStageAssigneesWithContext(order, targetStage, note, tradeStageNotifyOptions{
		ActorID:      userID,
		FromStage:    order.Stage,
		Action:       actionKind,
		ChangeDetail: rawNote,
	})
	s.notifyOrderUpdated(orderID)
	updated, loadErr := s.GetOrder(userID, orderID)
	if !errors.Is(loadErr, sql.ErrNoRows) {
		return updated, loadErr
	}
	updated, loadErr = s.repo.GetOrder(orderID, userID, true)
	if loadErr != nil {
		return nil, loadErr
	}
	return &model.TradeOrder{
		ID:           updated.ID,
		OrderNo:      updated.OrderNo,
		Title:        updated.OrderNo,
		Stage:        updated.Stage,
		CustomerName: "任务已交接",
		UpdatedAt:    updated.UpdatedAt,
		Access:       &model.TradeOrderAccess{ScopeLabel: "任务已交接"},
	}, nil
}

func (s *TradeService) ListSuppliers(userID int64, search string) ([]model.TradeSupplier, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanViewSuppliers {
		return []model.TradeSupplier{}, nil
	}
	return s.repo.ListSuppliers(search)
}

func (s *TradeService) CreateSupplier(userID int64, request *model.CreateTradeSupplierRequest) (*model.TradeSupplier, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanManageSuppliers {
		return nil, fmt.Errorf("当前岗位没有维护供应商的权限")
	}
	if request == nil || strings.TrimSpace(request.Name) == "" {
		return nil, fmt.Errorf("供应商名称不能为空")
	}
	currency := strings.ToUpper(strings.TrimSpace(request.DefaultCurrency))
	if currency == "" {
		currency = "CNY"
	}
	websiteName := strings.TrimSpace(request.WebsiteName)
	if utf8.RuneCountInString(websiteName) > 120 {
		return nil, fmt.Errorf("供应商网站名称不能超过 120 字")
	}
	supplier := &model.TradeSupplier{
		OwnerID: userID, Name: strings.TrimSpace(request.Name), CompanyName: strings.TrimSpace(request.CompanyName),
		ContactName: strings.TrimSpace(request.ContactName), Phone: strings.TrimSpace(request.Phone),
		Email: strings.TrimSpace(request.Email), WhatsApp: strings.TrimSpace(request.WhatsApp),
		Country: strings.TrimSpace(request.Country), DefaultCurrency: currency,
		WebsiteName:   websiteName,
		PaymentMethod: strings.TrimSpace(request.PaymentMethod), Notes: strings.TrimSpace(request.Notes), Status: "active",
	}
	if supplier.CompanyName == "" {
		supplier.CompanyName = supplier.Name
	}
	if err := s.repo.CreateSupplier(userID, supplier); err != nil {
		return nil, err
	}
	if user, err := s.userRepo.GetByID(userID); err == nil && user != nil {
		supplier.OwnerName = model.FormatTradeDisplayName(user.Username, "")
	}
	return supplier, nil
}

func (s *TradeService) UpdateSupplier(userID, supplierID int64, request *model.CreateTradeSupplierRequest) (*model.TradeSupplier, error) {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanManageSuppliers {
		return nil, fmt.Errorf("当前岗位没有维护供应商的权限")
	}
	if supplierID <= 0 {
		return nil, fmt.Errorf("供应商编号无效")
	}
	if request == nil || strings.TrimSpace(request.Name) == "" {
		return nil, fmt.Errorf("供应商名称不能为空")
	}

	supplier, err := s.repo.GetSupplier(supplierID)
	if err != nil {
		return nil, err
	}
	currency := strings.ToUpper(strings.TrimSpace(request.DefaultCurrency))
	if currency == "" {
		currency = firstNonEmptyTrade(strings.ToUpper(strings.TrimSpace(supplier.DefaultCurrency)), "CNY")
	}
	supplier.Name = strings.TrimSpace(request.Name)
	supplier.CompanyName = strings.TrimSpace(request.CompanyName)
	if supplier.CompanyName == "" {
		supplier.CompanyName = supplier.Name
	}
	supplier.ContactName = strings.TrimSpace(request.ContactName)
	supplier.Phone = strings.TrimSpace(request.Phone)
	supplier.Email = strings.TrimSpace(request.Email)
	supplier.WhatsApp = strings.TrimSpace(request.WhatsApp)
	websiteName := strings.TrimSpace(request.WebsiteName)
	if utf8.RuneCountInString(websiteName) > 120 {
		return nil, fmt.Errorf("供应商网站名称不能超过 120 字")
	}
	supplier.Country = strings.TrimSpace(request.Country)
	supplier.DefaultCurrency = currency
	supplier.WebsiteName = websiteName
	supplier.PaymentMethod = strings.TrimSpace(request.PaymentMethod)
	supplier.Notes = strings.TrimSpace(request.Notes)
	if err := s.repo.UpdateSupplier(supplier); err != nil {
		return nil, err
	}
	return s.repo.GetSupplier(supplierID)
}

func (s *TradeService) DeleteSupplier(userID, supplierID int64) error {
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return err
	}
	if !access.profile.CanViewAllOrders {
		return fmt.Errorf("仅管理员或业务负责人可以删除供应商")
	}
	if supplierID <= 0 {
		return fmt.Errorf("供应商编号无效")
	}
	return s.repo.DeleteSupplier(supplierID)
}

func defaultTradeSupplierQuoteCurrency(supplier *model.TradeSupplier) string {
	if supplier == nil {
		return "CNY"
	}
	country := strings.ToLower(strings.TrimSpace(supplier.Country))
	domestic := country == "" || country == "cn" || country == "china" || country == "prc" ||
		strings.Contains(country, "中国") || strings.Contains(country, "大陆")
	if domestic {
		return "CNY"
	}
	return strings.ToUpper(firstNonEmptyTrade(strings.TrimSpace(supplier.DefaultCurrency), "CNY"))
}

func (s *TradeService) CreateSupplierQuote(userID, orderID int64, request *model.UpsertTradeSupplierQuoteRequest) (*model.TradeOrder, error) {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	if err := s.authorizeSupplierQuoteWrite(userID, order, true); err != nil {
		return nil, err
	}
	if request == nil || request.OrderItemID <= 0 || request.SupplierID <= 0 {
		return nil, fmt.Errorf("请选择产品和供应商")
	}
	if request.UnitPrice <= 0 {
		return nil, fmt.Errorf("供应商报价单价必须大于零")
	}
	if request.MOQ < 0 || request.LeadTimeDays < 0 || request.WeightKG < 0 {
		return nil, fmt.Errorf("MOQ、交期或重量不能小于零")
	}
	request.SupplierWebsiteName = strings.TrimSpace(request.SupplierWebsiteName)
	if utf8.RuneCountInString(request.SupplierWebsiteName) > 120 {
		return nil, fmt.Errorf("供应商网站名称不能超过 120 字")
	}
	cleanLink, linkErr := sanitizeSupplierLink(request.SupplierLink)
	if linkErr != nil {
		return nil, linkErr
	}
	request.SupplierLink = cleanLink
	if request.SalespersonID != nil && *request.SalespersonID > 0 && s.userRepo != nil {
		if sp, spErr := s.userRepo.GetByID(*request.SalespersonID); spErr != nil || sp == nil || sp.Status != 1 {
			return nil, fmt.Errorf("指定的询价业务员不存在或已停用")
		}
	}
	if request.SalespersonID == nil && order.OwnerID > 0 {
		oid := order.OwnerID
		request.SalespersonID = &oid
	}
	supplier, err := s.repo.GetSupplier(request.SupplierID)
	if err != nil {
		return nil, fmt.Errorf("供应商不存在")
	}
	if request.SupplierWebsiteName == "" {
		request.SupplierWebsiteName = supplier.WebsiteName
	}
	item, err := s.repo.GetOrderItem(orderID, request.OrderItemID)
	if err != nil {
		return nil, fmt.Errorf("产品不属于该业务单")
	}
	validUntil, err := parseTradeDate(request.ValidUntil)
	if err != nil {
		return nil, fmt.Errorf("报价有效期格式无效")
	}
	request.Currency = strings.ToUpper(strings.TrimSpace(request.Currency))
	if request.Currency == "" {
		request.Currency = defaultTradeSupplierQuoteCurrency(supplier)
	}
	request.Notes = strings.TrimSpace(request.Notes)
	computed, compErr := ComputeSupplierQuotePricing(SupplierQuotePricingInput{
		CostCurrency:    request.Currency,
		CostUnitPrice:   request.UnitPrice,
		QuoteCurrency:   request.QuoteCurrency,
		ExchangeRate:    request.ExchangeRate,
		MarkupPercent:   request.MarkupPercent,
		QuotedUnitPrice: request.QuotedUnitPrice,
		Quantity:        item.Quantity,
		AdjustMode:      request.AdjustMode,
		PricingConfig:   s.getPricingConfig(),
		Month:           time.Now().Format("2006-01"),
	})
	if compErr != nil {
		return nil, compErr
	}
	request.Currency = computed.CostCurrency
	request.QuoteCurrency = computed.QuoteCurrency
	request.ExchangeRate = computed.ExchangeRate
	request.MarkupPercent = computed.MarkupPercent
	request.QuotedUnitPrice = computed.QuotedUnitPrice
	request.ProfitUnitCNY = computed.ProfitUnitCNY
	request.ProfitTotalCNY = computed.ProfitTotalCNY
	request.AdjustMode = computed.AdjustMode

	createdQuote, err := s.repo.CreateSupplierQuote(orderID, userID, request, validUntil)
	if err != nil {
		return nil, err
	}
	if request.AutoSelect != nil && *request.AutoSelect {
		_ = s.repo.SelectSupplierQuote(orderID, createdQuote.ID, userID)
	}
	s.autoSelectMissingSupplierQuotes(orderID, userID)
	s.syncSupplierQuoteToProcurementPool(userID, order, item, createdQuote)
	if request.SyncToSheet == nil || *request.SyncToSheet {
		_, _, _ = s.AppendQuotesToBoundSheet(userID, order, []quoteSheetAppendEntry{{
			Quote:        *createdQuote,
			ItemQuantity: item.Quantity,
			OrderNo:      order.OrderNo,
			CustomerName: order.CustomerName,
		}})
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

func (s *TradeService) BatchCreateSupplierQuotes(userID, orderID int64, request *model.BatchTradeSupplierQuoteRequest) (*model.TradeOrder, error) {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	if err := s.authorizeSupplierQuoteWrite(userID, order, true); err != nil {
		return nil, err
	}
	if request == nil || len(request.Quotes) == 0 {
		return nil, fmt.Errorf("请至少填写一条供应商报价")
	}
	pricingCfg := s.getPricingConfig()
	currentMonth := time.Now().Format("2006-01")
	items, err := s.repo.ListOrderItems(orderID)
	if err != nil {
		return nil, err
	}
	itemByID := make(map[int64]*model.TradeOrderItem, len(items))
	for i := range items {
		itemByID[items[i].ID] = &items[i]
	}
	validUntils := make([]*time.Time, len(request.Quotes))
	for index := range request.Quotes {
		quote := &request.Quotes[index]
		if quote.OrderItemID <= 0 || quote.SupplierID <= 0 {
			return nil, fmt.Errorf("第 %d 条报价请选择产品和供应商", index+1)
		}
		if quote.UnitPrice <= 0 {
			return nil, fmt.Errorf("第 %d 条报价的单价必须大于零", index+1)
		}
		if quote.MOQ < 0 || quote.LeadTimeDays < 0 || quote.WeightKG < 0 {
			return nil, fmt.Errorf("第 %d 条报价的 MOQ、交期或重量不能小于零", index+1)
		}
		quote.SupplierWebsiteName = strings.TrimSpace(quote.SupplierWebsiteName)
		if utf8.RuneCountInString(quote.SupplierWebsiteName) > 120 {
			return nil, fmt.Errorf("第 %d 条报价的供应商网站名称不能超过 120 字", index+1)
		}
		cleanLink, linkErr := sanitizeSupplierLink(quote.SupplierLink)
		if linkErr != nil {
			return nil, fmt.Errorf("第 %d 条报价：%w", index+1, linkErr)
		}
		quote.SupplierLink = cleanLink
		if quote.SalespersonID != nil && *quote.SalespersonID > 0 && s.userRepo != nil {
			if sp, spErr := s.userRepo.GetByID(*quote.SalespersonID); spErr != nil || sp == nil || sp.Status != 1 {
				return nil, fmt.Errorf("第 %d 条报价指定的询价业务员不存在或已停用", index+1)
			}
		}
		if quote.SalespersonID == nil && order.OwnerID > 0 {
			oid := order.OwnerID
			quote.SalespersonID = &oid
		}
		supplier, err := s.repo.GetSupplier(quote.SupplierID)
		if err != nil {
			return nil, fmt.Errorf("第 %d 条报价的供应商不存在", index+1)
		}
		if quote.SupplierWebsiteName == "" {
			quote.SupplierWebsiteName = supplier.WebsiteName
		}
		validUntil, err := parseTradeDate(quote.ValidUntil)
		if err != nil {
			return nil, fmt.Errorf("第 %d 条报价有效期格式无效", index+1)
		}
		validUntils[index] = validUntil
		quote.Currency = strings.ToUpper(firstNonEmptyTrade(strings.TrimSpace(quote.Currency), defaultTradeSupplierQuoteCurrency(supplier)))
		quote.Notes = strings.TrimSpace(quote.Notes)
		qty := 1.0
		if it := itemByID[quote.OrderItemID]; it != nil && it.Quantity > 0 {
			qty = it.Quantity
		}
		computed, compErr := ComputeSupplierQuotePricing(SupplierQuotePricingInput{
			CostCurrency:    quote.Currency,
			CostUnitPrice:   quote.UnitPrice,
			QuoteCurrency:   quote.QuoteCurrency,
			ExchangeRate:    quote.ExchangeRate,
			MarkupPercent:   quote.MarkupPercent,
			QuotedUnitPrice: quote.QuotedUnitPrice,
			Quantity:        qty,
			AdjustMode:      quote.AdjustMode,
			PricingConfig:   pricingCfg,
			Month:           currentMonth,
		})
		if compErr != nil {
			return nil, fmt.Errorf("第 %d 条报价：%w", index+1, compErr)
		}
		quote.Currency = computed.CostCurrency
		quote.QuoteCurrency = computed.QuoteCurrency
		quote.ExchangeRate = computed.ExchangeRate
		quote.MarkupPercent = computed.MarkupPercent
		quote.QuotedUnitPrice = computed.QuotedUnitPrice
		quote.ProfitUnitCNY = computed.ProfitUnitCNY
		quote.ProfitTotalCNY = computed.ProfitTotalCNY
		quote.AdjustMode = computed.AdjustMode
	}
	createdIDs, err := s.repo.CreateSupplierQuotes(orderID, userID, request.Quotes, validUntils)
	if err != nil {
		return nil, err
	}
	s.autoSelectMissingSupplierQuotes(orderID, userID)
	appendEntries := make([]quoteSheetAppendEntry, 0, len(createdIDs))
	for i, qID := range createdIDs {
		savedQuote, getErr := s.repo.GetSupplierQuote(orderID, qID)
		if getErr != nil || savedQuote == nil {
			continue
		}
		it := itemByID[savedQuote.OrderItemID]
		s.syncSupplierQuoteToProcurementPool(userID, order, it, savedQuote)
		if i < len(request.Quotes) && request.Quotes[i].SyncToSheet != nil && !*request.Quotes[i].SyncToSheet {
			continue
		}
		qty := 1.0
		if it != nil && it.Quantity > 0 {
			qty = it.Quantity
		}
		appendEntries = append(appendEntries, quoteSheetAppendEntry{
			Quote:        *savedQuote,
			ItemQuantity: qty,
			OrderNo:      order.OrderNo,
			CustomerName: order.CustomerName,
		})
	}
	if len(appendEntries) > 0 {
		_, _, _ = s.AppendQuotesToBoundSheet(userID, order, appendEntries)
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

func (s *TradeService) UpdateSupplierQuote(userID, orderID, quoteID int64, request *model.UpsertTradeSupplierQuoteRequest) (*model.TradeOrder, error) {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	if err := s.authorizeSupplierQuoteWrite(userID, order, false); err != nil {
		return nil, err
	}
	if request == nil || request.OrderItemID <= 0 || request.SupplierID <= 0 {
		return nil, fmt.Errorf("请选择产品和供应商")
	}
	if request.UnitPrice <= 0 {
		return nil, fmt.Errorf("供应商报价单价必须大于零")
	}
	if request.MOQ < 0 || request.LeadTimeDays < 0 || request.WeightKG < 0 {
		return nil, fmt.Errorf("MOQ、交期或重量不能小于零")
	}
	request.SupplierWebsiteName = strings.TrimSpace(request.SupplierWebsiteName)
	if utf8.RuneCountInString(request.SupplierWebsiteName) > 120 {
		return nil, fmt.Errorf("供应商网站名称不能超过 120 字")
	}
	cleanLink, linkErr := sanitizeSupplierLink(request.SupplierLink)
	if linkErr != nil {
		return nil, linkErr
	}
	request.SupplierLink = cleanLink
	if request.SalespersonID != nil && *request.SalespersonID > 0 && s.userRepo != nil {
		if sp, spErr := s.userRepo.GetByID(*request.SalespersonID); spErr != nil || sp == nil || sp.Status != 1 {
			return nil, fmt.Errorf("指定的询价业务员不存在或已停用")
		}
	}
	if request.SalespersonID == nil && order.OwnerID > 0 {
		oid := order.OwnerID
		request.SalespersonID = &oid
	}
	supplier, err := s.repo.GetSupplier(request.SupplierID)
	if err != nil {
		return nil, fmt.Errorf("供应商不存在")
	}
	if request.SupplierWebsiteName == "" {
		request.SupplierWebsiteName = supplier.WebsiteName
	}
	item, err := s.repo.GetOrderItem(orderID, request.OrderItemID)
	if err != nil {
		return nil, fmt.Errorf("产品不属于该业务单")
	}
	validUntil, err := parseTradeDate(request.ValidUntil)
	if err != nil {
		return nil, fmt.Errorf("报价有效期格式无效")
	}
	request.Currency = strings.ToUpper(firstNonEmptyTrade(strings.TrimSpace(request.Currency), defaultTradeSupplierQuoteCurrency(supplier)))
	request.Notes = strings.TrimSpace(request.Notes)
	computed, compErr := ComputeSupplierQuotePricing(SupplierQuotePricingInput{
		CostCurrency:    request.Currency,
		CostUnitPrice:   request.UnitPrice,
		QuoteCurrency:   request.QuoteCurrency,
		ExchangeRate:    request.ExchangeRate,
		MarkupPercent:   request.MarkupPercent,
		QuotedUnitPrice: request.QuotedUnitPrice,
		Quantity:        item.Quantity,
		AdjustMode:      request.AdjustMode,
		PricingConfig:   s.getPricingConfig(),
		Month:           time.Now().Format("2006-01"),
	})
	if compErr != nil {
		return nil, compErr
	}
	request.Currency = computed.CostCurrency
	request.QuoteCurrency = computed.QuoteCurrency
	request.ExchangeRate = computed.ExchangeRate
	request.MarkupPercent = computed.MarkupPercent
	request.QuotedUnitPrice = computed.QuotedUnitPrice
	request.ProfitUnitCNY = computed.ProfitUnitCNY
	request.ProfitTotalCNY = computed.ProfitTotalCNY
	request.AdjustMode = computed.AdjustMode
	// NOTE: Strictly NEVER modifies historical rows in the bound quote sheet!
	if err := s.repo.UpdateSupplierQuote(orderID, quoteID, request, validUntil); err != nil {
		return nil, err
	}
	if updatedQuote, getErr := s.repo.GetSupplierQuote(orderID, quoteID); getErr == nil && updatedQuote != nil {
		s.syncSupplierQuoteToProcurementPool(userID, order, item, updatedQuote)
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

func (s *TradeService) DeleteSupplierQuote(userID, orderID, quoteID int64) (*model.TradeOrder, error) {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	if err := s.authorizeSupplierQuoteWrite(userID, order, false); err != nil {
		return nil, err
	}
	if err := s.repo.DeleteSupplierQuote(orderID, quoteID); err != nil {
		return nil, err
	}
	_ = s.repo.SoftDeleteProcurementQuoteBySupplierQuote(quoteID)
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

func (s *TradeService) SelectSupplierQuote(userID, orderID, quoteID int64) (*model.TradeOrder, error) {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, err
	}
	if err := s.authorizeSupplierQuoteWrite(userID, order, false); err != nil {
		return nil, err
	}
	if err := s.repo.SelectSupplierQuote(orderID, quoteID, userID); err != nil {
		return nil, err
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

// buildCustomerQuoteRound validates a quote entry and turns it into the round
// that will be stored. A draft is allowed to be partial (empty prices, empty
// rate, no products picked) so the salesman can put the dialog aside; only a
// round that is sent to the customer has to be complete.
func (s *TradeService) buildCustomerQuoteRound(userID int64, order *model.TradeOrder, request *model.TradeCustomerQuoteRoundRequest, canViewProfit bool) (*model.TradeCustomerQuoteRound, error) {
	if request == nil {
		return nil, fmt.Errorf("请填写本轮每项产品的对客报价")
	}
	profitMarginPercent := 0.0
	if canViewProfit {
		profitMarginPercent = nonNegativeTradeValue(request.ProfitMarginPercent)
		if profitMarginPercent > 1000 {
			return nil, fmt.Errorf("成本加价率不能超过 1000%%")
		}
	}
	if len(request.Items) == 0 {
		return nil, fmt.Errorf("请填写本轮每项产品的对客报价")
	}
	status := strings.ToLower(strings.TrimSpace(request.Status))
	if status == "" {
		status = "sent"
	}
	if status != "draft" && status != "sent" {
		return nil, fmt.Errorf("新报价只能保存为草稿或标记为已发送")
	}
	draft := status == "draft"
	items, err := s.repo.ListOrderItems(order.ID)
	if err != nil {
		return nil, err
	}
	items = tradeAvailableItems(items)
	if len(items) == 0 {
		return nil, fmt.Errorf("全部产品都已标记为无法报价，没有可以对客报价的产品")
	}
	inputs := make(map[int64]model.TradeCustomerQuoteItemInput, len(request.Items))
	for _, input := range request.Items {
		if input.OrderItemID <= 0 {
			return nil, fmt.Errorf("报价中包含无效的产品")
		}
		if input.UnitPrice < 0 {
			return nil, fmt.Errorf("对客单价不能小于零")
		}
		if input.MarginPercent < 0 || input.MarginPercent > 1000 {
			return nil, fmt.Errorf("单个产品的加价率需要在 0 到 1000%% 之间")
		}
		if input.FreightAmount < 0 || input.WeightKG < 0 {
			return nil, fmt.Errorf("产品运费和重量不能小于零")
		}
		if _, exists := inputs[input.OrderItemID]; exists {
			return nil, fmt.Errorf("同一产品不能重复报价")
		}
		inputs[input.OrderItemID] = input
	}
	if len(inputs) != len(items) {
		for _, item := range items {
			if _, exists := inputs[item.ID]; !exists {
				return nil, fmt.Errorf("报价中缺少产品 %s", firstNonEmptyTrade(item.SKU, item.ProductName))
			}
		}
		return nil, fmt.Errorf("报价中包含不属于该业务单的产品")
	}
	currency := strings.ToUpper(strings.TrimSpace(request.Currency))
	if currency == "" {
		currency = order.Currency
	}
	if currency == "" {
		currency = "USD"
	}
	exchangeRateCNY := nonNegativeTradeValue(request.ExchangeRateCNY)
	if strings.EqualFold(currency, "CNY") {
		exchangeRateCNY = 1
	} else if exchangeRateCNY <= 0 && !draft {
		return nil, fmt.Errorf("请填写 1 %s 兑人民币的报价汇率", currency)
	}
	freightMode := strings.ToLower(strings.TrimSpace(request.FreightMode))
	if freightMode == "" {
		freightMode = "customer_forwarder"
	}
	if freightMode != "customer_forwarder" && freightMode != "quoted" {
		return nil, fmt.Errorf("无效的运费方式")
	}
	quoteItems := make([]model.TradeCustomerQuoteItem, 0, len(items))
	for _, item := range items {
		input := inputs[item.ID]
		margin := 0.0
		if canViewProfit {
			margin = input.MarginPercent
		}
		freight := input.FreightAmount
		if freightMode != "quoted" {
			freight = 0
		}
		quoteItems = append(quoteItems, model.TradeCustomerQuoteItem{
			OrderItemID: item.ID, LineNo: item.LineNo, SKU: item.SKU, ProductName: item.ProductName,
			Quantity: item.Quantity, Unit: item.Unit, UnitPrice: input.UnitPrice, Amount: item.Quantity * input.UnitPrice,
			MarginPercent: margin, FreightAmount: freight, WeightKG: input.WeightKG, Declined: input.Declined,
		})
	}
	round := &model.TradeCustomerQuoteRound{
		OrderID: order.ID, Currency: currency, Status: status,
		ExchangeRateCNY: exchangeRateCNY, ProfitMarginPercent: profitMarginPercent,
		FreightMode: freightMode, FreightAmount: nonNegativeTradeValue(request.FreightAmount),
		Items: quoteItems, CustomerFeedback: strings.TrimSpace(request.CustomerFeedback),
		Notes: strings.TrimSpace(request.Notes), CreatedBy: userID,
	}
	if !draft {
		if unpriced := tradeUnpricedQuoteLines(round.Items); unpriced != "" {
			return nil, fmt.Errorf("以下产品还没填对客单价：%s", unpriced)
		}
		if len(round.PurchasedItems()) == 0 {
			return nil, fmt.Errorf("请至少勾选一项客户可能采购的产品")
		}
		if freightMode == "quoted" && !tradeQuoteLinesHaveFreight(round.Items) {
			return nil, fmt.Errorf("选择我方报价运费后，请为产品填写运费")
		}
	}
	round.ApplyItemTotals()
	return round, nil
}

// tradeUnpricedQuoteLines lists the products a sent round still has no price
// for, so the salesman learns which lines are missing.
func tradeUnpricedQuoteLines(items []model.TradeCustomerQuoteItem) string {
	labels := make([]string, 0)
	for _, item := range items {
		if item.UnitPrice > 0 {
			continue
		}
		labels = append(labels, firstNonEmptyTrade(item.SKU, item.ProductName, fmt.Sprintf("第 %d 行", item.LineNo)))
		if len(labels) == 6 {
			labels = append(labels, "等")
			break
		}
	}
	return strings.Join(labels, "、")
}

// validateAcceptedQuoteSelection makes sure every product the customer buys
// has a price, since a round saved as a draft may still have empty lines.
// selected nil means the round's own selection.
func validateAcceptedQuoteSelection(round *model.TradeCustomerQuoteRound, selected []int64) error {
	chosen := make(map[int64]bool, len(selected))
	for _, id := range selected {
		chosen[id] = true
	}
	bought := make([]model.TradeCustomerQuoteItem, 0, len(round.Items))
	for _, item := range round.Items {
		if (selected == nil && !item.Declined) || chosen[item.OrderItemID] {
			bought = append(bought, item)
		}
	}
	if len(bought) == 0 {
		return fmt.Errorf("请至少选择一项客户采购的产品")
	}
	if unpriced := tradeUnpricedQuoteLines(bought); unpriced != "" {
		return fmt.Errorf("客户采购的产品还没有对客单价：%s，请先修改本轮报价", unpriced)
	}
	if !strings.EqualFold(round.Currency, "CNY") && round.ExchangeRateCNY <= 0 {
		return fmt.Errorf("本轮报价缺少 1 %s 兑人民币的汇率，请先修改本轮报价", round.Currency)
	}
	return nil
}

func tradeQuoteLinesHaveFreight(items []model.TradeCustomerQuoteItem) bool {
	for _, item := range items {
		if item.Declined {
			continue
		}
		if item.FreightAmount > 0 {
			return true
		}
	}
	return false
}

func (s *TradeService) CreateCustomerQuoteRound(userID, orderID int64, request *model.CreateTradeCustomerQuoteRequest) (*model.TradeOrder, error) {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	allowed, _, err := s.canOperateStageForStage(userID, order, model.TradeStageQuotation)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, fmt.Errorf("只有对客报价与议价岗位或业务负责人可以创建报价轮次")
	}
	if order.Stage != model.TradeStageQuotation {
		return nil, fmt.Errorf("当前业务单不在对客报价与议价阶段")
	}
	userAccess, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	orderAccess, err := s.orderAccessForUser(userID, order, userAccess)
	if err != nil {
		return nil, err
	}
	round, err := s.buildCustomerQuoteRound(userID, order, request, orderAccess.CanViewProfit)
	if err != nil {
		return nil, err
	}
	if err := s.repo.CreateCustomerQuoteRound(round); err != nil {
		return nil, err
	}
	if order.ChannelID != nil {
		verb := "已保存为草稿"
		if round.Status == "sent" {
			verb = fmt.Sprintf("已生成第 %d 轮对客报价，商品 %.2f、运费 %.2f，合计 %s %.2f（约 CNY %.2f）",
				round.RoundNo, round.GoodsAmount, round.FreightAmount, round.Currency, round.TotalAmount, round.TotalAmountCNY)
		}
		_, _ = s.channelSvc.CreateMessage(userID, *order.ChannelID, ChannelMessageInput{
			Content:      fmt.Sprintf("业务单 %s 的对客报价%s。", order.OrderNo, verb),
			InternalOnly: true,
		})
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

// UpdateCustomerQuoteRound rewrites an unfinished round in place, so the
// salesman can keep working on a draft or fill in the prices before it goes to
// the customer instead of creating a new round for every correction.
func (s *TradeService) UpdateCustomerQuoteRound(userID, orderID, quoteID int64, request *model.TradeCustomerQuoteRoundRequest) (*model.TradeOrder, error) {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	allowed, _, err := s.canOperateStageForStage(userID, order, model.TradeStageQuotation)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, fmt.Errorf("只有对客报价与议价岗位或业务负责人可以修改报价轮次")
	}
	if order.Stage != model.TradeStageQuotation {
		return nil, fmt.Errorf("当前业务单不在对客报价与议价阶段")
	}
	quotes, err := s.repo.ListCustomerQuoteRounds(orderID)
	if err != nil {
		return nil, err
	}
	var target *model.TradeCustomerQuoteRound
	for index := range quotes {
		if quotes[index].ID == quoteID {
			target = &quotes[index]
			break
		}
	}
	if target == nil {
		return nil, fmt.Errorf("对客报价不存在")
	}
	switch target.Status {
	case "draft", "sent":
	case "accepted":
		return nil, fmt.Errorf("客户已接受的报价不能修改，请创建新一轮报价")
	default:
		return nil, fmt.Errorf("该轮报价已作废，不能修改")
	}
	userAccess, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	orderAccess, err := s.orderAccessForUser(userID, order, userAccess)
	if err != nil {
		return nil, err
	}
	round, err := s.buildCustomerQuoteRound(userID, order, request, orderAccess.CanViewProfit)
	if err != nil {
		return nil, err
	}
	round.ID = quoteID
	round.RoundNo = target.RoundNo
	if err := s.repo.UpdateCustomerQuoteRound(orderID, round); err != nil {
		return nil, err
	}
	if order.ChannelID != nil {
		_, _ = s.channelSvc.CreateMessage(userID, *order.ChannelID, ChannelMessageInput{
			Content:      fmt.Sprintf("业务单 %s 第 %d 轮对客报价已修改。", order.OrderNo, target.RoundNo),
			InternalOnly: true,
		})
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

func (s *TradeService) UpdateCustomerQuoteRoundStatus(userID, orderID, quoteID int64, request *model.UpdateTradeCustomerQuoteStatusRequest) (*model.TradeOrder, error) {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	allowed, _, err := s.canOperateStageForStage(userID, order, model.TradeStageQuotation)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, fmt.Errorf("没有更新对客报价状态的权限")
	}
	if order.Stage != model.TradeStageQuotation {
		return nil, fmt.Errorf("当前业务单不在对客报价与议价阶段")
	}
	if request == nil {
		return nil, fmt.Errorf("报价状态不能为空")
	}
	status := strings.ToLower(strings.TrimSpace(request.Status))
	switch status {
	case "sent", "negotiating", "accepted", "rejected":
	default:
		return nil, fmt.Errorf("无效的报价状态")
	}
	quotes, err := s.repo.ListCustomerQuoteRounds(orderID)
	if err != nil {
		return nil, err
	}
	var target *model.TradeCustomerQuoteRound
	for index := range quotes {
		if quotes[index].ID == quoteID {
			target = &quotes[index]
			break
		}
	}
	if target == nil {
		return nil, fmt.Errorf("对客报价不存在")
	}
	var selected []int64
	if status == "accepted" && request.SelectedItemIDs != nil {
		inRound := make(map[int64]bool, len(target.Items))
		for _, item := range target.Items {
			inRound[item.OrderItemID] = true
		}
		seen := make(map[int64]bool, len(request.SelectedItemIDs))
		selected = make([]int64, 0, len(request.SelectedItemIDs))
		for _, id := range request.SelectedItemIDs {
			if !inRound[id] {
				return nil, fmt.Errorf("客户采购的产品不在本轮报价中")
			}
			if !seen[id] {
				seen[id] = true
				selected = append(selected, id)
			}
		}
		if len(selected) == 0 {
			return nil, fmt.Errorf("请至少选择一项客户采购的产品")
		}
	}
	if status == "accepted" {
		if err := validateAcceptedQuoteSelection(target, selected); err != nil {
			return nil, err
		}
	}
	if status == "sent" && target.Status == "draft" {
		if unpriced := tradeUnpricedQuoteLines(target.Items); unpriced != "" {
			return nil, fmt.Errorf("草稿中以下产品还没填对客单价：%s，请先继续编辑报价", unpriced)
		}
		if !strings.EqualFold(target.Currency, "CNY") && target.ExchangeRateCNY <= 0 {
			return nil, fmt.Errorf("草稿缺少 1 %s 兑人民币的汇率，请先继续编辑报价", target.Currency)
		}
	}
	if status == "accepted" && (len(quotes) == 0 || quotes[0].ID != quoteID) {
		return nil, fmt.Errorf("只能将最新一轮报价标记为客户接受")
	}
	if err := s.repo.UpdateCustomerQuoteRoundStatus(
		orderID, quoteID, status, strings.TrimSpace(request.CustomerFeedback), strings.TrimSpace(request.Notes), selected,
	); err != nil {
		return nil, err
	}
	if order.ChannelID != nil {
		statusText := tradeCustomerQuoteStatusLabel(status)
		_, _ = s.channelSvc.CreateMessage(userID, *order.ChannelID, ChannelMessageInput{
			Content:      fmt.Sprintf("业务单 %s 的对客报价已更新为【%s】。", order.OrderNo, statusText),
			InternalOnly: true,
		})
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

func (s *TradeService) UpdateCustomerQuotePayment(userID, orderID, quoteID int64, request *model.UpdateTradeCustomerPaymentRequest) (*model.TradeOrder, error) {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !s.canViewTradeOrder(userID, order, access) {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	orderAccess, err := s.orderAccessForUser(userID, order, access)
	if err != nil {
		return nil, err
	}
	if !orderAccess.CanManagePaymentStatus {
		return nil, fmt.Errorf("没有核对全部付款记录或登记付款金额的权限")
	}
	if request == nil {
		return nil, fmt.Errorf("付款信息不能为空")
	}
	status := strings.ToLower(strings.TrimSpace(request.PaymentStatus))
	if status != "unpaid" && status != "partial" && status != "paid" {
		return nil, fmt.Errorf("付款状态仅支持未付款、部分付款或已付款")
	}
	quotes, err := s.repo.ListCustomerQuoteRounds(orderID)
	if err != nil {
		return nil, err
	}
	var selected *model.TradeCustomerQuoteRound
	for index := range quotes {
		if quotes[index].ID == quoteID {
			selected = &quotes[index]
			break
		}
	}
	if selected == nil {
		return nil, fmt.Errorf("对客报价不存在")
	}
	if selected.Status != "accepted" {
		return nil, fmt.Errorf("只有客户已接受的报价可以登记付款")
	}
	currency := strings.ToUpper(firstNonEmptyTrade(strings.TrimSpace(request.PaymentCurrency), selected.Currency, order.Currency, "USD"))
	amount := nonNegativeTradeValue(request.PaidAmount)
	if status == "unpaid" {
		amount = 0
	} else if amount <= 0 {
		return nil, fmt.Errorf("部分付款或已付款时，到账金额必须大于零")
	}
	if err := s.repo.UpdateCustomerQuotePayment(orderID, quoteID, status, currency, amount); err != nil {
		return nil, err
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

func (s *TradeService) UploadCustomerPaymentProof(userID, orderID, quoteID int64, note string, file multipart.File, header *multipart.FileHeader) (*model.TradePaymentProof, error) {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !s.canViewTradeOrder(userID, order, access) {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	orderAccess, err := s.orderAccessForUser(userID, order, access)
	if err != nil {
		return nil, err
	}
	if !orderAccess.CanUploadPaymentProofs {
		return nil, fmt.Errorf("没有上传客户付款凭证的权限")
	}
	quotes, err := s.repo.ListCustomerQuoteRounds(orderID)
	if err != nil {
		return nil, err
	}
	found := false
	for _, quote := range quotes {
		if quote.ID == quoteID && quote.Status == "accepted" {
			found = true
			break
		}
	}
	if !found {
		return nil, fmt.Errorf("客户已接受的报价不存在")
	}
	attachment, err := s.uploadSvc.Upload(file, header, userID)
	if err != nil {
		return nil, err
	}
	mimeType := strings.ToLower(strings.TrimSpace(strings.Split(attachment.MimeType, ";")[0]))
	isImage := isSafeRasterImageMime(mimeType)
	isPDF := mimeType == "application/pdf" || (mimeType == "" && strings.HasSuffix(strings.ToLower(header.Filename), ".pdf"))
	if !isImage && !isPDF {
		_ = s.uploadSvc.DeleteFile(attachment.ID)
		return nil, fmt.Errorf("付款凭证仅支持 PNG/JPEG/WebP/GIF 图片或 PDF")
	}
	proof := &model.TradePaymentProof{
		OrderID: orderID, QuoteID: quoteID, AttachmentID: attachment.ID,
		Note: strings.TrimSpace(note), UploadedBy: userID,
	}
	if err := s.repo.CreatePaymentProof(proof); err != nil {
		_ = s.uploadSvc.DeleteFile(attachment.ID)
		return nil, err
	}
	if user, userErr := s.userRepo.GetByID(userID); userErr == nil && user != nil {
		proof.UploadedByName = user.Username
	}
	if canonical, canonicalErr := s.uploadSvc.GetAttachment(attachment.ID); canonicalErr == nil {
		proof.Filename = canonical.Filename
		proof.MimeType = canonical.MimeType
		proof.Size = canonical.Size
	}
	proof.AttachmentURL, _ = s.uploadSvc.GetFileURL(attachment.ID)
	proof.ThumbnailURL = s.uploadSvc.GetThumbnailURL(attachment.ID, 480)
	s.notifyOrderUpdated(orderID)
	return proof, nil
}

func (s *TradeService) UploadTradePIBankImage(userID, orderID, quoteID int64, file multipart.File, header *multipart.FileHeader) (*model.TradeOrder, error) {
	order, err := s.GetOrder(userID, orderID)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	if order.Access == nil || !order.Access.CanGeneratePI {
		return nil, fmt.Errorf("没有修改当前 PI 收款图片的权限")
	}
	if _, err := selectTradePIQuote(order.CustomerQuotes, &model.TradePIRequest{QuoteID: quoteID}); err != nil {
		return nil, err
	}
	if file == nil || header == nil {
		return nil, fmt.Errorf("请选择收款信息图片")
	}
	if header.Size <= 0 {
		return nil, fmt.Errorf("收款信息图片不能为空")
	}
	if header.Size > 20<<20 {
		return nil, fmt.Errorf("收款信息图片不能超过 20MB")
	}
	attachment, err := s.uploadSvc.Upload(file, header, userID)
	if err != nil {
		return nil, err
	}
	mimeType := strings.ToLower(strings.TrimSpace(strings.Split(attachment.MimeType, ";")[0]))
	if !isSafeRasterImageMime(mimeType) {
		_ = s.uploadSvc.DeleteFile(attachment.ID)
		return nil, fmt.Errorf("PI 收款信息仅支持 PNG/JPEG/WebP/GIF 图片文件")
	}
	previousAttachmentID, err := s.repo.UpdateCustomerQuotePIBankImage(orderID, quoteID, &attachment.ID)
	if err != nil {
		_ = s.uploadSvc.DeleteFile(attachment.ID)
		return nil, err
	}
	if previousAttachmentID != nil && *previousAttachmentID != attachment.ID {
		_ = s.uploadSvc.DeleteFile(*previousAttachmentID)
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

func (s *TradeService) RemoveTradePIBankImage(userID, orderID, quoteID int64) (*model.TradeOrder, error) {
	order, err := s.GetOrder(userID, orderID)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	if order.Access == nil || !order.Access.CanGeneratePI {
		return nil, fmt.Errorf("没有修改当前 PI 收款图片的权限")
	}
	if _, err := selectTradePIQuote(order.CustomerQuotes, &model.TradePIRequest{QuoteID: quoteID}); err != nil {
		return nil, err
	}
	previousAttachmentID, err := s.repo.UpdateCustomerQuotePIBankImage(orderID, quoteID, nil)
	if err != nil {
		return nil, err
	}
	if previousAttachmentID != nil {
		_ = s.uploadSvc.DeleteFile(*previousAttachmentID)
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

func (s *TradeService) UpdateTradePISellerProfile(userID, orderID, quoteID int64, request *model.UpdateTradePISellerProfileRequest) (*model.TradeOrder, error) {
	order, err := s.GetOrder(userID, orderID)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	if order.Access == nil || !order.Access.CanGeneratePI {
		return nil, fmt.Errorf("没有修改当前 PI 卖方资料的权限")
	}
	if _, err := selectTradePIQuote(order.CustomerQuotes, &model.TradePIRequest{QuoteID: quoteID}); err != nil {
		return nil, err
	}
	if request == nil {
		return nil, fmt.Errorf("PI 卖方资料不能为空")
	}
	profile := normalizeTradePISellerProfile(request.Profile)
	if profile.CompanyName == "" {
		return nil, fmt.Errorf("卖方公司名称不能为空")
	}
	if err := s.repo.UpdateCustomerQuotePISellerProfile(orderID, quoteID, &profile); err != nil {
		return nil, err
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

func normalizeTradePISellerProfile(profile model.TradePISellerProfile) model.TradePISellerProfile {
	profile.CompanyName = strings.TrimSpace(profile.CompanyName)
	profile.Address = strings.TrimSpace(profile.Address)
	profile.ContactName = strings.TrimSpace(profile.ContactName)
	profile.Phone = strings.TrimSpace(profile.Phone)
	profile.Email = strings.TrimSpace(profile.Email)
	profile.TaxID = strings.TrimSpace(profile.TaxID)
	return profile
}

func (s *TradeService) DeleteCustomerPaymentProof(userID, orderID, proofID int64) error {
	admin, err := s.isAdmin(userID)
	if err != nil {
		return err
	}
	if !admin {
		return fmt.Errorf("仅管理员可以删除付款凭证")
	}
	if _, err := s.repo.GetOrder(orderID, userID, true); err != nil {
		return sql.ErrNoRows
	}
	if err := s.repo.SoftDeletePaymentProof(orderID, proofID, userID); err != nil {
		return err
	}
	s.notifyOrderUpdated(orderID)
	return nil
}

func (s *TradeService) ListPositions(userID int64, realActorID ...int64) ([]model.TradePosition, error) {
	positions, err := s.repo.ListPositions()
	if err != nil {
		return nil, err
	}
	admin, err := s.isAdmin(userID)
	if err != nil {
		return nil, err
	}
	if !admin && len(realActorID) > 0 && realActorID[0] > 0 && realActorID[0] != userID {
		if realAdmin, rErr := s.isAdmin(realActorID[0]); rErr == nil && realAdmin {
			admin = true
		}
	}
	if admin {
		return positions, nil
	}
	for index := range positions {
		members := positions[index].Members[:0]
		for _, member := range positions[index].Members {
			if member.UserID == userID {
				members = append(members, member)
			}
		}
		positions[index].Members = members
	}
	return positions, nil
}

func (s *TradeService) UpdatePositionAssignments(userID int64, request *model.TradePositionAssignmentsRequest) ([]model.TradePosition, error) {
	admin, err := s.isAdmin(userID)
	if err != nil {
		return nil, err
	}
	if !admin {
		return nil, fmt.Errorf("只有管理员可以配置业务职位")
	}
	if request == nil {
		return nil, fmt.Errorf("职位配置不能为空")
	}
	if err := s.repo.SetPositionAssignments(request.Assignments, userID); err != nil {
		return nil, err
	}
	return s.repo.ListPositions()
}

func (s *TradeService) GetSettings(userID int64, realActorID ...int64) (*model.TradeSettings, error) {
	settings, err := s.repo.GetSettings()
	if err != nil {
		return nil, err
	}
	admin, err := s.isAdmin(userID)
	if err != nil {
		return nil, err
	}
	if !admin && len(realActorID) > 0 && realActorID[0] > 0 && realActorID[0] != userID {
		if realAdmin, rErr := s.isAdmin(realActorID[0]); rErr == nil && realAdmin {
			admin = true
		}
	}
	canViewPIBank := admin
	if !canViewPIBank {
		if access, accErr := s.loadTradeUserAccess(userID); accErr == nil && access != nil {
			canViewPIBank = access.profile.CanViewCustomerPricing || access.profile.PaymentRecordAccess == "all" || access.profile.PaymentRecordAccess == "own"
		}
	}
	if !admin {
		settings.PaymentRecordPermissions = []model.TradePaymentRecordPermission{}
	}
	if canViewPIBank {
		s.hydrateTradePIProfile(&settings.PIProfile)
	} else {
		settings.PIProfile.TaxID = ""
		settings.PIProfile.BankName = ""
		settings.PIProfile.BankAddress = ""
		settings.PIProfile.AccountName = ""
		settings.PIProfile.AccountNumber = ""
		settings.PIProfile.SwiftCode = ""
		settings.PIProfile.BeneficiaryAddress = ""
		settings.PIProfile.BankDetailsImageAttachmentID = nil
		settings.PIProfile.BankDetailsImageURL = ""
	}
	return settings, nil
}

func (s *TradeService) UpdateSettings(userID int64, request *model.UpdateTradeSettingsRequest) (*model.TradeSettings, error) {
	admin, err := s.isAdmin(userID)
	if err != nil {
		return nil, err
	}
	if !admin {
		return nil, fmt.Errorf("只有管理员可以修改外贸业务设置")
	}
	if request == nil {
		return nil, fmt.Errorf("设置不能为空")
	}
	methods := normalizeTradeTextList(request.PaymentMethods, 50)
	if len(methods) == 0 {
		return nil, fmt.Errorf("至少保留一种付款方式")
	}
	current, err := s.repo.GetSettings()
	if err != nil {
		return nil, err
	}
	profile := current.PIProfile
	previousBankImageID := profile.BankDetailsImageAttachmentID
	if request.PIProfile != nil {
		profile = *request.PIProfile
	}
	profile = normalizeTradePIProfile(profile)
	if profile.BankDetailsImageAttachmentID != nil {
		attachment, attachmentErr := s.uploadSvc.GetAttachment(*profile.BankDetailsImageAttachmentID)
		if attachmentErr != nil {
			return nil, fmt.Errorf("PI 银行信息图片不存在")
		}
		mimeType := strings.ToLower(strings.TrimSpace(strings.Split(attachment.MimeType, ";")[0]))
		if !isSafeRasterImageMime(mimeType) {
			return nil, fmt.Errorf("PI 银行信息仅支持 PNG/JPEG/WebP/GIF 图片文件")
		}
		if attachment.Size > 20<<20 {
			return nil, fmt.Errorf("PI 银行信息图片不能超过 20MB")
		}
	}
	paymentRecordPermissions := current.PaymentRecordPermissions
	if request.PaymentRecordPermissions != nil {
		paymentRecordPermissions, err = s.normalizeTradePaymentRecordPermissions(request.PaymentRecordPermissions)
		if err != nil {
			return nil, err
		}
	}
	if strings.TrimSpace(profile.CompanyName) == "" {
		return nil, fmt.Errorf("PI 公司名称不能为空")
	}
	if strings.TrimSpace(profile.AccountName) == "" {
		profile.AccountName = profile.CompanyName
	}
	pricingCfg := current.PricingConfig
	if request.PricingConfig != nil {
		pricingCfg = normalizeTradePricingConfig(*request.PricingConfig)
		if err := s.repo.UpdatePricingConfig(userID, pricingCfg); err != nil {
			return nil, err
		}
	}
	settings := &model.TradeSettings{
		PaymentMethods: methods, PaymentRecordPermissions: paymentRecordPermissions, PIProfile: profile,
		Modules: current.Modules, OwnerVisibility: current.OwnerVisibility, PricingConfig: pricingCfg,
	}
	if err := s.repo.UpdateSettings(userID, settings); err != nil {
		return nil, err
	}
	s.invalidateSettingsCache()
	if previousBankImageID != nil && (profile.BankDetailsImageAttachmentID == nil || *previousBankImageID != *profile.BankDetailsImageAttachmentID) {
		_ = s.uploadSvc.DeleteFile(*previousBankImageID)
	}
	s.hydrateTradePIProfile(&settings.PIProfile)
	return settings, nil
}

func (s *TradeService) normalizeTradePaymentRecordPermissions(input []model.TradePaymentRecordPermission) ([]model.TradePaymentRecordPermission, error) {
	byUser := make(map[int64]string, len(input))
	for _, permission := range input {
		if permission.UserID <= 0 {
			return nil, fmt.Errorf("付款记录权限包含无效员工")
		}
		user, err := s.userRepo.GetByID(permission.UserID)
		if err != nil || user == nil || user.Status != 1 {
			return nil, fmt.Errorf("付款记录权限员工 #%d 不存在或已停用", permission.UserID)
		}
		byUser[permission.UserID] = normalizeTradePaymentRecordAccess(permission.Access)
	}
	userIDs := make([]int64, 0, len(byUser))
	for userID := range byUser {
		userIDs = append(userIDs, userID)
	}
	sort.Slice(userIDs, func(left, right int) bool { return userIDs[left] < userIDs[right] })
	result := make([]model.TradePaymentRecordPermission, 0, len(userIDs))
	for _, userID := range userIDs {
		result = append(result, model.TradePaymentRecordPermission{UserID: userID, Access: byUser[userID]})
	}
	return result, nil
}

func normalizeTradePIProfile(profile model.TradePIProfile) model.TradePIProfile {
	profile.CompanyName = strings.TrimSpace(profile.CompanyName)
	profile.Address = strings.TrimSpace(profile.Address)
	profile.ContactName = strings.TrimSpace(profile.ContactName)
	profile.Phone = strings.TrimSpace(profile.Phone)
	profile.Email = strings.TrimSpace(profile.Email)
	profile.TaxID = strings.TrimSpace(profile.TaxID)
	profile.BankName = strings.TrimSpace(profile.BankName)
	profile.BankAddress = strings.TrimSpace(profile.BankAddress)
	profile.AccountName = strings.TrimSpace(profile.AccountName)
	profile.AccountNumber = strings.TrimSpace(profile.AccountNumber)
	profile.SwiftCode = strings.ToUpper(strings.TrimSpace(profile.SwiftCode))
	profile.BeneficiaryAddress = strings.TrimSpace(profile.BeneficiaryAddress)
	if profile.BankDetailsImageAttachmentID != nil && *profile.BankDetailsImageAttachmentID <= 0 {
		profile.BankDetailsImageAttachmentID = nil
	}
	profile.BankDetailsImageURL = ""
	profile.DefaultNotes = strings.TrimSpace(profile.DefaultNotes)
	return profile
}

func (s *TradeService) hydrateTradePIProfile(profile *model.TradePIProfile) {
	if profile == nil || profile.BankDetailsImageAttachmentID == nil {
		return
	}
	profile.BankDetailsImageURL, _ = s.uploadSvc.GetFileURL(*profile.BankDetailsImageAttachmentID)
}

func (s *TradeService) canEditOrderLabels(userID int64, order *model.TradeOrder) (bool, error) {
	if order == nil || order.Stage == model.TradeStageCancelled {
		return false, nil
	}
	if admin, err := s.isAdmin(userID); err == nil && admin {
		return true, nil
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return false, err
	}
	if !s.canViewTradeOrder(userID, order, access) {
		return false, nil
	}
	if access.profile.CanViewAllOrders || order.OwnerID == userID {
		return true, nil
	}
	for _, stage := range []string{
		model.TradeStagePacking,
		model.TradeStageForwarder,
		model.TradeStageInspection,
		model.TradeStageReceiving,
		model.TradeStagePurchase,
		model.TradeStageShipment,
	} {
		allowed, _, err := s.canOperateStageForStage(userID, order, stage)
		if err != nil {
			return false, err
		}
		if allowed {
			return true, nil
		}
	}
	return false, nil
}

func (s *TradeService) UpdateLabelSettings(userID, orderID int64, request *model.UpdateTradeLabelSettingsRequest) (*model.TradeOrder, error) {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, err
	}
	allowed, err := s.canEditOrderLabels(userID, order)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, fmt.Errorf("没有修改该订单标签的权限")
	}
	if request == nil || request.WidthMM < 20 || request.HeightMM < 15 || request.WidthMM > 300 || request.HeightMM > 300 {
		return nil, fmt.Errorf("标签尺寸超出允许范围")
	}
	request.PaperSize = strings.ToUpper(strings.TrimSpace(request.PaperSize))
	if request.PaperSize == "" {
		request.PaperSize = "A4"
	}
	request.Orientation = strings.ToLower(strings.TrimSpace(request.Orientation))
	if request.Orientation != "portrait" && request.Orientation != "landscape" {
		return nil, fmt.Errorf("纸张方向仅支持纵向或横向")
	}
	if request.PaperWidthMM < 50 || request.PaperHeightMM < 50 || request.PaperWidthMM > 500 || request.PaperHeightMM > 500 {
		return nil, fmt.Errorf("纸张尺寸超出允许范围")
	}
	pageWidth, pageHeight := request.PaperWidthMM, request.PaperHeightMM
	if request.Orientation == "landscape" {
		pageWidth, pageHeight = pageHeight, pageWidth
	}
	offsetX := request.MarginLeftMM
	if request.OffsetXMM != nil {
		offsetX = *request.OffsetXMM
	}
	offsetY := request.MarginTopMM
	if request.OffsetYMM != nil {
		offsetY = *request.OffsetYMM
	}
	usableWidth := pageWidth - offsetX - request.MarginRightMM
	usableHeight := pageHeight - offsetY - request.MarginBottomMM
	columns := int((usableWidth + request.GapXMM) / (request.WidthMM + request.GapXMM))
	rows := int((usableHeight + request.GapYMM) / (request.HeightMM + request.GapYMM))
	if columns <= 0 || rows <= 0 {
		return nil, fmt.Errorf("当前标签、边距和纸张尺寸无法排入一张标签")
	}
	capacity := columns * rows
	if request.StartSlot >= capacity {
		request.StartSlot = capacity - 1
	}
	if offsetX+request.WidthMM > pageWidth || offsetY+request.HeightMM > pageHeight {
		return nil, fmt.Errorf("标签起始位置超出纸张范围")
	}
	if err := s.repo.UpdateLabelSettings(orderID, request); err != nil {
		return nil, err
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

func (s *TradeService) SaveOrderSKULabelScene(userID, orderID int64, sceneJSON json.RawMessage) (*model.TradeOrder, error) {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, err
	}
	allowed, err := s.canEditOrderLabels(userID, order)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, fmt.Errorf("没有保存该订单产品标签的权限")
	}
	trimmed := strings.TrimSpace(string(sceneJSON))
	if trimmed != "" && trimmed != "null" {
		if len(trimmed) > 2*1024*1024 {
			return nil, fmt.Errorf("产品标签画布数据过大")
		}
		if !strings.HasPrefix(trimmed, "{") || !json.Valid([]byte(trimmed)) {
			return nil, fmt.Errorf("产品标签画布数据格式无效")
		}
	}
	if err := s.repo.UpdateOrderSKULabelScene(orderID, []byte(trimmed)); err != nil {
		return nil, err
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

func (s *TradeService) canUploadOrderPhotos(userID int64, order *model.TradeOrder) (bool, error) {
	if order == nil || order.Stage == model.TradeStageCancelled {
		return false, nil
	}
	if admin, err := s.isAdmin(userID); err == nil && admin {
		return true, nil
	}
	if order.OwnerID == userID {
		return true, nil
	}
	for _, stage := range []string{model.TradeStageInspection, model.TradeStagePacking, model.TradeStageForwarder, model.TradeStageReceiving, model.TradeStageShipment} {
		allowed, _, err := s.canOperateStageForStage(userID, order, stage)
		if err != nil {
			return false, err
		}
		if allowed {
			return true, nil
		}
	}
	return false, nil
}

func normalizeTradePhotoCategory(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case model.TradePhotoCategoryPacking:
		return model.TradePhotoCategoryPacking
	default:
		return model.TradePhotoCategoryProduct
	}
}

// resolveInspectionPhotoTargetItemID resolves which order item a product-category
// inspection photo should sync with: keeps an explicit order_item_id, or when
// omitted on a single-active-item order auto-binds to that sole active item.
// Packing photos are never auto-bound to an item.
func resolveInspectionPhotoTargetItemID(items []model.TradeOrderItem, requested *int64, category string) *int64 {
	if category == model.TradePhotoCategoryPacking {
		return requested
	}
	if requested != nil && *requested > 0 {
		return requested
	}
	active := tradeActiveItems(items)
	if len(active) == 1 && active[0].ID > 0 {
		id := active[0].ID
		return &id
	}
	return nil
}

func (s *TradeService) UploadInspectionPhoto(userID, orderID int64, itemID *int64, note, photoCategory string, file multipart.File, header *multipart.FileHeader) (*model.TradeInspectionPhoto, error) {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	if order.Stage == model.TradeStageCancelled {
		return nil, fmt.Errorf("已取消的业务单无法上传照片")
	}
	allowed, err := s.canUploadOrderPhotos(userID, order)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, fmt.Errorf("只有质检、装箱、仓库岗位或业务负责人可以上传实拍/装箱照片")
	}
	if itemID != nil {
		belongs, belongsErr := s.repo.OrderItemBelongsToOrder(orderID, *itemID)
		if belongsErr != nil {
			return nil, belongsErr
		}
		if !belongs {
			return nil, fmt.Errorf("所选产品不属于当前业务单")
		}
	}
	category := normalizeTradePhotoCategory(photoCategory)
	items, _ := s.repo.ListOrderItems(orderID)
	targetItemID := resolveInspectionPhotoTargetItemID(items, itemID, category)

	attachment, err := s.uploadSvc.Upload(file, header, userID)
	if err != nil {
		return nil, err
	}
	inspMime := strings.ToLower(strings.TrimSpace(strings.Split(attachment.MimeType, ";")[0]))
	if !isSafeRasterImageMime(inspMime) {
		_ = s.uploadSvc.DeleteFile(attachment.ID)
		return nil, fmt.Errorf("质检附件仅支持 PNG/JPEG/WebP/GIF 图片")
	}
	// Auto-name uploaded inspection/packing photos using the linked order's
	// SKU(s) + random suffix so searching any model in Gallery finds them immediately.
	skus := extractSKUsFromOrderItems(items, targetItemID)
	if len(skus) > 0 {
		_, _, _, _ = s.renameAttachmentWithOrderSKUs(attachment.ID, skus, false)
	}
	directoryID, dirErr := s.ensureOrderGalleryDirectory(order, userID)
	if dirErr != nil {
		_ = s.uploadSvc.DeleteFile(attachment.ID)
		return nil, dirErr
	}
	effectiveAttachmentID, duplicate, err := s.uploadSvc.SaveOrderImageToGallery(attachment.ID, directoryID, userID)
	if err != nil {
		_ = s.uploadSvc.DeleteFile(attachment.ID)
		return nil, err
	}
	if duplicate && effectiveAttachmentID != attachment.ID {
		_ = s.uploadSvc.DeleteFile(attachment.ID)
		if len(skus) > 0 {
			_, _, _, _ = s.renameAttachmentWithOrderSKUs(effectiveAttachmentID, skus, false)
		}
	}
	photo := &model.TradeInspectionPhoto{
		OrderID: orderID, OrderItemID: targetItemID, AttachmentID: effectiveAttachmentID,
		GalleryDirectoryID: directoryID, Note: strings.TrimSpace(note),
		PhotoCategory: category, UploadedBy: userID,
	}
	if err := s.repo.CreateInspectionPhoto(photo); err != nil {
		return nil, err
	}
	if targetItemID != nil {
		for _, item := range items {
			if item.ID == *targetItemID {
				lineNo := item.LineNo
				photo.OrderItemLineNo = &lineNo
				photo.SKU = item.SKU
				break
			}
		}
	}
	if user, userErr := s.userRepo.GetByID(userID); userErr == nil && user != nil {
		photo.UploadedByName = user.Username
	}
	canonical, _ := s.uploadSvc.GetAttachment(effectiveAttachmentID)
	if canonical != nil {
		photo.Filename = canonical.Filename
	}
	photo.AttachmentURL, _ = s.uploadSvc.GetFileURL(effectiveAttachmentID)
	photo.ThumbnailURL = s.uploadSvc.GetThumbnailURL(effectiveAttachmentID, 480)
	s.notifyOrderUpdated(orderID)
	return photo, nil
}

func (s *TradeService) LinkInspectionPhotos(userID, orderID int64, request *model.LinkTradeInspectionPhotosRequest) (*model.TradeOrder, error) {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	allowed, err := s.canUploadOrderPhotos(userID, order)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, fmt.Errorf("当前没有关联实拍/装箱图片的权限")
	}
	if request == nil || len(request.AttachmentIDs) == 0 {
		return nil, fmt.Errorf("请选择至少一张图库图片")
	}
	if request.OrderItemID != nil {
		belongs, belongsErr := s.repo.OrderItemBelongsToOrder(orderID, *request.OrderItemID)
		if belongsErr != nil {
			return nil, belongsErr
		}
		if !belongs {
			return nil, fmt.Errorf("所选产品不属于当前业务单")
		}
	}
	category := normalizeTradePhotoCategory(request.PhotoCategory)
	orderItems, _ := s.repo.ListOrderItems(orderID)
	targetItemID := resolveInspectionPhotoTargetItemID(orderItems, request.OrderItemID, category)
	linkedSKUs := extractSKUsFromOrderItems(orderItems, targetItemID)
	seen := make(map[int64]struct{}, len(request.AttachmentIDs))
	for _, attachmentID := range request.AttachmentIDs {
		if attachmentID <= 0 {
			continue
		}
		if _, duplicate := seen[attachmentID]; duplicate {
			continue
		}
		seen[attachmentID] = struct{}{}
		allowed, err := s.uploadSvc.CanAccessGalleryImage(userID, attachmentID)
		if err != nil {
			return nil, err
		}
		if !allowed {
			return nil, fmt.Errorf("图库图片 #%d 不存在或无权访问", attachmentID)
		}
		attachment, err := s.uploadSvc.GetAttachment(attachmentID)
		if err != nil || !strings.HasPrefix(strings.ToLower(attachment.MimeType), "image/") {
			return nil, fmt.Errorf("图库资源 #%d 不是有效图片", attachmentID)
		}
		photo := &model.TradeInspectionPhoto{
			OrderID: orderID, OrderItemID: targetItemID, AttachmentID: attachmentID,
			Note: strings.TrimSpace(request.Note),
			PhotoCategory: category, UploadedBy: userID,
		}
		if err := s.repo.CreateInspectionPhoto(photo); err != nil {
			return nil, err
		}
		if len(linkedSKUs) > 0 {
			if canManage, mErr := s.uploadSvc.CanManageGalleryImage(userID, attachmentID); mErr == nil && canManage {
				_, _, _, _ = s.renameAttachmentWithOrderSKUs(attachmentID, linkedSKUs, false)
			}
		}
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

// SetOrderPackingPhotos selects which already-uploaded order photos belong in
// the "装箱完成图（箱子+标签）" slot and leaves the rest as product photos.
func (s *TradeService) SetOrderPackingPhotos(userID, orderID int64, attachmentIDs []int64) (*model.TradeOrder, error) {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	if order.Stage == model.TradeStageCancelled {
		return nil, fmt.Errorf("已取消的业务单无法调整装箱图片")
	}
	allowed, err := s.canUploadOrderPhotos(userID, order)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, fmt.Errorf("只有质检、装箱、仓库岗位、订单负责人或管理员可以管理装箱图片")
	}
	dedup := make([]int64, 0, len(attachmentIDs))
	seen := make(map[int64]struct{}, len(attachmentIDs))
	for _, id := range attachmentIDs {
		if id <= 0 {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		dedup = append(dedup, id)
	}
	if err := s.repo.SetOrderPackingPhotos(orderID, userID, dedup); err != nil {
		return nil, err
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

func (s *TradeService) UpdatePackingGroups(userID, orderID int64, request *model.UpdateTradePackingGroupsRequest) (*model.TradeOrder, error) {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	allowed, _, err := s.canOperateStageForStage(userID, order, model.TradeStagePacking)
	if err != nil {
		return nil, err
	}
	if !allowed || order.Stage != model.TradeStagePacking {
		return nil, fmt.Errorf("当前没有编辑装箱组合的权限")
	}
	if request == nil || len(request.Groups) == 0 {
		return nil, fmt.Errorf("请至少添加一个装箱组合")
	}
	items, err := s.repo.ListOrderItems(orderID)
	if err != nil {
		return nil, err
	}
	itemByID := make(map[int64]model.TradeOrderItem, len(items))
	for _, item := range items {
		itemByID[item.ID] = item
	}
	packedTotals := make(map[int64]float64)
	groups := make([]model.TradePackingGroup, 0, len(request.Groups))
	for groupIndex, input := range request.Groups {
		if input.LengthCM <= 0 || input.WidthCM <= 0 || input.HeightCM <= 0 || input.WeightKG <= 0 {
			return nil, fmt.Errorf("第 %d 个箱组请填写有效的长、宽、高和实际重量", groupIndex+1)
		}
		if input.Copies <= 0 {
			return nil, fmt.Errorf("第 %d 个箱组的箱数必须大于零", groupIndex+1)
		}
		group := model.TradePackingGroup{
			OrderID: orderID, GroupNo: groupIndex + 1, LengthCM: input.LengthCM, WidthCM: input.WidthCM,
			HeightCM: input.HeightCM, WeightKG: input.WeightKG,
			VolumetricWeightKG: input.LengthCM * input.WidthCM * input.HeightCM / 5000,
			Copies:             input.Copies, Notes: strings.TrimSpace(input.Notes), Items: []model.TradePackingGroupItem{},
		}
		seenItems := make(map[int64]struct{}, len(input.Items))
		for _, itemInput := range input.Items {
			item, exists := itemByID[itemInput.OrderItemID]
			if !exists {
				return nil, fmt.Errorf("第 %d 个箱组包含不属于订单的产品", groupIndex+1)
			}
			if _, duplicate := seenItems[item.ID]; duplicate {
				return nil, fmt.Errorf("第 %d 个箱组中产品 %s 重复", groupIndex+1, firstNonEmptyTrade(item.SKU, item.ProductName))
			}
			if itemInput.Quantity <= 0 {
				return nil, fmt.Errorf("第 %d 个箱组的产品数量必须大于零", groupIndex+1)
			}
			seenItems[item.ID] = struct{}{}
			packedTotals[item.ID] += itemInput.Quantity * float64(input.Copies)
			group.Items = append(group.Items, model.TradePackingGroupItem{
				OrderItemID: item.ID, LineNo: item.LineNo, SKU: item.SKU,
				ProductName: item.ProductName, Quantity: itemInput.Quantity,
			})
		}
		groups = append(groups, group)
	}
	for _, item := range items {
		expected := firstNonZeroTrade(item.AcceptedQuantity, item.ReceivedQuantity, item.Quantity)
		if packedTotals[item.ID] > expected+0.000001 {
			return nil, fmt.Errorf("产品 %s 的装箱数量 %.2f 超过可装数量 %.2f", firstNonEmptyTrade(item.SKU, item.ProductName), packedTotals[item.ID], expected)
		}
	}
	if err := s.repo.ReplacePackingGroups(orderID, groups); err != nil {
		return nil, err
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

func (s *TradeService) ReturnOrderToPurchase(userID, orderID int64, request *model.ReturnTradeOrderToPurchaseRequest) (*model.TradeOrder, error) {
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	if request == nil || strings.TrimSpace(request.Reason) == "" {
		return nil, fmt.Errorf("请填写采购或发货异常原因")
	}
	if !s.Modules().Purchase {
		return nil, fmt.Errorf("采购模块未开启，无法退回采购")
	}
	if order.Stage == model.TradeStageInquiry || order.Stage == model.TradeStageSupplierQuote ||
		order.Stage == model.TradeStageQuotation || order.Stage == model.TradeStagePurchase ||
		order.Stage == model.TradeStageCancelled {
		return nil, fmt.Errorf("当前阶段不能发起重新采购")
	}
	if order.Stage == model.TradeStageCompleted {
		if admin, aErr := s.isAdmin(userID); aErr != nil || !admin {
			return nil, fmt.Errorf("已完成订单仅管理员可发起异常退回采购")
		}
	}
	allowed, _, err := s.canOperateStage(userID, order)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, fmt.Errorf("只有当前环节负责人、业务负责人或管理员可以退回采购")
	}
	prevStage := order.Stage
	reason := strings.TrimSpace(request.Reason)
	if err := s.repo.MarkOrderForRepurchase(orderID, userID, prevStage, reason); err != nil {
		return nil, err
	}
	order.Stage = model.TradeStagePurchase
	s.notifyStageAssigneesWithContext(order, model.TradeStagePurchase, "采购异常待重新处理："+reason, tradeStageNotifyOptions{
		ActorID:      userID,
		FromStage:    prevStage,
		Action:       "rework",
		ChangeDetail: reason,
	})
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

func setTradeWorkflowValue(item *model.TradeOrderItem, key string, value any) {
	if item.WorkflowData == nil {
		item.WorkflowData = map[string]any{}
	}
	item.WorkflowData[key] = value
}

func (s *TradeService) enrichOrderPermissions(userID int64, order *model.TradeOrder) {
	s.enrichOrderPermissionsWith(newTradeStageLookup(s), userID, order)
}

func (s *TradeService) enrichOrderPermissionsWith(lookup *tradeStageLookup, userID int64, order *model.TradeOrder) {
	if order == nil {
		return
	}
	if order.Stage == model.TradeStageCancelled {
		order.CanOperateStage = false
		order.RequiredPositionCode = ""
		order.RequiredPositionName = "已取消"
		order.NextStage = ""
		order.PrevStage = ""
		order.AdvanceBlockers = nil
		order.CanAdvance = false
		order.CanReturn = false
		return
	}
	allowed, position, err := lookup.canOperateStage(userID, order, order.Stage)
	if err == nil {
		order.CanOperateStage = allowed
		if position != nil {
			order.RequiredPositionCode = position.Code
			order.RequiredPositionName = position.Name
		}
	}
	modules := tradeModulesForOrder(order, lookup.tradeModules())
	order.NextStage = ""
	if order.Stage != model.TradeStageCancelled {
		order.NextStage = nextEnabledTradeStage(order.Stage, modules)
	}
	order.PrevStage = prevEnabledTradeStage(order.Stage, modules)
	order.AdvanceBlockers = nil
	if order.Items != nil {
		order.AdvanceBlockers = tradeOrderAdvanceBlockersWith(order, modules)
	}
	order.CanAdvance = allowed && order.NextStage != "" && len(order.AdvanceBlockers) == 0
	order.CanReturn = allowed && order.PrevStage != ""
}

func (s *TradeService) loadTradeOrderAdvanceBlockers(order *model.TradeOrder) ([]string, error) {
	if order == nil || order.ID <= 0 {
		return []string{"业务单数据不完整"}, nil
	}
	if order.Items == nil {
		items, err := s.repo.ListOrderItems(order.ID)
		if err != nil {
			return nil, err
		}
		order.Items = items
	}
	switch order.Stage {
	case model.TradeStageSupplierQuote:
		if order.SupplierQuotes == nil {
			quotes, err := s.repo.ListSupplierQuotes(order.ID)
			if err != nil {
				return nil, err
			}
			order.SupplierQuotes = quotes
		}
	case model.TradeStageQuotation, model.TradeStagePurchase:
		if order.CustomerQuotes == nil {
			quotes, err := s.repo.ListCustomerQuoteRounds(order.ID)
			if err != nil {
				return nil, err
			}
			order.CustomerQuotes = quotes
		}
	case model.TradeStageInspection:
		if order.InspectionPhotos == nil {
			photos, err := s.repo.ListInspectionPhotos(order.ID)
			if err != nil {
				return nil, err
			}
			order.InspectionPhotos = dedupeTradeInspectionPhotos(photos)
		}
		if !tradeOrderHasAnySyncedPhoto(order) && len(order.Items) > 0 {
			if itemImages, err := s.repo.ListItemImagesByOrder(order.ID, false); err == nil && len(itemImages) > 0 {
				byItem := make(map[int64][]model.TradeItemImage, len(order.Items))
				for _, img := range itemImages {
					byItem[img.OrderItemID] = append(byItem[img.OrderItemID], img)
				}
				for idx := range order.Items {
					order.Items[idx].Images = dedupeTradeItemImages(byItem[order.Items[idx].ID])
				}
			}
		}
	case model.TradeStageForwarder:
		if order.Shipment == nil {
			shipment, err := s.repo.GetShipment(order.ID)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return nil, err
			}
			order.Shipment = shipment
		}
	case model.TradeStageShipment:
		if order.Shipment == nil {
			shipment, err := s.repo.GetShipment(order.ID)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return nil, err
			}
			order.Shipment = shipment
		}
		if order.Parcels == nil {
			parcels, err := s.repo.ListParcels(order.ID)
			if err != nil {
				return nil, err
			}
			order.Parcels = parcels
		}
		if order.PackingGroups == nil {
			groups, err := s.repo.ListPackingGroups(order.ID)
			if err != nil {
				return nil, err
			}
			order.PackingGroups = groups
		}
	}
	return tradeOrderAdvanceBlockersWith(order, tradeModulesForOrder(order, s.Modules())), nil
}

// Direct imports and direct manual deal orders have no accepted ERP quote.
func tradeDirectImport(order *model.TradeOrder) bool {
	if order == nil || order.DealDate == nil || len(order.CustomerQuotes) != 0 {
		return false
	}
	if order.Source == "ordoro" {
		return order.PricingMode == model.TradePricingModeOrdoroBundled
	}
	if order.Source == "excel_import" || order.Source == "manual" {
		return true
	}
	if order.Source == "ai_import" {
		for _, item := range order.Items {
			if item.WorkflowData["paid_contract"] == true {
				return true
			}
		}
	}
	return false
}

func tradeOrderAdvanceBlockers(order *model.TradeOrder) []string {
	return tradeOrderAdvanceBlockersWith(order, model.AllTradeModules())
}

// tradeOrderAdvanceBlockersWith skips the checks of a switched-off stage, so an
// order left there (e.g. an old quote) can move on to the next enabled stage.
func tradeOrderAdvanceBlockersWith(order *model.TradeOrder, modules model.TradeModules) []string {
	if order == nil {
		return []string{"业务单数据不完整"}
	}
	items := order.Items
	if len(items) == 0 {
		return []string{"至少需要一项有效产品"}
	}
	blockers := make([]string, 0, 3)
	if order.Source == "ai_import" && order.DataStatus == "importing" {
		blockers = append(blockers, "AI 导入仍在处理中，请等待系统完成导入")
	}
	if order.Source == "ai_import" && len(order.AIMissingFields) > 0 {
		labels := order.AIMissingFields
		if len(labels) > 5 {
			labels = append(append([]string{}, labels[:5]...), "等")
		}
		blockers = append(blockers, "AI 导入订单仍有待补字段："+strings.Join(labels, "、"))
	}
	if order.Stage != model.TradeStageInquiry && order.Stage != model.TradeStageCancelled && len(tradeActiveItems(items)) == 0 {
		blockers = append(blockers, "没有需要继续处理的产品（全部无法报价或客户未采购），请恢复至少一项产品或取消订单")
	}
	if !modules.StageEnabled(order.Stage) {
		return blockers
	}
	switch order.Stage {
	case model.TradeStageInquiry:
		if labels := tradeMissingItemLabels(items, func(item model.TradeOrderItem) bool {
			return (strings.TrimSpace(item.SKU) == "" && strings.TrimSpace(item.ProductName) == "") || item.Quantity <= 0
		}); labels != "" {
			blockers = append(blockers, "SKU 或询价数量不完整："+labels)
		}
	case model.TradeStageSupplierQuote:
		selected := make(map[int64]bool, len(order.SupplierQuotes))
		for _, quote := range order.SupplierQuotes {
			if quote.IsSelected {
				selected[quote.OrderItemID] = true
			}
		}
		if labels := tradeMissingItemLabels(items, func(item model.TradeOrderItem) bool {
			return !selected[item.ID]
		}); labels != "" {
			blockers = append(blockers, "尚未采用供应商报价："+labels)
		}
	case model.TradeStageQuotation:
		accepted := false
		for _, quote := range order.CustomerQuotes {
			if quote.Status == "accepted" {
				accepted = true
				if !strings.EqualFold(quote.Currency, "CNY") && quote.ExchangeRateCNY <= 0 {
					blockers = append(blockers, "客户已接受的报价缺少兑人民币汇率")
				}
				break
			}
		}
		if !accepted {
			blockers = append(blockers, "尚未有客户接受的对客报价；如客户砍价，请记录反馈并创建下一轮报价")
		}
	case model.TradeStagePurchase:
		if labels := tradeMissingItemLabels(items, func(item model.TradeOrderItem) bool {
			return tradeItemPurchaseStatus(&item) == tradePurchasePartial
		}); labels != "" {
			blockers = append(blockers, "部分采购尚未采齐："+labels)
		}
		if modules.Quotation && !tradeDirectImport(order) && !tradeOrderHasPaidContract(order) {
			if labels := tradeMissingItemLabels(items, func(item model.TradeOrderItem) bool {
				status := tradeItemPurchaseStatus(&item)
				if status == tradePurchasePartial {
					return false
				}
				return strings.TrimSpace(item.SupplierName) == "" || item.PurchasePrice <= 0 || !tradePurchaseStatusReady(status)
			}); labels != "" {
				blockers = append(blockers, "请补齐供应商、采购单价并标记已采购："+labels)
			}
			break
		}
		// Without quoting only the purchase status matters; "没买到" lines
		// are already left out of the order.
		if labels := tradeMissingItemLabels(items, func(item model.TradeOrderItem) bool {
			status := tradeItemPurchaseStatus(&item)
			if status == tradePurchasePartial {
				return false
			}
			return !tradePurchaseStatusReady(status)
		}); labels != "" {
			blockers = append(blockers, "请填写采购单价或确认已采购："+labels)
		}
	case model.TradeStageReceiving:
		if labels := tradeMissingItemLabels(items, func(item model.TradeOrderItem) bool {
			effectiveQty := math.Max(0, item.Quantity-item.CancelledQuantity)
			return item.ReceivedQuantity < effectiveQty
		}); labels != "" {
			blockers = append(blockers, "尚未登记全部到货数量："+labels)
		}
	case model.TradeStageInspection:
		if labels := tradeMissingItemLabels(items, func(item model.TradeOrderItem) bool {
			expected := item.ReceivedQuantity
			if !modules.Receiving && expected <= 0 {
				expected = math.Max(0, item.Quantity-item.CancelledQuantity)
			}
			return expected <= 0 || item.AcceptedQuantity < expected
		}); labels != "" {
			blockers = append(blockers, "尚未完成质检合格数量："+labels)
		}
		if !tradeOrderHasAnySyncedPhoto(order) {
			blockers = append(blockers, "至少上传一张关联订单的质检照片")
		}
	case model.TradeStagePacking:
		if labels := tradeMissingItemLabels(items, func(item model.TradeOrderItem) bool {
			effectiveQty := math.Max(0, item.Quantity-item.CancelledQuantity)
			expected := firstNonZeroTrade(item.AcceptedQuantity, item.ReceivedQuantity, effectiveQty)
			return item.PackedQuantity < expected || item.CartonCount <= 0
		}); labels != "" {
			blockers = append(blockers, "尚未完成装箱数量或箱数："+labels)
		}
	case model.TradeStageForwarder:
		blockers = append(blockers, tradeForwarderBlockers(order)...)
	case model.TradeStageShipment:
		if len(order.Parcels) > 0 {
			blockers = append(blockers, tradeParcelBlockers(order.Parcels, order.PackingGroups)...)
		} else {
			shipment := order.Shipment
			if shipment == nil {
				blockers = append(blockers, "请添加发货包裹，填写物流公司和单号")
				break
			}
			if strings.TrimSpace(shipment.Carrier) == "" {
				blockers = append(blockers, "请选择物流公司")
			}
			if strings.TrimSpace(shipment.BookingNo) == "" {
				blockers = append(blockers, "请填写物流订单号")
			}
			if normalizeTradeShippingStatus(shipment.ShippingStatus) != "已发货" {
				blockers = append(blockers, "物流状态更新为“已发货”后才能完成订单")
			}
		}
		if order.FreightMode == "quoted" {
			freightConfirmed := tradeOrderActualFreightConfirmed(order)
			if len(order.Parcels) > 0 {
				totalParcelFreight := 0.0
				missingParcelRate := false
				for _, parcel := range order.Parcels {
					if parcel.ActualFreightAmount > 0 {
						totalParcelFreight += parcel.ActualFreightAmount
						if !strings.EqualFold(parcel.ActualFreightCurrency, "CNY") && parcel.ActualFreightToCNYRate <= 0 {
							missingParcelRate = true
						}
					}
				}
				if totalParcelFreight <= 0 && !freightConfirmed {
					blockers = append(blockers, "我方已向客户报价运费，请在包裹中填写最终实际运费")
				} else if missingParcelRate {
					blockers = append(blockers, "请填写包裹实际运费兑人民币汇率")
				}
			} else if shipment := order.Shipment; shipment != nil {
				if shipment.ActualFreightAmount <= 0 && !freightConfirmed {
					blockers = append(blockers, "我方已向客户报价运费，请填写最终实际运费")
				} else if shipment.ActualFreightAmount > 0 && !strings.EqualFold(shipment.ActualFreightCurrency, "CNY") && shipment.ActualFreightToCNYRate <= 0 {
					blockers = append(blockers, "请填写实际运费兑人民币汇率")
				}
			}
		}
	}
	return blockers
}

const (
	tradePurchasePending   = "待采购"
	tradePurchasePartial   = "部分采购"
	tradePurchaseBought    = "已采购"
	tradePurchaseNotBought = "没买到"
)

// normalizeTradePurchaseStatus maps every purchase status, including the
// older 已下单/生产中/已完成, onto 待采购 / 部分采购 / 已采购 / 没买到.
func normalizeTradePurchaseStatus(status string) string {
	switch strings.TrimSpace(status) {
	case tradePurchaseBought, "已下单", "生产中", "已完成":
		return tradePurchaseBought
	case tradePurchasePartial:
		return tradePurchasePartial
	case tradePurchaseNotBought:
		return tradePurchaseNotBought
	default:
		return tradePurchasePending
	}
}

func tradePurchaseStatusReady(status string) bool {
	return normalizeTradePurchaseStatus(status) == tradePurchaseBought
}

// setTradeItemNotBought leaves a line the purchaser could not buy out of the
// order (the customer is refunded for it); undoing it brings the line back.
// Lines excluded for other reasons, such as supplier quoting, are untouched.
func setTradeItemNotBought(item *model.TradeOrderItem, notBought bool) {
	reason := tradeWorkflowString(item, tradeItemUnavailableReasonKey)
	if notBought {
		setTradeWorkflowValue(item, tradeItemUnavailableKey, true)
		setTradeWorkflowValue(item, tradeItemUnavailableReasonKey, tradePurchaseNotBought)
		setTradeWorkflowValue(item, tradeItemUnavailableAtKey, time.Now().Format(time.RFC3339))
		return
	}
	if reason == tradePurchaseNotBought {
		delete(item.WorkflowData, tradeItemUnavailableKey)
		delete(item.WorkflowData, tradeItemUnavailableReasonKey)
		delete(item.WorkflowData, tradeItemUnavailableAtKey)
	}
}

func tradeMissingItemLabels(items []model.TradeOrderItem, missing func(model.TradeOrderItem) bool) string {
	labels := make([]string, 0, 3)
	total := 0
	for _, item := range items {
		if tradeItemExcluded(&item) || (item.Quantity > 0 && item.CancelledQuantity >= item.Quantity) || !missing(item) {
			continue
		}
		total++
		if len(labels) >= 3 {
			continue
		}
		name := firstNonEmptyTrade(item.SKU, item.ProductName, fmt.Sprintf("第 %d 行", item.LineNo))
		labels = append(labels, fmt.Sprintf("%d. %s", item.LineNo, name))
	}
	if total == 0 {
		return ""
	}
	result := strings.Join(labels, "、")
	if total > len(labels) {
		result += fmt.Sprintf(" 等 %d 项", total)
	}
	return result
}

func (s *TradeService) canOperateStage(userID int64, order *model.TradeOrder) (bool, *model.TradePosition, error) {
	if order == nil {
		return false, nil, fmt.Errorf("业务单不能为空")
	}
	return s.canOperateStageForStage(userID, order, order.Stage)
}

func (s *TradeService) canOperateStageForStage(userID int64, order *model.TradeOrder, stage string) (bool, *model.TradePosition, error) {
	return newTradeStageLookup(s).canOperateStage(userID, order, stage)
}

// tradeStageLookup remembers the permission lookups of one request, so a list
// of orders resolves them once instead of once per row.
type tradeStageLookup struct {
	svc                 *TradeService
	admins              map[int64]tradeLookupBool
	positions           map[string]tradeLookupPosition
	allPositionsLoaded  bool
	memberships         map[[2]int64]tradeLookupBool
	userPositionsLoaded map[int64]bool
	members             map[int64]tradeLookupUserIDs
	modules             *model.TradeModules
}

func (l *tradeStageLookup) tradeModules() model.TradeModules {
	if l.modules == nil {
		modules := l.svc.Modules()
		l.modules = &modules
	}
	return *l.modules
}

type tradeLookupBool struct {
	value bool
	err   error
}

type tradeLookupPosition struct {
	position *model.TradePosition
	err      error
}

type tradeLookupUserIDs struct {
	userIDs []int64
	err     error
}

func newTradeStageLookup(svc *TradeService) *tradeStageLookup {
	return &tradeStageLookup{
		svc:                 svc,
		admins:              map[int64]tradeLookupBool{},
		positions:           map[string]tradeLookupPosition{},
		memberships:         map[[2]int64]tradeLookupBool{},
		userPositionsLoaded: map[int64]bool{},
		members:             map[int64]tradeLookupUserIDs{},
	}
}

func newTradeStageLookupFromAccess(svc *TradeService, userID int64, access *tradeUserAccess) *tradeStageLookup {
	lookup := newTradeStageLookup(svc)
	if access == nil {
		return lookup
	}
	lookup.admins[userID] = tradeLookupBool{value: access.profile.IsAdmin}
	if access.positionIDs != nil {
		for posID := range access.positionIDs {
			lookup.memberships[[2]int64{userID, posID}] = tradeLookupBool{value: true}
		}
		lookup.userPositionsLoaded[userID] = true
	}
	return lookup
}

func (l *tradeStageLookup) isAdmin(userID int64) (bool, error) {
	cached, ok := l.admins[userID]
	if !ok {
		cached.value, cached.err = l.svc.isAdmin(userID)
		l.admins[userID] = cached
	}
	return cached.value, cached.err
}

func (l *tradeStageLookup) seedPositions(positions []model.TradePosition) {
	for i := range positions {
		pos := positions[i]
		memberIDs := make([]int64, 0, len(pos.Members))
		for _, m := range pos.Members {
			memberIDs = append(memberIDs, m.UserID)
		}
		l.members[pos.ID] = tradeLookupUserIDs{userIDs: memberIDs}
		if !pos.Enabled {
			continue
		}
		if _, exists := l.positions[pos.Stage]; !exists {
			copied := pos
			l.positions[pos.Stage] = tradeLookupPosition{position: &copied}
		}
	}
	l.allPositionsLoaded = true
}

func (l *tradeStageLookup) positionForStage(stage string) (*model.TradePosition, error) {
	cached, ok := l.positions[stage]
	if !ok {
		if l.allPositionsLoaded {
			return nil, sql.ErrNoRows
		}
		if l.svc == nil || l.svc.repo == nil {
			return nil, sql.ErrNoRows
		}
		cached.position, cached.err = l.svc.repo.PositionForStage(stage)
		l.positions[stage] = cached
	}
	return cached.position, cached.err
}

func (l *tradeStageLookup) userHasPosition(userID, positionID int64) (bool, error) {
	key := [2]int64{userID, positionID}
	cached, ok := l.memberships[key]
	if !ok {
		if l.userPositionsLoaded[userID] {
			return false, nil
		}
		cached.value, cached.err = l.svc.repo.UserHasPosition(userID, positionID)
		l.memberships[key] = cached
	}
	return cached.value, cached.err
}

func (l *tradeStageLookup) positionUserIDs(positionID int64) ([]int64, error) {
	cached, ok := l.members[positionID]
	if !ok {
		cached.userIDs, cached.err = l.svc.repo.PositionUserIDs(positionID)
		l.members[positionID] = cached
	}
	return cached.userIDs, cached.err
}

func (l *tradeStageLookup) canOperateStage(userID int64, order *model.TradeOrder, stage string) (bool, *model.TradePosition, error) {
	admin, err := l.isAdmin(userID)
	if err != nil {
		return false, nil, err
	}
	position, positionErr := l.positionForStage(stage)
	if admin {
		if positionErr != nil && !errors.Is(positionErr, sql.ErrNoRows) {
			return false, nil, positionErr
		}
		return true, position, nil
	}
	managerPosition, managerErr := l.positionForStage(model.TradeStageCompleted)
	if managerErr == nil {
		isManager, checkErr := l.userHasPosition(userID, managerPosition.ID)
		if checkErr != nil {
			return false, position, checkErr
		}
		if isManager {
			return true, position, nil
		}
	}
	if errors.Is(positionErr, sql.ErrNoRows) {
		return order.OwnerID == userID, nil, nil
	}
	if positionErr != nil {
		return false, nil, positionErr
	}
	// The inquiry belongs to its salesperson; other members of the sales
	// position must not edit or advance a colleague's inquiry.
	if stage == model.TradeStageInquiry {
		return order.OwnerID == userID, position, nil
	}
	// On customer quotation, the order's own salesperson can always quote and
	// follow up even if their account wasn't separately tagged with `quotation`.
	if stage == model.TradeStageQuotation && order.OwnerID == userID {
		return true, position, nil
	}
	userIDs, err := l.positionUserIDs(position.ID)
	if err != nil {
		return false, position, err
	}
	// For supplier quoting and purchasing, dual-tagged sales/quotation users
	// (non-admin/non-manager) must never operate supplier pricing stages so
	// selling-price and purchase-cost roles stay strictly mutually exclusive.
	if stage == model.TradeStageSupplierQuote || stage == model.TradeStagePurchase {
		if salesPos, sErr := l.positionForStage(model.TradeStageInquiry); sErr == nil && salesPos != nil {
			if hasSales, checkErr := l.userHasPosition(userID, salesPos.ID); checkErr != nil {
				return false, position, checkErr
			} else if hasSales {
				return false, position, nil
			}
		}
		if quotePos, qErr := l.positionForStage(model.TradeStageQuotation); qErr == nil && quotePos != nil {
			if hasQuotation, checkErr := l.userHasPosition(userID, quotePos.ID); checkErr != nil {
				return false, position, checkErr
			} else if hasQuotation {
				return false, position, nil
			}
		}
	}
	// For supplier quoting, BOTH `sourcing` and `purchasing` positions may quote
	// (while salespersons without admin/manager are never granted supplier quote
	// access via fallback).
	if stage == model.TradeStageSupplierQuote {
		hasSourcing, err := l.userHasPosition(userID, position.ID)
		if err != nil {
			return false, position, err
		}
		if hasSourcing {
			return true, position, nil
		}
		if purchasePos, pErr := l.positionForStage(model.TradeStagePurchase); pErr == nil && purchasePos != nil {
			hasPurchasing, pCheckErr := l.userHasPosition(userID, purchasePos.ID)
			if pCheckErr != nil {
				return false, position, pCheckErr
			}
			if hasPurchasing {
				return true, position, nil
			}
		}
		return false, position, nil
	}
	if len(userIDs) == 0 {
		return order.OwnerID == userID, position, nil
	}
	hasPosition, err := l.userHasPosition(userID, position.ID)
	return hasPosition, position, err
}

type tradeStageNotifyOptions struct {
	ActorID      int64
	FromStage    string
	Action       string // "return" | "rework" | "advance" | "restore" | "create" | "convert" | "import"
	ChangeDetail string
}

func (s *TradeService) resolveUsernames(userIDs []int64) map[int64]string {
	result := make(map[int64]string, len(userIDs))
	if s.userRepo == nil || len(userIDs) == 0 {
		return result
	}
	unique := make([]int64, 0, len(userIDs))
	seen := make(map[int64]struct{}, len(userIDs))
	for _, id := range userIDs {
		if id <= 0 {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		unique = append(unique, id)
	}
	if len(unique) == 0 {
		return result
	}
	if names, err := s.userRepo.GetUsernamesByIDs(unique); err == nil {
		return names
	}
	return result
}

func (s *TradeService) resolveActorPositionSummary(actorID int64) string {
	if actorID <= 0 || s.repo == nil {
		return ""
	}
	positions, err := s.repo.ListUserPositions(actorID)
	if err == nil && len(positions) > 0 {
		names := make([]string, 0, len(positions))
		for _, pos := range positions {
			if name := strings.TrimSpace(pos.Name); name != "" {
				names = append(names, name)
			}
		}
		if len(names) > 0 {
			return strings.Join(names, "/")
		}
	}
	if s.permSvc != nil {
		if admin, aErr := s.isAdmin(actorID); aErr == nil && admin {
			return "管理员"
		}
	}
	return ""
}

func buildTradeStageNotificationPayload(
	order *model.TradeOrder,
	position *model.TradePosition,
	stage, note string,
	opts tradeStageNotifyOptions,
	actorName, actorPosition string,
	targetMemberIDs []int64,
	targetMemberNames []string,
	ownerName string,
	customerLabel, skuHint string,
	privileged bool,
) (title string, content string, metadata []byte) {
	action := strings.TrimSpace(opts.Action)
	if action == "" {
		action = "advance"
	}
	isRollback := action == "return" || action == "rework"
	fromStage := strings.TrimSpace(opts.FromStage)
	fromStageLabel := ""
	if fromStage != "" {
		fromStageLabel = tradeStageLabelForOrder(order, fromStage)
	}
	stageLabel := tradeStageLabelForOrder(order, stage)
	changeDetail := strings.TrimSpace(opts.ChangeDetail)
	safeNote := strings.TrimSpace(note)
	// For non-rollback notifications into supplier/purchase stages, avoid
	// leaking internal supplier notes to commercial recipients.
	if privileged && !isRollback && (stage == model.TradeStageSupplierQuote || stage == model.TradeStagePurchase) {
		safeNote = ""
		changeDetail = ""
	}
	stageText := fmt.Sprintf("已进入「%s」阶段，请及时处理", stageLabel)
	if fromStageLabel != "" && fromStage != stage {
		if isRollback {
			stageText = fmt.Sprintf("从%s退回到%s", fromStageLabel, stageLabel)
		} else {
			stageText = fmt.Sprintf("从%s推进到%s", fromStageLabel, stageLabel)
		}
	}
	targetMembersText := strings.Join(targetMemberNames, "、")
	positionName := ""
	positionCode := ""
	if position != nil {
		positionName = strings.TrimSpace(position.Name)
		positionCode = strings.TrimSpace(position.Code)
	}

	detailParts := make([]string, 0, 7)
	if privileged && customerLabel != "" {
		detailParts = append(detailParts, "客户 "+customerLabel)
	}
	if skuHint != "" {
		detailParts = append(detailParts, "型号 "+skuHint)
	}
	if privileged && order.TotalAmount > 0 {
		detailParts = append(detailParts, fmt.Sprintf("%s %.2f", firstNonEmptyTrade(order.Currency, "USD"), order.TotalAmount))
	}
	if actorName != "" {
		actorDisplay := actorName
		if actorPosition != "" {
			actorDisplay = fmt.Sprintf("%s（%s）", actorName, actorPosition)
		}
		if isRollback {
			detailParts = append(detailParts, "发起退回："+actorDisplay)
		} else {
			detailParts = append(detailParts, "提交人："+actorDisplay)
		}
	}
	if targetMembersText != "" {
		targetDisplay := targetMembersText
		if positionName != "" {
			targetDisplay = fmt.Sprintf("%s（%s）", targetMembersText, positionName)
		}
		if isRollback {
			detailParts = append(detailParts, "需处理成员："+targetDisplay)
		} else {
			detailParts = append(detailParts, "待处理成员："+targetDisplay)
		}
	}
	if changeDetail != "" {
		if isRollback {
			detailParts = append(detailParts, "修改内容："+changeDetail)
		} else {
			detailParts = append(detailParts, "说明："+changeDetail)
		}
	} else {
		detailParts = append(detailParts, firstNonEmptyTrade(safeNote, stageText))
	}

	metaMap := map[string]any{
		"order_id":             order.ID,
		"order_no":             order.OrderNo,
		"sku_preview":          skuHint,
		"stage":                stage,
		"stage_label":          stageLabel,
		"from_stage":           fromStage,
		"from_stage_label":     fromStageLabel,
		"action":               action,
		"is_rollback":          isRollback,
		"position":             positionCode,
		"position_name":        positionName,
		"target_position_name": positionName,
		"actor_id":             opts.ActorID,
		"actor_name":           actorName,
		"actor_position":       actorPosition,
		"target_member_ids":    targetMemberIDs,
		"target_member_names":  targetMemberNames,
		"change_detail":        changeDetail,
		"note":                 firstNonEmptyTrade(changeDetail, safeNote),
	}
	if privileged {
		metaMap["customer_name"] = customerLabel
		metaMap["currency"] = firstNonEmptyTrade(order.Currency, "USD")
		metaMap["total_amount"] = order.TotalAmount
		if ownerName != "" {
			metaMap["owner_name"] = ownerName
		}
	}
	metadata, _ = json.Marshal(metaMap)

	prefix := positionName
	if isRollback {
		if action == "rework" {
			prefix = "采购异常退回"
		} else {
			prefix = "退回修改"
		}
		if targetMembersText != "" {
			prefix = fmt.Sprintf("%s · %s", prefix, targetMembersText)
		} else if positionName != "" {
			prefix = fmt.Sprintf("%s · %s", prefix, positionName)
		}
	} else if targetMembersText != "" && positionName != "" {
		prefix = fmt.Sprintf("%s（%s）", positionName, targetMembersText)
	}
	title = fmt.Sprintf("%s · %s", firstNonEmptyTrade(prefix, "外贸流程"), order.OrderNo)
	if privileged && customerLabel != "" {
		title = fmt.Sprintf("%s (%s)", title, customerLabel)
	}
	return title, strings.Join(detailParts, " · "), metadata
}

func (s *TradeService) notifyStageAssignees(order *model.TradeOrder, stage, note string) {
	s.notifyStageAssigneesWithContext(order, stage, note, tradeStageNotifyOptions{})
}

func (s *TradeService) notifyStageAssigneesWithContext(order *model.TradeOrder, stage, note string, opts tradeStageNotifyOptions) {
	if order == nil || s.automationRepo == nil {
		return
	}
	position, err := s.repo.PositionForStage(stage)
	if err != nil {
		return
	}
	var userIDs []int64
	if stage == model.TradeStageInquiry {
		// Inquiry stage is strictly owner-scoped; never notify competing salespersons.
		if order.OwnerID > 0 {
			userIDs = []int64{order.OwnerID}
		}
	} else {
		userIDs, err = s.repo.PositionUserIDs(position.ID)
		if err != nil {
			return
		}
		if stage == model.TradeStageSupplierQuote {
			if purchasePos, pErr := s.repo.PositionForStage(model.TradeStagePurchase); pErr == nil && purchasePos != nil {
				if pUsers, uErr := s.repo.PositionUserIDs(purchasePos.ID); uErr == nil && len(pUsers) > 0 {
					seen := make(map[int64]bool, len(userIDs))
					for _, id := range userIDs {
						seen[id] = true
					}
					for _, id := range pUsers {
						if !seen[id] {
							seen[id] = true
							userIDs = append(userIDs, id)
						}
					}
				}
			}
		}
		if len(userIDs) == 0 && order.OwnerID > 0 {
			userIDs = []int64{order.OwnerID}
		}
	}
	if len(userIDs) == 0 {
		return
	}

	// Batch-resolve actor, owner, and target member usernames in a single query.
	lookupIDs := make([]int64, 0, len(userIDs)+2)
	lookupIDs = append(lookupIDs, userIDs...)
	if opts.ActorID > 0 {
		lookupIDs = append(lookupIDs, opts.ActorID)
	}
	if order.OwnerID > 0 {
		lookupIDs = append(lookupIDs, order.OwnerID)
	}
	userNames := s.resolveUsernames(lookupIDs)
	actorName := strings.TrimSpace(userNames[opts.ActorID])
	actorPosition := s.resolveActorPositionSummary(opts.ActorID)
	ownerName := firstNonEmptyTrade(order.OwnerName, userNames[order.OwnerID])
	targetMemberNames := make([]string, 0, len(userIDs))
	for _, uid := range userIDs {
		if name := strings.TrimSpace(userNames[uid]); name != "" {
			targetMemberNames = append(targetMemberNames, name)
		}
	}

	customerLabel := firstNonEmptyTrade(order.CustomerName, order.CustomerCompany)
	skuHint := strings.TrimSpace(order.SKUPreview)
	if skuHint == "" {
		if items, iErr := s.repo.ListOrderItems(order.ID); iErr == nil && len(items) > 0 {
			parts := make([]string, 0, 2)
			for _, it := range items {
				if len(parts) >= 2 {
					break
				}
				if lbl := firstNonEmptyTrade(it.SKU, it.ProductName); lbl != "" {
					parts = append(parts, fmt.Sprintf("%s×%g", lbl, it.Quantity))
				}
			}
			skuHint = strings.Join(parts, "、")
		}
	}

	// Partition recipients by permission so buyers / warehouse / QC / logistics
	// NEVER receive customer names, selling amounts, or commercial totals in
	// notification titles, bodies, or metadata.
	privilegedIDs := make([]int64, 0, len(userIDs))
	operationalIDs := make([]int64, 0, len(userIDs))
	for _, uid := range userIDs {
		if uid <= 0 {
			continue
		}
		canSeeCommercial := uid == order.OwnerID
		if !canSeeCommercial {
			if acc, accErr := s.loadTradeUserAccess(uid); accErr == nil && acc != nil {
				canSeeCommercial = acc.profile.CanViewAllOrders || (stage == model.TradeStageQuotation && acc.positionCodes["quotation"])
			}
		}
		if canSeeCommercial {
			privilegedIDs = append(privilegedIDs, uid)
		} else {
			operationalIDs = append(operationalIDs, uid)
		}
	}

	entityID := order.ID
	targetView := "orders"
	if isTradeQuoteStage(stage) {
		targetView = "quotes"
	}
	linkURL := fmt.Sprintf("/trade?view=%s&order=%d", targetView, order.ID)
	notified := make([]int64, 0, len(userIDs))

	if len(privilegedIDs) > 0 {
		title, content, metadata := buildTradeStageNotificationPayload(
			order, position, stage, note, opts,
			actorName, actorPosition, userIDs, targetMemberNames, ownerName,
			customerLabel, skuHint, true,
		)
		if createdFor, cErr := s.automationRepo.CreateNotifications(privilegedIDs, model.UserNotification{
			NotificationType: "trade_workflow", Title: title,
			Content: content,
			LinkURL: linkURL, EntityType: "trade_order", EntityID: &entityID, Metadata: metadata,
		}); cErr == nil && len(createdFor) > 0 {
			notified = append(notified, createdFor...)
		}
	}

	if len(operationalIDs) > 0 {
		title, content, metadata := buildTradeStageNotificationPayload(
			order, position, stage, note, opts,
			actorName, actorPosition, userIDs, targetMemberNames, "",
			"", skuHint, false,
		)
		if createdFor, cErr := s.automationRepo.CreateNotifications(operationalIDs, model.UserNotification{
			NotificationType: "trade_workflow", Title: title,
			Content: content,
			LinkURL: linkURL, EntityType: "trade_order", EntityID: &entityID, Metadata: metadata,
		}); cErr == nil && len(createdFor) > 0 {
			notified = append(notified, createdFor...)
		}
	}

	if len(notified) > 0 && s.notificationHook != nil {
		go s.notificationHook(notified)
	}
}

// errTradeItemSKURequired is returned when an order item has neither a SKU
// nor a product name.
var errTradeItemSKURequired = errors.New("每个产品必须填写 SKU")

// normalizeTradeItemIdentity trims SKU and product name and fills whichever one
// is blank from the other, because the UI now edits them as a single SKU field.
func normalizeTradeItemIdentity(sku, productName string) (string, string, error) {
	sku = strings.TrimSpace(sku)
	productName = strings.TrimSpace(productName)
	if sku == "" && productName == "" {
		return "", "", errTradeItemSKURequired
	}
	if productName == "" {
		productName = sku
	}
	if sku == "" {
		sku = productName
	}
	return sku, productName, nil
}

func buildTradeOrderItems(inputs []model.CreateTradeOrderItemRequest) ([]model.TradeOrderItem, error) {
	items := make([]model.TradeOrderItem, 0, len(inputs))
	for index, input := range inputs {
		sku, productName, err := normalizeTradeItemIdentity(input.SKU, input.ProductName)
		if err != nil {
			return nil, err
		}
		if input.Quantity <= 0 {
			return nil, fmt.Errorf("第 %d 行产品数量必须大于零", index+1)
		}
		unit := strings.TrimSpace(input.Unit)
		if unit == "" {
			unit = "件"
		}
		weightKG := 0.0
		if input.WeightKG != nil && *input.WeightKG > 0 {
			weightKG = nonNegativeTradeValue(*input.WeightKG)
		}
		items = append(items, model.TradeOrderItem{
			SKU: sku, ProductName: productName,
			Description: strings.TrimSpace(input.Description), Specification: strings.TrimSpace(input.Specification),
			Quantity: input.Quantity, Unit: unit, TargetPrice: input.TargetPrice,
			QuotedPrice: nonNegativeTradeValue(input.SalesPrice),
			WeightKG:    weightKG,
		})
	}
	return items, nil
}

func validTradeCustomerSource(source string) bool {
	switch source {
	case "manual", "whatsapp", "email", "website", "exhibition", "referral", "marketplace", "other":
		return true
	default:
		return false
	}
}

func validTradeCustomerStatus(status string) bool {
	switch status {
	case "lead", "active", "inactive", "blocked":
		return true
	default:
		return false
	}
}

func validTradeStage(stage string) bool {
	if stage == model.TradeStageCancelled {
		return true
	}
	for _, candidate := range tradeStageOrder {
		if stage == candidate {
			return true
		}
	}
	return false
}

func nextTradeStage(stage string) string {
	for index, candidate := range tradeStageOrder {
		if candidate == stage && index+1 < len(tradeStageOrder) {
			return tradeStageOrder[index+1]
		}
	}
	return ""
}

func prevTradeStage(stage string) string {
	for index, candidate := range tradeStageOrder {
		if candidate == stage && index > 0 {
			return tradeStageOrder[index-1]
		}
	}
	return ""
}

func tradeStageLabel(stage string) string {
	if label := tradeStageLabels[stage]; label != "" {
		return label
	}
	return stage
}

func tradeStageLabelForOrder(order *model.TradeOrder, stage string) string {
	if order != nil && order.IsDomestic() && stage == model.TradeStageForwarder {
		return "国内发货"
	}
	return tradeStageLabel(stage)
}

func tradeCustomerQuoteStatusLabel(status string) string {
	switch status {
	case "draft":
		return "草稿"
	case "sent":
		return "已向客户报价"
	case "negotiating":
		return "客户议价中"
	case "accepted":
		return "客户已接受"
	case "rejected":
		return "客户已拒绝"
	case "superseded":
		return "已被新报价替代"
	default:
		return status
	}
}

func parseTradeDate(value string) (*time.Time, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return nil, nil
	}
	if len(value) >= 10 {
		value = value[:10]
	}
	parsed, err := time.ParseInLocation("2006-01-02", value, time.Local)
	if err != nil {
		return nil, err
	}
	return &parsed, nil
}

func tradeString(value any) string {
	if value == nil {
		return ""
	}
	switch typed := value.(type) {
	case string:
		return strings.TrimSpace(typed)
	case json.Number:
		return typed.String()
	case float64:
		return strconv.FormatFloat(typed, 'f', -1, 64)
	case bool:
		if typed {
			return "是"
		}
		return "否"
	default:
		return strings.TrimSpace(fmt.Sprint(value))
	}
}

func tradeWorkflowString(item *model.TradeOrderItem, key string) string {
	if item == nil || item.WorkflowData == nil {
		return ""
	}
	return tradeString(item.WorkflowData[key])
}

func tradeWorkflowFloat(item *model.TradeOrderItem, key string) float64 {
	if item == nil || item.WorkflowData == nil {
		return 0
	}
	return tradeFloat(item.WorkflowData[key])
}

func tradeFloat(value any) float64 {
	switch typed := value.(type) {
	case float64:
		return typed
	case float32:
		return float64(typed)
	case int:
		return float64(typed)
	case json.Number:
		parsed, _ := typed.Float64()
		return parsed
	default:
		text := strings.TrimSpace(strings.ReplaceAll(fmt.Sprint(value), ",", ""))
		if strings.HasPrefix(text, "=") || text == "" {
			return 0
		}
		parsed, _ := strconv.ParseFloat(text, 64)
		return parsed
	}
}

func normalizeTradeTextList(values []string, limit int) []string {
	seen := make(map[string]struct{}, len(values))
	result := make([]string, 0, len(values))
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		key := strings.ToLower(value)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		result = append(result, value)
		if len(result) >= limit {
			break
		}
	}
	return result
}

func firstNonZeroTrade(values ...float64) float64 {
	for _, value := range values {
		if value != 0 {
			return value
		}
	}
	return 0
}

func phoneFromWhatsAppChat(chatID string) string {
	value := strings.Split(strings.TrimSpace(chatID), "@")[0]
	return tradePhoneDigitsPattern.ReplaceAllString(value, "")
}

func normalizeTradeTags(tags []string) []string {
	seen := make(map[string]struct{}, len(tags))
	result := make([]string, 0, len(tags))
	for _, tag := range tags {
		tag = strings.TrimSpace(tag)
		if tag == "" {
			continue
		}
		key := strings.ToLower(tag)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		result = append(result, tag)
		if len(result) >= 20 {
			break
		}
	}
	return result
}

// BuildOrderWSEvent constructs a strictly redacted real-time refresh payload
// and resolves authorized recipient user IDs (order owner + non-inquiry
// current-stage assignees + admins/managers). Sensitive fields such as customer
// names, selling amounts, tracking numbers, and stage notes are NEVER placed
// into shared WS frames; each client fetches its own permission-redacted view
// via REST upon receiving the signal.
func (s *TradeService) BuildOrderWSEvent(orderID int64) (map[string]any, []int64) {
	if orderID <= 0 {
		return nil, nil
	}
	order, err := s.repo.GetOrder(orderID, 0, true)
	if err != nil || order == nil {
		return nil, nil
	}
	stageLabel := tradeStageLabels[order.Stage]
	if stageLabel == "" {
		stageLabel = order.Stage
	}
	totalQty := 0.0
	skuList := make([]string, 0, 3)
	if items, err := s.repo.ListOrderItems(orderID); err == nil {
		for _, it := range items {
			eff := it.Quantity - it.CancelledQuantity
			if eff > 0 {
				totalQty += eff
			}
			if len(skuList) < 3 {
				if label := firstNonEmptyTrade(it.SKU, it.ProductName); label != "" {
					skuList = append(skuList, fmt.Sprintf("%s×%g", label, it.Quantity))
				}
			}
		}
	}
	skuPreview := strings.Join(skuList, "、")
	if skuPreview == "" {
		skuPreview = order.SKUPreview
	}
	payload := map[string]any{
		"orderId":       order.ID,
		"orderNo":       order.OrderNo,
		"stage":         order.Stage,
		"stageLabel":    stageLabel,
		"skuPreview":    skuPreview,
		"itemCount":     order.ItemCount,
		"totalQuantity": totalQty,
		"ownerId":       order.OwnerID,
		"summary":       stageLabel,
		"updatedAt":     order.UpdatedAt.Format(time.RFC3339),
	}

	recipientSet := map[int64]struct{}{}
	if order.OwnerID > 0 {
		recipientSet[order.OwnerID] = struct{}{}
	}
	// Never fan out inquiry-stage updates to competing sales colleagues.
	if order.Stage != model.TradeStageInquiry {
		if pos, err := s.repo.PositionForStage(order.Stage); err == nil && pos != nil {
			if stageUsers, err := s.repo.PositionUserIDs(pos.ID); err == nil {
				for _, uid := range stageUsers {
					if uid > 0 {
						recipientSet[uid] = struct{}{}
					}
				}
			}
		}
	}
	if managerPos, err := s.repo.GetPositionByCode("manager"); err == nil && managerPos != nil {
		if mgrUsers, err := s.repo.PositionUserIDs(managerPos.ID); err == nil {
			for _, uid := range mgrUsers {
				if uid > 0 {
					recipientSet[uid] = struct{}{}
				}
			}
		}
	}
	if adminIDs, err := s.userRepo.ListAdminIDs(); err == nil {
		for _, uid := range adminIDs {
			if uid > 0 {
				recipientSet[uid] = struct{}{}
			}
		}
	}
	recipients := make([]int64, 0, len(recipientSet))
	for uid := range recipientSet {
		recipients = append(recipients, uid)
	}
	return payload, recipients
}

func firstNonEmptyTrade(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return strings.TrimSpace(value)
		}
	}
	return ""
}
