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
	hub, _, status, _, _, sentAt, recvAt, _, err := normalizeAndValidateForwarderInput(false, "", "", "", "", "", "", "", "")
	if err != nil {
		t.Fatalf("unexpected error for pending forwarder: %v", err)
	}
	if hub != "" || status != model.TradeForwarderStatusPending || sentAt != nil || recvAt != nil {
		t.Fatalf("unexpected pending normalization: hub=%q status=%q sent=%v recv=%v", hub, status, sentAt, recvAt)
	}

	// International sent status without hub must fail.
	if _, _, _, _, _, _, _, _, err := normalizeAndValidateForwarderInput(false, "", "", "已发往货代", "顺丰", "SF123", "", "", ""); err == nil {
		t.Fatal("expected error when marking international sent without forwarder hub")
	}

	// Domestic sent status without hub auto-defaults to 国内直发.
	domHub, _, domStatus, domCarrier, domTracking, domSentAt, _, _, err := normalizeAndValidateForwarderInput(true, "", "客户张三", "已发出", "顺丰", "SF888", "", "", "国内快递")
	if err != nil {
		t.Fatalf("unexpected error for domestic delivery without hub: %v", err)
	}
	if domHub != "国内直发" || domStatus != model.TradeForwarderStatusSent || domCarrier != "顺丰" || domTracking != "SF888" || domSentAt == nil {
		t.Fatalf("unexpected domestic normalization: hub=%q status=%q carrier=%q tracking=%q sent=%v", domHub, domStatus, domCarrier, domTracking, domSentAt)
	}

	// Sent status with hub auto-fills sentAt when omitted.
	hub, _, status, carrier, tracking, sentAt, recvAt, _, err := normalizeAndValidateForwarderInput(
		false, " 上海货代 ", "老王货代", "已发往货代", " 顺丰 ", " SF100200 ", "", "", " 两箱 ",
	)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if hub != "上海货代" || status != model.TradeForwarderStatusSent || carrier != "顺丰" || tracking != "SF100200" || sentAt == nil || recvAt != nil {
		t.Fatalf("unexpected sent normalization: hub=%q status=%q carrier=%q tracking=%q sent=%v recv=%v", hub, status, carrier, tracking, sentAt, recvAt)
	}

	// Received status auto-fills both receivedAt and sentAt when omitted.
	_, _, status, _, _, sentAt, recvAt, _, err = normalizeAndValidateForwarderInput(
		false, "宁波货代", "", "货代已签收", "德邦", "DB999", "", "", "",
	)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if status != model.TradeForwarderStatusReceived || sentAt == nil || recvAt == nil {
		t.Fatalf("expected both sentAt and recvAt populated for received status: sent=%v recv=%v", sentAt, recvAt)
	}
}

func TestDomesticDeliverySkipsInternationalShipment(t *testing.T) {
	modules := model.DefaultTradeModules()
	domOrder := &model.TradeOrder{
		ID:            20,
		DeliveryScope: model.TradeDeliveryScopeDomestic,
		Stage:         model.TradeStagePacking,
		Items:         []model.TradeOrderItem{{ID: 1, LineNo: 1, SKU: "SKU-DOM", Quantity: 1}},
	}
	if got := nextEnabledTradeStageForOrder(domOrder, modules); got != model.TradeStageForwarder {
		t.Fatalf("domestic next(packing) = %q, want forwarder", got)
	}
	domOrder.Stage = model.TradeStageForwarder
	if got := nextEnabledTradeStageForOrder(domOrder, modules); got != model.TradeStageCompleted {
		t.Fatalf("domestic next(forwarder) = %q, want completed (skipping shipment)", got)
	}
	domOrder.Stage = model.TradeStageCompleted
	if got := prevEnabledTradeStageForOrder(domOrder, modules); got != model.TradeStageForwarder {
		t.Fatalf("domestic prev(completed) = %q, want forwarder (skipping shipment)", got)
	}

	// Domestic order with forwarder stage switched off goes straight from packing -> completed.
	modulesNoForwarder := modules
	modulesNoForwarder.Forwarder = false
	domOrder.Stage = model.TradeStagePacking
	if got := nextEnabledTradeStageForOrder(domOrder, modulesNoForwarder); got != model.TradeStageCompleted {
		t.Fatalf("domestic next(packing) with forwarder off = %q, want completed", got)
	}

	// Domestic blockers at forwarder stage require only dispatched/received status, never Shanghai/Ningbo hub.
	domOrder.Stage = model.TradeStageForwarder
	domOrder.ForwarderHub = ""
	domOrder.ForwarderStatus = model.TradeForwarderStatusPending
	blockers := tradeOrderAdvanceBlockersWith(domOrder, tradeModulesForOrder(domOrder, modules))
	if len(blockers) != 1 {
		t.Fatalf("expected 1 domestic blocker when pending, got %#v", blockers)
	}
	domOrder.ForwarderStatus = model.TradeForwarderStatusSent
	blockers = tradeOrderAdvanceBlockersWith(domOrder, tradeModulesForOrder(domOrder, modules))
	if len(blockers) != 0 {
		t.Fatalf("expected 0 domestic blockers once sent without hub, got %#v", blockers)
	}

	// Domestic profit summary deducts recorded domestic courier freight (CNY) even without international parcels.
	domOrder.Currency = "CNY"
	domOrder.QuoteExchangeRateCNY = 1
	domOrder.FreightMode = "customer_forwarder"
	domOrder.ActualFreightCurrency = "CNY"
	domOrder.ActualFreightAmount = 35
	domOrder.ActualFreightToCNYRate = 1
	domOrder.Items = []model.TradeOrderItem{{
		ID: 1, LineNo: 1, SKU: "SKU-DOM", Quantity: 1, QuotedPrice: 1000, PurchaseCurrency: "CNY", PurchasePrice: 700,
	}}
	summary := buildTradeProfitSummary(domOrder, domOrder.Items)
	if summary.FreightCostCNY != 35 || summary.ProfitAmountCNY != 265 {
		t.Fatalf("expected domestic profit 1000-700-35=265, got freight=%.2f profit=%.2f", summary.FreightCostCNY, summary.ProfitAmountCNY)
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
