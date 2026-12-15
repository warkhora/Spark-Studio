/* The spark_cowork tools: Spark works inside the user's documents, presentations and
   spreadsheets. Every change goes through `change`, so it shows in the action feed with the
   partner cursor, and can be undone step by step. Loaded only for runs that may use them. */

import type { ConnectorResult, ConnectorTool } from "@/core/connectors/registry";
import { addr, colIndex, compute, formatValue, guessFormat, parseAddr, parseRange, rangeText, type Range } from "@/core/cowork/formula";
import { blockText, fromMarkdown, replaceIn, toMarkdown } from "@/core/cowork/markdown";
import { analyze, sheetByName, sortRange, usedRange, writeRows } from "@/core/cowork/sheets";
import { applyLayout, iconFor, ICONS, LAYOUTS, paletteOf, slideFrom, THEMES, type SlideSpec } from "@/core/cowork/slides";
import { blankSheet, sheetFrom } from "@/core/cowork/templates";
import {
  inlineHtml,
  KIND_NAME,
  newId,
  textOf,
  type BookData,
  type ChartType,
  type CondRule,
  type CoworkFile,
  type CoworkKind,
  type DeckData,
  type DocData,
  type Entrance,
  type Sheet,
  type Slide,
  type SlideElement,
  type Transition,
} from "@/core/cowork/types";
import { change, createFile, findFile, openFile, useCowork } from "./cowork";
import { wave2Tools } from "./coworkTools2";

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required });
const str = (description: string) => ({ type: "string", description });
const num = (description: string) => ({ type: "number", description });
const bool = (description: string) => ({ type: "boolean", description });
const arr = (items: unknown, description: string) => ({ type: "array", items, description });

const s = (a: Record<string, unknown>, k: string) => (typeof a[k] === "string" ? (a[k] as string) : typeof a[k] === "number" ? String(a[k]) : "");
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String(x ?? "")) : typeof v === "string" && v ? [v] : []);
const ok = (content: string): ConnectorResult => ({ content });
const fail = (content: string): ConnectorResult => ({ content, isError: true });

const FILE = str("The file's id (or exact title)");

function need(a: Record<string, unknown>, kind: CoworkKind): CoworkFile | string {
  const ref = s(a, "file");
  const f = ref ? findFile(ref, kind) : undefined;
  if (!f) return `No ${KIND_NAME[kind]} file "${ref}". Call cowork_files to see the files and their ids.`;
  if (useCowork.getState().active !== f.id) openFile(f.id);
  return f;
}

/* ---------------- shared schema parts ---------------- */

const CHART = obj(
  {
    type: { type: "string", enum: ["bar", "line", "area", "pie", "doughnut", "scatter"] },
    labels: arr({ type: "string" }, "Category labels"),
    series: arr(obj({ name: str("Series name"), values: arr({ type: "number" }, "One value per label") }), "Data series"),
  },
  ["type", "labels", "series"]
);

const SLIDE = obj({
  layout: { type: "string", enum: LAYOUTS.map((l) => l.id), description: "Picked from the content when left out" },
  title: str("Slide title"),
  subtitle: str("Subtitle (title and section slides)"),
  bullets: arr({ type: "string" }, "Bullet points, short"),
  body: str("A paragraph instead of, or before, bullets"),
  leftTitle: str("Two columns / comparison: left heading"),
  left: arr({ type: "string" }, "Left column points"),
  rightTitle: str("Right heading"),
  right: arr({ type: "string" }, "Right column points"),
  stat: str("Stat callout: the big number"),
  caption: str("Caption under a stat, quote or image"),
  quote: str("Quote text"),
  items: arr({ type: "string" }, "Timeline milestones"),
  image: str("Image URL (https)"),
  icon: str(`An icon: ${Object.keys(ICONS).join(", ")}`),
  chart: CHART,
  code: str("A code snippet"),
  notes: str("Speaker notes"),
  transition: { type: "string", enum: ["none", "fade", "slide", "zoom", "flip", "morph"] },
});

const ELEMENT = obj({
  id: str("Element id (to update)"),
  kind: { type: "string", enum: ["text", "shape", "image", "icon", "chart", "code"] },
  text: str("Text; **bold**, *italic*, line breaks with \\n"),
  x: num("Left, in a 1280×720 slide"),
  y: num("Top"),
  w: num("Width"),
  h: num("Height"),
  size: num("Font size in px"),
  color: str("Text or icon colour"),
  fill: str("Fill colour (shapes, code)"),
  shape: { type: "string", enum: ["rect", "round", "ellipse", "triangle", "diamond", "arrow", "line", "star"] },
  icon: str("Icon name"),
  src: str("Image URL"),
  chart: CHART,
  code: str("Code"),
  align: { type: "string", enum: ["left", "center", "right"] },
  weight: num("Font weight"),
  opacity: num("0–1"),
  shadow: bool("Drop shadow"),
  radius: num("Corner radius"),
  rot: num("Rotation in degrees"),
  z: { type: "string", enum: ["front", "back", "forward", "backward"] },
  anim: obj({ in: { type: "string", enum: ["none", "fade", "fly", "scale", "stagger"] }, emphasis: { type: "string", enum: ["none", "pulse", "wiggle", "glow"] }, delay: num("ms"), duration: num("ms"), order: num("Order on the slide") }),
});

/* ---------------- docs ---------------- */

