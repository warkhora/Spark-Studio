/* ============================================================
   Spark Studio v2 — shared domain types.
   UI-facing message model is deliberately separate from the
   provider-neutral wire history (ChatMsg) the engine sends.
   ============================================================ */

export type Mode = "code" | "cowork" | "chat";

/** a mode from storage: Plan became part of Cowork in v5 */
export const asMode = (m: unknown, fallback: Mode = "code"): Mode => (m === "code" || m === "cowork" || m === "chat" ? m : m === "plan" ? "cowork" : fallback);

export type ProviderId = "arena" | "openrouter" | "groq" | "anthropic" | "gemini" | "custom";

/* ---------------- provider-neutral conversation ---------------- */

export interface Attachment {
  id: string;
  name: string;
  kind: "image" | "text" | "binary";
  mime: string;
  size: number;
  /** data URL (images only) */
  dataUrl?: string;
  /** decoded text (text-like files only) */
  text?: string;
}

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
  /** provider metadata that must be echoed back (e.g. Gemini thought_signature) */
  extra?: unknown;
}

export type ChatMsg =
  | {
      role: "user";
      content: string;
      attachments?: Attachment[];
      /** the message it is on screen */
      mid?: string;
    }
  | {
      role: "assistant";
      content: string;
      toolCalls?: ToolCall[];
      /** Anthropic: the exact content blocks (thinking + signatures, server tools) to replay */
      raw?: unknown[];
      /** OpenRouter: reasoning_details to replay in tool loops */
      reasoningDetails?: unknown[];
    }
  | { role: "tool"; toolCallId: string; name: string; content: string; isError?: boolean };

/* ---------------- usage & telemetry ---------------- */

export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** provider-reported exact USD (OpenRouter) */
  reportedCost?: number;
}

export const emptyUsage = (): Usage => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });

export interface Source {
  url: string;
  title?: string;
  snippet?: string;
}

/* ---------------- UI message blocks ---------------- */

export type StepStatus = "pending" | "in_progress" | "completed" | "failed";

/** permission capabilities (Settings → Permissions) */
export type CapabilityId =
  | "delete"
  | "overwrite"
  | "run_code"
  | "web"
  | "clipboard"
  | "github_write"
  | "database_write"
  | "mcp"
  | "local_system"
  | "email_send"
  | "drive_write"
  // Notion, Linear, Discord (v7.7)
  | "workspace_write"
  | "browser"
  // Ghosthand (v7.2)
  | "send_messages"
  | "system_settings"
  | "payments";

/* ---------------- ask_user_question ---------------- */

export type QuestionMode = "single_choice" | "multi_choice" | "text_input" | "permission_gate";
export type QuestionAction = "answer" | "allow_once" | "allow_forever" | "deny";

export interface QuestionOption {
  id: string;
  label: string;
  description?: string;
  style?: "primary" | "secondary" | "danger";
  actionType?: QuestionAction;
}

export interface QuestionAnswer {
  optionIds: string[];
  labels: string[];
  text?: string;
  actionType?: QuestionAction;
}

export interface PlanStep {
  title: string;
  status: StepStatus;
  /** 1-based steps that must be finished first */
  after?: number[];
  /** what "done" means for a milestone */
  detail?: string;
}

export type FileOpStatus = "writing" | "synced" | "failed";

export type Block =
  | { id: string; type: "text"; text: string }
  | { id: string; type: "reasoning"; text: string }
  | {
      id: string;
      type: "tool";
      name: string;
      summary: string;
      status: "running" | "done" | "failed";
      output?: string;
      /** web_search / fetch_webpage */
      query?: string;
      sources?: Source[];
      /** capture_preview_screenshot: the captured image (data URL) */
      image?: string;
    }
  | {
      id: string;
      type: "file";
      path: string;
      op: "create" | "update" | "delete";
      status: FileOpStatus;
      error?: string;
      /** bytes when known */
      bytes?: number;
      /** unified-ish diff of the change (edit_file / diff_edit_file) */
      diff?: string;
    }
  | {
      id: string;
      type: "approval";
      action: string;
      detail: string;
      decision?: "approved" | "denied";
    }
  | {
      id: string;
      type: "ask";
      toolCallId: string;
      questions: { question: string; options: string[] }[];
      answers?: string[];
    }
  | {
      id: string;
      type: "question";
      toolCallId: string;
      title: string;
      description?: string;
      mode: QuestionMode;
      options: QuestionOption[];
      allowCustomText?: boolean;
      answer?: QuestionAnswer;
    }
  | {
      id: string;
      type: "permission";
      capability: CapabilityId;
      action: string;
      target: string;
      decision?: "once" | "forever" | "deny";
    }
  | { id: string; type: "agents"; title: string; flow: AgentsFlow; agents: AgentRun[] }
  | { id: string; type: "artifact"; artifactId: string; title: string; kind: ArtifactKind }
  | { id: string; type: "notice"; tone: "info" | "warn" | "error"; text: string }
  /** the soft cap paused this answer: the banner with "Continue anyway" */
  | { id: string; type: "quota"; text: string; resolved?: boolean };

