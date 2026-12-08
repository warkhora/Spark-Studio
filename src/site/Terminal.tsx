/* The `spark` command: a replayed session, and how to install it. */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cx, Segmented } from "@/ui/primitives";
import { CliInstall } from "./CliInstall";
import { REPO } from "./downloads";
import { Typed, useSteps } from "./Showcase";

type Demo = "once" | "talk";
/** `type` is typed out; everything else appears at once. `wait`: pause before the next line */
type Line = { type?: string; prompt?: string; out?: ReactNode; wait: number };

const ok = (t: string) => (
  <>
    <span className="t-ok">✓</span> {t}
  </>
);

const DEMOS: Record<Demo, Line[]> = {
  once: [
    { prompt: "~/harbor-coffee $", type: 'spark "build a landing page for a coffee shop"', wait: 900 },
    { out: " ", wait: 700 },
    { out: ok("Created index.html"), wait: 800 },
    { out: ok("Created style.css"), wait: 700 },
    { out: " ", wait: 200 },
    { out: "The page is ready: a header, the menu, opening hours and a map. Open index.html to see it.", wait: 500 },
    { out: " ", wait: 100 },
    { out: <span className="t-dim">Claude Sonnet 5.5  14.2k in  3.1k out  $0.09  38.4s</span>, wait: 300 },
    { prompt: "~/harbor-coffee $", out: <i className="t-caret" />, wait: 0 },
  ],
  talk: [
    { prompt: "~/harbor-coffee $", type: "spark", wait: 700 },
    { out: <span className="t-dim">Anthropic, Claude Sonnet 5.5  code mode  ~/harbor-coffee</span>, wait: 500 },
    { out: " ", wait: 100 },
    { prompt: "›", type: "make the menu button yellow @style.css", wait: 1000 },
    { out: " ", wait: 100 },
    { out: ok("Edited style.css"), wait: 150 },
    { out: <span className="t-del">    - background: #12303b;</span>, wait: 80 },
    { out: <span className="t-add">    + background: #f2c230;</span>, wait: 700 },
    { out: "Done. It has dark text now too, so it stays readable.", wait: 800 },
    { out: " ", wait: 100 },
    { prompt: "›", type: "/undo", wait: 500 },
    { out: ok("1 file put back: style.css"), wait: 500 },
    { out: " ", wait: 100 },
    { prompt: "›", out: <i className="t-caret" />, wait: 0 },
  ],
};

const COMMANDS: [string, string][] = [
  ["@app.ts", "Send a file or folder along. Tab completes the name"],
  ["/undo", "Go back to before your last message, files included"],
  ["/diff", "See what Spark changed, and put any of it back"],
  ["!npm test", "Run a command yourself. Spark sees what came out"],
  ["/btw", "Ask something on the side"],
  ["/resume", "Carry on with an earlier conversation, also one from the app"],
  ["/model", "Pick another model, from any provider you've added"],
];

export function Terminal() {
  const [demo, setDemo] = useState<Demo>("once");
  const [live, setLive] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setLive(e.isIntersecting), { threshold: 0.4 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <section id="terminal" className="site-section">
      <div className="grid items-start gap-x-16 gap-y-10 [&>*]:min-w-0 lg:grid-cols-[1fr_1.25fr]">
        <div>
          <h2 className="site-h2 max-w-[12ch]">Or just type spark</h2>
          <p className="mt-6 max-w-[46ch] text-[18px] leading-relaxed text-muted">The same agent, in your terminal. It uses the models you set up in the app, works in the folder you're in, and asks before it runs a command. Every conversation is in both places: start one here, finish it there.</p>
          <dl className="mt-8 max-w-[480px]">
            {COMMANDS.map(([c, d]) => (
              <div key={c} className="flex gap-5 border-t border-line py-2.5 last:border-b">
                <dt className="w-[92px] flex-none font-mono text-[14px]">{c}</dt>
                <dd className="text-[15px] text-muted">{d}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div>
          <Segmented<Demo>
            value={demo}
            onChange={setDemo}
            options={[
              { value: "once", label: "Ask once" },
              { value: "talk", label: "Have a conversation" },
            ]}
          />
          <div ref={ref} className="term mt-4" role="img" aria-label={demo === "once" ? 'Example: spark "build a landing page for a coffee shop" creates two files and reports the cost.' : "Example: a conversation that changes a button's color, shows the diff, then undoes it."}>
            <Replay key={demo} lines={DEMOS[demo]} live={live} />
          </div>
        </div>
      </div>

      <div id="install-cli" className="mt-16 grid scroll-mt-28 [&>*]:min-w-0 gap-x-16 gap-y-10 border-t border-line pt-10 lg:grid-cols-[1.25fr_1fr]">
        <div>
          <h3 className="text-[19px] font-semibold tracking-[-0.01em]">Install Spark CLI Only (No Desktop App Required)</h3>
          <CliInstall className="mt-5 max-w-[620px]" />
        </div>
        <div className="space-y-10">
          <div>
            <h3 className="text-[19px] font-semibold tracking-[-0.01em]">If you have the app</h3>
            <p className="site-prose mt-2">
              Open <b>Settings</b>, <b>Desktop app</b> and press <b>Install 'spark' CLI to PATH</b>. The setup screen offers it too. Then open a new terminal and type <code>spark</code>.
            </p>
          </div>
          <div>
            <h3 className="text-[19px] font-semibold tracking-[-0.01em]">From the source code</h3>
            <p className="site-prose mt-2">
              With Node.js 22 or newer. Set an API key such as <code>ANTHROPIC_API_KEY</code> first if you don't use the app.
            </p>
          <pre className="term mt-4 !min-h-0 !py-4">{`git clone https://github.com/${REPO}.git
cd ${REPO.split("/")[1]}
npm install
npm run cli:build
npm link`}</pre>
          </div>
        </div>
      </div>
    </section>
  );
}

function Replay({ lines, live }: { lines: Line[]; live: boolean }) {
  // a typed line takes as long as its typing, then its own pause
  const n = useSteps(
    lines.map((l) => l.wait + (l.type ? l.type.length * 30 : 0)),
    live
  );
  return (
    <>
      {lines.slice(0, n + 1).map((l, i) => (
        <div key={i} className={cx("whitespace-pre-wrap", !l.type && "demo-in")}>
          {l.prompt && <span className="t-dim">{l.prompt} </span>}
          {l.type ? i < n ? l.type : <Typed text={l.type} on live={live} speed={1} /> : l.out}
        </div>
      ))}
    </>
  );
}
