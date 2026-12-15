/* Spark Docs ↔ Markdown. The AI reads and writes documents as Markdown (with a few extensions),
   and .md export uses the same path.

   Extensions:  > [!info] / [!warning] / [!tip] text      callout
                > [!toggle] Summary  (then "> " lines)    collapsible toggle
                - [ ] / - [x]                              checklist
                :::columns  …  |||  …  :::                 columns
                {{sheet:<file id> chart:<chart id>}}       live chart from a Spark Sheet
                {{sheet:<file id> range:A1:C6}}            live table from a Spark Sheet
                <!-- pagebreak -->                         page break                          */

import { cleanHtml, escapeHtml, inlineHtml, newId, textOf, type DocBlock } from "./types";

/* ---------------- inline ---------------- */

export function inlineMd(html: string | undefined): string {
  if (!html) return "";
  return textOf(
    html
      .replace(/<(b|strong)>([\s\S]*?)<\/\1>/gi, "**$2**")
      .replace(/<(i|em)>([\s\S]*?)<\/\1>/gi, "*$2*")
      .replace(/<(s|strike)>([\s\S]*?)<\/\1>/gi, "~~$2~~")
      .replace(/<code>([\s\S]*?)<\/code>/gi, "`$1`")
      .replace(/<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, "[$2]($1)")
  );
}

const inline = (s: string) => cleanHtml(inlineHtml(s).replace(/~~([^~]+)~~/g, "<s>$1</s>"));

/* ---------------- blocks → Markdown ---------------- */

