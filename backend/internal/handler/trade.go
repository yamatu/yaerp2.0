package handler

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"yaerp/internal/model"
	"yaerp/internal/service"
	"yaerp/pkg/response"
)

type TradeHandler struct {
	service *service.TradeService
}

func NewTradeHandler(tradeService *service.TradeService) *TradeHandler {
	return &TradeHandler{service: tradeService}
}

func (h *TradeHandler) AccessProfile(c *gin.Context) {
	profile, err := h.service.AccessProfile(c.GetInt64("user_id"))
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, profile)
}

func (h *TradeHandler) Dashboard(c *gin.Context) {
	dashboard, err := h.service.Dashboard(c.GetInt64("user_id"))
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, dashboard)
}

func (h *TradeHandler) BossReport(c *gin.Context) {
	year, _ := strconv.Atoi(c.Query("year"))
	month, _ := strconv.Atoi(c.Query("month"))
	report, err := h.service.BossReport(c.GetInt64("user_id"), c.Query("period"), year, month)
	if errors.Is(err, service.ErrTradeBossDenied) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, report)
}

func (h *TradeHandler) ExportBossReport(c *gin.Context) {
	year, _ := strconv.Atoi(c.Query("year"))
	month, _ := strconv.Atoi(c.Query("month"))
	format := c.DefaultQuery("format", "xlsx")
	file, err := h.service.ExportBossReport(c.GetInt64("user_id"), c.Query("period"), year, month, format)
	if errors.Is(err, service.ErrTradeBossDenied) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	setExportDownloadHeaders(c, file.Filename, file.ContentType, len(file.Data))
	c.Data(http.StatusOK, file.ContentType, file.Data)
}

func (h *TradeHandler) GeneratePI(c *gin.Context) {
	orderID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || orderID <= 0 {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.TradePIRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	file, err := h.service.BuildTradePIFile(c.GetInt64("user_id"), orderID, &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	setExportDownloadHeaders(c, file.Filename, "application/pdf", len(file.Data))
	if strings.TrimSpace(c.Query("download")) != "1" {
		disposition := c.Writer.Header().Get("Content-Disposition")
		c.Header("Content-Disposition", strings.Replace(disposition, "attachment;", "inline;", 1))
	}
	c.Data(http.StatusOK, "application/pdf", file.Data)
}

func (h *TradeHandler) SendPI(c *gin.Context) {
	orderID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || orderID <= 0 {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.TradePIRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	message, err := h.service.SendTradePIToCustomer(c.GetInt64("user_id"), orderID, &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, message)
}

func (h *TradeHandler) ListCustomers(c *gin.Context) {
	cooperationStage := strings.ToLower(strings.TrimSpace(c.Query("cooperation_stage")))
	if cooperationStage == "" {
		cooperationStage = strings.ToLower(strings.TrimSpace(c.Query("pool")))
	}
	if cooperationStage == "" {
		cooperationStage = model.TradeCustomerCooperationCooperating
	}
	var ownerID int64
	if raw := strings.TrimSpace(c.Query("owner_id")); raw != "" {
		parsed, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || parsed <= 0 {
			response.BadRequest(c, "无效的业务员编号")
			return
		}
		ownerID = parsed
	}
	customers, err := h.service.ListCustomersFiltered(c.GetInt64("user_id"), model.TradeCustomerFilter{
		Search:           c.Query("search"),
		CooperationStage: cooperationStage,
		OwnerID:          ownerID,
	})
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, customers)
}

func (h *TradeHandler) CreateCustomer(c *gin.Context) {
	var request model.CreateTradeCustomerRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	customer, err := h.service.CreateCustomer(c.GetInt64("user_id"), &request)
	if errors.Is(err, service.ErrTradeProcurementForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, customer)
}

func (h *TradeHandler) UpdateCustomer(c *gin.Context) {
	customerID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的客户编号")
		return
	}
	var request model.UpdateTradeCustomerRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	customer, err := h.service.UpdateCustomer(c.GetInt64("user_id"), customerID, &request)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "客户不存在或无权编辑")
		return
	}
	if errors.Is(err, service.ErrTradeProcurementForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, customer)
}

func (h *TradeHandler) ListCustomerDeleteRequests(c *gin.Context) {
	requests, err := h.service.ListCustomerDeleteRequests(c.GetInt64("user_id"), c.Query("status"))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, requests)
}

