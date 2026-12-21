/* ============================================================
   Spark Chat: the minimal Chat, one component for both products.

   Desktop app   the "chat" view (App.tsx), next to the full workspace
   Website       sparkstudioai.vercel.app/chat (src/site/ChatPage.tsx), after sign-in

   Chat mode only. The prompt bar has four controls and nothing else: DeskShare, Effort,
   the model and web search. Everything it does goes through the same store, model picker,
   effort slider and search toggle as the workspace; its conversations (`chatView`) sync
   through the account (state/chatSync.ts).

   Before the first message the prompt box sits in the middle of the screen; on the first
   message it glides down to the bottom (a view transition) and the conversation scrolls above it.
   ============================================================ */

import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { supportsVision } from "@/core/models";
import { isDesktop } from "@/core/platform";
import type { Attachment, Session } from "@/core/types";
import { signOut, useAccount } from "@/state/account";
import { deskFrame, setDeskShare, startDeskShare, useDeskShare } from "@/state/deskshare";
import { selectModel, useActiveSession, useStore } from "@/state/store";
import { BrandLogo } from "../BrandLogo";
import { ChatArea } from "../chat/ChatArea";
import { Thread } from "../chat/Thread";
import { ModelPill, SearchToggle } from "../ComposerControls";
import { EffortPill } from "../EffortPill";
import { IconChat, IconDesktop, IconDownload, IconFile, IconPlus, IconSend, IconSidebar, IconStop, IconTrash, IconX } from "../icons";
import { motionLevel, switchView } from "../motion";
import { ConfirmDialog, cx } from "../primitives";
import "./chatlite.css";

const uid = () => Math.random().toString(36).slice(2, 10);

/** the prompt box moves from the middle to the bottom: the browser morphs it between the two places */
function morph(update: () => void): void {
  if (motionLevel() === "off" || document.hidden || !document.startViewTransition) return update();
  try {
    const t = document.startViewTransition(() => flushSync(update));
    // a skipped transition rejects these; an unhandled rejection would pause a running agent
    t.ready.catch(() => undefined);
    t.updateCallbackDone.catch(() => undefined);
    t.finished.catch(() => undefined);
  } catch {
    update();
  }
}

/** the chats of the minimal Chat, newest first */
const useChats = () => {
  const sessions = useStore((s) => s.sessions);
  return sessions.filter((s) => s.chatView).sort((a, b) => b.updatedAt - a.updatedAt);
};

export function ChatLite() {
  const active = useActiveSession() as Session | undefined;
  const chats = useChats();
  const select = useStore((s) => s.selectSession);
  const newChat = useStore((s) => s.newChat);
  const [drawer, setDrawer] = useState(false);

  // only Chat conversations show here: anything else that's active gives way to the last chat
  const ok = !!active?.chatView;
  useEffect(() => {
    if (ok) return;
    if (chats[0]) select(chats[0].id);
    else newChat();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ok, active?.id]);

  useEffect(() => setDrawer(false), [active?.id]);

  if (!ok || !active) return <div className="flex-1" />;

  return (
    <div className="chatlite relative flex min-h-0 flex-1 overflow-hidden">
      <ChatSidebar open={drawer} onClose={() => setDrawer(false)} />
      <main className="relative flex min-w-0 flex-1 flex-col">
        <button
          onClick={() => setDrawer(true)}
          className="absolute left-3 top-3 z-10 grid size-9 place-items-center rounded-lg text-faint transition-colors hover:bg-hover hover:text-fg md:hidden"
          aria-label="Show chats"
        >
          <IconSidebar size={16} />
        </button>
        <ChatMain key={active.id} count={active.messages.length} />
      </main>
    </div>
  );
}

/** one chat: centered until its first message is in, then the conversation with the box docked below.
    The layout follows the conversation, so a message that isn't sent (no key yet) moves nothing. */