function docOutline(f: CoworkFile, from = 0): string {
  const d = f.data as DocData;
  const blocks = d.blocks.slice(from);
  let md = toMarkdown(blocks, true);
  let more = "";
  if (md.length > 14000) {
    let n = 0;
    let len = 0;
    for (const b of blocks) {
      len += blockText(b).length + 40;
      if (len > 14000) break;
      n++;
    }
    md = toMarkdown(blocks.slice(0, n), true);
    more = `\n\n(${blocks.length - n} more blocks: cowork_docs_read with from: ${from + n})`;
  }
  const comments = d.comments.filter((c) => !c.resolved);
  const sugg = d.suggestions;
  return [
    `${f.title} — Spark Doc ${f.id}, ${d.blocks.length} blocks. Each block starts with [its id].`,
    md || "(empty)",
    more,
    comments.length ? `\nOpen comments:\n${comments.map((c) => `- on [${c.block}] by ${c.by}: ${c.text}`).join("\n")}` : "",
    sugg.length ? `\nTracked changes waiting for the user: ${sugg.length}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

const inline = (t: string) => inlineHtml(t).replace(/~~([^~]+)~~/g, "<s>$1</s>");

/** find → replace inside a block's text, keeping its formatting where the text isn't split by it */

function docsTools(): ConnectorTool[] {
  return [
    {
      source: "spark",
      capability: null,
      spec: {
        name: "cowork_docs_create",
        description: "Create a Spark Doc from Markdown. Supports # headings, lists, - [ ] checklists, > quotes, > [!info|warning|tip] callouts, > [!toggle] Summary with > lines, ```code```, | tables |, ---, ![alt](url), :::columns … ||| … :::, <!-- pagebreak -->, {{sheet:<id> chart:<chart id>}} or {{sheet:<id> range:A1:C6}} for live Sheet embeds, and [text](cowork:<file id>) links to other files.",
        parameters: obj({ title: str("Title"), markdown: str("The content"), tags: arr({ type: "string" }, "Tags") }, ["title", "markdown"]),
      },
      summary: (a) => `Create document “${s(a, "title")}”`,
      run: async (a) => {
        const blocks = fromMarkdown(s(a, "markdown"));
        const f = createFile("doc", { title: s(a, "title") || "Untitled document", data: { blocks: [], comments: [], suggestions: [] }, tags: list(a.tags).slice(0, 8), folder: null });
        change<DocData>(f.id, (d) => ({ ...d, blocks }), { by: "spark", label: `Wrote “${f.title}”`, target: blocks[0]?.id });
        return ok(`Created Spark Doc ${f.id} “${f.title}” with ${blocks.length} blocks. It's open for the user.`);
      },
    },
    {
      source: "spark",
      capability: null,
      spec: {
        name: "cowork_docs_read",
        description: "Read a Spark Doc as Markdown, each block prefixed with its [id], plus open comments.",
        parameters: obj({ file: FILE, from: num("First block (0-based), for long documents") }, ["file"]),
      },
      summary: () => "Read the document",
      run: async (a) => {
        const f = need(a, "doc");
        return typeof f === "string" ? fail(f) : ok(docOutline(f, Math.max(0, Number(a.from) || 0)));
      },
    },
    {
      source: "spark",
      capability: null,
      spec: {
        name: "cowork_docs_insert",
        description: "Insert Markdown blocks (same syntax as cowork_docs_create) into a Spark Doc: outlines, sections, tables, checklists, callouts, embeds.",
        parameters: obj({ file: FILE, markdown: str("Blocks to insert"), after: str('Block id to insert after, "start" or "end" (default)') }, ["file", "markdown"]),
      },
      summary: () => "Add to the document",
      run: async (a) => {
        const f = need(a, "doc");
        if (typeof f === "string") return fail(f);
        const blocks = fromMarkdown(s(a, "markdown"));
        if (!blocks.length) return fail("Nothing to insert.");
        const after = s(a, "after") || "end";
        const d = f.data as DocData;
        const at = after === "start" ? 0 : after === "end" ? d.blocks.length : d.blocks.findIndex((b) => b.id === after) + 1;
        if (at === 0 && after !== "start") return fail(`No block ${after}. Read the document for block ids.`);
        change<DocData>(f.id, (x) => ({ ...x, blocks: [...x.blocks.slice(0, at), ...blocks, ...x.blocks.slice(at)] }), { by: "spark", label: `Added ${blocks.length} block${blocks.length === 1 ? "" : "s"}`, target: blocks[0].id });
        return ok(`Inserted ${blocks.length} blocks: ${blocks.map((b) => b.id).join(", ")}.`);
      },
    },
    {
      source: "spark",
      capability: null,
      spec: {
        name: "cowork_docs_edit",
        description:
          "Change blocks of a Spark Doc: rewrite a whole block with markdown (may become several blocks), replace a passage (find → replace), or delete. With track: true the changes become suggestions the user accepts (Tab) or dismisses (Esc) — use that for spelling, grammar and tone passes.",
        parameters: obj(
          {
            file: FILE,
            changes: arr(
              obj({ block: str("Block id"), markdown: str("New content for the whole block"), find: str("Exact text in the block to replace"), replace: str("Replacement text"), delete: bool("Remove the block"), note: str("Why (shown with a tracked change)") }, ["block"]),
              "Changes"
            ),
            track: bool("Suggest instead of changing"),
          },
          ["file", "changes"]
        ),
      },
      summary: (a) => (a.track ? "Suggest changes" : "Edit the document"),
      run: async (a) => {
        const f = need(a, "doc");
        if (typeof f === "string") return fail(f);
        const changes = (Array.isArray(a.changes) ? a.changes : []) as Record<string, unknown>[];
        if (!changes.length) return fail("No changes given.");
        const track = a.track === true;
        const problems: string[] = [];
        let done = 0;
        let first: string | undefined;
        change<DocData>(
          f.id,
          (d) => {
            let blocks = [...d.blocks];
            const suggestions = [...d.suggestions];
            for (const c of changes) {
              const id = s(c, "block");
              const i = blocks.findIndex((b) => b.id === id);
              if (i < 0) {
                problems.push(`no block ${id}`);
                continue;
              }
              const b = blocks[i];
              first ??= id;
              if (track) {
                const find = c.delete === true ? blockText(b) : s(c, "find");
                const replace = c.delete === true ? "" : typeof c.replace === "string" ? s(c, "replace") : textOf(inlineHtml(s(c, "markdown")));
                if (find && !blockText(b).includes(find)) {
                  problems.push(`"${find.slice(0, 40)}" isn't in ${id}`);
                  continue;
                }
                suggestions.push({ id: newId(), block: id, find, replace, note: s(c, "note") || undefined, by: "spark", at: Date.now() });
                done++;
                continue;
              }
              if (c.delete === true) {
                blocks.splice(i, 1);
                done++;
              } else if (typeof c.markdown === "string") {
                const next = fromMarkdown(s(c, "markdown"));
                if (next[0]) next[0] = { ...next[0], id: b.id };
                blocks = [...blocks.slice(0, i), ...next, ...blocks.slice(i + 1)];
                done++;
              } else if (s(c, "find")) {
                const nb = replaceIn(b, s(c, "find"), s(c, "replace"));
                if (!nb) problems.push(`"${s(c, "find").slice(0, 40)}" isn't in ${id}`);
                else {
                  blocks[i] = nb;
                  done++;
                }
              }
            }
            return done ? { ...d, blocks, suggestions } : d;
          },
          { by: "spark", label: track ? `Suggested ${changes.length} change${changes.length === 1 ? "" : "s"}` : `Edited ${changes.length} block${changes.length === 1 ? "" : "s"}`, target: first }
        );
        return done ? ok(`${track ? "Suggested" : "Made"} ${done} change${done === 1 ? "" : "s"}.${problems.length ? ` Skipped: ${problems.join("; ")}.` : ""}`) : fail(`Nothing changed: ${problems.join("; ")}.`);
      },
    },
    {
      source: "spark",
      capability: null,
      spec: {
        name: "cowork_docs_comment",
        description: "Add a review comment in the margin of a Spark Doc, on a block (and optionally a quoted passage in it).",
        parameters: obj({ file: FILE, block: str("Block id"), quote: str("The passage it's about"), text: str("The comment") }, ["file", "block", "text"]),
      },
      summary: () => "Comment",
      run: async (a) => {
        const f = need(a, "doc");
        if (typeof f === "string") return fail(f);
        const d = f.data as DocData;
        if (!d.blocks.some((b) => b.id === s(a, "block"))) return fail(`No block ${s(a, "block")}.`);
        change<DocData>(f.id, (x) => ({ ...x, comments: [...x.comments, { id: newId(), block: s(a, "block"), quote: s(a, "quote") || undefined, text: s(a, "text").slice(0, 4000), by: "spark", at: Date.now() }] }), {
          by: "spark",
          label: "Left a comment",
          target: s(a, "block"),
        });
        return ok("Comment added.");
      },
    },
  ];
}

