/**
 * lib/email/send.ts
 * Kirim email dari Email Master via Resend (domain mongondowpedia.com sudah
 * terverifikasi) + simpan ke folder Terkirim/Terjadwal/Draf.
 */
import { Resend } from "resend";
import {
  OWNER_FORWARD_TO,
  escapeHtml,
  htmlToText,
  isOwnDomain,
  isValidEmail,
  makeSnippet,
  normalizeSubject,
} from "@/lib/email/config";
import {
  db,
  downloadAttachment,
  getMessage,
  getSettings,
  insertMessage,
  resolveThreadId,
  type EmailAddress,
  type EmailAttachment,
  type EmailMessageRow,
} from "@/lib/email/store";

export type ComposeInput = {
  draftId?: string | null;
  from: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  html: string;
  attachments?: EmailAttachment[];        // sudah di-upload ke bucket (lihat /api/admin/email/attachments)
  replyToMessageId?: string | null;       // balas/balas semua
  forwardOfMessageId?: string | null;     // teruskan (lampiran asli ikut bila includeOriginalAttachments)
  includeOriginalAttachments?: boolean;
  scheduledAt?: string | null;            // ISO; Resend mengirim pada waktu itu
  sentBy: string;
};

const MAX_RECIPIENTS = 50;
const MAX_TOTAL_ATTACHMENT_BYTES = 35 * 1024 * 1024;

function cleanList(list?: string[]) {
  return Array.from(new Set((list || []).map((e) => e.trim().toLowerCase()).filter(Boolean)));
}

export class ComposeError extends Error {}

function validate(input: ComposeInput, aliases: string[], requireRecipients: boolean) {
  const from = input.from.trim().toLowerCase();
  if (!isOwnDomain(from) || !aliases.map((a) => a.toLowerCase()).includes(from)) {
    throw new ComposeError(`Alamat pengirim ${from} belum terdaftar sebagai alias di Pengaturan.`);
  }
  const to = cleanList(input.to);
  const cc = cleanList(input.cc);
  const bcc = cleanList(input.bcc);
  const all = [...to, ...cc, ...bcc];
  const bad = all.filter((e) => !isValidEmail(e));
  if (bad.length) throw new ComposeError(`Alamat tidak valid: ${bad.join(", ")}`);
  if (requireRecipients && to.length === 0) throw new ComposeError("Isi minimal satu penerima (Kepada).");
  if (all.length > MAX_RECIPIENTS) throw new ComposeError(`Maksimal ${MAX_RECIPIENTS} penerima per email.`);
  if (requireRecipients && !input.subject.trim()) throw new ComposeError("Subjek wajib diisi.");
  return { from, to, cc, bcc };
}

const toAddr = (list: string[]): EmailAddress[] => list.map((address) => ({ address }));

export async function saveDraft(input: ComposeInput) {
  const settings = await getSettings();
  const { from, to, cc, bcc } = validate(input, settings.aliases, false);
  const original = input.replyToMessageId ? await getMessage(input.replyToMessageId) : null;
  const fields = {
    direction: "outbound" as const,
    folder: "drafts" as const,
    source: "composer" as const,
    mailbox: from,
    from_address: from,
    from_name: settings.displayName,
    to_addresses: toAddr(to),
    cc_addresses: toAddr(cc),
    bcc_addresses: toAddr(bcc),
    subject: input.subject.trim(),
    html_body: input.html,
    text_body: htmlToText(input.html),
    snippet: makeSnippet(null, input.html),
    attachments: input.attachments || [],
    in_reply_to: original?.message_id || null,
    delivery_status: "draft",
    is_read: true,
    sent_by: input.sentBy,
    received_at: new Date().toISOString(),
  };
  if (input.draftId) {
    const { data, error } = await db().from("email_messages").update(fields).eq("id", input.draftId).eq("folder", "drafts").select().single();
    if (error) throw error;
    return data as EmailMessageRow;
  }
  return insertMessage({ ...fields, thread_id: original?.thread_id || (await resolveThreadId({ subject: fields.subject })) });
}

