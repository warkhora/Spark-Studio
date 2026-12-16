/* Download hub: detects the visitor's system, links to the newest GitHub Release, and
   falls back to a build-it-yourself guide when the installers can't be reached. */

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode, type SVGProps } from "react";
import { IconChevronDown, IconDownload, IconTerminal } from "@/ui/icons";
import { Button, cx, Modal, Segmented } from "@/ui/primitives";
import { CliInstall } from "./CliInstall";

/** "owner/name" of the GitHub repository whose Releases hold the installers.
    A fork can point elsewhere by setting VITE_GITHUB_REPO when building. */
export const REPO = String(import.meta.env.VITE_GITHUB_REPO || "warkhora/Spark-Studio")
  .trim()
  .replace(/^https:\/\/github\.com\//, "")
  .replace(/\.git$|\/+$/g, "");

export type Os = "windows" | "mac" | "linux";

export const OS: Record<Os, { name: string; ext: string; file: string; needs: string; icon: (p: { size?: number }) => ReactNode }> = {
  windows: { name: "Windows", ext: ".exe", file: "Spark-Studio-Setup-Windows.exe", needs: "Windows 10 or 11, 64-bit", icon: WindowsIcon },
  mac: { name: "macOS", ext: ".dmg", file: "Spark-Studio-macOS.dmg", needs: "Apple silicon or Intel", icon: AppleIcon },
  linux: { name: "Linux", ext: ".AppImage", file: "Spark-Studio-Linux.AppImage", needs: "64-bit, any recent distribution", icon: IconTerminal },
};
export const PORTABLE = "Spark-Studio-Portable-Windows.exe";
const ORDER: Os[] = ["windows", "mac", "linux"];

/** the visitor's desktop system; null on phones and tablets */
export function detectOs(): Os | null {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string; mobile?: boolean } };
  const p = `${nav.userAgentData?.platform ?? ""} ${nav.userAgent}`;
  if (nav.userAgentData?.mobile || /android|iphone|ipad|ipod/i.test(p)) return null;
  // iPadOS says "Macintosh" but has a touch screen
  if (/mac/i.test(p)) return nav.maxTouchPoints > 1 ? null : "mac";
  if (/linux|x11|cros/i.test(p) && !/windows/i.test(p)) return "linux";
  return "windows";
}

interface Release {
  state: "loading" | "ready" | "unpublished" | "offline";
  version?: string;
  /** file name → size in bytes, for the files the release really has */
  files: Record<string, number>;
}

async function latestRelease(signal: AbortSignal): Promise<Release> {
  if (!REPO) return { state: "unpublished", files: {} };
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { signal, headers: { accept: "application/vnd.github+json" } });
    if (r.status === 404) return { state: "unpublished", files: {} };
    // rate-limited: the download links themselves still work
    if (!r.ok) return { state: "ready", files: Object.fromEntries([...ORDER.map((o) => OS[o].file), PORTABLE].map((f) => [f, 0])) };
    const j = (await r.json()) as { tag_name?: string; assets?: { name: string; size: number }[] };
    return { state: "ready", version: j.tag_name?.replace(/^v/, ""), files: Object.fromEntries((j.assets ?? []).map((a) => [a.name, a.size])) };
  } catch {
    return { state: "offline", files: {} };
  }
}

const urlOf = (file: string) => `https://github.com/${REPO}/releases/latest/download/${file}`;
const mb = (n: number) => (n ? `${Math.round(n / 1e6)} MB` : "");

interface Hub {
  os: Os | null;
  release: Release;
  /** direct link, or null when that file isn't available */
  link: (file: string) => string | null;
  openGuide: () => void;
}
const HubContext = createContext<Hub | null>(null);
export const useHub = () => useContext(HubContext)!;

export function DownloadProvider({ children }: { children: ReactNode }) {
  const [os] = useState(detectOs);
  const [release, setRelease] = useState<Release>({ state: "loading", files: {} });
  const [guide, setGuide] = useState(false);
  useEffect(() => {
    const ac = new AbortController();
    void latestRelease(ac.signal).then((r) => !ac.signal.aborted && setRelease(r));
    return () => ac.abort();
  }, []);
  const hub = useMemo<Hub>(
    () => ({
      os,
      release,
      link: (f) => (REPO && (release.state === "loading" || (release.state === "ready" && f in release.files)) ? urlOf(f) : null),
      openGuide: () => setGuide(true),
    }),
    [os, release]
  );
  return (
    <HubContext.Provider value={hub}>
      {children}
      <BuildGuide open={guide} onClose={() => setGuide(false)} state={release.state} />
    </HubContext.Provider>
  );
}

