import { NextResponse } from "next/server";
import type { createSupabaseServerClient } from "@/lib/supabase-auth-server";
import { supabaseAdmin } from "@/lib/supabase";
import { createSession } from "@/lib/auth";

type ServerSupabase = Awaited<ReturnType<typeof createSupabaseServerClient>>;

/**
 * lib/auth-finalize-login.ts
 * Langkah bersama setelah sesi Supabase terbentuk dari login Google — dipakai
 * oleh /auth/callback (alur lama via Supabase) dan /auth/google/callback (alur
 * langsung di mongondowpedia.com).
 *
 * Sinkronkan profil user, buat HTTP-only cookie `myai_session` via
 * `createSession()`, lalu arahkan user ke portal yang sesuai:
 * owner / developer / admin -> /dashboard
 * verificator -> /verifikator
 * user -> /u
 *
 * Return null kalau user tidak bisa dibaca (pemanggil yang mengarahkan ke /login).
 */
export async function finalizeOAuthLogin(
  supabase: ServerSupabase,
  origin: string,
  next: string
): Promise<NextResponse | null> {
  const { data: { user } } = await supabase.auth.getUser();

  if (!user || !user.email) return null;

  const displayName =
    user.user_metadata?.full_name ||
    user.user_metadata?.name ||
    user.email.split("@")[0] ||
    "User";
  const avatarUrl = user.user_metadata?.avatar_url || null;

  // Auto-provision user in gw_users if needed
  let userRole = "user";
  if (supabaseAdmin) {
    try {
      const { data: existingGwUser } = await supabaseAdmin
        .from("gw_users")
        .select("role")
        .eq("email", user.email)
        .maybeSingle();

      if (existingGwUser?.role) {
        userRole = existingGwUser.role;
      } else {
        // Cek role admin/owner dari env
        const adminEmail = process.env.ADMIN_EMAIL || "damnbayu@gmail.com";
        if (user.email.toLowerCase() === adminEmail.toLowerCase()) {
          userRole = "owner";
        }
      }

      // Tabel profiles cuma menerima 'user' | 'verificator' | 'admin'
      // (constraint profiles_role_check). Dulu role 'owner' ditulis apa adanya
      // -> update/insert GAGAL diam-diam & owner tercatat 'user' di profil.
      // owner/developer disimpan sbg 'admin', sama dgn pemetaan jalur JWT di
      // getCurrentUserProfile(). userRole asli tetap dipakai utk redirect &
      // cookie myai_session di bawah.
      const profileRole =
        userRole === "owner" || userRole === "developer"
          ? "admin"
          : ["user", "verificator", "admin"].includes(userRole)
            ? userRole
            : "user";

      // Cek dulu apakah profil sudah ada -- KALAU SUDAH, jangan timpa
      // display_name/avatar_url dgn data Google setiap login. Sebelumnya
      // upsert tanpa cek ini bikin foto & nama custom yg user simpan di
      // tab Profil hilang lagi tiap kali mereka login ulang (laporan Boss
      // Bayu: "tidak pernah ada foto yang bisa tampil dengan baik").
      const { data: existingProfile } = await supabaseAdmin
        .from("profiles")
        .select("id")
        .eq("id", user.id)
        .maybeSingle();

      const { error: profileError } = existingProfile
        ? await supabaseAdmin
            .from("profiles")
            .update({ role: profileRole, updated_at: new Date().toISOString() })
            .eq("id", user.id)
        : await supabaseAdmin.from("profiles").insert({
            id: user.id,
            display_name: displayName,
            avatar_url: avatarUrl,
            role: profileRole,
          });
      if (profileError) {
        console.warn("[auth/finalize] Gagal tulis profiles:", profileError.message);
      }
    } catch (e) {
      console.warn("[auth/finalize] Gagal sync profiles:", e);
    }
  }

  // Tentukan rute redirect berdasarkan role
  let targetRoute = next;
  if (userRole === "admin" || userRole === "owner" || userRole === "developer") {
    targetRoute = "/dashboard";
  } else if (userRole === "verificator") {
    targetRoute = "/verifikator";
  } else {
    targetRoute = "/u";
  }

  // BUAT SAKTI: Set HTTP-Only Cookie myai_session!
  const res = NextResponse.redirect(`${origin}${targetRoute}`);
  await createSession(res, { email: user.email, role: userRole });
  return res;
}
