/* The co-creator: a chat that knows the open files, and the feed of everything it changed,
   each step with its own undo. */

import { useEffect, useMemo, useState } from "react";
import { KIND_NAME } from "@/core/cowork/types";
import { openFile, undoStep, useCowork, type FeedStep } from "@/state/cowork";
import { useShallow } from "zustand/react/shallow";
import { useStore } from "@/state/store";
import { ChatArea } from "../chat/ChatArea";
import { Thread } from "../chat/Thread";
import { Composer } from "../Composer";
import { IconPlus, IconUndo, IconX } from "../icons";
import { Select } from "../pickers";
import { cx } from "../primitives";
import { KindIcon, timeAgo } from "./kind";

export function Partner() {
  const [tab, setTab] = useState<"chat" | "feed">("chat");
  const feed = useCowork((s) => s.feed);
  const steps = feed.filter((x) => x.before !== x.after);
  const working = useStore((s) => !!s.running && s.sessions.find((x) => x.id === s.running)?.partner === true);
  const [seen, setSeen] = useState(steps.length);
  useEffect(() => {
    if (tab === "feed") setSeen(steps.length);
  }, [tab, steps.length]);

  return (
    <aside className="cw-drawer flex w-[380px] min-w-[320px] max-w-[42vw] flex-none flex-col border-l border-line bg-surface" aria-label="Co-creator">
      <div className="flex h-11 flex-none items-center gap-2 border-b border-line px-3">
        <span className={cx("cw-partner-mark grid size-6 place-items-center rounded-md", working && "cw-live")} aria-hidden="true">
          <svg width="13" height="13" viewBox="0 0 24 24">
            <path d="M13 2 4.5 14H11l-1 8 8.5-12H12l1-8z" fill="currentColor" />
          </svg>
        </span>
        <div className="flex gap-0.5 rounded-lg border border-line bg-bg p-0.5" role="tablist">
          {(
            [
              ["chat", "Chat"],
              ["feed", "Actions"],
            ] as const
          ).map(([k, label]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cx("relative h-6 rounded-md px-2.5 text-[12px] transition-colors", tab === k ? "bg-raised text-fg" : "text-faint hover:text-muted")}>
              {label}
              {k === "feed" && steps.length > seen && <span className="absolute -right-0.5 -top-0.5 size-1.5 rounded-full bg-spark" />}
            </button>
          ))}
        </div>
        <span className="ml-1 truncate text-[11.5px] text-faint">{working ? "Working in your files…" : ""}</span>
        <button onClick={() => useCowork.setState({ drawer: false })} className="ml-auto grid size-7 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg" aria-label="Hide the co-creator" title="Hide">
          <IconX size={14} />
        </button>
      </div>
      {tab === "chat" && <Threads />}
      {tab === "chat" ? (
        <ChatArea dock={<Composer partner />}>
          <Thread empty={<Welcome />} />
        </ChatArea>
      ) : (
        <Feed steps={steps} />
      )}
    </aside>
  );
}

/** one conversation per task or app (a SpeedMail thread, a Motion thread…), each with its own history */
function Threads() {
  // zustand 5: a new array on every read would re-render forever, so compare item by item
  const threads = useStore(useShallow((s) => s.sessions.filter((x) => x.partner && !x.buddy)));
  const activeId = useStore((s) => s.activeId);
  const runningId = useStore((s) => s.running);
  const sorted = useMemo(() => [...threads].sort((a, b) => b.updatedAt - a.updatedAt), [threads]);
  const current = threads.find((t) => t.id === activeId);
  const blank = !!current && !current.messages.length;
  return (
    <div className="flex flex-none items-center gap-1.5 border-b border-line px-3 py-2">
      <div className="min-w-0 flex-1">
        <Select
          size="sm"
          value={activeId}
          ariaLabel="Co-creator conversation"
          searchable={sorted.length > 8}
          onChange={(id) => useStore.getState().selectSession(id)}
          options={sorted.map((t) => ({
            value: t.id,
            label: t.title === "Spark Cowork partner" ? "First chat" : t.title || "New chat",
            text: t.title,
            hint: `${t.id === runningId ? "Working · " : ""}${t.messages.length ? `${Math.ceil(t.messages.length / 2)} ${t.messages.length > 2 ? "messages" : "message"} · ` : ""}${timeAgo(t.updatedAt)}`,
          }))}
        />
      </div>
      <button
        onClick={() => useStore.getState().newPartnerChat()}
        disabled={blank}
        className="flex h-8 flex-none items-center gap-1 rounded-lg border border-line-strong px-2.5 text-[12px] text-muted transition-colors hover:border-tint/25 hover:text-fg disabled:cursor-default disabled:opacity-45"
        title={blank ? "This chat is still empty" : "Start a separate conversation, for another task or app"}
      >
        <IconPlus size={13} />
        New chat
      </button>
    </div>
  );
}

