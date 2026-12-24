package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const (
	ordoroDefaultBaseURL = "https://api.ordoro.com"
	ordoroPageSize       = 100
	ordoroMaxOrders      = 5000
)

type ordoroClient struct {
	baseURL  string
	key      string
	secret   string
	pageSize int
	http     *http.Client
}

var ordoroSharedTransport = &http.Transport{
	Proxy: http.ProxyFromEnvironment,
	DialContext: (&net.Dialer{
		Timeout:   10 * time.Second,
		KeepAlive: 30 * time.Second,
	}).DialContext,
	MaxIdleConns:          32,
	MaxIdleConnsPerHost:   16,
	IdleConnTimeout:       90 * time.Second,
	TLSHandshakeTimeout:   10 * time.Second,
	ExpectContinueTimeout: 1 * time.Second,
}

func newOrdoroClient(baseURL, key, secret string) *ordoroClient {
	return &ordoroClient{
		baseURL: strings.TrimRight(firstNonEmptyTrade(strings.TrimSpace(baseURL), ordoroDefaultBaseURL), "/"),
		key:     strings.TrimSpace(key), secret: strings.TrimSpace(secret), pageSize: ordoroPageSize,
		http: &http.Client{Timeout: 45 * time.Second, Transport: ordoroSharedTransport},
	}
}

type ordoroAddress struct {
	Name    string `json:"name"`
	Company string `json:"company"`
	Street1 string `json:"street1"`
	Street2 string `json:"street2"`
	City    string `json:"city"`
	State   string `json:"state"`
	Zip     string `json:"zip"`
	Country string `json:"country"`
	Phone   string `json:"phone"`
	Email   string `json:"email"`
}

type ordoroLine struct {
	SKU                  string  `json:"sku"`
	ProductName          string  `json:"product_name"`
	OrderLineProductName string  `json:"order_line_product_name"`
	Quantity             float64 `json:"quantity"`
	ItemPrice            float64 `json:"item_price"`
	TotalPrice           float64 `json:"total_price"`
	CartOrderID          string  `json:"cart_order_id"`
	Details              string  `json:"details"`
	UPC                  string  `json:"upc"`
}

type ordoroPackingList struct {
	ID                 int64  `json:"id"`
	Name               string `json:"name"`
	IsDefault          bool   `json:"is_default"`
	CustomText         string `json:"custom_text"`
	Email              string `json:"email"`
	Phone              string `json:"phone"`
	Website            string `json:"website"`
	Footer             string `json:"footer"`
	LogoHash           string `json:"logo_hash"`
	ShipFromAliasName  string `json:"ship_from_alias_name"`
	CustomerNotesLabel string `json:"customer_notes_label"`
}

type ordoroWarehouse struct {
	ID            int64         `json:"id"`
	WarehouseName string        `json:"warehouse_name"`
	IsDefault     bool          `json:"is_default_location"`
	Address       ordoroAddress `json:"address"`
}

var errOrdoroNoLabelData = errors.New("Ordoro 中这单还没有生成面单（无电子面单 PDF）")

// ordoroTag tolerates both plain string tags ("unpaid") and Ordoro v3 object
// tags ({"text":"unpaid"} / {"name":"unpaid"}).
type ordoroTag struct {
	Text string `json:"text"`
	Name string `json:"name"`
}

func (t *ordoroTag) UnmarshalJSON(data []byte) error {
	var rawStr string
	if err := json.Unmarshal(data, &rawStr); err == nil {
		t.Text = strings.TrimSpace(rawStr)
		return nil
	}
	type alias ordoroTag
	var obj alias
	if err := json.Unmarshal(data, &obj); err != nil {
		return err
	}
	t.Text = strings.TrimSpace(firstNonEmptyTrade(obj.Text, obj.Name))
	t.Name = strings.TrimSpace(obj.Name)
	return nil
}

