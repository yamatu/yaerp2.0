export interface User {
  id: number;
  username: string;
  email: string;
  avatar?: string;
  status: number;
  created_at: string;
  updated_at: string;
  roles?: Role[];
}

export interface Department {
  id: number;
  name: string;
  description: string;
  created_by?: number;
  member_ids: number[];
  member_count: number;
  created_at: string;
  updated_at: string;
}

export interface UserSummary {
  id: number;
  username: string;
  email: string;
  avatar?: string;
  is_admin: boolean;
}

export interface ImpersonationTarget {
  id: number;
  username: string;
  email: string;
  avatar?: string;
  trade_positions: string[];
  ordoro_configured: boolean;
  can_edit: boolean;
}

export interface UserDelegation {
  id: number;
  operator_id: number;
  operator_username: string;
  target_user_id: number;
  target_username: string;
  target_email: string;
  can_edit: boolean;
  note: string;
  created_by?: number;
  created_at: string;
  updated_at: string;
}

export interface AuthUser extends User {
  roles: Role[];
  impersonating?: boolean;
  impersonation_can_edit?: boolean;
  real_user?: UserSummary;
}

export interface Role {
  id: number;
  name: string;
  code: string;
  description?: string;
  created_at: string;
}

export interface Workbook {
  id: number;
  name: string;
  description?: string;
  owner_id: number;
  owner_name?: string;
  folder_id?: number | null;
  metadata: Record<string, unknown>;
  is_template: boolean;
  status: number;
  is_locked?: boolean;
  is_hidden?: boolean;
  is_public?: boolean;
  can_manage?: boolean;
  locked_by_id?: number;
  locked_by_name?: string;
  locked_at?: string;
  hidden_by_id?: number;
  hidden_by_name?: string;
  hidden_at?: string;
  deleted_at?: string;
  deleted_by_id?: number;
  deleted_by_name?: string;
  created_at: string;
  updated_at: string;
  sheets?: Sheet[];
}

export interface Sheet {
  id: number;
  workbook_id: number;
  name: string;
  sort_order: number;
  columns: ColumnDef[];
  frozen: { row: number; col: number };
  config: SheetConfig;
  /** Listed without cells and styles (workbook summary); load the sheet itself for them. */
  config_omitted?: boolean;
  is_locked?: boolean;
  is_archived?: boolean;
  is_hidden?: boolean;
  access_level?: "read" | "write";
  locked_by_id?: number;
  locked_by_name?: string;
  locked_at?: string;
  archived_by_id?: number;
  archived_by_name?: string;
  archived_at?: string;
  hidden_by_id?: number;
  hidden_by_name?: string;
  hidden_at?: string;
  created_at: string;
  updated_at: string;
}

export interface SheetConfig {
  zoom?: number;
  importSource?: {
    filename?: string;
    imported_at?: string;
    attachment_id?: number | null;
    attachment_url?: string;
    mode?: string;
  };
  sheetState?: {
    locked?: { id: number; name: string; at: string };
    archived?: { id: number; name: string; at: string };
    hidden?: { id: number; name: string; at: string };
  };
  lockedCells?: Record<string, boolean>;
  protections?: {
    rows?: Record<string, ProtectionOwner>;
    columns?: Record<string, ProtectionOwner>;
    cells?: Record<string, ProtectionOwner>;
  };
  mergedCells?: MergedCellRange[];
  advancedFilter?: AdvancedFilterConfig;
  univerSheetData?: unknown;
  univerStyles?: unknown;
}

export interface ProtectionOwner {
  ownerId: number;
  ownerName: string;
  readonlyUserIds?: number[];
  readonlyDepartmentIds?: number[];
  editableUserIds?: number[];
  editableDepartmentIds?: number[];
  viewHiddenUserIds?: number[];
  viewHiddenDepartmentIds?: number[];
  lockEditing?: boolean;
  hidden?: boolean;
  protectedAt: string;
}

export interface ProtectionInfo {
  scope: "row" | "column" | "cell";
  key: string;
  row_index?: number;
  column_key?: string;
  owner_id: number;
  owner_name: string;
  readonly_user_ids?: number[];
  readonly_department_ids?: number[];
  editable_user_ids?: number[];
  editable_department_ids?: number[];
  view_hidden_user_ids?: number[];
  view_hidden_department_ids?: number[];
  lock_editing: boolean;
  hidden?: boolean;
  hide_formula?: boolean;
  can_edit: boolean;
  masked_for_current_user: boolean;
  formula_hidden_for_current_user?: boolean;
  protected_at: string;
}

export interface ProtectionSnapshot {
  rows: ProtectionInfo[];
  columns: ProtectionInfo[];
  cells: ProtectionInfo[];
}

export interface MergedCellRange {
  startRow: number;
  endRow: number;
  startCol: string;
  endCol: string;
}

export type FilterOperator =
  | "contains"
  | "equals"
  | "not_equals"
  | "starts_with"
  | "ends_with"
  | "greater_than"
  | "greater_or_equal"
  | "less_than"
  | "less_or_equal"
  | "is_empty"
  | "is_not_empty";

export interface FilterRule {
  id: string;
  columnKey: string;
  operator: FilterOperator;
  value?: string;
}

export interface SortRule {
  id: string;
  columnKey: string;
  direction: "asc" | "desc";
}

export interface AdvancedFilterConfig {
  match: "all" | "any";
  rules: FilterRule[];
  sorts: SortRule[];
  columnFilters?: Record<string, string[]>;
}

export interface ColumnDef {
  key: string;
  name: string;
  type:
    | "text"
    | "number"
    | "currency"
    | "percentage"
    | "formula"
    | "date"
    | "select"
    | "checkbox"
    | "image";
  width?: number;
  required?: boolean;
  validation?: Record<string, unknown>;
  formula?: string;
  options?: string[];
  optionColors?: Record<
    string,
    { backgroundColor?: string; textColor?: string }
  >;
  searchable?: boolean;
  currencyCode?: string;
  currencySource?: string;
}

export interface CellStyle {
  textColor?: string;
  backgroundColor?: string;
}

export interface CellRecord {
  value?: unknown;
  style?: CellStyle;
}

export interface Row {
  id: number;
  sheet_id: number;
  row_index: number;
  data: Record<string, unknown>;
  created_by?: number;
  updated_by?: number;
  created_at: string;
  updated_at: string;
}

export interface CellUpdate {
  sheet_id: number;
  row: number;
  col: string;
  value: unknown;
}

export interface PermissionMatrix {
  sheet: {
    canView: boolean;
    canEdit: boolean;
    canDelete: boolean;
    canExport: boolean;
  };
  defaultPermission?: string;
  rows: Record<string, string>;
  columns: Record<string, string>;
  cells: Record<string, string>;
  departmentOverrides: ScopedPermissionLayer;
  userOverrides: ScopedPermissionLayer;
  explicitUserSheetRule?: boolean;
}

export interface ScopedPermissionLayer {
  rows: Record<string, string>;
  columns: Record<string, string>;
  cells: Record<string, string>;
}

export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

export interface ApiResponse<T = unknown> {
  code: number;
  message: string;
  data?: T;
}

export interface PageData<T> {
  list: T[];
  total: number;
  page: number;
  size: number;
}

export interface WSMessage {
  type: string;
  sheetId?: number;
  channelId?: number;
  messageId?: number;
  orderId?: number;
  row?: number;
  col?: string;
  value?: unknown;
  changes?: CellUpdate[];
  afterRow?: number;
  userId?: number;
  username?: string;
  clientId?: string;
  state?: "viewing" | "selected" | "editing";
  presence?: SheetPresenceEntry[];
}

export interface SheetPresenceEntry {
  userId: number;
  username: string;
  clientId: string;
  state: "viewing" | "selected" | "editing";
  row?: number;
  col?: string;
}

export interface Folder {
  id: number;
  name: string;
  parent_id: number | null;
  owner_id: number;
  owner_name?: string;
  access_level?: "view" | "edit" | "owner" | "admin";
  can_write?: boolean;
  can_manage?: boolean;
  deleted_at?: string;
  deleted_by_id?: number;
  deleted_by_name?: string;
  created_at: string;
  updated_at: string;
}

export interface FolderShareUser {
  id: number;
  username: string;
  email: string;
  access_level: "view" | "edit";
}

export interface FolderContents {
  folders: Folder[];
  workbooks: Workbook[];
}

export interface FolderOption {
  id: number;
  name: string;
  path: string;
  parent_id?: number | null;
  owner_id: number;
  can_write: boolean;
}

export interface RecycleBinContents {
  folders: Folder[];
  workbooks: Workbook[];
  trade_orders: DeletedTradeOrder[];
  trade_payment_proofs: DeletedTradePaymentProof[];
  retention_days: number;
}

export interface DeletedTradePaymentProof {
  id: number;
  order_id: number;
  order_no: string;
  order_title: string;
  quote_id: number;
  quote_round_no: number;
  attachment_id: number;
  attachment_url: string;
  thumbnail_url: string;
  filename: string;
  mime_type: string;
  size: number;
  note: string;
  uploaded_by: number;
  uploaded_by_name: string;
  deleted_at?: string;
  deleted_by_id?: number;
  deleted_by_name: string;
  created_at: string;
}

export interface DeletedTradeOrder {
  id: number;
  order_no: string;
  title: string;
  stage: TradeStage;
  customer_name: string;
  customer_company: string;
  owner_id: number;
  owner_name: string;
  workbook_id?: number;
  workbook_name: string;
  item_count: number;
  supplier_quote_count: number;
  customer_quote_count: number;
  stage_event_count: number;
  inspection_photo_count: number;
  deleted_at?: string;
  deleted_by_id?: number;
  deleted_by_name?: string;
  created_at: string;
  updated_at: string;
}

export interface GalleryDirectory {
  id: number;
  name: string;
  owner_id: number;
  owner_name?: string;
  channel_id?: number | null;
  visibility: "private" | "channel" | "public";
  can_manage: boolean;
  can_edit: boolean;
  created_at: string;
  updated_at: string;
}

