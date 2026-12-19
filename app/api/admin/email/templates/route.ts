import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-guard";
import { db } from "@/lib/email/store";

/** Template / balasan cepat Email Master (CRUD, khusus owner). */
export const dynamic = "force-dynamic";

const clean = (b: Record<string, unknown>) => ({
  name: String(b.name || "").trim().slice(0, 80),
  subject: String(b.subject || "").slice(0, 300),
  body_html: String(b.body_html || "").slice(0, 100_000),
});

export async function GET(req: NextRequest) {
  const { error: authError } = await requireAdmin(req);
  if (authError) return authError;
  const { data, error } = await db().from("email_templates").select("*").order("name");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ templates: data || [] });
}

export async function POST(req: NextRequest) {
  const { error: authError } = await requireAdmin(req);
  if (authError) return authError;
  const row = clean(await req.json());
  if (!row.name) return NextResponse.json({ error: "Nama template wajib" }, { status: 400 });
  const { data, error } = await db().from("email_templates").insert(row).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ template: data });
}

export async function PUT(req: NextRequest) {
  const { error: authError } = await requireAdmin(req);
  if (authError) return authError;
  const body = await req.json();
  const row = clean(body);
  if (!body.id || !row.name) return NextResponse.json({ error: "id & nama wajib" }, { status: 400 });
  const { data, error } = await db().from("email_templates").update(row).eq("id", body.id).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ template: data });
}

export async function DELETE(req: NextRequest) {
  const { error: authError } = await requireAdmin(req);
  if (authError) return authError;
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id wajib" }, { status: 400 });
  const { error } = await db().from("email_templates").delete().eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true });
}
