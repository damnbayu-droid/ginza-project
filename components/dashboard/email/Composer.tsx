'use client';

import { useCallback, useEffect, useRef, useState } from "react";
import {
  X, Minus, Maximize2, Minimize2, Paperclip, Send, Trash2, FileText, Loader2, CalendarClock, ChevronDown, Undo2,
} from "lucide-react";
import RichEditor from "./RichEditor";
import AddressInput from "./AddressInput";
import { sanitizeEmailHtml } from "./sanitize";
import {
  api, EMAIL_RE, escapeHtml, fileSize, fmtAddr, fullTime, textToHtml,
  type Attachment, type ComposeMode, type ComposePayload, type FullMessage, type Settings, type Template,
} from "./types";

export type ComposeContext = { key: number; mode: ComposeMode; original?: FullMessage | null; draft?: FullMessage | null };

const MAX_FILE = 4 * 1024 * 1024;
const UNDO_SECONDS = 5;
const AUTOSAVE_MS = 15_000;

const TITLES: Record<ComposeMode, string> = {
  new: "Pesan baru",
  reply: "Balas",
  replyAll: "Balas semua",
  forward: "Teruskan",
  draft: "Draf",
};

function withPrefix(subject: string, p: "Re" | "Fwd") {
  const s = (subject || "").trim();
  const re = p === "Re" ? /^(re|bls|balas)\s*:/i : /^(fwd?|tr|terusan)\s*:/i;
  return re.test(s) ? s : `${p}: ${s || "(tanpa subjek)"}`;
}

function signatureBlock(settings: Settings) {
  if (!settings.autoSignature || !settings.signatureHtml.trim()) return "";
  return `<br><div class="gmail_signature">-- <br>${sanitizeEmailHtml(settings.signatureHtml, { allowRemoteImages: true })}</div>`;
}

const quoteBody = (o: FullMessage) =>
  o.html_body?.trim() ? sanitizeEmailHtml(o.html_body) : textToHtml(o.text_body || "");

const toLocalInput = (d: Date) => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

type Initial = {
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  html: string;
  attachments: Attachment[];
  draftId: string | null;
  replyTo: string | null;
  forwardOf: string | null;
  originalAttachments: Attachment[];
};

