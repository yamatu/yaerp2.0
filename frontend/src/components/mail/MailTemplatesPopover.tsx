"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileText, Plus, Trash2, X } from "lucide-react";

export interface MailTemplateItem {
  id: string;
  name: string;
  category: string;
  subject: string;
  body: string;
  builtin?: boolean;
}

const STORAGE_KEY = "yaerp:mail:custom-templates:v1";

const BUILTIN_TEMPLATES: MailTemplateItem[] = [
  {
    id: "tpl-quote",
    name: "发送形式发票 / 报价单",
    category: "报价",
    subject: "Quotation / Proforma Invoice - [Order No.]",
    body:
      "Dear [Customer Name],\n\n" +
      "Thank you for your inquiry. Please find attached our latest quotation / Proforma Invoice for your review.\n\n" +
      "- Lead time: [7-10] working days after deposit\n" +
      "- Payment term: T/T\n" +
      "- Validity: 15 days\n\n" +
      "Please let us know if you need any adjustments. Looking forward to your confirmation.\n\n" +
      "Best regards,",
    builtin: true,
  },
  {
    id: "tpl-followup",
    name: "外贸询盘跟进",
    category: "跟进",
    subject: "Following up on our quotation - [Product / Order]",
    body:
      "Hi [Customer Name],\n\n" +
      "Hope you are doing well. I'm writing to gently follow up on the quotation we sent earlier.\n\n" +
      "Have you had a chance to review the pricing and specifications? We are happy to provide samples or adjust the packing options to better match your target cost.\n\n" +
      "Best regards,",
    builtin: true,
  },
  {
    id: "tpl-payment-received",
    name: "确认收到货款",
    category: "财务",
    subject: "Payment Received & Production Scheduled - [Order No.]",
    body:
      "Dear [Customer Name],\n\n" +
      "We are pleased to confirm that we have received your payment for [Order No.].\n\n" +
      "Production / stock preparation has been arranged immediately. We will share inspection photos and packing details once ready.\n\n" +
      "Thank you for your trust and cooperation!\n\n" +
      "Best regards,",
    builtin: true,
  },
  {
    id: "tpl-shipment",
    name: "发货通知与运单号",
    category: "物流",
    subject: "Shipment Dispatched & Tracking Details - [Order No.]",
    body:
      "Dear [Customer Name],\n\n" +
      "Your order [Order No.] has been dispatched today. Here are the shipping details:\n\n" +
      "- Carrier: [DHL / UPS / FedEx / Sea Freight]\n" +
      "- Tracking No.: [Tracking Number]\n" +
      "- Cartons / Weight: [Qty] cartons / [Weight] kg\n\n" +
      "Please find the packing list & commercial invoice attached. Feel free to reach out if you need anything.\n\n" +
      "Best regards,",
    builtin: true,
  },
  {
    id: "tpl-payment-reminder",
    name: "尾款 / 付款提醒",
    category: "财务",
    subject: "Ready for Shipment - Balance Payment Reminder [Order No.]",
    body:
      "Dear [Customer Name],\n\n" +
      "Good news! Your order [Order No.] has passed quality inspection and is ready for dispatch.\n\n" +
      "Kindly arrange the balance payment at your earliest convenience and share the bank slip so we can release the shipment right away.\n\n" +
      "Best regards,",
    builtin: true,
  },
];

function loadCustomTemplates(): MailTemplateItem[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCustomTemplates(items: MailTemplateItem[]) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // ignore
  }
}

