/**
 * Pembersih HTML sisi klien utk konten yang dimasukkan ke editor (contentEditable)
 * — mis. kutipan email masuk saat membalas/meneruskan, draf, template, tanda tangan.
 *
 * PENTING: HTML email masuk tidak tepercaya. Bila langsung dipasang ke innerHTML
 * di halaman dashboard, atribut seperti onerror="..." akan TEREKSEKUSI. Karena itu
 * semua tag/atribut di-whitelist. DOMParser menghasilkan dokumen "inert"
 * (skrip tidak jalan, gambar tidak dimuat) sehingga aman dipakai utk parsing.
 */

const ALLOWED_TAGS = new Set([
  "p", "br", "div", "span", "b", "strong", "i", "em", "u", "s", "strike", "del", "ins", "a",
  "ul", "ol", "li", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6",
  "table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption", "colgroup", "col",
  "pre", "code", "hr", "img", "font", "small", "big", "sub", "sup", "center", "mark",
]);

// Dibuang bersama isinya
const DROP_TAGS = new Set([
  "script", "style", "iframe", "object", "embed", "head", "title", "meta", "link", "base",
  "form", "input", "button", "select", "option", "textarea", "svg", "math", "template",
  "noscript", "video", "audio", "source", "track", "canvas", "frame", "frameset", "applet", "portal",
]);

const PLAIN_ATTRS = new Set([
  "alt", "title", "colspan", "rowspan", "width", "height", "align", "valign",
  "color", "size", "face", "border", "cellpadding", "cellspacing", "bgcolor", "dir",
]);

const UNSAFE_STYLE = /url\s*\(|expression\s*\(|javascript:|@import|behavior\s*:|-moz-binding|position\s*:\s*(fixed|absolute|sticky)/i;

export function sanitizeEmailHtml(html: string, opts: { allowRemoteImages?: boolean } = {}): string {
  if (!html) return "";
  if (typeof window === "undefined" || typeof DOMParser === "undefined") return "";
  const doc = new DOMParser().parseFromString(html, "text/html");

  const walk = (parent: Element) => {
    for (const el of Array.from(parent.children)) {
      const tag = el.tagName.toLowerCase();
      if (DROP_TAGS.has(tag)) {
        el.remove();
        continue;
      }
      if (!ALLOWED_TAGS.has(tag)) {
        // Tag tak dikenal (mis. <o:p>, <section>) -> buang pembungkusnya, pertahankan isi
        walk(el);
        el.replaceWith(...Array.from(el.childNodes));
        continue;
      }
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        const value = attr.value.trim();
        let keep = false;
        if (name === "href") keep = tag === "a" && /^(https?:|mailto:|tel:)/i.test(value);
        else if (name === "src") {
          keep =
            tag === "img" &&
            (/^data:image\/(png|jpe?g|gif|webp);/i.test(value) ||
              /^https:\/\/[a-z0-9-]+\.supabase\.co\//i.test(value) ||
              (Boolean(opts.allowRemoteImages) && /^https:\/\//i.test(value)));
        } else if (name === "style") keep = !UNSAFE_STYLE.test(value);
        else if (name === "class") keep = /^[\w\- ]{1,80}$/.test(value);
        else if (name === "type") keep = tag === "blockquote" && value.toLowerCase() === "cite";
        else keep = PLAIN_ATTRS.has(name);
        if (!keep) el.removeAttribute(attr.name);
      }
      if (tag === "img" && !el.getAttribute("src")) {
        el.remove();
        continue;
      }
      if (tag === "a") {
        el.setAttribute("target", "_blank");
        el.setAttribute("rel", "noopener noreferrer");
      }
      walk(el);
    }
  };

  walk(doc.body);
  return doc.body.innerHTML;
}

/** Teks polos dari HTML (utk cek "apakah isi kosong"). */
export function htmlPlainText(html: string): string {
  if (typeof window === "undefined" || typeof DOMParser === "undefined") return html.replace(/<[^>]+>/g, " ");
  return new DOMParser().parseFromString(html, "text/html").body.textContent || "";
}