export function blockMd(b: DocBlock, n = 1): string {
  const pad = "  ".repeat(b.indent ?? 0);
  switch (b.type) {
    case "h1":
      return `# ${inlineMd(b.html)}`;
    case "h2":
      return `## ${inlineMd(b.html)}`;
    case "h3":
      return `### ${inlineMd(b.html)}`;
    case "bullet":
      return `${pad}- ${inlineMd(b.html)}`;
    case "number":
      return `${pad}${n}. ${inlineMd(b.html)}`;
    case "todo":
      return `${pad}- [${b.checked ? "x" : " "}] ${inlineMd(b.html)}`;
    case "quote":
      return inlineMd(b.html)
        .split("\n")
        .map((l) => `> ${l}`)
        .join("\n");
    case "callout":
      return `> [!${b.tone ?? "info"}] ${inlineMd(b.html).replace(/\n/g, "\n> ")}`;
    case "code":
      return `\`\`\`${b.lang ?? ""}\n${b.text ?? ""}\n\`\`\``;
    case "toggle":
      return `> [!toggle] ${inlineMd(b.html)}\n${inlineMd(b.body)
        .split("\n")
        .map((l) => `> ${l}`)
        .join("\n")}`;
    case "columns":
      return `:::columns\n${(b.cols ?? []).map((c) => inlineMd(c)).join("\n|||\n")}\n:::`;
    case "table": {
      const rows = b.rows ?? [];
      if (!rows.length) return "";
      const cell = (h: string) => inlineMd(h).replace(/\|/g, "\\|").replace(/\n/g, " ");
      const head = b.header !== false ? rows[0] : rows[0].map(() => "");
      const body = b.header !== false ? rows.slice(1) : rows;
      return [`| ${head.map(cell).join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...body.map((r) => `| ${r.map(cell).join(" | ")} |`)].join("\n");
    }
    case "image":
      return `![${b.alt ?? ""}](${b.src?.startsWith("data:") ? "embedded-image" : b.src ?? ""})`;
    case "divider":
      return "---";
    case "pagebreak":
      return "<!-- pagebreak -->";
    case "embed":
      return `{{sheet:${b.embed?.file ?? ""} ${b.embed?.chart ? `chart:${b.embed.chart}` : `range:${b.embed?.range ?? "A1:D6"}`}${b.embed?.sheet ? ` tab:${b.embed.sheet}` : ""}}}`;
    default:
      return inlineMd(b.html);
  }
}

export function toMarkdown(blocks: DocBlock[], withIds = false): string {
  const out: string[] = [];
  let n = 0;
  blocks.forEach((b, i) => {
    n = b.type === "number" ? (blocks[i - 1]?.type === "number" ? n + 1 : 1) : 0;
    const md = blockMd(b, n);
    out.push(withIds ? `[${b.id}] ${md}` : md);
  });
  // list items sit together; everything else gets a blank line
  return out.reduce((acc, line, i) => {
    if (!i) return line;
    const listy = (t: string) => ["bullet", "number", "todo"].includes(t);
    const tight = listy(blocks[i].type) && listy(blocks[i - 1].type);
    return acc + (tight ? "\n" : "\n\n") + line;
  }, "");
}

/* ---------------- Markdown → blocks ---------------- */

export function fromMarkdown(md: string): DocBlock[] {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const out: DocBlock[] = [];
  const b = (x: Omit<DocBlock, "id">): DocBlock => ({ id: newId(), ...x });
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push(b({ type: "p", html: inline(para.join("\n")) }));
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.trim();
    if (!t) {
      flush();
      continue;
    }
    let m: RegExpExecArray | null;
    if ((m = /^```\s*([\w+-]*)\s*$/.exec(t))) {
      flush();
      const code: string[] = [];
      for (i++; i < lines.length && !/^```\s*$/.test(lines[i].trim()); i++) code.push(lines[i]);
      out.push(b({ type: "code", lang: m[1] || undefined, text: code.join("\n") }));
      continue;
    }
    if ((m = /^(#{1,6})\s+(.*)$/.exec(t))) {
      flush();
      out.push(b({ type: (`h${Math.min(3, m[1].length)}` as "h1"), html: inline(m[2]) }));
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) {
      flush();
      out.push(b({ type: "divider" }));
      continue;
    }
    if (/^<!--\s*page\s*-?break\s*-->$/i.test(t) || t === "\\pagebreak") {
      flush();
      out.push(b({ type: "pagebreak" }));
      continue;
    }
    if ((m = /^\{\{\s*sheet:([\w-]+)\s+(chart|range):([\w:!$]+)(?:\s+tab:([^}]+))?\s*\}\}$/.exec(t))) {
      flush();
      out.push(b({ type: "embed", embed: { file: m[1], ...(m[2] === "chart" ? { chart: m[3] } : { range: m[3] }), ...(m[4] ? { sheet: m[4].trim() } : {}) } }));
      continue;
    }
    if (t === ":::columns") {
      flush();
      const cols: string[][] = [[]];
      for (i++; i < lines.length && lines[i].trim() !== ":::"; i++) {
        if (lines[i].trim() === "|||") cols.push([]);
        else cols[cols.length - 1].push(lines[i]);
      }
      out.push(b({ type: "columns", cols: cols.map((c) => inline(c.join("\n").trim())) }));
      continue;
    }
    if ((m = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(t))) {
      flush();
      out.push(b({ type: "image", alt: m[1], src: /^(https?:|data:image\/)/.test(m[2]) ? m[2] : "" }));
      continue;
    }
    if (t.startsWith(">")) {
      flush();
      const quote: string[] = [];
      for (; i < lines.length && lines[i].trim().startsWith(">"); i++) quote.push(lines[i].trim().replace(/^>\s?/, ""));
      i--;
      const head = /^\[!(info|note|warning|caution|tip|toggle)\]\s*(.*)$/i.exec(quote[0] ?? "");
      if (head && head[1].toLowerCase() === "toggle") out.push(b({ type: "toggle", html: inline(head[2]), body: inline(quote.slice(1).join("\n")), open: false }));
      else if (head) {
        const k = head[1].toLowerCase();
        const tone = k === "warning" || k === "caution" ? "warning" : k === "tip" ? "tip" : "info";
        out.push(b({ type: "callout", tone, html: inline([head[2], ...quote.slice(1)].filter(Boolean).join("\n")) }));
      } else out.push(b({ type: "quote", html: inline(quote.join("\n")) }));
      continue;
    }
    if (t.startsWith("|") && lines[i + 1] && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      flush();
      const split = (l: string) =>
        l
          .trim()
          .replace(/^\||\|$/g, "")
          .split(/(?<!\\)\|/)
          .map((c) => inline(c.trim().replace(/\\\|/g, "|")));
      const rows = [split(line)];
      for (i += 2; i < lines.length && lines[i].trim().startsWith("|"); i++) rows.push(split(lines[i]));
      i--;
      const w = Math.max(...rows.map((r) => r.length));
      out.push(b({ type: "table", header: true, rows: rows.map((r) => [...r, ...Array(w - r.length).fill("")]) }));
      continue;
    }
    if ((m = /^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(line))) {
      flush();
      out.push(b({ type: "todo", checked: m[2] !== " ", html: inline(m[3]), indent: Math.min(4, Math.floor(m[1].length / 2)) }));
      continue;
    }
    if ((m = /^(\s*)[-*+•]\s+(.*)$/.exec(line))) {
      flush();
      out.push(b({ type: "bullet", html: inline(m[2]), indent: Math.min(4, Math.floor(m[1].length / 2)) }));
      continue;
    }
    if ((m = /^(\s*)\d+[.)]\s+(.*)$/.exec(line))) {
      flush();
      out.push(b({ type: "number", html: inline(m[2]), indent: Math.min(4, Math.floor(m[1].length / 2)) }));
      continue;
    }
    para.push(t);
  }
  flush();
  return out;
}

/** the text of a block, for search, counts and the AI */
export function blockText(b: DocBlock): string {
  if (b.type === "code") return b.text ?? "";
  if (b.type === "table") return (b.rows ?? []).map((r) => r.map(textOf).join("\t")).join("\n");
  if (b.type === "columns") return (b.cols ?? []).map(textOf).join("\n");
  if (b.type === "toggle") return `${textOf(b.html)}\n${textOf(b.body)}`;
  return textOf(b.html);
}

export const escapeForHtml = escapeHtml;

const inlineS = (t: string) => inlineHtml(t).replace(/~~([^~]+)~~/g, "<s>$1</s>");

/** `find` → `replace` in a block, keeping its formatting where it can; null when it isn't there */
export function replaceIn(b: DocBlock, find: string, replace: string): DocBlock | null {
  if (b.type === "code") return b.text?.includes(find) ? { ...b, text: b.text.replace(find, replace) } : null;
  const html = b.html ?? "";
  const e = escapeHtml(find);
  if (html.includes(e)) return { ...b, html: html.replace(e, inlineS(replace)) };
  const plain = textOf(html);
  if (!plain.includes(find)) return null;
  return { ...b, html: inlineS(plain.replace(find, replace)) };
}
