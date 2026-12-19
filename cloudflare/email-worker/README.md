# Cloudflare Email Worker — MongondowPedia

Semua email ke `*@mongondowpedia.com` diteruskan ke Owner/Admin dan disalin ke
**Admin Dashboard → Email Master**. MX domain tetap di Cloudflare Email Routing.

```
pengirim ──► Cloudflare Email Routing (catch-all)
                 └─► Worker "mongondowpedia-mail" (worker.js)
                        ├─► forward() ──► damnbayu@gmail.com, indonesianvisas@gmail.com
                        └─► POST https://mongondowpedia.com/api/email/inbound ──► Email Master
                                 (terusan cadangan via Resend bila forward() gagal)
```

## Pemasangan (sekali, ±10 menit)

1. **Rahasia bersama.** Ambil nilai `EMAIL_INBOUND_SECRET` dari `.env.local`.
   Masukkan nilai yang sama di dua tempat:
   - Vercel → project ginza-project → Settings → Environment Variables →
     `EMAIL_INBOUND_SECRET` (Production) → Redeploy.
   - Worker (langkah 3) sebagai Secret `INBOX_SECRET`.
2. **Alamat tujuan.** Cloudflare → mongondowpedia.com → Email → Email Routing →
   *Destination addresses* → tambahkan `damnbayu@gmail.com` dan
   `indonesianvisas@gmail.com` → klik tautan verifikasi yang dikirim Cloudflare
   ke masing-masing inbox. Status keduanya harus **Verified**.
3. **Buat Worker.** Email Routing → *Email Workers* → *Create* → beri nama
   `mongondowpedia-mail` → ganti seluruh isi editor dengan `worker.js` → *Deploy*.
   Lalu Settings → Variables and Secrets → tambahkan Secret `INBOX_SECRET`.
4. **Arahkan semua email ke Worker.** Email Routing → *Routing rules* →
   *Catch-all address* → Action **Send to a Worker** → `mongondowpedia-mail` →
   aktifkan. Aturan per-alamat yang lama boleh dihapus (catch-all sudah mencakup
   semuanya); kalau dibiarkan, alamat itu TIDAK lewat Worker.
5. **Uji.** Kirim email dari Gmail mana pun ke `developer@mongondowpedia.com`.
   Email harus tiba di kedua inbox owner/admin dan muncul di Email Master
   (tab Pengaturan menampilkan "Email terakhir masuk").

## Catatan

- Mengubah daftar penerima: Variable `FORWARD_TO` (dipisah koma) di Worker **dan** `OWNER_FORWARD_TO` di `lib/email/config.ts` (harus sama; bila berbeda, server mengirim salinan cadangan via Resend ke alamat yang tidak diteruskan Worker).
  Server juga memastikan dua alamat owner/admin selalu menerima (cadangan Resend).
- Email > 4 MB: Email Master menyimpan bagian awalnya saja (ditandai "dipotong");
  versi utuh + lampiran tetap ada di Gmail.
- Log Worker: Workers → `mongondowpedia-mail` → Logs.
