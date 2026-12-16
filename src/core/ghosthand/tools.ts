/* ============================================================
   Ghosthand's tools: the agent on this computer's mouse and keyboard.

   ghost_observe   the foreground window's controls from Windows UI Automation, each with
                   the exact point to click (fast, no picture needed), or the open windows
   ghost_act       a batch of actions run back to back: click, type, hotkey, scroll, wait,
                   focus a window, open an app. Clicks are checked first: what's under the
                   point decides whether it needs the user's OK (Settings → Permissions)
   ghost_screenshot a scaled-down picture of the screen, only when the model has to see;
                   "unchanged" when nothing moved since the last one
   ============================================================ */

import type { Capability } from "../agent/executor";
import type { ConnectorResult, ConnectorTool } from "../connectors/registry";
import type { GhostAction, GhostElement, GhosthandBridge, GhostWindow } from "../platform";

export const GHOST_TOOLS = ["ghost_observe", "ghost_act", "ghost_screenshot"];

/** what an action can be that needs the user's OK, and the permission that decides */
export type Sensitive = "delete" | "send" | "settings" | "payment" | "terminal";
export const SENSITIVE_CAP: Record<Sensitive, Capability> = {
  delete: "delete",
  send: "send_messages",
  settings: "system_settings",
  payment: "payments",
  terminal: "local_system",
};
export const SENSITIVE_LABEL: Record<Sensitive, string> = {
  delete: "Delete files",
  send: "Send a message",
  settings: "Change system settings",
  payment: "Payment",
  terminal: "Terminal command",
};

export interface GhostContext {
  bridge: GhosthandBridge;
  /** the model can look at pictures */
  vision: boolean;
  /** the user's OK for a sensitive step (asks in the chat and on the HUD) */
  permit(cap: Capability, action: string, detail: string): Promise<boolean>;
  /** a few words for the HUD */
  status(label: string): void;
  /** Spark Studio's own window steps aside before the first action */
  minimizeFirst: boolean;
}

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required });
const str = (description: string) => ({ type: "string", description });
const num = (description: string) => ({ type: "number", description });

const ACTIONS = ["click", "double_click", "right_click", "move", "drag", "type", "hotkey", "key", "scroll", "wait", "focus", "open"];

/* ---------------- describing what's on screen ---------------- */

const q = (s: string) => `“${s}”`;

function line(e: GhostElement, i: number): string {
  const name = e.name ? ` ${q(e.name)}` : "";
  const value = e.value && e.value !== e.name ? ` = ${q(e.value)}` : "";
  const flags = [!e.enabled && "disabled", e.focused && "focused"].filter(Boolean).join(", ");
  return `[${i + 1}] ${e.type}${name}${value} @${e.x},${e.y}${flags ? ` (${flags})` : ""}`;
}

const windowLine = (w: GhostWindow) => `${q(w.title || "untitled")} (${w.app || "?"})${w.minimized ? " minimized" : ` at ${w.x},${w.y} ${w.w}×${w.h}`}${w.active ? " ← in front" : ""}`;