export interface GalleryDirectoryAccess {
  directory_id: number;
  visibility: "private" | "channel" | "public";
  view_user_ids: number[];
  edit_user_ids: number[];
}

export interface GalleryImage {
  id: number;
  filename: string;
  mime_type: string;
  size: number;
  uploader_id: number;
  uploader_name?: string;
  created_at: string;
  url: string;
  thumbnail_url?: string;
  can_manage: boolean;
  linked_skus?: string[];
  linked_order_nos?: string[];
  ocr_status?: 'pending' | 'processing' | 'done' | 'manual' | 'failed' | 'filename_only' | string;
  ocr_skus?: string[];
  ocr_brand?: string;
  ocr_summary?: string;
  ocr_text?: string;
  ocr_model?: string;
  ocr_error?: string;
  ocr_updated_at?: string;
}

export interface GalleryOCRStatusSummary {
  total: number;
  indexed: number;
  pending: number;
  processing: number;
  failed: number;
  filename_only: number;
  vision_available: boolean;
  vision_model: string;
  queue_depth: number;
}

export interface GalleryImageOCRSearchResult {
  recognized_skus: string[];
  brand: string;
  summary: string;
  ocr_text: string;
  model_used: string;
  query_used: string;
  matches: GalleryImage[];
}

export interface Channel {
  id: number;
  name: string;
  description?: string;
  owner_id: number;
  owner_name?: string;
  avatar_attachment_id?: number | null;
  avatar_url?: string;
  channel_type: "group" | "ai_private";
  ai_assistant_id?: number | null;
  ai_assistant_name?: string;
  ai_assistant_count: number;
  member_count: number;
  is_pinned: boolean;
  pin_sort_order: number;
  custom_name?: string;
  remark?: string;
  is_muted?: boolean;
  is_archived?: boolean;
  manual_unread?: boolean;
  unread_count: number;
  last_message_id?: number | null;
  last_message_sender_id?: number | null;
  last_message_at?: string | null;
  last_message_preview?: string;
  last_message_sender_name?: string;
  whatsapp_chat_id?: string;
  linked_customer_id?: number | null;
  search_text?: string;
  can_manage: boolean;
  created_at: string;
  updated_at: string;
}

export interface ChannelMember {
  channel_id: number;
  user_id: number;
  username: string;
  email: string;
  avatar?: string;
  role: "owner" | "member";
  created_at: string;
}

export interface ChannelAIMember {
  channel_id: number;
  assistant_id: number;
  name: string;
  description: string;
  model: string;
  is_default: boolean;
  enabled: boolean;
  supports_vision: boolean;
  supports_files: boolean;
  created_at: string;
}

export interface ChannelMessage {
  id: number;
  channel_id: number;
  sender_id: number;
  sender_name?: string;
  sender_avatar?: string;
  sender_type: "user" | "ai" | "whatsapp";
  external_source?: string;
  external_message_id?: string;
  external_sender_name?: string;
  external_sender_address?: string;
  external_sender_avatar?: string;
  assistant_id?: number | null;
  assistant_name?: string;
  content: string;
  attachment_id?: number | null;
  attachment_url?: string;
  attachment_filename?: string;
  attachment_mime_type?: string;
  attachment_size?: number;
  linked_workbook_id?: number | null;
  linked_workbook_name?: string;
  linked_sheet_id?: number | null;
  linked_sheet_name?: string;
  linked_summary_id?: number | null;
  linked_summary_title?: string;
  forwarded_from_message_id?: number | null;
  reply_to_message_id?: number | null;
  reply_sender_id?: number | null;
  reply_sender_name?: string;
  reply_content?: string;
  reply_attachment_filename?: string;
  reply_recalled_at?: string | null;
  reply_external_message_id?: string;
  reply_snapshot_sender?: string;
  reply_snapshot_content?: string;
  recalled_at?: string | null;
  recalled_by?: number | null;
  edited_at?: string | null;
  translated_content?: string;
  translation_language?: string;
  translated_at?: string | null;
  staff_read_count: number;
  staff_read_names?: string;
  whatsapp_ack?: number | null;
  whatsapp_direction?: "inbound" | "outbound" | "";
  whatsapp_receipt_at?: string | null;
  reactions?: ChannelMessageReactionSummary[];
  created_at: string;
}

export interface ChannelMessageReactionSummary {
  emoji: string;
  count: number;
  reacted_by_me: boolean;
  users?: string[];
}

export interface ChannelBackup {
  id: number;
  source_channel_id?: number | null;
  source_channel_name: string;
  created_by?: number | null;
  created_by_name: string;
  filename: string;
  attachment_id: number;
  download_url: string;
  message_count: number;
  size: number;
  checksum?: string;
  snapshot_version: number;
  verified_at?: string | null;
  restore_count: number;
  last_restored_at?: string | null;
  created_at: string;
}

export interface ChannelBackupRestore {
  id: number;
  backup_id: number;
  target_channel_id?: number | null;
  target_channel_name: string;
  restored_by?: number | null;
  restored_by_name: string;
  message_count: number;
  created_at: string;
}

export interface WorkbookImportResult {
  workbook: Workbook;
  first_sheet_id: number;
  imported_rows: number;
  imported_sheets: number;
  attachment_id?: number;
  attachment_url?: string;
}

export interface WhatsAppSettings {
  enabled: boolean;
  auto_start: boolean;
  proxy_type: "none" | "http" | "https" | "socks5";
  proxy_host: string;
  proxy_port: number;
  proxy_username: string;
  proxy_password?: string;
  proxy_password_configured: boolean;
}

export interface WhatsAppStatus {
  status:
    | "disabled"
    | "unavailable"
    | "initializing"
    | "loading"
    | "qr"
    | "authenticated"
    | "ready"
    | "disconnected"
    | "auth_failure"
    | "error";
  qrDataUrl?: string;
  loadingPercent: number;
  loadingMessage?: string;
  account?: {
    wid?: string;
    pushname?: string;
    platform?: string;
  };
  lastError?: string;
  updatedAt?: string;
}

export interface WhatsAppAccount {
  id: number;
  user_id: number;
  username: string;
  email: string;
  enabled: boolean;
  auto_start: boolean;
  status: WhatsAppStatus["status"];
  whatsapp_id: string;
  display_name: string;
  phone_number: string;
  profile_pic_url: string;
  about: string;
  platform: string;
  last_error: string;
  last_connected_at?: string;
  created_at: string;
  updated_at: string;
  qr_data_url?: string;
  loading_percent: number;
  loading_message?: string;
}

export interface WhatsAppChat {
  id: string;
  name: string;
  isGroup: boolean;
  unreadCount: number;
  timestamp: number;
  pinned: boolean;
  archived: boolean;
  isMuted: boolean;
  profilePicUrl: string;
  about: string;
  description: string;
  participantCount: number;
  lastMessage: string;
  searchAliases?: string[];
}

export interface WhatsAppDirectMessage {
  id: string;
  chatId: string;
  fromMe: boolean;
  body: string;
  type: string;
  timestamp: number;
  hasMedia: boolean;
  ack?: number;
  senderName?: string;
  senderNumber?: string;
  quotedMessageId?: string;
  quotedMessageBody?: string;
  quotedMessageSenderName?: string;
  mediaUrl?: string;
  mediaDataUrl?: string;
  mediaFilename?: string;
  mediaMimetype?: string;
}

export interface WhatsAppContact {
  id: string;
  number: string;
  name: string;
  isBusiness?: boolean;
  isMyContact?: boolean;
  profilePicUrl?: string;
}

export interface WhatsAppResolvedChat {
  exists: boolean;
  chatId: string;
  number: string;
  name: string;
  profilePicUrl: string;
}

export interface WhatsAppChatParticipant {
  id: string;
  name: string;
  number?: string;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  profilePicUrl?: string;
}

export interface WhatsAppChatInfo {
  id: string;
  name: string;
  phone: string;
  isGroup: boolean;
  about: string;
  description: string;
  profilePicUrl: string;
  pinned: boolean;
  archived: boolean;
  isMuted: boolean;
  participantCount: number;
  participants: WhatsAppChatParticipant[];
}

export interface WhatsAppChannelLink {
  channel_id: number;
  whatsapp_account_id: number;
  whatsapp_user_id: number;
  whatsapp_username: string;
  whatsapp_display_name: string;
  whatsapp_chat_id: string;
  whatsapp_chat_name: string;
  whatsapp_chat_avatar_url: string;
  whatsapp_chat_about: string;
  whatsapp_is_group: boolean;
  whatsapp_participant_count: number;
  sync_inbound: boolean;
  sync_outbound: boolean;
  created_by: number;
  created_at: string;
  updated_at: string;
}

export interface WhatsAppHistorySyncResult {
  imported: number;
  skipped: number;
  total: number;
}

export interface WhatsAppContactSyncResult {
  created: number;
  skipped: number;
  failed: number;
  total: number;
  channel_ids: number[];
  errors?: string[];
}

export interface ChannelMessageSearchResult extends ChannelMessage {
  channel_name: string;
}

export interface ChannelAIAskResult {
  user_message: ChannelMessage;
  assistant_message: ChannelMessage;
  assistant_id: number;
  assistant_name: string;
  touched_sheet_ids?: number[];
  changed_sheet_ids?: number[];
  resources_changed?: boolean;
  pending_operations?: AISpreadsheetOperation[];
  pending_erp_plan?: AIERPPendingPlan;
}

export interface AIChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

export interface AIChatToolTrace {
  id?: string;
  name: string;
  label?: string;
  status: "running" | "success" | "error";
  args_preview?: string;
  duration_ms?: number;
  summary?: string;
  data?: unknown;
  touched_sheet_ids?: number[];
}

export interface AIChatResponse {
  assistant_id: number;
  assistant_name: string;
  reply: string;
  model: string;
  touched_sheet_ids?: number[];
  changed_sheet_ids?: number[];
  resources_changed?: boolean;
  pending_operations?: AISpreadsheetOperation[];
  pending_erp_plan?: AIERPPendingPlan;
  tool_traces?: AIChatToolTrace[];
}

