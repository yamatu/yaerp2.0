"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  BriefcaseBusiness,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  CloudDownload,
  FileSpreadsheet,
  FolderKanban,
  Mail,
  MessageSquare,
  Plus,
  ShieldCheck,
} from "lucide-react";
import api from "@/lib/api";
import { formatUserDisplayName } from "@/lib/formatUserName";
import type { TradeDashboard } from "@/types";

interface WorkbenchExecutiveOverviewProps {
  username?: string;
  greeting: string;
  roleLabel: string;
  taskUnread: number;
  mailSummary: { configured: boolean; unread: number; address?: string };
  channelUnread: number;
  workbookCount: number;
  pinnedCount: number;
  isAdminUser: boolean;
  onCreateWorkbook?: () => void;
}

const STORAGE_KEY = "yaerp:workbench-overview-collapsed";

export default function WorkbenchExecutiveOverview({
  username,
  greeting,
  roleLabel,
  taskUnread,
  mailSummary,
  channelUnread,
  workbookCount,
  pinnedCount,
  isAdminUser,
  onCreateWorkbook,
}: WorkbenchExecutiveOverviewProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [tradeDash, setTradeDash] = useState<TradeDashboard | null>(null);

  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(STORAGE_KEY) === "1");
    } catch {
      setCollapsed(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    api
      .get<TradeDashboard>("/trade/dashboard")
      .then((res) => {
        if (active && res.code === 0 && res.data) {
          setTradeDash(res.data);
        }
      })
      .catch(() => {
        // User may not have trade access; degrade silently.
      });
    return () => {
      active = false;
    };
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  };

  return (
    <section
      aria-label="企业经营概览"
      className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-100 bg-slate-50/50 px-4 py-3.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-[15px] font-semibold tracking-tight text-slate-900">
              {greeting}，{formatUserDisplayName(username) || "欢迎回来"}
            </h2>
            <span className="inline-flex h-5 items-center justify-center rounded-md bg-slate-100 px-2 text-[11px] font-medium leading-none text-slate-600 ring-1 ring-inset ring-slate-200/70">
              {roleLabel}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            企业级模块化工作台 · 聚合外贸履约、任务审批、企业邮箱与协同表格
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Link
            href="/trade?action=new-deal"
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold leading-none text-white shadow-2xs transition hover:bg-[#254668]"
          >
            <Plus className="h-3.5 w-3.5 shrink-0" />
            <span>录入成交订单</span>
          </Link>
          <Link
            href="/trade?action=ordoro-import"
            className="hidden h-8 items-center justify-center gap-1.5 rounded-lg border border-slate-200/90 bg-white px-2.5 text-xs font-medium leading-none text-slate-700 transition hover:border-indigo-200 hover:bg-indigo-50/40 hover:text-indigo-800 sm:inline-flex"
          >
            <CloudDownload className="h-3.5 w-3.5 shrink-0 text-indigo-500/80" />
            <span>同步 Ordoro</span>
          </Link>
          <Link
            href="/mail?action=compose"
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-slate-200/90 bg-white px-2.5 text-xs font-medium leading-none text-slate-700 transition hover:border-sky-200 hover:bg-sky-50/40 hover:text-sky-800"
          >
            <Mail className="h-3.5 w-3.5 shrink-0 text-sky-600/80" />
            <span>写邮件</span>
          </Link>
          {onCreateWorkbook && (
            <button
              type="button"
              onClick={onCreateWorkbook}
              className="hidden h-8 items-center justify-center gap-1.5 rounded-lg border border-slate-200/90 bg-white px-2.5 text-xs font-medium leading-none text-slate-700 transition hover:border-emerald-200 hover:bg-emerald-50/40 hover:text-emerald-800 lg:inline-flex"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-emerald-600/80" />
              <span>新建工作簿</span>
            </button>
          )}
          {isAdminUser && (
            <Link
              href="/admin/permissions?tab=trade"
              className="hidden h-8 items-center justify-center gap-1.5 rounded-lg border border-slate-200/90 bg-white px-2.5 text-xs font-medium leading-none text-slate-700 transition hover:border-violet-200 hover:bg-violet-50/40 hover:text-violet-800 xl:inline-flex"
            >
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-violet-500/80" />
              <span>权限与附着</span>
            </Link>
          )}
          <button
            type="button"
            onClick={toggleCollapsed}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            title={collapsed ? "展开经营指标" : "收起经营指标"}
            aria-label={collapsed ? "展开经营指标" : "收起经营指标"}
          >
            {collapsed ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="grid grid-cols-2 gap-px bg-slate-100 lg:grid-cols-4">
          <Link
            href="/trade?view=orders"
            className="group relative flex flex-col justify-between bg-white p-4 transition hover:bg-slate-50/60"
          >
            <span className="absolute inset-x-0 top-0 h-[2px] bg-indigo-300/60" />
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-indigo-50/70 text-indigo-600/80">
                  <BriefcaseBusiness className="h-3.5 w-3.5" />
                </span>
                外贸履约订单
              </span>
              <ArrowUpRight className="h-3.5 w-3.5 text-slate-300 transition group-hover:text-slate-600" />
            </div>
            <div className="mt-2.5 flex items-baseline gap-2">
              <span className="text-2xl font-semibold tabular-nums tracking-tight text-slate-900">
                {tradeDash ? tradeDash.active_order_count : "—"}
              </span>
              <span className="text-xs text-slate-400">进行中</span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
              <span>客户 <strong className="font-semibold text-slate-700">{tradeDash ? tradeDash.customer_count : "—"}</strong></span>
              <span>采购 <strong className="font-semibold text-slate-700">{tradeDash ? tradeDash.purchase_count : "—"}</strong></span>
              <span>仓配 <strong className="font-semibold text-slate-700">{tradeDash ? tradeDash.warehouse_count : "—"}</strong></span>
            </div>
          </Link>

          <Link
            href="/tasks"
            className="group relative flex flex-col justify-between bg-white p-4 transition hover:bg-slate-50/60"
          >
            <span className="absolute inset-x-0 top-0 h-[2px] bg-amber-300/60" />
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-amber-50/70 text-amber-600/80">
                  <CheckSquare className="h-3.5 w-3.5" />
                </span>
                待办与审批
              </span>
              <ArrowUpRight className="h-3.5 w-3.5 text-slate-300 transition group-hover:text-slate-600" />
            </div>
            <div className="mt-2.5 flex items-baseline gap-2">
              <span className={`text-2xl font-semibold tabular-nums tracking-tight ${taskUnread > 0 ? "text-amber-700" : "text-slate-900"}`}>
                {taskUnread}
              </span>
              <span className="text-xs text-slate-400">项待处理</span>
            </div>
            <div className="mt-1.5 text-[11px] text-slate-500">
              {taskUnread > 0 ? "包含表格审批或 ERP 交接提醒" : "当前待办已全部清零"}
            </div>
          </Link>

          <Link
            href="/mail"
            className="group relative flex flex-col justify-between bg-white p-4 transition hover:bg-slate-50/60"
          >
            <span className="absolute inset-x-0 top-0 h-[2px] bg-sky-300/60" />
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-sky-50/70 text-sky-600/80">
                  <Mail className="h-3.5 w-3.5" />
                </span>
                企业邮箱
              </span>
              <ArrowUpRight className="h-3.5 w-3.5 text-slate-300 transition group-hover:text-slate-600" />
            </div>
            <div className="mt-2.5 flex items-baseline gap-2">
              <span className="text-2xl font-semibold tabular-nums tracking-tight text-slate-900">
                {mailSummary.configured ? mailSummary.unread : "未绑定"}
              </span>
              {mailSummary.configured && <span className="text-xs text-slate-400">封未读</span>}
            </div>
            <div className="mt-1.5 truncate text-[11px] text-slate-500">
              {mailSummary.configured ? mailSummary.address || "点击进入企业收件箱" : "前往绑定企业/阿里邮箱"}
            </div>
          </Link>

          <Link
            href="/channels"
            className="group relative flex flex-col justify-between bg-white p-4 transition hover:bg-slate-50/60"
          >
            <span className="absolute inset-x-0 top-0 h-[2px] bg-emerald-300/60" />
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-emerald-50/70 text-emerald-600/80">
                  <MessageSquare className="h-3.5 w-3.5" />
                </span>
                频道与协同文档
              </span>
              <ArrowUpRight className="h-3.5 w-3.5 text-slate-300 transition group-hover:text-slate-600" />
            </div>
            <div className="mt-2.5 flex items-baseline gap-2">
              <span className="text-2xl font-semibold tabular-nums tracking-tight text-slate-900">
                {channelUnread}
              </span>
              <span className="text-xs text-slate-400">条未读消息</span>
            </div>
            <div className="mt-1.5 flex items-center gap-3 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1">
                <FolderKanban className="h-3 w-3 text-emerald-600/70" />
                <strong className="font-semibold text-slate-700">{workbookCount}</strong> 个工作簿
              </span>
              <span><strong className="font-semibold text-slate-700">{pinnedCount}</strong> 项收藏</span>
            </div>
          </Link>
        </div>
      )}
    </section>
  );
}
