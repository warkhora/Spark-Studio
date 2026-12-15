/* Spark SpeedMail: a fast, keyboard-first mailbox. Spark Mail works on its own right away; Gmail
   (or IMAP, read-only, in the desktop app) brings in real mail. Spark summarises, drafts and
   pulls out action items, and never sends: the user does, with Send. */

import DOMPurify from "dompurify";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { GOOGLE_SCOPES, googleSignIn, googleWhoami } from "@/core/connectors/google";
import { contactsFromThreads, formatAddress, formatAddresses, htmlToText, lastAt, parseAddresses, shortName, textToHtml, validEmail, withoutQuote } from "@/core/cowork/mail";
import { KIND_NAME, newId, type MailAddress, type MailAttachment, type MailBox, type MailContact, type MailData, type MailDraftData, type MailThread } from "@/core/cowork/types";
import { desktop } from "@/core/platform";
import { change, setFocus, useCowork } from "@/state/cowork";
import { addressBook, imapAccount, newDraft, removeDraft, saveDraft, saveImapAccount, sendDraft, sendRoute, syncMailbox, threadAction, useMailbox } from "@/state/mailbox";
import { useStore } from "@/state/store";
import { IconRefresh, IconSearch, IconSend, IconSpark, IconStar, IconTrash, IconX } from "../../icons";
import { cx } from "../../primitives";
import { KindIcon } from "../kind";
import { Menu } from "../Menu";

type Place = MailBox | "starred" | "contacts" | `label:${string}`;
const PLACES: [Place, string][] = [
  ["inbox", "Inbox"],
  ["starred", "Starred"],
  ["sent", "Sent"],
  ["drafts", "Drafts"],
  ["archive", "Archive"],
  ["trash", "Trash"],
  ["contacts", "Contacts"],
];

const placeOf = new Map<string, Place>();

export default function MailApp({ id }: { id: string }) {
  const f = useCowork((s) => s.files[id]);
  if (!f || f.kind !== "mail") return null;
  return <Mailbox id={id} d={f.data} title={f.title} />;
}

