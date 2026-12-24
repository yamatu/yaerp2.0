package service_test

import (
	"context"
	"database/sql"
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/gin-gonic/gin"

	"yaerp/internal/handler"
	"yaerp/internal/middleware"
	"yaerp/internal/model"
	"yaerp/internal/repo"
	"yaerp/internal/service"
)

// ============================================================================
// Shared Integration Test Doubles
// ============================================================================

type integrationPlatformHooks struct {
	seq          atomic.Int64
	enabled      map[string]bool
	moduleConfig map[string]map[string]any
	links        []model.ERPDocumentLinkInput
	activities   []model.ERPDocumentActivityInput
	notifs       []model.ERPNotificationInput
}

func newIntegrationPlatformHooks() *integrationPlatformHooks {
	return &integrationPlatformHooks{
		enabled: map[string]bool{
			model.ERPModuleWorkspace:     true,
			model.ERPModuleTrade:         true,
			model.ERPModuleWMS:           true,
			model.ERPModuleFinance:       true,
			model.ERPModuleCRM:           true,
			model.ERPModuleProcurement:   true,
			model.ERPModuleManufacturing: true,
			model.ERPModuleQuality:       true,
			model.ERPModuleProjects:      true,
			model.ERPModuleSupport:       true,
			model.ERPModuleHR:            true,
			model.ERPModuleAssets:        true,
		},
		moduleConfig: map[string]map[string]any{
			model.ERPModuleWMS: {"allow_negative_stock": false},
		},
	}
}

func (h *integrationPlatformHooks) IsModuleEnabled(moduleKey string) bool {
	return h.enabled[moduleKey]
}

func (h *integrationPlatformHooks) ModuleConfig(moduleKey string) map[string]any {
	if cfg, ok := h.moduleConfig[moduleKey]; ok {
		return cfg
	}
	return map[string]any{}
}

func (h *integrationPlatformHooks) NextDocNo(_ context.Context, _ *sql.Tx, doctype string) (string, error) {
	n := h.seq.Add(1)
	prefix := strings.ToUpper(strings.ReplaceAll(doctype, "_", ""))
	if len(prefix) > 4 {
		prefix = prefix[:4]
	}
	return prefix + "-202604-000" + string(rune('0'+n%10)), nil
}

func (h *integrationPlatformHooks) RecordLink(_ context.Context, _ *sql.Tx, link model.ERPDocumentLinkInput) error {
	h.links = append(h.links, link)
	return nil
}

func (h *integrationPlatformHooks) LogActivity(_ context.Context, _ *sql.Tx, act model.ERPDocumentActivityInput) error {
	h.activities = append(h.activities, act)
	return nil
}

func (h *integrationPlatformHooks) EvaluateWorkflow(_ context.Context, _ *sql.Tx, _ model.ERPWorkflowEvalInput) (*model.ERPWorkflowEvalResult, error) {
	return &model.ERPWorkflowEvalResult{RequiresApproval: false}, nil
}

func (h *integrationPlatformHooks) Authorize(_ int64, moduleKey, doctype, _ string) (*model.ERPEffectivePermission, error) {
	return &model.ERPEffectivePermission{
		ModuleKey:    moduleKey,
		Doctype:      doctype,
		CanRead:      true,
		CanCreate:    true,
		CanWrite:     true,
		CanDelete:    true,
		CanSubmit:    true,
		CanCancel:    true,
		CanExport:    true,
		CanPrint:     true,
		CanViewPrice: true,
		CanViewCost:  true,
	}, nil
}

func (h *integrationPlatformHooks) NotifyUsers(_ []int64, notif model.ERPNotificationInput) error {
	h.notifs = append(h.notifs, notif)
	return nil
}

type integrationModuleChecker struct {
	enabled map[string]bool
	labels  map[string]string
	ver     atomic.Uint64
}

func (c *integrationModuleChecker) IsModuleEnabled(moduleKey string) bool {
	return c.enabled[moduleKey]
}

func (c *integrationModuleChecker) ModuleLabel(moduleKey string) string {
	if l, ok := c.labels[moduleKey]; ok {
		return l
	}
	return moduleKey
}

func (c *integrationModuleChecker) ModuleCacheVersion() uint64 {
	return c.ver.Load()
}

// ============================================================================
// 1. Migrations 087–093 SQL Syntax, Idempotency & 093 Schema Cross-Check
// ============================================================================

func stripSQLComments(sqlText string) string {
	lines := strings.Split(sqlText, "\n")
	out := make([]string, 0, len(lines))
	for _, line := range lines {
		// Strip single-line comments outside single-quoted strings
		inSingle := false
		cut := len(line)
		for i := 0; i < len(line); i++ {
			ch := line[i]
			if ch == '\'' {
				inSingle = !inSingle
				continue
			}
			if !inSingle && ch == '-' && i+1 < len(line) && line[i+1] == '-' {
				cut = i
				break
			}
		}
		out = append(out, line[:cut])
	}
	return strings.Join(out, "\n")
}

// collectMigrationSchema parses all CREATE TABLE and ALTER TABLE ... ADD COLUMN
// statements from 001–092 so we can verify every table & column referenced by 093.
func collectMigrationSchema(t *testing.T, migrationsDir string) map[string]map[string]bool {
	t.Helper()
	entries, err := os.ReadDir(migrationsDir)
	if err != nil {
		t.Fatalf("read migrations dir: %v", err)
	}

	schema := make(map[string]map[string]bool)
	reCreateTable := regexp.MustCompile(`(?is)CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][a-z0-9_]*)\s*\(`)
	reAlterTable := regexp.MustCompile(`(?is)ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?([a-z_][a-z0-9_]*)\s+([^;]+);`)
	reAddColumn := regexp.MustCompile(`(?i)ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][a-z0-9_]*)\b`)

	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() || !strings.HasSuffix(name, ".sql") || strings.HasPrefix(name, "093_") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(migrationsDir, name))
		if err != nil {
			t.Fatalf("read %s: %v", name, err)
		}
		clean := stripSQLComments(string(raw))

		// Parse CREATE TABLE (...) blocks with balanced parentheses
		for _, loc := range reCreateTable.FindAllStringSubmatchIndex(clean, -1) {
			tableName := strings.ToLower(clean[loc[2]:loc[3]])
			if schema[tableName] == nil {
				schema[tableName] = make(map[string]bool)
			}
			// Find matching closing paren starting right at loc[1]-1 (the opening '(')
			start := loc[1]
			depth := 1
			end := start
			inSingle := false
			for i := start; i < len(clean); i++ {
				ch := clean[i]
				if ch == '\'' {
					inSingle = !inSingle
					continue
				}
				if inSingle {
					continue
				}
				if ch == '(' {
					depth++
				} else if ch == ')' {
					depth--
					if depth == 0 {
						end = i
						break
					}
				}
			}
			body := clean[start:end]
			// Split top-level comma-separated definitions
			var defs []string
			d := 0
			last := 0
			inSingle = false
			for i := 0; i < len(body); i++ {
				ch := body[i]
				if ch == '\'' {
					inSingle = !inSingle
					continue
				}
				if inSingle {
					continue
				}
				switch ch {
				case '(':
					d++
				case ')':
					d--
				case ',':
					if d == 0 {
						defs = append(defs, body[last:i])
						last = i + 1
					}
				}
			}
			defs = append(defs, body[last:])

			for _, def := range defs {
				trimmed := strings.TrimSpace(def)
				if trimmed == "" {
					continue
				}
				fields := strings.Fields(trimmed)
				if len(fields) < 2 {
					continue
				}
				kw := strings.ToUpper(fields[0])
				switch kw {
				case "PRIMARY", "UNIQUE", "FOREIGN", "CONSTRAINT", "CHECK", "EXCLUDE":
					continue
				}
				colName := strings.Trim(strings.ToLower(fields[0]), `"`)
				schema[tableName][colName] = true
			}
		}

		// Parse ALTER TABLE ... ADD COLUMN ...
		for _, m := range reAlterTable.FindAllStringSubmatch(clean, -1) {
			tableName := strings.ToLower(m[1])
			if schema[tableName] == nil {
				schema[tableName] = make(map[string]bool)
			}
			for _, cm := range reAddColumn.FindAllStringSubmatch(m[2], -1) {
				schema[tableName][strings.ToLower(cm[1])] = true
			}
		}
	}

	return schema
}