func (h *TradeHandler) RequestCustomerDelete(c *gin.Context) {
	customerID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的客户编号")
		return
	}
	var request model.TradeCustomerDeleteRequestInput
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	deleteRequest, err := h.service.RequestCustomerDelete(c.GetInt64("user_id"), customerID, &request)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "客户不存在或无权访问")
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, deleteRequest)
}

func (h *TradeHandler) DecideCustomerDeleteRequest(c *gin.Context) {
	requestID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的删除申请编号")
		return
	}
	var request model.TradeCustomerDeleteDecisionInput
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	result, err := h.service.DecideCustomerDeleteRequest(c.GetInt64("user_id"), requestID, &request)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "客户或删除申请不存在")
		return
	}
	if err != nil {
		response.Forbidden(c, err.Error())
		return
	}
	response.OK(c, result)
}

func (h *TradeHandler) DeleteCustomer(c *gin.Context) {
	customerID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的客户编号")
		return
	}
	result, err := h.service.DeleteCustomer(c.GetInt64("user_id"), customerID)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "客户不存在")
		return
	}
	if err != nil {
		response.Forbidden(c, err.Error())
		return
	}
	response.OK(c, result)
}

func (h *TradeHandler) UpdateOrderDeal(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.UpdateTradeOrderDealRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.UpdateOrderDeal(c.GetInt64("user_id"), orderID, &request)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "业务单不存在或无权访问")
		return
	}
	if errors.Is(err, service.ErrTradeProcurementForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) SettlementMonths(c *gin.Context) {
	months, err := h.service.SettlementMonths(c.GetInt64("user_id"))
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, months)
}

func (h *TradeHandler) SetMonthExchangeRate(c *gin.Context) {
	var request model.SetMonthExchangeRateRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	changed, err := h.service.SetMonthExchangeRate(c.GetInt64("user_id"), c.Param("month"), &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, gin.H{"updated": changed})
}

func readTradeSheetUpload(c *gin.Context) (string, []byte, bool) {
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		response.BadRequest(c, "请选择要导入的 Excel 文件")
		return "", nil, false
	}
	defer file.Close()
	if header.Size > service.TradeOrderSheetMaxBytes {
		response.BadRequest(c, "文件太大，请不要超过 60MB")
		return "", nil, false
	}
	data, err := io.ReadAll(io.LimitReader(file, service.TradeOrderSheetMaxBytes+1))
	if err != nil {
		response.BadRequest(c, "读取文件失败")
		return "", nil, false
	}
	return header.Filename, data, true
}

func (h *TradeHandler) PreviewOrderSheetImport(c *gin.Context) {
	name, data, ok := readTradeSheetUpload(c)
	if !ok {
		return
	}
	preview, err := h.service.PreviewOrderSheet(c.GetInt64("user_id"), name, data, c.PostForm("sheet"))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, preview)
}

func (h *TradeHandler) ApplyOrderSheetImport(c *gin.Context) {
	name, data, ok := readTradeSheetUpload(c)
	if !ok {
		return
	}
	var request model.TradeOrderSheetApplyRequest
	if err := json.Unmarshal([]byte(c.PostForm("payload")), &request); err != nil {
		response.BadRequest(c, "导入参数格式无效")
		return
	}
	result, err := h.service.ApplyOrderSheet(c.GetInt64("user_id"), name, data, &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, result)
}

func (h *TradeHandler) PreviewFreightPasteSync(c *gin.Context) {
	var request model.TradeFreightPastePreviewRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, "请求参数无效")
		return
	}
	result, err := h.service.PreviewFreightPasteSync(c.GetInt64("user_id"), &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, result)
}

func (h *TradeHandler) ApplyFreightPasteSync(c *gin.Context) {
	var request model.TradeFreightPasteApplyRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, "请求参数无效")
		return
	}
	result, err := h.service.ApplyFreightPasteSync(c.GetInt64("user_id"), &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, result)
}

func (h *TradeHandler) OrdoroStatus(c *gin.Context) {
	status, err := h.service.OrdoroStatus(c.GetInt64("user_id"), realOperatorID(c))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, status)
}

func (h *TradeHandler) ListOrdoroAccounts(c *gin.Context) {
	accounts, err := h.service.ListOrdoroAccounts(realOperatorID(c))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, accounts)
}

func ordoroAccountUserID(c *gin.Context) (int64, bool) {
	userID, err := strconv.ParseInt(c.Param("userId"), 10, 64)
	if err != nil || userID <= 0 {
		response.BadRequest(c, "无效的员工编号")
		return 0, false
	}
	return userID, true
}

