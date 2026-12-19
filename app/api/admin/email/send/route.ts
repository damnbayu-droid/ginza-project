import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-guard";
import { ComposeError, cancelScheduled, saveDraft, sendComposed, type ComposeInput } from "@/lib/email/send";

/**
 * POST /api/admin/email/send
 * { mode: "send" | "draft" | "cancel", ...ComposeInput }
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const { session, error: authError } = await requireAdmin(req);
  if (authError) return authError;

  try {
    const body = await req.json();
    const mode: string = body.mode || "send";

    if (mode === "cancel") {
      const message = await cancelScheduled(String(body.id || ""));
      return NextResponse.json({ success: true, message });
    }

    const input: ComposeInput = {
      draftId: typeof body.draftId === "string" ? body.draftId : null,
      from: String(body.from || ""),
      to: Array.isArray(body.to) ? body.to.map(String) : [],
      cc: Array.isArray(body.cc) ? body.cc.map(String) : [],
      bcc: Array.isArray(body.bcc) ? body.bcc.map(String) : [],
      subject: String(body.subject || "").slice(0, 300),
      html: String(body.html || "").slice(0, 500_000),
      attachments: Array.isArray(body.attachments) ? body.attachments.slice(0, 20) : [],
      replyToMessageId: typeof body.replyToMessageId === "string" ? body.replyToMessageId : null,
      forwardOfMessageId: typeof body.forwardOfMessageId === "string" ? body.forwardOfMessageId : null,
      includeOriginalAttachments: body.includeOriginalAttachments !== false,
      scheduledAt: typeof body.scheduledAt === "string" && body.scheduledAt ? body.scheduledAt : null,
      sentBy: session?.email || "owner",
    };

    // Lampiran wajib berasal dari bucket kita (folder outbound/ atau inbound/)
    if (input.attachments?.some((a) => typeof a?.path !== "string" || !/^(outbound|inbound)\//.test(a.path))) {
      return NextResponse.json({ error: "Lampiran tidak valid" }, { status: 400 });
    }

    const message = mode === "draft" ? await saveDraft(input) : await sendComposed(input);
    return NextResponse.json({ success: true, message });
  } catch (e) {
    if (e instanceof ComposeError) return NextResponse.json({ error: e.message }, { status: 400 });
    console.error("[admin/email/send] gagal:", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "Gagal mengirim email" }, { status: 500 });
  }
}