func TestERPIntegration_Migrations087To093SyntaxIdempotencyAndSchemaRefs(t *testing.T) {
	migrationsDir := filepath.Join("..", "..", "migrations")

	expectedERPFiles := []string{
		"087_erp_platform_core.sql",
		"088_erp_wms_inventory.sql",
		"089_erp_finance.sql",
		"090_erp_crm_buying.sql",
		"091_erp_mfg_qc.sql",
		"092_erp_projects_support_hr_assets.sql",
		"093_erp_trade_integration_indexes.sql",
	}

	reRawCreateTable := regexp.MustCompile(`(?i)\bCREATE\s+TABLE\s+`)
	reSafeCreateTable := regexp.MustCompile(`(?i)\bCREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\b`)
	reRawCreateIndex := regexp.MustCompile(`(?i)\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+`)
	reSafeCreateIndex := regexp.MustCompile(`(?i)\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\b`)
	reRawAddCol := regexp.MustCompile(`(?i)\bADD\s+COLUMN\s+`)
	reSafeAddCol := regexp.MustCompile(`(?i)\bADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\b`)

	for _, fname := range expectedERPFiles {
		raw, err := os.ReadFile(filepath.Join(migrationsDir, fname))
		if err != nil {
			t.Fatalf("expected migration %s to exist: %v", fname, err)
		}
		text := string(raw)
		clean := stripSQLComments(text)

		// Balanced single quotes & parentheses check
		inSingle := false
		parenDepth := 0
		for i := 0; i < len(clean); i++ {
			ch := clean[i]
			if ch == '\'' {
				inSingle = !inSingle
				continue
			}
			if inSingle {
				continue
			}
			if ch == '(' {
				parenDepth++
			} else if ch == ')' {
				parenDepth--
				if parenDepth < 0 {
					t.Fatalf("%s has unbalanced closing parenthesis at byte %d", fname, i)
				}
			}
		}
		if inSingle {
			t.Fatalf("%s has unterminated single-quoted string", fname)
		}
		if parenDepth != 0 {
			t.Fatalf("%s has unbalanced parentheses (final depth=%d)", fname, parenDepth)
		}

		// Balanced DO $$ ... END $$; blocks
		if strings.Count(clean, "$$")%2 != 0 {
			t.Fatalf("%s has unbalanced $$ dollar-quote delimiters", fname)
		}

		// Idempotency checks across all 087-093 migrations
		if rawCnt, safeCnt := len(reRawCreateTable.FindAllString(clean, -1)), len(reSafeCreateTable.FindAllString(clean, -1)); rawCnt != safeCnt {
			t.Fatalf("%s has non-idempotent CREATE TABLE (%d total vs %d IF NOT EXISTS)", fname, rawCnt, safeCnt)
		}
		if rawCnt, safeCnt := len(reRawCreateIndex.FindAllString(clean, -1)), len(reSafeCreateIndex.FindAllString(clean, -1)); rawCnt != safeCnt {
			t.Fatalf("%s has non-idempotent CREATE INDEX (%d total vs %d IF NOT EXISTS)", fname, rawCnt, safeCnt)
		}
		if rawCnt, safeCnt := len(reRawAddCol.FindAllString(clean, -1)), len(reSafeAddCol.FindAllString(clean, -1)); rawCnt != safeCnt {
			t.Fatalf("%s has non-idempotent ADD COLUMN (%d total vs %d IF NOT EXISTS)", fname, rawCnt, safeCnt)
		}
	}

	// Build full schema dictionary from 001–092 and validate EVERY table/column in 093!
	schema := collectMigrationSchema(t, migrationsDir)
	raw093, err := os.ReadFile(filepath.Join(migrationsDir, "093_erp_trade_integration_indexes.sql"))
	if err != nil {
		t.Fatalf("read 093: %v", err)
	}
	sql093 := stripSQLComments(string(raw093))

	// A. Every ALTER TABLE ... ADD CONSTRAINT in 093 must be guarded by pg_constraint check
	//    AND reference real tables and real columns in 001–092.
	reDOBlock := regexp.MustCompile(`(?is)DO\s+\$\$(.*?)\$\$\s*;`)
	reFK := regexp.MustCompile(`(?is)ALTER\s+TABLE\s+([a-z_][a-z0-9_]*)\s+ADD\s+CONSTRAINT\s+([a-z_][a-z0-9_]*)\s+FOREIGN\s+KEY\s*\(([a-z_][a-z0-9_]*)\)\s+REFERENCES\s+([a-z_][a-z0-9_]*)\s*\(([a-z_][a-z0-9_]*)\)`)

	foundFKs := make(map[string]string)
	doBlocks := reDOBlock.FindAllStringSubmatch(sql093, -1)
	if len(doBlocks) == 0 {
		t.Fatalf("093 must define deferred FKs inside idempotent DO $$ blocks")
	}
	for _, blk := range doBlocks {
		body := blk[1]
		if !strings.Contains(strings.ToLower(body), "pg_constraint") {
			t.Fatalf("DO block in 093 missing pg_constraint idempotency guard: %s", body)
		}
		m := reFK.FindStringSubmatch(body)
		if len(m) != 6 {
			t.Fatalf("DO block in 093 does not match expected ADD CONSTRAINT FOREIGN KEY form: %s", body)
		}
		tbl, conName, col, refTbl, refCol := strings.ToLower(m[1]), strings.ToLower(m[2]), strings.ToLower(m[3]), strings.ToLower(m[4]), strings.ToLower(m[5])
		if !strings.Contains(strings.ToLower(body), "'"+conName+"'") {
			t.Fatalf("093 DO block pg_constraint guard name mismatch for constraint %s", conName)
		}
		if schema[tbl] == nil {
			t.Fatalf("093 FK %s references non-existent source table %q", conName, tbl)
		}
		if !schema[tbl][col] {
			t.Fatalf("093 FK %s references non-existent column %s.%s", conName, tbl, col)
		}
		if schema[refTbl] == nil {
			t.Fatalf("093 FK %s references non-existent target table %q", conName, refTbl)
		}
		if !schema[refTbl][refCol] {
			t.Fatalf("093 FK %s references non-existent target column %s.%s", conName, refTbl, refCol)
		}
		foundFKs[tbl+"."+col] = refTbl + "." + refCol
	}

	// Verify all 11 mandatory deferred FKs from Wave 3 specification are present
	requiredFKs := map[string]string{
		"erp_company_profile.default_warehouse_id":  "erp_warehouses.id",
		"erp_ar_invoices.project_id":                "erp_projects.id",
		"erp_ap_bills.purchase_order_id":            "erp_purchase_orders.id",
		"erp_ap_bills.project_id":                   "erp_projects.id",
		"erp_work_orders.project_id":                "erp_projects.id",
		"erp_boms.qc_template_id":                   "erp_qc_templates.id",
		"erp_warranty_rma.linked_ar_credit_note_id": "erp_ar_invoices.id",
		"erp_warranty_rma.linked_stock_entry_id":    "erp_stock_entries.id",
		"erp_assets.ap_bill_id":                     "erp_ap_bills.id",
		"trade_orders.crm_opportunity_id":           "erp_crm_opportunities.id",
		"trade_orders.blanket_order_id":             "erp_blanket_orders.id",
	}
	for src, wantTarget := range requiredFKs {
		gotTarget, ok := foundFKs[src]
		if !ok {
			t.Fatalf("093 missing mandatory deferred FK for %s -> %s", src, wantTarget)
		}
		if gotTarget != wantTarget {
			t.Fatalf("093 deferred FK for %s points to %s, want %s", src, gotTarget, wantTarget)
		}
	}

	// B. Verify EVERY CREATE INDEX in 093 references existing tables & columns in 001–092
	reIdx := regexp.MustCompile(`(?is)CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+([a-z_][a-z0-9_]*)\s+ON\s+([a-z_][a-z0-9_]*)\s*\(([^)]+)\)(?:\s+WHERE\s+([^;]+))?\s*;`)
	idxMatches := reIdx.FindAllStringSubmatch(sql093, -1)
	if len(idxMatches) < 25 {
		t.Fatalf("expected at least 25 high-frequency composite indexes in 093, found %d", len(idxMatches))
	}
	reIdent := regexp.MustCompile(`\b([a-z_][a-z0-9_]*)\b`)
	sqlKeywords := map[string]bool{
		"and": true, "or": true, "not": true, "is": true, "null": true, "in": true,
		"true": true, "false": true, "asc": true, "desc": true, "nulls": true, "first": true, "last": true,
	}
	for _, im := range idxMatches {
		idxName, tbl, colsStr, whereClause := im[1], strings.ToLower(im[2]), im[3], im[4]
		if schema[tbl] == nil {
			t.Fatalf("093 index %s references non-existent table %q", idxName, tbl)
		}
		for _, part := range strings.Split(colsStr, ",") {
			fields := strings.Fields(strings.TrimSpace(part))
			if len(fields) == 0 {
				continue
			}
			col := strings.ToLower(fields[0])
			if !schema[tbl][col] {
				t.Fatalf("093 index %s references non-existent column %s.%s", idxName, tbl, col)
			}
		}
		if whereClause != "" {
			// Strip quoted string literals before validating column identifiers in WHERE clause
			noStrings := regexp.MustCompile(`'[^']*'`).ReplaceAllString(whereClause, "")
			for _, wm := range reIdent.FindAllStringSubmatch(noStrings, -1) {
				tok := strings.ToLower(wm[1])
				if sqlKeywords[tok] {
					continue
				}
				if !schema[tbl][tok] {
					t.Fatalf("093 partial index %s WHERE clause references non-existent column %s.%s", idxName, tbl, tok)
				}
			}
		}
	}

	// C. Verify all INSERT statements in 093 use ON CONFLICT DO NOTHING
	reInsert := regexp.MustCompile(`(?is)INSERT\s+INTO\s+([a-z_][a-z0-9_]*)\s*\(([^)]+)\)[^;]+;`)
	for _, ins := range reInsert.FindAllStringSubmatch(sql093, -1) {
		fullStmt, tbl, colsStr := ins[0], strings.ToLower(ins[1]), ins[2]
		if !strings.Contains(strings.ToUpper(fullStmt), "ON CONFLICT") || !strings.Contains(strings.ToUpper(fullStmt), "DO NOTHING") {
			t.Fatalf("093 INSERT into %s is missing ON CONFLICT ... DO NOTHING", tbl)
		}
		if schema[tbl] == nil {
			t.Fatalf("093 INSERT references non-existent table %q", tbl)
		}
		for _, c := range strings.Split(colsStr, ",") {
			col := strings.ToLower(strings.TrimSpace(c))
			if !schema[tbl][col] {
				t.Fatalf("093 INSERT references non-existent column %s.%s", tbl, col)
			}
		}
	}
}

