import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatProblem, needsDevServer, siteEntry, type Problem } from "@/core/builder/compile";
import { locate } from "@/core/builder/sourceEdit";
import { desktop } from "@/core/platform";
import { getSyncRoot } from "@/core/workspace/disk";
import { nativePath } from "@/core/workspace/native";
import { DEVICE_SIZE, useBuilder, type Device } from "@/state/builder";
import { serversOf, useProcesses } from "@/state/processes";
import { modeFor, useSandbox } from "@/state/sandbox";
import { useSessionDisk, useStore } from "@/state/store";
import { CodeEditor, useCodeDraft } from "../CodeEditor";
import { IconAlert, IconCheck, IconCode, IconCursor, IconDesktop, IconExpand, IconPhone, IconRefresh, IconTablet, IconX } from "../icons";
import { Select } from "../pickers";
import { previewStorageKey } from "../previewBuild";
import { Button, cx, IconButton, usePresence } from "../primitives";
import { Sandbox } from "../sandbox/Sandbox";
import { askSpark } from "./ask";
import { ElementPanel } from "./ElementPanel";
import type { ElementInfo, FrameCommand, FrameMessage } from "./frameScript";
import { buildTarget, PREVIEW_ALLOW, PREVIEW_SANDBOX, problemOf, uniqueProblems, type Built, type ConsoleItem } from "./sandbox";
import { StartSite } from "./StartSite";

/** keys games and interactive demos listen for; forwarded until the frame has real focus */
const FORWARD_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space", "Enter", "KeyW", "KeyA", "KeyS", "KeyD", "KeyR"]);

