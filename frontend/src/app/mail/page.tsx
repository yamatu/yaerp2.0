"use client";

import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowLeft,
  ArrowUpDown,
  Ban,
  BookUser,
  CalendarDays,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code2,
  Columns2,
  Copy,
  Download,
  Eye,
  File,
  FileText,
  Folder,
  FolderPlus,
  Forward,
  History,
  ImagePlus,
  Inbox,
  Languages,
  LayoutList,
  Loader2,
  ListChecks,
  ListFilter,
  Mail,
  MailOpen,
  Maximize2,
  Minus,
  Paperclip,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Reply,
  ReplyAll,
  Rows2,
  Save,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Star,
  Trash2,
  Type,
  UserPlus,
  Users,
  Waypoints,
  X,
} from "lucide-react";
import {
  FormEvent,
  KeyboardEvent,
  MouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { AuthGuard } from "@/components/auth/AuthGuard";
import MailBodyFrame, {
  MAIL_FRAME_ROOT_ID,
  type MailFrameImage,
} from "@/components/mail/MailBodyFrame";
import MailComposeEditor, {
  type MailComposeEditorHandle,
} from "@/components/mail/MailComposeEditor";
import MailSignatureEditor from "@/components/mail/MailSignatureEditor";
import MailTemplatesPopover, {
  type MailTemplateItem,
} from "@/components/mail/MailTemplatesPopover";
import MailQuickReplyBox from "@/components/mail/MailQuickReplyBox";
import MailRecipientInput, {
  type RecipientDirectoryItem,
} from "@/components/mail/MailRecipientInput";
import PullToRefresh from "@/components/mail/PullToRefresh";
import SwipeableRow from "@/components/mail/SwipeableRow";
import { URL_QUERY_CHANGED_EVENT } from "@/components/nav/appModules";
import { FilePreviewModal, type FilePreviewItem } from "@/components/ui/FilePreviewModal";
import api, { resolveApiPath, resolveMailPartLinks } from "@/lib/api";
import {
  buildMailQuote,
  buildOutgoingMail,
  decorateMailThread,
  decoratePlainThread,
  htmlToPlainText,
  type MailQuote,
} from "@/lib/mailThread";
import {
  clearComposeImages,
  composeEditorMailHTML,
  hasComposeFormatting,
  hasComposeImages,
  textToComposeHTML,
} from "@/lib/mailComposeImages";
import { getStoredUser, isAdmin, saveCurrentUser } from "@/lib/auth";
import { formatUserDisplayName } from "@/lib/formatUserName";
import {
  focusFirstInvalidAfterRender,
  isBlank,
  requiredFieldClass,
  requiredFieldDataAttrs,
} from "@/lib/formValidation";
import { sanitizeRichHtml } from "@/lib/sanitizeHtml";
import type { AuthUser } from "@/types";

type MailProxyMode = "global" | "on" | "off";

interface MailAccount {
  id: number;
  user_id: number;
  username: string;
  provider: "imap" | "alimail";
  provider_label: string;
  email_address: string;
  display_name: string;
  login_username: string;
  password_configured: boolean;
  api_base_url?: string;
  client_id?: string;
  client_secret_configured: boolean;
  is_default: boolean;
  signature_html: string;
  proxy_mode: MailProxyMode;
  enabled: boolean;
  auto_forward_enabled: boolean;
  auto_forward_to: string[];
  forward_attachments: boolean;
  last_verified_at?: string;
  last_sync_at?: string;
  last_error?: string;
}

interface MailAccountInput {
  id?: number;
  provider: "imap" | "alimail";
  email_address: string;
  display_name: string;
  login_username: string;
  password: string;
  api_base_url: string;
  client_id: string;
  client_secret: string;
  is_default: boolean;
  signature_html: string;
  proxy_mode: MailProxyMode;
  enabled: boolean;
  auto_forward_enabled: boolean;
  auto_forward_to: string[];
  forward_attachments: boolean;
}

interface MailAccountSummary {
  id: number;
  email_address: string;
  display_name?: string;
  provider: string;
  is_default: boolean;
  enabled: boolean;
  unread: number;
  total: number;
  latest_uid?: string;
  latest_from?: string;
  latest_subject?: string;
  latest_at?: string;
  last_error?: string;
}
interface MailSummary {
  configured: boolean;
  enabled: boolean;
  account_id?: number;
  address?: string;
  display_name?: string;
  unread: number;
  total: number;
  last_error?: string;
  accounts?: MailAccountSummary[];
}
interface MailFolder {
  name: string;
  display_name: string;
  delimiter?: string;
  role: string;
  total: number;
  unread: number;
  selectable: boolean;
}
interface MailAddress {
  name?: string;
  address: string;
}
interface MailAttachment {
  part_id: string;
  filename: string;
  content_type: string;
  size: number;
  inline: boolean;
  content_id?: string;
  /** Signed link serving the part (inline view; add &download=1 to save). */
  url?: string;
}
interface MailMessageSummary {
  uid: number;
  folder: string;
  message_id?: string;
  subject: string;
  from: MailAddress[];
  to: MailAddress[];
  date: string;
  size: number;
  read: boolean;
  starred: boolean;
  has_attachment: boolean;
}
interface MailMessagePage {
  folder: string;
  messages: MailMessageSummary[];
  page: number;
  page_size: number;
  total: number;
  has_more: boolean;
}
interface MailMessageDetail extends MailMessageSummary {
  cc: MailAddress[];
  bcc?: MailAddress[];
  reply_to: MailAddress[];
  sender_avatar?: string;
  text_body: string;
  html_body: string;
  in_reply_to?: string;
  references?: string[];
  attachments: MailAttachment[];
}

interface MailContact {
  id: number;
  user_id: number;
  trade_customer_id?: number;
  name: string;
  company: string;
  email: string;
  phone?: string;
  notes?: string;
  source: "saved" | "erp" | "alimail";
  sources?: Array<"saved" | "erp" | "alimail">;
  source_account_id?: number;
  external_id?: string;
}

interface MailContactInput {
  trade_customer_id?: number;
  name: string;
  company: string;
  email: string;
  phone: string;
  notes: string;
}

interface MailSignature {
  id: number;
  user_id: number;
  title: string;
  html_content: string;
  apply_to_new: boolean;
  apply_to_reply: boolean;
  created_at: string;
  updated_at: string;
}

interface MailSignatureInput {
  title: string;
  html_content: string;
  apply_to_new: boolean;
  apply_to_reply: boolean;
}

interface AIAssistant {
  id: number;
  name: string;
  model: string;
  is_default: boolean;
}
interface AITranslationResult {
  assistant_id: number;
  assistant_name: string;
  model: string;
  content: string;
  segments?: Array<{
    source: string;
    translation: string;
  }>;
}

interface MailSendQueueItem {
  id: number;
  user_id: number;
  account_id: number;
  account_email: string;
  status: "queued" | "sending" | "sent" | "failed" | "cancelled";
  subject: string;
  to_summary: string;
  attachment_count: number;
  attempts: number;
  max_attempts: number;
  next_retry_at: string;
  message_id?: string;
  last_error?: string;
  created_at: string;
  started_at?: string;
  sent_at?: string;
  updated_at: string;
}

interface MailBulkJob {
  id: number;
  account_id: number;
  status:
    | "queued"
    | "running"
    | "completed"
    | "partial"
    | "failed"
    | "cancelled";
  subject: string;
  total_count: number;
  sent_count: number;
  failed_count: number;
  last_error?: string;
  created_at: string;
  started_at?: string;
  finished_at?: string;
}

interface ComposeState {
  bulk: boolean;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  textBody: string;
  /** Content of the body editor (text mode): textBody plus inline images. */
  textHTML: string;
  htmlBody: string;
  format: "text" | "html";
  inReplyTo: string;
  references: string[];
  priority: "normal" | "high" | "low";
  requestReadReceipt: boolean;
  context: "new" | "reply" | "forward";
  signatureID: "auto" | "none" | string;
  /** Original message kept below the user's own text on reply / forward. */
  quote: MailQuote | null;
}

interface MessageContextMenu {
  x: number;
  y: number;
  message: MailMessageSummary;
}

type MailFilterMode = "all" | "unread" | "starred" | "attachment" | "contacts";
type MailLayoutMode = "split-h" | "split-v" | "list";
type MailSortMode = "date" | "size";
type MailSortOrder = "asc" | "desc";
type ContactSourceFilter = "all" | "erp" | "saved" | "alimail";

const emptyAccountInput: MailAccountInput = {
  provider: "imap",
  email_address: "",
  display_name: "",
  login_username: "",
  password: "",
  api_base_url: "https://alimail-cn.aliyuncs.com",
  client_id: "",
  client_secret: "",
  is_default: true,
  signature_html: "",
  proxy_mode: "global",
  enabled: true,
  auto_forward_enabled: false,
  auto_forward_to: [],
  forward_attachments: true,
};
const emptyContact: MailContactInput = {
  name: "",
  company: "",
  email: "",
  phone: "",
  notes: "",
};
const emptyCompose: ComposeState = {
  bulk: false,
  to: "",
  cc: "",
  bcc: "",
  subject: "",
  textBody: "",
  textHTML: "",
  htmlBody: "",
  format: "text",
  inReplyTo: "",
  references: [],
  priority: "normal",
  requestReadReceipt: false,
  context: "new",
  signatureID: "auto",
  quote: null,
};

const emptySignature: MailSignatureInput = {
  title: "",
  html_content: "",
  apply_to_new: true,
  apply_to_reply: true,
};

const translationLanguages = [
  ["zh-CN", "简体中文"],
  ["en", "英语"],
  ["es", "西班牙语"],
  ["it", "意大利语"],
  ["de", "德语"],
  ["fr", "法语"],
  ["pt", "葡萄牙语"],
  ["ja", "日语"],
  ["ko", "韩语"],
  ["ar", "阿拉伯语"],
];

// Display names with characters such as , @ [ ] ( ) must be quoted, otherwise
// the server's RFC 5322 parser rejects or mangles the whole address.
function formatAddress(name: string | undefined, address: string) {
  const display = (name || "").trim();
  if (!display || display.toLowerCase() === address.toLowerCase()) {
    return address;
  }
  if (/^[\p{L}\p{N} !#$%&'*+\-/=?^_`{|}~]+$/u.test(display)) {
    return `${display} <${address}>`;
  }
  return `"${display.replace(/["\\]/g, "\\$&")}" <${address}>`;
}

function addressValues(addresses: MailAddress[]) {
  return addresses
    .map((item) => formatAddress(item.name, item.address))
    .join("; ");
}

function splitAddresses(value: string) {
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  let angle = false;
  for (let i = 0; i < value.length; i += 1) {
    const char = value[i];
    if (quoted && char === "\\" && i + 1 < value.length) {
      current += char + value[i + 1];
      i += 1;
      continue;
    }
    if (char === '"') quoted = !quoted;
    else if (!quoted && char === "<") angle = true;
    else if (!quoted && char === ">") angle = false;
    else if (!quoted && !angle && /[;,；，\r\n]/.test(char)) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts.map((item) => item.trim()).filter(Boolean);
}

function bulkJobStatusLabel(status: MailBulkJob["status"]) {
  return {
    queued: "等待发送",
    running: "发送中",
    completed: "已完成",
    partial: "部分失败",
    failed: "发送失败",
    cancelled: "已取消",
  }[status];
}

function bulkJobStatusClass(status: MailBulkJob["status"]) {
  if (status === "completed") return "bg-emerald-50 text-emerald-700";
  if (status === "running") return "bg-sky-50 text-sky-700";
  if (status === "queued") return "bg-amber-50 text-amber-700";
  if (status === "cancelled") return "bg-slate-100 text-slate-500";
  return "bg-rose-50 text-rose-700";
}

function appendAddress(value: string, contact: MailContact) {
  const formatted = formatAddress(contact.name, contact.email);
  const current = splitAddresses(value);
  const email = contact.email.trim().toLowerCase();
  if (
    current.some(
      (item) =>
        (item.match(/<([^<>]+)>\s*$/)?.[1] || item).trim().toLowerCase() ===
        email,
    )
  )
    return value;
  return [...current, formatted].join("; ");
}

function messageKey(message: Pick<MailMessageSummary, "folder" | "uid">) {
  return `${message.folder}:${message.uid}`;
}

function contactKey(contact: MailContact) {
  return `${contact.source}:${contact.id}:${contact.email.toLowerCase()}`;
}

function accountToInput(account: MailAccount): MailAccountInput {
  return {
    id: account.id,
    provider: account.provider || "imap",
    email_address: account.email_address,
    display_name: account.display_name,
    login_username: account.login_username || "",
    password: "",
    api_base_url:
      account.api_base_url || "https://alimail-cn.aliyuncs.com",
    client_id: account.client_id || "",
    client_secret: "",
    is_default: account.is_default,
    signature_html: account.signature_html || "",
    proxy_mode: account.proxy_mode || "global",
    enabled: account.enabled,
    auto_forward_enabled: account.auto_forward_enabled,
    auto_forward_to: account.auto_forward_to || [],
    forward_attachments: account.forward_attachments,
  };
}

function contactSources(contact: MailContact) {
  return contact.sources?.length ? contact.sources : [contact.source];
}

function contactSourceLabel(contact: MailContact) {
  return contactSources(contact)
    .map((source) =>
      source === "erp"
        ? "ERP 客户"
        : source === "alimail"
          ? "阿里邮箱"
          : "个人联系人",
    )
    .join(" · ");
}

function formatDate(value: string, full = false) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  if (!full && date.toDateString() === now.toDateString())
    return date.toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  return date.toLocaleString(
    "zh-CN",
    full
      ? { hour12: false }
      : {
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        },
  );
}

function formatBytes(value: number) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

function folderIcon(role: string) {
  if (role === "inbox") return Inbox;
  if (role === "sent") return Send;
  if (role === "drafts") return FileText;
  if (role === "trash") return Trash2;
  if (role === "archive") return Archive;
  if (role === "junk") return AlertTriangle;
  if (role === "flagged") return Star;
  return Folder;
}

function escapeHTML(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function textToHTML(value: string) {
  return `<div style="white-space:pre-wrap">${escapeHTML(value)}</div>`;
}

const composeDraftKey = () => `yaerp-mail-draft:${getStoredUser()?.id ?? "me"}`;

/**
 * Keeps the mail being written in localStorage, so a reload or a closed tab
 * does not lose it. Body images and attachments are files and are not kept.
 */
function saveComposeDraft(compose: ComposeState | null) {
  try {
    if (!compose) {
      localStorage.removeItem(composeDraftKey());
      return;
    }
    const draft = {
      ...compose,
      textHTML: compose.textHTML.replace(/<img[^>]*data-mail-img="[^"]*"[^>]*>/g, ""),
    };
    try {
      localStorage.setItem(composeDraftKey(), JSON.stringify(draft));
    } catch {
      // Over the storage quota (a large quoted mail): keep the own text.
      localStorage.setItem(composeDraftKey(), JSON.stringify({ ...draft, quote: null }));
    }
  } catch {
    // Storage unavailable (private mode): the draft lives in memory only.
  }
}

function loadComposeDraft(): ComposeState | null {
  try {
    const raw = localStorage.getItem(composeDraftKey());
    if (!raw) return null;
    const draft = { ...emptyCompose, ...(JSON.parse(raw) as Partial<ComposeState>) };
    const hasContent = [draft.to, draft.cc, draft.bcc, draft.subject, draft.textBody, draft.format === "html" ? draft.htmlBody : ""]
      .some((value) => value.trim() !== "");
    return hasContent ? draft : null;
  } catch {
    return null;
  }
}

/** What the body is sent as: text with images or formatting becomes an HTML mail. */
function composeBodyParts(compose: ComposeState) {
  if (
    compose.format === "text" &&
    (hasComposeImages(compose.textHTML) || hasComposeFormatting(compose.textHTML))
  ) {
    return {
      format: "html" as const,
      textBody: compose.textBody,
      htmlBody: composeEditorMailHTML(compose.textHTML),
      plainText: compose.textBody,
    };
  }
  return {
    format: compose.format,
    textBody: compose.textBody,
    htmlBody: compose.htmlBody,
  };
}

/** Copies text; falls back to execCommand where the Clipboard API is missing (plain http). */
async function copyToClipboard(value: string) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Permission denied: try the fallback below.
    }
  }
  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  return copied;
}

function htmlToText(value: string) {
  return htmlToPlainText(value);
}

function iframeDocument(html: string) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http: data: blob: 'self'; style-src 'unsafe-inline'; font-src data: 'self';"><meta name="viewport" content="width=device-width"><meta name="referrer" content="no-referrer"><base target="_blank"><style>img{cursor:zoom-in}html,body{margin:0;padding:0;background:#fff;color:#1e293b;font:14px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;overflow-wrap:anywhere;-webkit-text-size-adjust:100%}html{overflow-x:hidden}#${MAIL_FRAME_ROOT_ID}{display:flow-root}table{overflow-wrap:break-word;word-break:normal}img{display:inline-block;max-width:100%!important;max-height:640px!important;height:auto!important;object-fit:contain;vertical-align:middle}pre{white-space:pre-wrap}a{color:#0369a1}.yaerp-translation-pair{margin:0 0 14px;padding:0 0 14px;border-bottom:1px solid #e2e8f0}.yaerp-translation-source{white-space:pre-wrap;color:#334155}.yaerp-translation-result{margin-top:5px;padding:7px 10px;border-left:3px solid #10b981;border-radius:0 6px 6px 0;background:#ecfdf5;color:#065f46;white-space:pre-wrap}</style></head><body><div id="${MAIL_FRAME_ROOT_ID}">${resolveMailPartLinks(html)}</div></body></html>`;
}

const mailFrameSandbox = "allow-popups allow-popups-to-escape-sandbox";

type MobilePane = "folders" | "messages" | "detail";

/**
 * Phone navigation state mirrored into the URL so the browser / Android back
 * button walks the stack (message -> list, compose -> previous screen, ...).
 */
interface MailHistoryState {
  pane: MobilePane;
  compose: boolean;
  modal: boolean;
}

const MOBILE_MEDIA_QUERY = "(max-width: 767px)";

function isMobileViewport() {
  return (
    typeof window !== "undefined" && window.matchMedia(MOBILE_MEDIA_QUERY).matches
  );
}

function readMailHistory(): MailHistoryState {
  const params = new URLSearchParams(window.location.search);
  const view = params.get("view");
  return {
    pane: view === "folders" || view === "detail" ? view : "messages",
    compose: params.get("compose") === "1",
    modal: params.get("sheet") === "1",
  };
}

function writeMailHistory(next: MailHistoryState, mode: "push" | "replace") {
  const url = new URL(window.location.href);
  if (next.pane === "messages") url.searchParams.delete("view");
  else url.searchParams.set("view", next.pane);
  if (next.compose) url.searchParams.set("compose", "1");
  else url.searchParams.delete("compose");
  if (next.modal) url.searchParams.set("sheet", "1");
  else url.searchParams.delete("sheet");
  // Only our own key: Next.js copies its router internals into the entry.
  const state = { yaerpMail: next };
  if (mode === "push") window.history.pushState(state, "", url.toString());
  else window.history.replaceState(state, "", url.toString());
}

function ownsHistoryEntry(key: keyof MailHistoryState) {
  const state = window.history.state as { yaerpMail?: MailHistoryState } | null;
  return Boolean(state?.yaerpMail?.[key]) && state?.yaerpMail?.[key] !== "messages";
}

function avatarText(value: string) {
  return value.trim().slice(0, 1).toUpperCase() || "?";
}