// ============================================================================
// 2. Cross-Module Contract Wiring Verification
// ============================================================================

func TestERPIntegration_CrossModuleContractWiring(t *testing.T) {
	// Compile-time & runtime narrow interface satisfaction checks
	var (
		_ service.WMSStockPoster          = (*service.ERPWMSService)(nil)
		_ service.FinanceGLPoster         = (*service.ERPFinanceService)(nil)
		_ service.ERPPlatformHooks        = (*service.ERPPlatformService)(nil)
		_ middleware.ModuleStateChecker   = (*service.ERPPlatformService)(nil)
		_ middleware.ModuleGuardCacheable = (*service.ERPPlatformService)(nil)
	)

	db, _, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	platformSvc := service.NewERPPlatformService(repo.NewERPPlatformRepo(db), repo.NewUserRepo(db), nil, nil, nil)
	wmsSvc := service.NewERPWMSService(repo.NewERPWMSRepo(db), platformSvc)
	finSvc := service.NewERPFinanceService(repo.NewERPFinanceRepo(db), platformSvc)
	crmBuySvc := service.NewERPCRMBuyingService(repo.NewERPCRMBuyingRepo(db), platformSvc)
	mfgQCSvc := service.NewERPMfgQCService(repo.NewERPMfgQCRepo(db), platformSvc, wmsSvc)
	opsSvc := service.NewERPOpsService(repo.NewERPOpsRepo(db), repo.NewUserRepo(db), platformSvc)

	// Cross-wire posters identically to backend/erp_wiring.go
	wmsSvc.SetFinanceGLPoster(finSvc)
	crmBuySvc.SetWMSStockPoster(wmsSvc)
	crmBuySvc.SetFinanceGLPoster(finSvc)
	mfgQCSvc.SetFinancePoster(finSvc)
	opsSvc.SetWMSPoster(wmsSvc)
	opsSvc.SetFinancePoster(finSvc)

	// Register all 10 SearchProviders, 10 WorkspaceKPIProviders & 5 WorkflowCallbacks
	platformSvc.RegisterSearchProvider(model.ERPModuleWMS, wmsSvc.SearchProvider)
	platformSvc.RegisterSearchProvider(model.ERPModuleFinance, finSvc.SearchProvider)
	platformSvc.RegisterSearchProvider(model.ERPModuleCRM, crmBuySvc.CRMSearchProvider)
	platformSvc.RegisterSearchProvider(model.ERPModuleProcurement, crmBuySvc.BuyingSearchProvider)
	platformSvc.RegisterSearchProvider(model.ERPModuleManufacturing, mfgQCSvc.MfgSearchProvider)
	platformSvc.RegisterSearchProvider(model.ERPModuleQuality, mfgQCSvc.QCSearchProvider)
	platformSvc.RegisterSearchProvider(model.ERPModuleProjects, opsSvc.ProjectsSearchProvider)
	platformSvc.RegisterSearchProvider(model.ERPModuleSupport, opsSvc.SupportSearchProvider)
	platformSvc.RegisterSearchProvider(model.ERPModuleHR, opsSvc.HRSearchProvider)
	platformSvc.RegisterSearchProvider(model.ERPModuleAssets, opsSvc.AssetsSearchProvider)

	platformSvc.RegisterWorkspaceKPIProvider(model.ERPModuleWMS, wmsSvc.WorkspaceKPIProvider)
	platformSvc.RegisterWorkspaceKPIProvider(model.ERPModuleFinance, finSvc.WorkspaceKPIProvider)
	platformSvc.RegisterWorkspaceKPIProvider(model.ERPModuleCRM, crmBuySvc.CRMWorkspaceKPIProvider)
	platformSvc.RegisterWorkspaceKPIProvider(model.ERPModuleProcurement, crmBuySvc.BuyingWorkspaceKPIProvider)
	platformSvc.RegisterWorkspaceKPIProvider(model.ERPModuleManufacturing, mfgQCSvc.MfgWorkspaceKPIProvider)
	platformSvc.RegisterWorkspaceKPIProvider(model.ERPModuleQuality, mfgQCSvc.QCWorkspaceKPIProvider)
	platformSvc.RegisterWorkspaceKPIProvider(model.ERPModuleProjects, opsSvc.ProjectsKPIProvider)
	platformSvc.RegisterWorkspaceKPIProvider(model.ERPModuleSupport, opsSvc.SupportKPIProvider)
	platformSvc.RegisterWorkspaceKPIProvider(model.ERPModuleHR, opsSvc.HRKPIProvider)
	platformSvc.RegisterWorkspaceKPIProvider(model.ERPModuleAssets, opsSvc.AssetsKPIProvider)

	platformSvc.RegisterWorkflowCallback("expense_claim", finSvc.HandleWorkflowDecision)
	platformSvc.RegisterWorkflowCallback("purchase_order", crmBuySvc.WorkflowCallback)
	platformSvc.RegisterWorkflowCallback("material_request", crmBuySvc.WorkflowCallback)
	platformSvc.RegisterWorkflowCallback("leave_application", opsSvc.HandleWorkflowCallback)
	platformSvc.RegisterWorkflowCallback("leave_request", opsSvc.HandleWorkflowCallback)
}

// ============================================================================
// 3. E2E Flow 1: Trade Order -> AR Invoice -> Multi-Currency Payment with FX
//    Gain/Loss (660302) -> Balanced Double-Entry GL
// ============================================================================

