import { isModFiles } from "@/core/mods/mod";
import { ModStudio } from "./mods/ModStudio";
import JSZip from "jszip";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Markdown } from "./chat/Markdown";
import type { Artifact } from "@/core/types";
import { listDir, type Files } from "@/core/workspace/vfs";
import { desktop } from "@/core/platform";
import { useBuilder } from "@/state/builder";
import { modeFor, useSandbox, type SandboxMode } from "@/state/sandbox";
import { useMarket } from "@/state/market";
import { useStore, type PanelTab } from "@/state/store";
import { IconChevron, IconDownload, IconFile, IconFolder, IconSidebar, IconX, IconUpload } from "./icons";
import { BrowserPanel } from "./BrowserPanel";
import { ChangesPanel } from "./ChangesPanel";
import { Builder } from "./builder/Builder";
import { PREVIEW_ALLOW, PREVIEW_SANDBOX } from "./builder/sandbox";
import { CodeEditor } from "./CodeEditor";
import { cx, IconButton, Segmented, usePresence } from "./primitives";
import { Select } from "./pickers";

/* ---------------- resizable split: chat | panel ----------------
   Panel width is a fraction of the workspace (sidebar excluded):
   default 1/2, clamped to [1/4, 2/3], persisted per browser. While
   dragging, body.is-resizing disables pointer events on iframes so the
   preview can't swallow the drag. */

const MIN_FRAC = 0.25;
const MAX_FRAC = 2 / 3;
const FRAC_KEY = "spark.v2.panelFrac";
const clampFrac = (f: number) => Math.min(MAX_FRAC, Math.max(MIN_FRAC, f));

function loadFrac(): number {
  try {
    const v = Number(localStorage.getItem(FRAC_KEY));
    return Number.isFinite(v) && v > 0 ? clampFrac(v) : 0.5;
  } catch {
    return 0.5;
  }
}

function saveFrac(f: number) {
  try {
    localStorage.setItem(FRAC_KEY, String(Math.round(f * 1000) / 1000));
  } catch {
    /* per-browser convenience only */
  }
}

export function SplitWorkspace({ children }: { children: ReactNode }) {
  const panel = useStore((s) => s.panel);
  const sidebar = useStore((s) => s.sidebar);
  const toggleSidebar = useStore((s) => s.toggleSidebar);
  const ref = useRef<HTMLDivElement>(null);
  const [frac, setFrac] = useState(loadFrac);
  const [dragging, setDragging] = useState(false);
  // the panel stays mounted while it slides away
  const { mounted, state } = usePresence(!!panel, 380);
  const lastTab = useRef<PanelTab>("files");
  if (panel) lastTab.current = panel;
  const [shown, setShown] = useState(!!panel);
  // first render off-screen, force a layout pass, then slide in (works even when rAF is throttled)
  useLayoutEffect(() => {
    if (!panel) return setShown(false);
    ref.current?.querySelector(".side-panel")?.getBoundingClientRect();
    setShown(true);
  }, [panel]);
  const open = state === "open" && shown;

  const update = (f: number) => setFrac(clampFrac(f));
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    document.body.classList.add("is-resizing");
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    update((r.right - e.clientX) / r.width);
  };
  const onUp = () => {
    if (!dragging) return;
    setDragging(false);
    document.body.classList.remove("is-resizing");
    setFrac((f) => {
      saveFrac(f);
      return f;
    });
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.08 : 0.02;
    if (e.key === "ArrowLeft") update(frac + step);
    else if (e.key === "ArrowRight") update(frac - step);
    else if (e.key === "Home") update(MAX_FRAC);
    else if (e.key === "End") update(MIN_FRAC);
    else return;
    e.preventDefault();
    saveFrac(clampFrac(frac));
  };

  useEffect(() => () => document.body.classList.remove("is-resizing"), []);

  return (
    <div
      ref={ref}
      className="workspace relative flex min-h-0 min-w-0 flex-1"
      data-sidebar={sidebar ? "open" : "closed"}
      data-panel={panel ? "open" : "closed"}
      style={{ "--panel": `${frac * 100}%` } as CSSProperties}
    >
      {!sidebar && (
        <button
          onClick={toggleSidebar}
          className="fade-in absolute left-2.5 top-2 z-10 hidden size-8 place-items-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-fg md:grid"
          title="Show sidebar (Ctrl+B)"
          aria-label="Show sidebar"
        >
          <IconSidebar size={16} />
        </button>
      )}
      <div className="main-col main-view flex min-w-0 flex-1 flex-col">{children}</div>
      {mounted && (
        <SidePanel tab={panel ?? lastTab.current} open={open}>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize panel"
            aria-valuemin={25}
            aria-valuemax={67}
            aria-valuenow={Math.round(frac * 100)}
            tabIndex={0}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onDoubleClick={() => (update(0.5), saveFrac(0.5))}
            onKeyDown={onKey}
            style={{ touchAction: "none" }}
            className="group absolute inset-y-0 left-0 z-20 hidden w-px cursor-col-resize outline-none lg:block"
            title="Drag to resize · double-click to reset"
          >
            {/* wide invisible hit area */}
            <span className="absolute inset-y-0 -left-2 -right-2" />
            {/* hover / drag highlight line */}
            <span
              className={cx(
                "pointer-events-none absolute inset-y-0 -left-px w-[3px] rounded-full transition-colors",
                dragging ? "bg-fg/40" : "bg-transparent group-hover:bg-tint/20 group-focus-visible:bg-tint/30"
              )}
            />
          </div>
        </SidePanel>
      )}
    </div>
  );
}

