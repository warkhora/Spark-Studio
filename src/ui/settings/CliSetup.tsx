/* Installing the `spark` terminal command (Settings → Desktop app, and the guided setup) */

import { useEffect, useState } from "react";
import { cliConfigOf } from "@/core/cliConfig";
import { desktop, type CliStatus } from "@/core/platform";
import { useStore } from "@/state/store";
import { IconCheck, IconTerminal } from "../icons";
import { Button } from "../primitives";

const PATH_LINE = 'export PATH="$HOME/.local/bin:$PATH"';

export function CliSetup() {
  const [st, setSt] = useState<CliStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useStore((s) => s.toast);

  const run = async (p: Promise<CliStatus> | undefined, done?: (s: CliStatus) => void) => {
    setBusy(true);
    try {
      const s = await p;
      if (s) {
        setSt(s);
        if (!s.error) done?.(s);
      }
    } catch (e) {
      setSt((old) => old && { ...old, error: (e as Error).message });
    }
    setBusy(false);
  };
  useEffect(() => {
    void run(desktop?.cliStatus());
  }, []);
  if (!desktop) return null;

  const d = desktop;
  const install = () => void run(d.cliInstall(cliConfigOf(useStore.getState().settings)), () => toast("The spark command is installed. Open a new terminal to use it.", "success"));
  const unix = d.platform !== "win32";

  return (
    <div className="rounded-xl border border-line px-4 py-3.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <IconTerminal size={18} className={st?.installed && st.onPath ? "text-ok" : "text-faint"} />
        <div className="min-w-0 flex-1 basis-60">
          <div className="flex items-center gap-2 text-[13.5px] font-medium">
            <span>
              The <span className="font-mono text-[12.5px]">spark</span> command
            </span>
            {st?.installed && (
              <span className="flex items-center gap-1 text-[11.5px] font-normal text-ok">
                <IconCheck size={12} strokeWidth={2.4} /> Installed
              </span>
            )}
          </div>
          <div className="mt-0.5 max-w-[60ch] text-[12px] text-faint">
            {st?.installed
              ? st.onPath && "Open a new terminal in a project folder and type spark."
              : "Use Spark in any terminal, with the providers and models you set up here. Your API keys are copied to a private file in this app's data folder, and removed with the command."}
          </div>
        </div>
        {st?.installed ? (
          <Button size="sm" disabled={busy} onClick={() => void run(d.cliUninstall(), () => toast("The spark command was removed.", "info"))}>
            Remove
          </Button>
        ) : (
          <Button size="sm" variant="outline" disabled={busy || !st} onClick={install}>
            {busy && st ? "Installing…" : "Install 'spark' CLI to PATH"}
          </Button>
        )}
      </div>

      {st?.installed && st.onPath && (
        <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 border-t border-line pt-3 text-[12px]">
          {[
            ["spark", "start a conversation in this folder"],
            ['spark "add a contact form"', "do one thing, then exit"],
            ["spark --help", "everything else"],
          ].map(([c, what]) => (
            <div key={c} className="contents">
              <dt className="font-mono text-[11.5px] text-fg">{c}</dt>
              <dd className="text-faint">{what}</dd>
            </div>
          ))}
        </dl>
      )}

      {st?.installed && !st.onPath && (
        <div className="mt-3 border-t border-line pt-3 text-[12px] text-warn-fg">
          {unix ? (
            <>
              Terminals can't find it yet. Add this line to your shell profile (<span className="font-mono">~/.zshrc</span> or <span className="font-mono">~/.bashrc</span>), then open a new terminal:
              <span className="mt-2 flex items-center gap-2">
                <code className="select-all rounded-md border border-line px-2 py-1 font-mono text-[11.5px] text-fg">{PATH_LINE}</code>
                <Button size="sm" onClick={() => void navigator.clipboard.writeText(PATH_LINE).then(() => toast("Copied", "success"), () => undefined)}>
                  Copy
                </Button>
              </span>
            </>
          ) : (
            <span className="flex flex-wrap items-center gap-2">
              The folder is no longer on your PATH, so terminals can't find it.
              <Button size="sm" disabled={busy} onClick={install}>
                Add it again
              </Button>
            </span>
          )}
        </div>
      )}

      {st && !st.node && <div className="mt-2 text-[12px] text-warn-fg">The portable app needs Node.js 20 or newer for this: nodejs.org</div>}
      {st?.error && (
        <div className="mt-2 text-[12px] text-bad" role="alert">
          {st.error}
        </div>
      )}
    </div>
  );
}
