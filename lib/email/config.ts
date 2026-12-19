/**
 * lib/email/config.ts
 * Konfigurasi email terpusat MongondowPedia.
 *
 * - Semua email ke *@mongondowpedia.com diteruskan ke OWNER_FORWARD_TO
 *   (utama: Cloudflare Email Worker; cadangan: Resend dari /api/email/inbound).
 * - Pengiriman memakai Resend dari domain terverifikasi mongondowpedia.com.
 */
import { SITE_ADDRESS_FULL, SITE_MAIN_EMAIL } from "@/lib/site-info";

export const EMAIL_DOMAIN = "mongondowpedia.com";

/** Owner/Admin penerima terusan semua email domain (permintaan Boss Bayu 19 Des 2026). */
const DEFAULT_FORWARD_TO = ["damnbayu@gmail.com", "indonesianvisas@gmail.com"];

/** Penerima terusan: default di atas + tambahan dari env FORWARD_EMAIL_TO (koma). */
export const OWNER_FORWARD_TO: string[] = Array.from(
  new Set(
    [...DEFAULT_FORWARD_TO, ...(process.env.FORWARD_EMAIL_TO || "").split(",")]
      .map((e) => e.trim().toLowerCase())
      .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && !e.endsWith(`@${EMAIL_DOMAIN}`))
  )
);

/** Pengirim email sistem (reset password, auto-reply, notifikasi). */
export const SYSTEM_FROM_ADDRESS = `noreply@${EMAIL_DOMAIN}`;
export const systemFrom = (label = "MongondowPedia") => `${label} <${SYSTEM_FROM_ADDRESS}>`;

/** Pengirim terusan cadangan (bila Worker gagal meneruskan). */
export const FORWARDER_FROM = `MongondowPedia Mail <forward@${EMAIL_DOMAIN}>`;

/** Alias yang boleh dipakai sbg "Dari" di Email Master (bisa ditambah di Pengaturan). */
export const DEFAULT_ALIASES = [
  SITE_MAIN_EMAIL,
  `info@${EMAIL_DOMAIN}`,
  `admin@${EMAIL_DOMAIN}`,
  `support@${EMAIL_DOMAIN}`,
  `noreply@${EMAIL_DOMAIN}`,
];

export const DEFAULT_DISPLAY_NAME = "MongondowPedia";

export const DEFAULT_SIGNATURE_HTML = `<p style="margin:0;color:#64748b;font-size:13px;line-height:1.5">--<br><strong style="color:#0f172a">MongondowPedia</strong><br>Portal Kebudayaan &amp; Bahasa Bolaang Mongondow Raya<br>${SITE_ADDRESS_FULL}<br><a href="https://mongondowpedia.com" style="color:#2563eb">mongondowpedia.com</a> · ${SITE_MAIN_EMAIL}</p>`;

export const EMAIL_ATTACHMENT_BUCKET = "email-attachments";

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[a-z]{2,}$/i;
export const isValidEmail = (e: string) => EMAIL_RE.test(e.trim());
export const isOwnDomain = (e: string) => e.trim().toLowerCase().endsWith(`@${EMAIL_DOMAIN}`);

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** HTML -> teks polos sederhana (snippet, alternatif text/plain). */
export function htmlToText(html: string): string {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

export function makeSnippet(text: string | null | undefined, html?: string | null): string {
  const base = (text && text.trim()) || (html ? htmlToText(html) : "");
  return base.replace(/\s+/g, " ").trim().slice(0, 220);
}

/** "Re: Fwd: Balas: Judul" -> "judul" (utk pengelompokan percakapan). */
export function normalizeSubject(subject: string): string {
  return subject
    .replace(/^(\s*(re|fw|fwd|aw|balas|bls|terusan|tr)\s*(\[\d+\])?\s*:\s*)+/i, "")
    .trim()
    .toLowerCase();
}

export const stripAngle = (id: string | null | undefined) =>
  (id || "").trim().replace(/^<|>$/g, "").trim() || null;
