import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-guard";
import { OWNER_FORWARD_TO, isOwnDomain, isValidEmail } from "@/lib/email/config";
import { db, getSettings, saveSettings } from "@/lib/email/store";

/**
 * GET /api/admin/email/settings -> pengaturan + daftar terusan + status setup
 * PUT /api/admin/email/settings -> simpan pengaturan (nama, tanda tangan, alias, default)
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { error: authError } = await requireAdmin(req);
  if (authError) return authError;

  try {
    const settings = await getSettings();
    const [{ data: lastInbound }, { data: lastEvent }, { count: inboundCount }] = await Promise.all([
      db().from("email_messages").select("received_at").eq("direction", "inbound").eq("source", "email")
        .order("received_at", { ascending: false }).limit(1).maybeSingle(),
      db().from("email_messages").select("updated_at").eq("direction", "outbound")
        .not("delivery_status", "in", "(sent,scheduled,draft)").order("updated_at", { ascending: false }).limit(1).maybeSingle(),
      db().from("email_messages").select("id", { count: "exact", head: true }).eq("direction", "inbound").eq("source", "email"),
    ]);

    return NextResponse.json({
      settings,
      forwardTo: OWNER_FORWARD_TO,
      setup: {
        resendKey: Boolean(process.env.RESEND_API_KEY),
        inboundSecret: Boolean(process.env.EMAIL_INBOUND_SECRET),
        webhookSecret: Boolean(process.env.RESEND_WEBHOOK_SECRET),
        lastInboundAt: lastInbound?.received_at || null,
        inboundCount: inboundCount || 0,
        lastDeliveryEventAt: lastEvent?.updated_at || null,
      },
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Gagal memuat pengaturan" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const { error: authError } = await requireAdmin(req);
  if (authError) return authError;

  try {
    const body = await req.json();
    const patch: Parameters<typeof saveSettings>[0] = {};

    if (typeof body.displayName === "string") {
      const v = body.displayName.replace(/[<>"]/g, "").trim().slice(0, 80);
      if (!v) return NextResponse.json({ error: "Nama tampilan wajib diisi" }, { status: 400 });
      patch.displayName = v;
    }
    if (typeof body.signatureHtml === "string") patch.signatureHtml = body.signatureHtml.slice(0, 20_000);
    if (typeof body.autoSignature === "boolean") patch.autoSignature = body.autoSignature;
    if (Array.isArray(body.aliases)) {
      const aliases = Array.from(new Set(body.aliases.map((a: unknown) => String(a).trim().toLowerCase()).filter(Boolean))) as string[];
      const bad = aliases.filter((a) => !isValidEmail(a) || !isOwnDomain(a));
      if (bad.length) return NextResponse.json({ error: `Alias harus @mongondowpedia.com: ${bad.join(", ")}` }, { status: 400 });
      if (!aliases.length) return NextResponse.json({ error: "Minimal satu alias" }, { status: 400 });
      patch.aliases = aliases.slice(0, 30);
    }
    if (typeof body.defaultFrom === "string") patch.defaultFrom = body.defaultFrom.trim().toLowerCase();

    const settings = await saveSettings(patch);
    return NextResponse.json({ success: true, settings });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Gagal menyimpan pengaturan" }, { status: 500 });
  }
}