const IDEAS: [string, string][] = [
  ["Draft a document", "Write a one-page project brief for a community garden, with goals, a timeline table and a budget callout."],
  ["Build a deck", "Turn the open document into a 6-slide presentation with a clean theme, speaker notes and smooth transitions."],
  ["Make a spreadsheet", "Create a monthly budget spreadsheet with categories, planned vs. actual, totals, a % used column and a bar chart."],
  ["Review my writing", "Do a spelling and grammar pass on the open document as tracked changes, and leave margin comments where the argument is weak."],
];

function Welcome() {
  const send = useStore((s) => s.send);
  const active = useCowork((s) => (s.active ? s.files[s.active] : undefined));
  return (
    <div className="px-1 pb-4 pt-3">
      <div className="text-[15px] font-semibold tracking-tight">Your co-creator</div>
      <p className="mt-1 text-[12.5px] leading-relaxed text-faint">
        It works right inside your files: you see a marker where it's editing, every change lands in Actions with its own undo, and edits it suggests wait for <kbd className="cw-kbd">Tab</kbd> or <kbd className="cw-kbd">Esc</kbd>.
        {active ? ` It can see “${active.title}”.` : ""}
      </p>
      <div className="mt-3 grid gap-1.5">
        {IDEAS.map(([t, prompt]) => (
          <button key={t} onClick={() => void send(prompt, [])} className="rounded-lg border border-line bg-raised/60 px-3 py-2 text-left transition-colors hover:border-line-strong hover:bg-hover">
            <div className="text-[12.5px] font-medium">{t}</div>
            <div className="mt-0.5 line-clamp-2 text-[11.5px] text-faint">{prompt}</div>
          </button>
        ))}
      </div>
    </div>
  );
}

function Feed({ steps }: { steps: FeedStep[] }) {
  const files = useCowork((s) => s.files);
  const active = useCowork((s) => s.active);
  const toast = useStore((s) => s.toast);
  const [only, setOnly] = useState(false);
  const list = useMemo(() => [...steps].reverse().filter((x) => !only || x.file === active), [steps, only, active]);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 px-3 py-2 text-[11.5px] text-faint">
        <span>{steps.length} change{steps.length === 1 ? "" : "s"} this session</span>
        {active && (
          <label className="ml-auto flex items-center gap-1.5">
            <input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} className="accent-current" />
            This file only
          </label>
        )}
      </div>
      <ol className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {list.length === 0 && <li className="px-2 py-8 text-center text-[12.5px] text-faint">Changes made by you and Spark show up here, each with an undo.</li>}
        {list.map((x) => {
          const f = files[x.file];
          return (
            <li key={x.id} className={cx("group mb-1 rounded-lg border border-transparent px-2.5 py-2 hover:border-line hover:bg-raised/50", x.undone && "opacity-55")}>
              <div className="flex items-start gap-2">
                <span className={cx("mt-0.5 grid size-5 flex-none place-items-center rounded text-[10px] font-semibold", x.by === "spark" ? "cw-partner-mark" : "bg-hover text-muted")}>{x.by === "spark" ? "S" : "Y"}</span>
                <button
                  className="min-w-0 flex-1 text-left"
                  onClick={() => {
                    if (!f) return;
                    openFile(f.id);
                    if (x.target) useCowork.setState({ cursor: { file: f.id, target: x.target, label: x.label, at: Date.now() } });
                  }}
                >
                  <div className={cx("text-[12.5px] text-fg", x.undone && "line-through")}>{x.label}</div>
                  <div className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-faint">
                    {f && <KindIcon kind={f.kind} size={11} />}
                    {f ? f.title : "A deleted file"} · {timeAgo(x.at)}
                    {f ? ` · ${KIND_NAME[f.kind]}` : ""}
                  </div>
                </button>
                {!x.undone && f && (
                  <button
                    onClick={() => {
                      const r = undoStep(x.id);
                      if (r.ok) toast(r.kept ? `Undone. ${r.kept} part${r.kept === 1 ? " was" : "s were"} changed again since, so ${r.kept === 1 ? "it stays" : "they stay"}.` : "Undone.", "success");
                    }}
                    className="flex h-6 flex-none items-center gap-1 rounded-md border border-line px-2 text-[11px] text-muted opacity-0 transition-opacity hover:text-fg group-hover:opacity-100 focus:opacity-100"
                    title="Undo just this step"
                  >
                    <IconUndo size={11} /> Undo
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
