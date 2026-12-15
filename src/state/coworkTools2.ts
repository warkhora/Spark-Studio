/* Wave 2 of the spark_cowork tools: Spark Motion, Spark SpeedMail and Spark Canvas. Like the
   others, every change goes through `change`, so it shows in Actions with the partner cursor and
   its own undo. The mail tools only ever write drafts: sending is the user's own click. */

import type { ConnectorResult, ConnectorTool } from "@/core/connectors/registry";
import { boardToMarkdown, boardToSlides, boundsOf, buildBoard, clusterLayout, describeCanvas, itemLabel, newItem, STICKY_COLORS, type BoardKind, type EdgeSpec, type NodeSpec } from "@/core/cowork/canvas";
import { describeDraft, describeMailbox, describeThread, formatAddresses, htmlToText, lastAt, parseAddresses, textToHtml, validEmail } from "@/core/cowork/mail";
import { fromMarkdown } from "@/core/cowork/markdown";
import { ANIMATABLE, buildScenes, describeMotion, EASES, newLayer, setKey, toMorphSlides, type SceneSpec } from "@/core/cowork/motion";
import { slideFrom, THEMES } from "@/core/cowork/slides";
import {
  KIND_NAME,
  newId,
  type CanvasData,
  type CanvasItem,
  type CanvasLink,
  type CoworkFile,
  type CoworkKind,
  type DeckData,
  type DocData,
  type Ease,
  type MailContact,
  type MailData,
  type MailDraftData,
  type MotionData,
  type MotionLayer,
  type MotionProp,
} from "@/core/cowork/types";
import { change, createFile, fileOf, findFile, openFile, useCowork } from "./cowork";
import { findThread, newDraft, saveDraft, syncMailbox, threadAction, threadsOf, useMailbox } from "./mailbox";

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required });
const str = (description: string) => ({ type: "string", description });
const num = (description: string) => ({ type: "number", description });
const bool = (description: string) => ({ type: "boolean", description });
const arr = (items: unknown, description: string) => ({ type: "array", items, description });

const s = (a: Record<string, unknown>, k: string) => (typeof a[k] === "string" ? (a[k] as string) : typeof a[k] === "number" ? String(a[k]) : "");
const n = (a: Record<string, unknown>, k: string): number | undefined => (typeof a[k] === "number" && Number.isFinite(a[k]) ? (a[k] as number) : typeof a[k] === "string" && a[k] !== "" && Number.isFinite(Number(a[k])) ? Number(a[k]) : undefined);
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String(x ?? "")) : typeof v === "string" && v ? [v] : []);
const recs = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);
const ok = (content: string): ConnectorResult => ({ content });
const fail = (content: string): ConnectorResult => ({ content, isError: true });

const FILE = str("The file's id (or exact title)");

function need(a: Record<string, unknown>, kind: CoworkKind, key = "file"): CoworkFile | string {
  const ref = s(a, key);
  const f = ref ? findFile(ref, kind) : undefined;
  if (!f) return `No ${KIND_NAME[kind]} file "${ref}". Call cowork_files to see the files and their ids.`;
  if (useCowork.getState().active !== f.id) openFile(f.id);
  return f;
}
const quiet = (a: Record<string, unknown>, kind: CoworkKind, key: string) => {
  const ref = s(a, key);
  return ref ? findFile(ref, kind) : undefined;
};

/* ================= Spark Motion ================= */

const SCENE = obj({
  title: str("Big line of the scene"),
  text: str("A sentence under it"),
  points: arr({ type: "string" }, "Up to 5 points that come in one by one"),
  counter: obj({ to: num("Count up to"), from: num("Start (0)"), prefix: str("e.g. $"), suffix: str("e.g. %"), decimals: num("Decimals"), label: str("Label under the number") }, ["to"]),
  bars: obj({ labels: arr({ type: "string" }, "Bar labels"), values: arr({ type: "number" }, "Values"), title: str("Chart title") }, ["labels", "values"]),
  timeline: arr({ type: "string" }, "Milestones drawn along a line"),
  badge: str("A small callout badge"),
  hold: num("How long it stays, ms (default from the content)"),
  style: { type: "string", enum: ["rise", "pop", "type", "slide"], description: "How the title comes in" },
});

const KEYS = arr(
  obj({ t: num("Time in ms"), v: { description: "Value: a number, or a colour / SVG path for fill, stroke, path" }, ease: { type: "string", enum: EASES.map((e) => e.id) } }, ["t", "v"]),
  "Keyframes"
);

const LAYER = obj({
  id: str("Layer id, to change an existing layer"),
  name: str("Layer name"),
  shape: { type: "string", enum: ["rect", "ellipse", "triangle", "star", "line", "arrow", "path", "text", "badge", "counter", "bars", "marker", "group"] },
  parent: str("Group layer id"),
  x: num("Centre x in the frame"),
  y: num("Centre y"),
  w: num("Width"),
  h: num("Height"),
  rot: num("Rotation, degrees"),
  scale: num("Scale, 1 = normal"),
  opacity: num("0–1"),
  fill: str("Fill colour"),
  fill2: str("Second colour: makes a gradient"),
  stroke: str("Outline colour"),
  strokeW: num("Outline width"),
  radius: num("Corner radius"),
  shadow: bool("Soft shadow"),
  glow: bool("Glow"),
  text: str("Text (text, badge)"),
  size: num("Font size"),
  weight: num("Font weight"),
  color: str("Text colour"),
  reveal: { type: "string", enum: ["none", "letters", "words", "lines"], description: "Text that types itself in" },
  d: str("SVG path data (path)"),
  from: num("Counter start"),
  to: num("Counter end"),
  prefix: str("Counter prefix"),
  suffix: str("Counter suffix"),
  decimals: num("Counter decimals"),
  values: arr({ type: "number" }, "Bar values"),
  labels: arr({ type: "string" }, "Bar labels"),
  hidden: bool("Hide it"),
  delete: bool("Remove this layer"),
  keys: obj(Object.fromEntries(ANIMATABLE.map((p) => [p.prop, KEYS])), []),
});

const PRESET_DOC = "fade | pop | slide-left | slide-right | slide-up | drop | draw | spin | pulse | out";

