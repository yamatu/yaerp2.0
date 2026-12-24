import type { PageData, TradeCustomer } from '@/types'
import type { ErpApiResponse, ErpDocStatus } from '@/types/erpPlatform'

export type { ErpApiResponse, PageData }

/* ============================================================================
 * CRM: Sales Stages
 * ========================================================================== */

export interface ErpCrmSalesStage {
  id: number
  code: string
  name: string
  default_probability: number
  sort_order: number
  color: string
  is_closed_won: boolean
  is_closed_lost: boolean
  enabled: boolean
  created_at: string
  updated_at: string
}

export interface ErpCrmSalesStageInput {
  code: string
  name: string
  default_probability: number
  sort_order?: number
  color?: string
  is_closed_won?: boolean
  is_closed_lost?: boolean
  enabled?: boolean
}

/* ============================================================================
 * CRM: Leads & Public Lead Pool (销售线索与公海池)
 * ========================================================================== */

export type ErpCrmLeadStatus =
  | 'new'
  | 'contacted'
  | 'replied'
  | 'qualified'
  | 'opportunity'
  | 'converted'
  | 'unqualified'
  | 'do_not_contact'

export type ErpCrmQualificationStatus = 'unqualified' | 'in_process' | 'qualified'

export interface ErpCrmLead {
  id: number
  lead_no: string
  lead_name: string
  company_name: string
  contact_name: string
  email: string
  phone: string
  whatsapp: string
  website: string
  country: string
  region: string
  territory_id?: number | null
  territory_name?: string
  source: string
  utm_source: string
  utm_medium: string
  utm_campaign: string
  status: ErpCrmLeadStatus
  qualification_status: ErpCrmQualificationStatus
  is_pool: boolean
  owner_id?: number | null
  owner_name?: string
  claimed_at?: string | null
  first_response_at?: string | null
  first_response_seconds?: number | null
  next_followup_at?: string | null
  last_followup_at?: string | null
  converted_customer_id?: number | null
  converted_customer_code?: string
  converted_opportunity_id?: number | null
  converted_at?: string | null
  estimated_value: number
  currency: string
  tags: string[]
  notes: string
  custom_fields: Record<string, unknown>
  created_by?: number | null
  created_at: string
  updated_at: string
  activities?: ErpCrmActivity[]
}

export interface ErpCrmLeadInput {
  lead_name: string
  company_name?: string
  contact_name?: string
  email?: string
  phone?: string
  whatsapp?: string
  website?: string
  country?: string
  region?: string
  territory_id?: number | null
  source?: string
  utm_source?: string
  utm_medium?: string
  utm_campaign?: string
  status?: ErpCrmLeadStatus
  qualification_status?: ErpCrmQualificationStatus
  is_pool?: boolean
  owner_id?: number | null
  next_followup_at?: string | null
  estimated_value?: number
  currency?: string
  tags?: string[]
  notes?: string
  custom_fields?: Record<string, unknown>
}

export interface ErpCrmLeadReleaseRequest {
  reason?: string
}

export interface ErpCrmLeadConvertRequest {
  existing_customer_id?: number | null
  customer_level?: string
  create_opportunity: boolean
  opportunity_title?: string
  stage_id?: number | null
  expected_amount?: number | null
  currency?: string
  exchange_rate_cny?: number
  expected_close_date?: string
  items?: ErpCrmOpportunityItemIn[]
  notes?: string
}

export interface ErpCrmLeadConvertResult {
  lead: ErpCrmLead
  customer: TradeCustomer
  opportunity?: ErpCrmOpportunity | null
}

/* ============================================================================
 * CRM: Opportunities & Opportunity Items (商机管道)
 * ========================================================================== */

export type ErpCrmOpportunityStatus = 'open' | 'won' | 'lost' | 'on_hold'

export interface ErpCrmOpportunityItem {
  id: number
  opportunity_id: number
  line_no: number
  item_id?: number | null
  sku: string
  product_name: string
  specification: string
  qty: number
  unit: string
  expected_price: number
  amount: number
  notes: string
  created_at?: string
}

