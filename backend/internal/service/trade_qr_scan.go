package service

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"yaerp/internal/model"
)

const labelQRTokenPrefix = "YAERP1:"

type labelQRPayload struct {
	Version int    `json:"v"`
	OrderID int64  `json:"o"`
	ItemID  int64  `json:"i,omitempty"`
	SKU     string `json:"s,omitempty"`
}

// TradeOrderLabelQRTokens holds server-encrypted proprietary QR payloads for an
// order and each of its line items. Any third-party scanner only sees opaque
// ciphertext; only authenticated YaERP clients can decrypt via /trade/scan/resolve.
type TradeOrderLabelQRTokens struct {
	Scheme     string            `json:"scheme"`
	OrderID    int64             `json:"order_id"`
	OrderNo    string            `json:"order_no"`
	OrderToken string            `json:"order_token"`
	ItemTokens map[string]string `json:"item_tokens"`
}

type TradeScanOrderHit struct {
	OrderID           int64  `json:"order_id"`
	OrderNo           string `json:"order_no"`
	OrdoroOrderNumber string `json:"ordoro_order_number,omitempty"`
	CustomerName      string `json:"customer_name"`
	Stage             string `json:"stage"`
	OwnerName         string `json:"owner_name"`
	SKUPreview        string `json:"sku_preview"`
	MatchedSKU        string `json:"matched_sku,omitempty"`
}

type TradeScanOrdoroLive struct {
	OrderNumber     string                `json:"order_number"`
	CartOrderID     string                `json:"cart_order_id,omitempty"`
	Status          string                `json:"status"`
	StatusLabel     string                `json:"status_label"`
	ShipToName      string                `json:"ship_to_name,omitempty"`
	ShipToCompany   string                `json:"ship_to_company,omitempty"`
	Country         string                `json:"country,omitempty"`
	ShippingAddress string                `json:"shipping_address,omitempty"`
	Carrier         string                `json:"carrier,omitempty"`
	TrackingNumber  string                `json:"tracking_number,omitempty"`
	PlacedDate      string                `json:"placed_date,omitempty"`
	Lines           []model.TradeOrdoroLine `json:"lines"`
}

type TradeScanResolveResult struct {
	Found         bool                  `json:"found"`
	Encrypted     bool                  `json:"encrypted"`
	MatchType     string                `json:"match_type"`
	MatchLabel    string                `json:"match_label"`
	DisplayCode   string                `json:"display_code"`
	QueryCode     string                `json:"query_code"`
	Order         *model.TradeOrder     `json:"order,omitempty"`
	MatchedItem   *model.TradeOrderItem `json:"matched_item,omitempty"`
	RelatedOrders []TradeScanOrderHit   `json:"related_orders,omitempty"`
	OrdoroLive    *TradeScanOrdoroLive  `json:"ordoro_live,omitempty"`
	Message       string                `json:"message,omitempty"`
}

var (
	ordoroURLOrderPattern = regexp.MustCompile(`(?i)/orders?/([A-Za-z0-9._-]+)`)
	ordoroPrefixPattern   = regexp.MustCompile(`(?i)^ordoro[:#/\s-]+(.+)$`)
)

func (s *TradeService) activeLabelQRKey() [32]byte {
	var zero [32]byte
	if s.labelQRKey != zero {
		return s.labelQRKey
	}
	return sha256.Sum256([]byte("yaerp-default-label-qr-v1"))
}

// SealLabelQRToken encrypts a compact order/item payload with AES-256-GCM.
// Because a fresh 12-byte random nonce and 16-byte authentication tag are used,
// the resulting QR content leaks zero plaintext and cannot be forged.
func (s *TradeService) SealLabelQRToken(payload labelQRPayload) (string, error) {
	if payload.Version == 0 {
		payload.Version = 1
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	key := s.activeLabelQRKey()
	block, err := aes.NewCipher(key[:])
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}
	sealed := gcm.Seal(nonce, nonce, raw, []byte("yaerp-qr-v1"))
	return labelQRTokenPrefix + base64.RawURLEncoding.EncodeToString(sealed), nil
}

