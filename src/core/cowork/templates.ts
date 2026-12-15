/* Starter templates for the Hub. */

import { fromMarkdown } from "./markdown";
import { newDeck, slideFrom, THEMES } from "./slides";
import { newId, type BookData, type CoworkKind, type DeckData, type DocData, type Sheet } from "./types";

export interface Template {
  id: string;
  kind: CoworkKind;
  name: string;
  hint: string;
  make(): { title: string; data: DocData | DeckData | BookData };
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

export const templatesOf = (k: CoworkKind) => TEMPLATES.filter((t) => t.kind === k);
