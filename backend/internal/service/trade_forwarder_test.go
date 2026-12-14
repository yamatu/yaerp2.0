package service

import (
	"testing"

	"yaerp/internal/model"
)

func TestForwarderStageFlowAndBlockers(t *testing.T) {
	modules := model.DefaultTradeModules()
	if !modules.Forwarder {
		t.Fatal("expected Forwarder module enabled by default")
	}
	if got := nextEnabledTradeStage(model.TradeStagePacking, modules); got != model.TradeStageForwarder {
		t.Fatalf("next(packing) = %q, want forwarder", got)
	}
	if got := nextEnabledTradeStage(model.TradeStageForwarder, modules); got != model.TradeStageShipment {
		t.Fatalf("next(forwarder) = %q, want shipment", got)
	}
	if got := prevEnabledTradeStage(model.TradeStageShipment, modules); got != model.TradeStageForwarder {
		t.Fatalf("prev(shipment) = %q, want forwarder", got)
	}

	// Switching forwarder module off skips straight from packing to shipment.
	modules.Forwarder = false
	if got := nextEnabledTradeStage(model.TradeStagePacking, modules); got != model.TradeStageShipment {
		t.Fatalf("next(packing) with forwarder off = %q, want shipment", got)
	}
	if got := prevEnabledTradeStage(model.TradeStageShipment, modules); got != model.TradeStagePacking {
		t.Fatalf("prev(shipment) with forwarder off = %q, want packing", got)
	}

	// Blockers require both a forwarder hub (e.g. 上海货代/宁波货代) and dispatched/received status.
	order := &model.TradeOrder{
		ID:    10,
		Stage: model.TradeStageForwarder,
		Items: []model.TradeOrderItem{{ID: 1, LineNo: 1, SKU: "SKU-1", Quantity: 1}},
	}
	blockers := tradeOrderAdvanceBlockersWith(order, model.DefaultTradeModules())
	if len(blockers) != 2 {
		t.Fatalf("expected 2 blockers when hub and status missing, got %#v", blockers)
	}

	order.ForwarderHub = "上海货代"
	order.ForwarderStatus = model.TradeForwarderStatusPending
	blockers = tradeOrderAdvanceBlockersWith(order, model.DefaultTradeModules())
	if len(blockers) != 1 {
		t.Fatalf("expected 1 blocker when status is still pending, got %#v", blockers)
	}

	order.ForwarderStatus = model.TradeForwarderStatusSent
	blockers = tradeOrderAdvanceBlockersWith(order, model.DefaultTradeModules())
	if len(blockers) != 0 {
		t.Fatalf("expected 0 blockers once sent to 上海货代, got %#v", blockers)
	}

	order.ForwarderHub = "宁波货代"
	order.ForwarderStatus = model.TradeForwarderStatusReceived
	blockers = tradeOrderAdvanceBlockersWith(order, model.DefaultTradeModules())
	if len(blockers) != 0 {
		t.Fatalf("expected 0 blockers once received at 宁波货代, got %#v", blockers)
	}
}

func TestNormalizeAndValidateForwarderInput(t *testing.T) {
	// Pending status allows empty hub.
	hub, _, status, _, _, sentAt, recvAt, _, err := normalizeAndValidateForwarderInput("", "", "", "", "", "", "", "")
	if err != nil {
		t.Fatalf("unexpected error for pending forwarder: %v", err)
	}
	if hub != "" || status != model.TradeForwarderStatusPending || sentAt != nil || recvAt != nil {
		t.Fatalf("unexpected pending normalization: hub=%q status=%q sent=%v recv=%v", hub, status, sentAt, recvAt)
	}

	// Sent status without hub must fail.
	if _, _, _, _, _, _, _, _, err := normalizeAndValidateForwarderInput("", "", "已发往货代", "顺丰", "SF123", "", "", ""); err == nil {
		t.Fatal("expected error when marking sent without forwarder hub")
	}

	// Sent status with hub auto-fills sentAt when omitted.
	hub, _, status, carrier, tracking, sentAt, recvAt, _, err := normalizeAndValidateForwarderInput(
		" 上海货代 ", "老王货代", "已发往货代", " 顺丰 ", " SF100200 ", "", "", " 两箱 ",
	)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if hub != "上海货代" || status != model.TradeForwarderStatusSent || carrier != "顺丰" || tracking != "SF100200" || sentAt == nil || recvAt != nil {
		t.Fatalf("unexpected sent normalization: hub=%q status=%q carrier=%q tracking=%q sent=%v recv=%v", hub, status, carrier, tracking, sentAt, recvAt)
	}

	// Received status auto-fills both receivedAt and sentAt when omitted.
	_, _, status, _, _, sentAt, recvAt, _, err = normalizeAndValidateForwarderInput(
		"宁波货代", "", "货代已签收", "德邦", "DB999", "", "", "",
	)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if status != model.TradeForwarderStatusReceived || sentAt == nil || recvAt == nil {
		t.Fatalf("expected both sentAt and recvAt populated for received status: sent=%v recv=%v", sentAt, recvAt)
	}
}

func TestOrdoroCancelAppliesToPurchaseStageOrders(t *testing.T) {
	row := &model.TradeOrdoroRow{Status: "cancelled"}
	applyOrdoroExisting(row, model.TradeImportedOrder{
		ID:      112,
		OrderNo: "FT-20261210-000112",
		Stage:   model.TradeStagePurchase,
		Dealt:   true,
	})
	if row.Action != model.TradeOrdoroActionCancel {
		t.Fatalf("expected purchase-stage order cancelled in Ordoro to get TradeOrdoroActionCancel, got %q", row.Action)
	}

	// Completed orders must not be auto-cancelled.
	row2 := &model.TradeOrdoroRow{Status: "cancelled"}
	applyOrdoroExisting(row2, model.TradeImportedOrder{
		ID:      99,
		OrderNo: "FT-20261201-000099",
		Stage:   model.TradeStageCompleted,
		Dealt:   true,
	})
	if row2.Action == model.TradeOrdoroActionCancel {
		t.Fatal("completed order must not receive cancel action")
	}
}
