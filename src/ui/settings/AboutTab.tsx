import { useEffect, useState } from "react";
import { desktop, platformName, type DesktopState } from "@/core/platform";
import { checkForUpdates, openUpdate, useUpdate } from "@/state/update";
import { BrandLogo } from "../BrandLogo";
import { Button, Toggle } from "../primitives";
import { Row } from "./parts";

const LINKS: [string, string][] = [
  ["Website", "https://sparkstudioai.vercel.app"],
  ["What changed in each version", "https://github.com/warkhora/Spark-Studio/releases"],
  ["Source code", "https://github.com/warkhora/Spark-Studio"],
];

export function AboutTab() {
  const u = useUpdate((s) => s.update);
  const [st, setSt] = useState<DesktopState | null>(null);
  useEffect(() => {
    void desktop?.state().then(setSt).catch(() => undefined);
  }, []);
  if (!desktop) return null;
  const d = desktop;
  const found = !!u?.version && u.phase !== "current";
  const status =
    u?.phase === "checking"
      ? "Looking for updates…"
      : u?.phase === "downloading"
        ? `Downloading ${u.version}, ${u.percent}%`
        : u?.phase === "ready"
          ? `${u.version} is downloaded. Restart to use it.`
          : found
            ? `${u.version} is available.`
            : u?.phase === "current"
              ? "You have the newest version."
              : u?.phase === "error"
                ? u.error
                : "";

  return (
    <div className="space-y-6 p-6">
      <div className="flex items-center gap-4 border-b border-line pb-6">
        <BrandLogo variant="studio" size={52} />
        <div className="min-w-0 flex-1">
          <div className="text-[16px] font-semibold tracking-tight">Spark Studio</div>
          <div className="text-[12.5px] text-muted">
            Version {d.version}, {platformName(d.platform)}
          </div>
          <div className="mt-1 min-h-[18px] text-[12px] text-faint" role="status">
            {status}
          </div>
        </div>
        {found ? (
          <Button variant="primary" onClick={() => openUpdate()}>
            {u.phase === "available" ? "See the update" : "Show"}
          </Button>
        ) : (
          <Button disabled={u?.phase === "checking"} onClick={() => void checkForUpdates()}>
            Check for Updates
          </Button>
        )}
      </div>

      <Row title="Look for updates automatically" desc="When Spark Studio starts, and every few hours after that. Nothing is installed until you say so.">
        <Toggle checked={st?.autoUpdate ?? true} onChange={(v) => void d.setPrefs({ autoUpdate: v }).then(setSt)} label="Look for updates automatically" />
      </Row>

      {d.platform === "win32" && d.native && <NvidiaNotice />}

      <ul className="space-y-2.5">
        {LINKS.map(([label, url]) => (
          <li key={url}>
            <button onClick={() => void d.openExternal(url)} className="text-[13px] text-muted underline-offset-4 hover:text-fg hover:underline">
              {label}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** v8.1: the native 3D renderer has NVIDIA's Real-Time Denoisers built in; their license asks for
    the attribution and the NVIDIA marks here, where the app gives its credits */
function NvidiaNotice() {
  const [texts, setTexts] = useState<{ name: string; text: string }[] | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (open && !texts) void desktop?.native?.licenses().then(setTexts).catch(() => setTexts([]));
  }, [open, texts]);
  return (
    <section className="rounded-xl border border-line p-4" aria-labelledby="nvidia-notice">
      <h3 id="nvidia-notice" className="text-[13px] font-medium">
        NVIDIA Real-Time Denoisers
      </h3>
      <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">
        The 3D sandbox's native renderer uses the NVIDIA Real-Time Denoisers SDK (NRD: ReBLUR, ReLAX and SIGMA) to denoise its ray traced and path traced light. NVIDIA and the NVIDIA logo are trademarks and/or registered trademarks of NVIDIA Corporation in the U.S. and other countries. NRD is © NVIDIA Corporation and is licensed under NVIDIA's own terms, not Spark Studio's.
      </p>
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="mt-2 text-[12.5px] text-muted underline-offset-4 hover:text-fg hover:underline">
        {open ? "Hide the license texts" : "Show the license texts"}
      </button>
      {open && (
        <div className="mt-3 space-y-3">
          {texts === null && <div className="text-[12px] text-faint">Loading…</div>}
          {texts?.length === 0 && <div className="text-[12px] text-faint">The license files aren't part of this installation.</div>}
          {texts?.map((t) => (
            <details key={t.name} className="rounded-lg border border-line">
              <summary className="cursor-pointer px-3 py-2 text-[12.5px] text-fg">{t.name}</summary>
              <pre className="max-h-64 select-text overflow-auto whitespace-pre-wrap break-words border-t border-line px-3 py-2 font-mono text-[11px] leading-relaxed text-muted">{t.text}</pre>
            </details>
          ))}
        </div>
      )}
    </section>
  );
}