func TestERPIntegration_TradeOrderToARInvoiceToFXPaymentBalancedGL(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	hooks := newIntegrationPlatformHooks()
	finSvc := service.NewERPFinanceService(repo.NewERPFinanceRepo(db), hooks)
	ctx := context.Background()
	now := time.Now()

	arCols := []string{
		"id", "invoice_no", "invoice_type", "return_against_id", "return_against_no",
		"customer_id", "customer_name", "trade_order_id", "trade_order_no",
		"project_id", "owner_id", "owner_name", "cost_center_id", "cost_center_name",
		"invoice_date", "due_date", "payment_term_id", "currency", "exchange_rate",
		"subtotal", "tax_amount", "discount_amount", "total_amount", "base_total_amount",
		"credit_applied_amount", "paid_amount", "outstanding_amount", "status",
		"payment_schedule", "journal_entry_id", "notes", "custom_fields",
		"created_by", "submitted_at", "cancelled_at", "created_at", "updated_at",
	}
	arItemCols := []string{
		"id", "invoice_id", "line_no", "item_id", "sku", "item_name", "qty", "unit",
		"unit_price", "tax_rate", "tax_amount", "line_amount", "income_account_id", "code", "name", "notes",
	}

	// ---- Step 1: Sync AR Invoice from Trade Order #500 ($1,000 USD @ 7.20, credit_applied = $100) with AutoSubmit ----
	mockUserRolesAndPositions(mock, 1, []string{"finance_manager"}, nil)
	mock.ExpectBegin()

	// LoadTradeOrderForSync: order header + items
	mock.ExpectQuery(`FROM trade_orders o`).WithArgs(int64(500)).WillReturnRows(
		sqlmock.NewRows([]string{
			"id", "order_no", "customer_id", "customer_name", "owner_id", "title",
			"currency", "quote_exchange_rate_cny", "pricing_mode", "ordoro_gross_amount",
			"quoted_goods_amount", "freight_mode", "quoted_freight_amount", "payment_fee_amount",
			"credit_applied_amount", "total_amount", "actual_freight_currency", "actual_freight_amount",
			"actual_freight_to_cny_rate", "forwarder_name",
		}).AddRow(
			int64(500), "TO-2026-0500", int64(5), "ACME Trading LLC", int64(2), "LED 智能台灯出口订单",
			"USD", 7.20, "itemized", 0.0,
			1000.0, "included", 0.0, 0.0,
			100.0, 1000.0, "CNY", 0.0,
			1.0, "",
		),
	)
	mock.ExpectQuery(`FROM trade_order_items`).WithArgs(int64(500)).WillReturnRows(
		sqlmock.NewRows([]string{
			"id", "line_no", "sku", "product_name", "quantity", "cancelled_quantity",
			"unit", "quoted_price", "freight_amount", "supplier_name", "purchase_currency", "purchase_price", "status",
		}).AddRow(
			int64(5001), 1, "LAMP-01", "智能台灯", 100.0, 0.0,
			"件", 10.0, 0.0, "深圳光明厂", "CNY", 35.0, "confirmed",
		),
	)

	// Main & Other income accounts (6001, 6051)
	mock.ExpectQuery(`SELECT id FROM erp_accounts WHERE code = \$1`).WithArgs("6001").
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(6001)))
	mock.ExpectQuery(`SELECT id FROM erp_accounts WHERE code = \$1`).WithArgs("6051").
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(6051)))

	// CreateARInvoiceTx (header + line)
	mock.ExpectQuery(`INSERT INTO erp_ar_invoices`).WillReturnRows(
		sqlmock.NewRows([]string{"id", "created_at", "updated_at"}).AddRow(int64(88), now, now),
	)
	mock.ExpectExec(`DELETE FROM erp_ar_invoice_items`).WithArgs(int64(88)).WillReturnResult(sqlmock.NewResult(0, 0))
	mock.ExpectQuery(`INSERT INTO erp_ar_invoice_items`).WillReturnRows(
		sqlmock.NewRows([]string{"id"}).AddRow(int64(881)),
	)

	// AutoSubmit -> submitARInvoiceInTx reloads invoice #88 FOR UPDATE
	mock.ExpectQuery(`SELECT i\.id, i\.invoice_no`).WithArgs(int64(88)).WillReturnRows(
		sqlmock.NewRows(arCols).AddRow(
			int64(88), "ARIN-202604-0001", "invoice", nil, "",
			int64(5), "ACME Trading LLC", int64(500), "TO-2026-0500",
			nil, int64(2), "sales1", nil, "",
			now, now.AddDate(0, 0, 30), nil, "USD", 7.20,
			1000.0, 0.0, 0.0, 1000.0, 7200.0,
			100.0, 0.0, 900.0, "draft",
			[]byte(`[]`), nil, "由外贸订单 TO-2026-0500 一键同步生成", []byte(`{}`),
			int64(1), nil, nil, now, now,
		),
	)
	mock.ExpectQuery(`SELECT it\.id, it\.invoice_id`).WithArgs(int64(88)).WillReturnRows(
		sqlmock.NewRows(arItemCols).AddRow(
			int64(881), int64(88), 1, nil, "LAMP-01", "智能台灯", 100.0, "件",
			10.0, 0.0, 0.0, 1000.0, int64(6001), "6001", "主营业务收入", "",
		),
	)

	// Account lookups for AR submission: 1122 (AR), 6001 (Main Income), 2203 (Customer Advance for credit_applied)
	mock.ExpectQuery(`SELECT id FROM erp_accounts WHERE code = \$1`).WithArgs("1122").
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(1122)))
	mock.ExpectQuery(`SELECT id FROM erp_accounts WHERE code = \$1`).WithArgs("6001").
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(6001)))
	mock.ExpectQuery(`SELECT id FROM erp_accounts WHERE code = \$1`).WithArgs("2203").
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(2203)))

	// Balanced AR Journal #200: Debit 1122 (6480) + Debit 2203 (720) = Credit 6001 (7200)
	mock.ExpectQuery(`INSERT INTO erp_journal_entries`).WillReturnRows(
		sqlmock.NewRows([]string{"id", "created_at", "updated_at"}).AddRow(int64(200), now, now),
	)
	mock.ExpectExec(`DELETE FROM erp_journal_lines`).WithArgs(int64(200)).WillReturnResult(sqlmock.NewResult(0, 0))
	mock.ExpectQuery(`INSERT INTO erp_journal_lines`).
		WithArgs(int64(200), 1, int64(1122), nil, nil, "customer", int64(5), "USD", 7.20, 900.0, 0.0, 6480.0, 0.0, sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(201)))
	mock.ExpectQuery(`INSERT INTO erp_journal_lines`).
		WithArgs(int64(200), 2, int64(2203), nil, nil, "customer", int64(5), "USD", 7.20, 100.0, 0.0, 720.0, 0.0, sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(202)))
	mock.ExpectQuery(`INSERT INTO erp_journal_lines`).
		WithArgs(int64(200), 3, int64(6001), nil, nil, "customer", int64(5), "USD", 7.20, 0.0, 1000.0, 0.0, 7200.0, sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(203)))
	mock.ExpectQuery(`SELECT COALESCE\(SUM\(debit_base\), 0\), COALESCE\(SUM\(credit_base\), 0\)`).WithArgs(int64(200)).
		WillReturnRows(sqlmock.NewRows([]string{"dr", "cr"}).AddRow(7200.0, 7200.0))
	mock.ExpectExec(`UPDATE erp_journal_entries\s+SET status = 'posted', total_debit = \$2, total_credit = \$3, posted_by = \$4`).
		WithArgs(int64(200), 7200.0, 7200.0, int64(1)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`UPDATE erp_ar_invoices\s+SET status = \$2, outstanding_amount = \$3, journal_entry_id = \$4`).
		WithArgs(int64(88), "unpaid", 900.0, int64(200)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()

	// Post-commit reload of AR invoice #88
	mock.ExpectQuery(`SELECT i\.id, i\.invoice_no`).WithArgs(int64(88)).WillReturnRows(
		sqlmock.NewRows(arCols).AddRow(
			int64(88), "ARIN-202604-0001", "invoice", nil, "",
			int64(5), "ACME Trading LLC", int64(500), "TO-2026-0500",
			nil, int64(2), "sales1", nil, "",
			now, now.AddDate(0, 0, 30), nil, "USD", 7.20,
			1000.0, 0.0, 0.0, 1000.0, 7200.0,
			100.0, 0.0, 900.0, "unpaid",
			[]byte(`[]`), int64(200), "由外贸订单 TO-2026-0500 一键同步生成", []byte(`{}`),
			int64(1), now, nil, now, now,
		),
	)
	mock.ExpectQuery(`SELECT it\.id, it\.invoice_id`).WithArgs(int64(88)).WillReturnRows(
		sqlmock.NewRows(arItemCols).AddRow(
			int64(881), int64(88), 1, nil, "LAMP-01", "智能台灯", 100.0, "件",
			10.0, 0.0, 0.0, 1000.0, int64(6001), "6001", "主营业务收入", "",
		),
	)

	arInv, err := finSvc.SyncARInvoiceFromTradeOrder(ctx, 1, 1, 500, &model.SyncARFromTradeOrderRequest{
		AutoSubmit: true,
	})
	if err != nil {
		t.Fatalf("SyncARInvoiceFromTradeOrder failed: %v", err)
	}
	if arInv.Status != "unpaid" || arInv.CreditAppliedAmount != 100.0 || arInv.OutstandingAmount != 900.0 {
		t.Fatalf("unexpected synced AR invoice: status=%s credit=%.2f out=%.2f", arInv.Status, arInv.CreditAppliedAmount, arInv.OutstandingAmount)
	}
	if len(hooks.links) == 0 || hooks.links[0].SourceDoctype != "trade_order" || hooks.links[0].TargetDoctype != "ar_invoice" {
		t.Fatalf("expected trade_order -> ar_invoice document link, got %+v", hooks.links)
	}

	// ---- Step 2: Receive USD $900 @ 7.35 -> Realized FX Gain = +135.00 CNY to 660302, Balanced GL 6615 == 6615 ----
	payCols := []string{
		"id", "payment_no", "payment_type", "party_type", "party_id", "party_name",
		"payment_date", "from_bank_account_id", "from_bank_name", "to_bank_account_id", "to_bank_name",
		"payment_method", "currency", "exchange_rate", "amount", "base_amount",
		"target_currency", "target_exchange_rate", "target_amount",
		"fee_amount", "fx_gain_loss_base", "reference_no", "attachment_id",
		"clearance_date", "status", "journal_entry_id", "remarks",
		"created_by", "submitted_at", "cancelled_at", "created_at", "updated_at",
	}
	allocCols := []string{
		"id", "payment_id", "voucher_type", "voucher_id", "voucher_no",
		"allocated_amount", "voucher_exchange_rate", "fx_gain_loss_base",
	}
	bankCols := []string{
		"id", "name", "account_type", "bank_name", "account_no", "currency",
		"gl_account_id", "gl_code", "gl_name", "opening_balance", "current_balance",
		"is_default", "enabled", "notes", "created_at", "updated_at",
	}

	mockUserRolesAndPositions(mock, 1, []string{"finance_manager"}, nil)
	mock.ExpectBegin()
	mock.ExpectQuery(`SELECT p\.id, p\.payment_no`).WithArgs(int64(77)).WillReturnRows(
		sqlmock.NewRows(payCols).AddRow(
			int64(77), "PAY-202604-0001", "receive", "customer", int64(5), "ACME Trading LLC",
			now, nil, "", int64(2), "PayPal 外币户 (USD)",
			"PayPal", "USD", 7.35, 900.0, 6615.0,
			"USD", 7.35, 0.0,
			0.0, 0.0, "PP-FX-01", nil,
			nil, "draft", nil, "外贸尾款收汇核销",
			int64(1), nil, nil, now, now,
		),
	)
	mock.ExpectQuery(`SELECT id, payment_id, voucher_type`).WithArgs(int64(77)).WillReturnRows(
		sqlmock.NewRows(allocCols).AddRow(int64(1), int64(77), "ar_invoice", int64(88), arInv.InvoiceNo, 900.0, 7.20, 0.0),
	)
	for _, code := range []string{"1122", "2202", "2203", "1123", "2241", "660301", "660302", "100201"} {
		var acctID int64
		switch code {
		case "1122":
			acctID = 1122
		case "2202":
			acctID = 2202
		case "2203":
			acctID = 2203
		case "1123":
			acctID = 1123
		case "2241":
			acctID = 2241
		case "660301":
			acctID = 660301
		case "660302":
			acctID = 660302
		case "100201":
			acctID = 100201
		}
		mock.ExpectQuery(`SELECT id FROM erp_accounts WHERE code = \$1`).WithArgs(code).
			WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(acctID))
	}
	mock.ExpectQuery(`SELECT b\.id, b\.name, b\.account_type`).WithArgs(int64(2)).WillReturnRows(
		sqlmock.NewRows(bankCols).AddRow(
			int64(2), "PayPal 外币户 (USD)", "paypal", "PayPal", "", "USD",
			int64(1012), "1012", "第三方支付", 0.0, 500.0, false, true, "", now, now,
		),
	)
	mock.ExpectQuery(`SELECT i\.id, i\.invoice_no`).WithArgs(int64(88)).WillReturnRows(
		sqlmock.NewRows(arCols).AddRow(
			int64(88), arInv.InvoiceNo, "invoice", nil, "",
			int64(5), "ACME Trading LLC", int64(500), "TO-2026-0500",
			nil, int64(2), "sales1", nil, "",
			now, now.AddDate(0, 0, 30), nil, "USD", 7.20,
			1000.0, 0.0, 0.0, 1000.0, 7200.0,
			100.0, 0.0, 900.0, "unpaid",
			[]byte(`[]`), int64(200), "", []byte(`{}`),
			int64(1), now, nil, now, now,
		),
	)
	mock.ExpectQuery(`SELECT it\.id, it\.invoice_id`).WithArgs(int64(88)).WillReturnRows(sqlmock.NewRows(arItemCols))
	mock.ExpectExec(`UPDATE erp_ar_invoices\s+SET paid_amount = \$2, outstanding_amount = \$3, status = \$4`).
		WithArgs(int64(88), 900.0, 0.0, "paid").WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`UPDATE erp_dunning_notices SET status = 'resolved'`).
		WithArgs(int64(88)).WillReturnResult(sqlmock.NewResult(0, 0))
	mock.ExpectExec(`UPDATE erp_bank_accounts SET current_balance = current_balance \+ \$2`).
		WithArgs(int64(2), 900.0).WillReturnResult(sqlmock.NewResult(0, 1))

	// Balanced Payment Journal #300: Debit 1012 (6615) = Credit 1122 (6480) + Credit 660302 (135)
	mock.ExpectQuery(`INSERT INTO erp_journal_entries`).WillReturnRows(
		sqlmock.NewRows([]string{"id", "created_at", "updated_at"}).AddRow(int64(300), now, now),
	)
	mock.ExpectExec(`DELETE FROM erp_journal_lines`).WithArgs(int64(300)).WillReturnResult(sqlmock.NewResult(0, 0))
	mock.ExpectQuery(`INSERT INTO erp_journal_lines`).
		WithArgs(int64(300), 1, int64(1012), nil, nil, "", nil, "USD", 7.35, 900.0, 0.0, 6615.0, 0.0, sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(301)))
	mock.ExpectQuery(`INSERT INTO erp_journal_lines`).
		WithArgs(int64(300), 2, int64(1122), nil, nil, "customer", int64(5), "USD", 7.20, 0.0, 900.0, 0.0, 6480.0, sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(302)))
	mock.ExpectQuery(`INSERT INTO erp_journal_lines`).
		WithArgs(int64(300), 3, int64(660302), nil, nil, "", nil, "CNY", 1.0, 0.0, 135.0, 0.0, 135.0, sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(303)))
	mock.ExpectQuery(`SELECT COALESCE\(SUM\(debit_base\), 0\), COALESCE\(SUM\(credit_base\), 0\)`).WithArgs(int64(300)).
		WillReturnRows(sqlmock.NewRows([]string{"dr", "cr"}).AddRow(6615.0, 6615.0))
	mock.ExpectExec(`UPDATE erp_journal_entries\s+SET status = 'posted', total_debit = \$2, total_credit = \$3, posted_by = \$4`).
		WithArgs(int64(300), 6615.0, 6615.0, int64(1)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`UPDATE erp_payments\s+SET status = 'submitted', fx_gain_loss_base = \$2, journal_entry_id = \$3`).
		WithArgs(int64(77), 135.0, int64(300)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`DELETE FROM erp_payment_allocations`).WithArgs(int64(77)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(`INSERT INTO erp_payment_allocations`).
		WithArgs(int64(77), "ar_invoice", int64(88), arInv.InvoiceNo, 900.0, 7.20, 135.0).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(2)))
	mock.ExpectCommit()

	// Post-commit reload of payment #77
	mock.ExpectQuery(`SELECT p\.id, p\.payment_no`).WithArgs(int64(77)).WillReturnRows(
		sqlmock.NewRows(payCols).AddRow(
			int64(77), "PAY-202604-0001", "receive", "customer", int64(5), "ACME Trading LLC",
			now, nil, "", int64(2), "PayPal 外币户 (USD)",
			"PayPal", "USD", 7.35, 900.0, 6615.0,
			"USD", 7.35, 0.0,
			0.0, 135.0, "PP-FX-01", nil,
			nil, "submitted", int64(300), "外贸尾款收汇核销",
			int64(1), now, nil, now, now,
		),
	)
	mock.ExpectQuery(`SELECT id, payment_id, voucher_type`).WithArgs(int64(77)).WillReturnRows(
		sqlmock.NewRows(allocCols).AddRow(int64(1), int64(77), "ar_invoice", int64(88), arInv.InvoiceNo, 900.0, 7.20, 135.0),
	)

	payment, err := finSvc.SubmitPayment(ctx, 1, 1, 77)
	if err != nil {
		t.Fatalf("SubmitPayment failed: %v", err)
	}
	if payment.Status != "submitted" || math.Abs(payment.FXGainLossBase-135.0) > 0.001 {
		t.Fatalf("unexpected submitted payment: status=%s fx=%.4f", payment.Status, payment.FXGainLossBase)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet sqlmock expectations: %v", err)
	}
}