/* ---------------- slides ---------------- */

function specOf(x: unknown): SlideSpec {
  const a = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  const o = (k: string) => (typeof a[k] === "string" ? (a[k] as string) : undefined);
  const l = (k: string) => (Array.isArray(a[k]) ? (a[k] as unknown[]).map(String) : undefined);
  const chart = a.chart && typeof a.chart === "object" ? (a.chart as SlideSpec["chart"]) : undefined;
  return {
    layout: o("layout"),
    title: o("title"),
    subtitle: o("subtitle"),
    bullets: l("bullets"),
    body: o("body"),
    left: l("left"),
    right: l("right"),
    leftTitle: o("leftTitle"),
    rightTitle: o("rightTitle"),
    stat: o("stat"),
    caption: o("caption"),
    quote: o("quote"),
    items: l("items"),
    image: o("image") && /^https?:/.test(o("image")!) ? o("image") : undefined,
    icon: o("icon") ? iconFor(o("icon")!) : undefined,
    chart: chart && Array.isArray(chart.labels) && Array.isArray(chart.series) ? chart : undefined,
    code: o("code"),
    notes: o("notes"),
    transition: o("transition") as Transition | undefined,
  };
}

/** a Spark Doc → slide outlines: a title slide, then one slide per section */
function specsFromDoc(d: DocData, title: string): SlideSpec[] {
  const out: SlideSpec[] = [{ layout: "title", title, subtitle: "" }];
  let cur: SlideSpec | null = null;
  for (const b of d.blocks) {
    const t = blockText(b).trim();
    if (b.type === "h1" && out.length === 1 && !out[0].subtitle) {
      out[0].title = t;
      continue;
    }
    if (b.type === "h1" || b.type === "h2") {
      cur = { title: t, bullets: [] };
      out.push(cur);
      continue;
    }
    if (!t || !cur) {
      if (t && out.length === 1 && b.type === "p") out[0].subtitle = t.slice(0, 120);
      continue;
    }
    if (b.type === "quote") cur.quote ??= t;
    else if ((cur.bullets?.length ?? 0) < 6) cur.bullets!.push(t.split(/(?<=[.!?])\s/)[0].slice(0, 110));
  }
  return out.map((x) => (x.quote && !x.bullets?.length ? { ...x, layout: "quote", caption: x.title, title: undefined } : x));
}

function slideAt(d: DeckData, ref: unknown): number {
  const r = String(ref ?? "").trim();
  const byId = d.slides.findIndex((x) => x.id === r);
  if (byId >= 0) return byId;
  const n = Number(r);
  return Number.isInteger(n) && n >= 1 && n <= d.slides.length ? n - 1 : -1;
}

function describeDeck(f: CoworkFile): string {
  const d = f.data as DeckData;
  const lines = d.slides.map((sl, i) => {
    const els = sl.elements
      .filter((e) => !e.id.startsWith("deco"))
      .map((e) => {
        const what = e.kind === "text" ? `"${textOf(e.html).replace(/\n/g, " / ").slice(0, 160)}"` : e.kind === "icon" ? `icon ${e.icon}` : e.kind === "image" ? `image ${e.src ? e.src.slice(0, 60) : "(empty)"}` : e.kind === "chart" ? `${e.chart?.type} chart` : e.kind === "shape" ? `${e.shape} shape` : e.kind;
        return `  - [${e.id}] ${e.role ? `${e.role}: ` : ""}${what} @${Math.round(e.x)},${Math.round(e.y)} ${Math.round(e.w)}×${Math.round(e.h)}${e.anim?.in && e.anim.in !== "none" ? ` (${e.anim.in})` : ""}`;
      });
    return `Slide ${i + 1} [${sl.id}] layout ${sl.layout ?? "custom"}, transition ${sl.transition ?? "none"}${sl.hidden ? ", hidden" : ""}\n${els.join("\n")}${sl.notes ? `\n  notes: ${sl.notes.slice(0, 300)}` : ""}`;
  });
  return `${f.title} — Spark Slides ${f.id}, theme ${d.theme}, ${d.slides.length} slides (1280×720)\n${lines.join("\n")}`;
}

