/* The Builder panel when the workspace is a Spark Mod: the mod running in a small stand-in for
   Spark, what it changes, and the buttons to turn it on in Spark or publish it. */

import { useMemo } from "react";
import { frameDoc, modSummary, readMod, type Mod, type ModWidget } from "@/core/mods/mod";
import { useMarket } from "@/state/market";
import { useMods } from "@/state/mods";
import { useStore } from "@/state/store";
import { IconUpload } from "../icons";
import { Button } from "../primitives";
import { usePreviewFrame } from "./ModHost";

export function ModStudio() {
  const files = useStore((s) => s.files);
  const sid = useStore((s) => s.activeId);
  const toast = useStore((s) => s.toast);
  const read = useMemo((): { mod: Mod; error?: undefined } | { error: string; mod?: undefined } => {
    try {
      return { mod: readMod(Object.fromEntries(Object.entries(files).map(([p, f]) => [p, f.content]))) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [files]);
  const installed = useMods((s) => (read.mod ? s.mods.find((m) => m.manifest.id === read.mod.manifest.id) : undefined));
  const mine = installed?.source.kind === "workspace" && installed.source.sid === sid;
  const same = !!installed && !!read.mod && JSON.stringify(installed.files) === JSON.stringify(read.mod.files);

  const turnOn = () => {
    if (!read.mod) return;
    try {
      useMods.getState().install(read.mod, { kind: "workspace", sid }, true);
      toast(installed ? `“${read.mod.manifest.name}” is updated and on.` : `“${read.mod.manifest.name}” is on. Find it in Settings, Mods.`, "success");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  if (!read.mod)
    return (
      <div className="grid h-full place-items-center p-6">
        <div className="max-w-[380px] text-center">
          <div className="text-[13.5px] font-medium">This Spark Mod isn't ready yet</div>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-bad-fg">{read.error}</p>
          <p className="mt-3 text-[12px] text-faint">Ask Spark to fix it, or edit manifest.json in Files.</p>
        </div>
      </div>
    );

  const m = read.mod.manifest;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-none flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="rounded bg-tint/8 px-1 text-[9.5px] font-semibold uppercase tracking-wide text-faint">Spark Mod</span>
            <span className="truncate text-[13.5px] font-medium">{m.name}</span>
            <span className="text-[11.5px] text-faint">{m.version}</span>
          </div>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {modSummary(m).map((t) => (
              <span key={t} className="rounded-md bg-tint/6 px-1.5 py-0.5 text-[11px] text-faint">
                {t}
              </span>
            ))}
          </div>
        </div>
        {installed?.enabled && mine && same ? (
          <Button size="sm" onClick={() => useMods.getState().toggle(m.id, false)}>
            Turn off in Spark
          </Button>
        ) : (
          <Button size="sm" variant="primary" onClick={turnOn} title={installed && !mine ? "A mod with this id is installed already; this replaces it." : undefined}>
            {installed && (!same || !mine) ? "Update in Spark" : "Turn on in Spark"}
          </Button>
        )}
        <Button size="sm" onClick={() => useMarket.getState().publish({ type: "mod", sid })}>
          <IconUpload size={12} /> Publish
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4">
        <Stage key={JSON.stringify(read.mod.files).length + m.id} mod={read.mod} />
        {Object.keys(m.tokens).length > 0 && (
          <div className="mt-4">
            <div className="text-[12px] font-medium text-muted">Theme tokens</div>
            <div className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-1.5">
              {Object.entries(m.tokens).map(([k, v]) => (
                <div key={k} className="flex items-center gap-2 rounded-lg border border-line px-2 py-1.5 font-mono text-[11px] text-faint">
                  {k.startsWith("--color") || k === "--glass-tint" ? <span className="size-3.5 flex-none rounded border border-line" style={{ background: v }} /> : null}
                  <span className="truncate">{k}</span>
                  <span className="ml-auto text-muted">{v}</span>
                </div>
              ))}
            </div>
          </div>
        )}
        <p className="mt-4 text-[12px] leading-relaxed text-faint">The preview runs in the same sandbox as an installed mod: no network, no access to Spark, your files or your accounts. Ask Spark for changes, then click Update in Spark.</p>
      </div>
    </div>
  );
}

/** a stand-in for Spark's window, with the mod's background and widgets in it */
export function Stage({ mod }: { mod: Mod }) {
  const m = mod.manifest;
  return (
    <div className="relative aspect-[16/10] w-full overflow-hidden rounded-xl border border-line-strong bg-bg">
      {m.background && <Frame mod={mod} file={m.background} />}
      <div className="pointer-events-none absolute inset-y-3 left-3 w-[22%] rounded-lg border border-line bg-surface/70" style={m.layout.sidebar === "right" ? { left: "auto", right: 12 } : undefined} />
      <div className="pointer-events-none absolute inset-x-[30%] bottom-4 h-10 rounded-xl border border-line bg-surface/70" />
      {m.widgets.map((w) => (
        <WidgetBox key={w.id} mod={mod} widget={w} />
      ))}
    </div>
  );
}

function Frame({ mod, file, widget }: { mod: Mod; file: string; widget?: string }) {
  const doc = useMemo(() => frameDoc(mod, file, widget ? "widget" : "background"), [mod, file, widget]);
  const { ref, onLoad, left } = usePreviewFrame(mod.manifest.name, mod.manifest.id, widget);
  if (left) return <div className="absolute inset-0 grid place-items-center p-3 text-center text-[11.5px] text-bad-fg">It tried to open another page. Installed, it would be stopped.</div>;
  return <iframe ref={ref} onLoad={onLoad} title={widget ?? "Background"} sandbox="allow-scripts" srcDoc={doc} className={widget ? "mod-frame min-h-0 w-full flex-1 border-0" : "mod-frame pointer-events-none absolute inset-0 size-full border-0"} />;
}

function WidgetBox({ mod, widget }: { mod: Mod; widget: ModWidget }) {
  const pos = { [widget.anchor.startsWith("top") ? "top" : "bottom"]: 10, [widget.anchor.endsWith("left") ? "left" : "right"]: 10 };
  return (
    <div className="glass absolute flex flex-col overflow-hidden rounded-xl border border-line-strong bg-panel shadow-xl" style={{ ...pos, width: Math.min(widget.width, 300), height: Math.min(widget.height, 220) + 22 }}>
      <div className="flex h-[22px] flex-none items-center gap-1.5 border-b border-line px-2 text-[10.5px] text-faint">
        <span className="rounded bg-tint/8 px-1 text-[9px] font-semibold uppercase">Mod</span>
        <span className="truncate">{widget.title}</span>
      </div>
      <Frame mod={mod} file={widget.file} widget={widget.id} />
    </div>
  );
}