export interface ErpCrmOpportunityItemIn {
  item_id?: number | null
  sku?: string
  product_name: string
  specification?: string
  qty: number
  unit?: string
  expected_price: number
  notes?: string
}

export interface ErpCrmOpportunity {
  id: number
  opp_no: string
  title: string
  lead_id?: number | null
  lead_no?: string
  customer_id?: number | null
  customer_code?: string
  customer_name?: string
  customer_company?: string
  stage_id: number
  stage_code?: string
  stage_name?: string
  stage_color?: string
  is_closed_won: boolean
  is_closed_lost: boolean
  status: ErpCrmOpportunityStatus
  probability: number
  currency: string
  expected_amount: number
  exchange_rate_cny: number
  expected_amount_cny: number
  weighted_amount_cny: number
  expected_close_date?: string
  owner_id: number
  owner_name?: string
  source: string
  competitor_names: string
  lost_reason: string
  lost_detail: string
  lost_at?: string | null
  won_at?: string | null
  first_response_at?: string | null
  first_response_seconds?: number | null
  converted_order_id?: number | null
  converted_order_no?: string
  next_followup_at?: string | null
  last_followup_at?: string | null
  notes: string
  custom_fields: Record<string, unknown>
  created_by?: number | null
  created_at: string
  updated_at: string
  items?: ErpCrmOpportunityItem[]
  activities?: ErpCrmActivity[]
}

export interface ErpCrmOpportunityInput {
  title: string
  lead_id?: number | null
  customer_id?: number | null
  stage_id?: number
  probability?: number | null
  currency?: string
  expected_amount?: number
  exchange_rate_cny?: number
  expected_close_date?: string
  owner_id?: number | null
  source?: string
  competitor_names?: string
  lost_reason?: string
  lost_detail?: string
  next_followup_at?: string | null
  notes?: string
  custom_fields?: Record<string, unknown>
  items?: ErpCrmOpportunityItemIn[]
}

export interface ErpCrmOpportunityStageTransition {
  stage_id: number
  probability?: number | null
  lost_reason?: string
  lost_detail?: string
  competitor_names?: string
  note?: string
}

export interface ErpCrmOpportunityConvertOrderRequest {
  customer_id?: number | null
  title?: string
  stage?: 'inquiry' | 'quotation'
  incoterm?: string
  destination_country?: string
  payment_terms?: string
  blanket_order_id?: number | null
  notes?: string
}

export interface ErpCrmOpportunityConvertOrderResult {
  opportunity: ErpCrmOpportunity
  order_id: number
  order_no: string
  customer_id: number
  credit_warning?: string
}

/* ============================================================================
 * CRM: Unified Follow-Up Activities (跟进计划与待办)
 * ========================================================================== */

export type ErpCrmEntityType = 'lead' | 'opportunity' | 'customer'

export type ErpCrmActivityType =
  | 'followup'
  | 'call'
  | 'whatsapp'
  | 'email'
  | 'meeting'
  | 'appointment'
  | 'quote'
  | 'note'

export type ErpCrmActivityStatus = 'planned' | 'done' | 'cancelled'

export interface ErpCrmActivity {
  id: number
  entity_type: ErpCrmEntityType
  entity_id: number
  entity_title?: string
  activity_type: ErpCrmActivityType
  channel: string
  summary: string
  outcome: string
  next_followup_at?: string | null
  scheduled_at?: string | null
  completed_at?: string | null
  status: ErpCrmActivityStatus
  owner_id: number
  owner_name?: string
  created_by?: number | null
  created_at: string
  updated_at: string
}

export interface ErpCrmActivityInput {
  entity_type: ErpCrmEntityType
  entity_id: number
  activity_type?: ErpCrmActivityType
  channel?: string
  summary: string
  outcome?: string
  next_followup_at?: string | null
  scheduled_at?: string | null
  status?: ErpCrmActivityStatus
}

