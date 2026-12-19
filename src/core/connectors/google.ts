/* Gmail + Google Drive REST client (browser → googleapis.com directly; Google's
   APIs send CORS headers for bearer tokens, so the OAuth access token never passes
   through Spark's servers).

   Tokens come from either:
   • Google Identity Services (an OAuth Client ID of type "Web application" with this
     site's origin as an authorized JavaScript origin) — Sign in with Google, or
   • a pasted short-lived access token (e.g. from the OAuth Playground). */

import { desktop, xfetch } from "../platform";
import { composioFetch } from "./composio";
import type { GoogleConfig } from "./types";

export class GoogleError extends Error {}

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const DRIVE = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";

export const GOOGLE_SCOPES = {
  gmail: ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.compose", "https://www.googleapis.com/auth/gmail.send"],
  drive: ["https://www.googleapis.com/auth/drive.readonly", "https://www.googleapis.com/auth/drive.file"],
  /** Spark SpeedMail also archives, stars and marks read, which needs modify */
  mailbox: ["https://www.googleapis.com/auth/gmail.modify", "https://www.googleapis.com/auth/gmail.compose", "https://www.googleapis.com/auth/gmail.send"],
};

/** the Composio connection a Google API address needs: Gmail and Drive are separate there */
const composioFor = (cfg: GoogleConfig, url: string) => (cfg.via !== "composio" ? undefined : url.startsWith("https://gmail.") ? cfg.composioIds?.gmail : cfg.composioIds?.drive);

export function tokenUsable(cfg: GoogleConfig): boolean {
  if (cfg.via === "composio") return !!cfg.composioIds?.gmail;
  return !!cfg.accessToken.trim() && (!cfg.expiresAt || cfg.expiresAt > Date.now() + 30_000);
}

async function g<T>(cfg: GoogleConfig, url: string, init: RequestInit = {}, signal?: AbortSignal, raw = false): Promise<T> {
  const account = composioFor(cfg, url);
  let res: Response;
  if (cfg.via === "composio") {
    if (!account) throw new GoogleError(`${url.startsWith("https://gmail.") ? "Gmail" : "Google Drive"} isn't connected — press Connect in Settings → Connectors.`);
    res = await composioFetch(account, url, { ...init, signal });
  } else {
    if (!cfg.accessToken.trim()) throw new GoogleError("Google isn't connected — sign in or paste an access token in Settings → Connectors.");
    if (cfg.expiresAt && cfg.expiresAt < Date.now()) throw new GoogleError("The Google access token has expired — sign in again in Settings → Connectors.");
    res = await xfetch(url, { ...init, signal, headers: { authorization: `Bearer ${cfg.accessToken.trim()}`, ...(init.headers ?? {}) } });
  }
  const text = await res.text();
  if (!res.ok) {
    let msg = text.slice(0, 300);
    try {
      msg = JSON.parse(text).error?.message ?? msg;
    } catch {
      /* raw */
    }
    const hint = res.status === 401 ? " (token invalid or expired — sign in again)" : res.status === 403 ? " (the token lacks this scope, or the API isn't enabled for the OAuth project)" : "";
    throw new GoogleError(`Google ${res.status}: ${msg}${hint}`);
  }
  if (raw) return text as T;
  return (text ? JSON.parse(text) : {}) as T;
}

/* ---------------- helpers ---------------- */

