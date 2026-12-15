/* Spark SpeedMail's mail. A Spark Mail mailbox keeps its threads in the file itself (local, and
   synced to the user's own Spark account). Gmail and IMAP threads are fetched when the mailbox
   opens and kept only in memory here, so other people's mail is never copied to the cloud;
   the file keeps just drafts, contacts and labels. */

import { create } from "zustand";
import { gmailLabels, gmailModifyThread, gmailSendRich, gmailThread, gmailThreadIds, tokenUsable, type GmailMessage } from "@/core/connectors/google";
import { contactsFromThreads, formatAddresses, htmlToText, parseAddresses, textToHtml, threadsFromRaw } from "@/core/cowork/mail";
import { newId, type MailData, type MailDraftData, type MailMessage, type MailThread } from "@/core/cowork/types";
import { desktop, type ImapAccount } from "@/core/platform";
import { change, fileOf } from "./cowork";
import { useStore } from "./store";

interface Remote {
  threads: MailThread[];
  loading: boolean;
  error?: string;
  at?: number;
  /** Gmail label name → id */
  labelIds?: Record<string, string>;
  /** IMAP folders */
  boxes?: string[];
}

export const useMailbox = create<{ remote: Record<string, Remote> }>(() => ({ remote: {} }));
const setRemote = (id: string, patch: Partial<Remote>) => useMailbox.setState((s) => ({ remote: { ...s.remote, [id]: { ...{ threads: [] as MailThread[], loading: false }, ...s.remote[id], ...patch } } }));

const mailOf = (id: string): MailData | undefined => {
  const f = fileOf(id);
  return f?.kind === "mail" ? f.data : undefined;
};
const google = () => useStore.getState().settings.connectors.google;
export const gmailReady = () => tokenUsable(google());

/** every thread of a mailbox, wherever it lives */
export function threadsOf(id: string): MailThread[] {
  const d = mailOf(id);
  if (!d) return [];
  return d.source === "spark" ? d.threads : (useMailbox.getState().remote[id]?.threads ?? []);
}

export function findThread(id: string, ref: string): MailThread | undefined {
  const all = threadsOf(id);
  return all.find((t) => t.id === ref || t.remote === ref) ?? all.find((t) => t.subject.toLowerCase() === ref.toLowerCase());
}

/* ---------------- fetching ---------------- */

const SYSTEM = new Set(["INBOX", "SENT", "DRAFT", "TRASH", "SPAM", "STARRED", "UNREAD", "IMPORTANT", "CHAT"]);

function gmailToThread(msgs: GmailMessage[], names: Record<string, string>): MailThread | null {
  if (!msgs.length) return null;
  const labels = new Set(msgs.flatMap((m) => m.labelIds));
  const box: MailThread["box"] = labels.has("TRASH") ? "trash" : labels.has("INBOX") ? "inbox" : labels.has("DRAFT") && !labels.has("SENT") ? "drafts" : msgs.every((m) => m.labelIds.includes("SENT")) ? "sent" : "archive";
  return {
    id: `g-${msgs[0].threadId}`,
    remote: msgs[0].threadId,
    subject: msgs[0].subject || "(no subject)",
    box,
    starred: labels.has("STARRED"),
    unread: labels.has("UNREAD"),
    labels: [...labels].filter((l) => !SYSTEM.has(l) && !l.startsWith("CATEGORY_")).map((l) => names[l] ?? l),
    messages: msgs.map(
      (m): MailMessage => ({
        id: m.id,
        from: parseAddresses(m.from)[0] ?? { email: m.from || "unknown" },
        to: parseAddresses(m.to),
        cc: m.cc ? parseAddresses(m.cc) : undefined,
        at: m.date,
        subject: m.subject,
        html: m.html || textToHtml(m.text || m.snippet),
        attachments: m.attachments.length ? m.attachments : undefined,
        messageId: m.messageId,
      })
    ),
  };
}

async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]);
      }
    })
  );
  return out;
}

