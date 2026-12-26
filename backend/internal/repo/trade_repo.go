package repo

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/lib/pq"

	"yaerp/internal/model"
)

type TradeRepo struct {
	db *sql.DB
}

var (
	ErrLastTradeOrderItem        = errors.New("trade order must keep at least one item")
	ErrAIImportInProgress        = errors.New("AI trade order import is already in progress")
	ErrTradeOrderAlreadyImported = errors.New("trade order row was already imported")
)

func NewTradeRepo(db *sql.DB) *TradeRepo {
	return &TradeRepo{db: db}
}

func (r *TradeRepo) DB() *sql.DB {
	return r.db
}

type tradeRowScanner interface {
	Scan(dest ...any) error
}

// LockAIImport serializes one import id across application instances. The lock
// is session-scoped and is automatically released if the process/connection
// exits unexpectedly.
func (r *TradeRepo) LockAIImport(importID string) (func(), error) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	conn, err := r.db.Conn(ctx)
	if err != nil {
		return nil, fmt.Errorf("open AI import lock connection: %w", err)
	}
	var acquired bool
	if err := conn.QueryRowContext(ctx,
		`SELECT pg_try_advisory_lock(hashtextextended($1, 0))`,
		strings.TrimSpace(importID),
	).Scan(&acquired); err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("acquire AI import lock: %w", err)
	}
	if !acquired {
		_ = conn.Close()
		return nil, ErrAIImportInProgress
	}

	var once sync.Once
	return func() {
		once.Do(func() {
			releaseCtx, releaseCancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer releaseCancel()
			_, _ = conn.ExecContext(releaseCtx,
				`SELECT pg_advisory_unlock(hashtextextended($1, 0))`,
				strings.TrimSpace(importID),
			)
			_ = conn.Close()
		})
	}, nil
}

const tradeOrderItemSelect = `
	SELECT id, order_id, line_no, sku, product_name, description, specification, quantity,
	       unit, target_price, quoted_price, supplier_name, supplier_website_name, supplier_link, purchase_currency, purchase_price,
	       weight_kg, received_quantity, accepted_quantity, packed_quantity, carton_count, hs_code,
	       gross_weight, net_weight, status, workflow_data, freight_amount,
	       cancelled_quantity, cancel_settlement, cancel_freight_refund, cancel_reason,
	       created_at, updated_at
	FROM trade_order_items`

func scanTradeOrderItem(scanner tradeRowScanner) (*model.TradeOrderItem, error) {
	var item model.TradeOrderItem
	var workflowRaw []byte
	if err := scanner.Scan(
		&item.ID, &item.OrderID, &item.LineNo, &item.SKU, &item.ProductName, &item.Description,
		&item.Specification, &item.Quantity, &item.Unit, &item.TargetPrice, &item.QuotedPrice,
		&item.SupplierName, &item.SupplierWebsiteName, &item.SupplierLink, &item.PurchaseCurrency, &item.PurchasePrice,
		&item.WeightKG, &item.ReceivedQuantity,
		&item.AcceptedQuantity, &item.PackedQuantity, &item.CartonCount, &item.HSCode,
		&item.GrossWeight, &item.NetWeight, &item.Status, &workflowRaw, &item.FreightAmount,
		&item.CancelledQuantity, &item.CancelSettlement, &item.CancelFreightRefund, &item.CancelReason,
		&item.CreatedAt, &item.UpdatedAt,
	); err != nil {
		return nil, err
	}
	item.WorkflowData = map[string]any{}
	if len(workflowRaw) > 0 {
		if err := json.Unmarshal(workflowRaw, &item.WorkflowData); err != nil {
			return nil, err
		}
	}
	return &item, nil
}

const tradeCustomerSelect = `
	SELECT c.id, c.customer_code, c.owner_id, COALESCE(u.username, ''), c.name, c.company_name,
	       c.country, c.region, c.contact_name, c.email, c.phone, c.source, c.status,
	       c.cooperation_stage, c.first_order_at,
	       c.customer_level, c.whatsapp_account_id, COALESCE(c.whatsapp_chat_id, ''),
	       c.whatsapp_chat_name, c.avatar_url, c.channel_id, c.tags, c.notes,
	       COUNT(o.id),
	       COUNT(o.id) FILTER (WHERE o.stage NOT IN ('completed', 'cancelled')),
	       COUNT(o.id) FILTER (WHERE o.stage NOT IN ('inquiry', 'supplier_quote', 'quotation', 'cancelled')),
	       COUNT(o.id) FILTER (WHERE o.stage IN ('inquiry', 'supplier_quote', 'quotation')),
	       c.created_at, c.updated_at
	FROM trade_customers c
	LEFT JOIN users u ON u.id = c.owner_id
	LEFT JOIN trade_orders o ON o.customer_id = c.id AND o.deleted_at IS NULL`

const tradeCustomerGroupBy = `
	GROUP BY c.id, u.username`

func scanTradeCustomer(scanner tradeRowScanner) (*model.TradeCustomer, error) {
	var customer model.TradeCustomer
	var whatsappAccountID, channelID sql.NullInt64
	var firstOrderAt sql.NullTime
	var tagsRaw []byte
	if err := scanner.Scan(
		&customer.ID, &customer.CustomerCode, &customer.OwnerID, &customer.OwnerName,
		&customer.Name, &customer.CompanyName, &customer.Country, &customer.Region,
		&customer.ContactName, &customer.Email, &customer.Phone, &customer.Source,
		&customer.Status, &customer.CooperationStage, &firstOrderAt,
		&customer.CustomerLevel, &whatsappAccountID, &customer.WhatsAppChatID,
		&customer.WhatsAppChatName, &customer.AvatarURL, &channelID, &tagsRaw, &customer.Notes,
		&customer.OrderCount, &customer.OpenOrderCount, &customer.ConfirmedOrderCount, &customer.QuoteCount,
		&customer.CreatedAt, &customer.UpdatedAt,
	); err != nil {
		return nil, err
	}
	customer.OwnerName = model.FormatTradeDisplayName(customer.OwnerName, "")
	if customer.CooperationStage == "" {
		customer.CooperationStage = model.TradeCustomerCooperationUnconverted
	}
	if firstOrderAt.Valid {
		t := firstOrderAt.Time
		customer.FirstOrderAt = &t
	}
	if whatsappAccountID.Valid {
		customer.WhatsAppAccountID = &whatsappAccountID.Int64
	}
	if channelID.Valid {
		customer.ChannelID = &channelID.Int64
	}
	customer.Tags = []string{}
	if len(tagsRaw) > 0 {
		_ = json.Unmarshal(tagsRaw, &customer.Tags)
	}
	return &customer, nil
}

func (r *TradeRepo) CreateCustomer(customer *model.TradeCustomer) error {
	tags, err := json.Marshal(customer.Tags)
	if err != nil {
		return fmt.Errorf("marshal customer tags: %w", err)
	}
	now := time.Now()
	var sequence int64
	if err := r.db.QueryRow(`SELECT nextval('trade_customer_code_seq')`).Scan(&sequence); err != nil {
		return fmt.Errorf("generate customer code: %w", err)
	}
	customer.CustomerCode = fmt.Sprintf("CUS-%06d", sequence)
	err = r.db.QueryRow(
		`INSERT INTO trade_customers (
			customer_code, owner_id, name, company_name, country, region, contact_name, email, phone,
			source, status, cooperation_stage, customer_level, whatsapp_account_id, whatsapp_chat_id, whatsapp_chat_name,
			avatar_url, tags, notes, created_at, updated_at
		 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'lead','unconverted',$11,$12,NULLIF($13,''),$14,$15,$16,$17,$18,$18)
		 RETURNING id`,
		customer.CustomerCode, customer.OwnerID, customer.Name, customer.CompanyName, customer.Country,
		customer.Region, customer.ContactName, customer.Email, customer.Phone, customer.Source,
		customer.CustomerLevel, customer.WhatsAppAccountID, customer.WhatsAppChatID,
		customer.WhatsAppChatName, customer.AvatarURL, tags, customer.Notes, now,
	).Scan(&customer.ID)
	if err != nil {
		return fmt.Errorf("create trade customer: %w", err)
	}
	customer.Status = "lead"
	customer.CooperationStage = model.TradeCustomerCooperationUnconverted
	customer.CreatedAt = now
	customer.UpdatedAt = now
	return nil
}

// isTradeRealOrderStage reports whether a trade order stage represents an
// actual placed/confirmed order (not pre-deal inquiry/quotation or cancelled).
func isTradeRealOrderStage(stage string) bool {
	switch strings.TrimSpace(stage) {
	case "", model.TradeStageInquiry, model.TradeStageSupplierQuote, model.TradeStageQuotation, model.TradeStageCancelled:
		return false
	default:
		return true
	}
}

// PromoteCustomerToCooperatingTx atomically promotes a customer into the
// cooperating pool once they place a real order.
func (r *TradeRepo) PromoteCustomerToCooperatingTx(tx *sql.Tx, customerID int64, firstOrderAt time.Time) error {
	if customerID <= 0 {
		return nil
	}
	if firstOrderAt.IsZero() {
		firstOrderAt = time.Now()
	}
	_, err := tx.Exec(
		`UPDATE trade_customers
		    SET cooperation_stage = 'cooperating',
		        first_order_at = COALESCE(first_order_at, $2::timestamptz),
		        status = CASE WHEN status = 'lead' THEN 'active' ELSE status END,
		        updated_at = NOW()
		  WHERE id = $1::bigint AND deleted_at IS NULL`,
		customerID, firstOrderAt,
	)
	if err != nil {
		return fmt.Errorf("promote customer to cooperating: %w", err)
	}
	return nil
}

func (r *TradeRepo) PromoteCustomerToCooperating(customerID int64, firstOrderAt time.Time) error {
	if customerID <= 0 {
		return nil
	}
	if firstOrderAt.IsZero() {
		firstOrderAt = time.Now()
	}
	_, err := r.db.Exec(
		`UPDATE trade_customers
		    SET cooperation_stage = 'cooperating',
		        first_order_at = COALESCE(first_order_at, $2::timestamptz),
		        status = CASE WHEN status = 'lead' THEN 'active' ELSE status END,
		        updated_at = NOW()
		  WHERE id = $1::bigint AND deleted_at IS NULL`,
		customerID, firstOrderAt,
	)
	if err != nil {
		return fmt.Errorf("promote customer to cooperating: %w", err)
	}
	return nil
}

func syncCustomerCooperationStageSQL(exec interface {
	Exec(query string, args ...any) (sql.Result, error)
}, customerID int64) error {
	if customerID <= 0 {
		return nil
	}
	_, err := exec.Exec(
		`UPDATE trade_customers c
		    SET cooperation_stage = CASE
		            WHEN EXISTS (
		                SELECT 1
		                  FROM trade_orders o
		                 WHERE o.customer_id = c.id
		                   AND o.deleted_at IS NULL
		                   AND o.stage NOT IN ('inquiry', 'supplier_quote', 'quotation', 'cancelled')
		            ) THEN 'cooperating'
		            ELSE 'unconverted'
		        END,
		        first_order_at = (
		            SELECT MIN(COALESCE(o.deal_date::timestamptz, o.created_at))
		              FROM trade_orders o
		             WHERE o.customer_id = c.id
		               AND o.deleted_at IS NULL
		               AND o.stage NOT IN ('inquiry', 'supplier_quote', 'quotation', 'cancelled')
		        ),
		        status = CASE
		            WHEN c.status = 'lead' AND EXISTS (
		                SELECT 1
		                  FROM trade_orders o
		                 WHERE o.customer_id = c.id
		                   AND o.deleted_at IS NULL
		                   AND o.stage NOT IN ('inquiry', 'supplier_quote', 'quotation', 'cancelled')
		            ) THEN 'active'
		            ELSE c.status
		        END,
		        updated_at = NOW()
		  WHERE c.id = $1::bigint AND c.deleted_at IS NULL`,
		customerID,
	)
	return err
}

func (r *TradeRepo) SyncCustomerCooperationStage(customerID int64) error {
	return syncCustomerCooperationStageSQL(r.db, customerID)
}

func (r *TradeRepo) SyncCustomerCooperationStageByOrder(orderID int64) error {
	if orderID <= 0 {
		return nil
	}
	var customerID int64
	if err := r.db.QueryRow(`SELECT customer_id FROM trade_orders WHERE id = $1::bigint`, orderID).Scan(&customerID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		return err
	}
	return syncCustomerCooperationStageSQL(r.db, customerID)
}

func (r *TradeRepo) UpdateCustomer(customer *model.TradeCustomer) error {
	if customer == nil || customer.ID <= 0 {
		return fmt.Errorf("invalid trade customer")
	}
	tags, err := json.Marshal(customer.Tags)
	if err != nil {
		return fmt.Errorf("marshal customer tags: %w", err)
	}
	result, err := r.db.Exec(
		`UPDATE trade_customers SET
		 name=$2,company_name=$3,country=$4,region=$5,contact_name=$6,email=$7,phone=$8,
		 source=$9,status=$10,customer_level=$11,whatsapp_account_id=$12,
		 whatsapp_chat_id=NULLIF($13,''),whatsapp_chat_name=$14,avatar_url=$15,
		 tags=$16,notes=$17,owner_id=$18,
		 updated_at=NOW()
		 WHERE id=$1 AND deleted_at IS NULL`,
		customer.ID, customer.Name, customer.CompanyName, customer.Country, customer.Region,
		customer.ContactName, customer.Email, customer.Phone, customer.Source, customer.Status,
		customer.CustomerLevel, customer.WhatsAppAccountID, customer.WhatsAppChatID,
		customer.WhatsAppChatName, customer.AvatarURL, tags, customer.Notes, customer.OwnerID,
	)
	if err != nil {
		return fmt.Errorf("update trade customer: %w", err)
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *TradeRepo) UpdateCustomerOwner(customerID, ownerID int64) error {
	result, err := r.db.Exec(
		`UPDATE trade_customers SET owner_id=$2, updated_at=NOW()
		 WHERE id=$1 AND deleted_at IS NULL`,
		customerID, ownerID,
	)
	if err != nil {
		return fmt.Errorf("update trade customer owner: %w", err)
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *TradeRepo) GetCustomerByWhatsApp(ownerID int64, chatID string) (*model.TradeCustomer, error) {
	query := tradeCustomerSelect + ` WHERE c.owner_id = $1 AND c.whatsapp_chat_id = $2 AND c.deleted_at IS NULL ` + tradeCustomerGroupBy
	customer, err := scanTradeCustomer(r.db.QueryRow(query, ownerID, strings.TrimSpace(chatID)))
	if err != nil {
		return nil, err
	}
	return customer, nil
}

// FindCustomersByNormalizedName returns active customers owned by ownerID whose
// normalized name (trimmed, internal spaces collapsed, case-insensitive) equals
// name, prioritizing customers with existing orders then earliest ID.
func (r *TradeRepo) FindCustomersByNormalizedName(ownerID int64, name string) ([]model.TradeCustomer, error) {
	normalized := strings.ToLower(strings.Join(strings.Fields(strings.TrimSpace(name)), " "))
	if ownerID <= 0 || normalized == "" {
		return nil, nil
	}
	query := tradeCustomerSelect + `
		WHERE c.owner_id = $1
		  AND c.deleted_at IS NULL
		  AND LOWER(REGEXP_REPLACE(BTRIM(c.name), '\s+', ' ', 'g')) = $2
	` + tradeCustomerGroupBy + ` ORDER BY COUNT(o.id) DESC, c.id ASC`
	rows, err := r.db.Query(query, ownerID, normalized)
	if err != nil {
		return nil, fmt.Errorf("find trade customers by normalized name: %w", err)
	}
	defer rows.Close()
	customers := make([]model.TradeCustomer, 0)
	for rows.Next() {
		customer, scanErr := scanTradeCustomer(rows)
		if scanErr != nil {
			return nil, fmt.Errorf("scan trade customer: %w", scanErr)
		}
		customers = append(customers, *customer)
	}
	return customers, rows.Err()
}

func (r *TradeRepo) GetCustomer(customerID, userID int64, isAdmin bool) (*model.TradeCustomer, error) {
	query := tradeCustomerSelect + ` WHERE c.id = $1 AND c.deleted_at IS NULL AND ($2 OR c.owner_id = $3) ` + tradeCustomerGroupBy
	customer, err := scanTradeCustomer(r.db.QueryRow(query, customerID, isAdmin, userID))
	if err != nil {
		return nil, err
	}
	return customer, nil
}

func (r *TradeRepo) GetCustomerIncludingDeleted(customerID, userID int64, isAdmin bool) (*model.TradeCustomer, error) {
	query := tradeCustomerSelect + ` WHERE c.id = $1 AND ($2 OR c.owner_id = $3) ` + tradeCustomerGroupBy
	customer, err := scanTradeCustomer(r.db.QueryRow(query, customerID, isAdmin, userID))
	if err != nil {
		return nil, err
	}
	return customer, nil
}

func (r *TradeRepo) ListCustomers(userID int64, isAdmin bool, search string) ([]model.TradeCustomer, error) {
	return r.ListCustomersFiltered(userID, isAdmin, model.TradeCustomerFilter{
		Search:           search,
		CooperationStage: "all",
	})
}

func (r *TradeRepo) ListCustomersFiltered(userID int64, isAdmin bool, filter model.TradeCustomerFilter) ([]model.TradeCustomer, error) {
	coop := strings.ToLower(strings.TrimSpace(filter.CooperationStage))
	if coop != model.TradeCustomerCooperationCooperating && coop != model.TradeCustomerCooperationUnconverted {
		coop = ""
	}
	query := tradeCustomerSelect + `
		WHERE c.deleted_at IS NULL
		  AND ($1::boolean OR c.owner_id = $2::bigint)
		  AND ($3::text = '' OR CONCAT_WS(' ', c.customer_code, c.name, c.company_name, c.contact_name, c.email, c.phone, c.whatsapp_chat_name) ILIKE '%' || $3::text || '%')
		  AND ($4::text = '' OR c.cooperation_stage = $4::text)
		  AND ($5::bigint = 0 OR c.owner_id = $5::bigint)
	` + tradeCustomerGroupBy + ` ORDER BY c.updated_at DESC, c.id DESC LIMIT 500`
	rows, err := r.db.Query(query, isAdmin, userID, strings.TrimSpace(filter.Search), coop, filter.OwnerID)
	if err != nil {
		return nil, fmt.Errorf("list trade customers: %w", err)
	}
	defer rows.Close()
	customers := make([]model.TradeCustomer, 0)
	for rows.Next() {
		customer, err := scanTradeCustomer(rows)
		if err != nil {
			return nil, fmt.Errorf("scan trade customer: %w", err)
		}
		customers = append(customers, *customer)
	}
	return customers, rows.Err()
}

const tradeCustomerDeleteRequestSelect = `
	SELECT dr.id,dr.customer_id,c.customer_code,c.name,c.company_name,
	       dr.requested_by,COALESCE(requester.username,''),dr.reason,dr.status,
	       dr.decided_by,COALESCE(decider.username,''),dr.decision_comment,
	       dr.requested_at,dr.decided_at,dr.updated_at
	FROM trade_customer_delete_requests dr
	JOIN trade_customers c ON c.id=dr.customer_id
	LEFT JOIN users requester ON requester.id=dr.requested_by
	LEFT JOIN users decider ON decider.id=dr.decided_by`

func scanTradeCustomerDeleteRequest(scanner tradeRowScanner) (*model.TradeCustomerDeleteRequest, error) {
	var request model.TradeCustomerDeleteRequest
	var requestedBy, decidedBy sql.NullInt64
	var decidedAt sql.NullTime
	if err := scanner.Scan(
		&request.ID, &request.CustomerID, &request.CustomerCode, &request.CustomerName,
		&request.CustomerCompany, &requestedBy, &request.RequesterName, &request.Reason,
		&request.Status, &decidedBy, &request.DeciderName, &request.DecisionComment,
		&request.RequestedAt, &decidedAt, &request.UpdatedAt,
	); err != nil {
		return nil, err
	}
	if requestedBy.Valid {
		request.RequestedBy = &requestedBy.Int64
	}
	if decidedBy.Valid {
		request.DecidedBy = &decidedBy.Int64
	}
	if decidedAt.Valid {
		request.DecidedAt = &decidedAt.Time
	}
	return &request, nil
}

func (r *TradeRepo) GetCustomerDeleteRequest(requestID int64) (*model.TradeCustomerDeleteRequest, error) {
	return scanTradeCustomerDeleteRequest(r.db.QueryRow(tradeCustomerDeleteRequestSelect+` WHERE dr.id=$1`, requestID))
}

func (r *TradeRepo) GetPendingCustomerDeleteRequest(customerID int64) (*model.TradeCustomerDeleteRequest, error) {
	return scanTradeCustomerDeleteRequest(r.db.QueryRow(
		tradeCustomerDeleteRequestSelect+` WHERE dr.customer_id=$1 AND dr.status='pending'`, customerID,
	))
}

func (r *TradeRepo) ListCustomerDeleteRequests(userID int64, isAdmin bool, status string) ([]model.TradeCustomerDeleteRequest, error) {
	rows, err := r.db.Query(
		tradeCustomerDeleteRequestSelect+`
		 WHERE ($1 OR dr.requested_by=$2)
		   AND ($3='' OR dr.status=$3)
		 ORDER BY CASE WHEN dr.status='pending' THEN 0 ELSE 1 END,dr.requested_at DESC,dr.id DESC
		 LIMIT 500`,
		isAdmin, userID, strings.TrimSpace(status),
	)
	if err != nil {
		return nil, fmt.Errorf("list customer delete requests: %w", err)
	}
	defer rows.Close()
	requests := make([]model.TradeCustomerDeleteRequest, 0)
	for rows.Next() {
		request, scanErr := scanTradeCustomerDeleteRequest(rows)
		if scanErr != nil {
			return nil, scanErr
		}
		requests = append(requests, *request)
	}
	return requests, rows.Err()
}

func (r *TradeRepo) CreateCustomerDeleteRequest(customerID, requestedBy int64, reason string) (*model.TradeCustomerDeleteRequest, error) {
	var requestID int64
	err := r.db.QueryRow(
		`INSERT INTO trade_customer_delete_requests (customer_id,requested_by,reason,status,requested_at,updated_at)
		 SELECT c.id,$2,$3,'pending',NOW(),NOW()
		 FROM trade_customers c
		 WHERE c.id=$1 AND c.deleted_at IS NULL
		 ON CONFLICT (customer_id) WHERE status='pending' DO NOTHING
		 RETURNING id`,
		customerID, requestedBy, strings.TrimSpace(reason),
	).Scan(&requestID)
	if errors.Is(err, sql.ErrNoRows) {
		return r.GetPendingCustomerDeleteRequest(customerID)
	}
	if err != nil {
		return nil, fmt.Errorf("create customer delete request: %w", err)
	}
	return r.GetCustomerDeleteRequest(requestID)
}

func (r *TradeRepo) DecideCustomerDeleteRequest(requestID, adminID int64, decision, comment string) (*model.TradeCustomerDeleteRequest, error) {
	tx, err := r.db.Begin()
	if err != nil {
		return nil, fmt.Errorf("begin customer delete decision: %w", err)
	}
	defer tx.Rollback()

	var customerID int64
	var status string
	if err := tx.QueryRow(
		`SELECT customer_id,status FROM trade_customer_delete_requests WHERE id=$1 FOR UPDATE`, requestID,
	).Scan(&customerID, &status); err != nil {
		return nil, err
	}
	if status != "pending" {
		return nil, fmt.Errorf("该客户删除申请已经处理")
	}

	nextStatus := "rejected"
	if decision == "approve" {
		nextStatus = "approved"
		result, updateErr := tx.Exec(
			`UPDATE trade_customers SET deleted_at=NOW(),deleted_by=$2,updated_at=NOW()
			 WHERE id=$1 AND deleted_at IS NULL`, customerID, adminID,
		)
		if updateErr != nil {
			return nil, fmt.Errorf("delete trade customer: %w", updateErr)
		}
		if affected, _ := result.RowsAffected(); affected == 0 {
			return nil, sql.ErrNoRows
		}
	}
	if _, err := tx.Exec(
		`UPDATE trade_customer_delete_requests
		 SET status=$2,decided_by=$3,decision_comment=$4,decided_at=NOW(),updated_at=NOW()
		 WHERE id=$1`,
		requestID, nextStatus, adminID, strings.TrimSpace(comment),
	); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("commit customer delete decision: %w", err)
	}
	return r.GetCustomerDeleteRequest(requestID)
}

func (r *TradeRepo) AdminDeleteCustomer(customerID, adminID int64) (*model.TradeCustomerDeleteRequest, error) {
	tx, err := r.db.Begin()
	if err != nil {
		return nil, fmt.Errorf("begin deleting trade customer: %w", err)
	}
	defer tx.Rollback()

	var customerName string
	if err := tx.QueryRow(
		`SELECT name FROM trade_customers WHERE id=$1 AND deleted_at IS NULL FOR UPDATE`, customerID,
	).Scan(&customerName); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(
		`UPDATE trade_customers SET deleted_at=NOW(),deleted_by=$2,updated_at=NOW() WHERE id=$1`,
		customerID, adminID,
	); err != nil {
		return nil, fmt.Errorf("delete trade customer: %w", err)
	}

	var requestID int64
	err = tx.QueryRow(
		`UPDATE trade_customer_delete_requests
		 SET status='approved',decided_by=$2,decision_comment='管理员直接删除',decided_at=NOW(),updated_at=NOW()
		 WHERE customer_id=$1 AND status='pending'
		 RETURNING id`,
		customerID, adminID,
	).Scan(&requestID)
	if errors.Is(err, sql.ErrNoRows) {
		err = tx.QueryRow(
			`INSERT INTO trade_customer_delete_requests
			 (customer_id,requested_by,reason,status,decided_by,decision_comment,requested_at,decided_at,updated_at)
			 VALUES($1,$2,'管理员直接删除','approved',$2,'管理员直接删除',NOW(),NOW(),NOW()) RETURNING id`,
			customerID, adminID,
		).Scan(&requestID)
	}
	if err != nil {
		return nil, fmt.Errorf("record customer deletion approval for %s: %w", customerName, err)
	}
	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("commit deleting trade customer: %w", err)
	}
	return r.GetCustomerDeleteRequest(requestID)
}