export default function MailPage() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const filterMenuRef = useRef<HTMLDivElement | null>(null);
  const previousAccountUnreadRef = useRef<Map<number, number>>(new Map());
  const mailMutationVersionRef = useRef(0);
  const openMessageSeqRef = useRef(0);
  const markingReadKeysRef = useRef<Set<string>>(new Set());
  const mailStatusPollingRef = useRef(false);
  const mailAudioContextRef = useRef<AudioContext | null>(null);
  // Newest active account id. Requests that were issued for an earlier account
  // compare against it so their late answer cannot repopulate the view.
  const activeAccountIDRef = useRef<number | null>(null);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const adminMode = isAdmin(currentUser);
  const [account, setAccount] = useState<MailAccount | null | undefined>(
    undefined,
  );
  const [accounts, setAccounts] = useState<MailAccount[]>([]);
  const [editingAccountID, setEditingAccountID] = useState<number | null>(null);
  const [accountInput, setAccountInput] =
    useState<MailAccountInput>(emptyAccountInput);
  const [summary, setSummary] = useState<MailSummary | null>(null);
  const [folders, setFolders] = useState<MailFolder[]>([]);
  // Account the folder list was loaded for. A folder name only means something
  // for the account that listed it (AliMail names its folders with numeric ids
  // such as "2", an IMAP account has no such folder), so messages are only
  // requested when the list belongs to the account being shown.
  const [foldersAccountID, setFoldersAccountID] = useState<number | null>(null);
  const [selectedFolder, setSelectedFolder] = useState("");
  const [pageData, setPageData] = useState<MailMessagePage>({
    folder: "",
    messages: [],
    page: 1,
    page_size: 30,
    total: 0,
    has_more: false,
  });
  const [selected, setSelected] = useState<MailMessageDetail | null>(null);
  const [attachmentPreviewKey, setAttachmentPreviewKey] = useState<string | null>(null);
  const [attachmentPreviewUrls, setAttachmentPreviewUrls] = useState<Record<string, string>>({});
  // Signed object storage URLs, preferred over the buffered blob below.
  const [attachmentPreviewLinks, setAttachmentPreviewLinks] = useState<Record<string, string>>({});
  const [attachmentPreviewLoading, setAttachmentPreviewLoading] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(1);
  const [searchDraft, setSearchDraft] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchScope, setSearchScope] = useState<"all" | "folder">("all");
  const [filterMode, setFilterMode] = useState<MailFilterMode>("all");
  const [mailLayout, setMailLayout] = useState<MailLayoutMode>("split-h");
  const [detailMetaExpanded, setDetailMetaExpanded] = useState(false);
  const [quickReplying, setQuickReplying] = useState(false);
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [sortBy, setSortBy] = useState<MailSortMode>("date");
  const [sortOrder, setSortOrder] = useState<MailSortOrder>("desc");
  const [loadingFolders, setLoadingFolders] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [compose, setCompose] = useState<ComposeState | null>(null);
  const [composeErrors, setComposeErrors] = useState<{ to?: string; subject?: string }>({});
  const composeFormRef = useRef<HTMLDivElement | null>(null);
  const [accountErrors, setAccountErrors] = useState<{
    email_address?: string;
    password?: string;
    client_id?: string;
    client_secret?: string;
  }>({});
  const accountFormRef = useRef<HTMLDivElement | null>(null);
  const [composeMinimized, setComposeMinimized] = useState(false);
  const composeMinimizedRef = useRef(false);
  composeMinimizedRef.current = composeMinimized;
  const [composeView, setComposeView] = useState<"edit" | "preview">("edit");
  const composeBodyRef = useRef<MailComposeEditorHandle | null>(null);
  const composeImageInputRef = useRef<HTMLInputElement | null>(null);
  // Set when a reply / forward opens, so the caret lands at the top of the
  // empty body ready for typing.
  const focusComposeBodyRef = useRef(false);
  const [quoteExpanded, setQuoteExpanded] = useState(true);
  const [inlineImagePreview, setInlineImagePreview] = useState<{
    items: FilePreviewItem[];
    index: number;
  } | null>(null);
  const [composeFiles, setComposeFiles] = useState<globalThis.File[]>([]);
  const [sending, setSending] = useState(false);
  const [outboxItems, setOutboxItems] = useState<MailSendQueueItem[]>([]);
  const [loadingOutbox, setLoadingOutbox] = useState(false);
  const [queueModalTab, setQueueModalTab] = useState<"outbox" | "bulk">("outbox");
  const [retryingOutboxID, setRetryingOutboxID] = useState<number | null>(null);
  const [deletingOutboxID, setDeletingOutboxID] = useState<number | null>(null);
  const prevActiveOutboxRef = useRef(0);
  const [bulkJobs, setBulkJobs] = useState<MailBulkJob[]>([]);
  const [bulkJobsOpen, setBulkJobsOpen] = useState(false);
  const [loadingBulkJobs, setLoadingBulkJobs] = useState(false);
  const [cancellingBulkJobID, setCancellingBulkJobID] = useState<number | null>(
    null,
  );
  const [savingAccount, setSavingAccount] = useState(false);
  const [testingAccount, setTestingAccount] = useState(false);
  const [runningForward, setRunningForward] = useState(false);
  const [contacts, setContacts] = useState<MailContact[]>([]);
  const [showCustomerContacts, setShowCustomerContacts] = useState(true);
  const [sidebarContactQuery, setSidebarContactQuery] = useState("");
  const messageDetailCacheRef = useRef<Map<string, MailMessageDetail>>(
    new Map(),
  );
  const loadMessagesSeqRef = useRef(0);
  const [signatures, setSignatures] = useState<MailSignature[]>([]);
  const [signaturesOpen, setSignaturesOpen] = useState(false);
  const [signatureDraft, setSignatureDraft] =
    useState<MailSignatureInput>(emptySignature);
  const [editingSignatureID, setEditingSignatureID] = useState<number | null>(
    null,
  );
  const [savingSignature, setSavingSignature] = useState(false);
  const [contactsOpen, setContactsOpen] = useState(false);
  const [contactQuery, setContactQuery] = useState("");
  const [contactSourceFilter, setContactSourceFilter] =
    useState<ContactSourceFilter>("all");
  const [selectedContactKeys, setSelectedContactKeys] = useState<Set<string>>(
    new Set(),
  );
  const [contactDraft, setContactDraft] =
    useState<MailContactInput>(emptyContact);
  const [editingContactID, setEditingContactID] = useState<number | null>(null);
  const [savingContact, setSavingContact] = useState(false);
  const [contactFormFocus, setContactFormFocus] = useState(0);
  const contactNameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const input = contactNameRef.current;
    if (!contactFormFocus || !input) return;
    input.scrollIntoView({ block: "center", behavior: "smooth" });
    input.focus({ preventScroll: true });
  }, [contactFormFocus]);
  const [correspondenceContact, setCorrespondenceContact] =
    useState<MailContact | null>(null);
  const [senderCardOpen, setSenderCardOpen] = useState(false);
  const [copiedAddress, setCopiedAddress] = useState("");
  const copyAddress = async (address: string) => {
    if (await copyToClipboard(address)) {
      setCopiedAddress(address);
      window.setTimeout(
        () => setCopiedAddress((current) => (current === address ? "" : current)),
        1800,
      );
    } else {
      setError("复制失败，请手动选择邮箱地址复制。");
    }
  };
  const [contextMenu, setContextMenu] = useState<MessageContextMenu | null>(
    null,
  );
  const [assistants, setAssistants] = useState<AIAssistant[]>([]);
  const [assistantID, setAssistantID] = useState(0);
  const [translationEngineModel, setTranslationEngineModel] = useState<
    string | null
  >(null);
  const [targetLanguage, setTargetLanguage] = useState("zh-CN");
  const [translation, setTranslation] = useState<AITranslationResult | null>(
    null,
  );
  const [translating, setTranslating] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [mobilePane, setMobilePane] = useState<MobilePane>("messages");
  const [isMobile, setIsMobile] = useState(false);
  const [mobileSelecting, setMobileSelecting] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [swipedKey, setSwipedKey] = useState<string | null>(null);
  const [composeCcOpen, setComposeCcOpen] = useState(false);
  const composeRef = useRef<ComposeState | null>(null);
  const composeSnapshotRef = useRef("");
  composeRef.current = compose;

  const selectedFolderMeta = useMemo(
    () => folders.find((folder) => folder.name === selectedFolder),
    [folders, selectedFolder],
  );
  const foldersByName = useMemo(
    () => new Map(folders.map((folder) => [folder.name, folder])),
    [folders],
  );
  const accountSummaryById = useMemo(
    () => new Map((summary?.accounts || []).map((item) => [item.id, item])),
    [summary?.accounts],
  );
  const activeAccountUnread = useMemo(() => {
    const inbox = folders.find((folder) => folder.role === "inbox");
    if (inbox) return inbox.unread;
    if (account) {
      const accSummary = accountSummaryById.get(account.id);
      if (accSummary) return accSummary.unread;
      if (!summary?.accounts?.length) return summary?.unread ?? 0;
    }
    return 0;
  }, [account, accountSummaryById, folders, summary?.accounts?.length, summary?.unread]);
  const otherAccountsUnread = useMemo(() => {
    if (!account || !summary?.accounts?.length) return 0;
    return summary.accounts.reduce(
      (sum, item) => sum + (item.enabled && item.id !== account.id ? item.unread : 0),
      0,
    );
  }, [account, summary?.accounts]);
  const globalSearch =
    Boolean(searchQuery) && searchScope === "all" && !correspondenceContact;
  const crossFolderList = globalSearch || Boolean(correspondenceContact);
  const filteredContacts = useMemo(() => {
    const query = contactQuery.trim().toLowerCase();
    return contacts
      .filter((contact) => {
        if (
          contactSourceFilter !== "all" &&
          !contactSources(contact).includes(contactSourceFilter)
        )
          return false;
        if (!query) return true;
        return [
          contact.name,
          contact.company,
          contact.email,
          contact.phone || "",
        ].some((value) => value.toLowerCase().includes(query));
      })
      .sort((left, right) =>
        (left.name || left.email).localeCompare(right.name || right.email),
      );
  }, [contactQuery, contactSourceFilter, contacts]);
  const sidebarFilteredContacts = useMemo(() => {
    const query = sidebarContactQuery.trim().toLowerCase();
    if (!query) return contacts;
    return contacts.filter((contact) =>
      [
        contact.name,
        contact.company,
        contact.email,
        contact.phone || "",
      ].some((value) => value.toLowerCase().includes(query)),
    );
  }, [contacts, sidebarContactQuery]);
  const contactsByEmail = useMemo(
    () =>
      new Map(
        contacts.map((contact) => [contact.email.trim().toLowerCase(), contact]),
      ),
    [contacts],
  );
  const selectedSenderAddress = selected?.from[0] || null;
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [mobileAccountSwitcherOpen, setMobileAccountSwitcherOpen] = useState(false);
  const uploadOwnAvatar = async (file: File | undefined) => {
    if (!file || uploadingAvatar) return;
    if (!file.type.startsWith("image/")) {
      setError("头像必须使用图片文件。");
      return;
    }
    setUploadingAvatar(true);
    setError("");
    try {
      const uploaded = await api.upload(file);
      if (uploaded.code !== 0 || !uploaded.data?.id)
        throw new Error(uploaded.message || "上传头像失败");
      const profile = await api.put<AuthUser>("/auth/avatar", {
        attachment_id: uploaded.data.id,
      });
      if (profile.code !== 0 || !profile.data)
        throw new Error(profile.message || "保存头像失败");
      saveCurrentUser(profile.data);
      setCurrentUser(profile.data);
      setNotice("头像已更新。");
    } catch (uploadError) {
      setError(
        uploadError instanceof Error ? uploadError.message : "上传头像失败",
      );
    } finally {
      setUploadingAvatar(false);
    }
  };
  const selectedIsOwnMail = Boolean(
    selectedSenderAddress &&
      account &&
      selectedSenderAddress.address.toLowerCase() ===
        account.email_address.toLowerCase(),
  );
  const selectedSenderAvatar = selectedIsOwnMail
    ? currentUser?.avatar
    : selected?.sender_avatar;
  const selectedSenderContact = selectedSenderAddress
    ? contactsByEmail.get(selectedSenderAddress.address.toLowerCase()) || null
    : null;
  const mailAddressLabel = useCallback(
    (addresses: MailAddress[], fallback = "未知发件人") => {
      if (!addresses?.length) return fallback;
      return addresses
        .map((address) => {
          const contact = contactsByEmail.get(address.address.toLowerCase());
          return contact?.name || address.name || address.address;
        })
        .join(", ");
    },
    [contactsByEmail],
  );
  const selectedContacts = useMemo(
    () =>
      contacts.filter((contact) =>
        selectedContactKeys.has(contactKey(contact)),
      ),
    [contacts, selectedContactKeys],
  );
  const allFilteredContactsSelected =
    filteredContacts.length > 0 &&
    filteredContacts.every((contact) =>
      selectedContactKeys.has(contactKey(contact)),
    );
  const contactCounts = useMemo(
    () => ({
      all: contacts.length,
      erp: contacts.filter((contact) => contactSources(contact).includes("erp"))
        .length,
      saved: contacts.filter((contact) =>
        contactSources(contact).includes("saved"),
      ).length,
      alimail: contacts.filter((contact) =>
        contactSources(contact).includes("alimail"),
      ).length,
    }),
    [contacts],
  );
  const selectedSavedContactCount = selectedContacts.filter(
    (contact) => contactSources(contact).includes("saved") && contact.id > 0,
  ).length;
  const allVisibleSelected =
    pageData.messages.length > 0 &&
    pageData.messages.every((message) => selectedKeys.has(messageKey(message)));
  const activeSignature = useMemo(() => {
    if (!compose || compose.signatureID === "none") return null;
    if (compose.signatureID !== "auto") {
      return (
        signatures.find(
          (signature) => String(signature.id) === compose.signatureID,
        ) || null
      );
    }
    const replyFlow = compose.context !== "new";
    return (
      signatures.find((signature) =>
        replyFlow ? signature.apply_to_reply : signature.apply_to_new,
      ) || null
    );
  }, [compose, signatures]);
  const activeSignatureHTML =
    compose?.signatureID === "none"
      ? ""
      : activeSignature?.html_content || account?.signature_html || "";
  // Only built for the preview: with photos in the body it carries their data.
  const composePreview = useMemo(() => {
    if (!compose || composeView !== "preview") return "";
    const parts = composeBodyParts(compose);
    if (compose.quote?.include) {
      return buildOutgoingMail({
        ...parts,
        quote: compose.quote,
        signatureHTML: activeSignatureHTML,
      }).html;
    }
    const body =
      parts.format === "html" ? parts.htmlBody : textToHTML(parts.textBody);
    return `${body}${activeSignatureHTML ? `<br><br>${activeSignatureHTML}` : ""}`;
  }, [activeSignatureHTML, compose, composeView]);
  const composeQuoteDisplay = useMemo(
    () =>
      compose?.quote ? iframeDocument(decorateMailThread(compose.quote.html)) : "",
    [compose?.quote],
  );
  const hasActiveBulkJobs = bulkJobs.some(
    (job) => job.status === "queued" || job.status === "running",
  );
  const activeOutboxCount = useMemo(
    () =>
      outboxItems.filter(
        (item) => item.status === "queued" || item.status === "sending",
      ).length,
    [outboxItems],
  );
  const failedOutboxCount = useMemo(
    () => outboxItems.filter((item) => item.status === "failed").length,
    [outboxItems],
  );
  const hasActiveQueue = hasActiveBulkJobs || activeOutboxCount > 0;
  const displayedMailHTML = useMemo(() => {
    if (translation?.segments?.length) {
      return translation.segments
        .map(
          (segment) =>
            `<section class="yaerp-translation-pair"><div class="yaerp-translation-source">${escapeHTML(segment.source)}</div><div class="yaerp-translation-result">${escapeHTML(segment.translation)}</div></section>`,
        )
        .join("");
    }
    if (selected?.html_body) return decorateMailThread(sanitizeRichHtml(selected.html_body));
    return decoratePlainThread(selected?.text_body || "（无正文）");
  }, [selected, translation]);

  const loadAccount = useCallback(async () => {
    setError("");
    try {
      const accountRes = await api.get<MailAccount[]>("/mail/accounts");
      if (accountRes.code !== 0)
        throw new Error(accountRes.message || "无法读取邮箱账号");
      const values = accountRes.data || [];
      const value = values.find((item) => item.is_default) || values[0] || null;
      activeAccountIDRef.current = value?.id ?? null;
      setAccounts(values);
      setAccount(value);
      setSummary(
        value
          ? {
              configured: true,
              enabled: value.enabled,
              address: value.email_address,
              unread: 0,
              total: 0,
              last_error: value.last_error,
            }
          : null,
      );
      setAccountInput(
        value ? accountToInput(value) : { ...emptyAccountInput },
      );
      setEditingAccountID(value?.id || null);
      if (value && typeof window !== "undefined") {
        const bridge = (window as unknown as {
          flutter_inappwebview?: { callHandler?: (name: string, payload: unknown) => void };
        }).flutter_inappwebview;
        bridge?.callHandler?.("onMailAccountChanged", {
          id: value.id,
          email_address: value.email_address,
          display_name: value.display_name,
        });
      }
    } catch (loadError) {
      activeAccountIDRef.current = null;
      setAccount(null);
      setAccounts([]);
      setError(
        loadError instanceof Error ? loadError.message : "无法读取邮箱账号",
      );
    }
  }, []);

  const loadBulkJobs = useCallback(async () => {
    setLoadingBulkJobs(true);
    try {
      const res = await api.get<MailBulkJob[]>("/mail/bulk/jobs");
      if (res.code !== 0)
        throw new Error(res.message || "无法读取群发任务");
      setBulkJobs(res.data || []);
    } catch (loadError) {
      setError(
        loadError instanceof Error ? loadError.message : "无法读取群发任务",
      );
    } finally {
      setLoadingBulkJobs(false);
    }
  }, []);

  const loadOutbox = useCallback(async (silent = false) => {
    if (!silent) setLoadingOutbox(true);
    try {
      const res = await api.get<MailSendQueueItem[]>("/mail/outbox");
      if (res.code === 0) {
        setOutboxItems(Array.isArray(res.data) ? res.data : []);
      }
    } catch {
      // keep existing queue view during transient network hiccups
    } finally {
      if (!silent) setLoadingOutbox(false);
    }
  }, []);

  const retryOutboxItem = async (id: number) => {
    setRetryingOutboxID(id);
    try {
      const res = await api.post<MailSendQueueItem>(`/mail/outbox/${id}/retry`);
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "重试发送失败");
      }
      setOutboxItems((prev) =>
        prev.map((item) => (item.id === id ? res.data! : item)),
      );
      setNotice("已重新加入后台发送队列。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "重试发送失败");
    } finally {
      setRetryingOutboxID(null);
    }
  };

  const deleteOutboxItem = async (id: number) => {
    setDeletingOutboxID(id);
    try {
      const res = await api.delete(`/mail/outbox/${id}`);
      if (res.code !== 0) throw new Error(res.message || "删除队列记录失败");
      setOutboxItems((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除队列记录失败");
    } finally {
      setDeletingOutboxID(null);
    }
  };

  const notifyShellMailBadges = useCallback((silentMail = true) => {
    api.invalidateReadCache("/mail/summary");
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("yaerp:refresh-shell-badges", { detail: { silentMail } }),
      );
    }
  }, []);

  const folderMatchesName = useCallback(
    (folder: MailFolder, targetName: string) =>
      folder.name === targetName ||
      (folder.role === "inbox" && targetName.trim().toLowerCase() === "inbox"),
    [],
  );

  const applyLocalUnreadDelta = useCallback(
    (folderName: string, delta: number) => {
      if (!delta) return;
      let isInboxFolder = folderName.trim().toLowerCase() === "inbox";
      setFolders((current) =>
        current.map((folder) => {
          if (!folderMatchesName(folder, folderName)) return folder;
          if (folder.role === "inbox") isInboxFolder = true;
          return { ...folder, unread: Math.max(0, folder.unread + delta) };
        }),
      );
      if (isInboxFolder && account) {
        const prevTracked = previousAccountUnreadRef.current.get(account.id);
        if (prevTracked !== undefined) {
          previousAccountUnreadRef.current.set(
            account.id,
            Math.max(0, prevTracked + delta),
          );
        }
        setSummary((current) => {
          if (!current) return current;
          if (current.accounts?.length) {
            const nextAccounts = current.accounts.map((item) =>
              item.id === account.id
                ? { ...item, unread: Math.max(0, item.unread + delta) }
                : item,
            );
            const nextTotalUnread = nextAccounts.reduce(
              (sum, item) => sum + (item.enabled ? item.unread : 0),
              0,
            );
            return { ...current, unread: nextTotalUnread, accounts: nextAccounts };
          }
          return { ...current, unread: Math.max(0, current.unread + delta) };
        });
      }
    },
    [account, folderMatchesName],
  );

  const loadFolders = useCallback(async (forceRefresh = false) => {
    if (!account) return;
    const requestedAccountID = account.id;
    const startMutationVersion = mailMutationVersionRef.current;
    setLoadingFolders(true);
    try {
      const endpoint = forceRefresh ? "/mail/folders?refresh=1" : "/mail/folders";
      const res = await api.get<MailFolder[]>(endpoint);
      if (res.code !== 0 || !res.data)
        throw new Error(res.message || "无法读取邮件文件夹");
      // The account was switched or a read/unread mutation happened while this
      // request was in flight: drop the stale response so it cannot revert UI.
      if (
        activeAccountIDRef.current !== requestedAccountID ||
        mailMutationVersionRef.current !== startMutationVersion
      )
        return;
      const values = res.data;
      setFolders(values);
      setFoldersAccountID(requestedAccountID);
      const inbox = values.find((folder) => folder.role === "inbox");
      if (inbox) {
        previousAccountUnreadRef.current.set(requestedAccountID, inbox.unread);
        setSummary((current) => {
          if (!current) return current;
          if (current.accounts?.length) {
            const nextAccounts = current.accounts.map((item) =>
              item.id === requestedAccountID
                ? { ...item, unread: inbox.unread, total: inbox.total }
                : item,
            );
            const nextTotalUnread = nextAccounts.reduce(
              (sum, item) => sum + (item.enabled ? item.unread : 0),
              0,
            );
            const nextTotalMsgs = nextAccounts.reduce(
              (sum, item) => sum + (item.enabled ? item.total : 0),
              0,
            );
            return {
              ...current,
              unread: nextTotalUnread,
              total: nextTotalMsgs,
              accounts: nextAccounts,
            };
          }
          return { ...current, unread: inbox.unread, total: inbox.total };
        });
      }
      setSelectedFolder((current) => {
        if (
          values.some(
            (folder) => folder.name === current && folder.selectable,
          )
        ) {
          return current;
        }
        return (
          values.find(
            (folder) => folder.role === "inbox" && folder.selectable,
          )?.name ||
          values.find((folder) => folder.selectable)?.name ||
          ""
        );
      });
    } catch (loadError) {
      if (activeAccountIDRef.current !== requestedAccountID) return;
      setError(
        loadError instanceof Error ? loadError.message : "无法读取邮件文件夹",
      );
    } finally {
      if (activeAccountIDRef.current === requestedAccountID) {
        setLoadingFolders(false);
      }
    }
  }, [account]);

  const loadContacts = useCallback(async () => {
    if (!account) return;
    const endpoint = showCustomerContacts
      ? "/mail/contacts?include_customers=1"
      : "/mail/contacts";
    const res = await api.get<MailContact[]>(endpoint);
    if (res.code === 0 && res.data) setContacts(res.data);
  }, [account, showCustomerContacts]);

  const loadSignatures = useCallback(async () => {
    if (!account) return;
    const res = await api.get<MailSignature[]>("/mail/signatures");
    if (res.code === 0 && res.data) setSignatures(res.data);
  }, [account]);

  const loadAssistants = useCallback(async () => {
    const [res, engineRes] = await Promise.all([
      api.get<AIAssistant[]>("/ai/assistants"),
      api.get<{ enabled: boolean; model?: string }>("/ai/translation-engine"),
    ]);
    const engineModel =
      engineRes.code === 0 && engineRes.data?.enabled
        ? engineRes.data.model || ""
        : null;
    setTranslationEngineModel(engineModel);
    if (res.code !== 0 || !res.data) return;
    setAssistants(res.data);
    const preferred = res.data.find((item) => item.is_default) || res.data[0];
    if (engineModel !== null) setAssistantID(0);
    else if (preferred) setAssistantID(preferred.id);
  }, []);

  const loadMessages = useCallback(async (silent = false) => {
    if (!account || !selectedFolder) return;
    // The folder list still describes the previous account (fast switch), so
    // `selectedFolder` is a name the current mailbox may not have at all.
    if (foldersAccountID !== account.id) return;
    const requestedAccountID = account.id;
    const seq = ++loadMessagesSeqRef.current;
    if (!silent) setLoadingMessages(true);
    setError("");
    try {
      let endpoint = "";
      if (correspondenceContact) {
        const params = new URLSearchParams({
          email: correspondenceContact.email,
          page: String(page),
          page_size: "30",
        });
        endpoint = `/mail/correspondence?${params.toString()}`;
      } else {
        const params = new URLSearchParams({
          folder: selectedFolder,
          page: String(page),
          page_size: "30",
          filter: filterMode,
          sort_by: sortBy,
          sort_order: sortOrder,
        });
        if (searchQuery) {
          params.set("query", searchQuery);
          if (searchScope === "all") params.set("scope", "all");
        }
        if (startDate) params.set("start_date", startDate);
        if (endDate) params.set("end_date", endDate);
        endpoint = `/mail/messages?${params.toString()}`;
      }
      const res = await api.get<MailMessagePage>(endpoint);
      if (res.code !== 0 || !res.data)
        throw new Error(res.message || "无法读取邮件");
      if (
        activeAccountIDRef.current !== requestedAccountID ||
        loadMessagesSeqRef.current !== seq
      ) {
        return;
      }
      setPageData(res.data);
      setSelectedKeys(new Set());
    } catch (loadError) {
      if (
        activeAccountIDRef.current !== requestedAccountID ||
        loadMessagesSeqRef.current !== seq
      ) {
        return;
      }
      setError(loadError instanceof Error ? loadError.message : "无法读取邮件");
      setPageData((current) => ({
        ...current,
        messages: [],
        total: 0,
        has_more: false,
      }));
    } finally {
      if (
        activeAccountIDRef.current === requestedAccountID &&
        loadMessagesSeqRef.current === seq
      ) {
        setLoadingMessages(false);
      }
    }
  }, [
    account,
    correspondenceContact,
    endDate,
    filterMode,
    foldersAccountID,
    page,
    searchQuery,
    searchScope,
    selectedFolder,
    sortBy,
    sortOrder,
    startDate,
  ]);

  const playMailNotificationSound = useCallback(async () => {
    if (
      !account?.user_id ||
      localStorage.getItem(
        `yaerp:channels:${account.user_id}:sound-enabled`,
      ) === "false"
    )
      return;
    const AudioContextClass =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioContextClass) return;
    if (!mailAudioContextRef.current)
      mailAudioContextRef.current = new AudioContextClass();
    const context = mailAudioContextRef.current;
    if (context.state === "suspended") {
      try {
        await context.resume();
      } catch {
        return;
      }
    }
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const now = context.currentTime;
    oscillator.frequency.setValueAtTime(740, now);
    oscillator.frequency.setValueAtTime(980, now + 0.12);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(now);
    oscillator.stop(now + 0.3);
  }, [account?.user_id]);

  const previewFrameImages = useCallback(
    (images: MailFrameImage[], index: number) => {
      setInlineImagePreview({
        items: images.map((image, position) => {
          const dataType = image.src.startsWith("data:")
            ? image.src.slice(5, image.src.search(/[;,]/))
            : "";
          return {
            key: `${position}:${image.src.slice(-48)}`,
            name: image.alt || `邮件图片 ${position + 1}`,
            url: image.src,
            mimeType: dataType.startsWith("image/") ? dataType : "image/*",
          };
        }),
        index,
      });
    },
    [],
  );

  const pollStateRef = useRef({
    selectedFolderRole: selectedFolderMeta?.role,
    page,
    correspondenceContact,
    loadMessages,
    playMailNotificationSound,
  });
  pollStateRef.current = {
    selectedFolderRole: selectedFolderMeta?.role,
    page,
    correspondenceContact,
    loadMessages,
    playMailNotificationSound,
  };

  const pollMailSummary = useCallback(
    async (opts?: { silent?: boolean; forceRefresh?: boolean }) => {
      if (!account || (!opts?.forceRefresh && mailStatusPollingRef.current))
        return;
      const requestedAccountID = account.id;
      const startMutationVersion = mailMutationVersionRef.current;
      mailStatusPollingRef.current = true;
      try {
        const endpoint = opts?.forceRefresh
          ? "/mail/summary?refresh=1"
          : "/mail/summary";
        const response = await api.get<MailSummary>(endpoint);
        if (response.code !== 0 || !response.data) return;
        if (
          activeAccountIDRef.current !== requestedAccountID ||
          mailMutationVersionRef.current !== startMutationVersion
        )
          return;
        const next = response.data;
        const accountsList = next.accounts || [];
        const activeSummary = accountsList.find(
          (item) => item.id === requestedAccountID,
        );
        const activeUnread = activeSummary
          ? activeSummary.unread
          : !accountsList.length &&
              (!next.account_id || next.account_id === requestedAccountID)
            ? next.unread
            : null;
        const activeTotal = activeSummary
          ? activeSummary.total
          : !accountsList.length &&
              (!next.account_id || next.account_id === requestedAccountID)
            ? next.total
            : null;

        let activeAdded = 0;
        let otherAdded = 0;
        if (accountsList.length > 0) {
          for (const item of accountsList) {
            if (!item.enabled) continue;
            const prev = previousAccountUnreadRef.current.get(item.id);
            previousAccountUnreadRef.current.set(item.id, item.unread);
            if (prev !== undefined && item.unread > prev) {
              if (item.id === requestedAccountID) {
                activeAdded += item.unread - prev;
              } else {
                otherAdded += item.unread - prev;
              }
            }
          }
        } else if (activeUnread !== null) {
          const prev = previousAccountUnreadRef.current.get(requestedAccountID);
          previousAccountUnreadRef.current.set(requestedAccountID, activeUnread);
          if (prev !== undefined && activeUnread > prev) {
            activeAdded = activeUnread - prev;
          }
        }

        setSummary((current) => {
          if (
            current &&
            current.configured === next.configured &&
            current.enabled === next.enabled &&
            current.account_id === next.account_id &&
            current.address === next.address &&
            current.unread === next.unread &&
            current.total === next.total &&
            current.last_error === next.last_error &&
            JSON.stringify(current.accounts || []) ===
              JSON.stringify(next.accounts || [])
          ) {
            return current;
          }
          return next;
        });

        if (activeUnread !== null && activeTotal !== null) {
          setFolders((current) => {
            let changed = false;
            const updated = current.map((folder) => {
              if (
                folder.role !== "inbox" ||
                (folder.unread === activeUnread && folder.total === activeTotal)
              )
                return folder;
              changed = true;
              return { ...folder, unread: activeUnread, total: activeTotal };
            });
            return changed ? updated : current;
          });
        }

        if (!opts?.silent && (activeAdded > 0 || otherAdded > 0)) {
          if (activeAdded > 0) {
            setNotice(`收到 ${activeAdded} 封新邮件，收件箱已更新。`);
            void pollStateRef.current.playMailNotificationSound();
            if (
              pollStateRef.current.selectedFolderRole === "inbox" &&
              pollStateRef.current.page === 1 &&
              !pollStateRef.current.correspondenceContact
            ) {
              void pollStateRef.current.loadMessages(true);
            }
          } else if (otherAdded > 0) {
            setNotice(`其他绑定邮箱收到 ${otherAdded} 封新邮件。`);
            void pollStateRef.current.playMailNotificationSound();
          }
        }
      } catch {
        // Polling failures should not interrupt the current mail view.
      } finally {
        mailStatusPollingRef.current = false;
      }
    },
    [account],
  );

  useEffect(() => {
    setCurrentUser(getStoredUser());
    if (localStorage.getItem("yaerp:mail:search-scope") === "folder")
      setSearchScope("folder");
  }, []);
  useEffect(() => {
    void loadAccount();
  }, [loadAccount]);
  useEffect(() => {
    if (account)
      void Promise.all([
        loadFolders(),
        loadContacts(),
        loadSignatures(),
        loadAssistants(),
        loadBulkJobs(),
        loadOutbox(true),
      ]);
  }, [
    account,
    loadAssistants,
    loadBulkJobs,
    loadContacts,
    loadFolders,
    loadOutbox,
    loadSignatures,
  ]);
  useEffect(() => {
    if (account) void loadMessages();
  }, [account, loadMessages]);
  useEffect(() => {
    setSenderCardOpen(false);
  }, [selected?.folder, selected?.uid]);
  useEffect(() => {
    if (!compose || !focusComposeBodyRef.current) return;
    focusComposeBodyRef.current = false;
    setQuoteExpanded(true);
    const timer = window.setTimeout(() => {
      composeBodyRef.current?.focusStart();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [compose]);
  useEffect(() => {
    if (!account || !hasActiveBulkJobs) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadBulkJobs();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [account, hasActiveBulkJobs, loadBulkJobs]);
  useEffect(() => {
    if (!account || activeOutboxCount === 0) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadOutbox(true);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [account, activeOutboxCount, loadOutbox]);
  useEffect(() => {
    const prev = prevActiveOutboxRef.current;
    prevActiveOutboxRef.current = activeOutboxCount;
    if (prev > 0 && activeOutboxCount === 0) {
      void loadFolders();
      void loadContacts();
      if (failedOutboxCount === 0) {
        setNotice("后台队列邮件已全部发送完成。");
      } else {
        setError(`有 ${failedOutboxCount} 封队列邮件发送失败，请在发件队列查看并重试。`);
      }
      if (selectedFolderMeta?.role === "sent") {
        const timer = window.setTimeout(() => void loadMessages(true), 800);
        return () => window.clearTimeout(timer);
      }
    }
  }, [activeOutboxCount, failedOutboxCount, loadContacts, loadFolders, loadMessages, selectedFolderMeta?.role]);
  useEffect(() => {
    if (!account) return;
    void pollMailSummary();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void pollMailSummary();
    }, 12000);
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") {
        void pollMailSummary();
        if (hasActiveBulkJobs) void loadBulkJobs();
        if (activeOutboxCount > 0) void loadOutbox(true);
      }
    };
    window.addEventListener("focus", refreshWhenVisible);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshWhenVisible);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [account, activeOutboxCount, hasActiveBulkJobs, loadBulkJobs, loadOutbox, pollMailSummary]);
  useEffect(() => {
    setPage(1);
  }, [endDate, filterMode, sortBy, sortOrder, startDate]);
  useEffect(() => {
    const close = (event: globalThis.MouseEvent) => {
      setContextMenu(null);
      if (
        filterMenuRef.current &&
        event.target instanceof Node &&
        !filterMenuRef.current.contains(event.target)
      ) {
        setFilterMenuOpen(false);
      }
    };
    window.addEventListener("click", close);
    const closeOnScroll = (event: Event) => {
      setContextMenu(null);
      if (
        filterMenuRef.current &&
        event.target instanceof Node &&
        filterMenuRef.current.contains(event.target)
      ) {
        return;
      }
      setFilterMenuOpen(false);
    };
    window.addEventListener("scroll", closeOnScroll, true);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", closeOnScroll, true);
    };
  }, []);
  useEffect(
    () => () => {
      const context = mailAudioContextRef.current;
      mailAudioContextRef.current = null;
      if (context) void context.close();
    },
    [],
  );
  useEffect(() => {
    const baseTitle = "邮件 · YaERP 2.0";
    document.title = summary?.unread
      ? `(${summary.unread}) ${baseTitle}`
      : baseTitle;
    return () => {
      document.title = "YaERP 2.0";
    };
  }, [summary?.unread]);
  // ---- Phone shell: stacked screens, back button and overlays -------------
  const modalOpen =
    settingsOpen || signaturesOpen || contactsOpen || bulkJobsOpen;
  const composeOpen = Boolean(compose);
  const composeVisible = composeOpen && !composeMinimized;
  useEffect(() => {
    if (!composeOpen) clearComposeImages();
  }, [composeOpen]);
  useEffect(() => {
    return () => {
      clearComposeImages();
    };
  }, []);
  const composeDirty =
    Boolean(compose) && JSON.stringify(compose) !== composeSnapshotRef.current;
  const pendingBackRef = useRef<MailHistoryState | null>(null);
  const modalOpenRef = useRef(false);
  modalOpenRef.current = modalOpen;
  const selectedRef = useRef<MailMessageDetail | null>(null);
  selectedRef.current = selected;

  useEffect(() => {
    const media = window.matchMedia(MOBILE_MEDIA_QUERY);
    const sync = () => setIsMobile(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  // A reload on a deep phone URL starts again from the message list.
  useEffect(() => {
    const current = readMailHistory();
    if (current.pane !== "messages" || current.compose || current.modal)
      writeMailHistory(
        { pane: "messages", compose: false, modal: false },
        "replace",
      );
  }, []);

  const closeAllModals = useCallback(() => {
    setSettingsOpen(false);
    setSignaturesOpen(false);
    setContactsOpen(false);
    setBulkJobsOpen(false);
    setSelectedContactKeys(new Set());
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      const next = readMailHistory();
      const pending = pendingBackRef.current;
      if (pending) {
        // We navigated back ourselves: the app state is already right, only
        // make sure the entry we landed on describes it.
        pendingBackRef.current = null;
        setMobilePane(pending.pane);
        if (
          next.pane !== pending.pane ||
          next.compose !== pending.compose ||
          next.modal !== pending.modal
        )
          writeMailHistory(pending, "replace");
        return;
      }
      if (!next.compose && composeRef.current) {
        // Back leaves the mail being written in the minimized bar.
        setComposeMinimized(true);
      } else if (next.compose && (!composeRef.current || composeMinimizedRef.current)) {
        writeMailHistory({ ...next, compose: false }, "replace");
      }
      if (!next.modal && modalOpenRef.current) closeAllModals();
      const pane =
        next.pane === "detail" && !selectedRef.current ? "messages" : next.pane;
      setMobilePane(pane);
      setSwipedKey(null);
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [closeAllModals]);

  const goMobilePane = useCallback((pane: "folders" | "detail") => {
    setMobilePane(pane);
    setSwipedKey(null);
    if (!isMobileViewport()) return;
    const current = readMailHistory();
    if (current.pane === pane) return;
    writeMailHistory(
      { pane, compose: current.compose, modal: current.modal },
      current.pane === "messages" ? "push" : "replace",
    );
  }, []);

  const backToMessages = useCallback(() => {
    setSwipedKey(null);
    setMobilePane("messages");
    if (!isMobileViewport()) return;
    const current = readMailHistory();
    if (current.pane === "messages") return;
    const desired = { ...current, pane: "messages" as const };
    if (ownsHistoryEntry("pane")) {
      pendingBackRef.current = desired;
      window.history.back();
    } else {
      writeMailHistory(desired, "replace");
    }
  }, []);

  // Overlays (compose sheet, settings/contacts sheets) get their own history
  // entry on phones, so the back gesture closes them first.
  useEffect(() => {
    if (!isMobileViewport()) return;
    const current = readMailHistory();
    const desired = { ...current, compose: composeVisible, modal: modalOpen };
    if (desired.compose === current.compose && desired.modal === current.modal)
      return;
    const depth = (value: MailHistoryState) =>
      Number(value.compose) + Number(value.modal);
    if (depth(desired) > depth(current)) {
      writeMailHistory(desired, "push");
    } else if (
      depth(desired) < depth(current) &&
      (ownsHistoryEntry("compose") || ownsHistoryEntry("modal"))
    ) {
      pendingBackRef.current = desired;
      window.history.back();
    } else {
      writeMailHistory(desired, "replace");
    }
  }, [composeVisible, modalOpen]);

  useEffect(() => {
    if (composeOpen) {
      setComposeCcOpen(
        Boolean(composeRef.current?.cc || composeRef.current?.bcc),
      );
    }
  }, [composeOpen]);

  // An opened message is a pushed screen: hide the tab bar and the floating AI
  // launcher so the reading view and its action bar get the whole screen.
  useEffect(() => {
    const suppress =
      isMobile && (mobilePane === "detail" || mobileSelecting);
    document.body.classList.toggle("mobile-tabbar-suppressed", suppress);
    document.body.classList.toggle("fab-hidden", suppress);
    return () => {
      document.body.classList.remove("mobile-tabbar-suppressed");
      document.body.classList.remove("fab-hidden");
    };
  }, [isMobile, mobilePane, mobileSelecting]);

  useEffect(() => {
    if (mobileSelecting && selectedKeys.size === 0) setMobileSelecting(false);
  }, [mobileSelecting, selectedKeys]);

  useEffect(() => {
    if (!isMobile) setMobileSelecting(false);
  }, [isMobile]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    try {
      const savedLayout = window.localStorage.getItem("yaerp:mail:layout");
      if (
        savedLayout === "split-h" ||
        savedLayout === "split-v" ||
        savedLayout === "list"
      ) {
        setMailLayout(savedLayout);
      }
    } catch {
      // ignore
    }
  }, []);

  const updateMailLayout = (next: MailLayoutMode) => {
    setMailLayout(next);
    try {
      window.localStorage.setItem("yaerp:mail:layout", next);
    } catch {
      // ignore
    }
  };

  // Support deep links like /mail?account=2 or /mail?action=compose&to=foo@bar.com&subject=Order
  useEffect(() => {
    if (!account || typeof window === "undefined") return;
    const syncComposeQuery = () => {
      const params = new URLSearchParams(window.location.search);
      const targetAccountRaw = params.get("account");
      if (targetAccountRaw) {
        const targetId = Number.parseInt(targetAccountRaw, 10);
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete("account");
        window.history.replaceState(window.history.state, "", cleanUrl.toString());
        if (
          Number.isFinite(targetId) &&
          targetId > 0 &&
          targetId !== account.id &&
          accounts.some((item) => item.id === targetId && item.enabled)
        ) {
          void activateAccount(targetId);
          return;
        }
      }
      const action = params.get("action");
      const toParam = params.get("to") || "";
      const subjectParam = params.get("subject") || "";
      if (action === "compose" || toParam) {
        beginCompose({
          ...emptyCompose,
          to: toParam,
          subject: subjectParam,
        });
        setComposeFiles([]);
        setComposeView("edit");
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete("action");
        cleanUrl.searchParams.delete("to");
        cleanUrl.searchParams.delete("subject");
        window.history.replaceState({}, "", cleanUrl.toString());
      }
    };
    syncComposeQuery();
    window.addEventListener(URL_QUERY_CHANGED_EVENT, syncComposeQuery);
    window.addEventListener("popstate", syncComposeQuery);
    return () => {
      window.removeEventListener(URL_QUERY_CHANGED_EVENT, syncComposeQuery);
      window.removeEventListener("popstate", syncComposeQuery);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.id, accounts.length]);

  // Desktop keyboard shortcuts for rapid inbox triage (j/k navigate, c compose, r reply).
  const shortcutHandlerRef = useRef<(event: globalThis.KeyboardEvent) => void>(() => {});
  shortcutHandlerRef.current = (event: globalThis.KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (composeOpen || modalOpen) return;
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable)
    ) {
      return;
    }
    const key = event.key.toLowerCase();
    if (key === "c") {
      event.preventDefault();
      startNewCompose();
    } else if (key === "r" && selected) {
      event.preventDefault();
      void composeFromDetail(selected, "reply");
    } else if (key === "j" && pageData.messages.length > 0) {
      event.preventDefault();
      const idx = selected
        ? pageData.messages.findIndex((m) => messageKey(m) === messageKey(selected))
        : -1;
      const next = pageData.messages[Math.min(pageData.messages.length - 1, idx + 1)];
      if (next) void openMessage(next);
    } else if (key === "k" && pageData.messages.length > 0) {
      event.preventDefault();
      const idx = selected
        ? pageData.messages.findIndex((m) => messageKey(m) === messageKey(selected))
        : pageData.messages.length;
      const prev = pageData.messages[Math.max(0, idx - 1)];
      if (prev) void openMessage(prev);
    }
  };
  useEffect(() => {
    if (isMobile) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => shortcutHandlerRef.current(event);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isMobile]);

  const closeCompose = () => {
    if (sending) return;
    if (composeDirty && !window.confirm("放弃这封未发送的邮件？")) return;
    setCompose(null);
    setComposeFiles([]);
    setComposeMinimized(false);
  };

  /** Asks before a new mail replaces one that is being written. */
  const confirmReplaceCompose = () => {
    const current = composeRef.current;
    if (!current || JSON.stringify(current) === composeSnapshotRef.current) return true;
    if (window.confirm("还有一封未发送的邮件，继续会替换它。要继续吗？")) return true;
    setComposeMinimized(false);
    return false;
  };

  const beginCompose = (next: ComposeState) => {
    if (composeRef.current) clearComposeImages();
    composeSnapshotRef.current = JSON.stringify(next);
    setCompose(next);
    setComposeMinimized(false);
  };

  // A draft left by a reload or a closed tab comes back minimized.
  const draftRestoredRef = useRef(false);
  useEffect(() => {
    if (!account || draftRestoredRef.current) return;
    draftRestoredRef.current = true;
    if (composeRef.current) return;
    const draft = loadComposeDraft();
    if (!draft) return;
    composeSnapshotRef.current = JSON.stringify(emptyCompose);
    setCompose(draft);
    setComposeView("edit");
    setComposeMinimized(true);
  }, [account]);
  useEffect(() => {
    if (!draftRestoredRef.current) return;
    const timer = window.setTimeout(() => saveComposeDraft(compose), compose ? 400 : 0);
    return () => window.clearTimeout(timer);
  }, [compose]);

  const startNewCompose = (bulk = false) => {
    if (!confirmReplaceCompose()) return;
    beginCompose({ ...emptyCompose, bulk });
    setComposeFiles([]);
    setComposeView("edit");
  };

  useEffect(() => {
    messageDetailCacheRef.current.clear();
  }, [account?.id]);

  const refreshMail = async () => {
    messageDetailCacheRef.current.clear();
    api.invalidateReadCache("/mail/summary");
    await Promise.all([
      loadFolders(true),
      loadMessages(true),
      pollMailSummary({ silent: true, forceRefresh: true }),
    ]);
    notifyShellMailBadges(true);
  };

  const startMobileSelection = (message: MailMessageSummary) => {
    setSwipedKey(null);
    setMobileSelecting(true);
    setSelectedKeys((current) => new Set(current).add(messageKey(message)));
  };

  const exitMobileSelection = () => {
    setMobileSelecting(false);
    setSelectedKeys(new Set());
  };

  const selectFolder = (folder: MailFolder) => {
    if (!folder.selectable) return;
    setCorrespondenceContact(null);
    if (globalSearch) {
      setSearchDraft("");
      setSearchQuery("");
    }
    setSelectedFolder(folder.name);
    setSelected(null);
    setTranslation(null);
    setPage(1);
    exitMobileSelection();
    backToMessages();
  };

  const fetchDetail = async (
    message: MailMessageSummary,
    forceMarkRead = false,
  ) => {
    const params = new URLSearchParams({ folder: message.folder });
    if (forceMarkRead) params.set("unread", "1");
    const res = await api.get<MailMessageDetail>(
      `/mail/messages/${message.uid}?${params.toString()}`,
    );
    if (res.code !== 0 || !res.data)
      throw new Error(res.message || "无法打开邮件");
    return res.data;
  };

  const openMessage = async (message: MailMessageSummary) => {
    if (!isMobile && mailLayout === "list") {
      updateMailLayout("split-h");
    }
    setDetailMetaExpanded(false);
    goMobilePane("detail");
    setTranslation(null);
    const seq = ++openMessageSeqRef.current;
    const cacheKey = `${account?.id || 0}:${messageKey(message)}`;
    const cached = messageDetailCacheRef.current.get(cacheKey);
    if (cached && message.read) {
      setSelected({ ...cached, read: message.read, starred: message.starred });
      setLoadingDetail(false);
      return;
    }
    const msgKey = messageKey(message);
    const openedUnread = !message.read;
    const claimedUnreadTransition =
      openedUnread && !markingReadKeysRef.current.has(msgKey);
    if (claimedUnreadTransition) {
      markingReadKeysRef.current.add(msgKey);
    }
    setLoadingDetail(true);
    try {
      const detail = await fetchDetail(message, openedUnread);
      if (messageDetailCacheRef.current.size >= 80) {
        const oldestKey = messageDetailCacheRef.current.keys().next().value;
        if (oldestKey) messageDetailCacheRef.current.delete(oldestKey);
      }
      messageDetailCacheRef.current.set(cacheKey, detail);
      if (seq === openMessageSeqRef.current) {
        setSelected(detail);
      }
      const nextRead = Boolean(detail.read);
      setPageData((current) => ({
        ...current,
        messages: current.messages.map((item) =>
          messageKey(item) === msgKey ? { ...item, read: nextRead } : item,
        ),
      }));
      if (claimedUnreadTransition && nextRead) {
        mailMutationVersionRef.current += 1;
        applyLocalUnreadDelta(message.folder, -1);
        notifyShellMailBadges(true);
        void Promise.all([
          loadFolders(true),
          pollMailSummary({ silent: true, forceRefresh: true }),
        ]);
      }
    } catch (loadError) {
      if (seq === openMessageSeqRef.current) {
        setError(
          loadError instanceof Error ? loadError.message : "无法打开邮件",
        );
      }
    } finally {
      if (claimedUnreadTransition) {
        markingReadKeysRef.current.delete(msgKey);
      }
      if (seq === openMessageSeqRef.current) {
        setLoadingDetail(false);
      }
    }
  };

  const saveAccount = async () => {
    const nextAccErrors: {
      email_address?: string;
      password?: string;
      client_id?: string;
      client_secret?: string;
    } = {};
    if (isBlank(accountInput.email_address)) {
      nextAccErrors.email_address = "请填写邮箱地址";
    } else if (!/^\S+@\S+\.\S+$/.test(accountInput.email_address.trim())) {
      nextAccErrors.email_address = "请输入有效的邮箱地址";
    }
    if (accountInput.provider === "imap") {
      if (!editingAccountID && isBlank(accountInput.password)) {
        nextAccErrors.password = "请填写邮箱密码";
      }
    } else {
      if (isBlank(accountInput.client_id)) nextAccErrors.client_id = "请填写应用 Client ID";
      if (!editingAccountID && isBlank(accountInput.client_secret)) {
        nextAccErrors.client_secret = "请填写应用 Client Secret";
      }
    }
    if (Object.values(nextAccErrors).some(Boolean)) {
      setAccountErrors(nextAccErrors);
      setError("请补充标红的必填项后再保存。");
      focusFirstInvalidAfterRender(() => accountFormRef.current);
      return;
    }
    setAccountErrors({});
    setSavingAccount(true);
    setError("");
    setNotice("");
    try {
      const payload = { ...accountInput, id: editingAccountID || undefined };
      const res = editingAccountID
        ? await api.put<MailAccount>(
            `/mail/accounts/${editingAccountID}`,
            payload,
          )
        : await api.post<MailAccount>("/mail/accounts", payload);
      if (res.code !== 0 || !res.data)
        throw new Error(res.message || "邮箱绑定失败");
      setAccount(res.data);
      setAccountInput((current) => ({
        ...current,
        password: "",
        client_secret: "",
      }));
      setSettingsOpen(false);
      setNotice(
        `${res.data.provider_label || "邮箱"}设置已验证并保存。`,
      );
      await loadAccount();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "邮箱绑定失败");
    } finally {
      setSavingAccount(false);
    }
  };

  const testAccount = async () => {
    setTestingAccount(true);
    setError("");
    setNotice("");
    try {
      const res = await api.post<{ message: string }>(
        "/mail/accounts/test",
        { ...accountInput, id: editingAccountID || undefined },
      );
      if (res.code !== 0) throw new Error(res.message || "连接测试失败");
      setNotice(res.data?.message || "邮箱连接正常。");
    } catch (testError) {
      setError(testError instanceof Error ? testError.message : "连接测试失败");
    } finally {
      setTestingAccount(false);
    }
  };

  const runForwarding = async () => {
    setRunningForward(true);
    setError("");
    const res = await api.post("/mail/forward/run", {});
    if (res.code !== 0) setError(res.message || "自动转发检查失败");
    else setNotice("已检查新邮件并执行自动转发。");
    setRunningForward(false);
  };

  const removeAccount = async () => {
    if (!editingAccountID) return;
    const target = accounts.find((item) => item.id === editingAccountID);
    if (
      !window.confirm(
        `确定解除“${target?.email_address || "当前邮箱"}”的绑定？服务器中的邮件不会被删除。`,
      )
    )
      return;
    const res = await api.delete(`/mail/accounts/${editingAccountID}`);
    if (res.code !== 0) {
      setError(res.message || "解除绑定失败");
      return;
    }
    setSettingsOpen(false);
    setFolders([]);
    setSelectedFolder("");
    setPageData({
      folder: "",
      messages: [],
      page: 1,
      page_size: 30,
      total: 0,
      has_more: false,
    });
    await loadAccount();
  };

  const editAccount = (value: MailAccount) => {
    setEditingAccountID(value.id);
    setAccountInput(accountToInput(value));
    setSettingsOpen(true);
  };

  const addAccount = () => {
    setEditingAccountID(null);
    setAccountInput({ ...emptyAccountInput, is_default: true });
    setSettingsOpen(true);
  };

  const activateAccount = async (accountID: number) => {
    if (account?.id === accountID) return;
    setError("");
    setNotice("");
    const res = await api.post<MailAccount>(
      `/mail/accounts/${accountID}/activate`,
      {},
    );
    if (res.code !== 0 || !res.data) {
      setError(res.message || "切换邮箱失败");
      return;
    }
    setSelected(null);
    setSelectedFolder("");
    // The folder list belongs to the account that is being left; dropping it
    // here keeps its names from being sent to the new account.
    setFolders([]);
    setFoldersAccountID(null);
    setPage(1);
    setSearchDraft("");
    setSearchQuery("");
    setCorrespondenceContact(null);
    mailMutationVersionRef.current += 1;
    api.invalidateReadCache("/mail/summary");
    backToMessages();
    await loadAccount();
    setNotice(`已切换到 ${res.data.email_address}`);
  };

  const createFolder = async () => {
    const name = window.prompt("新邮件文件夹名称")?.trim();
    if (!name) return;
    const res = await api.post("/mail/folders", { name });
    if (res.code !== 0) {
      setError(res.message || "创建文件夹失败");
      return;
    }
    await loadFolders();
  };

  const renameFolder = async () => {
    if (!selectedFolderMeta || selectedFolderMeta.role !== "folder") return;
    const name = window
      .prompt("重命名邮件文件夹", selectedFolderMeta.name)
      ?.trim();
    if (!name || name === selectedFolderMeta.name) return;
    const res = await api.put("/mail/folders/rename", {
      from: selectedFolderMeta.name,
      to: name,
    });
    if (res.code !== 0) {
      setError(res.message || "重命名失败");
      return;
    }
    setSelectedFolder(name);
    await loadFolders();
  };

  const deleteFolder = async () => {
    if (
      !selectedFolderMeta ||
      selectedFolderMeta.role !== "folder" ||
      !window.confirm(`确定删除文件夹“${selectedFolderMeta.display_name}”？`)
    )
      return;
    const res = await api.delete(
      `/mail/folders?name=${encodeURIComponent(selectedFolderMeta.name)}`,
    );
    if (res.code !== 0) {
      setError(res.message || "删除文件夹失败");
      return;
    }
    setSelectedFolder("");
    await loadFolders();
  };

  const performBatch = async (
    messages: MailMessageSummary[],
    action: string,
    destination = "",
  ) => {
    if (!messages.length) return;
    if (
      action === "delete" &&
      !window.confirm(`确定删除选中的 ${messages.length} 封邮件？`)
    )
      return;
    setError("");
    const groups = new Map<string, number[]>();
    messages.forEach((message) =>
      groups.set(message.folder, [
        ...(groups.get(message.folder) || []),
        message.uid,
      ]),
    );
    mailMutationVersionRef.current += 1;
    try {
      for (const [folder, uids] of groups) {
        const res = await api.post("/mail/messages/batch", {
          folder,
          action,
          uids,
          destination,
        });
        if (res.code !== 0) throw new Error(res.message || "批量邮件操作失败");
      }
      mailMutationVersionRef.current += 1;
      const affectedKeys = new Set(messages.map(messageKey));
      for (const msg of messages) {
        const cacheKey = `${account?.id || 0}:${messageKey(msg)}`;
        if (action === "delete" || action === "move") {
          messageDetailCacheRef.current.delete(cacheKey);
        } else {
          const cached = messageDetailCacheRef.current.get(cacheKey);
          if (cached) {
            if (action === "read" || action === "unread") {
              messageDetailCacheRef.current.set(cacheKey, {
                ...cached,
                read: action === "read",
              });
            } else if (action === "star" || action === "unstar") {
              messageDetailCacheRef.current.set(cacheKey, {
                ...cached,
                starred: action === "star",
              });
            }
          }
        }
      }
      if (selected && affectedKeys.has(messageKey(selected))) {
        if (["delete", "move"].includes(action)) {
          setSelected(null);
          if (mobilePane === "detail") backToMessages();
        } else if (action === "read" || action === "unread") {
          setSelected((current) =>
            current ? { ...current, read: action === "read" } : current,
          );
        } else if (action === "star" || action === "unstar") {
          setSelected((current) =>
            current ? { ...current, starred: action === "star" } : current,
          );
        }
      }
      if (action === "read" || action === "unread") {
        const targetRead = action === "read";
        const deltaByFolder = new Map<string, number>();
        for (const msg of messages) {
          if (msg.read !== targetRead) {
            const delta = targetRead ? -1 : 1;
            deltaByFolder.set(
              msg.folder,
              (deltaByFolder.get(msg.folder) || 0) + delta,
            );
          }
        }
        setPageData((current) => ({
          ...current,
          messages: current.messages.map((item) =>
            affectedKeys.has(messageKey(item))
              ? { ...item, read: targetRead }
              : item,
          ),
        }));
        for (const [folderName, delta] of deltaByFolder) {
          applyLocalUnreadDelta(folderName, delta);
        }
      }
      setSelectedKeys(new Set());
      setSwipedKey(null);
      setNotice(`已完成 ${messages.length} 封邮件的批量操作。`);
      notifyShellMailBadges(true);
      await Promise.all([
        loadMessages(true),
        loadFolders(true),
        pollMailSummary({ silent: true, forceRefresh: true }),
      ]);
    } catch (batchError) {
      setError(
        batchError instanceof Error ? batchError.message : "批量邮件操作失败",
      );
    }
  };

  const performSelectedBatch = (action: string, destination = "") => {
    const messages = pageData.messages.filter((message) =>
      selectedKeys.has(messageKey(message)),
    );
    return performBatch(messages, action, destination);
  };

  const updateFlag = async (field: "read" | "starred", value: boolean) => {
    if (!selected) return;
    const target = selected;
    mailMutationVersionRef.current += 1;
    const res = await api.put(`/mail/messages/${target.uid}/flags`, {
      folder: target.folder,
      [field]: value,
    });
    if (res.code !== 0) {
      setError(res.message || "更新邮件状态失败");
      return;
    }
    mailMutationVersionRef.current += 1;
    const previousRead = target.read;
    const cacheKey = `${account?.id || 0}:${messageKey(target)}`;
    const cachedDetail = messageDetailCacheRef.current.get(cacheKey);
    if (cachedDetail) {
      messageDetailCacheRef.current.set(cacheKey, {
        ...cachedDetail,
        [field]: value,
      });
    }
    setSelected((current) =>
      current && messageKey(current) === messageKey(target)
        ? { ...current, [field]: value }
        : current,
    );
    setPageData((current) => ({
      ...current,
      messages: current.messages.map((item) =>
        messageKey(item) === messageKey(target)
          ? { ...item, [field]: value }
          : item,
      ),
    }));
    if (field === "read" && previousRead !== value) {
      applyLocalUnreadDelta(target.folder, value ? -1 : 1);
      notifyShellMailBadges(true);
      void Promise.all([
        loadFolders(true),
        pollMailSummary({ silent: true, forceRefresh: true }),
      ]);
    }
  };

  const moveSelectedMessage = async (destination: string) => {
    if (!selected || !destination || destination === selected.folder) return;
    await performBatch([selected], "move", destination);
  };

  const filesFromMessage = async (detail: MailMessageDetail) => {
    const files: globalThis.File[] = [];
    for (const attachment of detail.attachments) {
      const response = await api.download(
        `/mail/messages/${detail.uid}/attachments/${encodeURIComponent(attachment.part_id)}?folder=${encodeURIComponent(detail.folder)}`,
      );
      if (!response.ok) continue;
      const blob = await response.blob();
      files.push(
        new globalThis.File([blob], attachment.filename, {
          type: attachment.content_type || blob.type,
        }),
      );
    }
    return files;
  };

  const composeFromDetail = async (
    detail: MailMessageDetail,
    mode: "reply" | "replyAll" | "forward" | "edit",
  ) => {
    if (!confirmReplaceCompose()) return;
    const ownAddress = account?.email_address.toLowerCase();
    const baseSubject = detail.subject.replace(/^(re|fwd):\s*/i, "");
    const phone = isMobileViewport();
    // Replies and forwards start with an empty plain-text box at the top; the
    // original stays below as a formatted quote (tables and images intact)
    // and is attached under the user's text when sending.
    const quote = buildMailQuote(detail);
    if (mode === "forward") {
      focusComposeBodyRef.current = true;
      beginCompose({
        ...emptyCompose,
        context: "forward",
        subject: `Fwd: ${baseSubject}`,
        quote,
        references: [
          ...(detail.references || []),
          detail.message_id || "",
        ].filter(Boolean),
      });
      setComposeFiles(await filesFromMessage(detail));
    } else if (mode === "edit") {
      const sentByMe = detail.from.some(
        (item) => item.address.toLowerCase() === ownAddress,
      );
      beginCompose({
        ...emptyCompose,
        context: "new",
        to: addressValues(sentByMe ? detail.to : detail.from),
        cc: sentByMe ? addressValues(detail.cc || []) : "",
        subject: detail.subject,
        textBody: detail.text_body,
        textHTML: textToComposeHTML(detail.text_body),
        htmlBody: detail.html_body || textToHTML(detail.text_body),
        format: detail.html_body ? "html" : "text",
      });
      setComposeFiles(await filesFromMessage(detail));
    } else {
      const replyTargets = detail.reply_to?.length
        ? detail.reply_to
        : detail.from;
      const all =
        mode === "replyAll"
          ? [...detail.to, ...(detail.cc || [])].filter(
              (item) =>
                item.address.toLowerCase() !== ownAddress &&
                !replyTargets.some(
                  (target) =>
                    target.address.toLowerCase() === item.address.toLowerCase(),
                ),
            )
          : [];
      focusComposeBodyRef.current = true;
      beginCompose({
        ...emptyCompose,
        context: "reply",
        to: addressValues(replyTargets),
        cc: addressValues(all),
        subject: `Re: ${baseSubject}`,
        quote,
        inReplyTo: detail.message_id || "",
        references: [
          ...(detail.references || []),
          detail.message_id || "",
        ].filter(Boolean),
      });
      setComposeFiles([]);
    }
    // Re-editing an HTML mail on a phone opens on the rendered preview rather
    // than on the raw markup.
    setComposeView(
      phone && detail.html_body && mode === "edit" ? "preview" : "edit",
    );
  };

  const openComposeForMessage = async (
    message: MailMessageSummary,
    mode: "reply" | "replyAll" | "forward" | "edit",
  ) => {
    try {
      const reuseSelected =
        selected && messageKey(selected) === messageKey(message);
      const detail = reuseSelected
        ? selected
        : await fetchDetail(message, !message.read);
      if (!reuseSelected && !message.read && detail.read) {
        mailMutationVersionRef.current += 1;
        setPageData((current) => ({
          ...current,
          messages: current.messages.map((item) =>
            messageKey(item) === messageKey(message)
              ? { ...item, read: true }
              : item,
          ),
        }));
        applyLocalUnreadDelta(message.folder, -1);
        notifyShellMailBadges(true);
      }
      await composeFromDetail(detail, mode);
    } catch (composeError) {
      setError(
        composeError instanceof Error ? composeError.message : "无法读取原邮件",
      );
    }
  };

  const sendMessage = async () => {
    const recipients = splitAddresses(compose?.to || "");
    const nextComposeErrors: { to?: string; subject?: string } = {};
    if (!compose || !recipients.length) {
      nextComposeErrors.to = "请填写至少一位收件人";
    } else if (compose.bulk && recipients.length < 2) {
      nextComposeErrors.to = "群发邮件至少需要 2 位不同的收件人";
    }
    if (compose && isBlank(compose.subject)) {
      nextComposeErrors.subject = "请填写邮件主题";
    }
    if (nextComposeErrors.to || nextComposeErrors.subject) {
      setComposeErrors(nextComposeErrors);
      setError(nextComposeErrors.to || nextComposeErrors.subject || "请补充必填项。");
      focusFirstInvalidAfterRender(() => composeFormRef.current);
      return;
    }
    if (!compose) return;
    setComposeErrors({});
    setSending(true);
    setError("");
    try {
      const form = new FormData();
      const outgoing = buildOutgoingMail({
        ...composeBodyParts(compose),
        quote: compose.quote,
        signatureHTML: activeSignatureHTML,
      });
      const htmlBody = outgoing.html;
      const textBody = outgoing.text;
      const message = {
        to: compose.bulk ? [] : recipients,
        cc: compose.bulk ? [] : splitAddresses(compose.cc),
        bcc: compose.bulk ? [] : splitAddresses(compose.bcc),
        subject: compose.subject,
        text_body: textBody,
        html_body: htmlBody,
        in_reply_to: compose.bulk ? "" : compose.inReplyTo,
        references: compose.bulk ? [] : compose.references,
        save_to_sent: true,
        priority: compose.priority,
        request_read_receipt: compose.requestReadReceipt,
        signature_html: outgoing.signatureHTML,
      };
      form.append(
        "payload",
        JSON.stringify(
          compose.bulk ? { recipients, message } : message,
        ),
      );
      composeFiles.forEach((file) => form.append("attachments", file));
      const res = await api.form<
        MailBulkJob | { message_id?: string; queued?: boolean; queue_item?: MailSendQueueItem }
      >(
        compose.bulk ? "/mail/bulk" : "/mail/send",
        form,
      );
      if (res.code !== 0) throw new Error(res.message || "发送失败");
      const wasBulk = compose.bulk;
      setCompose(null);
      setComposeErrors({});
      setComposeFiles([]);
      setComposeMinimized(false);
      if (wasBulk) {
        setNotice("群发任务已进入发送队列。");
        setQueueModalTab("bulk");
        setBulkJobsOpen(true);
        await loadBulkJobs();
        return;
      }
      const singleData = res.data as { queued?: boolean; queue_item?: MailSendQueueItem } | undefined;
      if (singleData?.queued && singleData.queue_item) {
        setOutboxItems((prev) => [
          singleData.queue_item!,
          ...prev.filter((it) => it.id !== singleData.queue_item!.id),
        ]);
        setNotice("邮件已加入后台发送队列，您可立即继续回复其他邮件。");
        return;
      }
      setNotice("邮件已发送。");
      // Refresh folders/contacts in background so send UX finishes immediately.
      void loadFolders();
      void loadContacts();
      if (selectedFolderMeta?.role === "sent") {
        window.setTimeout(() => void loadMessages(true), 1200);
      }
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : "发送失败");
    } finally {
      setSending(false);
    }
  };

  const recipientDirectory = useMemo<RecipientDirectoryItem[]>(
    () =>
      contacts.map((c) => ({
        id: `${c.source}-${c.id}-${c.email}`,
        name: c.name || "",
        email: c.email || "",
        company: c.company || "",
        source: c.source,
      })),
    [contacts],
  );

  const applyTemplateToCompose = (tpl: MailTemplateItem) => {
    setCompose((current) => {
      if (!current) return current;
      const nextSubject = current.subject.trim() ? current.subject : tpl.subject;
      if (current.format === "html") {
        const prefix = current.htmlBody.trim() ? `${current.htmlBody}<br/><br/>` : "";
        return {
          ...current,
          subject: nextSubject,
          htmlBody: `${prefix}${textToHTML(tpl.body)}`,
        };
      }
      const nextText = current.textBody.trim()
        ? `${current.textBody}\n\n${tpl.body}`
        : tpl.body;
      return {
        ...current,
        subject: nextSubject,
        textBody: nextText,
        textHTML: textToComposeHTML(nextText),
      };
    });
    setComposeView("edit");
    setNotice(`已套用模板「${tpl.name}」`);
  };

  const sendQuickReply = async (replyText: string, replyAll: boolean): Promise<boolean> => {
    if (!selected || !account) return false;
    const ownAddress = account.email_address.toLowerCase();
    const replyTargets = selected.reply_to?.length ? selected.reply_to : selected.from;
    const toList = splitAddresses(addressValues(replyTargets));
    if (toList.length === 0) {
      setError("原邮件缺少有效发件人地址。");
      return false;
    }
    const ccTargets = replyAll
      ? [...selected.to, ...(selected.cc || [])].filter(
          (item) =>
            item.address.toLowerCase() !== ownAddress &&
            !replyTargets.some(
              (target) => target.address.toLowerCase() === item.address.toLowerCase(),
            ),
        )
      : [];
    const ccList = splitAddresses(addressValues(ccTargets));
    const baseSubject = selected.subject.replace(/^(re|fwd):\s*/i, "");
    const quote = buildMailQuote(selected);
    const defaultSig =
      signatures.find((item) => item.apply_to_reply)?.html_content ||
      account.signature_html ||
      "";

    setQuickReplying(true);
    setError("");
    try {
      const outgoing = buildOutgoingMail({
        format: "text",
        textBody: replyText,
        htmlBody: "",
        plainText: replyText,
        quote,
        signatureHTML: defaultSig,
      });
      const form = new FormData();
      form.append(
        "payload",
        JSON.stringify({
          to: toList,
          cc: ccList,
          bcc: [],
          subject: `Re: ${baseSubject}`,
          text_body: outgoing.text,
          html_body: outgoing.html,
          in_reply_to: selected.message_id || "",
          references: [...(selected.references || []), selected.message_id || ""].filter(Boolean),
          save_to_sent: true,
          priority: "normal",
          request_read_receipt: false,
          signature_html: outgoing.signatureHTML,
        }),
      );
      const res = await api.form<{ message_id?: string; queued?: boolean; queue_item?: MailSendQueueItem }>("/mail/send", form);
      if (res.code !== 0) throw new Error(res.message || "快捷回复发送失败");
      if (res.data?.queued && res.data.queue_item) {
        setOutboxItems((prev) => [
          res.data!.queue_item!,
          ...prev.filter((it) => it.id !== res.data!.queue_item!.id),
        ]);
        setNotice("快捷回复已加入后台发送队列，可继续处理其他邮件。");
        return true;
      }
      setNotice("快捷回复已发送。");
      void loadFolders();
      void loadContacts();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "快捷回复发送失败");
      return false;
    } finally {
      setQuickReplying(false);
    }
  };

  const expandQuickReplyToCompose = (draftText: string, replyAll: boolean) => {
    if (!selected) return;
    void composeFromDetail(selected, replyAll ? "replyAll" : "reply").then(() => {
      if (!draftText.trim()) return;
      setCompose((current) =>
        current
          ? {
              ...current,
              textBody: draftText,
              textHTML: textToComposeHTML(draftText),
            }
          : current,
      );
    });
  };

  const printSelectedMail = () => {
    if (!selected) return;
    const esc = (s: string) =>
      s
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    const bodyHtml = selected.html_body
      ? sanitizeRichHtml(resolveMailPartLinks(selected.html_body))
      : `<pre style="white-space:pre-wrap;font-family:inherit;line-height:1.6;">${esc(selected.text_body || "")}</pre>`;
    const htmlDoc = `<!doctype html><html><head><meta charset="utf-8"/>
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src * data: blob:; font-src data:;"/>
      <title>${esc(selected.subject)}</title>
      <style>body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:#0f172a;margin:28px;font-size:13px;}
      .meta{border-bottom:1px solid #e2e8f0;padding-bottom:14px;margin-bottom:18px;font-size:12px;color:#475569;line-height:1.7;}
      h1{font-size:18px;margin:0 0 10px;color:#0f172a;}
      img{max-width:100%;height:auto;}</style></head><body>
      <div class="meta"><h1>${esc(selected.subject)}</h1>
      <div><strong>发件人：</strong>${esc(mailAddressLabel(selected.from))}</div>
      <div><strong>收件人：</strong>${esc(mailAddressLabel(selected.to))}</div>
      ${selected.cc?.length ? `<div><strong>抄送：</strong>${esc(mailAddressLabel(selected.cc))}</div>` : ""}
      <div><strong>时间：</strong>${esc(formatDate(selected.date, true))}</div></div>
      <div>${bodyHtml}</div>
      </body></html>`;

    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    iframe.style.visibility = "hidden";
    iframe.setAttribute("sandbox", "allow-same-origin allow-modals");
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      iframe.remove();
    };
    const fallbackTimer = window.setTimeout(cleanup, 60000);
    iframe.onload = () => {
      try {
        const frameWin = iframe.contentWindow;
        if (!frameWin) {
          cleanup();
          return;
        }
        frameWin.onafterprint = () => {
          window.clearTimeout(fallbackTimer);
          cleanup();
        };
        frameWin.focus();
        frameWin.print();
      } catch {
        window.clearTimeout(fallbackTimer);
        cleanup();
      }
    };
    iframe.srcdoc = htmlDoc;
    document.body.appendChild(iframe);
  };

  const markVisibleUnreadRead = () => {
    const unreadItems = pageData.messages.filter((m) => !m.read);
    if (unreadItems.length === 0) return;
    void performBatch(unreadItems, "read");
  };

  const cancelBulkJob = async (job: MailBulkJob) => {
    setCancellingBulkJobID(job.id);
    setError("");
    try {
      const res = await api.post<MailBulkJob>(
        `/mail/bulk/jobs/${job.id}/cancel`,
        {},
      );
      if (res.code !== 0) throw new Error(res.message || "取消群发任务失败");
      await loadBulkJobs();
      setNotice("群发任务已取消。");
    } catch (cancelError) {
      setError(
        cancelError instanceof Error ? cancelError.message : "取消群发任务失败",
      );
    } finally {
      setCancellingBulkJobID(null);
    }
  };

  const mailAttachmentPath = (attachment: MailAttachment) =>
    `/mail/messages/${selected?.uid}/attachments/${encodeURIComponent(attachment.part_id)}`;
  const attachmentDownloadPath = (attachment: MailAttachment) =>
    `${mailAttachmentPath(attachment)}?folder=${encodeURIComponent(selected?.folder ?? "")}`;

  // Attachment bytes need the auth header for the buffered path, so preview asks
  // the backend for a stored signed URL first: the browser then streams the file
  // itself (range requests, progressive images, no full copy in JS memory). The
  // buffered download stays as a fallback when object storage is unavailable.
  useEffect(() => {
    if (!attachmentPreviewKey || !selected) return;
    if (attachmentPreviewLinks[attachmentPreviewKey]) return;
    if (attachmentPreviewUrls[attachmentPreviewKey]) return;
    const attachment = selected.attachments.find(
      (item) => item.part_id === attachmentPreviewKey,
    );
    if (!attachment) return;
    // The message lists a signed link for every part: the viewer loads it
    // directly, with range requests and without copying it into the page.
    if (attachment.url) {
      setAttachmentPreviewLinks((current) => ({
        ...current,
        [attachmentPreviewKey]: resolveApiPath(attachment.url!),
      }));
      return;
    }
    let cancelled = false;
    setAttachmentPreviewLoading(true);
    void (async () => {
      try {
        const link = await api.get<{ url: string }>(
          `${mailAttachmentPath(attachment)}/link?folder=${encodeURIComponent(selected.folder ?? "")}`,
        );
        if (cancelled) return;
        if (link.code === 0 && link.data?.url) {
          setAttachmentPreviewLinks((current) => ({
            ...current,
            [attachmentPreviewKey]: link.data!.url,
          }));
          setAttachmentPreviewLoading(false);
          return;
        }
      } catch {
        // Fall through to the buffered download below.
      }
      if (cancelled) return;
      try {
        const response = await api.download(attachmentDownloadPath(attachment));
        if (!response.ok) throw new Error("attachment download failed");
        const blob = await response.blob();
        if (cancelled) return;
        setAttachmentPreviewUrls((current) => ({
          ...current,
          [attachmentPreviewKey]: URL.createObjectURL(blob),
        }));
      } catch {
        if (!cancelled) {
          setError("附件预览失败，请下载后查看");
          setAttachmentPreviewKey(null);
        }
      } finally {
        if (!cancelled) setAttachmentPreviewLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attachmentPreviewKey, selected, attachmentPreviewLinks, attachmentPreviewUrls]);

  // Object URLs must be released when the message changes or the page unmounts.
  const attachmentPreviewUrlsRef = useRef<Record<string, string>>({});
  attachmentPreviewUrlsRef.current = attachmentPreviewUrls;
  useEffect(() => {
    return () => {
      Object.values(attachmentPreviewUrlsRef.current).forEach((url) =>
        URL.revokeObjectURL(url),
      );
    };
  }, []);
  useEffect(() => {
    setAttachmentPreviewKey(null);
    setAttachmentPreviewLinks({});
    setAttachmentPreviewUrls((current) => {
      Object.values(current).forEach((url) => URL.revokeObjectURL(url));
      return {};
    });
  }, [selected?.uid, selected?.folder]);

  // Closing only hides the viewer: the already fetched bytes stay cached for the
  // message that is open, so re-opening the same attachment is instant. The URLs
  // are released when the message changes or the page unmounts.
  const closeAttachmentPreview = () => {
    setAttachmentPreviewKey(null);
  };

  const downloadAttachment = async (attachment: MailAttachment) => {
    if (!selected) return;
    if (attachment.url) {
      // A native download: progress, resume, no copy of the file in the page.
      const anchor = document.createElement("a");
      anchor.href = `${resolveApiPath(attachment.url)}&download=1`;
      anchor.download = attachment.filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      return;
    }
    // Prefer the stored URL: the browser downloads it with native progress and
    // resume support instead of buffering the file in the page.
    const link = attachmentPreviewLinks[attachment.part_id];
    if (link) {
      const anchor = document.createElement("a");
      anchor.href = link;
      anchor.download = attachment.filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      return;
    }
    const response = await api.download(attachmentDownloadPath(attachment));
    if (!response.ok) {
      setError("附件下载失败");
      return;
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = attachment.filename;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const openSaveSender = (message: MailMessageSummary) => {
    const sender = message.from[0];
    if (!sender) return;
    openSaveAddress(sender);
  };

  const openSaveAddress = (sender: MailAddress) => {
    const existing = contacts.find(
      (contact) => contact.email.toLowerCase() === sender.address.toLowerCase(),
    );
    setEditingContactID(
      existing?.source === "saved" && existing.id > 0 ? existing.id : null,
    );
    setContactDraft({
      trade_customer_id: existing?.trade_customer_id,
      name: existing?.name || sender.name || "",
      company: existing?.company || "",
      email: sender.address,
      phone: existing?.phone || "",
      notes: existing?.notes || "",
    });
    setSenderCardOpen(false);
    setContactsOpen(true);
    setContactFormFocus((current) => current + 1);
  };

  const saveContact = async () => {
    if (!contactDraft.email.trim()) {
      setError("请填写联系人邮箱。");
      return;
    }
    setSavingContact(true);
    const res = editingContactID
      ? await api.put<MailContact>(
          `/mail/contacts/${editingContactID}`,
          contactDraft,
        )
      : await api.post<MailContact>("/mail/contacts", contactDraft);
    if (res.code !== 0) setError(res.message || "保存联系人失败");
    else {
      setNotice("联系人已保存。");
      setEditingContactID(null);
      setContactDraft(emptyContact);
      await loadContacts();
    }
    setSavingContact(false);
  };

  const deleteContact = async (contact: MailContact) => {
    if (
      !contactSources(contact).includes("saved") ||
      contact.id <= 0 ||
      !window.confirm(`确定删除联系人“${contact.name || contact.email}”？`)
    )
      return;
    const res = await api.delete(`/mail/contacts/${contact.id}`);
    if (res.code !== 0) setError(res.message || "删除联系人失败");
    else await loadContacts();
  };

  const editContact = (contact: MailContact) => {
    if (!contactSources(contact).includes("saved") || contact.id <= 0) return;
    setEditingContactID(contact.id);
    setContactDraft({
      trade_customer_id: contact.trade_customer_id,
      name: contact.name,
      company: contact.company,
      email: contact.email,
      phone: contact.phone || "",
      notes: contact.notes || "",
    });
    setContactFormFocus((current) => current + 1);
  };

  const toggleContact =(contact: MailContact) => {
    const key = contactKey(contact);
    setSelectedContactKeys((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleAllFilteredContacts = () => {
    setSelectedContactKeys((current) => {
      const next = new Set(current);
      if (allFilteredContactsSelected) {
        filteredContacts.forEach((contact) => next.delete(contactKey(contact)));
      } else {
        filteredContacts.forEach((contact) => next.add(contactKey(contact)));
      }
      return next;
    });
  };

  const writeSelectedContacts = (append = false) => {
    if (selectedContacts.length === 0) return;
    if (append && compose) {
      setCompose((current) => {
        if (!current) return current;
        const next = selectedContacts.reduce(
          (next, contact) => ({
            ...next,
            to: appendAddress(next.to, contact),
          }),
          current,
        );
        const shouldUseBulk =
          next.context === "new" &&
          (next.bulk || splitAddresses(next.to).length > 1);
        return shouldUseBulk
          ? { ...next, bulk: true, cc: "", bcc: "" }
          : next;
      });
    } else {
      if (!confirmReplaceCompose()) return;
      beginCompose({
        ...emptyCompose,
        bulk: selectedContacts.length > 1,
        to: selectedContacts
          .map((contact) => formatAddress(contact.name, contact.email))
          .join("; "),
      });
      setComposeFiles([]);
      setComposeView("edit");
    }
    setContactsOpen(false);
    setSelectedContactKeys(new Set());
  };

  const deleteSelectedContacts = async () => {
    const removable = selectedContacts.filter(
      (contact) => contactSources(contact).includes("saved") && contact.id > 0,
    );
    if (
      removable.length === 0 ||
      !window.confirm(`确定删除选中的 ${removable.length} 位个人联系人？`)
    )
      return;
    const results = await Promise.all(
      removable.map((contact) => api.delete(`/mail/contacts/${contact.id}`)),
    );
    const failed = results.find((result) => result.code !== 0);
    if (failed) setError(failed.message || "部分联系人删除失败");
    else setNotice(`已删除 ${removable.length} 位联系人。`);
    setSelectedContactKeys(new Set());
    await loadContacts();
  };

  const viewCorrespondence = (contact: MailContact) => {
    setCorrespondenceContact(contact);
    setContactsOpen(false);
    setSelectedContactKeys(new Set());
    setSelected(null);
    setPage(1);
    setSearchDraft("");
    setSearchQuery("");
    exitMobileSelection();
    backToMessages();
  };

  const writeToContact = (contact: MailContact) => {
    if (!confirmReplaceCompose()) return;
    beginCompose({
      ...emptyCompose,
      to: formatAddress(contact.name, contact.email),
    });
    setComposeFiles([]);
    setComposeView("edit");
    setContactsOpen(false);
    setSelectedContactKeys(new Set());
  };

  const writeToAddress = (address: MailAddress) => {
    if (!confirmReplaceCompose()) return;
    const contact = contactsByEmail.get(address.address.toLowerCase());
    beginCompose({
      ...emptyCompose,
      to: formatAddress(contact?.name || address.name, address.address),
    });
    setComposeFiles([]);
    setComposeView("edit");
    setSenderCardOpen(false);
  };

  const viewAddressCorrespondence = (address: MailAddress) => {
    const contact = contactsByEmail.get(address.address.toLowerCase());
    viewCorrespondence(
      contact || {
        id: 0,
        user_id: account?.user_id || 0,
        name: address.name || address.address,
        company: "",
        email: address.address,
        source: "saved",
      },
    );
    setSenderCardOpen(false);
  };

  const resetSignatureEditor = () => {
    setEditingSignatureID(null);
    setSignatureDraft({
      ...emptySignature,
      apply_to_new: !signatures.some((signature) => signature.apply_to_new),
      apply_to_reply: !signatures.some(
        (signature) => signature.apply_to_reply,
      ),
    });
  };

  const editSignature = (signature: MailSignature) => {
    setEditingSignatureID(signature.id);
    setSignatureDraft({
      title: signature.title,
      html_content: signature.html_content,
      apply_to_new: signature.apply_to_new,
      apply_to_reply: signature.apply_to_reply,
    });
  };

  const saveSignature = async () => {
    if (!signatureDraft.title.trim() || !signatureDraft.html_content.trim()) {
      setError("请填写落款标题和内容。");
      return;
    }
    setSavingSignature(true);
    setError("");
    const res = editingSignatureID
      ? await api.put<MailSignature>(
          `/mail/signatures/${editingSignatureID}`,
          signatureDraft,
        )
      : await api.post<MailSignature>("/mail/signatures", signatureDraft);
    if (res.code !== 0) setError(res.message || "保存邮件落款失败");
    else {
      setNotice(editingSignatureID ? "邮件落款已更新。" : "邮件落款已创建。");
      await loadSignatures();
      setEditingSignatureID(null);
      setSignatureDraft({
        ...emptySignature,
        apply_to_new: false,
        apply_to_reply: false,
      });
    }
    setSavingSignature(false);
  };

  const deleteSignature = async (signature: MailSignature) => {
    if (!window.confirm(`确定删除邮件落款“${signature.title}”？`)) return;
    const res = await api.delete(`/mail/signatures/${signature.id}`);
    if (res.code !== 0) setError(res.message || "删除邮件落款失败");
    else {
      if (editingSignatureID === signature.id) resetSignatureEditor();
      await loadSignatures();
      setNotice("邮件落款已删除。");
    }
  };

  const uploadSignatureImage = async (file: globalThis.File) => {
    const uploadRes = await api.upload(file);
    if (uploadRes.code !== 0 || !uploadRes.data?.id) {
      throw new Error(uploadRes.message || "上传落款图片失败。");
    }
    const urlRes = await api.get<{ url: string }>(
      `/files/${uploadRes.data.id}`,
    );
    if (urlRes.code !== 0 || !urlRes.data?.url) {
      throw new Error(urlRes.message || "无法读取落款图片地址。");
    }
    if (typeof window === "undefined") return urlRes.data.url;
    return new URL(urlRes.data.url, window.location.origin).toString();
  };

  const translateText = async (source: string) => {
    if (!source.trim()) {
      setError("没有可翻译的内容。");
      return;
    }
    setTranslating(true);
    setError("");
    const res = await api.post<AITranslationResult>("/mail/translate", {
      source_text: source.slice(0, 24000),
      target_language: targetLanguage,
      assistant_id: assistantID,
      aligned: true,
    });
    if (res.code !== 0 || !res.data?.content)
      setError(res.message || "邮件翻译失败");
    else setTranslation(res.data);
    setTranslating(false);
  };

  const openContextMenu = (event: MouseEvent, message: MailMessageSummary) => {
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 224)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - 430)),
      message,
    });
  };

  const contextTargets = (message: MailMessageSummary) => {
    if (selectedKeys.has(messageKey(message)) && selectedKeys.size > 1)
      return pageData.messages.filter((item) =>
        selectedKeys.has(messageKey(item)),
      );
    return [message];
  };

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    setPage(1);
    setSearchQuery(searchDraft.trim());
  };

  const toggleMessage = (message: MailMessageSummary) => {
    const key = messageKey(message);
    setSelectedKeys((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleAllVisible = () => {
    setSelectedKeys((current) => {
      const next = new Set(current);
      if (allVisibleSelected)
        pageData.messages.forEach((message) =>
          next.delete(messageKey(message)),
        );
      else
        pageData.messages.forEach((message) => next.add(messageKey(message)));
      return next;
    });
  };

  if (account === undefined)
    return (
      <AuthGuard>
        <div className="flex min-h-[calc(100dvh-var(--mobile-tabbar-offset)-var(--mobile-impersonation-offset))] items-center justify-center bg-[#F8F9FB] text-sm text-slate-500 md:min-h-[calc(100dvh-var(--app-topbar-height))]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#2F567E]" />
          正在载入邮件客户端
        </div>
      </AuthGuard>
    );

  if (!account) {
    return (
      <AuthGuard>
        <main className="min-h-[calc(100dvh-var(--mobile-tabbar-offset)-var(--mobile-impersonation-offset))] bg-white pb-20 sm:min-h-[calc(100dvh-var(--app-topbar-height))] sm:bg-[#F8F9FB] sm:p-8 sm:pb-24">
          <div className="mx-auto max-w-3xl overflow-hidden bg-white sm:rounded-2xl sm:border sm:border-slate-200/80 sm:shadow-sm">
            <div className="flex items-center gap-3 border-b border-slate-200/80 px-4 pb-4 pt-[calc(var(--safe-top)+1rem)] sm:px-6 sm:pt-5">
              <button
                type="button"
                onClick={() => router.push("/")}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 md:hidden"
                title="返回首页"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#2F567E] text-white">
                <Mail className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-lg font-semibold text-slate-950">
                  绑定工作邮箱
                </h1>
                <p className="mt-0.5 text-xs text-slate-500">
                  支持企业 IMAP / SMTP 或阿里邮箱 OpenAPI，支持多账号一键切换
                </p>
              </div>
            </div>
            <div ref={accountFormRef}>
              <AccountForm
                value={accountInput}
                onChange={(next) => {
                  setAccountInput(next);
                  setAccountErrors({});
                }}
                existing={false}
                errors={accountErrors}
              />
            </div>
            <div className="flex flex-col gap-3 border-t border-slate-200 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <div className="flex items-start gap-2 text-xs text-slate-500">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                邮箱密码或应用密钥使用服务器密钥加密保存，管理员无法查看你的邮件和凭据。
              </div>
              <div className="grid shrink-0 grid-cols-2 gap-2 sm:flex">
                <button
                  type="button"
                  onClick={() => void testAccount()}
                  disabled={testingAccount}
                  className="inline-flex h-11 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700 disabled:opacity-50 sm:h-10"
                >
                  {testingAccount && (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  )}
                  测试连接
                </button>
                <button
                  type="button"
                  onClick={() => void saveAccount()}
                  disabled={savingAccount}
                  className="inline-flex h-11 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-[#2F567E] px-4 text-sm font-semibold text-white shadow-2xs transition hover:bg-[#254566] disabled:opacity-50 sm:h-10"
                >
                  <Save className="h-4 w-4" />
                  {savingAccount ? "验证中..." : "验证并保存"}
                </button>
              </div>
            </div>
            {(error || notice) && (
              <StatusMessage error={error} notice={notice} />
            )}
          </div>
        </main>
      </AuthGuard>
    );
  }

  return (
    <AuthGuard>
      <div
        className="notranslate flex h-[calc(100dvh-var(--mobile-tabbar-offset)-var(--mobile-impersonation-offset))] flex-col overflow-hidden bg-[#F8F9FB] text-slate-800 md:h-[calc(100dvh-var(--app-topbar-height))]"
        translate="no"
      >
        <header className="hidden">
        </header>

        {(error || notice) && (
          <div className="fixed left-1/2 top-[calc(var(--mobile-impersonation-offset)+var(--safe-top)+3.75rem)] z-[85] w-[calc(100%-24px)] max-w-xl -translate-x-1/2 md:top-[calc(var(--app-topbar-height)+12px)]">
            <StatusMessage
              error={error}
              notice={notice}
              compact
              onClose={() => {
                setError("");
                setNotice("");
              }}
            />
          </div>
        )}

        <main
          className={`grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] overflow-hidden ${
            mailLayout === "list"
              ? "md:grid-cols-[228px_minmax(0,1fr)]"
              : mailLayout === "split-v"
                ? "md:grid-cols-[228px_minmax(0,1fr)]"
                : "md:grid-cols-[228px_minmax(310px,375px)_minmax(0,1fr)]"
          }`}
        >
          <aside
            className={`${mobilePane === "folders" ? "flex" : "hidden"} app-scroll min-h-0 flex-col overflow-y-auto border-r border-slate-200/80 bg-[#F8F9FB] pb-20 md:flex md:overflow-hidden md:pb-0`}
          >
            {/* Alimail Desktop Top Account Switcher + Primary Compose / Receive Bar */}
            <div className="hidden shrink-0 border-b border-slate-200/80 bg-white p-3 md:block">
              <div className="mb-2.5 flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <label className="sr-only" htmlFor="active-mail-account">
                    当前邮箱账号
                  </label>
                  <select
                    id="active-mail-account"
                    value={account.id}
                    onChange={(event) => void activateAccount(Number(event.target.value))}
                    className="block h-6 w-full truncate rounded-md bg-transparent text-xs font-semibold text-slate-950 outline-none hover:bg-slate-50"
                    title="切换当前邮箱账号"
                  >
                    {accounts.map((item) => {
                      const accUnread =
                        item.id === account.id
                          ? activeAccountUnread
                          : (accountSummaryById.get(item.id)?.unread ?? 0);
                      return (
                        <option key={item.id} value={item.id} disabled={!item.enabled}>
                          {item.display_name || item.email_address}
                          {accUnread > 0 ? ` (${accUnread} 未读)` : ""}
                          {!item.enabled ? "（已停用）" : ""}
                        </option>
                      );
                    })}
                  </select>
                  <div className="truncate text-[10px] text-slate-400">
                    {account.email_address}
                    {` · ${activeAccountUnread} 未读`}
                    {otherAccountsUnread > 0
                      ? `（其他邮箱 ${otherAccountsUnread} 未读）`
                      : ""}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={addAccount}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-slate-200 text-slate-500 transition hover:bg-slate-50 hover:text-slate-900"
                  title="添加另一个邮箱账号"
                  aria-label="添加另一个邮箱账号"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => startNewCompose()}
                  className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-[#2F567E] text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254566]"
                  title="新建邮件 (C)"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  写信
                </button>
                <button
                  type="button"
                  onClick={() => void refreshMail()}
                  className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                  title="收取新邮件"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${loadingMessages ? "animate-spin" : ""}`}
                  />
                  收信
                </button>
              </div>
            </div>
            <div className="sticky top-0 z-10 shrink-0 border-b border-slate-200 bg-white/95 pt-[var(--safe-top)] backdrop-blur md:hidden">
              <div className="flex h-14 items-center gap-1 px-1.5">
                <button
                  type="button"
                  onClick={backToMessages}
                  className="inline-flex h-10 shrink-0 items-center gap-0.5 rounded-lg pl-1 pr-2 text-sm font-medium text-sky-700 active:bg-sky-50"
                >
                  <ChevronLeft className="h-5 w-5" />
                  邮件
                </button>
                <h1 className="min-w-0 flex-1 truncate text-center text-base font-semibold text-slate-950">
                  邮箱
                </h1>
                <button
                  type="button"
                  onClick={addAccount}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-600 active:bg-slate-100"
                  aria-label="添加另一个邮箱"
                >
                  <Plus className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={() => editAccount(account)}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-600 active:bg-slate-100"
                  aria-label="邮箱设置"
                >
                  <Settings className="h-5 w-5" />
                </button>
              </div>
            </div>
            <div className="shrink-0 px-3 pt-3 md:hidden">
              <div className="px-1 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                邮箱账号
              </div>
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                {accounts.map((item) => {
                  const accUnread =
                    item.id === account.id
                      ? activeAccountUnread
                      : (accountSummaryById.get(item.id)?.unread ?? 0);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => void activateAccount(item.id)}
                      disabled={!item.enabled}
                      className="flex min-h-14 w-full items-center gap-3 border-b border-slate-100 px-3 py-2 text-left last:border-b-0 active:bg-slate-50 disabled:opacity-50"
                    >
                      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${item.id === account.id ? "bg-sky-600 text-white" : "bg-slate-100 text-slate-600"}`}>
                        {avatarText(item.display_name || item.email_address)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-slate-900">
                          {item.display_name || item.email_address}
                        </span>
                        <span className="block truncate text-xs text-slate-400">
                          {item.email_address} · {item.provider_label}
                          {!item.enabled ? "（已停用）" : ""}
                        </span>
                      </span>
                      {accUnread > 0 && (
                        <span className="shrink-0 rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-700">
                          {accUnread > 99 ? "99+" : accUnread}
                        </span>
                      )}
                      {item.id === account.id && (
                        <Check className="h-5 w-5 shrink-0 text-sky-600" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="flex h-12 shrink-0 items-center justify-between px-4 pt-2 md:h-14 md:px-3 md:pt-0">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                邮件文件夹
              </span>
              <button
                type="button"
                onClick={() => void createFolder()}
                className="ui-tooltip flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 hover:bg-white md:h-8 md:w-8"
                title="新建邮件文件夹"
                aria-label="新建邮件文件夹"
                data-tooltip="新建邮件文件夹"
              >
                <FolderPlus className="h-4 w-4" />
              </button>
            </div>
            <div className="mx-3 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-white px-1 py-1 md:mx-0 md:max-h-[46%] md:min-h-24 md:overflow-y-auto md:rounded-none md:border-0 md:bg-transparent md:px-2 md:pb-3 md:pt-0">
              {loadingFolders && folders.length === 0 ? (
                <div className="p-5 text-center text-xs text-slate-400">
                  正在读取文件夹...
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const inbox = folders.find((f) => f.role === "inbox") || folders[0];
                      if (inbox) selectFolder(inbox);
                      setFilterMode("starred");
                    }}
                    className={`mb-0.5 flex h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-[15px] transition md:h-8 md:text-[13px] ${
                      !correspondenceContact && filterMode === "starred"
                        ? "bg-amber-50 font-semibold text-amber-900 ring-1 ring-amber-200/80"
                        : "text-slate-600 hover:bg-white/80 hover:text-slate-900"
                    }`}
                  >
                    <Star className="h-4 w-4 shrink-0 text-amber-500" />
                    <span className="min-w-0 flex-1 truncate">星标邮件</span>
                  </button>
                  {folders.map((folder) => {
                  const Icon = folderIcon(folder.role);
                  const active =
                    !correspondenceContact &&
                    filterMode !== "starred" &&
                    selectedFolder === folder.name;
                  return (
                    <button
                      key={folder.name}
                      type="button"
                      onClick={() => {
                        if (filterMode === "starred") setFilterMode("all");
                        selectFolder(folder);
                      }}
                      disabled={!folder.selectable}
                      className={`mb-0.5 flex h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-[15px] transition md:h-8 md:text-[13px] ${active ? "bg-slate-900 font-semibold text-white md:bg-white md:text-slate-900 md:shadow-xs md:ring-1 md:ring-slate-200/80" : folder.selectable ? "text-slate-600 hover:bg-white/80 hover:text-slate-900 active:bg-slate-50" : "cursor-default text-slate-400"}`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="min-w-0 flex-1 truncate">
                        {folder.display_name}
                      </span>
                      {folder.unread > 0 && (
                        <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${active ? "bg-slate-900 text-white" : "bg-slate-200/90 text-slate-700"}`}>
                          {folder.unread > 99 ? "99+" : folder.unread}
                        </span>
                      )}
                    </button>
                  );
                })}
                </>
              )}
            </div>
            {/* Desktop Alimail Tools Strip */}
            <div className="hidden shrink-0 grid-cols-4 gap-1 border-t border-slate-200/80 px-2 py-2 md:grid">
              <button
                type="button"
                onClick={() => {
                  if (!confirmReplaceCompose()) return;
                  beginCompose({ ...emptyCompose, bulk: true });
                  setComposeFiles([]);
                  setComposeView("edit");
                }}
                className="flex flex-col items-center gap-0.5 rounded-lg py-1.5 text-[10px] font-medium text-slate-600 transition hover:bg-white hover:text-slate-900"
                title="新建逐封群发邮件"
              >
                <Users className="h-3.5 w-3.5 text-slate-500" />
                群发
              </button>
              <button
                type="button"
                onClick={() => {
                  setQueueModalTab(activeOutboxCount > 0 || failedOutboxCount > 0 || outboxItems.length > 0 ? "outbox" : "bulk");
                  setBulkJobsOpen(true);
                  void Promise.all([loadOutbox(), loadBulkJobs()]);
                }}
                className="relative flex flex-col items-center gap-0.5 rounded-lg py-1.5 text-[10px] font-medium text-slate-600 transition hover:bg-white hover:text-slate-900"
                title="查看后台发件队列与群发进度"
              >
                <ListChecks className="h-3.5 w-3.5 text-slate-500" />
                发件队列
                {failedOutboxCount > 0 ? (
                  <span className="absolute right-1.5 top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-rose-600 px-1 text-[9px] font-bold text-white">
                    {failedOutboxCount}
                  </span>
                ) : hasActiveQueue ? (
                  <span className="absolute right-1.5 top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-blue-600 px-1 text-[9px] font-bold text-white">
                    {activeOutboxCount || "•"}
                  </span>
                ) : null}
              </button>
              <button
                type="button"
                onClick={() => {
                  resetSignatureEditor();
                  setSignaturesOpen(true);
                }}
                className="flex flex-col items-center gap-0.5 rounded-lg py-1.5 text-[10px] font-medium text-slate-600 transition hover:bg-white hover:text-slate-900"
                title="管理邮件落款签名"
              >
                <FileText className="h-3.5 w-3.5 text-slate-500" />
                签名
              </button>
              <button
                type="button"
                onClick={() => editAccount(account)}
                className="flex flex-col items-center gap-0.5 rounded-lg py-1.5 text-[10px] font-medium text-slate-600 transition hover:bg-white hover:text-slate-900"
                title="邮箱账号与转发设置"
              >
                <Settings className="h-3.5 w-3.5 text-slate-500" />
                设置
              </button>
            </div>
            {selectedFolderMeta?.role === "folder" &&
              !correspondenceContact && (
                <div className="flex gap-2 p-3 md:border-t md:border-slate-200">
                  <button
                    type="button"
                    onClick={() => void renameFolder()}
                    className="flex h-10 flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white text-xs text-slate-600 md:h-8"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    重命名
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteFolder()}
                    className="ui-tooltip flex h-10 w-11 items-center justify-center rounded-lg border border-rose-200 bg-white text-rose-600 md:h-8 md:w-9"
                    title="删除文件夹"
                    aria-label="删除文件夹"
                    data-tooltip="删除文件夹"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            <div className="shrink-0 px-3 pt-4 md:hidden">
              <div className="px-1 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                工具
              </div>
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <MobileMenuRow
                  icon={Users}
                  label="群发邮件"
                  onClick={() => startNewCompose(true)}
                />
                <MobileMenuRow
                  icon={ListChecks}
                  label="群发任务"
                  hint={hasActiveBulkJobs ? "发送中" : undefined}
                  onClick={() => {
                    setBulkJobsOpen(true);
                    void loadBulkJobs();
                  }}
                />
                <MobileMenuRow
                  icon={FileText}
                  label="邮件落款"
                  hint={signatures.length ? `${signatures.length} 个` : undefined}
                  onClick={() => {
                    resetSignatureEditor();
                    setSignaturesOpen(true);
                  }}
                />
                <MobileMenuRow
                  icon={Settings}
                  label="邮箱设置"
                  onClick={() => editAccount(account)}
                />
              </div>
            </div>
            <div className="mx-3 mt-4 flex shrink-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white p-1 md:mx-0 md:mt-0 md:min-h-0 md:flex-1 md:shrink md:rounded-none md:border-0 md:border-t md:border-slate-200 md:bg-white/60 md:p-2">
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setContactQuery(sidebarContactQuery);
                    setContactSourceFilter("all");
                    setSelectedContactKeys(new Set());
                    setContactsOpen(true);
                  }}
                  className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 text-left text-xs font-semibold text-slate-700 transition hover:bg-white"
                  title="打开完整邮箱通讯录"
                >
                  <BookUser className="h-4 w-4 shrink-0 text-sky-600" />
                  <span className="min-w-0 flex-1 truncate">通讯录</span>
                  <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                    {contacts.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingContactID(null);
                    setContactDraft(emptyContact);
                    setContactsOpen(true);
                    setContactFormFocus((current) => current + 1);
                  }}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 transition hover:bg-white hover:text-sky-600"
                  title="新建联系人"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="mt-1.5 shrink-0 px-1">
                <label className="flex h-8 items-center gap-1.5 rounded-lg border border-slate-200/90 bg-white px-2 text-xs focus-within:border-sky-400">
                  <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <input
                    value={sidebarContactQuery}
                    onChange={(event) =>
                      setSidebarContactQuery(event.target.value)
                    }
                    placeholder="查找联系人..."
                    className="min-w-0 flex-1 bg-transparent text-xs text-slate-700 outline-none placeholder:text-slate-400"
                  />
                  {sidebarContactQuery && (
                    <button
                      type="button"
                      onClick={() => setSidebarContactQuery("")}
                      className="text-slate-400 hover:text-slate-600"
                      title="清空搜索"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </label>
              </div>
              <div className="app-scroll mt-1.5 max-h-72 overflow-y-auto pr-0.5 md:min-h-0 md:max-h-none md:flex-1">
                {sidebarFilteredContacts.length === 0 ? (
                  contacts.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => setContactsOpen(true)}
                      className="mt-1 flex w-full flex-col items-center rounded-lg border border-dashed border-slate-200 px-3 py-5 text-xs text-slate-400 hover:border-sky-200 hover:text-sky-600"
                    >
                      <UserPlus className="mb-1.5 h-4 w-4" />
                      新建第一个联系人
                    </button>
                  ) : (
                    <div className="px-2 py-6 text-center text-[11px] text-slate-400">
                      未找到匹配的联系人
                    </div>
                  )
                ) : (
                  sidebarFilteredContacts.map((contact) => {
                    const sources = contactSources(contact);
                    const badgeClass = sources.includes("erp")
                      ? "bg-emerald-50 text-emerald-700"
                      : sources.includes("alimail")
                        ? "bg-amber-50 text-amber-700"
                        : "bg-sky-50 text-sky-700";
                    return (
                      <div
                        key={contactKey(contact)}
                        className="group flex items-center gap-1 rounded-lg px-1.5 py-1 hover:bg-white"
                      >
                        <button
                          type="button"
                          onClick={() => viewCorrespondence(contact)}
                          className="flex min-h-9 min-w-0 flex-1 items-center gap-2 text-left"
                          title={`查看与 ${contact.name || contact.email} 的往来邮件`}
                        >
                          <span
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${badgeClass}`}
                          >
                            {(contact.name || contact.email)
                              .slice(0, 2)
                              .toUpperCase()}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-slate-700">
                              {contact.name || contact.company || contact.email}
                            </span>
                            <span className="block truncate text-[10px] text-slate-400">
                              {contact.email}
                            </span>
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => writeToContact(contact)}
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 opacity-0 transition hover:bg-sky-50 hover:text-sky-600 group-hover:opacity-100"
                          title={`给 ${contact.name || contact.email} 写邮件`}
                        >
                          <Send className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </aside>

          <div
            className={`min-h-0 min-w-0 flex-1 ${
              mailLayout === "split-v"
                ? "flex flex-col md:grid md:grid-rows-[42%_58%]"
                : "contents"
            }`}
          >
          <section
            className={`${mobilePane === "messages" ? "flex" : "hidden"} min-h-0 flex-col border-slate-200 bg-white md:flex ${
              mailLayout === "split-v"
                ? "md:border-b md:border-r-0"
                : mailLayout === "list"
                  ? "md:border-r-0"
                  : "md:border-r"
            }`}
          >
            <div className="shrink-0 border-b border-slate-200 px-2 pb-2 pt-[var(--safe-top)] md:p-3">
              {mobileSelecting && (
                <div className="flex h-14 items-center gap-1 md:hidden">
                  <button
                    type="button"
                    onClick={exitMobileSelection}
                    className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-600 active:bg-slate-100"
                    aria-label="退出多选"
                  >
                    <X className="h-5 w-5" />
                  </button>
                  <span className="min-w-0 flex-1 truncate text-base font-semibold text-slate-900">
                    已选 {selectedKeys.size} 封
                  </span>
                  <button
                    type="button"
                    onClick={toggleAllVisible}
                    className="inline-flex h-10 items-center rounded-lg px-3 text-sm font-medium text-sky-700 active:bg-sky-50"
                  >
                    {allVisibleSelected ? "取消全选" : "全选"}
                  </button>
                </div>
              )}
              <div
                className={`${mobileSelecting ? "hidden md:flex" : "flex"} h-14 items-center gap-1 md:mb-3 md:h-auto md:gap-2`}
              >
                <button
                  type="button"
                  onClick={() => goMobilePane("folders")}
                  className="relative inline-flex h-10 shrink-0 items-center gap-0.5 rounded-lg pl-1 pr-2 text-sm font-medium text-sky-700 active:bg-sky-50 md:hidden"
                  title="邮箱与文件夹"
                >
                  <ChevronLeft className="h-5 w-5" />
                  邮箱
                </button>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <h2 className="truncate text-base font-semibold text-slate-900 md:text-sm">
                      {correspondenceContact
                        ? `与 ${correspondenceContact.name || correspondenceContact.email} 的往来`
                        : globalSearch
                          ? `搜索“${searchQuery}”`
                          : selectedFolderMeta?.display_name || selectedFolder}
                    </h2>
                  </div>
                  <div className="mt-0.5 flex items-center gap-1 text-xs text-slate-400">
                    <span className="shrink-0">
                      {globalSearch
                        ? `${pageData.total}${pageData.has_more ? "+" : ""} 封匹配`
                        : `${pageData.total} 封`}
                      {selectedFolderMeta?.unread && !crossFolderList
                        ? ` · ${selectedFolderMeta.unread} 未读`
                        : ""}
                    </span>
                    {accounts.length > 1 ? (
                      <button
                        type="button"
                        onClick={() => setMobileAccountSwitcherOpen(true)}
                        className="inline-flex min-w-0 max-w-[180px] items-center gap-0.5 rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-[#2481CC] active:bg-sky-100 md:hidden"
                        title="点击直接切换邮箱账号"
                      >
                        <span className="truncate">{account.email_address}</span>
                        <ChevronDown className="h-3 w-3 shrink-0" />
                      </button>
                    ) : (
                      <span className="truncate md:hidden">· {account.email_address}</span>
                    )}
                  </div>
                </div>
                {mobileAccountSwitcherOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-[94] bg-slate-950/40 md:hidden"
                      onClick={() => setMobileAccountSwitcherOpen(false)}
                      aria-hidden="true"
                    />
                    <div className="fixed inset-x-0 bottom-0 z-[95] rounded-t-2xl border-t border-slate-200 bg-white p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-2xl md:hidden">
                      <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-slate-200" />
                      <div className="mb-2 flex items-center justify-between px-1">
                        <span className="text-sm font-bold text-slate-900">切换当前工作邮箱</span>
                        <button
                          type="button"
                          onClick={() => {
                            setMobileAccountSwitcherOpen(false);
                            addAccount();
                          }}
                          className="inline-flex h-7 items-center gap-1 rounded-lg bg-slate-100 px-2.5 text-xs font-semibold text-slate-700"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          添加邮箱
                        </button>
                      </div>
                      <div className="app-scroll max-h-[55dvh] space-y-1.5 overflow-y-auto">
                        {accounts.map((item) => {
                          const active = item.id === account.id;
                          const accUnread = active
                            ? activeAccountUnread
                            : (accountSummaryById.get(item.id)?.unread ?? 0);
                          return (
                            <button
                              key={item.id}
                              type="button"
                              disabled={!item.enabled}
                              onClick={() => {
                                setMobileAccountSwitcherOpen(false);
                                void activateAccount(item.id);
                              }}
                              className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition disabled:opacity-50 ${
                                active
                                  ? "border-[#2481CC]/40 bg-sky-50/80"
                                  : "border-slate-200/80 bg-white active:bg-slate-50"
                              }`}
                            >
                              <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold ${active ? "bg-[#2481CC] text-white" : "bg-slate-100 text-slate-600"}`}>
                                {(item.display_name || item.email_address).slice(0, 1).toUpperCase()}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="truncate text-sm font-semibold text-slate-900">
                                  {item.display_name || item.email_address}
                                </div>
                                <div className="truncate text-xs text-slate-500">
                                  {item.email_address}
                                </div>
                              </div>
                              {accUnread > 0 && (
                                <span className="shrink-0 rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-700">
                                  {accUnread > 99 ? "99+" : `${accUnread} 未读`}
                                </span>
                              )}
                              {active && <Check className="h-4.5 w-4.5 shrink-0 text-[#2481CC]" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </>
                )}
                {!correspondenceContact && (
                  <button
                    type="button"
                    onClick={() => setMobileSearchOpen((current) => !current)}
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg active:bg-slate-100 md:hidden ${mobileSearchOpen || searchQuery ? "text-sky-700" : "text-slate-600"}`}
                    aria-label="搜索邮件"
                  >
                    <Search className="h-5 w-5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void refreshMail()}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-600 active:bg-slate-100 md:hidden"
                  aria-label="刷新邮件"
                >
                  <RefreshCw
                    className={`h-5 w-5 ${loadingMessages || loadingFolders ? "animate-spin" : ""}`}
                  />
                </button>
                {correspondenceContact && (
                  <button
                    type="button"
                    onClick={() => {
                      setCorrespondenceContact(null);
                      setPage(1);
                    }}
                    className="flex h-10 shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-2 text-xs text-slate-500 md:h-8"
                  >
                    <X className="h-3.5 w-3.5" />
                    退出往来
                  </button>
                )}
                {!correspondenceContact && (
                  <div className="hidden items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 md:inline-flex" title="切换邮件阅读布局（阿里企业邮箱标准）">
                    <button
                      type="button"
                      onClick={() => updateMailLayout("split-h")}
                      className={`flex h-7 w-7 items-center justify-center rounded-md transition ${mailLayout === "split-h" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-400 hover:text-slate-700"}`}
                      title="左右分栏阅读"
                      aria-label="左右分栏阅读"
                    >
                      <Columns2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => updateMailLayout("split-v")}
                      className={`flex h-7 w-7 items-center justify-center rounded-md transition ${mailLayout === "split-v" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-400 hover:text-slate-700"}`}
                      title="上下分栏阅读"
                      aria-label="上下分栏阅读"
                    >
                      <Rows2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => updateMailLayout("list")}
                      className={`flex h-7 w-7 items-center justify-center rounded-md transition ${mailLayout === "list" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-400 hover:text-slate-700"}`}
                      title="宽列表模式"
                      aria-label="宽列表模式"
                    >
                      <LayoutList className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
                {!correspondenceContact && (
                  <div ref={filterMenuRef} className="relative">
                    <button
                      type="button"
                      onClick={() => setFilterMenuOpen((current) => !current)}
                      className={`ui-tooltip inline-flex h-10 w-10 items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition md:h-8 md:w-auto md:border md:px-2 ${filterMode !== "all" || startDate || endDate || sortBy !== "date" || sortOrder !== "desc" ? "bg-sky-50 text-sky-700 md:border-sky-200" : "text-slate-600 hover:bg-slate-50 md:border-slate-200"}`}
                      title="筛选和排序邮件"
                      aria-label="筛选和排序邮件"
                      data-tooltip="筛选和排序"
                    >
                      <ListFilter className="h-5 w-5 md:h-3.5 md:w-3.5" />
                      <span className="hidden md:inline">筛选</span>
                    </button>
                    {filterMenuOpen && (
                      <div
                        className="fixed inset-0 z-[94] bg-slate-950/40 md:hidden"
                        onClick={() => setFilterMenuOpen(false)}
                        aria-hidden="true"
                      />
                    )}
                    {filterMenuOpen && (
                      <div className="fixed inset-x-0 bottom-0 z-[95] rounded-t-2xl border-t border-slate-200 bg-white p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-2xl md:absolute md:inset-x-auto md:bottom-auto md:right-0 md:top-10 md:z-40 md:w-[min(300px,calc(100vw-24px))] md:rounded-lg md:border md:p-2 md:pb-2">
                        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-slate-200 md:hidden" />
                        <div className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                          筛选邮件
                        </div>
                        {(
                          [
                            ["all", "全部"],
                            ["unread", "未读"],
                            ["attachment", "包含附件"],
                            ["contacts", "来自联系人"],
                          ] as Array<[MailFilterMode, string]>
                        ).map(([value, label]) => (
                          <button
                            key={value}
                            type="button"
                            onClick={() => setFilterMode(value)}
                            className="flex h-11 w-full items-center justify-between rounded-lg px-2 text-left text-sm text-slate-700 hover:bg-slate-50 md:h-9"
                          >
                            {label}
                            {filterMode === value && (
                              <Check className="h-4 w-4 text-sky-600" />
                            )}
                          </button>
                        ))}
                        <div className="my-2 border-t border-slate-100" />
                        <div className="flex items-center gap-1.5 px-2 pb-2 text-xs font-medium text-slate-600">
                          <CalendarDays className="h-3.5 w-3.5 text-slate-400" />
                          日期范围
                        </div>
                        <div className="grid grid-cols-2 gap-2 px-2">
                          <label className="text-[10px] text-slate-400">
                            开始日期
                            <input
                              type="date"
                              value={startDate}
                              max={endDate || undefined}
                              onChange={(event) =>
                                setStartDate(event.target.value)
                              }
                              className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-2 text-xs text-slate-700 outline-none focus:border-sky-400 md:h-8"
                            />
                          </label>
                          <label className="text-[10px] text-slate-400">
                            结束日期
                            <input
                              type="date"
                              value={endDate}
                              min={startDate || undefined}
                              onChange={(event) =>
                                setEndDate(event.target.value)
                              }
                              className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-2 text-xs text-slate-700 outline-none focus:border-sky-400 md:h-8"
                            />
                          </label>
                        </div>
                        <div className="my-2 border-t border-slate-100" />
                        <div className="flex items-center gap-1.5 px-2 pb-2 text-xs font-medium text-slate-600">
                          <ArrowUpDown className="h-3.5 w-3.5 text-slate-400" />
                          排序方式
                        </div>
                        <div className="grid grid-cols-2 gap-2 px-2">
                          <button
                            type="button"
                            onClick={() => setSortBy("date")}
                            className={`h-10 rounded-lg border text-xs md:h-8 ${sortBy === "date" ? "border-sky-300 bg-sky-50 text-sky-700" : "border-slate-200 text-slate-600"}`}
                          >
                            按日期
                          </button>
                          <button
                            type="button"
                            onClick={() => setSortBy("size")}
                            className={`h-10 rounded-lg border text-xs md:h-8 ${sortBy === "size" ? "border-sky-300 bg-sky-50 text-sky-700" : "border-slate-200 text-slate-600"}`}
                          >
                            按大小
                          </button>
                          <button
                            type="button"
                            onClick={() => setSortOrder("desc")}
                            title="日期由新到旧，或大小由大到小"
                            className={`h-10 rounded-lg border text-xs md:h-8 ${sortOrder === "desc" ? "border-slate-400 bg-slate-100 text-slate-800" : "border-slate-200 text-slate-600"}`}
                          >
                            降序
                          </button>
                          <button
                            type="button"
                            onClick={() => setSortOrder("asc")}
                            title="日期由旧到新，或大小由小到大"
                            className={`h-10 rounded-lg border text-xs md:h-8 ${sortOrder === "asc" ? "border-slate-400 bg-slate-100 text-slate-800" : "border-slate-200 text-slate-600"}`}
                          >
                            升序
                          </button>
                        </div>
                        <div className="mt-2 flex justify-between border-t border-slate-100 px-2 pt-2">
                          <button
                            type="button"
                            onClick={() => {
                              setFilterMode("all");
                              setStartDate("");
                              setEndDate("");
                              setSortBy("date");
                              setSortOrder("desc");
                            }}
                            className="h-10 px-2 text-xs text-slate-500 hover:text-slate-800 md:h-8"
                          >
                            重置
                          </button>
                          <button
                            type="button"
                            onClick={() => setFilterMenuOpen(false)}
                            className="h-10 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white transition hover:bg-[#254566] md:h-8 md:px-3"
                          >
                            完成
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
              {!correspondenceContact && (
                <form
                  onSubmit={(event) => {
                    submitSearch(event);
                    if (isMobile)
                      (document.activeElement as HTMLElement | null)?.blur();
                  }}
                  className={`${mobileSearchOpen || searchQuery ? "flex" : "hidden"} gap-2 px-1 pb-1 md:flex md:px-0 md:pb-0`}
                >
                  <label className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 md:h-9">
                    <Search className="h-4 w-4 shrink-0 text-slate-400" />
                    <input
                      type="search"
                      enterKeyHint="search"
                      autoFocus={isMobile && mobileSearchOpen && !searchQuery}
                      value={searchDraft}
                      onChange={(event) => setSearchDraft(event.target.value)}
                      placeholder={
                        searchScope === "all"
                          ? "在全部邮件中搜索发件人、主题或正文"
                          : "在当前文件夹中搜索"
                      }
                      className="min-w-0 flex-1 bg-transparent text-sm outline-none [&::-webkit-search-cancel-button]:hidden"
                    />
                    {searchDraft && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchDraft("");
                          setSearchQuery("");
                          setPage(1);
                        }}
                        className="-mr-2 flex h-9 w-9 items-center justify-center md:mr-0 md:h-auto md:w-auto"
                        title="清除搜索"
                      >
                        <X className="h-3.5 w-3.5 text-slate-400" />
                      </button>
                    )}
                  </label>
                  <select
                    value={searchScope}
                    onChange={(event) => {
                      const next = event.target.value as "all" | "folder";
                      setSearchScope(next);
                      localStorage.setItem("yaerp:mail:search-scope", next);
                      setPage(1);
                    }}
                    className="h-10 w-[5.5rem] shrink-0 rounded-lg border border-slate-200 bg-white px-1.5 text-xs text-slate-600 outline-none focus:border-sky-400 md:h-9"
                    aria-label="搜索范围"
                    title="搜索范围：全部邮件包括收件箱、已发送、草稿和自定义文件夹"
                  >
                    <option value="all">全部</option>
                    <option value="folder">本文件夹</option>
                  </select>
                  <button
                    type="submit"
                    className="h-10 shrink-0 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white transition hover:bg-[#254566] md:h-9"
                  >
                    搜索
                  </button>
                </form>
              )}
              {!correspondenceContact && (
                <div className="mt-2 flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  <button
                    type="button"
                    onClick={toggleAllVisible}
                    className={`hidden h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition md:inline-flex ${
                      allVisibleSelected
                        ? "border-[#2F567E] bg-[#2F567E] text-white"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                    }`}
                    title="全选/取消全选本页"
                  >
                    <CheckSquare className="h-3 w-3" />
                    全选
                  </button>
                  {(
                    [
                      ["all", "全部"],
                      ["unread", "未读"],
                      ["starred", "星标"],
                      ["attachment", "有附件"],
                      ["contacts", "联系人"],
                    ] as Array<[MailFilterMode, string]>
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setFilterMode(value)}
                      className={`h-7 shrink-0 rounded-md px-2.5 text-[11px] font-medium transition ${
                        filterMode === value
                          ? "bg-[#2F567E] text-white"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200/70"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                  {pageData.messages.some((m) => !m.read) && (
                    <button
                      type="button"
                      onClick={markVisibleUnreadRead}
                      className="ml-auto hidden h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-blue-700 transition hover:bg-blue-50 md:inline-flex"
                      title="将本页所有未读邮件标为已读"
                    >
                      <MailOpen className="h-3 w-3" />
                      本页全已读
                    </button>
                  )}
                  {(startDate || endDate) && (
                    <span className="shrink-0 truncate text-[11px] text-slate-500">
                      {startDate || "最早"}~{endDate || "今天"}
                    </span>
                  )}
                </div>
              )}
            </div>
            {selectedKeys.size > 0 && (
              <div className="hidden min-h-12 shrink-0 items-center gap-1 overflow-x-auto border-b border-sky-100 bg-sky-50 px-3 md:flex">
                <span className="mr-2 shrink-0 text-xs font-semibold text-sky-800">
                  已选 {selectedKeys.size} 封
                </span>
                <button
                  type="button"
                  onClick={() => void performSelectedBatch("read")}
                  className="h-8 shrink-0 rounded-lg px-2 text-xs text-slate-600 hover:bg-white"
                >
                  标为已读
                </button>
                <button
                  type="button"
                  onClick={() => void performSelectedBatch("unread")}
                  className="h-8 shrink-0 rounded-lg px-2 text-xs text-slate-600 hover:bg-white"
                >
                  标为未读
                </button>
                <button
                  type="button"
                  onClick={() => void performSelectedBatch("star")}
                  className="h-8 shrink-0 rounded-lg px-2 text-xs text-slate-600 hover:bg-white"
                >
                  加星标
                </button>
                <label className="flex h-8 shrink-0 items-center rounded-lg bg-white px-2 text-xs text-slate-600">
                  <Folder className="mr-1 h-3.5 w-3.5" />
                  <select
                    value=""
                    onChange={(event) =>
                      void performSelectedBatch("move", event.target.value)
                    }
                    className="bg-transparent outline-none"
                  >
                    <option value="">移动到</option>
                    {folders
                      .filter((folder) => folder.selectable)
                      .map((folder) => (
                        <option key={folder.name} value={folder.name}>
                          {folder.display_name}
                        </option>
                      ))}
                  </select>
                </label>
                <button
                  type="button"
                  onClick={() => void performSelectedBatch("delete")}
                  className="ml-auto inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-rose-600 hover:bg-rose-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  批量删除
                </button>
              </div>
            )}
            <PullToRefresh
              onRefresh={refreshMail}
              enabled={isMobile && !mobileSelecting}
              className="pb-28 md:pb-0"
            >
              {loadingMessages ? (
                <div className="flex h-40 items-center justify-center text-sm text-slate-400">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  正在读取邮件
                </div>
              ) : pageData.messages.length === 0 ? (
                <div className="flex h-60 flex-col items-center justify-center px-6 text-center text-sm text-slate-400 md:h-52">
                  <MailOpen className="mb-3 h-10 w-10 text-slate-300 md:h-9 md:w-9" />
                  {searchQuery || filterMode !== "all" || startDate || endDate
                    ? "没有匹配的邮件"
                    : correspondenceContact
                      ? "还没有往来邮件"
                      : "这个文件夹里还没有邮件"}
                  <span className="mt-1 text-xs text-slate-300 md:hidden">
                    下拉可刷新
                  </span>
                </div>
              ) : (
                pageData.messages.map((message) => {
                  const key = messageKey(message);
                  const checked = selectedKeys.has(key);
                  const showCheckbox = !isMobile || mobileSelecting;
                  const messageFolder = crossFolderList
                    ? foldersByName.get(message.folder)
                    : selectedFolderMeta;
                  const counterpart =
                    messageFolder?.role === "sent"
                      ? mailAddressLabel(message.to, "未知收件人")
                      : mailAddressLabel(message.from);
                  return (
                  <SwipeableRow
                    key={key}
                    enabled={isMobile}
                    open={swipedKey === key}
                    onOpenChange={(open) => setSwipedKey(open ? key : null)}
                    onLongPress={() => {
                      if (mobileSelecting) toggleMessage(message);
                      else startMobileSelection(message);
                    }}
                    actions={
                      mobileSelecting ? undefined : (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              void performBatch(
                                [message],
                                message.read ? "unread" : "read",
                              )
                            }
                            className="flex flex-1 flex-col items-center justify-center gap-1 bg-sky-600 text-[11px] font-medium text-white"
                          >
                            {message.read ? (
                              <Mail className="h-5 w-5" />
                            ) : (
                              <MailOpen className="h-5 w-5" />
                            )}
                            {message.read ? "未读" : "已读"}
                          </button>
                          <button
                            type="button"
                            onClick={() => void performBatch([message], "delete")}
                            className="flex flex-1 flex-col items-center justify-center gap-1 bg-rose-600 text-[11px] font-medium text-white"
                          >
                            <Trash2 className="h-5 w-5" />
                            删除
                          </button>
                        </>
                      )
                    }
                  >
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      if (isMobile && mobileSelecting) {
                        toggleMessage(message);
                        return;
                      }
                      void openMessage(message);
                    }}
                    onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
                      if (event.key === "Enter") void openMessage(message);
                    }}
                    onContextMenu={(event) => {
                      // Long-press on phones starts multi-select instead.
                      if (isMobile) {
                        event.preventDefault();
                        return;
                      }
                      openContextMenu(event, message);
                    }}
                    className={`group relative flex w-full cursor-pointer gap-2.5 border-b border-slate-100 px-3 py-3 text-left transition hover:bg-slate-50/80 ${
                      (selected && messageKey(selected) === key && !isMobile) || (isMobile && checked)
                        ? "border-l-2 border-l-slate-900 bg-slate-100/75"
                        : "border-l-2 border-l-transparent bg-white"
                    }`}
                  >
                    {!isMobile && (
                      <div
                        className="absolute right-2 top-2 z-10 hidden items-center gap-0.5 rounded-lg border border-slate-200/90 bg-white/95 p-0.5 shadow-sm backdrop-blur group-hover:flex"
                        onClick={(event) => event.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => void performBatch([message], message.read ? "unread" : "read")}
                          className="flex h-6 w-6 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                          title={message.read ? "标为未读" : "标为已读"}
                          aria-label={message.read ? "标为未读" : "标为已读"}
                        >
                          {message.read ? <Mail className="h-3.5 w-3.5" /> : <MailOpen className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => void performBatch([message], message.starred ? "unstar" : "star")}
                          className={`flex h-6 w-6 items-center justify-center rounded-md hover:bg-slate-100 ${message.starred ? "text-amber-500" : "text-slate-500 hover:text-slate-900"}`}
                          title={message.starred ? "取消星标" : "加星标"}
                          aria-label={message.starred ? "取消星标" : "加星标"}
                        >
                          <Star className={`h-3.5 w-3.5 ${message.starred ? "fill-current" : ""}`} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void performBatch([message], "delete")}
                          className="flex h-6 w-6 items-center justify-center rounded-md text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                          title="删除邮件"
                          aria-label="删除邮件"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                    {showCheckbox ? (
                      <input
                        type="checkbox"
                        checked={checked}
                        onClick={(event) => event.stopPropagation()}
                        onChange={() => toggleMessage(message)}
                        className="mt-1 h-5 w-5 shrink-0 accent-sky-600 md:h-4 md:w-4"
                        aria-label={`选择邮件 ${message.subject}`}
                      />
                    ) : (
                      <span
                        className={`relative mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${message.read ? "bg-slate-100 text-slate-500" : "bg-sky-100 text-sky-700"}`}
                        aria-hidden="true"
                      >
                        {avatarText(counterpart)}
                        {!message.read && (
                          <span className="absolute -left-0.5 top-0 h-2.5 w-2.5 rounded-full border-2 border-white bg-sky-500" />
                        )}
                      </span>
                    )}
                    <span
                      className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${message.read ? "bg-transparent" : "bg-sky-500"} ${showCheckbox ? "" : "hidden"}`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span
                          className={`min-w-0 flex-1 truncate text-sm ${message.read ? "font-medium text-slate-700" : "font-semibold text-slate-950"}`}
                        >
                          {counterpart}
                        </span>
                        <span className="shrink-0 text-[11px] text-slate-400">
                          {formatDate(message.date)}
                        </span>
                      </div>
                      <div
                        className={`mt-1 truncate text-sm ${message.read ? "text-slate-500" : "font-medium text-slate-800"}`}
                      >
                        {message.subject}
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-400">
                        {message.starred && (
                          <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                        )}
                        {message.has_attachment && (
                          <>
                            <Paperclip className="h-3 w-3" />
                            附件
                          </>
                        )}
                        <span>{formatBytes(message.size)}</span>
                        {crossFolderList && (
                          <span className="truncate rounded bg-slate-100 px-1.5 py-0.5 text-slate-500">
                            {messageFolder?.display_name || message.folder}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  </SwipeableRow>
                  );
                })
              )}
            </PullToRefresh>
            <div
              className={`${page <= 1 && !pageData.has_more ? "hidden md:flex" : "flex"} h-12 shrink-0 items-center gap-3 border-t border-slate-200 px-3 pr-16 text-xs text-slate-500 md:justify-between md:pr-3`}
            >
              <span>第 {pageData.page} 页</span>
              <div className="flex gap-1">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((current) => Math.max(1, current - 1))}
                  className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 disabled:opacity-40 md:h-8 md:w-8"
                  title="上一页"
                  aria-label="上一页"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={!pageData.has_more}
                  onClick={() => setPage((current) => current + 1)}
                  className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 disabled:opacity-40 md:h-8 md:w-8"
                  title="下一页"
                  aria-label="下一页"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
            {!mobileSelecting && (
              <button
                type="button"
                onClick={() => startNewCompose()}
                className="fixed bottom-[calc(var(--mobile-fab-bottom)+0.75rem)] right-3 z-[55] flex h-12 items-center gap-2 rounded-2xl bg-[#2F567E] px-4 text-sm font-semibold text-white shadow-lg shadow-[#2F567E]/25 transition hover:bg-[#254566] active:scale-95 md:hidden"
                aria-label="写邮件"
              >
                <Pencil className="h-4 w-4" />
                写邮件
              </button>
            )}
            {mobileSelecting && (
              <div className="fixed inset-x-0 bottom-0 z-[60] grid grid-cols-5 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_rgba(15,23,42,0.06)] md:hidden">
                <MobileActionButton
                  icon={MailOpen}
                  label="已读"
                  onClick={() => void performSelectedBatch("read")}
                />
                <MobileActionButton
                  icon={Mail}
                  label="未读"
                  onClick={() => void performSelectedBatch("unread")}
                />
                <MobileActionButton
                  icon={Star}
                  label="星标"
                  onClick={() => void performSelectedBatch("star")}
                />
                <label className="relative flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-slate-600 active:bg-slate-100">
                  <Folder className="h-5 w-5" />
                  移动
                  <select
                    value=""
                    onChange={(event) =>
                      void performSelectedBatch("move", event.target.value)
                    }
                    className="absolute inset-0 opacity-0"
                    aria-label="移动到文件夹"
                  >
                    <option value="">移动到</option>
                    {folders
                      .filter((folder) => folder.selectable)
                      .map((folder) => (
                        <option key={folder.name} value={folder.name}>
                          {folder.display_name}
                        </option>
                      ))}
                  </select>
                </label>
                <MobileActionButton
                  icon={Trash2}
                  label="删除"
                  danger
                  onClick={() => void performSelectedBatch("delete")}
                />
              </div>
            )}
          </section>

          <section
            className={`${
              mobilePane === "detail"
                ? "flex"
                : mailLayout === "list"
                  ? "hidden"
                  : "hidden md:flex"
            } min-h-0 flex-col bg-white`}
          >
            <div className="shrink-0 border-b border-slate-200 bg-white pt-[var(--safe-top)] md:hidden">
              <div className="flex h-14 items-center gap-0.5 px-1.5">
                <button
                  type="button"
                  onClick={backToMessages}
                  className="inline-flex h-10 min-w-0 max-w-[45%] items-center gap-0.5 rounded-lg pl-1 pr-2 text-sm font-medium text-sky-700 active:bg-sky-50"
                >
                  <ChevronLeft className="h-5 w-5 shrink-0" />
                  <span className="truncate">
                    {correspondenceContact
                      ? "往来邮件"
                      : selectedFolderMeta?.display_name || "邮件"}
                  </span>
                </button>
                <div className="flex-1" />
                {selected && !loadingDetail && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        translation
                          ? setTranslation(null)
                          : void translateText(
                              selected.text_body.trim() ||
                                htmlToText(selected.html_body),
                            )
                      }
                      disabled={translating}
                      className={`flex h-10 w-10 items-center justify-center rounded-lg active:bg-slate-100 disabled:opacity-60 ${translation ? "text-emerald-600" : "text-indigo-600"}`}
                      aria-label={translation ? "恢复原始邮件" : "全文对照翻译"}
                    >
                      {translating ? (
                        <Loader2 className="h-5 w-5 animate-spin" />
                      ) : (
                        <Languages className="h-5 w-5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void composeFromDetail(selected, "edit")}
                      className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-600 active:bg-slate-100"
                      aria-label="复制并编辑为新邮件"
                    >
                      <Copy className="h-5 w-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void updateFlag("starred", !selected.starred)}
                      className={`flex h-10 w-10 items-center justify-center rounded-lg active:bg-slate-100 ${selected.starred ? "text-amber-500" : "text-slate-600"}`}
                      aria-label={selected.starred ? "取消星标" : "添加星标"}
                    >
                      <Star
                        className={`h-5 w-5 ${selected.starred ? "fill-current" : ""}`}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => void updateFlag("read", !selected.read)}
                      className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-600 active:bg-slate-100"
                      aria-label={selected.read ? "标记未读" : "标记已读"}
                    >
                      {selected.read ? (
                        <Mail className="h-5 w-5" />
                      ) : (
                        <MailOpen className="h-5 w-5" />
                      )}
                    </button>
                  </>
                )}
              </div>
            </div>
            {loadingDetail ? (
              <div className="flex h-full items-center justify-center text-sm text-slate-400">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                正在打开邮件
              </div>
            ) : !selected ? (
              <div className="flex h-full min-h-80 flex-col items-center justify-center text-sm text-slate-400">
                <Mail className="mb-3 h-10 w-10 text-slate-200" />
                选择一封邮件查看内容
              </div>
            ) : (
              <>
                <div className="hidden min-h-13 shrink-0 items-center gap-1.5 overflow-x-auto border-b border-slate-200/80 bg-white px-4 md:flex md:overflow-visible">
                  <button
                    type="button"
                    onClick={() => void composeFromDetail(selected, "reply")}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white transition hover:bg-slate-800"
                    title="回复 (R)"
                    aria-label="回复"
                  >
                    <Reply className="h-3.5 w-3.5" />
                    回复
                  </button>
                  <button
                    type="button"
                    onClick={() => void composeFromDetail(selected, "replyAll")}
                    className="ui-tooltip inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                    title="回复全部"
                    aria-label="回复全部"
                    data-tooltip="回复全部"
                  >
                    <ReplyAll className="h-3.5 w-3.5" />
                    <span className="hidden xl:inline">全部</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void composeFromDetail(selected, "forward")}
                    className="ui-tooltip inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                    title="转发"
                    aria-label="转发"
                    data-tooltip="转发"
                  >
                    <Forward className="h-3.5 w-3.5" />
                    <span className="hidden xl:inline">转发</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void composeFromDetail(selected, "edit")}
                    className="ui-tooltip flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                    title="复制并编辑为新邮件"
                    aria-label="复制并编辑为新邮件"
                    data-tooltip="复制并编辑为新邮件"
                  >
                    <Copy className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => openSaveSender(selected)}
                    className="ui-tooltip flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                    title="保存发件人"
                    aria-label="保存发件人"
                    data-tooltip="保存发件人"
                  >
                    <UserPlus className="h-4 w-4" />
                  </button>
                  <div className="mx-1 h-4 w-px shrink-0 bg-slate-200" />
                  <button
                    type="button"
                    onClick={() =>
                      void updateFlag("starred", !selected.starred)
                    }
                    className={`ui-tooltip flex h-8 w-8 shrink-0 items-center justify-center rounded-lg hover:bg-slate-100 ${selected.starred ? "text-amber-500" : "text-slate-500"}`}
                    title={selected.starred ? "取消星标" : "添加星标"}
                    aria-label={selected.starred ? "取消星标" : "添加星标"}
                    data-tooltip={selected.starred ? "取消星标" : "添加星标"}
                  >
                    <Star
                      className={`h-4 w-4 ${selected.starred ? "fill-current" : ""}`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => void updateFlag("read", !selected.read)}
                    className="ui-tooltip flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                    title={selected.read ? "标记未读" : "标记已读"}
                    aria-label={selected.read ? "标记未读" : "标记已读"}
                    data-tooltip={selected.read ? "标记未读" : "标记已读"}
                  >
                    {selected.read ? (
                      <Mail className="h-4 w-4" />
                    ) : (
                      <MailOpen className="h-4 w-4" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void translateText(
                        selected.text_body.trim() ||
                          htmlToText(selected.html_body),
                      )
                    }
                    className="ui-tooltip inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    title="使用 AI 按原文逐段对照翻译整封邮件"
                    aria-label="全文对照翻译"
                    data-tooltip="全文对照翻译"
                  >
                    <Languages className="h-3.5 w-3.5 text-blue-600" />
                    AI 翻译
                  </button>
                  {selectedSenderAddress && (
                    <button
                      type="button"
                      onClick={() => viewAddressCorrespondence(selectedSenderAddress)}
                      className="ui-tooltip inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      title="查看与发件人的全部往来邮件"
                      aria-label="查看往来邮件"
                      data-tooltip="往来邮件"
                    >
                      <History className="h-3.5 w-3.5 text-slate-500" />
                      <span className="hidden xl:inline">往来</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={printSelectedMail}
                    className="ui-tooltip flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                    title="打印邮件"
                    aria-label="打印邮件"
                    data-tooltip="打印邮件"
                  >
                    <Printer className="h-4 w-4" />
                  </button>
                  <label
                    className="ui-tooltip ml-auto flex h-9 shrink-0 items-center gap-1 rounded-lg px-2 text-slate-500 hover:bg-slate-100"
                    title="移动到文件夹"
                    data-tooltip="移动到其他邮件文件夹"
                  >
                    <Folder className="h-4 w-4" />
                    <select
                      value=""
                      onChange={(event) =>
                        void moveSelectedMessage(event.target.value)
                      }
                      className="max-w-24 bg-transparent text-xs outline-none"
                    >
                      <option value="">移动</option>
                      {folders
                        .filter(
                          (folder) =>
                            folder.selectable &&
                            folder.name !== selected.folder,
                        )
                        .map((folder) => (
                          <option key={folder.name} value={folder.name}>
                            {folder.display_name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={() => void performBatch([selected], "delete")}
                    className="ui-tooltip flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-rose-500 hover:bg-rose-50"
                    title="删除邮件"
                    aria-label="删除邮件"
                    data-tooltip="删除邮件"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <div className="app-scroll min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 md:py-5">
                  <h2 className="break-words text-lg font-semibold leading-7 text-slate-950 md:text-xl md:leading-8">
                    {selected.subject}
                  </h2>
                  <div className="mt-4 flex items-start gap-3 border-b border-slate-100 pb-4">
                    <MailAvatar
                      src={selectedSenderAvatar}
                      label={mailAddressLabel(selected.from)}
                      className="h-10 w-10"
                    />
                    <div className="relative min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => setSenderCardOpen((current) => !current)}
                        className="flex max-w-full flex-wrap items-baseline gap-x-2 gap-y-0.5 text-left hover:text-sky-700"
                        title="查看发件人资料"
                      >
                        <span className="text-sm font-semibold text-slate-800">
                          {selectedSenderAddress
                            ? mailAddressLabel([selectedSenderAddress])
                            : "未知发件人"}
                        </span>
                        {selectedSenderAddress?.address && (
                          <span className="break-all text-xs font-normal text-slate-500">
                            {selectedSenderAddress.address}
                          </span>
                        )}
                      </button>
                      {senderCardOpen && selectedSenderAddress && (
                        <div
                          className="absolute left-0 top-7 z-30 w-[min(340px,calc(100vw-40px))] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl"
                          onClick={(event) => event.stopPropagation()}
                        >
                          <div className="flex items-start gap-3 border-b border-slate-100 p-4">
                            <MailAvatar
                              src={selectedSenderAvatar}
                              label={mailAddressLabel([selectedSenderAddress])}
                              className="h-11 w-11"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-sm font-semibold text-slate-900">
                                {mailAddressLabel([selectedSenderAddress])}
                              </div>
                              <div className="mt-1 flex items-start gap-1.5">
                                <span className="min-w-0 select-all break-all pt-0.5 text-xs text-sky-700">
                                  {selectedSenderAddress.address}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void copyAddress(selectedSenderAddress.address)
                                  }
                                  className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-1.5 text-[11px] font-medium transition ${
                                    copiedAddress === selectedSenderAddress.address
                                      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                      : "border-slate-200 text-slate-500 hover:border-sky-200 hover:bg-sky-50 hover:text-sky-700"
                                  }`}
                                  title="复制邮箱地址"
                                  aria-label="复制邮箱地址"
                                >
                                  {copiedAddress === selectedSenderAddress.address ? (
                                    <>
                                      <Check className="h-3 w-3" />
                                      已复制
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="h-3 w-3" />
                                      复制
                                    </>
                                  )}
                                </button>
                              </div>
                              {selectedSenderContact?.company && (
                                <div className="mt-1 truncate text-xs text-slate-400">
                                  {selectedSenderContact.company}
                                </div>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => setSenderCardOpen(false)}
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100"
                              title="关闭"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          <div className="grid grid-cols-3 divide-x divide-slate-100">
                            <button
                              type="button"
                              onClick={() => writeToAddress(selectedSenderAddress)}
                              className="flex h-11 items-center justify-center gap-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                            >
                              <Send className="h-3.5 w-3.5" />
                              写信
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                viewAddressCorrespondence(selectedSenderAddress)
                              }
                              className="flex h-11 items-center justify-center gap-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                            >
                              <MailOpen className="h-3.5 w-3.5" />
                              往来邮件
                            </button>
                            <button
                              type="button"
                              onClick={() => openSaveAddress(selectedSenderAddress)}
                              className="flex h-11 items-center justify-center gap-1.5 text-xs font-medium text-sky-700 hover:bg-sky-50"
                            >
                              {selectedSenderContact?.source === "saved" ? (
                                <Pencil className="h-3.5 w-3.5" />
                              ) : (
                                <UserPlus className="h-3.5 w-3.5" />
                              )}
                              {selectedSenderContact?.source === "saved"
                                ? "编辑备注"
                                : "加联系人"}
                            </button>
                          </div>
                        </div>
                      )}
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="break-all">
                          发给 {mailAddressLabel(selected.to)}
                          {selected.cc?.length
                            ? `，抄送 ${mailAddressLabel(selected.cc)}`
                            : ""}
                        </span>
                        <button
                          type="button"
                          onClick={() => setDetailMetaExpanded((curr) => !curr)}
                          className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium text-blue-700 hover:bg-blue-50"
                        >
                          {detailMetaExpanded ? "收起详情" : "详情"}
                        </button>
                      </div>
                      {detailMetaExpanded && (
                        <div className="mt-2 space-y-1 rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-[11px] text-slate-600">
                          <div>
                            <span className="inline-block w-14 text-slate-400">发件人</span>
                            <span className="break-all text-slate-800">{mailAddressLabel(selected.from)}</span>
                          </div>
                          <div>
                            <span className="inline-block w-14 text-slate-400">收件人</span>
                            <span className="break-all text-slate-800">{mailAddressLabel(selected.to)}</span>
                          </div>
                          {selected.cc?.length ? (
                            <div>
                              <span className="inline-block w-14 text-slate-400">抄送</span>
                              <span className="break-all text-slate-800">{mailAddressLabel(selected.cc)}</span>
                            </div>
                          ) : null}
                          <div>
                            <span className="inline-block w-14 text-slate-400">时间</span>
                            <span>{formatDate(selected.date, true)} · {formatBytes(selected.size)}</span>
                          </div>
                        </div>
                      )}
                      <div className="mt-0.5 text-xs text-slate-400 sm:hidden">
                        {formatDate(selected.date, true)}
                      </div>
                    </div>
                    <div className="hidden shrink-0 text-right text-xs text-slate-400 sm:block">
                      {formatDate(selected.date, true)}
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                    <select
                      value={targetLanguage}
                      onChange={(event) =>
                        setTargetLanguage(event.target.value)
                      }
                      className="h-10 rounded-lg border border-slate-200 bg-white px-2 md:h-8"
                      aria-label="翻译目标语言"
                    >
                      {translationLanguages.map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                    {assistants.length + (translationEngineModel !== null ? 1 : 0) > 1 && (
                      <select
                        value={assistantID}
                        onChange={(event) =>
                          setAssistantID(Number(event.target.value))
                        }
                        className="h-10 max-w-52 rounded-lg border border-slate-200 bg-white px-2 md:h-8"
                        aria-label="翻译方式"
                      >
                        {translationEngineModel !== null && (
                          <option value={0}>
                            翻译引擎 · {translationEngineModel}
                          </option>
                        )}
                        {assistants.map((assistant) => (
                          <option key={assistant.id} value={assistant.id}>
                            {assistant.name} · {assistant.model}
                          </option>
                        ))}
                      </select>
                    )}
                    {translating && (
                      <span className="inline-flex items-center gap-1 text-indigo-600">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        AI 正在生成全文对照译文
                      </span>
                    )}
                    {translation && (
                      <span className="inline-flex items-center gap-2 rounded-lg bg-emerald-50 px-2 py-1 text-emerald-700">
                        正在显示逐段对照译文 ·{" "}
                        {translation.assistant_name || translation.model}
                        <button
                          type="button"
                          onClick={() => {
                            setTranslation(null);
                          }}
                          className="ui-tooltip rounded text-emerald-600 hover:text-emerald-800"
                          title="恢复原始邮件"
                          aria-label="恢复原始邮件"
                          data-tooltip="恢复原始邮件"
                          data-tooltip-side="top"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </span>
                    )}
                  </div>
                  {selected.attachments.some(
                    (attachment) => !attachment.inline,
                  ) && (
                    <div className="flex flex-wrap gap-2 border-b border-slate-100 py-3">
                      {selected.attachments
                        .filter((attachment) => !attachment.inline)
                        .map((attachment) => (
                          <div
                            key={attachment.part_id}
                            className="flex w-full max-w-full items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 pl-3 pr-1 hover:border-sky-200 hover:bg-sky-50/60 sm:w-auto"
                          >
                            <button
                              type="button"
                              onClick={() => setAttachmentPreviewKey(attachment.part_id)}
                              className="flex min-h-11 min-w-0 flex-1 items-center gap-2 py-2 text-left"
                              title={`在线预览 ${attachment.filename}`}
                            >
                              <File className="h-4 w-4 shrink-0 text-sky-600" />
                              <span className="min-w-0">
                                <span className="block max-w-56 truncate text-xs font-medium text-slate-700">
                                  {attachment.filename}
                                </span>
                                <span className="block text-[10px] text-slate-400">
                                  {formatBytes(attachment.size)} · 点击预览
                                </span>
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void downloadAttachment(attachment)}
                              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-white hover:text-sky-600 md:h-8 md:w-8"
                              title={`下载 ${attachment.filename}`}
                              aria-label={`下载 ${attachment.filename}`}
                            >
                              <Download className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                    </div>
                  )}
                  <div className="py-4 md:py-5">
                    <MailBodyFrame
                      key={messageKey(selected)}
                      title="邮件正文"
                      srcDoc={iframeDocument(displayedMailHTML)}
                      onImageClick={previewFrameImages}
                    />
                  </div>
                </div>
                <MailQuickReplyBox
                  recipientLabel={
                    selectedSenderAddress
                      ? mailAddressLabel([selectedSenderAddress])
                      : "发件人"
                  }
                  hasMultipleRecipients={
                    selected.to.length + (selected.cc?.length || 0) > 1
                  }
                  sending={quickReplying}
                  onSend={sendQuickReply}
                  onExpandFullCompose={expandQuickReplyToCompose}
                />
                <div className="grid shrink-0 grid-cols-5 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
                  <MobileActionButton
                    icon={Reply}
                    label="回复"
                    onClick={() => void composeFromDetail(selected, "reply")}
                  />
                  <MobileActionButton
                    icon={ReplyAll}
                    label="全部回复"
                    onClick={() => void composeFromDetail(selected, "replyAll")}
                  />
                  <MobileActionButton
                    icon={Forward}
                    label="转发"
                    onClick={() => void composeFromDetail(selected, "forward")}
                  />
                  <label className="relative flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-slate-600 active:bg-slate-100">
                    <Folder className="h-5 w-5" />
                    移动
                    <select
                      value=""
                      onChange={(event) =>
                        void moveSelectedMessage(event.target.value)
                      }
                      className="absolute inset-0 opacity-0"
                      aria-label="移动到文件夹"
                    >
                      <option value="">移动到</option>
                      {folders
                        .filter(
                          (folder) =>
                            folder.selectable &&
                            folder.name !== selected.folder,
                        )
                        .map((folder) => (
                          <option key={folder.name} value={folder.name}>
                            {folder.display_name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <MobileActionButton
                    icon={Trash2}
                    label="删除"
                    danger
                    onClick={() => void performBatch([selected], "delete")}
                  />
                </div>
              </>
            )}
          </section>
          </div>
        </main>
      </div>

      {attachmentPreviewKey && selected && (
        <FilePreviewModal
          items={selected.attachments
            .filter((attachment) => !attachment.inline)
            .map<FilePreviewItem>((attachment) => ({
              key: attachment.part_id,
              name: attachment.filename,
              url:
                attachmentPreviewLinks[attachment.part_id] ||
                attachmentPreviewUrls[attachment.part_id],
              mimeType: attachment.content_type,
              size: attachment.size,
              meta: attachment.content_type || undefined,
            }))}
          index={Math.max(
            0,
            selected.attachments
              .filter((attachment) => !attachment.inline)
              .findIndex((attachment) => attachment.part_id === attachmentPreviewKey),
          )}
          onIndexChange={(next) => {
            const list = selected.attachments.filter(
              (attachment) => !attachment.inline,
            );
            setAttachmentPreviewKey(list[next]?.part_id ?? null);
          }}
          onClose={closeAttachmentPreview}
          emptyHint="该附件类型暂不支持在线预览，请下载后查看。"
        />
      )}
      {inlineImagePreview && (
        <FilePreviewModal
          items={inlineImagePreview.items}
          index={inlineImagePreview.index}
          onIndexChange={(next) =>
            setInlineImagePreview((current) =>
              current ? { ...current, index: next } : current,
            )
          }
          onClose={() => setInlineImagePreview(null)}
        />
      )}
      {attachmentPreviewLoading && (
        <div className="pointer-events-none fixed bottom-5 left-1/2 z-[80] -translate-x-1/2 rounded-full bg-slate-900/90 px-4 py-2 text-xs text-white shadow-lg">
          正在加载附件预览...
        </div>
      )}

      {contextMenu && (
        <div
          className="fixed z-[100] w-52 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-2xl"
          style={{ left: contextMenu.x, top: Math.max(8, contextMenu.y) }}
          onClick={(event) => event.stopPropagation()}
        >
          <ContextButton
            icon={MailOpen}
            label="打开邮件"
            onClick={() => void openMessage(contextMenu.message)}
          />
          <ContextButton
            icon={Reply}
            label="回复"
            onClick={() =>
              void openComposeForMessage(contextMenu.message, "reply")
            }
          />
          <ContextButton
            icon={ReplyAll}
            label="回复全部"
            onClick={() =>
              void openComposeForMessage(contextMenu.message, "replyAll")
            }
          />
          <ContextButton
            icon={Forward}
            label="转发"
            onClick={() =>
              void openComposeForMessage(contextMenu.message, "forward")
            }
          />
          <ContextButton
            icon={Copy}
            label="复制并编辑"
            onClick={() =>
              void openComposeForMessage(contextMenu.message, "edit")
            }
          />
          <ContextButton
            icon={UserPlus}
            label="保存发件人"
            onClick={() => openSaveSender(contextMenu.message)}
          />
          <div className="my-1 border-t border-slate-100" />
          <ContextButton
            icon={contextMenu.message.read ? Mail : MailOpen}
            label={contextMenu.message.read ? "标为未读" : "标为已读"}
            onClick={() =>
              void performBatch(
                contextTargets(contextMenu.message),
                contextMenu.message.read ? "unread" : "read",
              )
            }
          />
          <ContextButton
            icon={Star}
            label={contextMenu.message.starred ? "取消星标" : "添加星标"}
            onClick={() =>
              void performBatch(
                contextTargets(contextMenu.message),
                contextMenu.message.starred ? "unstar" : "star",
              )
            }
          />
          {folders.find((folder) => folder.role === "archive") && (
            <ContextButton
              icon={Archive}
              label="归档"
              onClick={() =>
                void performBatch(
                  contextTargets(contextMenu.message),
                  "move",
                  folders.find((folder) => folder.role === "archive")!.name,
                )
              }
            />
          )}
          <label className="flex h-9 w-full items-center gap-2.5 px-3 text-sm text-slate-700 hover:bg-slate-50">
            <Folder className="h-4 w-4 shrink-0" />
            <select
              value=""
              onChange={(event) => {
                const destination = event.target.value;
                if (!destination) return;
                void performBatch(
                  contextTargets(contextMenu.message),
                  "move",
                  destination,
                );
                setContextMenu(null);
              }}
              className="min-w-0 flex-1 bg-transparent text-sm outline-none"
            >
              <option value="">移动到文件夹</option>
              {folders
                .filter(
                  (folder) =>
                    folder.selectable &&
                    folder.name !== contextMenu.message.folder,
                )
                .map((folder) => (
                  <option key={folder.name} value={folder.name}>
                    {folder.display_name}
                  </option>
                ))}
            </select>
          </label>
          <ContextButton
            icon={Trash2}
            label={
              selectedKeys.size > 1 &&
              selectedKeys.has(messageKey(contextMenu.message))
                ? `删除所选 ${selectedKeys.size} 封`
                : "删除邮件"
            }
            danger
            onClick={() =>
              void performBatch(contextTargets(contextMenu.message), "delete")
            }
          />
        </div>
      )}

      {settingsOpen && (
        <ModalShell
          title={editingAccountID ? "邮箱设置" : "添加邮箱"}
          subtitle="同一员工可同时绑定多个邮箱，并随时切换当前账号"
          onClose={() => setSettingsOpen(false)}
          maxWidth="max-w-3xl"
        >
          <div className="min-h-0 overflow-y-auto">
            <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3 sm:px-6">
              <MailAvatar
                src={currentUser?.avatar}
                label={formatUserDisplayName(currentUser?.username) || account?.email_address || "我"}
                className="h-12 w-12"
              />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-slate-800">我的头像</div>
                <div className="mt-0.5 text-xs leading-5 text-slate-400">
                  显示在你发出的邮件上，与个人设置中的头像相同。对方邮箱里的头像由对方的邮件服务商决定。
                </div>
              </div>
              <label
                className={`inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-600 hover:bg-slate-50 ${uploadingAvatar ? "pointer-events-none opacity-50" : ""}`}
              >
                {uploadingAvatar ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ImagePlus className="h-3.5 w-3.5" />
                )}
                {currentUser?.avatar ? "更换头像" : "设置头像"}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/gif,image/webp"
                  className="sr-only"
                  aria-label="上传头像"
                  onChange={(event) => {
                    void uploadOwnAvatar(event.target.files?.[0]);
                    event.target.value = "";
                  }}
                />
              </label>
            </div>
            {accounts.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3 sm:px-6">
                {accounts.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setEditingAccountID(item.id);
                      setAccountInput(accountToInput(item));
                    }}
                    className={`inline-flex h-9 min-w-0 items-center gap-2 rounded-lg border px-3 text-xs ${editingAccountID === item.id ? "border-sky-300 bg-white font-semibold text-sky-700" : "border-slate-200 bg-white text-slate-600"}`}
                    title={`编辑 ${item.email_address}`}
                  >
                    <Mail className="h-3.5 w-3.5 shrink-0" />
                    <span className="max-w-44 truncate">{item.email_address}</span>
                    <span className="text-[10px] text-slate-400">
                      {item.provider_label}
                    </span>
                    {item.is_default && <Check className="h-3.5 w-3.5" />}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setEditingAccountID(null);
                    setAccountInput({ ...emptyAccountInput, is_default: true });
                  }}
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-dashed border-slate-300 px-3 text-xs font-medium text-slate-600"
                >
                  <Plus className="h-3.5 w-3.5" />
                  添加邮箱
                </button>
              </div>
            )}
            <div ref={accountFormRef}>
              <AccountForm
                value={accountInput}
                onChange={(next) => {
                  setAccountInput(next);
                  setAccountErrors({});
                }}
                existing={Boolean(editingAccountID)}
                errors={accountErrors}
                signatureCount={signatures.length}
                onManageSignatures={() => {
                  setSettingsOpen(false);
                  resetSignatureEditor();
                  setSignaturesOpen(true);
                }}
              />
            </div>
            {(error || notice) && (
              <StatusMessage error={error} notice={notice} />
            )}
          </div>
          <div className="flex flex-col gap-3 border-t border-slate-200 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            {editingAccountID ? (
              <button
                type="button"
                onClick={() => void removeAccount()}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-rose-200 px-3 text-sm text-rose-600 sm:h-9"
              >
                <Trash2 className="h-4 w-4" />
                解除绑定
              </button>
            ) : (
              <span />
            )}
            <div className="flex flex-wrap justify-end gap-2">
              {accountInput.provider === "imap" &&
                accountInput.auto_forward_enabled &&
                editingAccountID && (
                <button
                  type="button"
                  onClick={() => void runForwarding()}
                  disabled={runningForward}
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-sky-200 px-3 text-sm text-sky-700 disabled:opacity-50"
                >
                  {runningForward ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Forward className="h-4 w-4" />
                  )}
                  立即检查转发
                </button>
                )}
              <button
                type="button"
                onClick={() => void testAccount()}
                disabled={testingAccount}
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm text-slate-700 disabled:opacity-50 sm:h-9"
              >
                {testingAccount && <Loader2 className="h-4 w-4 animate-spin" />}
                测试
              </button>
              <button
                type="button"
                onClick={() => void saveAccount()}
                disabled={savingAccount}
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#2F567E] px-4 text-sm font-semibold text-white shadow-2xs transition hover:bg-[#254566] disabled:opacity-50 sm:h-9"
              >
                <Save className="h-4 w-4" />
                {editingAccountID ? "保存" : "验证并添加"}
              </button>
            </div>
          </div>
        </ModalShell>
      )}

      {signaturesOpen && (
        <ModalShell
          title="邮件落款"
          subtitle="为新邮件、回复和转发设置不同的 HTML 落款"
          onClose={() => setSignaturesOpen(false)}
          maxWidth="max-w-6xl"
        >
          <div className="grid min-h-0 flex-1 lg:grid-cols-[280px_minmax(0,1fr)]">
            <aside className="border-b border-slate-200 bg-slate-50 p-3 lg:border-b-0 lg:border-r">
              <div className="flex items-center justify-between gap-2 px-1 pb-3">
                <div>
                  <div className="text-sm font-semibold text-slate-800">
                    已保存 {signatures.length} / 10
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    默认项在写信时自动选择
                  </div>
                </div>
                <button
                  type="button"
                  onClick={resetSignatureEditor}
                  disabled={signatures.length >= 10}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2F567E] px-2.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254566] disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                  新建
                </button>
              </div>
              <div className="flex max-h-52 gap-2 overflow-x-auto lg:max-h-[65dvh] lg:flex-col lg:overflow-y-auto lg:overflow-x-hidden">
                {signatures.length === 0 ? (
                  <div className="flex min-h-28 w-full flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 px-4 text-center text-xs text-slate-400">
                    <FileText className="mb-2 h-5 w-5" />
                    尚未创建落款
                  </div>
                ) : (
                  signatures.map((signature) => (
                    <div
                      key={signature.id}
                      className={`group min-w-52 rounded-lg border p-3 transition lg:min-w-0 ${editingSignatureID === signature.id ? "border-sky-300 bg-white shadow-sm" : "border-slate-200 bg-white/70 hover:border-slate-300"}`}
                    >
                      <button
                        type="button"
                        onClick={() => editSignature(signature)}
                        className="block w-full text-left"
                      >
                        <div className="truncate text-sm font-semibold text-slate-800">
                          {signature.title}
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1">
                          {signature.apply_to_new && (
                            <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] text-sky-700">
                              新邮件
                            </span>
                          )}
                          {signature.apply_to_reply && (
                            <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] text-emerald-700">
                              回复/转发
                            </span>
                          )}
                          {!signature.apply_to_new &&
                            !signature.apply_to_reply && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                                手动选择
                              </span>
                            )}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setSignatureDraft({
                            title: `${signature.title} 副本`,
                            html_content: signature.html_content,
                            apply_to_new: false,
                            apply_to_reply: false,
                          })
                        }
                        disabled={signatures.length >= 10}
                        className="mt-2 hidden items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-sky-700 disabled:opacity-40 group-hover:inline-flex lg:inline-flex lg:opacity-0 lg:group-hover:opacity-100"
                      >
                        <Copy className="h-3 w-3" />
                        复制一份
                      </button>
                    </div>
                  ))
                )}
              </div>
            </aside>
            <section className="min-h-0 overflow-y-auto p-4 sm:p-5">
              <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                <label>
                  <span className="mb-1.5 block text-xs font-medium text-slate-600">
                    落款标题
                  </span>
                  <input
                    value={signatureDraft.title}
                    onChange={(event) =>
                      setSignatureDraft((current) => ({
                        ...current,
                        title: event.target.value,
                      }))
                    }
                    placeholder="例如：外贸业务签名"
                    maxLength={100}
                    className="h-11 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-sky-400 sm:h-10"
                  />
                </label>
                <div className="flex h-10 items-center gap-4 rounded-lg border border-slate-200 px-3 text-xs text-slate-600">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={signatureDraft.apply_to_new}
                      onChange={(event) =>
                        setSignatureDraft((current) => ({
                          ...current,
                          apply_to_new: event.target.checked,
                        }))
                      }
                      className="h-4 w-4 accent-sky-600"
                    />
                    新邮件
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={signatureDraft.apply_to_reply}
                      onChange={(event) =>
                        setSignatureDraft((current) => ({
                          ...current,
                          apply_to_reply: event.target.checked,
                        }))
                      }
                      className="h-4 w-4 accent-sky-600"
                    />
                    回复/转发
                  </label>
                </div>
              </div>
              <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(320px,0.65fr)]">
                <div className="min-w-0">
                  <span className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-600">
                    <Code2 className="h-3.5 w-3.5" />
                    落款内容
                  </span>
                  <MailSignatureEditor
                    value={signatureDraft.html_content}
                    onChange={(htmlContent) =>
                      setSignatureDraft((current) => ({
                        ...current,
                        html_content: htmlContent,
                      }))
                    }
                    onUploadImage={uploadSignatureImage}
                    displayName={account?.display_name || formatUserDisplayName(account?.username)}
                    emailAddress={account?.email_address}
                  />
                </div>
                <div>
                  <span className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-600">
                    <Eye className="h-3.5 w-3.5" />
                    实时预览
                  </span>
                  <iframe
                    title="邮件落款预览"
                    sandbox={mailFrameSandbox}
                    srcDoc={iframeDocument(
                      signatureDraft.html_content ||
                        '<span style="color:#94a3b8">在左侧输入落款内容后，这里会显示发送效果。</span>',
                    )}
                    className="min-h-[466px] w-full rounded-lg border border-slate-200 bg-white"
                  />
                </div>
              </div>
              {(error || notice) && (
                <div className="mt-4">
                  <StatusMessage error={error} notice={notice} compact />
                </div>
              )}
            </section>
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 sm:px-5">
            <div>
              {editingSignatureID && (
                <button
                  type="button"
                  onClick={() => {
                    const signature = signatures.find(
                      (item) => item.id === editingSignatureID,
                    );
                    if (signature) void deleteSignature(signature);
                  }}
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-rose-200 px-3 text-sm text-rose-600 hover:bg-rose-50"
                >
                  <Trash2 className="h-4 w-4" />
                  删除落款
                </button>
              )}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setSignaturesOpen(false)}
                className="h-9 rounded-lg border border-slate-200 px-3 text-sm text-slate-600"
              >
                关闭
              </button>
              <button
                type="button"
                onClick={() => void saveSignature()}
                disabled={savingSignature || (!editingSignatureID && signatures.length >= 10)}
                className="inline-flex h-9 items-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-40"
              >
                {savingSignature ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                {editingSignatureID ? "保存修改" : "创建落款"}
              </button>
            </div>
          </div>
        </ModalShell>
      )}

      {contactsOpen && (
        <ModalShell
          title="邮箱通讯录"
          subtitle="自动聚合往来联系人、个人联系人、阿里邮箱与权限范围内的 ERP 客户"
          onClose={() => {
            setContactsOpen(false);
            setSelectedContactKeys(new Set());
          }}
          maxWidth="max-w-7xl"
        >
          <div className="app-scroll grid h-[82dvh] max-h-[760px] min-h-0 flex-1 grid-rows-[auto_minmax(260px,1fr)_auto] overflow-y-auto lg:grid-cols-[176px_minmax(0,1fr)_300px] lg:grid-rows-1 lg:overflow-hidden">
            <aside className="flex shrink-0 gap-2 overflow-x-auto border-b border-slate-200 bg-slate-50 p-3 lg:min-h-0 lg:flex-col lg:overflow-y-auto lg:border-b-0 lg:border-r">
              <div className="hidden px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400 lg:block">
                联系人来源
              </div>
              {(
                [
                  ["all", "全部联系人", contactCounts.all],
                  ["erp", "ERP 客户", contactCounts.erp],
                  ["saved", "个人联系人", contactCounts.saved],
                  ["alimail", "阿里邮箱", contactCounts.alimail],
                ] as Array<[ContactSourceFilter, string, number]>
              )
                .filter(
                  ([value]) => value !== "erp" || showCustomerContacts,
                )
                .map(([value, label, count]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => {
                    setContactSourceFilter(value);
                    setSelectedContactKeys(new Set());
                  }}
                  className={`flex h-10 shrink-0 items-center gap-2 rounded-lg px-3 text-sm transition lg:w-full ${contactSourceFilter === value ? "bg-white font-semibold text-sky-700 shadow-sm" : "text-slate-600 hover:bg-white"}`}
                >
                  <BookUser className="h-4 w-4 shrink-0" />
                  <span className="min-w-0 flex-1 truncate text-left">{label}</span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500">
                    {count}
                  </span>
                </button>
              ))}
              <div className="mt-auto hidden rounded-lg border border-emerald-100 bg-emerald-50 p-3 text-xs leading-5 text-emerald-700 lg:block">
                往来邮件收发会自动沉淀到个人联系人；ERP 客户按当前账号权限隔离展示。
              </div>
            </aside>

            <section className="flex min-h-0 flex-col overflow-hidden border-b border-slate-200 bg-white lg:border-b-0 lg:border-r">
              <div className="shrink-0 border-b border-slate-200 p-3 sm:p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-slate-900">
                      {contactSourceFilter === "all"
                        ? "全部联系人"
                        : contactSourceFilter === "erp"
                          ? "ERP 客户"
                          : contactSourceFilter === "alimail"
                            ? "阿里邮箱通讯录"
                            : "个人联系人"}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-400">
                      当前显示 {filteredContacts.length} 位联系人
                    </div>
                  </div>
                  <label className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 sm:max-w-sm">
                    <Search className="h-4 w-4 shrink-0 text-slate-400" />
                    <input
                      value={contactQuery}
                      onChange={(event) => setContactQuery(event.target.value)}
                      placeholder="搜索姓名、公司、邮箱或电话"
                      className="min-w-0 flex-1 bg-transparent text-sm outline-none"
                    />
                    {contactQuery && (
                      <button
                        type="button"
                        onClick={() => setContactQuery("")}
                        className="text-slate-400 hover:text-slate-600"
                        title="清空搜索"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </label>
                  <label className="inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 text-xs font-medium text-amber-800">
                    <input
                      type="checkbox"
                      checked={showCustomerContacts}
                      onChange={(event) => {
                        setShowCustomerContacts(event.target.checked);
                        setContactSourceFilter("all");
                        setSelectedContactKeys(new Set());
                      }}
                      className="h-4 w-4 accent-amber-600"
                    />
                    包含 ERP 客户
                  </label>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={toggleAllFilteredContacts}
                    disabled={filteredContacts.length === 0}
                    className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-600 disabled:opacity-40"
                  >
                    <CheckSquare className="h-4 w-4" />
                    {allFilteredContactsSelected ? "取消全选" : "全选当前"}
                  </button>
                  <button
                    type="button"
                    onClick={() => writeSelectedContacts(Boolean(compose))}
                    disabled={selectedContacts.length === 0}
                    className="inline-flex h-9 items-center gap-2 rounded-lg bg-sky-600 px-3 text-xs font-semibold text-white disabled:opacity-40"
                  >
                    {compose ? (
                      <UserPlus className="h-4 w-4" />
                    ) : (
                      <Send className="h-4 w-4" />
                    )}
                    {selectedContacts.length > 1
                      ? compose
                        ? "加入并逐封群发"
                        : "逐封群发"
                      : compose
                        ? "加入收件人"
                        : "写邮件"}
                    {selectedContacts.length > 0 &&
                      ` (${selectedContacts.length})`}
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteSelectedContacts()}
                    disabled={selectedSavedContactCount === 0}
                    className="inline-flex h-9 items-center gap-2 rounded-lg border border-rose-200 px-3 text-xs font-medium text-rose-600 disabled:opacity-40"
                  >
                    <Trash2 className="h-4 w-4" />
                    删除个人联系人
                    {selectedSavedContactCount > 0 &&
                      ` (${selectedSavedContactCount})`}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingContactID(null);
                      setContactDraft(emptyContact);
                      setContactFormFocus((current) => current + 1);
                    }}
                    className="ml-auto inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-600"
                  >
                    <UserPlus className="h-4 w-4" />
                    新建联系人
                  </button>
                </div>
              </div>

              <div className="app-scroll min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
                {filteredContacts.length === 0 ? (
                  <div className="flex h-full min-h-52 flex-col items-center justify-center px-6 text-center text-sm text-slate-400">
                    <BookUser className="mb-3 h-8 w-8 text-slate-300" />
                    <div>没有匹配的联系人</div>
                    <div className="mt-1 text-xs">
                      可以调整筛选条件，或在右侧新建个人联系人。
                    </div>
                  </div>
                ) : (
                  <>
                  <div className="divide-y divide-slate-100 md:hidden">
                    {filteredContacts.map((contact) => {
                      const checked = selectedContactKeys.has(
                        contactKey(contact),
                      );
                      const editable =
                        contactSources(contact).includes("saved") &&
                        contact.id > 0;
                      return (
                        <div
                          key={contactKey(contact)}
                          className={`flex items-start gap-3 px-3 py-3 ${checked ? "bg-sky-50/70" : ""}`}
                        >
                          <label className="flex h-10 w-8 shrink-0 items-center justify-center">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleContact(contact)}
                              className="h-5 w-5 accent-sky-600"
                              aria-label={`选择 ${contact.name || contact.email}`}
                            />
                          </label>
                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() => viewCorrespondence(contact)}
                              className="block w-full text-left"
                            >
                              <span className="block truncate text-sm font-semibold text-slate-800">
                                {contact.name || contact.email}
                              </span>
                              <span className="block truncate text-xs text-sky-700">
                                {contact.email}
                              </span>
                              <span className="mt-0.5 block truncate text-[11px] text-slate-400">
                                {contact.company || "未填写公司"} ·{" "}
                                {contactSourceLabel(contact)}
                              </span>
                            </button>
                            <div className="mt-2 flex gap-1">
                              <button
                                type="button"
                                onClick={() => writeToContact(contact)}
                                className="inline-flex h-9 items-center gap-1 rounded-lg bg-sky-50 px-3 text-xs font-medium text-sky-700"
                              >
                                <Send className="h-3.5 w-3.5" />
                                写信
                              </button>
                              <button
                                type="button"
                                onClick={() => viewCorrespondence(contact)}
                                className="inline-flex h-9 items-center gap-1 rounded-lg bg-slate-100 px-3 text-xs font-medium text-slate-600"
                              >
                                <MailOpen className="h-3.5 w-3.5" />
                                往来
                              </button>
                              {editable && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => editContact(contact)}
                                    className="ml-auto flex h-9 w-9 items-center justify-center rounded-lg text-slate-500"
                                    aria-label="编辑联系人"
                                  >
                                    <Pencil className="h-4 w-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void deleteContact(contact)}
                                    className="flex h-9 w-9 items-center justify-center rounded-lg text-rose-500"
                                    aria-label="删除联系人"
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="hidden md:block">
                    <div className="sticky top-0 z-10 grid grid-cols-[28px_minmax(120px,1fr)_minmax(150px,1.25fr)_minmax(96px,.8fr)_128px] items-center gap-2.5 border-b border-slate-200 bg-slate-50 px-4 py-2 text-[11px] font-semibold text-slate-500">
                      <span />
                      <span>联系人</span>
                      <span>邮箱</span>
                      <span>公司 / 来源</span>
                      <span className="text-right">操作</span>
                    </div>
                    {filteredContacts.map((contact) => {
                      const checked = selectedContactKeys.has(
                        contactKey(contact),
                      );
                      return (
                        <div
                          key={contactKey(contact)}
                          className={`grid grid-cols-[28px_minmax(120px,1fr)_minmax(150px,1.25fr)_minmax(96px,.8fr)_128px] items-center gap-2.5 border-b border-slate-100 px-4 py-2.5 last:border-b-0 ${checked ? "bg-sky-50/70" : "hover:bg-slate-50"}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleContact(contact)}
                            className="h-4 w-4 rounded border-slate-300 accent-sky-600"
                            aria-label={`选择 ${contact.name || contact.email}`}
                          />
                          <button
                            type="button"
                            onClick={() => viewCorrespondence(contact)}
                            className="flex min-w-0 items-center gap-2.5 text-left"
                          >
                            <span
                              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${contactSources(contact).includes("erp") ? "bg-emerald-50 text-emerald-700" : contactSources(contact).includes("alimail") ? "bg-amber-50 text-amber-700" : "bg-sky-50 text-sky-700"}`}
                            >
                              {(contact.name || contact.email)
                                .slice(0, 2)
                                .toUpperCase()}
                            </span>
                            <span className="min-w-0">
                              <span className="block truncate text-sm font-semibold text-slate-800">
                                {contact.name || contact.email}
                              </span>
                              {contact.phone && (
                                <span className="block truncate text-[11px] text-slate-400">
                                  {contact.phone}
                                </span>
                              )}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => writeToContact(contact)}
                            className="truncate text-left text-sm text-sky-700 hover:underline"
                            title={`写邮件给 ${contact.email}`}
                          >
                            {contact.email}
                          </button>
                          <div className="min-w-0">
                            <div className="truncate text-xs text-slate-600">
                              {contact.company || "未填写公司"}
                            </div>
                            <span
                              className={`mt-1 inline-flex rounded px-1.5 py-0.5 text-[10px] ${contactSources(contact).includes("erp") ? "bg-emerald-50 text-emerald-700" : contactSources(contact).includes("alimail") ? "bg-amber-50 text-amber-700" : "bg-sky-50 text-sky-700"}`}
                            >
                              {contactSourceLabel(contact)}
                            </span>
                          </div>
                          <div className="flex justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => viewCorrespondence(contact)}
                              className="ui-tooltip flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-white"
                              title="查看往来邮件"
                              data-tooltip="查看往来邮件"
                            >
                              <MailOpen className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => writeToContact(contact)}
                              className="ui-tooltip flex h-8 w-8 items-center justify-center rounded-lg text-sky-600 hover:bg-white"
                              title="写邮件"
                              data-tooltip="写邮件"
                            >
                              <Send className="h-4 w-4" />
                            </button>
                            {contactSources(contact).includes("saved") &&
                              contact.id > 0 && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => editContact(contact)}
                                  className="ui-tooltip flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-white"
                                  title="编辑联系人"
                                  data-tooltip="编辑联系人"
                                >
                                  <Pencil className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void deleteContact(contact)}
                                  className="ui-tooltip flex h-8 w-8 items-center justify-center rounded-lg text-rose-500 hover:bg-rose-50"
                                  title="删除联系人"
                                  data-tooltip="删除联系人"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </>
                              )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  </>
                )}
              </div>
            </section>

            <aside className="app-scroll max-h-[46dvh] overflow-y-auto bg-slate-50 p-4 lg:max-h-none lg:min-h-0">
              <div className="mb-1 flex items-center justify-between gap-3">
                <div className="text-sm font-semibold text-slate-800">
                  {editingContactID ? "编辑个人联系人" : "新建个人联系人"}
                </div>
                {editingContactID && (
                  <span className="rounded bg-sky-100 px-2 py-0.5 text-[10px] text-sky-700">
                    编辑中
                  </span>
                )}
              </div>
              <p className="mb-4 text-xs leading-5 text-slate-400">
                个人联系人由当前员工的所有邮箱共同使用。ERP 客户和阿里邮箱联系人请在对应来源中维护。
              </p>
              <div className="grid gap-3">
                <label>
                  <span className="mb-1 block text-xs font-medium text-slate-600">
                    姓名
                  </span>
                  <input
                    ref={contactNameRef}
                    value={contactDraft.name}
                    onChange={(event) =>
                      setContactDraft((current) => ({
                        ...current,
                        name: event.target.value,
                      }))
                    }
                    placeholder="客户或联系人姓名"
                    className="h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-sky-400 sm:h-10"
                  />
                </label>
                <label>
                  <span className="mb-1 block text-xs font-medium text-slate-600">
                    邮箱
                  </span>
                  <input
                    type="email"
                    value={contactDraft.email}
                    onChange={(event) =>
                      setContactDraft((current) => ({
                        ...current,
                        email: event.target.value,
                      }))
                    }
                    placeholder="name@example.com"
                    className="h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-sky-400 sm:h-10"
                  />
                </label>
                <label>
                  <span className="mb-1 block text-xs font-medium text-slate-600">
                    公司
                  </span>
                  <input
                    value={contactDraft.company}
                    onChange={(event) =>
                      setContactDraft((current) => ({
                        ...current,
                        company: event.target.value,
                      }))
                    }
                    placeholder="公司名称"
                    className="h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-sky-400 sm:h-10"
                  />
                </label>
                <label>
                  <span className="mb-1 block text-xs font-medium text-slate-600">
                    电话
                  </span>
                  <input
                    value={contactDraft.phone}
                    onChange={(event) =>
                      setContactDraft((current) => ({
                        ...current,
                        phone: event.target.value,
                      }))
                    }
                    placeholder="可选"
                    className="h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-sky-400 sm:h-10"
                  />
                </label>
                <label>
                  <span className="mb-1 block text-xs font-medium text-slate-600">
                    备注
                  </span>
                  <textarea
                    value={contactDraft.notes}
                    onChange={(event) =>
                      setContactDraft((current) => ({
                        ...current,
                        notes: event.target.value,
                      }))
                    }
                    placeholder="客户偏好、沟通注意事项等"
                    className="min-h-24 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-sky-400"
                  />
                </label>
                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingContactID(null);
                      setContactDraft(emptyContact);
                    }}
                    className="h-9 flex-1 rounded-lg border border-slate-200 bg-white text-sm text-slate-600"
                  >
                    {editingContactID ? "取消编辑" : "清空"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void saveContact()}
                    disabled={savingContact}
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#2F567E] text-sm font-semibold text-white shadow-2xs transition hover:bg-[#254566] disabled:opacity-50"
                  >
                    {savingContact ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    {editingContactID ? "保存修改" : "保存联系人"}
                  </button>
                </div>
              </div>
            </aside>
          </div>
        </ModalShell>
      )}

      {/* Non-blocking Floating Outbox Queue Status Pill */}
      {(activeOutboxCount > 0 || failedOutboxCount > 0) && !bulkJobsOpen && (
        <button
          type="button"
          onClick={() => {
            setQueueModalTab("outbox");
            setBulkJobsOpen(true);
            void loadOutbox();
          }}
          className={`fixed right-4 z-[85] inline-flex items-center gap-2 rounded-full border px-3.5 py-2 text-xs font-semibold shadow-lg transition hover:scale-[1.02] ${
            failedOutboxCount > 0 && activeOutboxCount === 0
              ? "border-rose-300 bg-rose-50 text-rose-700"
              : "border-[#2F567E]/30 bg-white text-[#2F567E]"
          } ${
            isMobile
              ? "bottom-[calc(var(--mobile-tabbar-offset)+4.2rem)]"
              : "bottom-5"
          }`}
        >
          {activeOutboxCount > 0 ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2F567E]" />
              <span>后台发送中 {activeOutboxCount} 封（可继续回信）</span>
            </>
          ) : (
            <>
              <AlertCircle className="h-3.5 w-3.5 text-rose-600" />
              <span>{failedOutboxCount} 封发送失败 · 点此重试</span>
            </>
          )}
        </button>
      )}

      {bulkJobsOpen && (
        <ModalShell
          title="后台发件队列与群发任务"
          subtitle="所有发出的邮件自动进入后台队列，慢服务器不再阻塞写信与回信"
          onClose={() => setBulkJobsOpen(false)}
          maxWidth="max-w-2xl"
        >
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-slate-100 px-4 sm:px-5">
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => {
                    setQueueModalTab("outbox");
                    void loadOutbox();
                  }}
                  className={`rounded-md px-3 py-1 transition ${
                    queueModalTab === "outbox"
                      ? "bg-white text-[#2F567E] shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  单封发件队列 ({outboxItems.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setQueueModalTab("bulk");
                    void loadBulkJobs();
                  }}
                  className={`rounded-md px-3 py-1 transition ${
                    queueModalTab === "bulk"
                      ? "bg-white text-[#2F567E] shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  群发任务 ({bulkJobs.length})
                </button>
              </div>
              <button
                type="button"
                onClick={() =>
                  void (queueModalTab === "outbox" ? loadOutbox() : loadBulkJobs())
                }
                disabled={queueModalTab === "outbox" ? loadingOutbox : loadingBulkJobs}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-50"
                title="刷新队列"
              >
                <RefreshCw
                  className={`h-4 w-4 ${(queueModalTab === "outbox" ? loadingOutbox : loadingBulkJobs) ? "animate-spin" : ""}`}
                />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-5">
              {queueModalTab === "outbox" ? (
                outboxItems.length === 0 ? (
                  <div className="flex min-h-48 flex-col items-center justify-center text-slate-400">
                    <ListChecks className="mb-3 h-8 w-8" />
                    <p className="text-sm">近 24 小时暂无后台发件记录</p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {outboxItems.map((item) => {
                      const statusMeta =
                        item.status === "sent"
                          ? { label: "已发送", cls: "bg-emerald-50 text-emerald-700" }
                          : item.status === "sending"
                            ? { label: "正在发送", cls: "bg-sky-50 text-sky-700" }
                            : item.status === "queued"
                              ? { label: item.attempts > 0 ? `等待自动重试 (${item.attempts}/${item.max_attempts})` : "排队中", cls: "bg-amber-50 text-amber-700" }
                              : { label: "发送失败", cls: "bg-rose-50 text-rose-700" };
                      return (
                        <article
                          key={item.id}
                          className="rounded-xl border border-slate-200 bg-white p-3 sm:p-3.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="max-w-full truncate text-sm font-semibold text-slate-900">
                                  {item.subject || "（无主题）"}
                                </h3>
                                <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${statusMeta.cls}`}>
                                  {(item.status === "sending" || item.status === "queued") && (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  )}
                                  {statusMeta.label}
                                </span>
                              </div>
                              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-500">
                                <span className="truncate">收件人：{item.to_summary}</span>
                                {item.attachment_count > 0 && (
                                  <span>{item.attachment_count} 个附件</span>
                                )}
                                <span>{formatDate(item.sent_at || item.created_at, true)}</span>
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              {item.status === "failed" && (
                                <button
                                  type="button"
                                  disabled={retryingOutboxID === item.id}
                                  onClick={() => void retryOutboxItem(item.id)}
                                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#2F567E]/30 bg-[#2F567E]/5 px-2.5 text-xs font-semibold text-[#2F567E] hover:bg-[#2F567E]/15 disabled:opacity-50"
                                >
                                  {retryingOutboxID === item.id ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <RefreshCw className="h-3 w-3" />
                                  )}
                                  重试
                                </button>
                              )}
                              {item.status !== "sending" && (
                                <button
                                  type="button"
                                  disabled={deletingOutboxID === item.id}
                                  onClick={() => void deleteOutboxItem(item.id)}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                                  title={item.status === "queued" ? "取消发送" : "删除记录"}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                          {item.last_error && (
                            <p className="mt-2 rounded-lg bg-rose-50/75 px-2.5 py-1.5 text-xs text-rose-700">
                              {item.last_error}
                            </p>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )
              ) : bulkJobs.length === 0 ? (
                <div className="flex min-h-48 flex-col items-center justify-center text-slate-400">
                  <ListChecks className="mb-3 h-8 w-8" />
                  <p className="text-sm">暂无群发任务</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {bulkJobs.map((job) => {
                    const completed = job.sent_count + job.failed_count;
                    const progress = job.total_count
                      ? Math.min(100, (completed / job.total_count) * 100)
                      : 0;
                    const cancellable =
                      job.status === "queued" || job.status === "running";
                    return (
                      <article
                        key={job.id}
                        className="rounded-lg border border-slate-200 bg-white p-3 sm:p-4"
                      >
                        <div className="flex items-start gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="max-w-full truncate text-sm font-semibold text-slate-900">
                                {job.subject || "（无主题）"}
                              </h3>
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${bulkJobStatusClass(job.status)}`}
                              >
                                {bulkJobStatusLabel(job.status)}
                              </span>
                            </div>
                            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500">
                              <span>{job.total_count} 位收件人</span>
                              <span className="text-emerald-700">
                                成功 {job.sent_count}
                              </span>
                              {job.failed_count > 0 && (
                                <span className="text-rose-700">
                                  失败 {job.failed_count}
                                </span>
                              )}
                              <span>{formatDate(job.created_at, true)}</span>
                            </div>
                          </div>
                          {cancellable && (
                            <button
                              type="button"
                              onClick={() => void cancelBulkJob(job)}
                              disabled={cancellingBulkJobID === job.id}
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                              title="取消群发任务"
                            >
                              {cancellingBulkJobID === job.id ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <Ban className="h-4 w-4" />
                              )}
                            </button>
                          )}
                        </div>
                        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-full rounded-full ${job.failed_count > 0 ? "bg-amber-500" : "bg-sky-500"}`}
                            style={{ width: `${progress}%` }}
                          />
                        </div>
                        {job.last_error && (
                          <p className="mt-2 line-clamp-2 text-xs text-rose-600">
                            {job.last_error}
                          </p>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </ModalShell>
      )}

      {compose && composeMinimized && (
        <div
          role="region"
          aria-label="已最小化的邮件"
          className={`fixed inset-x-2 z-[90] flex items-center gap-1 rounded-lg bg-slate-900 py-1 pl-3 pr-1 text-white shadow-2xl sm:inset-x-auto sm:bottom-0 sm:right-20 sm:w-80 sm:rounded-b-none ${
            // Above the action bar of an open mail or of a selection on phones.
            isMobile && (mobilePane === "detail" || mobileSelecting)
              ? "bottom-[calc(env(safe-area-inset-bottom)+4rem)]"
              : "bottom-[calc(var(--mobile-tabbar-offset)+0.5rem)]"
          }`}
        >
          <button
            type="button"
            onClick={() => setComposeMinimized(false)}
            className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left"
            title="展开继续编辑"
          >
            {compose.bulk ? (
              <Users className="h-4 w-4 shrink-0 text-sky-300" />
            ) : (
              <Pencil className="h-4 w-4 shrink-0 text-sky-300" />
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">
                {compose.subject.trim() ||
                  (compose.bulk ? "群发邮件" : "新邮件")}
              </span>
              {compose.to.trim() && (
                <span className="block truncate text-[11px] text-slate-400">
                  {compose.to}
                </span>
              )}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setComposeMinimized(false)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 sm:h-8 sm:w-8"
            title="展开"
            aria-label="展开写邮件"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={closeCompose}
            disabled={sending}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 sm:h-8 sm:w-8"
            title="关闭写邮件"
            aria-label="关闭写邮件"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {compose && (
        <div
          role="dialog"
          aria-modal={isMobile}
          aria-label={compose.bulk ? "群发邮件" : "写邮件"}
          // On desktop the window floats over the mailbox from the start, so
          // the mail behind it can be read, selected and copied while writing.
          data-movable-dialog
          data-floating={isMobile ? undefined : "true"}
          data-floating-default={isMobile ? undefined : "true"}
          className={`fixed inset-x-0 top-[var(--vv-top)] z-[90] h-[var(--vv-height)] items-end justify-center bg-slate-950/40 p-0 sm:inset-0 sm:h-auto sm:items-center sm:p-4 ${composeMinimized ? "hidden" : "flex"}`}
          onMouseDown={(event) => {
            // Clicking beside the window keeps the mail: it is minimized.
            if (event.target === event.currentTarget) setComposeMinimized(true);
          }}
        >
          <div
            onKeyDown={(event) => {
              if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !sending) {
                event.preventDefault();
                void sendMessage();
              }
            }}
            className="flex h-full w-full max-w-4xl flex-col overflow-hidden bg-white shadow-2xl sm:h-auto sm:max-h-[calc(100dvh-1rem)] sm:min-h-[360px] sm:min-w-[520px] sm:max-w-[calc(100vw-1rem)] sm:resize sm:rounded-xl sm:[width:min(56rem,calc(100vw-2rem))]"
          >
            <div className="flex shrink-0 items-center justify-between bg-[#2F567E] px-2 pb-1 pt-[calc(var(--safe-top)+0.25rem)] text-white sm:h-14 sm:px-4 sm:py-0">
              <button
                type="button"
                onClick={closeCompose}
                disabled={sending}
                className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 sm:hidden"
                aria-label="关闭写邮件"
              >
                <X className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => setComposeMinimized(true)}
                className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 sm:hidden"
                aria-label="最小化写邮件"
              >
                <Minus className="h-5 w-5" />
              </button>
              <div className="flex flex-1 items-center gap-2 text-sm font-semibold sm:flex-none">
                {compose.bulk ? (
                  <Users className="h-4 w-4" />
                ) : (
                  <Pencil className="h-4 w-4" />
                )}
                {compose.bulk ? "群发邮件" : "新邮件"}
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setContactsOpen(true)}
                  className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 sm:h-8 sm:w-8"
                  title="选择联系人"
                  aria-label="选择联系人"
                >
                  <BookUser className="h-5 w-5 sm:h-4 sm:w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => void sendMessage()}
                  disabled={sending}
                  className="flex h-10 w-10 items-center justify-center rounded-lg text-sky-300 hover:bg-white/10 disabled:opacity-50 sm:hidden"
                  aria-label={compose.bulk ? "开始群发" : "发送"}
                >
                  {sending ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <Send className="h-5 w-5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setComposeMinimized(true)}
                  className="hidden h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 sm:flex"
                  title="最小化（内容会保留，可先去查看、复制其他邮件）"
                  aria-label="最小化写邮件"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={closeCompose}
                  disabled={sending}
                  className="hidden h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 sm:flex"
                  title="关闭写邮件"
                  aria-label="关闭写邮件"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="app-scroll min-h-0 flex-1 overflow-y-auto p-3 sm:p-4">
              {compose.context === "new" && (
                <div className="mb-3 grid grid-cols-2 rounded-lg border border-slate-200 bg-slate-50 p-0.5 sm:inline-flex">
                  <button
                    type="button"
                    onClick={() => {
                      setCompose((current) =>
                        current ? { ...current, bulk: false } : current,
                      );
                      setComposeErrors({});
                    }}
                    className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-md px-3 text-xs font-medium sm:h-8 ${!compose.bulk ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}
                  >
                    <Mail className="h-3.5 w-3.5" />
                    普通发送
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCompose((current) =>
                        current
                          ? { ...current, bulk: true, cc: "", bcc: "" }
                          : current,
                      );
                      setComposeErrors({});
                    }}
                    className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-md px-3 text-xs font-medium sm:h-8 ${compose.bulk ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}
                  >
                    <Users className="h-3.5 w-3.5" />
                    逐封群发
                  </button>
                </div>
              )}
              <datalist id="mail-contact-options">
                {contacts.map((contact) => (
                  <option
                    key={`${contact.source}-${contact.id}-${contact.email}`}
                    value={formatAddress(contact.name, contact.email)}
                  >
                    {contact.company}
                  </option>
                ))}
              </datalist>
              <div ref={composeFormRef} className="space-y-1.5">
                <MailRecipientInput
                  label="收件人"
                  required
                  value={compose.to}
                  missing={splitAddresses(compose.to).length < (compose.bulk ? 2 : 1)}
                  invalid={Boolean(composeErrors.to)}
                  errorMessage={composeErrors.to}
                  onChange={(next) => {
                    setCompose((current) =>
                      current ? { ...current, to: next } : current,
                    );
                    if (composeErrors.to && splitAddresses(next).length >= (compose.bulk ? 2 : 1)) {
                      setComposeErrors((prev) => ({ ...prev, to: undefined }));
                    }
                  }}
                  contacts={recipientDirectory}
                  placeholder={
                    compose.bulk
                      ? "输入邮箱或客户姓名，回车添加多位群发收件人"
                      : "输入邮箱、客户姓名或公司，支持自动联想"
                  }
                  rightSlot={
                    !compose.bulk ? (
                      <button
                        type="button"
                        onClick={() => setComposeCcOpen((curr) => !curr)}
                        className={`rounded-md px-2 py-1 text-xs font-medium transition ${
                          composeCcOpen
                            ? "bg-slate-900 text-white"
                            : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                        }`}
                      >
                        {composeCcOpen ? "隐藏抄送/密送" : "抄送 / 密送"}
                      </button>
                    ) : undefined
                  }
                />
                {compose.bulk ? (
                  <div className="flex h-8 items-center justify-between border-b border-slate-100 px-2 text-xs text-slate-500">
                    <span>每位收件人独立发送（彼此不可见）</span>
                    <span>{splitAddresses(compose.to).length} 位收件人</span>
                  </div>
                ) : (
                  composeCcOpen && (
                    <>
                      <MailRecipientInput
                        label="抄送"
                        value={compose.cc}
                        onChange={(next) =>
                          setCompose((current) =>
                            current ? { ...current, cc: next } : current,
                          )
                        }
                        contacts={recipientDirectory}
                        placeholder="输入抄送邮箱或联系人..."
                      />
                      <MailRecipientInput
                        label="密送"
                        value={compose.bcc}
                        onChange={(next) =>
                          setCompose((current) =>
                            current ? { ...current, bcc: next } : current,
                          )
                        }
                        contacts={recipientDirectory}
                        placeholder="输入密送邮箱或联系人..."
                      />
                    </>
                  )
                )}
                <div>
                  <div
                    className={`flex items-center rounded-lg border px-1.5 transition ${requiredFieldClass({
                      error: Boolean(composeErrors.subject),
                      missing: isBlank(compose.subject),
                      normalClass: "rounded-none border-transparent border-b-slate-200 focus-within:border-b-slate-900",
                    })}`}
                  >
                    <span className="w-14 shrink-0 pl-1 text-xs font-medium text-slate-500">
                      主题<span className="ml-0.5 text-rose-500" aria-hidden="true">*</span>
                    </span>
                    <input
                      value={compose.subject}
                      onChange={(event) => {
                        const next = event.target.value;
                        setCompose((current) =>
                          current
                            ? { ...current, subject: next }
                            : current,
                        );
                        if (composeErrors.subject && !isBlank(next)) {
                          setComposeErrors((prev) => ({ ...prev, subject: undefined }));
                        }
                      }}
                      placeholder="输入邮件主题..."
                      {...requiredFieldDataAttrs(Boolean(composeErrors.subject), isBlank(compose.subject))}
                      className="h-10 min-w-0 flex-1 bg-transparent px-1 text-sm font-medium text-slate-900 outline-none placeholder:text-slate-400"
                    />
                  </div>
                  {composeErrors.subject && (
                    <div role="alert" className="mt-1 px-2 text-xs font-medium text-rose-600">
                      {composeErrors.subject}
                    </div>
                  )}
                </div>
              </div>
              <div className="-mx-3 mt-3 flex items-center gap-2 overflow-x-auto border-b border-slate-100 px-3 pb-3 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
                <div className="inline-flex shrink-0 rounded-lg border border-slate-200 p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setCompose((current) =>
                        current ? { ...current, format: "text" } : current,
                      );
                      setComposeView("edit");
                    }}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-xs ${compose.format === "text" ? "bg-slate-900 text-white" : "text-slate-500"}`}
                  >
                    <Type className="h-3.5 w-3.5" />
                    正文
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCompose((current) =>
                        current
                          ? {
                              ...current,
                              format: "html",
                              htmlBody:
                                current.htmlBody ||
                                (hasComposeImages(current.textHTML) ||
                                hasComposeFormatting(current.textHTML)
                                  ? composeEditorMailHTML(current.textHTML)
                                  : textToHTML(current.textBody)),
                            }
                          : current,
                      );
                      setComposeView("edit");
                    }}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-xs ${compose.format === "html" ? "bg-slate-900 text-white" : "text-slate-500"}`}
                  >
                    <Code2 className="h-3.5 w-3.5" />
                    HTML
                  </button>
                </div>
                <MailTemplatesPopover onSelect={applyTemplateToCompose} />
                <button
                  type="button"
                  onClick={() =>
                    setComposeView((current) =>
                      current === "edit" ? "preview" : "edit",
                    )
                  }
                  className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-2 text-xs sm:h-8 ${composeView === "preview" ? "border-sky-200 bg-sky-50 text-sky-700" : "border-slate-200 text-slate-500"}`}
                >
                  <Eye className="h-3.5 w-3.5" />
                  {composeView === "preview" ? "返回编辑" : "预览邮件"}
                </button>
                <select
                  value={compose.priority}
                  onChange={(event) =>
                    setCompose((current) =>
                      current
                        ? {
                            ...current,
                            priority: event.target
                              .value as ComposeState["priority"],
                          }
                        : current,
                    )
                  }
                  className="h-9 shrink-0 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-600 sm:h-8"
                  aria-label="邮件优先级"
                >
                  <option value="normal">普通优先级</option>
                  <option value="high">高优先级</option>
                  <option value="low">低优先级</option>
                </select>
                <label className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-600 sm:h-8">
                  <FileText className="h-3.5 w-3.5 text-slate-400" />
                  <select
                    value={compose.signatureID}
                    onChange={(event) =>
                      setCompose((current) =>
                        current
                          ? { ...current, signatureID: event.target.value }
                          : current,
                      )
                    }
                    className="max-w-36 bg-transparent outline-none"
                    title="选择邮件落款"
                  >
                    <option value="auto">自动落款</option>
                    <option value="none">不使用落款</option>
                    {signatures.map((signature) => (
                      <option key={signature.id} value={String(signature.id)}>
                        {signature.title}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap text-xs text-slate-500 sm:h-8">
                  <input
                    type="checkbox"
                    checked={compose.requestReadReceipt}
                    onChange={(event) =>
                      setCompose((current) =>
                        current
                          ? {
                              ...current,
                              requestReadReceipt: event.target.checked,
                            }
                          : current,
                      )
                    }
                    className="h-3.5 w-3.5 accent-sky-600"
                  />
                  请求已读回执
                </label>
              </div>
              {composeFiles.length > 0 && (
                <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/60 p-2">
                  <div className="mb-2 flex items-center gap-1.5 px-1 text-xs text-slate-500">
                    <Paperclip className="h-3.5 w-3.5 text-sky-600" />
                    附件 {composeFiles.length} 个 · 共{" "}
                    {formatBytes(
                      composeFiles.reduce((total, file) => total + file.size, 0),
                    )}
                  </div>
                  <div className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">
                    {composeFiles.map((file, index) => (
                      <div
                        key={`${file.name}-${index}`}
                        className="flex max-w-full items-center gap-2 rounded-lg border border-slate-200 bg-white py-1 pl-3 pr-1 text-xs"
                      >
                        <Paperclip className="h-3.5 w-3.5 shrink-0 text-sky-600" />
                        <span className="min-w-0 max-w-48 truncate" title={file.name}>
                          {file.name}
                        </span>
                        <span className="shrink-0 text-slate-400">
                          {formatBytes(file.size)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setComposeFiles((current) =>
                              current.filter(
                                (_, fileIndex) => fileIndex !== index,
                              ),
                            )
                          }
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md hover:bg-slate-100"
                          title="移除附件"
                          aria-label={`移除附件 ${file.name}`}
                        >
                          <X className="h-3.5 w-3.5 text-slate-400" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {composeView === "preview" ? (
                <iframe
                  title="邮件发送预览"
                  sandbox={mailFrameSandbox}
                  srcDoc={iframeDocument(composePreview)}
                  className="mt-3 min-h-[48dvh] w-full rounded-lg border border-slate-200"
                />
              ) : compose.format === "html" ? (
                <textarea
                  value={compose.htmlBody}
                  onChange={(event) =>
                    setCompose((current) =>
                      current
                        ? { ...current, htmlBody: event.target.value }
                        : current,
                    )
                  }
                  placeholder="输入 HTML 邮件正文，例如 <h2>报价单</h2>"
                  className="mt-3 min-h-[40vh] w-full sm:min-h-[42dvh] resize-y rounded-lg border border-slate-200 p-3 font-mono text-sm leading-6 outline-none focus:border-sky-400"
                />
              ) : (
                <MailComposeEditor
                  ref={composeBodyRef}
                  html={compose.textHTML}
                  onChange={(textHTML, textBody) =>
                    setCompose((current) =>
                      current ? { ...current, textHTML, textBody } : current,
                    )
                  }
                  onAttach={(files) =>
                    setComposeFiles((current) => [...current, ...files])
                  }
                  onNotice={setNotice}
                  placeholder={
                    compose.quote
                      ? compose.context === "forward"
                        ? "在这里输入转发说明…"
                        : "在这里输入回复内容…"
                      : "邮件正文（可直接粘贴截图或拖入图片）"
                  }
                  className={`w-full resize-y ${compose.quote ? "min-h-[22vh] sm:min-h-[200px]" : "min-h-[40vh] sm:min-h-[42dvh]"}`}
                />
              )}
              {compose.quote && composeView === "edit" && (
                <div className="mt-4">
                  <div className="flex items-center gap-2">
                    <div className="h-0.5 flex-1 bg-sky-500" />
                    <span className="shrink-0 rounded-full bg-sky-500 px-3 py-0.5 text-[11px] font-semibold text-white">
                      {compose.context === "forward" ? "转发的原邮件" : "原邮件 · 往来记录"}
                    </span>
                    <div className="h-0.5 flex-1 bg-sky-500" />
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={compose.quote.include}
                        onChange={(event) =>
                          setCompose((current) =>
                            current?.quote
                              ? {
                                  ...current,
                                  quote: {
                                    ...current.quote,
                                    include: event.target.checked,
                                  },
                                }
                              : current,
                          )
                        }
                        className="h-3.5 w-3.5 accent-sky-600"
                      />
                      随邮件一起发送原邮件（保留表格和图片）
                    </label>
                    <button
                      type="button"
                      onClick={() => setQuoteExpanded((current) => !current)}
                      className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-sky-700 hover:bg-sky-50"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      {quoteExpanded ? "收起原邮件" : "展开原邮件"}
                    </button>
                  </div>
                  {quoteExpanded && (
                    <div
                      className={`mt-2 overflow-hidden rounded-lg border border-slate-200 bg-white px-3 py-2 ${compose.quote.include ? "" : "opacity-50"}`}
                    >
                      <MailBodyFrame
                        title="原邮件"
                        srcDoc={composeQuoteDisplay}
                        minHeight={120}
                        onImageClick={previewFrameImages}
                      />
                    </div>
                  )}
                </div>
              )}
              {error && (
                <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
                  {error}
                </div>
              )}
            </div>
            <div className="flex min-h-14 shrink-0 items-center gap-2 border-t border-slate-200 px-3 pb-[env(safe-area-inset-bottom)] sm:px-4 sm:pb-0">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="relative flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-slate-500 hover:bg-slate-100 sm:h-9 sm:w-9 sm:px-0"
                title="添加附件"
                aria-label="添加附件"
              >
                <Paperclip className="h-5 w-5 sm:h-4 sm:w-4" />
                <span className="text-xs sm:hidden">
                  附件{composeFiles.length ? ` ${composeFiles.length}` : ""}
                </span>
                {composeFiles.length > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 hidden h-4 min-w-4 items-center justify-center rounded-full bg-sky-600 px-1 text-[10px] font-semibold leading-none text-white sm:flex">
                    {composeFiles.length}
                  </span>
                )}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(event) => {
                  const files = Array.from(event.target.files || []);
                  setComposeFiles((current) => [...current, ...files]);
                  event.target.value = "";
                }}
              />
              {compose.format === "text" && composeView === "edit" && (
                <button
                  type="button"
                  onClick={() => composeImageInputRef.current?.click()}
                  className="flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-slate-500 hover:bg-slate-100 sm:h-9 sm:w-9 sm:px-0"
                  title="在正文中插入图片（也可直接粘贴截图）"
                  aria-label="插入图片"
                >
                  <ImagePlus className="h-5 w-5 sm:h-4 sm:w-4" />
                  <span className="text-xs sm:hidden">图片</span>
                </button>
              )}
              <input
                ref={composeImageInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(event) => {
                  const files = Array.from(event.target.files || []);
                  event.target.value = "";
                  void composeBodyRef.current?.insertImages(files);
                }}
              />
              <span className="min-w-0 flex-1 truncate text-xs text-slate-400">
                {activeSignatureHTML
                  ? `发送时附加：${activeSignature?.title || "兼容签名"}`
                  : "本次邮件不使用落款"}
              </span>
              <button
                type="button"
                onClick={() => void sendMessage()}
                disabled={sending}
                className="inline-flex h-10 shrink-0 items-center gap-2 rounded-lg bg-[#2F567E] px-4 text-sm font-semibold text-white shadow-2xs transition hover:bg-[#254566] disabled:opacity-50 sm:h-9"
              >
                {sending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                {sending
                  ? compose.bulk
                    ? "创建中"
                    : "发送中"
                  : compose.bulk
                    ? "开始群发"
                    : "发送"}
              </button>
            </div>
          </div>
        </div>
      )}
    </AuthGuard>
  );
}

function MobileActionButton({
  icon: Icon,
  label,
  onClick,
  danger = false,
}: {
  icon: typeof Mail;
  label: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium active:bg-slate-100 ${danger ? "text-rose-600" : "text-slate-600"}`}
    >
      <Icon className="h-5 w-5" />
      {label}
    </button>
  );
}

function MobileMenuRow({
  icon: Icon,
  label,
  hint,
  onClick,
}: {
  icon: typeof Mail;
  label: string;
  hint?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-12 w-full items-center gap-3 border-b border-slate-100 px-3 text-left text-[15px] text-slate-700 last:border-b-0 active:bg-slate-50"
    >
      <Icon className="h-5 w-5 shrink-0 text-slate-500" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint && <span className="shrink-0 text-xs text-slate-400">{hint}</span>}
      <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
    </button>
  );
}

function ContextButton({
  icon: Icon,
  label,
  onClick,
  danger = false,
}: {
  icon: typeof Mail;
  label: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={() => {
        onClick();
        window.dispatchEvent(new Event("click"));
      }}
      className={`flex h-9 w-full items-center gap-2.5 px-3 text-left text-sm hover:bg-slate-50 ${danger ? "text-rose-600" : "text-slate-700"}`}
    >
      <Icon className="h-4 w-4" />
      {label}
    </button>
  );
}

// Remote avatars (QQ, CDNs) refuse hotlinked requests carrying our Referer;
// a picture that still fails falls back to the initials.
function MailAvatar({
  src,
  label,
  className,
}: {
  src?: string;
  label: string;
  className: string;
}) {
  const [failedSrc, setFailedSrc] = useState("");
  const showImage = Boolean(src) && failedSrc !== src;
  return (
    <div
      className={`flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-sky-50 text-sm font-semibold text-sky-700 ${className}`}
    >
      {showImage ? (
        <img
          src={resolveApiPath(src || "")}
          alt={`${label} 的头像`}
          referrerPolicy="no-referrer"
          onError={() => setFailedSrc(src || "")}
          className="h-full w-full object-cover"
        />
      ) : (
        label.slice(0, 2).toUpperCase()
      )}
    </div>
  );
}

function ModalShell({
  title,
  subtitle,
  onClose,
  maxWidth,
  children,
}: {
  title: string;
  subtitle: string;
  onClose: () => void;
  maxWidth: string;
  children: ReactNode;
}) {
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [minimized, setMinimized] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  // Once dragged the window floats: the dimmed backdrop goes away and the page
  // underneath stays clickable, so the user can read the mail behind it.
  const floating = offset.x !== 0 || offset.y !== 0;

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.pointerType === "touch") return;
    if ((event.target as HTMLElement).closest("button, input, select, a")) return;
    const panel = panelRef.current;
    if (!panel || !window.matchMedia("(min-width: 640px)").matches) return;
    event.preventDefault();
    const rect = panel.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const base = offset;
    const move = (moveEvent: PointerEvent) => {
      const dx = Math.min(
        Math.max(moveEvent.clientX - startX, 120 - rect.right),
        window.innerWidth - 120 - rect.left,
      );
      const dy = Math.min(
        Math.max(moveEvent.clientY - startY, -rect.top),
        window.innerHeight - 56 - rect.top,
      );
      setOffset({ x: base.x + dx, y: base.y + dy });
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  };

  return (
    <>
      {minimized && (
        <div
          role="region"
          aria-label={`已最小化的${title}`}
          className="fixed inset-x-2 bottom-[calc(var(--mobile-tabbar-offset)+4rem)] z-[110] flex items-center gap-1 rounded-lg bg-slate-900 py-1 pl-3 pr-1 text-white shadow-2xl sm:inset-x-auto sm:bottom-0 sm:left-4 sm:w-72 sm:rounded-b-none"
        >
          <button
            type="button"
            onClick={() => setMinimized(false)}
            className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left"
            title="还原窗口"
          >
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">
              {title}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setMinimized(false)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 sm:h-8 sm:w-8"
            title="还原"
            aria-label={`还原${title}`}
          >
            <Maximize2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 sm:h-8 sm:w-8"
            title="关闭"
            aria-label={`关闭${title}`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      <div
        role="dialog"
        aria-modal={!floating}
        aria-label={title}
        className={`fixed inset-x-0 top-[var(--vv-top)] z-[110] h-[var(--vv-height)] items-end justify-center p-0 sm:inset-0 sm:h-auto sm:items-center sm:p-3 ${minimized ? "hidden" : "flex"} ${floating ? "pointer-events-none" : "bg-slate-950/45"}`}
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <div
          ref={panelRef}
          style={
            floating
              ? { transform: `translate(${offset.x}px, ${offset.y}px)` }
              : undefined
          }
          className={`pointer-events-auto flex max-h-[calc(100%-var(--safe-top)-0.5rem)] min-h-0 w-full ${maxWidth} flex-col overflow-hidden rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:max-h-[92dvh] sm:rounded-lg sm:pb-0 ${floating ? "ring-1 ring-slate-300" : ""}`}
        >
          <div
            onPointerDown={startDrag}
            onDoubleClick={() => setOffset({ x: 0, y: 0 })}
            className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:cursor-move sm:select-none sm:px-5 sm:py-4"
            title="拖动标题栏移动窗口，双击还原位置"
          >
            <div className="min-w-0">
              <h2 className="font-semibold text-slate-950">{title}</h2>
              <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => setMinimized(true)}
                className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 sm:h-8 sm:w-8"
                title="最小化"
                aria-label="最小化"
              >
                <Minus className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onClose}
                className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 sm:h-8 sm:w-8"
                title="关闭"
                aria-label="关闭"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
          {children}
        </div>
      </div>
    </>
  );
}

function StatusMessage({
  error,
  notice,
  compact = false,
  onClose,
}: {
  error: string;
  notice: string;
  compact?: boolean;
  onClose?: () => void;
}) {
  if (!error && !notice) return null;
  return (
    <div
      className={`${compact ? "" : "mx-4 mb-4 sm:mx-6"} flex items-start gap-2 rounded-lg border px-3 py-2 text-sm shadow-sm ${error ? "border-rose-200 bg-rose-50 text-rose-700" : "border-emerald-200 bg-emerald-50 text-emerald-700"}`}
    >
      {error ? (
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      ) : (
        <CheckSquare className="mt-0.5 h-4 w-4 shrink-0" />
      )}
      <span className="min-w-0 flex-1">{error || notice}</span>
      {onClose && (
        <button type="button" onClick={onClose}>
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

function AccountForm({
  value,
  onChange,
  existing,
  errors = {},
  signatureCount = 0,
  onManageSignatures,
}: {
  value: MailAccountInput;
  onChange: (value: MailAccountInput) => void;
  existing: boolean;
  errors?: {
    email_address?: string;
    password?: string;
    client_id?: string;
    client_secret?: string;
  };
  signatureCount?: number;
  onManageSignatures?: () => void;
}) {
  const emailMissing = isBlank(value.email_address);
  const passwordMissing = !existing && isBlank(value.password);
  const clientIdMissing = isBlank(value.client_id);
  const clientSecretMissing = !existing && isBlank(value.client_secret);
  const normalInput = "border-slate-200 bg-white focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/12";
  return (
    <div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-6">
      <label className="sm:col-span-2">
        <span className="mb-1.5 block text-xs font-medium text-slate-600">
          邮箱系统
        </span>
        <select
          value={value.provider}
          disabled={existing}
          onChange={(event) =>
            onChange({
              ...value,
              provider: event.target.value as "imap" | "alimail",
              auto_forward_enabled:
                event.target.value === "imap"
                  ? value.auto_forward_enabled
                  : false,
            })
          }
          className="h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-[#2F567E] disabled:bg-slate-50 sm:h-10"
        >
          <option value="imap">Poste.io / 标准 IMAP + SMTP</option>
          <option value="alimail">阿里邮箱 OpenAPI</option>
        </select>
        <span className="mt-1 block text-xs text-slate-400">
          {existing
            ? "邮箱系统创建后不可转换，如需更换请添加新账号。"
            : value.provider === "alimail"
              ? "使用企业应用 Client ID / Secret 授权，不保存邮箱登录密码。"
              : "使用管理员后台配置的统一 IMAP、SMTP 和 SOCKS5 代理。"}
        </span>
      </label>
      <label>
        <span className="mb-1.5 flex items-center justify-between gap-2 text-xs font-medium text-slate-600">
          <span>
            邮箱地址<span className="ml-0.5 text-rose-500" aria-hidden="true">*</span>
          </span>
          {emailMissing && !errors.email_address && (
            <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-500">待填</span>
          )}
        </span>
        <input
          type="email"
          value={value.email_address}
          onChange={(event) =>
            onChange({ ...value, email_address: event.target.value })
          }
          placeholder="name@example.com"
          {...requiredFieldDataAttrs(Boolean(errors.email_address), emailMissing)}
          className={`h-11 w-full rounded-lg border px-3 text-sm outline-none transition sm:h-10 ${requiredFieldClass({
            error: Boolean(errors.email_address),
            missing: emailMissing,
            normalClass: normalInput,
          })}`}
        />
        {errors.email_address && (
          <span role="alert" className="mt-1 block text-xs font-medium text-rose-600">
            {errors.email_address}
          </span>
        )}
      </label>
      <label>
        <span className="mb-1.5 block text-xs font-medium text-slate-600">
          发件人名称
        </span>
        <input
          value={value.display_name}
          onChange={(event) =>
            onChange({ ...value, display_name: event.target.value })
          }
          placeholder="你的姓名或部门"
          className="h-11 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-[#2F567E] sm:h-10"
        />
      </label>
      {value.provider === "imap" ? (
        <>
          <label>
            <span className="mb-1.5 block text-xs font-medium text-slate-600">
              登录用户名
            </span>
            <input
              value={value.login_username}
              onChange={(event) =>
                onChange({ ...value, login_username: event.target.value })
              }
              placeholder="默认使用完整邮箱地址"
              className="h-11 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-[#2F567E] sm:h-10"
            />
          </label>
          <label>
            <span className="mb-1.5 flex items-center justify-between gap-2 text-xs font-medium text-slate-600">
              <span>
                邮箱密码{!existing && <span className="ml-0.5 text-rose-500" aria-hidden="true">*</span>}
              </span>
              {passwordMissing && !errors.password && (
                <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-500">待填</span>
              )}
            </span>
            <input
              type="password"
              value={value.password}
              onChange={(event) =>
                onChange({ ...value, password: event.target.value })
              }
              placeholder={
                existing ? "留空则不修改密码" : "Poste.io 邮箱密码"
              }
              {...requiredFieldDataAttrs(Boolean(errors.password), passwordMissing)}
              className={`h-11 w-full rounded-lg border px-3 text-sm outline-none transition sm:h-10 ${requiredFieldClass({
                error: Boolean(errors.password),
                missing: passwordMissing,
                normalClass: normalInput,
              })}`}
            />
            {errors.password && (
              <span role="alert" className="mt-1 block text-xs font-medium text-rose-600">
                {errors.password}
              </span>
            )}
          </label>
        </>
      ) : (
        <>
          <label>
            <span className="mb-1.5 block text-xs font-medium text-slate-600">
              OpenAPI 区域
            </span>
            <select
              value={value.api_base_url}
              onChange={(event) =>
                onChange({ ...value, api_base_url: event.target.value })
              }
              className="h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-[#2F567E] sm:h-10"
            >
              <option value="https://alimail-cn.aliyuncs.com">
                中国站企业邮箱
              </option>
              <option value="https://alimail-personal.aliyuncs.com">
                中国站个人邮箱
              </option>
              <option value="https://alimail-sg.aliyuncs.com">
                国际站（新加坡）
              </option>
            </select>
          </label>
          <label>
            <span className="mb-1.5 flex items-center justify-between gap-2 text-xs font-medium text-slate-600">
              <span>
                应用 Client ID<span className="ml-0.5 text-rose-500" aria-hidden="true">*</span>
              </span>
              {clientIdMissing && !errors.client_id && (
                <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-500">待填</span>
              )}
            </span>
            <input
              value={value.client_id}
              onChange={(event) =>
                onChange({ ...value, client_id: event.target.value })
              }
              placeholder="阿里邮箱域管理后台创建的应用 ID"
              {...requiredFieldDataAttrs(Boolean(errors.client_id), clientIdMissing)}
              className={`h-11 w-full rounded-lg border px-3 text-sm outline-none transition sm:h-10 ${requiredFieldClass({
                error: Boolean(errors.client_id),
                missing: clientIdMissing,
                normalClass: normalInput,
              })}`}
            />
            {errors.client_id && (
              <span role="alert" className="mt-1 block text-xs font-medium text-rose-600">
                {errors.client_id}
              </span>
            )}
          </label>
          <label className="sm:col-span-2">
            <span className="mb-1.5 flex items-center justify-between gap-2 text-xs font-medium text-slate-600">
              <span>
                应用 Client Secret{!existing && <span className="ml-0.5 text-rose-500" aria-hidden="true">*</span>}
              </span>
              {clientSecretMissing && !errors.client_secret && (
                <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-500">待填</span>
              )}
            </span>
            <input
              type="password"
              value={value.client_secret}
              onChange={(event) =>
                onChange({ ...value, client_secret: event.target.value })
              }
              placeholder={existing ? "留空则不修改应用密钥" : "应用 Secret"}
              {...requiredFieldDataAttrs(Boolean(errors.client_secret), clientSecretMissing)}
              className={`h-11 w-full rounded-lg border px-3 text-sm outline-none transition sm:h-10 ${requiredFieldClass({
                error: Boolean(errors.client_secret),
                missing: clientSecretMissing,
                normalClass: normalInput,
              })}`}
            />
            {errors.client_secret && (
              <span role="alert" className="mt-1 block text-xs font-medium text-rose-600">
                {errors.client_secret}
              </span>
            )}
            <span className="mt-1 block text-xs leading-5 text-slate-400">
              应用至少需要 Mail.ReadWrite.All、Mail.Send.All；同步公共通讯录还需要 SharedContact.Read.All。
            </span>
          </label>
        </>
      )}
      <div className="flex flex-col gap-3 border-y border-slate-200 py-4 sm:col-span-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="text-sm font-semibold text-slate-800">邮件落款</div>
          <div className="mt-1 text-xs leading-5 text-slate-500">
            {existing
              ? `已保存 ${signatureCount} 个落款，可分别应用于新邮件和回复/转发。`
              : "完成邮箱绑定后，可创建多个 HTML 落款并预览发送效果。"}
          </div>
        </div>
        {onManageSignatures && (
          <button
            type="button"
            onClick={onManageSignatures}
            className="inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-lg border border-sky-200 bg-white px-3 text-sm font-medium text-sky-700 hover:bg-sky-50"
          >
            <Pencil className="h-4 w-4" />
            管理落款
          </button>
        )}
      </div>
      {value.provider === "imap" && (
        <div className="rounded-lg border border-sky-100 bg-sky-50 p-3 sm:col-span-2">
          <label className="flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-medium text-sky-900">
                自动转发新收件
              </div>
              <div className="mt-0.5 text-xs text-sky-700">
                后台定时检查收件箱，并转发到多个提醒邮箱。
              </div>
            </div>
            <input
              type="checkbox"
              checked={value.auto_forward_enabled}
              onChange={(event) =>
                onChange({
                  ...value,
                  auto_forward_enabled: event.target.checked,
                })
              }
              className="h-4 w-4 accent-sky-600"
            />
          </label>
          {value.auto_forward_enabled && (
            <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
              <label>
                <span className="mb-1 block text-xs font-medium text-sky-800">
                  转发邮箱，每行一个
                </span>
                <textarea
                  value={value.auto_forward_to.join("\n")}
                  onChange={(event) =>
                    onChange({
                      ...value,
                      auto_forward_to: event.target.value
                        .split(/[;,]+/)
                        .map((item) => item.trim()),
                    })
                  }
                  placeholder={"notify@example.com\nmanager@example.com"}
                  className="min-h-24 w-full rounded-lg border border-sky-200 bg-white px-3 py-2 text-sm outline-none"
                />
              </label>
              <label className="flex items-center gap-2 self-end rounded-lg border border-sky-200 bg-white p-3 text-xs text-sky-800">
                <input
                  type="checkbox"
                  checked={value.forward_attachments}
                  onChange={(event) =>
                    onChange({
                      ...value,
                      forward_attachments: event.target.checked,
                    })
                  }
                  className="h-3.5 w-3.5 accent-sky-600"
                />
                同时转发附件
              </label>
            </div>
          )}
        </div>
      )}
      <div className="rounded-lg border border-slate-200 p-3 sm:col-span-2">
        <div className="flex items-center gap-2">
          <Waypoints className="h-4 w-4 text-slate-500" />
          <div className="text-sm font-medium text-slate-800">网络出口</div>
        </div>
        <div className="mt-0.5 text-xs leading-5 text-slate-500">
          单独决定这个邮箱是否经过 XTLS 代理。内网或本机的邮件服务器（如自建 Poste.io）不会经过 XTLS 节点。
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          {(
            [
              ["global", "跟随全局", "按 /proxy 页「邮箱流量」开关；代理连不上时自动改为直连"],
              ["on", "始终走代理", "不看全局开关，只要代理已连接就走代理；连不上时报错，不会直连"],
              ["off", "始终直连", "本邮箱绕过代理，直接连接邮件服务器"],
            ] as const
          ).map(([mode, title, hint]) => (
            <button
              key={mode}
              type="button"
              onClick={() => onChange({ ...value, proxy_mode: mode })}
              className={`rounded-lg border p-3 text-left transition ${
                value.proxy_mode === mode
                  ? "border-sky-400 bg-sky-50 ring-1 ring-sky-200"
                  : "border-slate-200 bg-white hover:border-slate-300"
              }`}
            >
              <div className="flex items-center gap-2">
                <span
                  className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border ${
                    value.proxy_mode === mode
                      ? "border-sky-500"
                      : "border-slate-300"
                  }`}
                >
                  {value.proxy_mode === mode && (
                    <span className="h-1.5 w-1.5 rounded-full bg-sky-500" />
                  )}
                </span>
                <span
                  className={`text-sm font-medium ${
                    value.proxy_mode === mode
                      ? "text-sky-900"
                      : "text-slate-700"
                  }`}
                >
                  {title}
                </span>
              </div>
              <div className="mt-1 text-xs leading-5 text-slate-500">
                {hint}
              </div>
            </button>
          ))}
        </div>
      </div>
      <label className="flex items-center gap-3 rounded-lg border border-slate-200 p-3 sm:col-span-2">
        <input
          type="checkbox"
          checked={value.is_default}
          onChange={(event) =>
            onChange({ ...value, is_default: event.target.checked })
          }
          className="h-4 w-4 accent-sky-600"
        />
        <div>
          <div className="text-sm font-medium text-slate-800">
            保存后设为当前邮箱
          </div>
          <div className="mt-0.5 text-xs text-slate-500">
            邮件列表、发件和通知将使用这个账号，其他已绑定邮箱仍会保留。
          </div>
        </div>
      </label>
      <label className="flex items-center gap-3 rounded-lg border border-slate-200 p-3 sm:col-span-2">
        <input
          type="checkbox"
          checked={value.enabled}
          onChange={(event) =>
            onChange({ ...value, enabled: event.target.checked })
          }
          className="h-4 w-4 accent-sky-600"
        />
        <div>
          <div className="text-sm font-medium text-slate-800">启用此邮箱</div>
          <div className="mt-0.5 text-xs text-slate-500">
            关闭后暂停收发，但保留绑定、签名和转发设置。
          </div>
        </div>
      </label>
    </div>
  );
}