/** a download link, or a button that opens the build guide when there's nothing to download */
export function DownloadLink({ file, className, children }: { file: string; className?: string; children: ReactNode }) {
  const hub = useHub();
  const href = hub.link(file);
  return href ? (
    <a href={href} className={className}>
      {children}
    </a>
  ) : (
    <button type="button" onClick={hub.openGuide} className={className}>
      {children}
    </button>
  );
}

/** hero panel: the desktop app, or only the terminal command */
export function DownloadPanel() {
  const [what, setWhat] = useState<"app" | "cli">("app");
  return (
    <div id="download" className="site-glass w-full scroll-mt-28 p-3">
      <div className="px-1 pb-3 pt-1">
        <Segmented<"app" | "cli">
          value={what}
          onChange={setWhat}
          options={[
            { value: "app", label: "Desktop app" },
            { value: "cli", label: "Spark CLI only" },
          ]}
        />
      </div>
      {what === "app" ? (
        <AppDownload />
      ) : (
        <div className="px-2 pb-3 pt-1">
          <h2 className="text-[17px] font-semibold tracking-[-0.01em]">Install Spark CLI Only (No Desktop App Required)</h2>
          <CliInstall className="mt-3" />
        </div>
      )}
    </div>
  );
}

/** the visitor's system first, the others right under it */
function AppDownload() {
  const { os, release, openGuide } = useHub();
  const main: Os = os ?? "windows";
  const M = OS[main];
  const size = mb(release.files[M.file] ?? 0);
  return (
    <>
      <DownloadLink file={M.file} className="site-cta group flex w-full items-center gap-4 px-5 py-4 text-left">
        <M.icon size={26} />
        <span className="flex-1">
          <span className="block text-[17px] font-semibold leading-tight">
            Download for {M.name} ({M.ext})
          </span>
          <span className="mt-0.5 block text-[13px] opacity-70">{[release.version ? `Version ${release.version}` : "Free", size, M.needs].filter(Boolean).join(", ")}</span>
        </span>
        <IconDownload size={20} />
      </DownloadLink>
      <div className="mt-2 grid grid-cols-2 gap-2">
        {ORDER.filter((o) => o !== main).map((o) => {
          const x = OS[o];
          return (
            <DownloadLink key={o} file={x.file} className="flex items-center gap-3 rounded-[14px] px-4 py-3 text-left transition-colors hover:bg-tint/8">
              <x.icon size={19} />
              <span>
                <span className="block text-[14px] font-medium leading-tight">{x.name}</span>
                <span className="block text-[12.5px] text-faint">{x.ext}</span>
              </span>
            </DownloadLink>
          );
        })}
      </div>
      <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1 border-t border-line px-4 pb-1.5 pt-3 text-[13px] text-muted">
        {main === "windows" && (
          <DownloadLink file={PORTABLE} className="underline-offset-4 hover:text-fg hover:underline">
            Portable version, no install
          </DownloadLink>
        )}
        <button type="button" onClick={openGuide} className="underline-offset-4 hover:text-fg hover:underline">
          Build it yourself
        </button>
      </div>
      {os === null && <p className="px-4 pb-2 pt-1 text-[13px] text-muted">Spark Studio runs on a computer. Open this page there to install it.</p>}
    </>
  );
}

/* ---------------- first-run warnings (the installers aren't code-signed) ---------------- */

export const FIRST_RUN: Record<Os, ReactNode> = {
  windows: (
    <>
      Open the .exe and follow the installer. Spark Studio isn't code-signed yet, so Windows may say it protected your PC: choose <b>More info</b>, then <b>Run anyway</b>.
    </>
  ),
  mac: (
    <>
      Open the .dmg and drag Spark Studio to Applications. It isn't notarized yet, so the first time, go to <b>System Settings</b>, <b>Privacy &amp; Security</b>, and choose <b>Open Anyway</b>.
    </>
  ),
  linux: (
    <>
      Make the file executable (<code>chmod +x Spark-Studio-Linux.AppImage</code>) and open it.
    </>
  ),
};

