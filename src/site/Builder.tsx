/* The website builder, small enough to try right on the page: pick a part of the sample site,
   change it, and watch the code change with it. Everything here really works. */

import { useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { cx, Segmented } from "@/ui/primitives";

type Part = "title" | "lead" | "button";
type Device = "desktop" | "tablet" | "phone";
interface Look {
  text: string;
  size: number;
  color: string;
}

const TAG: Record<Part, { tag: string; name: string; min: number; max: number }> = {
  title: { tag: "h1", name: "Heading", min: 28, max: 64 },
  lead: { tag: "p", name: "Paragraph", min: 13, max: 24 },
  button: { tag: "button", name: "Button", min: 13, max: 24 },
};
const START: Record<Part, Look> = {
  title: { text: "Coffee, two minutes from the ferry", size: 46, color: "#12303b" },
  lead: { text: "Roasted on the quay every morning. Open before the first boat.", size: 17, color: "#12303b" },
  button: { text: "See the menu", size: 16, color: "#12303b" },
};
const COLORS: [string, string][] = [
  ["#12303b", "Harbor"],
  ["#c2402b", "Buoy"],
  ["#1c6e62", "Kelp"],
  ["#5b3fb0", "Dusk"],
];
const WIDTH: Record<Device, string> = { desktop: "100%", tablet: "520px", phone: "300px" };

export function BuilderDemo() {
  const [parts, setParts] = useState(START);
  const [sel, setSel] = useState<Part>("title");
  const [device, setDevice] = useState<Device>("desktop");
  const input = useRef<HTMLInputElement>(null);
  const look = parts[sel];
  const change = (patch: Partial<Look>) => setParts((p) => ({ ...p, [sel]: { ...p[sel], ...patch } }));
  // a phone's heading is smaller, as it would be with a responsive class
  const scale = device === "phone" ? 0.68 : device === "tablet" ? 0.84 : 1;

  const part = (id: Part, style: CSSProperties) => ({
    role: "button",
    tabIndex: 0,
    "aria-pressed": sel === id,
    "aria-label": `${TAG[id].name}: ${parts[id].text}`,
    className: cx("pick", sel === id && "is-on"),
    "data-tag": TAG[id].tag,
    style,
    onClick: () => setSel(id),
    onDoubleClick: () => input.current?.select(),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      setSel(id);
    },
  });

  return (
    <section id="builder" className="site-section">
      <h2 className="site-h2 max-w-[17ch]">Click what you want to change</h2>
      <p className="mt-6 max-w-[56ch] text-[18px] leading-relaxed text-muted">
        Ask for a website and it appears next to the chat, running. Then fix the details yourself: pick anything on the page and edit it, and Spark rewrites the code. Try it here.
      </p>

      <div className="site-glass builder mt-10">
        <div className="builder-stage">
          <div className="flex justify-center pb-4">
            <Segmented<Device>
              size="sm"
              value={device}
              onChange={setDevice}
              options={[
                { value: "desktop", label: "Desktop" },
                { value: "tablet", label: "Tablet" },
                { value: "phone", label: "Phone" },
              ]}
            />
          </div>
          <div className="builder-page" style={{ maxWidth: WIDTH[device] }}>
            <div {...part("title", { fontSize: Math.max(22, parts.title.size * scale), color: parts.title.color, fontWeight: 700, lineHeight: 1.04, letterSpacing: "-0.03em", maxWidth: "13ch" })}>{parts.title.text}</div>
            <div {...part("lead", { fontSize: parts.lead.size, color: parts.lead.color, lineHeight: 1.5, maxWidth: "34ch" })}>{parts.lead.text}</div>
            <div {...part("button", { fontSize: parts.button.size, background: parts.button.color, color: "#fff", fontWeight: 600, padding: "0.7em 1.3em", borderRadius: 999 })}>{parts.button.text}</div>
          </div>
        </div>

        <div className="builder-side">
          <div className="text-[15px] font-semibold">{TAG[sel].name}</div>
          <label className="mt-4 block text-[13px] text-muted">
            Text
            <input ref={input} value={look.text} maxLength={70} onChange={(e) => change({ text: e.target.value })} className="mt-1.5 h-10 w-full rounded-xl border border-line-strong bg-transparent px-3 text-[14.5px] text-fg" />
          </label>
          <label className="mt-4 block text-[13px] text-muted">
            <span className="flex justify-between">
              Size <span className="tabular-nums">{look.size}px</span>
            </span>
            <input type="range" min={TAG[sel].min} max={TAG[sel].max} value={look.size} onChange={(e) => change({ size: Number(e.target.value) })} className="mt-2 w-full" style={{ accentColor: "var(--color-fg)" }} />
          </label>
          <div className="mt-4 text-[13px] text-muted">
            Color
            <div className="mt-2 flex gap-2.5" role="radiogroup" aria-label="Color">
              {COLORS.map(([c, name]) => (
                <button key={c} role="radio" aria-checked={look.color === c} aria-label={name} title={name} onClick={() => change({ color: c })} className={cx("swatch", look.color === c && "is-on")} style={{ background: c }} />
              ))}
            </div>
          </div>
          <div className="mt-6 text-[13px] text-muted">src/App.jsx</div>
          <pre className="builder-code mt-1.5" aria-live="off">
            {(Object.keys(TAG) as Part[]).map((id) => (
              <code key={id} className={cx(sel === id && "is-on")}>
                {`<${TAG[id].tag} style={{ fontSize: ${parts[id].size}, ${id === "button" ? "background" : "color"}: "${parts[id].color}" }}>\n  ${parts[id].text}\n</${TAG[id].tag}>`}
              </code>
            ))}
          </pre>
        </div>
      </div>

      <dl className="mt-14 grid gap-x-12 gap-y-9 sm:grid-cols-3">
        {(
          [
            ["It checks its own work", "After every change, Spark compiles and runs the site. Errors go back to the agent, which fixes them before it says it's done."],
            ["It's your code", "Plain HTML or React, in a folder you choose. Edit it in any other program and the preview follows."],
            ["It runs real projects", "Start a Vite or Next.js dev server from the Processes drawer and click around in that instead."],
          ] as const
        ).map(([t, d]) => (
          <div key={t}>
            <dt className="text-[17px] font-semibold">{t}</dt>
            <dd className="mt-1.5 text-[15px] leading-relaxed text-muted">{d}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
