/* ============================================================
   The Spark Overlay: a Liquid Glass squircle that opens over any app (CommandOrControl+E).

   Layers, back to front:
     1. the desktop behind the glass (a picture the main process takes), bent by an
        feTurbulence → feDisplacementMap → blur filter, under a tint that is 35% see-through
        at the top and 5% at the bottom;
     2. what the agent is doing (a five-line rolling feed) and its answer (up to twenty lines),
        in a view that fades out at its top edge and again just above the prompt;
     3. the prompt bar: who answers (the model with the terminal, or a SparkBuddy), model,
        effort, Ghosthand, Screenshot, DeskShare.
   It opens as a water droplet that spreads into the squircle, then a beam in the theme's
   colors runs once around its edge from the top-left corner. New chat does both again.
   ============================================================ */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { Markdown } from "@/ui/chat/Markdown";
import { SAFE_COLOR, type Palette } from "@/ui/palette";
import { IconCheck, IconDesktop, IconExpand, IconGhosthand, IconImage, IconPlus, IconSend, IconStop, IconX } from "@/ui/icons";
import { droplet, rise, vanish } from "./droplet";
import { OvSelect } from "./OvSelect";
import type { OverlayBridge, OverlayImage, OverlayLine, OverlayState } from "./protocol";

const api = (window as unknown as { sparkOverlay?: OverlayBridge }).sparkOverlay;

/** must match electron/overlay.cjs: the transparent margin around the glass */
const MARGIN = 26;
const RADIUS = 38;
const LINE_H = 26;
const EFFORT_LABEL: Record<string, string> = { auto: "Auto effort", none: "No thinking", minimal: "Minimal", low: "Low effort", medium: "Medium effort", high: "High effort", xhigh: "Extra High effort", max: "Max effort" };

const uid = () => Math.random().toString(36).slice(2, 12);
const time = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function readImage(file: File): Promise<OverlayImage | null> {
  if (!file.type.startsWith("image/") || file.size > 12_000_000) return Promise.resolve(null);
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve({ id: uid(), name: file.name || `Image ${time()}.png`, dataUrl: String(r.result), size: file.size });
    r.onerror = () => resolve(null);
    r.readAsDataURL(file);
  });
}

/* ---------------- the feed: five lines, older ones float off the top ---------------- */

