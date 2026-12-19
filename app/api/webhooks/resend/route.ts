import { NextRequest, NextResponse } from "next/server";
import { Resend } from "resend";
import { db } from "@/lib/email/store";

/**
 * app/api/webhooks/resend/route.ts
 * Status pengiriman email keluar (Email Master & email sistem) dari Resend:
 * sent / delivered / opened / clicked / bounced / complained / failed ...
 *
 * Wajib bertanda tangan (Svix) dgn RESEND_WEBHOOK_SECRET. Dulu endpoint ini
 * menerima POST apa pun tanpa verifikasi & mendengarkan event yg salah
 * (email.created) -> siapa pun bisa menyuntik "pesan masuk" palsu.
 * Email MASUK kini lewat /api/email/inbound (Cloudflare Email Worker).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Urutan "kemajuan" status — status lebih rendah tidak menimpa yang lebih tinggi.
const RANK: Record<string, number> = {
  scheduled: 0,
  sent: 1,
  delivery_delayed: 2,
  delivered: 3,
  opened: 4,
  clicked: 5,
};
const TERMINAL = new Set(["bounced", "complained", "failed", "suppressed"]);

export async function POST(req: NextRequest) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "RESEND_WEBHOOK_SECRET belum diset" }, { status: 503 });

  const payload = await req.text();
  let event: { type: string; created_at?: string; data?: Record<string, unknown> };
  try {
    event = new Resend(process.env.RESEND_API_KEY || "re_verify_only").webhooks.verify({
      payload,
      headers: {
        id: req.headers.get("svix-id") || "",
        timestamp: req.headers.get("svix-timestamp") || "",
        signature: req.headers.get("svix-signature") || "",
      },
      webhookSecret: secret,
    }) as unknown as typeof event;
  } catch {
    return NextResponse.json({ error: "Tanda tangan webhook tidak valid" }, { status: 401 });
  }

  const status = event.type?.startsWith("email.") ? event.type.slice("email.".length) : null;
  const emailId = typeof event.data?.email_id === "string" ? event.data.email_id : null;
  if (!status || !emailId || status === "received") return NextResponse.json({ received: true });

  try {
    const { data: msg } = await db()
      .from("email_messages")
      .select("id,delivery_status,delivery_events,folder")
      .eq("resend_id", emailId)
      .maybeSingle();
    if (msg) {
      const bounce = event.data?.bounce as { message?: string } | undefined;
      const failed = event.data?.failed as { reason?: string } | undefined;
      const click = event.data?.click as { link?: string } | undefined;
      const detail = bounce?.message || failed?.reason || click?.link;
      const events = [
        ...((msg.delivery_events as unknown[]) || []),
        { type: status, at: event.created_at || new Date().toISOString(), ...(detail ? { detail } : {}) },
      ].slice(-50);

      const current = msg.delivery_status || "sent";
      const next =
        TERMINAL.has(status) || TERMINAL.has(current)
          ? TERMINAL.has(current) ? current : status
          : (RANK[status] ?? 0) >= (RANK[current] ?? 0) ? status : current;

      await db()
        .from("email_messages")
        .update({
          delivery_status: next,
          delivery_events: events,
          // Email terjadwal yg sudah benar-benar terkirim pindah ke Terkirim
          ...(msg.folder === "scheduled" && status !== "scheduled" ? { folder: "sent" } : {}),
        })
        .eq("id", msg.id);
    }
  } catch (e) {
    console.warn("[Webhook Resend] Gagal memperbarui status:", e instanceof Error ? e.message : e);
  }
  return NextResponse.json({ received: true });
}
