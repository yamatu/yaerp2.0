import type { ErpApiResponse } from '@/types/erpPlatform'

/* ============================================================================
 * WMS Constants & Union Types (100% aligned with backend/internal/model/erp_wms.go)
 * ============================================================================ */

export type WmsValuationMethod = 'moving_average' | 'fifo' | 'standard'

export type WmsWarehouseType =
  | 'standard'
  | 'transit'
  | 'rejected'
  | 'overseas'
  | 'subcontractor'

export type WmsStockEntryPurpose =
  | 'material_receipt'
  | 'material_issue'
  | 'material_transfer'
  | 'in_transit_transfer'
  | 'repack'
  | 'mfg_issue'
  | 'mfg_receipt'
  | 'send_to_subcontractor'

export type WmsDocStatus =
  | 'draft'
  | 'pending_approval'
  | 'submitted'
  | 'cancelled'
  | 'amended'

export type WmsReconciliationPurpose = 'opening_stock' | 'stock_reconciliation'

export type WmsLandedCostBasis = 'amount' | 'qty' | 'manual'

export type WmsLandedCostChargeType =
  | 'freight'
  | 'customs'
  | 'insurance'
  | 'handling'
  | 'other'

export interface WmsPageResult<T> {
  list: T[]
  total: number
  page: number
  size: number
}

export type WmsApiResult<T> = Promise<ErpApiResponse<T>>

/* ============================================================================
 * Overview / Summary
 * ============================================================================ */

export interface WmsSummary {
  total_items: number
  active_items: number
  total_warehouses: number
  total_stock_qty: number
  total_stock_value: number
  low_stock_count: number
  expiring_batch_count: number
  pending_transit_count: number
  draft_entries_count: number
  can_view_cost: boolean
  can_view_price: boolean
}

/* ============================================================================
 * Item Groups & Item Master
 * ============================================================================ */

export interface ErpItemGroup {
  id: number
  code: string
  name: string
  parent_id?: number | null
  is_group: boolean
  description: string
  sort_order: number
  item_count?: number
  children?: ErpItemGroup[]
  created_at?: string
  updated_at?: string
}

export interface ErpItemGroupInput {
  code: string
  name: string
  parent_id?: number | null
  is_group: boolean
  description: string
  sort_order: number
}

export interface ErpItemUomConversion {
  uom: string
  factor: number
}

export interface ErpItem {
  id: number
  item_code: string
  item_name: string
  item_name_en: string
  item_group_id?: number | null
  item_group_name?: string
  specification: string
  description: string
  stock_uom: string
  purchase_uom: string
  sales_uom: string
  uom_conversions: ErpItemUomConversion[]
  is_stock_item: boolean
  is_sales_item: boolean
  is_purchase_item: boolean
  is_bundle: boolean
  is_subcontracted: boolean
  default_drop_ship: boolean
  valuation_method: WmsValuationMethod | string
  standard_cost: number
  valuation_rate: number
  default_sell_price: number
  currency: string
  safety_stock: number
  reorder_level: number
  reorder_qty: number
  lead_time_days: number
  min_order_qty: number
  has_batch_no: boolean
  has_expiry_date: boolean
  has_serial_no: boolean
  warranty_days: number
  weight_kg: number
  hs_code: string
  barcode: string
  default_warehouse_id?: number | null
  default_warehouse_name?: string
  default_supplier_id?: number | null
  default_supplier_name?: string
  image_url: string
  status: string
  notes: string
  custom_fields: Record<string, unknown>
  total_actual_qty?: number
  total_projected_qty?: number
  total_stock_value?: number
  cost_redacted?: boolean
  price_redacted?: boolean
  created_by?: number | null
  created_at?: string
  updated_at?: string
}

export interface ErpItemInput {
  item_code?: string
  item_name: string
  item_name_en?: string
  item_group_id?: number | null
  specification?: string
  description?: string
  stock_uom?: string
  purchase_uom?: string
  sales_uom?: string
  uom_conversions?: ErpItemUomConversion[]
  is_stock_item?: boolean
  is_sales_item?: boolean
  is_purchase_item?: boolean
  is_bundle?: boolean
  is_subcontracted?: boolean
  default_drop_ship?: boolean
  valuation_method?: WmsValuationMethod | string
  standard_cost?: number
  valuation_rate?: number
  default_sell_price?: number
  currency?: string
  safety_stock?: number
  reorder_level?: number
  reorder_qty?: number
  lead_time_days?: number
  min_order_qty?: number
  has_batch_no?: boolean
  has_expiry_date?: boolean
  has_serial_no?: boolean
  warranty_days?: number
  weight_kg?: number
  hs_code?: string
  barcode?: string
  default_warehouse_id?: number | null
  default_supplier_id?: number | null
  image_url?: string
  status?: string
  notes?: string
  custom_fields?: Record<string, unknown>
}

