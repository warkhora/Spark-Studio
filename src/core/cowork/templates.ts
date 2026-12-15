/* Starter templates for the Hub. */

import { buildBoard, newCanvas, newItem } from "./canvas";
import { fromMarkdown } from "./markdown";
import { buildScenes, newLayer, newMotion } from "./motion";
import { newDeck, slideFrom, THEMES } from "./slides";
import { newId, type CoworkData, type CoworkKind, type DocData, type MailData, type Sheet } from "./types";

export interface Template {
  id: string;
  kind: CoworkKind;
  name: string;
  hint: string;
  make(): { title: string; data: CoworkData };
}

// a blank page still has one paragraph to type into
const doc = (md: string, extra: Partial<DocData> = {}): DocData => {
  const blocks = fromMarkdown(md);
  return { blocks: blocks.length ? blocks : [{ id: newId(), type: "p", html: "" }], comments: [], suggestions: [], ...extra };
};

export function blankSheet(name = "Sheet 1"): Sheet {
  return { id: newId(), name, cells: {}, rows: 100, cols: 26 };
}

/** rows of typed values from A1 */
export function sheetFrom(name: string, rows: (string | number)[][], extra: Partial<Sheet> = {}): Sheet {
  const s = blankSheet(name);
  rows.forEach((row, r) =>
    row.forEach((v, c) => {
      if (v === "" || v === undefined) return;
      s.cells[`${String.fromCharCode(65 + c)}${r + 1}`] = { v: String(v) };
    })
  );
  s.rows = Math.max(100, rows.length + 20);
  return { ...s, ...extra };
}

const bold = (s: Sheet, cells: string[]): Sheet => {
  for (const a of cells) if (s.cells[a]) s.cells[a] = { ...s.cells[a], s: { ...s.cells[a].s, b: true } };
  return s;
};
const fmt = (s: Sheet, col: string, from: number, to: number, f: NonNullable<Sheet["cells"][string]["f"]>): Sheet => {
  for (let r = from; r <= to; r++) {
    const a = `${col}${r}`;
    if (s.cells[a]) s.cells[a] = { ...s.cells[a], f };
  }
  return s;
};

const theme = (id: string) => (THEMES.find((t) => t.id === id) ?? THEMES[0]).palette;