function Feed({ lines, max }: { lines: OverlayLine[]; max: number }) {
  const shown = Math.min(lines.length, max);
  return (
    <div className="feed" data-more={lines.length > max ? "" : undefined} style={{ height: shown * LINE_H }}>
      <div className="feed-list" style={{ transform: `translateY(${-(lines.length - shown) * LINE_H}px)` }}>
        {lines.map((l) => (
          <div key={l.id} className="line" data-state={l.state}>
            <span className="dot">{l.state === "running" ? <span className="spin" /> : l.state === "failed" ? <IconX size={13} className="bad" /> : <IconCheck size={13} className="ok" />}</span>
            <span>{l.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** the app theme's colors for the dropdowns; only plain computed colors get through */
function paletteVars(p: Palette | null | undefined): Record<string, string> {
  if (!p) return {};
  const out: Record<string, string> = {};
  const put = (k: string, v: string) => {
    if (typeof v === "string" && v.length <= 80 && SAFE_COLOR.test(v)) out[k] = v;
  };
  put("--th-panel", p.panel);
  put("--th-fg", p.fg);
  put("--th-faint", p.faint);
  put("--th-line", p.line);
  put("--th-hover", p.hover);
  return out;
}

/* ---------------- the outline sweep ---------------- */

function Sweep({ colors }: { colors: string[] }) {
  const stops = colors.length > 1 ? colors : [colors[0] ?? "#a78bfa", colors[0] ?? "#a78bfa"];
  const ref = useRef<SVGSVGElement>(null);
  // one beam of fixed length, a quarter of the glass's long side, measured along the border;
  // it follows the glass if its height changes while the beam runs
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const box = ref.current?.parentElement;
    if (!box) return;
    const measure = () => setSize({ w: box.offsetWidth, h: box.offsetHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    return () => ro.disconnect();
  }, []);
  let len = 12;
  if (size) {
    const r = Math.min(RADIUS, size.w / 2, size.h / 2);
    const perimeter = 2 * (size.w + size.h) - 4 * (2 - SQUIRCLE_ARC) * r;
    if (perimeter > 0) len = Math.min(40, (100 * 0.25 * Math.max(size.w, size.h)) / perimeter);
  }
  const d = size ? squirclePath(size.w, size.h) : "";
  const start = size ? { x: 1, y: Math.min(RADIUS, size.w / 2, size.h / 2) } : { x: 0, y: 0 };
  return (
    <svg ref={ref} className="sweep" aria-hidden="true">
      <defs>
        <linearGradient id="beam" x1="0" y1="0" x2="1" y2="1">
          {stops.map((c, i) => (
            <stop key={i} offset={`${(i / (stops.length - 1)) * 100}%`} stopColor={c} />
          ))}
        </linearGradient>
        <filter id="beam-glow" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="3" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        {/* the start (and end) point: the beam grows out of it and dissolves into it, tip first */}
        <radialGradient id="beam-origin-fade">
          <stop offset="0" stopColor="#000" />
          <stop offset="0.35" stopColor="#000" />
          <stop offset="1" stopColor="#fff" />
        </radialGradient>
        <mask id="beam-mask" maskUnits="userSpaceOnUse" x="-20" y="-20" width={(size?.w ?? 0) + 40} height={(size?.h ?? 0) + 40}>
          <rect x="-20" y="-20" width={(size?.w ?? 0) + 40} height={(size?.h ?? 0) + 40} fill="#fff" />
          <circle cx={start.x} cy={start.y} r="30" fill="url(#beam-origin-fade)" />
        </mask>
      </defs>
      {size && (
        <g filter="url(#beam-glow)" mask="url(#beam-mask)">
          {/* constant speed, once round from the top-left; layered dashes of falling length taper
              the head and the tail, and nothing is drawn past the start point, so at the end the
              beam dissolves into it from the tip backward */}
          {Array.from({ length: BEAM_LAYERS }, (_, i) => {
            const li = len * (1 - i / BEAM_LAYERS);
            return (
              <path
                key={i}
                className="beam"
                d={d}
                pathLength={100}
                stroke="url(#beam)"
                strokeDasharray={`${li.toFixed(3)} 400`}
                style={{ ["--from" as string]: ((len + li) / 2).toFixed(3), ["--to" as string]: (-(100 + (len - li) / 2)).toFixed(3) }}
              />
            );
          })}
        </g>
      )}
    </svg>
  );
}

const BEAM_LAYERS = 8;
/** a CSS squircle corner (superellipse, exponent 4) as one cubic: control points at 0.91 r */
const SQUIRCLE_K = 0.91;
/** that corner's length over r (a quarter circle's is π/2) */
const SQUIRCLE_ARC = 1.754;

/** the glass's outline, squircle corners like the glass itself, starting at the top-left */
function squirclePath(w: number, h: number): string {
  const i = 1; // half the stroke, inside the edge
  const r = Math.max(0, Math.min(RADIUS, w / 2, h / 2) - i);
  const k = r * SQUIRCLE_K;
  const L = i;
  const T = i;
  const R = w - i;
  const B = h - i;
  return [
    `M ${L} ${T + r}`,
    `C ${L} ${T + r - k} ${L + r - k} ${T} ${L + r} ${T}`,
    `H ${R - r}`,
    `C ${R - r + k} ${T} ${R} ${T + r - k} ${R} ${T + r}`,
    `V ${B - r}`,
    `C ${R} ${B - r + k} ${R - r + k} ${B} ${R - r} ${B}`,
    `H ${L + r}`,
    `C ${L + r - k} ${B} ${L} ${B - r + k} ${L} ${B - r}`,
    "Z",
  ].join(" ");
}

/* ---------------- the overlay ---------------- */

export function Overlay() {
  const [s, setS] = useState<OverlayState | null>(null);
  const [text, setText] = useState("");
  const [images, setImages] = useState<OverlayImage[]>([]);
  const [bd, setBd] = useState<{ dataUrl: string; width: number; height: number } | null>(null);
  const [bdReady, setBdReady] = useState(false);
  const [share, setShare] = useState<{ thumb: string; at: number } | null>(null);
  const [sweep, setSweep] = useState(0);
  const [shooting, setShooting] = useState(false);
  const [height, setHeight] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const glass = useRef<HTMLDivElement>(null);
  const closing = useRef(false);
  const inner = useRef<HTMLDivElement>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const answer = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const asked = useRef(0);
  const shrink = useRef(0);
  /** an open dropdown's list hangs below the glass: the window grows to hold it */
  const need = useCallback((h: number) => {
    if (!api) return;
    window.clearTimeout(shrink.current);
    api.size(h ? Math.max(asked.current, h) : asked.current);
  }, []);
  const epoch = useRef<number | null>(null);
  const mode = s?.theme.mode ?? (localStorage.getItem("spark.v2.mode") === "light" ? "light" : "dark");

  /** droplet, then the content, then the beam around the edge */
  const play = useCallback(() => {
    closing.current = false;
    if (glass.current) {
      // whatever is left of the exit animation goes, or it would hold the glass at nothing
      glass.current.getAnimations().forEach((a) => !(a instanceof CSSTransition) && a.cancel());
      droplet(glass.current, RADIUS, MARGIN - 4);
    }
    // visible from the droplet's first frame; the window itself is at zero opacity until then
    delete root.current?.dataset.gone;
    if (inner.current) rise(inner.current);
    window.setTimeout(() => setSweep((k) => k + 1), 300);
    window.setTimeout(() => ta.current?.focus(), 30);
    requestAnimationFrame(() => requestAnimationFrame(() => api?.reveal()));
  }, []);

  /** nothing is drawn while the window is hidden, so the next open starts from a clean frame */
  const gone = useCallback(() => {
    if (root.current) root.current.dataset.gone = "";
  }, []);

  /** Esc or the shortcut: the glass shrinks back into a drop and dissolves, then the window hides */
  const close = useCallback(() => {
    if (!api || closing.current) return;
    closing.current = true;
    const a = glass.current ? vanish(glass.current, RADIUS) : null;
    const done = () => {
      if (!closing.current) return; // opened again meanwhile
      gone();
      requestAnimationFrame(() => api.hide());
    };
    if (a) a.finished.then(done, done);
    else done();
  }, [gone]);

  useEffect(() => {
    if (!api) return;
    const offs = [
      api.onState(setS),
      api.onOpen(play),
      api.onClose(close),
      api.onClosed(() => {
        closing.current = false;
        gone();
      }),
      api.onBackdrop((b) => {
        setBdReady(false);
        setBd(b);
      }),
      api.onShare(setShare),
    ];
    return () => offs.forEach((off) => off());
  }, [play, close, gone]);

  // New chat (here or a new target): the droplet again, a clean prompt
  useEffect(() => {
    if (!s) return;
    if (epoch.current !== null && epoch.current !== s.conv.epoch) {
      setImages([]);
      play();
    }
    epoch.current = s.conv.epoch;
  }, [s, play]);

  useEffect(() => {
    if (!s?.share) setShare(null);
  }, [s?.share]);

  /* the window grows downward with the content: at once when it grows, after the glass has shrunk when it shrinks */
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el || !api) return;
    const ro = new ResizeObserver(() => {
      const h = Math.ceil(el.offsetHeight);
      setHeight(h);
      const want = h + MARGIN * 2 + 10;
      window.clearTimeout(shrink.current);
      if (want > asked.current) {
        asked.current = want;
        api.size(want);
      } else if (want < asked.current) {
        shrink.current = window.setTimeout(() => {
          asked.current = want;
          api.size(want);
        }, 520);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // the answer follows its newest line unless you've scrolled up to read
  useLayoutEffect(() => {
    const a = answer.current;
    if (a && stick.current) a.scrollTop = a.scrollHeight;
  }, [s?.conv.text]);

  const busy = !!s?.conv.busy;
  const conv = s?.conv;
  const hasView = !!conv && (busy || !!conv.text || conv.lines.length > 0 || !!conv.error || !!conv.ask);
  const buddy = s && s.target !== "model" ? s.buddies.find((b) => b.id === s.target) : undefined;

  const send = () => {
    if (!api) return;
    if (busy) return api.cmd({ type: "stop" });
    if (!text.trim() && !images.length) return;
    api.cmd({ type: "send", text, images });
    setText("");
    setImages([]);
    stick.current = true;
    if (ta.current) ta.current.style.height = "";
  };

  const screenshot = async () => {
    if (!api || shooting) return;
    setShooting(true);
    try {
      const shot = await api.screenshot();
      setImages((list) => [...list, { id: uid(), name: `Screenshot ${time()}.jpg`, dataUrl: shot.dataUrl, size: Math.round(shot.dataUrl.length * 0.75) }].slice(-6));
    } catch {
      /* the system refused: nothing to attach */
    } finally {
      setShooting(false);
      ta.current?.focus();
    }
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "n") {
      e.preventDefault();
      api?.cmd({ type: "new" });
    }
  };

  const onPaste = async (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    const read = (await Promise.all(files.map(readImage))).filter((x): x is OverlayImage => !!x);
    setImages((list) => [...list, ...read].slice(-6));
  };

  const grow = (el: HTMLTextAreaElement) => {
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  };

  const modelValue = s ? `${s.provider}\u0001${s.model}` : "";

  return (
    // starts hidden in the app (the first open removes it); visible when tried outside it
    <div ref={root} className="ov" data-gone={api ? "" : undefined} data-mode={mode} style={{ ["--accent" as string]: s?.theme.beam[0] ?? "#a78bfa", ...paletteVars(s?.theme.palette) }}>
      <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
        <filter id="liquid" x="-5%" y="-5%" width="110%" height="110%" colorInterpolationFilters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency="0.0065 0.0095" numOctaves="2" seed="11" result="noise" />
          <feGaussianBlur in="noise" stdDeviation="2.5" result="soft" />
          <feDisplacementMap in="SourceGraphic" in2="soft" scale="42" xChannelSelector="R" yChannelSelector="G" result="bent" />
          <feGaussianBlur in="bent" stdDeviation="15" result="blur" />
          <feColorMatrix in="blur" type="saturate" values="1.45" />
        </filter>
      </svg>

      <div ref={glass} className="glass" style={height === null ? undefined : { height }}>
        <div className="bd">
          {bd && (
            <img
              src={bd.dataUrl}
              alt=""
              data-ready={bdReady ? "" : undefined}
              onLoad={() => setBdReady(true)}
              // the picture is of the window's area on screen; the glass starts one margin in
              style={{ left: -MARGIN - 24, top: -MARGIN - 24, width: bd.width + 48, height: bd.height + 48, padding: 24 }}
            />
          )}
        </div>
        <div className="tint" />

        <div ref={inner} className="inner">
          {hasView && conv && (
            <div className="view">
              {conv.prompt && <div className="you">{buddy ? `To ${buddy.name}: ` : ""}{conv.prompt}</div>}
              {conv.lines.length > 0 && <Feed lines={conv.lines} max={conv.text ? 2 : 5} />}
              {conv.text && (
                <div
                  ref={answer}
                  className="answer"
                  onScroll={(e) => {
                    const a = e.currentTarget;
                    stick.current = a.scrollHeight - a.scrollTop - a.clientHeight < 24;
                  }}
                >
                  <Markdown text={conv.text} streaming={busy} />
                </div>
              )}
              {conv.error && <div className="error">{conv.error}</div>}
              {conv.ask && (
                <div className="ask">
                  <b>{conv.ask.title}</b>
                  {conv.ask.detail && <p>{conv.ask.detail}</p>}
                  <button className="yes" onClick={() => api?.cmd({ type: "decide", id: conv.ask!.id, decision: "once" })}>
                    Allow
                  </button>
                  <button onClick={() => api?.cmd({ type: "decide", id: conv.ask!.id, decision: "deny" })}>Deny</button>
                </div>
              )}
            </div>
          )}

          <div className="bar">
            {images.length > 0 && (
              <div className="chips">
                {images.map((im) => (
                  <div key={im.id} className="chip" title={im.name}>
                    <img src={im.dataUrl} alt={im.name} />
                    <button onClick={() => setImages((l) => l.filter((x) => x.id !== im.id))} aria-label={`Remove ${im.name}`}>
                      <IconX size={10} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <textarea
              ref={ta}
              className="prompt"
              rows={1}
              value={text}
              placeholder={buddy ? `Ask ${buddy.name}…` : s?.share ? "Ask about what's on your screen…" : "Ask Spark, or tell it what to do…"}
              onChange={(e) => {
                setText(e.target.value);
                grow(e.target);
              }}
              onKeyDown={onKey}
              onPaste={(e) => void onPaste(e)}
              aria-label="Prompt"
              autoFocus
            />
            <div className="controls">
              <OvSelect onNeed={need} className="target" value={s?.target ?? "model"} onChange={(e) => api?.cmd({ type: "target", target: e.target.value })} disabled={busy} title="Who answers">
                <option value="model">AI model + terminal</option>
                {s && s.buddies.length > 0 && (
                  <optgroup label="SparkBuddies">
                    {s.buddies.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </OvSelect>
              {!buddy && s && (
                <OvSelect
                  onNeed={need}
                  value={modelValue}
                  disabled={busy}
                  title="Model"
                  onChange={(e) => {
                    const [provider, model] = e.target.value.split("\u0001");
                    api?.cmd({ type: "model", provider, model });
                  }}
                >
                  {s.providers.map((p) => (
                    <optgroup key={p.id} label={p.label}>
                      {p.models.map((m) => (
                        <option key={m.id} value={`${p.id}\u0001${m.id}`}>
                          {m.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </OvSelect>
              )}
              {!buddy && s?.efforts && (
                <OvSelect onNeed={need} className="effort" value={s.efforts.includes(s.effort) ? s.effort : "auto"} disabled={busy} title="Reasoning effort" onChange={(e) => api?.cmd({ type: "effort", effort: e.target.value })}>
                  {s.efforts.map((x) => (
                    <option key={x} value={x}>
                      {EFFORT_LABEL[x] ?? x}
                    </option>
                  ))}
                </OvSelect>
              )}
              <button
                className="ctl ghost"
                data-on={s?.ghost.armed ? "" : undefined}
                disabled={!s?.ghost.supported}
                onClick={() => api?.cmd({ type: "ghost" })}
                title={!s?.ghost.supported ? s?.ghost.why || "Ghosthand isn't available" : s.ghost.armed ? "Ghosthand is on: Spark can use your apps. Click to turn it off" : "Ghosthand: let Spark use your apps"}
                aria-pressed={!!s?.ghost.armed}
              >
                <IconGhosthand size={15} />
              </button>
              <button className="ctl" onClick={() => void screenshot()} disabled={shooting} title="Attach a screenshot of what's behind the overlay" aria-label="Screenshot">
                <IconImage size={15} />
              </button>
              <button
                className="ctl share"
                data-on={s?.share ? "" : undefined}
                onClick={() => api?.cmd({ type: "share", on: !s?.share })}
                title={s?.share ? "DeskShare is on: Spark sees your screen live (it can't click or type). Click to stop" : "DeskShare: let Spark see your screen live, without control"}
                aria-pressed={!!s?.share}
              >
                {s?.share ? <span className="live" /> : <IconDesktop size={15} />}
                {s?.share && share ? <img className="thumb" src={share.thumb} alt="What Spark sees" /> : <span>{s?.share ? "Sharing" : "DeskShare"}</span>}
              </button>
              <span className="grow" />
              <button className="ctl" onClick={() => api?.cmd({ type: "new" })} disabled={busy} title="New chat (Ctrl+N)" aria-label="New chat">
                <IconPlus size={15} />
              </button>
              <button className="ctl" onClick={() => api?.cmd({ type: "open" })} title="Open in Spark Studio" aria-label="Open in Spark Studio">
                <IconExpand size={14} />
              </button>
              <button className="send" data-stop={busy ? "" : undefined} onClick={send} disabled={!busy && !text.trim() && !images.length} aria-label={busy ? "Stop" : "Send"} title={busy ? "Stop" : "Send (Enter)"}>
                {busy ? <IconStop size={14} /> : <IconSend size={15} />}
              </button>
            </div>
            {s?.passthrough ? (
              <div className="hint">
                <b>Ghosthand is working.</b> Clicks pass through the overlay · press Esc twice to stop
              </div>
            ) : !s ? (
              <div className="hint">Connecting to Spark Studio…</div>
            ) : null}
          </div>
        </div>

        <div className="rim" />
        {/* hide the overlay, with the same exit as Esc and the shortcut */}
        <button className="ov-x" onClick={close} title="Close (Esc)" aria-label="Close the overlay">
          <IconX size={12} />
        </button>
        {sweep > 0 && <Sweep key={sweep} colors={s?.theme.beam ?? ["#a78bfa"]} />}
      </div>
    </div>
  );
}
