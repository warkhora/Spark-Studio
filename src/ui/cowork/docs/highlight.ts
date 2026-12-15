/* A small syntax highlighter for code blocks: keywords, strings, comments, numbers. */

import { escapeHtml } from "@/core/cowork/types";

const KEYWORDS: Record<string, string> = {
  js: "const let var function return if else for while do switch case break continue new class extends import from export default async await try catch finally throw typeof instanceof in of this null undefined true false yield static get set",
  py: "def return if elif else for while in not and or import from as class try except finally raise with lambda None True False pass break continue yield global nonlocal async await is",
  sql: "select from where and or not insert into values update set delete create table drop alter join left right inner outer on group by order having limit as distinct null is like in between case when then else end",
  css: "important media keyframes from to",
  sh: "if then else fi for do done while case esac function in echo export cd ls rm mkdir sudo",
  rust: "fn let mut pub struct enum impl trait use mod match if else for while loop return self Self as where crate true false",
  go: "func package import var const type struct interface map chan go defer return if else for range switch case break continue nil true false",
  java: "public private protected class interface extends implements static final void new return if else for while try catch throw throws import package null true false this super",
};
KEYWORDS.ts = `${KEYWORDS.js} interface type enum implements private public readonly as keyof never unknown any string number boolean`;
KEYWORDS.tsx = KEYWORDS.ts;
KEYWORDS.jsx = KEYWORDS.js;
KEYWORDS.javascript = KEYWORDS.js;
KEYWORDS.typescript = KEYWORDS.ts;
KEYWORDS.python = KEYWORDS.py;
KEYWORDS.bash = KEYWORDS.sh;
KEYWORDS.c = "int char float double void return if else for while struct typedef static const unsigned long short sizeof include define";
KEYWORDS.cpp = `${KEYWORDS.c} class public private namespace using template typename new delete auto`;

export const LANGS = ["", "js", "ts", "tsx", "py", "sql", "css", "html", "json", "sh", "go", "rust", "java", "c", "cpp"];

export function highlight(code: string, lang = ""): string {
  const words = new Set((KEYWORDS[lang.toLowerCase()] ?? KEYWORDS.js).split(" "));
  const hash = ["py", "python", "sh", "bash"].includes(lang.toLowerCase());
  const re = hash
    ? /(#[^\n]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\b\d+(?:\.\d+)?\b)|([A-Za-z_]\w*)/g
    : lang === "html"
      ? /(<!--[\s\S]*?-->)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\b\d+(?:\.\d+)?\b)|(<\/?[A-Za-z][\w-]*)/g
      : /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|--[^\n]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)/g;
  let out = "";
  let last = 0;
  for (let m = re.exec(code); m; m = re.exec(code)) {
    out += escapeHtml(code.slice(last, m.index));
    last = m.index + m[0].length;
    const t = escapeHtml(m[0]);
    if (m[1]) out += `<span class="hl-c">${t}</span>`;
    else if (m[2]) out += `<span class="hl-s">${t}</span>`;
    else if (m[3]) out += `<span class="hl-n">${t}</span>`;
    else if (lang === "html" && m[4]) out += `<span class="hl-k">${t}</span>`;
    else if (m[4] && words.has(lang === "sql" ? m[4].toLowerCase() : m[4])) out += `<span class="hl-k">${t}</span>`;
    else if (m[4] && code[last] === "(") out += `<span class="hl-f">${t}</span>`;
    else out += t;
  }
  return out + escapeHtml(code.slice(last));
}