export interface ErpItemPartyCode {
  id: number
  item_id: number
  party_type: 'customer' | 'supplier'
  party_id: number
  party_name: string
  party_sku: string
  party_item_name: string
  notes: string
  created_at?: string
  updated_at?: string
}

export interface ErpItemPartyCodeInput {
  party_type: 'customer' | 'supplier'
  party_id?: number
  party_name?: string
  party_sku: string
  party_item_name?: string
  notes?: string
}

export interface ErpItemDetail {
  item: ErpItem
  bins: ErpStockBin[]
  party_codes: ErpItemPartyCode[]
  bundle?: ErpProductBundle | null
  prices: ErpItemPrice[]
}

export interface WmsSyncFromTradeRequest {
  limit?: number
  link_order_items?: boolean
  default_warehouse_id?: number | null
  default_item_group_id?: number | null
}

export interface WmsSyncFromTradeResult {
  created_count: number
  skipped_count: number
  linked_order_items: number
  items: ErpItem[]
}

/* ============================================================================
 * Product Bundles
 * ============================================================================ */

export interface ErpProductBundleItem {
  id: number
  bundle_id: number
  child_item_id: number
  child_item_code?: string
  child_item_name?: string
  qty: number
  uom: string
  sort_order: number
}

export interface ErpProductBundle {
  id: number
  parent_item_id: number
  parent_item_code?: string
  parent_item_name?: string
  bundle_name: string
  description: string
  is_active: boolean
  items: ErpProductBundleItem[]
  created_by?: number | null
  created_at?: string
  updated_at?: string
}

export interface ErpProductBundleItemInput {
  child_item_id: number
  qty: number
  uom?: string
  sort_order?: number
}

export interface ErpProductBundleInput {
  parent_item_id: number
  bundle_name?: string
  description?: string
  is_active?: boolean
  items: ErpProductBundleItemInput[]
}

/* ============================================================================
 * Price Lists & Item Prices
 * ============================================================================ */

export interface ErpPriceList {
  id: number
  name: string
  currency: string
  is_selling: boolean
  is_buying: boolean
  is_default: boolean
  enabled: boolean
  notes: string
  created_by?: number | null
  created_at?: string
  updated_at?: string
}

export interface ErpPriceListInput {
  name: string
  currency?: string
  is_selling: boolean
  is_buying: boolean
  is_default?: boolean
  enabled?: boolean
  notes?: string
}

export interface ErpItemPrice {
  id: number
  price_list_id: number
  price_list_name?: string
  is_selling?: boolean
  is_buying?: boolean
  item_id: number
  item_code?: string
  item_name?: string
  uom: string
  min_qty: number
  price_list_rate: number
  currency: string
  party_type: string
  party_id?: number | null
  valid_from?: string | null
  valid_upto?: string | null
  notes: string
  created_by?: number | null
  created_at?: string
  updated_at?: string
}

export interface ErpItemPriceInput {
  price_list_id: number
  item_id: number
  uom?: string
  min_qty?: number
  price_list_rate: number
  currency?: string
  party_type?: string
  party_id?: number | null
  valid_from?: string | null
  valid_upto?: string | null
  notes?: string
}

/* ============================================================================
 * Warehouses (Tree)
 * ============================================================================ */

export interface ErpWarehouse {
  id: number
  code: string
  name: string
  parent_id?: number | null
  is_group: boolean
  warehouse_type: WmsWarehouseType | string
  is_rejected_warehouse: boolean
  default_transit_warehouse_id?: number | null
  supplier_id?: number | null
  branch_id?: number | null
  address: string
  contact_name: string
  phone: string
  manager_user_id?: number | null
  manager_name?: string
  is_active: boolean
  notes: string
  total_sku_count?: number
  total_actual_qty?: number
  total_stock_value?: number
  children?: ErpWarehouse[]
  created_at?: string
  updated_at?: string
}