export interface ErpCrmDueFollowupItem {
  kind: 'activity' | 'lead' | 'opportunity'
  id: number
  entity_type: ErpCrmEntityType
  entity_id: number
  title: string
  summary: string
  due_at?: string | null
  is_overdue: boolean
  owner_id: number
  owner_name?: string
  status: string
}

/* ============================================================================
 * CRM: B2B Customer Credit Controls (客户授信风控 — 独立于现有客户挂账余额)
 * ========================================================================== */

export interface ErpCrmCreditControl {
  customer_id: number
  customer_code: string
  customer_name: string
  company_name: string
  owner_id: number
  owner_name?: string
  credit_limit: number
  credit_limit_currency: string
  overdue_threshold: number
  is_on_hold: boolean
  hold_release_date?: string
  payment_terms_days: number
  territory_id?: number | null
  territory_name?: string
  ar_outstanding_amount: number
  open_orders_amount: number
  total_exposure: number
  available_credit: number
  utilization_percent: number
  is_over_limit: boolean
}

export interface ErpCrmCreditControlUpdate {
  credit_limit?: number
  credit_limit_currency?: string
  overdue_threshold?: number
  is_on_hold?: boolean
  hold_release_date?: string
  payment_terms_days?: number
  territory_id?: number | null
}

/* ============================================================================
 * CRM & Buying: Blanket Orders (框架协议)
 * ========================================================================== */

export type ErpBlanketOrderType = 'selling' | 'purchasing'
export type ErpBlanketOrderStatus = 'draft' | 'active' | 'completed' | 'expired' | 'cancelled'

export interface ErpBlanketOrderItem {
  id: number
  blanket_order_id: number
  line_no: number
  item_id?: number | null
  sku: string
  product_name: string
  unit: string
  qty: number
  ordered_qty: number
  rate: number
  amount: number
}

export interface ErpBlanketOrderItemIn {
  item_id?: number | null
  sku?: string
  product_name: string
  unit?: string
  qty: number
  rate: number
}

export interface ErpBlanketOrder {
  id: number
  blanket_no: string
  order_type: ErpBlanketOrderType
  customer_id?: number | null
  customer_name?: string
  supplier_id?: number | null
  supplier_name?: string
  title: string
  currency: string
  from_date: string
  to_date: string
  allowance_percent: number
  total_qty: number
  ordered_qty: number
  execution_percent: number
  total_amount: number
  status: ErpBlanketOrderStatus
  terms: string
  notes: string
  owner_id: number
  owner_name?: string
  created_by?: number | null
  created_at: string
  updated_at: string
  items?: ErpBlanketOrderItem[]
}

export interface ErpBlanketOrderInput {
  order_type?: ErpBlanketOrderType
  customer_id?: number | null
  supplier_id?: number | null
  title?: string
  currency?: string
  from_date: string
  to_date: string
  allowance_percent?: number
  status?: ErpBlanketOrderStatus
  terms?: string
  notes?: string
  items: ErpBlanketOrderItemIn[]
}

/* ============================================================================
 * CRM: Sales Partners & Order Sales Team (渠道合作伙伴与业绩分摊)
 * ========================================================================== */

export interface ErpSalesPartner {
  id: number
  partner_code: string
  name: string
  partner_type: string
  contact_name: string
  email: string
  phone: string
  territory_id?: number | null
  territory_name?: string
  commission_rate: number
  status: 'active' | 'inactive'
  notes: string
  created_by?: number | null
  created_at: string
  updated_at: string
}

export interface ErpSalesPartnerInput {
  partner_code?: string
  name: string
  partner_type?: string
  contact_name?: string
  email?: string
  phone?: string
  territory_id?: number | null
  commission_rate?: number
  status?: 'active' | 'inactive'
  notes?: string
}

