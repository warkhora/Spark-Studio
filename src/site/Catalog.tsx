/* Everything Spark Studio can do: a searchable, filterable catalog, plus the
   annotated SKILL.md that explains the skills system. */

import { useDeferredValue, useMemo, useState, type ReactNode } from "react";
import {
  IconBot,
  IconBrain,
  IconChat,
  IconCode,
  IconCube,
  IconEye,
  IconFile,
  IconFolder,
  IconGlobe,
  IconImage,
  IconKey,
  IconLink,
  IconMap,
  IconPhone,
  IconPlay,
  IconRefresh,
  IconSearch,
  IconTerminal,
  IconUsers,
  IconWrench,
  IconX,
} from "@/ui/icons";
import { Select } from "@/ui/pickers";
import { cx, Segmented } from "@/ui/primitives";

type Kind = "tool" | "connector" | "skill";
type Mode = "chat" | "code" | "cowork" | "buddy";

interface Entry {
  kind: Kind;
  name: string;
  desc: string;
  icon: typeof IconCode;
  /** empty = every mode */
  modes?: Mode[];
  /** extra words people may search for */
  words?: string;
}

const WORK: Mode[] = ["code", "cowork", "buddy"];
const ALL_BUT_CHAT: Mode[] = ["code", "cowork", "buddy"];

