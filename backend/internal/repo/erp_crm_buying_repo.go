package repo

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/lib/pq"

	"yaerp/internal/model"
)

type ERPCRMBuyingRepo struct {
	db *sql.DB
}

func NewERPCRMBuyingRepo(db *sql.DB) *ERPCRMBuyingRepo {
	return &ERPCRMBuyingRepo{db: db}
}

func (r *ERPCRMBuyingRepo) DB() *sql.DB {
	return r.db
}

func (r *ERPCRMBuyingRepo) BeginTx(ctx context.Context) (*sql.Tx, error) {
	return r.db.BeginTx(ctx, nil)
}

func (r *ERPCRMBuyingRepo) execer(tx *sql.Tx) sqlExecutor {
	if tx != nil {
		return tx
	}
	return r.db
}

func (r *ERPCRMBuyingRepo) tableExists(tableName string) bool {
	if r.db == nil {
		return false
	}
	var reg sql.NullString
	err := r.db.QueryRow(`SELECT to_regclass($1)`, "public."+strings.TrimSpace(tableName)).Scan(&reg)
	return err == nil && reg.Valid && strings.TrimSpace(reg.String) != ""
}

// ============================================================================
// RBAC Access Facts Loader (Roles + Trade Positions)
// ============================================================================

func (r *ERPCRMBuyingRepo) LoadUserAccessFacts(userID int64) ([]string, []string, error) {
	if r.db == nil || userID <= 0 {
		return nil, nil, nil
	}
	roleCodes := make([]string, 0)
	rows, err := r.db.Query(`
		SELECT r.code
		FROM user_roles ur
		JOIN roles r ON r.id = ur.role_id
		WHERE ur.user_id = $1
	`, userID)
	if err != nil {
		return nil, nil, fmt.Errorf("load user roles: %w", err)
	}
	for rows.Next() {
		var code string
		if scanErr := rows.Scan(&code); scanErr == nil && strings.TrimSpace(code) != "" {
			roleCodes = append(roleCodes, strings.TrimSpace(code))
		}
	}
	rows.Close()

	positionCodes := make([]string, 0)
	posRows, err := r.db.Query(`
		SELECT p.code
		FROM trade_user_positions up
		JOIN trade_positions p ON p.id = up.position_id
		WHERE up.user_id = $1 AND p.enabled = TRUE
	`, userID)
	if err != nil {
		// Minimal schemas may not have trade_user_positions; degrade gracefully.
		var pqErr *pq.Error
		if errors.As(err, &pqErr) && pqErr.Code == "42P01" {
			return roleCodes, positionCodes, nil
		}
		return nil, nil, fmt.Errorf("load user trade positions: %w", err)
	}
	for posRows.Next() {
		var code string
		if scanErr := posRows.Scan(&code); scanErr == nil && strings.TrimSpace(code) != "" {
			positionCodes = append(positionCodes, strings.TrimSpace(code))
		}
	}
	posRows.Close()

	return roleCodes, positionCodes, nil
}

func (r *ERPCRMBuyingRepo) GetCreditLimitPolicy() string {
	if r.db == nil {
		return "warn"
	}
	var policy string
	if err := r.db.QueryRow(`SELECT COALESCE(NULLIF(TRIM(credit_limit_policy), ''), 'warn') FROM erp_company_profile WHERE id = 1`).Scan(&policy); err != nil {
		return "warn"
	}
	return policy
}

// ============================================================================
// CRM: Sales Stages
// ============================================================================

func (r *ERPCRMBuyingRepo) ListSalesStages() ([]model.ERPCRMSalesStage, error) {
	rows, err := r.db.Query(`
		SELECT id, code, name, default_probability, sort_order, color,
		       is_closed_won, is_closed_lost, enabled, created_at, updated_at
		FROM erp_crm_sales_stages
		ORDER BY sort_order ASC, id ASC
	`)
	if err != nil {
		return nil, fmt.Errorf("list sales stages: %w", err)
	}
	defer rows.Close()

	stages := make([]model.ERPCRMSalesStage, 0)
	for rows.Next() {
		var st model.ERPCRMSalesStage
		if err := rows.Scan(
			&st.ID, &st.Code, &st.Name, &st.DefaultProbability, &st.SortOrder,
			&st.Color, &st.IsClosedWon, &st.IsClosedLost, &st.Enabled, &st.CreatedAt, &st.UpdatedAt,
		); err != nil {
			return nil, err
		}
		stages = append(stages, st)
	}
	return stages, rows.Err()
}

