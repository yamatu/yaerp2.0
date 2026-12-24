package handler

import (
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"yaerp/internal/model"
	"yaerp/internal/service"
	"yaerp/pkg/response"
)

type ERPWMSHandler struct {
	svc *service.ERPWMSService
}

func NewERPWMSHandler(svc *service.ERPWMSService) *ERPWMSHandler {
	return &ERPWMSHandler{svc: svc}
}

// RegisterRoutes mounts all WMS & Inventory routes under /erp/wms guarded by moduleGuard.
func (h *ERPWMSHandler) RegisterRoutes(api *gin.RouterGroup, moduleGuard gin.HandlerFunc) {
	g := api.Group("/erp/wms")
	if moduleGuard != nil {
		g.Use(moduleGuard)
	}
	{
		// Overview Summary
		g.GET("/summary", h.GetSummary)

		// Item Groups (Tree CRUD)
		g.GET("/item-groups", h.ListItemGroups)
		g.POST("/item-groups", h.CreateItemGroup)
		g.PUT("/item-groups/:id", h.UpdateItemGroup)
		g.DELETE("/item-groups/:id", h.DeleteItemGroup)

		// Item Master, 1-Click Trade Sync & Party Codes
		g.GET("/items", h.ListItems)
		g.POST("/items", h.CreateItem)
		g.POST("/items/sync-from-trade", h.SyncItemsFromTrade)
		g.GET("/items/:id", h.GetItemDetail)
		g.PUT("/items/:id", h.UpdateItem)
		g.DELETE("/items/:id", h.DeleteItem)
		g.GET("/items/:id/party-codes", h.ListItemPartyCodes)
		g.POST("/items/:id/party-codes", h.CreateItemPartyCode)
		g.DELETE("/items/:id/party-codes/:codeId", h.DeleteItemPartyCode)

		// Product Bundles
		g.GET("/bundles", h.ListProductBundles)
		g.GET("/bundles/:id", h.GetProductBundle)
		g.POST("/bundles", h.CreateProductBundle)
		g.PUT("/bundles/:id", h.UpdateProductBundle)
		g.DELETE("/bundles/:id", h.DeleteProductBundle)

		// Price Lists & Item Prices
		g.GET("/price-lists", h.ListPriceLists)
		g.POST("/price-lists", h.CreatePriceList)
		g.PUT("/price-lists/:id", h.UpdatePriceList)
		g.DELETE("/price-lists/:id", h.DeletePriceList)
		g.GET("/item-prices", h.ListItemPrices)
		g.POST("/item-prices", h.CreateItemPrice)
		g.PUT("/item-prices/:id", h.UpdateItemPrice)
		g.DELETE("/item-prices/:id", h.DeleteItemPrice)

		// Warehouses (Tree CRUD)
		g.GET("/warehouses", h.ListWarehouses)
		g.POST("/warehouses", h.CreateWarehouse)
		g.PUT("/warehouses/:id", h.UpdateWarehouse)
		g.DELETE("/warehouses/:id", h.DeleteWarehouse)

		// Stock Bins, Reorder Alerts, Reservations & Append-Only Stock Ledger
		g.GET("/bins", h.ListBins)
		g.GET("/reorder-alerts", h.ListReorderAlerts)
		g.GET("/ledger", h.ListStockLedger)
		g.GET("/reservations", h.ListReservations)
		g.POST("/reservations", h.CreateReservation)
		g.POST("/reservations/:id/release", h.ReleaseReservation)

		// Batches & Serials
		g.GET("/batches", h.ListBatches)
		g.POST("/batches", h.CreateBatch)
		g.PUT("/batches/:id", h.UpdateBatch)
		g.GET("/serials", h.ListSerials)
		g.POST("/serials", h.CreateSerial)
		g.PUT("/serials/:id", h.UpdateSerial)

		// Stock Entries (Receipt/Issue/Transfer/In-Transit/Repack/Mfg/Subcontract)
		g.GET("/stock-entries", h.ListStockEntries)
		g.GET("/stock-entries/:id", h.GetStockEntry)
		g.POST("/stock-entries", h.CreateStockEntry)
		g.PUT("/stock-entries/:id", h.UpdateStockEntry)
		g.POST("/stock-entries/:id/submit", h.SubmitStockEntry)
		g.POST("/stock-entries/:id/cancel", h.CancelStockEntry)
		g.POST("/stock-entries/:id/complete-transit", h.CompleteTransitTransfer)

		// Stock Reconciliations
		g.GET("/reconciliations", h.ListReconciliations)
		g.GET("/reconciliations/:id", h.GetReconciliation)
		g.POST("/reconciliations", h.CreateReconciliation)
		g.PUT("/reconciliations/:id", h.UpdateReconciliation)
		g.POST("/reconciliations/:id/submit", h.SubmitReconciliation)

		// Purchase Receipts
		g.GET("/purchase-receipts", h.ListPurchaseReceipts)
		g.GET("/purchase-receipts/:id", h.GetPurchaseReceipt)
		g.POST("/purchase-receipts", h.CreatePurchaseReceipt)
		g.PUT("/purchase-receipts/:id", h.UpdatePurchaseReceipt)
		g.POST("/purchase-receipts/:id/submit", h.SubmitPurchaseReceipt)
		g.POST("/purchase-receipts/:id/cancel", h.CancelPurchaseReceipt)

		// Delivery Notes
		g.GET("/delivery-notes", h.ListDeliveryNotes)
		g.GET("/delivery-notes/:id", h.GetDeliveryNote)
		g.POST("/delivery-notes", h.CreateDeliveryNote)
		g.PUT("/delivery-notes/:id", h.UpdateDeliveryNote)
		g.POST("/delivery-notes/:id/submit", h.SubmitDeliveryNote)
		g.POST("/delivery-notes/:id/cancel", h.CancelDeliveryNote)

		// Pick Lists
		g.GET("/pick-lists", h.ListPickLists)
		g.GET("/pick-lists/:id", h.GetPickList)
		g.POST("/pick-lists", h.CreatePickList)
		g.PUT("/pick-lists/:id", h.UpdatePickList)
		g.POST("/pick-lists/:id/complete", h.CompletePickList)
		g.POST("/pick-lists/:id/to-delivery-note", h.ConvertPickListToDeliveryNote)

		// Landed Cost Vouchers
		g.GET("/landed-cost-vouchers", h.ListLandedCostVouchers)
		g.GET("/landed-cost-vouchers/:id", h.GetLandedCostVoucher)
		g.POST("/landed-cost-vouchers", h.CreateLandedCostVoucher)
		g.PUT("/landed-cost-vouchers/:id", h.UpdateLandedCostVoucher)
		g.POST("/landed-cost-vouchers/:id/submit", h.SubmitLandedCostVoucher)
	}
}

