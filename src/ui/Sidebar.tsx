import { useEffect, useRef, useState } from "react";
import type { Mode } from "@/core/types";
import { useStore, type View } from "@/state/store";
import { AccountPill } from "./AccountPill";
import { BrandLogo } from "./BrandLogo";
import { VersionBadge } from "./UpdateModal";
import { BuddyList } from "./buddy/BuddyList";
import { CoworkSide } from "./cowork/CoworkSide";
import { IconChart, IconChat, IconCode, IconSidebar, IconPlus, IconSearch, IconSettings, IconTerminal, IconTrash, IconUsers } from "./icons";
import { usePalette } from "./CommandPalette";
import { switchView } from "./motion";
import { ConfirmDialog, cx } from "./primitives";
import { ThemeCards, useThemeList } from "./themes";

const VIEWS: View[] = ["studio", "cowork", "buddy", "market"];
const MODE_ICON: Record<Mode, typeof IconCode> = { code: IconCode, cowork: IconUsers, chat: IconChat };

function ago(t: number): string {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export function Sidebar() {
  const sessions = useStore((s) => s.sessions);
  const activeId = useStore((s) => s.activeId);
  const running = useStore((s) => s.running);
  const select = useStore((s) => s.selectSession);
  const remove = useStore((s) => s.deleteSession);
  const newSession = useStore((s) => s.newSession);
  const setModal = useStore((s) => s.setModal);
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const open = useStore((s) => s.sidebar);
  const toggleSidebar = useStore((s) => s.toggleSidebar);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const waiting = useStore((s) => s.sessions.some((x) => x.buddy && (x.pendingAsk || x.id === s.running)));

  return (
    <aside data-open={open} inert={!open} className="sidebar hidden md:flex flex-col border-r border-line bg-surface">
      <div className="flex h-12 items-center gap-2.5 px-4">
        <BrandLogo variant="studio" size={24} />
        <span className="text-[14px] font-semibold tracking-tight">Spark Studio</span>
        <VersionBadge />
        <button onClick={toggleSidebar} className="-mr-1.5 ml-auto grid size-7 place-items-center rounded-lg text-faint transition-colors hover:bg-hover hover:text-fg" title="Hide sidebar (Ctrl+B)" aria-label="Hide sidebar">
          <IconSidebar size={15} />
        </button>
      </div>

      {/* top-level views: the Studio (chat, code), Spark Cowork (docs, slides, sheets), SparkBuddy (agents), the Marketplace */}
      <div data-view={view} className="view-switch mx-2.5 mb-2.5 grid grid-cols-2 rounded-lg border border-line p-0.5" role="tablist" aria-label="View">
        {(
          [
            ["studio", "Studio"],
            ["cowork", "Spark Cowork"],
            ["buddy", "SparkBuddy"],
            ["market", "Marketplace"],
          ] as const
        ).map(([v, label]) => (
          <button
            key={v}
            role="tab"
            aria-selected={view === v}
            onClick={() => v !== view && switchView(VIEWS.indexOf(v) > VIEWS.indexOf(view) ? "forward" : "back", () => setView(v))}
            className={cx(
              "relative flex h-7 items-center justify-center rounded-md text-[12px] font-medium transition-colors",
              view === v ? "text-fg" : "text-faint hover:text-muted"
            )}
          >
            {label}
            {v === "buddy" && waiting && view !== "buddy" && <span className="absolute right-1 top-1 size-1.5 rounded-full bg-warn" aria-label="A SparkBuddy is active" />}
          </button>
        ))}
      </div>

      <div className="side-list flex min-h-0 flex-1 flex-col">
      {view === "buddy" ? (
        <BuddyList />
      ) : view === "cowork" ? (
        <CoworkSide />
      ) : (
        <>
      <div className="flex gap-1.5 px-2.5 pb-2">
        <button
          onClick={() => newSession()}
          className="flex h-8.5 w-full items-center gap-2 rounded-lg border border-line-strong px-3 text-[13px] text-muted hover:text-fg hover:bg-hover transition-colors"
        >
          <IconPlus size={15} />
          New session
          <kbd className="ml-auto text-[10.5px] text-dim font-mono">/new</kbd>
        </button>
        <button
          onClick={() => usePalette.getState().set(true)}
          className="grid size-8.5 flex-none place-items-center rounded-lg border border-line-strong text-muted transition-colors hover:bg-hover hover:text-fg"
          title="Search and commands (Ctrl+K)"
          aria-label="Search and commands"
        >
          <IconSearch size={15} />
        </button>
      </div>

      <div className="px-4 pt-3 pb-1.5 text-[11px] font-medium uppercase tracking-wider text-dim">Sessions</div>
      <nav className="flex-1 overflow-y-auto px-2.5 pb-3">
        {sessions.filter((s) => !s.buddy && !s.partner).map((s) => {
          const Icon = s.terminal ? IconTerminal : MODE_ICON[s.mode];
          return (
            <div
              key={s.id}
              className={cx(
                "group flex items-center gap-2 rounded-lg px-2.5 h-8.5 cursor-pointer transition-colors",
                s.id === activeId && view === "studio" ? "bg-hover text-fg" : "text-muted hover:bg-hover/60 hover:text-fg"
              )}
              onClick={() => select(s.id)}
              title={s.terminal?.running ? `${s.title}
Running in your terminal` : s.title}
            >
              {running === s.id || s.terminal?.running ? <span className="step-dot !size-3.5" data-s="in_progress" /> : <Icon size={14} className="flex-none text-faint" />}
              <span className="flex-1 truncate text-[13px]">{s.title}</span>
              <span className="text-[10.5px] text-dim group-hover:hidden">{ago(s.updatedAt)}</span>
              <button
                className="hidden group-hover:grid size-5 place-items-center rounded text-dim hover:text-bad"
                onClick={(e) => {
                  e.stopPropagation();
                  setPendingDelete(s.id);
                }}
                aria-label="Delete session"
              >
                <IconTrash size={13} />
              </button>
            </div>
          );
        })}
      </nav>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete conversation?"
        body="This conversation and its session files will be permanently deleted and cannot be undone."
        confirmLabel="Delete permanently"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) remove(pendingDelete);
          setPendingDelete(null);
        }}
      />
        </>
      )}
      </div>

      <div className="border-t border-line p-2.5 space-y-0.5">
        <button
          onClick={() => switchView("forward", () => setView("chat"))}
          className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] text-muted hover:text-fg hover:bg-hover"
          title="Spark Chat: a clean, minimal chat (also at sparkstudioai.vercel.app/chat)"
        >
          <IconChat size={15} />
          Spark Chat
        </button>
        <AccountPill />
        <button onClick={() => setModal("usage")} className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] text-muted hover:text-fg hover:bg-hover">
          <IconChart size={15} />
          Usage & cost
        </button>
        <ThemeSwitcher />
        <button onClick={() => setModal("settings")} className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] text-muted hover:text-fg hover:bg-hover">
          <IconSettings size={15} />
          Settings
        </button>
      </div>
    </aside>
  );
}

function ThemeSwitcher() {
  const theme = useStore((s) => s.settings.theme);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const list = useThemeList();
  const current = list.find((t) => t.id === theme) ?? list[0];
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={cx("flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] text-muted hover:text-fg hover:bg-hover", open && "bg-hover text-fg")}
      >
        <span className="size-[15px] flex-none rounded-full border border-line-strong" style={{ background: current.swatch }} />
        Theme
        <span className="ml-auto truncate text-[11px] text-faint">{current.name}</span>
      </button>
      {open && (
        <div className="pop-panel glass absolute bottom-10 left-0 z-40 w-[300px] origin-bottom-left border border-line-strong bg-panel p-2.5 shadow-2xl">
          <ThemeCards compact />
        </div>
      )}
    </div>
  );
}