var (
	ErrCustomerDeleteRequiresApproval = errors.New("仅支持直接删除本人 24 小时内新建且无历史订单/报价的客户；其他客户请提交删除申请等待管理员审批")
)

// DeleteNewlyCreatedCustomerByOwner lets a customer's creator directly soft-delete
// a freshly created customer (within maxAge) only when it belongs to them and has
// zero orders/quotes and zero credit ledger entries. Every check runs under a row
// lock inside one transaction so concurrent order creation cannot race deletion.
func (r *TradeRepo) DeleteNewlyCreatedCustomerByOwner(customerID, ownerID int64, maxAge time.Duration) (*model.TradeCustomerDeleteRequest, error) {
	tx, err := r.db.Begin()
	if err != nil {
		return nil, fmt.Errorf("begin owner deleting trade customer: %w", err)
	}
	defer tx.Rollback()

	var customerName string
	var dbOwnerID int64
	var createdAt time.Time
	if err := tx.QueryRow(
		`SELECT name, owner_id, created_at
		 FROM trade_customers
		 WHERE id=$1 AND deleted_at IS NULL
		 FOR UPDATE`, customerID,
	).Scan(&customerName, &dbOwnerID, &createdAt); err != nil {
		return nil, err
	}
	if dbOwnerID != ownerID {
		return nil, ErrCustomerDeleteRequiresApproval
	}
	if maxAge > 0 && time.Since(createdAt) > maxAge {
		return nil, ErrCustomerDeleteRequiresApproval
	}

	var orderCount int64
	if err := tx.QueryRow(
		`SELECT COUNT(*) FROM trade_orders WHERE customer_id=$1`, customerID,
	).Scan(&orderCount); err != nil {
		return nil, fmt.Errorf("count customer orders before delete: %w", err)
	}
	if orderCount > 0 {
		return nil, ErrCustomerDeleteRequiresApproval
	}

	var creditCount int64
	if err := tx.QueryRow(
		`SELECT COUNT(*) FROM trade_customer_credit_entries WHERE customer_id=$1`, customerID,
	).Scan(&creditCount); err != nil {
		return nil, fmt.Errorf("count customer credit entries before delete: %w", err)
	}
	if creditCount > 0 {
		return nil, ErrCustomerDeleteRequiresApproval
	}

	if _, err := tx.Exec(
		`UPDATE trade_customers SET deleted_at=NOW(),deleted_by=$2,updated_at=NOW() WHERE id=$1`,
		customerID, ownerID,
	); err != nil {
		return nil, fmt.Errorf("soft delete newly created trade customer: %w", err)
	}

	var requestID int64
	if err := tx.QueryRow(
		`INSERT INTO trade_customer_delete_requests
		 (customer_id,requested_by,reason,status,decided_by,decision_comment,requested_at,decided_at,updated_at)
		 VALUES($1,$2,'创建人删除新建空客户','approved',$2,'新建无单客户自助删除',NOW(),NOW(),NOW())
		 RETURNING id`,
		customerID, ownerID,
	).Scan(&requestID); err != nil {
		return nil, fmt.Errorf("record owner customer deletion for %s: %w", customerName, err)
	}
	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("commit owner deleting trade customer: %w", err)
	}
	return r.GetCustomerDeleteRequest(requestID)
}

func (r *TradeRepo) CreateOrder(order *model.TradeOrder, items []model.TradeOrderItem, actorID ...int64) error {
	source := strings.TrimSpace(order.Source)
	if source == "" {
		source = "manual"
	}
	dataStatus := strings.TrimSpace(order.DataStatus)
	if dataStatus == "" {
		dataStatus = "ready"
	}
	missingFields := order.AIMissingFields
	if missingFields == nil {
		missingFields = []string{}
	}
	missingRaw, err := json.Marshal(missingFields)
	if err != nil {
		return fmt.Errorf("encode AI import missing fields: %w", err)
	}

	tx, err := r.db.Begin()
	if err != nil {
		return fmt.Errorf("begin trade order: %w", err)
	}
	defer tx.Rollback()

	var sequence int64
	if err := tx.QueryRow(`SELECT nextval('trade_order_number_seq')`).Scan(&sequence); err != nil {
		return fmt.Errorf("generate trade order number: %w", err)
	}
	order.OrderNo = fmt.Sprintf("FT-%s-%06d", time.Now().Format("20060102"), sequence)
	now := time.Now()
	pricingMode := strings.TrimSpace(order.PricingMode)
	if pricingMode == "" {
		pricingMode = model.TradePricingModeItemized
	}
	deliveryScope := model.NormalizeTradeDeliveryScope(strings.TrimSpace(order.DeliveryScope))
	err = tx.QueryRow(
		`INSERT INTO trade_orders (
			order_no, customer_id, owner_id, title, stage, priority, inquiry_date, quote_deadline,
			expected_ship_date, currency, incoterm, destination_country, destination_port,
			payment_terms, payment_method, total_amount, channel_id, notes,
			source, data_status, ai_import_id, ai_source_text, ai_missing_fields, ai_import_model,
			stage_updated_at, created_at, updated_at,
			deal_date, settlement_month, shipping_address, import_key, ordoro_order_number, ordoro_account_user_id,
			pricing_mode, ordoro_gross_amount, delivery_scope
		 ) VALUES ($1,$2,$3,$4,'inquiry',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$24,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33)
		 RETURNING id`,
		order.OrderNo, order.CustomerID, order.OwnerID, order.Title, order.Priority, order.InquiryDate,
		order.QuoteDeadline, order.ExpectedShipDate, order.Currency, order.Incoterm,
		order.DestinationCountry, order.DestinationPort, order.PaymentTerms, order.PaymentMethod,
		order.TotalAmount, order.ChannelID, order.Notes,
		source, dataStatus, strings.TrimSpace(order.AIImportID), strings.TrimSpace(order.AISourceText),
		missingRaw, strings.TrimSpace(order.AIImportModel), now,
		order.DealDate, order.SettlementMonth, order.ShippingAddress, strings.TrimSpace(order.ImportKey),
		strings.TrimSpace(order.OrdoroOrderNumber), order.OrdoroAccountUserID,
		pricingMode, order.OrdoroGrossAmount, deliveryScope,
	).Scan(&order.ID)
	if err != nil {
		if strings.Contains(err.Error(), "uq_trade_orders_import_key") {
			return ErrTradeOrderAlreadyImported
		}
		return fmt.Errorf("create trade order: %w", err)
	}

	for index := range items {
		item := &items[index]
		item.OrderID = order.ID
		item.LineNo = index + 1
		err := tx.QueryRow(
			`INSERT INTO trade_order_items (
				order_id, line_no, sku, product_name, description, specification, quantity, unit,
				target_price, quoted_price, supplier_name, supplier_website_name, supplier_link,
				purchase_currency, purchase_price, weight_kg, status, created_at, updated_at
			 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'pending',$17,$17)
			 RETURNING id`,
			item.OrderID, item.LineNo, item.SKU, item.ProductName, item.Description,
			item.Specification, item.Quantity, item.Unit, item.TargetPrice,
			item.QuotedPrice, item.SupplierName, item.SupplierWebsiteName, item.SupplierLink,
			item.PurchaseCurrency, item.PurchasePrice, item.WeightKG, now,
		).Scan(&item.ID)
		if err != nil {
			return fmt.Errorf("create trade order item %d: %w", index+1, err)
		}
		item.Status = "pending"
		item.CreatedAt = now
		item.UpdatedAt = now
	}

	eventActorID := order.OwnerID
	if len(actorID) > 0 && actorID[0] > 0 {
		eventActorID = actorID[0]
	}
	snapshot, _ := json.Marshal(map[string]any{"order_no": order.OrderNo, "title": order.Title})
	if _, err := tx.Exec(
		`INSERT INTO trade_order_stage_events (order_id, from_stage, to_stage, actor_id, note, snapshot)
		 VALUES ($1, '', 'inquiry', $2, '创建询价业务单', $3)`,
		order.ID, eventActorID, snapshot,
	); err != nil {
		return fmt.Errorf("create trade stage event: %w", err)
	}
	// Do NOT promote the customer to 'cooperating' or 'active' on inquiry/quote
	// creation; customers stay in 'unconverted' until a real order is placed.
	if _, err := tx.Exec(`UPDATE trade_customers SET updated_at = $2 WHERE id = $1::bigint`, order.CustomerID, now); err != nil {
		return fmt.Errorf("touch trade customer: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit trade order: %w", err)
	}
	order.Stage = model.TradeStageInquiry
	order.DeliveryScope = deliveryScope
	order.Source = source
	order.DataStatus = dataStatus
	order.AIMissingFields = missingFields
	order.StageUpdatedAt = now
	order.CreatedAt = now
	order.UpdatedAt = now
	return nil
}

func (r *TradeRepo) AddOrderItems(orderID int64, items []model.TradeOrderItem) error {
	if orderID <= 0 || len(items) == 0 {
		return fmt.Errorf("invalid trade order items")
	}
	tx, err := r.db.Begin()
	if err != nil {
		return fmt.Errorf("begin adding trade order items: %w", err)
	}
	defer tx.Rollback()

	var lockedOrderID int64
	if err := tx.QueryRow(`SELECT id FROM trade_orders WHERE id=$1 AND deleted_at IS NULL FOR UPDATE`, orderID).Scan(&lockedOrderID); err != nil {
		return err
	}
	var nextLineNo int
	if err := tx.QueryRow(`SELECT COALESCE(MAX(line_no),0)+1 FROM trade_order_items WHERE order_id=$1`, orderID).Scan(&nextLineNo); err != nil {
		return fmt.Errorf("load next trade item line: %w", err)
	}
	now := time.Now()
	for index := range items {
		item := &items[index]
		item.OrderID = orderID
		item.LineNo = nextLineNo + index
		if err := tx.QueryRow(
			`INSERT INTO trade_order_items (
				order_id,line_no,sku,product_name,description,specification,quantity,unit,target_price,
				quoted_price,supplier_name,supplier_website_name,supplier_link,purchase_currency,purchase_price,weight_kg,
				status,created_at,updated_at
			 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'pending',$17,$17) RETURNING id`,
			item.OrderID, item.LineNo, item.SKU, item.ProductName, item.Description,
			item.Specification, item.Quantity, item.Unit, item.TargetPrice,
			item.QuotedPrice, item.SupplierName, item.SupplierWebsiteName, item.SupplierLink,
			item.PurchaseCurrency, item.PurchasePrice, item.WeightKG, now,
		).Scan(&item.ID); err != nil {
			return fmt.Errorf("add trade order item %d: %w", index+1, err)
		}
		item.Status = "pending"
		item.CreatedAt = now
		item.UpdatedAt = now
	}
	if _, err := tx.Exec(`UPDATE trade_orders SET updated_at=$2 WHERE id=$1 AND deleted_at IS NULL`, orderID, now); err != nil {
		return err
	}
	return tx.Commit()
}