func (h *TradeHandler) SaveOrdoroAccount(c *gin.Context) {
	targetID, ok := ordoroAccountUserID(c)
	if !ok {
		return
	}
	var request model.SaveTradeOrdoroAccountRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, "Ordoro 账号信息格式无效")
		return
	}
	account, err := h.service.SaveOrdoroAccount(realOperatorID(c), targetID, &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, account)
}

func (h *TradeHandler) DeleteOrdoroAccount(c *gin.Context) {
	targetID, ok := ordoroAccountUserID(c)
	if !ok {
		return
	}
	if err := h.service.DeleteOrdoroAccount(realOperatorID(c), targetID); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, gin.H{"deleted": true})
}

func (h *TradeHandler) OrdoroLabel(c *gin.Context) {
	orderID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || orderID <= 0 {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	packingListID, _ := strconv.ParseInt(strings.TrimSpace(c.Query("packing_list_id")), 10, 64)
	data, filename, source, err := h.service.OrdoroLabel(
		c.GetInt64("user_id"), orderID, c.Query("type"), c.Query("order_number"), packingListID, realOperatorID(c),
	)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	disposition := "inline"
	if c.Query("download") == "1" {
		disposition = "attachment"
	}
	c.Header("Content-Disposition", fmt.Sprintf("%s; filename=%q", disposition, filename))
	c.Header("X-Label-Source", source)
	c.Header("Cache-Control", "no-store")
	c.Data(http.StatusOK, "application/pdf", data)
}

func (h *TradeHandler) OrdoroBatchLabels(c *gin.Context) {
	var request model.BatchOrdoroLabelRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, "请选择需要打印面单的订单")
		return
	}
	data, filename, source, err := h.service.OrdoroBatchLabels(c.GetInt64("user_id"), &request, realOperatorID(c))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	c.Header("Content-Disposition", fmt.Sprintf("inline; filename=%q", filename))
	c.Header("X-Label-Source", source)
	c.Header("Cache-Control", "no-store")
	c.Data(http.StatusOK, "application/pdf", data)
}

func (h *TradeHandler) SearchOrdoroOrders(c *gin.Context) {
	hits, err := h.service.SearchOrdoroOrders(c.GetInt64("user_id"), c.Query("q"), realOperatorID(c))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, hits)
}

func (h *TradeHandler) ExportERPToSheet(c *gin.Context) {
	var req service.ExportERPToSheetRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "导出参数格式无效")
		return
	}
	res, err := h.service.ExportERPToSheet(c.GetInt64("user_id"), &req)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *TradeHandler) GetOrderOrdoroInfo(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	info, err := h.service.GetOrderOrdoroInfo(c.GetInt64("user_id"), orderID, realOperatorID(c))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, info)
}

func (h *TradeHandler) LinkOrderOrdoro(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.LinkTradeOrdoroRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, "Ordoro 单号格式无效")
		return
	}
	order, err := h.service.LinkOrderOrdoro(c.GetInt64("user_id"), orderID, &request, realOperatorID(c))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) SyncOrderOrdoroTracking(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	order, msg, err := h.service.SyncOrderOrdoroTracking(c.GetInt64("user_id"), orderID, realOperatorID(c))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, gin.H{
		"order":   order,
		"message": msg,
	})
}

func (h *TradeHandler) PreviewOrdoroImport(c *gin.Context) {
	preview, err := h.service.PreviewOrdoroOrders(c.GetInt64("user_id"), c.Query("since"))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, preview)
}

func (h *TradeHandler) ApplyOrdoroImport(c *gin.Context) {
	var request model.TradeOrdoroApplyRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, "导入参数格式无效")
		return
	}
	result, err := h.service.ApplyOrdoroOrders(c.GetInt64("user_id"), &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, result)
}

func (h *TradeHandler) ListOrders(c *gin.Context) {
	filter := model.TradeOrderFilter{
		Search: c.Query("search"), Stage: strings.TrimSpace(c.Query("stage")),
		SettlementMonth: strings.TrimSpace(c.Query("month")),
		Kind:            strings.ToLower(strings.TrimSpace(c.Query("kind"))),
	}
	if value := strings.TrimSpace(c.Query("customer_id")); value != "" {
		customerID, err := strconv.ParseInt(value, 10, 64)
		if err != nil || customerID <= 0 {
			response.BadRequest(c, "无效的客户编号")
			return
		}
		filter.CustomerID = customerID
	}
	orders, err := h.service.ListOrders(c.GetInt64("user_id"), filter)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, orders)
}

