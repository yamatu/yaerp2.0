"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Loader2, Search, Trash2 } from "lucide-react";
import api from "@/lib/api";
import {
  cleanDisplayText,
  collectDuplicateCustomerNameKeys,
  formatCustomerSelectedLabel,
  formatCustomerSubtitle,
  normalizeDisplayKey,
} from "@/lib/trade/customerDisplay";
import { resolveCustomerCooperationStage } from "@/lib/trade/procurementHelpers";
import {
  requiredFieldClass,
  requiredFieldDataAttrs,
} from "@/lib/formValidation";
import type { TradeCustomer } from "@/types";

interface CustomerComboboxProps {
  customers: TradeCustomer[];
  value: number;
  onChange: (customerID: number, customer: TradeCustomer) => void;
  invalid?: boolean;
  missing?: boolean;
  errorMessage?: string;
  isRecentlyCreated?: (customer: TradeCustomer) => boolean;
  canDeleteCustomer?: (customer: TradeCustomer) => boolean;
  onDeleteCustomer?: (customer: TradeCustomer) => void;
}

export function CustomerCombobox({
  customers,
  value,
  onChange,
  invalid = false,
  missing = false,
  errorMessage,
  isRecentlyCreated,
  canDeleteCustomer,
  onDeleteCustomer,
}: CustomerComboboxProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [poolFilter, setPoolFilter] = useState<"all" | "cooperating" | "unconverted">("all");
  const [loading, setLoading] = useState(false);
  const [remoteCustomers, setRemoteCustomers] = useState<
    TradeCustomer[] | null
  >(null);
  const [selectedCache, setSelectedCache] = useState<TradeCustomer | null>(
    null,
  );
  const selected =
    customers.find((customer) => customer.id === value) ||
    (selectedCache?.id === value ? selectedCache : undefined);

  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);

  useEffect(() => {
    if (open) requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  useEffect(() => {
    const customer = customers.find((item) => item.id === value);
    if (customer) setSelectedCache(customer);
    else if (!value) setSelectedCache(null);
    else if (selectedCache && !customers.some((item) => item.id === selectedCache.id)) {
      setSelectedCache(null);
    }
  }, [customers, selectedCache, value]);

  useEffect(() => {
    const keyword = query.trim();
    if (!open || !keyword) {
      setRemoteCustomers(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const response = await api.get<TradeCustomer[]>(
          `/trade/customers?cooperation_stage=all&search=${encodeURIComponent(keyword)}`,
        );
        if (!cancelled && response.code === 0)
          setRemoteCustomers(response.data || []);
      } catch {
        if (!cancelled) setRemoteCustomers([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  const sourceList = useMemo(
    () => remoteCustomers || customers,
    [customers, remoteCustomers],
  );

  const duplicateNameKeys = useMemo(
    () => collectDuplicateCustomerNameKeys(sourceList),
    [sourceList],
  );

  const poolCounts = useMemo(() => {
    let cooperating = 0;
    let unconverted = 0;
    for (const c of sourceList) {
      if (resolveCustomerCooperationStage(c) === "cooperating") cooperating += 1;
      else unconverted += 1;
    }
    return { all: sourceList.length, cooperating, unconverted };
  }, [sourceList]);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLocaleLowerCase();
    const byPool =
      poolFilter === "all"
        ? sourceList
        : sourceList.filter((c) => resolveCustomerCooperationStage(c) === poolFilter);
    if (!keyword) return byPool.slice(0, 100);
    return byPool
      .filter((customer) =>
        [
          customer.customer_code,
          customer.name,
          customer.company_name,
          customer.contact_name,
          customer.country,
          customer.owner_name,
          customer.phone,
          customer.email,
          customer.whatsapp_chat_name,
        ].some((field) => field?.toLocaleLowerCase().includes(keyword)),
      )
      .slice(0, 100);
  }, [poolFilter, query, sourceList]);

  const selectedLabel = useMemo(() => {
    if (!selected) return "";
    const hasDuplicateName = duplicateNameKeys.has(
      normalizeDisplayKey(cleanDisplayText(selected.name)),
    );
    return formatCustomerSelectedLabel(selected, { hasDuplicateName });
  }, [duplicateNameKeys, selected]);

  return (
    <div ref={rootRef} className="relative min-w-0 flex-1">
      <button
        type="button"
        onClick={() => {
          setQuery("");
          setOpen((current) => !current);
        }}
        {...requiredFieldDataAttrs(invalid, missing && !selected)}
        className={`flex h-10 w-full items-center gap-2 rounded-lg border px-3 text-left text-sm outline-none transition ${requiredFieldClass({
          missing: missing && !selected,
          error: invalid,
          normalClass: "border-slate-200 bg-white hover:border-slate-300",
        })}`}
        aria-expanded={open}
      >
        <Search className={`h-4 w-4 shrink-0 ${invalid || (missing && !selected) ? "text-rose-400" : "text-slate-400"}`} />
        <span
          className={`min-w-0 flex-1 truncate ${selected ? "text-slate-800" : invalid || missing ? "text-rose-500/80" : "text-slate-400"}`}
          title={selectedLabel || undefined}
        >
          {selectedLabel || "搜索并选择客户"}
        </span>
        {selected && (() => {
          const stage = resolveCustomerCooperationStage(selected);
          return (
            <span
              className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                stage === "cooperating"
                  ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80"
                  : "bg-amber-50 text-amber-800 ring-1 ring-amber-200/80"
              }`}
            >
              {stage === "cooperating" ? "合作中" : "未成交"}
            </span>
          );
        })()}
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {invalid && errorMessage && (
        <p className="mt-1 text-xs text-rose-600">{errorMessage}</p>
      )}

      {open && (
        <div className="absolute z-[140] mt-1 w-full min-w-[280px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xl sm:min-w-80">
          <label className="flex h-10 items-center gap-2 border-b border-slate-200 px-3 text-slate-400">
            <Search className="h-4 w-4 shrink-0" />
            <input
              ref={inputRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setOpen(false);
              }}
              placeholder="客户、公司、联系人、电话或编号"
              className="min-w-0 flex-1 text-sm text-slate-800 outline-none"
            />
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <span className="text-[11px] text-slate-400">
                {filtered.length}
              </span>
            )}
          </label>
          <div className="flex items-center gap-1 border-b border-slate-100 bg-slate-50/80 px-2.5 py-1.5 text-[11px]">
            {(
              [
                { key: "all", label: "全部", count: poolCounts.all, activeCls: "bg-slate-800 text-white" },
                { key: "cooperating", label: "合作中", count: poolCounts.cooperating, activeCls: "bg-emerald-600 text-white" },
                { key: "unconverted", label: "未成交", count: poolCounts.unconverted, activeCls: "bg-amber-600 text-white" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setPoolFilter(tab.key)}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold transition ${
                  poolFilter === tab.key
                    ? tab.activeCls
                    : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100"
                }`}
              >
                <span>{tab.label}</span>
                <span className="opacity-80 tabular-nums">{tab.count}</span>
              </button>
            ))}
          </div>
          <div className="max-h-64 overflow-y-auto py-1">
            {filtered.length === 0 ? (
              <div className="px-3 py-8 text-center text-sm text-slate-400">
                没有匹配的客户
              </div>
            ) : (
              filtered.map((customer) => {
                const isNew = Boolean(isRecentlyCreated?.(customer));
                const deletable = Boolean(onDeleteCustomer && canDeleteCustomer?.(customer));
                const displayName = cleanDisplayText(customer.name) || customer.customer_code;
                const hasDuplicateName = duplicateNameKeys.has(
                  normalizeDisplayKey(displayName),
                );
                const subtitle = formatCustomerSubtitle(customer, { hasDuplicateName });
                return (
                  <div
                    key={customer.id}
                    className="flex w-full items-center gap-1 pr-2 hover:bg-slate-50"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCache(customer);
                        onChange(customer.id, customer);
                        setOpen(false);
                        setQuery("");
                      }}
                      className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-left"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-medium text-slate-800">
                            {displayName}
                          </span>
                          {(() => {
                            const stage = resolveCustomerCooperationStage(customer);
                            return (
                              <span
                                className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                  stage === "cooperating"
                                    ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80"
                                    : "bg-amber-50 text-amber-800 ring-1 ring-amber-200/80"
                                }`}
                              >
                                {stage === "cooperating" ? "合作中" : "未成交"}
                              </span>
                            );
                          })()}
                          {isNew && (
                            <span className="shrink-0 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 ring-1 ring-sky-200/80">
                              新建
                            </span>
                          )}
                        </span>
                        {subtitle && (
                          <span className="block truncate text-xs text-slate-400">
                            {subtitle}
                          </span>
                        )}
                      </span>
                      {value === customer.id && (
                        <Check className="h-4 w-4 shrink-0 text-emerald-600" />
                      )}
                    </button>
                    {deletable && (
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          setOpen(false);
                          onDeleteCustomer?.(customer);
                        }}
                        title={isNew ? "删除刚新建的客户" : "删除客户"}
                        aria-label={`删除客户 ${customer.name}`}
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
