"use client";

import { useEffect, useState } from "react";
import { Loader2, Maximize2, Reply, Send } from "lucide-react";

interface MailQuickReplyBoxProps {
  recipientLabel: string;
  hasMultipleRecipients: boolean;
  sending: boolean;
  onSend: (text: string, replyAll: boolean) => Promise<boolean>;
  onExpandFullCompose: (draftText: string, replyAll: boolean) => void;
}

/**
 * Alibaba Enterprise Mail-style inline quick-reply bar pinned at the bottom of the reading pane.
 */
export default function MailQuickReplyBox({
  recipientLabel,
  hasMultipleRecipients,
  sending,
  onSend,
  onExpandFullCompose,
}: MailQuickReplyBoxProps) {
  const [expanded, setExpanded] = useState(false);
  const [replyAll, setReplyAll] = useState(false);
  const [text, setText] = useState("");

  useEffect(() => {
    setExpanded(false);
    setReplyAll(false);
    setText("");
  }, [recipientLabel]);

  const submit = async () => {
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    const ok = await onSend(trimmed, replyAll);
    if (ok) {
      setText("");
      setExpanded(false);
    }
  };

  if (!expanded) {
    return (
      <div className="hidden shrink-0 border-t border-slate-200/80 bg-[#F8F9FB] px-5 py-2.5 md:block">
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="flex h-9 w-full items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-left text-xs text-slate-400 transition hover:border-slate-300 hover:text-slate-600"
        >
          <Reply className="h-3.5 w-3.5 text-slate-400" />
          <span className="truncate">快捷回复给 {recipientLabel}...</span>
        </button>
      </div>
    );
  }

  return (
    <div className="hidden shrink-0 border-t border-slate-200 bg-[#F8F9FB] px-5 py-3 md:block">
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs focus-within:border-slate-400">
        <div className="flex items-center justify-between border-b border-slate-100 px-3 py-1.5 text-[11px] text-slate-500">
          <div className="flex items-center gap-2">
            <span className="font-medium text-slate-700">
              {replyAll ? "快捷回复全部" : `快捷回复：${recipientLabel}`}
            </span>
            {hasMultipleRecipients && (
              <button
                type="button"
                onClick={() => setReplyAll((curr) => !curr)}
                className="rounded border border-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-50"
              >
                {replyAll ? "仅回复发件人" : "改为回复全部"}
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              onExpandFullCompose(text, replyAll);
              setExpanded(false);
              setText("");
            }}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-blue-700 hover:bg-blue-50"
            title="带当前输入内容切换到完整写信窗口"
          >
            <Maximize2 className="h-3 w-3" />
            完整写信
          </button>
        </div>
        <textarea
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
              e.preventDefault();
              void submit();
            } else if (e.key === "Escape" && !text.trim()) {
              setExpanded(false);
            }
          }}
          rows={3}
          placeholder="输入快捷回复内容（Ctrl / ⌘ + Enter 发送）..."
          className="w-full resize-none px-3 py-2 text-sm leading-6 text-slate-800 outline-none"
        />
        <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/70 px-3 py-1.5">
          <span className="text-[11px] text-slate-400">
            自动附带原邮件引用与默认签名
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setExpanded(false)}
              disabled={sending}
              className="h-7 rounded-md px-2.5 text-xs text-slate-500 hover:bg-slate-200/70"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => void submit()}
              disabled={sending || !text.trim()}
              className="inline-flex h-7 items-center gap-1.5 rounded-md bg-slate-900 px-3 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-40"
            >
              {sending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              发送
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
