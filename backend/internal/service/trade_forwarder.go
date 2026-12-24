package service

import (
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"yaerp/internal/model"
)

func normalizeTradeForwarderStatus(status string) string {
	switch strings.TrimSpace(status) {
	case model.TradeForwarderStatusSent, "已发出", "在途", "已发货", "已发国内", "国内已发":
		return model.TradeForwarderStatusSent
	case model.TradeForwarderStatusReceived, "已签收", "已到货代", "已入仓", "客户已签收", "国内已签收":
		return model.TradeForwarderStatusReceived
	default:
		return model.TradeForwarderStatusPending
	}
}

func tradeForwarderBlockers(order *model.TradeOrder) []string {
	if order == nil {
		return []string{"业务单数据不完整"}
	}
	hub := strings.TrimSpace(order.ForwarderHub)
	status := normalizeTradeForwarderStatus(order.ForwarderStatus)
	if order.Shipment != nil {
		if strings.TrimSpace(order.Shipment.ForwarderHub) != "" {
			hub = strings.TrimSpace(order.Shipment.ForwarderHub)
		}
		if strings.TrimSpace(order.Shipment.ForwarderStatus) != "" {
			status = normalizeTradeForwarderStatus(order.Shipment.ForwarderStatus)
		}
	}
	if order.IsDomestic() {
		if status == model.TradeForwarderStatusPending {
			return []string{"请先将国内发货状态更新为“已发出”或“已签收”"}
		}
		return nil
	}
	blockers := make([]string, 0, 2)
	if hub == "" {
		blockers = append(blockers, "请选择发往的货代网点（如上海货代、宁波货代）")
	}
	if status == model.TradeForwarderStatusPending {
		blockers = append(blockers, "请先将发往货代状态更新为“已发往货代”或“货代已签收”")
	}
	return blockers
}

func (s *TradeService) canEditOrderForwarder(userID int64, order *model.TradeOrder, access *tradeUserAccess) (bool, error) {
	if order == nil || access == nil || order.Stage == model.TradeStageCancelled {
		return false, nil
	}
	if access.profile.CanViewAllOrders && tradeStageAtOrAfter(order.Stage, model.TradeStagePacking) {
		return true, nil
	}
	if order.Stage == model.TradeStageForwarder {
		allowed, _, err := s.canOperateStageForStage(userID, order, model.TradeStageForwarder)
		if err != nil {
			return false, err
		}
		if allowed {
			return true, nil
		}
	}
	if tradeStageAtOrAfter(order.Stage, model.TradeStagePacking) && order.Stage != model.TradeStageCompleted {
		if access.positionCodes["forwarder"] || access.positionCodes["logistics"] {
			return true, nil
		}
		if order.Stage == model.TradeStagePacking && access.positionCodes["packing"] {
			return true, nil
		}
		if order.IsDomestic() && order.OwnerID == userID {
			return true, nil
		}
	}
	return false, nil
}

func (s *TradeService) canChangeOrderDeliveryScope(userID int64, order *model.TradeOrder, access *tradeUserAccess) bool {
	if order == nil || access == nil || order.Stage == model.TradeStageCancelled {
		return false
	}
	if access.profile.CanViewAllOrders || order.OwnerID == userID {
		return true
	}
	return access.positionCodes["packing"] || access.positionCodes["forwarder"] || access.positionCodes["logistics"]
}

