"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock, KeyRound, Loader2, RefreshCw, Search, Trash2 } from "lucide-react";
import api from "@/lib/api";
import {
  focusFirstInvalidAfterRender,
  isBlank,
  requiredFieldClass,
  requiredFieldDataAttrs,
} from "@/lib/formValidation";
import { formatUserDisplayName } from "@/lib/formatUserName";
import type { TradeOrdoroAccount, User } from "@/types";
import type { TradeOrdoroAutoSyncOverview, TradeOrdoroAutoSyncOverviewAccount } from "@/types/ordoroSync";
import { OrdoroAutoSyncPanel } from "./OrdoroAutoSyncPanel";
import { ORDORO_AUTO_SYNC_UPDATED_EVENT, formatIntervalLabel } from "./OrdoroAutoSyncHelpers";

const inputClass =
  "h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-sky-300 focus:ring-2 focus:ring-sky-100";

function formatTime(value?: string) {
  if (!value) return "";
  return new Date(value).toLocaleString("zh-CN", { hour12: false });
}

// OrdoroKeyForm saves one employee's Ordoro API key pair. Blank fields keep
// the stored values, so an admin can switch an account on or off without
// knowing the key.
export function OrdoroKeyForm({
  userId,
  configured,
  adminMode,
  enabled: initialEnabled = true,
  onSaved,
}: {
  userId: number;
  configured: boolean;
  adminMode: boolean;
  enabled?: boolean;
  onSaved: (account: TradeOrdoroAccount) => void | Promise<void>;
}) {
  const [apiKey, setApiKey] = useState("");
  const [apiSecret, setApiSecret] = useState("");
  const [enabled, setEnabled] = useState(initialEnabled);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const cleanOrdoroInput = (raw: string) => {
    const trimmed = raw.trim();
    // Ordoro's API Keys UI renders a "Copy" button inline; strip accidental trailing "Copy".
    return trimmed.length > 24 && trimmed.endsWith("Copy")
      ? trimmed.slice(0, -4).trim()
      : trimmed;
  };

  const [submitted, setSubmitted] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);
  const keyMissing = !configured && isBlank(apiKey);
  const secretMissing = (!configured && isBlank(apiSecret)) || (!isBlank(apiKey) && isBlank(apiSecret));

  const save = async () => {
    setSubmitted(true);
    const cleanedKey = cleanOrdoroInput(apiKey);
    const cleanedSecret = cleanOrdoroInput(apiSecret);
    if (!configured && (!cleanedKey || !cleanedSecret)) {
      setError("请填写 API Key 和密钥");
      focusFirstInvalidAfterRender(() => formRef.current);
      return;
    }
    if (cleanedKey && !cleanedSecret) {
      setError("更换 API Key 时请同时填写密钥");
      focusFirstInvalidAfterRender(() => formRef.current);
      return;
    }
    setSaving(true);
    setError("");
    try {
      const response = await api.put<TradeOrdoroAccount>(`/trade/ordoro/accounts/${userId}`, {
        api_key: cleanedKey,
        api_secret: cleanedSecret,
        enabled: adminMode ? enabled : true,
      });
      if (response.code !== 0 || !response.data) throw new Error(response.message || "保存失败");
      setApiKey("");
      setApiSecret("");
      await onSaved(response.data);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div ref={formRef} className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block text-xs font-medium text-slate-500">
          API Key（客户端 ID）{!configured && <span className="text-rose-500"> *</span>}
          <input
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            placeholder={configured ? "留空保持不变" : "Ordoro → Settings → API Keys"}
            autoComplete="off"
            {...requiredFieldDataAttrs(submitted && keyMissing, keyMissing)}
            className={`mt-1 ${inputClass} ${requiredFieldClass({ missing: keyMissing, error: submitted && keyMissing })}`}
          />
          {submitted && keyMissing && (
            <span className="mt-1 block text-[11px] font-normal text-rose-600">请填写 API Key</span>
          )}
        </label>
        <label className="block text-xs font-medium text-slate-500">
          密钥（客户端密钥）{(!configured || !isBlank(apiKey)) && <span className="text-rose-500"> *</span>}
          <input
            value={apiSecret}
            onChange={(event) => setApiSecret(event.target.value)}
            placeholder={configured ? "留空保持不变" : ""}
            type="password"
            autoComplete="new-password"
            {...requiredFieldDataAttrs(submitted && secretMissing, secretMissing)}
            className={`mt-1 ${inputClass} ${requiredFieldClass({ missing: secretMissing, error: submitted && secretMissing })}`}
          />
          {submitted && secretMissing && (
            <span className="mt-1 block text-[11px] font-normal text-rose-600">请填写 API 密钥</span>
          )}
        </label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {adminMode ? (
          <label className="inline-flex items-center gap-2 text-sm">
            <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
            允许该员工使用 Ordoro 导入和打印面单
          </label>
        ) : (
          <span className="text-xs text-slate-400">保存前会用密钥连接 Ordoro 验证</span>
        )}
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving}
          className="inline-flex h-9 items-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-40"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
          验证并保存
        </button>
      </div>
      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div>}
    </div>
  );
}

