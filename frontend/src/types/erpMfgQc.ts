/**
 * Manufacturing, Subcontracting & Quality Control domain types for YaERP 2.0.
 * Aligned verbatim with backend/internal/model/erp_mfg_qc.go (Migration 091).
 */

/* ========================================================================== */
/* Manufacturing Master Data: Workstations, Operations, Routings              */
/* ========================================================================== */

export type WorkstationStatus = 'active' | 'maintenance' | 'idle' | 'disabled'

export interface ErpWorkstation {
  id: number
  code: string
  name: string
  warehouse_id?: number | null
  electricity_rate: number
  labor_rate: number
  overhead_rate: number
  hourly_rate: number
  capacity_per_day: number
  status: WorkstationStatus
  notes: string
  cost_hidden?: boolean
  created_by?: number | null
  created_at: string
  updated_at: string
}

export interface ErpWorkstationInput {
  code: string
  name: string
  warehouse_id?: number | null
  electricity_rate: number
  labor_rate: number
  overhead_rate: number
  hourly_rate?: number | null
  capacity_per_day: number
  status?: WorkstationStatus
  notes?: string
}

export interface ErpOperation {
  id: number
  code: string
  name: string
  default_workstation_id?: number | null
  default_workstation_name?: string
  default_hourly_rate?: number
  default_time_mins: number
  qc_template_id?: number | null
  sop_instructions: string
  enabled: boolean
  cost_hidden?: boolean
  created_by?: number | null
  created_at: string
  updated_at: string
}

export interface ErpOperationInput {
  code: string
  name: string
  default_workstation_id?: number | null
  default_time_mins: number
  qc_template_id?: number | null
  sop_instructions?: string
  enabled?: boolean
}

export interface ErpRoutingStep {
  id: number
  routing_id: number
  seq: number
  operation_id: number
  operation_name?: string
  workstation_id?: number | null
  workstation_name?: string
  hourly_rate?: number
  time_mins: number
  notes: string
}

export interface ErpRoutingStepInput {
  seq: number
  operation_id: number
  workstation_id?: number | null
  time_mins: number
  notes?: string
}

export interface ErpRouting {
  id: number
  code: string
  name: string
  description: string
  enabled: boolean
  steps: ErpRoutingStep[]
  cost_hidden?: boolean
  created_by?: number | null
  created_at: string
  updated_at: string
}

export interface ErpRoutingInput {
  code: string
  name: string
  description?: string
  enabled?: boolean
  steps: ErpRoutingStepInput[]
}

/* ========================================================================== */
/* Multi-level BOM (Bill of Materials)                                        */
/* ========================================================================== */

export type BomStatus = 'draft' | 'submitted' | 'obsolete'
export type BomRmCostSource = 'valuation' | 'last_purchase' | 'manual'

export interface ErpBomItem {
  id: number
  bom_id: number
  line_no: number
  item_id: number
  item_sku: string
  item_name: string
  sub_bom_id?: number | null
  sub_bom_no?: string
  qty: number
  uom: string
  scrap_pct: number
  unit_cost: number
  line_cost: number
  source_warehouse_id?: number | null
  operation_id?: number | null
  notes: string
}

export interface ErpBomItemInput {
  line_no: number
  item_id: number
  item_sku: string
  item_name: string
  sub_bom_id?: number | null
  qty: number
  uom: string
  scrap_pct: number
  unit_cost: number
  source_warehouse_id?: number | null
  operation_id?: number | null
  notes?: string
}

export interface ErpBomOperation {
  id: number
  bom_id: number
  seq: number
  operation_id?: number | null
  operation_name: string
  workstation_id?: number | null
  workstation_name: string
  time_mins: number
  hourly_rate: number
  operating_cost: number
  notes: string
}

export interface ErpBomOperationInput {
  seq: number
  operation_id?: number | null
  operation_name: string
  workstation_id?: number | null
  workstation_name: string
  time_mins: number
  hourly_rate: number
  notes?: string
}