export interface ErpWarehouseInput {
  code: string
  name: string
  parent_id?: number | null
  is_group: boolean
  warehouse_type: WmsWarehouseType | string
  is_rejected_warehouse: boolean
  default_transit_warehouse_id?: number | null
  supplier_id?: number | null
  branch_id?: number | null
  address?: string
  contact_name?: string
  phone?: string
  manager_user_id?: number | null
  is_active?: boolean
  notes?: string
}

/* ============================================================================
 * Stock Bins, Reorder Alerts & Append-Only Stock Ledger
 * ============================================================================ */

export interface FifoQueueEntry {
  qty: number
  rate: number
}

export interface ErpStockBin {
  id: number
  item_id: number
  item_code?: string
  item_name?: string
  specification?: string
  stock_uom?: string
  reorder_level?: number
  safety_stock?: number
  warehouse_id: number
  warehouse_code?: string
  warehouse_name?: string
  warehouse_type?: string
  actual_qty: number
  ordered_qty: number
  indented_qty: number
  planned_qty: number
  reserved_qty: number
  reserved_for_production: number
  reserved_for_subcontract: number
  reserved_for_production_plan: number
  reserved_stock: number
  free_qty: number
  projected_qty: number
  valuation_rate: number
  stock_value: number
  fifo_queue?: FifoQueueEntry[]
  cost_redacted?: boolean
  updated_at?: string
}

export interface WmsReorderAlert {
  item_id: number
  item_code: string
  item_name: string
  stock_uom: string
  warehouse_id: number
  warehouse_name: string
  actual_qty: number
  projected_qty: number
  safety_stock: number
  reorder_level: number
  reorder_qty: number
  suggested_qty: number
  default_supplier_id?: number | null
  default_supplier_name?: string
  valuation_rate: number
  estimated_cost_cny: number
  severity: 'critical' | 'warning' | string
  cost_redacted?: boolean
}

export interface ErpStockLedgerEntry {
  id: number
  posting_at: string
  voucher_type: string
  voucher_id: number
  voucher_no: string
  voucher_item_id?: number | null
  item_id: number
  item_code?: string
  item_name?: string
  stock_uom?: string
  warehouse_id: number
  warehouse_name?: string
  batch_id?: number | null
  batch_no: string
  serial_no: string
  qty_delta: number
  qty_after: number
  incoming_rate: number
  outgoing_rate: number
  valuation_rate: number
  stock_value: number
  stock_value_diff: number
  fifo_queue?: FifoQueueEntry[]
  is_cancelled: boolean
  is_reversal: boolean
  reversed_ledger_id?: number | null
  project_id?: number | null
  cost_center_id?: number | null
  notes: string
  cost_redacted?: boolean
  created_by?: number | null
  created_by_name?: string
  created_at: string
}

/* ============================================================================
 * Batches & Serials
 * ============================================================================ */

export interface ErpStockBatch {
  id: number
  batch_no: string
  item_id: number
  item_code?: string
  item_name?: string
  supplier_id?: number | null
  supplier_name?: string
  mfg_date?: string | null
  expiry_date?: string | null
  batch_qty: number
  status: string
  days_to_expiry?: number | null
  notes: string
  created_by?: number | null
  created_at?: string
  updated_at?: string
}

export interface ErpStockBatchInput {
  batch_no: string
  item_id: number
  supplier_id?: number | null
  mfg_date?: string | null
  expiry_date?: string | null
  batch_qty?: number
  status?: string
  notes?: string
}

export interface ErpStockSerial {
  id: number
  serial_no: string
  item_id: number
  item_code?: string
  item_name?: string
  warehouse_id?: number | null
  warehouse_name?: string
  batch_id?: number | null
  batch_no?: string
  status: string
  customer_id?: number | null
  customer_name?: string
  supplier_id?: number | null
  supplier_name?: string
  warranty_expiry_date?: string | null
  purchase_cost_cny: number
  last_voucher_type: string
  last_voucher_id?: number | null
  notes: string
  cost_redacted?: boolean
  created_by?: number | null
  created_at?: string
  updated_at?: string
}

export interface ErpStockSerialInput {
  serial_no: string
  item_id: number
  warehouse_id?: number | null
  batch_id?: number | null
  status?: string
  customer_id?: number | null
  supplier_id?: number | null
  warranty_expiry_date?: string | null
  purchase_cost_cny?: number
  notes?: string
}

/* ============================================================================
 * Stock Entries (Unified Material Receipt / Issue / Transfer / In-Transit / Repack)
 * ============================================================================ */

