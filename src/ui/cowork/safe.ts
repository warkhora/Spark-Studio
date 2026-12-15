/* Text from a file is HTML: whatever wrote it (another computer, an import, the AI), it's
   cleaned before it's shown. */

import DOMPurify from "dompurify";

const cache = new Map<string, string>();
const OPTIONS = {
  ALLOWED_TAGS: ["b", "strong", "i", "em", "u", "s", "strike", "code", "a", "mark", "br", "span", "sub", "sup"],
  ALLOWED_ATTR: ["href", "style", "data-c"],
  ALLOWED_URI_REGEXP: /^(https?:|mailto:|cowork:|#)/i,
};

export function safeHtml(html: string | undefined): string {
  if (!html) return "";
  let out = cache.get(html);
  if (out === undefined) {
    out = DOMPurify.sanitize(html, OPTIONS) as unknown as string;
    // only a colour survives in style
    out = out.replace(/style="([^"]*)"/g, (_m, s: string) => {
      const c = /color:\s*([#\w(),.\s%]+)/i.exec(s);
      return c ? `style="color:${c[1].trim()}"` : "";
    });
    if (cache.size > 4000) cache.clear();
    cache.set(html, out);
  }
  return out;
}