/* ---------------- build guide ---------------- */

const BUILD: { text: string; cmd?: string }[] = [
  { text: "Install Node.js 22.18 or newer from nodejs.org, then open a terminal in the Spark Studio source folder." },
  { text: "Install what it needs.", cmd: "npm install" },
  { text: "Build the installer for the system you're on. It takes a few minutes.", cmd: "npm run desktop:build" },
  { text: "Open the release folder and run the installer." },
];

function BuildGuide({ open, onClose, state }: { open: boolean; onClose: () => void; state: Release["state"] }) {
  const intro =
    state === "offline"
      ? "GitHub can't be reached right now, so the download links won't work. Try again in a moment, or build Spark Studio from its source code."
      : state === "unpublished"
        ? "The ready-made installers aren't published yet. Until they are, you can build Spark Studio from its source code."
        : "You can build the same installer from the source code.";
  return (
    <Modal open={open} onClose={onClose} title="Build Spark Studio yourself" width="max-w-xl">
      <div className="p-6">
        <p className="text-[14px] leading-relaxed text-muted">{intro}</p>
        <ol className="mt-5 space-y-4">
          {BUILD.map((b, i) => (
            <li key={b.text} className="flex gap-3.5">
              <span className="grid size-6 flex-none place-items-center rounded-full border border-line-strong text-[12px] tabular-nums">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <p className="text-[14px] leading-relaxed">{b.text}</p>
                {b.cmd && <Command text={b.cmd} />}
              </div>
            </li>
          ))}
        </ol>
        {REPO && (
          <p className="mt-6 text-[13.5px] text-muted">
            The source code is at{" "}
            <a className="text-fg underline underline-offset-4" href={`https://github.com/${REPO}`} target="_blank" rel="noopener noreferrer">
              github.com/{REPO}
            </a>
            .
          </p>
        )}
      </div>
    </Modal>
  );
}

function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-2 flex items-center gap-2 rounded-lg border border-line bg-bg py-1 pl-3 pr-1">
      <code className="min-w-0 flex-1 truncate font-mono text-[13px]">{text}</code>
      <Button
        size="sm"
        variant="ghost"
        onClick={() =>
          void navigator.clipboard.writeText(text).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1600);
          }).catch(() => undefined)
        }
      >
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}

/** guide step 1: install instructions, opened on the visitor's system */
export function InstallSteps() {
  const { os } = useHub();
  const [sel, setSel] = useState<Os>(os ?? "windows");
  const X = OS[sel];
  return (
    <div>
      <Segmented<Os> value={sel} onChange={setSel} options={ORDER.map((o) => ({ value: o, label: OS[o].name }))} />
      <p className="site-prose mt-4">{FIRST_RUN[sel]} Then sign in, or make a free account.</p>
      <DownloadLink file={X.file} className={cx("mt-4 inline-flex h-10 items-center gap-2 rounded-full border border-line-strong px-4 text-[14px] font-medium hover:bg-hover")}>
        <IconDownload size={15} /> Download for {X.name} ({X.ext})
      </DownloadLink>
    </div>
  );
}

export function ScrollCue({ to, children }: { to: string; children: ReactNode }) {
  return (
    <a href={to} className="inline-flex items-center gap-1.5 text-[14.5px] text-muted hover:text-fg">
      {children} <IconChevronDown size={14} />
    </a>
  );
}

/* ---------------- platform marks ---------------- */

function Mark({ size = 20, d, ...rest }: SVGProps<SVGSVGElement> & { size?: number; d: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden className="flex-none" {...rest}>
      <path d={d} />
    </svg>
  );
}
function WindowsIcon({ size }: { size?: number }) {
  return <Mark size={size} d="M0 3.449 9.75 2.1v9.451H0m10.949-9.602L24 0v11.4H10.949M0 12.6h9.75v9.451L0 20.699M10.949 12.6H24V24l-12.9-1.801" />;
}
function AppleIcon({ size }: { size?: number }) {
  return (
    <Mark
      size={size}
      d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"
    />
  );
}