func (r *ERPCRMBuyingRepo) GetSalesStage(id int64) (*model.ERPCRMSalesStage, error) {
	var st model.ERPCRMSalesStage
	err := r.db.QueryRow(`
		SELECT id, code, name, default_probability, sort_order, color,
		       is_closed_won, is_closed_lost, enabled, created_at, updated_at
		FROM erp_crm_sales_stages WHERE id = $1
	`, id).Scan(
		&st.ID, &st.Code, &st.Name, &st.DefaultProbability, &st.SortOrder,
		&st.Color, &st.IsClosedWon, &st.IsClosedLost, &st.Enabled, &st.CreatedAt, &st.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	return &st, nil
}

func (r *ERPCRMBuyingRepo) GetFirstOpenSalesStage() (*model.ERPCRMSalesStage, error) {
	var st model.ERPCRMSalesStage
	err := r.db.QueryRow(`
		SELECT id, code, name, default_probability, sort_order, color,
		       is_closed_won, is_closed_lost, enabled, created_at, updated_at
		FROM erp_crm_sales_stages
		WHERE enabled = TRUE AND is_closed_won = FALSE AND is_closed_lost = FALSE
		ORDER BY sort_order ASC, id ASC
		LIMIT 1
	`).Scan(
		&st.ID, &st.Code, &st.Name, &st.DefaultProbability, &st.SortOrder,
		&st.Color, &st.IsClosedWon, &st.IsClosedLost, &st.Enabled, &st.CreatedAt, &st.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	return &st, nil
}

func (r *ERPCRMBuyingRepo) CreateSalesStage(in *model.ERPCRMSalesStageInput) (*model.ERPCRMSalesStage, error) {
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	color := strings.TrimSpace(in.Color)
	if color == "" {
		color = "#2F567E"
	}
	var st model.ERPCRMSalesStage
	err := r.db.QueryRow(`
		INSERT INTO erp_crm_sales_stages (code, name, default_probability, sort_order, color, is_closed_won, is_closed_lost, enabled)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
		RETURNING id, code, name, default_probability, sort_order, color, is_closed_won, is_closed_lost, enabled, created_at, updated_at
	`, strings.TrimSpace(in.Code), strings.TrimSpace(in.Name), in.DefaultProbability, in.SortOrder, color, in.IsClosedWon, in.IsClosedLost, enabled).Scan(
		&st.ID, &st.Code, &st.Name, &st.DefaultProbability, &st.SortOrder,
		&st.Color, &st.IsClosedWon, &st.IsClosedLost, &st.Enabled, &st.CreatedAt, &st.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	return &st, nil
}

func (r *ERPCRMBuyingRepo) UpdateSalesStage(id int64, in *model.ERPCRMSalesStageInput) (*model.ERPCRMSalesStage, error) {
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	color := strings.TrimSpace(in.Color)
	if color == "" {
		color = "#2F567E"
	}
	var st model.ERPCRMSalesStage
	err := r.db.QueryRow(`
		UPDATE erp_crm_sales_stages
		SET code = $2, name = $3, default_probability = $4, sort_order = $5,
		    color = $6, is_closed_won = $7, is_closed_lost = $8, enabled = $9, updated_at = NOW()
		WHERE id = $1
		RETURNING id, code, name, default_probability, sort_order, color, is_closed_won, is_closed_lost, enabled, created_at, updated_at
	`, id, strings.TrimSpace(in.Code), strings.TrimSpace(in.Name), in.DefaultProbability, in.SortOrder, color, in.IsClosedWon, in.IsClosedLost, enabled).Scan(
		&st.ID, &st.Code, &st.Name, &st.DefaultProbability, &st.SortOrder,
		&st.Color, &st.IsClosedWon, &st.IsClosedLost, &st.Enabled, &st.CreatedAt, &st.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	return &st, nil
}

func (r *ERPCRMBuyingRepo) DeleteSalesStage(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_crm_sales_stages WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// ============================================================================
// CRM: Leads
// ============================================================================

const crmLeadSelect = `
	SELECT l.id, l.lead_no, l.lead_name, l.company_name, l.contact_name,
	       l.email, l.phone, l.whatsapp, l.website, l.country, l.region,
	       l.territory_id, COALESCE(t.name, ''),
	       l.source, l.utm_source, l.utm_medium, l.utm_campaign,
	       l.status, l.qualification_status, l.is_pool,
	       l.owner_id, COALESCE(u.username, ''),
	       l.claimed_at, l.first_response_at, l.first_response_seconds,
	       l.next_followup_at, l.last_followup_at,
	       l.converted_customer_id, COALESCE(c.customer_code, ''),
	       l.converted_opportunity_id, l.converted_at,
	       l.estimated_value, l.currency,
	       COALESCE(l.tags, '[]'::jsonb), l.notes, COALESCE(l.custom_fields, '{}'::jsonb),
	       l.created_by, l.created_at, l.updated_at
	FROM erp_crm_leads l
	LEFT JOIN users u ON u.id = l.owner_id
	LEFT JOIN erp_territories t ON t.id = l.territory_id
	LEFT JOIN trade_customers c ON c.id = l.converted_customer_id`

func scanCRMLead(scanner interface{ Scan(...any) error }) (*model.ERPCRMLead, error) {
	var l model.ERPCRMLead
	var territoryID, ownerID, firstRespSec, convCustID, convOppID, createdBy sql.NullInt64
	var claimedAt, firstRespAt, nextFollowup, lastFollowup, convAt sql.NullTime
	var tagsRaw, customRaw []byte
	if err := scanner.Scan(
		&l.ID, &l.LeadNo, &l.LeadName, &l.CompanyName, &l.ContactName,
		&l.Email, &l.Phone, &l.WhatsApp, &l.Website, &l.Country, &l.Region,
		&territoryID, &l.TerritoryName,
		&l.Source, &l.UTMSource, &l.UTMMedium, &l.UTMCampaign,
		&l.Status, &l.QualificationStatus, &l.IsPool,
		&ownerID, &l.OwnerName,
		&claimedAt, &firstRespAt, &firstRespSec,
		&nextFollowup, &lastFollowup,
		&convCustID, &l.ConvertedCustomerCode,
		&convOppID, &convAt,
		&l.EstimatedValue, &l.Currency,
		&tagsRaw, &l.Notes, &customRaw,
		&createdBy, &l.CreatedAt, &l.UpdatedAt,
	); err != nil {
		return nil, err
	}
	if territoryID.Valid {
		v := territoryID.Int64
		l.TerritoryID = &v
	}
	if ownerID.Valid {
		v := ownerID.Int64
		l.OwnerID = &v
	}
	if claimedAt.Valid {
		v := claimedAt.Time
		l.ClaimedAt = &v
	}
	if firstRespAt.Valid {
		v := firstRespAt.Time
		l.FirstResponseAt = &v
	}
	if firstRespSec.Valid {
		v := firstRespSec.Int64
		l.FirstResponseSeconds = &v
	}
	if nextFollowup.Valid {
		v := nextFollowup.Time
		l.NextFollowupAt = &v
	}
	if lastFollowup.Valid {
		v := lastFollowup.Time
		l.LastFollowupAt = &v
	}
	if convCustID.Valid {
		v := convCustID.Int64
		l.ConvertedCustomerID = &v
	}
	if convOppID.Valid {
		v := convOppID.Int64
		l.ConvertedOpportunityID = &v
	}
	if convAt.Valid {
		v := convAt.Time
		l.ConvertedAt = &v
	}
	if createdBy.Valid {
		v := createdBy.Int64
		l.CreatedBy = &v
	}
	l.Tags = []string{}
	if len(tagsRaw) > 0 {
		_ = json.Unmarshal(tagsRaw, &l.Tags)
	}
	l.CustomFields = map[string]any{}
	if len(customRaw) > 0 {
		_ = json.Unmarshal(customRaw, &l.CustomFields)
	}
	return &l, nil
}

func (r *ERPCRMBuyingRepo) ListLeads(f model.ERPCRMLeadFilter) ([]model.ERPCRMLead, int64, error) {
	where := []string{"1=1"}
	args := make([]any, 0)
	idx := 1

	if q := strings.TrimSpace(f.Search); q != "" {
		where = append(where, fmt.Sprintf("CONCAT_WS(' ', l.lead_no, l.lead_name, l.company_name, l.contact_name, l.email, l.phone, l.whatsapp, l.country) ILIKE '%%' || $%d || '%%'", idx))
		args = append(args, q)
		idx++
	}
	if f.Status != "" {
		where = append(where, fmt.Sprintf("l.status = $%d", idx))
		args = append(args, f.Status)
		idx++
	}
	if f.QualificationStatus != "" {
		where = append(where, fmt.Sprintf("l.qualification_status = $%d", idx))
		args = append(args, f.QualificationStatus)
		idx++
	}
	if f.Source != "" {
		where = append(where, fmt.Sprintf("l.source = $%d", idx))
		args = append(args, f.Source)
		idx++
	}
	if f.IsPool != nil {
		where = append(where, fmt.Sprintf("l.is_pool = $%d", idx))
		args = append(args, *f.IsPool)
		idx++
	}
	if f.OwnerID != nil {
		where = append(where, fmt.Sprintf("l.owner_id = $%d", idx))
		args = append(args, *f.OwnerID)
		idx++
	}
	if f.OnlyOwnUserID != nil && (f.IsPool == nil || !*f.IsPool) {
		where = append(where, fmt.Sprintf("(l.owner_id = $%d OR l.is_pool = TRUE)", idx))
		args = append(args, *f.OnlyOwnUserID)
		idx++
	}

	cond := strings.Join(where, " AND ")
	var total int64
	if err := r.db.QueryRow(`SELECT COUNT(*) FROM erp_crm_leads l WHERE `+cond, args...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count crm leads: %w", err)
	}

	page, size := crmBuyingNormalizePaging(f.Page, f.Size)
	offset := (page - 1) * size
	query := crmLeadSelect + ` WHERE ` + cond + fmt.Sprintf(` ORDER BY l.updated_at DESC, l.id DESC LIMIT $%d OFFSET $%d`, idx, idx+1)
	args = append(args, size, offset)

	rows, err := r.db.Query(query, args...)
	if err != nil {
		return nil, 0, fmt.Errorf("list crm leads: %w", err)
	}
	defer rows.Close()

	list := make([]model.ERPCRMLead, 0)
	for rows.Next() {
		item, scanErr := scanCRMLead(rows)
		if scanErr != nil {
			return nil, 0, scanErr
		}
		list = append(list, *item)
	}
	return list, total, rows.Err()
}

func (r *ERPCRMBuyingRepo) GetLead(id int64) (*model.ERPCRMLead, error) {
	return scanCRMLead(r.db.QueryRow(crmLeadSelect+` WHERE l.id = $1`, id))
}

func (r *ERPCRMBuyingRepo) CreateLeadTx(ctx context.Context, tx *sql.Tx, l *model.ERPCRMLead) (*model.ERPCRMLead, error) {
	tagsRaw, _ := json.Marshal(crmBuyingNonNilStrings(l.Tags))
	customRaw, _ := json.Marshal(crmBuyingNonNilMap(l.CustomFields))

	err := r.execer(tx).QueryRowContext(ctx, `
		INSERT INTO erp_crm_leads (
			lead_no, lead_name, company_name, contact_name, email, phone, whatsapp, website,
			country, region, territory_id, source, utm_source, utm_medium, utm_campaign,
			status, qualification_status, is_pool, owner_id, next_followup_at,
			estimated_value, currency, tags, notes, custom_fields, created_by
		) VALUES (
			$1,$2,$3,$4,$5,$6,$7,$8,
			$9,$10,$11,$12,$13,$14,$15,
			$16,$17,$18,$19,$20,
			$21,$22,$23,$24,$25,$26
		)
		RETURNING id, created_at, updated_at
	`,
		l.LeadNo, l.LeadName, l.CompanyName, l.ContactName, l.Email, l.Phone, l.WhatsApp, l.Website,
		l.Country, l.Region, l.TerritoryID, l.Source, l.UTMSource, l.UTMMedium, l.UTMCampaign,
		l.Status, l.QualificationStatus, l.IsPool, l.OwnerID, l.NextFollowupAt,
		l.EstimatedValue, l.Currency, tagsRaw, l.Notes, customRaw, l.CreatedBy,
	).Scan(&l.ID, &l.CreatedAt, &l.UpdatedAt)
	if err != nil {
		return nil, fmt.Errorf("create crm lead: %w", err)
	}
	return l, nil
}

func (r *ERPCRMBuyingRepo) UpdateLead(id int64, l *model.ERPCRMLead) (*model.ERPCRMLead, error) {
	tagsRaw, _ := json.Marshal(crmBuyingNonNilStrings(l.Tags))
	customRaw, _ := json.Marshal(crmBuyingNonNilMap(l.CustomFields))

	res, err := r.db.Exec(`
		UPDATE erp_crm_leads SET
			lead_name = $2, company_name = $3, contact_name = $4, email = $5, phone = $6,
			whatsapp = $7, website = $8, country = $9, region = $10, territory_id = $11,
			source = $12, utm_source = $13, utm_medium = $14, utm_campaign = $15,
			status = $16, qualification_status = $17, is_pool = $18, owner_id = $19,
			first_response_at = $20, first_response_seconds = $21,
			next_followup_at = $22, estimated_value = $23, currency = $24,
			tags = $25, notes = $26, custom_fields = $27, updated_at = NOW()
		WHERE id = $1
	`,
		id, l.LeadName, l.CompanyName, l.ContactName, l.Email, l.Phone,
		l.WhatsApp, l.Website, l.Country, l.Region, l.TerritoryID,
		l.Source, l.UTMSource, l.UTMMedium, l.UTMCampaign,
		l.Status, l.QualificationStatus, l.IsPool, l.OwnerID,
		l.FirstResponseAt, l.FirstResponseSeconds,
		l.NextFollowupAt, l.EstimatedValue, l.Currency,
		tagsRaw, l.Notes, customRaw,
	)
	if err != nil {
		return nil, fmt.Errorf("update crm lead: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	return r.GetLead(id)
}

func (r *ERPCRMBuyingRepo) DeleteLead(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_crm_leads WHERE id = $1 AND converted_customer_id IS NULL`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPCRMBuyingRepo) ClaimLeadTx(ctx context.Context, tx *sql.Tx, id, userID int64) error {
	res, err := r.execer(tx).ExecContext(ctx, `
		UPDATE erp_crm_leads
		SET is_pool = FALSE, owner_id = $2, claimed_at = NOW(), updated_at = NOW()
		WHERE id = $1 AND is_pool = TRUE AND status <> 'converted'
	`, id, userID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPCRMBuyingRepo) ReleaseLeadTx(ctx context.Context, tx *sql.Tx, id int64) error {
	res, err := r.execer(tx).ExecContext(ctx, `
		UPDATE erp_crm_leads
		SET is_pool = TRUE, owner_id = NULL, updated_at = NOW()
		WHERE id = $1 AND status <> 'converted'
	`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPCRMBuyingRepo) CreateCustomerFromLeadTx(ctx context.Context, tx *sql.Tx, cust *model.TradeCustomer) (*model.TradeCustomer, error) {
	var seq int64
	if err := r.execer(tx).QueryRowContext(ctx, `SELECT nextval('trade_customer_code_seq')`).Scan(&seq); err != nil {
		return nil, fmt.Errorf("next trade_customer_code_seq: %w", err)
	}
	cust.CustomerCode = fmt.Sprintf("CUS-%06d", seq)
	tagsRaw, _ := json.Marshal(crmBuyingNonNilStrings(cust.Tags))

	err := r.execer(tx).QueryRowContext(ctx, `
		INSERT INTO trade_customers (
			customer_code, owner_id, name, company_name, country, region, contact_name, email, phone,
			source, status, customer_level, tags, notes, territory_id, created_at, updated_at
		) VALUES (
			$1, $2, $3, $4, $5, $6, $7, $8, $9,
			$10, 'active', $11, $12, $13, NULL, NOW(), NOW()
		)
		RETURNING id, created_at, updated_at
	`,
		cust.CustomerCode, cust.OwnerID, cust.Name, cust.CompanyName, cust.Country,
		cust.Region, cust.ContactName, cust.Email, cust.Phone,
		cust.Source, cust.CustomerLevel, tagsRaw, cust.Notes,
	).Scan(&cust.ID, &cust.CreatedAt, &cust.UpdatedAt)
	if err != nil {
		return nil, fmt.Errorf("create trade_customer from lead: %w", err)
	}
	cust.Status = "active"
	return cust, nil
}

func (r *ERPCRMBuyingRepo) MarkLeadConvertedTx(ctx context.Context, tx *sql.Tx, leadID, customerID int64, opportunityID *int64, ownerID int64) error {
	_, err := r.execer(tx).ExecContext(ctx, `
		UPDATE erp_crm_leads
		SET status = 'converted',
		    qualification_status = 'qualified',
		    is_pool = FALSE,
		    owner_id = COALESCE(owner_id, $4),
		    converted_customer_id = $2,
		    converted_opportunity_id = COALESCE($3, converted_opportunity_id),
		    converted_at = NOW(),
		    first_response_at = COALESCE(first_response_at, NOW()),
		    first_response_seconds = COALESCE(first_response_seconds, GREATEST(0, EXTRACT(EPOCH FROM (NOW() - created_at))::BIGINT)),
		    updated_at = NOW()
		WHERE id = $1
	`, leadID, customerID, opportunityID, ownerID)
	return err
}

func (r *ERPCRMBuyingRepo) GetTradeCustomerBasicTx(ctx context.Context, tx *sql.Tx, customerID int64) (*model.TradeCustomer, error) {
	var c model.TradeCustomer
	err := r.execer(tx).QueryRowContext(ctx, `
		SELECT id, customer_code, owner_id, name, company_name, country, region, contact_name, email, phone, source, status, customer_level, notes, created_at, updated_at
		FROM trade_customers
		WHERE id = $1 AND deleted_at IS NULL
	`, customerID).Scan(
		&c.ID, &c.CustomerCode, &c.OwnerID, &c.Name, &c.CompanyName, &c.Country, &c.Region,
		&c.ContactName, &c.Email, &c.Phone, &c.Source, &c.Status, &c.CustomerLevel, &c.Notes,
		&c.CreatedAt, &c.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	return &c, nil
}

// ============================================================================
// CRM: Opportunities & Conversion to Trade Order
// ============================================================================

const crmOppSelect = `
	SELECT o.id, o.opp_no, o.title, o.lead_id, COALESCE(l.lead_no, ''),
	       o.customer_id, COALESCE(c.customer_code, ''), COALESCE(c.name, ''), COALESCE(c.company_name, ''),
	       o.stage_id, s.code, s.name, s.color, s.is_closed_won, s.is_closed_lost,
	       o.status, o.probability, o.currency, o.expected_amount, o.exchange_rate_cny,
	       o.expected_amount_cny, o.weighted_amount_cny,
	       COALESCE(TO_CHAR(o.expected_close_date, 'YYYY-MM-DD'), ''),
	       o.owner_id, COALESCE(u.username, ''),
	       o.source, o.competitor_names, o.lost_reason, o.lost_detail,
	       o.lost_at, o.won_at, o.first_response_at, o.first_response_seconds,
	       o.converted_order_id, COALESCE(ord.order_no, ''),
	       o.next_followup_at, o.last_followup_at,
	       o.notes, COALESCE(o.custom_fields, '{}'::jsonb), o.created_by, o.created_at, o.updated_at
	FROM erp_crm_opportunities o
	JOIN erp_crm_sales_stages s ON s.id = o.stage_id
	LEFT JOIN erp_crm_leads l ON l.id = o.lead_id
	LEFT JOIN trade_customers c ON c.id = o.customer_id
	LEFT JOIN trade_orders ord ON ord.id = o.converted_order_id
	LEFT JOIN users u ON u.id = o.owner_id`

func scanCRMOpportunity(scanner interface{ Scan(...any) error }) (*model.ERPCRMOpportunity, error) {
	var o model.ERPCRMOpportunity
	var leadID, customerID, firstRespSec, convOrderID, createdBy sql.NullInt64
	var lostAt, wonAt, firstRespAt, nextFollowup, lastFollowup sql.NullTime
	var customRaw []byte
	if err := scanner.Scan(
		&o.ID, &o.OppNo, &o.Title, &leadID, &o.LeadNo,
		&customerID, &o.CustomerCode, &o.CustomerName, &o.CustomerCompany,
		&o.StageID, &o.StageCode, &o.StageName, &o.StageColor, &o.IsClosedWon, &o.IsClosedLost,
		&o.Status, &o.Probability, &o.Currency, &o.ExpectedAmount, &o.ExchangeRateCNY,
		&o.ExpectedAmountCNY, &o.WeightedAmountCNY,
		&o.ExpectedCloseDate,
		&o.OwnerID, &o.OwnerName,
		&o.Source, &o.CompetitorNames, &o.LostReason, &o.LostDetail,
		&lostAt, &wonAt, &firstRespAt, &firstRespSec,
		&convOrderID, &o.ConvertedOrderNo,
		&nextFollowup, &lastFollowup,
		&o.Notes, &customRaw, &createdBy, &o.CreatedAt, &o.UpdatedAt,
	); err != nil {
		return nil, err
	}
	if leadID.Valid {
		v := leadID.Int64
		o.LeadID = &v
	}
	if customerID.Valid {
		v := customerID.Int64
		o.CustomerID = &v
	}
	if lostAt.Valid {
		v := lostAt.Time
		o.LostAt = &v
	}
	if wonAt.Valid {
		v := wonAt.Time
		o.WonAt = &v
	}
	if firstRespAt.Valid {
		v := firstRespAt.Time
		o.FirstResponseAt = &v
	}
	if firstRespSec.Valid {
		v := firstRespSec.Int64
		o.FirstResponseSeconds = &v
	}
	if convOrderID.Valid {
		v := convOrderID.Int64
		o.ConvertedOrderID = &v
	}
	if nextFollowup.Valid {
		v := nextFollowup.Time
		o.NextFollowupAt = &v
	}
	if lastFollowup.Valid {
		v := lastFollowup.Time
		o.LastFollowupAt = &v
	}
	if createdBy.Valid {
		v := createdBy.Int64
		o.CreatedBy = &v
	}
	o.CustomFields = map[string]any{}
	if len(customRaw) > 0 {
		_ = json.Unmarshal(customRaw, &o.CustomFields)
	}
	return &o, nil
}

func (r *ERPCRMBuyingRepo) ListOpportunities(f model.ERPCRMOpportunityFilter) ([]model.ERPCRMOpportunity, int64, error) {
	where := []string{"1=1"}
	args := make([]any, 0)
	idx := 1

	if q := strings.TrimSpace(f.Search); q != "" {
		where = append(where, fmt.Sprintf("CONCAT_WS(' ', o.opp_no, o.title, COALESCE(c.name,''), COALESCE(c.company_name,''), o.competitor_names) ILIKE '%%' || $%d || '%%'", idx))
		args = append(args, q)
		idx++
	}
	if f.StageID != nil {
		where = append(where, fmt.Sprintf("o.stage_id = $%d", idx))
		args = append(args, *f.StageID)
		idx++
	}
	if f.Status != "" {
		where = append(where, fmt.Sprintf("o.status = $%d", idx))
		args = append(args, f.Status)
		idx++
	}
	if f.OwnerID != nil {
		where = append(where, fmt.Sprintf("o.owner_id = $%d", idx))
		args = append(args, *f.OwnerID)
		idx++
	}
	if f.CustomerID != nil {
		where = append(where, fmt.Sprintf("o.customer_id = $%d", idx))
		args = append(args, *f.CustomerID)
		idx++
	}
	if f.OnlyOwnUserID != nil {
		where = append(where, fmt.Sprintf("o.owner_id = $%d", idx))
		args = append(args, *f.OnlyOwnUserID)
		idx++
	}

	cond := strings.Join(where, " AND ")
	var total int64
	if err := r.db.QueryRow(`
		SELECT COUNT(*)
		FROM erp_crm_opportunities o
		LEFT JOIN trade_customers c ON c.id = o.customer_id
		WHERE `+cond, args...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count crm opportunities: %w", err)
	}

	page, size := crmBuyingNormalizePaging(f.Page, f.Size)
	offset := (page - 1) * size
	query := crmOppSelect + ` WHERE ` + cond + fmt.Sprintf(` ORDER BY o.updated_at DESC, o.id DESC LIMIT $%d OFFSET $%d`, idx, idx+1)
	args = append(args, size, offset)

	rows, err := r.db.Query(query, args...)
	if err != nil {
		return nil, 0, fmt.Errorf("list crm opportunities: %w", err)
	}
	defer rows.Close()

	list := make([]model.ERPCRMOpportunity, 0)
	for rows.Next() {
		item, scanErr := scanCRMOpportunity(rows)
		if scanErr != nil {
			return nil, 0, scanErr
		}
		list = append(list, *item)
	}
	return list, total, rows.Err()
}

func (r *ERPCRMBuyingRepo) GetOpportunity(id int64) (*model.ERPCRMOpportunity, error) {
	opp, err := scanCRMOpportunity(r.db.QueryRow(crmOppSelect+` WHERE o.id = $1`, id))
	if err != nil {
		return nil, err
	}
	items, err := r.ListOpportunityItems(id)
	if err != nil {
		return nil, err
	}
	opp.Items = items
	return opp, nil
}

func (r *ERPCRMBuyingRepo) ListOpportunityItems(oppID int64) ([]model.ERPCRMOpportunityItem, error) {
	rows, err := r.db.Query(`
		SELECT id, opportunity_id, line_no, item_id, sku, product_name, specification,
		       qty, unit, expected_price, amount, notes, created_at
		FROM erp_crm_opportunity_items
		WHERE opportunity_id = $1
		ORDER BY line_no ASC, id ASC
	`, oppID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]model.ERPCRMOpportunityItem, 0)
	for rows.Next() {
		var it model.ERPCRMOpportunityItem
		var itemID sql.NullInt64
		if err := rows.Scan(
			&it.ID, &it.OpportunityID, &it.LineNo, &itemID, &it.SKU, &it.ProductName,
			&it.Specification, &it.Qty, &it.Unit, &it.ExpectedPrice, &it.Amount, &it.Notes, &it.CreatedAt,
		); err != nil {
			return nil, err
		}
		if itemID.Valid {
			v := itemID.Int64
			it.ItemID = &v
		}
		items = append(items, it)
	}
	return items, rows.Err()
}

func (r *ERPCRMBuyingRepo) CreateOpportunityTx(ctx context.Context, tx *sql.Tx, opp *model.ERPCRMOpportunity, items []model.ERPCRMOpportunityItem) (*model.ERPCRMOpportunity, error) {
	customRaw, _ := json.Marshal(crmBuyingNonNilMap(opp.CustomFields))
	var closeDate any
	if strings.TrimSpace(opp.ExpectedCloseDate) != "" {
		closeDate = strings.TrimSpace(opp.ExpectedCloseDate)
	}
	err := r.execer(tx).QueryRowContext(ctx, `
		INSERT INTO erp_crm_opportunities (
			opp_no, title, lead_id, customer_id, stage_id, status, probability,
			currency, expected_amount, exchange_rate_cny, expected_amount_cny, weighted_amount_cny,
			expected_close_date, owner_id, source, competitor_names, lost_reason, lost_detail,
			lost_at, won_at, next_followup_at, notes, custom_fields, created_by
		) VALUES (
			$1,$2,$3,$4,$5,$6,$7,
			$8,$9,$10,$11,$12,
			$13,$14,$15,$16,$17,$18,
			$19,$20,$21,$22,$23,$24
		)
		RETURNING id, created_at, updated_at
	`,
		opp.OppNo, opp.Title, opp.LeadID, opp.CustomerID, opp.StageID, opp.Status, opp.Probability,
		opp.Currency, opp.ExpectedAmount, opp.ExchangeRateCNY, opp.ExpectedAmountCNY, opp.WeightedAmountCNY,
		closeDate, opp.OwnerID, opp.Source, opp.CompetitorNames, opp.LostReason, opp.LostDetail,
		opp.LostAt, opp.WonAt, opp.NextFollowupAt, opp.Notes, customRaw, opp.CreatedBy,
	).Scan(&opp.ID, &opp.CreatedAt, &opp.UpdatedAt)
	if err != nil {
		return nil, fmt.Errorf("create crm opportunity: %w", err)
	}

	if err := r.replaceOpportunityItemsTx(ctx, tx, opp.ID, items); err != nil {
		return nil, err
	}
	opp.Items = items
	return opp, nil
}

func (r *ERPCRMBuyingRepo) replaceOpportunityItemsTx(ctx context.Context, tx *sql.Tx, oppID int64, items []model.ERPCRMOpportunityItem) error {
	if _, err := r.execer(tx).ExecContext(ctx, `DELETE FROM erp_crm_opportunity_items WHERE opportunity_id = $1`, oppID); err != nil {
		return err
	}
	for i := range items {
		it := &items[i]
		it.OpportunityID = oppID
		it.LineNo = i + 1
		if err := r.execer(tx).QueryRowContext(ctx, `
			INSERT INTO erp_crm_opportunity_items (
				opportunity_id, line_no, item_id, sku, product_name, specification,
				qty, unit, expected_price, amount, notes
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
			RETURNING id, created_at
		`,
			oppID, it.LineNo, it.ItemID, it.SKU, it.ProductName, it.Specification,
			it.Qty, it.Unit, it.ExpectedPrice, it.Amount, it.Notes,
		).Scan(&it.ID, &it.CreatedAt); err != nil {
			return fmt.Errorf("insert opp item %d: %w", i+1, err)
		}
	}
	return nil
}

func (r *ERPCRMBuyingRepo) UpdateOpportunityTx(ctx context.Context, tx *sql.Tx, opp *model.ERPCRMOpportunity, items []model.ERPCRMOpportunityItem, replaceItems bool) error {
	customRaw, _ := json.Marshal(crmBuyingNonNilMap(opp.CustomFields))
	var closeDate any
	if strings.TrimSpace(opp.ExpectedCloseDate) != "" {
		closeDate = strings.TrimSpace(opp.ExpectedCloseDate)
	}
	res, err := r.execer(tx).ExecContext(ctx, `
		UPDATE erp_crm_opportunities SET
			title = $2, lead_id = $3, customer_id = $4, stage_id = $5, status = $6,
			probability = $7, currency = $8, expected_amount = $9, exchange_rate_cny = $10,
			expected_amount_cny = $11, weighted_amount_cny = $12, expected_close_date = $13,
			owner_id = $14, source = $15, competitor_names = $16, lost_reason = $17, lost_detail = $18,
			lost_at = $19, won_at = $20, next_followup_at = $21, notes = $22, custom_fields = $23,
			updated_at = NOW()
		WHERE id = $1
	`,
		opp.ID, opp.Title, opp.LeadID, opp.CustomerID, opp.StageID, opp.Status,
		opp.Probability, opp.Currency, opp.ExpectedAmount, opp.ExchangeRateCNY,
		opp.ExpectedAmountCNY, opp.WeightedAmountCNY, closeDate,
		opp.OwnerID, opp.Source, opp.CompetitorNames, opp.LostReason, opp.LostDetail,
		opp.LostAt, opp.WonAt, opp.NextFollowupAt, opp.Notes, customRaw,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	if replaceItems {
		return r.replaceOpportunityItemsTx(ctx, tx, opp.ID, items)
	}
	return nil
}

func (r *ERPCRMBuyingRepo) UpdateOpportunityStageTx(
	ctx context.Context, tx *sql.Tx, id, stageID int64, status string,
	probability, weightedCNY float64,
	lostReason, lostDetail, competitors string,
	isWon, isLost bool,
) error {
	var lostAt, wonAt any
	now := time.Now()
	if isLost {
		lostAt = now
	}
	if isWon {
		wonAt = now
	}
	res, err := r.execer(tx).ExecContext(ctx, `
		UPDATE erp_crm_opportunities SET
			stage_id = $2,
			status = $3,
			probability = $4,
			weighted_amount_cny = $5,
			lost_reason = CASE WHEN $6 <> '' THEN $6 ELSE lost_reason END,
			lost_detail = CASE WHEN $7 <> '' THEN $7 ELSE lost_detail END,
			competitor_names = CASE WHEN $8 <> '' THEN $8 ELSE competitor_names END,
			lost_at = CASE WHEN $9::timestamptz IS NOT NULL THEN $9::timestamptz ELSE lost_at END,
			won_at = CASE WHEN $10::timestamptz IS NOT NULL THEN $10::timestamptz ELSE won_at END,
			first_response_at = COALESCE(first_response_at, NOW()),
			first_response_seconds = COALESCE(first_response_seconds, GREATEST(0, EXTRACT(EPOCH FROM (NOW() - created_at))::BIGINT)),
			updated_at = NOW()
		WHERE id = $1
	`, id, stageID, status, probability, weightedCNY, lostReason, lostDetail, competitors, lostAt, wonAt)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPCRMBuyingRepo) DeleteOpportunity(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_crm_opportunities WHERE id = $1 AND converted_order_id IS NULL`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPCRMBuyingRepo) ConvertOpportunityToTradeOrderTx(
	ctx context.Context, tx *sql.Tx, opp *model.ERPCRMOpportunity,
	req *model.ERPCRMOpportunityConvertOrderRequest, customerID, actorID int64,
) (int64, string, error) {
	var seq int64
	if err := r.execer(tx).QueryRowContext(ctx, `SELECT nextval('trade_order_number_seq')`).Scan(&seq); err != nil {
		return 0, "", fmt.Errorf("next trade_order_number_seq: %w", err)
	}
	orderNo := fmt.Sprintf("FT-%s-%06d", time.Now().Format("20060102"), seq)
	stage := strings.TrimSpace(req.Stage)
	if stage != model.TradeStageInquiry && stage != model.TradeStageQuotation {
		stage = model.TradeStageInquiry
	}
	title := strings.TrimSpace(req.Title)
	if title == "" {
		title = opp.Title
	}
	incoterm := strings.TrimSpace(req.Incoterm)
	if incoterm == "" {
		incoterm = "FOB"
	}
	currency := strings.TrimSpace(opp.Currency)
	if currency == "" {
		currency = "USD"
	}
	notes := strings.TrimSpace(req.Notes)
	if notes == "" {
		notes = opp.Notes
	}

	var orderID int64
	err := r.execer(tx).QueryRowContext(ctx, `
		INSERT INTO trade_orders (
			order_no, customer_id, owner_id, title, stage, priority,
			inquiry_date, currency, incoterm, destination_country,
			payment_terms, payment_method, total_amount, notes,
			crm_opportunity_id, blanket_order_id,
			stage_updated_at, created_at, updated_at
		) VALUES (
			$1, $2, $3, $4, $5, 'normal',
			CURRENT_DATE, $6, $7, $8,
			$9, $9, $10, $11,
			$12, $13,
			NOW(), NOW(), NOW()
		)
		RETURNING id
	`,
		orderNo, customerID, opp.OwnerID, title, stage,
		currency, incoterm, strings.TrimSpace(req.DestinationCountry),
		strings.TrimSpace(req.PaymentTerms), opp.ExpectedAmount, notes,
		opp.ID, req.BlanketOrderID,
	).Scan(&orderID)
	if err != nil {
		return 0, "", fmt.Errorf("insert trade_order from crm opportunity: %w", err)
	}

	if len(opp.Items) > 0 {
		for idx, it := range opp.Items {
			qty := it.Qty
			if qty <= 0 {
				qty = 1
			}
			unit := strings.TrimSpace(it.Unit)
			if unit == "" {
				unit = "件"
			}
			if _, err := r.execer(tx).ExecContext(ctx, `
				INSERT INTO trade_order_items (
					order_id, line_no, sku, product_name, description, specification,
					quantity, unit, target_price, quoted_price, status, created_at, updated_at
				) VALUES ($1,$2,$3,$4,'',$5,$6,$7,$8,$8,'pending',NOW(),NOW())
			`, orderID, idx+1, it.SKU, it.ProductName, it.Specification, qty, unit, it.ExpectedPrice); err != nil {
				return 0, "", fmt.Errorf("insert trade_order_item %d: %w", idx+1, err)
			}
		}
	} else {
		if _, err := r.execer(tx).ExecContext(ctx, `
			INSERT INTO trade_order_items (
				order_id, line_no, sku, product_name, description, specification,
				quantity, unit, target_price, quoted_price, status, created_at, updated_at
			) VALUES ($1, 1, '', $2, '', '', 1, '套', $3, $3, 'pending', NOW(), NOW())
		`, orderID, title, opp.ExpectedAmount); err != nil {
			return 0, "", fmt.Errorf("insert default trade_order_item: %w", err)
		}
	}

	snapshot, _ := json.Marshal(map[string]any{
		"order_no":           orderNo,
		"crm_opportunity_id": opp.ID,
		"crm_opp_no":         opp.OppNo,
	})
	if _, err := r.execer(tx).ExecContext(ctx, `
		INSERT INTO trade_order_stage_events (order_id, from_stage, to_stage, actor_id, note, snapshot)
		VALUES ($1, '', $2, $3, $4, $5)
	`, orderID, stage, actorID, fmt.Sprintf("由 CRM 商机 %s 一键转化创建", opp.OppNo), snapshot); err != nil {
		return 0, "", fmt.Errorf("insert trade_order_stage_events: %w", err)
	}

	if isTradeRealOrderStage(stage) {
		if _, err := r.execer(tx).ExecContext(ctx, `
			UPDATE trade_customers
			   SET cooperation_stage = 'cooperating',
			       first_order_at = COALESCE(first_order_at, NOW()),
			       status = CASE WHEN status = 'lead' THEN 'active' ELSE status END,
			       updated_at = NOW()
			 WHERE id = $1
		`, customerID); err != nil {
			return 0, "", err
		}
	}

	if _, err := r.execer(tx).ExecContext(ctx, `
		UPDATE erp_crm_opportunities
		SET converted_order_id = $2, customer_id = COALESCE(customer_id, $3), updated_at = NOW()
		WHERE id = $1
	`, opp.ID, orderID, customerID); err != nil {
		return 0, "", err
	}

	return orderID, orderNo, nil
}

// ============================================================================
// CRM: Activities & Due-Today Followups
// ============================================================================

func (r *ERPCRMBuyingRepo) ListActivities(f model.ERPCRMActivityFilter) ([]model.ERPCRMActivity, int64, error) {
	where := []string{"1=1"}
	args := make([]any, 0)
	idx := 1

	if f.EntityType != "" {
		where = append(where, fmt.Sprintf("a.entity_type = $%d", idx))
		args = append(args, f.EntityType)
		idx++
	}
	if f.EntityID != nil {
		where = append(where, fmt.Sprintf("a.entity_id = $%d", idx))
		args = append(args, *f.EntityID)
		idx++
	}
	if f.Status != "" {
		where = append(where, fmt.Sprintf("a.status = $%d", idx))
		args = append(args, f.Status)
		idx++
	}
	if f.OwnerID != nil {
		where = append(where, fmt.Sprintf("a.owner_id = $%d", idx))
		args = append(args, *f.OwnerID)
		idx++
	}
	if f.OnlyOwnUserID != nil {
		where = append(where, fmt.Sprintf("a.owner_id = $%d", idx))
		args = append(args, *f.OnlyOwnUserID)
		idx++
	}

	cond := strings.Join(where, " AND ")
	var total int64
	if err := r.db.QueryRow(`SELECT COUNT(*) FROM erp_crm_activities a WHERE `+cond, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	page, size := crmBuyingNormalizePaging(f.Page, f.Size)
	offset := (page - 1) * size
	query := fmt.Sprintf(`
		SELECT a.id, a.entity_type, a.entity_id,
		       COALESCE(
		           CASE a.entity_type
		               WHEN 'lead' THEN (SELECT l.lead_name FROM erp_crm_leads l WHERE l.id = a.entity_id)
		               WHEN 'opportunity' THEN (SELECT o.title FROM erp_crm_opportunities o WHERE o.id = a.entity_id)
		               WHEN 'customer' THEN (SELECT c.name FROM trade_customers c WHERE c.id = a.entity_id)
		               ELSE ''
		           END, ''
		       ),
		       a.activity_type, a.channel, a.summary, a.outcome,
		       a.next_followup_at, a.scheduled_at, a.completed_at, a.status,
		       a.owner_id, COALESCE(u.username, ''), a.created_by, a.created_at, a.updated_at
		FROM erp_crm_activities a
		LEFT JOIN users u ON u.id = a.owner_id
		WHERE %s
		ORDER BY a.created_at DESC, a.id DESC
		LIMIT $%d OFFSET $%d
	`, cond, idx, idx+1)
	args = append(args, size, offset)

	rows, err := r.db.Query(query, args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	list := make([]model.ERPCRMActivity, 0)
	for rows.Next() {
		var a model.ERPCRMActivity
		var nextF, schedAt, compAt sql.NullTime
		var createdBy sql.NullInt64
		if err := rows.Scan(
			&a.ID, &a.EntityType, &a.EntityID, &a.EntityTitle,
			&a.ActivityType, &a.Channel, &a.Summary, &a.Outcome,
			&nextF, &schedAt, &compAt, &a.Status,
			&a.OwnerID, &a.OwnerName, &createdBy, &a.CreatedAt, &a.UpdatedAt,
		); err != nil {
			return nil, 0, err
		}
		if nextF.Valid {
			v := nextF.Time
			a.NextFollowupAt = &v
		}
		if schedAt.Valid {
			v := schedAt.Time
			a.ScheduledAt = &v
		}
		if compAt.Valid {
			v := compAt.Time
			a.CompletedAt = &v
		}
		if createdBy.Valid {
			v := createdBy.Int64
			a.CreatedBy = &v
		}
		list = append(list, a)
	}
	return list, total, rows.Err()
}

func (r *ERPCRMBuyingRepo) ListDueTodayFollowups(onlyOwnUserID *int64, endOfToday time.Time) ([]model.ERPCRMDueFollowupItem, error) {
	now := time.Now()
	items := make([]model.ERPCRMDueFollowupItem, 0)

	// 1. Activities with next_followup_at or scheduled_at <= endOfToday
	actArgs := []any{endOfToday}
	actOwnerFilter := ""
	if onlyOwnUserID != nil {
		actOwnerFilter = " AND a.owner_id = $2"
		actArgs = append(actArgs, *onlyOwnUserID)
	}
	rows, err := r.db.Query(`
		SELECT a.id, a.entity_type, a.entity_id,
		       COALESCE(
		           CASE a.entity_type
		               WHEN 'lead' THEN (SELECT l.lead_name FROM erp_crm_leads l WHERE l.id = a.entity_id)
		               WHEN 'opportunity' THEN (SELECT o.title FROM erp_crm_opportunities o WHERE o.id = a.entity_id)
		               WHEN 'customer' THEN (SELECT c.name FROM trade_customers c WHERE c.id = a.entity_id)
		               ELSE ''
		           END, ''
		       ),
		       a.summary, COALESCE(a.next_followup_at, a.scheduled_at), a.owner_id, COALESCE(u.username, ''), a.status
		FROM erp_crm_activities a
		LEFT JOIN users u ON u.id = a.owner_id
		WHERE a.status <> 'cancelled'
		  AND COALESCE(a.next_followup_at, a.scheduled_at) IS NOT NULL
		  AND COALESCE(a.next_followup_at, a.scheduled_at) <= $1`+actOwnerFilter+`
		ORDER BY COALESCE(a.next_followup_at, a.scheduled_at) ASC
		LIMIT 100
	`, actArgs...)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var it model.ERPCRMDueFollowupItem
		var dueAt sql.NullTime
		if err := rows.Scan(&it.ID, &it.EntityType, &it.EntityID, &it.Title, &it.Summary, &dueAt, &it.OwnerID, &it.OwnerName, &it.Status); err != nil {
			rows.Close()
			return nil, err
		}
		it.Kind = "activity"
		if dueAt.Valid {
			v := dueAt.Time
			it.DueAt = &v
			it.IsOverdue = v.Before(now)
		}
		items = append(items, it)
	}
	rows.Close()

	// 2. Active Leads due today or overdue
	leadArgs := []any{endOfToday}
	leadOwnerFilter := ""
	if onlyOwnUserID != nil {
		leadOwnerFilter = " AND l.owner_id = $2"
		leadArgs = append(leadArgs, *onlyOwnUserID)
	}
	lRows, err := r.db.Query(`
		SELECT l.id, l.lead_name, COALESCE(l.company_name, ''), l.next_followup_at, COALESCE(l.owner_id, 0), COALESCE(u.username, ''), l.status
		FROM erp_crm_leads l
		LEFT JOIN users u ON u.id = l.owner_id
		WHERE l.status NOT IN ('converted','unqualified','do_not_contact')
		  AND l.next_followup_at IS NOT NULL
		  AND l.next_followup_at <= $1`+leadOwnerFilter+`
		ORDER BY l.next_followup_at ASC
		LIMIT 50
	`, leadArgs...)
	if err == nil {
		for lRows.Next() {
			var it model.ERPCRMDueFollowupItem
			var company string
			var dueAt sql.NullTime
			if err := lRows.Scan(&it.ID, &it.Title, &company, &dueAt, &it.OwnerID, &it.OwnerName, &it.Status); err == nil {
				it.Kind = "lead"
				it.EntityType = "lead"
				it.EntityID = it.ID
				if company != "" {
					it.Summary = "线索待跟进 · " + company
				} else {
					it.Summary = "线索待跟进"
				}
				if dueAt.Valid {
					v := dueAt.Time
					it.DueAt = &v
					it.IsOverdue = v.Before(now)
				}
				items = append(items, it)
			}
		}
		lRows.Close()
	}

	// 3. Open Opportunities due today or overdue
	oppArgs := []any{endOfToday}
	oppOwnerFilter := ""
	if onlyOwnUserID != nil {
		oppOwnerFilter = " AND o.owner_id = $2"
		oppArgs = append(oppArgs, *onlyOwnUserID)
	}
	oRows, err := r.db.Query(`
		SELECT o.id, o.title, o.opp_no, o.next_followup_at, o.owner_id, COALESCE(u.username, ''), o.status
		FROM erp_crm_opportunities o
		LEFT JOIN users u ON u.id = o.owner_id
		WHERE o.status = 'open'
		  AND o.next_followup_at IS NOT NULL
		  AND o.next_followup_at <= $1`+oppOwnerFilter+`
		ORDER BY o.next_followup_at ASC
		LIMIT 50
	`, oppArgs...)
	if err == nil {
		for oRows.Next() {
			var it model.ERPCRMDueFollowupItem
			var oppNo string
			var dueAt sql.NullTime
			if err := oRows.Scan(&it.ID, &it.Title, &oppNo, &dueAt, &it.OwnerID, &it.OwnerName, &it.Status); err == nil {
				it.Kind = "opportunity"
				it.EntityType = "opportunity"
				it.EntityID = it.ID
				it.Summary = "商机待跟进 · " + oppNo
				if dueAt.Valid {
					v := dueAt.Time
					it.DueAt = &v
					it.IsOverdue = v.Before(now)
				}
				items = append(items, it)
			}
		}
		oRows.Close()
	}

	return items, nil
}

func (r *ERPCRMBuyingRepo) CreateActivityTx(ctx context.Context, tx *sql.Tx, a *model.ERPCRMActivity) (*model.ERPCRMActivity, error) {
	var completedAt any
	if a.Status == "done" {
		now := time.Now()
		a.CompletedAt = &now
		completedAt = now
	}
	err := r.execer(tx).QueryRowContext(ctx, `
		INSERT INTO erp_crm_activities (
			entity_type, entity_id, activity_type, channel, summary, outcome,
			next_followup_at, scheduled_at, completed_at, status, owner_id, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
		RETURNING id, created_at, updated_at
	`,
		a.EntityType, a.EntityID, a.ActivityType, a.Channel, a.Summary, a.Outcome,
		a.NextFollowupAt, a.ScheduledAt, completedAt, a.Status, a.OwnerID, a.CreatedBy,
	).Scan(&a.ID, &a.CreatedAt, &a.UpdatedAt)
	if err != nil {
		return nil, fmt.Errorf("create crm activity: %w", err)
	}

	// Auto-track first_response_at & followup timestamps on parent Lead or Opportunity!
	switch a.EntityType {
	case "lead":
		_, _ = r.execer(tx).ExecContext(ctx, `
			UPDATE erp_crm_leads
			SET last_followup_at = NOW(),
			    next_followup_at = COALESCE($2, next_followup_at),
			    first_response_at = COALESCE(first_response_at, NOW()),
			    first_response_seconds = COALESCE(first_response_seconds, GREATEST(0, EXTRACT(EPOCH FROM (NOW() - created_at))::BIGINT)),
			    status = CASE WHEN status = 'new' THEN 'contacted' ELSE status END,
			    updated_at = NOW()
			WHERE id = $1
		`, a.EntityID, a.NextFollowupAt)
	case "opportunity":
		_, _ = r.execer(tx).ExecContext(ctx, `
			UPDATE erp_crm_opportunities
			SET last_followup_at = NOW(),
			    next_followup_at = COALESCE($2, next_followup_at),
			    first_response_at = COALESCE(first_response_at, NOW()),
			    first_response_seconds = COALESCE(first_response_seconds, GREATEST(0, EXTRACT(EPOCH FROM (NOW() - created_at))::BIGINT)),
			    updated_at = NOW()
			WHERE id = $1
		`, a.EntityID, a.NextFollowupAt)
	}

	return a, nil
}

func (r *ERPCRMBuyingRepo) GetActivity(id int64) (*model.ERPCRMActivity, error) {
	var a model.ERPCRMActivity
	var nextF, schedAt, compAt sql.NullTime
	var createdBy sql.NullInt64
	err := r.db.QueryRow(`
		SELECT a.id, a.entity_type, a.entity_id, a.activity_type, a.channel, a.summary, a.outcome,
		       a.next_followup_at, a.scheduled_at, a.completed_at, a.status,
		       a.owner_id, COALESCE(u.username, ''), a.created_by, a.created_at, a.updated_at
		FROM erp_crm_activities a
		LEFT JOIN users u ON u.id = a.owner_id
		WHERE a.id = $1
	`, id).Scan(
		&a.ID, &a.EntityType, &a.EntityID, &a.ActivityType, &a.Channel, &a.Summary, &a.Outcome,
		&nextF, &schedAt, &compAt, &a.Status,
		&a.OwnerID, &a.OwnerName, &createdBy, &a.CreatedAt, &a.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	if nextF.Valid {
		v := nextF.Time
		a.NextFollowupAt = &v
	}
	if schedAt.Valid {
		v := schedAt.Time
		a.ScheduledAt = &v
	}
	if compAt.Valid {
		v := compAt.Time
		a.CompletedAt = &v
	}
	if createdBy.Valid {
		v := createdBy.Int64
		a.CreatedBy = &v
	}
	return &a, nil
}

func (r *ERPCRMBuyingRepo) UpdateActivity(id int64, status, summary, outcome string, nextFollowup *time.Time) (*model.ERPCRMActivity, error) {
	var completedAt any
	if status == "done" {
		completedAt = time.Now()
	}
	res, err := r.db.Exec(`
		UPDATE erp_crm_activities
		SET status = COALESCE(NULLIF($2, ''), status),
		    summary = COALESCE(NULLIF($3, ''), summary),
		    outcome = $4,
		    next_followup_at = COALESCE($5, next_followup_at),
		    completed_at = COALESCE($6::timestamptz, completed_at),
		    updated_at = NOW()
		WHERE id = $1
	`, id, status, summary, outcome, nextFollowup, completedAt)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	return r.GetActivity(id)
}

func (r *ERPCRMBuyingRepo) DeleteActivity(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_crm_activities WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// ============================================================================
// CRM: B2B Customer Credit Controls (Strictly Decoupled from Store Credit!)
// ============================================================================

func (r *ERPCRMBuyingRepo) loadAROutstandingByCustomer(customerID *int64) map[int64]float64 {
	res := make(map[int64]float64)
	if !r.tableExists("erp_ar_invoices") {
		return res
	}
	query := `
		SELECT customer_id, COALESCE(SUM(outstanding_amount), 0)
		FROM erp_ar_invoices
		WHERE status IN ('unpaid', 'partial', 'overdue') AND outstanding_amount > 0
	`
	args := make([]any, 0)
	if customerID != nil {
		query += ` AND customer_id = $1`
		args = append(args, *customerID)
	}
	query += ` GROUP BY customer_id`
	rows, err := r.db.Query(query, args...)
	if err != nil {
		return res
	}
	defer rows.Close()
	for rows.Next() {
		var cid int64
		var amt float64
		if scanErr := rows.Scan(&cid, &amt); scanErr == nil {
			res[cid] = amt
		}
	}
	return res
}

func crmBuyingComputeCreditMetrics(cc *model.ERPCRMCreditControl, arOutstanding float64) {
	cc.AROutstandingAmount = crmBuyingRoundMoney(arOutstanding)
	cc.OpenOrdersAmount = crmBuyingRoundMoney(cc.OpenOrdersAmount)
	cc.TotalExposure = crmBuyingRoundMoney(cc.AROutstandingAmount + cc.OpenOrdersAmount)
	if cc.CreditLimit > 0 {
		avail := cc.CreditLimit - cc.TotalExposure
		if avail < 0 {
			avail = 0
		}
		cc.AvailableCredit = crmBuyingRoundMoney(avail)
		cc.UtilizationPercent = crmBuyingRoundMoney(cc.TotalExposure / cc.CreditLimit * 100)
		cc.IsOverLimit = cc.TotalExposure > cc.CreditLimit
	} else {
		cc.AvailableCredit = 0
		cc.UtilizationPercent = 0
		cc.IsOverLimit = false
	}
}

func (r *ERPCRMBuyingRepo) ListCreditControls(onlyOwnUserID *int64, search string, onlyOnHold bool) ([]model.ERPCRMCreditControl, error) {
	where := []string{"c.deleted_at IS NULL"}
	args := make([]any, 0)
	idx := 1

	if onlyOwnUserID != nil {
		where = append(where, fmt.Sprintf("c.owner_id = $%d", idx))
		args = append(args, *onlyOwnUserID)
		idx++
	}
	if q := strings.TrimSpace(search); q != "" {
		where = append(where, fmt.Sprintf("CONCAT_WS(' ', c.customer_code, c.name, c.company_name) ILIKE '%%' || $%d || '%%'", idx))
		args = append(args, q)
		idx++
	}
	if onlyOnHold {
		where = append(where, "c.is_on_hold = TRUE")
	}

	rows, err := r.db.Query(`
		SELECT c.id, c.customer_code, c.name, c.company_name,
		       c.owner_id, COALESCE(u.username, ''),
		       COALESCE(c.credit_limit, 0), COALESCE(NULLIF(TRIM(c.credit_limit_currency), ''), 'USD'),
		       COALESCE(c.overdue_threshold, 0), COALESCE(c.is_on_hold, FALSE),
		       COALESCE(TO_CHAR(c.hold_release_date, 'YYYY-MM-DD'), ''),
		       COALESCE(c.payment_terms_days, 0), c.territory_id, COALESCE(t.name, ''),
		       COALESCE((
		           SELECT SUM(o.total_amount)
		           FROM trade_orders o
		           WHERE o.customer_id = c.id AND o.deleted_at IS NULL
		             AND o.stage NOT IN ('completed', 'cancelled')
		       ), 0)
		FROM trade_customers c
		LEFT JOIN users u ON u.id = c.owner_id
		LEFT JOIN erp_territories t ON t.id = c.territory_id
		WHERE `+strings.Join(where, " AND ")+`
		ORDER BY c.is_on_hold DESC, c.credit_limit DESC, c.updated_at DESC
		LIMIT 500
	`, args...)
	if err != nil {
		return nil, fmt.Errorf("list credit controls: %w", err)
	}
	defer rows.Close()

	arMap := r.loadAROutstandingByCustomer(nil)
	list := make([]model.ERPCRMCreditControl, 0)
	for rows.Next() {
		var cc model.ERPCRMCreditControl
		var terrID sql.NullInt64
		if err := rows.Scan(
			&cc.CustomerID, &cc.CustomerCode, &cc.CustomerName, &cc.CompanyName,
			&cc.OwnerID, &cc.OwnerName,
			&cc.CreditLimit, &cc.CreditLimitCurrency,
			&cc.OverdueThreshold, &cc.IsOnHold, &cc.HoldReleaseDate,
			&cc.PaymentTermsDays, &terrID, &cc.TerritoryName,
			&cc.OpenOrdersAmount,
		); err != nil {
			return nil, err
		}
		if terrID.Valid {
			v := terrID.Int64
			cc.TerritoryID = &v
		}
		crmBuyingComputeCreditMetrics(&cc, arMap[cc.CustomerID])
		list = append(list, cc)
	}
	return list, rows.Err()
}

func (r *ERPCRMBuyingRepo) GetCreditControl(customerID int64) (*model.ERPCRMCreditControl, error) {
	var cc model.ERPCRMCreditControl
	var terrID sql.NullInt64
	err := r.db.QueryRow(`
		SELECT c.id, c.customer_code, c.name, c.company_name,
		       c.owner_id, COALESCE(u.username, ''),
		       COALESCE(c.credit_limit, 0), COALESCE(NULLIF(TRIM(c.credit_limit_currency), ''), 'USD'),
		       COALESCE(c.overdue_threshold, 0), COALESCE(c.is_on_hold, FALSE),
		       COALESCE(TO_CHAR(c.hold_release_date, 'YYYY-MM-DD'), ''),
		       COALESCE(c.payment_terms_days, 0), c.territory_id, COALESCE(t.name, ''),
		       COALESCE((
		           SELECT SUM(o.total_amount)
		           FROM trade_orders o
		           WHERE o.customer_id = c.id AND o.deleted_at IS NULL
		             AND o.stage NOT IN ('completed', 'cancelled')
		       ), 0)
		FROM trade_customers c
		LEFT JOIN users u ON u.id = c.owner_id
		LEFT JOIN erp_territories t ON t.id = c.territory_id
		WHERE c.id = $1 AND c.deleted_at IS NULL
	`, customerID).Scan(
		&cc.CustomerID, &cc.CustomerCode, &cc.CustomerName, &cc.CompanyName,
		&cc.OwnerID, &cc.OwnerName,
		&cc.CreditLimit, &cc.CreditLimitCurrency,
		&cc.OverdueThreshold, &cc.IsOnHold, &cc.HoldReleaseDate,
		&cc.PaymentTermsDays, &terrID, &cc.TerritoryName,
		&cc.OpenOrdersAmount,
	)
	if err != nil {
		return nil, err
	}
	if terrID.Valid {
		v := terrID.Int64
		cc.TerritoryID = &v
	}
	arMap := r.loadAROutstandingByCustomer(&customerID)
	crmBuyingComputeCreditMetrics(&cc, arMap[customerID])
	return &cc, nil
}

func (r *ERPCRMBuyingRepo) UpdateCreditControl(customerID int64, req *model.ERPCRMCreditControlUpdate) (*model.ERPCRMCreditControl, error) {
	sets := []string{"updated_at = NOW()"}
	args := []any{customerID}
	idx := 2

	if req.CreditLimit != nil {
		sets = append(sets, fmt.Sprintf("credit_limit = $%d", idx))
		args = append(args, *req.CreditLimit)
		idx++
	}
	if req.CreditLimitCurrency != nil && strings.TrimSpace(*req.CreditLimitCurrency) != "" {
		sets = append(sets, fmt.Sprintf("credit_limit_currency = $%d", idx))
		args = append(args, strings.ToUpper(strings.TrimSpace(*req.CreditLimitCurrency)))
		idx++
	}
	if req.OverdueThreshold != nil {
		sets = append(sets, fmt.Sprintf("overdue_threshold = $%d", idx))
		args = append(args, *req.OverdueThreshold)
		idx++
	}
	if req.IsOnHold != nil {
		sets = append(sets, fmt.Sprintf("is_on_hold = $%d", idx))
		args = append(args, *req.IsOnHold)
		idx++
	}
	if req.HoldReleaseDate != nil {
		val := strings.TrimSpace(*req.HoldReleaseDate)
		if val == "" {
			sets = append(sets, "hold_release_date = NULL")
		} else {
			sets = append(sets, fmt.Sprintf("hold_release_date = $%d", idx))
			args = append(args, val)
			idx++
		}
	}
	if req.PaymentTermsDays != nil {
		sets = append(sets, fmt.Sprintf("payment_terms_days = $%d", idx))
		args = append(args, *req.PaymentTermsDays)
		idx++
	}
	if req.TerritoryID != nil {
		if *req.TerritoryID <= 0 {
			sets = append(sets, "territory_id = NULL")
		} else {
			sets = append(sets, fmt.Sprintf("territory_id = $%d", idx))
			args = append(args, *req.TerritoryID)
			idx++
		}
	}

	res, err := r.db.Exec(`UPDATE trade_customers SET `+strings.Join(sets, ", ")+` WHERE id = $1 AND deleted_at IS NULL`, args...)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	return r.GetCreditControl(customerID)
}

// ============================================================================
// Blanket Orders
// ============================================================================

func (r *ERPCRMBuyingRepo) ListBlanketOrders(orderType, status, search string, onlyOwnUserID *int64) ([]model.ERPBlanketOrder, error) {
	where := []string{"1=1"}
	args := make([]any, 0)
	idx := 1

	if orderType != "" {
		where = append(where, fmt.Sprintf("b.order_type = $%d", idx))
		args = append(args, orderType)
		idx++
	}
	if status != "" {
		where = append(where, fmt.Sprintf("b.status = $%d", idx))
		args = append(args, status)
		idx++
	}
	if q := strings.TrimSpace(search); q != "" {
		where = append(where, fmt.Sprintf("CONCAT_WS(' ', b.blanket_no, b.title, COALESCE(c.name,''), COALESCE(s.name,'')) ILIKE '%%' || $%d || '%%'", idx))
		args = append(args, q)
		idx++
	}
	if onlyOwnUserID != nil {
		where = append(where, fmt.Sprintf("b.owner_id = $%d", idx))
		args = append(args, *onlyOwnUserID)
		idx++
	}

	rows, err := r.db.Query(`
		SELECT b.id, b.blanket_no, b.order_type, b.customer_id, COALESCE(c.name, ''),
		       b.supplier_id, COALESCE(s.name, ''), b.title, b.currency,
		       TO_CHAR(b.from_date, 'YYYY-MM-DD'), TO_CHAR(b.to_date, 'YYYY-MM-DD'),
		       b.allowance_percent, b.total_qty, b.ordered_qty, b.total_amount,
		       b.status, b.terms, b.notes, b.owner_id, COALESCE(u.username, ''),
		       b.created_by, b.created_at, b.updated_at
		FROM erp_blanket_orders b
		LEFT JOIN trade_customers c ON c.id = b.customer_id
		LEFT JOIN trade_suppliers s ON s.id = b.supplier_id
		LEFT JOIN users u ON u.id = b.owner_id
		WHERE `+strings.Join(where, " AND ")+`
		ORDER BY b.updated_at DESC, b.id DESC
		LIMIT 200
	`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ERPBlanketOrder, 0)
	for rows.Next() {
		var bo model.ERPBlanketOrder
		var custID, suppID, createdBy sql.NullInt64
		if err := rows.Scan(
			&bo.ID, &bo.BlanketNo, &bo.OrderType, &custID, &bo.CustomerName,
			&suppID, &bo.SupplierName, &bo.Title, &bo.Currency,
			&bo.FromDate, &bo.ToDate, &bo.AllowancePercent, &bo.TotalQty, &bo.OrderedQty,
			&bo.TotalAmount, &bo.Status, &bo.Terms, &bo.Notes, &bo.OwnerID, &bo.OwnerName,
			&createdBy, &bo.CreatedAt, &bo.UpdatedAt,
		); err != nil {
			return nil, err
		}
		if custID.Valid {
			v := custID.Int64
			bo.CustomerID = &v
		}
		if suppID.Valid {
			v := suppID.Int64
			bo.SupplierID = &v
		}
		if createdBy.Valid {
			v := createdBy.Int64
			bo.CreatedBy = &v
		}
		if bo.TotalQty > 0 {
			bo.ExecutionPercent = crmBuyingRoundMoney(math.Min(100, bo.OrderedQty/bo.TotalQty*100))
		}
		list = append(list, bo)
	}
	return list, rows.Err()
}

func (r *ERPCRMBuyingRepo) GetBlanketOrder(id int64) (*model.ERPBlanketOrder, error) {
	var bo model.ERPBlanketOrder
	var custID, suppID, createdBy sql.NullInt64
	err := r.db.QueryRow(`
		SELECT b.id, b.blanket_no, b.order_type, b.customer_id, COALESCE(c.name, ''),
		       b.supplier_id, COALESCE(s.name, ''), b.title, b.currency,
		       TO_CHAR(b.from_date, 'YYYY-MM-DD'), TO_CHAR(b.to_date, 'YYYY-MM-DD'),
		       b.allowance_percent, b.total_qty, b.ordered_qty, b.total_amount,
		       b.status, b.terms, b.notes, b.owner_id, COALESCE(u.username, ''),
		       b.created_by, b.created_at, b.updated_at
		FROM erp_blanket_orders b
		LEFT JOIN trade_customers c ON c.id = b.customer_id
		LEFT JOIN trade_suppliers s ON s.id = b.supplier_id
		LEFT JOIN users u ON u.id = b.owner_id
		WHERE b.id = $1
	`, id).Scan(
		&bo.ID, &bo.BlanketNo, &bo.OrderType, &custID, &bo.CustomerName,
		&suppID, &bo.SupplierName, &bo.Title, &bo.Currency,
		&bo.FromDate, &bo.ToDate, &bo.AllowancePercent, &bo.TotalQty, &bo.OrderedQty,
		&bo.TotalAmount, &bo.Status, &bo.Terms, &bo.Notes, &bo.OwnerID, &bo.OwnerName,
		&createdBy, &bo.CreatedAt, &bo.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	if custID.Valid {
		v := custID.Int64
		bo.CustomerID = &v
	}
	if suppID.Valid {
		v := suppID.Int64
		bo.SupplierID = &v
	}
	if createdBy.Valid {
		v := createdBy.Int64
		bo.CreatedBy = &v
	}
	if bo.TotalQty > 0 {
		bo.ExecutionPercent = crmBuyingRoundMoney(math.Min(100, bo.OrderedQty/bo.TotalQty*100))
	}

	rows, err := r.db.Query(`
		SELECT id, blanket_order_id, line_no, item_id, sku, product_name, unit, qty, ordered_qty, rate, amount
		FROM erp_blanket_order_items WHERE blanket_order_id = $1 ORDER BY line_no ASC, id ASC
	`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	bo.Items = make([]model.ERPBlanketOrderItem, 0)
	for rows.Next() {
		var it model.ERPBlanketOrderItem
		var itemID sql.NullInt64
		if err := rows.Scan(&it.ID, &it.BlanketOrderID, &it.LineNo, &itemID, &it.SKU, &it.ProductName, &it.Unit, &it.Qty, &it.OrderedQty, &it.Rate, &it.Amount); err != nil {
			return nil, err
		}
		if itemID.Valid {
			v := itemID.Int64
			it.ItemID = &v
		}
		bo.Items = append(bo.Items, it)
	}
	return &bo, rows.Err()
}

func (r *ERPCRMBuyingRepo) CreateBlanketOrderTx(ctx context.Context, tx *sql.Tx, bo *model.ERPBlanketOrder, items []model.ERPBlanketOrderItem) (*model.ERPBlanketOrder, error) {
	err := r.execer(tx).QueryRowContext(ctx, `
		INSERT INTO erp_blanket_orders (
			blanket_no, order_type, customer_id, supplier_id, title, currency,
			from_date, to_date, allowance_percent, total_qty, ordered_qty, total_amount,
			status, terms, notes, owner_id, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,0,$11,$12,$13,$14,$15,$16)
		RETURNING id, created_at, updated_at
	`,
		bo.BlanketNo, bo.OrderType, bo.CustomerID, bo.SupplierID, bo.Title, bo.Currency,
		bo.FromDate, bo.ToDate, bo.AllowancePercent, bo.TotalQty, bo.TotalAmount,
		bo.Status, bo.Terms, bo.Notes, bo.OwnerID, bo.CreatedBy,
	).Scan(&bo.ID, &bo.CreatedAt, &bo.UpdatedAt)
	if err != nil {
		return nil, err
	}
	if err := r.replaceBlanketOrderItemsTx(ctx, tx, bo.ID, items); err != nil {
		return nil, err
	}
	bo.Items = items
	return bo, nil
}

func (r *ERPCRMBuyingRepo) replaceBlanketOrderItemsTx(ctx context.Context, tx *sql.Tx, boID int64, items []model.ERPBlanketOrderItem) error {
	if _, err := r.execer(tx).ExecContext(ctx, `DELETE FROM erp_blanket_order_items WHERE blanket_order_id = $1`, boID); err != nil {
		return err
	}
	for i := range items {
		it := &items[i]
		it.BlanketOrderID = boID
		it.LineNo = i + 1
		if err := r.execer(tx).QueryRowContext(ctx, `
			INSERT INTO erp_blanket_order_items (blanket_order_id, line_no, item_id, sku, product_name, unit, qty, ordered_qty, rate, amount)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id
		`, boID, it.LineNo, it.ItemID, it.SKU, it.ProductName, it.Unit, it.Qty, it.OrderedQty, it.Rate, it.Amount).Scan(&it.ID); err != nil {
			return err
		}
	}
	return nil
}

func (r *ERPCRMBuyingRepo) UpdateBlanketOrderTx(ctx context.Context, tx *sql.Tx, bo *model.ERPBlanketOrder, items []model.ERPBlanketOrderItem) error {
	res, err := r.execer(tx).ExecContext(ctx, `
		UPDATE erp_blanket_orders SET
			title = $2, customer_id = $3, supplier_id = $4, currency = $5,
			from_date = $6, to_date = $7, allowance_percent = $8, total_qty = $9,
			total_amount = $10, status = $11, terms = $12, notes = $13, updated_at = NOW()
		WHERE id = $1
	`,
		bo.ID, bo.Title, bo.CustomerID, bo.SupplierID, bo.Currency,
		bo.FromDate, bo.ToDate, bo.AllowancePercent, bo.TotalQty,
		bo.TotalAmount, bo.Status, bo.Terms, bo.Notes,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return r.replaceBlanketOrderItemsTx(ctx, tx, bo.ID, items)
}

func (r *ERPCRMBuyingRepo) DeleteBlanketOrder(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_blanket_orders WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// ============================================================================
// Sales Partners & Order Sales Team
// ============================================================================

func (r *ERPCRMBuyingRepo) ListSalesPartners(search, status string) ([]model.ERPSalesPartner, error) {
	where := []string{"1=1"}
	args := make([]any, 0)
	idx := 1
	if q := strings.TrimSpace(search); q != "" {
		where = append(where, fmt.Sprintf("CONCAT_WS(' ', p.partner_code, p.name, p.contact_name, p.email) ILIKE '%%' || $%d || '%%'", idx))
		args = append(args, q)
		idx++
	}
	if status != "" {
		where = append(where, fmt.Sprintf("p.status = $%d", idx))
		args = append(args, status)
		idx++
	}
	rows, err := r.db.Query(`
		SELECT p.id, p.partner_code, p.name, p.partner_type, p.contact_name, p.email, p.phone,
		       p.territory_id, COALESCE(t.name, ''), p.commission_rate, p.status, p.notes,
		       p.created_by, p.created_at, p.updated_at
		FROM erp_sales_partners p
		LEFT JOIN erp_territories t ON t.id = p.territory_id
		WHERE `+strings.Join(where, " AND ")+`
		ORDER BY p.updated_at DESC, p.id DESC
	`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := make([]model.ERPSalesPartner, 0)
	for rows.Next() {
		var p model.ERPSalesPartner
		var terrID, createdBy sql.NullInt64
		if err := rows.Scan(
			&p.ID, &p.PartnerCode, &p.Name, &p.PartnerType, &p.ContactName, &p.Email, &p.Phone,
			&terrID, &p.TerritoryName, &p.CommissionRate, &p.Status, &p.Notes,
			&createdBy, &p.CreatedAt, &p.UpdatedAt,
		); err != nil {
			return nil, err
		}
		if terrID.Valid {
			v := terrID.Int64
			p.TerritoryID = &v
		}
		if createdBy.Valid {
			v := createdBy.Int64
			p.CreatedBy = &v
		}
		list = append(list, p)
	}
	return list, rows.Err()
}

func (r *ERPCRMBuyingRepo) CreateSalesPartner(p *model.ERPSalesPartner) (*model.ERPSalesPartner, error) {
	err := r.db.QueryRow(`
		INSERT INTO erp_sales_partners (partner_code, name, partner_type, contact_name, email, phone, territory_id, commission_rate, status, notes, created_by)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
		RETURNING id, created_at, updated_at
	`, p.PartnerCode, p.Name, p.PartnerType, p.ContactName, p.Email, p.Phone, p.TerritoryID, p.CommissionRate, p.Status, p.Notes, p.CreatedBy).Scan(
		&p.ID, &p.CreatedAt, &p.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	return p, nil
}

func (r *ERPCRMBuyingRepo) UpdateSalesPartner(id int64, p *model.ERPSalesPartner) (*model.ERPSalesPartner, error) {
	err := r.db.QueryRow(`
		UPDATE erp_sales_partners SET
			partner_code = COALESCE(NULLIF($2, ''), partner_code),
			name = $3, partner_type = $4, contact_name = $5, email = $6, phone = $7,
			territory_id = $8, commission_rate = $9, status = $10, notes = $11, updated_at = NOW()
		WHERE id = $1
		RETURNING id, partner_code, created_at, updated_at
	`, id, p.PartnerCode, p.Name, p.PartnerType, p.ContactName, p.Email, p.Phone, p.TerritoryID, p.CommissionRate, p.Status, p.Notes).Scan(
		&p.ID, &p.PartnerCode, &p.CreatedAt, &p.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	return p, nil
}

func (r *ERPCRMBuyingRepo) DeleteSalesPartner(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_sales_partners WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPCRMBuyingRepo) ListOrderSalesTeam(orderID int64) ([]model.ERPOrderSalesTeamMember, error) {
	rows, err := r.db.Query(`
		SELECT t.id, t.order_id, t.sales_partner_id, COALESCE(sp.name, ''),
		       t.user_id, COALESCE(u.username, ''), t.allocated_percentage,
		       t.commission_rate, t.incentives, t.notes, t.created_at
		FROM erp_order_sales_team t
		LEFT JOIN erp_sales_partners sp ON sp.id = t.sales_partner_id
		LEFT JOIN users u ON u.id = t.user_id
		WHERE t.order_id = $1
		ORDER BY t.id ASC
	`, orderID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := make([]model.ERPOrderSalesTeamMember, 0)
	for rows.Next() {
		var m model.ERPOrderSalesTeamMember
		var spID, uID sql.NullInt64
		if err := rows.Scan(&m.ID, &m.OrderID, &spID, &m.SalesPartnerName, &uID, &m.Username, &m.AllocatedPercentage, &m.CommissionRate, &m.Incentives, &m.Notes, &m.CreatedAt); err != nil {
			return nil, err
		}
		if spID.Valid {
			v := spID.Int64
			m.SalesPartnerID = &v
		}
		if uID.Valid {
			v := uID.Int64
			m.UserID = &v
		}
		list = append(list, m)
	}
	return list, rows.Err()
}

func (r *ERPCRMBuyingRepo) ReplaceOrderSalesTeam(orderID int64, members []model.ERPOrderSalesTeamMember) ([]model.ERPOrderSalesTeamMember, error) {
	tx, err := r.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`DELETE FROM erp_order_sales_team WHERE order_id = $1`, orderID); err != nil {
		return nil, err
	}
	for _, m := range members {
		if _, err := tx.Exec(`
			INSERT INTO erp_order_sales_team (order_id, sales_partner_id, user_id, allocated_percentage, commission_rate, incentives, notes)
			VALUES ($1,$2,$3,$4,$5,$6,$7)
		`, orderID, m.SalesPartnerID, m.UserID, m.AllocatedPercentage, m.CommissionRate, m.Incentives, m.Notes); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return r.ListOrderSalesTeam(orderID)
}

// ============================================================================
// CRM: Dashboard & Search
// ============================================================================

func (r *ERPCRMBuyingRepo) GetCRMDashboard(onlyOwnUserID *int64) (*model.ERPCRMDashboard, error) {
	dash := &model.ERPCRMDashboard{
		FunnelStages: make([]model.ERPCRMFunnelStageStat, 0),
		LostReasons:  make([]model.ERPCRMLostReasonStat, 0),
	}

	leadArgs := make([]any, 0)
	leadScope := "1=1"
	if onlyOwnUserID != nil {
		leadScope = "(owner_id = $1 OR is_pool = TRUE)"
		leadArgs = append(leadArgs, *onlyOwnUserID)
	}
	var avgLeadResp sql.NullFloat64
	_ = r.db.QueryRow(`
		SELECT COUNT(*),
		       COUNT(*) FILTER (WHERE created_at >= date_trunc('month', NOW())),
		       COUNT(*) FILTER (WHERE is_pool = TRUE AND status <> 'converted'),
		       COUNT(*) FILTER (WHERE status = 'converted'),
		       AVG(first_response_seconds) FILTER (WHERE first_response_seconds IS NOT NULL)
		FROM erp_crm_leads
		WHERE `+leadScope, leadArgs...).Scan(
		&dash.TotalLeads, &dash.NewLeadsThisMonth, &dash.PoolLeadsCount, &dash.ConvertedLeadsCount, &avgLeadResp,
	)
	if dash.TotalLeads > 0 {
		dash.LeadConversionRate = crmBuyingRoundMoney(float64(dash.ConvertedLeadsCount) / float64(dash.TotalLeads) * 100)
	}

	oppArgs := make([]any, 0)
	oppScope := "1=1"
	if onlyOwnUserID != nil {
		oppScope = "o.owner_id = $1"
		oppArgs = append(oppArgs, *onlyOwnUserID)
	}
	var avgOppResp sql.NullFloat64
	_ = r.db.QueryRow(`
		SELECT COUNT(*) FILTER (WHERE o.status = 'open'),
		       COALESCE(SUM(o.expected_amount_cny) FILTER (WHERE o.status = 'open'), 0),
		       COALESCE(SUM(o.weighted_amount_cny) FILTER (WHERE o.status = 'open'), 0),
		       COUNT(*) FILTER (WHERE o.status = 'won' AND o.won_at >= date_trunc('month', NOW())),
		       COALESCE(SUM(o.expected_amount_cny) FILTER (WHERE o.status = 'won' AND o.won_at >= date_trunc('month', NOW())), 0),
		       COUNT(*) FILTER (WHERE o.status = 'lost' AND o.lost_at >= date_trunc('month', NOW())),
		       AVG(o.first_response_seconds) FILTER (WHERE o.first_response_seconds IS NOT NULL)
		FROM erp_crm_opportunities o
		WHERE `+oppScope, oppArgs...).Scan(
		&dash.OpenOpportunitiesCount, &dash.OpenPipelineAmountCNY, &dash.WeightedForecastCNY,
		&dash.WonCountThisMonth, &dash.WonAmountCNYThisMonth, &dash.LostCountThisMonth, &avgOppResp,
	)
	if closed := dash.WonCountThisMonth + dash.LostCountThisMonth; closed > 0 {
		dash.WinRate = crmBuyingRoundMoney(float64(dash.WonCountThisMonth) / float64(closed) * 100)
	}
	if avgLeadResp.Valid && avgOppResp.Valid {
		dash.AvgFirstResponseMinutes = crmBuyingRoundMoney(((avgLeadResp.Float64 + avgOppResp.Float64) / 2.0) / 60.0)
	} else if avgLeadResp.Valid {
		dash.AvgFirstResponseMinutes = crmBuyingRoundMoney(avgLeadResp.Float64 / 60.0)
	} else if avgOppResp.Valid {
		dash.AvgFirstResponseMinutes = crmBuyingRoundMoney(avgOppResp.Float64 / 60.0)
	}

	// Funnel stages breakdown
	funnelQuery := `
		SELECT s.id, s.code, s.name, s.color, s.default_probability,
		       COUNT(o.id),
		       COALESCE(SUM(o.expected_amount_cny), 0),
		       COALESCE(SUM(o.weighted_amount_cny), 0)
		FROM erp_crm_sales_stages s
		LEFT JOIN erp_crm_opportunities o ON o.stage_id = s.id`
	if onlyOwnUserID != nil {
		funnelQuery += ` AND o.owner_id = $1`
	}
	funnelQuery += ` WHERE s.enabled = TRUE GROUP BY s.id ORDER BY s.sort_order ASC, s.id ASC`
	fRows, err := r.db.Query(funnelQuery, oppArgs...)
	if err == nil {
		for fRows.Next() {
			var fs model.ERPCRMFunnelStageStat
			if scanErr := fRows.Scan(&fs.StageID, &fs.StageCode, &fs.StageName, &fs.Color, &fs.Probability, &fs.Count, &fs.ExpectedAmountCNY, &fs.WeightedAmountCNY); scanErr == nil {
				dash.FunnelStages = append(dash.FunnelStages, fs)
			}
		}
		fRows.Close()
	}

	// Top lost reasons
	lrRows, err := r.db.Query(`
		SELECT COALESCE(NULLIF(TRIM(o.lost_reason), ''), '未填写原因'), COUNT(*), COALESCE(SUM(o.expected_amount_cny), 0)
		FROM erp_crm_opportunities o
		WHERE o.status = 'lost' AND `+oppScope+`
		GROUP BY 1
		ORDER BY 2 DESC, 3 DESC
		LIMIT 10
	`, oppArgs...)
	if err == nil {
		for lrRows.Next() {
			var lr model.ERPCRMLostReasonStat
			if scanErr := lrRows.Scan(&lr.Reason, &lr.Count, &lr.AmountCNY); scanErr == nil {
				dash.LostReasons = append(dash.LostReasons, lr)
			}
		}
		lrRows.Close()
	}

	// Due today & overdue followups
	now := time.Now()
	endOfToday := time.Date(now.Year(), now.Month(), now.Day(), 23, 59, 59, 0, now.Location())
	dueItems, _ := r.ListDueTodayFollowups(onlyOwnUserID, endOfToday)
	dash.DueTodayCount = int64(len(dueItems))
	for _, it := range dueItems {
		if it.IsOverdue {
			dash.OverdueFollowupsCount++
		}
	}

	// On-hold customers count
	custArgs := make([]any, 0)
	custScope := "deleted_at IS NULL AND is_on_hold = TRUE"
	if onlyOwnUserID != nil {
		custScope += " AND owner_id = $1"
		custArgs = append(custArgs, *onlyOwnUserID)
	}
	_ = r.db.QueryRow(`SELECT COUNT(*) FROM trade_customers WHERE `+custScope, custArgs...).Scan(&dash.CreditOnHoldCount)

	return dash, nil
}

func (r *ERPCRMBuyingRepo) SearchCRM(query string, onlyOwnUserID *int64, limit int) ([]model.ERPSearchItem, []model.ERPSearchItem, error) {
	q := strings.TrimSpace(query)
	if q == "" {
		return nil, nil, nil
	}
	if limit <= 0 || limit > 20 {
		limit = 5
	}

	leadItems := make([]model.ERPSearchItem, 0)
	leadArgs := []any{q, limit}
	leadFilter := ""
	if onlyOwnUserID != nil {
		leadFilter = " AND (owner_id = $3 OR is_pool = TRUE)"
		leadArgs = append(leadArgs, *onlyOwnUserID)
	}
	lRows, err := r.db.Query(`
		SELECT id, lead_no, lead_name, company_name, status, is_pool
		FROM erp_crm_leads
		WHERE CONCAT_WS(' ', lead_no, lead_name, company_name, contact_name, email, phone) ILIKE '%' || $1 || '%'`+leadFilter+`
		ORDER BY updated_at DESC LIMIT $2
	`, leadArgs...)
	if err == nil {
		for lRows.Next() {
			var id int64
			var no, name, company, status string
			var isPool bool
			if err := lRows.Scan(&id, &no, &name, &company, &status, &isPool); err == nil {
				badge := status
				if isPool {
					badge = "公海池"
				}
				leadItems = append(leadItems, model.ERPSearchItem{
					ID:        fmt.Sprintf("%d", id),
					Doctype:   "crm_lead",
					Title:     fmt.Sprintf("%s · %s", no, name),
					Subtitle:  company,
					Badge:     badge,
					BadgeTone: "info",
					ModuleKey: model.ERPModuleCRM,
					Href:      fmt.Sprintf("/erp/crm?tab=leads&id=%d", id),
				})
			}
		}
		lRows.Close()
	}

	oppItems := make([]model.ERPSearchItem, 0)
	oppArgs := []any{q, limit}
	oppFilter := ""
	if onlyOwnUserID != nil {
		oppFilter = " AND o.owner_id = $3"
		oppArgs = append(oppArgs, *onlyOwnUserID)
	}
	oRows, err := r.db.Query(`
		SELECT o.id, o.opp_no, o.title, COALESCE(c.name, ''), s.name, o.status
		FROM erp_crm_opportunities o
		JOIN erp_crm_sales_stages s ON s.id = o.stage_id
		LEFT JOIN trade_customers c ON c.id = o.customer_id
		WHERE CONCAT_WS(' ', o.opp_no, o.title, COALESCE(c.name, '')) ILIKE '%' || $1 || '%'`+oppFilter+`
		ORDER BY o.updated_at DESC LIMIT $2
	`, oppArgs...)
	if err == nil {
		for oRows.Next() {
			var id int64
			var no, title, custName, stageName, status string
			if err := oRows.Scan(&id, &no, &title, &custName, &stageName, &status); err == nil {
				tone := "info"
				if status == "won" {
					tone = "success"
				} else if status == "lost" {
					tone = "danger"
				}
				oppItems = append(oppItems, model.ERPSearchItem{
					ID:        fmt.Sprintf("%d", id),
					Doctype:   "crm_opportunity",
					Title:     fmt.Sprintf("%s · %s", no, title),
					Subtitle:  custName,
					Badge:     stageName,
					BadgeTone: tone,
					ModuleKey: model.ERPModuleCRM,
					Href:      fmt.Sprintf("/erp/crm?tab=opportunities&id=%d", id),
				})
			}
		}
		oRows.Close()
	}

	return leadItems, oppItems, nil
}

// ============================================================================
// Buying: Suppliers Governance Lookup
// ============================================================================

func (r *ERPCRMBuyingRepo) ListSuppliersGovernance(search string) ([]model.ERPSupplierGovernance, error) {
	rows, err := r.db.Query(`
		SELECT id, supplier_code, name, company_name, contact_name, email, phone,
		       default_currency, COALESCE(supplier_group, ''), COALESCE(payment_terms_days, 0),
		       COALESCE(is_on_hold, FALSE), COALESCE(is_subcontractor, FALSE),
		       COALESCE(scorecard_grade, ''), COALESCE(scorecard_score, 0),
		       COALESCE(warn_po, FALSE), COALESCE(prevent_po, FALSE), status
		FROM trade_suppliers
		WHERE ($1 = '' OR CONCAT_WS(' ', supplier_code, name, company_name, contact_name, email, phone) ILIKE '%' || $1 || '%')
		ORDER BY prevent_po ASC, scorecard_score DESC, updated_at DESC
		LIMIT 500
	`, strings.TrimSpace(search))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := make([]model.ERPSupplierGovernance, 0)
	for rows.Next() {
		var s model.ERPSupplierGovernance
		if err := rows.Scan(
			&s.ID, &s.SupplierCode, &s.Name, &s.CompanyName, &s.ContactName, &s.Email, &s.Phone,
			&s.DefaultCurrency, &s.SupplierGroup, &s.PaymentTerms,
			&s.IsOnHold, &s.IsSubcontractor,
			&s.ScorecardGrade, &s.ScorecardScore,
			&s.WarnPO, &s.PreventPO, &s.Status,
		); err != nil {
			return nil, err
		}
		list = append(list, s)
	}
	return list, rows.Err()
}

func (r *ERPCRMBuyingRepo) GetSupplierGovernance(supplierID int64) (*model.ERPSupplierGovernance, error) {
	var s model.ERPSupplierGovernance
	err := r.db.QueryRow(`
		SELECT id, supplier_code, name, company_name, contact_name, email, phone,
		       default_currency, COALESCE(supplier_group, ''), COALESCE(payment_terms_days, 0),
		       COALESCE(is_on_hold, FALSE), COALESCE(is_subcontractor, FALSE),
		       COALESCE(scorecard_grade, ''), COALESCE(scorecard_score, 0),
		       COALESCE(warn_po, FALSE), COALESCE(prevent_po, FALSE), status
		FROM trade_suppliers
		WHERE id = $1
	`, supplierID).Scan(
		&s.ID, &s.SupplierCode, &s.Name, &s.CompanyName, &s.ContactName, &s.Email, &s.Phone,
		&s.DefaultCurrency, &s.SupplierGroup, &s.PaymentTerms,
		&s.IsOnHold, &s.IsSubcontractor,
		&s.ScorecardGrade, &s.ScorecardScore,
		&s.WarnPO, &s.PreventPO, &s.Status,
	)
	if err != nil {
		return nil, err
	}
	return &s, nil
}

// ============================================================================
// Buying: Material Requests
// ============================================================================

func (r *ERPCRMBuyingRepo) ListMaterialRequests(f model.ERPMaterialRequestFilter) ([]model.ERPMaterialRequest, int64, error) {
	where := []string{"1=1"}
	args := make([]any, 0)
	idx := 1

	if q := strings.TrimSpace(f.Search); q != "" {
		where = append(where, fmt.Sprintf("CONCAT_WS(' ', mr.mr_no, mr.notes, COALESCE(o.order_no,'')) ILIKE '%%' || $%d || '%%'", idx))
		args = append(args, q)
		idx++
	}
	if f.Purpose != "" {
		where = append(where, fmt.Sprintf("mr.purpose = $%d", idx))
		args = append(args, f.Purpose)
		idx++
	}
	if f.Status != "" {
		where = append(where, fmt.Sprintf("mr.status = $%d", idx))
		args = append(args, f.Status)
		idx++
	}
	if f.DocStatus != "" {
		where = append(where, fmt.Sprintf("mr.doc_status = $%d", idx))
		args = append(args, f.DocStatus)
		idx++
	}

	cond := strings.Join(where, " AND ")
	var total int64
	if err := r.db.QueryRow(`SELECT COUNT(*) FROM erp_material_requests mr LEFT JOIN trade_orders o ON o.id = mr.source_order_id WHERE `+cond, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	page, size := crmBuyingNormalizePaging(f.Page, f.Size)
	offset := (page - 1) * size
	query := fmt.Sprintf(`
		SELECT mr.id, mr.mr_no, mr.purpose, mr.doc_status, mr.status,
		       mr.target_warehouse_id, TO_CHAR(mr.required_date, 'YYYY-MM-DD'),
		       mr.auto_created_via_reorder, mr.source_order_id, COALESCE(o.order_no, ''),
		       mr.per_ordered, mr.per_received, mr.department_id, mr.notes,
		       COALESCE(mr.custom_fields, '{}'::jsonb), mr.created_by, COALESCE(u.username, ''),
		       mr.submitted_by, mr.submitted_at, mr.created_at, mr.updated_at
		FROM erp_material_requests mr
		LEFT JOIN trade_orders o ON o.id = mr.source_order_id
		LEFT JOIN users u ON u.id = mr.created_by
		WHERE %s
		ORDER BY mr.updated_at DESC, mr.id DESC
		LIMIT $%d OFFSET $%d
	`, cond, idx, idx+1)
	args = append(args, size, offset)

	rows, err := r.db.Query(query, args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	list := make([]model.ERPMaterialRequest, 0)
	for rows.Next() {
		mr, scanErr := scanMaterialRequest(rows)
		if scanErr != nil {
			return nil, 0, scanErr
		}
		list = append(list, *mr)
	}
	return list, total, rows.Err()
}

func scanMaterialRequest(scanner interface{ Scan(...any) error }) (*model.ERPMaterialRequest, error) {
	var mr model.ERPMaterialRequest
	var whID, srcOrderID, deptID, submittedBy sql.NullInt64
	var submittedAt sql.NullTime
	var customRaw []byte
	if err := scanner.Scan(
		&mr.ID, &mr.MRNo, &mr.Purpose, &mr.DocStatus, &mr.Status,
		&whID, &mr.RequiredDate,
		&mr.AutoCreatedViaReorder, &srcOrderID, &mr.SourceOrderNo,
		&mr.PerOrdered, &mr.PerReceived, &deptID, &mr.Notes,
		&customRaw, &mr.CreatedBy, &mr.CreatedByName,
		&submittedBy, &submittedAt, &mr.CreatedAt, &mr.UpdatedAt,
	); err != nil {
		return nil, err
	}
	if whID.Valid {
		v := whID.Int64
		mr.TargetWarehouseID = &v
	}
	if srcOrderID.Valid {
		v := srcOrderID.Int64
		mr.SourceOrderID = &v
	}
	if deptID.Valid {
		v := deptID.Int64
		mr.DepartmentID = &v
	}
	if submittedBy.Valid {
		v := submittedBy.Int64
		mr.SubmittedBy = &v
	}
	if submittedAt.Valid {
		v := submittedAt.Time
		mr.SubmittedAt = &v
	}
	mr.CustomFields = map[string]any{}
	if len(customRaw) > 0 {
		_ = json.Unmarshal(customRaw, &mr.CustomFields)
	}
	return &mr, nil
}

func (r *ERPCRMBuyingRepo) GetMaterialRequest(id int64) (*model.ERPMaterialRequest, error) {
	mr, err := scanMaterialRequest(r.db.QueryRow(`
		SELECT mr.id, mr.mr_no, mr.purpose, mr.doc_status, mr.status,
		       mr.target_warehouse_id, TO_CHAR(mr.required_date, 'YYYY-MM-DD'),
		       mr.auto_created_via_reorder, mr.source_order_id, COALESCE(o.order_no, ''),
		       mr.per_ordered, mr.per_received, mr.department_id, mr.notes,
		       COALESCE(mr.custom_fields, '{}'::jsonb), mr.created_by, COALESCE(u.username, ''),
		       mr.submitted_by, mr.submitted_at, mr.created_at, mr.updated_at
		FROM erp_material_requests mr
		LEFT JOIN trade_orders o ON o.id = mr.source_order_id
		LEFT JOIN users u ON u.id = mr.created_by
		WHERE mr.id = $1
	`, id))
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Query(`
		SELECT id, material_request_id, line_no, item_id, sku, product_name, specification,
		       qty, ordered_qty, received_qty, unit, warehouse_id,
		       COALESCE(TO_CHAR(required_date, 'YYYY-MM-DD'), ''),
		       trade_order_id, trade_order_item_id, notes
		FROM erp_material_request_items
		WHERE material_request_id = $1
		ORDER BY line_no ASC, id ASC
	`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	mr.Items = make([]model.ERPMaterialRequestItem, 0)
	for rows.Next() {
		var it model.ERPMaterialRequestItem
		var itemID, whID, toID, toItemID sql.NullInt64
		if err := rows.Scan(
			&it.ID, &it.MaterialRequestID, &it.LineNo, &itemID, &it.SKU, &it.ProductName, &it.Specification,
			&it.Qty, &it.OrderedQty, &it.ReceivedQty, &it.Unit, &whID,
			&it.RequiredDate, &toID, &toItemID, &it.Notes,
		); err != nil {
			return nil, err
		}
		if itemID.Valid {
			v := itemID.Int64
			it.ItemID = &v
		}
		if whID.Valid {
			v := whID.Int64
			it.WarehouseID = &v
		}
		if toID.Valid {
			v := toID.Int64
			it.TradeOrderID = &v
		}
		if toItemID.Valid {
			v := toItemID.Int64
			it.TradeOrderItemID = &v
		}
		mr.Items = append(mr.Items, it)
	}
	return mr, rows.Err()
}

func (r *ERPCRMBuyingRepo) CreateMaterialRequestTx(ctx context.Context, tx *sql.Tx, mr *model.ERPMaterialRequest, items []model.ERPMaterialRequestItem) (*model.ERPMaterialRequest, error) {
	customRaw, _ := json.Marshal(crmBuyingNonNilMap(mr.CustomFields))
	reqDate := strings.TrimSpace(mr.RequiredDate)
	if reqDate == "" {
		reqDate = time.Now().Format("2006-01-02")
	}
	err := r.execer(tx).QueryRowContext(ctx, `
		INSERT INTO erp_material_requests (
			mr_no, purpose, doc_status, status, target_warehouse_id, required_date,
			auto_created_via_reorder, source_order_id, department_id, notes, custom_fields, created_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
		RETURNING id, created_at, updated_at
	`,
		mr.MRNo, mr.Purpose, mr.DocStatus, mr.Status, mr.TargetWarehouseID, reqDate,
		mr.AutoCreatedViaReorder, mr.SourceOrderID, mr.DepartmentID, mr.Notes, customRaw, mr.CreatedBy,
	).Scan(&mr.ID, &mr.CreatedAt, &mr.UpdatedAt)
	if err != nil {
		return nil, err
	}
	if err := r.replaceMRItemsTx(ctx, tx, mr.ID, items); err != nil {
		return nil, err
	}
	mr.RequiredDate = reqDate
	mr.Items = items
	return mr, nil
}

func (r *ERPCRMBuyingRepo) replaceMRItemsTx(ctx context.Context, tx *sql.Tx, mrID int64, items []model.ERPMaterialRequestItem) error {
	if _, err := r.execer(tx).ExecContext(ctx, `DELETE FROM erp_material_request_items WHERE material_request_id = $1`, mrID); err != nil {
		return err
	}
	for i := range items {
		it := &items[i]
		it.MaterialRequestID = mrID
		it.LineNo = i + 1
		var reqDate any
		if strings.TrimSpace(it.RequiredDate) != "" {
			reqDate = strings.TrimSpace(it.RequiredDate)
		}
		if err := r.execer(tx).QueryRowContext(ctx, `
			INSERT INTO erp_material_request_items (
				material_request_id, line_no, item_id, sku, product_name, specification,
				qty, ordered_qty, received_qty, unit, warehouse_id, required_date,
				trade_order_id, trade_order_item_id, notes
			) VALUES ($1,$2,$3,$4,$5,$6,$7,0,0,$8,$9,$10,$11,$12,$13)
			RETURNING id
		`,
			mrID, it.LineNo, it.ItemID, it.SKU, it.ProductName, it.Specification,
			it.Qty, it.Unit, it.WarehouseID, reqDate, it.TradeOrderID, it.TradeOrderItemID, it.Notes,
		).Scan(&it.ID); err != nil {
			return err
		}
	}
	return nil
}

func (r *ERPCRMBuyingRepo) UpdateMaterialRequestTx(ctx context.Context, tx *sql.Tx, mr *model.ERPMaterialRequest, items []model.ERPMaterialRequestItem) error {
	customRaw, _ := json.Marshal(crmBuyingNonNilMap(mr.CustomFields))
	res, err := r.execer(tx).ExecContext(ctx, `
		UPDATE erp_material_requests SET
			purpose = $2, target_warehouse_id = $3, required_date = $4,
			source_order_id = $5, department_id = $6, notes = $7, custom_fields = $8, updated_at = NOW()
		WHERE id = $1 AND doc_status = 'draft'
	`, mr.ID, mr.Purpose, mr.TargetWarehouseID, mr.RequiredDate, mr.SourceOrderID, mr.DepartmentID, mr.Notes, customRaw)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return r.replaceMRItemsTx(ctx, tx, mr.ID, items)
}

func (r *ERPCRMBuyingRepo) DeleteMaterialRequest(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_material_requests WHERE id = $1 AND doc_status = 'draft'`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPCRMBuyingRepo) UpdateMaterialRequestStatusTx(ctx context.Context, tx *sql.Tx, id int64, docStatus, status string, submittedBy *int64) error {
	var submittedAt any
	if docStatus == "submitted" {
		submittedAt = time.Now()
	}
	res, err := r.execer(tx).ExecContext(ctx, `
		UPDATE erp_material_requests
		SET doc_status = $2,
		    status = $3,
		    submitted_by = COALESCE($4, submitted_by),
		    submitted_at = COALESCE($5::timestamptz, submitted_at),
		    updated_at = NOW()
		WHERE id = $1
	`, id, docStatus, status, submittedBy, submittedAt)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPCRMBuyingRepo) QueryLowStockReorderItems(warehouseID *int64) ([]model.ERPMaterialRequestItem, error) {
	if !r.tableExists("erp_stock_bins") || !r.tableExists("erp_items") {
		return nil, nil
	}
	args := make([]any, 0)
	whFilter := ""
	if warehouseID != nil && *warehouseID > 0 {
		whFilter = " AND b.warehouse_id = $1"
		args = append(args, *warehouseID)
	}
	rows, err := r.db.Query(`
		SELECT i.id, i.item_code, i.item_name, COALESCE(i.specification, ''),
		       COALESCE(NULLIF(TRIM(i.stock_uom), ''), '件'),
		       b.warehouse_id,
		       GREATEST(COALESCE(i.reorder_qty, 0), COALESCE(i.reorder_level, 0) - COALESCE(b.projected_qty, 0), 1) AS need_qty,
		       COALESCE(b.projected_qty, 0),
		       COALESCE(i.reorder_level, 0)
		FROM erp_stock_bins b
		JOIN erp_items i ON i.id = b.item_id
		LEFT JOIN erp_warehouses w ON w.id = b.warehouse_id
		WHERE i.status = 'active'
		  AND COALESCE(w.is_rejected_warehouse, FALSE) = FALSE
		  AND COALESCE(i.reorder_level, 0) > 0
		  AND COALESCE(b.projected_qty, 0) <= COALESCE(i.reorder_level, 0)`+whFilter+`
		ORDER BY (COALESCE(i.reorder_level, 0) - COALESCE(b.projected_qty, 0)) DESC, i.id ASC
		LIMIT 200
	`, args...)
	if err != nil {
		return nil, fmt.Errorf("query low stock bins: %w", err)
	}
	defer rows.Close()

	items := make([]model.ERPMaterialRequestItem, 0)
	for rows.Next() {
		var it model.ERPMaterialRequestItem
		var itemID, whID int64
		var projected, reorderLevel float64
		if err := rows.Scan(&itemID, &it.SKU, &it.ProductName, &it.Specification, &it.Unit, &whID, &it.Qty, &projected, &reorderLevel); err != nil {
			return nil, err
		}
		it.ItemID = &itemID
		it.WarehouseID = &whID
		it.Notes = fmt.Sprintf("低库存自动补货：当前预计可用 %.2f <= 补货点 %.2f", projected, reorderLevel)
		items = append(items, it)
	}
	return items, rows.Err()
}

func (r *ERPCRMBuyingRepo) SyncMRItemProgressTx(ctx context.Context, tx *sql.Tx, mrItemID int64, orderedDelta, receivedDelta float64) error {
	var mrID int64
	err := r.execer(tx).QueryRowContext(ctx, `
		UPDATE erp_material_request_items
		SET ordered_qty = GREATEST(0, ordered_qty + $2),
		    received_qty = GREATEST(0, received_qty + $3)
		WHERE id = $1
		RETURNING material_request_id
	`, mrItemID, orderedDelta, receivedDelta).Scan(&mrID)
	if err != nil {
		return err
	}

	var totalQty, totalOrdered, totalReceived float64
	if err := r.execer(tx).QueryRowContext(ctx, `
		SELECT COALESCE(SUM(qty), 0), COALESCE(SUM(ordered_qty), 0), COALESCE(SUM(received_qty), 0)
		FROM erp_material_request_items WHERE material_request_id = $1
	`, mrID).Scan(&totalQty, &totalOrdered, &totalReceived); err != nil {
		return err
	}
	perOrdered, perReceived := 0.0, 0.0
	if totalQty > 0 {
		perOrdered = crmBuyingRoundMoney(math.Min(100, totalOrdered/totalQty*100))
		perReceived = crmBuyingRoundMoney(math.Min(100, totalReceived/totalQty*100))
	}
	status := "pending"
	switch {
	case perReceived >= 100:
		status = "received"
	case perReceived > 0:
		status = "partially_received"
	case perOrdered >= 100:
		status = "ordered"
	case perOrdered > 0:
		status = "partially_ordered"
	}
	_, err = r.execer(tx).ExecContext(ctx, `
		UPDATE erp_material_requests
		SET per_ordered = $2, per_received = $3,
		    status = CASE WHEN doc_status = 'submitted' THEN $4 ELSE status END,
		    updated_at = NOW()
		WHERE id = $1
	`, mrID, perOrdered, perReceived, status)
	return err
}

// ============================================================================
// Buying: RFQs, Supplier Bids & Award
// ============================================================================

func (r *ERPCRMBuyingRepo) ListRFQs(f model.ERPRFQFilter) ([]model.ERPRFQ, int64, error) {
	where := []string{"1=1"}
	args := make([]any, 0)
	idx := 1

	if q := strings.TrimSpace(f.Search); q != "" {
		where = append(where, fmt.Sprintf("CONCAT_WS(' ', r.rfq_no, r.title, r.notes) ILIKE '%%' || $%d || '%%'", idx))
		args = append(args, q)
		idx++
	}
	if f.Status != "" {
		where = append(where, fmt.Sprintf("r.status = $%d", idx))
		args = append(args, f.Status)
		idx++
	}
	if f.DocStatus != "" {
		where = append(where, fmt.Sprintf("r.doc_status = $%d", idx))
		args = append(args, f.DocStatus)
		idx++
	}

	cond := strings.Join(where, " AND ")
	var total int64
	if err := r.db.QueryRow(`SELECT COUNT(*) FROM erp_rfqs r WHERE `+cond, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	page, size := crmBuyingNormalizePaging(f.Page, f.Size)
	offset := (page - 1) * size
	query := fmt.Sprintf(`
		SELECT r.id, r.rfq_no, r.title, r.doc_status, r.status,
		       r.material_request_id, r.source_order_id, r.currency,
		       COALESCE(TO_CHAR(r.deadline, 'YYYY-MM-DD'), ''),
		       r.message_for_supplier, r.notes, COALESCE(r.custom_fields, '{}'::jsonb),
		       r.created_by, COALESCE(u.username, ''),
		       r.submitted_at, r.awarded_at, r.created_at, r.updated_at,
		       (SELECT COUNT(*) FROM erp_rfq_suppliers rs WHERE rs.rfq_id = r.id),
		       (SELECT COUNT(*) FROM erp_rfq_suppliers rs WHERE rs.rfq_id = r.id AND rs.quote_status = 'received'),
		       (SELECT COUNT(*) FROM erp_rfq_items ri WHERE ri.rfq_id = r.id)
		FROM erp_rfqs r
		LEFT JOIN users u ON u.id = r.created_by
		WHERE %s
		ORDER BY r.updated_at DESC, r.id DESC
		LIMIT $%d OFFSET $%d
	`, cond, idx, idx+1)
	args = append(args, size, offset)

	rows, err := r.db.Query(query, args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	list := make([]model.ERPRFQ, 0)
	for rows.Next() {
		rfq, scanErr := scanRFQ(rows)
		if scanErr != nil {
			return nil, 0, scanErr
		}
		list = append(list, *rfq)
	}
	return list, total, rows.Err()
}

func scanRFQ(scanner interface{ Scan(...any) error }) (*model.ERPRFQ, error) {
	var r model.ERPRFQ
	var mrID, srcOrderID sql.NullInt64
	var submittedAt, awardedAt sql.NullTime
	var customRaw []byte
	if err := scanner.Scan(
		&r.ID, &r.RFQNo, &r.Title, &r.DocStatus, &r.Status,
		&mrID, &srcOrderID, &r.Currency, &r.Deadline,
		&r.MessageForSupplier, &r.Notes, &customRaw,
		&r.CreatedBy, &r.CreatedByName,
		&submittedAt, &awardedAt, &r.CreatedAt, &r.UpdatedAt,
		&r.SupplierCount, &r.RespondedCount, &r.ItemCount,
	); err != nil {
		return nil, err
	}
	if mrID.Valid {
		v := mrID.Int64
		r.MaterialRequestID = &v
	}
	if srcOrderID.Valid {
		v := srcOrderID.Int64
		r.SourceOrderID = &v
	}
	if submittedAt.Valid {
		v := submittedAt.Time
		r.SubmittedAt = &v
	}
	if awardedAt.Valid {
		v := awardedAt.Time
		r.AwardedAt = &v
	}
	r.CustomFields = map[string]any{}
	if len(customRaw) > 0 {
		_ = json.Unmarshal(customRaw, &r.CustomFields)
	}
	return &r, nil
}

func (r *ERPCRMBuyingRepo) GetRFQ(id int64) (*model.ERPRFQ, error) {
	rfq, err := scanRFQ(r.db.QueryRow(`
		SELECT r.id, r.rfq_no, r.title, r.doc_status, r.status,
		       r.material_request_id, r.source_order_id, r.currency,
		       COALESCE(TO_CHAR(r.deadline, 'YYYY-MM-DD'), ''),
		       r.message_for_supplier, r.notes, COALESCE(r.custom_fields, '{}'::jsonb),
		       r.created_by, COALESCE(u.username, ''),
		       r.submitted_at, r.awarded_at, r.created_at, r.updated_at,
		       (SELECT COUNT(*) FROM erp_rfq_suppliers rs WHERE rs.rfq_id = r.id),
		       (SELECT COUNT(*) FROM erp_rfq_suppliers rs WHERE rs.rfq_id = r.id AND rs.quote_status = 'received'),
		       (SELECT COUNT(*) FROM erp_rfq_items ri WHERE ri.rfq_id = r.id)
		FROM erp_rfqs r
		LEFT JOIN users u ON u.id = r.created_by
		WHERE r.id = $1
	`, id))
	if err != nil {
		return nil, err
	}

	// Items
	iRows, err := r.db.Query(`
		SELECT id, rfq_id, line_no, item_id, sku, product_name, specification,
		       qty, unit, COALESCE(TO_CHAR(required_date, 'YYYY-MM-DD'), ''),
		       warehouse_id, material_request_item_id, trade_order_id, trade_order_item_id, notes
		FROM erp_rfq_items WHERE rfq_id = $1 ORDER BY line_no ASC, id ASC
	`, id)
	if err != nil {
		return nil, err
	}
	rfq.Items = make([]model.ERPRFQItem, 0)
	for iRows.Next() {
		var it model.ERPRFQItem
		var itemID, whID, mrItemID, toID, toItemID sql.NullInt64
		if err := iRows.Scan(
			&it.ID, &it.RFQID, &it.LineNo, &itemID, &it.SKU, &it.ProductName, &it.Specification,
			&it.Qty, &it.Unit, &it.RequiredDate, &whID, &mrItemID, &toID, &toItemID, &it.Notes,
		); err != nil {
			iRows.Close()
			return nil, err
		}
		if itemID.Valid {
			v := itemID.Int64
			it.ItemID = &v
		}
		if whID.Valid {
			v := whID.Int64
			it.WarehouseID = &v
		}
		if mrItemID.Valid {
			v := mrItemID.Int64
			it.MaterialRequestItemID = &v
		}
		if toID.Valid {
			v := toID.Int64
			it.TradeOrderID = &v
		}
		if toItemID.Valid {
			v := toItemID.Int64
			it.TradeOrderItemID = &v
		}
		rfq.Items = append(rfq.Items, it)
	}
	iRows.Close()

	// Suppliers
	sRows, err := r.db.Query(`
		SELECT rs.id, rs.rfq_id, rs.supplier_id, s.supplier_code, s.name,
		       COALESCE(s.scorecard_grade, ''), COALESCE(s.warn_po, FALSE), COALESCE(s.prevent_po, FALSE),
		       COALESCE(NULLIF(TRIM(rs.contact_email), ''), s.email),
		       rs.email_sent, rs.sent_at, rs.quote_status, rs.responded_at, rs.notes
		FROM erp_rfq_suppliers rs
		JOIN trade_suppliers s ON s.id = rs.supplier_id
		WHERE rs.rfq_id = $1
		ORDER BY rs.id ASC
	`, id)
	if err != nil {
		return nil, err
	}
	rfq.Suppliers = make([]model.ERPRFQSupplier, 0)
	for sRows.Next() {
		var sp model.ERPRFQSupplier
		var sentAt, respAt sql.NullTime
		if err := sRows.Scan(
			&sp.ID, &sp.RFQID, &sp.SupplierID, &sp.SupplierCode, &sp.SupplierName,
			&sp.ScorecardGrade, &sp.WarnPO, &sp.PreventPO,
			&sp.ContactEmail, &sp.EmailSent, &sentAt, &sp.QuoteStatus, &respAt, &sp.Notes,
		); err != nil {
			sRows.Close()
			return nil, err
		}
		if sentAt.Valid {
			v := sentAt.Time
			sp.SentAt = &v
		}
		if respAt.Valid {
			v := respAt.Time
			sp.RespondedAt = &v
		}
		rfq.Suppliers = append(rfq.Suppliers, sp)
	}
	sRows.Close()

	// Quotes
	qRows, err := r.db.Query(`
		SELECT q.id, q.rfq_id, q.rfq_item_id, q.supplier_id, s.name, s.supplier_code,
		       COALESCE(s.scorecard_grade, ''), q.currency, q.unit_price, q.exchange_rate_cny,
		       q.unit_price_cny, q.moq, q.lead_time_days, COALESCE(TO_CHAR(q.valid_until, 'YYYY-MM-DD'), ''),
		       q.supplier_part_no, q.is_winner, q.awarded_po_id, q.synced_trade_quote_id,
		       q.notes, q.quoted_at, q.created_by, q.created_at, q.updated_at
		FROM erp_rfq_quotes q
		JOIN trade_suppliers s ON s.id = q.supplier_id
		WHERE q.rfq_id = $1
		ORDER BY q.rfq_item_id ASC, q.unit_price_cny ASC, q.id ASC
	`, id)
	if err != nil {
		return nil, err
	}
	rfq.Quotes = make([]model.ERPRFQQuote, 0)
	for qRows.Next() {
		var q model.ERPRFQQuote
		var poID, syncedID, createdBy sql.NullInt64
		if err := qRows.Scan(
			&q.ID, &q.RFQID, &q.RFQItemID, &q.SupplierID, &q.SupplierName, &q.SupplierCode,
			&q.ScorecardGrade, &q.Currency, &q.UnitPrice, &q.ExchangeRateCNY,
			&q.UnitPriceCNY, &q.MOQ, &q.LeadTimeDays, &q.ValidUntil,
			&q.SupplierPartNo, &q.IsWinner, &poID, &syncedID,
			&q.Notes, &q.QuotedAt, &createdBy, &q.CreatedAt, &q.UpdatedAt,
		); err != nil {
			qRows.Close()
			return nil, err
		}
		if poID.Valid {
			v := poID.Int64
			q.AwardedPOID = &v
		}
		if syncedID.Valid {
			v := syncedID.Int64
			q.SyncedTradeQuoteID = &v
		}
		if createdBy.Valid {
			v := createdBy.Int64
			q.CreatedBy = &v
		}
		rfq.Quotes = append(rfq.Quotes, q)
	}
	qRows.Close()

	return rfq, nil
}

func (r *ERPCRMBuyingRepo) CreateRFQTx(ctx context.Context, tx *sql.Tx, rfq *model.ERPRFQ, items []model.ERPRFQItem, supplierIDs []int64) (*model.ERPRFQ, error) {
	customRaw, _ := json.Marshal(crmBuyingNonNilMap(rfq.CustomFields))
	var deadline any
	if strings.TrimSpace(rfq.Deadline) != "" {
		deadline = strings.TrimSpace(rfq.Deadline)
	}
	err := r.execer(tx).QueryRowContext(ctx, `
		INSERT INTO erp_rfqs (
			rfq_no, title, doc_status, status, material_request_id, source_order_id,
			currency, deadline, message_for_supplier, notes, custom_fields, created_by
		) VALUES ($1,$2,'draft','draft',$3,$4,$5,$6,$7,$8,$9,$10)
		RETURNING id, created_at, updated_at
	`,
		rfq.RFQNo, rfq.Title, rfq.MaterialRequestID, rfq.SourceOrderID,
		rfq.Currency, deadline, rfq.MessageForSupplier, rfq.Notes, customRaw, rfq.CreatedBy,
	).Scan(&rfq.ID, &rfq.CreatedAt, &rfq.UpdatedAt)
	if err != nil {
		return nil, err
	}
	if err := r.replaceRFQItemsAndSuppliersTx(ctx, tx, rfq.ID, items, supplierIDs); err != nil {
		return nil, err
	}
	rfq.DocStatus = "draft"
	rfq.Status = "draft"
	return rfq, nil
}

func (r *ERPCRMBuyingRepo) replaceRFQItemsAndSuppliersTx(ctx context.Context, tx *sql.Tx, rfqID int64, items []model.ERPRFQItem, supplierIDs []int64) error {
	if _, err := r.execer(tx).ExecContext(ctx, `DELETE FROM erp_rfq_items WHERE rfq_id = $1`, rfqID); err != nil {
		return err
	}
	if _, err := r.execer(tx).ExecContext(ctx, `DELETE FROM erp_rfq_suppliers WHERE rfq_id = $1`, rfqID); err != nil {
		return err
	}
	for i := range items {
		it := &items[i]
		it.RFQID = rfqID
		it.LineNo = i + 1
		var reqDate any
		if strings.TrimSpace(it.RequiredDate) != "" {
			reqDate = strings.TrimSpace(it.RequiredDate)
		}
		if err := r.execer(tx).QueryRowContext(ctx, `
			INSERT INTO erp_rfq_items (
				rfq_id, line_no, item_id, sku, product_name, specification,
				qty, unit, required_date, warehouse_id, material_request_item_id,
				trade_order_id, trade_order_item_id, notes
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
			RETURNING id
		`,
			rfqID, it.LineNo, it.ItemID, it.SKU, it.ProductName, it.Specification,
			it.Qty, it.Unit, reqDate, it.WarehouseID, it.MaterialRequestItemID,
			it.TradeOrderID, it.TradeOrderItemID, it.Notes,
		).Scan(&it.ID); err != nil {
			return err
		}
	}
	seen := make(map[int64]bool, len(supplierIDs))
	for _, sid := range supplierIDs {
		if sid <= 0 || seen[sid] {
			continue
		}
		seen[sid] = true
		if _, err := r.execer(tx).ExecContext(ctx, `
			INSERT INTO erp_rfq_suppliers (rfq_id, supplier_id, contact_email, quote_status)
			SELECT $1, s.id, COALESCE(s.email, ''), 'pending'
			FROM trade_suppliers s WHERE s.id = $2
			ON CONFLICT (rfq_id, supplier_id) DO NOTHING
		`, rfqID, sid); err != nil {
			return err
		}
	}
	return nil
}

func (r *ERPCRMBuyingRepo) UpdateRFQTx(ctx context.Context, tx *sql.Tx, rfq *model.ERPRFQ, items []model.ERPRFQItem, supplierIDs []int64) error {
	customRaw, _ := json.Marshal(crmBuyingNonNilMap(rfq.CustomFields))
	var deadline any
	if strings.TrimSpace(rfq.Deadline) != "" {
		deadline = strings.TrimSpace(rfq.Deadline)
	}
	res, err := r.execer(tx).ExecContext(ctx, `
		UPDATE erp_rfqs SET
			title = $2, material_request_id = $3, source_order_id = $4,
			currency = $5, deadline = $6, message_for_supplier = $7,
			notes = $8, custom_fields = $9, updated_at = NOW()
		WHERE id = $1 AND doc_status = 'draft'
	`, rfq.ID, rfq.Title, rfq.MaterialRequestID, rfq.SourceOrderID, rfq.Currency, deadline, rfq.MessageForSupplier, rfq.Notes, customRaw)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return r.replaceRFQItemsAndSuppliersTx(ctx, tx, rfq.ID, items, supplierIDs)
}

func (r *ERPCRMBuyingRepo) DeleteRFQ(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_rfqs WHERE id = $1 AND doc_status = 'draft'`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPCRMBuyingRepo) SubmitRFQTx(ctx context.Context, tx *sql.Tx, id int64) error {
	res, err := r.execer(tx).ExecContext(ctx, `
		UPDATE erp_rfqs
		SET doc_status = 'submitted', status = 'open', submitted_at = NOW(), updated_at = NOW()
		WHERE id = $1 AND doc_status = 'draft'
	`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	_, _ = r.execer(tx).ExecContext(ctx, `
		UPDATE erp_rfq_suppliers SET email_sent = TRUE, sent_at = COALESCE(sent_at, NOW()) WHERE rfq_id = $1
	`, id)
	return nil
}

func (r *ERPCRMBuyingRepo) UpsertRFQQuotesTx(ctx context.Context, tx *sql.Tx, rfqID int64, quotes []model.ERPRFQQuote) error {
	for i := range quotes {
		q := &quotes[i]
		var validUntil any
		if strings.TrimSpace(q.ValidUntil) != "" {
			validUntil = strings.TrimSpace(q.ValidUntil)
		}
		// Ensure supplier is registered on the RFQ
		_, _ = r.execer(tx).ExecContext(ctx, `
			INSERT INTO erp_rfq_suppliers (rfq_id, supplier_id, contact_email, quote_status, responded_at)
			SELECT $1, s.id, COALESCE(s.email, ''), 'received', NOW()
			FROM trade_suppliers s WHERE s.id = $2
			ON CONFLICT (rfq_id, supplier_id) DO UPDATE SET
				quote_status = 'received',
				responded_at = COALESCE(erp_rfq_suppliers.responded_at, NOW())
		`, rfqID, q.SupplierID)

		if err := r.execer(tx).QueryRowContext(ctx, `
			INSERT INTO erp_rfq_quotes (
				rfq_id, rfq_item_id, supplier_id, currency, unit_price, exchange_rate_cny,
				unit_price_cny, moq, lead_time_days, valid_until, supplier_part_no,
				notes, quoted_at, created_by
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NOW(),$13)
			ON CONFLICT (rfq_id, rfq_item_id, supplier_id) DO UPDATE SET
				currency = EXCLUDED.currency,
				unit_price = EXCLUDED.unit_price,
				exchange_rate_cny = EXCLUDED.exchange_rate_cny,
				unit_price_cny = EXCLUDED.unit_price_cny,
				moq = EXCLUDED.moq,
				lead_time_days = EXCLUDED.lead_time_days,
				valid_until = EXCLUDED.valid_until,
				supplier_part_no = EXCLUDED.supplier_part_no,
				notes = EXCLUDED.notes,
				quoted_at = NOW(),
				updated_at = NOW()
			RETURNING id, quoted_at, created_at, updated_at
		`,
			rfqID, q.RFQItemID, q.SupplierID, q.Currency, q.UnitPrice, q.ExchangeRateCNY,
			q.UnitPriceCNY, q.MOQ, q.LeadTimeDays, validUntil, q.SupplierPartNo,
			q.Notes, q.CreatedBy,
		).Scan(&q.ID, &q.QuotedAt, &q.CreatedAt, &q.UpdatedAt); err != nil {
			return fmt.Errorf("upsert rfq quote: %w", err)
		}
	}

	_, err := r.execer(tx).ExecContext(ctx, `
		UPDATE erp_rfqs
		SET status = CASE WHEN status IN ('draft', 'open') THEN 'quoted' ELSE status END,
		    updated_at = NOW()
		WHERE id = $1
	`, rfqID)
	return err
}

func (r *ERPCRMBuyingRepo) MarkRFQAwardedTx(ctx context.Context, tx *sql.Tx, rfqID int64, winningQuoteIDs []int64, quoteToPO map[int64]int64, quoteToTradeQuote map[int64]int64) error {
	if _, err := r.execer(tx).ExecContext(ctx, `UPDATE erp_rfq_quotes SET is_winner = FALSE WHERE rfq_id = $1`, rfqID); err != nil {
		return err
	}
	for _, qid := range winningQuoteIDs {
		var poID, tqID any
		if v, ok := quoteToPO[qid]; ok && v > 0 {
			poID = v
		}
		if v, ok := quoteToTradeQuote[qid]; ok && v > 0 {
			tqID = v
		}
		if _, err := r.execer(tx).ExecContext(ctx, `
			UPDATE erp_rfq_quotes
			SET is_winner = TRUE,
			    awarded_po_id = COALESCE($2, awarded_po_id),
			    synced_trade_quote_id = COALESCE($3, synced_trade_quote_id),
			    updated_at = NOW()
			WHERE id = $1 AND rfq_id = $4
		`, qid, poID, tqID, rfqID); err != nil {
			return err
		}
	}
	_, err := r.execer(tx).ExecContext(ctx, `
		UPDATE erp_rfqs SET status = 'awarded', awarded_at = NOW(), updated_at = NOW() WHERE id = $1
	`, rfqID)
	return err
}

func (r *ERPCRMBuyingRepo) InsertTradeSupplierQuoteFromRFQTx(
	ctx context.Context, tx *sql.Tx,
	tradeOrderID, tradeOrderItemID, supplierID int64,
	currency string, unitPrice, moq float64, leadTimeDays int, validUntil, notes string, actorID int64,
) (int64, error) {
	var lockedOrderID int64
	if err := r.execer(tx).QueryRowContext(ctx, `SELECT id FROM trade_orders WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, tradeOrderID).Scan(&lockedOrderID); err != nil {
		return 0, err
	}
	var nextIdx int
	if err := r.execer(tx).QueryRowContext(ctx, `SELECT COALESCE(MAX(sheet_row_index) + 1, 0) FROM trade_supplier_quotes WHERE order_id = $1`, tradeOrderID).Scan(&nextIdx); err != nil {
		return 0, err
	}
	var vu any
	if strings.TrimSpace(validUntil) != "" {
		vu = strings.TrimSpace(validUntil)
	}
	var quoteID int64
	err := r.execer(tx).QueryRowContext(ctx, `
		INSERT INTO trade_supplier_quotes (
			order_id, order_item_id, supplier_id, sheet_row_index,
			currency, unit_price, moq, lead_time_days, valid_until,
			is_selected, notes, created_by, created_at, updated_at
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,TRUE,$10,$11,NOW(),NOW())
		RETURNING id
	`, tradeOrderID, tradeOrderItemID, supplierID, nextIdx, currency, unitPrice, moq, leadTimeDays, vu, notes, actorID).Scan(&quoteID)
	if err != nil {
		return 0, fmt.Errorf("sync trade_supplier_quotes: %w", err)
	}
	return quoteID, nil
}

// ============================================================================
// Buying: Purchase Orders & Trade Consolidation & Receiving
// ============================================================================

type ConsolidatableTradeItem struct {
	OrderID          int64
	OrderNo          string
	OrderItemID      int64
	SKU              string
	ProductName      string
	Specification    string
	EffectiveQty     float64
	Unit             string
	PurchasePrice    float64
	PurchaseCurrency string
	ItemID           *int64
	WarehouseID      *int64
	WorkflowData     map[string]any
}

type POReceiveLineUpdate struct {
	POItemID              int64
	AcceptedQty           float64
	RejectedQty           float64
	ItemID                *int64
	WarehouseID           *int64
	UnitPriceCNY          float64
	TradeOrderItemID      *int64
	MaterialRequestItemID *int64
	BatchNo               string
	Notes                 string
}

func (r *ERPCRMBuyingRepo) ListPurchaseOrders(f model.ERPPurchaseOrderFilter) ([]model.ERPPurchaseOrder, int64, error) {
	where := []string{"1=1"}
	args := make([]any, 0)
	idx := 1

	if q := strings.TrimSpace(f.Search); q != "" {
		where = append(where, fmt.Sprintf("CONCAT_WS(' ', po.po_no, s.name, s.supplier_code, po.notes) ILIKE '%%' || $%d || '%%'", idx))
		args = append(args, q)
		idx++
	}
	if f.SupplierID != nil {
		where = append(where, fmt.Sprintf("po.supplier_id = $%d", idx))
		args = append(args, *f.SupplierID)
		idx++
	}
	if f.Status != "" {
		where = append(where, fmt.Sprintf("po.status = $%d", idx))
		args = append(args, f.Status)
		idx++
	}
	if f.DocStatus != "" {
		where = append(where, fmt.Sprintf("po.doc_status = $%d", idx))
		args = append(args, f.DocStatus)
		idx++
	}

	cond := strings.Join(where, " AND ")
	var total int64
	if err := r.db.QueryRow(`SELECT COUNT(*) FROM erp_purchase_orders po JOIN trade_suppliers s ON s.id = po.supplier_id WHERE `+cond, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	page, size := crmBuyingNormalizePaging(f.Page, f.Size)
	offset := (page - 1) * size
	query := fmt.Sprintf(`
		SELECT po.id, po.po_no, po.supplier_id, s.supplier_code, s.name, COALESCE(s.scorecard_grade, ''),
		       po.doc_status, po.status, TO_CHAR(po.order_date, 'YYYY-MM-DD'),
		       COALESCE(TO_CHAR(po.expected_date, 'YYYY-MM-DD'), ''),
		       po.currency, po.exchange_rate_cny, po.subtotal_amount, po.tax_rate,
		       po.tax_amount, po.total_amount, po.total_amount_cny, po.payment_terms,
		       po.is_drop_ship, po.is_subcontracted, po.target_warehouse_id,
		       po.per_received, po.per_billed, po.blanket_order_id, po.rfq_id,
		       po.scorecard_warning, po.notes, COALESCE(po.custom_fields, '{}'::jsonb),
		       po.created_by, COALESCE(u.username, ''), po.submitted_by, po.submitted_at,
		       po.created_at, po.updated_at,
		       (SELECT COUNT(*) FROM erp_purchase_order_items pi WHERE pi.purchase_order_id = po.id)
		FROM erp_purchase_orders po
		JOIN trade_suppliers s ON s.id = po.supplier_id
		LEFT JOIN users u ON u.id = po.created_by
		WHERE %s
		ORDER BY po.updated_at DESC, po.id DESC
		LIMIT $%d OFFSET $%d
	`, cond, idx, idx+1)
	args = append(args, size, offset)

	rows, err := r.db.Query(query, args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	list := make([]model.ERPPurchaseOrder, 0)
	for rows.Next() {
		po, scanErr := scanPurchaseOrder(rows)
		if scanErr != nil {
			return nil, 0, scanErr
		}
		list = append(list, *po)
	}
	return list, total, rows.Err()
}

func scanPurchaseOrder(scanner interface{ Scan(...any) error }) (*model.ERPPurchaseOrder, error) {
	var po model.ERPPurchaseOrder
	var whID, boID, rfqID, submittedBy sql.NullInt64
	var submittedAt sql.NullTime
	var customRaw []byte
	if err := scanner.Scan(
		&po.ID, &po.PONo, &po.SupplierID, &po.SupplierCode, &po.SupplierName, &po.ScorecardGrade,
		&po.DocStatus, &po.Status, &po.OrderDate, &po.ExpectedDate,
		&po.Currency, &po.ExchangeRateCNY, &po.SubtotalAmount, &po.TaxRate,
		&po.TaxAmount, &po.TotalAmount, &po.TotalAmountCNY, &po.PaymentTerms,
		&po.IsDropShip, &po.IsSubcontracted, &whID,
		&po.PerReceived, &po.PerBilled, &boID, &rfqID,
		&po.ScorecardWarning, &po.Notes, &customRaw,
		&po.CreatedBy, &po.CreatedByName, &submittedBy, &submittedAt,
		&po.CreatedAt, &po.UpdatedAt, &po.ItemCount,
	); err != nil {
		return nil, err
	}
	if whID.Valid {
		v := whID.Int64
		po.TargetWarehouseID = &v
	}
	if boID.Valid {
		v := boID.Int64
		po.BlanketOrderID = &v
	}
	if rfqID.Valid {
		v := rfqID.Int64
		po.RFQID = &v
	}
	if submittedBy.Valid {
		v := submittedBy.Int64
		po.SubmittedBy = &v
	}
	if submittedAt.Valid {
		v := submittedAt.Time
		po.SubmittedAt = &v
	}
	po.CustomFields = map[string]any{}
	if len(customRaw) > 0 {
		_ = json.Unmarshal(customRaw, &po.CustomFields)
	}
	return &po, nil
}

func (r *ERPCRMBuyingRepo) GetPurchaseOrder(id int64) (*model.ERPPurchaseOrder, error) {
	po, err := scanPurchaseOrder(r.db.QueryRow(`
		SELECT po.id, po.po_no, po.supplier_id, s.supplier_code, s.name, COALESCE(s.scorecard_grade, ''),
		       po.doc_status, po.status, TO_CHAR(po.order_date, 'YYYY-MM-DD'),
		       COALESCE(TO_CHAR(po.expected_date, 'YYYY-MM-DD'), ''),
		       po.currency, po.exchange_rate_cny, po.subtotal_amount, po.tax_rate,
		       po.tax_amount, po.total_amount, po.total_amount_cny, po.payment_terms,
		       po.is_drop_ship, po.is_subcontracted, po.target_warehouse_id,
		       po.per_received, po.per_billed, po.blanket_order_id, po.rfq_id,
		       po.scorecard_warning, po.notes, COALESCE(po.custom_fields, '{}'::jsonb),
		       po.created_by, COALESCE(u.username, ''), po.submitted_by, po.submitted_at,
		       po.created_at, po.updated_at,
		       (SELECT COUNT(*) FROM erp_purchase_order_items pi WHERE pi.purchase_order_id = po.id)
		FROM erp_purchase_orders po
		JOIN trade_suppliers s ON s.id = po.supplier_id
		LEFT JOIN users u ON u.id = po.created_by
		WHERE po.id = $1
	`, id))
	if err != nil {
		return nil, err
	}

	rows, err := r.db.Query(`
		SELECT pi.id, pi.purchase_order_id, pi.line_no, pi.item_id, pi.sku, pi.product_name,
		       pi.specification, pi.qty, pi.received_qty, pi.accepted_qty, pi.rejected_qty,
		       pi.billed_qty, pi.unit, pi.unit_price, pi.amount, pi.amount_cny,
		       COALESCE(TO_CHAR(pi.expected_date, 'YYYY-MM-DD'), ''), pi.last_received_at,
		       pi.warehouse_id, pi.trade_order_id, COALESCE(o.order_no, ''), pi.trade_order_item_id,
		       pi.material_request_item_id, pi.rfq_quote_id, pi.notes
		FROM erp_purchase_order_items pi
		LEFT JOIN trade_orders o ON o.id = pi.trade_order_id
		WHERE pi.purchase_order_id = $1
		ORDER BY pi.line_no ASC, pi.id ASC
	`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	po.Items = make([]model.ERPPurchaseOrderItem, 0)
	for rows.Next() {
		var it model.ERPPurchaseOrderItem
		var itemID, whID, toID, toItemID, mrItemID, rfqQuoteID sql.NullInt64
		var lastRecv sql.NullTime
		if err := rows.Scan(
			&it.ID, &it.PurchaseOrderID, &it.LineNo, &itemID, &it.SKU, &it.ProductName,
			&it.Specification, &it.Qty, &it.ReceivedQty, &it.AcceptedQty, &it.RejectedQty,
			&it.BilledQty, &it.Unit, &it.UnitPrice, &it.Amount, &it.AmountCNY,
			&it.ExpectedDate, &lastRecv, &whID, &toID, &it.TradeOrderNo, &toItemID,
			&mrItemID, &rfqQuoteID, &it.Notes,
		); err != nil {
			return nil, err
		}
		if itemID.Valid {
			v := itemID.Int64
			it.ItemID = &v
		}
		if lastRecv.Valid {
			v := lastRecv.Time
			it.LastReceivedAt = &v
		}
		if whID.Valid {
			v := whID.Int64
			it.WarehouseID = &v
		}
		if toID.Valid {
			v := toID.Int64
			it.TradeOrderID = &v
		}
		if toItemID.Valid {
			v := toItemID.Int64
			it.TradeOrderItemID = &v
		}
		if mrItemID.Valid {
			v := mrItemID.Int64
			it.MaterialRequestItemID = &v
		}
		if rfqQuoteID.Valid {
			v := rfqQuoteID.Int64
			it.RFQQuoteID = &v
		}
		po.Items = append(po.Items, it)
	}
	return po, rows.Err()
}

func (r *ERPCRMBuyingRepo) CreatePurchaseOrderTx(ctx context.Context, tx *sql.Tx, po *model.ERPPurchaseOrder, items []model.ERPPurchaseOrderItem) (*model.ERPPurchaseOrder, error) {
	customRaw, _ := json.Marshal(crmBuyingNonNilMap(po.CustomFields))
	orderDate := strings.TrimSpace(po.OrderDate)
	if orderDate == "" {
		orderDate = time.Now().Format("2006-01-02")
	}
	var expDate any
	if strings.TrimSpace(po.ExpectedDate) != "" {
		expDate = strings.TrimSpace(po.ExpectedDate)
	}
	err := r.execer(tx).QueryRowContext(ctx, `
		INSERT INTO erp_purchase_orders (
			po_no, supplier_id, doc_status, status, order_date, expected_date,
			currency, exchange_rate_cny, subtotal_amount, tax_rate, tax_amount,
			total_amount, total_amount_cny, payment_terms, is_drop_ship, is_subcontracted,
			target_warehouse_id, blanket_order_id, rfq_id, scorecard_warning, notes,
			custom_fields, created_by
		) VALUES (
			$1,$2,$3,$4,$5,$6,
			$7,$8,$9,$10,$11,
			$12,$13,$14,$15,$16,
			$17,$18,$19,$20,$21,
			$22,$23
		)
		RETURNING id, created_at, updated_at
	`,
		po.PONo, po.SupplierID, po.DocStatus, po.Status, orderDate, expDate,
		po.Currency, po.ExchangeRateCNY, po.SubtotalAmount, po.TaxRate, po.TaxAmount,
		po.TotalAmount, po.TotalAmountCNY, po.PaymentTerms, po.IsDropShip, po.IsSubcontracted,
		po.TargetWarehouseID, po.BlanketOrderID, po.RFQID, po.ScorecardWarning, po.Notes,
		customRaw, po.CreatedBy,
	).Scan(&po.ID, &po.CreatedAt, &po.UpdatedAt)
	if err != nil {
		return nil, fmt.Errorf("create purchase order: %w", err)
	}
	if err := r.replacePOItemsTx(ctx, tx, po.ID, items); err != nil {
		return nil, err
	}
	po.OrderDate = orderDate
	po.Items = items
	return po, nil
}

func (r *ERPCRMBuyingRepo) replacePOItemsTx(ctx context.Context, tx *sql.Tx, poID int64, items []model.ERPPurchaseOrderItem) error {
	if _, err := r.execer(tx).ExecContext(ctx, `DELETE FROM erp_purchase_order_items WHERE purchase_order_id = $1`, poID); err != nil {
		return err
	}
	for i := range items {
		it := &items[i]
		it.PurchaseOrderID = poID
		it.LineNo = i + 1
		var expDate any
		if strings.TrimSpace(it.ExpectedDate) != "" {
			expDate = strings.TrimSpace(it.ExpectedDate)
		}
		if err := r.execer(tx).QueryRowContext(ctx, `
			INSERT INTO erp_purchase_order_items (
				purchase_order_id, line_no, item_id, sku, product_name, specification,
				qty, received_qty, accepted_qty, rejected_qty, billed_qty,
				unit, unit_price, amount, amount_cny, expected_date, warehouse_id,
				trade_order_id, trade_order_item_id, material_request_item_id, rfq_quote_id, notes
			) VALUES ($1,$2,$3,$4,$5,$6,$7,0,0,0,0,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
			RETURNING id
		`,
			poID, it.LineNo, it.ItemID, it.SKU, it.ProductName, it.Specification,
			it.Qty, it.Unit, it.UnitPrice, it.Amount, it.AmountCNY, expDate, it.WarehouseID,
			it.TradeOrderID, it.TradeOrderItemID, it.MaterialRequestItemID, it.RFQQuoteID, it.Notes,
		).Scan(&it.ID); err != nil {
			return fmt.Errorf("insert po item %d: %w", i+1, err)
		}
	}
	return nil
}

func (r *ERPCRMBuyingRepo) UpdatePurchaseOrderTx(ctx context.Context, tx *sql.Tx, po *model.ERPPurchaseOrder, items []model.ERPPurchaseOrderItem) error {
	customRaw, _ := json.Marshal(crmBuyingNonNilMap(po.CustomFields))
	var expDate any
	if strings.TrimSpace(po.ExpectedDate) != "" {
		expDate = strings.TrimSpace(po.ExpectedDate)
	}
	res, err := r.execer(tx).ExecContext(ctx, `
		UPDATE erp_purchase_orders SET
			supplier_id = $2, order_date = $3, expected_date = $4,
			currency = $5, exchange_rate_cny = $6, subtotal_amount = $7, tax_rate = $8,
			tax_amount = $9, total_amount = $10, total_amount_cny = $11, payment_terms = $12,
			is_drop_ship = $13, is_subcontracted = $14, target_warehouse_id = $15,
			blanket_order_id = $16, scorecard_warning = $17, notes = $18, custom_fields = $19,
			updated_at = NOW()
		WHERE id = $1 AND doc_status = 'draft'
	`,
		po.ID, po.SupplierID, po.OrderDate, expDate,
		po.Currency, po.ExchangeRateCNY, po.SubtotalAmount, po.TaxRate,
		po.TaxAmount, po.TotalAmount, po.TotalAmountCNY, po.PaymentTerms,
		po.IsDropShip, po.IsSubcontracted, po.TargetWarehouseID,
		po.BlanketOrderID, po.ScorecardWarning, po.Notes, customRaw,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return r.replacePOItemsTx(ctx, tx, po.ID, items)
}

func (r *ERPCRMBuyingRepo) DeletePurchaseOrder(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_purchase_orders WHERE id = $1 AND doc_status = 'draft'`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPCRMBuyingRepo) UpdatePurchaseOrderStatusTx(ctx context.Context, tx *sql.Tx, id int64, docStatus, status string, submittedBy *int64) error {
	var submittedAt any
	if docStatus == "submitted" {
		submittedAt = time.Now()
	}
	res, err := r.execer(tx).ExecContext(ctx, `
		UPDATE erp_purchase_orders
		SET doc_status = $2,
		    status = $3,
		    submitted_by = COALESCE($4, submitted_by),
		    submitted_at = COALESCE($5::timestamptz, submitted_at),
		    updated_at = NOW()
		WHERE id = $1
	`, id, docStatus, status, submittedBy, submittedAt)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPCRMBuyingRepo) LoadTradeOrderItemsForConsolidation(itemIDs []int64) ([]ConsolidatableTradeItem, error) {
	if len(itemIDs) == 0 {
		return nil, nil
	}
	rows, err := r.db.Query(`
		SELECT o.id, o.order_no, i.id, i.sku, i.product_name, i.specification,
		       GREATEST(0, i.quantity - COALESCE(i.cancelled_quantity, 0)),
		       COALESCE(NULLIF(TRIM(i.unit), ''), '件'),
		       COALESCE(i.purchase_price, 0),
		       COALESCE(NULLIF(TRIM(i.purchase_currency), ''), 'CNY'),
		       COALESCE(i.workflow_data, '{}'::jsonb)
		FROM trade_order_items i
		JOIN trade_orders o ON o.id = i.order_id
		WHERE i.id = ANY($1) AND o.deleted_at IS NULL AND o.stage <> 'cancelled'
		ORDER BY o.id ASC, i.line_no ASC
	`, pq.Array(itemIDs))
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]ConsolidatableTradeItem, 0)
	for rows.Next() {
		var c ConsolidatableTradeItem
		var wfRaw []byte
		if err := rows.Scan(
			&c.OrderID, &c.OrderNo, &c.OrderItemID, &c.SKU, &c.ProductName, &c.Specification,
			&c.EffectiveQty, &c.Unit, &c.PurchasePrice, &c.PurchaseCurrency, &wfRaw,
		); err != nil {
			return nil, err
		}
		c.WorkflowData = map[string]any{}
		if len(wfRaw) > 0 {
			_ = json.Unmarshal(wfRaw, &c.WorkflowData)
		}
		list = append(list, c)
	}
	return list, rows.Err()
}

func (r *ERPCRMBuyingRepo) SyncTradeOrderItemsFromPOTx(ctx context.Context, tx *sql.Tx, poNo, supplierName, currency string, items []model.ERPPurchaseOrderItem) error {
	nowDate := time.Now().Format("2006-01-02")
	for _, it := range items {
		if it.TradeOrderItemID == nil || *it.TradeOrderItemID <= 0 {
			continue
		}
		var wfRaw []byte
		if err := r.execer(tx).QueryRowContext(ctx, `SELECT COALESCE(workflow_data, '{}'::jsonb) FROM trade_order_items WHERE id = $1`, *it.TradeOrderItemID).Scan(&wfRaw); err != nil {
			continue
		}
		wf := map[string]any{}
		if len(wfRaw) > 0 {
			_ = json.Unmarshal(wfRaw, &wf)
		}
		wf["purchase_order_no"] = poNo
		wf["purchase_status"] = "bought"
		wf["purchased_qty"] = it.Qty
		wf["purchase_date"] = nowDate
		nextWfRaw, _ := json.Marshal(wf)

		if _, err := r.execer(tx).ExecContext(ctx, `
			UPDATE trade_order_items
			SET supplier_name = $2,
			    purchase_currency = $3,
			    purchase_price = CASE WHEN $4 > 0 THEN $4 ELSE purchase_price END,
			    status = 'bought',
			    workflow_data = $5,
			    updated_at = NOW()
			WHERE id = $1
		`, *it.TradeOrderItemID, supplierName, currency, it.UnitPrice, nextWfRaw); err != nil {
			return fmt.Errorf("sync trade_order_item %d from po: %w", *it.TradeOrderItemID, err)
		}
	}
	return nil
}

func (r *ERPCRMBuyingRepo) ReceivePurchaseOrderItemsTx(ctx context.Context, tx *sql.Tx, poID int64, updates []POReceiveLineUpdate, receivedAt time.Time) (float64, string, error) {
	for _, u := range updates {
		delta := u.AcceptedQty + u.RejectedQty
		if delta <= 0 {
			continue
		}
		if _, err := r.execer(tx).ExecContext(ctx, `
			UPDATE erp_purchase_order_items
			SET received_qty = received_qty + $2,
			    accepted_qty = accepted_qty + $3,
			    rejected_qty = rejected_qty + $4,
			    last_received_at = $5
			WHERE id = $1 AND purchase_order_id = $6
		`, u.POItemID, delta, u.AcceptedQty, u.RejectedQty, receivedAt, poID); err != nil {
			return 0, "", err
		}
		if u.TradeOrderItemID != nil && *u.TradeOrderItemID > 0 {
			_, _ = r.execer(tx).ExecContext(ctx, `
				UPDATE trade_order_items
				SET received_quantity = received_quantity + $2,
				    accepted_quantity = accepted_quantity + $3,
				    updated_at = NOW()
				WHERE id = $1
			`, *u.TradeOrderItemID, delta, u.AcceptedQty)
		}
		if u.MaterialRequestItemID != nil && *u.MaterialRequestItemID > 0 {
			_ = r.SyncMRItemProgressTx(ctx, tx, *u.MaterialRequestItemID, 0, u.AcceptedQty)
		}
	}

	var totalQty, totalRecv, perBilled float64
	if err := r.execer(tx).QueryRowContext(ctx, `
		SELECT COALESCE(SUM(qty), 0), COALESCE(SUM(received_qty), 0)
		FROM erp_purchase_order_items WHERE purchase_order_id = $1
	`, poID).Scan(&totalQty, &totalRecv); err != nil {
		return 0, "", err
	}
	_ = r.execer(tx).QueryRowContext(ctx, `SELECT per_billed FROM erp_purchase_orders WHERE id = $1`, poID).Scan(&perBilled)

	perReceived := 0.0
	if totalQty > 0 {
		perReceived = crmBuyingRoundMoney(math.Min(100, totalRecv/totalQty*100))
	}
	status := "to_receive_and_bill"
	switch {
	case perReceived >= 100 && perBilled >= 100:
		status = "completed"
	case perReceived >= 100:
		status = "to_bill"
	case perBilled >= 100:
		status = "to_receive"
	}

	if _, err := r.execer(tx).ExecContext(ctx, `
		UPDATE erp_purchase_orders
		SET per_received = $2, status = $3, updated_at = NOW()
		WHERE id = $1
	`, poID, perReceived, status); err != nil {
		return 0, "", err
	}
	return perReceived, status, nil
}

// ============================================================================
// Buying: Supplier Performance Scorecards
// ============================================================================

type SupplierRawMetrics struct {
	TotalPOLines      int
	OnTimePOLines     int
	TotalInspectedQty float64
	AcceptedQty       float64
	TotalRFQs         int
	RespondedRFQs     int
}

func (r *ERPCRMBuyingRepo) ListSupplierScorecards(search, grade string, page, size int) ([]model.ERPSupplierScorecard, int64, error) {
	where := []string{"1=1"}
	args := make([]any, 0)
	idx := 1

	if q := strings.TrimSpace(search); q != "" {
		where = append(where, fmt.Sprintf("CONCAT_WS(' ', s.supplier_code, s.name, s.company_name) ILIKE '%%' || $%d || '%%'", idx))
		args = append(args, q)
		idx++
	}
	if grade != "" {
		where = append(where, fmt.Sprintf("sc.standing_grade = $%d", idx))
		args = append(args, strings.ToUpper(strings.TrimSpace(grade)))
		idx++
	}

	cond := strings.Join(where, " AND ")
	var total int64
	if err := r.db.QueryRow(`SELECT COUNT(*) FROM erp_supplier_scorecards sc JOIN trade_suppliers s ON s.id = sc.supplier_id WHERE `+cond, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	p, sz := crmBuyingNormalizePaging(page, size)
	offset := (p - 1) * sz
	query := fmt.Sprintf(`
		SELECT sc.id, sc.supplier_id, s.supplier_code, s.name, sc.period_type,
		       sc.weight_on_time, sc.weight_quality, sc.weight_response,
		       sc.current_score, sc.standing_grade,
		       sc.warn_rfq, sc.warn_po, sc.prevent_rfq, sc.prevent_po,
		       sc.last_calculated_at, sc.notes, sc.updated_by, sc.created_at, sc.updated_at
		FROM erp_supplier_scorecards sc
		JOIN trade_suppliers s ON s.id = sc.supplier_id
		WHERE %s
		ORDER BY sc.current_score ASC, sc.updated_at DESC
		LIMIT $%d OFFSET $%d
	`, cond, idx, idx+1)
	args = append(args, sz, offset)

	rows, err := r.db.Query(query, args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	list := make([]model.ERPSupplierScorecard, 0)
	for rows.Next() {
		sc, scanErr := scanSupplierScorecard(rows)
		if scanErr != nil {
			return nil, 0, scanErr
		}
		list = append(list, *sc)
	}
	return list, total, rows.Err()
}

func scanSupplierScorecard(scanner interface{ Scan(...any) error }) (*model.ERPSupplierScorecard, error) {
	var sc model.ERPSupplierScorecard
	var lastCalc sql.NullTime
	var updatedBy sql.NullInt64
	if err := scanner.Scan(
		&sc.ID, &sc.SupplierID, &sc.SupplierCode, &sc.SupplierName, &sc.PeriodType,
		&sc.WeightOnTime, &sc.WeightQuality, &sc.WeightResponse,
		&sc.CurrentScore, &sc.StandingGrade,
		&sc.WarnRFQ, &sc.WarnPO, &sc.PreventRFQ, &sc.PreventPO,
		&lastCalc, &sc.Notes, &updatedBy, &sc.CreatedAt, &sc.UpdatedAt,
	); err != nil {
		return nil, err
	}
	if lastCalc.Valid {
		v := lastCalc.Time
		sc.LastCalculatedAt = &v
	}
	if updatedBy.Valid {
		v := updatedBy.Int64
		sc.UpdatedBy = &v
	}
	return &sc, nil
}

func (r *ERPCRMBuyingRepo) GetSupplierScorecardBySupplier(supplierID int64) (*model.ERPSupplierScorecard, error) {
	sc, err := scanSupplierScorecard(r.db.QueryRow(`
		SELECT sc.id, sc.supplier_id, s.supplier_code, s.name, sc.period_type,
		       sc.weight_on_time, sc.weight_quality, sc.weight_response,
		       sc.current_score, sc.standing_grade,
		       sc.warn_rfq, sc.warn_po, sc.prevent_rfq, sc.prevent_po,
		       sc.last_calculated_at, sc.notes, sc.updated_by, sc.created_at, sc.updated_at
		FROM erp_supplier_scorecards sc
		JOIN trade_suppliers s ON s.id = sc.supplier_id
		WHERE sc.supplier_id = $1
	`, supplierID))
	if err != nil {
		return nil, err
	}
	periods, err := r.listScorecardPeriods(sc.ID)
	if err != nil {
		return nil, err
	}
	sc.Periods = periods
	return sc, nil
}

func (r *ERPCRMBuyingRepo) GetSupplierScorecardByID(id int64) (*model.ERPSupplierScorecard, error) {
	sc, err := scanSupplierScorecard(r.db.QueryRow(`
		SELECT sc.id, sc.supplier_id, s.supplier_code, s.name, sc.period_type,
		       sc.weight_on_time, sc.weight_quality, sc.weight_response,
		       sc.current_score, sc.standing_grade,
		       sc.warn_rfq, sc.warn_po, sc.prevent_rfq, sc.prevent_po,
		       sc.last_calculated_at, sc.notes, sc.updated_by, sc.created_at, sc.updated_at
		FROM erp_supplier_scorecards sc
		JOIN trade_suppliers s ON s.id = sc.supplier_id
		WHERE sc.id = $1
	`, id))
	if err != nil {
		return nil, err
	}
	periods, err := r.listScorecardPeriods(sc.ID)
	if err != nil {
		return nil, err
	}
	sc.Periods = periods
	return sc, nil
}

func (r *ERPCRMBuyingRepo) listScorecardPeriods(scorecardID int64) ([]model.ERPSupplierScorecardPeriod, error) {
	rows, err := r.db.Query(`
		SELECT id, scorecard_id, supplier_id, TO_CHAR(period_start, 'YYYY-MM-DD'), TO_CHAR(period_end, 'YYYY-MM-DD'),
		       total_po_lines, on_time_po_lines, on_time_rate,
		       total_inspected_qty, accepted_qty, quality_pass_rate,
		       total_rfqs, responded_rfqs, rfq_response_rate,
		       total_score, standing_grade, created_at
		FROM erp_supplier_scorecard_periods
		WHERE scorecard_id = $1
		ORDER BY period_end DESC, id DESC
		LIMIT 24
	`, scorecardID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := make([]model.ERPSupplierScorecardPeriod, 0)
	for rows.Next() {
		var p model.ERPSupplierScorecardPeriod
		if err := rows.Scan(
			&p.ID, &p.ScorecardID, &p.SupplierID, &p.PeriodStart, &p.PeriodEnd,
			&p.TotalPOLines, &p.OnTimePOLines, &p.OnTimeRate,
			&p.TotalInspectedQty, &p.AcceptedQty, &p.QualityPassRate,
			&p.TotalRFQs, &p.RespondedRFQs, &p.RFQResponseRate,
			&p.TotalScore, &p.StandingGrade, &p.CreatedAt,
		); err != nil {
			return nil, err
		}
		list = append(list, p)
	}
	return list, rows.Err()
}

func (r *ERPCRMBuyingRepo) UpsertSupplierScorecard(sc *model.ERPSupplierScorecard) (*model.ERPSupplierScorecard, error) {
	err := r.db.QueryRow(`
		INSERT INTO erp_supplier_scorecards (
			supplier_id, period_type, weight_on_time, weight_quality, weight_response, notes, updated_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7)
		ON CONFLICT (supplier_id) DO UPDATE SET
			period_type = EXCLUDED.period_type,
			weight_on_time = EXCLUDED.weight_on_time,
			weight_quality = EXCLUDED.weight_quality,
			weight_response = EXCLUDED.weight_response,
			notes = EXCLUDED.notes,
			updated_by = EXCLUDED.updated_by,
			updated_at = NOW()
		RETURNING id
	`, sc.SupplierID, sc.PeriodType, sc.WeightOnTime, sc.WeightQuality, sc.WeightResponse, sc.Notes, sc.UpdatedBy).Scan(&sc.ID)
	if err != nil {
		return nil, err
	}
	return r.GetSupplierScorecardByID(sc.ID)
}

func (r *ERPCRMBuyingRepo) DeleteSupplierScorecard(id int64) error {
	res, err := r.db.Exec(`DELETE FROM erp_supplier_scorecards WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *ERPCRMBuyingRepo) ListActiveSupplierIDs() ([]int64, error) {
	rows, err := r.db.Query(`SELECT id FROM trade_suppliers WHERE status = 'active' ORDER BY id ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := make([]int64, 0)
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err == nil {
			ids = append(ids, id)
		}
	}
	return ids, rows.Err()
}

func (r *ERPCRMBuyingRepo) ComputeSupplierMetrics(supplierID int64, periodStart, periodEnd string) (SupplierRawMetrics, error) {
	var m SupplierRawMetrics

	// 1. PO On-Time Delivery & Receiving Acceptance Quality
	err := r.db.QueryRow(`
		SELECT COUNT(pi.id),
		       COUNT(pi.id) FILTER (
		           WHERE pi.received_qty >= pi.qty
		             AND (
		                 COALESCE(pi.expected_date, po.expected_date) IS NULL
		                 OR COALESCE(pi.last_received_at::date, CURRENT_DATE) <= COALESCE(pi.expected_date, po.expected_date)
		             )
		       ),
		       COALESCE(SUM(pi.accepted_qty + pi.rejected_qty), 0),
		       COALESCE(SUM(pi.accepted_qty), 0)
		FROM erp_purchase_order_items pi
		JOIN erp_purchase_orders po ON po.id = pi.purchase_order_id
		WHERE po.supplier_id = $1
		  AND po.doc_status = 'submitted'
		  AND po.order_date BETWEEN $2::date AND $3::date
	`, supplierID, periodStart, periodEnd).Scan(&m.TotalPOLines, &m.OnTimePOLines, &m.TotalInspectedQty, &m.AcceptedQty)
	if err != nil {
		return m, fmt.Errorf("compute po metrics: %w", err)
	}

	// 2. Optional QC Inspection pass rate from Wave 2D (erp_qc_inspections) if migrated
	if r.tableExists("erp_qc_inspections") {
		var qcTotal, qcAccepted float64
		if qcErr := r.db.QueryRow(`
			SELECT COUNT(*)::numeric, COUNT(*) FILTER (WHERE result = 'accepted')::numeric
			FROM erp_qc_inspections
			WHERE inspection_type = 'iqc'
			  AND doc_status = 'submitted'
			  AND supplier_id = $1
			  AND created_at::date BETWEEN $2::date AND $3::date
		`, supplierID, periodStart, periodEnd).Scan(&qcTotal, &qcAccepted); qcErr == nil && qcTotal > 0 {
			m.TotalInspectedQty += qcTotal
			m.AcceptedQty += qcAccepted
		}
	}

	// 3. RFQ Response Rate
	err = r.db.QueryRow(`
		SELECT COUNT(rs.id),
		       COUNT(rs.id) FILTER (WHERE rs.quote_status = 'received')
		FROM erp_rfq_suppliers rs
		JOIN erp_rfqs r ON r.id = rs.rfq_id
		WHERE rs.supplier_id = $1
		  AND r.doc_status = 'submitted'
		  AND r.created_at::date BETWEEN $2::date AND $3::date
	`, supplierID, periodStart, periodEnd).Scan(&m.TotalRFQs, &m.RespondedRFQs)
	if err != nil {
		return m, fmt.Errorf("compute rfq metrics: %w", err)
	}

	return m, nil
}

func (r *ERPCRMBuyingRepo) SaveSupplierScorecardResultTx(
	ctx context.Context, tx *sql.Tx,
	sc *model.ERPSupplierScorecard,
	period *model.ERPSupplierScorecardPeriod,
) (int64, error) {
	var scID int64
	err := r.execer(tx).QueryRowContext(ctx, `
		INSERT INTO erp_supplier_scorecards (
			supplier_id, period_type, weight_on_time, weight_quality, weight_response,
			current_score, standing_grade, warn_rfq, warn_po, prevent_rfq, prevent_po,
			last_calculated_at, updated_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW(),$12)
		ON CONFLICT (supplier_id) DO UPDATE SET
			current_score = EXCLUDED.current_score,
			standing_grade = EXCLUDED.standing_grade,
			warn_rfq = EXCLUDED.warn_rfq,
			warn_po = EXCLUDED.warn_po,
			prevent_rfq = EXCLUDED.prevent_rfq,
			prevent_po = EXCLUDED.prevent_po,
			last_calculated_at = NOW(),
			updated_by = EXCLUDED.updated_by,
			updated_at = NOW()
		RETURNING id
	`,
		sc.SupplierID, sc.PeriodType, sc.WeightOnTime, sc.WeightQuality, sc.WeightResponse,
		sc.CurrentScore, sc.StandingGrade, sc.WarnRFQ, sc.WarnPO, sc.PreventRFQ, sc.PreventPO,
		sc.UpdatedBy,
	).Scan(&scID)
	if err != nil {
		return 0, fmt.Errorf("upsert scorecard result: %w", err)
	}

	_, err = r.execer(tx).ExecContext(ctx, `
		INSERT INTO erp_supplier_scorecard_periods (
			scorecard_id, supplier_id, period_start, period_end,
			total_po_lines, on_time_po_lines, on_time_rate,
			total_inspected_qty, accepted_qty, quality_pass_rate,
			total_rfqs, responded_rfqs, rfq_response_rate,
			total_score, standing_grade
		) VALUES ($1,$2,$3::date,$4::date,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
		ON CONFLICT (scorecard_id, period_start, period_end) DO UPDATE SET
			total_po_lines = EXCLUDED.total_po_lines,
			on_time_po_lines = EXCLUDED.on_time_po_lines,
			on_time_rate = EXCLUDED.on_time_rate,
			total_inspected_qty = EXCLUDED.total_inspected_qty,
			accepted_qty = EXCLUDED.accepted_qty,
			quality_pass_rate = EXCLUDED.quality_pass_rate,
			total_rfqs = EXCLUDED.total_rfqs,
			responded_rfqs = EXCLUDED.responded_rfqs,
			rfq_response_rate = EXCLUDED.rfq_response_rate,
			total_score = EXCLUDED.total_score,
			standing_grade = EXCLUDED.standing_grade
	`,
		scID, sc.SupplierID, period.PeriodStart, period.PeriodEnd,
		period.TotalPOLines, period.OnTimePOLines, period.OnTimeRate,
		period.TotalInspectedQty, period.AcceptedQty, period.QualityPassRate,
		period.TotalRFQs, period.RespondedRFQs, period.RFQResponseRate,
		period.TotalScore, period.StandingGrade,
	)
	if err != nil {
		return 0, fmt.Errorf("upsert scorecard period: %w", err)
	}

	// Sync governance flags back to trade_suppliers
	if _, err := r.execer(tx).ExecContext(ctx, `
		UPDATE trade_suppliers
		SET scorecard_grade = $2,
		    scorecard_score = $3,
		    warn_po = $4,
		    prevent_po = $5,
		    updated_at = NOW()
		WHERE id = $1
	`, sc.SupplierID, sc.StandingGrade, sc.CurrentScore, sc.WarnPO, sc.PreventPO); err != nil {
		return 0, fmt.Errorf("sync trade_suppliers scorecard: %w", err)
	}

	return scID, nil
}

// ============================================================================
// Buying: Dashboard & Search
// ============================================================================

func (r *ERPCRMBuyingRepo) GetBuyingDashboard() (*model.ERPBuyingDashboard, error) {
	d := &model.ERPBuyingDashboard{
		GradeDistribution: make([]model.ERPBuyingGradeDistribution, 0),
	}

	_ = r.db.QueryRow(`
		SELECT COUNT(*) FILTER (WHERE doc_status = 'submitted' AND status NOT IN ('completed','closed','cancelled')),
		       COALESCE(SUM(total_amount_cny) FILTER (WHERE doc_status = 'submitted' AND status NOT IN ('completed','closed','cancelled')), 0),
		       COUNT(*) FILTER (WHERE doc_status = 'submitted' AND per_received < 100 AND expected_date IS NOT NULL AND expected_date < CURRENT_DATE)
		FROM erp_purchase_orders
	`).Scan(&d.OpenPOCount, &d.OpenPOAmountCNY, &d.OverduePOCount)

	_ = r.db.QueryRow(`
		SELECT COUNT(*) FILTER (WHERE doc_status = 'submitted' AND status IN ('pending','partially_ordered')),
		       COUNT(*) FILTER (WHERE auto_created_via_reorder = TRUE AND status NOT IN ('received','stopped','cancelled'))
		FROM erp_material_requests
	`).Scan(&d.PendingMRCount, &d.AutoReorderMRCount)

	_ = r.db.QueryRow(`
		SELECT COUNT(*) FILTER (WHERE doc_status = 'submitted' AND status IN ('open','quoted')),
		       COUNT(*) FILTER (WHERE status = 'quoted')
		FROM erp_rfqs
	`).Scan(&d.ActiveRFQCount, &d.QuotedRFQCount)

	var avgOnTime sql.NullFloat64
	_ = r.db.QueryRow(`SELECT AVG(on_time_rate) FROM erp_supplier_scorecard_periods`).Scan(&avgOnTime)
	if avgOnTime.Valid {
		d.AvgOnTimeRate = crmBuyingRoundMoney(avgOnTime.Float64)
	}

	_ = r.db.QueryRow(`
		SELECT COUNT(*) FILTER (WHERE warn_po = TRUE AND prevent_po = FALSE),
		       COUNT(*) FILTER (WHERE prevent_po = TRUE OR is_on_hold = TRUE)
		FROM trade_suppliers
	`).Scan(&d.WarnedSupplierCount, &d.BlockedSupplierCount)

	rows, err := r.db.Query(`
		SELECT COALESCE(NULLIF(TRIM(scorecard_grade), ''), '未评级') AS g, COUNT(*)
		FROM trade_suppliers
		WHERE status = 'active'
		GROUP BY g
		ORDER BY CASE g WHEN 'A' THEN 1 WHEN 'B' THEN 2 WHEN 'C' THEN 3 WHEN 'D' THEN 4 ELSE 5 END
	`)
	if err == nil {
		for rows.Next() {
			var gd model.ERPBuyingGradeDistribution
			if scanErr := rows.Scan(&gd.Grade, &gd.Count); scanErr == nil {
				d.GradeDistribution = append(d.GradeDistribution, gd)
			}
		}
		rows.Close()
	}

	return d, nil
}

func (r *ERPCRMBuyingRepo) SearchBuying(query string, limit int) ([]model.ERPSearchItem, []model.ERPSearchItem, []model.ERPSearchItem, error) {
	q := strings.TrimSpace(query)
	if q == "" {
		return nil, nil, nil, nil
	}
	if limit <= 0 || limit > 20 {
		limit = 5
	}

	mrItems := make([]model.ERPSearchItem, 0)
	if rows, err := r.db.Query(`
		SELECT id, mr_no, purpose, status
		FROM erp_material_requests
		WHERE CONCAT_WS(' ', mr_no, notes) ILIKE '%' || $1 || '%'
		ORDER BY updated_at DESC LIMIT $2
	`, q, limit); err == nil {
		for rows.Next() {
			var id int64
			var no, purpose, status string
			if err := rows.Scan(&id, &no, &purpose, &status); err == nil {
				mrItems = append(mrItems, model.ERPSearchItem{
					ID:        fmt.Sprintf("%d", id),
					Doctype:   "material_request",
					Title:     no,
					Subtitle:  purpose,
					Badge:     status,
					BadgeTone: "info",
					ModuleKey: model.ERPModuleProcurement,
					Href:      fmt.Sprintf("/erp/buying?tab=mr&id=%d", id),
				})
			}
		}
		rows.Close()
	}

	rfqItems := make([]model.ERPSearchItem, 0)
	if rows, err := r.db.Query(`
		SELECT id, rfq_no, title, status
		FROM erp_rfqs
		WHERE CONCAT_WS(' ', rfq_no, title) ILIKE '%' || $1 || '%'
		ORDER BY updated_at DESC LIMIT $2
	`, q, limit); err == nil {
		for rows.Next() {
			var id int64
			var no, title, status string
			if err := rows.Scan(&id, &no, &title, &status); err == nil {
				rfqItems = append(rfqItems, model.ERPSearchItem{
					ID:        fmt.Sprintf("%d", id),
					Doctype:   "rfq",
					Title:     fmt.Sprintf("%s · %s", no, title),
					Badge:     status,
					BadgeTone: "info",
					ModuleKey: model.ERPModuleProcurement,
					Href:      fmt.Sprintf("/erp/buying?tab=rfq&id=%d", id),
				})
			}
		}
		rows.Close()
	}

	poItems := make([]model.ERPSearchItem, 0)
	if rows, err := r.db.Query(`
		SELECT po.id, po.po_no, s.name, po.status, po.currency, po.total_amount
		FROM erp_purchase_orders po
		JOIN trade_suppliers s ON s.id = po.supplier_id
		WHERE CONCAT_WS(' ', po.po_no, s.name, s.supplier_code) ILIKE '%' || $1 || '%'
		ORDER BY po.updated_at DESC LIMIT $2
	`, q, limit); err == nil {
		for rows.Next() {
			var id int64
			var no, suppName, status, currency string
			var total float64
			if err := rows.Scan(&id, &no, &suppName, &status, &currency, &total); err == nil {
				poItems = append(poItems, model.ERPSearchItem{
					ID:        fmt.Sprintf("%d", id),
					Doctype:   "purchase_order",
					Title:     fmt.Sprintf("%s · %s", no, suppName),
					Subtitle:  fmt.Sprintf("%s %.2f", currency, total),
					Badge:     status,
					BadgeTone: "info",
					ModuleKey: model.ERPModuleProcurement,
					Href:      fmt.Sprintf("/erp/buying?tab=po&id=%d", id),
				})
			}
		}
		rows.Close()
	}

	return mrItems, rfqItems, poItems, nil
}

// ============================================================================
// Internal Helpers
// ============================================================================

func crmBuyingNormalizePaging(page, size int) (int, int) {
	if page <= 0 {
		page = 1
	}
	if size <= 0 || size > 200 {
		size = 20
	}
	return page, size
}

func crmBuyingNonNilStrings(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}

func crmBuyingNonNilMap(m map[string]any) map[string]any {
	if m == nil {
		return map[string]any{}
	}
	return m
}

func crmBuyingRoundMoney(v float64) float64 {
	return math.Round(v*100) / 100
}
