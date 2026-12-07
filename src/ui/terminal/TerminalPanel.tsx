import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { useProcesses } from "@/state/processes";
import { useTerminal } from "@/state/terminal";
import { useStore } from "@/state/store";
import { IconTerminal, IconX } from "../icons";
import { Select } from "../pickers";
import { cx, IconButton, usePresence } from "../primitives";
import { ProcessesView } from "./ProcessesView";
import { TerminalView } from "./TerminalView";

const HEIGHT = "spark.terminal.height";

/** HUD button */
export function TerminalButton() {
  const online = useStore((s) => s.bridge.state === "online");
  const processes = useProcesses((s) => s.list.filter((p) => p.status === "running").length);
  const commands = useTerminal((s) => s.runs.filter((r) => r.status === "running").length);
  const open = useProcesses((s) => s.open);
  const setOpen = useProcesses((s) => s.setOpen);
  const running = processes + commands;
  if (!online) return null;
  return (
    <button onClick={() => setOpen(!open)} aria-expanded={open} className={cx("flex items-center gap-1.5 hover:text-fg", open ? "text-fg" : running ? "text-muted" : "")} title="Terminal (Ctrl+`)">
      <IconTerminal size={12.5} />
      Terminal{running > 0 && `, ${running} running`}
      {running > 0 && <span className="size-1.5 rounded-full bg-ok" />}
    </button>
  );
}

export function TerminalPanel() {
  const open = useProcesses((s) => s.open);
  const setOpen = useProcesses((s) => s.setOpen);
  const online = useStore((s) => s.bridge.state === "online");
  const anyRunning = useProcesses((s) => s.list.some((p) => p.status === "running"));
  const refresh = useProcesses((s) => s.refresh);
  const tab = useTerminal((s) => s.tab);
  const { mounted, state } = usePresence(open && online, 220);

  // quick while you're looking, slow otherwise (the agent may have started one)
  const looking = open && tab === "processes";
  useEffect(() => {
    if (!online) return;
    void refresh();
    const t = window.setInterval(() => !document.hidden && void refresh(), looking ? 900 : anyRunning ? 4000 : 10_000);
    return () => window.clearInterval(t);
  }, [online, looking, anyRunning, refresh]);

  useEffect(() => {
    if (!online) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || (e.key !== "`" && e.code !== "Backquote")) return;
      e.preventDefault();
      setOpen(!useProcesses.getState().open);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [online, setOpen]);

  return mounted ? <Panel state={state} /> : null;
}

function Panel({ state }: { state: "open" | "closing" }) {
  const setOpen = useProcesses((s) => s.setOpen);
  const processes = useProcesses((s) => s.list.filter((p) => p.status === "running").length);
  const sidebar = useStore((s) => s.sidebar);
  const { tab, setTab, shells, shell, setShell, load } = useTerminal();
  const [height, setHeight] = useState(() => Number(localStorage.getItem(HEIGHT)) || 320);
  const drag = useRef<{ y: number; h: number } | null>(null);
  useEffect(() => void load(), [load]);

  const move = (e: RPointerEvent) => {
    if (drag.current) setHeight(Math.round(Math.min(window.innerHeight * 0.75, Math.max(160, drag.current.h + drag.current.y - e.clientY))));
  };
  const drop = () => {
    if (drag.current) localStorage.setItem(HEIGHT, String(height));
    drag.current = null;
  };

  return (
    <section data-state={state} data-from="bottom" data-sidebar={sidebar ? "open" : "closed"} aria-label="Terminal" style={{ height: `min(${height}px, 75vh)` }} className="drawer terminal-panel relative z-30 flex flex-none flex-col border-t border-line-strong bg-panel">
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize the terminal"
        className="absolute inset-x-0 -top-1 z-10 h-2 cursor-row-resize"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { y: e.clientY, h: e.currentTarget.parentElement!.offsetHeight };
        }}
        onPointerMove={move}
        onPointerUp={drop}
        onPointerCancel={drop}
      />
      <header className="flex h-9 flex-none items-center gap-1 border-b border-line pl-2.5 pr-1.5 text-[12.5px]" role="tablist">
        {(
          [
            ["terminal", "Terminal"],
            ["processes", processes ? `Processes (${processes})` : "Processes"],
          ] as const
        ).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={cx("h-7 rounded-md px-2", tab === id ? "bg-hover text-fg" : "text-faint hover:text-fg")}>
            {label}
          </button>
        ))}
        <div className="flex-1" />
        {tab === "terminal" && (shells?.shells.length ?? 0) > 1 && (
          <div className="w-[150px]">
            <Select size="sm" ariaLabel="Shell" className="h-7" value={shells!.shells.some((s) => s.id === shell) ? shell! : shells!.shells[0].id} onChange={setShell} options={shells!.shells.map((s) => ({ value: s.id, label: s.name }))} />
          </div>
        )}
        <IconButton onClick={() => setOpen(false)} aria-label="Close the terminal" title="Close (Ctrl+`)" className="size-7">
          <IconX size={14} />
        </IconButton>
      </header>
      {tab === "terminal" ? <TerminalView /> : <ProcessesView />}
    </section>
  );
}
