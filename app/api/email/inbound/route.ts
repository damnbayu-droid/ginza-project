import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { ingestRawEmail } from "@/lib/email/inbound";

/**
 * app/api/email/inbound/route.ts
 * Dipanggil Cloudflare Email Worker (cloudflare/email-worker/worker.js) untuk
 * SETIAP email ke *@mongondowpedia.com — body = MIME mentah (message/rfc822).
 * Worker sudah meneruskan email ke owner/admin; di sini email disimpan ke
 * Email Master + terusan cadangan bila Worker melaporkan kegagalan.
 *
 * Auth: header `Authorization: Bearer <EMAIL_INBOUND_SECRET>` (sama di Vercel & Worker).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(req: NextRequest) {
  const secret = process.env.EMAIL_INBOUND_SECRET;
  if (!secret) return false;
  const given = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

const list = (v: string | null) =>
  (v || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

export async function POST(req: NextRequest) {
  if (!process.env.EMAIL_INBOUND_SECRET) {
    return NextResponse.json({ error: "EMAIL_INBOUND_SECRET belum diset" }, { status: 503 });
  }
  if (!authorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const raw = await req.arrayBuffer();
    if (!raw.byteLength) return NextResponse.json({ error: "Body kosong" }, { status: 400 });

    const { row, duplicate } = await ingestRawEmail({
      raw,
      envelopeFrom: req.headers.get("x-envelope-from"),
      envelopeTo: req.headers.get("x-envelope-to"),
      forwardedTo: list(req.headers.get("x-forwarded-to")),
      forwardFailed: list(req.headers.get("x-forward-failed")),
      rawSize: Number(req.headers.get("x-raw-size")) || raw.byteLength,
      truncated: req.headers.get("x-truncated") === "1",
    });
    return NextResponse.json({ ok: true, duplicate, id: row?.id ?? null });
  } catch (e) {
    console.error("[email/inbound] Gagal memproses email:", e);
    // 500 -> Worker mencatat di log-nya; email tetap sudah diteruskan oleh Worker.
    return NextResponse.json({ error: "Gagal memproses email" }, { status: 500 });
  }
}