/** One step of the streamed agent loop. Mirrors the backend AgentEvent. */
export type AIAgentEventType =
  | "agent_start"
  | "turn_start"
  | "message_delta"
  | "message_end"
  | "tool_start"
  | "tool_end"
  | "plan"
  | "turn_end"
  | "error"
  | "agent_end";

export interface AIAgentToolEvent {
  id: string;
  name: string;
  label?: string;
  status?: "running" | "success" | "error";
  args_preview?: string;
  duration_ms?: number;
  summary?: string;
  data?: unknown;
  touched_sheet_ids?: number[];
  changed_sheet_ids?: number[];
  resources_changed?: boolean;
}

export interface AIAgentEvent {
  type: AIAgentEventType;
  turn?: number;
  delta?: string;
  message_id?: string;
  tool?: AIAgentToolEvent;
  result?: AIChatResponse;
  error?: string;
}

export interface AIERPActionPreview {
  kind: string;
  title: string;
  description: string;
  target_label?: string;
  details?: string[];
  customer_id?: number;
  order_id?: number;
}

export interface AIERPPendingPlan {
  plan_token: string;
  summary: string;
  expires_at: string;
  action: AIERPActionPreview;
  warnings?: string[];
}

export interface AIERPApplyResult {
  action_kind: string;
  message: string;
  next_step?: string;
  customer_id?: number;
  order_id?: number;
  resources_changed: boolean;
}

export interface AIConfigStatus {
  configured: boolean;
  endpoint: string;
  model: string;
}

export interface AIAssistant {
  id: number;
  name: string;
  description: string;
  provider: "openai" | "openai_compatible";
  api_protocol: "responses" | "chat_completions";
  endpoint?: string;
  model: string;
  reasoning_effort: "auto" | "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
  has_api_key: boolean;
  system_prompt?: string;
  enabled: boolean;
  is_default: boolean;
  supports_vision: boolean;
  supports_files: boolean;
  supports_tools: boolean;
  created_by?: number;
  created_at?: string;
  updated_at?: string;
}

export interface AITradeOrderImportItem {
  sku: string;
  product_name: string;
  description: string;
  specification: string;
  quantity: number;
  unit: string;
  sales_unit_price: number;
  supplier_name: string;
  purchase_currency: string;
  purchase_unit_price: number;
}

export interface AITradeOrderImportDraft {
  import_id: string;
  raw_text: string;
  assistant_id?: number;
  model?: string;
  target_stage: TradeStage;
  shipping_address: string;
  payment_fee_amount: number;
  exchange_rate_cny: number;
  customer_id?: number;
  customer_query: string;
  customer_name: string;
  country: string;
  title: string;
  priority: "low" | "normal" | "high" | "urgent";
  currency: string;
  destination_country: string;
  payment_method: string;
  settlement_currency: string;
  settlement_amount: number;
  goods_amount: number;
  shipping_cost: number;
  total_amount: number;
  items: AITradeOrderImportItem[];
  warnings: string[];
  missing_fields: string[];
  confidence: number;
}

export interface AISummaryMetric {
  label: string;
  value: string;
  hint?: string;
}

export interface AISummarySection {
  title: string;
  body: string;
  bullets?: string[];
  table?: { columns: string[]; rows: string[][] };
}

export interface AISummarySource {
  workbook_id: number;
  workbook_name: string;
  sheet_names: string[];
  /** Sheets read, with the range when only part of a sheet was read. */
  sheets?: { sheet_id: number; sheet_name: string; range?: string }[];
}

export interface AISummaryContent {
  headline: string;
  overview: string;
  metrics: AISummaryMetric[];
  sections: AISummarySection[];
  sources: AISummarySource[];
}

export interface AISummaryPage {
  id: number;
  title: string;
  owner_id: number;
  owner_name?: string;
  assistant_id?: number;
  assistant_name?: string;
  source_workbook_ids: number[];
  content: AISummaryContent;
  created_at: string;
  updated_at: string;
}

export interface AISpreadsheetOperation {
  kind?:
    | "update_cell"
    | "insert_row"
    | "delete_row"
    | "insert_column"
    | "fill_formula"
    | "create_workbook"
    | "create_sheet"
    | "update_workbook"
    | "update_sheet_name"
    | "set_cell_format";
  sheet_id: number;
  sheet_name: string;
  row?: number;
  column_key?: string;
  column_name?: string;
  current_value?: unknown;
  value: unknown;
  reason?: string;
  row_values?: Record<string, unknown>;
  column_type?: string;
  insert_after_column_key?: string;
  start_row?: number;
  end_row?: number;
  formula_template?: string;
}

export interface AISpreadsheetPlanResponse {
  reply: string;
  model: string;
  operations: AISpreadsheetOperation[];
}

export interface SheetVersion {
  id: number;
  sheet_id: number;
  version_number: number;
  created_by?: number;
  created_by_name: string;
  source: string;
  summary: string;
  checksum?: string;
  change_count: number;
  restored_from_id?: number;
  restored_from_version?: number;
  created_at: string;
  updated_at: string;
  can_view_details: boolean;
  can_restore: boolean;
}

export interface SheetVersionCellChange {
  row: number;
  column: string;
  column_label?: string;
  old_value?: unknown;
  new_value?: unknown;
  kind: "added" | "modified" | "removed";
}

export interface SheetVersionFieldChange {
  field: string;
  old_value?: unknown;
  new_value?: unknown;
}

export interface SheetVersionDiff {
  version: SheetVersion;
  changed_cells: number;
  added_rows: number;
  removed_rows: number;
  modified_rows: number;
  field_changes: SheetVersionFieldChange[];
  cell_changes: SheetVersionCellChange[];
  cell_changes_limited: boolean;
  column_labels?: Record<string, string>;
}

export interface OperationLog {
  id: number;
  user_id?: number;
  username: string;
  sheet_id?: number;
  sheet_name: string;
  workbook_id?: number;
  workbook_name: string;
  resource_type: string;
  resource_id?: number;
  row_index?: number;
  column_key?: string;
  action: string;
  source: string;
  summary: string;
  old_value?: unknown;
  new_value?: unknown;
  metadata?: Record<string, unknown>;
  request_id?: string;
  ip_address?: string;
  user_agent?: string;
  created_at: string;
}

export type AutomationTriggerType = "cell_change" | "schedule" | "manual";
export type AutomationRunStatus =
  | "running"
  | "waiting_approval"
  | "completed"
  | "rejected"
  | "failed"
  | "cancelled";
export type AutomationConditionOperator =
  | "eq"
  | "neq"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "contains"
  | "not_contains"
  | "is_empty"
  | "not_empty"
  | "in"
  | "regex";

export interface AutomationCondition {
  column: string;
  operator: AutomationConditionOperator;
  value?: unknown;
}

export interface AutomationApprovalStep {
  name: string;
  user_ids: number[];
  department_ids: number[];
  required_approvals: number;
}

export interface AutomationApprovalRange {
  start_row?: number;
  end_row?: number;
  columns: string[];
}

export interface AutomationAction {
  type: "notify" | "channel_message" | "update_cell";
  title_template?: string;
  message_template?: string;
  recipient_type?: "owner" | "trigger_user" | "users_departments";
  user_ids?: number[];
  department_ids?: number[];
  channel_id?: number;
  send_whatsapp?: boolean;
  target_column?: string;
  value?: unknown;
  value_template?: string;
}

export interface AutomationRule {
  id: number;
  name: string;
  description: string;
  owner_id: number;
  owner_name: string;
  sheet_id?: number;
  sheet_name?: string;
  workbook_id?: number;
  workbook_name?: string;
  trigger_type: AutomationTriggerType;
  watched_columns: string[];
  cron_expr: string;
  timezone: string;
  condition_logic: "all" | "any";
  conditions: AutomationCondition[];
  approval_steps: AutomationApprovalStep[];
  approval_ranges: AutomationApprovalRange[];
  actions: AutomationAction[];
  hold_changes: boolean;
  enabled: boolean;
  last_triggered_at?: string;
  last_status?: AutomationRunStatus;
  last_message: string;
  next_run_at?: string;
  created_at: string;
  updated_at: string;
}

export interface AutomationTriggerContext {
  sheet_id?: number;
  row_index?: number;
  row_data?: Record<string, unknown>;
  changed_values?: Record<string, unknown>;
  changed_columns?: string[];
  field_labels?: Record<string, string>;
  pending_changes?: Array<{
    sheet_id: number;
    row: number;
    col: string;
    proposed_value: unknown;
    original_value: unknown;
  }>;
  triggered_at: string;
  metadata?: Record<string, unknown>;
}

export interface CellApprovalState {
  id: number;
  run_id: number;
  rule_id?: number;
  rule_name: string;
  sheet_id: number;
  row: number;
  col: string;
  status: "pending" | "approved" | "rejected" | "failed" | "cancelled";
  proposed_value?: unknown;
  original_value?: unknown;
  submitted_by: number;
  submitted_by_name: string;
  related_data?: Record<string, unknown>;
  field_labels?: Record<string, string>;
  submitted_at: string;
  decided_at?: string;
  updated_at: string;
}

export interface CellUpdateResult {
  applied_changes: CellUpdate[];
  pending_states: CellApprovalState[];
  reverted_changes: CellUpdate[];
  computed_changes?: CellUpdate[];
}

export interface AutomationRun {
  id: number;
  rule_id?: number;
  rule_name: string;
  rule_snapshot: Omit<
    AutomationRule,
    | "description"
    | "owner_name"
    | "sheet_name"
    | "workbook_id"
    | "workbook_name"
    | "cron_expr"
    | "timezone"
    | "enabled"
    | "last_triggered_at"
    | "last_status"
    | "last_message"
    | "next_run_at"
    | "created_at"
    | "updated_at"
  >;
  trigger_type: AutomationTriggerType;
  status: AutomationRunStatus;
  triggered_by?: number;
  triggered_by_name?: string;
  sheet_id?: number;
  sheet_name?: string;
  workbook_id?: number;
  workbook_name?: string;
  row_index?: number;
  trigger_context: AutomationTriggerContext;
  current_step: number;
  result?: unknown;
  error_message: string;
  started_at: string;
  finished_at?: string;
  created_at: string;
  updated_at: string;
}

