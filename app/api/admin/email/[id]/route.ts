import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-guard";
import { db, getMessage, getThread, signedAttachmentUrls } from "@/lib/email/store";

/**
 * GET /api/admin/email/[id] — isi pesan + seluruh percakapan + URL lampiran
 * bertanda tangan (1 jam). Menandai pesan sudah dibaca.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error: authError } = await requireAdmin(req);
  if (authError) return authError;

  try {
    const { id } = await params;
    const message = await getMessage(id);
    if (!message) return NextResponse.json({ error: "Email tidak ditemukan" }, { status: 404 });

    const thread = message.folder === "drafts" ? [message] : await getThread(message.thread_id);
    if (!message.is_read) {
      await db().from("email_messages").update({ is_read: true }).eq("id", id);
      message.is_read = true;
      for (const m of thread) if (m.id === id) m.is_read = true;
    }

    const paths = Array.from(new Set(thread.flatMap((m) => (m.attachments || []).map((a) => a.path))));
    const attachmentUrls = await signedAttachmentUrls(paths);

    return NextResponse.json({ message, thread, attachmentUrls });
  } catch (e) {
    console.error("[admin/email/:id] GET gagal:", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "Gagal memuat email" }, { status: 500 });
  }
}