function preset(l: MotionLayer, kind: string, at: number, dur: number): MotionLayer {
  let x = l;
  const e: Ease = "out";
  switch (kind) {
    case "fade":
      x = setKey(setKey(x, "opacity", at, 0), "opacity", at + dur, l.opacity ?? 1, e);
      break;
    case "pop":
      x = setKey(setKey(x, "scale", at, 0.2), "scale", at + dur, l.scale ?? 1, "spring");
      x = setKey(setKey(x, "opacity", at, 0), "opacity", at + dur * 0.4, l.opacity ?? 1);
      break;
    case "slide-left":
    case "slide-right":
    case "slide-up": {
      const prop: MotionProp = kind === "slide-up" ? "y" : "x";
      const base = prop === "x" ? l.x : l.y;
      const off = kind === "slide-left" ? 220 : kind === "slide-right" ? -220 : 160;
      x = setKey(setKey(x, prop, at, base + off), prop, at + dur, base, "inOut");
      x = setKey(setKey(x, "opacity", at, 0), "opacity", at + dur * 0.6, l.opacity ?? 1);
      break;
    }
    case "drop":
      x = setKey(setKey(x, "y", at, l.y - 260), "y", at + dur, l.y, "bounce");
      break;
    case "draw":
      x = setKey(setKey(x, "draw", at, 0), "draw", at + dur, 1, "inOut");
      break;
    case "spin":
      x = setKey(setKey(x, "rot", at, l.rot ?? 0), "rot", at + dur, (l.rot ?? 0) + 360, "inOut");
      break;
    case "pulse":
      x = setKey(setKey(setKey(x, "scale", at, l.scale ?? 1), "scale", at + dur / 2, (l.scale ?? 1) * 1.15, "inOut"), "scale", at + dur, l.scale ?? 1, "inOut");
      break;
    case "out":
      x = setKey(setKey(x, "opacity", at, l.opacity ?? 1), "opacity", at + dur, 0, "in");
      break;
  }
  return x;
}

function applyLayer(l: MotionLayer, p: Record<string, unknown>): MotionLayer {
  const out: MotionLayer = { ...l };
  const rec = out as unknown as Record<string, unknown>;
  for (const k of ["name", "parent", "fill", "fill2", "stroke", "text", "color", "reveal", "d", "prefix", "suffix"]) if (typeof p[k] === "string") rec[k] = p[k];
  for (const k of ["x", "y", "w", "h", "rot", "scale", "opacity", "strokeW", "radius", "size", "weight", "from", "to", "decimals"]) {
    const v = n(p, k);
    if (v !== undefined) rec[k] = v;
  }
  for (const k of ["shadow", "glow", "hidden"]) if (typeof p[k] === "boolean") rec[k] = p[k];
  if (Array.isArray(p.values)) out.values = p.values.map(Number).filter(Number.isFinite);
  if (Array.isArray(p.labels)) out.labels = list(p.labels);
  if (p.keys && typeof p.keys === "object") {
    const tracks = { ...(out.tracks ?? {}) };
    for (const [prop, ks] of Object.entries(p.keys as Record<string, unknown>)) {
      if (!ANIMATABLE.some((x) => x.prop === prop)) continue;
      const keys = recs(ks)
        .map((k) => ({ t: Math.max(0, Number(k.t) || 0), v: (typeof k.v === "number" ? k.v : typeof k.v === "string" && prop !== "fill" && prop !== "stroke" && prop !== "path" && Number.isFinite(Number(k.v)) ? Number(k.v) : String(k.v ?? "")) as number | string, ...(typeof k.ease === "string" && EASES.some((e) => e.id === k.ease) ? { ease: k.ease as Ease } : {}) }))
        .sort((a, b) => a.t - b.t);
      if (keys.length) tracks[prop as MotionProp] = keys;
      else delete tracks[prop as MotionProp];
    }
    out.tracks = tracks;
  }
  return out;
}

