import { useEffect, useRef, useState } from "react";
import type { Mode } from "@/core/types";
import { useStore } from "@/state/store";
import { AccountPill } from "./AccountPill";
import { BrandLogo } from "./BrandLogo";
import { BuddyList } from "./buddy/BuddyList";
import { IconChart, IconChat, IconCode, IconMap, IconSidebar, IconPlus, IconSettings, IconTrash, IconUsers } from "./icons";
import { switchView } from "./motion";
import { ConfirmDialog, cx } from "./primitives";
import { ThemeCards, useThemeList } from "./themes";

const MODE_ICON: Record<Mode, typeof IconCode> = { code: IconCode, cowork: IconUsers, plan: IconMap, chat: IconChat };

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
        <span className="rounded border border-line px-1.5 text-[10px] text-faint">v4.2</span>
        <button onClick={toggleSidebar} className="-mr-1.5 ml-auto grid size-7 place-items-center rounded-lg text-faint transition-colors hover:bg-hover hover:text-fg" title="Hide sidebar (Ctrl+B)" aria-label="Hide sidebar">
          <IconSidebar size={15} />
        </button>
      </div>

      {/* top-level view switcher: the Studio (chats, code, plan, cowork) ↔ SparkBuddy (agents) */}
      <div data-view={view} className="view-switch mx-2.5 mb-2.5 grid grid-cols-2 gap-0.5 rounded-lg border border-line bg-bg p-0.5" role="tablist" aria-label="View">
        {(
          [
            ["studio", "Studio"],
            ["buddy", "SparkBuddy"],
          ] as const
        ).map(([v, label]) => (
          <button
            key={v}
            role="tab"
            aria-selected={view === v}
            onClick={() => v !== view && switchView(v === "buddy" ? "forward" : "back", () => setView(v))}
            className={cx(
              "relative flex h-7 items-center justify-center gap-1.5 rounded-md text-[12.5px] font-medium transition-colors",
              view === v ? "text-fg" : "text-faint hover:text-muted"
            )}
          >
            <BrandLogo variant={v} size={15} />
            {label}
            {v === "buddy" && waiting && view !== "buddy" && <span className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-warn" aria-label="A SparkBuddy is active" />}
          </button>
        ))}
      </div>

      <div className="side-list flex min-h-0 flex-1 flex-col">
      {view === "buddy" ? (
        <BuddyList />
      ) : (
        <>
      <div className="px-2.5 pb-2">
        <button
          onClick={() => newSession()}
          className="flex h-8.5 w-full items-center gap-2 rounded-lg border border-line-strong px-3 text-[13px] text-muted hover:text-fg hover:bg-hover transition-colors"
        >
          <IconPlus size={15} />
          New session
          <kbd className="ml-auto text-[10.5px] text-dim font-mono">/new</kbd>
        </button>
      </div>

      <div className="px-4 pt-3 pb-1.5 text-[11px] font-medium uppercase tracking-wider text-dim">Sessions</div>
      <nav className="flex-1 overflow-y-auto px-2.5 pb-3">
        {sessions.filter((s) => !s.buddy).map((s) => {
          const Icon = MODE_ICON[s.mode];
          return (
            <div
              key={s.id}
              className={cx(
                "group flex items-center gap-2 rounded-lg px-2.5 h-8.5 cursor-pointer transition-colors",
                s.id === activeId ? "bg-hover text-fg" : "text-muted hover:bg-hover/60 hover:text-fg"
              )}
              onClick={() => select(s.id)}
            >
              {running === s.id ? <span className="step-dot !size-3.5" data-s="in_progress" /> : <Icon size={14} className="flex-none text-faint" />}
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
        <div className="pop-panel absolute bottom-10 left-0 z-40 w-[300px] origin-bottom-left border border-line-strong bg-panel p-2.5 shadow-2xl">
          <ThemeCards compact />
        </div>
      )}
    </div>
  );
}
