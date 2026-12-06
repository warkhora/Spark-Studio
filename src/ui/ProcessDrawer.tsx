import { useEffect, useMemo, useRef, useState } from "react";
import { desktop } from "@/core/platform";
import type { ProcInfo } from "@/core/connectors/bridge";
import { getSyncRoot } from "@/core/workspace/disk";
import { nativePath } from "@/core/workspace/native";
import { useBuilder } from "@/state/builder";
import { useProcesses } from "@/state/processes";
import { useSessionDisk, useStore } from "@/state/store";
import { IconDesktop, IconLink, IconPlay, IconStop, IconTerminal, IconTrash, IconX } from "./icons";
import { Button, cx, IconButton, inputCls, usePresence } from "./primitives";

const STATUS: Record<ProcInfo["status"], { label: string; dot: string }> = {
  running: { label: "Running", dot: "bg-ok" },
  exited: { label: "Finished", dot: "bg-dim" },
  stopped: { label: "Stopped", dot: "bg-dim" },
  failed: { label: "Failed", dot: "bg-bad" },
};

/** HUD button: how many processes are running */
export function ProcessButton() {
  const online = useStore((s) => s.bridge.state === "online");
  const running = useProcesses((s) => s.list.filter((p) => p.status === "running").length);
  const open = useProcesses((s) => s.open);
  const setOpen = useProcesses((s) => s.setOpen);
  if (!online) return null;
  return (
    <button
      onClick={() => setOpen(!open)}
      aria-expanded={open}
      className={cx("flex items-center gap-1.5 hover:text-fg", open ? "text-fg" : running ? "text-muted" : "")}
      title="Dev servers and other running processes"
    >
      <IconTerminal size={12.5} />
      {running ? `${running} running` : "Processes"}
      {running > 0 && <span className="size-1.5 rounded-full bg-ok" />}
    </button>
  );
}

/** commands this project offers: its package.json scripts, long-running ones first */
function useSuggestions(): string[] {
  const files = useStore((s) => s.files);
  return useMemo(() => {
    try {
      const pkg = JSON.parse(files["package.json"]?.content ?? "{}") as { scripts?: Record<string, string> };
      const pm = files["pnpm-lock.yaml"] ? "pnpm" : files["yarn.lock"] ? "yarn" : "npm";
      const rank = (n: string) => ["dev", "start", "serve", "preview", "watch", "build", "test"].findIndex((x) => n === x || n.startsWith(`${x}:`));
      const names = Object.keys(pkg.scripts ?? {}).sort((a, b) => (rank(a) + 1 || 99) - (rank(b) + 1 || 99));
      if (!names.length) return files["package.json"] ? [`${pm} install`] : [];
      return [...names.slice(0, 5).map((n) => `${pm} run ${n}`), `${pm} install`];
    } catch {
      return [];
    }
  }, [files]);
}

export function ProcessDrawer() {
  const open = useProcesses((s) => s.open);
  const online = useStore((s) => s.bridge.state === "online");
  const anyRunning = useProcesses((s) => s.list.some((p) => p.status === "running"));
  const refresh = useProcesses((s) => s.refresh);
  const { mounted, state } = usePresence(open && online, 220);

  // quick while you're looking, slow otherwise (the agent may have started one)
  useEffect(() => {
    if (!online) return;
    void refresh();
    const t = window.setInterval(() => !document.hidden && void refresh(), open ? 900 : anyRunning ? 4000 : 10_000);
    return () => window.clearInterval(t);
  }, [online, open, anyRunning, refresh]);

  return mounted ? <Drawer state={state} /> : null;
}