/** load (or reload) a Gmail or IMAP mailbox; a Spark Mail mailbox needs nothing */
export async function syncMailbox(id: string, opts: { q?: string; password?: string; remember?: boolean; mailbox?: string } = {}): Promise<void> {
  const d = mailOf(id);
  if (!d || d.source === "spark") return;
  if (useMailbox.getState().remote[id]?.loading) return;
  setRemote(id, { loading: true, error: undefined });
  try {
    if (d.source === "gmail") {
      const cfg = google();
      if (!tokenUsable(cfg)) throw new Error(cfg.accessToken ? "The Gmail sign-in has expired. Choose Connect Gmail to sign in again." : "Gmail isn't connected yet.");
      const labels = await gmailLabels(cfg).catch(() => []);
      const names = Object.fromEntries(labels.map((l) => [l.id, l.name]));
      const lists = await Promise.all(
        opts.q
          ? [gmailThreadIds(cfg, { q: opts.q, max: 40 })]
          : [gmailThreadIds(cfg, { label: "INBOX", max: 40 }), gmailThreadIds(cfg, { label: "SENT", max: 15 }), gmailThreadIds(cfg, { label: "STARRED", max: 15 })]
      );
      const ids = [...new Set(lists.flatMap((l) => l.ids))];
      const old = new Map((useMailbox.getState().remote[id]?.threads ?? []).map((t) => [t.remote, t]));
      const got = await pool(ids, 6, (tid) => gmailThread(cfg, tid).catch(() => null));
      const threads = got.map((m, i) => (m ? gmailToThread(m, names) : (old.get(ids[i]) ?? null))).filter((t): t is MailThread => !!t);
      // a search adds to what's there
      const merged = opts.q ? [...threads, ...(useMailbox.getState().remote[id]?.threads ?? []).filter((t) => !threads.some((x) => x.id === t.id))] : threads;
      setRemote(id, { threads: merged, labelIds: Object.fromEntries(labels.map((l) => [l.name, l.id])), at: Date.now(), loading: false });
      const userLabels = labels.filter((l) => l.type === "user").map((l) => l.name);
      const email = cfg.email && cfg.email !== "connected" ? cfg.email : d.me.email;
      if (userLabels.join() !== d.labels.join() || email !== d.me.email) change<MailData>(id, (x) => ({ ...x, labels: userLabels.length ? userLabels : x.labels, me: { ...x.me, email } }));
    } else {
      if (!desktop?.imapFetch) throw new Error("IMAP works in the Spark Studio desktop app.");
      const acct = imapAccount(id);
      if (!acct) throw new Error("Set up the IMAP account first.");
      const r = await desktop.imapFetch({ ...acct, password: opts.password, remember: opts.remember, mailbox: opts.mailbox, limit: 50 });
      if (!r.ok) throw new Error(r.error);
      const threads = threadsFromRaw(r.data.messages, "inbox");
      setRemote(id, { threads, boxes: r.data.boxes, at: Date.now(), loading: false });
      if (d.me.email !== acct.user && /@/.test(acct.user)) change<MailData>(id, (x) => ({ ...x, me: { ...x.me, email: acct.user } }));
    }
  } catch (e) {
    setRemote(id, { loading: false, error: (e as Error).message });
  }
}

/* ---------------- IMAP account (this computer only) ---------------- */

const IMAP_KEY = (id: string) => `spark.v7.speedmail.imap.${id}`;
export function imapAccount(id: string): ImapAccount | null {
  try {
    const v = JSON.parse(localStorage.getItem(IMAP_KEY(id)) ?? "null") as ImapAccount | null;
    return v?.host && v.user ? v : null;
  } catch {
    return null;
  }
}
export const saveImapAccount = (id: string, a: ImapAccount) => localStorage.setItem(IMAP_KEY(id), JSON.stringify(a));

/* ---------------- changing threads ---------------- */

export type ThreadAction = "archive" | "inbox" | "trash" | "star" | "unstar" | "read" | "unread" | { label: string; on: boolean };

