"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  BriefcaseBusiness,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  ExternalLink,
  FileSpreadsheet,
  GitPullRequestArrow,
  Inbox,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Search,
  SlidersHorizontal,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  UserRound,
  Workflow,
  X,
} from "lucide-react";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AuthGuard } from "@/components/auth/AuthGuard";
import {
  MOBILE_QUERY,
  useBodyClass,
  useHistoryLayer,
  useMediaQuery,
} from "@/hooks/useMobileGestures";
import api from "@/lib/api";
import platformApi from "@/lib/erp/platformApi";
import { getDoctypeMeta, resolveDoctypeHref } from "@/components/platform/erpModuleRegistry";
import { formatUserDisplayName } from "@/lib/formatUserName";
import {
  focusFirstInvalidAfterRender,
  isBlank,
  requiredFieldClass,
  requiredFieldDataAttrs,
} from "@/lib/formValidation";
import {
  ACT_AS_CHANGED_EVENT,
  AUTH_CLEARED_EVENT,
  getStoredUser,
  isAdmin,
  isReadOnlyImpersonation,
} from "@/lib/auth";
import { isSafeInternalPath } from "@/lib/storageCleanup";
import { wsClient } from "@/lib/ws";
import type {
  ApprovalRequest,
  AutomationRun,
  AutomationRunDetail,
  PageData,
  TaskCenterSummary,
  UserNotification,
} from "@/types";
import type { ErpWorkflowTask } from "@/types/erpPlatform";

type TaskTab = "erpApprovals" | "sheetApprovals" | "erpTasks" | "notifications" | "runs";
type ReadFilter = "all" | "unread" | "read";

interface CachedTabData {
  erpApprovals?: ErpWorkflowTask[];
  approvals?: ApprovalRequest[];
  notifications?: UserNotification[];
  runs?: AutomationRun[];
  total: number;
}

const RUN_STATUS_FILTERS = [
  "running",
  "waiting_approval",
  "completed",
  "rejected",
  "failed",
  "cancelled",
];

// Phones: every list row is its own card; from md up rows share one panel.
const LIST_CLASS = "space-y-2.5 md:space-y-0 md:divide-y md:divide-slate-100";
const CARD_CLASS =
  "rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] md:rounded-none md:border-0 md:shadow-none";

const statusLabels: Record<string, string> = {
  running: "执行中",
  waiting_approval: "等待审批",
  completed: "已完成",
  rejected: "已拒绝",
  failed: "失败",
  cancelled: "已取消",
  queued: "排队中",
  pending: "待审批",
  approved: "已通过",
};

const statusStyles: Record<string, string> = {
  running: "border-sky-200/80 bg-sky-50 text-sky-700",
  waiting_approval: "border-amber-200/80 bg-amber-50 text-amber-700",
  completed: "border-emerald-200/80 bg-emerald-50 text-emerald-700",
  approved: "border-emerald-200/80 bg-emerald-50 text-emerald-700",
  rejected: "border-rose-200/80 bg-rose-50 text-rose-700",
  failed: "border-rose-200/80 bg-rose-50 text-rose-700",
  cancelled: "border-slate-200 bg-slate-100 text-slate-600",
  queued: "border-slate-200 bg-slate-100 text-slate-600",
  pending: "border-amber-200/80 bg-amber-50 text-amber-700",
};

function formatTime(value?: string) {
  if (!value) return "-";
  return new Date(value).toLocaleString("zh-CN", { hour12: false });
}