// ============================================================================
// 4. E2E Flow 2: PO Receive -> Real ERPWMSService.PostStockMoveTx Ledger
// ============================================================================

func TestERPIntegration_POReceiveToRealWMSStockPosterLedger(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	hooks := newIntegrationPlatformHooks()
	// Wire REAL ERPWMSService into REAL ERPCRMBuyingService sharing ONE *sql.DB!
	wmsSvc := service.NewERPWMSService(repo.NewERPWMSRepo(db), hooks)
	buyingSvc := service.NewERPCRMBuyingService(repo.NewERPCRMBuyingRepo(db), hooks)
	buyingSvc.SetWMSStockPoster(wmsSvc)
	buyingSvc.SetAccessFactsLoader(func(userID int64) ([]string, []string, error) {
		return []string{"purchase_manager"}, []string{"purchasing"}, nil
	})

	now := time.Now()
	itemID := int64(801)
	whID := int64(12)

	// Load submitted PO #301 before receive
	mock.ExpectQuery(`FROM erp_purchase_orders po`).WithArgs(int64(301)).WillReturnRows(
		sqlmock.NewRows(mockPOCols()).AddRow(
			int64(301), "PO-202612-0001", int64(1), "SUP-000001", "华强电子厂", "A",
			"submitted", "to_receive_and_bill", "2026-12-24", "2026-12-30",
			"CNY", 1.0, 1000.0, 0.0, 0.0, 1000.0, 1000.0, "",
			false, false, whID, 0.0, 0.0, nil, nil,
			"", "", []byte(`{}`), int64(5), "buyer", int64(5), now, now, now, 1,
		),
	)
	mock.ExpectQuery(`FROM erp_purchase_order_items pi`).WithArgs(int64(301)).WillReturnRows(
		sqlmock.NewRows(mockPOItemCols()).AddRow(
			int64(3001), int64(301), 1, itemID, "IC-2040", "主控芯片", "", 100.0, 0.0, 0.0, 0.0, 0.0,
			"件", 10.0, 1000.0, 1000.0, "2026-12-30", nil, whID, nil, "", nil, nil, nil, "",
		),
	)

	// Single atomic PostgreSQL transaction across Buying + REAL WMSStockPoster!
	mock.ExpectBegin()
	// 1) Buying updates PO item received quantities & PO header progress
	mock.ExpectExec(`UPDATE erp_purchase_order_items`).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(`SELECT COALESCE\(SUM\(qty\), 0\), COALESCE\(SUM\(received_qty\), 0\)`).WithArgs(int64(301)).
		WillReturnRows(sqlmock.NewRows([]string{"qty", "recv"}).AddRow(100.0, 100.0))
	mock.ExpectQuery(`SELECT per_billed FROM erp_purchase_orders`).WithArgs(int64(301)).
		WillReturnRows(sqlmock.NewRows([]string{"per_billed"}).AddRow(0.0))
	mock.ExpectExec(`UPDATE erp_purchase_orders\s+SET per_received = \$2, status = \$3`).
		WithArgs(int64(301), 100.0, "to_bill").WillReturnResult(sqlmock.NewResult(0, 1))

	// 2) Inside REAL ERPWMSService.PostStockMoveTx (same tx):
	//    Advisory lock on item_id=801 -> Load item -> Load bin FOR UPDATE -> Upsert bin -> Update valuation -> Upsert batch -> Append ledger
	mock.ExpectExec(`SELECT pg_advisory_xact_lock\(\$1, \$2\)`).WithArgs(int64(880001), itemID).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(`SELECT i\.id, i\.item_code`).WithArgs(itemID).
		WillReturnRows(mockWMSItemRows(itemID, "IC-2040", "主控芯片", model.WMSValuationMovingAverage, 20.0, 20.0, true))
	mock.ExpectQuery(`SELECT id, item_id, warehouse_id`).WithArgs(itemID, whID).
		WillReturnRows(mockWMSBinForUpdateRows(99, itemID, whID, 10, 0, 0, 0, 0, 0, 0, 0, 0, 20.0, 200.0, `[{"qty":10,"rate":20}]`))
	mock.ExpectQuery(`INSERT INTO erp_stock_bins`).WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(99)))
	mock.ExpectExec(`UPDATE erp_items SET valuation_rate`).WithArgs(10.9259, itemID).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(`INSERT INTO erp_stock_batches`).WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(501)))
	mock.ExpectQuery(`INSERT INTO erp_stock_ledger`).WillReturnRows(sqlmock.NewRows([]string{"id", "created_at"}).AddRow(int64(9001), now))
	mock.ExpectCommit()

	// Post-commit reload of PO #301
	mock.ExpectQuery(`FROM erp_purchase_orders po`).WithArgs(int64(301)).WillReturnRows(
		sqlmock.NewRows(mockPOCols()).AddRow(
			int64(301), "PO-202612-0001", int64(1), "SUP-000001", "华强电子厂", "A",
			"submitted", "to_bill", "2026-12-24", "2026-12-30",
			"CNY", 1.0, 1000.0, 0.0, 0.0, 1000.0, 1000.0, "",
			false, false, whID, 100.0, 0.0, nil, nil,
			"", "", []byte(`{}`), int64(5), "buyer", int64(5), now, now, now, 1,
		),
	)
	mock.ExpectQuery(`FROM erp_purchase_order_items pi`).WithArgs(int64(301)).WillReturnRows(
		sqlmock.NewRows(mockPOItemCols()).AddRow(
			int64(3001), int64(301), 1, itemID, "IC-2040", "主控芯片", "", 100.0, 100.0, 98.0, 2.0, 0.0,
			"件", 10.0, 1000.0, 1000.0, "2026-12-30", now, whID, nil, "", nil, nil, nil, "",
		),
	)

	res, err := buyingSvc.ReceivePurchaseOrder(context.Background(), 5, 5, 301, &model.ERPPOReceiveRequest{
		Items: []model.ERPPOReceiveItemInput{
			{POItemID: 3001, AcceptedQty: 98, RejectedQty: 2, BatchNo: "B-202612"},
		},
	})
	if err != nil {
		t.Fatalf("ReceivePurchaseOrder -> real ERPWMSService failed: %v", err)
	}
	if res.PurchaseOrder.PerReceived != 100 || res.PurchaseOrder.Status != "to_bill" {
		t.Fatalf("unexpected PO receive state: per_received=%.2f status=%s", res.PurchaseOrder.PerReceived, res.PurchaseOrder.Status)
	}
	if len(res.StockMoves) != 1 || res.StockMoves[0].LedgerID != 9001 || res.StockMoves[0].QtyAfter != 108 {
		t.Fatalf("expected real WMS ledger #9001 with qty_after=108, got %+v", res.StockMoves)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet sqlmock expectations: %v", err)
	}
}

