import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { supportsVision } from "@/core/models";
import type { Attachment } from "@/core/types";
import { desktop } from "@/core/platform";
import { mention, mentionAt, suggest } from "@/core/workspace/mentions";
import { useCompose } from "@/state/compose";
import { useQueue } from "@/state/queue";
import { selectModel, useActiveSession, useSessionDisk, useStore } from "@/state/store";
import { FolderMenu, ModelPill, ModePill, SearchToggle, SubagentsToggle } from "./ComposerControls";
import { ComposerDock, MentionMenu } from "./ComposerDock";
import { ComparePill, ContextMeter, SlashMenu, useSlashItems, type SlashItem } from "./ComposerExtras";
import { IconBug, IconColumns, IconDesktop, IconFile, IconImage, IconPlus, IconSend, IconStop, IconTarget, IconTerminal, IconUsers, IconX } from "./icons";
import { EffortPill } from "./EffortPill";
import { GhosthandToggle } from "./GhosthandToggle";
import { GoalBar, GoalToggle, PersistBar, TestToggle } from "./GoalBar";
import { WorktreeNote } from "./WorktreeNote";
import { ToolsMenu } from "./ToolsMenu";
import { UsagePill } from "./UsagePill";
import { ConfirmDialog, cx, PopoverPanel, useDismiss } from "./primitives";

const uid = () => Math.random().toString(36).slice(2, 10);
const TEXT_LIKE = /^text\/|json|xml|javascript|typescript|yaml|toml|csv|svg|x-sh|markdown/;
const TEXT_EXT = /\.(md|txt|json|js|jsx|ts|tsx|css|scss|html|htm|py|rb|go|rs|java|kt|c|h|cpp|cs|php|sh|yml|yaml|toml|csv|sql|svg|xml|ini|env\.example|vue|svelte)$/i;

async function readAttachment(file: File): Promise<Attachment | string> {
  const base = { id: uid(), name: file.name, mime: file.type || "application/octet-stream", size: file.size };
  if (file.type.startsWith("image/")) {
    if (file.size > 8 * 1024 * 1024) return `${file.name} is larger than 8 MB.`;
    const dataUrl = await new Promise<string>((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.onerror = () => rej(r.error);
      r.readAsDataURL(file);
    });
    return { ...base, kind: "image", dataUrl };
  }
  if (TEXT_LIKE.test(file.type) || TEXT_EXT.test(file.name)) {
    if (file.size > 400_000) return `${file.name} is too large to inline (max 400 KB of text).`;
    return { ...base, kind: "text", text: await file.text() };
  }
  return { ...base, kind: "binary" };
}

/** a conversation that's also open in the terminal */
function TerminalNote() {
  const session = useActiveSession();
  const disk = useSessionDisk();
  const connect = useStore((s) => s.connectPath);
  const t = session.terminal!;
  if (!t.running && (disk.connected || !t.cwd)) return null;
  const join = async () => {
    const f = await desktop?.sharedFolder(session.id).catch(() => null);
    if (f) await connect(f.path);
  };
  return (
    <div className="mx-auto flex w-full max-w-[760px] items-center gap-2 px-3 pb-1.5 text-[12.5px] text-faint">
      {t.running ? <span className="step-dot !size-3 flex-none" data-s="in_progress" /> : <IconTerminal size={13} className="flex-none" />}
      <span className="min-w-0 truncate" title={t.cwd ?? undefined}>
        {t.running ? "Running in your terminal" : "From your terminal"}
        {t.cwd && `, in ${t.cwd}`}
      </span>
      {!t.running && !disk.connected && (
        <button onClick={() => void join()} className="flex-none text-muted underline decoration-line-strong underline-offset-4 hover:text-fg">
          Connect this folder
        </button>
      )}
    </div>
  );
}