export interface ErpBom {
  id: number
  bom_no: string
  item_id: number
  item_sku: string
  item_name: string
  output_qty: number
  uom: string
  version: string
  is_active: boolean
  is_default: boolean
  with_operations: boolean
  routing_id?: number | null
  rm_cost_source: BomRmCostSource
  process_loss_pct: number
  scrap_recovery_value: number
  raw_material_cost: number
  operating_cost: number
  total_cost: number
  unit_cost: number
  source_warehouse_id?: number | null
  fg_warehouse_id?: number | null
  qc_template_id?: number | null
  status: BomStatus
  notes: string
  custom_fields: Record<string, unknown>
  items: ErpBomItem[]
  operations: ErpBomOperation[]
  cost_hidden?: boolean
  created_by?: number | null
  submitted_at?: string | null
  created_at: string
  updated_at: string
}

export interface ErpBomInput {
  item_id: number
  item_sku: string
  item_name: string
  output_qty: number
  uom: string
  version: string
  is_active?: boolean
  is_default: boolean
  with_operations: boolean
  routing_id?: number | null
  rm_cost_source: BomRmCostSource
  process_loss_pct: number
  scrap_recovery_value: number
  source_warehouse_id?: number | null
  fg_warehouse_id?: number | null
  qc_template_id?: number | null
  notes?: string
  custom_fields?: Record<string, unknown>
  items: ErpBomItemInput[]
  operations: ErpBomOperationInput[]
}

export interface ErpBomExplosionNode {
  level: number
  parent_bom_id: number
  bom_item_id: number
  item_id: number
  item_sku: string
  item_name: string
  sub_bom_id?: number | null
  is_sub_assembly: boolean
  raw_qty: number
  scrap_pct: number
  effective_qty: number
  uom: string
  unit_cost: number
  extended_cost: number
  source_warehouse_id?: number | null
  children?: ErpBomExplosionNode[]
}

export interface ErpBomLeafRequirement {
  item_id: number
  item_sku: string
  item_name: string
  uom: string
  required_qty: number
  unit_cost: number
  extended_cost: number
  source_warehouse_id?: number | null
}

export interface ErpBomExplosionResult {
  bom_id: number
  bom_no: string
  item_id: number
  item_sku: string
  item_name: string
  target_qty: number
  max_depth: number
  tree: ErpBomExplosionNode[]
  leaf_requirements: ErpBomLeafRequirement[]
  total_material_cost: number
  cost_hidden?: boolean
}

/* ========================================================================== */
/* MRP Production Plans                                                       */
/* ========================================================================== */

export type ProductionPlanStatus = 'draft' | 'computed' | 'generated' | 'completed' | 'cancelled'

export interface ErpProductionPlanItem {
  id: number
  plan_id: number
  line_no: number
  trade_order_id?: number | null
  trade_order_no: string
  item_id: number
  item_sku: string
  item_name: string
  bom_id?: number | null
  bom_no?: string
  planned_qty: number
  uom: string
  warehouse_id?: number | null
  planned_start?: string | null
  planned_end?: string | null
  generated_wo_id?: number | null
  notes: string
}

export interface ErpProductionPlanItemInput {
  line_no: number
  trade_order_id?: number | null
  trade_order_no?: string
  item_id: number
  item_sku: string
  item_name: string
  bom_id?: number | null
  planned_qty: number
  uom: string
  warehouse_id?: number | null
  planned_start?: string | null
  planned_end?: string | null
  notes?: string
}

export interface MrpMaterialShortage {
  item_id: number
  item_sku: string
  item_name: string
  uom: string
  warehouse_id?: number | null
  gross_required_qty: number
  safety_stock: number
  actual_qty: number
  ordered_qty: number
  indented_qty: number
  reserved_qty: number
  projected_qty: number
  net_shortage_qty: number
  estimated_cost: number
}