function elementFrom(x: Record<string, unknown>, base?: SlideElement): SlideElement {
  const n = (k: string) => (typeof x[k] === "number" && Number.isFinite(x[k]) ? (x[k] as number) : undefined);
  const o = (k: string) => (typeof x[k] === "string" ? (x[k] as string) : undefined);
  const kind = (o("kind") as SlideElement["kind"]) ?? base?.kind ?? "text";
  const e: SlideElement = { ...(base ?? { id: newId(), kind, x: 140, y: 160, w: 500, h: 120 }), kind };
  for (const k of ["x", "y", "w", "h", "size", "weight", "opacity", "radius", "rot"] as const) if (n(k) !== undefined) e[k] = n(k)!;
  if (o("text") !== undefined) e.html = inline(o("text")!).replace(/\\n/g, "<br>");
  for (const k of ["color", "fill", "align"] as const) if (o(k)) (e as unknown as Record<string, unknown>)[k] = o(k);
  if (o("shape")) e.shape = o("shape") as SlideElement["shape"];
  if (o("icon")) e.icon = iconFor(o("icon")!);
  if (o("src") && /^(https?:|data:image\/)/.test(o("src")!)) e.src = o("src");
  if (o("code") !== undefined) e.code = o("code");
  if (typeof x.shadow === "boolean") e.shadow = x.shadow;
  if (x.chart && typeof x.chart === "object") e.chart = x.chart as SlideElement["chart"];
  if (x.anim && typeof x.anim === "object") e.anim = { ...e.anim, ...(x.anim as SlideElement["anim"]) };
  if (e.kind === "shape" && !e.shape) e.shape = "round";
  if (e.kind === "code") e.font = "mono";
  return e;
}

