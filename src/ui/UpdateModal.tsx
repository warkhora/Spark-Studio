/* "There's a new version": what's new, and one button that installs it and starts the app again. */

import { useCallback } from "react";
import { desktop } from "@/core/platform";
import { useStore } from "@/state/store";
import { openUpdate, useUpdate } from "@/state/update";
import { Markdown } from "./chat/Markdown";
import { Button, Modal } from "./primitives";

export function UpdateModal() {
  const u = useUpdate((s) => s.update);
  const open = useUpdate((s) => s.open);
  const working = useStore((s) => !!s.running);
  const close = useCallback(() => openUpdate(false), []);
  if (!desktop || !u) return null;
  const d = desktop;
  const loading = u.phase === "downloading";
  const ready = u.phase === "ready";

  return (
    <Modal open={open && !!u.version} onClose={close} title={ready ? `Spark Studio ${u.version} is ready` : `Spark Studio ${u.version} is available`} subtitle={`You have ${d.version}.`} width="max-w-[540px]" bodyClassName="flex flex-col overflow-hidden">
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 [&_.md>:first-child]:mt-0">{u.notes ? <Markdown text={u.notes} /> : <p className="text-[13.5px] text-muted">A new version is out.</p>}</div>
      <footer className="flex-none border-t border-line px-6 py-4">
        {u.error && (
          <p role="alert" className="mb-3 text-[12.5px] text-bad-fg">
            {u.error}
          </p>
        )}
        {working && u.canInstall && <p className="mb-3 text-[12.5px] text-warn-fg">Spark is working on something right now. Restarting stops it.</p>}
        {!u.canInstall && <p className="mb-3 text-[12.5px] text-muted">{d.platform === "darwin" ? "Open the download and drag Spark Studio to Applications again." : "This copy can't replace itself. Download the new one instead."} Your chats and settings stay.</p>}
        <div className="flex items-center justify-end gap-2">
          {loading && (
            <div className="mr-auto flex min-w-0 flex-1 items-center gap-3 pr-4">
              <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-hover" role="progressbar" aria-valuenow={u.percent} aria-valuemin={0} aria-valuemax={100} aria-label="Downloading the update">
                <div className="h-full origin-left rounded-full bg-fg transition-transform duration-300" style={{ transform: `scaleX(${u.percent / 100})` }} />
              </div>
              <span className="w-9 text-right text-[12px] tabular-nums text-muted">{u.percent}%</span>
            </div>
          )}
          <Button variant="ghost" onClick={close}>
            {loading ? "Hide" : "Later"}
          </Button>
          {!u.canInstall ? (
            <Button variant="primary" onClick={() => (void d.openExternal(u.url), close())}>
              Download
            </Button>
          ) : ready ? (
            <Button variant="primary" onClick={() => void d.restartToUpdate()}>
              Restart
            </Button>
          ) : (
            <Button variant="primary" disabled={loading} onClick={() => void d.downloadUpdate()}>
              {loading ? "Downloading…" : "Update & Restart"}
            </Button>
          )}
        </div>
      </footer>
    </Modal>
  );
}

/** in the sidebar: the version, or the way to a newer one */
export function VersionBadge() {
  const u = useUpdate((s) => s.update);
  if (!desktop) return null;
  if (u?.version && u.phase !== "current")
    return (
      <button onClick={() => openUpdate()} className="rounded bg-fg px-1.5 text-[10px] font-medium leading-4 text-bg hover:opacity-90" title={`Spark Studio ${u.version} is available`}>
        {u.phase === "downloading" ? `${u.percent}%` : "Update"}
      </button>
    );
  return <span className="rounded border border-line px-1.5 text-[10px] text-faint">v{desktop.version.split(".").slice(0, 2).join(".")}</span>;
}
