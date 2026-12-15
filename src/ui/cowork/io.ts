/* Spark Cowork files in and out: PDF, Word (.docx), Markdown, slide images, Excel (.xlsx) and CSV.
   Loaded only when someone imports or exports. */

import JSZip from "jszip";
import { createElement, type ReactElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { addr, CellError, compute, parseAddr, parseRange, shiftFormula, type Value } from "@/core/cowork/formula";
import { fromMarkdown, toMarkdown } from "@/core/cowork/markdown";
import { chartFor, display, parseCsv, sheetByName, toCsv, usedRange, writeRows } from "@/core/cowork/sheets";
import { H, W } from "@/core/cowork/slides";
import { blankSheet } from "@/core/cowork/templates";
import { escapeHtml, newId, textOf, type BookData, type Cell, type CellStyle, type CoworkFile, type DeckData, type DocBlock, type DocData, type NumberFormat, type Sheet } from "@/core/cowork/types";
import { desktop } from "@/core/platform";
import { createFile, useCowork } from "@/state/cowork";
import { highlight } from "./docs/highlight";
import { EmbedView } from "./Embed";
import { safeHtml } from "./safe";
import { SlideView } from "./slides/SlideView";

/* ---------------- helpers ---------------- */

const fileName = (title: string, ext: string) => `${title.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Untitled"}.${ext}`;

export function download(data: Blob, name: string): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(data);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}

/** a zip with only file entries (Office expects no folder entries), compressed */
async function packed(zip: JSZip, mimeType: string): Promise<Blob> {
  const out = new JSZip();
  const parts: [string, JSZip.JSZipObject][] = [];
  zip.forEach((p, f) => void (!f.dir && parts.push([p, f])));
  // the content-types part goes first, as Office writes it
  parts.sort((a, b) => Number(b[0] === "[Content_Types].xml") - Number(a[0] === "[Content_Types].xml"));
  for (const [p, f] of parts) out.file(p, f.async("uint8array"), { createFolders: false });
  return out.generateAsync({ type: "blob", mimeType, compression: "DEFLATE", compressionOptions: { level: 6 } });
}

/** a React tree as plain HTML, drawn with the live stores */
function staticHtml(node: ReactElement): string {
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-100000px;top:0;pointer-events:none;";
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(node));
    return host.innerHTML;
  } finally {
    root.unmount();
    host.remove();
  }
}

const cssString = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, " ")}"`;

async function printPdf(html: string, name: string, opts: { pageSize?: "A4" | "Letter" | "slide" } = {}): Promise<void> {
  if (desktop?.coworkPdf) {
    const bytes = await desktop.coworkPdf(html, opts);
    download(new Blob([bytes as BlobPart], { type: "application/pdf" }), name);
    return;
  }
  // in a browser: the system print dialog ("Save as PDF"); the frame runs no scripts
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin allow-modals");
  frame.style.cssText = "position:fixed;width:0;height:0;border:0;right:0;bottom:0;";
  frame.srcdoc = html;
  document.body.appendChild(frame);
  await new Promise<void>((r) => (frame.onload = () => r()));
  await new Promise((r) => setTimeout(r, 150));
  frame.contentWindow?.print();
  setTimeout(() => frame.remove(), 60_000);
}

const SHARED_CSS = `
.cw-el-text{display:flex;flex-direction:column;width:100%;height:100%;overflow:hidden;white-space:pre-wrap;overflow-wrap:anywhere}
.absolute{position:absolute}.relative{position:relative}.inset-0{inset:0}.h-full{height:100%}.w-full{width:100%}.grid{display:grid}.place-items-center{place-items:center}
.overflow-hidden{overflow:hidden}.whitespace-pre-wrap{white-space:pre-wrap}
.cw-embed-table{border-collapse:collapse;font-size:12px;width:100%}.cw-embed-table td,.cw-embed-table th{border:1px solid #d6d6d6;padding:4px 8px}.cw-embed-table th{background:#f3f3f3;font-weight:600}
.cw-embed-link{display:none}
.hl-k{color:#8b3fd9}.hl-s{color:#1f7a3a}.hl-c{color:#888;font-style:italic}.hl-n{color:#b45309}.hl-f{color:#1d5fbf}
`;

/* ---------------- export ---------------- */

/** a file as one attachment, in the format that suits it best */
export async function exportBlob(f: CoworkFile): Promise<{ blob: Blob; name: string }> {
  if (f.kind === "doc") return { blob: await docx(f.title, f.data), name: fileName(f.title, "docx") };
  if (f.kind === "sheet") return { blob: await xlsx(f.data), name: fileName(f.title, "xlsx") };
  if (f.kind === "slides") {
    if (desktop?.coworkPdf) {
      const bytes = await desktop.coworkPdf(deckHtml(f.title, f.data), { pageSize: "slide" });
      return { blob: new Blob([bytes as BlobPart], { type: "application/pdf" }), name: fileName(f.title, "pdf") };
    }
    return { blob: await slideImages(f.data), name: fileName(f.title, "zip") };
  }
  if (f.kind === "motion") return { blob: await (await import("./motion/Player")).renderGif(f.data), name: fileName(f.title, "gif") };
  if (f.kind === "canvas") return { blob: await (await import("./canvas/svg")).boardPng(f.data), name: fileName(f.title, "png") };
  const md = f.data.threads.map((t) => `## ${t.subject}`).join("\n");
  return { blob: new Blob([md], { type: "text/markdown" }), name: fileName(f.title, "md") };
}

