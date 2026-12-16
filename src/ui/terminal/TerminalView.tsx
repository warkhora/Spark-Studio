/* Commands, one after another: what they printed, how they ended, what they changed. */

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { parseAnsi, plainText, type Seg } from "@/core/ansi";
import { desktop } from "@/core/platform";
import { useBuilder } from "@/state/builder";
import { useStore } from "@/state/store";
import { cwdOf, placeKey, tailOf, useTerminal, type FileChange, type Run } from "@/state/terminal";
import { BrandLogo } from "../BrandLogo";
import { askSpark } from "../builder/ask";
import { DiffView } from "../chat/blocks";
import { IconChevronDown, IconCopy, IconDesktop, IconLink, IconRefresh, IconStop } from "../icons";
import { cx } from "../primitives";
import { useSuggestions } from "./ProcessesView";

const TAIL = 24;
const MOST = 3000;

const askToFix = (r: Run) => askSpark(`This command failed in the terminal. Find out why and fix it.\n\n\`\`\`\n${r.cwd}> ${r.command}\n${tailOf(r)}\n\`\`\`\nExit code: ${r.exitCode ?? "none"}`);

/** ~/projects/site */
function short(path: string, home?: string) {
  const p = home && path.toLowerCase().startsWith(home.toLowerCase()) ? `~${path.slice(home.length)}` : path;
  const parts = p.split(/[\\/]/);
  return parts.length > 4 ? `${parts[0]}${p.includes("\\") ? "\\" : "/"}…${p.includes("\\") ? "\\" : "/"}${parts.slice(-2).join(p.includes("\\") ? "\\" : "/")}` : p;
}

const seconds = (ms: number) => (ms < 950 ? `${Math.max(0.1, ms / 1000).toFixed(1)} s` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);