function slidesTools(): ConnectorTool[] {
  return [
    {
      source: "spark",
      capability: null,
      spec: {
        name: "cowork_slides_create",
        description: `Create a Spark Slides deck from an outline (or from a Spark Doc with from_doc). Themes: ${THEMES.map((t) => t.id).join(", ")}. Layouts are picked from each slide's content.`,
        parameters: obj({ title: str("Deck title"), theme: { type: "string", enum: THEMES.map((t) => t.id) }, slides: arr(SLIDE, "The slides"), from_doc: str("A Spark Doc id to turn into slides instead") }, ["title"]),
      },
      summary: (a) => `Create deck “${s(a, "title")}”`,
      run: async (a) => {
        const theme = THEMES.find((t) => t.id === s(a, "theme")) ?? THEMES[0];
        let specs = (Array.isArray(a.slides) ? a.slides : []).map(specOf);
        if (!specs.length && s(a, "from_doc")) {
          const d = findFile(s(a, "from_doc"), "doc");
          if (!d) return fail(`No Spark Doc ${s(a, "from_doc")}.`);
          specs = specsFromDoc(d.data as DocData, s(a, "title") || d.title);
        }
        if (!specs.length) return fail("Give slides, or a from_doc.");
        const slides = specs.slice(0, 60).map((x) => slideFrom(x, theme.palette));
        const f = createFile("slides", { title: s(a, "title") || "Untitled presentation", data: { theme: theme.id, slides: [] }, folder: null });
        change<DeckData>(f.id, (d) => ({ ...d, slides }), { by: "spark", label: `Built ${slides.length} slides`, target: slides[0].id });
        return ok(`Created Spark Slides ${f.id} “${f.title}” with ${slides.length} slides (theme ${theme.name}). Slide ids: ${slides.map((x) => x.id).join(", ")}.`);
      },
    },
    {
      source: "spark",
      capability: null,
      spec: { name: "cowork_slides_read", description: "Read a deck: every slide with its layout, transition, notes and elements (ids, roles, text, position).", parameters: obj({ file: FILE }, ["file"]) },
      summary: () => "Read the deck",
      run: async (a) => {
        const f = need(a, "slides");
        return typeof f === "string" ? fail(f) : ok(describeDeck(f));
      },
    },
    {
      source: "spark",
      capability: null,
      spec: { name: "cowork_slides_add", description: "Add slides to a deck from outlines.", parameters: obj({ file: FILE, after: str("Slide number or id to add after (default: the end)"), slides: arr(SLIDE, "New slides") }, ["file", "slides"]) },
      summary: () => "Add slides",
      run: async (a) => {
        const f = need(a, "slides");
        if (typeof f === "string") return fail(f);
        const d = f.data as DeckData;
        const p = paletteOf(d);
        const slides = (Array.isArray(a.slides) ? a.slides : []).map((x) => slideFrom(specOf(x), p));
        if (!slides.length) return fail("No slides given.");
        const i = a.after === undefined || a.after === "" ? d.slides.length : slideAt(d, a.after) + 1;
        change<DeckData>(f.id, (x) => ({ ...x, slides: [...x.slides.slice(0, i), ...slides, ...x.slides.slice(i)] }), { by: "spark", label: `Added ${slides.length} slide${slides.length === 1 ? "" : "s"}`, target: slides[0].id });
        return ok(`Added slides ${i + 1}–${i + slides.length}: ${slides.map((x) => x.id).join(", ")}.`);
      },
    },
    {
      source: "spark",
      capability: null,
      spec: {
        name: "cowork_slides_edit",
        description:
          "Change one slide: re-layout it (smart layouts re-place its elements), replace its content from an outline, edit speaker notes, transition, background, add/update/remove elements (text, shapes, icons, images, charts, code), layering, animations, or move/duplicate/delete it.",
        parameters: obj(
          {
            file: FILE,
            slide: str("Slide number or id"),
            layout: { type: "string", enum: LAYOUTS.map((l) => l.id) },
            content: SLIDE,
            notes: str("Speaker notes"),
            transition: { type: "string", enum: ["none", "fade", "slide", "zoom", "flip", "morph"] },
            bg: str("Background colour or CSS gradient"),
            add: arr(ELEMENT, "New elements"),
            update: arr(ELEMENT, "Changes to elements, by id"),
            remove: arr({ type: "string" }, "Element ids to remove"),
            move_to: num("New position (1-based)"),
            duplicate: bool("Duplicate the slide"),
            delete: bool("Delete the slide"),
            hidden: bool("Skip it in the slideshow"),
          },
          ["file", "slide"]
        ),
      },
      summary: (a) => `Edit slide ${s(a, "slide")}`,
      run: async (a) => {
        const f = need(a, "slides");
        if (typeof f === "string") return fail(f);
        const d = f.data as DeckData;
        const i = slideAt(d, a.slide);
        if (i < 0) return fail(`No slide ${s(a, "slide")}; the deck has ${d.slides.length}.`);
        const p = paletteOf(d);
        const notes: string[] = [];
        let target = d.slides[i].id;
        change<DeckData>(
          f.id,
          (x) => {
            const slides = [...x.slides];
            if (a.delete === true) {
              slides.splice(i, 1);
              notes.push("deleted");
              return { ...x, slides };
            }
            let sl: Slide = { ...slides[i], elements: [...slides[i].elements] };
            if (a.content && typeof a.content === "object") {
              const fresh = slideFrom(specOf(a.content), p);
              sl = { ...fresh, id: sl.id, transition: sl.transition, notes: specOf(a.content).notes ?? sl.notes, bg: sl.bg };
              notes.push("new content");
            }
            if (s(a, "layout")) {
              sl = applyLayout(sl, s(a, "layout"), p);
              notes.push(`layout ${s(a, "layout")}`);
            }
            if (typeof a.notes === "string") sl.notes = s(a, "notes");
            if (s(a, "transition")) sl.transition = s(a, "transition") as Transition;
            if (typeof a.bg === "string") sl.bg = s(a, "bg") || undefined;
            if (typeof a.hidden === "boolean") sl.hidden = a.hidden;
            for (const id of list(a.remove)) sl.elements = sl.elements.filter((e) => e.id !== id);
            for (const u of (Array.isArray(a.update) ? a.update : []) as Record<string, unknown>[]) {
              const k = sl.elements.findIndex((e) => e.id === s(u, "id"));
              if (k < 0) {
                notes.push(`no element ${s(u, "id")}`);
                continue;
              }
              target = sl.elements[k].id;
              let el = elementFrom(u, sl.elements[k]);
              const z = s(u, "z");
              const rest = sl.elements.filter((_, j) => j !== k);
              const at = z === "front" ? rest.length : z === "back" ? 0 : z === "forward" ? Math.min(rest.length, k + 1) : z === "backward" ? Math.max(0, k - 1) : k;
              el = { ...el };
              sl.elements = [...rest.slice(0, at), el, ...rest.slice(at)];
            }
            for (const n of (Array.isArray(a.add) ? a.add : []) as Record<string, unknown>[]) {
              const el = elementFrom({ color: n.kind === "icon" ? p.accent : undefined, fill: n.kind === "shape" ? p.accent : n.kind === "code" ? p.surface : undefined, ...n });
              target = el.id;
              sl.elements.push(el);
            }
            slides[i] = sl;
            if (a.duplicate === true) {
              const copy = { ...structuredClone(sl), id: newId() };
              copy.elements = copy.elements.map((e) => ({ ...e, morph: e.id, id: newId() }));
              slides.splice(i + 1, 0, copy);
              notes.push(`duplicated as ${copy.id}`);
            }
            const to = Number(a.move_to);
            if (Number.isInteger(to) && to >= 1 && to <= slides.length && to - 1 !== i) {
              const [m] = slides.splice(i, 1);
              slides.splice(to - 1, 0, m);
              notes.push(`moved to ${to}`);
            }
            return { ...x, slides };
          },
          { by: "spark", label: `Edited slide ${i + 1}`, target }
        );
        return ok(`Slide ${i + 1} updated${notes.length ? ` (${notes.join(", ")})` : ""}.`);
      },
    },
    {
      source: "spark",
      capability: null,
      spec: {
        name: "cowork_slides_style",
        description: "Style a whole deck: theme or custom palette, one transition for every slide, and entrance animations for the content of every slide (stagger brings items in one by one).",
        parameters: obj(
          {
            file: FILE,
            theme: { type: "string", enum: THEMES.map((t) => t.id) },
            palette: obj({ bg: str("Background"), surface: str("Panels"), fg: str("Text"), muted: str("Secondary text"), accent: str("Accent"), accent2: str("Second accent") }),
            transition: { type: "string", enum: ["none", "fade", "slide", "zoom", "flip", "morph"] },
            speed: num("Transition length in ms"),
            animate: { type: "string", enum: ["none", "fade", "fly", "scale", "stagger"] },
          },
          ["file"]
        ),
      },
      summary: () => "Style the deck",
      run: async (a) => {
        const f = need(a, "slides");
        if (typeof f === "string") return fail(f);
        const theme = s(a, "theme");
        const anim = s(a, "animate") as Entrance;
        change<DeckData>(
          f.id,
          (d) => {
            const next: DeckData = { ...d, theme: THEMES.some((t) => t.id === theme) ? theme : d.theme };
            if (theme) next.palette = undefined;
            if (a.palette && typeof a.palette === "object") next.palette = { ...d.palette, ...(Object.fromEntries(Object.entries(a.palette).filter(([, v]) => typeof v === "string" && v)) as DeckData["palette"]) };
            const p = paletteOf(next);
            next.slides = d.slides.map((sl) => {
              let out = { ...sl };
              if (s(a, "transition")) out.transition = s(a, "transition") as Transition;
              if (Number(a.speed) > 0) out.speed = Math.min(3000, Number(a.speed));
              // colours that came from the old theme follow the new one
              if (theme || a.palette) out = out.layout ? { ...applyLayout(out, out.layout, p), id: out.id } : out;
              if (anim) {
                let order = 0;
                out.elements = out.elements.map((e) => (e.id.startsWith("deco") || e.role === "title" ? e : { ...e, anim: { ...e.anim, in: anim, order: order++, delay: anim === "stagger" ? 0 : e.anim?.delay } }));
              }
              return out;
            });
            return next;
          },
          { by: "spark", label: "Restyled the deck", target: (f.data as DeckData).slides[0]?.id }
        );
        return ok("Deck restyled.");
      },
    },
  ];
}

/* ---------------- sheets ---------------- */

function sheetOf(f: CoworkFile, ref: string): Sheet | string {
  const book = f.data as BookData;
  const sh = sheetByName(book, ref || undefined);
  return sh ?? `No sheet "${ref}". Sheets: ${book.sheets.map((x) => x.name).join(", ")}.`;
}