function buildInitial(ctx: ComposeContext, settings: Settings): Initial {
  const own = new Set(settings.aliases.map((a) => a.toLowerCase()));
  const fallbackFrom = own.has(settings.defaultFrom.toLowerCase()) ? settings.defaultFrom.toLowerCase() : settings.aliases[0] || "";
  const pickFrom = (m?: string | null) => (m && own.has(m.toLowerCase()) ? m.toLowerCase() : fallbackFrom);
  const uniq = (list: string[], exclude: string[] = []) =>
    Array.from(new Set(list.map((a) => a.trim().toLowerCase()).filter((a) => a && !own.has(a) && !exclude.includes(a))));
  const sig = signatureBlock(settings);
  const base: Initial = {
    from: fallbackFrom, to: [], cc: [], bcc: [], subject: "", html: `<p><br></p>${sig}`,
    attachments: [], draftId: null, replyTo: null, forwardOf: null, originalAttachments: [],
  };
  const o = ctx.original;

  if (ctx.mode === "draft" && ctx.draft) {
    const d = ctx.draft;
    return {
      ...base,
      from: pickFrom(d.from_address),
      to: d.to_addresses.map((a) => a.address),
      cc: d.cc_addresses.map((a) => a.address),
      bcc: (d.bcc_addresses || []).map((a) => a.address),
      subject: d.subject,
      html: sanitizeEmailHtml(d.html_body || textToHtml(d.text_body || ""), { allowRemoteImages: true }) || "<p><br></p>",
      attachments: d.attachments || [],
      draftId: d.id,
    };
  }

  if (o && (ctx.mode === "reply" || ctx.mode === "replyAll")) {
    let to: string[];
    let cc: string[] = [];
    if (o.direction === "inbound") {
      to = uniq([o.reply_to?.[0]?.address || o.from_address]);
      if (ctx.mode === "replyAll") cc = uniq([...o.to_addresses, ...o.cc_addresses].map((a) => a.address), to);
    } else {
      to = uniq(o.to_addresses.map((a) => a.address));
      if (ctx.mode === "replyAll") cc = uniq(o.cc_addresses.map((a) => a.address), to);
    }
    const who = escapeHtml(fmtAddr({ address: o.from_address, name: o.from_name || undefined }));
    return {
      ...base,
      from: pickFrom(o.direction === "inbound" ? o.mailbox : o.from_address),
      to,
      cc,
      subject: withPrefix(o.subject, "Re"),
      html: `<p><br></p>${sig}<br><div class="gmail_quote"><div>Pada ${escapeHtml(fullTime(o.received_at))}, ${who} menulis:</div><blockquote class="gmail_quote" type="cite" style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">${quoteBody(o)}</blockquote></div>`,
      replyTo: o.id,
    };
  }

  if (o && ctx.mode === "forward") {
    const lines = [
      "---------- Pesan terusan ----------",
      `Dari: ${fmtAddr({ address: o.from_address, name: o.from_name || undefined })}`,
      `Tanggal: ${fullTime(o.received_at)}`,
      `Subjek: ${o.subject}`,
      `Kepada: ${o.to_addresses.map(fmtAddr).join(", ")}`,
      ...(o.cc_addresses.length ? [`Cc: ${o.cc_addresses.map(fmtAddr).join(", ")}`] : []),
    ].map(escapeHtml).join("<br>");
    return {
      ...base,
      from: pickFrom(o.direction === "inbound" ? o.mailbox : o.from_address),
      subject: withPrefix(o.subject, "Fwd"),
      html: `<p><br></p>${sig}<br><div class="gmail_quote"><div>${lines}</div><br>${quoteBody(o)}</div>`,
      forwardOf: o.id,
      originalAttachments: (o.attachments || []).filter((a) => !a.inline),
    };
  }

  return base;
}