const b64urlDecode = (s: string) => {
  try {
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return "";
  }
};
const b64urlEncode = (s: string) => {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
/** RFC 2047 encoded-word for non-ASCII headers */
const hdr = (v: string) => (/^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode(v)))}?=`);
const clean = (v: string) => v.replace(/[\r\n]+/g, " ").trim();

interface GPart {
  mimeType?: string;
  filename?: string;
  body?: { data?: string; size?: number };
  parts?: GPart[];
  headers?: { name: string; value: string }[];
}
interface GMessage {
  id: string;
  threadId: string;
  snippet?: string;
  labelIds?: string[];
  payload?: GPart;
}

const header = (m: GMessage, name: string) => m.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";

function bodyText(p: GPart | undefined): { text: string; attachments: string[] } {
  const attachments: string[] = [];
  let plain = "";
  let html = "";
  const walk = (x: GPart | undefined) => {
    if (!x) return;
    if (x.filename) attachments.push(`${x.filename} (${x.mimeType ?? "?"}, ${x.body?.size ?? 0} B)`);
    else if (x.mimeType === "text/plain" && x.body?.data) plain += b64urlDecode(x.body.data);
    else if (x.mimeType === "text/html" && x.body?.data) html += b64urlDecode(x.body.data);
    x.parts?.forEach(walk);
  };
  walk(p);
  const text =
    plain ||
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/\n{3,}/g, "\n\n");
  return { text: text.trim(), attachments };
}

/* ---------------- Gmail ---------------- */

export async function gmailSearch(cfg: GoogleConfig, query: string, max: number, signal?: AbortSignal): Promise<string> {
  const n = Math.max(1, Math.min(25, max || 10));
  const list = await g<{ messages?: { id: string }[]; resultSizeEstimate?: number }>(cfg, `${GMAIL}/messages?maxResults=${n}&q=${encodeURIComponent(query)}`, {}, signal);
  const ids = (list.messages ?? []).map((m) => m.id);
  if (!ids.length) return `No messages match “${query}”.`;
  const metas = await Promise.all(
    ids.map((id) => g<GMessage>(cfg, `${GMAIL}/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`, {}, signal).catch(() => null))
  );
  const rows = metas
    .filter((m): m is GMessage => !!m)
    .map((m) => `- id ${m.id}${m.labelIds?.includes("UNREAD") ? " · UNREAD" : ""}\n  From: ${header(m, "From")}\n  Subject: ${header(m, "Subject") || "(no subject)"}\n  Date: ${header(m, "Date")}\n  ${(m.snippet ?? "").slice(0, 200)}`);
  return `${rows.length} message(s) for “${query}”:\n${rows.join("\n")}`;
}

export async function gmailRead(cfg: GoogleConfig, id: string, signal?: AbortSignal): Promise<string> {
  if (!id) throw new GoogleError("Give the message id (from gmail_search_messages).");
  const m = await g<GMessage>(cfg, `${GMAIL}/messages/${encodeURIComponent(id)}?format=full`, {}, signal);
  const { text, attachments } = bodyText(m.payload);
  const out = [
    `From: ${header(m, "From")}`,
    `To: ${header(m, "To")}`,
    header(m, "Cc") && `Cc: ${header(m, "Cc")}`,
    `Subject: ${header(m, "Subject")}`,
    `Date: ${header(m, "Date")}`,
    `Message-ID: ${header(m, "Message-ID")} · thread ${m.threadId}`,
    attachments.length ? `Attachments: ${attachments.join("; ")}` : "",
    "",
    text.slice(0, 20_000) || "(no text body)",
  ];
  return out.filter((l): l is string => typeof l === "string").join("\n");
}

export interface MailDraft {
  to: string;
  subject: string;
  body: string;
  cc?: string;
  /** message id to reply to (keeps the thread) */
  replyTo?: string;
}

async function rawMessage(cfg: GoogleConfig, d: MailDraft, signal?: AbortSignal): Promise<{ raw: string; threadId?: string }> {
  if (!clean(d.to)) throw new GoogleError("A recipient (to) is required.");
  const lines = [`To: ${clean(d.to)}`];
  if (d.cc && clean(d.cc)) lines.push(`Cc: ${clean(d.cc)}`);
  let subject = clean(d.subject);
  let threadId: string | undefined;
  if (d.replyTo) {
    const orig = await g<GMessage>(cfg, `${GMAIL}/messages/${encodeURIComponent(d.replyTo)}?format=metadata&metadataHeaders=Message-ID&metadataHeaders=Subject&metadataHeaders=References`, {}, signal);
    const mid = header(orig, "Message-ID");
    threadId = orig.threadId;
    if (mid) lines.push(`In-Reply-To: ${mid}`, `References: ${[header(orig, "References"), mid].filter(Boolean).join(" ")}`);
    if (!subject) subject = header(orig, "Subject");
    if (subject && !/^re:/i.test(subject)) subject = `Re: ${subject}`;
  }
  lines.push(`Subject: ${hdr(subject)}`, "MIME-Version: 1.0", 'Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: 8bit", "", d.body);
  return { raw: b64urlEncode(lines.join("\r\n")), threadId };
}

export async function gmailDraft(cfg: GoogleConfig, d: MailDraft, signal?: AbortSignal): Promise<string> {
  const { raw, threadId } = await rawMessage(cfg, d, signal);
  const r = await g<{ id: string; message?: { id: string } }>(
    cfg,
    `${GMAIL}/drafts`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: { raw, ...(threadId ? { threadId } : {}) } }) },
    signal
  );
  return `Draft saved (draft ${r.id}) to ${clean(d.to)} — “${d.subject}”. It is NOT sent; the user can review it in Gmail → Drafts.`;
}

export async function gmailSend(cfg: GoogleConfig, d: MailDraft, signal?: AbortSignal): Promise<string> {
  const { raw, threadId } = await rawMessage(cfg, d, signal);
  const r = await g<{ id: string }>(
    cfg,
    `${GMAIL}/messages/send`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ raw, ...(threadId ? { threadId } : {}) }) },
    signal
  );
  return `Sent to ${clean(d.to)} — “${d.subject}” (message ${r.id}).`;
}

/* ---------------- Gmail for Spark SpeedMail: whole threads, labels, archive ---------------- */

export interface GmailMessage {
  id: string;
  threadId: string;
  labelIds: string[];
  from: string;
  to: string;
  cc: string;
  subject: string;
  date: number;
  messageId: string;
  html: string;
  text: string;
  attachments: { name: string; type: string; size: number }[];
  snippet: string;
}

function bodyParts(p: GPart | undefined): { html: string; text: string; attachments: GmailMessage["attachments"] } {
  const attachments: GmailMessage["attachments"] = [];
  let text = "";
  let html = "";
  const walk = (x: GPart | undefined) => {
    if (!x) return;
    if (x.filename) attachments.push({ name: x.filename, type: x.mimeType ?? "", size: x.body?.size ?? 0 });
    else if (x.mimeType === "text/plain" && x.body?.data) text += b64urlDecode(x.body.data);
    else if (x.mimeType === "text/html" && x.body?.data) html += b64urlDecode(x.body.data);
    x.parts?.forEach(walk);
  };
  walk(p);
  return { html, text, attachments };
}

function toMessage(m: GMessage): GmailMessage {
  const b = bodyParts(m.payload);
  const d = Date.parse(header(m, "Date"));
  return {
    id: m.id,
    threadId: m.threadId,
    labelIds: m.labelIds ?? [],
    from: header(m, "From"),
    to: header(m, "To"),
    cc: header(m, "Cc"),
    subject: header(m, "Subject"),
    date: Number.isFinite(d) ? d : Date.now(),
    messageId: header(m, "Message-ID"),
    html: b.html,
    text: b.text,
    attachments: b.attachments,
    snippet: m.snippet ?? "",
  };
}

/** thread ids in a label (INBOX, SENT, DRAFT, STARRED…) or for a search */
export async function gmailThreadIds(cfg: GoogleConfig, opts: { label?: string; q?: string; max?: number; pageToken?: string }, signal?: AbortSignal): Promise<{ ids: string[]; next?: string }> {
  const p = new URLSearchParams({ maxResults: String(Math.max(1, Math.min(100, opts.max ?? 30))) });
  if (opts.label) p.set("labelIds", opts.label);
  if (opts.q) p.set("q", opts.q);
  if (opts.pageToken) p.set("pageToken", opts.pageToken);
  const r = await g<{ threads?: { id: string }[]; nextPageToken?: string }>(cfg, `${GMAIL}/threads?${p}`, {}, signal);
  return { ids: (r.threads ?? []).map((t) => t.id), next: r.nextPageToken };
}

export async function gmailThread(cfg: GoogleConfig, id: string, signal?: AbortSignal): Promise<GmailMessage[]> {
  const r = await g<{ messages?: GMessage[] }>(cfg, `${GMAIL}/threads/${encodeURIComponent(id)}?format=full`, {}, signal);
  return (r.messages ?? []).map(toMessage);
}

export async function gmailLabels(cfg: GoogleConfig, signal?: AbortSignal): Promise<{ id: string; name: string; type: string }[]> {
  const r = await g<{ labels?: { id: string; name: string; type: string }[] }>(cfg, `${GMAIL}/labels`, {}, signal);
  return r.labels ?? [];
}

export async function gmailModifyThread(cfg: GoogleConfig, id: string, add: string[], remove: string[], signal?: AbortSignal): Promise<void> {
  await g(cfg, `${GMAIL}/threads/${encodeURIComponent(id)}/modify`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ addLabelIds: add, removeLabelIds: remove }) }, signal);
}

export interface RichMail {
  to: string;
  cc?: string;
  subject: string;
  html: string;
  text: string;
  /** keeps the conversation together */
  threadId?: string;
  inReplyTo?: string;
  attachments?: { name: string; type: string; data: Uint8Array }[];
}

const b64 = (bytes: Uint8Array) => {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/.{76}/g, "$&\r\n");
};

/** a multipart message: text and HTML, with files */
function mime(d: RichMail): string {
  const alt = `alt_${Math.random().toString(36).slice(2)}`;
  const mix = `mix_${Math.random().toString(36).slice(2)}`;
  const head = [`To: ${clean(d.to)}`, ...(d.cc && clean(d.cc) ? [`Cc: ${clean(d.cc)}`] : []), `Subject: ${hdr(clean(d.subject))}`, "MIME-Version: 1.0"];
  if (d.inReplyTo) head.push(`In-Reply-To: ${clean(d.inReplyTo)}`, `References: ${clean(d.inReplyTo)}`);
  const utf8 = (s: string) => b64(new TextEncoder().encode(s));
  const body = [`--${alt}`, 'Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: base64", "", utf8(d.text), `--${alt}`, 'Content-Type: text/html; charset="UTF-8"', "Content-Transfer-Encoding: base64", "", utf8(d.html), `--${alt}--`].join("\r\n");
  if (!d.attachments?.length) return [...head, `Content-Type: multipart/alternative; boundary="${alt}"`, "", body].join("\r\n");
  const parts = d.attachments.map((a) => [`--${mix}`, `Content-Type: ${a.type || "application/octet-stream"}; name="${hdr(a.name)}"`, `Content-Disposition: attachment; filename="${hdr(a.name)}"`, "Content-Transfer-Encoding: base64", "", b64(a.data)].join("\r\n"));
  return [...head, `Content-Type: multipart/mixed; boundary="${mix}"`, "", `--${mix}`, `Content-Type: multipart/alternative; boundary="${alt}"`, "", body, ...parts, `--${mix}--`].join("\r\n");
}

/** sends what the user wrote; called only from their own Send click */
export async function gmailSendRich(cfg: GoogleConfig, d: RichMail, signal?: AbortSignal): Promise<{ id: string; threadId: string }> {
  if (!clean(d.to)) throw new GoogleError("Add a recipient first.");
  const raw = b64urlEncode(mime(d));
  return g<{ id: string; threadId: string }>(cfg, `${GMAIL}/messages/send`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ raw, ...(d.threadId ? { threadId: d.threadId } : {}) }) }, signal);
}

/* ---------------- Drive ---------------- */

interface DFile {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  size?: string;
  webViewLink?: string;
  owners?: { displayName?: string }[];
}

export async function driveSearch(cfg: GoogleConfig, query: string, max: number, signal?: AbortSignal): Promise<string> {
  const n = Math.max(1, Math.min(30, max || 15));
  const esc = query.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  // plain words → name/full-text search; anything with an operator is passed through as Drive query syntax
  const q = /\b(contains|=|mimeType|modifiedTime|in parents|trashed)\b/.test(query) ? query : `(name contains '${esc}' or fullText contains '${esc}') and trashed = false`;
  const r = await g<{ files?: DFile[] }>(
    cfg,
    `${DRIVE}/files?pageSize=${n}&orderBy=modifiedTime desc&fields=files(id,name,mimeType,modifiedTime,size,webViewLink,owners(displayName))&q=${encodeURIComponent(q)}`,
    {},
    signal
  );
  const files = r.files ?? [];
  if (!files.length) return `No Drive files match “${query}”.`;
  return `${files.length} file(s):\n${files
    .map((f) => `- ${f.name}\n  id ${f.id} · ${f.mimeType.replace("application/vnd.google-apps.", "google-")}${f.size ? ` · ${f.size} B` : ""} · modified ${f.modifiedTime ?? "?"}${f.webViewLink ? `\n  ${f.webViewLink}` : ""}`)
    .join("\n")}`;
}

const EXPORTS: Record<string, string> = {
  "application/vnd.google-apps.document": "text/plain",
  "application/vnd.google-apps.spreadsheet": "text/csv",
  "application/vnd.google-apps.presentation": "text/plain",
  "application/vnd.google-apps.drawing": "image/svg+xml",
};

export async function driveRead(cfg: GoogleConfig, id: string, signal?: AbortSignal): Promise<string> {
  if (!id) throw new GoogleError("Give the file id (from gdrive_search_files).");
  const f = await g<DFile>(cfg, `${DRIVE}/files/${encodeURIComponent(id)}?fields=id,name,mimeType,size,modifiedTime`, {}, signal);
  let text: string;
  if (EXPORTS[f.mimeType]) {
    text = await g<string>(cfg, `${DRIVE}/files/${encodeURIComponent(id)}/export?mimeType=${encodeURIComponent(EXPORTS[f.mimeType])}`, {}, signal, true);
  } else if (/^text\/|json|xml|javascript|csv|markdown|yaml/.test(f.mimeType)) {
    if (Number(f.size ?? 0) > 2_000_000) return `${f.name} is ${f.size} bytes — too large to read here.`;
    text = await g<string>(cfg, `${DRIVE}/files/${encodeURIComponent(id)}?alt=media`, {}, signal, true);
  } else {
    return `${f.name} (${f.mimeType}) is a binary file; it can't be read as text.`;
  }
  const cap = 40_000;
  return `${f.name} · ${f.mimeType} · modified ${f.modifiedTime ?? "?"}\n\n${text.slice(0, cap)}${text.length > cap ? `\n… [truncated, ${text.length - cap} more chars]` : ""}`;
}