// ============================================================================
// 5. E2E Flow 3: Work Order -> Real ERPWMSService Issue & FG Receipt
// ============================================================================

func TestERPIntegration_WorkOrderToRealWMSIssueAndReceipt(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	hooks := newIntegrationPlatformHooks()
	// Wire REAL ERPWMSService into REAL ERPMfgQCService sharing ONE *sql.DB!
	wmsSvc := service.NewERPWMSService(repo.NewERPWMSRepo(db), hooks)
	mfgSvc := service.NewERPMfgQCService(repo.NewERPMfgQCRepo(db), hooks, wmsSvc)

	ctx := context.Background()
	now := time.Now()

	// Helper to expect ONE real ERPWMSService.PostStockMoveTx call
	expectRealWMSMove := func(itemID int64, code, name string, whID int64, prevQty, prevRate, expectedNewRate float64, ledgerID int64) {
		mock.ExpectExec(`SELECT pg_advisory_xact_lock\(\$1, \$2\)`).WithArgs(int64(880001), itemID).WillReturnResult(sqlmock.NewResult(0, 1))
		mock.ExpectQuery(`SELECT i\.id, i\.item_code`).WithArgs(itemID).
			WillReturnRows(mockWMSItemRows(itemID, code, name, model.WMSValuationMovingAverage, prevRate, prevRate, true))
		mock.ExpectQuery(`SELECT id, item_id, warehouse_id`).WithArgs(itemID, whID).
			WillReturnRows(mockWMSBinForUpdateRows(itemID*10+whID, itemID, whID, prevQty, 0, 0, 0, 0, 0, 0, 0, 0, prevRate, prevQty*prevRate, `[]`))
		mock.ExpectQuery(`INSERT INTO erp_stock_bins`).WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(itemID*10 + whID))
		if expectedNewRate > 0 {
			mock.ExpectExec(`UPDATE erp_items SET valuation_rate`).WithArgs(expectedNewRate, itemID).WillReturnResult(sqlmock.NewResult(0, 1))
		}
		mock.ExpectQuery(`INSERT INTO erp_stock_ledger`).WillReturnRows(sqlmock.NewRows([]string{"id", "created_at"}).AddRow(ledgerID, now))
	}

	woItemsSingle := func(transferred, consumed float64) *sqlmock.Rows {
		return sqlmock.NewRows([]string{
			"id", "work_order_id", "line_no", "item_id", "item_sku", "item_name", "source_warehouse_id",
			"uom", "required_qty", "transferred_qty", "consumed_qty", "unit_cost", "actual_cost",
		}).AddRow(int64(101), int64(1), 1, int64(1001), "RM-LED", "LED 灯珠", int64(1), "PCS", 20.0, transferred, consumed, 5.0, 0.0)
	}

	// ---- Step A: Issue Work Order Materials (Source WH 1 -> WIP WH 2) via REAL ERPWMSService ----
	mock.ExpectBegin()
	mock.ExpectQuery(`FROM erp_work_orders w`).WithArgs(int64(1)).WillReturnRows(mockWorkOrderHeaderRow(1, "not_started", false, 10, 0, 0, 0, 50))
	mock.ExpectQuery(`FROM erp_work_order_items`).WithArgs(int64(1)).WillReturnRows(woItemsSingle(0, 0))
	mock.ExpectQuery(`FROM erp_work_order_operations`).WithArgs(int64(1)).WillReturnRows(mockEmptyWOOpsRows())

	// Outbound RM-LED (-20) from Source WH 1 (prev 100 @ 6.0 -> 80 @ 6.0)
	expectRealWMSMove(1001, "RM-LED", "LED 灯珠", 1, 100, 6.0, 6.0, 7001)
	// Inbound RM-LED (+20) into WIP WH 2 (prev 0 @ 0 -> 20 @ 6.0)
	expectRealWMSMove(1001, "RM-LED", "LED 灯珠", 2, 0, 0.0, 6.0, 7002)

	mock.ExpectExec(`UPDATE erp_work_order_items`).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectExec(`UPDATE erp_work_orders`).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()

	// Post-commit reload
	mock.ExpectQuery(`FROM erp_work_orders w`).WithArgs(int64(1)).WillReturnRows(mockWorkOrderHeaderRow(1, "in_process", false, 10, 10, 0, 0, 50))
	mock.ExpectQuery(`FROM erp_work_order_items`).WithArgs(int64(1)).WillReturnRows(woItemsSingle(20, 0))
	mock.ExpectQuery(`FROM erp_work_order_operations`).WithArgs(int64(1)).WillReturnRows(mockEmptyWOOpsRows())

	issuedWO, err := mfgSvc.IssueWorkOrderMaterials(ctx, 1, 1, 1, &model.WorkOrderIssueMaterialsRequest{})
	if err != nil {
		t.Fatalf("IssueWorkOrderMaterials -> real ERPWMSService failed: %v", err)
	}
	if issuedWO.Status != "in_process" {
		t.Fatalf("expected work order status in_process, got %s", issuedWO.Status)
	}

	// ---- Step B: Complete Work Order (Backflush WIP WH 2 -> FG WH 3) via REAL ERPWMSService ----
	mock.ExpectBegin()
	mock.ExpectQuery(`FROM erp_work_orders w`).WithArgs(int64(1)).WillReturnRows(mockWorkOrderHeaderRow(1, "in_process", false, 10, 10, 0, 0, 50))
	mock.ExpectQuery(`FROM erp_work_order_items`).WithArgs(int64(1)).WillReturnRows(woItemsSingle(20, 0))
	mock.ExpectQuery(`FROM erp_work_order_operations`).WithArgs(int64(1)).WillReturnRows(mockEmptyWOOpsRows())

	// Backflush RM-LED (-20) from WIP WH 2 (prev 20 @ 6.0 -> 0 @ 6.0, material cost = 120.0)
	expectRealWMSMove(1001, "RM-LED", "LED 灯珠", 2, 20, 6.0, 6.0, 7003)
	mock.ExpectExec(`UPDATE erp_work_order_items`).WillReturnResult(sqlmock.NewResult(0, 1))
	// Receive FG-LAMP-01 (+10) into FG WH 3 at unit cost = (120 + 50) / 10 = 17.0
	expectRealWMSMove(10, "FG-LAMP-01", "智能台灯", 3, 0, 0.0, 17.0, 7004)
	mock.ExpectExec(`UPDATE erp_work_orders`).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()

	// Post-commit reload
	mock.ExpectQuery(`FROM erp_work_orders w`).WithArgs(int64(1)).WillReturnRows(mockWorkOrderHeaderRow(1, "completed", false, 10, 10, 10, 120, 50))
	mock.ExpectQuery(`FROM erp_work_order_items`).WithArgs(int64(1)).WillReturnRows(woItemsSingle(20, 20))
	mock.ExpectQuery(`FROM erp_work_order_operations`).WithArgs(int64(1)).WillReturnRows(mockEmptyWOOpsRows())

	completedWO, err := mfgSvc.CompleteWorkOrder(ctx, 1, 1, 1, &model.WorkOrderCompleteRequest{CompletedQty: 10})
	if err != nil {
		t.Fatalf("CompleteWorkOrder -> real ERPWMSService failed: %v", err)
	}
	if completedWO.Status != "completed" || completedWO.ProducedQty != 10 {
		t.Fatalf("expected completed work order with produced_qty=10, got status=%s produced=%.2f", completedWO.Status, completedWO.ProducedQty)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet sqlmock expectations: %v", err)
	}
}