export interface ErpOrderSalesTeamMember {
  id?: number
  order_id: number
  sales_partner_id?: number | null
  sales_partner_name?: string
  user_id?: number | null
  username?: string
  allocated_percentage: number
  commission_rate: number
  incentives: number
  notes: string
  created_at?: string
}

/* ============================================================================
 * CRM: Dashboard
 * ========================================================================== */

export interface ErpCrmFunnelStageStat {
  stage_id: number
  stage_code: string
  stage_name: string
  color: string
  probability: number
  count: number
  expected_amount_cny: number
  weighted_amount_cny: number
}

export interface ErpCrmLostReasonStat {
  reason: string
  count: number
  amount_cny: number
}

export interface ErpCrmDashboard {
  total_leads: number
  new_leads_this_month: number
  pool_leads_count: number
  converted_leads_count: number
  lead_conversion_rate: number
  open_opportunities_count: number
  open_pipeline_amount_cny: number
  weighted_forecast_cny: number
  won_count_this_month: number
  won_amount_cny_this_month: number
  lost_count_this_month: number
  win_rate: number
  due_today_count: number
  overdue_followups_count: number
  avg_first_response_minutes: number
  credit_on_hold_count: number
  funnel_stages: ErpCrmFunnelStageStat[]
  lost_reasons: ErpCrmLostReasonStat[]
}

/* ============================================================================
 * Buying: Material Requests (请购与物料需求 MR)
 * ========================================================================== */

export type ErpMaterialRequestPurpose =
  | 'purchase'
  | 'material_transfer'
  | 'material_issue'
  | 'manufacture'
  | 'subcontracting'
  | 'customer_provided'

export type ErpMaterialRequestStatus =
  | 'draft'
  | 'pending'
  | 'partially_ordered'
  | 'ordered'
  | 'partially_received'
  | 'received'
  | 'stopped'
  | 'cancelled'

export interface ErpMaterialRequestItem {
  id: number
  material_request_id: number
  line_no: number
  item_id?: number | null
  sku: string
  product_name: string
  specification: string
  qty: number
  ordered_qty: number
  received_qty: number
  unit: string
  warehouse_id?: number | null
  required_date?: string
  trade_order_id?: number | null
  trade_order_item_id?: number | null
  notes: string
}

export interface ErpMaterialRequestItemIn {
  item_id?: number | null
  sku?: string
  product_name: string
  specification?: string
  qty: number
  unit?: string
  warehouse_id?: number | null
  required_date?: string
  trade_order_id?: number | null
  trade_order_item_id?: number | null
  notes?: string
}

export interface ErpMaterialRequest {
  id: number
  mr_no: string
  purpose: ErpMaterialRequestPurpose
  doc_status: ErpDocStatus
  status: ErpMaterialRequestStatus
  target_warehouse_id?: number | null
  required_date: string
  auto_created_via_reorder: boolean
  source_order_id?: number | null
  source_order_no?: string
  per_ordered: number
  per_received: number
  department_id?: number | null
  notes: string
  custom_fields: Record<string, unknown>
  created_by: number
  created_by_name?: string
  submitted_by?: number | null
  submitted_at?: string | null
  created_at: string
  updated_at: string
  items?: ErpMaterialRequestItem[]
}

export interface ErpMaterialRequestInput {
  purpose?: ErpMaterialRequestPurpose
  target_warehouse_id?: number | null
  required_date?: string
  source_order_id?: number | null
  department_id?: number | null
  notes?: string
  custom_fields?: Record<string, unknown>
  items: ErpMaterialRequestItemIn[]
}

export interface ErpFromLowStockRequest {
  warehouse_id?: number | null
  required_date?: string
  auto_submit?: boolean
  notes?: string
}

export interface ErpFromLowStockResult {
  material_request?: ErpMaterialRequest | null
  alert_item_count: number
  message: string
}

/* ============================================================================
 * Buying: RFQs, Supplier Quotes, Comparison Matrix & Award (多供应商询比价)
 * ========================================================================== */

