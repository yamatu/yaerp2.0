"use client";

import { useEffect, useState } from "react";
import { Check, ExternalLink, KeyRound, Loader2, ShieldCheck, Truck, X } from "lucide-react";
import api from "@/lib/api";
import type { TradeTrackingSettingsView } from "@/types";

export function TradeTrackingSettingsModal({ onClose }: { onClose: () => void }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [view, setView] = useState<TradeTrackingSettingsView | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [dhlKey, setDhlKey] = useState("");
  const [kuaidi100Customer, setKuaidi100Customer] = useState("");
  const [kuaidi100Key, setKuaidi100Key] = useState("");
  const [kdniaoID, setKdniaoID] = useState("");
  const [kdniaoKey, setKdniaoKey] = useState("");
  const [track17Key, setTrack17Key] = useState("");
  const [useProxyForIntl, setUseProxyForIntl] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .get<TradeTrackingSettingsView>("/trade/tracking/settings")
      .then((res) => {
        if (cancelled) return;
        if (res.code !== 0 || !res.data) {
          setError(res.message || "无法读取物流接口配置（仅管理员可访问）");
          return;
        }
        setView(res.data);
        setKuaidi100Customer(res.data.kuaidi100_customer || "");
        setKdniaoID(res.data.kdniao_ebusiness_id || "");
        setUseProxyForIntl(res.data.use_proxy_for_intl !== false);
      })
      .catch(() => {
        if (!cancelled) setError("读取物流接口配置失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, saving]);

  const handleSave = async (clearFlags?: Record<string, boolean>) => {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const payload: Record<string, unknown> = {
        kuaidi100_customer: kuaidi100Customer.trim(),
        kdniao_ebusiness_id: kdniaoID.trim(),
        use_proxy_for_intl: useProxyForIntl,
        ...clearFlags,
      };
      if (!clearFlags?.clear_dhl_api_key && dhlKey.trim()) payload.dhl_api_key = dhlKey.trim();
      if (!clearFlags?.clear_kuaidi100_key && kuaidi100Key.trim()) payload.kuaidi100_key = kuaidi100Key.trim();
      if (!clearFlags?.clear_kdniao_key && kdniaoKey.trim()) payload.kdniao_api_key = kdniaoKey.trim();
      if (!clearFlags?.clear_track17_api_key && track17Key.trim()) payload.track17_api_key = track17Key.trim();

      const res = await api.put<TradeTrackingSettingsView>("/trade/tracking/settings", payload);
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "保存物流接口配置失败");
      }
      setView(res.data);
      setDhlKey("");
      setKuaidi100Key("");
      setKdniaoKey("");
      setTrack17Key("");
      setNotice("物流接口配置已加密保存，立即生效。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="物流轨迹接口配置"
      className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-900/50 p-3 backdrop-blur-[2px]"
    >
      <div className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#2F567E]/10 text-[#2F567E]">
              <Truck className="h-4.5 w-4.5" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-slate-900">DHL / 顺丰实时物流追踪接口配置</h3>
              <p className="text-[11px] text-slate-500">
                所有 API Key 采用 AES-256-GCM 加密落库，仅管理员可修改；系统自动缓存 15 分钟以节省免费额度
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="app-scroll flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin text-[#2F567E]" />
              正在加载接口配置...
            </div>
          ) : (
            <>
              {error && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700">
                  {error}
                </div>
              )}
              {notice && (
                <div className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-700">
                  <Check className="h-3.5 w-3.5" />
                  {notice}
                </div>
              )}

              {/* 1. DHL Official FREE API */}
              <div className="rounded-xl border border-slate-200 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 font-bold text-slate-900">
                      <span>1. DHL 官方统一追踪 API（推荐 · 免费 250 次/天）</span>
                      {view?.dhl_configured && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                          <ShieldCheck className="h-3 w-3" />
                          已配置
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      在 DHL Developer Portal 免费申请「Shipment Tracking - Unified」即可获得 Consumer Key
                    </p>
                  </div>
                  <a
                    href="https://developer.dhl.com/api-reference/shipment-tracking"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-[#2F567E] hover:underline"
                  >
                    免费申请
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <div className="mt-2.5 flex gap-2">
                  <input
                    type="password"
                    value={dhlKey}
                    onChange={(e) => setDhlKey(e.target.value)}
                    placeholder={view?.dhl_configured ? "已加密保存（留空保持不变，输入新值可覆盖）" : "粘贴 DHL-API-Key"}
                    className="h-9 flex-1 rounded-lg border border-slate-200 px-3 font-mono text-xs outline-none focus:border-[#2F567E]"
                  />
                  {view?.dhl_configured && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSave({ clear_dhl_api_key: true })}
                      className="h-9 rounded-lg border border-rose-200 px-3 text-rose-600 hover:bg-rose-50"
                    >
                      清除
                    </button>
                  )}
                </div>
              </div>

              {/* 2. Kuaidi100 (Best for SF Express + all domestic couriers + DHL) */}
              <div className="rounded-xl border border-slate-200 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 font-bold text-slate-900">
                      <span>2. 快递100 实时查询（推荐 · 顺丰 / 德邦 / 京东 / 中通圆通 / DHL）</span>
                      {view?.kuaidi100_configured && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                          <ShieldCheck className="h-3 w-3" />
                          已配置
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      注册赠送测试额度，自动支持顺丰单号（配合手机号后 4 位）与所有国内主流快递
                    </p>
                  </div>
                  <a
                    href="https://api.kuaidi100.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-[#2F567E] hover:underline"
                  >
                    开放平台
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    value={kuaidi100Customer}
                    onChange={(e) => setKuaidi100Customer(e.target.value)}
                    placeholder="Customer 编号"
                    className="h-9 rounded-lg border border-slate-200 px-3 font-mono text-xs outline-none focus:border-[#2F567E]"
                  />
                  <input
                    type="password"
                    value={kuaidi100Key}
                    onChange={(e) => setKuaidi100Key(e.target.value)}
                    placeholder={view?.kuaidi100_configured ? "授权 Key 已保存（留空不变）" : "粘贴授权 Key"}
                    className="h-9 rounded-lg border border-slate-200 px-3 font-mono text-xs outline-none focus:border-[#2F567E]"
                  />
                </div>
              </div>

              {/* 3. Kdniao */}
              <div className="rounded-xl border border-slate-200 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 font-bold text-slate-900">
                      <span>3. 快递鸟即时查询（备选 · 顺丰与国内快递）</span>
                      {view?.kdniao_configured && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                          <ShieldCheck className="h-3 w-3" />
                          已配置
                        </span>
                      )}
                    </div>
                  </div>
                  <a
                    href="https://www.kdniao.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-[#2F567E] hover:underline"
                  >
                    官网
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    value={kdniaoID}
                    onChange={(e) => setKdniaoID(e.target.value)}
                    placeholder="EBusinessID 用户 ID"
                    className="h-9 rounded-lg border border-slate-200 px-3 font-mono text-xs outline-none focus:border-[#2F567E]"
                  />
                  <input
                    type="password"
                    value={kdniaoKey}
                    onChange={(e) => setKdniaoKey(e.target.value)}
                    placeholder={view?.kdniao_configured ? "AppKey 已保存（留空不变）" : "粘贴 AppKey"}
                    className="h-9 rounded-lg border border-slate-200 px-3 font-mono text-xs outline-none focus:border-[#2F567E]"
                  />
                </div>
              </div>

              {/* 4. 17TRACK v2.2 */}
              <div className="rounded-xl border border-slate-200 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 font-bold text-slate-900">
                      <span>4. 17TRACK API v2.2（全球聚合 · DHL / FedEx / UPS / 顺丰通查）</span>
                      {view?.track17_configured && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                          <ShieldCheck className="h-3 w-3" />
                          已配置
                        </span>
                      )}
                    </div>
                  </div>
                  <a
                    href="https://api.17track.net/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-[#2F567E] hover:underline"
                  >
                    控制台
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <div className="mt-2.5 flex gap-2">
                  <input
                    type="password"
                    value={track17Key}
                    onChange={(e) => setTrack17Key(e.target.value)}
                    placeholder={view?.track17_configured ? "17token 已加密保存（留空保持不变）" : "粘贴 17TRACK API Key (17token)"}
                    className="h-9 flex-1 rounded-lg border border-slate-200 px-3 font-mono text-xs outline-none focus:border-[#2F567E]"
                  />
                  {view?.track17_configured && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSave({ clear_track17_api_key: true })}
                      className="h-9 rounded-lg border border-rose-200 px-3 text-rose-600 hover:bg-rose-50"
                    >
                      清除
                    </button>
                  )}
                </div>
              </div>

              <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
                <div>
                  <div className="font-semibold text-slate-800">海外物流接口（DHL / 17TRACK）自动走系统代理</div>
                  <div className="text-[11px] text-slate-500">国内顺丰/快递100/快递鸟始终直连，海外 DHL/17TRACK 使用内置代理提升稳定性</div>
                </div>
                <input
                  type="checkbox"
                  checked={useProxyForIntl}
                  onChange={(e) => setUseProxyForIntl(e.target.checked)}
                  className="h-4 w-4 accent-[#2F567E]"
                />
              </label>
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50/60 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-600 hover:bg-slate-50"
          >
            关闭
          </button>
          <button
            type="button"
            disabled={saving || loading}
            onClick={() => void handleSave()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
            加密保存配置
          </button>
        </div>
      </div>
    </div>
  );
}
