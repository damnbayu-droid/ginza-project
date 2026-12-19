import { NextRequest, NextResponse } from "next/server";
import { createHash, randomBytes } from "crypto";
import { createSupabaseServerClient } from "@/lib/supabase-auth-server";

/**
 * app/auth/google/route.ts
 * Titik mulai "Masuk dengan Google" (dipanggil tombol di /login & LoginModal).
 *
 * Alur utama (bila GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET diset): user
 * diarahkan langsung ke Google dengan redirect_uri di domain kita sendiri
 * (`/auth/google/callback`), sehingga layar Google menampilkan
 * "Lanjutkan ke mongondowpedia.com" (atau nama app setelah brand diverifikasi)
 * — bukan "<project-ref>.supabase.co". Free Tier Supabase tidak punya custom
 * domain, jadi ini satu-satunya cara agar domain Supabase tidak tampil.
 *
 * Cadangan (env belum diset): alur lama Supabase OAuth, supaya login tidak
 * pernah putus selama env belum ada di Vercel.
 */
export const dynamic = "force-dynamic";

// Nama yang sama dipakai di ./callback/route.ts
const GOOGLE_STATE_COOKIE = "g_oauth_state";

export async function GET(req: NextRequest) {
  const { origin, searchParams } = new URL(req.url);
  const nextParam = searchParams.get("next");
  // Hanya path relatif di situs sendiri (cegah open redirect)
  const next = nextParam && nextParam.startsWith("/") && !nextParam.startsWith("//") ? nextParam : "/u";

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

  // fallback=1 dikirim /auth/google/callback bila alur langsung gagal teknis
  if (!clientId || !clientSecret || searchParams.get("fallback") === "1") {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        // Sama persis dgn tombol lama: tanpa ?next= kalau default
        redirectTo: next === "/u"
          ? `${origin}/auth/callback`
          : `${origin}/auth/callback?next=${encodeURIComponent(next)}`,
        skipBrowserRedirect: true,
      },
    });
    if (error || !data?.url) {
      console.warn("[auth/google] Gagal memulai OAuth Supabase:", error?.message);
      return NextResponse.redirect(`${origin}/login?error=oauth_gagal`);
    }
    return NextResponse.redirect(data.url);
  }

  const state = randomBytes(24).toString("base64url");
  // Supabase signInWithIdToken membandingkan sha256(nonce mentah) dgn klaim
  // `nonce` di id_token: kirim hash ke Google, simpan yg mentah di cookie.
  const nonce = randomBytes(24).toString("base64url");
  const hashedNonce = createHash("sha256").update(nonce).digest("hex");

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: `${origin}/auth/google/callback`,
    response_type: "code",
    scope: "openid email profile",
    state,
    nonce: hashedNonce,
  });

  const res = NextResponse.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  res.cookies.set(GOOGLE_STATE_COOKIE, JSON.stringify({ state, nonce, next }), {
    httpOnly: true,
    secure: origin.startsWith("https://"),
    sameSite: "lax",
    path: "/auth/google",
    maxAge: 600,
  });
  return res;
}
