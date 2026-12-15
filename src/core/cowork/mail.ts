/* Spark SpeedMail: addresses, raw messages (from IMAP) read into threads, and mail as words for
   the AI. */

import { newId, type MailAddress, type MailData, type MailDraftData, type MailMessage, type MailThread } from "./types";

/* ---------------- addresses ---------------- */

/** "Ana Silva <ana@x.com>, bob@y.org" → addresses */
export function parseAddresses(s: string | undefined): MailAddress[] {
  if (!s) return [];
  const out: MailAddress[] = [];
  // split on commas that aren't inside quotes or angle brackets
  let cur = "";
  let q = false;
  let a = 0;
  for (const ch of s) {
    if (ch === '"') q = !q;
    if (!q && ch === "<") a++;
    if (!q && ch === ">") a = Math.max(0, a - 1);
    if (ch === "," && !q && !a) {
      out.push(...one(cur));
      cur = "";
    } else cur += ch;
  }
  out.push(...one(cur));
  return out;
  function one(x: string): MailAddress[] {
    const t = x.trim();
    if (!t) return [];
    const m = /^(.*?)\s*<([^>]+)>$/.exec(t);
    if (m) {
      const name = decodeWords(m[1].replace(/^"|"$/g, "").trim());
      return [{ email: m[2].trim(), ...(name ? { name } : {}) }];
    }
    return /@/.test(t) ? [{ email: t.replace(/^mailto:/i, "") }] : [];
  }
}

export const formatAddress = (a: MailAddress) => (a.name ? `${/[",<>@]/.test(a.name) ? `"${a.name.replace(/"/g, "")}"` : a.name} <${a.email}>` : a.email);
export const formatAddresses = (list: MailAddress[] | undefined) => (list ?? []).map(formatAddress).join(", ");
export const shortName = (a: MailAddress | undefined) => (a ? a.name?.split(/\s+/)[0] || a.email.split("@")[0] : "");
export const validEmail = (s: string) => /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/.test(s.trim());

/* ---------------- encoded words, transfer encodings, charsets ---------------- */

function bytesOf(latin1: string): Uint8Array {
  const b = new Uint8Array(latin1.length);
  for (let i = 0; i < latin1.length; i++) b[i] = latin1.charCodeAt(i) & 255;
  return b;
}