function ChatMain({ count }: { count: number }) {
  const [docked, setDocked] = useState(count > 0);
  useEffect(() => {
    if (count > 0 && !docked) morph(() => setDocked(true));
    else if (count === 0 && docked) setDocked(false);
  }, [count, docked]);

  if (!docked)
    return (
      <div className="chatlite-hero flex flex-1 flex-col items-center justify-center overflow-y-auto px-5 pb-[12vh]">
        <div className="w-full max-w-[760px]">
          <div className="chatlite-greeting mb-7 flex flex-col items-center text-center">
            <BrandLogo variant="studio" size={44} />
            <h1 className="mt-4 text-[26px] font-semibold tracking-tight">What can I help with?</h1>
          </div>
          <ChatBox centered />
          <NoModelNote />
        </div>
      </div>
    );
  return (
    <ChatArea dock={<ChatBox />}>
      <Thread />
    </ChatArea>
  );
}

/** the workspace's slash commands (panels, Compare, rewinds…) aren't part of the minimal Chat */
const WORKSPACE_COMMANDS = /^\/(btw|diff|undo|rewind|redo|browser|compact|preview|help|memory|usage|skills|compare)(\s|$)/;

/* ---------------- the prompt box: four controls ---------------- */

async function readImage(file: File): Promise<Attachment | string> {
  if (file.size > 8 * 1024 * 1024) return `${file.name} is larger than 8 MB.`;
  const dataUrl = await new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });
  return { id: uid(), name: file.name, kind: "image", mime: file.type, size: file.size, dataUrl };
}