export type ErpRfqStatus = 'draft' | 'open' | 'quoted' | 'awarded' | 'closed' | 'cancelled'

export interface ErpRfqItem {
  id: number
  rfq_id: number
  line_no: number
  item_id?: number | null
  sku: string
  product_name: string
  specification: string
  qty: number
  unit: string
  required_date?: string
  warehouse_id?: number | null
  material_request_item_id?: number | null
  trade_order_id?: number | null
  trade_order_item_id?: number | null
  notes: string
}

export interface ErpRfqItemIn {
  item_id?: number | null
  sku?: string
  product_name: string
  specification?: string
  qty: number
  unit?: string
  required_date?: string
  warehouse_id?: number | null
  material_request_item_id?: number | null
  trade_order_id?: number | null
  trade_order_item_id?: number | null
  notes?: string
}

export interface ErpRfqSupplier {
  id: number
  rfq_id: number
  supplier_id: number
  supplier_code?: string
  supplier_name?: string
  scorecard_grade?: string
  warn_po: boolean
  prevent_po: boolean
  contact_email: string
  email_sent: boolean
  sent_at?: string | null
  quote_status: 'pending' | 'received' | 'declined'
  responded_at?: string | null
  notes: string
}

export interface ErpRfqQuote {
  id: number
  rfq_id: number
  rfq_item_id: number
  supplier_id: number
  supplier_name?: string
  supplier_code?: string
  scorecard_grade?: string
  currency: string
  unit_price: number
  exchange_rate_cny: number
  unit_price_cny: number
  moq: number
  lead_time_days: number
  valid_until?: string
  supplier_part_no: string
  is_winner: boolean
  awarded_po_id?: number | null
  synced_trade_quote_id?: number | null
  notes: string
  quoted_at: string
  created_by?: number | null
  created_at: string
  updated_at: string
}

export interface ErpRfq {
  id: number
  rfq_no: string
  title: string
  doc_status: ErpDocStatus
  status: ErpRfqStatus
  material_request_id?: number | null
  source_order_id?: number | null
  currency: string
  deadline?: string
  message_for_supplier: string
  notes: string
  custom_fields: Record<string, unknown>
  created_by: number
  created_by_name?: string
  submitted_at?: string | null
  awarded_at?: string | null
  created_at: string
  updated_at: string
  supplier_count?: number
  responded_count?: number
  item_count?: number
  warnings?: string[]
  items?: ErpRfqItem[]
  suppliers?: ErpRfqSupplier[]
  quotes?: ErpRfqQuote[]
}

export interface ErpRfqInput {
  title: string
  material_request_id?: number | null
  source_order_id?: number | null
  currency?: string
  deadline?: string
  message_for_supplier?: string
  notes?: string
  custom_fields?: Record<string, unknown>
  supplier_ids: number[]
  items: ErpRfqItemIn[]
}

export interface ErpRfqQuoteInput {
  supplier_id: number
  rfq_item_id: number
  currency?: string
  unit_price: number
  exchange_rate_cny?: number
  moq?: number
  lead_time_days?: number
  valid_until?: string
  supplier_part_no?: string
  notes?: string
}

export interface ErpRfqQuotesBatchInput {
  quotes: ErpRfqQuoteInput[]
}

export interface ErpRfqComparisonBid {
  quote_id: number
  supplier_id: number
  supplier_name: string
  supplier_code: string
  scorecard_grade: string
  currency: string
  unit_price: number
  exchange_rate_cny: number
  unit_price_cny: number
  line_total_cny: number
  moq: number
  lead_time_days: number
  valid_until?: string
  is_lowest_price: boolean
  is_fastest_lead_time: boolean
  price_diff_percent: number
  is_winner: boolean
  notes: string
}

export interface ErpRfqComparisonRow {
  rfq_item_id: number
  line_no: number
  sku: string
  product_name: string
  qty: number
  unit: string
  lowest_price_cny: number
  fastest_lead_days: number
  lowest_quote_id?: number
  fastest_quote_id?: number
  bids: ErpRfqComparisonBid[]
}