/* ---------------- subagents and teams ---------------- */

/** at the same time, one after another, or taking turns (sandbox players) */
export type AgentsFlow = "parallel" | "sequence" | "turns";

export interface AgentLogItem {
  id: string;
  kind: "tool" | "file" | "note";
  text: string;
  status: "running" | "done" | "failed";
}

export interface AgentRun {
  id: string;
  name: string;
  icon?: string;
  task: string;
  status: "queued" | "running" | "done" | "failed" | "stopped";
  /** what it's doing right now, one line */
  activity: string;
  log: AgentLogItem[];
  report?: string;
  error?: string;
  files?: string[];
  tokens?: number;
  cost?: number | null;
  startedAt?: number;
  endedAt?: number;
}

export type ArtifactKind = "html" | "svg" | "markdown" | "code";

export interface Artifact {
  id: string;
  kind: ArtifactKind;
  title: string;
  content: string;
  language?: string;
}

export type TurnStatus = "streaming" | "awaiting" | "done" | "error" | "stopped" | "paused";

export interface UiMessage {
  id: string;
  role: "user" | "assistant";
  mode: Mode;
  createdAt: number;
  /** user only */
  text?: string;
  /** sent while Spark was working on the message before it, which it belongs to */
  told?: boolean;
  attachments?: Attachment[];
  /** assistant only */
  blocks?: Block[];
  plan?: PlanStep[];
  sources?: Source[];
  status?: TurnStatus;
  model?: string;
  provider?: string;
  usage?: Usage;
  cost?: number | null;
  durationMs?: number;
  /** a proposed blueprint is waiting for the user to start it */
  committable?: boolean;
  /** multi-model compare (Arena) run */
  compare?: CompareRun;
}

/* ---------------- multi-model compare ---------------- */

export interface CompareSide {
  /** provider KEY (built-in id or custom:<slug>) */
  provider: string;
  providerLabel: string;
  model: string;
  text: string;
  status: "streaming" | "done" | "error" | "stopped";
  error?: string;
  usage?: Usage;
  cost?: number | null;
  durationMs?: number;
  ttftMs?: number;
  tps?: number | null;
}

export interface CompareRun {
  prompt: string;
  sides: CompareSide[];
  /** index of the response promoted into the thread */
  chosen?: number;
}

/* ---------------- sessions ---------------- */

export interface Session {
  id: string;
  title: string;
  mode: Mode;
  createdAt: number;
  updatedAt: number;
  messages: UiMessage[];
  /** provider-neutral wire history fed back to the model */
  history: ChatMsg[];
  /** pending ask_user tool call id, when the agent is paused */
  pendingAsk?: string;
  /** session spend-alert threshold already notified */
  alertedSession?: number;
  /** per-session reasoning effort override (composer pill) */
  effort?: import("./effort").Effort;
  /** the agent may hand parts of its work to subagents */
  subagents?: boolean;
  /** tools beyond the core ones: switched on in the composer, or loaded by the model */
  tools?: string[];
  /** also open in the terminal (the `spark` command) */
  terminal?: { cwd: string | null; running: boolean };
  /** set when this session is a SparkBuddy (an autonomous agent with its own config) */
  buddy?: BuddyConfig;
  /** the Spark Cowork partner: its conversation lives in the Cowork drawer, not the session list */
  partner?: boolean;
  /** Goal mode: keep working until a check passes */
  goal?: GoalState;
  /** Persistent Mode: keeps improving after the main task, until Finish (v7.6) */
  persist?: PersistState;
  /** the Test tool: a stress-test and bug-hunting sweep on every run */
  bugHunt?: boolean;
  /** forked into its own Git worktree */
  worktree?: WorktreeInfo;
  /** notes from other conversations, sent with this one's next prompt */
  inbox?: string[];
  /** made in the minimal Chat (desktop and sparkstudioai.vercel.app/chat): always Chat mode, synced
      to the account (users/{uid}/chats) so it follows the person between the app and the web */
  chatView?: boolean;
}

/* ---------------- Goal mode ---------------- */

export type GoalStatus = "idle" | "working" | "checking" | "met" | "capped" | "stopped" | "budget";

export interface GoalVerdict {
  pass: number;
  met: boolean;
  note: string;
}