function ChatBox({ centered = false }: { centered?: boolean }) {
  const session = useActiveSession();
  const running = useStore((s) => s.running === s.activeId);
  const send = useStore((s) => s.send);
  const stop = useStore((s) => s.stop);
  const toast = useStore((s) => s.toast);
  const cfg = useStore((s) => s.settings.providers[s.settings.provider]);
  const model = useStore(selectModel);
  const sharing = useDeskShare((s) => s.on && s.sid === session.id);
  const ready = useStore((s) => {
    const c = s.settings.providers[s.settings.provider];
    return !!(c?.apiKey || c?.baseUrl);
  });
  const [text, setText] = useState("");
  const [atts, setAtts] = useState<Attachment[]>([]);
  const [drag, setDrag] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const vision = supportsVision(model, cfg);

  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, centered ? 220 : 260)}px`;
  }, [text, centered]);

  useEffect(() => {
    ta.current?.focus();
  }, [session.id]);

  // pictures can still be pasted or dropped in: there's no button for them
  const addImages = async (files: FileList | File[]) => {
    const list = Array.from(files).filter((f) => f.type.startsWith("image/")).slice(0, 8);
    const results = await Promise.all(list.map(readImage));
    results.filter((r): r is string => typeof r === "string").forEach((e) => toast(e, "error"));
    setAtts((a) => [...a, ...results.filter((r): r is Attachment => typeof r !== "string")].slice(0, 8));
  };

  const submit = async () => {
    if (!text.trim() && !atts.length) return;
    const st = useStore.getState();
    // nothing to talk to yet: what was typed stays, and the keys open
    if (!ready) {
      st.setModal("settings", "providers");
      return toast("Add an API key to start chatting.", "info");
    }
    const cmd = text.trim();
    if (cmd === "/new" || cmd === "/clear") {
      setText("");
      return st.newChat();
    }
    if (WORKSPACE_COMMANDS.test(cmd)) return toast(`${cmd.split(/\s/)[0]} is part of the full Spark Studio workspace.`, "info");
    if (st.compareOn) st.setCompareOn(false);
    const t = text;
    let a = atts;
    setText("");
    setAtts([]);
    // DeskShare: what's on the screen goes with the message
    if (sharing) {
      const f = await deskFrame();
      if (f) a = [...a, { id: uid(), name: `DeskShare ${new Date(f.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}.jpg`, kind: "image", mime: "image/jpeg", size: Math.round(f.dataUrl.length * 0.75), dataUrl: f.dataUrl }];
    }
    void send(t.trim() ? t : "(see the screenshot)", a);
  };

  return (
    <div className={centered ? "" : "px-5 pb-4"}>
      <div
        className={cx(
          "chatlite-box composer glass relative mx-auto w-full max-w-[760px] rounded-2xl border bg-surface transition-colors duration-200",
          drag ? "border-tint/40" : "border-line-strong focus-within:border-tint/25"
        )}
        onDragOver={(e: DragEvent) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e: DragEvent) => {
          e.preventDefault();
          setDrag(false);
          if (e.dataTransfer.files.length) void addImages(e.dataTransfer.files);
        }}
      >
        {atts.length > 0 && (
          <div className="flex flex-wrap gap-2 px-3 pt-3">
            {atts.map((a) => (
              <div key={a.id} className="group relative">
                {a.dataUrl ? (
                  <img src={a.dataUrl} alt={a.name} className={cx("h-14 w-14 rounded-lg border object-cover", vision ? "border-line" : "border-warn/50 opacity-60")} title={vision ? a.name : `${a.name}: the selected model can't read images`} />
                ) : (
                  <div className="flex h-14 items-center gap-2 rounded-lg border border-line bg-raised px-3 text-[12px]">
                    <IconFile size={15} className="text-faint" />
                    {a.name}
                  </div>
                )}
                <button
                  onClick={() => setAtts((x) => x.filter((y) => y.id !== a.id))}
                  className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full border border-line-strong bg-raised text-muted opacity-0 hover:text-fg group-hover:opacity-100"
                  aria-label={`Remove ${a.name}`}
                >
                  <IconX size={11} />
                </button>
              </div>
            ))}
          </div>
        )}
        <textarea
          ref={ta}
          rows={centered ? 2 : 1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e: ClipboardEvent) => {
            const imgs = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
            if (imgs.length) {
              e.preventDefault();
              void addImages(imgs);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submit();
            }
          }}
          placeholder={running ? "Write the next message. It's sent when Spark is done." : "Ask anything"}
          aria-label="Message"
          className="block w-full resize-none bg-transparent px-4 pb-1 pt-3.5 text-[14.5px] leading-relaxed text-fg outline-none placeholder:text-dim"
        />
        <div className="composer-bar flex flex-nowrap items-center gap-x-1 px-2 pb-2 pt-1.5">
          <DeskShareToggle />
          <EffortPill />
          <SearchToggle />
          <div className="flex min-w-0 flex-1 flex-nowrap items-center justify-end gap-x-1">
            <ModelPill />
          </div>
          {running && (
            <button onClick={stop} className="grid size-8 flex-none place-items-center rounded-lg bg-fg text-bg transition-opacity hover:opacity-90" aria-label="Stop">
              <IconStop size={14} />
            </button>
          )}
          {(!running || !!text.trim() || atts.length > 0) && (
            <button
              onClick={() => void submit()}
              disabled={!text.trim() && !atts.length}
              className="grid size-8 flex-none place-items-center rounded-lg bg-fg text-bg transition-colors duration-200 hover:opacity-90 disabled:bg-tint/10 disabled:text-dim"
              aria-label={running ? "Send when Spark is done" : "Send"}
            >
              <IconSend size={16} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** DeskShare: Spark sees the screen with each message (and can look again), but never clicks or types */
function DeskShareToggle() {
  const session = useActiveSession();
  const share = useDeskShare();
  const toast = useStore((s) => s.toast);
  const cfg = useStore((s) => s.settings.providers[s.settings.provider]);
  const model = useStore(selectModel);
  const vision = supportsVision(model, cfg);
  // sharing follows the chat on screen
  useEffect(() => {
    if (share.on && share.sid !== session.id) setDeskShare(true, session.id);
  }, [share.on, share.sid, session.id]);
  const on = share.on;
  const title = on
    ? "DeskShare is on: Spark sees your screen with each message, but can't click or type. Click to stop sharing"
    : vision
      ? "DeskShare: let Spark see your screen, without control"
      : "DeskShare: let Spark see your screen (pick a model that can read images)";
  return (
    <button
      type="button"
      onClick={async () => {
        if (on) return setDeskShare(false, null);
        const why = await startDeskShare(session.id);
        if (why) toast(why, "error");
        else if (useDeskShare.getState().on && !vision) toast("DeskShare is on, but this model can't read images. Pick one that can to let Spark see your screen.", "info");
      }}
      aria-pressed={on}
      aria-label={on ? "Stop DeskShare" : "Start DeskShare"}
      title={title}
      data-on={on}
      className={cx("deskshare-toggle flex h-8 flex-none items-center gap-1.5 rounded-lg px-2 text-[12.5px] transition-colors duration-200", on ? "text-fg" : "text-faint hover:bg-hover hover:text-fg")}
    >
      <IconDesktop size={15} />
      <span className="ctl-label">{on ? "Sharing" : "DeskShare"}</span>
      {on && <span className="size-1.5 rounded-full bg-ok" aria-hidden />}
    </button>
  );
}

/** nothing to talk to yet: one line to add a key */
function NoModelNote() {
  const ready = useStore((s) => Object.values(s.settings.providers).some((p) => p?.apiKey || p?.baseUrl));
  const setModal = useStore((s) => s.setModal);
  if (ready) return null;
  return (
    <p className="mt-4 text-center text-[13px] text-muted">
      Spark uses your own API key, sent only to the provider.{" "}
      <button onClick={() => setModal("settings", "providers")} className="text-fg underline decoration-line-strong underline-offset-4 hover:decoration-fg">
        Add a key
      </button>
    </p>
  );
}

/* ---------------- the sidebar: chats, and the way out ---------------- */

function PencilIcon({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 20h4L19 9l-4-4L4 16v4z" />
      <path d="M13.5 6.5l4 4" />
    </svg>
  );
}

function ago(t: number): string {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

function ChatSidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const chats = useChats();
  const activeId = useStore((s) => s.activeId);
  const running = useStore((s) => s.running);
  const select = useStore((s) => s.selectSession);
  const newChat = useStore((s) => s.newChat);
  const rename = useStore((s) => s.renameSession);
  const remove = useStore((s) => s.deleteSession);
  const [editing, setEditing] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);

  return (
    <>
      {open && <div className="fixed inset-0 z-30 bg-black/40 md:hidden" onClick={onClose} aria-hidden />}
      <aside
        data-open={open}
        className="chatlite-side fixed inset-y-0 left-0 z-40 flex w-[260px] flex-col border-r border-line bg-panel md:static md:bg-surface md:z-auto md:translate-x-0"
        aria-label="Chats"
      >
        <div className="flex h-14 items-center gap-2.5 px-4">
          <BrandLogo variant="studio" size={24} />
          <span className="text-[14px] font-semibold tracking-tight">Spark Chat</span>
          <button onClick={onClose} className="-mr-1.5 ml-auto grid size-7 place-items-center rounded-lg text-faint hover:bg-hover hover:text-fg md:hidden" aria-label="Hide chats">
            <IconX size={14} />
          </button>
        </div>
        <div className="px-2.5 pb-2">
          <button
            onClick={() => newChat()}
            className="flex h-9 w-full items-center gap-2 rounded-lg border border-line-strong px-3 text-[13px] text-muted transition-colors hover:bg-hover hover:text-fg"
          >
            <IconPlus size={15} />
            New chat
          </button>
        </div>
        <div className="px-4 pb-1.5 pt-3 text-[11px] font-medium uppercase tracking-wider text-dim">Recent</div>
        <nav className="flex-1 overflow-y-auto px-2.5 pb-3">
          {chats.map((s) =>
            editing === s.id ? (
              <RenameField
                key={s.id}
                value={s.title}
                onDone={(v) => {
                  if (v !== null) rename(s.id, v);
                  setEditing(null);
                }}
              />
            ) : (
              <div
                key={s.id}
                className={cx("group flex h-9 cursor-pointer items-center gap-2 rounded-lg px-2.5 transition-colors", s.id === activeId ? "bg-hover text-fg" : "text-muted hover:bg-hover/60 hover:text-fg")}
                onClick={() => select(s.id)}
                onDoubleClick={() => setEditing(s.id)}
                title={s.title}
              >
                {running === s.id ? <span className="step-dot !size-3.5" data-s="in_progress" /> : <IconChat size={14} className="flex-none text-faint" />}
                <span className="flex-1 truncate text-[13px]">{s.title}</span>
                <span className="text-[10.5px] text-dim group-hover:hidden group-focus-within:hidden">{ago(s.updatedAt)}</span>
                <span className="hidden items-center gap-0.5 group-hover:flex group-focus-within:flex">
                  <button
                    className="grid size-6 place-items-center rounded text-dim hover:text-fg"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditing(s.id);
                    }}
                    aria-label={`Rename “${s.title}”`}
                    title="Rename"
                  >
                    <PencilIcon />
                  </button>
                  <button
                    className="grid size-6 place-items-center rounded text-dim hover:text-bad"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPendingDelete(s.id);
                    }}
                    aria-label={`Delete “${s.title}”`}
                    title="Delete"
                  >
                    <IconTrash size={13} />
                  </button>
                </span>
              </div>
            )
          )}
        </nav>
        <div className="space-y-1 border-t border-line p-2.5">
          <AccountRow />
          {isDesktop ? (
            <button
              onClick={() => switchView("back", () => useStore.getState().setView("studio"))}
              className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] text-muted transition-colors hover:bg-hover hover:text-fg"
            >
              <IconSidebar size={15} />
              Open the full workspace
            </button>
          ) : (
            <SideLink href="/#download" icon={<IconDownload size={15} />}>
              Download Spark Studio
            </SideLink>
          )}
        </div>
      </aside>
      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete this chat?"
        body="It's deleted here and from your account, on every device. This can't be undone."
        confirmLabel="Delete chat"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) remove(pendingDelete);
          setPendingDelete(null);
        }}
      />
    </>
  );
}

