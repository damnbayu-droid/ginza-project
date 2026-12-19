import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-guard";
import { signedAttachmentUrls, uploadAttachment } from "@/lib/email/store";

/**
 * POST /api/admin/email/attachments  (multipart, field "file", maks 4 MB / berkas —
 *      batas body fungsi Vercel ±4,5 MB) -> metadata lampiran utk composer.
 * GET  /api/admin/email/attachments?path=...&download=1 -> redirect ke signed URL 60 dtk.
 */
export const dynamic = "force-dynamic";

const MAX_BYTES = 4 * 1024 * 1024;

export async function POST(req: NextRequest) {
  const { error: authError } = await requireAdmin(req);
  if (authError) return authError;

  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "Berkas tidak ada" }, { status: 400 });
    if (file.size > MAX_BYTES) return NextResponse.json({ error: "Maksimal 4 MB per berkas" }, { status: 413 });

    const prefix = `outbound/${new Date().toISOString().slice(0, 7)}`;
    const path = await uploadAttachment(prefix, file.name, Buffer.from(await file.arrayBuffer()), file.type);
    return NextResponse.json({
      attachment: { filename: file.name, contentType: file.type || "application/octet-stream", size: file.size, path },
    });
  } catch (e) {
    console.error("[admin/email/attachments] upload gagal:", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "Gagal mengunggah" }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const { error: authError } = await requireAdmin(req);
  if (authError) return authError;

  const url = new URL(req.url);
  const path = url.searchParams.get("path") || "";
  if (!/^(outbound|inbound)\/[\w\-./() ]+$/.test(path) || path.includes("..")) {
    return NextResponse.json({ error: "Path tidak valid" }, { status: 400 });
  }
  const urls = await signedAttachmentUrls([path], 60, url.searchParams.get("download") === "1");
  if (!urls[path]) return NextResponse.json({ error: "Lampiran tidak ditemukan" }, { status: 404 });
  return NextResponse.redirect(urls[path]);
}
