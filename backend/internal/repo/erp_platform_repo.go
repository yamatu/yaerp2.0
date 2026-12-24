package repo

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/lib/pq"

	"yaerp/internal/model"
)

type sqlExecutor interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

type ERPPlatformRepo struct {
	db *sql.DB
}

func NewERPPlatformRepo(db *sql.DB) *ERPPlatformRepo {
	return &ERPPlatformRepo{db: db}
}

func (r *ERPPlatformRepo) DB() *sql.DB {
	return r.db
}

func (r *ERPPlatformRepo) executor(tx *sql.Tx) sqlExecutor {
	if tx != nil {
		return tx
	}
	return r.db
}

// ============================================================================
// Company Profile & Trade PI Bidirectional Sync
// ============================================================================

func (r *ERPPlatformRepo) GetCompanyProfile() (*model.ERPCompanyProfile, error) {
	var p model.ERPCompanyProfile
	var bankRaw, onboardRaw, extraRaw []byte
	var defaultWarehouseID, logoAttachmentID, updatedBy sql.NullInt64

	err := r.db.QueryRow(`
		SELECT id, company_name, company_name_en, abbr, company_mode, tax_id,
		       legal_representative, default_currency, default_tax_rate,
		       fiscal_year_name, fiscal_year_start_md, settlement_start_day,
		       valuation_method, credit_limit_policy, default_warehouse_id,
		       default_incoterm, default_home_route, logo_attachment_id,
		       phone, email, website, address_cn, address_en,
		       COALESCE(bank_info, '{}'::jsonb), letter_head_html,
		       COALESCE(onboarding_state, '{}'::jsonb), COALESCE(extra_settings, '{}'::jsonb),
		       updated_by, created_at, updated_at
		FROM erp_company_profile
		WHERE id = 1
	`).Scan(
		&p.ID, &p.CompanyName, &p.CompanyNameEN, &p.Abbr, &p.CompanyMode, &p.TaxID,
		&p.LegalRepresentative, &p.DefaultCurrency, &p.DefaultTaxRate,
		&p.FiscalYearName, &p.FiscalYearStartMD, &p.SettlementStartDay,
		&p.ValuationMethod, &p.CreditLimitPolicy, &defaultWarehouseID,
		&p.DefaultIncoterm, &p.DefaultHomeRoute, &logoAttachmentID,
		&p.Phone, &p.Email, &p.Website, &p.AddressCN, &p.AddressEN,
		&bankRaw, &p.LetterHeadHTML,
		&onboardRaw, &extraRaw,
		&updatedBy, &p.CreatedAt, &p.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return &model.ERPCompanyProfile{
			ID:                 1,
			CompanyName:        "YaERP 2.0 企业工作台",
			Abbr:               "YA",
			CompanyMode:        model.ERPModeForeignTrade,
			DefaultCurrency:    "CNY",
			DefaultTaxRate:     13.0,
			FiscalYearName:     fmt.Sprintf("%d", time.Now().Year()),
			FiscalYearStartMD:  "01-01",
			SettlementStartDay: 1,
			ValuationMethod:    "moving_average",
			CreditLimitPolicy:  "warn",
			DefaultIncoterm:    "FOB",
			DefaultHomeRoute:   "/",
			OnboardingState:    map[string]any{},
			ExtraSettings:      map[string]any{},
		}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get erp company profile: %w", err)
	}
	if defaultWarehouseID.Valid {
		v := defaultWarehouseID.Int64
		p.DefaultWarehouseID = &v
	}
	if logoAttachmentID.Valid {
		v := logoAttachmentID.Int64
		p.LogoAttachmentID = &v
		p.LogoURL = fmt.Sprintf("/api/files/%d/content", v)
	}
	if updatedBy.Valid {
		v := updatedBy.Int64
		p.UpdatedBy = &v
	}
	if len(bankRaw) > 0 {
		_ = json.Unmarshal(bankRaw, &p.BankInfo)
	}
	p.OnboardingState = map[string]any{}
	if len(onboardRaw) > 0 {
		_ = json.Unmarshal(onboardRaw, &p.OnboardingState)
	}
	p.ExtraSettings = map[string]any{}
	if len(extraRaw) > 0 {
		_ = json.Unmarshal(extraRaw, &p.ExtraSettings)
	}
	return &p, nil
}

