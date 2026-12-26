"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { acquirePageScrollLock } from "@/lib/scrollLock";
import {
  REQUIRED_ERROR_RING_CLASS,
  REQUIRED_MISSING_RING_CLASS,
  requiredFieldDataAttrs,
} from "@/lib/formValidation";

export interface SelectDropdownOption {
  value: string;
  label: string;
  description?: string;
  badge?: string;
  keywords?: string;
  disabled?: boolean;
}

interface SelectDropdownProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectDropdownOption[];
  placeholder?: string;
  icon?: ReactNode;
  prefixBadge?: ReactNode;
  triggerTextClassName?: string;
  ariaLabel?: string;
  title?: string;
  disabled?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  align?: "left" | "right";
  variant?: "default" | "embedded";
  size?: "sm" | "md";
  activeHighlight?: boolean;
  invalid?: boolean;
  missing?: boolean;
  className?: string;
  menuClassName?: string;
  emptyText?: string;
}

export function SelectDropdown({
  value,
  onChange,
  options,
  placeholder = "请选择",
  icon,
  prefixBadge,
  triggerTextClassName = "",
  ariaLabel,
  title,
  disabled = false,
  searchable,
  searchPlaceholder = "快速筛选选项...",
  align = "left",
  variant = "default",
  size = "md",
  activeHighlight = false,
  invalid = false,
  missing = false,
  className = "",
  menuClassName = "",
  emptyText = "没有匹配的选项",
}: SelectDropdownProps) {
  const [open, setOpen] = useState(false);
  const [isMobileSheet, setIsMobileSheet] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
  } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const shouldSearch = searchable ?? options.length > 8;

  const selected = useMemo(
    () => options.find((opt) => opt.value === value),
    [options, value],
  );

  const filtered = useMemo(() => {
    const kw = query.trim().toLowerCase();
    if (!kw) return options;
    return options.filter((opt) =>
      [opt.label, opt.description, opt.badge, opt.keywords]
        .filter(Boolean)
        .some((v) => v!.toLowerCase().includes(kw)),
    );
  }, [options, query]);

  const updatePosition = useCallback(() => {
    if (typeof window === "undefined") return;
    const mobile = window.innerWidth < 640;
    setIsMobileSheet(mobile);
    if (mobile) return;

    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const minMenuWidth = Math.max(rect.width, 200);
    const menuWidth = Math.min(Math.max(minMenuWidth, 232), window.innerWidth - 16);
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const desiredHeight = Math.min(
      340,
      Math.max(180, options.length * 38 + (shouldSearch ? 52 : 16)),
    );

    let top = rect.bottom + 6;
    let maxHeight = Math.max(160, Math.min(340, spaceBelow));
    if (spaceBelow < 200 && spaceAbove > spaceBelow) {
      maxHeight = Math.max(160, Math.min(340, spaceAbove));
      top = Math.max(8, rect.top - Math.min(desiredHeight, maxHeight) - 6);
    }

    let left = align === "right" ? rect.right - menuWidth : rect.left;
    if (left + menuWidth > window.innerWidth - 8) {
      left = Math.max(8, window.innerWidth - menuWidth - 8);
    }
    if (left < 8) left = 8;

    setCoords({ top, left, width: menuWidth, maxHeight });
  }, [align, options.length, shouldSearch]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setActiveIndex(-1);
      return;
    }
    const idx = filtered.findIndex((opt) => opt.value === value && !opt.disabled);
    setActiveIndex(idx >= 0 ? idx : filtered.findIndex((opt) => !opt.disabled));
    if (shouldSearch && !isMobileSheet) {
      const timer = window.setTimeout(() => {
        searchInputRef.current?.focus();
      }, 20);
      return () => window.clearTimeout(timer);
    }
  }, [isMobileSheet, open, shouldSearch]);

  useEffect(() => {
    if (!open || !isMobileSheet) return;
    return acquirePageScrollLock();
  }, [isMobileSheet, open]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-option-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (isMobileSheet || filtered.length === 0) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((prev) => {
          for (let step = 1; step <= filtered.length; step++) {
            const next = (prev + step + filtered.length) % filtered.length;
            if (!filtered[next]?.disabled) return next;
          }
          return prev;
        });
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((prev) => {
          for (let step = 1; step <= filtered.length; step++) {
            const next = (prev - step + filtered.length) % filtered.length;
            if (!filtered[next]?.disabled) return next;
          }
          return prev;
        });
      } else if (event.key === "Enter" && activeIndex >= 0) {
        const target = filtered[activeIndex];
        if (target && !target.disabled) {
          event.preventDefault();
          onChange(target.value);
          setOpen(false);
          triggerRef.current?.focus();
        }
      }
    };
    const onResizeOrScroll = (event: Event) => {
      if (
        menuRef.current &&
        event.target instanceof Node &&
        menuRef.current.contains(event.target)
      ) {
        return;
      }
      updatePosition();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResizeOrScroll);
    window.addEventListener("scroll", onResizeOrScroll, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResizeOrScroll);
      window.removeEventListener("scroll", onResizeOrScroll, true);
    };
  }, [activeIndex, filtered, isMobileSheet, onChange, open, updatePosition]);

  const heightCls = size === "sm" ? "h-8 text-xs" : "h-9 text-sm";
  const displayCls = /\bhidden\b/.test(className) ? "" : "inline-flex";

  const triggerClasses =
    variant === "embedded"
      ? `${displayCls} items-center justify-between gap-1.5 bg-transparent px-2 font-medium text-slate-700 outline-none transition hover:text-slate-900 disabled:opacity-50 ${heightCls} ${className}`
      : `${displayCls} items-center justify-between gap-2 rounded-lg border px-2.5 font-medium outline-none transition disabled:cursor-not-allowed disabled:opacity-50 ${heightCls} ${
          !disabled && invalid
            ? `${REQUIRED_ERROR_RING_CLASS} text-slate-900`
            : !disabled && missing && !open
              ? `${REQUIRED_MISSING_RING_CLASS} text-slate-700`
              : open
                ? "border-[#2F567E] bg-white text-slate-900 ring-2 ring-[#2F567E]/12"
                : activeHighlight
                  ? "border-2 border-[#2F567E] bg-[#EEF5FC] font-semibold text-[#1D3B58] ring-2 ring-[#2F567E]/15 hover:bg-[#E2EFFB]"
                  : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50/70"
        } ${className}`;

  const renderOptionsList = (mobile: boolean) => (
    <>
      {shouldSearch && (
        <div className="shrink-0 border-b border-slate-100 p-2.5 sm:p-2">
          <div className="flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/80 px-3 focus-within:border-[#2F567E] focus-within:bg-white sm:h-8 sm:px-2.5">
            <Search className="h-4 w-4 shrink-0 text-slate-400 sm:h-3.5 sm:w-3.5" />
            <input
              ref={searchInputRef}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveIndex(0);
              }}
              placeholder={searchPlaceholder}
              className="min-w-0 flex-1 bg-transparent text-base text-slate-800 outline-none placeholder:text-slate-400 sm:text-xs"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-600 sm:p-0.5"
                aria-label="清空选项搜索"
              >
                <X className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
              </button>
            )}
          </div>
        </div>
      )}

      <div ref={listRef} className="app-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain p-2 sm:p-1.5">
        {filtered.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-slate-400">
            {emptyText}
          </div>
        ) : (
          filtered.map((opt, idx) => {
            const isActive = opt.value === value;
            const isHighlighted = !mobile && idx === activeIndex;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                data-option-index={idx}
                aria-selected={isActive}
                disabled={opt.disabled}
                onMouseEnter={() => {
                  if (!mobile && !opt.disabled) setActiveIndex(idx);
                }}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-2.5 rounded-xl text-left transition disabled:cursor-not-allowed disabled:opacity-40 sm:rounded-lg ${
                  mobile ? "min-h-[44px] px-3 py-2.5 text-sm" : "px-2.5 py-2 text-xs"
                } ${
                  isActive
                    ? "bg-[#2F567E]/[0.09] font-semibold text-[#224264]"
                    : isHighlighted
                      ? "bg-slate-100/90 text-slate-900"
                      : "text-slate-700 hover:bg-slate-100/80 hover:text-slate-900 active:bg-slate-100"
                }`}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{opt.label}</span>
                  {opt.description && (
                    <span className="mt-0.5 block truncate text-[11px] font-normal text-slate-400">
                      {opt.description}
                    </span>
                  )}
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {opt.badge && (
                    <span
                      className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                        isActive
                          ? "bg-white/90 text-[#2F567E]"
                          : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {opt.badge}
                    </span>
                  )}
                  {isActive && (
                    <Check className="h-4 w-4 shrink-0 text-[#2F567E] sm:h-3.5 sm:w-3.5" />
                  )}
                </span>
              </button>
            );
          })
        )}
      </div>
    </>
  );

  const menu =
    open && typeof document !== "undefined"
      ? createPortal(
          isMobileSheet ? (
            <div
              className="fixed inset-0 z-[170] flex items-end bg-slate-950/40 backdrop-blur-[1px]"
              onPointerDown={(event) => {
                if (event.target === event.currentTarget) setOpen(false);
              }}
            >
              <div
                ref={menuRef}
                role="listbox"
                aria-label={ariaLabel || title || placeholder}
                className="flex max-h-[76dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-white pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-2xl"
              >
                <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-slate-200" />
                <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-4 py-2.5">
                  <span className="text-sm font-semibold text-slate-900">
                    {title || ariaLabel || placeholder}
                  </span>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100"
                    aria-label="关闭选项"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                {renderOptionsList(true)}
              </div>
            </div>
          ) : coords ? (
            <div
              ref={menuRef}
              role="listbox"
              style={{
                position: "fixed",
                top: coords.top,
                left: coords.left,
                width: coords.width,
                maxHeight: coords.maxHeight,
                zIndex: 160,
              }}
              className={`flex flex-col overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-xl shadow-slate-900/12 ring-1 ring-slate-900/[0.04] ${menuClassName}`}
            >
              {renderOptionsList(false)}
            </div>
          ) : null,
          document.body,
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={title}
        {...requiredFieldDataAttrs(!disabled && invalid, !disabled && missing)}
        onClick={() => setOpen((prev) => !prev)}
        className={triggerClasses}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {icon && (
            <span className={`shrink-0 ${activeHighlight ? "text-[#2F567E]" : "text-slate-400"}`}>
              {icon}
            </span>
          )}
          {prefixBadge}
          <span className={`truncate ${triggerTextClassName}`}>
            {selected?.label || placeholder}
          </span>
          {activeHighlight && variant !== "embedded" && (
            <span
              className="h-2 w-2 shrink-0 rounded-full bg-[#2F567E]"
              aria-hidden="true"
            />
          )}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 transition-transform duration-150 ${
            open
              ? "rotate-180 text-[#2F567E]"
              : activeHighlight
                ? "text-[#2F567E]"
                : "text-slate-400"
          }`}
        />
      </button>
      {menu}
    </>
  );
}