export interface ApprovalAssignee {
  user_id: number;
  username: string;
  avatar?: string;
  source_type: "user" | "department";
  source_id?: number;
  status: "pending" | "approved" | "rejected" | "cancelled";
  comment: string;
  decided_at?: string;
}

export interface ApprovalRequest {
  id: number;
  run_id: number;
  rule_name: string;
  step_index: number;
  name: string;
  status: "queued" | "pending" | "approved" | "rejected" | "cancelled";
  required_approvals: number;
  approved_count: number;
  assignees: ApprovalAssignee[];
  run?: AutomationRun;
  activated_at?: string;
  decided_at?: string;
  created_at: string;
  updated_at: string;
}

export interface AutomationRunLog {
  id: number;
  run_id: number;
  level: "info" | "warning" | "error";
  event: string;
  message: string;
  details?: unknown;
  created_at: string;
}

export interface AutomationRunDetail {
  run: AutomationRun;
  approvals: ApprovalRequest[];
  logs: AutomationRunLog[];
}

export interface UserNotification {
  id: number;
  user_id: number;
  notification_type: "automation" | "approval" | string;
  title: string;
  content: string;
  link_url: string;
  entity_type: string;
  entity_id?: number;
  metadata?: Record<string, unknown>;
  read_at?: string;
  created_at: string;
}

export interface TaskCenterSummary {
  pending_approvals: number;
  unread_erp_tasks: number;
  unread_system_notifications: number;
  unread_notifications: number;
}

export type TradeStage =
  | "inquiry"
  | "supplier_quote"
  | "quotation"
  | "purchase"
  | "receiving"
  | "inspection"
  | "packing"
  | "forwarder"
  | "shipment"
  | "completed"
  | "cancelled";

export interface TradeSupplier {
  id: number;
  supplier_code: string;
  owner_id: number;
  owner_name: string;
  name: string;
  website_name?: string;
  company_name: string;
  contact_name: string;
  phone: string;
  email: string;
  whatsapp: string;
  country: string;
  default_currency: string;
  payment_method: string;
  status: "active" | "inactive" | "blocked";
  notes: string;
  created_at: string;
  updated_at: string;
}

export type TradeShortageSettlement = "" | "refunded" | "credit";
export type TradePricingMode = "itemized" | "ordoro_bundled";
export type TradeDeliveryScope = "international" | "domestic";

export interface TradeCustomerCreditBalance {
  currency: string;
  balance: number;
}

export interface TradeCustomerCreditEntry {
  id: number;
  customer_id: number;
  order_id?: number;
  order_no?: string;
  order_item_id?: number;
  entry_type: "shortage_credit" | "order_apply" | "refund_payout" | "manual_adjust";
  currency: string;
  amount: number;
  note: string;
  created_by?: number;
  created_by_name?: string;
  created_at: string;
}

export interface TradeCustomerCreditLedger {
  customer_id: number;
  customer_name: string;
  balances: TradeCustomerCreditBalance[];
  entries: TradeCustomerCreditEntry[];
}

export interface TradeCustomer {
  id: number;
  customer_code: string;
  owner_id: number;
  owner_name: string;
  name: string;
  company_name: string;
  country: string;
  region: string;
  contact_name: string;
  email: string;
  phone: string;
  source:
    | "manual"
    | "whatsapp"
    | "email"
    | "website"
    | "exhibition"
    | "referral"
    | "marketplace"
    | "other";
  status: "lead" | "active" | "inactive" | "blocked";
  cooperation_stage?: "unconverted" | "cooperating";
  first_order_at?: string | null;
  confirmed_order_count?: number;
  quote_count?: number;
  customer_level: "A" | "B" | "C";
  whatsapp_account_id?: number;
  whatsapp_chat_id: string;
  whatsapp_chat_name: string;
  avatar_url: string;
  channel_id?: number;
  tags: string[];
  notes: string;
  order_count: number;
  open_order_count: number;
  credit_balances?: TradeCustomerCreditBalance[];
  integration_warning?: string;
  created_at: string;
  updated_at: string;
}

export interface TradeCustomerDeleteRequest {
  id: number;
  customer_id: number;
  customer_code: string;
  customer_name: string;
  customer_company: string;
  requested_by?: number;
  requester_name: string;
  reason: string;
  status: "pending" | "approved" | "rejected" | "cancelled";
  decided_by?: number;
  decider_name: string;
  decision_comment: string;
  requested_at: string;
  decided_at?: string;
  updated_at: string;
}

export interface TradeOrderItem {
  id: number;
  order_id: number;
  line_no: number;
  sku: string;
  product_name: string;
  description: string;
  specification: string;
  quantity: number;
  unit: string;
  target_price: number;
  quoted_price: number;
  supplier_name: string;
  supplier_website_name?: string;
  supplier_link?: string;
  purchase_currency: string;
  purchase_price: number;
  weight_kg?: number;
  source_callable_quote_id?: number | null;
  received_quantity: number;
  accepted_quantity: number;
  packed_quantity: number;
  carton_count: number;
  hs_code: string;
  gross_weight: number;
  net_weight: number;
  status: string;
  workflow_data?: Record<string, unknown>;
  freight_amount?: number;
  cancelled_quantity?: number;
  cancel_settlement?: TradeShortageSettlement;
  cancel_freight_refund?: number;
  cancel_reason?: string;
  images?: TradeItemImage[];
  created_at: string;
  updated_at: string;
}

export interface TradeItemImage {
  id: number;
  order_item_id: number;
  attachment_id: number;
  url: string;
  thumbnail_url: string;
  filename: string;
  source: "inquiry" | "inspection";
}

export interface TradeQuoteHistoryRecord {
  quote_id: number;
  /** The product was quoted but not bought in that round. */
  declined?: boolean;
  freight_amount?: number;
  weight_kg?: number;
  round_no: number;
  status: string;
  order_id: number;
  order_no: string;
  order_title: string;
  order_stage: string;
  customer_id: number;
  customer_name: string;
  owner_name: string;
  order_item_id: number;
  sku: string;
  product_name: string;
  specification: string;
  quantity: number;
  unit: string;
  currency: string;
  unit_price: number;
  amount: number;
  quoted_at: string;
  images: TradeItemImage[];
  supplier_name?: string;
  purchase_currency?: string;
  purchase_price?: number;
  exchange_rate_cny?: number;
  profit_margin_percent?: number;
  unit_cost_cny?: number;
  unit_price_cny?: number;
  unit_profit_cny?: number;
  profit_margin?: number;
  cost_complete?: boolean;
}

export interface TradeQuoteHistory {
  can_view_cost: boolean;
  can_view_sell_price?: boolean;
  can_view_profit?: boolean;
  records: TradeQuoteHistoryRecord[];
}

export type TradeQuoteFollowupChannel = "whatsapp" | "email" | "wechat" | "phone" | "other";

export type TradeQuoteFollowupStatus =
  | "following"
  | "sent_quote"
  | "negotiating"
  | "high_intent"
  | "on_hold"
  | "won"
  | "lost";

export interface TradeQuoteFollowup {
  id: number;
  order_id: number;
  quote_round_id?: number;
  channel: TradeQuoteFollowupChannel;
  status: TradeQuoteFollowupStatus;
  content: string;
  next_followup_at?: string;
  created_by: number;
  created_by_name: string;
  created_at: string;
}

export interface TradeSupplierQuoteHistoryRecord {
  record_key: string;
  source: "supplier_quote" | "order_purchase";
  order_id: number;
  order_no: string;
  order_stage: TradeStage;
  order_item_id: number;
  sku: string;
  product_name: string;
  specification: string;
  quantity: number;
  unit: string;
  supplier_id?: number;
  supplier_name: string;
  supplier_website_name?: string;
  supplier_link?: string;
  supplier_code?: string;
  currency: string;
  unit_price: number;
  quote_currency?: string;
  quoted_unit_price?: number;
  weight_kg?: number;
  salesperson_id?: number | null;
  salesperson_name?: string;
  moq?: number;
  lead_time_days?: number;
  is_selected: boolean;
  notes?: string;
  quoted_at: string;
  images: TradeItemImage[];
}

export interface TradeSupplierQuoteHistoryResponse {
  records: TradeSupplierQuoteHistoryRecord[];
}

export interface TradeOrderStageEvent {
  id: number;
  order_id: number;
  from_stage: TradeStage | "";
  to_stage: TradeStage;
  actor_id?: number;
  actor_name: string;
  note: string;
  snapshot?: Record<string, unknown>;
  created_at: string;
}

export type TradeQuoteAdjustMode =
  | "initial"
  | "supplier_bargain_keep_price"
  | "cut_margin_only"
  | "supplier_bargain_keep_margin"
  | "both_cut";

export interface TradeSupplierQuote {
  id: number;
  order_id: number;
  order_item_id: number;
  line_no: number;
  sheet_row_index: number;
  supplier_id?: number;
  supplier_code: string;
  supplier_name: string;
  supplier_website_name?: string;
  supplier_link?: string;
  salesperson_id?: number | null;
  salesperson_name?: string;
  sku: string;
  product_name: string;
  quantity?: number;
  currency: string;
  unit_price: number;
  quote_currency?: string;
  exchange_rate?: number;
  markup_percent?: number;
  quoted_unit_price?: number;
  profit_unit_cny?: number;
  profit_total_cny?: number;
  weight_kg?: number;
  round_no?: number;
  parent_quote_id?: number | null;
  adjust_mode?: TradeQuoteAdjustMode | string;
  sheet_synced_binding_id?: number | null;
  sheet_synced_row?: number;
  moq: number;
  lead_time_days: number;
  valid_until?: string;
  is_selected: boolean;
  notes: string;
  created_by: number;
  created_by_name: string;
  created_at: string;
  updated_at: string;
}

export type TradeCustomerQuoteStatus =
  "draft" | "sent" | "negotiating" | "accepted" | "rejected" | "superseded";