export interface ErpProductionPlan {
  id: number
  plan_no: string
  title: string
  plan_date: string
  default_warehouse_id?: number | null
  wip_warehouse_id?: number | null
  fg_warehouse_id?: number | null
  include_safety_stock: boolean
  status: ProductionPlanStatus
  mrp_snapshot: MrpMaterialShortage[]
  generated_wo_ids: number[]
  generated_mr_ids: number[]
  notes: string
  items: ErpProductionPlanItem[]
  cost_hidden?: boolean
  created_by?: number | null
  created_at: string
  updated_at: string
}

export interface ErpProductionPlanInput {
  title: string
  plan_date: string
  default_warehouse_id?: number | null
  wip_warehouse_id?: number | null
  fg_warehouse_id?: number | null
  include_safety_stock?: boolean
  notes?: string
  items: ErpProductionPlanItemInput[]
}

export interface MrpComputeResponse {
  plan_id: number
  plan_no: string
  total_shortage_items: number
  total_shortage_qty: number
  materials: MrpMaterialShortage[]
  cost_hidden?: boolean
}

export interface MrpGenerateRequest {
  create_work_orders?: boolean
  create_material_request?: boolean
  skip_wip_transfer?: boolean
}

export interface GeneratedMrSummary {
  id: number
  mr_no: string
  item_count: number
  persisted: boolean
  note?: string
}

export interface MrpGenerateResponse {
  plan_id: number
  plan_no: string
  created_work_orders: ErpWorkOrder[]
  created_material_requests: GeneratedMrSummary[]
  shortages: MrpMaterialShortage[]
}

/* ========================================================================== */
/* Work Orders & Job Cards                                                    */
/* ========================================================================== */

export type WorkOrderStatus =
  | 'draft'
  | 'not_started'
  | 'in_process'
  | 'completed'
  | 'stopped'
  | 'cancelled'

export interface ErpWorkOrderItem {
  id: number
  work_order_id: number
  line_no: number
  item_id: number
  item_sku: string
  item_name: string
  source_warehouse_id?: number | null
  uom: string
  required_qty: number
  transferred_qty: number
  consumed_qty: number
  unit_cost: number
  actual_cost: number
}

export interface ErpWorkOrderItemInput {
  line_no: number
  item_id: number
  item_sku: string
  item_name: string
  source_warehouse_id?: number | null
  uom: string
  required_qty: number
  unit_cost: number
}

export interface ErpWorkOrderOperation {
  id: number
  work_order_id: number
  seq: number
  operation_id?: number | null
  operation_name: string
  workstation_id?: number | null
  workstation_name: string
  planned_time_mins: number
  actual_time_mins: number
  hourly_rate: number
  planned_operating_cost: number
  actual_operating_cost: number
  completed_qty: number
  status: 'pending' | 'in_process' | 'completed' | string
}

export interface ErpWorkOrder {
  id: number
  wo_no: string
  bom_id?: number | null
  bom_no?: string
  item_id: number
  item_sku: string
  item_name: string
  planned_qty: number
  transferred_qty: number
  produced_qty: number
  scrap_qty: number
  progress_pct: number
  uom: string
  trade_order_id?: number | null
  trade_order_no: string
  production_plan_id?: number | null
  project_id?: number | null
  source_warehouse_id?: number | null
  wip_warehouse_id?: number | null
  fg_warehouse_id?: number | null
  skip_wip_transfer: boolean
  qc_template_id?: number | null
  planned_start?: string | null
  planned_end?: string | null
  actual_start?: string | null
  actual_end?: string | null
  planned_cost: number
  actual_material_cost: number
  actual_operating_cost: number
  total_actual_cost: number
  status: WorkOrderStatus
  owner_id?: number | null
  owner_name?: string
  notes: string
  custom_fields: Record<string, unknown>
  items: ErpWorkOrderItem[]
  operations: ErpWorkOrderOperation[]
  cost_hidden?: boolean
  created_by?: number | null
  created_at: string
  updated_at: string
}