type ordoroOrder struct {
	ShippingAmount          float64       `json:"shipping_amount"`
	TaxAmount               float64       `json:"tax_amount"`
	DiscountAmount          float64       `json:"discount_amount"`
	OrderNumber             string        `json:"order_number"`
	Barcode                 string        `json:"barcode"`
	OrderPlacedDate         string        `json:"order_placed_date"`
	Status                  string        `json:"status"`
	PaymentStatus           string        `json:"payment_status"`
	FinancialStatus         string        `json:"financial_status"`
	Paid                    *bool         `json:"paid"`
	Tags                    []ordoroTag   `json:"tags"`
	RequestedShippingMethod string        `json:"requested_shipping_method"`
	ParentOrderNumber       string        `json:"parent_order_number"`
	SiblingOrderNumbers     []string      `json:"sibling_order_numbers"`
	ShippingAddress         ordoroAddress `json:"shipping_address"`
	BillingAddress          ordoroAddress `json:"billing_address"`
	Lines                   []ordoroLine  `json:"lines"`
	NotesFromCustomer       string        `json:"notes_from_customer"`
	InternalNotes           string        `json:"internal_notes"`
	SalesChannel            *struct {
		ID int64 `json:"id"`
	} `json:"sales_channel"`
	Warehouse *struct {
		ID int64 `json:"id"`
	} `json:"warehouse"`
	ShippingInfo struct {
		TrackingNumber        string `json:"tracking_number"`
		TrackingURL           string `json:"tracking_url"`
		CarrierName           string `json:"carrier_name"`
		ShippingMethod        string `json:"shipping_method"`
		DisplayShippingMethod string `json:"display_shipping_method"`
		ShipDate              string `json:"ship_date"`
		HasLabel              bool   `json:"has_label"`
		HasAdditionalDocs     bool   `json:"has_additional_docs"`
		LabelImageLink        string `json:"label_image_link"`
		PackingListID         *int64 `json:"packing_list_id"`
	} `json:"shipping_info"`
}

type ordoroError struct {
	status  int
	message string
}

func (e *ordoroError) Error() string {
	switch {
	case e.status == http.StatusUnauthorized || e.status == http.StatusForbidden:
		return "Ordoro API 密钥无效或已停用，请检查 API Key 和密钥"
	case e.status == http.StatusTooManyRequests:
		return "Ordoro 请求过于频繁，请稍后再试"
	default:
		return fmt.Sprintf("Ordoro 返回错误 %d：%s", e.status, firstNonEmptyTrade(e.message, http.StatusText(e.status)))
	}
}

func (c *ordoroClient) do(ctx context.Context, path string, query url.Values) ([]byte, string, error) {
	return c.doWithAccept(ctx, path, query, "application/json")
}