func wmsParseOptionalInt64Query(c *gin.Context, key string) *int64 {
	raw := strings.TrimSpace(c.Query(key))
	if raw == "" {
		return nil
	}
	v, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || v <= 0 {
		return nil
	}
	return &v
}

func wmsParseOptionalBoolQuery(c *gin.Context, key string) *bool {
	raw := strings.ToLower(strings.TrimSpace(c.Query(key)))
	if raw == "" {
		return nil
	}
	if raw == "true" || raw == "1" {
		b := true
		return &b
	}
	if raw == "false" || raw == "0" {
		b := false
		return &b
	}
	return nil
}

func wmsParsePageParams(c *gin.Context, defSize int) (int, int) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	size, _ := strconv.Atoi(c.DefaultQuery("size", strconv.Itoa(defSize)))
	if page <= 0 {
		page = 1
	}
	if size <= 0 {
		size = defSize
	}
	return page, size
}

// ============================================================================
// Overview Summary
// ============================================================================

func (h *ERPWMSHandler) GetSummary(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	data, err := h.svc.GetSummary(c.Request.Context(), userID)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// Item Groups
// ============================================================================

func (h *ERPWMSHandler) ListItemGroups(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	asTree := strings.EqualFold(c.Query("format"), "tree")
	data, err := h.svc.ListItemGroups(c.Request.Context(), userID, asTree)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) CreateItemGroup(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	var req model.ERPItemGroupInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "物料分类参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateItemGroup(c.Request.Context(), userID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) UpdateItemGroup(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPItemGroupInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "物料分类参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateItemGroup(c.Request.Context(), userID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) DeleteItemGroup(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteItemGroup(c.Request.Context(), userID, id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除物料分类")
}

// ============================================================================
// Item Master, Trade Sync & Party Codes
// ============================================================================

func (h *ERPWMSHandler) ListItems(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	page, size := wmsParsePageParams(c, 20)
	list, total, err := h.svc.ListItems(c.Request.Context(), userID, model.ERPItemFilter{
		Query:       c.Query("q"),
		ItemGroupID: wmsParseOptionalInt64Query(c, "item_group_id"),
		Status:      c.Query("status"),
		IsStockItem: wmsParseOptionalBoolQuery(c, "is_stock_item"),
		IsBundle:    wmsParseOptionalBoolQuery(c, "is_bundle"),
		Page:        page,
		Size:        size,
	})
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPWMSHandler) GetItemDetail(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetItemDetail(c.Request.Context(), userID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) CreateItem(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	var req model.ERPItemInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "物料主档参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateItem(c.Request.Context(), userID, realUserID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) UpdateItem(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPItemInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "物料主档参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateItem(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) DeleteItem(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	archived, err := h.svc.DeleteItem(c.Request.Context(), userID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	if archived {
		response.OKMsg(c, "该物料已有库存台账记录，已自动归档停用")
		return
	}
	response.OKMsg(c, "已删除物料主档")
}

func (h *ERPWMSHandler) SyncItemsFromTrade(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	var req model.WMSSyncFromTradeRequest
	_ = c.ShouldBindJSON(&req)
	data, err := h.svc.SyncItemsFromTrade(c.Request.Context(), userID, realUserID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) ListItemPartyCodes(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.ListItemPartyCodes(c.Request.Context(), userID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) CreateItemPartyCode(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPItemPartyCodeInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "往来料号映射参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateItemPartyCode(c.Request.Context(), userID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) DeleteItemPartyCode(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	codeID, ok := parsePathID(c, "codeId")
	if !ok {
		return
	}
	if err := h.svc.DeleteItemPartyCode(c.Request.Context(), userID, id, codeID); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除料号映射")
}

// ============================================================================
// Product Bundles
// ============================================================================

func (h *ERPWMSHandler) ListProductBundles(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	data, err := h.svc.ListProductBundles(c.Request.Context(), userID, c.Query("q"))
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) GetProductBundle(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetProductBundle(c.Request.Context(), userID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) CreateProductBundle(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	var req model.ERPProductBundleInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "组合套件参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateProductBundle(c.Request.Context(), userID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) UpdateProductBundle(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPProductBundleInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "组合套件参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateProductBundle(c.Request.Context(), userID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) DeleteProductBundle(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteProductBundle(c.Request.Context(), userID, id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除组合套件")
}

// ============================================================================
// Price Lists & Item Prices
// ============================================================================

func (h *ERPWMSHandler) ListPriceLists(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	data, err := h.svc.ListPriceLists(c.Request.Context(), userID, c.Query("type"))
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) CreatePriceList(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	var req model.ERPPriceListInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "价目表参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreatePriceList(c.Request.Context(), userID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) UpdatePriceList(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPPriceListInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "价目表参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdatePriceList(c.Request.Context(), userID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) DeletePriceList(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeletePriceList(c.Request.Context(), userID, id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除价目表")
}

func (h *ERPWMSHandler) ListItemPrices(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	data, err := h.svc.ListItemPrices(
		c.Request.Context(), userID,
		wmsParseOptionalInt64Query(c, "price_list_id"),
		wmsParseOptionalInt64Query(c, "item_id"),
		c.Query("party_type"),
		wmsParseOptionalInt64Query(c, "party_id"),
	)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) CreateItemPrice(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	var req model.ERPItemPriceInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "物料价格参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateItemPrice(c.Request.Context(), userID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) UpdateItemPrice(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPItemPriceInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "物料价格参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateItemPrice(c.Request.Context(), userID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) DeleteItemPrice(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteItemPrice(c.Request.Context(), userID, id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除物料价格")
}

// ============================================================================
// Warehouses
// ============================================================================

func (h *ERPWMSHandler) ListWarehouses(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	asTree := strings.EqualFold(c.Query("format"), "tree")
	activeOnly := strings.EqualFold(c.Query("active_only"), "true") || c.Query("active_only") == "1"
	data, err := h.svc.ListWarehouses(c.Request.Context(), userID, c.Query("warehouse_type"), activeOnly, asTree)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) CreateWarehouse(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	var req model.ERPWarehouseInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "仓库参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateWarehouse(c.Request.Context(), userID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) UpdateWarehouse(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPWarehouseInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "仓库参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateWarehouse(c.Request.Context(), userID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) DeleteWarehouse(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteWarehouse(c.Request.Context(), userID, id); err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKMsg(c, "已删除或停用仓库")
}

// ============================================================================
// Bins, Reorder Alerts, Ledger & Reservations
// ============================================================================

func (h *ERPWMSHandler) ListBins(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	page, size := wmsParsePageParams(c, 50)
	list, total, err := h.svc.ListBins(c.Request.Context(), userID, model.ERPStockBinFilter{
		ItemID:       wmsParseOptionalInt64Query(c, "item_id"),
		WarehouseID:  wmsParseOptionalInt64Query(c, "warehouse_id"),
		Query:        c.Query("q"),
		OnlyInStock:  strings.EqualFold(c.Query("only_in_stock"), "true") || c.Query("only_in_stock") == "1",
		LowStockOnly: strings.EqualFold(c.Query("low_stock_only"), "true") || c.Query("low_stock_only") == "1",
		Page:         page,
		Size:         size,
	})
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPWMSHandler) ListReorderAlerts(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	data, err := h.svc.ListReorderAlerts(c.Request.Context(), userID, wmsParseOptionalInt64Query(c, "warehouse_id"))
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) ListStockLedger(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	page, size := wmsParsePageParams(c, 50)
	list, total, err := h.svc.ListStockLedger(c.Request.Context(), userID, model.ERPStockLedgerFilter{
		ItemID:      wmsParseOptionalInt64Query(c, "item_id"),
		WarehouseID: wmsParseOptionalInt64Query(c, "warehouse_id"),
		VoucherType: c.Query("voucher_type"),
		VoucherNo:   c.Query("voucher_no"),
		BatchNo:     c.Query("batch_no"),
		FromDate:    c.Query("from_date"),
		ToDate:      c.Query("to_date"),
		Page:        page,
		Size:        size,
	})
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPWMSHandler) ListReservations(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	data, err := h.svc.ListReservations(
		c.Request.Context(), userID,
		wmsParseOptionalInt64Query(c, "item_id"),
		wmsParseOptionalInt64Query(c, "warehouse_id"),
		c.Query("status"),
	)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) CreateReservation(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	var req model.ERPStockReservationInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "库存预留参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateReservation(c.Request.Context(), userID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) ReleaseReservation(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.ReleaseReservation(c.Request.Context(), userID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// Batches & Serials
// ============================================================================

func (h *ERPWMSHandler) ListBatches(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	expDays, _ := strconv.Atoi(c.Query("expiring_within_days"))
	data, err := h.svc.ListBatches(
		c.Request.Context(), userID,
		wmsParseOptionalInt64Query(c, "item_id"),
		c.Query("q"), c.Query("status"), expDays,
	)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) CreateBatch(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	var req model.ERPStockBatchInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "批次参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateBatch(c.Request.Context(), userID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) UpdateBatch(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPStockBatchInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "批次参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateBatch(c.Request.Context(), userID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) ListSerials(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	data, err := h.svc.ListSerials(
		c.Request.Context(), userID,
		wmsParseOptionalInt64Query(c, "item_id"),
		wmsParseOptionalInt64Query(c, "warehouse_id"),
		c.Query("status"), c.Query("q"),
	)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) CreateSerial(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	var req model.ERPStockSerialInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "序列号参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateSerial(c.Request.Context(), userID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) UpdateSerial(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPStockSerialInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "序列号参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateSerial(c.Request.Context(), userID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// Stock Entries
// ============================================================================

func (h *ERPWMSHandler) ListStockEntries(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	page, size := wmsParsePageParams(c, 20)
	list, total, err := h.svc.ListStockEntries(c.Request.Context(), userID, model.ERPStockEntryFilter{
		Purpose:     c.Query("purpose"),
		DocStatus:   c.Query("doc_status"),
		WarehouseID: wmsParseOptionalInt64Query(c, "warehouse_id"),
		Query:       c.Query("q"),
		Page:        page,
		Size:        size,
	})
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPWMSHandler) GetStockEntry(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetStockEntry(c.Request.Context(), userID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) CreateStockEntry(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	var req model.ERPStockEntryInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "出入库调拨单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateStockEntry(c.Request.Context(), userID, realUserID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) UpdateStockEntry(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPStockEntryInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "出入库调拨单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateStockEntry(c.Request.Context(), userID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) SubmitStockEntry(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.SubmitStockEntry(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) CancelStockEntry(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.CancelStockEntry(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) CompleteTransitTransfer(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.CompleteTransitTransferInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "在途确认收货参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CompleteTransitTransfer(c.Request.Context(), userID, realUserID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// Stock Reconciliations
// ============================================================================

func (h *ERPWMSHandler) ListReconciliations(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	page, size := wmsParsePageParams(c, 20)
	list, total, err := h.svc.ListReconciliations(
		c.Request.Context(), userID, c.Query("doc_status"),
		wmsParseOptionalInt64Query(c, "warehouse_id"), page, size,
	)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPWMSHandler) GetReconciliation(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetReconciliation(c.Request.Context(), userID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) CreateReconciliation(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	var req model.ERPStockReconciliationInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "库存盘点单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateReconciliation(c.Request.Context(), userID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) UpdateReconciliation(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPStockReconciliationInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "库存盘点单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateReconciliation(c.Request.Context(), userID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) SubmitReconciliation(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.SubmitReconciliation(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// Purchase Receipts
// ============================================================================

func (h *ERPWMSHandler) ListPurchaseReceipts(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	page, size := wmsParsePageParams(c, 20)
	list, total, err := h.svc.ListPurchaseReceipts(c.Request.Context(), userID, model.ERPPurchaseReceiptFilter{
		SupplierID:   wmsParseOptionalInt64Query(c, "supplier_id"),
		TradeOrderID: wmsParseOptionalInt64Query(c, "trade_order_id"),
		DocStatus:    c.Query("doc_status"),
		IsReturn:     wmsParseOptionalBoolQuery(c, "is_return"),
		Query:        c.Query("q"),
		Page:         page,
		Size:         size,
	})
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPWMSHandler) GetPurchaseReceipt(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetPurchaseReceipt(c.Request.Context(), userID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) CreatePurchaseReceipt(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	var req model.ERPPurchaseReceiptInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "采购入库单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreatePurchaseReceipt(c.Request.Context(), userID, realUserID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) UpdatePurchaseReceipt(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPPurchaseReceiptInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "采购入库单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdatePurchaseReceipt(c.Request.Context(), userID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) SubmitPurchaseReceipt(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.SubmitPurchaseReceipt(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) CancelPurchaseReceipt(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.CancelPurchaseReceipt(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// Delivery Notes
// ============================================================================

func (h *ERPWMSHandler) ListDeliveryNotes(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	page, size := wmsParsePageParams(c, 20)
	list, total, err := h.svc.ListDeliveryNotes(c.Request.Context(), userID, model.ERPDeliveryNoteFilter{
		CustomerID:   wmsParseOptionalInt64Query(c, "customer_id"),
		TradeOrderID: wmsParseOptionalInt64Query(c, "trade_order_id"),
		DocStatus:    c.Query("doc_status"),
		IsReturn:     wmsParseOptionalBoolQuery(c, "is_return"),
		Query:        c.Query("q"),
		Page:         page,
		Size:         size,
	})
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPWMSHandler) GetDeliveryNote(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetDeliveryNote(c.Request.Context(), userID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) CreateDeliveryNote(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	var req model.ERPDeliveryNoteInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "销售出库单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateDeliveryNote(c.Request.Context(), userID, realUserID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) UpdateDeliveryNote(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPDeliveryNoteInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "销售出库单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateDeliveryNote(c.Request.Context(), userID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) SubmitDeliveryNote(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.SubmitDeliveryNote(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) CancelDeliveryNote(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.CancelDeliveryNote(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// Pick Lists
// ============================================================================

func (h *ERPWMSHandler) ListPickLists(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	page, size := wmsParsePageParams(c, 20)
	list, total, err := h.svc.ListPickLists(
		c.Request.Context(), userID, c.Query("doc_status"), c.Query("purpose"),
		wmsParseOptionalInt64Query(c, "trade_order_id"), page, size,
	)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPWMSHandler) GetPickList(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetPickList(c.Request.Context(), userID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) CreatePickList(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	var req model.ERPPickListInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "拣货单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreatePickList(c.Request.Context(), userID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) UpdatePickList(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPPickListInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "拣货单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdatePickList(c.Request.Context(), userID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) CompletePickList(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.CompletePickList(c.Request.Context(), userID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) ConvertPickListToDeliveryNote(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.ConvertPickListToDeliveryNote(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

// ============================================================================
// Landed Cost Vouchers
// ============================================================================

func (h *ERPWMSHandler) ListLandedCostVouchers(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	page, size := wmsParsePageParams(c, 20)
	list, total, err := h.svc.ListLandedCostVouchers(c.Request.Context(), userID, c.Query("doc_status"), page, size)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OKPage(c, list, total, page, size)
}

func (h *ERPWMSHandler) GetLandedCostVoucher(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.GetLandedCostVoucher(c.Request.Context(), userID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) CreateLandedCostVoucher(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	var req model.ERPLandedCostVoucherInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "到岸成本单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.CreateLandedCostVoucher(c.Request.Context(), userID, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) UpdateLandedCostVoucher(c *gin.Context) {
	userID, _ := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	var req model.ERPLandedCostVoucherInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "到岸成本单参数有误: "+err.Error())
		return
	}
	data, err := h.svc.UpdateLandedCostVoucher(c.Request.Context(), userID, id, &req)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}

func (h *ERPWMSHandler) SubmitLandedCostVoucher(c *gin.Context) {
	userID, realUserID := platformActorIDs(c)
	id, ok := parsePathID(c, "id")
	if !ok {
		return
	}
	data, err := h.svc.SubmitLandedCostVoucher(c.Request.Context(), userID, realUserID, id)
	if err != nil {
		handlePlatformError(c, err)
		return
	}
	response.OK(c, data)
}