func (h *TradeHandler) CreateOrder(c *gin.Context) {
	var request model.CreateTradeOrderRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.CreateOrder(c.GetInt64("user_id"), &request)
	if errors.Is(err, service.ErrTradeCallableQuoteForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) GetOrder(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	order, err := h.service.GetOrder(c.GetInt64("user_id"), orderID)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "业务单不存在或无权访问")
		return
	}
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) CompleteAIImport(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	order, err := h.service.CompleteAIImport(c.GetInt64("user_id"), orderID)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "业务单不存在或无权访问")
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) UpdateProfitSettings(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.UpdateTradeProfitSettingsRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.UpdateProfitSettings(c.GetInt64("user_id"), orderID, &request)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "业务单不存在")
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) DeleteOrder(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	if err := h.service.DeleteOrder(c.GetInt64("user_id"), orderID); errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "业务单不存在")
		return
	} else if err != nil {
		response.Forbidden(c, err.Error())
		return
	}
	response.OKMsg(c, "业务订单已移入回收站，30天内可完整还原")
}

func (h *TradeHandler) AddOrderItems(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.AddTradeOrderItemsRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.AddOrderItems(c.GetInt64("user_id"), orderID, &request)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "业务单不存在或无权访问")
		return
	}
	if errors.Is(err, service.ErrTradeCallableQuoteForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) DeleteOrderItem(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	itemID, err := parseIDParam(c, "itemId")
	if err != nil {
		response.BadRequest(c, "无效的产品编号")
		return
	}
	order, err := h.service.DeleteOrderItem(c.GetInt64("user_id"), orderID, itemID)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "产品不存在、业务单不存在或无权操作")
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) UpdateStageData(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.UpdateTradeStageDataRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.UpdateStageData(c.GetInt64("user_id"), orderID, &request)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "业务单不存在或无权访问")
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) AdvanceOrder(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.AdvanceTradeOrderRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.AdvanceOrder(c.GetInt64("user_id"), orderID, &request)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "业务单不存在或无权访问")
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) ListSuppliers(c *gin.Context) {
	suppliers, err := h.service.ListSuppliers(c.GetInt64("user_id"), c.Query("search"))
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, suppliers)
}

func (h *TradeHandler) CreateSupplier(c *gin.Context) {
	var request model.CreateTradeSupplierRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	supplier, err := h.service.CreateSupplier(c.GetInt64("user_id"), &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, supplier)
}

func (h *TradeHandler) UpdateSupplier(c *gin.Context) {
	supplierID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的供应商编号")
		return
	}
	var request model.CreateTradeSupplierRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	supplier, err := h.service.UpdateSupplier(c.GetInt64("user_id"), supplierID, &request)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "供应商不存在或已被删除")
		return
	}
	if err != nil {
		response.Forbidden(c, err.Error())
		return
	}
	response.OK(c, supplier)
}

func (h *TradeHandler) DeleteSupplier(c *gin.Context) {
	supplierID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的供应商编号")
		return
	}
	if err := h.service.DeleteSupplier(c.GetInt64("user_id"), supplierID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			response.NotFound(c, "供应商不存在或已被删除")
			return
		}
		response.Forbidden(c, err.Error())
		return
	}
	response.OKMsg(c, "供应商已删除")
}

