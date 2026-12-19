'use client';

import { useEffect, useMemo, useRef, useState } from "react";
import { ImageOff, Image as ImageIcon, Quote } from "lucide-react";
import { textToHtml, type Attachment } from "./types";

/**
 * Menampilkan isi email secara aman:
 * - iframe sandbox TANPA allow-scripts & allow-forms -> skrip/form di email mati.
 *   allow-same-origin aman di sini (tidak ada skrip yg bisa memanfaatkannya) &
 *   diperlukan agar tinggi iframe bisa diukur.
 * - CSP di dalam srcDoc: gambar eksternal diblokir sampai user mengizinkan
 *   (cegah pelacak "tracking pixel"); gambar inline cid: diganti signed URL.
 */
export default function EmailBody({
  html,
  text,
  attachments,
  attachmentUrls,
  trustImages = false,
}: {
  html: string | null;
  text: string | null;
  attachments: Attachment[];
  attachmentUrls: Record<string, string>;
  trustImages?: boolean;
}) {
  const [allowImages, setAllowImages] = useState(trustImages);
  const [showQuotes, setShowQuotes] = useState(false);
  const [height, setHeight] = useState(120);
  const frameRef = useRef<HTMLIFrameElement>(null);

  const { body, hasRemoteImages, hasQuotes } = useMemo(() => {
    let content = html && html.trim() ? html : `<div style="white-space:normal">${textToHtml(text || "")}</div>`;
    // cid:xxx -> signed URL lampiran inline
    for (const a of attachments) {
      if (a.contentId && attachmentUrls[a.path]) {
        const cid = a.contentId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        content = content.replace(new RegExp(`cid:${cid}`, "gi"), attachmentUrls[a.path]);
      }
    }
    return {
      body: content,
      hasRemoteImages: /<img[^>]+src=["']?https?:/i.test(content) || /url\(\s*["']?https?:/i.test(content),
      hasQuotes: /class=["'][^"']*(gmail_quote|yahoo_quoted|moz-cite-prefix)|<blockquote[^>]*type=["']?cite/i.test(content),
    };
  }, [html, text, attachments, attachmentUrls]);

  const srcDoc = useMemo(() => {
    const img = allowImages ? "data: blob: https: http:" : "data: blob: https://*.supabase.co";
    return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${img}; style-src 'unsafe-inline'; font-src data: https:; media-src 'none'; frame-src 'none'; form-action 'none'">
<base target="_blank">
<style>
  html,body{margin:0;background:#ffffff}
  body{padding:18px 20px;font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#1e293b;overflow-wrap:anywhere}
  img{max-width:100%;height:auto} table{max-width:100%} pre{white-space:pre-wrap}
  a{color:#2563eb}
  blockquote{margin:0 0 0 .8ex;border-left:3px solid #cbd5e1;padding-left:1ex;color:#475569}
  ${showQuotes ? "" : ".gmail_quote,.yahoo_quoted,blockquote[type=cite],.moz-cite-prefix{display:none!important}"}
  ${allowImages ? "" : 'img[src^="http"]:not([src*=".supabase.co/"]){visibility:hidden!important}'}
</style></head><body>${body}</body></html>`;
  }, [body, allowImages, showQuotes]);

  const roRef = useRef<ResizeObserver | null>(null);
  useEffect(() => () => roRef.current?.disconnect(), []);

  // Dipasang lewat prop onLoad (bukan addEventListener di effect): srcDoc bisa
  // selesai dimuat sebelum effect jalan sehingga event load terlewat.
  const onFrameLoad = () => {
    const frame = frameRef.current;
    const doc = frame?.contentDocument;
    if (!doc?.body) return;
    const measure = () => {
      // body (margin 0) mengikuti tinggi isi, jadi bisa menyusut lagi saat kutipan disembunyikan
      const h = Math.ceil(Math.max(doc.body.scrollHeight, doc.body.getBoundingClientRect().height));
      setHeight(Math.min(Math.max(h + 2, 60), 20000));
    };
    measure();
    roRef.current?.disconnect();
    if (typeof ResizeObserver !== "undefined") {
      roRef.current = new ResizeObserver(measure);
      roRef.current.observe(doc.body);
    }
    // gambar yang selesai dimuat belakangan mengubah tinggi
    doc.querySelectorAll("img").forEach((img) => img.addEventListener("load", measure, { once: true }));
  };

  return (
    <div className="space-y-2">
      {(hasRemoteImages || hasQuotes) && (
        <div className="flex flex-wrap gap-2 text-[11px]">
          {hasRemoteImages && (
            <button
              type="button"
              onClick={() => setAllowImages((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-bento-border bg-bento-surface-lighter text-bento-text-secondary hover:text-bento-text-primary cursor-pointer"
            >
              {allowImages ? <ImageOff className="w-3.5 h-3.5" /> : <ImageIcon className="w-3.5 h-3.5" />}
              {allowImages ? "Sembunyikan gambar eksternal" : "Tampilkan gambar eksternal"}
            </button>
          )}
          {hasQuotes && (
            <button
              type="button"
              onClick={() => setShowQuotes((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-bento-border bg-bento-surface-lighter text-bento-text-secondary hover:text-bento-text-primary cursor-pointer"
            >
              <Quote className="w-3.5 h-3.5" />
              {showQuotes ? "Sembunyikan kutipan" : "Tampilkan kutipan"}
            </button>
          )}
        </div>
      )}
      <iframe
        ref={frameRef}
        title="Isi email"
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        srcDoc={srcDoc}
        onLoad={onFrameLoad}
        scrolling="no"
        style={{ height }}
        className="w-full rounded-xl border border-bento-border bg-white"
      />
    </div>
  );
}