function motionTools(): ConnectorTool[] {
  return [
    {
      source: "spark",
      capability: null,
      spec: {
        name: "cowork_motion_create",
        description:
          "Make a Spark Motion animation: an animated explainer built from scenes (titles, points, count-up numbers, bar charts, timelines, badges) that come in and go out one after another. Then refine it with cowork_motion_edit. With `file`, the scenes replace that animation's layers.",
        parameters: obj(
          {
            title: str("Animation name"),
            file: str("An existing Spark Motion file to rebuild instead"),
            scenes: arr(SCENE, "The scenes, in order"),
            accent: str("Accent colour (default coral)"),
            bg: str("Background colour"),
            fg: str("Text colour"),
            size: { type: "string", enum: ["16:9", "1:1", "9:16", "4:3"] },
            tags: arr({ type: "string" }, "Tags"),
          },
          ["scenes"]
        ),
      },
      summary: (a) => `Animate “${s(a, "title") || "a scene"}”`,
      run: async (a) => {
        const scenes = recs(a.scenes).slice(0, 12) as SceneSpec[];
        if (!scenes.length) return fail("Give at least one scene.");
        const [w, h] = ({ "1:1": [1080, 1080], "9:16": [720, 1280], "4:3": [1024, 768] } as Record<string, [number, number]>)[s(a, "size")] ?? [1280, 720];
        const m = buildScenes(scenes, { w, h, accent: s(a, "accent") || undefined, bg: s(a, "bg") || undefined, fg: s(a, "fg") || undefined });
        let f = quiet(a, "motion", "file");
        if (!f) f = createFile("motion", { title: s(a, "title") || "Untitled animation", data: { ...m, layers: [] }, tags: list(a.tags).slice(0, 8), folder: null });
        else openFile(f.id);
        change<MotionData>(f.id, () => m, { by: "spark", label: `Animated ${scenes.length} scene${scenes.length === 1 ? "" : "s"}`, target: `0.00 s, layer ${m.layers[0]?.id ?? ""}` });
        return ok(`Made ${f.title} (${f.id}): ${m.layers.length} layers, ${(m.duration / 1000).toFixed(1)} s. It plays on screen now.\n\n${describeMotion(m)}`);
      },
    },
    {
      source: "spark",
      capability: null,
      spec: { name: "cowork_motion_read", description: "Read a Spark Motion animation: size, length, fps and every layer with its properties and keyframes.", parameters: obj({ file: FILE }, ["file"]) },
      summary: () => "Read the animation",
      run: async (a) => {
        const f = need(a, "motion");
        if (typeof f === "string") return fail(f);
        return ok(`${f.title} (${f.id})\n${describeMotion(f.data as MotionData)}`);
      },
    },
    {
      source: "spark",
      capability: null,
      spec: {
        name: "cowork_motion_edit",
        description: `Change a Spark Motion animation: add, change or remove layers (shapes, arrows, text, badges, counters, bar charts, map markers, paths), set keyframes per property (x, y, w, h, rot, scale, opacity, fill, stroke, path, draw, value) with easing (linear, in, out, inOut, spring, bounce), apply motion presets to layers, and set the length, fps, size, background or loop. Positions are layer centres in the frame. Times are ms. Presets: ${PRESET_DOC}.`,
        parameters: obj(
          {
            file: FILE,
            layers: arr(LAYER, "Layers to add (no id) or change (with id)"),
            animate: arr(obj({ layer: str("Layer id or name"), preset: str(PRESET_DOC), at: num("Start, ms"), duration: num("ms (default 600)") }, ["layer", "preset"]), "Presets to apply"),
            duration: num("Total length, ms"),
            fps: num("Frames per second (12–60)"),
            width: num("Frame width"),
            height: num("Frame height"),
            bg: str("Background colour"),
            loop: bool("Loop playback"),
          },
          ["file"]
        ),
      },
      summary: () => "Animate layers",
      run: async (a) => {
        const f = need(a, "motion");
        if (typeof f === "string") return fail(f);
        const did: string[] = [];
        let target = "";
        const res = change<MotionData>(
          f.id,
          (m) => {
            let layers = [...m.layers];
            for (const p of recs(a.layers).slice(0, 60)) {
              const ref = s(p, "id");
              const i = ref ? layers.findIndex((l) => l.id === ref || l.name === ref) : -1;
              if (i >= 0 && p.delete === true) {
                const gone = layers[i].id;
                layers = layers.filter((l) => l.id !== gone && l.parent !== gone);
                did.push(`removed ${ref}`);
              } else if (i >= 0) {
                layers[i] = applyLayer(layers[i], p);
                target ||= layers[i].id;
                did.push(`changed ${layers[i].name}`);
              } else if (p.delete !== true) {
                const shape = (s(p, "shape") || "rect") as MotionLayer["shape"];
                const l = applyLayer(newLayer(shape, { x: m.w / 2, y: m.h / 2 }), p);
                layers.push(l);
                target ||= l.id;
                did.push(`added ${l.name}`);
              }
            }
            for (const p of recs(a.animate).slice(0, 60)) {
              const ref = s(p, "layer");
              const i = layers.findIndex((l) => l.id === ref || l.name === ref);
              if (i < 0) continue;
              layers[i] = preset(layers[i], s(p, "preset"), Math.max(0, n(p, "at") ?? 0), Math.max(60, n(p, "duration") ?? 600));
              target ||= layers[i].id;
              did.push(`${s(p, "preset")} on ${layers[i].name}`);
            }
            const end = Math.max(0, ...layers.flatMap((l) => Object.values(l.tracks ?? {}).flatMap((k) => (k ?? []).map((x) => x.t))));
            const duration = n(a, "duration") ?? Math.max(m.duration, Math.ceil((end + 400) / 500) * 500);
            return {
              ...m,
              layers,
              duration: Math.max(500, Math.min(120_000, duration)),
              fps: n(a, "fps") !== undefined ? Math.max(12, Math.min(60, Math.round(n(a, "fps")!))) : m.fps,
              w: n(a, "width") !== undefined ? Math.max(64, Math.min(3840, n(a, "width")!)) : m.w,
              h: n(a, "height") !== undefined ? Math.max(64, Math.min(3840, n(a, "height")!)) : m.h,
              bg: s(a, "bg") || m.bg,
              loop: typeof a.loop === "boolean" ? a.loop : m.loop,
            };
          },
          { by: "spark", label: did.length ? `${did.slice(0, 3).join(", ")}${did.length > 3 ? ` +${did.length - 3}` : ""}`.replace(/^./, (c) => c.toUpperCase()) : "Changed the animation", target: target ? `0.00 s, layer ${target}` : undefined }
        );
        if (!res) return ok("Nothing changed.");
        return ok(`Done: ${did.join("; ") || "settings changed"}.\n\n${describeMotion(fileOf(f.id)!.data as MotionData)}`);
      },
    },
    {
      source: "spark",
      capability: null,
      spec: {
        name: "cowork_motion_insert",
        description:
          "Put a Spark Motion animation into Spark Slides or a Spark Doc as a live Motion frame (it plays in the slideshow and in the document, no rendering), or turn it into a new deck of slides joined by Morph transitions (one slide per key moment).",
        parameters: obj(
          {
            file: str("The Spark Motion file"),
            into: str("The Slides or Doc file to put it in (id or title)"),
            as: { type: "string", enum: ["frame", "morph-deck"], description: "frame (default) or a new Morph deck" },
            slide: num("Slides: put it on this slide number (1-based) instead of a new slide"),
          },
          ["file"]
        ),
      },
      summary: (a) => (s(a, "as") === "morph-deck" ? "Make a Morph deck" : "Insert a Motion frame"),
      run: async (a) => {
        const mf = quiet(a, "motion", "file");
        if (!mf) return fail(`No Spark Motion file "${s(a, "file")}".`);
        const m = mf.data as MotionData;
        if (s(a, "as") === "morph-deck") {
          const slides = toMorphSlides(m);
          if (slides.length < 2) return fail("The animation needs keyframes first: each key moment becomes a slide.");
          const f = createFile("slides", { title: `${mf.title} (Morph)`, data: { theme: "midnight", slides: [] }, folder: null });
          change<DeckData>(f.id, (d) => ({ ...d, slides }), { by: "spark", label: `Built ${slides.length} Morph slides`, target: slides[0].id });
          return ok(`Made ${f.title} (${f.id}) with ${slides.length} slides joined by Morph transitions.`);
        }
        const ref = s(a, "into");
        const target = ref ? (findFile(ref, "slides") ?? findFile(ref, "doc")) : undefined;
        if (!target) return fail(`No Spark Slides or Doc "${ref}". Call cowork_files to find it.`);
        openFile(target.id);
        if (target.kind === "doc") {
          const id = newId();
          change<DocData>(target.id, (d) => ({ ...d, blocks: [...d.blocks, { id, type: "embed", embed: { file: mf.id } }, { id: newId(), type: "p", html: "" }] }), { by: "spark", label: `Added the ${mf.title} animation`, target: id });
          return ok(`Added a live Motion frame of ${mf.title} at the end of ${target.title}.`);
        }
        const w = 1040;
        const h = Math.min(680, Math.round((w * m.h) / m.w));
        const el = { id: newId(), kind: "embed" as const, x: (1280 - w) / 2, y: Math.max(20, (720 - h) / 2), w, h, embed: { file: mf.id } };
        const at = n(a, "slide");
        const sid = newId();
        let where = "";
        change<DeckData>(
          target.id,
          (d) => {
            if (at !== undefined && d.slides[at - 1]) {
              where = `slide ${at}`;
              return { ...d, slides: d.slides.map((x, i) => (i === at - 1 ? { ...x, elements: [...x.elements, el] } : x)) };
            }
            where = `a new slide ${d.slides.length + 1}`;
            return { ...d, slides: [...d.slides, { id: sid, transition: "fade", elements: [el] }] };
          },
          { by: "spark", label: `Added the ${mf.title} animation`, target: at !== undefined ? undefined : sid }
        );
        return ok(`Added a live Motion frame of ${mf.title} on ${where} of ${target.title}. It plays in Present.`);
      },
    },
  ];
}

