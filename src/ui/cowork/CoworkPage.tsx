/* Spark Cowork: the Hub, the open files as tabs (any of the six apps), and the co-creator drawer. */

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { KIND_NAME } from "@/core/cowork/types";
import { closeTab, openFile, patchMeta, showHub, startCowork, useCowork } from "@/state/cowork";
import { useStore } from "@/state/store";
import { IconPanel, IconSidebar, IconX } from "../icons";
import { cx } from "../primitives";
import { Hub } from "./Hub";
import { KindIcon } from "./kind";
import { Partner } from "./Partner";
import "./cowork.css";

const DocEditor = lazy(() => import("./docs/DocEditor"));
const SlidesEditor = lazy(() => import("./slides/SlidesEditor"));
const SheetEditor = lazy(() => import("./sheets/SheetEditor"));
const MotionEditor = lazy(() => import("./motion/MotionEditor"));
const MailApp = lazy(() => import("./mail/MailApp"));
const CanvasEditor = lazy(() => import("./canvas/CanvasEditor"));

export default function CoworkPage() {
  const ready = useCowork((s) => s.ready);
  const active = useCowork((s) => s.active);
  const kind = useCowork((s) => (s.active ? s.files[s.active]?.kind : undefined));
  const drawer = useCowork((s) => s.drawer);
  const partnerActive = useStore((s) => !!s.sessions.find((x) => x.id === s.activeId)?.partner);
  const sidebar = useStore((s) => s.sidebar);

  useEffect(startCowork, []);
  // the drawer talks to the partner's own conversation
  useEffect(() => {
    if (!partnerActive && useStore.getState().view === "cowork") useStore.getState().setView("cowork");
  }, [partnerActive]);

  return (
    // "workspace" makes room for the sidebar, like the other views
    <div className="workspace flex min-h-0 flex-1" data-sidebar={sidebar ? "open" : "closed"}>
      <div className="flex min-w-0 flex-1 flex-col">
        <TabStrip />
        <div className="relative min-h-0 flex-1">
          {!ready ? (
            <div className="grid h-full place-items-center text-[13px] text-faint">Opening your files…</div>
          ) : !active || !kind ? (
            <Hub />
          ) : (
            <Suspense fallback={<div className="grid h-full place-items-center text-[13px] text-faint">Loading {KIND_NAME[kind]}…</div>}>
              {kind === "doc" ? (
                <DocEditor key={active} id={active} />
              ) : kind === "slides" ? (
                <SlidesEditor key={active} id={active} />
              ) : kind === "motion" ? (
                <MotionEditor key={active} id={active} />
              ) : kind === "mail" ? (
                <MailApp key={active} id={active} />
              ) : kind === "canvas" ? (
                <CanvasEditor key={active} id={active} />
              ) : (
                <SheetEditor key={active} id={active} />
              )}
            </Suspense>
          )}
        </div>
      </div>
      {drawer && partnerActive && <Partner />}
    </div>
  );
}