func (r *TradeRepo) DeleteOrderItem(orderID, itemID int64) error {
	tx, err := r.db.Begin()
	if err != nil {
		return fmt.Errorf("begin deleting trade order item: %w", err)
	}
	defer tx.Rollback()

	var lockedOrderID int64
	if err := tx.QueryRow(
		`SELECT id FROM trade_orders WHERE id=$1 AND deleted_at IS NULL FOR UPDATE`, orderID,
	).Scan(&lockedOrderID); err != nil {
		return err
	}

	var lineNo int
	if err := tx.QueryRow(
		`SELECT line_no FROM trade_order_items WHERE id=$1 AND order_id=$2 FOR UPDATE`, itemID, orderID,
	).Scan(&lineNo); err != nil {
		return err
	}
	var itemCount int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM trade_order_items WHERE order_id=$1`, orderID).Scan(&itemCount); err != nil {
		return err
	}
	if itemCount <= 1 {
		return ErrLastTradeOrderItem
	}

	result, err := tx.Exec(`DELETE FROM trade_order_items WHERE id=$1 AND order_id=$2`, itemID, orderID)
	if err != nil {
		return fmt.Errorf("delete trade order item: %w", err)
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}

	// Move remaining lines through temporary negative values to avoid unique-key collisions.
	if _, err := tx.Exec(
		`UPDATE trade_order_items SET line_no=-line_no WHERE order_id=$1 AND line_no>$2`, orderID, lineNo,
	); err != nil {
		return fmt.Errorf("prepare trade order item renumbering: %w", err)
	}
	if _, err := tx.Exec(
		`UPDATE trade_order_items SET line_no=(-line_no)-1,updated_at=NOW() WHERE order_id=$1 AND line_no<0`, orderID,
	); err != nil {
		return fmt.Errorf("renumber trade order items: %w", err)
	}
	if _, err := tx.Exec(
		tradeRecalculateSQL, orderID,
	); err != nil {
		return fmt.Errorf("recalculate trade order after item deletion: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit deleting trade order item: %w", err)
	}
	return nil
}

func (r *TradeRepo) DeleteOrderAfterCreateFailure(orderID, ownerID int64) error {
	_, err := r.db.Exec(
		`DELETE FROM trade_orders
		 WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL`,
		orderID, ownerID,
	)
	return err
}

func (r *TradeRepo) SoftDeleteOrder(orderID, deletedBy int64) error {
	tx, err := r.db.Begin()
	if err != nil {
		return fmt.Errorf("begin deleting trade order: %w", err)
	}
	defer tx.Rollback()

	// Orders no longer create workbooks. Older orders may still reference one,
	// so keep it in the same recycle-bin lifecycle as recycle_bin_repo expects.
	var legacyWorkbookID sql.NullInt64
	var customerID int64
	if err := tx.QueryRow(
		`SELECT workbook_id, customer_id
		 FROM trade_orders
		 WHERE id = $1 AND deleted_at IS NULL
		 FOR UPDATE`, orderID,
	).Scan(&legacyWorkbookID, &customerID); err != nil {
		return err
	}

	deletedAt := time.Now()
	result, err := tx.Exec(
		`UPDATE trade_orders
		 SET deleted_at = $2, deleted_by = $3, updated_at = $2
		 WHERE id = $1 AND deleted_at IS NULL`,
		orderID, deletedAt, deletedBy,
	)
	if err != nil {
		return fmt.Errorf("delete trade order: %w", err)
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	if legacyWorkbookID.Valid {
		if _, err := tx.Exec(
			`UPDATE workbooks
			 SET deleted_at = $2,
			     deleted_by = $3,
			     updated_at = $2
			 WHERE id = $1`,
			legacyWorkbookID.Int64, deletedAt, deletedBy,
		); err != nil {
			return fmt.Errorf("delete legacy trade order workbook: %w", err)
		}
	}
	if err := syncCustomerCooperationStageSQL(tx, customerID); err != nil {
		return fmt.Errorf("sync customer cooperation stage after order delete: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit deleting trade order: %w", err)
	}
	return nil
}

const tradeOrderSelect = `
	SELECT o.id, o.order_no, o.customer_id, c.name, c.company_name, c.avatar_url,
	       o.owner_id, COALESCE(u.username, ''), o.title, o.stage, o.priority,
	       o.inquiry_date, o.quote_deadline, o.expected_ship_date, o.currency, o.incoterm,
	       o.destination_country, o.destination_port, o.payment_terms, o.payment_method, o.total_amount,
	       o.quoted_goods_amount, o.quote_exchange_rate_cny, o.freight_mode, o.quoted_freight_amount,
	       COALESCE(sh.actual_freight_currency, 'CNY'),
	       COALESCE(sh.actual_freight_amount, 0),
	       COALESCE(sh.actual_freight_to_cny_rate, 1),
	       COALESCE(sh.actual_freight_notes, ''),
	       COALESCE(sh.actual_freight_confirmed, FALSE),
	       COALESCE(sh.forwarder_hub, ''),
	       COALESCE(sh.forwarder_name, ''),
	       COALESCE(NULLIF(TRIM(sh.forwarder_status), ''), '待发货代'),
	       COALESCE(sh.domestic_carrier, ''),
	       COALESCE(sh.domestic_tracking_no, ''),
	       sh.forwarder_sent_at,
	       sh.forwarder_received_at,
	       COALESCE(sh.forwarder_notes, ''),
	       COALESCE(sh.carrier, ''),
	       COALESCE(sh.booking_no, ''),
	       COALESCE(sh.shipping_status, ''),
	       o.additional_cost_amount, o.additional_cost_notes, o.payment_fee_amount, o.credit_applied_amount,
	       o.pricing_mode, o.ordoro_gross_amount, COALESCE(NULLIF(TRIM(o.delivery_scope), ''), 'international'),
	       o.channel_id, o.notes, o.label_width_mm, o.label_height_mm,
	       o.source, o.data_status, o.ai_import_id, o.ai_source_text, o.ai_missing_fields, o.ai_import_model,
	       o.label_paper_size, o.label_paper_width_mm, o.label_paper_height_mm, o.label_orientation,
	       o.label_margin_top_mm, o.label_margin_right_mm, o.label_margin_bottom_mm, o.label_margin_left_mm,
	       o.label_gap_x_mm, o.label_gap_y_mm, o.label_content_scale, o.label_start_slot,
	       o.label_offset_x_mm, o.label_offset_y_mm, o.inspection_gallery_directory_id,
	       o.payment_gallery_directory_id, o.rework_required, o.rework_reason, o.rework_count,
	       (SELECT COUNT(*) FROM trade_order_items item WHERE item.order_id = o.id),
	       COALESCE((SELECT string_agg(preview.code, ' · ') FROM (
	           SELECT COALESCE(NULLIF(TRIM(item.sku), ''), item.product_name) AS code
	           FROM trade_order_items item WHERE item.order_id = o.id ORDER BY item.line_no, item.id LIMIT 4
	       ) preview), ''),
	       o.stage_updated_at, o.created_at, o.updated_at,
	       o.deal_date, o.settlement_month, o.shipping_address, o.import_key,
	       o.ordoro_order_number, o.ordoro_account_user_id,
	       COALESCE(o.sku_label_scene, 'null'::jsonb),
	       COALESCE(o.followup_status, ''), o.next_followup_at, o.last_followup_at,
	       COALESCE(o.last_followup_note, ''), COALESCE(o.followup_count, 0), COALESCE(o.lost_reason, ''),
	       (SELECT COUNT(*) FROM trade_supplier_quotes sq WHERE sq.order_id = o.id),
	       (SELECT COUNT(*) FROM trade_customer_quote_rounds cq WHERE cq.order_id = o.id)
	FROM (SELECT * FROM trade_orders WHERE deleted_at IS NULL) o
	JOIN trade_customers c ON c.id = o.customer_id
	LEFT JOIN users u ON u.id = o.owner_id
	LEFT JOIN trade_order_shipments sh ON sh.order_id = o.id`

func scanTradeOrder(scanner tradeRowScanner) (*model.TradeOrder, error) {
	var order model.TradeOrder
	var quoteDeadline, expectedShipDate, dealDate, forwarderSentAt, forwarderReceivedAt sql.NullTime
	var nextFollowupAt, lastFollowupAt sql.NullTime
	var channelID sql.NullInt64
	var inspectionGalleryDirectoryID, paymentGalleryDirectoryID, ordoroAccountUserID sql.NullInt64
	var aiMissingFieldsRaw []byte
	var skuLabelSceneRaw []byte
	if err := scanner.Scan(
		&order.ID, &order.OrderNo, &order.CustomerID, &order.CustomerName, &order.CustomerCompany,
		&order.CustomerAvatarURL, &order.OwnerID, &order.OwnerName, &order.Title, &order.Stage,
		&order.Priority, &order.InquiryDate, &quoteDeadline, &expectedShipDate, &order.Currency,
		&order.Incoterm, &order.DestinationCountry, &order.DestinationPort, &order.PaymentTerms,
		&order.PaymentMethod, &order.TotalAmount, &order.QuotedGoodsAmount, &order.QuoteExchangeRateCNY,
		&order.FreightMode, &order.QuotedFreightAmount, &order.ActualFreightCurrency,
		&order.ActualFreightAmount, &order.ActualFreightToCNYRate, &order.ActualFreightNotes,
		&order.ActualFreightConfirmed,
		&order.ForwarderHub, &order.ForwarderName, &order.ForwarderStatus,
		&order.DomesticCarrier, &order.DomesticTrackingNo, &forwarderSentAt, &forwarderReceivedAt,
		&order.ForwarderNotes, &order.ShippingCarrier, &order.ShippingTrackingNo, &order.ShippingStatus,
		&order.AdditionalCostAmount, &order.AdditionalCostNotes, &order.PaymentFeeAmount, &order.CreditAppliedAmount,
		&order.PricingMode, &order.OrdoroGrossAmount, &order.DeliveryScope,
		&channelID, &order.Notes,
		&order.LabelWidthMM, &order.LabelHeightMM, &order.Source, &order.DataStatus, &order.AIImportID,
		&order.AISourceText, &aiMissingFieldsRaw, &order.AIImportModel, &order.LabelPaperSize, &order.LabelPaperWidthMM,
		&order.LabelPaperHeightMM, &order.LabelOrientation, &order.LabelMarginTopMM, &order.LabelMarginRightMM,
		&order.LabelMarginBottomMM, &order.LabelMarginLeftMM, &order.LabelGapXMM, &order.LabelGapYMM,
		&order.LabelContentScale, &order.LabelStartSlot, &order.LabelOffsetXMM, &order.LabelOffsetYMM,
		&inspectionGalleryDirectoryID, &paymentGalleryDirectoryID, &order.ReworkRequired,
		&order.ReworkReason, &order.ReworkCount, &order.ItemCount, &order.SKUPreview,
		&order.StageUpdatedAt, &order.CreatedAt, &order.UpdatedAt,
		&dealDate, &order.SettlementMonth, &order.ShippingAddress, &order.ImportKey,
		&order.OrdoroOrderNumber, &ordoroAccountUserID, &skuLabelSceneRaw,
		&order.FollowupStatus, &nextFollowupAt, &lastFollowupAt,
		&order.LastFollowupNote, &order.FollowupCount, &order.LostReason,
		&order.SupplierQuoteCount, &order.CustomerQuoteCount,
	); err != nil {
		return nil, err
	}
	order.OwnerName = model.FormatTradeDisplayName(order.OwnerName, "")
	if nextFollowupAt.Valid {
		t := nextFollowupAt.Time
		order.NextFollowupAt = &t
	}
	if lastFollowupAt.Valid {
		t := lastFollowupAt.Time
		order.LastFollowupAt = &t
	}
	if forwarderSentAt.Valid {
		t := forwarderSentAt.Time
		order.ForwarderSentAt = &t
	}
	if forwarderReceivedAt.Valid {
		t := forwarderReceivedAt.Time
		order.ForwarderReceivedAt = &t
	}
	if ordoroAccountUserID.Valid {
		order.OrdoroAccountUserID = &ordoroAccountUserID.Int64
	}
	if dealDate.Valid {
		order.DealDate = &dealDate.Time
	}
	if quoteDeadline.Valid {
		order.QuoteDeadline = &quoteDeadline.Time
	}
	if expectedShipDate.Valid {
		order.ExpectedShipDate = &expectedShipDate.Time
	}
	if channelID.Valid {
		order.ChannelID = &channelID.Int64
	}
	if inspectionGalleryDirectoryID.Valid {
		order.InspectionGalleryDirectoryID = &inspectionGalleryDirectoryID.Int64
	}
	if paymentGalleryDirectoryID.Valid {
		order.PaymentGalleryDirectoryID = &paymentGalleryDirectoryID.Int64
	}
	order.AIMissingFields = []string{}
	if len(aiMissingFieldsRaw) > 0 {
		_ = json.Unmarshal(aiMissingFieldsRaw, &order.AIMissingFields)
	}
	if trimmedScene := strings.TrimSpace(string(skuLabelSceneRaw)); trimmedScene != "" && trimmedScene != "null" {
		order.SKULabelScene = json.RawMessage(trimmedScene)
	}
	return &order, nil
}

func (r *TradeRepo) GetOrderByAIImportID(importID string, userID int64, isAdmin bool) (*model.TradeOrder, error) {
	query := tradeOrderSelect + ` WHERE o.ai_import_id = $1 AND ($2 OR o.owner_id = $3)`
	return scanTradeOrder(r.db.QueryRow(query, strings.TrimSpace(importID), isAdmin, userID))
}

func (r *TradeRepo) SetOrderAIImportMetadata(orderID int64, importID, sourceText, importModel string, missingFields []string) error {
	if missingFields == nil {
		missingFields = []string{}
	}
	missingRaw, err := json.Marshal(missingFields)
	if err != nil {
		return err
	}
	status := "ready"
	if len(missingFields) > 0 {
		status = "incomplete"
	}
	result, err := r.db.Exec(
		`UPDATE trade_orders SET source='ai_import',data_status=$2,ai_import_id=$3,
		 ai_source_text=$4,ai_missing_fields=$5,ai_import_model=$6,updated_at=NOW()
		 WHERE id=$1 AND deleted_at IS NULL`,
		orderID, status, strings.TrimSpace(importID), strings.TrimSpace(sourceText), missingRaw, strings.TrimSpace(importModel),
	)
	if err != nil {
		return err
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *TradeRepo) CompleteAIImport(orderID int64) error {
	result, err := r.db.Exec(
		`UPDATE trade_orders
		 SET data_status='ready', ai_missing_fields='[]'::jsonb, updated_at=NOW()
		 WHERE id=$1 AND deleted_at IS NULL AND source='ai_import'`,
		orderID,
	)
	if err != nil {
		return err
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *TradeRepo) UpdateImportedOrderCommercials(orderID int64, currency string, freightAmount float64, notes string) error {
	freightMode := "customer_forwarder"
	if freightAmount > 0 {
		freightMode = "quoted"
	}
	result, err := r.db.Exec(
		`UPDATE trade_orders SET currency=$2,freight_mode=$3,quoted_freight_amount=$4,
		 notes=$5,updated_at=NOW() WHERE id=$1 AND deleted_at IS NULL`,
		orderID, strings.ToUpper(strings.TrimSpace(currency)), freightMode, freightAmount, strings.TrimSpace(notes),
	)
	if err != nil {
		return err
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return r.RecalculateOrderTotal(orderID)
}

const tradeOrderListSelect = `
	SELECT o.id, o.order_no, o.customer_id, c.name, c.company_name, c.avatar_url,
	       o.owner_id, COALESCE(u.username, ''), o.title, o.stage, o.priority,
	       o.inquiry_date, o.quote_deadline, o.expected_ship_date, o.currency, o.incoterm,
	       o.destination_country, o.destination_port, o.payment_terms, o.payment_method, o.total_amount,
	       o.quoted_goods_amount, o.quote_exchange_rate_cny, o.freight_mode, o.quoted_freight_amount,
	       COALESCE(sh.actual_freight_currency, 'CNY'),
	       COALESCE(sh.actual_freight_amount, 0),
	       COALESCE(sh.actual_freight_to_cny_rate, 1),
	       COALESCE(sh.actual_freight_notes, ''),
	       COALESCE(sh.actual_freight_confirmed, FALSE),
	       COALESCE(sh.forwarder_hub, ''),
	       COALESCE(sh.forwarder_name, ''),
	       COALESCE(NULLIF(TRIM(sh.forwarder_status), ''), '待发货代'),
	       COALESCE(sh.domestic_carrier, ''),
	       COALESCE(sh.domestic_tracking_no, ''),
	       sh.forwarder_sent_at,
	       sh.forwarder_received_at,
	       COALESCE(sh.forwarder_notes, ''),
	       COALESCE(sh.carrier, ''),
	       COALESCE(sh.booking_no, ''),
	       COALESCE(sh.shipping_status, ''),
	       o.additional_cost_amount, o.additional_cost_notes, o.payment_fee_amount, o.credit_applied_amount,
	       o.pricing_mode, o.ordoro_gross_amount, COALESCE(NULLIF(TRIM(o.delivery_scope), ''), 'international'),
	       o.channel_id, o.notes, o.label_width_mm, o.label_height_mm,
	       o.source, o.data_status, o.ai_import_id, o.ai_source_text, o.ai_missing_fields, o.ai_import_model,
	       o.label_paper_size, o.label_paper_width_mm, o.label_paper_height_mm, o.label_orientation,
	       o.label_margin_top_mm, o.label_margin_right_mm, o.label_margin_bottom_mm, o.label_margin_left_mm,
	       o.label_gap_x_mm, o.label_gap_y_mm, o.label_content_scale, o.label_start_slot,
	       o.label_offset_x_mm, o.label_offset_y_mm, o.inspection_gallery_directory_id,
	       o.payment_gallery_directory_id, o.rework_required, o.rework_reason, o.rework_count,
	       0::bigint, '',
	       o.stage_updated_at, o.created_at, o.updated_at,
	       o.deal_date, o.settlement_month, o.shipping_address, o.import_key,
	       o.ordoro_order_number, o.ordoro_account_user_id,
	       COALESCE(o.sku_label_scene, 'null'::jsonb),
	       COALESCE(o.followup_status, ''), o.next_followup_at, o.last_followup_at,
	       COALESCE(o.last_followup_note, ''), COALESCE(o.followup_count, 0), COALESCE(o.lost_reason, ''),
	       COALESCE(sqc.cnt, 0),
	       COALESCE(cqc.cnt, 0)
	FROM trade_orders o
	JOIN trade_customers c ON c.id = o.customer_id
	LEFT JOIN users u ON u.id = o.owner_id
	LEFT JOIN trade_order_shipments sh ON sh.order_id = o.id
	LEFT JOIN (SELECT order_id, COUNT(*)::int AS cnt FROM trade_supplier_quotes GROUP BY order_id) sqc ON sqc.order_id = o.id
	LEFT JOIN (SELECT order_id, COUNT(*)::int AS cnt FROM trade_customer_quote_rounds GROUP BY order_id) cqc ON cqc.order_id = o.id`

func (r *TradeRepo) ListOrders(userID int64, isAdmin bool, filter model.TradeOrderFilter) ([]model.TradeOrder, error) {
	return r.ListOrdersScoped(userID, isAdmin, nil, filter)
}

func (r *TradeRepo) ListOrdersScoped(userID int64, canViewAll bool, stages []string, filter model.TradeOrderFilter) ([]model.TradeOrder, error) {
	query := tradeOrderListSelect + `
		WHERE o.deleted_at IS NULL
		  AND ($1 OR o.owner_id = $2 OR o.stage = ANY($3))
		  AND ($4::text = '' OR o.stage = $4::text)
		  AND ($5::bigint = 0 OR o.customer_id = $5::bigint)
		  AND ($6 = '' OR o.order_no ILIKE '%' || $6 || '%'
		       OR (($1 OR o.owner_id = $2) AND CONCAT_WS(' ', o.title, c.name, c.company_name, o.destination_country, o.destination_port, o.shipping_address) ILIKE '%' || $6 || '%')
		       OR EXISTS (
		           SELECT 1
		           FROM trade_order_items search_item
		           WHERE search_item.order_id = o.id
		             AND (
		                 CONCAT_WS(' ', search_item.sku, search_item.product_name, search_item.description, search_item.specification) ILIKE '%' || $6 || '%'
		                 OR ($9 AND CONCAT_WS(' ', COALESCE(search_item.supplier_name, ''), COALESCE(search_item.workflow_data->>'supplier_tracking_no', ''), COALESCE(search_item.workflow_data->>'purchase_order_no', '')) ILIKE '%' || $6 || '%')
		             )
		       )
		       OR EXISTS (
		           SELECT 1 FROM trade_order_parcels search_parcel
		           WHERE search_parcel.order_id = o.id
		             AND CONCAT_WS(' ', search_parcel.tracking_no, search_parcel.carrier, search_parcel.forwarder_hub) ILIKE '%' || $6 || '%'
		       )
		       OR CONCAT_WS(' ', COALESCE(sh.forwarder_hub, ''), COALESCE(sh.forwarder_name, ''), COALESCE(sh.domestic_carrier, ''), COALESCE(sh.domestic_tracking_no, ''), COALESCE(sh.carrier, ''), COALESCE(sh.booking_no, '')) ILIKE '%' || $6 || '%')
		  AND (
		      $8::text = ''
		      OR ($8::text = 'quotes' AND (o.stage IN ('inquiry', 'supplier_quote', 'quotation') OR (o.stage = 'cancelled' AND o.deal_date IS NULL)))
		      OR ($8::text = 'orders' AND o.stage NOT IN ('inquiry', 'supplier_quote', 'quotation') AND NOT (o.stage = 'cancelled' AND o.deal_date IS NULL))
		  )
		  AND ($7::text = '' OR ($8::text = 'quotes' AND TO_CHAR(o.inquiry_date, 'YYYY-MM') = $7::text) OR ($8::text <> 'quotes' AND o.settlement_month = $7::text))
		ORDER BY CASE WHEN o.stage IN ('completed', 'cancelled') THEN 1 ELSE 0 END,
		         o.updated_at DESC, o.id DESC
		LIMIT 2000`
	rows, err := r.db.Query(
		query, canViewAll, userID, pq.Array(stages), strings.TrimSpace(filter.Stage),
		filter.CustomerID, strings.TrimSpace(filter.Search), strings.TrimSpace(filter.SettlementMonth),
		strings.ToLower(strings.TrimSpace(filter.Kind)), filter.CanSearchSupplier,
	)
	if err != nil {
		return nil, fmt.Errorf("list trade orders: %w", err)
	}
	defer rows.Close()
	orders := make([]model.TradeOrder, 0)
	for rows.Next() {
		order, err := scanTradeOrder(rows)
		if err != nil {
			return nil, fmt.Errorf("scan trade order: %w", err)
		}
		orders = append(orders, *order)
	}
	return orders, rows.Err()
}

func (r *TradeRepo) GetOrder(orderID, userID int64, isAdmin bool) (*model.TradeOrder, error) {
	query := tradeOrderSelect + ` WHERE o.id = $1 AND ($2 OR o.owner_id = $3)`
	order, err := scanTradeOrder(r.db.QueryRow(query, orderID, isAdmin, userID))
	if err != nil {
		return nil, err
	}
	return order, nil
}

// GetOrderDetailHeader loads a single non-deleted order together with its
// embedded shipment row in one direct PK lookup without any correlated
// subqueries (ItemCount, SKUPreview, SupplierQuoteCount, and CustomerQuoteCount
// are derived in memory after hydrating the child collections in parallel).
func (r *TradeRepo) GetOrderDetailHeader(orderID int64) (*model.TradeOrder, error) {
	const query = `
		SELECT o.id, o.order_no, o.customer_id, c.name, c.company_name, c.avatar_url,
		       o.owner_id, COALESCE(u.username, ''), o.title, o.stage, o.priority,
		       o.inquiry_date, o.quote_deadline, o.expected_ship_date, o.currency, o.incoterm,
		       o.destination_country, o.destination_port, o.payment_terms, o.payment_method, o.total_amount,
		       o.quoted_goods_amount, o.quote_exchange_rate_cny, o.freight_mode, o.quoted_freight_amount,
		       COALESCE(sh.actual_freight_currency, 'CNY'),
		       COALESCE(sh.actual_freight_amount, 0),
		       COALESCE(sh.actual_freight_to_cny_rate, 1),
		       COALESCE(sh.actual_freight_notes, ''),
		       COALESCE(sh.actual_freight_confirmed, FALSE),
		       COALESCE(sh.forwarder_hub, ''),
		       COALESCE(sh.forwarder_name, ''),
		       COALESCE(NULLIF(TRIM(sh.forwarder_status), ''), '待发货代'),
		       COALESCE(sh.domestic_carrier, ''),
		       COALESCE(sh.domestic_tracking_no, ''),
		       sh.forwarder_sent_at,
		       sh.forwarder_received_at,
		       COALESCE(sh.forwarder_notes, ''),
		       COALESCE(sh.carrier, ''),
		       COALESCE(sh.booking_no, ''),
		       COALESCE(sh.shipping_status, ''),
		       o.additional_cost_amount, o.additional_cost_notes, o.payment_fee_amount, o.credit_applied_amount,
		       o.pricing_mode, o.ordoro_gross_amount, COALESCE(NULLIF(TRIM(o.delivery_scope), ''), 'international'),
		       o.channel_id, o.notes, o.label_width_mm, o.label_height_mm,
		       o.source, o.data_status, o.ai_import_id, o.ai_source_text, o.ai_missing_fields, o.ai_import_model,
		       o.label_paper_size, o.label_paper_width_mm, o.label_paper_height_mm, o.label_orientation,
		       o.label_margin_top_mm, o.label_margin_right_mm, o.label_margin_bottom_mm, o.label_margin_left_mm,
		       o.label_gap_x_mm, o.label_gap_y_mm, o.label_content_scale, o.label_start_slot,
		       o.label_offset_x_mm, o.label_offset_y_mm, o.inspection_gallery_directory_id,
		       o.payment_gallery_directory_id, o.rework_required, o.rework_reason, o.rework_count,
		       o.stage_updated_at, o.created_at, o.updated_at,
		       o.deal_date, o.settlement_month, o.shipping_address, o.import_key,
		       o.ordoro_order_number, o.ordoro_account_user_id,
		       COALESCE(o.sku_label_scene, 'null'::jsonb),
		       COALESCE(o.followup_status, ''), o.next_followup_at, o.last_followup_at,
		       COALESCE(o.last_followup_note, ''), COALESCE(o.followup_count, 0), COALESCE(o.lost_reason, ''),
		       sh.order_id, COALESCE(sh.vessel_flight, ''), sh.etd, sh.eta, COALESCE(sh.bl_no, ''),
		       COALESCE(sh.notes, ''), sh.updated_at
		  FROM trade_orders o
		  JOIN trade_customers c ON c.id = o.customer_id
		  LEFT JOIN users u ON u.id = o.owner_id
		  LEFT JOIN trade_order_shipments sh ON sh.order_id = o.id
		 WHERE o.id = $1 AND o.deleted_at IS NULL`

	var order model.TradeOrder
	var quoteDeadline, expectedShipDate, dealDate, forwarderSentAt, forwarderReceivedAt sql.NullTime
	var nextFollowupAt, lastFollowupAt sql.NullTime
	var channelID sql.NullInt64
	var inspectionGalleryDirectoryID, paymentGalleryDirectoryID, ordoroAccountUserID sql.NullInt64
	var aiMissingFieldsRaw, skuLabelSceneRaw []byte
	var shOrderID sql.NullInt64
	var shVesselFlight, shBLNo, shNotes string
	var shETD, shETA, shUpdatedAt sql.NullTime

	if err := r.db.QueryRow(query, orderID).Scan(
		&order.ID, &order.OrderNo, &order.CustomerID, &order.CustomerName, &order.CustomerCompany,
		&order.CustomerAvatarURL, &order.OwnerID, &order.OwnerName, &order.Title, &order.Stage,
		&order.Priority, &order.InquiryDate, &quoteDeadline, &expectedShipDate, &order.Currency,
		&order.Incoterm, &order.DestinationCountry, &order.DestinationPort, &order.PaymentTerms,
		&order.PaymentMethod, &order.TotalAmount, &order.QuotedGoodsAmount, &order.QuoteExchangeRateCNY,
		&order.FreightMode, &order.QuotedFreightAmount, &order.ActualFreightCurrency,
		&order.ActualFreightAmount, &order.ActualFreightToCNYRate, &order.ActualFreightNotes,
		&order.ActualFreightConfirmed,
		&order.ForwarderHub, &order.ForwarderName, &order.ForwarderStatus,
		&order.DomesticCarrier, &order.DomesticTrackingNo, &forwarderSentAt, &forwarderReceivedAt,
		&order.ForwarderNotes, &order.ShippingCarrier, &order.ShippingTrackingNo, &order.ShippingStatus,
		&order.AdditionalCostAmount, &order.AdditionalCostNotes, &order.PaymentFeeAmount, &order.CreditAppliedAmount,
		&order.PricingMode, &order.OrdoroGrossAmount, &order.DeliveryScope,
		&channelID, &order.Notes,
		&order.LabelWidthMM, &order.LabelHeightMM, &order.Source, &order.DataStatus, &order.AIImportID,
		&order.AISourceText, &aiMissingFieldsRaw, &order.AIImportModel, &order.LabelPaperSize, &order.LabelPaperWidthMM,
		&order.LabelPaperHeightMM, &order.LabelOrientation, &order.LabelMarginTopMM, &order.LabelMarginRightMM,
		&order.LabelMarginBottomMM, &order.LabelMarginLeftMM, &order.LabelGapXMM, &order.LabelGapYMM,
		&order.LabelContentScale, &order.LabelStartSlot, &order.LabelOffsetXMM, &order.LabelOffsetYMM,
		&inspectionGalleryDirectoryID, &paymentGalleryDirectoryID, &order.ReworkRequired,
		&order.ReworkReason, &order.ReworkCount,
		&order.StageUpdatedAt, &order.CreatedAt, &order.UpdatedAt,
		&dealDate, &order.SettlementMonth, &order.ShippingAddress, &order.ImportKey,
		&order.OrdoroOrderNumber, &ordoroAccountUserID, &skuLabelSceneRaw,
		&order.FollowupStatus, &nextFollowupAt, &lastFollowupAt,
		&order.LastFollowupNote, &order.FollowupCount, &order.LostReason,
		&shOrderID, &shVesselFlight, &shETD, &shETA, &shBLNo, &shNotes, &shUpdatedAt,
	); err != nil {
		return nil, err
	}
	order.OwnerName = model.FormatTradeDisplayName(order.OwnerName, "")
	if nextFollowupAt.Valid {
		t := nextFollowupAt.Time
		order.NextFollowupAt = &t
	}
	if lastFollowupAt.Valid {
		t := lastFollowupAt.Time
		order.LastFollowupAt = &t
	}
	if forwarderSentAt.Valid {
		t := forwarderSentAt.Time
		order.ForwarderSentAt = &t
	}
	if forwarderReceivedAt.Valid {
		t := forwarderReceivedAt.Time
		order.ForwarderReceivedAt = &t
	}
	if ordoroAccountUserID.Valid {
		order.OrdoroAccountUserID = &ordoroAccountUserID.Int64
	}
	if dealDate.Valid {
		order.DealDate = &dealDate.Time
	}
	if quoteDeadline.Valid {
		order.QuoteDeadline = &quoteDeadline.Time
	}
	if expectedShipDate.Valid {
		order.ExpectedShipDate = &expectedShipDate.Time
	}
	if channelID.Valid {
		order.ChannelID = &channelID.Int64
	}
	if inspectionGalleryDirectoryID.Valid {
		order.InspectionGalleryDirectoryID = &inspectionGalleryDirectoryID.Int64
	}
	if paymentGalleryDirectoryID.Valid {
		order.PaymentGalleryDirectoryID = &paymentGalleryDirectoryID.Int64
	}
	order.AIMissingFields = []string{}
	if len(aiMissingFieldsRaw) > 0 {
		_ = json.Unmarshal(aiMissingFieldsRaw, &order.AIMissingFields)
	}
	if trimmedScene := strings.TrimSpace(string(skuLabelSceneRaw)); trimmedScene != "" && trimmedScene != "null" {
		order.SKULabelScene = json.RawMessage(trimmedScene)
	}
	if shOrderID.Valid {
		shipment := &model.TradeShipment{
			OrderID:                shOrderID.Int64,
			BookingNo:              order.ShippingTrackingNo,
			Carrier:                order.ShippingCarrier,
			VesselFlight:           shVesselFlight,
			BLNo:                   shBLNo,
			ShippingStatus:         order.ShippingStatus,
			ForwarderHub:           order.ForwarderHub,
			ForwarderName:          order.ForwarderName,
			ForwarderStatus:        order.ForwarderStatus,
			DomesticCarrier:        order.DomesticCarrier,
			DomesticTrackingNo:     order.DomesticTrackingNo,
			ForwarderSentAt:        order.ForwarderSentAt,
			ForwarderReceivedAt:    order.ForwarderReceivedAt,
			ForwarderNotes:         order.ForwarderNotes,
			ActualFreightCurrency:  order.ActualFreightCurrency,
			ActualFreightAmount:    order.ActualFreightAmount,
			ActualFreightToCNYRate: order.ActualFreightToCNYRate,
			ActualFreightNotes:     order.ActualFreightNotes,
			ActualFreightConfirmed: order.ActualFreightConfirmed,
			Notes:                  shNotes,
		}
		if shETD.Valid {
			t := shETD.Time
			shipment.ETD = &t
		}
		if shETA.Valid {
			t := shETA.Time
			shipment.ETA = &t
		}
		if shUpdatedAt.Valid {
			shipment.UpdatedAt = shUpdatedAt.Time
		}
		order.Shipment = shipment
	}
	return &order, nil
}

func (r *TradeRepo) ListOrderItems(orderID int64) ([]model.TradeOrderItem, error) {
	rows, err := r.db.Query(tradeOrderItemSelect+` WHERE order_id = $1 ORDER BY line_no, id`, orderID)
	if err != nil {
		return nil, fmt.Errorf("list trade order items: %w", err)
	}
	defer rows.Close()
	items := make([]model.TradeOrderItem, 0)
	for rows.Next() {
		item, err := scanTradeOrderItem(rows)
		if err != nil {
			return nil, fmt.Errorf("scan trade order item: %w", err)
		}
		items = append(items, *item)
	}
	return items, rows.Err()
}

func (r *TradeRepo) ListOrderItemsByOrderIDs(orderIDs []int64) (map[int64][]model.TradeOrderItem, error) {
	result := make(map[int64][]model.TradeOrderItem, len(orderIDs))
	if len(orderIDs) == 0 {
		return result, nil
	}
	rows, err := r.db.Query(
		tradeOrderItemSelect+` WHERE order_id = ANY($1) ORDER BY order_id, line_no, id`,
		pq.Array(orderIDs),
	)
	if err != nil {
		return nil, fmt.Errorf("list trade order items by ids: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		item, err := scanTradeOrderItem(rows)
		if err != nil {
			return nil, fmt.Errorf("scan trade order item: %w", err)
		}
		result[item.OrderID] = append(result[item.OrderID], *item)
	}
	return result, rows.Err()
}

func (r *TradeRepo) ListOrdersForProfit() ([]model.TradeOrder, error) {
	rows, err := r.db.Query(tradeOrderSelect + ` ORDER BY o.updated_at DESC, o.id DESC`)
	if err != nil {
		return nil, fmt.Errorf("list profit orders: %w", err)
	}
	defer rows.Close()
	orders := make([]model.TradeOrder, 0)
	for rows.Next() {
		order, err := scanTradeOrder(rows)
		if err != nil {
			return nil, fmt.Errorf("scan profit order: %w", err)
		}
		orders = append(orders, *order)
	}
	return orders, rows.Err()
}

// ListOrdersForBossReport is a lean, index-backed query with ZERO correlated subqueries
// and only profit/boss columns, bounded to the target settlement months + active pipeline.
func (r *TradeRepo) ListOrdersForBossReport(settlementMonths []string) ([]model.TradeOrder, error) {
	query := `
		SELECT o.id, o.order_no, o.customer_id, c.name, c.company_name,
		       o.owner_id, COALESCE(u.username, ''), o.title, o.stage,
		       COALESCE(NULLIF(TRIM(o.delivery_scope), ''), 'international'),
		       o.currency, o.total_amount, o.quoted_goods_amount, o.quote_exchange_rate_cny,
		       o.freight_mode, o.quoted_freight_amount,
		       COALESCE(sh.actual_freight_currency, 'CNY'),
		       COALESCE(sh.actual_freight_amount, 0),
		       COALESCE(sh.actual_freight_to_cny_rate, 1),
		       COALESCE(sh.actual_freight_notes, ''),
		       COALESCE(sh.actual_freight_confirmed, FALSE),
		       o.additional_cost_amount, o.additional_cost_notes, o.payment_fee_amount, o.credit_applied_amount,
		       o.pricing_mode, o.ordoro_gross_amount,
		       o.notes, o.source, o.ai_import_id,
		       o.stage_updated_at, o.created_at, o.updated_at,
		       o.deal_date, o.settlement_month, o.ordoro_order_number
		  FROM trade_orders o
		  JOIN trade_customers c ON c.id = o.customer_id
		  LEFT JOIN users u ON u.id = o.owner_id
		  LEFT JOIN trade_order_shipments sh ON sh.order_id = o.id
		 WHERE o.deleted_at IS NULL
		   AND o.stage <> 'cancelled'
		   AND (o.stage <> 'completed' OR COALESCE(o.settlement_month, '') = '' OR o.settlement_month = ANY($1))
		 ORDER BY o.updated_at DESC, o.id DESC`
	rows, err := r.db.Query(query, pq.Array(settlementMonths))
	if err != nil {
		return nil, fmt.Errorf("list boss report orders: %w", err)
	}
	defer rows.Close()
	orders := make([]model.TradeOrder, 0, 256)
	for rows.Next() {
		var order model.TradeOrder
		var dealDate sql.NullTime
		if scanErr := rows.Scan(
			&order.ID, &order.OrderNo, &order.CustomerID, &order.CustomerName, &order.CustomerCompany,
			&order.OwnerID, &order.OwnerName, &order.Title, &order.Stage,
			&order.DeliveryScope,
			&order.Currency, &order.TotalAmount, &order.QuotedGoodsAmount, &order.QuoteExchangeRateCNY,
			&order.FreightMode, &order.QuotedFreightAmount,
			&order.ActualFreightCurrency, &order.ActualFreightAmount, &order.ActualFreightToCNYRate,
			&order.ActualFreightNotes, &order.ActualFreightConfirmed,
			&order.AdditionalCostAmount, &order.AdditionalCostNotes, &order.PaymentFeeAmount, &order.CreditAppliedAmount,
			&order.PricingMode, &order.OrdoroGrossAmount,
			&order.Notes, &order.Source, &order.AIImportID,
			&order.StageUpdatedAt, &order.CreatedAt, &order.UpdatedAt,
			&dealDate, &order.SettlementMonth, &order.OrdoroOrderNumber,
		); scanErr != nil {
			return nil, fmt.Errorf("scan boss report order: %w", scanErr)
		}
		if dealDate.Valid {
			t := dealDate.Time
			order.DealDate = &t
		}
		orders = append(orders, order)
	}
	return orders, rows.Err()
}

// ListAvailableSettlementYears returns all years that contain non-deleted orders,
// avoiding full-table order hydration just to populate the year selector.
func (r *TradeRepo) ListAvailableSettlementYears() ([]int, error) {
	rows, err := r.db.Query(`
		SELECT DISTINCT y::INT FROM (
		    SELECT LEFT(settlement_month, 4)::INT AS y
		      FROM trade_orders
		     WHERE deleted_at IS NULL AND stage <> 'cancelled' AND LENGTH(COALESCE(settlement_month, '')) >= 4
		    UNION
		    SELECT EXTRACT(YEAR FROM COALESCE(deal_date, stage_updated_at, created_at))::INT AS y
		      FROM trade_orders
		     WHERE deleted_at IS NULL AND stage <> 'cancelled'
		) years
		WHERE y BETWEEN 2000 AND 2200
		ORDER BY y DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	years := make([]int, 0, 8)
	for rows.Next() {
		var y int
		if scanErr := rows.Scan(&y); scanErr != nil {
			return nil, scanErr
		}
		years = append(years, y)
	}
	return years, rows.Err()
}