function SidePanel({ tab, open, children }: { tab: PanelTab; open: boolean; children: ReactNode }) {
  const openPanel = useStore((s) => s.openPanel);
  const artifacts = useStore((s) => s.artifacts);
  const full = useBuilder((s) => s.full) && tab === "preview";
  // a Spark Mod has no page to build: the Builder shows the mod instead
  const isMod = useStore((s) => isModFiles(s.files));
  return (
    <section data-open={open} data-full={full} data-flip className="side-panel flex min-w-0 flex-col overflow-hidden bg-surface">
      {children}
      <div className="flex h-12 flex-none items-center gap-2 border-b border-line px-3">
        <Segmented<PanelTab>
          size="sm"
          value={tab}
          onChange={openPanel}
          options={[
            { value: "files", label: "Files" },
            { value: "changes", label: "Changes" },
            { value: "preview", label: "Builder" },
            ...(desktop ? [{ value: "browser" as const, label: "Browser" }] : []),
            ...(artifacts.length ? [{ value: "artifact" as const, label: "Artifacts" }] : []),
          ]}
        />
        <div className="flex-1" />
        {tab === "preview" && desktop && <DimensionSwitch />}
        <IconButton onClick={() => openPanel(null)} aria-label="Close panel">
          <IconX size={15} />
        </IconButton>
      </div>
      {/* keyed by tab: switching Files ↔ Preview ↔ Artifacts crossfades the content */}
      <div key={tab} className="tab-in min-h-0 flex-1">
        {tab === "files" && <FilesView />}
        {tab === "preview" && (isMod ? <ModStudio /> : <Builder />)}
        {tab === "changes" && <ChangesPanel />}
        {tab === "browser" && <BrowserPanel />}
        {tab === "artifact" && <ArtifactView />}
      </div>
    </section>
  );
}

/** web pages or a 3D scene */
function DimensionSwitch() {
  const sid = useStore((s) => s.activeId);
  const chosen = useSandbox((s) => s.modes[sid]);
  const mode = useStore((s) => modeFor(chosen, s.files));
  const setMode = useSandbox((s) => s.setMode);
  return (
    <Segmented<SandboxMode>
      size="sm"
      value={mode}
      onChange={(m) => setMode(sid, m)}
      options={[
        { value: "2d", label: "2D", title: "Web pages and 2D games" },
        { value: "3d", label: "3D", title: "A 3D scene with physics" },
      ]}
    />
  );
}

/* ---------------- files ---------------- */