function SideLink({ href, icon, children }: { href: string; icon: ReactNode; children: ReactNode }) {
  return (
    <a href={href} className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] text-muted transition-colors hover:bg-hover hover:text-fg">
      {icon}
      {children}
    </a>
  );
}

function RenameField({ value, onDone }: { value: string; onDone: (v: string | null) => void }) {
  const [v, setV] = useState(value);
  const done = useRef(false);
  const finish = (x: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(x);
  };
  return (
    <input
      autoFocus
      value={v}
      onChange={(e) => setV(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => finish(v)}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(v);
        if (e.key === "Escape") finish(null);
      }}
      maxLength={80}
      aria-label="Chat name"
      className="mb-0.5 h-9 w-full rounded-lg border border-tint/30 bg-raised px-2.5 text-[13px] text-fg outline-none"
    />
  );
}

/** who is signed in (the website), with a way to sign out; the desktop app has its own account menu */
function AccountRow() {
  const user = useAccount((s) => s.user);
  if (isDesktop || !user) return null;
  return (
    <div className="flex h-10 items-center gap-2.5 rounded-lg px-2.5">
      {user.photo ? <img src={user.photo} alt="" className="size-6 flex-none rounded-full" referrerPolicy="no-referrer" /> : <span className="grid size-6 flex-none place-items-center rounded-full bg-raised text-[11px] text-muted">{(user.name || user.email || "?").slice(0, 1).toUpperCase()}</span>}
      <span className="min-w-0 flex-1 truncate text-[12.5px] text-muted" title={user.email}>
        {user.name || user.email}
      </span>
      <button onClick={() => void signOut()} className="text-[12px] text-faint hover:text-fg">
        Sign out
      </button>
    </div>
  );
}
