'use client';

import { useState, type ReactNode } from "react";
import { CheckCircle2, AlertTriangle, Forward, Plus, X, Pencil, Trash2, Save, Loader2 } from "lucide-react";
import RichEditor from "./RichEditor";
import { sanitizeEmailHtml } from "./sanitize";
import { api, fullTime, type Settings, type Template } from "./types";

export type EmailSetup = {
  resendKey: boolean;
  inboundSecret: boolean;
  webhookSecret: boolean;
  lastInboundAt: string | null;
  inboundCount: number;
  lastDeliveryEventAt: string | null;
};

const DOMAIN = "mongondowpedia.com";

function Section({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-bento-border bg-bento-surface p-4 sm:p-5 space-y-3">
      <div>
        <h3 className="text-sm font-semibold text-bento-text-primary">{title}</h3>
        {subtitle && <p className="text-xs text-bento-text-secondary mt-0.5">{subtitle}</p>}
      </div>
      {children}
    </section>
  );
}

function CheckRow({ ok, title, detail }: { ok: boolean; title: string; detail: string }) {
  return (
    <div className="flex items-start gap-2.5">
      {ok ? <CheckCircle2 className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" /> : <AlertTriangle className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />}
      <div className="min-w-0">
        <p className="text-sm text-bento-text-primary">{title}</p>
        <p className="text-xs text-bento-text-secondary">{detail}</p>
      </div>
    </div>
  );
}

const inputCls =
  "w-full px-3 py-2 rounded-lg bg-bento-bg border border-bento-border text-sm text-bento-text-primary outline-none focus:border-bento-accent";

export default function EmailSettingsView({
  settings,
  forwardTo,
  setup,
  templates,
  onSettingsSaved,
  onTemplatesChanged,
  notify,
}: {
  settings: Settings;
  forwardTo: string[];
  setup: EmailSetup | null;
  templates: Template[];
  onSettingsSaved: (s: Settings) => void;
  onTemplatesChanged: () => void;
  notify: (msg: string, tone?: "error") => void;
}) {
  const [displayName, setDisplayName] = useState(settings.displayName);
  const [aliases, setAliases] = useState(settings.aliases);
  const [defaultFrom, setDefaultFrom] = useState(settings.defaultFrom);
  const [autoSignature, setAutoSignature] = useState(settings.autoSignature);
  const [signatureHtml, setSignatureHtml] = useState(settings.signatureHtml);
  const [signatureSeed] = useState(() => sanitizeEmailHtml(settings.signatureHtml, { allowRemoteImages: true }));
  const [newAlias, setNewAlias] = useState("");
  const [saving, setSaving] = useState(false);

  const [tplEditing, setTplEditing] = useState<{ id: string | null; name: string; subject: string; body: string; key: number } | null>(null);
  const [tplSaving, setTplSaving] = useState(false);

  const addAlias = () => {
    const local = newAlias.trim().toLowerCase().replace(/@.*$/, "");
    if (!/^[a-z0-9._-]{1,40}$/.test(local)) {
      notify("Nama alias hanya boleh huruf, angka, titik, minus, garis bawah.", "error");
      return;
    }
    const addr = `${local}@${DOMAIN}`;
    if (!aliases.includes(addr)) setAliases([...aliases, addr]);
    setNewAlias("");
  };

  const saveSettings = async () => {
    setSaving(true);
    try {
      const r = await api<{ settings: Settings }>("/api/admin/email/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName,
          aliases,
          defaultFrom: aliases.includes(defaultFrom) ? defaultFrom : aliases[0],
          autoSignature,
          signatureHtml,
        }),
      });
      onSettingsSaved(r.settings);
      notify("Pengaturan email tersimpan");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Gagal menyimpan", "error");
    } finally {
      setSaving(false);
    }
  };

  const saveTemplate = async () => {
    if (!tplEditing) return;
    if (!tplEditing.name.trim()) return notify("Nama template wajib diisi", "error");
    setTplSaving(true);
    try {
      await api("/api/admin/email/templates", {
        method: tplEditing.id ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: tplEditing.id, name: tplEditing.name, subject: tplEditing.subject, body_html: tplEditing.body }),
      });
      setTplEditing(null);
      onTemplatesChanged();
      notify("Template tersimpan");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Gagal menyimpan template", "error");
    } finally {
      setTplSaving(false);
    }
  };

  const deleteTemplate = async (t: Template) => {
    try {
      await api(`/api/admin/email/templates?id=${encodeURIComponent(t.id)}`, { method: "DELETE" });
      onTemplatesChanged();
      notify(`Template "${t.name}" dihapus`);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Gagal menghapus template", "error");
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Status penyiapan" subtitle="Yang dibutuhkan agar Email Master bisa menerima & mengirim">
          {setup ? (
            <div className="space-y-3">
              <CheckRow
                ok={setup.resendKey}
                title="Pengiriman (Resend)"
                detail={setup.resendKey ? `Domain ${DOMAIN} terverifikasi di Resend; kirim dari alias di bawah.` : "RESEND_API_KEY belum diset di Vercel."}
              />
              <CheckRow
                ok={setup.inboundSecret && setup.inboundCount > 0}
                title="Penerimaan (Cloudflare Email Worker)"
                detail={
                  !setup.inboundSecret
                    ? "EMAIL_INBOUND_SECRET belum diset di Vercel — email masuk belum bisa disimpan ke sini (penerusan ke Gmail tetap jalan setelah Worker aktif)."
                    : setup.inboundCount > 0
                      ? `${setup.inboundCount} email diterima · terakhir ${fullTime(setup.lastInboundAt!)}`
                      : "Rahasia sudah diset, tapi belum ada email yang masuk lewat Worker. Pastikan catch-all Cloudflare diarahkan ke Worker."
                }
              />
              <CheckRow
                ok={setup.webhookSecret}
                title="Pelacakan status kirim (webhook Resend)"
                detail={
                  setup.webhookSecret
                    ? setup.lastDeliveryEventAt
                      ? `Event terakhir ${fullTime(setup.lastDeliveryEventAt)}`
                      : "Rahasia webhook terpasang; menunggu event pertama."
                    : "RESEND_WEBHOOK_SECRET belum diset — status Diterima/Dibuka/Pentalan tidak akan muncul."
                }
              />
              <p className="text-[11px] text-bento-text-secondary">Panduan langkah demi langkah: <code>cloudflare/email-worker/README.md</code> di repo.</p>
            </div>
          ) : (
            <p className="text-xs text-bento-text-secondary">Memuat status…</p>
          )}
        </Section>

        <Section title="Penerusan otomatis" subtitle={`Semua email ke *@${DOMAIN} diteruskan ke:`}>
          <ul className="space-y-1.5">
            {forwardTo.map((a) => (
              <li key={a} className="flex items-center gap-2 text-sm text-bento-text-primary">
                <Forward className="w-3.5 h-3.5 text-bento-accent" /> {a}
              </li>
            ))}
          </ul>
          <p className="text-xs text-bento-text-secondary leading-relaxed">
            Diteruskan langsung oleh Cloudflare Worker sebelum disimpan di sini. Bila penerusan Cloudflare gagal, server
            mengirim salinan cadangan lewat Resend. Daftar ini dikunci di kode (<code>lib/email/config.ts</code>) dan variabel <code>FORWARD_TO</code> Worker;
            alamat baru juga wajib diverifikasi di Cloudflare → Email Routing → Destination addresses.
          </p>
        </Section>
      </div>

      <Section title="Identitas pengirim" subtitle="Nama & alamat yang dilihat penerima">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="text-xs text-bento-text-secondary">Nama tampilan</span>
            <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={80} className={inputCls} />
          </label>
          <label className="space-y-1">
            <span className="text-xs text-bento-text-secondary">Alamat pengirim bawaan</span>
            <select value={defaultFrom} onChange={(e) => setDefaultFrom(e.target.value)} className={`${inputCls} cursor-pointer`}>
              {aliases.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </label>
        </div>
        <div className="space-y-1.5">
          <span className="text-xs text-bento-text-secondary">Alias (alamat yang boleh dipakai mengirim)</span>
          <div className="flex flex-wrap gap-1.5">
            {aliases.map((a) => (
              <span key={a} className="inline-flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-full bg-bento-surface-lighter border border-bento-border text-xs text-bento-text-primary">
                {a}
                <button
                  type="button"
                  onClick={() => setAliases(aliases.filter((x) => x !== a))}
                  disabled={aliases.length <= 1}
                  className="p-0.5 rounded-full hover:bg-black/20 disabled:opacity-30 cursor-pointer"
                  aria-label={`Hapus alias ${a}`}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
          <div className="flex items-center gap-2 max-w-md">
            <div className="flex flex-1 items-center rounded-lg bg-bento-bg border border-bento-border focus-within:border-bento-accent">
              <input
                value={newAlias}
                onChange={(e) => setNewAlias(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addAlias(); } }}
                placeholder="mis. redaksi"
                className="flex-1 min-w-0 px-3 py-2 bg-transparent text-sm text-bento-text-primary outline-none"
              />
              <span className="pr-3 text-xs text-bento-text-secondary">@{DOMAIN}</span>
            </div>
            <button type="button" onClick={addAlias} className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-bento-border text-xs text-bento-text-primary hover:bg-bento-surface-lighter cursor-pointer">
              <Plus className="w-3.5 h-3.5" /> Tambah
            </button>
          </div>
          <p className="text-[11px] text-bento-text-secondary">Email masuk ke alamat apa pun @{DOMAIN} tetap diterima (catch-all), alias hanya mengatur alamat pengirim.</p>
        </div>
      </Section>

      <Section title="Tanda tangan" subtitle="Ditambahkan di bawah setiap email baru, balasan & terusan">
        <RichEditor initialHtml={signatureSeed} resetKey="signature" onChange={setSignatureHtml} minHeight={110} placeholder="Tanda tangan email..." />
        <label className="flex items-center gap-2 text-sm text-bento-text-primary cursor-pointer">
          <input type="checkbox" checked={autoSignature} onChange={(e) => setAutoSignature(e.target.checked)} />
          Sisipkan tanda tangan otomatis
        </label>
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => void saveSettings()}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-bento-accent text-white text-sm font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Simpan pengaturan
          </button>
        </div>
      </Section>

      <Section title="Template & balasan cepat" subtitle="Sisipkan dari tombol template di jendela tulis">
        {templates.length === 0 && !tplEditing && <p className="text-xs text-bento-text-secondary">Belum ada template.</p>}
        <div className="divide-y divide-bento-border">
          {templates.map((t) => (
            <div key={t.id} className="flex items-center gap-3 py-2">
              <div className="flex-1 min-w-0">
                <p className="text-sm text-bento-text-primary truncate">{t.name}</p>
                {t.subject && <p className="text-xs text-bento-text-secondary truncate">{t.subject}</p>}
              </div>
              <button
                type="button"
                onClick={() => setTplEditing({ id: t.id, name: t.name, subject: t.subject, body: t.body_html, key: Date.now() })}
                className="p-1.5 rounded-md text-bento-text-secondary hover:text-bento-text-primary hover:bg-bento-surface-lighter cursor-pointer"
                aria-label={`Ubah template ${t.name}`}
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => void deleteTemplate(t)} className="p-1.5 rounded-md text-bento-text-secondary hover:text-rose-400 hover:bg-bento-surface-lighter cursor-pointer" aria-label={`Hapus template ${t.name}`}>
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>

        {tplEditing ? (
          <div className="space-y-2 rounded-xl border border-bento-border p-3">
            <div className="grid gap-2 sm:grid-cols-2">
              <input value={tplEditing.name} onChange={(e) => setTplEditing({ ...tplEditing, name: e.target.value })} placeholder="Nama template (mis. Terima kasih kontribusi)" maxLength={80} className={inputCls} />
              <input value={tplEditing.subject} onChange={(e) => setTplEditing({ ...tplEditing, subject: e.target.value })} placeholder="Subjek (opsional)" maxLength={300} className={inputCls} />
            </div>
            <RichEditor
              initialHtml={sanitizeEmailHtml(tplEditing.body, { allowRemoteImages: true })}
              resetKey={tplEditing.key}
              onChange={(v) => setTplEditing((cur) => (cur ? { ...cur, body: v } : cur))}
              minHeight={140}
              placeholder="Isi template..."
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setTplEditing(null)} className="px-3 py-1.5 rounded-lg border border-bento-border text-xs text-bento-text-primary hover:bg-bento-surface-lighter cursor-pointer">Batal</button>
              <button
                type="button"
                onClick={() => void saveTemplate()}
                disabled={tplSaving}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-bento-accent text-white text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {tplSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Simpan template
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setTplEditing({ id: null, name: "", subject: "", body: "", key: Date.now() })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-bento-border text-xs text-bento-text-primary hover:bg-bento-surface-lighter cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Template baru
          </button>
        )}
      </Section>
    </div>
  );
}
