/* Small, exact edits to HTML and JSX source, for the website builder's inspector.
   An element is addressed by the offset of its "<". Anything that isn't a plain literal
   (an expression, a loop, data) is left alone: the caller then offers to ask Spark. */

export interface Attr {
  name: string;
  /** whole attribute */
  start: number;
  end: number;
  /** inside the quotes or braces */
  valueStart: number;
  valueEnd: number;
  kind: "string" | "expr" | "none";
}

export interface OpenTag {
  start: number;
  /** just past ">" */
  end: number;
  name: string;
  nameEnd: number;
  attrs: Attr[];
  selfClosing: boolean;
}

/** index just past the "}" that closes the "{" at i; strings, templates and comments are skipped */
function skipBraces(src: string, i: number): number {
  let depth = 0;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === "{") depth++;
    else if (c === "}") {
      if (--depth === 0) return i + 1;
    } else if (c === '"' || c === "'") {
      let end = i + 1;
      while (end < src.length && src[end] !== c && src[end] !== "\n") end += src[end] === "\\" ? 2 : 1;
      // an apostrophe in JSX text isn't a string
      if (src[end] === c) i = end;
    } else if (c === "`") {
      for (i++; i < src.length && src[i] !== "`"; i++) {
        if (src[i] === "\\") i++;
        else if (src[i] === "$" && src[i + 1] === "{") i = skipBraces(src, i + 1) - 1;
      }
    } else if (c === "/" && src[i + 1] === "/") {
      const nl = src.indexOf("\n", i);
      i = nl < 0 ? src.length : nl;
    } else if (c === "/" && src[i + 1] === "*") {
      const e = src.indexOf("*/", i);
      i = e < 0 ? src.length : e + 1;
    }
  }
  return src.length;
}

const isSpace = (c: string) => c === " " || c === "\n" || c === "\t" || c === "\r" || c === "\f";

/** the opening tag that starts at `start`, or null */
export function parseOpenTag(src: string, start: number, jsx: boolean): OpenTag | null {
  if (src[start] !== "<" || !/[A-Za-z]/.test(src[start + 1] ?? "")) return null;
  let i = start + 1;
  while (i < src.length && /[\w.:-]/.test(src[i])) i++;
  const tag: OpenTag = { start, end: 0, name: src.slice(start + 1, i), nameEnd: i, attrs: [], selfClosing: false };
  // TSX generics: <List<Item> …>
  if (jsx && src[i] === "<") {
    let depth = 0;
    for (; i < src.length; i++) {
      if (src[i] === "<") depth++;
      else if (src[i] === ">" && --depth === 0) {
        i++;
        break;
      }
    }
    tag.nameEnd = i;
  }
  for (;;) {
    while (i < src.length && isSpace(src[i])) i++;
    if (i >= src.length) return null;
    if (src[i] === ">") {
      tag.end = i + 1;
      return tag;
    }
    if (src[i] === "/") {
      if (src[i + 1] === ">") {
        tag.end = i + 2;
        tag.selfClosing = true;
        return tag;
      }
      i++;
      continue;
    }
    if (jsx && src[i] === "{") {
      i = skipBraces(src, i); // {...spread} or {/* comment */}
      continue;
    }
    const at = i;
    while (i < src.length && !isSpace(src[i]) && src[i] !== "=" && src[i] !== ">" && !(src[i] === "/" && src[i + 1] === ">")) i++;
    if (i === at) return null;
    const attr: Attr = { name: src.slice(at, i), start: at, end: i, valueStart: i, valueEnd: i, kind: "none" };
    let j = i;
    while (j < src.length && isSpace(src[j])) j++;
    if (src[j] === "=") {
      j++;
      while (j < src.length && isSpace(src[j])) j++;
      const q = src[j];
      if (q === '"' || q === "'") {
        const close = src.indexOf(q, j + 1);
        if (close < 0) return null;
        Object.assign(attr, { kind: "string", valueStart: j + 1, valueEnd: close, end: close + 1 });
      } else if (jsx && q === "{") {
        const close = skipBraces(src, j);
        Object.assign(attr, { kind: "expr", valueStart: j + 1, valueEnd: close - 1, end: close });
      } else {
        const v = j;
        while (j < src.length && !isSpace(src[j]) && src[j] !== ">") j++;
        Object.assign(attr, { kind: "string", valueStart: v, valueEnd: j, end: j });
      }
      i = attr.end;
    }
    tag.attrs.push(attr);
  }
}

/** offset of a 1-based line and column */
export function offsetOf(src: string, line: number, column: number): number {
  let at = 0;
  for (let l = 1; l < line; l++) {
    at = src.indexOf("\n", at) + 1;
    if (at === 0) return -1;
  }
  return at + column - 1;
}

export function lineOf(src: string, offset: number): number {
  let n = 1;
  for (let i = 0; i < offset && i < src.length; i++) if (src.charCodeAt(i) === 10) n++;
  return n;
}

const splice = (src: string, a: number, b: number, text: string) => src.slice(0, a) + text + src.slice(b);
const escapeHtml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeText = (t: string, jsx: boolean) => (jsx ? escapeHtml(t).replace(/[{}]/g, (c) => `{"${c}"}`) : escapeHtml(t));
const escapeAttr = (t: string) => t.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
const before = (src: string, at: number) => (src[at - 1] === " " ? at - 1 : at);