export interface ErpStockEntryItem {
  id: number
  entry_id: number
  line_no: number
  item_id: number
  item_code?: string
  item_name?: string
  from_warehouse_id?: number | null
  from_warehouse_name?: string
  to_warehouse_id?: number | null
  to_warehouse_name?: string
  qty: number
  uom: string
  conversion_factor: number
  stock_qty: number
  basic_rate: number
  additional_cost: number
  valuation_rate: number
  amount: number
  batch_no: string
  serial_nos: string[]
  is_finished_item: boolean
  remarks: string
}

export interface ErpStockEntry {
  id: number
  entry_no: string
  purpose: WmsStockEntryPurpose | string
  doc_status: WmsDocStatus | string
  from_warehouse_id?: number | null
  from_warehouse_name?: string
  to_warehouse_id?: number | null
  to_warehouse_name?: string
  add_to_transit: boolean
  outgoing_entry_id?: number | null
  transit_completed: boolean
  posting_at: string
  total_incoming_value: number
  total_outgoing_value: number
  additional_cost: number
  source_doc_type: string
  source_doc_id?: number | null
  project_id?: number | null
  cost_center_id?: number | null
  amended_from_id?: number | null
  remarks: string
  custom_fields: Record<string, unknown>
  items: ErpStockEntryItem[]
  cost_redacted?: boolean
  created_by?: number | null
  submitted_by?: number | null
  submitted_at?: string | null
  cancelled_by?: number | null
  cancelled_at?: string | null
  created_at?: string
  updated_at?: string
}

export interface ErpStockEntryItemInput {
  item_id: number
  from_warehouse_id?: number | null
  to_warehouse_id?: number | null
  qty: number
  uom?: string
  conversion_factor?: number
  basic_rate?: number
  additional_cost?: number
  batch_no?: string
  serial_nos?: string[]
  is_finished_item?: boolean
  remarks?: string
}

export interface ErpStockEntryInput {
  purpose: WmsStockEntryPurpose | string
  from_warehouse_id?: number | null
  to_warehouse_id?: number | null
  add_to_transit?: boolean
  outgoing_entry_id?: number | null
  posting_at?: string | null
  additional_cost?: number
  source_doc_type?: string
  source_doc_id?: number | null
  project_id?: number | null
  cost_center_id?: number | null
  remarks?: string
  custom_fields?: Record<string, unknown>
  items: ErpStockEntryItemInput[]
}

export interface CompleteTransitTransferInput {
  to_warehouse_id: number
  remarks?: string
}

/* ============================================================================
 * Stock Reconciliations
 * ============================================================================ */

export interface ErpStockReconciliationItem {
  id: number
  reconciliation_id: number
  line_no: number
  item_id: number
  item_code?: string
  item_name?: string
  warehouse_id: number
  warehouse_name?: string
  current_qty: number
  counted_qty: number
  qty_diff: number
  current_valuation_rate: number
  valuation_rate: number
  value_diff: number
  batch_no: string
  remarks: string
}

export interface ErpStockReconciliation {
  id: number
  reco_no: string
  purpose: WmsReconciliationPurpose | string
  warehouse_id?: number | null
  warehouse_name?: string
  doc_status: WmsDocStatus | string
  posting_at: string
  total_qty_diff: number
  total_value_diff: number
  remarks: string
  items: ErpStockReconciliationItem[]
  cost_redacted?: boolean
  created_by?: number | null
  submitted_by?: number | null
  submitted_at?: string | null
  created_at?: string
  updated_at?: string
}

export interface ErpStockReconciliationItemInput {
  item_id: number
  warehouse_id?: number
  counted_qty: number
  valuation_rate?: number
  batch_no?: string
  remarks?: string
}

export interface ErpStockReconciliationInput {
  purpose: WmsReconciliationPurpose | string
  warehouse_id?: number | null
  posting_at?: string | null
  remarks?: string
  items: ErpStockReconciliationItemInput[]
}

/* ============================================================================
 * Purchase Receipts (Accepted + Rejected Split Warehouses)
 * ============================================================================ */

