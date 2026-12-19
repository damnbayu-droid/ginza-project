/**
 * lib/email/store.ts
 * Lapisan data Email Master (tabel email_messages / email_settings /
 * email_templates + bucket privat email-attachments). Hanya dipanggil dari
 * server (service-role) — semua route pemanggil wajib lolos requireAdmin.
 */
import { randomUUID } from "crypto";
import { supabaseAdmin } from "@/lib/supabase";
import {
  DEFAULT_ALIASES,
  DEFAULT_DISPLAY_NAME,
  DEFAULT_SIGNATURE_HTML,
  EMAIL_ATTACHMENT_BUCKET,
  normalizeSubject,
} from "@/lib/email/config";

export type EmailFolder = "inbox" | "sent" | "drafts" | "scheduled" | "archive" | "spam" | "trash";
export type EmailAddress = { address: string; name?: string };
export type EmailAttachment = {
  filename: string;
  contentType: string;
  size: number;
  path: string;
  contentId?: string | null;
  inline?: boolean;
};

export type EmailMessageRow = {
  id: string;
  direction: "inbound" | "outbound";
  folder: EmailFolder;
  previous_folder: string | null;
  source: "email" | "contact_form" | "composer";
  mailbox: string | null;
  message_id: string | null;
  in_reply_to: string | null;
  references_ids: string[];
  thread_id: string;
  from_address: string;
  from_name: string | null;
  to_addresses: EmailAddress[];
  cc_addresses: EmailAddress[];
  bcc_addresses: EmailAddress[];
  reply_to: EmailAddress[];
  subject: string;
  snippet: string;
  text_body: string | null;
  html_body: string | null;
  headers: { key: string; value: string }[] | null;
  attachments: EmailAttachment[];
  labels: string[];
  is_read: boolean;
  is_starred: boolean;
  forwarded_to: string[];
  forward_status: string | null;
  delivery_status: string | null;
  delivery_events: { type: string; at: string; detail?: string }[];
  resend_id: string | null;
  scheduled_at: string | null;
  sent_by: string | null;
  raw_size: number | null;
  truncated: boolean;
  received_at: string;
  created_at: string;
  updated_at: string;
};

/** Kolom ringan untuk daftar (tanpa isi email). */
export const LIST_COLUMNS =
  "id,direction,folder,source,mailbox,thread_id,from_address,from_name,to_addresses,cc_addresses,subject,snippet,attachments,labels,is_read,is_starred,forward_status,delivery_status,scheduled_at,received_at";

export function db() {
  if (!supabaseAdmin) throw new Error("Supabase service-role belum terkonfigurasi");
  return supabaseAdmin;
}

/**
 * Cari thread yang sudah ada: (1) lewat In-Reply-To/References = Message-ID
 * pesan tersimpan, (2) lewat subjek ternormalisasi + lawan bicara yang sama
 * dalam 60 hari (balasan atas email keluar kita — Message-ID buatan Resend
 * tidak kita ketahui saat mengirim). Kalau tidak ketemu -> thread baru.
 */
export async function resolveThreadId(opts: {
  inReplyTo?: string | null;
  references?: string[];
  subject: string;
  counterpart?: string | null;
}): Promise<string> {
  const ids = Array.from(new Set([opts.inReplyTo, ...(opts.references || [])].filter(Boolean))) as string[];
  if (ids.length) {
    const { data } = await db()
      .from("email_messages")
      .select("thread_id")
      .in("message_id", ids.slice(-20))
      .limit(1);
    if (data?.[0]?.thread_id) return data[0].thread_id;
  }

  const norm = normalizeSubject(opts.subject || "");
  if (norm && opts.counterpart) {
    const since = new Date(Date.now() - 60 * 24 * 3600 * 1000).toISOString();
    const cp = opts.counterpart.toLowerCase();
    const { data } = await db()
      .from("email_messages")
      .select("thread_id,subject,from_address,to_addresses")
      .gte("received_at", since)
      .ilike("subject", `%${norm.replace(/[%_]/g, "").slice(0, 80)}%`)
      .order("received_at", { ascending: false })
      .limit(25);
    const hit = (data || []).find(
      (m) =>
        normalizeSubject(m.subject || "") === norm &&
        (m.from_address?.toLowerCase() === cp ||
          (m.to_addresses as EmailAddress[] | null)?.some((a) => a.address?.toLowerCase() === cp))
    );
    if (hit) return hit.thread_id;
  }
  return `t_${randomUUID()}`;
}

