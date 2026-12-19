'use client';

import { useMemo, useState } from "react";
import { X } from "lucide-react";
import { EMAIL_RE } from "./types";

/** Input alamat berbentuk chip + saran dari kontak yang pernah berkirim email. */
export default function AddressInput({
  label,
  value,
  onChange,
  contacts,
  autoFocus,
}: {
  label: string;
  value: string[];
  onChange: (v: string[]) => void;
  contacts: string[];
  autoFocus?: boolean;
}) {
  const [draft, setDraft] = useState("");
  const [focused, setFocused] = useState(false);

  const add = (raw: string) => {
    const parts = raw
      .split(/[\s,;]+/)
      .map((p) => p.replace(/^.*<([^>]+)>.*$/, "$1").trim().toLowerCase())
      .filter(Boolean);
    if (!parts.length) return;
    onChange(Array.from(new Set([...value, ...parts])));
    setDraft("");
  };

  const suggestions = useMemo(() => {
    const q = draft.trim().toLowerCase();
    if (!q) return [];
    return contacts.filter((c) => c.includes(q) && !value.includes(c)).slice(0, 6);
  }, [draft, contacts, value]);

  return (
    <div className="relative flex items-start gap-2 px-3 py-2 border-b border-bento-border">
      <span className="text-xs text-bento-text-secondary w-14 shrink-0 pt-1">{label}</span>
      <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-0">
        {value.map((addr) => (
          <span
            key={addr}
            className={`inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full text-xs border ${
              EMAIL_RE.test(addr)
                ? "bg-bento-surface-lighter border-bento-border text-bento-text-primary"
                : "bg-rose-500/10 border-rose-500/40 text-rose-300"
            }`}
            title={EMAIL_RE.test(addr) ? addr : "Alamat tidak valid"}
          >
            {addr}
            <button
              type="button"
              aria-label={`Hapus ${addr}`}
              onClick={() => onChange(value.filter((v) => v !== addr))}
              className="p-0.5 rounded-full hover:bg-black/20 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </span>
        ))}
        <input
          autoFocus={autoFocus}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => { setFocused(false); if (draft.trim()) add(draft); }}
          onPaste={(e) => {
            const t = e.clipboardData.getData("text");
            if (/[\s,;]/.test(t)) { e.preventDefault(); add(t); }
          }}
          onKeyDown={(e) => {
            if (["Enter", ",", ";", "Tab"].includes(e.key) && draft.trim()) {
              e.preventDefault();
              add(suggestions[0] && e.key !== "," && e.key !== ";" && !EMAIL_RE.test(draft.trim()) ? suggestions[0] : draft);
            } else if (e.key === "Backspace" && !draft && value.length) {
              onChange(value.slice(0, -1));
            }
          }}
          className="flex-1 min-w-[140px] bg-transparent text-sm text-bento-text-primary outline-none py-0.5"
          aria-label={label}
        />
      </div>
      {focused && suggestions.length > 0 && (
        <div className="absolute left-16 top-full z-30 mt-1 w-72 rounded-xl border border-bento-border bg-bento-surface shadow-xl overflow-hidden">
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              onMouseDown={(e) => { e.preventDefault(); add(s); }}
              className="block w-full text-left px-3 py-2 text-xs text-bento-text-primary hover:bg-bento-surface-lighter cursor-pointer"
            >
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
