/* Shared bits for the SparkBuddy (autonomous agents) view. */

import type { BuddySchedule } from "@/core/types";
import type { BuddyStatus } from "@/state/store";
import { cx } from "../primitives";

export const STATUS_LABEL: Record<BuddyStatus, string> = {
  running: "Running",
  waiting: "Waiting for approval",
  scheduled: "Scheduled · 24/7",
  paused: "Paused",
  idle: "Idle",
};

export const SCHEDULE_LABEL: Record<BuddySchedule, string> = {
  manual: "Manual",
  "15m": "Every 15 min",
  "30m": "Every 30 min",
  "1h": "Hourly",
  "3h": "Every 3 hours",
  "6h": "Every 6 hours",
  "12h": "Every 12 hours",
  "24h": "Daily",
};

export function StatusBadge({ status, compact }: { status: BuddyStatus; compact?: boolean }) {
  return (
    <span className={cx("buddy-badge inline-flex flex-none items-center gap-1.5 rounded-full text-[10.5px] font-medium", compact ? "px-0" : "px-2 py-0.5")} data-s={status}>
      <span className="buddy-dot size-1.5 flex-none rounded-full" />
      {!compact && STATUS_LABEL[status]}
    </span>
  );
}

export function when(t: number | undefined): string {
  if (!t) return "—";
  const d = t - Date.now();
  const abs = Math.abs(d);
  if (abs < 5000) return "just now";
  const unit = abs < 60_000 ? `${Math.max(1, Math.round(abs / 1000))}s` : abs < 3_600_000 ? `${Math.round(abs / 60_000)}m` : abs < 86_400_000 ? `${Math.round(abs / 3_600_000)}h` : `${Math.round(abs / 86_400_000)}d`;
  return d >= 0 ? `in ${unit}` : `${unit} ago`;
}

export const BUDDY_TEMPLATES: { icon: string; name: string; mission: string; schedule: BuddySchedule; task: string }[] = [
  {
    icon: "📬",
    name: "Inbox triage",
    mission:
      "Keep my Gmail inbox under control. Find unread mail from the last day, group it by urgency, and draft (never send) short replies for anything that needs one. Summarise what you found and which drafts are waiting for me.",
    schedule: "1h",
    task: "Triage new unread email since your last run and draft replies where needed.",
  },
  {
    icon: "🔍",
    name: "PR reviewer",
    mission:
      "Watch my default GitHub repository. Review open pull requests: read the changed files, look for bugs, risky changes and missing tests, and report a short review per PR. Don't push or merge anything.",
    schedule: "3h",
    task: "Review any open pull requests that changed since your last run.",
  },
  {
    icon: "📰",
    name: "Research digest",
    mission: "Each run, research the latest news on the topics I care about (ask me once if you don't know them), read the best sources, and write a crisp digest with links.",
    schedule: "24h",
    task: "Write today's research digest.",
  },
  {
    icon: "🛠️",
    name: "Build watcher",
    mission: "Through the Local Bridge, run the project's tests and build in my working directory. If something fails, find the cause and propose a fix (ask before writing files).",
    schedule: "manual",
    task: "Run the tests and build, and report anything broken.",
  },
];