// ListCustomerCreditBalancesSummary aggregates net outstanding customer store-credit balances by currency.
func (r *TradeRepo) ListCustomerCreditBalancesSummary() ([]model.TradeBossCreditSummary, error) {
	rows, err := r.db.Query(`
		WITH per_customer AS (
		    SELECT customer_id, UPPER(COALESCE(NULLIF(TRIM(currency), ''), 'USD')) AS currency,
		           SUM(CASE WHEN direction = 'credit' THEN amount ELSE -amount END) AS balance
		      FROM trade_customer_credit_entries
		     GROUP BY customer_id, UPPER(COALESCE(NULLIF(TRIM(currency), ''), 'USD'))
		    HAVING SUM(CASE WHEN direction = 'credit' THEN amount ELSE -amount END) > 0.005
		)
		SELECT currency, COUNT(*)::BIGINT, ROUND(SUM(balance)::numeric, 2)::FLOAT8
		  FROM per_customer
		 GROUP BY currency
		 ORDER BY currency ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]model.TradeBossCreditSummary, 0, 4)
	for rows.Next() {
		var item model.TradeBossCreditSummary
		if scanErr := rows.Scan(&item.Currency, &item.CustomerCount, &item.Balance); scanErr != nil {
			return nil, scanErr
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (r *TradeRepo) ListAllOrderItems() ([]model.TradeOrderItem, error) {
	rows, err := r.db.Query(tradeOrderItemSelect + `
		WHERE EXISTS (
			SELECT 1 FROM trade_orders active_order
			WHERE active_order.id = trade_order_items.order_id
			  AND active_order.deleted_at IS NULL
		)
		ORDER BY order_id, line_no, id`)
	if err != nil {
		return nil, fmt.Errorf("list all trade order items: %w", err)
	}
	defer rows.Close()
	items := make([]model.TradeOrderItem, 0)
	for rows.Next() {
		item, err := scanTradeOrderItem(rows)
		if err != nil {
			return nil, fmt.Errorf("scan trade order item: %w", err)
		}
		items = append(items, *item)
	}
	return items, rows.Err()
}

func (r *TradeRepo) ListOrderEvents(orderID int64) ([]model.TradeOrderStageEvent, error) {
	rows, err := r.db.Query(
		`SELECT event.id, event.order_id, event.from_stage, event.to_stage, event.actor_id,
		        COALESCE(u.username, ''), event.note, event.snapshot, event.created_at
		 FROM trade_order_stage_events event
		 LEFT JOIN users u ON u.id = event.actor_id
		 WHERE event.order_id = $1 ORDER BY event.created_at, event.id`, orderID,
	)
	if err != nil {
		return nil, fmt.Errorf("list trade stage events: %w", err)
	}
	defer rows.Close()
	events := make([]model.TradeOrderStageEvent, 0)
	for rows.Next() {
		var event model.TradeOrderStageEvent
		var actorID sql.NullInt64
		var snapshotRaw []byte
		if err := rows.Scan(
			&event.ID, &event.OrderID, &event.FromStage, &event.ToStage, &actorID,
			&event.ActorName, &event.Note, &snapshotRaw, &event.CreatedAt,
		); err != nil {
			return nil, fmt.Errorf("scan trade stage event: %w", err)
		}
		if actorID.Valid {
			event.ActorID = &actorID.Int64
		}
		event.Snapshot = map[string]any{}
		if len(snapshotRaw) > 0 {
			_ = json.Unmarshal(snapshotRaw, &event.Snapshot)
		}
		events = append(events, event)
	}
	return events, rows.Err()
}

func (r *TradeRepo) AdvanceOrder(orderID, userID int64, isAdmin bool, expectedStage, nextStage, note string) error {
	tx, err := r.db.Begin()
	if err != nil {
		return fmt.Errorf("begin advancing trade order: %w", err)
	}
	defer tx.Rollback()
	var ownerID, customerID int64
	var orderNo, title, currentStage string
	if err := tx.QueryRow(
		`SELECT owner_id, customer_id, order_no, title, stage
		 FROM trade_orders WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, orderID,
	).Scan(&ownerID, &customerID, &orderNo, &title, &currentStage); err != nil {
		return err
	}
	if !isAdmin && ownerID != userID {
		return sql.ErrNoRows
	}
	if currentStage != expectedStage {
		return fmt.Errorf("trade order stage changed from %s to %s", expectedStage, currentStage)
	}
	now := time.Now()
	if _, err := tx.Exec(
		`UPDATE trade_orders SET stage = $2, stage_updated_at = $3, updated_at = $3
		 WHERE id = $1 AND deleted_at IS NULL`,
		orderID, nextStage, now,
	); err != nil {
		return fmt.Errorf("advance trade order: %w", err)
	}
	snapshot, _ := json.Marshal(map[string]any{"order_no": orderNo, "title": title})
	if _, err := tx.Exec(
		`INSERT INTO trade_order_stage_events (order_id, from_stage, to_stage, actor_id, note, snapshot)
		 VALUES ($1,$2,$3,$4,$5,$6)`,
		orderID, currentStage, nextStage, userID, strings.TrimSpace(note), snapshot,
	); err != nil {
		return fmt.Errorf("record trade stage event: %w", err)
	}
	if isTradeRealOrderStage(nextStage) {
		if err := r.PromoteCustomerToCooperatingTx(tx, customerID, now); err != nil {
			return err
		}
	} else if nextStage == model.TradeStageCancelled || isTradeRealOrderStage(currentStage) {
		if err := syncCustomerCooperationStageSQL(tx, customerID); err != nil {
			return fmt.Errorf("sync customer cooperation stage after transition: %w", err)
		}
	}
	return tx.Commit()
}

func (r *TradeRepo) GetOrderItem(orderID, itemID int64) (*model.TradeOrderItem, error) {
	return scanTradeOrderItem(r.db.QueryRow(tradeOrderItemSelect+` WHERE order_id = $1 AND id = $2`, orderID, itemID))
}