export interface ErpRfqSupplierSummary {
  supplier_id: number
  supplier_name: string
  scorecard_grade: string
  quoted_items: number
  total_items: number
  total_amount_cny: number
  avg_lead_days: number
  lowest_wins: number
}

export interface ErpRfqComparisonMatrix {
  rfq_id: number
  rfq_no: string
  title: string
  status: ErpRfqStatus
  rows: ErpRfqComparisonRow[]
  supplier_summary: ErpRfqSupplierSummary[]
}

export interface ErpRfqAwardRequest {
  quote_ids: number[]
  create_purchase_orders?: boolean
  auto_submit_po?: boolean
  sync_to_trade_quotes?: boolean
  target_warehouse_id?: number | null
  notes?: string
}

export interface ErpRfqAwardResult {
  rfq: ErpRfq
  purchase_orders: ErpPurchaseOrder[]
  synced_trade_quote_ids?: number[]
  warnings?: string[]
}

/* ============================================================================
 * Buying: Purchase Orders & Receiving (标准采购订单 PO)
 * ========================================================================== */

export type ErpPurchaseOrderStatus =
  | 'draft'
  | 'pending_approval'
  | 'to_receive_and_bill'
  | 'to_receive'
  | 'to_bill'
  | 'completed'
  | 'on_hold'
  | 'closed'
  | 'cancelled'

export interface ErpPurchaseOrderItem {
  id: number
  purchase_order_id: number
  line_no: number
  item_id?: number | null
  sku: string
  product_name: string
  specification: string
  qty: number
  received_qty: number
  accepted_qty: number
  rejected_qty: number
  billed_qty: number
  unit: string
  unit_price: number
  amount: number
  amount_cny: number
  expected_date?: string
  last_received_at?: string | null
  warehouse_id?: number | null
  trade_order_id?: number | null
  trade_order_no?: string
  trade_order_item_id?: number | null
  material_request_item_id?: number | null
  rfq_quote_id?: number | null
  notes: string
}

export interface ErpPurchaseOrderItemIn {
  item_id?: number | null
  sku?: string
  product_name: string
  specification?: string
  qty: number
  unit?: string
  unit_price: number
  expected_date?: string
  warehouse_id?: number | null
  trade_order_id?: number | null
  trade_order_item_id?: number | null
  material_request_item_id?: number | null
  rfq_quote_id?: number | null
  notes?: string
}

export interface ErpPurchaseOrder {
  id: number
  po_no: string
  supplier_id: number
  supplier_code?: string
  supplier_name?: string
  scorecard_grade?: string
  doc_status: ErpDocStatus
  status: ErpPurchaseOrderStatus
  order_date: string
  expected_date?: string
  currency: string
  exchange_rate_cny: number
  subtotal_amount: number
  tax_rate: number
  tax_amount: number
  total_amount: number
  total_amount_cny: number
  payment_terms: string
  is_drop_ship: boolean
  is_subcontracted: boolean
  target_warehouse_id?: number | null
  per_received: number
  per_billed: number
  blanket_order_id?: number | null
  rfq_id?: number | null
  scorecard_warning?: string
  notes: string
  custom_fields: Record<string, unknown>
  created_by: number
  created_by_name?: string
  submitted_by?: number | null
  submitted_at?: string | null
  created_at: string
  updated_at: string
  item_count?: number
  items?: ErpPurchaseOrderItem[]
}

export interface ErpPurchaseOrderInput {
  supplier_id: number
  order_date?: string
  expected_date?: string
  currency?: string
  exchange_rate_cny?: number
  tax_rate?: number
  payment_terms?: string
  is_drop_ship?: boolean
  is_subcontracted?: boolean
  target_warehouse_id?: number | null
  blanket_order_id?: number | null
  rfq_id?: number | null
  notes?: string
  custom_fields?: Record<string, unknown>
  items: ErpPurchaseOrderItemIn[]
}