export interface ErpWorkOrderInput {
  bom_id?: number | null
  item_id: number
  item_sku: string
  item_name: string
  planned_qty: number
  uom: string
  trade_order_id?: number | null
  trade_order_no?: string
  production_plan_id?: number | null
  project_id?: number | null
  source_warehouse_id?: number | null
  wip_warehouse_id?: number | null
  fg_warehouse_id?: number | null
  skip_wip_transfer: boolean
  qc_template_id?: number | null
  planned_start?: string | null
  planned_end?: string | null
  owner_id?: number | null
  notes?: string
  custom_fields?: Record<string, unknown>
  items?: ErpWorkOrderItemInput[]
}

export interface WorkOrderIssueItemInput {
  work_order_item_id: number
  item_id: number
  qty: number
  source_warehouse_id?: number | null
  batch_no?: string
}

export interface WorkOrderIssueMaterialsRequest {
  source_warehouse_id?: number | null
  wip_warehouse_id?: number | null
  posting_at?: string | null
  allow_negative?: boolean
  items?: WorkOrderIssueItemInput[]
  notes?: string
}

export interface WorkOrderCompleteRequest {
  completed_qty: number
  scrap_qty?: number
  fg_warehouse_id?: number | null
  source_warehouse_id?: number | null
  wip_warehouse_id?: number | null
  batch_no?: string
  serial_nos?: string[]
  posting_at?: string | null
  allow_negative?: boolean
  notes?: string
}

export type JobCardStatus = 'open' | 'in_progress' | 'paused' | 'completed' | 'cancelled'

export interface ErpJobCardLog {
  id: number
  job_card_id: number
  operator_id?: number | null
  operator_name?: string
  from_time: string
  to_time?: string | null
  duration_mins: number
  completed_qty: number
  scrap_qty: number
  notes: string
  created_at: string
}

export interface ErpJobCard {
  id: number
  job_card_no: string
  work_order_id: number
  wo_no?: string
  work_order_operation_id?: number | null
  operation_id?: number | null
  operation_name: string
  workstation_id?: number | null
  workstation_name: string
  operator_id?: number | null
  operator_name?: string
  planned_qty: number
  completed_qty: number
  scrap_qty: number
  hourly_rate: number
  total_time_mins: number
  actual_cost: number
  status: JobCardStatus
  started_at?: string | null
  completed_at?: string | null
  notes: string
  logs: ErpJobCardLog[]
  cost_hidden?: boolean
  created_by?: number | null
  created_at: string
  updated_at: string
}

export interface ErpJobCardInput {
  work_order_id: number
  work_order_operation_id?: number | null
  operation_id?: number | null
  operation_name: string
  workstation_id?: number | null
  workstation_name?: string
  operator_id?: number | null
  planned_qty: number
  hourly_rate: number
  notes?: string
}

export interface JobCardTimerActionRequest {
  operator_id?: number | null
  completed_qty?: number
  scrap_qty?: number
  duration_mins?: number
  notes?: string
}

/* ========================================================================== */
/* Subcontracting Orders & Receipts                                           */
/* ========================================================================== */

export interface ErpSubcontractOrderItem {
  id: number
  subcontract_order_id: number
  line_no: number
  item_id: number
  item_sku: string
  item_name: string
  bom_id?: number | null
  bom_no?: string
  qty: number
  received_qty: number
  uom: string
  service_unit_cost: number
  rm_unit_cost: number
  additional_unit_cost: number
  total_unit_cost: number
}

export interface ErpSubcontractOrderItemInput {
  line_no: number
  item_id: number
  item_sku: string
  item_name: string
  bom_id?: number | null
  qty: number
  uom: string
  service_unit_cost: number
}

export interface ErpSubcontractSuppliedItem {
  id: number
  subcontract_order_id: number
  fg_item_id: number
  rm_item_id: number
  rm_item_sku: string
  rm_item_name: string
  uom: string
  source_warehouse_id?: number | null
  required_qty: number
  supplied_qty: number
  consumed_qty: number
  returned_qty: number
  unit_cost: number
}

export interface ErpSubcontractSuppliedItemInput {
  fg_item_id: number
  rm_item_id: number
  rm_item_sku: string
  rm_item_name: string
  uom: string
  source_warehouse_id?: number | null
  required_qty: number
  unit_cost: number
}

