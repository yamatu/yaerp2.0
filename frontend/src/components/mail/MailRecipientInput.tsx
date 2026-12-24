"use client";

import { useMemo, useRef, useState } from "react";
import { Building2, UserRound, X } from "lucide-react";
import {
  REQUIRED_ERROR_RING_CLASS,
  REQUIRED_MISSING_RING_CLASS,
  requiredFieldDataAttrs,
} from "@/lib/formValidation";

export interface RecipientDirectoryItem {
  id: string;
  name: string;
  email: string;
  company?: string;
  source?: string;
}

interface MailRecipientInputProps {
  label: string;
  value: string;
  onChange: (next: string) => void;
  contacts: RecipientDirectoryItem[];
  placeholder?: string;
  rightSlot?: React.ReactNode;
  required?: boolean;
  invalid?: boolean;
  missing?: boolean;
  errorMessage?: string;
}

function parseTokens(raw: string): string[] {
  return raw
    .split(/[;,\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function formatContactToken(item: RecipientDirectoryItem): string {
  const name = item.name.trim();
  const email = item.email.trim();
  if (!name || name.toLowerCase() === email.toLowerCase()) return email;
  return `${name} <${email}>`;
}

/**
 * Alibaba Enterprise Mail-style tokenized recipient field with ERP customer & directory autocomplete.
 */
export default function MailRecipientInput({
  label,
  value,
  onChange,
  contacts,
  placeholder,
  rightSlot,
  required = false,
  invalid = false,
  missing = false,
  errorMessage,
}: MailRecipientInputProps) {
  const [draft, setDraft] = useState("");
  const [focused, setFocused] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const tokens = useMemo(() => parseTokens(value), [value]);

  const suggestions = useMemo(() => {
    const q = draft.trim().toLowerCase();
    if (!q) return [];
    const existingLower = new Set(tokens.map((t) => t.toLowerCase()));
    return contacts
      .filter((item) => {
        if (!item.email) return false;
        const emailLower = item.email.toLowerCase();
        if (existingLower.has(emailLower)) return false;
        return `${item.name} ${item.email} ${item.company || ""}`
          .toLowerCase()
          .includes(q);
      })
      .slice(0, 8);
  }, [contacts, draft, tokens]);

  const commitTokens = (rawText: string) => {
    const additions = parseTokens(rawText);
    if (additions.length === 0) return;
    const seen = new Set(tokens.map((t) => t.toLowerCase()));
    const merged = [...tokens];
    additions.forEach((entry) => {
      const key = entry.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(entry);
      }
    });
    onChange(merged.join("; "));
    setDraft("");
    setActiveIndex(0);
  };

  const removeToken = (index: number) => {
    const next = tokens.filter((_, idx) => idx !== index);
    onChange(next.join("; "));
  };

  const pickContact = (item: RecipientDirectoryItem) => {
    commitTokens(formatContactToken(item));
    inputRef.current?.focus();
  };

  const isMissing = required && missing && !draft.trim();
  const hasError = invalid || Boolean(errorMessage);

  return (
    <div className="relative">
      <div
        className={`flex min-h-10 flex-wrap items-center gap-1.5 rounded-lg border py-1.5 pl-1.5 pr-1.5 transition ${
          hasError
            ? REQUIRED_ERROR_RING_CLASS
            : isMissing
              ? REQUIRED_MISSING_RING_CLASS
              : "border-transparent border-b-slate-200 rounded-none focus-within:border-b-slate-900"
        }`}
        onClick={() => inputRef.current?.focus()}
      >
        <span className="w-14 shrink-0 pl-1 text-xs font-medium text-slate-500">
          {label}
          {required && <span className="ml-0.5 text-rose-500" aria-hidden="true">*</span>}
        </span>
        {tokens.map((token, index) => (
          <span
            key={`${token}-${index}`}
            className="inline-flex max-w-full items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs text-slate-800"
          >
            <span className="max-w-56 truncate">{token}</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                removeToken(index);
              }}
              className="rounded text-slate-400 hover:bg-slate-200 hover:text-slate-700"
              aria-label={`移除 ${token}`}
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          type="text"
          inputMode="email"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          value={draft}
          {...requiredFieldDataAttrs(hasError, isMissing)}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            window.setTimeout(() => {
              setFocused(false);
              if (draft.trim()) commitTokens(draft);
            }, 140);
          }}
          onChange={(e) => {
            const nextVal = e.target.value;
            if (/[;,\n]/.test(nextVal)) {
              commitTokens(nextVal);
            } else {
              setDraft(nextVal);
              setActiveIndex(0);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && suggestions.length > 0) {
              e.preventDefault();
              setActiveIndex((idx) => (idx + 1) % suggestions.length);
            } else if (e.key === "ArrowUp" && suggestions.length > 0) {
              e.preventDefault();
              setActiveIndex((idx) => (idx - 1 + suggestions.length) % suggestions.length);
            } else if (e.key === "Enter" || e.key === "Tab") {
              if (suggestions.length > 0 && draft.trim()) {
                e.preventDefault();
                pickContact(suggestions[Math.min(activeIndex, suggestions.length - 1)]);
              } else if (draft.trim() && e.key === "Enter") {
                e.preventDefault();
                commitTokens(draft);
              }
            } else if (e.key === "Backspace" && !draft && tokens.length > 0) {
              removeToken(tokens.length - 1);
            }
          }}
          placeholder={tokens.length === 0 ? placeholder : "继续添加..."}
          className="h-7 min-w-[140px] flex-1 bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400"
        />
        {rightSlot && <div className="ml-auto flex shrink-0 items-center gap-1">{rightSlot}</div>}
      </div>
      {errorMessage && (
        <div role="alert" className="mt-1 px-2 text-xs font-medium text-rose-600">
          {errorMessage}
        </div>
      )}

      {focused && suggestions.length > 0 && (
        <div className="absolute left-12 right-0 top-full z-50 mt-1 overflow-hidden rounded-xl border border-slate-200 bg-white p-1 shadow-xl shadow-slate-900/10">
          {suggestions.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                pickContact(item);
              }}
              className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                idx === activeIndex ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-50"
              }`}
            >
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${
                  idx === activeIndex
                    ? "bg-white/15 text-white"
                    : item.source === "erp"
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-slate-100 text-slate-500"
                }`}
              >
                {item.source === "erp" ? (
                  <Building2 className="h-3.5 w-3.5" />
                ) : (
                  <UserRound className="h-3.5 w-3.5" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate font-semibold">{item.name || item.email}</span>
                  {item.source === "erp" && (
                    <span
                      className={`rounded px-1 text-[10px] ${
                        idx === activeIndex ? "bg-white/20 text-white" : "bg-emerald-50 text-emerald-700"
                      }`}
                    >
                      ERP 客户
                    </span>
                  )}
                </span>
                <span
                  className={`block truncate text-[11px] ${
                    idx === activeIndex ? "text-slate-300" : "text-slate-400"
                  }`}
                >
                  {item.email}
                  {item.company ? ` · ${item.company}` : ""}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
