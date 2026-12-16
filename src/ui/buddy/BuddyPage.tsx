/* SparkBuddy main area: the live agent console (thought stream + tool activity,
   live HUD, run / pause / stop) with direct chat & steering, and the per-buddy
   configuration drawer. Without a selected buddy: templates to start from. */

import { useEffect, useRef, useState } from "react";
import { formatUsd } from "@/core/pricing";
import { labelOf, formatModelDisplayName } from "@/core/providers";
import { buddyStatus, useActiveSession, useStore } from "@/state/store";
import { BrandLogo, BuddyAvatar } from "../BrandLogo";
import { ChatArea } from "../chat/ChatArea";
import { Thread } from "../chat/Thread";
import { IconEye, IconPanel, IconPause, IconPlay, IconSend, IconSliders, IconStop } from "../icons";
import { useFlip } from "../motion";
import { Button, cx, formatTokens, IconButton, usePresence } from "../primitives";
import { UsagePill } from "../UsagePill";
import { BuddyConfigPanel } from "./BuddyConfig";
import { BUDDY_TEMPLATES, SCHEDULE_LABEL, StatusBadge, when } from "./common";
import { TEAM_TEMPLATES } from "./TeamTab";
import { GhosthandToggle } from "../GhosthandToggle";

export function BuddyPage() {
  const session = useActiveSession();
  if (!session?.buddy) return <BuddyHome />;
  return <BuddyConsole key={session.id} />;
}

/* ---------------- no buddy selected ---------------- */

function BuddyHome() {
  const create = useStore((s) => s.createBuddy);
  const count = useStore((s) => s.sessions.filter((x) => x.buddy).length);
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[760px] px-6 pb-12 pt-14">
        <span className="grid size-12 place-items-center rounded-2xl border border-line-strong bg-raised">
          <BrandLogo variant="buddy" size={30} />
        </span>
        <h1 className="mt-4 text-[22px] font-semibold tracking-tight">SparkBuddy</h1>
        <p className="mt-1.5 max-w-[560px] text-[13.5px] leading-relaxed text-muted">
          Persistent autonomous agents. Each one has its own mission, model, schedule, connectors, skills and permission rules. It plans, works through the steps on its own, and asks you
          before anything risky — here or on your phone.
        </p>
        <h2 className="mt-8 text-[14px] font-medium">Agents</h2>
        <div className="mt-2.5 grid gap-3 sm:grid-cols-2">
          {BUDDY_TEMPLATES.map((t) => (
            <button
              key={t.name}
              onClick={() => create({ icon: t.icon, name: t.name, mission: t.mission, schedule: t.schedule, scheduledTask: t.task })}
              className="card glass rounded-xl border border-line px-4 py-3.5 text-left transition-colors hover:border-line-strong"
            >
              <div className="flex items-center gap-2">
                <span className="text-[18px] leading-none">{t.icon}</span>
                <span className="text-[13.5px] font-medium">{t.name}</span>
                <span className="ml-auto text-[10.5px] text-dim">{SCHEDULE_LABEL[t.schedule]}</span>
              </div>
              <p className="mt-1.5 line-clamp-3 text-[12px] leading-relaxed text-faint">{t.mission}</p>
            </button>
          ))}
        </div>
        <h2 className="mt-8 text-[14px] font-medium">Teams</h2>
        <p className="mt-1 text-[12.5px] text-faint">Several agents with different jobs, sharing one workspace.</p>
        <div className="mt-2.5 grid gap-3 sm:grid-cols-3">
          {TEAM_TEMPLATES.map((t) => {
            const team = t.team();
            return (
              <button
                key={t.name}
                onClick={() => create({ icon: t.icon, name: t.name, mission: t.mission, team })}
                className="card glass flex flex-col rounded-xl border border-line px-4 py-3.5 text-left transition-colors hover:border-line-strong"
              >
                <span className="text-[13.5px] font-medium">{t.name}</span>
                <span className="mt-1 flex-1 text-[12px] leading-relaxed text-faint">{t.line}</span>
                <span className="mt-2.5 flex items-center gap-1.5 text-[15px] leading-none" aria-label={team.members.map((m) => m.name).join(", ")}>
                  {team.members.map((m) => (
                    <span key={m.id} title={m.name}>
                      {m.icon}
                    </span>
                  ))}
                </span>
              </button>
            );
          })}
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Button variant="primary" onClick={() => create()}>
            Start from scratch
          </Button>
          <span className="text-[12px] text-faint">{count ? `${count} SparkBuddy${count > 1 ? "s" : ""} in the sidebar.` : "Or open a Cowork session and choose “Convert to SparkBuddy”."}</span>
        </div>
      </div>
    </div>
  );
}