const isEditable = (el: Element | null) => el instanceof HTMLElement && (el.isContentEditable || el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT");

interface Frame {
  id: number;
  url: string | null;
  html: string | null;
}

const DEVICES: { id: Device; label: string; Icon: typeof IconDesktop }[] = [
  { id: "desktop", label: "Desktop", Icon: IconDesktop },
  { id: "tablet", label: "Tablet", Icon: IconTablet },
  { id: "mobile", label: "Phone", Icon: IconPhone },
];

export function Builder() {
  const sid = useStore((s) => s.activeId);
  const chosen = useSandbox((s) => s.modes[sid]);
  const mode = useStore((s) => modeFor(chosen, s.files));
  // every conversation has its own site: start clean when switching
  if (mode === "3d") return <Sandbox key={sid} sid={sid} />;
  return <SessionBuilder key={sid} sid={sid} />;
}

function SessionBuilder({ sid }: { sid: string }) {
  const files = useStore((s) => s.files);
  const outerNonce = useStore((s) => s.previewNonce);
  const running = useStore((s) => s.running === sid);
  const device = useBuilder((s) => s.device);
  const inspect = useBuilder((s) => s.inspect);
  const code = useBuilder((s) => s.code);
  const full = useBuilder((s) => s.full);
  const setBuilder = useBuilder((s) => s.set);
  const showServer = useBuilder((s) => s.showServer);
  const wanted = useBuilder((s) => s.servers[sid] ?? null);
  const procs = useProcesses((s) => s.list);
  const disk = useSessionDisk();
  const servers = useMemo(() => (desktop ? serversOf(procs) : []), [procs]);
  // a server that stopped: back to the files
  const server = wanted && servers.some((p) => p.url === wanted) ? wanted : null;
  const root = disk.connected ? nativePath(getSyncRoot()) : null;
  const storageKey = previewStorageKey(sid);

  const [nonce, setNonce] = useState(0);
  const [built, setBuilt] = useState<Built | null>(null);
  const [building, setBuilding] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  /** the last one is loading; the first one is what you see */
  const [frames, setFrames] = useState<Frame[]>([]);
  const [items, setItems] = useState<ConsoleItem[]>([]);
  const [drawer, setDrawer] = useState<"problems" | "console" | null>(null);
  const [selected, setSelected] = useState<ElementInfo | null>(null);

  const els = useRef(new Map<number, HTMLIFrameElement>());
  const framesRef = useRef(frames);
  framesRef.current = frames;
  const seq = useRef(0);
  const siteRef = useRef<Built | null>(null);
  const route = useRef<string | null>(null);
  const scroll = useRef({ x: 0, y: 0 });
  const selectedPath = useRef<number[] | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  /** the user is "in" the preview: keys typed outside the frame are forwarded */
  const armed = useRef(true);

  const live = frames[0] ?? null;
  const tell = useCallback((c: FrameCommand, id = framesRef.current[0]?.id) => {
    if (id !== undefined) els.current.get(id)?.contentWindow?.postMessage({ __sparkBuilder: true, ...c }, "*");
  }, []);

  /* ---- compile on every change ---- */
  const first = useRef(true);
  const source = server ? null : files;
  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      setBuilding(true);
      try {
        const b = await buildTarget({ key: `view:${sid}`, storageKey, files: source ?? {}, server, root });
        if (cancelled) return;
        setFailure(null);
        setBuilt(b);
        siteRef.current = b;
        if (!b) return setFrames([]);
        // a broken build keeps the last working page on screen
        if (b.problems.some((p) => p.kind === "build") && framesRef.current.length) return;
        let url = b.url;
        if (url && route.current && b.site) {
          const p = route.current.slice(1).split(/[?#]/)[0];
          if (b.site.files[p] || !/\.\w+$/.test(p)) url = new URL(route.current, url).href;
        }
        const frame: Frame = { id: ++seq.current, url, html: b.html };
        setItems([]);
        setFrames((f) => [...f.slice(0, 1), frame]);
      } catch (e) {
        if (!cancelled) setFailure((e as Error).message);
      } finally {
        if (!cancelled) setBuilding(false);
      }
    };
    const t = window.setTimeout(() => void run(), first.current ? 0 : 220);
    first.current = false;
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [source, server, root, nonce, outerNonce, sid, storageKey]);

  useEffect(() => {
    route.current = null;
    scroll.current = { x: 0, y: 0 };
  }, [server]);

  /** the new page is ready: show it where the old one was */
  const promote = useCallback(
    (id: number) => {
      const f = framesRef.current.find((x) => x.id === id);
      if (!f || framesRef.current[framesRef.current.length - 1].id !== id) return;
      const swapped = framesRef.current[0].id !== id;
      const { inspect: on } = useBuilder.getState();
      if (on) tell({ cmd: "inspect", on }, id);
      tell({ cmd: "restore", ...scroll.current, path: selectedPath.current }, id);
      // one beat for it to lay out and scroll, so the swap can't flash
      if (swapped) window.setTimeout(() => setFrames((all) => (all[all.length - 1]?.id === id ? all.slice(-1) : all)), 140);
    },
    [tell]
  );
  // a page that never finishes loading (a hanging image) still gets shown
  useEffect(() => {
    if (frames.length < 2) return;
    const id = frames[1].id;
    const t = window.setTimeout(() => promote(id), 3500);
    return () => window.clearTimeout(t);
  }, [frames, promote]);

  /* ---- messages from the page ---- */
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      let from = -1;
      for (const [id, el] of els.current) if (el.contentWindow === e.source) from = id;
      if (from < 0) return;
      const all = framesRef.current;
      const isLive = all[0]?.id === from;
      const isNewest = all[all.length - 1]?.id === from;
      const d = e.data;
      if (d?.__sparkPreviewStorage) {
        if (!isNewest) return;
        try {
          localStorage.setItem(storageKey, JSON.stringify(d.data ?? {}).slice(0, 2_000_000));
        } catch {
          /* quota: the preview keeps working in memory */
        }
      } else if (d?.__sparkConsole && d.item) {
        if (isNewest) setItems((list) => (list.length < 400 ? [...list, { ...d.item, text: String(d.item.text) } as ConsoleItem] : list));
      } else if (d?.__sparkBuilder) {
        const m = d as FrameMessage;
        if (m.type === "ready") {
          if (isLive) route.current = m.route;
          promote(from);
        } else if (m.type === "select") {
          if (!isNewest) return;
          selectedPath.current = m.el.path;
          setSelected(m.el);
        } else if (!isLive) return;
        else if (m.type === "route") route.current = m.route;
        else if (m.type === "scroll") scroll.current = { x: m.x, y: m.y };
        else if (m.type === "deselect") {
          selectedPath.current = null;
          setSelected(null);
        } else if (m.type === "inspect") setBuilder({ inspect: m.on });
        else if (m.type === "text") window.dispatchEvent(new CustomEvent("spark-builder-text", { detail: m }));
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [storageKey, promote, setBuilder]);

  useEffect(() => {
    tell({ cmd: "inspect", on: inspect });
    if (!inspect) {
      selectedPath.current = null;
      setSelected(null);
      tell({ cmd: "deselect" });
    }
  }, [inspect, live?.id, tell]);

  const focusFrame = useCallback(() => {
    const el = els.current.get(framesRef.current[0]?.id ?? -1);
    el?.focus();
    try {
      el?.contentWindow?.focus();
    } catch {
      /* cross-origin focus is allowed, but never let it throw */
    }
  }, []);

  // keyboard bridge: after clicking in this panel the first arrow / WASD / Space press reaches
  // the page immediately, then the frame takes real focus
  useEffect(() => {
    const onPointer = (e: globalThis.PointerEvent) => {
      armed.current = !!wrap.current?.contains(e.target as Node);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      const b = useBuilder.getState();
      if (e.key === "Escape" && e.type === "keydown" && !isEditable(document.activeElement)) {
        if (b.inspect) b.set({ inspect: false });
        else if (b.full) b.set({ full: false });
        return;
      }
      if (b.inspect || !armed.current || !FORWARD_KEYS.has(e.code) || e.ctrlKey || e.metaKey || e.altKey) return;
      const active = document.activeElement;
      if (isEditable(active) || (active instanceof HTMLButtonElement && (e.code === "Enter" || e.code === "Space"))) return;
      const win = els.current.get(framesRef.current[0]?.id ?? -1)?.contentWindow;
      if (!win) return;
      e.preventDefault();
      e.stopPropagation();
      win.postMessage({ __sparkKey: true, type: e.type, key: e.key, code: e.code, keyCode: e.keyCode, repeat: e.repeat, shiftKey: e.shiftKey, location: e.location }, "*");
      if (e.type === "keydown") focusFrame();
    };
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKey, true);
    };
  }, [focusFrame]);

  const onFrameLoad = (id: number) => {
    promote(id);
    // hot reloads must not steal focus from the composer or the inspector
    if (framesRef.current.length > 1 || useBuilder.getState().inspect || isEditable(document.activeElement)) return;
    armed.current = true;
    focusFrame();
  };

  const problems = useMemo(
    () => uniqueProblems([...(built?.problems ?? []), ...items.map((i) => problemOf(i, siteRef.current?.site ?? null)).filter((p): p is Problem => !!p)]),
    [built, items]
  );
  const framework = useMemo(() => (server ? null : needsDevServer(files)), [files, server]);
  const broken = built?.problems.some((p) => p.kind === "build");

  if (!server && (framework || !siteEntry(files))) return <StartSite framework={framework} servers={servers} onServer={(url) => showServer(sid, url)} />;

  return (
    <div ref={wrap} className="flex h-full min-w-0 flex-col" onPointerDown={() => (armed.current = true)}>
      <div className="flex h-11 flex-none items-center gap-1 border-b border-line px-2">
        <div className="flex flex-none" role="group" aria-label="Screen size">
          {DEVICES.map(({ id, label, Icon }) => (
            <IconButton key={id} active={device === id} aria-pressed={device === id} aria-label={label} title={id === "desktop" ? "Desktop: fills the panel" : `${label}: ${DEVICE_SIZE[id].width} px wide`} onClick={() => setBuilder({ device: id })}>
              <Icon size={16} />
            </IconButton>
          ))}
        </div>
        <span className="mx-1 h-4 w-px flex-none bg-line-strong" />
        <button
          onClick={() => setBuilder({ inspect: !inspect })}
          aria-pressed={inspect}
          className={cx("flex h-8 flex-none items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] transition-colors", inspect ? "bg-[#2563eb] text-white" : "text-muted hover:bg-hover hover:text-fg")}
          title="Click an element in the page to edit it"
        >
          <IconCursor size={15} /> Edit
        </button>
        <IconButton active={code} aria-pressed={code} onClick={() => setBuilder({ code: !code })} aria-label="Code" title="Show the code beside the page">
          <IconCode size={16} />
        </IconButton>
        <div className="min-w-0 flex-1" />
        {servers.length > 0 && (
          <div className="min-w-0 max-w-[190px]">
            <Select
              size="sm"
              ariaLabel="What to show"
              width={240}
              value={server ?? "files"}
              onChange={(v) => showServer(sid, v === "files" ? null : v)}
              options={[{ value: "files", label: "Project files" }, ...servers.map((p) => ({ value: p.url!, label: p.url!.replace(/^https?:\/\//, ""), hint: p.name }))]}
              className="h-7"
            />
          </div>
        )}
        <Status building={building} failure={failure} problems={problems.length} ms={built?.ms ?? 0} open={drawer !== null} onClick={() => setDrawer(drawer ? null : problems.length ? "problems" : "console")} />
        <IconButton onClick={() => setNonce((n) => n + 1)} aria-label="Reload" title="Reload the page">
          <IconRefresh size={15} />
        </IconButton>
        <IconButton active={full} aria-pressed={full} onClick={() => setBuilder({ full: !full })} aria-label="Fill the window" title={full ? "Back to the conversation" : "Fill the window"}>
          <IconExpand size={15} />
        </IconButton>
      </div>

      <Split on={code} side={<CodePane selected={selected} />}>
        <Stage device={device}>
          {frames.map((f, i) => (
            <iframe
              key={f.id}
              ref={(el) => {
                if (el) els.current.set(f.id, el);
                else els.current.delete(f.id);
              }}
              title="Website preview"
              sandbox={PREVIEW_SANDBOX}
              allow={PREVIEW_ALLOW}
              {...(f.url ? { src: f.url } : { srcDoc: f.html ?? "" })}
              tabIndex={i === 0 ? 0 : -1}
              onLoad={() => onFrameLoad(f.id)}
              onPointerEnter={() => !inspect && !isEditable(document.activeElement) && focusFrame()}
              className={cx("absolute inset-0 size-full bg-white outline-none", i > 0 && "pointer-events-none -z-10")}
            />
          ))}
        </Stage>
        {(failure || (broken && !frames.length)) && (
          <div className="absolute inset-0 z-10 grid place-items-center bg-bg/85 p-6">
            <div className="w-full max-w-md">
              <h3 className="text-[14px] font-medium">{failure ? "The sandbox couldn't start" : "The site doesn't compile yet"}</h3>
              {failure ? <p className="mt-2 text-[12.5px] text-muted">{failure}</p> : <ProblemList problems={problems.slice(0, 4)} />}
              {!failure && <FixButton problems={problems} disabled={running} className="mt-3" />}
            </div>
          </div>
        )}
        <ElementPanel selected={inspect ? selected : null} tell={tell} reload={() => setNonce((n) => n + 1)} onClose={() => (setSelected(null), (selectedPath.current = null), tell({ cmd: "deselect" }))} />
        {inspect && !selected && (
          <div className="fade-in pointer-events-none absolute bottom-4 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#2563eb] px-3.5 py-1.5 text-[12px] text-white shadow-lg">
            Click anything to edit it. Double-click text to type.
          </div>
        )}
      </Split>

      <Console tab={drawer} setTab={setDrawer} items={items} problems={problems} running={running} onReset={() => (localStorage.removeItem(storageKey), setNonce((n) => n + 1))} />
    </div>
  );
}

function Status({ building, failure, problems, ms, open, onClick }: { building: boolean; failure: string | null; problems: number; ms: number; open: boolean; onClick: () => void }) {
  const bad = problems > 0 || !!failure;
  return (
    <button
      onClick={onClick}
      aria-expanded={open}
      className={cx("flex h-8 flex-none items-center gap-1.5 rounded-lg px-2 text-[12px] tabular-nums transition-colors hover:bg-hover", open && "bg-hover", bad ? "text-bad-fg" : "text-muted")}
      title={bad ? "Show the problems" : `Compiled in ${ms} ms. Show the console`}
    >
      {bad ? <IconAlert size={14} /> : building ? <span className="size-1.5 rounded-full bg-spark pulse-dot" /> : <IconCheck size={14} />}
      {bad ? (problems === 1 ? "1 problem" : `${problems} problems`) : building ? "Building" : "Ready"}
    </button>
  );
}

/** the page, at the chosen screen size, scaled down to fit */
function Stage({ device, children }: { device: Device; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const dev = device === "desktop" ? null : DEVICE_SIZE[device];
  const scale = dev && size.w ? Math.min(1, (size.w - 32) / dev.width, (size.h - 32) / dev.height) : 1;
  return (
    <div ref={box} className="absolute inset-0 overflow-hidden bg-bg">
      <div
        className={cx("isolate overflow-hidden bg-white", dev ? "absolute left-1/2 top-1/2 rounded-[28px] shadow-[0_0_0_1px_var(--color-line-strong),0_24px_60px_-24px_rgba(0,0,0,0.6)] transition-transform duration-300 [transition-timing-function:var(--ease-out)]" : "relative size-full")}
        style={dev ? { width: dev.width, height: dev.height, transform: `translate(-50%, -50%) scale(${scale})` } : undefined}
      >
        {children}
      </div>
    </div>
  );
}

/** page | code: side by side when there's room, else stacked */
function Split({ on, side, children }: { on: boolean; side: React.ReactNode; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWide(el.clientWidth > 820));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={box} className={cx("flex min-h-0 flex-1", wide ? "flex-row" : "flex-col")}>
      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">{children}</div>
      {on && <div className={cx("drawer flex min-h-0 min-w-0 flex-none flex-col border-line bg-surface", wide ? "w-[44%] border-l" : "h-[44%] border-t")}>{side}</div>}
    </div>
  );
}

function CodePane({ selected }: { selected: ElementInfo | null }) {
  const files = useStore((s) => s.files);
  const [path, setPath] = useState<string | null>(null);
  const [line, setLine] = useState<number | null>(null);
  const paths = useMemo(() => Object.keys(files).filter((p) => /\.(html?|css|m?[jt]sx?|json|md|svg|txt)$/i.test(p)).sort(), [files]);
  const filesRef = useRef(files);
  filesRef.current = files;
  // follow the element that was clicked
  useEffect(() => {
    const at = selected?.src ? locate(selected.src, (p) => filesRef.current[p]?.content) : null;
    if (!at) return;
    setPath(at.path);
    setLine(at.line);
  }, [selected?.src]);
  const current = path && files[path] ? path : (siteEntry(files) ?? paths[0]);
  if (!current) return null;
  return (
    <>
      <div className="flex h-10 flex-none items-center border-b border-line px-2">
        <Select size="sm" ariaLabel="File" width={320} value={current} onChange={(p) => (setPath(p), setLine(null))} options={paths.map((p) => ({ value: p, label: p }))} className="h-7" />
      </div>
      <FileEditor key={current} path={current} line={line} />
    </>
  );
}

function FileEditor({ path, line }: { path: string; line: number | null }) {
  const saved = useStore((s) => s.files[path]?.content ?? "");
  const [text, setText] = useCodeDraft(saved, (v) => useStore.getState().setFileContent(path, v));
  return <CodeEditor value={text} onChange={setText} line={line} />;
}

/* ---------------- problems + console ---------------- */

function FixButton({ problems, disabled, className }: { problems: Problem[]; disabled: boolean; className?: string }) {
  return (
    <Button
      size="sm"
      variant="primary"
      disabled={disabled}
      className={className}
      onClick={() => askSpark(`The website has these problems. Find the cause and fix them:\n\n${problems.slice(0, 12).map((p) => `- ${formatProblem(p)}`).join("\n")}`)}
    >
      {disabled ? "Spark is working…" : "Fix with Spark"}
    </Button>
  );
}

function ProblemList({ problems }: { problems: Problem[] }) {
  const open = (p: Problem) => p.file && useStore.getState().files[p.file] && useStore.getState().setOpenFile(p.file);
  return (
    <ul className="mt-1">
      {problems.map((p, i) => (
        <li key={i} className="border-b border-line py-2 last:border-0">
          <div className="whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-bad-fg">{p.text}</div>
          {p.code && <code className="mt-1 block truncate font-mono text-[11.5px] text-muted">{p.code}</code>}
          {p.file && (
            <button onClick={() => open(p)} className="mt-1 font-mono text-[11.5px] text-faint hover:text-fg hover:underline">
              {p.file}
              {p.line ? `:${p.line}` : ""}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

const LEVEL: Record<ConsoleItem["level"], string> = { error: "text-bad-fg", warn: "text-warn", info: "text-muted", log: "text-muted", debug: "text-faint" };

function Console({
  tab,
  setTab,
  items,
  problems,
  running,
  onReset,
}: {
  tab: "problems" | "console" | null;
  setTab: (t: "problems" | "console" | null) => void;
  items: ConsoleItem[];
  problems: Problem[];
  running: boolean;
  onReset: () => void;
}) {
  const { mounted, state } = usePresence(!!tab, 200);
  const last = useRef<"problems" | "console">("problems");
  if (tab) last.current = tab;
  if (!mounted) return null;
  const shown = tab ?? last.current;
  return (
    <section data-state={state} data-from="bottom" className="drawer flex h-[38%] max-h-[320px] min-h-[150px] flex-none flex-col border-t border-line-strong bg-panel" aria-label="Problems and console">
      <div className="flex h-10 flex-none items-center gap-1 border-b border-line px-2">
        {(["problems", "console"] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} aria-pressed={shown === t} className={cx("h-7 rounded-md px-2.5 text-[12.5px]", shown === t ? "bg-hover text-fg" : "text-faint hover:text-muted")}>
            {t === "problems" ? `Problems${problems.length ? ` (${problems.length})` : ""}` : `Console${items.length ? ` (${items.length})` : ""}`}
          </button>
        ))}
        <div className="flex-1" />
        {problems.length > 0 && <FixButton problems={problems} disabled={running} />}
        {shown === "console" && (
          <Button size="sm" variant="ghost" onClick={onReset} title="Forget what the site saved in localStorage, and reload">
            Clear site data
          </Button>
        )}
        <IconButton onClick={() => setTab(null)} aria-label="Close" className="size-7">
          <IconX size={14} />
        </IconButton>
      </div>
      <div className="min-h-0 flex-1 select-text overflow-y-auto overflow-x-hidden px-3.5 pb-2">
        {shown === "problems" ? (
          problems.length ? (
            <ProblemList problems={problems} />
          ) : (
            <p className="py-4 text-[12.5px] text-faint">No problems. The site compiles and runs without errors.</p>
          )
        ) : items.length ? (
          <div className="py-1.5 font-mono text-[11.5px] leading-[1.65]">
            {items.map((i, n) => (
              <div key={n} className={cx("whitespace-pre-wrap break-words", LEVEL[i.level])}>
                {i.text}
              </div>
            ))}
          </div>
        ) : (
          <p className="py-4 text-[12.5px] text-faint">Nothing logged yet.</p>
        )}
      </div>
    </section>
  );
}