func (r *ERPPlatformRepo) UpdateCompanyProfile(p *model.ERPCompanyProfile, updatedBy int64, syncPIProfile bool) (*model.ERPCompanyProfile, error) {
	bankRaw, err := json.Marshal(p.BankInfo)
	if err != nil {
		return nil, err
	}
	extra := p.ExtraSettings
	if extra == nil {
		extra = map[string]any{}
	}
	extraRaw, err := json.Marshal(extra)
	if err != nil {
		return nil, err
	}

	tx, err := r.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	_, err = tx.Exec(`
		INSERT INTO erp_company_profile (
			id, company_name, company_name_en, abbr, tax_id, legal_representative,
			default_currency, default_tax_rate, fiscal_year_name, fiscal_year_start_md,
			settlement_start_day, valuation_method, credit_limit_policy, default_warehouse_id,
			default_incoterm, default_home_route, logo_attachment_id,
			phone, email, website, address_cn, address_en,
			bank_info, letter_head_html, extra_settings, updated_by, updated_at
		) VALUES (
			1, $1, $2, $3, $4, $5,
			$6, $7, $8, $9,
			$10, $11, $12, $13,
			$14, $15, $16,
			$17, $18, $19, $20, $21,
			$22, $23, $24, $25, NOW()
		)
		ON CONFLICT (id) DO UPDATE SET
			company_name         = EXCLUDED.company_name,
			company_name_en      = EXCLUDED.company_name_en,
			abbr                 = EXCLUDED.abbr,
			tax_id               = EXCLUDED.tax_id,
			legal_representative = EXCLUDED.legal_representative,
			default_currency     = EXCLUDED.default_currency,
			default_tax_rate     = EXCLUDED.default_tax_rate,
			fiscal_year_name     = EXCLUDED.fiscal_year_name,
			fiscal_year_start_md = EXCLUDED.fiscal_year_start_md,
			settlement_start_day = EXCLUDED.settlement_start_day,
			valuation_method     = EXCLUDED.valuation_method,
			credit_limit_policy  = EXCLUDED.credit_limit_policy,
			default_warehouse_id = EXCLUDED.default_warehouse_id,
			default_incoterm     = EXCLUDED.default_incoterm,
			default_home_route   = EXCLUDED.default_home_route,
			logo_attachment_id   = EXCLUDED.logo_attachment_id,
			phone                = EXCLUDED.phone,
			email                = EXCLUDED.email,
			website              = EXCLUDED.website,
			address_cn           = EXCLUDED.address_cn,
			address_en           = EXCLUDED.address_en,
			bank_info            = EXCLUDED.bank_info,
			letter_head_html     = EXCLUDED.letter_head_html,
			extra_settings       = EXCLUDED.extra_settings,
			updated_by           = EXCLUDED.updated_by,
			updated_at           = NOW()
	`,
		p.CompanyName, p.CompanyNameEN, p.Abbr, p.TaxID, p.LegalRepresentative,
		p.DefaultCurrency, p.DefaultTaxRate, p.FiscalYearName, p.FiscalYearStartMD,
		p.SettlementStartDay, p.ValuationMethod, p.CreditLimitPolicy, p.DefaultWarehouseID,
		p.DefaultIncoterm, p.DefaultHomeRoute, p.LogoAttachmentID,
		p.Phone, p.Email, p.Website, p.AddressCN, p.AddressEN,
		bankRaw, p.LetterHeadHTML, extraRaw, updatedBy,
	)
	if err != nil {
		return nil, fmt.Errorf("update erp company profile: %w", err)
	}

	if syncPIProfile {
		if err := r.syncPIProfileTx(tx, updatedBy, p); err != nil {
			return nil, fmt.Errorf("sync trade_settings.pi_profile: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return r.GetCompanyProfile()
}

func (r *ERPPlatformRepo) syncPIProfileTx(tx *sql.Tx, userID int64, p *model.ERPCompanyProfile) error {
	var existingRaw []byte
	existing := model.TradePIProfile{}
	err := tx.QueryRow(`SELECT value FROM trade_settings WHERE setting_key = 'pi_profile'`).Scan(&existingRaw)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		// If trade_settings doesn't exist in a minimal test schema, ignore cleanly.
		return nil
	}
	if len(existingRaw) > 0 {
		_ = json.Unmarshal(existingRaw, &existing)
	}

	if strings.TrimSpace(p.CompanyNameEN) != "" {
		existing.CompanyName = strings.TrimSpace(p.CompanyNameEN)
	} else if strings.TrimSpace(p.CompanyName) != "" {
		existing.CompanyName = strings.TrimSpace(p.CompanyName)
	}
	if strings.TrimSpace(p.AddressEN) != "" {
		existing.Address = strings.TrimSpace(p.AddressEN)
	} else if strings.TrimSpace(p.AddressCN) != "" {
		existing.Address = strings.TrimSpace(p.AddressCN)
	}
	if strings.TrimSpace(p.Phone) != "" {
		existing.Phone = strings.TrimSpace(p.Phone)
	}
	if strings.TrimSpace(p.Email) != "" {
		existing.Email = strings.TrimSpace(p.Email)
	}
	if strings.TrimSpace(p.TaxID) != "" {
		existing.TaxID = strings.TrimSpace(p.TaxID)
	}
	if strings.TrimSpace(p.BankInfo.BankName) != "" {
		existing.BankName = strings.TrimSpace(p.BankInfo.BankName)
	}
	if strings.TrimSpace(p.BankInfo.BankAddress) != "" {
		existing.BankAddress = strings.TrimSpace(p.BankInfo.BankAddress)
	}
	if strings.TrimSpace(p.BankInfo.AccountName) != "" {
		existing.AccountName = strings.TrimSpace(p.BankInfo.AccountName)
	}
	if strings.TrimSpace(p.BankInfo.AccountNumber) != "" {
		existing.AccountNumber = strings.TrimSpace(p.BankInfo.AccountNumber)
	}
	if strings.TrimSpace(p.BankInfo.SwiftCode) != "" {
		existing.SwiftCode = strings.TrimSpace(p.BankInfo.SwiftCode)
	}
	if strings.TrimSpace(p.BankInfo.BeneficiaryAddress) != "" {
		existing.BeneficiaryAddress = strings.TrimSpace(p.BankInfo.BeneficiaryAddress)
	}
	if strings.TrimSpace(p.BankInfo.DefaultNotes) != "" {
		existing.DefaultNotes = strings.TrimSpace(p.BankInfo.DefaultNotes)
	}

	encoded, err := json.Marshal(existing)
	if err != nil {
		return err
	}
	_, err = tx.Exec(`
		INSERT INTO trade_settings (setting_key, value, updated_by, updated_at)
		VALUES ('pi_profile', $1, $2, NOW())
		ON CONFLICT (setting_key) DO UPDATE SET
			value = EXCLUDED.value,
			updated_by = EXCLUDED.updated_by,
			updated_at = NOW()
	`, encoded, userID)
	return err
}

func (r *ERPPlatformRepo) UpdateOnboardingState(state map[string]any, updatedBy int64) error {
	if state == nil {
		state = map[string]any{}
	}
	raw, err := json.Marshal(state)
	if err != nil {
		return err
	}
	_, err = r.db.Exec(`
		UPDATE erp_company_profile
		SET onboarding_state = $1, updated_by = $2, updated_at = NOW()
		WHERE id = 1
	`, raw, updatedBy)
	return err
}

// ============================================================================
// Modules & Company Mode
// ============================================================================

func (r *ERPPlatformRepo) ListModules() ([]model.ERPModuleConfig, error) {
	rows, err := r.db.Query(`
		SELECT module_key, label, short_label, icon, group_id, route, depends_on,
		       enabled, sort_order, COALESCE(config_json, '{}'::jsonb), updated_by, updated_at
		FROM erp_module_configs
		ORDER BY sort_order ASC, module_key ASC
	`)
	if err != nil {
		return nil, fmt.Errorf("list erp modules: %w", err)
	}
	defer rows.Close()

	modules := make([]model.ERPModuleConfig, 0, 19)
	for rows.Next() {
		var m model.ERPModuleConfig
		var cfgRaw []byte
		var updatedBy sql.NullInt64
		if err := rows.Scan(
			&m.ModuleKey, &m.Label, &m.ShortLabel, &m.Icon, &m.GroupID,
			&m.Route, &m.DependsOn, &m.Enabled, &m.SortOrder, &cfgRaw,
			&updatedBy, &m.UpdatedAt,
		); err != nil {
			return nil, err
		}
		if updatedBy.Valid {
			v := updatedBy.Int64
			m.UpdatedBy = &v
		}
		m.ConfigJSON = map[string]any{}
		if len(cfgRaw) > 0 {
			_ = json.Unmarshal(cfgRaw, &m.ConfigJSON)
		}
		modules = append(modules, m)
	}
	return modules, rows.Err()
}

func (r *ERPPlatformRepo) ApplyModeAndModules(mode string, states map[string]bool, updatedBy int64) ([]model.ERPModuleConfig, error) {
	tx, err := r.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	if _, err := tx.Exec(`
		UPDATE erp_company_profile
		SET company_mode = $1, updated_by = $2, updated_at = NOW()
		WHERE id = 1
	`, mode, updatedBy); err != nil {
		return nil, fmt.Errorf("update company mode: %w", err)
	}

	for key, enabled := range states {
		if _, err := tx.Exec(`
			UPDATE erp_module_configs
			SET enabled = $1, updated_by = $2, updated_at = NOW()
			WHERE module_key = $3
		`, enabled, updatedBy, key); err != nil {
			return nil, fmt.Errorf("update module %s: %w", key, err)
		}
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return r.ListModules()
}

func (r *ERPPlatformRepo) UpdateModule(moduleKey string, enabled *bool, configJSON map[string]any, updatedBy int64, newMode *string) (*model.ERPModuleConfig, error) {
	tx, err := r.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	var currentEnabled bool
	var currentCfgRaw []byte
	err = tx.QueryRow(`SELECT enabled, COALESCE(config_json, '{}'::jsonb) FROM erp_module_configs WHERE module_key = $1 FOR UPDATE`, moduleKey).
		Scan(&currentEnabled, &currentCfgRaw)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("模块 %q 不存在", moduleKey)
	}
	if err != nil {
		return nil, err
	}

	nextEnabled := currentEnabled
	if enabled != nil {
		nextEnabled = *enabled
	}
	nextCfg := map[string]any{}
	if len(currentCfgRaw) > 0 {
		_ = json.Unmarshal(currentCfgRaw, &nextCfg)
	}
	if configJSON != nil {
		for k, v := range configJSON {
			nextCfg[k] = v
		}
	}
	cfgBytes, err := json.Marshal(nextCfg)
	if err != nil {
		return nil, err
	}

	if _, err := tx.Exec(`
		UPDATE erp_module_configs
		SET enabled = $1, config_json = $2, updated_by = $3, updated_at = NOW()
		WHERE module_key = $4
	`, nextEnabled, cfgBytes, updatedBy, moduleKey); err != nil {
		return nil, err
	}

	if newMode != nil && strings.TrimSpace(*newMode) != "" {
		if _, err := tx.Exec(`
			UPDATE erp_company_profile
			SET company_mode = $1, updated_by = $2, updated_at = NOW()
			WHERE id = 1
		`, strings.TrimSpace(*newMode), updatedBy); err != nil {
			return nil, err
		}
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}

	modules, err := r.ListModules()
	if err != nil {
		return nil, err
	}
	for index := range modules {
		if modules[index].ModuleKey == moduleKey {
			return &modules[index], nil
		}
	}
	return nil, fmt.Errorf("模块 %q 不存在", moduleKey)
}

// ============================================================================
// Setup Masters: UOMs & Conversions
// ============================================================================

func (r *ERPPlatformRepo) ListUOMs() ([]model.ERPUOM, []model.ERPUOMConversion, error) {
	rows, err := r.db.Query(`
		SELECT id, code, name, category, must_be_whole_number, enabled, created_at
		FROM erp_uoms ORDER BY id ASC
	`)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()

	uoms := make([]model.ERPUOM, 0)
	for rows.Next() {
		var u model.ERPUOM
		if err := rows.Scan(&u.ID, &u.Code, &u.Name, &u.Category, &u.MustBeWholeNumber, &u.Enabled, &u.CreatedAt); err != nil {
			return nil, nil, err
		}
		uoms = append(uoms, u)
	}
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}

	cRows, err := r.db.Query(`SELECT id, from_uom, to_uom, factor FROM erp_uom_conversions ORDER BY id ASC`)
	if err != nil {
		return nil, nil, err
	}
	defer cRows.Close()

	convs := make([]model.ERPUOMConversion, 0)
	for cRows.Next() {
		var c model.ERPUOMConversion
		if err := cRows.Scan(&c.ID, &c.FromUOM, &c.ToUOM, &c.Factor); err != nil {
			return nil, nil, err
		}
		convs = append(convs, c)
	}
	return uoms, convs, cRows.Err()
}

func (r *ERPPlatformRepo) CreateUOM(in *model.ERPUOM) (*model.ERPUOM, error) {
	err := r.db.QueryRow(`
		INSERT INTO erp_uoms (code, name, category, must_be_whole_number, enabled)
		VALUES ($1, $2, $3, $4, $5)
		RETURNING id, created_at
	`, in.Code, in.Name, in.Category, in.MustBeWholeNumber, in.Enabled).Scan(&in.ID, &in.CreatedAt)
	return in, err
}

func (r *ERPPlatformRepo) UpdateUOM(id int64, in *model.ERPUOM) (*model.ERPUOM, error) {
	err := r.db.QueryRow(`
		UPDATE erp_uoms
		SET code = $1, name = $2, category = $3, must_be_whole_number = $4, enabled = $5
		WHERE id = $6
		RETURNING id, code, name, category, must_be_whole_number, enabled, created_at
	`, in.Code, in.Name, in.Category, in.MustBeWholeNumber, in.Enabled, id).
		Scan(&in.ID, &in.Code, &in.Name, &in.Category, &in.MustBeWholeNumber, &in.Enabled, &in.CreatedAt)
	return in, err
}

func (r *ERPPlatformRepo) DeleteUOM(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_uoms WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPPlatformRepo) CreateUOMConversion(in *model.ERPUOMConversion) (*model.ERPUOMConversion, error) {
	err := r.db.QueryRow(`
		INSERT INTO erp_uom_conversions (from_uom, to_uom, factor)
		VALUES ($1, $2, $3)
		ON CONFLICT (from_uom, to_uom) DO UPDATE SET factor = EXCLUDED.factor
		RETURNING id
	`, in.FromUOM, in.ToUOM, in.Factor).Scan(&in.ID)
	return in, err
}

func (r *ERPPlatformRepo) DeleteUOMConversion(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_uom_conversions WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// ============================================================================
// Setup Masters: Currency Rates
// ============================================================================

func (r *ERPPlatformRepo) ListCurrencyRates() ([]model.ERPCurrencyRate, error) {
	rows, err := r.db.Query(`
		SELECT id, from_currency, to_currency, rate, TO_CHAR(effective_date, 'YYYY-MM-DD'),
		       for_buying, for_selling, notes, created_by, created_at
		FROM erp_currency_rates
		ORDER BY effective_date DESC, from_currency ASC, to_currency ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]model.ERPCurrencyRate, 0)
	for rows.Next() {
		var c model.ERPCurrencyRate
		var createdBy sql.NullInt64
		if err := rows.Scan(&c.ID, &c.FromCurrency, &c.ToCurrency, &c.Rate, &c.EffectiveDate, &c.ForBuying, &c.ForSelling, &c.Notes, &createdBy, &c.CreatedAt); err != nil {
			return nil, err
		}
		if createdBy.Valid {
			v := createdBy.Int64
			c.CreatedBy = &v
		}
		items = append(items, c)
	}
	return items, rows.Err()
}

func (r *ERPPlatformRepo) CreateCurrencyRate(in *model.ERPCurrencyRate) (*model.ERPCurrencyRate, error) {
	err := r.db.QueryRow(`
		INSERT INTO erp_currency_rates (from_currency, to_currency, rate, effective_date, for_buying, for_selling, notes, created_by)
		VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8)
		ON CONFLICT (from_currency, to_currency, effective_date) DO UPDATE SET
			rate = EXCLUDED.rate,
			for_buying = EXCLUDED.for_buying,
			for_selling = EXCLUDED.for_selling,
			notes = EXCLUDED.notes
		RETURNING id, TO_CHAR(effective_date, 'YYYY-MM-DD'), created_at
	`, in.FromCurrency, in.ToCurrency, in.Rate, in.EffectiveDate, in.ForBuying, in.ForSelling, in.Notes, in.CreatedBy).
		Scan(&in.ID, &in.EffectiveDate, &in.CreatedAt)
	return in, err
}

func (r *ERPPlatformRepo) UpdateCurrencyRate(id int64, in *model.ERPCurrencyRate) (*model.ERPCurrencyRate, error) {
	err := r.db.QueryRow(`
		UPDATE erp_currency_rates
		SET from_currency = $1, to_currency = $2, rate = $3, effective_date = $4::date,
		    for_buying = $5, for_selling = $6, notes = $7
		WHERE id = $8
		RETURNING id, TO_CHAR(effective_date, 'YYYY-MM-DD'), created_at
	`, in.FromCurrency, in.ToCurrency, in.Rate, in.EffectiveDate, in.ForBuying, in.ForSelling, in.Notes, id).
		Scan(&in.ID, &in.EffectiveDate, &in.CreatedAt)
	return in, err
}

func (r *ERPPlatformRepo) DeleteCurrencyRate(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_currency_rates WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// ============================================================================
// Setup Masters: Territories, Branches, Terms, Departments
// ============================================================================

func (r *ERPPlatformRepo) ListTerritories() ([]model.ERPTerritory, error) {
	rows, err := r.db.Query(`
		SELECT id, name, parent_id, is_group, sort_order, created_at
		FROM erp_territories ORDER BY sort_order ASC, id ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]model.ERPTerritory, 0)
	for rows.Next() {
		var t model.ERPTerritory
		var parentID sql.NullInt64
		if err := rows.Scan(&t.ID, &t.Name, &parentID, &t.IsGroup, &t.SortOrder, &t.CreatedAt); err != nil {
			return nil, err
		}
		if parentID.Valid {
			v := parentID.Int64
			t.ParentID = &v
		}
		items = append(items, t)
	}
	return items, rows.Err()
}