func (h *TradeHandler) CreateSupplierQuote(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.UpsertTradeSupplierQuoteRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.CreateSupplierQuote(c.GetInt64("user_id"), orderID, &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) BatchCreateSupplierQuotes(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.BatchTradeSupplierQuoteRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.BatchCreateSupplierQuotes(c.GetInt64("user_id"), orderID, &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) SaveSupplierQuotes(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.SaveTradeSupplierQuotesRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	result, err := h.service.SaveSupplierQuotes(c.GetInt64("user_id"), orderID, &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, result)
}

func (h *TradeHandler) UpdateSupplierQuote(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	quoteID, err := strconv.ParseInt(c.Param("quoteId"), 10, 64)
	if err != nil || quoteID <= 0 {
		response.BadRequest(c, "无效的供应商报价编号")
		return
	}
	var request model.UpsertTradeSupplierQuoteRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.UpdateSupplierQuote(c.GetInt64("user_id"), orderID, quoteID, &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) DeleteSupplierQuote(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	quoteID, err := strconv.ParseInt(c.Param("quoteId"), 10, 64)
	if err != nil || quoteID <= 0 {
		response.BadRequest(c, "无效的供应商报价编号")
		return
	}
	order, err := h.service.DeleteSupplierQuote(c.GetInt64("user_id"), orderID, quoteID)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) SelectSupplierQuote(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	quoteID, err := strconv.ParseInt(c.Param("quoteId"), 10, 64)
	if err != nil || quoteID <= 0 {
		response.BadRequest(c, "无效的供应商报价编号")
		return
	}
	order, err := h.service.SelectSupplierQuote(c.GetInt64("user_id"), orderID, quoteID)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) RequoteSupplierQuote(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	quoteID, err := strconv.ParseInt(c.Param("quoteId"), 10, 64)
	if err != nil || quoteID <= 0 {
		response.BadRequest(c, "无效的供应商报价编号")
		return
	}
	var request model.TradeSupplierQuoteEntry
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	result, err := h.service.RequoteSupplierQuote(c.GetInt64("user_id"), orderID, quoteID, &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, result)
}

func (h *TradeHandler) CreateCustomerQuoteRound(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.CreateTradeCustomerQuoteRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.CreateCustomerQuoteRound(c.GetInt64("user_id"), orderID, &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) UpdateCustomerQuoteRound(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	quoteID, err := strconv.ParseInt(c.Param("quoteId"), 10, 64)
	if err != nil || quoteID <= 0 {
		response.BadRequest(c, "无效的对客报价编号")
		return
	}
	var request model.TradeCustomerQuoteRoundRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.UpdateCustomerQuoteRound(c.GetInt64("user_id"), orderID, quoteID, &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) UpdateCustomerQuoteRoundStatus(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	quoteID, err := strconv.ParseInt(c.Param("quoteId"), 10, 64)
	if err != nil || quoteID <= 0 {
		response.BadRequest(c, "无效的对客报价编号")
		return
	}
	var request model.UpdateTradeCustomerQuoteStatusRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.UpdateCustomerQuoteRoundStatus(c.GetInt64("user_id"), orderID, quoteID, &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) UpdateCustomerQuotePayment(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	quoteID, err := strconv.ParseInt(c.Param("quoteId"), 10, 64)
	if err != nil || quoteID <= 0 {
		response.BadRequest(c, "无效的对客报价编号")
		return
	}
	var request model.UpdateTradeCustomerPaymentRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.UpdateCustomerQuotePayment(c.GetInt64("user_id"), orderID, quoteID, &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) UploadCustomerPaymentProof(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	quoteID, err := strconv.ParseInt(c.Param("quoteId"), 10, 64)
	if err != nil || quoteID <= 0 {
		response.BadRequest(c, "无效的对客报价编号")
		return
	}
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		response.BadRequest(c, "请选择付款凭证图片或 PDF")
		return
	}
	defer file.Close()
	proof, err := h.service.UploadCustomerPaymentProof(
		c.GetInt64("user_id"), orderID, quoteID, c.PostForm("note"), file, header,
	)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, proof)
}

func (h *TradeHandler) DeleteCustomerPaymentProof(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	proofID, err := strconv.ParseInt(c.Param("proofId"), 10, 64)
	if err != nil || proofID <= 0 {
		response.BadRequest(c, "无效的付款凭证编号")
		return
	}
	if err := h.service.DeleteCustomerPaymentProof(c.GetInt64("user_id"), orderID, proofID); errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "付款凭证不存在")
		return
	} else if err != nil {
		response.Forbidden(c, err.Error())
		return
	}
	response.OKMsg(c, "付款凭证已移入回收站，30天内可还原")
}

func (h *TradeHandler) UploadPIBankImage(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	quoteID, err := strconv.ParseInt(c.Param("quoteId"), 10, 64)
	if err != nil || quoteID <= 0 {
		response.BadRequest(c, "无效的对客报价编号")
		return
	}
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		response.BadRequest(c, "请选择 PI 收款信息图片")
		return
	}
	defer file.Close()
	order, err := h.service.UploadTradePIBankImage(c.GetInt64("user_id"), orderID, quoteID, file, header)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) RemovePIBankImage(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	quoteID, err := strconv.ParseInt(c.Param("quoteId"), 10, 64)
	if err != nil || quoteID <= 0 {
		response.BadRequest(c, "无效的对客报价编号")
		return
	}
	order, err := h.service.RemoveTradePIBankImage(c.GetInt64("user_id"), orderID, quoteID)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) UpdatePISellerProfile(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	quoteID, err := strconv.ParseInt(c.Param("quoteId"), 10, 64)
	if err != nil || quoteID <= 0 {
		response.BadRequest(c, "无效的对客报价编号")
		return
	}
	var request model.UpdateTradePISellerProfileRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.UpdateTradePISellerProfile(c.GetInt64("user_id"), orderID, quoteID, &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) ListPositions(c *gin.Context) {
	positions, err := h.service.ListPositions(c.GetInt64("user_id"), realOperatorID(c))
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, positions)
}

func (h *TradeHandler) UpdatePositionAssignments(c *gin.Context) {
	var request model.TradePositionAssignmentsRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	positions, err := h.service.UpdatePositionAssignments(realOperatorID(c), &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, positions)
}

func (h *TradeHandler) GetSettings(c *gin.Context) {
	settings, err := h.service.GetSettings(c.GetInt64("user_id"), realOperatorID(c))
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, settings)
}

func (h *TradeHandler) UpdateSettings(c *gin.Context) {
	var request model.UpdateTradeSettingsRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	settings, err := h.service.UpdateSettings(realOperatorID(c), &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, settings)
}

func (h *TradeHandler) UpdatePricingConfig(c *gin.Context) {
	var request model.UpdateTradePricingConfigRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	settings, err := h.service.UpdatePricingConfig(realOperatorID(c), &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, settings)
}

func (h *TradeHandler) UpdateModules(c *gin.Context) {
	var request model.TradeModules
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	settings, err := h.service.UpdateModules(realOperatorID(c), request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, settings)
}

func (h *TradeHandler) UpdateParcels(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.UpdateTradeParcelsRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.UpdateParcels(c.GetInt64("user_id"), orderID, &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) DeleteInspectionPhoto(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	photoID, err := parseIDParam(c, "photoId")
	if err != nil {
		response.BadRequest(c, "无效的照片编号")
		return
	}
	userID := c.GetInt64("user_id")
	if err := h.service.DeleteInspectionPhoto(userID, orderID, photoID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			response.NotFound(c, "质检照片不存在")
			return
		}
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.GetOrder(userID, orderID)
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) ReplaceTradeImage(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	attachmentID, err := parseIDParam(c, "attachmentId")
	if err != nil {
		response.BadRequest(c, "无效的图片编号")
		return
	}
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		response.BadRequest(c, "请上传图片")
		return
	}
	defer file.Close()
	userID := c.GetInt64("user_id")
	if err := h.service.ReplaceTradeImage(userID, orderID, attachmentID, file, header); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			response.NotFound(c, "业务单不存在或无权访问")
			return
		}
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.GetOrder(userID, orderID)
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) UpdateOwnerVisibility(c *gin.Context) {
	var request model.TradeOwnerVisibility
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	settings, err := h.service.UpdateOwnerVisibility(realOperatorID(c), request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, settings)
}