/* ---------------- console ---------------- */

function BuddyConsole() {
  const session = useActiveSession();
  const b = session.buddy!;
  const [configOpen, setConfigOpen] = useState(!session.messages.length && !b.mission.trim());
  const config = usePresence(configOpen, 220);
  useFlip(config.mounted);
  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <BuddyHeader configOpen={configOpen} onConfig={() => setConfigOpen((o) => !o)} />
        <ChatArea dock={<BuddyComposer />}>{session.messages.length ? <Thread /> : <BuddyIntro onConfig={() => setConfigOpen(true)} />}</ChatArea>
      </div>
      {config.mounted && (
        <div className="drawer flex min-h-0" data-state={config.state}>
          <BuddyConfigPanel session={session} onClose={() => setConfigOpen(false)} />
        </div>
      )}
    </div>
  );
}

function BuddyHeader({ configOpen, onConfig }: { configOpen: boolean; onConfig: () => void }) {
  const session = useActiveSession();
  const b = session.buddy!;
  const running = useStore((s) => s.running);
  const isRunning = running === session.id;
  const hud = useStore((s) => (s.running === session.id ? s.hud : null));
  const providers = useStore((s) => s.settings.providers);
  const globalProvider = useStore((s) => s.settings.provider);
  const models = useStore((s) => s.settings.models);
  const panel = useStore((s) => s.panel);
  const openPanel = useStore((s) => s.openPanel);
  const runBuddy = useStore((s) => s.runBuddy);
  const update = useStore((s) => s.updateBuddy);
  const stop = useStore((s) => s.stop);
  const status = buddyStatus(session, running);
  const prov = b.provider || globalProvider;
  const model = b.model || models[prov] || "";
  return (
    <header className="main-header flex min-h-12 flex-none flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line px-3 py-2">
      <span className="grid size-8 flex-none place-items-center rounded-lg border border-line bg-raised">
        <BuddyAvatar icon={b.icon} size={19} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="truncate text-[13.5px] font-medium">{b.name}</h1>
          <StatusBadge status={status} />
        </div>
        <div className="truncate text-[11px] text-faint">
          {labelOf(prov, providers[prov])} · {formatModelDisplayName(model) || "default model"} · {SCHEDULE_LABEL[b.schedule]}
          {b.schedule !== "manual" && !b.paused ? ` · next ${when(b.nextRunAt)}` : ""}
          {b.lastRunAt ? ` · last run ${when(b.lastRunAt)}` : ""}
        </div>
      </div>
      {hud && (
        <div className="buddy-hud hidden items-center gap-3 rounded-lg border border-line px-2.5 py-1 font-mono text-[11px] text-muted lg:flex" aria-live="off">
          <span title="Input tokens">↑ {formatTokens(hud.input)}</span>
          <span title="Output tokens">↓ {formatTokens(hud.output)}</span>
          {hud.tps != null && <span title="Tokens per second">{Math.round(hud.tps)} t/s</span>}
          <span title="Cost so far">{hud.cost != null ? formatUsd(hud.cost) : "—"}</span>
        </div>
      )}
      <div className="flex items-center gap-1.5">
        {isRunning ? (
          <Button size="sm" onClick={stop} title="Stop this run">
            <IconStop size={12} /> Stop
          </Button>
        ) : (
          <Button size="sm" variant="primary" onClick={() => void runBuddy(session.id)} disabled={!!running} title={running ? "Another task is running" : "Run the mission now"}>
            <IconPlay size={12} /> Run now
          </Button>
        )}
        <Button size="sm" onClick={() => update(session.id, { paused: !b.paused })} title={b.paused ? "Resume schedules and Telegram tasks" : "Pause schedules and Telegram tasks"}>
          {b.paused ? <IconPlay size={12} /> : <IconPause size={12} />} {b.paused ? "Resume" : "Pause"}
        </Button>
        <IconButton active={configOpen} onClick={onConfig} title="Configure" aria-label="Configure this SparkBuddy">
          <IconSliders />
        </IconButton>
        <IconButton active={panel === "preview"} onClick={() => openPanel(panel === "preview" ? null : "preview")} title="Preview" aria-label="Toggle preview">
          <IconEye />
        </IconButton>
        <IconButton active={panel === "files" || panel === "artifact"} onClick={() => openPanel(panel ? null : "files")} title="Workspace files" aria-label="Toggle workspace panel">
          <IconPanel />
        </IconButton>
      </div>
    </header>
  );
}