func (r *ERPPlatformRepo) CreateTerritory(in *model.ERPTerritory) (*model.ERPTerritory, error) {
	err := r.db.QueryRow(`
		INSERT INTO erp_territories (name, parent_id, is_group, sort_order)
		VALUES ($1, $2, $3, $4)
		RETURNING id, created_at
	`, in.Name, in.ParentID, in.IsGroup, in.SortOrder).Scan(&in.ID, &in.CreatedAt)
	return in, err
}

func (r *ERPPlatformRepo) UpdateTerritory(id int64, in *model.ERPTerritory) (*model.ERPTerritory, error) {
	err := r.db.QueryRow(`
		UPDATE erp_territories
		SET name = $1, parent_id = $2, is_group = $3, sort_order = $4
		WHERE id = $5
		RETURNING id, created_at
	`, in.Name, in.ParentID, in.IsGroup, in.SortOrder, id).Scan(&in.ID, &in.CreatedAt)
	return in, err
}

func (r *ERPPlatformRepo) DeleteTerritory(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_territories WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPPlatformRepo) ListBranches() ([]model.ERPBranch, error) {
	rows, err := r.db.Query(`
		SELECT b.id, b.code, b.name, b.address, b.phone, b.manager_id,
		       COALESCE(u.username, ''), b.enabled, b.created_at
		FROM erp_branches b
		LEFT JOIN users u ON u.id = b.manager_id
		ORDER BY b.id ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]model.ERPBranch, 0)
	for rows.Next() {
		var b model.ERPBranch
		var managerID sql.NullInt64
		if err := rows.Scan(&b.ID, &b.Code, &b.Name, &b.Address, &b.Phone, &managerID, &b.ManagerName, &b.Enabled, &b.CreatedAt); err != nil {
			return nil, err
		}
		if managerID.Valid {
			v := managerID.Int64
			b.ManagerID = &v
		}
		items = append(items, b)
	}
	return items, rows.Err()
}

func (r *ERPPlatformRepo) CreateBranch(in *model.ERPBranch) (*model.ERPBranch, error) {
	err := r.db.QueryRow(`
		INSERT INTO erp_branches (code, name, address, phone, manager_id, enabled)
		VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING id, created_at
	`, in.Code, in.Name, in.Address, in.Phone, in.ManagerID, in.Enabled).Scan(&in.ID, &in.CreatedAt)
	return in, err
}

func (r *ERPPlatformRepo) UpdateBranch(id int64, in *model.ERPBranch) (*model.ERPBranch, error) {
	err := r.db.QueryRow(`
		UPDATE erp_branches
		SET code = $1, name = $2, address = $3, phone = $4, manager_id = $5, enabled = $6
		WHERE id = $7
		RETURNING id, created_at
	`, in.Code, in.Name, in.Address, in.Phone, in.ManagerID, in.Enabled, id).Scan(&in.ID, &in.CreatedAt)
	return in, err
}

func (r *ERPPlatformRepo) DeleteBranch(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_branches WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPPlatformRepo) ListTermsTemplates(scope string) ([]model.ERPTermsTemplate, error) {
	query := `
		SELECT id, title, scope, content, is_default, enabled, created_by, created_at, updated_at
		FROM erp_terms_templates
	`
	args := []any{}
	if strings.TrimSpace(scope) != "" {
		query += ` WHERE scope = $1`
		args = append(args, strings.TrimSpace(scope))
	}
	query += ` ORDER BY is_default DESC, id ASC`

	rows, err := r.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]model.ERPTermsTemplate, 0)
	for rows.Next() {
		var t model.ERPTermsTemplate
		var createdBy sql.NullInt64
		if err := rows.Scan(&t.ID, &t.Title, &t.Scope, &t.Content, &t.IsDefault, &t.Enabled, &createdBy, &t.CreatedAt, &t.UpdatedAt); err != nil {
			return nil, err
		}
		if createdBy.Valid {
			v := createdBy.Int64
			t.CreatedBy = &v
		}
		items = append(items, t)
	}
	return items, rows.Err()
}

func (r *ERPPlatformRepo) GetTermsTemplate(id int64) (*model.ERPTermsTemplate, error) {
	var t model.ERPTermsTemplate
	var createdBy sql.NullInt64
	err := r.db.QueryRow(`
		SELECT id, title, scope, content, is_default, enabled, created_by, created_at, updated_at
		FROM erp_terms_templates WHERE id = $1
	`, id).Scan(&t.ID, &t.Title, &t.Scope, &t.Content, &t.IsDefault, &t.Enabled, &createdBy, &t.CreatedAt, &t.UpdatedAt)
	if err != nil {
		return nil, err
	}
	if createdBy.Valid {
		v := createdBy.Int64
		t.CreatedBy = &v
	}
	return &t, nil
}

func (r *ERPPlatformRepo) CreateTermsTemplate(in *model.ERPTermsTemplate) (*model.ERPTermsTemplate, error) {
	tx, err := r.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if in.IsDefault {
		if _, err := tx.Exec(`UPDATE erp_terms_templates SET is_default = FALSE WHERE scope = $1`, in.Scope); err != nil {
			return nil, err
		}
	}
	if err := tx.QueryRow(`
		INSERT INTO erp_terms_templates (title, scope, content, is_default, enabled, created_by)
		VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING id, created_at, updated_at
	`, in.Title, in.Scope, in.Content, in.IsDefault, in.Enabled, in.CreatedBy).Scan(&in.ID, &in.CreatedAt, &in.UpdatedAt); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return in, nil
}

func (r *ERPPlatformRepo) UpdateTermsTemplate(id int64, in *model.ERPTermsTemplate) (*model.ERPTermsTemplate, error) {
	tx, err := r.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if in.IsDefault {
		if _, err := tx.Exec(`UPDATE erp_terms_templates SET is_default = FALSE WHERE scope = $1 AND id <> $2`, in.Scope, id); err != nil {
			return nil, err
		}
	}
	if err := tx.QueryRow(`
		UPDATE erp_terms_templates
		SET title = $1, scope = $2, content = $3, is_default = $4, enabled = $5, updated_at = NOW()
		WHERE id = $6
		RETURNING id, created_at, updated_at
	`, in.Title, in.Scope, in.Content, in.IsDefault, in.Enabled, id).Scan(&in.ID, &in.CreatedAt, &in.UpdatedAt); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return in, nil
}

func (r *ERPPlatformRepo) DeleteTermsTemplate(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_terms_templates WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPPlatformRepo) ListERPDepartments() ([]model.ERPDepartmentNode, error) {
	rows, err := r.db.Query(`
		SELECT d.id, COALESCE(d.code, ''), d.name, d.description, d.parent_id,
		       d.manager_user_id, COALESCE(u.username, ''), COALESCE(d.sort_order, 0),
		       d.created_at, d.updated_at,
		       COALESCE(array_agg(dm.user_id ORDER BY dm.user_id) FILTER (WHERE dm.user_id IS NOT NULL), '{}')
		FROM departments d
		LEFT JOIN users u ON u.id = d.manager_user_id
		LEFT JOIN department_members dm ON dm.department_id = d.id
		GROUP BY d.id, u.username
		ORDER BY d.sort_order ASC, d.name ASC, d.id ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]model.ERPDepartmentNode, 0)
	for rows.Next() {
		var d model.ERPDepartmentNode
		var parentID, managerID sql.NullInt64
		var memberIDsText string
		if err := rows.Scan(
			&d.ID, &d.Code, &d.Name, &d.Description, &parentID,
			&managerID, &d.ManagerName, &d.SortOrder,
			&d.CreatedAt, &d.UpdatedAt, &memberIDsText,
		); err != nil {
			return nil, err
		}
		if parentID.Valid {
			v := parentID.Int64
			d.ParentID = &v
		}
		if managerID.Valid {
			v := managerID.Int64
			d.ManagerUserID = &v
		}
		d.MemberIDs = parsePostgresIntArray(memberIDsText)
		d.MemberCount = len(d.MemberIDs)
		items = append(items, d)
	}
	return items, rows.Err()
}

