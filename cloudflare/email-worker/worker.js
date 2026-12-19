/**
 * MongondowPedia — Cloudflare Email Worker
 * Dipasang sebagai tujuan "Catch-all" Email Routing domain mongondowpedia.com.
 *
 * Untuk SETIAP email ke *@mongondowpedia.com:
 *   1. Teruskan apa adanya ke semua alamat di FORWARD_TO (Owner/Admin).
 *      Alamat tujuan WAJIB sudah "Verified" di Email Routing → Destination addresses.
 *   2. Kirim salinan MIME mentah ke Email Master (POST INBOX_URL) agar tersimpan
 *      di Admin Dashboard. Bila langkah 1 gagal utk sebagian alamat, server
 *      mengirim terusan cadangan via Resend.
 *
 * Variabel (Workers → worker ini → Settings → Variables and Secrets):
 *   INBOX_SECRET  (Secret, WAJIB)  sama persis dgn EMAIL_INBOUND_SECRET di Vercel
 *   FORWARD_TO    (Text, opsional) default "damnbayu@gmail.com,indonesianvisas@gmail.com"
 *   INBOX_URL     (Text, opsional) default "https://mongondowpedia.com/api/email/inbound"
 *
 * Sumber: repo ginza-project/cloudflare/email-worker/worker.js
 */

const DEFAULT_FORWARD_TO = "damnbayu@gmail.com,indonesianvisas@gmail.com";
const DEFAULT_INBOX_URL = "https://mongondowpedia.com/api/email/inbound";
// Batas body fungsi Vercel ±4,5 MB. Email lebih besar: hanya bagian awal
// (header + teks) yang dikirim; versi utuh tetap sampai di Gmail lewat terusan.
const MAX_POST_BYTES = 4 * 1024 * 1024;
const TRUNCATED_BYTES = 256 * 1024;

const worker = {
  async email(message, env, ctx) {
    // Baca MIME mentah SEKALI ke buffer (stream hanya bisa dibaca sekali)
    const raw = await new Response(message.raw).arrayBuffer();

    const forwardTo = String(env.FORWARD_TO || DEFAULT_FORWARD_TO)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const ok = [];
    const failed = [];
    for (const to of forwardTo) {
      try {
        await message.forward(to);
        ok.push(to);
      } catch (err) {
        failed.push(to);
        console.log(`Terusan ke ${to} gagal: ${err}`);
      }
    }

    const truncated = raw.byteLength > MAX_POST_BYTES;
    const body = truncated ? raw.slice(0, TRUNCATED_BYTES) : raw;

    const post = fetch(env.INBOX_URL || DEFAULT_INBOX_URL, {
      method: "POST",
      headers: {
        "Content-Type": "message/rfc822",
        Authorization: `Bearer ${env.INBOX_SECRET || ""}`,
        "X-Envelope-From": message.from,
        "X-Envelope-To": message.to,
        "X-Forwarded-To": ok.join(","),
        "X-Forward-Failed": failed.join(","),
        "X-Raw-Size": String(raw.byteLength),
        "X-Truncated": truncated ? "1" : "0",
      },
      body,
    })
      .then(async (res) => {
        if (!res.ok) console.log(`Email Master menolak (${res.status}): ${await res.text()}`);
      })
      .catch((err) => console.log(`Email Master tidak terjangkau: ${err}`));

    // Kalau tidak ada satu pun terusan yg berhasil, tunggu server (terusan
    // cadangan via Resend) sebelum Worker selesai; selain itu cukup di latar.
    if (ok.length === 0) await post;
    else ctx.waitUntil(post);
  },
};

export default worker;