// ============================================================================
// 6. E2E Flow 4: Asset Monthly Depreciation -> Real ERPFinanceService GL Journal
// ============================================================================

func TestERPIntegration_AssetMonthlyDepreciationToRealFinanceGLPoster(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	hooks := newIntegrationPlatformHooks()
	// Wire REAL ERPFinanceService as FinanceGLPoster into REAL ERPOpsService sharing ONE *sql.DB!
	finSvc := service.NewERPFinanceService(repo.NewERPFinanceRepo(db), hooks)
	opsSvc := service.NewERPOpsService(repo.NewERPOpsRepo(db), nil, hooks)
	opsSvc.SetFinancePoster(finSvc)

	dueCols := []string{
		"id", "asset_id", "asset_no", "asset_name",
		"period_no", "schedule_date", "period", "depr_amount", "accum_depr_after", "net_value_after",
		"status", "created_at",
		"cost_center_id", "salvage_value",
		"accum_depr_account_id", "depr_expense_account_id",
		"accum_depr_account_code", "depr_expense_account_code",
	}
	now := time.Now()
	schedDate := time.Date(2026, 4, 30, 0, 0, 0, 0, time.UTC)

	// Single atomic PostgreSQL transaction across Ops Depreciation + REAL FinanceGLPoster!
	mock.ExpectBegin()
	mock.ExpectQuery(`SELECT s\.id, s\.asset_id, a\.asset_no`).WithArgs("2026-04").WillReturnRows(
		sqlmock.NewRows(dueCols).
			AddRow(int64(101), int64(1), "AST-2026-0001", "MacBook Pro 研发本", 1, schedDate, "2026-04", 950.0, 950.0, 35050.0, "scheduled", now, int64(1), 1800.0, nil, nil, "1602", "660203").
			AddRow(int64(102), int64(2), "AST-2026-0002", "CNC 加工中心", 36, schedDate, "2026-04", 2000.0, 228000.0, 12000.0, "scheduled", now, int64(2), 12000.0, nil, nil, "1602", "6401"),
	)

	// REAL ERPFinanceService.GetAccountIDByCode calls (660203, 1602, 6401; 1602 cached on 2nd asset)
	mock.ExpectQuery(`SELECT id FROM erp_accounts WHERE code = \$1`).WithArgs("660203").
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(660203)))
	mock.ExpectQuery(`SELECT id FROM erp_accounts WHERE code = \$1`).WithArgs("1602").
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(1602)))
	mock.ExpectQuery(`SELECT id FROM erp_accounts WHERE code = \$1`).WithArgs("6401").
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(6401)))

	// REAL ERPFinanceService.PostJournalTx inserts balanced journal #8801 (Debit 950+2000 == Credit 950+2000 == 2950.00)
	mock.ExpectQuery(`INSERT INTO erp_journal_entries`).WillReturnRows(
		sqlmock.NewRows([]string{"id", "created_at", "updated_at"}).AddRow(int64(8801), now, now),
	)
	mock.ExpectExec(`DELETE FROM erp_journal_lines`).WithArgs(int64(8801)).WillReturnResult(sqlmock.NewResult(0, 0))
	mock.ExpectQuery(`INSERT INTO erp_journal_lines`).
		WithArgs(int64(8801), 1, int64(660203), int64(1), nil, "", nil, "CNY", 1.0, 950.0, 0.0, 950.0, 0.0, sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(901)))
	mock.ExpectQuery(`INSERT INTO erp_journal_lines`).
		WithArgs(int64(8801), 2, int64(1602), int64(1), nil, "", nil, "CNY", 1.0, 0.0, 950.0, 0.0, 950.0, sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(902)))
	mock.ExpectQuery(`INSERT INTO erp_journal_lines`).
		WithArgs(int64(8801), 3, int64(6401), int64(2), nil, "", nil, "CNY", 1.0, 2000.0, 0.0, 2000.0, 0.0, sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(903)))
	mock.ExpectQuery(`INSERT INTO erp_journal_lines`).
		WithArgs(int64(8801), 4, int64(1602), int64(2), nil, "", nil, "CNY", 1.0, 0.0, 2000.0, 0.0, 2000.0, sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(int64(904)))
	// DB-side SQL SUM balance verification & post
	mock.ExpectQuery(`SELECT COALESCE\(SUM\(debit_base\), 0\), COALESCE\(SUM\(credit_base\), 0\)`).WithArgs(int64(8801)).
		WillReturnRows(sqlmock.NewRows([]string{"dr", "cr"}).AddRow(2950.0, 2950.0))
	mock.ExpectExec(`UPDATE erp_journal_entries\s+SET status = 'posted', total_debit = \$2, total_credit = \$3, posted_by = \$4`).
		WithArgs(int64(8801), 2950.0, 2950.0, int64(1)).WillReturnResult(sqlmock.NewResult(0, 1))

	// Ops marks schedules posted & updates asset book values (Asset #2 becomes fully_depreciated)
	mock.ExpectExec(`UPDATE erp_asset_depreciation_schedules SET`).WithArgs(int64(8801), int64(101)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(`SELECT COUNT\(\*\) FROM erp_asset_depreciation_schedules`).WithArgs(int64(1)).
		WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(35))
	mock.ExpectExec(`UPDATE erp_assets SET`).WithArgs(950.0, 35050.0, "active", int64(1)).WillReturnResult(sqlmock.NewResult(0, 1))

	mock.ExpectExec(`UPDATE erp_asset_depreciation_schedules SET`).WithArgs(int64(8801), int64(102)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectQuery(`SELECT COUNT\(\*\) FROM erp_asset_depreciation_schedules`).WithArgs(int64(2)).
		WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(0))
	mock.ExpectExec(`UPDATE erp_assets SET`).WithArgs(228000.0, 12000.0, "fully_depreciated", int64(2)).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()

	res, err := opsSvc.RunMonthlyDepreciation(context.Background(), 1, 1, "2026-04")
	if err != nil {
		t.Fatalf("RunMonthlyDepreciation -> real ERPFinanceService failed: %v", err)
	}
	if res.ProcessedCount != 2 || math.Abs(res.TotalDeprAmount-2950.0) > 0.001 || res.JournalEntryID == nil || *res.JournalEntryID != 8801 {
		t.Fatalf("unexpected depreciation result: %+v", res)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet sqlmock expectations: %v", err)
	}
}