function Mailbox({ id, d, title }: { id: string; d: MailData; title: string }) {
  const toast = useStore((s) => s.toast);
  const remote = useMailbox((s) => s.remote[id]);
  const [place, setPlaceState] = useState<Place>(() => placeOf.get(id) ?? "inbox");
  const setPlace = (p: Place) => (placeOf.set(id, p), setPlaceState(p), setOpen(null), setCompose(null));
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [cursorIdx, setCursorIdx] = useState(0);
  const [compose, setCompose] = useState<MailDraftData | null>(null);
  const [connecting, setConnecting] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const spark = useCowork((s) => (s.cursor?.file === id && Date.now() - s.cursor.at < 8000 ? s.cursor : null));

  const threads = useMemo(() => (d.source === "spark" ? d.threads : (remote?.threads ?? [])), [d.source, d.threads, remote?.threads]);
  useEffect(() => {
    if (d.source !== "spark" && !remote) void syncMailbox(id);
  }, [id, d.source, remote]);

  const shown = useMemo(() => {
    let list = threads;
    if (place === "starred") list = list.filter((t) => t.starred && t.box !== "trash");
    else if (place.startsWith("label:")) list = list.filter((t) => t.labels.includes(place.slice(6)) && t.box !== "trash");
    else if (place !== "drafts" && place !== "contacts") list = list.filter((t) => t.box === place);
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) list = list.filter((t) => words.every((w) => `${t.subject} ${t.labels.join(" ")} ${t.messages.map((m) => `${m.from.name ?? ""} ${m.from.email} ${htmlToText(m.html).slice(0, 2000)}`).join(" ")}`.toLowerCase().includes(w)));
    return [...list].sort((a, b) => lastAt(b) - lastAt(a));
  }, [threads, place, q]);
  const thread = open ? threads.find((t) => t.id === open) : undefined;

  useEffect(() => {
    setFocus({ file: id, target: thread ? `thread ${thread.id} (“${thread.subject}”)` : compose ? `draft ${compose.id}` : `the ${place} list` });
  }, [id, thread, compose, place]);
  useEffect(() => () => setFocus(null), []);
  // follow Spark to a draft it wrote
  useEffect(() => {
    if (!spark?.target) return;
    const dr = d.drafts.find((x) => x.id === spark.target);
    if (dr) {
      setCompose(dr);
      setOpen(dr.thread ?? null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spark?.target, spark?.at]);

  const act = useCallback(
    async (t: MailThread, a: Parameters<typeof threadAction>[2]) => {
      const err = await threadAction(id, t.id, a);
      if (err) toast(err, "error");
    },
    [id, toast]
  );
  const openThread = (t: MailThread) => {
    setOpen(t.id);
    setCompose(null);
    if (t.unread) void act(t, "read");
  };
  const reply = (t: MailThread, all = false) => {
    const last = t.messages[t.messages.length - 1];
    if (!last) return;
    const mine = (a: MailAddress) => a.email.toLowerCase() === d.me.email.toLowerCase();
    const to = mine(last.from) ? last.to : [last.from];
    const cc = all ? [...last.to, ...(last.cc ?? [])].filter((a) => !mine(a) && !to.some((x) => x.email === a.email)) : [];
    const existing = d.drafts.find((x) => x.thread === t.id);
    setOpen(t.id);
    setCompose(existing ?? newDraft({ to, cc: cc.length ? cc : undefined, subject: /^re:/i.test(t.subject) ? t.subject : `Re: ${t.subject}`, thread: t.id, html: d.signature ? `<br><br>${d.signature}` : "" }));
  };
  const forward = (t: MailThread) => {
    const last = t.messages[t.messages.length - 1];
    if (!last) return;
    setOpen(null);
    setCompose(newDraft({ subject: /^fwd?:/i.test(t.subject) ? t.subject : `Fwd: ${t.subject}`, html: `<br><br>---------- Forwarded message ----------<br>From: ${formatAddress(last.from).replace(/</g, "&lt;")}<br>Date: ${new Date(last.at).toLocaleString()}<br>Subject: ${last.subject}<br><br>${DOMPurify.sanitize(last.html)}` }));
  };
  const writeNew = () => (setOpen(null), setCompose(newDraft({ html: d.signature ? `<br><br>${d.signature}` : "" })));

  /* ---------------- keys: J/K move, E archive, R reply, C compose ---------------- */

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t?.tagName === "INPUT" || t?.tagName === "TEXTAREA" || t?.tagName === "SELECT" || t?.isContentEditable || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key;
      const cur = shown[Math.min(cursorIdx, shown.length - 1)];
      const target = thread ?? cur;
      if (k === "j" || k === "J" || k === "ArrowDown") {
        e.preventDefault();
        const n = Math.min(shown.length - 1, cursorIdx + 1);
        setCursorIdx(n);
        if (thread && shown[n]) openThread(shown[n]);
      } else if (k === "k" || k === "K" || k === "ArrowUp") {
        e.preventDefault();
        const n = Math.max(0, cursorIdx - 1);
        setCursorIdx(n);
        if (thread && shown[n]) openThread(shown[n]);
      } else if ((k === "Enter" || k === "o") && cur && !thread) openThread(cur);
      else if ((k === "e" || k === "E") && target) {
        e.preventDefault();
        void act(target, target.box === "archive" ? "inbox" : "archive");
        toast(target.box === "archive" ? "Moved to the inbox." : "Archived.", "success");
        setOpen(null);
      } else if ((k === "r" || k === "R") && target) (e.preventDefault(), reply(target, e.shiftKey));
      else if (k === "a" && target) (e.preventDefault(), reply(target, true));
      else if (k === "f" && target) (e.preventDefault(), forward(target));
      else if (k === "c" || k === "C") (e.preventDefault(), writeNew());
      else if ((k === "s" || k === "S") && target) void act(target, target.starred ? "unstar" : "star");
      else if ((k === "u" || k === "U") && target) (void act(target, target.unread ? "read" : "unread"), setOpen(null));
      else if (k === "#" && target) (void act(target, "trash"), setOpen(null));
      else if (k === "/") (e.preventDefault(), search.current?.focus());
      else if (k === "Escape") (setOpen(null), setCompose(null));
      else if (k === "g") void 0;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  useEffect(() => setCursorIdx((i) => Math.min(i, Math.max(0, shown.length - 1))), [shown.length]);

  /* ---------------- connecting ---------------- */

  const google = useStore((s) => s.settings.connectors.google);
  const connectGmail = async () => {
    if (!google.clientId.trim()) {
      toast("Add your Google OAuth Client ID in Settings → Connectors → Gmail & Google Drive first, then choose Connect Gmail here.", "info");
      useStore.getState().setModal("settings", "connectors");
      return;
    }
    setConnecting(true);
    try {
      const t = await googleSignIn(google.clientId, [...GOOGLE_SCOPES.mailbox, "openid", "email"], google.clientSecret);
      const cfg = { ...google, enabled: true, gmail: true, accessToken: t.accessToken, expiresAt: t.expiresAt };
      const email = await googleWhoami(cfg).catch(() => google.email);
      useStore.getState().updateConnectors((c) => ({ ...c, google: { ...cfg, email } }));
      if (d.source !== "gmail") change<MailData>(id, (x) => ({ ...x, source: "gmail", me: { ...x.me, email: email ?? x.me.email } }), { label: "Connected Gmail" });
      await syncMailbox(id);
      toast(`Connected Gmail${email ? ` as ${email}` : ""}.`, "success");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setConnecting(false);
    }
  };

  const unread = (b: Place) => threads.filter((t) => t.unread && (b === "starred" ? t.starred : t.box === b)).length;
  const loading = !!remote?.loading;

  return (
    <div className="cw-mail-root flex h-full min-h-0">
      {/* places */}
      <aside className="cw-mail-places" aria-label="Mailbox">
        <button className="cw-btn cw-btn-primary mx-2.5 mb-2 mt-3 h-9" onClick={writeNew} title="Write a message (C)">
          Compose
        </button>
        {PLACES.map(([p, label]) => (
          <button key={p} className={cx("cw-mail-place", place === p && "cw-mail-place-on")} onClick={() => setPlace(p)}>
            <span className="flex-1 truncate">{label}</span>
            {p === "drafts" ? d.drafts.length || "" : p === "contacts" ? "" : unread(p) || ""}
          </button>
        ))}
        {d.labels.length > 0 && <div className="px-4 pb-1 pt-3 text-[11px] text-dim">Labels</div>}
        {d.labels.map((l) => (
          <button key={l} className={cx("cw-mail-place", place === `label:${l}` && "cw-mail-place-on")} onClick={() => setPlace(`label:${l}`)}>
            <span className="size-2 flex-none rounded-full" style={{ background: labelColor(l) }} />
            <span className="flex-1 truncate">{l}</span>
          </button>
        ))}
        <div className="mt-auto border-t border-line p-2.5 text-[11.5px] leading-relaxed text-faint">
          <SourceBox id={id} d={d} connecting={connecting} onGmail={connectGmail} />
        </div>
      </aside>

      {place === "contacts" ? (
        <Contacts id={id} d={d} threads={threads} onWrite={(to) => (setPlace("inbox"), setCompose(newDraft({ to: [to] })))} />
      ) : (
        <>
          {/* the list */}
          <section className={cx("cw-mail-list", (thread || compose) && "cw-mail-list-narrow")} aria-label="Threads">
            <div className="flex items-center gap-1.5 border-b border-line px-3 py-2">
              <div className="relative flex-1">
                <IconSearch size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
                <input
                  ref={search}
                  className="cw-input w-full pl-7"
                  placeholder={d.source === "gmail" ? "Search (Enter searches Gmail)" : "Search mail  /"}
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && d.source === "gmail" && q.trim()) void syncMailbox(id, { q: q.trim() });
                    if (e.key === "Escape") (setQ(""), (e.target as HTMLInputElement).blur());
                  }}
                  aria-label="Search mail"
                />
              </div>
              {d.source !== "spark" && (
                <button className="cw-tool" onClick={() => void syncMailbox(id)} disabled={loading} title="Check for new mail" aria-label="Refresh">
                  <IconRefresh size={14} className={cx(loading && "animate-spin")} />
                </button>
              )}
            </div>
            {remote?.error && (
              <div className="m-2 rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-[12px] text-warn">
                {remote.error}
                {d.source === "gmail" && (
                  <button className="ml-2 underline" onClick={() => void connectGmail()}>
                    Connect Gmail
                  </button>
                )}
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto" role="listbox" aria-label={`${place} threads`}>
              {place === "drafts" ? (
                d.drafts.length ? (
                  d.drafts.map((dr) => (
                    <button key={dr.id} className={cx("cw-mail-row", compose?.id === dr.id && "cw-mail-row-on")} onClick={() => (setCompose(dr), setOpen(dr.thread ?? null))}>
                      <div className="flex items-center gap-2">
                        <span className="flex-1 truncate font-medium">{dr.to.length ? dr.to.map(shortName).join(", ") : "(no recipient)"}</span>
                        {dr.by === "spark" && <span className="cw-mail-chip cw-mail-chip-spark">Spark draft</span>}
                        <span className="text-[11px] text-faint">{when(dr.at)}</span>
                      </div>
                      <div className="truncate text-[12.5px]">{dr.subject || "(no subject)"}</div>
                      <div className="truncate text-[12px] text-faint">{htmlToText(dr.html).slice(0, 140)}</div>
                    </button>
                  ))
                ) : (
                  <Empty text="No drafts. Press C to write, or ask Spark to draft a reply." />
                )
              ) : shown.length ? (
                shown.map((t, i) => {
                  const last = t.messages[t.messages.length - 1];
                  const people = [...new Set(t.messages.map((m) => (m.from.email.toLowerCase() === d.me.email.toLowerCase() ? "me" : shortName(m.from))))].slice(-3).join(", ");
                  return (
                    <div
                      key={t.id}
                      role="option"
                      aria-selected={open === t.id}
                      className={cx("cw-mail-row group", open === t.id && "cw-mail-row-on", i === cursorIdx && "cw-mail-row-cursor", t.unread && "cw-mail-unread", spark?.target === t.id && "cw-thumb-spark")}
                      onClick={() => (setCursorIdx(i), openThread(t))}
                    >
                      <div className="flex items-center gap-2">
                        {t.unread && <span className="size-2 flex-none rounded-full bg-[#38bdf8]" aria-label="Unread" />}
                        <span className="flex-1 truncate">
                          {people}
                          {t.messages.length > 1 && <span className="ml-1 text-faint">{t.messages.length}</span>}
                        </span>
                        <span className="text-[11px] text-faint">{when(lastAt(t))}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="flex-1 truncate text-[12.5px]">{t.subject}</span>
                        {t.messages.some((m) => m.attachments?.length) && <span className="text-[11px] text-faint">📎</span>}
                        <button className={cx("cw-mail-star", t.starred && "cw-mail-star-on")} onClick={(e) => (e.stopPropagation(), void act(t, t.starred ? "unstar" : "star"))} aria-label={t.starred ? "Unstar" : "Star"}>
                          <IconStar size={13} />
                        </button>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {t.labels.slice(0, 2).map((l) => (
                          <span key={l} className="cw-mail-chip" style={{ color: labelColor(l), borderColor: `${labelColor(l)}55` }}>
                            {l}
                          </span>
                        ))}
                        <span className="truncate text-[12px] text-faint">{last ? withoutQuote(htmlToText(last.html)).replace(/\s+/g, " ").slice(0, 160) : ""}</span>
                      </div>
                    </div>
                  );
                })
              ) : loading ? (
                <Empty text="Loading your mail…" />
              ) : (
                <Empty text={q ? "Nothing matches." : place === "inbox" ? "Inbox zero. Nice." : "Nothing here."} />
              )}
            </div>
            <div className="border-t border-line px-3 py-1.5 text-[11px] text-dim">
              <kbd className="cw-kbd">J</kbd> <kbd className="cw-kbd">K</kbd> move · <kbd className="cw-kbd">E</kbd> archive · <kbd className="cw-kbd">R</kbd> reply · <kbd className="cw-kbd">C</kbd> compose · <kbd className="cw-kbd">S</kbd> star · <kbd className="cw-kbd">/</kbd> search
            </div>
          </section>

          {/* the thread and the composer */}
          <section className="flex min-w-0 flex-1 flex-col" aria-label="Message">
            {thread ? (
              <ThreadView key={thread.id} id={id} d={d} t={thread} onReply={(all) => reply(thread, all)} onForward={() => forward(thread)} act={(a) => void act(thread, a)} onClose={() => setOpen(null)} composing={!!compose} />
            ) : null}
            {compose ? (
              <Composer key={compose.id} id={id} draft={compose} title={title} inThread={!!thread} onClose={() => setCompose(null)} />
            ) : !thread ? (
              <div className="grid flex-1 place-items-center p-8 text-center text-[13px] text-faint">
                <div>
                  <KindIcon kind="mail" size={34} className="mx-auto mb-3 opacity-80" />
                  <div className="text-[14px] font-medium text-muted">{KIND_NAME.mail}</div>
                  <p className="mt-1 max-w-[340px]">Pick a thread, or press C to write. Spark can summarise threads, draft replies from your open Docs and Sheets, and pull out action items. You always press Send yourself.</p>
                </div>
              </div>
            ) : null}
          </section>
        </>
      )}
    </div>
  );
}