export default function Composer({
  ctx,
  settings,
  templates,
  contacts,
  onClose,
  onSent,
  notify,
}: {
  ctx: ComposeContext;
  settings: Settings;
  templates: Template[];
  contacts: string[];
  onClose: (info: { savedDraft: boolean; discarded?: boolean }) => void;
  onSent: (info: { scheduled: boolean }) => void;
  notify: (msg: string, tone?: "error") => void;
}) {
  const [init] = useState(() => buildInitial(ctx, settings));
  const [from, setFrom] = useState(init.from);
  const [to, setTo] = useState(init.to);
  const [cc, setCc] = useState(init.cc);
  const [bcc, setBcc] = useState(init.bcc);
  const [showCc, setShowCc] = useState(init.cc.length > 0);
  const [showBcc, setShowBcc] = useState(init.bcc.length > 0);
  const [subject, setSubject] = useState(init.subject);
  const [html, setHtml] = useState(init.html);
  const [editorSeed, setEditorSeed] = useState({ html: init.html, key: 0 });
  const [attachments, setAttachments] = useState<Attachment[]>(init.attachments);
  const [uploading, setUploading] = useState<string[]>([]);
  const [includeOriginal, setIncludeOriginal] = useState(true);
  const [scheduledAt, setScheduledAt] = useState("");
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleOptions, setScheduleOptions] = useState<{ label: string; value: string }[]>([]);
  const [minSchedule, setMinSchedule] = useState("");
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [size, setSize] = useState<"normal" | "max" | "min">("normal");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [savedAt, setSavedAt] = useState("");
  const [dragOver, setDragOver] = useState(false);

  const draftIdRef = useRef<string | null>(init.draftId);
  const dirtyRef = useRef(false);
  const savingRef = useRef<Promise<unknown> | null>(null);
  const lockedRef = useRef(false); // true saat kirim/buang -> autosave berhenti
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const latestRef = useRef<ComposePayload | null>(null);
  const sendNowRef = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    latestRef.current = {
      draftId: draftIdRef.current,
      from,
      to,
      cc: showCc ? cc : [],
      bcc: showBcc ? bcc : [],
      subject,
      html,
      attachments,
      replyToMessageId: init.replyTo,
      forwardOfMessageId: init.forwardOf,
      includeOriginalAttachments: includeOriginal,
      scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : null,
    };
  });

  const touch = () => { dirtyRef.current = true; };

  const saveDraft = useCallback(async (silent: boolean) => {
    if (lockedRef.current || !latestRef.current) return false;
    if (savingRef.current) await savingRef.current.catch(() => {});
    dirtyRef.current = false;
    const p = api<{ message: { id: string } }>("/api/admin/email/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "draft", ...latestRef.current, draftId: draftIdRef.current, scheduledAt: null }),
    });
    savingRef.current = p;
    try {
      const r = await p;
      draftIdRef.current = r.message.id;
      setSavedAt(new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }));
      return true;
    } catch (e) {
      dirtyRef.current = true;
      if (!silent) setError(e instanceof Error ? e.message : "Gagal menyimpan draf");
      return false;
    } finally {
      savingRef.current = null;
    }
  }, []);

  // Simpan otomatis
  useEffect(() => {
    const t = setInterval(() => {
      if (dirtyRef.current && !lockedRef.current) void saveDraft(true);
    }, AUTOSAVE_MS);
    return () => clearInterval(t);
  }, [saveDraft]);

  // Bila composer tertutup paksa saat hitung mundur "urungkan", kirim segera.
  useEffect(() => () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
      void sendNowRef.current?.();
    }
  }, []);

  const doSend = async () => {
    setSending(true);
    try {
      if (savingRef.current) await savingRef.current.catch(() => {});
      const p = latestRef.current!;
      await api("/api/admin/email/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "send", ...p, draftId: draftIdRef.current }),
      });
      onSent({ scheduled: Boolean(p.scheduledAt) });
    } catch (e) {
      lockedRef.current = false;
      setError(e instanceof Error ? e.message : "Gagal mengirim");
      notify("Email gagal dikirim. Periksa pesan galat di jendela tulis.", "error");
    } finally {
      setSending(false);
    }
  };
  useEffect(() => {
    sendNowRef.current = doSend;
  });

  const startSend = () => {
    if (countdown !== null || sending) return;
    setError("");
    const toList = to;
    const all = [...toList, ...(showCc ? cc : []), ...(showBcc ? bcc : [])];
    if (!toList.length) return setError("Isi minimal satu penerima (Kepada).");
    const bad = all.filter((a) => !EMAIL_RE.test(a));
    if (bad.length) return setError(`Alamat tidak valid: ${bad.join(", ")}`);
    if (all.length > 50) return setError("Maksimal 50 penerima per email.");
    if (!subject.trim()) return setError("Subjek wajib diisi.");
    if (uploading.length) return setError("Tunggu unggahan lampiran selesai.");
    if (scheduledAt) {
      const t = new Date(scheduledAt).getTime();
      if (!(t > Date.now() + 60_000)) return setError("Waktu jadwal minimal 1 menit dari sekarang.");
      if (t > Date.now() + 30 * 86_400_000) return setError("Jadwal maksimal 30 hari ke depan.");
    }
    lockedRef.current = true;
    let n = UNDO_SECONDS;
    setCountdown(n);
    timerRef.current = setInterval(() => {
      n -= 1;
      if (n <= 0) {
        if (timerRef.current) clearInterval(timerRef.current);
        timerRef.current = null;
        setCountdown(null);
        void doSend();
      } else setCountdown(n);
    }, 1000);
  };

  const undoSend = () => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    lockedRef.current = false;
    setCountdown(null);
  };

  const close = async () => {
    if (countdown !== null || sending) return;
    if (dirtyRef.current) {
      const ok = await saveDraft(true);
      onClose({ savedDraft: ok });
    } else onClose({ savedDraft: false });
  };

  const discard = async () => {
    if (countdown !== null || sending) return;
    lockedRef.current = true;
    if (savingRef.current) await savingRef.current.catch(() => {});
    if (draftIdRef.current) {
      await api("/api/admin/email", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [draftIdRef.current] }),
      }).catch(() => {});
    }
    onClose({ savedDraft: false, discarded: true });
  };

  const uploadFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    await Promise.all(
      list.map(async (f) => {
        if (f.size > MAX_FILE) {
          setError(`"${f.name}" lebih dari 4 MB. Untuk berkas besar, bagikan lewat tautan (Google Drive, dsb).`);
          return;
        }
        setUploading((u) => [...u, f.name]);
        try {
          const fd = new FormData();
          fd.append("file", f);
          const r = await api<{ attachment: Attachment }>("/api/admin/email/attachments", { method: "POST", body: fd });
          setAttachments((a) => [...a, r.attachment]);
          dirtyRef.current = true;
        } catch (e) {
          setError(`Gagal mengunggah "${f.name}": ${e instanceof Error ? e.message : "galat"}`);
        } finally {
          setUploading((u) => {
            const i = u.indexOf(f.name);
            return i < 0 ? u : [...u.slice(0, i), ...u.slice(i + 1)];
          });
        }
      })
    );
  };

  const applyTemplate = (t: Template) => {
    const body = sanitizeEmailHtml(t.body_html, { allowRemoteImages: true });
    const next = `${body}${html.replace(/^<p><br><\/p>/, "")}`;
    setHtml(next);
    setEditorSeed((s) => ({ html: next, key: s.key + 1 }));
    if (!subject.trim() && t.subject) setSubject(t.subject);
    dirtyRef.current = true;
    setTemplatesOpen(false);
  };

  const openSchedule = () => {
    const now = new Date();
    const at = (days: number, h: number) => {
      const d = new Date(now);
      d.setDate(d.getDate() + days);
      d.setHours(h, 0, 0, 0);
      return d;
    };
    const daysToMonday = ((8 - now.getDay()) % 7) || 7;
    const opts = [
      { label: "Besok pagi (08.00)", d: at(1, 8) },
      { label: "Besok siang (13.00)", d: at(1, 13) },
      { label: "Senin pagi (08.00)", d: at(daysToMonday, 8) },
    ];
    if (now.getHours() < 16) opts.unshift({ label: "Sore ini (17.00)", d: at(0, 17) });
    setScheduleOptions(opts.map((o) => ({ label: o.label, value: toLocalInput(o.d) })));
    setMinSchedule(toLocalInput(new Date(now.getTime() + 2 * 60_000)));
    setScheduleOpen((v) => !v);
    setTemplatesOpen(false);
  };

  const totalSize =
    attachments.reduce((n, a) => n + (a.size || 0), 0) +
    (includeOriginal ? init.originalAttachments.reduce((n, a) => n + (a.size || 0), 0) : 0);

  const frame =
    size === "max"
      ? "fixed z-50 inset-0 sm:inset-6"
      : size === "min"
        ? "fixed z-50 bottom-0 right-2 sm:right-6 w-72"
        : "fixed z-50 inset-0 sm:inset-auto sm:bottom-4 sm:right-4 sm:w-[min(720px,calc(100vw-2rem))] sm:h-[min(760px,calc(100vh-2rem))]";

  return (
    <>
      {size === "max" && <div className="fixed inset-0 z-40 bg-black/50" onClick={() => setSize("normal")} />}
      <div
        className={`${frame} flex flex-col rounded-none sm:rounded-2xl border border-bento-border bg-bento-surface shadow-2xl overflow-hidden`}
        role="dialog"
        aria-label={TITLES[ctx.mode]}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            if (scheduleOpen || templatesOpen) { setScheduleOpen(false); setTemplatesOpen(false); }
            else void close();
          }
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            startSend();
          }
        }}
        onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragOver(true); } }}
        onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOver(false); }}
        onDrop={(e) => {
          if (e.dataTransfer.files.length) {
            e.preventDefault();
            setDragOver(false);
            void uploadFiles(e.dataTransfer.files);
          }
        }}
      >
        {/* Kepala */}
        <div
          className="flex items-center gap-2 px-4 py-2.5 bg-bento-surface-lighter border-b border-bento-border cursor-default select-none"
          onDoubleClick={() => setSize((s) => (s === "min" ? "normal" : "min"))}
        >
          <span className="text-sm font-semibold text-bento-text-primary truncate flex-1">
            {size === "min" && subject ? subject : TITLES[ctx.mode]}
          </span>
          {savedAt && size !== "min" && <span className="text-[11px] text-bento-text-secondary hidden sm:inline">Draf tersimpan {savedAt}</span>}
          <button type="button" onClick={() => setSize((s) => (s === "min" ? "normal" : "min"))} className="p-1 rounded-md text-bento-text-secondary hover:text-bento-text-primary hover:bg-bento-surface cursor-pointer" aria-label="Perkecil">
            <Minus className="w-4 h-4" />
          </button>
          <button type="button" onClick={() => setSize((s) => (s === "max" ? "normal" : "max"))} className="hidden sm:block p-1 rounded-md text-bento-text-secondary hover:text-bento-text-primary hover:bg-bento-surface cursor-pointer" aria-label="Perbesar">
            {size === "max" ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
          <button type="button" onClick={() => void close()} className="p-1 rounded-md text-bento-text-secondary hover:text-bento-text-primary hover:bg-bento-surface cursor-pointer" aria-label="Tutup (simpan draf)" title="Tutup — otomatis disimpan ke Draf">
            <X className="w-4 h-4" />
          </button>
        </div>

        {size !== "min" && (
          <>
            <div className="flex-1 min-h-0 overflow-y-auto relative">
              {dragOver && (
                <div className="absolute inset-0 z-20 m-2 rounded-xl border-2 border-dashed border-bento-accent bg-bento-surface/90 flex items-center justify-center text-sm text-bento-text-primary pointer-events-none">
                  Lepaskan berkas untuk melampirkan
                </div>
              )}

              {/* Pengirim */}
              <div className="flex items-center gap-2 px-3 py-2 border-b border-bento-border">
                <span className="text-xs text-bento-text-secondary w-14 shrink-0">Dari</span>
                <select
                  value={from}
                  onChange={(e) => { setFrom(e.target.value); touch(); }}
                  className="flex-1 min-w-0 bg-transparent text-sm text-bento-text-primary outline-none cursor-pointer"
                >
                  {settings.aliases.map((a) => (
                    <option key={a} value={a} className="bg-bento-surface">{settings.displayName} &lt;{a}&gt;</option>
                  ))}
                </select>
                <div className="flex gap-1 text-xs">
                  {!showCc && <button type="button" onClick={() => setShowCc(true)} className="px-1.5 py-0.5 rounded text-bento-text-secondary hover:text-bento-text-primary cursor-pointer">Cc</button>}
                  {!showBcc && <button type="button" onClick={() => setShowBcc(true)} className="px-1.5 py-0.5 rounded text-bento-text-secondary hover:text-bento-text-primary cursor-pointer">Bcc</button>}
                </div>
              </div>

              <AddressInput label="Kepada" value={to} onChange={(v) => { setTo(v); touch(); }} contacts={contacts} autoFocus={ctx.mode === "new" || ctx.mode === "forward"} />
              {showCc && <AddressInput label="Cc" value={cc} onChange={(v) => { setCc(v); touch(); }} contacts={contacts} />}
              {showBcc && <AddressInput label="Bcc" value={bcc} onChange={(v) => { setBcc(v); touch(); }} contacts={contacts} />}

              <div className="flex items-center gap-2 px-3 py-2 border-b border-bento-border">
                <span className="text-xs text-bento-text-secondary w-14 shrink-0">Subjek</span>
                <input
                  value={subject}
                  onChange={(e) => { setSubject(e.target.value); touch(); }}
                  maxLength={300}
                  className="flex-1 min-w-0 bg-transparent text-sm text-bento-text-primary outline-none"
                  aria-label="Subjek"
                />
              </div>

              <div className="p-3">
                <RichEditor
                  initialHtml={editorSeed.html}
                  resetKey={`${ctx.key}-${editorSeed.key}`}
                  onChange={(v) => { setHtml(v); touch(); }}
                  onSubmitShortcut={startSend}
                  minHeight={size === "max" ? 360 : 200}
                />
              </div>

              {/* Lampiran */}
              {(attachments.length > 0 || uploading.length > 0 || init.originalAttachments.length > 0) && (
                <div className="px-3 pb-3 space-y-2">
                  {init.originalAttachments.length > 0 && (
                    <label className="flex items-center gap-2 text-xs text-bento-text-secondary cursor-pointer">
                      <input type="checkbox" checked={includeOriginal} onChange={(e) => { setIncludeOriginal(e.target.checked); touch(); }} />
                      Sertakan {init.originalAttachments.length} lampiran asli
                      <span className="opacity-70">({init.originalAttachments.map((a) => a.filename).join(", ")})</span>
                    </label>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {attachments.map((a) => (
                      <span key={a.path} className="inline-flex items-center gap-1.5 pl-2.5 pr-1 py-1 rounded-lg border border-bento-border bg-bento-surface-lighter text-xs text-bento-text-primary max-w-full">
                        <Paperclip className="w-3 h-3 shrink-0 text-bento-text-secondary" />
                        <span className="truncate max-w-[200px]">{a.filename}</span>
                        <span className="text-bento-text-secondary">{fileSize(a.size)}</span>
                        <button type="button" onClick={() => { setAttachments((l) => l.filter((x) => x.path !== a.path)); touch(); }} className="p-0.5 rounded hover:bg-black/20 cursor-pointer" aria-label={`Hapus lampiran ${a.filename}`}>
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                    {uploading.map((name, i) => (
                      <span key={`${name}-${i}`} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-dashed border-bento-border text-xs text-bento-text-secondary">
                        <Loader2 className="w-3 h-3 animate-spin" /> {name}
                      </span>
                    ))}
                  </div>
                  {totalSize > 0 && <p className="text-[11px] text-bento-text-secondary">Total lampiran {fileSize(totalSize)} (maks. 35 MB)</p>}
                </div>
              )}
            </div>

            {error && (
              <div className="mx-3 mb-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300 flex items-start gap-2">
                <span className="flex-1">{error}</span>
                <button type="button" onClick={() => setError("")} className="cursor-pointer" aria-label="Tutup galat"><X className="w-3.5 h-3.5" /></button>
              </div>
            )}

            {/* Kaki */}
            <div className="relative flex flex-wrap items-center gap-2 px-3 py-2.5 border-t border-bento-border bg-bento-surface">
              {countdown !== null ? (
                <div className="flex items-center gap-3 flex-1">
                  <Loader2 className="w-4 h-4 animate-spin text-bento-accent" />
                  <span className="text-sm text-bento-text-primary">
                    {scheduledAt ? "Menjadwalkan" : "Mengirim"} dalam {countdown} dtk…
                  </span>
                  <button type="button" onClick={undoSend} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-bento-border text-xs font-medium text-bento-text-primary hover:bg-bento-surface-lighter cursor-pointer">
                    <Undo2 className="w-3.5 h-3.5" /> Urungkan
                  </button>
                </div>
              ) : (
                <>
                  <div className="inline-flex rounded-lg overflow-hidden">
                    <button
                      type="button"
                      onClick={startSend}
                      disabled={sending}
                      className="inline-flex items-center gap-1.5 px-4 py-2 bg-bento-accent text-white text-sm font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                      title="Kirim (Ctrl/⌘ + Enter)"
                    >
                      {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : scheduledAt ? <CalendarClock className="w-4 h-4" /> : <Send className="w-4 h-4" />}
                      {scheduledAt ? "Jadwalkan" : "Kirim"}
                    </button>
                    <button
                      type="button"
                      onClick={openSchedule}
                      disabled={sending}
                      className="px-2 bg-bento-accent text-white border-l border-white/20 hover:opacity-90 disabled:opacity-50 cursor-pointer"
                      aria-label="Jadwalkan kirim"
                      title="Jadwalkan kirim"
                    >
                      <ChevronDown className="w-4 h-4" />
                    </button>
                  </div>
                  {scheduledAt && (
                    <span className="inline-flex items-center gap-1 text-xs text-amber-300">
                      {new Date(scheduledAt).toLocaleString("id-ID", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                      <button type="button" onClick={() => setScheduledAt("")} className="p-0.5 rounded hover:bg-black/20 cursor-pointer" aria-label="Batalkan jadwal"><X className="w-3 h-3" /></button>
                    </span>
                  )}

                  <input ref={fileRef} type="file" multiple hidden onChange={(e) => { if (e.target.files) void uploadFiles(e.target.files); e.target.value = ""; }} />
                  <button type="button" onClick={() => fileRef.current?.click()} className="p-2 rounded-lg text-bento-text-secondary hover:text-bento-text-primary hover:bg-bento-surface-lighter cursor-pointer" title="Lampirkan berkas (maks. 4 MB per berkas)" aria-label="Lampirkan berkas">
                    <Paperclip className="w-4 h-4" />
                  </button>
                  <button type="button" onClick={() => { setTemplatesOpen((v) => !v); setScheduleOpen(false); }} className="p-2 rounded-lg text-bento-text-secondary hover:text-bento-text-primary hover:bg-bento-surface-lighter cursor-pointer" title="Sisipkan template" aria-label="Sisipkan template">
                    <FileText className="w-4 h-4" />
                  </button>
                  <div className="flex-1" />
                  <button type="button" onClick={() => void saveDraft(false)} className="px-3 py-1.5 rounded-lg text-xs text-bento-text-secondary hover:text-bento-text-primary hover:bg-bento-surface-lighter cursor-pointer">
                    Simpan draf
                  </button>
                  <button type="button" onClick={() => void discard()} className="p-2 rounded-lg text-bento-text-secondary hover:text-rose-400 hover:bg-bento-surface-lighter cursor-pointer" title="Buang draf" aria-label="Buang draf">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </>
              )}

              {scheduleOpen && (
                <div className="absolute bottom-full left-3 mb-2 z-30 w-72 rounded-xl border border-bento-border bg-bento-surface shadow-2xl p-2">
                  <p className="px-2 py-1 text-xs font-semibold text-bento-text-secondary">Jadwalkan kirim (WITA/zona waktu perangkat)</p>
                  {scheduleOptions.map((o) => (
                    <button
                      key={o.label}
                      type="button"
                      onClick={() => { setScheduledAt(o.value); setScheduleOpen(false); }}
                      className="block w-full text-left px-2 py-1.5 rounded-lg text-sm text-bento-text-primary hover:bg-bento-surface-lighter cursor-pointer"
                    >
                      {o.label}
                      <span className="block text-[11px] text-bento-text-secondary">{new Date(o.value).toLocaleString("id-ID", { weekday: "long", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                    </button>
                  ))}
                  <div className="border-t border-bento-border mt-1 pt-2 px-2 pb-1">
                    <label className="text-[11px] text-bento-text-secondary">Pilih tanggal & jam</label>
                    <input
                      type="datetime-local"
                      min={minSchedule}
                      value={scheduledAt}
                      onChange={(e) => setScheduledAt(e.target.value)}
                      className="mt-1 w-full px-2 py-1.5 rounded-lg bg-bento-bg border border-bento-border text-sm text-bento-text-primary outline-none"
                    />
                  </div>
                </div>
              )}

              {templatesOpen && (
                <div className="absolute bottom-full left-3 sm:left-40 mb-2 z-30 w-72 max-h-72 overflow-y-auto rounded-xl border border-bento-border bg-bento-surface shadow-2xl p-2">
                  <p className="px-2 py-1 text-xs font-semibold text-bento-text-secondary">Template / balasan cepat</p>
                  {templates.length === 0 && (
                    <p className="px-2 py-2 text-xs text-bento-text-secondary">Belum ada template. Buat di tab Pengaturan Email Master.</p>
                  )}
                  {templates.map((t) => (
                    <button key={t.id} type="button" onClick={() => applyTemplate(t)} className="block w-full text-left px-2 py-1.5 rounded-lg text-sm text-bento-text-primary hover:bg-bento-surface-lighter cursor-pointer">
                      {t.name}
                      {t.subject && <span className="block text-[11px] text-bento-text-secondary truncate">{t.subject}</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </>
  );
}