export interface ErpSubcontractOrder {
  id: number
  sco_no: string
  supplier_id?: number | null
  supplier_name: string
  purchase_order_id?: number | null
  trade_order_id?: number | null
  source_warehouse_id?: number | null
  supplier_warehouse_id?: number | null
  target_warehouse_id?: number | null
  order_date: string
  required_date?: string | null
  total_service_cost: number
  total_rm_cost: number
  additional_cost: number
  total_cost: number
  status: string
  notes: string
  items: ErpSubcontractOrderItem[]
  supplied_items: ErpSubcontractSuppliedItem[]
  cost_hidden?: boolean
  created_by?: number | null
  created_at: string
  updated_at: string
}

export interface ErpSubcontractOrderInput {
  supplier_id?: number | null
  supplier_name: string
  purchase_order_id?: number | null
  trade_order_id?: number | null
  source_warehouse_id?: number | null
  supplier_warehouse_id?: number | null
  target_warehouse_id?: number | null
  order_date: string
  required_date?: string | null
  additional_cost: number
  notes?: string
  items: ErpSubcontractOrderItemInput[]
  supplied_items?: ErpSubcontractSuppliedItemInput[]
}

export interface SubcontractIssueItemInput {
  supplied_item_id: number
  rm_item_id: number
  qty: number
  source_warehouse_id?: number | null
}

export interface SubcontractIssueMaterialsRequest {
  source_warehouse_id?: number | null
  supplier_warehouse_id?: number | null
  posting_at?: string | null
  allow_negative?: boolean
  items?: SubcontractIssueItemInput[]
  notes?: string
}

export interface ErpSubcontractReceiptItem {
  id: number
  receipt_id: number
  subcontract_order_item_id?: number | null
  item_id: number
  item_sku: string
  item_name: string
  bom_id?: number | null
  received_qty: number
  accepted_qty: number
  rejected_qty: number
  process_loss_qty: number
  rm_unit_cost: number
  service_unit_cost: number
  additional_unit_cost: number
  total_unit_cost: number
  qc_inspection_id?: number | null
}

export interface ErpSubcontractReceiptItemInput {
  subcontract_order_item_id?: number | null
  item_id: number
  item_sku: string
  item_name: string
  bom_id?: number | null
  accepted_qty: number
  rejected_qty: number
  process_loss_qty: number
  service_unit_cost: number
  qc_inspection_id?: number | null
}

export interface ErpSubcontractReceipt {
  id: number
  receipt_no: string
  subcontract_order_id: number
  sco_no?: string
  supplier_id?: number | null
  supplier_name: string
  supplier_warehouse_id?: number | null
  target_warehouse_id?: number | null
  rejected_warehouse_id?: number | null
  posting_at: string
  additional_cost: number
  total_rm_cost: number
  total_service_cost: number
  total_fg_value: number
  status: 'draft' | 'submitted' | 'cancelled' | string
  notes: string
  items: ErpSubcontractReceiptItem[]
  cost_hidden?: boolean
  created_by?: number | null
  submitted_at?: string | null
  created_at: string
  updated_at: string
}

export interface ErpSubcontractReceiptInput {
  subcontract_order_id: number
  supplier_warehouse_id?: number | null
  target_warehouse_id?: number | null
  rejected_warehouse_id?: number | null
  posting_at?: string | null
  additional_cost: number
  allow_negative?: boolean
  auto_submit?: boolean
  notes?: string
  items: ErpSubcontractReceiptItemInput[]
}

/* ========================================================================== */
/* Manufacturing Dashboard                                                    */
/* ========================================================================== */

export interface MfgWorkstationLoad {
  workstation_id: number
  workstation_name: string
  status: string
  active_job_cards: number
  logged_hours: number
  capacity_per_day: number
}

export interface ErpMfgDashboard {
  active_work_orders: number
  completed_work_orders_month: number
  on_time_completion_pct: number
  wip_value: number
  open_subcontract_orders: number
  active_boms: number
  active_job_cards: number
  recent_work_orders: ErpWorkOrder[]
  workstation_loads: MfgWorkstationLoad[]
  cost_visible: boolean
}

