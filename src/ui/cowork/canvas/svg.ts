/* Spark Canvas boards drawn as SVG: shape outlines for the editor, and the whole board for
   .svg and .png export. */

import { boundsOf, routeLink } from "@/core/cowork/canvas";
import { escapeHtml, type CanvasData, type CanvasItem } from "@/core/cowork/types";
import { safeHtml } from "../safe";

/** the outline of a shape in its own w × h box */
export function shapePath(shape: CanvasItem["shape"], w: number, h: number): string {
  switch (shape) {
    case "rect":
      return `M0 0H${w}V${h}H0Z`;
    case "ellipse":
      return `M${w / 2} 0A${w / 2} ${h / 2} 0 1 1 ${w / 2} ${h}A${w / 2} ${h / 2} 0 1 1 ${w / 2} 0Z`;
    case "diamond":
      return `M${w / 2} 0L${w} ${h / 2}L${w / 2} ${h}L0 ${h / 2}Z`;
    case "triangle":
      return `M${w / 2} 0L${w} ${h}H0Z`;
    case "hexagon": {
      const k = Math.min(w * 0.22, h / 2);
      return `M${k} 0H${w - k}L${w} ${h / 2}L${w - k} ${h}H${k}L0 ${h / 2}Z`;
    }
    case "cylinder": {
      const e = Math.min(16, h / 5);
      return `M0 ${e}A${w / 2} ${e} 0 0 1 ${w} ${e}V${h - e}A${w / 2} ${e} 0 0 1 0 ${h - e}Z M0 ${e}A${w / 2} ${e} 0 0 0 ${w} ${e}`;
    }
    default: {
      const r = Math.min(14, w / 4, h / 4);
      return `M${r} 0H${w - r}Q${w} 0 ${w} ${r}V${h - r}Q${w} ${h} ${w - r} ${h}H${r}Q0 ${h} 0 ${h - r}V${r}Q0 0 ${r} 0Z`;
    }
  }
}

/** points relative to the item → an SVG path */
export function penPath(points: number[]): string {
  if (points.length < 4) return points.length === 2 ? `M${points[0]} ${points[1]}l0.1 0` : "";
  let d = `M${points[0]} ${points[1]}`;
  for (let i = 2; i < points.length - 2; i += 2) {
    const mx = (points[i] + points[i + 2]) / 2;
    const my = (points[i + 1] + points[i + 3]) / 2;
    d += `Q${points[i]} ${points[i + 1]} ${mx} ${my}`;
  }
  d += `L${points[points.length - 2]} ${points[points.length - 1]}`;
  return d;
}

/** a readable ink colour on a fill */
export function inkOn(color: string | undefined): string {
  const m = /^#([0-9a-f]{6})/i.exec(color ?? "");
  if (!m) return "#1f2937";
  const n = parseInt(m[1], 16);
  const l = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return l > 0.6 ? "#1f2937" : "#f9fafb";
}

const xhtml = (html: string) =>
  safeHtml(html)
    .replace(/<br\s*>/gi, "<br/>")
    .replace(/&nbsp;/g, "&#160;")
    .replace(/<img([^>]*?)(?<!\/)>/gi, "<img$1/>");