export default function MailTemplatesPopover({
  onSelect,
}: {
  onSelect: (template: MailTemplateItem) => void;
}) {
  const [open, setOpen] = useState(false);
  const [customTemplates, setCustomTemplates] = useState<MailTemplateItem[]>([]);
  const [creating, setCreating] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [draftSubject, setDraftSubject] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const [popoverStyle, setPopoverStyle] = useState<{ top: number; left: number; width: number }>({
    top: 80,
    left: 16,
    width: 360,
  });

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setCustomTemplates(loadCustomTemplates());
  }, []);

  const updatePosition = useCallback(() => {
    if (typeof window === "undefined") return;
    const mobile = window.innerWidth < 640;
    setIsMobileViewport(mobile);
    if (mobile || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const width = Math.min(380, window.innerWidth - 24);
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
    const estimatedHeight = creating ? 330 : 340;
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const top =
      spaceBelow >= estimatedHeight || spaceBelow >= 200
        ? rect.bottom + 6
        : Math.max(12, rect.top - Math.min(estimatedHeight, rect.top - 12) - 6);
    setPopoverStyle({ top, left, width });
  }, [creating]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, creating, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || panelRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
      setCreating(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        setCreating(false);
      }
    };
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, updatePosition]);

  const allTemplates = [...customTemplates, ...BUILTIN_TEMPLATES];

  const handleSaveCustom = () => {
    if (!draftName.trim() || !draftBody.trim()) return;
    const nextItem: MailTemplateItem = {
      id: `custom-${Date.now()}`,
      name: draftName.trim(),
      category: "自定义",
      subject: draftSubject.trim(),
      body: draftBody.trim(),
    };
    const next = [nextItem, ...customTemplates];
    setCustomTemplates(next);
    saveCustomTemplates(next);
    setDraftName("");
    setDraftSubject("");
    setDraftBody("");
    setCreating(false);
  };

  const handleDeleteCustom = (id: string) => {
    const next = customTemplates.filter((item) => item.id !== id);
    setCustomTemplates(next);
    saveCustomTemplates(next);
  };

  const panelBody = (
    <>
      {isMobileViewport && (
        <div className="flex justify-center pt-2">
          <div className="h-1 w-10 rounded-full bg-slate-200" />
        </div>
      )}
      <div className="flex items-center justify-between border-b border-slate-100 px-3.5 py-2.5">
        <div>
          <span className="text-sm font-semibold text-slate-900 sm:text-xs">
            外贸商务邮件模板
          </span>
          <span className="ml-2 text-[11px] text-slate-400">
            {allTemplates.length} 个可用
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCreating((curr) => !curr)}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 sm:h-6 sm:rounded-md sm:px-2 sm:text-[11px]"
          >
            <Plus className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
            {creating ? "返回列表" : "新建模板"}
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              setCreating(false);
            }}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 sm:h-6 sm:w-6 sm:rounded-md"
            aria-label="关闭模板菜单"
          >
            <X className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
          </button>
        </div>
      </div>

      {creating ? (
        <div className="space-y-2.5 p-3.5 sm:p-3">
          <input
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            placeholder="模板名称（如：样品寄送通知）"
            className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-[#2F567E] sm:h-8 sm:px-2.5 sm:text-xs"
          />
          <input
            value={draftSubject}
            onChange={(e) => setDraftSubject(e.target.value)}
            placeholder="默认主题（可选）"
            className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-[#2F567E] sm:h-8 sm:px-2.5 sm:text-xs"
          />
          <textarea
            value={draftBody}
            onChange={(e) => setDraftBody(e.target.value)}
            rows={5}
            placeholder="模板正文内容..."
            className="w-full rounded-lg border border-slate-200 p-2.5 text-sm leading-5 outline-none focus:border-[#2F567E] sm:text-xs"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-600 hover:bg-slate-50 sm:h-7 sm:rounded-md sm:px-2.5"
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleSaveCustom}
              disabled={!draftName.trim() || !draftBody.trim()}
              className="h-9 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-40 sm:h-7 sm:rounded-md sm:px-3"
            >
              保存模板
            </button>
          </div>
        </div>
      ) : (
        <div className="app-scroll max-h-[60dvh] divide-y divide-slate-100 overflow-y-auto p-1.5 sm:max-h-72 sm:p-1">
          {allTemplates.map((tpl) => (
            <div
              key={tpl.id}
              className="group flex items-center gap-2 rounded-xl px-2.5 py-2.5 transition hover:bg-slate-50 active:bg-sky-50/60 sm:rounded-lg sm:py-2"
            >
              <button
                type="button"
                onClick={() => {
                  onSelect(tpl);
                  setOpen(false);
                  setCreating(false);
                }}
                className="min-w-0 flex-1 text-left"
              >
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-sm font-semibold text-slate-900 sm:text-xs">
                    {tpl.name}
                  </span>
                  <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                    {tpl.category}
                  </span>
                </div>
                <div className="mt-0.5 truncate text-xs text-slate-400 sm:text-[11px]">
                  {tpl.subject || tpl.body.slice(0, 60)}
                </div>
              </button>
              {!tpl.builtin && (
                <button
                  type="button"
                  onClick={() => handleDeleteCustom(tpl.id)}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 sm:h-6 sm:w-6 sm:opacity-0 sm:group-hover:opacity-100"
                  title="删除模板"
                  aria-label="删除模板"
                >
                  <Trash2 className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );

  // Render in a document.body portal so the mobile compose toolbar's
  // `overflow-x-auto` (and resizable desktop modal's `overflow-hidden`) can
  // NEVER clip or hide the template menu.
  const portalContent =
    open && typeof document !== "undefined"
      ? createPortal(
          isMobileViewport ? (
            <div className="fixed inset-0 z-[150] flex items-end bg-slate-950/40 backdrop-blur-[1px]">
              <div
                className="absolute inset-0"
                onClick={() => {
                  setOpen(false);
                  setCreating(false);
                }}
                aria-hidden="true"
              />
              <div
                ref={panelRef}
                role="dialog"
                aria-modal="true"
                aria-label="外贸商务邮件模板"
                className="relative z-10 w-full overflow-hidden rounded-t-2xl border-t border-slate-200 bg-white pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-2xl"
              >
                {panelBody}
              </div>
            </div>
          ) : (
            <div
              ref={panelRef}
              role="dialog"
              aria-label="外贸商务邮件模板"
              style={{
                top: popoverStyle.top,
                left: popoverStyle.left,
                width: popoverStyle.width,
              }}
              className="fixed z-[150] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl shadow-slate-900/15"
            >
              {panelBody}
            </div>
          ),
          document.body,
        )
      : null;

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((curr) => !curr)}
        aria-expanded={open}
        className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition sm:h-8 ${
          open
            ? "border-[#2F567E] bg-[#2F567E] text-white"
            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
        }`}
        title="插入常用商务邮件模板（阿里企业邮箱标准）"
      >
        <FileText className="h-3.5 w-3.5" />
        常用模板
      </button>
      {portalContent}
    </div>
  );
}