func (r *TradeRepo) OrderItemBelongsToOrder(orderID, itemID int64) (bool, error) {
	var exists bool
	err := r.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM trade_order_items WHERE order_id=$1 AND id=$2)`, orderID, itemID).Scan(&exists)
	return exists, err
}

// SaveOrderItem upserts a complete order item row keyed by (order_id, line_no).
func (r *TradeRepo) SaveOrderItem(item *model.TradeOrderItem) error {
	if item == nil || item.OrderID <= 0 || item.LineNo <= 0 {
		return fmt.Errorf("invalid trade order item")
	}
	if strings.TrimSpace(item.ProductName) == "" && strings.TrimSpace(item.SKU) == "" {
		return fmt.Errorf("trade order item %d has neither SKU nor product name", item.LineNo)
	}
	workflowData := item.WorkflowData
	if workflowData == nil {
		workflowData = map[string]any{}
	}
	workflowRaw, err := json.Marshal(workflowData)
	if err != nil {
		return fmt.Errorf("marshal trade item workflow data: %w", err)
	}
	_, err = r.db.Exec(
		`INSERT INTO trade_order_items (
			order_id,line_no,sku,product_name,description,specification,quantity,unit,target_price,
			quoted_price,supplier_name,supplier_website_name,supplier_link,purchase_currency,purchase_price,weight_kg,received_quantity,accepted_quantity,packed_quantity,
			carton_count,hs_code,gross_weight,net_weight,status,workflow_data,freight_amount,
			cancelled_quantity,cancel_settlement,cancel_freight_refund,cancel_reason,created_at,updated_at
		 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,NOW(),NOW())
		 ON CONFLICT(order_id,line_no) DO UPDATE SET
			sku=EXCLUDED.sku,product_name=EXCLUDED.product_name,description=EXCLUDED.description,
			specification=EXCLUDED.specification,quantity=EXCLUDED.quantity,unit=EXCLUDED.unit,
			target_price=EXCLUDED.target_price,quoted_price=EXCLUDED.quoted_price,
			supplier_name=EXCLUDED.supplier_name,supplier_website_name=EXCLUDED.supplier_website_name,supplier_link=EXCLUDED.supplier_link,purchase_currency=EXCLUDED.purchase_currency,purchase_price=EXCLUDED.purchase_price,weight_kg=EXCLUDED.weight_kg,
			received_quantity=EXCLUDED.received_quantity,accepted_quantity=EXCLUDED.accepted_quantity,
			packed_quantity=EXCLUDED.packed_quantity,carton_count=EXCLUDED.carton_count,
			hs_code=EXCLUDED.hs_code,gross_weight=EXCLUDED.gross_weight,net_weight=EXCLUDED.net_weight,
			status=EXCLUDED.status,workflow_data=EXCLUDED.workflow_data,freight_amount=EXCLUDED.freight_amount,
			cancelled_quantity=EXCLUDED.cancelled_quantity,cancel_settlement=EXCLUDED.cancel_settlement,
			cancel_freight_refund=EXCLUDED.cancel_freight_refund,cancel_reason=EXCLUDED.cancel_reason,updated_at=NOW()`,
		item.OrderID, item.LineNo, item.SKU, item.ProductName, item.Description, item.Specification,
		item.Quantity, item.Unit, item.TargetPrice, item.QuotedPrice, item.SupplierName, item.SupplierWebsiteName, item.SupplierLink, item.PurchaseCurrency,
		item.PurchasePrice, item.WeightKG, item.ReceivedQuantity, item.AcceptedQuantity, item.PackedQuantity,
		item.CartonCount, item.HSCode, item.GrossWeight, item.NetWeight, item.Status, workflowRaw, item.FreightAmount,
		item.CancelledQuantity, item.CancelSettlement, item.CancelFreightRefund, item.CancelReason,
	)
	return err
}

// UpdateOrderItemPricing updates only the selling quote/freight (and optional
// status) of an existing line item so Ordoro re-imports can never overwrite
// purchase costs, suppliers, warehouse quantities, images, or workflow_data.
func (r *TradeRepo) UpdateOrderItemPricing(orderID, itemID int64, quotedPrice, freightAmount float64, status *string) error {
	_, err := r.db.Exec(
		`UPDATE trade_order_items
		 SET quoted_price=$3,
		     freight_amount=$4::numeric,
		     cancel_freight_refund=LEAST(cancel_freight_refund, $6::double precision),
		     status=COALESCE($5, status),
		     updated_at=NOW()
		 WHERE id=$1 AND order_id=$2`,
		itemID, orderID, quotedPrice, freightAmount, status, freightAmount,
	)
	return err
}

func (r *TradeRepo) UpdateOrderProfitSettings(orderID int64, additionalCost float64, notes string) error {
	result, err := r.db.Exec(
		`UPDATE trade_orders SET additional_cost_amount=$2,additional_cost_notes=$3,updated_at=NOW()
		 WHERE id=$1 AND deleted_at IS NULL`,
		orderID, additionalCost, strings.TrimSpace(notes),
	)
	if err != nil {
		return err
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// tradeActiveItemSQL keeps items that continue through the workflow: neither
// impossible to source nor left out by the customer.
const tradeActiveItemSQL = `COALESCE(workflow_data->>'supplier_unavailable','')<>'true' AND COALESCE(workflow_data->>'customer_declined','')<>'true'`

const tradeRecalculateSQL = `WITH lines AS (
 SELECT *, SUM(quantity) OVER () AS original_qty
 FROM trade_order_items WHERE order_id=$1 AND ((` + tradeActiveItemSQL + `) OR cancelled_quantity>0)
), totals AS (
 SELECT COALESCE(SUM(GREATEST(quantity-cancelled_quantity,0)*quoted_price),0) goods,
 COALESCE(SUM(GREATEST(freight_amount-cancel_freight_refund,0)) FILTER(WHERE quantity>cancelled_quantity),0) freight,
 COALESCE(SUM(ROUND((cancelled_quantity*quoted_price+cancel_freight_refund)::numeric,2)) FILTER(WHERE quoted_price>0),0) refund,
 COALESCE(SUM(cancelled_quantity),0)>0 AND COALESCE(SUM(GREATEST(quantity-cancelled_quantity,0)),0)=0 cancelled
 FROM lines
)
UPDATE trade_orders o SET quoted_goods_amount=t.goods,
 total_amount=CASE WHEN t.cancelled THEN 0
 WHEN pricing_mode='ordoro_bundled' AND ordoro_gross_amount>0 THEN
 GREATEST(0,ordoro_gross_amount-t.refund-COALESCE((SELECT SUM(ROUND((GREATEST(o.ordoro_gross_amount-o.payment_fee_amount,0)*cancelled_quantity/NULLIF(original_qty,0))::numeric,2)) FROM lines WHERE quoted_price<=0),0))
 ELSE t.goods+t.freight+(CASE WHEN LOWER(COALESCE(o.freight_mode,'customer_forwarder'))='quoted' THEN o.quoted_freight_amount ELSE 0 END)+o.payment_fee_amount END,
 updated_at=NOW() FROM totals t WHERE o.id=$1 AND o.deleted_at IS NULL`

func (r *TradeRepo) RecalculateOrderTotal(orderID int64) error {
	_, err := r.db.Exec(
		tradeRecalculateSQL,
		orderID,
	)
	return err
}

func (r *TradeRepo) UpsertShipment(shipment *model.TradeShipment) error {
	if shipment == nil || shipment.OrderID <= 0 {
		return fmt.Errorf("invalid shipment")
	}
	confirmed := shipment.ActualFreightConfirmed || shipment.ActualFreightAmount > 0
	_, err := r.db.Exec(
		`INSERT INTO trade_order_shipments(order_id,booking_no,carrier,vessel_flight,etd,eta,bl_no,shipping_status,
		 actual_freight_currency,actual_freight_amount,actual_freight_to_cny_rate,actual_freight_notes,actual_freight_confirmed,notes,updated_at)
		 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,NOW())
		 ON CONFLICT(order_id) DO UPDATE SET booking_no=EXCLUDED.booking_no,carrier=EXCLUDED.carrier,
		 vessel_flight=EXCLUDED.vessel_flight,etd=EXCLUDED.etd,eta=EXCLUDED.eta,bl_no=EXCLUDED.bl_no,
		 shipping_status=EXCLUDED.shipping_status,actual_freight_currency=EXCLUDED.actual_freight_currency,
		 actual_freight_amount=EXCLUDED.actual_freight_amount,actual_freight_to_cny_rate=EXCLUDED.actual_freight_to_cny_rate,
		 actual_freight_notes=EXCLUDED.actual_freight_notes,
		 actual_freight_confirmed=CASE WHEN EXCLUDED.actual_freight_confirmed THEN TRUE ELSE trade_order_shipments.actual_freight_confirmed END,
		 notes=EXCLUDED.notes,updated_at=NOW()`,
		shipment.OrderID, shipment.BookingNo, shipment.Carrier, shipment.VesselFlight, shipment.ETD,
		shipment.ETA, shipment.BLNo, shipment.ShippingStatus, shipment.ActualFreightCurrency,
		shipment.ActualFreightAmount, shipment.ActualFreightToCNYRate, shipment.ActualFreightNotes, confirmed, shipment.Notes,
	)
	return err
}

func (r *TradeRepo) UpsertOrderForwarder(
	orderID int64,
	hub, name, status, domesticCarrier, domesticTrackingNo string,
	sentAt, receivedAt *time.Time,
	notes string,
) error {
	if orderID <= 0 {
		return fmt.Errorf("invalid order id")
	}
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(
		`INSERT INTO trade_order_shipments(
		     order_id, forwarder_hub, forwarder_name, forwarder_status,
		     domestic_carrier, domestic_tracking_no, forwarder_sent_at,
		     forwarder_received_at, forwarder_notes, updated_at
		 )
		 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW())
		 ON CONFLICT(order_id) DO UPDATE SET
		     forwarder_hub = EXCLUDED.forwarder_hub,
		     forwarder_name = EXCLUDED.forwarder_name,
		     forwarder_status = EXCLUDED.forwarder_status,
		     domestic_carrier = EXCLUDED.domestic_carrier,
		     domestic_tracking_no = EXCLUDED.domestic_tracking_no,
		     forwarder_sent_at = EXCLUDED.forwarder_sent_at,
		     forwarder_received_at = EXCLUDED.forwarder_received_at,
		     forwarder_notes = EXCLUDED.forwarder_notes,
		     updated_at = NOW()`,
		orderID, hub, name, status, domesticCarrier, domesticTrackingNo, sentAt, receivedAt, notes,
	); err != nil {
		return fmt.Errorf("upsert order forwarder: %w", err)
	}
	if _, err := tx.Exec(`UPDATE trade_orders SET updated_at = NOW() WHERE id = $1`, orderID); err != nil {
		return err
	}
	return tx.Commit()
}

func (r *TradeRepo) UpdateOrderDeliveryScope(orderID int64, scope string) error {
	normalized := model.NormalizeTradeDeliveryScope(strings.TrimSpace(scope))
	result, err := r.db.Exec(
		`UPDATE trade_orders SET delivery_scope = $2, updated_at = NOW() WHERE id = $1 AND deleted_at IS NULL`,
		orderID, normalized,
	)
	if err != nil {
		return fmt.Errorf("update order delivery scope: %w", err)
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *TradeRepo) GetShipment(orderID int64) (*model.TradeShipment, error) {
	var shipment model.TradeShipment
	var etd, eta, forwarderSentAt, forwarderReceivedAt sql.NullTime
	err := r.db.QueryRow(
		`SELECT order_id,booking_no,carrier,vessel_flight,etd,eta,bl_no,shipping_status,
		 COALESCE(forwarder_hub,''),COALESCE(forwarder_name,''),COALESCE(NULLIF(TRIM(forwarder_status),''),'待发货代'),
		 COALESCE(domestic_carrier,''),COALESCE(domestic_tracking_no,''),forwarder_sent_at,forwarder_received_at,COALESCE(forwarder_notes,''),
		 actual_freight_currency,actual_freight_amount,actual_freight_to_cny_rate,actual_freight_notes,
		 COALESCE(actual_freight_confirmed,FALSE),notes,updated_at
		 FROM trade_order_shipments WHERE order_id=$1`, orderID,
	).Scan(&shipment.OrderID, &shipment.BookingNo, &shipment.Carrier, &shipment.VesselFlight, &etd,
		&eta, &shipment.BLNo, &shipment.ShippingStatus,
		&shipment.ForwarderHub, &shipment.ForwarderName, &shipment.ForwarderStatus,
		&shipment.DomesticCarrier, &shipment.DomesticTrackingNo, &forwarderSentAt, &forwarderReceivedAt, &shipment.ForwarderNotes,
		&shipment.ActualFreightCurrency,
		&shipment.ActualFreightAmount, &shipment.ActualFreightToCNYRate, &shipment.ActualFreightNotes,
		&shipment.ActualFreightConfirmed,
		&shipment.Notes, &shipment.UpdatedAt)
	if err != nil {
		return nil, err
	}
	if etd.Valid {
		shipment.ETD = &etd.Time
	}
	if eta.Valid {
		shipment.ETA = &eta.Time
	}
	if forwarderSentAt.Valid {
		t := forwarderSentAt.Time
		shipment.ForwarderSentAt = &t
	}
	if forwarderReceivedAt.Valid {
		t := forwarderReceivedAt.Time
		shipment.ForwarderReceivedAt = &t
	}
	return &shipment, nil
}

func (r *TradeRepo) CreateSupplier(userID int64, supplier *model.TradeSupplier) error {
	if supplier == nil {
		return fmt.Errorf("supplier is required")
	}
	var sequence int64
	if err := r.db.QueryRow(`SELECT nextval('trade_supplier_code_seq')`).Scan(&sequence); err != nil {
		return err
	}
	supplier.SupplierCode = fmt.Sprintf("SUP-%06d", sequence)
	return r.db.QueryRow(
		`INSERT INTO trade_suppliers(supplier_code,owner_id,name,company_name,contact_name,phone,email,whatsapp,
		 country,default_currency,payment_method,website_name,status,notes,created_at,updated_at)
		 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'active',$13,NOW(),NOW()) RETURNING id,created_at,updated_at`,
		supplier.SupplierCode, userID, supplier.Name, supplier.CompanyName, supplier.ContactName,
		supplier.Phone, supplier.Email, supplier.WhatsApp, supplier.Country, supplier.DefaultCurrency,
		supplier.PaymentMethod, supplier.WebsiteName, supplier.Notes,
	).Scan(&supplier.ID, &supplier.CreatedAt, &supplier.UpdatedAt)
}

func (r *TradeRepo) ListSuppliers(search string) ([]model.TradeSupplier, error) {
	rows, err := r.db.Query(
		`SELECT s.id,s.supplier_code,s.owner_id,COALESCE(u.username,''),s.name,s.company_name,s.contact_name,
		 s.phone,s.email,s.whatsapp,s.country,s.default_currency,s.payment_method,COALESCE(s.website_name,''),s.status,s.notes,s.created_at,s.updated_at
		 FROM trade_suppliers s LEFT JOIN users u ON u.id=s.owner_id
		 WHERE ($1='' OR CONCAT_WS(' ',s.supplier_code,s.name,s.company_name,s.contact_name,s.phone,s.email,s.whatsapp,s.country,s.default_currency,s.payment_method,s.website_name) ILIKE '%'||$1||'%')
		 ORDER BY s.updated_at DESC,s.id DESC LIMIT 1000`, strings.TrimSpace(search),
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := make([]model.TradeSupplier, 0)
	for rows.Next() {
		var supplier model.TradeSupplier
		if err := rows.Scan(&supplier.ID, &supplier.SupplierCode, &supplier.OwnerID, &supplier.OwnerName,
			&supplier.Name, &supplier.CompanyName, &supplier.ContactName, &supplier.Phone, &supplier.Email,
			&supplier.WhatsApp, &supplier.Country, &supplier.DefaultCurrency, &supplier.PaymentMethod,
			&supplier.WebsiteName, &supplier.Status, &supplier.Notes, &supplier.CreatedAt, &supplier.UpdatedAt); err != nil {
			return nil, err
		}
		supplier.OwnerName = model.FormatTradeDisplayName(supplier.OwnerName, "")
		result = append(result, supplier)
	}
	return result, rows.Err()
}

// FindSupplierByName matches a supplier name case-insensitively, preferring
// the short name over the company name. sql.ErrNoRows means no match.
func (r *TradeRepo) FindSupplierByName(name string) (*model.TradeSupplier, error) {
	key := strings.ToLower(strings.TrimSpace(name))
	if key == "" {
		return nil, sql.ErrNoRows
	}
	var supplierID int64
	err := r.db.QueryRow(
		`SELECT id FROM trade_suppliers WHERE LOWER(TRIM(name))=$1 ORDER BY updated_at DESC,id DESC LIMIT 1`, key,
	).Scan(&supplierID)
	if err == sql.ErrNoRows {
		err = r.db.QueryRow(
			`SELECT id FROM trade_suppliers WHERE LOWER(TRIM(company_name))=$1 ORDER BY updated_at DESC,id DESC LIMIT 1`, key,
		).Scan(&supplierID)
	}
	if err != nil {
		return nil, err
	}
	return r.GetSupplier(supplierID)
}

func (r *TradeRepo) GetSupplier(supplierID int64) (*model.TradeSupplier, error) {
	var supplier model.TradeSupplier
	err := r.db.QueryRow(
		`SELECT s.id,s.supplier_code,s.owner_id,COALESCE(u.username,''),s.name,s.company_name,s.contact_name,
		 s.phone,s.email,s.whatsapp,s.country,s.default_currency,s.payment_method,COALESCE(s.website_name,''),s.status,s.notes,s.created_at,s.updated_at
		 FROM trade_suppliers s LEFT JOIN users u ON u.id=s.owner_id WHERE s.id=$1`, supplierID,
	).Scan(&supplier.ID, &supplier.SupplierCode, &supplier.OwnerID, &supplier.OwnerName, &supplier.Name,
		&supplier.CompanyName, &supplier.ContactName, &supplier.Phone, &supplier.Email, &supplier.WhatsApp,
		&supplier.Country, &supplier.DefaultCurrency, &supplier.PaymentMethod, &supplier.WebsiteName, &supplier.Status,
		&supplier.Notes, &supplier.CreatedAt, &supplier.UpdatedAt)
	if err != nil {
		return nil, err
	}
	supplier.OwnerName = model.FormatTradeDisplayName(supplier.OwnerName, "")
	return &supplier, nil
}

func (r *TradeRepo) UpdateSupplier(supplier *model.TradeSupplier) error {
	if supplier == nil || supplier.ID <= 0 {
		return fmt.Errorf("invalid trade supplier")
	}
	result, err := r.db.Exec(
		`UPDATE trade_suppliers SET
		 name=$2,company_name=$3,contact_name=$4,phone=$5,email=$6,whatsapp=$7,
		 country=$8,default_currency=$9,payment_method=$10,website_name=$11,notes=$12,updated_at=NOW()
		 WHERE id=$1`,
		supplier.ID, supplier.Name, supplier.CompanyName, supplier.ContactName, supplier.Phone,
		supplier.Email, supplier.WhatsApp, supplier.Country, supplier.DefaultCurrency,
		supplier.PaymentMethod, supplier.WebsiteName, supplier.Notes,
	)
	if err != nil {
		return fmt.Errorf("update trade supplier: %w", err)
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *TradeRepo) DeleteSupplier(supplierID int64) error {
	tx, err := r.db.Begin()
	if err != nil {
		return fmt.Errorf("begin deleting trade supplier: %w", err)
	}
	defer tx.Rollback()

	var quoteCount int64
	if err := tx.QueryRow(
		`SELECT COUNT(*) FROM trade_supplier_quotes WHERE supplier_id=$1`, supplierID,
	).Scan(&quoteCount); err != nil {
		return fmt.Errorf("check supplier history: %w", err)
	}
	if quoteCount > 0 {
		return fmt.Errorf("供应商已关联 %d 条历史报价，不能直接删除；请编辑供应商信息或将其停用", quoteCount)
	}

	result, err := tx.Exec(`DELETE FROM trade_suppliers WHERE id=$1`, supplierID)
	if err != nil {
		return fmt.Errorf("delete trade supplier: %w", err)
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return tx.Commit()
}

func scanTradeSupplierQuote(scanner tradeRowScanner) (*model.TradeSupplierQuote, error) {
	var quote model.TradeSupplierQuote
	var supplierID sql.NullInt64
	var salespersonID sql.NullInt64
	var parentQuoteID sql.NullInt64
	var syncedBindingID sql.NullInt64
	var validUntil sql.NullTime
	if err := scanner.Scan(
		&quote.ID, &quote.OrderID, &quote.OrderItemID, &quote.LineNo, &quote.SheetRowIndex,
		&supplierID, &quote.SupplierCode, &quote.SupplierName, &quote.SupplierWebsiteName, &quote.SupplierLink,
		&salespersonID, &quote.SalespersonName, &quote.SKU, &quote.ProductName, &quote.Quantity,
		&quote.Currency, &quote.UnitPrice,
		&quote.QuoteCurrency, &quote.ExchangeRate, &quote.MarkupPercent, &quote.QuotedUnitPrice,
		&quote.ProfitUnitCNY, &quote.ProfitTotalCNY, &quote.WeightKG,
		&quote.RoundNo, &parentQuoteID, &quote.AdjustMode, &syncedBindingID, &quote.SheetSyncedRow,
		&quote.MOQ, &quote.LeadTimeDays, &validUntil,
		&quote.IsSelected, &quote.Notes, &quote.CreatedBy, &quote.CreatedByName,
		&quote.CreatedAt, &quote.UpdatedAt,
	); err != nil {
		return nil, err
	}
	quote.SalespersonName = model.FormatTradeDisplayName(quote.SalespersonName, "")
	quote.CreatedByName = model.FormatTradeDisplayName(quote.CreatedByName, "")
	if supplierID.Valid {
		quote.SupplierID = &supplierID.Int64
	}
	if salespersonID.Valid {
		quote.SalespersonID = &salespersonID.Int64
	}
	if parentQuoteID.Valid {
		quote.ParentQuoteID = &parentQuoteID.Int64
	}
	if syncedBindingID.Valid {
		quote.SheetSyncedBindingID = &syncedBindingID.Int64
	}
	if validUntil.Valid {
		quote.ValidUntil = &validUntil.Time
	}
	return &quote, nil
}

const tradeSupplierQuoteSelect = `
	SELECT q.id,q.order_id,q.order_item_id,item.line_no,q.sheet_row_index,q.supplier_id,
	       COALESCE(s.supplier_code,''),COALESCE(s.name,''),COALESCE(NULLIF(TRIM(q.supplier_website_name),''),COALESCE(s.website_name,'')),COALESCE(q.supplier_link,''),
	       COALESCE(q.salesperson_id, o.owner_id),COALESCE(sp.username,''),item.sku,item.product_name,item.quantity,
	       q.currency,q.unit_price,
	       COALESCE(NULLIF(TRIM(q.quote_currency),''),'USD'),q.exchange_rate,q.markup_percent,q.quoted_unit_price,
	       q.profit_unit_cny,q.profit_total_cny,q.weight_kg,
	       q.round_no,q.parent_quote_id,COALESCE(NULLIF(TRIM(q.adjust_mode),''),'initial'),q.sheet_synced_binding_id,q.sheet_synced_row,
	       q.moq,q.lead_time_days,q.valid_until,q.is_selected,q.notes,q.created_by,
	       COALESCE(u.username,''),q.created_at,q.updated_at
	FROM trade_supplier_quotes q
	JOIN trade_orders o ON o.id=q.order_id
	JOIN trade_order_items item ON item.id=q.order_item_id
	LEFT JOIN trade_suppliers s ON s.id=q.supplier_id
	LEFT JOIN users sp ON sp.id=COALESCE(q.salesperson_id, o.owner_id)
	LEFT JOIN users u ON u.id=q.created_by`

func (r *TradeRepo) ListSupplierQuotes(orderID int64) ([]model.TradeSupplierQuote, error) {
	rows, err := r.db.Query(tradeSupplierQuoteSelect+` WHERE q.order_id=$1 ORDER BY item.line_no ASC, q.round_no DESC, q.sheet_row_index DESC, q.id DESC`, orderID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := make([]model.TradeSupplierQuote, 0)
	for rows.Next() {
		quote, err := scanTradeSupplierQuote(rows)
		if err != nil {
			return nil, err
		}
		result = append(result, *quote)
	}
	return result, rows.Err()
}

func (r *TradeRepo) ListSupplierQuotesByOrderIDs(orderIDs []int64) (map[int64][]model.TradeSupplierQuote, error) {
	result := make(map[int64][]model.TradeSupplierQuote, len(orderIDs))
	if len(orderIDs) == 0 {
		return result, nil
	}
	rows, err := r.db.Query(
		tradeSupplierQuoteSelect+` WHERE q.order_id = ANY($1) ORDER BY q.order_id ASC, item.line_no ASC, q.round_no DESC, q.sheet_row_index DESC, q.id DESC`,
		pq.Array(orderIDs),
	)
	if err != nil {
		return nil, fmt.Errorf("list supplier quotes by order ids: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		quote, err := scanTradeSupplierQuote(rows)
		if err != nil {
			return nil, err
		}
		result[quote.OrderID] = append(result[quote.OrderID], *quote)
	}
	return result, rows.Err()
}

func (r *TradeRepo) GetSupplierQuote(orderID, quoteID int64) (*model.TradeSupplierQuote, error) {
	return scanTradeSupplierQuote(r.db.QueryRow(tradeSupplierQuoteSelect+` WHERE q.order_id=$1 AND q.id=$2`, orderID, quoteID))
}

func (r *TradeRepo) MarkSupplierQuoteSheetSynced(quoteID, bindingID int64, syncedRow int) error {
	_, err := r.db.Exec(
		`UPDATE trade_supplier_quotes SET sheet_synced_binding_id=$2, sheet_synced_row=$3, updated_at=NOW() WHERE id=$1`,
		quoteID, bindingID, syncedRow,
	)
	return err
}

// nextSupplierQuoteRowIndex locks the order and returns the next per-order
// sort position. The legacy sheet_row_index column is no longer tied to a
// workbook row, but it still has UNIQUE(order_id, sheet_row_index) and is used
// to keep supplier quotes in creation order.
func nextSupplierQuoteRowIndex(tx *sql.Tx, orderID int64) (int, error) {
	var lockedOrderID int64
	if err := tx.QueryRow(
		`SELECT id FROM trade_orders WHERE id=$1 AND deleted_at IS NULL FOR UPDATE`, orderID,
	).Scan(&lockedOrderID); err != nil {
		return 0, err
	}
	var next int
	if err := tx.QueryRow(
		`SELECT COALESCE(MAX(sheet_row_index)+1,0) FROM trade_supplier_quotes WHERE order_id=$1`, orderID,
	).Scan(&next); err != nil {
		return 0, err
	}
	return next, nil
}

func nextSupplierQuoteRoundNo(tx *sql.Tx, orderID, itemID int64) (int, error) {
	var next int
	if err := tx.QueryRow(
		`SELECT COALESCE(MAX(round_no), 0) + 1 FROM trade_supplier_quotes WHERE order_id=$1 AND order_item_id=$2`,
		orderID, itemID,
	).Scan(&next); err != nil {
		return 1, err
	}
	if next < 1 {
		next = 1
	}
	return next, nil
}

func (r *TradeRepo) CreateSupplierQuote(orderID, userID int64, request *model.UpsertTradeSupplierQuoteRequest, validUntil *time.Time) (*model.TradeSupplierQuote, error) {
	tx, err := r.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	sheetRowIndex, err := nextSupplierQuoteRowIndex(tx, orderID)
	if err != nil {
		return nil, err
	}
	roundNo := request.RoundNo
	if roundNo <= 0 {
		roundNo, err = nextSupplierQuoteRoundNo(tx, orderID, request.OrderItemID)
		if err != nil {
			return nil, err
		}
	}
	quoteCurrency := strings.ToUpper(strings.TrimSpace(request.QuoteCurrency))
	if quoteCurrency == "" {
		quoteCurrency = "USD"
	}
	adjustMode := strings.TrimSpace(request.AdjustMode)
	if adjustMode == "" {
		adjustMode = model.TradeQuoteAdjustInitial
	}
	var quoteID int64
	err = tx.QueryRow(
		`INSERT INTO trade_supplier_quotes(
		   order_id,order_item_id,supplier_id,sheet_row_index,supplier_website_name,supplier_link,salesperson_id,currency,unit_price,
		   quote_currency,exchange_rate,markup_percent,quoted_unit_price,profit_unit_cny,profit_total_cny,weight_kg,
		   round_no,parent_quote_id,adjust_mode,
		   moq,lead_time_days,valid_until,notes,created_by,created_at,updated_at
		 )
		 SELECT $1,item.id,$3,$4,$5,$6,COALESCE($7::bigint, o.owner_id),$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,NOW(),NOW()
		 FROM trade_order_items item
		 JOIN trade_orders o ON o.id = item.order_id
		 WHERE item.id=$2 AND item.order_id=$1 RETURNING id`,
		orderID, request.OrderItemID, request.SupplierID, sheetRowIndex,
		strings.TrimSpace(request.SupplierWebsiteName), strings.TrimSpace(request.SupplierLink), request.SalespersonID,
		request.Currency, request.UnitPrice,
		quoteCurrency, request.ExchangeRate, request.MarkupPercent, request.QuotedUnitPrice,
		request.ProfitUnitCNY, request.ProfitTotalCNY, request.WeightKG,
		roundNo, request.ParentQuoteID, adjustMode,
		request.MOQ, request.LeadTimeDays, validUntil, request.Notes, userID,
	).Scan(&quoteID)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return scanTradeSupplierQuote(r.db.QueryRow(tradeSupplierQuoteSelect+` WHERE q.id=$1`, quoteID))
}

func (r *TradeRepo) CreateSupplierQuotes(orderID, userID int64, requests []model.UpsertTradeSupplierQuoteRequest, validUntils []*time.Time) ([]int64, error) {
	if len(requests) == 0 || len(requests) != len(validUntils) {
		return nil, fmt.Errorf("invalid supplier quote batch")
	}
	tx, err := r.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	nextRow, err := nextSupplierQuoteRowIndex(tx, orderID)
	if err != nil {
		return nil, err
	}
	createdIDs := make([]int64, 0, len(requests))
	for index := range requests {
		request := requests[index]
		roundNo := request.RoundNo
		if roundNo <= 0 {
			roundNo, err = nextSupplierQuoteRoundNo(tx, orderID, request.OrderItemID)
			if err != nil {
				return nil, err
			}
		}
		quoteCurrency := strings.ToUpper(strings.TrimSpace(request.QuoteCurrency))
		if quoteCurrency == "" {
			quoteCurrency = "USD"
		}
		adjustMode := strings.TrimSpace(request.AdjustMode)
		if adjustMode == "" {
			adjustMode = model.TradeQuoteAdjustInitial
		}
		var quoteID int64
		err = tx.QueryRow(
			`INSERT INTO trade_supplier_quotes(
			   order_id,order_item_id,supplier_id,sheet_row_index,supplier_website_name,supplier_link,salesperson_id,currency,unit_price,
			   quote_currency,exchange_rate,markup_percent,quoted_unit_price,profit_unit_cny,profit_total_cny,weight_kg,
			   round_no,parent_quote_id,adjust_mode,
			   moq,lead_time_days,valid_until,notes,created_by,created_at,updated_at
			 )
			 SELECT $1,item.id,$3,$4,$5,$6,COALESCE($7::bigint, o.owner_id),$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,NOW(),NOW()
			 FROM trade_order_items item
			 JOIN trade_orders o ON o.id = item.order_id
			 WHERE item.id=$2 AND item.order_id=$1 RETURNING id`,
			orderID, request.OrderItemID, request.SupplierID, nextRow+index,
			strings.TrimSpace(request.SupplierWebsiteName), strings.TrimSpace(request.SupplierLink), request.SalespersonID,
			request.Currency, request.UnitPrice,
			quoteCurrency, request.ExchangeRate, request.MarkupPercent, request.QuotedUnitPrice,
			request.ProfitUnitCNY, request.ProfitTotalCNY, request.WeightKG,
			roundNo, request.ParentQuoteID, adjustMode,
			request.MOQ, request.LeadTimeDays, validUntils[index], request.Notes, userID,
		).Scan(&quoteID)
		if err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return nil, fmt.Errorf("supplier quote item %d does not belong to order", request.OrderItemID)
			}
			return nil, err
		}
		createdIDs = append(createdIDs, quoteID)
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return createdIDs, nil
}

func (r *TradeRepo) UpdateSupplierQuote(orderID, quoteID int64, request *model.UpsertTradeSupplierQuoteRequest, validUntil *time.Time) error {
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	var selected bool
	var oldItemID int64
	if err := tx.QueryRow(
		`SELECT order_item_id,is_selected FROM trade_supplier_quotes WHERE id=$1 AND order_id=$2 FOR UPDATE`, quoteID, orderID,
	).Scan(&oldItemID, &selected); err != nil {
		return err
	}
	quoteCurrency := strings.ToUpper(strings.TrimSpace(request.QuoteCurrency))
	if quoteCurrency == "" {
		quoteCurrency = "USD"
	}
	adjustMode := strings.TrimSpace(request.AdjustMode)
	if adjustMode == "" {
		adjustMode = model.TradeQuoteAdjustInitial
	}
	result, err := tx.Exec(
		`UPDATE trade_supplier_quotes q SET order_item_id=item.id,supplier_id=$4,supplier_website_name=$5,supplier_link=$6,
		 salesperson_id=COALESCE($7::bigint, q.salesperson_id),currency=$8,unit_price=$9,
		 quote_currency=$10,exchange_rate=$11,markup_percent=$12,quoted_unit_price=$13,
		 profit_unit_cny=$14,profit_total_cny=$15,weight_kg=$16,adjust_mode=$17,
		 moq=$18,lead_time_days=$19,valid_until=$20,notes=$21,updated_at=NOW()
		 FROM trade_order_items item
		 WHERE q.id=$1 AND q.order_id=$2 AND item.id=$3 AND item.order_id=$2`,
		quoteID, orderID, request.OrderItemID, request.SupplierID,
		strings.TrimSpace(request.SupplierWebsiteName), strings.TrimSpace(request.SupplierLink), request.SalespersonID,
		request.Currency, request.UnitPrice,
		quoteCurrency, request.ExchangeRate, request.MarkupPercent, request.QuotedUnitPrice,
		request.ProfitUnitCNY, request.ProfitTotalCNY, request.WeightKG, adjustMode,
		request.MOQ, request.LeadTimeDays, validUntil, request.Notes,
	)
	if err != nil {
		return err
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	if selected {
		if _, err := tx.Exec(`UPDATE trade_supplier_quotes SET is_selected=FALSE,updated_at=NOW()
		 WHERE order_id=$1 AND order_item_id=$2 AND id<>$3`, orderID, request.OrderItemID, quoteID); err != nil {
			return err
		}
		if oldItemID != request.OrderItemID {
			if _, err := tx.Exec(`UPDATE trade_order_items SET supplier_name='',supplier_website_name='',supplier_link='',purchase_price=0,
			 purchase_currency='',status='待供应商报价',updated_at=NOW() WHERE id=$1 AND order_id=$2`, oldItemID, orderID); err != nil {
				return err
			}
		}
		var supplierName string
		if err := tx.QueryRow(`SELECT COALESCE(name,'') FROM trade_suppliers WHERE id=$1`, request.SupplierID).Scan(&supplierName); err != nil {
			return err
		}
		if _, err := tx.Exec(`UPDATE trade_order_items SET supplier_name=$2,supplier_website_name=$3,supplier_link=$4,purchase_price=$5,
		 purchase_currency=$6,
		 weight_kg=CASE WHEN $7::numeric > 0 THEN $7::numeric ELSE weight_kg END,
		 quoted_price=CASE WHEN $8::numeric > 0 THEN $8::numeric ELSE quoted_price END,
		 updated_at=NOW() WHERE id=$1 AND order_id=$9`,
			request.OrderItemID, supplierName, strings.TrimSpace(request.SupplierWebsiteName), strings.TrimSpace(request.SupplierLink),
			request.UnitPrice, request.Currency, request.WeightKG, request.QuotedUnitPrice, orderID); err != nil {
			return err
		}
		if request.QuotedUnitPrice > 0 {
			if _, err := tx.Exec(tradeRecalculateSQL, orderID); err != nil {
				return err
			}
		}
	}
	return tx.Commit()
}

func (r *TradeRepo) DeleteSupplierQuote(orderID, quoteID int64) error {
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var itemID int64
	var selected bool
	if err := tx.QueryRow(
		`DELETE FROM trade_supplier_quotes WHERE id=$1 AND order_id=$2
		 RETURNING order_item_id,is_selected`, quoteID, orderID,
	).Scan(&itemID, &selected); err != nil {
		return err
	}
	if selected {
		if _, err := tx.Exec(`UPDATE trade_order_items SET supplier_name='',supplier_website_name='',supplier_link='',purchase_price=0,
		 purchase_currency='',status='待供应商报价',updated_at=NOW() WHERE id=$1 AND order_id=$2`, itemID, orderID); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (r *TradeRepo) SelectSupplierQuote(orderID, quoteID, userID int64) error {
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var itemID int64
	var supplierName, supplierWebsiteName, supplierLink, purchaseCurrency, quoteCurrency string
	var unitPrice, quotedUnitPrice, exchangeRate, weightKG float64
	if err := tx.QueryRow(
		`SELECT q.order_item_id,COALESCE(s.name,''),COALESCE(NULLIF(TRIM(q.supplier_website_name),''),COALESCE(s.website_name,'')),COALESCE(q.supplier_link,''),q.unit_price,q.currency,
		        COALESCE(NULLIF(TRIM(q.quote_currency),''),'USD'),q.quoted_unit_price,q.exchange_rate,q.weight_kg
		 FROM trade_supplier_quotes q
		 LEFT JOIN trade_suppliers s ON s.id=q.supplier_id WHERE q.id=$1 AND q.order_id=$2 FOR UPDATE OF q`,
		quoteID, orderID,
	).Scan(&itemID, &supplierName, &supplierWebsiteName, &supplierLink, &unitPrice, &purchaseCurrency, &quoteCurrency, &quotedUnitPrice, &exchangeRate, &weightKG); err != nil {
		return err
	}
	if _, err := tx.Exec(`UPDATE trade_supplier_quotes SET is_selected=FALSE,updated_at=NOW() WHERE order_id=$1 AND order_item_id=$2`, orderID, itemID); err != nil {
		return err
	}
	if _, err := tx.Exec(`UPDATE trade_supplier_quotes SET is_selected=TRUE,updated_at=NOW() WHERE id=$1`, quoteID); err != nil {
		return err
	}
	if _, err := tx.Exec(
		`UPDATE trade_order_items
		 SET supplier_name=$2,
		     supplier_website_name=$3,
		     supplier_link=$4,
		     purchase_price=$5,
		     purchase_currency=$6,
		     weight_kg=CASE WHEN $7::numeric > 0 THEN $7::numeric ELSE weight_kg END,
		     quoted_price=CASE WHEN $8::numeric > 0 THEN $8::numeric ELSE quoted_price END,
		     updated_at=NOW()
		 WHERE id=$1`,
		itemID, supplierName, supplierWebsiteName, supplierLink, unitPrice, purchaseCurrency, weightKG, quotedUnitPrice,
	); err != nil {
		return err
	}
	if quotedUnitPrice > 0 {
		if exchangeRate > 0 {
			if _, err := tx.Exec(
				`UPDATE trade_orders
				 SET currency=CASE WHEN quote_exchange_rate_cny <= 0 AND $2::text <> '' THEN $2::text ELSE currency END,
				     quote_exchange_rate_cny=CASE WHEN quote_exchange_rate_cny <= 0 THEN $3 ELSE quote_exchange_rate_cny END,
				     updated_at=NOW()
				 WHERE id=$1 AND deleted_at IS NULL`,
				orderID, quoteCurrency, exchangeRate,
			); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(tradeRecalculateSQL, orderID); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func scanTradeCustomerQuoteRound(scanner tradeRowScanner) (*model.TradeCustomerQuoteRound, error) {
	var quote model.TradeCustomerQuoteRound
	var itemsRaw []byte
	var piSellerProfileRaw []byte
	var piBankImageID sql.NullInt64
	var sentAt sql.NullTime
	if err := scanner.Scan(
		&quote.ID, &quote.OrderID, &quote.RoundNo, &quote.Currency, &quote.Status,
		&quote.GoodsAmount, &quote.ExchangeRateCNY, &quote.ProfitMarginPercent, &quote.FreightMode, &quote.FreightAmount,
		&quote.TotalAmount, &quote.TotalAmountCNY, &itemsRaw, &quote.CustomerFeedback, &quote.Notes,
		&quote.PaymentStatus, &quote.PaymentCurrency, &quote.PaidAmount,
		&piBankImageID, &quote.PIBankDetailsImageContentHash, &piSellerProfileRaw,
		&quote.CreatedBy, &quote.CreatedByName, &sentAt, &quote.CreatedAt, &quote.UpdatedAt,
	); err != nil {
		return nil, err
	}
	quote.Items = []model.TradeCustomerQuoteItem{}
	if len(itemsRaw) > 0 {
		if err := json.Unmarshal(itemsRaw, &quote.Items); err != nil {
			return nil, err
		}
	}
	if sentAt.Valid {
		quote.SentAt = &sentAt.Time
	}
	if piBankImageID.Valid {
		quote.PIBankDetailsImageAttachmentID = &piBankImageID.Int64
	}
	if len(piSellerProfileRaw) > 0 && string(piSellerProfileRaw) != "{}" {
		var profile model.TradePISellerProfile
		if err := json.Unmarshal(piSellerProfileRaw, &profile); err != nil {
			return nil, err
		}
		quote.PISellerProfile = &profile
	}
	return &quote, nil
}

const tradeCustomerQuoteRoundSelect = `
	SELECT q.id,q.order_id,q.round_no,q.currency,q.status,q.goods_amount,q.exchange_rate_cny,
	       q.profit_margin_percent,q.freight_mode,q.freight_amount,q.total_amount,q.total_amount_cny,q.item_prices,
	       q.customer_feedback,q.notes,q.payment_status,q.payment_currency,q.paid_amount,
	       q.pi_bank_details_image_attachment_id,COALESCE(bank_att.content_hash,''),q.pi_seller_profile,
	       q.created_by,COALESCE(u.username,''),q.sent_at,q.created_at,q.updated_at
	FROM trade_customer_quote_rounds q
	LEFT JOIN attachments bank_att ON bank_att.id=q.pi_bank_details_image_attachment_id
	LEFT JOIN users u ON u.id=q.created_by`

func (r *TradeRepo) ListCustomerQuoteRounds(orderID int64) ([]model.TradeCustomerQuoteRound, error) {
	rows, err := r.db.Query(tradeCustomerQuoteRoundSelect+` WHERE q.order_id=$1 ORDER BY q.round_no DESC,q.id DESC`, orderID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := make([]model.TradeCustomerQuoteRound, 0)
	for rows.Next() {
		quote, err := scanTradeCustomerQuoteRound(rows)
		if err != nil {
			return nil, err
		}
		result = append(result, *quote)
	}
	return result, rows.Err()
}

func (r *TradeRepo) UpdateCustomerQuotePISellerProfile(orderID, quoteID int64, profile *model.TradePISellerProfile) error {
	raw := []byte(`{}`)
	var err error
	if profile != nil {
		raw, err = json.Marshal(profile)
		if err != nil {
			return fmt.Errorf("marshal PI seller profile: %w", err)
		}
	}
	result, err := r.db.Exec(
		`UPDATE trade_customer_quote_rounds
		 SET pi_seller_profile=$3::jsonb,updated_at=NOW()
		 WHERE id=$1 AND order_id=$2`,
		quoteID, orderID, raw,
	)
	if err != nil {
		return err
	}
	updated, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if updated == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *TradeRepo) UpdateCustomerQuotePIBankImage(orderID, quoteID int64, attachmentID *int64) (*int64, error) {
	tx, err := r.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	var previous sql.NullInt64
	if err := tx.QueryRow(
		`SELECT pi_bank_details_image_attachment_id
		 FROM trade_customer_quote_rounds
		 WHERE id=$1 AND order_id=$2 FOR UPDATE`,
		quoteID, orderID,
	).Scan(&previous); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(
		`UPDATE trade_customer_quote_rounds
		 SET pi_bank_details_image_attachment_id=$3,updated_at=NOW()
		 WHERE id=$1 AND order_id=$2`,
		quoteID, orderID, attachmentID,
	); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	if !previous.Valid {
		return nil, nil
	}
	return &previous.Int64, nil
}

func (r *TradeRepo) ListPIBankImageOrderIDsByAttachment(attachmentID int64) ([]int64, error) {
	rows, err := r.db.Query(
		`SELECT DISTINCT order_id
		 FROM trade_customer_quote_rounds
		 WHERE pi_bank_details_image_attachment_id=$1`,
		attachmentID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	orderIDs := make([]int64, 0)
	for rows.Next() {
		var orderID int64
		if err := rows.Scan(&orderID); err != nil {
			return nil, err
		}
		orderIDs = append(orderIDs, orderID)
	}
	return orderIDs, rows.Err()
}

func (r *TradeRepo) CreateCustomerQuoteRound(round *model.TradeCustomerQuoteRound) error {
	if round == nil || round.OrderID <= 0 || len(round.Items) == 0 {
		return fmt.Errorf("invalid customer quote round")
	}
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var stage string
	if err := tx.QueryRow(`SELECT stage FROM trade_orders WHERE id=$1 AND deleted_at IS NULL FOR UPDATE`, round.OrderID).Scan(&stage); err != nil {
		return err
	}
	if stage != model.TradeStageQuotation {
		return fmt.Errorf("trade order is not in customer quotation stage")
	}
	if err := tx.QueryRow(`SELECT COALESCE(MAX(round_no),0)+1 FROM trade_customer_quote_rounds WHERE order_id=$1`, round.OrderID).Scan(&round.RoundNo); err != nil {
		return err
	}
	itemsRaw, err := json.Marshal(round.Items)
	if err != nil {
		return err
	}
	if _, err := tx.Exec(`UPDATE trade_customer_quote_rounds SET status='superseded',updated_at=NOW() WHERE order_id=$1 AND status IN ('draft','sent','accepted')`, round.OrderID); err != nil {
		return err
	}
	if _, err := tx.Exec(`UPDATE trade_order_items SET workflow_data=workflow_data-'customer_declined',updated_at=NOW()
	 WHERE order_id=$1 AND workflow_data ? 'customer_declined'`, round.OrderID); err != nil {
		return err
	}
	var sentAt sql.NullTime
	if err := tx.QueryRow(
		`INSERT INTO trade_customer_quote_rounds(order_id,round_no,currency,status,goods_amount,exchange_rate_cny,
		 profit_margin_percent,freight_mode,freight_amount,total_amount,total_amount_cny,item_prices,customer_feedback,notes,created_by,
		 sent_at,created_at,updated_at)
		 VALUES($1,$2,$3,$4::varchar(24),$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,
		        CASE WHEN $4::varchar(24) IN ('sent','accepted') THEN NOW() ELSE NULL END,NOW(),NOW())
		 RETURNING id,sent_at,created_at,updated_at`,
		round.OrderID, round.RoundNo, round.Currency, round.Status, round.GoodsAmount, round.ExchangeRateCNY,
		round.ProfitMarginPercent, round.FreightMode, round.FreightAmount, round.TotalAmount, round.TotalAmountCNY, itemsRaw,
		round.CustomerFeedback, round.Notes, round.CreatedBy,
	).Scan(&round.ID, &sentAt, &round.CreatedAt, &round.UpdatedAt); err != nil {
		return err
	}
	if sentAt.Valid {
		round.SentAt = &sentAt.Time
	}
	itemStatus := "待报价"
	if round.Status != "draft" {
		itemStatus = "已报价"
	}
	if round.Status == "accepted" {
		itemStatus = "客户确认"
	}
	// A draft is private to the salesman: it must not overwrite the prices and
	// statuses the order already carries from an earlier round.
	if round.Status != "draft" {
		for _, item := range round.Items {
			result, err := tx.Exec(
				`UPDATE trade_order_items SET quoted_price=$3,status=$4,updated_at=NOW() WHERE id=$1 AND order_id=$2`,
				item.OrderItemID, round.OrderID, item.UnitPrice, itemStatus,
			)
			if err != nil {
				return err
			}
			if affected, _ := result.RowsAffected(); affected == 0 {
				return fmt.Errorf("customer quote item %d does not belong to order", item.OrderItemID)
			}
		}
	}
	if _, err := tx.Exec(`UPDATE trade_orders SET currency=$2,total_amount=$3,quoted_goods_amount=$4,
	 quote_exchange_rate_cny=$5,freight_mode=$6,quoted_freight_amount=$7,updated_at=NOW()
	 WHERE id=$1 AND deleted_at IS NULL`,
		round.OrderID, round.Currency, round.TotalAmount, round.GoodsAmount, round.ExchangeRateCNY,
		round.FreightMode, round.FreightAmount); err != nil {
		return err
	}
	return tx.Commit()
}

// UpdateCustomerQuoteRound rewrites a round that has not been answered yet.
// Accepting is final, so accepted and superseded rounds are refused here as
// well as in the service.
func (r *TradeRepo) UpdateCustomerQuoteRound(orderID int64, round *model.TradeCustomerQuoteRound) error {
	if round == nil || round.ID <= 0 || round.OrderID != orderID || len(round.Items) == 0 {
		return fmt.Errorf("invalid customer quote round")
	}
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var stage, status string
	if err := tx.QueryRow(`SELECT stage FROM trade_orders WHERE id=$1 AND deleted_at IS NULL FOR UPDATE`, orderID).Scan(&stage); err != nil {
		return err
	}
	if stage != model.TradeStageQuotation {
		return fmt.Errorf("trade order is not in customer quotation stage")
	}
	if err := tx.QueryRow(`SELECT status FROM trade_customer_quote_rounds WHERE id=$1 AND order_id=$2 FOR UPDATE`, round.ID, orderID).Scan(&status); err != nil {
		return err
	}
	if status != "draft" && status != "sent" {
		return fmt.Errorf("customer quote round %d can no longer be changed", round.ID)
	}
	itemsRaw, err := json.Marshal(round.Items)
	if err != nil {
		return err
	}
	if _, err := tx.Exec(`UPDATE trade_customer_quote_rounds SET currency=$3,status=$4::varchar(24),
	 goods_amount=$5,exchange_rate_cny=$6,profit_margin_percent=$7,freight_mode=$8,freight_amount=$9,
	 total_amount=$10,total_amount_cny=$11,item_prices=$12,customer_feedback=$13,notes=$14,
	 sent_at=CASE WHEN $4::varchar(24)='sent' THEN COALESCE(sent_at,NOW()) ELSE sent_at END,updated_at=NOW()
	 WHERE id=$1 AND order_id=$2`,
		round.ID, orderID, round.Currency, round.Status, round.GoodsAmount, round.ExchangeRateCNY,
		round.ProfitMarginPercent, round.FreightMode, round.FreightAmount, round.TotalAmount, round.TotalAmountCNY,
		itemsRaw, round.CustomerFeedback, round.Notes,
	); err != nil {
		return err
	}
	if _, err := tx.Exec(`UPDATE trade_order_items SET workflow_data=workflow_data-'customer_declined',updated_at=NOW()
	 WHERE order_id=$1 AND workflow_data ? 'customer_declined'`, orderID); err != nil {
		return err
	}
	if round.Status != "draft" {
		for _, item := range round.Items {
			if _, err := tx.Exec(
				`UPDATE trade_order_items SET quoted_price=$3,status='已报价',updated_at=NOW() WHERE id=$1 AND order_id=$2`,
				item.OrderItemID, orderID, item.UnitPrice,
			); err != nil {
				return err
			}
		}
	}
	if _, err := tx.Exec(`UPDATE trade_orders SET currency=$2,total_amount=$3,quoted_goods_amount=$4,
	 quote_exchange_rate_cny=$5,freight_mode=$6,quoted_freight_amount=$7,updated_at=NOW()
	 WHERE id=$1 AND deleted_at IS NULL`,
		orderID, round.Currency, round.TotalAmount, round.GoodsAmount, round.ExchangeRateCNY,
		round.FreightMode, round.FreightAmount); err != nil {
		return err
	}
	return tx.Commit()
}

// UpdateCustomerQuoteRoundStatus records the customer's answer. Accepting a
// round applies its prices to the order; selectedItemIDs (nil keeps the
// round's own selection) decides which products the customer buys - the
// others stay quoted but are marked customer_declined and leave the workflow.
func (r *TradeRepo) UpdateCustomerQuoteRoundStatus(orderID, quoteID int64, status, customerFeedback, notes string, selectedItemIDs []int64) error {
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var stage string
	if err := tx.QueryRow(`SELECT stage FROM trade_orders WHERE id=$1 AND deleted_at IS NULL FOR UPDATE`, orderID).Scan(&stage); err != nil {
		return err
	}
	if stage != model.TradeStageQuotation {
		return fmt.Errorf("trade order is not in customer quotation stage")
	}
	var itemsRaw []byte
	round := model.TradeCustomerQuoteRound{ID: quoteID, OrderID: orderID}
	if err := tx.QueryRow(`SELECT item_prices,currency,goods_amount,exchange_rate_cny,freight_mode,freight_amount,total_amount
	 FROM trade_customer_quote_rounds WHERE id=$1 AND order_id=$2 FOR UPDATE`, quoteID, orderID).Scan(
		&itemsRaw, &round.Currency, &round.GoodsAmount, &round.ExchangeRateCNY, &round.FreightMode, &round.FreightAmount, &round.TotalAmount,
	); err != nil {
		return err
	}
	if err := json.Unmarshal(itemsRaw, &round.Items); err != nil {
		return err
	}
	if status == "accepted" {
		if selectedItemIDs != nil {
			selected := make(map[int64]bool, len(selectedItemIDs))
			for _, id := range selectedItemIDs {
				selected[id] = true
			}
			for index := range round.Items {
				round.Items[index].Declined = !selected[round.Items[index].OrderItemID]
			}
		}
		if len(round.PurchasedItems()) == 0 {
			return fmt.Errorf("请至少选择一项客户采购的产品")
		}
		round.ApplyItemTotals()
		itemsRaw, err = json.Marshal(round.Items)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(`UPDATE trade_customer_quote_rounds SET item_prices=$3,goods_amount=$4,freight_amount=$5,
		 total_amount=$6,total_amount_cny=$7,updated_at=NOW() WHERE id=$1 AND order_id=$2`,
			quoteID, orderID, itemsRaw, round.GoodsAmount, round.FreightAmount, round.TotalAmount, round.TotalAmountCNY); err != nil {
			return err
		}
		if _, err := tx.Exec(`UPDATE trade_customer_quote_rounds SET status='superseded',updated_at=NOW() WHERE order_id=$1 AND status='accepted' AND id<>$2`, orderID, quoteID); err != nil {
			return err
		}
		for _, item := range round.Items {
			query := `UPDATE trade_order_items SET quoted_price=$3,status='客户确认',workflow_data=workflow_data-'customer_declined',updated_at=NOW() WHERE id=$1 AND order_id=$2`
			if item.Declined {
				query = `UPDATE trade_order_items SET quoted_price=$3,status='客户未采购',workflow_data=workflow_data||'{"customer_declined":true}'::jsonb,updated_at=NOW() WHERE id=$1 AND order_id=$2`
			}
			if _, err := tx.Exec(query, item.OrderItemID, orderID, item.UnitPrice); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(`UPDATE trade_orders SET currency=$2,total_amount=$3,quoted_goods_amount=$4,
		 quote_exchange_rate_cny=$5,freight_mode=$6,quoted_freight_amount=$7,updated_at=NOW()
		 WHERE id=$1 AND deleted_at IS NULL`,
			orderID, round.Currency, round.TotalAmount, round.GoodsAmount, round.ExchangeRateCNY, round.FreightMode, round.FreightAmount); err != nil {
			return err
		}
	} else {
		// Another accepted round owns the item states; only reset them when
		// none remains.
		var otherAccepted bool
		if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM trade_customer_quote_rounds WHERE order_id=$1 AND status='accepted' AND id<>$2)`, orderID, quoteID).Scan(&otherAccepted); err != nil {
			return err
		}
		if !otherAccepted {
			for _, item := range round.Items {
				if _, err := tx.Exec(`UPDATE trade_order_items SET quoted_price=$3,status='已报价',workflow_data=workflow_data-'customer_declined',updated_at=NOW() WHERE id=$1 AND order_id=$2`, item.OrderItemID, orderID, item.UnitPrice); err != nil {
					return err
				}
			}
		}
	}
	result, err := tx.Exec(
		`UPDATE trade_customer_quote_rounds SET status=$3::varchar(24),customer_feedback=$4,notes=$5,
		 sent_at=CASE WHEN $3::varchar(24) IN ('sent','accepted') THEN COALESCE(sent_at,NOW()) ELSE sent_at END,updated_at=NOW()
		 WHERE id=$1 AND order_id=$2`, quoteID, orderID, status, customerFeedback, notes,
	)
	if err != nil {
		return err
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return tx.Commit()
}