function SourceBox({ id, d, connecting, onGmail }: { id: string; d: MailData; connecting: boolean; onGmail: () => void }) {
  const [imap, setImap] = useState(false);
  const google = useStore((s) => s.settings.connectors.google);
  const remote = useMailbox((s) => s.remote[id]);
  const setSource = (source: MailData["source"]) => change<MailData>(id, (x) => ({ ...x, source }), { label: source === "spark" ? "Switched to Spark Mail" : undefined });
  return (
    <>
      <div className="mb-1 font-medium text-muted">{d.source === "spark" ? "Spark Mail" : d.source === "gmail" ? "Gmail" : "IMAP (read-only)"}</div>
      <div className="truncate">{d.me.email || "No address yet"}</div>
      {d.source !== "spark" && remote?.at && <div>Checked {when(remote.at)}</div>}
      {d.source === "spark" && <div className="mt-1">{sendRoute(id) === "gmail" ? "Send goes out through your Gmail." : "Kept here and in your Spark account. Send opens your mail app."}</div>}
      <div className="mt-2 flex flex-wrap gap-1">
        {d.source !== "gmail" && (
          <button className="cw-btn h-7 px-2 text-[11.5px]" onClick={onGmail} disabled={connecting}>
            {connecting ? "Waiting for Google…" : "Connect Gmail"}
          </button>
        )}
        {d.source === "gmail" && (
          <button className="cw-btn h-7 px-2 text-[11.5px]" onClick={onGmail} disabled={connecting} title={google.email ? `Signed in as ${google.email}` : undefined}>
            {connecting ? "Waiting…" : "Sign in again"}
          </button>
        )}
        {desktop?.imapFetch && d.source !== "imap" && (
          <button className="cw-btn h-7 px-2 text-[11.5px]" onClick={() => setImap(true)}>
            IMAP…
          </button>
        )}
        {d.source !== "spark" && (
          <button className="cw-btn h-7 px-2 text-[11.5px]" onClick={() => setSource("spark")} title="Use this mailbox as a Spark Mail mailbox">
            Spark Mail
          </button>
        )}
        {d.source === "imap" && (
          <button className="cw-btn h-7 px-2 text-[11.5px]" onClick={() => setImap(true)}>
            Account…
          </button>
        )}
      </div>
      {imap && <ImapDialog id={id} onClose={() => setImap(false)} onDone={() => (setImap(false), setSource("imap"))} />}
    </>
  );
}

