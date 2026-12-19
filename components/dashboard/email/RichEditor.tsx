'use client';

import { useEffect, useRef, useState } from "react";
import {
  Bold, Italic, Underline, Strikethrough, List, ListOrdered, Quote, Link2, Unlink, RemoveFormatting, Undo2, Redo2, Check, X,
} from "lucide-react";

const TOOLS: { icon: typeof Bold; title: string; cmd: string; value?: string }[] = [
  { icon: Bold, title: "Tebal (Ctrl+B)", cmd: "bold" },
  { icon: Italic, title: "Miring (Ctrl+I)", cmd: "italic" },
  { icon: Underline, title: "Garis bawah (Ctrl+U)", cmd: "underline" },
  { icon: Strikethrough, title: "Coret", cmd: "strikeThrough" },
  { icon: List, title: "Daftar poin", cmd: "insertUnorderedList" },
  { icon: ListOrdered, title: "Daftar bernomor", cmd: "insertOrderedList" },
  { icon: Quote, title: "Kutipan", cmd: "formatBlock", value: "blockquote" },
  { icon: Link2, title: "Sisipkan tautan", cmd: "link" },
  { icon: Unlink, title: "Hapus tautan", cmd: "unlink" },
  { icon: RemoveFormatting, title: "Hapus format", cmd: "removeFormat" },
  { icon: Undo2, title: "Urungkan", cmd: "undo" },
  { icon: Redo2, title: "Ulangi", cmd: "redo" },
];

/**
 * Editor teks kaya ringan (contentEditable + execCommand) utk Email Master.
 * `resetKey` berubah -> isi editor diganti `initialHtml` (mis. buka balasan baru).
 */
export default function RichEditor({
  initialHtml,
  resetKey,
  onChange,
  placeholder = "Tulis pesan...",
  minHeight = 220,
  onSubmitShortcut,
}: {
  initialHtml: string;
  resetKey: string | number;
  onChange: (html: string) => void;
  placeholder?: string;
  minHeight?: number;
  onSubmitShortcut?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const savedRange = useRef<Range | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("https://");
  const [empty, setEmpty] = useState(!initialHtml);

  useEffect(() => {
    if (ref.current) {
      ref.current.innerHTML = initialHtml;
      setEmpty(!ref.current.textContent?.trim() && !ref.current.querySelector("img"));
    }
    // initialHtml sengaja tidak jadi dependensi: hanya dimuat ulang saat resetKey berubah
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  const emit = () => {
    if (!ref.current) return;
    setEmpty(!ref.current.textContent?.trim() && !ref.current.querySelector("img"));
    onChange(ref.current.innerHTML);
  };

  const exec = (cmd: string, value?: string) => {
    ref.current?.focus();
    document.execCommand(cmd, false, value);
    emit();
  };

  const openLink = () => {
    const sel = window.getSelection();
    savedRange.current = sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
    setLinkUrl("https://");
    setLinkOpen(true);
  };

  const applyLink = () => {
    const url = linkUrl.trim();
    setLinkOpen(false);
    if (!/^(https?:\/\/|mailto:)/i.test(url)) return;
    ref.current?.focus();
    const sel = window.getSelection();
    if (savedRange.current && sel) {
      sel.removeAllRanges();
      sel.addRange(savedRange.current);
    }
    if (sel && sel.toString()) document.execCommand("createLink", false, url);
    else document.execCommand("insertHTML", false, `<a href="${url.replace(/"/g, "&quot;")}">${url.replace(/</g, "&lt;")}</a>`);
    emit();
  };

  const runTool = (cmd: string, value?: string) => {
    if (cmd === "link") openLink();
    else exec(cmd, value);
  };

  return (
    <div className="rounded-xl border border-bento-border bg-bento-bg overflow-hidden">
      <div className="flex flex-wrap items-center gap-0.5 px-2 py-1.5 border-b border-bento-border bg-bento-surface">
        {TOOLS.map(({ icon: Icon, title, cmd, value }) => (
          <button
            key={title}
            type="button"
            title={title}
            aria-label={title}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => runTool(cmd, value)}
            className="p-1.5 rounded-md text-bento-text-secondary hover:text-bento-text-primary hover:bg-bento-surface-lighter cursor-pointer"
          >
            <Icon className="w-3.5 h-3.5" />
          </button>
        ))}
        {linkOpen && (
          <div className="flex items-center gap-1 ml-1">
            <input
              autoFocus
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") { e.preventDefault(); applyLink(); }
                if (e.key === "Escape") setLinkOpen(false);
              }}
              className="w-56 px-2 py-1 text-xs rounded-md bg-bento-bg border border-bento-border text-bento-text-primary outline-none focus:border-bento-accent"
              placeholder="https://..."
            />
            <button type="button" onClick={applyLink} className="p-1 rounded-md text-emerald-400 hover:bg-bento-surface-lighter cursor-pointer" aria-label="Pasang tautan"><Check className="w-3.5 h-3.5" /></button>
            <button type="button" onClick={() => setLinkOpen(false)} className="p-1 rounded-md text-bento-text-secondary hover:bg-bento-surface-lighter cursor-pointer" aria-label="Batal"><X className="w-3.5 h-3.5" /></button>
          </div>
        )}
      </div>
      <div className="relative">
        {empty && (
          <div className="absolute left-4 top-3 text-sm text-bento-text-secondary/60 pointer-events-none select-none">{placeholder}</div>
        )}
        <div
          ref={ref}
          contentEditable
          suppressContentEditableWarning
          onInput={emit}
          onBlur={emit}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && onSubmitShortcut) {
              e.preventDefault();
              onSubmitShortcut();
            }
          }}
          style={{ minHeight }}
          className="email-editor px-4 py-3 text-sm leading-relaxed text-bento-text-primary outline-none overflow-y-auto max-h-[50vh] [&_a]:text-sky-400 [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-bento-border [&_blockquote]:pl-3 [&_blockquote]:text-bento-text-secondary [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5"
        />
      </div>
    </div>
  );
}