/* ================= Spark SpeedMail ================= */

function mailbox(a: Record<string, unknown>): CoworkFile | string {
  const ref = s(a, "mailbox");
  if (ref) return need({ file: ref }, "mail");
  const st = useCowork.getState();
  const active = st.active ? st.files[st.active] : undefined;
  if (active?.kind === "mail") return active;
  const any = Object.values(st.files).find((f) => f.kind === "mail" && !f.trashed);
  return any ?? "There's no Spark SpeedMail mailbox yet. The user can make one with New → SpeedMail.";
}
const MAILBOX = str("The SpeedMail mailbox id or title (default: the open one)");

function draftHtml(body: string): string {
  // markdown-ish plain text → simple email HTML
  const blocks = body.replace(/\r/g, "").split(/\n{2,}/);
  return blocks
    .map((b) => {
      const lines = b.split("\n");
      if (lines.every((l) => /^\s*[-*•]\s+/.test(l))) return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*[-*•]\s+/, ""))}</li>`).join("")}</ul>`;
      if (lines.every((l) => /^\s*\d+[.)]\s+/.test(l))) return `<ol>${lines.map((l) => `<li>${inline(l.replace(/^\s*\d+[.)]\s+/, ""))}</li>`).join("")}</ol>`;
      return `<p>${lines.map(inline).join("<br>")}</p>`;
    })
    .join("");
  function inline(t: string) {
    return textToHtml(t)
      .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
      .replace(/(^|\W)\*(\S.*?)\*(?=\W|$)/g, "$1<i>$2</i>");
  }
}

