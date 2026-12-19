import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase-auth-server";
import { finalizeOAuthLogin } from "@/lib/auth-finalize-login";

/**
 * app/auth/google/callback/route.ts
 * Google mengembalikan user ke sini (redirect_uri di domain kita sendiri).
 * Tukar `code` -> id_token di server, lalu serahkan id_token ke Supabase via
 * `signInWithIdToken` sehingga sesi Supabase tetap terbentuk seperti biasa.
 * Setelah itu langkahnya sama dengan /auth/callback (finalizeOAuthLogin).
 */
export const dynamic = "force-dynamic";

// Nama yang sama dipakai di ../route.ts
const GOOGLE_STATE_COOKIE = "g_oauth_state";

export async function GET(req: NextRequest) {
  const { origin, searchParams } = new URL(req.url);

  const fail = (reason: string) => {
    console.warn("[auth/google/callback] Login Google gagal:", reason);
    const res = NextResponse.redirect(`${origin}/login?error=oauth_gagal`);
    res.cookies.set(GOOGLE_STATE_COOKIE, "", { path: "/auth/google", maxAge: 0 });
    return res;
  };

  // Gagal teknis di sisi kita/Supabase (bukan user batal, bukan state palsu):
  // ulangi lewat alur lama Supabase supaya user tetap bisa masuk.
  const fallback = (reason: string, next: string) => {
    console.warn("[auth/google/callback] Alur langsung gagal, pakai alur Supabase:", reason);
    const res = NextResponse.redirect(
      `${origin}/auth/google?fallback=1&next=${encodeURIComponent(next)}`
    );
    res.cookies.set(GOOGLE_STATE_COOKIE, "", { path: "/auth/google", maxAge: 0 });
    return res;
  };

  let saved: { state?: string; nonce?: string; next?: string } | null = null;
  try {
    const raw = req.cookies.get(GOOGLE_STATE_COOKIE)?.value;
    saved = raw ? JSON.parse(raw) : null;
  } catch {
    saved = null;
  }

  const googleError = searchParams.get("error");
  if (googleError) return fail(`google: ${googleError}`);

  const code = searchParams.get("code");
  const state = searchParams.get("state");
  if (!code || !state || !saved?.state || !saved.nonce || state !== saved.state) {
    return fail("state tidak cocok / cookie hilang");
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const next = saved.next || "/u";
  if (!clientId || !clientSecret) return fallback("GOOGLE_CLIENT_ID/SECRET belum diset", next);

  let idToken = "";
  let accessToken: string | undefined;
  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: `${origin}/auth/google/callback`,
        grant_type: "authorization_code",
      }),
      cache: "no-store",
    });
    const tokens: { id_token?: string; access_token?: string; error?: string } | null =
      await tokenRes.json().catch(() => null);
    if (!tokenRes.ok || !tokens?.id_token) {
      return fallback(`tukar token ${tokenRes.status} ${tokens?.error ?? ""}`, next);
    }
    idToken = tokens.id_token;
    accessToken = tokens.access_token;
  } catch (e) {
    return fallback(`tukar token: ${e instanceof Error ? e.message : String(e)}`, next);
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithIdToken({
    provider: "google",
    token: idToken,
    access_token: accessToken,
    nonce: saved.nonce,
  });
  if (error) return fallback(`supabase: ${error.message}`, next);

  const res = await finalizeOAuthLogin(supabase, origin, next);
  if (!res) return fail("user Supabase tidak terbaca");
  res.cookies.set(GOOGLE_STATE_COOKIE, "", { path: "/auth/google", maxAge: 0 });
  return res;
}