function FilesView() {
  const files = useStore((s) => s.files);
  const openFile = useStore((s) => s.openFile);
  const setOpenFile = useStore((s) => s.setOpenFile);
  const setFileContent = useStore((s) => s.setFileContent);
  const count = Object.keys(files).length;
  const sid = useStore((s) => s.activeId);
  const publish = useMarket((s) => s.publish);
  const [draft, setDraft] = useState<string | null>(null);

  useEffect(() => setDraft(null), [openFile]);

  const download = async () => {
    const zip = new JSZip();
    for (const [p, f] of Object.entries(files)) zip.file(p, f.content);
    const blob = await zip.generateAsync({ type: "blob" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "workspace.zip";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  if (!count) {
    return (
      <div className="grid h-full place-items-center p-8 text-center">
        <div>
          <IconFolder size={22} className="mx-auto mb-3 text-dim" />
          <div className="text-[13px] text-muted">Workspace is empty</div>
          <div className="mt-1 text-[12px] text-faint">Open a local folder, or ask the agent to create files.</div>
        </div>
      </div>
    );
  }
  const file = openFile ? files[openFile] : undefined;
  return (
    <div className="flex h-full">
      <div className="w-[38%] min-w-[150px] flex-none overflow-y-auto border-r border-line py-2">
        <div className="flex items-center justify-between px-3 pb-2 text-[11px] uppercase tracking-wider text-dim">
          <span>{count} files</span>
          <button onClick={() => publish({ type: "project", sid })} className="ml-auto mr-3 flex items-center gap-1 normal-case tracking-normal text-faint hover:text-muted" title="Publish to the Marketplace">
            <IconUpload size={12} /> publish
          </button>
          <button onClick={() => void download()} className="flex items-center gap-1 normal-case tracking-normal text-faint hover:text-muted" title="Download workspace as ZIP">
            <IconDownload size={12} /> zip
          </button>
        </div>
        <Tree files={files} dir="" depth={0} active={openFile} onOpen={setOpenFile} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        {file && openFile ? (
          <>
            <div className="flex h-9 flex-none items-center gap-2 border-b border-line px-3 text-[12px]">
              <span className="truncate font-mono text-muted">{openFile}</span>
              <span className="ml-auto text-dim">{file.content.split("\n").length} lines</span>
              {draft != null && draft !== file.content && (
                <button onClick={() => setFileContent(openFile, draft)} className="rounded-md bg-fg px-2 py-0.5 text-[11px] font-medium text-bg">
                  Save
                </button>
              )}
            </div>
            <CodeEditor value={draft ?? file.content} onChange={setDraft} />
          </>
        ) : (
          <div className="grid flex-1 place-items-center text-[12px] text-faint">Select a file</div>
        )}
      </div>
    </div>
  );
}

function Tree({ files, dir, depth, active, onOpen }: { files: Files; dir: string; depth: number; active: string | null; onOpen: (p: string) => void }) {
  const entries = useMemo(() => listDir(files, dir), [files, dir]);
  return (
    <ul>
      {entries.map((e) => (e.kind === "dir" ? <DirNode key={e.path} {...{ files, path: e.path, name: e.name, depth, active, onOpen }} /> : (
        <li key={e.path}>
          <button
            onClick={() => onOpen(e.path)}
            style={{ paddingLeft: 12 + depth * 12 }}
            className={cx("flex h-7 w-full items-center gap-1.5 pr-2 text-left text-[12.5px]", active === e.path ? "bg-hover text-fg" : "text-muted hover:text-fg hover:bg-hover/50")}
          >
            <IconFile size={13} className="flex-none text-dim" />
            <span className="truncate">{e.name}</span>
          </button>
        </li>
      )))}
    </ul>
  );
}

function DirNode({ files, path, name, depth, active, onOpen }: { files: Files; path: string; name: string; depth: number; active: string | null; onOpen: (p: string) => void }) {
  const [open, setOpen] = useState(depth < 1 || !!active?.startsWith(`${path}/`));
  return (
    <li>
      <button onClick={() => setOpen((o) => !o)} style={{ paddingLeft: 8 + depth * 12 }} className="flex h-7 w-full items-center gap-1 pr-2 text-left text-[12.5px] text-muted hover:text-fg">
        <IconChevron size={12} className={cx("flex-none text-dim transition-transform", open && "rotate-90")} />
        <IconFolder size={13} className="flex-none text-faint" />
        <span className="truncate">{name}</span>
      </button>
      {open && <Tree files={files} dir={path} depth={depth + 1} active={active} onOpen={onOpen} />}
    </li>
  );
}

/* ---------------- artifacts ---------------- */

function ArtifactView() {
  const artifacts = useStore((s) => s.artifacts);
  const activeId = useStore((s) => s.activeArtifact);
  const openArtifact = useStore((s) => s.openArtifact);
  const a = artifacts.find((x) => x.id === activeId) ?? artifacts[0];
  const [view, setView] = useState<"preview" | "source">("preview");
  if (!a) return <div className="grid h-full place-items-center text-[12.5px] text-faint">No artifacts yet.</div>;
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-9 flex-none items-center gap-2 border-b border-line px-3">
        <div className="min-w-0 max-w-[60%]">
          <Select
            size="sm"
            ariaLabel="Artifact"
            width={300}
            value={a.id}
            onChange={(id) => openArtifact(id)}
            options={artifacts.map((x) => ({ value: x.id, label: x.title, hint: x.kind }))}
            className="h-7"
          />
        </div>
        <div className="flex-1" />
        <Segmented size="sm" value={view} onChange={setView} options={[{ value: "preview", label: "Preview" }, { value: "source", label: "Source" }]} />
        <button
          onClick={() => downloadArtifact(a)}
          className="grid size-7 place-items-center rounded-md text-faint hover:text-fg hover:bg-hover"
          title="Download"
          aria-label="Download artifact"
        >
          <IconDownload size={13} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {view === "source" || a.kind === "code" ? (
          <pre className="p-4 font-mono text-[12px] leading-relaxed text-code whitespace-pre-wrap">{a.content}</pre>
        ) : a.kind === "markdown" ? (
          <div className="p-6">
            <Markdown text={a.content} />
          </div>
        ) : (
          <iframe
            title={a.title}
            sandbox={PREVIEW_SANDBOX}
            allow={PREVIEW_ALLOW}
            srcDoc={a.kind === "svg" ? `<!doctype html><body style="margin:0;display:grid;place-items:center;min-height:100vh;background:#fff">${a.content}</body>` : a.content}
            className="h-full w-full bg-white"
          />
        )}
      </div>
    </div>
  );
}

function downloadArtifact(a: Artifact) {
  const ext = { html: "html", svg: "svg", markdown: "md", code: a.language ?? "txt" }[a.kind];
  const blob = new Blob([a.content], { type: "text/plain" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${a.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40) || "artifact"}.${ext}`;
  link.click();
  URL.revokeObjectURL(link.href);
}