function mailTools(): ConnectorTool[] {
  return [
    {
      source: "spark",
      capability: null,
      spec: {
        name: "cowork_mail_threads",
        description:
          "Look through the user's Spark SpeedMail mailbox: list threads in a box (inbox, sent, drafts, archive, starred, a label) or search them; read one whole thread to summarise it or answer from it; or archive, star, label or mark threads read. Use it to understand a thread before drafting a reply.",
        parameters: obj({
          mailbox: MAILBOX,
          box: { type: "string", enum: ["inbox", "sent", "archive", "trash", "starred", "drafts", "all"], description: "Which list (default inbox)" },
          label: str("Only threads with this label"),
          query: str("Words to search for"),
          unread: bool("Only unread"),
          thread: str("Read this whole thread (id or subject)"),
          action: { type: "string", enum: ["archive", "inbox", "star", "unstar", "read", "unread", "label", "unlabel"], description: "Do this to `thread` (or `threads`)" },
          threads: arr({ type: "string" }, "Thread ids for an action on several"),
          labelName: str("The label for label / unlabel"),
        }),
      },
      summary: (a) => (s(a, "action") ? `${s(a, "action").replace(/^./, (c) => c.toUpperCase())} mail` : s(a, "thread") ? "Read a thread" : "Look through the mail"),
      run: async (a) => {
        const f = mailbox(a);
        if (typeof f === "string") return fail(f);
        const d = f.data as MailData;
        if (d.source !== "spark" && !useMailbox.getState().remote[f.id]?.threads.length) await syncMailbox(f.id);
        const action = s(a, "action");
        if (action) {
          const ids = [...list(a.threads), ...(s(a, "thread") ? [s(a, "thread")] : [])];
          if (!ids.length) return fail("Say which thread.");
          const done: string[] = [];
          for (const ref of ids.slice(0, 50)) {
            const t = findThread(f.id, ref);
            if (!t) continue;
            const act = action === "label" || action === "unlabel" ? { label: s(a, "labelName"), on: action === "label" } : (action as "archive");
            if (typeof act === "object" && !act.label) return fail("Give labelName.");
            if (typeof act === "object" && !d.labels.includes(act.label) && d.source === "spark") change<MailData>(f.id, (x) => ({ ...x, labels: [...x.labels, act.label] }));
            const err = await threadAction(f.id, t.id, act, { by: "spark" });
            if (err) return fail(err);
            done.push(`“${t.subject}”`);
          }
          return done.length ? ok(`${action.replace(/^./, (c) => c.toUpperCase())}: ${done.join(", ")}.`) : fail("No such thread.");
        }
        if (s(a, "thread")) {
          const t = findThread(f.id, s(a, "thread"));
          if (!t) return fail(`No thread "${s(a, "thread")}". List the threads first.`);
          useCowork.setState({ cursor: { file: f.id, target: t.id, label: "Reading", at: Date.now() } });
          return ok(describeThread(t));
        }
        if (s(a, "box") === "drafts") return ok(d.drafts.length ? d.drafts.map((x) => describeDraft(x).slice(0, 800)).join("\n\n") : "No drafts.");
        const q = s(a, "query").toLowerCase();
        if (q && d.source === "gmail") await syncMailbox(f.id, { q });
        const box = s(a, "box") || "inbox";
        const words = q.split(/\s+/).filter(Boolean);
        const found = threadsOf(f.id)
          .filter((t) => (box === "all" || (box === "starred" ? t.starred : t.box === box)) && (!s(a, "label") || t.labels.includes(s(a, "label"))) && (a.unread !== true || t.unread))
          .filter((t) => !words.length || words.every((w) => `${t.subject} ${t.labels.join(" ")} ${t.messages.map((m) => `${m.from.name ?? ""} ${m.from.email} ${htmlToText(m.html).slice(0, 3000)}`).join(" ")}`.toLowerCase().includes(w)))
          .sort((x, y) => lastAt(y) - lastAt(x))
          .slice(0, 40);
        return ok(`${describeMailbox(d, threadsOf(f.id))}\n\n${found.length ? found.map((t) => describeThread(t, false)).join("\n") : "No threads match."}`);
      },
    },
    {
      source: "spark",
      capability: null,
      spec: {
        name: "cowork_mail_draft",
        description:
          "Write an email draft in Spark SpeedMail: a reply in a thread (to the last sender, or everyone with replyAll), a new message, or a change to an existing draft (polish, shorten, translate: pass the rewritten body). You can attach Spark Cowork files. Drafts are never sent by you: the user reads the draft and presses Send. Read the thread and any Docs or Sheets you draw on first. Write the body as plain text; blank lines separate paragraphs, lines starting \"- \" are bullets.",
        parameters: obj(
          {
            mailbox: MAILBOX,
            thread: str("Reply in this thread (id or subject)"),
            replyAll: bool("Reply to everyone on the thread"),
            draft: str("Change this existing draft (id)"),
            to: arr({ type: "string" }, "Recipients: emails or “Name <email>” (new messages; replies get them from the thread)"),
            cc: arr({ type: "string" }, "Cc"),
            subject: str("Subject (replies get Re: …)"),
            body: str("The message"),
            attach: arr({ type: "string" }, "Spark Cowork files to attach (ids or titles)"),
          },
          ["body"]
        ),
      },
      summary: (a) => (s(a, "draft") ? "Rewrite a draft" : s(a, "thread") ? "Draft a reply" : "Draft an email"),
      run: async (a) => {
        const f = mailbox(a);
        if (typeof f === "string") return fail(f);
        const d = f.data as MailData;
        const body = s(a, "body").slice(0, 40_000);
        if (!body.trim()) return fail("The body is empty.");
        const attachments = list(a.attach)
          .map((r) => findFile(r))
          .filter((x): x is CoworkFile => !!x && x.kind !== "mail")
          .map((x) => ({ name: x.title, file: x.id }));
        const addrs = (v: unknown) => list(v).flatMap((x) => parseAddresses(x)).filter((x) => validEmail(x.email));
        let draft: MailDraftData;
        const existing = s(a, "draft") ? d.drafts.find((x) => x.id === s(a, "draft")) : undefined;
        if (s(a, "draft") && !existing) return fail(`No draft ${s(a, "draft")}.`);
        if (existing) {
          draft = { ...existing, html: draftHtml(body) + (d.signature && !existing.html.includes(d.signature) ? `<br>${d.signature}` : ""), at: Date.now(), by: "spark" };
          if (a.to) draft.to = addrs(a.to);
          if (a.cc) draft.cc = addrs(a.cc);
          if (s(a, "subject")) draft.subject = s(a, "subject");
          if (attachments.length) draft.attachments = [...(existing.attachments ?? []), ...attachments];
        } else if (s(a, "thread")) {
          const t = findThread(f.id, s(a, "thread"));
          if (!t) return fail(`No thread "${s(a, "thread")}".`);
          const last = t.messages[t.messages.length - 1];
          const mine = (x: { email: string }) => x.email.toLowerCase() === d.me.email.toLowerCase();
          const to = last ? (mine(last.from) ? last.to : [last.from]) : [];
          const cc = a.replyAll === true && last ? [...last.to, ...(last.cc ?? [])].filter((x) => !mine(x) && !to.some((y) => y.email === x.email)) : addrs(a.cc);
          draft = newDraft({ to: a.to ? addrs(a.to) : to, cc: cc.length ? cc : undefined, subject: s(a, "subject") || (/^re:/i.test(t.subject) ? t.subject : `Re: ${t.subject}`), thread: t.id, html: draftHtml(body) + (d.signature ? `<br>${d.signature}` : ""), attachments: attachments.length ? attachments : undefined, by: "spark" });
        } else {
          draft = newDraft({ to: addrs(a.to), cc: addrs(a.cc).length ? addrs(a.cc) : undefined, subject: s(a, "subject"), html: draftHtml(body) + (d.signature ? `<br>${d.signature}` : ""), attachments: attachments.length ? attachments : undefined, by: "spark" });
        }
        openFile(f.id);
        saveDraft(f.id, draft, { by: "spark", label: existing ? "Rewrote the draft" : draft.thread ? "Drafted a reply" : "Drafted an email" });
        return ok(`Saved the draft (${draft.id}) to ${formatAddresses(draft.to) || "no one yet"}, subject “${draft.subject}”${draft.attachments?.length ? `, with ${draft.attachments.map((x) => x.name).join(", ")} attached` : ""}. It's open for the user to read; they press Send themselves. Don't say it was sent.`);
      },
    },
    {
      source: "spark",
      capability: null,
      spec: {
        name: "cowork_mail_action_items",
        description:
          "Turn the action items from an email thread into a Spark Doc checklist or a Spark Canvas Kanban board (new, or added to an existing one). You work out the items by reading the thread first with cowork_mail_threads.",
        parameters: obj(
          {
            mailbox: MAILBOX,
            thread: str("The thread they came from (id or subject)"),
            items: arr(obj({ task: str("What to do"), owner: str("Who"), due: str("When") }, ["task"]), "The action items"),
            to: { type: "string", enum: ["doc", "canvas"], description: "Where they go" },
            file: str("An existing Doc or Canvas to add them to (default: a new one)"),
          },
          ["items", "to"]
        ),
      },
      summary: (a) => (s(a, "to") === "canvas" ? "Action items to a board" : "Action items to a doc"),
      run: async (a) => {
        const items = recs(a.items).slice(0, 60).map((x) => ({ task: s(x, "task"), owner: s(x, "owner"), due: s(x, "due") })).filter((x) => x.task);
        if (!items.length) return fail("Give at least one item.");
        const mf = mailbox(a);
        const t = typeof mf !== "string" && s(a, "thread") ? findThread(mf.id, s(a, "thread")) : undefined;
        const title = t ? `Action items: ${t.subject}` : "Action items";
        const line = (x: (typeof items)[number]) => `${x.task}${x.owner ? ` (${x.owner})` : ""}${x.due ? ` · due ${x.due}` : ""}`;
        if (s(a, "to") === "canvas") {
          let f = quiet(a, "canvas", "file");
          const fresh = !f;
          if (!f) f = createFile("canvas", { title, data: { items: [], links: [], bg: "dots" }, folder: null });
          else openFile(f.id);
          const d = f.data as CanvasData;
          const b = boundsOf(d.items);
          const origin = b ? { x: b.x + b.w + 160, y: b.y } : { x: 0, y: 0 };
          const nodes: NodeSpec[] = [
            { id: "todo", label: "To do", tier: "To do" },
            { id: "doing", label: "Doing", tier: "Doing" },
            { id: "done", label: "Done", tier: "Done" },
            ...items.map((x, i): NodeSpec => ({ id: `i${i}`, label: line(x), parent: "todo", color: STICKY_COLORS[i % 5] })),
          ];
          const built = placeBeside(buildBoard("kanban", nodes, [], origin, fresh ? undefined : title), d);
          change<CanvasData>(f.id, (x) => ({ ...x, items: [...x.items, ...built.items], links: [...x.links, ...built.links] }), { by: "spark", label: `Added ${items.length} action items`, target: `items ${built.items.slice(0, 3).map((i) => i.id).join(", ")}` });
          return ok(`Put ${items.length} action items in the To do column of ${f.title} (${f.id}).`);
        }
        let f = quiet(a, "doc", "file");
        const md = `${f ? `## ${title}\n\n` : ""}${items.map((x) => `- [ ] ${line(x)}`).join("\n")}${t ? `\n\nFrom the email “${t.subject}”.` : ""}`;
        const blocks = fromMarkdown(md);
        if (!f) {
          f = createFile("doc", { title, data: { blocks: [], comments: [], suggestions: [] }, folder: null });
          change<DocData>(f.id, (x) => ({ ...x, blocks }), { by: "spark", label: `Wrote ${items.length} action items`, target: blocks[0]?.id });
        } else {
          openFile(f.id);
          change<DocData>(f.id, (x) => ({ ...x, blocks: [...x.blocks, ...blocks] }), { by: "spark", label: `Added ${items.length} action items`, target: blocks[0]?.id });
        }
        return ok(`Wrote ${items.length} action items as a checklist in ${f.title} (${f.id}).`);
      },
    },
    {
      source: "spark",
      capability: null,
      spec: {
        name: "cowork_mail_contacts",
        description: "List, search, add, update or remove contacts in a Spark SpeedMail mailbox. People the user has mailed with are listed too, so you can save them.",
        parameters: obj({
          mailbox: MAILBOX,
          query: str("Search by name, email or company"),
          save: arr(obj({ name: str("Name"), email: str("Email"), company: str("Company"), notes: str("Notes"), starred: bool("Favourite") }, ["email"]), "Contacts to add or update (matched by email)"),
          remove: arr({ type: "string" }, "Emails to remove"),
        }),
      },
      summary: (a) => (a.save || a.remove ? "Update contacts" : "Look up contacts"),
      run: async (a) => {
        const f = mailbox(a);
        if (typeof f === "string") return fail(f);
        const save = recs(a.save).filter((c) => validEmail(s(c, "email"))).slice(0, 100);
        const remove = list(a.remove).map((x) => x.toLowerCase());
        if (save.length || remove.length) {
          change<MailData>(
            f.id,
            (d) => {
              let contacts = d.contacts.filter((c) => !remove.includes(c.email.toLowerCase()));
              for (const c of save) {
                const email = s(c, "email").trim();
                const i = contacts.findIndex((x) => x.email.toLowerCase() === email.toLowerCase());
                const next: MailContact = { ...(i >= 0 ? contacts[i] : { id: newId(), name: "", email }), email };
                if (s(c, "name")) next.name = s(c, "name");
                if (s(c, "company")) next.company = s(c, "company");
                if (s(c, "notes")) next.notes = s(c, "notes");
                if (typeof c.starred === "boolean") next.starred = c.starred;
                contacts = i >= 0 ? contacts.map((x, j) => (j === i ? next : x)) : [...contacts, next];
              }
              return { ...d, contacts };
            },
            { by: "spark", label: `${save.length ? `Saved ${save.length} contact${save.length === 1 ? "" : "s"}` : ""}${save.length && remove.length ? ", " : ""}${remove.length ? `removed ${remove.length}` : ""}` }
          );
        }
        const d = (useCowork.getState().files[f.id]?.data ?? f.data) as MailData;
        const q = s(a, "query").toLowerCase();
        const saved = d.contacts.filter((c) => !q || `${c.name} ${c.email} ${c.company ?? ""}`.toLowerCase().includes(q));
        const { contactsFromThreads } = await import("@/core/cowork/mail");
        const seen = contactsFromThreads(threadsOf(f.id), d.me.email).filter((c) => !d.contacts.some((x) => x.email.toLowerCase() === c.email.toLowerCase()) && (!q || `${c.name ?? ""} ${c.email}`.toLowerCase().includes(q))).slice(0, 20);
        return ok(
          `${save.length || remove.length ? "Updated. " : ""}Saved contacts (${saved.length}):\n${saved.map((c) => `- ${c.name || "(no name)"} <${c.email}>${c.company ? ` · ${c.company}` : ""}${c.starred ? " · ★" : ""}${c.notes ? ` · ${c.notes.slice(0, 120)}` : ""}`).join("\n") || "- none"}${seen.length ? `\nFrom the mail, not saved:\n${seen.map((c) => `- ${c.name ?? ""} <${c.email}> (${c.count} message${c.count === 1 ? "" : "s"})`).join("\n")}` : ""}`
        );
      },
    },
  ];
}