function TabStrip() {
  const tabs = useCowork((s) => s.tabs);
  const files = useCowork((s) => s.files);
  const active = useCowork((s) => s.active);
  const drawer = useCowork((s) => s.drawer);
  const sidebar = useStore((s) => s.sidebar);
  const toggleSidebar = useStore((s) => s.toggleSidebar);
  const running = useStore((s) => !!s.running && s.sessions.find((x) => x.id === s.running)?.partner === true);
  const [renaming, setRenaming] = useState<string | null>(null);
  const strip = useRef<HTMLDivElement>(null);

  // Ctrl+W closes the file, Ctrl+Tab moves between them
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const s = useCowork.getState();
      if (e.key === "Tab" && s.tabs.length) {
        e.preventDefault();
        const all = [null, ...s.tabs];
        const i = all.indexOf(s.active);
        const next = all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length];
        if (next) openFile(next);
        else showHub();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex h-11 flex-none items-end gap-1 border-b border-line px-2">
      {!sidebar && (
        <button onClick={toggleSidebar} className="mb-1.5 grid size-8 flex-none place-items-center rounded-lg text-faint hover:bg-hover hover:text-fg" title="Show sidebar (Ctrl+B)" aria-label="Show sidebar">
          <IconSidebar size={15} />
        </button>
      )}
      <div
        ref={strip}
        className="cw-tabs flex min-w-0 flex-1 items-end gap-0.5 overflow-x-auto"
        role="tablist"
        aria-label="Open files"
        onWheel={(e) => {
          if (strip.current && Math.abs(e.deltaY) > Math.abs(e.deltaX)) strip.current.scrollLeft += e.deltaY;
        }}
      >
        <button
          role="tab"
          aria-selected={!active}
          onClick={showHub}
          className={cx("cw-tab flex h-9 flex-none items-center gap-2 rounded-t-lg px-3.5 text-[12.5px] font-medium", !active ? "cw-tab-on text-fg" : "text-faint hover:text-muted")}
        >
          <HubMark />
          Hub
        </button>
        {tabs.map((id) => {
          const f = files[id];
          if (!f) return null;
          const on = active === id;
          return (
            <div
              key={id}
              role="tab"
              aria-selected={on}
              tabIndex={0}
              onClick={() => openFile(id)}
              onAuxClick={(e) => e.button === 1 && closeTab(id)}
              onDoubleClick={() => setRenaming(id)}
              onKeyDown={(e) => e.key === "Enter" && openFile(id)}
              className={cx("cw-tab group flex h-9 max-w-[220px] min-w-[120px] flex-none cursor-pointer items-center gap-2 rounded-t-lg pl-3 pr-1.5 text-[12.5px]", on ? "cw-tab-on text-fg" : "text-faint hover:text-muted")}
              title={`${f.title} — ${KIND_NAME[f.kind]}`}
            >
              <KindIcon kind={f.kind} size={14} className="flex-none" />
              {renaming === id ? (
                <input
                  autoFocus
                  defaultValue={f.title}
                  onClick={(e) => e.stopPropagation()}
                  onBlur={(e) => (patchMeta(id, { title: e.currentTarget.value.trim() || f.title }), setRenaming(null))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") setRenaming(null);
                  }}
                  className="h-6 min-w-0 flex-1 rounded border border-line-strong bg-bg px-1 text-[12.5px] text-fg outline-none"
                />
              ) : (
                <span className="min-w-0 flex-1 truncate">{f.title}</span>
              )}
              <button
                onClick={(e) => (e.stopPropagation(), closeTab(id))}
                className={cx("grid size-5 flex-none place-items-center rounded text-dim hover:bg-hover hover:text-fg", on ? "" : "opacity-0 group-hover:opacity-100")}
                aria-label={`Close ${f.title}`}
                title="Close (middle-click)"
              >
                <IconX size={12} />
              </button>
            </div>
          );
        })}
      </div>
      <button
        onClick={() => useCowork.setState((s) => ({ drawer: !s.drawer }))}
        className={cx("relative mb-1.5 flex h-8 flex-none items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] transition-colors", drawer ? "bg-hover text-fg" : "text-muted hover:bg-hover hover:text-fg")}
        title={drawer ? "Hide the co-creator" : "Show the co-creator"}
        aria-pressed={drawer}
      >
        <IconPanel size={15} />
        Co-creator
        {running && <span className="cw-live absolute right-1 top-1 size-1.5 rounded-full bg-spark" aria-label="Working" />}
      </button>
    </div>
  );
}

function HubMark() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3" y="3" width="8" height="8" rx="2" fill="#6b9cff" fillOpacity=".85" />
      <rect x="13" y="3" width="8" height="8" rx="2" fill="#f5a524" fillOpacity=".85" />
      <rect x="3" y="13" width="8" height="8" rx="2" fill="#3fbf7f" fillOpacity=".85" />
      <rect x="13" y="13" width="8" height="8" rx="2" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}
