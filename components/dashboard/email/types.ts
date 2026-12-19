// Tipe & utilitas sisi klien Email Master (cermin dari lib/email/store.ts)

export type Folder = "inbox" | "unread" | "starred" | "sent" | "scheduled" | "drafts" | "archive" | "spam" | "trash" | "all";

export type Addr = { address: string; name?: string };
export type Attachment = {
  filename: string;
  contentType: string;
  size: number;
  path: string;
  contentId?: string | null;
  inline?: boolean;
};

export type ListItem = {
  id: string;
  direction: "inbound" | "outbound";
  folder: string;
  source: "email" | "contact_form" | "composer";
  mailbox: string | null;
  thread_id: string;
  from_address: string;
  from_name: string | null;
  to_addresses: Addr[];
  cc_addresses: Addr[];
  subject: string;
  snippet: string;
  attachments: Attachment[];
  labels: string[];
  is_read: boolean;
  is_starred: boolean;
  forward_status: string | null;
  delivery_status: string | null;
  scheduled_at: string | null;
  received_at: string;
};

export type FullMessage = ListItem & {
  message_id: string | null;
  in_reply_to: string | null;
  references_ids: string[];
  bcc_addresses: Addr[];
  reply_to: Addr[];
  text_body: string | null;
  html_body: string | null;
  headers: { key: string; value: string }[] | null;
  forwarded_to: string[];
  delivery_events: { type: string; at: string; detail?: string }[];
  resend_id: string | null;
  sent_by: string | null;
  raw_size: number | null;
  truncated: boolean;
  previous_folder: string | null;
};

export type Counts = { unread: number; drafts: number; scheduled: number; spamUnread: number; starred: number; trash: number };

export type Settings = {
  displayName: string;
  signatureHtml: string;
  aliases: string[];
  defaultFrom: string;
  autoSignature: boolean;
};

export type Template = { id: string; name: string; subject: string; body_html: string };

export type ComposeMode = "new" | "reply" | "replyAll" | "forward" | "draft";

export type ComposePayload = {
  draftId?: string | null;
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  html: string;
  attachments: Attachment[];
  replyToMessageId?: string | null;
  forwardOfMessageId?: string | null;
  includeOriginalAttachments?: boolean;
  scheduledAt?: string | null;
};

export const DELIVERY_LABEL: Record<string, { label: string; tone: "default" | "success" | "warning" | "danger" }> = {
  draft: { label: "Draf", tone: "default" },
  scheduled: { label: "Terjadwal", tone: "warning" },
  sent: { label: "Terkirim", tone: "default" },
  delivery_delayed: { label: "Tertunda", tone: "warning" },
  delivered: { label: "Diterima", tone: "success" },
  opened: { label: "Dibuka", tone: "success" },
  clicked: { label: "Diklik", tone: "success" },
  bounced: { label: "Pentalan", tone: "danger" },
  complained: { label: "Dilaporkan spam", tone: "danger" },
  failed: { label: "Gagal", tone: "danger" },
  suppressed: { label: "Diblokir", tone: "danger" },
};

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

export function shortTime(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  if (sameDay(d, now)) return d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString("id-ID", { day: "numeric", month: "short" });
  return d.toLocaleDateString("id-ID", { day: "2-digit", month: "2-digit", year: "2-digit" });
}

export const fullTime = (iso: string) =>
  new Date(iso).toLocaleString("id-ID", { weekday: "short", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

export function fileSize(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export const fmtAddr = (a: Addr) => (a.name ? `${a.name} <${a.address}>` : a.address);
export const displayName = (a: { from_name: string | null; from_address: string }) => a.from_name || a.from_address;

export function escapeHtml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function textToHtml(text: string) {
  return escapeHtml(text)
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')
    .replace(/\n/g, "<br>");
}

export const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[a-z]{2,}$/i;

export async function api<T = unknown>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `Gagal (${res.status})`);
  return data as T;
}