export type PersistStatus = "idle" | "working" | "finishing" | "finished" | "stopped" | "capped" | "budget";
export interface PersistState {
  on: boolean;
  pass: number;
  status: PersistStatus;
}

export interface GoalState {
  /** the composer's Goal toggle */
  on: boolean;
  /** what has to be true, and how to check it */
  check: string;
  /** most passes before it gives up */
  max: number;
  /** the request the goal is for */
  objective?: string;
  pass: number;
  status: GoalStatus;
  verdicts: GoalVerdict[];
}

/* ---------------- Git worktrees ---------------- */

export interface WorktreeInfo {
  /** the worktree's folder */
  dir: string;
  branch: string;
  /** the branch it started from */
  base: string;
  /** the main checkout */
  root: string;
  /** the conversation it was forked from */
  from: string;
  status: "open" | "merged" | "discarded";
}

/* ---------------- SparkBuddy (autonomous agents) ---------------- */

export type BuddySchedule = "manual" | "15m" | "30m" | "1h" | "3h" | "6h" | "12h" | "24h";
export type BuddyPerm = "inherit" | "ask" | "allow" | "deny";

export const BUDDY_SCHEDULE_MS: Record<BuddySchedule, number> = {
  manual: 0,
  "15m": 15 * 60_000,
  "30m": 30 * 60_000,
  "1h": 3_600_000,
  "3h": 3 * 3_600_000,
  "6h": 6 * 3_600_000,
  "12h": 12 * 3_600_000,
  "24h": 24 * 3_600_000,
};

export interface BuddyConnectorScope {
  web: boolean;
  github: boolean;
  google: boolean;
  supabase: boolean;
  mcp: boolean;
  bridge: boolean;
}

export interface TeamMember {
  id: string;
  name: string;
  /** one emoji */
  icon: string;
  /** what it's good at and how it works */
  role: string;
  /** its own model (unset = the team's) */
  provider?: string;
  model?: string;
}

export interface TeamConfig {
  /** one after another, or all at once */
  flow: "sequence" | "parallel";
  /** sequence only: how often the last member may send the work back (1 = never) */
  rounds: number;
  members: TeamMember[];
}

export interface BuddyConfig {
  name: string;
  /** one emoji */
  icon: string;
  /** core mission / system instructions */
  mission: string;
  schedule: BuddySchedule;
  /** what a scheduled run is asked to do (defaults to the mission) */
  scheduledTask: string;
  nextRunAt?: number;
  lastRunAt?: number;
  /** dedicated provider + model + effort (unset = the global choice) */
  provider?: string;
  model?: string;
  effort?: import("./effort").Effort;
  connectors: BuddyConnectorScope;
  /** names of skills switched off for this buddy */
  disabledSkills: string[];
  /** per-capability rule; "inherit" (or missing) = Settings → Permissions */
  permissions: Partial<Record<CapabilityId, BuddyPerm>>;
  /** paused buddies never run on schedule or from Telegram */
  paused: boolean;
  /** mirror status + permission requests to Telegram (via the Local Bridge) */
  remote: boolean;
  /** autonomous step budget per run */
  maxSteps: number;
  /** a team of agents instead of one; this SparkBuddy leads it */
  team?: TeamConfig;
}

export const DEFAULT_BUDDY_SCOPE: BuddyConnectorScope = { web: true, github: true, google: true, supabase: true, mcp: true, bridge: true };

/** icon value that renders the SparkBuddy brand logo instead of an emoji */
export const BUDDY_LOGO_ICON = "spark";
/** a buddy icon for plain-text places (Telegram, OS notifications) */
export const buddyEmoji = (icon: string) => (icon === BUDDY_LOGO_ICON || !icon ? "⚡" : icon);

export function newBuddyConfig(p: Partial<BuddyConfig> = {}): BuddyConfig {
  return {
    name: "New SparkBuddy",
    icon: BUDDY_LOGO_ICON,
    mission: "",
    schedule: "manual",
    scheduledTask: "",
    connectors: { ...DEFAULT_BUDDY_SCOPE },
    disabledSkills: [],
    permissions: {},
    paused: false,
    remote: false,
    maxSteps: 40,
    ...p,
  };
}

export interface MemoryItem {
  id: string;
  text: string;
  createdAt: number;
}

/* ---------------- ledger ---------------- */

export interface LedgerEntry {
  id: string;
  at: number;
  sessionId: string;
  title: string;
  mode: Mode;
  provider: string;
  model: string;
  usage: Usage;
  /** null = model has no verified price */
  cost: number | null;
  /** cache savings vs. uncached input, USD (null when unpriced) */
  savings: number | null;
  /** wall-clock ms of active AI work */
  activeMs: number;
  steps: number;
}