function readGrid(book: BookData, sh: Sheet, g: Range): string {
  const comp = compute(book);
  const r2 = Math.min(g.r2, g.r1 + 79);
  const c2 = Math.min(g.c2, g.c1 + 25);
  const rows: string[] = [];
  for (let r = g.r1; r <= r2; r++) {
    const cells: string[] = [];
    for (let c = g.c1; c <= c2; c++) {
      const cell = sh.cells[addr(r, c)];
      if (!cell?.v) continue;
      const shown = formatValue(comp.get(sh.id, r, c), cell.f ?? guessFormat(cell.v));
      cells.push(cell.v.startsWith("=") ? `${addr(r, c)}: ${cell.v} → ${shown}` : `${addr(r, c)}: ${shown}`);
    }
    if (cells.length) rows.push(cells.join(" | "));
  }
  const cut = r2 < g.r2 || c2 < g.c2 ? `\n(cut at ${addr(r2, c2)}; read a smaller range for more)` : "";
  return rows.join("\n") + cut;
}

const CHARTS: ChartType[] = ["bar", "line", "area", "pie", "doughnut", "scatter"];

function sheetsTools(): ConnectorTool[] {
  return [
    {
      source: "spark",
      capability: null,
      spec: {
        name: "cowork_sheets_create",
        description:
          "Create a Spark Sheet with data. Cells are typed values or formulas (=SUM(B2:B9), AVERAGE, COUNT, COUNTA, IF, IFS, AND, OR, MIN, MAX, MEDIAN, ROUND, VLOOKUP, CONCAT, SUMIF, COUNTIF, IFERROR, TEXTJOIN…). Numbers like $12.50, 15% and 2026-03-01 are formatted by themselves.",
        parameters: obj({ title: str("Title"), sheets: arr(obj({ name: str("Tab name"), rows: arr({ type: "array", items: {} }, "Rows from A1, first row usually headers") }, ["rows"]), "Tabs") }, ["title", "sheets"]),
      },
      summary: (a) => `Create spreadsheet “${s(a, "title")}”`,
      run: async (a) => {
        const tabs = (Array.isArray(a.sheets) ? a.sheets : []) as Record<string, unknown>[];
        const sheets = tabs.slice(0, 20).map((t, i) => {
          const rows = (Array.isArray(t.rows) ? t.rows : []).map((r) => (Array.isArray(r) ? r.map((v) => (v === null || v === undefined ? "" : (v as string | number))) : []));
          const sh = sheetFrom(s(t, "name") || `Sheet ${i + 1}`, rows, { freeze: { rows: 1, cols: 0 } });
          // headers in bold
          for (const k of Object.keys(sh.cells)) if (/^[A-Z]+1$/.test(k)) sh.cells[k] = { ...sh.cells[k], s: { b: true } };
          return sh;
        });
        const f = createFile("sheet", { title: s(a, "title") || "Untitled spreadsheet", data: { sheets: [blankSheet()] }, folder: null });
        change<BookData>(f.id, () => ({ sheets: sheets.length ? sheets : [blankSheet()] }), { by: "spark", label: `Filled “${f.title}”`, target: "A1" });
        const book = (useCowork.getState().files[f.id].data as BookData);
        return ok(`Created Spark Sheet ${f.id} “${f.title}”.\n${book.sheets.map((sh) => `${sh.name}:\n${readGrid(book, sh, { ...usedRange(sh), r2: Math.min(usedRange(sh).r2, 12) })}`).join("\n\n")}`);
      },
    },
    {
      source: "spark",
      capability: null,
      spec: { name: "cowork_sheets_read", description: "Read cells of a Spark Sheet: values, and formulas with their results.", parameters: obj({ file: FILE, sheet: str("Tab name (default: the first)"), range: str("e.g. A1:F30 (default: everything used)") }, ["file"]) },
      summary: (a) => `Read ${s(a, "range") || "the sheet"}`,
      run: async (a) => {
        const f = need(a, "sheet");
        if (typeof f === "string") return fail(f);
        const sh = sheetOf(f, s(a, "sheet"));
        if (typeof sh === "string") return fail(sh);
        const book = f.data as BookData;
        const g = s(a, "range") ? parseRange(s(a, "range"), sh.rows) : usedRange(sh);
        if (!g) return fail(`Not a range: ${s(a, "range")}`);
        const charts = (sh.charts ?? []).map((c) => `${c.id}: ${c.type} of ${c.range}${c.title ? ` “${c.title}”` : ""}`);
        return ok(`${f.title} — Spark Sheet ${f.id}; tabs: ${book.sheets.map((x) => x.name).join(", ")}\n${sh.name} ${rangeText(g)}:\n${readGrid(book, sh, g) || "(empty)"}${charts.length ? `\nCharts: ${charts.join("; ")}` : ""}${sh.cond?.length ? `\nRules: ${sh.cond.map((c) => `${c.range} ${c.op} ${c.value ?? ""}`).join("; ")}` : ""}`);
      },
    },
    {
      source: "spark",
      capability: null,
      spec: {
        name: "cowork_sheets_write",
        description: "Write values and formulas into a Spark Sheet: rows from a starting cell, or single cells. An empty string clears a cell. new_sheet adds a tab first.",
        parameters: obj(
          {
            file: FILE,
            sheet: str("Tab name (default: the first)"),
            new_sheet: str("Add a tab with this name and write there"),
            start: str("Top-left cell for rows (default A1)"),
            rows: arr({ type: "array", items: {} }, "Rows of values"),
            cells: { type: "object", description: 'Single cells: {"E2": "=C2*D2"}' },
          },
          ["file"]
        ),
      },
      summary: () => "Write cells",
      run: async (a) => {
        const f = need(a, "sheet");
        if (typeof f === "string") return fail(f);
        let book = f.data as BookData;
        let sh: Sheet | string;
        if (s(a, "new_sheet")) {
          const fresh = { ...blankSheet(s(a, "new_sheet").slice(0, 60)) };
          book = { ...book, sheets: [...book.sheets, fresh] };
          sh = fresh;
        } else sh = sheetOf(f, s(a, "sheet"));
        if (typeof sh === "string") return fail(sh);
        const rows = (Array.isArray(a.rows) ? a.rows : []).map((r) => (Array.isArray(r) ? r.map((v) => (v === undefined ? null : (v as string | number | boolean | null))) : []));
        const cells = a.cells && typeof a.cells === "object" ? Object.entries(a.cells as Record<string, unknown>) : [];
        if (!rows.length && !cells.length) return fail("Give rows or cells.");
        let next = rows.length ? writeRows(sh, s(a, "start") || "A1", rows) : sh;
        const touched: string[] = [];
        for (const [k, v] of cells) {
          const p = parseAddr(k);
          if (!p) continue;
          next = writeRows(next, addr(p.r, p.c), [[v === null || v === undefined ? "" : String(v)]]);
          touched.push(addr(p.r, p.c));
        }
        const start = parseAddr(s(a, "start") || "A1") ?? { r: 0, c: 0 };
        const g: Range = rows.length ? { r1: start.r, c1: start.c, r2: start.r + rows.length - 1, c2: start.c + Math.max(1, ...rows.map((r) => r.length)) - 1 } : { r1: 0, c1: 0, r2: 0, c2: 0 };
        const id = sh.id;
        const after = { ...book, sheets: book.sheets.map((x) => (x.id === id ? next : x)) };
        change<BookData>(f.id, () => after, { by: "spark", label: `Wrote ${rows.length ? rangeText(g) : touched.slice(0, 3).join(", ")}`, target: rows.length ? addr(g.r1, g.c1) : touched[0] });
        // what came out, so mistakes show at once
        const comp = compute(after);
        const errors: string[] = [];
        const check = (r: number, c: number) => {
          const v = comp.get(id, r, c);
          if (v && typeof v === "object") errors.push(`${addr(r, c)} ${String(v)}`);
        };
        if (rows.length) for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) check(r, c);
        for (const t of touched) {
          const p = parseAddr(t)!;
          check(p.r, p.c);
        }
        const shown = touched.length ? `\n${readGrid(after, next, { r1: Math.min(...touched.map((t) => parseAddr(t)!.r)), c1: Math.min(...touched.map((t) => parseAddr(t)!.c)), r2: Math.max(...touched.map((t) => parseAddr(t)!.r)), c2: Math.max(...touched.map((t) => parseAddr(t)!.c)) })}` : "";
        return ok(`Written to ${next.name}.${errors.length ? ` Errors: ${errors.slice(0, 12).join(", ")}.` : ""}${shown}`);
      },
    },
    {
      source: "spark",
      capability: null,
      spec: {
        name: "cowork_sheets_format",
        description: "Format a range of a Spark Sheet (number format, bold, colours, alignment, column width), add a conditional formatting rule, sort it by a column, or freeze header rows/columns.",
        parameters: obj(
          {
            file: FILE,
            sheet: str("Tab name"),
            range: str("e.g. B2:D20"),
            number: { type: "string", enum: ["auto", "number", "currency", "percent", "date", "text"] },
            decimals: num("Decimal places"),
            currency: str("Currency symbol, e.g. $ € £"),
            bold: bool("Bold"),
            italic: bool("Italic"),
            color: str("Text colour"),
            bg: str("Fill colour"),
            align: { type: "string", enum: ["left", "center", "right"] },
            width: num("Column width in px for the range's columns"),
            rule: obj({ op: { type: "string", enum: [">", "<", ">=", "<=", "=", "!=", "between", "contains", "empty", "notEmpty", "scale"] }, value: str("Compared with"), value2: str("Upper bound for between"), bg: str("Fill"), color: str("Text colour"), bold: bool("Bold") }),
            clear_rules: bool("Remove the conditional rules on this range"),
            sort: obj({ column: str("Column letter"), descending: bool("Largest first"), header: bool("The first row is a header and stays on top") }),
            freeze: obj({ rows: num("Rows"), cols: num("Columns") }),
          },
          ["file"]
        ),
      },
      summary: (a) => `Format ${s(a, "range") || "the sheet"}`,
      run: async (a) => {
        const f = need(a, "sheet");
        if (typeof f === "string") return fail(f);
        const sh = sheetOf(f, s(a, "sheet"));
        if (typeof sh === "string") return fail(sh);
        const book = f.data as BookData;
        const g = s(a, "range") ? parseRange(s(a, "range"), sh.rows) : null;
        if (s(a, "range") && !g) return fail(`Not a range: ${s(a, "range")}`);
        let next: Sheet = { ...sh, cells: { ...sh.cells } };
        const did: string[] = [];
        if (g) {
          const fmt = s(a, "number");
          const style: Record<string, unknown> = {};
          if (typeof a.bold === "boolean") style.b = a.bold;
          if (typeof a.italic === "boolean") style.i = a.italic;
          if (s(a, "color")) style.color = s(a, "color");
          if (s(a, "bg")) style.bg = s(a, "bg");
          if (s(a, "align")) style.align = s(a, "align");
          if (fmt || Object.keys(style).length) {
            const r2 = Math.min(g.r2, Math.max(usedRange(sh).r2, g.r1));
            for (let r = g.r1; r <= r2; r++)
              for (let c = g.c1; c <= g.c2; c++) {
                const k = addr(r, c);
                const cell = next.cells[k] ?? { v: "" };
                next.cells[k] = {
                  ...cell,
                  ...(fmt ? { f: fmt === "auto" ? undefined : { type: fmt as "number", dp: a.decimals !== undefined ? Number(a.decimals) : undefined, currency: s(a, "currency") || undefined } } : {}),
                  ...(Object.keys(style).length ? { s: { ...cell.s, ...style } } : {}),
                };
              }
            did.push("formatted");
          }
          if (Number(a.width) > 0) {
            const colW = { ...next.colW };
            for (let c = g.c1; c <= g.c2; c++) colW[c] = Math.min(600, Math.max(30, Number(a.width)));
            next.colW = colW;
            did.push("widths");
          }
          if (a.clear_rules === true) {
            next.cond = (next.cond ?? []).filter((x) => x.range.toUpperCase() !== rangeText(g));
            did.push("rules cleared");
          }
          if (a.rule && typeof a.rule === "object") {
            const r = a.rule as Record<string, unknown>;
            const rule: CondRule = { id: newId(), range: rangeText(g), op: (s(r, "op") || ">") as CondRule["op"], value: s(r, "value") || undefined, value2: s(r, "value2") || undefined, style: { bg: s(r, "bg") || undefined, color: s(r, "color") || undefined, b: r.bold === true || undefined } };
            next.cond = [...(next.cond ?? []), rule];
            did.push(`rule ${rule.op}`);
          }
          if (a.sort && typeof a.sort === "object") {
            const so = a.sort as Record<string, unknown>;
            const col = colIndex(s(so, "column").replace(/[^A-Za-z]/g, "") || "A");
            const range = so.header === true ? { ...g, r1: g.r1 + 1 } : g;
            const r2 = Math.min(range.r2, usedRange(sh).r2);
            next = sortRange(book, next, { ...range, r2 }, col, so.descending === true);
            did.push("sorted");
          }
        }
        if (a.freeze && typeof a.freeze === "object") {
          const fr = a.freeze as Record<string, unknown>;
          next.freeze = { rows: Math.max(0, Math.min(20, Number(fr.rows) || 0)), cols: Math.max(0, Math.min(10, Number(fr.cols) || 0)) };
          did.push("frozen");
        }
        if (!did.length) return fail("Nothing to do: give a range with a format, rule or sort, or freeze.");
        change<BookData>(f.id, (d) => ({ ...d, sheets: d.sheets.map((x) => (x.id === sh.id ? next : x)) }), { by: "spark", label: `${did.join(", ")}${g ? ` ${rangeText(g)}` : ""}`.replace(/^./, (c) => c.toUpperCase()), target: g ? addr(g.r1, g.c1) : "A1" });
        return ok(`Done: ${did.join(", ")}.`);
      },
    },
    {
      source: "spark",
      capability: null,
      spec: {
        name: "cowork_sheets_chart",
        description: "Add a live chart bound to a range of a Spark Sheet (it updates as the cells change), or remove one. A header row and a label column are detected. Returns the chart id for embedding in Docs or Slides ({{sheet:<file> chart:<id>}}).",
        parameters: obj({ file: FILE, sheet: str("Tab name"), range: str("e.g. A1:D13"), type: { type: "string", enum: CHARTS }, title: str("Title"), remove: str("Chart id to remove") }, ["file"]),
      },
      summary: (a) => (s(a, "remove") ? "Remove a chart" : `Chart ${s(a, "range")}`),
      run: async (a) => {
        const f = need(a, "sheet");
        if (typeof f === "string") return fail(f);
        const sh = sheetOf(f, s(a, "sheet"));
        if (typeof sh === "string") return fail(sh);
        if (s(a, "remove")) {
          change<BookData>(f.id, (d) => ({ ...d, sheets: d.sheets.map((x) => (x.id === sh.id ? { ...x, charts: (x.charts ?? []).filter((c) => c.id !== s(a, "remove")) } : x)) }), { by: "spark", label: "Removed a chart", target: "A1" });
          return ok("Removed.");
        }
        const g = parseRange(s(a, "range"), sh.rows);
        if (!g) return fail("Give the range to chart.");
        const type = CHARTS.includes(s(a, "type") as ChartType) ? (s(a, "type") as ChartType) : "bar";
        const used = usedRange(sh);
        const widths = sh.colW ?? {};
        let x = 44;
        for (let c = 0; c <= Math.max(used.c2, g.c2); c++) x += widths[c] ?? 100;
        const n = sh.charts?.length ?? 0;
        const chart = { id: newId(6), type, range: rangeText(g), title: s(a, "title") || undefined, x: x + 24, y: 12 + n * 300, w: type === "pie" || type === "doughnut" ? 340 : 480, h: 280 };
        change<BookData>(f.id, (d) => ({ ...d, sheets: d.sheets.map((s2) => (s2.id === sh.id ? { ...s2, charts: [...(s2.charts ?? []), chart] } : s2)) }), { by: "spark", label: `Added a ${type} chart`, target: addr(g.r1, g.c1) });
        return ok(`Chart ${chart.id} (${type} of ${chart.range}) added. Embed it with {{sheet:${f.id} chart:${chart.id}}}.`);
      },
    },
    {
      source: "spark",
      capability: null,
      spec: { name: "cowork_sheets_analyze", description: "Summary statistics for each column of a range: sums, means, medians, spread, trend and unusual values (more than 2 standard deviations out).", parameters: obj({ file: FILE, sheet: str("Tab name"), range: str("Default: everything used") }, ["file"]) },
      summary: () => "Analyze the data",
      run: async (a) => {
        const f = need(a, "sheet");
        if (typeof f === "string") return fail(f);
        const sh = sheetOf(f, s(a, "sheet"));
        if (typeof sh === "string") return fail(sh);
        const g = s(a, "range") ? parseRange(s(a, "range"), sh.rows) : usedRange(sh);
        if (!g) return fail("Not a range.");
        return ok(analyze(f.data as BookData, sh, g));
      },
    },
  ];
}