// ============================================================================
// 7. E2E Flow 5: Disabled Module -> 403 MODULE_DISABLED Across ALL 10 Guarded
//    Route Prefixes + Read-Only Impersonation Defense-in-Depth
// ============================================================================

func TestERPIntegration_All10GuardedPrefixesReturn403ModuleDisabled(t *testing.T) {
	gin.SetMode(gin.TestMode)

	db, _, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	hooks := newIntegrationPlatformHooks()
	wmsHandler := handler.NewERPWMSHandler(service.NewERPWMSService(repo.NewERPWMSRepo(db), hooks))
	finHandler := handler.NewERPFinanceHandler(service.NewERPFinanceService(repo.NewERPFinanceRepo(db), hooks))
	crmBuyHandler := handler.NewERPCRMBuyingHandler(service.NewERPCRMBuyingService(repo.NewERPCRMBuyingRepo(db), hooks))
	mfgQCHandler := handler.NewERPMfgQCHandler(service.NewERPMfgQCService(repo.NewERPMfgQCRepo(db), hooks, nil))
	opsHandler := handler.NewERPOpsHandler(service.NewERPOpsService(repo.NewERPOpsRepo(db), nil, hooks))

	checker := &integrationModuleChecker{
		enabled: map[string]bool{}, // All 10 enterprise modules start disabled (default foreign_trade mode)
		labels: map[string]string{
			model.ERPModuleWMS:           "物料与仓储 WMS",
			model.ERPModuleFinance:       "财务与会计中心",
			model.ERPModuleCRM:           "客户关系 CRM",
			model.ERPModuleProcurement:   "采购供应链",
			model.ERPModuleManufacturing: "生产制造 MES",
			model.ERPModuleQuality:       "质量管理 QMS",
			model.ERPModuleProjects:      "项目管理",
			model.ERPModuleSupport:       "售后工单与 RMA",
			model.ERPModuleHR:            "人事与假勤",
			model.ERPModuleAssets:        "固定资产",
		},
	}

	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set("user_id", int64(1))
		c.Set("real_user_id", int64(1))
		if c.GetHeader("X-Test-RO-Impersonate") == "1" {
			c.Set("impersonating", true)
			c.Set("impersonation_can_edit", false)
		}
		c.Next()
	})
	api := r.Group("/api")

	// Mount all 10 guarded domain groups identically to backend/erp_wiring.go
	wmsHandler.RegisterRoutes(api, middleware.RequireModuleEnabled(checker, model.ERPModuleWMS))
	finHandler.RegisterRoutes(api, middleware.RequireModuleEnabled(checker, model.ERPModuleFinance))
	crmBuyHandler.RegisterCRMRoutes(api, middleware.RequireModuleEnabled(checker, model.ERPModuleCRM))
	crmBuyHandler.RegisterBuyingRoutes(api, middleware.RequireModuleEnabled(checker, model.ERPModuleProcurement))
	mfgQCHandler.RegisterMfgRoutes(api, middleware.RequireModuleEnabled(checker, model.ERPModuleManufacturing))
	mfgQCHandler.RegisterQCRoutes(api, middleware.RequireModuleEnabled(checker, model.ERPModuleQuality))
	opsHandler.RegisterProjectRoutes(api, middleware.RequireModuleEnabled(checker, model.ERPModuleProjects))
	opsHandler.RegisterSupportRoutes(api, middleware.RequireModuleEnabled(checker, model.ERPModuleSupport))
	opsHandler.RegisterHRRoutes(api, middleware.RequireModuleEnabled(checker, model.ERPModuleHR))
	opsHandler.RegisterAssetRoutes(api, middleware.RequireModuleEnabled(checker, model.ERPModuleAssets))

	cases := []struct {
		moduleKey string
		method    string
		path      string
	}{
		{model.ERPModuleWMS, http.MethodGet, "/api/erp/wms/summary"},
		{model.ERPModuleFinance, http.MethodGet, "/api/erp/finance/accounts"},
		{model.ERPModuleCRM, http.MethodGet, "/api/erp/crm/dashboard"},
		{model.ERPModuleProcurement, http.MethodGet, "/api/erp/buying/suppliers"},
		{model.ERPModuleManufacturing, http.MethodGet, "/api/erp/mfg/dashboard"},
		{model.ERPModuleQuality, http.MethodGet, "/api/erp/qc/dashboard"},
		{model.ERPModuleProjects, http.MethodGet, "/api/erp/projects/dashboard"},
		{model.ERPModuleSupport, http.MethodGet, "/api/erp/support/dashboard"},
		{model.ERPModuleHR, http.MethodGet, "/api/erp/hr/dashboard"},
		{model.ERPModuleAssets, http.MethodGet, "/api/erp/assets/dashboard"},
	}

	for _, tc := range cases {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(tc.method, tc.path, nil)
		r.ServeHTTP(rec, req)

		if rec.Code != http.StatusForbidden {
			t.Fatalf("disabled %s (%s): HTTP status = %d, want 403; body=%s", tc.moduleKey, tc.path, rec.Code, rec.Body.String())
		}
		var payload struct {
			Code      int    `json:"code"`
			ErrorCode string `json:"error_code"`
			ModuleKey string `json:"module_key"`
			Data      struct {
				ModuleKey string `json:"module_key"`
			} `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
			t.Fatalf("disabled %s (%s): invalid JSON: %v", tc.moduleKey, tc.path, err)
		}
		if payload.Code != -1 || payload.ErrorCode != middleware.ErrorCodeModuleDisabled || payload.ModuleKey != tc.moduleKey || payload.Data.ModuleKey != tc.moduleKey {
			t.Fatalf("disabled %s (%s): unexpected body=%s", tc.moduleKey, tc.path, rec.Body.String())
		}
	}

	// Verify read-only impersonation returns 403 on POST even when module IS enabled and cache version bumped
	checker.enabled[model.ERPModuleWMS] = true
	checker.ver.Add(1)
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/erp/wms/items", strings.NewReader(`{}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Test-RO-Impersonate", "1")
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for read-only impersonation POST on enabled WMS, got %d body=%s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), middleware.ErrorCodeModuleDisabled) {
		t.Fatalf("expected read-only impersonation rejection (not MODULE_DISABLED) after enabling WMS, got %s", rec.Body.String())
	}
}
