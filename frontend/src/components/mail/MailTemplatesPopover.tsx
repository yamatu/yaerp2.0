"use client";

import { useEffect, useRef, useState } from "react";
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
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setCustomTemplates(loadCustomTemplates());
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
        setCreating(false);
      }
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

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

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((curr) => !curr)}
        className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition sm:h-8 ${
          open
            ? "border-slate-900 bg-slate-900 text-white"
            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
        }`}
        title="插入常用商务邮件模板（阿里企业邮箱标准）"
      >
        <FileText className="h-3.5 w-3.5" />
        常用模板
      </button>

      {open && (
        <div className="absolute left-0 top-full z-50 mt-1.5 w-[min(360px,calc(100vw-24px))] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl shadow-slate-900/10">
          <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2.5">
            <span className="text-xs font-semibold text-slate-900">
              外贸商务邮件模板
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setCreating((curr) => !curr)}
                className="inline-flex h-6 items-center gap-1 rounded-md border border-slate-200 px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
              >
                <Plus className="h-3 w-3" />
                {creating ? "返回列表" : "新建模板"}
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {creating ? (
            <div className="space-y-2 p-3">
              <input
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                placeholder="模板名称（如：样品寄送通知）"
                className="h-8 w-full rounded-lg border border-slate-200 px-2.5 text-xs outline-none focus:border-slate-400"
              />
              <input
                value={draftSubject}
                onChange={(e) => setDraftSubject(e.target.value)}
                placeholder="默认主题（可选）"
                className="h-8 w-full rounded-lg border border-slate-200 px-2.5 text-xs outline-none focus:border-slate-400"
              />
              <textarea
                value={draftBody}
                onChange={(e) => setDraftBody(e.target.value)}
                rows={5}
                placeholder="模板正文内容..."
                className="w-full rounded-lg border border-slate-200 p-2.5 text-xs leading-5 outline-none focus:border-slate-400"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCreating(false)}
                  className="h-7 rounded-md border border-slate-200 px-2.5 text-xs text-slate-600 hover:bg-slate-50"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={handleSaveCustom}
                  disabled={!draftName.trim() || !draftBody.trim()}
                  className="h-7 rounded-md bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
                >
                  保存模板
                </button>
              </div>
            </div>
          ) : (
            <div className="app-scroll max-h-72 divide-y divide-slate-100 overflow-y-auto p-1">
              {allTemplates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="group flex items-start gap-2 rounded-lg px-2.5 py-2 transition hover:bg-slate-50"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelect(tpl);
                      setOpen(false);
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-slate-900">
                        {tpl.name}
                      </span>
                      <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                        {tpl.category}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-slate-400">
                      {tpl.subject || tpl.body.slice(0, 60)}
                    </div>
                  </button>
                  {!tpl.builtin && (
                    <button
                      type="button"
                      onClick={() => handleDeleteCustom(tpl.id)}
                      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 opacity-0 hover:bg-rose-50 hover:text-rose-600 group-hover:opacity-100"
                      title="删除模板"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