function decodeCharset(bytes: Uint8Array, charset = "utf-8"): string {
  try {
    return new TextDecoder(charset.toLowerCase().replace(/^(us-ascii|ascii)$/, "utf-8"), { fatal: false }).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

const qp = (s: string, header = false) => {
  const t = header ? s.replace(/_/g, " ") : s.replace(/=\r?\n/g, "");
  return t.replace(/=([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
};
const b64 = (s: string) => {
  try {
    return atob(s.replace(/[^A-Za-z0-9+/=]/g, ""));
  } catch {
    return "";
  }
};

/** =?utf-8?B?...?= words in headers */
export function decodeWords(s: string): string {
  return s
    .replace(/\?=\s+=\?/g, "?==?")
    .replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (_, cs: string, enc: string, text: string) => decodeCharset(bytesOf(enc.toLowerCase() === "b" ? b64(text) : qp(text, true)), cs));
}

/* ---------------- raw messages ---------------- */

interface Part {
  headers: Map<string, string>;
  body: string;
}

function splitHead(raw: string): Part {
  const i = raw.search(/\r?\n\r?\n/);
  const head = i < 0 ? raw : raw.slice(0, i);
  const body = i < 0 ? "" : raw.slice(i).replace(/^\r?\n\r?\n/, "");
  const headers = new Map<string, string>();
  for (const line of head.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const c = line.indexOf(":");
    if (c > 0) {
      const k = line.slice(0, c).trim().toLowerCase();
      if (!headers.has(k)) headers.set(k, line.slice(c + 1).trim());
    }
  }
  return { headers, body };
}

const param = (h: string | undefined, name: string) => new RegExp(`${name}\\*?=(?:"([^"]*)"|([^;\\s]+))`, "i").exec(h ?? "")?.slice(1).find(Boolean);

export interface ParsedMail {
  from: MailAddress[];
  to: MailAddress[];
  cc: MailAddress[];
  subject: string;
  date: number;
  messageId: string;
  inReplyTo: string;
  references: string;
  html: string;
  text: string;
  attachments: { name: string; type: string; size: number }[];
}

/** an RFC 822 message (as bytes in a latin1 string) */
export function parseMail(raw: string): ParsedMail {
  const top = splitHead(raw);
  const out: ParsedMail = {
    from: parseAddresses(decodeWords(top.headers.get("from") ?? "")),
    to: parseAddresses(decodeWords(top.headers.get("to") ?? "")),
    cc: parseAddresses(decodeWords(top.headers.get("cc") ?? "")),
    subject: decodeWords(top.headers.get("subject") ?? ""),
    date: Date.parse(top.headers.get("date") ?? "") || Date.now(),
    messageId: top.headers.get("message-id") ?? "",
    inReplyTo: top.headers.get("in-reply-to") ?? "",
    references: top.headers.get("references") ?? "",
    html: "",
    text: "",
    attachments: [],
  };
  const walk = (p: Part, depth: number) => {
    const type = (p.headers.get("content-type") ?? "text/plain").toLowerCase();
    const disp = p.headers.get("content-disposition") ?? "";
    const enc = (p.headers.get("content-transfer-encoding") ?? "").toLowerCase();
    if (type.startsWith("multipart/") && depth < 8) {
      const boundary = param(p.headers.get("content-type"), "boundary");
      if (!boundary) return;
      const pieces = p.body.split(new RegExp(`\\r?\\n?--${boundary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:--)?\\s*\\r?\\n`));
      for (const piece of pieces.slice(1)) if (piece.trim() && !piece.startsWith("--")) walk(splitHead(piece), depth + 1);
      return;
    }
    const name = decodeWords(param(disp, "filename") ?? param(p.headers.get("content-type"), "name") ?? "");
    const data = enc === "base64" ? b64(p.body) : enc === "quoted-printable" ? qp(p.body) : p.body;
    if (/attachment/i.test(disp) || (name && !type.startsWith("text/"))) {
      out.attachments.push({ name: name || "attachment", type: type.split(";")[0], size: data.length });
      return;
    }
    const cs = param(p.headers.get("content-type"), "charset") ?? "utf-8";
    if (type.startsWith("text/html") && !out.html) out.html = decodeCharset(bytesOf(data), cs);
    else if (type.startsWith("text/plain") && !out.text) out.text = decodeCharset(bytesOf(data), cs);
  };
  walk(top, 0);
  return out;
}

/* ---------------- text and HTML ---------------- */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function textToHtml(t: string): string {
  return esc(t)
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')
    .replace(/\r?\n/g, "<br>");
}

export function htmlToText(h: string): string {
  return h
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d|blockquote)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** quoted history at the end of a reply, cut for reading and for the AI */
export function withoutQuote(text: string): string {
  const cut = text.search(/\n(On .{6,120} wrote:|-{2,} ?Original Message ?-{2,}|From: .+\nSent: )/i);
  return (cut > 0 ? text.slice(0, cut) : text).replace(/(\n>.*)+\s*$/g, "").trim();
}

/* ---------------- threads from IMAP ---------------- */

const baseSubject = (s: string) => s.replace(/^\s*((re|fwd?|aw|sv|vs)\s*(\[\d+\])?:\s*)+/i, "").trim().toLowerCase();

export function threadsFromRaw(list: { uid: string; flags: string[]; raw: string }[], box: MailThread["box"]): MailThread[] {
  const byKey = new Map<string, MailThread>();
  const byMsgId = new Map<string, MailThread>();
  for (const r of list) {
    const p = parseMail(r.raw);
    const msg: MailMessage = {
      id: `imap-${r.uid || newId()}`,
      from: p.from[0] ?? { email: "unknown" },
      to: p.to,
      cc: p.cc.length ? p.cc : undefined,
      at: p.date,
      subject: p.subject,
      html: p.html || textToHtml(p.text),
      attachments: p.attachments.length ? p.attachments : undefined,
      messageId: p.messageId,
    };
    const parent = [p.inReplyTo, ...p.references.split(/\s+/)].map((x) => byMsgId.get(x.trim())).find(Boolean);
    const key = baseSubject(p.subject) || msg.id;
    let t = parent ?? byKey.get(key);
    if (!t) {
      t = { id: `imap-t-${r.uid || newId()}`, subject: p.subject || "(no subject)", box, labels: [], messages: [], remote: r.uid };
      byKey.set(key, t);
    }
    t.messages.push(msg);
    if (!r.flags.some((f) => /\\seen/i.test(f))) t.unread = true;
    if (r.flags.some((f) => /\\flagged/i.test(f))) t.starred = true;
    if (p.messageId) byMsgId.set(p.messageId, t);
  }
  const out = [...byKey.values()];
  for (const t of out) t.messages.sort((a, b) => a.at - b.at);
  return out.sort((a, b) => lastAt(b) - lastAt(a));
}

export const lastAt = (t: MailThread) => t.messages[t.messages.length - 1]?.at ?? 0;

/* ---------------- contacts ---------------- */

/** everyone the mailbox has heard from or written to, most frequent first */
export function contactsFromThreads(threads: MailThread[], me: string): { name?: string; email: string; count: number }[] {
  const seen = new Map<string, { name?: string; email: string; count: number }>();
  const add = (a: MailAddress) => {
    const e = a.email.toLowerCase();
    if (!validEmail(e) || e === me.toLowerCase() || /no-?reply|mailer-daemon|notifications?@/i.test(e)) return;
    const c = seen.get(e) ?? { email: a.email, count: 0 };
    c.count++;
    if (a.name && !c.name) c.name = a.name;
    seen.set(e, c);
  };
  for (const t of threads) for (const m of t.messages) [m.from, ...m.to, ...(m.cc ?? [])].forEach(add);
  return [...seen.values()].sort((a, b) => b.count - a.count);
}

/* ---------------- words for the AI ---------------- */

export function describeThread(t: MailThread, full = true): string {
  const head = `Thread ${t.id} · “${t.subject}” · ${t.box}${t.starred ? " · starred" : ""}${t.unread ? " · unread" : ""}${t.labels.length ? ` · labels ${t.labels.join(", ")}` : ""} · ${t.messages.length} message(s)`;
  if (!full) {
    const last = t.messages[t.messages.length - 1];
    return `${head} · last from ${last ? formatAddress(last.from) : "?"} ${last ? new Date(last.at).toLocaleString() : ""}`;
  }
  const msgs = t.messages.map((m, i) => {
    const body = withoutQuote(htmlToText(m.html)).slice(0, i === t.messages.length - 1 ? 12_000 : 4_000);
    return `--- message ${m.id} · ${new Date(m.at).toLocaleString()}\nFrom: ${formatAddress(m.from)}\nTo: ${formatAddresses(m.to)}${m.cc?.length ? `\nCc: ${formatAddresses(m.cc)}` : ""}${m.attachments?.length ? `\nAttachments: ${m.attachments.map((a) => a.name).join(", ")}` : ""}\n\n${body}`;
  });
  return `${head}\n${msgs.join("\n\n")}`;
}

export function describeDraft(d: MailDraftData): string {
  return `Draft ${d.id}${d.by === "spark" ? " (written by Spark)" : ""}${d.thread ? ` · reply in thread ${d.thread}` : ""}\nTo: ${formatAddresses(d.to)}${d.cc?.length ? `\nCc: ${formatAddresses(d.cc)}` : ""}\nSubject: ${d.subject}${d.attachments?.length ? `\nAttachments: ${d.attachments.map((a) => a.name).join(", ")}` : ""}\n\n${htmlToText(d.html)}`;
}

export function describeMailbox(d: MailData, threads: MailThread[]): string {
  const count = (b: MailThread["box"]) => threads.filter((t) => t.box === b).length;
  return `Mailbox of ${formatAddress(d.me)} (${d.source === "spark" ? "Spark Mail" : d.source === "gmail" ? "Gmail" : "IMAP"}): inbox ${count("inbox")} (${threads.filter((t) => t.box === "inbox" && t.unread).length} unread), sent ${count("sent")}, archive ${count("archive")}, ${d.drafts.length} draft(s), ${d.contacts.length} contact(s). Labels: ${d.labels.join(", ") || "none"}.`;
}