export interface ErpPoConsolidateFromTradeRequest {
  supplier_id: number
  trade_order_item_ids: number[]
  target_warehouse_id?: number | null
  expected_date?: string
  currency?: string
  exchange_rate_cny?: number
  payment_terms?: string
  auto_submit?: boolean
  notes?: string
}

export interface ErpPoReceiveItemInput {
  po_item_id: number
  accepted_qty: number
  rejected_qty: number
  warehouse_id?: number | null
  batch_no?: string
  notes?: string
}

export interface ErpPoReceiveRequest {
  warehouse_id?: number | null
  received_at?: string | null
  items: ErpPoReceiveItemInput[]
  notes?: string
}

export interface ErpWmsStockMoveResult {
  ledger_id: number
  item_id: number
  warehouse_id: number
  qty_after: number
  valuation_rate: number
  stock_value: number
  stock_value_diff: number
}

export interface ErpPoReceiveResult {
  purchase_order: ErpPurchaseOrder
  stock_moves?: ErpWmsStockMoveResult[]
}

/* ============================================================================
 * Buying: Supplier Performance Scorecards (供应商绩效评分卡)
 * ========================================================================== */

export type ErpScorecardPeriodType = 'weekly' | 'monthly' | 'quarterly' | 'yearly'
export type ErpSupplierGrade = 'A' | 'B' | 'C' | 'D'

export interface ErpSupplierGovernance {
  id: number
  supplier_code: string
  name: string
  company_name: string
  contact_name: string
  email: string
  phone: string
  default_currency: string
  supplier_group: string
  payment_terms_days: number
  is_on_hold: boolean
  is_subcontractor: boolean
  scorecard_grade: string
  scorecard_score: number
  warn_po: boolean
  prevent_po: boolean
  status: string
}

export interface ErpSupplierScorecardPeriod {
  id: number
  scorecard_id: number
  supplier_id: number
  period_start: string
  period_end: string
  total_po_lines: number
  on_time_po_lines: number
  on_time_rate: number
  total_inspected_qty: number
  accepted_qty: number
  quality_pass_rate: number
  total_rfqs: number
  responded_rfqs: number
  rfq_response_rate: number
  total_score: number
  standing_grade: ErpSupplierGrade
  created_at: string
}

export interface ErpSupplierScorecard {
  id: number
  supplier_id: number
  supplier_code?: string
  supplier_name?: string
  period_type: ErpScorecardPeriodType
  weight_on_time: number
  weight_quality: number
  weight_response: number
  current_score: number
  standing_grade: ErpSupplierGrade
  warn_rfq: boolean
  warn_po: boolean
  prevent_rfq: boolean
  prevent_po: boolean
  last_calculated_at?: string | null
  notes: string
  updated_by?: number | null
  created_at: string
  updated_at: string
  periods?: ErpSupplierScorecardPeriod[]
}

export interface ErpSupplierScorecardInput {
  supplier_id: number
  period_type?: ErpScorecardPeriodType
  weight_on_time?: number
  weight_quality?: number
  weight_response?: number
  notes?: string
}

export interface ErpSupplierScorecardRecalcRequest {
  supplier_id?: number | null
  period_start?: string
  period_end?: string
}

export interface ErpSupplierScorecardRecalcResult {
  recalculated_count: number
  scorecards: ErpSupplierScorecard[]
}

/* ============================================================================
 * Buying: Dashboard
 * ========================================================================== */

export interface ErpBuyingGradeDistribution {
  grade: string
  count: number
}

export interface ErpBuyingDashboard {
  open_po_count: number
  open_po_amount_cny: number
  overdue_po_count: number
  pending_mr_count: number
  auto_reorder_mr_count: number
  active_rfq_count: number
  quoted_rfq_count: number
  avg_on_time_rate: number
  warned_supplier_count: number
  blocked_supplier_count: number
  grade_distribution: ErpBuyingGradeDistribution[]
}
