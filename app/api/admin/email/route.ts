import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-guard";
import { db, LIST_COLUMNS, removeAttachments, type EmailAttachment } from "@/lib/email/store";

/**
 * app/api/admin/email/route.ts — Email Master (khusus owner)
 * GET    daftar pesan per folder + pencarian + hitungan folder
 * PATCH  aksi massal: read/unread/star/unstar/archive/inbox/spam/notspam/trash/restore/addLabel/removeLabel
 * DELETE hapus permanen (hanya dari Sampah/Draf) atau { emptyTrash: true }
 */
export const dynamic = "force-dynamic";

const PAGE_SIZE = 40;
const FOLDERS = ["inbox", "starred", "unread", "sent", "scheduled", "drafts", "archive", "spam", "trash", "all"] as const;
type ListFolder = (typeof FOLDERS)[number];

export async function GET(req: NextRequest) {
  const { error: authError } = await requireAdmin(req);
  if (authError) return authError;

  try {
    const url = new URL(req.url);
    const folder = (FOLDERS as readonly string[]).includes(url.searchParams.get("folder") || "")
      ? (url.searchParams.get("folder") as ListFolder)
      : "inbox";
    const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
    const mailbox = url.searchParams.get("mailbox") || "";
    const label = url.searchParams.get("label") || "";
    const q = (url.searchParams.get("q") || "").replace(/[",()%\\*]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);

    let query = db().from("email_messages").select(LIST_COLUMNS, { count: "exact" });
    if (folder === "starred") query = query.eq("is_starred", true).not("folder", "in", "(trash,spam)");
    else if (folder === "unread") query = query.eq("folder", "inbox").eq("is_read", false);
    else if (folder === "all") query = query.not("folder", "in", "(trash,spam,drafts)");
    else query = query.eq("folder", folder);
    if (mailbox) query = query.eq("mailbox", mailbox.toLowerCase());
    if (label) query = query.contains("labels", [label]);
    if (q) {
      query = query.or(
        [
          `subject.ilike."%${q}%"`,
          `from_address.ilike."%${q}%"`,
          `from_name.ilike."%${q}%"`,
          `snippet.ilike."%${q}%"`,
          `search.wfts(simple)."${q}"`,
        ].join(",")
      );
    }
    query = folder === "scheduled"
      ? query.order("scheduled_at", { ascending: true, nullsFirst: false })
      : query.order("received_at", { ascending: false });

    const from = (page - 1) * PAGE_SIZE;
    const { data: messages, count, error } = await query.range(from, from + PAGE_SIZE - 1);
    if (error) throw error;

    // Jumlah pesan per percakapan (utk lencana)
    const threadIds = Array.from(new Set((messages || []).map((m) => (m as { thread_id: string }).thread_id)));
    const threadCounts: Record<string, number> = {};
    if (threadIds.length) {
      const { data: tRows } = await db()
        .from("email_messages")
        .select("thread_id")
        .in("thread_id", threadIds)
        .neq("folder", "drafts")
        .limit(2000);
      for (const r of tRows || []) threadCounts[r.thread_id] = (threadCounts[r.thread_id] || 0) + 1;
    }

    const base = () => db().from("email_messages").select("id", { count: "exact", head: true });
    const headCount = async (build: (b: ReturnType<typeof base>) => ReturnType<typeof base>) => {
      const { count: c } = await build(base());
      return c || 0;
    };
    const [unread, drafts, scheduled, spamUnread, starred, trash] = await Promise.all([
      headCount((b) => b.eq("folder", "inbox").eq("is_read", false)),
      headCount((b) => b.eq("folder", "drafts")),
      headCount((b) => b.eq("folder", "scheduled")),
      headCount((b) => b.eq("folder", "spam").eq("is_read", false)),
      headCount((b) => b.eq("is_starred", true).not("folder", "in", "(trash,spam)")),
      headCount((b) => b.eq("folder", "trash")),
    ]);

    // Daftar kotak surat & label utk filter
    const { data: meta } = await db()
      .from("email_messages")
      .select("mailbox,labels")
      .order("received_at", { ascending: false })
      .limit(1500);
    const mailboxes = Array.from(new Set((meta || []).map((m) => m.mailbox).filter(Boolean))).sort();
    const labels = Array.from(new Set((meta || []).flatMap((m) => m.labels || []))).sort();

    return NextResponse.json({
      messages: messages || [],
      total: count || 0,
      page,
      pageSize: PAGE_SIZE,
      threadCounts,
      counts: { unread, drafts, scheduled, spamUnread, starred, trash },
      mailboxes,
      labels,
    });
  } catch (e) {
    console.error("[admin/email] GET gagal:", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "Gagal memuat email" }, { status: 500 });
  }
}

type Row = { id: string; folder: string; direction: string; labels: string[] | null; previous_folder: string | null };

export async function PATCH(req: NextRequest) {
  const { error: authError } = await requireAdmin(req);
  if (authError) return authError;

  try {
    const body = await req.json();
    const ids: string[] = Array.isArray(body.ids) ? body.ids.filter((x: unknown) => typeof x === "string").slice(0, 200) : [];
    const action: string = body.action;
    const label: string = typeof body.label === "string" ? body.label.trim().toLowerCase().replace(/[^\w\- ]+/g, "").slice(0, 40) : "";
    if (!ids.length || !action) return NextResponse.json({ error: "ids & action wajib" }, { status: 400 });

    const { data: rows, error } = await db()
      .from("email_messages")
      .select("id,folder,direction,labels,previous_folder")
      .in("id", ids);
    if (error) throw error;

    const home = (r: Row) => (r.direction === "inbound" ? "inbox" : "sent");
    const moving = ["archive", "inbox", "spam", "notspam", "trash", "restore"].includes(action);
    let skipped = 0;

    const updates = (rows as Row[]).map((r) => {
      if (moving && r.folder === "scheduled") { skipped++; return null; }
      switch (action) {
        case "read": return { is_read: true };
        case "unread": return { is_read: false };
        case "star": return { is_starred: true };
        case "unstar": return { is_starred: false };
        case "archive": return r.folder === "drafts" ? null : { folder: "archive", previous_folder: r.folder };
        case "inbox": return { folder: home(r), previous_folder: r.folder };
        case "spam": return { folder: "spam", previous_folder: r.folder };
        case "notspam": return { folder: "inbox", previous_folder: r.folder };
        case "trash": return { folder: "trash", previous_folder: r.folder };
        case "restore": {
          const prev = r.previous_folder && r.previous_folder !== "trash" ? r.previous_folder : home(r);
          return { folder: prev, previous_folder: null };
        }
        case "addLabel":
          return label ? { labels: Array.from(new Set([...(r.labels || []), label])) } : null;
        case "removeLabel":
          return { labels: (r.labels || []).filter((l) => l !== label) };
        default:
          return null;
      }
    });

    await Promise.all(
      (rows as Row[]).map((r, i) =>
        updates[i] ? db().from("email_messages").update(updates[i]!).eq("id", r.id) : Promise.resolve(null)
      )
    );
    return NextResponse.json({ success: true, updated: updates.filter(Boolean).length, skipped });
  } catch (e) {
    console.error("[admin/email] PATCH gagal:", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "Gagal memperbarui" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const { error: authError } = await requireAdmin(req);
  if (authError) return authError;

  try {
    const body = await req.json().catch(() => ({}));
    let query = db().from("email_messages").select("id,attachments").in("folder", ["trash", "drafts"]);
    if (body.emptyTrash === true) query = db().from("email_messages").select("id,attachments").eq("folder", "trash");
    else {
      const ids: string[] = Array.isArray(body.ids) ? body.ids.slice(0, 200) : [];
      if (!ids.length) return NextResponse.json({ error: "ids wajib" }, { status: 400 });
      query = query.in("id", ids);
    }
    const { data: rows, error } = await query.limit(1000);
    if (error) throw error;
    const ids = (rows || []).map((r) => r.id);
    if (!ids.length) return NextResponse.json({ success: true, deleted: 0 });

    // Lampiran bisa dipakai bersama (mis. email terusan memakai lampiran asli):
    // hapus file hanya bila tidak dirujuk pesan lain yang tersisa.
    const paths = Array.from(new Set((rows || []).flatMap((r) => ((r.attachments as EmailAttachment[]) || []).map((a) => a.path))));
    const orphan: string[] = [];
    for (const p of paths) {
      const { count } = await db()
        .from("email_messages")
        .select("id", { count: "exact", head: true })
        .contains("attachments", [{ path: p }])
        .not("id", "in", `(${ids.join(",")})`);
      if (!count) orphan.push(p);
    }

    const { error: delErr } = await db().from("email_messages").delete().in("id", ids);
    if (delErr) throw delErr;
    await removeAttachments(orphan).catch(() => {});
    return NextResponse.json({ success: true, deleted: ids.length });
  } catch (e) {
    console.error("[admin/email] DELETE gagal:", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "Gagal menghapus" }, { status: 500 });
  }
}