function Drawer({ state }: { state: "open" | "closing" }) {
  const list = useProcesses((s) => s.list);
  const selected = useProcesses((s) => s.selected);
  const select = useProcesses((s) => s.select);
  const setOpen = useProcesses((s) => s.setOpen);
  const start = useProcesses((s) => s.start);
  const stop = useProcesses((s) => s.stop);
  const remove = useProcesses((s) => s.remove);
  const disk = useSessionDisk();
  const bridgeCwd = useStore((s) => s.bridge.cwd ?? null);
  const suggestions = useSuggestions();
  const [command, setCommand] = useState("");
  const current = list.find((p) => p.id === selected);
  const cwd = (disk.connected && nativePath(getSyncRoot())) || null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setOpen]);

  const run = (c: string) => {
    if (!c.trim()) return;
    setCommand("");
    void start(c.trim(), cwd);
  };

  return (
    <section
      data-state={state}
      data-from="bottom"
      aria-label="Running processes"
      className="drawer fixed inset-x-0 bottom-8 z-30 flex h-[min(340px,55vh)] flex-col border-t border-line-strong bg-panel shadow-[0_-24px_60px_-30px_rgba(0,0,0,0.7)]"
    >
      <header className="flex h-10 flex-none items-center gap-3 border-b border-line pl-4 pr-2">
        <h2 className="text-[13px] font-medium">Running processes</h2>
        <span className="min-w-0 truncate text-[11.5px] text-faint">in {cwd ?? bridgeCwd ?? "your home folder"}</span>
        <div className="flex-1" />
        <IconButton onClick={() => setOpen(false)} aria-label="Close">
          <IconX size={15} />
        </IconButton>
      </header>
      <div className="flex min-h-0 flex-1">
        <div className="flex w-[300px] flex-none flex-col border-r border-line">
          <form
            className="flex flex-none gap-1.5 p-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              run(command);
            }}
          >
            <input value={command} onChange={(e) => setCommand(e.target.value)} placeholder="npm run dev" aria-label="Command to start" spellCheck={false} className={cx(inputCls, "h-8 font-mono text-[12px]")} />
            <Button type="submit" size="sm" variant="primary" className="h-8" disabled={!command.trim()}>
              Start
            </Button>
          </form>
          {suggestions.length > 0 && (
            <div className="flex flex-none flex-wrap gap-1 px-2.5 pb-2.5">
              {suggestions.map((c) => (
                <button key={c} onClick={() => run(c)} className="flex items-center gap-1 rounded-md bg-hover px-2 py-1 font-mono text-[11px] text-muted hover:text-fg" title={`Start ${c}`}>
                  <IconPlay size={9} />
                  {c}
                </button>
              ))}
            </div>
          )}
          <ul className="min-h-0 flex-1 overflow-y-auto border-t border-line py-1">
            {!list.length && <li className="px-4 py-5 text-[12px] leading-relaxed text-faint">Nothing is running. Start a dev server here, or ask Spark to.</li>}
            {list.map((p) => (
              <li key={p.id}>
                <button onClick={() => select(p.id)} aria-pressed={p.id === selected} className={cx("flex w-full items-center gap-2.5 px-3.5 py-2 text-left", p.id === selected ? "bg-hover" : "hover:bg-hover/50")}>
                  <span className={cx("size-1.5 flex-none rounded-full", STATUS[p.status].dot)} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px]">{p.name}</span>
                    <span className="block truncate text-[11px] text-faint">{p.status === "running" && p.url ? p.url.replace(/^https?:\/\//, "") : STATUS[p.status].label}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          {current ? (
            <>
              <div className="flex h-10 flex-none items-center gap-2 border-b border-line px-3 text-[12px]">
                <span className="min-w-0 truncate font-mono text-muted" title={`${current.command}\n${current.cwd}`}>
                  {current.command}
                </span>
                <div className="flex-1" />
                {current.status === "running" && current.url && (
                  <>
                    {desktop && (
                      <Button size="sm" variant="ghost" onClick={() => (useBuilder.getState().showServer(useStore.getState().activeId, current.url!), useStore.getState().openPreview(), setOpen(false))}>
                        <IconDesktop size={13} /> Show in builder
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => (desktop ? void desktop.openExternal(current.url!) : window.open(current.url!, "_blank", "noopener"))}>
                      <IconLink size={13} /> Open in browser
                    </Button>
                  </>
                )}
                {current.status === "running" ? (
                  <Button size="sm" onClick={() => void stop(current.id)}>
                    <IconStop size={12} /> Stop
                  </Button>
                ) : (
                  <>
                    <Button size="sm" onClick={() => void start(current.command, current.cwd)}>
                      <IconPlay size={10} /> Start again
                    </Button>
                    <IconButton onClick={() => void remove(current.id)} aria-label="Remove from the list" title="Remove from the list" className="size-7">
                      <IconTrash size={13} />
                    </IconButton>
                  </>
                )}
              </div>
              <Logs key={current.id} />
            </>
          ) : (
            <div className="grid flex-1 place-items-center text-[12px] text-faint">Output appears here.</div>
          )}
        </div>
      </div>
    </section>
  );
}

function Logs() {
  const logs = useProcesses((s) => s.logs);
  const box = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useEffect(() => {
    if (pinned.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [logs]);
  return (
    <div
      ref={box}
      tabIndex={0}
      onScroll={(e) => {
        const el = e.currentTarget;
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }}
      className="min-h-0 flex-1 select-text overflow-y-auto overflow-x-hidden bg-bg px-4 py-2.5 font-mono text-[11.5px] leading-[1.6] outline-none"
    >
      {!logs.length && <span className="text-faint">No output yet.</span>}
      {logs.map((l) => (
        <div key={l.n} className={cx("whitespace-pre-wrap break-words", l.e ? "text-bad-fg" : "text-muted")}>
          {l.t}
        </div>
      ))}
    </div>
  );
}