export function TerminalView() {
  const sid = useStore((s) => s.activeId);
  const all = useTerminal((s) => s.runs);
  const runs = useMemo(() => all.filter((r) => r.sid === sid), [all, sid]);
  const home = useTerminal((s) => s.shells?.home);
  const suggestions = useSuggestions();
  const run = useTerminal((s) => s.run);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const pinned = useRef(true);

  useLayoutEffect(() => {
    if (pinned.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [runs]);

  return (
    <div
      className="flex min-h-0 flex-1 flex-col bg-bg"
      onClick={() => {
        // a click anywhere types, unless text was being selected
        if (!window.getSelection()?.toString()) input.current?.focus();
      }}
    >
      <div
        ref={box}
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 32;
        }}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        {!runs.length && (
          <div className="px-4 py-3.5 text-[12.5px] leading-relaxed text-faint">
            Run commands here. Start with <span className="font-mono text-muted">#</span> to ask Spark instead. Commands Spark runs for you show up here too.
            {suggestions.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1">
                {suggestions.map((c) => (
                  <button key={c} onClick={() => void run(c)} className="font-mono text-[12px] text-muted underline decoration-line-strong underline-offset-4 hover:text-fg">
                    {c}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {runs.map((r, i) => (
          <RunBlock key={r.id} r={r} folder={runs[i - 1]?.cwd === r.cwd ? null : short(r.cwd, home)} />
        ))}
      </div>
      <Prompt inputRef={input} runs={runs} home={home} sid={sid} onRun={() => (pinned.current = true)} />
    </div>
  );
}

/* ---------------- one command ---------------- */

const RunBlock = memo(function RunBlock({ r, folder }: { r: Run; folder: string | null }) {
  const run = useTerminal((s) => s.run);
  const stop = useTerminal((s) => s.stop);
  const busy = useStore((s) => !!s.running);
  const failed = r.status === "failed";
  return (
    <article className="group/run border-b border-line px-4 py-2 last:border-0" onClick={(e) => window.getSelection()?.toString() && e.stopPropagation()}>
      {folder && <div className="pb-0.5 text-[11.5px] text-dim" title={r.cwd}>{folder}</div>}
      <div className="flex items-start gap-2.5">
        <span className="grid h-[20px] w-3 flex-none place-items-center">
          {r.status === "running" ? <span className="step-dot !size-3" data-s="in_progress" /> : r.by === "spark" ? <BrandLogo variant="studio" size={13} /> : <span className={cx("font-mono text-[12px]", failed ? "text-bad" : "text-dim")}>❯</span>}
        </span>
        <code className="min-w-0 flex-1 whitespace-pre-wrap break-words font-mono text-[12.5px] leading-[20px] text-fg" title={r.by === "spark" ? "Run by Spark" : undefined}>
          {r.command}
        </code>
        <span className="flex flex-none items-center gap-1 text-[11.5px] text-dim">
          {r.status === "running" ? (
            r.by === "you" && (
              <Act label="Stop" onClick={() => stop(r.id)}>
                <IconStop size={12} />
              </Act>
            )
          ) : (
            <span className="flex opacity-0 transition-opacity group-focus-within/run:opacity-100 group-hover/run:opacity-100">
              {r.text && (
                <Act label="Copy the output" onClick={() => void navigator.clipboard.writeText(plainText(r.text)).catch(() => undefined)}>
                  <IconCopy size={13} />
                </Act>
              )}
              <Act label="Run again" onClick={() => void run(r.command)}>
                <IconRefresh size={13} />
              </Act>
            </span>
          )}
          {r.endedAt && r.endedAt - r.startedAt > 100 && <span className="tabular-nums">{seconds(r.endedAt - r.startedAt)}</span>}
        </span>
      </div>
      <div className="pl-[22px]">
        <Output r={r} />
        {r.status === "running" && r.url && (
          <div className="flex gap-4 pt-1.5 text-[12px]">
            {desktop && (
              <LinkButton onClick={() => (useBuilder.getState().showServer(r.sid, r.url!), useStore.getState().openPreview())}>
                <IconDesktop size={13} /> Show in the builder
              </LinkButton>
            )}
            <LinkButton onClick={() => (desktop ? void desktop.openExternal(r.url!) : window.open(r.url!, "_blank", "noopener"))}>
              <IconLink size={13} /> Open {r.url.replace(/^https?:\/\//, "")}
            </LinkButton>
          </div>
        )}
        {(failed || r.status === "stopped") && (
          <div className="flex items-center gap-4 pt-1 text-[12px]">
            <span className={failed ? "text-bad-fg" : "text-faint"}>{r.status === "stopped" ? "Stopped" : r.exitCode != null && r.exitCode >= 0 ? `Failed with exit code ${r.exitCode}` : "Failed"}</span>
            {failed && r.by === "you" && !busy && <LinkButton onClick={() => askToFix(r)}>Ask Spark to fix it</LinkButton>}
          </div>
        )}
        {r.changes.length > 0 && <Changes list={r.changes} />}
      </div>
    </article>
  );
});

function Act({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} aria-label={label} title={label} className="grid size-5 place-items-center rounded text-faint hover:bg-hover hover:text-fg">
      {children}
    </button>
  );
}

function LinkButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className="flex items-center gap-1.5 text-muted underline decoration-line-strong underline-offset-4 hover:text-fg">
      {children}
    </button>
  );
}

function Output({ r }: { r: Run }) {
  const [all, setAll] = useState(false);
  const lines = useMemo(() => parseAnsi(r.text), [r.text]);
  if (!lines.length) return null;
  const most = all ? MOST : r.status === "running" ? 200 : lines.length > TAIL + 6 ? TAIL : MOST;
  const hidden = Math.max(0, lines.length - most);
  return (
    <div className="select-text font-mono text-[12px] leading-[1.55] text-muted">
      {hidden > 0 && !all && (
        <button onClick={() => setAll(true)} className="block py-0.5 font-sans text-[12px] text-faint underline decoration-line-strong underline-offset-4 hover:text-fg">
          Show all {lines.length} lines
        </button>
      )}
      {lines.slice(hidden).map((l, i) => (
        <Line key={hidden + i} segs={l} />
      ))}
    </div>
  );
}

const Line = memo(function Line({ segs }: { segs: Seg[] }) {
  return (
    <div className="min-h-[1.55em] whitespace-pre-wrap break-words">
      {segs.map((s, i) => {
        const named = s.c && /^\d+$/.test(s.c);
        return s.c || s.bold || s.dim || s.under ? (
          <span key={i} className={cx(named && `ansi-${s.c}`, s.bold && "font-semibold", s.dim && "opacity-60", s.under && "underline")} style={s.c && !named ? { color: `color-mix(in oklab, ${s.c} 75%, var(--color-fg))` } : undefined}>
            {s.t}
          </span>
        ) : (
          s.t
        );
      })}
    </div>
  );
}, sameLine);

function sameLine(a: { segs: Seg[] }, b: { segs: Seg[] }) {
  return a.segs.length === b.segs.length && a.segs.every((s, i) => s.t === b.segs[i].t && s.c === b.segs[i].c && s.bold === b.segs[i].bold && s.dim === b.segs[i].dim);
}

/* ---------------- what it changed ---------------- */

const OP = { added: "new", changed: "", removed: "removed" } as const;

function Changes({ list }: { list: FileChange[] }) {
  const [open, setOpen] = useState(list.length <= 4);
  const [file, setFile] = useState<string | null>(null);
  const plus = list.reduce((n, c) => n + c.plus, 0);
  const minus = list.reduce((n, c) => n + c.minus, 0);
  return (
    <div className="mt-1.5 text-[12px]">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex items-center gap-2 py-0.5 text-muted hover:text-fg">
        <IconChevronDown size={12} className={cx("text-dim transition-transform", !open && "-rotate-90")} />
        {list.length === 1 ? "1 file changed" : `${list.length} files changed`}
        <Count plus={plus} minus={minus} />
      </button>
      {open && (
        <ul className="pl-5">
          {list.map((c) => (
            <li key={c.path}>
              <button onClick={() => setFile(file === c.path ? null : c.path)} aria-expanded={file === c.path} className="flex max-w-full items-center gap-2 py-0.5 text-left text-muted hover:text-fg">
                <span className="truncate font-mono text-[12px]">{c.path}</span>
                {OP[c.op] && <span className="flex-none text-dim">{OP[c.op]}</span>}
                <Count plus={c.plus} minus={c.minus} />
              </button>
              {file === c.path && (
                <div className="pb-2 pt-1">
                  <DiffView lines={c.diff.split("\n")} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const Count = ({ plus, minus }: { plus: number; minus: number }) => (
  <span className="flex flex-none gap-1.5 font-mono text-[11.5px] tabular-nums">
    {plus > 0 && <span className="diff-add-fg">+{plus}</span>}
    {minus > 0 && <span className="diff-del-fg">−{minus}</span>}
  </span>
);

/* ---------------- the prompt ---------------- */

function Prompt({ inputRef, runs, home, sid, onRun }: { inputRef: React.RefObject<HTMLInputElement | null>; runs: Run[]; home?: string; sid: string; onRun: () => void }) {
  const run = useTerminal((s) => s.run);
  const stop = useTerminal((s) => s.stop);
  const send = useTerminal((s) => s.input);
  const patch = useTerminal((s) => s.patch);
  const history = useTerminal((s) => s.history);
  const clear = useTerminal((s) => s.clear);
  // re-read where we are when any of these changes
  useTerminal((s) => s.cwd[placeKey(sid)]);
  useStore((s) => s.disk.owner === sid && s.disk.name);
  useStore((s) => s.bridge.cwd);
  const [text, setText] = useState("");
  const [at, setAt] = useState<number | null>(null);
  const front = runs.find((r) => r.by === "you" && r.status === "running" && !r.background);
  const cwd = cwdOf(sid);
  const ghost = useMemo(() => (text && !front && !text.startsWith("#") ? ([...history].reverse().find((h) => h.startsWith(text) && h !== text) ?? "") : ""), [text, history, front]);

  useEffect(() => inputRef.current?.focus(), [inputRef, sid]);

  const enter = () => {
    onRun();
    setAt(null);
    if (front) {
      send(front.id, `${text}\n`);
      return setText("");
    }
    if (!text.trim()) return;
    if (text.startsWith("#")) {
      const q = text.slice(1).trim();
      const last = [...runs].reverse().find((r) => r.status !== "running");
      if (q) askSpark(last ? `${q}\n\nThe last command in the terminal:\n\`\`\`\n${last.cwd}> ${last.command}\n${tailOf(last, 40)}\n\`\`\`` : q);
    } else void run(text);
    setText("");
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    const end = el.selectionStart === text.length && el.selectionEnd === text.length;
    if (e.key === "Enter") enter();
    else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      if (!history.length) return;
      e.preventDefault();
      const next = e.key === "ArrowUp" ? Math.max(0, (at ?? history.length) - 1) : (at ?? history.length) + 1;
      setAt(next >= history.length ? null : next);
      setText(history[next] ?? "");
    } else if (ghost && end && (e.key === "ArrowRight" || e.key === "Tab") && !e.shiftKey) {
      e.preventDefault();
      setText(ghost);
    } else if (e.ctrlKey && e.key.toLowerCase() === "c" && el.selectionStart === el.selectionEnd && !window.getSelection()?.toString()) {
      e.preventDefault();
      if (front) stop(front.id);
      else setText("");
    } else if (e.ctrlKey && e.key.toLowerCase() === "l") {
      e.preventDefault();
      clear(sid);
    }
  };

  return (
    <div className="flex h-10 flex-none items-center gap-2.5 border-t border-line px-4">
      <span className="max-w-[40%] flex-none truncate text-[12px] text-faint" title={cwd}>
        {front ? front.command : short(cwd, home)}
      </span>
      <span className="font-mono text-[12.5px] text-spark" aria-hidden>
        ❯
      </span>
      <div className="relative min-w-0 flex-1 font-mono text-[12.5px]">
        {ghost && (
          <span className="pointer-events-none absolute inset-0 flex items-center overflow-hidden whitespace-pre text-dim" aria-hidden>
            <span className="invisible">{text}</span>
            {ghost.slice(text.length)}
          </span>
        )}
        <input
          ref={inputRef}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setAt(null);
          }}
          onKeyDown={onKey}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          aria-label={front ? `Type to ${front.command}` : "Command"}
          placeholder={front ? "Running. Type to answer it, Ctrl+C stops it." : ""}
          className="relative w-full bg-transparent text-fg outline-none placeholder:font-sans placeholder:text-dim"
        />
      </div>
      {front && (
        <button onClick={() => patch(front.id, { background: true })} className="flex-none text-[12px] text-muted underline decoration-line-strong underline-offset-4 hover:text-fg" title="It keeps running, and you can run something else">
          Keep in background
        </button>
      )}
    </div>
  );
}