/* ========================================================================== */
/* Quality Control: Templates, Inspections, Readings, NCR/CAPA, Dashboard     */
/* ========================================================================== */

export type QcInspectionType = 'iqc' | 'ipqc' | 'oqc'
export type QcTemplateType = QcInspectionType | 'general'
export type QcParamType = 'numeric' | 'pass_fail' | 'text'
export type QcReadingStatus = 'pending' | 'accepted' | 'rejected'
export type QcResult = 'pending' | 'accepted' | 'rejected' | 'conditional'
export type QcSourceType =
  | 'purchase_receipt'
  | 'work_order'
  | 'job_card'
  | 'delivery_note'
  | 'trade_order'
  | 'subcontract_receipt'
  | 'manual'

export interface ErpQcTemplateParam {
  id: number
  template_id: number
  seq: number
  param_name: string
  param_type: QcParamType
  min_value?: number | null
  max_value?: number | null
  target_value: string
  unit: string
  is_critical: boolean
  method_notes: string
}

export interface ErpQcTemplateParamInput {
  seq: number
  param_name: string
  param_type: QcParamType
  min_value?: number | null
  max_value?: number | null
  target_value: string
  unit: string
  is_critical: boolean
  method_notes?: string
}

export interface ErpQcTemplate {
  id: number
  code: string
  name: string
  inspection_type: QcTemplateType
  default_sample_size: number
  description: string
  enabled: boolean
  params: ErpQcTemplateParam[]
  created_by?: number | null
  created_at: string
  updated_at: string
}

export interface ErpQcTemplateInput {
  code: string
  name: string
  inspection_type: QcTemplateType
  default_sample_size: number
  description?: string
  enabled?: boolean
  params: ErpQcTemplateParamInput[]
}

export interface ErpQcReading {
  id: number
  inspection_id: number
  seq: number
  param_name: string
  param_type: QcParamType
  min_value?: number | null
  max_value?: number | null
  target_value: string
  unit: string
  is_critical: boolean
  readings: Array<number | string | boolean>
  measured_avg?: number | null
  measured_min?: number | null
  measured_max?: number | null
  status: QcReadingStatus
  remarks: string
}

export interface ErpQcReadingInput {
  seq: number
  param_name: string
  param_type: QcParamType
  min_value?: number | null
  max_value?: number | null
  target_value: string
  unit: string
  is_critical: boolean
  readings: Array<number | string | boolean>
  status?: QcReadingStatus
  remarks?: string
}

export interface ErpQcInspection {
  id: number
  qc_no: string
  inspection_type: QcInspectionType
  source_type: QcSourceType
  source_id?: number | null
  source_no: string
  item_id: number
  item_sku: string
  item_name: string
  supplier_id?: number | null
  supplier_name: string
  customer_id?: number | null
  customer_name: string
  batch_no: string
  inspected_qty: number
  sample_size: number
  passed_qty: number
  failed_qty: number
  template_id?: number | null
  template_name?: string
  inspector_id?: number | null
  inspector_name?: string
  inspected_at?: string | null
  doc_status: 'draft' | 'submitted' | 'cancelled'
  result: QcResult
  manual_override: boolean
  remarks: string
  photo_attachment_ids: number[]
  photo_urls: string[]
  custom_fields: Record<string, unknown>
  readings: ErpQcReading[]
  created_by?: number | null
  submitted_at?: string | null
  created_at: string
  updated_at: string
}

export interface ErpQcInspectionInput {
  inspection_type: QcInspectionType
  source_type: QcSourceType
  source_id?: number | null
  source_no?: string
  item_id: number
  item_sku: string
  item_name: string
  supplier_id?: number | null
  supplier_name?: string
  customer_id?: number | null
  customer_name?: string
  batch_no?: string
  inspected_qty: number
  sample_size: number
  passed_qty: number
  failed_qty: number
  template_id?: number | null
  inspector_id?: number | null
  inspected_at?: string | null
  manual_override?: boolean
  result?: QcResult
  remarks?: string
  photo_attachment_ids?: number[]
  custom_fields?: Record<string, unknown>
  readings?: ErpQcReadingInput[]
}

