'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Inbox, Mail, Star, Send, CalendarClock, FilePen, Archive, ShieldAlert, Trash2, Mails, Search, RefreshCw, Settings as SettingsIcon,
  Keyboard, Reply, ReplyAll, Forward, Paperclip, Tag, ArrowLeft, ChevronLeft, ChevronRight, Undo2, AlertTriangle,
  CheckCircle2, Download, Code2, Loader2, SquarePen, ArchiveRestore, MailOpen, X, Eye, ShieldCheck,
} from "lucide-react";
import Composer, { type ComposeContext } from "@/components/dashboard/email/Composer";
import EmailBody from "@/components/dashboard/email/EmailBody";
import EmailSettingsView, { type EmailSetup } from "@/components/dashboard/email/EmailSettingsView";
import {
  api, DELIVERY_LABEL, displayName, fileSize, fmtAddr, fullTime, shortTime,
  type ComposeMode, type Counts, type Folder, type FullMessage, type ListItem, type Settings, type Template,
} from "@/components/dashboard/email/types";
import { Badge } from "@/components/dashboard/ui";

type ListResp = {
  messages: ListItem[];
  total: number;
  page: number;
  pageSize: number;
  threadCounts: Record<string, number>;
  counts: Counts;
  mailboxes: string[];
  labels: string[];
};
type Detail = { message: FullMessage; thread: FullMessage[]; attachmentUrls: Record<string, string> };
type Toast = { id: number; msg: string; tone?: "error"; action?: { label: string; run: () => void } };
type Confirm = { title: string; body: string; confirmLabel: string; run: () => Promise<void> | void };

const FOLDERS: { key: Folder; label: string; icon: typeof Inbox; count?: (c: Counts) => number }[] = [
  { key: "inbox", label: "Kotak Masuk", icon: Inbox, count: (c) => c.unread },
  { key: "unread", label: "Belum dibaca", icon: Mail },
  { key: "starred", label: "Berbintang", icon: Star, count: (c) => c.starred },
  { key: "sent", label: "Terkirim", icon: Send },
  { key: "scheduled", label: "Terjadwal", icon: CalendarClock, count: (c) => c.scheduled },
  { key: "drafts", label: "Draf", icon: FilePen, count: (c) => c.drafts },
  { key: "archive", label: "Arsip", icon: Archive },
  { key: "spam", label: "Spam", icon: ShieldAlert, count: (c) => c.spamUnread },
  { key: "trash", label: "Sampah", icon: Trash2 },
  { key: "all", label: "Semua Email", icon: Mails },
];

const EMPTY_TEXT: Record<Folder, string> = {
  inbox: "Kotak masuk kosong. Email ke @mongondowpedia.com akan muncul di sini.",
  unread: "Semua email sudah dibaca.",
  starred: "Belum ada email berbintang.",
  sent: "Belum ada email terkirim.",
  scheduled: "Tidak ada email terjadwal.",
  drafts: "Tidak ada draf.",
  archive: "Arsip kosong.",
  spam: "Tidak ada spam.",
  trash: "Sampah kosong.",
  all: "Belum ada email.",
};

const SHORTCUTS: [string, string][] = [
  ["c", "Tulis email baru"],
  ["/", "Cari"],
  ["j / k", "Email berikut / sebelumnya"],
  ["Enter / o", "Buka email terpilih"],
  ["x", "Centang email terpilih"],
  ["r", "Balas"],
  ["a", "Balas semua"],
  ["f", "Teruskan"],
  ["e", "Arsipkan"],
  ["#", "Pindah ke sampah"],
  ["s", "Beri/hapus bintang"],
  ["Shift + u", "Tandai belum dibaca"],
  ["u / Esc", "Kembali ke daftar"],
  ["g lalu i", "Ke Kotak Masuk"],
  ["⌘/Ctrl + Enter", "Kirim (di jendela tulis)"],
  ["?", "Tampilkan bantuan ini"],
];

const INVERSE: Record<string, string> = { archive: "inbox", trash: "restore", spam: "notspam", notspam: "spam", inbox: "archive" };
const ACTION_DONE: Record<string, string> = {
  archive: "Diarsipkan",
  trash: "Dipindah ke Sampah",
  spam: "Ditandai spam",
  notspam: "Dikembalikan ke Kotak Masuk",
  restore: "Dipulihkan",
  inbox: "Dipindah ke Kotak Masuk",
  read: "Ditandai sudah dibaca",
  unread: "Ditandai belum dibaca",
  star: "Diberi bintang",
  unstar: "Bintang dihapus",
  addLabel: "Label ditambahkan",
  removeLabel: "Label dihapus",
};