/** `partner`: the narrow Spark Cowork drawer, with only what makes sense there */
export function Composer({ partner = false }: { partner?: boolean } = {}) {
  const session = useActiveSession();
  const running = useStore((s) => s.running === s.activeId);
  const anyRunning = useStore((s) => !!s.running);
  const send = useStore((s) => s.send);
  const stop = useStore((s) => s.stop);
  const toast = useStore((s) => s.toast);
  const cfg = useStore((s) => s.settings.providers[s.settings.provider]);
  const model = useStore(selectModel);
  const compareOn = useStore((s) => s.compareOn);
  const confirm = useStore((s) => s.confirm);
  const setConfirm = useStore((s) => s.setConfirm);
  const clearHistory = useStore((s) => s.clearHistory);

  const [text, setText] = useState("");
  const [atts, setAtts] = useState<Attachment[]>([]);
  const [menu, setMenu] = useState(false);
  const [drag, setDrag] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const imgInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const slashItems = useSlashItems(text);
  const [slashIdx, setSlashIdx] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState<string | null>(null);
  const showSlash = !!slashItems && slashDismissed !== text;
  useEffect(() => setSlashIdx(0), [text]);

  // @file, @folder
  const files = useStore((s) => s.files);
  const [cursor, setCursor] = useState(0);
  const at = mentionAt(text, cursor);
  const paths = useMemo(() => (at ? suggest(at.query, Object.keys(files), 9) : []), [at?.query, files]); // eslint-disable-line react-hooks/exhaustive-deps
  const [mentionIdx, setMentionIdx] = useState(0);
  const [mentionDismissed, setMentionDismissed] = useState(-1);
  const showMentions = !!at && paths.length > 0 && mentionDismissed !== at.start;
  useEffect(() => setMentionIdx(0), [at?.query]);
  const pickMention = (path: string) => {
    if (!at) return;
    // a folder can be looked into further
    const put = path.endsWith("/") && !/\s/.test(path) ? `@${path}` : `${mention(path)} `;
    const next = text.slice(0, at.start) + put + text.slice(cursor);
    const to = at.start + put.length;
    setText(next);
    setCursor(to);
    requestAnimationFrame(() => {
      ta.current?.focus();
      ta.current?.setSelectionRange(to, to);
      setCursor(to);
    });
  };

  const vision = supportsVision(model, cfg);

  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, 260)}px`;
  }, [text]);

  useEffect(() => {
    ta.current?.focus();
  }, [session.id]);

  useDismiss(menu, menuRef, () => setMenu(false));

  // text from elsewhere (the Browser panel, the builder…)
  const pending = useCompose((s) => s.pending);
  useEffect(() => {
    if (!pending) return;
    useCompose.getState().take();
    setText((t) => (pending.replace || !t.trim() ? pending.text : `${t.replace(/\s+$/, "")}