function applyLocal(t: MailThread, a: ThreadAction): MailThread {
  if (a === "archive") return { ...t, box: "archive" };
  if (a === "inbox") return { ...t, box: "inbox" };
  if (a === "trash") return { ...t, box: "trash" };
  if (a === "star" || a === "unstar") return { ...t, starred: a === "star" };
  if (a === "read" || a === "unread") return { ...t, unread: a === "unread" };
  return { ...t, labels: a.on ? [...new Set([...t.labels, a.label])] : t.labels.filter((l) => l !== a.label) };
}

/** archive, star, read, label…: here at once, and in Gmail too for a Gmail mailbox */
export async function threadAction(id: string, threadId: string, a: ThreadAction, opts: { by?: "you" | "spark" } = {}): Promise<string | null> {
  const d = mailOf(id);
  if (!d) return "No such mailbox.";
  const label = typeof a === "string" ? { archive: "Archived", inbox: "Moved to the inbox", trash: "Moved to the trash", star: "Starred", unstar: "Unstarred", read: "Marked read", unread: "Marked unread" }[a] : `${a.on ? "Labelled" : "Unlabelled"} ${a.label}`;
  if (d.source === "spark") {
    change<MailData>(id, (x) => ({ ...x, threads: x.threads.map((t) => (t.id === threadId ? applyLocal(t, a) : t)) }), { label: a === "read" ? undefined : label, by: opts.by, target: threadId });
    return null;
  }
  const r = useMailbox.getState().remote[id];
  const t = r?.threads.find((x) => x.id === threadId);
  if (!r || !t) return "That thread isn't loaded.";
  const before = r.threads;
  setRemote(id, { threads: r.threads.map((x) => (x.id === threadId ? applyLocal(x, a) : x)) });
  if (d.source !== "gmail" || !t.remote) return null;
  try {
    const add: string[] = [];
    const remove: string[] = [];
    if (a === "archive") remove.push("INBOX");
    else if (a === "inbox") add.push("INBOX");
    else if (a === "trash") add.push("TRASH");
    else if (a === "star") add.push("STARRED");
    else if (a === "unstar") remove.push("STARRED");
    else if (a === "read") remove.push("UNREAD");
    else if (a === "unread") add.push("UNREAD");
    else {
      const lid = r.labelIds?.[a.label];
      if (!lid) return `There's no Gmail label called ${a.label}.`;
      (a.on ? add : remove).push(lid);
    }
    await gmailModifyThread(google(), t.remote, add, remove);
    return null;
  } catch (e) {
    setRemote(id, { threads: before });
    const m = (e as Error).message;
    return /403|scope/i.test(m) ? "Gmail needs one more permission to change mail. Choose Connect Gmail again and allow it." : m;
  }
}

/* ---------------- drafts and sending ---------------- */

export function saveDraft(id: string, draft: MailDraftData, opts: { label?: string; by?: "you" | "spark"; coalesce?: string } = {}): void {
  change<MailData>(id, (x) => ({ ...x, drafts: x.drafts.some((q) => q.id === draft.id) ? x.drafts.map((q) => (q.id === draft.id ? draft : q)) : [draft, ...x.drafts] }), { label: opts.label, by: opts.by, target: draft.id, coalesce: opts.coalesce });
}
export const removeDraft = (id: string, draftId: string) => change<MailData>(id, (x) => ({ ...x, drafts: x.drafts.filter((q) => q.id !== draftId) }));

export const newDraft = (patch: Partial<MailDraftData> = {}): MailDraftData => ({ id: newId(), to: [], subject: "", html: "", at: Date.now(), by: "you", ...patch });

/** how Send will go out, for the button */
export function sendRoute(id: string): "gmail" | "mailto" {
  const d = mailOf(id);
  if (!d) return "mailto";
  if (d.source === "gmail") return "gmail";
  if (d.source === "spark" && gmailReady() && google().enabled) return "gmail";
  return "mailto";
}