func (r *ERPPlatformRepo) CreateERPDepartment(in *model.ERPDepartmentInput, createdBy int64) (*model.ERPDepartmentNode, error) {
	var d model.ERPDepartmentNode
	err := r.db.QueryRow(`
		INSERT INTO departments (name, description, code, parent_id, manager_user_id, sort_order, created_by)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		RETURNING id, code, name, description, parent_id, manager_user_id, sort_order, created_at, updated_at
	`, in.Name, in.Description, in.Code, in.ParentID, in.ManagerUserID, in.SortOrder, createdBy).Scan(
		&d.ID, &d.Code, &d.Name, &d.Description, &d.ParentID, &d.ManagerUserID, &d.SortOrder, &d.CreatedAt, &d.UpdatedAt,
	)
	d.MemberIDs = []int64{}
	return &d, err
}

func (r *ERPPlatformRepo) UpdateERPDepartment(id int64, in *model.ERPDepartmentInput) (*model.ERPDepartmentNode, error) {
	var d model.ERPDepartmentNode
	err := r.db.QueryRow(`
		UPDATE departments
		SET name = $1, description = $2, code = $3, parent_id = $4, manager_user_id = $5, sort_order = $6, updated_at = NOW()
		WHERE id = $7
		RETURNING id, code, name, description, parent_id, manager_user_id, sort_order, created_at, updated_at
	`, in.Name, in.Description, in.Code, in.ParentID, in.ManagerUserID, in.SortOrder, id).Scan(
		&d.ID, &d.Code, &d.Name, &d.Description, &d.ParentID, &d.ManagerUserID, &d.SortOrder, &d.CreatedAt, &d.UpdatedAt,
	)
	d.MemberIDs = []int64{}
	return &d, err
}

// ============================================================================
// Naming Series & Atomic Sequence Counters
// ============================================================================