// OpenLabelQRToken verifies and decrypts a YAERP1: token.
func (s *TradeService) OpenLabelQRToken(token string) (*labelQRPayload, error) {
	trimmed := strings.TrimSpace(token)
	if !strings.HasPrefix(trimmed, labelQRTokenPrefix) {
		return nil, fmt.Errorf("非 YaERP 加密二维码格式")
	}
	encoded := strings.TrimPrefix(trimmed, labelQRTokenPrefix)
	raw, err := base64.RawURLEncoding.DecodeString(encoded)
	if err != nil {
		return nil, fmt.Errorf("加密二维码数据损坏")
	}
	key := s.activeLabelQRKey()
	block, err := aes.NewCipher(key[:])
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	if len(raw) < gcm.NonceSize()+gcm.Overhead() {
		return nil, fmt.Errorf("加密二维码长度无效")
	}
	nonce := raw[:gcm.NonceSize()]
	ciphertext := raw[gcm.NonceSize():]
	plaintext, err := gcm.Open(nil, nonce, ciphertext, []byte("yaerp-qr-v1"))
	if err != nil {
		return nil, fmt.Errorf("加密二维码校验失败（密钥不匹配或已被篡改）")
	}
	var payload labelQRPayload
	if err := json.Unmarshal(plaintext, &payload); err != nil || payload.OrderID <= 0 {
		return nil, fmt.Errorf("加密二维码内容解析失败")
	}
	return &payload, nil
}

func (s *TradeService) GenerateOrderLabelQRTokens(userID, orderID int64) (*TradeOrderLabelQRTokens, error) {
	order, err := s.GetOrder(userID, orderID)
	if err != nil {
		return nil, err
	}
	orderToken, err := s.SealLabelQRToken(labelQRPayload{
		Version: 1,
		OrderID: order.ID,
	})
	if err != nil {
		return nil, fmt.Errorf("生成订单加密二维码失败: %w", err)
	}
	itemTokens := make(map[string]string, len(order.Items))
	for _, item := range order.Items {
		sku := strings.TrimSpace(item.SKU)
		if sku == "" {
			sku = strings.TrimSpace(item.ProductName)
		}
		if len([]rune(sku)) > 48 {
			sku = string([]rune(sku)[:48])
		}
		tok, err := s.SealLabelQRToken(labelQRPayload{
			Version: 1,
			OrderID: order.ID,
			ItemID:  item.ID,
			SKU:     sku,
		})
		if err != nil {
			return nil, fmt.Errorf("生成产品加密二维码失败: %w", err)
		}
		itemTokens[strconv.FormatInt(item.ID, 10)] = tok
	}
	return &TradeOrderLabelQRTokens{
		Scheme:     "YAERP1-AES256GCM",
		OrderID:    order.ID,
		OrderNo:    order.OrderNo,
		OrderToken: orderToken,
		ItemTokens: itemTokens,
	}, nil
}

func extractScanCandidate(raw string) (candidate string, looksOrdoro bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", false
	}
	// Strip surrounding invisible control characters some hardware scanners add
	trimmed = strings.Trim(trimmed, "\r\n\t ")

	if m := ordoroPrefixPattern.FindStringSubmatch(trimmed); len(m) == 2 {
		return strings.TrimSpace(m[1]), true
	}

	if strings.HasPrefix(strings.ToLower(trimmed), "http://") || strings.HasPrefix(strings.ToLower(trimmed), "https://") {
		if parsed, err := url.Parse(trimmed); err == nil {
			host := strings.ToLower(parsed.Host)
			if strings.Contains(host, "ordoro") {
				if m := ordoroURLOrderPattern.FindStringSubmatch(parsed.Path); len(m) == 2 {
					return strings.TrimSpace(m[1]), true
				}
				for _, key := range []string{"order", "order_number", "search", "q"} {
					if v := strings.TrimSpace(parsed.Query().Get(key)); v != "" {
						return v, true
					}
				}
			}
			// Also support generic query param order_no / sku
			for _, key := range []string{"order_no", "order", "sku", "code"} {
				if v := strings.TrimSpace(parsed.Query().Get(key)); v != "" {
					return v, false
				}
			}
		}
	}

	return trimmed, false
}