func (c *ordoroClient) doWithAccept(ctx context.Context, path string, query url.Values, accept string) ([]byte, string, error) {
	target := c.baseURL + path
	if len(query) > 0 {
		target += "?" + query.Encode()
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return nil, "", err
	}
	if strings.TrimSpace(accept) != "" {
		request.Header.Set("Accept", accept)
	}
	request.SetBasicAuth(c.key, c.secret)
	response, err := c.http.Do(request)
	if err != nil {
		return nil, "", fmt.Errorf("连接 Ordoro 失败：%v", err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(io.LimitReader(response.Body, 64<<20))
	if err != nil {
		return nil, "", fmt.Errorf("读取 Ordoro 返回失败：%v", err)
	}
	if response.StatusCode >= 300 {
		var problem struct {
			ErrorMessage string `json:"error_message"`
		}
		_ = json.Unmarshal(body, &problem)
		return nil, "", &ordoroError{status: response.StatusCode, message: problem.ErrorMessage}
	}
	return body, response.Header.Get("Content-Type"), nil
}

func (c *ordoroClient) get(ctx context.Context, path string, query url.Values, out any) error {
	body, _, err := c.do(ctx, path, query)
	if err != nil {
		return err
	}
	if err := json.Unmarshal(body, out); err != nil {
		return fmt.Errorf("Ordoro 返回的数据无法解析：%v", err)
	}
	return nil
}

// ordersSince pages through the orders newest first and stops at the first
// one placed before since; a zero since reads them all.
func (c *ordoroClient) ordersSince(ctx context.Context, since time.Time) ([]ordoroOrder, int, error) {
	orders := make([]ordoroOrder, 0)
	total := 0
	for offset := 0; offset < ordoroMaxOrders; offset += c.pageSize {
		var page struct {
			Count int           `json:"count"`
			Order []ordoroOrder `json:"order"`
		}
		query := url.Values{
			"limit": {strconv.Itoa(c.pageSize)}, "offset": {strconv.Itoa(offset)},
			"sort": {"-order_placed_date"},
		}
		if err := c.get(ctx, "/v3/order", query, &page); err != nil {
			return nil, 0, err
		}
		total = page.Count
		for _, order := range page.Order {
			if !since.IsZero() {
				if placed, ok := parseOrdoroTime(order.OrderPlacedDate); ok && placed.Before(since) {
					return orders, total, nil
				}
			}
			orders = append(orders, order)
		}
		if len(page.Order) < c.pageSize || offset+len(page.Order) >= page.Count {
			break
		}
	}
	return orders, total, nil
}

func (c *ordoroClient) channelNames(ctx context.Context) (map[int64]string, error) {
	var list struct {
		Cart []struct {
			ID   int64  `json:"id"`
			Name string `json:"name"`
		} `json:"cart"`
	}
	if err := c.get(ctx, "/cart/", nil, &list); err != nil {
		return nil, err
	}
	names := make(map[int64]string, len(list.Cart))
	for _, cart := range list.Cart {
		names[cart.ID] = strings.TrimSpace(cart.Name)
	}
	return names, nil
}

// companyName also proves the key pair works.
func (c *ordoroClient) companyName(ctx context.Context) (string, error) {
	var company struct {
		Name string `json:"name"`
	}
	if err := c.get(ctx, "/company/", nil, &company); err != nil {
		return "", err
	}
	return strings.TrimSpace(company.Name), nil
}

// packingLists fetches the packing list profiles configured in Ordoro Settings.
func (c *ordoroClient) packingLists(ctx context.Context) ([]ordoroPackingList, error) {
	var list struct {
		PackingList []ordoroPackingList `json:"packing_list"`
	}
	if err := c.get(ctx, "/packing_list/", url.Values{"limit": {"50"}}, &list); err != nil {
		return nil, err
	}
	return list.PackingList, nil
}

// warehouses fetches configured ship-from warehouses in Ordoro.
func (c *ordoroClient) warehouses(ctx context.Context) (map[int64]ordoroWarehouse, error) {
	var list struct {
		Warehouse []ordoroWarehouse `json:"warehouse"`
	}
	if err := c.get(ctx, "/warehouse/", url.Values{"limit": {"50"}}, &list); err != nil {
		return nil, err
	}
	out := make(map[int64]ordoroWarehouse, len(list.Warehouse))
	for _, wh := range list.Warehouse {
		out[wh.ID] = wh
	}
	return out, nil
}

// companyLogo fetches the uploaded company logo as a data URI when present.
// Ordoro returns a 1x1 transparent placeholder (~96 bytes base64) when no real
// logo has been uploaded via the company logo endpoint.
func (c *ordoroClient) companyLogo(ctx context.Context) string {
	var logo struct {
		Data     string `json:"data"`
		MimeType string `json:"mime_type"`
		Created  any    `json:"created"`
	}
	if err := c.get(ctx, "/company/logo/", nil, &logo); err != nil {
		return ""
	}
	data := strings.TrimSpace(logo.Data)
	// Ordoro returns a ~96-byte 1x1 transparent PNG when no real logo is uploaded.
	// Accept any genuine image payload (>= 300 base64 chars) even when `created` is omitted.
	if len(data) < 300 {
		return ""
	}
	mime := strings.ToLower(strings.TrimSpace(strings.Split(firstNonEmptyTrade(strings.TrimSpace(logo.MimeType), "image/png"), ";")[0]))
	if !isSafeRasterImageMime(mime) {
		return ""
	}
	return "data:" + mime + ";base64," + data
}

// getOrder fetches a single order from Ordoro by order_number.
func (c *ordoroClient) getOrder(ctx context.Context, orderNumber string) (*ordoroOrder, error) {
	trimmed := strings.TrimSpace(orderNumber)
	if trimmed == "" {
		return nil, fmt.Errorf("Ordoro 订单号不能为空")
	}
	var order ordoroOrder
	if err := c.get(ctx, "/v3/order/"+url.PathEscape(trimmed), nil, &order); err != nil {
		return nil, err
	}
	return &order, nil
}

// searchOrders queries Ordoro orders by keyword (order number, SKU, recipient,
// or tracking number) or returns the latest orders when keyword is empty.
func (c *ordoroClient) searchOrders(ctx context.Context, keyword string, limit int) ([]ordoroOrder, error) {
	if limit <= 0 || limit > 50 {
		limit = 20
	}
	query := url.Values{
		"limit":  {strconv.Itoa(limit)},
		"offset": {"0"},
		"sort":   {"-order_placed_date"},
	}
	trimmed := strings.TrimSpace(keyword)
	if trimmed != "" {
		query.Set("search", trimmed)
	}
	var page struct {
		Count int           `json:"count"`
		Order []ordoroOrder `json:"order"`
	}
	if err := c.get(ctx, "/v3/order", query, &page); err != nil {
		return nil, err
	}
	if len(page.Order) > 0 || trimmed == "" {
		return page.Order, nil
	}
	// Fallback: direct order_number lookup when Ordoro's search index misses a split suffix.
	if exact, err := c.getOrder(ctx, trimmed); err == nil && exact != nil {
		return []ordoroOrder{*exact}, nil
	}
	return []ordoroOrder{}, nil
}

// label downloads the shipping label PDF Ordoro holds for an order;
// pdfType is single_page (4x6 thermal), multi_page (desktop A4), or additional_docs.
func (c *ordoroClient) label(ctx context.Context, orderNumber, pdfType string) ([]byte, error) {
	return c.labelsBatch(ctx, []string{orderNumber}, pdfType)
}

// labelsBatch downloads one merged shipping label PDF for one or more Ordoro orders.
func (c *ordoroClient) labelsBatch(ctx context.Context, orderNumbers []string, pdfType string) ([]byte, error) {
	size := "thermal"
	if pdfType == "multi_page" || pdfType == "additional_docs" {
		size = "desktop"
	}
	query := url.Values{"pdf_type": {pdfType}, "size": {size}}
	for _, number := range orderNumbers {
		trimmed := strings.TrimSpace(number)
		if trimmed != "" {
			query.Add("o", trimmed)
		}
	}
	if len(query["o"]) == 0 {
		return nil, fmt.Errorf("请至少提供一个 Ordoro 订单号")
	}
	body, contentType, err := c.doWithAccept(ctx, "/v3/label", query, "application/pdf")
	if err != nil {
		var apiErr *ordoroError
		if errors.As(err, &apiErr) {
			lowerMsg := strings.ToLower(apiErr.message)
			if strings.Contains(lowerMsg, "no label data") ||
				strings.Contains(lowerMsg, "not found") ||
				apiErr.status == http.StatusNotFound ||
				apiErr.status == http.StatusInternalServerError {
				return nil, fmt.Errorf("%w（%s）", errOrdoroNoLabelData, firstNonEmptyTrade(apiErr.message, fmt.Sprintf("HTTP %d", apiErr.status)))
			}
		}
		return nil, err
	}
	if !bytes.HasPrefix(body, []byte("%PDF")) && !strings.Contains(strings.ToLower(contentType), "pdf") {
		return nil, fmt.Errorf("Ordoro 返回的面单不是 PDF（%s）", firstNonEmptyTrade(contentType, "未知格式"))
	}
	return body, nil
}