/** sends the user's draft. Only ever called from the user's own Send click. */
export async function sendDraft(id: string, draft: MailDraftData): Promise<string> {
  const d = mailOf(id);
  if (!d) throw new Error("No such mailbox.");
  if (!draft.to.length) throw new Error("Add a recipient first.");
  const thread = draft.thread ? findThread(id, draft.thread) : undefined;
  const last = thread?.messages[thread.messages.length - 1];
  const route = sendRoute(id);
  const msg: MailMessage = { id: newId(), from: d.me, to: draft.to, cc: draft.cc, at: Date.now(), subject: draft.subject, html: draft.html, attachments: draft.attachments };
  if (route === "gmail") {
    const cfg = google();
    if (!tokenUsable(cfg)) throw new Error("The Gmail sign-in has expired. Choose Connect Gmail to sign in again.");
    const attachments = [];
    for (const a of draft.attachments ?? []) {
      if (!a.file) continue;
      const f = fileOf(a.file);
      if (!f) continue;
      const { exportBlob } = await import("@/ui/cowork/io");
      const b = await exportBlob(f);
      attachments.push({ name: b.name, type: b.blob.type, data: new Uint8Array(await b.blob.arrayBuffer()) });
    }
    const sent = await gmailSendRich(cfg, { to: formatAddresses(draft.to), cc: formatAddresses(draft.cc), subject: draft.subject, html: draft.html, text: htmlToText(draft.html), threadId: thread?.remote && d.source === "gmail" ? thread.remote : undefined, inReplyTo: last?.messageId, attachments });
    removeDraft(id, draft.id);
    if (d.source === "gmail") {
      const msgs = await gmailThread(cfg, sent.threadId).catch(() => null);
      const t = msgs && gmailToThread(msgs, {});
      if (t) setRemote(id, { threads: [t, ...(useMailbox.getState().remote[id]?.threads ?? []).filter((x) => x.id !== t.id)] });
    } else keepSent(id, draft, msg, thread);
    return `Sent to ${formatAddresses(draft.to)}.`;
  }
  // no mail service here: the computer's own mail app sends it
  const q = new URLSearchParams();
  if (draft.cc?.length) q.set("cc", draft.cc.map((a) => a.email).join(","));
  q.set("subject", draft.subject);
  q.set("body", htmlToText(draft.html).slice(0, 1800));
  const url = `mailto:${draft.to.map((a) => encodeURIComponent(a.email)).join(",")}?${q.toString().replace(/\+/g, "%20")}`;
  if (desktop) await desktop.openExternal(url);
  else window.open(url, "_blank");
  removeDraft(id, draft.id);
  keepSent(id, draft, msg, thread);
  return draft.attachments?.length ? "Opened your mail app with the message. Add the attachments there, then send." : "Opened your mail app with the message ready to send.";
}

function keepSent(id: string, draft: MailDraftData, msg: MailMessage, thread?: MailThread) {
  const d = mailOf(id);
  if (!d) return;
  if (d.source === "spark") {
    change<MailData>(id, (x) => ({
      ...x,
      threads: thread ? x.threads.map((t) => (t.id === thread.id ? { ...t, messages: [...t.messages, msg] } : t)) : [{ id: newId(), subject: draft.subject || "(no subject)", box: "sent", labels: [], messages: [msg] }, ...x.threads],
    }));
  } else {
    const r = useMailbox.getState().remote[id];
    const threads = r?.threads ?? [];
    setRemote(id, { threads: thread ? threads.map((t) => (t.id === thread.id ? { ...t, messages: [...t.messages, msg] } : t)) : [{ id: newId(), subject: draft.subject || "(no subject)", box: "sent", labels: [], messages: [msg] }, ...threads] });
  }
}

/** everyone to suggest in To and Cc: saved contacts first, then people from the mail */
export function addressBook(id: string): { name?: string; email: string }[] {
  const d = mailOf(id);
  if (!d) return [];
  const saved = d.contacts.map((c) => ({ name: c.name, email: c.email }));
  const seen = new Set(saved.map((c) => c.email.toLowerCase()));
  return [...saved, ...contactsFromThreads(threadsOf(id), d.me.email).filter((c) => !seen.has(c.email.toLowerCase()))];
}