async function describeForeground(b: GhosthandBridge, max: number, query?: string): Promise<string> {
  const t = await b.observe("tree", { max, query });
  const els = t.elements ?? [];
  return [
    `In front: ${windowLine(t.window)}`,
    els.length ? `Controls${query ? ` matching ${q(query)}` : ""} (click at the @x,y point):\n${els.map(line).join("\n")}` : query ? `Nothing matches ${q(query)}.` : "No controls were reported (the app may not support UI Automation): use ghost_screenshot to see it.",
    t.more ? "(More controls exist: narrow it down with query.)" : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/* ---------------- spotting a step that needs the user's OK ---------------- */

const TERMINALS = /^(windowsterminal|wt|cmd|powershell|pwsh|conhost|openconsole|bash|wsl|mintty|alacritty|wezterm-gui|hyper|putty)$/i;
const MESSENGERS = /outlook|olk|thunderbird|hxoutlook|mail|whatsapp|teams|ms-teams|slack|discord|telegram|signal|messenger|skype|zoom/i;
const MAIL_TITLES = /outlook|gmail|mail|whatsapp|teams|slack|discord|telegram|signal|messenger|linkedin|proton/i;
const SETTINGS_APPS = /^(systemsettings|control|mmc|regedit|gpedit|taskschd|services|devmgmt|compmgmt|secpol|msconfig|ms-settings)$/i;

const BY_NAME: [RegExp, Sensitive][] = [
  [/\b(pay|pay now|buy|buy now|purchase|checkout|check out|place (your )?order|order now|complete (order|purchase)|subscribe|donate|transfer|send money|confirm payment|add to cart and pay)\b/i, "payment"],
  [/\b(delete|remove|erase|empty (the )?(recycle bin|trash)|permanently|uninstall|format|wipe|discard all)\b/i, "delete"],
  [/^(send|reply|reply all|post|publish|tweet|share|submit|send now|send message)\b/i, "send"],
];

interface Check {
  kind: Sensitive;
  why: string;
}

function classify(actions: GhostAction[], fg: GhostWindow | null, under: ({ element?: GhostElement; window?: string; app?: string } | null)[], declared?: string): Check[] {
  const out: Check[] = [];
  const add = (kind: Sensitive, why: string) => !out.some((c) => c.kind === kind) && out.push({ kind, why });
  const d = String(declared ?? "").toLowerCase();
  if (d in SENSITIVE_CAP) add(d as Sensitive, "the agent says this step does it");
  let typedInTerminal = false;
  let typed = false;
  let app = fg?.app ?? "";
  let title = fg?.title ?? "";
  let u = 0;
  for (const a of actions) {
    const keys = (a.keys ?? (a.key ? a.key.split("+") : a.text && (a.do === "hotkey" || a.do === "key") ? a.text.split("+") : [])).map((k) => k.trim().toLowerCase());
    if (/click/.test(a.do)) {
      const hit = under[u++];
      if (hit?.app) app = hit.app;
      if (hit?.window) title = hit.window;
      const name = hit?.element?.name ?? "";
      if (a.do !== "right_click") for (const [re, kind] of BY_NAME) if (name && re.test(name.trim())) add(kind, `clicking ${q(name)}${hit?.app ? ` in ${hit.app}` : ""}`);
      if (SETTINGS_APPS.test(app) && a.do !== "right_click") add("settings", `clicking ${name ? q(name) : "a setting"} in ${app}`);
    } else if (a.do === "focus") {
      const w = String(a.window ?? "");
      app = w;
      title = w;
    } else if (a.do === "open") {
      const t = String(a.target ?? "").trim();
      if (/^ms-settings:|^control(\.exe)?\b|\.msc$|^regedit|^gpedit/i.test(t)) add("settings", `opening ${t}`);
      else if (/\.(exe|bat|cmd|ps1|vbs|msi|reg|sh)$/i.test(t) || /^(cmd|powershell|pwsh|wt|bash|wsl)(\.exe)?$/i.test(t)) add("terminal", `running ${t}`);
    } else if (a.do === "type") {
      typed = true;
      if (TERMINALS.test(app) || /command prompt|powershell|terminal|bash/i.test(title)) typedInTerminal = true;
      if (/\n/.test(a.text ?? "") && typedInTerminal) add("terminal", `a command in ${app || "the terminal"}: ${(a.text ?? "").trim().slice(0, 160)}`);
    } else if (a.do === "hotkey" || a.do === "key") {
      const k = keys.join("+");
      if ((k === "enter" || k === "return") && typedInTerminal) add("terminal", `running what was typed in ${app || "the terminal"}`);
      if (((k === "ctrl+enter" || k === "alt+s") && MESSENGERS.test(app)) || ((k === "enter" || k === "ctrl+enter") && typed && (MESSENGERS.test(app) || MAIL_TITLES.test(title)) && !TERMINALS.test(app))) add("send", `pressing ${k} in ${app || title}`);
      if ((k === "shift+delete" || k === "delete" || k === "del") && /explorer/i.test(app)) add("delete", `pressing ${k} in File Explorer`);
      if (k === "win+r") add("terminal", "opening Run, which starts programs");
    }
  }
  return out;
}

/* ---------------- the tools ---------------- */

const clean = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

const loose = (v: unknown): unknown => {
  if (typeof v !== "string" || !/^\s*[[{]/.test(v)) return v;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
};

function actionsOf(a: Record<string, unknown>): GhostAction[] {
  const raw = loose(a.actions);
  const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? [raw] : [];
  return list
    .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
    .map((x) => {
      const n = (k: string) => (x[k] == null || x[k] === "" ? undefined : Math.round(Number(x[k])));
      const keys = Array.isArray(x.keys) ? x.keys.map(String) : typeof x.keys === "string" ? x.keys.split("+") : undefined;
      return {
        do: String(x.do ?? x.action ?? "").toLowerCase(),
        x: n("x"),
        y: n("y"),
        to_x: n("to_x"),
        to_y: n("to_y"),
        text: x.text == null ? undefined : String(x.text),
        keys,
        key: typeof x.key === "string" ? x.key : undefined,
        button: typeof x.button === "string" ? x.button : undefined,
        double: x.double === true,
        amount: n("amount"),
        direction: typeof x.direction === "string" ? x.direction : undefined,
        ms: n("ms"),
        window: typeof x.window === "string" ? x.window : undefined,
        target: typeof x.target === "string" ? x.target : undefined,
        repeat: n("repeat"),
      } as GhostAction;
    })
    .filter((x) => ACTIONS.includes(x.do))
    .slice(0, 40);
}

function say(a: GhostAction, under?: { element?: GhostElement } | null): string {
  const name = under?.element?.name;
  switch (a.do) {
    case "click":
    case "double_click":
    case "right_click":
      return `${a.do.replace("_", "-")} ${name ? q(name.slice(0, 40)) : `${a.x},${a.y}`}`;
    case "type":
      return `type ${q((a.text ?? "").slice(0, 30))}`;
    case "hotkey":
    case "key":
      return `press ${(a.keys ?? [a.key ?? a.text ?? ""]).join("+")}`;
    case "focus":
      return `switch to ${a.window}`;
    case "open":
      return `open ${a.target}`;
    default:
      return a.do;
  }
}

export function ghosthandTools(ctx: GhostContext): ConnectorTool[] {
  const b = ctx.bridge;
  let minimized = !ctx.minimizeFirst;
  const stepAside = async () => {
    if (minimized) return;
    minimized = true;
    const fg = await b.observe("foreground").catch(() => null);
    if (fg && /^Spark Studio$/.test(fg.title)) {
      await b.minimize();
      await new Promise((r) => setTimeout(r, 280));
    }
  };

  return [
    {
      source: "spark",
      capability: null,
      spec: {
        name: "ghost_observe",
        description:
          "See this computer through Windows UI Automation, without a picture: the window in front and its controls, each with the @x,y point to click (screen pixels). what=window (default), find (controls whose name matches query), windows (all open windows).",
        parameters: obj({
          what: { type: "string", enum: ["window", "find", "windows"] },
          query: str("find: part of a control's name or type"),
          max: num("At most this many controls (default 160)"),
        }),
      },
      summary: (a) => (a.what === "windows" ? "List the open windows" : a.query ? `Find “${a.query}” on screen` : "Look at the window in front"),
      run: async (a): Promise<ConnectorResult> => {
        try {
          await stepAside();
          if (a.what === "windows") {
            ctx.status("Looking at the open windows");
            const list = await b.observe("windows");
            return { content: list.length ? `Open windows (top first):\n${list.map((w, i) => `${i + 1}. ${windowLine(w)}`).join("\n")}` : "No windows are open." };
          }
          const query = typeof a.query === "string" && a.query.trim() ? a.query.trim() : undefined;
          ctx.status(query ? `Looking for “${query}”` : "Reading the screen");
          return { content: await describeForeground(b, Math.max(10, Math.min(400, Number(a.max) || 160)), query) };
        } catch (e) {
          return { content: clean(e), isError: true };
        }
      },
    },
    {
      source: "spark",
      capability: null,
      // the user may take a while to answer the HUD
      untimed: true,
      spec: {
        name: "ghost_act",
        description:
          "Use the mouse and keyboard: runs the actions in order, fast, and stops at the first that fails. Then shows the window in front. Batch every step you're sure of in one call. Coordinates are screen pixels from ghost_observe (or ghost_screenshot × factor).",
        parameters: obj(
          {
            actions: {
              type: "array",
              items: obj(
                {
                  do: { type: "string", enum: ACTIONS },
                  x: num("click/move/scroll/drag: screen x"),
                  y: num("click/move/scroll/drag: screen y"),
                  to_x: num("drag: end x"),
                  to_y: num("drag: end y"),
                  text: str("type: the text (\\n presses Enter)"),
                  keys: { type: "array", items: { type: "string" }, description: 'hotkey: keys pressed together, e.g. ["ctrl","s"], ["alt","tab"], ["enter"]' },
                  direction: { type: "string", enum: ["up", "down"], description: "scroll" },
                  amount: num("scroll: notches (default 3)"),
                  ms: num("wait: milliseconds"),
                  window: str("focus: part of the window's title, or the app's process name"),
                  target: str("open: an app (notepad, calc, msedge), a file or an address"),
                  repeat: num("hotkey: press it this many times"),
                },
                ["do"]
              ),
            },
            sensitive: { type: "string", enum: ["none", "delete", "send", "settings", "payment", "terminal"], description: "What this batch commits, if anything: deleting files, sending an email or message, changing system settings, a payment or purchase, a terminal command. Say so honestly: it asks the user first." },
            observe: { type: "boolean", description: "Show the controls of the window in front afterwards (default true)" },
          },
          ["actions"]
        ),
      },
      summary: (a) =>
        actionsOf(a)
          .slice(0, 6)
          .map((x) => say(x))
          .join(", ")
          .replace(/^./, (c) => c.toUpperCase()) || "Use the mouse and keyboard",
      run: async (a, signal): Promise<ConnectorResult> => {
        const actions = actionsOf(a);
        if (!actions.length) return { content: `Which actions? Give them as [{"do":"click","x":100,"y":200}, {"do":"type","text":"hello"}]. Possible: ${ACTIONS.join(", ")}.`, isError: true };
        try {
          await stepAside();
          // look before clicking: what's under each point decides whether this needs an OK
          const points = actions.filter((x) => /click/.test(x.do) && x.x != null && x.y != null).map((x) => ({ x: x.x!, y: x.y! }));
          const [fg, under] = await Promise.all([b.observe("foreground").catch(() => null), points.length ? b.observe("at", { points }).catch(() => []) : Promise.resolve([])]);
          for (const c of classify(actions, fg, under, typeof a.sensitive === "string" ? a.sensitive : undefined)) {
            if (signal.aborted) break;
            const steps = actions.map((x) => say(x, null)).join(", ");
            ctx.status(`Waiting for your OK: ${SENSITIVE_LABEL[c.kind].toLowerCase()}`);
            const ok = await ctx.permit(SENSITIVE_CAP[c.kind], `Ghosthand · ${SENSITIVE_LABEL[c.kind]}: ${c.why}`.slice(0, 200), `${fg ? `In ${fg.app || fg.title}. ` : ""}Steps: ${steps}`.slice(0, 600));
            if (!ok) return { content: `The user didn't allow this (${SENSITIVE_LABEL[c.kind].toLowerCase()}: ${c.why}). Nothing was done. Don't try another way to do it; ask the user or carry on without it.`, isError: true };
          }
          if (signal.aborted) return { content: "Stopped.", isError: true };
          let u = 0;
          ctx.status(
            actions
              .slice(0, 3)
              .map((x) => say(x, /click/.test(x.do) ? under[u++] : null))
              .join(", ")
              .replace(/^./, (c) => c.toUpperCase())
          );
          const r = await b.act(actions);
          if (r.aborted || r.stopped === "aborted") return { content: "The user stopped Ghosthand (Esc Esc or Stop). Don't continue: wait for the user.", isError: true };
          const after = a.observe === false ? `In front: ${await b.observe("foreground").then(windowLine).catch(() => "?")}` : await describeForeground(b, 90).catch((e) => clean(e));
          return {
            isError: !!r.stopped && !r.done.length,
            content: [r.done.length ? `Done: ${r.done.length} of ${actions.length} actions.` : "", r.stopped ? `Stopped at action ${r.done.length + 1} (${actions[r.done.length]?.do}): ${r.stopped}` : "", after].filter(Boolean).join("\n"),
          };
        } catch (e) {
          return { content: clean(e), isError: true };
        }
      },
    },
    {
      source: "spark",
      capability: null,
      spec: {
        name: "ghost_screenshot",
        description: "A picture of the screen, scaled down. Only when ghost_observe isn't enough (canvases, games, images, apps without accessibility). Says so when nothing changed since the last one.",
        parameters: obj({
          region: obj({ x: num("screen x"), y: num("screen y"), w: num("width"), h: num("height") }),
          force: { type: "boolean", description: "Send it even if nothing changed" },
        }),
      },
      summary: () => "Look at the screen",
      run: async (a): Promise<ConnectorResult> => {
        if (!ctx.vision) return { content: "This model can't look at pictures. Use ghost_observe, which lists the controls with their positions.", isError: true };
        try {
          await stepAside();
          ctx.status("Looking at the screen");
          const r = loose(a.region) as { x?: unknown; y?: unknown; w?: unknown; h?: unknown } | undefined;
          const region = r && typeof r === "object" ? { x: Number(r.x) || 0, y: Number(r.y) || 0, w: Number(r.w) || 0, h: Number(r.h) || 0 } : undefined;
          const s = await b.screenshot({ force: a.force === true, region });
          if (s.same || !s.dataUrl) return { content: `The screen hasn't changed since the last picture (${s.changed}% different). Act, or use force to see it again.` };
          return {
            content: `Screen ${s.screen.width}×${s.screen.height} px; this picture is ${s.image.width}×${s.image.height}${region ? ` (from ${region.x},${region.y})` : ""}. To click what you see: screen x = ${region ? `${region.x} + ` : ""}picture x × ${s.factor}, screen y = ${region ? `${region.y} + ` : ""}picture y × ${s.factor}.`,
            images: [{ mime: "image/jpeg", dataUrl: s.dataUrl }],
          };
        } catch (e) {
          return { content: clean(e), isError: true };
        }
      },
    },
  ];
}

export const GHOSTHAND_PROMPT = `# Ghosthand: you are working this Windows computer's mouse and keyboard
The user switched Ghosthand on: do the task in the apps on their screen, quickly.
- Look with ghost_observe first: it lists the controls of the window in front with the exact @x,y point to click. ghost_observe what=windows lists open windows. Use ghost_screenshot only when the controls aren't enough.
- Act with ghost_act, batching every step you're sure of in one call: e.g. focus a window, click a field, type, press a hotkey, wait 300 ms. Prefer keyboard shortcuts (ctrl+s, ctrl+l, alt+tab, win, enter) to clicking through menus. Start apps with {"do":"open","target":"notepad"}; bring a window forward with {"do":"focus","window":"Notepad"}.
- After a batch you see the window in front again; check that it worked before moving on.
- Set sensitive honestly when a batch deletes files, sends an email or message, changes system settings, pays or buys, or runs a terminal command. The user is asked first; if they deny, don't look for another way.
- Never type passwords, card numbers, bank details or one-time codes, and never complete a sign-in, CAPTCHA or payment form for the user: stop and ask them to do that part.
- If you're told the user stopped Ghosthand, stop at once and wait.
- Keep the chat short: say what you did and what you saw.`;