export interface QcSubmitInspectionRequest {
  manual_override?: boolean
  override_result?: 'accepted' | 'rejected' | 'conditional'
  passed_qty?: number
  failed_qty?: number
  remarks?: string
  readings?: ErpQcReadingInput[]
}

export type QcNcrSeverity = 'minor' | 'major' | 'critical'
export type QcNcrDisposition = 'pending' | 'rework' | 'scrap' | 'return_to_supplier' | 'use_as_is'
export type QcNcrStatus = 'open' | 'in_progress' | 'verified' | 'closed' | 'cancelled'

export interface ErpQcNcr {
  id: number
  ncr_no: string
  qc_inspection_id?: number | null
  qc_no?: string
  source_type: string
  source_id?: number | null
  source_no: string
  item_id: number
  item_sku: string
  item_name: string
  supplier_id?: number | null
  supplier_name: string
  customer_id?: number | null
  severity: QcNcrSeverity
  defect_category: string
  defect_description: string
  defect_qty: number
  disposition: QcNcrDisposition
  root_cause: string
  corrective_action: string
  preventive_action: string
  owner_id?: number | null
  owner_name?: string
  due_date?: string | null
  photo_attachment_ids: number[]
  photo_urls: string[]
  status: QcNcrStatus
  closed_by?: number | null
  closed_at?: string | null
  created_by?: number | null
  created_at: string
  updated_at: string
}

export interface ErpQcNcrInput {
  qc_inspection_id?: number | null
  source_type?: string
  source_id?: number | null
  source_no?: string
  item_id: number
  item_sku: string
  item_name: string
  supplier_id?: number | null
  supplier_name?: string
  customer_id?: number | null
  severity: QcNcrSeverity
  defect_category: string
  defect_description: string
  defect_qty: number
  disposition: QcNcrDisposition
  root_cause?: string
  corrective_action?: string
  preventive_action?: string
  owner_id?: number | null
  due_date?: string | null
  photo_attachment_ids?: number[]
  status?: QcNcrStatus
}

export interface QcNcrCloseRequest {
  disposition: QcNcrDisposition
  root_cause: string
  corrective_action: string
  preventive_action?: string
}

export interface QcSupplierDefectStat {
  supplier_id: number
  supplier_name: string
  total_inspections: number
  rejected_count: number
  ncr_count: number
  total_defect_qty: number
  pass_rate_pct: number
}

export interface QcDefectCategoryStat {
  category: string
  count: number
  total_qty: number
}

export interface ErpQcDashboard {
  fpy_pct: number
  inspection_pass_rate_pct: number
  iqc_pass_rate_pct: number
  ipqc_pass_rate_pct: number
  oqc_pass_rate_pct: number
  total_inspections: number
  accepted_inspections: number
  rejected_inspections: number
  open_ncrs: number
  closed_ncrs: number
  capa_on_time_close_pct: number
  top_defect_suppliers: QcSupplierDefectStat[]
  defect_categories: QcDefectCategoryStat[]
  recent_inspections: ErpQcInspection[]
}

/* ========================================================================== */
/* Cross-module Lookup Option Shapes (Graceful Optional Pickers)              */
/* ========================================================================== */

export interface LookupItemOption {
  id: number
  item_code: string
  item_name: string
  stock_uom?: string
  valuation_rate?: number
  standard_cost?: number
  default_warehouse_id?: number | null
}

export interface LookupWarehouseOption {
  id: number
  code?: string
  name: string
  warehouse_type?: string
  supplier_id?: number | null
}

export interface LookupSupplierOption {
  id: number
  name: string
  contact?: string
}

export interface LookupTradeOrderOption {
  id: number
  order_no: string
  customer_name?: string
  status?: string
}

export interface LookupUserOption {
  id: number
  username: string
  email?: string
}