/** replace an element's text. null when its content isn't just literal text */
export function setText(src: string, offset: number, jsx: boolean, text: string): string | null {
  const tag = parseOpenTag(src, offset, jsx);
  if (!tag || tag.selfClosing) return null;
  const close = src.indexOf("<", tag.end);
  if (close < 0 || src.slice(close, close + 2 + tag.name.length) !== `</${tag.name}`) return null;
  const old = src.slice(tag.end, close);
  // in JSX, one string literal in braces is still just text
  if (jsx && /[{}]/.test(old) && !/^\s*\{\s*(["'`])(?:(?!\1)[^\\$])*\1\s*\}\s*$/.test(old)) return null;
  const lead = /^\s*/.exec(old)![0];
  const tail = lead.length === old.length ? "" : /\s*$/.exec(old)![0];
  return splice(src, tag.end, close, `${lead}${escapeText(text.trim(), jsx)}${tail}`);
}

/** set (or with null, remove) an attribute. null when it's an expression */
export function setAttr(src: string, offset: number, jsx: boolean, name: string, value: string | null): string | null {
  const tag = parseOpenTag(src, offset, jsx);
  if (!tag) return null;
  const real = jsx && name === "class" ? "className" : name;
  const attr = tag.attrs.find((a) => a.name.toLowerCase() === real.toLowerCase());
  // className={"a b"} is still a literal
  if (attr?.kind === "expr" && !/^\s*(["'])((?:(?!\1)[^\\])*)\1\s*$/.test(src.slice(attr.valueStart, attr.valueEnd))) return null;
  if (value === null) return attr ? splice(src, before(src, attr.start), attr.end, "") : src;
  const written = `${real}="${escapeAttr(value)}"`;
  return attr ? splice(src, attr.start, attr.end, written) : splice(src, tag.nameEnd, tag.nameEnd, ` ${written}`);
}

const camel = (p: string) => p.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

/** set one inline style property ("font-size"); an empty value removes it. null when the style is computed */
export function setStyle(src: string, offset: number, jsx: boolean, prop: string, value: string): string | null {
  const tag = parseOpenTag(src, offset, jsx);
  if (!tag) return null;
  const attr = tag.attrs.find((a) => a.name.toLowerCase() === "style");
  if (!jsx) {
    const decls = (attr ? src.slice(attr.valueStart, attr.valueEnd) : "")
      .replace(/&quot;/g, '"')
      .split(/;(?![^(]*\))/)
      .map((d) => d.trim())
      .filter(Boolean);
    const at = decls.findIndex((d) => d.slice(0, d.indexOf(":")).trim().toLowerCase() === prop);
    if (at >= 0) decls.splice(at, 1, ...(value ? [`${prop}: ${value}`] : []));
    else if (value) decls.push(`${prop}: ${value}`);
    return setAttr(src, offset, false, "style", decls.length ? decls.join("; ") : null);
  }
  const key = camel(prop);
  const entry = `${key}: ${JSON.stringify(value)}`;
  if (!attr) return value ? splice(src, tag.nameEnd, tag.nameEnd, ` style={{ ${entry} }}`) : src;
  const body = src.slice(attr.valueStart, attr.valueEnd);
  // a flat object literal only
  if (attr.kind !== "expr" || !/^\s*\{[^{}`]*\}\s*$/.test(body)) return null;
  const open = attr.valueStart + body.indexOf("{") + 1;
  const close = attr.valueStart + body.lastIndexOf("}");
  const pairs = splitTop(src.slice(open, close));
  const at = pairs.findIndex((p) => new RegExp(`^["']?${key}["']?\\s*:`).test(p));
  if (at >= 0) pairs.splice(at, 1, ...(value ? [entry] : []));
  else if (value) pairs.push(entry);
  return pairs.length ? splice(src, open, close, ` ${pairs.join(", ")} `) : splice(src, before(src, attr.start), attr.end, "");
}

/** split an object literal's body on its own commas */
function splitTop(body: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = "";
  let cur = "";
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quote) {
      if (c === "\\") cur += body[i++];
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (c === "," && !depth) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += body[i];
  }
  return [...out, cur].map((x) => x.trim()).filter(Boolean);
}

/** the element a data-spark-src mark points at: "h:path:offset" (HTML) or "j:path:line:column" (JSX) */
export function locate(mark: string, read: (path: string) => string | undefined): { path: string; jsx: boolean; offset: number; line: number } | null {
  const m = /^([hj]):(.+?):(\d+)(?::(\d+))?$/.exec(mark);
  if (!m) return null;
  const src = read(m[2]);
  if (src == null) return null;
  const jsx = m[1] === "j";
  const offset = jsx ? offsetOf(src, Number(m[3]), Number(m[4] ?? 1)) : Number(m[3]);
  if (src[offset] !== "<") return null; // the file changed since
  return { path: m[2], jsx, offset, line: jsx ? Number(m[3]) : lineOf(src, offset) };
}

const SKIP_MARK = new Set(["html", "head", "meta", "title", "link", "base", "script", "style", "template", "noscript"]);

/** mark every element of an HTML page with where it comes from */
export function annotateHtml(html: string, path: string): string {
  let out = "";
  let last = 0;
  for (let i = 0; i < html.length; ) {
    const lt = html.indexOf("<", i);
    if (lt < 0) break;
    if (html.startsWith("<!--", lt)) {
      const e = html.indexOf("-->", lt + 4);
      i = e < 0 ? html.length : e + 3;
      continue;
    }
    const tag = parseOpenTag(html, lt, false);
    if (!tag) {
      i = lt + 1;
      continue;
    }
    const name = tag.name.toLowerCase();
    if (!SKIP_MARK.has(name)) {
      out += `${html.slice(last, tag.nameEnd)} data-spark-src="h:${path}:${lt}"`;
      last = tag.nameEnd;
    }
    i = tag.end;
    // raw text: nothing inside is markup
    if (/^(script|style|textarea|title)$/.test(name)) {
      const e = html.toLowerCase().indexOf(`</${name}`, i);
      i = e < 0 ? html.length : e;
    }
  }
  return out + html.slice(last);
}