func (r *TradeRepo) UpdateCustomerQuotePayment(orderID, quoteID int64, status, currency string, amount float64) error {
	result, err := r.db.Exec(
		`UPDATE trade_customer_quote_rounds
		 SET payment_status=$3,payment_currency=$4,paid_amount=$5,updated_at=NOW()
		 WHERE id=$1 AND order_id=$2`,
		quoteID, orderID, status, currency, amount,
	)
	if err != nil {
		return err
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *TradeRepo) ListPositions() ([]model.TradePosition, error) {
	rows, err := r.db.Query(`SELECT id,code,name,description,stage,sort_order,enabled FROM trade_positions ORDER BY sort_order,id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	positions := make([]model.TradePosition, 0)
	positionIndex := make(map[int64]int)
	for rows.Next() {
		var position model.TradePosition
		if err := rows.Scan(&position.ID, &position.Code, &position.Name, &position.Description, &position.Stage, &position.SortOrder, &position.Enabled); err != nil {
			return nil, err
		}
		position.Members = []model.TradePositionMember{}
		positionIndex[position.ID] = len(positions)
		positions = append(positions, position)
	}
	memberRows, err := r.db.Query(
		`SELECT up.position_id,u.id,u.username,COALESCE(u.avatar,'') FROM trade_user_positions up
		 JOIN users u ON u.id=up.user_id WHERE u.status=1 ORDER BY u.username,u.id`,
	)
	if err != nil {
		return nil, err
	}
	defer memberRows.Close()
	for memberRows.Next() {
		var positionID int64
		var member model.TradePositionMember
		if err := memberRows.Scan(&positionID, &member.UserID, &member.Username, &member.Avatar); err != nil {
			return nil, err
		}
		if index, ok := positionIndex[positionID]; ok {
			positions[index].Members = append(positions[index].Members, member)
		}
	}
	return positions, memberRows.Err()
}

func (r *TradeRepo) ListUserPositions(userID int64) ([]model.TradePosition, error) {
	rows, err := r.db.Query(
		`SELECT p.id,p.code,p.name,p.description,p.stage,p.sort_order,p.enabled
		 FROM trade_user_positions up
		 JOIN trade_positions p ON p.id=up.position_id
		 WHERE up.user_id=$1 AND p.enabled=TRUE ORDER BY p.sort_order,p.id`, userID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	positions := make([]model.TradePosition, 0)
	for rows.Next() {
		var position model.TradePosition
		if err := rows.Scan(
			&position.ID, &position.Code, &position.Name, &position.Description,
			&position.Stage, &position.SortOrder, &position.Enabled,
		); err != nil {
			return nil, err
		}
		positions = append(positions, position)
	}
	return positions, rows.Err()
}

func (r *TradeRepo) SetPositionAssignments(assignments map[string][]int64, assignedBy int64) error {
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for code, userIDs := range assignments {
		var positionID int64
		if err := tx.QueryRow(`SELECT id FROM trade_positions WHERE code=$1`, code).Scan(&positionID); err != nil {
			return err
		}
		if _, err := tx.Exec(`DELETE FROM trade_user_positions WHERE position_id=$1`, positionID); err != nil {
			return err
		}
		seen := map[int64]struct{}{}
		for _, userID := range userIDs {
			if userID <= 0 {
				continue
			}
			if _, exists := seen[userID]; exists {
				continue
			}
			seen[userID] = struct{}{}
			if _, err := tx.Exec(`INSERT INTO trade_user_positions(user_id,position_id,assigned_by) SELECT $1,$2,$3 FROM users WHERE id=$1 AND status=1`, userID, positionID, assignedBy); err != nil {
				return err
			}
		}
	}
	return tx.Commit()
}

func (r *TradeRepo) PositionForStage(stage string) (*model.TradePosition, error) {
	var position model.TradePosition
	err := r.db.QueryRow(
		`SELECT id,code,name,description,stage,sort_order,enabled FROM trade_positions WHERE stage=$1 AND enabled=TRUE ORDER BY sort_order LIMIT 1`,
		stage,
	).Scan(&position.ID, &position.Code, &position.Name, &position.Description, &position.Stage, &position.SortOrder, &position.Enabled)
	return &position, err
}

func (r *TradeRepo) GetPositionByCode(code string) (*model.TradePosition, error) {
	var position model.TradePosition
	err := r.db.QueryRow(
		`SELECT id,code,name,description,stage,sort_order,enabled FROM trade_positions WHERE code=$1 AND enabled=TRUE LIMIT 1`,
		code,
	).Scan(&position.ID, &position.Code, &position.Name, &position.Description, &position.Stage, &position.SortOrder, &position.Enabled)
	return &position, err
}

func (r *TradeRepo) UserHasPosition(userID int64, positionID int64) (bool, error) {
	var exists bool
	err := r.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM trade_user_positions WHERE user_id=$1 AND position_id=$2)`, userID, positionID).Scan(&exists)
	return exists, err
}

func (r *TradeRepo) PositionUserIDs(positionID int64) ([]int64, error) {
	rows, err := r.db.Query(
		`SELECT u.id FROM trade_user_positions up JOIN users u ON u.id=up.user_id
		 WHERE up.position_id=$1 AND u.status=1 ORDER BY u.id`, positionID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := make([]int64, 0)
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		result = append(result, id)
	}
	return result, rows.Err()
}

func (r *TradeRepo) GetSettings() (*model.TradeSettings, error) {
	settings := &model.TradeSettings{
		PaymentMethods:           []string{},
		PaymentRecordPermissions: []model.TradePaymentRecordPermission{},
		PIProfile: model.TradePIProfile{
			CompanyName:  "YAERP Trading Co., Ltd.",
			AccountName:  "YAERP Trading Co., Ltd.",
			DefaultNotes: "All banking charges outside the beneficiary bank are for the buyer's account.",
		},
		Modules:         model.DefaultTradeModules(),
		OwnerVisibility: model.DefaultTradeOwnerVisibility(),
		PricingConfig:   model.DefaultTradePricingConfig(),
	}
	rows, err := r.db.Query(`SELECT setting_key,value FROM trade_settings WHERE setting_key IN ('payment_methods','payment_record_permissions','pi_profile','modules','owner_visibility','pricing_config')`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var key string
		var value []byte
		if err := rows.Scan(&key, &value); err != nil {
			return nil, err
		}
		switch key {
		case "payment_methods":
			if err := json.Unmarshal(value, &settings.PaymentMethods); err != nil {
				return nil, err
			}
		case "payment_record_permissions":
			if err := json.Unmarshal(value, &settings.PaymentRecordPermissions); err != nil {
				return nil, err
			}
		case "pi_profile":
			if err := json.Unmarshal(value, &settings.PIProfile); err != nil {
				return nil, err
			}
		case "modules":
			if err := json.Unmarshal(value, &settings.Modules); err != nil {
				return nil, err
			}
		case "owner_visibility":
			if err := json.Unmarshal(value, &settings.OwnerVisibility); err != nil {
				return nil, err
			}
		case "pricing_config":
			if err := json.Unmarshal(value, &settings.PricingConfig); err != nil {
				return nil, err
			}
		}
	}
	if settings.PricingConfig.DefaultUSDCNYRate <= 0 {
		settings.PricingConfig.DefaultUSDCNYRate = 7.20
	}
	if settings.PricingConfig.MonthlyExchangeRates == nil {
		settings.PricingConfig.MonthlyExchangeRates = map[string]map[string]float64{}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return settings, nil
}

func (r *TradeRepo) UpdateModules(userID int64, modules model.TradeModules) error {
	return r.saveSetting(userID, "modules", modules)
}

func (r *TradeRepo) UpdateOwnerVisibility(userID int64, visibility model.TradeOwnerVisibility) error {
	return r.saveSetting(userID, "owner_visibility", visibility)
}

func (r *TradeRepo) UpdatePricingConfig(userID int64, cfg model.TradePricingConfig) error {
	return r.saveSetting(userID, "pricing_config", cfg)
}

func (r *TradeRepo) GetCompanyPackingLists() ([]model.TradeCompanyPackingListProfile, error) {
	var raw []byte
	err := r.db.QueryRow(`SELECT value FROM trade_settings WHERE setting_key='company_packing_lists'`).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var profiles []model.TradeCompanyPackingListProfile
	if err := json.Unmarshal(raw, &profiles); err != nil {
		return nil, err
	}
	return profiles, nil
}

func (r *TradeRepo) SaveCompanyPackingLists(userID int64, profiles []model.TradeCompanyPackingListProfile) error {
	return r.saveSetting(userID, "company_packing_lists", profiles)
}

func (r *TradeRepo) saveSetting(userID int64, key string, setting any) error {
	value, err := json.Marshal(setting)
	if err != nil {
		return err
	}
	_, err = r.db.Exec(
		`INSERT INTO trade_settings(setting_key,value,updated_by,updated_at) VALUES($1,$2,$3,NOW())
		 ON CONFLICT(setting_key) DO UPDATE SET value=EXCLUDED.value,updated_by=EXCLUDED.updated_by,updated_at=NOW()`,
		key, value, userID,
	)
	return err
}

// UpdateOrderDeal sets the deal date, settlement month and, when given, the
// shipping address.
func (r *TradeRepo) UpdateOrderDeal(orderID int64, dealDate *time.Time, settlementMonth string, shippingAddress *string) error {
	result, err := r.db.Exec(
		`UPDATE trade_orders SET deal_date=$2,settlement_month=$3,
		 shipping_address=COALESCE($4,shipping_address),updated_at=NOW()
		 WHERE id=$1 AND deleted_at IS NULL`,
		orderID, dealDate, settlementMonth, shippingAddress,
	)
	if err != nil {
		return err
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *TradeRepo) UpdateOrderOwner(orderID, ownerID int64) error {
	result, err := r.db.Exec(
		`UPDATE trade_orders SET owner_id=$2, updated_at=NOW()
		 WHERE id=$1 AND deleted_at IS NULL`,
		orderID, ownerID,
	)
	if err != nil {
		return fmt.Errorf("update trade order owner: %w", err)
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// MarkOrderDealt records the deal date of an order that had none yet, e.g.
// a quote that the customer has just accepted.
func (r *TradeRepo) MarkOrderDealt(orderID int64, dealDate time.Time, settlementMonth string) error {
	_, err := r.db.Exec(
		`UPDATE trade_orders SET deal_date=$2,settlement_month=$3
		 WHERE id=$1 AND deal_date IS NULL AND deleted_at IS NULL`,
		orderID, dealDate, settlementMonth,
	)
	return err
}

// SetMonthExchangeRate applies a CNY rate to the orders of a settlement month
// sold in currency and returns how many orders changed.
func (r *TradeRepo) SetMonthExchangeRate(settlementMonth, currency string, rate float64, onlyMissing bool) (int64, error) {
	result, err := r.db.Exec(
		`UPDATE trade_orders SET quote_exchange_rate_cny=$3,updated_at=NOW()
		 WHERE deleted_at IS NULL AND settlement_month=$1 AND UPPER(currency)=$2
		   AND stage <> 'cancelled' AND (NOT $4 OR quote_exchange_rate_cny <= 0)`,
		settlementMonth, strings.ToUpper(currency), rate, onlyMissing,
	)
	if err != nil {
		return 0, err
	}
	return result.RowsAffected()
}

// ImportedOrderNumbers maps the given import keys to the order numbers that
// already hold them.
func (r *TradeRepo) ImportedOrderNumbers(keys []string) (map[string]string, error) {
	found := make(map[string]string)
	if len(keys) == 0 {
		return found, nil
	}
	rows, err := r.db.Query(
		`SELECT import_key, order_no FROM trade_orders
		 WHERE deleted_at IS NULL AND import_key = ANY($1)`, pq.Array(keys),
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var key, orderNo string
		if err := rows.Scan(&key, &orderNo); err != nil {
			return nil, err
		}
		found[key] = orderNo
	}
	return found, rows.Err()
}

// SheetImportedImageNames returns the photo file names of orders imported
// from a monthly workbook, by order number; the names carry the sales
// channel's order reference (20261008-002 1-31822.jpg).
func (r *TradeRepo) SheetImportedImageNames(userID int64, canViewAll bool) (map[string][]string, error) {
	rows, err := r.db.Query(
		`SELECT o.order_no, a.filename
		 FROM trade_item_images image
		 JOIN trade_orders o ON o.id = image.order_id
		 JOIN attachments a ON a.id = image.attachment_id
		 WHERE o.deleted_at IS NULL AND o.import_key LIKE 'sheet:%' AND a.filename ~ '[0-9]-[0-9]{5}'
		   AND ($1 OR o.owner_id = $2)`,
		canViewAll, userID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	found := make(map[string][]string)
	for rows.Next() {
		var orderNo, name string
		if err := rows.Scan(&orderNo, &name); err != nil {
			return nil, err
		}
		found[orderNo] = append(found[orderNo], name)
	}
	return found, rows.Err()
}

// SettlementMonths lists the months that hold orders, newest first.
func (r *TradeRepo) SettlementMonths(userID int64, canViewAll bool, stages []string) ([]model.TradeSettlementMonth, error) {
	rows, err := r.db.Query(
		`SELECT settlement_month, COUNT(*) FROM trade_orders o
		 WHERE deleted_at IS NULL AND settlement_month <> ''
		   AND ($1 OR o.owner_id = $2 OR o.stage = ANY($3))
		 GROUP BY settlement_month ORDER BY settlement_month DESC`,
		canViewAll, userID, pq.Array(stages),
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	months := make([]model.TradeSettlementMonth, 0)
	for rows.Next() {
		var month model.TradeSettlementMonth
		if err := rows.Scan(&month.Month, &month.Orders); err != nil {
			return nil, err
		}
		months = append(months, month)
	}
	return months, rows.Err()
}

func (r *TradeRepo) UpdateOrderPricingMode(orderID int64, pricingMode string, ordoroGrossAmount float64) error {
	mode := strings.TrimSpace(pricingMode)
	if mode != model.TradePricingModeOrdoroBundled {
		mode = model.TradePricingModeItemized
	}
	result, err := r.db.Exec(
		`UPDATE trade_orders SET pricing_mode=$2, ordoro_gross_amount=$3, updated_at=NOW()
		 WHERE id=$1 AND deleted_at IS NULL`,
		orderID, mode, ordoroGrossAmount,
	)
	if err != nil {
		return err
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// UpdateOrderPricingHeader sets the selling currency, its CNY rate, the
// payment fee charged to the customer and, when given, the payment method
// (without overwriting any custom payment_terms already configured on the order).
func (r *TradeRepo) UpdateOrderPricingHeader(orderID int64, currency string, rateCNY, paymentFee float64, paymentMethod *string) error {
	cur := strings.TrimSpace(currency)
	result, err := r.db.Exec(
		`UPDATE trade_orders SET
		 currency=CASE WHEN $2::text <> '' THEN $2::text ELSE currency END,
		 quote_exchange_rate_cny=$3,
		 payment_fee_amount=$4,
		 payment_method=COALESCE($5::text, payment_method),
		 payment_terms=CASE WHEN TRIM(COALESCE(payment_terms,''))='' THEN COALESCE($5::text, payment_terms) ELSE payment_terms END,
		 updated_at=NOW()
		 WHERE id=$1 AND deleted_at IS NULL`,
		orderID, cur, rateCNY, paymentFee, paymentMethod,
	)
	if err != nil {
		return err
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// UpdateOrderFreightBilling updates freight_mode and quoted_freight_amount on a trade order.
func (r *TradeRepo) UpdateOrderFreightBilling(orderID int64, freightMode *string, quotedFreight *float64) error {
	result, err := r.db.Exec(
		`UPDATE trade_orders SET
		 freight_mode = COALESCE($2, freight_mode),
		 quoted_freight_amount = COALESCE($3, quoted_freight_amount),
		 updated_at = NOW()
		 WHERE id = $1 AND deleted_at IS NULL`,
		orderID, freightMode, quotedFreight,
	)
	if err != nil {
		return err
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *TradeRepo) UpdateSettings(userID int64, settings *model.TradeSettings) error {
	paymentValue, err := json.Marshal(settings.PaymentMethods)
	if err != nil {
		return err
	}
	profileValue, err := json.Marshal(settings.PIProfile)
	if err != nil {
		return err
	}
	paymentPermissionValue, err := json.Marshal(settings.PaymentRecordPermissions)
	if err != nil {
		return err
	}
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, entry := range []struct {
		key   string
		value []byte
	}{
		{key: "payment_methods", value: paymentValue},
		{key: "payment_record_permissions", value: paymentPermissionValue},
		{key: "pi_profile", value: profileValue},
	} {
		if _, err := tx.Exec(
			`INSERT INTO trade_settings(setting_key,value,updated_by,updated_at) VALUES($1,$2,$3,NOW())
			 ON CONFLICT(setting_key) DO UPDATE SET value=EXCLUDED.value,updated_by=EXCLUDED.updated_by,updated_at=NOW()`,
			entry.key, entry.value, userID,
		); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (r *TradeRepo) SetInspectionGalleryDirectory(orderID, directoryID int64) error {
	_, err := r.db.Exec(`UPDATE trade_orders SET inspection_gallery_directory_id=$2,updated_at=NOW()
	 WHERE id=$1 AND deleted_at IS NULL`, orderID, directoryID)
	return err
}

func (r *TradeRepo) SetPaymentGalleryDirectory(orderID, directoryID int64) error {
	_, err := r.db.Exec(`UPDATE trade_orders SET payment_gallery_directory_id=$2,updated_at=NOW()
	 WHERE id=$1 AND deleted_at IS NULL`, orderID, directoryID)
	return err
}

// CreateInspectionPhoto persists an inspection/product/packing photo and, when
// photo_category != 'packing' and an order_item_id is present, atomically syncs
// the attachment into trade_item_images (deduplicated by (order_item_id, attachment_id)).
func (r *TradeRepo) CreateInspectionPhoto(photo *model.TradeInspectionPhoto) error {
	category := photo.PhotoCategory
	if category != model.TradePhotoCategoryPacking {
		category = model.TradePhotoCategoryProduct
	}
	photo.PhotoCategory = category

	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if err := tx.QueryRow(
		`INSERT INTO trade_inspection_photos(order_id,order_item_id,attachment_id,gallery_directory_id,note,photo_category,uploaded_by,created_at)
		 VALUES($1,$2,$3,$4,$5,$6,$7,NOW()) ON CONFLICT(order_id,attachment_id) DO UPDATE SET
		 order_item_id=COALESCE(EXCLUDED.order_item_id, trade_inspection_photos.order_item_id),
		 gallery_directory_id=COALESCE(EXCLUDED.gallery_directory_id, trade_inspection_photos.gallery_directory_id),
		 note=CASE WHEN TRIM(EXCLUDED.note)<>'' THEN EXCLUDED.note ELSE trade_inspection_photos.note END,
		 photo_category=EXCLUDED.photo_category
		 RETURNING id,created_at`,
		photo.OrderID, photo.OrderItemID, photo.AttachmentID, photo.GalleryDirectoryID, photo.Note, category, photo.UploadedBy,
	).Scan(&photo.ID, &photo.CreatedAt); err != nil {
		return err
	}
	if category != model.TradePhotoCategoryPacking && photo.OrderItemID != nil && *photo.OrderItemID > 0 {
		if _, err := tx.Exec(
			`INSERT INTO trade_item_images(order_id,order_item_id,attachment_id,uploaded_by,created_at)
			 SELECT item.order_id,item.id,$3,$4,NOW() FROM trade_order_items item
			 WHERE item.order_id=$1 AND item.id=$2
			 ON CONFLICT(order_item_id,attachment_id) DO NOTHING`,
			photo.OrderID, *photo.OrderItemID, photo.AttachmentID, photo.UploadedBy,
		); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (r *TradeRepo) ListInspectionPhotos(orderID int64) ([]model.TradeInspectionPhoto, error) {
	rows, err := r.db.Query(
		`SELECT p.id,p.order_id,p.order_item_id,item.line_no,COALESCE(item.sku,''),p.attachment_id,COALESCE(a.content_hash,''),a.filename,
		 p.note,COALESCE(p.photo_category,'product'),p.uploaded_by,COALESCE(u.username,''),p.gallery_directory_id,p.created_at
		 FROM trade_inspection_photos p JOIN attachments a ON a.id=p.attachment_id
		 LEFT JOIN trade_order_items item ON item.id=p.order_item_id
		 LEFT JOIN users u ON u.id=p.uploaded_by WHERE p.order_id=$1 ORDER BY p.created_at DESC,p.id DESC`, orderID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := make([]model.TradeInspectionPhoto, 0)
	for rows.Next() {
		var photo model.TradeInspectionPhoto
		var itemID, directoryID, lineNo sql.NullInt64
		if err := rows.Scan(&photo.ID, &photo.OrderID, &itemID, &lineNo, &photo.SKU, &photo.AttachmentID, &photo.ContentHash,
			&photo.Filename, &photo.Note, &photo.PhotoCategory, &photo.UploadedBy, &photo.UploadedByName, &directoryID, &photo.CreatedAt); err != nil {
			return nil, err
		}
		if itemID.Valid {
			photo.OrderItemID = &itemID.Int64
		}
		if lineNo.Valid {
			value := int(lineNo.Int64)
			photo.OrderItemLineNo = &value
		}
		if directoryID.Valid {
			photo.GalleryDirectoryID = &directoryID.Int64
		}
		result = append(result, photo)
	}
	return result, rows.Err()
}

// ListInspectionPhotosByOrderIDs batch-loads inspection photos for multiple orders
// in a single query so order list endpoints can display inline order photos without N+1 queries.
func (r *TradeRepo) ListInspectionPhotosByOrderIDs(orderIDs []int64) (map[int64][]model.TradeInspectionPhoto, error) {
	result := make(map[int64][]model.TradeInspectionPhoto, len(orderIDs))
	if len(orderIDs) == 0 {
		return result, nil
	}
	rows, err := r.db.Query(
		`SELECT p.id,p.order_id,p.order_item_id,item.line_no,COALESCE(item.sku,''),p.attachment_id,COALESCE(a.content_hash,''),a.filename,
		 p.note,COALESCE(p.photo_category,'product'),p.uploaded_by,COALESCE(u.username,''),p.gallery_directory_id,p.created_at
		 FROM trade_inspection_photos p JOIN attachments a ON a.id=p.attachment_id
		 LEFT JOIN trade_order_items item ON item.id=p.order_item_id
		 LEFT JOIN users u ON u.id=p.uploaded_by
		 WHERE p.order_id = ANY($1)
		 ORDER BY p.order_id ASC, p.created_at DESC, p.id DESC`, pq.Array(orderIDs),
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var photo model.TradeInspectionPhoto
		var itemID, directoryID, lineNo sql.NullInt64
		if err := rows.Scan(&photo.ID, &photo.OrderID, &itemID, &lineNo, &photo.SKU, &photo.AttachmentID, &photo.ContentHash,
			&photo.Filename, &photo.Note, &photo.PhotoCategory, &photo.UploadedBy, &photo.UploadedByName, &directoryID, &photo.CreatedAt); err != nil {
			return nil, err
		}
		if itemID.Valid {
			photo.OrderItemID = &itemID.Int64
		}
		if lineNo.Valid {
			value := int(lineNo.Int64)
			photo.OrderItemLineNo = &value
		}
		if directoryID.Valid {
			photo.GalleryDirectoryID = &directoryID.Int64
		}
		result[photo.OrderID] = append(result[photo.OrderID], photo)
	}
	return result, rows.Err()
}

// SetOrderPackingPhotos atomically marks the specified order attachments as
// packing (box + label) photos and moves all other order inspection photos back
// to product photos. Any selected attachment that only existed in trade_item_images
// is promoted into trade_inspection_photos with photo_category='packing'.
func (r *TradeRepo) SetOrderPackingPhotos(orderID, userID int64, attachmentIDs []int64) error {
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	type orderAttachmentMeta struct {
		inInspection bool
		orderItemID  sql.NullInt64
	}
	valid := make(map[int64]orderAttachmentMeta)

	rows, err := tx.Query(
		`SELECT attachment_id, order_item_id FROM trade_inspection_photos WHERE order_id = $1`, orderID,
	)
	if err != nil {
		return err
	}
	for rows.Next() {
		var attID int64
		var itemID sql.NullInt64
		if err := rows.Scan(&attID, &itemID); err != nil {
			rows.Close()
			return err
		}
		valid[attID] = orderAttachmentMeta{inInspection: true, orderItemID: itemID}
	}
	if err := rows.Close(); err != nil {
		return err
	}

	itemRows, err := tx.Query(
		`SELECT attachment_id, order_item_id FROM trade_item_images WHERE order_id = $1`, orderID,
	)
	if err != nil {
		return err
	}
	for itemRows.Next() {
		var attID int64
		var itemID sql.NullInt64
		if err := itemRows.Scan(&attID, &itemID); err != nil {
			itemRows.Close()
			return err
		}
		if _, exists := valid[attID]; !exists {
			valid[attID] = orderAttachmentMeta{inInspection: false, orderItemID: itemID}
		}
	}
	if err := itemRows.Close(); err != nil {
		return err
	}

	for _, attID := range attachmentIDs {
		if _, ok := valid[attID]; !ok {
			return fmt.Errorf("图片 #%d 不属于当前业务单", attID)
		}
	}

	if _, err := tx.Exec(
		`UPDATE trade_inspection_photos SET photo_category = 'product' WHERE order_id = $1 AND photo_category = 'packing'`,
		orderID,
	); err != nil {
		return err
	}

	for _, attID := range attachmentIDs {
		meta := valid[attID]
		if meta.inInspection {
			if _, err := tx.Exec(
				`UPDATE trade_inspection_photos SET photo_category = 'packing' WHERE order_id = $1 AND attachment_id = $2`,
				orderID, attID,
			); err != nil {
				return err
			}
		} else {
			var itemIDPtr *int64
			if meta.orderItemID.Valid {
				v := meta.orderItemID.Int64
				itemIDPtr = &v
			}
			if _, err := tx.Exec(
				`INSERT INTO trade_inspection_photos(order_id, order_item_id, attachment_id, note, photo_category, uploaded_by, created_at)
				 VALUES($1, $2, $3, '装箱完成图', 'packing', $4, NOW())
				 ON CONFLICT(order_id, attachment_id) DO UPDATE SET photo_category = 'packing'`,
				orderID, itemIDPtr, attID, userID,
			); err != nil {
				return err
			}
		}
	}

	// Ensure any non-packing product photos that link to an item (or belong to a
	// single-active-item order) are mirrored into trade_item_images as well.
	if _, err := tx.Exec(
		`WITH single_active_item AS (
			SELECT order_id, MIN(id) AS only_item_id
			FROM trade_order_items
			WHERE order_id = $1
			  AND `+tradeActiveItemSQL+`
			  AND NOT (
				quantity > 0
				AND cancelled_quantity >= quantity
				AND cancel_settlement IN ('refunded', 'credit')
			  )
			GROUP BY order_id
			HAVING COUNT(*) = 1
		),
		updated_links AS (
			UPDATE trade_inspection_photos p
			SET order_item_id = sai.only_item_id
			FROM single_active_item sai
			WHERE p.order_id = sai.order_id
			  AND p.order_item_id IS NULL
			  AND COALESCE(p.photo_category, 'product') <> 'packing'
			RETURNING p.order_id, p.order_item_id, p.attachment_id, p.uploaded_by, p.created_at
		)
		INSERT INTO trade_item_images(order_id, order_item_id, attachment_id, uploaded_by, created_at)
		SELECT p.order_id,
		       COALESCE(p.order_item_id, sai.only_item_id),
		       p.attachment_id,
		       p.uploaded_by,
		       p.created_at
		FROM trade_inspection_photos p
		LEFT JOIN single_active_item sai ON sai.order_id = p.order_id
		WHERE p.order_id = $1
		  AND COALESCE(p.photo_category, 'product') <> 'packing'
		  AND COALESCE(p.order_item_id, sai.only_item_id) IS NOT NULL
		ON CONFLICT(order_item_id, attachment_id) DO NOTHING`,
		orderID,
	); err != nil {
		return err
	}

	return tx.Commit()
}

func (r *TradeRepo) CreatePaymentProof(proof *model.TradePaymentProof) error {
	return r.db.QueryRow(
		`INSERT INTO trade_customer_payment_proofs(order_id,quote_id,attachment_id,gallery_directory_id,note,uploaded_by,created_at)
		 SELECT $1,q.id,$3,$4,$5,$6,NOW()
		 FROM trade_customer_quote_rounds q WHERE q.id=$2 AND q.order_id=$1
		 ON CONFLICT(quote_id,attachment_id) DO UPDATE SET gallery_directory_id=EXCLUDED.gallery_directory_id,
		 note=EXCLUDED.note,deleted_at=NULL,deleted_by=NULL RETURNING id,created_at`,
		proof.OrderID, proof.QuoteID, proof.AttachmentID, proof.GalleryDirectoryID, proof.Note, proof.UploadedBy,
	).Scan(&proof.ID, &proof.CreatedAt)
}

func (r *TradeRepo) ListPaymentProofs(orderID int64) ([]model.TradePaymentProof, error) {
	rows, err := r.db.Query(
		`SELECT p.id,p.order_id,p.quote_id,p.attachment_id,COALESCE(a.content_hash,''),a.filename,a.mime_type,a.size,p.note,p.uploaded_by,
			 COALESCE(u.username,''),p.gallery_directory_id,p.created_at
		 FROM trade_customer_payment_proofs p
		 JOIN attachments a ON a.id=p.attachment_id
		 LEFT JOIN users u ON u.id=p.uploaded_by
		 WHERE p.order_id=$1 AND p.deleted_at IS NULL ORDER BY p.created_at DESC,p.id DESC`, orderID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := make([]model.TradePaymentProof, 0)
	for rows.Next() {
		var proof model.TradePaymentProof
		var directoryID sql.NullInt64
		if err := rows.Scan(
			&proof.ID, &proof.OrderID, &proof.QuoteID, &proof.AttachmentID, &proof.ContentHash, &proof.Filename,
			&proof.MimeType, &proof.Size,
			&proof.Note, &proof.UploadedBy, &proof.UploadedByName, &directoryID, &proof.CreatedAt,
		); err != nil {
			return nil, err
		}
		if directoryID.Valid {
			proof.GalleryDirectoryID = &directoryID.Int64
		}
		result = append(result, proof)
	}
	return result, rows.Err()
}

func (r *TradeRepo) ListPaymentProofReferencesByAttachment(attachmentID int64) ([]model.TradePaymentProof, error) {
	rows, err := r.db.Query(
		`SELECT order_id,uploaded_by,deleted_at
		 FROM trade_customer_payment_proofs
		 WHERE attachment_id=$1`, attachmentID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := make([]model.TradePaymentProof, 0)
	for rows.Next() {
		var proof model.TradePaymentProof
		if err := rows.Scan(&proof.OrderID, &proof.UploadedBy, &proof.DeletedAt); err != nil {
			return nil, err
		}
		result = append(result, proof)
	}
	return result, rows.Err()
}

type TradeItemImageAttachmentRef struct {
	OrderID int64
	Source  string
}

type TradeOrderImageSKUBinding struct {
	AttachmentID int64
	OrderID      int64
	OrderItemID  *int64
	UploadedBy   int64
	InGallery    bool
}

// ListOrderImageSKUBindings returns all active order-linked attachments
// (product item images + inspection/packing photos) the caller is authorized
// to manage, ordered so item-specific links win over order-level links.
func (r *TradeRepo) ListOrderImageSKUBindings(userID int64, canViewAll bool) ([]TradeOrderImageSKUBinding, error) {
	rows, err := r.db.Query(
		`SELECT attachment_id, order_id, order_item_id, uploaded_by, in_gallery
		 FROM (
			SELECT ti.attachment_id, ti.order_id, ti.order_item_id::bigint AS order_item_id,
			       COALESCE(ti.uploaded_by, o.owner_id, 0) AS uploaded_by,
			       EXISTS(SELECT 1 FROM gallery_images gi WHERE gi.attachment_id = ti.attachment_id) AS in_gallery,
			       1 AS prio
			  FROM trade_item_images ti
			  JOIN trade_orders o ON o.id = ti.order_id AND o.deleted_at IS NULL
			  JOIN attachments a ON a.id = ti.attachment_id AND a.mime_type LIKE 'image/%'
			 WHERE $1 OR o.owner_id = $2 OR a.uploader_id = $2
			UNION ALL
			SELECT ip.attachment_id, ip.order_id, ip.order_item_id,
			       COALESCE(ip.uploaded_by, o.owner_id, 0) AS uploaded_by,
			       EXISTS(SELECT 1 FROM gallery_images gi WHERE gi.attachment_id = ip.attachment_id) AS in_gallery,
			       CASE WHEN ip.order_item_id IS NOT NULL THEN 2 ELSE 3 END AS prio
			  FROM trade_inspection_photos ip
			  JOIN trade_orders o ON o.id = ip.order_id AND o.deleted_at IS NULL
			  JOIN attachments a ON a.id = ip.attachment_id AND a.mime_type LIKE 'image/%'
			 WHERE $1 OR o.owner_id = $2 OR a.uploader_id = $2
		 ) combined
		 ORDER BY prio ASC, attachment_id DESC`,
		canViewAll, userID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]TradeOrderImageSKUBinding, 0)
	for rows.Next() {
		var item TradeOrderImageSKUBinding
		var orderItemID sql.NullInt64
		if err := rows.Scan(&item.AttachmentID, &item.OrderID, &orderItemID, &item.UploadedBy, &item.InGallery); err != nil {
			return nil, err
		}
		if orderItemID.Valid && orderItemID.Int64 > 0 {
			val := orderItemID.Int64
			item.OrderItemID = &val
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (r *TradeRepo) ListInspectionPhotoOrderIDsByAttachment(attachmentID int64) ([]int64, error) {
	rows, err := r.db.Query(`SELECT DISTINCT order_id FROM trade_inspection_photos WHERE attachment_id = $1`, attachmentID)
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

func (r *TradeRepo) ListItemImageOrdersByAttachment(attachmentID int64) ([]TradeItemImageAttachmentRef, error) {
	rows, err := r.db.Query(
		`SELECT DISTINCT order_id, 'inquiry'::text FROM trade_item_images WHERE attachment_id = $1`,
		attachmentID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	refs := make([]TradeItemImageAttachmentRef, 0)
	for rows.Next() {
		var ref TradeItemImageAttachmentRef
		if err := rows.Scan(&ref.OrderID, &ref.Source); err != nil {
			return nil, err
		}
		refs = append(refs, ref)
	}
	return refs, rows.Err()
}

func (r *TradeRepo) SoftDeletePaymentProof(orderID, proofID, deletedBy int64) error {
	result, err := r.db.Exec(
		`UPDATE trade_customer_payment_proofs
		 SET deleted_at=NOW(),deleted_by=$3
		 WHERE order_id=$1 AND id=$2 AND deleted_at IS NULL`,
		orderID, proofID, deletedBy,
	)
	if err != nil {
		return fmt.Errorf("delete customer payment proof: %w", err)
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (r *TradeRepo) ListPackingGroups(orderID int64) ([]model.TradePackingGroup, error) {
	rows, err := r.db.Query(
		`SELECT id,order_id,group_no,length_cm,width_cm,height_cm,weight_kg,
		 volumetric_weight_kg,copies,items,notes,created_at,updated_at
		 FROM trade_packing_groups WHERE order_id=$1 ORDER BY group_no,id`, orderID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	groups := make([]model.TradePackingGroup, 0)
	for rows.Next() {
		var group model.TradePackingGroup
		var itemsRaw []byte
		if err := rows.Scan(
			&group.ID, &group.OrderID, &group.GroupNo, &group.LengthCM, &group.WidthCM,
			&group.HeightCM, &group.WeightKG, &group.VolumetricWeightKG, &group.Copies,
			&itemsRaw, &group.Notes, &group.CreatedAt, &group.UpdatedAt,
		); err != nil {
			return nil, err
		}
		group.Items = []model.TradePackingGroupItem{}
		if err := json.Unmarshal(itemsRaw, &group.Items); err != nil {
			return nil, err
		}
		groups = append(groups, group)
	}
	return groups, rows.Err()
}

func (r *TradeRepo) ReplacePackingGroups(orderID int64, groups []model.TradePackingGroup) error {
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`DELETE FROM trade_packing_groups WHERE order_id=$1`, orderID); err != nil {
		return err
	}
	packedByItem := make(map[int64]float64)
	cartonsByItem := make(map[int64]int)
	for index := range groups {
		group := &groups[index]
		itemsRaw, err := json.Marshal(group.Items)
		if err != nil {
			return err
		}
		if err := tx.QueryRow(
			`INSERT INTO trade_packing_groups(order_id,group_no,length_cm,width_cm,height_cm,weight_kg,
			 volumetric_weight_kg,copies,items,notes,created_at,updated_at)
			 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW(),NOW()) RETURNING id,created_at,updated_at`,
			orderID, group.GroupNo, group.LengthCM, group.WidthCM, group.HeightCM, group.WeightKG,
			group.VolumetricWeightKG, group.Copies, itemsRaw, group.Notes,
		).Scan(&group.ID, &group.CreatedAt, &group.UpdatedAt); err != nil {
			return err
		}
		for _, item := range group.Items {
			packedByItem[item.OrderItemID] += item.Quantity * float64(group.Copies)
			cartonsByItem[item.OrderItemID] += group.Copies
		}
	}
	if _, err := tx.Exec(`UPDATE trade_order_items SET packed_quantity=0,carton_count=0,updated_at=NOW() WHERE order_id=$1`, orderID); err != nil {
		return err
	}
	for itemID, quantity := range packedByItem {
		result, err := tx.Exec(
			`UPDATE trade_order_items SET packed_quantity=$3,carton_count=$4,status='已装箱',updated_at=NOW()
			 WHERE id=$1 AND order_id=$2`, itemID, orderID, quantity, cartonsByItem[itemID],
		)
		if err != nil {
			return err
		}
		if affected, _ := result.RowsAffected(); affected == 0 {
			return fmt.Errorf("packing item %d does not belong to order", itemID)
		}
	}
	return tx.Commit()
}

func (r *TradeRepo) MarkOrderForRepurchase(orderID, actorID int64, expectedStage, reason string) error {
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var fromStage string
	if err := tx.QueryRow(
		`SELECT stage FROM trade_orders WHERE id=$1 AND deleted_at IS NULL FOR UPDATE`, orderID,
	).Scan(&fromStage); err != nil {
		return err
	}
	if fromStage == model.TradeStageCancelled || (expectedStage != "" && fromStage != expectedStage) {
		return fmt.Errorf("业务单当前阶段已发生变化，请刷新后重试")
	}
	if _, err := tx.Exec(
		`UPDATE trade_orders SET stage='purchase',stage_updated_at=NOW(),rework_required=TRUE,
		 rework_reason=$2,rework_count=rework_count+1,updated_at=NOW() WHERE id=$1`, orderID, reason,
	); err != nil {
		return err
	}
	if _, err := tx.Exec(
		`UPDATE trade_order_items
		 SET status='采购错误，待重新采购',
		     workflow_data = COALESCE(workflow_data, '{}'::jsonb) || '{"purchase_status":"待采购"}'::jsonb,
		     updated_at=NOW()
		 WHERE order_id=$1 AND `+tradeActiveItemSQL+` AND (quantity <= 0 OR cancelled_quantity < quantity)`, orderID,
	); err != nil {
		return err
	}
	snapshot, _ := json.Marshal(map[string]any{"rework_reason": reason, "source_stage": fromStage})
	if _, err := tx.Exec(
		`INSERT INTO trade_order_stage_events(order_id,from_stage,to_stage,actor_id,note,snapshot)
		 VALUES($1,$2,'purchase',$3,$4,$5)`, orderID, fromStage, actorID, "发货异常，退回采购："+reason, snapshot,
	); err != nil {
		return err
	}
	return tx.Commit()
}

func (r *TradeRepo) ClearOrderRework(orderID int64) error {
	_, err := r.db.Exec(
		`UPDATE trade_orders SET rework_required=FALSE,rework_reason='',updated_at=NOW()
		 WHERE id=$1 AND deleted_at IS NULL`, orderID,
	)
	return err
}

func (r *TradeRepo) UpdateLabelSettings(orderID int64, request *model.UpdateTradeLabelSettingsRequest) error {
	offsetX := request.MarginLeftMM
	if request.OffsetXMM != nil {
		offsetX = *request.OffsetXMM
	}
	offsetY := request.MarginTopMM
	if request.OffsetYMM != nil {
		offsetY = *request.OffsetYMM
	}
	_, err := r.db.Exec(`UPDATE trade_orders SET label_width_mm=$2,label_height_mm=$3,label_paper_size=$4,
	 label_paper_width_mm=$5,label_paper_height_mm=$6,label_orientation=$7,label_margin_top_mm=$8,
	 label_margin_right_mm=$9,label_margin_bottom_mm=$10,label_margin_left_mm=$11,label_gap_x_mm=$12,
	 label_gap_y_mm=$13,label_content_scale=$14,label_start_slot=$15,label_offset_x_mm=$16,
	 label_offset_y_mm=$17,updated_at=NOW()
	 WHERE id=$1 AND deleted_at IS NULL`,
		orderID, request.WidthMM, request.HeightMM, request.PaperSize, request.PaperWidthMM,
		request.PaperHeightMM, request.Orientation, request.MarginTopMM, request.MarginRightMM,
		request.MarginBottomMM, request.MarginLeftMM, request.GapXMM, request.GapYMM,
		request.ContentScale, request.StartSlot, offsetX, offsetY)
	return err
}

func (r *TradeRepo) UpdateOrderSKULabelScene(orderID int64, sceneJSON []byte) error {
	trimmed := strings.TrimSpace(string(sceneJSON))
	if trimmed == "" || trimmed == "null" {
		_, err := r.db.Exec(
			`UPDATE trade_orders SET sku_label_scene = NULL, updated_at = NOW() WHERE id = $1 AND deleted_at IS NULL`,
			orderID,
		)
		return err
	}
	_, err := r.db.Exec(
		`UPDATE trade_orders SET sku_label_scene = $2::jsonb, updated_at = NOW() WHERE id = $1 AND deleted_at IS NULL`,
		orderID, trimmed,
	)
	return err
}

func (r *TradeRepo) Dashboard(userID int64, isAdmin bool) (*model.TradeDashboard, error) {
	return r.DashboardScoped(userID, isAdmin, nil, true)
}

func (r *TradeRepo) DashboardScoped(userID int64, canViewAll bool, stages []string, includeCustomers bool) (*model.TradeDashboard, error) {
	now := time.Now()
	monthStr := now.Format("2006-01")
	start := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, now.Location())
	end := start.AddDate(0, 1, 0)
	return r.DashboardScopedForCycle(userID, canViewAll, stages, includeCustomers, monthStr, start, end)
}

// DashboardScopedForCycle aggregates Trade KPIs in a single table scan of
// trade_orders and matches "本月完成" against the exact active settlement month
// (never updated_at, so touching/re-importing historical orders never inflates it).
func (r *TradeRepo) DashboardScopedForCycle(
	userID int64,
	canViewAll bool,
	stages []string,
	includeCustomers bool,
	currentSettlementMonth string,
	cycleStart, cycleEnd time.Time,
) (*model.TradeDashboard, error) {
	dashboard := &model.TradeDashboard{StageCounts: map[string]int64{}}
	if err := r.db.QueryRow(
		`SELECT
		     COUNT(*) FILTER (WHERE cooperation_stage = 'cooperating'),
		     COUNT(*) FILTER (WHERE cooperation_stage <> 'cooperating')
		   FROM trade_customers
		  WHERE deleted_at IS NULL AND $1::boolean AND ($2::boolean OR owner_id = $3::bigint)`,
		includeCustomers, canViewAll, userID,
	).Scan(&dashboard.CooperatingCustomerCount, &dashboard.UnconvertedCustomerCount); err != nil {
		return nil, fmt.Errorf("count trade customers: %w", err)
	}
	dashboard.CustomerCount = dashboard.CooperatingCustomerCount
	todayStr := time.Now().Format("2006-01-02")
	rows, err := r.db.Query(
		`SELECT
			o.stage,
			COUNT(*),
			COUNT(*) FILTER (WHERE o.stage IN ('inquiry','supplier_quote','quotation') AND o.quote_deadline IS NOT NULL AND o.quote_deadline < $7::date),
			COUNT(*) FILTER (
				WHERE o.stage = 'completed'
				  AND (
				    (NULLIF(TRIM(o.settlement_month), '') IS NOT NULL AND TRIM(o.settlement_month) = $4)
				    OR (NULLIF(TRIM(o.settlement_month), '') IS NULL AND COALESCE(o.deal_date::timestamptz, o.stage_updated_at, o.created_at) >= $5 AND COALESCE(o.deal_date::timestamptz, o.stage_updated_at, o.created_at) < $6)
				  )
			),
			COUNT(*) FILTER (
				WHERE o.stage = 'forwarder'
				  AND COALESCE(NULLIF(TRIM(sh.forwarder_status), ''), '待发货代') = '待发货代'
			)
		 FROM trade_orders o
		 LEFT JOIN trade_order_shipments sh ON sh.order_id = o.id
		 WHERE o.deleted_at IS NULL AND ($1 OR o.owner_id = $2 OR o.stage = ANY($3))
		 GROUP BY o.stage`,
		canViewAll, userID, pq.Array(stages), strings.TrimSpace(currentSettlementMonth), cycleStart, cycleEnd, todayStr,
	)
	if err != nil {
		return nil, fmt.Errorf("load trade dashboard: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var stage string
		var count, overdue, completedInCycle, forwarderPending int64
		if err := rows.Scan(&stage, &count, &overdue, &completedInCycle, &forwarderPending); err != nil {
			return nil, err
		}
		dashboard.StageCounts[stage] = count
		dashboard.OverdueQuoteCount += overdue
		dashboard.CompletedThisMonth += completedInCycle
		dashboard.ForwarderPendingCount += forwarderPending
		switch stage {
		case model.TradeStageCompleted, model.TradeStageCancelled:
			// not active
		default:
			dashboard.ActiveOrderCount += count
		}
		switch stage {
		case model.TradeStageInquiry, model.TradeStageSupplierQuote, model.TradeStageQuotation:
			dashboard.PendingQuoteCount += count
		case model.TradeStagePurchase:
			dashboard.PurchaseCount += count
		case model.TradeStageReceiving, model.TradeStageInspection, model.TradeStagePacking:
			dashboard.WarehouseCount += count
		case model.TradeStageForwarder:
			dashboard.ForwarderCount += count
		case model.TradeStageShipment:
			dashboard.ShippingCount += count
		}
	}
	return dashboard, rows.Err()
}