// ResolveTradeScanCode resolves ANY scanned code (YaERP AES-256-GCM encrypted
// QR, Ordoro packing-slip barcode/QR, ERP order number, tracking number, or SKU
// barcode) into full permission-scoped order & product details.
func (s *TradeService) ResolveTradeScanCode(userID int64, rawCode string, realActorID ...int64) (*TradeScanResolveResult, error) {
	trimmed := strings.TrimSpace(rawCode)
	if trimmed == "" {
		return nil, fmt.Errorf("扫码内容不能为空")
	}

	// 1. Proprietary YaERP AES-256-GCM Encrypted QR Code
	if strings.HasPrefix(trimmed, labelQRTokenPrefix) {
		payload, err := s.OpenLabelQRToken(trimmed)
		if err != nil {
			return &TradeScanResolveResult{
				Found:       false,
				Encrypted:   true,
				MatchType:   "invalid_encrypted_qr",
				MatchLabel:  "无效加密标签",
				DisplayCode: "YAERP 加密二维码",
				Message:     err.Error(),
			}, nil
		}
		order, err := s.GetOrder(userID, payload.OrderID)
		if err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return &TradeScanResolveResult{
					Found:       false,
					Encrypted:   true,
					MatchType:   "no_permission",
					MatchLabel:  "无权限或订单已删除",
					DisplayCode: "YAERP 加密二维码",
					Message:     "已成功解密标签，但该订单不存在或当前账号无查看权限",
				}, nil
			}
			return nil, err
		}
		var matchedItem *model.TradeOrderItem
		for idx := range order.Items {
			if payload.ItemID > 0 && order.Items[idx].ID == payload.ItemID {
				itemCopy := order.Items[idx]
				matchedItem = &itemCopy
				break
			}
		}
		if matchedItem == nil && payload.SKU != "" {
			for idx := range order.Items {
				if strings.EqualFold(strings.TrimSpace(order.Items[idx].SKU), payload.SKU) {
					itemCopy := order.Items[idx]
					matchedItem = &itemCopy
					break
				}
			}
		}
		if matchedItem == nil && len(order.Items) > 0 {
			itemCopy := order.Items[0]
			matchedItem = &itemCopy
		}
		queryCode := order.OrderNo
		if matchedItem != nil && strings.TrimSpace(matchedItem.SKU) != "" {
			queryCode = strings.TrimSpace(matchedItem.SKU)
		}
		return &TradeScanResolveResult{
			Found:       true,
			Encrypted:   true,
			MatchType:   "yaerp_encrypted_qr",
			MatchLabel:  "YaERP 加密专属二维码",
			DisplayCode: firstNonEmptyTrade(queryCode, order.OrderNo),
			QueryCode:   queryCode,
			Order:       order,
			MatchedItem: matchedItem,
		}, nil
	}

	candidate, looksOrdoro := extractScanCandidate(trimmed)
	if candidate == "" {
		candidate = trimmed
	}

	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}

	// Helper: find first accessible order ID from a SQL query
	findAccessibleOrders := func(query string, args ...any) ([]*model.TradeOrder, error) {
		rows, qErr := s.repo.DB().Query(query, args...)
		if qErr != nil {
			return nil, qErr
		}
		defer rows.Close()
		var ids []int64
		for rows.Next() {
			var id int64
			if scanErr := rows.Scan(&id); scanErr == nil && id > 0 {
				ids = append(ids, id)
			}
		}
		if len(ids) == 0 {
			return nil, nil
		}
		orders := make([]*model.TradeOrder, 0, len(ids))
		for _, id := range ids {
			ord, oErr := s.repo.GetOrder(id, userID, true)
			if oErr != nil || ord == nil {
				continue
			}
			if !s.canViewTradeOrder(userID, ord, access) {
				continue
			}
			orders = append(orders, ord)
			if len(orders) >= 8 {
				break
			}
		}
		return orders, nil
	}

	buildResultFromOrder := func(orderID int64, matchType, matchLabel, matchedSKU string, extra []*model.TradeOrder) (*TradeScanResolveResult, error) {
		fullOrder, gErr := s.GetOrder(userID, orderID)
		if gErr != nil {
			return nil, gErr
		}
		var matchedItem *model.TradeOrderItem
		if matchedSKU != "" {
			lowerSKU := strings.ToLower(strings.TrimSpace(matchedSKU))
			for idx := range fullOrder.Items {
				itSKU := strings.ToLower(strings.TrimSpace(fullOrder.Items[idx].SKU))
				itName := strings.ToLower(strings.TrimSpace(fullOrder.Items[idx].ProductName))
				if itSKU == lowerSKU || strings.Contains(itSKU, lowerSKU) || strings.Contains(itName, lowerSKU) {
					itemCopy := fullOrder.Items[idx]
					matchedItem = &itemCopy
					break
				}
			}
		}
		if matchedItem == nil && len(fullOrder.Items) > 0 {
			itemCopy := fullOrder.Items[0]
			matchedItem = &itemCopy
		}
		related := make([]TradeScanOrderHit, 0, len(extra))
		for _, ord := range extra {
			if ord.ID == fullOrder.ID {
				continue
			}
			redacted := *ord
			if err := s.redactTradeOrder(userID, &redacted, access); err != nil {
				continue
			}
			related = append(related, TradeScanOrderHit{
				OrderID:           redacted.ID,
				OrderNo:           redacted.OrderNo,
				OrdoroOrderNumber: redacted.OrdoroOrderNumber,
				CustomerName:      redacted.CustomerName,
				Stage:             redacted.Stage,
				OwnerName:         redacted.OwnerName,
				SKUPreview:        redacted.SKUPreview,
				MatchedSKU:        matchedSKU,
			})
		}
		return &TradeScanResolveResult{
			Found:         true,
			Encrypted:     false,
			MatchType:     matchType,
			MatchLabel:    matchLabel,
			DisplayCode:   candidate,
			QueryCode:     candidate,
			Order:         fullOrder,
			MatchedItem:   matchedItem,
			RelatedOrders: related,
		}, nil
	}

	// 2. Exact match on Ordoro order number or import_key ("ordoro:<num>")
	escapedOrdoroCandidate := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(candidate)
	if matched, _ := findAccessibleOrders(
		`SELECT id FROM trade_orders
		 WHERE deleted_at IS NULL
		   AND (LOWER(TRIM(ordoro_order_number)) = LOWER($1)
		        OR LOWER(TRIM(import_key)) = LOWER('ordoro:' || $1)
		        OR LOWER(TRIM(ordoro_order_number)) LIKE '%' || LOWER($2) ESCAPE '\')
		 ORDER BY (LOWER(TRIM(ordoro_order_number)) = LOWER($1)) DESC, updated_at DESC
		 LIMIT 10`,
		candidate, escapedOrdoroCandidate,
	); len(matched) > 0 {
		return buildResultFromOrder(matched[0].ID, "ordoro_order", "Ordoro 订单条码", "", matched)
	}

	// 3. Exact match on YaERP Order No (FT-...)
	if matched, _ := findAccessibleOrders(
		`SELECT id FROM trade_orders
		 WHERE deleted_at IS NULL AND LOWER(TRIM(order_no)) = LOWER($1)
		 ORDER BY updated_at DESC LIMIT 5`,
		candidate,
	); len(matched) > 0 {
		return buildResultFromOrder(matched[0].ID, "trade_order_no", "ERP 业务单号", "", matched)
	}

	// 4. Match on parcel tracking number (international) or domestic forwarder tracking number
	// Uses UPPER(TRIM(...)) to match the functional indexes in migrations 071 & 075.
	if matched, _ := findAccessibleOrders(
		`SELECT DISTINCT o.id FROM trade_orders o
		 JOIN trade_order_parcels p ON p.order_id = o.id
		 WHERE o.deleted_at IS NULL AND UPPER(TRIM(p.tracking_no)) = UPPER(TRIM($1))
		 ORDER BY o.id DESC LIMIT 8`,
		candidate,
	); len(matched) > 0 {
		return buildResultFromOrder(matched[0].ID, "tracking_no", "国际物流运单条码", "", matched)
	}
	if matched, _ := findAccessibleOrders(
		`SELECT DISTINCT o.id FROM trade_orders o
		 JOIN trade_order_shipments sh ON sh.order_id = o.id
		 WHERE o.deleted_at IS NULL AND UPPER(TRIM(sh.domestic_tracking_no)) = UPPER(TRIM($1))
		 ORDER BY o.id DESC LIMIT 8`,
		candidate,
	); len(matched) > 0 {
		return buildResultFromOrder(matched[0].ID, "domestic_tracking_no", "发往货代国内单号", "", matched)
	}

	// 5. Exact or fuzzy match on SKU / product_name barcode.
	// Prioritize the caller's own orders before applying LIMIT so colleagues'
	// orders never crowd out a salesperson's own order.
	escapedCandidate := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(candidate)
	if matched, _ := findAccessibleOrders(
		`SELECT o.id FROM trade_orders o
		 JOIN trade_order_items it ON it.order_id = o.id
		 WHERE o.deleted_at IS NULL
		   AND (LOWER(TRIM(it.sku)) = LOWER($1)
		        OR LOWER(it.sku) LIKE '%' || LOWER($2) || '%' ESCAPE '\'
		        OR LOWER(it.product_name) LIKE '%' || LOWER($2) || '%' ESCAPE '\')
		 GROUP BY o.id, o.owner_id
		 ORDER BY (o.owner_id = $3) DESC, o.id DESC
		 LIMIT 40`,
		candidate, escapedCandidate, userID,
	); len(matched) > 0 {
		return buildResultFromOrder(matched[0].ID, "sku_barcode", "产品 SKU 条码", candidate, matched)
	}

	// 6. Live Ordoro API fallback (resolves Ordoro packing slip barcodes even before import!)
	if len(candidate) >= 4 {
		client, _, clientErr := s.ordoroClientFor(userID)
		if clientErr != nil && access.profile.CanViewAllOrders && len(realActorID) > 0 && realActorID[0] > 0 && realActorID[0] != userID {
			client, _, clientErr = s.ordoroClientFor(realActorID[0])
		}
		if clientErr == nil && client != nil {
			ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
			defer cancel()
			var liveOrder *ordoroOrder
			if ord, err := client.getOrder(ctx, candidate); err == nil && ord != nil && strings.TrimSpace(ord.OrderNumber) != "" {
				liveOrder = ord
			} else if looksOrdoro || strings.Contains(candidate, "-") {
				if hits, sErr := client.searchOrders(ctx, candidate, 3); sErr == nil && len(hits) > 0 {
					liveOrder = &hits[0]
				}
			}
			if liveOrder != nil {
				row := buildOrdoroRow(*liveOrder, map[int64]string{})
				canViewCust := access.profile.CanViewCustomers || access.profile.CanViewAllOrders
				canViewShip := access.profile.CanViewAllOrders || access.positionCodes["logistics"] || access.positionCodes["forwarder"]
				canViewPrice := access.profile.CanViewCustomerPricing || access.profile.CanViewAllOrders
				lines := row.Lines
				if !canViewPrice {
					redacted := make([]model.TradeOrdoroLine, len(lines))
					for i, ln := range lines {
						ln.UnitPrice = 0
						redacted[i] = ln
					}
					lines = redacted
				}
				shipToName, shipToCompany, shipAddr := "", "", ""
				if canViewCust {
					shipToName = row.ShipToName
					shipToCompany = row.ShipToCompany
					shipAddr = row.ShippingAddress
				}
				carrier, tracking := "", ""
				if canViewShip || canViewCust {
					carrier = row.Carrier
					tracking = row.TrackingNumber
				}
				return &TradeScanResolveResult{
					Found:       true,
					Encrypted:   false,
					MatchType:   "ordoro_live",
					MatchLabel:  "Ordoro 云端订单（未导入 ERP）",
					DisplayCode: row.OrderNumber,
					QueryCode:   row.OrderNumber,
					OrdoroLive: &TradeScanOrdoroLive{
						OrderNumber:     row.OrderNumber,
						CartOrderID:     row.CartOrderID,
						Status:          row.Status,
						StatusLabel:     ordoroStatusLabel(row.Status),
						ShipToName:      shipToName,
						ShipToCompany:   shipToCompany,
						Country:         row.Country,
						ShippingAddress: shipAddr,
						Carrier:         carrier,
						TrackingNumber:  tracking,
						PlacedDate:      row.PlacedDate,
						Lines:           lines,
					},
				}, nil
			}
		}
	}

	return &TradeScanResolveResult{
		Found:       false,
		Encrypted:   false,
		MatchType:   "not_found",
		MatchLabel:  "未匹配到订单或产品",
		DisplayCode: candidate,
		QueryCode:   candidate,
		Message:     fmt.Sprintf("未在当前账号权限范围内找到「%s」对应的订单、Ordoro 单号或产品 SKU", candidate),
	}, nil
}
