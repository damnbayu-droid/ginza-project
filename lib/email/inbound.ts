/**
 * lib/email/inbound.ts
 * Simpan email masuk (MIME mentah dari Cloudflare Email Worker) ke Email Master,
 * lalu jalankan terusan CADANGAN via Resend bila Worker gagal meneruskan ke
 * sebagian/semua owner/admin.
 */
import PostalMime, { type Address } from "postal-mime";
import { randomUUID } from "crypto";
import { Resend } from "resend";
import {
  EMAIL_DOMAIN,
  FORWARDER_FROM,
  OWNER_FORWARD_TO,
  escapeHtml,
  isOwnDomain,
  makeSnippet,
  stripAngle,
} from "@/lib/email/config";
import {
  db,
  insertMessage,
  resolveThreadId,
  uploadAttachment,
  type EmailAddress,
  type EmailAttachment,
  type EmailMessageRow,
} from "@/lib/email/store";

const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

function flattenAddresses(list?: Address[] | Address): EmailAddress[] {
  const arr = !list ? [] : Array.isArray(list) ? list : [list];
  const out: EmailAddress[] = [];
  for (const a of arr) {
    if (a.address) out.push({ address: a.address.toLowerCase(), name: a.name || undefined });
    else if (a.group) for (const g of a.group) if (g.address) out.push({ address: g.address.toLowerCase(), name: g.name || undefined });
  }
  return out;
}

export type IngestInput = {
  raw: ArrayBuffer;
  envelopeFrom?: string | null;
  envelopeTo?: string | null;
  forwardedTo?: string[];
  forwardFailed?: string[];
  rawSize?: number;
  truncated?: boolean;
};

export async function ingestRawEmail(input: IngestInput): Promise<{ row: EmailMessageRow | null; duplicate: boolean }> {
  const parsed = await PostalMime.parse(input.raw, { attachmentEncoding: "arraybuffer" });

  const messageId = stripAngle(parsed.messageId) || `${randomUUID()}@inbound.${EMAIL_DOMAIN}`;

  // Worker bisa mengirim ulang (retry) atau satu email ditujukan ke 2 alias.
  const { data: existing } = await db()
    .from("email_messages")
    .select("id")
    .eq("direction", "inbound")
    .eq("message_id", messageId)
    .maybeSingle();
  if (existing) return { row: null, duplicate: true };

  const from = flattenAddresses(parsed.from)[0] || { address: (input.envelopeFrom || "").toLowerCase() };
  const to = flattenAddresses(parsed.to);
  const cc = flattenAddresses(parsed.cc);
  const replyTo = flattenAddresses(parsed.replyTo);
  const references = (parsed.references || "")
    .split(/\s+/)
    .map((r) => stripAngle(r))
    .filter(Boolean) as string[];
  const inReplyTo = stripAngle(parsed.inReplyTo);
  const subject = (parsed.subject || "").trim() || "(tanpa subjek)";

  const mailbox =
    (input.envelopeTo || "").toLowerCase() ||
    [...to, ...cc].find((a) => isOwnDomain(a.address))?.address ||
    null;

  const threadId = await resolveThreadId({ inReplyTo, references, subject, counterpart: from.address });

  // Lampiran -> bucket privat (dilewati bila email dipotong karena terlalu besar)
  const attachments: EmailAttachment[] = [];
  if (!input.truncated) {
    const prefix = `inbound/${new Date().toISOString().slice(0, 7)}/${randomUUID().slice(0, 12)}`;
    for (const att of parsed.attachments) {
      const content = att.content as ArrayBuffer;
      const size = content?.byteLength || 0;
      if (!size || size > MAX_ATTACHMENT_BYTES) continue;
      try {
        const path = await uploadAttachment(prefix, att.filename || "lampiran", content, att.mimeType);
        attachments.push({
          filename: att.filename || "lampiran",
          contentType: att.mimeType || "application/octet-stream",
          size,
          path,
          contentId: att.contentId ? att.contentId.replace(/^<|>$/g, "") : null,
          inline: att.disposition === "inline" || Boolean(att.related),
        });
      } catch (e) {
        console.warn("[email/inbound] Gagal simpan lampiran:", e instanceof Error ? e.message : e);
      }
    }
  }

  const forwardedTo = (input.forwardedTo || []).filter(Boolean);
  const failed = (input.forwardFailed || []).filter(Boolean);
  // Penerima yg belum menerima terusan dari Worker (gagal / tidak dilaporkan)
  const missing = OWNER_FORWARD_TO.filter((a) => !forwardedTo.includes(a));
  const needBackup = Array.from(new Set([...failed, ...missing]));

  let row: EmailMessageRow;
  try {
    row = await insertMessage({
      direction: "inbound",
      folder: "inbox",
      source: "email",
      mailbox,
      message_id: messageId,
      in_reply_to: inReplyTo,
      references_ids: references,
      thread_id: threadId,
      from_address: from.address,
      from_name: from.name || null,
      to_addresses: to,
      cc_addresses: cc,
      reply_to: replyTo,
      subject,
      snippet: makeSnippet(parsed.text, parsed.html),
      text_body: parsed.text || null,
      html_body: parsed.html || null,
      headers: parsed.headers.slice(0, 80).map((h) => ({ key: h.originalKey || h.key, value: h.value })),
      attachments,
      forwarded_to: forwardedTo,
      forward_status: needBackup.length === 0 ? "ok" : forwardedTo.length ? "partial" : "failed",
      raw_size: input.rawSize ?? input.raw.byteLength,
      truncated: Boolean(input.truncated),
      received_at: new Date().toISOString(),
    });
  } catch (e: unknown) {
    // Balapan dgn retry Worker -> unique index dedupe
    if (typeof e === "object" && e && "code" in e && (e as { code: string }).code === "23505") {
      return { row: null, duplicate: true };
    }
    throw e;
  }

  if (needBackup.length) {
    await backupForward(row, parsed.html || null, parsed.text || null, needBackup);
  }

  return { row, duplicate: false };
}