function ImapDialog({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const toast = useStore((s) => s.toast);
  const saved = imapAccount(id);
  const [host, setHost] = useState(saved?.host ?? "");
  const [port, setPort] = useState(saved?.port ?? 993);
  const [user, setUser] = useState(saved?.user ?? "");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    saveImapAccount(id, { host: host.trim(), port: Number(port) || 993, user: user.trim() });
    change<MailData>(id, (x) => ({ ...x, source: "imap" }));
    await syncMailbox(id, { password: password || undefined, remember });
    setBusy(false);
    const err = useMailbox.getState().remote[id]?.error;
    if (err) toast(err, "error");
    else {
      toast("Connected. IMAP mail is read here; Send opens your mail app.", "success");
      onDone();
    }
  };
  return (
    <div className="cw-mail-dialog" role="dialog" aria-label="IMAP account">
      <div className="mb-2 flex items-center">
        <span className="flex-1 text-[13px] font-medium text-fg">IMAP account</span>
        <button className="cw-tool" onClick={onClose} aria-label="Close">
          <IconX size={13} />
        </button>
      </div>
      <p className="mb-2 text-[11.5px] text-faint">Read-only: Spark reads your newest mail over TLS and never changes it on the server. The password stays on this computer.</p>
      <label className="cw-field">
        Server
        <input className="cw-input" value={host} onChange={(e) => setHost(e.target.value)} placeholder="imap.example.com" />
      </label>
      <label className="cw-field mt-1.5">
        Port
        <input className="cw-input" type="number" value={port} onChange={(e) => setPort(Number(e.target.value))} />
      </label>
      <label className="cw-field mt-1.5">
        User name
        <input className="cw-input" value={user} onChange={(e) => setUser(e.target.value)} placeholder="you@example.com" autoComplete="username" />
      </label>
      <label className="cw-field mt-1.5">
        Password or app password
        <input className="cw-input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" placeholder={saved ? "Saved on this computer" : ""} />
      </label>
      <label className="mt-2 flex items-center gap-2 text-[11.5px] text-muted">
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember it on this computer (encrypted by the system)
      </label>
      <div className="mt-3 flex justify-end gap-1.5">
        {saved && desktop?.imapForget && (
          <button className="cw-btn h-7 px-2 text-[11.5px]" onClick={() => void desktop?.imapForget?.(saved).then(() => toast("Forgot the saved password.", "success"))}>
            Forget password
          </button>
        )}
        <button className="cw-btn cw-btn-primary h-7 px-3 text-[11.5px]" disabled={busy || !host.trim() || !user.trim()} onClick={() => void go()}>
          {busy ? "Connecting…" : "Connect"}
        </button>
      </div>
    </div>
  );
}

/* ---------------- a thread ---------------- */