export interface ErpPurchaseReceiptItem {
  id: number
  receipt_id: number
  line_no: number
  item_id: number
  item_code?: string
  item_name?: string
  uom: string
  received_qty: number
  accepted_qty: number
  rejected_qty: number
  accepted_warehouse_id?: number | null
  accepted_warehouse_name?: string
  rejected_warehouse_id?: number | null
  rejected_warehouse_name?: string
  unit_price: number
  unit_cost_cny: number
  landed_cost_cny: number
  amount: number
  amount_cny: number
  batch_no: string
  serial_nos: string[]
  quality_inspection_id?: number | null
  purchase_order_item_id?: number | null
  trade_order_item_id?: number | null
  remarks: string
}

export interface ErpPurchaseReceipt {
  id: number
  receipt_no: string
  supplier_id?: number | null
  supplier_name: string
  purchase_order_id?: number | null
  trade_order_id?: number | null
  is_return: boolean
  return_against_id?: number | null
  doc_status: WmsDocStatus | string
  posting_at: string
  accepted_warehouse_id?: number | null
  accepted_warehouse_name?: string
  rejected_warehouse_id?: number | null
  rejected_warehouse_name?: string
  currency: string
  exchange_rate_cny: number
  total_qty: number
  total_rejected_qty: number
  total_amount: number
  total_amount_cny: number
  landed_cost_total_cny: number
  remarks: string
  custom_fields: Record<string, unknown>
  items: ErpPurchaseReceiptItem[]
  cost_redacted?: boolean
  created_by?: number | null
  submitted_by?: number | null
  submitted_at?: string | null
  cancelled_by?: number | null
  cancelled_at?: string | null
  created_at?: string
  updated_at?: string
}

export interface ErpPurchaseReceiptItemInput {
  item_id: number
  uom?: string
  received_qty?: number
  accepted_qty: number
  rejected_qty: number
  accepted_warehouse_id?: number | null
  rejected_warehouse_id?: number | null
  unit_price?: number
  batch_no?: string
  serial_nos?: string[]
  quality_inspection_id?: number | null
  purchase_order_item_id?: number | null
  trade_order_item_id?: number | null
  remarks?: string
}

export interface ErpPurchaseReceiptInput {
  supplier_id?: number | null
  supplier_name?: string
  purchase_order_id?: number | null
  trade_order_id?: number | null
  is_return?: boolean
  return_against_id?: number | null
  posting_at?: string | null
  accepted_warehouse_id?: number | null
  rejected_warehouse_id?: number | null
  currency?: string
  exchange_rate_cny?: number
  remarks?: string
  custom_fields?: Record<string, unknown>
  items: ErpPurchaseReceiptItemInput[]
}

/* ============================================================================
 * Delivery Notes (Sales Dispatch / Returns / Print Without Amount)
 * ============================================================================ */

export interface ErpDeliveryNoteItem {
  id: number
  delivery_note_id: number
  line_no: number
  item_id: number
  item_code?: string
  item_name?: string
  warehouse_id?: number | null
  warehouse_name?: string
  uom: string
  qty: number
  unit_price: number
  amount: number
  cost_rate_cny: number
  cost_amount_cny: number
  batch_no: string
  serial_nos: string[]
  trade_order_item_id?: number | null
  remarks: string
}

export interface ErpDeliveryNote {
  id: number
  dn_no: string
  customer_id?: number | null
  customer_name: string
  trade_order_id?: number | null
  is_return: boolean
  return_against_id?: number | null
  doc_status: WmsDocStatus | string
  posting_at: string
  source_warehouse_id?: number | null
  source_warehouse_name?: string
  currency: string
  exchange_rate_cny: number
  total_qty: number
  total_amount: number
  total_cost_cny: number
  carrier: string
  tracking_no: string
  shipping_address: string
  print_without_amount: boolean
  remarks: string
  custom_fields: Record<string, unknown>
  items: ErpDeliveryNoteItem[]
  cost_redacted?: boolean
  price_redacted?: boolean
  created_by?: number | null
  submitted_by?: number | null
  submitted_at?: string | null
  cancelled_by?: number | null
  cancelled_at?: string | null
  created_at?: string
  updated_at?: string
}

export interface ErpDeliveryNoteItemInput {
  item_id: number
  warehouse_id?: number | null
  uom?: string
  qty: number
  unit_price?: number
  batch_no?: string
  serial_nos?: string[]
  trade_order_item_id?: number | null
  remarks?: string
}

export interface ErpDeliveryNoteInput {
  customer_id?: number | null
  customer_name?: string
  trade_order_id?: number | null
  is_return?: boolean
  return_against_id?: number | null
  posting_at?: string | null
  source_warehouse_id?: number | null
  currency?: string
  exchange_rate_cny?: number
  carrier?: string
  tracking_no?: string
  shipping_address?: string
  print_without_amount?: boolean
  remarks?: string
  custom_fields?: Record<string, unknown>
  items: ErpDeliveryNoteItemInput[]
}

