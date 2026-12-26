package model

// TradeProcurementItemUpdate patches procurement-specific fields on one order line
// without touching customer selling prices, customer freight, or commercial totals.
type TradeProcurementItemUpdate struct {
	OrderItemID         int64    `json:"order_item_id" binding:"required"`
	SupplierName        *string  `json:"supplier_name,omitempty"`
	SupplierWebsiteName *string  `json:"supplier_website_name,omitempty"`
	SupplierLink        *string  `json:"supplier_link,omitempty"`
	PurchaseCurrency    *string  `json:"purchase_currency,omitempty"`
	PurchasePrice       *float64 `json:"purchase_price,omitempty"`
	PurchasedQty        *float64 `json:"purchased_qty,omitempty"`
	PurchaseStatus      *string  `json:"purchase_status,omitempty"`
	CostExchangeRate    *float64 `json:"cost_exchange_rate,omitempty"`
	WeightKG            *float64 `json:"weight_kg,omitempty"`
	SupplierCarrier     *string  `json:"supplier_carrier,omitempty"`
	SupplierTrackingNo  *string  `json:"supplier_tracking_no,omitempty"`
	PurchaseOrderNo     *string  `json:"purchase_order_no,omitempty"`
	PurchaseDate        *string  `json:"purchase_date,omitempty"`
	ExpectedArrivalDate *string  `json:"expected_arrival_date,omitempty"`
	PurchaseNote        *string  `json:"purchase_note,omitempty"`
	ShortageAlert       *bool    `json:"shortage_alert,omitempty"`
	ShortageNote        *string  `json:"shortage_note,omitempty"`
	AutoCreateSupplier  bool     `json:"auto_create_supplier,omitempty"`
}

type UpdateTradeProcurementRequest struct {
	Items          []TradeProcurementItemUpdate `json:"items" binding:"required,min=1"`
	AdvanceIfReady bool                         `json:"advance_if_ready,omitempty"`
	AdvanceNote    string                       `json:"advance_note,omitempty"`
}

type BatchTradeProcurementItemRef struct {
	OrderID             int64    `json:"order_id" binding:"required"`
	OrderItemID         int64    `json:"order_item_id" binding:"required"`
	SupplierName        *string  `json:"supplier_name,omitempty"`
	SupplierWebsiteName *string  `json:"supplier_website_name,omitempty"`
	SupplierLink        *string  `json:"supplier_link,omitempty"`
	PurchaseCurrency    *string  `json:"purchase_currency,omitempty"`
	PurchasePrice       *float64 `json:"purchase_price,omitempty"`
	PurchasedQty        *float64 `json:"purchased_qty,omitempty"`
	PurchaseStatus      *string  `json:"purchase_status,omitempty"`
	WeightKG            *float64 `json:"weight_kg,omitempty"`
	SupplierCarrier     *string  `json:"supplier_carrier,omitempty"`
	SupplierTrackingNo  *string  `json:"supplier_tracking_no,omitempty"`
	PurchaseOrderNo     *string  `json:"purchase_order_no,omitempty"`
	PurchaseDate        *string  `json:"purchase_date,omitempty"`
	ExpectedArrivalDate *string  `json:"expected_arrival_date,omitempty"`
	PurchaseNote        *string  `json:"purchase_note,omitempty"`
}

type BatchTradeProcurementRequest struct {
	Items               []BatchTradeProcurementItemRef `json:"items" binding:"required,min=1"`
	SupplierName        *string                        `json:"supplier_name,omitempty"`
	SupplierWebsiteName *string                        `json:"supplier_website_name,omitempty"`
	SupplierLink        *string                        `json:"supplier_link,omitempty"`
	PurchaseCurrency    *string                        `json:"purchase_currency,omitempty"`
	PurchaseStatus      *string                        `json:"purchase_status,omitempty"`
	SupplierCarrier     *string                        `json:"supplier_carrier,omitempty"`
	SupplierTrackingNo  *string                        `json:"supplier_tracking_no,omitempty"`
	PurchaseOrderNo     *string                        `json:"purchase_order_no,omitempty"`
	PurchaseDate        *string                        `json:"purchase_date,omitempty"`
	ExpectedArrivalDate *string                        `json:"expected_arrival_date,omitempty"`
	PurchaseNote        *string                        `json:"purchase_note,omitempty"`
	AutoCreateSupplier  bool                           `json:"auto_create_supplier,omitempty"`
	AdvanceReadyOrders  bool                           `json:"advance_ready_orders,omitempty"`
}

type BatchTradeProcurementResult struct {
	UpdatedItems     int             `json:"updated_items"`
	UpdatedOrders    int             `json:"updated_orders"`
	AdvancedOrders   int             `json:"advanced_orders"`
	CreatedSuppliers []TradeSupplier `json:"created_suppliers,omitempty"`
	Skipped          []string        `json:"skipped,omitempty"`
}

type TradeProcurementQueueSummary struct {
	TotalOrders           int `json:"total_orders"`
	PendingSourcingOrders int `json:"pending_sourcing_orders"`
	PendingSourcingItems  int `json:"pending_sourcing_items"`
	PendingPurchaseOrders int `json:"pending_purchase_orders"`
	PendingPurchaseItems  int `json:"pending_purchase_items"`
	PartialPurchaseItems  int `json:"partial_purchase_items"`
	ReworkOrders          int `json:"rework_orders"`
	ArrivalShortageOrders int `json:"arrival_shortage_orders"`
	ArrivalShortageItems  int `json:"arrival_shortage_items"`
	MissingCostOrders     int `json:"missing_cost_orders"`
	MissingCostItems      int `json:"missing_cost_items"`
	ShortageAlertItems    int `json:"shortage_alert_items"`
}

type TradeProcurementQueueResponse struct {
	Summary TradeProcurementQueueSummary `json:"summary"`
	Orders  []TradeOrder                 `json:"orders"`
}

type MarkOrderAllReceivedRequest struct {
	WarehouseLocation string `json:"warehouse_location"`
	ReceivedDate      string `json:"received_date"`
	Note              string `json:"note"`
	AdvanceIfReady    bool   `json:"advance_if_ready"`
}
