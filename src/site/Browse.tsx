/* The AI browser: Spark tries out the sample café's booking form, finds out why it doesn't work, and
   fixes it. At the end the visitor can undo the fix, and the form is broken again. */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { IconCheck, IconGlobe, IconRefresh } from "@/ui/icons";
import { cx } from "@/ui/primitives";
import { useSteps } from "./Showcase";

/** what Spark does, and how long until the next thing */
const STEPS: [string, number][] = [
  ["Open localhost:5173/book", 1100],
  ["Type “Ada” into Name", 1000],
  ["Choose 4 guests", 900],
  ["Click Book a table", 900],
  ["Read the console", 1300],
  ["Edit book.js", 1700],
  ["Click Book a table again", 1000],
];
const START = 800;
/** how many steps must be done for this to show */
const OPENED = 1;
const NAMED = 2;
const GUESTS = 3;
const CLICKED = 4;
const READ = 5;
const FIXED = 6;
const DONE = 7;

/** where the pointer is, in % of the page */
const POINTER: Record<number, [number, number]> = { 0: [84, 88], 1: [84, 88], 2: [40, 47], 3: [78, 47], 4: [30, 68], 5: [30, 68], 6: [62, 82], 7: [30, 68] };

export function Browse() {
  const [run, setRun] = useState(0);
  const [live, setLive] = useState(false);
  const [undone, setUndone] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const n = useSteps([START, ...STEPS.map(([, t]) => t)], live, run);
  // the first delay is the wait before anything happens
  const step = Math.min(n, STEPS.length);
  const over = n > STEPS.length;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setLive(e.isIntersecting), { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const broken = undone || (step >= CLICKED && step < FIXED);
  const booked = step >= DONE && !undone;
  const [x, y] = POINTER[step];
  const doing = step < STEPS.length ? STEPS[step]?.[0] : null;

  return (
    <section id="browser" className="site-section">
      <div className="grid items-center gap-x-16 gap-y-12 [&>*]:min-w-0 lg:grid-cols-[1fr_1.35fr]">
        <div>
          <h2 className="site-h2 max-w-[11ch]">It tries what it built</h2>
          <p className="mt-6 max-w-[44ch] text-[18px] leading-relaxed text-muted">Spark has a browser of its own. It searches the web, reads pages, fills in forms and presses buttons, and when something breaks it looks in the console to see why. You watch it happen next to the chat, and can take the mouse at any time.</p>
          <p className="mt-4 max-w-[44ch] text-[18px] leading-relaxed text-muted">Every file it changes can be put back. Type /undo, or go back to before any message.</p>
          <p className="mt-4 max-w-[44ch] text-[15px] leading-relaxed text-faint">It isn't signed in anywhere, asks before it clicks on a website, and leaves passwords to you.</p>
        </div>

        <div ref={ref} className="site-glass overflow-hidden p-3 sm:p-4" role="group" aria-label="Example: Spark opens a booking form, finds an error in the console, fixes it and tries again.">
          <div className="flex h-9 items-center gap-2.5 rounded-full bg-tint/6 px-4 text-[13.5px] text-muted">
            <IconGlobe size={14} className="flex-none text-faint" />
            <span className="truncate">{step >= OPENED ? "localhost:5173/book" : ""}</span>
            <button
              onClick={() => {
                setUndone(false);
                setRun((r) => r + 1);
              }}
              className="ml-auto grid size-7 place-items-center rounded-full text-faint hover:bg-tint/8 hover:text-fg"
              aria-label="Play this demo again"
              title="Play again"
            >
              <IconRefresh size={14} />
            </button>
          </div>

          <div className="browse-page mt-3" aria-hidden>
            {step >= OPENED && (
              <div className="demo-in">
                <div className="browse-title">A table by the water</div>
                <div className="mt-5 grid grid-cols-[1.4fr_1fr] gap-3">
                  <Field label="Name" on={step === NAMED}>
                    {step >= NAMED && "Ada"}
                  </Field>
                  <Field label="Guests" on={step === GUESTS}>
                    {step >= GUESTS ? "4" : "2"}
                  </Field>
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
                  <span className={cx("browse-button", (step === CLICKED || step === DONE) && !over && "is-pressed")} key={step === CLICKED || step === DONE ? step : "up"}>
                    Book a table
                  </span>
                  {booked && <span className="demo-in text-[15px] font-semibold">See you on Saturday, Ada!</span>}
                </div>
              </div>
            )}
            {broken && step >= READ && <div className="browse-console demo-in">TypeError: guests.trim is not a function (book.js:12)</div>}
            <svg className="browse-pointer" style={{ left: `${x}%`, top: `${y}%`, opacity: over ? 0 : 1 }} width="20" height="22" viewBox="0 0 20 22">
              <path d="M2 2l15 8-6.4 1.6L7.4 18 2 2z" fill="#fff" stroke="#12303b" strokeWidth="1.6" strokeLinejoin="round" />
            </svg>
          </div>

          <div className="flex min-h-[188px] flex-col px-2 pb-1 pt-4 text-[14px]">
            <div className="font-medium">Nobody can book a table. Find out why.</div>
            <ul className="mt-2.5 grid gap-x-6 gap-y-1 sm:grid-cols-2">
              {STEPS.slice(0, step).map(([label]) => (
                <li key={label} className="demo-in flex items-center gap-2 text-muted">
                  <IconCheck size={13} className="flex-none text-ok" /> <span className="truncate">{label}</span>
                </li>
              ))}
              {doing && n > 0 && <li className="truncate text-faint">{doing}…</li>}
            </ul>
            {over && (
              <div className="demo-in mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 pt-3">
                <span>{undone ? "Back to how it was. The form is broken again." : "Fixed: the form took the number of guests for text."}</span>
                <span className="flex items-center gap-3 text-muted">
                  {!undone && (
                    <span className="tabular-nums">
                      1 file <span className="text-ok">+1</span> <span className="text-bad">−1</span>
                    </span>
                  )}
                  <button onClick={() => setUndone((u) => !u)} className="underline decoration-line-strong underline-offset-4 hover:text-fg">
                    {undone ? "Redo" : "Undo"}
                  </button>
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function Field({ label, on, children }: { label: string; on: boolean; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[13px] opacity-70">{label}</div>
      <div className={cx("browse-field", on && "is-on")}>{children}</div>
    </div>
  );
}
