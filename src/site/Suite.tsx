/* The Spark Cowork Suite (new in 7.0): six apps that share one co-creator. */

import { useState } from "react";
import type { CoworkKind } from "@/core/cowork/types";
import { KIND_COLOR, KindIcon } from "@/ui/cowork/kind";
import { cx } from "@/ui/primitives";

const APPS: { kind: CoworkKind; name: string; line: string; spark: string[] }[] = [
  { kind: "doc", name: "Spark Docs", line: "Documents with tables, callouts, comments and page setup. Export to Word, PDF or Markdown.", spark: ["Writes a first draft from a sentence", "Fixes spelling and tone as tracked changes you accept one by one", "Leaves margin comments where an argument is thin"] },
  { kind: "slides", name: "Spark Slides", line: "Decks with smart layouts, themes, speaker notes and Morph transitions. Present right from the app.", spark: ["Turns a document into a deck", "Restyles every slide in one go", "Adds charts, icons and transitions"] },
  { kind: "sheet", name: "Spark Sheets", line: "Spreadsheets with real formulas, formatting, charts and Excel export.", spark: ["Builds a budget or tracker with formulas", "Finds totals, trends and outliers", "Charts a range in the style you ask for"] },
  { kind: "motion", name: "Spark Motion", line: "A 2D animation studio: shapes, arrows, counters, charts and moving text on a keyframe timeline with easing curves.", spark: ["Animates an explainer from a few lines of text", "Puts a live Motion frame in a deck or document, playing in the slideshow", "Turns key moments into Morph slides, or exports .webm and .gif"] },
  { kind: "mail", name: "Spark SpeedMail", line: "A fast, keyboard-first mailbox. Use Spark Mail straight away, or connect Gmail. J and K move, E archives, R replies.", spark: ["Summarises a long thread in four lines", "Drafts a reply from your open Docs and Sheets. You press Send", "Turns action items into a checklist or a board"] },
  { kind: "canvas", name: "Spark Canvas", line: "An endless whiteboard with sticky notes, cards, shapes, frames, a pen, and arrows that route around things.", spark: ["Draws mind maps, user flows and system architectures", "Sorts a pile of sticky notes into themes", "Turns a board into a Doc outline, a deck, or a build prompt for Code"] },
];

const NEW: [string, string][] = [
  ["Spark Motion", "Keyframe animation with live frames in Slides and Docs, Morph export, .webm and .gif."],
  ["Spark SpeedMail", "A mailbox that works without setup, with Gmail sync and read-only IMAP in the desktop app. Spark only ever drafts."],
  ["Spark Canvas", "An endless whiteboard that turns into documents, decks and Code prompts."],
  ["Same token cost in Chat and Code", "The Cowork tools load only inside Spark Cowork, so other chats send nothing extra."],
];

export function Suite() {
  const [pick, setPick] = useState<CoworkKind>("motion");
  const app = APPS.find((a) => a.kind === pick) ?? APPS[0];
  return (
    <section id="suite" className="site-section">
      <h2 className="site-h2 max-w-[16ch]">Spark Cowork Suite</h2>
      <p className="mt-6 max-w-[56ch] text-[18px] leading-[1.55] text-muted">
        Six apps with one co-creator that works right inside your files. You see a marker where it's editing, and every change it makes has its own undo.
      </p>

      <div className="mt-12 grid gap-8 lg:grid-cols-[minmax(0,320px)_1fr]">
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-1" role="tablist" aria-label="Spark Cowork apps">
          {APPS.map((a) => (
            <button
              key={a.kind}
              role="tab"
              aria-selected={pick === a.kind}
              onClick={() => setPick(a.kind)}
              className={cx("flex items-center gap-3 rounded-2xl px-4 py-3 text-left text-[16px] transition-colors", pick === a.kind ? "bg-hover font-semibold text-fg" : "text-muted hover:text-fg")}
              style={pick === a.kind ? { boxShadow: `inset 3px 0 0 ${KIND_COLOR[a.kind]}` } : undefined}
            >
              <KindIcon kind={a.kind} size={22} />
              {a.name}
            </button>
          ))}
        </div>

        <div className="site-glass p-7 sm:p-9" role="tabpanel" aria-label={app.name}>
          <div className="flex items-center gap-3">
            <KindIcon kind={app.kind} size={34} />
            <h3 className="site-h3">{app.name}</h3>
          </div>
          <p className="mt-4 max-w-[58ch] text-[16.5px] leading-relaxed text-muted">{app.line}</p>
          <div className="mt-7 text-[14px] font-medium" style={{ color: KIND_COLOR[app.kind] }}>
            Ask Spark to
          </div>
          <ul className="mt-3 space-y-2.5">
            {app.spark.map((s) => (
              <li key={s} className="flex gap-3 text-[16px] leading-snug">
                <span className="mt-[9px] size-1.5 flex-none rounded-full" style={{ background: KIND_COLOR[app.kind] }} />
                {s}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="mt-20 grid gap-x-16 gap-y-8 lg:grid-cols-[minmax(0,320px)_1fr]">
        <div>
          <div className="text-[19px] font-semibold tracking-[-0.01em]">New in 7.0</div>
          <p className="mt-2 text-[15px] text-muted">Download it below, or choose Update in the app.</p>
        </div>
        <dl className="grid gap-x-12 gap-y-7 sm:grid-cols-2">
          {NEW.map(([t, d]) => (
            <div key={t}>
              <dt className="text-[17px] font-semibold">{t}</dt>
              <dd className="mt-1.5 text-[15.5px] leading-relaxed text-muted">{d}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