// OrdoroAccountsPanel lets an admin open Ordoro for chosen employees, each
// with their own Ordoro API key pair, and configure scheduled auto-sync.
export function OrdoroAccountsPanel({
  users,
  readOnly = false,
  onSynced,
}: {
  users: User[];
  readOnly?: boolean;
  onSynced?: () => void | Promise<void>;
}) {
  const [accounts, setAccounts] = useState<TradeOrdoroAccount[]>([]);
  const [overviewMap, setOverviewMap] = useState<Map<number, TradeOrdoroAutoSyncOverviewAccount>>(
    () => new Map(),
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [autoSyncUserId, setAutoSyncUserId] = useState<number | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      const ov = await api.get<TradeOrdoroAutoSyncOverview>("/trade/ordoro/auto-sync/overview");
      if (ov.code === 0 && ov.data?.accounts) {
        setOverviewMap(new Map(ov.data.accounts.map((acc) => [acc.user_id, acc])));
      }
    } catch {
      // Optional overview; keep accounts list functional even if unavailable.
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await api.get<TradeOrdoroAccount[]>("/trade/ordoro/accounts");
      if (response.code !== 0) throw new Error(response.message || "读取 Ordoro 账号失败");
      setAccounts(response.data || []);
      void loadOverview();
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "读取 Ordoro 账号失败");
    } finally {
      setLoading(false);
    }
  }, [loadOverview]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleSyncUpdated = () => {
      void loadOverview();
    };
    window.addEventListener(ORDORO_AUTO_SYNC_UPDATED_EVENT, handleSyncUpdated);
    return () => window.removeEventListener(ORDORO_AUTO_SYNC_UPDATED_EVENT, handleSyncUpdated);
  }, [loadOverview]);

  const byUser = useMemo(() => new Map(accounts.map((account) => [account.user_id, account])), [accounts]);
  const filteredUsers = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return users
      .filter((user) => !keyword || `${user.username} ${user.email || ""}`.toLowerCase().includes(keyword))
      .sort((left, right) => Number(byUser.has(right.id)) - Number(byUser.has(left.id)));
  }, [byUser, search, users]);

  const remove = async (userId: number) => {
    if (readOnly) return;
    setRemoving(userId);
    setError("");
    try {
      const response = await api.delete(`/trade/ordoro/accounts/${userId}`);
      if (response.code !== 0) throw new Error(response.message || "移除失败");
      if (autoSyncUserId === userId) setAutoSyncUserId(null);
      await load();
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : "移除失败");
    } finally {
      setRemoving(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-slate-200/80 bg-slate-50/90 px-3.5 py-2.5 text-xs leading-5 text-slate-600">
        为员工（包含管理员本人）开通并保存各自的 Ordoro API 密钥后，即可在「外贸业务中心 → Ordoro 导入」手动同步、开启后台自动定时同步并打印面单；
        仓库/打包员无需单独配置密钥，打印面单时会自动复用订单负责人的 Ordoro 账号。
      </div>
      <label className="flex h-9 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm text-slate-500">
        <Search className="h-4 w-4" />
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="搜索员工姓名或邮箱"
          className="min-w-0 flex-1 outline-none"
        />
      </label>
      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div>}
      <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
        {loading ? (
          <div className="flex items-center justify-center gap-2 px-4 py-10 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在读取...
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="px-4 py-10 text-center text-sm text-slate-400">没有匹配的员工</div>
        ) : (
          filteredUsers.map((user) => {
            const account = byUser.get(user.id);
            const syncInfo = overviewMap.get(user.id);
            const open = editing === user.id;
            const syncOpen = autoSyncUserId === user.id;
            const syncHasError = Boolean(
              syncInfo &&
                (syncInfo.status.consecutive_failures > 0 ||
                  syncInfo.status.last_sync_status === "error"),
            );
            return (
              <div key={user.id} className="border-t border-slate-100 px-3 py-3 first:border-t-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm font-semibold text-slate-800">{formatUserDisplayName(user.username)}</span>
                      {account && syncInfo && (
                        syncInfo.status.is_running ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-[#2F567E]/30 bg-[#2F567E]/[0.08] px-2 py-0.5 text-[10.5px] font-medium text-[#2F567E]">
                            <RefreshCw className="h-2.5 w-2.5 animate-spin" />
                            同步中
                          </span>
                        ) : syncHasError ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10.5px] font-medium text-rose-700">
                            <AlertTriangle className="h-2.5 w-2.5" />
                            自动同步异常
                          </span>
                        ) : syncInfo.config.auto_sync_enabled && account.enabled ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                            自动同步 · {formatIntervalLabel(syncInfo.config.sync_interval_minutes)}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10.5px] text-slate-500">
                            自动同步未开启
                          </span>
                        )
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-xs text-slate-400">
                      {account ? (
                        <>
                          <span className={account.enabled ? "text-emerald-700" : "text-slate-500"}>
                            {account.enabled ? "已开通" : "已停用"}
                          </span>
                          {account.company_name && ` · ${account.company_name}`}
                          {` · Key ${account.api_key_masked}`}
                          {account.last_import_at && ` · 最近导入 ${formatTime(account.last_import_at)}`}
                        </>
                      ) : (
                        user.email || "未开通"
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {account && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditing(null);
                          setAutoSyncUserId(syncOpen ? null : user.id);
                        }}
                        className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition ${
                          syncOpen
                            ? "border-[#2F567E] bg-[#2F567E]/[0.08] text-[#2F567E]"
                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        <Clock className="h-3.5 w-3.5" />
                        {syncOpen ? "收起同步" : "自动同步"}
                      </button>
                    )}
                    {!readOnly && (
                      <button
                        type="button"
                        onClick={() => {
                          setAutoSyncUserId(null);
                          setEditing(open ? null : user.id);
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        {account ? <KeyRound className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                        {open ? "收起" : account ? "修改" : "开通"}
                      </button>
                    )}
                    {account && !readOnly && (
                      <button
                        type="button"
                        onClick={() => void remove(user.id)}
                        disabled={removing === user.id}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                        title="移除 Ordoro 账号"
                        aria-label={`移除 ${formatUserDisplayName(user.username)} 的 Ordoro 账号`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                {open && !readOnly && (
                  <div className="mt-3 rounded-lg bg-slate-50 p-3">
                    <OrdoroKeyForm
                      userId={user.id}
                      configured={Boolean(account)}
                      adminMode
                      enabled={account?.enabled ?? true}
                      onSaved={async () => {
                        setEditing(null);
                        await load();
                      }}
                    />
                  </div>
                )}
                {syncOpen && account && (
                  <div className="mt-3 rounded-xl border border-slate-200/80 bg-[#F8F9FB] p-3">
                    <OrdoroAutoSyncPanel
                      userId={user.id}
                      readOnly={readOnly}
                      mode="inline"
                      onSynced={async () => {
                        await loadOverview();
                        await onSynced?.();
                      }}
                    />
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