function BuddyIntro({ onConfig }: { onConfig: () => void }) {
  const session = useActiveSession();
  const b = session.buddy!;
  const runBuddy = useStore((s) => s.runBuddy);
  const running = useStore((s) => !!s.running);
  return (
    <div className="chat-scroll flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[680px] px-6 pt-12">
        <BuddyAvatar icon={b.icon} size={40} />
        <h2 className="mt-3 text-[20px] font-semibold tracking-tight">{b.name}</h2>
        {b.mission.trim() ? (
          <p className="mt-2 whitespace-pre-wrap text-[13.5px] leading-relaxed text-muted">{b.mission}</p>
        ) : (
          <p className="mt-2 text-[13.5px] text-faint">Give this buddy a mission in Configure → Identity, then run it — or just send it a task below.</p>
        )}
        {b.team && (
          <ol className="mt-5 overflow-hidden rounded-xl border border-line">
            {b.team.members.map((m, i) => (
              <li key={m.id} className={cx("flex items-start gap-3 px-4 py-3", i > 0 && "border-t border-line")}>
                {b.team!.flow === "sequence" && <span className="w-3 flex-none pt-0.5 text-[12px] tabular-nums text-dim">{i + 1}</span>}
                <BuddyAvatar icon={m.icon} size={18} className="mt-0.5" />
                <div className="min-w-0">
                  <div className="text-[13px] font-medium">{m.name}</div>
                  <div className="line-clamp-2 text-[12px] leading-relaxed text-faint">{m.role}</div>
                </div>
              </li>
            ))}
          </ol>
        )}
        <div className="mt-5 flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => void runBuddy(session.id)} disabled={running || !b.mission.trim()}>
            <IconPlay size={12} /> Run mission now
          </Button>
          <Button onClick={onConfig}>Configure</Button>
        </div>
        <ul className="mt-6 space-y-1.5 text-[12.5px] text-faint">
          {b.team && <li>• The team works first{b.team.flow === "sequence" ? ", one after another" : ", all at once"}; then {b.name} checks and finishes the result.</li>}
          <li>• Each run starts with a plan, then works through it — tools, connectors and thoughts stream in here live.</li>
          <li>• Type below at any time: while it's running your message steers its next step; when idle it starts a new run.</li>
          <li>• Risky actions follow this buddy's own permission rules (Configure → Rules).</li>
        </ul>
      </div>
    </div>
  );
}

function BuddyComposer() {
  const session = useActiveSession();
  const send = useStore((s) => s.send);
  const running = useStore((s) => s.running);
  const isRunning = running === session.id;
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(200, el.scrollHeight)}px`;
  }, [text]);
  const busyElsewhere = !!running && !isRunning;
  const submit = () => {
    const t = text.trim();
    if (!t || busyElsewhere) return;
    setText("");
    void send(t, []);
  };
  const placeholder = isRunning
    ? `Steer ${session.buddy!.name} — it reads this on its next step…`
    : session.pendingAsk
      ? "Answer its question…"
      : `Send ${session.buddy!.name} a task or a follow-up…`;
  return (
    <div className="flex-none px-4 pb-4 pt-2">
      <div className={cx("composer glass relative mx-auto flex max-w-[760px] items-end gap-2 rounded-2xl border border-line-strong bg-panel px-3 py-2.5")}>
        <textarea
          ref={ref}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder={busyElsewhere ? "Another task is running…" : placeholder}
          aria-label="Message this SparkBuddy"
          className="max-h-[200px] min-h-[24px] flex-1 resize-none bg-transparent py-1 text-[14px] leading-relaxed text-fg outline-none placeholder:text-dim"
        />
        <GhosthandToggle sid={session.id} />
        <button
          onClick={submit}
          disabled={!text.trim() || busyElsewhere}
          className="grid size-8 flex-none place-items-center rounded-full bg-fg text-bg transition-opacity disabled:opacity-30"
          aria-label={isRunning ? "Steer" : "Send"}
          title={isRunning ? "Steer the running agent" : "Send"}
        >
          <IconSend size={15} />
        </button>
      </div>
      <UsagePill />
    </div>
  );
}
