/* Mission Control: every conversation's work at a glance — what needs you, what's working,
   what's paused — with jump, approve/deny, pause/stop and resume; plus notes between conversations. */

import { useMemo, useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { KIND_LABEL, missionRows, openMission, STATE_LABEL, useMission, type Prompt, type TaskRow, type TaskState } from "@/state/mission";
import { useGhost } from "@/state/ghost";
import { useQueue } from "@/state/queue";
import { useSandbox } from "@/state/sandbox";
import { useStore } from "@/state/store";
import { IconBot, IconBranch, IconChat, IconCheck, IconCode, IconCube, IconGhosthand, IconInbox, IconPause, IconPlay, IconQr, IconStop, IconTarget, IconUsers, IconX } from "../icons";
import { Select } from "../pickers";
import { Button, cx, Modal, Segmented } from "../primitives";
import { RemotePanel } from "./RemotePanel";

const KIND_ICON: Record<TaskRow["kind"], ReactNode> = {
  chat: <IconChat size={14} />,
  code: <IconCode size={14} />,
  cowork: <IconUsers size={14} />,
  buddy: <IconBot size={14} />,
  "3d": <IconCube size={14} />,
  ghosthand: <IconGhosthand size={14} />,
};

const DOT: Record<TaskState, string> = { needs: "bg-warn pulse-dot", working: "bg-spark pulse-dot", queued: "bg-info", paused: "bg-warn", done: "bg-ok", idle: "bg-line-strong" };

type Filter = "all" | "needs" | "working" | "paused" | "done";

export function useMissionRows(): TaskRow[] {
  // anything that changes a row: conversations, the running one, Ghosthand, the queue, 3D scenes
  const { sessions, running } = useStore(useShallow((s) => ({ sessions: s.sessions, running: s.running })));
  const armed = useGhost((s) => s.armed);
  const items = useQueue((s) => s.items);
  const modes = useSandbox((s) => s.modes);
  return useMemo(() => missionRows({ sessions, running }), [sessions, running, armed, items, modes]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function MissionControl() {
  const open = useMission((s) => s.open);
  const rows = useMissionRows();
  const [filter, setFilter] = useState<Filter>("all");
  const remote = useMission((s) => s.remote);
  const setRemote = (fn: (r: boolean) => boolean) => useMission.setState((s) => ({ remote: fn(s.remote) }));
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const count = (f: TaskState | TaskState[]) => rows.filter((r) => (Array.isArray(f) ? f.includes(r.state) : r.state === f)).length;
  const shown = rows.filter((r) => (filter === "all" ? r.state !== "idle" || rows.length < 14 : filter === "working" ? r.state === "working" || r.state === "queued" : r.state === filter));
  const close = () => {
    openMission(false);
    setNoteFor(null);
  };

  return (
    <Modal open={open} onClose={close} title="Mission Control" subtitle="Everything Spark is doing, in every conversation" width="max-w-4xl">
      <div className="flex flex-wrap items-center gap-2 px-6 pt-4">
        <Segmented<Filter>
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "All" },
            { value: "needs", label: `Needs you${count("needs") ? ` · ${count("needs")}` : ""}` },
            { value: "working", label: `Working${count(["working", "queued"]) ? ` · ${count(["working", "queued"])}` : ""}` },
            { value: "paused", label: `Paused${count("paused") ? ` · ${count("paused")}` : ""}` },
            { value: "done", label: "Done today" },
          ]}
        />
        <div className="flex-1" />
        <Button size="sm" onClick={() => setNoteFor(noteFor ? null : "")}>
          <IconInbox size={13} /> Send a note
        </Button>
        <Button size="sm" onClick={() => setRemote((r) => !r)} aria-pressed={remote}>
          <IconQr size={13} /> Mobile Remote
        </Button>
      </div>

      {remote && (
        <div className="px-6 pt-4">
          <RemotePanel />
        </div>
      )}
      {noteFor !== null && (
        <div className="px-6 pt-4">
          <NoteComposer from={noteFor || undefined} onDone={() => setNoteFor(null)} />
        </div>
      )}

      <div className="flex flex-col gap-2 px-6 py-4">
        {!shown.length && <div className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-[13px] text-faint">{filter === "all" ? "Nothing is happening right now." : `Nothing ${STATE_LABEL[filter as TaskState]?.toLowerCase() ?? ""} right now.`}</div>}
        {shown.map((r) => (
          <Row key={r.sid} r={r} onNote={() => setNoteFor(r.sid)} onClose={close} />
        ))}
      </div>
    </Modal>
  );
}

function Row({ r, onNote, onClose }: { r: TaskRow; onNote: () => void; onClose: () => void }) {
  const st = useStore.getState;
  const running = useStore((s) => s.running);
  const jump = () => {
    st().openTarget(r.sid);
    onClose();
  };
  const resume = () => {
    if (!r.mid) return;
    st().openTarget(r.sid);
    st().resume(r.mid);
  };
  return (
    <div className={cx("card glass rounded-xl border bg-raised px-4 py-3", r.state === "needs" ? "border-warn/40" : "border-line")}>
      <div className="flex items-center gap-3">
        <span className={cx("size-2 flex-none rounded-full", DOT[r.state])} aria-hidden />
        <span className="flex-none text-faint" title={KIND_LABEL[r.kind]}>
          {KIND_ICON[r.kind]}
        </span>
        <button onClick={jump} className="min-w-0 flex-1 text-left">
          <div className="flex items-center gap-2">
            <span className="truncate text-[13.5px] font-medium">{r.title}</span>
            <span className="flex-none rounded-md border border-line px-1.5 py-px text-[10.5px] text-faint">{KIND_LABEL[r.kind]}</span>
            {r.worktree && (
              <span className="flex flex-none items-center gap-1 rounded-md border border-line px-1.5 py-px text-[10.5px] text-faint" title="Working in its own Git worktree">
                <IconBranch size={10} /> {r.worktree}
              </span>
            )}
          </div>
          <div className="truncate text-[12px] text-muted">
            {r.label}
            {r.goal && r.state !== "working" ? ` · ${r.goal}` : ""}
            {r.snippet && r.state !== "needs" ? ` · ${r.snippet}` : ""}
          </div>
        </button>
        <div className="flex flex-none items-center gap-1.5">
          {running === r.sid && (
            <>
              <Button size="sm" variant="ghost" onClick={() => st().pauseRun()} title="Pause: Resume carries on from the last saved step">
                <IconPause size={12} /> Pause
              </Button>
              <Button size="sm" variant="ghost" onClick={() => st().stop()}>
                <IconStop size={11} /> Stop
              </Button>
            </>
          )}
          {r.persist === "working" && (
            <Button size="sm" variant="ghost" onClick={() => st().finishPersistent(r.sid)} title="Finish: the improvement under way is the last one; Spark completes it, verifies it and wraps up">
              <IconCheck size={12} /> Finish
            </Button>
          )}
          {r.persist === "finishing" && <span className="px-1.5 text-[12px] text-faint">Finishing…</span>}
          {r.state === "working" && running !== r.sid && r.goal?.startsWith("Goal") && (
            <Button size="sm" variant="ghost" onClick={() => (st().openTarget(r.sid), st().setGoal({ on: false }))}>
              <IconTarget size={12} /> End goal
            </Button>
          )}
          {r.state === "paused" && r.label.startsWith("Paused") && (
            <Button size="sm" variant="ghost" disabled={!!running} onClick={resume}>
              <IconPlay size={11} /> Resume
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={onNote} title="Send this conversation a note">
            <IconInbox size={12} />
          </Button>
          <Button size="sm" onClick={jump}>
            Open
          </Button>
        </div>
      </div>
      {r.prompts.map((p) => (
        <PromptRow key={p.blockId} p={p} onOpen={jump} />
      ))}
      {r.agents.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5 pl-[42px]">
          {r.agents.map((a, i) => (
            <span key={i} className="flex items-center gap-1.5 rounded-md border border-line bg-panel px-2 py-0.5 text-[11px] text-muted" title={a.activity}>
              <span className="step-dot !size-2.5" data-s={a.status === "running" ? "in_progress" : a.status === "done" ? "completed" : a.status === "failed" ? "failed" : "pending"} />
              {a.name}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function PromptRow({ p, onOpen }: { p: Prompt; onOpen: () => void }) {
  const st = useStore.getState;
  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-lg border border-warn/30 bg-panel px-3 py-2 pl-[42px]">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-[12.5px] font-medium">
          {p.ghost && <IconGhosthand size={12} className="text-spark" />}
          {p.title}
        </div>
        {p.detail && <div className="truncate text-[11.5px] text-faint">{p.detail}</div>}
      </div>
      {p.kind === "question" ? (
        <Button size="sm" onClick={onOpen}>
          Answer
        </Button>
      ) : (
        <>
          <Button size="sm" variant="ghost" onClick={() => (p.kind === "permission" ? st().decidePermission(p.blockId, "deny") : st().decideApproval(p.blockId, false))}>
            <IconX size={11} /> Deny
          </Button>
          <Button size="sm" variant="primary" onClick={() => (p.kind === "permission" ? st().decidePermission(p.blockId, "once") : st().decideApproval(p.blockId, true))}>
            <IconCheck size={11} /> Accept
          </Button>
        </>
      )}
    </div>
  );
}

/** a note from one conversation to another */
export function NoteComposer({ from, text: initial = "", onDone }: { from?: string; text?: string; onDone: () => void }) {
  const sessions = useStore((s) => s.sessions);
  const activeId = useStore((s) => s.activeId);
  const running = useStore((s) => !!s.running);
  const [src, setSrc] = useState(from ?? activeId);
  const [to, setTo] = useState(() => sessions.find((s) => s.id !== (from ?? activeId) && !s.partner)?.id ?? "");
  const [text, setText] = useState(initial);
  const [run, setRun] = useState(false);
  const options = sessions.filter((s) => !s.partner || s.messages.length).map((s) => ({ value: s.id, label: s.buddy?.name ?? s.title, text: s.buddy?.name ?? s.title }));
  const send = () => {
    if (useStore.getState().sendToSession(to, text, src, run)) {
      useStore.getState().toast(run && !running ? "Sent; it's working on it." : "Sent. It reads the note with its next message.", "success");
      onDone();
    }
  };
  return (
    <div className="rounded-xl border border-line-strong bg-raised p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
        <span>From</span>
        <Select size="sm" value={src} options={options} onChange={setSrc} ariaLabel="From conversation" width={240} searchable />
        <span>to</span>
        <Select size="sm" value={to} options={options.filter((o) => o.value !== src)} onChange={setTo} ariaLabel="To conversation" width={240} searchable />
      </div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value.slice(0, 8000))}
        rows={3}
        placeholder="Findings, a status update or a note: e.g. “The API now returns dates as ISO strings; update the docs table.”"
        className="w-full resize-y rounded-lg border border-line bg-panel px-3 py-2 text-[13px] outline-none focus:border-tint/30"
      />
      <div className="mt-2 flex items-center gap-3">
        <label className="flex items-center gap-2 text-[12px] text-muted">
          <input type="checkbox" checked={run} onChange={(e) => setRun(e.target.checked)} disabled={running} />
          {running ? "Spark is busy: it reads it with its next message" : "Start it working on this now"}
        </label>
        <div className="flex-1" />
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" disabled={!to || !text.trim()} onClick={send}>
          Send note
        </Button>
      </div>
    </div>
  );
}