export async function driveCreate(cfg: GoogleConfig, name: string, content: string, asGoogleDoc: boolean, folderId: string | undefined, signal?: AbortSignal): Promise<string> {
  if (!name.trim()) throw new GoogleError("A file name is required.");
  const meta: Record<string, unknown> = { name: name.trim() };
  if (asGoogleDoc) meta.mimeType = "application/vnd.google-apps.document";
  if (folderId) meta.parents = [folderId];
  const boundary = `spark${Math.random().toString(36).slice(2)}`;
  const mime = /\.md$/i.test(name) ? "text/markdown" : /\.csv$/i.test(name) ? "text/csv" : /\.json$/i.test(name) ? "application/json" : /\.html?$/i.test(name) ? "text/html" : "text/plain";
  const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${mime}; charset=UTF-8\r\n\r\n${content}\r\n--${boundary}--`;
  const r = await g<DFile>(
    cfg,
    `${UPLOAD}/files?uploadType=multipart&fields=id,name,mimeType,webViewLink`,
    { method: "POST", headers: { "content-type": `multipart/related; boundary=${boundary}` }, body },
    signal
  );
  return `Created “${r.name}” (${r.mimeType}) — id ${r.id}${r.webViewLink ? `\n${r.webViewLink}` : ""}`;
}

/** identity check for Settings → Test */
export async function googleWhoami(cfg: GoogleConfig, signal?: AbortSignal): Promise<string> {
  if (cfg.via === "composio") {
    if (cfg.composioIds?.gmail) return (await g<{ emailAddress?: string }>(cfg, `${GMAIL}/profile`, {}, signal)).emailAddress ?? "connected";
    return (await g<{ user?: { emailAddress?: string } }>(cfg, `${DRIVE}/about?fields=user`, {}, signal)).user?.emailAddress ?? "connected";
  }
  const r = await g<{ email?: string; scope?: string }>(cfg, `https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${encodeURIComponent(cfg.accessToken.trim())}`, {}, signal);
  return r.email ?? "connected";
}

/* ---------------- Google Identity Services (OAuth token client) ---------------- */

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}
interface GisWindow {
  google?: { accounts?: { oauth2?: { initTokenClient(cfg: { client_id: string; scope: string; prompt?: string; callback: (r: TokenResponse) => void; error_callback?: (e: { type?: string; message?: string }) => void }): { requestAccessToken(o?: { prompt?: string }): void } } } };
}

let gisLoading: Promise<void> | null = null;
function loadGis(): Promise<void> {
  if ((window as GisWindow).google?.accounts?.oauth2) return Promise.resolve();
  gisLoading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      gisLoading = null;
      reject(new GoogleError("Couldn't load Google Identity Services (blocked by an extension or offline?)."));
    };
    document.head.appendChild(s);
  });
  return gisLoading;
}

/** opens Google's consent page (a popup, or the user's browser from the desktop app) and resolves with a fresh access token */
export async function googleSignIn(clientId: string, scopes: string[], clientSecret?: string): Promise<{ accessToken: string; expiresAt: number }> {
  if (!clientId.trim()) throw new GoogleError("Paste your OAuth Client ID first.");
  if (desktop) {
    const r = await desktop.googleSignIn({ clientId, clientSecret, scopes });
    if (!r.ok) throw new GoogleError(r.error);
    return r.data;
  }
  await loadGis();
  const oauth2 = (window as GisWindow).google?.accounts?.oauth2;
  if (!oauth2) throw new GoogleError("Google Identity Services didn't initialise.");
  return new Promise((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId.trim(),
      scope: scopes.join(" "),
      callback: (r) => {
        if (r.error || !r.access_token) reject(new GoogleError(r.error_description || r.error || "Sign-in was cancelled."));
        else resolve({ accessToken: r.access_token, expiresAt: Date.now() + (r.expires_in ?? 3600) * 1000 });
      },
      error_callback: (e) => reject(new GoogleError(e.message || (e.type === "popup_closed" ? "The Google sign-in window was closed." : "Google sign-in failed."))),
    });
    client.requestAccessToken({ prompt: "" });
  });
}