func (h *TradeHandler) UpdateOrderPricing(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.UpdateTradeOrderPricingRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.UpdateOrderPricing(c.GetInt64("user_id"), orderID, &request)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "业务单不存在")
		return
	}
	if errors.Is(err, service.ErrTradeCallableQuoteForbidden) {
		response.Forbidden(c, err.Error())
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) SupplementOrderProfit(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.UpdateTradeProfitSupplementRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.SupplementOrderProfit(c.GetInt64("user_id"), orderID, &request)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "业务单不存在")
		return
	}
	if err != nil {
		if strings.Contains(err.Error(), "没有权限") || strings.Contains(err.Error(), "只有") {
			response.Forbidden(c, err.Error())
			return
		}
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) UploadInspectionPhoto(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		response.BadRequest(c, "请选择质检图片")
		return
	}
	defer file.Close()
	var itemID *int64
	if value := strings.TrimSpace(c.PostForm("order_item_id")); value != "" {
		parsed, parseErr := strconv.ParseInt(value, 10, 64)
		if parseErr != nil || parsed <= 0 {
			response.BadRequest(c, "无效的产品编号")
			return
		}
		itemID = &parsed
	}
	photo, err := h.service.UploadInspectionPhoto(
		c.GetInt64("user_id"), orderID, itemID, c.PostForm("note"), c.PostForm("photo_category"), file, header,
	)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, photo)
}

