/* Left sidebar in the SparkBuddy view: every buddy with a live status badge. */

import { useState } from "react";
import { buddyStatus, useStore } from "@/state/store";
import { IconPhone, IconPlus, IconTrash, IconUsers } from "../icons";
import { BuddyAvatar } from "../BrandLogo";
import { ConfirmDialog, cx } from "../primitives";
import { SCHEDULE_LABEL, StatusBadge, when } from "./common";
import { RemoteControlModal } from "./RemoteControl";
import { TEAM_TEMPLATES } from "./TeamTab";

export function BuddyList() {
  const sessions = useStore((s) => s.sessions);
  const activeId = useStore((s) => s.activeId);
  const running = useStore((s) => s.running);
  const select = useStore((s) => s.selectSession);
  const remove = useStore((s) => s.deleteSession);
  const create = useStore((s) => s.createBuddy);
  const remoteOn = useStore((s) => s.settings.remote.enabled);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [remoteOpen, setRemoteOpen] = useState(false);
  const buddies = sessions.filter((s) => s.buddy);

  return (
    <>
      <div className="px-2.5 pb-2">
        <button
          onClick={() => create()}
          className="flex h-8.5 w-full items-center gap-2 rounded-lg border border-line-strong px-3 text-[13px] text-muted transition-colors hover:bg-hover hover:text-fg"
        >
          <IconPlus size={15} />
          New SparkBuddy
        </button>
      </div>
      <div className="px-2.5 pb-2">
        <button
          onClick={() => {
            const t = TEAM_TEMPLATES[0];
            create({ icon: t.icon, name: "New team", mission: t.mission, team: t.team() });
          }}
          className="flex h-8.5 w-full items-center gap-2 rounded-lg px-3 text-[13px] text-muted transition-colors hover:bg-hover hover:text-fg"
        >
          <IconUsers size={15} />
          New team
        </button>
      </div>
      <div className="px-4 pb-1.5 pt-3 text-[11px] font-medium uppercase tracking-wider text-dim">Agents</div>
      <nav className="flex-1 overflow-y-auto px-2.5 pb-3" aria-label="SparkBuddies">
        {buddies.length === 0 && <div className="px-2.5 py-3 text-[12px] leading-relaxed text-dim">No SparkBuddies yet. Create one, or turn a Cowork session into one.</div>}
        {buddies.map((s) => {
          const b = s.buddy!;
          const st = buddyStatus(s, running);
          return (
            <div
              key={s.id}
              className={cx("group flex cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 transition-colors", s.id === activeId ? "bg-hover text-fg" : "text-muted hover:bg-hover/60 hover:text-fg")}
              onClick={() => select(s.id)}
            >
              <span className="grid size-7 flex-none place-items-center rounded-lg border border-line bg-raised">
                <BuddyAvatar icon={b.icon} size={17} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px]">{b.name}</span>
                <span className="mt-0.5 flex items-center gap-1.5">
                  <StatusBadge status={st} />
                  {b.team && <span className="text-[10.5px] text-dim">{b.team.members.length} agents</span>}
                </span>
                {b.schedule !== "manual" && !b.paused && <span className="mt-0.5 block truncate text-[10.5px] text-dim">{SCHEDULE_LABEL[b.schedule]} · next {when(b.nextRunAt)}</span>}
              </span>
              <button
                className="mt-1 hidden size-5 place-items-center rounded text-dim hover:text-bad group-hover:grid"
                onClick={(e) => {
                  e.stopPropagation();
                  setPendingDelete(s.id);
                }}
                aria-label={`Delete ${b.name}`}
              >
                <IconTrash size={13} />
              </button>
            </div>
          );
        })}
      </nav>
      <div className="px-2.5 pb-1">
        <button onClick={() => setRemoteOpen(true)} className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] text-muted hover:bg-hover hover:text-fg">
          <IconPhone size={15} />
          Remote Control
          <span className={cx("ml-auto text-[10.5px]", remoteOn ? "text-ok" : "text-dim")}>{remoteOn ? "Telegram on" : "off"}</span>
        </button>
      </div>
      <RemoteControlModal open={remoteOpen} onClose={() => setRemoteOpen(false)} />
      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete this SparkBuddy?"
        body="Its configuration, conversation and files will be permanently deleted and cannot be undone."
        confirmLabel="Delete permanently"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) remove(pendingDelete);
          setPendingDelete(null);
        }}
      />
    </>
  );
}
