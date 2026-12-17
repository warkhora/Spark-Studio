/* Settings → Mods: every installed mod, on or off in one click, and safe mode. */

import { DoctorSummary, ModDoctor } from "./Doctor";
import { useState } from "react";
import { modSummary } from "@/core/mods/mod";
import { useCompose } from "@/state/compose";
import { useMods, type InstalledMod } from "@/state/mods";
import { useStore } from "@/state/store";
import { IconPlus } from "../icons";
import { Button, ConfirmDialog, Toggle } from "../primitives";

const FROM: Record<InstalledMod["source"]["kind"], string> = { market: "From the Marketplace", addon: "From an addon", workspace: "Made in Code mode", local: "Installed here" };

export function ModsTab() {
  const mods = useMods((s) => s.mods);
  const safeMode = useMods((s) => s.safeMode);
  const stopped = useMods((s) => s.stopped);
  const places = useMods((s) => s.places);
  const { toggle, remove, setSafeMode, place } = useMods.getState();
  const [removing, setRemoving] = useState<InstalledMod | null>(null);

  const make = () => {
    const st = useStore.getState();
    st.setModal(null);
    st.setView("studio");
    st.newSession("code");
    useCompose.getState().replace("Make me a mod that ");
  };

  return (
    <div className="p-6">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] font-medium">Mods</div>
          <p className="mt-0.5 max-w-[520px] text-[12px] leading-relaxed text-faint">
            Mods add animated backgrounds, floating widgets and their own look to Spark. Each runs in a sealed sandbox: it can't reach your files, keys, account, other accounts or the internet, and it can't mark anything as Verified or Official.
          </p>
        </div>
        <Button size="sm" onClick={make}>
          <IconPlus size={12} /> Make a mod
        </Button>
      </div>

      <div className="mt-5 flex items-center gap-4 rounded-xl border border-line px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="text-[13px]">Safe mode</div>
          <p className="mt-0.5 text-[12px] leading-relaxed text-faint">Turns every mod off at once and remembers which were on. Ctrl+Alt+Shift+M switches it from anywhere.</p>
        </div>
        <Toggle checked={safeMode} onChange={setSafeMode} label="Safe mode" />
      </div>

      {mods.length === 0 ? (
        <p className="mt-6 text-[13px] leading-relaxed text-muted">No mods yet. Find some in the Marketplace, or ask Code mode: “Make me a mod that shows a pomodoro timer”.</p>
      ) : (
        <>
        <DoctorSummary kind="mods" />
        <ul className="mt-4 divide-y divide-line border-y border-line">
          {mods.map((m) => {
            const id = m.manifest.id;
            const hidden = m.manifest.widgets.filter((w) => places[`${id}/${w.id}`]?.hidden);
            return (
              <li key={id} className="flex items-start gap-4 py-3.5" style={{ opacity: safeMode ? 0.6 : 1 }}>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="truncate text-[13.5px] font-medium">{m.manifest.name}</span>
                    <span className="flex-none text-[11.5px] text-faint">{m.manifest.version}</span>
                  </div>
                  {m.manifest.description && <p className="mt-0.5 line-clamp-2 text-[12.5px] text-muted">{m.manifest.description}</p>}
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {modSummary(m.manifest).map((t) => (
                      <span key={t} className="rounded-md bg-tint/6 px-1.5 py-0.5 text-[11px] text-faint">
                        {t}
                      </span>
                    ))}
                    <span className="px-0.5 py-0.5 text-[11px] text-dim">{FROM[m.source.kind]}</span>
                  </div>
                  <ModDoctor manifest={m.manifest} enabled={m.enabled} stopped={!!stopped[id]} safeMode={safeMode} />
                  {stopped[id] && <p className="mt-1.5 text-[12px] text-bad-fg">{stopped[id]}</p>}
                  <div className="mt-2 flex flex-wrap gap-2">
                    {stopped[id] && (
                      <Button size="sm" onClick={() => toggle(id, true)}>
                        Start it again
                      </Button>
                    )}
                    {hidden.length > 0 && (
                      <Button size="sm" onClick={() => hidden.forEach((w) => place(`${id}/${w.id}`, { hidden: false }))}>
                        Show {hidden.length === 1 ? "its widget" : "its widgets"}
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" className="hover:text-bad" onClick={() => setRemoving(m)}>
                      Remove
                    </Button>
                  </div>
                </div>
                <Toggle checked={m.enabled} onChange={(on) => toggle(id, on)} label={`${m.manifest.name} on`} />
              </li>
            );
          })}
        </ul>
        </>
      )}
      <ConfirmDialog
        open={!!removing}
        title={`Remove “${removing?.manifest.name ?? ""}”?`}
        body="It's turned off and deleted from this account, with what it stored. You can install it again from wherever it came from."
        confirmLabel="Remove"
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          if (removing) remove(removing.manifest.id);
          setRemoving(null);
        }}
      />
    </div>
  );
}