export const TEMPLATES: Template[] = [
  /* ---- Docs ---- */
  { id: "doc-blank", kind: "doc", name: "Blank document", hint: "Start from nothing", make: () => ({ title: "Untitled document", data: doc("") }) },
  {
    id: "doc-meeting",
    kind: "doc",
    name: "Meeting notes",
    hint: "Agenda, decisions, action items",
    make: () => ({
      title: "Meeting notes",
      data: doc(`# Meeting notes

> [!info] **Date:** ${new Date().toISOString().slice(0, 10)} · **Attendees:** add names

## Agenda
1. Where we are
2. Open questions
3. Next steps

## Notes
Write what was said here.

## Decisions
- Decision one

## Action items
- [ ] Owner — task — due date
- [ ] Owner — task — due date`),
    }),
  },
  {
    id: "doc-brief",
    kind: "doc",
    name: "Project brief",
    hint: "Goals, scope, timeline, risks",
    make: () => ({
      title: "Project brief",
      data: doc(`# Project brief

## Summary
One paragraph on what this project is and why it matters now.

## Goals
- Goal one, and how we'll know we reached it
- Goal two

## Scope
:::columns
**In scope**
The things this project will do.
|||
**Out of scope**
The things it won't, so nobody is surprised.
:::

## Timeline
| Phase | What happens | When |
| --- | --- | --- |
| Discovery | Interviews and research | Weeks 1–2 |
| Build | The first version | Weeks 3–6 |
| Launch | Release and feedback | Week 7 |

## Risks
> [!warning] Name the biggest risk and what you'll do about it.

> [!toggle] Background and links
> Anything a reader might want, but doesn't need.`),
    }),
  },
  {
    id: "doc-paper",
    kind: "doc",
    name: "Research paper",
    hint: "Abstract, sections, references",
    make: () => ({
      title: "Research paper",
      data: doc(
        `# Title of the paper

*Author name · Affiliation*

## Abstract
A short summary of the question, the method, the findings and why they matter.

## 1. Introduction
Set out the problem and what's already known.

## 2. Method
How the work was done, in enough detail to repeat it.

## 3. Results
What was found. Tables and charts go here.

## 4. Discussion
What the results mean, and their limits.

## 5. Conclusion
The answer to the question, in a few sentences.

<!-- pagebreak -->

## References
1. Author, *Title*, Publisher, Year.`,
        { header: "Research paper — draft", footer: "Confidential draft", pageNumbers: true }
      ),
    }),
  },
  {
    id: "doc-report",
    kind: "doc",
    name: "Weekly report",
    hint: "Wins, numbers, blockers, next week",
    make: () => ({
      title: "Weekly report",
      data: doc(`# Weekly report

> [!tip] Keep it short: what changed, what's stuck, what's next.

## Wins
-

## Numbers
| Metric | Last week | This week |
| --- | --- | --- |
| Signups | 0 | 0 |
| Revenue | 0 | 0 |

## Blockers
-

## Next week
- [ ] `),
    }),
  },
  {
    id: "doc-spec",
    kind: "doc",
    name: "Product spec",
    hint: "Problem, users, requirements",
    make: () => ({
      title: "Product spec",
      data: doc(`# Feature name

## Problem
Who has it, and what it costs them.

## Users
- Primary:
- Secondary:

## Requirements
- [ ] Must:
- [ ] Should:
- [ ] Could:

## Design
![](https://)

## Open questions
1. `),
    }),
  },

  /* ---- Slides ---- */
  { id: "slides-blank", kind: "slides", name: "Blank presentation", hint: "One title slide", make: () => ({ title: "Untitled presentation", data: newDeck() }) },
  {
    id: "slides-pitch",
    kind: "slides",
    name: "Pitch deck",
    hint: "Problem, solution, market, ask",
    make: () => {
      const p = theme("midnight");
      return {
        title: "Pitch deck",
        data: {
          theme: "midnight",
          slides: [
            slideFrom({ layout: "title", title: "Company name", subtitle: "One line on what you do", transition: "fade" }, p),
            slideFrom({ title: "The problem", bullets: ["Who has it", "How often", "What it costs them today"], icon: "target", transition: "morph" }, p),
            slideFrom({ title: "Our solution", bullets: ["What it does", "Why now", "Why us"], icon: "bulb", transition: "morph" }, p),
            slideFrom({ stat: "$4.2B", title: "Market size", caption: "Where the number comes from", transition: "zoom" }, p),
            slideFrom({ title: "Traction", chart: { type: "line", labels: ["Q1", "Q2", "Q3", "Q4"], series: [{ name: "Users", values: [120, 380, 900, 2100] }] }, bullets: ["Users grew 17× this year"], transition: "fade" }, p),
            slideFrom({ title: "Roadmap", items: ["Q1 — Beta", "Q2 — Launch", "Q3 — Teams", "Q4 — Enterprise"], transition: "slide" }, p),
            slideFrom({ layout: "section", title: "The ask", subtitle: "How much, and what it buys", transition: "fade" }, p),
          ],
        },
      };
    },
  },
  {
    id: "slides-review",
    kind: "slides",
    name: "Quarterly review",
    hint: "Results, highlights, next quarter",
    make: () => {
      const p = theme("paper");
      return {
        title: "Quarterly review",
        data: {
          theme: "paper",
          slides: [
            slideFrom({ layout: "title", title: "Q3 review", subtitle: "Team name · date" }, p),
            slideFrom({ title: "Results", chart: { type: "bar", labels: ["Jul", "Aug", "Sep"], series: [{ name: "Revenue", values: [42, 48, 57] }] }, bullets: ["Revenue up 36%", "Churn down to 2.1%"] }, p),
            slideFrom({ title: "Plan vs. actual", leftTitle: "Planned", left: ["Launch v2", "Hire 3", "Open Berlin"], rightTitle: "Done", right: ["Launched v2", "Hired 2", "Berlin in Q4"], layout: "comparison" }, p),
            slideFrom({ quote: "“The new onboarding cut our setup time in half.”", caption: "— A customer" }, p),
            slideFrom({ title: "Next quarter", bullets: ["Priority one", "Priority two", "Priority three"], icon: "flag" }, p),
          ],
        },
      };
    },
  },
  {
    id: "slides-kickoff",
    kind: "slides",
    name: "Project kickoff",
    hint: "Goals, team, timeline",
    make: () => {
      const p = theme("fjord");
      return {
        title: "Project kickoff",
        data: {
          theme: "fjord",
          slides: [
            slideFrom({ layout: "title", title: "Project kickoff", subtitle: "What we're building and how we'll work" }, p),
            slideFrom({ title: "Why this project", body: "The problem, in one or two sentences.", icon: "compass" }, p),
            slideFrom({ title: "Goals", bullets: ["Goal one", "Goal two", "Goal three"], icon: "target" }, p),
            slideFrom({ title: "Timeline", items: ["Week 1 — Discovery", "Week 3 — Design", "Week 6 — Build", "Week 9 — Launch"] }, p),
            slideFrom({ title: "How we work", leftTitle: "Rituals", left: ["Monday planning", "Friday demo"], rightTitle: "Channels", right: ["#project", "Weekly email"] }, p),
          ],
        },
      };
    },
  },

  /* ---- Sheets ---- */
  { id: "sheet-blank", kind: "sheet", name: "Blank spreadsheet", hint: "An empty grid", make: () => ({ title: "Untitled spreadsheet", data: { sheets: [blankSheet()] } }) },
  {
    id: "sheet-budget",
    kind: "sheet",
    name: "Budget tracker",
    hint: "Planned vs. actual, by category",
    make: () => {
      const s = sheetFrom("Budget", [
        ["Category", "Planned", "Actual", "Difference", "% used"],
        ["Rent", 1500, 1500, "=B2-C2", "=C2/B2"],
        ["Groceries", 450, 512, "=B3-C3", "=C3/B3"],
        ["Transport", 120, 96, "=B4-C4", "=C4/B4"],
        ["Utilities", 180, 164, "=B5-C5", "=C5/B5"],
        ["Fun", 200, 260, "=B6-C6", "=C6/B6"],
        ["Savings", 600, 600, "=B7-C7", "=C7/B7"],
        ["Total", "=SUM(B2:B7)", "=SUM(C2:C7)", "=B8-C8", "=C8/B8"],
      ]);
      bold(s, ["A1", "B1", "C1", "D1", "E1", "A8", "B8", "C8", "D8", "E8"]);
      for (const c of ["B", "C", "D"]) fmt(s, c, 2, 8, { type: "currency", dp: 0, currency: "$" });
      fmt(s, "E", 2, 8, { type: "percent", dp: 0 });
      s.freeze = { rows: 1, cols: 0 };
      s.colW = { 0: 140 };
      s.cond = [{ id: newId(), range: "D2:D7", op: "<", value: "0", style: { color: "#ef4444", b: true } }, { id: newId(), range: "E2:E7", op: "scale", style: {} }];
      s.charts = [{ id: newId(), type: "bar", range: "A1:C7", title: "Planned vs. actual", x: 620, y: 20, w: 440, h: 280 }];
      return { title: "Budget tracker", data: { sheets: [s] } };
    },
  },
  {
    id: "sheet-sales",
    kind: "sheet",
    name: "Sales dashboard",
    hint: "Monthly sales with a chart",
    make: () => {
      const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const s = sheetFrom("Sales", [
        ["Month", "North", "South", "Online", "Total"],
        ...months.map((m, i) => [m, 120 + i * 9 + (i % 3) * 14, 90 + i * 6 - (i % 4) * 8, 60 + i * i * 2, `=SUM(B${i + 2}:D${i + 2})`]),
        ["Total", "=SUM(B2:B13)", "=SUM(C2:C13)", "=SUM(D2:D13)", "=SUM(E2:E13)"],
        ["Average", "=ROUND(AVERAGE(B2:B13),1)", "=ROUND(AVERAGE(C2:C13),1)", "=ROUND(AVERAGE(D2:D13),1)", "=ROUND(AVERAGE(E2:E13),1)"],
        ["Best month", "=MAX(E2:E13)", "", "", ""],
      ]);
      // a small summary beside it, for the doughnut
      for (const [a, v] of [["G1", "Channel"], ["H1", "Total"], ["G2", "North"], ["H2", "=B14"], ["G3", "South"], ["H3", "=C14"], ["G4", "Online"], ["H4", "=D14"]]) s.cells[a] = { v };
      bold(s, ["A1", "B1", "C1", "D1", "E1", "A14", "A15", "A16", "G1", "H1"]);
      s.freeze = { rows: 1, cols: 1 };
      s.cond = [{ id: newId(), range: "E2:E13", op: "scale", style: {} }];
      s.charts = [
        { id: newId(), type: "line", range: "A1:D13", title: "Sales by channel", x: 860, y: 12, w: 480, h: 280 },
        { id: newId(), type: "doughnut", range: "G1:H4", title: "Share by channel", x: 860, y: 310, w: 320, h: 250 },
      ];
      return { title: "Sales dashboard", data: { sheets: [s] } };
    },
  },
  {
    id: "sheet-tracker",
    kind: "sheet",
    name: "Project tracker",
    hint: "Tasks, owners, status, due dates",
    make: () => {
      const s = sheetFrom("Tasks", [
        ["Task", "Owner", "Status", "Due", "Hours"],
        ["Write the brief", "Ana", "Done", "2026-01-12", 4],
        ["Interview users", "Ben", "In progress", "2026-01-20", 10],
        ["First designs", "Chen", "Not started", "2026-01-27", 16],
        ["Build prototype", "Dev team", "Not started", "2026-02-10", 40],
        ["Test with users", "Ben", "Not started", "2026-02-17", 8],
        ["", "", "", "Total", "=SUM(E2:E6)"],
        ["", "", "Done", '=COUNTIF(C2:C6,"Done")', '=TEXTJOIN(" of ",TRUE,D8,COUNTA(A2:A6))'],
      ]);
      bold(s, ["A1", "B1", "C1", "D1", "E1", "D7", "C8"]);
      s.freeze = { rows: 1, cols: 0 };
      s.colW = { 0: 170, 2: 120 };
      s.cond = [
        { id: newId(), range: "C2:C6", op: "contains", value: "Done", style: { bg: "#16a34a33", color: "#16a34a" } },
        { id: newId(), range: "C2:C6", op: "contains", value: "progress", style: { bg: "#f59e0b33", color: "#b45309" } },
      ];
      return { title: "Project tracker", data: { sheets: [s] } };
    },
  },
];