const ENTRIES: Entry[] = [
  { kind: "tool", name: "Web search", desc: "Finds current information and cites the pages it used. No search key needed.", icon: IconSearch, words: "internet google news browse" },
  { kind: "tool", name: "AI browser", desc: "A real browser the agent uses itself: it opens pages, clicks, types, takes screenshots and reads the console. You can watch and take over.", icon: IconGlobe, words: "web automation navigate test headless chrome dom click form playwright" },
  { kind: "tool", name: "Page reader", desc: "Reads a web page as text, or pulls the colors, fonts and layout from a site you like.", icon: IconGlobe, words: "scraping scrape fetch url design inspect" },
  { kind: "tool", name: "Surgical diff editor", desc: "Changes only the lines that need changing and shows you the diff.", icon: IconCode, modes: WORK, words: "edit patch code file" },
  { kind: "tool", name: "Undo and checkpoints", desc: "See every file Spark changed, line by line, and put any of it back. Or go back to before any message, with /undo.", icon: IconRefresh, modes: WORK, words: "rewind rollback restore revert diff redo history changes" },
  { kind: "tool", name: "@file and @folder", desc: "Type @ and part of a name to send a file or folder along with your message.", icon: IconFile, modes: WORK, words: "mention context attach fuzzy" },
  { kind: "tool", name: "File system", desc: "Reads, writes and organizes files in the folder you connect.", icon: IconFolder, modes: WORK, words: "local disk folder documents" },
  { kind: "tool", name: "Terminal", desc: "Runs real commands on your computer, like npm, git or tests. Asks first.", icon: IconTerminal, modes: WORK, words: "shell command line powershell bash" },
  { kind: "tool", name: "App preview", desc: "Runs the web app being built next to the chat, so you see every change.", icon: IconEye, modes: ["code", "cowork", "buddy"], words: "live canvas website browser" },
  { kind: "tool", name: "Website builder", desc: "Click anything on the page to change its text, colors and spacing. The code is rewritten as you go.", icon: IconWrench, modes: ["code", "cowork", "buddy"], words: "visual editor inspector design responsive phone tablet wysiwyg" },
  { kind: "tool", name: "Automatic check", desc: "Compiles and runs what it built after every change, and fixes the errors it finds.", icon: IconRefresh, modes: ["code", "cowork", "buddy"], words: "sandbox verify test build error vite react" },
  { kind: "tool", name: "Console and screenshot check", desc: "Reads the preview's errors and looks at a screenshot to check its own work.", icon: IconImage, modes: ["code", "cowork", "buddy"], words: "debug capture vision test" },
  { kind: "tool", name: "Terminal panel", desc: "Your own command line under the chat. See what Spark runs, which files a command changed, and stop any server.", icon: IconTerminal, modes: WORK, words: "dev server vite next logs running port processes console" },
  { kind: "tool", name: "Folder watcher", desc: "Notices when another program changes a file in your connected folder, right away.", icon: IconFolder, modes: WORK, words: "sync live reload editor vscode" },
  { kind: "tool", name: "spark command", desc: "The same agent in any terminal, with or without the app. Start a conversation there and carry on in the app, or the other way round.", icon: IconTerminal, words: "cli command line repl terminal npm sync resume session" },
  { kind: "tool", name: "Question cards", desc: "When a decision is yours, the agent stops and gives you buttons to choose from (ask_user_question).", icon: IconChat, modes: ALL_BUT_CHAT, words: "ask user approval choice" },
  { kind: "tool", name: "Plans and checklists", desc: "Breaks big work into steps and ticks them off as it goes.", icon: IconMap, modes: ALL_BUT_CHAT, words: "todo tasks blueprint" },
  { kind: "tool", name: "Subagents", desc: "Splits a job between several agents that work at the same time. Switch it on under the message box.", icon: IconUsers, modes: WORK, words: "delegate parallel workers sub-agents" },
  { kind: "tool", name: "Worktrees", desc: "In the terminal, every subagent can get its own copy of the project. The results are merged when they're done.", icon: IconFolder, words: "git worktree isolation parallel branch spark cli" },
  { kind: "tool", name: "Agent Teams", desc: "A SparkBuddy made of specialists, like an architect, a builder and a reviewer who sends work back.", icon: IconUsers, modes: ["buddy"], words: "crew multi agent workflow pipeline" },
  { kind: "tool", name: "3D sandbox", desc: "Games and scenes with physics, in real time or path traced.", icon: IconCube, modes: ["code", "cowork", "buddy"], words: "three.js webgl world game physics ray tracing render video" },
  { kind: "tool", name: "Asset Studio", desc: "Model, paint and animate 3D objects, yourself or with an agent, and export them as GLB.", icon: IconCube, modes: ["code", "cowork", "buddy"], words: "blender mesh uv texture animation keyframe gltf" },
  { kind: "tool", name: "Players", desc: "Agents that play what you built: against each other, against you, or to find bugs.", icon: IconPlay, modes: ["code", "cowork", "buddy"], words: "playtest chess multi agent npc" },
  { kind: "tool", name: "Marketplace", desc: "Copy a project or skill somebody shared, or publish your own.", icon: IconGlobe, words: "community share publish remix template import" },
  { kind: "tool", name: "Tools menu", desc: "Agents start with the essentials and switch on the rest when a task needs it, so a short question stays cheap. Or choose yourself.", icon: IconWrench, words: "tokens context cost lazy discover toggle" },
  { kind: "tool", name: "Quotas and pacing", desc: "A monthly budget from $0 to $100,000, split into weekly and 12-hour quotas with a pace line on each bar. At 100% Spark pauses, and you can continue anyway.", icon: IconKey, words: "money spend limit cost dollar usage credit week budget soft cap free tier forecast" },
  { kind: "tool", name: "Local models and Cloud GPU", desc: "Ollama, LM Studio, any local OpenAI-compatible server, or a free Google Colab GPU. Counted at $0.", icon: IconCube, words: "ollama lm studio llama qwen offline free gpu colab tunnel vllm" },
  { kind: "tool", name: "Cheaper-model handoff", desc: "When little is left of your budget, the agent writes down where it was and a cheaper model carries on.", icon: IconRefresh, modes: WORK, words: "fallback budget usage switch" },
  { kind: "tool", name: "Lifetime usage", desc: "Everything you've spent since the start: which model, which mode and which SparkBuddy used the most.", icon: IconKey, words: "analytics statistics total tokens cost breakdown" },
  { kind: "tool", name: "Quick search (Ctrl K)", desc: "Jump to any conversation, file, setting or command.", icon: IconSearch, words: "command palette keyboard shortcut find" },
  { kind: "tool", name: "Message queue", desc: "Write the next message while Spark is still working. It waits its turn, or you tell it right away.", icon: IconChat, words: "steer interrupt wait" },
  { kind: "tool", name: "/btw", desc: "Ask something on the side while the work goes on.", icon: IconChat, words: "question aside slash" },
  { kind: "tool", name: "/compact", desc: "Shrinks a long conversation to its key points, so it keeps going and costs less.", icon: IconRefresh, words: "context summary tokens command slash" },
  { kind: "tool", name: "/compare", desc: "Sends one question to two models side by side.", icon: IconCode, words: "multi model comparison versus slash" },
  { kind: "tool", name: "/usage", desc: "Shows what each prompt, chat and model has cost you.", icon: IconKey, words: "cost price tokens budget slash" },

  { kind: "connector", name: "OpenRouter", desc: "Hundreds of models from one key.", icon: IconKey, words: "ai provider gpt claude gemini llama" },
  { kind: "connector", name: "Anthropic", desc: "Claude models, direct from Anthropic.", icon: IconKey, words: "ai provider claude opus sonnet haiku" },
  { kind: "connector", name: "Google AI Studio", desc: "Gemini models, with a free tier.", icon: IconKey, words: "ai provider gemini" },
  { kind: "connector", name: "Groq", desc: "Very fast open models, with a free tier.", icon: IconKey, words: "ai provider llama" },
  { kind: "connector", name: "Arena.ai", desc: "Routes each prompt to a strong model, including the Max coding router.", icon: IconKey, words: "ai provider router" },
  { kind: "connector", name: "Any OpenAI-compatible endpoint", desc: "Ollama, LM Studio, Together, vLLM or your own server.", icon: IconKey, words: "ai provider custom local model offline" },
  { kind: "connector", name: "GitHub", desc: "Reads repositories, creates branches, commits files and opens pull requests.", icon: IconCode, modes: ALL_BUT_CHAT, words: "git repo code" },
  { kind: "connector", name: "Supabase", desc: "Looks through your tables, changes rows and runs SQL.", icon: IconFile, modes: ALL_BUT_CHAT, words: "database postgres sql" },
  { kind: "connector", name: "Gmail and Google Drive", desc: "Searches mail and files, writes drafts, and asks every time before it sends.", icon: IconFile, modes: ALL_BUT_CHAT, words: "email google docs" },
  { kind: "connector", name: "Remote MCP servers", desc: "Adds the tools of any MCP server on the internet.", icon: IconLink, modes: ALL_BUT_CHAT, words: "model context protocol http" },
  { kind: "connector", name: "Local MCP servers (stdio)", desc: "Starts MCP servers on your computer, with nothing else to set up.", icon: IconLink, modes: ALL_BUT_CHAT, words: "model context protocol npx" },
  { kind: "connector", name: "Roblox Studio", desc: "Works inside your open place through Roblox Studio's own MCP server.", icon: IconWrench, modes: ALL_BUT_CHAT, words: "game luau lua bridge" },
  { kind: "connector", name: "Local Bridge", desc: "Built into the app. It's what connects agents to your terminal, files and local MCP servers.", icon: IconTerminal, modes: ALL_BUT_CHAT, words: "native desktop" },
  { kind: "connector", name: "Telegram", desc: "Give SparkBuddies tasks and approve their actions from your phone.", icon: IconPhone, modes: ["buddy"], words: "phone mobile remote chat bot" },

  { kind: "skill", name: "Project skills", desc: "Put a SKILL.md in .claude/skills/ and agents use it whenever you work in that folder.", icon: IconFolder, modes: ["code", "cowork", "buddy"], words: "claude compatible" },
  { kind: "skill", name: "Personal skills", desc: "Available in every chat. Write one in Settings or import a SKILL.md.", icon: IconBrain, words: "global" },
  { kind: "skill", name: "Slash triggers", desc: "Type / and the skill's name to run it. Trigger phrases work too.", icon: IconChat, words: "command shortcut" },
  { kind: "skill", name: "Save as skill", desc: "Turns what you just did together into a skill you can run again.", icon: IconRefresh, words: "record workflow automate" },
  { kind: "skill", name: "Skills per agent", desc: "Choose which skills each SparkBuddy may use.", icon: IconBot, modes: ["buddy"], words: "scope permissions" },
  { kind: "skill", name: "Project rules", desc: "A CLAUDE.md or SPARK.md file in the folder sets house rules for every agent.", icon: IconFile, modes: ["code", "cowork", "buddy"], words: "instructions conventions" },
];