function isTyping(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

function initials(name: string) {
  const parts = name.replace(/[<>"@].*$/, "").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || name[0] || "?") + (parts[1]?.[0] || "")).toUpperCase();
}

function ForwardInfo({ m }: { m: FullMessage }) {
  if (m.direction !== "inbound") return null;
  const to = m.forwarded_to || [];
  const st = m.forward_status;
  if (!st && !to.length) return null;
  const ok = st === "ok" || st === "backup_sent";
  return (
    <div className={`flex items-start gap-1.5 text-[11px] ${ok ? "text-emerald-400" : "text-amber-400"}`}>
      {ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-px" /> : <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />}
      <span>
        {st === "backup_sent"
          ? "Diteruskan (cadangan via Resend)"
          : st === "ok"
            ? "Diteruskan"
            : st === "partial"
              ? "Sebagian diteruskan"
              : "Penerusan gagal"}
        {to.length > 0 && ` ke ${to.join(", ")}`}
      </span>
    </div>
  );
}

function DeliveryTimeline({ m }: { m: FullMessage }) {
  if (m.direction !== "outbound" || !m.delivery_events?.length) return null;
  return (
    <ol className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-bento-text-secondary">
      {m.delivery_events.map((ev, i) => (
        <li key={`${ev.type}-${i}`} className="inline-flex items-center gap-1">
          <span className={`w-1.5 h-1.5 rounded-full ${DELIVERY_LABEL[ev.type]?.tone === "danger" ? "bg-rose-400" : DELIVERY_LABEL[ev.type]?.tone === "success" ? "bg-emerald-400" : "bg-bento-text-secondary"}`} />
          {DELIVERY_LABEL[ev.type]?.label || ev.type} · {fullTime(ev.at)}
          {ev.detail && <span className="opacity-70">({ev.detail})</span>}
        </li>
      ))}
    </ol>
  );
}

function MessageCard({
  m,
  urls,
  expanded,
  onToggle,
  trusted,
}: {
  m: FullMessage;
  urls: Record<string, string>;
  expanded: boolean;
  onToggle: () => void;
  trusted: boolean;
}) {
  const [showHeaders, setShowHeaders] = useState(false);
  const name = displayName(m);
  const files = (m.attachments || []).filter((a) => !a.inline || !a.contentId);
  const delivery = m.direction === "outbound" && m.delivery_status ? DELIVERY_LABEL[m.delivery_status] : null;

  return (
    <article className="rounded-2xl border border-bento-border bg-bento-surface overflow-hidden">
      <button type="button" onClick={onToggle} className="w-full flex items-start gap-3 px-4 py-3 text-left hover:bg-bento-surface-lighter/50 cursor-pointer">
        <span className={`w-9 h-9 shrink-0 rounded-full flex items-center justify-center text-xs font-bold ${m.direction === "outbound" ? "bg-bento-accent/20 text-bento-accent" : "bg-sky-500/15 text-sky-300"}`}>
          {initials(name)}
        </span>
        <div className="flex-1 min-w-0">
          <div className="flex items-baseline gap-2 flex-wrap">
            <span className="text-sm font-semibold text-bento-text-primary">{name}</span>
            {m.from_name && <span className="text-xs text-bento-text-secondary truncate">&lt;{m.from_address}&gt;</span>}
            {delivery && <Badge tone={delivery.tone}>{delivery.label}</Badge>}
            {m.source === "contact_form" && <Badge tone="warning">Formulir kontak</Badge>}
          </div>
          {expanded ? (
            <p className="text-xs text-bento-text-secondary mt-0.5 break-words">
              kepada {m.to_addresses.map(fmtAddr).join(", ") || "—"}
              {m.cc_addresses.length > 0 && <> · cc {m.cc_addresses.map(fmtAddr).join(", ")}</>}
              {(m.bcc_addresses || []).length > 0 && <> · bcc {m.bcc_addresses.map(fmtAddr).join(", ")}</>}
            </p>
          ) : (
            <p className="text-xs text-bento-text-secondary mt-0.5 truncate">{m.snippet}</p>
          )}
        </div>
        <div className="text-right shrink-0">
          <p className="text-[11px] text-bento-text-secondary" title={fullTime(m.received_at)}>{shortTime(m.received_at)}</p>
          {files.length > 0 && <Paperclip className="w-3.5 h-3.5 text-bento-text-secondary inline-block mt-1" />}
        </div>
      </button>

      {expanded && (
        <div className="px-4 pb-4 space-y-3">
          <div className="space-y-1">
            <ForwardInfo m={m} />
            <DeliveryTimeline m={m} />
            {m.scheduled_at && m.folder === "scheduled" && (
              <p className="text-[11px] text-amber-300">Dijadwalkan terkirim {fullTime(m.scheduled_at)}</p>
            )}
            {m.truncated && (
              <p className="text-[11px] text-amber-400">Email ini lebih dari 4 MB — isi lengkap & lampiran ada di Gmail penerima terusan.</p>
            )}
            {m.sent_by && m.direction === "outbound" && <p className="text-[11px] text-bento-text-secondary">Dikirim oleh {m.sent_by}</p>}
          </div>

          <EmailBody html={m.html_body} text={m.text_body} attachments={m.attachments || []} attachmentUrls={urls} trustImages={trusted} />

          {files.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {files.map((a) => (
                <div key={a.path} className="flex items-center gap-2 pl-3 pr-1 py-1.5 rounded-xl border border-bento-border bg-bento-surface-lighter max-w-full">
                  <Paperclip className="w-3.5 h-3.5 text-bento-text-secondary shrink-0" />
                  <span className="text-xs text-bento-text-primary truncate max-w-[220px]" title={a.filename}>{a.filename}</span>
                  <span className="text-[11px] text-bento-text-secondary">{fileSize(a.size)}</span>
                  {urls[a.path] && (
                    <a href={urls[a.path]} target="_blank" rel="noopener noreferrer" className="p-1 rounded-md text-bento-text-secondary hover:text-bento-text-primary hover:bg-bento-surface" aria-label={`Lihat ${a.filename}`} title="Lihat">
                      <Eye className="w-3.5 h-3.5" />
                    </a>
                  )}
                  <a href={`/api/admin/email/attachments?path=${encodeURIComponent(a.path)}&download=1`} className="p-1 rounded-md text-bento-text-secondary hover:text-bento-text-primary hover:bg-bento-surface" aria-label={`Unduh ${a.filename}`} title="Unduh">
                    <Download className="w-3.5 h-3.5" />
                  </a>
                </div>
              ))}
            </div>
          )}

          {m.headers && m.headers.length > 0 && (
            <div>
              <button type="button" onClick={() => setShowHeaders((v) => !v)} className="inline-flex items-center gap-1 text-[11px] text-bento-text-secondary hover:text-bento-text-primary cursor-pointer">
                <Code2 className="w-3.5 h-3.5" /> {showHeaders ? "Sembunyikan header" : "Lihat header asli"}
              </button>
              {showHeaders && (
                <pre className="mt-2 max-h-64 overflow-auto rounded-xl border border-bento-border bg-bento-bg p-3 text-[11px] leading-relaxed text-bento-text-secondary whitespace-pre-wrap break-all">
                  {m.headers.map((h) => `${h.key}: ${h.value}`).join("\n")}
                </pre>
              )}
            </div>
          )}
        </div>
      )}
    </article>
  );
}

export default function EmailMasterPanel() {
  const [view, setView] = useState<"mail" | "settings">("mail");
  const [folder, setFolder] = useState<Folder>("inbox");
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [query, setQuery] = useState("");
  const [mailbox, setMailbox] = useState("");
  const [label, setLabel] = useState("");
  const [data, setData] = useState<ListResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [cursor, setCursor] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [composer, setComposer] = useState<ComposeContext | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [forwardTo, setForwardTo] = useState<string[]>([]);
  const [setup, setSetup] = useState<EmailSetup | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [labelInput, setLabelInput] = useState<string | null>(null);
  const [contactBook, setContactBook] = useState<string[]>([]);

  const searchRef = useRef<HTMLInputElement>(null);
  const toastId = useRef(0);
  const gPressed = useRef(0);
  const reqId = useRef(0);

  const notify = useCallback((msg: string, tone?: "error", action?: Toast["action"]) => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-3), { id, msg, tone, action }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), action ? 7000 : 4000);
  }, []);

  // ---------- data ----------
  const loadList = useCallback(
    async (silent = false) => {
      const my = ++reqId.current;
      if (!silent) setLoading(true);
      try {
        const params = new URLSearchParams({ folder, page: String(page) });
        if (query) params.set("q", query);
        if (mailbox) params.set("mailbox", mailbox);
        if (label) params.set("label", label);
        const r = await api<ListResp>(`/api/admin/email?${params}`);
        if (my !== reqId.current) return;
        setData(r);
        setError("");
        setContactBook((prev) => {
          const s = new Set(prev);
          for (const m of r.messages) {
            if (m.direction === "inbound") s.add(m.from_address.toLowerCase());
            for (const a of [...m.to_addresses, ...m.cc_addresses]) s.add(a.address.toLowerCase());
          }
          return s.size === prev.length ? prev : Array.from(s).filter((a) => !a.endsWith("@mongondowpedia.com")).sort();
        });
      } catch (e) {
        if (my === reqId.current && !silent) setError(e instanceof Error ? e.message : "Gagal memuat email");
      } finally {
        if (my === reqId.current) setLoading(false);
      }
    },
    [folder, page, query, mailbox, label]
  );

  const loadSettings = useCallback(async () => {
    try {
      const r = await api<{ settings: Settings; forwardTo: string[]; setup: EmailSetup }>("/api/admin/email/settings");
      setSettings(r.settings);
      setForwardTo(r.forwardTo);
      setSetup(r.setup);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Gagal memuat pengaturan email", "error");
    }
  }, [notify]);

  const loadTemplates = useCallback(async () => {
    try {
      const r = await api<{ templates: Template[] }>("/api/admin/email/templates");
      setTemplates(r.templates);
    } catch {
      /* template opsional */
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- muat data saat filter berubah
    void loadList();
  }, [loadList]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- muat pengaturan & template sekali saat panel dibuka
    void loadSettings();
    void loadTemplates();
  }, [loadSettings, loadTemplates]);

  // Polling ringan tiap 30 dtk (hanya saat tab terlihat)
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void loadList(true);
    }, 30_000);
    return () => clearInterval(t);
  }, [loadList]);

  // Debounce pencarian
  useEffect(() => {
    const t = setTimeout(() => {
      const next = searchInput.trim();
      if (next !== query) {
        setQuery(next);
        setPage(1);
      }
    }, 350);
    return () => clearTimeout(t);
  }, [searchInput, query]);

  const openMessage = useCallback(
    async (id: string, opts: { keepExpanded?: boolean } = {}) => {
      setOpenId(id);
      setDetailLoading(true);
      try {
        const r = await api<Detail>(`/api/admin/email/${id}`);
        setDetail(r);
        if (!opts.keepExpanded) {
          const ids = r.thread.map((m) => m.id);
          // Buka: pesan yang diklik + pesan terakhir + semua yg belum dibaca (≤3 pesan -> buka semua)
          setExpanded(new Set(ids.length <= 3 ? ids : [id, ids[ids.length - 1]]));
        }
        setData((d) =>
          d
            ? {
                ...d,
                messages: d.messages.map((m) => (m.id === id ? { ...m, is_read: true } : m)),
                counts: {
                  ...d.counts,
                  unread: Math.max(0, d.counts.unread - (d.messages.find((m) => m.id === id && !m.is_read && m.folder === "inbox") ? 1 : 0)),
                },
              }
            : d
        );
      } catch (e) {
        notify(e instanceof Error ? e.message : "Gagal membuka email", "error");
        setOpenId(null);
      } finally {
        setDetailLoading(false);
      }
    },
    [notify]
  );

  const closeReader = () => {
    setOpenId(null);
    setDetail(null);
  };

  // ---------- aksi ----------
  // Dipakai tombol "Urungkan" pada toast (tanpa toast lanjutan)
  const undoPatch = useCallback(
    async (action: string, ids: string[]) => {
      try {
        await api("/api/admin/email", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, ids }),
        });
        notify("Diurungkan");
      } catch (e) {
        notify(e instanceof Error ? e.message : "Gagal mengurungkan", "error");
      }
      void loadList(true);
    },
    [loadList, notify]
  );

  const act = useCallback(
    async (action: string, ids: string[], opts: { label?: string; silent?: boolean; undo?: boolean } = {}) => {
      if (!ids.length) return;
      try {
        const r = await api<{ updated: number; skipped: number }>("/api/admin/email", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, ids, label: opts.label }),
        });
        const moving = ["archive", "trash", "spam", "notspam", "restore", "inbox"].includes(action);
        if (moving && openId && ids.includes(openId)) closeReader();
        setSelected(new Set());
        void loadList(true);
        if (openId && !moving) void openMessage(openId, { keepExpanded: true });
        if (!opts.silent) {
          const inverse = INVERSE[action];
          const msg = `${ACTION_DONE[action] || "Selesai"}${ids.length > 1 ? ` (${r.updated})` : ""}${r.skipped ? ` · ${r.skipped} terjadwal dilewati` : ""}`;
          notify(
            msg,
            undefined,
            inverse && opts.undo !== false
              ? { label: "Urungkan", run: () => void undoPatch(inverse, ids) }
              : undefined
          );
        }
      } catch (e) {
        notify(e instanceof Error ? e.message : "Aksi gagal", "error");
      }
    },
    [openId, loadList, openMessage, notify, undoPatch]
  );

  const deleteForever = (ids: string[]) => {
    setConfirm({
      title: "Hapus permanen?",
      body: `${ids.length} email akan dihapus selamanya beserta lampirannya. Tindakan ini tidak bisa dibatalkan.`,
      confirmLabel: "Hapus permanen",
      run: async () => {
        const r = await api<{ deleted: number }>("/api/admin/email", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ids }),
        });
        if (openId && ids.includes(openId)) closeReader();
        setSelected(new Set());
        notify(`${r.deleted} email dihapus permanen`);
        void loadList(true);
      },
    });
  };

  const emptyTrash = () => {
    setConfirm({
      title: "Kosongkan Sampah?",
      body: `Semua email di Sampah (${data?.counts.trash ?? 0}) akan dihapus selamanya. Tindakan ini tidak bisa dibatalkan.`,
      confirmLabel: "Kosongkan",
      run: async () => {
        const r = await api<{ deleted: number }>("/api/admin/email", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ emptyTrash: true }),
        });
        closeReader();
        notify(`${r.deleted} email dihapus permanen`);
        void loadList(true);
      },
    });
  };

  const cancelScheduled = async (id: string) => {
    try {
      await api("/api/admin/email/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "cancel", id }),
      });
      notify("Jadwal dibatalkan — email dipindah ke Draf");
      closeReader();
      void loadList(true);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Gagal membatalkan jadwal", "error");
    }
  };

  // ---------- composer ----------
  const compose = useCallback(
    (mode: ComposeMode, original?: FullMessage | null, draft?: FullMessage | null) => {
      if (!settings) {
        notify("Pengaturan email belum termuat, coba lagi sebentar.", "error");
        return;
      }
      setComposer({ key: Date.now(), mode, original: original || null, draft: draft || null });
    },
    [settings, notify]
  );

  const openDraft = async (id: string) => {
    try {
      const r = await api<Detail>(`/api/admin/email/${id}`);
      compose("draft", null, r.message);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Gagal membuka draf", "error");
    }
  };

  const onItemClick = (m: ListItem) => {
    if (m.folder === "drafts") void openDraft(m.id);
    else void openMessage(m.id);
  };

  // Pesan acuan utk balas/teruskan = pesan terbaru di percakapan yang bukan draf
  const replyTarget = useMemo(() => {
    if (!detail) return null;
    const list = detail.thread.filter((m) => m.folder !== "drafts");
    const inbound = [...list].reverse().find((m) => m.direction === "inbound");
    return inbound || list[list.length - 1] || detail.message;
  }, [detail]);

  // ---------- pintasan keyboard ----------
  const messages = useMemo(() => data?.messages ?? [], [data]);
  const keyState = useRef({ messages, cursor, openId, detail, replyTarget, composer, showHelp, confirm, view, folder });
  useEffect(() => {
    keyState.current = { messages, cursor, openId, detail, replyTarget, composer, showHelp, confirm, view, folder };
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = keyState.current;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping(e.target)) return;
      if (s.composer || s.confirm || s.view !== "mail") return;
      if (s.showHelp) {
        if (e.key === "Escape" || e.key === "?") setShowHelp(false);
        return;
      }
      const current = s.openId ? s.messages.find((m) => m.id === s.openId) : s.messages[s.cursor];
      const targetIds = current ? [current.id] : [];
      const now = Date.now();
      if (e.key === "g") { gPressed.current = now; return; }
      if (now - gPressed.current < 1200) {
        gPressed.current = 0;
        const map: Record<string, Folder> = { i: "inbox", s: "starred", t: "sent", d: "drafts", a: "all" };
        if (map[e.key]) { e.preventDefault(); setFolder(map[e.key]); setPage(1); closeReader(); return; }
      }
      switch (e.key) {
        case "c": e.preventDefault(); compose("new"); break;
        case "/": e.preventDefault(); searchRef.current?.focus(); break;
        case "?": setShowHelp(true); break;
        case "j": case "ArrowDown":
          if (s.messages.length) {
            e.preventDefault();
            const next = Math.min(s.cursor + 1, s.messages.length - 1);
            setCursor(next);
            if (s.openId && s.messages[next]?.folder !== "drafts") void openMessage(s.messages[next].id);
          }
          break;
        case "k": case "ArrowUp":
          if (s.messages.length) {
            e.preventDefault();
            const prev = Math.max(s.cursor - 1, 0);
            setCursor(prev);
            if (s.openId && s.messages[prev]?.folder !== "drafts") void openMessage(s.messages[prev].id);
          }
          break;
        case "Enter": case "o":
          if (!s.openId && s.messages[s.cursor]) { e.preventDefault(); onItemClick(s.messages[s.cursor]); }
          break;
        case "x":
          if (s.messages[s.cursor]) {
            const id = s.messages[s.cursor].id;
            setSelected((sel) => { const n = new Set(sel); if (n.has(id)) n.delete(id); else n.add(id); return n; });
          }
          break;
        case "u": case "Escape": if (s.openId) closeReader(); break;
        case "U": if (targetIds.length) void act("unread", targetIds); break;
        case "e": if (targetIds.length && s.folder !== "archive") void act("archive", targetIds); break;
        case "#": if (targetIds.length && s.folder !== "trash") void act("trash", targetIds); break;
        case "s": if (current) void act(current.is_starred ? "unstar" : "star", targetIds, { silent: true }); break;
        case "r": if (s.replyTarget) { e.preventDefault(); compose("reply", s.replyTarget); } break;
        case "a": if (s.replyTarget) { e.preventDefault(); compose("replyAll", s.replyTarget); } break;
        case "f": if (s.replyTarget) { e.preventDefault(); compose("forward", s.replyTarget); } break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [act, compose, openMessage]);

  // ---------- turunan ----------
  const counts = data?.counts;
  const allSelected = messages.length > 0 && messages.every((m) => selected.has(m.id));
  const selIds = Array.from(selected);
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const folderMeta = FOLDERS.find((f) => f.key === folder)!;

  const changeFolder = (f: Folder) => {
    setFolder(f);
    setPage(1);
    setSelected(new Set());
    setCursor(0);
    closeReader();
    setView("mail");
  };

  const bulkButtons = () => {
    const b: { key: string; label: string; icon: typeof Inbox; danger?: boolean }[] = [];
    if (folder === "trash") {
      b.push({ key: "restore", label: "Pulihkan", icon: ArchiveRestore });
      b.push({ key: "delete", label: "Hapus permanen", icon: Trash2, danger: true });
    } else if (folder === "drafts") {
      b.push({ key: "delete", label: "Buang draf", icon: Trash2, danger: true });
    } else {
      if (folder === "archive") b.push({ key: "inbox", label: "Pindah ke Kotak Masuk", icon: Inbox });
      else if (folder !== "scheduled") b.push({ key: "archive", label: "Arsipkan", icon: Archive });
      if (folder === "spam") b.push({ key: "notspam", label: "Bukan spam", icon: ShieldCheck });
      else if (folder !== "scheduled" && folder !== "sent") b.push({ key: "spam", label: "Laporkan spam", icon: ShieldAlert });
      if (folder !== "scheduled") b.push({ key: "trash", label: "Hapus", icon: Trash2 });
      b.push({ key: "read", label: "Tandai dibaca", icon: MailOpen });
      b.push({ key: "unread", label: "Tandai belum dibaca", icon: Mail });
      b.push({ key: "star", label: "Bintangi", icon: Star });
    }
    b.push({ key: "label", label: "Label", icon: Tag });
    return b;
  };

  const runBulk = (key: string) => {
    const ids = Array.from(selected);
    if (key === "delete") deleteForever(ids);
    else if (key === "label") setLabelInput("");
    else void act(key, ids);
  };

  // ---------- render ----------
  const reader = detail && openId && (
    <div className="space-y-3">
      <div className="flex items-center gap-1 flex-wrap">
        <button type="button" onClick={closeReader} className="p-2 rounded-lg text-bento-text-secondary hover:text-bento-text-primary hover:bg-bento-surface-lighter cursor-pointer" aria-label="Kembali ke daftar" title="Kembali (u)">
          <ArrowLeft className="w-4 h-4" />
        </button>
        {detail.message.folder === "trash" ? (
          <>
            <IconBtn icon={ArchiveRestore} label="Pulihkan" onClick={() => void act("restore", [detail.message.id])} />
            <IconBtn icon={Trash2} label="Hapus permanen" onClick={() => deleteForever([detail.message.id])} danger />
          </>
        ) : detail.message.folder === "scheduled" ? (
          <button type="button" onClick={() => void cancelScheduled(detail.message.id)} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/40 text-xs text-amber-300 hover:bg-amber-500/10 cursor-pointer">
            <Undo2 className="w-3.5 h-3.5" /> Batalkan jadwal (kembali ke Draf)
          </button>
        ) : (
          <>
            {detail.message.folder === "archive" ? (
              <IconBtn icon={Inbox} label="Pindah ke Kotak Masuk" onClick={() => void act("inbox", [detail.message.id])} />
            ) : (
              <IconBtn icon={Archive} label="Arsipkan (e)" onClick={() => void act("archive", [detail.message.id])} />
            )}
            {detail.message.folder === "spam" ? (
              <IconBtn icon={ShieldCheck} label="Bukan spam" onClick={() => void act("notspam", [detail.message.id])} />
            ) : (
              detail.message.direction === "inbound" && <IconBtn icon={ShieldAlert} label="Laporkan spam" onClick={() => void act("spam", [detail.message.id])} />
            )}
            <IconBtn icon={Trash2} label="Hapus (#)" onClick={() => void act("trash", [detail.message.id])} />
          </>
        )}
        <IconBtn icon={Mail} label="Tandai belum dibaca (Shift+U)" onClick={() => { void act("unread", [detail.message.id], { silent: true }); closeReader(); }} />
        <IconBtn icon={Tag} label="Label" onClick={() => setLabelInput("")} />
        <button
          type="button"
          onClick={() => void act(detail.message.is_starred ? "unstar" : "star", [detail.message.id], { silent: true })}
          className="p-2 rounded-lg hover:bg-bento-surface-lighter cursor-pointer"
          aria-label={detail.message.is_starred ? "Hapus bintang" : "Beri bintang"}
          title="Bintang (s)"
        >
          <Star className={`w-4 h-4 ${detail.message.is_starred ? "fill-amber-400 text-amber-400" : "text-bento-text-secondary"}`} />
        </button>
      </div>

      <div className="px-1">
        <h2 className="text-lg font-semibold text-bento-text-primary break-words">{detail.message.subject || "(tanpa subjek)"}</h2>
        <div className="flex flex-wrap gap-1.5 mt-1.5">
          {detail.message.mailbox && <Badge>{detail.message.mailbox}</Badge>}
          {(detail.message.labels || []).map((l) => (
            <span key={l} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-bento-accent/15 text-bento-accent">
              {l}
              <button type="button" onClick={() => void act("removeLabel", [detail.message.id], { label: l, silent: true })} className="cursor-pointer" aria-label={`Hapus label ${l}`}>
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        {detail.thread.map((m) => (
          <MessageCard
            key={m.id}
            m={m}
            urls={detail.attachmentUrls}
            expanded={expanded.has(m.id)}
            trusted={m.direction === "outbound"}
            onToggle={() =>
              setExpanded((s) => {
                const n = new Set(s);
                if (n.has(m.id)) n.delete(m.id);
                else n.add(m.id);
                return n;
              })
            }
          />
        ))}
      </div>

      {replyTarget && detail.message.folder !== "scheduled" && (
        <div className="flex flex-wrap gap-2 pt-1">
          <ActionBtn icon={Reply} label="Balas" onClick={() => compose("reply", replyTarget)} />
          {[...replyTarget.to_addresses, ...replyTarget.cc_addresses].filter((x) => !x.address.toLowerCase().endsWith("@mongondowpedia.com")).length > (replyTarget.direction === "outbound" ? 1 : 0) && (
            <ActionBtn icon={ReplyAll} label="Balas semua" onClick={() => compose("replyAll", replyTarget)} />
          )}
          <ActionBtn icon={Forward} label="Teruskan" onClick={() => compose("forward", replyTarget)} />
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      {/* Kepala panel */}
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex-1 min-w-[220px]">
          <h1 className="text-xl font-bold text-bento-text-primary">Email Master</h1>
          <p className="text-sm text-bento-text-secondary mt-1">
            Terima & kirim email @mongondowpedia.com.
            {forwardTo.length > 0 && <> Semua email masuk juga diteruskan ke {forwardTo.join(" & ")}.</>}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => compose("new")}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-bento-accent text-white text-sm font-semibold hover:opacity-90 cursor-pointer"
            title="Tulis (c)"
          >
            <SquarePen className="w-4 h-4" /> Tulis
          </button>
          <IconBtn icon={RefreshCw} label="Muat ulang" onClick={() => { void loadList(); void loadSettings(); }} spin={loading} />
          <IconBtn icon={Keyboard} label="Pintasan keyboard (?)" onClick={() => setShowHelp(true)} />
          <button
            type="button"
            onClick={() => { setView((v) => (v === "settings" ? "mail" : "settings")); void loadSettings(); }}
            className={`p-2 rounded-lg cursor-pointer ${view === "settings" ? "bg-bento-accent/15 text-bento-accent" : "text-bento-text-secondary hover:text-bento-text-primary hover:bg-bento-surface-lighter"}`}
            aria-label="Pengaturan email"
            title="Pengaturan"
          >
            <SettingsIcon className="w-4 h-4" />
          </button>
        </div>
      </div>

      {setup && (!setup.inboundSecret || !setup.webhookSecret) && view === "mail" && (
        <button
          type="button"
          onClick={() => setView("settings")}
          className="w-full flex items-center gap-2 text-left rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-2.5 text-xs text-amber-300 hover:bg-amber-500/10 cursor-pointer"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" />
          Penyiapan belum lengkap ({[!setup.inboundSecret && "penerimaan email", !setup.webhookSecret && "pelacakan status kirim"].filter(Boolean).join(" & ")}). Klik untuk melihat langkahnya.
        </button>
      )}

      {view === "settings" ? (
        settings ? (
          <EmailSettingsView
            settings={settings}
            forwardTo={forwardTo}
            setup={setup}
            templates={templates}
            onSettingsSaved={setSettings}
            onTemplatesChanged={() => void loadTemplates()}
            notify={notify}
          />
        ) : (
          <div className="flex items-center gap-2 text-sm text-bento-text-secondary py-8 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Memuat…</div>
        )
      ) : (
        <div className="grid gap-4 lg:grid-cols-[200px_minmax(0,1fr)]">
          {/* Navigasi folder */}
          <nav className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible pb-1 lg:pb-0 -mx-1 px-1">
            {FOLDERS.map(({ key, label: text, icon: Icon, count }) => {
              const n = counts && count ? count(counts) : 0;
              const active = folder === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => changeFolder(key)}
                  className={`shrink-0 flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm transition-colors cursor-pointer ${
                    active ? "bg-bento-accent/15 text-bento-accent font-semibold" : "text-bento-text-secondary hover:text-bento-text-primary hover:bg-bento-surface-lighter"
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="flex-1 text-left whitespace-nowrap">{text}</span>
                  {n > 0 && <span className={`text-[11px] ${active ? "" : "text-bento-text-primary"} font-semibold`}>{n}</span>}
                </button>
              );
            })}

            {data && data.mailboxes.length > 1 && (
              <div className="hidden lg:block pt-4">
                <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-bento-text-secondary">Kotak surat</p>
                <select
                  value={mailbox}
                  onChange={(e) => { setMailbox(e.target.value); setPage(1); closeReader(); }}
                  className="w-full px-3 py-2 rounded-xl bg-bento-surface border border-bento-border text-xs text-bento-text-primary outline-none cursor-pointer"
                >
                  <option value="">Semua alamat</option>
                  {data.mailboxes.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>
            )}
            {data && data.labels.length > 0 && (
              <div className="hidden lg:block pt-4">
                <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-bento-text-secondary">Label</p>
                {data.labels.map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => { setLabel(label === l ? "" : l); setPage(1); closeReader(); }}
                    className={`w-full flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs cursor-pointer ${label === l ? "bg-bento-accent/15 text-bento-accent" : "text-bento-text-secondary hover:text-bento-text-primary hover:bg-bento-surface-lighter"}`}
                  >
                    <Tag className="w-3.5 h-3.5" /> <span className="truncate">{l}</span>
                  </button>
                ))}
              </div>
            )}
          </nav>

          {/* Daftar / pembaca */}
          <div className="min-w-0">
            {openId ? (
              detailLoading && !detail ? (
                <div className="flex items-center gap-2 text-sm text-bento-text-secondary py-12 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Membuka email…</div>
              ) : (
                reader
              )
            ) : (
              <div className="rounded-2xl border border-bento-border bg-bento-surface overflow-hidden">
                {/* Bilah alat */}
                <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-bento-border">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={() => setSelected(allSelected ? new Set() : new Set(messages.map((m) => m.id)))}
                    aria-label="Pilih semua"
                    className="cursor-pointer"
                  />
                  {selIds.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="text-xs text-bento-text-secondary mr-1">{selIds.length} dipilih</span>
                      {bulkButtons().map((b) => (
                        <IconBtn key={b.key} icon={b.icon} label={b.label} onClick={() => runBulk(b.key)} danger={b.danger} />
                      ))}
                    </div>
                  ) : (
                    <>
                      <div className="relative flex-1 min-w-[180px]">
                        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-bento-text-secondary" />
                        <input
                          ref={searchRef}
                          value={searchInput}
                          onChange={(e) => setSearchInput(e.target.value)}
                          onKeyDown={(e) => { if (e.key === "Escape") { setSearchInput(""); (e.target as HTMLInputElement).blur(); } }}
                          placeholder={`Cari di ${folderMeta.label.toLowerCase()} (/)`}
                          className="w-full pl-9 pr-8 py-2 rounded-xl bg-bento-bg border border-bento-border text-sm text-bento-text-primary outline-none focus:border-bento-accent"
                        />
                        {searchInput && (
                          <button type="button" onClick={() => setSearchInput("")} className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-bento-text-secondary cursor-pointer" aria-label="Hapus pencarian">
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      {folder === "trash" && (counts?.trash ?? 0) > 0 && (
                        <button type="button" onClick={emptyTrash} className="px-3 py-1.5 rounded-lg border border-rose-500/30 text-xs text-rose-400 hover:bg-rose-500/10 cursor-pointer">
                          Kosongkan Sampah
                        </button>
                      )}
                    </>
                  )}
                  <div className="ml-auto flex items-center gap-1 text-xs text-bento-text-secondary">
                    {data && data.total > 0 && (
                      <span className="whitespace-nowrap">
                        {(data.page - 1) * data.pageSize + 1}–{Math.min(data.page * data.pageSize, data.total)} dari {data.total}
                      </span>
                    )}
                    <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="p-1.5 rounded-lg hover:bg-bento-surface-lighter disabled:opacity-30 cursor-pointer" aria-label="Halaman sebelumnya">
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button type="button" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="p-1.5 rounded-lg hover:bg-bento-surface-lighter disabled:opacity-30 cursor-pointer" aria-label="Halaman berikutnya">
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {(label || mailbox || query) && (
                  <div className="flex flex-wrap items-center gap-1.5 px-3 py-2 border-b border-bento-border text-xs">
                    <span className="text-bento-text-secondary">Filter:</span>
                    {query && <FilterChip text={`"${query}"`} onClear={() => setSearchInput("")} />}
                    {mailbox && <FilterChip text={mailbox} onClear={() => setMailbox("")} />}
                    {label && <FilterChip text={`label: ${label}`} onClear={() => setLabel("")} />}
                  </div>
                )}

                {error ? (
                  <div className="m-3 rounded-xl border border-red-500/30 bg-red-500/5 text-red-400 text-sm px-4 py-3">{error}</div>
                ) : loading && !data ? (
                  <div className="flex items-center gap-2 text-sm text-bento-text-secondary py-12 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Memuat…</div>
                ) : messages.length === 0 ? (
                  <div className="py-16 px-6 text-center text-sm text-bento-text-secondary">
                    {query ? `Tidak ada hasil untuk "${query}".` : EMPTY_TEXT[folder]}
                  </div>
                ) : (
                  <ul className={`divide-y divide-bento-border ${loading ? "opacity-60" : ""}`}>
                    {messages.map((m, i) => {
                      const outbound = m.direction === "outbound";
                      const who = outbound
                        ? `Kepada: ${m.to_addresses.map((a) => a.name || a.address).join(", ") || "—"}`
                        : displayName(m);
                      const n = data?.threadCounts[m.thread_id] || 1;
                      const delivery = outbound && m.delivery_status && m.delivery_status !== "sent" ? DELIVERY_LABEL[m.delivery_status] : null;
                      const isSel = selected.has(m.id);
                      return (
                        <li
                          key={m.id}
                          className={`group flex items-center gap-2 sm:gap-3 px-3 py-2.5 cursor-pointer transition-colors ${
                            isSel ? "bg-bento-accent/10" : i === cursor ? "bg-bento-surface-lighter/70" : "hover:bg-bento-surface-lighter/50"
                          } ${!m.is_read ? "border-l-2 border-l-bento-accent" : "border-l-2 border-l-transparent"}`}
                          onClick={() => { setCursor(i); onItemClick(m); }}
                        >
                          <input
                            type="checkbox"
                            checked={isSel}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => setSelected((s) => { const nx = new Set(s); if (nx.has(m.id)) nx.delete(m.id); else nx.add(m.id); return nx; })}
                            aria-label={`Pilih email ${m.subject}`}
                            className="cursor-pointer"
                          />
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); void act(m.is_starred ? "unstar" : "star", [m.id], { silent: true }); }}
                            className="p-0.5 cursor-pointer"
                            aria-label={m.is_starred ? "Hapus bintang" : "Beri bintang"}
                          >
                            <Star className={`w-4 h-4 ${m.is_starred ? "fill-amber-400 text-amber-400" : "text-bento-text-secondary/50 group-hover:text-bento-text-secondary"}`} />
                          </button>
                          <div className="flex-1 min-w-0 grid sm:grid-cols-[minmax(0,180px)_minmax(0,1fr)] sm:gap-3 items-baseline">
                            <span className={`truncate text-sm ${m.is_read ? "text-bento-text-secondary" : "font-semibold text-bento-text-primary"}`}>
                              {m.folder === "drafts" ? <span className="text-rose-400">Draf </span> : null}
                              {who}
                              {n > 1 && <span className="ml-1 text-[11px] font-normal text-bento-text-secondary">({n})</span>}
                            </span>
                            <span className="truncate text-sm">
                              {m.source === "contact_form" && <span className="mr-1.5 inline-flex px-1.5 py-px rounded bg-amber-500/10 text-amber-400 text-[10px] align-middle">Formulir</span>}
                              {(m.labels || []).filter((l) => l !== "formulir-kontak").slice(0, 2).map((l) => (
                                <span key={l} className="mr-1.5 inline-flex px-1.5 py-px rounded bg-bento-accent/15 text-bento-accent text-[10px] align-middle">{l}</span>
                              ))}
                              <span className={m.is_read ? "text-bento-text-primary/80" : "font-semibold text-bento-text-primary"}>{m.subject || "(tanpa subjek)"}</span>
                              <span className="text-bento-text-secondary"> — {m.snippet}</span>
                            </span>
                          </div>
                          <div className="shrink-0 flex items-center gap-1.5">
                            {m.forward_status === "failed" && <span title="Penerusan ke Gmail gagal"><AlertTriangle className="w-3.5 h-3.5 text-amber-400" /></span>}
                            {m.attachments?.some((a) => !a.inline) && <Paperclip className="w-3.5 h-3.5 text-bento-text-secondary" />}
                            {delivery && <Badge tone={delivery.tone}>{delivery.label}</Badge>}
                            <span className={`text-[11px] w-14 text-right ${m.is_read ? "text-bento-text-secondary" : "font-semibold text-bento-text-primary"}`} title={fullTime(m.scheduled_at && m.folder === "scheduled" ? m.scheduled_at : m.received_at)}>
                              {shortTime(m.scheduled_at && m.folder === "scheduled" ? m.scheduled_at : m.received_at)}
                            </span>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Composer */}
      {composer && settings && (
        <Composer
          key={composer.key}
          ctx={composer}
          settings={settings}
          templates={templates}
          contacts={contactBook}
          notify={(msg, tone) => notify(msg, tone)}
          onClose={({ savedDraft, discarded }) => {
            setComposer(null);
            if (savedDraft) notify("Disimpan ke Draf");
            if (discarded) notify("Draf dibuang");
            void loadList(true);
          }}
          onSent={({ scheduled }) => {
            setComposer(null);
            notify(scheduled ? "Email dijadwalkan" : "Email terkirim");
            void loadList(true);
            if (openId) void openMessage(openId, { keepExpanded: true });
          }}
        />
      )}

      {/* Input label */}
      {labelInput !== null && (
        <Modal onClose={() => setLabelInput(null)} title="Tambah label">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const l = labelInput.trim();
              const ids = openId ? [openId] : selIds;
              if (l && ids.length) void act("addLabel", ids, { label: l });
              setLabelInput(null);
            }}
            className="space-y-3"
          >
            <input
              autoFocus
              value={labelInput}
              onChange={(e) => setLabelInput(e.target.value)}
              list="email-label-list"
              maxLength={40}
              placeholder="mis. kontribusi, kerja-sama, penting"
              className="w-full px-3 py-2 rounded-lg bg-bento-bg border border-bento-border text-sm text-bento-text-primary outline-none focus:border-bento-accent"
            />
            <datalist id="email-label-list">
              {(data?.labels || []).map((l) => <option key={l} value={l} />)}
            </datalist>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setLabelInput(null)} className="px-3 py-1.5 rounded-lg border border-bento-border text-xs text-bento-text-primary hover:bg-bento-surface-lighter cursor-pointer">Batal</button>
              <button type="submit" className="px-3 py-1.5 rounded-lg bg-bento-accent text-white text-xs font-semibold hover:opacity-90 cursor-pointer">Terapkan</button>
            </div>
          </form>
        </Modal>
      )}

      {/* Konfirmasi */}
      {confirm && (
        <Modal onClose={() => !confirmBusy && setConfirm(null)} title={confirm.title}>
          <p className="text-sm text-bento-text-secondary">{confirm.body}</p>
          <div className="flex justify-end gap-2 mt-4">
            <button type="button" disabled={confirmBusy} onClick={() => setConfirm(null)} className="px-3 py-1.5 rounded-lg border border-bento-border text-xs text-bento-text-primary hover:bg-bento-surface-lighter cursor-pointer">Batal</button>
            <button
              type="button"
              disabled={confirmBusy}
              onClick={async () => {
                setConfirmBusy(true);
                try {
                  await confirm.run();
                  setConfirm(null);
                } catch (e) {
                  notify(e instanceof Error ? e.message : "Gagal", "error");
                } finally {
                  setConfirmBusy(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-500 disabled:opacity-50 cursor-pointer"
            >
              {confirmBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} {confirm.confirmLabel}
            </button>
          </div>
        </Modal>
      )}

      {/* Bantuan pintasan */}
      {showHelp && (
        <Modal onClose={() => setShowHelp(false)} title="Pintasan keyboard">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            {SHORTCUTS.map(([k, d]) => (
              <div key={k} className="contents">
                <dt><kbd className="px-1.5 py-0.5 rounded border border-bento-border bg-bento-bg text-xs text-bento-text-primary">{k}</kbd></dt>
                <dd className="text-bento-text-secondary">{d}</dd>
              </div>
            ))}
          </dl>
        </Modal>
      )}

      {/* Toast */}
      <div className="fixed bottom-4 left-4 z-[60] space-y-2 max-w-[calc(100vw-2rem)]" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`flex items-center gap-3 rounded-xl px-4 py-2.5 text-sm shadow-2xl border ${
              t.tone === "error" ? "bg-rose-950 border-rose-500/40 text-rose-200" : "bg-neutral-900 border-neutral-700 text-neutral-100"
            }`}
          >
            <span>{t.msg}</span>
            {t.action && (
              <button
                type="button"
                onClick={() => { t.action!.run(); setToasts((all) => all.filter((x) => x.id !== t.id)); }}
                className="font-semibold text-sky-300 hover:text-sky-200 cursor-pointer"
              >
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function IconBtn({ icon: Icon, label, onClick, danger, spin }: { icon: typeof Inbox; label: string; onClick: () => void; danger?: boolean; spin?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={`p-2 rounded-lg cursor-pointer hover:bg-bento-surface-lighter ${danger ? "text-rose-400" : "text-bento-text-secondary hover:text-bento-text-primary"}`}
    >
      <Icon className={`w-4 h-4 ${spin ? "animate-spin" : ""}`} />
    </button>
  );
}

function ActionBtn({ icon: Icon, label, onClick }: { icon: typeof Inbox; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-bento-border text-sm text-bento-text-primary hover:bg-bento-surface-lighter cursor-pointer"
    >
      <Icon className="w-4 h-4" /> {label}
    </button>
  );
}

function FilterChip({ text, onClear }: { text: string; onClear: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full bg-bento-surface-lighter text-bento-text-primary">
      {text}
      <button type="button" onClick={onClear} className="p-0.5 rounded-full hover:bg-black/20 cursor-pointer" aria-label={`Hapus filter ${text}`}>
        <X className="w-3 h-3" />
      </button>
    </span>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
      onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
    >
      <div role="dialog" aria-label={title} className="w-full max-w-md rounded-2xl border border-bento-border bg-bento-surface p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-base font-semibold text-bento-text-primary mb-3">{title}</h3>
        {children}
      </div>
    </div>
  );
}