/* ---------------- Motion, SpeedMail and Canvas ---------------- */

const k = (t: number, v: number | string, ease: "linear" | "in" | "out" | "inOut" | "spring" | "bounce" = "out") => ({ t, v, ease });

export function newMailbox(extra: Partial<MailData> = {}): MailData {
  const now = Date.now();
  return {
    me: { name: "Me", email: "me@spark.mail" },
    source: "spark",
    labels: ["Work", "Personal", "Follow up"],
    contacts: [],
    drafts: [],
    threads: [
      {
        id: newId(),
        subject: "Welcome to Spark SpeedMail",
        box: "inbox",
        labels: [],
        unread: true,
        starred: true,
        messages: [
          {
            id: newId(),
            from: { name: "Spark", email: "hello@spark.mail" },
            to: [{ name: "Me", email: "me@spark.mail" }],
            at: now,
            subject: "Welcome to Spark SpeedMail",
            html: "This mailbox works right away: write drafts, keep contacts and sort threads, and it syncs with your Spark account.<br><br><b>Shortcuts:</b> J and K move through threads, E archives, R replies and C writes a new message.<br><br>To read and send your real mail, choose <b>Connect Gmail</b> at the top of the inbox. Spark can summarise threads, draft replies from your open Docs and Sheets and pull out action items, and it never sends anything: you read the draft and press Send.",
          },
        ],
      },
    ],
    ...extra,
  };
}