/** the whole board, or some items of it, as one SVG */
export function boardSvg(d: CanvasData, only?: Set<string>): string {
  const items = d.items.filter((i) => !only || only.has(i.id));
  const b = boundsOf(items) ?? { x: 0, y: 0, w: 400, h: 300 };
  const pad = 40;
  const x0 = b.x - pad;
  const y0 = b.y - pad;
  const W = Math.ceil(b.w + pad * 2);
  const H = Math.ceil(b.h + pad * 2);
  const byId = new Map(items.map((i) => [i.id, i]));
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="${x0} ${y0} ${W} ${H}" font-family="Inter, Segoe UI, system-ui, sans-serif">`);
  out.push(`<defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#64748b"/></marker></defs>`);
  out.push(`<rect x="${x0}" y="${y0}" width="${W}" height="${H}" fill="#f8fafc"/>`);
  const sorted = [...items].sort((a, c) => (a.kind === "frame" ? -1 : 0) - (c.kind === "frame" ? -1 : 0) || (a.z ?? 0) - (c.z ?? 0));
  const others = items.filter((i) => i.kind !== "frame" && i.kind !== "pen");
  const text = (i: CanvasItem, html: string, color: string, size: number, align = "center") =>
    `<foreignObject x="${i.x}" y="${i.y}" width="${i.w}" height="${i.h}"><div xmlns="http://www.w3.org/1999/xhtml" style="box-sizing:border-box;width:100%;height:100%;display:flex;align-items:center;justify-content:${align === "left" ? "flex-start" : "center"};text-align:${align};padding:12px;color:${color};font-size:${size}px;line-height:1.3;overflow:hidden;word-break:break-word">${xhtml(html)}</div></foreignObject>`;
  for (const i of sorted) {
    if (i.kind === "frame") {
      out.push(`<rect x="${i.x}" y="${i.y}" width="${i.w}" height="${i.h}" rx="14" fill="${i.color ?? "#9bd0ff"}" fill-opacity="0.12" stroke="${i.color ?? "#9bd0ff"}" stroke-width="2"/>`);
      out.push(`<text x="${i.x + 14}" y="${i.y - 10}" font-size="16" font-weight="600" fill="#334155">${escapeHtml((i.text ?? "").replace(/<[^>]+>/g, ""))}</text>`);
    }
  }
  for (const l of d.links) {
    const a = byId.get(l.from);
    const c = byId.get(l.to);
    if (!a || !c) continue;
    const r = routeLink(a, c, l.route, others.filter((o) => o.id !== a.id && o.id !== c.id));
    const dash = l.style === "dashed" ? ` stroke-dasharray="7 6"` : "";
    const head = l.style === "line" ? "" : ` marker-end="url(#a)"${l.style === "both" ? ` marker-start="url(#a)"` : ""}`;
    out.push(`<path d="${r.path}" fill="none" stroke="${l.color ?? "#64748b"}" stroke-width="2"${dash}${head}/>`);
    if (l.label) out.push(`<text x="${r.mid.x}" y="${r.mid.y - 6}" text-anchor="middle" font-size="13" fill="#475569" paint-order="stroke" stroke="#f8fafc" stroke-width="5">${escapeHtml(l.label)}</text>`);
  }
  for (const i of sorted) {
    if (i.kind === "frame") continue;
    if (i.kind === "pen" && i.points) {
      out.push(`<path transform="translate(${i.x} ${i.y})" d="${penPath(i.points)}" fill="none" stroke="${i.color ?? "#1f2937"}" stroke-width="${i.penW ?? 3}" stroke-linecap="round" stroke-linejoin="round"${i.highlighter ? ` stroke-opacity="0.35"` : ""}/>`);
    } else if (i.kind === "image" && i.src) {
      out.push(`<image href="${escapeHtml(i.src)}" x="${i.x}" y="${i.y}" width="${i.w}" height="${i.h}" preserveAspectRatio="xMidYMid slice"/>`);
    } else if (i.kind === "sticky") {
      out.push(`<rect x="${i.x}" y="${i.y}" width="${i.w}" height="${i.h}" rx="4" fill="${i.color ?? "#ffe066"}" filter="drop-shadow(0 2px 3px rgba(0,0,0,.15))"/>`);
      out.push(text(i, i.text ?? "", "#1f2937", i.size ?? 18));
    } else if (i.kind === "card") {
      out.push(`<rect x="${i.x}" y="${i.y}" width="${i.w}" height="${i.h}" rx="10" fill="#ffffff" stroke="#e2e8f0"/><rect x="${i.x}" y="${i.y}" width="6" height="${i.h}" rx="3" fill="${i.color ?? "#9bd0ff"}"/>`);
      out.push(text({ ...i, x: i.x + 6, w: i.w - 6 }, `<b style="font-size:16px">${escapeHtml(i.title ?? "")}</b><br/>${i.text ?? ""}`, "#1f2937", 14, "left"));
    } else if (i.kind === "shape") {
      out.push(`<path transform="translate(${i.x} ${i.y})" d="${shapePath(i.shape, i.w, i.h)}" fill="${i.color ?? "#9bd0ff"}" stroke="#334155" stroke-opacity="0.35" stroke-width="1.5"/>`);
      out.push(text(i, i.text ?? "", inkOn(i.color), i.size ?? 16));
    } else if (i.kind === "text") {
      out.push(text(i, i.text ?? "", "#0f172a", i.size ?? 24, "left"));
    }
  }
  out.push("</svg>");
  return out.join("");
}

export async function boardPng(d: CanvasData, only?: Set<string>): Promise<Blob> {
  const svg = boardSvg(d, only);
  const m = /width="(\d+)" height="(\d+)"/.exec(svg)!;
  const w = Number(m[1]);
  const h = Number(m[2]);
  const k = Math.min(2, 8000 / Math.max(w, h));
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = Math.round(w * k);
  c.height = Math.round(h * k);
  const g = c.getContext("2d")!;
  g.scale(k, k);
  g.drawImage(img, 0, 0, w, h);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
  if (!blob) throw new Error("Couldn't draw the board.");
  return blob;
}