function ThreadView({ id, d, t, onReply, onForward, act, onClose, composing }: { id: string; d: MailData; t: MailThread; onReply: (all: boolean) => void; onForward: () => void; act: (a: Parameters<typeof threadAction>[2]) => void; onClose: () => void; composing: boolean }) {
  const toast = useStore((s) => s.toast);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(t.messages.slice(-1).map((m) => m.id)));
  const [images, setImages] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const summarize = async () => {
    setBusy(true);
    try {
      const { describeThread } = await import("@/core/cowork/mail");
      const out = await useStore.getState().quickAsk("You summarise email threads for a busy reader. Reply with 2–4 short bullet points (\"- \") covering what's being asked or decided, then a line starting \"Needs from you:\" with what the reader must do, or \"Nothing\". Plain text, no preamble.", describeThread(t).slice(0, 30_000));
      setSummary(out.trim());
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  const ask = (text: string) => {
    useCowork.setState({ drawer: true });
    void useStore.getState().send(text, []);
  };
  return (
    <div className={cx("flex min-h-0 flex-col", composing ? "max-h-[45%] flex-none" : "flex-1")}>
      <div className="flex flex-wrap items-center gap-1 border-b border-line px-4 py-2">
        <h2 className="mr-2 min-w-[160px] flex-1 truncate text-[15px] font-semibold" title={t.subject}>
          {t.subject}
        </h2>
        <button className="cw-tool px-2 text-[12px]" onClick={() => void summarize()} disabled={busy} title="A short summary of the thread">
          <IconSpark size={13} /> {busy ? "Reading…" : "Summarise"}
        </button>
        <Menu label={<><IconSpark size={13} /> Spark</>} align="right">
          {(close) => (
            <>
              <button className="cw-menu-item" onClick={() => (close(), ask(`Draft a reply to the email thread “${t.subject}” (thread ${t.id} in mailbox ${id}) with cowork_mail_draft_reply. Use what's in my open Docs and Sheets if it helps. Don't send it.`))}>
                Draft a reply with my open files
              </button>
              <button className="cw-menu-item" onClick={() => (close(), ask(`Pull the action items out of the email thread “${t.subject}” (thread ${t.id} in mailbox ${id}) with cowork_mail_action_items and put them in a new Spark Doc checklist.`))}>
                Action items → a Doc
              </button>
              <button className="cw-menu-item" onClick={() => (close(), ask(`Pull the action items out of the email thread “${t.subject}” (thread ${t.id} in mailbox ${id}) with cowork_mail_action_items and put them on a Spark Canvas Kanban board.`))}>
                Action items → a Canvas board
              </button>
              <button className="cw-menu-item" onClick={() => (close(), ask(`Save the people in the email thread “${t.subject}” (thread ${t.id} in mailbox ${id}) as contacts with cowork_mail_contacts, with their company if the mail says.`))}>
                Save these people as contacts
              </button>
            </>
          )}
        </Menu>
        <span className="cw-sep" />
        <button className="cw-tool px-2 text-[12px]" onClick={() => onReply(false)} title="Reply (R)">
          Reply
        </button>
        <button className="cw-tool px-2 text-[12px]" onClick={() => onReply(true)} title="Reply all (A)">
          All
        </button>
        <button className="cw-tool px-2 text-[12px]" onClick={onForward} title="Forward (F)">
          Fwd
        </button>
        <button className="cw-tool px-2 text-[12px]" onClick={() => (act(t.box === "archive" ? "inbox" : "archive"), onClose())} title="Archive (E)">
          {t.box === "archive" ? "Inbox" : "Archive"}
        </button>
        <Menu label="Label" align="right">
          {(close) =>
            d.labels.length ? (
              d.labels.map((l) => (
                <button key={l} className="cw-menu-item" onClick={() => (close(), act({ label: l, on: !t.labels.includes(l) }))}>
                  <span className="size-2 rounded-full" style={{ background: labelColor(l) }} /> {t.labels.includes(l) ? `Remove ${l}` : l}
                </button>
              ))
            ) : (
              <div className="px-2.5 py-1 text-[12px] text-dim">No labels yet.</div>
            )
          }
        </Menu>
        <button className="cw-tool" onClick={() => (act("trash"), onClose())} title="Delete (#)" aria-label="Move to the trash">
          <IconTrash size={14} />
        </button>
        <button className="cw-tool" onClick={onClose} title="Close (Esc)" aria-label="Close the thread">
          <IconX size={14} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {summary && (
          <div className="cw-mail-summary">
            <div className="mb-1 flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--color-spark)]">
              <IconSpark size={12} /> Summary
              <button className="ml-auto text-faint hover:text-fg" onClick={() => setSummary(null)} aria-label="Hide the summary">
                <IconX size={12} />
              </button>
            </div>
            <div className="whitespace-pre-wrap">{summary}</div>
          </div>
        )}
        {t.messages.map((m) => {
          const open = expanded.has(m.id);
          return (
            <article key={m.id} className="cw-mail-msg">
              <button className="flex w-full items-center gap-2 text-left" onClick={() => setExpanded((s) => (s.has(m.id) ? new Set([...s].filter((x) => x !== m.id)) : new Set([...s, m.id])))}>
                <span className="cw-mail-avatar" style={{ background: labelColor(m.from.email) }}>
                  {(m.from.name ?? m.from.email).slice(0, 1).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">
                    {m.from.name ?? m.from.email} <span className="font-normal text-faint">{m.from.name ? `<${m.from.email}>` : ""}</span>
                  </span>
                  <span className="block truncate text-[11.5px] text-faint">{open ? `to ${formatAddresses(m.to) || "—"}${m.cc?.length ? `, cc ${formatAddresses(m.cc)}` : ""}` : withoutQuote(htmlToText(m.html)).slice(0, 120)}</span>
                </span>
                <span className="text-[11px] text-faint">{new Date(m.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
              </button>
              {open && (
                <>
                  <MailBody html={m.html} images={images} />
                  {m.attachments?.length ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {m.attachments.map((a, i) => (
                        <span key={i} className="cw-mail-chip">
                          📎 {a.name}
                          {a.size ? ` · ${Math.max(1, Math.round(a.size / 1024))} KB` : ""}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </>
              )}
            </article>
          );
        })}
        {!images && t.messages.some((m) => /<img/i.test(m.html)) && (
          <button className="mb-2 text-[11.5px] text-faint underline hover:text-fg" onClick={() => setImages(true)}>
            Pictures are hidden so senders can't tell you opened the mail. Show them
          </button>
        )}
      </div>
    </div>
  );
}

/** mail HTML, cleaned, in its own shadow root so its styles stay inside; remote pictures wait for a click */
function MailBody({ html, images }: { html: string; images: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = ref.current;
    if (!host) return;
    const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
    DOMPurify.addHook("afterSanitizeAttributes", (node) => {
      if (node.tagName === "A") {
        node.setAttribute("target", "_blank");
        node.setAttribute("rel", "noopener noreferrer");
      }
      if (!images && node.tagName === "IMG") {
        const src = node.getAttribute("src") ?? "";
        if (!src.startsWith("data:")) {
          node.setAttribute("data-src", src);
          node.removeAttribute("src");
        }
      }
      if (!images && node.hasAttribute("style")) node.setAttribute("style", (node.getAttribute("style") ?? "").replace(/url\(/gi, "x-url("));
      if (!images && node.hasAttribute("background")) node.removeAttribute("background");
    });
    const clean = DOMPurify.sanitize(html, { FORBID_TAGS: ["form", "input", "button", "textarea", "select", "iframe", "object", "embed", "link", "meta", "base"], ADD_ATTR: ["target"], WHOLE_DOCUMENT: false });
    DOMPurify.removeHook("afterSanitizeAttributes");
    const css = images ? clean : clean.replace(/url\(/gi, "x-url(");
    root.innerHTML = `<style>:host{display:block;color:var(--color-fg);font:14px/1.55 Inter,Segoe UI,system-ui,sans-serif;overflow-x:auto;word-break:break-word}a{color:#60a5fa}img{max-width:100%;height:auto}img:not([src]){display:inline-block;min-width:18px;min-height:14px;background:color-mix(in srgb,currentColor 8%,transparent);border-radius:3px}blockquote{margin:6px 0 6px 4px;padding-left:10px;border-left:3px solid color-mix(in srgb,currentColor 20%,transparent);color:color-mix(in srgb,currentColor 70%,transparent)}table{max-width:100%}pre{white-space:pre-wrap}</style><div class="body">${css}</div>`;
  }, [html, images]);
  return <div ref={ref} className="cw-mail-body" />;
}

/* ---------------- writing ---------------- */

function Composer({ id, draft, title, inThread, onClose }: { id: string; draft: MailDraftData; title: string; inThread: boolean; onClose: () => void }) {
  const toast = useStore((s) => s.toast);
  const live = useCowork((s) => (s.files[id]?.kind === "mail" ? (s.files[id].data as MailData).drafts.find((x) => x.id === draft.id) : undefined));
  const cur = live ?? draft;
  const [showCc, setShowCc] = useState(!!cur.cc?.length);
  const [busy, setBusy] = useState<string | null>(null);
  const editor = useRef<HTMLDivElement>(null);
  const files = useCowork((s) => s.files);
  const route = sendRoute(id);
  const save = (patch: Partial<MailDraftData>, coalesce = "draft") => saveDraft(id, { ...cur, ...patch, at: Date.now() }, { coalesce: `${coalesce}-${cur.id}` });
  // what Spark writes while it's open shows up here
  useEffect(() => {
    const el = editor.current;
    if (el && document.activeElement !== el && el.innerHTML !== cur.html) el.innerHTML = DOMPurify.sanitize(cur.html);
  }, [cur.html]);
  useEffect(() => {
    if (editor.current && !editor.current.innerHTML) editor.current.innerHTML = DOMPurify.sanitize(cur.html);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const fmt = (cmd: string, arg?: string) => {
    editor.current?.focus();
    document.execCommand(cmd, false, arg);
    save({ html: editor.current?.innerHTML ?? "" });
  };
  const rewrite = async (how: string) => {
    const text = htmlToText(editor.current?.innerHTML ?? cur.html);
    if (!text.trim()) return toast("Write something first.", "info");
    setBusy(how.startsWith("Translate") ? "Translating…" : "Polishing…");
    try {
      const out = await useStore.getState().quickAsk(`You edit emails. ${how} Keep the meaning, names, numbers and any signature. Reply with only the new email body as plain text, no subject and no preamble.`, text.slice(0, 20_000));
      const html = textToHtml(out.trim());
      saveDraft(id, { ...cur, html, at: Date.now() }, { label: how.startsWith("Translate") ? "Translated the draft" : "Polished the draft", by: "spark" });
      if (editor.current) editor.current.innerHTML = html;
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  };
  const send = async () => {
    const html = editor.current?.innerHTML ?? cur.html;
    setBusy("Sending…");
    try {
      const msg = await sendDraft(id, { ...cur, html });
      toast(msg, "success");
      onClose();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  };
  const attach = (fid: string) => {
    const f = files[fid];
    if (!f) return;
    const a: MailAttachment = { name: f.title, file: f.id };
    save({ attachments: [...(cur.attachments ?? []).filter((x) => x.file !== fid), a] }, "attach");
  };
  const discard = () => {
    removeDraft(id, cur.id);
    onClose();
  };
  const recent = Object.values(files)
    .filter((f) => !f.trashed && f.kind !== "mail")
    .sort((a, b) => (b.openedAt ?? b.updatedAt) - (a.openedAt ?? a.updatedAt))
    .slice(0, 12);

  return (
    <div className={cx("cw-mail-compose", inThread && "cw-mail-compose-reply")} aria-label="Write a message">
      {cur.by === "spark" && (
        <div className="cw-mail-sparkdraft">
          <IconSpark size={12} /> Spark wrote this draft. Read it over and change anything before you send it.
        </div>
      )}
      <div className="flex items-center gap-2 border-b border-line px-3 py-1.5">
        <span className="w-10 text-[12px] text-faint">To</span>
        <AddressInput id={id} value={cur.to} onChange={(to) => save({ to }, "to")} autoFocus={!cur.to.length} />
        {!showCc && (
          <button className="text-[11.5px] text-faint hover:text-fg" onClick={() => setShowCc(true)}>
            Cc
          </button>
        )}
      </div>
      {showCc && (
        <div className="flex items-center gap-2 border-b border-line px-3 py-1.5">
          <span className="w-10 text-[12px] text-faint">Cc</span>
          <AddressInput id={id} value={cur.cc ?? []} onChange={(cc) => save({ cc: cc.length ? cc : undefined }, "cc")} />
        </div>
      )}
      <div className="flex items-center gap-2 border-b border-line px-3 py-1.5">
        <span className="w-10 text-[12px] text-faint">Subject</span>
        <input className="min-w-0 flex-1 bg-transparent text-[13px] outline-none" value={cur.subject} onChange={(e) => save({ subject: e.target.value }, "subject")} aria-label="Subject" />
      </div>
      <div className="flex flex-wrap items-center gap-0.5 border-b border-line px-2 py-1">
        <button className="cw-tool font-bold" onMouseDown={(e) => (e.preventDefault(), fmt("bold"))} aria-label="Bold" title="Bold (Ctrl+B)">
          B
        </button>
        <button className="cw-tool italic" onMouseDown={(e) => (e.preventDefault(), fmt("italic"))} aria-label="Italic" title="Italic (Ctrl+I)">
          I
        </button>
        <button className="cw-tool underline" onMouseDown={(e) => (e.preventDefault(), fmt("underline"))} aria-label="Underline" title="Underline (Ctrl+U)">
          U
        </button>
        <button className="cw-tool px-1.5 text-[12px]" onMouseDown={(e) => (e.preventDefault(), fmt("insertUnorderedList"))} title="Bulleted list">
          • List
        </button>
        <button className="cw-tool px-1.5 text-[12px]" onMouseDown={(e) => (e.preventDefault(), fmt("insertOrderedList"))} title="Numbered list">
          1. List
        </button>
        <button
          className="cw-tool px-1.5 text-[12px]"
          onMouseDown={(e) => {
            e.preventDefault();
            const url = window.prompt("Link address");
            if (url && /^(https?:|mailto:)/i.test(url)) fmt("createLink", url);
          }}
          title="Link"
        >
          Link
        </button>
        <span className="cw-sep" />
        <Menu label="📎 Attach">
          {(close) =>
            recent.length ? (
              recent.map((f) => (
                <button key={f.id} className="cw-menu-item" onClick={() => (close(), attach(f.id))}>
                  <KindIcon kind={f.kind} size={14} /> {f.title}
                </button>
              ))
            ) : (
              <div className="px-2.5 py-1 text-[12px] text-dim">No Spark Cowork files yet.</div>
            )
          }
        </Menu>
        <Menu label={<><IconSpark size={13} /> Rewrite</>}>
          {(close) => (
            <>
              <button className="cw-menu-item" onClick={() => (close(), void rewrite("Fix spelling and grammar and make it clear and friendly."))}>
                Polish
              </button>
              <button className="cw-menu-item" onClick={() => (close(), void rewrite("Make it shorter and more direct."))}>
                Shorter
              </button>
              <button className="cw-menu-item" onClick={() => (close(), void rewrite("Make it more formal and professional."))}>
                More formal
              </button>
              <button className="cw-menu-item" onClick={() => (close(), void rewrite("Make it warmer and more casual."))}>
                Warmer
              </button>
              <div className="my-1 h-px bg-line" />
              {["English", "Spanish", "French", "German", "Norwegian", "Japanese"].map((l) => (
                <button key={l} className="cw-menu-item" onClick={() => (close(), void rewrite(`Translate it into ${l}.`))}>
                  Translate to {l}
                </button>
              ))}
            </>
          )}
        </Menu>
        {busy && <span className="ml-1 text-[11.5px] text-faint">{busy}</span>}
      </div>
      <div
        ref={editor}
        className="cw-mail-editor"
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label="Message"
        onInput={(e) => save({ html: (e.currentTarget as HTMLElement).innerHTML })}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === "Enter") (e.preventDefault(), void send());
        }}
      />
      {cur.attachments?.length ? (
        <div className="flex flex-wrap gap-1.5 px-3 pb-2">
          {cur.attachments.map((a) => (
            <span key={a.file ?? a.name} className="cw-mail-chip">
              {a.file && files[a.file] ? <KindIcon kind={files[a.file].kind} size={12} /> : "📎"} {a.name}
              <button onClick={() => save({ attachments: cur.attachments?.filter((x) => x !== a) }, "attach")} aria-label={`Remove ${a.name}`}>
                <IconX size={10} />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      <div className="flex items-center gap-2 border-t border-line px-3 py-2">
        <button className="cw-btn cw-btn-primary h-8 px-4" onClick={() => void send()} disabled={!!busy || !cur.to.length} title={route === "gmail" ? "Send with Gmail (Ctrl+Enter)" : "Open in your mail app to send (Ctrl+Enter)"}>
          <IconSend size={13} /> Send
        </button>
        <span className="min-w-0 truncate text-[11px] text-faint">{route === "gmail" ? "Goes out through Gmail" : "Opens in your mail app"} · draft saved{title ? ` in ${title}` : ""}</span>
        <button className="ml-auto flex-none text-[12px] text-faint hover:text-bad" onClick={discard}>
          Discard
        </button>
        <button className="cw-tool" onClick={onClose} aria-label="Close the draft" title="Close (it stays in Drafts)">
          <IconX size={14} />
        </button>
      </div>
    </div>
  );
}

function AddressInput({ id, value, onChange, autoFocus }: { id: string; value: MailAddress[]; onChange: (v: MailAddress[]) => void; autoFocus?: boolean }) {
  const [text, setText] = useState("");
  const [idx, setIdx] = useState(0);
  const book = useMemo(() => addressBook(id), [id]);
  const q = text.trim().toLowerCase();
  const hits = q ? book.filter((c) => !value.some((v) => v.email.toLowerCase() === c.email.toLowerCase()) && `${c.name ?? ""} ${c.email}`.toLowerCase().includes(q)).slice(0, 6) : [];
  const add = (a: MailAddress) => {
    onChange([...value, a]);
    setText("");
    setIdx(0);
  };
  const commit = () => {
    if (hits[idx]) return add(hits[idx]);
    const parsed = parseAddresses(text).filter((a) => validEmail(a.email));
    if (parsed.length) {
      onChange([...value, ...parsed]);
      setText("");
    }
  };
  return (
    <div className="relative flex min-w-0 flex-1 flex-wrap items-center gap-1">
      {value.map((a, i) => (
        <span key={`${a.email}-${i}`} className="cw-mail-chip" title={a.email}>
          {a.name ?? a.email}
          <button onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label={`Remove ${a.email}`}>
            <IconX size={10} />
          </button>
        </span>
      ))}
      <input
        className="min-w-[140px] flex-1 bg-transparent text-[13px] outline-none"
        value={text}
        autoFocus={autoFocus}
        onChange={(e) => (setText(e.target.value), setIdx(0))}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") (e.preventDefault(), setIdx((i) => Math.min(hits.length - 1, i + 1)));
          else if (e.key === "ArrowUp") (e.preventDefault(), setIdx((i) => Math.max(0, i - 1)));
          else if ((e.key === "Enter" || e.key === "Tab" || e.key === ",") && text.trim()) (e.preventDefault(), commit());
          else if (e.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1));
        }}
        onBlur={() => text.trim() && commit()}
        aria-label="Recipients"
        aria-autocomplete="list"
      />
      {hits.length > 0 && (
        <div className="cw-float cw-ac top-full z-40 mt-1 p-1" style={{ width: 300 }} role="listbox">
          {hits.map((c, i) => (
            <button key={c.email} className={cx("cw-ac-item w-full text-left", i === idx && "cw-ac-on")} onMouseDown={(e) => (e.preventDefault(), add({ email: c.email, ...(c.name ? { name: c.name } : {}) }))} role="option" aria-selected={i === idx}>
              <span className="truncate">{c.name ?? c.email}</span>
              {c.name && <span className="ml-2 truncate text-faint">{c.email}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------------- contacts ---------------- */

function Contacts({ id, d, threads, onWrite }: { id: string; d: MailData; threads: MailThread[]; onWrite: (to: MailAddress) => void }) {
  const [q, setQ] = useState("");
  const [edit, setEdit] = useState<MailContact | null>(null);
  const found = useMemo(() => contactsFromThreads(threads, d.me.email).filter((c) => !d.contacts.some((x) => x.email.toLowerCase() === c.email.toLowerCase())).slice(0, 30), [threads, d.contacts, d.me.email]);
  const words = q.toLowerCase();
  const list = d.contacts.filter((c) => !words || `${c.name} ${c.email} ${c.company ?? ""}`.toLowerCase().includes(words)).sort((a, b) => Number(!!b.starred) - Number(!!a.starred) || a.name.localeCompare(b.name));
  const save = (c: MailContact) => change<MailData>(id, (x) => ({ ...x, contacts: x.contacts.some((y) => y.id === c.id) ? x.contacts.map((y) => (y.id === c.id ? c : y)) : [...x.contacts, c] }), { label: "Saved a contact" });
  return (
    <div className="flex min-w-0 flex-1">
      <section className="cw-mail-list" aria-label="Contacts">
        <div className="flex items-center gap-1.5 border-b border-line px-3 py-2">
          <input className="cw-input flex-1" placeholder="Search contacts" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search contacts" />
          <button className="cw-btn h-7 px-2 text-[11.5px]" onClick={() => setEdit({ id: newId(), name: "", email: "" })}>
            New
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {list.map((c) => (
            <button key={c.id} className={cx("cw-mail-row", edit?.id === c.id && "cw-mail-row-on")} onClick={() => setEdit(c)}>
              <div className="flex items-center gap-2">
                <span className="cw-mail-avatar" style={{ background: labelColor(c.email) }}>
                  {(c.name || c.email).slice(0, 1).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">
                    {c.name || c.email} {c.starred ? "★" : ""}
                  </span>
                  <span className="block truncate text-[11.5px] text-faint">
                    {c.email}
                    {c.company ? ` · ${c.company}` : ""}
                  </span>
                </span>
              </div>
            </button>
          ))}
          {!list.length && <Empty text={q ? "No contacts match." : "No saved contacts yet."} />}
          {found.length > 0 && !q && (
            <>
              <div className="px-3 pb-1 pt-3 text-[11px] text-dim">From your mail</div>
              {found.map((c) => (
                <div key={c.email} className="cw-mail-row flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[12.5px]">
                    {c.name ?? c.email} <span className="text-faint">{c.name ? c.email : ""}</span>
                  </span>
                  <button className="cw-btn h-6 px-2 text-[11px]" onClick={() => save({ id: newId(), name: c.name ?? "", email: c.email })}>
                    Save
                  </button>
                </div>
              ))}
            </>
          )}
        </div>
      </section>
      <section className="min-w-0 flex-1 p-5">
        {edit ? (
          <div className="max-w-[420px] space-y-2.5">
            <label className="cw-field">
              Name
              <input className="cw-input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </label>
            <label className="cw-field">
              Email
              <input className="cw-input" value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} />
            </label>
            <label className="cw-field">
              Company
              <input className="cw-input" value={edit.company ?? ""} onChange={(e) => setEdit({ ...edit, company: e.target.value || undefined })} />
            </label>
            <label className="cw-field">
              Notes
              <textarea className="cw-textarea min-h-[80px]" value={edit.notes ?? ""} onChange={(e) => setEdit({ ...edit, notes: e.target.value || undefined })} />
            </label>
            <label className="flex items-center gap-2 text-[12px] text-muted">
              <input type="checkbox" checked={!!edit.starred} onChange={(e) => setEdit({ ...edit, starred: e.target.checked })} /> Favourite
            </label>
            <div className="flex gap-1.5 pt-1">
              <button className="cw-btn cw-btn-primary" disabled={!validEmail(edit.email)} onClick={() => save({ ...edit, email: edit.email.trim(), name: edit.name.trim() })}>
                Save
              </button>
              {validEmail(edit.email) && (
                <button className="cw-btn" onClick={() => onWrite({ email: edit.email, ...(edit.name ? { name: edit.name } : {}) })}>
                  Write to them
                </button>
              )}
              {d.contacts.some((c) => c.id === edit.id) && (
                <button className="cw-btn hover:text-bad" onClick={() => (change<MailData>(id, (x) => ({ ...x, contacts: x.contacts.filter((c) => c.id !== edit.id) }), { label: "Removed a contact" }), setEdit(null))}>
                  Delete
                </button>
              )}
            </div>
          </div>
        ) : (
          <p className="text-[13px] text-faint">Pick a contact, or save people from your mail. They're suggested as you type in To and Cc.</p>
        )}
      </section>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="px-4 py-10 text-center text-[12.5px] text-faint">{text}</div>;
}

function when(t: number): string {
  const d = new Date(t);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (now.getTime() - t < 6 * 86400_000) return d.toLocaleDateString(undefined, { weekday: "short" });
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: d.getFullYear() === now.getFullYear() ? undefined : "2-digit" });
}

const LABEL_COLORS = ["#38bdf8", "#f472b6", "#a78bfa", "#34d399", "#fbbf24", "#fb7185", "#60a5fa", "#f97316"];
function labelColor(s: string): string {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0;
  return LABEL_COLORS[Math.abs(h) % LABEL_COLORS.length];
}
