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
	case model.TradeForwarderStatusSent, "已发出", "在途", "已发货":
		return model.TradeForwarderStatusSent
	case model.TradeForwarderStatusReceived, "已签收", "已到货代", "已入仓":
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
	// Logistics staff (or packing staff right before handoff) may also fill/update
	// forwarder hub & domestic tracking from packing through shipment so in-flight
	// orders are never stuck without Shanghai/Ningbo forwarder records.
	if tradeStageAtOrAfter(order.Stage, model.TradeStagePacking) && order.Stage != model.TradeStageCompleted {
		if access.positionCodes["forwarder"] || access.positionCodes["logistics"] {
			return true, nil
		}
		if order.Stage == model.TradeStagePacking && access.positionCodes["packing"] {
			return true, nil
		}
	}
	return false, nil
}

func normalizeAndValidateForwarderInput(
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
		return "", "", "", "", "", nil, nil, "", fmt.Errorf("货代网点名称不能超过 64 个字符")
	}
	if utf8.RuneCountInString(outName) > 160 {
		return "", "", "", "", "", nil, nil, "", fmt.Errorf("货代公司/联系人不能超过 160 个字符")
	}
	if utf8.RuneCountInString(outCarrier) > 64 {
		return "", "", "", "", "", nil, nil, "", fmt.Errorf("国内快递公司名称不能超过 64 个字符")
	}
	if utf8.RuneCountInString(outTracking) > 128 {
		return "", "", "", "", "", nil, nil, "", fmt.Errorf("国内快递单号不能超过 128 个字符")
	}
	if outStatus != model.TradeForwarderStatusPending && outHub == "" {
		return "", "", "", "", "", nil, nil, "", fmt.Errorf("标记已发往货代或货代已签收前，请先选择发往哪个货代网点（如上海货代、宁波货代）")
	}

	sentAt, err = parseTradeDate(sentAtRaw)
	if err != nil {
		return "", "", "", "", "", nil, nil, "", fmt.Errorf("发往货代日期格式无效")
	}
	receivedAt, err = parseTradeDate(receivedAtRaw)
	if err != nil {
		return "", "", "", "", "", nil, nil, "", fmt.Errorf("货代签收日期格式无效")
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

// UpdateOrderForwarder saves domestic-to-forwarder dispatch details (e.g.
// Shanghai / Ningbo forwarder hub, domestic courier & tracking number, sent /
// received status & dates) before international DHL/FedEx/UPS shipping.
func (s *TradeService) UpdateOrderForwarder(userID, orderID int64, request *model.UpdateTradeForwarderRequest) (*model.TradeOrder, error) {
	if request == nil {
		return nil, fmt.Errorf("货代发运资料不能为空")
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
		return nil, fmt.Errorf("已取消的业务单不能修改发往货代信息")
	}
	allowed, err := s.canEditOrderForwarder(userID, order, access)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, fmt.Errorf("只有货代发运员、物流员或业务负责人可以维护发往货代信息")
	}
	hub, name, status, carrier, tracking, sentAt, receivedAt, notes, err := normalizeAndValidateForwarderInput(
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
	if err := s.repo.UpsertOrderForwarder(orderID, hub, name, status, carrier, tracking, sentAt, receivedAt, notes); err != nil {
		return nil, err
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}

// BatchUpdateOrderForwarder updates domestic forwarder dispatch info for
// multiple checked orders at once (e.g. batch sending 5 orders together to
// 上海货代 or 宁波货代 via the same domestic courier shipment).
func (s *TradeService) BatchUpdateOrderForwarder(userID int64, request *model.BatchUpdateTradeForwarderRequest) (*model.BatchUpdateTradeForwarderResult, error) {
	if request == nil || len(request.OrderIDs) == 0 {
		return nil, fmt.Errorf("请至少勾选一笔订单")
	}
	if len(request.OrderIDs) > 200 {
		return nil, fmt.Errorf("单次最多批量更新 200 笔订单")
	}
	hub, name, status, carrier, tracking, sentAt, receivedAt, notes, err := normalizeAndValidateForwarderInput(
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
		allowed, permErr := s.canEditOrderForwarder(userID, order, access)
		if permErr != nil || !allowed {
			result.SkippedCount++
			result.Skipped = append(result.Skipped, fmt.Sprintf("%s 当前阶段（%s）不可登记发往货代", order.OrderNo, tradeStageLabel(order.Stage)))
			continue
		}
		if saveErr := s.repo.UpsertOrderForwarder(orderID, hub, name, status, carrier, tracking, sentAt, receivedAt, notes); saveErr != nil {
			result.SkippedCount++
			result.Skipped = append(result.Skipped, fmt.Sprintf("%s 保存失败：%v", order.OrderNo, saveErr))
			continue
		}
		result.UpdatedCount++
		s.notifyOrderUpdated(orderID)

		if request.AdvanceToShipment && order.Stage == model.TradeStageForwarder && status != model.TradeForwarderStatusPending {
			next := nextEnabledTradeStage(order.Stage, s.Modules())
			if next != "" {
				advNote := fmt.Sprintf("批量登记发往%s（%s）", hub, status)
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
