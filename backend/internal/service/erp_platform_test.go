package service_test

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/gin-gonic/gin"

	"yaerp/internal/middleware"
	"yaerp/internal/model"
	"yaerp/internal/repo"
	"yaerp/internal/service"
)

func mockModuleRows(enabledMap map[string]bool) *sqlmock.Rows {
	cols := []string{
		"module_key", "label", "short_label", "icon", "group_id", "route",
		"depends_on", "enabled", "sort_order", "config_json", "updated_by", "updated_at",
	}
	rows := sqlmock.NewRows(cols)
	now := time.Now()
	for _, m := range service.DefaultERPModules() {
		en := m.Enabled
		if enabledMap != nil {
			if override, ok := enabledMap[m.ModuleKey]; ok {
				en = override
			}
		}
		cfgBytes, _ := json.Marshal(m.ConfigJSON)
		rows.AddRow(m.ModuleKey, m.Label, m.ShortLabel, m.Icon, m.GroupID, m.Route, m.DependsOn, en, m.SortOrder, cfgBytes, nil, now)
	}
	return rows
}

func mockCompanyProfileRows(mode string) *sqlmock.Rows {
	cols := []string{
		"id", "company_name", "company_name_en", "abbr", "company_mode", "tax_id",
		"legal_representative", "default_currency", "default_tax_rate",
		"fiscal_year_name", "fiscal_year_start_md", "settlement_start_day",
		"valuation_method", "credit_limit_policy", "default_warehouse_id",
		"default_incoterm", "default_home_route", "logo_attachment_id",
		"phone", "email", "website", "address_cn", "address_en",
		"bank_info", "letter_head_html", "onboarding_state", "extra_settings",
		"updated_by", "created_at", "updated_at",
	}
	now := time.Now()
	return sqlmock.NewRows(cols).AddRow(
		int64(1), "雅易国际贸易有限公司", "YaERP International Ltd.", "YA", mode, "91310000123456789X",
		"张总", "CNY", 13.0, "2026", "01-01", 1,
		"moving_average", "warn", nil,
		"FOB", "/", nil,
		"021-88886666", "erp@yaerp.local", "https://yaerp.local", "上海市浦东新区张江路88号", "88 Zhangjiang Rd, Shanghai",
		[]byte(`{"bank_name":"Bank of China","account_number":"62170001"}`), "", []byte(`{}`), []byte(`{}`),
		nil, now, now,
	)
}

func TestModuleGuard_DisabledCacheAndImpersonation(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	platformRepo := repo.NewERPPlatformRepo(db)
	platformSvc := service.NewERPPlatformService(platformRepo, nil, nil, nil, nil)

	// First lookup hits DB once; second lookup within 30s MUST use RWMutex cache.
	mock.ExpectQuery(`SELECT module_key, label, short_label`).WillReturnRows(mockModuleRows(nil))

	r := gin.New()
	r.Use(func(c *gin.Context) {
		if c.GetHeader("X-Test-RO-Impersonate") == "1" {
			c.Set("impersonating", true)
			c.Set("impersonation_can_edit", false)
		}
		c.Next()
	})
	wmsGroup := r.Group("/api/erp/wms")
	wmsGroup.Use(middleware.RequireModuleEnabled(platformSvc, model.ERPModuleWMS))
	{
		wmsGroup.GET("/items", func(c *gin.Context) {
			c.JSON(http.StatusOK, gin.H{"code": 0, "data": "ok"})
		})
		wmsGroup.POST("/items", func(c *gin.Context) {
			c.JSON(http.StatusOK, gin.H{"code": 0, "data": "created"})
		})
	}

	// 1. Disabled in default foreign_trade mode -> 403 + MODULE_DISABLED
	req1 := httptest.NewRequest(http.MethodGet, "/api/erp/wms/items", nil)
	rec1 := httptest.NewRecorder()
	r.ServeHTTP(rec1, req1)
	if rec1.Code != http.StatusForbidden {
		t.Fatalf("disabled module status = %d, want 403, body=%s", rec1.Code, rec1.Body.String())
	}
	var respBody struct {
		Code      int            `json:"code"`
		ErrorCode string         `json:"error_code"`
		ModuleKey string         `json:"module_key"`
		Message   string         `json:"message"`
		Data      map[string]any `json:"data"`
	}
	if err := json.Unmarshal(rec1.Body.Bytes(), &respBody); err != nil {
		t.Fatalf("unmarshal 403 response: %v", err)
	}
	if respBody.ErrorCode != middleware.ErrorCodeModuleDisabled {
		t.Fatalf("error_code = %q, want %q", respBody.ErrorCode, middleware.ErrorCodeModuleDisabled)
	}
	if respBody.ModuleKey != model.ERPModuleWMS || respBody.Data["module_key"] != model.ERPModuleWMS {
		t.Fatalf("module_key = %q / data.module_key = %v, want %q", respBody.ModuleKey, respBody.Data["module_key"], model.ERPModuleWMS)
	}

	// 2. Second request must be served from 30s RWMutex cache (no new DB query!)
	req2 := httptest.NewRequest(http.MethodGet, "/api/erp/wms/items", nil)
	rec2 := httptest.NewRecorder()
	r.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusForbidden {
		t.Fatalf("cached disabled module status = %d, want 403", rec2.Code)
	}

	// 3. Toggle WMS ON via service -> invalidates cache version immediately -> 200 OK
	mock.ExpectQuery(`SELECT id, company_name`).WillReturnRows(mockCompanyProfileRows(model.ERPModeForeignTrade))
	mock.ExpectBegin()
	mock.ExpectQuery(`SELECT enabled, COALESCE\(config_json`).WithArgs(model.ERPModuleWMS).
		WillReturnRows(sqlmock.NewRows([]string{"enabled", "config_json"}).AddRow(false, []byte(`{}`)))
	mock.ExpectExec(`UPDATE erp_module_configs`).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`UPDATE erp_company_profile`).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()
	mock.ExpectQuery(`SELECT module_key, label, short_label`).WillReturnRows(mockModuleRows(map[string]bool{model.ERPModuleWMS: true}))
	// Next middleware request reloads after cache invalidation:
	mock.ExpectQuery(`SELECT module_key, label, short_label`).WillReturnRows(mockModuleRows(map[string]bool{model.ERPModuleWMS: true}))

	enTrue := true
	updatedMod, err := platformSvc.UpdateModule(1, model.ERPModuleWMS, &model.UpdateERPModuleRequest{Enabled: &enTrue})
	if err != nil {
		t.Fatalf("UpdateModule: %v", err)
	}
	if !updatedMod.Enabled {
		t.Fatalf("expected wms enabled=true after update")
	}

	req3 := httptest.NewRequest(http.MethodGet, "/api/erp/wms/items", nil)
	rec3 := httptest.NewRecorder()
	r.ServeHTTP(rec3, req3)
	if rec3.Code != http.StatusOK {
		t.Fatalf("enabled module status = %d, want 200, body=%s", rec3.Code, rec3.Body.String())
	}

	// 4. Read-only impersonation compatibility: GET succeeds, POST returns 403
	reqROGet := httptest.NewRequest(http.MethodGet, "/api/erp/wms/items", nil)
	reqROGet.Header.Set("X-Test-RO-Impersonate", "1")
	recROGet := httptest.NewRecorder()
	r.ServeHTTP(recROGet, reqROGet)
	if recROGet.Code != http.StatusOK {
		t.Fatalf("read-only impersonation GET status = %d, want 200", recROGet.Code)
	}

	reqROPost := httptest.NewRequest(http.MethodPost, "/api/erp/wms/items", nil)
	reqROPost.Header.Set("X-Test-RO-Impersonate", "1")
	recROPost := httptest.NewRecorder()
	r.ServeHTTP(recROPost, reqROPost)
	if recROPost.Code != http.StatusForbidden {
		t.Fatalf("read-only impersonation POST status = %d, want 403", recROPost.Code)
	}

	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet sqlmock expectations: %v", err)
	}
}