export interface TradeCustomerQuoteItem {
  order_item_id: number;
  line_no: number;
  sku: string;
  product_name: string;
  quantity: number;
  unit: string;
  unit_price: number;
  amount: number;
  margin_percent?: number;
  freight_amount?: number;
  /** Weight of one unit in kg. */
  weight_kg?: number;
  /** Quoted but not bought by the customer. */
  declined?: boolean;
}

export interface TradeCustomerQuoteRound {
  id: number;
  order_id: number;
  round_no: number;
  currency: string;
  status: TradeCustomerQuoteStatus;
  goods_amount: number;
  exchange_rate_cny: number;
  profit_margin_percent: number;
  freight_mode: "customer_forwarder" | "quoted";
  freight_amount: number;
  total_amount: number;
  total_amount_cny: number;
  items: TradeCustomerQuoteItem[];
  customer_feedback: string;
  notes: string;
  payment_status: "unpaid" | "partial" | "paid";
  payment_currency: string;
  paid_amount: number;
  payment_proofs?: TradePaymentProof[];
  pi_bank_details_image_attachment_id?: number;
  pi_bank_details_image_url?: string;
  pi_seller_profile?: TradePISellerProfile;
  created_by: number;
  created_by_name: string;
  sent_at?: string;
  created_at: string;
  updated_at: string;
}

export interface TradePISellerProfile {
  company_name: string;
  address: string;
  contact_name: string;
  phone: string;
  email: string;
  tax_id: string;
}

export interface TradeShipment {
  order_id: number;
  booking_no: string;
  carrier: string;
  vessel_flight: string;
  etd?: string;
  eta?: string;
  bl_no: string;
  shipping_status: string;
  forwarder_hub?: string;
  forwarder_name?: string;
  forwarder_status?: string;
  domestic_carrier?: string;
  domestic_tracking_no?: string;
  forwarder_sent_at?: string;
  forwarder_received_at?: string;
  forwarder_notes?: string;
  actual_freight_currency: string;
  actual_freight_amount: number;
  actual_freight_to_cny_rate: number;
  actual_freight_notes: string;
  actual_freight_confirmed?: boolean;
  notes: string;
  updated_at: string;
}

export interface TradeInspectionPhoto {
  id: number;
  order_id: number;
  order_item_id?: number;
  order_item_line_no?: number;
  sku: string;
  attachment_id: number;
  attachment_url: string;
  thumbnail_url: string;
  filename: string;
  note: string;
  photo_category?: "product" | "packing";
  uploaded_by: number;
  uploaded_by_name: string;
  gallery_directory_id?: number;
  created_at: string;
}

export interface TradePaymentProof {
  id: number;
  order_id: number;
  quote_id: number;
  attachment_id: number;
  attachment_url: string;
  thumbnail_url: string;
  filename: string;
  mime_type: string;
  size: number;
  note: string;
  uploaded_by: number;
  uploaded_by_name: string;
  gallery_directory_id?: number;
  created_at: string;
}

export interface TradePackingGroupItem {
  order_item_id: number;
  line_no: number;
  sku: string;
  product_name: string;
  quantity: number;
}