func (h *TradeHandler) LinkInspectionPhotos(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.LinkTradeInspectionPhotosRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.LinkInspectionPhotos(c.GetInt64("user_id"), orderID, &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) SetOrderPackingPhotos(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.SetTradeOrderPackingPhotosRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.SetOrderPackingPhotos(c.GetInt64("user_id"), orderID, request.AttachmentIDs)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) UpdatePackingGroups(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.UpdateTradePackingGroupsRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.UpdatePackingGroups(c.GetInt64("user_id"), orderID, &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) ReturnOrderToPurchase(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.ReturnTradeOrderToPurchaseRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.ReturnOrderToPurchase(c.GetInt64("user_id"), orderID, &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) UpdateLabelSettings(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.UpdateTradeLabelSettingsRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	order, err := h.service.UpdateLabelSettings(c.GetInt64("user_id"), orderID, &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) SaveOrderSKULabelScene(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.SaveTradeOrderSKULabelSceneRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, "产品标签画布参数无效")
		return
	}
	order, err := h.service.SaveOrderSKULabelScene(c.GetInt64("user_id"), orderID, request.SceneJSON)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "业务单不存在")
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) GenerateOrderLabelQRTokens(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	tokens, err := h.service.GenerateOrderLabelQRTokens(c.GetInt64("user_id"), orderID)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "业务单不存在")
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, tokens)
}

func (h *TradeHandler) ResolveTradeScanCode(c *gin.Context) {
	var request struct {
		Code string `json:"code" binding:"required"`
	}
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, "请提供扫码内容")
		return
	}
	result, err := h.service.ResolveTradeScanCode(c.GetInt64("user_id"), request.Code, realOperatorID(c))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, result)
}

func (h *TradeHandler) ListLabelTemplates(c *gin.Context) {
	list, err := h.service.ListLabelTemplates(c.GetInt64("user_id"))
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, list)
}

func (h *TradeHandler) CreateLabelTemplate(c *gin.Context) {
	var request service.SaveTradeLabelTemplateRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, "模板参数无效")
		return
	}
	tpl, err := h.service.CreateLabelTemplate(c.GetInt64("user_id"), &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, tpl)
}

func (h *TradeHandler) UpdateLabelTemplate(c *gin.Context) {
	templateID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的模板编号")
		return
	}
	var request service.SaveTradeLabelTemplateRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, "模板参数无效")
		return
	}
	tpl, err := h.service.UpdateLabelTemplate(c.GetInt64("user_id"), templateID, &request, realOperatorID(c))
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "模板不存在")
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, tpl)
}

func (h *TradeHandler) DeleteLabelTemplate(c *gin.Context) {
	templateID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的模板编号")
		return
	}
	if err := h.service.DeleteLabelTemplate(c.GetInt64("user_id"), templateID, realOperatorID(c)); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			response.NotFound(c, "模板不存在")
			return
		}
		response.Forbidden(c, err.Error())
		return
	}
	response.OK(c, gin.H{"deleted": true})
}

func (h *TradeHandler) SettleOrderItemShortage(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	itemID, err := parseIDParam(c, "itemId")
	if err != nil {
		response.BadRequest(c, "无效的产品行编号")
		return
	}
	var request model.SettleTradeItemShortageRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, "缺货处理参数无效")
		return
	}
	order, err := h.service.SettleOrderItemShortage(c.GetInt64("user_id"), orderID, itemID, &request)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "业务单不存在或无权访问")
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) GetCustomerCreditLedger(c *gin.Context) {
	customerID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的客户编号")
		return
	}
	ledger, err := h.service.GetCustomerCreditLedger(c.GetInt64("user_id"), customerID)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "客户不存在或无权访问")
		return
	}
	if err != nil {
		response.Forbidden(c, err.Error())
		return
	}
	response.OK(c, ledger)
}

func (h *TradeHandler) CreateCustomerCreditEntry(c *gin.Context) {
	customerID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的客户编号")
		return
	}
	var request model.CreateTradeCustomerCreditEntryRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, "客户余额调整参数无效")
		return
	}
	ledger, err := h.service.CreateCustomerCreditEntry(c.GetInt64("user_id"), customerID, &request)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "客户不存在或无权访问")
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, ledger)
}

