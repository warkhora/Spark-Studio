/* The spark command without the desktop app: one line to paste, per system. */

import { useState } from "react";
import { IconCheck } from "@/ui/icons";
import { cx, Segmented } from "@/ui/primitives";
import { OS, REPO, useHub, type Os } from "./downloads";

const SITE = "https://sparkstudioai.vercel.app";
const UNIX = `curl -fsSL ${SITE}/install.sh | sh`;

const RUN: Record<Os, { where: string; cmd: string; key: string }> = {
  windows: { where: "Paste this in PowerShell:", cmd: `irm ${SITE}/install.ps1 | iex`, key: '$env:ANTHROPIC_API_KEY = "your key"' },
  mac: { where: "Paste this in Terminal:", cmd: UNIX, key: 'export ANTHROPIC_API_KEY="your key"' },
  linux: { where: "Paste this in a terminal:", cmd: UNIX, key: 'export ANTHROPIC_API_KEY="your key"' },
};

export function CliInstall({ className }: { className?: string }) {
  const { os } = useHub();
  const [sel, setSel] = useState<Os>(os ?? "windows");
  const r = RUN[sel];
  return (
    <div className={className}>
      <Segmented<Os> value={sel} onChange={setSel} options={(Object.keys(RUN) as Os[]).map((o) => ({ value: o, label: OS[o].name }))} />
      <p className="mt-4 text-[14.5px] text-muted">{r.where}</p>
      <CopyLine key={r.cmd} text={r.cmd} />
      <p className="mt-4 text-[14.5px] text-muted">Or, if you use Node.js 20 or newer:</p>
      <CopyLine text={`npm install -g https://github.com/${REPO}/releases/latest/download/spark-cli.tgz`} />
      <p className="mt-4 text-[14.5px] text-muted">
        Then set an API key and type <code className="font-mono text-fg">spark</code>. Later, <code className="font-mono text-fg">spark update</code> gets the newest version.
      </p>
      <CopyLine key={r.key} text={r.key} />
    </div>
  );
}

function CopyLine({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() =>
        void navigator.clipboard.writeText(text).then(
          () => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
          },
          () => undefined
        )
      }
      aria-label={`Copy: ${text}`}
      className="cli-line group mt-2 flex w-full items-start gap-4 text-left"
    >
      <code className="min-w-0 flex-1 break-all">{text}</code>
      <span className={cx("flex flex-none items-center gap-1.5 font-sans text-[13px]", copied ? "t-ok" : "t-dim group-hover:text-white")} aria-live="polite">
        {copied && <IconCheck size={13} strokeWidth={2.4} />}
        {copied ? "Copied" : "Copy"}
      </span>
    </button>
  );
}