const KIND_NAME: Record<Kind, string> = { tool: "Built-in tools", connector: "Connectors", skill: "Skills" };

export function Catalog() {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<Kind | "all">("all");
  const [mode, setMode] = useState<Mode | "all">("all");
  const query = useDeferredValue(q);

  const groups = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (e: Entry) => {
      const hay = `${e.name} ${e.desc} ${e.words ?? ""} ${KIND_NAME[e.kind]}`.toLowerCase();
      return (kind === "all" || e.kind === kind) && (mode === "all" || !e.modes || e.modes.includes(mode)) && words.every((w) => hay.includes(w));
    };
    return (Object.keys(KIND_NAME) as Kind[]).map((k) => ({ kind: k, items: ENTRIES.filter((e) => e.kind === k && hit(e)) })).filter((g) => g.items.length);
  }, [query, kind, mode]);
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const reset = () => {
    setQ("");
    setKind("all");
    setMode("all");
  };

  return (
    <section id="features" className="site-section">
      <h2 className="site-h2 max-w-[16ch]">Find out what it can do</h2>

      {/* the search bar sticks only while its results are on screen */}
      <div>
      <div className="site-glass sticky top-[76px] z-20 mt-10 flex flex-wrap items-center gap-2 p-2">
        <label className="relative min-w-[200px] flex-1">
          <span className="sr-only">Search features</span>
          <IconSearch size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-faint" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search tools, connectors and skills"
            className="h-10 w-full rounded-[12px] bg-transparent pl-10 pr-9 text-[15px] placeholder:text-faint focus-visible:bg-tint/6"
          />
          {q && (
            <button onClick={() => setQ("")} aria-label="Clear search" className="absolute right-2 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-lg text-faint hover:text-fg">
              <IconX size={14} />
            </button>
          )}
        </label>
        <Segmented<Kind | "all">
          value={kind}
          onChange={setKind}
          options={[
            { value: "all", label: "All" },
            { value: "tool", label: "Tools" },
            { value: "connector", label: "Connectors" },
            { value: "skill", label: "Skills" },
          ]}
        />
        <div className="w-[152px]">
          <Select<Mode | "all">
            ariaLabel="Mode"
            value={mode}
            onChange={setMode}
            options={[
              { value: "all", label: "Any mode" },
              { value: "chat", label: "Chat" },
              { value: "code", label: "Code" },
              { value: "cowork", label: "Cowork" },
              { value: "buddy", label: "SparkBuddy" },
            ]}
          />
        </div>
      </div>
      <p className="sr-only" role="status">
        {total} results
      </p>

      <div className="min-h-[420px]">
        {groups.map((g) => (
          <div key={g.kind} className="mt-10 grid gap-x-10 gap-y-2 lg:grid-cols-[180px_1fr]">
            <h3 className="text-[17px] font-semibold">
              {KIND_NAME[g.kind]} <span className="font-normal text-faint">{g.items.length}</span>
            </h3>
            <ul className="grid gap-x-10 sm:grid-cols-2">
              {g.items.map((e) => (
                <li key={e.name} className="flex gap-3.5 border-t border-line py-4">
                  <e.icon size={18} className="mt-0.5 flex-none text-faint" />
                  <div>
                    <div className="text-[15px] font-medium">{e.name}</div>
                    <p className="mt-0.5 text-[14px] leading-relaxed text-muted">{e.desc}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {!total && (
          <div className="mt-16 text-center">
            <p className="text-[16px]">Nothing matches “{q}”{kind !== "all" || mode !== "all" ? " with these filters" : ""}.</p>
            <button onClick={reset} className="mt-3 text-[14.5px] text-muted underline underline-offset-4 hover:text-fg">
              Show everything
            </button>
          </div>
        )}
      </div>

      </div>
      <SkillExplainer />
    </section>
  );
}

/* ---------------- how a skill works ---------------- */

type Part = "place" | "name" | "when" | "steps";

const PARTS: { id: Part; title: string; text: ReactNode }[] = [
  { id: "place", title: "Where it lives", text: "One folder per skill. Put it in .claude/skills/ inside a project, and it travels with that project. Skills written for Claude work as they are." },
  { id: "name", title: "How you run it", text: "The name becomes a command. Type /release-notes in any chat." },
  { id: "when", title: "When agents use it", text: "Agents see only this line until it's relevant, so a hundred skills cost almost nothing. Trigger phrases load it automatically." },
  { id: "steps", title: "What it does", text: "Plain instructions, in your words. You can also switch a skill off for a single SparkBuddy." },
];

function SkillExplainer() {
  const [part, setPart] = useState<Part>("name");
  const lit = (p: Part) => cx("block w-full rounded-md px-3 text-left transition-colors duration-200", part === p ? "bg-tint/10 text-fg" : "text-muted hover:bg-tint/5");
  const btn = (p: Part) => ({ onClick: () => setPart(p), onMouseEnter: () => setPart(p), "aria-pressed": part === p });
  return (
    <div id="skills" className="mt-28 grid scroll-mt-28 items-start gap-10 lg:grid-cols-[1fr_1.15fr]">
      <div>
        <h3 className="site-h3 max-w-[18ch]">A skill is a text file that teaches agents your way of working</h3>
        <div className="mt-6 space-y-1">
          {PARTS.map((p) => (
            <button key={p.id} {...btn(p.id)} className={cx("block w-full rounded-[14px] px-4 py-3 text-left transition-colors", part === p.id ? "bg-tint/8" : "hover:bg-tint/4")}>
              <span className="block text-[15.5px] font-medium">{p.title}</span>
              <span className={cx("grid transition-[grid-template-rows,opacity] duration-300", part === p.id ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}>
                <span className="overflow-hidden text-[14.5px] leading-relaxed text-muted">
                  <span className="block pt-1">{p.text}</span>
                </span>
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className="site-glass overflow-hidden font-mono text-[13px] leading-[1.75]">
        <button {...btn("place")} className={cx(lit("place"), "!rounded-none border-b border-line !px-5 py-3")}>
          my-project / .claude / skills / release-notes / <span className="text-fg">SKILL.md</span>
        </button>
        <div className="px-2 py-3">
          <div className="px-3 text-faint">---</div>
          <button {...btn("name")} className={lit("name")}>
            name: release-notes
          </button>
          <button {...btn("when")} className={lit("when")}>
            description: Use when writing release notes or a changelog.
            <br />
            triggers:
            <br />
            &nbsp;&nbsp;- what changed this week
          </button>
          <div className="px-3 text-faint">---</div>
          <button {...btn("steps")} className={cx(lit("steps"), "mt-2")}>
            1. Read the git log since the last tag.
            <br />
            2. Group changes into New, Better and Fixed.
            <br />
            3. Write for customers. No ticket numbers.
            <br />
            4. Save it to CHANGELOG.md and show me the diff.
          </button>
        </div>
      </div>
    </div>
  );
}