export async function insertMessage(row: Partial<EmailMessageRow> & { thread_id: string; direction: "inbound" | "outbound" }) {
  const { data, error } = await db().from("email_messages").insert(row).select().single();
  if (error) throw error;
  return data as EmailMessageRow;
}

export async function getMessage(id: string) {
  const { data, error } = await db().from("email_messages").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  return (data as EmailMessageRow) || null;
}

export async function getThread(threadId: string) {
  const { data, error } = await db()
    .from("email_messages")
    .select("*")
    .eq("thread_id", threadId)
    .neq("folder", "drafts")
    .order("received_at", { ascending: true })
    .limit(100);
  if (error) throw error;
  return (data as EmailMessageRow[]) || [];
}

// ─── Lampiran (bucket privat) ────────────────────────────────────────────────

const safeName = (name: string) =>
  (name || "lampiran").replace(/[^\w.\-() ]+/g, "_").replace(/\s+/g, " ").slice(0, 120) || "lampiran";

export async function uploadAttachment(prefix: string, filename: string, content: Uint8Array | ArrayBuffer | Buffer, contentType: string) {
  const path = `${prefix}/${randomUUID().slice(0, 8)}-${safeName(filename)}`;
  const body = content instanceof ArrayBuffer ? new Uint8Array(content) : content;
  const { error } = await db().storage.from(EMAIL_ATTACHMENT_BUCKET).upload(path, body, {
    contentType: contentType || "application/octet-stream",
    upsert: false,
  });
  if (error) throw error;
  return path;
}

export async function downloadAttachment(path: string): Promise<Buffer> {
  const { data, error } = await db().storage.from(EMAIL_ATTACHMENT_BUCKET).download(path);
  if (error || !data) throw error || new Error("Lampiran tidak ditemukan");
  return Buffer.from(await data.arrayBuffer());
}

export async function signedAttachmentUrls(paths: string[], expiresIn = 3600, download = false) {
  if (!paths.length) return {} as Record<string, string>;
  const out: Record<string, string> = {};
  if (download) {
    await Promise.all(
      paths.map(async (p) => {
        const { data } = await db().storage.from(EMAIL_ATTACHMENT_BUCKET).createSignedUrl(p, expiresIn, { download: true });
        if (data?.signedUrl) out[p] = data.signedUrl;
      })
    );
    return out;
  }
  const { data } = await db().storage.from(EMAIL_ATTACHMENT_BUCKET).createSignedUrls(paths, expiresIn);
  for (const item of data || []) if (item.path && item.signedUrl) out[item.path] = item.signedUrl;
  return out;
}

export async function removeAttachments(paths: string[]) {
  if (paths.length) await db().storage.from(EMAIL_ATTACHMENT_BUCKET).remove(paths);
}

// ─── Pengaturan ──────────────────────────────────────────────────────────────

export type EmailSettings = {
  displayName: string;
  signatureHtml: string;
  aliases: string[];
  defaultFrom: string;
  autoSignature: boolean;
};

export async function getSettings(): Promise<EmailSettings> {
  const { data } = await db().from("email_settings").select("key,value");
  const map = Object.fromEntries((data || []).map((r) => [r.key, r.value]));
  const aliases: string[] = Array.isArray(map.aliases) && map.aliases.length ? map.aliases : DEFAULT_ALIASES;
  return {
    displayName: typeof map.displayName === "string" ? map.displayName : DEFAULT_DISPLAY_NAME,
    signatureHtml: typeof map.signatureHtml === "string" ? map.signatureHtml : DEFAULT_SIGNATURE_HTML,
    aliases,
    defaultFrom: typeof map.defaultFrom === "string" && aliases.includes(map.defaultFrom) ? map.defaultFrom : aliases[0],
    autoSignature: typeof map.autoSignature === "boolean" ? map.autoSignature : true,
  };
}

export async function saveSettings(patch: Partial<EmailSettings>) {
  const rows = Object.entries(patch)
    .filter(([, v]) => v !== undefined)
    .map(([key, value]) => ({ key, value, updated_at: new Date().toISOString() }));
  if (rows.length) {
    const { error } = await db().from("email_settings").upsert(rows, { onConflict: "key" });
    if (error) throw error;
  }
  return getSettings();
}