/* ---------------- the Hub ---------------- */

function hubTool(): ConnectorTool {
  return {
    source: "spark",
    capability: null,
    spec: {
      name: "cowork_files",
      description: "List or search the user's Spark Cowork files (documents, presentations, spreadsheets, Motion animations, SpeedMail mailboxes, Canvas boards) with their ids, or open one on screen.",
      parameters: obj({ query: str("Words in the title or tags"), kind: { type: "string", enum: ["doc", "slides", "sheet", "motion", "mail", "canvas"] }, open: str("A file id to open") }),
    },
    summary: (a) => (s(a, "open") ? "Open a file" : "Look through the files"),
    run: async (a) => {
      if (s(a, "open")) {
        const f = findFile(s(a, "open"));
        if (!f) return fail(`No file ${s(a, "open")}.`);
        openFile(f.id);
        return ok(`Opened ${f.title}.`);
      }
      const st = useCowork.getState();
      const q = s(a, "query").toLowerCase();
      const files = Object.values(st.files)
        .filter((f) => !f.trashed && (!s(a, "kind") || f.kind === s(a, "kind")) && (!q || f.title.toLowerCase().includes(q) || f.tags.some((t) => t.toLowerCase().includes(q))))
        .sort((x, y) => y.updatedAt - x.updatedAt)
        .slice(0, 60);
      const folder = (id: string | null) => st.folders.find((x) => x.id === id)?.name;
      return ok(files.length ? files.map((f) => `${f.id}  ${KIND_NAME[f.kind]}  “${f.title}”${folder(f.folder) ? `  in ${folder(f.folder)}` : ""}${f.tags.length ? `  #${f.tags.join(" #")}` : ""}  edited ${new Date(f.updatedAt).toLocaleDateString()}`).join("\n") : "No files match.");
    },
  };
}

/** every spark_cowork tool */
export function coworkTools(): ConnectorTool[] {
  return [hubTool(), ...docsTools(), ...slidesTools(), ...sheetsTools(), ...wave2Tools()];
}