function formatRelativeTime(value?: string) {
  if (!value) return "-";
  const ts = new Date(value).getTime();
  if (Number.isNaN(ts)) return "-";
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 60) return "刚刚";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)} 天前`;
  return new Date(ts).toLocaleDateString("zh-CN");
}

function rowLabel(run?: AutomationRun) {
  return run?.row_index === undefined ? "" : `第 ${run.row_index + 2} 行`;
}

function formatApprovalValue(value: unknown) {
  if (value === null || value === undefined || value === "") return "（空）";
  if (typeof value === "boolean") return value ? "是" : "否";
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

function approvalFieldLabel(run: AutomationRun, key: string) {
  const label = run.trigger_context.field_labels?.[key];
  if (label && label !== key) return `${label} (${key})`;
  return key;
}

function isERPNotification(notification: UserNotification) {
  return (
    notification.notification_type === "trade_workflow" ||
    notification.entity_type === "trade_order"
  );
}

interface ParsedERPTaskMeta {
  isRollback: boolean;
  isRework: boolean;
  action: string;
  orderNo: string;
  customerName: string;
  skuPreview: string;
  fromStageLabel: string;
  stageLabel: string;
  positionName: string;
  actorName: string;
  actorPosition: string;
  targetMemberNames: string[];
  changeDetail: string;
}

function readMetaString(meta: Record<string, unknown> | undefined, key: string): string {
  const raw = meta?.[key];
  return typeof raw === "string" ? raw.trim() : "";
}

function readMetaStringArray(meta: Record<string, unknown> | undefined, key: string): string[] {
  const raw = meta?.[key];
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean);
}

function isBoilerplateStageNote(note: string): boolean {
  const trimmed = note.trim();
  if (!trimmed) return true;
  return (
    trimmed.startsWith("从") &&
    (trimmed.includes("退回到") ||
      trimmed.includes("推进到") ||
      trimmed.includes("恢复到"))
  );
}

function parseERPTaskMeta(notification: UserNotification): ParsedERPTaskMeta {
  const meta =
    notification.metadata && typeof notification.metadata === "object"
      ? (notification.metadata as Record<string, unknown>)
      : undefined;
  const action = readMetaString(meta, "action");
  const isRework =
    action === "rework" ||
    notification.content.includes("采购异常") ||
    notification.title.includes("采购异常");
  const isRollback =
    meta?.is_rollback === true ||
    action === "return" ||
    isRework ||
    notification.content.includes("退回") ||
    notification.title.includes("退回");

  const orderNo = readMetaString(meta, "order_no");
  const customerName = readMetaString(meta, "customer_name");
  const skuPreview = readMetaString(meta, "sku_preview");
  let fromStageLabel = readMetaString(meta, "from_stage_label");
  let stageLabel = readMetaString(meta, "stage_label");
  const positionName =
    readMetaString(meta, "target_position_name") ||
    readMetaString(meta, "position_name");
  const actorName = readMetaString(meta, "actor_name");
  const actorPosition = readMetaString(meta, "actor_position");
  const targetMemberNames = readMetaStringArray(meta, "target_member_names");

  // Fallback parse stage flow from legacy text like "从供应商询价退回到询价"
  if (!fromStageLabel && notification.content) {
    const match = notification.content.match(/从([^\s·]+?)(?:退回到|推进到)([^\s·]+)/);
    if (match) {
      fromStageLabel = match[1];
      if (!stageLabel) stageLabel = match[2];
    }
  }

  let changeDetail = readMetaString(meta, "change_detail");
  if (!changeDetail) {
    const rawNote = readMetaString(meta, "note");
    if (rawNote && !isBoilerplateStageNote(rawNote)) {
      changeDetail = rawNote;
    }
  }

  return {
    isRollback,
    isRework,
    action,
    orderNo,
    customerName,
    skuPreview,
    fromStageLabel,
    stageLabel,
    positionName,
    actorName,
    actorPosition,
    targetMemberNames,
    changeDetail,
  };
}

function sheetHrefForRun(run?: AutomationRun) {
  if (!run?.workbook_id || !run?.sheet_id) return null;
  return `/sheets/${run.workbook_id}/${run.sheet_id}`;
}

function ApprovalContent({
  run,
  compact = false,
}: {
  run: AutomationRun;
  compact?: boolean;
}) {
  const pendingChanges = run.trigger_context.pending_changes || [];
  const fallbackChanges =
    pendingChanges.length === 0
      ? Object.entries(run.trigger_context.changed_values || {}).map(
          ([col, proposed_value]) => ({
            col,
            row: run.row_index,
            proposed_value,
            original_value: undefined,
          }),
        )
      : pendingChanges;
  const changedKeys = new Set(fallbackChanges.map((item) => item.col));
  const relatedEntries = Object.entries(run.trigger_context.row_data || {})
    .filter(
      ([key, value]) =>
        !changedKeys.has(key) &&
        value !== null &&
        value !== undefined &&
        value !== "",
    )
    .slice(0, compact ? 6 : 12);
  if (fallbackChanges.length === 0 && relatedEntries.length === 0) return null;

  return (
    <div className="mt-3 rounded-xl border border-amber-200/70 bg-amber-50/40 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold tracking-wide text-amber-800">
          待审变更内容 ({fallbackChanges.length})
        </span>
        {run.row_index !== undefined && (
          <span className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-[11px] text-slate-500">
            第 {run.row_index + 2} 行
          </span>
        )}
      </div>
      {fallbackChanges.length > 0 && (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {fallbackChanges.map((change, index) => {
            const cellRow =
              typeof change.row === "number"
                ? change.row + 2
                : run.row_index !== undefined
                  ? run.row_index + 2
                  : undefined;
            return (
              <div
                key={`${change.col}-${index}`}
                className="min-w-0 rounded-lg border border-amber-200/60 bg-white px-2.5 py-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold text-slate-700">
                    {approvalFieldLabel(run, change.col)}
                  </span>
                  {cellRow !== undefined && (
                    <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
                      {change.col}
                      {cellRow}
                    </span>
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="max-w-full break-all rounded bg-rose-50 px-1.5 py-0.5 text-rose-700 line-through decoration-rose-400">
                    {formatApprovalValue(change.original_value)}
                  </span>
                  <ArrowRight className="h-3 w-3 shrink-0 text-slate-400" />
                  <span className="max-w-full break-all rounded bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-700">
                    {formatApprovalValue(change.proposed_value)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {relatedEntries.length > 0 && (
        <div className="mt-2.5 border-t border-amber-200/50 pt-2">
          <div className="mb-1 text-[11px] font-medium text-slate-500">
            同条记录上下文
          </div>
          <div className="flex flex-wrap gap-1.5 text-xs">
            {relatedEntries.map(([key, value]) => (
              <span
                key={key}
                className="inline-flex max-w-full items-center gap-1 rounded-md border border-slate-200/70 bg-white/90 px-2 py-0.5 text-slate-700"
              >
                <span className="text-slate-400">
                  {run.trigger_context.field_labels?.[key] || key}:
                </span>
                <span className="truncate max-w-[180px]">
                  {formatApprovalValue(value)}
                </span>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="divide-y divide-slate-100">
      {[0, 1, 2, 3].map((idx) => (
        <div key={idx} className="flex items-start gap-3.5 p-4 md:px-5">
          <div className="h-10 w-10 shrink-0 animate-pulse rounded-lg bg-slate-100" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-4 w-48 animate-pulse rounded bg-slate-100" />
            <div className="h-3 w-72 max-w-full animate-pulse rounded bg-slate-100/80" />
            <div className="h-3 w-36 animate-pulse rounded bg-slate-100/60" />
          </div>
        </div>
      ))}
    </div>
  );
}

function TaskCenterContent() {
  const searchParams = useSearchParams();
  const requestedTab = searchParams.get("tab");
  const requestedRunId = Number(searchParams.get("run") || 0);
  const initialTab: TaskTab =
    requestedTab === "approvals"
      ? "sheetApprovals"
      : requestedTab &&
          ["erpApprovals", "sheetApprovals", "erpTasks", "notifications", "runs"].includes(
            requestedTab,
          )
        ? (requestedTab as TaskTab)
        : "sheetApprovals";
  const [tab, setTab] = useState<TaskTab>(initialTab);
  const [summary, setSummary] = useState<TaskCenterSummary>({
    pending_approvals: 0,
    unread_erp_tasks: 0,
    unread_system_notifications: 0,
    unread_notifications: 0,
  });
  const [erpApprovalCount, setErpApprovalCount] = useState(0);
  const [erpApprovals, setErpApprovals] = useState<ErpWorkflowTask[]>([]);
  const [erpDecisionTarget, setErpDecisionTarget] = useState<{
    task: ErpWorkflowTask;
    decision: "approve" | "reject";
  } | null>(null);
  const [quickApprovingErpId, setQuickApprovingErpId] = useState<number | null>(null);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [notifications, setNotifications] = useState<UserNotification[]>([]);
  const [runs, setRuns] = useState<AutomationRun[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [decisionTarget, setDecisionTarget] = useState<{
    request: ApprovalRequest;
    decision: "approve" | "reject";
  } | null>(null);
  const [comment, setComment] = useState("");
  const [decisionCommentError, setDecisionCommentError] = useState("");
  const decisionDialogRef = useRef<HTMLDivElement | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [quickApprovingId, setQuickApprovingId] = useState<number | null>(null);
  const [detail, setDetail] = useState<AutomationRunDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [readFilter, setReadFilter] = useState<ReadFilter>("all");
  const [runStatusFilter, setRunStatusFilter] = useState("");
  const isPhone = useMediaQuery(MOBILE_QUERY);
  const [canManageAutomation, setCanManageAutomation] = useState(() =>
    isAdmin(getStoredUser()),
  );
  const [readOnlyImpersonation, setReadOnlyImpersonation] = useState(() =>
    isReadOnlyImpersonation(),
  );
  const pageSize = 20;

  // Stale-while-revalidate per-tab cache + request ordering guard
  const tabCacheRef = useRef<Map<string, CachedTabData>>(new Map());
  const loadSeqRef = useRef(0);
  const wsDebounceRef = useRef<number | null>(null);

  const closeFilter = useCallback(() => setFilterOpen(false), []);
  const closeCreate = useCallback(() => setCreateOpen(false), []);
  const closeDetail = useCallback(() => setDetail(null), []);
  const closeDecision = useCallback(() => {
    setDecisionTarget(null);
    setErpDecisionTarget(null);
    setDecisionCommentError("");
  }, []);
  useHistoryLayer(filterOpen, closeFilter);
  useHistoryLayer(createOpen, closeCreate);
  useHistoryLayer(Boolean(detail), closeDetail);
  useHistoryLayer(Boolean(decisionTarget || erpDecisionTarget), closeDecision);
  useBodyClass("fab-hidden", isPhone);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((curr) => (curr === msg ? "" : curr));
    }, 3000);
  }, []);

  const loadSummary = useCallback(async () => {
    const [summaryRes, erpWfRes] = await Promise.allSettled([
      api.get<TaskCenterSummary>("/tasks/summary"),
      platformApi.listWorkflowTasks({ status: "pending", page: 1, size: 1 }),
    ]);
    if (summaryRes.status === "fulfilled" && summaryRes.value.code === 0 && summaryRes.value.data) {
      setSummary(summaryRes.value.data);
    }
    if (erpWfRes.status === "fulfilled" && erpWfRes.value.code === 0 && erpWfRes.value.data) {
      setErpApprovalCount(Number(erpWfRes.value.data.total || 0));
    }
  }, []);

  const loadCurrentTab = useCallback(
    async (silent = false) => {
      const cacheKey = `${tab}:${page}`;
      const cached = tabCacheRef.current.get(cacheKey);
      const reqId = ++loadSeqRef.current;

      if (cached && !silent) {
        if (cached.erpApprovals) setErpApprovals(cached.erpApprovals);
        if (cached.approvals) setApprovals(cached.approvals);
        if (cached.notifications) setNotifications(cached.notifications);
        if (cached.runs) setRuns(cached.runs);
        setTotal(cached.total);
        setLoading(false);
        setRefreshing(true);
      } else if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError("");

      try {
        const fetchList = async () => {
          if (tab === "erpApprovals") {
            const response = await platformApi.listWorkflowTasks({
              status: "pending",
              page,
              size: pageSize,
            });
            if (response.code !== 0 || !response.data) {
              throw new Error(response.message);
            }
            return {
              erpApprovals: response.data.list || [],
              total: response.data.total || 0,
            } as CachedTabData;
          }
          if (tab === "sheetApprovals") {
            const response = await api.get<PageData<ApprovalRequest>>(
              `/tasks/approvals?page=${page}&size=${pageSize}`,
            );
            if (response.code !== 0 || !response.data) {
              throw new Error(response.message);
            }
            return {
              approvals: response.data.list,
              total: response.data.total,
            } as CachedTabData;
          }
          if (tab === "erpTasks" || tab === "notifications") {
            const category = tab === "erpTasks" ? "erp" : "system";
            const response = await api.get<PageData<UserNotification>>(
              `/tasks/notifications?category=${category}&page=${page}&size=${pageSize}`,
            );
            if (response.code !== 0 || !response.data) {
              throw new Error(response.message);
            }
            return {
              notifications: response.data.list,
              total: response.data.total,
            } as CachedTabData;
          }
          const response = await api.get<PageData<AutomationRun>>(
            `/automation/runs?page=${page}&size=${pageSize}`,
          );
          if (response.code !== 0 || !response.data) {
            throw new Error(response.message);
          }
          return {
            runs: response.data.list,
            total: response.data.total,
          } as CachedTabData;
        };

        // Run list + summary concurrently instead of waterfall!
        const [data] = await Promise.all([fetchList(), loadSummary()]);
        if (loadSeqRef.current !== reqId) return;

        tabCacheRef.current.set(cacheKey, data);
        if (data.erpApprovals) setErpApprovals(data.erpApprovals);
        if (data.approvals) setApprovals(data.approvals);
        if (data.notifications) setNotifications(data.notifications);
        if (data.runs) setRuns(data.runs);
        setTotal(data.total);
      } catch (loadError) {
        if (loadSeqRef.current !== reqId) return;
        setError(
          loadError instanceof Error && loadError.message
            ? loadError.message
            : "加载任务失败",
        );
      } finally {
        if (loadSeqRef.current === reqId) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [loadSummary, page, tab],
  );

  const runDetailSeqRef = useRef(0);
  const openRunDetail = useCallback(async (runId: number) => {
    if (!runId) return;
    const seq = ++runDetailSeqRef.current;
    setDetailLoading(true);
    try {
      const response = await api.get<AutomationRunDetail>(
        `/automation/runs/${runId}`,
      );
      if (seq !== runDetailSeqRef.current) return;
      if (response.code === 0 && response.data) setDetail(response.data);
      else setError(response.message || "加载运行详情失败");
    } catch (err) {
      if (seq === runDetailSeqRef.current) {
        setError(err instanceof Error ? err.message : "加载运行详情失败");
      }
    } finally {
      if (seq === runDetailSeqRef.current) {
        setDetailLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadCurrentTab();
  }, [loadCurrentTab]);

  useEffect(() => {
    if (requestedRunId > 0) void openRunDetail(requestedRunId);
  }, [openRunDetail, requestedRunId]);

  useEffect(() => {
    wsClient.connect();
    const unsubscribe = wsClient.on("task_notification", () => {
      if (wsDebounceRef.current) window.clearTimeout(wsDebounceRef.current);
      wsDebounceRef.current = window.setTimeout(() => {
        wsDebounceRef.current = null;
        void loadCurrentTab(true);
      }, 250);
    });
    return () => {
      unsubscribe();
      if (wsDebounceRef.current) window.clearTimeout(wsDebounceRef.current);
    };
  }, [loadCurrentTab]);

  const switchTab = (next: TaskTab) => {
    if (next === tab) return;
    setTab(next);
    setPage(1);
    setReadFilter("all");
    setRunStatusFilter("");
  };

  const normalizedKeyword = keyword.trim().toLowerCase();
  const matchesKeyword = useCallback(
    (...values: Array<string | undefined | null>) =>
      !normalizedKeyword ||
      values.some((value) => value?.toLowerCase().includes(normalizedKeyword)),
    [normalizedKeyword],
  );

  const visibleErpApprovals = useMemo(
    () =>
      erpApprovals.filter((task) =>
        matchesKeyword(
          task.definition_name,
          task.step_name,
          task.doc_no,
          task.doc_title,
          task.doctype_label,
          task.submitted_by_name,
        ),
      ),
    [erpApprovals, matchesKeyword],
  );

  const visibleApprovals = useMemo(
    () =>
      approvals.filter((approval) =>
        matchesKeyword(
          approval.rule_name,
          approval.name,
          approval.run?.workbook_name,
          approval.run?.sheet_name,
          approval.run?.triggered_by_name,
          ...(approval.run?.trigger_context.pending_changes || []).flatMap(
            (c) => [
              c.col,
              approval.run?.trigger_context.field_labels?.[c.col],
              formatApprovalValue(c.original_value),
              formatApprovalValue(c.proposed_value),
            ],
          ),
        ),
      ),
    [approvals, matchesKeyword],
  );

  const visibleNotifications = useMemo(
    () =>
      notifications.filter((notification) => {
        if (
          readFilter !== "all" &&
          (readFilter === "unread"
            ? Boolean(notification.read_at)
            : !notification.read_at)
        ) {
          return false;
        }
        const meta = isERPNotification(notification)
          ? parseERPTaskMeta(notification)
          : null;
        return matchesKeyword(
          notification.title,
          notification.content,
          meta?.orderNo,
          meta?.customerName,
          meta?.skuPreview,
          meta?.actorName,
          meta?.actorPosition,
          meta?.positionName,
          meta?.fromStageLabel,
          meta?.stageLabel,
          meta?.changeDetail,
          ...(meta?.targetMemberNames || []),
        );
      }),
    [matchesKeyword, notifications, readFilter],
  );

  const visibleRuns = useMemo(
    () =>
      runs.filter(
        (run) =>
          (!runStatusFilter || run.status === runStatusFilter) &&
          matchesKeyword(
            run.rule_name,
            run.workbook_name,
            run.sheet_name,
            run.triggered_by_name,
            run.error_message,
          ),
      ),
    [matchesKeyword, runStatusFilter, runs],
  );

  const currentVisibleCount =
    tab === "erpApprovals"
      ? visibleErpApprovals.length
      : tab === "sheetApprovals"
        ? visibleApprovals.length
        : tab === "runs"
          ? visibleRuns.length
          : visibleNotifications.length;

  const activeFilterCount =
    (normalizedKeyword ? 1 : 0) +
    (readFilter !== "all" && (tab === "erpTasks" || tab === "notifications")
      ? 1
      : 0) +
    (runStatusFilter && tab === "runs" ? 1 : 0);

  const filteredOut =
    activeFilterCount > 0 &&
    (tab === "erpApprovals"
      ? erpApprovals.length > 0 && visibleErpApprovals.length === 0
      : tab === "sheetApprovals"
        ? approvals.length > 0 && visibleApprovals.length === 0
        : tab === "runs"
          ? runs.length > 0 && visibleRuns.length === 0
          : notifications.length > 0 && visibleNotifications.length === 0);

  const resetFilters = () => {
    setKeyword("");
    setReadFilter("all");
    setRunStatusFilter("");
  };

  const applyOptimisticApprovalRemoval = useCallback(
    (requestId: number) => {
      setApprovals((current) => {
        const next = current.filter((item) => item.id !== requestId);
        const cacheKey = `sheetApprovals:${page}`;
        const prevCache = tabCacheRef.current.get(cacheKey);
        if (prevCache) {
          tabCacheRef.current.set(cacheKey, {
            ...prevCache,
            approvals: next,
            total: Math.max(0, prevCache.total - 1),
          });
        }
        return next;
      });
      setTotal((value) => Math.max(0, value - 1));
      setSummary((prev) => ({
        ...prev,
        pending_approvals: Math.max(0, prev.pending_approvals - 1),
      }));
    },
    [page],
  );

  const router = useRouter();
  const approvalActionLockRef = useRef(false);

  useEffect(() => {
    const syncAuthAndClearCache = (reload: boolean) => {
      tabCacheRef.current.clear();
      setCanManageAutomation(isAdmin(getStoredUser()));
      setReadOnlyImpersonation(isReadOnlyImpersonation());
      setDecisionTarget(null);
      setErpDecisionTarget(null);
      setDetail(null);
      if (reload) {
        void loadCurrentTab(true);
      }
    };
    const onActAsChanged = (event: Event) => {
      const reloading = Boolean((event as CustomEvent<{ reloading?: boolean }>).detail?.reloading);
      syncAuthAndClearCache(!reloading);
    };
    const onAuthCleared = () => syncAuthAndClearCache(false);
    window.addEventListener(ACT_AS_CHANGED_EVENT, onActAsChanged);
    window.addEventListener(AUTH_CLEARED_EVENT, onAuthCleared);
    return () => {
      window.removeEventListener(ACT_AS_CHANGED_EVENT, onActAsChanged);
      window.removeEventListener(AUTH_CLEARED_EVENT, onAuthCleared);
    };
  }, [loadCurrentTab]);

  const handleQuickApproveErpTask = async (task: ErpWorkflowTask) => {
    if (readOnlyImpersonation) {
      setError("当前处于只读代操作视角，无法审批。");
      return;
    }
    if (approvalActionLockRef.current || quickApprovingErpId !== null || submitting) return;
    approvalActionLockRef.current = true;
    setQuickApprovingErpId(task.id);
    setError("");
    try {
      const response = await platformApi.decideWorkflowTask(task.id, {
        decision: "approve",
        comment: "",
      });
      if (response.code !== 0) {
        setError(response.message || "快速通过失败");
        return;
      }
      setErpApprovals((prev) => prev.filter((item) => item.id !== task.id));
      setErpApprovalCount((c) => Math.max(0, c - 1));
      setSummary((prev) => ({
        ...prev,
        pending_approvals: Math.max(0, prev.pending_approvals - 1),
      }));
      showNotice(`已通过「${task.doc_no || task.definition_name || "业务单据"}」审批`);
      window.dispatchEvent(new Event("yaerp:refresh-shell-badges"));
      void loadCurrentTab(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "快速通过失败，请检查网络后重试");
    } finally {
      approvalActionLockRef.current = false;
      setQuickApprovingErpId(null);
    }
  };

  const submitErpDecision = async () => {
    if (readOnlyImpersonation) {
      setError("当前处于只读代操作视角，无法提交审批。");
      return;
    }
    if (!erpDecisionTarget || approvalActionLockRef.current || submitting || quickApprovingErpId !== null) return;
    if (erpDecisionTarget.decision === "reject" && isBlank(comment)) {
      setDecisionCommentError("请填写驳回原因，以便制单人修改重提");
      focusFirstInvalidAfterRender(() => decisionDialogRef.current);
      return;
    }
    setDecisionCommentError("");
    approvalActionLockRef.current = true;
    setSubmitting(true);
    setError("");
    const target = erpDecisionTarget;
    try {
      const response = await platformApi.decideWorkflowTask(target.task.id, {
        decision: target.decision,
        comment: comment.trim(),
      });
      if (response.code !== 0) {
        setError(response.message || "提交审批失败");
        return;
      }
      setErpDecisionTarget(null);
      setComment("");
      setErpApprovals((prev) => prev.filter((item) => item.id !== target.task.id));
      setErpApprovalCount((c) => Math.max(0, c - 1));
      setSummary((prev) => ({
        ...prev,
        pending_approvals: Math.max(0, prev.pending_approvals - 1),
      }));
      showNotice(
        target.decision === "approve"
          ? `已通过「${target.task.doc_no || target.task.definition_name}」`
          : `已驳回「${target.task.doc_no || target.task.definition_name}」`,
      );
      window.dispatchEvent(new Event("yaerp:refresh-shell-badges"));
      void loadCurrentTab(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "提交审批失败，请检查网络后重试");
    } finally {
      approvalActionLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleQuickApprove = async (approval: ApprovalRequest) => {
    if (readOnlyImpersonation) {
      setError("当前处于只读代操作视角，无法审批。");
      return;
    }
    if (approvalActionLockRef.current || quickApprovingId !== null || submitting) return;
    approvalActionLockRef.current = true;
    setQuickApprovingId(approval.id);
    setError("");
    try {
      const response = await api.post(
        `/tasks/approvals/${approval.id}/decision`,
        { decision: "approve", comment: "" },
      );
      if (response.code !== 0) {
        setError(response.message || "快速通过失败");
        return;
      }
      applyOptimisticApprovalRemoval(approval.id);
      showNotice(`已通过「${approval.rule_name}」审批`);
      void loadCurrentTab(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "快速通过失败，请检查网络后重试");
    } finally {
      approvalActionLockRef.current = false;
      setQuickApprovingId(null);
    }
  };

  const submitDecision = async () => {
    if (readOnlyImpersonation) {
      setError("当前处于只读代操作视角，无法提交审批。");
      return;
    }
    if (!decisionTarget || approvalActionLockRef.current || submitting || quickApprovingId !== null) return;
    if (decisionTarget.decision === "reject" && isBlank(comment)) {
      setDecisionCommentError("请填写拒绝原因，以便发起人了解退回依据");
      focusFirstInvalidAfterRender(() => decisionDialogRef.current);
      return;
    }
    setDecisionCommentError("");
    approvalActionLockRef.current = true;
    setSubmitting(true);
    setError("");
    const target = decisionTarget;
    try {
      const response = await api.post(
        `/tasks/approvals/${target.request.id}/decision`,
        {
          decision: target.decision,
          comment: comment.trim(),
        },
      );
      if (response.code !== 0) {
        setError(response.message || "提交审批失败");
        return;
      }
      setDecisionTarget(null);
      setComment("");
      applyOptimisticApprovalRemoval(target.request.id);
      showNotice(
        target.decision === "approve"
          ? `已通过「${target.request.rule_name}」`
          : `已拒绝「${target.request.rule_name}」`,
      );
      void loadCurrentTab(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "提交审批失败，请检查网络后重试");
    } finally {
      approvalActionLockRef.current = false;
      setSubmitting(false);
    }
  };

  const markRead = async (notification: UserNotification, openLink = false) => {
    if (!notification.read_at && !readOnlyImpersonation) {
      const readAt = new Date().toISOString();
      const erp = isERPNotification(notification);
      setNotifications((current) => {
        const next = current.map((item) =>
          item.id === notification.id ? { ...item, read_at: readAt } : item,
        );
        const cacheKey = `${tab}:${page}`;
        const prevCache = tabCacheRef.current.get(cacheKey);
        if (prevCache) {
          tabCacheRef.current.set(cacheKey, {
            ...prevCache,
            notifications: next,
          });
        }
        return next;
      });
      setSummary((prev) => ({
        ...prev,
        unread_erp_tasks: erp
          ? Math.max(0, prev.unread_erp_tasks - 1)
          : prev.unread_erp_tasks,
        unread_system_notifications: !erp
          ? Math.max(0, prev.unread_system_notifications - 1)
          : prev.unread_system_notifications,
        unread_notifications: Math.max(0, prev.unread_notifications - 1),
      }));
      try {
        const response = await api.put(
          `/tasks/notifications/${notification.id}/read`,
        );
        if (response.code === 0) {
          void loadSummary();
        }
      } catch {
        // ignore network hiccup on read receipt
      }
    }
    if (
      openLink &&
      notification.entity_type === "automation_run" &&
      notification.entity_id
    ) {
      void openRunDetail(notification.entity_id);
    } else if (openLink && isSafeInternalPath(notification.link_url)) {
      router.push(notification.link_url!.trim());
    }
  };

  const markAllRead = async () => {
    if (readOnlyImpersonation) return;
    const category = tab === "erpTasks" ? "erp" : "system";
    const response = await api.put(
      `/tasks/notifications/read-all?category=${category}`,
    );
    if (response.code !== 0) {
      setError(response.message || "操作失败");
      return;
    }
    const readAt = new Date().toISOString();
    setNotifications((current) => {
      const next = current.map((item) => ({
        ...item,
        read_at: item.read_at || readAt,
      }));
      const cacheKey = `${tab}:${page}`;
      const prevCache = tabCacheRef.current.get(cacheKey);
      if (prevCache) {
        tabCacheRef.current.set(cacheKey, {
          ...prevCache,
          notifications: next,
        });
      }
      return next;
    });
    showNotice("已将本分类全部标记为已读");
    await loadSummary();
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const sheetApprovalCount = Math.max(0, summary.pending_approvals - erpApprovalCount);
  const tabs = useMemo(
    () => [
      {
        id: "erpApprovals" as const,
        label: "ERP 单据审批",
        shortLabel: "单据审",
        desc: "采购、报销、请假等业务审批流",
        icon: GitPullRequestArrow,
        count: erpApprovalCount,
        accent: "text-[#2F567E] bg-[#2F567E]/10",
      },
      {
        id: "sheetApprovals" as const,
        label: "表格审批",
        shortLabel: "表格审",
        desc: "待我审阅的单元格变更",
        icon: FileSpreadsheet,
        count: sheetApprovalCount,
        accent: "text-amber-700 bg-amber-50",
      },
      {
        id: "erpTasks" as const,
        label: "ERP 流程任务",
        shortLabel: "流程单",
        desc: "外贸订单交接与跟进待办",
        icon: BriefcaseBusiness,
        count: summary.unread_erp_tasks,
        accent: "text-emerald-700 bg-emerald-50",
      },
      {
        id: "notifications" as const,
        label: "系统通知",
        shortLabel: "通知",
        desc: "审批反馈与自动化提醒",
        icon: Bell,
        count: summary.unread_system_notifications,
        accent: "text-sky-700 bg-sky-50",
      },
      {
        id: "runs" as const,
        label: "自动化记录",
        shortLabel: "记录",
        desc: "规则触发与审批链路追踪",
        icon: ScrollText,
        count: 0,
        accent: "text-slate-700 bg-slate-100",
      },
    ],
    [erpApprovalCount, sheetApprovalCount, summary],
  );

  const unreadCountInPage = useMemo(
    () => notifications.filter((item) => !item.read_at).length,
    [notifications],
  );

  return (
    <AuthGuard>
      <div className="min-h-[calc(100dvh-var(--mobile-tabbar-offset)-var(--mobile-impersonation-offset))] bg-[#F8F9FB] pb-24 md:min-h-[calc(100dvh-var(--app-topbar-height))] md:p-5 md:pb-8">
        <div className="mx-auto max-w-6xl space-y-3">
          {/* Header */}
          <header className="sticky top-[var(--mobile-impersonation-offset)] z-30 border-b border-slate-200/80 bg-white px-3 pb-2.5 pt-[max(0.625rem,var(--safe-top))] shadow-[0_1px_2px_rgba(15,23,42,0.03)] md:static md:rounded-xl md:border md:px-5 md:py-4">
            <div className="flex items-center justify-between gap-2 sm:gap-4">
              <div className="flex min-w-0 items-center gap-2.5 md:gap-3">
                <Link
                  href="/"
                  className="ui-tooltip inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 md:hidden"
                  title="返回工作台"
                  aria-label="返回工作台"
                >
                  <ArrowLeft className="h-4 w-4" />
                </Link>
                <div className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#2F567E]/10 text-[#2F567E] md:flex">
                  <Inbox className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h1 className="truncate text-base font-semibold text-slate-900 md:text-lg">
                      任务与审批中心
                    </h1>
                    {summary.pending_approvals +
                      summary.unread_erp_tasks +
                      summary.unread_system_notifications >
                      0 && (
                      <span className="inline-flex shrink-0 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-600">
                        {summary.pending_approvals +
                          summary.unread_erp_tasks +
                          summary.unread_system_notifications}{" "}
                        项待处理
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 hidden truncate text-xs text-slate-500 md:block">
                    集中处理表格数据审批、外贸 ERP 流程待办、系统提醒与自动化运行记录
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {canManageAutomation && (
                  <>
                    <Link
                      href="/admin/workflows"
                      className="hidden h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-600 transition hover:bg-slate-50 md:inline-flex"
                    >
                      <GitPullRequestArrow className="h-3.5 w-3.5 text-[#2F567E]" />
                      审批流规则
                    </Link>
                    <Link
                      href="/admin/automation"
                      className="hidden h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-600 transition hover:bg-slate-50 lg:inline-flex"
                    >
                      <Workflow className="h-3.5 w-3.5 text-[#2F567E]" />
                      表格自动化
                    </Link>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => void loadCurrentTab(true)}
                  disabled={refreshing}
                  className="inline-flex h-9 w-9 items-center justify-center gap-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-50 md:w-auto md:px-3"
                  aria-label="刷新"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                  />
                  <span className="hidden md:inline">刷新</span>
                </button>
              </div>
            </div>

            {/* Mobile 5-column equal-width tabs (all 5 visible without horizontal clipping) */}
            <nav className="mt-2.5 grid grid-cols-5 gap-1 rounded-xl bg-slate-100/90 p-1 md:hidden">
              {tabs.map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => switchTab(item.id)}
                    className={`relative flex h-9 min-w-0 items-center justify-center gap-0.5 rounded-lg px-0.5 text-[11px] font-semibold transition active:scale-[0.98] ${
                      active
                        ? "bg-[#2F567E] text-white shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <span className="truncate">{item.shortLabel}</span>
                    {item.count > 0 && (
                      <span
                        className={`flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full px-1 text-[9px] font-bold ${
                          active ? "bg-white/25 text-white" : "bg-rose-500 text-white"
                        }`}
                      >
                        {item.count > 99 ? "99+" : item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </header>

          {/* Desktop 5-card KPI & Quick Switch Strip */}
          <div className="hidden grid-cols-5 gap-2.5 md:grid">
            {tabs.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => switchTab(item.id)}
                  className={`group flex items-center gap-3 rounded-xl border bg-white p-3.5 text-left transition ${
                    active
                      ? "border-[#2F567E] ring-1 ring-[#2F567E]/15 shadow-xs"
                      : "border-slate-200/80 hover:border-slate-300"
                  }`}
                >
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition ${
                      active ? "bg-[#2F567E] text-white" : item.accent
                    }`}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`truncate text-xs font-semibold ${active ? "text-[#2F567E]" : "text-slate-700"}`}
                      >
                        {item.label}
                      </span>
                      {item.id !== "runs" ? (
                        <span
                          className={`font-mono text-base font-bold leading-none ${
                            item.count > 0 ? "text-slate-900" : "text-slate-400"
                          }`}
                        >
                          {item.count}
                        </span>
                      ) : (
                        <span className="text-[11px] font-medium text-slate-400">
                          历史
                        </span>
                      )}
                    </div>
                    <p className="mt-1 truncate text-[11px] text-slate-400">
                      {item.desc}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {notice && (
            <div className="mx-3 flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-700 md:mx-0">
              <span className="inline-flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                {notice}
              </span>
              <button
                type="button"
                onClick={() => setNotice("")}
                className="rounded p-1 hover:bg-emerald-100"
                aria-label="关闭通知"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {error && (
            <div className="mx-3 flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700 md:mx-0">
              <span className="min-w-0 break-words">{error}</span>
              <button
                type="button"
                onClick={() => setError("")}
                className="rounded p-1 hover:bg-rose-100"
                aria-label="关闭提示"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Main Content Panel */}
          <section className="px-3 md:overflow-hidden md:rounded-xl md:border md:border-slate-200/80 md:bg-white md:px-0 md:shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            {/* Inline Search & Quick Filters Toolbar */}
            <div className="mb-2.5 flex flex-col gap-2 rounded-xl border border-slate-200/80 bg-white p-3 md:mb-0 md:flex-row md:items-center md:justify-between md:rounded-none md:border-0 md:border-b md:border-slate-100 md:px-5 md:py-3">
              <div className="flex flex-1 flex-wrap items-center gap-2">
                <div
                  className={`relative flex h-10 w-full items-center rounded-lg border bg-slate-50/70 transition md:h-9 md:max-w-sm ${
                    keyword.trim()
                      ? "border-[#2F567E]/60 bg-white ring-2 ring-[#2F567E]/10"
                      : "border-slate-200 focus-within:border-[#2F567E] focus-within:bg-white"
                  }`}
                >
                  <Search className="ml-2.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <input
                    type="text"
                    value={keyword}
                    onChange={(event) => setKeyword(event.target.value)}
                    placeholder={
                      tab === "erpApprovals"
                        ? "搜索 ERP 单号、单据标题、审批流或提交人..."
                        : tab === "sheetApprovals"
                          ? "搜索审批规则、工作簿、提交人或变更值..."
                          : tab === "runs"
                            ? "搜索规则名称、工作簿或触发人..."
                            : tab === "erpTasks"
                              ? "搜索订单号、成员姓名、修改内容或型号..."
                              : "搜索通知标题或任务内容..."
                    }
                    className="h-full min-w-0 flex-1 bg-transparent px-2 text-base text-slate-800 outline-none placeholder:text-slate-400 md:text-xs"
                  />
                  {keyword && (
                    <button
                      type="button"
                      onClick={() => setKeyword("")}
                      className="mr-1.5 inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                      title="清空搜索"
                      aria-label="清空搜索"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {/* Read filter chips for ERP / Notifications */}
                {(tab === "erpTasks" || tab === "notifications") && (
                  <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                    {(
                      [
                        ["all", "全部"],
                        ["unread", "仅未读"],
                        ["read", "已读"],
                      ] as Array<[ReadFilter, string]>
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setReadFilter(value)}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                          readFilter === value
                            ? "bg-white text-[#2F567E] shadow-2xs"
                            : "text-slate-500 hover:text-slate-700"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}

                {/* Run status chips — scrollable single row on phones, wrapped on desktop */}
                {tab === "runs" && (
                  <div className="flex w-full items-center gap-1.5 overflow-x-auto pb-0.5 [&::-webkit-scrollbar]:hidden [scrollbar-width:none] md:w-auto md:flex-wrap md:overflow-visible md:pb-0">
                    <button
                      type="button"
                      onClick={() => setRunStatusFilter("")}
                      className={`shrink-0 rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                        runStatusFilter === ""
                          ? "border-[#2F567E] bg-[#2F567E] text-white"
                          : "border-slate-200 text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      全部状态
                    </button>
                    {RUN_STATUS_FILTERS.map((status) => (
                      <button
                        key={status}
                        type="button"
                        onClick={() =>
                          setRunStatusFilter((prev) =>
                            prev === status ? "" : status,
                          )
                        }
                        className={`shrink-0 rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                          runStatusFilter === status
                            ? "border-[#2F567E] bg-[#2F567E]/10 text-[#2F567E]"
                            : "border-slate-200 text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        {statusLabels[status]}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex shrink-0 items-center justify-between gap-2 md:justify-end">
                <span className="text-xs text-slate-400">
                  本页显示 {currentVisibleCount} / 共 {total} 条
                </span>
                {(tab === "erpTasks" || tab === "notifications") &&
                  unreadCountInPage > 0 &&
                  !readOnlyImpersonation && (
                    <button
                      type="button"
                      onClick={() => void markAllRead()}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#2F567E]/25 bg-[#2F567E]/5 px-2.5 text-xs font-medium text-[#2F567E] transition hover:bg-[#2F567E]/10"
                    >
                      <CheckCheck className="h-3.5 w-3.5" />
                      本分类全部已读 ({unreadCountInPage})
                    </button>
                  )}
              </div>
            </div>

            {/* Active Filter Status Indicator Bar */}
            {activeFilterCount > 0 && (
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#2F567E]/20 bg-[#2F567E]/[0.04] px-3.5 py-2 text-xs text-[#2F567E] md:mb-0 md:rounded-none md:border-x-0 md:border-t-0 md:px-5">
                <div className="flex flex-wrap items-center gap-2">
                  <Search className="h-3.5 w-3.5 shrink-0" />
                  <span>正在筛选：</span>
                  {normalizedKeyword && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 font-medium text-slate-800 shadow-2xs ring-1 ring-slate-200">
                      关键词「{keyword.trim()}」
                      <button
                        type="button"
                        onClick={() => setKeyword("")}
                        className="text-slate-400 hover:text-slate-700"
                        aria-label="移除关键词"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  )}
                  {readFilter !== "all" &&
                    (tab === "erpTasks" || tab === "notifications") && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 font-medium text-slate-800 shadow-2xs ring-1 ring-slate-200">
                        {readFilter === "unread" ? "仅未读" : "仅已读"}
                        <button
                          type="button"
                          onClick={() => setReadFilter("all")}
                          className="text-slate-400 hover:text-slate-700"
                          aria-label="移除已读筛选"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    )}
                  {runStatusFilter && tab === "runs" && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 font-medium text-slate-800 shadow-2xs ring-1 ring-slate-200">
                      状态：{statusLabels[runStatusFilter] || runStatusFilter}
                      <button
                        type="button"
                        onClick={() => setRunStatusFilter("")}
                        className="text-slate-400 hover:text-slate-700"
                        aria-label="移除状态筛选"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  )}
                  <span className="text-slate-500">
                    · 当前页匹配 {currentVisibleCount} 条
                  </span>
                </div>
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex items-center gap-1 rounded-md bg-white px-2.5 py-1 text-xs font-medium text-[#2F567E] ring-1 ring-[#2F567E]/25 transition hover:bg-[#2F567E] hover:text-white"
                >
                  <X className="h-3 w-3" />
                  清空筛选
                </button>
              </div>
            )}

            {/* List Body */}
            {loading ? (
              <ListSkeleton />
            ) : filteredOut ? (
              <div
                className={`flex h-60 flex-col items-center justify-center gap-3 px-6 text-center ${CARD_CLASS}`}
              >
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 text-slate-400">
                  <Search className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-sm font-medium text-slate-700">
                    当前页没有符合筛选条件的内容
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    尝试调整关键词或清除筛选查看全部任务
                  </p>
                </div>
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <X className="h-3.5 w-3.5" />
                  清除筛选
                </button>
              </div>
            ) : tab === "erpApprovals" ? (
              erpApprovals.length === 0 ? (
                <EmptyState
                  icon={CheckCircle2}
                  title="暂无待审批的 ERP 业务单据"
                  description="采购订单、费用报销、客户超授信、员工请假等命中审批流规则的单据会实时推送到这里。"
                />
              ) : (
                <div className={LIST_CLASS}>
                  {visibleErpApprovals.map((task) => {
                    const busy = quickApprovingErpId === task.id;
                    const docHref =
                      task.href ||
                      (task.doctype
                        ? resolveDoctypeHref(task.doctype, task.doc_id)
                        : "/erp");
                    const dtLabel =
                      task.doctype_label ||
                      (task.doctype ? getDoctypeMeta(task.doctype)?.label : "") ||
                      task.doctype ||
                      "业务单据";
                    return (
                      <article
                        key={task.id}
                        className={`p-4 transition hover:bg-slate-50/40 md:p-5 ${CARD_CLASS}`}
                      >
                        <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
                          <div className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#2F567E]/25 bg-[#2F567E]/[0.07] text-[#2F567E] lg:flex">
                            <GitPullRequestArrow className="h-5 w-5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded-md border border-sky-200/80 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-[#2F567E]">
                                {dtLabel}
                              </span>
                              <h2 className="text-sm font-semibold text-slate-900">
                                {task.doc_no ? `${task.doc_no} · ` : ""}
                                {task.doc_title || task.definition_name || "待审批单据"}
                              </h2>
                              <span className="rounded-md border border-amber-200/80 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">
                                第 {task.step_no}
                                {task.total_steps ? `/${task.total_steps}` : ""} 步 · {task.step_name}
                              </span>
                            </div>

                            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                              {task.definition_name && (
                                <span className="font-medium text-slate-600">
                                  规则：{task.definition_name}
                                </span>
                              )}
                              {task.doc_amount !== undefined && task.doc_amount !== null && (
                                <span className="font-mono font-semibold tabular-nums text-slate-900">
                                  金额：{task.doc_currency || "CNY"}{" "}
                                  {Number(task.doc_amount).toLocaleString("zh-CN", {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2,
                                  })}
                                </span>
                              )}
                              {task.submitted_by_name && (
                                <span className="inline-flex items-center gap-1">
                                  <UserRound className="h-3.5 w-3.5 text-slate-400" />
                                  提交人：{formatUserDisplayName(task.submitted_by_name)}
                                </span>
                              )}
                              <span
                                className="inline-flex items-center gap-1 text-slate-400"
                                title={formatTime(task.created_at)}
                              >
                                <Clock3 className="h-3.5 w-3.5" />
                                {formatRelativeTime(task.created_at)}
                              </span>
                              <Link
                                href={docHref}
                                className="inline-flex items-center gap-1 font-medium text-[#2F567E] hover:underline"
                              >
                                查看原单
                                <ExternalLink className="h-3 w-3" />
                              </Link>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 lg:min-w-[148px] lg:flex-col lg:items-stretch">
                            {!readOnlyImpersonation && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleQuickApproveErpTask(task)}
                                className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#264768] disabled:opacity-50 md:h-9 lg:flex-none"
                              >
                                {busy ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <ThumbsUp className="h-3.5 w-3.5" />
                                )}
                                一键通过
                              </button>
                            )}
                            {!readOnlyImpersonation && (
                              <div className="flex flex-1 gap-1.5 lg:flex-none">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    setErpDecisionTarget({ task, decision: "approve" });
                                    setComment("");
                                  }}
                                  className="inline-flex h-10 flex-1 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50/60 px-2.5 text-xs font-medium text-emerald-700 transition hover:bg-emerald-50 md:h-8"
                                >
                                  写意见
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    setErpDecisionTarget({ task, decision: "reject" });
                                    setComment("");
                                  }}
                                  className="inline-flex h-10 flex-1 items-center justify-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 text-xs font-medium text-rose-600 transition hover:bg-rose-50 md:h-8"
                                >
                                  <ThumbsDown className="h-3.5 w-3.5" />
                                  驳回
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )
            ) : tab === "sheetApprovals" ? (
              approvals.length === 0 ? (
                <EmptyState
                  icon={CheckCircle2}
                  title="暂无待审批任务"
                  description="所有需要你审批的表格变更都会实时推送到这里。"
                />
              ) : (
                <div className={LIST_CLASS}>
                  {visibleApprovals.map((approval) => {
                    const sheetHref = sheetHrefForRun(approval.run);
                    const progressPercent =
                      approval.required_approvals > 0
                        ? Math.min(
                            100,
                            Math.round(
                              (approval.approved_count /
                                approval.required_approvals) *
                                100,
                            ),
                          )
                        : 0;
                    const busy = quickApprovingId === approval.id;
                    return (
                      <article
                        key={approval.id}
                        className={`p-4 transition hover:bg-slate-50/40 md:p-5 ${CARD_CLASS}`}
                      >
                        <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
                          <div className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-amber-200/70 bg-amber-50 text-amber-700 lg:flex">
                            <Workflow className="h-5 w-5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h2 className="text-sm font-semibold text-slate-900">
                                {approval.rule_name}
                              </h2>
                              <span className="rounded-md border border-amber-200/80 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">
                                {approval.name}
                              </span>
                              <span className="inline-flex items-center gap-1.5 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                                审批进度 {approval.approved_count}/
                                {approval.required_approvals}
                                <span className="inline-block h-1.5 w-10 overflow-hidden rounded-full bg-slate-200">
                                  <span
                                    className="block h-full bg-emerald-500"
                                    style={{ width: `${progressPercent}%` }}
                                  />
                                </span>
                              </span>
                            </div>

                            {approval.run && (
                              <>
                                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                                  {approval.run.workbook_name && (
                                    <span className="inline-flex items-center gap-1 font-medium text-slate-600">
                                      <FileSpreadsheet className="h-3.5 w-3.5 text-[#2F567E]" />
                                      {approval.run.workbook_name} /{" "}
                                      {approval.run.sheet_name}
                                      {rowLabel(approval.run)
                                        ? ` · ${rowLabel(approval.run)}`
                                        : ""}
                                    </span>
                                  )}
                                  {approval.run.triggered_by_name && (
                                    <span className="inline-flex items-center gap-1">
                                      <UserRound className="h-3.5 w-3.5 text-slate-400" />
                                      提交人：{approval.run.triggered_by_name}
                                    </span>
                                  )}
                                  <span
                                    className="inline-flex items-center gap-1 text-slate-400"
                                    title={formatTime(
                                      approval.activated_at ||
                                        approval.created_at,
                                    )}
                                  >
                                    <Clock3 className="h-3.5 w-3.5" />
                                    {formatRelativeTime(
                                      approval.activated_at ||
                                        approval.created_at,
                                    )}
                                  </span>
                                  {sheetHref && (
                                    <Link
                                      href={sheetHref}
                                      className="inline-flex items-center gap-1 font-medium text-[#2F567E] hover:underline"
                                    >
                                      打开工作表
                                      <ExternalLink className="h-3 w-3" />
                                    </Link>
                                  )}
                                </div>
                                <ApprovalContent run={approval.run} compact />
                              </>
                            )}
                          </div>

                          {/* Crisp Action Cluster */}
                          <div className="flex flex-wrap items-center gap-2 lg:flex-col lg:items-stretch lg:min-w-[148px]">
                            {!readOnlyImpersonation && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleQuickApprove(approval)}
                                className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#264768] disabled:opacity-50 md:h-9 lg:flex-none"
                              >
                                {busy ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <ThumbsUp className="h-3.5 w-3.5" />
                                )}
                                一键通过
                              </button>
                            )}
                            <div className="flex flex-1 gap-1.5 lg:flex-none">
                              {!readOnlyImpersonation && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => {
                                      setDecisionTarget({
                                        request: approval,
                                        decision: "approve",
                                      });
                                      setComment("");
                                    }}
                                    className="inline-flex h-10 flex-1 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50/60 px-2.5 text-xs font-medium text-emerald-700 transition hover:bg-emerald-50 md:h-8"
                                    title="附审批意见通过"
                                  >
                                    写意见
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => {
                                      setDecisionTarget({
                                        request: approval,
                                        decision: "reject",
                                      });
                                      setComment("");
                                    }}
                                    className="inline-flex h-10 flex-1 items-center justify-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 text-xs font-medium text-rose-600 transition hover:bg-rose-50 md:h-8"
                                  >
                                    <ThumbsDown className="h-3.5 w-3.5" />
                                    拒绝
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  void openRunDetail(approval.run_id)
                                }
                                className="ui-tooltip inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-50 md:h-8 md:w-8"
                                title="查看审批链路与日志"
                                aria-label="查看详情"
                              >
                                <ScrollText className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )
            ) : tab === "erpTasks" || tab === "notifications" ? (
              <NotificationList
                notifications={visibleNotifications}
                erpMode={tab === "erpTasks"}
                onOpen={markRead}
              />
            ) : runs.length === 0 ? (
              <EmptyState
                icon={ScrollText}
                title="暂无运行记录"
                description="由你触发、负责或参与审批的自动化流程将记录在这里。"
              />
            ) : (
              <div className={LIST_CLASS}>
                {visibleRuns.map((run) => {
                  const sheetHref = sheetHrefForRun(run);
                  return (
                    <div
                      key={run.id}
                      onClick={() => void openRunDetail(run.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          void openRunDetail(run.id);
                        }
                      }}
                      className={`group relative flex w-full cursor-pointer items-start gap-3.5 px-4 py-3.5 text-left transition hover:bg-slate-50/80 md:items-center md:px-5 ${CARD_CLASS}`}
                    >
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600 transition group-hover:bg-[#2F567E]/10 group-hover:text-[#2F567E]">
                        <Workflow className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 pr-20 sm:pr-0">
                          <h2 className="truncate text-sm font-semibold text-slate-900">
                            {run.rule_name}
                          </h2>
                          <span className="font-mono text-[11px] text-slate-400">
                            #{run.id}
                          </span>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                          {run.workbook_name && (
                            <span className="inline-flex items-center gap-1">
                              <FileSpreadsheet className="h-3.5 w-3.5 text-slate-400" />
                              {run.workbook_name} / {run.sheet_name}
                              {rowLabel(run) ? ` · ${rowLabel(run)}` : ""}
                            </span>
                          )}
                          {run.triggered_by_name && (
                            <span className="inline-flex items-center gap-1">
                              <UserRound className="h-3.5 w-3.5 text-slate-400" />
                              {run.triggered_by_name}
                            </span>
                          )}
                          <span
                            className="inline-flex items-center gap-1 text-slate-400"
                            title={formatTime(run.created_at)}
                          >
                            <Clock3 className="h-3.5 w-3.5" />
                            {formatRelativeTime(run.created_at)}
                          </span>
                        </div>
                        {run.error_message && (
                          <p className="mt-1.5 rounded-md bg-rose-50 px-2 py-1 text-xs text-rose-600">
                            {run.error_message}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {sheetHref && (
                          <Link
                            href={sheetHref}
                            onClick={(e) => e.stopPropagation()}
                            className="hidden h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-600 hover:border-[#2F567E]/40 hover:text-[#2F567E] sm:inline-flex"
                          >
                            工作表
                            <ExternalLink className="h-3 w-3" />
                          </Link>
                        )}
                        <span
                          className={`absolute right-3 top-3.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold sm:static ${statusStyles[run.status] || statusStyles.cancelled}`}
                        >
                          {statusLabels[run.status] || run.status}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Pagination Footer */}
            {!loading && total > 0 && (
              <footer className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 text-xs text-slate-500 md:mt-0 md:rounded-none md:border-0 md:border-t md:border-slate-100 md:bg-slate-50/60 md:px-5 md:py-3">
                <span>
                  第 <strong className="text-slate-700">{page}</strong> /{" "}
                  {totalPages} 页 · 共{" "}
                  <strong className="text-slate-700">{total}</strong> 条
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setPage((value) => Math.max(1, value - 1))}
                    disabled={page <= 1}
                    className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-40 md:h-8"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    上一页
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setPage((value) => Math.min(totalPages, value + 1))
                    }
                    disabled={page >= totalPages}
                    className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-40 md:h-8"
                  >
                    下一页
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </footer>
            )}
          </section>
        </div>

        {/* ERP Workflow Approval Decision Modal */}
        {erpDecisionTarget && (
          <div
            data-movable-dialog
            className="fixed inset-0 z-[100] flex items-end justify-center bg-slate-950/35 p-0 sm:items-center sm:p-4"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !submitting)
                closeDecision();
            }}
          >
            <div
              ref={decisionDialogRef}
              className="max-h-[92dvh] w-full overflow-y-auto overscroll-contain rounded-t-2xl bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-w-lg sm:rounded-xl sm:p-5"
            >
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    {erpDecisionTarget.decision === "approve"
                      ? "填写意见并通过 ERP 单据审批"
                      : "驳回 ERP 单据审批"}
                  </h3>
                  <p className="mt-1 text-xs text-slate-500">
                    {erpDecisionTarget.task.doc_no
                      ? `${erpDecisionTarget.task.doc_no} · `
                      : ""}
                    {erpDecisionTarget.task.doc_title || erpDecisionTarget.task.definition_name}
                    {" · "}
                    {erpDecisionTarget.task.step_name}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeDecision}
                  disabled={submitting}
                  className="-mr-1 -mt-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 sm:h-8 sm:w-8"
                  title="关闭"
                  aria-label="关闭"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <label className="mt-4 block">
                <span className="mb-1.5 flex items-center justify-between gap-2 text-xs font-medium text-slate-600">
                  <span>
                    {erpDecisionTarget.decision === "reject" ? (
                      <>
                        驳回原因<span className="ml-0.5 text-rose-500" aria-hidden="true">*</span>
                      </>
                    ) : (
                      "审批意见（选填）"
                    )}
                  </span>
                </span>
                <textarea
                  value={comment}
                  onChange={(event) => {
                    const next = event.target.value;
                    setComment(next);
                    if (decisionCommentError && !isBlank(next)) setDecisionCommentError("");
                  }}
                  maxLength={1000}
                  rows={3}
                  placeholder={
                    erpDecisionTarget.decision === "reject"
                      ? "请说明驳回原因（必填）"
                      : "说明通过意见（选填）"
                  }
                  {...requiredFieldDataAttrs(
                    Boolean(decisionCommentError),
                    erpDecisionTarget.decision === "reject" && isBlank(comment),
                  )}
                  className={`w-full resize-y rounded-lg border px-3 py-2 text-sm outline-none transition ${requiredFieldClass({
                    error: Boolean(decisionCommentError),
                    missing: erpDecisionTarget.decision === "reject" && isBlank(comment),
                    normalClass: "border-slate-200 bg-white focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/10",
                  })}`}
                />
                {decisionCommentError && (
                  <span role="alert" className="mt-1 block text-xs font-medium text-rose-600">
                    {decisionCommentError}
                  </span>
                )}
              </label>
              <div className="mt-4 flex gap-2 sm:justify-end">
                <button
                  type="button"
                  onClick={closeDecision}
                  disabled={submitting}
                  className="h-10 flex-1 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-600 hover:bg-slate-50 sm:h-9 sm:flex-none"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void submitErpDecision()}
                  disabled={submitting}
                  className={`inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold text-white disabled:opacity-50 sm:h-9 sm:flex-none ${
                    erpDecisionTarget.decision === "approve"
                      ? "bg-[#2F567E] hover:bg-[#264768]"
                      : "bg-rose-600 hover:bg-rose-700"
                  }`}
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  确认{erpDecisionTarget.decision === "approve" ? "通过" : "驳回"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Approval Decision Modal */}
        {decisionTarget && (
          <div
            data-movable-dialog
            className="fixed inset-0 z-[100] flex items-end justify-center bg-slate-950/35 p-0 sm:items-center sm:p-4"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !submitting)
                closeDecision();
            }}
          >
            <div
              ref={decisionDialogRef}
              className="max-h-[92dvh] w-full overflow-y-auto overscroll-contain rounded-t-2xl bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-w-lg sm:rounded-xl sm:p-5"
            >
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    {decisionTarget.decision === "approve"
                      ? "填写意见并通过审批"
                      : "拒绝审批"}
                  </h3>
                  <p className="mt-1 text-xs text-slate-500">
                    {decisionTarget.request.rule_name} ·{" "}
                    {decisionTarget.request.name}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeDecision}
                  disabled={submitting}
                  className="ui-tooltip -mr-1 -mt-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 sm:h-8 sm:w-8"
                  title="关闭"
                  aria-label="关闭"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {decisionTarget.request.run && (
                <ApprovalContent run={decisionTarget.request.run} />
              )}
              <label className="mt-4 block">
                <span className="mb-1.5 flex items-center justify-between gap-2 text-xs font-medium text-slate-600">
                  <span>
                    {decisionTarget.decision === "reject" ? (
                      <>
                        拒绝原因<span className="ml-0.5 text-rose-500" aria-hidden="true">*</span>
                      </>
                    ) : (
                      "审批意见（选填）"
                    )}
                  </span>
                  {decisionTarget.decision === "reject" && isBlank(comment) && !decisionCommentError && (
                    <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-500">待填</span>
                  )}
                </span>
                <textarea
                  value={comment}
                  onChange={(event) => {
                    const next = event.target.value;
                    setComment(next);
                    if (decisionCommentError && !isBlank(next)) setDecisionCommentError("");
                  }}
                  maxLength={1000}
                  rows={3}
                  placeholder={decisionTarget.decision === "reject" ? "请说明拒绝原因（必填）" : "说明通过原因（选填）"}
                  {...requiredFieldDataAttrs(
                    Boolean(decisionCommentError),
                    decisionTarget.decision === "reject" && isBlank(comment),
                  )}
                  className={`w-full resize-y rounded-lg border px-3 py-2 text-sm outline-none transition ${requiredFieldClass({
                    error: Boolean(decisionCommentError),
                    missing: decisionTarget.decision === "reject" && isBlank(comment),
                    normalClass: "border-slate-200 bg-white focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/10",
                  })}`}
                />
                {decisionCommentError && (
                  <span role="alert" className="mt-1 block text-xs font-medium text-rose-600">
                    {decisionCommentError}
                  </span>
                )}
              </label>
              <div className="mt-4 flex gap-2 sm:justify-end">
                <button
                  type="button"
                  onClick={closeDecision}
                  disabled={submitting}
                  className="h-10 flex-1 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-600 hover:bg-slate-50 sm:h-9 sm:flex-none"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void submitDecision()}
                  disabled={submitting}
                  className={`inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold text-white disabled:opacity-50 sm:h-9 sm:flex-none ${decisionTarget.decision === "approve" ? "bg-[#2F567E] hover:bg-[#264768]" : "bg-rose-600 hover:bg-rose-700"}`}
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  确认{decisionTarget.decision === "approve" ? "通过" : "拒绝"}
                </button>
              </div>
            </div>
          </div>
        )}

        {(detail || detailLoading) && (
          <RunDetailDialog
            detail={detail}
            loading={detailLoading}
            onClose={() => setDetail(null)}
          />
        )}

        {/* Mobile Floating Action Button */}
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="fixed bottom-[calc(var(--mobile-tabbar-offset)+16px)] right-4 z-40 inline-flex h-13 w-13 items-center justify-center rounded-full bg-[#2F567E] text-white shadow-lg shadow-[#2F567E]/30 transition active:scale-95 md:hidden"
          aria-label="新建"
        >
          <Plus className="h-6 w-6" />
        </button>

        {createOpen && (
          <div
            data-movable-dialog
            className="fixed inset-0 z-[100] flex items-end justify-center bg-slate-950/40 sm:items-center sm:p-4"
            onClick={() => setCreateOpen(false)}
          >
            <div
              className="w-full rounded-t-2xl bg-white px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 shadow-2xl sm:max-w-md sm:rounded-xl sm:pb-3"
              onClick={(event) => event.stopPropagation()}
              role="dialog"
              aria-label="新建"
            >
              <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-slate-200 sm:hidden" />
              <div className="px-2 pb-2 pt-1">
                <h3 className="text-base font-semibold text-slate-900">
                  快捷发起
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  任务由业务流程产生，选择一个入口开始
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCreateOpen(false);
                  window.dispatchEvent(new Event("yaerp:ai-compose"));
                }}
                className="flex min-h-14 w-full items-center gap-3 rounded-xl px-2 py-2 text-left active:bg-slate-100"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#2F567E] text-white">
                  <Sparkles className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-slate-900">
                    让 AI 助手安排任务
                  </span>
                  <span className="block truncate text-xs text-slate-500">
                    用一句话描述要做的事，由助手创建并跟进
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
              </button>
              <Link
                href="/trade"
                className="flex min-h-14 w-full items-center gap-3 rounded-xl px-2 py-2 active:bg-slate-100"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                  <BriefcaseBusiness className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-slate-900">
                    新建外贸业务单
                  </span>
                  <span className="block truncate text-xs text-slate-500">
                    进入流程后自动生成各岗位的 ERP 任务
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
              </Link>
              <Link
                href="/channels"
                className="flex min-h-14 w-full items-center gap-3 rounded-xl px-2 py-2 active:bg-slate-100"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-700">
                  <MessageSquare className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-slate-900">
                    在频道里分派给同事
                  </span>
                  <span className="block truncate text-xs text-slate-500">
                    发消息、表格或图片并 @ 负责人
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
              </Link>
              {canManageAutomation && (
                <Link
                  href="/admin/automation"
                  className="flex min-h-14 w-full items-center gap-3 rounded-xl px-2 py-2 active:bg-slate-100"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
                    <Workflow className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-slate-900">
                      新建审批 / 自动化流程
                    </span>
                    <span className="block truncate text-xs text-slate-500">
                      配置表格触发的审批任务和通知
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
                </Link>
              )}
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="mt-2 h-11 w-full rounded-xl bg-slate-100 text-sm font-medium text-slate-600"
              >
                取消
              </button>
            </div>
          </div>
        )}

        {/* Mobile Filter Drawer */}
        {filterOpen && (
          <div
            data-movable-dialog
            className="fixed inset-0 z-[100] flex items-end justify-center bg-slate-950/40 sm:items-center sm:p-4"
            onClick={() => setFilterOpen(false)}
          >
            <div
              className="flex max-h-[88dvh] w-full flex-col rounded-t-2xl bg-white shadow-2xl sm:max-w-md sm:rounded-xl"
              onClick={(event) => event.stopPropagation()}
              role="dialog"
              aria-label="筛选任务"
            >
              <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-slate-200 sm:hidden" />
              <div className="flex shrink-0 items-center justify-between px-4 pb-2 pt-3">
                <h3 className="text-base font-semibold text-slate-900">筛选</h3>
                <button
                  type="button"
                  onClick={resetFilters}
                  disabled={activeFilterCount === 0}
                  className="h-9 rounded-lg px-3 text-sm font-medium text-[#2F567E] disabled:text-slate-300"
                >
                  重置
                </button>
              </div>
              <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 pb-3">
                <label className="flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 text-slate-500 focus-within:border-[#2F567E] focus-within:bg-white">
                  <Search className="h-4 w-4 shrink-0" />
                  <input
                    value={keyword}
                    onChange={(event) => setKeyword(event.target.value)}
                    placeholder="搜索标题、流程、工作簿或人员"
                    className="min-w-0 flex-1 bg-transparent text-sm text-slate-800 outline-none placeholder:text-slate-400"
                  />
                  {keyword && (
                    <button
                      type="button"
                      onClick={() => setKeyword("")}
                      className="-mr-2 inline-flex h-9 w-9 items-center justify-center"
                      aria-label="清除关键词"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </label>

                <section>
                  <h4 className="mb-2 text-xs font-semibold text-slate-500">
                    任务分类
                  </h4>
                  <div className="grid grid-cols-2 gap-2">
                    {tabs.map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => switchTab(item.id)}
                          className={`flex h-11 items-center gap-2 rounded-xl border px-3 text-left text-xs font-medium ${tab === item.id ? "border-[#2F567E] bg-[#2F567E] text-white" : "border-slate-200 text-slate-700"}`}
                        >
                          <Icon className="h-4 w-4 shrink-0" />
                          <span className="min-w-0 flex-1 truncate">
                            {item.label}
                          </span>
                          {item.count > 0 && (
                            <span
                              className={`rounded-full px-1.5 text-[10px] ${tab === item.id ? "bg-white/20 text-white" : "bg-rose-500 text-white"}`}
                            >
                              {item.count > 99 ? "99+" : item.count}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </section>

                {(tab === "erpTasks" || tab === "notifications") && (
                  <section>
                    <h4 className="mb-2 text-xs font-semibold text-slate-500">
                      阅读状态
                    </h4>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          ["all", "全部"],
                          ["unread", "未读"],
                          ["read", "已读"],
                        ] as Array<[ReadFilter, string]>
                      ).map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          onClick={() => setReadFilter(value)}
                          className={`h-10 rounded-xl border text-xs font-medium ${readFilter === value ? "border-[#2F567E] bg-[#2F567E]/10 text-[#2F567E]" : "border-slate-200 text-slate-600"}`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </section>
                )}

                {tab === "runs" && (
                  <section>
                    <h4 className="mb-2 text-xs font-semibold text-slate-500">
                      运行状态
                    </h4>
                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => setRunStatusFilter("")}
                        className={`h-10 rounded-xl border text-xs font-medium ${runStatusFilter === "" ? "border-[#2F567E] bg-[#2F567E]/10 text-[#2F567E]" : "border-slate-200 text-slate-600"}`}
                      >
                        全部
                      </button>
                      {RUN_STATUS_FILTERS.map((status) => (
                        <button
                          key={status}
                          type="button"
                          onClick={() => setRunStatusFilter(status)}
                          className={`h-10 rounded-xl border text-xs font-medium ${runStatusFilter === status ? "border-[#2F567E] bg-[#2F567E]/10 text-[#2F567E]" : "border-slate-200 text-slate-600"}`}
                        >
                          {statusLabels[status]}
                        </button>
                      ))}
                    </div>
                  </section>
                )}
              </div>
              <div className="shrink-0 border-t border-slate-100 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
                <button
                  type="button"
                  onClick={() => setFilterOpen(false)}
                  className="h-11 w-full rounded-xl bg-[#2F567E] text-sm font-semibold text-white"
                >
                  查看结果 ({currentVisibleCount})
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </AuthGuard>
  );
}

function NotificationList({
  notifications,
  erpMode,
  onOpen,
}: {
  notifications: UserNotification[];
  erpMode: boolean;
  onOpen: (notification: UserNotification, openLink?: boolean) => Promise<void>;
}) {
  if (notifications.length === 0) {
    return erpMode ? (
      <EmptyState
        icon={BriefcaseBusiness}
        title="暂无 ERP 流程任务"
        description="外贸订单流转到你的岗位时，会在这里实时提醒并支持一键直达。"
      />
    ) : (
      <EmptyState
        icon={Bell}
        title="暂无系统通知"
        description="自动化规则提醒和审批结果通知会显示在这里。"
      />
    );
  }
  return (
    <div className={LIST_CLASS}>
      {notifications.map((notification) => {
        const erp = isERPNotification(notification);
        const erpMeta = erp ? parseERPTaskMeta(notification) : null;
        const isRollback = Boolean(erpMeta?.isRollback);
        const isRework = Boolean(erpMeta?.isRework);
        const Icon = isRollback
          ? RotateCcw
          : erp
            ? BriefcaseBusiness
            : Bell;
        const unread = !notification.read_at;
        const hasActionTarget = Boolean(
          notification.link_url ||
            (notification.entity_type === "automation_run" &&
              notification.entity_id),
        );
        const hasStructuredERP = Boolean(
          erpMeta &&
            (erpMeta.actorName ||
              erpMeta.targetMemberNames.length > 0 ||
              erpMeta.fromStageLabel ||
              erpMeta.stageLabel ||
              erpMeta.changeDetail ||
              erpMeta.customerName ||
              erpMeta.skuPreview),
        );
        const targetMembersLabel =
          erpMeta && erpMeta.targetMemberNames.length > 0
            ? `${erpMeta.targetMemberNames.map((n) => formatUserDisplayName(n) || n).join("、")}${erpMeta.positionName ? `（${erpMeta.positionName}）` : ""}`
            : erpMeta?.positionName || "";
        const actorLabel = erpMeta?.actorName
          ? `${formatUserDisplayName(erpMeta.actorName)}${erpMeta.actorPosition ? `（${erpMeta.actorPosition}）` : ""}`
          : "";
        return (
          <div
            key={notification.id}
            className={`group flex flex-col gap-3 px-4 py-3.5 transition sm:flex-row sm:items-start md:px-5 ${CARD_CLASS} ${
              unread
                ? isRework
                  ? "border-l-[3px] border-l-rose-500 bg-rose-50/35 hover:bg-rose-50/55"
                  : isRollback
                    ? "border-l-[3px] border-l-amber-500 bg-amber-50/35 hover:bg-amber-50/55"
                    : erp
                      ? "border-l-[3px] border-l-emerald-500 bg-emerald-50/35 hover:bg-emerald-50/55"
                      : "border-l-[3px] border-l-[#2F567E] bg-[#2F567E]/[0.03] hover:bg-[#2F567E]/[0.06]"
                : isRollback
                  ? "border-l-[3px] border-l-amber-300/80 hover:bg-slate-50/80"
                  : "hover:bg-slate-50/80"
            }`}
          >
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <span
                className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                  isRework
                    ? "bg-rose-50 text-rose-600 ring-1 ring-rose-200/80"
                    : isRollback
                      ? "bg-amber-50 text-amber-700 ring-1 ring-amber-200/80"
                      : erp
                        ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/70"
                        : "bg-sky-50 text-[#2F567E] ring-1 ring-sky-200/70"
                }`}
              >
                <Icon className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2
                    className={`text-sm ${unread ? "font-semibold text-slate-900" : "font-medium text-slate-700"}`}
                  >
                    {notification.title}
                  </h2>
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                      isRework
                        ? "bg-rose-100 text-rose-700"
                        : isRollback
                          ? "bg-amber-100 text-amber-800"
                          : erp
                            ? "bg-emerald-100/80 text-emerald-700"
                            : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {isRework
                      ? "采购异常退回"
                      : isRollback
                        ? "退回修改"
                        : erp
                          ? "ERP 流程"
                          : notification.notification_type === "approval"
                            ? "审批动态"
                            : "系统通知"}
                  </span>
                  {erpMeta && erpMeta.fromStageLabel && erpMeta.stageLabel && (
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${
                        isRollback
                          ? "border-amber-200 bg-amber-50 text-amber-800"
                          : "border-slate-200 bg-slate-50 text-slate-600"
                      }`}
                    >
                      {erpMeta.fromStageLabel}
                      <ArrowRight className="h-2.5 w-2.5" />
                      {erpMeta.stageLabel}
                    </span>
                  )}
                  {unread && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-600">
                      <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                      未读
                    </span>
                  )}
                </div>

                {hasStructuredERP && erpMeta ? (
                  <>
                    {/* Member & order context pills */}
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                      {targetMembersLabel && (
                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium ${
                            isRollback
                              ? "border-amber-200/90 bg-amber-50 text-amber-900"
                              : "border-emerald-200/80 bg-emerald-50/70 text-emerald-900"
                          }`}
                        >
                          <UserRound className="h-3 w-3 shrink-0" />
                          <span className="opacity-75">
                            {isRollback ? "需回退处理成员：" : "待处理成员："}
                          </span>
                          <span className="font-semibold">{targetMembersLabel}</span>
                        </span>
                      )}
                      {actorLabel && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-slate-200/80 bg-slate-50 px-2 py-0.5 text-slate-700">
                          <UserRound className="h-3 w-3 shrink-0 text-slate-400" />
                          <span className="text-slate-500">
                            {isRollback ? "发起退回：" : "操作成员："}
                          </span>
                          <span className="font-medium text-slate-800">{actorLabel}</span>
                        </span>
                      )}
                      {erpMeta.customerName && (
                        <span className="inline-flex items-center rounded-md border border-slate-200/70 bg-white px-2 py-0.5 text-slate-600">
                          客户：{erpMeta.customerName}
                        </span>
                      )}
                      {erpMeta.skuPreview && (
                        <span className="inline-flex items-center rounded-md border border-slate-200/70 bg-white px-2 py-0.5 text-slate-600">
                          型号：{erpMeta.skuPreview}
                        </span>
                      )}
                    </div>

                    {/* Modification / rollback reason box */}
                    {erpMeta.changeDetail ? (
                      <div
                        className={`mt-2.5 rounded-lg border px-3 py-2 text-xs leading-5 ${
                          isRework
                            ? "border-rose-200/80 bg-rose-50/60 text-rose-900"
                            : isRollback
                              ? "border-amber-200/80 bg-amber-50/60 text-amber-950"
                              : "border-slate-200/80 bg-slate-50/80 text-slate-700"
                        }`}
                      >
                        <div
                          className={`mb-0.5 text-[11px] font-semibold ${
                            isRework
                              ? "text-rose-700"
                              : isRollback
                                ? "text-amber-800"
                                : "text-slate-500"
                          }`}
                        >
                          {isRework
                            ? "异常原因 / 需修改内容"
                            : isRollback
                              ? "需要修改的内容 / 退回说明"
                              : "交接说明"}
                        </div>
                        <p className="whitespace-pre-wrap break-words">
                          {erpMeta.changeDetail}
                        </p>
                      </div>
                    ) : isRollback ? (
                      <div className="mt-2.5 rounded-lg border border-dashed border-amber-200/90 bg-amber-50/40 px-3 py-1.5 text-xs text-amber-800/80">
                        退回修改内容：发起人未填写具体修改说明，请点击「前往处理」核对本单资料。
                      </div>
                    ) : (
                      notification.content && (
                        <p className="mt-1.5 break-words text-xs leading-5 text-slate-600">
                          {notification.content}
                        </p>
                      )
                    )}
                  </>
                ) : (
                  notification.content && (
                    <p className="mt-1 break-words text-xs leading-5 text-slate-600">
                      {notification.content}
                    </p>
                  )
                )}
                <p
                  className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-slate-400"
                  title={formatTime(notification.created_at)}
                >
                  <Clock3 className="h-3 w-3" />
                  {formatRelativeTime(notification.created_at)} ·{" "}
                  {formatTime(notification.created_at)}
                </p>
              </div>
            </div>

            {(unread || hasActionTarget) && (
              <div className="flex shrink-0 items-center justify-end gap-2 border-t border-slate-100 pt-2.5 sm:self-center sm:border-0 sm:pt-0">
                {unread && (
                  <button
                    type="button"
                    onClick={() => void onOpen(notification, false)}
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-600 transition hover:bg-slate-50 sm:h-8 sm:flex-none sm:px-2.5"
                  >
                    <Check className="h-3.5 w-3.5" />
                    标为已读
                  </button>
                )}
                {hasActionTarget && (
                  <button
                    type="button"
                    onClick={() => void onOpen(notification, true)}
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-lg bg-[#2F567E] px-3 text-xs font-medium text-white shadow-2xs transition hover:bg-[#264768] sm:h-8 sm:flex-none"
                  >
                    前往处理
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function EmptyState({
  icon: Icon,
  title,
  description,
}: {
  icon: typeof Bell;
  title: string;
  description: string;
}) {
  return (
    <div
      className={`flex h-64 flex-col items-center justify-center px-6 text-center ${CARD_CLASS}`}
    >
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 text-slate-400">
        <Icon className="h-5 w-5" />
      </div>
      <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
      <p className="mt-1 max-w-sm text-xs text-slate-400">{description}</p>
    </div>
  );
}

function RunDetailDialog({
  detail,
  loading,
  onClose,
}: {
  detail: AutomationRunDetail | null;
  loading: boolean;
  onClose: () => void;
}) {
  const sheetHref = sheetHrefForRun(detail?.run);
  return (
    <div
      data-movable-dialog
      className="fixed inset-0 z-[110] flex items-end justify-center bg-slate-950/35 p-0 sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
    >
      <div className="h-[100dvh] w-full overflow-y-auto overscroll-contain bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:h-auto sm:max-h-[90vh] sm:max-w-2xl sm:rounded-xl sm:pb-0">
        {loading && !detail ? (
          <div className="flex h-full min-h-56 items-center justify-center text-sm text-slate-400">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            加载详情...
          </div>
        ) : (
          detail && (
            <>
              <header className="sticky top-0 z-10 flex items-center gap-2 border-b border-slate-200 bg-white px-3 pb-3 pt-[max(0.75rem,var(--safe-top))] sm:items-start sm:justify-between sm:px-5 sm:py-4">
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-600 active:bg-slate-100 sm:hidden"
                  aria-label="返回"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <div className="min-w-0 flex-1">
                  <h3 className="truncate text-base font-semibold text-slate-900 sm:whitespace-normal">
                    {detail.run.rule_name}
                  </h3>
                  <p className="mt-0.5 truncate text-xs text-slate-400 sm:mt-1">
                    运行 #{detail.run.id} · {formatTime(detail.run.created_at)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  className="ui-tooltip hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 sm:inline-flex"
                  title="关闭"
                >
                  <X className="h-4 w-4" />
                </button>
              </header>
              <div className="space-y-5 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-md border px-2 py-0.5 text-xs font-semibold ${statusStyles[detail.run.status] || statusStyles.cancelled}`}
                    >
                      {statusLabels[detail.run.status] || detail.run.status}
                    </span>
                    {detail.run.workbook_name && (
                      <span className="text-xs font-medium text-slate-600">
                        {detail.run.workbook_name} / {detail.run.sheet_name}
                        {rowLabel(detail.run)
                          ? ` · ${rowLabel(detail.run)}`
                          : ""}
                      </span>
                    )}
                  </div>
                  {sheetHref && (
                    <Link
                      href={sheetHref}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-[#2F567E] hover:bg-slate-50"
                    >
                      打开工作表
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  )}
                </div>
                {detail.run.error_message && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                    {detail.run.error_message}
                  </div>
                )}
                <ApprovalContent run={detail.run} />
                {detail.approvals.length > 0 && (
                  <section>
                    <h4 className="mb-2 text-xs font-semibold tracking-wide text-slate-500">
                      审批链路
                    </h4>
                    <div className="space-y-2">
                      {detail.approvals.map((approval) => (
                        <div
                          key={approval.id}
                          className="rounded-lg border border-slate-200/80 p-3"
                        >
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-xs font-semibold text-slate-800">
                              {approval.step_index + 1}. {approval.name}
                            </span>
                            <span
                              className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${statusStyles[approval.status] || statusStyles.cancelled}`}
                            >
                              {statusLabels[approval.status] || approval.status}
                            </span>
                          </div>
                          <div className="mt-2 space-y-1">
                            {approval.assignees.map((assignee) => (
                              <div
                                key={assignee.user_id}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-slate-50 px-2.5 py-1.5 text-xs"
                              >
                                <span className="font-medium text-slate-700">
                                  {formatUserDisplayName(assignee.username)}
                                </span>
                                <span className="text-slate-500">
                                  {statusLabels[assignee.status] ||
                                    assignee.status}
                                  {assignee.comment
                                    ? ` · ${assignee.comment}`
                                    : ""}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
                <section>
                  <h4 className="mb-2 text-xs font-semibold tracking-wide text-slate-500">
                    执行日志
                  </h4>
                  <div className="space-y-1.5">
                    {detail.logs.map((log) => (
                      <div
                        key={log.id}
                        className="flex gap-2.5 rounded-lg bg-slate-50 px-3 py-2"
                      >
                        <CheckCircle2
                          className={`mt-0.5 h-4 w-4 shrink-0 ${log.level === "error" ? "text-rose-500" : log.level === "warning" ? "text-amber-500" : "text-emerald-500"}`}
                        />
                        <div className="min-w-0">
                          <div className="break-words text-xs text-slate-700">
                            {log.message || log.event}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-400">
                            {formatTime(log.created_at)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            </>
          )
        )}
      </div>
    </div>
  );
}

export default function TaskCenterPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[calc(100dvh-var(--mobile-tabbar-offset)-var(--mobile-impersonation-offset))] items-center justify-center bg-[#F8F9FB] text-sm text-slate-400 md:min-h-[calc(100dvh-var(--app-topbar-height))]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          正在加载任务中心...
        </div>
      }
    >
      <TaskCenterContent />
    </Suspense>
  );
}
