import { useState } from "react";
import type { ProcInfo } from "@/core/connectors/bridge";
import { useProcesses } from "@/state/processes";
import { useTerminal } from "@/state/terminal";
import { useStore } from "@/state/store";
import { IconPlay } from "../icons";
import { Button, inputCls, cx } from "../primitives";
import { askSpark } from "./ask";
import { GhosthandToggle } from "../GhosthandToggle";

const IDEAS: [label: string, prompt: string][] = [
  ["Landing page", "Build a landing page for a small coffee roastery called Nordlys: what they roast, how to order, opening hours and where to find them."],
  ["Portfolio", "Build a portfolio site for a photographer: a full-screen opening image area, a gallery grid with a lightbox, an about section and a contact form."],
  ["Dashboard", "Build a personal finance dashboard in React: accounts, a spending chart by month, recent transactions with search, and realistic sample data."],
  ["Game", "Build a polished browser game on a canvas: keyboard and touch controls, score, high score saved between visits, and a restart screen."],
];

const BLANK: Record<string, string> = {
  "index.html": `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>My site</title>
    <link rel="stylesheet" href="styles.css" />
  </head>
  <body>
    <main>
      <h1>My site</h1>
      <p>Choose Edit above, then click anything here to change it.</p>
    </main>
    <script src="script.js"></script>
  </body>
</html>
`,
  "styles.css": `* {
  box-sizing: border-box;
}

body {
  margin: 0;
  font: 18px/1.6 system-ui, sans-serif;
  color: #1c1c1e;
}

main {
  max-width: 720px;
  margin: 0 auto;
  padding: 96px 24px;
}

h1 {
  margin: 0 0 12px;
  font-size: 48px;
  line-height: 1.1;
}
`,
  "script.js": "",
};

/** nothing to show yet: describe a site, or start the project's own server */
export function StartSite({ framework, servers, onServer }: { framework: string | null; servers: ProcInfo[]; onServer: (url: string) => void }) {
  const [text, setText] = useState("");
  const busy = useStore((s) => !!s.running);
  const setFile = useStore((s) => s.setFileContent);
  const setOpen = useProcesses((s) => s.setOpen);
  const online = useStore((s) => s.bridge.state === "online");

  if (framework || servers.length)
    return (
      <div className="grid h-full place-items-center overflow-y-auto p-8">
        <div className="w-full max-w-sm">
          <h3 className="text-[17px] font-semibold tracking-tight">{framework ? `Start the ${framework} dev server` : "Show a running server"}</h3>
          <p className="mt-2 text-[13px] leading-relaxed text-muted">
            {framework ? `${framework} builds its pages itself. Start its dev server and it appears here, with the same editing and error checks.` : "This conversation has no web page yet, but a dev server is running."}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {servers.map((p) => (
              <Button key={p.id} variant="primary" onClick={() => onServer(p.url!)}>
                Show {p.url!.replace(/^https?:\/\//, "")}
              </Button>
            ))}
            {framework && online && (
              <Button onClick={() => (useTerminal.getState().setTab("processes"), setOpen(true))}>
                <IconPlay size={11} /> Open Processes
              </Button>
            )}
          </div>
        </div>
      </div>
    );

  const build = (t: string) => t.trim() && !busy && askSpark(t.trim());
  return (
    <div className="grid h-full place-items-center overflow-y-auto p-8">
      <form
        className="w-full max-w-md"
        onSubmit={(e) => {
          e.preventDefault();
          build(text);
        }}
      >
        <h3 className="text-[20px] font-semibold tracking-tight">What should the website do?</h3>
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted">Spark builds it here. You see every change as it happens, click anything to edit it, and errors are found and fixed before Spark says it's done.</p>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              build(text);
            }
          }}
          rows={3}
          placeholder="A site for my dog-walking business, with prices and a booking form"
          aria-label="Describe the website"
          className={cx(inputCls, "mt-4 h-auto resize-none rounded-xl py-2.5 leading-relaxed")}
        />
        <div className="mt-2.5 flex items-center gap-2">
          <Button type="submit" variant="primary" disabled={busy || !text.trim()}>
            {busy ? "Spark is working…" : "Build it"}
          </Button>
          <Button type="button" variant="ghost" onClick={() => Object.entries(BLANK).forEach(([p, c]) => setFile(p, c))}>
            Start with a blank page
          </Button>
          <GhosthandToggle className="ml-auto" />
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12.5px] text-faint">
          <span>Ideas:</span>
          {IDEAS.map(([label, prompt]) => (
            <button key={label} type="button" onClick={() => setText(prompt)} className="text-muted underline decoration-line-strong underline-offset-4 hover:text-fg">
              {label}
            </button>
          ))}
        </div>
      </form>
    </div>
  );
}