func (h *TradeHandler) UpdateOrderForwarder(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.UpdateTradeForwarderRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, "货代发运参数无效")
		return
	}
	order, err := h.service.UpdateOrderForwarder(c.GetInt64("user_id"), orderID, &request)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "业务单不存在或无权访问")
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) UpdateOrderDeliveryScope(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	var request model.UpdateTradeDeliveryScopeRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, "发货方式参数无效")
		return
	}
	order, err := h.service.UpdateOrderDeliveryScope(c.GetInt64("user_id"), orderID, &request)
	if errors.Is(err, sql.ErrNoRows) {
		response.NotFound(c, "业务单不存在或无权访问")
		return
	}
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, order)
}

func (h *TradeHandler) BatchUpdateOrderForwarder(c *gin.Context) {
	var request model.BatchUpdateTradeForwarderRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, "批量发往货代参数无效")
		return
	}
	result, err := h.service.BatchUpdateOrderForwarder(c.GetInt64("user_id"), &request)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, result)
}

func (h *TradeHandler) GetCompanyPackingLists(c *gin.Context) {
	config, err := h.service.GetCompanyPackingLists(c.GetInt64("user_id"), realOperatorID(c))
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, config)
}

func (h *TradeHandler) SaveCompanyPackingLists(c *gin.Context) {
	var request model.UpdateTradeCompanyPackingListsRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, "公司装箱单模板参数无效")
		return
	}
	config, err := h.service.SaveCompanyPackingLists(realOperatorID(c), &request)
	if err != nil {
		if strings.Contains(err.Error(), "只有管理员") {
			response.Forbidden(c, err.Error())
			return
		}
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, config)
}

func (h *TradeHandler) UploadCompanyPackingListLogo(c *gin.Context) {
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		response.BadRequest(c, "请选择要上传的公司 Logo 图片")
		return
	}
	defer file.Close()
	result, err := h.service.UploadCompanyPackingListLogo(realOperatorID(c), file, header)
	if err != nil {
		if strings.Contains(err.Error(), "只有管理员") {
			response.Forbidden(c, err.Error())
			return
		}
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, result)
}

func parseOptionalBoolQuery(c *gin.Context, key string) *bool {
	raw := strings.TrimSpace(c.Query(key))
	if raw == "" {
		return nil
	}
	v := raw == "1" || strings.EqualFold(raw, "true")
	return &v
}

func (h *TradeHandler) CompanyPackingListPDF(c *gin.Context) {
	orderID, err := parseIDParam(c, "id")
	if err != nil {
		response.BadRequest(c, "无效的业务单编号")
		return
	}
	trayStart, _ := strconv.Atoi(strings.TrimSpace(c.Query("tray_start")))
	opts := &model.TradeCompanyPackingListRenderOptions{
		ProfileID:           strings.TrimSpace(c.Query("profile_id")),
		Layout:              strings.TrimSpace(c.Query("layout")),
		ShowPrices:          parseOptionalBoolQuery(c, "show_prices"),
		CleanSKU:            parseOptionalBoolQuery(c, "clean_sku"),
		ShowItemDescription: parseOptionalBoolQuery(c, "show_item_description"),
		ShowCartonSummary:   parseOptionalBoolQuery(c, "show_carton_summary"),
		ShowBarcode:         parseOptionalBoolQuery(c, "show_barcode"),
		TrayStart:           trayStart,
	}
	data, filename, err := h.service.GenerateCompanyPackingListPDF(c.GetInt64("user_id"), orderID, opts)
	if err != nil {
		if strings.Contains(err.Error(), "无权") {
			response.Forbidden(c, err.Error())
			return
		}
		response.BadRequest(c, err.Error())
		return
	}
	disposition := "inline"
	if c.Query("download") == "1" {
		disposition = "attachment"
	}
	c.Header("Content-Disposition", fmt.Sprintf("%s; filename=%q", disposition, filename))
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Cache-Control", "no-store")
	c.Data(http.StatusOK, "application/pdf", data)
}

func (h *TradeHandler) BatchCompanyPackingListPDF(c *gin.Context) {
	var request model.BatchCompanyPackingListRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		response.BadRequest(c, "请选择需要批量打印装箱单的订单")
		return
	}
	data, filename, err := h.service.GenerateBatchCompanyPackingListPDF(c.GetInt64("user_id"), &request)
	if err != nil {
		if strings.Contains(err.Error(), "无权") {
			response.Forbidden(c, err.Error())
			return
		}
		response.BadRequest(c, err.Error())
		return
	}
	c.Header("Content-Disposition", fmt.Sprintf("inline; filename=%q", filename))
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Cache-Control", "no-store")
	c.Data(http.StatusOK, "application/pdf", data)
}