${pending.text}`));
    ta.current?.focus();
  }, [pending]);

  const addFiles = async (files: FileList | File[]) => {
    const list = Array.from(files).slice(0, 10);
    const results = await Promise.all(list.map(readAttachment));
    const ok = results.filter((r): r is Attachment => typeof r !== "string");
    results.filter((r): r is string => typeof r === "string").forEach((e) => toast(e, "error"));
    setAtts((a) => [...a, ...ok].slice(0, 10));
  };

  // while Spark works, what's sent waits for its turn
  const submit = () => {
    if (!text.trim() && !atts.length) return;
    if (anyRunning && session.buddy && !running) return;
    const t = text;
    const a = atts;
    setText("");
    setAtts([]);
    void send(t, a);
  };

  const pickSlash = (it: SlashItem) => {
    if (it.instant) {
      setText("");
      void send(`/${it.name}`, []);
    } else {
      setText(`/${it.name} `);
      ta.current?.focus();
    }
  };

  const onPaste = (e: ClipboardEvent) => {
    const imgs = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
    if (imgs.length) {
      e.preventDefault();
      void addFiles(imgs);
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    if (e.dataTransfer.files.length) void addFiles(e.dataTransfer.files);
  };

  const waits = useQueue((s) => s.items[session.id]?.length);
  const placeholder = running && !session.buddy
    ? waits
      ? "Add another message…"
      : "Write the next message. It's sent when Spark is done."
    : compareOn
    ? "Ask both models — answers stream side by side…"
    : session.pendingAsk
    ? "Answer the question above, or type your own reply…"
    : partner
    ? "Ask your co-creator to write, design or analyze…"
    : { code: "Describe a change, a bug, or something to build…", cowork: "Describe a task to plan and carry out…", chat: "Ask anything — type / for commands and skills" }[session.mode];

  return (
    <div className={partner ? "px-3 pb-3" : "px-5 pb-3"}>
      {session.terminal && <TerminalNote />}
      {session.worktree && !partner && <WorktreeNote />}
      <ComposerDock sid={session.id} />
      <div
        data-flip
        className={cx(
          "composer glass relative mx-auto w-full max-w-[760px] rounded-2xl border bg-surface transition-colors duration-200",
          drag ? "border-tint/40" : "border-line-strong focus-within:border-tint/25"
        )}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
      >
        {!partner && <GoalBar />}
        {!partner && <PersistBar />}
        {atts.length > 0 && (
          <div className="flex flex-wrap gap-2 px-3 pt-3">
            {atts.map((a) => (
              <div key={a.id} className="group relative">
                {a.kind === "image" ? (
                  <img src={a.dataUrl} alt={a.name} className={cx("h-14 w-14 rounded-lg border object-cover", vision ? "border-line" : "border-warn/50 opacity-60")} title={vision ? a.name : `${a.name} — the selected model can't read images`} />
                ) : (
                  <div className="flex h-14 max-w-[180px] items-center gap-2 rounded-lg border border-line bg-raised px-3">
                    <IconFile size={15} className="text-faint flex-none" />
                    <div className="min-w-0">
                      <div className="truncate text-[12px]">{a.name}</div>
                      <div className="text-[10.5px] text-faint">{a.kind === "text" ? "text" : "binary · name only"}</div>
                    </div>
                  </div>
                )}
                <button
                  onClick={() => setAtts((x) => x.filter((y) => y.id !== a.id))}
                  className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full border border-line-strong bg-raised text-muted opacity-0 group-hover:opacity-100 hover:text-fg"
                  aria-label={`Remove ${a.name}`}
                >
                  <IconX size={11} />
                </button>
              </div>
            ))}
          </div>
        )}

        {showSlash && slashItems && <SlashMenu items={slashItems} index={Math.min(slashIdx, slashItems.length - 1)} onPick={pickSlash} onHover={setSlashIdx} />}
        {showMentions && !showSlash && <MentionMenu items={paths} index={Math.min(mentionIdx, paths.length - 1)} onPick={pickMention} onHover={setMentionIdx} />}

        <textarea
          ref={ta}
          aria-autocomplete="list"
          aria-expanded={showSlash || showMentions}
          rows={1}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setCursor(e.target.selectionStart);
          }}
          onSelect={(e) => setCursor(e.currentTarget.selectionStart)}
          onPaste={onPaste}
          onKeyDown={(e) => {
            if (showSlash && slashItems) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const d = e.key === "ArrowDown" ? 1 : -1;
                setSlashIdx((i) => (i + d + slashItems.length) % slashItems.length);
                return;
              }
              if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
                e.preventDefault();
                pickSlash(slashItems[Math.min(slashIdx, slashItems.length - 1)]);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setSlashDismissed(text);
                return;
              }
            }
            if (showMentions && !showSlash) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setMentionIdx((i) => (Math.min(i, paths.length - 1) + (e.key === "ArrowDown" ? 1 : -1) + paths.length) % paths.length);
                return;
              }
              if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
                e.preventDefault();
                pickMention(paths[Math.min(mentionIdx, paths.length - 1)]);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setMentionDismissed(at!.start);
                return;
              }
            }
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder={placeholder}
          className="block w-full resize-none bg-transparent px-4 pt-3.5 pb-1 text-[14px] leading-relaxed text-fg placeholder:text-dim outline-none"
        />

        {/* one line, always: names are cut short, then words become icons, before anything moves */}
        <div data-compare={compareOn} className="composer-bar flex flex-nowrap items-center justify-between gap-x-1 px-2 pb-2 pt-1.5">
          <div className="relative flex-none" ref={menuRef}>
            <button
              onClick={() => setMenu((m) => !m)}
              className={cx("grid size-8 place-items-center rounded-lg text-faint transition-colors duration-200 hover:bg-hover hover:text-fg", menu && "bg-hover text-fg")}
              aria-label="Add images, files or context"
              title="Add images, files or context"
              aria-expanded={menu}
            >
              <IconPlus size={18} className={cx("transition-transform duration-300 [transition-timing-function:var(--ease-spring)]", menu && "rotate-45")} />
            </button>
            <PopoverPanel open={menu} role="menu" className="bottom-10 left-0 w-64 p-1.5">
              <MenuItem
                icon={<IconImage size={15} />}
                label="Add images"
                hint={vision ? "Sent to the vision model" : "Model can't read images"}
                onClick={() => {
                  imgInput.current?.click();
                  setMenu(false);
                }}
              />
              <MenuItem
                icon={<IconFile size={15} />}
                label="Add files"
                hint="From this computer. Type @ for the project's"
                onClick={() => {
                  fileInput.current?.click();
                  setMenu(false);
                }}
              />
              {!partner && <MenuItem
                icon={<IconDesktop size={15} />}
                label="Open the builder"
                hint="Websites and 3D scenes, live"
                onClick={() => {
                  useStore.getState().openPreview();
                  setMenu(false);
                }}
              />}
              {/* for these there's no room in a narrow toolbar */}
              {!partner && <div className="ctl-moved">
                <MenuItem
                  icon={<IconColumns size={15} />}
                  label="Compare two models"
                  hint={compareOn ? "On" : "Off"}
                  onClick={() => {
                    useStore.getState().setCompareOn(!compareOn);
                    setMenu(false);
                  }}
                />
                {!session.buddy && (
                  <MenuItem
                    icon={<IconTarget size={15} />}
                    label="Goal"
                    hint={session.goal?.on ? "On: works until a check passes" : "Off"}
                    onClick={() => {
                      useStore.getState().setGoal({ on: !session.goal?.on });
                      setMenu(false);
                    }}
                  />
                )}
                {!session.buddy && session.mode !== "chat" && (
                  <MenuItem
                    icon={<IconBug size={15} />}
                    label="Test"
                    hint={session.bugHunt ? "On: stress-tests and fixes bugs" : "Off"}
                    onClick={() => {
                      useStore.getState().setBugHunt(!session.bugHunt);
                      setMenu(false);
                    }}
                  />
                )}
                {session.mode !== "chat" && (
                  <MenuItem
                    icon={<IconUsers size={15} />}
                    label="Subagents"
                    hint={session.persist?.on ? "Required while Persistent Mode is active" : session.subagents ? "On: big tasks are split" : "Off"}
                    disabled={!!session.persist?.on}
                    onClick={() => {
                      useStore.getState().setSubagents(!session.subagents);
                      setMenu(false);
                    }}
                  />
                )}
              </div>}
            </PopoverPanel>
          </div>

          <GhosthandToggle sid={session.id} />
          <div className={cx("flex flex-nowrap items-center gap-x-1", compareOn ? "min-w-0" : "flex-none")}>
            {!partner && <ModePill />}
            {!partner && <ComparePill />}
            {!partner && <SubagentsToggle />}
            {!partner && <GoalToggle />}
            {!partner && <TestToggle />}
            <EffortPill />
            <SearchToggle />
            {!partner && <ToolsMenu />}
          </div>
          <div className="flex min-w-0 flex-1 flex-nowrap items-center justify-end gap-x-1">
            {(!compareOn || partner) && <ModelPill />}
            {!partner && <FolderMenu />}
            <ContextMeter />
          </div>

          {running && (
            <button onClick={stop} className="grid size-8 flex-none place-items-center rounded-lg bg-fg text-bg transition-opacity hover:opacity-90" aria-label="Stop">
              <IconStop size={14} />
            </button>
          )}
          {(!running || !!text.trim() || atts.length > 0) && (
            <button
              onClick={submit}
              disabled={(anyRunning && !!session.buddy && !running) || (!text.trim() && !atts.length)}
              className="grid size-8 flex-none place-items-center rounded-lg bg-fg text-bg transition-colors duration-200 hover:opacity-90 disabled:bg-tint/10 disabled:text-dim"
              aria-label={anyRunning ? "Send when Spark is done" : "Send"}
              title={anyRunning && !session.buddy ? "Send when Spark is done" : undefined}
            >
              <IconSend size={16} />
            </button>
          )}
        </div>

        <ConfirmDialog
          open={confirm === "clear"}
          title="Clear this conversation?"
          body="All messages in this session are removed and the model starts with a fresh context. Workspace files, artifacts and settings stay as they are. This can't be undone."
          confirmLabel="Clear conversation"
          onConfirm={clearHistory}
          onCancel={() => setConfirm(null)}
        />
        <input ref={imgInput} type="file" accept="image/*" multiple hidden onChange={(e) => e.target.files && void addFiles(e.target.files).then(() => (e.target.value = ""))} />
        <input ref={fileInput} type="file" multiple hidden onChange={(e) => e.target.files && void addFiles(e.target.files).then(() => (e.target.value = ""))} />
      </div>
      <UsagePill />
    </div>
  );
}

function MenuItem({ icon, label, hint, onClick, disabled }: { icon: React.ReactNode; label: string; hint: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button onClick={disabled ? undefined : onClick} aria-disabled={disabled || undefined} title={disabled ? hint : undefined} className={cx("flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left", disabled ? "cursor-not-allowed opacity-60" : "hover:bg-hover")}>
      <span className="text-muted">{icon}</span>
      <span className="min-w-0">
        <span className="block text-[13px]">{label}</span>
        <span className="block truncate text-[11px] text-faint">{hint}</span>
      </span>
    </button>
  );
}