func TestERPPlatform_ModePresetsAndSwitchPreview(t *testing.T) {
	presets := service.ERPModePresets()
	if len(presets) != 6 {
		t.Fatalf("expected 6 mode presets, got %d", len(presets))
	}

	// Verify canonical 19 modules
	defaults := service.DefaultERPModules()
	if len(defaults) != 19 {
		t.Fatalf("expected 19 canonical modules, got %d", len(defaults))
	}

	svc := service.NewERPPlatformService(nil, nil, nil, nil, nil)

	// Preview switching foreign_trade -> manufacturing (no DB writes!)
	preview, err := svc.SwitchMode(1, &model.SwitchERPModeRequest{
		CompanyMode: model.ERPModeManufacturing,
		Preview:     true,
	})
	if err != nil {
		t.Fatalf("SwitchMode preview manufacturing: %v", err)
	}
	if !preview.Preview {
		t.Fatalf("expected preview=true")
	}
	enabledSet := map[string]bool{}
	for _, k := range preview.EnabledModules {
		enabledSet[k] = true
	}
	for _, required := range []string{model.ERPModuleWMS, model.ERPModuleManufacturing, model.ERPModuleQuality, model.ERPModuleFinance, model.ERPModuleAssets, model.ERPModuleProcurement, model.ERPModuleCRM} {
		if !enabledSet[required] {
			t.Fatalf("manufacturing preset missing module %q", required)
		}
	}
	if enabledSet[model.ERPModuleHR] || enabledSet[model.ERPModuleProjects] {
		t.Fatalf("manufacturing preset should not enable hr/projects by default")
	}

	// Custom mode enabling manufacturing without wms MUST auto-enable wms prerequisite
	customPreview, err := svc.SwitchMode(1, &model.SwitchERPModeRequest{
		CompanyMode: model.ERPModeCustom,
		Modules: map[string]bool{
			model.ERPModuleManufacturing: true,
			model.ERPModuleWMS:           false,
		},
		Preview: true,
	})
	if err != nil {
		t.Fatalf("SwitchMode custom preview: %v", err)
	}
	customSet := map[string]bool{}
	for _, k := range customPreview.EnabledModules {
		customSet[k] = true
	}
	if !customSet[model.ERPModuleWMS] {
		t.Fatalf("enabling manufacturing must auto-enable prerequisite wms")
	}

	// Enterprise full enables all 19 modules
	fullPreview, err := svc.SwitchMode(1, &model.SwitchERPModeRequest{
		CompanyMode: model.ERPModeEnterpriseFull,
		Preview:     true,
	})
	if err != nil {
		t.Fatalf("SwitchMode enterprise_full: %v", err)
	}
	if len(fullPreview.EnabledModules) != 19 {
		t.Fatalf("enterprise_full enabled %d modules, want 19", len(fullPreview.EnabledModules))
	}
}