func normalizeAndValidateForwarderInput(
	domestic bool,
	hub, name, status, domesticCarrier, domesticTrackingNo, sentAtRaw, receivedAtRaw, notes string,
) (
	outHub, outName, outStatus, outCarrier, outTracking string,
	sentAt, receivedAt *time.Time,
	outNotes string,
	err error,
) {
	outHub = strings.TrimSpace(hub)
	outName = strings.TrimSpace(name)
	outStatus = normalizeTradeForwarderStatus(status)
	outCarrier = strings.TrimSpace(domesticCarrier)
	outTracking = strings.TrimSpace(domesticTrackingNo)
	outNotes = strings.TrimSpace(notes)

	if utf8.RuneCountInString(outHub) > 64 {
		return "", "", "", "", "", nil, nil, "", fmt.Errorf("发运方式/网点名称不能超过 64 个字符")
	}
	if utf8.RuneCountInString(outName) > 160 {
		return "", "", "", "", "", nil, nil, "", fmt.Errorf("收件方/货代联系人不能超过 160 个字符")
	}
	if utf8.RuneCountInString(outCarrier) > 64 {
		return "", "", "", "", "", nil, nil, "", fmt.Errorf("国内快递公司名称不能超过 64 个字符")
	}
	if utf8.RuneCountInString(outTracking) > 128 {
		return "", "", "", "", "", nil, nil, "", fmt.Errorf("国内快递单号不能超过 128 个字符")
	}
	if domestic {
		if outHub == "" && outStatus != model.TradeForwarderStatusPending {
			outHub = "国内直发"
		}
	} else if outStatus != model.TradeForwarderStatusPending && outHub == "" {
		return "", "", "", "", "", nil, nil, "", fmt.Errorf("标记已发往货代或货代已签收前，请先选择发往哪个货代网点（如上海货代、宁波货代）")
	}

	sentAt, err = parseTradeDate(sentAtRaw)
	if err != nil {
		return "", "", "", "", "", nil, nil, "", fmt.Errorf("发出日期格式无效")
	}
	receivedAt, err = parseTradeDate(receivedAtRaw)
	if err != nil {
		return "", "", "", "", "", nil, nil, "", fmt.Errorf("签收日期格式无效")
	}

	today := time.Now()
	todayDate := time.Date(today.Year(), today.Month(), today.Day(), 0, 0, 0, 0, today.Location())
	if outStatus == model.TradeForwarderStatusSent && sentAt == nil {
		sentAt = &todayDate
	}
	if outStatus == model.TradeForwarderStatusReceived {
		if receivedAt == nil {
			receivedAt = &todayDate
		}
		if sentAt == nil {
			sentAt = receivedAt
		}
	}
	return outHub, outName, outStatus, outCarrier, outTracking, sentAt, receivedAt, outNotes, nil
}