export async function exportFile(f: CoworkFile, fmt: string, sheetId?: string): Promise<void> {
  if (f.kind === "motion") {
    const p = await import("./motion/Player");
    if (fmt === "gif") return download(await p.renderGif(f.data), fileName(f.title, "gif"));
    return download(await p.recordWebm(f.data), fileName(f.title, "webm"));
  }
  if (f.kind === "canvas") {
    const { boardSvg, boardPng } = await import("./canvas/svg");
    if (fmt === "md") {
      const { boardToMarkdown } = await import("@/core/cowork/canvas");
      const out = boardToMarkdown(f.data.items, f.data.links, f.title);
      return download(new Blob([`# ${out.title}\n\n${out.markdown}\n`], { type: "text/markdown" }), fileName(f.title, "md"));
    }
    if (fmt === "svg") return download(new Blob([boardSvg(f.data)], { type: "image/svg+xml" }), fileName(f.title, "svg"));
    return download(await boardPng(f.data), fileName(f.title, "png"));
  }
  if (f.kind === "mail") {
    const md = f.data.threads
      .filter((t) => t.box !== "trash")
      .map((t) => `## ${t.subject}\n\n${t.messages.map((m) => `**${m.from.name ?? m.from.email}** <${m.from.email}> · ${new Date(m.at).toLocaleString()}\n\n${m.html.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")}`).join("\n\n---\n\n")}`)
      .join("\n\n");
    return download(new Blob([`# ${f.title}\n\n${md}\n`], { type: "text/markdown" }), fileName(f.title, "md"));
  }
  if (f.kind === "doc") {
    if (fmt === "md") return download(new Blob([`# ${f.title}\n\n${toMarkdown(f.data.blocks)}`], { type: "text/markdown" }), fileName(f.title, "md"));
    if (fmt === "docx") return download(await docx(f.title, f.data), fileName(f.title, "docx"));
    return printPdf(docHtml(f.title, f.data), fileName(f.title, "pdf"));
  }
  if (f.kind === "slides") {
    if (fmt === "png") return download(await slideImages(f.data), fileName(f.title, "zip"));
    return printPdf(deckHtml(f.title, f.data), fileName(f.title, "pdf"), { pageSize: "slide" });
  }
  if (f.kind !== "sheet") return;
  const book = f.data;
  if (fmt === "csv") {
    const s = sheetByName(book, sheetId) ?? book.sheets[0];
    return download(new Blob([`﻿${toCsv(book, s)}`], { type: "text/csv" }), fileName(book.sheets.length > 1 ? `${f.title} - ${s.name}` : f.title, "csv"));
  }
  return download(await xlsx(book), fileName(f.title, "xlsx"));
}

/* ---------------- documents as HTML (PDF) ---------------- */

function listMarks(blocks: DocBlock[]): Map<string, string> {
  const m = new Map<string, string>();
  const counters: number[] = [];
  for (const b of blocks) {
    if (b.type === "number") {
      const lv = b.indent ?? 0;
      counters.length = lv + 1;
      counters[lv] = (counters[lv] ?? 0) + 1;
      m.set(b.id, `${counters[lv]}.`);
    } else if (b.type === "bullet") m.set(b.id, ["•", "◦", "▪"][(b.indent ?? 0) % 3]);
    else if (b.type === "todo") m.set(b.id, b.checked ? "☑" : "☐");
    else counters.length = 0;
  }
  return m;
}

function blockHtml(b: DocBlock, marks: Map<string, string>): string {
  const inline = safeHtml(b.html);
  switch (b.type) {
    case "h1":
    case "h2":
    case "h3":
      return `<${b.type}>${inline}</${b.type}>`;
    case "bullet":
    case "number":
    case "todo":
      return `<div class="li${b.type === "todo" && b.checked ? " done" : ""}" style="margin-left:${(b.indent ?? 0) * 24}px"><span class="m">${marks.get(b.id) ?? "•"}</span><span>${inline}</span></div>`;
    case "quote":
      return `<blockquote>${inline}</blockquote>`;
    case "callout":
      return `<div class="callout ${b.tone ?? "info"}">${inline}</div>`;
    case "code":
      return `<pre class="code">${highlight(b.text ?? "", b.lang)}</pre>`;
    case "toggle":
      return `<div class="toggle"><p><b>▸ ${inline}</b></p><div class="tb">${safeHtml(b.body)}</div></div>`;
    case "columns":
      return `<div class="cols" style="grid-template-columns:repeat(${b.cols?.length ?? 2},1fr)">${(b.cols ?? []).map((c) => `<div>${safeHtml(c)}</div>`).join("")}</div>`;
    case "table":
      return `<table class="t">${(b.rows ?? [])
        .map((row, r) => `<tr>${row.map((c, j) => { const tag = r === 0 && b.header !== false ? "th" : "td"; const bg = b.shade?.[`${r},${j}`]; return `<${tag}${bg ? ` style="background:${escapeHtml(bg)}"` : ""}>${safeHtml(c)}</${tag}>`; }).join("")}</tr>`)
        .join("")}</table>`;
    case "image":
      return b.src && /^(data:image\/|https:)/.test(b.src) ? `<figure><img src="${escapeHtml(b.src)}" alt="${escapeHtml(b.alt ?? "")}" style="width:${b.width ?? 100}%">${b.alt ? `<figcaption>${escapeHtml(b.alt)}</figcaption>` : ""}</figure>` : "";
    case "divider":
      return "<hr>";
    case "pagebreak":
      return '<div class="pb"></div>';
    case "embed":
      return b.embed ? `<div class="embed">${staticHtml(createElement(EmbedView, { embed: b.embed, width: b.embed.chart ? 620 : 640, height: b.embed.chart ? 300 : 900, colors: { fg: "#1a1a1a", muted: "#666666", grid: "#dddddd" }, onOpen: false }))}</div>` : "";
    default:
      return `<p>${inline || "&nbsp;"}</p>`;
  }
}

export function docHtml(title: string, d: DocData): string {
  const marks = listMarks(d.blocks);
  const margin = [d.header ? `@top-center{content:${cssString(d.header)};color:#777;font-size:9pt}` : "", d.footer ? `@bottom-left{content:${cssString(d.footer)};color:#777;font-size:9pt}` : "", d.pageNumbers ? `@bottom-right{content:"Page " counter(page) " of " counter(pages);color:#777;font-size:9pt}` : ""].join("");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
@page{size:A4;margin:22mm 20mm;${margin}}
body{font:11pt/1.6 "Segoe UI","Inter",system-ui,sans-serif;color:#1a1a1a;margin:0}
h1.title{font-size:26pt;margin:0 0 14pt;line-height:1.15}
h1{font-size:19pt;margin:18pt 0 6pt;line-height:1.2}h2{font-size:15pt;margin:16pt 0 5pt}h3{font-size:12.5pt;margin:12pt 0 4pt}
h1,h2,h3{break-after:avoid}
p{margin:0 0 7pt}.li{display:flex;gap:8px;margin-bottom:3pt}.li .m{min-width:16px;text-align:right;color:#555}.done span:last-child{text-decoration:line-through;color:#888}
blockquote{margin:8pt 0;padding:2pt 0 2pt 12pt;border-left:3px solid #bbb;color:#444;font-style:italic}
.callout{margin:8pt 0;padding:8pt 12pt;border-radius:6px;background:#eef4ff;border-left:4px solid #4f7fe8}.callout.tip{background:#eefaf2;border-color:#2f9e5b}.callout.warning{background:#fff6e6;border-color:#d98a00}
pre.code{font:9.5pt/1.5 Consolas,"Cascadia Code",monospace;background:#f6f6f6;border:1px solid #e4e4e4;border-radius:6px;padding:10pt;white-space:pre-wrap;break-inside:avoid}
code{font-family:Consolas,monospace;background:#f1f1f1;padding:0 3px;border-radius:3px;font-size:.92em}mark{background:#fde68a}
a{color:#1d5fbf}
table.t{border-collapse:collapse;width:100%;margin:8pt 0;font-size:10pt}table.t td,table.t th{border:1px solid #cfcfcf;padding:5pt 7pt;vertical-align:top;text-align:left}table.t th{background:#f3f3f3}
.cols{display:grid;gap:18pt;margin:6pt 0}figure{margin:10pt 0;text-align:center}figure img{max-width:100%;border-radius:4px}figcaption{font-size:9pt;color:#666;margin-top:4pt}
hr{border:0;border-top:1px solid #ccc;margin:12pt 0}.pb{break-after:page}.toggle .tb{margin-left:16px;color:#333}.embed{margin:10pt 0;break-inside:avoid}
${SHARED_CSS}
</style></head><body><h1 class="title">${escapeHtml(title)}</h1>${d.blocks.map((b) => blockHtml(b, marks)).join("\n")}</body></html>`;
}

/* ---------------- presentations ---------------- */

function deckHtml(title: string, deck: DeckData): string {
  const slides = deck.slides.filter((s) => !s.hidden);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
@page{size:${W}px ${H}px;margin:0}html,body{margin:0;padding:0;background:#fff}
.slide{width:${W}px;height:${H}px;overflow:hidden;break-after:page;position:relative}.slide:last-child{break-after:auto}
${SHARED_CSS}</style></head><body>${slides.map((s) => `<section class="slide">${staticHtml(createElement(SlideView, { deck, slide: s, width: W }))}</section>`).join("")}</body></html>`;
}

async function slideImages(deck: DeckData): Promise<Blob> {
  const zip = new JSZip();
  const slides = deck.slides.filter((s) => !s.hidden);
  let skipped = 0;
  for (const [i, s] of slides.entries()) {
    const html = staticHtml(createElement(SlideView, { deck, slide: s, width: W }));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml"><style>${SHARED_CSS}</style>${toXhtml(html)}</div></foreignObject></svg>`;
    try {
      const img = new Image();
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = W * 1.5;
      c.height = H * 1.5;
      const g = c.getContext("2d")!;
      g.scale(1.5, 1.5);
      g.drawImage(img, 0, 0);
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
      if (!blob) throw new Error("no image");
      zip.file(`Slide ${String(i + 1).padStart(2, "0")}.png`, blob);
    } catch {
      skipped++;
    }
  }
  if (skipped === slides.length) throw new Error("These slides couldn't be drawn as images (pictures from other websites block it). Try PDF instead.");
  return packed(zip, "application/zip");
}

/** HTML → well-formed XHTML for an SVG foreignObject */
function toXhtml(html: string): string {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  return new XMLSerializer().serializeToString(doc.body.firstElementChild!);
}

/* ---------------- Word (.docx) ---------------- */

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
const hex6 = (c: string | undefined): string | null => {
  if (!c) return null;
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})([0-9a-f]{2})?$/i.exec(c.trim());
  if (!m) return null;
  let h = m[1].length === 3 ? [...m[1]].map((x) => x + x).join("") : m[1];
  if (m[2]) {
    // a see-through colour over white paper
    const a = parseInt(m[2], 16) / 255;
    h = [0, 2, 4].map((i) => Math.round(parseInt(h.slice(i, i + 2), 16) * a + 255 * (1 - a)).toString(16).padStart(2, "0")).join("");
  }
  return h.toUpperCase();
};

interface DocxCtx {
  rels: string[];
  media: { name: string; data: Uint8Array }[];
  nums: string[];
}

function runs(html: string | undefined, ctx: DocxCtx, base: { b?: boolean; i?: boolean; code?: boolean } = {}): string {
  if (!html) return "";
  const root = new DOMParser().parseFromString(`<div>${safeHtml(html)}</div>`, "text/html").body.firstElementChild!;
  let out = "";
  const walk = (n: Node, f: { b?: boolean; i?: boolean; u?: boolean; s?: boolean; code?: boolean; mark?: boolean; link?: string; color?: string }) => {
    if (n.nodeType === 3) {
      const t = n.textContent ?? "";
      if (!t) return;
      const rpr = `${f.link ? '<w:rStyle w:val="Hyperlink"/>' : ""}${f.code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>' : ""}${f.b ? "<w:b/>" : ""}${f.i ? "<w:i/>" : ""}${f.s ? "<w:strike/>" : ""}${f.color ? `<w:color w:val="${f.color}"/>` : ""}${f.mark ? '<w:highlight w:val="yellow"/>' : ""}${f.u ? '<w:u w:val="single"/>' : ""}${f.code ? '<w:shd w:val="clear" w:color="auto" w:fill="EFEFEF"/>' : ""}`;
      const run = `<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ""}<w:t xml:space="preserve">${xml(t)}</w:t></w:r>`;
      out += run;
      return;
    }
    if (n.nodeType !== 1) return;
    const el = n as HTMLElement;
    const tag = el.tagName;
    if (tag === "BR") {
      out += "<w:r><w:br/></w:r>";
      return;
    }
    const g = { ...f };
    if (tag === "B" || tag === "STRONG") g.b = true;
    if (tag === "I" || tag === "EM") g.i = true;
    if (tag === "U") g.u = true;
    if (tag === "S" || tag === "STRIKE") g.s = true;
    if (tag === "CODE") g.code = true;
    if (tag === "MARK") g.mark = true;
    if (tag === "SPAN" && el.style.color) g.color = hex6(el.style.color) ?? undefined;
    if (tag === "A") {
      const href = el.getAttribute("href") ?? "";
      if (/^(https?:|mailto:)/i.test(href)) {
        const rid = `rIdL${ctx.rels.length}`;
        ctx.rels.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xml(href)}" TargetMode="External"/>`);
        const before = out;
        out = "";
        el.childNodes.forEach((c) => walk(c, { ...g, link: href }));
        out = `${before}<w:hyperlink r:id="${rid}">${out}</w:hyperlink>`;
        return;
      }
    }
    el.childNodes.forEach((c) => walk(c, g));
  };
  walk(root, base);
  return out;
}

const para = (inner: string, ppr = "") => `<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ""}${inner}</w:p>`;
const textRun = (t: string, b = false) => `<w:r>${b ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t xml:space="preserve">${xml(t)}</w:t></w:r>`;

function dataUrlBytes(src: string): { bytes: Uint8Array; ext: string } | null {
  const m = /^data:image\/(png|jpe?g|gif);base64,(.+)$/i.exec(src);
  if (!m) return null;
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, ext: m[1].toLowerCase() === "jpeg" ? "jpg" : m[1].toLowerCase() };
}

async function imagePara(b: DocBlock, ctx: DocxCtx, id: number): Promise<string> {
  const data = b.src ? dataUrlBytes(b.src) : null;
  if (!data || !b.src) return b.alt ? para(textRun(`[Image: ${b.alt}]`)) : "";
  const img = new Image();
  img.src = b.src;
  await img.decode().catch(() => undefined);
  const maxW = 5_760_000 * ((b.width ?? 100) / 100);
  const w = Math.min(maxW, (img.naturalWidth || 600) * 9525);
  const h = Math.round(w * ((img.naturalHeight || 400) / (img.naturalWidth || 600)));
  const name = `image${ctx.media.length + 1}.${data.ext}`;
  ctx.media.push({ name, data: data.bytes });
  const rid = `rIdI${ctx.media.length}`;
  ctx.rels.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${name}"/>`);
  const drawing = `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${Math.round(w)}" cy="${h}"/><wp:docPr id="${id}" name="Picture ${id}" descr="${xml(b.alt ?? "")}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${Math.round(w)}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  return para(drawing, '<w:jc w:val="center"/>') + (b.alt ? para(textRun(b.alt), '<w:pStyle w:val="Caption"/><w:jc w:val="center"/>') : "");
}

function table(rows: string[][], ctx: DocxCtx, opts: { header?: boolean; shade?: Record<string, string>; borders?: boolean } = {}): string {
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const w = Math.floor(9000 / cols);
  const borders = opts.borders === false ? '<w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders>' : "";
  return `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="5000" w:type="pct"/>${borders}</w:tblPr><w:tblGrid>${Array.from({ length: cols }, () => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>${rows
    .map((row, r) => {
      const head = opts.header && r === 0;
      return `<w:tr>${head ? "<w:trPr><w:tblHeader/></w:trPr>" : ""}${Array.from({ length: cols }, (_, c) => {
        const fill = hex6(opts.shade?.[`${r},${c}`]) ?? (head ? "F2F2F2" : null);
        return `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : ""}</w:tcPr>${para(runs(row[c] ?? "", ctx, { b: head }))}</w:tc>`;
      }).join("")}</w:tr>`;
    })
    .join("")}</w:tbl>${para("")}`;
}

async function docx(title: string, d: DocData): Promise<Blob> {
  const ctx: DocxCtx = { rels: [], media: [], nums: [] };
  const body: string[] = [para(textRun(title), '<w:pStyle w:val="Title"/>')];
  let numList: number | null = null;
  let imgId = 1;
  for (const [i, b] of d.blocks.entries()) {
    const prev = d.blocks[i - 1];
    if (b.type !== "number") numList = null;
    switch (b.type) {
      case "h1":
      case "h2":
      case "h3":
        body.push(para(runs(b.html, ctx), `<w:pStyle w:val="Heading${b.type[1]}"/>`));
        break;
      case "bullet":
      case "number": {
        let numId = 1;
        if (b.type === "number") {
          if (numList === null || prev?.type !== "number") {
            ctx.nums.push(`<w:num w:numId="${ctx.nums.length + 3}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`);
            numList = ctx.nums.length + 2;
          }
          numId = numList;
        }
        body.push(para(runs(b.html, ctx), `<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${Math.min(4, b.indent ?? 0)}"/><w:numId w:val="${numId}"/></w:numPr>`));
        break;
      }
      case "todo":
        body.push(para(textRun(b.checked ? "☑ " : "☐ ") + runs(b.html, ctx), `<w:ind w:left="${360 + (b.indent ?? 0) * 360}"/>`));
        break;
      case "quote":
        body.push(para(runs(b.html, ctx, { i: true }), '<w:pStyle w:val="Quote"/>'));
        break;
      case "callout": {
        const fill = b.tone === "warning" ? "FFF6E6" : b.tone === "tip" ? "EEFAF2" : "EEF4FF";
        const line = b.tone === "warning" ? "D98A00" : b.tone === "tip" ? "2F9E5B" : "4F7FE8";
        body.push(para(runs(b.html, ctx), `<w:pBdr><w:left w:val="single" w:sz="24" w:space="8" w:color="${line}"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="${fill}"/><w:spacing w:before="120" w:after="120"/><w:ind w:left="200" w:right="200"/>`));
        break;
      }
      case "code":
        for (const l of (b.text ?? "").split("\n")) body.push(para(`<w:r><w:t xml:space="preserve">${xml(l)}</w:t></w:r>`, '<w:pStyle w:val="Code"/>'));
        break;
      case "toggle":
        body.push(para(runs(b.html, ctx, { b: true })));
        if (b.body) body.push(para(runs(b.body, ctx), '<w:ind w:left="360"/>'));
        break;
      case "columns":
        body.push(table([b.cols ?? []], ctx, { borders: false }));
        break;
      case "table":
        body.push(table(b.rows ?? [], ctx, { header: b.header !== false, shade: b.shade }));
        break;
      case "image":
        body.push(await imagePara(b, ctx, imgId++));
        break;
      case "divider":
        body.push(para("", '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BBBBBB"/></w:pBdr>'));
        break;
      case "pagebreak":
        body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
        break;
      case "embed": {
        const rows = embedRows(b);
        if (rows.length) body.push(table(rows.map((r) => r.map((x) => escapeHtml(x))), ctx, { header: true }));
        break;
      }
      default:
        body.push(para(runs(b.html, ctx)));
    }
  }
  const hasHeader = !!d.header;
  const hasFooter = !!d.footer || !!d.pageNumbers;
  if (hasHeader) ctx.rels.push('<Relationship Id="rIdH" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>');
  if (hasFooter) ctx.rels.push('<Relationship Id="rIdF" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>');
  const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
  const sect = `<w:sectPr>${hasHeader ? '<w:headerReference w:type="default" r:id="rIdH"/>' : ""}${hasFooter ? '<w:footerReference w:type="default" r:id="rIdF"/>' : ""}<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1247" w:right="1134" w:bottom="1247" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>`;
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>${hasHeader ? '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' : ""}${hasFooter ? '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>' : ""}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`
  );
  zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`);
  zip.file("docProps/core.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(title)}</dc:title><dc:creator>Spark Docs</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>`);
  zip.file("word/_rels/document.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdN" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>${ctx.rels.join("")}</Relationships>`);
  zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${body.join("")}${sect}</w:body></w:document>`);
  zip.file("word/styles.xml", DOCX_STYLES);
  const lvls = (fmt: "bullet" | "decimal") =>
    Array.from({ length: 5 }, (_, l) => `<w:lvl w:ilvl="${l}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${fmt === "bullet" ? ["•", "◦", "▪", "•", "◦"][l] : `%${l + 1}.`}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 + l * 360}" w:hanging="360"/></w:pPr></w:lvl>`).join("");
  zip.file("word/numbering.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${lvls("bullet")}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${lvls("decimal")}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>${ctx.nums.join("")}</w:numbering>`);
  if (hasHeader) zip.file("word/header1.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr ${NS}>${para(`<w:r><w:rPr><w:color w:val="777777"/><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">${xml(d.header!)}</w:t></w:r>`, '<w:jc w:val="center"/>')}</w:hdr>`);
  if (hasFooter)
    zip.file(
      "word/footer1.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr ${NS}>${para(`<w:r><w:rPr><w:color w:val="777777"/><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">${xml(d.footer ?? "")}</w:t></w:r>${d.pageNumbers ? `<w:r><w:rPr><w:color w:val="777777"/><w:sz w:val="18"/></w:rPr><w:tab/><w:t xml:space="preserve">Page </w:t></w:r><w:fldSimple w:instr=" PAGE "><w:r><w:rPr><w:color w:val="777777"/><w:sz w:val="18"/></w:rPr><w:t>1</w:t></w:r></w:fldSimple>` : ""}`, '<w:tabs><w:tab w:val="right" w:pos="9638"/></w:tabs>')}</w:ftr>`
    );
  for (const m of ctx.media) zip.file(`word/media/${m.name}`, m.data);
  return packed(zip, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
}

/** a Sheet embed as rows of text, for Word */
function embedRows(b: DocBlock): string[][] {
  const e = b.embed;
  if (!e) return [];
  const file = useCowork.getState().files[e.file];
  if (!file || file.kind !== "sheet") return [];
  const book = file.data;
  if (e.chart) {
    const hit = book.sheets.flatMap((s) => (s.charts ?? []).map((c) => ({ c, s }))).find((x) => x.c.id === e.chart);
    if (!hit) return [];
    const data = chartFor(book, hit.s, hit.c.range, hit.c.type);
    return [["", ...data.series.map((s) => s.name)], ...data.labels.map((l, i) => [l, ...data.series.map((s) => String(s.values[i] ?? ""))])];
  }
  const s = sheetByName(book, e.sheet) ?? book.sheets[0];
  const g = parseRange(e.range ?? "A1:D6", s.rows);
  if (!g) return [];
  return Array.from({ length: Math.min(60, g.r2 - g.r1 + 1) }, (_, i) => Array.from({ length: Math.min(12, g.c2 - g.c1 + 1) }, (_, j) => display(book, s, g.r1 + i, g.c1 + j)));
}

const DOCX_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="52"/><w:szCs w:val="52"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="280" w:after="100"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="30"/><w:szCs w:val="30"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="220" w:after="80"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:sz w:val="25"/><w:szCs w:val="25"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="BBBBBB"/></w:pBdr><w:ind w:left="360"/></w:pPr><w:rPr><w:i/><w:color w:val="444444"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="60"/><w:ind w:left="720"/><w:contextualSpacing/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F6F6F6"/><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/><w:basedOn w:val="Normal"/><w:qFormat/><w:rPr><w:i/><w:color w:val="666666"/><w:sz w:val="18"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="1D5FBF"/><w:u w:val="single"/></w:rPr></w:style>
<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="CFCFCF"/><w:left w:val="single" w:sz="4" w:space="0" w:color="CFCFCF"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="CFCFCF"/><w:right w:val="single" w:sz="4" w:space="0" w:color="CFCFCF"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="CFCFCF"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="CFCFCF"/></w:tblBorders><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
</w:styles>`;

/* ---------------- Excel (.xlsx) ---------------- */

function numFmtCode(f: NumberFormat): number | string {
  const dp = f.dp ?? (f.type === "percent" ? 0 : 2);
  const dec = dp > 0 ? `.${"0".repeat(dp)}` : "";
  switch (f.type) {
    case "number":
      return `#,##0${dec}`;
    case "currency": {
      const sym = f.currency ?? "$";
      return sym.length === 1 ? `"${sym}"#,##0${dec}` : `#,##0${dec} "${sym}"`;
    }
    case "percent":
      return `0${dec}%`;
    case "date":
      return 14;
    case "text":
      return 49;
    default:
      return 0;
  }
}

async function xlsx(book: BookData): Promise<Blob> {
  const comp = compute(book);
  const fonts: string[] = ['<font><sz val="11"/><name val="Calibri"/></font>'];
  const fills: string[] = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  const numFmts: string[] = [];
  const xfs: string[] = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  const xfIndex = new Map<string, number>();
  const fontIndex = new Map<string, number>();
  const fillIndex = new Map<string, number>();
  const fmtIndex = new Map<string, number>();
  const styleOf = (cell: Cell): number => {
    const s = cell.s;
    const f = cell.f;
    if (!s && (!f || f.type === "auto")) return 0;
    const key = JSON.stringify([s, f]);
    const known = xfIndex.get(key);
    if (known !== undefined) return known;
    let fontId = 0;
    if (s?.b || s?.i || s?.u || s?.color) {
      const fk = JSON.stringify([s.b, s.i, s.u, s.color]);
      fontId = fontIndex.get(fk) ?? fonts.push(`<font>${s.b ? "<b/>" : ""}${s.i ? "<i/>" : ""}${s.u ? "<u/>" : ""}<sz val="11"/>${hex6(s.color) ? `<color rgb="FF${hex6(s.color)}"/>` : ""}<name val="Calibri"/></font>`) - 1;
      fontIndex.set(fk, fontId);
    }
    let fillId = 0;
    if (s?.bg && hex6(s.bg)) {
      fillId = fillIndex.get(s.bg) ?? fills.push(`<fill><patternFill patternType="solid"><fgColor rgb="FF${hex6(s.bg)}"/><bgColor indexed="64"/></patternFill></fill>`) - 1;
      fillIndex.set(s.bg, fillId);
    }
    let numFmtId = 0;
    if (f && f.type !== "auto") {
      const code = numFmtCode(f);
      if (typeof code === "number") numFmtId = code;
      else {
        numFmtId = fmtIndex.get(code) ?? 164 + numFmts.length;
        if (!fmtIndex.has(code)) {
          fmtIndex.set(code, numFmtId);
          numFmts.push(`<numFmt numFmtId="${numFmtId}" formatCode="${xml(code)}"/>`);
        }
      }
    }
    const alignX = s?.align ? `<alignment horizontal="${s.align}"/>` : "";
    xfs.push(`<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="0" xfId="0"${numFmtId ? ' applyNumberFormat="1"' : ""}${fontId ? ' applyFont="1"' : ""}${fillId ? ' applyFill="1"' : ""}${alignX ? ' applyAlignment="1">' + alignX + "</xf>" : "/>"}`);
    xfIndex.set(key, xfs.length - 1);
    return xfs.length - 1;
  };

  const names = new Set<string>();
  const sheetNames = book.sheets.map((s, i) => {
    let n = s.name.replace(/[[\]:*?/\\]/g, " ").slice(0, 31).trim() || `Sheet${i + 1}`;
    while (names.has(n.toLowerCase())) n = `${n.slice(0, 28)} ${i + 1}`;
    names.add(n.toLowerCase());
    return n;
  });

  const zip = new JSZip();
  book.sheets.forEach((s, si) => {
    const rows = new Map<number, string[]>();
    for (const [k, cell] of Object.entries(s.cells)) {
      const p = parseAddr(k);
      if (!p || (!cell.v && !cell.s)) continue;
      const st = styleOf(cell);
      const sAttr = st ? ` s="${st}"` : "";
      let c = "";
      const v: Value = cell.v ? comp.get(s.id, p.r, p.c) : null;
      if (cell.v.startsWith("=") && cell.v.length > 1) {
        const fml = `<f>${xml(cell.v.slice(1))}</f>`;
        if (v instanceof CellError) c = `<c r="${k}"${sAttr} t="e">${fml}<v>${xml(v.code)}</v></c>`;
        else if (typeof v === "number") c = `<c r="${k}"${sAttr}>${fml}<v>${v}</v></c>`;
        else if (typeof v === "boolean") c = `<c r="${k}"${sAttr} t="b">${fml}<v>${v ? 1 : 0}</v></c>`;
        else c = `<c r="${k}"${sAttr} t="str">${fml}<v>${xml(String(v ?? ""))}</v></c>`;
      } else if (v === null) c = `<c r="${k}"${sAttr}/>`;
      else if (typeof v === "number") c = `<c r="${k}"${sAttr}><v>${v}</v></c>`;
      else if (typeof v === "boolean") c = `<c r="${k}"${sAttr} t="b"><v>${v ? 1 : 0}</v></c>`;
      else c = `<c r="${k}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${xml(String(v))}</t></is></c>`;
      const list = rows.get(p.r) ?? [];
      list[p.c] = c;
      rows.set(p.r, list);
    }
    const data = [...rows.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([r, cs]) => `<row r="${r + 1}">${cs.filter(Boolean).join("")}</row>`)
      .join("");
    const cols = Object.entries(s.colW ?? {})
      .sort((a, b) => Number(a[0]) - Number(b[0]))
      .map(([c, w]) => `<col min="${Number(c) + 1}" max="${Number(c) + 1}" width="${Math.round((w / 7) * 100) / 100}" customWidth="1"/>`)
      .join("");
    const fr = s.freeze?.rows ?? 0;
    const fc = s.freeze?.cols ?? 0;
    const pane = fr || fc ? `<pane${fc ? ` xSplit="${fc}"` : ""}${fr ? ` ySplit="${fr}"` : ""} topLeftCell="${addr(fr, fc)}" activePane="${fr && fc ? "bottomRight" : fr ? "bottomLeft" : "topRight"}" state="frozen"/>` : "";
    const u = usedRange(s);
    zip.file(
      `xl/worksheets/sheet${si + 1}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><dimension ref="A1:${addr(u.r2, u.c2)}"/><sheetViews><sheetView workbookViewId="0"${si === 0 ? ' tabSelected="1"' : ""}>${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols ? `<cols>${cols}</cols>` : ""}<sheetData>${data}</sheetData></worksheet>`
    );
  });
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${book.sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`
  );
  zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file(
    "xl/workbook.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${sheetNames.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`
  );
  zip.file(
    "xl/_rels/workbook.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${book.sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`
  );
  zip.file(
    "xl/styles.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${numFmts.length ? `<numFmts count="${numFmts.length}">${numFmts.join("")}</numFmts>` : ""}<fonts count="${fonts.length}">${fonts.join("")}</fonts><fills count="${fills.length}">${fills.join("")}</fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
  );
  return packed(zip, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
}

/* ---------------- import ---------------- */

export async function importFile(file: File, folder: string | null): Promise<CoworkFile> {
  const name = file.name.replace(/\.[^.]+$/, "") || "Imported";
  const ext = /\.([^.]+)$/.exec(file.name)?.[1]?.toLowerCase() ?? "";
  if (file.size > 40_000_000) throw new Error("That file is over 40 MB.");
  if (ext === "md" || ext === "markdown" || ext === "txt") {
    let text = await file.text();
    let title = name;
    const h = /^#\s+(.+)\n+/.exec(text);
    if (h && ext !== "txt") {
      title = h[1].trim();
      text = text.slice(h[0].length);
    }
    const blocks = ext === "txt" ? text.split(/\n\s*\n/).map((p): DocBlock => ({ id: newId(), type: "p", html: escapeHtml(p.trim()).replace(/\n/g, "<br>") })) : fromMarkdown(text);
    return createFile("doc", { title, data: { blocks, comments: [], suggestions: [] }, folder });
  }
  if (ext === "docx") return createFile("doc", { title: name, data: await readDocx(await file.arrayBuffer()), folder });
  if (ext === "csv" || ext === "tsv") {
    const text = (await file.text()).replace(/^﻿/, "");
    const rows = ext === "tsv" ? text.replace(/\r/g, "").split("\n").filter((l, i, a) => l || i < a.length - 1).map((l) => l.split("\t")) : parseCsv(text);
    const s = writeRows(blankSheet(name.slice(0, 60)), "A1", rows);
    return createFile("sheet", { title: name, data: { sheets: [s] }, folder });
  }
  if (ext === "xlsx") return createFile("sheet", { title: name, data: await readXlsx(await file.arrayBuffer()), folder });
  throw new Error("Spark Cowork can open .docx, .md, .txt, .csv, .tsv and .xlsx files.");
}

const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const kids = (el: Element, local: string) => Array.from(el.children).filter((c) => c.localName === local);
const kid = (el: Element | null | undefined, local: string) => (el ? (Array.from(el.children).find((c) => c.localName === local) ?? null) : null);
const wAttr = (el: Element | null, name: string) => el?.getAttributeNS(W_NS, name) ?? el?.getAttribute(`w:${name}`) ?? null;

async function readDocx(buf: ArrayBuffer): Promise<DocData> {
  const zip = await JSZip.loadAsync(buf);
  const read = async (p: string) => (await zip.file(p)?.async("string")) ?? "";
  const parse = (s: string) => new DOMParser().parseFromString(s, "application/xml");
  const doc = parse(await read("word/document.xml"));
  if (doc.getElementsByTagName("parsererror").length) throw new Error("That Word file couldn't be read.");
  const rels = new Map<string, string>();
  for (const r of Array.from(parse(await read("word/_rels/document.xml.rels")).getElementsByTagName("Relationship"))) rels.set(r.getAttribute("Id") ?? "", r.getAttribute("Target") ?? "");
  // which lists are numbered
  const numbering = parse((await read("word/numbering.xml")) || "<x/>");
  const absFmt = new Map<string, string[]>();
  for (const a of Array.from(numbering.getElementsByTagNameNS(W_NS, "abstractNum"))) absFmt.set(wAttr(a, "abstractNumId") ?? "", kids(a, "lvl").map((l) => wAttr(kid(l, "numFmt"), "val") ?? "bullet"));
  const numFmt = new Map<string, string[]>();
  for (const n of Array.from(numbering.getElementsByTagNameNS(W_NS, "num"))) numFmt.set(wAttr(n, "numId") ?? "", absFmt.get(wAttr(kid(n, "abstractNumId"), "val") ?? "") ?? []);

  const runHtml = (r: Element): string => {
    const pr = kid(r, "rPr");
    let t = "";
    for (const c of Array.from(r.children)) {
      if (c.localName === "t") t += escapeHtml(c.textContent ?? "");
      else if (c.localName === "tab") t += " ";
      else if (c.localName === "br" && wAttr(c, "type") !== "page") t += "<br>";
    }
    if (!t) return "";
    const on = (n: string) => {
      const e = kid(pr, n);
      return !!e && wAttr(e, "val") !== "0" && wAttr(e, "val") !== "false" && wAttr(e, "val") !== "none";
    };
    if (on("b")) t = `<b>${t}</b>`;
    if (on("i")) t = `<i>${t}</i>`;
    if (on("u")) t = `<u>${t}</u>`;
    if (on("strike")) t = `<s>${t}</s>`;
    if (kid(pr, "highlight")) t = `<mark>${t}</mark>`;
    return t;
  };
  const paraHtml = (p: Element): string =>
    Array.from(p.children)
      .map((c) => {
        if (c.localName === "r") return runHtml(c);
        if (c.localName === "hyperlink") {
          const href = rels.get(c.getAttributeNS(R_NS, "id") ?? "") ?? "";
          const inner = kids(c, "r").map(runHtml).join("");
          return /^(https?:|mailto:)/.test(href) ? `<a href="${escapeHtml(href)}">${inner}</a>` : inner;
        }
        if (c.localName === "ins" || c.localName === "smartTag" || c.localName === "sdt") return kids(c, "r").map(runHtml).join("");
        return "";
      })
      .join("");
  const imageOf = async (p: Element): Promise<DocBlock | null> => {
    const blip = p.getElementsByTagNameNS("http://schemas.openxmlformats.org/drawingml/2006/main", "blip")[0];
    const rid = blip?.getAttributeNS(R_NS, "embed");
    if (!rid) return null;
    const target = rels.get(rid);
    const f = target && zip.file(`word/${target.replace(/^\/?word\//, "").replace(/^\.\//, "")}`);
    if (!f) return null;
    const ext = target!.split(".").pop()!.toLowerCase();
    if (!["png", "jpg", "jpeg", "gif"].includes(ext)) return null;
    const b64 = await f.async("base64");
    const descr = p.getElementsByTagNameNS("http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing", "docPr")[0]?.getAttribute("descr") ?? "";
    return { id: newId(), type: "image", src: `data:image/${ext === "jpg" ? "jpeg" : ext};base64,${b64}`, alt: descr, width: 100 };
  };

  const blocks: DocBlock[] = [];
  const body = doc.getElementsByTagNameNS(W_NS, "body")[0];
  for (const el of Array.from(body?.children ?? [])) {
    if (el.localName === "tbl") {
      const rows = kids(el, "tr").map((tr) => kids(tr, "tc").map((tc) => kids(tc, "p").map(paraHtml).filter(Boolean).join("<br>")));
      if (rows.length) blocks.push({ id: newId(), type: "table", rows, header: true });
      continue;
    }
    if (el.localName !== "p") continue;
    if (Array.from(el.getElementsByTagNameNS(W_NS, "br")).some((b) => wAttr(b, "type") === "page")) blocks.push({ id: newId(), type: "pagebreak" });
    const img = await imageOf(el);
    if (img) blocks.push(img);
    const html = paraHtml(el).trim();
    const pr = kid(el, "pPr");
    const style = (wAttr(kid(pr, "pStyle"), "val") ?? "").toLowerCase().replace(/\s+/g, "");
    const num = kid(pr, "numPr");
    if (!html) continue;
    if (num) {
      const lvl = Number(wAttr(kid(num, "ilvl"), "val") ?? 0);
      const fmt = numFmt.get(wAttr(kid(num, "numId"), "val") ?? "")?.[lvl] ?? "bullet";
      blocks.push({ id: newId(), type: fmt === "bullet" || fmt === "none" ? "bullet" : "number", html, indent: lvl || undefined });
    } else if (style === "title" || style === "heading1") blocks.push({ id: newId(), type: "h1", html });
    else if (style === "heading2" || style === "subtitle") blocks.push({ id: newId(), type: "h2", html });
    else if (/^heading[3-9]$/.test(style)) blocks.push({ id: newId(), type: "h3", html });
    else if (style.includes("quote")) blocks.push({ id: newId(), type: "quote", html });
    else if (style === "code" || style.includes("htmlpreformatted")) blocks.push({ id: newId(), type: "code", text: textOf(html), lang: "" });
    else blocks.push({ id: newId(), type: "p", html });
  }
  // runs of code lines become one block
  const merged: DocBlock[] = [];
  for (const b of blocks) {
    const last = merged[merged.length - 1];
    if (b.type === "code" && last?.type === "code") last.text = `${last.text}\n${b.text}`;
    else merged.push(b);
  }
  return { blocks: merged.length ? merged : [{ id: newId(), type: "p", html: "" }], comments: [], suggestions: [] };
}

async function readXlsx(buf: ArrayBuffer): Promise<BookData> {
  const zip = await JSZip.loadAsync(buf);
  const read = async (p: string) => (await zip.file(p)?.async("string")) ?? "";
  const parse = (s: string) => new DOMParser().parseFromString(s, "application/xml");
  const wb = parse(await read("xl/workbook.xml"));
  if (wb.getElementsByTagName("parsererror").length || !wb.getElementsByTagName("sheet").length) throw new Error("That Excel file couldn't be read.");
  const rels = new Map<string, string>();
  for (const r of Array.from(parse(await read("xl/_rels/workbook.xml.rels")).getElementsByTagName("Relationship"))) rels.set(r.getAttribute("Id") ?? "", r.getAttribute("Target") ?? "");
  const shared = Array.from(parse((await read("xl/sharedStrings.xml")) || "<x/>").getElementsByTagName("si")).map((si) => Array.from(si.getElementsByTagName("t")).map((t) => t.textContent ?? "").join(""));
  // what each style index means
  const styles = parse((await read("xl/styles.xml")) || "<x/>");
  const custom = new Map<number, string>();
  for (const n of Array.from(styles.getElementsByTagName("numFmt"))) custom.set(Number(n.getAttribute("numFmtId")), n.getAttribute("formatCode") ?? "");
  const fontsEl = Array.from(styles.getElementsByTagName("fonts")[0]?.getElementsByTagName("font") ?? []);
  const fillsEl = Array.from(styles.getElementsByTagName("fills")[0]?.getElementsByTagName("fill") ?? []);
  const xfs = Array.from(styles.getElementsByTagName("cellXfs")[0]?.getElementsByTagName("xf") ?? []).map((x) => {
    const id = Number(x.getAttribute("numFmtId") ?? 0);
    const code = custom.get(id) ?? "";
    let f: NumberFormat | undefined;
    if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47) || (/[dmy]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]/g, "")) && !/0/.test(code))) f = { type: "date" };
    else if (id === 9 || id === 10 || code.includes("%")) f = { type: "percent", dp: id === 10 ? 2 : (/\.(0+)/.exec(code)?.[1].length ?? 0) };
    else if (/[$€£¥]/.test(code) || (id >= 5 && id <= 8)) f = { type: "currency", currency: /[€£¥]/.exec(code)?.[0] ?? "$", dp: /\.(0+)/.exec(code)?.[1].length ?? 0 };
    else if (id === 3 || id === 4 || /#,##0/.test(code)) f = { type: "number", dp: id === 4 ? 2 : (/\.(0+)/.exec(code)?.[1].length ?? 0) };
    else if (id === 49) f = { type: "text" };
    const font = fontsEl[Number(x.getAttribute("fontId") ?? 0)];
    const fill = fillsEl[Number(x.getAttribute("fillId") ?? 0)];
    const fg = fill?.getElementsByTagName("fgColor")[0]?.getAttribute("rgb");
    const fc = font?.getElementsByTagName("color")[0]?.getAttribute("rgb");
    const align = x.getElementsByTagName("alignment")[0]?.getAttribute("horizontal");
    const s: CellStyle = {
      b: font?.getElementsByTagName("b").length ? true : undefined,
      i: font?.getElementsByTagName("i").length ? true : undefined,
      u: font?.getElementsByTagName("u").length ? true : undefined,
      bg: fill?.getElementsByTagName("patternFill")[0]?.getAttribute("patternType") === "solid" && fg && fg.length === 8 ? `#${fg.slice(2).toLowerCase()}` : undefined,
      color: fc && fc.length === 8 && fc.slice(2).toUpperCase() !== "000000" ? `#${fc.slice(2).toLowerCase()}` : undefined,
      align: align === "left" || align === "center" || align === "right" ? (align as CellStyle["align"]) : undefined,
    };
    return { f, s: Object.values(s).some(Boolean) ? s : undefined };
  });

  const sheets: Sheet[] = [];
  for (const el of Array.from(wb.getElementsByTagName("sheet")).slice(0, 40)) {
    const target = rels.get(el.getAttributeNS(R_NS, "id") ?? el.getAttribute("r:id") ?? "") ?? "";
    const path = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
    const ws = parse(await read(path));
    const s = blankSheet((el.getAttribute("name") ?? `Sheet ${sheets.length + 1}`).slice(0, 60));
    const masters = new Map<string, { f: string; r: number; c: number }>();
    let maxR = 0;
    let maxC = 0;
    let n = 0;
    for (const c of Array.from(ws.getElementsByTagName("c"))) {
      if (++n > 400_000) break;
      const ref = c.getAttribute("r");
      const p = ref ? parseAddr(ref) : null;
      if (!p || p.c > 400) continue;
      const t = c.getAttribute("t");
      const fEl = c.getElementsByTagName("f")[0];
      const vText = c.getElementsByTagName("v")[0]?.textContent ?? "";
      let v = "";
      if (fEl) {
        const si = fEl.getAttribute("si");
        const text = fEl.textContent ?? "";
        if (text) {
          v = `=${text}`;
          if (si !== null && fEl.getAttribute("t") === "shared") masters.set(si, { f: v, r: p.r, c: p.c });
        } else if (si !== null && masters.has(si)) {
          const m = masters.get(si)!;
          v = shiftFormula(m.f, p.r - m.r, p.c - m.c);
        }
      }
      if (!v) {
        if (t === "s") v = shared[Number(vText)] ?? "";
        else if (t === "inlineStr") v = Array.from(c.getElementsByTagName("t")).map((x) => x.textContent ?? "").join("");
        else if (t === "b") v = vText === "1" ? "TRUE" : "FALSE";
        else v = vText;
      }
      const style = xfs[Number(c.getAttribute("s") ?? 0)];
      // a typed number that looks like text would change meaning: keep it as text
      const cell: Cell = { v };
      if (style?.f) cell.f = style.f;
      if (style?.s) cell.s = style.s;
      if (t === "s" && /^[\d.,$€£%-]+$/.test(v) && v !== "") cell.f = { type: "text" };
      if (!cell.v && !cell.s) continue;
      s.cells[addr(p.r, p.c)] = cell;
      maxR = Math.max(maxR, p.r);
      maxC = Math.max(maxC, p.c);
    }
    s.rows = Math.max(100, maxR + 21);
    s.cols = Math.max(26, Math.min(200, maxC + 3));
    const colW: Record<number, number> = {};
    for (const col of Array.from(ws.getElementsByTagName("col"))) {
      const w = Number(col.getAttribute("width"));
      if (!w || !col.getAttribute("customWidth")) continue;
      for (let i = Number(col.getAttribute("min")); i <= Math.min(Number(col.getAttribute("max")), 200); i++) colW[i - 1] = Math.round(Math.max(36, Math.min(600, w * 7)));
    }
    if (Object.keys(colW).length) s.colW = colW;
    const pane = ws.getElementsByTagName("pane")[0];
    if (pane?.getAttribute("state") === "frozen") s.freeze = { rows: Number(pane.getAttribute("ySplit") ?? 0), cols: Number(pane.getAttribute("xSplit") ?? 0) };
    sheets.push(s);
  }
  if (!sheets.length) throw new Error("That workbook has no sheets.");
  return { sheets };
}