/* ============================================================================
 * Stock Reservations & Pick Lists
 * ============================================================================ */

export interface ErpStockReservation {
  id: number
  item_id: number
  item_code?: string
  item_name?: string
  warehouse_id: number
  warehouse_name?: string
  voucher_type: string
  voucher_id: number
  voucher_item_id?: number | null
  reserved_qty: number
  delivered_qty: number
  status: string
  notes: string
  created_by?: number | null
  created_at?: string
  updated_at?: string
}

export interface ErpStockReservationInput {
  item_id: number
  warehouse_id: number
  voucher_type: string
  voucher_id: number
  voucher_item_id?: number | null
  reserved_qty: number
  notes?: string
}

export interface ErpPickListItem {
  id: number
  pick_list_id: number
  line_no: number
  item_id: number
  item_code?: string
  item_name?: string
  warehouse_id: number
  warehouse_name?: string
  uom: string
  required_qty: number
  picked_qty: number
  batch_no: string
  serial_nos: string[]
  trade_order_item_id?: number | null
  remarks: string
}

export interface ErpPickList {
  id: number
  pick_no: string
  purpose: string
  customer_id?: number | null
  customer_name?: string
  trade_order_id?: number | null
  source_doc_type: string
  source_doc_id?: number | null
  doc_status: WmsDocStatus | string
  assigned_to?: number | null
  assigned_name?: string
  remarks: string
  items: ErpPickListItem[]
  created_by?: number | null
  completed_at?: string | null
  created_at?: string
  updated_at?: string
}

export interface ErpPickListItemInput {
  item_id: number
  warehouse_id: number
  uom?: string
  required_qty: number
  picked_qty?: number
  batch_no?: string
  serial_nos?: string[]
  trade_order_item_id?: number | null
  remarks?: string
}

export interface ErpPickListInput {
  purpose?: string
  customer_id?: number | null
  trade_order_id?: number | null
  source_doc_type?: string
  source_doc_id?: number | null
  assigned_to?: number | null
  remarks?: string
  items: ErpPickListItemInput[]
}

/* ============================================================================
 * Landed Cost Vouchers
 * ============================================================================ */

export interface ErpLandedCostItem {
  id: number
  lcv_id: number
  purchase_receipt_id: number
  purchase_receipt_no?: string
  purchase_receipt_item_id: number
  item_id: number
  item_code?: string
  item_name?: string
  warehouse_id: number
  warehouse_name?: string
  qty: number
  base_amount_cny: number
  applicable_charges_cny: number
  new_valuation_rate: number
}

export interface ErpLandedCostCharge {
  id: number
  lcv_id: number
  charge_type: WmsLandedCostChargeType | string
  description: string
  currency: string
  exchange_rate_cny: number
  amount: number
  amount_cny: number
}

export interface ErpLandedCostVoucher {
  id: number
  lcv_no: string
  doc_status: WmsDocStatus | string
  posting_at: string
  distribute_charges_based_on: WmsLandedCostBasis | string
  total_charges_cny: number
  remarks: string
  items: ErpLandedCostItem[]
  charges: ErpLandedCostCharge[]
  cost_redacted?: boolean
  created_by?: number | null
  submitted_by?: number | null
  submitted_at?: string | null
  created_at?: string
  updated_at?: string
}

export interface ErpLandedCostItemInput {
  purchase_receipt_id: number
  purchase_receipt_item_id: number
  item_id?: number
  warehouse_id?: number
  qty?: number
  base_amount_cny?: number
  applicable_charges_cny?: number
}

export interface ErpLandedCostChargeInput {
  charge_type: WmsLandedCostChargeType | string
  description?: string
  currency?: string
  exchange_rate_cny?: number
  amount: number
}

export interface ErpLandedCostVoucherInput {
  posting_at?: string | null
  distribute_charges_based_on: WmsLandedCostBasis | string
  remarks?: string
  items: ErpLandedCostItemInput[]
  charges: ErpLandedCostChargeInput[]
}

/* ============================================================================
 * Lightweight Reference Party Option (Customers / Suppliers from /trade/*)
 * ============================================================================ */

export interface WmsPartyOption {
  id: number
  name: string
  code?: string
  contact?: string
}