export interface TradePackingGroup {
  id: number;
  order_id: number;
  group_no: number;
  length_cm: number;
  width_cm: number;
  height_cm: number;
  weight_kg: number;
  volumetric_weight_kg: number;
  copies: number;
  items: TradePackingGroupItem[];
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface TradeParcelBox {
  group_no: number;
  copies: number;
}

/** One consignment of an order: a carrier and tracking number with some boxes. */
export interface TradeParcel {
  id: number;
  order_id: number;
  parcel_no: number;
  forwarder_hub?: string;
  carrier: string;
  tracking_no: string;
  shipping_status: string;
  ship_date?: string;
  actual_freight_currency: string;
  actual_freight_amount: number;
  actual_freight_to_cny_rate: number;
  boxes: TradeParcelBox[];
  notes: string;
  updated_at: string;
}

export interface TradePositionMember {
  user_id: number;
  username: string;
  avatar: string;
}

export interface TradePosition {
  id: number;
  code: string;
  name: string;
  description: string;
  stage: TradeStage;
  sort_order: number;
  enabled: boolean;
  members: TradePositionMember[];
}

export interface TradePricingConfig {
  default_usd_cny_rate: number;
  default_markup_percent: number;
  monthly_exchange_rates: Record<string, Record<string, number>>;
  allow_sales_sku_lookup: boolean;
}

export interface TradeSettings {
  payment_methods: string[];
  payment_record_permissions: TradePaymentRecordPermission[];
  pi_profile: TradePIProfile;
  modules?: TradeModules;
  owner_visibility?: TradeOwnerVisibility;
  pricing_config?: TradePricingConfig;
}

/** What the salesperson who owns an order may see of later stages. */
export interface TradeOwnerVisibility {
  receiving: boolean;
  inspection: boolean;
  packing: boolean;
  forwarder?: boolean;
}

export interface TradeModules {
  quotation: boolean;
  purchase: boolean;
  receiving: boolean;
  inspection: boolean;
  packing: boolean;
  forwarder?: boolean;
  shipment: boolean;
  show_legacy_stages?: boolean;
  settlement_start_day?: number;
}

export type TradePaymentRecordAccess = "none" | "own" | "all";

export interface TradePaymentRecordPermission {
  user_id: number;
  access: TradePaymentRecordAccess;
}

export interface TradePIProfile {
  company_name: string;
  address: string;
  contact_name: string;
  phone: string;
  email: string;
  tax_id: string;
  bank_name: string;
  bank_address: string;
  account_name: string;
  account_number: string;
  swift_code: string;
  beneficiary_address: string;
  bank_details_image_attachment_id?: number;
  bank_details_image_url?: string;
  default_notes: string;
}

export interface TradeAccessProfile {
  user_id: number;
  is_admin: boolean;
  is_manager: boolean;
  position_codes: string[];
  position_names: string[];
  allowed_stages: TradeStage[];
  can_view_all_orders: boolean;
  can_view_order_progress: boolean;
  can_view_customers: boolean;
  can_create_customers: boolean;
  can_create_orders: boolean;
  can_view_suppliers: boolean;
  can_manage_suppliers: boolean;
  can_view_boss_panel?: boolean;
  can_view_profit?: boolean;
  can_view_customer_pricing?: boolean;
  can_view_supplier_pricing?: boolean;
  is_procurement_only?: boolean;
  payment_record_access: TradePaymentRecordAccess;
  scope_label: string;
}

export interface TradeOrderAccess {
  scope_label: string;
  can_view_customer: boolean;
  can_view_customer_contact: boolean;
  can_view_customer_pricing: boolean;
  can_view_supplier: boolean;
  can_view_supplier_pricing: boolean;
  can_view_incoming_tracking?: boolean;
  can_view_receiving: boolean;
  can_view_inspection: boolean;
  can_view_packing: boolean;
  can_view_forwarder?: boolean;
  can_view_shipment: boolean;
  can_view_profit: boolean;
  can_view_timeline: boolean;
  can_add_items: boolean;
  can_view_payment_records: boolean;
  can_view_all_payment_records: boolean;
  can_upload_payment_proofs: boolean;
  can_manage_payment_status: boolean;
  can_view_pi: boolean;
  can_generate_pi: boolean;
  can_manage_item_images: boolean;
  can_manage_inspection_photos?: boolean;
  can_edit_freight_cost?: boolean;
  can_supplement_profit?: boolean;
  can_manage_followups?: boolean;
  can_edit_supplier_quotes?: boolean;
  can_edit_procurement?: boolean;
}

export type TradePurchaseStatus = "待采购" | "部分采购" | "已采购" | "没买到";

export interface TradeProcurementItemUpdate {
  order_item_id: number;
  supplier_name?: string;
  supplier_website_name?: string;
  supplier_link?: string;
  purchase_currency?: string;
  purchase_price?: number;
  purchased_qty?: number;
  purchase_status?: TradePurchaseStatus;
  cost_exchange_rate?: number;
  weight_kg?: number;
  supplier_carrier?: string;
  supplier_tracking_no?: string;
  purchase_order_no?: string;
  purchase_date?: string;
  expected_arrival_date?: string;
  purchase_note?: string;
  shortage_alert?: boolean;
  shortage_note?: string;
  auto_create_supplier?: boolean;
}

export interface BatchTradeProcurementItemRef {
  order_id: number;
  order_item_id: number;
  supplier_name?: string;
  supplier_website_name?: string;
  supplier_link?: string;
  purchase_currency?: string;
  purchase_price?: number;
  purchased_qty?: number;
  purchase_status?: TradePurchaseStatus;
  weight_kg?: number;
  supplier_carrier?: string;
  supplier_tracking_no?: string;
  purchase_order_no?: string;
  purchase_date?: string;
  expected_arrival_date?: string;
  purchase_note?: string;
}

export interface BatchTradeProcurementResult {
  updated_items: number;
  updated_orders: number;
  advanced_orders: number;
  created_suppliers?: TradeSupplier[];
  skipped?: string[];
}

export interface TradeProcurementQueueSummary {
  total_orders: number;
  pending_sourcing_orders: number;
  pending_sourcing_items: number;
  pending_purchase_orders: number;
  pending_purchase_items: number;
  partial_purchase_items: number;
  rework_orders: number;
  arrival_shortage_orders: number;
  arrival_shortage_items: number;
  missing_cost_orders: number;
  missing_cost_items: number;
  shortage_alert_items: number;
}

export interface TradeProcurementQueueResponse {
  summary: TradeProcurementQueueSummary;
  orders: TradeOrder[];
}

export interface TradeOrderMissingField {
  code: string;
  label: string;
  count?: number;
}

export interface TradeOrderProfitCheck {
  complete: boolean;
  missing_fields?: TradeOrderMissingField[];
  can_supplement: boolean;
}

export interface TradeProfitLine {
  order_item_id: number;
  line_no: number;
  sku: string;
  product_name: string;
  original_quantity?: number;
  cancelled_quantity?: number;
  cancel_settlement?: TradeShortageSettlement;
  quantity: number;
  sales_unit_price: number;
  revenue: number;
  freight_amount?: number;
  purchase_currency: string;
  purchase_unit_price: number;
  cost_exchange_rate: number;
  purchase_cost: number;
  profit_amount: number;
  profit_margin: number;
  cost_complete: boolean;
}

export interface TradeProfitSummary {
  pricing_mode?: TradePricingMode;
  ordoro_gross_amount?: number;
  currency: string;
  revenue: number;
  goods_revenue: number;
  freight_revenue: number;
  fee_revenue?: number;
  gross_payment?: number;
  credit_applied?: number;
  cash_due?: number;
  shortage_refunded?: number;
  shortage_credited?: number;
  total_quantity?: number;
  effective_quantity?: number;
  cancelled_quantity?: number;
  product_cost: number;
  product_cost_cny?: number;
  actual_freight_cost: number;
  additional_cost: number;
  additional_cost_cny?: number;
  total_cost: number;
  goods_profit: number;
  freight_profit: number;
  profit_amount: number;
  profit_margin: number;
  exchange_rate_cny: number;
  revenue_cny: number;
  total_cost_cny: number;
  profit_amount_cny: number;
  freight_revenue_cny: number;
  freight_cost_cny: number;
  freight_profit_cny: number;
  cost_complete: boolean;
  cny_complete: boolean;
  finalized: boolean;
  warnings: string[];
  additional_cost_notes: string;
  lines?: TradeProfitLine[];
}

export interface TradeBossCurrencySummary {
  currency: string;
  order_count: number;
  revenue: number;
  goods_revenue: number;
  freight_revenue: number;
  fee_revenue?: number;
  product_cost: number;
  actual_freight_cost: number;
  additional_cost: number;
  total_cost: number;
  freight_profit: number;
  profit_amount: number;
  profit_margin: number;
  shortage_refunded?: number;
  shortage_credited?: number;
  credit_applied?: number;
}

export interface TradeBossOrderItemSummary {
  id?: number;
  order_item_id: number;
  line_no: number;
  sku: string;
  product_name: string;
  specification?: string;
  quantity: number;
  unit: string;
  sales_unit_price: number;
  revenue: number;
  revenue_cny: number;
  revenue_allocated?: boolean;
  supplier_name?: string;
  purchase_currency?: string;
  purchase_unit_price: number;
  purchase_cost_cny: number;
  profit_cny: number;
  profit_margin: number;
  cost_complete: boolean;
}

export interface TradeBossSalespersonSummary {
  owner_id: number;
  owner_name: string;
  sales_orders: number;
  completed_orders: number;
  finalized_orders: number;
  incomplete_orders: number;
  loss_orders?: number;
  low_margin_orders?: number;
  ai_imported_orders: number;
  distinct_skus: number;
  total_quantity: number;
  revenue_cny: number;
  goods_revenue_cny?: number;
  freight_revenue_cny?: number;
  fee_revenue_cny?: number;
  product_cost_cny: number;
  freight_cost_cny: number;
  additional_cost_cny?: number;
  total_cost_cny: number;
  freight_profit_cny?: number;
  profit_amount_cny: number;
  shortage_refunded_cny?: number;
  shortage_credited_cny?: number;
  previous_profit_cny?: number;
  previous_revenue_cny?: number;
  avg_order_profit_cny?: number;
  profit_margin: number;
  profit_share_pct: number;
}

export interface TradeBossOrderSummary {
  id: number;
  order_no: string;
  title: string;
  customer_id?: number;
  customer_name: string;
  owner_id?: number;
  owner_name: string;
  stage: TradeStage;
  source?: string;
  ordoro_order_number?: string;
  pricing_mode?: string;
  ordoro_gross_amount?: number;
  exchange_rate_cny?: number;
  ai_import_id?: string;
  ai_import_note?: string;
  deal_date?: string;
  settlement_month?: string;
  currency: string;
  revenue: number;
  goods_revenue: number;
  freight_revenue: number;
  fee_revenue?: number;
  fee_revenue_cny?: number;
  product_cost_cny?: number;
  freight_cost_cny?: number;
  additional_cost?: number;
  additional_cost_cny?: number;
  total_cost: number;
  actual_freight_cost: number;
  freight_profit: number;
  profit_amount: number;
  profit_margin: number;
  revenue_cny: number;
  total_cost_cny: number;
  profit_amount_cny: number;
  freight_profit_cny: number;
  credit_applied?: number;
  cash_due?: number;
  shortage_refunded?: number;
  shortage_credited?: number;
  cancelled_quantity?: number;
  cost_complete: boolean;
  cny_complete: boolean;
  finalized: boolean;
  warnings: string[];
  items?: TradeBossOrderItemSummary[];
  completed_at: string;
  updated_at: string;
  trend_key?: string;
}

export interface TradeBossPeriodSummary {
  sales_orders?: number;
  sales_revenue_cny?: number;
  sales_missing_rate_orders?: number;
  completed_orders: number;
  finalized_orders: number;
  incomplete_orders: number;
  profitable_orders: number;
  loss_orders: number;
  low_margin_orders?: number;
  freight_loss_orders?: number;
  revenue_cny: number;
  goods_revenue_cny: number;
  bundled_revenue_cny?: number;
  freight_revenue_cny: number;
  fee_revenue_cny: number;
  product_cost_cny: number;
  freight_cost_cny: number;
  additional_cost_cny: number;
  total_cost_cny: number;
  profit_amount_cny: number;
  profit_margin: number;
  average_profit_cny: number;
  shortage_refunded_cny?: number;
  shortage_credited_cny?: number;
  credit_applied_cny?: number;
  finalized_revenue_share_pct?: number;
}

export interface TradeBossTrendPoint {
  key: string;
  label: string;
  sales_orders?: number;
  sales_revenue_cny?: number;
  completed_orders: number;
  finalized_orders: number;
  revenue_cny: number;
  total_cost_cny: number;
  profit_amount_cny: number;
  profit_margin: number;
}

export interface TradeBossBreakdown {
  key: string;
  label: string;
  orders: number;
  quantity?: number;
  revenue_cny: number;
  cost_cny: number;
  profit_amount_cny: number;
  profit_margin: number;
}

export type TradeBossPeriod = "month" | "year";

export interface TradeBossPipelineStage {
  stage: TradeStage;
  label: string;
  orders: number;
  revenue_cny: number;
  missing_cost_orders: number;
}

export interface TradeBossAnomalySummary {
  loss_orders: number;
  low_margin_orders: number;
  low_margin_threshold_pct: number;
  freight_loss_orders: number;
  incomplete_orders: number;
  missing_rate_orders: number;
  missing_rate_currencies?: string[];
}

export interface TradeBossCreditSummary {
  currency: string;
  customer_count: number;
  balance: number;
}

export interface TradeBossReport {
  period: TradeBossPeriod;
  year: number;
  month?: number;
  label: string;
  previous_label: string;
  start_date: string;
  end_date: string;
  summary: TradeBossPeriodSummary;
  previous: TradeBossPeriodSummary;
  trend: TradeBossTrendPoint[];
  monthly_trend?: TradeBossTrendPoint[];
  customers: TradeBossBreakdown[];
  owners: TradeBossBreakdown[];
  salespersons?: TradeBossSalespersonSummary[];
  products: TradeBossBreakdown[];
  bottom_products?: TradeBossBreakdown[];
  suppliers?: TradeBossBreakdown[];
  pipeline_stages?: TradeBossPipelineStage[];
  currencies: TradeBossCurrencySummary[];
  orders: TradeBossOrderSummary[];
  anomalies?: TradeBossAnomalySummary;
  customer_credits?: TradeBossCreditSummary[];
  active_orders: number;
  active_revenue_cny: number;
  active_missing_cost_orders?: number;
  total_orders: number;
  total_period_orders?: number;
  orders_truncated?: boolean;
  total_customers?: number;
  total_products?: number;
  total_suppliers?: number;
  available_years: number[];
}

export interface TradeOrder {
  id: number;
  order_no: string;
  customer_id: number;
  customer_name: string;
  customer_company: string;
  customer_avatar_url: string;
  owner_id: number;
  owner_name: string;
  title: string;
  stage: TradeStage;
  priority: "low" | "normal" | "high" | "urgent";
  inquiry_date: string;
  deal_date?: string;
  settlement_month?: string;
  shipping_address?: string;
  quote_deadline?: string;
  expected_ship_date?: string;
  currency: string;
  incoterm: string;
  destination_country: string;
  destination_port: string;
  payment_terms: string;
  payment_method: string;
  total_amount: number;
  quoted_goods_amount: number;
  quote_exchange_rate_cny: number;
  freight_mode: "customer_forwarder" | "quoted";
  quoted_freight_amount: number;
  actual_freight_currency: string;
  actual_freight_amount: number;
  actual_freight_to_cny_rate: number;
  actual_freight_notes: string;
  actual_freight_confirmed?: boolean;
  forwarder_hub?: string;
  forwarder_name?: string;
  forwarder_status?: string;
  domestic_carrier?: string;
  domestic_tracking_no?: string;
  forwarder_sent_at?: string;
  forwarder_received_at?: string;
  forwarder_notes?: string;
  shipping_carrier?: string;
  shipping_tracking_no?: string;
  shipping_status?: string;
  additional_cost_amount: number;
  additional_cost_notes: string;
  payment_fee_amount?: number;
  credit_applied_amount?: number;
  pricing_mode?: TradePricingMode;
  ordoro_gross_amount?: number;
  delivery_scope?: TradeDeliveryScope;
  channel_id?: number;
  notes: string;
  source: "manual" | "ai_import" | "excel_import" | "ordoro";
  import_key?: string;
  ordoro_order_number?: string;
  ordoro_account_user_id?: number;
  data_status: "ready" | "incomplete" | "importing";
  ai_import_id?: string;
  ai_source_text?: string;
  ai_missing_fields?: string[];
  ai_import_model?: string;
  label_width_mm: number;
  label_height_mm: number;
  label_paper_size: string;
  label_paper_width_mm: number;
  label_paper_height_mm: number;
  label_orientation: "portrait" | "landscape";
  label_margin_top_mm: number;
  label_margin_right_mm: number;
  label_margin_bottom_mm: number;
  label_margin_left_mm: number;
  label_gap_x_mm: number;
  label_gap_y_mm: number;
  label_content_scale: number;
  label_start_slot: number;
  label_offset_x_mm: number;
  label_offset_y_mm: number;
  sku_label_scene?: Record<string, unknown> | null;
  inspection_gallery_directory_id?: number;
  payment_gallery_directory_id?: number;
  rework_required: boolean;
  rework_reason: string;
  rework_count: number;
  item_count: number;
  sku_preview?: string;
  required_position_code: string;
  required_position_name: string;
  can_operate_stage: boolean;
  can_advance: boolean;
  can_return: boolean;
  next_stage?: TradeStage | "";
  prev_stage?: TradeStage | "";
  advance_blockers: string[];
  access?: TradeOrderAccess;
  stage_updated_at: string;
  created_at: string;
  updated_at: string;
  customer?: TradeCustomer;
  items?: TradeOrderItem[];
  events?: TradeOrderStageEvent[];
  supplier_quotes?: TradeSupplierQuote[];
  customer_quotes?: TradeCustomerQuoteRound[];
  inspection_photos?: TradeInspectionPhoto[];
  packing_groups?: TradePackingGroup[];
  shipment?: TradeShipment;
  parcels?: TradeParcel[];
  profit_summary?: TradeProfitSummary;
  profit_check?: TradeOrderProfitCheck;
  followup_status?: TradeQuoteFollowupStatus | "";
  next_followup_at?: string;
  last_followup_at?: string;
  last_followup_note?: string;
  followup_count?: number;
  lost_reason?: string;
  supplier_quote_count?: number;
  customer_quote_count?: number;
  followups?: TradeQuoteFollowup[];
}

export interface TradeSalespersonOption {
  id: number;
  username: string;
  display_name?: string;
  avatar?: string;
  position_codes?: string[];
}

export interface TradeProcurementQuoteImage {
  id: number;
  procurement_quote_id?: number;
  attachment_id: number;
  url: string;
  thumbnail_url: string;
  filename: string;
  sort_order?: number;
  created_at?: string;
}

export interface TradeProcurementQuote {
  id: number;
  quote_code: string;
  salesperson_id: number;
  salesperson_name: string;
  order_id?: number | null;
  order_no?: string;
  order_item_id?: number | null;
  supplier_quote_id?: number | null;
  sku: string;
  product_name: string;
  specification: string;
  quantity: number;
  unit: string;
  supplier_id?: number | null;
  supplier_name: string;
  supplier_website_name: string;
  supplier_link: string;
  cost_currency: string;
  cost_unit_price: number;
  exchange_rate?: number;
  markup_percent?: number;
  profit_unit_cny?: number;
  profit_total_cny?: number;
  callable_currency: string;
  callable_unit_price: number;
  weight_kg: number;
  moq?: number;
  lead_time_days?: number;
  valid_until?: string | null;
  internal_notes?: string;
  public_notes?: string;
  images: TradeProcurementQuoteImage[];
  created_by?: number;
  created_by_name?: string;
  updated_by?: number;
  created_at: string;
  updated_at: string;
}

/**
 * Zero-cost salesperson DTO returned by GET /api/trade/callable-quotes.
 * Intentionally omits supplier, cost, website, link, markup, profit, and internal notes.
 */
export interface TradeCallableQuote {
  id: number;
  quote_code: string;
  salesperson_id: number;
  salesperson_name: string;
  sku: string;
  product_name: string;
  specification: string;
  quantity: number;
  unit: string;
  callable_currency: string;
  callable_unit_price: number;
  weight_kg: number;
  moq?: number;
  lead_time_days?: number;
  valid_until?: string | null;
  public_notes?: string;
  images: TradeProcurementQuoteImage[];
  order_id?: number | null;
  order_no?: string;
  created_at: string;
  updated_at: string;
}

export interface TradeDashboard {
  customer_count: number;
  cooperating_customer_count?: number;
  unconverted_customer_count?: number;
  active_order_count: number;
  pending_quote_count: number;
  purchase_count: number;
  warehouse_count: number;
  forwarder_count?: number;
  forwarder_pending_count?: number;
  shipping_count: number;
  overdue_quote_count: number;
  completed_this_month: number;
  stage_counts: Partial<Record<TradeStage, number>>;
}

export type TradeDashboardSummary = TradeDashboard;

// ---------------------------------------------------------------------------
// XTLS / Mihomo outbound proxy
// ---------------------------------------------------------------------------

export interface ProxyNode {
  name: string
  type: string
  /** Latency in milliseconds; -1 means "not tested yet". */
  delay: number
  selected: boolean
}

export interface ProxyGroup {
  name: string
  type: string
  now: string
}

export interface ProxyStatus {
  core_available: boolean
  core_version: string
  core_endpoint: string
  core_error: string
  consumer_ok: boolean
  consumer_error: string
  enabled: boolean
  subscription_url: string
  subscription_name: string
  source_type: string
  selected_node: string
  selected_group: string
  proxy_ai: boolean
  proxy_whatsapp: boolean
  proxy_mail: boolean
  node_count: number
  group_count: number
  proxy_endpoint: string
  /** Mixed (HTTP + SOCKS5) port the core listens on. */
  mixed_port: number
  /** External controller port of the core. */
  controller_port: number
  /** True when the pushed config is written next to the core (survives restarts). */
  config_persisted: boolean
  last_error: string
  updated_at: string
  nodes?: ProxyNode[]
  groups?: ProxyGroup[]
}

export interface ProxySubscriptionInput {
  url: string
  payload: string
  name: string
}

export interface ProxyToggleInput {
  proxy_ai?: boolean
  proxy_whatsapp?: boolean
  proxy_mail?: boolean
}

export interface ProxyPortInput {
  mixed_port: number
}

export interface ProxyNodeResult {
  name: string
  delay: number
  error?: string
}

export interface TradeSettlementMonth {
  month: string;
  orders: number;
}

export interface TradeOrderSheetImage {
  name: string;
  size: number;
}

export interface TradeOrderSheetRow {
  row_number: number;
  customer_label: string;
  customer_name: string;
  country: string;
  deal_date: string;
  goods_amount: number;
  payment_fee: number;
  freight_amount: number;
  actual_freight_cny: number;
  actual_freight_note: string;
  shipping_address: string;
  tracking_numbers: string[];
  notes: string;
  pi_no: string;
  images: TradeOrderSheetImage[];
  matched_customer_id?: number;
  matched_customer_name?: string;
  import_key: string;
  existing_order_id?: number;
  existing_order_no?: string;
  match_type?: string;
  match_reason?: string;
  existing_in_trash?: boolean;
  skip: boolean;
  skip_reason?: string;
  problems: string[];
}

export interface TradeOrderSheetPreview {
  file_name: string;
  sheet: string;
  sheets: string[];
  settlement_month: string;
  settlement_month_source: "filename" | "dates" | "today";
  currency: string;
  exchange_rate: number;
  rows: TradeOrderSheetRow[];
  warnings: string[];
}

export interface TradeOrderSheetImportResult {
  created: number;
  skipped: number;
  failed: number;
  rows: {
    row_number: number;
    status: "created" | "skipped" | "failed";
    order_id?: number;
    order_no?: string;
    message?: string;
  }[];
}

export interface TradeFreightPasteCandidate {
  order_id: number;
  order_no: string;
  ordoro_order_number?: string;
  customer_name: string;
  stage: TradeStage;
  deal_date?: string;
  currency: string;
  total_amount: number;
  ordoro_gross_amount?: number;
  items_summary: string;
  current_freight_amount: number;
  current_freight_currency: string;
  current_freight_notes?: string;
  current_tracking_no?: string;
  score: number;
  match_reason: string;
}

export interface TradeFreightPasteRow {
  row_number: number;
  customer_label?: string;
  deal_date?: string;
  sku?: string;
  quantity?: number;
  goods_amount?: number;
  total_amount?: number;
  order_no_hint?: string;
  tracking_no?: string;
  actual_freight_amount: number;
  actual_freight_currency: string;
  actual_freight_notes?: string;
  match_status: "matched" | "ambiguous" | "cancelled_order" | "unmatched" | "invalid";
  match_type?: string;
  match_reason?: string;
  matched_order_id?: number;
  matched_order_no?: string;
  matched_customer_name?: string;
  matched_stage?: TradeStage;
  matched_deal_date?: string;
  matched_items_summary?: string;
  current_freight_amount: number;
  current_freight_currency?: string;
  current_freight_notes?: string;
  current_tracking_no?: string;
  already_same: boolean;
  has_existing_freight: boolean;
  recommended_apply: boolean;
  candidates: TradeFreightPasteCandidate[];
}

export interface TradeFreightPastePreview {
  detected_format: string;
  format_label: string;
  currency: string;
  warnings: string[];
  summary: {
    total_rows: number;
    matched_count: number;
    ambiguous_count: number;
    cancelled_count: number;
    unmatched_count: number;
    already_same_count: number;
    ready_apply_count: number;
    ready_freight_cny: number;
  };
  rows: TradeFreightPasteRow[];
}

export interface TradeFreightPasteApplyResult {
  updated: number;
  skipped: number;
  failed: number;
  results: {
    row_number: number;
    order_id: number;
    order_no?: string;
    status: "updated" | "skipped" | "failed";
    old_freight: number;
    new_freight: number;
    tracking_updated?: boolean;
    message?: string;
  }[];
}

export interface TradeOrdoroRow {
  order_number: string;
  cart_order_id: string;
  status: string;
  placed_date: string;
  sales_channel: string;
  ship_to_name: string;
  ship_to_company: string;
  country: string;
  shipping_address: string;
  lines: { sku: string; product_name: string; quantity: number }[];
  gross_amount?: number;
  goods_amount: number;
  freight_amount?: number;
  payment_fee_amount?: number;
  fee_included?: boolean;
  amount_source: "notes" | "lines" | "";
  carrier: string;
  tracking_number: string;
  ship_date: string;
  customer_notes: string;
  matched_customer_id?: number;
  matched_customer_name?: string;
  channel_customer_id?: number;
  channel_customer_name?: string;
  import_key: string;
  existing_order_id?: number;
  existing_order_no?: string;
  existing_stage?: string;
  existing_tracking?: string;
  existing_shipping_status?: string;
  existing_pricing_mode?: TradePricingMode;
  existing_gross_amount?: number;
  match_type?: string;
  match_reason?: string;
  existing_in_trash?: boolean;
  can_link_existing?: boolean;
  can_reimport?: boolean;
  // deal: shipped, imported with its amount; record: not shipped or
  // cancelled; upgrade/cancel/sync_tracking: follow Ordoro for an already
  // imported order; "": nothing to do.
  action: "deal" | "record" | "upgrade" | "cancel" | "sync_tracking" | "";
  skip: boolean;
  skip_reason?: string;
  problems: string[];
}

export interface TradeOrdoroOrderInfo {
  order_id: number;
  order_no: string;
  ordoro_order_number: string;
  ordoro_account_user_id?: number;
  status?: string;
  sales_channel?: string;
  country?: string;
  ship_to_name?: string;
  ship_to_company?: string;
  shipping_address?: string;
  carrier?: string;
  shipping_method?: string;
  tracking_number?: string;
  tracking_url?: string;
  ship_date?: string;
  barcode?: string;
  has_ordoro_label?: boolean;
  has_additional_docs?: boolean;
  label_source?: "ordoro" | "ordoro_packing_list" | "smart_generated" | string;
  sibling_order_numbers?: string[];
  lines: { sku: string; product_name: string; quantity: number }[];
  packing_lists?: TradeOrdoroPackingListProfile[];
  default_packing_list_id?: number;
  has_ordoro_account: boolean;
  warning?: string;
}

export interface TradeOrdoroPackingListProfile {
  id: number;
  name: string;
  is_default: boolean;
  custom_text?: string;
  email?: string;
  phone?: string;
  website?: string;
  footer?: string;
  ship_from_alias_name?: string;
  customer_notes_label?: string;
  logo_hash?: string;
}

export type TradeCompanyPackingListLayout = "letter_2up" | "a4_standard" | "thermal_4x6";

export interface TradeCompanyPackingListProfile {
  id: string;
  name: string;
  is_default: boolean;
  layout: TradeCompanyPackingListLayout;
  accent_color: string;
  document_title: string;
  company_name: string;
  company_subtitle: string;
  logo_attachment_id?: number | null;
  logo_url?: string;
  ship_from_address: string;
  phone: string;
  email: string;
  website: string;
  default_shipping_method: string;
  header_note: string;
  notes_label: string;
  footer_text: string;
  show_barcode: boolean;
  show_tray_number: boolean;
  show_ship_from: boolean;
  show_ship_to: boolean;
  show_shipping_method: boolean;
  show_item_description: boolean;
  clean_sku: boolean;
  show_unit: boolean;
  show_prices: boolean;
  show_carton_summary: boolean;
  show_order_notes: boolean;
  show_signature_line: boolean;
}

export interface TradeCompanyPackingListConfig {
  can_manage: boolean;
  can_view_prices: boolean;
  profiles: TradeCompanyPackingListProfile[];
}

export interface TradeOrdoroSearchHit {
  order_number: string;
  cart_order_id?: string;
  status: string;
  placed_date?: string;
  ship_to_name?: string;
  ship_to_company?: string;
  country?: string;
  carrier?: string;
  tracking_number?: string;
  has_label: boolean;
  lines: { sku: string; product_name: string; quantity: number }[];
}

export interface TradeOrdoroPreview {
  since: string;
  total: number;
  company_name: string;
  currency: string;
  rows: TradeOrdoroRow[];
  warnings: string[];
}

export interface TradeOrdoroStatus {
  configured: boolean;
  company_name: string;
  can_manage: boolean;
}

export interface TradeOrdoroAccount {
  user_id: number;
  api_key_masked: string;
  company_name: string;
  enabled: boolean;
  last_import_at?: string;
  updated_at: string;
}

export interface TradeOrdoroImportResult {
  created: number;
  updated: number;
  skipped: number;
  failed: number;
  months: string[];
  rows: {
    order_number: string;
    status: "created" | "updated" | "skipped" | "failed";
    order_id?: number;
    order_no?: string;
    message?: string;
  }[];
}

export interface TradeQuoteSheetColumnMap {
  sku?: number | null;
  supplier_price?: number | null;
  sales_price?: number | null;
  supplier_name?: number | null;
  supplier_link?: number | null;
  quote_date?: number | null;
  order_date?: number | null;
  customer_name?: number | null;
  quantity?: number | null;
  notes?: number | null;
  profit?: number | null;
  weight_kg?: number | null;
  order_status?: number | null;
  exchange_rate?: number | null;
  markup_percent?: number | null;
  lead_time?: number | null;
  quote_round?: number | null;
}

export interface TradeQuoteSheetBinding {
  id: number;
  workbook_id: number;
  workbook_name: string;
  sheet_id: number;
  sheet_name: string;
  label: string;
  header_row: number;
  column_map: TradeQuoteSheetColumnMap;
  supplier_currency: string;
  sales_currency: string;
  priority: number;
  enabled: boolean;
  allow_sales_sell_price: boolean;
  allow_sales_cost_ref?: boolean;
  auto_append_enabled?: boolean;
  indexed_row_count: number;
  sheet_updated_at: string;
  created_by?: number | null;
  created_at: string;
  updated_at: string;
}

export interface TradeQuoteSheetCandidateSheet {
  sheet_id: number;
  sheet_name: string;
  sort_order: number;
  bound: boolean;
  binding_id?: number;
  updated_at: string;
}

export interface TradeQuoteSheetCandidateWorkbook {
  workbook_id: number;
  workbook_name: string;
  owner_name: string;
  updated_at: string;
  sheets: TradeQuoteSheetCandidateSheet[];
}

export interface TradeQuoteSheetHeaderCol {
  col_index: number;
  col_label: string;
  title: string;
}

export interface TradeQuoteSheetMatch {
  binding_id: number;
  binding_label: string;
  workbook_id: number;
  workbook_name: string;
  sheet_id: number;
  sheet_name: string;
  row_number: number;
  sku: string;
  supplier_price?: number;
  supplier_price_raw?: string;
  supplier_currency?: string;
  sales_price?: number;
  sales_price_raw?: string;
  sales_currency?: string;
  supplier_name?: string;
  supplier_website_name?: string;
  supplier_link?: string;
  quote_date?: string;
  date_inherited?: boolean;
  customer_name?: string;
  quantity?: string;
  weight_kg?: string;
  exchange_rate?: string;
  markup_percent?: string;
  lead_time?: string;
  quote_round?: string;
  profit?: string;
  order_status?: string;
  notes?: string;
  match_type?: "exact" | "prefix" | "contains" | "recent" | string;
  match_score?: number;
}

export interface TradeQuoteSheetPreview {
  workbook_id: number;
  workbook_name: string;
  sheet_id: number;
  sheet_name: string;
  detected_header_row: number;
  headers: TradeQuoteSheetHeaderCol[];
  resolved_column_map: TradeQuoteSheetColumnMap;
  total_sheet_rows: number;
  indexed_quote_rows: number;
  samples: TradeQuoteSheetMatch[];
}

export interface TradeQuoteSheetSearchResponse {
  query: string;
  sort: string;
  can_view_supplier_pricing: boolean;
  can_view_customer_pricing: boolean;
  can_view_supplier_details?: boolean;
  can_view_profit?: boolean;
  can_manage_bindings: boolean;
  require_specific_sku?: boolean;
  min_query_length?: number;
  notice?: string;
  binding_count: number;
  total: number;
  suppliers: string[];
  matches: TradeQuoteSheetMatch[];
}

export interface TradeQuoteSheetBatchSummary {
  sku: string;
  match_count: number;
  exact_count: number;
  min_supplier_price?: number;
  max_supplier_price?: number;
  latest_supplier_price?: number;
  latest_supplier_currency?: string;
  latest_supplier_name?: string;
  latest_supplier_link?: string;
  latest_sales_price?: number;
  latest_sales_currency?: string;
  latest_weight_kg?: string;
  latest_quote_date?: string;
  suppliers?: string[];
  top_matches?: TradeQuoteSheetMatch[];
}

export interface TradeQuoteSheetBatchMatchResponse {
  binding_count: number;
  can_view_supplier_pricing: boolean;
  can_view_customer_pricing: boolean;
  can_manage_bindings: boolean;
  results: Record<string, TradeQuoteSheetBatchSummary>;
}

export interface TradeTrackingEvent {
  time: string;
  location?: string;
  status?: string;
  description: string;
}

export interface TradeTrackingResult {
  leg: "domestic" | "forwarder" | "parcel" | "adhoc";
  parcel_no?: number;
  carrier: string;
  carrier_code: string;
  carrier_name: string;
  tracking_no: string;
  phone_tail?: string;
  needs_phone_tail?: boolean;
  provider: string;
  status_code: string;
  status_label: string;
  origin?: string;
  destination?: string;
  estimated_delivery?: string;
  last_event_time?: string;
  last_event_text?: string;
  events: TradeTrackingEvent[];
  official_url: string;
  universal_url: string;
  from_cache: boolean;
  fetched_at?: string;
  error?: string;
  configured_live_api: boolean;
}

export interface TradeOrderTrackingResponse {
  order_id: number;
  order_no: string;
  delivery_scope: TradeDeliveryScope;
  configured_providers: string[];
  shipments: TradeTrackingResult[];
}

export interface TradeTrackingSettingsView {
  dhl_configured: boolean;
  track17_configured: boolean;
  kuaidi100_customer: string;
  kuaidi100_configured: boolean;
  kdniao_ebusiness_id: string;
  kdniao_configured: boolean;
  use_proxy_for_intl: boolean;
  updated_at: string;
}