func (r *ERPPlatformRepo) ListNamingSeries() ([]model.ERPNamingSeries, error) {
	rows, err := r.db.Query(`
		SELECT doctype, label, pattern, reset_period, padding, updated_by, updated_at
		FROM erp_naming_series
		ORDER BY doctype ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]model.ERPNamingSeries, 0)
	for rows.Next() {
		var s model.ERPNamingSeries
		var updatedBy sql.NullInt64
		if err := rows.Scan(&s.Doctype, &s.Label, &s.Pattern, &s.ResetPeriod, &s.Padding, &updatedBy, &s.UpdatedAt); err != nil {
			return nil, err
		}
		if updatedBy.Valid {
			v := updatedBy.Int64
			s.UpdatedBy = &v
		}
		items = append(items, s)
	}
	return items, rows.Err()
}

func (r *ERPPlatformRepo) GetNamingSeries(ctx context.Context, tx *sql.Tx, doctype string) (*model.ERPNamingSeries, error) {
	var s model.ERPNamingSeries
	var updatedBy sql.NullInt64
	err := r.executor(tx).QueryRowContext(ctx, `
		SELECT doctype, label, pattern, reset_period, padding, updated_by, updated_at
		FROM erp_naming_series WHERE doctype = $1
	`, doctype).Scan(&s.Doctype, &s.Label, &s.Pattern, &s.ResetPeriod, &s.Padding, &updatedBy, &s.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if updatedBy.Valid {
		v := updatedBy.Int64
		s.UpdatedBy = &v
	}
	return &s, nil
}

func (r *ERPPlatformRepo) UpsertNamingSeries(s *model.ERPNamingSeries, updatedBy int64) (*model.ERPNamingSeries, error) {
	err := r.db.QueryRow(`
		INSERT INTO erp_naming_series (doctype, label, pattern, reset_period, padding, updated_by, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6, NOW())
		ON CONFLICT (doctype) DO UPDATE SET
			label        = CASE WHEN EXCLUDED.label <> '' THEN EXCLUDED.label ELSE erp_naming_series.label END,
			pattern      = EXCLUDED.pattern,
			reset_period = EXCLUDED.reset_period,
			padding      = EXCLUDED.padding,
			updated_by   = EXCLUDED.updated_by,
			updated_at   = NOW()
		RETURNING doctype, label, pattern, reset_period, padding, updated_at
	`, s.Doctype, s.Label, s.Pattern, s.ResetPeriod, s.Padding, updatedBy).
		Scan(&s.Doctype, &s.Label, &s.Pattern, &s.ResetPeriod, &s.Padding, &s.UpdatedAt)
	if err != nil {
		return nil, err
	}
	s.UpdatedBy = &updatedBy
	return s, nil
}

func (r *ERPPlatformRepo) NextNamingSeqTx(ctx context.Context, tx *sql.Tx, doctype, periodKey string) (int64, error) {
	var seq int64
	err := r.executor(tx).QueryRowContext(ctx, `
		INSERT INTO erp_naming_counters (doctype, period_key, current_seq)
		VALUES ($1, $2, 1)
		ON CONFLICT (doctype, period_key)
		DO UPDATE SET current_seq = erp_naming_counters.current_seq + 1
		RETURNING current_seq
	`, doctype, periodKey).Scan(&seq)
	if err != nil {
		return 0, fmt.Errorf("next naming sequence for %s/%s: %w", doctype, periodKey, err)
	}
	return seq, nil
}

// ============================================================================
// Custom Fields
// ============================================================================

func (r *ERPPlatformRepo) ListCustomFields(doctype string, enabledOnly bool) ([]model.ERPCustomField, error) {
	clauses := []string{"1=1"}
	args := []any{}
	idx := 1
	if strings.TrimSpace(doctype) != "" {
		clauses = append(clauses, fmt.Sprintf("doctype = $%d", idx))
		args = append(args, strings.TrimSpace(doctype))
		idx++
	}
	if enabledOnly {
		clauses = append(clauses, "enabled = TRUE")
	}
	query := fmt.Sprintf(`
		SELECT id, doctype, field_key, label, field_type, COALESCE(options, '[]'::jsonb),
		       default_value, placeholder, is_required, show_in_list, show_in_print,
		       sort_order, enabled, created_by, created_at, updated_at
		FROM erp_custom_fields
		WHERE %s
		ORDER BY doctype ASC, sort_order ASC, id ASC
	`, strings.Join(clauses, " AND "))

	rows, err := r.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]model.ERPCustomField, 0)
	for rows.Next() {
		var f model.ERPCustomField
		var optsRaw []byte
		var createdBy sql.NullInt64
		if err := rows.Scan(
			&f.ID, &f.Doctype, &f.FieldKey, &f.Label, &f.FieldType, &optsRaw,
			&f.DefaultValue, &f.Placeholder, &f.IsRequired, &f.ShowInList, &f.ShowInPrint,
			&f.SortOrder, &f.Enabled, &createdBy, &f.CreatedAt, &f.UpdatedAt,
		); err != nil {
			return nil, err
		}
		if createdBy.Valid {
			v := createdBy.Int64
			f.CreatedBy = &v
		}
		f.Options = []string{}
		if len(optsRaw) > 0 {
			_ = json.Unmarshal(optsRaw, &f.Options)
		}
		items = append(items, f)
	}
	return items, rows.Err()
}

func (r *ERPPlatformRepo) CreateCustomField(f *model.ERPCustomField) (*model.ERPCustomField, error) {
	opts := f.Options
	if opts == nil {
		opts = []string{}
	}
	optsRaw, _ := json.Marshal(opts)
	err := r.db.QueryRow(`
		INSERT INTO erp_custom_fields (
			doctype, field_key, label, field_type, options, default_value, placeholder,
			is_required, show_in_list, show_in_print, sort_order, enabled, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
		RETURNING id, created_at, updated_at
	`, f.Doctype, f.FieldKey, f.Label, f.FieldType, optsRaw, f.DefaultValue, f.Placeholder,
		f.IsRequired, f.ShowInList, f.ShowInPrint, f.SortOrder, f.Enabled, f.CreatedBy).
		Scan(&f.ID, &f.CreatedAt, &f.UpdatedAt)
	f.Options = opts
	return f, err
}

func (r *ERPPlatformRepo) UpdateCustomField(id int64, f *model.ERPCustomField) (*model.ERPCustomField, error) {
	opts := f.Options
	if opts == nil {
		opts = []string{}
	}
	optsRaw, _ := json.Marshal(opts)
	err := r.db.QueryRow(`
		UPDATE erp_custom_fields
		SET doctype = $1, field_key = $2, label = $3, field_type = $4, options = $5,
		    default_value = $6, placeholder = $7, is_required = $8, show_in_list = $9,
		    show_in_print = $10, sort_order = $11, enabled = $12, updated_at = NOW()
		WHERE id = $13
		RETURNING id, created_at, updated_at
	`, f.Doctype, f.FieldKey, f.Label, f.FieldType, optsRaw, f.DefaultValue, f.Placeholder,
		f.IsRequired, f.ShowInList, f.ShowInPrint, f.SortOrder, f.Enabled, id).
		Scan(&f.ID, &f.CreatedAt, &f.UpdatedAt)
	f.Options = opts
	return f, err
}

func (r *ERPPlatformRepo) DeleteCustomField(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_custom_fields WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// ============================================================================
// Document Links (Connections Bar)
// ============================================================================

func (r *ERPPlatformRepo) CreateDocumentLinkTx(ctx context.Context, tx *sql.Tx, in *model.ERPDocumentLinkInput) (*model.ERPDocumentLink, error) {
	linkType := strings.TrimSpace(in.LinkType)
	if linkType == "" {
		linkType = "generated_from"
	}
	var out model.ERPDocumentLink
	var createdBy sql.NullInt64
	err := r.executor(tx).QueryRowContext(ctx, `
		INSERT INTO erp_document_links (
			source_doctype, source_id, source_no, target_doctype, target_id, target_no, link_type, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
		ON CONFLICT (source_doctype, source_id, target_doctype, target_id) DO UPDATE SET
			source_no = CASE WHEN EXCLUDED.source_no <> '' THEN EXCLUDED.source_no ELSE erp_document_links.source_no END,
			target_no = CASE WHEN EXCLUDED.target_no <> '' THEN EXCLUDED.target_no ELSE erp_document_links.target_no END,
			link_type = EXCLUDED.link_type
		RETURNING id, source_doctype, source_id, source_no, target_doctype, target_id, target_no, link_type, created_by, created_at
	`, in.SourceDoctype, in.SourceID, in.SourceNo, in.TargetDoctype, in.TargetID, in.TargetNo, linkType, in.CreatedBy).Scan(
		&out.ID, &out.SourceDoctype, &out.SourceID, &out.SourceNo,
		&out.TargetDoctype, &out.TargetID, &out.TargetNo, &out.LinkType, &createdBy, &out.CreatedAt,
	)
	if err != nil {
		return nil, err
	}
	if createdBy.Valid {
		v := createdBy.Int64
		out.CreatedBy = &v
	}
	return &out, nil
}

func (r *ERPPlatformRepo) ListDocumentLinks(doctype string, docID int64) ([]model.ERPDocumentLink, error) {
	rows, err := r.db.Query(`
		SELECT id, source_doctype, source_id, source_no, target_doctype, target_id, target_no, link_type, created_by, created_at
		FROM erp_document_links
		WHERE (source_doctype = $1 AND source_id = $2)
		   OR (target_doctype = $1 AND target_id = $2)
		ORDER BY created_at DESC, id DESC
	`, doctype, docID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]model.ERPDocumentLink, 0)
	for rows.Next() {
		var l model.ERPDocumentLink
		var createdBy sql.NullInt64
		if err := rows.Scan(
			&l.ID, &l.SourceDoctype, &l.SourceID, &l.SourceNo,
			&l.TargetDoctype, &l.TargetID, &l.TargetNo, &l.LinkType, &createdBy, &l.CreatedAt,
		); err != nil {
			return nil, err
		}
		if createdBy.Valid {
			v := createdBy.Int64
			l.CreatedBy = &v
		}
		items = append(items, l)
	}
	return items, rows.Err()
}

func (r *ERPPlatformRepo) GetDocumentLink(id int64) (*model.ERPDocumentLink, error) {
	var l model.ERPDocumentLink
	var createdBy sql.NullInt64
	err := r.db.QueryRow(`
		SELECT id, source_doctype, source_id, source_no, target_doctype, target_id, target_no, link_type, created_by, created_at
		FROM erp_document_links
		WHERE id = $1
	`, id).Scan(
		&l.ID, &l.SourceDoctype, &l.SourceID, &l.SourceNo,
		&l.TargetDoctype, &l.TargetID, &l.TargetNo, &l.LinkType, &createdBy, &l.CreatedAt,
	)
	if err != nil {
		return nil, err
	}
	if createdBy.Valid {
		v := createdBy.Int64
		l.CreatedBy = &v
	}
	return &l, nil
}

func (r *ERPPlatformRepo) DeleteDocumentLink(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_document_links WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// ============================================================================
// Document Activities & Comments Timeline
// ============================================================================

func (r *ERPPlatformRepo) CreateDocumentActivityTx(ctx context.Context, tx *sql.Tx, in *model.ERPDocumentActivityInput) (*model.ERPDocumentActivity, error) {
	diff := in.Diff
	if diff == nil {
		diff = []model.ERPActivityFieldDiff{}
	}
	diffRaw, err := json.Marshal(diff)
	if err != nil {
		return nil, err
	}
	mentions := normalizeIDs(in.MentionedUserIDs)
	attachments := normalizeIDs(in.AttachmentIDs)

	var actorPtr, realActorPtr *int64
	if in.ActorUserID > 0 {
		v := in.ActorUserID
		actorPtr = &v
	}
	if in.RealActorUserID > 0 {
		v := in.RealActorUserID
		realActorPtr = &v
	} else if actorPtr != nil {
		v := *actorPtr
		realActorPtr = &v
	}

	var out model.ERPDocumentActivity
	err = r.executor(tx).QueryRowContext(ctx, `
		INSERT INTO erp_document_activities (
			doctype, doc_id, activity_type, content, diff_json,
			mentioned_user_ids, attachment_ids, actor_user_id, real_actor_user_id
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
		RETURNING id, created_at
	`, in.Doctype, in.DocID, in.ActivityType, in.Content, diffRaw,
		pq.Array(mentions), pq.Array(attachments), actorPtr, realActorPtr).
		Scan(&out.ID, &out.CreatedAt)
	if err != nil {
		return nil, err
	}

	out.Doctype = in.Doctype
	out.DocID = in.DocID
	out.ActivityType = in.ActivityType
	out.Content = in.Content
	out.Diff = diff
	out.MentionedUserIDs = mentions
	out.AttachmentIDs = attachments
	out.ActorUserID = actorPtr
	out.RealActorUserID = realActorPtr
	return &out, nil
}

func (r *ERPPlatformRepo) ListDocumentActivities(doctype string, docID int64, limit int) ([]model.ERPDocumentActivity, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := r.db.Query(`
		SELECT a.id, a.doctype, a.doc_id, a.activity_type, a.content,
		       COALESCE(a.diff_json, '[]'::jsonb),
		       a.mentioned_user_ids, a.attachment_ids,
		       a.actor_user_id, COALESCE(u1.username, ''),
		       a.real_actor_user_id, COALESCE(u2.username, ''),
		       a.created_at
		FROM erp_document_activities a
		LEFT JOIN users u1 ON u1.id = a.actor_user_id
		LEFT JOIN users u2 ON u2.id = a.real_actor_user_id
		WHERE a.doctype = $1 AND a.doc_id = $2
		ORDER BY a.created_at DESC, a.id DESC
		LIMIT $3
	`, doctype, docID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]model.ERPDocumentActivity, 0)
	for rows.Next() {
		var a model.ERPDocumentActivity
		var diffRaw []byte
		var mentions, attachments pq.Int64Array
		var actorID, realActorID sql.NullInt64
		if err := rows.Scan(
			&a.ID, &a.Doctype, &a.DocID, &a.ActivityType, &a.Content,
			&diffRaw, &mentions, &attachments,
			&actorID, &a.ActorName, &realActorID, &a.RealActorName,
			&a.CreatedAt,
		); err != nil {
			return nil, err
		}
		if actorID.Valid {
			v := actorID.Int64
			a.ActorUserID = &v
		}
		if realActorID.Valid {
			v := realActorID.Int64
			a.RealActorUserID = &v
		}
		a.Diff = []model.ERPActivityFieldDiff{}
		if len(diffRaw) > 0 {
			_ = json.Unmarshal(diffRaw, &a.Diff)
		}
		a.MentionedUserIDs = []int64(mentions)
		if a.MentionedUserIDs == nil {
			a.MentionedUserIDs = []int64{}
		}
		a.AttachmentIDs = []int64(attachments)
		if a.AttachmentIDs == nil {
			a.AttachmentIDs = []int64{}
		}
		items = append(items, a)
	}
	return items, rows.Err()
}

// ============================================================================
// Enterprise Visual Approval Workflow Engine
// ============================================================================

func (r *ERPPlatformRepo) ListWorkflowDefinitions(doctype string, enabledOnly bool) ([]model.ERPWorkflowDefinition, error) {
	clauses := []string{"1=1"}
	args := []any{}
	idx := 1
	if strings.TrimSpace(doctype) != "" {
		clauses = append(clauses, fmt.Sprintf("doctype = $%d", idx))
		args = append(args, strings.TrimSpace(doctype))
		idx++
	}
	if enabledOnly {
		clauses = append(clauses, "enabled = TRUE")
	}
	query := fmt.Sprintf(`
		SELECT id, name, doctype, description, priority, condition_logic,
		       COALESCE(conditions, '[]'::jsonb), COALESCE(steps, '[]'::jsonb),
		       on_approve_action, on_reject_action, enabled, created_by, created_at, updated_at
		FROM erp_workflow_definitions
		WHERE %s
		ORDER BY priority ASC, id ASC
	`, strings.Join(clauses, " AND "))

	rows, err := r.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]model.ERPWorkflowDefinition, 0)
	for rows.Next() {
		var d model.ERPWorkflowDefinition
		var condRaw, stepsRaw []byte
		var createdBy sql.NullInt64
		if err := rows.Scan(
			&d.ID, &d.Name, &d.Doctype, &d.Description, &d.Priority, &d.ConditionLogic,
			&condRaw, &stepsRaw, &d.OnApproveAction, &d.OnRejectAction, &d.Enabled,
			&createdBy, &d.CreatedAt, &d.UpdatedAt,
		); err != nil {
			return nil, err
		}
		if createdBy.Valid {
			v := createdBy.Int64
			d.CreatedBy = &v
		}
		d.Conditions = []model.ERPWorkflowCondition{}
		if len(condRaw) > 0 {
			_ = json.Unmarshal(condRaw, &d.Conditions)
		}
		d.Steps = []model.ERPWorkflowStep{}
		if len(stepsRaw) > 0 {
			_ = json.Unmarshal(stepsRaw, &d.Steps)
		}
		items = append(items, d)
	}
	return items, rows.Err()
}

func (r *ERPPlatformRepo) CreateWorkflowDefinition(d *model.ERPWorkflowDefinition) (*model.ERPWorkflowDefinition, error) {
	condRaw, _ := json.Marshal(d.Conditions)
	stepsRaw, _ := json.Marshal(d.Steps)
	err := r.db.QueryRow(`
		INSERT INTO erp_workflow_definitions (
			name, doctype, description, priority, condition_logic, conditions, steps,
			on_approve_action, on_reject_action, enabled, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
		RETURNING id, created_at, updated_at
	`, d.Name, d.Doctype, d.Description, d.Priority, d.ConditionLogic, condRaw, stepsRaw,
		d.OnApproveAction, d.OnRejectAction, d.Enabled, d.CreatedBy).
		Scan(&d.ID, &d.CreatedAt, &d.UpdatedAt)
	return d, err
}

func (r *ERPPlatformRepo) UpdateWorkflowDefinition(id int64, d *model.ERPWorkflowDefinition) (*model.ERPWorkflowDefinition, error) {
	condRaw, _ := json.Marshal(d.Conditions)
	stepsRaw, _ := json.Marshal(d.Steps)
	err := r.db.QueryRow(`
		UPDATE erp_workflow_definitions
		SET name = $1, doctype = $2, description = $3, priority = $4, condition_logic = $5,
		    conditions = $6, steps = $7, on_approve_action = $8, on_reject_action = $9,
		    enabled = $10, updated_at = NOW()
		WHERE id = $11
		RETURNING id, created_at, updated_at
	`, d.Name, d.Doctype, d.Description, d.Priority, d.ConditionLogic, condRaw, stepsRaw,
		d.OnApproveAction, d.OnRejectAction, d.Enabled, id).
		Scan(&d.ID, &d.CreatedAt, &d.UpdatedAt)
	return d, err
}

func (r *ERPPlatformRepo) DeleteWorkflowDefinition(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_workflow_definitions WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPPlatformRepo) CountWorkflowDefinitions() (int64, error) {
	var total int64
	err := r.db.QueryRow(`SELECT COUNT(*) FROM erp_workflow_definitions WHERE enabled = TRUE`).Scan(&total)
	return total, err
}

func (r *ERPPlatformRepo) CreateWorkflowInstanceTx(ctx context.Context, tx *sql.Tx, inst *model.ERPWorkflowInstance) (int64, error) {
	stepsRaw, err := json.Marshal(inst.StepsSnapshot)
	if err != nil {
		return 0, err
	}
	var id int64
	err = r.executor(tx).QueryRowContext(ctx, `
		INSERT INTO erp_workflow_instances (
			definition_id, definition_name, doctype, doc_id, doc_no, doc_title,
			doc_amount, doc_currency, status, current_step, steps_snapshot, submitted_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9,$10,$11)
		RETURNING id
	`, inst.DefinitionID, inst.DefinitionName, inst.Doctype, inst.DocID, inst.DocNo, inst.DocTitle,
		inst.DocAmount, inst.DocCurrency, inst.CurrentStep, stepsRaw, inst.SubmittedBy).Scan(&id)
	return id, err
}

func (r *ERPPlatformRepo) CreateWorkflowTasksTx(ctx context.Context, tx *sql.Tx, instanceID int64, stepNo int, stepName string, assigneeIDs []int64) error {
	exec := r.executor(tx)
	for _, uid := range normalizeIDs(assigneeIDs) {
		if _, err := exec.ExecContext(ctx, `
			INSERT INTO erp_workflow_tasks (instance_id, step_no, step_name, assignee_user_id, status)
			VALUES ($1, $2, $3, $4, 'pending')
		`, instanceID, stepNo, stepName, uid); err != nil {
			return err
		}
	}
	return nil
}

func (r *ERPPlatformRepo) CountPendingWorkflowTasks(userID int64) (int64, error) {
	var total int64
	err := r.db.QueryRow(`
		SELECT COUNT(*)
		FROM erp_workflow_tasks t
		JOIN erp_workflow_instances i ON i.id = t.instance_id
		WHERE t.assignee_user_id = $1 AND t.status = 'pending' AND i.status = 'pending'
	`, userID).Scan(&total)
	return total, err
}

func (r *ERPPlatformRepo) ListWorkflowTasks(userID int64, status string, page, size int) ([]model.ERPWorkflowTask, int64, error) {
	if page < 1 {
		page = 1
	}
	if size < 1 || size > 100 {
		size = 20
	}
	where := `t.assignee_user_id = $1`
	args := []any{userID}
	if status != "" && status != "all" {
		where += ` AND t.status = $2`
		args = append(args, status)
		if status == "pending" {
			where += ` AND i.status = 'pending'`
		}
	}

	var total int64
	countQuery := `SELECT COUNT(*) FROM erp_workflow_tasks t JOIN erp_workflow_instances i ON i.id = t.instance_id WHERE ` + where
	if err := r.db.QueryRow(countQuery, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	offset := (page - 1) * size
	listArgs := append(append([]any{}, args...), size, offset)
	limitIdx := len(args) + 1
	offsetIdx := len(args) + 2

	query := fmt.Sprintf(`
		SELECT t.id, t.instance_id, t.step_no, t.step_name, t.assignee_user_id,
		       COALESCE(ua.username, ''), t.status, t.comment, t.decided_at,
		       t.real_decider_id, t.created_at,
		       i.definition_name, i.doctype, i.doc_id, i.doc_no, i.doc_title,
		       i.doc_amount, i.doc_currency, i.status, i.current_step,
		       COALESCE(jsonb_array_length(i.steps_snapshot), 1),
		       i.submitted_by, COALESCE(us.username, '')
		FROM erp_workflow_tasks t
		JOIN erp_workflow_instances i ON i.id = t.instance_id
		LEFT JOIN users ua ON ua.id = t.assignee_user_id
		LEFT JOIN users us ON us.id = i.submitted_by
		WHERE %s
		ORDER BY CASE WHEN t.status = 'pending' THEN 0 ELSE 1 END, t.created_at DESC, t.id DESC
		LIMIT $%d OFFSET $%d
	`, where, limitIdx, offsetIdx)

	rows, err := r.db.Query(query, listArgs...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	items := make([]model.ERPWorkflowTask, 0)
	for rows.Next() {
		var t model.ERPWorkflowTask
		var decidedAt sql.NullTime
		var realDeciderID, submittedBy sql.NullInt64
		var docAmount sql.NullFloat64
		if err := rows.Scan(
			&t.ID, &t.InstanceID, &t.StepNo, &t.StepName, &t.AssigneeUserID,
			&t.AssigneeName, &t.Status, &t.Comment, &decidedAt,
			&realDeciderID, &t.CreatedAt,
			&t.DefinitionName, &t.Doctype, &t.DocID, &t.DocNo, &t.DocTitle,
			&docAmount, &t.DocCurrency, &t.InstanceStatus, &t.CurrentStep,
			&t.TotalSteps, &submittedBy, &t.SubmittedByName,
		); err != nil {
			return nil, 0, err
		}
		if decidedAt.Valid {
			v := decidedAt.Time
			t.DecidedAt = &v
		}
		if realDeciderID.Valid {
			v := realDeciderID.Int64
			t.RealDeciderID = &v
		}
		if docAmount.Valid {
			v := docAmount.Float64
			t.DocAmount = &v
		}
		if submittedBy.Valid {
			v := submittedBy.Int64
			t.SubmittedBy = &v
		}
		items = append(items, t)
	}
	return items, total, rows.Err()
}

func (r *ERPPlatformRepo) ListWorkflowInstances(doctype string, docID int64) ([]model.ERPWorkflowInstance, error) {
	clauses := []string{"1=1"}
	args := []any{}
	idx := 1
	if strings.TrimSpace(doctype) != "" {
		clauses = append(clauses, fmt.Sprintf("i.doctype = $%d", idx))
		args = append(args, strings.TrimSpace(doctype))
		idx++
	}
	if docID > 0 {
		clauses = append(clauses, fmt.Sprintf("i.doc_id = $%d", idx))
		args = append(args, docID)
		idx++
	}
	query := fmt.Sprintf(`
		SELECT i.id, i.definition_id, i.definition_name, i.doctype, i.doc_id, i.doc_no,
		       i.doc_title, i.doc_amount, i.doc_currency, i.status, i.current_step,
		       COALESCE(i.steps_snapshot, '[]'::jsonb), i.submitted_by, COALESCE(u.username, ''),
		       i.started_at, i.finished_at
		FROM erp_workflow_instances i
		LEFT JOIN users u ON u.id = i.submitted_by
		WHERE %s
		ORDER BY i.started_at DESC, i.id DESC
		LIMIT 50
	`, strings.Join(clauses, " AND "))

	rows, err := r.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]model.ERPWorkflowInstance, 0)
	instIDs := make([]int64, 0)
	for rows.Next() {
		var inst model.ERPWorkflowInstance
		var defID, submittedBy sql.NullInt64
		var amount sql.NullFloat64
		var finishedAt sql.NullTime
		var stepsRaw []byte
		if err := rows.Scan(
			&inst.ID, &defID, &inst.DefinitionName, &inst.Doctype, &inst.DocID, &inst.DocNo,
			&inst.DocTitle, &amount, &inst.DocCurrency, &inst.Status, &inst.CurrentStep,
			&stepsRaw, &submittedBy, &inst.SubmittedByName, &inst.StartedAt, &finishedAt,
		); err != nil {
			return nil, err
		}
		if defID.Valid {
			v := defID.Int64
			inst.DefinitionID = &v
		}
		if amount.Valid {
			v := amount.Float64
			inst.DocAmount = &v
		}
		if submittedBy.Valid {
			v := submittedBy.Int64
			inst.SubmittedBy = &v
		}
		if finishedAt.Valid {
			v := finishedAt.Time
			inst.FinishedAt = &v
		}
		inst.StepsSnapshot = []model.ERPWorkflowStep{}
		if len(stepsRaw) > 0 {
			_ = json.Unmarshal(stepsRaw, &inst.StepsSnapshot)
		}
		inst.Tasks = []model.ERPWorkflowTask{}
		items = append(items, inst)
		instIDs = append(instIDs, inst.ID)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(instIDs) == 0 {
		return items, nil
	}

	taskRows, err := r.db.Query(`
		SELECT t.id, t.instance_id, t.step_no, t.step_name, t.assignee_user_id,
		       COALESCE(u.username, ''), t.status, t.comment, t.decided_at, t.real_decider_id, t.created_at
		FROM erp_workflow_tasks t
		LEFT JOIN users u ON u.id = t.assignee_user_id
		WHERE t.instance_id = ANY($1)
		ORDER BY t.step_no ASC, t.id ASC
	`, pq.Array(instIDs))
	if err != nil {
		return nil, err
	}
	defer taskRows.Close()

	byInst := make(map[int64][]model.ERPWorkflowTask, len(instIDs))
	for taskRows.Next() {
		var t model.ERPWorkflowTask
		var decidedAt sql.NullTime
		var realDeciderID sql.NullInt64
		if err := taskRows.Scan(
			&t.ID, &t.InstanceID, &t.StepNo, &t.StepName, &t.AssigneeUserID,
			&t.AssigneeName, &t.Status, &t.Comment, &decidedAt, &realDeciderID, &t.CreatedAt,
		); err != nil {
			return nil, err
		}
		if decidedAt.Valid {
			v := decidedAt.Time
			t.DecidedAt = &v
		}
		if realDeciderID.Valid {
			v := realDeciderID.Int64
			t.RealDeciderID = &v
		}
		byInst[t.InstanceID] = append(byInst[t.InstanceID], t)
	}
	for i := range items {
		if tasks, ok := byInst[items[i].ID]; ok {
			items[i].Tasks = tasks
		}
	}
	return items, taskRows.Err()
}

func (r *ERPPlatformRepo) GetWorkflowTaskForDecisionTx(ctx context.Context, tx *sql.Tx, taskID int64) (*model.ERPWorkflowTask, *model.ERPWorkflowInstance, error) {
	var t model.ERPWorkflowTask
	var inst model.ERPWorkflowInstance
	var defID, submittedBy sql.NullInt64
	var docAmount sql.NullFloat64
	var stepsRaw []byte

	err := r.executor(tx).QueryRowContext(ctx, `
		SELECT t.id, t.instance_id, t.step_no, t.step_name, t.assignee_user_id, t.status,
		       i.id, i.definition_id, i.definition_name, i.doctype, i.doc_id, i.doc_no,
		       i.doc_title, i.doc_amount, i.doc_currency, i.status, i.current_step,
		       COALESCE(i.steps_snapshot, '[]'::jsonb), i.submitted_by
		FROM erp_workflow_tasks t
		JOIN erp_workflow_instances i ON i.id = t.instance_id
		WHERE t.id = $1
		FOR UPDATE OF t, i
	`, taskID).Scan(
		&t.ID, &t.InstanceID, &t.StepNo, &t.StepName, &t.AssigneeUserID, &t.Status,
		&inst.ID, &defID, &inst.DefinitionName, &inst.Doctype, &inst.DocID, &inst.DocNo,
		&inst.DocTitle, &docAmount, &inst.DocCurrency, &inst.Status, &inst.CurrentStep,
		&stepsRaw, &submittedBy,
	)
	if err != nil {
		return nil, nil, err
	}
	if defID.Valid {
		v := defID.Int64
		inst.DefinitionID = &v
	}
	if docAmount.Valid {
		v := docAmount.Float64
		inst.DocAmount = &v
	}
	if submittedBy.Valid {
		v := submittedBy.Int64
		inst.SubmittedBy = &v
	}
	inst.StepsSnapshot = []model.ERPWorkflowStep{}
	if len(stepsRaw) > 0 {
		_ = json.Unmarshal(stepsRaw, &inst.StepsSnapshot)
	}
	return &t, &inst, nil
}

func (r *ERPPlatformRepo) UpdateWorkflowTaskDecisionTx(ctx context.Context, tx *sql.Tx, taskID int64, status, comment string, realDeciderID int64) error {
	_, err := r.executor(tx).ExecContext(ctx, `
		UPDATE erp_workflow_tasks
		SET status = $1, comment = $2, decided_at = NOW(), real_decider_id = $3
		WHERE id = $4
	`, status, comment, realDeciderID, taskID)
	return err
}

func (r *ERPPlatformRepo) SkipOtherPendingTasksInStepTx(ctx context.Context, tx *sql.Tx, instanceID int64, stepNo int, excludeTaskID int64) error {
	_, err := r.executor(tx).ExecContext(ctx, `
		UPDATE erp_workflow_tasks
		SET status = 'skipped', decided_at = NOW()
		WHERE instance_id = $1 AND step_no = $2 AND status = 'pending' AND id <> $3
	`, instanceID, stepNo, excludeTaskID)
	return err
}

func (r *ERPPlatformRepo) CountRemainingPendingTasksInStepTx(ctx context.Context, tx *sql.Tx, instanceID int64, stepNo int) (int, error) {
	var count int
	err := r.executor(tx).QueryRowContext(ctx, `
		SELECT COUNT(*) FROM erp_workflow_tasks
		WHERE instance_id = $1 AND step_no = $2 AND status = 'pending'
	`, instanceID, stepNo).Scan(&count)
	return count, err
}

func (r *ERPPlatformRepo) UpdateWorkflowInstanceStepTx(ctx context.Context, tx *sql.Tx, instanceID int64, nextStep int) error {
	_, err := r.executor(tx).ExecContext(ctx, `
		UPDATE erp_workflow_instances SET current_step = $1 WHERE id = $2
	`, nextStep, instanceID)
	return err
}

func (r *ERPPlatformRepo) FinishWorkflowInstanceTx(ctx context.Context, tx *sql.Tx, instanceID int64, status string) error {
	_, err := r.executor(tx).ExecContext(ctx, `
		UPDATE erp_workflow_instances SET status = $1, finished_at = NOW() WHERE id = $2
	`, status, instanceID)
	return err
}

func (r *ERPPlatformRepo) ResolveUsersByRoleCodes(roleCodes []string) ([]int64, error) {
	if len(roleCodes) == 0 {
		return nil, nil
	}
	rows, err := r.db.Query(`
		SELECT DISTINCT u.id
		FROM users u
		JOIN user_roles ur ON ur.user_id = u.id
		JOIN roles r ON r.id = ur.role_id
		WHERE u.status = 1 AND r.code = ANY($1)
		ORDER BY u.id ASC
	`, pq.Array(roleCodes))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := make([]int64, 0)
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func (r *ERPPlatformRepo) ResolveDepartmentManager(departmentID int64) (int64, error) {
	var managerID sql.NullInt64
	err := r.db.QueryRow(`SELECT manager_user_id FROM departments WHERE id = $1`, departmentID).Scan(&managerID)
	if errors.Is(err, sql.ErrNoRows) || !managerID.Valid {
		return 0, nil
	}
	return managerID.Int64, err
}

func (r *ERPPlatformRepo) ResolveUserDepartmentManagers(userID int64) ([]int64, error) {
	rows, err := r.db.Query(`
		SELECT DISTINCT d.manager_user_id
		FROM department_members dm
		JOIN departments d ON d.id = dm.department_id
		WHERE dm.user_id = $1 AND d.manager_user_id IS NOT NULL
	`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := make([]int64, 0)
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// ============================================================================
// Enterprise Print Templates
// ============================================================================

func (r *ERPPlatformRepo) ListPrintTemplates(doctype string, enabledOnly bool) ([]model.ERPPrintTemplate, error) {
	clauses := []string{"1=1"}
	args := []any{}
	idx := 1
	if strings.TrimSpace(doctype) != "" {
		clauses = append(clauses, fmt.Sprintf("doctype = $%d", idx))
		args = append(args, strings.TrimSpace(doctype))
		idx++
	}
	if enabledOnly {
		clauses = append(clauses, "enabled = TRUE")
	}
	query := fmt.Sprintf(`
		SELECT id, doctype, name, layout_style, paper_size, accent_color,
		       COALESCE(config_json, '{}'::jsonb), header_html, footer_html,
		       is_default, enabled, created_by, created_at, updated_at
		FROM erp_print_templates
		WHERE %s
		ORDER BY doctype ASC, is_default DESC, id ASC
	`, strings.Join(clauses, " AND "))

	rows, err := r.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]model.ERPPrintTemplate, 0)
	for rows.Next() {
		var t model.ERPPrintTemplate
		var cfgRaw []byte
		var createdBy sql.NullInt64
		if err := rows.Scan(
			&t.ID, &t.Doctype, &t.Name, &t.LayoutStyle, &t.PaperSize, &t.AccentColor,
			&cfgRaw, &t.HeaderHTML, &t.FooterHTML, &t.IsDefault, &t.Enabled,
			&createdBy, &t.CreatedAt, &t.UpdatedAt,
		); err != nil {
			return nil, err
		}
		if createdBy.Valid {
			v := createdBy.Int64
			t.CreatedBy = &v
		}
		t.ConfigJSON = map[string]any{}
		if len(cfgRaw) > 0 {
			_ = json.Unmarshal(cfgRaw, &t.ConfigJSON)
		}
		items = append(items, t)
	}
	return items, rows.Err()
}

func (r *ERPPlatformRepo) GetPrintTemplate(id int64) (*model.ERPPrintTemplate, error) {
	var t model.ERPPrintTemplate
	var cfgRaw []byte
	var createdBy sql.NullInt64
	err := r.db.QueryRow(`
		SELECT id, doctype, name, layout_style, paper_size, accent_color,
		       COALESCE(config_json, '{}'::jsonb), header_html, footer_html,
		       is_default, enabled, created_by, created_at, updated_at
		FROM erp_print_templates WHERE id = $1
	`, id).Scan(
		&t.ID, &t.Doctype, &t.Name, &t.LayoutStyle, &t.PaperSize, &t.AccentColor,
		&cfgRaw, &t.HeaderHTML, &t.FooterHTML, &t.IsDefault, &t.Enabled,
		&createdBy, &t.CreatedAt, &t.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	if createdBy.Valid {
		v := createdBy.Int64
		t.CreatedBy = &v
	}
	t.ConfigJSON = map[string]any{}
	if len(cfgRaw) > 0 {
		_ = json.Unmarshal(cfgRaw, &t.ConfigJSON)
	}
	return &t, nil
}

func (r *ERPPlatformRepo) GetDefaultPrintTemplate(doctype string) (*model.ERPPrintTemplate, error) {
	templates, err := r.ListPrintTemplates(doctype, true)
	if err != nil {
		return nil, err
	}
	if len(templates) == 0 {
		return nil, nil
	}
	return &templates[0], nil
}

func (r *ERPPlatformRepo) CreatePrintTemplate(t *model.ERPPrintTemplate) (*model.ERPPrintTemplate, error) {
	cfg := t.ConfigJSON
	if cfg == nil {
		cfg = map[string]any{}
	}
	cfgRaw, _ := json.Marshal(cfg)
	tx, err := r.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if t.IsDefault {
		if _, err := tx.Exec(`UPDATE erp_print_templates SET is_default = FALSE WHERE doctype = $1`, t.Doctype); err != nil {
			return nil, err
		}
	}
	if err := tx.QueryRow(`
		INSERT INTO erp_print_templates (
			doctype, name, layout_style, paper_size, accent_color, config_json,
			header_html, footer_html, is_default, enabled, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
		RETURNING id, created_at, updated_at
	`, t.Doctype, t.Name, t.LayoutStyle, t.PaperSize, t.AccentColor, cfgRaw,
		t.HeaderHTML, t.FooterHTML, t.IsDefault, t.Enabled, t.CreatedBy).
		Scan(&t.ID, &t.CreatedAt, &t.UpdatedAt); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	t.ConfigJSON = cfg
	return t, nil
}

func (r *ERPPlatformRepo) UpdatePrintTemplate(id int64, t *model.ERPPrintTemplate) (*model.ERPPrintTemplate, error) {
	cfg := t.ConfigJSON
	if cfg == nil {
		cfg = map[string]any{}
	}
	cfgRaw, _ := json.Marshal(cfg)
	tx, err := r.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if t.IsDefault {
		if _, err := tx.Exec(`UPDATE erp_print_templates SET is_default = FALSE WHERE doctype = $1 AND id <> $2`, t.Doctype, id); err != nil {
			return nil, err
		}
	}
	if err := tx.QueryRow(`
		UPDATE erp_print_templates
		SET doctype = $1, name = $2, layout_style = $3, paper_size = $4, accent_color = $5,
		    config_json = $6, header_html = $7, footer_html = $8, is_default = $9, enabled = $10, updated_at = NOW()
		WHERE id = $11
		RETURNING id, created_at, updated_at
	`, t.Doctype, t.Name, t.LayoutStyle, t.PaperSize, t.AccentColor, cfgRaw,
		t.HeaderHTML, t.FooterHTML, t.IsDefault, t.Enabled, id).
		Scan(&t.ID, &t.CreatedAt, &t.UpdatedAt); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	t.ConfigJSON = cfg
	return t, nil
}

func (r *ERPPlatformRepo) DeletePrintTemplate(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_print_templates WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// ============================================================================
// Role Permissions Matrix
// ============================================================================

func (r *ERPPlatformRepo) ListAllRoles() ([]model.Role, error) {
	rows, err := r.db.Query(`SELECT id, name, code, COALESCE(description, ''), created_at FROM roles ORDER BY id ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	roles := make([]model.Role, 0)
	for rows.Next() {
		var role model.Role
		if err := rows.Scan(&role.ID, &role.Name, &role.Code, &role.Description, &role.CreatedAt); err != nil {
			return nil, err
		}
		roles = append(roles, role)
	}
	return roles, rows.Err()
}

func (r *ERPPlatformRepo) ListAllRolePermissions() ([]model.ERPRolePermission, error) {
	rows, err := r.db.Query(`
		SELECT p.id, p.role_id, r.code, r.name, p.module_key, p.doctype,
		       p.can_read, p.can_create, p.can_write, p.can_delete,
		       p.can_submit, p.can_cancel, p.can_export, p.can_print,
		       p.only_own, p.can_view_price, p.can_view_cost, p.updated_at
		FROM erp_role_permissions p
		JOIN roles r ON r.id = p.role_id
		ORDER BY p.role_id ASC, p.module_key ASC, p.doctype ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]model.ERPRolePermission, 0)
	for rows.Next() {
		var p model.ERPRolePermission
		if err := rows.Scan(
			&p.ID, &p.RoleID, &p.RoleCode, &p.RoleName, &p.ModuleKey, &p.Doctype,
			&p.CanRead, &p.CanCreate, &p.CanWrite, &p.CanDelete,
			&p.CanSubmit, &p.CanCancel, &p.CanExport, &p.CanPrint,
			&p.OnlyOwn, &p.CanViewPrice, &p.CanViewCost, &p.UpdatedAt,
		); err != nil {
			return nil, err
		}
		items = append(items, p)
	}
	return items, rows.Err()
}

func (r *ERPPlatformRepo) ListUserRolePermissions(userID int64) ([]model.ERPRolePermission, error) {
	rows, err := r.db.Query(`
		SELECT p.id, p.role_id, r.code, r.name, p.module_key, p.doctype,
		       p.can_read, p.can_create, p.can_write, p.can_delete,
		       p.can_submit, p.can_cancel, p.can_export, p.can_print,
		       p.only_own, p.can_view_price, p.can_view_cost, p.updated_at
		FROM erp_role_permissions p
		JOIN roles r ON r.id = p.role_id
		JOIN user_roles ur ON ur.role_id = r.id
		WHERE ur.user_id = $1
		ORDER BY p.module_key ASC, p.doctype ASC
	`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]model.ERPRolePermission, 0)
	for rows.Next() {
		var p model.ERPRolePermission
		if err := rows.Scan(
			&p.ID, &p.RoleID, &p.RoleCode, &p.RoleName, &p.ModuleKey, &p.Doctype,
			&p.CanRead, &p.CanCreate, &p.CanWrite, &p.CanDelete,
			&p.CanSubmit, &p.CanCancel, &p.CanExport, &p.CanPrint,
			&p.OnlyOwn, &p.CanViewPrice, &p.CanViewCost, &p.UpdatedAt,
		); err != nil {
			return nil, err
		}
		items = append(items, p)
	}
	return items, rows.Err()
}

func (r *ERPPlatformRepo) UpsertRolePermissions(items []model.ERPRolePermissionInput) error {
	if len(items) == 0 {
		return nil
	}
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	for _, p := range items {
		doctype := strings.TrimSpace(p.Doctype)
		if doctype == "" {
			doctype = "*"
		}
		if _, err := tx.Exec(`
			INSERT INTO erp_role_permissions (
				role_id, module_key, doctype,
				can_read, can_create, can_write, can_delete,
				can_submit, can_cancel, can_export, can_print,
				only_own, can_view_price, can_view_cost, updated_at
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,NOW())
			ON CONFLICT (role_id, module_key, doctype) DO UPDATE SET
				can_read       = EXCLUDED.can_read,
				can_create     = EXCLUDED.can_create,
				can_write      = EXCLUDED.can_write,
				can_delete     = EXCLUDED.can_delete,
				can_submit     = EXCLUDED.can_submit,
				can_cancel     = EXCLUDED.can_cancel,
				can_export     = EXCLUDED.can_export,
				can_print      = EXCLUDED.can_print,
				only_own       = EXCLUDED.only_own,
				can_view_price = EXCLUDED.can_view_price,
				can_view_cost  = EXCLUDED.can_view_cost,
				updated_at     = NOW()
		`, p.RoleID, strings.TrimSpace(p.ModuleKey), doctype,
			p.CanRead, p.CanCreate, p.CanWrite, p.CanDelete,
			p.CanSubmit, p.CanCancel, p.CanExport, p.CanPrint,
			p.OnlyOwn, p.CanViewPrice, p.CanViewCost); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// ============================================================================
// Saved Views
// ============================================================================

func (r *ERPPlatformRepo) ListSavedViews(doctype string, userID int64) ([]model.ERPSavedView, error) {
	rows, err := r.db.Query(`
		SELECT v.id, v.doctype, v.name, v.view_mode,
		       COALESCE(v.filters_json, '{}'::jsonb), COALESCE(v.columns_json, '[]'::jsonb),
		       v.is_shared, v.is_default, v.owner_id, COALESCE(u.username, ''),
		       v.created_at, v.updated_at
		FROM erp_saved_views v
		LEFT JOIN users u ON u.id = v.owner_id
		WHERE v.doctype = $1 AND (v.owner_id = $2 OR v.is_shared = TRUE)
		ORDER BY v.is_default DESC, v.owner_id = $2 DESC, v.id ASC
	`, doctype, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]model.ERPSavedView, 0)
	for rows.Next() {
		var v model.ERPSavedView
		if err := rows.Scan(
			&v.ID, &v.Doctype, &v.Name, &v.ViewMode,
			&v.FiltersJSON, &v.ColumnsJSON,
			&v.IsShared, &v.IsDefault, &v.OwnerID, &v.OwnerName,
			&v.CreatedAt, &v.UpdatedAt,
		); err != nil {
			return nil, err
		}
		items = append(items, v)
	}
	return items, rows.Err()
}

func (r *ERPPlatformRepo) CreateSavedView(v *model.ERPSavedView) (*model.ERPSavedView, error) {
	if len(v.FiltersJSON) == 0 {
		v.FiltersJSON = json.RawMessage(`{}`)
	}
	if len(v.ColumnsJSON) == 0 {
		v.ColumnsJSON = json.RawMessage(`[]`)
	}
	tx, err := r.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if v.IsDefault {
		if _, err := tx.Exec(`UPDATE erp_saved_views SET is_default = FALSE WHERE doctype = $1 AND owner_id = $2`, v.Doctype, v.OwnerID); err != nil {
			return nil, err
		}
	}
	if err := tx.QueryRow(`
		INSERT INTO erp_saved_views (doctype, name, view_mode, filters_json, columns_json, is_shared, is_default, owner_id)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
		RETURNING id, created_at, updated_at
	`, v.Doctype, v.Name, v.ViewMode, v.FiltersJSON, v.ColumnsJSON, v.IsShared, v.IsDefault, v.OwnerID).
		Scan(&v.ID, &v.CreatedAt, &v.UpdatedAt); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return v, nil
}

func (r *ERPPlatformRepo) UpdateSavedView(id, userID int64, isAdmin bool, v *model.ERPSavedView) (*model.ERPSavedView, error) {
	if len(v.FiltersJSON) == 0 {
		v.FiltersJSON = json.RawMessage(`{}`)
	}
	if len(v.ColumnsJSON) == 0 {
		v.ColumnsJSON = json.RawMessage(`[]`)
	}
	tx, err := r.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	var ownerID int64
	if err := tx.QueryRow(`SELECT owner_id FROM erp_saved_views WHERE id = $1`, id).Scan(&ownerID); err != nil {
		return nil, err
	}
	if ownerID != userID && !isAdmin {
		return nil, fmt.Errorf("无权修改他人创建的视图")
	}
	if v.IsDefault {
		if _, err := tx.Exec(`UPDATE erp_saved_views SET is_default = FALSE WHERE doctype = $1 AND owner_id = $2 AND id <> $3`, v.Doctype, ownerID, id); err != nil {
			return nil, err
		}
	}
	if err := tx.QueryRow(`
		UPDATE erp_saved_views
		SET name = $1, view_mode = $2, filters_json = $3, columns_json = $4,
		    is_shared = $5, is_default = $6, updated_at = NOW()
		WHERE id = $7
		RETURNING id, doctype, owner_id, created_at, updated_at
	`, v.Name, v.ViewMode, v.FiltersJSON, v.ColumnsJSON, v.IsShared, v.IsDefault, id).
		Scan(&v.ID, &v.Doctype, &v.OwnerID, &v.CreatedAt, &v.UpdatedAt); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return v, nil
}

func (r *ERPPlatformRepo) DeleteSavedView(id, userID int64, isAdmin bool) error {
	var ownerID int64
	if err := r.db.QueryRow(`SELECT owner_id FROM erp_saved_views WHERE id = $1`, id).Scan(&ownerID); err != nil {
		return err
	}
	if ownerID != userID && !isAdmin {
		return fmt.Errorf("无权删除他人创建的视图")
	}
	_, err := r.db.Exec(`DELETE FROM erp_saved_views WHERE id = $1`, id)
	return err
}