func TestERPPlatform_NamingSeriesAndAtomicNextDocNo(t *testing.T) {
	now := time.Date(2026, 12, 24, 15, 0, 0, 0, time.UTC)

	if got := service.NamingPeriodKey("monthly", now); got != "202612" {
		t.Fatalf("monthly period key = %q, want 202612", got)
	}
	if got := service.NamingPeriodKey("yearly", now); got != "2026" {
		t.Fatalf("yearly period key = %q, want 2026", got)
	}
	if got := service.NamingPeriodKey("never", now); got != "ALL" {
		t.Fatalf("never period key = %q, want ALL", got)
	}

	formatted := service.FormatNamingPattern("{ABBR}-PO-{YYYY}{MM}-{SEQ:5}", "sh", "2026", now, 42, 4)
	if formatted != "SH-PO-202612-00042" {
		t.Fatalf("FormatNamingPattern = %q, want SH-PO-202612-00042", formatted)
	}

	// Test transactional NextDocNo with sqlmock
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	mock.ExpectBegin()
	mock.ExpectQuery(`SELECT doctype, label, pattern, reset_period, padding`).
		WithArgs("purchase_order").
		WillReturnRows(sqlmock.NewRows([]string{"doctype", "label", "pattern", "reset_period", "padding", "updated_by", "updated_at"}).
			AddRow("purchase_order", "采购订单", "PO-{YYYY}{MM}-{SEQ:4}", "monthly", 4, nil, now))
	mock.ExpectQuery(`INSERT INTO erp_naming_counters`).
		WithArgs("purchase_order", time.Now().Format("200601")).
		WillReturnRows(sqlmock.NewRows([]string{"current_seq"}).AddRow(int64(7)))
	mock.ExpectQuery(`SELECT id, company_name`).WillReturnRows(mockCompanyProfileRows(model.ERPModeTrading))
	mock.ExpectCommit()

	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	svc := service.NewERPPlatformService(repo.NewERPPlatformRepo(db), nil, nil, nil, nil)
	docNo, err := svc.NextDocNo(context.Background(), tx, "purchase_order")
	if err != nil {
		t.Fatalf("NextDocNo: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	want := "PO-" + time.Now().Format("200601") + "-0007"
	if docNo != want {
		t.Fatalf("NextDocNo = %q, want %q", docNo, want)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestERPPlatform_EffectiveRolePermissionsMerge(t *testing.T) {
	mods := service.DefaultERPModules()

	// Admin gets full access everywhere
	adminPerms := service.ResolveEffectivePermissions(true, mods, nil)
	if !adminPerms[model.ERPModuleFinance].CanSubmit || !adminPerms[model.ERPModuleFinance].CanViewCost || adminPerms[model.ERPModuleFinance].OnlyOwn {
		t.Fatalf("admin should have unrestricted finance permission: %+v", adminPerms[model.ERPModuleFinance])
	}

	// Sales rep (only_own=true, price=true, cost=false) + Sales manager (only_own=false, delete=true)
	rows := []model.ERPRolePermission{
		{ModuleKey: model.ERPModuleCRM, Doctype: "*", CanRead: true, CanCreate: true, CanWrite: true, OnlyOwn: true, CanViewPrice: true, CanViewCost: false},
		{ModuleKey: model.ERPModuleCRM, Doctype: "*", CanRead: true, CanDelete: true, OnlyOwn: false, CanViewPrice: true, CanViewCost: false},
		{ModuleKey: model.ERPModuleWMS, Doctype: "*", CanRead: true, OnlyOwn: false, CanViewPrice: false, CanViewCost: false},
	}
	merged := service.ResolveEffectivePermissions(false, mods, rows)
	crm := merged[model.ERPModuleCRM]
	if !crm.CanRead || !crm.CanCreate || !crm.CanDelete || crm.OnlyOwn {
		t.Fatalf("expected merged CRM global read + create + delete, got %+v", crm)
	}
	if !crm.CanViewPrice || crm.CanViewCost {
		t.Fatalf("expected CRM price=true cost=false, got %+v", crm)
	}
	if merged[model.ERPModuleFinance].CanRead {
		t.Fatalf("unassigned finance module must default to CanRead=false")
	}

	// Pure sales_rep keeps OnlyOwn=true
	repOnly := service.ResolveEffectivePermissions(false, mods, rows[:1])
	if !repOnly[model.ERPModuleCRM].OnlyOwn {
		t.Fatalf("pure sales_rep must keep OnlyOwn=true")
	}
}

func TestERPPlatform_WorkflowEvaluationAndMultiStepDecision(t *testing.T) {
	// Condition evaluation
	conds := []model.ERPWorkflowCondition{
		{Field: "total_amount_cny", Op: "gte", Value: 50000},
		{Field: "department_id", Op: "eq", Value: 3},
	}
	if !service.EvaluateWorkflowConditions(conds, "all", map[string]any{"total_amount_cny": 68000, "department_id": 3}) {
		t.Fatalf("expected all conditions to match")
	}
	if service.EvaluateWorkflowConditions(conds, "all", map[string]any{"total_amount_cny": 68000, "department_id": 4}) {
		t.Fatalf("expected all conditions to fail when department differs")
	}
	if !service.EvaluateWorkflowConditions(conds, "any", map[string]any{"total_amount_cny": 10000, "department_id": 3}) {
		t.Fatalf("expected any condition to match on department")
	}

	// Full transactional EvaluateWorkflow + 2-step DecideWorkflowTask with callback
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	now := time.Now()
	steps := []model.ERPWorkflowStep{
		{StepNo: 1, Name: "主管初审", ApproverType: "user", ApproverIDs: []int64{10, 11}, Mode: "any"},
		{StepNo: 2, Name: "财务终审", ApproverType: "user", ApproverIDs: []int64{20}, Mode: "all"},
	}
	condRaw, _ := json.Marshal([]model.ERPWorkflowCondition{{Field: "total_amount_cny", Op: "gte", Value: 50000}})
	stepsRaw, _ := json.Marshal(steps)

	svc := service.NewERPPlatformService(repo.NewERPPlatformRepo(db), nil, nil, nil, nil)
	callbackCalled := false
	callbackApproved := false
	svc.RegisterWorkflowCallback("purchase_order", func(ctx context.Context, tx *sql.Tx, doctype string, docID int64, approved bool, actorID int64) error {
		callbackCalled = true
		callbackApproved = approved
		return nil
	})

	// EvaluateWorkflow -> matches rule -> creates instance #50 + 2 tasks for step 1
	mock.ExpectQuery(`SELECT id, name, doctype, description`).
		WithArgs("purchase_order").
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "name", "doctype", "description", "priority", "condition_logic",
			"conditions", "steps", "on_approve_action", "on_reject_action", "enabled", "created_by", "created_at", "updated_at",
		}).AddRow(int64(1), "大额采购两级审批", "purchase_order", "", 10, "all", condRaw, stepsRaw, "auto_submit", "return_to_draft", true, nil, now, now))
	mock.ExpectQuery(`INSERT INTO erp_workflow_instances`).WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(50)))
	mock.ExpectExec(`INSERT INTO erp_workflow_tasks`).WithArgs(int64(50), 1, "主管初审", int64(10)).WillReturnResult(sqlmock.NewResult(101, 1))
	mock.ExpectExec(`INSERT INTO erp_workflow_tasks`).WithArgs(int64(50), 1, "主管初审", int64(11)).WillReturnResult(sqlmock.NewResult(102, 1))

	amt := 68000.0
	evalRes, err := svc.EvaluateWorkflow(context.Background(), nil, model.ERPWorkflowEvalInput{
		Doctype:     "purchase_order",
		DocID:       88,
		DocNo:       "PO-202612-0088",
		DocTitle:    "西门子 PLC 批次采购",
		DocAmount:   &amt,
		DocCurrency: "CNY",
		SubmittedBy: 5,
	})
	if err != nil {
		t.Fatalf("EvaluateWorkflow: %v", err)
	}
	if !evalRes.RequiresApproval || evalRes.InstanceID != 50 || len(evalRes.AssigneeIDs) != 2 {
		t.Fatalf("unexpected evalRes: %+v", evalRes)
	}

	// Step 1 decision by user 10 (mode=any) -> skips task 102, advances to step 2 (user 20)
	mock.ExpectBegin()
	mock.ExpectQuery(`SELECT t.id, t.instance_id, t.step_no`).WithArgs(int64(101)).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "instance_id", "step_no", "step_name", "assignee_user_id", "status",
			"inst_id", "definition_id", "definition_name", "doctype", "doc_id", "doc_no",
			"doc_title", "doc_amount", "doc_currency", "inst_status", "current_step", "steps_snapshot", "submitted_by",
		}).AddRow(
			int64(101), int64(50), 1, "主管初审", int64(10), "pending",
			int64(50), int64(1), "大额采购两级审批", "purchase_order", int64(88), "PO-202612-0088",
			"西门子 PLC 批次采购", 68000.0, "CNY", "pending", 1, stepsRaw, int64(5),
		))
	mock.ExpectExec(`UPDATE erp_workflow_tasks`).WithArgs("approved", "价格合理，同意", int64(1), int64(101)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(`INSERT INTO erp_document_activities`).WillReturnRows(sqlmock.NewRows([]string{"id", "created_at"}).AddRow(int64(1), now))
	mock.ExpectExec(`UPDATE erp_workflow_tasks\s+SET status = 'skipped'`).WithArgs(int64(50), 1, int64(101)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`UPDATE erp_workflow_instances SET current_step`).WithArgs(2, int64(50)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`INSERT INTO erp_workflow_tasks`).WithArgs(int64(50), 2, "财务终审", int64(20)).WillReturnResult(sqlmock.NewResult(103, 1))
	mock.ExpectCommit()

	inst1, err := svc.DecideWorkflowTask(context.Background(), 10, 1, 101, &model.ERPWorkflowDecisionInput{Decision: "approve", Comment: "价格合理，同意"})
	if err != nil {
		t.Fatalf("DecideWorkflowTask step 1: %v", err)
	}
	if inst1.CurrentStep != 2 || inst1.Status != "pending" || callbackCalled {
		t.Fatalf("expected step 2 pending without callback yet, got %+v callbackCalled=%v", inst1, callbackCalled)
	}

	// Step 2 final decision by user 20 (mode=all, 0 remaining) -> completes & fires callback!
	mock.ExpectBegin()
	mock.ExpectQuery(`SELECT t.id, t.instance_id, t.step_no`).WithArgs(int64(103)).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "instance_id", "step_no", "step_name", "assignee_user_id", "status",
			"inst_id", "definition_id", "definition_name", "doctype", "doc_id", "doc_no",
			"doc_title", "doc_amount", "doc_currency", "inst_status", "current_step", "steps_snapshot", "submitted_by",
		}).AddRow(
			int64(103), int64(50), 2, "财务终审", int64(20), "pending",
			int64(50), int64(1), "大额采购两级审批", "purchase_order", int64(88), "PO-202612-0088",
			"西门子 PLC 批次采购", 68000.0, "CNY", "pending", 2, stepsRaw, int64(5),
		))
	mock.ExpectExec(`UPDATE erp_workflow_tasks`).WithArgs("approved", "预算通过", int64(20), int64(103)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(`INSERT INTO erp_document_activities`).WillReturnRows(sqlmock.NewRows([]string{"id", "created_at"}).AddRow(int64(2), now))
	mock.ExpectQuery(`SELECT COUNT\(\*\) FROM erp_workflow_tasks`).WithArgs(int64(50), 2).WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(0))
	mock.ExpectExec(`UPDATE erp_workflow_instances SET status`).WithArgs("approved", int64(50)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()

	inst2, err := svc.DecideWorkflowTask(context.Background(), 20, 20, 103, &model.ERPWorkflowDecisionInput{Decision: "approve", Comment: "预算通过"})
	if err != nil {
		t.Fatalf("DecideWorkflowTask step 2: %v", err)
	}
	if inst2.Status != "approved" || !callbackCalled || !callbackApproved {
		t.Fatalf("expected final approved + callback fired, got status=%s callbackCalled=%v approved=%v", inst2.Status, callbackCalled, callbackApproved)
	}

	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestERPPlatform_DocumentLinksHideDisabledModules(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	now := time.Now()
	svc := service.NewERPPlatformService(repo.NewERPPlatformRepo(db), repo.NewUserRepo(db), nil, nil, nil)

	// Finance is disabled in default foreign_trade mode; trade is enabled. User 1 is admin.
	mock.ExpectQuery(`SELECT module_key, label, short_label`).WillReturnRows(mockModuleRows(nil))
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(1)).
		WillReturnRows(sqlmock.NewRows([]string{"id", "name", "code", "description", "created_at"}).
			AddRow(int64(1), "管理员", "admin", "", now))
	mock.ExpectQuery(`SELECT id, source_doctype`).WithArgs("trade_order", int64(101)).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "source_doctype", "source_id", "source_no", "target_doctype", "target_id", "target_no", "link_type", "created_by", "created_at",
		}).
			AddRow(int64(1), "trade_order", int64(101), "ORD-001", "ar_invoice", int64(201), "AR-202612-0001", "generated_from", nil, now).
			AddRow(int64(2), "trade_order", int64(101), "ORD-001", "trade_order", int64(102), "ORD-002", "related", nil, now))
	// Peer trade_order checks admin role for user 1 (ar_invoice short-circuits on disabled finance module!)
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(1)).
		WillReturnRows(sqlmock.NewRows([]string{"id", "name", "code", "description", "created_at"}).
			AddRow(int64(1), "管理员", "admin", "", now))

	res, err := svc.GetDocumentLinks(1, "trade_order", 101)
	if err != nil {
		t.Fatalf("GetDocumentLinks: %v", err)
	}
	if len(res.Links) != 1 || res.Links[0].PeerDoctype != "trade_order" {
		t.Fatalf("expected disabled finance link to be filtered out, got %+v", res.Links)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func mockUserRolesRow(roleID int64, name, code string) *sqlmock.Rows {
	return sqlmock.NewRows([]string{"id", "name", "code", "description", "created_at"}).
		AddRow(roleID, name, code, "", time.Now())
}

func mockRolePermRows(perms ...model.ERPRolePermission) *sqlmock.Rows {
	cols := []string{
		"id", "role_id", "code", "name", "module_key", "doctype",
		"can_read", "can_create", "can_write", "can_delete",
		"can_submit", "can_cancel", "can_export", "can_print",
		"only_own", "can_view_price", "can_view_cost", "updated_at",
	}
	rows := sqlmock.NewRows(cols)
	now := time.Now()
	for i, p := range perms {
		dt := p.Doctype
		if dt == "" {
			dt = "*"
		}
		rows.AddRow(
			int64(i+1), p.RoleID, p.RoleCode, p.RoleName, p.ModuleKey, dt,
			p.CanRead, p.CanCreate, p.CanWrite, p.CanDelete,
			p.CanSubmit, p.CanCancel, p.CanExport, p.CanPrint,
			p.OnlyOwn, p.CanViewPrice, p.CanViewCost, now,
		)
	}
	return rows
}

func TestERPPlatform_RBACLinksActivitiesAndWorkflowInstances(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	now := time.Now()
	allEnabled := map[string]bool{
		model.ERPModuleCRM:         true,
		model.ERPModuleProcurement: true,
		model.ERPModuleFinance:     true,
		model.ERPModuleWMS:         true,
		model.ERPModuleHR:          true,
		model.ERPModuleTrade:       true,
	}
	svc := service.NewERPPlatformService(repo.NewERPPlatformRepo(db), repo.NewUserRepo(db), nil, nil, nil)

	// Prime the 30s module cache once with all modules enabled
	mock.ExpectQuery(`SELECT module_key, label, short_label`).WillReturnRows(mockModuleRows(allEnabled))
	if !svc.IsModuleEnabled(model.ERPModuleFinance) {
		t.Fatal("expected finance enabled")
	}

	salesPerm := []model.ERPRolePermission{
		{RoleID: 4, RoleCode: "sales_rep", RoleName: "销售专员", ModuleKey: model.ERPModuleCRM, CanRead: true, CanCreate: true, CanWrite: true, OnlyOwn: true, CanViewPrice: true, CanViewCost: false},
		// Even if sales somehow had finance can_read=true without can_view_cost, ap_bill & journal_entry MUST still be denied!
		{RoleID: 4, RoleCode: "sales_rep", RoleName: "销售专员", ModuleKey: model.ERPModuleFinance, CanRead: true, CanWrite: true, CanViewPrice: true, CanViewCost: false},
	}

	// 1. GET /activities on ap_bill by sales_rep (user 20) -> ErrERPPermissionDenied (lacks can_view_cost)
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	mock.ExpectQuery(`SELECT p\.id, p\.role_id, r\.code`).WithArgs(int64(20)).WillReturnRows(mockRolePermRows(salesPerm...))
	if _, err := svc.ListActivities(20, "ap_bill", 10, 50); !errors.Is(err, service.ErrERPPermissionDenied) {
		t.Fatalf("sales_rep ListActivities(ap_bill) err = %v, want ErrERPPermissionDenied", err)
	}

	// 2. GET /activities on journal_entry by sales_rep -> ErrERPPermissionDenied (needs cost && price)
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	mock.ExpectQuery(`SELECT p\.id, p\.role_id, r\.code`).WithArgs(int64(20)).WillReturnRows(mockRolePermRows(salesPerm...))
	if _, err := svc.ListActivities(20, "journal_entry", 5, 50); !errors.Is(err, service.ErrERPPermissionDenied) {
		t.Fatalf("sales_rep ListActivities(journal_entry) err = %v, want ErrERPPermissionDenied", err)
	}

	// 3. GET /activities on unregistered/unknown doctype by non-admin -> fail closed (ErrERPPermissionDenied)
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	if _, err := svc.ListActivities(20, "secret_internal_doc", 1, 50); !errors.Is(err, service.ErrERPPermissionDenied) {
		t.Fatalf("unknown doctype err = %v, want ErrERPPermissionDenied", err)
	}

	// 4. POST /activities (CreateUserComment) forging activity_type="approval" -> ErrERPInvalidInput (400)
	for _, forged := range []string{"approval", "status_change", "field_change", "system"} {
		_, err := svc.CreateUserComment(context.Background(), 1, 1, &model.ERPDocumentActivityInput{
			Doctype:      "purchase_order",
			DocID:        12,
			ActivityType: forged,
			Content:      "forged event",
		})
		if !errors.Is(err, service.ErrERPInvalidInput) {
			t.Fatalf("CreateUserComment forged type %q err = %v, want ErrERPInvalidInput", forged, err)
		}
	}

	// 5. POST /activities (CreateUserComment) on ap_bill by sales_rep -> ErrERPPermissionDenied
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	mock.ExpectQuery(`SELECT p\.id, p\.role_id, r\.code`).WithArgs(int64(20)).WillReturnRows(mockRolePermRows(salesPerm...))
	if _, err := svc.CreateUserComment(context.Background(), 20, 20, &model.ERPDocumentActivityInput{
		Doctype:      "ap_bill",
		DocID:        10,
		ActivityType: "comment",
		Content:      "unauthorized comment",
	}); !errors.Is(err, service.ErrERPPermissionDenied) {
		t.Fatalf("sales_rep CreateUserComment(ap_bill) err = %v, want ErrERPPermissionDenied", err)
	}

	// 6. POST /activities (CreateUserComment) on crm_opportunity by sales_rep -> succeeds & strips forged Diff!
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	mock.ExpectQuery(`SELECT p\.id, p\.role_id, r\.code`).WithArgs(int64(20)).WillReturnRows(mockRolePermRows(salesPerm...))
	mock.ExpectQuery(`INSERT INTO erp_document_activities`).WillReturnRows(sqlmock.NewRows([]string{"id", "created_at"}).AddRow(int64(99), now))
	act, err := svc.CreateUserComment(context.Background(), 20, 1, &model.ERPDocumentActivityInput{
		Doctype: "crm_opportunity",
		DocID:   77,
		Content: "客户确认样品规格",
		Diff:    []model.ERPActivityFieldDiff{{Field: "amount", Label: "金额", Old: 100, New: 1}},
	})
	if err != nil {
		t.Fatalf("authorized CreateUserComment failed: %v", err)
	}
	if act.ActivityType != "comment" || len(act.Diff) != 0 {
		t.Fatalf("expected sanitized comment with empty diff, got type=%s diff=%+v", act.ActivityType, act.Diff)
	}

	// 7. GET /links on trade_order for sales_rep filters out ap_bill & purchase_order peer links while keeping crm_opportunity!
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	mock.ExpectQuery(`SELECT p\.id, p\.role_id, r\.code`).WithArgs(int64(20)).WillReturnRows(mockRolePermRows(salesPerm...))
	mock.ExpectQuery(`SELECT id, source_doctype`).WithArgs("trade_order", int64(500)).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "source_doctype", "source_id", "source_no", "target_doctype", "target_id", "target_no", "link_type", "created_by", "created_at",
		}).
			AddRow(int64(1), "trade_order", int64(500), "ORD-500", "ap_bill", int64(301), "AP-SECRET-1", "generated_from", nil, now).
			AddRow(int64(2), "trade_order", int64(500), "ORD-500", "purchase_order", int64(302), "PO-SECRET-2", "generated_from", nil, now).
			AddRow(int64(3), "crm_opportunity", int64(88), "OPP-088", "trade_order", int64(500), "ORD-500", "converted_to", nil, now))
	// Peer 1: ap_bill -> denied
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	mock.ExpectQuery(`SELECT p\.id, p\.role_id, r\.code`).WithArgs(int64(20)).WillReturnRows(mockRolePermRows(salesPerm...))
	// Peer 2: purchase_order -> denied
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	mock.ExpectQuery(`SELECT p\.id, p\.role_id, r\.code`).WithArgs(int64(20)).WillReturnRows(mockRolePermRows(salesPerm...))
	// Peer 3: crm_opportunity -> allowed
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	mock.ExpectQuery(`SELECT p\.id, p\.role_id, r\.code`).WithArgs(int64(20)).WillReturnRows(mockRolePermRows(salesPerm...))

	linksResp, err := svc.GetDocumentLinks(20, "trade_order", 500)
	if err != nil {
		t.Fatalf("GetDocumentLinks: %v", err)
	}
	if len(linksResp.Links) != 1 || linksResp.Links[0].PeerDoctype != "crm_opportunity" {
		t.Fatalf("expected only crm_opportunity link visible to sales_rep, got %+v", linksResp.Links)
	}

	// 8. DELETE /links/:id by unauthorized sales_rep on ap_bill link -> ErrERPPermissionDenied
	mock.ExpectQuery(`SELECT id, source_doctype`).WithArgs(int64(1)).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "source_doctype", "source_id", "source_no", "target_doctype", "target_id", "target_no", "link_type", "created_by", "created_at",
		}).AddRow(int64(1), "purchase_order", int64(302), "PO-001", "ap_bill", int64(301), "AP-001", "generated_from", nil, now))
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	mock.ExpectQuery(`SELECT p\.id, p\.role_id, r\.code`).WithArgs(int64(20)).WillReturnRows(mockRolePermRows(salesPerm...))
	if err := svc.DeleteDocumentLink(20, 1); !errors.Is(err, service.ErrERPPermissionDenied) {
		t.Fatalf("sales_rep DeleteDocumentLink err = %v, want ErrERPPermissionDenied", err)
	}

	// 9. GET /workflow-instances with doctype=purchase_order by sales_rep -> ErrERPPermissionDenied
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	mock.ExpectQuery(`SELECT p\.id, p\.role_id, r\.code`).WithArgs(int64(20)).WillReturnRows(mockRolePermRows(salesPerm...))
	if _, err := svc.ListWorkflowInstances(20, "purchase_order", 0); !errors.Is(err, service.ErrERPPermissionDenied) {
		t.Fatalf("sales_rep ListWorkflowInstances(purchase_order) err = %v, want ErrERPPermissionDenied", err)
	}

	// 10. GET /workflow-instances with empty doctype by sales_rep filters out unauthorized PO instance & keeps own instance
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	mock.ExpectQuery(`SELECT i\.id, i\.definition_id`).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "definition_id", "definition_name", "doctype", "doc_id", "doc_no",
			"doc_title", "doc_amount", "doc_currency", "status", "current_step",
			"steps_snapshot", "submitted_by", "username", "started_at", "finished_at",
		}).
			AddRow(int64(1), int64(1), "采购审批", "purchase_order", int64(302), "PO-001", "采购大单", 99000.0, "CNY", "pending", 1, []byte(`[]`), int64(99), "buyer", now, nil).
			AddRow(int64(2), int64(2), "商机特批", "crm_opportunity", int64(77), "OPP-077", "本人商机", 50000.0, "USD", "pending", 1, []byte(`[]`), int64(20), "sales", now, nil))
	mock.ExpectQuery(`SELECT t\.id, t\.instance_id`).
		WillReturnRows(sqlmock.NewRows([]string{"id", "instance_id", "step_no", "step_name", "assignee_user_id", "username", "status", "comment", "decided_at", "real_decider_id", "created_at"}))
	// Checking instance 1 (purchase_order submitted by 99) -> denied
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code`).WithArgs(int64(20)).WillReturnRows(mockUserRolesRow(4, "销售专员", "sales_rep"))
	mock.ExpectQuery(`SELECT p\.id, p\.role_id, r\.code`).WithArgs(int64(20)).WillReturnRows(mockRolePermRows(salesPerm...))

	wfInsts, err := svc.ListWorkflowInstances(20, "", 0)
	if err != nil {
		t.Fatalf("ListWorkflowInstances(all): %v", err)
	}
	if len(wfInsts) != 1 || wfInsts[0].ID != 2 {
		t.Fatalf("expected only sales_rep's own workflow instance #2, got %+v", wfInsts)
	}

	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestERPPlatform_PrintAmountWordsAndRBACRedaction(t *testing.T) {
	cases := []struct {
		amount float64
		wantCN string
	}{
		{0, "零元整"},
		{12345.67, "壹万贰仟叁佰肆拾伍元陆角柒分"},
		{100000, "壹拾万元整"},
		{1005.03, "壹仟零伍元零叁分"},
		{88.50, "捌拾捌元伍角整"},
	}
	for _, tc := range cases {
		if got := service.AmountToChineseRMB(tc.amount); got != tc.wantCN {
			t.Errorf("AmountToChineseRMB(%.2f) = %q, want %q", tc.amount, got, tc.wantCN)
		}
	}
	if got := service.AmountToEnglishWords("USD", 1234.56); got != "USD One Thousand Two Hundred Thirty-Four and 56/100 Only" {
		t.Fatalf("AmountToEnglishWords = %q", got)
	}

	// Verify server-side price redaction for non-admin user without can_view_price/can_view_cost
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	now := time.Now()
	tplCfg := []byte(`{"show_prices":true,"show_amount_in_words":true,"show_logo":true}`)
	mock.ExpectQuery(`SELECT id, doctype, name, layout_style`).WithArgs("delivery_note").
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "doctype", "name", "layout_style", "paper_size", "accent_color",
			"config_json", "header_html", "footer_html", "is_default", "enabled", "created_by", "created_at", "updated_at",
		}).AddRow(int64(3), "delivery_note", "标准出库单", "modern", "A4", "#2F567E", tplCfg, "", "", true, true, nil, now, now))
	mock.ExpectQuery(`SELECT id, company_name`).WillReturnRows(mockCompanyProfileRows(model.ERPModeTrading))
	mock.ExpectQuery(`SELECT module_key, label, short_label`).WillReturnRows(mockModuleRows(map[string]bool{model.ERPModuleWMS: true}))
	// User 9 is warehouse_keeper with price=false, cost=false
	mock.ExpectQuery(`SELECT p.id, p.role_id, r.code`).WithArgs(int64(9)).
		WillReturnRows(sqlmock.NewRows([]string{
			"id", "role_id", "code", "name", "module_key", "doctype",
			"can_read", "can_create", "can_write", "can_delete", "can_submit", "can_cancel",
			"can_export", "can_print", "only_own", "can_view_price", "can_view_cost", "updated_at",
		}).AddRow(int64(1), int64(6), "warehouse_keeper", "仓库管理员", model.ERPModuleWMS, "*", true, true, true, false, true, false, true, true, false, false, false, now))
	mock.ExpectQuery(`SELECT id, title, scope, content`).WithArgs("selling").
		WillReturnRows(sqlmock.NewRows([]string{"id", "title", "scope", "content", "is_default", "enabled", "created_by", "created_at", "updated_at"}).
			AddRow(int64(1), "标准条款", "selling", "单号 {{doc_no}} 由 {{company_name}} 签发", true, true, nil, now, now))

	svc := service.NewERPPlatformService(repo.NewERPPlatformRepo(db), nil, nil, nil, nil)
	res, err := svc.RenderPrintPreview(9, &model.ERPPrintRenderRequest{
		Doctype:  "delivery_note",
		DocNo:    "DN-202612-0001",
		Currency: "CNY",
		Amount:   9999.00,
	})
	if err != nil {
		t.Fatalf("RenderPrintPreview: %v", err)
	}
	if res.CanViewPrice || res.CanViewCost {
		t.Fatalf("warehouse user must not see price/cost")
	}
	if res.Template.ConfigJSON["show_prices"] != false {
		t.Fatalf("server must force show_prices=false for unauthorized user, got %v", res.Template.ConfigJSON["show_prices"])
	}
	if res.AmountInWordsCN != "" || res.AmountInWordsEN != "" {
		t.Fatalf("amount words must be redacted when user cannot view price/cost")
	}
	if !strings.Contains(res.TermsRendered, "DN-202612-0001") || !strings.Contains(res.TermsRendered, "雅易国际贸易有限公司") {
		t.Fatalf("expected terms placeholders rendered, got %q", res.TermsRendered)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestERPPlatform_CompanyProfileSyncsTradePIProfile(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	svc := service.NewERPPlatformService(repo.NewERPPlatformRepo(db), nil, nil, nil, nil)

	mock.ExpectQuery(`SELECT id, company_name`).WillReturnRows(mockCompanyProfileRows(model.ERPModeForeignTrade))
	mock.ExpectBegin()
	mock.ExpectExec(`INSERT INTO erp_company_profile`).WillReturnResult(sqlmock.NewResult(1, 1))
	mock.ExpectQuery(`SELECT value FROM trade_settings WHERE setting_key = 'pi_profile'`).
		WillReturnRows(sqlmock.NewRows([]string{"value"}).AddRow([]byte(`{"contact_name":"Alice"}`)))
	mock.ExpectExec(`INSERT INTO trade_settings`).WillReturnResult(sqlmock.NewResult(1, 1))
	mock.ExpectCommit()
	mock.ExpectQuery(`SELECT id, company_name`).WillReturnRows(mockCompanyProfileRows(model.ERPModeForeignTrade))

	updated, err := svc.UpdateCompanyProfile(1, &model.UpdateERPCompanyProfileRequest{
		CompanyName:   "雅易国际贸易有限公司",
		CompanyNameEN: "YaERP International Ltd.",
		Abbr:          "YA",
		Phone:         "021-88886666",
		Email:         "erp@yaerp.local",
		BankInfo: &model.ERPCompanyBankInfo{
			BankName:      "Bank of China",
			AccountNumber: "62170001",
		},
	})
	if err != nil {
		t.Fatalf("UpdateCompanyProfile: %v", err)
	}
	if updated.Abbr != "YA" {
		t.Fatalf("unexpected abbr: %s", updated.Abbr)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestERPPlatform_AutomationTaskSummaryMergesERPApprovals(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	autoRepo := repo.NewAutomationRepo(db)
	autoSvc := service.NewAutomationService(autoRepo, nil, nil, nil, nil)
	autoSvc.SetERPApprovalCounter(func(userID int64) (int64, error) {
		if userID != 7 {
			return 0, nil
		}
		return 3, nil
	})

	mock.ExpectQuery(`WITH notif AS`).WithArgs(int64(7)).
		WillReturnRows(sqlmock.NewRows([]string{"pending_approvals", "erp_tasks", "sys_notifs", "total_unread"}).
			AddRow(int64(2), int64(1), int64(4), int64(5)))

	summary, err := autoSvc.TaskCenterSummary(7)
	if err != nil {
		t.Fatalf("TaskCenterSummary: %v", err)
	}
	if summary.PendingApprovals != 5 {
		t.Fatalf("PendingApprovals = %d, want 5 (2 sheet + 3 ERP workflow)", summary.PendingApprovals)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestERPPlatform_DepartmentTreeAndSearchProviderIsolation(t *testing.T) {
	p1 := int64(1)
	tree := service.BuildDepartmentTree([]model.ERPDepartmentNode{
		{ID: 1, Name: "总部"},
		{ID: 2, Name: "供应链中心", ParentID: &p1},
	})
	if len(tree) != 1 || len(tree[0].Children) != 1 || tree[0].Children[0].Name != "供应链中心" {
		t.Fatalf("unexpected department tree: %+v", tree)
	}

	// Registered search provider for disabled module ("wms") MUST NOT be called!
	svc := service.NewERPPlatformService(nil, nil, nil, nil, nil)
	wmsCalled := false
	svc.RegisterSearchProvider(model.ERPModuleWMS, func(ctx context.Context, userID int64, query string, limit int) ([]model.ERPSearchGroup, error) {
		wmsCalled = true
		return []model.ERPSearchGroup{{Category: "items", Label: "物料", ModuleKey: model.ERPModuleWMS, Items: []model.ERPSearchItem{{ID: "1", Title: "PLC"}}}}, nil
	})
	res, err := svc.Search(context.Background(), 1, "PLC", 20)
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if wmsCalled || res.Total != 0 {
		t.Fatalf("disabled wms provider must not be called; wmsCalled=%v total=%d", wmsCalled, res.Total)
	}
}

func TestERPPlatform_Migration087SQLContainsAll19ModulesAndTables(t *testing.T) {
	sqlPath := filepath.Join("..", "..", "migrations", "087_erp_platform_core.sql")
	raw, err := os.ReadFile(sqlPath)
	if err != nil {
		t.Fatalf("read 087_erp_platform_core.sql: %v", err)
	}
	content := string(raw)
	requiredTables := []string{
		"erp_company_profile", "erp_module_configs", "erp_uoms", "erp_uom_conversions",
		"erp_currency_rates", "erp_territories", "erp_branches", "erp_terms_templates",
		"erp_naming_series", "erp_naming_counters", "erp_custom_fields",
		"erp_document_links", "erp_document_activities",
		"erp_workflow_definitions", "erp_workflow_instances", "erp_workflow_tasks",
		"erp_print_templates", "erp_role_permissions", "erp_saved_views",
	}
	for _, tbl := range requiredTables {
		if !strings.Contains(content, "CREATE TABLE IF NOT EXISTS "+tbl) {
			t.Errorf("migration 087 missing CREATE TABLE IF NOT EXISTS %s", tbl)
		}
	}
	for _, m := range service.DefaultERPModules() {
		if !strings.Contains(content, "'"+m.ModuleKey+"'") {
			t.Errorf("migration 087 missing seed for module_key %q", m.ModuleKey)
		}
	}
}
