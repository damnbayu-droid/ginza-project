import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase-auth-server";
import { finalizeOAuthLogin } from "@/lib/auth-finalize-login";

/**
 * app/auth/callback/route.ts
 * Callback standar Supabase Auth (PKCE) — dituju oleh alur lama
 * `signInWithOAuth({ provider: 'google' })` (cadangan di /auth/google bila
 * GOOGLE_CLIENT_ID/SECRET belum diset). Alur utama kini /auth/google/callback.
 *
 * Setelah sesi Supabase terbentuk, sinkronisasi profil + cookie `myai_session`
 * + redirect per role ditangani `finalizeOAuthLogin()`.
 */
export async function GET(req: NextRequest) {
  const { searchParams, origin } = new URL(req.url);
  const code = searchParams.get("code");
  const next = searchParams.get("next") ?? "/u";

  if (code) {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);

    if (!error) {
      const res = await finalizeOAuthLogin(supabase, origin, next);
      if (res) return res;
    }
  }

  // Jika gagal, kembalikan ke /login dengan pesan ramah
  return NextResponse.redirect(`${origin}/login?error=oauth_gagal`);
}