/** Terusan cadangan via Resend (Reply-To = pengirim asli, jadi "Balas" di Gmail langsung ke pengirim). */
async function backupForward(row: EmailMessageRow, html: string | null, text: string | null, to: string[]) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return;
  try {
    const resend = new Resend(key);
    const header = `<div style="font:13px/1.5 -apple-system,Segoe UI,Arial,sans-serif;color:#334155;background:#f1f5f9;border:1px solid #e2e8f0;border-radius:10px;padding:12px 14px;margin:0 0 16px">
      <strong>Diteruskan oleh MongondowPedia Email Master</strong><br>
      Dari: ${escapeHtml(row.from_name ? `${row.from_name} <${row.from_address}>` : row.from_address)}<br>
      Untuk: ${escapeHtml(row.mailbox || row.to_addresses.map((a) => a.address).join(", "))}<br>
      Subjek: ${escapeHtml(row.subject)}${
        row.attachments.length
          ? `<br>Lampiran: ${row.attachments.length} berkas (buka di Admin Dashboard → Email Master)`
          : ""
      }
    </div>`;
    const body = html || `<pre style="white-space:pre-wrap;font:14px/1.6 -apple-system,Segoe UI,Arial,sans-serif">${escapeHtml(text || "")}</pre>`;
    const { error } = await resend.emails.send({
      from: FORWARDER_FROM,
      to,
      replyTo: row.from_address || undefined,
      subject: row.subject,
      html: header + body,
      text: text || undefined,
      headers: { "X-MongondowPedia-Forwarded": "1" },
    });
    if (error) throw new Error(error.message);
    await db()
      .from("email_messages")
      .update({
        forwarded_to: Array.from(new Set([...row.forwarded_to, ...to])),
        forward_status: "backup_sent",
      })
      .eq("id", row.id);
  } catch (e) {
    console.warn("[email/inbound] Terusan cadangan gagal:", e instanceof Error ? e.message : e);
  }
}