/* ================= Spark Canvas ================= */

const NODE = obj(
  {
    id: str("Your short id for it, used by edges and parent"),
    label: str("Text"),
    note: str("A second line (cards)"),
    parent: str("Mind-map / tree parent id, or Kanban column id"),
    tier: str("Architecture layer (Client, API, Services, Data…) or Kanban column name"),
    kind: { type: "string", enum: ["sticky", "card", "shape"] },
    shape: { type: "string", enum: ["rect", "round", "ellipse", "diamond", "triangle", "hexagon", "cylinder", "parallelogram", "star"] },
    color: str("Colour"),
  },
  ["id", "label"]
);
const EDGE = obj({ from: str("Node id"), to: str("Node id"), label: str("Label on the arrow") }, ["from", "to"]);

/** moves a freshly built board so it sits clear to the right of what's already there */
function placeBeside(built: { items: CanvasItem[]; links: CanvasLink[] }, d: CanvasData): { items: CanvasItem[]; links: CanvasLink[] } {
  const have = boundsOf(d.items);
  const mine = boundsOf(built.items);
  if (!have || !mine) return built;
  const dx = have.x + have.w + 200 - mine.x;
  const dy = have.y - mine.y;
  return { ...built, items: built.items.map((i) => ({ ...i, x: i.x + dx, y: i.y + dy })) };
}

