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