// UpdateOrderDeliveryScope switches an order between international export
// shipping and China domestic direct delivery (which skips international
// shipment / DHL / UPS / FedEx setup).
func (s *TradeService) UpdateOrderDeliveryScope(userID, orderID int64, request *model.UpdateTradeDeliveryScopeRequest) (*model.TradeOrder, error) {
	if request == nil {
		return nil, fmt.Errorf("发货范围参数不能为空")
	}
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !s.canViewTradeOrder(userID, order, access) {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	if order.Stage == model.TradeStageCancelled {
		return nil, fmt.Errorf("已取消的业务单不能修改发货方式")
	}
	if !s.canChangeOrderDeliveryScope(userID, order, access) {
		return nil, fmt.Errorf("只有订单负责人、物流/装箱人员或管理员可以切换国内/国际发货")
	}
	nextScope := model.NormalizeTradeDeliveryScope(strings.TrimSpace(request.DeliveryScope))
	if model.NormalizeTradeDeliveryScope(order.DeliveryScope) == nextScope {
		return s.GetOrder(userID, orderID)
	}
	if err := s.repo.UpdateOrderDeliveryScope(orderID, nextScope); err != nil {
		return nil, err
	}
	note := strings.TrimSpace(request.Note)
	// If an order was already sitting in the international shipment stage when
	// switched to domestic delivery, smoothly move it back to domestic dispatch
	// (or packing if the dispatch stage is turned off) so it is never stranded.
	if nextScope == model.TradeDeliveryScopeDomestic && order.Stage == model.TradeStageShipment {
		modules := s.Modules()
		targetStage := model.TradeStageForwarder
		if !modules.Forwarder {
			targetStage = prevEnabledTradeStage(model.TradeStageShipment, modules)
			if targetStage == "" {
				targetStage = model.TradeStagePacking
			}
		}
		if note == "" {
			note = "切换为国内发货（免国外物流），跳过国际发货环节"
		}
		if err := s.repo.AdvanceOrder(orderID, userID, true, order.Stage, targetStage, note); err != nil {
			return nil, err
		}
	}
	if order.ChannelID != nil {
		label := "国际物流发货"
		if nextScope == model.TradeDeliveryScopeDomestic {
			label = "发国内（免国外物流）"
		}
		msg := fmt.Sprintf("业务单 %s 已切换发货方式为【%s】。", order.OrderNo, label)
		if note != "" {
			msg += " " + note
		}
		_, _ = s.channelSvc.CreateMessage(userID, *order.ChannelID, ChannelMessageInput{
			Content: msg, InternalOnly: true,
		})
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

// UpdateOrderForwarder saves domestic dispatch details:
// - International orders: domestic-to-forwarder dispatch (Shanghai / Ningbo hub) before DHL/UPS/FedEx.
// - Domestic orders: direct China courier / self-pickup dispatch (skips international shipment).
func (s *TradeService) UpdateOrderForwarder(userID, orderID int64, request *model.UpdateTradeForwarderRequest) (*model.TradeOrder, error) {
	if request == nil {
		return nil, fmt.Errorf("发运资料不能为空")
	}
	order, err := s.repo.GetOrder(orderID, userID, true)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !s.canViewTradeOrder(userID, order, access) {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	if order.Stage == model.TradeStageCancelled {
		return nil, fmt.Errorf("已取消的业务单不能修改发运信息")
	}
	currentScope := model.NormalizeTradeDeliveryScope(order.DeliveryScope)
	targetScope := currentScope
	scopeChanged := false
	if strings.TrimSpace(request.DeliveryScope) != "" {
		requestedScope := model.NormalizeTradeDeliveryScope(strings.TrimSpace(request.DeliveryScope))
		if requestedScope != currentScope {
			if !s.canChangeOrderDeliveryScope(userID, order, access) {
				return nil, fmt.Errorf("您没有切换国内/国际发货方式的权限")
			}
			targetScope = requestedScope
			scopeChanged = true
		}
	}
	// Validate forwarder permission and inputs BEFORE persisting any scope change to DB.
	allowed, err := s.canEditOrderForwarder(userID, order, access)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, fmt.Errorf("只有货代发运员、物流员或业务负责人可以维护国内发运信息")
	}
	domestic := targetScope == model.TradeDeliveryScopeDomestic
	hub, name, status, carrier, tracking, sentAt, receivedAt, notes, err := normalizeAndValidateForwarderInput(
		domestic,
		request.ForwarderHub,
		request.ForwarderName,
		request.ForwarderStatus,
		request.DomesticCarrier,
		request.DomesticTrackingNo,
		request.ForwarderSentAt,
		request.ForwarderReceivedAt,
		request.ForwarderNotes,
	)
	if err != nil {
		return nil, err
	}
	if scopeChanged {
		if err := s.repo.UpdateOrderDeliveryScope(orderID, targetScope); err != nil {
			return nil, err
		}
		order.DeliveryScope = targetScope
	}
	if err := s.repo.UpsertOrderForwarder(orderID, hub, name, status, carrier, tracking, sentAt, receivedAt, notes); err != nil {
		return nil, err
	}
	if (request.ActualFreightAmount != nil || (request.ActualFreightConfirmed != nil && *request.ActualFreightConfirmed)) &&
		(access.profile.CanViewProfit || access.positionCodes["forwarder"] || access.positionCodes["logistics"]) {
		freightNotes := ""
		if request.ActualFreightNotes != nil {
			freightNotes = strings.TrimSpace(*request.ActualFreightNotes)
		} else if domestic && carrier != "" {
			freightNotes = "国内快递费 · " + carrier
		}
		amt := 0.0
		if request.ActualFreightAmount != nil {
			amt = nonNegativeTradeValue(*request.ActualFreightAmount)
		}
		if err := s.repo.UpsertOrderActualFreight(orderID, "CNY", amt, 1, freightNotes, true); err != nil {
			return nil, err
		}
		s.bossCache.invalidate()
	}
	// If switching to domestic while sitting in shipment, rescue stage so order is never stranded.
	if domestic && order.Stage == model.TradeStageShipment {
		modules := s.Modules()
		targetStage := model.TradeStageForwarder
		if !modules.Forwarder {
			targetStage = prevEnabledTradeStage(model.TradeStageShipment, modules)
			if targetStage == "" {
				targetStage = model.TradeStagePacking
			}
		}
		if err := s.repo.AdvanceOrder(orderID, userID, true, order.Stage, targetStage, "切换为国内发货（免国外物流）"); err != nil {
			return nil, err
		}
		order.Stage = targetStage
	}
	s.notifyOrderUpdated(orderID)

	if request.AdvanceAfterSave && order.Stage == model.TradeStageForwarder && status != model.TradeForwarderStatusPending {
		next := nextEnabledTradeStageForOrder(order, s.Modules())
		if next != "" {
			advNote := ""
			if domestic {
				domStatusLabel := "国内已发出"
				if status == model.TradeForwarderStatusReceived {
					domStatusLabel = "国内已签收"
				}
				parts := []string{firstNonEmptyTrade(hub, "国内直发"), domStatusLabel}
				if carrier != "" || tracking != "" {
					parts = append(parts, strings.TrimSpace(carrier+" "+tracking))
				}
				advNote = strings.Join(parts, " · ")
			} else {
				parts := []string{fmt.Sprintf("发往%s", hub), status}
				if carrier != "" || tracking != "" {
					parts = append(parts, strings.TrimSpace(carrier+" "+tracking))
				}
				advNote = strings.Join(parts, " · ")
			}
			return s.AdvanceOrder(userID, orderID, &model.AdvanceTradeOrderRequest{
				ToStage: next,
				Note:    advNote,
			})
		}
	}
	return s.GetOrder(userID, orderID)
}

// BatchUpdateOrderForwarder updates domestic dispatch info for multiple checked
// orders at once (supporting both forwarder transit and domestic-direct orders).
func (s *TradeService) BatchUpdateOrderForwarder(userID int64, request *model.BatchUpdateTradeForwarderRequest) (*model.BatchUpdateTradeForwarderResult, error) {
	if request == nil || len(request.OrderIDs) == 0 {
		return nil, fmt.Errorf("请至少勾选一笔订单")
	}
	if len(request.OrderIDs) > 200 {
		return nil, fmt.Errorf("单次最多批量更新 200 笔订单")
	}
	explicitScope := strings.TrimSpace(request.DeliveryScope)
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	result := &model.BatchUpdateTradeForwarderResult{
		Skipped: []string{},
	}
	seen := make(map[int64]bool, len(request.OrderIDs))
	for _, orderID := range request.OrderIDs {
		if orderID <= 0 || seen[orderID] {
			continue
		}
		seen[orderID] = true
		order, getErr := s.repo.GetOrder(orderID, userID, true)
		if getErr != nil || !s.canViewTradeOrder(userID, order, access) {
			result.SkippedCount++
			result.Skipped = append(result.Skipped, fmt.Sprintf("#%d 无权访问", orderID))
			continue
		}
		currentScope := model.NormalizeTradeDeliveryScope(order.DeliveryScope)
		effectiveScope := currentScope
		scopeChanged := false
		if explicitScope != "" {
			nextScope := model.NormalizeTradeDeliveryScope(explicitScope)
			if currentScope != nextScope && s.canChangeOrderDeliveryScope(userID, order, access) {
				effectiveScope = nextScope
				scopeChanged = true
			}
		}
		allowed, permErr := s.canEditOrderForwarder(userID, order, access)
		if permErr != nil || !allowed {
			result.SkippedCount++
			result.Skipped = append(result.Skipped, fmt.Sprintf("%s 当前阶段（%s）不可登记国内发运", order.OrderNo, tradeStageLabelForOrder(order, order.Stage)))
			continue
		}
		effectiveDomestic := effectiveScope == model.TradeDeliveryScopeDomestic
		orderHub, name, status, carrier, tracking, sentAt, receivedAt, notes, valErr := normalizeAndValidateForwarderInput(
			effectiveDomestic,
			request.ForwarderHub,
			request.ForwarderName,
			request.ForwarderStatus,
			request.DomesticCarrier,
			request.DomesticTrackingNo,
			request.ForwarderSentAt,
			request.ForwarderReceivedAt,
			request.ForwarderNotes,
		)
		if valErr != nil {
			result.SkippedCount++
			result.Skipped = append(result.Skipped, fmt.Sprintf("%s %v", order.OrderNo, valErr))
			continue
		}
		if scopeChanged {
			if scopeErr := s.repo.UpdateOrderDeliveryScope(orderID, effectiveScope); scopeErr != nil {
				result.SkippedCount++
				result.Skipped = append(result.Skipped, fmt.Sprintf("%s 切换发货方式失败：%v", order.OrderNo, scopeErr))
				continue
			}
			order.DeliveryScope = effectiveScope
			if effectiveDomestic && order.Stage == model.TradeStageShipment {
				modules := s.Modules()
				targetStage := model.TradeStageForwarder
				if !modules.Forwarder {
					targetStage = prevEnabledTradeStage(model.TradeStageShipment, modules)
					if targetStage == "" {
						targetStage = model.TradeStagePacking
					}
				}
				if advErr := s.repo.AdvanceOrder(orderID, userID, true, order.Stage, targetStage, "批量切换为国内发货（免国外物流），回退国际发货环节"); advErr == nil {
					order.Stage = targetStage
				}
			}
		}
		if saveErr := s.repo.UpsertOrderForwarder(orderID, orderHub, name, status, carrier, tracking, sentAt, receivedAt, notes); saveErr != nil {
			result.SkippedCount++
			result.Skipped = append(result.Skipped, fmt.Sprintf("%s 保存失败：%v", order.OrderNo, saveErr))
			continue
		}
		result.UpdatedCount++
		s.notifyOrderUpdated(orderID)

		if request.AdvanceToShipment && order.Stage == model.TradeStageForwarder && status != model.TradeForwarderStatusPending {
			next := nextEnabledTradeStageForOrder(order, s.Modules())
			if next != "" {
				advNote := fmt.Sprintf("批量登记发往%s（%s）", orderHub, status)
				if order.IsDomestic() {
					advNote = fmt.Sprintf("批量国内直发（%s）", firstNonEmptyTrade(carrier, orderHub))
				}
				if tracking != "" {
					advNote += " · 单号 " + tracking
				}
				if _, advErr := s.AdvanceOrder(userID, orderID, &model.AdvanceTradeOrderRequest{
					ToStage: next,
					Note:    advNote,
				}); advErr == nil {
					result.AdvancedCount++
				}
			}
		}
	}
	return result, nil
}