function canvasTools(): ConnectorTool[] {
  return [
    {
      source: "spark",
      capability: null,
      spec: {
        name: "cowork_canvas_create",
        description:
          "Lay out a board on Spark Canvas: a mind map (nodes with parent), a user flow or flowchart (diamond shapes for decisions, edges with labels), a system architecture (nodes grouped by tier, with edges), a Kanban board (column nodes, then items with parent = column id) or a brainstorm (sticky notes, optionally grouped by tier). It lays everything out with auto-routed arrows. Without `file` it makes a new canvas; with `file` it adds the board beside what's there.",
        parameters: obj(
          {
            kind: { type: "string", enum: ["mindmap", "flow", "architecture", "kanban", "brainstorm"] },
            title: str("Board title (a new canvas's name, and a frame label)"),
            file: str("An existing Spark Canvas to add it to"),
            nodes: arr(NODE, "The nodes"),
            edges: arr(EDGE, "Arrows between nodes"),
            tags: arr({ type: "string" }, "Tags"),
          },
          ["kind", "nodes"]
        ),
      },
      summary: (a) => `Draw a ${s(a, "kind") || "board"}`,
      run: async (a) => {
        const kind = (s(a, "kind") || "mindmap") as BoardKind;
        const nodes = recs(a.nodes).slice(0, 200).map((x) => ({ ...x, id: s(x, "id"), label: s(x, "label") }) as NodeSpec).filter((x) => x.id);
        if (!nodes.length) return fail("Give at least one node.");
        const edges = recs(a.edges).slice(0, 400).map((x) => ({ from: s(x, "from"), to: s(x, "to"), label: s(x, "label") || undefined }) as EdgeSpec);
        let f = quiet(a, "canvas", "file");
        const fresh = !f;
        if (!f) f = createFile("canvas", { title: s(a, "title") || "Untitled board", data: { items: [], links: [], bg: "dots" }, tags: list(a.tags).slice(0, 8), folder: null });
        else openFile(f.id);
        const d = f.data as CanvasData;
        const b = boundsOf(d.items);
        const origin = b ? { x: b.x + b.w + 200, y: b.y } : { x: 0, y: 0 };
        const built = placeBeside(buildBoard(kind, nodes, edges, origin, fresh ? undefined : s(a, "title") || undefined), d);
        change<CanvasData>(f.id, (x) => ({ ...x, items: [...x.items, ...built.items], links: [...x.links, ...built.links] }), {
          by: "spark",
          label: `Drew a ${kind === "mindmap" ? "mind map" : kind === "flow" ? "flow" : kind}`,
          target: `items ${built.items.slice(0, 4).map((i) => i.id).join(", ")}`,
        });
        return ok(`${fresh ? `Made ${f.title} (${f.id})` : `Added to ${f.title}`}: ${built.items.length} items, ${built.links.length} arrows.\n\n${describeCanvas((fileOf(f.id) ?? f).data as CanvasData)}`);
      },
    },
    {
      source: "spark",
      capability: null,
      spec: { name: "cowork_canvas_read", description: "Read a Spark Canvas board: every item (sticky notes, cards, shapes, text, frames, images, drawings) with its id, text, position and colour, and the arrows between them.", parameters: obj({ file: FILE }, ["file"]) },
      summary: () => "Read the board",
      run: async (a) => {
        const f = need(a, "canvas");
        if (typeof f === "string") return fail(f);
        return ok(`${f.title} (${f.id})\n${describeCanvas(f.data as CanvasData)}`);
      },
    },
    {
      source: "spark",
      capability: null,
      spec: {
        name: "cowork_canvas_edit",
        description:
          "Change a Spark Canvas board: add items (sticky, card, shape, text, frame) or change them by id (text, title, colour, position, size, shape), connect items with arrows (auto-routed), relabel or remove arrows, delete items, or cluster sticky notes into themed groups (you choose the groups after reading the board).",
        parameters: obj(
          {
            file: FILE,
            add: arr(
              obj({ ref: str("Your id for it, to connect it in `links`"), kind: { type: "string", enum: ["sticky", "card", "shape", "text", "frame"] }, text: str("Text"), title: str("Card / frame title"), x: num("Left"), y: num("Top"), w: num("Width"), h: num("Height"), color: str("Colour"), shape: { type: "string", enum: ["rect", "round", "ellipse", "diamond", "triangle", "hexagon", "cylinder", "parallelogram", "star"] } }),
              "Items to add (placed beside the board when x/y are left out)"
            ),
            update: arr(obj({ id: str("Item id"), text: str("Text"), title: str("Title"), x: num("Left"), y: num("Top"), w: num("Width"), h: num("Height"), color: str("Colour"), shape: str("Shape") }, ["id"]), "Items to change"),
            remove: arr({ type: "string" }, "Item or arrow ids to delete"),
            links: arr(obj({ from: str("Item id or add-ref"), to: str("Item id or add-ref"), label: str("Label"), style: { type: "string", enum: ["arrow", "line", "dashed", "both"] }, id: str("An existing arrow id to change") }), "Arrows to add or change"),
            cluster: arr(obj({ theme: str("Group name"), items: arr({ type: "string" }, "Item ids in it") }, ["theme", "items"]), "Group these items into labelled frames, side by side"),
          },
          ["file"]
        ),
      },
      summary: (a) => (a.cluster ? "Cluster the notes" : "Edit the board"),
      run: async (a) => {
        const f = need(a, "canvas");
        if (typeof f === "string") return fail(f);
        const did: string[] = [];
        let target = "";
        const res = change<CanvasData>(
          f.id,
          (d0) => {
            let d: CanvasData = { ...d0, items: [...d0.items], links: [...d0.links] };
            const refs = new Map<string, string>();
            const b = boundsOf(d.items);
            let px = b ? b.x : 0;
            const py = b ? b.y + b.h + 80 : 0;
            for (const p of recs(a.add).slice(0, 120)) {
              const kind = (s(p, "kind") || "sticky") as CanvasItem["kind"];
              const base = newItem(kind, {});
              const it: CanvasItem = { ...base, x: n(p, "x") ?? px, y: n(p, "y") ?? py, w: n(p, "w") ?? base.w, h: n(p, "h") ?? base.h };
              if (s(p, "text")) it.text = s(p, "text");
              if (s(p, "title")) it.title = s(p, "title");
              if (s(p, "color")) it.color = s(p, "color");
              if (s(p, "shape")) it.shape = s(p, "shape") as CanvasItem["shape"];
              if (n(p, "x") === undefined) px += it.w + 40;
              if (s(p, "ref")) refs.set(s(p, "ref"), it.id);
              d.items.push(it);
              target ||= it.id;
            }
            if (recs(a.add).length) did.push(`added ${Math.min(120, recs(a.add).length)}`);
            for (const p of recs(a.update).slice(0, 200)) {
              const i = d.items.findIndex((x) => x.id === s(p, "id"));
              if (i < 0) continue;
              const it = { ...d.items[i] };
              const rec = it as unknown as Record<string, unknown>;
              for (const k of ["text", "title", "color", "shape"]) if (typeof p[k] === "string") rec[k] = p[k];
              for (const k of ["x", "y", "w", "h"]) if (n(p, k) !== undefined) rec[k] = n(p, k);
              d.items[i] = it;
              target ||= it.id;
            }
            if (recs(a.update).length) did.push(`changed ${recs(a.update).length}`);
            const rid = (r: string) => refs.get(r) ?? r;
            for (const p of recs(a.links).slice(0, 200)) {
              if (s(p, "id")) {
                d.links = d.links.map((l) => (l.id === s(p, "id") ? { ...l, ...(s(p, "label") ? { label: s(p, "label") } : {}), ...(s(p, "style") ? { style: s(p, "style") as CanvasLink["style"] } : {}) } : l));
                continue;
              }
              const from = rid(s(p, "from"));
              const to = rid(s(p, "to"));
              if (!d.items.some((x) => x.id === from) || !d.items.some((x) => x.id === to) || from === to) continue;
              d.links.push({ id: newId(), from, to, ...(s(p, "label") ? { label: s(p, "label") } : {}), ...(s(p, "style") ? { style: s(p, "style") as CanvasLink["style"] } : {}) });
            }
            if (recs(a.links).length) did.push(`${recs(a.links).length} arrow${recs(a.links).length === 1 ? "" : "s"}`);
            const gone = new Set(list(a.remove));
            if (gone.size) {
              d.items = d.items.filter((x) => !gone.has(x.id));
              d.links = d.links.filter((l) => !gone.has(l.id) && !gone.has(l.from) && !gone.has(l.to));
              did.push(`removed ${gone.size}`);
            }
            const groups = recs(a.cluster)
              .map((g) => ({ theme: s(g, "theme"), items: list(g.items).map(rid) }))
              .filter((g) => g.theme && g.items.length);
            if (groups.length) {
              d = clusterLayout(d, groups);
              did.push(`clustered into ${groups.length} themes`);
              target ||= groups[0].items[0];
            }
            return d;
          },
          { by: "spark", label: did.join(", ").replace(/^./, (c) => c.toUpperCase()) || "Edited the board", target: target ? `items ${target}` : undefined }
        );
        if (!res) return ok("Nothing changed.");
        return ok(`Done: ${did.join(", ")}.\n\n${describeCanvas(fileOf(f.id)!.data as CanvasData)}`);
      },
    },
    {
      source: "spark",
      capability: null,
      spec: {
        name: "cowork_canvas_convert",
        description:
          "Turn a Spark Canvas board (or just some items of it, such as one mind map or frame) into a structured Spark Doc outline or a Spark Slides deck, following its tree of arrows and frames. For a Code build prompt from an architecture diagram, the user can choose Bridge → Code on the canvas.",
        parameters: obj({ file: FILE, to: { type: "string", enum: ["doc", "slides"] }, items: arr({ type: "string" }, "Only these item ids (and frames: what's inside them)"), title: str("Title for the new file") }, ["file", "to"]),
      },
      summary: (a) => (s(a, "to") === "slides" ? "Board to slides" : "Board to a doc"),
      run: async (a) => {
        const f = need(a, "canvas");
        if (typeof f === "string") return fail(f);
        const d = f.data as CanvasData;
        const pick = new Set(list(a.items));
        let items = d.items;
        if (pick.size) {
          const frames = d.items.filter((x) => pick.has(x.id) && x.kind === "frame");
          items = d.items.filter((x) => pick.has(x.id) || frames.some((fr) => x.x >= fr.x && x.y >= fr.y && x.x + x.w <= fr.x + fr.w && x.y + x.h <= fr.y + fr.h));
        }
        if (!items.some((x) => itemLabel(x))) return fail("There's no text on those items to turn into a file.");
        const ids = new Set(items.map((x) => x.id));
        const links = d.links.filter((l) => ids.has(l.from) && ids.has(l.to));
        if (s(a, "to") === "slides") {
          const { title, slides: specs } = boardToSlides(items, links, f.title);
          const theme = THEMES[0];
          const slides = specs.map((x) => slideFrom(x, theme.palette));
          const nf = createFile("slides", { title: s(a, "title") || title, data: { theme: theme.id, slides: [] }, folder: null });
          change<DeckData>(nf.id, (x) => ({ ...x, slides }), { by: "spark", label: `Built ${slides.length} slides from the board`, target: slides[0]?.id });
          return ok(`Made ${nf.title} (${nf.id}) with ${slides.length} slides from ${f.title}. Restyle or refine it with the cowork_slides_* tools.`);
        }
        const { title, markdown } = boardToMarkdown(items, links, f.title);
        const blocks = fromMarkdown(markdown);
        const nf = createFile("doc", { title: s(a, "title") || title, data: { blocks: [], comments: [], suggestions: [] }, folder: null });
        change<DocData>(nf.id, (x) => ({ ...x, blocks }), { by: "spark", label: "Wrote an outline from the board", target: blocks[0]?.id });
        return ok(`Made ${nf.title} (${nf.id}), a ${blocks.length}-block outline from ${f.title}. Flesh it out with the cowork_docs_* tools.`);
      },
    },
  ];
}

export function wave2Tools(): ConnectorTool[] {
  return [...motionTools(), ...mailTools(), ...canvasTools()];
}