TEMPLATES.push(
  /* ---- Motion ---- */
  { id: "motion-blank", kind: "motion", name: "Blank animation", hint: "A 16:9 stage, 4 seconds", make: () => ({ title: "Untitled animation", data: newMotion() }) },
  {
    id: "motion-explainer",
    kind: "motion",
    name: "Explainer scene",
    hint: "Title, three points, a number",
    make: () => ({
      title: "Explainer",
      data: buildScenes([
        { title: "How Spark Motion works", text: "Shapes, text and numbers that move on a timeline", badge: "New" },
        { title: "Three steps", points: ["Add layers to the stage", "Set keyframes on the timeline", "Play it in Slides or Docs"] },
        { title: "Made in minutes", counter: { to: 12, suffix: " min", label: "from idea to animation" } },
      ]),
    }),
  },
  {
    id: "motion-title",
    kind: "motion",
    name: "Kinetic title",
    hint: "Words that type and pop in",
    make: () => {
      const m = newMotion({ duration: 3600, bg: "#111827" });
      m.layers = [
        newLayer("rect", { name: "Bar", x: 640, y: 470, w: 0, h: 10, radius: 5, fill: "#ff7a59", fill2: "#ffd166", tracks: { w: [k(900, 0), k(1700, 560, "inOut")] } }),
        newLayer("text", { name: "Headline", text: "Make it move.", x: 640, y: 340, w: 1100, h: 160, size: 120, reveal: "letters", tracks: { draw: [k(0, 0, "linear"), k(900, 1)] } }),
        newLayer("text", { name: "Subhead", text: "Kinetic type with Spark Motion", x: 640, y: 540, w: 900, h: 60, size: 36, weight: 500, font: "body", color: "#cbd5e1", opacity: 0, tracks: { opacity: [k(1500, 0), k(2100, 1)], y: [k(1500, 570), k(2100, 540)] } }),
      ];
      return { title: "Kinetic title", data: m };
    },
  },
  {
    id: "motion-chart",
    kind: "motion",
    name: "Animated chart",
    hint: "Bars that grow, a counter",
    make: () => ({ title: "Animated chart", data: buildScenes([{ title: "Revenue by quarter", bars: { labels: ["Q1", "Q2", "Q3", "Q4"], values: [42, 58, 71, 96] }, hold: 4000, style: "rise" }]) }),
  },
  {
    id: "motion-timeline",
    kind: "motion",
    name: "Timeline",
    hint: "Milestones drawn along a line",
    make: () => ({ title: "Timeline", data: buildScenes([{ title: "Our road so far", timeline: ["Idea", "First users", "Launch", "Today"], hold: 4200 }]) }),
  },
  {
    id: "motion-map",
    kind: "motion",
    name: "Map markers",
    hint: "Pins that drop in with a bounce",
    make: () => {
      const m = newMotion({ duration: 3200, bg: "#0b2a3a" });
      const land = "M120 420 C 200 300, 360 260, 470 300 S 640 220, 760 250 S 980 330, 1080 300 S 1180 420, 1140 520 S 900 600, 760 560 S 520 640, 380 600 S 140 560, 120 420 Z";
      const pins: [number, number, string][] = [
        [330, 400, "#f72585"],
        [620, 330, "#ffd166"],
        [900, 420, "#06d6a0"],
      ];
      m.layers = [
        newLayer("path", { name: "Land", d: land.replace(/(\d+) (\d+)/g, (_, x, y) => `${Number(x) - 120} ${Number(y) - 220}`), x: 630, y: 430, w: 1060, h: 420, fill: "#164e63", stroke: "#22d3ee", strokeW: 2 }),
        ...pins.map(([x, y, c], i) => newLayer("marker", { name: `Pin ${i + 1}`, x, y, fill: c, opacity: 0, tracks: { y: [k(300 + i * 350, y - 160, "bounce"), k(1100 + i * 350, y)], opacity: [k(300 + i * 350, 0), k(450 + i * 350, 1)] } })),
        newLayer("text", { name: "Title", text: "Where we work", x: 640, y: 110, w: 900, h: 80, size: 56, opacity: 0, tracks: { opacity: [k(0, 0), k(500, 1)] } }),
      ];
      return { title: "Map markers", data: m };
    },
  },

  /* ---- SpeedMail ---- */
  { id: "mail-blank", kind: "mail", name: "Spark Mail inbox", hint: "Works right away, no setup", make: () => ({ title: "Inbox", data: newMailbox() }) },
  { id: "mail-gmail", kind: "mail", name: "Gmail inbox", hint: "Your Gmail threads, labels, contacts", make: () => ({ title: "Gmail", data: newMailbox({ source: "gmail", threads: [], me: { name: "Me", email: "" } }) }) },

  /* ---- Canvas ---- */
  { id: "canvas-blank", kind: "canvas", name: "Blank board", hint: "An endless dotted board", make: () => ({ title: "Untitled board", data: newCanvas() }) },
  {
    id: "canvas-mindmap",
    kind: "canvas",
    name: "Mind map",
    hint: "A topic with branches",
    make: () => {
      const b = buildBoard("mindmap", [
        { id: "r", label: "Product launch" },
        { id: "a", label: "Audience", parent: "r" },
        { id: "a1", label: "Early adopters", parent: "a" },
        { id: "a2", label: "Teams", parent: "a" },
        { id: "b", label: "Message", parent: "r" },
        { id: "b1", label: "One clear promise", parent: "b" },
        { id: "c", label: "Channels", parent: "r" },
        { id: "c1", label: "Newsletter", parent: "c" },
        { id: "c2", label: "Social", parent: "c" },
        { id: "d", label: "Timing", parent: "r" },
      ]);
      return { title: "Mind map", data: newCanvas(b) };
    },
  },
  {
    id: "canvas-flow",
    kind: "canvas",
    name: "User flow",
    hint: "Steps and decisions",
    make: () => {
      const b = buildBoard(
        "flow",
        [
          { id: "s", label: "Start" },
          { id: "l", label: "Land on the site" },
          { id: "q", label: "Has an account?" },
          { id: "i", label: "Sign in" },
          { id: "u", label: "Sign up" },
          { id: "d", label: "Dashboard" },
        ],
        [
          { from: "s", to: "l" },
          { from: "l", to: "q" },
          { from: "q", to: "i", label: "yes" },
          { from: "q", to: "u", label: "no" },
          { from: "i", to: "d" },
          { from: "u", to: "d" },
        ]
      );
      return { title: "User flow", data: newCanvas(b) };
    },
  },
  {
    id: "canvas-architecture",
    kind: "canvas",
    name: "System architecture",
    hint: "Clients, services, data",
    make: () => {
      const b = buildBoard(
        "architecture",
        [
          { id: "web", label: "Web app", tier: "Clients" },
          { id: "mob", label: "Mobile app", tier: "Clients" },
          { id: "api", label: "API gateway", tier: "Services" },
          { id: "auth", label: "Auth service", tier: "Services" },
          { id: "jobs", label: "Job worker", tier: "Services" },
          { id: "db", label: "Postgres database", tier: "Data" },
          { id: "cache", label: "Redis cache", tier: "Data" },
        ],
        [
          { from: "web", to: "api" },
          { from: "mob", to: "api" },
          { from: "api", to: "auth" },
          { from: "api", to: "jobs", label: "queue" },
          { from: "auth", to: "db" },
          { from: "api", to: "cache" },
          { from: "jobs", to: "db" },
        ]
      );
      return { title: "System architecture", data: newCanvas(b) };
    },
  },
  {
    id: "canvas-kanban",
    kind: "canvas",
    name: "Kanban board",
    hint: "To do, doing, done",
    make: () => {
      const b = buildBoard("kanban", [
        { id: "t", label: "To do" },
        { id: "g", label: "Doing" },
        { id: "d", label: "Done" },
        { id: "t1", label: "Plan the launch", parent: "t" },
        { id: "t2", label: "Write the copy", parent: "t" },
        { id: "g1", label: "Design the landing page", parent: "g" },
        { id: "d1", label: "Pick a name", parent: "d" },
      ]);
      return { title: "Kanban board", data: newCanvas(b) };
    },
  },
  {
    id: "canvas-brainstorm",
    kind: "canvas",
    name: "Brainstorm",
    hint: "A question and sticky notes",
    make: () => {
      const ideas = ["Weekly demo day", "Shorter meetings", "A shared wins channel", "Pair on hard bugs", "Quiet mornings", "Better onboarding docs"];
      const b = buildBoard("brainstorm", [{ id: "q", label: "How might we work better together?" }, ...ideas.map((x, i) => ({ id: `i${i}`, label: x, parent: "q" }))]);
      b.items.push(newItem("text", { x: -300, y: -420, w: 600, h: 60, text: "Brainstorm", size: 40 }));
      return { title: "Brainstorm", data: newCanvas(b) };
    },
  }
);

export const templatesOf = (k: CoworkKind) => TEMPLATES.filter((t) => t.kind === k);