export async function sendComposed(input: ComposeInput) {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new ComposeError("RESEND_API_KEY belum diset di server.");
  const settings = await getSettings();
  const { from, to, cc, bcc } = validate(input, settings.aliases, true);

  const original = input.replyToMessageId
    ? await getMessage(input.replyToMessageId)
    : input.forwardOfMessageId
      ? await getMessage(input.forwardOfMessageId)
      : null;

  // Header percakapan supaya balasan menyambung di klien penerima
  const headers: Record<string, string> = { "X-MongondowPedia-Sender": "email-master" };
  let references: string[] = [];
  if (input.replyToMessageId && original?.message_id) {
    references = [...(original.references_ids || []), original.message_id].slice(-20);
    headers["In-Reply-To"] = `<${original.message_id}>`;
    headers["References"] = references.map((r) => `<${r}>`).join(" ");
  }

  // Lampiran: unggahan baru + (opsional) lampiran asli saat meneruskan
  const attachmentMeta: EmailAttachment[] = [...(input.attachments || [])];
  if (input.forwardOfMessageId && input.includeOriginalAttachments && original?.attachments?.length) {
    attachmentMeta.push(...original.attachments.filter((a) => !a.inline));
  }
  const totalSize = attachmentMeta.reduce((n, a) => n + (a.size || 0), 0);
  if (totalSize > MAX_TOTAL_ATTACHMENT_BYTES) throw new ComposeError("Total lampiran melebihi 35 MB.");
  const attachments = await Promise.all(
    attachmentMeta.map(async (a) => ({
      filename: a.filename,
      content: await downloadAttachment(a.path),
      contentType: a.contentType,
    }))
  );

  const scheduledAt = input.scheduledAt && new Date(input.scheduledAt).getTime() > Date.now() + 60_000
    ? new Date(input.scheduledAt).toISOString()
    : null;

  const resend = new Resend(key);
  const { data, error } = await resend.emails.send({
    from: `${settings.displayName} <${from}>`,
    to,
    cc: cc.length ? cc : undefined,
    bcc: bcc.length ? bcc : undefined,
    subject: input.subject.trim(),
    html: input.html,
    text: htmlToText(input.html),
    replyTo: from,
    headers,
    attachments: attachments.length ? attachments : undefined,
    scheduledAt: scheduledAt || undefined,
  });
  if (error || !data?.id) throw new ComposeError(`Resend menolak: ${error?.message || "tanpa id"}`);

  const counterpart = to[0] || null;
  const draft = input.draftId ? await getMessage(input.draftId) : null;
  const threadId =
    original?.thread_id ||
    (draft?.folder === "drafts" ? draft.thread_id : null) ||
    (await resolveThreadId({ subject: input.subject, counterpart }));

  const row = {
    direction: "outbound" as const,
    folder: (scheduledAt ? "scheduled" : "sent") as "scheduled" | "sent",
    source: "composer" as const,
    mailbox: from,
    message_id: null,
    in_reply_to: input.replyToMessageId && original?.message_id ? original.message_id : null,
    references_ids: references,
    thread_id: threadId,
    from_address: from,
    from_name: settings.displayName,
    to_addresses: toAddr(to),
    cc_addresses: toAddr(cc),
    bcc_addresses: toAddr(bcc),
    subject: input.subject.trim(),
    snippet: makeSnippet(null, input.html),
    html_body: input.html,
    text_body: htmlToText(input.html),
    attachments: attachmentMeta,
    is_read: true,
    resend_id: data.id,
    delivery_status: scheduledAt ? "scheduled" : "sent",
    delivery_events: [{ type: scheduledAt ? "scheduled" : "sent", at: new Date().toISOString() }],
    scheduled_at: scheduledAt,
    sent_by: input.sentBy,
    received_at: new Date().toISOString(),
  };

  let saved: EmailMessageRow;
  if (input.draftId) {
    const { data: upd, error: updErr } = await db().from("email_messages").update(row).eq("id", input.draftId).select().single();
    saved = updErr ? await insertMessage(row) : (upd as EmailMessageRow);
  } else {
    saved = await insertMessage(row);
  }

  // Tandai email asli sudah dibalas
  if (input.replyToMessageId && original) {
    const labels = Array.from(new Set([...(original.labels || []), "dibalas"]));
    await db().from("email_messages").update({ labels, is_read: true }).eq("id", original.id);
  }
  return saved;
}

/** Batalkan kirim terjadwal (kembali ke Draf). */
export async function cancelScheduled(id: string) {
  const msg = await getMessage(id);
  if (!msg || msg.folder !== "scheduled" || !msg.resend_id) throw new ComposeError("Email ini tidak sedang terjadwal.");
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new ComposeError("RESEND_API_KEY belum diset di server.");
  const { error } = await new Resend(key).emails.cancel(msg.resend_id);
  if (error) {
    if (error.name === "restricted_api_key") {
      throw new ComposeError(
        "API key Resend saat ini hanya boleh mengirim (send-only), jadi jadwal tidak bisa dibatalkan dari sini. " +
          "Ganti RESEND_API_KEY di Vercel dengan key ber-akses penuh, atau batalkan email ini di dashboard Resend → Emails."
      );
    }
    throw new ComposeError(`Gagal membatalkan di Resend: ${error.message}`);
  }
  const { data, error: dbErr } = await db()
    .from("email_messages")
    .update({ folder: "drafts", delivery_status: "draft", scheduled_at: null, resend_id: null })
    .eq("id", id)
    .select()
    .single();
  if (dbErr) throw dbErr;
  return data as EmailMessageRow;
}

/**
 * Pesan dari formulir kontak situs -> masuk Email Master (label formulir-kontak)
 * supaya bisa dibalas langsung dari dashboard. Tidak melempar error.
 */
export async function recordContactFormMessage(input: {
  name: string;
  email: string;
  whatsapp?: string;
  message: string;
  mailbox: string;
  forwardedTo: string[];
}) {
  try {
    const subject = `Pesan formulir kontak dari ${input.name}`;
    const html = `<p><strong>Nama:</strong> ${escapeHtml(input.name)}<br><strong>Email:</strong> ${escapeHtml(input.email)}<br><strong>WhatsApp:</strong> ${escapeHtml(input.whatsapp || "-")}</p><p style="white-space:pre-wrap">${escapeHtml(input.message)}</p>`;
    await insertMessage({
      direction: "inbound",
      folder: "inbox",
      source: "contact_form",
      mailbox: input.mailbox,
      thread_id: await resolveThreadId({ subject: normalizeSubject(subject), counterpart: input.email }),
      from_address: input.email.toLowerCase(),
      from_name: input.name,
      to_addresses: [{ address: input.mailbox }],
      reply_to: [{ address: input.email.toLowerCase(), name: input.name }],
      subject,
      snippet: makeSnippet(input.message),
      text_body: `Nama: ${input.name}\nEmail: ${input.email}\nWhatsApp: ${input.whatsapp || "-"}\n\n${input.message}`,
      html_body: html,
      labels: ["formulir-kontak"],
      forwarded_to: input.forwardedTo,
      forward_status: input.forwardedTo.length >= OWNER_FORWARD_TO.length ? "ok" : input.forwardedTo.length ? "partial" : "failed",
      received_at: new Date().toISOString(),
    });
  } catch (e) {
    console.warn("[email] Gagal mencatat pesan formulir ke Email Master:", e instanceof Error ? e.message : e);
  }
}
