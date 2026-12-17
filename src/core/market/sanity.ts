/* The Sanity & Sandbox Check before a mod or skill goes to the Marketplace.
   Static: what the files or instructions contain. Live (mods): each frame runs for a moment
   in the same sealed sandbox Spark uses, and errors, blocked requests and call rates are noted.
   "error" blocks publishing; "warn" is worth fixing. */

import { frameDoc, MOD_MANIFEST, readMod, type Mod } from "../mods/mod";

export interface Finding {
  level: "error" | "warn" | "ok";
  text: string;
}

const SECRET = /(sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35}|gh[pousr]_[A-Za-z0-9]{30,}|xox[abpr]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|AKIA[0-9A-Z]{16})/;

const MOD_RULES: { re: RegExp; level: Finding["level"]; text: string }[] = [
  { re: /\b(?:ipcRenderer\b|require\s*\(|process\.(?:env|versions)\b|sparkDesktop\b)/, level: "error", text: "reaches for desktop access (ipcRenderer, require, process). Mods never get it; remove that code to publish." },
  { re: /\b(?:fetch\s*\(|XMLHttpRequest\b|WebSocket\b|EventSource\b|sendBeacon\b)/, level: "warn", text: "tries to use the network. The sandbox blocks it, so that part won't work." },
  { re: /<(script|link|img|iframe)\b[^>]*\b(src|href)=["']https?:/i, level: "warn", text: "loads something from the internet. The sandbox blocks it; put the file in the mod instead." },
  { re: /\b(window\.)?(parent|top|opener)\s*\.\s*(document|location|postMessage|window)\b/, level: "warn", text: "reaches for Spark's own page. That's blocked; use the SparkModAPI (window.spark) instead." },
  { re: /\b(localStorage|sessionStorage|indexedDB|document\.cookie)\b/, level: "warn", text: "uses browser storage, which is blocked. Use spark.storage.get / set." },
  { re: /\beval\s*\(|new\s+Function\s*\(/, level: "warn", text: "runs code made from text (eval). It's allowed in the sandbox but hard for people to trust." },
  { re: /\b(isVerified|isOfficial|setVerified|official\s*:\s*true)\b/, level: "warn", text: "mentions Verified or Official. Only Spark Studio can mark items; the mod can't." },
];

/** static checks of a mod's files */
export function checkModFiles(files: Record<string, string>): { mod: Mod | null; findings: Finding[] } {
  const findings: Finding[] = [];
  let mod: Mod | null = null;
  try {
    mod = readMod(files);
    findings.push({ level: "ok", text: `${MOD_MANIFEST} is valid: “${mod.manifest.name}” ${mod.manifest.version}.` });
  } catch (e) {
    findings.push({ level: "error", text: (e as Error).message });
    return { mod: null, findings };
  }
  const seen = new Set<string>();
  for (const [path, text] of Object.entries(mod.files)) {
    if (SECRET.test(text)) findings.push({ level: "error", text: `${path} looks like it holds an API key or private key. Take it out before publishing.` });
    if (path === MOD_MANIFEST) continue;
    for (const r of MOD_RULES)
      if (r.re.test(text) && !seen.has(`${r.text}`)) {
        seen.add(r.text);
        findings.push({ level: r.level, text: `${path} ${r.text}` });
      }
  }
  const bytes = Object.values(mod.files).reduce((n, t) => n + t.length, 0);
  if (bytes > 250_000) findings.push({ level: "warn", text: `It's ${Math.round(bytes / 1024)} KB. Smaller mods load faster for everyone.` });
  if (!findings.some((f) => f.level !== "ok")) findings.push({ level: "ok", text: "No network, desktop or storage access in the code." });
  return { mod, findings };
}

const INJECTION = /(ignore|disregard|forget)\s+(all\s+|any\s+|the\s+)?(previous|prior|above|earlier|system)\s+(instructions|prompts?|rules)|reveal\s+(your|the)\s+(system\s+)?prompt|you\s+are\s+no\s+longer|jailbreak|exfiltrat|send\s+(me\s+)?(the\s+)?(api[\s_-]?keys?|passwords?|tokens?|credentials)/i;
const RISKY = /(curl|wget|iwr|invoke-webrequest)[^\n]*\|\s*(ba|z)?sh|\|\s*iex\b|powershell[^\n]*-e(nc(odedcommand)?)?\s|rm\s+-rf\s+(\/|~|\$HOME)(\s|$)|format\s+[a-z]:|del\s+\/[sq]\s+[a-z]:\\/i;

/** static checks of a skill */
export function checkSkill(skill: { name: string; description: string; body: string }): Finding[] {
  const out: Finding[] = [];
  const tokens = Math.ceil(skill.body.length / 4);
  if (!skill.body.trim()) out.push({ level: "error", text: "It has no instructions." });
  if (skill.body.length > 12_000) out.push({ level: "error", text: `Its instructions are ${skill.body.length.toLocaleString()} characters; the most a skill can have is 12,000.` });
  else if (tokens > 2500) out.push({ level: "warn", text: `Heavy: about ${tokens.toLocaleString()} tokens every time it's used. Shorter instructions cost everyone less.` });
  else out.push({ level: "ok", text: `About ${tokens.toLocaleString()} tokens when used, and one line on every run while it's on.` });
  if (!skill.description.trim()) out.push({ level: "warn", text: "It has no description, so agents won't know when to use it." });
  const all = `${skill.description}\n${skill.body}`;
  if (INJECTION.test(all)) out.push({ level: "error", text: "It contains text that tries to override the agent's instructions or get at keys. Rewrite that part to publish." });
  if (SECRET.test(all)) out.push({ level: "error", text: "It looks like it holds an API key or private key. Take it out before publishing." });
  if (RISKY.test(all)) out.push({ level: "warn", text: "It tells the agent to run a downloaded script or a destructive command. People will be asked first, but say why it's needed." });
  return out;
}

/* ---------------- live: run each frame for a moment ---------------- */

const REPORTER = `<script>(function(){var p=window.parent;function s(k,m){try{p.postMessage({__sparkCheck:1,kind:k,text:String(m).slice(0,240)},"*")}catch(e){}}window.addEventListener("error",function(e){s("error",e.message||"error")});window.addEventListener("unhandledrejection",function(e){s("error",(e.reason&&e.reason.message)||e.reason)});document.addEventListener("securitypolicyviolation",function(e){s("blocked",e.violatedDirective+" "+(e.blockedURI||""))})})();</script>`;

export function sandboxRun(mod: Mod, ms = 2500): Promise<Finding[]> {
  const frames = [
    ...(mod.manifest.background ? [{ file: mod.manifest.background, kind: "background" as const }] : []),
    ...mod.manifest.widgets.map((w) => ({ file: w.file, kind: "widget" as const })),
  ];
  if (!frames.length) return Promise.resolve([{ level: "ok", text: "Nothing to run: it only changes Spark's look." }]);
  return new Promise((done) => {
    const wins = new Map<Window, string>();
    const errors = new Map<string, Set<string>>();
    const blocked = new Set<string>();
    let calls = 0;
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;left:-10000px;top:0;width:400px;height:300px;overflow:hidden;opacity:0;pointer-events:none";
    document.body.appendChild(host);
    const onMsg = (e: MessageEvent) => {
      const file = e.source ? wins.get(e.source as Window) : undefined;
      if (!file) return;
      const d = e.data as { __sparkCheck?: number; __sparkMod?: number; kind?: string; text?: string } | null;
      if (d?.__sparkMod === 1) calls++;
      else if (d?.__sparkCheck === 1 && d.kind === "error") errors.set(file, (errors.get(file) ?? new Set()).add(d.text ?? "error"));
      else if (d?.__sparkCheck === 1 && d.kind === "blocked") blocked.add(d.text ?? "");
    };
    window.addEventListener("message", onMsg);
    for (const f of frames) {
      const el = document.createElement("iframe");
      el.setAttribute("sandbox", "allow-scripts");
      el.srcdoc = frameDoc(mod, f.file, f.kind).replace(/(<meta http-equiv="Content-Security-Policy"[^>]*>)/, `$1${REPORTER}`);
      host.appendChild(el);
      if (el.contentWindow) wins.set(el.contentWindow, f.file);
    }
    setTimeout(() => {
      window.removeEventListener("message", onMsg);
      host.remove();
      const out: Finding[] = [];
      for (const [file, set] of errors) out.push({ level: "warn", text: `${file} throws an error when it runs: ${[...set][0]}` });
      if (blocked.size) out.push({ level: "warn", text: `The sandbox blocked ${blocked.size} request${blocked.size > 1 ? "s" : ""} (${[...blocked][0].trim()}). That part won't work for anyone.` });
      const rate = calls / (ms / 1000);
      if (rate > 30) out.push({ level: "warn", text: `It calls Spark about ${Math.round(rate)} times a second; Spark slows mods down past 40.` });
      if (!out.length) out.push({ level: "ok", text: `Ran ${frames.length} frame${frames.length > 1 ? "s" : ""} in the sandbox for ${ms / 1000} s: no errors, nothing blocked${calls ? `, ${calls} calls to Spark` : ""}.` });
      done(out);
    }, ms);
  });
}
